import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Pages } from "./api";
import { appObject } from "./app-object";
import { DAY, HOUR } from "./app-object/day";
import { type App, newId, trail } from "./apps";
import { TAKES_NEW, rolesWho } from "./gate";
import { copyFull, fullOf, studioGuards } from "./guard";
import { isOver } from "./last-day";
import { MOST_PICTURES, pictureIn } from "./looks";
import { hasModel, isIndecent } from "./clef";
import { wordsFor } from "./clef-words";
import { takeOne, visitorOf } from "./limit";
import { MOST_SCREENSHOTS, SHOTS } from "./listing-words";
import { logoOf } from "./member";
import { follow } from "./profile";
import { REASONS, type Reason } from "./reasons";
import { report } from "./report";
import { LAST_DAY, uploadWords } from "./settings";
import { picturesOf } from "./studio";
import { SAFE, refuse } from "./wire";

/**
 * Pictures of studios and apps. Each is a file in the bucket `FILES` in the EU, apart from the backups, and a row in D1. `keyOf` has the folders of the files.
 * `logo` of a studio or an app is null, 'own:<n>' for one of our own drawings, which the pages draw, or the id of a picture.
 * An icon or a banner belongs to an app that is no test app. The setup of that app names it as `picture:<id>`: this file does not know for what. The test app shows the same ones.
 * `banner` of an app is the id of such a banner too.
 * A screenshot belongs to the profile of an app, which names it: worker/profile.ts. It is the one kind that not everybody with its address can see: only when the owner of ScoreRoost said yes to it.
 */

/** Each kind of picture, with its size in pixels and the most bytes of its file. */
export const KINDS = { logo: { width: 256, height: 256, most: 200 * 1024 }, icon: { width: 256, height: 256, most: 200 * 1024 }, banner: { width: 1200, height: 400, most: 300 * 1024 }, screenshot_wide: { ...SHOTS.wide, most: 400 * 1024 }, screenshot_tall: { ...SHOTS.tall, most: 400 * 1024 } };
type Named = "icon" | "banner";
type Kind = keyof typeof KINDS;
/** What of a row says where its file is. */
type Filed = { id: string; workspace: string; app: string | null; kind: Kind; type: keyof typeof READERS };
const FILED = "id, workspace, app, kind, type";
const FOLDERS: Record<Kind, string> = { logo: "logo", icon: "icons", banner: "banners", screenshot_wide: "screenshots", screenshot_tall: "screenshots" };
const ENDINGS: Record<Filed["type"], string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
/**
 * The folders of `FILES`. The first ones say whose a file is: `studios/<studio>/`, and under it `apps/<app>/`.
 * A new kind of file gets a folder under its studio or app, and never a new bucket. Each folder ends with "/", so that no id is the beginning of another.
 */
const folderOf = (studio: string, app: string | null) => `studios/${studio}/${app === null ? "" : `apps/${app}/`}`;
/** Where the file of a row is. It is made from the row alone, never from an address. */
export const keyOf = ({ id, workspace, app, kind, type }: Filed) => `${folderOf(workspace, app)}${FOLDERS[kind]}/${id}.${ENDINGS[type]}`;
export const UNUSED_DAYS = 31; // One more than a copy of an app is kept, so that no restore brings back a setup whose picture is gone.
const UPLOADS_AN_HOUR = 20; // For each person, also those that we refuse: looking at a file is the work.

/*
 * What a file says about itself. A stranger wrote it, so each read may run past the end: then it gives NaN, and each check asks for what must be true.
 * We look at the parts of a file and never at its pixels. The browser does that.
 */
type Seen = { width: number; height: number } | { no: Reason };
const BROKEN = { no: "broken_picture" } as const;
const MOVES = { no: "picture_moves" } as const;
const EXTRAS = { no: "picture_extras" } as const; // Where a photo was taken, a camera, a note, or bytes after the end.

/* The parts that a still picture needs, with its colours. Every other one is refused, because programs also keep notes, places and makers in parts of their own. */
const PNG_PARTS = ["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT", "pHYs", "bKGD"];
const JPEG_NOTES = (marker: number) => marker >= 0xe0 && ![0xe0, 0xe2, 0xee].includes(marker); // Not JFIF, the colour profile, and how Adobe stores colours.
const WEBP_PARTS = ["VP8X", "VP8 ", "VP8L", "ALPH", "ICCP"];

/** `length` bytes from `at` as one number, the highest first (`be`) or the lowest first (`le`). NaN when the file ends before them. */
const be = (file: Uint8Array, at: number, length: number) => (at + length <= file.length ? file.subarray(at, at + length).reduce((all, byte) => all * 256 + byte, 0) : NaN);
const le = (file: Uint8Array, at: number, length: number) => (at + length <= file.length ? file.subarray(at, at + length).reduceRight((all, byte) => all * 256 + byte, 0) : NaN);
const textAt = (file: Uint8Array, at: number, length = 4) => String.fromCharCode(...file.subarray(at, at + length));

/** After the signature come parts: a length, a name, the data and a check sum. The first is IHDR and the last IEND. */
function png(file: Uint8Array, loose: boolean): Seen {
  let size: Seen | undefined;
  let data = false;
  for (let at = 8; at + 12 <= file.length; ) {
    const length = be(file, at, 4);
    const name = textAt(file, at + 4);
    const end = at + 12 + length;
    if (!(end <= file.length) || (at === 8) !== (name === "IHDR") || (name === "IHDR" && length !== 13)) return BROKEN;
    if (["acTL", "fcTL", "fdAT"].includes(name)) return MOVES;
    if (!loose && !PNG_PARTS.includes(name)) return EXTRAS;
    if (name === "IHDR") size = { width: be(file, at + 8, 4), height: be(file, at + 12, 4) };
    if (name === "IEND") return end < file.length && !loose ? EXTRAS : size && data ? size : BROKEN;
    data ||= name === "IDAT";
    at = end;
  }
  return BROKEN;
}

/** Segments, each with FF, a marker and a length. After the start of a scan comes its data, up to the next marker. */
function jpeg(file: Uint8Array, loose: boolean): Seen {
  let size: Seen | undefined;
  let data = false;
  for (let at = 2; file[at] === 0xff; ) {
    const marker = file[at + 1] ?? NaN; // Read plainly, here and in the data: a file can have 200,000 fill bytes.
    if (marker === 0xff) {
      at++; // A fill byte.
      continue;
    }
    if (marker === 0xd9) return at + 2 < file.length && !loose ? EXTRAS : size && data ? size : BROKEN; // The end.
    const length = be(file, at + 2, 2);
    const end = at + 2 + length;
    // No marker without a length belongs here, apart from the end.
    if (!(marker >= 0xc0 && !(marker >= 0xd0 && marker <= 0xd8) && length >= 2 && end <= file.length)) return BROKEN;
    if (!loose && JPEG_NOTES(marker)) return EXTRAS; // EXIF, XMP, IPTC, a comment.
    // The start of a frame says the size. C4, C8 and CC are tables, not frames. A second frame could have another size.
    if (marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size || length < 8) return BROKEN;
      size = { height: be(file, at + 5, 2), width: be(file, at + 7, 2) };
    }
    at = end;
    if (marker !== 0xda) continue;
    data = true;
    // In the data, FF stands only before 00 or a restart marker. Anything else is the next segment, and there can be more than one scan.
    const inData = (next: number) => next === 0 || (next >= 0xd0 && next <= 0xd7);
    while (at < file.length && !(file[at] === 0xff && !inData(file[at + 1] ?? NaN))) at++;
  }
  return BROKEN;
}

/** The size that one still image says: VP8 is the lossy form, VP8L the lossless one. */
function frame(file: Uint8Array, name: string, at: number, length: number): Seen {
  if (name === "VP8L") {
    const bits = le(file, at + 1, 4);
    return length >= 5 && file[at] === 0x2f ? { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 } : BROKEN;
  }
  const key = length >= 10 && !(be(file, at, 1) & 1) && be(file, at + 3, 3) === 0x9d012a;
  return key ? { width: le(file, at + 6, 2) & 0x3fff, height: le(file, at + 8, 2) & 0x3fff } : BROKEN;
}

/** RIFF: the length of the file, then parts with a name and a length, each filled up to an even one. */
function webp(file: Uint8Array, loose: boolean): Seen {
  const whole = le(file, 4, 4) + 8;
  if (whole < file.length && !loose) return EXTRAS;
  if (!(whole <= file.length)) return BROKEN;
  let canvas: { width: number; height: number } | undefined;
  let image: { width: number; height: number } | undefined;
  for (let at = 12; at < whole; ) {
    const name = textAt(file, at);
    const length = le(file, at + 4, 4);
    const end = at + 8 + length + (length % 2);
    if (!(end <= whole)) return BROKEN;
    if (name === "ANIM" || name === "ANMF") return MOVES;
    if (!loose && !WEBP_PARTS.includes(name)) return EXTRAS;
    // The extended form says at its start what the file holds, and the size of its canvas.
    if (name === "VP8X") {
      if (at !== 12 || length !== 10) return BROKEN;
      if (file[at + 8]! & 0x02) return MOVES;
      if (!loose && file[at + 8]! & 0x0c) return EXTRAS; // EXIF or XMP.
      canvas = { width: le(file, at + 12, 3) + 1, height: le(file, at + 15, 3) + 1 };
    }
    if (name === "VP8 " || name === "VP8L") {
      const seen = frame(file, name, at + 8, length);
      if (image || "no" in seen) return BROKEN;
      image = seen;
    }
    at = end;
  }
  // The two sizes must agree, or a small canvas could hide a huge image.
  if (!image || (canvas && (canvas.width !== image.width || canvas.height !== image.height))) return BROKEN;
  return image;
}

const READERS = { "image/png": png, "image/jpeg": jpeg, "image/webp": webp };

/** What a file is, or why it is no picture that we take. The first bytes say the type, never a header or a name. `loose`: a photo straight from a phone passes too, with its notes. Only for a file that we do not keep. */
export function whatIs(file: Uint8Array, loose = false): { type: keyof typeof READERS; width: number; height: number } | { no: Reason } {
  const head = textAt(file, 0, 12);
  const type = head.startsWith("\x89PNG\r\n\x1a\n") ? "image/png" : head.startsWith("\xff\xd8\xff") ? "image/jpeg" : /^RIFF[^]{4}WEBP/.test(head) ? "image/webp" : null;
  if (!type) return { no: "not_a_picture" };
  const seen = READERS[type](file, loose);
  return "no" in seen ? seen : { type, ...seen };
}

/** The type of a picture that we take as this kind, or why we do not. */
export function checkPicture(file: Uint8Array, kind: keyof typeof KINDS): { type: keyof typeof READERS } | { no: Reason } {
  const { width, height, most } = KINDS[kind];
  if (file.length > most) return { no: "picture_too_large" };
  const seen = whatIs(file);
  if ("no" in seen) return seen;
  return seen.width === width && seen.height === height ? { type: seen.type } : { no: "picture_size" };
}

/* Taking pictures away. */

/** The file first, then the row: a stop between the two leaves a row that we can find, and never a file that nobody knows. */
async function drop(env: Env, row: Filed) {
  await env.FILES.delete(keyOf(row));
  await env.DB.prepare("DELETE FROM picture WHERE id = ?").bind(row.id).run();
}

/**
 * Takes away the picture that a logo held before, and what a change that stopped half way left behind.
 * Such a left-over has a row and no logo shows it. It goes here with the next change of this logo, or with its app or studio.
 * `until`: only left-overs from before this moment, because a younger one may still be on its way in.
 */
async function sweep(env: Env, workspace: string, app: string | null, before: string | null, until: number) {
  const { results } = await env.DB.prepare(
    `SELECT ${FILED} FROM picture WHERE workspace = ?1 AND app IS ?2 AND kind = 'logo' AND (id = ?3 OR created < ?4)
       AND id IS NOT (SELECT logo FROM ${app === null ? "workspace" : "app"} WHERE id = ifnull(?2, ?1))`,
  )
    .bind(workspace, app, before, until)
    .all<Filed>();
  for (const row of results) await drop(env, row);
}

/** An app and its test app: both can name the same pictures. */
const both = (db: D1Database, app: string) =>
  db.prepare("SELECT id, jurisdiction, status = 'restoring' OR rewound_json IS NOT NULL AS waits FROM app WHERE (id = ?1 OR test_of = ?1) AND status <> 'deleting'").bind(app).all<{ id: string; jurisdiction: DurableObjectJurisdiction; waits: number }>();

/** Marks the pictures of an app that no setup names, and takes away those that nothing named for UNUSED_DAYS. During a restore a setup is not whole, so it waits. */
async function sweepUnused(env: Env, app: string, now: number) {
  const { results: apps } = await both(env.DB, app);
  if (!apps.length || apps.some(({ waits }) => waits)) return;
  // The banner of the app, also an older one that its public page still shows, and the screenshots of its profile.
  const named = await env.DB.prepare(
    `SELECT 'banner ' || banner FROM app WHERE id = ?1 AND banner IS NOT NULL UNION SELECT 'banner ' || json_extract(shown_profile, '$.banner') FROM listing JOIN app ON app.id = listing.app WHERE app = ?1 AND app.banner IS NOT NULL AND json_extract(shown_profile, '$.banner') IS NOT NULL
     UNION SELECT 'screenshot_' || json_extract(value, '$.shape') || ' ' || json_extract(value, '$.id') FROM profile, json_each(profile.screenshots) WHERE profile.app = ?1`,
  )
    .bind(app)
    .raw<[string]>();
  const used = JSON.stringify([...(await Promise.all(apps.map((one) => appObject(env, one).pictures()))), ...named].flat());
  const [, , gone] = await env.DB.batch<Filed>([
    env.DB.prepare("UPDATE picture SET unused = NULL WHERE app = ?1 AND kind <> 'logo' AND unused > 0 AND kind || ' ' || id IN (SELECT value FROM json_each(?2))").bind(app, used),
    env.DB.prepare("UPDATE picture SET unused = ?3 WHERE app = ?1 AND kind <> 'logo' AND unused IS NULL AND kind || ' ' || id NOT IN (SELECT value FROM json_each(?2))").bind(app, used, now),
    // 0 means that no save can take it any more. One whose file could not be removed is still 0 the next day.
    env.DB.prepare(`UPDATE picture SET unused = 0 WHERE app = ?1 AND kind <> 'logo' AND unused < ?2 RETURNING ${FILED}`).bind(app, now - UNUSED_DAYS * DAY),
  ]);
  for (const row of gone!.results) await drop(env, row);
}

/** Once a day. shortcut: 300 apps a day, picked at random, because each needs two calls. Do it in parts when more apps than that have pictures of their own. */
export async function cleanUnused(env: Env, now: number) {
  const { results } = await env.DB.prepare("SELECT app FROM (SELECT DISTINCT app FROM picture WHERE kind <> 'logo') ORDER BY random() LIMIT 300").all<{ app: string }>();
  for (const { app } of results) await sweepUnused(env, app, now).catch((error: Error) => report({ event: "picture_left", app, name: error.name, message: error.message }));
}

/** Every picture of a studio, or of one app of it, goes: the files first, then the rows. All that stands in its folder, so that a file without a row goes too. Running it twice does no harm. */
export async function forgetPictures(env: Env, { workspace, app = null }: { workspace: string; app?: string | null }) {
  const prefix = folderOf(workspace, app);
  for (let more = true; more; ) {
    const { objects, truncated } = await env.FILES.list({ prefix });
    if (objects.length) await env.FILES.delete(objects.map(({ key }) => key));
    more = truncated;
  }
  await env.DB.prepare("DELETE FROM picture WHERE workspace = ?1 AND (?2 IS NULL OR app = ?2)").bind(workspace, app).run();
}

/** Takes a screenshot out of the profile. */
const unname = (db: D1Database, app: string, id: string) =>
  db
    .prepare(
      `UPDATE profile SET screenshots = (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(profile.screenshots) WHERE json_extract(value, '$.id') <> ?2 ORDER BY key)), changed = ?3
       WHERE app = ?1 AND EXISTS (SELECT 1 FROM json_each(profile.screenshots) WHERE json_extract(value, '$.id') = ?2)`,
    )
    .bind(app, id, Date.now());

/**
 * For the desk: the picture goes, and the logo that showed it is empty again. A thing of the app that showed it has the default drawing again, or no banner, and a profile that named it goes on without it. Tells which studio it was, or null when there is no such picture.
 * The desk writes its own line.
 */
export async function takeDown(env: Env, id: string): Promise<string | null> {
  const row = await env.DB.prepare(`SELECT ${FILED} FROM picture WHERE id = ?`).bind(id).first<Filed>();
  if (!row) return null;
  const { workspace, app, kind } = row;
  // The logo first, so that no page asks for a file that is gone. The row goes last, so that the desk can ask again after a failure.
  await env.DB.batch([
    env.DB.prepare("UPDATE workspace SET logo = NULL WHERE logo = ?").bind(id),
    env.DB.prepare("UPDATE app SET logo = iif(logo = ?1, NULL, logo), banner = iif(banner = ?1, NULL, banner) WHERE ?1 IN (logo, banner)").bind(id),
    ...(app === null ? [] : [follow(env.DB, app, "goes"), unname(env.DB, app, id), follow(env.DB, app, "goes")]),
  ]);
  if (kind === "icon" || kind === "banner") for (const one of (await both(env.DB, app!)).results) await appObject(env, one).dropPicture(id);
  await drop(env, row);
  return workspace;
}

/* Setting a logo. The gates of studios.ts and pages.ts have run: the person has the right for it in this studio. */

/** Asked again inside the statement that makes the change, because a role, a freeze or a plan can end meanwhile. ?1 is the person, ?2 the studio. */
const still = (right: "manage" | "boards" | "clear") =>
  `EXISTS (SELECT 1 FROM workspace w JOIN member m ON m.workspace = w.id AND m.user = ?1 AND m.role IN ${rolesWho(right)} WHERE w.id = ?2 AND ${right === "clear" ? "w.frozen IS NULL" : TAKES_NEW})`;

/**
 * Puts `logo` in the place of what a studio or an app shows, and takes the old picture away. Null takes it away, which is also open to a studio that closes.
 * One transaction reads the old one and writes the new one. So of two changes at once each takes away exactly what it replaced, and one logo is left.
 */
async function changeLogo<E extends Pages>(c: Context<E>, app: string | null, logo: string | null) {
  const db = c.env.DB;
  const { user, workspace } = c.var.actor;
  const [table, id] = app === null ? ["workspace", workspace] : ["app", app];
  const may =
    logo === null
      ? `logo IS NOT NULL AND ${still("clear")}`
      : `${still("manage")}${app === null ? "" : " AND status = 'live'"} AND (?3 GLOB 'own:*' OR EXISTS (SELECT 1 FROM picture WHERE id = ?3))`;
  const [old, changed] = await db.batch<{ logo: string | null }>([
    db.prepare(`SELECT logo FROM ${table} WHERE id = ?`).bind(id),
    db.prepare(`UPDATE ${table} SET logo = ?3 WHERE id = ?4 AND ${may}`).bind(user, workspace, logo, id),
    trail(db, c.var.actor, `${table}.${logo === null ? "logo_remove" : "logo"}`, app),
    ...(app === null ? [] : [follow(db, app, logo === null ? "goes" : "asks")]),
  ]);
  const before = old!.results[0]?.logo ?? null;
  // The change stands. A failure here is ours, and what stays behind goes with a later sweep.
  await sweep(c.env, workspace, app, before, logo === null ? Number.MAX_SAFE_INTEGER : Date.now() - HOUR).catch((error: Error) =>
    report({ event: "picture_left", app, workspace, name: error.name, message: error.message }),
  );
  return { done: changed!.meta.changes > 0, before };
}

export const uploadLimit = (kind: keyof typeof KINDS) => bodyLimit({ maxSize: KINDS[kind].most, onError: (c) => refuse(c, "picture_too_large") });
const own = z.strictObject({ own: z.int().min(0).max(11) });

/** Checks a file and keeps it, with its row first. Answers with its row, or with why not. */
async function keep<E extends Pages>(c: Context<E>, app: string | null, kind: keyof typeof KINDS, file: Uint8Array) {
  const { user, workspace } = c.var.actor;
  const now = Date.now();
  const stop = await copyFull(c.env.DB, ["r2_stored", "r2_a"]);
  if (stop) return refuse(c, "over_budget", stop);
  if (!(await takeOne(`pictures by ${user}`, UPLOADS_AN_HOUR, now + HOUR))) return refuse(c, "too_many_pictures");
  const seen = checkPicture(file, kind);
  if ("no" in seen) return refuse(c, seen.no);
  // A switch of the desk. Everything that the check is not sure about goes on, and so does everything when it cannot run.
  if (hasModel(c.env) && (await c.env.DB.prepare("SELECT 1 FROM ops_setting WHERE name = 'check_pictures' AND value = 'on'").first()) && (await isIndecent(c.env, workspace, file, seen.type, wordsFor("uploads", await uploadWords(c.env.DB))))) return refuse(c, "picture_refused");
  const [right, held, most, full] =
    kind === "logo"
      ? (["manage", "0", 1, "pictures_full"] as const)
      : kind === "icon" || kind === "banner"
        ? (["boards", "(SELECT count(*) FROM picture WHERE app = ?4 AND kind IN ('icon', 'banner'))", MOST_PICTURES, "pictures_full"] as const)
        : (["manage", "(SELECT count(*) FROM picture WHERE app = ?4 AND kind GLOB 'screenshot_*')", MOST_SCREENSHOTS, "too_many_screenshots"] as const);
  const id = newId();
  const made = await c.env.DB.prepare(
    // Unused until a setup or a profile names it. The count stands in the statement, so two at once cannot both be the last one.
    `INSERT INTO picture (id, workspace, app, kind, type, bytes, made_by, created, unused) SELECT ?3, ?2, ?4, ?8, ?5, ?6, ?1, ?7, iif(?8 <> 'logo', ?7, NULL)
     WHERE ${still(right)} AND (?4 IS NULL OR EXISTS (SELECT 1 FROM app WHERE id = ?4 AND workspace = ?2 AND status = 'live')) AND ${held} < ${most}`,
  )
    .bind(user, workspace, id, app, seen.type, file.length, now, kind)
    .run();
  if (!made.meta.changes) {
    const n = (await c.env.DB.prepare(`SELECT ${held.replace("?4", "?1")} AS n`).bind(...(held === "0" ? [] : [app])).first<number>("n"))!;
    return n >= most ? refuse(c, full) : refuse(c, "not_allowed");
  }
  const row: Filed = { id, workspace, app, kind, type: seen.type };
  await c.env.FILES.put(keyOf(row), file);
  // A deletion marks the app or the studio first, and then lists the files. Ours can come after that list, and then only we know of it.
  const there = await c.env.DB.prepare(
    "SELECT 1 FROM picture p JOIN workspace w ON w.id = p.workspace LEFT JOIN app a ON a.id = p.app WHERE p.id = ? AND w.state <> 'deleting' AND (p.app IS NULL OR a.status <> 'deleting')",
  )
    .bind(id)
    .first();
  if (there) return row;
  await drop(c.env, row);
  return refuse(c, "not_allowed");
}

/** The body is the picture. The answer is what a thing of the app takes as its `icon` or `banner`. A test app has no pictures of its own: this one goes to its live app. */
export async function addPicture<E extends Pages>(c: Context<E>, app: App, kind: Named) {
  const row = await keep(c, app.test_of ?? app.id, kind, new Uint8Array(await c.req.arrayBuffer()));
  return row instanceof Response ? row : c.json({ [kind]: `picture:${row.id}` });
}

/** The body is the picture, and the answer its id. Nobody sees it before `saveScreenshots` in worker/profile.ts names it with a description. */
export async function addScreenshot<E extends Pages>(c: Context<E>, app: App, shape: keyof typeof SHOTS) {
  if (app.test_of !== null) return refuse(c, "test_app_profile");
  // One that was sent and never named, such as from a page that was closed, must not take a place for long.
  const { results } = await c.env.DB.prepare(`SELECT ${FILED} FROM picture WHERE app = ? AND kind GLOB 'screenshot_*' AND unused < ?`).bind(app.id, Date.now() - HOUR).all<Filed>();
  for (const row of results) await drop(c.env, row);
  const row = await keep(c, app.id, `screenshot_${shape}`, new Uint8Array(await c.req.arrayBuffer()));
  return row instanceof Response ? row : c.json({ id: row.id });
}

/** Takes a screenshot away, at once and also from the public page. */
export async function takeScreenshot<E extends Pages>(c: Context<E>, app: App, id: string) {
  const db = c.env.DB;
  const row = await db.prepare(`SELECT ${FILED} FROM picture WHERE id = ? AND app = ? AND kind GLOB 'screenshot_*'`).bind(id, app.id).first<Filed>();
  if (!row) return refuse(c, "unknown_picture");
  // Unused first: from here on nobody but the studio gets it, also when a stop leaves the file.
  await db.batch([
    db.prepare("UPDATE picture SET unused = ? WHERE id = ?").bind(Date.now(), id),
    unname(db, app.id, id),
    trail(db, c.var.actor, "profile.screenshot_remove", app.id),
    follow(db, app.id, "goes"),
  ]);
  await drop(c.env, row);
  return c.json({ removed: true });
}

/** The banner of the app itself: one that was uploaded for it, or null. The old one goes with the daily job, unless something else shows it. */
export async function setBanner<E extends Pages>(c: Context<E>, app: App, banner: string | null) {
  if (app.test_of !== null) return refuse(c, "test_app_logo");
  const db = c.env.DB;
  const { user, workspace } = c.var.actor;
  const id = pictureIn(banner);
  // In use from now on, before the app names it, so that the cleanup cannot take it between the two.
  if (id !== null && !(await picturesOf(db, app.id, [`banner ${id}`])).length) return refuse(c, "unknown_picture");
  const [changed] = await db.batch([
    db.prepare(`UPDATE app SET banner = ?3 WHERE id = ?4 AND ${id === null ? still("clear") : `${still("manage")} AND status = 'live'`}`).bind(user, workspace, id, app.id),
    trail(db, c.var.actor, id === null ? "app.banner_remove" : "app.banner", app.id),
    follow(db, app.id, id === null ? "goes" : "asks"),
  ]);
  return changed!.meta.changes ? c.json({ banner: id && `/picture/${id}` }) : refuse(c, "not_allowed");
}

/** The body is the picture itself, or { own: n } for one of our drawings. */
export async function setLogo<E extends Pages>(c: Context<E>, app: App | null = null) {
  if (app && app.test_of !== null) return refuse(c, "test_app_logo");
  const file = new Uint8Array(await c.req.arrayBuffer());
  // No picture that we take starts with "{", so no header has to say which of the two this is.
  if (file[0] === 0x7b) {
    const asked = own.safeParse(await c.req.json().catch(() => null));
    if (!asked.success) return refuse(c, "bad_request");
    const logo = `own:${asked.data.own}`;
    return (await changeLogo(c, app?.id ?? null, logo)).done ? c.json({ logo }) : refuse(c, "not_allowed");
  }
  // The row, then the file, then the logo, and then the old one goes. A stop on the way leaves the old logo, and what was made has a row.
  const row = await keep(c, app?.id ?? null, "logo", file);
  if (row instanceof Response) return row;
  const { id } = row;
  if ((await changeLogo(c, app?.id ?? null, id)).done) return c.json({ logo: logoOf(id) });
  // The right, the app or the studio went meanwhile. The row may be gone already, and then only we know of the file.
  await drop(c.env, row);
  return refuse(c, "not_allowed");
}

export async function takeLogo<E extends Pages>(c: Context<E>, app: App | null = null) {
  const { done, before } = await changeLogo(c, app?.id ?? null, null);
  return done || before === null ? c.json({ logo: null }) : refuse(c, "not_allowed");
}

/* Showing a picture. */

const ID = /^[\w-]{16}$/; // The form of newId().
const HEADERS = (type: Filed["type"]) => ({
  "Content-Type": type,
  "Content-Disposition": `inline; filename="picture.${type.slice("image/".length)}"`,
  "Content-Security-Policy": "default-src 'none'; sandbox", // Also a file that fooled us runs nothing.
  ...SAFE,
});

/** For a signed-in route that has checked who asks: `app` is theirs, or null for the desk. Also a screenshot that waits for a yes. Null when there is none, and nothing between keeps it. */
export async function privatePicture(env: Env, id: string, app: string | null) {
  const row = ID.test(id) ? await env.DB.prepare(`SELECT ${FILED} FROM picture WHERE id = ?1 AND (?2 IS NULL OR app = ?2)`).bind(id, app).first<Filed>() : null;
  const file = row && (await env.FILES.get(keyOf(row)));
  return file && new Response(file.body, { headers: { ...HEADERS(row.type), "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "private, no-store" } });
}

/** GET /picture/:id, for anybody who has the address. */
export const pictures = new Hono<{ Bindings: Env }>();

/** A screenshot is for everybody only while the directory is open and shows this app with it. Any other one is a picture that does not exist. */
const PUBLIC = `(p.kind NOT GLOB 'screenshot_*' OR (p.unused IS NULL AND EXISTS (SELECT 1 FROM ops_setting WHERE name = 'directory' AND value = 'on')
  AND EXISTS (SELECT 1 FROM listing l, json_each(l.shown_profile, '$.screenshots') s WHERE l.app = p.app AND l.shown_url IS NOT NULL AND json_extract(s.value, '$.id') = p.id)))`;

pictures.get("/:id", async (c, next) => {
  const id = c.req.param("id");
  // What we do not show falls through to the usual "not found", with the usual headers.
  if (!ID.test(id)) return next();
  // The address is only counted for a minute, and never stored.
  if (!(await c.env.LIMIT_VISITOR.limit({ key: `picture ${visitorOf(c.req.raw)}` })).success) return c.json({ error: "slow_down", message: REASONS.slow_down }, 429, { "Retry-After": "60", "Cache-Control": "no-store" });
  const row = await c.env.DB.prepare(
    `SELECT p.id, p.workspace, p.app, p.kind, p.type, ${LAST_DAY}, ${studioGuards} FROM picture p JOIN workspace w ON w.id = p.workspace LEFT JOIN app a ON a.id = p.app
     WHERE p.id = ? AND w.frozen IS NULL AND w.state <> 'deleting' AND (p.app IS NULL OR a.status IN ('live', 'restoring')) AND ${PUBLIC}`,
  )
    .bind(id)
    .first<Filed & { last_day: string | null; guards: string }>();
  if (!row) return next();
  if (isOver(row.last_day)) return c.json({ error: "service_ended", message: REASONS.service_ended }, 410, { "Cache-Control": "no-store" });
  const etag = `"${id}"`; // An id never gets other bytes.
  const headers = {
    ...HEADERS(row.type),
    "Cross-Origin-Resource-Policy": "cross-origin", // It is public, and the embed can stand on the website of a game.
    "Access-Control-Allow-Origin": "*", // A game that draws with WebGL may not use a picture without this. No cookie matters here.
    "Cache-Control": "public, max-age=3600", // So that a picture that was taken away is soon gone everywhere.
    ETag: etag,
  };
  // A proxy may mark the tag as weak on its way.
  if (c.req.header("If-None-Match")?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) return c.body(null, 304, headers);
  if (fullOf(row.guards, ["r2_b"], true)) return next(); // The page then shows the default. Pictures of other studios go on.
  const key = keyOf(row);
  const head = c.req.method === "HEAD";
  const file = head ? await c.env.FILES.head(key) : await c.env.FILES.get(key);
  // A row without a file, as after a restore of D1. The page then shows the default.
  if (!file) return next();
  return new Response(head ? null : (file as R2ObjectBody).body, { headers: { ...headers, "Content-Length": String(file.size) } });
});
