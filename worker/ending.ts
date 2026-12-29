import { DAY, dateOf } from "./app-object/store";
import type { OpsEnding } from "./contract";
import { FETCH_DAYS, endOf, fetchUntil, isOver } from "./last-day";
import { midnight, takeOne } from "./limit";
import { dateInWords, plainName, sendMail } from "./mail";
import type { Reason } from "./reasons";
import { settings } from "./settings";

/*
 * The end of the service, so that every studio gets its players back in order. One row of `ops_setting` holds the last day.
 * From its first moment nobody new comes in, and no studio or app is made. After the last day the games stop: `isOver` in last-day.ts.
 * Signing in, the exports and the copy keys do not ask for it, so they work on. No job of ours deletes for it: that takes a person on the desk, for each studio.
 */

const AHEAD_DAYS = 30;
const LADDER = [30, 7, 1];
/** What the person at the desk types. */
export const WORD = "end the service";
// shortcut: our mail service has a limit a day that it does not publish and that grows with use, and sign-in needs its share. Raise this once the desk of Cloudflare shows ours.
export const MAILS_A_DAY = 200;

const HOLDS = "name = 'last_day' AND value = ?1";
const audit = (db: D1Database, from: string | null, to: string | null) =>
  db.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'service.last_day', NULL, ?, ? WHERE changes() > 0").bind(`last_day ${from ?? "none"} to ${to ?? "none"}`, Date.now());

/** Sets the last day, or moves it to a later one. `from` is the day that the person saw. So of two presses one counts, and an old page changes nothing. Says why not, or null. */
export async function setLastDay(db: D1Database, from: string | null, to: string, now: number): Promise<Reason | null> {
  if (isOver(from, now)) return "service_ended";
  if (to > "2099-12-31" || (from === null ? to < dateOf(now + AHEAD_DAYS * DAY) : to <= from)) return "bad_last_day";
  await db.batch([
    from === null
      ? db.prepare("INSERT INTO ops_setting (name, value) VALUES ('last_day', ?) ON CONFLICT DO NOTHING").bind(to)
      : db.prepare(`UPDATE ops_setting SET value = ?2 WHERE ${HOLDS}`).bind(from, to),
    audit(db, from, to),
  ]);
  return (await settings(db)).last_day === to ? null : "ending_changed"; // The same press again is fine.
}

/** The service goes on, as if nothing had been. Only before the end: after it the games were told not to come back. */
export async function callOff(db: D1Database, from: string, now: number): Promise<Reason | null> {
  if (isOver(from, now)) return "service_ended";
  await db.batch([db.prepare(`DELETE FROM ops_setting WHERE ${HOLDS}`).bind(from), audit(db, from, null)]);
  return (await settings(db)).last_day ? "ending_changed" : null;
}

/* ---- Mails. The daily job of the studios sends them: worker/studio-state.ts. Its lock lets one run in at a time. ---- */

/** Whole days from today to the last day, by the dates of UTC. Below zero after it. */
const daysTo = (day: string, now: number) => (Date.parse(day) - Date.parse(dateOf(now))) / DAY;
/** The warning whose time has come: the smallest that is not over. Null before the first. */
const stepOf = (day: string, now: number) => LADDER.filter((days) => daysTo(day, now) <= days).at(-1) ?? null;

type Reader = { user: string; email: string; studios: string; last_day: string | null; due: number };
/**
 * Everybody who hears of it: the owner of each studio, and its admins when it has none. Once each, with the names of their studios. `due`: their next mail waits.
 * A studio that we stopped is left out, because its people cannot download it. In a random order, so that addresses that never work do not hold up the others.
 */
const readers = async (db: D1Database, day: string, now: number) =>
  (
    await db
      .prepare(
        `SELECT u.id AS user, u.email, json_group_array(w.name) AS studios, e.last_day,
           iif(?1 = '', ifnull(e.last_day, '') <> '', e.user IS NULL OR e.last_day <> ?1 OR ifnull(?2 < ifnull(e.step, 99), 0)) AS due
         FROM workspace w JOIN member m ON m.workspace = w.id AND (m.role = 'owner' OR (m.role = 'admin' AND NOT EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = 'owner')))
           JOIN "user" u ON u.id = m.user LEFT JOIN ending_mail e ON e.user = u.id
         WHERE w.frozen IS NULL AND w.state <> 'deleting' GROUP BY u.id ORDER BY random()`,
      )
      .bind(day, day && stepOf(day, now))
      .all<Reader>()
  ).results;

/** Sends what is due, up to the limit of the day, and says how many went out. The rest waits for the next run, and so does one that failed. */
export async function tellEnding(env: Env, now: number): Promise<number> {
  const db = env.DB;
  const day = (await settings(db)).last_day;
  if (day && !(now < Date.parse(day) + (FETCH_DAYS + 1) * DAY)) return 0; // Too late to download, or no day that we wrote.
  const due = (await readers(db, day, now)).filter((one) => one.due);
  // Nobody has to hear any more that it goes on, so the list of who heard of the end goes.
  if (!day && !due.length) await db.prepare("DELETE FROM ending_mail").run();
  let sent = 0;
  for (const { user, email, studios, last_day } of due) {
    if (!(await takeOne("mails about the end", MAILS_A_DAY, midnight()))) break; // Also a try that fails counts: it may be the limit itself.
    // The mail goes first, as for the other warnings: a run that is cut off in between sends it twice, and never leaves it out.
    if (!(await sendMail(env, { to: email, ...(day ? ends(day, JSON.parse(studios), !!last_day && last_day !== day, now) : goesOn) }))) continue;
    await db
      .prepare('INSERT INTO ending_mail (user, last_day, step, told) SELECT id, ?2, ?3, ?4 FROM "user" WHERE id = ?1 ON CONFLICT DO UPDATE SET last_day = excluded.last_day, step = excluded.step, told = excluded.told')
      .bind(user, day, day ? stepOf(day, now) : null, now)
      .run();
    sent++;
  }
  return sent;
}

const listOf = (names: string[]) => names.map((name) => `- ${plainName(name)}\n`).join("");
/** One text for the first mail, each warning and a move, so that each says all of it. No link, as in our other mails. */
function ends(day: string, studios: string[], moved: boolean, now: number) {
  const [date, until, left] = [dateInWords(Date.parse(day)), dateInWords(fetchUntil(day)), daysTo(day, now)];
  const how = `Please download everything in your ${studios.length === 1 ? "studio" : "studios"}. You can do this until ${until}:\n${listOf(studios)}\nSign in the way you always do, open the settings of the studio, and press "Export the studio". An export key fetches the same file.\n`;
  if (left < 0) return { subject: "ScoreRoost has ended", text: `ScoreRoost has ended. Its last day was ${date}. Your games get no answer from it any more.\n\n${how}` };
  const when = left === 0 ? "today" : left === 1 ? "in 1 day" : `in ${left} days`;
  return {
    subject: moved ? `ScoreRoost ends later: on ${date}` : `ScoreRoost ends on ${date}, ${when}`,
    text: `${moved ? "We moved the end of ScoreRoost to a later day." : "ScoreRoost ends."} The last day is ${date}, ${when}. The day ends at midnight UTC.\n\nUntil then your games go on as before. After it, the API, the embeds, the score cards and the logos stop. New studios and apps cannot be made any more.\n\n${how}`,
  };
}
const goesOn = { subject: "ScoreRoost does not end", text: "We wrote to you that ScoreRoost ends. That is called off. Your studios, apps and players stay, and your games go on.\n\nThere is nothing to do.\n" };

/* ---- The desk ---- */

export async function endingNow(env: Env, now: number): Promise<OpsEnding> {
  const db = env.DB;
  const { last_day, studio_moves } = await settings(db);
  const day = endOf(last_day) === null ? null : last_day;
  const [people, left] = await Promise.all([
    readers(db, day ?? "", now),
    db.prepare("SELECT (SELECT count(*) FROM workspace) AS studios, (SELECT count(*) FROM app WHERE test_of IS NULL) AS apps").first<{ studios: number; apps: number }>(),
  ]);
  const wait = people.filter(({ due }) => due).length;
  return {
    last_day: day,
    over: isOver(day, now),
    fetch_until: day && dateOf(fetchUntil(day)),
    may_delete: day !== null && now >= endOf(day)! + FETCH_DAYS * DAY,
    first: dateOf(now + AHEAD_DAYS * DAY),
    word: WORD,
    mails: { sent: people.filter(({ due, last_day }) => !due && last_day !== null).length, wait, a_day: MAILS_A_DAY, held: studio_moves === "off" },
    left: left!,
  };
}
