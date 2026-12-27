import type { z } from "zod";
import { appObject } from "./app-object";
import { type Actor, type App, trail } from "./apps";
import type { Profile, ProfilePage, ProfileWords } from "./contract";
import { NEEDED, plain } from "./listing-words";
import type { screenshots } from "./schemas";
import { allowed } from "./webhooks";

/**
 * The profile of an app: one form for every app, in `profile` of D1. A test app has none.
 * It is private. A public page shows what the owner of ScoreRoost said yes to, which is a copy in `listing`: worker/directory.ts.
 * So each change here also moves the version of that listing, in the same batch. A yes to an older version is refused.
 */

export async function profileOf(db: D1Database, app: string): Promise<Profile | null> {
  const row = await db.prepare("SELECT words, screenshots FROM profile WHERE app = ?").bind(app).first<{ words: string; screenshots: string }>();
  return row && { ...JSON.parse(row.words), screenshots: JSON.parse(row.screenshots) };
}

/** What the profile says: yes, no, or null when nobody answered. A test app has no profile, so it goes by that of its live app. In SQL, for a query that reads `app` anyway. */
export const FOR_CHILDREN = "(SELECT json_extract(words, '$.for_children') FROM profile WHERE profile.app = ifnull(app.test_of, app.id))";
export async function madeForChildren(db: D1Database, app: string) {
  const said = await db.prepare(`SELECT ${FOR_CHILDREN} AS said FROM app WHERE id = ?`).bind(app).first<number | null>("said");
  return said === null ? null : !!said;
}

export const missingIn = (words: ProfileWords | null) => (Object.keys(NEEDED) as (keyof typeof NEEDED)[]).filter((field) => !words?.[field]?.length);

/** The profile of the listing with the pictures of its app, as one JSON text: what a yes copies. */
export const WHOLE = `(SELECT json_set(p.words, '$.logo', a.logo, '$.banner', a.banner, '$.screenshots', json(p.screenshots)) FROM profile p JOIN app a ON a.id = p.app WHERE p.app = listing.app)`;

const HOW = {
  /** What is new waits for a yes. Without our question about the pictures, they have to ask again. */
  asks: "iif(state IN ('shown', 'waiting') AND pictures_confirmed IS NOT NULL, 'waiting', 'draft')",
  /** A picture that goes may go at once, so nobody has to say yes to that. */
  goes: "state",
};
/** For the batch that changes a picture of the app, right after the statement or its line in the trail: when that changed nothing, this does not either. */
export const follow = (db: D1Database, app: string, how: keyof typeof HOW = "asks") =>
  db.prepare(`UPDATE listing SET state = ${HOW[how]}, reason = ${how === "asks" ? "NULL" : "reason"}, changed = max(?2, changed + 1) WHERE app = ?1 AND changes() > 0`).bind(app, Date.now());

const slugOf = (name: string) =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "app";
/** The address of the page, in SQL. `?1` is the app, and `?2` what `slugOf` made. */
export const SLUG = "iif(EXISTS (SELECT 1 FROM listing WHERE slug = ?2 AND app <> ?1), ?2 || '-' || lower(hex(randomblob(2))), ?2)";
export { slugOf };

type Left = NonNullable<ProfilePage["left"]>;
const some = (left?: Left) => (left && (left.messages || left.saves || left.proofs || left.creations) ? { left } : {});
/** For the page. An app that is made for children also hears what its players wrote and saved before: it stays until somebody deletes it or its end date comes. */
export async function profilePage(env: Env, app: App) {
  const profile = await profileOf(env.DB, app.id);
  return { profile, ...(profile?.for_children && some(await appObject(env, app).leftOfChildren())) };
}

/**
 * Writes all the words. What is left out is empty from now on. Without an actor a secret key did it, and worker/calls/studio.ts writes the line.
 * "Made for children" goes through the object of the app, which refuses it while a feature is on that is not for children: worker/children.ts.
 */
export async function saveProfile(env: Env, actor: Omit<Actor, "role"> | null, app: App, asked: ProfileWords) {
  if (app.test_of !== null) return { refused: "test_app_profile" as const };
  const db = env.DB;
  if ([asked.url, ...asked.platforms.map(({ url }) => url)].some((url) => url !== null && !allowed(env, url))) return { refused: "bad_profile_url" as const };
  const site = asked.url === null ? null : new URL(asked.url);
  if (site) site.hash = "";
  const words: ProfileWords = { ...asked, url: site && site.href, platforms: asked.platforms.map(({ platform, url }) => ({ platform, url: url && new URL(url).href })) };
  if (words.board !== null) {
    const chosen = (await appObject(env, app).boards()).find((one) => one.key === words.board && one.public && !one.unchecked && !one.creations);
    if (!chosen) return { refused: "unknown_board" as const };
    // Its title stands on the page too.
    if (!plain(chosen.title)) return { refused: "board_title_not_listable" as const };
  }
  let left: Left | undefined;
  if (words.for_children) {
    const said = await appObject(env, app).saveForChildren(actor, app, words);
    if ("refused" in said) return said;
    if (!said.saved) return { refused: "suspended" as const };
    left = said.left;
  } else if (!(await writeProfile(db, actor, app, words))) return { refused: "suspended" as const };
  return { profile: await profileOf(db, app.id), ...some(left) };
}

/** Writes words that were checked, with what follows from them. False when the app is not live. Only for `saveProfile` and the object of the app: nothing else may write `for_children`. */
export async function writeProfile(db: D1Database, actor: Omit<Actor, "role"> | null, app: App, words: ProfileWords) {
  const site = words.url === null ? null : new URL(words.url);
  const now = Date.now();
  // Another site is another proof. Every address here starts with https:// and its host, and a listing keeps its site while the profile has none.
  const moved = "(?5 IS NOT NULL AND substr(url, 1, length(?6)) <> ?6)";
  const { results: [saved] } = (await db.batch<{ changed: number }>([
    // Only on a live app: a deletion that started takes the row away once, and nothing may write it again.
    db
      .prepare(
        `INSERT INTO profile (app, words, created, changed) SELECT id, ?2, ?3, ?3 FROM app WHERE id = ?1 AND status = 'live'
         ON CONFLICT (app) DO UPDATE SET words = excluded.words, changed = excluded.changed WHERE words <> excluded.words`,
      )
      .bind(app.id, JSON.stringify(words), now),
    ...(actor ? [trail(db, actor, "profile.save", app.id)] : []),
    db
      .prepare(
        `UPDATE listing SET slug = iif(since IS NULL AND title <> ?3, ${SLUG}, slug), title = ?3, url = ifnull(?5, url), changed = max(?4, changed + 1), reason = NULL,
           state = iif(${moved} OR NOT ?7, 'draft', ${HOW.asks}), proved = iif(${moved}, NULL, proved), how = iif(${moved}, NULL, how)
         WHERE app = ?1 AND changes() > 0`,
      )
      .bind(app.id, slugOf(words.name), words.name, now, words.url, site && `https://${site.host}/`, missingIn(words).length ? 0 : 1),
    db.prepare("SELECT changed FROM profile WHERE app = ?").bind(app.id),
  ])).at(-1)!;
  return saved !== undefined;
}

/**
 * Names the screenshots in their order, each with its description. A new one was uploaded before (`addScreenshot` in worker/pictures.ts).
 * It has to name all that are there, so that a page that is an hour old takes none away.
 */
export async function saveScreenshots(env: Env, actor: Actor, app: App, asked: z.output<typeof screenshots>) {
  if (app.test_of !== null) return { refused: "test_app_profile" as const };
  const db = env.DB;
  const ids = JSON.stringify(asked.screenshots.map(({ id }) => id));
  const { results: rows } = await db
    .prepare("SELECT id, substr(kind, 12) AS shape FROM picture WHERE app = ?1 AND kind GLOB 'screenshot_*' AND id IN (SELECT value FROM json_each(?2))")
    .bind(app.id, ids)
    .all<{ id: string; shape: "wide" | "tall" }>();
  const shapes = new Map(rows.map(({ id, shape }) => [id, shape]));
  if (rows.length < asked.screenshots.length) return { refused: "unknown_picture" as const };
  const list = JSON.stringify(asked.screenshots.map(({ id, alt }) => ({ id, shape: shapes.get(id), alt })));
  const [saved] = await db.batch([
    // Asked again in here, because one can go or come meanwhile.
    db
      .prepare(
        `UPDATE profile SET screenshots = ?2, changed = ?3 WHERE app = ?1 AND screenshots <> ?2
           AND NOT EXISTS (SELECT 1 FROM json_each(profile.screenshots) one WHERE json_extract(one.value, '$.id') NOT IN (SELECT value FROM json_each(?4)))
           AND (SELECT count(*) FROM picture WHERE app = ?1 AND id IN (SELECT value FROM json_each(?4))) = json_array_length(?4)`,
      )
      .bind(app.id, list, Date.now(), ids),
    trail(db, actor, "profile.screenshots", app.id),
    follow(db, app.id),
    // Named from now on, so the cleanup leaves them alone.
    db.prepare("UPDATE picture SET unused = NULL WHERE app = ?1 AND id IN (SELECT json_extract(value, '$.id') FROM profile, json_each(profile.screenshots) WHERE profile.app = ?1)").bind(app.id),
  ]);
  const profile = await profileOf(db, app.id);
  if (!profile) return { refused: "no_profile" as const };
  return saved!.meta.changes || JSON.stringify(profile.screenshots) === list ? { profile } : { refused: "screenshots_changed" as const };
}
