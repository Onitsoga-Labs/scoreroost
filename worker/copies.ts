import type { Context } from "hono";
import { HOUR, dateOf } from "./app-object/day";
import { type Actor, PREFIX, appsOf, hashOfKey, hintOf, trail } from "./apps";
import { halfRestored, pieces } from "./backup";
import { KEY } from "./changes";
import type { CopyKeyLine } from "./contract";
import { TAKES_NEW, may, rolesWho } from "./gate";
import { fullOf, studioGuards } from "./guard";
import { midnight, takeOne, visitorOf } from "./limit";
import { notify } from "./mail";
import { privatePicture } from "./pictures";
import { COPIES_A_DAY, MOST_COPY_KEYS } from "./plans";
import { profileOf } from "./profile";
import type { Reason } from "./reasons";
import { report } from "./report";
import { PLAYER } from "./restore-rules";
import { waysOf } from "./sign-in-ids";

/** One file with everything in a studio, and the copy keys that fetch it without a person. */

/** A file that the browser saves. Its name never holds a player's id. */
export const file = (name: string, type: string) => ({ "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" });

/** Answers with lines of text, a piece at a time, so that a large app is never whole in memory. `about` stands in the report of a failure. */
export async function sendLines(c: Context, from: AsyncGenerator<string[]>, about: object, as = file(`scoreroost-export-${dateOf(Date.now())}.ndjson`, "application/x-ndjson")) {
  // A pull that gives nothing is not asked again, so an empty piece is skipped here.
  const next = async () => {
    for (;;) {
      const piece = await from.next();
      if (piece.done || piece.value.length) return piece;
    }
  };
  let piece = await next(); // Before the answer starts, so that a failure is still an error.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (piece.done) return controller.close();
        controller.enqueue(encoder.encode(`${piece.value.join("\n")}\n`));
        piece = await next();
      } catch (error) {
        // The answer has started, so the app's error handler never sees this. The browser shows a failed download.
        report({ event: "export_failed", ...about, name: (error as Error).name, message: (error as Error).message });
        throw error;
      }
    },
  });
  return c.body(stream, 200, as);
}

type Studio = { id: string; name: string };
export const FORMAT = 1; // Goes up when a program that reads the file must change.

/**
 * Everything in a studio: a line about the studio, then for each app a line that names it and its own export, then `complete` with the counts.
 * An app that cannot answer, or that we restore, stops no other one. The file then ends with `incomplete` and the ids, and a file that broke off has no last line.
 */
export async function* studioLines(env: Env, { id, name }: Studio): AsyncGenerator<string[]> {
  const apps = await appsOf(env.DB, { workspace: id });
  yield [JSON.stringify({ studio: { format: FORMAT, id, name, made_at: new Date().toISOString(), sign_in: await waysOf(env.DB, id) } })];
  let [lines, players] = [1, 0];
  const missing: string[] = [];
  for (const app of apps) {
    yield [JSON.stringify({ app: { id: app.id, name: app.name, test_of: app.test_of } })];
    lines++;
    // Asked before and after: a restore can start in between, and an app that is being filled answers with a part of its players.
    const mustBeWhole = async () => {
      const row = await env.DB.prepare("SELECT 1 FROM app WHERE id = ? AND status IN ('live', 'suspended')").bind(app.id).first();
      if (!row || (await halfRestored(env, app))) throw new Error("The app is being restored or deleted.");
    };
    try {
      await mustBeWhole();
      for await (const line of profileLines(env, app.id)) {
        lines++;
        yield [line];
      }
      for await (const piece of pieces(env, app)) {
        lines += piece.length;
        players += piece.filter((line) => line.startsWith(PLAYER)).length;
        yield piece;
      }
      await mustBeWhole();
    } catch (error) {
      report({ event: "export_failed", app: app.id, name: (error as Error).name, message: (error as Error).message });
      missing.push(app.id);
    }
  }
  yield [JSON.stringify(missing.length ? { incomplete: { apps: missing } } : { complete: { apps: apps.length, players, lines } })];
}

/** The profile of an app, and each screenshot of it with its file. One file at a time, so that no more than one is in memory. */
async function* profileLines(env: Env, app: string) {
  const profile = await profileOf(env.DB, app);
  if (!profile) return;
  const { screenshots, ...words } = profile;
  yield JSON.stringify({ profile: words });
  for (const one of screenshots) {
    const file = await privatePicture(env, one.id, app);
    // Null when somebody deleted it since we read the list.
    yield JSON.stringify({ screenshot: { ...one, type: file && file.headers.get("Content-Type"), data: file && Buffer.from(await file.arrayBuffer()).toString("base64") } });
  }
}

/* Copy keys. The browser makes a key, and only its first characters and its hash arrive here. */

const COPY_KEY = /^sr_ck_[A-Za-z0-9_-]{43}$/;
export const COPY_PREFIX = /^sr_ck_[A-Za-z0-9_-]{6}$/; // PREFIX of apps.ts, written out: these files load each other, so it may not be there yet.

export const copyKeysOf = async (db: D1Database, workspace: string) =>
  (await db.prepare("SELECT prefix, created, last_used FROM copy_key WHERE workspace = ? AND revoked IS NULL ORDER BY created").bind(workspace).all<CopyKeyLine>()).results.map((key) => ({ ...key, ...hintOf(key) }));

/** Registers a key by its hash. Null when it is there, or why not. Every rule stands in the statement, so two at once cannot both be the last one. */
export async function addCopyKey(env: Env, actor: Actor, key: { prefix: string; hash: string }, wait: (work: Promise<unknown>) => void): Promise<Reason | null> {
  const db = env.DB;
  const { user, workspace } = actor;
  const [added] = await db.batch([
    db
      .prepare(
        `INSERT INTO copy_key (hash, workspace, prefix, created_by, created) SELECT ?1, w.id, ?3, ?4, ?5 FROM workspace w
         WHERE w.id = ?2 AND ${TAKES_NEW} AND EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND user = ?4 AND role = 'owner')
           AND (SELECT count(*) FROM copy_key WHERE workspace = w.id AND revoked IS NULL) < ?6 ON CONFLICT DO NOTHING`,
      )
      .bind(key.hash, workspace, key.prefix, user, Date.now(), MOST_COPY_KEYS),
    trail(db, actor, "copy_key.add"),
  ]);
  if (added!.meta.changes) {
    const { results: told } = await db.prepare(`SELECT m.user, w.name AS studio FROM member m JOIN workspace w ON w.id = m.workspace WHERE m.workspace = ? AND m.role IN ${rolesWho("clear")}`).bind(workspace).all<{ user: string; studio: string }>();
    wait(Promise.all(told.map((person) => notify(env, person.user, "copy_key", { studio: person.studio }))));
    return null;
  }
  // The same call again, after a lost answer, is fine.
  const same = await db.prepare("SELECT workspace = ? AND created_by = ? AND revoked IS NULL AS mine FROM copy_key WHERE hash = ?").bind(workspace, user, key.hash).first<{ mine: number }>();
  if (same) return same.mine ? null : "used_before";
  return (await db.prepare(`SELECT 1 FROM workspace w WHERE id = ? AND ${TAKES_NEW}`).bind(workspace).first()) ? "too_many_copy_keys" : "studio_closing";
}

/** Stops a key at the next request. */
export async function revokeCopyKey(db: D1Database, actor: Actor, prefix: string) {
  const [revoked] = await db.batch([
    db.prepare("UPDATE copy_key SET revoked = ? WHERE workspace = ? AND prefix = ? AND revoked IS NULL").bind(Date.now(), actor.workspace, prefix),
    trail(db, actor, "copy_key.revoke"),
  ]);
  return revoked!.meta.changes > 0;
}

/** For the batch that takes a studio from its owner: a copy key gives out every player, so it never outlives the ownership of whoever made it. */
export const stopOldCopyKeys = (db: D1Database, actor: Omit<Actor, "role">) => [
  db
    .prepare("UPDATE copy_key SET revoked = ?2 WHERE workspace = ?1 AND revoked IS NULL AND created_by NOT IN (SELECT user FROM member WHERE workspace = ?1 AND role = 'owner')")
    .bind(actor.workspace, Date.now()),
  trail(db, actor, "copy_key.revoke"),
];

/** Whether the studio or the whole copy has no reads left. A file with everything reads every row, so it waits then. What stops one app or a test app does not stop it, or that app could close the way out. */
export const spentOf = async (db: D1Database, workspace: string) =>
  fullOf(await db.prepare(`SELECT ${studioGuards} FROM workspace w WHERE id = ?`).bind(workspace).first<string>("guards"), ["d1_read", "requests", "rows_read", "busy"]) !== null;

/**
 * The studio that a copy key opens, or why it opens none. A key with a wrong form never reaches the database, and a visitor who guesses has 30 tries a minute.
 * It asks again who owns the studio, so a key of a former owner opens nothing, whatever happened to its row. Nor does one of a person whom we stopped.
 */
export async function studioOfKey(c: Context): Promise<Studio | Reason> {
  const db: D1Database = c.env.DB;
  const key = c.req.header("Authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? "";
  if (!COPY_KEY.test(key)) return "bad_copy_key";
  if (!(await c.env.LIMIT_OPEN.limit({ key: `copy ${visitorOf(c.req.raw)}` })).success) return "slow_down";
  const hash = hashOfKey(key);
  const studio = await db
    .prepare(
      `SELECT w.id, w.name, w.frozen, w.state FROM copy_key k JOIN workspace w ON w.id = k.workspace JOIN member m ON m.workspace = w.id AND m.user = k.created_by AND m.role = 'owner'
       WHERE k.hash = ? AND k.revoked IS NULL AND NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = m.user)`,
    )
    .bind(hash)
    .first<Studio & { frozen: number | null; state: string }>();
  if (!studio || !may("owner", "clear", studio.state)) return "bad_copy_key";
  if (studio.frozen !== null) return "studio_frozen";
  if (await spentOf(db, studio.id)) return "over_budget";
  // For the studio and not for the key, so that a new key gives no fresh day.
  if (!(await takeOne(`copies:${studio.id}`, COPIES_A_DAY, midnight()))) return "too_many_copies";
  await trail(db, { user: `${KEY}${key.slice(0, PREFIX)}`, workspace: studio.id }, "studio.fetch", null, true).run();
  const now = Date.now();
  c.executionCtx.waitUntil(db.prepare("UPDATE copy_key SET last_used = ? WHERE hash = ? AND ifnull(last_used, 0) < ?").bind(now, hash, now - HOUR).run());
  return studio;
}
