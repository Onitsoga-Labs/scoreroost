import { appObject } from "./app-object";
import { type Actor, type App, trail } from "./apps";
import type { SignInIds, SignInWays, SteamUses } from "./contract";
import { openPlaySecret, openSteamKey, sealPlaySecret, sealSteamKey } from "./public-keys";
import { STEAM_GONE_DAYS } from "./end-dates";
import { DAY } from "./app-object/day";
import { midnight, takeOne } from "./limit";
import type { Reason } from "./reasons";
import { MOST_SIGN_IN_IDS } from "./sign-in-words";
import { isPaused, keyRefused } from "./steam";

/** The client ids of a studio at Google and Apple. A token counts only when it was made for one of them: worker/calls/sign-in.ts. */
export async function signInIdsOf(db: D1Database, workspace: string): Promise<SignInIds> {
  const row = await db.prepare("SELECT google_clients, apple_clients FROM workspace WHERE id = ?").bind(workspace).first<{ google_clients: string; apple_clients: string }>();
  return { google: JSON.parse(row?.google_clients ?? "[]"), apple: JSON.parse(row?.apple_clients ?? "[]") };
}

const BOTH = ["google", "apple"] as const;
/** What is in the first and not in the second, each as `google:<id>`. */
export const idsBeside = (these: SignInIds, those: SignInIds) => BOTH.flatMap((provider) => these[provider].filter((id) => !those[provider].includes(id)).map((id) => `${provider}:${id}`));

const MOST = 6; // Ids in one line of the log. More of them are only counted.

/** Saves the ids when they still are what the person had read. False when somebody changed them meanwhile: the last one must not take away what the other added. */
export async function saveSignInIds(db: D1Database, actor: Actor, was: SignInIds, now: SignInIds) {
  const lists = (ids: SignInIds) => BOTH.map((provider) => JSON.stringify(ids[provider]));
  const did = [...idsBeside(now, was).map((id) => `+${id}`), ...idsBeside(was, now).map((id) => `-${id}`)];
  const [saved] = await db.batch([
    db
      .prepare("UPDATE workspace SET google_clients = ?2, apple_clients = ?3 WHERE id = ?1 AND google_clients = ?4 AND apple_clients = ?5 AND (google_clients <> ?2 OR apple_clients <> ?3)")
      .bind(actor.workspace, ...lists(now), ...lists(was)),
    trail(db, actor, `studio.sign_in ${did.slice(0, MOST).join(" ")}${did.length > MOST ? ` …${did.length - MOST}` : ""}`),
  ]);
  // The same press twice finds them saved.
  return saved!.meta.changes > 0 || lists(await signInIdsOf(db, actor.workspace)).join() === lists(now).join();
}

/* Play Games: a client ID with its secret. The secret goes in and is never shown again. */

export async function waysOf(db: D1Database, workspace: string): Promise<SignInWays> {
  const [ids, play, steam] = await Promise.all([
    signInIdsOf(db, workspace),
    db.prepare("SELECT client FROM play_games_client WHERE workspace = ? ORDER BY created, client").bind(workspace).all<{ client: string }>(),
    db.prepare("SELECT steam_app FROM steam_app WHERE workspace = ? AND closing IS NULL ORDER BY created, steam_app").bind(workspace).all<{ steam_app: number }>(),
  ]);
  return { ...ids, play_games: play.results.map(({ client }) => client), steam: steam.results.map(({ steam_app }) => steam_app) };
}

/** The secret of one client of this studio, or null. */
export async function playSecretOf(db: D1Database, workspace: string, client: string) {
  const row = await db.prepare("SELECT sealed FROM play_games_client WHERE workspace = ? AND client = ?").bind(workspace, client).first<{ sealed: string }>();
  return row && openPlaySecret(workspace, client, row.sealed);
}

/** Adds a client, or gives one that is there a new secret. False when the studio has too many. */
export async function savePlayClient(db: D1Database, actor: Actor, client: string, secret: string) {
  const [saved] = await db.batch([
    db
      .prepare(
        `INSERT INTO play_games_client (workspace, client, sealed, created) SELECT ?1, ?2, ?3, ?4
         WHERE (SELECT count(*) FROM play_games_client WHERE workspace = ?1 AND client <> ?2) < ?5
         ON CONFLICT DO UPDATE SET sealed = excluded.sealed`,
      )
      .bind(actor.workspace, client, sealPlaySecret(actor.workspace, client, secret), Date.now(), MOST_SIGN_IN_IDS),
    trail(db, actor, `studio.sign_in +play_games:${client}`),
  ]);
  return saved!.meta.changes > 0;
}

export const dropPlayClient = (db: D1Database, actor: Actor, client: string) =>
  db.batch([db.prepare("DELETE FROM play_games_client WHERE workspace = ? AND client = ?").bind(actor.workspace, client), trail(db, actor, `studio.sign_in -play_games:${client}`)]);

/* Steam: an App ID with a publisher key. The key goes in and is never shown again. */

/** The apps of a studio that send scores to Steam. Also those whose key was removed, while their scores still come off. */
export async function steamUsesOf(db: D1Database, workspace: string): Promise<SteamUses> {
  const { results } = await db.prepare("SELECT steam_app AS app_id, app FROM steam_app WHERE workspace = ? AND app IS NOT NULL ORDER BY created, steam_app").bind(workspace).all<SteamUses["uses"][number]>();
  return { uses: results };
}

/** The key for one Steam app of this studio, or null. One that was removed only still takes scores off Steam. */
export async function steamKeyOf(db: D1Database, workspace: string, steamApp: number) {
  const row = await db.prepare("SELECT sealed FROM steam_app WHERE workspace = ? AND steam_app = ? AND closing IS NULL").bind(workspace, steamApp).first<{ sealed: string }>();
  return row && openSteamKey(workspace, steamApp, row.sealed);
}

const [STUDIO_TRIES, COPY_TRIES] = [10, 50]; // A day.
/** Saves a key that Steam took, for a new app or in the place of the old one. Or why not. A key that was on its way out stays then. */
export async function saveSteamKey(env: Env, actor: Actor, steamApp: number, key: string): Promise<Reason | null> {
  const db = env.DB;
  const { steam } = await waysOf(db, actor.workspace);
  if (!steam.includes(steamApp) && steam.length >= MOST_SIGN_IN_IDS) return "too_many_steam_apps";
  if (isPaused(steamApp, key)) return "steam_refused";
  // Wrong keys make Valve slow down the addresses that all studios of the copy share. The studio comes first, so that one that is full takes nothing from the others.
  if (!(await takeOne(`steam keys of ${actor.workspace}`, STUDIO_TRIES, midnight())) || !(await takeOne("steam keys", COPY_TRIES, midnight()))) return "too_many_steam_tries";
  const no = await keyRefused(steamApp, key);
  if (no) return no;
  const [saved] = await db.batch([
    db
      .prepare(
        `INSERT INTO steam_app (workspace, steam_app, sealed, created) SELECT ?1, ?2, ?3, ?4
         WHERE (SELECT count(*) FROM steam_app WHERE workspace = ?1 AND steam_app <> ?2) < ?5 AND EXISTS (SELECT 1 FROM workspace WHERE id = ?1 AND state <> 'deleting')
         ON CONFLICT DO UPDATE SET sealed = excluded.sealed, closing = NULL`,
      )
      .bind(actor.workspace, steamApp, sealSteamKey(actor.workspace, steamApp, key), Date.now(), MOST_SIGN_IN_IDS),
    trail(db, actor, `studio.sign_in +steam:${steamApp}`),
  ]);
  if (!saved!.meta.changes) return "too_many_steam_apps";
  // What Steam refused with the old key goes at once.
  const app = await appAtSteam(db, actor.workspace, steamApp);
  if (app) await appObject(env, app).newSteamKey();
  return null;
}
/** Our app that is connected with this Steam app. */
const appAtSteam = (db: D1Database, workspace: string, steamApp: number) =>
  db.prepare("SELECT app.id, app.jurisdiction, app.status FROM steam_app JOIN app ON app.id = steam_app.app WHERE steam_app.workspace = ? AND steam_app = ?").bind(workspace, steamApp).first<Pick<App, "id" | "jurisdiction" | "status">>();

/**
 * Without the key nothing goes to Steam, so the app that sent its scores there forgets the SteamIDs of its players first.
 * With `takeOff` its scores come off Steam before that, which takes 2 days at most. The key opens no sign-in from now on.
 */
export async function dropSteamKey(env: Env, actor: Actor, steamApp: number, takeOff = false): Promise<Reason | null> {
  const db = env.DB;
  const app = await appAtSteam(db, actor.workspace, steamApp);
  if (takeOff && app && (await steamWaits(env, actor.workspace, app.id))) return "closed_for_now"; // The players are not back yet.
  const gone = trail(db, actor, `studio.sign_in -steam:${steamApp}`);
  if (app && takeOff) {
    // First the mark: when the rest fails, no sign-in has the key, and the daily cleanup takes the row.
    await db.batch([db.prepare("UPDATE steam_app SET closing = ? WHERE workspace = ? AND steam_app = ?").bind(steamEnd(), actor.workspace, steamApp), gone]);
    if (await appObject(env, app).leaveSteam(actor)) return null;
  } else if (app) await appObject(env, app).disconnectSteam(actor);
  await db.batch([db.prepare("DELETE FROM steam_app WHERE workspace = ? AND steam_app = ?").bind(actor.workspace, steamApp), ...(app && takeOff ? [] : [gone])]);
  return null;
}
/** Whether players of the studio, or only of this app, wait for the end of a restore before their scores can come off Steam. The object says it too, because an app can be suspended in the middle of one. */
export async function steamWaits(env: Env, workspace: string, app: string | null = null) {
  const { results } = await env.DB.prepare("SELECT app.id, app.jurisdiction, app.status, app.rewound_json IS NOT NULL AS away FROM steam_app JOIN app ON app.id = steam_app.app WHERE steam_app.workspace = ?1 AND (?2 IS NULL OR app.id = ?2)").bind(workspace, app).all<Pick<App, "id" | "jurisdiction" | "status"> & { away: number }>();
  for (const one of results) if (one.status === "restoring" || one.away || (await appObject(env, one).restoredAt()) !== undefined) return true;
  return false;
}
/** Until when a key that was removed may still take scores off. */
export const steamEnd = () => Date.now() + STEAM_GONE_DAYS * DAY;

/* The one app of the studio whose scores go to a Steam app. Only the app's object calls these two: it has the players. */

/** Which Steam app this app is connected with, or null. */
export const steamAppFor = (db: D1Database, app: string) => db.prepare("SELECT steam_app FROM steam_app WHERE app = ?").bind(app).first<number>("steam_app");

/** Or why not. The same again changes nothing. */
export async function connectSteamApp(db: D1Database, actor: Actor, app: string, steamApp: number): Promise<Reason | null> {
  const { results } = await db.prepare("SELECT steam_app, app FROM steam_app WHERE workspace = ? AND closing IS NULL").bind(actor.workspace).all<{ steam_app: number; app: string | null }>();
  const row = results.find((one) => one.steam_app === steamApp);
  if (!row) return "unknown_steam_app";
  if (row.app === app) return null;
  if (results.some((one) => one.app === app)) return "steam_connected";
  const [saved] = await db.batch([
    db.prepare("UPDATE steam_app SET app = ?1 WHERE workspace = ?2 AND steam_app = ?3 AND app IS NULL AND EXISTS (SELECT 1 FROM app WHERE id = ?1 AND workspace = ?2 AND test_of IS NULL AND status <> 'deleting')").bind(app, actor.workspace, steamApp),
    trail(db, actor, `app.steam ${steamApp}`, app),
  ]);
  return saved!.meta.changes ? null : "steam_app_taken";
}
/** The app sends nothing there any more. A key that was removed goes with it. */
export const letGoOfSteam = (db: D1Database, app: string) => [db.prepare("DELETE FROM steam_app WHERE app = ? AND closing IS NOT NULL").bind(app), db.prepare("UPDATE steam_app SET app = NULL WHERE app = ?").bind(app)];
export const steamOff = (db: D1Database, actor: Actor, app: string) => trail(db, actor, "app.steam_off", app);
/** The key that the app's alarm sends with, and whether the app may send. Null when the app is not connected any more. It opens a removed key too. */
export async function steamForAlarm(db: D1Database, app: string) {
  const row = await db
    .prepare("SELECT s.workspace, s.steam_app, s.sealed, app.status = 'live' AND w.frozen IS NULL AS live FROM steam_app s LEFT JOIN app ON app.id = s.app LEFT JOIN workspace w ON w.id = app.workspace WHERE s.app = ?")
    .bind(app)
    .first<{ workspace: string; steam_app: number; sealed: string; live: number | null }>();
  return row && { steamApp: row.steam_app, key: openSteamKey(row.workspace, row.steam_app, row.sealed), live: row.live === 1 };
}
