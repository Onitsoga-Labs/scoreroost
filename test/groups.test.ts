import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clean } from "../worker/app-object/clean";
import { DAY, openBy } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { exportPart } from "../worker/app-object/export";
import type { FriendsOf } from "../worker/app-object/friends";
import { groupCatalog, groupsLife, readGroups, restoreGroups, setGroups } from "../worker/app-object/groups";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { startGuest } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import { readSetup } from "../worker/app-object/setup";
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
/** What one app has on the free plan. NOW is noon, and OPEN of it is open then. */
const SHARE = 1_250_000;
const OPEN = openBy(SHARE, NOW);
type Asked = { group?: string; value?: string; player?: string; limit?: number; open?: boolean };
const rank = (object: AppObject, { group = "city", limit = 100, open = false, ...more }: Asked = {}, board = "best", share = SHARE) => object.groupRanking(board, undefined, { group, limit, open, ...more }, share) as any;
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
      expect(rank(object, { player: "ann", open: true })).toEqual({ board: "best", group: "city", value: "porto", period: expect.anything(), as_of: expect.any(String), of: null, place: null, better: null, list: [], least: 3 });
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
      const read = () => store.groupReads!.rows;
      const before = read();
      expect([before >= 2 * many, before < 2 * many + 20]).toEqual([true, true]); // The key in the group and the entry, and nothing else for each.
      // Somebody who goes in and out and reads each time makes nobody read it again.
      for (const value of ["porto", "faro", null, "porto"]) (set(store, "ann", { city: value }), rank(object, { value: "porto", limit: 5 }));
      expect(read()).toBe(before);
      later(2 * MINUTE);
      expect(rank(object, { value: "porto" }).as_of).toBe(first.as_of);
      later(2 * MINUTE);
      const next = rank(object, { value: "porto", limit: 5 });
      expect(next.as_of).not.toBe(first.as_of);
      store.groupReads!.rows = SHARE;
      later(10 * MINUTE);
      expect(rank(object, { value: "porto", limit: 5 })).toMatchObject({ of: many, as_of: next.as_of });
      expect(rank(object, { value: "porto", limit: 5 }, "best", 10 * SHARE).as_of).not.toBe(next.as_of); // A larger limit helps at once.
    }));

  it("lets lists get older before a group without one waits, and never until midnight", () =>
    inside("groups hour", (store, object) => {
      start(store);
      for (const id of ["ann", "bob", "cat"]) (score(store, id, 5), set(store, id, { city: { ann: "porto", bob: "faro", cat: "lisbon" }[id]! }));
      const first = rank(object, { value: "porto" });
      later(MINUTE);
      expect(rank(object, { value: "porto" }).as_of).not.toBe(first.as_of);
      const old = rank(object, { value: "porto" }).as_of;
      store.groupReads!.rows = Math.ceil(OPEN * 0.8);
      later(MINUTE);
      expect(rank(object, { value: "porto" }).as_of).toBe(old);
      expect(rank(object, { value: "faro" })).toMatchObject({ of: 1 }); // It had none yet.
      store.groupReads!.rows = OPEN;
      later(MINUTE);
      expect(rank(object, { value: "porto" }).as_of).toBe(old);
      expect(rank(object, { value: "lisbon" })).toEqual(expect.objectContaining({ refused: "slow_down", retry_after: 57 * 60 }));
      later(57 * MINUTE); // 13:00: more is open. Of what is open now most is used, but the old one is not an hour old yet.
      expect(rank(object, { value: "lisbon" })).toMatchObject({ of: 1 });
      expect(rank(object, { value: "porto" }).as_of).toBe(old);
      later(2 * MINUTE);
      expect(rank(object, { value: "porto" }).as_of).not.toBe(old);
    }));

  it("writes its count once for many rankings, and an object that woke anew goes on from it", () =>
    inside("groups count", (store, object) => {
      start(store);
      for (let i = 0; i < 20; i++) (score(store, `p${i}`, i), set(store, `p${i}`, { city: "porto" }));
      const put = vi.spyOn(store, "bill");
      for (let i = 0; i < 1000; i++) (later(10_000), rank(object, { value: "porto" }));
      const { rows: read, unsaved } = store.groupReads!;
      expect(read).toBeGreaterThanOrEqual(40_000);
      expect(put.mock.calls.length).toBeLessThanOrEqual(Math.ceil(read / (SHARE / 1000)));
      store.groupReads = undefined;
      store.ranked = undefined;
      later(MINUTE);
      rank(object, { value: "porto" });
      expect([unsaved < SHARE / 1000, store.groupReads!.rows >= read - unsaved]).toEqual([true, true]);
      later(DAY);
      rank(object, { value: "porto" });
      expect(store.groupReads!.rows).toBeLessThan(100);
    }));

  it("reads two rows for each member, on a board with an old entry of each too", () =>
    inside("groups cost", (store, object) => {
      start(store, { boards: [{ ...BOARD, period: "day" }] });
      for (let d = 0; d < 3; d++) (Array.from({ length: 50 }, (_, i) => score(store, `p${i}`, i)), later(DAY));
      later(-DAY);
      for (let i = 0; i < 50; i++) set(store, `p${i}`, { city: "porto" });
      const from = store.rowsRead;
      rank(object, { value: "porto", limit: 1 });
      expect([store.groupReads!.rows, store.rowsRead - from < 130]).toEqual([expect.toSatisfy((n: number) => n >= 100 && n <= 102), true]);
    }));

  it("says which part of the group a player beats, as the whole board does", () =>
    inside("groups better", (store, object) => {
      const boards = [BOARD, { key: "low", title: "Low", mode: "best", order: "low" }, { key: "ties", title: "Ties", mode: "best", ties: "tiebreak" }, { key: "listed", title: "Listed", mode: "best", list_from: 3 }];
      start(store, { boards });
      for (let i = 0; i < 23; i++) (play(store, `p${i}`, { scores: boards.map(({ key }) => ({ board: key, score: (i * 5) % 7, tiebreak: i % 3 })) }), set(store, `p${i}`, { city: "porto" }));
      for (const { key } of boards)
        for (let i = 0; i < 23; i++) {
          const whole = object.view(key, {}, `p${i}`) as any;
          expect([key, i, rank(object, { player: `p${i}` }, key)]).toEqual([key, i, expect.objectContaining({ of: whole.of, place: whole.place, better: whole.better })]);
        }
    }));

  it("keeps rows of the day for players and the server when strangers used up theirs", () =>
    inside("groups strangers", (store, object) => {
      start(store, { groups: [{ ...CITY, open: true, least: 10 }, SCHOOL], boards: [{ key: "best", title: "Best", mode: "best", period: "day", public: true }] });
      for (const id of ["ann", "bob"]) (score(store, id, 5), set(store, id, { city: id === "ann" ? "porto" : "faro", school: "a" }));
      // A day without a score costs nothing, whichever date somebody makes up.
      expect(object.groupRanking("best", ["1999-03-04"], { group: "city", value: "porto", limit: 10, open: true }, SHARE)).toMatchObject({ of: null, list: [] });
      expect(store.groupReads).toBeUndefined();
      rank(object, { value: "porto", open: true });
      const { rows: all, games, strangers } = store.groupReads!;
      expect([all > 0, games, strangers]).toEqual([true, all, all]);
      const used = (part: number, strangers = part) => void (store.groupReads = { day: Math.floor(NOW / DAY), rows: OPEN * part, games: OPEN * part, strangers: OPEN * strangers, unsaved: 0 });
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

describe("a group that ends", () => {
  const WEEK = { ...CITY, forget_days: 7 };
  const city = (store: Store, id: string) => (readGroups(store, { id }) as any).groups.city;
  const tidy = (store: Store) => { while (clean(store, store.now())); };
  const day = (store: Store, id: string) => store.all<{ day: number; changes: number }>("SELECT day, changes FROM grouped JOIN player ON number = player WHERE external_id = ?", id)[0]!;
  const lines = (store: Store, noNames: boolean) => {
    const all: string[] = [];
    for (let from: string | null = null, first = true; first || from; first = false) {
      const part = exportPart(store, from, undefined, noNames);
      all.push(...part.lines);
      from = part.next;
    }
    return all.filter((line) => line.startsWith('{"social_of"')).map((line) => JSON.parse(line));
  };

  it("is gone after so many UTC days in every read, before the clean-up too", () =>
    inside("groups week", (store, object) => {
      start(store, { groups: [WEEK, SCHOOL] });
      for (const id of ["ann", "bob"]) (score(store, id, 5), set(store, inGame(store, id), { city: "porto" }), set(store, id, { school: "a" }));
      vi.setSystemTime(Date.parse("2027-01-07T23:59:59Z"));
      expect([city(store, "ann"), rank(object, { player: "ann" }).of]).toEqual(["porto", 2]);
      later(1000);
      expect([readGroups(store, { id: "ann" }), copyOf(store, "ann")]).toEqual([{ on: true, groups: { school: "a" } }, expect.objectContaining({ groups: { school: "a" } })]);
      expect([rank(object, { player: "ann" }), rank(object, { value: "porto" }).list, rows(store, "grouped")]).toEqual([refused("unknown_group"), [], 4]);
      expect(lines(store, false).map(({ groups }) => groups)).toEqual([{ school: "a" }, { school: "a" }]);
      tidy(store);
      expect(rows(store, "grouped")).toBe(2);
    }));

  it("shows nobody a group that is under its least once choices in it ended, before the clean-up too", () =>
    inside("groups ended", (store, object) => {
      const open = { ...CITY, least: 10, open: true };
      start(store, { groups: [{ ...open, forget_days: 30 }] });
      for (let i = 0; i < 10; i++) (score(store, `p${i}`, 5), set(store, `p${i}`, { city: "porto" }));
      later(8 * DAY);
      for (const id of ["p0", "p1"]) set(store, id, { city: "porto" });
      const all = () => rank(object, { value: "porto", open: true });
      expect([all().of, all().list.length]).toEqual([10, 10]);
      saved(store, { groups: [{ ...open, forget_days: 7 }] });
      expect([all(), rows(store, "grouped")]).toEqual([expect.objectContaining({ of: null, list: [], least: 10 }), 10]);
      // All are over: what was read for that counts too, or anybody could read it again and again.
      later(8 * DAY);
      const used = () => store.groupReads!.rows;
      all();
      const before = used();
      later(MINUTE);
      all();
      expect(used()).toBeGreaterThan(before);
    }));

  it("does not tell by its time whether somebody is in a group under its least", () =>
    inside("groups time", (store, object) => {
      start(store, { groups: [{ ...CITY, least: 10, open: true }] });
      score(store, "ann", 5);
      set(store, "ann", { city: "porto" });
      const both = () => ["porto", "faro"].map((value) => rank(object, { value, open: true })).map(({ value: _, ...said }) => said);
      for (const wait of [0, 5000]) {
        later(wait);
        const [porto, faro] = both();
        expect(porto).toEqual(faro);
      }
      store.groupReads!.rows = SHARE;
      const [porto, faro] = both();
      expect(porto).toEqual(faro);
    }));

  it("goes on for who chooses it again, once a day and without one of the changes, and for nothing else", () =>
    inside("groups again", (store) => {
      start(store, { groups: [WEEK, SCHOOL] });
      players(store, "ann", "bob", "cat");
      const ann = inGame(store, "ann");
      set(store, ann, { city: "porto" });
      for (const id of ["bob", "cat"]) set(store, id, { city: "porto" });
      later(3 * DAY);
      const none = { ...room(100), rows: 0, strangers: 0 };
      expect(set(store, ann, { city: "porto" }, {}, none)).toHaveProperty("refused");
      const before = day(store, "ann").day;
      expect([set(store, ann, { city: "porto" }).groups, day(store, "ann")]).toEqual([{ city: "porto" }, { day: before + 3, changes: 0 }]);
      expect(set(store, "ann", { city: "porto" }, {}, none).groups).toEqual({ city: "porto" }); // Nothing to write on the same day.
      set(store, "bob", { city: "porto" });
      play(store, "cat", { scores: [{ board: "best", score: 9 }] });
      readGroups(store, { id: "cat" });
      later(4 * DAY);
      expect(["ann", "bob", "cat"].map((id) => city(store, id))).toEqual(["porto", "porto", undefined]);
      expect(set(store, ann, { city: "faro" }).groups).toEqual({ city: "faro" });
      restrictPlayer(store, "bob", true, NOW);
      expect(set(store, "bob", { city: "porto" }).groups).toEqual({ city: "porto" }); // As without an end, but the days don't start anew.
      later(3 * DAY);
      expect(["ann", "bob"].map((id) => city(store, id))).toEqual(["faro", undefined]);
    }));

  it("counts from the day when it was turned on, stays when a save leaves it out, and goes with null", () =>
    inside("groups since", (store) => {
      start(store);
      players(store, "ann", "bob");
      set(store, "ann", { city: "porto" });
      store.change(NOW, () => store.all("UPDATE grouped SET day = 0")); // As a server's from before.
      later(30 * DAY);
      saved(store, { groups: [WEEK] });
      const [line] = (readSetup(store) as any).groups;
      expect(line).toEqual({ ...WEEK, open: false, off: false });
      expect(save(store, { groups: [line] }).groups[0]).toMatchObject({ result: "same", reads: expect.stringContaining("7 days after") });
      saved(store, { groups: [CITY], complete: true, boards: [BOARD] });
      expect((readSetup(store) as any).groups[0].forget_days).toBe(7);
      later(6 * DAY);
      set(store, "bob", { city: "faro" });
      tidy(store);
      expect([city(store, "ann"), city(store, "bob")]).toEqual(["porto", "faro"]);
      later(DAY);
      expect([city(store, "ann"), city(store, "bob")]).toEqual([undefined, "faro"]);
      saved(store, { groups: [{ ...CITY, forget_days: 1 }] });
      expect(city(store, "bob")).toBeUndefined();
      set(store, "bob", { city: "faro" });
      saved(store, { groups: [{ ...CITY, forget_days: null }] });
      later(300 * DAY);
      expect([city(store, "bob"), "forget_days" in (readSetup(store) as any).groups[0]]).toEqual(["faro", false]);
    }));

  it("is in none of our copies, and an older copy brings none back", () =>
    inside("groups copies", (store) => {
      start(store, { groups: [WEEK, SCHOOL] });
      players(store, "ann", "bob");
      set(store, "ann", { city: "porto", school: "a" });
      set(store, "bob", { city: "porto" });
      expect(lines(store, true)).toEqual([{ social_of: "ann", groups: { school: "a" } }]);
      expect(lines(store, false)).toHaveLength(2);
      store.change(NOW, () => store.all("DELETE FROM grouped"));
      store.change(NOW, () => restoreGroups(store, 1, { city: "porto", school: "b" }));
      expect(rows(store, "grouped")).toBe(1);
    }));

  it("leaves no empty line after a no when only the server set it today, and a merge keeps its day", () =>
    inside("groups day", (store) => {
      start(store, { groups: [WEEK] });
      players(store, "ann", "bob", "g");
      set(store, "ann", { city: "porto" });
      set(store, "ann", {}, { on: false });
      expect(rows(store, "grouped")).toBe(0);
      set(store, "g", { city: "faro" });
      later(3 * DAY);
      expect(mergePlayers(store, "bob", { guest: "g", any: true, add: false } as never, "m", LOTS, store.now())).not.toHaveProperty("refused");
      expect(city(store, "bob")).toBe("faro");
      later(4 * DAY);
      expect(city(store, "bob")).toBeUndefined();
    }));

  it("is cleaned up in pieces, with half of the day's rows at most, and costs nothing without the setting", () =>
    inside("groups pieces", (store) => {
      start(store);
      const [{ kind }] = store.all<{ kind: number }>("SELECT id AS kind FROM extra WHERE key = 'city'") as [{ kind: number }];
      const fill = () => store.change(store.now(), () => {
        store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12000) INSERT INTO grouped (player, kind, value, day) SELECT 1000 + i, ?, 'porto', iif(i % 2, 0, 99999) FROM n", kind);
        store.waive();
      });
      fill();
      const read = (rows?: number) => {
        const from = store.rowsRead;
        let runs = 1;
        while (clean(store, store.now(), null, rows)) runs++;
        return { runs, read: store.rowsRead - from };
      };
      expect(read().read).toBeLessThan(500);
      saved(store, { groups: [WEEK] });
      later(7 * DAY);
      expect([read(8000).runs, rows(store, "grouped")]).toEqual([expect.any(Number), expect.toSatisfy((n: number) => n >= 10_000 && n < 12_000)]);
      later(DAY);
      const { read: looked } = read();
      expect([rows(store, "grouped"), looked < 40_000]).toEqual([6000, true]);
    }));

  it("goes by the clock of a test app", () =>
    inside("groups ahead", (store) => {
      start(store, { groups: [WEEK] });
      players(store, "ann");
      set(store, "ann", { city: "porto" });
      store.offset = 8 * DAY;
      expect(city(store, "ann")).toBeUndefined();
      store.offset = 0;
      expect(city(store, "ann")).toBe("porto");
    }));

  it("takes 1 to 90 days, or null", () => {
    const sent = (forget_days: unknown) => setup.safeParse({ groups: [{ ...CITY, forget_days }] }).success;
    expect([1, 90, null, undefined].map(sent)).toEqual([true, true, true, true]);
    expect([0, 91, 1.5, "7"].map(sent)).toEqual([false, false, false, false]);
  });
});
