import { env } from "cloudflare:workers";
import { z } from "zod";
import { DAY, HOUR } from "./app-object/day";
import type { AlertKind, AlertRules } from "./contract";
import { giveBack, isFull, takeOne } from "./limit";
import { canMail, sendAlert } from "./mail";
import { usualSender } from "./mail-state";
import { ALERTS } from "./numbers";

/*
 * The alerts of the copy, to its owner. Each one names its kind, and the desk says for each kind: a mail at once, one summary a day, or no mail.
 * Whatever is chosen here changes mails only. The desk shows everything.
 * What waits for the summary is on the row of its cause in ops_alert, so the same cause waits once, with its newest text.
 */

const how = z.enum(["now", "daily", "desk"]).default("now");
export const alertShape = z.strictObject({
  kinds: z.strictObject({ limits: how, errors: how, jobs: how, apps: how, people: how }).prefault({}),
  hour: z.int().min(0).max(23).default(8), // Of the summary, in UTC.
  quiet_hours: z.literal([...ALERTS.quiet_hours]).default(6), // How long the same error stays quiet after a mail.
  error_mails: z.int().min(ALERTS.error_mails.least).max(ALERTS.error_mails.most).default(10), // In an hour, for all errors together.
});
export const ALERT_RULES: AlertRules = alertShape.parse({});
const NAMES: Record<AlertKind, string> = { limits: "Limits", errors: "Errors", jobs: "Jobs and backups", apps: "Apps", people: "People and studios" };

const readRules = (text: string | null): AlertRules => {
  try {
    return alertShape.parse(JSON.parse(text ?? "{}"));
  } catch {
    return ALERT_RULES; // A slip in a stored text must not stop the alerts.
  }
};
/** `on`: the switch that stops all mails to the owner. */
export async function alertRules(db: D1Database): Promise<{ on: boolean; rules: AlertRules }> {
  const { results } = await db.prepare("SELECT name, value FROM ops_setting WHERE name IN ('alerts', 'alert_rules')").all<{ name: string; value: string }>();
  const said = new Map(results.map(({ name, value }) => [name, value]));
  return { on: said.get("alerts") !== "off", rules: readRules(said.get("alert_rules") ?? null) };
}

/** Saves them all. The audit has what was changed. What waits for the summary goes when its kind gets no mail any more. */
export async function saveAlertRules(db: D1Database, rules: AlertRules) {
  const { rules: old } = await alertRules(db);
  const flat = ({ kinds, ...rest }: AlertRules) => Object.entries({ ...kinds, ...rest });
  const before = new Map(flat(old));
  const changed = flat(rules).filter(([name, value]) => before.get(name) !== value);
  if (!changed.length) return;
  await db.batch([
    db.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('setting.alert_rules', NULL, ?, ?)").bind(changed.map(([name, value]) => `${name} ${before.get(name)} to ${value}`).join(", "), Date.now()),
    db.prepare("INSERT INTO ops_setting (name, value) VALUES ('alert_rules', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(JSON.stringify(rules)),
    db.prepare(`UPDATE ops_alert SET ${NOTHING} WHERE waits IS NOT NULL AND kind IN (SELECT key FROM json_each(?) WHERE value = 'desk')`).bind(JSON.stringify(rules.kinds)),
  ]);
}

const MOST_CAUSES = 500;
/** When this isolate mailed a cause. It is all we have when D1 is down. */
const mailed = new Map<string, number>();
/** A cause that was solved and came back is news again. */
export const isNews = (cause: string) => mailed.delete(cause);

const ERROR_MAILS = "mails about errors";
/** Anybody who is signed in can report a page that broke. So those have few mails of their own, and never take one from the errors of the server. */
const PAGE_MAILS = { count: "mails about pages that broke", most: 2 };
let sentHere: number[] = [];
/** Takes the place of one mail about an error in this hour. `last`: none is left after it. Without D1 this isolate counts alone. */
async function placeOf(count: string, most: number, now: number): Promise<{ took: boolean; last: boolean }> {
  try {
    const took = await takeOne(count, most, now + HOUR);
    return { took, last: took && (await isFull(count, most)) };
  } catch {
    sentHere = sentHere.filter((time) => time > now - HOUR);
    if (sentHere.length >= most) return { took: false, last: false };
    sentHere.push(now);
    return { took: true, last: sentHere.length >= most };
  }
}

const NOTHING = "waits = NULL, waiting = NULL";

/**
 * Tells the owner of one cause, once in `every` milliseconds, or null for the time that the desk says. How it goes out depends on its kind.
 * When D1 is down the mail still goes if this isolate knows the sender (`usualSender`), and only this isolate remembers it. `page`: a browser reported it.
 */
export async function alert(kind: AlertKind, cause: string, every: number | null, subject: string, text: string, page = false) {
  if (!(await usualSender(env))) return; // Nothing is claimed, so the first one after the sender is set goes out.
  const { on, rules } = await alertRules(env.DB).catch(() => ({ on: true, rules: ALERT_RULES }));
  const way = rules.kinds[kind];
  if (!on || way === "desk") return;
  const now = Date.now();
  const before = now - (every ?? rules.quiet_hours * HOUR);
  if ((mailed.get(cause) ?? 0) > before) return;
  if (mailed.size >= MOST_CAUSES) mailed.clear();
  mailed.set(cause, now);
  // The next time tries it again. What waited for the summary goes on to wait.
  const again = () => (
    mailed.delete(cause),
    env.DB.batch([
      env.DB.prepare("DELETE FROM ops_alert WHERE cause = ? AND sent = ? AND waits IS NULL").bind(cause, now),
      env.DB.prepare("UPDATE ops_alert SET sent = waiting WHERE cause = ? AND sent = ?").bind(cause, now),
    ]).catch(() => {})
  );
  try {
    // One statement, so that two isolates cannot both send. A mail that goes now takes along what waited, once it went out.
    const claim = await env.DB.prepare(
      `INSERT INTO ops_alert (cause, sent, kind, waits, waiting) VALUES (?1, ?2, ?3, ?4, iif(?4 IS NULL, NULL, ?2))
       ON CONFLICT DO UPDATE SET sent = excluded.sent, kind = excluded.kind, waits = ifnull(excluded.waits, waits), waiting = ifnull(waiting, excluded.waiting) WHERE sent <= ?5`,
    )
      .bind(cause, now, kind, way === "daily" ? `${subject}\n${text}` : null, before)
      .run();
    if (!claim.meta.changes) return void mailed.delete(cause);
    if (way === "daily") return;
  } catch {}
  const { count, most } = page ? { ...PAGE_MAILS, most: Math.min(PAGE_MAILS.most, rules.error_mails) } : { count: ERROR_MAILS, most: rules.error_mails };
  const place = kind === "errors" ? await placeOf(count, most, now) : { took: true, last: false };
  if (!place.took) return void (await again());
  const more = place.last ? `\n\nThis is the last mail about ${page ? "pages that broke" : "errors"} for up to an hour, because ${most} is the most. More can be on the desk.` : "";
  if (await sendAlert(env, `ScoreRoost: ${subject}`, text + more).catch(() => false)) return void (await told(env.DB, [cause], now).catch(() => {}));
  await again();
  if (kind === "errors") await giveBack(count).catch(() => {});
}

/* What waits. */

/** Lets go of what waited, after its mail went out. `sent`: only when it was claimed then. */
export const told = (db: D1Database, causes: string[], sent: number | null = null) =>
  db.prepare(`UPDATE ops_alert SET ${NOTHING} WHERE cause IN (SELECT value FROM json_each(?1)) AND waits IS NOT NULL AND (?2 IS NULL OR sent = ?2)`).bind(JSON.stringify(causes), sent).run();

type Waiting = { cause: string; kind: AlertKind; sent: number; waiting: number; text: string };
const WAITING = "SELECT cause, kind, sent, waiting, waits AS text FROM ops_alert WHERE waits IS NOT NULL";
/** Takes what waits of one kind since `old` or longer. It waits from now on, so two at once cannot both have it, and it is not lost when its mail does not go out. `told` ends it. */
export async function takeWaiting(db: D1Database, kind: AlertKind, old: number, now: number): Promise<Waiting[]> {
  const [all] = await db.batch<Waiting>([
    db.prepare(`${WAITING} AND kind = ? AND waiting <= ? ORDER BY waiting`).bind(kind, old),
    db.prepare("UPDATE ops_alert SET waiting = ?3 WHERE waits IS NOT NULL AND kind = ?1 AND waiting <= ?2").bind(kind, old, now),
  ]);
  return all!.results;
}

const LINES = 50;
/**
 * One mail a day with all that waits, from the hour that the desk says. The hourly job calls it, so a late job sends it late.
 * It goes when something waits since before that hour. A day is claimed first, so two jobs send it once. What waits is let go only after the mail went out.
 * A kind that was set back to "now" while something waited is in it too. Not the limits: their next mail at once has what waits, and the hourly job looks for it (worker/limit-mails.ts).
 */
export async function sendSummary(env: Env, now: number) {
  if (!(await canMail(env))) return;
  const { on, rules } = await alertRules(env.DB);
  if (!on) return void (await env.DB.prepare(`UPDATE ops_alert SET ${NOTHING} WHERE waits IS NOT NULL`).run());
  const today = new Date(now).setUTCHours(rules.hour, 0, 0, 0);
  const due = today <= now ? today : today - DAY;
  const { results: all } = await env.DB.prepare(`${WAITING} AND (kind <> 'limits' OR ?) ORDER BY waiting`).bind(Number(rules.kinds.limits !== "now")).all<Waiting>();
  if (!all.some(({ waiting }) => waiting < due)) return;
  const day = `summary of alerts ${due}`;
  if (!(await takeOne(day, 1, due + 2 * DAY))) return;
  const by = Map.groupBy(all.slice(0, LINES), ({ kind }) => kind);
  const parts = (Object.keys(NAMES) as AlertKind[]).flatMap((kind) => (by.has(kind) ? [NAMES[kind].toUpperCase(), ...by.get(kind)!.map(({ sent, text }) => `${new Date(sent).toISOString().slice(0, 16).replace("T", " ")} UTC\n${text}`)] : []));
  const text = [...parts, ...(all.length > LINES ? [`And ${all.length - LINES} more.`] : []), `The desk has all of it: ${env.AUTH_ORIGIN}/ops`].join("\n\n");
  if (!(await sendAlert(env, `ScoreRoost: ${all.length === 1 ? "1 alert" : `${all.length} alerts`} since the last summary`, text).catch(() => false))) return void (await giveBack(day));
  // Only what was in it. The same cause may wait with a newer text by now.
  await env.DB.prepare(`UPDATE ops_alert SET ${NOTHING} WHERE (cause, sent) IN (SELECT value ->> 'cause', value ->> 'sent' FROM json_each(?))`).bind(JSON.stringify(all.map(({ cause, sent }) => ({ cause, sent })))).run();
}
