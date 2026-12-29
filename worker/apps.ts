import { createHash, randomBytes } from "node:crypto";
import { appObject } from "./app-object";
import { DAY, HOUR } from "./app-object/day";
import { signInAfter, signInChanges } from "./app-object/sign-in-setup";
import { placeHash } from "./auth";
import type { KeyHint } from "./contract";
import { TIMES, TIME_NAMES, type Time } from "./end-dates";
import { type Role, TAKES_NEW, still } from "./gate";
import { type Room, guards, judge, roomOf } from "./guard";
import { midnight, takeOne } from "./limit";
import { OWN, drawingAt } from "./looks";
import { NEW_APPS_A_DAY, limitsOf } from "./plans";
import { FOR_CHILDREN } from "./profile";
import { PART_LISTS, PART_SETTINGS, type PartList, type Setup, type SignInSettings, setup } from "./schemas";
import { type OwnWords, ownAfter } from "./clef-words";
import { GOES_ON, LAST_DAY, isEnding } from "./settings";
import { MOST_KEYS } from "./numbers";
import type { SecretKind } from "./which-key";

export type App = { id: string; workspace: string; name: string; jurisdiction: DurableObjectJurisdiction; children?: boolean; status: "live" | "suspended" | "restoring"; room: Room; created: number; test_of: string | null; key?: string; key_kind?: SecretKind }; // `children`: the profile says that it is made for them. Only the gates of both APIs read that. `key`: the first characters of the secret key that asked, when one did, and `key_kind` what it may do.
/** The columns of an App, in a query on `app`. `guards` is what the spending limits need: `placed` makes the room of it. */
export const APP = `id, workspace, name, jurisdiction, status, created, test_of, ${guards()}`;
/** The row of an app as the code uses it. */
export const placed = <Row extends { guards: string }>({ guards, ...row }: Row) => ({ ...row, room: roomOf(guards) });
type Stored<Row> = Omit<Row, "room"> & { guards: string };
const oneApp = async <Row = App>(query: D1PreparedStatement) => {
  const row = await query.first<Stored<Row>>();
  return row && (placed(row) as unknown as Row);
};
/** The logo that an app shows, in a query on `app`: a test app shows that of its live app. NULL for a picture that /picture does not show, because we stopped the app or the studio. */
export const LOGO = `(SELECT iif(live.logo GLOB 'own:*' OR (live.status IN ('live', 'restoring') AND w.frozen IS NULL), live.logo, NULL) FROM app live JOIN workspace w ON w.id = live.workspace WHERE live.id = ifnull(app.test_of, app.id)) AS logo`;
/** The same for its banner. */
export const BANNER = LOGO.replaceAll("live.logo GLOB 'own:*' OR ", "").replaceAll("logo", "banner");
export type Key = { name: string; prefix: string; kind: SecretKind; created: number; last_used: number | null; revoked: number | null; works: boolean };
/** Who makes a change: a person's id, the studio that they are in, and the agent that does it for them. The gate gives this, never the request. */
export type Actor = { user: string; workspace: string; role: Role; via?: string };

/** Asked again after a wait for somebody outside: what is written once a restore began is gone after it. */
export const isLive = async (db: D1Database, app: string) => (await db.prepare("SELECT 1 FROM app WHERE id = ? AND status = 'live'").bind(app).first()) !== null;
/** Why an app takes nothing now, or null when it does. While we load a backup, the game's server must try again, and not give up. */
export const shut = ({ status }: App) => (status === "live" ? null : status === "restoring" ? "closed_for_now" : "suspended");

const OVERLAP = DAY; // How long the old key works beside the new one, when a rotation asks for that.

/** Whether a key opens anything, with the time of now as its number. `revoked` is when a key stops: that can be ahead, after a rotation. */
export const WORKS = "ifnull(revoked, 9e15) > ?";

/** The one form of a secret key. A person's own key must have it too, so that nobody registers a weak one. */
export const SECRET_KEY = /^sr_sk_[A-Za-z0-9_-]{43}$/;
export const PREFIX = 12;
/** A secret key, a copy key or an agent key anywhere in a text. No input of ours takes one. */
export const WHOLE_KEY = /sr_[sca]k_[A-Za-z0-9_-]{20,}/;
export const hashOfKey = (key: string) => createHash("sha256").update(key).digest("hex");
export const newId = () => randomBytes(12).toString("base64url");

/** Who stands in the trail for what we do. */
export const US = "scoreroost";
/** One line for a change, for the batch that makes the change. When the statement before it changed nothing, no line is written, unless `always`. */
export const trail = (db: D1Database, { user, workspace, via }: Omit<Actor, "role">, what: string, app: string | null = null, always = false) =>
  db
    .prepare("INSERT INTO trail (workspace, app, who, via, what, time) SELECT ?, ?, ?, ?, ?, ? WHERE ? OR changes() > 0")
    .bind(workspace, app, user, via ?? null, what, Date.now(), always ? 1 : 0);

/** For a line about the account and not about a studio: the person's id stands in the place of the studio. */
export const alone = (user: string) => ({ user, workspace: user });

/**
 * The app that a secret key belongs to, or null. A key with a wrong form never reaches the database.
 * The hash is the lookup, so there is no secret to compare. A revoked key stops here at the next request.
 */
export async function appOfKey(db: D1Database, key: string, wait: (work: Promise<unknown>) => void) {
  if (!SECRET_KEY.test(key)) return null;
  const hash = hashOfKey(key);
  const row = await db
    .prepare(
      `SELECT app.id, workspace, app.name, jurisdiction, iif(frozen IS NULL, status, 'suspended') AS status, app.created, test_of, (status = 'restoring' OR rewound_json IS NOT NULL) AS restoring, prefix AS key, api_key.kind AS key_kind, last_used, state, ${guards()},
         ifnull((SELECT value FROM ops_setting WHERE name = 'intake'), 'on') AS intake, ${LAST_DAY}, ${FOR_CHILDREN} AS children
       FROM api_key JOIN app ON app.id = api_key.app JOIN workspace ON workspace.id = app.workspace WHERE hash = ? AND ${WORKS} AND status <> 'deleting'`,
    )
    .bind(hash, Date.now())
    .first<Stored<App> & { last_used: number | null; intake: string; last_day: string | null; state: string; restoring: number }>();
  if (!row) return null;
  const { last_used, ...found } = placed(row);
  const app = { ...found, children: !!found.children };
  const now = Date.now();
  // At most once an hour, or a busy key would write a row for each request.
  if (!last_used || last_used < now - HOUR) {
    wait(db.prepare("UPDATE api_key SET last_used = ? WHERE hash = ? AND ifnull(last_used, 0) < ?").bind(now, hash, now - HOUR).run());
  }
  return app;
}

/** For agents, which reach one studio. An app of this studio, or null for one that is not there and one that belongs to somebody else. */
export const appIn = (db: D1Database, { workspace }: Actor, id: string) =>
  oneApp(db.prepare(`SELECT ${APP} FROM app WHERE id = ? AND workspace = ? AND status <> 'deleting'`).bind(id, workspace));

export const appsOf = async (db: D1Database, { workspace }: Pick<Actor, "workspace">) =>
  (await db.prepare(`SELECT ${APP} FROM app WHERE workspace = ? AND status <> 'deleting' ORDER BY created`).bind(workspace).all<Stored<App>>()).results.map(placed);

/** For our pages: the apps of all the studios that a person is in, with how many keys that work each has. */
export const appsFor = async (db: D1Database, user: string) =>
  (
    await db
      .prepare(`SELECT ${APP}, ${LOGO}, (SELECT count(*) FROM api_key WHERE api_key.app = app.id AND ${WORKS}) AS keys FROM app WHERE workspace IN (SELECT workspace FROM member WHERE user = ?) AND status <> 'deleting' ORDER BY created`)
      .bind(Date.now(), user)
      .all<Stored<App> & { keys: number; logo: string | null }>()
  ).results.map(placed);

/** An app as a menu shows it. Our own drawings have an address too. A logo that is only a letter has none. */
export async function faceOf(env: Env, { id, name }: { id: string; name: string }) {
  const row = await env.DB.prepare(`SELECT ${LOGO}, ${BANNER} FROM app WHERE id = ?`).bind(id).first<{ logo: string | null; banner: string | null }>();
  const at = (stored: string | null | undefined) => {
    const own = /^own:(\d+)$/.exec(stored ?? "")?.[1];
    return !stored ? null : own === undefined ? `${env.AUTH_ORIGIN}/picture/${stored}` : drawingAt(env.AUTH_ORIGIN, OWN[Number(own)]!);
  };
  return { name, logo: at(row?.logo), banner: at(row?.banner) };
}

/** The app of a page that anybody with the link can open. Null when there is none. `more` is one more value that the page needs. */
export const appOfPage = async (db: D1Database, id: string, more = "NULL") =>
  /^[A-Za-z0-9_-]{16}$/.test(id)
    ? oneApp<App & { intake: string; last_day: string | null; more: string | null }>(db
        .prepare(
          `SELECT app.id, app.workspace, app.name, jurisdiction, iif(w.frozen IS NULL, app.status, 'suspended') AS status, app.created, test_of, ${guards()},
             ifnull((SELECT value FROM ops_setting WHERE name = 'intake'), 'on') AS intake, ${LAST_DAY}, ${more} AS more
           FROM app JOIN workspace w ON w.id = app.workspace WHERE app.id = ? AND app.status <> 'deleting'`,
        )
        .bind(id))
    : null;

type Mechanic = { key: string; unchecked?: boolean; off?: boolean; steam?: unknown };
type Sent = { [time in Time]?: number } & { guest_days?: number; names?: Setup["names"]; checks?: Setup["checks"]; check_config?: Setup["check_config"]; show_platforms?: boolean; feedback?: boolean; friends?: Setup["friends"]; online?: boolean; unique_visitors?: boolean; sign_in?: SignInSettings; privacy_url?: string | null; saves?: Setup["saves"]; complete?: boolean; config?: { key: string; value: unknown; note?: string | null; for?: object[] | null }[]; segments?: { key: string; when: object; off?: boolean }[]; boards?: { key: string; unchecked?: boolean; archived?: boolean; public?: boolean; page?: boolean; steam?: unknown; keep_periods?: number | null; creations?: boolean }[]; streaks?: Mechanic[]; goals?: Mechanic[]; counters?: { key: string; for: string; public?: boolean; secret: boolean; off: boolean }[] };

/**
 * Whether a save changes how long things stay, turns player names on or off or changes how they work, turns an AI check on or off or changes its wording, shows players the platforms, lets players send messages, turns friends on or off or changes who may ask, turns online status on or off, counts unique visitors, changes sign-in by email or the sign-in page, changes where the privacy notice is, changes game saves, opens a total to everybody, opens a board's own page, marks a board, a streak or an achievement with `unchecked`, changes one that has it, changes live config, which every copy of the game reads, or changes who is in a player segment that live config names. Each needs the right to manage the app.
 * The page needs no public key, and a public key needs that right too. Closing a page is anybody's who may change boards.
 * Such a one takes scores or actions from anybody with the public key, so every change of it counts: opening it again, or a looser limit.
 * By value, so that a member may send back what is stored. A field that is left out stays, or gets its default, which `sent` already has.
 * With `complete`, a board without `archived` is open, and a board that is left out is closed: worker/app-object/setup.ts.
 */
export const opensUp = (all: Sent, saved: Sent) => {
  const { names, checks, check_config, show_platforms, feedback, friends, online, unique_visitors, sign_in, privacy_url, saves, complete, config, segments, guest_days, streaks = [], goals = [], boards = [], counters = [], ...times } = all;
  if (guest_days !== undefined && guest_days !== saved.guest_days) return true;
  if (TIME_NAMES.some((time) => times[time] !== undefined && times[time] !== (saved[time] ?? TIMES[time].most))) return true; // Fewer days delete, and more keep things longer.
  if (names !== undefined && !!names !== !!saved.names) return true;
  // Every setting of names: who may set one, and what a board shows of it.
  if (names && typeof names === "object" && Object.entries(names).some(([field, value]) => JSON.stringify(value) !== JSON.stringify((saved.names as Record<string, unknown>)[field]))) return true;
  if (Object.entries(checks ?? {}).some(([name, is]) => is !== undefined && is !== !!saved.checks?.[name as keyof typeof checks])) return true; // On sends names, countries, messages or what the server has to Cloudflare's model, and off shows the names that wait and that our own list does not stop. With `unseen` a name can show that no model saw.
  if (check_config && JSON.stringify(ownAfter(saved.check_config as OwnWords, check_config)) !== JSON.stringify(ownAfter(saved.check_config as OwnWords))) return true; // With another wording or number a check can let everything through.
  if (show_platforms && !saved.show_platforms) return true; // It shows something to everybody. Turning it off is open to anybody who may change boards.
  if (saves !== undefined && JSON.stringify([saves?.from, saves?.room_mb]) !== JSON.stringify([saved.saves?.from, saved.saves?.room_mb])) return true; // Off ends what players saved.
  if (unique_visitors && !saved.unique_visitors) return true; // Players then have to be asked. Turning it off is open to anybody who may change boards.
  if (privacy_url !== undefined && privacy_url !== (saved.privacy_url ?? null)) return true; // Public pages link to it.
  if (signInChanges(signInAfter({}, saved.sign_in), sign_in)) return true; // Players then type an address, and a page sends them to one of ours. Off keeps some of them out.
  if (friends !== undefined && friends !== (saved.friends ?? null)) return true; // Players then find each other, and off or down removes what they had.
  if (online !== undefined && online !== !!saved.online) return true; // Friends then see who is there, and off ends what each player chose.
  if (feedback && !saved.feedback) return true; // Players then write to the studio, and it holds what they wrote.
  // A public total: marking it opens it, and so does turning on one that is marked.
  const shown = new Map(saved.counters?.map((one) => [one.key, one]));
  const readable = (one?: { public?: boolean; off: boolean }) => !!one?.public && !one.off;
  if (counters.some((one) => readable({ ...one, public: (one.public ?? shown.get(one.key)?.public) && one.for === "everyone" && !one.secret }) && !readable(shown.get(one.key)))) return true;
  const values = new Map(saved.config?.map((one) => [one.key, one]));
  const sets = config?.some(({ key, value, note, for: by }) => {
    const old = values.get(key);
    if (value === null || !old) return value !== null || !!old;
    return JSON.stringify(value) !== JSON.stringify(old.value) || (note !== undefined && note !== (old.note ?? null)) || (by !== undefined && JSON.stringify(by) !== JSON.stringify(old.for ?? null));
  });
  if (partsChange(all, saved, !!complete)) return true;
  if (sets || (complete && config && saved.config?.some(({ key }) => !config.some((one) => one.key === key)))) return true;
  // A value has others for the players of a segment, so who is in that segment decides which value they get.
  const named = new Set(saved.config?.flatMap((one) => ((one.for ?? []) as { segment: string }[]).map(({ segment }) => segment)));
  const moves = saved.segments?.some(({ key, when, off }) => {
    if (!segments || !named.has(key)) return false;
    const now = segments.find((one) => one.key === key);
    if (!now) return !!complete && !off; // The save turns off what it leaves out.
    return !!now.off !== !!off || JSON.stringify(now.when) !== JSON.stringify(when);
  });
  if (moves) return true;
  // What goes to Steam, where everybody sees it.
  const maps = (sent: { key: string; steam?: unknown }[], saved: { key: string; steam?: unknown }[] = []) =>
    sent.some(({ key, steam }) => steam !== undefined && JSON.stringify(steam) !== JSON.stringify(saved.find((one) => one.key === key)?.steam ?? null));
  if (maps(boards, saved.boards) || maps(goals, saved.goals)) return true;
  const stored = new Map(saved.boards?.map((board) => [board.key, board]));
  if (boards.some(({ key, creations }) => creations !== undefined && creations !== !!stored.get(key)?.creations)) return true; // Players then share what they made.
  if (boards.some(({ key, keep_periods: keep }) => keep !== undefined && keep !== (stored.get(key)?.keep_periods ?? null))) return true; // As the times above: a smaller number deletes.
  const changes = boards.some((board) => {
    const old = stored.get(board.key) as Record<string, unknown> | undefined;
    if ((board.public ?? old?.public) && (board.page ?? old?.page) && !(old?.public && old.page)) return true;
    if (!old?.unchecked) return board.unchecked === true;
    const read = complete ? { ...board, archived: board.archived ?? false } : board;
    return Object.entries(read).some(([field, value]) => value !== undefined && JSON.stringify(value) !== JSON.stringify(old[field]));
  });
  const closes = !!complete && (saved.boards ?? []).some(({ key, unchecked, archived }) => unchecked && !archived && !boards.some((board) => board.key === key));
  return changes || closes || moved(streaks, saved.streaks, !!complete) || moved(goals, saved.goals, !!complete);
};

/** Whether a save changes a new part: its settings or a thing in its lists. Items are open to a member too, while only the server uses them. */
function partsChange(sent: object, saved: object, complete: boolean) {
  const [now, old] = [sent, saved] as Record<string, unknown>[] as [Record<string, unknown>, Record<string, unknown>];
  const differs = (value: unknown, is: unknown) => value !== undefined && JSON.stringify(value) !== JSON.stringify(is ?? null) && !(value === false && !is);
  if (PART_SETTINGS.some((name) => differs(now[name], old[name]))) return true;
  const byServer = ((old.item_use as { from?: string } | undefined)?.from ?? "server") === "server";
  return [...(Object.keys(PART_LISTS) as PartList[]), "experiments"].some((list) => {
    if (!now[list] || (list === "items" && byServer)) return false;
    const [things, had] = [now[list], old[list] ?? []] as Record<string, unknown>[][] as [Record<string, unknown>[], Record<string, unknown>[]];
    if (complete && list !== "items" && list !== "products" && had.some(({ key, off }) => !off && !things.some((one) => one.key === key))) return true; // It turns off what it leaves out.
    return things.some((one) => {
      const before = had.find(({ key }) => key === one.key);
      return !before || Object.entries(one).some(([field, value]) => differs(value, before[field]));
    });
  });
}

/** The same for streaks and achievements. A save has the times of a goal as numbers, and what is stored has them as texts. */
function moved(sent: Mechanic[], saved: Mechanic[] = [], complete: boolean) {
  const stored = new Map(saved.map((one) => [one.key, one as Record<string, unknown>]));
  const text = (value: unknown, field: string) => JSON.stringify((field === "starts" || field === "ends") && typeof value === "number" ? new Date(value).toISOString() : value);
  const changes = sent.some((one) => {
    const old = stored.get(one.key);
    return old?.unchecked ? Object.entries(one).some(([field, value]) => value !== undefined && text(value, field) !== text(old[field], field)) : one.unchecked === true;
  });
  return changes || (complete && saved.some(({ key, unchecked, off }) => unchecked && !off && !sent.some((one) => one.key === key)));
}

/** Takes one of the day's new apps from the owner of a studio, whoever asks. It counts by the owner's inbox, so that neither a new studio nor a new account gives a fresh day. False for a studio without an owner. */
async function takeNewApp(db: D1Database, workspace: string, kind: "apps" | "test-apps") {
  const owner = await db.prepare("SELECT u.email FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ? AND m.role = 'owner'").bind(workspace).first<string>("email");
  return owner !== null && takeOne(`${kind}:${placeHash(owner)}`, NEW_APPS_A_DAY, midnight());
}

/** Why createApp or createTestApp gave none. */
export const whyNoApp = async (db: D1Database) => ((await isEnding(db)) ? "service_ending" : "too_many_apps");

/** Creates an app. The same name again gives the app that exists, so that an agent may repeat the call. Null when the studio is full or takes nothing new, when its owner has made enough today, or when the service ends: `whyNoApp`. */
export async function createApp(db: D1Database, actor: Actor, name: string) {
  const existing = () => oneApp(db.prepare(`SELECT ${APP} FROM app WHERE workspace = ? AND name = ? AND status <> 'deleting'`).bind(actor.workspace, name));
  const old = await existing();
  if (old) return old;
  // A test app takes no place: each live app can have one.
  const studio = await db
    .prepare(`SELECT limits_json, (SELECT count(*) FROM app WHERE workspace = w.id AND test_of IS NULL) AS apps FROM workspace w WHERE id = ? AND ${TAKES_NEW} AND ${GOES_ON}`)
    .bind(actor.workspace)
    .first<{ limits_json: string | null; apps: number }>();
  if (!studio) return null;
  const { apps } = limitsOf(studio);
  if (studio.apps >= apps || !(await takeNewApp(db, actor.workspace, "apps"))) return null;
  // All of it is part of the insert. Two calls at the same moment cannot both take the last place, and a change of the desk meanwhile gives none.
  const id = newId();
  await db.batch([
    db
      .prepare(
        `INSERT INTO app (id, workspace, name, jurisdiction, created) SELECT ?1, w.id, ?3, 'eu', ?4 FROM workspace w
         WHERE w.id = ?2 AND ${TAKES_NEW} AND ${GOES_ON} AND w.limits_json IS ?5 AND EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = 'owner')
           AND (SELECT count(*) FROM app WHERE workspace = w.id AND test_of IS NULL) < ?6 ON CONFLICT DO NOTHING`,
      )
      .bind(id, actor.workspace, name, Date.now(), studio.limits_json, apps),
    trail(db, actor, "app.create", id),
  ]);
  await judge(db); // One more app: the steps of all get smaller, and a second studio has a part of the day.
  return existing();
}

/**
 * The test app of a live app: the same setup, no players, and a clock of its own. Making it again answers with the one that is there.
 * Null for a test app, for an app that is not live, when the owner of the studio has made enough today, or when the service ends: `whyNoApp`.
 */
export async function createTestApp(env: Env, actor: Actor, app: App): Promise<App | "name_taken" | { refused: string } | null> {
  const existing = () => oneApp(env.DB.prepare(`SELECT ${APP} FROM app WHERE test_of = ? AND status <> 'deleting'`).bind(app.id));
  let test = await existing();
  if (!test) {
    // As for apps: a deleted one takes its used budget with it.
    if (app.test_of !== null || app.status !== "live" || (await isEnding(env.DB)) || !(await takeNewApp(env.DB, app.workspace, "test-apps"))) return null;
    const id = newId();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO app (id, workspace, name, jurisdiction, created, test_of)
         SELECT ?, workspace, ?, jurisdiction, ?, id FROM app WHERE id = ? AND status = 'live' AND test_of IS NULL AND EXISTS (SELECT 1 FROM workspace w WHERE w.id = app.workspace AND ${TAKES_NEW}) AND ${GOES_ON} ON CONFLICT DO NOTHING`,
      ).bind(id, `${app.name.slice(0, 53).trimEnd()} (test)`, Date.now(), app.id),
      trail(env.DB, actor, "app.test", id),
    ]);
    await judge(env.DB);
    test = await existing();
    if (!test) return "name_taken";
  }
  // Also after a call that stopped half way: the setup is copied while the test app has none.
  const lists = Object.values(await appObject(env, test).setup()).filter((list) => Array.isArray(list));
  if (lists.every((list) => !list.length)) {
    // Its game has to ask by itself, so unique visitors start off. `studio_from` names live apps, and nothing of a live app reaches a test app. A copy is not refused for an app that is gone.
    // An A/B test runs where the players are.
    const copy = await appObject(env, app).setup();
    if ("experiments" in copy) delete copy.experiments;
    const saved = await appObject(env, test).saveSetup(setup.parse({ ...copy, studio_from: undefined, unique_visitors: undefined }), test.room, true);
    if ("refused" in saved) return saved; // Such as a limit that is full. The test app is there, and the next call copies the setup.
  }
  return test;
}

/** Changes the name. False when another app of the studio has it. */
export async function changeApp(db: D1Database, actor: Actor, app: App, name: string) {
  const [changed] = await db.batch([
    // OR IGNORE: a name that is taken changes nothing, and then no line is written.
    db.prepare("UPDATE OR IGNORE app SET name = ? WHERE id = ? AND status = 'live'").bind(name, app.id),
    trail(db, actor, "app.change", app.id),
  ]);
  return changed!.meta.changes > 0;
}

/** What the page says about a key that works. An unused one says so first: nobody needs it. */
export function hintOf({ created, last_used }: { created: number; last_used: number | null }, now = Date.now()): KeyHint {
  return (last_used ?? created) < now - 90 * DAY ? { hint: "unused" } : created < now - 365 * DAY ? { hint: "old" } : {};
}

export const keysOf = async (db: D1Database, app: App) =>
  (await db.prepare(`SELECT name, prefix, kind, created, last_used, revoked, ${WORKS} AS works FROM api_key WHERE app = ? ORDER BY created`).bind(Date.now(), app.id).all<Key>()).results.map((key) => ({ ...key, works: !!key.works, ...(key.works && hintOf(key)) }));

/** Whether this person may still make keys. Asked after an insert that wrote nothing, for the right reason. */
export const mayStill = async (db: D1Database, { user, workspace }: Actor) => !!(await db.prepare(`SELECT ${still("manage")} AS may`).bind(user, workspace).first<number>("may"));

/** Registers a key by its hash. The key was made on the developer's machine, and we never see it before its first use. The insert asks for the role again: somebody who was removed meanwhile must leave no key behind. */
export async function addKey(db: D1Database, actor: Actor, app: App, key: { name: string; prefix: string; hash: string; kind?: SecretKind }) {
  const { kind = "full" } = key;
  const [added] = await db.batch([
    db
      .prepare(
        `INSERT INTO api_key (hash, app, prefix, name, kind, created_by, created) SELECT ?3, ?4, ?5, ?6, ?7, ?1, ?8
         WHERE ${still("manage")} AND (SELECT count(*) FROM api_key WHERE app = ?4 AND revoked IS NULL) < ?9 ON CONFLICT DO NOTHING`,
      )
      .bind(actor.user, actor.workspace, key.hash, app.id, key.prefix, key.name, kind, Date.now(), MOST_KEYS),
    trail(db, actor, `key.add ${kind}`, app.id),
  ]);
  if (added!.meta.changes) return { name: key.name, prefix: key.prefix, kind, fresh: true };
  if (!(await mayStill(db, actor))) return "not_allowed";
  // The same call again, after a lost answer, is fine. It keeps its first name and its first kind. A key that another app has, or that was revoked, is not.
  const mine = await db.prepare("SELECT name, prefix, kind FROM api_key WHERE hash = ? AND app = ? AND revoked IS NULL").bind(key.hash, app.id).first<{ name: string; prefix: string; kind: SecretKind }>();
  if (mine) return { ...mine, fresh: false };
  return (await db.prepare("SELECT 1 FROM api_key WHERE hash = ?").bind(key.hash).first()) ? "used_before" : "too_many_keys";
}

/**
 * A new secret for a key that keeps its name and its kind. The old one stops in the same change: at once, or a day later when `overlap` asks for it.
 * So the limit of keys stays as it was. Only old ones on their last day come on top, and there is a limit for those too. It never holds up a key that must stop now.
 * `old_stops` is null when the old one has stopped.
 */
export async function rotateKey(db: D1Database, actor: Actor, app: App, key: { name: string; prefix: string; new_prefix: string; hash: string; overlap: boolean }) {
  const now = Date.now();
  const [added] = await db.batch([
    db
      .prepare(
        `INSERT INTO api_key (hash, app, prefix, name, kind, created_by, created) SELECT ?3, app, ?4, name, kind, ?1, ?5 FROM api_key
         WHERE app = ?6 AND name = ?7 AND prefix = ?8 AND revoked IS NULL AND ${still("manage")} AND NOT EXISTS (SELECT 1 FROM api_key WHERE app = ?6 AND prefix = ?4)
           AND (NOT ?9 OR (SELECT count(*) FROM api_key WHERE app = ?6 AND ${WORKS}5) < ?10) LIMIT 1 ON CONFLICT DO NOTHING`,
      )
      .bind(actor.user, actor.workspace, key.hash, key.new_prefix, now, app.id, key.name, key.prefix, key.overlap ? 1 : 0, 2 * MOST_KEYS),
    // Only when the line before made the new key. Else a call that fails would leave the app with none.
    db.prepare(`UPDATE api_key SET revoked = ? WHERE changes() > 0 AND app = ? AND name = ? AND prefix = ? AND revoked IS NULL`).bind(now + (key.overlap ? OVERLAP : 0), app.id, key.name, key.prefix),
    trail(db, actor, "key.rotate", app.id),
  ]);
  if (!added!.meta.changes && !(await mayStill(db, actor))) return "not_allowed";
  const line = (which: string, ...values: string[]) => db.prepare(`SELECT revoked FROM api_key WHERE app = ? AND name = ? AND ${which}`).bind(app.id, key.name, ...values).first<{ revoked: number | null }>();
  const [before, after] = [await line("prefix = ?", key.prefix), await line("hash = ? AND prefix = ? AND revoked IS NULL", key.hash, key.new_prefix)];
  const ends = !!before?.revoked && before.revoked > now;
  if (before && before.revoked !== null && after) {
    // The same call again, after a lost answer, finds what the first one did. When it now says "stop it at once", that counts.
    if (ends && !key.overlap) await revokeKey(db, actor, app, key);
    return { name: key.name, prefix: key.new_prefix, old_stops: ends && key.overlap ? before.revoked : null, fresh: added!.meta.changes > 0 };
  }
  if (!before || before.revoked !== null) return ends ? "rotated_before" : "no_key"; // Never say of a key that still works that it is gone.
  return (await db.prepare("SELECT 1 FROM api_key WHERE hash = ? OR (app = ? AND prefix = ?)").bind(key.hash, app.id, key.new_prefix).first()) ? "used_before" : "too_many_old_keys";
}

/** Stops a key at the next request, also one on its last day. Both the prefix and the name must match, so that a slip stops no other key. */
export async function revokeKey(db: D1Database, actor: Actor, app: App, { name, prefix }: { name: string; prefix: string }) {
  const [revoked] = await db.batch([
    db.prepare(`UPDATE api_key SET revoked = ? WHERE app = ? AND name = ? AND prefix = ? AND ${WORKS}`).bind(Date.now(), app.id, name, prefix, Date.now()),
    trail(db, actor, "key.revoke", app.id),
  ]);
  return revoked!.meta.changes > 0;
}
