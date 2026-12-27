import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { appObject } from "../worker/app-object";

/**
 * A stand-in for Cloudflare's history of one app, which does not run locally: full dumps of its tables at named moments. The start after `onNextSessionRestoreBookmark` puts one back.
 * One app at a time. `ctx.abort` and the start itself are the real ones.
 */

type Row = Record<string, SqlStorageValue>;
type Dump = { time: number; made: string[]; rows: [string, Row[]][]; kv: [string, unknown][] };
type Target = Parameters<typeof appObject>[1];
const OWNER = "test:history-of";

const tables = (storage: DurableObjectStorage) =>
  storage.sql.exec<{ name: string; type: string; sql: string }>("SELECT name, type, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY type = 'table' DESC").toArray();

function dumpOf(storage: DurableObjectStorage, time: number): Dump {
  const all = tables(storage);
  return {
    time,
    made: all.map(({ sql }) => sql),
    rows: all.filter(({ type }) => type === "table").map(({ name }) => {
      const columns = storage.sql.exec<{ name: string }>(`PRAGMA table_info("${name}")`).toArray().map((column) => `"${column.name}"`); // Without the generated ones.
      return [name, storage.sql.exec<Row>(`SELECT ${columns} FROM "${name}"`).toArray()];
    }),
    kv: structuredClone([...storage.kv.list()]),
  };
}

function putBack(storage: DurableObjectStorage, { made, rows, kv }: Dump) {
  storage.sql.exec("PRAGMA defer_foreign_keys = ON");
  for (const { name, type } of tables(storage)) if (type === "table") storage.sql.exec(`DROP TABLE "${name}"`);
  for (const sql of made) storage.sql.exec(sql);
  for (const [name, all] of rows) for (const row of all) storage.sql.exec(`INSERT INTO "${name}" (${Object.keys(row).map((column) => `"${column}"`)}) VALUES (${Object.keys(row).map(() => "?")})`, ...Object.values(row));
  for (const [key] of [...storage.kv.list()]) storage.kv.delete(key);
  for (const [key, value] of kv) storage.kv.put(key, value);
}

/** `alarm`: what becomes of the alarm at such a start. Cloudflare does not say. */
export async function history(app: Target, alarm: "stays" | "goes" = "stays") {
  const moments = new Map<string, Dump | null>(); // Null: the moment before a start that is still to come.
  const starts: string[] = []; // The bookmarks that a start went to.
  let next: { to: string; undo: string } | null = null;
  const add = (dump: Dump | null) => {
    const name = `mark-${String(moments.size).padStart(4, "0")}`;
    moments.set(name, dump);
    return name;
  };
  const proto = await runInDurableObject(appObject(env, app), (_, { storage }) => Object.getPrototypeOf(storage) as DurableObjectStorage);
  const names = ["getCurrentBookmark", "getBookmarkForTime", "onNextSessionRestoreBookmark", "transactionSync"] as const;
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
  const real = proto.transactionSync;
  const put = (name: string, value: unknown) => Object.defineProperty(proto, name, { value, configurable: true, writable: true });
  const seen = new WeakSet<object>(); // The storage of each start.
  await runInDurableObject(appObject(env, app), (_, { storage }) => {
    seen.add(storage);
    storage.kv.put(OWNER, app.id); // In every moment from here on.
  });

  put("getCurrentBookmark", async function (this: DurableObjectStorage) {
    return add(dumpOf(this, Date.now()));
  });
  put("getBookmarkForTime", async (time: number) => {
    const found = [...moments].filter(([, dump]) => dump && dump.time <= time).sort(([, a], [, b]) => b!.time - a!.time)[0];
    if (!found) throw new Error("There is no such moment.");
    return found[0];
  });
  put("onNextSessionRestoreBookmark", async (to: string) => {
    if (!moments.get(to)) throw new Error("This is no bookmark.");
    next = { to, undo: add(null) };
    return next.undo;
  });
  // The first thing that a start does is this one, in `migrate`.
  put("transactionSync", function (this: DurableObjectStorage, run: () => unknown) {
    // An app of an earlier test starts by itself when its timer runs, a minute later. It must not go to a moment of this one. An app that was emptied has no owner and no tables.
    if (next && !seen.has(this) && (this.kv.get(OWNER) === app.id || !tables(this).length)) {
      const { to, undo } = next;
      next = null;
      moments.set(undo, dumpOf(this, Date.now()));
      real.call(this, () => putBack(this, moments.get(to)!));
      if (alarm === "goes") void this.deleteAlarm();
      starts.push(to);
    }
    seen.add(this);
    return real.call(this, run);
  });

  return {
    starts,
    /** The app as it is now becomes its state at that moment. */
    remember: (time: number) => runInDurableObject(appObject(env, app), (_, { storage }) => add(dumpOf(storage, time))),
    end: () => {
      for (const [name, was] of before) if (was) Object.defineProperty(proto, name, was);
        else delete (proto as unknown as Record<string, unknown>)[name];
    },
  };
}
