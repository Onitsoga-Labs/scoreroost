import { env } from "cloudflare:workers";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { type Actor, type App, mayStill, placed, shut, trail } from "./apps";
import type { OutsideKind, PublicKeyLine } from "./contract";
import { still } from "./gate";
import { guards } from "./guard";
import type { Holder, Pass } from "./app-object/made";
import { SIGNED_IN } from "./app-object/player";
import { MOST_PUBLIC_KEYS } from "./numbers";
import type { BoardSettings, Provider, Shown } from "./schemas";
import { LAST_DAY } from "./settings";

/*
 * What a web page may hold: a public key, which is no secret, and a token for one player. worker/public.ts reads boards with them.
 * A game without a server also holds the secret of each guest that it made, and writes with it: worker/calls/guests.ts.
 * Also the sealed texts of a score card, of a receipt for a deletion and of a ticket for a module room. We store none of them, the public key aside.
 */

export const PUBLIC_KEY = /^sr_pk_[A-Za-z0-9_-]{32}$/;

type Row = Omit<PublicKeyLine, "origins"> & { origins_json: string };
const COLUMNS = "key, name, origins_json, created, revoked";
const line = ({ origins_json, ...row }: Row): PublicKeyLine => ({ ...row, origins: JSON.parse(origins_json) });

/** The app of a live public key, with the websites that may use it and whether we take new data, or null. A stopped key ends here at the next request. `more` is one more value that a page needs. */
export async function appOfPublicKey(db: D1Database, key: string, more = "NULL") {
  if (!PUBLIC_KEY.test(key)) return null;
  const row = await db
    .prepare(
      `SELECT app.id, workspace, app.name, jurisdiction, iif(frozen IS NULL, status, 'suspended') AS status, app.created, test_of, (status = 'restoring' OR rewound_json IS NOT NULL) AS restoring, ${guards()}, origins_json,
         ifnull((SELECT value FROM ops_setting WHERE name = 'intake'), 'on') AS intake, ${LAST_DAY}, ${more} AS more
       FROM public_key JOIN app ON app.id = public_key.app JOIN workspace ON workspace.id = app.workspace WHERE key = ? AND revoked IS NULL AND status <> 'deleting'`,
    )
    .bind(key)
    .first<Omit<App, "room"> & { guards: string; origins_json: string; intake: string; restoring: number; last_day: string | null; more: string | null }>();
  if (!row) return null;
  const { origins_json, intake, restoring, last_day, more: asked, ...app } = placed(row);
  return { app, origins: JSON.parse(origins_json) as string[], intake, restoring, last_day, more: asked };
}

/** How long the Worker remembers a public key, when one read asks again while the others still get the old answer, and for how many keys at once. */
const KEPT = 5000;
const ASKS_AGAIN = 4000;
const MOST_KEPT = 1000;
const kept = new Map<string, { until: number; ends: number; found: NonNullable<Awaited<ReturnType<typeof appOfPublicKey>>> }>();

/**
 * The same for a read without a player that the cache may answer, and for no other call: so many people can look at one board without a question to D1 for each.
 * A key or an app that was stopped can show public boards for 5 seconds more. `isOpen` still keeps an app that closed asleep.
 * Many first reads at one moment each ask D1, because Workers lets no request wait for the question of another.
 */
export async function appForRead(db: D1Database, key: string, more = "NULL") {
  const [now, name] = [Date.now(), `${key} ${more}`];
  const had = kept.get(name);
  if (had && had.until > now) return had.found;
  if (had) had.until = had.ends; // Counted from the question, never from this read: else traffic would keep a stopped key alive.
  const found = await appOfPublicKey(db, key, more);
  if (kept.size >= MOST_KEPT) kept.clear();
  // One that is closed or has a full limit is asked again each time, so that it opens at once.
  if (found && !found.restoring && !shut(found.app) && !found.app.room.stops.length) kept.set(name, { until: now + ASKS_AGAIN, ends: now + KEPT, found });
  else kept.delete(name);
  return found;
}

/** Whether an app takes reads at this moment. The cached part asks before it wakes the app's object, which could stand at an earlier minute or be on its way out. */
export const isOpen = async (db: D1Database, app: string) =>
  (await db.prepare("SELECT 1 FROM app JOIN workspace ON workspace.id = app.workspace WHERE app.id = ? AND status = 'live' AND frozen IS NULL AND rewound_json IS NULL").bind(app).first()) !== null;

export const publicKeysOf = async (db: D1Database, app: App) =>
  (await db.prepare(`SELECT ${COLUMNS} FROM public_key WHERE app = ? ORDER BY created, key`).bind(app.id).all<Row>()).results.map(line);

/** Makes a public key. The same name and websites again give the key that exists, so that an agent may repeat the call. */
export async function addPublicKey(db: D1Database, actor: Actor, app: App, { name, origins }: { name: string; origins: string[] }) {
  const websites = JSON.stringify(origins);
  const [added] = await db.batch([
    db
      .prepare(
        `INSERT INTO public_key (key, app, name, origins_json, created_by, created) SELECT ?3, ?4, ?5, ?6, ?1, ?7
         WHERE ${still("manage")} AND (SELECT count(*) FROM public_key WHERE app = ?4 AND revoked IS NULL) < ?8
           AND NOT EXISTS (SELECT 1 FROM public_key WHERE app = ?4 AND name = ?5 AND origins_json = ?6 AND revoked IS NULL)`,
      )
      .bind(actor.user, actor.workspace, `sr_pk_${randomBytes(24).toString("base64url")}`, app.id, name, websites, Date.now(), MOST_PUBLIC_KEYS),
    trail(db, actor, "public_key.add", app.id),
  ]);
  if (!added!.meta.changes && !(await mayStill(db, actor))) return "not_allowed";
  const row = await db.prepare(`SELECT ${COLUMNS} FROM public_key WHERE app = ? AND name = ? AND origins_json = ? AND revoked IS NULL`).bind(app.id, name, websites).first<Row>();
  return row ? line(row) : "too_many_public_keys";
}

/** Changes the name or the websites of a live key. Null when the app has no such key. */
export async function changePublicKey(db: D1Database, actor: Actor, app: App, { key, name, origins }: { key: string; name?: string; origins?: string[] }) {
  const [changed] = await db.batch<Row>([
    db
      .prepare(`UPDATE public_key SET name = ifnull(?, name), origins_json = ifnull(?, origins_json) WHERE key = ? AND app = ? AND revoked IS NULL RETURNING ${COLUMNS}`)
      .bind(name ?? null, origins ? JSON.stringify(origins) : null, key, app.id),
    trail(db, actor, "public_key.change", app.id),
  ]);
  const row = changed!.results[0];
  return row ? line(row) : null;
}

/** Stops a public key at the next request, for ever. */
export async function revokePublicKey(db: D1Database, actor: Actor, app: App, key: string) {
  const [revoked] = await db.batch([
    db.prepare("UPDATE public_key SET revoked = ? WHERE key = ? AND app = ? AND revoked IS NULL").bind(Date.now(), key, app.id),
    trail(db, actor, "public_key.revoke", app.id),
  ]);
  return revoked!.meta.changes > 0;
}

/* Player tokens. No row is stored: the token itself holds the app, the player and its end, sealed so that nobody can read or change them. */

const [NONCE, TAG] = [12, 16];
const TOKEN = /^sr_pt_([A-Za-z0-9_-]{40,400})$/;

/** The label keeps a key apart from every other use of the secret. */
const keyFor = (label: string, from: "BETTER_AUTH_SECRET" | "PLAYER_HASH_KEY" | "PLAYER_SECRET_KEY" = "BETTER_AUTH_SECRET") => {
  let [key, was]: [Buffer?, string?] = [];
  return () => {
    const secret = env[from];
    if (!key || secret !== was) [key, was] = [createHmac("sha256", secret).update(label).digest(), secret];
    return key;
  };
};
// shortcut: one key for all apps is safe for about 4 billion tokens, because each nonce is random. Derive one for each app before that.
const tokens = keyFor("player token 1");
const cursors = keyFor("public cursor 1");

function seal(key: Buffer, text: string, nonce: Buffer) {
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG });
  return Buffer.concat([nonce, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}

/** What was sealed, or null when it was changed or never ours. */
function unseal(key: Buffer, text: string) {
  const sealed = Buffer.from(text, "base64url");
  // The second check: the last letter has spare bits, so more than one text could stand for the same bytes.
  if (sealed.length <= NONCE + TAG || sealed.toString("base64url") !== text) return null;
  try {
    const open = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, NONCE), { authTagLength: TAG });
    open.setAuthTag(sealed.subarray(-TAG));
    return Buffer.concat([open.update(sealed.subarray(NONCE, -TAG)), open.final()]).toString();
  } catch {
    return null; // The seal is broken.
  }
}

/** `ended`: `endedOf` of the player by then. When their secrets are ended once more, or they are deleted, the token stops. */
export function sealPlayer(app: string, player: string, minutes: number, ended = 0) {
  const expires = Date.now() + minutes * 60_000;
  return { token: `sr_pt_${seal(tokens(), JSON.stringify([app, player, expires, ended]), randomBytes(NONCE))}`, expires_at: new Date(expires).toISOString() };
}

/** The player that a token is for, or null when it is changed, for another app or past its end. The caller hears no difference. */
export function playerOfToken(app: string, token: string): Pass | null {
  const text = unseal(tokens(), TOKEN.exec(token)?.[1] ?? "");
  if (text === null) return null;
  const [itsApp, player, expires, ended] = JSON.parse(text) as [string, string, number, number];
  return itsApp === app && expires > Date.now() ? { player, ended } : null;
}

/*
 * The secret of a guest that a game without a server made: the app and our id of the player, sealed. We store nothing of it.
 * That of a guest has no end: it is worth nothing once its player is gone, or once their secrets were ended (`endSecrets`), because every call looks them up.
 * Its key comes from PLAYER_SECRET_KEY, which can be replaced after a leak. That ends every secret of the copy, so the old key opens nothing any more: else whoever has it could go on making secrets.
 */
const GUEST = /^sr_ps_([A-Za-z0-9_-]{40,400})$/;
const guests = keyFor("player secret 1", "PLAYER_SECRET_KEY");

export const sealGuest = (app: string, player: string, ended = 0) => `sr_ps_${seal(guests(), JSON.stringify([app, player, ended]), randomBytes(NONCE))}`;

/** The same for a player who signed in. It has an end, and it holds the handle: who is deleted and comes back gets a new one, and this secret stays worth nothing. */
export const sealSignedIn = (app: string, { id, handle, until, ended = 0 }: { id: string; handle: string; until: number; ended?: number }) =>
  `sr_ps_${seal(guests(), JSON.stringify([app, id, handle, until, ended]), randomBytes(NONCE))}`;

/** The player of a secret, or null when it is changed, for another app or past its end. The caller hears no difference. */
export function guestOfSecret(app: string, secret: string): Holder | null {
  const text = unseal(guests(), GUEST.exec(secret)?.[1] ?? "");
  if (text === null) return null;
  const [itsApp, id, ...rest] = JSON.parse(text) as [string, string, number] | [string, string, string, number, number];
  if (itsApp !== app) return null;
  if (typeof rest[0] !== "string") return rest[0] ? { id, ended: rest[0] } : id;
  const [handle, until, ended] = rest as [string, number, number];
  return until > Date.now() ? { id, handle, until, ended } : null;
}

/* The ticket of a player for one module room: worker/module-ticket.ts. It has no end of its own either, so after a leak a new PLAYER_SECRET_KEY ends these too. */
const tickets = keyFor("module room ticket 1", "PLAYER_SECRET_KEY");
export const sealTicket = (text: string) => seal(tickets(), text, randomBytes(NONCE));
export const openTicket = (sealed: string) => unseal(tickets(), sealed);

/* Sign-in with Google, Apple, Game Center, Play Games or Steam inside a game: worker/calls/sign-in.ts. */

const nonces = keyFor("sign-in nonce 1");
const NONCE_MINUTES = 10;
/** For one app and one provider. Nothing is stored until it is used: a used one is in the app's object until its end. */
export function sealNonce(app: string, provider: Provider) {
  const ends = Date.now() + NONCE_MINUTES * 60_000;
  return { nonce: seal(nonces(), JSON.stringify([app, provider, ends]), randomBytes(NONCE)), expires_at: new Date(ends).toISOString() };
}
/** When a nonce ends, or null when it is changed, for another app or provider, or past its end. */
export function endOfNonce(app: string, provider: Provider, nonce: string) {
  const text = unseal(nonces(), nonce);
  if (text === null) return null;
  const [itsApp, its, ends] = JSON.parse(text) as [string, Provider, number];
  return itsApp === app && its === provider && ends > Date.now() ? ends : null;
}

/* The secret of a client at Play Games. It is sealed with its studio and its client, so that a row that was moved opens nothing. Its key never changes, or every studio would have to type its secret in again. */
const playSecrets = keyFor("play games secret 1", "PLAYER_HASH_KEY");
export const sealPlaySecret = (workspace: string, client: string, secret: string) => seal(playSecrets(), JSON.stringify([workspace, client, secret]), randomBytes(NONCE));
export function openPlaySecret(workspace: string, client: string, sealed: string) {
  const text = unseal(playSecrets(), sealed);
  if (text === null) return null;
  const [its, itsClient, secret] = JSON.parse(text) as [string, string, string];
  return its === workspace && itsClient === client ? secret : null;
}

/** What the game gives Steam in the place of the nonce, so that a ticket belongs to one sign-in. Short, because Valve does not say how long it may be. */
export const steamIdentity = (nonce: string) => createHash("sha256").update(`steam ${nonce}`).digest("hex").slice(0, 24);

/* The publisher key of a studio at Steam, for one App ID. Sealed as the secret of Play Games, with a label of its own. */
const steamKeys = keyFor("steam key 1", "PLAYER_HASH_KEY");
export const sealSteamKey = (workspace: string, steamApp: number, key: string) => seal(steamKeys(), JSON.stringify([workspace, steamApp, key]), randomBytes(NONCE));
export function openSteamKey(workspace: string, steamApp: number, sealed: string) {
  const text = unseal(steamKeys(), sealed);
  if (text === null) return null;
  const [its, itsApp, key] = JSON.parse(text) as [string, number, string];
  return its === workspace && itsApp === steamApp ? key : null;
}

const outside = keyFor("outside key 1", "PLAYER_HASH_KEY");
/** A key of a studio at Apple or Google, for its row in D1, as above. */
export const sealOutside = (workspace: string, id: string, kind: OutsideKind, secret: string) => seal(outside(), JSON.stringify([workspace, id, kind, secret]), randomBytes(NONCE));
export function openOutside(workspace: string, id: string, kind: OutsideKind, sealed: string) {
  const text = unseal(outside(), sealed);
  if (text === null) return null;
  const [its, itsId, itsKind, secret] = JSON.parse(text) as [string, string, string, string];
  return its === workspace && itsId === id && itsKind === kind ? secret : null;
}

const people = keyFor("signed-in player 1", "PLAYER_HASH_KEY");
/**
 * The id of a person who signed in: the same in every game of a studio, and another one at each other studio, so nobody can compare the players of two.
 * `kind`: a test app gives other ids than a live one, and a made-up token others than a real one. We keep neither `who` nor a list that leads back to it.
 */
export const signedInId = (workspace: string, kind: "live" | "test" | "made up", provider: Provider, who: string) =>
  SIGNED_IN + createHmac("sha256", people()).update(JSON.stringify([workspace, kind, provider, who])).digest().subarray(0, 24).toString("base64url");

/*
 * A score card: how one player stood at one moment, in the address of its page. It names the app, so that a suspended or deleted app's card ends.
 * It holds no id of the player, neither the developer's nor ours.
 */
const cards = keyFor("score card 1");
export type Card = [app: string, made: number, title: string, every: BoardSettings["period"], period: string | null, place: number, of: number, score: number, name: string, hash: string, shown: Shown];
export const sealCard = (card: Card) => seal(cards(), JSON.stringify(card), randomBytes(NONCE));
export function openCard(sealed: string) {
  const text = sealed.length > 1500 ? null : unseal(cards(), sealed);
  return text === null ? null : (JSON.parse(text) as Card);
}

/* A receipt for a deletion: the app, the moment and the keyed hash of the id. Only we can make or read one. */
const receipts = keyFor("deletion receipt 1");
export const sealReceipt = (app: string, at: number, hash: string) => `sr_rc_${seal(receipts(), JSON.stringify([app, at, hash]), randomBytes(NONCE))}`;
/** What a receipt of this app says, or null when it is changed or another app's. */
export function openReceipt(app: string, receipt: string) {
  const text = receipt.startsWith("sr_rc_") ? unseal(receipts(), receipt.slice(6)) : null;
  if (text === null) return null;
  const [itsApp, at, hash] = JSON.parse(text) as [string, number, string];
  return itsApp === app ? { at, hash } : null;
}

/*
 * Where the next page of a public list starts. It holds our number of a player, and that number tells who joined before whom, so it is sealed.
 * The nonce comes from the text itself: the same place gives the same cursor, and the cache can keep its page.
 */
export const sealCursor = (text: string) => seal(cursors(), text, createHmac("sha256", cursors()).update(text).digest().subarray(0, NONCE));
export const openCursor = (sealed: string) => (sealed.length > 200 ? null : unseal(cursors(), sealed));
