import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { saveEndpoint } from "../worker/app-object/outbox";
import { replay } from "../worker/app-object/replay";
import { type SentEvent, countEvent } from "../worker/app-object/score";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import { playsOn, simulate } from "../worker/app-object/simulate";
import { DAY, type Store } from "../worker/app-object/store";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { setup as setupSchema, simulate as simulateSchema } from "../worker/schemas";
import { madeStudio, secretFor } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
const LOTS = room(1e9);

const inside = <T>(name: string, run: (store: Store, state: DurableObjectState) => T) =>
  runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app, state) => run(app.store, state));

type SetupInput = z.input<typeof setupSchema>;
type SimulateInput = z.input<typeof simulateSchema>;
const save = (store: Store, sent: SetupInput) => saveSetup(store, setupSchema.parse(sent), NOW) as any;
const saved = (store: Store, sent: SetupInput) => {
  const said = save(store, sent);
  expect(said).toMatchObject({ saved: true });
  return said;
};
const tried = (store: Store, sent: SetupInput, now = NOW, budget = LOTS) => replay(store, setupSchema.parse({ ...sent, check: true }), budget, now) as any;
const played = (store: Store, sent: SimulateInput, budget = LOTS) => simulate(store, simulateSchema.parse(sent), budget, NOW) as any;

let keys = 0;
/** One event with actions. */
const act = (store: Store, player: string, names: string[], more: Partial<SentEvent> = {}) =>
  countEvent(store, { player, key: `k${keys++}`, at: NOW, scores: [], actions: names.map((name) => ({ name, amount: 1 })), ...more }, LOTS, NOW) as any;

/** Every row of every table, as text. */
const everything = (store: Store) => {
  const tables = store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name");
  return Object.fromEntries(tables.filter(({ name }) => name !== "usage_day").map(({ name }) => [name, store.all(`SELECT * FROM ${name}`).map((row) => JSON.stringify(row)).sort()]));
};
/** What a try does cost. */
const COSTS = { rows_written: 0, rows_read: 0, busy_ms: 0 };
const usage = (store: Store) => store.all<{ events: number; requests: number; players: number; month_players: number; refused_json: string; rows_written: number }>("SELECT * FROM usage_day")[0]!;

/** One of each thing that a setup has. */
const ALL: SetupInput = {
  boards: [{ key: "daily", title: "Daily", mode: "best" }],
  streaks: [{ key: "days", title: "Days", on: "win" }],
  currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 10 }] }],
  goals: [{ key: "first", title: "First win", steps: [{ on: "win", count: 1 }] }],
  counters: [{ key: "energy", title: "Energy", most: 5 }],
  rules: [{ key: "tired", title: "Tired", on: "win", do: [{ add: "energy", amount: 1 }] }],
  leagues: [{ key: "weekly", title: "Weekly", on: "win", tiers: ["One", "Two"] }],
};
const KINDS = ["board", "streak", "currency", "goal", "counter", "rule", "league"];

describe("complete", () => {
  it("lists first what it will turn off, and with check it turns nothing off", () =>
    inside("complete-check", (store) => {
      saved(store, ALL);
      const before = everything(store);
      const said = save(store, { complete: true, check: true });
      expect(Object.keys(said)[0]).toBe("turned_off");
      expect(said.turned_off.map(({ kind }: any) => kind).sort()).toEqual([...KINDS].sort());
      expect(said.turned_off.find(({ kind }: any) => kind === "board").reads).toBe("The board `daily` is closed for new scores. You can still read its list.");
      expect(said.turned_off.find(({ kind }: any) => kind === "rule").reads).toContain("The rule `tired` is turned off.");
      expect(said.saved).toBe(false);
      expect(everything(store)).toEqual(before);
    }));

  it("turns off what the file leaves out, keeps it in the setup, and turns it on again when the file has it", () =>
    inside("complete-save", (store) => {
      saved(store, { ...ALL, guest_days: 30 });
      // Without `complete`, what is left out stays on.
      expect(saved(store, { counters: ALL.counters })).not.toHaveProperty("turned_off");
      expect(readSetup(store).rules).toMatchObject([{ key: "tired", off: false }]);

      const said = saved(store, { complete: true, counters: ALL.counters });
      expect(said.turned_off.map(({ kind, key }: any) => `${kind} ${key}`)).toEqual(expect.arrayContaining(["board daily", "rule tired", "currency coins", "league weekly"]));
      expect(said.turned_off).toHaveLength(6);
      const read = readSetup(store) as any;
      expect(read.boards).toMatchObject([{ key: "daily", archived: true }]);
      for (const list of ["streaks", "currencies", "goals", "rules", "leagues"]) expect(read[list], list).toMatchObject([{ off: true }]);
      expect(read.counters[0]).toMatchObject({ key: "energy", off: false });
      expect(read.guest_days).toBe(30);
      // An event does nothing to what is off.
      expect(act(store, "u_1", ["win"])).toMatchObject({ points: [], streaks: [], goals: [] });

      // Once off, it is not turned off again.
      expect(saved(store, { complete: true, counters: ALL.counters }).turned_off).toEqual([]);
      // What the app reads back is a whole file, which changes nothing.
      expect(saved(store, setupSchema.parse({ ...read, complete: true }) as SetupInput).turned_off).toEqual([]);

      expect(saved(store, { ...ALL, complete: true }).turned_off).toEqual([]);
      expect(readSetup(store)).toMatchObject({ boards: [{ archived: false }], rules: [{ off: false }], leagues: [{ off: false }] });
    }));
});

/** An app that gives 10 coins for a win, with three wins of two players, a refused event and a resent one. */
function history(store: Store) {
  saved(store, {
    boards: [{ key: "daily", title: "Daily", mode: "best" }],
    currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 10 }] }],
    goals: [{ key: "three", title: "Three wins of everyone", for: "everyone", steps: [{ on: "win", count: 3 }] }],
    counters: [{ key: "games", title: "Games", for: "everyone" }],
    rules: [{ key: "count", title: "Count", on: "win", do: [{ add: "games", amount: 1 }] }],
  });
  saveEndpoint(store, { url: "https://game.example/hook", events: ["rule.tell"], off: false });
  act(store, "secret-anna", ["win"]);
  act(store, "secret-bert", ["win"], { key: "twice" });
  act(store, "secret-bert", ["win"], { key: "twice" });
  act(store, "secret-anna", ["win"]);
  expect(act(store, "secret-carl", ["win"], { scores: [{ board: "nope", score: 1 }] })).toMatchObject({ refused: "unknown_board" });
}
const DRAFT: SetupInput = {
  currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 25 }] }],
  streaks: [{ key: "days", title: "Days", on: "win" }],
  rules: [{ key: "brag", title: "Brag", on: "win", do: [{ tell: "won" }] }],
};

describe("replay", () => {
  it("says what the setup of now and the draft would have done with the same events, in counts only", () =>
    inside("replay-counts", (store) => {
      history(store);
      const said = tried(store, DRAFT);
      expect(said.saved).toBe(false);
      expect(said.rules).toMatchObject([{ key: "brag", result: "created" }]);
      // The resent event and the refused one count for nothing, as they did.
      expect(said.replay).toMatchObject({ events: 3, players: 2 });
      expect(said.replay.now).toEqual({
        points: [{ currency: "coins", amount: 30, players: 2 }],
        goals: [{ goal: "three", times: 1, players: 1 }], // It starts from nothing, so the goal that the app has reached is reached again.
        rules: [{ rule: "count", times: 3, players: 2 }],
        streaks: [],
      });
      expect(said.replay.then).toEqual({
        points: [{ currency: "coins", amount: 75, players: 2 }],
        goals: [{ goal: "three", times: 1, players: 1 }],
        rules: [{ rule: "brag", times: 3, players: 2 }, { rule: "count", times: 3, players: 2 }],
        streaks: [{ streak: "days", longest: 1 }],
      });
      expect(JSON.stringify(said)).not.toMatch(/secret-|try \d/);
    }));

  it("changes nothing: not a table, not the clock of the alarm, and of the usage only the rows", () =>
    inside("replay-nothing", async (store, state) => {
      history(store);
      const due = Date.now() + DAY * 400;
      await state.storage.setAlarm(due);
      const before = everything(store);
      const used = usage(store);
      tried(store, DRAFT); // With a webhook, and a rule that tells it: no message waits afterwards.
      expect(everything(store)).toEqual(before);
      expect(await state.storage.getAlarm()).toBe(due);
      const after = usage(store);
      expect({ ...after, ...COSTS }).toEqual({ ...used, ...COSTS });
      // The rows that were undone still cost us money: far more than the one of the usage line.
      expect(after.rows_written - used.rows_written).toBeGreaterThan(20);
      // The made-up players are not counted as players, now or with the next change.
      act(store, "secret-anna", ["nothing"]);
      expect(usage(store)).toMatchObject({ players: used.players, month_players: used.month_players, events: used.events + 1 });
    }));

  it("reads only the log of its own app, and no line that is past its end date", async () => {
    await inside("replay-mine", history);
    await inside("replay-other", (store) => {
      saved(store, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 10 }] }] });
      expect(tried(store, DRAFT).replay).toMatchObject({ events: 0, players: 0, now: { points: [] } });
    });
    await inside("replay-mine", (store) => {
      expect(tried(store, DRAFT, NOW + 6 * DAY).replay.events).toBe(3);
      expect(tried(store, DRAFT, NOW + 8 * DAY).replay.events).toBe(0);
    });
  });

  it("takes the newest 100 that counted, from both circles of the log", () =>
    inside("replay-circles", (store) => {
      saved(store, { boards: [{ key: "daily", title: "Daily", mode: "first", period: "day" }], currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 1 }] }] });
      for (let i = 0; i < 120; i++) act(store, "old", ["win"]);
      // Refused on its board, but its action counts. It stands in the circle of the refusals.
      for (let i = 0; i < 30; i++) act(store, "new", ["win"], { scores: [{ board: "daily", score: 1, period: "2026-12-30" }] });
      countEvent(store, { player: "new", key: "bad", at: NOW, scores: [{ board: "nope", score: 1 }] }, LOTS, NOW);
      const { replay } = tried(store, {});
      expect(replay).toMatchObject({ events: 100, players: 2, now: { points: [{ currency: "coins", amount: 100, players: 2 }] } });
      for (let i = 0; i < 70; i++) act(store, "new", ["win"], { scores: [{ board: "daily", score: 1, period: "2026-12-30" }] });
      expect(tried(store, {}).replay).toMatchObject({ events: 100, players: 2 }); // The refused one took a slot of 100, so 99 of "new" and one of "old".
      act(store, "new", ["win"]);
      expect(tried(store, {}).replay).toMatchObject({ events: 100, players: 1 });
    }));

  it("does not start over budget, and refuses a draft as a save does", () =>
    inside("replay-refused", (store) => {
      history(store);
      const before = usage(store);
      expect(tried(store, DRAFT, NOW, room(0))).toMatchObject({ refused: "over_budget" });
      expect(tried(store, { rules: [{ key: "a", title: "A", on: "win", do: [{ add: "nope", amount: 1 }] }] })).toMatchObject({ refused: "unknown_name" });
      // Neither wrote a row for a replay.
      expect(usage(store).rows_written - before.rows_written).toBeLessThan(5);
    }));
});

const XP = (steps: number[], cap: number | null = 100) => ({ key: "xp", title: "Experience", levels: { steps }, earn: [{ on: "pull", each: 10, day_cap: cap }] });
const kind = (name: string, plays = 100, times = 1) => ({ name, plays, actions: [{ name: "pull", times }] });
const GOLD = { key: "gold", title: "Gold", earn: [{ on: "pull", each: 1 }] };

describe("the simulator", () => {
  it("plays the days of each kind, spread evenly, and gives the same answer to the same request", () =>
    inside("sim-same", (store) => {
      const days = (plays: number, of: number) => Array.from({ length: of }, (_, day) => day).filter((day) => playsOn(plays, day)).map((day) => day + 1);
      expect(days(100, 4)).toEqual([1, 2, 3, 4]);
      expect(days(50, 10)).toEqual([1, 3, 5, 7, 9]);
      expect(days(1, 90)).toEqual([1]);
      expect(days(30, 90)).toHaveLength(27);

      saved(store, {
        currencies: [XP([100])],
        streaks: [{ key: "days", title: "Days", on: "pull" }],
        goals: [{ key: "pulls", title: "Pulls", steps: [{ on: "pull", count: 4 }], levels: [2, 4] }],
      });
      const sent: SimulateInput = { days: 4, players: [kind("daily", 100, 2), kind("often", 50)] };
      const said = played(store, sent);
      expect(said.players[0]).toEqual({ name: "daily", days: [1, 2, 3, 4].map((day) => ({ day, balances: { xp: 20 * day }, levels: { xp: 1 }, goals: day === 1 ? 1 : 2, streak: { days: day } })) });
      expect(said.players[1].days.map(({ balances }: any) => balances.xp)).toEqual([10, 10, 20, 20]);
      expect(played(store, sent)).toEqual(said);
    }));

  it("has 30 days at most in the answer, the last one among them", () =>
    inside("sim-long", (store) => {
      const days = (of: number) => played(store, { days: of, players: [kind("a")] }).players[0].days.map(({ day }: any) => day);
      expect(days(30)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
      expect(days(90)).toEqual(Array.from({ length: 30 }, (_, i) => (i + 1) * 3));
      const uneven = days(31);
      expect([uneven.length, new Set(uneven).size, uneven.at(-1)]).toEqual([30, 30, 31]);
    }));

  it("leaves nothing behind, with a draft and a webhook too", () =>
    inside("sim-nothing", (store) => {
      history(store);
      const before = everything(store);
      const used = usage(store);
      const said = played(store, { days: 7, setup: DRAFT, players: [{ name: "a", plays: 100, actions: [{ name: "win" }] }] });
      expect(said.players[0].days.at(-1)).toMatchObject({ balances: { coins: 175 }, streak: { days: 7 } });
      expect(everything(store)).toEqual(before);
      expect({ ...usage(store), ...COSTS }).toEqual({ ...used, ...COSTS });
      expect(usage(store).rows_written).toBeGreaterThan(used.rows_written + 20);
      // A draft that a save would refuse, and it says why.
      expect(played(store, { days: 1, setup: { rules: [{ key: "a", title: "A", on: "win", do: [{ add: "nope", amount: 1 }] }] }, players: [kind("a")] })).toMatchObject({ refused: "unknown_name" });
      expect(everything(store)).toEqual(before);
    }));

  it("does 5,000 actions at most, and does not start over budget", () =>
    inside("sim-limits", (store) => {
      const ask = (days: number, plays: number, times: number) => played(store, { days, players: [kind("a", plays, times)] });
      expect(ask(50, 100, 100)).not.toHaveProperty("refused");
      expect(ask(51, 100, 100)).toEqual({ refused: "too_many_events" });
      // Days on which nobody plays cost nothing.
      expect(ask(90, 50, 100)).not.toHaveProperty("refused");
      expect(played(store, { days: 1, players: [kind("a")] }, room(0))).toMatchObject({ refused: "over_budget" });
      expect(simulateSchema.safeParse({ days: 1, players: [kind("a", 100, 145)] }).success).toBe(false);
      expect(simulateSchema.safeParse({ days: 1, players: [kind("a"), kind("a")] }).success).toBe(false);
    }));
});

describe("the warnings", () => {
  const warned = (name: string, setup: SetupInput, players: SimulateInput["players"], days = 30) =>
    inside(name, (store) => played(store, { days, setup, players }).warnings as string[]);

  it("say none of a healthy economy", async () => {
    const setup = { currencies: [XP([10, 30, 60, 100, 160, 240, 340, 460, 600, 800, 1100]), { ...GOLD, earn: [{ on: "pull", each: 1, day_cap: 20 }] }] };
    expect(await warned("warn-none", setup, [kind("casual", 50), kind("hardcore", 100, 3)])).toEqual([]);
  });

  it("say on which day a kind of player reaches the last level", async () => {
    expect(await warned("warn-last", { currencies: [XP([100, 200])] }, [kind("hardcore")])).toEqual(["`hardcore` reaches the last level of `xp` on day 20 of 30."]);
    // On the last day of all it is no fault.
    expect(await warned("warn-end", { currencies: [XP([100, 200])] }, [kind("hardcore")], 20)).toEqual([]);
  });

  it("say who reaches no new level for a long time", async () => {
    expect(await warned("warn-stall", { currencies: [XP([10, 100_000])] }, [kind("casual")])).toEqual(["`casual` gains no new `xp` level after day 1."]);
    expect(await warned("warn-never", { currencies: [XP([100_000])] }, [kind("casual")])).toEqual(["`casual` gains no new `xp` level in 30 days."]);
  });

  it("say when one kind earns far more than another", async () => {
    expect(await warned("warn-far", { currencies: [GOLD] }, [kind("casual"), kind("hardcore", 100, 40)])).toEqual(["`hardcore` earns 40 times as much `gold` as `casual`."]);
    expect(await warned("warn-near", { currencies: [GOLD] }, [kind("casual"), kind("hardcore", 100, 19)])).toEqual([]);
  });

  it("say which action has no daily limit, when a rule sends it or one day of it passes the first level", async () => {
    const counted = (more: object): SetupInput => ({ currencies: [GOLD], rules: [{ key: "bonus", title: "Bonus", on: "open", do: [{ act: "pull", amount: 1 }], ...more }] });
    expect(await warned("warn-rule", counted({}), [kind("a")])).toEqual(["`gold` has no daily cap for `pull`."]);
    // A rule that does nothing sends nothing.
    expect(await warned("warn-trial", counted({ trial: true }), [kind("a")])).toEqual([]);
    expect(await warned("warn-off", counted({ off: true }), [kind("a")])).toEqual([]);
    expect(await warned("warn-much", { currencies: [XP([50, 150, 300, 500, 750, 1050, 1400, 1800, 2250], null)] }, [kind("a", 100, 6)])).toEqual(["`xp` has no daily cap for `pull`."]);
    expect(await warned("warn-capped", { currencies: [XP([50, 150, 300, 500, 750, 1050, 1400, 1800, 2250], 60)] }, [kind("a", 100, 6)])).toEqual([]);
  });
});

/* ---- Over the API. ---- */

const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
async function newApps(workspace: string) {
  await madeStudio(workspace);
  const app = (await createApp(env.DB, actor(workspace), "Game"))!;
  const test = (await createTestApp(env, actor(workspace), app)) as App;
  return { app, test, secret: await secretFor(actor(workspace), app), testSecret: await secretFor(actor(workspace), test) };
}
const post = async (path: string, secret: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};

describe("over the API", () => {
  const sent = { days: 3, players: [kind("a")] };

  it("runs a simulation for the key of a test app only, in that app", async () => {
    const [mine, other] = [await newApps("try-mine"), await newApps("try-other")];
    expect((await post("/v1/setup", mine.testSecret, { currencies: [GOLD] })).status).toBe(200);
    expect((await post("/v1/simulate", mine.secret, sent)).body).toMatchObject({ error: "not_a_test_app" });
    expect((await post("/v1/simulate", mine.testSecret, sent)).body.players[0].days.at(-1).balances).toEqual({ gold: 3 });
    // Another workspace gets its own app, which has no `gold`.
    expect((await post("/v1/simulate", other.testSecret, sent)).body.players[0].days.at(-1).balances).toEqual({});
    // The object asks D1 itself, whoever calls it.
    expect(await appObject(env, mine.app).simulate(simulateSchema.parse(sent), LOTS)).toEqual({ refused: "not_a_test_app" });
    expect((await post("/v1/simulate", mine.testSecret, { ...sent, app: other.test.id })).body).toMatchObject({ error: "bad_request" });
  });

  it("replays with `check` only", async () => {
    const { secret } = await newApps("try-replay");
    expect((await post("/v1/setup", secret, { replay: true })).body).toMatchObject({ error: "bad_request" });
    expect((await post("/v1/setup", secret, { replay: true, check: false, currencies: [GOLD] })).status).toBe(400);
    const event = { player: "u_1", occurred_at: new Date().toISOString(), actions: [{ name: "pull" }] };
    expect((await post("/v1/events", secret, event, { "Idempotency-Key": "one" })).status).toBe(200);
    const said = await post("/v1/setup", secret, { check: true, replay: true, currencies: [GOLD] });
    expect(said.status).toBe(200);
    expect(said.body.replay).toMatchObject({ events: 1, players: 1, now: { points: [] }, then: { points: [{ currency: "gold", amount: 1, players: 1 }] } });
  });

  /* One request blocks the object. This says how long the largest one takes on this machine. */
  it("plays 5,000 actions with 10 rules", async () => {
    const { test, testSecret } = await newApps("try-slow");
    const five = [0, 1, 2, 3, 4];
    const set = await post("/v1/setup", testSecret, {
      currencies: [GOLD],
      streaks: [{ key: "days", title: "Days", on: "pull" }],
      counters: five.map((i) => ({ key: `c${i}`, title: "C" })),
      rules: [
        ...five.map((i) => ({ key: `add-${i}`, title: "Add", on: "pull", when: ["counter.c0", ">=", 0], do: [{ add: `c${i}`, amount: 1 }] })),
        ...five.map((i) => ({ key: `tell-${i}`, title: "Tell", on: "pull", once: "day", do: [{ tell: "seen" }] })),
      ],
    });
    expect(set.status).toBe(200);
    const sent = { days: 50, players: [kind("a", 100, 100)] };
    const written = () => runInDurableObject(appObject(env, test), ({ store }) => store.told(store.now()).rows_written);
    // It writes more than a test app has in a day. It is undone at half of what is left, and the app goes on.
    for (const share of [0.55, 0.8]) {
      expect(await post("/v1/simulate", testSecret, sent)).toMatchObject({ status: 413, body: { error: "too_large" } });
      expect(await written()).toBeGreaterThan(test.room.rows * (share - 0.1));
      expect(await written()).toBeLessThan(test.room.rows * share);
    }
    expect((await post("/v1/simulate", testSecret, { days: 1, players: [kind("a", 100, 10)] })).status).toBe(200);
    const [from, before] = [performance.now(), await written()];
    const said = await appObject(env, test).simulate(simulateSchema.parse(sent), LOTS);
    const took = Math.round(performance.now() - from);
    console.log(`5,000 actions with 10 rules: ${took} ms, ${(await written()) - before} rows written, room ${test.room.rows}`);
    expect((said as any).players[0].days.at(-1).balances).toEqual({ gold: 5000 });
    expect(took).toBeLessThan(20_000);
  });
});
