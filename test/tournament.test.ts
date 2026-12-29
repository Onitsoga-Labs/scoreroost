import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppObject } from "../worker/app-object";
import { countEvent } from "../worker/app-object/score";
import { roomOver } from "../worker/app-object/rooms";
import type { Store } from "../worker/app-object/store";
import { matchResult, planCups } from "../worker/app-object/tournament";
import { liveRoom } from "../worker/live";
import { setup } from "../worker/schemas";
import { BRACKET, DAY, HOUR, MIN, SCORE, START, SWISS, by, cupGame, cupNow, cups, enter, filled, gold, iso, matches, names, openMatches, rowsToday, runAll, save, score, setClock, signUp, to, wake } from "./cups";
import { room as budgetOf } from "./room";
import { JUDGED, LOTS, connect, inApp, last, numberOf, settle } from "./rooms";

/* Tournaments: worker/app-object/tournament.ts. The pairs and the places by themselves are in pairing.test.ts. */

afterEach(() => (vi.restoreAllMocks(), void vi.useRealTimers()));
const SERVER = { server: true } as const;
const ALL = { from: 1 };
/** Player a wins every open match. */
const play = async (object: AppObject, id: string, game = 1) => {
  for (const { match, a } of openMatches(object.store)) expect(await object.resultOfMatch(id, match, { game, winner: a }, LOTS)).toMatchObject({ duplicate: false });
};
const hooks = (store: Store) => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body) as { type: string; data: any });
const listen = (object: AppObject) => object.saveWebhook({ url: "https://game.example/hook", events: ["tournament.round", "tournament.ended"], off: false } as never, LOTS);
const read = (object: AppObject, id: string, asked: object = ALL, reader: object = SERVER) => object.readCup(id, asked as never, reader as never) as any;

// First, while the copy still has rows for today: the other tests use far more than a day has.
it("steps in the alarm of the app", async () => {
  const { game } = await filled(BRACKET, 2);
  await inApp(game, (store) => store.change(store.now(), () => (store.all("UPDATE meta SET clock = ?", START - Date.now()), (store.offset = START - Date.now()))));
  await inApp(game, (_, object) => object.alarm()); // Not by its timer, which can have gone off just before.
  await inApp(game, (store) => expect(cupNow(store)).toMatchObject({ state: "running", round: 1 }));
});

it("gives a match in a room to the one who waited in it, and not to who only said that they come", async () => {
  const { game, id } = await filled({ ...BRACKET, room: "judged", best_of: 1, ready_minutes: 0 }, 8);
  const now = Date.now();
  vi.useFakeTimers({ now, toFake: ["Date"] }); // The rooms end when the test says so, however long the players take to come.
  const { rooms, all } = await inApp(game, async (store, object) => {
    setClock(store, START);
    runAll(store);
    setClock(store, START + 30 * MIN - 11_000); // The rooms end in a second.
    const all = openMatches(store) as any[];
    const rooms: string[] = [];
    for (const { match, a, b } of all) {
      rooms.push(((await object.joinRoom(by(a).holder, { match: `${id}:${match}` }, LOTS)) as any).room);
      await object.readyCup(by(b).holder, id, match, LOTS);
    }
    expect(matches(store).slice(0, 4).map(({ here }) => here)).toEqual([3, 3, 3, 3]);
    return { rooms, all };
  });
  const came = [await connect(game, all[0].a, rooms[0]!), await connect(game, all[1].b, rooms[1]!), await connect(game, all[2].a, rooms[2]!)];
  expect(came.map(({ status }) => status)).toEqual([101, 101, 101]);
  came[2]!.socket!.close(); // Nobody is in the third at the end, so what they said counts.
  await settle();
  vi.setSystemTime(now + 1200);
  for (const room of rooms.slice(0, 3)) await runDurableObjectAlarm(liveRoom(env, game.app, room));
  await settle();
  expect(came.slice(0, 2).map((one) => last(one))).toMatchObject([{ type: "ended", why: "empty" }, { type: "ended", why: "empty" }]);
  await inApp(game, (store) => {
    expect(matches(store).slice(0, 4).map(({ here, won }) => [here, won])).toEqual([[1, null], [2, null], [3, null], [3, null]]);
    to(store, START + 30 * MIN);
    expect(matches(store).slice(0, 2).map(({ won, how }) => [won, how])).toEqual([[1, "time"], [2, "time"]]);
  });
});

describe("a whole tournament", () => {
  it("plays a bracket of six with free wins, and pays the first places once", async () => {
    const { game, ids, id } = await filled(BRACKET, 6);
    await inApp(game, async (store, object) => {
      await listen(object);
      expect(ids.map((one) => gold(store, one))).toEqual(Array(6).fill(50));
      to(store, START);
      expect(cupNow(store)).toMatchObject({ state: "running", round: 1, players: 6 });
      expect(matches(store).filter(({ how }) => how === "bye")).toHaveLength(2);
      expect(openMatches(store)).toHaveLength(2);
      for (let round = 1; round <= 3; round++) {
        await play(object, id);
        const { rest } = cupNow(store);
        expect(rest).toBeGreaterThan(store.now());
        to(store, rest!);
      }
      expect(cupNow(store)).toMatchObject({ state: "done", round: 3 });
      const { players_list, matches: all, next_at } = read(object, id);
      expect(players_list.map(({ place }: any) => place)).toEqual([1, 2, 3, 3, 5, 5]);
      expect([all.length, next_at]).toEqual([7, null]);
      const [first, second] = players_list;
      expect([gold(store, first.player), gold(store, second.player), gold(store, players_list[2].player)]).toEqual([1050, 350, 50]);
      runAll(store);
      store.change(store.now(), () => void store.all("INSERT INTO timer (kind, ref, due) VALUES ('cup', ?, 0)", id)); // The alarm once more.
      runAll(store);
      expect(gold(store, first.player)).toBe(1050);
      expect(store.all("SELECT 1 FROM timer WHERE kind = 'cup'")).toEqual([]);
      const said = hooks(store);
      expect(said.map(({ type }) => type)).toEqual(["tournament.round", "tournament.round", "tournament.round", "tournament.ended"]);
      expect(said[0]!.data).toMatchObject({ id, tournament: "cup", round: 1, starts_at: iso(START), matches: [{ match: expect.any(String), a: { player: expect.any(String) } }, {}] });
      expect(said[3]!.data).toMatchObject({ state: "done", players: 6, top: [{ place: 1, player: first.player, handle: first.handle }, { place: 2 }, {}, {}, {}, {}] });
    });
  });

  it("plays Swiss with an odd number and draws", async () => {
    const { game, id } = await filled({ ...SWISS, rounds: null, fee: null }, 5);
    await inApp(game, async (store, object) => {
      to(store, START);
      expect(read(object, id)).toMatchObject({ rounds: 3, round: 1 });
      for (let round = 1; round <= 3; round++) {
        const [first, ...others] = openMatches(store);
        expect(await object.resultOfMatch(id, first!.match, { game: 1, winner: null }, LOTS)).toEqual({ duplicate: false, match: first!.match, wins: [0, 0], winner: "draw", how: "played" });
        for (const { match, b } of others) await object.resultOfMatch(id, match, { game: 1, winner: b }, LOTS);
        to(store, cupNow(store).rest!);
      }
      expect(cupNow(store).state).toBe("done");
      const { players_list, matches: last } = read(object, id);
      expect(players_list.reduce((sum: number, { points }: any) => sum + points, 0)).toBe(18); // 9 matches with 2 points each.
      expect(last).toHaveLength(3);
      expect(read(object, id, { from: 1, round: 1 }).matches[0].match).toBe("1-1");
      expect(gold(store, players_list[0].player)).toBe(1100);
    });
  });

  it("counts scores of its window, and pays equal ones the same", async () => {
    const { game, ids, id } = await filled(SCORE, 4);
    await inApp(game, async (store, object) => {
      const [a, b, c] = ids as [string, string, string];
      to(store, START - MIN);
      score(store, a, 900);
      to(store, START + 3 * MIN);
      expect(cupNow(store).state).toBe("running");
      score(store, a, 800, START - MIN); // From before the start.
      score(store, a, 40);
      score(store, a, 70);
      score(store, a, 60); // The board has 900 since before, and here 70 stays.
      score(store, b, 70);
      score(store, c, 20);
      to(store, START + 60 * MIN + 3 * MIN);
      score(store, c, 30, START + 59 * MIN); // From before the end, and late.
      score(store, c, 99, START + 61 * MIN);
      to(store, START + 65 * MIN);
      expect(cupNow(store).state).toBe("done");
      expect(read(object, id).players_list.map(({ player, place, score }: any) => [player, place, score])).toEqual([[a, 1, 70], [b, 1, 70], [c, 3, 30], [ids[3], null, null]]);
      runAll(store);
      expect(ids.map((one) => gold(store, one))).toEqual([1050, 1050, 50, 50]);
    });
  });

  it("goes through the clock of a test app, and a reset plans it again", async () => {
    const { game, ids } = await filled({ ...BRACKET, repeats: "week", fee: null }, 3);
    await inApp(game, async (store, object) => {
      expect(await object.saveSetup(setup.parse({ messages: { templates: [{ key: "soon", on: "tournament", of: "soon", title: "Soon", text: "{title} starts." }, { key: "match", on: "tournament", of: "match", title: "Match", text: "Your match in {title}." }, { key: "over", on: "tournament", of: "cancelled", title: "Over", text: "Cancelled." }] } }) as never, LOTS)).toMatchObject({ saved: true });
      for (const template of ["soon", "match", "over"]) store.all("UPDATE extra SET settings_json = json_remove(settings_json, '$.off') WHERE kind = 'template' AND key = ?", template);
      expect(await object.forward(Math.ceil((START - Date.now()) / MIN) + 1, LOTS)).toHaveProperty("now");
      expect(cupNow(store)).toMatchObject({ state: "running", round: 1, round_at: START, told: 1 });
      const inbox = store.all<{ data: string; about: number | null }>("SELECT data_json AS data, about FROM inbox WHERE kind = 'tournament'");
      expect(inbox.filter(({ about }) => about !== null)).toHaveLength(2);
      expect(JSON.parse(inbox.find(({ about }) => about !== null)!.data)).toMatchObject({ what: "match", tournament: "cup", match: "1-2" });
      expect(JSON.stringify(inbox)).not.toMatch(/p00|hp0/);
      // Everybody is asked to say that they are there, and nobody does: at the end nobody won.
      expect(await object.forward(2 * 60, LOTS)).toHaveProperty("now");
      expect(cupNow(store)).toMatchObject({ state: "done" });
      expect(matches(store).at(-1)).toMatchObject({ round: 2, how: "bye" });
      // The next week follows.
      expect(await object.forward(7 * 1440 - 4 * 60, LOTS)).toHaveProperty("now");
      expect(cups(store).map(({ state, starts }) => [state, starts])).toEqual([["done", START], ["open", START + 7 * DAY]]);
      await object.resetClock(LOTS);
      expect(cups(store)).toEqual([]);
      runAll(store);
      expect(cups(store)).toMatchObject([{ state: "open", starts: START }]);
      expect(ids).toHaveLength(3);
    });
  });
});

describe("the sign-up", () => {
  it("counts once, and again and again only three times", async () => {
    const game = await cupGame();
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "bob"]);
      const { id } = cupNow(store);
      expect(await object.joinCup(by("ann"), id, LOTS)).toEqual({ in: true, already: false, players: 1, balance: 50 });
      const rows = rowsToday(store);
      expect(await object.joinCup(by("ann"), id, LOTS)).toEqual({ in: true, already: true, players: 1, balance: 50 });
      expect(rowsToday(store)).toBe(rows);
      for (let times = 1; times <= 3; times++) {
        if (times > 1) expect(await object.joinCup(by("ann"), id, LOTS)).toMatchObject({ already: false });
        expect(await object.leaveCup(by("ann"), id)).toEqual({ in: false, given_back: 50 });
      }
      expect(await object.joinCup(by("ann"), id, LOTS)).toEqual({ refused: "left_too_often" });
      expect(await object.leaveCup(by("ann"), id)).toEqual({ refused: "not_in_tournament" });
      expect([gold(store, "ann"), cupNow(store).players]).toEqual([100, 0]);
    });
  });

  it("gives the last place to one of two at the same moment", async () => {
    const game = await cupGame([{ ...BRACKET, most: 2 }]);
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "bob", "cat"]);
      const { id } = cupNow(store);
      await signUp(object, ["ann"]);
      expect(await Promise.all([object.joinCup(by("bob"), id, LOTS), object.joinCup(by("cat"), id, LOTS)])).toEqual([{ in: true, already: false, players: 2, balance: 50 }, { refused: "tournament_full" }]);
      expect(gold(store, "cat")).toBe(100);
      await object.leaveCup({ id: "ann" }, id);
      expect(await object.joinCup(by("cat"), id, LOTS)).toMatchObject({ in: true });
    });
  });

  it("refuses for each reason, and writes nothing", async () => {
    const game = await cupGame([{ ...BRACKET, when: ["balance.gold", ">=", 50] }, { ...BRACKET, key: "closed", from: "server", public: false, fee: null }]);
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "low", "poor", "held", "gone"]);
      const [open, closed] = [1, 2].map((_, i) => store.all<{ id: string }>("SELECT cup.id FROM cup JOIN extra ON extra.id = tournament WHERE key = ?", ["cup", "closed"][i]!)[0]!.id) as [string, string];
      store.change(store.now(), () => store.all("UPDATE balance SET amount = 20 WHERE player = ?", numberOf(store, "low")));
      store.change(store.now(), () => store.all("INSERT INTO player (external_id, handle, created, device, guest) VALUES ('guest', 'hguest000000', 0, 1, 1)"));
      await object.restrict("held", true, LOTS);
      await object.hide("gone", "everyone", LOTS);
      const refusals: [unknown, () => Promise<unknown>][] = [
        [{ refused: "unknown_tournament" }, () => object.joinCup(by("ann"), "AAAAAAAAAAAA", LOTS)],
        [{ refused: "unknown_tournament" }, () => object.joinCup(by("ann"), closed, LOTS)],
        [{ refused: "bad_player_secret" }, () => object.joinCup(by("nobody"), open, LOTS)],
        [{ refused: "no_player" }, () => object.joinCup({ id: "nobody" }, open, LOTS)],
        [{ refused: "sign_in_first" }, () => object.joinCup({ holder: "guest" }, open, LOTS)],
        [{ refused: "cannot_join" }, () => object.joinCup(by("low"), open, LOTS)],
        [{ refused: "cannot_join" }, () => object.joinCup(by("gone"), open, LOTS)],
        [{ refused: "player_restricted" }, () => object.joinCup(by("held"), open, LOTS)],
        [{ refused: "not_in_tournament" }, () => object.leaveCup(by("ann"), open)],
        [{ refused: "unknown_match" }, () => object.readyCup(by("ann").holder, open, "1-1", LOTS)],
        [{ refused: "unknown_match" }, () => object.resultOfMatch(open, "1-1", { game: 1, winner: "ann" }, LOTS)],
      ];
      const rows = rowsToday(store);
      for (const [refused, run] of refusals) expect(await run()).toEqual(refused);
      expect(rowsToday(store)).toBe(rows);
      expect(await object.joinCup({ id: "ann" }, closed, LOTS)).toEqual({ in: true, already: false, players: 1 });
      expect(read(object, closed, ALL, { server: false, me: null })).toEqual({ refused: "unknown_tournament" });
    });
  });

  it("needs the fee, in a currency that is on, and before the start", async () => {
    const game = await cupGame([{ ...BRACKET, least: 2 }]);
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "bob"]);
      enter(store, ["poor"], 49);
      const { id } = cupNow(store);
      await signUp(object, ["ann", "bob"]);
      expect(await object.joinCup(by("poor"), id, LOTS)).toEqual({ refused: "not_enough" });
      store.change(store.now(), () => store.all("UPDATE rule SET settings_json = json_set(settings_json, '$.off', json('true')) WHERE key = 'gold'"));
      store.forget();
      store.rules = undefined;
      expect(await object.joinCup(by("poor"), id, LOTS)).toEqual({ refused: "unknown_currency", name: "gold" });
      expect(await object.leaveCup(by("bob"), id)).toEqual({ in: false, given_back: 50 }); // Money goes back also when it is off.
      to(store, START - MIN);
      setClock(store, START); // The alarm has not run yet.
      expect(await object.joinCup(by("poor"), id, LOTS)).toEqual({ refused: "entry_closed", sign_up_from: iso(START - 4 * HOUR), starts_at: iso(START) });
      runAll(store);
      expect(cupNow(store)).toMatchObject({ state: "cancelled", why: "too_few" });
      expect(await object.joinCup(by("poor"), id, LOTS)).toEqual({ refused: "tournament_over" });
      runAll(store);
      expect([gold(store, "ann"), gold(store, "bob")]).toEqual([100, 100]);
    });
  });

  it("counts only what comes after a late sign-up, and goes on until the end", async () => {
    const game = await cupGame([{ ...SCORE, late: true, counts: "total", sign_up_minutes: 0, fee: null }]);
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "bob"]);
      expect(cups(store)).toEqual([]);
      to(store, START + MIN);
      const id = await signUp(object, ["ann"]);
      score(store, "ann", 10);
      to(store, START + 10 * MIN);
      score(store, "bob", 500);
      setClock(store, store.now() + 1000);
      await signUp(object, ["bob"]);
      score(store, "bob", 500, store.now() - 1000);
      score(store, "bob", 5);
      score(store, "ann", 20);
      to(store, START + 65 * MIN);
      expect(read(object, id).players_list.map(({ player, score }: any) => [player, score])).toEqual([["ann", 30], ["bob", 5]]);
      expect(await object.joinCup(by("bob"), id, LOTS)).toMatchObject({ already: true });
    });
  });

  it("keeps a part of the day for scores", async () => {
    const game = await cupGame([{ ...BRACKET, fee: null, most: 256 }]);
    await inApp(game, async (store, object) => {
      const ids = names(200);
      enter(store, ids);
      const { id } = cupNow(store);
      const budget = budgetOf(200 + rowsToday(store) / 30); // Of 6,000 rows, and what the set-up wrote.
      let last: any;
      for (const player of ids) if ("refused" in (last = await object.joinCup(by(player), id, budget))) break;
      expect(last).toMatchObject({ refused: "share_used", part: "cups" });
      expect(countEvent(store, { player: "p001", key: "s", at: store.now(), scores: [{ board: "run", score: 1 }] } as never, budget, store.now())).toMatchObject({ scores: [{ result: "counted" }] });
      // Who is in can always leave.
      expect(await object.leaveCup(by("p001"), id)).toEqual({ in: false, given_back: 0 });
    });
  });
});

describe("a match", () => {
  it("takes the games in order, each once", async () => {
    const { game, id } = await filled({ ...BRACKET, best_of: 3 }, 2);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [{ match, a, b }] = openMatches(store) as [any];
      const result = (said: object) => object.resultOfMatch(id, match, said as never, LOTS);
      const rows = rowsToday(store);
      expect(await result({ game: 2, winner: a })).toEqual({ refused: "wrong_game", game: 1 });
      expect(await result({ game: 1, winner: null })).toEqual({ refused: "no_draw" });
      expect(await result({ game: 1, winner: "nobody" })).toEqual({ refused: "no_player" });
      expect(await result({ fix: a })).toMatchObject({ winner: "a", how: "fixed" });
      expect(rowsToday(store)).toBeGreaterThan(rows);
      store.change(store.now(), () => (store.all("UPDATE cup_match SET won = NULL, how = NULL"), store.all("UPDATE cup SET rest = NULL")));
      expect(await result({ game: 1, winner: a })).toEqual({ duplicate: false, match, wins: [1, 0], winner: null, how: null });
      expect(await result({ game: 1, winner: a })).toMatchObject({ duplicate: true });
      expect(await result({ game: 1, winner: b })).toEqual({ refused: "wrong_game", game: 2 });
      expect(await result({ game: 2, winner: b })).toMatchObject({ wins: [1, 1], winner: null });
      expect(await result({ game: 3, winner: b })).toMatchObject({ wins: [1, 2], winner: "b", how: "played" });
      expect(await result({ game: 3, winner: b })).toMatchObject({ duplicate: true });
      expect(await result({ game: 4, winner: b })).toEqual({ refused: "match_over", winner: b });
      expect(await result({ forfeit: b })).toEqual({ refused: "match_over", winner: b });
      expect(await object.resultOfMatch(id, "1-9", { game: 1, winner: a }, LOTS)).toEqual({ refused: "unknown_match" });
      expect(await object.resultOfMatch("AAAAAAAAAAAA", match, { game: 1, winner: a }, LOTS)).toEqual({ refused: "unknown_tournament" });
      const other = openMatches(store);
      expect(other).toEqual([]);
    });
  });

  it("is lost by who does not say that they are there, and goes on for both who do", async () => {
    const { game, id } = await filled(BRACKET, 8);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one, two, three, four] = openMatches(store) as [any, any, any, any];
      expect(await object.readyCup(by(one.a).holder, id, one.match, LOTS)).toEqual({ here: true, opponent_here: false });
      expect(await object.readyCup(by(one.b).holder, id, one.match, LOTS)).toEqual({ here: true, opponent_here: true });
      expect(await object.readyCup(by(one.b).holder, id, two.match, LOTS)).toEqual({ refused: "not_your_match" });
      expect(await object.resultOfMatch(id, two.match, { here: [two.b] }, LOTS)).toMatchObject({ duplicate: false, winner: null });
      expect(await object.resultOfMatch(id, two.match, { here: [two.b] }, LOTS)).toMatchObject({ duplicate: true });
      expect(await object.resultOfMatch(id, three.match, { forfeit: three.a }, LOTS)).toMatchObject({ winner: "b", how: "forfeit" });
      expect(await object.resultOfMatch(id, three.match, { forfeit: three.a }, LOTS)).toMatchObject({ duplicate: true });
      to(store, START + 5 * MIN);
      expect(matches(store).slice(0, 4).map(({ won, how }) => [won, how])).toEqual([[null, null], [2, "no_show"], [2, "forfeit"], [0, "no_show"]]);
      expect(await object.readyCup(by(two.a).holder, id, two.match, LOTS)).toEqual({ refused: "match_over" });
      // At the end of the round both were there and no game was played: the better seed.
      to(store, START + 30 * MIN);
      const seeds = store.all<{ seed: number; id: string }>("SELECT seed, external_id AS id FROM cup_player JOIN player ON number = player");
      const seed = (id: string) => seeds.find((line) => line.id === id)!.seed;
      expect(matches(store)[0]).toMatchObject({ how: "time", won: seed(one.a) < seed(one.b) ? 1 : 2 });
      // Nobody won the fourth, so the third winner has a free win.
      to(store, START + 32 * MIN);
      expect(matches(store).filter(({ round }) => round === 2)[1]).toMatchObject({ a: three.b, b: null, won: 1, how: "bye" });
      expect(four.a).toBeTruthy();
    });
  });

  it("is lost as always while only reads have stopped, because players can still say that they are there", async () => {
    const { game, id } = await filled(BRACKET, 8);
    await inApp(game, async (store, object) => {
      to(store, START);
      const few = { ...LOTS, stops: [{ product: "requests", level: "copy", who: "reads" }] } as typeof LOTS;
      const [one] = openMatches(store) as [any];
      expect(await object.readyCup(by(one.a).holder, id, one.match, few)).toEqual({ here: true, opponent_here: false });
      setClock(store, START + 5 * MIN);
      runAll(store, few);
      expect(matches(store).find(({ round, a }) => round === 1 && a === one.a)).toMatchObject({ won: 1 });
    });
  });

  it("is lost by nobody for that while the day stops games", async () => {
    const { game, id } = await filled(BRACKET, 8);
    await inApp(game, async (store, object) => {
      to(store, START);
      const shut = { ...LOTS, strangers: 0 };
      const [one, two] = openMatches(store) as [any, any];
      expect(await object.readyCup(by(one.a).holder, id, one.match, shut)).toMatchObject({ refused: "over_budget" });
      setClock(store, START + 5 * MIN);
      runAll(store, shut);
      expect(openMatches(store)).toHaveLength(4);
      expect(await object.resultOfMatch(id, one.match, { game: 1, winner: one.b }, shut)).toMatchObject({ winner: "b", how: "played" });
      await object.resultOfMatch(id, two.match, { here: [two.b] }, shut);
      setClock(store, START + 30 * MIN);
      runAll(store, shut);
      const first = matches(store).filter(({ round }) => round === 1);
      expect(first.map(({ won, how }) => [won, how])).toEqual([[2, "played"], [2, "time"], [expect.any(Number), "time"], [expect.any(Number), "time"]]);
      expect(first.map(({ won }) => won)).not.toContain(0);
    });
  });

  it("is won at the end of the round by more games, by the only one who was there, or by nobody", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0, best_of: 3 }, 8);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one, two, three] = openMatches(store) as [any, any, any];
      await object.resultOfMatch(id, one.match, { game: 1, winner: one.b }, LOTS);
      await object.resultOfMatch(id, two.match, { here: [two.a] }, LOTS);
      await object.resultOfMatch(id, three.match, { here: [three.a, three.b] }, LOTS);
      to(store, START + 30 * MIN);
      expect(matches(store).slice(0, 4).map(({ won, how }) => [won, how])).toEqual([[2, "time"], [1, "time"], [expect.any(Number), "time"], [0, "time"]]);
      expect(await object.resultOfMatch(id, two.match, { game: 1, winner: two.b }, LOTS)).toEqual({ refused: "match_over", winner: two.a });
    });
  });

  it("can be corrected until the break is over, also after the final", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one, two] = openMatches(store) as [any, any];
      await play(object, id);
      expect(await object.resultOfMatch(id, one.match, { fix: one.b }, LOTS)).toEqual({ duplicate: false, match: one.match, wins: [1, 0], winner: "b", how: "fixed" });
      expect(await object.resultOfMatch(id, one.match, { fix: one.b }, LOTS)).toMatchObject({ duplicate: true });
      expect(await object.resultOfMatch(id, one.match, { fix: two.a }, LOTS)).toEqual({ refused: "not_your_match" });
      setClock(store, cupNow(store).rest!);
      expect(await object.resultOfMatch(id, one.match, { fix: one.a }, LOTS)).toEqual({ refused: "too_late_to_fix" });
      runAll(store);
      const [final] = openMatches(store) as [any];
      expect([final.a, final.b].sort()).toEqual([one.b, two.a].sort());
      expect(await object.resultOfMatch(id, one.match, { fix: one.a }, LOTS)).toEqual({ refused: "too_late_to_fix" });
      await object.resultOfMatch(id, final.match, { game: 1, winner: final.a }, LOTS);
      await object.resultOfMatch(id, final.match, { fix: final.b }, LOTS);
      to(store, cupNow(store).rest!);
      expect([gold(store, final.b), gold(store, final.a)]).toEqual([1050, 350]);
      expect(await object.resultOfMatch(id, final.match, { fix: final.a }, LOTS)).toEqual({ refused: "tournament_over" });
    });
  });

  it("pays nobody who took no part", async () => {
    const { game } = await filled({ ...BRACKET, ready_minutes: 0 }, 2);
    await inApp(game, (store) => {
      to(store, START + 40 * MIN);
      expect(cupNow(store).state).toBe("done");
      expect(names(2).map((one) => gold(store, one))).toEqual([50, 50]);
    });
  });
});

describe("who goes", () => {
  it("gives the match to the other one, and no fee back, after the start", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one, two] = openMatches(store) as [any, any];
      expect(await object.leaveCup(by(one.a), id)).toEqual({ in: false, given_back: 0 });
      expect(matches(store)[0]).toMatchObject({ won: 2, how: "forfeit" });
      await object.resultOfMatch(id, two.match, { game: 1, winner: two.a }, LOTS);
      // The winner leaves in the break, so the other finalist has a free win.
      expect(await object.leaveCup(by(two.a), id)).toEqual({ in: false, given_back: 0 });
      to(store, cupNow(store).rest!);
      expect(matches(store).at(-1)).toMatchObject({ a: one.b, b: null, won: 1, how: "bye" });
      runAll(store);
      to(store, store.now());
      expect(cupNow(store)).toMatchObject({ state: "done", players: 4 });
      expect(gold(store, one.b)).toBe(1050);
    });
  });

  it("frees the place of a deleted player before the start, and leaves a 0 after it", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 5);
    await inApp(game, async (store, object) => {
      await object.erase("p005", store.now(), LOTS);
      expect(cupNow(store).players).toBe(4);
      to(store, START);
      const [one, two] = openMatches(store) as [any, any];
      await object.erase(one.b, store.now(), LOTS);
      expect(matches(store)[0]).toMatchObject({ a: one.a, b: 0, won: 1, how: "gone" });
      await object.erase(two.a, store.now(), LOTS);
      expect(cupNow(store)).toMatchObject({ players: 4, rest: expect.any(Number) }); // The round is complete.
      expect(read(object, id).matches[0]).toMatchObject({ b: { deleted: true }, winner: "a" });
      to(store, cupNow(store).rest!);
      expect(openMatches(store)).toMatchObject([{ round: 2 }]);
    });
  });

  it("gives a restricted player the fee back, and the match to the other one", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
    await inApp(game, async (store, object) => {
      await object.restrict("p004", true, LOTS);
      expect([cupNow(store).players, gold(store, "p004")]).toEqual([3, 100]);
      await object.restrict("p004", false, LOTS);
      await signUp(object, ["p004"]);
      to(store, START);
      const [one] = openMatches(store) as [any];
      await object.restrict(one.a, true, LOTS);
      expect(gold(store, one.a)).toBe(100);
      expect(matches(store)[0]).toMatchObject({ won: 2, how: "gone" });
      await object.stopCup(id);
      runAll(store);
      expect(gold(store, one.a)).toBe(100); // Not a second time.
      expect(gold(store, one.b)).toBe(100);
    });
  });

  it("keeps a restricted player in a tournament by score, with what they have", async () => {
    const { game, ids, id } = await filled(SCORE, 2);
    await inApp(game, async (store, object) => {
      to(store, START + MIN);
      score(store, ids[0]!, 10);
      await object.restrict(ids[0]!, true, LOTS);
      expect(gold(store, ids[0]!)).toBe(100);
      to(store, START + 65 * MIN);
      runAll(store);
      expect(read(object, id).players_list[0]).toMatchObject({ player: ids[0], place: 1, score: 10 });
      expect(gold(store, ids[0]!)).toBe(1100);
    });
  });

  it("hides who hid themself from others, and pays them, but nobody whom the developer hid", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one, two] = openMatches(store) as [any, any];
      await object.guestChoice(by(one.a).holder, "hidden", true, LOTS);
      const open = { server: false, me: { player: one.b, ended: 0 } };
      const page = read(object, id, ALL, open);
      expect(page.matches[0]).toMatchObject({ a: { hidden: true }, b: { label: expect.any(String) } });
      expect(page.players_list).toHaveLength(3);
      expect(page.me.match.opponent.handle).toBe(`h${one.a}`.padEnd(12, "0"));
      expect(JSON.stringify(page)).not.toMatch(/"p00\d"|"player"/);
      await object.resultOfMatch(id, one.match, { game: 1, winner: one.a }, LOTS);
      await object.hide(two.a, "everyone", LOTS);
      to(store, START + 30 * MIN);
      expect(matches(store)[1]).toMatchObject({ won: 2, how: "gone" });
      to(store, cupNow(store).rest!);
      const [final] = openMatches(store) as [any];
      await object.resultOfMatch(id, final.match, { game: 1, winner: one.a }, LOTS);
      await object.hide(two.b, "everyone", LOTS);
      to(store, cupNow(store).rest!);
      expect([gold(store, one.a), gold(store, two.b)]).toEqual([1050, 50]);
    });
  });
});

it("pays the winners also when a deleted player leaves fewer than it needed to start", async () => {
  const { game, ids } = await filled({ ...SCORE, least: 3 }, 3);
  await inApp(game, async (store, object) => {
    to(store, START + MIN);
    ids.forEach((one, i) => score(store, one, 90 - i));
    await object.erase(ids[2]!, store.now(), LOTS);
    to(store, START + 65 * MIN);
    expect(cupNow(store)).toMatchObject({ state: "done", players: 2 });
    expect([gold(store, ids[0]!), gold(store, ids[1]!)]).toEqual([1050, 350]);
  });
});

describe("who is taken out", () => {
  const RACE = { ...SCORE, late: true, sign_up_minutes: 240 };
  it("loses the score, the place and the prize, also after they left by themself", async () => {
    const { game, ids, id } = await filled(SCORE, 4);
    await inApp(game, async (store, object) => {
      to(store, START + MIN);
      ids.forEach((one, i) => score(store, one, [9999, 5000, 10, 5][i]!));
      expect(await object.removeEntry(ids[0]!, "run", "")).toEqual({ removed: 1 });
      expect(read(object, id).players_list[0]).toMatchObject({ player: ids[0], place: 1, score: 9999 }); // The docs say so.
      expect(await object.leaveCup({ id: ids[0]! }, id)).toEqual({ in: false, given_back: 0 });
      await object.leaveCup(by(ids[1]!), id);
      expect(read(object, id).players_list[0]).toMatchObject({ player: ids[1], place: 1, out: 1 }); // Who leaves keeps what they reached.
      expect(await object.leaveCup(by(ids[1]!), id)).toEqual({ refused: "not_in_tournament" });
      expect(await object.leaveCup({ id: ids[1]! }, id)).toEqual({ in: false, given_back: 0 });
      expect(await object.leaveCup({ id: ids[1]! }, id)).toEqual({ refused: "not_in_tournament" });
      to(store, START + 65 * MIN);
      runAll(store);
      expect(read(object, id).players_list.map(({ player, place }: any) => [player, place])).toEqual([[ids[2], 1], [ids[3], 2], [ids[0], null], [ids[1], null]]);
      expect(ids.map((one) => gold(store, one))).toEqual([50, 50, 1050, 350]);
    });
  });

  it("can't come back by themself, before and after the start, but the server can bring them back", async () => {
    const game = await cupGame([{ ...RACE, fee: null }]);
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "bob"]);
      const id = await signUp(object, ["ann", "bob"]);
      await object.leaveCup({ id: "ann" }, id);
      expect(await object.joinCup(by("ann"), id, LOTS)).toEqual({ refused: "cannot_join" });
      expect(await object.joinCup({ id: "ann" }, id, LOTS)).toMatchObject({ in: true, already: false, players: 2 });
      await object.leaveCup(by("ann"), id);
      expect(await object.joinCup(by("ann"), id, LOTS)).toMatchObject({ in: true }); // By themself, the third time.
      to(store, START + MIN);
      await object.leaveCup({ id: "bob" }, id);
      expect(await object.joinCup(by("bob"), id, LOTS)).toEqual({ refused: "cannot_join" });
      await object.leaveCup({ id: "ann" }, id);
      expect(await object.joinCup({ id: "ann" }, id, LOTS)).toEqual({ refused: "left_too_often" });
    });
  });

  it("gives the place of a deleted player to somebody else while a tournament by score runs", async () => {
    const game = await cupGame([{ ...RACE, most: 3, fee: null }]);
    await inApp(game, async (store, object) => {
      enter(store, ["ann", "bob", "cat", "dan"]);
      const id = await signUp(object, ["ann", "bob", "cat"]);
      to(store, START + MIN);
      expect(await object.joinCup(by("dan"), id, LOTS)).toEqual({ refused: "tournament_full" });
      await object.leaveCup(by("ann"), id);
      for (const one of ["ann", "bob"]) await object.erase(one, store.now(), LOTS);
      expect(cupNow(store).players).toBe(1);
      expect(await object.joinCup(by("dan"), id, LOTS)).toMatchObject({ in: true, players: 2 });
    });
  });
});

describe("cancelling", () => {
  it("gives all fees back once, also in several pieces", async () => {
    const { game, id } = await filled({ ...SCORE, most: 1000 }, 7);
    await inApp(game, async (store, object) => {
      await listen(object);
      await object.leaveCup(by("p007"), id);
      expect(await object.stopCup(id)).toEqual({ state: "cancelled", given_back: 6 });
      expect(await object.stopCup(id)).toEqual({ state: "cancelled", given_back: 6 });
      // So few rows are left that only some fit.
      const budget = { ...LOTS, rows: (rowsToday(store) + 10) / 0.9 };
      wake(store, budget);
      expect(names(6).filter((one) => gold(store, one) === 100)).toHaveLength(2);
      wake(store, budget);
      expect(names(6).filter((one) => gold(store, one) === 100)).toHaveLength(2);
      const [{ due }] = store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'cup' AND ref = ?", id) as [{ due: number }];
      expect(due % DAY).toBeLessThan(1000);
      setClock(store, due);
      runAll(store);
      expect(names(7).map((one) => gold(store, one))).toEqual(Array(7).fill(100));
      expect(hooks(store).map(({ type, data }) => [type, data.state, data.why, data.top])).toEqual([["tournament.ended", "cancelled", "stopped", []]]);
      expect(await object.joinCup(by("p007"), id, LOTS)).toEqual({ refused: "tournament_over" });
      expect(await object.stopCup("AAAAAAAAAAAA")).toEqual({ refused: "unknown_tournament" });
      // The same start does not open again.
      runAll(store);
      expect(cups(store)).toHaveLength(1);
    });
  });

  it("removes an edition that nobody signed up for, without a word", async () => {
    const game = await cupGame([{ ...BRACKET, repeats: "day" }]);
    await inApp(game, async (store, object) => {
      await listen(object);
      to(store, START);
      expect(cups(store)).toEqual([]);
      to(store, START + 20 * HOUR);
      expect(cups(store).map(({ starts }) => starts)).toEqual([START + DAY]);
      expect(hooks(store)).toEqual([]);
    });
  });

  it("cancels a bracket that would start over an hour late, and starts one that is less late", async () => {
    for (const [late, state, why] of [[61, "cancelled", "too_late"], [40, "running", null]] as const) {
      const { game, ids } = await filled(BRACKET, 3);
      await inApp(game, (store) => {
        setClock(store, START + late * MIN);
        runAll(store);
        expect(cupNow(store)).toMatchObject({ state, why });
        if (state === "running") expect(cupNow(store).round_at).toBeGreaterThanOrEqual(START + late * MIN);
        else expect(ids.map((one) => gold(store, one))).toEqual([100, 100, 100]);
      });
    }
  });
});

describe("a day that is full", () => {
  it("gives a round its time once more, and only once", async () => {
    const { game, id } = await filled(BRACKET, 2);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [{ match, a, b }] = openMatches(store) as [any];
      await object.readyCup(by(a).holder, id, match, LOTS);
      setClock(store, START + 3 * HOUR);
      runAll(store);
      expect(cupNow(store)).toMatchObject({ again: 1, round: 1, rest: null });
      expect(openMatches(store)).toMatchObject([{ here: expect.any(Number) }]);
      await object.readyCup(by(b).holder, id, match, LOTS);
      setClock(store, store.now() + 3 * HOUR);
      runAll(store);
      expect(matches(store)[0]).toMatchObject({ how: "time", here: 3 });
    });
  });

  it("waits an hour more for scores that were refused", async () => {
    const { game, ids } = await filled(SCORE, 2);
    await inApp(game, (store) => {
      to(store, START + MIN);
      setClock(store, START + 5 * HOUR);
      runAll(store);
      expect(cupNow(store)).toMatchObject({ state: "running", again: 1 });
      score(store, ids[1]!, 5, START + 30 * MIN);
      setClock(store, store.now() + 61 * MIN);
      runAll(store);
      expect(cupNow(store).state).toBe("done");
      expect(gold(store, ids[1]!)).toBe(1050);
    });
  });

  it("decides and pays nothing when no row is left, and does all of it the day after", async () => {
    const { game, ids } = await filled({ ...SCORE, prizes: [{ to: 1000, gives: [{ currency: "gold", amount: 10 }] }] }, 30);
    await inApp(game, (store) => {
      to(store, START + MIN);
      ids.forEach((one) => score(store, one, 1));
      setClock(store, START + 65 * MIN);
      const budget = budgetOf(rowsToday(store) / 27 + 1); // 90% of it is what is written, and a bit.
      runAll(store, budget);
      expect(rowsToday(store)).toBeLessThanOrEqual(budget.rows * 0.9 + 10);
      expect(ids.filter((one) => gold(store, one) === 60).length).toBeLessThan(12);
      const { due } = store.all<{ due: number }>("SELECT min(due) AS due FROM timer WHERE kind = 'cup'")[0]!;
      vi.useFakeTimers({ now: due - store.offset, toFake: ["Date"] });
      try {
        for (let i = 0; i < 9; i++) runAll(store, budget);
        expect(ids.map((one) => gold(store, one))).toEqual(Array(30).fill(60));
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("goes on with the others when one fails, and tells the owner of the copy", async () => {
    const game = await cupGame([{ ...BRACKET, key: "bad" }, { ...BRACKET, key: "good" }]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await inApp(game, async (store, object) => {
      const bad = store.all<{ id: string }>("SELECT cup.id FROM cup JOIN extra ON extra.id = tournament WHERE key = 'bad'")[0]!.id;
      enter(store, ["ann", "bob"]);
      await signUp(object, ["ann", "bob"], bad);
      store.change(store.now(), () => store.all("UPDATE cup SET settings_json = json_set(settings_json, '$.seed_by', 5), players = 3 WHERE id = ?", bad));
      setClock(store, START);
      wake(store);
      expect(cups(store)).toHaveLength(1); // The good one had nobody.
      const [{ due }] = store.all<{ due: number }>("SELECT due FROM timer WHERE ref = ?", bad) as [{ due: number }];
      expect(due).toBeGreaterThan(START + 59 * MIN);
      await vi.waitFor(() => expect(JSON.stringify(logged.mock.calls)).toContain("tournament_failed"));
      expect(JSON.stringify(logged.mock.calls)).toContain(bad);
    });
  });
});

describe("opening", () => {
  it("opens ten in a row with the longest times, and leaves none out", async () => {
    for (const [repeats, minutes] of [["day", 1440], ["week", 10_080]] as const) {
      const game = await cupGame([{ ...SCORE, repeats, lasts_minutes: minutes, sign_up_minutes: minutes, fee: null, prizes: [] }]);
      await inApp(game, async (store, object) => {
        enter(store, ["ann", "bob"]);
        const seen: number[] = [];
        for (let at = 0; at < 10; at++) {
          to(store, START + at * minutes * MIN - 60 * MIN);
          const open = cups(store).filter(({ state }) => state === "open");
          expect(open, `${repeats} ${at}`).toHaveLength(1);
          seen.push(open[0]!.starts);
          for (const id of ["ann", "bob"]) await object.joinCup({ id }, open[0]!.id, LOTS);
        }
        expect(seen).toEqual(Array.from({ length: 10 }, (_, i) => START + i * minutes * MIN));
      });
    }
  });

  it("goes on after days with nobody, when a late one takes as long as the time between two starts", async () => {
    const game = await cupGame([{ ...SCORE, repeats: "day", late: true, lasts_minutes: 1440, sign_up_minutes: 1440, fee: null }]);
    await inApp(game, async (store) => {
      for (let day = 0; day < 6; day++) {
        to(store, START + day * DAY + HOUR);
        expect(cups(store).map(({ state, starts }) => [state, starts]), `${day}`).toEqual([["running", START + day * DAY], ["open", START + (day + 1) * DAY]]);
      }
    });
  });

  it("makes an empty edition again after a change, and keeps one with players", async () => {
    const game = await cupGame();
    await inApp(game, async (store, object) => {
      enter(store, ["ann"]);
      const first = cupNow(store).id;
      expect(await save(object, [{ ...BRACKET, title: "New" }])).toMatchObject({ saved: true, tournaments: [{ key: "cup", result: "changed" }] });
      expect(cups(store)).toEqual([]);
      runAll(store);
      const { id } = cupNow(store);
      expect(id).not.toBe(first);
      await signUp(object, ["ann"]);
      await save(object, [{ ...BRACKET, title: "Newer", off: true }]);
      runAll(store);
      expect(read(object, id)).toMatchObject({ title: "New", state: "open" });
      expect((object.listCups({ server: false, me: null }) as any).tournaments).toEqual([]);
      expect((object.listCups(SERVER) as any).tournaments).toMatchObject([{ title: "Newer", off: true, editions: [{ id, players: 1 }] }]);
    });
  });

  it("opens no third one, and the end of one brings the next", async () => {
    const game = await cupGame([{ ...BRACKET, repeats: "day", sign_up_minutes: 1440, round_minutes: 1440, ready_minutes: 0, fee: null }]);
    await inApp(game, async (store, object) => {
      enter(store, names(4));
      runAll(store);
      await signUp(object, names(4));
      const first = cupNow(store);
      to(store, START + 23 * HOUR);
      const second = cups(store)[1]!.id;
      await play(object, first.id); // So its second round goes on after the next start.
      await signUp(object, names(4), second);
      to(store, START + DAY + HOUR);
      expect(cups(store).map(({ state }) => state)).toEqual(["running", "running"]);
      await object.stopCup(second);
      runAll(store);
      expect(cups(store).map(({ state, starts }) => [state, starts])).toEqual([["running", START], ["cancelled", START + DAY], ["open", START + 2 * DAY]]);
    });
  });
});

describe("matches in rooms", () => {
  const ROOMED = { ...BRACKET, room: "judged", best_of: 1 };
  it("books the rooms at the start, gives a booked match its room on a full day, and counts its result once", async () => {
    const { game, id } = await filled(ROOMED, 4);
    await inApp(game, async (store, object) => {
      setClock(store, START);
      const before = store.today(store.now()).rooms;
      runAll(store);
      expect(cupNow(store).booked).toBeGreaterThanOrEqual(1);
      expect(store.today(store.now()).rooms - before).toBeGreaterThanOrEqual(300);
      const [one] = openMatches(store) as [any];
      expect(await object.resultOfMatch(id, one.match, { game: 1, winner: one.a }, LOTS)).toEqual({ refused: "result_by_room" });
      store.change(store.now(), () => store.book("rooms", 1e6)); // Casual matches used up every share.
      const joined = (await object.joinRoom(by(one.a).holder, { match: `${id}:${one.match}` }, LOTS)) as any;
      expect(joined).toMatchObject({ room: expect.any(String), seat: 0 });
      expect(matches(store)[0]).toMatchObject({ here: 1 });
      expect(await object.joinRoom(by(one.b).holder, { match: `${id}:${one.match}` }, LOTS)).toMatchObject({ room: joined.room, seat: 1 });
      expect(await object.joinRoom(by("p001").holder, { match: `${id}:9-9` }, LOTS)).toEqual({ refused: "unknown_match" });
      const [a, b] = [one.a, one.b].map((player) => numberOf(store, player));
      const ref = `${id}:${one.match}`;
      const say = (result: Parameters<typeof matchResult>[2]) => store.change(store.now(), () => matchResult(store, ref, result, store.now()));
      expect(say({ game: 1, winner: null })).toEqual({ duplicate: false, over: false, next_game: 1 });
      expect(say({ game: 1, winner: a! })).toEqual({ duplicate: false, over: true, next_game: null });
      expect(say({ game: 1, winner: a! })).toEqual({ duplicate: true, over: true, next_game: null });
      expect(say({ game: 1, winner: b! })).toEqual({ refused: "match_over" });
      expect(await object.joinRoom(by(one.a).holder, { match: ref }, LOTS)).toEqual({ refused: "match_over" });
    });
  });

  it("gives the rooms of the rounds that never come back to the day when a person cancels", async () => {
    // From noon on, so that no midnight is near.
    const noon = Math.floor(Date.now() / DAY) * DAY + DAY / 2;
    vi.useFakeTimers({ now: noon, toFake: ["Date"] });
    try {
      const starts = noon + HOUR;
      const { game, id } = await filled({ ...ROOMED, best_of: 7, starts: iso(starts), sign_up_minutes: 120 }, 8);
      await inApp(game, async (store, object) => {
        const before = store.today(store.now()).rooms;
        vi.setSystemTime(starts);
        runAll(store);
        const { booked, round } = cupNow(store);
        expect([round, booked]).toEqual([1, 3]);
        const all = store.today(store.now()).rooms - before;
        await object.stopCup(id);
        // The 4 matches of the first round can have their rooms already, and the other 3 never come.
        expect(store.today(store.now()).rooms - before).toBe((all * 4) / 7);
      });
      const late = await filled({ ...ROOMED, best_of: 7, starts: iso(starts + HOUR), sign_up_minutes: 240 }, 8);
      await inApp(late.game, async (store, object) => {
        vi.setSystemTime(starts + HOUR);
        runAll(store);
        vi.setSystemTime(starts + DAY); // Another day never had them.
        const before = store.today(store.now()).rooms;
        await object.stopCup(late.id);
        expect(store.today(store.now()).rooms).toBe(before);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes no result that the server did not send", async () => {
    const { game, id } = await filled(ROOMED, 2);
    await inApp(game, async (store, object) => {
      setClock(store, START);
      runAll(store);
      const [one] = openMatches(store) as [any];
      const { room } = (await object.joinRoom(by(one.a).holder, { match: `${id}:${one.match}` }, LOTS)) as any;
      await object.joinRoom(by(one.b).holder, { match: `${id}:${one.match}` }, LOTS);
      const agreed = { why: "result", result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }], gone: [], disputed: [] };
      expect(roomOver(store, room, agreed as never, [], { rows: 0, requests: 0, busy: 0 }, LOTS, store.now())).toMatchObject({ ending: { counts: false, result: null } });
      expect(matches(store)[0]).toMatchObject({ games: "", won: null });
    });
  });

  it("starts nobody when the day can't hold the rooms", async () => {
    const { game, ids } = await filled({ ...ROOMED, best_of: 7 }, 4);
    await inApp(game, (store) => {
      setClock(store, START);
      runAll(store, budgetOf(rowsToday(store) / 30 + 80));
      expect(cupNow(store)).toMatchObject({ state: "cancelled", why: "day_full" });
      runAll(store);
      expect(ids.map((one) => gold(store, one))).toEqual([100, 100, 100, 100]);
      expect(store.today(store.now()).rooms).toBe(0);
    });
  });
});

describe("the settings", () => {
  const no = (one: object, said: object = {}) => {
    const read = setup.safeParse({ tournaments: [{ ...BRACKET, ...one, ...said }] });
    return read.success ? null : read.error.issues[0]!.path.at(-1);
  };
  it("checks each field", () => {
    expect(no({})).toBe(null);
    for (const [field, value] of Object.entries({ starts: "2027-01-01T10:00:30Z", sign_up_minutes: 0, from: "everyone", least: 65, most: 257, when: ["amount", ">", 1], seed_by: "segment.x", best_of: 2, ready_minutes: 30, round_minutes: 0, rounds: 3, board: "run", late: true })) expect(no({ [field]: value }), field).not.toBe(null);
    expect(no({ prizes: [{ to: 2, gives: [{ goal: "x" }] }, { to: 1, gives: [{ goal: "x" }] }] })).toBe("prizes");
    expect(no({ repeats: "day", sign_up_minutes: 1441 })).toBe("sign_up_minutes");
    expect(setup.safeParse({ tournaments: [{ ...SCORE, repeats: "day", lasts_minutes: 1441 }] }).success).toBe(false);
    expect(setup.safeParse({ tournaments: [{ ...SCORE, late: true, sign_up_minutes: 0 }] }).success).toBe(true);
  });

  it("refuses what is not there, what can be faked and what can be bought", async () => {
    const game = await cupGame([], { rooms: [JUDGED, { ...JUDGED, key: "agreed", ladder: "ranked", referee: "agree" }], streaks: [{ key: "easy", title: "Easy", on: "x", unchecked: true }] });
    await inApp(game, async (store, object) => {
      const said = (one: object, more?: object) => save(object, [one], more);
      const run = { key: "run", title: "Run", mode: "best" };
      const FAKED = { unchecked: true, most: 1000, run_code: true, least_seconds: 5 };
      expect(await said({ ...SCORE, board: "none" })).toMatchObject({ refused: "wrong_board", tournament: "race", board: "none", because: "missing" });
      expect(await said({ ...SCORE, board: "fair" })).toMatchObject({ refused: "wrong_board", because: "ladder" });
      expect(await said({ ...SCORE, board: "run" }, { boards: [{ ...run, ...FAKED }] })).toMatchObject({ refused: "wrong_board", because: "unchecked" });
      expect(await said({ ...SCORE, board: "new" }, { boards: [{ ...run, key: "new", period: "last_24_hours" }] })).toMatchObject({ refused: expect.stringMatching(/wrong_board|bad_request/) });
      expect(await said({ ...BRACKET, when: ["counter.none", ">", 1] })).toMatchObject({ refused: "unknown_name", tournament: "cup", name: "counter.none" });
      expect(await said({ ...BRACKET, when: ["streak.easy", ">", 1] })).toMatchObject({ refused: "unchecked_pays", tournament: "cup", name: "streak.easy" });
      expect(await said({ ...BRACKET, seed_by: "rating.ranked" })).toMatchObject({ refused: "unchecked_pays", name: "rating.ranked" });
      expect(await said({ ...BRACKET, room: "agreed" })).toMatchObject({ refused: "unknown_room_kind", tournament: "cup" });
      expect(await said({ ...BRACKET, fee: { currency: "none", amount: 1 } })).toMatchObject({ refused: "unknown_currency", tournament: "cup" });
      expect(await said({ ...BRACKET, prizes: [{ to: 1, gives: [{ goal: "none" }] }] })).toMatchObject({ refused: "unknown_goal", tournament: "cup" });
      expect(await said(BRACKET, { products: [{ key: "pack", title: "Pack", kind: "once", apple: "pack", gives: [{ currency: "gold", amount: 1 }] }] })).toMatchObject({ refused: expect.stringMatching(/fee_bought|setup_in_use/) });
      expect(await said({ ...BRACKET, seed_by: "rating.fair", when: ["balance.gold", ">", 1], room: "judged", prizes: [{ to: 1, gives: [{ goal: "champion" }, { item: "hat", amount: 1 }] }] })).toMatchObject({ saved: true, tournaments: [{ reads: expect.stringContaining("A bracket") }] });
      // A board that a tournament counts can't become one that players fake.
      await said(SCORE);
      for (const change of [{ ...FAKED }, { archived: true }]) expect(await object.saveBoards([{ ...run, ...change } as never], false, LOTS)).toMatchObject({ refused: "wrong_board", tournament: "race" });
      expect(store.all("SELECT 1 FROM cup")).toHaveLength(0);
      await save(object, [{ ...SCORE, off: true }, { ...BRACKET, off: true }], { products: [{ key: "pack", title: "Pack", kind: "once", apple: "pack", gives: [{ currency: "gold", amount: 1 }] }] });
      expect(await said(BRACKET)).toMatchObject({ refused: "fee_bought", tournament: "cup", currency: "gold" });
    });
  });

  it("keeps the fee of an open edition off the shop, also when the tournament is off or has no fee any more", async () => {
    const products = [{ key: "pack", title: "Pack", kind: "once", apple: "pack", gives: [{ currency: "gold", amount: 100 }] }];
    const { game, id } = await filled(BRACKET, 2);
    await inApp(game, async (store, object) => {
      for (const change of [{ off: true }, { fee: null }]) expect(await save(object, [{ ...BRACKET, ...change }], { products })).toMatchObject({ refused: "fee_bought", tournament: "cup", currency: "gold" });
      await save(object, [{ ...BRACKET, off: true }]);
      expect(await object.saveSetup(setup.parse({ products }) as never, LOTS)).toMatchObject({ refused: "fee_bought" });
      await object.stopCup(id);
      expect(await object.saveSetup(setup.parse({ products }) as never, LOTS)).toMatchObject({ saved: true });
      expect(cupNow(store).state).toBe("cancelled");
    });
  });

  it("keeps the rooms of a tournament with the server, and the board of a contest off a ladder", async () => {
    const { game, id } = await filled({ ...BRACKET, room: "judged" }, 2);
    await inApp(game, async (store, object) => {
      const rooms = (change: object) => object.saveSetup(setup.parse({ rooms: [{ ...JUDGED, ...change }] }) as never, LOTS);
      const wrong = [{ referee: "agree", ladder: "ranked" }, { referee: "none", ladder: null }, { seats: { least: 2, most: 4 } }];
      for (const change of wrong) expect(await rooms(change), JSON.stringify(change)).toMatchObject({ refused: "unknown_room_kind", tournament: "cup" });
      expect(await rooms({ off: true })).toMatchObject({ refused: "part_off", tournament: "cup" });
      expect(await rooms({ title: "New" })).toMatchObject({ saved: true });
      // The edition that is open still needs it when the tournament is off. The kind may be off then.
      expect(await save(object, [{ ...BRACKET, room: "judged", off: true }])).toMatchObject({ saved: true });
      for (const change of wrong) expect(await rooms(change), JSON.stringify(change)).toMatchObject({ refused: "unknown_room_kind", tournament: "cup" });
      expect(await rooms({ off: true })).toMatchObject({ saved: true });
      await object.stopCup(id);
      expect(await rooms(wrong[0]!)).toMatchObject({ saved: true });
    });
    const latest = { key: "lat", title: "Latest", mode: "latest" };
    const race = await cupGame([]);
    await inApp(race, async (store, object) => {
      const ladder = () => object.saveSetup(setup.parse({ ladders: [{ key: "l2", title: "Two", board: "lat", referee: "agree" }] }) as never, LOTS);
      expect(await save(object, [{ ...SCORE, board: "lat" }], { boards: [latest] })).toMatchObject({ saved: true });
      expect(await ladder()).toMatchObject({ refused: "wrong_board", tournament: "race", because: "ladder" });
      runAll(store);
      enter(store, ["ann"]);
      await signUp(object, ["ann"]);
      await save(object, [{ ...SCORE, board: "lat", off: true }]);
      expect(await ladder()).toMatchObject({ refused: "wrong_board", tournament: "race", because: "ladder" });
    });
  });

  it("says what one does, and warns of what costs a lot", async () => {
    const game = await cupGame([]);
    await inApp(game, async (_, object) => {
      const reads = async (one: object) => (await save(object, [one])).tournaments[0].reads as string;
      expect(await reads({ ...SCORE, repeats: "day" })).toBe(
        `Everybody plays in the same 1 hour, and the best score on \`run\` wins. It starts every day, first at ${iso(START).slice(0, 16).replace("T", " ")} UTC. Players who signed in can sign up in the game, and your server can sign them up too, from 4 hours before the start. It needs 2 players and has room for 64. Entering costs 50 \`gold\`. Players get the fee back if they leave before the start or the tournament is canceled. Prizes: up to place 1, 1,000 \`gold\`; up to place 2, 300 \`gold\`. All who share a place get its prize. Anyone with your public key can read the players and results.`,
      );
      expect(await reads({ ...BRACKET, room: "judged", most: 256, best_of: 3 })).toContain("rooms write about 114,750 rows");
      expect(await reads({ ...SCORE, most: 1000, prizes: [{ to: 1000, gives: ["gold"].flatMap((currency) => [{ currency, amount: 1 }, { item: "hat", amount: 1 }, { goal: "champion" }]) }] })).not.toContain("free plan");
      expect(await reads({ ...BRACKET, off: true })).toMatch(/^Off/);
    });
  });
});

describe("the reads", () => {
  it("shows a game only what the settings open", async () => {
    const { game, id } = await filled({ ...BRACKET, public: false }, 3);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one] = openMatches(store) as [any];
      const page = read(object, id, ALL, { server: false, me: { player: one.a, ended: 0 } });
      expect(page).not.toHaveProperty("players_list");
      expect(page).not.toHaveProperty("matches");
      expect(page).toMatchObject({ next_at: iso(START + 5 * MIN), rounds: 2, me: { in: true, place: 3, match: { match: one.match, here: false, here_by: iso(START + 5 * MIN), ends_at: iso(START + 30 * MIN) } } });
      expect(read(object, id, ALL, { server: false, me: { player: one.a, ended: 7 } })).toEqual({ refused: "bad_player_token" });
      const list = object.listCups({ server: false, me: { player: one.a, ended: 0 } }) as any;
      expect(list.tournaments).toMatchObject([{ tournament: "cup", icon: expect.stringContaining("trophy"), editions: [{ id, state: "running", players: 3, mine: true }] }]);
      expect(read(object, "AAAAAAAAAAAA")).toEqual({ refused: "unknown_tournament" });
    });
  });

  it("reads the players of an edition once, whatever part of it somebody asks for", async () => {
    const { game, id } = await filled({ ...SWISS, fee: null, ready_minutes: 0 }, 8);
    await inApp(game, async (store, object) => {
      to(store, START);
      await play(object, id);
      to(store, cupNow(store).rest!);
      const open = (asked: object) => read(object, id, asked, { server: false, me: null });
      expect(open(ALL).players_list).toHaveLength(8);
      const before = store.rowsRead;
      for (let from = 2; from <= 21; from++) expect(open({ from }).players_list).toHaveLength(Math.max(0, 9 - from));
      expect([open({ from: 1, round: 1 }).matches[0].match, open(ALL).matches[0].match, open({ from: 1, round: 9 }).matches]).toEqual(["1-1", "2-1", []]);
      expect(store.rowsRead - before).toBeLessThan(23 * 4);
    });
  });

  it("gives 100 players at a time", async () => {
    const { game, id } = await filled({ ...SCORE, most: 300, fee: null }, 130);
    await inApp(game, (_, object) => {
      const [first, second] = [read(object, id), read(object, id, { from: 101 })];
      expect([first.players_list.length, first.next, second.players_list.length, second.next]).toEqual([100, 101, 30, null]);
    });
  });
});

it("costs an app without one nothing", async () => {
  const [game, other] = [await cupGame([]), await cupGame([{ ...SCORE, off: true }])];
  const rows = (one: typeof game) => inApp(one, (store) => {
    enter(store, ["ann"]);
    const before = rowsToday(store);
    score(store, "ann", 5);
    planCups(store, store.now());
    return rowsToday(store) - before;
  });
  expect(await rows(game)).toBe(await rows(other));
});
