import { UNUSED_DAYS } from "./app-object/day";
import { DAY } from "./app-object/store";
import type { OpsQuiet } from "./contract";
import { deletePerson } from "./deletion";
import { midnight, takeOne } from "./limit";
import { canMail, dateInWords, notify, sendMail } from "./mail";
import { settings } from "./settings";

/*
 * Logins that nobody uses go, because we keep an address only as long as somebody needs it. The desk sets after how many months, or turns it off.
 * We store the month of the last sign-in and no more. So the months start to count when that month is over, and nobody is early.
 * Nobody goes without a mail 30 days before. A copy that cannot send one only shows the list on its desk.
 * One that somebody added and that nobody used goes after UNUSED_DAYS, also when the desk turned the rest off. The mail that told them said so.
 * Never the owner of a studio, or of the copy, nor an admin of a studio that has no owner: that studio needs one of them.
 */

const WARNING = 30 * DAY;
const MAILS_A_DAY = 100;
const DELETIONS_A_RUN = 50; // The next day goes on.
export const MONTHS = /^(?:off|[6-9]|[1-9]\d|1[01]\d|120)$/;

/** The first moment after `months` whole months, counted from the end of a month such as "2026-12". */
const endOf = (month: string, months: number) => Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) + months, 1);

type Quiet = { user: string; email: string; month: string; warned: number | null };
/** Everybody whose time is over at `by`, and who has no session and no agent that can still act for them. */
async function quiet(env: Env, months: number, by: number, now: number, user: string | null = null) {
  const { results } = await env.DB.prepare(
    `SELECT u.id AS user, u.email, ifnull(s.month, substr(u.createdAt, 1, 7)) AS month, s.warned FROM "user" u LEFT JOIN last_sign_in s ON s.user = u.id
     WHERE ifnull(s.month, substr(u.createdAt, 1, 7)) <= ?1 AND (?4 IS NULL OR u.id = ?4) AND lower(u.email) <> ?5
       AND NOT EXISTS (SELECT 1 FROM member m WHERE m.user = u.id AND (m.role = 'owner' OR (m.role = 'admin' AND NOT EXISTS (SELECT 1 FROM member o WHERE o.workspace = m.workspace AND o.role = 'owner'))))
       AND NOT EXISTS (SELECT 1 FROM session WHERE userId = u.id AND expiresAt > ?2)
       AND NOT EXISTS (SELECT 1 FROM oauthRefreshToken WHERE userId = u.id AND revoked IS NULL AND expiresAt > ?2)
       AND NOT EXISTS (SELECT 1 FROM agent_key WHERE user = u.id AND ends > ?3)
     ORDER BY month, u.id`,
  )
    .bind(monthBefore(by, months), new Date(now).toISOString(), now, user, (env.OPS_ROOT_EMAIL ?? "").trim().toLowerCase())
    .all<Quiet>();
  return results;
}
/** The newest month whose time is over at `by`: `endOf` the other way round. */
function monthBefore(by: number, months: number) {
  const date = new Date(by);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months - 1, 1)).toISOString().slice(0, 7);
}
/** The day on which a login goes. A mail that went out late moves it. */
const goes = ({ month, warned }: Quiet, months: number, now: number) => Math.max(endOf(month, months), (warned ?? now) + WARNING);

/** An owner of a studio signed in to make it. One without that proof was made by somebody at the database, and is not ours to delete. */
async function endUnused(env: Env, now: number) {
  const { results } = await env.DB.prepare(`SELECT id FROM "user" u WHERE emailVerified = 0 AND createdAt < ? AND NOT EXISTS (SELECT 1 FROM member WHERE user = u.id AND role = 'owner') ORDER BY createdAt LIMIT ${DELETIONS_A_RUN}`)
    .bind(new Date(now - UNUSED_DAYS * DAY).toISOString())
    .all<{ id: string }>();
  for (const { id } of results) {
    await env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('person.unused', ?, 'account to deleted', ?)").bind(id, Date.now()).run();
    await deletePerson(env, id);
  }
  return results.length;
}

/** The daily job: warns, then deletes whom it warned 30 days ago. */
export async function endQuietLogins(env: Env, now: number): Promise<string> {
  const unused = await endUnused(env, now);
  const said = (text: string) => (unused ? `${text}, ${unused} never used` : text);
  const db = env.DB;
  const { quiet_login_months, last_day } = await settings(db);
  // Once the service has a last day, everybody has to be able to come back for their data.
  if (quiet_login_months === "off" || last_day || !(await canMail(env))) return said("off");
  const months = Number(quiet_login_months);
  const due = await quiet(env, months, now + WARNING, now);
  let [told, gone] = [0, 0];
  // By chance: an address that takes no mail stays at the front of the list, and a hundred of them would use up the mails of every day.
  for (const one of due.filter(({ warned }) => warned === null).sort(() => Math.random() - 0.5)) {
    if (!(await takeOne("mails about quiet logins", MAILS_A_DAY, midnight()))) break;
    const until = dateInWords(goes(one, months, now));
    const text = `Nobody has signed in to your ScoreRoost account for a long time. We delete it on ${until}, because we do not keep an account that nobody uses.\n\nTo keep it, sign in once before that day, the way you always do. If you do not need it any more, there is nothing to do.\n`;
    // The mail goes first: a run that stops in between sends it twice, and never deletes somebody who heard nothing.
    if (!(await sendMail(env, { to: one.email, rank: "last", subject: `We delete your ScoreRoost account on ${until}`, text }))) continue;
    // Not when they signed in meanwhile: then their month is another one.
    await db
      .prepare('INSERT INTO last_sign_in (user, month, warned) SELECT id, ?2, ?3 FROM "user" WHERE id = ?1 ON CONFLICT DO UPDATE SET warned = excluded.warned WHERE month = excluded.month')
      .bind(one.user, one.month, now)
      .run();
    told++;
  }
  for (const { user } of due.filter((one) => one.warned !== null && goes(one, months, now) <= now).slice(0, DELETIONS_A_RUN)) {
    const [still] = await quiet(env, months, now, now, user); // Asked again right before.
    if (still?.warned == null || goes(still, months, now) > now) continue;
    // The line has the id and never the address, as on the desk.
    await db.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('person.quiet', ?, 'account to deleted', ?)").bind(user, Date.now()).run();
    await deletePerson(env, user);
    await notify(env, { email: still.email }, "quiet_deleted");
    gone++;
  }
  return said(`${told} told, ${gone} deleted`);
}

/** For the desk: who was warned or will be in the next 30 days. The list is there also when nothing is deleted. */
export async function quietNow(env: Env, now: number): Promise<OpsQuiet> {
  const { quiet_login_months: set, last_day } = await settings(env.DB);
  const months = set === "off" ? 24 : Number(set);
  const people = await quiet(env, months, now + WARNING, now);
  const mail = await canMail(env);
  const deletes = set !== "off" && !last_day && mail;
  return { months: set === "off" ? null : months, mail, deletes, people: people.slice(0, 200).map((one) => ({ user: one.user, email: one.email, month: one.month, warned: one.warned, goes: deletes && one.warned !== null ? goes(one, months, now) : null })), more: Math.max(0, people.length - 200) };
}
