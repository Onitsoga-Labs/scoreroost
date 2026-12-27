import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clean } from "../worker/app-object/clean";
import { DAY } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { listFriends, relate, setSwitches } from "../worker/app-object/friends";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import { playedTogether } from "../worker/app-object/recent";
import type { Store } from "../worker/app-object/store";
import { RECENT } from "../worker/numbers";
import { setup } from "../worker/schemas";
import { describeRules, readSetup } from "../worker/app-object/setup";
import { LOTS, MINUTE, NOW, befriend, handleOf, inGame, inside, players, refused, rows, saved, written } from "./social";

/* Whom a player played with lately: worker/app-object/recent.ts. */

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => void vi.setSystemTime(Date.now() + ms);
const met = (store: Store, ...ids: string[]) => playedTogether(store, ids, LOTS, store.now()) as any;
const list = (store: Store, id: string) => listFriends(store, { id }, "recent", 0, store.now()) as any;
const ids = (store: Store, id: string) => list(store, id).people.map((one: any) => one.player);
const start = (store: Store, ...names: string[]) => {
  saved(store, { friends: "open", recent_players: true });
  players(store, ...names);
};

describe("recent players", () => {
  it("are off until the developer turns them on, and start empty each time", () =>
    inside("recent off", (store) => {
      players(store, "ann", "bob");
      expect([met(store, "ann", "bob"), list(store, "ann")]).toEqual(Array(2).fill({ refused: "part_off", part: "recent_players" }));
      expect(rows(store, "met")).toBe(0);
      start(store);
      expect(met(store, "ann", "bob")).toEqual({ noted: 2 });
      befriend(store, "ann", "bob");
      expect(list(store, "ann")).toMatchObject({ list: "recent", next: null, people: [{ player: "bob", met_on: "2027-01-01", friend: true }] });
      later(1000);
      saved(store, { recent_players: null });
      expect(list(store, "ann")).toEqual(refused("part_off"));
      later(1000);
      saved(store, { recent_players: true });
      expect(ids(store, "ann")).toEqual([]);
      expect(met(store, "ann", "bob")).toEqual({ noted: 2 });
      expect(ids(store, "ann")).toEqual(["bob"]);
    }));

  it("note a round of two to sixteen, once an hour for the same people, and keep the newest twenty", () =>
    inside("recent rounds", (store) => {
      const all = Array.from({ length: 24 }, (_, i) => `p${i}`);
      start(store, "ann", ...all);
      expect([met(store, "ann"), met(store, "ann", "ann"), met(store, "ann", "nobody"), met(store, ...all.slice(0, 17))]).toEqual(Array(4).fill({ noted: 0 }));
      expect(met(store, ...all.slice(0, 16))).toEqual({ noted: 16 });
      expect(ids(store, "p0")).toHaveLength(15);
      const before = written(store);
      for (let i = 0; i < 5; i++) (later(10 * MINUTE), expect(met(store, "p0", "p1")).toEqual({ noted: 0 }));
      expect(written(store)).toBe(before);
      later(11 * MINUTE);
      expect(met(store, "p0", "p1")).toEqual({ noted: 2 });
      for (const id of all.slice(0, 21)) (later(MINUTE), met(store, "ann", id));
      expect(ids(store, "ann")).toEqual(all.slice(1, 21).reverse());
      expect(store.all("SELECT dropped FROM met JOIN player ON number = player WHERE external_id = 'ann'")).toEqual([{ dropped: 1 }]);
      // The one who was cut still has ann, and the deletion finds that.
      expect(ids(store, "p0")).toContain("ann");
      const handle = handleOf(store, "ann");
      erase(store, "ann", store.now(), LOTS, store.now());
      expect(store.all("SELECT 1 FROM met WHERE instr(list_json, ?)", handle)).toEqual([]);
    }));

  it("take a no, a block, a hidden and a restricted player out at once, also after the round", () =>
    inside("recent no", (store) => {
      start(store, "ann", "bob", "cat", "dan", "eve", "fay", "gus");
      met(store, "ann", "bob", "cat", "dan", "eve", "fay", "gus");
      setSwitches(store, { id: "bob" }, { in_recent: false }, LOTS, NOW);
      relate(store, { id: "cat" }, { id: "ann" }, { as: "block" }, LOTS, NOW);
      relate(store, { id: "ann" }, { id: "dan" }, { as: "block" }, LOTS, NOW);
      hidePlayer(store, "eve", "public", LOTS, NOW);
      restrictPlayer(store, "fay", true, NOW);
      expect([ids(store, "ann"), ids(store, "bob")]).toEqual([["gus"], []]);
      expect(copyOf(store, "ann")).toMatchObject({ recent_players: [{ handle: handleOf(store, "gus"), met_on: "2027-01-01" }] });
      later(2 * 60 * MINUTE);
      expect(met(store, "ann", "bob", "cat", "dan", "eve", "fay")).toEqual({ noted: 2 }); // Cat and dan, who have nothing against each other.
      const game = listFriends(store, inGame(store, "ann"), "recent", 0, store.now());
      expect(game).toMatchObject({ people: [{ handle: handleOf(store, "gus") }] });
      expect(JSON.stringify(game)).not.toContain('"gus"');
    }));

  it("keep nothing after a no, and are in the player's copy while a list is stored", () =>
    inside("recent stored", (store) => {
      start(store, "ann", "bob", "cat", "guest");
      met(store, "ann", "bob", "cat");
      const handle = handleOf(store, "ann");
      setSwitches(store, { id: "ann" }, { in_recent: false }, LOTS, NOW);
      expect(store.all("SELECT 1 FROM met WHERE instr(list_json, ?)", handle)).toEqual([]);
      expect([rows(store, "met"), copyOf(store, "ann")]).toEqual([2, expect.not.objectContaining({ recent_players: expect.anything() })]);
      // The no of a guest who becomes bob counts for bob's list too.
      setSwitches(store, { id: "guest" }, { in_recent: false }, LOTS, NOW);
      mergePlayers(store, "bob", { guest: "guest", any: true, add: false } as never, "m", LOTS, NOW);
      expect(rows(store, "met")).toBe(0);
      players(store, "dan");
      met(store, "cat", "dan");
      saved(store, { recent_players: null });
      expect(copyOf(store, "cat")).toMatchObject({ recent_players: [{ handle: handleOf(store, "dan") }] });
    }));

  it("end after seven days on both sides", () =>
    inside("recent end", (store) => {
      start(store, "ann", "bob", "cat");
      met(store, "ann", "bob");
      later(3 * DAY);
      met(store, "ann", "cat");
      later(4 * DAY + 1);
      expect([ids(store, "ann"), ids(store, "bob")]).toEqual([["cat"], []]);
      while (clean(store, store.now()));
      expect(rows(store, "met")).toBe(2);
      later(3 * DAY);
      while (clean(store, store.now()));
      expect(rows(store, "met")).toBe(0);
    }));

  it("take 1 to 100 people and 1 to 90 days, and keep them when `true` is sent", () =>
    inside("recent numbers", (store) => {
      const now = () => describeRules(store).recent_players;
      const sent = () => (readSetup(store) as { recent_players?: object }).recent_players;
      saved(store, { friends: "open", recent_players: true });
      expect([now(), sent()]).toEqual([{ players: RECENT.players.usual, days: RECENT.days.usual }, true]);
      saved(store, { recent_players: { players: 100, days: 90 } });
      saved(store, { recent_players: true });
      expect([now(), sent()]).toEqual(Array(2).fill({ players: 100, days: 90 }));
      const since = () => store.all("SELECT settings_json FROM extra WHERE key = 'recent_players'");
      const before = since();
      later(MINUTE);
      saved(store, { recent_players: sent() });
      expect(since()).toEqual(before);
      for (const wrong of [{ players: 0 }, { players: 101 }, { days: 0 }, { days: 91 }, { days: 1.5 }, { since: 1 }]) expect(setup.safeParse({ recent_players: wrong }).success, JSON.stringify(wrong)).toBe(false);
    }));

  it("go by the days of the setting on both sides, also when it changes", () =>
    inside("recent days", (store) => {
      const all = () => { while (clean(store, store.now())); };
      const stored = () => store.all<{ list_json: string }>("SELECT list_json FROM met").flatMap(({ list_json }) => JSON.parse(list_json)).length;
      start(store, "ann", "bob", "cat");
      saved(store, { recent_players: { players: 20, days: 90 } });
      met(store, "ann", "bob");
      later(89 * DAY);
      all();
      expect([ids(store, "ann"), ids(store, "bob")]).toEqual([["bob"], ["ann"]]);
      met(store, "ann", "cat");
      later(2 * DAY);
      expect(ids(store, "ann")).toEqual(["cat"]);
      all();
      expect([stored(), rows(store, "met")]).toEqual([2, 2]);
      // Fewer days: hidden at once, and gone with the next clean-up. Off leaves 7 days.
      later(6 * DAY);
      saved(store, { recent_players: { days: 7 } });
      expect([ids(store, "ann"), stored()]).toEqual([[], 2]);
      all();
      expect(rows(store, "met")).toBe(0);
      saved(store, { recent_players: { days: 90 } });
      met(store, "ann", "bob");
      later(8 * DAY);
      saved(store, { recent_players: null });
      all();
      expect(rows(store, "met")).toBe(0);
    }));

  it("show fewer people at once, keep them in the copy, and write a round that is larger than the list once an hour", () =>
    inside("recent people", (store) => {
      const all = Array.from({ length: 6 }, (_, i) => `p${i}`);
      start(store, "ann", ...all);
      for (const id of all) (later(MINUTE), met(store, "ann", id));
      saved(store, { recent_players: { players: 2 } });
      expect([ids(store, "ann"), (copyOf(store, "ann") as any).recent_players.length]).toEqual([["p5", "p4"], 6]);
      later(2 * 60 * MINUTE);
      expect(met(store, ...all)).toEqual({ noted: 6 });
      expect(met(store, ...all)).toEqual({ noted: 0 });
      expect(store.all("SELECT dropped, json_array_length(list_json) AS n FROM met JOIN player ON number = player WHERE external_id = 'p0'")).toEqual([{ dropped: 1, n: 2 }]);
      // A merge cuts at the same number, and a deletion still finds every list.
      players(store, "guest");
      met(store, "guest", "ann");
      const handle = handleOf(store, "ann");
      mergePlayers(store, "p0", { guest: "guest", any: true, add: false } as never, "m", LOTS, store.now());
      expect(ids(store, "p0")).toHaveLength(2);
      erase(store, "ann", store.now(), LOTS, store.now());
      expect(store.all("SELECT 1 FROM met WHERE instr(list_json, ?)", handle)).toEqual([]);
    }));

  it("join the lists of a guest and an account, and a no of either wins", () =>
    inside("recent merge", (store) => {
      start(store, "ann", "g1", "bob", "g2", "cat", "dan");
      met(store, "ann", "cat");
      later(MINUTE);
      met(store, "g1", "dan");
      met(store, "g2", "dan");
      setSwitches(store, { id: "bob" }, { in_recent: false }, LOTS, store.now());
      for (const [id, guest] of [["ann", "g1"], ["bob", "g2"]] as const) expect(mergePlayers(store, id, { guest, any: true, add: false } as never, `m ${id}`, LOTS, store.now())).not.toHaveProperty("refused");
      expect([ids(store, "ann"), ids(store, "dan"), ids(store, "bob")]).toEqual([["dan", "cat"], ["ann"], []]);
    }));
});
