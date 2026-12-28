import { sealed } from "./auth";
import { byCloudflare } from "./cloudflare-login";
import type { OpsMail, SetupStep, TestMail } from "./contract";
import { midnight, takeOne } from "./limit";
import { deliver, isOwner } from "./mail";
import { alertTo, mailNow, noteSend, ownerMark, saveSender, sendersOf, whyOf } from "./mail-state";
import type { Reason } from "./reasons";
import { settings } from "./settings";
import { LIST } from "./website";

/*
 * Who sends the mails of the copy, who gets its alerts, and the test mail that proves both. The test mail holds a code, and an address counts only after somebody typed that code on the desk.
 * No log, audit line or refusal has the address. An open code has it only under a keyed hash.
 */

const TESTS_A_DAY = 10;
const TRIES = 5; // For one code.
const CODE_LASTS = 10 * 60_000;
// The person's id is in each name, so they go with the account: worker/deletion.ts.
const testsOf = (user: string) => `test mails ${user}`;
const codeOf = (user: string) => `alert code ${user}`;
const triesOf = (user: string) => `alert code tries ${user}`;
const valueOf = (user: string, to: string, code: string) => sealed(`alerts ${user} ${to.toLowerCase()} ${code}`);

const stepsOf = (env: Env): SetupStep[] => [...(env.SETUP_PASSWORD && !byCloudflare(env) ? (["login"] as const) : []), "plan", "mail", "who", ...(LIST.open ? (["list"] as const) : [])];
/** The step of "Set up this copy" that comes next, or null. A copy whose alerts arrive already, or are off, never sees it. The step of a mailing list that is closed is done. */
const stepOf = (steps: SetupStep[], saved: string, alerts: string, works: boolean, told: boolean): SetupStep | null => (saved ? (steps.find((step) => step === saved) ?? null) : alerts === "off" || (works && told) ? null : steps[0]!);

export async function opsMail(env: Env, user: string): Promise<OpsMail> {
  const [mail, { from, players }, chosen, { alerts, first_setup }, more] = await Promise.all([
    mailNow(env),
    sendersOf(env),
    alertTo(env),
    settings(env.DB),
    env.DB.prepare("SELECT EXISTS (SELECT 1 FROM ops_alert) AS told, ifnull((SELECT value + 0 FROM verification WHERE id = ? AND expiresAt > ?), 0) AS tests").bind(testsOf(user), new Date().toISOString()).first<{ told: number; tests: number }>(),
  ]);
  const steps = stepsOf(env);
  return { mail, from: from || null, players_from: players || null, owner: env.OPS_ROOT_EMAIL, alert_to: chosen?.to ?? null, alert_to_fails: chosen?.failed ? whyOf(chosen.failed, from) : null, alerts: alerts as "on" | "off", first_setup: stepOf(steps, first_setup, alerts, mail.state === "works", !!more!.told), steps, tests_left: TESTS_A_DAY - more!.tests };
}

/**
 * Sends the test mail with a new code, which takes the place of the one before. A mail that Cloudflare did not take is an answer and no refusal: why, and what to do.
 * `from`: a new sender of the copy. It never takes the place of another one before a mail went out from it, or a slip would stop every mail, the codes to sign in too. Also not when the other one fails or was never tested: that can be about one moment, or one inbox. `players_from`: a new sender of the codes to players, which needs no code.
 */
export async function testMail(env: Env, user: string, to: string, { from, players_from }: { from?: string; players_from?: string }): Promise<Reason | Omit<TestMail, "now">> {
  const old = (await sendersOf(env)).from;
  const sender = players_from ?? from ?? old;
  if (!sender) return "no_mail_sender";
  if (players_from && players_from === old) return "same_sender";
  if (!(await takeOne(testsOf(user), TESTS_A_DAY, midnight()))) return "too_many_test_mails";
  const other = !!from && from !== old;
  const kept = !!players_from || (other && !!old);
  if (other && !kept) await saveSender(env, "mail_from", from);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1e6).padStart(6, "0");
  const said = players_from ? "Codes to the players of your games come from this address now.\n" : `${code}\n\nEmail from this copy of ScoreRoost arrives here. To get its alerts at this address, type the code on the desk. It works once, for 10 minutes.\n\nIf you did not ask for it, there is nothing to do.\n`;
  const failed = await deliver(env, { to, subject: "Test mail from your ScoreRoost", text: said, ...(kept && { from: { email: sender, name: "ScoreRoost" } }) }, "test", kept ? undefined : sender);
  if (failed) return { sent: false, why: whyOf(failed, sender) };
  if (kept) await saveSender(env, players_from ? "player_mail_from" : "mail_from", sender);
  if (players_from) return { sent: true, why: null };
  if (kept) await noteSend(env, sender, { code: null, ours: isOwner(to, env) });
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, ?2, ?3, ?4, ?4)").bind(codeOf(user), valueOf(user, to, code), new Date(now + CODE_LASTS).toISOString(), new Date(now).toISOString()),
    env.DB.prepare("DELETE FROM verification WHERE id = ?").bind(triesOf(user)),
  ]);
  return { sent: true, why: null };
}

/** Codes to players come from the same address as all other mail again. */
export const shareSender = (env: Env) =>
  env.DB.batch([
    env.DB.prepare("DELETE FROM ops_setting WHERE name = 'player_mail_from'"),
    env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'setting.player_mail_from', NULL, 'player_mail_from back to the usual sender', ? WHERE changes() > 0").bind(Date.now()),
  ]);

const alertsTo = (db: D1Database, detail: string) => db.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'setting.alert_to', NULL, ?, ? WHERE changes() > 0").bind(detail, Date.now());

/** From now on the alerts go to this address. The sign-in address of the owner needs no row. */
export async function confirmAlerts(env: Env, user: string, to: string, code: string): Promise<Reason | null> {
  if (!(await takeOne(triesOf(user), TRIES, Date.now() + CODE_LASTS))) return "wrong_code";
  // One statement takes the code, so it counts once.
  const { meta } = await env.DB.prepare("DELETE FROM verification WHERE id = ? AND value = ? AND expiresAt > ?").bind(codeOf(user), valueOf(user, to, code), new Date().toISOString()).run();
  if (!meta.changes) return "wrong_code";
  if (isOwner(to, env)) await ownAddress(env);
  else
    await env.DB.batch([
      env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('alert_to', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(JSON.stringify({ to, owner: ownerMark(env) })),
      alertsTo(env.DB, "alert_to changed"),
    ]);
  return null;
}

/** "Use my sign-in address". */
export const ownAddress = (env: Env) => env.DB.batch([env.DB.prepare("DELETE FROM ops_setting WHERE name = 'alert_to'"), alertsTo(env.DB, "alert_to back to the sign-in address")]);
