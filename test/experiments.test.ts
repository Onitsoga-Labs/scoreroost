import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { configFor, publicConfig } from "../worker/app-object/config";
import { erase } from "../worker/app-object/erase";
import { endedTests, listExperiments, testsOfPlayer, variantOf } from "../worker/app-object/experiment";
import { exportPart, restorePart } from "../worker/app-object/export";
import { restrictPlayer } from "../worker/app-object/hidden";
import { importEntries } from "../worker/app-object/import";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import { type SentEvent, countEvent } from "../worker/app-object/score";
import { setChoice } from "../worker/app-object/segment";
import { readSetup, rulesOf, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store, dateOf } from "../worker/app-object/store";
import { runDue } from "../worker/app-object/timer";
import { APP_TABLES } from "../worker/end-dates";
import { setup } from "../worker/schemas";
import { variantName } from "../worker/verdict";
import { room } from "./room";

/* A/B tests in the object of an app. All players are made up, and the days lie far ahead, so that no alarm goes off by itself. */

const NOW = Date.parse("2042-03-04T12:00:00Z");
const START = NOW + DAY; // 2042-03-05
const END = Date.parse("2042-03-19T00:00:00Z");
const LOTS = room(1e9);
const inside = <Said>(name: string, run: (store: Store, app: AppObject) => Said | Promise<Said>) =>
  runInDurableObject(appObject(env, { id: `experiments ${name}`, jurisdiction: "eu" }), (app) => run(app.store, app));
/** A save goes by the clock of the app. */
const save = (store: Store, sent: object, now = NOW) => {
  const kept = store.offset;
  store.offset = now - Date.now();
  const said = saveSetup(store, setup.parse(sent), now) as any;
  store.offset = kept;
  return said;
};
const CONFIG = [{ key: "speed", value: 1 }, { key: "color", value: "red" }];
const test = (more: object = {}) => ({ key: "faster", title: "Faster", variants: [{ speed: 2 }], goal: { action: "win" }, ...more });
const begin = (store: Store, more: object = {}, also: object = {}) => {
  const said = save(store, { config: CONFIG, experiments: [test(more)], ...also });
  expect(said).toMatchObject({ saved: true, experiments: [{ result: "created" }] });
};
let keys = 0;
const event = (store: Store, player: string, now: number, actions: string[] = [], more: Partial<SentEvent> = {}) =>
  expect(countEvent(store, { player, key: `k${++keys}`, at: now, actions: (actions.length ? actions : ["play"]).map((name) => ({ name, amount: 1 })), ...more } as SentEvent, LOTS, now)).not.toHaveProperty("refused");
const counts = (store: Store) => store.all<{ seen: number; did: number }>("SELECT ifnull(sum(seen), 0) AS seen, ifnull(sum(did), 0) AS did FROM experiment_day")[0]!;
const marks = (store: Store) => store.all<{ n: number }>("SELECT count(*) AS n FROM experiment_done")[0]!.n;
const first = (store: Store, now: number) => listExperiments(store, now).experiments[0]!;
/** Puts the counts of a day in, so that a result needs no thousand events. */
const fill = (store: Store, ...pairs: [number, number][]) =>
  store.change(START, () => pairs.forEach(([seen, did], at) => store.all("INSERT INTO experiment_day (experiment, day, variant, seen, did) VALUES (1, '2042-03-05', ?, ?, ?)", at, seen, did)));
const finish = (store: Store, now = END) => store.change(now, () => runDue(store, now));
const hook = (app: AppObject) => app.saveWebhook({ url: "https://game.example/hook", events: ["experiment.ended"], off: false }, LOTS);
const told = (store: Store) => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data);
const linesOf = (store: Store) => {
  const all: string[] = [];
  for (let from: string | null = null, more = true; more; more = from !== null) {
    const piece = exportPart(store, from);
    all.push(...piece.lines);
    from = piece.next;
  }
  return all;
};

describe("the split", () => {
  it("is fair, is the same at each look, and two tests do not follow each other", () =>
    inside("split", (store) => {
      const about = { key: "one", starts: "2042-03-05", share: 100, variants: [{}, {}] };
      const [one, two, some] = [[0, 0, 0], [[0, 0, 0], [0, 0, 0], [0, 0, 0]], [0, 0]];
      for (let i = 0; i < 10_000; i++) {
        const mine = variantOf(store, about, `u${i}`)!;
        one[mine]!++;
        two[mine]![variantOf(store, { ...about, key: "two" }, `u${i}`)!]!++;
        some[variantOf(store, { ...about, share: 30 }, `u${i}`) === null ? 0 : 1]!++;
      }
      for (const n of one) expect(Math.abs(n / 10_000 - 1 / 3)).toBeLessThan(0.02);
      for (const n of two.flat()) expect(Math.abs(n / 10_000 - 1 / 9)).toBeLessThan(0.02);
      expect(Math.abs(some[1]! / 10_000 - 0.3)).toBeLessThan(0.02);
      expect(variantOf(store, about, "u1")).toBe(variantOf(store, about, "u1"));
    }));

  it("reaches live config of a player while it runs, and nobody else's", () =>
    inside("values", (store) => {
      begin(store);
      const ids = Array.from({ length: 40 }, (_, i) => `u${i}`);
      const speeds = (now: number) => new Set(ids.map((id) => configFor(store, id, now).values.speed));
      expect(speeds(NOW)).toEqual(new Set([1]));
      expect(speeds(START)).toEqual(new Set([1, 2]));
      expect(speeds(END)).toEqual(new Set([1])); // Also before the timer ran.
      expect(publicConfig(store)).toEqual({ values: { speed: 1, color: "red" } });
      const other = ids.find((id) => configFor(store, id, START).values.speed === 2)!;
      event(store, other, START);
      expect(configFor(store, other, START).values.speed).toBe(2); // The same before and after we know them.
      const { number } = store.all<{ number: number }>("SELECT number FROM player")[0]!;
      store.change(START, () => setChoice(store, number, false));
      expect(configFor(store, other, START).values.speed).toBe(1);
      store.change(START, () => setChoice(store, number, true));
      expect(configFor(store, other, START).values.speed).toBe(2);
      restrictPlayer(store, other, true, START);
      expect(configFor(store, other, START).values.speed).toBe(1);
    }));
});

describe("the count", () => {
  it("has each player once, and what they did once", () =>
    inside("once", (store) => {
      begin(store);
      event(store, "ann", NOW, ["win"]);
      expect(counts(store)).toEqual({ seen: 0, did: 0 });
      event(store, "ann", START);
      event(store, "ann", START);
      event(store, "ann", START + DAY);
      expect(counts(store)).toEqual({ seen: 1, did: 0 });
      for (const at of [START + DAY, START + DAY, START + 2 * DAY]) event(store, "ann", at, ["win"]);
      event(store, "bob", START + DAY, ["win", "win"]);
      expect([counts(store), marks(store)]).toEqual([{ seen: 2, did: 2 }, 2]);
      event(store, "cat", END, ["win"]);
      expect(counts(store)).toEqual({ seen: 2, did: 2 });
      expect(first(store, START + DAY)).toMatchObject({ state: "running", verdict: "too_early", by_game: false });
    }));

  it("counts nothing that was done before the start, and nothing from another app", () =>
    inside("late", (store) => {
      begin(store);
      event(store, "ann", START, ["win"], { at: NOW });
      event(store, "ann", START, ["win"], { from: "another-app" } as never);
      expect(counts(store)).toEqual({ seen: 1, did: 0 });
      expect(marks(store)).toBe(0);
    }));

  it("follows a goal that is reached", () =>
    inside("goal", (store) => {
      begin(store, { goal: { goal: "ten" } }, { goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 2 }] }] });
      event(store, "ann", START, ["tap"]);
      expect(counts(store)).toEqual({ seen: 1, did: 0 });
      event(store, "ann", START, ["tap"]);
      expect(counts(store)).toEqual({ seen: 1, did: 1 });
    }));

  it("lets a player say no, takes them out of the counts, and leaves a restricted one out", () =>
    inside("no", (store) => {
      begin(store);
      event(store, "ann", START, ["win"]);
      const { number } = store.all<{ number: number }>("SELECT number FROM player")[0]!;
      store.change(START, () => setChoice(store, number, false, START));
      expect([marks(store), counts(store)]).toEqual([0, { seen: 0, did: 0 }]);
      event(store, "ann", START + DAY, ["win"]);
      expect([marks(store), counts(store), testsOfPlayer(store, number, START)]).toEqual([0, { seen: 0, did: 0 }, []]);
      event(store, "bob", START);
      restrictPlayer(store, "bob", true, START);
      countEvent(store, { player: "bob", key: "restricted", at: START, actions: [{ name: "win", amount: 1 }] } as never, LOTS, START);
      expect(marks(store)).toBe(0);
      event(store, "cat", START, ["win"], { segments: false } as never); // The no comes with their first event.
      expect([marks(store), counts(store)]).toEqual([0, { seen: 1, did: 0 }]); // Bob, before he was restricted.
    }));

  const say = (store: Store, id: string, on: boolean, now: number) => store.change(now, () => setChoice(store, store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number, on, now));

  it("cannot be moved by one player who says no and yes in turns", () =>
    inside("turns", (store) => {
      begin(store);
      event(store, "ann", START);
      event(store, "bob", START, ["win"]);
      for (let i = 0; i < 30; i++) {
        const now = START + Math.floor(i / 5) * DAY;
        event(store, "ann", now, ["win"]);
        expect(counts(store)).toEqual({ seen: 2, did: 2 });
        say(store, "ann", false, now);
        say(store, "ann", false, now); // The same again.
        expect(counts(store)).toEqual({ seen: 1, did: 1 });
        say(store, "ann", true, now);
        say(store, "ann", true, now);
        expect(counts(store)).toEqual({ seen: 2, did: 1 });
      }
      expect(store.all("SELECT 1 FROM experiment_day WHERE seen < 0 OR did < 0")).toEqual([]);
      expect(first(store, START).by_game).toBe(false);
    }));

  it("has nobody who did it without being seen: after a late yes, an import or an action from another app", () =>
    inside("never seen", (store) => {
      begin(store, { days: 60 });
      event(store, "ann", START, ["play"], { segments: false });
      expect(counts(store)).toEqual({ seen: 0, did: 0 });
      say(store, "ann", true, START);
      event(store, "ann", START, ["win"]);
      expect(counts(store)).toEqual({ seen: 1, did: 1 });
      event(store, "bob", START, ["win"], { from: "another-app" } as never);
      expect(counts(store)).toEqual({ seen: 2, did: 1 });
      event(store, "bob", START, ["win"]);
      expect(counts(store)).toEqual({ seen: 2, did: 2 });
      // The month before lies in the test, and a player of an import gets a last day before this month.
      const later = Date.parse("2042-04-20T12:00:00Z");
      save(store, { boards: [{ key: "b", title: "B", mode: "best" }] });
      expect(importEntries(store, { board: "b", entries: [{ player: "cat", score: 5, occurred_at: START }] } as never, LOTS, later)).toMatchObject({ counted: 1 });
      expect(counts(store)).toEqual({ seen: 2, did: 2 });
      event(store, "cat", later, ["win"]);
      expect(counts(store)).toEqual({ seen: 3, did: 3 });
    }));

  it("keeps the same rule for those who come back", () =>
    inside("back and no", (store) => {
      begin(store, { goal: { back: 3 } });
      event(store, "ann", START, ["play"], { segments: false });
      say(store, "ann", true, START + DAY);
      event(store, "ann", START + 3 * DAY);
      expect(counts(store)).toEqual({ seen: 1, did: 1 });
      // Her day is over, so what was counted stays, and nothing comes to it.
      for (const on of [false, true, false, true]) say(store, "ann", on, START + 3 * DAY);
      expect(counts(store)).toEqual({ seen: 1, did: 1 });
      event(store, "bob", START);
      say(store, "bob", false, START + DAY);
      expect(counts(store)).toEqual({ seen: 1, did: 1 });
      event(store, "bob", START + 3 * DAY);
      say(store, "bob", true, START + 3 * DAY);
      expect(counts(store)).toEqual({ seen: 1, did: 1 });
    }));

  it("says that a game had a hand in it when the goal takes what a game sends, also when the server sent the last step", () =>
    inside("filled", (store) => {
      const goals = (unchecked: boolean) => [{ key: "ten", title: "Ten", unchecked, steps: [{ on: "tap", count: 2 }] }];
      begin(store, { goal: { goal: "ten" } }, { goals: goals(true) });
      event(store, "ann", START, ["play"]);
      expect(first(store, START).by_game).toBe(false);
      event(store, "ann", START, ["tap"]);
      event(store, "ann", START, ["tap"]);
      expect([counts(store), first(store, START).by_game]).toEqual([{ seen: 1, did: 1 }, true]);
    }));

  it("says it for a player who takes over a guest of the game, only where games may send something", async () => {
    for (const unchecked of [true, false])
      await inside(`guest ${unchecked}`, (store) => {
        begin(store, {}, { goals: [{ key: "ten", title: "Ten", unchecked, steps: [{ on: "tap", count: 2 }] }] });
        event(store, "ann", NOW);
        event(store, "guest", START);
        store.change(START, () => store.all("UPDATE player SET device = 1 WHERE external_id = 'guest'"));
        expect(mergePlayers(store, "ann", { guest: "guest", any: true, add: false } as never, "merge", LOTS, START)).not.toHaveProperty("refused");
        expect([counts(store).seen, first(store, START).by_game]).toEqual([2, unchecked]);
      });
  });

  it("leaves an account out that takes over a guest who said no", () =>
    inside("merge no", (store) => {
      begin(store);
      event(store, "ann", NOW);
      event(store, "bob", START);
      event(store, "guest", START, ["play"], { segments: false });
      expect(mergePlayers(store, "ann", { guest: "guest", any: true, add: false } as never, "merge", LOTS, START)).not.toHaveProperty("refused");
      event(store, "ann", START, ["win"]);
      expect(counts(store)).toEqual({ seen: 1, did: 0 });
      say(store, "ann", true, START);
      event(store, "ann", START, ["win"]);
      expect(counts(store)).toEqual({ seen: 2, did: 1 });
    }));

  it("counts a new player who is back on that day, and on no other", () =>
    inside("back", (store) => {
      begin(store, { goal: { back: 3 } });
      event(store, "old", NOW);
      for (const [id, days] of [["two", 2], ["three", 3], ["four", 4]] as const) {
        event(store, id, START);
        event(store, id, START + days * DAY);
        event(store, id, START + days * DAY);
      }
      event(store, "old", START + 2 * DAY);
      expect([counts(store), marks(store)]).toEqual([{ seen: 3, did: 1 }, 0]);
      event(store, "new", START + 4 * DAY);
      const now = first(store, START + 4 * DAY);
      expect([now.variants.reduce((n, { seen }) => n + seen, 0), now.waiting]).toEqual([3, 1]);
      expect(testsOfPlayer(store, 2, START + DAY)).toMatchObject([{ did: null }]);
    }));

  it("writes one row for a player who is seen and two for one who did it, and none after that", () =>
    inside("rows", (store) => {
      begin(store);
      save(store, { complete: false, boards: [] });
      const wrote = (run: () => void) => {
        const before = store.told(Date.now()).rows_written + store.told(START).rows_written;
        run();
        return store.told(Date.now()).rows_written + store.told(START).rows_written - before;
      };
      const without = (id: string, actions: string[]) => {
        store.rules = { ...rulesOf(store), experiments: [] };
        const rows = wrote(() => event(store, id, START, actions));
        store.rules = undefined;
        return rows;
      };
      event(store, "zoe", START, ["play", "win"]);
      const [plain, won] = [without("ann", ["play"]), without("ann", ["win"])];
      const both = [wrote(() => event(store, "bob", START, ["play"])), wrote(() => event(store, "bob", START, ["win"])), wrote(() => event(store, "bob", START, ["win"]))];
      expect(both).toEqual([plain + 1, won + 2, won]);
    }));

  it("counts an account that takes over a guest, and lets the marks of the guest go", () =>
    inside("merge", (store) => {
      begin(store);
      event(store, "ann", NOW);
      event(store, "guest", START, ["win"]);
      expect(mergePlayers(store, "ann", { guest: "guest", any: true, add: false } as never, "merge", LOTS, START)).not.toHaveProperty("refused");
      expect([counts(store), marks(store)]).toEqual([{ seen: 2, did: 1 }, 0]);
      event(store, "ann", START + DAY, ["win"]);
      expect(counts(store)).toEqual({ seen: 2, did: 2 });
    }));

  it("keeps the counts of a deleted player, and nothing of the player", () =>
    inside("deleted", (store) => {
      begin(store);
      event(store, "ann", START, ["win"]);
      erase(store, "ann", START + 1, LOTS, START + 1);
      expect([marks(store), counts(store)]).toEqual([0, { seen: 1, did: 1 }]);
    }));
});

it("says nowhere which variant a player has", () =>
  inside("nowhere", async (store, app) => {
    await hook(app);
    begin(store);
    event(store, "ann", START, ["win"]);
    const { number } = store.all<{ number: number }>("SELECT number FROM player")[0]!;
    finish(store);
    // A column that names both a player and a variant would say it.
    for (const table of Object.keys(APP_TABLES)) {
      const columns = store.all<{ name: string }>("SELECT name FROM pragma_table_info(?)", table).map(({ name }) => name);
      expect(columns.includes("player") && columns.includes("variant"), table).toBe(false);
    }
    expect(store.all("SELECT * FROM experiment_done")).toEqual([{ player: number, experiment: 1, ends: END }]);
    expect(JSON.stringify(told(store))).not.toMatch(/\bann\b/);
    expect(linesOf(store).filter((line) => line.includes("experiment") && line.includes("ann"))).toEqual([]);
  }));

it("is in the player's own copy, worked out at that moment", () =>
  inside("copy", (store, app) => {
    begin(store);
    event(store, "ann", START, ["win"]);
    store.offset = START - Date.now();
    const mine = variantName(variantOf(store, rulesOf(store).experiments[0]!, "ann")!);
    expect(copyOf(store, "ann")).toMatchObject({ experiments: [{ title: "Faster", variant: mine, did: true }] });
    expect(app.playerExperiments("ann")).toEqual({ experiments: [{ experiment: "faster", title: "Faster", variant: mine, did: true }] });
    expect(app.playerExperiments("nobody")).toEqual({ refused: "no_player" });
    expect(testsOfPlayer(store, 1, NOW)).toMatchObject([{ did: true }]);
  }));

describe("the end", () => {
  const WON: [number, number][] = [[1000, 200], [1000, 260]];
  it("puts the values of a clear winner in live config, and tells the server once", () =>
    inside("winner", async (store, app) => {
      await hook(app);
      begin(store);
      fill(store, ...WON);
      finish(store, END - 1);
      expect(first(store, END - 1).state).toBe("running");
      finish(store);
      finish(store);
      expect([endedTests(store, END), endedTests(store, END + 8 * DAY)]).toEqual([[{ experiment: "faster", title: "Faster" }], []]);
      expect(publicConfig(store).values).toEqual({ speed: 2, color: "red" });
      expect(first(store, END)).toMatchObject({ state: "ended", verdict: "better", winner: "b", applied: true, stopped: null, variants: [{ variant: "a", values: { speed: 1 }, seen: 1000, did: 200 }, { variant: "b", values: { speed: 2 } }] });
      expect(told(store)).toEqual([{ experiment: "faster", title: "Faster", verdict: "better", winner: "b", applied: true, stopped: null, variants: [{ variant: "a", seen: 1000, did: 200 }, { variant: "b", seen: 1000, did: 260 }] }]);
      expect(rulesOf(store).experiments).toEqual([]);
      expect(readSetup(store)).not.toHaveProperty("experiments");
    }));

  it("changes nothing when a game sent any of it", () =>
    inside("by game", (store) => {
      begin(store);
      event(store, "ann", START, ["win"], { by_game: true } as never);
      store.change(START, () => store.all("DELETE FROM experiment_day"));
      fill(store, ...WON);
      finish(store);
      expect(publicConfig(store).values.speed).toBe(1);
      expect(first(store, END)).toMatchObject({ verdict: "better", winner: "b", applied: false, by_game: true });
    }));

  it.each([["no clear winner", [[1000, 200], [1000, 200]], "no_clear_difference"], ["too few", [[10, 2], [10, 9]], "too_early"], ["uneven parts", [[1000, 200], [500, 200]], "uneven"]] as const)("leaves live config with %s", (name, pairs, verdict) =>
    inside(name, (store) => {
      begin(store);
      fill(store, ...(pairs as unknown as [number, number][]));
      finish(store);
      expect(publicConfig(store).values.speed).toBe(1);
      expect(first(store, END)).toMatchObject({ verdict, winner: null, applied: false });
    }));

  it("comes sooner when a person stops it, without a result", () =>
    inside("stopped", async (store, app) => {
      await hook(app);
      begin(store);
      fill(store, ...WON);
      // The same save changes the value. The result has what everybody had until now.
      expect(save(store, { config: [{ key: "speed", value: 5 }], experiments: [test({ off: true })] }, START)).toMatchObject({ saved: true, experiments: [{ result: "changed" }] });
      expect(first(store, START)).toMatchObject({ state: "ended", verdict: "too_early", winner: null, applied: false, stopped: "person", variants: [{ values: { speed: 1 } }, {}] });
      expect(publicConfig(store).values.speed).toBe(5);
      finish(store);
      expect(told(store)).toMatchObject([{ stopped: "person" }]);
      expect(endedTests(store, START)).toEqual([]); // The person knows.
      expect(save(store, { experiments: [test({ off: true })] }, START)).toMatchObject({ experiments: [{ result: "same" }] });
    }));

  it("removes one that had not started", () =>
    inside("planned", async (store, app) => {
      await hook(app);
      begin(store);
      expect(save(store, { complete: true, experiments: [], config: CONFIG })).toMatchObject({ turned_off: [{ kind: "experiment", key: "faster" }] });
      expect([listExperiments(store, NOW).experiments, told(store), store.all("SELECT * FROM timer WHERE kind = 'experiment'")]).toEqual([[], [], []]);
    }));

  it("comes also for settings that nobody can read", () =>
    inside("broken", (store) => {
      begin(store);
      store.change(NOW, () => store.all("UPDATE experiment SET settings_json = '{}'"));
      store.rules = undefined;
      event(store, "ann", START, ["win"]);
      expect(configFor(store, "ann", START).values.speed).toBe(1);
      finish(store);
      expect(first(store, END)).toMatchObject({ state: "ended", verdict: "too_early", variants: [] });
    }));

  it("takes the marks away with the planned end, and the results a year later", () =>
    inside("dates", (store) => {
      begin(store);
      event(store, "ann", START, ["win"]);
      while (clean(store, START + 2 * DAY));
      expect(marks(store)).toBe(1);
      finish(store);
      while (clean(store, END + DAY));
      expect([marks(store), listExperiments(store, END + DAY).experiments.length]).toEqual([0, 1]);
      while (clean(store, END + 367 * DAY));
      expect(listExperiments(store, END).experiments).toEqual([]);
    }));
});

describe("a save", () => {
  it("says why a test cannot work", () =>
    inside("why", (store) => {
      save(store, { config: [...CONFIG, { key: "vip", value: 1, for: [{ segment: "s", value: 2 }] }], counters: [{ key: "taps", title: "Taps" }], segments: [{ key: "s", title: "S", when: ["counter.taps", ">", 3] }], goals: [{ key: "all", title: "All", for: "everyone", steps: [{ on: "tap", count: 5 }] }, { key: "off", title: "Off", off: true, steps: [{ on: "tap", count: 5 }] }] });
      const why = (more: object) => save(store, { experiments: [test(more)] });
      expect(why({ variants: [{ none: 1 }] })).toMatchObject({ refused: "bad_experiment", experiment: "faster", why: "unknown_value", value: "none" });
      expect(why({ variants: [{ vip: 3 }] })).toMatchObject({ why: "value_for_segments", value: "vip" });
      expect(why({ variants: [{ speed: "fast" }] })).toMatchObject({ why: "other_kind", value: "speed" });
      expect(why({ variants: [{ speed: 1 }] })).toMatchObject({ why: "same_value" });
      expect(why({ variants: [{ speed: 2 }, { speed: 2, color: "red" }] })).toMatchObject({ why: "same_value" });
      for (const goal of ["none", "all", "off"]) expect(why({ goal: { goal } })).toMatchObject({ why: "unknown_goal", goal });
      expect(why({ starts: "2042-03-04" })).toMatchObject({ why: "starts_too_early" });
      expect(why({ starts: "2042-03-05" })).toMatchObject({ saved: true });
      expect(save(store, { experiments: [test({ key: "two" })] })).toMatchObject({ refused: "bad_experiment", why: "value_taken", experiment: "two", value: "speed" });
      expect(save(store, { experiments: ["two", "three", "four"].map((key, i) => test({ key, variants: [{ [["color", "x", "y"][i]!]: "blue" }] })) , config: [{ key: "x", value: "a" }, { key: "y", value: "a" }] })).toMatchObject({ refused: "too_many_experiments" });
    }));

  it("keeps a value and a goal that a test needs", () =>
    inside("held", (store) => {
      begin(store, { goal: { goal: "ten" } }, { goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 2 }] }], counters: [{ key: "taps", title: "Taps" }], segments: [{ key: "s", title: "S", when: ["counter.taps", ">", 3] }] });
      const held = { refused: "value_in_experiment", experiment: "faster" };
      expect(save(store, { config: [{ key: "speed", value: 3 }] })).toMatchObject({ ...held, value: "speed" });
      expect(save(store, { config: [{ key: "speed", value: null }] })).toMatchObject(held);
      expect(save(store, { config: [{ key: "speed", value: 1, for: [{ segment: "s", value: 9 }] }] })).toMatchObject(held);
      expect(save(store, { complete: true, config: [{ key: "color", value: "red" }] })).toMatchObject(held);
      expect(save(store, { goals: [{ key: "ten", title: "Ten", off: true, steps: [{ on: "tap", count: 2 }] }] })).toMatchObject({ ...held, goal: "ten" });
      expect(save(store, { config: [{ key: "speed", value: 1, note: "Only a note" }, { key: "color", value: "blue" }] })).toMatchObject({ saved: true });
    }));

  it("changes one that is planned, and of one that runs only the title", () =>
    inside("running", (store) => {
      begin(store);
      expect(save(store, { experiments: [test()] })).toMatchObject({ experiments: [{ result: "same" }] });
      expect(save(store, { experiments: [test({ variants: [{ speed: 3 }] })] })).toMatchObject({ experiments: [{ result: "changed" }] });
      expect(save(store, { experiments: [test({ variants: [{ speed: 3 }] })] }, START)).toMatchObject({ experiments: [{ result: "same" }] });
      expect(save(store, { experiments: [test({ variants: [{ speed: 3 }], title: "New" })] }, START)).toMatchObject({ experiments: [{ result: "changed" }] });
      expect(save(store, { experiments: [test({ variants: [{ speed: 4 }] })] }, START)).toMatchObject({ refused: "experiment_running" });
      expect(save(store, { complete: true, boards: [] }, START)).not.toHaveProperty("turned_off.0.kind", "experiment");
      expect(rulesOf(store).experiments).toHaveLength(1);
      finish(store);
      expect(save(store, { experiments: [test({ variants: [{ speed: 3 }], title: "New" })] }, END)).toMatchObject({ experiments: [{ result: "same" }] });
      expect(save(store, { experiments: [test({ variants: [{ speed: 9 }] })] }, END)).toMatchObject({ refused: "experiment_ended", experiment: "faster" });
    }));

  it("reads back what it took, and checks without writing", () =>
    inside("back again", (store) => {
      const sent = { config: CONFIG, experiments: [test({ share: 50, days: 20 })] };
      expect(save(store, { ...sent, check: true })).toMatchObject({ experiments: [{ result: "created", reads: expect.stringContaining("50% of the players") }] });
      expect(listExperiments(store, NOW).experiments).toEqual([]);
      save(store, sent);
      const now = (readSetup(store) as any).experiments;
      expect(now).toEqual([{ ...test({ share: 50, days: 20 }), starts: "2042-03-05", off: false }]);
      expect(save(store, { experiments: now })).toMatchObject({ experiments: [{ result: "same" }] });
    }));
});

describe("a restore", () => {
  it("brings back a test that ended, and ends one that ran", () =>
    inside("from", async (store) => {
      begin(store);
      event(store, "ann", START, ["win"]);
      const running = linesOf(store);
      finish(store);
      const ended = linesOf(store);
      const read = async (name: string, lines: string[]) =>
        inside(`to ${name}`, async (to, app) => {
          to.change(NOW, () => to.all("DELETE FROM player"));
          restorePart(to, lines.filter((line) => !line.startsWith('{"incomplete"')), START + DAY);
          return { tests: listExperiments(to, START + DAY).experiments, open: rulesOf(to).experiments.length, marks: marks(to), timers: to.all("SELECT * FROM timer WHERE kind = 'experiment'").length, speed: publicConfig(to).values.speed, app: !!app };
        });
      expect(await read("running", running)).toMatchObject({ tests: [{ state: "ended", verdict: "too_early", stopped: "restore", applied: false }], open: 0, marks: 0, timers: 0 });
      const back = await read("ended", ended);
      expect(back.tests).toEqual(listExperiments(store, END).experiments);
    }));
});

it("runs one through in a minute with the clock of the app", () =>
  inside("clock", (store) => {
    begin(store);
    store.offset = START - Date.now();
    event(store, "ann", store.now(), ["win"]);
    store.offset = END - Date.now();
    finish(store, store.now());
    expect(first(store, store.now())).toMatchObject({ state: "ended", until: dateOf(END) });
  }));
