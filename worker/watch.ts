import { appObject } from "./app-object";
import { DAY, HOUR, dateOf } from "./app-object/day";
import { measureStores } from "./backup";
import { type Rank, judge, near } from "./guard";
import { JOBS, type Job } from "./jobs";
import { midnight, takeOne } from "./limit";
import { forget, ownersOf, tellLimits } from "./limit-mails";
import { canMail, sendMail } from "./mail";
import { ownerMark } from "./mail-state";
import { alert, sendSummary } from "./alerts";
import { SOLVED_AFTER_DAYS, UNTIL_SOLVED, hourOf, report } from "./report";

/** A daily job and a daily copy have this long, so that one late start is not a fault. */
const LATE = 26 * HOUR;
/** Below this many rows a day, a jump costs too little to look at. */
const JUMP_ROWS = 100_000;
/** The hour of the day, in UTC, in which apps are asked about reported names. Morning in Europe, so that one is read the same day. */
const TELL_HOUR = 9;

/** The last run of each job, and whether it failed or is late. The desk shows the same. */
export async function jobStates(db: D1Database, now: number) {
  // With one max(), SQLite takes the other columns from the row that has it.
  const { results } = await db.prepare("SELECT job, max(started) AS started, ok FROM job_run GROUP BY job").all<{ job: string; started: number; ok: number | null }>();
  const first = await db.prepare("SELECT min(started) AS first FROM job_run").first<number>("first");
  return (Object.keys(JOBS) as Job[]).map((job) => {
    const last = results.find((run) => run.job === job);
    return {
      job,
      last: last?.started ?? null,
      // No end after an hour means that the run was cut off.
      failed: !!last && (last.ok === 0 || (last.ok === null && last.started < now - HOUR)),
      // A job that never ran is late only when others have run for that long: a new install is not late.
      late: (last?.started ?? first ?? now) < now - LATE,
    };
  });
}

/** When the backup job last went well, and whether that is too long ago for the apps that there are. */
export async function backupState(db: D1Database, now: number) {
  const { last, oldest } = (await db
    .prepare("SELECT (SELECT max(started) FROM job_run WHERE job = 'backup' AND ok = 1) AS last, (SELECT min(created) FROM app WHERE status <> 'deleting') AS oldest")
    .first<{ last: number | null; oldest: number | null }>())!;
  return { last, since: last ?? oldest ?? now, old: oldest !== null && (last ?? oldest) < now - LATE };
}

/** Below this many errors in an hour, a rise is no news. */
const MANY_ERRORS = 30;
/** The errors of the last 48 hours, this one too, and whether the last full hour had far more than the 7 days before it. An hour without a line counts as nothing. */
export async function errorHours(db: D1Database, now: number) {
  const before = 7 * 24;
  const full = hourOf(now - HOUR);
  const { results } = await db.prepare("SELECT hour, times FROM ops_error_hour WHERE hour >= ? AND hour <= ?").bind(hourOf(now - (before + 1) * HOUR), hourOf(now)).all<{ hour: string; times: number }>();
  const by = new Map(results.map(({ hour, times }) => [hour, times]));
  const usual = results.reduce((all, { hour, times }) => (hour < full ? all + times : all), 0) / before;
  const last = by.get(full) ?? 0;
  const hours = Array.from({ length: 48 }, (_, i) => hourOf(now - (47 - i) * HOUR)).map((hour) => ({ hour, times: by.get(hour) ?? 0 }));
  return { hours, usual, last, high: last >= MANY_ERRORS && last >= 5 * usual };
}

/** What Cloudflare lets one object hold, on its free plan and on the paid one (read on 2026-12-24). A full one refuses every write that grows it, scores too. */
const OBJECT_LIMITS = [1e9, 10e9];
/** The apps whose object is at 80% of a limit or more, by the size that they told D1 last. We cannot see the plan of the account, so one that is past the free limit is on the paid plan. */
export async function nearSize(db: D1Database, now: number) {
  const { results } = await db
    .prepare("SELECT app.id, app.name, max(storage) AS bytes FROM app CROSS JOIN usage_day ON usage_day.app = app.id AND day >= ? WHERE status <> 'deleting' GROUP BY app.id ORDER BY bytes DESC")
    .bind(dateOf(now - DAY))
    .all<{ id: string; name: string; bytes: number }>();
  return results.flatMap((app) => {
    const limit = OBJECT_LIMITS.find((most) => app.bytes < most) ?? OBJECT_LIMITS.at(-1)!;
    return app.bytes >= 0.8 * limit ? [{ ...app, limit, says: `${(app.bytes / 1e9).toFixed(1)} GB of the ${limit / 1e9} GB that Cloudflare's ${limit === OBJECT_LIMITS[0] ? "free" : "paid"} plan gives one app` }] : [];
  });
}

/** Apps that write far more today than in the 7 days before. A day without a line counts as nothing. */
export async function jumps(db: D1Database, now: number) {
  const { results } = await db
    .prepare(
      `SELECT app, app.name, rows_written AS rows FROM app CROSS JOIN usage_day AS today ON today.app = app.id AND today.day = ?1 WHERE rows_written > ?3 AND app.status <> 'deleting'
       AND rows_written >= 5 * (SELECT ifnull(sum(rows_written), 0) / 7.0 FROM usage_day WHERE app = today.app AND day >= ?2 AND day < ?1)`,
    )
    .bind(dateOf(now), dateOf(now - 7 * DAY), JUMP_ROWS)
    .all<{ app: string; name: string; rows: number }>();
  return results;
}

/** Mails the owners of a studio, once until `until` for each owner and each `what`. A mail that did not go out does not count, so a later run sends it. */
async function mailOwners(env: Env, workspace: string, what: string, subject: string, text: string, until: number, rank: Rank) {
  for (const owner of await ownersOf(env, [workspace])) {
    const once = `${what} ${owner.id}`; // Named by the person, so that it goes with their account.
    if (!(await takeOne(once, 1, until))) continue;
    if (!(await sendMail(env, { to: owner.email, subject, text, rank }))) await forget(env, [once]);
  }
}

/**
 * Tells the owners that visitors reported player names that nobody answered yet. The mail names no player and no name.
 * D1 does not know of a report, so each app that was used since yesterday is asked. A report is a use.
 * Once a day only, in one hour: each call wakes an app's object, and an owner gets one such mail a day at most.
 * shortcut: one call for each such app, each day. When that is many apps, let an app tell D1 with its usage.
 */
async function tellReported(env: Env, now: number) {
  const { results } = await env.DB.prepare("SELECT id, workspace, name, jurisdiction FROM app WHERE status = 'live' AND EXISTS (SELECT 1 FROM usage_day WHERE app = app.id AND day >= ?)")
    .bind(dateOf(now - DAY))
    .all<{ id: string; workspace: string; name: string; jurisdiction: DurableObjectJurisdiction }>();
  for (const app of results) {
    // One app that does not answer stops no other.
    try {
      if (!(await appObject(env, app).reportedNames()).of) continue;
      const text = `There are player names to look at in your app ${app.name}. Visitors reported them, or the AI check was not sure.\n\nSign in the way you always do and look at them in the app. Keep a name, or stop it for that player. They stay public until you decide.\n`;
      await mailOwners(env, app.workspace, `names reported ${app.id}`, "Player names in your app to look at", text, midnight(now), "last");
    } catch (error) {
      report({ event: "names_mail_failed", app: app.id, name: (error as Error).name, message: (error as Error).message });
    }
  }
}

/** Looks every hour for what we should know: a spending limit that is nearly used, a job that did not run, an old backup, a jump. It also mails app owners. Returns one line for the desk. */
export async function watch(env: Env, now: number): Promise<string> {
  // The files first: they can be fewer since the last hour, and then uploads go on. When R2 does not answer, the sizes of the hour before stand.
  await measureStores(env, now).catch((error: Error) => report({ event: "stores_not_measured", name: error.name, message: error.message }));
  await judge(env.DB, now, false, true, false); // Also when no app reports: a new day opens what was full.
  // The third kind of end for an error: it stopped. A mute that was for a time goes on.
  await env.DB.prepare("UPDATE ops_error SET solved = ?1, muted = iif(muted = ?3, NULL, muted) WHERE solved IS NULL AND last < ?2").bind(now, now - SOLVED_AFTER_DAYS * DAY, UNTIL_SOLVED).run();
  const [errors, limits, jobs, backup, jumped, large] = await Promise.all([errorHours(env.DB, now), near(env.DB, now), jobStates(env.DB, now), backupState(env.DB, now), jumps(env.DB, now), nearSize(env.DB, now)]);
  const day = dateOf(now);
  const desk = (page: string) => `On the desk: ${env.AUTH_ORIGIN}/ops${page}`;
  // An address that was chosen for another owner is of no use any more.
  await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'alert_to' AND value ->> 'owner' <> ?").bind(ownerMark(env)).run();
  // A failure here must not hold back the alerts below.
  await tellLimits(env, limits, now).catch((error: Error) => report({ event: "limit_mail_failed", name: error.name, message: error.message }));
  if (new Date(now).getUTCHours() === TELL_HOUR && (await canMail(env))) await tellReported(env, now);
  const late = jobs.filter((job) => job.late);
  if (errors.high) await alert("errors", `rise ${day}`, DAY, "far more errors than usual", `Errors in the last full hour: ${errors.last}\nUsual in an hour: ${errors.usual.toFixed(1)}\nA new version, a fault at Cloudflare or a flood of calls can be the reason.\n${desk("/errors")}`);
  for (const { job, last } of late) {
    await alert("jobs", `late ${job} ${day}`, DAY, `the job ${job} is late`, `Job: ${job}\nLast start: ${last ? new Date(last).toISOString() : "never"}\n${desk("/errors/jobs")}`);
  }
  if (backup.old) await alert("jobs", `backup ${day}`, DAY, "the backup is old", `Newest backup: ${backup.last ? new Date(backup.last).toISOString() : "none"}\n${desk("/errors/jobs")}`);
  for (const { app, rows } of jumped) {
    await alert("apps", `jump ${app} ${day}`, DAY, "an app writes far more than before", `App: ${app}\nRows written today: ${rows}\n${desk(`/apps/${app}`)}`);
  }
  for (const { id, limit, says } of large) {
    await alert("apps", `size ${id} ${limit}`, 7 * DAY, "an app has little room left", `App: ${id}\nStored: ${says}\nA full app refuses scores. Give its game saves less room, or remove old guests.\n${desk(`/apps/${id}`)}`);
  }
  await sendSummary(env, now); // The last one, so that it has what was found just now.
  return `${limits.length} near a limit, ${late.length} late jobs, ${backup.old ? "backup old" : "backup fine"}, ${jumped.length} jumps`;
}
