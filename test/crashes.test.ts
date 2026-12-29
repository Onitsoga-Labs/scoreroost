import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { clean, holdsPeople } from "../worker/app-object/clean";
import { addCrash, clearCrashes, listCrashes, markCrash, openCrashes, readCrash, reportsAnHour } from "../worker/app-object/crash";
import { exportPart } from "../worker/app-object/export";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, Store } from "../worker/app-object/store";
import { CRASHES } from "../worker/numbers";
import { type GameCrash, setup } from "../worker/schemas";
import { room } from "./room";

/* Crash reports in the object of an app. The texts are made up, and the days lie far ahead, so that no alarm goes off by itself. */

const NOW = Date.parse("2042-03-04T12:00:00Z");
const HOUR = 3_600_000;
const LOTS = room(1e9);
const inside = <Said>(name: string, run: (store: Store, app: AppObject, state: DurableObjectState) => Said | Promise<Said>) =>
  runInDurableObject(appObject(env, { id: `crashes ${name}`, jurisdiction: "eu" }), (app, state) => run(app.store, app, state));
const on = (store: Store, is = true) => expect(saveSetup(store, setup.parse({ crashes: is }), NOW)).not.toHaveProperty("refused");
const crash = (at = "Enemy.Move", more: Partial<GameCrash> = {}): GameCrash => ({ kind: "crash", name: "NullReferenceException", message: "Nothing at 7", stack: `at ${at} () in Enemy.cs:41`, version: "1.0.0", platform: "ios", ...more });
/** Each in an hour of its own, so that only the test of the hour meets its cap. */
let hour = 0;
const report = (store: Store, one = crash(), now = NOW, fresh = true) => addCrash(store, one, fresh, LOTS, now + (++hour % 10) * HOUR);
const n = (store: Store, table: string) => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]!.n;
const all = (store: Store) => listCrashes(store, "all", NOW).crashes;
const id = (store: Store) => all(store)[0]!.crash;
const hook = (app: AppObject) => app.saveWebhook({ url: "https://game.example/hook", events: ["crash.opened"], off: false }, LOTS);
const told = (store: Store) => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data);

afterEach(() => void vi.restoreAllMocks());

it("is off, and then writes nothing", () =>
  inside("off", (store) => {
    expect(addCrash(store, crash(), true, LOTS, NOW)).toMatchObject({ refused: "part_off", part: "crashes" });
    expect(["crash", "crash_day", "crash_sample", "usage_day"].map((table) => n(store, table))).toEqual([0, 0, 0, 0]);
  }));

it("counts the same crash on one line, and tells the server once and without a text", () =>
  inside("same", async (store, app) => {
    on(store);
    await hook(app);
    expect(report(store)).toEqual({ made: true });
    expect(report(store, crash("Enemy.Move", { version: "1.1.0" }))).toEqual({ made: false });
    expect(report(store, crash("Enemy.Move", { platform: "android" }))).toEqual({ made: false });
    const [line] = all(store);
    expect(line).toMatchObject({ kind: "crash", title: "NullReferenceException: at Enemy.Move () in Enemy.cs:41", state: "open", again: 0, count: 3, about: false, last_day: "2042-03-04" });
    expect(readCrash(store, line!.crash, NOW)).toMatchObject({ days: [{ count: 1 }, { count: 1 }, { count: 1 }], samples: [{ version: "1.1.0", message: "Nothing at 7" }, { version: "1.0.0" }] });
    expect(told(store)).toEqual([{ crash: line!.crash, kind: "crash", version: "1.0.0", platform: "ios", again: 0 }]);
    expect(openCrashes(store)).toBe(1);
    expect(readCrash(store, "none", NOW)).toEqual({ refused: "no_crash" });
  }));

it("says in the list what the newest report says, and keeps that out of the title, the crash and the webhook", () =>
  inside("newest message", async (store, app) => {
    on(store);
    await hook(app);
    const price = (message: string, version: string) => crash("", { name: "price", message, version, stack: "at Shop.load (shop.js:3)\nat Game.start (game.js:9)" });
    addCrash(store, price("The store returned no price", "1.0.0"), true, LOTS, NOW);
    addCrash(store, price("The store never answered", "1.1.0"), true, LOTS, NOW + 1000);
    const [line, ...more] = all(store);
    expect([more, line]).toMatchObject([[], { title: "price: at Shop.load (shop.js:3)", message: "The store never answered", count: 2 }]);
    expect(readCrash(store, line!.crash, NOW)).toMatchObject({ message: "The store never answered" });
    expect(JSON.stringify([store.all("SELECT * FROM crash"), told(store)])).not.toContain("The store");
    while (clean(store, NOW + 32 * DAY));
    expect(listCrashes(store, "all", NOW + 32 * DAY).crashes).toMatchObject([{ title: "price: at Shop.load (shop.js:3)", message: null }]);
  }));

it("keeps what people read after it is turned off", () =>
  inside("turned off", (store) => {
    on(store);
    report(store);
    on(store, false);
    expect(addCrash(store, crash(), true, LOTS, NOW)).toHaveProperty("refused", "part_off");
    expect(all(store)).toHaveLength(1);
    expect(clearCrashes(store, { all: true }, NOW)).toEqual({ removed: 1 });
  }));

it("writes few rows for a report, and is in no export", () =>
  inside("rows", (store) => {
    on(store);
    const rows = (run: () => unknown) => {
      const wrote = () => store.told(Date.now()).rows_written;
      const before = wrote();
      run();
      return wrote() - before;
    };
    rows(() => report(store));
    expect(rows(() => report(store))).toBeLessThanOrEqual(4);
    for (let from: string | null = null, first = true; first || from; first = false) {
      const { lines, next } = exportPart(store, from);
      expect(lines.join("")).not.toMatch(/Enemy|NullReference/);
      from = next;
    }
  }));

describe("the caps", () => {
  it("of an hour follow the requests of the day, and hold after a sleep", () =>
    inside("hour", (store, _, state) => {
      on(store);
      const small = { ...LOTS, step: { ...LOTS.step, requests: 480 } };
      expect([0, 480, 2400, 1e9].map((requests) => reportsAnHour({ ...LOTS, step: { ...LOTS.step, requests } }))).toEqual([20, 20, 100, 1000]);
      for (let i = 0; i < 20; i++) expect(addCrash(store, crash(), true, small, NOW)).toEqual({ made: i === 0 });
      expect(addCrash(store, crash(), true, small, NOW)).toEqual({ rest: 3600 });
      expect(all(store)[0]!.count).toBe(20);
      const slept = new Store(state.storage, store.hash, store.origin, store.signingKey); // It has no memory of the hour.
      expect(addCrash(slept, crash(), true, small, NOW)).toEqual({ rest: 3600 });
      expect(addCrash(store, crash(), true, small, NOW + HOUR)).toEqual({ made: false });
    }));

  it("of new crashes in an hour send the rest to one line without a text", () =>
    inside("fresh", (store) => {
      on(store);
      for (let i = 0; i < CRASHES.fresh + 2; i++) addCrash(store, crash(`f${"abcdefghijklmnop"[i]}`), true, LOTS, NOW);
      expect(all(store)).toHaveLength(CRASHES.fresh + 1);
      expect(all(store).find(({ crash }) => crash === "other")).toMatchObject({ title: null, count: 2, kind: "error" });
      expect(n(store, "crash_sample")).toBe(CRASHES.fresh);
      // A crash that is there still counts.
      expect(addCrash(store, crash("fa"), true, LOTS, NOW)).toEqual({ made: false });
      expect(all(store).find(({ crash }) => crash === "other")!.count).toBe(2);
    }));

  it("of a visitor send a new one there too", () =>
    inside("visitor", (store) => {
      on(store);
      expect(report(store, crash(), NOW, false)).toEqual({ made: false });
      expect(all(store)).toMatchObject([{ crash: "other", count: 1 }]);
      expect(markCrash(store, "other", { state: "fixed", fixed_in: "2" }, LOTS, NOW)).toEqual({ refused: "bad_request" });
      expect(markCrash(store, "other", { state: "ignored" }, LOTS, NOW)).toMatchObject({ state: "ignored" });
    }));

  it("of versions and platforms put the 21st pair of a day together", () =>
    inside("kinds", (store) => {
      on(store);
      for (let i = 0; i < CRASHES.kinds + 2; i++) report(store, crash("Enemy.Move", { version: `1.${i}` }));
      const { days, samples } = readCrash(store, id(store), NOW) as { days: { version: string; platform: string; count: number }[]; samples: { version: string }[] };
      expect(days).toHaveLength(CRASHES.kinds + 1);
      expect(days.find(({ version }) => version === "other")).toMatchObject({ platform: "other", count: 2 });
      expect(samples).toHaveLength(CRASHES.samples);
    }));

  it("of crashes let the one go that matters least, and never a marked one", () =>
    inside("groups", (store) => {
      on(store);
      store.change(NOW, () => {
        for (let i = 0; i < CRASHES.groups; i++) store.all("INSERT INTO crash (id, kind, created, day, days, state) VALUES (?, 'error', ?, '2042-03-01', ?, ?)", `g${i}`, NOW, i === 7 || i === 8 ? 1 : 3, i === 5 ? "ignored" : "open");
        for (const [crash, count] of [["g7", 9], ["g8", 2]] as const) store.all("INSERT INTO crash_day (crash, day, version, platform, count) VALUES (?, '2042-03-01', '1', 'ios', ?)", crash, count);
      });
      expect(report(store)).toEqual({ made: true });
      const left = all(store).map(({ crash }) => crash);
      expect([left.length, left.includes("g8"), left.includes("g7"), left.includes("g5")]).toEqual([CRASHES.groups, false, true, true]);
      expect(n(store, "crash_day")).toBe(2);
      store.change(NOW, () => store.all("UPDATE crash SET state = 'ignored'"));
      expect(report(store, crash("Enemy.Jump"))).toEqual({ made: false });
      expect(all(store).some(({ crash }) => crash === "other")).toBe(true);
    }));

  it("of a stranger's share answer with a rest, and write nothing", () =>
    inside("share", (store) => {
      on(store);
      const none = { ...LOTS, rows: 0 };
      expect(addCrash(store, crash(), true, none, NOW)).toHaveProperty("rest");
      expect(n(store, "crash")).toBe(0);
    }));
});

it("counts 10,000 reports of a day with few rows, and right on average", () =>
  inside("weights", (store) => {
    on(store);
    // Each 10th, 100th and 1,000th wins, so the count is the mean one.
    let turn = 0;
    vi.spyOn(Store, "lucky").mockImplementation((times) => ++turn % times === 0);
    let wrote = 0;
    let last = 0;
    const lots = { ...LOTS };
    for (let i = 0; i < 10_000; i++) {
      addCrash(store, crash(), true, lots, NOW - 12 * HOUR + Math.floor(i / 900) * HOUR);
      const count = store.all<{ n: number }>("SELECT sum(count) AS n FROM crash_day")[0]!.n;
      if (count !== last) wrote++;
      last = count;
    }
    expect(wrote).toBeLessThan(700);
    expect(last).toBeGreaterThan(8500);
    expect(last).toBeLessThan(11_500);
    expect(all(store)[0]!.about).toBe(true);
  }));

it("comes back only in a version that should have the fix, and is told once each time", () =>
  inside("fixed", async (store, app) => {
    on(store);
    await hook(app);
    report(store, crash("Enemy.Move", { version: "1.8.0" }));
    const one = id(store);
    expect(markCrash(store, one, { state: "fixed", fixed_in: "1.10.0" }, LOTS, NOW)).toMatchObject({ state: "fixed", fixed_in: "1.10.0" });
    report(store, crash("Enemy.Move", { version: "1.9.0" }));
    expect(all(store)[0]).toMatchObject({ state: "fixed", count: 2 });
    report(store, crash("Enemy.Move", { version: "1.10" }));
    expect(all(store)[0]).toMatchObject({ state: "open", fixed_in: null, again: 1 });
    report(store, crash("Enemy.Move", { version: "1.11" }));
    expect(told(store).map(({ again, version }) => [again, version])).toEqual([[0, "1.8.0"], [1, "1.10"]]);
    expect(markCrash(store, one, { state: "open" }, LOTS, NOW)).toMatchObject({ state: "open" });
    expect(markCrash(store, one, { state: "ignored" }, { ...LOTS, rows: 0 }, NOW)).toHaveProperty("refused", "over_budget");
    expect(markCrash(store, "none", { state: "ignored" }, LOTS, NOW)).toEqual({ refused: "no_crash" });
  }));

it("writes an ignored one once a day, and counts nothing", () =>
  inside("ignored", (store) => {
    on(store);
    report(store);
    markCrash(store, id(store), { state: "ignored" }, LOTS, NOW);
    for (let i = 0; i < 3; i++) report(store, crash("Enemy.Move", { version: "9.0" }), NOW + DAY);
    expect(store.all("SELECT day, days, state FROM crash")).toEqual([{ day: "2042-03-05", days: 2, state: "ignored" }]);
    expect(store.all("SELECT sum(count) AS n FROM crash_day")).toEqual([{ n: 1 }]);
    expect(openCrashes(store)).toBe(0);
  }));

it("deletes one, all, or those that came once", () =>
  inside("clear", (store) => {
    on(store);
    for (const at of ["a", "b", "b", "c"]) report(store, crash(`Enemy.${at}`));
    const of = (at: string) => all(store).find(({ title }) => title!.includes(`Enemy.${at} `))!.crash;
    markCrash(store, of("c"), { state: "ignored" }, LOTS, NOW);
    expect(clearCrashes(store, { once: true }, NOW)).toEqual({ removed: 1 });
    expect(clearCrashes(store, { crash: of("b") }, NOW)).toEqual({ removed: 1 });
    expect(clearCrashes(store, { crash: "none" }, NOW)).toEqual({ removed: 0 });
    expect(clearCrashes(store, { all: true }, NOW)).toEqual({ removed: 1 });
    expect(["crash", "crash_day", "crash_sample"].map((table) => n(store, table))).toEqual([0, 0, 0]);
  }));

it("loses its texts after 30 days, also the message that stood for a title, and the rest after 90", () =>
  inside("end dates", (store) => {
    on(store);
    report(store, crash("", { name: "", stack: "", message: "Cannot load profile of Anna Meyer" }));
    expect(all(store)[0]!.title).toBe("Cannot load profile of Anna Meyer");
    expect(JSON.stringify(store.all("SELECT * FROM crash"))).not.toContain("Anna");
    while (clean(store, NOW + 32 * DAY));
    expect(holdsPeople(store)).toBe(true); // So the alarm comes again, also in an app without a player.
    expect([n(store, "crash"), n(store, "crash_day"), n(store, "crash_sample")]).toEqual([1, 1, 0]);
    expect(listCrashes(store, "all", NOW + 32 * DAY).crashes[0]!.title).toBe(null);
    while (clean(store, NOW + 92 * DAY));
    expect([n(store, "crash"), n(store, "crash_day"), holdsPeople(store)]).toEqual([0, 0, false]);
  }));

it("shows how many are open in the status, only while it is on", () =>
  inside("status", async (store, app) => {
    expect(await app.status(LOTS)).not.toHaveProperty("crashes");
    on(store);
    report(store);
    expect(await app.status(LOTS)).toMatchObject({ crashes: { open: 1 } });
  }));

it("reads the counts of a crash once for its line", () =>
  inside("reads", (store) => {
    on(store);
    for (const name of ["Ant", "Bee", "Cat", "Dog", "Elk"]) report(store, crash(`${name}.Move`));
    const ids = all(store).map(({ crash }) => crash);
    store.all("DELETE FROM crash_day");
    for (const one of store.all<{ id: string }>("SELECT id FROM crash")) for (let day = 0; day < 20; day++) store.all("INSERT INTO crash_day (crash, day, version, platform, count) VALUES (?, ?, '1.0.0', 'ios', 2)", one.id, new Date(NOW - day * DAY).toISOString().slice(0, 10));
    const before = store.rowsRead;
    expect(all(store).map(({ count }) => count)).toEqual([40, 40, 40, 40, 40]);
    expect(ids).toHaveLength(5);
    expect(store.rowsRead - before).toBeLessThan(180); // 100 days, and not twice.
  }));
