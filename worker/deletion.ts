import { appObject } from "./app-object";
import { APP, type App, alone, trail } from "./apps";
import { OUTSIDE, SUMS, judge } from "./guard";
import { DAY } from "./app-object/store";
import { barredHash, sealed } from "./auth";
import { codeOfHour, codesOfDay, codesTo, codesToInvited, tagsOf } from "./code";
import { comeBack, forgetBackups } from "./backup";
import { stopOldCopyKeys } from "./copies";
import { ownedBy } from "./gate";
import { endRecords } from "./live";
import { isOwner, notify } from "./mail";
import { closeOnline, closeStudios } from "./online";
import { codesToNew } from "./new-email";
import { forgetPictures } from "./pictures";
import { NO_OWNER_DAYS } from "./plans";
import { report } from "./report";
import { alert } from "./alerts";
import { letGoOfSteam, steamEnd } from "./sign-in-ids";
import { mayEnd } from "./waits";

const BARRED_DAYS = 365;
/** The name under which worker/people.ts counts the invites to an address. It never holds the address. */
export const inviteMails = (email: string) => `invites to ${sealed(email)}`;

/**
 * What was deleted, by its id and nothing more. It is in R2, so that it outlives D1: when D1 goes back to an older state, the daily job deletes these again.
 * It is written first, so that the job also finishes a deletion that stopped half way. For a studio its state does that.
 */
const note = (env: Env, kind: "app" | "studio" | "person", id: string, text = "") => env.BACKUPS.put(`deleted/${kind}/${id}`, text);
export const NOTE = /^deleted\/(app|studio|person)\/(.+)$/;

/**
 * Deletes an app with everything in it. A call that stopped half way goes on with the next one: every step may run twice.
 * False while its scores still come off Steam. The app is closed by then, and the job `goodbyes` goes on when that is over: after 2 days at the latest.
 */
export async function deleteApp(env: Env, app: App): Promise<boolean> {
  const db = env.DB;
  await note(env, "app", app.id);
  await db.batch([
    // From here on no key, page or agent opens it. The person may want the name again at once.
    // The space in front: no name that a person types starts with one, so no other app can have this name already.
    db.prepare("UPDATE app SET status = 'deleting', name = ' ' || id WHERE id = ?").bind(app.id),
    db.prepare("DELETE FROM api_key WHERE app = ?").bind(app.id),
    db.prepare("DELETE FROM public_key WHERE app = ?").bind(app.id),
    db.prepare("DELETE FROM outside_key WHERE app = ?").bind(app.id),
    db.prepare("DELETE FROM listing WHERE app = ?").bind(app.id),
    db.prepare("DELETE FROM profile WHERE app = ?").bind(app.id),
  ]);
  await closeOnline(env, [app]);
  // From an earlier minute it comes back first, or all of it could come back after the end: worker/backup.ts.
  const back = await comeBack(env, app).then(
    () => true,
    (error: Error) => (report({ event: "not_brought_back", app: app.id, name: error.name, message: error.message }), false),
  );
  // Its test app goes with it, and first: that row points at this one.
  const test = await db.prepare(`SELECT ${APP} FROM app WHERE test_of = ?`).bind(app.id).first<App>();
  if (test) await deleteApp(env, test);
  const steam = await db.prepare("SELECT closing FROM steam_app WHERE app = ?").bind(app.id).first<{ closing: number | null }>();
  // `closing`: the studio goes too, and its owner said that the scores come off first.
  if (steam && (steam.closing === null ? await appObject(env, app).steamLeaves() : await appObject(env, app).leaveSteam(null))) return false;
  await db.batch(letGoOfSteam(db, app.id)); // The Steam app and its key belong to the studio.
  // The object counts more than it told D1. A deletion that starts again finds it empty, and then this writes nothing. A failure is no reason to keep the players.
  await appObject(env, app).tellAll().catch((error: Error) => report({ event: "usage_failed", app: app.id, name: error.name, message: error.message }));
  // A room deletes itself by its own clock too, so a failure is no reason to keep the players.
  await endRecords(appObject(env, app)).catch((error: Error) => report({ event: "rooms_not_ended", app: app.id, name: error.name, message: error.message }));
  await appObject(env, app).wipe(true);
  if (!back) {
    // Then its next start may still go to another moment. So it starts now, and that one is emptied as well.
    await appObject(env, app).restart().catch(() => {});
    await appObject(env, app).wipe(true);
  }
  await forgetBackups(env, app.id);
  await forgetPictures(env, { workspace: app.workspace, app: app.id });
  // The row goes last: as long as it is there, the daily job comes back to the app.
  // What it used stays with its studio, in the same change, or a new app would start the day of the spending limits again.
  await db.batch([
    db
      .prepare(`INSERT INTO spend_day (day, workspace, ${SUMS}) SELECT day, ?2, ${SUMS} FROM usage_day WHERE app = ?1 ON CONFLICT DO UPDATE SET ${SUMS.map((one) => `${one} = ${one} + excluded.${one}`)}`)
      .bind(app.id, app.workspace),
    ...["usage_day WHERE app", "deleted_player WHERE app", "app WHERE id"].map((from) => db.prepare(`DELETE FROM ${from} = ?`).bind(app.id)),
  ]);
  await judge(db);
  return true;
}

/** Deletes a studio with everything in it, for all its people. A call that stopped half way goes on with the next one. It ends early while the scores of an app come off Steam, as above. */
export async function deleteStudio(env: Env, workspace: string): Promise<void> {
  const db = env.DB;
  // First everybody is out, or one of them could make an app while we delete. gate.ts does not know this state, so nothing new comes in either.
  // The apps close in the same moment, or their keys would work on after a stop half way, with nobody left who can stop them. The daily job finds the studio by its state.
  await db.batch([
    db.prepare("UPDATE workspace SET state = 'deleting' WHERE id = ?").bind(workspace),
    ...["member", "invite", "copy_key", "play_games_client", "outside_key"].map((from) => db.prepare(`DELETE FROM ${from} WHERE workspace = ?`).bind(workspace)),
    db.prepare("DELETE FROM steam_app WHERE workspace = ? AND (closing IS NULL OR app IS NULL)").bind(workspace),
    db.prepare("UPDATE app SET status = 'deleting' WHERE workspace = ?").bind(workspace),
  ]);
  await closeStudios(env, "?", workspace); // All at once, and not each when its turn comes.
  await note(env, "studio", workspace);
  const { results: apps } = await db.prepare(`SELECT ${APP} FROM app WHERE workspace = ?`).bind(workspace).all<App>();
  let gone = true;
  for (const app of apps) gone = (await deleteApp(env, app)) && gone;
  if (!gone) return;
  await forgetPictures(env, { workspace });
  // The row goes last: as long as it is there, the daily job comes back to the studio.
  // What it used goes to the copy itself, without the id of the studio.
  await db.batch([
    db
      .prepare(`INSERT INTO spend_day (day, workspace, ${[...SUMS, ...OUTSIDE]}) SELECT day, '', ${[...SUMS, ...OUTSIDE]} FROM spend_day WHERE workspace = ? ON CONFLICT DO UPDATE SET ${[...SUMS, ...OUTSIDE].map((one) => `${one} = ${one} + excluded.${one}`)}`)
      .bind(workspace),
    ...["spend_day WHERE workspace", "trail WHERE workspace", "workspace WHERE id"].map((from) => db.prepare(`DELETE FROM ${from} = ?`).bind(workspace)),
  ]);
  await judge(db);
}

/** Everybody else in a studio, for a mail. Read in the same batch as the change, because then they can be out of it. */
const othersIn = (db: D1Database, workspace: string, user: string | null) =>
  db.prepare('SELECT u.email, m.role, w.name AS studio FROM member m JOIN "user" u ON u.id = m.user JOIN workspace w ON w.id = m.workspace WHERE m.workspace = ? AND m.user IS NOT ?').bind(workspace, user);
type Other = { email: string; role: string; studio: string };

/**
 * Deletes the studio of its owner and tells everybody else in it. False, and nothing happens, when this person does not own it any more, or when we stopped it, unless `stopped`.
 * Without a `user` it is our desk. Then everybody in it is told, and it happens only while the studio waits for us.
 * `takeOff`: our scores come off Steam first. Without it they stay there, also when that ran already.
 */
export async function endStudio(env: Env, workspace: string, user: string | null, stopped = false, takeOff = false): Promise<boolean> {
  const db = env.DB;
  const [others, marked] = await db.batch<Other>([
    othersIn(db, workspace, user),
    // A handover can come first by a moment. From here on nobody can take it, and the daily job finds it when we stop half way.
    user === null
      ? db.prepare(`UPDATE workspace AS w SET state = 'deleting' WHERE id = ? AND ${mayEnd(Date.now())}`).bind(workspace)
      : db.prepare(`UPDATE workspace SET state = 'deleting' WHERE id = ?1 AND id IN (${ownedBy("?2")}) AND (frozen IS NULL OR ?3)`).bind(workspace, user, stopped ? 1 : 0),
    user === null
      ? db.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.delete', ?, 'studio to deleted', ? WHERE changes() > 0").bind(workspace, Date.now())
      : trail(db, alone(user), `workspace.delete ${workspace}`),
    // In the same change, so that a deletion that stops half way knows it.
    db
      .prepare(`${takeOff ? "UPDATE steam_app SET closing = ifnull(closing, ?2)" : "DELETE FROM steam_app"} WHERE workspace = ?1 AND ?2 > 0 AND EXISTS (SELECT 1 FROM workspace WHERE id = ?1 AND state = 'deleting')`)
      .bind(workspace, steamEnd()),
  ]);
  if (!marked!.meta.changes) return false;
  await Promise.all(others!.results.map(({ email, studio }) => notify(env, { email }, "studio_deleted", { studio })));
  await deleteStudio(env, workspace);
  return true;
}

/** Whether a studio `w` outlives the account of its owner, ?1: it has an admin who can take it, and we stopped none of the three. */
export const STAYS = `(w.frozen IS NULL AND w.state <> 'deleting' AND NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = ?1) AND EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = 'admin' AND user NOT IN (SELECT user FROM frozen_person)))`;

/**
 * Leaves a studio without an owner to its admins, for 30 days. False when it does not stay.
 * `again`: this account was deleted before, and an older D1 brought it back. A studio that went with it has a note of its own and is gone by now.
 * So one that is still here went to somebody else after that moment. It stays, also without an admin, with no end date, until our desk looks at it.
 */
async function leaveToAdmins(env: Env, workspace: string, user: string, again: boolean): Promise<boolean> {
  const db = env.DB;
  const now = Date.now();
  const until = now + NO_OWNER_DAYS * DAY;
  const [others, closed] = await db.batch<Other & { state_until: number | null }>([
    othersIn(db, workspace, user),
    db
      .prepare(`UPDATE workspace AS w SET state = 'closing', state_until = iif(${STAYS}, ?3, NULL), warned = NULL WHERE id = ?2 AND id IN (${ownedBy("?1")}) AND (${STAYS} OR (?4 AND w.state <> 'deleting')) RETURNING state_until`)
      .bind(user, workspace, until, again ? 1 : 0),
    db.prepare("DELETE FROM member WHERE workspace = ? AND user = ? AND changes() > 0").bind(workspace, user),
    trail(db, { user, workspace }, "workspace.no_owner"),
    // An offer of our desk has no maker, so it does not go with the member. Without an owner an admin takes the studio.
    db.prepare("DELETE FROM handover WHERE workspace = ? AND changes() > 0").bind(workspace),
    ...stopOldCopyKeys(db, { user, workspace }),
  ]);
  const [left] = closed!.results;
  if (!left) return false;
  if (left.state_until === null) {
    await alert(
      "people",
      `studio ${workspace} kept`,
      DAY,
      "a studio came back without its owner",
      `Studio: ${workspace}\nIts owner in this older D1 deleted the account later. No note says that the studio was deleted too, so it has another owner by now.\nIt stays, without an end date, until you make that person the owner on its page.\nOn the desk: ${env.AUTH_ORIGIN}/ops/studios/${workspace}`,
    );
    return true;
  }
  await Promise.all(others!.results.filter(({ role }) => role === "admin").map(({ email, studio }) => notify(env, { email }, "no_owner", { studio, until })));
  return true;
}

/**
 * Deletes a person with the studios that they own, the apps, members and invites in those, their agents and their sessions.
 * A studio with an admin stays for 30 days without an owner.
 * What stays in the studio of somebody else is the trail, which names the person by their bare id for a year. So does ops_audit. A key or a picture that they made there goes on, and names nobody any more.
 * When it stops half way, the daily job finishes it.
 */
export async function deletePerson(env: Env, user: string): Promise<void> {
  const db = env.DB;
  // "done": the studios were dealt with. When we find that, this is not the first time.
  const again = (await (await env.BACKUPS.get(`deleted/person/${user}`))?.text()) === "done";
  if (!again) await note(env, "person", user);
  const email = await db.prepare('SELECT lower(email) AS email FROM "user" WHERE id = ?').bind(user).first<string>("email");
  // First every way in closes, or an agent could make a new app while we delete.
  await db.batch([
    // The freeze goes with the person and the studio. Without this line whoever we stopped would delete the account and come back.
    db
      .prepare(`INSERT OR REPLACE INTO barred (hash, until) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM frozen_person WHERE user = ?3) OR EXISTS (SELECT 1 FROM workspace WHERE frozen IS NOT NULL AND id IN (${ownedBy("?3")}))`)
      .bind(barredHash(email ?? ""), Date.now() + BARRED_DAYS * DAY, user),
    // The registrations of their agents, unless somebody else let the same one in. Their approvals and tokens go with them.
    db
      .prepare(
        `DELETE FROM oauthClient WHERE (userId = ?1 OR clientId IN (SELECT clientId FROM oauthConsent WHERE userId = ?1))
           AND NOT EXISTS (SELECT 1 FROM oauthConsent o WHERE o.clientId = oauthClient.clientId AND o.userId IS NOT ?1)`,
      )
      .bind(user),
    ...["oauthAccessToken", "oauthRefreshToken", "oauthConsent", "session"].map((table) => db.prepare(`DELETE FROM ${table} WHERE userId = ?`).bind(user)),
    db.prepare("DELETE FROM agent_key WHERE user = ?").bind(user),
  ]);

  const { results: owned } = await db.prepare(ownedBy("?")).bind(user).all<{ workspace: string }>();
  // Each step asks again who owns it: somebody can say yes to a handover at this moment, and then it is theirs.
  for (const { workspace } of owned) if (!(await leaveToAdmins(env, workspace, user, again))) await endStudio(env, workspace, user, true);
  if (!again) await note(env, "person", user, "done");

  await db.batch([
    // Their agents' studios and the offers of a handover go with it, by the database.
    db.prepare("DELETE FROM member WHERE user = ?").bind(user),
    ...["api_key", "public_key"].map((table) => db.prepare(`UPDATE ${table} SET created_by = NULL WHERE created_by = ?`).bind(user)),
    // These two columns take no NULL. A copy key without its maker opens nothing, and it was stopped before.
    db.prepare("UPDATE copy_key SET created_by = '' WHERE created_by = ?").bind(user),
    db.prepare("UPDATE picture SET made_by = '' WHERE made_by = ?").bind(user),
    db.prepare("DELETE FROM trail WHERE workspace = ?").bind(user), // The lines about the account: `alone` in worker/apps.ts.
    // For them, from whoever, and by them, to whoever.
    db.prepare("DELETE FROM invite WHERE created_by = ? OR email = ?").bind(user, email),
    // Open codes: one by email has a keyed hash for a name, and one for an agent holds the person's id. The counts of today name the id too.
    // Only the counts of new apps and studios stay until midnight, under a keyed hash: a new account must not start them again.
    db.prepare("DELETE FROM verification WHERE identifier = ? OR instr(identifier, ?2) > 0 OR instr(value, ?2) > 0").bind(sealed(`sign-in-otp-${email}`), user),
    db.prepare("DELETE FROM verification WHERE identifier = ?").bind(inviteMails(email ?? "")),
    db.prepare("DELETE FROM verification WHERE identifier IN (?, ?, ?, ?, ?, ?)").bind(codesTo(email ?? ""), codesOfDay(email ?? ""), codeOfHour(email ?? ""), tagsOf(email ?? ""), codesToInvited(email ?? ""), codesToNew(email ?? "")),
    // The owner of the copy also chose an address for the alerts.
    ...(email && isOwner(email, env) ? [db.prepare("DELETE FROM ops_setting WHERE name = 'alert_to'")] : []),
    db.prepare("DELETE FROM account WHERE userId = ?").bind(user),
    db.prepare('DELETE FROM "user" WHERE id = ?').bind(user),
  ]);
}
