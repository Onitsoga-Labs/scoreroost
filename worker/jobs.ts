import { DAY, dateOf } from "./app-object/store";
import { APP, type App } from "./apps";
import { backUp, drop, finishRestores, listed } from "./backup";
import { NOTE, deleteApp, deletePerson, deleteStudio } from "./deletion";
import { D1_TABLES } from "./end-dates";
import { checkProofs } from "./proof";
import { cleanUnused } from "./pictures";
import { endQuietLogins } from "./quiet-logins";
import { askForRefunds } from "./refunds";
import { report } from "./report";
import { forgetDeletedAccounts } from "./steam-deleted";
import { moveStudios } from "./studio-state";
import { watch } from "./watch";

/** Removes what has reached its end date in D1. Runs once a day, and running it twice does no harm. */
export async function cleanD1(db: D1Database, now: number) {
  await db.batch(
    Object.entries(D1_TABLES).flatMap(([table, end]) => {
      if (typeof end === "string") return [];
      const before = now - end.days * DAY;
      return [db.prepare(`DELETE FROM ${table} WHERE ${end.column} < ?`).bind(end.column === "day" ? dateOf(before) : end.iso ? new Date(before).toISOString() : before)];
    }),
  );
  // An agent that renews every hour leaves a used token each time, with a sealed copy of the next ones that is of use for 30 seconds.
  // Then the approvals with no token left. An agent that nobody let in stays longer: it keeps its id on disk, and would be stuck without us knowing it.
  const [season, month, yesterday, today] = [90, 30, 1, 0].map((days) => new Date(now - days * DAY).toISOString());
  await db.batch([
    db.prepare("DELETE FROM oauthRefreshToken WHERE revoked < ?").bind(month),
    db.prepare("UPDATE oauthRefreshToken SET rotationReplayResponse = NULL WHERE rotationReplayExpiresAt < ? AND rotationReplayResponse IS NOT NULL").bind(today),
    db.prepare("DELETE FROM oauthConsent WHERE updatedAt < ? AND NOT EXISTS (SELECT 1 FROM oauthRefreshToken t WHERE t.clientId = oauthConsent.clientId AND t.userId = oauthConsent.userId)").bind(yesterday),
    db.prepare("DELETE FROM agent_studio WHERE NOT EXISTS (SELECT 1 FROM oauthConsent a WHERE a.clientId = client AND a.userId = user)"),
    db.prepare("DELETE FROM oauthClient WHERE createdAt < ? AND NOT EXISTS (SELECT 1 FROM oauthConsent a WHERE a.clientId = oauthClient.clientId)").bind(season),
    // An older version deletes a studio or an app and does not know this table. A key of theirs must not outlive them.
    db.prepare("DELETE FROM outside_key WHERE workspace NOT IN (SELECT id FROM workspace) OR (app IS NOT NULL AND app NOT IN (SELECT id FROM app))"),
  ]);
}

const NOTE_DAYS = 60; // As long as the deleted list of players, and longer than D1 can go back.

/** Goes on with a deletion that stopped half way, and repeats those that an older D1 brought back. One that fails does not keep the others waiting. */
async function finishDeletions(env: Env, now: number) {
  const notes = await listed(env, "deleted/");
  const [old, kept] = [notes.filter(({ uploaded }) => +uploaded < now - NOTE_DAYS * DAY), notes.filter(({ uploaded }) => +uploaded >= now - NOTE_DAYS * DAY)];
  await drop(env, old.map(({ key }) => key));
  const ids = (kind: string) => JSON.stringify(kept.flatMap(({ key }) => (NOTE.exec(key)?.[1] === kind ? [NOTE.exec(key)![2]] : [])));

  const failed: unknown[] = [];
  // The studios first: a person who comes back with an old D1 must not leave a deleted one to its admins.
  const { results: studios } = await env.DB.prepare("SELECT id FROM workspace WHERE state = 'deleting' OR id IN (SELECT value FROM json_each(?))").bind(ids("studio")).all<{ id: string }>();
  for (const { id } of studios) await deleteStudio(env, id).catch((error) => failed.push(error));
  const { results: people } = await env.DB.prepare('SELECT id FROM "user" WHERE id IN (SELECT value FROM json_each(?))').bind(ids("person")).all<{ id: string }>();
  for (const { id } of people) await deletePerson(env, id).catch((error) => failed.push(error));
  const { results: apps } = await env.DB.prepare(`SELECT ${APP} FROM app WHERE status = 'deleting' OR id IN (SELECT value FROM json_each(?))`).bind(ids("app")).all<App>();
  for (const app of apps) await deleteApp(env, app).catch((error) => failed.push(error));
  if (failed.length) throw failed[0];
  return `${people.length + studios.length + apps.length} finished`;
}

/** The deletions that waited until our scores were off Steam: app-object/steam.ts. The app's own alarm does that, and lets go of the row when it is over. */
async function finishGoodbyes(env: Env) {
  const { results: apps } = await env.DB.prepare(`SELECT ${APP} FROM app WHERE status = 'deleting' AND id NOT IN (SELECT app FROM steam_app WHERE app IS NOT NULL)`).all<App>();
  const failed: unknown[] = [];
  for (const app of apps) await deleteApp(env, app).catch((error) => failed.push(error));
  const { results: studios } = await env.DB.prepare("SELECT id FROM workspace WHERE state = 'deleting' AND id NOT IN (SELECT workspace FROM app)").all<{ id: string }>();
  for (const { id } of studios) await deleteStudio(env, id).catch((error) => failed.push(error));
  if (failed.length) throw failed[0];
  return `${apps.length + studios.length} finished`;
}

/** What runs by itself. The ops desk can start each one by its name. Every job may run twice. A job returns one line about what it did, without names of people. */
export const JOBS = {
  // The pictures that nothing shows go with the cleanup. The weekly check of the directory's proofs runs with the cleanup: it asks each site once in 7 days.
  clean: { cron: "15 3 * * *", run: (env: Env, now: number) => cleanD1(env.DB, now).then(() => cleanUnused(env, now)).then(() => checkProofs(env, now)) },
  logins: { cron: "15 3 * * *", run: endQuietLogins },
  finish_deletions: { cron: "15 3 * * *", run: finishDeletions },
  studios: { cron: "15 3 * * *", run: moveStudios },
  steam_deleted: { cron: "15 3 * * *", run: forgetDeletedAccounts }, // The last of these, because Steam can be slow.
  // It goes on where the last one stopped, so a night that runs out of time still gets to every app. After the first one there is nothing left to do as a rule.
  backup: { cron: "30 3-8 * * *", run: backUp },
  watch: { cron: "7 * * * *", run: (env: Env, now: number) => watch(env, now) }, // watch.ts reads this list, so it is named only when it runs.
  restores: { cron: "7 * * * *", run: finishRestores }, // Each job of an hour runs after the one before it, so a long restore holds up no warning.
  goodbyes: { cron: "7 * * * *", run: finishGoodbyes },
  voided: { cron: "7 * * * *", run: askForRefunds }, // The last of the hour, because Google can be slow.
};
export type Job = keyof typeof JOBS;

/** Runs one job, and writes down how it went. A failure goes to the desk, and does not stop the other jobs. The job runs also when D1 cannot take the line. */
export async function runJob(env: Env, job: Job, now: number) {
  const failed = (error: unknown) => {
    const { name, message } = error as Error;
    report({ event: "job_failed", job, name, message });
    return name;
  };
  const line = await env.DB.prepare("INSERT INTO job_run (job, started) VALUES (?, ?) RETURNING id").bind(job, Date.now()).first<number>("id").catch(() => null);
  let ok = true;
  let note = "";
  try {
    note = await JOBS[job].run(env, now);
  } catch (error) {
    ok = false;
    note = failed(error);
  }
  await env.DB.prepare("UPDATE job_run SET ended = ?, ok = ?, note = ? WHERE id = ?").bind(Date.now(), ok ? 1 : 0, note || null, line).run().catch(failed);
  return ok;
}
