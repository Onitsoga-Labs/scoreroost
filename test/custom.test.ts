import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { setByCall, setTotal, totals } from "../worker/app-object/counter";
import { readTrials } from "../worker/app-object/custom";
import { addPoints } from "../worker/app-object/currency";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { mergePlayers } from "../worker/app-object/merge";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf } from "../worker/app-object/person";
import { readProgress } from "../worker/app-object/progress";
import { replay } from "../worker/app-object/replay";
import { type SentEvent, countEvent } from "../worker/app-object/score";
import { describeRules, readSetup, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { QUIET_PLAYER_DAYS } from "../worker/end-dates";
import { SETUP_BYTES } from "../worker/numbers";
import { condition, setup as setupSchema } from "../worker/schemas";
import { liveApp, madeStudio, secretFor } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LOTS = room(1e9);

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

type SetupInput = z.input<typeof setupSchema>;
const save = (store: Store, sent: SetupInput) => saveSetup(store, setupSchema.parse(sent), NOW) as any;
const saved = (store: Store, sent: SetupInput) => {
  const said = save(store, sent);
  expect(said).toMatchObject({ saved: true });
  return said;
};

let keys = 0;
/** One event with actions: a name, or a name and an amount. */
const act = (store: Store, player: string, actions: (string | [string, number])[], now = NOW, more: Partial<SentEvent> = {}) => {
  const sent = actions.map((one) => (typeof one === "string" ? { name: one, amount: 1 } : { name: one[0], amount: one[1] }));
  return countEvent(store, { player, key: `k${keys++}`, at: now, actions: sent, ...more }, LOTS, now) as any;
};
const change = (store: Store, player: string, counter: string, how: { add?: number; set?: number }, now = NOW, key = `c${keys++}`) =>
  setByCall(store, player, { counter, ...how }, key, LOTS, now) as any;
const progress = (store: Store, player: string, now = NOW) => readProgress(store, player, 0, now) as any;
const counterOf = (store: Store, player: string, counter: string, now = NOW) => progress(store, player, now).counters.find((one: any) => one.counter === counter);
const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;
const count = (store: Store, table: string) => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]!.n;

const counter = (key: string, more: object = {}) => ({ key, title: key, ...more });
const rule = (key: string, on: string, more: object = {}) => ({ key, title: key, on, do: [{ tell: key }], ...more });

describe("a condition", () => {
  const nested = (levels: number) => {
    let when: unknown = [1, "=", 1];
    for (let i = 1; i < levels; i++) when = { not: when };
    return when;
  };
  const wrong = (when: unknown) => condition.safeParse(when).error?.issues.map(({ message }) => message);

  it("is 5 levels deep and 30 comparisons long at most", () => {
    expect(wrong(nested(5))).toBeUndefined();
    expect(wrong(nested(6))).toEqual(["A condition can be 5 levels deep at most."]);
    expect(wrong({ all: Array(30).fill([1, "=", 1]) })).toBeUndefined();
    expect(wrong({ any: [{ all: Array(30).fill([1, "=", 1]) }, [1, "=", 1]] })).toEqual(["A condition can have 30 comparisons at most."]);
  });

  it("of 10,000 levels is refused, and fills no stack", () => {
    expect(wrong(nested(10_000))).toEqual(["A condition can be 5 levels deep at most."]);
    let lists: unknown = [1, "=", 1];
    for (let i = 0; i < 10_000; i++) lists = { all: [lists] };
    expect(wrong(lists)).toEqual(["A condition can be 5 levels deep at most."]);
    expect(setupSchema.safeParse({ rules: [rule("deep", "go", { when: nested(10_000) })] }).success).toBe(false);
  });

  it("takes a comparison, all, any and not, and nothing else", () => {
    for (const when of [["amount", ">=", 3], ["counter.a", "!=", "balance.b"], { not: { any: [["level.a", "<", 2], ["streak.a", ">", 0], ["goal.a", "<=", 1], ["tier.a", "=", 1]] } }]) expect(wrong(when)).toBeUndefined();
    for (const when of [
      [1, "==", 1],
      ["counter.a", ">"],
      ["counter.a", ">", 1, 2],
      ["counter.a; DROP TABLE player", "=", 1],
      ["constructor", "=", 1],
      [1.5, "=", 1],
      { all: [] },
      { all: [[1, "=", 1]], any: [[1, "=", 1]] },
      { none: [[1, "=", 1]] },
      "1 = 1",
      null,
    ]) {
      expect(wrong(when), JSON.stringify(when)).toBeDefined();
    }
  });

  it("of an effect takes one thing with its number", () => {
    const fits = (effect: object) => setupSchema.safeParse({ rules: [rule("r", "go", { do: [effect] })] }).success;
    for (const effect of [{ add: "a", amount: -2 }, { add: "a", amount: "amount" }, { set: "a", to: 0 }, { act: "b", amount: 2 }, { tell: "chest" }]) expect(fits(effect)).toBe(true);
    for (const effect of [{}, { add: "a" }, { set: "a", amount: 1 }, { tell: "x", amount: 1 }, { add: "a", amount: 1, tell: "x" }, { act: "b", amount: 0 }, { act: "b", amount: -1 }, { add: "a", amount: "all" }]) {
      expect(fits(effect), JSON.stringify(effect)).toBe(false);
    }
    expect(setupSchema.safeParse({ rules: [rule("r", "go", { do: Array(6).fill({ tell: "a" }) })] }).success).toBe(false);
    expect(setupSchema.safeParse({ counters: [counter("a", { start: 5, most: 4 })] }).success).toBe(false);
    expect(setupSchema.safeParse({ counters: [counter("a", { least: 1 })] }).success).toBe(false);
  });
});

describe("the setup of counters and rules", () => {
  it("refuses a name that the app does not have after the save, and saves nothing", () =>
    inside("names", (store) => {
      const bad = (more: object, name: string) => {
        expect(save(store, { currencies: [{ key: "coins", title: "Coins" }], rules: [rule("r", "go", more)] })).toEqual({ refused: "unknown_name", rule: "r", name });
      };
      for (const kind of ["counter", "balance", "level", "streak", "goal", "tier"]) bad({ when: [1, "=", `${kind}.nope`] }, `${kind}.nope`);
      // A currency without levels has no level to read.
      bad({ when: ["level.coins", ">", 1] }, "level.coins");
      bad({ do: [{ add: "nope", amount: 1 }] }, "counter.nope");
      bad({ do: [{ set: "nope", to: 1 }] }, "counter.nope");
      expect([count(store, "mechanic"), count(store, "rule")]).toEqual([0, 0]);

      // What the same save makes counts, and an action needs no name.
      saved(store, {
        counters: [counter("a")],
        currencies: [{ key: "xp", title: "XP", levels: { first: 10 } }],
        streaks: [{ key: "days", title: "Days", on: "go" }],
        goals: [{ key: "g", title: "g", steps: [{ on: "go", count: 1 }] }],
        leagues: [{ key: "week", title: "Week", on: "go", tiers: ["One"] }],
        rules: [rule("r", "go", { when: { all: [["counter.a", "=", "balance.xp"], ["level.xp", ">", "streak.days"], ["goal.g", "<", "tier.week"]] }, do: [{ act: "anything", amount: 1 }] })],
      });
    }));

  it("says in words what starts a rule, when it runs and what it does, also with a counter that is off", () =>
    inside("words", (store) => {
      const said = saved(store, {
        counters: [counter("energy", { most: 5, start: 5, refill: { amount: 1, every_seconds: 1800 } }), counter("old", { off: true }), counter("heat", { for: "everyone", resets: "week", secret: true, refill: { amount: -2, every_seconds: 45 } })],
        rules: [
          rule("play", "play", {
            when: { all: [["amount", ">=", 3], { any: [["counter.energy", ">", 0], { not: ["counter.old", "=", 1000] }] }] },
            once: "day",
            trial: true,
            do: [{ add: "energy", amount: -1 }, { add: "old", amount: "amount" }, { set: "heat", to: 0 }, { act: "spent", amount: 2 }, { tell: "chest" }],
          }),
          rule("plain", "win", { off: true, do: [{ add: "heat", amount: 1 }] }),
        ],
      });
      expect(said.counters.map((one: any) => one.reads)).toEqual([
        "A whole number for each player. It starts at 5 and can go from 0 to 5. It gains 1 every 30 minutes until it's full. The clock starts when something is taken from a full counter. Only a rule or your server can change it.",
        "A whole number for each player. It starts at 0 and never goes below 0. Only a rule or your server can change it. It's off: it keeps its last value, nothing changes it, and it isn't shown in a player's progress.",
        "A whole number that all players share. It starts at 0 and never goes below 0. It loses 2 every 45 seconds until it reaches 0. The clock starts when it goes above 0. It resets to 0 every Monday at 00:00 UTC. Only a rule or your server can change it. It isn't shown on a player's own page.",
      ]);
      expect(said.rules.map((one: any) => one.reads)).toEqual([
        "On each `play`, if the action's `amount` is at least 3 and (the counter `energy` is more than 0 or it's not true that the counter `old` (it's off and keeps its last value) is 1,000), it takes 1 from the counter `energy`, adds the action's `amount` to the counter `old` (it's off, so nothing changes), sets the counter `heat` to 0, counts `spent` with an amount of 2 and sends your server `chest` in a `rule.tell` webhook. It does this no more than once a day for each player, and a day starts at 00:00 UTC. An action that it counts doesn't trigger other rules. It's on trial: it does none of this yet, and `GET /v1/trials` counts how often it would have.",
        "On each `win`, it adds 1 to the counter `heat`. It's off, so it doesn't run.",
      ]);
      expect(describeRules(store).rules[0]).toMatchObject({ key: "play", held: false, tried: null });
    }));

  it("takes 20 rules on one action at most, and an event starts 20 at most", () =>
    inside("twenty", (store) => {
      const rules = (on: string, n: number) => Array.from({ length: n }, (_, i) => rule(`${on}-${i}`, on));
      expect(save(store, { rules: rules("a", 21) })).toEqual({ refused: "too_many_rules" });
      // One that is off starts nothing.
      saved(store, { rules: [...rules("a", 20), rule("spare", "a", { off: true })] });
      saved(store, { rules: rules("b", 1) });
      expect(act(store, "p", ["a"]).rules).toHaveLength(20);
      // Nothing of the event is kept, and no player is made. It has its line in the log, as every refused event.
      const before = ["event_key", "player"].map((table) => count(store, table));
      expect(act(store, "new", ["a", "b"])).toEqual({ refused: "too_many_rules" });
      expect(["event_key", "player"].map((table) => count(store, table))).toEqual(before);
      expect(act(store, "p", ["b", "other"]).rules).toEqual(["b-0"]);
    }));

  it("lets a counter change until a player has a value, and then not what gives the number its meaning", () =>
    inside("held", (store) => {
      saved(store, { counters: [counter("a")] });
      saved(store, { counters: [counter("a", { for: "everyone", resets: "day" })] });
      saved(store, { counters: [counter("a")] });
      act(store, "p", ["go"]);
      change(store, "p", "a", { add: 1 });
      expect(save(store, { counters: [counter("a", { resets: "day" })] })).toEqual({ refused: "setup_in_use", counter: "a", fields: ["resets"] });
      saved(store, { counters: [counter("a", { most: 10, secret: true, title: "A" })] });
    }));
});

describe("the public mark of a counter", () => {
  const shared = (more: object = {}) => ({ counters: [counter("pot", { for: "everyone", ...more })] });
  const isOpen = (store: Store) => readSetup(store).counters[0]!.public;

  it("fits only one that all players share and that is not secret", () => {
    const fits = (more: object) => setupSchema.safeParse({ counters: [counter("a", more)] }).success;
    expect([{ for: "everyone", public: true }, { public: false }, { for: "everyone", secret: true, public: false }].map(fits)).toEqual([true, true, true]);
    expect([{ public: true }, { for: "player", public: true }, { for: "everyone", secret: true, public: true }].map(fits)).toEqual([false, false, false]);
  });

  it("is off until it is set, stays when it is left out, and goes when the counter becomes secret", () =>
    inside("mark", (store) => {
      saved(store, shared());
      expect(isOpen(store)).toBe(false);
      expect(saved(store, { counters: readSetup(store).counters }).counters).toMatchObject([{ result: "same" }]);
      expect(saved(store, shared({ public: true })).counters).toMatchObject([{ result: "changed" }]);
      expect(saved(store, shared()).counters).toMatchObject([{ result: "same" }]);
      expect(saved(store, { ...shared(), complete: true }).counters).toMatchObject([{ result: "same" }]);
      expect(isOpen(store)).toBe(true);
      saved(store, shared({ secret: true }));
      expect(isOpen(store)).toBe(false);
      saved(store, shared());
      expect(isOpen(store)).toBe(false);
    }));

  it("lets a total over the budget be set by nobody", () =>
    inside("total-budget", (store) => {
      saved(store, shared());
      expect(setTotal(store, { counter: "pot", set: 5 }, room(0), NOW)).toMatchObject({ refused: "over_budget" });
      expect(count(store, "counter")).toBe(0);
      const before = store.today(NOW).events;
      expect(setTotal(store, { counter: "pot", set: 5 }, LOTS, NOW)).toEqual({ counter: "pot", value: 5 });
      expect(store.today(NOW).events).toBe(before + 1);
    }));

  it("of a daily total shows today's number only", () =>
    inside("total-day", (store) => {
      saved(store, { ...shared({ resets: "day", public: true }), rules: [rule("r", "go", { do: [{ add: "pot", amount: 1 }] })] });
      act(store, "a", ["go"]);
      act(store, "b", ["go"]);
      expect(totals(store, NOW, true)).toMatchObject([{ value: 2 }]);
      expect(totals(store, NOW + DAY, true)).toMatchObject([{ value: 0 }]);
    }));
});

describe("a counter", () => {
  const setup: SetupInput = {
    counters: [
      counter("energy", { start: 5, most: 5, refill: { amount: 1, every_seconds: 600 } }),
      counter("food", { start: 100, refill: { amount: -10, every_seconds: 60 } }),
      counter("plain", { least: -5, most: 5 }),
    ],
  };

  it("starts to refill when something is taken from a full one, and counts at exactly the moment", () =>
    inside("refill", (store) => {
      saved(store, setup);
      act(store, "p", ["go"]);
      expect(counterOf(store, "p", "energy")).toEqual({ counter: "energy", title: "energy", description: null, icon: "https://scoreroost.test/icons/gauge.svg", banner: null, value: 5, least: 0, most: 5, next_at: null });
      // Long after the first event: a full counter has no clock yet.
      const taken = NOW + 7 * HOUR + 1234;
      expect(change(store, "p", "energy", { add: -3 }, taken)).toEqual({ duplicate: false, counter: "energy", value: 2 });
      expect(counterOf(store, "p", "energy", taken + 10 * MINUTE - 1)).toMatchObject({ value: 2, next_at: new Date(taken + 10 * MINUTE).toISOString() });
      expect(counterOf(store, "p", "energy", taken + 10 * MINUTE)).toMatchObject({ value: 3, next_at: new Date(taken + 20 * MINUTE).toISOString() });
      // A change between two refills does not start the wait again.
      expect(change(store, "p", "energy", { add: -1 }, taken + 15 * MINUTE)).toMatchObject({ value: 2 });
      expect(counterOf(store, "p", "energy", taken + 20 * MINUTE)).toMatchObject({ value: 3 });
      // A read never writes.
      const rows = store.all("SELECT * FROM counter");
      const written = store.today(taken).rows_written;
      expect(counterOf(store, "p", "energy", taken + DAY)).toMatchObject({ value: 5, next_at: null });
      expect(store.all("SELECT * FROM counter")).toEqual(rows);
      expect(store.today(taken).rows_written).toBe(written);
      // Full again, so the next one that is taken starts a new wait.
      change(store, "p", "energy", { add: -1 }, taken + DAY + 1);
      expect(counterOf(store, "p", "energy", taken + DAY + 1)).toMatchObject({ value: 4, next_at: new Date(taken + DAY + 1 + 10 * MINUTE).toISOString() });
    }));

  it("wears down with a negative amount, to its least and no further", () =>
    inside("wear", (store) => {
      saved(store, setup);
      act(store, "p", ["go"]);
      // Nothing is kept yet, so it stands at its start.
      expect(counterOf(store, "p", "food", NOW + DAY)).toMatchObject({ value: 100, next_at: null });
      change(store, "p", "food", { set: 30 });
      expect(counterOf(store, "p", "food", NOW + 2 * MINUTE)).toMatchObject({ value: 10, next_at: new Date(NOW + 3 * MINUTE).toISOString() });
      expect(counterOf(store, "p", "food", NOW + HOUR)).toMatchObject({ value: 0, next_at: null });
      // The clock of the wear starts when it leaves the bottom.
      change(store, "p", "food", { add: 25 }, NOW + HOUR);
      expect(counterOf(store, "p", "food", NOW + HOUR + 59_999)).toMatchObject({ value: 25 });
    }));

  it("stops at its least and its most, also at a most that was lowered", () =>
    inside("bounds", (store) => {
      saved(store, setup);
      act(store, "p", ["go"]);
      expect(change(store, "p", "plain", { add: 1e15 })).toMatchObject({ value: 5 });
      expect(change(store, "p", "plain", { set: -1e15 })).toMatchObject({ value: -5 });
      change(store, "p", "plain", { set: 5 });
      saved(store, { counters: [counter("plain", { least: -5, most: 3 })] });
      expect(counterOf(store, "p", "plain")).toMatchObject({ value: 3 });
      expect(change(store, "p", "plain", { add: -1 })).toMatchObject({ value: 2 });
      // Also below a least that was raised.
      saved(store, { counters: [counter("plain", { start: 4, least: 4, most: 5 })] });
      expect(counterOf(store, "p", "plain")).toMatchObject({ value: 4 });
    }));

  it("goes back to its start on a new day, week or month, by UTC", () =>
    inside("resets", (store) => {
      const resets = ["day", "week", "month"] as const;
      saved(store, { counters: resets.map((every) => counter(every, { resets: every })) });
      act(store, "p", ["go"]);
      for (const every of resets) change(store, "p", every, { add: 7 });
      const at = (date: string) => resets.map((every) => counterOf(store, "p", every, Date.parse(date)).value);
      expect(at("2026-12-23T23:59:59.999Z")).toEqual([7, 7, 7]);
      expect(at("2026-12-24T00:00:00Z")).toEqual([0, 7, 7]);
      expect(at("2026-12-28T00:00:00Z")).toEqual([0, 0, 7]); // A Monday.
      expect(at("2027-01-01T00:00:00Z")).toEqual([0, 0, 0]);
      expect(change(store, "p", "day", { add: 1 }, NOW + DAY)).toMatchObject({ value: 1 });
    }));

  it("for everyone is one number, and keeps its value when it is off", () =>
    inside("everyone", (store) => {
      saved(store, { counters: [counter("pot", { for: "everyone" })] });
      act(store, "a", ["go"]);
      act(store, "b", ["go"]);
      change(store, "a", "pot", { add: 2 });
      change(store, "b", "pot", { add: 3 });
      expect(counterOf(store, "a", "pot")).toMatchObject({ value: 5 });
      expect(store.all("SELECT player, value FROM counter")).toEqual([{ player: 0, value: 5 }]);
      saved(store, { counters: [counter("pot", { for: "everyone", off: true })], rules: [rule("read", "look", { when: ["counter.pot", "=", 5], do: [{ add: "pot", amount: 1 }] })] });
      expect(progress(store, "a").counters).toBeUndefined();
      // A rule reads its last value, and nothing changes it.
      expect(act(store, "a", ["look"])).toMatchObject({ rules: ["read"], counters: [] });
      expect(change(store, "a", "pot", { add: 1 })).toEqual({ refused: "unknown_counter" });
    }));

  it("is changed by a call once for a key, and makes no player", () =>
    inside("call", (store) => {
      saved(store, { counters: [counter("a")] });
      expect(change(store, "nobody", "a", { add: 1 })).toEqual({ refused: "no_player" });
      expect(count(store, "player")).toBe(0);
      act(store, "p", ["go"]);
      expect(change(store, "p", "a", { add: 2 }, NOW, "once")).toEqual({ duplicate: false, counter: "a", value: 2 });
      expect(change(store, "p", "a", { add: 2 }, NOW, "once")).toEqual({ duplicate: true });
      expect(counterOf(store, "p", "a")).toMatchObject({ value: 2 });
      // A refused call keeps no key.
      expect(change(store, "p", "b", { add: 1 }, NOW, "later")).toEqual({ refused: "unknown_counter" });
      expect(change(store, "p", "a", { add: 1 }, NOW, "later")).toMatchObject({ value: 3 });
      expect(setByCall(store, "p", { counter: "a", add: 1 }, "over", room(0), NOW)).toMatchObject({ refused: "over_budget" });
    }));
});

describe("a rule", () => {
  it("reads what its action did before it, and what the rules before it did", () =>
    inside("order", (store) => {
      saved(store, {
        counters: [counter("seen"), counter("twice")],
        currencies: [{ key: "xp", title: "XP", levels: { first: 10 }, earn: [{ on: "go", each: 10 }] }],
        streaks: [{ key: "days", title: "Days", on: "go" }],
        goals: [{ key: "g", title: "g", steps: [{ on: "go", count: 1 }] }],
        leagues: [{ key: "week", title: "Week", on: "go", tiers: ["One"] }],
        rules: [
          rule("first", "go", { when: { all: [["balance.xp", "=", 10], ["level.xp", "=", 2], ["streak.days", "=", 1], ["goal.g", "=", 1], ["tier.week", "=", 1], ["amount", "=", 1]] }, do: [{ add: "seen", amount: 1 }] }),
          rule("second", "go", { when: ["counter.seen", "=", 1], do: [{ add: "twice", amount: 2 }] }),
          rule("not", "go", { when: ["counter.seen", "!=", 1] }),
        ],
      });
      expect(act(store, "p", ["go"])).toMatchObject({ rules: ["first", "second"], trials: [], acts: [], counters: [{ counter: "seen", value: 1 }, { counter: "twice", value: 2 }] });
    }));

  it("says nothing in an app without counters and rules", () =>
    inside("silent", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go" }] });
      expect(Object.keys(act(store, "p", ["go"]))).toEqual(["duplicate", "scores", "streaks", "points", "goals"]);
    }));

  it("acts as an event does for streaks, currencies and goals, and starts no rule", () =>
    inside("act", (store) => {
      saved(store, {
        counters: [counter("ran")],
        streaks: [{ key: "days", title: "Days", on: "b" }],
        currencies: [{ key: "coins", title: "Coins", earn: [{ on: "b", each: 5 }] }],
        goals: [{ key: "three-a", title: "a", steps: [{ on: "a", count: 4 }] }, { key: "bs", title: "b", steps: [{ on: "b", count: 2 }] }],
        rules: [
          // A rule on `a` that acts `a`.
          rule("echo", "a", { do: [{ add: "ran", amount: 1 }, { act: "a", amount: 1 }] }),
          rule("over", "a", { do: [{ act: "b", amount: "amount" }] }),
          rule("never", "b", { do: [{ add: "ran", amount: 100 }] }),
        ],
      });
      const said = act(store, "p", [["a", 2]]);
      expect(said).toMatchObject({
        rules: ["echo", "over"],
        acts: [{ action: "a", amount: 1 }, { action: "b", amount: 2 }],
        counters: [{ counter: "ran", value: 1 }],
        streaks: [{ streak: "days", run: 1 }],
        points: [{ currency: "coins", amount: 10, balance: 10 }],
        goals: [{ goal: "bs", level: 1 }],
      });
      expect(progress(store, "p").goals[0]).toMatchObject({ steps: [{ count: 3 }], done: false });
    }));

  it("runs once a day, a week or ever for each player, by our clock", () =>
    inside("once", (store) => {
      saved(store, { rules: ["day", "week", "ever"].map((once) => rule(once, "go", { once })) });
      const ran = (player: string, date: string) => act(store, player, ["go"], Date.parse(date)).rules;
      expect(ran("p", "2026-12-23T12:00:00Z")).toEqual(["day", "week", "ever"]);
      expect(ran("p", "2026-12-23T23:59:59Z")).toEqual([]);
      expect(ran("q", "2026-12-23T23:59:59Z")).toEqual(["day", "week", "ever"]);
      expect(ran("p", "2026-12-24T00:00:00Z")).toEqual(["day"]);
      expect(ran("p", "2026-12-28T00:00:00Z")).toEqual(["day", "week"]);
    }));

  it("on trial only counts, and then still has its real run", () =>
    inside("trial", (store) => {
      const rules = (trial: boolean) => [
        rule("always", "go", { trial, do: [{ add: "a", amount: 1 }, { act: "other", amount: 1 }, { tell: "x" }] }),
        rule("ever", "go", { trial, once: "ever" }),
        rule("never", "go", { trial, when: ["counter.a", ">", 99] }),
      ];
      saveEndpoint(store, { url: "https://game.example/hook", events: ["rule.tell"], off: false });
      saved(store, { counters: [counter("a")], goals: [{ key: "o", title: "o", steps: [{ on: "other", count: 1 }] }], rules: rules(true) });
      expect(act(store, "p", ["go"])).toMatchObject({ rules: [], trials: ["always", "ever"], acts: [], counters: [], goals: [] });
      expect(act(store, "p", ["go"], NOW + HOUR)).toMatchObject({ trials: ["always"] });
      expect(readTrials(store)).toEqual([
        { rule: "always", title: "always", times: 2, last_at: new Date(NOW + HOUR).toISOString() },
        { rule: "ever", title: "ever", times: 1, last_at: new Date(NOW).toISOString() },
      ]);
      expect([count(store, "counter"), count(store, "outbox")]).toEqual([0, 0]);
      expect(describeRules(store).rules.map(({ held, tried }) => [held, tried?.times])).toEqual([[true, 2], [true, 1], [false, undefined]]);
      saved(store, { rules: rules(false) });
      expect(act(store, "p", ["go"])).toMatchObject({ rules: ["always", "ever"], trials: [] });
      expect(act(store, "p", ["go"])).toMatchObject({ rules: ["always"] });
    }));

  it("does not run a second time after a while on trial", () =>
    inside("trial-between", (store) => {
      const rules = (trial: boolean) => ["ever", "week", "day"].map((once) => rule(once, "go", { trial, once, do: [{ add: "a", amount: 1 }] }));
      saved(store, { counters: [counter("a")], rules: rules(false) });
      expect(act(store, "p", ["go"]).rules).toEqual(["ever", "week", "day"]);
      saved(store, { rules: rules(true) });
      expect(act(store, "p", ["go"])).toMatchObject({ rules: [], trials: [] });
      // The next day is a new one for one of the three.
      expect(act(store, "p", ["go"], NOW + DAY)).toMatchObject({ rules: [], trials: ["day"] });
      saved(store, { rules: rules(false) });
      expect(act(store, "p", ["go"], NOW + DAY)).toMatchObject({ rules: ["day"], trials: [] });
      expect(counterOf(store, "p", "a", NOW + DAY).value).toBe(4);
    }));

  it("tells the developer's server what happened", () =>
    inside("tell", (store) => {
      saveEndpoint(store, { url: "https://game.example/hook", events: ["rule.tell"], off: false });
      saved(store, { rules: [rule("chest", "open", { title: "A chest", do: [{ tell: "rare_chest" }] })] });
      act(store, "u_1", [["open", 3]]);
      const [{ body }] = store.all<{ body: string }>("SELECT body FROM outbox") as [{ body: string }];
      expect(JSON.parse(body)).toEqual({ type: "rule.tell", created_at: new Date(NOW).toISOString(), data: { rule: "chest", title: "A chest", tell: "rare_chest", player: "u_1", amount: 3 } });
      // A message that names the player goes with them.
      erase(store, "u_1", NOW + 1, LOTS, NOW);
      expect(count(store, "outbox")).toBe(0);
    }));
});

describe("what it costs", () => {
  const rows = (store: Store, send: () => unknown) => {
    const before = store.today(NOW).rows_written;
    send();
    return store.today(NOW).rows_written - before;
  };

  it("writes nothing more for an event without actions", async () => {
    const run = (name: string, setup: SetupInput) =>
      inside(name, (store) => {
        saved(store, { boards: [{ key: "b", title: "B", mode: "best" }], ...setup });
        const scored = (player: string) => countEvent(store, { player, key: `k${keys++}`, at: NOW, scores: [{ board: "b", score: 1 }] }, LOTS, NOW);
        return [rows(store, () => scored("a")), rows(store, () => scored("b"))];
      });
    expect(await run("free-set-up", { counters: [counter("a")], rules: [rule("r", "go")] })).toEqual(await run("free-plain", {}));
  });

  it("writes few rows with one counter and two rules", () =>
    inside("rows-rules", (store) => {
      saved(store, {
        counters: [counter("energy", { start: 100, most: 100, refill: { amount: 1, every_seconds: 60 } })],
        rules: [rule("spend", "play", { do: [{ add: "energy", amount: -1 }] }), rule("low", "play", { when: ["counter.energy", "<", 0], do: [{ add: "energy", amount: 1 }] })],
      });
      // A new player, the same player again, and an action that nothing listens to.
      const cost = (action: string) => rows(store, () => act(store, "p", [action]));
      expect([cost("play"), cost("play"), cost("nothing")]).toEqual([8, 4, 3]);
    }));

  it("takes little time with 20 rules of 30 comparisons", () =>
    inside("slow", (store) => {
      const counters = Array.from({ length: 20 }, (_, i) => counter(`c${i}`));
      const when = { all: Array.from({ length: 30 }, (_, i) => [`counter.c${i % 20}`, ">=", 0]) };
      saved(store, { counters, rules: Array.from({ length: 20 }, (_, i) => rule(`r${i}`, "go", { when, do: [{ add: `c${i}`, amount: 1 }] })) });
      act(store, "p", ["go"]);
      const runs = 50;
      const start = performance.now();
      for (let i = 0; i < runs; i++) expect(act(store, "p", ["go"]).rules).toHaveLength(20);
      const each = (performance.now() - start) / runs;
      console.log(`20 rules of 30 comparisons: ${each.toFixed(2)} ms an event, over ${runs} events`);
      // A wide limit: a shared machine is slower than the number above.
      expect(each).toBeLessThan(50);
    }));
});

const EVERYTHING: SetupInput = {
  counters: [counter("a"), counter("energy", { start: 5, most: 5, refill: { amount: 1, every_seconds: 600 } }), counter("pot", { for: "everyone" })],
  rules: [
    rule("real", "go", { once: "ever", do: [{ add: "a", amount: 1 }, { add: "energy", amount: -1 }, { add: "pot", amount: 1 }] }),
    rule("test", "go", { once: "day", trial: true }),
  ],
};
const TABLES = ["counter", "ran"];
const of = (store: Store, table: string, player: number) => store.all(`SELECT * FROM ${table} WHERE player = ?`, player);
/** Two players who both have everything. */
const seeded = (store: Store) => {
  saved(store, EVERYTHING);
  act(store, "gone", ["go"]);
  act(store, "stays", ["go"]);
  return [numberOf(store, "gone"), numberOf(store, "stays")] as const;
};

describe("a refill of a counter that is in use", () => {
  const rep = (more: object = {}) => ({ counters: [counter("rep", { start: 500, most: 1000, ...more })] });
  const wears = { refill: { amount: -1, every_seconds: 3600 } };
  const LATER = NOW + 60 * DAY;
  afterEach(() => vi.restoreAllMocks());
  const put = (store: Store, sent: SetupInput, now: number) => {
    vi.spyOn(store, "now").mockReturnValue(now);
    expect(saveSetup(store, setupSchema.parse(sent), now)).toMatchObject({ saved: true });
  };
  /** A player who moved it once, at the start. */
  const moved = (store: Store, more: object = {}) => {
    put(store, rep(more), NOW);
    act(store, "p", ["idle"]);
    expect(setByCall(store, "p", { counter: "rep", set: 400 }, "set", LOTS, NOW)).toMatchObject({ value: 400 });
  };
  const value = (store: Store, now: number) => counterOf(store, "p", "rep", now)?.value;

  it("counts from the save that added it, also after another save", () =>
    inside("refill-later", (store) => {
      moved(store);
      put(store, rep(wears), LATER);
      expect([LATER, LATER + HOUR - 1, LATER + HOUR, LATER + 10 * HOUR].map((now) => value(store, now))).toEqual([400, 400, 399, 390]);
      put(store, rep({ ...wears, title: "Other" }), LATER + 5 * HOUR);
      expect(value(store, LATER + 10 * HOUR)).toBe(390);
      // After a change it counts from the last step, as always.
      expect(setByCall(store, "p", { counter: "rep", add: 10 }, "add", LOTS, LATER + 10 * HOUR)).toMatchObject({ value: 400 });
      expect(value(store, LATER + 11 * HOUR)).toBe(399);
    }));

  it("does not count the time in which the counter was off", () =>
    inside("refill-off", (store) => {
      moved(store, wears);
      put(store, { complete: true }, NOW + 1);
      put(store, rep(wears), LATER);
      expect([LATER, LATER + HOUR].map((now) => value(store, now))).toEqual([400, 399]);
    }));

  const energy = (more: object = {}) => ({ counters: [counter("rep", { start: 100, most: 100, refill: { amount: 1, every_seconds: 60 }, ...more })] });
  const spent = (store: Store, set = 0) => {
    put(store, energy(), NOW);
    act(store, "p", ["idle"]);
    expect(setByCall(store, "p", { counter: "rep", set }, "spend", LOTS, NOW)).toMatchObject({ value: set });
  };

  it("keeps what was gained before the counter was off, also when that was a mistake of 5 seconds", () =>
    inside("refill-undo", (store) => {
      spent(store);
      const day = NOW + 3 * DAY;
      expect(value(store, day)).toBe(100);
      put(store, energy({ off: true }), day);
      put(store, energy(), day + 5000);
      expect(value(store, day + 5000)).toBe(100);
    }));

  it("leaves out each time in which the counter was off, for values from before and between them", async () => {
    const lines = await inside("refill-pauses", (store) => {
      const at = (minutes: number) => NOW + minutes * MINUTE;
      spent(store);
      put(store, energy({ off: true }), at(10));
      put(store, energy(), at(1000));
      expect([at(1000), at(1005)].map((now) => value(store, now))).toEqual([10, 15]);
      act(store, "q", ["idle"], at(1005));
      expect(setByCall(store, "q", { counter: "rep", set: 50 }, "q", LOTS, at(1005))).toMatchObject({ value: 50 });
      put(store, { complete: true }, at(1005.5)); // A file that leaves it out turns it off too, here in the middle of a minute.
      put(store, energy(), at(3000));
      expect([at(3000), at(3000.4), at(3000.5), at(3002.5)].map((now) => [value(store, now), counterOf(store, "q", "rep", now)?.value])).toEqual([[15, 50], [15, 50], [16, 51], [18, 53]]);
      // The next gain is due when the rest of that minute is over, also after a change that keeps the clock.
      expect(counterOf(store, "p", "rep", at(3000)).next_at).toBe(new Date(at(3000.5)).toISOString());
      expect(setByCall(store, "p", { counter: "rep", add: -5 }, "less", LOTS, at(3000))).toMatchObject({ value: 10 });
      expect([at(3000.4), at(3000.5)].map((now) => value(store, now))).toEqual([10, 11]);
      put(store, energy({ off: true }), at(3010.5));
      return exportPart(store, null).lines;
    });
    // A copy of a counter that is off knows all of it.
    await inside("refill-pauses-copy", (store) => {
      restorePart(store, lines, NOW + 5000 * MINUTE);
      expect(JSON.stringify(readSetup(store))).not.toMatch(/off_at|pauses/);
      put(store, energy(), NOW + 5000 * MINUTE);
      expect(["p", "q"].map((player) => counterOf(store, player, "rep", NOW + 5000 * MINUTE).value)).toEqual([21, 61]);
    });
  });

  it("keeps its moment in a copy of the app, and says it to nobody else", async () => {
    const lines = await inside("refill-copy", (store) => {
      moved(store);
      put(store, rep(wears), LATER);
      expect(JSON.stringify([readSetup(store), describeRules(store)])).not.toContain("refill_from");
      return exportPart(store, null).lines;
    });
    await inside("refill-restore", (store) => {
      restorePart(store, lines, LATER);
      expect([LATER, LATER + HOUR].map((now) => value(store, now))).toEqual([400, 399]);
    });
  });

  it("works from the first event on for the made-up players of a replay, who have no value from before", () =>
    inside("refill-replay", (store) => {
      const setup = (refill: object | null) => ({
        counters: [counter("rep", { start: 5, most: 5, refill })],
        currencies: [{ key: "xp", title: "XP" }],
        rules: [rule("take", "go", { when: ["counter.rep", "=", 5], do: [{ add: "rep", amount: -1 }, { points: "xp", amount: 1 }] })],
      });
      put(store, setup(null), NOW);
      for (const hour of [0, 2, 4]) act(store, "p", ["go"], NOW + hour * HOUR);
      vi.spyOn(store, "now").mockReturnValue(NOW + 5 * HOUR);
      const draft = setupSchema.parse({ ...setup({ amount: 1, every_seconds: 3600 }), check: true });
      const said = replay(store, draft, LOTS, NOW + 5 * HOUR) as any;
      expect([said.replay.now.points, said.replay.then.points]).toMatchObject([[{ amount: 1 }], [{ amount: 3 }]]);
    }));
});

describe("the data of a player", () => {
  it("is in their copy, and goes when they are deleted or quiet, while the shared number stays", () =>
    inside("delete", (store) => {
      const [gone, stays] = seeded(store);
      for (const table of TABLES) expect(of(store, table, gone).length).toBeGreaterThan(0);
      expect(copyOf(store, "gone")).toMatchObject({
        counters: [{ counter: "a", value: 1 }, { counter: "energy", value: 4 }],
        ran: [{ rule: "real", at: new Date(NOW).toISOString() }, { rule: "test", trial: true }],
      });
      const kept = TABLES.map((table) => of(store, table, stays));
      expect(erase(store, "gone", NOW + 1, LOTS, NOW)).toMatchObject({ deleted: true });
      for (const table of TABLES) expect(of(store, table, gone)).toEqual([]);
      expect(TABLES.map((table) => of(store, table, stays))).toEqual(kept);
      clean(store, NOW + (QUIET_PLAYER_DAYS + 1) * DAY);
      expect(of(store, "ran", stays)).toEqual([]);
      expect(store.all("SELECT player, value FROM counter")).toEqual([{ player: 0, value: 2 }]);
      expect(readTrials(store)).toMatchObject([{ rule: "test", times: 2 }]);
    }));

  it("comes back from a copy of the app, and the same piece twice changes nothing", async () => {
    const picture = (store: Store) => [
      readSetup(store),
      ...["gone", "stays"].map((player) => {
        const { counters, ran } = copyOf(store, player) as any;
        return { counters, ran, progress: progress(store, player).counters };
      }),
      store.all("SELECT value, at FROM counter WHERE player = 0"),
      readTrials(store),
    ];
    const { lines, was } = await inside("copy-from", (store) => {
      seeded(store);
      const lines: string[] = [];
      let next: string | null = null;
      do {
        const part = exportPart(store, next, { players: 1, keys: 2, bytes: 100, deleted: 10 });
        lines.push(...part.lines);
        next = part.next;
      } while (next !== null);
      return { lines, was: picture(store) };
    });
    // Each of the three counters and two rules once, although the export came in pieces.
    expect(lines.filter((line) => /^\{"(counter|rule)":/.test(line))).toHaveLength(5);
    await inside("copy-to", (store) => {
      restorePart(store, lines, NOW);
      expect(picture(store)).toEqual(was);
      restorePart(store, lines, NOW);
      expect(picture(store)).toEqual(was);
    });
  });

  it("of a guest goes to the player, and two that both have are added up only when asked", () =>
    inside("merge", (store) => {
      saved(store, EVERYTHING);
      act(store, "guest", ["go"], NOW, { guest: true });
      act(store, "other", ["idle"], NOW, { guest: true });
      act(store, "player", ["idle"]);
      const merge = (into: string, guest: string, add = false) => mergePlayers(store, into, { guest, add }, `m${keys++}`, LOTS, NOW);
      // The player has nothing yet, so the guest's counters become theirs.
      expect(merge("player", "guest")).toMatchObject({ duplicate: false });
      expect(progress(store, "player").counters.map((one: any) => one.value)).toEqual([1, 4, 1]);
      expect(copyOf(store, "player")).toMatchObject({ ran: [{ rule: "real" }, { rule: "test", trial: true }] });
      // What they ran, they have run: the rule with `once: ever` does not run again.
      expect(act(store, "player", ["go"]).rules).toEqual([]);

      act(store, "second", ["go"], NOW, { guest: true });
      expect(merge("player", "second")).toEqual({ refused: "both_have_totals" });
      expect(merge("player", "second", true)).toMatchObject({ duplicate: false });
      // 1 and 1 make 2. Two that were each one below full stop at the most. The one for everyone is not added up.
      expect(progress(store, "player").counters.map((one: any) => one.value)).toEqual([2, 5, 2]);
      expect(store.all("SELECT DISTINCT player FROM counter ORDER BY player")).toEqual([{ player: 0 }, { player: numberOf(store, "player") }]);
      // A guest who moved nothing can always be merged.
      expect(merge("player", "other")).toMatchObject({ duplicate: false });
    }));

  it("keeps the time that a guest's refill has waited already", () =>
    inside("merge-refill", (store) => {
      saved(store, { counters: [counter("energy", { start: 5, most: 5, refill: { amount: 1, every_seconds: 86_400 } }), counter("store", { start: 5, most: 20, refill: { amount: 1, every_seconds: 86_400 } })], rules: [rule("use", "use", { do: [{ add: "energy", amount: -1 }] }), rule("sell", "sell", { do: [{ add: "store", amount: -1 }] })] });
      const energy = (now: number) => counterOf(store, "player", "energy", now);
      act(store, "guest", ["use"], NOW, { guest: true });
      act(store, "player", ["idle"], NOW);
      const merge = (guest: string, now: number) => mergePlayers(store, "player", { guest, add: true }, `m${keys++}`, LOTS, now);
      const almost = NOW + DAY - MINUTE;
      expect(merge("guest", almost)).toMatchObject({ duplicate: false });
      expect(energy(almost)).toMatchObject({ value: 4, next_at: new Date(NOW + DAY).toISOString() });
      expect(energy(NOW + DAY).value).toBe(5);
      // Both used some: the clock that started first goes on.
      act(store, "player", ["sell"], NOW + 2 * DAY);
      act(store, "second", ["sell"], NOW + 2 * DAY + HOUR, { guest: true });
      const later = NOW + 2 * DAY + 2 * HOUR;
      expect(merge("second", later)).toMatchObject({ duplicate: false });
      expect(counterOf(store, "player", "store", later)).toMatchObject({ value: 8, next_at: new Date(NOW + 3 * DAY).toISOString() });
    }));

  it("is not touched by a refused merge or a refused event", () =>
    inside("refused", (store) => {
      seeded(store);
      const all = () => [store.all("SELECT * FROM counter"), store.all("SELECT * FROM ran"), store.all("SELECT * FROM trial")];
      const before = all();
      expect(act(store, "gone", ["go"], NOW, { at: NOW - 40 * DAY })).toMatchObject({ refused: "too_old" });
      expect(addPoints(store, "gone", { currency: "nope", amount: 1, to_zero: false, reason: "r" }, "p", LOTS, NOW)).toMatchObject({ refused: "unknown_currency" });
      expect(all()).toEqual(before);
    }));
});

describe("over the API", () => {
  const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
  async function newApp(workspace: string) {
    await madeStudio(workspace);
    return liveApp(actor(workspace), { origins: ["https://game.example"] });
  }
  const ask = async (path: string, bearer: string, method = "GET", body?: object | string, headers: Record<string, string> = {}) => {
    const res = await exports.default.fetch(`https://scoreroost.test${path}`, { method, headers: { Authorization: `Bearer ${bearer}`, ...headers }, body: body && (typeof body === "string" ? body : JSON.stringify(body)) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const SETUP = {
    counters: [counter("lives", { start: 3, most: 3, refill: { amount: 1, every_seconds: 600 } }), counter("pity", { secret: true })],
    rules: [rule("die", "die", { do: [{ add: "lives", amount: -1 }, { add: "pity", amount: 1 }] }), rule("soon", "die", { trial: true })],
  };
  const die = (secret: string, key: string, player = "u_private") => ask("/v1/events", secret, "POST", { player, occurred_at: new Date().toISOString(), actions: [{ name: "die" }] }, { "Idempotency-Key": key });

  it("changes a counter and counts trials, and another app and a page get none that is not theirs", async () => {
    const [mine, other] = [await newApp("custom-mine"), await newApp("custom-other")];
    expect((await ask("/v1/setup", mine.secret, "POST", SETUP)).body).toMatchObject({ saved: true });
    expect((await die(mine.secret, "e1")).body).toMatchObject({ rules: ["die"], trials: ["soon"], counters: [{ counter: "lives", value: 2 }, { counter: "pity", value: 1 }] });
    const add = (secret: string, key: string, player = "u_private") => ask(`/v1/players/${player}/counters`, secret, "POST", { counter: "lives", add: -1 }, { "Idempotency-Key": key });
    expect((await add(mine.secret, "c1")).body).toEqual({ duplicate: false, counter: "lives", value: 1 });
    expect((await add(mine.secret, "c1")).body).toEqual({ duplicate: true });
    expect((await ask("/v1/trials", mine.secret)).body).toMatchObject({ trials: [{ rule: "soon", times: 1 }] });

    // The other app has the same counter, and nothing of this player.
    expect((await ask("/v1/setup", other.secret, "POST", SETUP)).body).toMatchObject({ saved: true });
    expect(await add(other.secret, "c2")).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect((await ask("/v1/trials", other.secret)).body).toEqual({ trials: [] });
    // A public key changes nothing.
    expect((await add(mine.key, "c3")).status).toBe(401);
    expect((await ask("/v1/trials", mine.key)).status).toBe(401);
    expect((await ask(`/v1/players/u_private/counters`, mine.secret, "POST", { counter: "lives" }, { "Idempotency-Key": "c4" })).status).toBe(400);
    expect((await ask(`/v1/players/u_private/counters`, mine.secret, "POST", { counter: "lives", add: 1, set: 1 }, { "Idempotency-Key": "c4" })).status).toBe(400);

    const { token } = (await ask("/v1/player-tokens", mine.secret, "POST", { player: "u_private" })).body;
    const open = (await ask(`/v1/public/${mine.key}/progress`, token)).body;
    expect(open.counters).toMatchObject([{ counter: "lives", value: 1 }]);
    expect(JSON.stringify(open)).not.toContain("pity");
    expect((await ask("/v1/players/u_private/progress", mine.secret)).body.counters).toMatchObject([{ counter: "lives" }, { counter: "pity", value: 1 }]);
  });

  it("shows one total for all players to anybody, once it is public", async () => {
    const [mine, other] = [await newApp("custom-total"), await newApp("custom-total-other")];
    const total = (more: object = {}) => ({
      counters: [counter("dragons", { for: "everyone", most: 100, ...more }), counter("pot", { for: "everyone" }), counter("hidden", { for: "everyone", secret: true }), counter("lives")],
      rules: [rule("count", "slay", { do: [{ add: "dragons", amount: "amount" }, { add: "lives", amount: 1 }] })],
    });
    const save = (more: object) => ask("/v1/setup", mine.secret, "POST", total(more));
    const slay = (player: string, amount: number) => ask("/v1/events", mine.secret, "POST", { player, occurred_at: new Date().toISOString(), actions: [{ name: "slay", amount }] }, { "Idempotency-Key": `slay-${player}` });
    const open = async (key = mine.key) => {
      const res = await exports.default.fetch(`https://scoreroost.test/v1/public/${key}/counters`);
      return { status: res.status, cache: res.headers.get("Cache-Control"), body: (await res.json()) as any };
    };
    const inApp = () => runInDurableObject(appObject(env, mine.app), (app) => app.totals(true));

    expect((await save({})).body.saved).toBe(true);
    await slay("u_1", 3);
    await slay("u_2", 4);
    expect(await inApp()).toEqual([]);
    // Every one that is shared is there for the server, and for nobody else.
    expect((await ask("/v1/counters", mine.secret)).body.counters).toMatchObject([
      { counter: "dragons", value: 7, public: false, secret: false },
      { counter: "pot", value: 0, public: false, secret: false },
      { counter: "hidden", public: false, secret: true },
    ]);
    expect((await ask("/v1/counters", mine.key)).status).toBe(401);
    expect((await ask("/v1/counters", other.secret)).body).toEqual({ counters: [] });

    expect((await save({ public: true })).body.saved).toBe(true);
    const said = await open();
    expect(said).toMatchObject({ status: 200, cache: "public, max-age=10" });
    expect(said.body).toEqual({ counters: [{ counter: "dragons", title: "dragons", description: null, icon: expect.any(String), banner: null, value: 7, least: 0, most: 100, next_at: null }] });
    expect((await open(other.key)).body).toEqual({ counters: [] });
    for (const path of [`${mine.key}/counters?x=1`, `sr_pk_${"A".repeat(32)}/counters`]) {
      const res = await exports.default.fetch(`https://scoreroost.test/v1/public/${path}`);
      expect([res.status >= 400, /public|max-age=[1-9]/.test(res.headers.get("Cache-Control") ?? "")], path).toEqual([true, false]);
    }
    // The menu of the game has the ones that are not public too, as before.
    const { apps } = (await ask(`/v1/public/${mine.key}/catalog`, "")).body;
    expect(apps[0].has.map((one: any) => one.key)).toEqual(["dragons", "pot", "lives"]);

    // The server sets it: twice is once, and it stays between its ends. Another app has no such counter.
    const set = (secret: string, body: object) => ask("/v1/counters", secret, "POST", body);
    for (let i = 0; i < 2; i++) expect((await set(mine.secret, { counter: "dragons", set: 50 })).body).toEqual({ counter: "dragons", value: 50 });
    expect((await set(mine.secret, { counter: "dragons", set: 1000 })).body.value).toBe(100);
    expect((await set(mine.secret, { counter: "dragons", set: -5 })).body.value).toBe(0);
    expect(await set(other.secret, { counter: "dragons", set: 1 })).toMatchObject({ status: 422, body: { error: "unknown_counter" } });
    expect(await set(mine.secret, { counter: "lives", set: 1 })).toMatchObject({ status: 422, body: { error: "counter_of_a_player" } });
    expect((await set(mine.key, { counter: "dragons", set: 1 })).status).toBe(401);
    for (const bad of [{ counter: "dragons" }, { counter: "dragons", add: 1 }, { counter: "dragons", set: 1.5 }, { counter: "dragons", set: 1, player: "u_1" }]) expect((await set(mine.secret, bad)).status).toBe(400);

    // Off, and closed, it is gone from the public list. A deleted player leaves the sum.
    await set(mine.secret, { counter: "dragons", set: 7 });
    expect((await ask(`/v1/players/u_1?occurred_at=${new Date().toISOString()}`, mine.secret, "DELETE")).status).toBe(200);
    expect(await inApp()).toMatchObject([{ value: 7 }]);
    await save({ off: true });
    expect(await inApp()).toEqual([]);
    await save({ public: false });
    expect(await inApp()).toEqual([]);
  });

  it("lets no game without a server add to a total, whatever it sends", async () => {
    const mine = await newApp("custom-stranger");
    const arcade = { key: "arcade", title: "Arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 1, unchecked: true };
    const all = ["arcade", "score", "scores", "event", "counted", "go"].map((on, i) => rule(`r${i}`, on, { do: [{ add: "dragons", amount: 1 }] }));
    // The game may send "go" for the streak. The rule on the same action must not hear it.
    const setup = { streaks: [{ key: "days", title: "Days", on: "go", unchecked: true }], boards: [arcade], counters: [counter("dragons", { for: "everyone", public: true })], rules: all, currencies: [{ key: "coins", title: "Coins", earn: [{ on: "arcade", each: 1 }] }] };
    expect((await ask("/v1/setup", mine.secret, "POST", setup)).body.saved).toBe(true);
    const at = `/v1/public/${mine.key}`;
    const { secret } = (await ask(`${at}/players`, "", "POST", {})).body;
    expect(secret).toMatch(/^sr_ps_/);
    const { run } = (await ask(`${at}/runs`, secret, "POST", { board: "arcade" })).body;
    await new Promise((done) => setTimeout(done, 1100));
    const score = { scores: [{ board: "arcade", score: 5, run }] };
    const event = (body: object, key: string) => ask(`${at}/events`, secret, "POST", body, { "Idempotency-Key": key });
    expect((await event({ ...score, actions: [{ name: "counted" }] }, "a")).body.error).toBe("unknown_action");
    expect((await event({ ...score, actions: [{ name: "go" }] }, "b")).body).toMatchObject({ scores: [{ result: "counted" }], streaks: [{ run: 1 }] });
    for (const [path, body] of [["/v1/counters", { counter: "dragons", set: 9 }], ["/v1/players/x/counters", { counter: "dragons", add: 9 }], ["/v1/events", { player: "x", occurred_at: new Date().toISOString(), actions: [{ name: "go" }] }]] as const) {
      for (const key of [secret, mine.key]) expect((await ask(path, key, "POST", body, { "Idempotency-Key": "c" })).status, path).toBe(401);
    }
    expect((await ask(`${at}/counters`, secret, "POST", { counter: "dragons", set: 9 })).status).toBe(404);
    expect((await ask(`${at}/counters`, "")).body.counters).toMatchObject([{ counter: "dragons", value: 0 }]);
  });

  it("answers 400 to a condition that is nested thousands of times", async () => {
    const mine = await newApp("custom-deep");
    // As deep as the largest body allows.
    const deep = SETUP_BYTES / 8 - 100;
    const when = `${'{"not":'.repeat(deep)}[1,"=",1]${"}".repeat(deep)}`;
    const said = await ask("/v1/setup", mine.secret, "POST", `{"rules":[{"key":"deep","title":"Deep","on":"go","when":${when},"do":[{"tell":"a"}]}]}`);
    expect(said).toMatchObject({ status: 400, body: { error: "bad_request", issues: [{ field: "rules.0.when", message: "A condition can be 5 levels deep at most." }] } });
  });

  it("moves with the clock of a test app, and starts again empty there with the setup kept", async () => {
    const mine = await newApp("custom-clock");
    expect((await ask("/v1/setup", mine.secret, "POST", SETUP)).body).toMatchObject({ saved: true });
    const test = (await createTestApp(env, actor("custom-clock"), mine.app)) as App;
    const secret = await secretFor(actor("custom-clock"), test);
    // The test app got the counters and the rules.
    expect((await ask("/v1/setup", secret)).body).toMatchObject({ counters: [{ key: "lives" }, { key: "pity" }], rules: [{ key: "die" }, { key: "soon" }] });
    expect((await die(secret, "e1")).body).toMatchObject({ counters: [{ counter: "lives", value: 2 }, { counter: "pity", value: 1 }] });
    const lives = async () => (await ask("/v1/players/u_private/progress", secret)).body.counters[0].value;
    expect(await lives()).toBe(2);
    expect((await ask("/v1/clock", secret, "POST", { forward_minutes: 60 })).status).toBe(200);
    expect(await lives()).toBe(3);
    // An achievement that the game could send to, and a player who has something from that time.
    const open = { key: "open", title: "Open", steps: [{ on: "tap", count: 2 }] };
    expect((await ask("/v1/setup", secret, "POST", { goals: [{ ...open, unchecked: true }] })).body.saved).toBe(true);
    await ask("/v1/events", secret, "POST", { player: "u_private", occurred_at: new Date().toISOString(), actions: [{ name: "tap" }] }, { "Idempotency-Key": "tap" });
    expect((await ask("/v1/setup", secret, "POST", { goals: [{ ...open, unchecked: false }] })).body.saved).toBe(true);
    const marked = () => runInDurableObject(appObject(env, test), ({ store }) => count(store, "rule WHERE settings_json LIKE '%was_unchecked%'"));
    expect(await marked()).toBe(1);
    expect((await ask("/v1/clock/reset", secret, "POST")).status).toBe(200);
    expect(await marked()).toBe(0);
    await runInDurableObject(appObject(env, test), ({ store }) => {
      expect(["counter", "ran", "trial", "player", "mechanic"].map((table) => count(store, table))).toEqual([0, 0, 0, 0, 4]);
    });
  });
});
