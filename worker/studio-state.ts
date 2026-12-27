import { DAY } from "./app-object/store";
import { trail } from "./apps";
import { deleteStudio } from "./deletion";
import { tellEnding } from "./ending";
import { isOver } from "./last-day";
import { takeOne } from "./limit";
import { dateInWords, plainName, sendMail } from "./mail";
import { alert } from "./alerts";
import { settings } from "./settings";
import { LOST_DAYS, QUIET_DAYS, playedIn, quietSince, waitedDays } from "./waits";

/*
 * Every move of a studio that no person makes: one without an owner is warned and deleted. A deletion and a handover move it too.
 * Two people, or two runs of the job, can move one studio at the same moment. So each move is one statement that asks again for what we read before.
 */

/** The warnings before a studio is deleted, in days. The next one is always the one after `warned`, so a job that did not run for weeks leaves none out. */
const LADDER = [30, 7, 1];
const STALE = 2 * DAY; // A date that is over for longer: the job was off, we had stopped the studio, or it was still played. What was said before that does not count any more.
/** Who stands in the trail for what we do. */
export const US = "scoreroost";

type Studio = {
  id: string;
  name: string;
  frozen: number | null;
  state: string;
  state_until: number | null;
  warned: number | null;
  owner: string | null;
};
const studioNow = (db: D1Database, workspace: string) =>
  db
    .prepare(
      `SELECT w.id, w.name, w.frozen, w.state, w.state_until, w.warned, m.user AS owner
       FROM workspace w LEFT JOIN member m ON m.workspace = w.id AND m.role = 'owner' WHERE w.id = ?`,
    )
    .bind(workspace)
    .first<Studio>();

/** The studio is as we read it, and we did not stop it. A statement has its own values from ?6 on. */
const SAME = `id = ?2 AND frozen IS NULL AND state = ?3 AND state_until IS ?4 AND warned IS ?5
  AND (SELECT user FROM member WHERE workspace = ?2 AND role = 'owner') IS ?1`;
const same = (s: Studio) => [s.owner, s.id, s.state, s.state_until, s.warned];

/** One move with its line in the trail. */
const move = (db: D1Database, s: Studio, what: string, set: string, values: unknown[] = [], and = "") => [
  db.prepare(`UPDATE workspace SET ${set} WHERE ${SAME} ${and}`).bind(...same(s), ...values),
  trail(db, { user: US, workspace: s.id }, what),
];

/* ---- The daily job ---- */

const LOCK = "studio moves";
const LONGEST = 20 * 60_000; // A cron run ends after 15 minutes. So a run that was cut off holds nobody up on the next day.

/** Moves every studio whose day has come. A second run at the same time does nothing, so nobody gets a mail twice. */
export async function moveStudios(env: Env, now: number): Promise<string> {
  const db = env.DB;
  const { studio_moves, last_day } = await settings(db);
  if (studio_moves === "off") return "turned off";
  if (!(await takeOne(LOCK, 1, Date.now() + LONGEST))) return "another run is not done yet";
  const did: Record<string, number> = {};
  const failed: unknown[] = [];
  try {
    // First, because it has a last day of its own to keep.
    await tellEnding(env, now).then((told) => told && (did["told about the end"] = told), (error) => failed.push(error));
    // After the last day nobody can play, so a studio that is loved looks quiet. Then none moves, and none is deleted by itself.
    const { results } = await db
      .prepare(
        `SELECT id FROM workspace WHERE NOT ?2 AND frozen IS NULL AND state = 'closing' AND state_until <= ?1 ORDER BY id`,
      )
      .bind(now + LADDER[0]! * DAY, isOver(last_day, now) ? 1 : 0)
      .all<{ id: string }>();
    for (const { id } of results) {
      // One that fails does not keep the others waiting.
      try {
        const what = await moveOne(env, id, now);
        if (what) did[what] = (did[what] ?? 0) + 1;
      } catch (error) {
        failed.push(error);
      }
    }
  } finally {
    await db.prepare("DELETE FROM verification WHERE id = ?").bind(LOCK).run();
  }
  if (failed.length) throw failed[0];
  return saidOf(did);
}
const saidOf = (did: Record<string, number>) => Object.entries(did).map(([what, times]) => `${times} ${what}`).join(", ") || "nothing to do";

/** What happened to one studio, in words for the line of the job. */
async function moveOne(env: Env, id: string, now: number) {
  const s = await studioNow(env.DB, id);
  if (!s || s.frozen !== null || s.state !== "closing") return null;
  const until = s.state_until;
  if (until === null || s.owner !== null) return null; // Whoever becomes the owner opens it: SETTLE in handover.ts. So one with an owner is never deleted here.
  const admins = await adminsOf(env.DB, s);
  // The last admin is gone too, so nobody is left to warn.
  if (!admins.length) return until <= now ? remove(env, s, admins, now) : null;
  const step = LADDER[LADDER.indexOf(s.warned ?? 0) + 1];
  if (step !== undefined) return until <= now + step * DAY ? warn(env, s, admins, step, now) : null;
  if (until > now) return null;
  // The last warning is an old one, and nobody expects the deletion any more. One that is played stays anyway, and needs no mails.
  if (until < now - STALE && !(await isPlayed(env.DB, s, now))) return warn(env, s, admins, LADDER[1]!, now);
  return remove(env, s, admins, now);
}

/**
 * Sends one warning. The date is then so many days from now, also when the mail did not go out. So nothing is deleted before the last warning was accepted.
 * The mail goes first: a run that is cut off in between sends it twice, and never leaves it out.
 */
async function warn(env: Env, s: Studio, admins: string[], step: number, now: number) {
  const until = now + step * DAY;
  const sent = await tell(env, admins, deletedSoon(s, step, until));
  if (!sent && (await isLost(env.DB, s, now)))
    await alert(
      "people",
      `studio ${s.id} lost`,
      WEEK,
      "our mails about a studio do not go out",
      `Studio: ${s.id}\nNo warning went out on ${LOST_DAYS} days in a row. It is not deleted before one does.\nOn the desk: ${env.AUTH_ORIGIN}/ops/studios/${s.id}`,
    );
  // A mail that did not go out leaves the studio at the step before, so that the next run tries this one again.
  await env.DB.batch(move(env.DB, s, sent ? `studio.warn ${step}` : "studio.wait", "state_until = ?6, warned = ?7", [until, sent ? step : (LADDER[LADDER.indexOf(step) - 1] ?? null)]));
  return sent ? "warned" : "not warned";
}

/** Whether no warning went out today and on the days before. */
const isLost = async (db: D1Database, s: Studio, now: number) => (await db.prepare(`SELECT ${waitedDays("?", now)} AS n`).bind(s.id).first<number>("n"))! >= LOST_DAYS - 1;

const WEEK = 7 * DAY - DAY / 24; // The job runs once a day, and not to the second.
const PLAYED = playedIn("?2", "?6");
const isPlayed = async (db: D1Database, s: Studio, now: number) => !!(await db.prepare(`SELECT 1 FROM workspace WHERE ${SAME} AND ${PLAYED}`).bind(...same(s), quietSince(now)).first());

/** Deletes a studio whose time is over. One that is still played stays, and a person at our side decides. */
async function remove(env: Env, s: Studio, admins: string[], now: number) {
  const db = env.DB;
  // From here on nobody can save it any more. finish_deletions looks for this state, so it also finishes a run that is cut off here.
  const [taken] = await db.batch(move(db, s, "studio.delete", "state = 'deleting'", [quietSince(now)], `AND NOT ${PLAYED}`));
  if (!taken!.meta.changes) {
    if (!(await isPlayed(db, s, now))) return null;
    await alert(
      "people",
      `studio ${s.id} played`,
      WEEK,
      "a studio should be deleted, and is still played",
      `Studio: ${s.id}\nIts time is over, and its apps had events in the last ${QUIET_DAYS} days. It stays until you decide.\nOn the desk: ${env.AUTH_ORIGIN}/ops/studios/${s.id}`,
    );
    return "still played";
  }
  try {
    await deleteStudio(env, s.id);
  } finally {
    // Also when it stopped half way: the next daily job finishes it, and by then nobody knows whom to tell.
    await tell(env, admins, wasDeleted(s));
  }
  return "deleted";
}

/* ---- Mails. None has a link: a mail that asks for a sign-in teaches people to trust the next one that does. ---- */

type Mail = { subject: string; text: string };

/** The addresses of the admins: nobody else is told about a studio without an owner. */
async function adminsOf(db: D1Database, s: Studio) {
  const { results } = await db.prepare("SELECT u.email FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ? AND m.role = 'admin' ORDER BY m.created, m.user").bind(s.id).all<{ email: string }>();
  return results.map(({ email }) => email);
}

/** Whether one admin was told. */
async function tell(env: Env, admins: string[], mail: Mail) {
  let one = false;
  for (const to of admins) one = (await sendMail(env, { to, ...mail })) || one;
  return one;
}

const inDays = (days: number) => (days === 1 ? "1 day" : `${days} days`);
const deletedSoon = (s: Studio, days: number, until: number): Mail => ({
  subject: `Your studio is deleted in ${inDays(days)}`,
  text: `Your studio ${plainName(s.name)} is closing. We delete it on ${dateInWords(until)}, in ${inDays(days)}, with its apps and players.\n\nIt has no owner now. An admin of it can become its owner.\n\nUntil then you can download everything in it, under Settings of the studio.\n`,
});
const wasDeleted = (s: Studio): Mail => ({
  subject: "Your studio was deleted",
  text: `Your studio ${plainName(s.name)} was deleted, with its apps and players. Its time to close was over.\n\nYour account and your other studios stay as they were.\n`,
});
