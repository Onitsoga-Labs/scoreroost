import { describe, expect, it } from "vitest";
import { relate } from "../worker/app-object/friends";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { readCards } from "../worker/app-object/player-cards";
import type { Store } from "../worker/app-object/store";
import { setup } from "../worker/schemas";
import { LOTS, handleOf, inside, play, players, refused, save, saved } from "./social";

/* What a player shows to others: worker/app-object/player-cards.ts. */

const SETUP = {
  friends: "open",
  boards: [{ key: "best", title: "Best", mode: "best", public: true }, { key: "own", title: "Own", mode: "best" }, { key: "low", title: "Low", mode: "best", order: "low", public: true }],
  currencies: [{ key: "xp", title: "XP", earn: [{ on: "won", each: 10 }], levels: { first: 10, growth: 50 } }, { key: "gems", title: "Gems" }],
  streaks: [{ key: "daily", title: "Daily", on: "won" }],
  goals: [{ key: "first", title: "First", steps: [{ on: "won", count: 1 }] }, { key: "far", title: "Far", steps: [{ on: "won", count: 99 }] }, { key: "hush", title: "Hush", steps: [{ on: "won", count: 1 }], secret: true }],
  counters: [{ key: "taps", title: "Taps", start: 3 }, { key: "hush", title: "Hush", secret: true }, { key: "all", title: "All", for: "everyone" }],
};
const CARDS = { level: "xp", goals: ["first", "far"], numbers: ["balance.xp", "counter.taps", "streak.daily", "board.low"] };
const start = (store: Store) => {
  saved(store, { ...SETUP, player_cards: CARDS });
  players(store, "ann", "bob", "cat");
  play(store, "bob", { actions: [{ name: "won", amount: 2 }], scores: [{ board: "low", score: 42 }, { board: "own", score: 1 }] });
};
const cards = (store: Store, viewer: string | null, ...names: string[]) => readCards(store, viewer, viewer === null ? names : names.map((id) => handleOf(store, id)), store.now()) as any;

describe("player cards", () => {
  it("show what the developer chose, by handle in a game and by the own ids to a server", () =>
    inside("cards show", (store) => {
      players(store, "zoe");
      expect(cards(store, null, "zoe")).toMatchObject({ refused: "part_off", part: "player_cards" });
      start(store);
      const card = { handle: handleOf(store, "bob"), label: expect.any(String), look: null, level: { currency: "xp", level: expect.any(Number), title: "XP" }, goals: [{ goal: "first", title: "First", icon: expect.stringContaining("/icons/"), level: 1 }], numbers: { "balance.xp": 20, "counter.taps": 3, "streak.daily": 1, "board.low": 42 } };
      expect(cards(store, "ann", "bob")).toEqual({ cards: [expect.objectContaining(card)] });
      expect(JSON.stringify(cards(store, "ann", "bob"))).not.toContain('"bob"');
      expect(cards(store, null, "bob", "bob", "nobody", "ann").cards.map((one: any) => one.player)).toEqual(["bob", "ann"]);
      expect(cards(store, null, "ann").cards[0]).toMatchObject({ goals: [], numbers: { "board.low": null } });
    }));

  it("leave out who hides, who is restricted and who blocked, and always show one's own", () =>
    inside("cards leave", (store) => {
      start(store);
      players(store, "hid", "gone", "kept", "foe", "hated");
      hidePlayer(store, "hid", "public", LOTS, store.now());
      hidePlayer(store, "gone", "everyone", LOTS, store.now());
      restrictPlayer(store, "kept", true, store.now());
      relate(store, { id: "foe" }, { id: "ann" }, { as: "block" }, LOTS, store.now());
      relate(store, { id: "ann" }, { id: "hated" }, { as: "block" }, LOTS, store.now());
      expect(cards(store, "ann", "hid", "gone", "kept", "foe", "hated", "cat").cards.map((one: any) => one.handle)).toEqual([handleOf(store, "cat")]);
      expect(cards(store, "hid", "hid").cards).toHaveLength(1);
      expect(cards(store, null, "hid", "foe").cards.map((one: any) => one.player)).toEqual(["foe"]);
    }));

  it("show a score that the board lists for nobody to its player only", () =>
    inside("cards list from", (store) => {
      saved(store, { boards: [{ key: "best", title: "Best", mode: "best", public: true, list_from: 20 }, { key: "low", title: "Low", mode: "best", order: "low", public: true, list_from: 20 }], player_cards: { numbers: ["board.best", "board.low"] } });
      players(store, "ann", "bob");
      play(store, "ann", { scores: [{ board: "best", score: 5 }, { board: "low", score: 50 }] });
      const of = (viewer: string | null) => cards(store, viewer, "ann").cards[0].numbers;
      expect([of("bob"), of(null), of("ann")]).toEqual([{ "board.best": null, "board.low": null }, { "board.best": null, "board.low": null }, { "board.best": 5, "board.low": 50 }]);
      play(store, "ann", { scores: [{ board: "best", score: 20 }, { board: "low", score: 20 }] });
      expect(of("bob")).toEqual({ "board.best": 20, "board.low": 20 });
    }));

  it("refuse what is secret, private or shared, and drop what became so later", () =>
    inside("cards refuse", (store) => {
      start(store);
      const sent = (more: object) => save(store, { player_cards: { ...CARDS, ...more } });
      expect(sent({ level: "gems" })).toMatchObject({ refused: "bad_request", issues: [{ field: "player_cards.level" }] });
      expect(sent({ goals: ["first", "hush"] })).toMatchObject({ issues: [{ field: "player_cards.goals.1" }] });
      for (const name of ["counter.hush", "counter.all"]) expect(sent({ numbers: [name] })).toMatchObject({ issues: [{ field: "player_cards.numbers.0" }] });
      expect(sent({ numbers: ["board.own"] })).toMatchObject({ refused: "wrong_board", board: "own", because: "private" });
      expect([sent({ level: "no" }), sent({ goals: ["no"] }), sent({ numbers: ["balance.no"] }), sent({ numbers: ["streak.no"] }), sent({ numbers: ["counter.no"] }), sent({ numbers: ["board.no"] })]).toEqual(["unknown_currency", "unknown_goal", "unknown_currency", "unknown_streak", "unknown_counter", "unknown_board"].map(refused));
      for (const wrong of [{ numbers: ["balance.a", "balance.b", "balance.c", "balance.d", "balance.e"] }, { numbers: ["name.x"] }, { goals: ["first", "first"] }]) expect(setup.safeParse({ player_cards: wrong }).success).toBe(false);
      saved(store, { boards: [{ ...SETUP.boards[2]!, public: false }], goals: [{ ...SETUP.goals[0]!, off: true }], counters: [{ ...SETUP.counters[0]!, secret: true }] });
      expect(cards(store, "ann", "bob").cards[0]).toMatchObject({ goals: [], numbers: { "board.low": null, "counter.taps": null, "balance.xp": 20 } });
      saved(store, { player_cards: null });
      expect(cards(store, "ann", "bob")).toEqual(refused("part_off"));
    }));
});
