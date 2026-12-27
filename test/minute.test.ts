import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { listBoards } from "../worker/app-object/board";
import { STEPS } from "../worker/app-object/schema";
import { DAY, MINUTE, minuteName, minuteOf } from "../worker/app-object/day";
import type { App } from "../worker/apps";
import { RESTORE_OF, backUp, backupsOf, checkMinute, comeBack, copyName, finishRestores, restoreApp } from "../worker/backup";
import { deleteApp } from "../worker/deletion";
import { cleanUnused } from "../worker/pictures";

import { REASONS } from "../worker/reasons";
import { Store } from "../worker/app-object/store";
import { board as boardInput, setup } from "../worker/schemas";
import { history } from "./history";
import { room } from "./room";
import { turns } from "./wait";

/* A restore to a chosen minute. Cloudflare's history does not run locally, so test/history.ts stands in for it: what is not shown here is that the real one does the same. */

const LOTS = room(1e9);
const race = (key: string, more = {}) => boardInput.parse({ title: key, key, mode: "best", ...more });
let story: Awaited<ReturnType<typeof history>> | undefined;
let made = 0;

afterEach(() => {
  vi.restoreAllMocks();
  story?.end();
  story = undefined;
});

const one = (app: App, player: string, key = `${player}:1`, score = 5) => appObject(env, app).record({ player, key, at: Date.now(), scores: [{ board: "race", score }] }, LOTS);
const rows = <Row = Record<string, unknown>>(app: App, query: string) => runInDurableObject(appObject(env, app), (object) => object.store.all(query) as Row[]);
const names = async (app: App) => (await rows<{ external_id: string }>(app, "SELECT external_id FROM player ORDER BY external_id")).map((row) => row.external_id);
const row = (app: App) => env.DB.prepare("SELECT status, rewound_json FROM app WHERE id = ?").bind(app.id).first<{ status: string; rewound_json: string | null }>();
const dates = async (app: App) => (await backupsOf(env, app.id)).map(({ date }) => date);
const ask = (app: App, name: string) => env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('app.restore', ?, ?, ?)").bind(app.id, RESTORE_OF + name, Date.now() - 11 * MINUTE).run();
/** As if the run died so long ago that the hourly job takes over. */
const quiet = (app: App) => env.DB.prepare("UPDATE app SET rewound_json = json_set(rewound_json, '$.at', ?) WHERE id = ?").bind(Date.now() - 11 * MINUTE, app.id).run();

/** An app with ann and bob, a minute that remembers them, and cid and a second board since. */
async function played(alarm: "stays" | "goes" = "stays", first?: (app: App) => Promise<unknown>) {
  const id = `minute-${++made}`;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES (?1, ?1, 0)").bind(id),
    env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?1, ?1, ?1, 'eu', 0)").bind(id),
  ]);
  const app: App = { id, workspace: id, name: id, jurisdiction: "eu", status: "live", room: LOTS, created: 0, test_of: null };
  await appObject(env, app).saveBoards([race("race", { public: true })], false, LOTS);
  await one(app, "ann");
  await one(app, "bob");
  await first?.(app);
  story = await history(app, alarm);
  const time = Math.floor(Date.now() / MINUTE) * MINUTE - 30 * MINUTE;
  await story.remember(time);
  await appObject(env, app).saveBoards([race("later")], false, LOTS);
  await one(app, "cid");
  return { app, name: minuteName(time), time };
}

/** The app of now: open, whole, and it takes scores. */
async function isNow(app: App, players = ["ann", "bob", "cid"], status = "live") {
  expect(await row(app)).toEqual({ status, rewound_json: null });
  expect(await names(app)).toEqual(players);
  const state = await runInDurableObject(appObject(env, app), async (object, { storage }) => ({ past: storage.kv.get("past"), left: storage.kv.get("left"), away: object.store.away(), alarm: await storage.getAlarm() }));
  expect(state).toMatchObject({ past: undefined, away: false });
  expect((state.left as { run?: string } | undefined)?.run).toBeUndefined();
  expect(state.alarm).not.toBeNull();
  await one(app, "new", `new:${Math.random()}`);
  expect(await names(app)).toEqual([...players, "new"].sort());
}

/** No row, no copy, and no table in its object, which then goes for good. Nor does its next start bring anything back. */
async function isGone(app: App) {
  expect(await row(app)).toBeNull();
  expect((await env.BACKUPS.list({ prefix: `apps/${app.id}/` })).objects).toEqual([]);
  const left = await runInDurableObject(appObject(env, app), (_, { storage }) => ({
    tables: storage.sql.exec("SELECT name FROM sqlite_master WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").toArray(),
    kv: [...storage.kv.list()],
  }));
  expect(left).toEqual({ tables: [], kv: [] });
  await evictDurableObject(appObject(env, app));
  expect(await names(app)).toEqual([]);
}

describe("the name of a minute", () => {
  it("is one minute in UTC, and nothing else", () => {
    const time = Date.UTC(2026, 11, 26, 10, 32);
    expect(minuteName(time + 59_999)).toBe("at-2026-12-26T10-32Z");
    expect(minuteOf("at-2026-12-26T10-32Z")).toBe(time);
    for (const wrong of ["at-2026-02-30T10-32Z", "at-2026-12-26T24-00Z", "at-2026-12-26T10:32Z", "at-2026-12-26T10-32", "x-at-2026-12-26T10-32Z", "at-2026-12-26T10-32Z/../x", "2026-12-26", ""]) {
      expect(minuteOf(wrong), wrong).toBeNaN();
      if (wrong !== "2026-12-26") expect(copyName.safeParse(wrong).success, wrong).toBe(false);
    }
    expect(copyName.safeParse("at-2026-12-26T10-32Z").success).toBe(true);
  });
});

describe("a restore to a chosen minute", () => {
  it.each(["stays", "goes"] as const)("brings the app back to it, and keeps a copy of now and one of the minute, when the alarm %s", async (alarm) => {
    const { app, name } = await played(alarm);
    expect(await restoreApp(env, app, name)).toEqual({ players: 2 });
    expect(story!.starts).toHaveLength(2); // There and back.
    const [minute, before] = await dates(app);
    expect(minute).toBe(name);
    expect(before).toMatch(/^before-restore-/);
    await isNow(app, ["ann", "bob"]);
    // And the way back from a wrong one.
    expect((await restoreApp(env, app, before!)).players).toBe(3);
    await isNow(app);
    // The copy is there, so this one goes nowhere.
    expect((await restoreApp(env, app, name)).players).toBe(2);
    expect(story!.starts).toHaveLength(2);
  });

  it("keeps the names of now, and who became one since then", async () => {
    const { app, name } = await played("stays", async (app) => {
      const object = appObject(env, app);
      await object.saveSetup(setup.parse({ names: true }), LOTS);
      await one(app, "bob", "bob:2", 9);
    });
    const object = appObject(env, app);
    await object.look("bob", undefined, Date.now(), LOTS, "Quillon");
    await object.merge("ann", { guest: "bob", any: true, add: true }, "bob to ann", LOTS);
    expect(await restoreApp(env, app, name)).toEqual({ players: 2 });
    expect(await rows(app, "SELECT external_id, name, score FROM entry JOIN player ON player = number")).toEqual([{ external_id: "ann", name: "Quillon", score: 9 }]);
  });

  it("keeps what was closed since: a deleted player, a no and a closed board", async () => {
    const { app, name } = await played();
    await appObject(env, app).erase("bob", Date.now(), LOTS);
    await appObject(env, app).hide("ann", "public", LOTS);
    await appObject(env, app).saveBoards([race("race", { public: false })], false, LOTS);
    const hidden = await rows(app, "SELECT * FROM player WHERE external_id = 'ann'");
    await restoreApp(env, app, name);
    expect(await names(app)).toEqual(["ann"]);
    expect((await rows<Record<string, unknown>>(app, "SELECT * FROM player WHERE external_id = 'ann'"))[0]!.hidden).toEqual(hidden[0]!.hidden);
    expect((await runInDurableObject(appObject(env, app), ({ store }) => listBoards(store))).map((board) => [board.key, !!board.public])).toEqual([["race", false]]);
  });

  it("brings back a board for the last 24 hours with what counts now, and its timer", async () => {
    const hot = (app: App, player: string, score: number, ago = 0) => appObject(env, app).record({ player, key: `hot:${player}:${score}`, at: Date.now() - ago * 60 * MINUTE, scores: [{ board: "hot", score }] }, LOTS);
    const { app, name } = await played("stays", async (app) => {
      await appObject(env, app).saveBoards([race("hot", { period: "last_24_hours" })], false, LOTS);
      await hot(app, "ann", 70, 3);
      await hot(app, "ann", 40);
    });
    const look = async () => [await rows(app, "SELECT score FROM recent ORDER BY slot, player"), await rows(app, "SELECT score FROM entry WHERE board = (SELECT id FROM board WHERE key = 'hot') ORDER BY score"), await rows(app, "SELECT due FROM timer WHERE kind = 'window'")];
    const then = await look();
    expect(then.slice(0, 2)).toEqual([[{ score: 70 }, { score: 40 }], [{ score: 70 }]]);
    await hot(app, "ann", 90);
    await hot(app, "bob", 10, 5);
    await restoreApp(env, app, name);
    expect(await look()).toEqual(then);
  });

  it("keeps a suspended app suspended, also one that is suspended on the way", async () => {
    const { app, name } = await played();
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    await restoreApp(env, app, name);
    expect(await row(app)).toEqual({ status: "suspended", rewound_json: null });
    story!.end();

    const second = await played();
    const arrive = AppObject.prototype.arrive;
    vi.spyOn(AppObject.prototype, "arrive").mockImplementationOnce(async function (this: AppObject, ...given) {
      await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(second.app.id).run();
      return arrive.apply(this, given);
    });
    await restoreApp(env, second.app, second.name);
    expect(await row(second.app)).toEqual({ status: "suspended", rewound_json: null });
    expect(await names(second.app)).toEqual(["ann", "bob"]);
  });

  it("migrates an app of an older version, and still comes back to now", async () => {
    const { app, name } = await played();
    STEPS.push("CREATE TABLE of_later (one INTEGER) STRICT");
    try {
      await evictDurableObject(appObject(env, app));
      expect(await rows(app, "SELECT * FROM of_later")).toEqual([]);
      expect((await restoreApp(env, app, name)).players).toBe(2);
      expect(await rows(app, "SELECT * FROM of_later")).toEqual([]);
    } finally {
      STEPS.pop();
    }
  });

  it("goes nowhere for a minute that is no good", async () => {
    const { app, time } = await played();
    const now = Date.now();
    for (const no of [now + 5 * MINUTE, now, now - 31 * DAY]) expect(await checkMinute(env, app, minuteName(no)), String(no - now)).toBe("bad_minute");
    expect(await checkMinute(env, app, minuteName(time))).toBeNull();
    expect(await checkMinute(env, app, minuteName(time - 5 * MINUTE))).toBe("no_history");
    await env.DB.prepare("UPDATE app SET created = ? WHERE id = ?").bind(time + 1, app.id).run();
    expect(await checkMinute(env, app, minuteName(time))).toBe("bad_minute");
    await expect(restoreApp(env, app, minuteName(time))).rejects.toThrow(REASONS.bad_minute);
    expect(story!.starts).toEqual([]);
    await isNow(app);
  });

  it("does not take a minute in which the app was at an earlier one", async () => {
    const { app, name, time } = await played();
    const add = (from: number, to: number) =>
      env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('app.minute', ?, ?, ?)").bind(app.id, `${new Date(from).toISOString()} to ${new Date(to).toISOString()}`, to).run();
    await add(time - 20 * MINUTE, time - 10 * MINUTE);
    await add(time + 10 * MINUTE, time + 20 * MINUTE);
    expect(await checkMinute(env, app, name)).toBeNull();
    await add(time - MINUTE, time + MINUTE);
    expect(await checkMinute(env, app, name)).toBe("bad_minute");
  });

  it("comes back from a minute in which a restore was half done, and says so", async () => {
    const { app, time } = await played();
    await runInDurableObject(appObject(env, app), (_, { storage }) => storage.kv.put("restore", { run: "old", at: 1 }));
    await story!.remember(time + 5 * MINUTE);
    await runInDurableObject(appObject(env, app), (_, { storage }) => void storage.kv.delete("restore"));
    await expect(restoreApp(env, app, minuteName(time + 5 * MINUTE))).rejects.toThrow(REASONS.bad_minute);
    expect(story!.starts).toHaveLength(2);
    expect(await dates(app)).toEqual([]);
    await isNow(app);
  });
});

describe("a restore to a minute that stops", () => {
  const STEPS_OF_IT = ["leaveNow", "rewind", "restart", "arrive", "exportPart"] as const;
  const breaks = (method: (typeof STEPS_OF_IT)[number], when: "before" | "after") => {
    const real = AppObject.prototype[method] as (...given: never[]) => unknown;
    const spy = vi.spyOn(AppObject.prototype, method as "arrive");
    // Only once for `restart`: the way back needs it too.
    return spy[method === "restart" ? "mockImplementationOnce" : "mockImplementation"](async function (this: AppObject, ...given: unknown[]) {
      if (when === "after") await (real as (...given: unknown[]) => unknown).apply(this, given);
      throw new Error("It broke.");
    });
  };
  /** Stops the run right after that call has done its work, until `go`. What the test does in between runs outside of the object, which can end. */
  const stopAt = (method: "leaveNow" | "rewind" | "arrive") => {
    const at = { reached: false, go: false };
    const real = AppObject.prototype[method] as (...given: unknown[]) => Promise<unknown>;
    vi.spyOn(AppObject.prototype, method as "arrive").mockImplementationOnce((async function (this: AppObject, ...given: unknown[]) {
      const said = await real.apply(this, given);
      at.reached = true;
      while (!at.go) await scheduler.wait(20);
      return said;
    }) as never);
    return at;
  };

  it.each(STEPS_OF_IT.flatMap((method) => (["before", "after"] as const).map((when) => [when, method] as const)))("comes back by itself: %s %s", async (when, method) => {
    // A `restart` that says it broke did what it should, or the app never left. Both are fine for the next step.
    const { app, name } = await played();
    const broken = breaks(method, when);
    if (method === "restart" && when === "after") await restoreApp(env, app, name);
    else await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.mockRestore();
    await isNow(app, method === "restart" && when === "after" ? ["ann", "bob"] : undefined);
    if (method !== "restart") expect(await dates(app)).toEqual([]);
  });

  it.each(STEPS_OF_IT)("is closed until the hourly job ends it, when the run dies at %s", async (method) => {
    const { app, name } = await played();
    await ask(app, name);
    const broken = [breaks(method, "after"), ...(["home", "turnBack"] as const).map((one) => vi.spyOn(AppObject.prototype, one).mockRejectedValue(new Error("It died.")))];
    if (method === "restart") broken.push(breaks("arrive", "before"));
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.forEach((one) => one.mockRestore());
    expect(await row(app)).toEqual({ status: "restoring", rewound_json: expect.any(String) });
    // A run that gave a sign of life so lately is left alone.
    expect(await finishRestores(env, Date.now())).toBe("0 finished");
    await quiet(app);
    expect(await finishRestores(env, Date.now())).toBe("1 finished");
    await isNow(app, ["ann", "bob"]);
  });

  it("brings the app back also when nobody asks for the restore any more, and when it was suspended since", async () => {
    const { app, name } = await played();
    const broken = [breaks("arrive", "after"), vi.spyOn(AppObject.prototype, "turnBack").mockRejectedValue(new Error("It died."))];
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.forEach((one) => one.mockRestore());
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    await quiet(app);
    expect(await names(app)).toEqual(["ann", "bob"]);
    expect(await finishRestores(env, Date.now())).toBe("1 finished");
    expect(await row(app)).toEqual({ status: "suspended", rewound_json: null });
    expect(await names(app)).toEqual(["ann", "bob", "cid"]);
  });

  it("leaves an app closed that was half loaded before", async () => {
    const { app, name } = await played();
    await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ?").bind(app.id).run();
    breaks("arrive", "before");
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    expect(await row(app)).toEqual({ status: "restoring", rewound_json: null });
  });

  it("does nothing for a run that comes late", async () => {
    const { app, name } = await played();
    const since = Date.now();
    await restoreApp(env, app, name);
    // The restore emptied the app since, and it is still the one of now.
    await appObject(env, app).turnBack(since, "mark-0000");
    expect(await appObject(env, app).home(since)).toBe(true);
    const said = (work: Promise<unknown>) => work.then(() => "it did", (error: Error) => error.message);
    expect(await said(appObject(env, app).rewind("another", "mark-0000"))).toContain("Another restore");
    expect(story!.starts).toHaveLength(2);
    await isNow(app, ["ann", "bob"]);
    await appObject(env, app).wipe(true);
    expect(await said(appObject(env, app).turnBack(Date.now() + DAY, "mark-0000"))).toContain("deleted");
  });

  it("deletes an app that would leave at its next start and cannot be stopped", async () => {
    const { app, name } = await played();
    const dead = [breaks("rewind", "after"), vi.spyOn(AppObject.prototype, "home").mockRejectedValue(new Error("It died.")), vi.spyOn(AppObject.prototype, "turnBack").mockRejectedValue(new Error("It died."))];
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    expect(await deleteApp(env, app)).toBe(true);
    dead.forEach((one) => one.mockRestore());
    await isGone(app);
  });

  it("loses nothing that came in while it was about to leave, and an object that never left stays", async () => {
    const { app, name } = await played();
    // The run dies with the object armed: its next start, whenever that is, would go to the minute.
    const broken = [breaks("rewind", "after"), vi.spyOn(AppObject.prototype, "home").mockRejectedValue(new Error("It died.")), vi.spyOn(AppObject.prototype, "turnBack").mockRejectedValue(new Error("It died."))];
    const leave = AppObject.prototype.leaveNow;
    vi.spyOn(AppObject.prototype, "leaveNow").mockImplementationOnce(async function (this: AppObject, ...given) {
      const back = await leave.apply(this, given);
      await this.record({ player: "dan", key: "dan:1", at: Date.now(), scores: [{ board: "race", score: 1 }] }, LOTS);
      return back;
    });
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.forEach((one) => one.mockRestore());
    await comeBack(env, app);
    await isNow(app, ["ann", "bob", "cid", "dan"]);
  });

  it.each(["leaveNow", "rewind", "arrive"] as const)("lets a second press take over, and the first one ends: at %s", async (method) => {
    const { app, name } = await played();
    const at = stopAt(method);
    const first = restoreApp(env, app, name).then(() => "done", () => "gave way");
    await vi.waitFor(() => expect(at.reached).toBe(true));
    const second = restoreApp(env, app, name);
    setTimeout(() => (at.go = true), 300);
    expect(await second).toEqual({ players: 2 });
    expect(await first).toBe("gave way");
    await isNow(app, ["ann", "bob"]);
  });

  it.each(["leaveNow", "rewind", "arrive"] as const)("leaves nothing of an app that is deleted on the way: at %s", async (method) => {
    const { app, name } = await played();
    const at = stopAt(method);
    const first = restoreApp(env, app, name).then(() => "done", () => "gave way");
    await vi.waitFor(() => expect(at.reached).toBe(true));
    expect(await deleteApp(env, app)).toBe(true);
    at.go = true;
    expect(await first).toBe("gave way");
    await isGone(app);
    // A call of that run can come later still, and starts an empty object. The run cleans up after itself.
    await appObject(env, app).arrive("late", Date.now());
    await comeBack(env, app, "late");
    await isGone(app);
  });
});

describe("two moments that must not mix", () => {
  /** A trip that comes back without a copy. It runs inside of something else, so its spies are its own. */
  async function trip(app: App, name: string) {
    const broken = vi.spyOn(AppObject.prototype, "arrive").mockRejectedValue(new Error("It broke."));
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.mockRestore();
  }
  /** Runs it right before the first file with this in its name is there. */
  const before = (part: string, run: () => Promise<unknown>) => {
    const put = env.BACKUPS.put.bind(env.BACKUPS);
    let ran = false;
    return vi.spyOn(env.BACKUPS, "put").mockImplementation((async (key: string, value: string) => {
      if (key.includes(part) && !ran) {
        ran = true;
        await run();
      }
      return put(key, value);
    }) as typeof env.BACKUPS.put);
  };

  it("the nightly job throws a copy away when a whole trip was over before it was saved", async () => {
    const { app, name } = await played();
    const today = new Date().toISOString().slice(0, 10);
    const put = before(`${app.id}/${today}`, () => trip(app, name));
    await backUp(env, Date.now());
    expect(await row(app)).toEqual({ status: "live", rewound_json: null });
    expect(await dates(app)).toEqual([]);
    put.mockRestore();
    await backUp(env, Date.now());
    expect(await dates(app)).toEqual([today]);
  });

  it("a restore keeps no copy of before, and empties nothing, when a trip began and ended meanwhile", async () => {
    const { app, name } = await played();
    await backUp(env, Date.now());
    const [today] = await dates(app);
    before("before-restore-", () => trip(app, name));
    const wiped = vi.spyOn(AppObject.prototype, "wipe");
    await expect(restoreApp(env, app, today!)).rejects.toThrow("Nothing was changed");
    expect(wiped).not.toHaveBeenCalled();
    expect(await dates(app)).toEqual([today]);
    expect(await names(app)).toEqual(["ann", "bob", "cid"]);
  });

  it("an older way back that comes late never gives a copy under the name of the minute", async () => {
    const { app: other } = await played();
    story!.end();
    const { app, name } = await played();
    const back = vi.spyOn(AppObject.prototype, "turnBack");
    await trip(app, name);
    const [since, to] = back.mock.calls[0]!;
    const arrive = AppObject.prototype.arrive;
    const late = vi.spyOn(AppObject.prototype, "arrive").mockImplementation(async function (this: AppObject, ...asked) {
      const there = await arrive.apply(this, asked);
      if (there !== "here") return there; // The first call can still meet the object that is about to end, and that one has not left.
      late.mockRestore();
      await appObject(env, app).turnBack(since, to); // It ends the object, and this call with it.
      return "here";
    });
    // Beside it another app starts again and again, as the apps of earlier tests do when their timers run.
    let going = true;
    const others = (async () => {
      for (; going; await turns(5)) await evictDurableObject(appObject(env, other)).then(() => appObject(env, other).usage(1));
    })();
    await expect(restoreApp(env, app, name)).rejects.toThrow("did not take the app to that minute");
    going = false;
    await others;
    expect(await dates(app)).toEqual([]);
    await isNow(app);
  });

  it("does not go live when it left again right before the end", async () => {
    const { app, name } = await played();
    const drop = env.BACKUPS.delete.bind(env.BACKUPS);
    vi.spyOn(env.BACKUPS, "delete").mockImplementation(async (keys) => {
      if (String(keys).includes(".unfinished")) await env.DB.prepare("UPDATE app SET rewound_json = '{}' WHERE id = ?").bind(app.id).run();
      return drop(keys);
    });
    await restoreApp(env, app, name);
    expect(await row(app)).toEqual({ status: "restoring", rewound_json: "{}" });
  });
});

describe("a trip that worked, and a restore that did not begin", () => {
  it("goes on by itself: the app stays closed until it is done", async () => {
    const { app, name } = await played();
    await ask(app, name);
    const at = { reached: false, go: false };
    vi.spyOn(AppObject.prototype, "checkPart").mockImplementationOnce((async () => {
      at.reached = true;
      while (!at.go) await scheduler.wait(20);
      throw new Error("It died.");
    }) as never);
    const first = restoreApp(env, app, name).then(() => "done", () => "gave way");
    await vi.waitFor(() => expect(at.reached).toBe(true));
    expect(await row(app)).toEqual({ status: "restoring", rewound_json: null });
    expect(await names(app)).toEqual(["ann", "bob", "cid"]);
    expect(await finishRestores(env, Date.now())).toBe("1 finished");
    at.go = true;
    expect(await first).toBe("gave way");
    await isNow(app, ["ann", "bob"]);
  });

  it("opens again when its copy is no good", async () => {
    const { app, name } = await played();
    vi.spyOn(AppObject.prototype, "checkPart").mockImplementationOnce(() => {
      throw new Error("This line is no good.");
    });
    await expect(restoreApp(env, app, name)).rejects.toThrow("no good");
    await isNow(app);
  });

  it("goes by no mark of an older restore", async () => {
    const { app, name } = await played();
    await env.BACKUPS.put(`apps/${app.id}/before-restore-2026-01-01T00-00-00-000Z.unfinished`, "[]");
    expect(await restoreApp(env, app, name)).toEqual({ players: 2 });
    await isNow(app, ["ann", "bob"]);
  });

  it("can ask again for the last whole minute before it left", async () => {
    const { app } = await played();
    const name = minuteName(Date.now() - MINUTE);
    await ask(app, name);
    const broken = ["arrive", "home", "turnBack"].map((one) => vi.spyOn(AppObject.prototype, one as "home").mockRejectedValue(new Error("It died.")));
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.forEach((one) => one.mockRestore());
    await quiet(app);
    await comeBack(env, app); // As when the job, or the run itself, brought it back first.
    expect(await checkMinute(env, app, name)).toBeNull();
    expect(await restoreApp(env, app, name)).toEqual({ players: 2 });
  });
});

describe("an object that started at the earlier minute, before anybody told it", () => {
  /** The run died right after the start, so only D1 knows. */
  async function lost() {
    const { app, name } = await played();
    const broken = ["arrive", "home", "turnBack"].map((one) => vi.spyOn(AppObject.prototype, one as "home").mockRejectedValue(new Error("It died.")));
    await expect(restoreApp(env, app, name)).rejects.toThrow();
    broken.forEach((one) => one.mockRestore());
    expect(await names(app)).toEqual(["ann", "bob"]);
    expect(await runInDurableObject(appObject(env, app), (_, { storage }) => storage.kv.get("past"))).toBeUndefined();
    return { app, name };
  }
  /** D1 does not say where the app is. */
  const silent = () => {
    const prepare = env.DB.prepare.bind(env.DB);
    return vi.spyOn(env.DB, "prepare").mockImplementation((query) => (query.includes("rewound_json") ? ({ bind: () => ({ first: async () => Promise.reject(new Error("D1 is away.")) }) } as unknown as D1PreparedStatement) : prepare(query)));
  };
  const said = (work: Promise<unknown>) => work.then(() => "it did", (error: Error) => error.message);
  const calls = (app: App) => [
    () => one(app, "eve"),
    () => appObject(env, app).erase("bob", Date.now(), LOTS),
    () => appObject(env, app).saveBoards([race("lost")], false, LOTS),
    () => appObject(env, app).wipe(),
    () => appObject(env, app).exportPart(null, true),
  ];

  it("takes nothing and gives no copy, also when D1 does not answer", async () => {
    const { app } = await lost();
    for (const call of calls(app)) expect(await said(call())).toContain("being restored");
    const away = silent();
    for (const call of calls(app)) expect(await said(call())).toContain("D1 is away");
    away.mockRestore();
    expect(await names(app)).toEqual(["ann", "bob"]);
    await comeBack(env, app);
    await isNow(app);
  });

  it("tells D1 no older counts", async () => {
    const { app } = await lost();
    await env.DB.prepare("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, ?, 999, 999, 0, 0, '{}', 999, 0) ON CONFLICT DO UPDATE SET events = 999, requests = 999, rows_written = 999").bind(app.id, new Date().toISOString().slice(0, 10)).run();
    vi.spyOn(Store, "lucky").mockReturnValue(true); // Each read is written down, and 1,000 of them are a step.
    for (let i = 0; i < 45; i++) await appObject(env, app).boards();
    await appObject(env, app).tellAll();
    await turns(200);
    expect(await env.DB.prepare("SELECT events FROM usage_day WHERE app = ?").bind(app.id).first("events")).toBe(999);
  });

  it.each([["and D1 says so", 8, 11], ["and D1 says nothing", 0, 2]] as const)("runs no timer and sends nothing, %s", async (what, least, most) => {
    const { app } = await lost();
    const before = await rows(app, "SELECT * FROM meta");
    await runInDurableObject(appObject(env, app), (_, { storage }) => storage.setAlarm(Date.now() + DAY));
    const away = what.endsWith("nothing") ? silent() : null;
    expect(await runDurableObjectAlarm(appObject(env, app))).toBe(true);
    away?.mockRestore();
    expect(await rows(app, "SELECT * FROM meta")).toEqual(before);
    const next = (await runInDurableObject(appObject(env, app), (_, { storage }) => storage.getAlarm()))! - Date.now();
    expect(next).toBeGreaterThan(least * MINUTE);
    expect(next).toBeLessThan(most * MINUTE);
  });

  it("is asked for once, and an app of now that knows it goes on while D1 is silent", async () => {
    const { app } = await played();
    await evictDurableObject(appObject(env, app));
    const asks = vi.spyOn(env.DB, "prepare");
    const asked = () => asks.mock.calls.filter(([query]) => query.includes("'$.since' AS since")).length; // Not the question of the alarm, which can go off meanwhile.
    await one(app, "dan");
    await one(app, "eve");
    expect(asked()).toBe(1);
    asks.mockRestore();
    await runInDurableObject(appObject(env, app), (_, { storage }) => storage.setAlarm(Date.now() + DAY));
    const away = silent();
    await runDurableObjectAlarm(appObject(env, app));
    away.mockRestore();
    expect((await rows<{ cleaned: number | null }>(app, "SELECT cleaned FROM meta"))[0]!.cleaned).not.toBeNull();
  });
});

describe("while the app stands at an earlier minute", () => {
  async function away(alarm?: "goes") {
    const { app, name } = await played(alarm);
    const broken = [vi.spyOn(AppObject.prototype, "exportPart").mockRejectedValue(new Error("It died.")), vi.spyOn(AppObject.prototype, "turnBack").mockRejectedValue(new Error("It died."))];
    const why = await restoreApp(env, app, name).then(() => "worked", (e: Error) => String(e?.message ?? e));
    broken.forEach((one) => one.mockRestore());
    expect([why, story!.starts.length, await names(app)]).toEqual(["It died.", 1, ["ann", "bob"]]);
    return { app, name };
  }

  it("takes no score, no deletion and no setup, and tells D1 nothing", async () => {
    const { app } = await away();
    const refused = [
      () => one(app, "eve"),
      () => appObject(env, app).erase("ann", Date.now(), LOTS),
      () => appObject(env, app).saveBoards([race("lost")], false, LOTS),
      () => appObject(env, app).wipe(),
      () => appObject(env, app).exportPart(null),
    ];
    for (const run of refused) expect(await run().then(() => "it did", (error: Error) => error.message)).toContain("being restored");
    const told = await env.DB.prepare("SELECT * FROM usage_day WHERE app = ?").bind(app.id).all();
    await appObject(env, app).tellAll();
    expect((await env.DB.prepare("SELECT * FROM usage_day WHERE app = ?").bind(app.id).all()).results).toEqual(told.results);
    await comeBack(env, app);
    await isNow(app);
  });

  it("runs no timer and sends nothing, and the next wake looks again", async () => {
    const { app } = await away();
    const before = await rows(app, "SELECT * FROM meta");
    const due = vi.spyOn(AppObject.prototype, "restart"); // Only to see that nothing else runs.
    await runInDurableObject(appObject(env, app), (_, { storage }) => storage.setAlarm(Date.now() + DAY));
    expect(await runDurableObjectAlarm(appObject(env, app))).toBe(true);
    expect(await rows(app, "SELECT * FROM meta")).toEqual(before);
    const next = await runInDurableObject(appObject(env, app), (_, { storage }) => storage.getAlarm());
    expect(next! - Date.now()).toBeGreaterThan(8 * MINUTE);
    expect(next! - Date.now()).toBeLessThan(11 * MINUTE);
    expect(due).not.toHaveBeenCalled();
  });

  it("the nightly job copies it not, and no picture of it goes", async () => {
    const { app } = await away();
    await env.DB.prepare("INSERT INTO picture (id, workspace, app, kind, type, bytes, made_by, created) VALUES (?1, ?1, ?1, 'icon', 'image/png', 1, 'x', 0)").bind(app.id).run();
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run(); // Its status does not say it then.
    await backUp(env, Date.now()); // It throws when one copy fails.
    expect(await dates(app)).toEqual([]);
    await cleanUnused(env, Date.now());
    expect(await env.DB.prepare("SELECT unused FROM picture WHERE id = ?").bind(app.id).first("unused")).toBeNull();
    await comeBack(env, app);
    await backUp(env, Date.now());
    expect(await dates(app)).toHaveLength(1);
    expect(await (await env.BACKUPS.get(`apps/${app.id}/${(await dates(app))[0]}.jsonl`))!.text()).toContain('"cid"');
  });

  it("the nightly job throws away a copy during which it left", async () => {
    const { app } = await played();
    const read = AppObject.prototype.exportPart;
    vi.spyOn(AppObject.prototype, "exportPart").mockImplementation(async function (this: AppObject, ...given) {
      await env.DB.prepare("UPDATE app SET rewound_json = '{}' WHERE id = ?").bind(app.id).run();
      return read.apply(this, given);
    });
    await backUp(env, Date.now());
    expect(await dates(app)).toEqual([]);
  });

  it("is written down when it came back, for the next choice of a minute, and has an alarm again", async () => {
    const { app } = await away("goes");
    await comeBack(env, app);
    const { results } = await env.DB.prepare("SELECT detail FROM ops_audit WHERE what = 'app.minute' AND target = ?").bind(app.id).all<{ detail: string }>();
    expect(results).toEqual([{ detail: expect.stringMatching(/^\d{4}-[\d-]+T[\d:.]+Z to \d{4}-[\d-]+T[\d:.]+Z$/) }]);
    await comeBack(env, app); // Twice does no harm.
    await isNow(app);
  });

  it("goes when its app is deleted, also when it cannot come back first", async () => {
    const { app } = await away();
    vi.spyOn(AppObject.prototype, "turnBack").mockRejectedValue(new Error("No."));
    expect(await deleteApp(env, app)).toBe(true);
    await isGone(app);
  });
});

