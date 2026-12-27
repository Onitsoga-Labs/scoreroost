import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clean } from "../worker/app-object/clean";
import { DAY } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import type { FriendsOf } from "../worker/app-object/friends";
import { groupCatalog, groupsLife, readGroups, setGroups } from "../worker/app-object/groups";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { startGuest } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import type { AppObject } from "../worker/app-object";
import type { Store } from "../worker/app-object/store";
import { GROUPS } from "../worker/numbers";
import { setup } from "../worker/schemas";
import { LOTS, MINUTE, NOW, inGame, inside, play, players, refused, rows, save, saved } from "./social";
import { room } from "./room";

/* Groups on boards: worker/app-object/groups.ts. */

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => void vi.setSystemTime(Date.now() + ms);

const CITY = { key: "city", title: "City", from: "player", values: ["lisbon", "porto", "faro"], least: 2 };
const SCHOOL = { key: "school", title: "School", least: 2 };
const BOARD = { key: "best", title: "Best", mode: "best", public: true };
const set = (store: Store, who: FriendsOf | string, groups: Record<string, string | null>, more: object = {}, budget = LOTS) => setGroups(store, typeof who === "string" ? { id: who } : who, { groups, ...more }, budget, store.now()) as any;
const start = (store: Store, more: object = {}) => saved(store, { groups: [CITY, SCHOOL], boards: [BOARD], ...more });
const score = (store: Store, id: string, points: number, board = "best", more: object = {}) => play(store, id, { scores: [{ board, score: points, ...more }] });
type Asked = { group?: string; value?: string; player?: string; limit?: number; open?: boolean };
const rank = (object: AppObject, { group = "city", limit = 100, open = false, ...more }: Asked = {}, board = "best", plan: "free" | "paid" = "free") => object.groupRanking(board, undefined, { group, limit, open, ...more }, plan) as any;
const ids = (said: any) => said.list.map((one: any) => one.player);

describe("the groups of a player", () => {
  it("are those of the setup: a game chooses from the list, and a server sets the rest", () =>
    inside("groups choose", (store) => {
      players(store, "ann");
      const ann = inGame(store, "ann");
      expect(set(store, "ann", { city: "porto" })).toMatchObject({ refused: "unknown_group", name: "city" });
      start(store);
      expect(set(store, ann, { city: "porto" })).toEqual({ on: true, groups: { city: "porto" } });
      expect(set(store, ann, { school: "a" })).toMatchObject({ refused: "server_only", name: "school" });
      expect([set(store, ann, { city: "paris" }), set(store, "ann", { city: "paris" })]).toEqual(Array(2).fill(refused("unknown_group_value")));
      expect(set(store, "ann", { school: "a", club: "b" })).toMatchObject({ refused: "unknown_group", name: "club" });
      expect(set(store, "ann", { school: "a" })).toEqual({ on: true, groups: { city: "porto", school: "a" } });
      expect(copyOf(store, "ann")).toMatchObject({ groups: { city: "porto", school: "a" } });
      expect(groupCatalog(store)).toEqual([{ key: "city", title: "City", from: "player", open: false, values: CITY.values }, { key: "school", title: "School", from: "server", open: false }]);
      expect(readGroups(store, { id: "nobody" })).toEqual(refused("no_player"));
    }));

  it("change twice a day in the game, also after taking one out, and taking out always works", () =>
    inside("groups twice", (store) => {
      start(store);
      players(store, "ann");
      const ann = inGame(store, "ann");
      set(store, ann, { city: "porto" });
      expect(set(store, ann, { city: "porto" })).toMatchObject({ groups: { city: "porto" } }); // The same again is no change.
      expect(set(store, ann, { city: null })).toEqual({ on: true, groups: {} });
      expect(set(store, ann, { city: "faro" })).toMatchObject({ groups: { city: "faro" } });
      expect(set(store, ann, { city: "lisbon" })).toMatchObject({ refused: "group_changed_twice", name: "city", retry_after: 12 * 3600 });
      expect(set(store, ann, { city: null })).toMatchObject({ groups: {} });
      expect(set(store, ann, { city: "lisbon" })).toEqual(refused("group_changed_twice"));
      expect(set(store, "ann", { city: "lisbon" })).toMatchObject({ groups: { city: "lisbon" } }); // The server is not counted.
      set(store, ann, { city: null });
      later(DAY);
      while (clean(store, store.now()));
      expect(rows(store, "grouped")).toBe(0);
      expect(set(store, ann, { city: "lisbon" })).toMatchObject({ groups: { city: "lisbon" } });
    }));

  it("give no new choices after a no and a yes, also when the no came with a merge", () =>
    inside("groups no twice", (store) => {
      start(store);
      players(store, "ann", "bob", "g");
      for (const id of ["ann", "bob"]) {
        const who = inGame(store, id);
        set(store, who, { city: "porto" });
        set(store, who, { city: "faro" });
        if (id === "ann") expect(set(store, who, {}, { on: false })).toEqual({ on: false, groups: {} });
        else {
          set(store, "g", {}, { on: false });
          expect(mergePlayers(store, "bob", { guest: "g", any: true, add: false } as never, "m", LOTS, NOW)).not.toHaveProperty("refused");
          expect(readGroups(store, who)).toEqual({ on: false, groups: {} });
        }
        expect(set(store, who, { city: "lisbon" }, { on: true })).toEqual(expect.objectContaining({ refused: "group_changed_twice" }));
      }
      later(DAY);
      while (clean(store, store.now()));
      expect([rows(store, "grouped"), set(store, inGame(store, "ann"), { city: "lisbon" }, { on: true }).groups]).toEqual([0, { city: "lisbon" }]);
    }));

  it("let a player leave one that the server chose", () =>
    inside("groups leave one", (store) => {
      start(store);
      players(store, "ann");
      set(store, "ann", { city: "porto", school: "a" });
      expect(set(store, inGame(store, "ann"), { school: null })).toEqual({ on: true, groups: { city: "porto" } });
      expect(set(store, inGame(store, "ann"), { school: "a" })).toEqual(refused("server_only"));
    }));

  it("end with the player's no, which the server cannot undo by sending one, and stay closed to one who is restricted", () =>
    inside("groups no", (store) => {
      start(store);
      players(store, "ann", "bob");
      set(store, "ann", { city: "porto", school: "a" });
      expect(set(store, "ann", {}, { on: false })).toEqual({ on: false, groups: {} });
      expect([set(store, "ann", { city: "porto" }), rows(store, "grouped")]).toEqual([refused("groups_said_no"), 0]);
      expect(set(store, inGame(store, "ann"), { city: "faro" }, { on: true })).toEqual({ on: true, groups: { city: "faro" } });
      set(store, "bob", { school: "a" });
      restrictPlayer(store, "bob", true, NOW);
      expect([set(store, "bob", { city: "faro" }), set(store, "bob", { school: null })]).toEqual([refused("player_restricted"), { on: true, groups: {} }]);
    }));

  it("need room for a yes and none for a no", () =>
    inside("groups room", (store) => {
      start(store);
      players(store, "ann");
      set(store, "ann", { city: "porto" });
      const none = { ...room(100), rows: 0, strangers: 0 };
      expect(set(store, "ann", { city: "faro" }, {}, none)).toEqual(refused("over_budget"));
      expect(set(store, "ann", { city: null }, {}, none)).toEqual({ on: true, groups: {} });
      expect(set(store, "ann", {}, { on: false }, none)).toEqual({ on: false, groups: {} });
    }));

  it("go when their kind is turned off, before it can come back", () =>
    inside("groups off", (store) => {
      start(store);
      players(store, "ann", "bob");
      for (const id of ["ann", "bob"]) set(store, id, { city: "porto", school: "a" });
      saved(store, { groups: [{ ...CITY, off: true }] });
      expect([readGroups(store, { id: "ann" }), save(store, { groups: [CITY] })]).toEqual([{ on: true, groups: { school: "a" } }, refused("groups_ending")]);
      expect(groupsLife.due!(store, NOW)).toBe(NOW);
      while (groupsLife.work!(store, NOW, {} as never));
      expect([groupsLife.due!(store, NOW), rows(store, "grouped")]).toEqual([null, 2]);
      saved(store, { groups: [CITY] });
      expect(readGroups(store, { id: "ann" })).toEqual({ on: true, groups: { school: "a" } });
    }));

  it("take only settings that say who chooses, and open only what a player chose", () => {
    const sent = (more: object) => setup.safeParse({ groups: [{ ...CITY, ...more }] }).success;
    expect([sent({}), sent({ open: true, least: 10 }), sent({ from: "server", values: undefined })]).toEqual([true, true, true]);
    expect([sent({ values: undefined }), sent({ open: true, least: 9 }), sent({ open: true, least: 10, from: "server" }), sent({ least: 1 }), sent({ values: ["a", "a"] })]).toEqual(Array(5).fill(false));
    expect(setup.safeParse({ groups: ["a", "b", "c", "d"].map((key) => ({ ...CITY, key })) }).success).toBe(false);
  });

  it("move with a guest where the player has none, and leave with a deletion", () =>
    inside("groups merge", (store) => {
      start(store);
      players(store, "ann", "g1", "bob", "g2");
      set(store, "ann", { city: "porto" });
      set(store, "g1", { city: "faro", school: "a" });
      set(store, "g2", { city: "faro" });
      set(store, "bob", {}, { on: false });
      for (const [id, guest] of [["ann", "g1"], ["bob", "g2"]] as const) expect(mergePlayers(store, id, { guest, any: true, add: false } as never, `m ${id}`, LOTS, NOW)).not.toHaveProperty("refused");
      expect([readGroups(store, { id: "ann" }), readGroups(store, { id: "bob" })]).toEqual([{ on: true, groups: { city: "porto", school: "a" } }, { on: false, groups: {} }]);
      erase(store, "ann", NOW, LOTS, NOW);
      expect(rows(store, "grouped")).toBe(0);
    }));
});

describe("a board inside a group", () => {
  const BOARDS = [
    BOARD,
    { key: "low", title: "Low", mode: "best", order: "low", public: true },
    { key: "ties", title: "Ties", mode: "latest", ties: "tiebreak", public: true },
    { key: "daily", title: "Daily", mode: "best", period: "day", public: true },
    { key: "hot", title: "Hot", mode: "best", period: "last_24_hours", public: true },
    { key: "listed", title: "Listed", mode: "best", list_from: 20, public: true },
  ];

  it("ranks as a slow count of its members does", () =>
    inside("groups rank", (store, object) => {
      start(store, { boards: BOARDS });
      const all = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, score: (i * 7) % 23, tiebreak: i % 5, city: CITY.values[i % 3]! }));
      for (const { id, score, tiebreak, city } of all) {
        play(store, id, { scores: BOARDS.map(({ key }) => ({ board: key, score: key === "listed" ? score + 10 : score, tiebreak, ...(key === "ties" && { version: 1 }) })) });
        set(store, id, { city });
      }
      hidePlayer(store, "p3", "everyone", LOTS, NOW);
      hidePlayer(store, "p6", "public", LOTS, NOW);
      const porto = all.filter(({ city, id }) => city === "lisbon" && id !== "p3");
      for (const { key } of BOARDS) {
        const shows = porto.filter(({ score }) => key !== "listed" || score + 10 >= 20);
        const before = (a: (typeof all)[number], b: (typeof all)[number]) => (key === "low" ? a.score < b.score : a.score > b.score || (key === "ties" && a.score === b.score && a.tiebreak > b.tiebreak));
        const places = Object.fromEntries(shows.map((one) => [one.id, 1 + shows.filter((other) => before(other, one)).length]));
        const said = rank(object, { value: "lisbon" }, key);
        expect([key, said.of, Object.fromEntries(said.list.map((one: any) => [one.player, one.place]))]).toEqual([key, shows.length, places]);
        const open = rank(object, { player: "p9", open: true }, key);
        expect([key, open.place, open.list.length]).toEqual([key, places.p9 ?? null, shows.length - Number("p6" in places)]); // Who hides from public lists has a place and no line.
        expect(JSON.stringify(open)).not.toMatch(/"p\d+"/);
      }
    }));

  it("shows who looks around their own place, with a new best at once", () =>
    inside("groups own", (store, object) => {
      start(store);
      for (let i = 0; i < 30; i++) (score(store, `p${i}`, 100 - i), set(store, `p${i}`, { city: "porto" }));
      const said = rank(object, { player: "p20", limit: 3, open: true });
      expect([said.place, said.of, said.list.map((one: any) => one.place)]).toEqual([21, 30, [1, 2, 3, 19, 20, 21, 22, 23]]);
      expect(said.list.filter((one: any) => one.me)).toHaveLength(1);
      score(store, "p20", 500);
      expect(rank(object, { player: "p20", limit: 3 })).toMatchObject({ place: 1, as_of: said.as_of, list: [{ player: "p20", me: true }, { player: "p0", place: 2 }, { player: "p1", place: 3 }] });
      expect(rank(object, { player: "p1", limit: 3 }).place).toBe(2); // The rest stands until the next ranking.
      later(MINUTE);
      expect(rank(object, { player: "p1", limit: 3 }).place).toBe(3);
    }));

  it("is one of the players in it now: who came is in it at once, and who left or is gone shows in no line", () =>
    inside("groups now", (store, object) => {
      start(store);
      for (const [i, id] of ["ann", "bob", "cat", "dan"].entries()) (score(store, id, 10 - i), set(store, id, { city: id === "dan" ? "faro" : "porto" }));
      expect(ids(rank(object, { value: "porto" }))).toEqual(["ann", "bob", "cat"]);
      set(store, "dan", { city: "porto" });
      expect(rank(object, { player: "dan" })).toMatchObject({ place: 4, of: 4 });
      set(store, "bob", { city: null });
      erase(store, "ann", NOW, LOTS, NOW);
      expect(rank(object, { value: "porto" })).toMatchObject({ list: [{ player: "cat", place: 3 }] });
      later(MINUTE);
      expect(rank(object, { value: "porto" })).toMatchObject({ list: [{ player: "cat", place: 1 }, { player: "dan", place: 2 }] });
    }));

  it("waits for enough players, but not for the server", () =>
    inside("groups least", (store, object) => {
      start(store, { groups: [{ ...CITY, least: 3 }] });
      for (const id of ["ann", "bob"]) (score(store, id, 5), set(store, id, { city: "porto" }));
      expect(rank(object, { player: "ann", open: true })).toEqual({ board: "best", group: "city", value: "porto", period: expect.anything(), as_of: expect.any(String), of: null, place: null, list: [], least: 3 });
      expect(rank(object, { value: "porto" })).toMatchObject({ of: 2 });
      expect(rank(object, { value: "nowhere" })).toMatchObject({ of: 0, list: [] });
    }));

  it("is closed to a game but for the player's own group, unless the developer opens it", () =>
    inside("groups closed", (store, object) => {
      start(store);
      players(store, "ann", "bob");
      set(store, "ann", { city: "porto", school: "a" });
      expect(rank(object, { player: "ann", open: true })).toMatchObject({ value: "porto" });
      for (const asked of [{ value: "porto" }, { player: "ann", value: "faro" }, { player: "ann", value: "porto" }, { player: "bob" }, { group: "club", player: "ann" }, {}]) expect(rank(object, { open: true, ...asked }), JSON.stringify(asked)).toEqual(refused("unknown_group"));
      saved(store, { boards: [{ ...BOARD, public: false }] });
      expect([rank(object, { player: "ann", open: true }).refused, rank(object, { player: "ann" }).value]).toEqual([expect.any(String), "porto"]);
      saved(store, { boards: [BOARD, { key: "arcade", title: "A", mode: "best", public: true, most: 10, run_code: true, least_seconds: 5, unchecked: true }] });
      const { player } = startGuest(store, LOTS, NOW) as { player: string };
      set(store, player, { city: "porto", school: "a" });
      expect([rank(object, { player, open: true }), rank(object, { player, open: true, group: "school" }).value]).toEqual([refused("sign_in_first"), "a"]);
      saved(store, { groups: [{ ...CITY, open: true, least: 10 }] });
      expect([rank(object, { value: "faro", open: true }), rank(object, { player, open: true }).value]).toEqual([expect.objectContaining({ value: "faro" }), "porto"]);
    }));

  it("reads a large group once for some time, and stops at the rows of the day", () =>
    inside("groups rows", (store, object) => {
      start(store);
      const many = 3000;
      const board = (store.all("SELECT id FROM board WHERE key = 'best'")[0] as { id: number }).id;
      players(store, "ann");
      const [{ kind }] = store.all<{ kind: number }>("SELECT id AS kind FROM extra WHERE key = 'city'") as [{ kind: number }];
      store.change(NOW, () => {
        store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO player (external_id, handle, created) SELECT 'm' || i, 'h' || i, 0 FROM n", many);
        store.all("INSERT INTO entry (board, period, player, score, tiebreak, occurred) SELECT ?, '', number, number, 0, 0 FROM player WHERE external_id LIKE 'm%'", board);
        store.all("INSERT INTO grouped (player, kind, value) SELECT number, ?, 'porto' FROM player WHERE external_id LIKE 'm%'", kind);
      });
      const first = rank(object, { value: "porto", limit: 5 });
      expect(first).toMatchObject({ of: many });
      const read = () => store.kv.get<{ rows: number }>("group_reads")!.rows;
      const before = read();
      expect(before).toBeGreaterThan(2 * many);
      // Somebody who goes in and out and reads each time makes nobody read it again.
      for (const value of ["porto", "faro", null, "porto"]) (set(store, "ann", { city: value }), rank(object, { value: "porto", limit: 5 }));
      expect(read()).toBe(before);
      later(2 * MINUTE);
      expect(rank(object, { value: "porto" }).as_of).toBe(first.as_of);
      later(2 * MINUTE);
      const next = rank(object, { value: "porto", limit: 5 });
      expect(next.as_of).not.toBe(first.as_of);
      store.kv.put("group_reads", { day: Math.floor(NOW / DAY), rows: GROUPS.reads.free });
      later(10 * MINUTE);
      expect(rank(object, { value: "porto", limit: 5 })).toMatchObject({ of: many, as_of: next.as_of });
      expect(rank(object, { value: "porto", limit: 5 }, "best", "paid").as_of).not.toBe(next.as_of);
      store.forget(); // As after the object woke anew: the count is still there.
      expect(rank(object, { value: "porto" })).toEqual(refused("slow_down"));
      later(DAY);
      expect(rank(object, { value: "porto" })).toMatchObject({ of: many });
    }));

  it("keeps rows of the day for players and the server when strangers used up theirs", () =>
    inside("groups strangers", (store, object) => {
      start(store, { groups: [{ ...CITY, open: true, least: 10 }, SCHOOL], boards: [{ key: "best", title: "Best", mode: "best", period: "day", public: true }] });
      for (const id of ["ann", "bob"]) (score(store, id, 5), set(store, id, { city: id === "ann" ? "porto" : "faro", school: "a" }));
      const reads = () => store.kv.get<{ rows: number; games: number; strangers: number }>("group_reads");
      // A day without a score costs nothing, whichever date somebody makes up.
      expect(object.groupRanking("best", ["1999-03-04"], { group: "city", value: "porto", limit: 10, open: true }, "free")).toMatchObject({ of: null, list: [] });
      expect(reads()).toBeUndefined();
      rank(object, { value: "porto", open: true });
      expect(reads()).toMatchObject({ rows: 50, games: 50, strangers: 50 }); // At least so much, because each one writes a row.
      const used = (part: number, strangers = part) => store.kv.put("group_reads", { day: Math.floor(NOW / DAY), rows: GROUPS.reads.free * part, games: GROUPS.reads.free * part, strangers: GROUPS.reads.free * strangers });
      used(0.5);
      expect(rank(object, { value: "faro", open: true })).toEqual(refused("slow_down"));
      expect(rank(object, { player: "bob", open: true })).toMatchObject({ value: "faro" });
      used(0.75, 0.5);
      expect(rank(object, { player: "bob", group: "school", open: true })).toEqual(refused("slow_down"));
      expect(rank(object, { value: "a", group: "school" })).toMatchObject({ of: 2 });
    }));

  it("has no ranking above the most members", () =>
    inside("groups large", (store, object) => {
      start(store);
      score(store, "bob", 5); // A board without any score has an empty ranking, whatever the size of the group.
      set(store, "bob", { city: "faro" });
      const [{ kind }] = store.all<{ kind: number }>("SELECT id AS kind FROM extra WHERE key = 'city'") as [{ kind: number }];
      const add = (from: number, to: number) => store.change(store.now(), () => {
        store.all("WITH RECURSIVE n(i) AS (SELECT ?1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2) INSERT INTO player (external_id, handle, created) SELECT 'm' || i, 'h' || i, 0 FROM n", from, to);
        store.all("INSERT INTO grouped (player, kind, value) SELECT number, ?, 'porto' FROM player WHERE number NOT IN (SELECT player FROM grouped)", kind);
      });
      add(1, GROUPS.members);
      expect(rank(object, { value: "porto" })).toMatchObject({ of: 0 });
      add(GROUPS.members + 1, GROUPS.members + 1);
      later(DAY);
      expect(rank(object, { value: "porto" })).toEqual(refused("group_too_large"));
    }));

  it("starts again after a test app moved back to now", () =>
    inside("groups clock", async (store, object) => {
      start(store);
      for (const id of ["ann", "bob"]) (score(store, id, 5), set(store, id, { city: "porto" }));
      store.offset = 3 * DAY;
      expect(rank(object, { value: "porto" }).as_of).toBe(new Date(NOW + 3 * DAY).toISOString());
      store.offset = 0;
      expect(rank(object, { value: "porto" }).as_of).toBe(new Date(NOW).toISOString());
    }));
});
