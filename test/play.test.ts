import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { SHORT, movesOf, startOf } from "../src/setup-form";
import { appObject } from "../worker/app-object";
import { saveEndpoint } from "../worker/app-object/outbox";
import { play } from "../worker/app-object/play";
import { replay } from "../worker/app-object/replay";
import { readPlayer } from "../worker/app-object/progress";
import { countEvent } from "../worker/app-object/score";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import type { Played, Rewards } from "../worker/contract";
import { play as playSchema, setup as setupSchema } from "../worker/schemas";
import { Person, SITE, api } from "./agent";
import { room } from "./room";

/* One made-up player on the page of the rewards. test/pages.test.ts holds the route to its right and to its own app. */

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
const LOTS = room(1e9);
type Steps = z.input<typeof playSchema>["steps"];

const inside = <T>(name: string, run: (store: Store, state: DurableObjectState) => T) =>
  runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app, state) => run(app.store, state));
const save = (store: Store, sent: z.input<typeof setupSchema>) => expect(saveSetup(store, setupSchema.parse(sent), NOW)).toMatchObject({ saved: true });
const tried = (store: Store, steps: Steps, budget = LOTS, now = NOW) => play(store, playSchema.parse({ steps }), budget, now) as Played;
const go = { do: "go" };
const day = { day: true } as const;

/** Every row of every table but the usage of the day. */
const everything = (store: Store) => {
  const tables = store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name");
  return Object.fromEntries(tables.filter(({ name }) => name !== "usage_day").map(({ name }) => [name, store.all(`SELECT * FROM ${name}`).map((row) => JSON.stringify(row)).sort()]));
};

const ALL: z.input<typeof setupSchema> = {
  streaks: [
    { key: "days", title: "Days", on: "go", freezes: { start: 1, max: 2 } },
    { key: "weeks", title: "Weeks", on: "go", every: "week" },
  ],
  currencies: [
    { key: "xp", title: "XP", levels: { first: 30, growth: 10 }, earn: [{ on: "go", each: 20 }, { on: "fail", each: -15 }] },
    { key: "coins", title: "Coins", earn: [{ on: "go", each: 10, day_cap: 20 }] },
    { key: "slow", title: "Slow", earn: [{ on: "go", each: 1, wait_seconds: 60 }] },
    { key: "full", title: "Full", most: 5, earn: [{ on: "go", each: 5 }] },
  ],
  goals: [
    { key: "three", title: "Three", steps: [{ on: "go", count: 3 }], gives: [{ currency: "coins", amount: 7 }] },
    { key: "daily", title: "Daily", steps: [{ on: "go", count: 1 }], resets: "day" },
    { key: "all", title: "All", for: "everyone", steps: [{ on: "go", count: 100 }] },
    { key: "later", title: "Later", steps: [{ on: "go", count: 1 }], after: ["three"] },
  ],
  counters: [
    { key: "energy", title: "Energy", start: 2, most: 2, refill: { amount: 1, every_seconds: 1800 } },
    { key: "games", title: "Games", for: "everyone" },
  ],
  rules: [
    { key: "tired", title: "Tired", on: "go", when: ["counter.energy", ">", 0], do: [{ add: "energy", amount: -1 }, { add: "games", amount: 1 }] },
    { key: "brag", title: "Brag", on: "go", once: "day", do: [{ tell: "won" }] },
    { key: "maybe", title: "Maybe", on: "go", trial: true, do: [{ tell: "maybe" }] },
  ],
  leagues: [{ key: "weekly", title: "Weekly", on: "go", tiers: ["One", "Two"] }],
};

describe("a made-up player who does one step after the other", () => {
  it("counts the same as real events do", () =>
    inside("play-same", (store) => {
      save(store, ALL);
      const steps: Steps = [go, { do: "go", amount: 2 }, day, day, go, { do: "fail" }, day, day, day, go, go, go];
      const said = tried(store, steps);
      let now = NOW;
      let last: any;
      for (const [i, step] of steps.entries()) {
        if ("day" in step) now += DAY;
        else last = countEvent(store, { player: "real", key: `k${i}`, at: now, actions: [{ name: step.do, amount: step.amount ?? 1 }] }, LOTS, now);
      }
      // The ledger too, line by line.
      expect(said.progress).toEqual(readPlayer(store, "real", now));
      expect(said.moved).toMatchObject({ points: last.points, rules: last.rules, trials: last.trials });
      expect(said.day).toBe("2026-12-28");
    }));

  it("saves nothing and sends nothing on an app with players, and its rows count against the day", () =>
    inside("play-nothing", (store) => {
      save(store, ALL);
      saveEndpoint(store, { url: "https://game.example/hook", events: ["rule.tell", "level.up", "goal.done"], off: false });
      countEvent(store, { player: "real", key: "k", at: NOW, actions: [{ name: "go", amount: 1 }] }, LOTS, NOW);
      const before = everything(store);
      const used = store.told(NOW);
      const said = tried(store, [go, go, go, day, go]);
      expect(said.moved.rules).toEqual(["tired", "brag"]);
      // What all players share starts from nothing, as in a replay.
      expect(said.progress.counters!.find(({ counter }) => counter === "games")!.value).toBe(3);
      expect(everything(store)).toEqual(before);
      const after = store.told(NOW);
      expect(after.rows_written).toBeGreaterThan(used.rows_written + 50);
      expect({ ...after, rows_written: 0 }).toEqual({ ...used, rows_written: 0 });
    }));

  it("stops at half of the day, by events or by rows, and leaves the rest to real events", () =>
    inside("play-half", (store) => {
      save(store, ALL);
      const event = (key: string, budget: number) => countEvent(store, { player: "real", key, at: NOW, actions: [{ name: "go", amount: 1 }] }, room(budget), NOW);
      event("a", 1e9);
      const before = store.told(NOW);
      expect(before).toMatchObject({ events: 1, refused: {} });
      expect(before.rows_written).toBeGreaterThan(30);
      expect(tried(store, [go], room(1))).toEqual({ refused: "half_used" });
      const byRows = Math.floor(before.rows_written / 15); // The rows are half of what it allows, and one event is far less.
      expect(byRows).toBeGreaterThan(2);
      expect(tried(store, [go], room(byRows))).toEqual({ refused: "half_used" });
      expect(replay(store, setupSchema.parse({ check: true, replay: true }), room(byRows), NOW)).toEqual({ refused: "half_used" });
      // A try that was stopped wrote nothing, and the app reads of no refusal.
      expect(store.told(NOW)).toEqual(before);
      expect(event("b", byRows)).toMatchObject({ duplicate: false });
      expect(tried(store, [go], room(byRows * 3))).toHaveProperty("progress");
    }));

  it("says what the last step moved, and why the rest stood still", () =>
    inside("play-moved", (store) => {
      save(store, ALL);
      const one = tried(store, [go]);
      expect(one.moved).toMatchObject({
        points: expect.arrayContaining([{ currency: "coins", amount: 10, balance: 10, level: null }]),
        levels: [],
        goals: [{ goal: "three", level: 0, reached: false }, { goal: "daily", level: 1, reached: true }, { goal: "all", level: 0, reached: false }],
        streaks: [{ streak: "days", run: 1, was: 0, freezes: 1, had: 1 }, { streak: "weeks", run: 1, was: 0, freezes: 0, had: 0 }],
        counters: [{ counter: "energy", value: 1, was: 2 }, { counter: "games", value: 1, was: 0 }],
        leagues: ["weekly"],
        trials: ["maybe"],
      });
      expect(one.refused).toEqual([{ list: "goals", key: "later", why: "after" }]);

      expect(tried(store, [go, go]).moved.levels).toEqual([{ currency: "xp", level: 2, was: 1 }]);
      const fourth = tried(store, [go, go, go, go]);
      const why = Object.fromEntries(fourth.refused.map((one) => [one.key, one.why]));
      expect(why).toEqual({ days: "counted", weeks: "counted", coins: "day_cap", slow: "wait", full: "most", three: "done", daily: "done", tired: "condition", brag: "once" });
      // Asking why changed no number.
      expect(fourth.progress.currencies.map(({ balance }) => balance)).toEqual([80, 27, 1, 5]);
      expect(tried(store, [{ do: "fail" }]).refused).toEqual([{ list: "currencies", key: "xp", why: "empty" }]);
      expect(tried(store, [go, { do: "fail" }]).moved.points).toEqual([{ currency: "xp", amount: -15, balance: 5, level: 1 }]);

      const unknown = tried(store, [go, { do: "nobody_listens" }]);
      expect(unknown.refused).toEqual([{ list: null, key: "nobody_listens", why: "unheard" }]);
      expect(Object.values(unknown.moved).flat()).toEqual([]);
      expect(unknown.progress).toEqual(one.progress);
    }));

  it("says that a goal of a team did not move because the player is in none", () =>
    inside("play-team-goal", (store) => {
      save(store, { teams: {}, goals: [{ key: "us", title: "Us", for: "team", steps: [{ on: "go", count: 5 }] }] });
      expect(tried(store, [go]).refused).toEqual([{ list: "goals", key: "us", why: "team" }]);
    }));

  it("tells what became of each day of a streak, and what midnight changed", () =>
    inside("play-days", (store) => {
      save(store, { ...ALL, streaks: [...ALL.streaks!, { key: "work", title: "Work", on: "go", days_off: [4] }] });
      const said = tried(store, [day, go, day, day]);
      // On Thursday the player did it, on Friday not.
      expect(said.days).toEqual({ days: ["none", "done", "frozen", "open"], work: ["none", "done", "missed", "open"] });
      expect(said.moved.streaks).toEqual([{ streak: "days", run: 1, was: 1, freezes: 0, had: 1 }, { streak: "work", run: 0, was: 1, freezes: 0, had: 0 }]);
      expect(tried(store, [go, day, day]).days.work).toEqual(["done", "off", "open"]);
      expect(tried(store, [go, day]).moved.counters).toEqual([{ counter: "energy", value: 2, was: 1 }]);
      expect(tried(store, Array.from({ length: 9 }, () => day)).days.days).toHaveLength(7);
    }));

  it("looks before the first step as the page draws it without a call, and its moves have the titles of the rewards", () =>
    inside("play-start", (store) => {
      save(store, { ...ALL, goals: [...ALL.goals!, { key: "many", title: "Many", steps: [{ on: "go", count: 30 }], levels: [10, 30] }] });
      const setup = readSetup(store) as unknown as Rewards;
      const still = tried(store, [{ do: "nobody_listens" }]).progress;
      // The engine says more, such as the dates of a goal. All that the page draws has to be the same.
      expect(still).toMatchObject(JSON.parse(JSON.stringify(startOf(setup, SITE))));

      const moves = movesOf(tried(store, [go, go]), setup).map(({ value, name }) => `${value} ${name}`);
      expect(moves).toEqual(expect.arrayContaining(["+20 XP", "Level 2 XP", "2 of 3 Three", "0 Energy, was 1", "Place 1 Weekly, of 1", "Ran Tired", "On trial Maybe, it would have run"]));
      expect(movesOf(tried(store, [go, { do: "fail" }]), setup)).toEqual([{ id: "currencies-xp", value: "−15", name: "XP" }]);
      expect(movesOf(tried(store, [go, day, day]), setup).map(({ value, name }) => `${value} ${name}`)).toContain("−1 freeze Days: the run goes on");
      expect(movesOf(tried(store, [go, day, day, day]), setup).map(({ value, name }) => `${value} ${name}`)).toContain("0 days Days: a missed day ended it");
    }));

  it("says what a reward does in one line, also for a setup that leaves out what is as usual", () => {
    const full = setupSchema.parse(ALL);
    // A template is written short, and the server fills in the rest: both say the same.
    for (const list of ["streaks", "currencies", "goals", "counters", "leagues"] as const)
      for (const [i, one] of ALL[list]!.entries()) expect((SHORT[list] as (one: unknown) => string)(one), one.key).toBe((SHORT[list] as (one: unknown) => string)(full[list]![i]));
    expect(SHORT.streaks({ key: "s", title: "S", on: "go" })).toBe("One `go` a day keeps it. A missed day ends it.");
    expect(SHORT.streaks(ALL.streaks![0]!)).toBe("One `go` a day keeps it. A missed day takes a freeze, or ends it without one.");
    expect(SHORT.currencies(ALL.currencies![0]!)).toBe("Gives 20 for each `go` and takes 15 for each `fail`.");
    const gives = (...each: [each: number, day_cap?: number][]) => SHORT.currencies({ earn: each.map(([each, day_cap = null], i) => ({ on: "abc"[i]!, each, day_cap, wait_seconds: 0 })) });
    expect(gives([10, 50], [1])).toBe("Gives 10 for each `a`, 50 a day at most, and 1 for each `b`.");
    expect(gives([2], [1])).toBe("Gives 2 for each `a` and 1 for each `b`.");
    expect(gives([-2], [-1])).toBe("Takes 2 for each `a` and 1 for each `b`.");
    expect(gives([2], [1], [1])).toBe("Gives 2 for each `a`, 1 for each `b` and has 1 more action.");
    expect(SHORT.goals(ALL.goals![0]!)).toBe("`go` 3 times. It gives 7 `coins`.");
    expect(SHORT.counters(ALL.counters![0]!)).toBe("From 0 to 2. It gains 1 every 30 minutes.");
    expect(SHORT.counters(ALL.counters![1]!)).toBe("0 or more, one for all players.");
  });

  it("takes 60 steps at most, and only steps that it knows", () => {
    const steps = (n: number) => playSchema.safeParse({ steps: Array.from({ length: n }, () => go) }).success;
    expect([steps(0), steps(1), steps(60), steps(61)]).toEqual([false, true, true, false]);
    for (const bad of [{}, { day: false }, { do: "go", day: true }, { do: "not an action" }, { do: "go", amount: 0 }]) expect(playSchema.safeParse({ steps: [bad] }).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("what a try costs", () => {
  it("does not grow with the teams of the app", () =>
    inside("play-teams", (store) => {
      save(store, { teams: {}, goals: [{ key: "us", title: "Us", for: "team", steps: [{ on: "go", count: 5 }] }] });
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000) INSERT INTO team_goal (team, rule, counts_json, level) SELECT i, (SELECT id FROM rule), '[1]', 0 FROM n");
      store.change(NOW, () => {}); // Those rows are not part of the try.
      const before = store.today(NOW).rows_written;
      tried(store, [go]);
      expect(store.today(NOW).rows_written - before).toBeLessThan(100);
    }));
});

describe("over the route of the pages", () => {
  const ask = api("/api/apps");
  it("plays on a live app and on its test app, for a member, and on nobody else's app", async () => {
    const [ann, bob] = [new Person("ann-plays@scoreroost.test"), new Person("bob-plays@scoreroost.test")];
    for (const one of [ann, bob]) await one.signIn();
    const own = (await ask(ann, "GET", "")).body.workspaces[0].id as string;
    const live = (await ask(ann, "POST", "", { name: "Played", workspace: own })).body.id as string;
    expect((await ask(ann, "POST", `/${live}/setup`, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "go", each: 3 }] }] })).status).toBe(200);
    const test = (await ask(ann, "POST", `/${live}/test`, { test: true })).body.id as string;
    for (const id of [live, test]) {
      expect((await ask(ann, "POST", `/${id}/play`, { steps: [go, day, go] })).body).toMatchObject({ progress: { currencies: [{ currency: "coins", balance: 6 }] }, moved: { points: [{ amount: 3 }] } });
      expect(await ask(bob, "POST", `/${id}/play`, { steps: [go] })).toMatchObject({ status: 404, body: { error: "no_app" } });
      expect((await ask(ann, "GET", `/${id}/events`)).body).toMatchObject({ events: [] });
      expect((await ask(ann, "GET", `/${id}`)).body).toMatchObject({ month_players: 0, today: { events: 0, players: 0 } });
    }
    expect((await ask(ann, "POST", `/${live}/play`, { steps: Array.from({ length: 61 }, () => go) })).status).toBe(400);
    // The longest list that is allowed also fits into the size.
    expect((await ask(ann, "POST", `/${live}/play`, { steps: Array.from({ length: 60 }, () => ({ do: "x".repeat(32), amount: 1e9 })) })).status).toBe(200);

    const { workspace } = (await ask(ann, "GET", `/${live}`)).body;
    const role = (name: string) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace.id, name, Date.now(), "bob-plays@scoreroost.test").run();
    await role("viewer");
    expect(await ask(bob, "POST", `/${live}/play`, { steps: [go] })).toMatchObject({ status: 403, body: { error: "not_allowed" } });
    await role("member");
    expect((await ask(bob, "POST", `/${live}/play`, { steps: [go] })).status).toBe(200);
  });
});
