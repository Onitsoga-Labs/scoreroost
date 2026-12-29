import { randomUUID } from "node:crypto";
import { z } from "zod";
import { appObject } from "./app-object";
import { FEEDBACK, LAST, WROTE } from "./app-object/export";
import { DAY, HISTORY_DAYS, MINUTE, dateOf, minuteOf } from "./app-object/day";
import { D1_TABLES } from "./end-dates";
import { OUTSIDE, SUMS, copyFull, copyOf, limitOfCopy, saveStores } from "./guard";
import { FULL } from "./guard-words";
import { endRecords } from "./live";
import { closeOnline } from "./online";
import { alert } from "./alerts";
import { REASONS } from "./reasons";
import { report } from "./report";
import { madeForChildren } from "./profile";
import { MERGED, MODULE, WEBHOOK, restoreRules } from "./restore-rules";
import { playerHash } from "./webhooks";

/**
 * Our own copies, in R2 in the EU: apps/<id>/<date>.jsonl for each app, and database/<date>.json for D1. docs/RESTORE.md says how to use them.
 */

const KEEP_DAYS = 30;
const REFRESH_DAYS = 7; // An app that did not change is copied again, so that the 30 days never leave it without a copy.
/** An app with players wakes once a day to clean up, and that writes 4 rows. test/outside.test.ts runs it and counts. In doubt an app was used: a copy too many costs little, and one too few loses data. */
const USED = "(events > 0 OR requests > 0 OR rows_written > 4)";
const LIST_DAYS = (D1_TABLES.deleted_player as { days: number }).days; // A copy that is older than the deleted list is kept could bring a deleted player back.
const PART = 5 * 1024 * 1024; // R2 takes no smaller part, and all parts but the last must be of one size.
const ROWS = 5000; // Of D1 in one read, and lines of a copy in one call to an app.
const JOINS = 200; // Merges that run again in one call to an app.
const UNFINISHED = ".unfinished"; // A file beside a `before-restore` copy, while the restore that saved it has emptied the app and is not done. It holds what was removed since: `idOf`.

const TRIED = "tried/"; // tried/<id of an app>, empty: its copy of the night began and did not end. Outside `apps/`, so that no list of copies has it.

type Target = { id: string; jurisdiction: DurableObjectJurisdiction };

/** The name of a copy of an app: the date of a nightly one, the minute that it shows, or the moment when it was saved before a restore. */
export const copyName = z.union([z.iso.date(), z.string().refine((name) => !Number.isNaN(minuteOf(name))), z.string().regex(/^before-restore-\d{4}-\d{2}-\d{2}T[\d-]{12}Z$/)]);
const dayOfCopy = (name: string) => name.replace(/^(before-restore|at)-/, "").slice(0, 10);
const COPY = /^(apps\/([^/]+)\/|database\/)(.+)\.jsonl?$/;

/**
 * The control data of D1, without anything that signs somebody in: no sessions, codes, offers of a handover, approvals, studios or tokens of agents, and no hash of a key.
 * A public key is no secret, and the pages of a game hold it, so it is in the copy as it is.
 * A stolen copy then opens nothing. After a full loss every developer makes new keys and connects their agents again.
 * Every column is named, so that a new secret column cannot slip into a copy. The first two name one row: `controlText` pages by them.
 */
const CONTROL = {
  user: "id, email, emailVerified, createdAt, updatedAt",
  workspace: "id, name, frozen, created, state, state_until, warned, limits_json, own_limits, logo, google_clients, apple_clients, viewer_messages, player_mail",
  member: "workspace, user, role, created",
  barred: "hash, until",
  frozen_person: "user, created",
  app: "id, workspace, name, jurisdiction, status, created, test_of, limits_json, logo, banner", // Without `guard`: what is full is worked out again. Without `rewound_json`: it leads to a moment that may be gone by then.
  api_key: "app, prefix, name, kind, created_by, created, last_used, revoked",
  copy_key: "workspace, prefix, created_by, created, last_used, revoked",
  agent_key: "workspace, prefix, user, name, write, created, last_used, ends",
  play_games_client: "workspace, client, created", // Without the secret. After a full loss each studio types it in again.
  outside_key: "id, workspace, app, kind, ids_json, created", // The same. Nor what we remember of it.
  steam_app: "workspace, steam_app, created", // Without the key, as above.
  public_key: "key, app, name, origins_json, created_by, created, revoked",
  listing: "app, slug, title, url, state, reason, shown_url, since, proved, how, checked, misses, reports, created, changed, shown_profile, pictures_confirmed",
  profile: "app, words, screenshots, created, changed",
  picture: "id, workspace, app, kind, type, bytes, made_by, created, unused", // The rows only. No copy holds a file.
  usage_day: "app, day, events, requests, players, month_players, refused_json, rows_written, storage, rows_read, busy_ms, neurons",
  spend_day: `day, workspace, ${[...SUMS, ...OUTSIDE]}`,
  deleted_player: "app, hash, at, received",
  trail: "id, workspace, app, who, via, what, time",
  ops_setting: "name, value", // With the license of the copy: without it a restore would bring our name back for a studio that paid. It is signed and not a secret. It names the studio, which can be the name of a person who works alone.
  last_sign_in: "user, month", // Without `warned`: who signed in after the warning would go without a new one. So everybody hears it again.
  ending_mail: "user, last_day, step, told", // Or everybody would get the first mail again.
  ops_audit: "id, what, target, detail, time",
};

export async function listed(env: Env, prefix: string) {
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BACKUPS.list({ prefix, cursor });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

/** Deletes files. R2 takes 1,000 in one call. */
export async function drop(env: Env, keys: string[]) {
  for (let at = 0; at < keys.length; at += 1000) await env.BACKUPS.delete(keys.slice(at, at + 1000));
}

/** Writes a file from pieces of text and says its size. It never holds more of it than one part and one piece. A big file goes up in parts. */
async function write(env: Env, key: string, pieces: AsyncIterable<string>): Promise<number> {
  let upload: R2MultipartUpload | undefined;
  const parts: R2UploadedPart[] = [];
  let held = new Blob();
  try {
    for await (const piece of pieces) {
      held = new Blob([held, piece]);
      while (held.size >= PART) {
        upload ??= await env.BACKUPS.createMultipartUpload(key);
        parts.push(await upload.uploadPart(parts.length + 1, held.slice(0, PART)));
        held = held.slice(PART);
      }
    }
    if (!upload) {
      await env.BACKUPS.put(key, held);
      return held.size;
    }
    if (held.size) parts.push(await upload.uploadPart(parts.length + 1, held));
    return (await upload.complete(parts)).size;
  } catch (error) {
    await upload?.abort().catch(() => {}); // The first failure is the one to report.
    throw error;
  }
}

/**
 * The pieces of an app's export, one call to its object for each. With `noNames`, for our own copies, no player line has a name and no message of a player is there, so that what was removed is in no copy.
 * A restore leaves the names of now: they wait in the app itself (`namesBack` in app-object.ts).
 */
export async function* pieces(env: Env, app: Target, noNames = false, from: string | null = null, run?: string) {
  do {
    const part = await appObject(env, app).exportPart(from, noNames, run);
    yield part.lines;
    from = part.next;
  } while (from !== null);
}

/** `run` and `alive`: for a copy of an earlier minute. */
async function saveCopy(env: Env, app: Target, name: string, run?: string, alive?: () => Promise<void>) {
  const text = async function* () {
    for await (const lines of pieces(env, app, true, null, run)) {
      await alive?.();
      yield lines.map((line) => `${line}\n`).join("");
    }
  };
  return write(env, `apps/${app.id}/${name}.jsonl`, text());
}

async function* controlText(db: D1Database) {
  let open = "{";
  for (const [table, columns] of Object.entries(CONTROL)) {
    yield `${open}"${table}":[`;
    open = "],\n";
    const [one, two] = columns.split(", ") as [string, string];
    let last: Record<string, unknown> | undefined;
    // From the last row on, and not by a count: a row that goes in between would move the rest, and one would be in no page.
    do {
      const page = db.prepare(`SELECT ${columns} FROM "${table}" ${last ? `WHERE (${one}, ${two}) > (?, ?)` : ""} ORDER BY ${one}, ${two} LIMIT ${ROWS}`);
      const { results }: D1Result<Record<string, unknown>> = await (last ? page.bind(last[one], last[two]) : page).all();
      if (results.length) yield (last ? "," : "") + results.map((row) => JSON.stringify(row)).join(",");
      last = results.length < ROWS ? undefined : results.at(-1);
    } while (last);
  }
  yield "]}";
}

/* Room for the copies: the limit of the owner for files in R2. */

type File = { key: string; size: number };
const folderOf = (key: string) => key.slice(0, key.lastIndexOf("/") + 1);
const sizeOf = (files: File[]) => files.reduce((all, { size }) => all + size, 0);

/** The app that a file is a copy of, or nothing for the rest. */
const appOf = (key: string) => /^apps\/([^/]+)\//.exec(key)?.[1] ?? "";

/**
 * Looks how much lies in both buckets and in D1, and tells the limits. `known`: the files, for whoever has listed them. It throws when one size is missing or wrong: then nobody knows how full it is, and nothing may go.
 * shortcut: it lists every file, which is one billed call for each 1,000. Keep a sum when there are millions.
 */
export async function measureStores(env: Env, now: number, known?: File[]) {
  const [files, { results, meta }] = await Promise.all([known ?? listed(env, ""), env.DB.prepare("SELECT ifnull(sum(bytes), 0) AS bytes FROM picture").all<{ bytes: number }>()]);
  const pictures = results[0]!.bytes;
  if (![pictures, ...files.map(({ size }) => size)].every((size) => Number.isFinite(size) && size >= 0)) throw new Error("R2 did not say how large each file is.");
  await saveStores(env.DB, { r2_stored: sizeOf(files) + pictures, d1_stored: meta.size_after }, now);
  return { files: files.map(({ key, size }) => ({ key, size })), pictures };
}

/** Which nightly copies go until the files are below the limit, and what is left then. The app with the most goes first, and in it the oldest copy. The newest `keep` of an app stay, and every copy of an app that is not in `apps`. */
export function thinned(files: File[], other: number, { limit, keep, apps }: { limit: number; keep: number | null; apps: Set<string> }) {
  let left = sizeOf(files) + other;
  const go: string[] = [];
  if (left < limit || keep === null || keep >= KEEP_DAYS) return { go, left }; // There is room, or it is turned off. 30 is as long as a copy lives anyway.
  const held = [...Map.groupBy(files, ({ key }) => folderOf(key))].flatMap(([folder, all]) => {
    const app = /^apps\/([^/]+)\/$/.exec(folder)?.[1];
    if (app === undefined || !apps.has(app)) return [];
    // Only what a night wrote: never a copy from before a restore.
    const nightly = all.filter(({ key }) => z.iso.date().safeParse(COPY.exec(key)?.[3]).success).sort((a, b) => (a.key < b.key ? -1 : 1));
    return [{ app, bytes: sizeOf(all), old: nightly.slice(0, -keep) }];
  });
  while (left >= limit) {
    const [most] = held.filter(({ old }) => old.length).sort((a, b) => b.bytes - a.bytes || (a.app < b.app ? -1 : 1));
    if (!most) break;
    const { key, size } = most.old.shift()!;
    go.push(key);
    most.bytes -= size;
    left -= size;
  }
  return { go, left };
}

/** The apps whose copies may go: live ones. One that is restored now, or was not whole after a restore, needs them all, and a suspended one could be restored without a sign of it. */
async function thinnable(env: Env, files: File[]) {
  const { results } = await env.DB.prepare("SELECT id FROM app WHERE status = 'live'").all<{ id: string }>();
  const half = new Set(files.filter(({ key }) => key.endsWith(UNFINISHED)).map(({ key }) => folderOf(key)));
  return new Set(results.map(({ id }) => id).filter((id) => !half.has(`apps/${id}/`)));
}

/**
 * The one place where a limit deletes a copy. Only at the limit, only after uploads have stopped, and never one of the newest `keep`.
 * The first time in a run it looks at R2 again right before, so that two runs at once take the same copies and not twice as many. After that the run knows its `files`, and two runs still choose the same ones. D1 is asked each time, because a restore can begin at any moment. To do without this, let it return the files and delete nothing: the largest apps then get no new copy.
 */
async function makeRoom(env: Env, now: number, limit: number, keep: number | null, known?: File[]) {
  const { files, pictures } = await measureStores(env, now, known);
  const apps = await thinnable(env, files);
  const go = new Set((await copyFull(env.DB, ["r2_stored"])) ? thinned(files, pictures, { limit, keep, apps }).go : []);
  await drop(env, [...go]);
  return { room: { files: files.filter(({ key }) => !go.has(key)), pictures }, apps, lost: [...go].map(appOf) };
}

/** Which apps lost copies in the last 30 days because the storage was full, with the day, and which got none in the last night. For the desk. */
export async function fewerBackups(db: D1Database): Promise<{ fewer: Record<string, string>; none: string[] }> {
  const text = await db.prepare("SELECT value FROM ops_setting WHERE name = 'fewer_backups'").first<string>("value");
  return text ? JSON.parse(text) : { fewer: {}, none: [] };
}
async function tellFewer(env: Env, now: number, gone: Set<string>, none: string[], limit: number, keep: number | null) {
  const before = await fewerBackups(env.DB);
  const still = Object.entries(before.fewer).filter(([, day]) => day >= dateOf(now - KEEP_DAYS * DAY));
  const fewer = Object.fromEntries([...still, ...[...gone].map((app) => [app, dateOf(now)] as const)]);
  const text = JSON.stringify({ fewer, none });
  if (text !== JSON.stringify(before)) await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('fewer_backups', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(text).run();
  if (!gone.size && !none.length) return;
  await alert(
    "jobs",
    `backups ${none.length ? "stopped" : "fewer"}`,
    7 * DAY,
    "the file storage is full",
    [
      `The limit for stored files is ${(limit / 1e9).toFixed(2)} GB, and it is reached. New pictures are refused.`,
      ...(gone.size ? [`Old backups were deleted, the largest apps first. The newest ${keep} of each app stay. Apps: ${[...gone].join(", ")}`] : []),
      ...(none.length ? [`No new backup, because there is no room: ${none.join(", ")}. Their newest backups stay, and all other apps have a new one.`] : []),
      `Allow more on the desk: ${env.AUTH_ORIGIN}/ops/limits`,
      `Or keep fewer backups: ${env.AUTH_ORIGIN}/ops/limits/plan`,
    ].join("\n"),
  );
}

/**
 * Saves a copy of the control data and of each app that changed, and removes what is too old. Returns one line for the desk.
 * It runs once an hour for some hours of the night (worker/jobs.ts). What has its copy of the day is left alone, so a run that is cut off is gone on with by the next one: D1 first, and then the app that has waited the longest.
 * An app whose copy was cut off or failed today comes last in the next run, so one that is too large for a run stands in the way of no other.
 * One app that fails does not stop the others. The job then fails as a whole.
 * When the storage is full, the largest apps lose their oldest copies, and then get no new one. A studio that holds less than its even part of the storage, with its pictures, always gets the copies of all its apps, so no studio can fill it up and stop the backups of another.
 * shortcut: one run copies the apps one after another, 15 minutes at most, the limit of a cron. Before they need more than the runs of one night, let the alarm of each app's own object write its copy.
 */
export async function backUp(env: Env, now: number): Promise<string> {
  const today = dateOf(now);
  let copied = 0;
  let failed = 0;
  const attempt = async (app: string | undefined, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      failed++;
      const { name, message } = error as Error;
      report({ event: "backup_failed", app, name, message });
    }
  };

  const listing = await listed(env, ""); // The one list of this run.
  let files: File[] = listing;
  let copies = files.flatMap(({ key }) => {
    const [, folder, app, name] = COPY.exec(key) ?? [];
    return folder && copyName.safeParse(name).success ? [{ key, folder, app, name: name! }] : [];
  });
  /** The newest nightly copy in each folder. */
  const newest = new Map<string, string>();
  for (const { folder, name } of copies) if (z.iso.date().safeParse(name).success && name > (newest.get(folder) ?? "")) newest.set(folder, name);
  /** The day of the last restore in each folder. Its rows are not the app's use, so D1 does not say that the app changed. */
  const restored = new Map<string, string>();
  for (const { folder, name } of copies) if (name.startsWith("before-restore-") && dayOfCopy(name) > (restored.get(folder) ?? "")) restored.set(folder, dayOfCopy(name));

  /** The copies that a restore still needs, because it has not finished, and the folders of their apps. */
  const needed = new Set(files.filter(({ key }) => key.endsWith(UNFINISHED)).map(({ key }) => key.replace(UNFINISHED, ".jsonl")));
  const halfLoaded = new Set([...needed].map((key) => key.slice(0, key.lastIndexOf("/") + 1)));

  // `used` is the last day with a change that an app has told D1 about: more than the alarm writes on a day when nobody comes.
  const { results: apps } = await env.DB.prepare(
    `SELECT id, workspace, jurisdiction, iif(rewound_json IS NULL, status, 'restoring') AS status, (SELECT max(day) FROM usage_day WHERE usage_day.app = app.id AND ${USED}) AS used FROM app WHERE status <> 'deleting'`,
  ).all<Target & { workspace: string; status: string; used: string | null }>();

  /** When the copy of an app began today that did not end. The other marks go: those of another day, and of an app that was deleted. */
  const tried = new Map(listing.filter(({ key, uploaded }) => key.startsWith(TRIED) && dateOf(+uploaded) === today).map(({ key, uploaded }) => [key, +uploaded]));
  const ours = new Set(apps.map(({ id }) => TRIED + id));
  await attempt(undefined, () => drop(env, listing.map(({ key }) => key).filter((key) => key.startsWith(TRIED) && !(tried.has(key) && ours.has(key)))));

  // What is too old goes first, so that it takes no room from a copy that somebody may need.
  const oldest = dateOf(now - KEEP_DAYS * DAY);
  // Nor does the one that a restore still needs. It goes when no other copy can be restored any more either.
  const useless = dateOf(now - LIST_DAYS * DAY);
  const exists = new Set(["database/", ...apps.map((app) => `apps/${app.id}/`)]);
  const expire = () =>
    attempt(undefined, async () => {
      // A copy goes on its 30th day, so that nothing deleted is in one for longer. The only copy of an app that still exists stays, until a newer one is written.
      const old = new Set(copies.filter(({ key, folder, name }) => (needed.has(key) ? dayOfCopy(name) < useless : dayOfCopy(name) <= oldest) && !(exists.has(folder) && name === newest.get(folder))).map(({ key }) => key));
      await drop(env, [...old]);
      copies = copies.filter(({ key }) => !old.has(key));
      files = files.filter(({ key }) => !old.has(key));
    });
  await expire();

  const settings = copyOf(await env.DB.prepare("SELECT value FROM ops_setting WHERE name = 'limits'").first<string>("value"));
  const limit = limitOfCopy(settings, "r2_stored")?.n ?? Infinity;
  const keep = settings.backups;
  const gone = new Set<string>();
  const none: string[] = [];
  // Without the sizes nobody knows how full it is. Then every app gets its copy, and nothing goes.
  let pictures: number | null = null;
  /** The bytes of the copies of each app, and of all that is stored. Added up once, or each app would read the whole list. */
  const held = new Map<string, number>();
  let stored = 0;
  const weigh = ({ key, size }: File) => {
    held.set(appOf(key), heldBy(appOf(key)) + size);
    stored += size;
  };
  const heldBy = (id: string) => held.get(id) ?? 0;
  const weighAll = (room: { files: File[]; pictures: number }) => {
    ({ files, pictures } = room);
    held.clear();
    stored = pictures;
    files.forEach(weigh);
  };
  /** The bytes of the pictures of each studio. */
  const picturesOf = new Map<string, number>();
  if (limit !== Infinity) await attempt(undefined, async () => {
    const { results } = await env.DB.prepare("SELECT workspace, sum(bytes) AS bytes FROM picture GROUP BY workspace").all<{ workspace: string; bytes: number }>();
    for (const { workspace, bytes } of results) picturesOf.set(workspace, bytes);
    weighAll(await measureStores(env, now, files));
  });
  let mayGo = pictures === null ? new Set<string>() : await thinnable(env, files);
  let looked = false;
  /** Lets old copies go when the storage is full. */
  const thin = async () => {
    if (pictures === null || stored < limit || !thinned(files, pictures, { limit, keep, apps: mayGo }).go.length) return;
    const made = await makeRoom(env, now, limit, keep, looked ? files : undefined);
    looked = true;
    for (const app of made.lost) gone.add(app);
    mayGo = made.apps;
    weighAll(made.room);
  };
  /** What was written counts at once. */
  const wrote = async (key: string, size: number) => {
    const before = files.find((file) => file.key === key);
    weigh({ key, size: size - (before?.size ?? 0) });
    if (before) before.size = size;
    else files.push({ key, size });
    await thin();
  };
  const noRoomFor = (id: string) => {
    if (pictures === null || stored + heldBy(id) < limit) return false; // No copy is larger than all of them.
    const next = files.find(({ key }) => key === `apps/${id}/${newest.get(`apps/${id}/`)}.jsonl`)?.size ?? 0;
    if (thinned([...files, { key: `apps/${id}/${today}.jsonl`, size: next }], pictures, { limit, keep, apps: mayGo }).left < limit) return false;
    // First an even part for each studio, and only in one that is above it a part for each of its apps. By the app alone, a studio with many empty apps would take the room of the others.
    // Uploads stop at 90%, so the last tenth of the whole, and of each part, is always for the copies.
    const left = (whole: number, other: number) => Math.max(whole - other, (whole * (100 - FULL)) / 100);
    const copiesOf = (some: typeof apps) => some.reduce((sum, app) => sum + heldBy(app.id), 0);
    const studios = new Set([...apps.map(({ workspace }) => workspace), ...picturesOf.keys()]);
    const nobodys = stored - pictures - copiesOf(apps); // The copies of the database, and those of apps that go away.
    const part = left(limit, nobodys) / studios.size;
    const { workspace } = apps.find((app) => app.id === id)!;
    const mine = apps.filter((app) => app.workspace === workspace);
    const theirs = picturesOf.get(workspace) ?? 0;
    return copiesOf(mine) + theirs >= part && heldBy(id) >= left(part, theirs) / mine.length;
  };

  await attempt(undefined, thin);
  if (newest.get("database/") !== today) await attempt(undefined, async () => {
    const size = await write(env, `database/${today}.json`, controlText(env.DB));
    newest.set("database/", today);
    await wrote(`database/${today}.json`, size);
  });
  // Who has waited the longest comes first, so that a night that runs out of time leaves out no app for good. Of the same day the largest is last, so that it stands in nobody's way.
  const lastOf = ({ id }: Target) => newest.get(`apps/${id}/`) ?? "";
  // Those that were tried today come after all others, and the one that was tried last at the very end.
  const triedAt = ({ id }: Target) => tried.get(TRIED + id) ?? 0;
  apps.sort((a, b) => triedAt(a) - triedAt(b) || (lastOf(a) === lastOf(b) ? heldBy(a.id) - heldBy(b.id) || (a.id < b.id ? -1 : 1) : lastOf(a) < lastOf(b) ? -1 : 1));
  for (const app of apps) {
    const last = newest.get(`apps/${app.id}/`);
    // One copy a day: a second one, started by hand, could put bad data over the good copy of the night. And never one of an app that is half loaded, which can be suspended too.
    if (last === today || app.status === "restoring" || (app.status !== "live" && halfLoaded.has(`apps/${app.id}/`))) continue;
    if (last && (app.used ?? "") < last && (restored.get(`apps/${app.id}/`) ?? "") < last && last > dateOf(now - REFRESH_DAYS * DAY)) continue;
    if (noRoomFor(app.id)) {
      none.push(app.id);
      continue;
    }
    await attempt(app.id, async () => {
      const from = Date.now();
      await env.BACKUPS.put(TRIED + app.id, "");
      const size = await saveCopy(env, app, today);
      // Asked after each copy, because a restore can begin at any moment. A copy of an app that is half loaded, or that was away meanwhile, would stand there as the good one of the night.
      if (await wasAway(env, app.id, from, true)) return void (await drop(env, [`apps/${app.id}/${today}.jsonl`]));
      newest.set(`apps/${app.id}/`, today);
      copied++;
      if (await stillThere(env, app.id)) await wrote(`apps/${app.id}/${today}.jsonl`, size);
      await env.BACKUPS.delete(TRIED + app.id);
    });
  }
  await expire(); // Those that had to wait for a newer one.
  if (pictures !== null) await attempt(undefined, async () => {
    await measureStores(env, now, files);
    await tellFewer(env, now, gone, none, limit, keep);
  });

  const line = `${copied} copied, ${failed} failed${none.length ? `, ${none.length} without room` : ""}${gone.size ? `, ${gone.size} with fewer backups` : ""}`;
  if (failed) throw new Error(line);
  return line;
}

/** The copies that exist of one app: the nightly ones, newest first, then those of a minute, and then those that were saved before a restore. */
export async function backupsOf(env: Env, app: string): Promise<{ date: string; bytes: number }[]> {
  const copies = (await listed(env, `apps/${app}/`)).flatMap(({ key, size }) => {
    const name = copyName.safeParse(COPY.exec(key)?.[3]);
    return name.success ? [{ date: name.data, bytes: size }] : [];
  });
  const kind = (name: string) => (name.startsWith("before") ? 2 : name.startsWith("at") ? 1 : 0);
  return copies.sort((a, b) => kind(a.date) - kind(b.date) || (a.date < b.date ? 1 : -1));
}

/** Whether an app still exists. When its owner deleted it while we worked, what we wrote for it since then goes too. */
async function stillThere(env: Env, app: string) {
  if (await env.DB.prepare("SELECT 1 FROM app WHERE id = ? AND status <> 'deleting'").bind(app).first()) return true;
  await forgetBackups(env, app);
  await env.DB.batch(["usage_day", "deleted_player"].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE app = ?`).bind(app)));
  return false;
}

/** The marks of restores that emptied the app and did not finish. The first is the one to go by: its copy has the state before all of them. */
const unfinished = async (env: Env, app: string) => (await listed(env, `apps/${app}/before-restore-`)).map(({ key }) => key).filter((key) => key.endsWith(UNFINISHED));

async function clearMarks(env: Env, app: string) {
  await drop(env, await unfinished(env, app));
}

/** Whether a restore began and never ended. Then a part of the data can be missing, or all of it, or the app stands at an earlier minute. */
export const halfRestored = async (env: Env, app: Target) => (await markOf(env, app.id)) !== null || (await unfinished(env, app.id)).length > 0 || (await appObject(env, app).halfRestored());

/** How the line of the audit begins. The name of the copy comes after it. */
export const RESTORE_OF = "data of now to the copy of ";
const GAVE_WAY = "The app went live or another restore of it began. Nothing was changed. Look at the app, then press Restore again.";
/** What its developer can remove at any time, also while a restore runs: the webhooks and the module that judges matches. */
const canGo = (line: string) => line.startsWith(WEBHOOK) || line.startsWith(MODULE);
const idOf = (line: string) => (line.startsWith(MODULE) ? MODULE : (JSON.parse(line) as { webhook: { id: string } }).webhook.id);

/*
 * A copy of an earlier minute, from Cloudflare's history of the app: 30 days, by the minute. Cloudflare can only put the object itself back. So the app is closed, goes to that minute, is copied, and comes back to now.
 * Only then a restore from that copy begins, like every other one. So all that was closed or deleted since stays so, and nothing that happens between is lost.
 *
 * `rewound_json` in D1 has the way back, and is written before the app leaves. So whatever stops, and wherever, the next restore or the hourly job brings the app back. Nobody opens it before.
 * Each step names its `run`. Whoever comes second takes the app back first, and the run before finds that it is no longer its turn.
 */

type Mark = { run: string; back: string | null; since: number; at: number }; // `back`: null until the app is about to leave. `at`: the last sign of life. In the row also `was`, the status before.

const markOf = async (env: Env, app: string) => {
  const text = await env.DB.prepare("SELECT rewound_json FROM app WHERE id = ?").bind(app).first<string>("rewound_json");
  return text ? (JSON.parse(text) as Mark) : null;
};

/** Whether the app is at an earlier minute, or was since `from`. With `half` also whether it is being restored. A copy that was made meanwhile can hold two moments. */
const wasAway = (env: Env, app: string, from: number, half = false) =>
  env.DB.prepare("SELECT 1 FROM app WHERE id = ?1 AND (rewound_json IS NOT NULL OR (?3 AND status = 'restoring') OR EXISTS (SELECT 1 FROM ops_audit WHERE what = 'app.minute' AND target = ?1 AND time > ?2))").bind(app, from, Number(half)).first();

/** Why the app cannot go back to that minute, before anything changes. */
export async function checkMinute(env: Env, app: Target, name: string) {
  const time = minuteOf(name);
  const now = Date.now();
  // The minutes at which it stood at a still earlier one are no history of the app. One more after it, because Cloudflare finds a moment only about right. Not before it:
  // the last whole minute before a trip is the one that a second try asks for, and `arrive` sees a moment that came too late.
  const known = await env.DB.prepare(
    `SELECT created, EXISTS (SELECT 1 FROM ops_audit WHERE what = 'app.minute' AND target = app.id AND time > ?2 - ?3 AND unixepoch(substr(detail, 1, 24)) * 1000 < ?2 + ?4) AS away FROM app WHERE id = ?1`,
  )
    .bind(app.id, time, 2 * MINUTE, MINUTE)
    .first<{ created: number; away: number }>();
  if (!known || known.away || !(time <= now - MINUTE && time > now - HISTORY_DAYS * DAY && time >= known.created)) return "bad_minute";
  return appObject(env, app).canRewind(time).then(
    () => null,
    () => "no_history" as const,
  );
}

/** Brings an app back to now, when it is at an earlier minute or on its way. With `run` only when that run took it there. Safe to run again, and two at once. `stay`: an app that was live stays closed, because its restore begins now. */
export async function comeBack(env: Env, app: Target, run?: string, stay = false) {
  let why: unknown;
  for (let time = 0; time < 6; time++) {
    if (time) await scheduler.wait(200 * time);
    const mark = await markOf(env, app.id);
    if (!mark || (run && mark.run !== run)) {
      // Another one brought it back. When it was deleted since, our calls may have made an empty object again.
      if (run && !(await env.DB.prepare("SELECT 1 FROM app WHERE id = ?").bind(app.id).first())) await appObject(env, app).wipe(true);
      return;
    }
    const { back } = mark;
    if (back === null) {
      // It has not left. The run that wanted to can no longer write down a way back, so it never will.
      const mine = randomUUID();
      const { meta } = await env.DB.prepare("UPDATE app SET rewound_json = json_set(rewound_json, '$.run', ?3) WHERE id = ?1 AND rewound_json ->> '$.run' = ?2 AND rewound_json ->> '$.back' IS NULL").bind(app.id, mark.run, mine).run();
      if (!meta.changes) continue;
      mark.run = mine;
      if (run) run = mine;
    }
    try {
      if (await appObject(env, app).home(back === null ? 0 : mark.since)) {
        const mine = "WHERE id = ?1 AND rewound_json ->> '$.run' = ?2";
        const now = Date.now();
        await env.DB.batch([
          env.DB.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'app.minute', id, ?3, ?4 FROM app ${mine} AND ?5`).bind(app.id, mark.run, `${new Date(mark.since).toISOString()} to ${new Date(now).toISOString()}`, now, Number(back !== null)),
          env.DB.prepare(`UPDATE app SET status = iif(status = 'restoring' AND rewound_json ->> '$.was' = 'live' AND ?3, 'live', status), rewound_json = NULL ${mine}`).bind(app.id, mark.run, Number(!stay)),
        ]);
        return;
      }
    } catch (error) {
      why = error;
    }
    if (back !== null) await appObject(env, app).turnBack(mark.since, back).catch((error: unknown) => (why = error)); // It breaks when it works.
  }
  throw new Error(`The app could not be brought back to now. It stays closed, and the hourly job tries again. ${(why as Error | undefined)?.message ?? ""}`);
}

/** Says whether the app was live. Then it is `restoring` from here on, so that the hourly job goes on when the run dies before the restore has a mark of its own. */
async function copyOfMinute(env: Env, app: Target, name: string) {
  const no = await checkMinute(env, app, name);
  if (no) throw new Error(REASONS[no]);
  const run = randomUUID();
  const since = Date.now();
  const minute = minuteOf(name);
  const to = await appObject(env, app).canRewind(minute); // Before it leaves, so that the minute can never be one with this `since`.
  const left = await env.DB.prepare(
    "UPDATE app SET rewound_json = json_object('run', ?2, 'back', NULL, 'since', ?3, 'at', ?3, 'was', status), status = iif(status = 'live', 'restoring', status) WHERE id = ?1 AND rewound_json IS NULL AND status <> 'deleting' RETURNING rewound_json ->> '$.was' = 'live' AS live",
  )
    .bind(app.id, run, since)
    .first<{ live: number }>();
  if (!left) throw new Error(GAVE_WAY);
  const note = async (field: "back" | "at", value: string | number) => {
    const { meta } = await env.DB.prepare(`UPDATE app SET rewound_json = json_set(rewound_json, '$.${field}', ?3) WHERE id = ?1 AND rewound_json ->> '$.run' = ?2`).bind(app.id, run, value).run();
    if (!meta.changes) throw new Error(GAVE_WAY);
  };
  try {
    if (left.live) await clearMarks(env, app.id); // Old ones, as in `restoreApp`, which finds the app closed already.
    await closeOnline(env, [app]);
    await note("back", await appObject(env, app).leaveNow(run, since));
    await note("back", await appObject(env, app).rewind(run, to)); // The better one: right before it leaves.
    await appObject(env, app).restart().catch(() => {});
    // The first call after that can still meet the object that ended.
    let there = await appObject(env, app).arrive(run, minute).catch(() => null);
    for (let time = 1; there === null && time < 5; time++) {
      await scheduler.wait(200 * time);
      there = await appObject(env, app).arrive(run, minute).catch(() => null);
    }
    if (there !== "here") throw new Error(there === "restored_then" ? REASONS.bad_minute : "Cloudflare did not take the app to that minute.");
    let told = Date.now();
    await saveCopy(env, app, name, run, async () => {
      if (Date.now() < told + MINUTE) return;
      told = Date.now();
      await note("at", told);
    });
    if (!(await stillThere(env, app.id))) throw new Error("The app was deleted.");
  } catch (error) {
    // The mark stays when this fails, and then the hourly job goes on.
    await comeBack(env, app, run).catch(({ name, message }: Error) => report({ event: "restore_failed", app: app.id, name, message }));
    throw error;
  }
  await comeBack(env, app, run, true);
  return !!left.live;
}

/** The lines of a copy, in batches that are small enough for one call and one transaction. */
async function* batches(body: ReadableStream) {
  let rest = "";
  let lines: string[] = [];
  let size = 0;
  for await (const text of body.pipeThrough(new TextDecoderStream())) {
    if (!text.includes("\n")) {
      rest += text;
      continue;
    }
    const whole = (rest + text).split("\n");
    rest = whole.pop()!;
    for (const line of whole) {
      lines.push(line);
      size += line.length;
      if (lines.length < 2000 && size < 1024 * 1024) continue;
      yield lines;
      lines = [];
      size = 0;
    }
  }
  if (rest) lines.push(rest);
  if (lines.length) yield lines;
}

/**
 * Brings an app back to a copy: a date, a name that `backupsOf` gives, or a minute, whose copy is made first. Running it again after a failure is safe.
 * The app is closed while it is half loaded, and it stays closed until a restore has finished. Its server is told to try again. One that was suspended stays so.
 * The deleted list of today stays, and whoever is on it stays out.
 * What was closed after the copy stays closed: restore-rules.ts.
 */
export async function restoreApp(env: Env, app: Target, date: string): Promise<{ players: number }> {
  const name = copyName.parse(date);
  if (dayOfCopy(name) < dateOf(Date.now() - LIST_DAYS * DAY)) throw new Error("This copy is older than the deleted list.");
  const read = async () => {
    const copy = await env.BACKUPS.get(`apps/${app.id}/${name}.jsonl`);
    if (!copy) throw new Error("There is no such copy.");
    return batches(copy.body);
  };
  // An earlier try can have left it at another minute.
  await comeBack(env, app);
  const closed = !Number.isNaN(minuteOf(name)) && !(await env.BACKUPS.head(`apps/${app.id}/${name}.jsonl`)) && (await copyOfMinute(env, app, name));
  const open = () => env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ? AND status = 'restoring' AND rewound_json IS NULL").bind(app.id).run();
  const object = appObject(env, app); // Not before: the way to an object breaks when it starts again.
  const run = randomUUID(); // The app takes the pieces of the run that emptied it last, and of no other.
  const known: string[] = []; // The merges that the copy has.
  // The whole copy is looked at before anything changes: a damaged one must not leave the app half loaded. In the object, where each call has its own share of time.
  try {
    for await (const lines of await read()) {
      await object.checkPart(lines);
      for (const line of lines) if (line.startsWith(MERGED)) known.push(line);
    }
  } catch (error) {
    if (closed && !(await unfinished(env, app.id)).length) await open(); // Not when another run has emptied it since.
    throw error;
  }

  const { meta } = await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ? AND status = 'live'").bind(app.id).run();
  // An app that was live is whole. A mark that is left on it is an old one, and its copy does not say what stands now.
  if (meta.changes) await clearMarks(env, app.id);
  await closeOnline(env, [app]); // It is closed from here on, and the wipe comes only after a new copy.

  // What stands now is saved first, so that a wrong restore can be undone. After a try that stopped half way the app is no longer what it was:
  // then the copy that this try saved says what stood, and no copy is made of half an app.
  const [earlier] = await unfinished(env, app.id);
  const mark = earlier ?? `apps/${app.id}/before-restore-${new Date().toISOString().replace(/[:.]/g, "-")}${UNFINISHED}`;
  const saved = mark.replace(UNFINISHED, ".jsonl");
  const from = Date.now();
  if (!earlier) await saveCopy(env, app, saved.slice(`apps/${app.id}/`.length, -".jsonl".length));
  if (!earlier && (await wasAway(env, app.id, from))) {
    await env.BACKUPS.delete(saved); // It would stand in the list as the way to undo.
    throw new Error(GAVE_WAY);
  }
  if (!(await stillThere(env, app.id))) throw new Error("The app was deleted.");
  const now = await env.BACKUPS.get(saved);
  if (!now) throw new Error("The copy that was saved before the restore is gone.");
  const rules = restoreRules((await madeForChildren(env.DB, app.id)) === true, Date.parse(dayOfCopy(name)), (id) => playerHash(env, app.id, id));
  for await (const lines of batches(now.body)) lines.forEach(rules.see);
  known.forEach(rules.knows);

  // What happened since that copy, also between two tries: a deletion counts as an event, and a webhook or the module can be removed at any time.
  // The app says what is gone only while it has what `standing` brought. Right after it was emptied it has none, so the mark remembers them.
  const gone = new Set<string>(JSON.parse((earlier && (await (await env.BACKUPS.get(earlier))?.text())) || "[]"));
  const { lines: present } = await object.exportPart(LAST, true); // Ours, so it writes no use into the app.
  present.filter((line) => !canGo(line)).forEach(rules.see);
  if (!earlier || (await object.halfRestored())) {
    const there = new Set(present.filter(canGo).map(idOf));
    for (const id of rules.standing.filter(canGo).map(idOf)) if (!there.has(id)) gone.add(id);
  }
  const standing = rules.standing.filter((line) => !canGo(line) || !gone.has(idOf(line)));
  const check = async (lines: string[]) => {
    for (let at = 0; at < lines.length; at += ROWS) await object.checkPart(lines.slice(at, at + ROWS));
  };
  await check(standing);
  const usage = standing.filter((line) => line.startsWith('{"usage":'));

  // The usage and the deleted list go to D1 before the wipe, so that a run that stops half way loses neither. The higher number is the right one.
  // In slices: a value for D1 has 2 MB at most, and a day with 100 names of actions has up to 6 KB.
  const insert = env.DB.prepare(
    `INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage, rows_read, busy_ms)
     SELECT ?, value ->> '$.usage.day', value ->> '$.usage.events', value ->> '$.usage.requests', value ->> '$.usage.players', value ->> '$.usage.month_players', value ->> '$.usage.refused', value ->> '$.usage.rows_written', 0,
       ifnull(value ->> '$.usage.rows_read', 0), ifnull(value ->> '$.usage.busy_ms', 0)
     FROM json_each(?) WHERE true
     ON CONFLICT DO UPDATE SET events = max(events, excluded.events), requests = max(requests, excluded.requests), players = max(players, excluded.players), month_players = max(month_players, excluded.month_players),
       refused_json = iif(excluded.events >= events, excluded.refused_json, refused_json), rows_written = max(rows_written, excluded.rows_written),
       rows_read = max(rows_read, excluded.rows_read), busy_ms = max(busy_ms, excluded.busy_ms)`,
  );
  for (let at = 0; at < usage.length; at += 100) await insert.bind(app.id, `[${usage.slice(at, at + 100)}]`).run();
  for await (const lines of pieces(env, app, true, "deleted")) {
    if (!lines.length) continue;
    await env.DB.prepare(
      `INSERT INTO deleted_player (app, hash, at, received) SELECT ?, value ->> '$.deleted.hash', value ->> '$.deleted.at', value ->> '$.deleted.received' FROM json_each(?) WHERE true
       ON CONFLICT DO UPDATE SET at = max(at, excluded.at), received = max(received, excluded.received)`,
    )
      .bind(app.id, `[${lines}]`)
      .run();
  }

  const load = async (lines: string[]) => {
    for (let at = 0; at < lines.length; at += ROWS) await object.restorePart(lines.slice(at, at + ROWS), run);
  };
  /** `all`: also the guests whose merge runs again. They have to come in first. */
  const deleted = async (all: boolean) => {
    const { results } = await env.DB.prepare("SELECT hash, at, received FROM deleted_player WHERE app = ?").bind(app.id).all<{ hash: string; at: number; received: number }>();
    return results.filter(({ hash, at }) => !rules.comesBack(hash, at) || all).map((row) => JSON.stringify({ deleted: row }));
  };

  const used = async () => {
    const { results } = await env.DB.prepare(
      `SELECT json_object('usage', json_object('day', day, 'events', events, 'requests', requests, 'players', players, 'month_players', month_players, 'refused', json(refused_json), 'rows_written', rows_written, 'rows_read', rows_read, 'busy_ms', busy_ms)) AS line
       FROM usage_day WHERE app = ?`,
    )
      .bind(app.id)
      .all<{ line: string }>();
    return results.map(({ line }) => line);
  };

  // The copy was there when we began. While the storage is full the job of the night can have taken it since, and an app must not be emptied for a copy that is gone. From `restoring` on it takes none of this app.
  if (!(await env.BACKUPS.head(`apps/${app.id}/${name}.jsonl`))) {
    if (!earlier) await env.BACKUPS.delete(saved);
    if (closed || meta.changes) await open();
    throw new Error("This copy is gone. Nothing was changed. Choose another one.");
  }
  // From here a second try goes by the copy of now. The mark comes before the look at the app, so that a deletion takes it along.
  await env.BACKUPS.put(mark, JSON.stringify([...gone]));
  if (!(await stillThere(env, app.id))) throw new Error("The app was deleted.");
  // While this one saved its copy, another restore may have begun, and then the copy can be of half an app. Or the app went live again, and has events that the copy lacks.
  const isLive = () => env.DB.prepare("SELECT 1 FROM app WHERE id = ? AND status = 'live'").bind(app.id).first();
  const giveWay = async () => {
    await env.BACKUPS.delete(earlier ? [mark] : [mark, saved]);
    throw new Error(GAVE_WAY);
  };
  if ((await isLive()) || (!earlier && (await unfinished(env, app.id)).length > 1)) await giveWay();
  // What players wrote to the developer is in no copy, so it waits in the app itself until the restore is done, and what stands now comes back. 1,000 messages at most.
  // After a try that stopped, what that one left there counts: the messages themselves can be gone already.
  const written = await object.written();
  if (!written.length) for (const from of [FEEDBACK, WROTE]) for await (const lines of pieces(env, app, false, from)) written.push(...lines);
  await check([...written, ...rules.left()]);
  // Asked again right before: another restore that we went along with can have finished since.
  if (await isLive()) await giveWay();
  await endRecords(object);
  await object.wipe(false, { run, written });
  // Before the players, so that none of the deleted comes to exist, and before the app's own alarm can copy a lower usage over ours.
  // `hold` stops the timers until the sweep: a period or a warning that is due while we load would go by half of the data.
  // The usage of now also as it stands: D1 does not have what games without a server used and how often a game was opened, and a restore must not give them their share again.
  await load(['{"hold":true}', ...(await used()), ...standing, ...(await deleted(false))]);
  let players = 0;
  for await (const lines of await read()) players += (await object.restorePart(lines.flatMap(rules.load), run)).players;
  // All of the list, now that the guests are in: who came anew is never made older than their own deletion by a merge.
  await load(await deleted(true));
  await load(rules.left());
  // Who signed in after the copy, or joined two sign-ins, has in it what they did before. Before the lines of now, so that a purchase that both have is one.
  const joins = rules.joins();
  for (let at = 0; at < joins.length; at += JOINS) await object.restorePart(joins.slice(at, at + JOINS), run);
  await load(rules.left(true));
  // Friends and blocks of now, from the copy that was saved before the app was emptied. Read again and not kept in memory: there can be a million.
  const before = await env.BACKUPS.get(saved);
  if (!before) throw new Error("The copy that was saved before the restore is gone.");
  for await (const lines of batches(before.body)) await load(lines.flatMap(rules.again));
  await load(written); // After everybody who comes back: the messages of a player who does not go.
  for (let at = 0; await object.namesBack(run, at); at++);
  await load([...(await deleted(true)), '{"sweep":true}']); // Read again: a deletion may have arrived while we worked.

  if (!(await stillThere(env, app.id))) {
    await object.wipe(true);
    throw new Error("The app was deleted.");
  }
  if ((await object.restoredAt()) !== undefined) throw new Error("Another restore of this app began, and goes on. This one stopped.");
  // Before the app is live, and every one: a mark that stayed would make a later restore go by an old copy.
  await clearMarks(env, app.id);
  await open();
  return { players };
}

const GO_ON = 6 * 3_600_000; // Then the owner has to press again: a copy that breaks each time must not be written for days.
const AT_WORK = 10 * 60_000; // A run that loaded something so lately is still there.
/** Goes on with the restores that stopped half way, because the browser went away or the time was over. The audit says which copy the owner asked for. And brings back every app that was left at an earlier minute, however long ago. */
export async function finishRestores(env: Env, now: number): Promise<string> {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.jurisdiction, a.status, a.rewound_json ->> '$.at' AS alive, o.detail, max(o.time) AS asked FROM ops_audit o JOIN app a ON a.id = o.target
     WHERE o.what = 'app.restore' AND o.time > ? AND a.status IN ('restoring', 'suspended') GROUP BY a.id`,
  )
    .bind(now - GO_ON)
    .all<Target & { status: string; alive: number | null; detail: string; asked: number }>();
  const failed: unknown[] = [];
  let done = 0;
  for (const { status, alive, detail, asked, ...app } of results) {
    try {
      if (Math.max(asked, alive ?? 0, (await appObject(env, app).restoredAt()) ?? 0) > now - AT_WORK) continue;
      // A suspended app keeps that status, so only what the restore left says that it is not done.
      if (status === "suspended" && !(await halfRestored(env, app))) continue;
      await restoreApp(env, app, detail.slice(RESTORE_OF.length));
      done++;
    } catch (error) {
      failed.push(error);
    }
  }
  const { results: left } = await env.DB.prepare("SELECT id, jurisdiction FROM app WHERE rewound_json ->> '$.at' <= ? AND status <> 'deleting'").bind(now - AT_WORK).all<Target>();
  for (const app of left) await comeBack(env, app).then(() => done++, (error: unknown) => failed.push(error));
  if (failed.length) throw failed[0];
  return `${done} finished`;
}

/** Removes every copy of an app that was deleted, and the mark of one that did not end. */
export async function forgetBackups(env: Env, app: string): Promise<void> {
  await drop(env, [TRIED + app, ...(await listed(env, `apps/${app}/`)).map(({ key }) => key)]);
}
