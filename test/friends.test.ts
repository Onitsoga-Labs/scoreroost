import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { DAY, dateOf } from "../worker/app-object/day";
import { erase, hasAnything } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { type Asked, type FriendList, type FriendsOf, dropBonds, endFriends, listFriends, makeFriendCode, onBoardOf, relate, setSwitches, takeFriendCode, unrelate } from "../worker/app-object/friends";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { startGuest } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, placesOf } from "../worker/app-object/person";
import { countEvent } from "../worker/app-object/score";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import { signIn } from "../worker/app-object/signed-in";
import type { Store } from "../worker/app-object/store";
import { amongFriends } from "../worker/app-object/view";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { FRIENDS } from "../worker/numbers";
import { board, setup } from "../worker/schemas";
import { Agent, Person, SITE, countingLimit, liveApp, madeStudio, secretFor, worker } from "./agent";
import { appNow, limitRows, room } from "./room";

/* Friends, followers and blocks: worker/app-object/friends.ts. All names and ids are made up. */

const LOTS = room(1e9);
const NOW = Date.parse("2027-01-01T23:30:00Z"); // The whole day of games is open.
const HOUR = 3_600_000;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, { id: `friends ${name}`, jurisdiction: "eu" }), (object) => run(object.store, object));
const ARCADE = board.parse({ key: "arcade", title: "Arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true });
/** For players of a server. It takes no run, which a board that a game writes to must have. */
const WINS = board.parse({ key: "wins", title: "Wins", mode: "best", public: true });
const mode = (store: Store, friends: "codes" | "open" | null) => saveSetup(store, setup.parse({ friends }), Date.now()) as any;
const open = (store: Store) => expect(mode(store, "open")).toMatchObject({ saved: true });
const play = (store: Store, id: string, score = 5, more: object = {}) => countEvent(store, { player: id, key: randomBytes(8).toString("hex"), at: Date.now(), scores: [{ board: "wins", score }], ...more } as never, LOTS, Date.now()) as any;
/** Players of a server, each with a score. */
const players = (store: Store, ...ids: string[]) => (saveBoards(store, [ARCADE, WINS], false, Date.now()), ids.forEach((id, i) => play(store, id, 10 + i)));
const guest = (store: Store) => (saveBoards(store, [ARCADE], false, Date.now()), { holder: (startGuest(store, LOTS, Date.now()) as { player: string }).player });
const signed = (store: Store, id: string, from?: { holder: string }) => {
  const said = signIn(store, { id, provider: "google", nonce: randomBytes(8).toString("hex"), ends: Date.now() + HOUR, guest: from?.holder, server: false }, LOTS, Date.now()) as { handle: string };
  return { holder: { id, handle: said.handle, until: Date.now() + DAY } };
};
/** A player of the test as one who signed in in the game. */
const proven = (store: Store, id: string) => (store.all("UPDATE player SET device = 2 WHERE external_id = ?", id), { holder: { id, handle: handleOf(store, id), until: Date.now() + DAY } });
const idOf = (who: FriendsOf) => ("id" in who ? who.id : typeof who.holder === "string" ? who.holder : who.holder.id);
const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;
const handleOf = (store: Store, id: string) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", id)[0]!.handle;
const as = (store: Store, who: FriendsOf | string, other: string, kind: Asked["as"], more: { agreed?: true; budget?: ReturnType<typeof room>; last?: boolean } = {}) => {
  const from = typeof who === "string" ? { id: who } : who;
  const { budget = LOTS, last, ...rest } = more;
  return relate(store, from, "id" in from ? { id: other } : { handle: handleOf(store, other) }, { as: kind, ...rest }, budget, Date.now(), last) as any;
};
const un = (store: Store, who: FriendsOf | string, other: string, budget = LOTS) => {
  const from = typeof who === "string" ? { id: who } : who;
  return unrelate(store, from, "id" in from ? { id: other } : { handle: handleOf(store, other) }, budget, Date.now()) as any;
};
const allow = (store: Store, ...ids: string[]) => ids.forEach((id) => expect(setSwitches(store, { id }, { takes_requests: true, takes_followers: true }, LOTS, Date.now())).toEqual({ takes_requests: true, takes_followers: true }));
const befriend = (store: Store, one: string, other: string) => expect(as(store, one, other, "friend", { agreed: true })).toEqual({ is: "friend" });
const list = (store: Store, who: FriendsOf | string, which: FriendList = "friends", from = 0, page?: number) => listFriends(store, typeof who === "string" ? { id: who } : who, which, from, Date.now(), page) as any;
const ids = (store: Store, id: string, which: FriendList = "friends") => list(store, id, which).people.map((one: any) => one.player);
/** Every row, by the ids of both. */
const bonds = (store: Store) => store.all<{ line: string }>("SELECT a.external_id || ' ' || kind || ' ' || b.external_id AS line FROM bond JOIN player a ON a.number = player JOIN player b ON b.number = other ORDER BY 1").map(({ line }) => line);
const written = (store: Store) => store.told(Date.now()).rows_written;
const usage = (store: Store) => store.all<Record<string, number>>("SELECT * FROM usage_day WHERE day = ?", dateOf(Date.now()))[0]!;
const used = (store: Store, column: string, n: number) => store.all(`UPDATE usage_day SET ${column} = ? WHERE day = ?`, Math.ceil(n), dateOf(Date.now()));
const scores = (store: Store) => store.all<{ id: string; score: number }>("SELECT external_id AS id, score FROM entry JOIN player ON number = player WHERE period = (SELECT min(period) FROM entry) AND external_id NOT IN ('bob', 'enemy', 'other', 'hates') ORDER BY number DESC").map(({ id, score }) => [id, score]);
const lines = (store: Store) => {
  const out: string[] = [];
  for (let next: string | null = null; ; ) {
    const piece: { lines: string[]; next: string | null } = exportPart(store, next, undefined, true);
    out.push(...piece.lines);
    if ((next = piece.next) === null) return out;
  }
};

describe("the setting", () => {
  it("is off by default, stays when a save leaves it out, and has codes only or everything", () =>
    inside("off", (store) => {
      players(store, "ann", "bob");
      expect(readSetup(store)).not.toHaveProperty("friends");
      for (const kind of ["friend", "follow", "block"] as const) expect(as(store, "ann", "bob", kind)).toEqual({ refused: "friends_off" });
      expect(makeFriendCode(store, { id: "ann" }, LOTS, NOW)).toEqual({ refused: "friends_off" });
      expect(takeFriendCode(store, { id: "ann" }, "ABCDEFGH", LOTS, NOW)).toEqual({ refused: "friends_off" });
      expect(setSwitches(store, { id: "ann" }, { takes_requests: true }, LOTS, NOW)).toEqual({ refused: "friends_off" });
      expect(list(store, "ann")).toMatchObject({ mode: null, takes_requests: false, takes_followers: false, people: [], next: null });
      expect(mode(store, "codes")).toMatchObject({ saved: true });
      expect(saveSetup(store, setup.parse({ complete: true, boards: [ARCADE, WINS] }), NOW)).toMatchObject({ saved: true });
      expect(readSetup(store)).toMatchObject({ friends: "codes" });
      // By a code only: nobody can be asked, and no switch can be on.
      expect(as(store, "ann", "bob", "friend")).toEqual({ refused: "cannot_ask" });
      expect(as(store, "ann", "bob", "follow")).toEqual({ refused: "cannot_ask" });
      expect(setSwitches(store, { id: "ann" }, { takes_requests: true }, LOTS, NOW)).toEqual({ refused: "friends_off" });
      befriend(store, "ann", "bob");
    }));

  it("ends requests and followers when it goes down, and everything when it goes off, and shows no old row when it is on again", () =>
    inside("down", (store) => {
      players(store, "ann", "bob", "cat", "dan");
      open(store);
      allow(store, "ann", "bob");
      befriend(store, "ann", "bob");
      as(store, "cat", "ann", "friend");
      as(store, "dan", "ann", "follow");
      as(store, "bob", "dan", "block");
      expect(bonds(store)).toEqual(["ann friend bob", "bob block dan", "bob friend ann", "cat asked ann", "dan follow ann"]);
      expect(mode(store, "codes")).toMatchObject({ saved: true });
      expect(bonds(store)).toEqual(["ann friend bob", "bob block dan", "bob friend ann"]);
      open(store);
      // Everybody says yes again.
      expect(list(store, "ann")).toMatchObject({ takes_requests: false, takes_followers: false });
      expect(as(store, "cat", "ann", "friend")).toEqual({ refused: "cannot_ask" });
      allow(store, "ann");
      makeFriendCode(store, { id: "ann" }, LOTS, NOW);
      expect(mode(store, null)).toMatchObject({ saved: true });
      expect([bonds(store), store.all("SELECT * FROM player_code"), readSetup(store).friends]).toEqual([[], [], undefined]);
      open(store);
      expect(list(store, "ann")).toMatchObject({ takes_requests: false, people: [] });
    }));

  it("goes in pieces, and waits until all of it is gone before it is on again", () =>
    inside("pieces", async (store, object) => {
      players(store, "ann", "bob");
      open(store);
      const [ann] = [numberOf(store, "ann")];
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12000) INSERT INTO bond SELECT 100000 + i, ?, iif(i % 2, 'follow', 'block'), NULL FROM n", ann);
      befriend(store, "ann", "bob");
      expect(mode(store, "codes")).toMatchObject({ saved: true });
      const left = () => store.all<{ n: number }>("SELECT count(*) AS n FROM bond")[0]!.n;
      expect(left()).toBe(12002 - 5000);
      // Down to codes is done, and up again has to wait. Off always works.
      expect(mode(store, "open")).toEqual({ refused: "friends_ending" });
      expect(mode(store, null)).toMatchObject({ saved: true });
      expect(mode(store, "codes")).toEqual({ refused: "friends_ending" });
      expect(readSetup(store)).not.toHaveProperty("friends");
      // What is left can be seen and removed.
      expect(list(store, "ann").mode).toBe(null);
      if (left()) expect(object.rules()).toMatchObject({ friends: null, friends_ending: true });
      const rows = written(store);
      while (endFriends(store, Date.now()));
      expect(left()).toBe(0);
      expect(written(store)).toBe(rows); // Not the app's use.
      expect(object.rules()).toMatchObject({ friends_ending: false });
      open(store);
    }));

  it("is finished by the alarm", async () => {
    const stub = appObject(env, { id: "friends alarm", jurisdiction: "eu" });
    await runInDurableObject(stub, async (object) => {
      players(object.store, "ann");
      open(object.store);
      object.store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12000) INSERT INTO bond SELECT 100000 + i, 1, 'follow', NULL FROM n");
      await object.saveSetup(setup.parse({ friends: null }) as never, LOTS);
    });
    for (let i = 0; i < 6; i++) await runDurableObjectAlarm(stub);
    await runInDurableObject(stub, ({ store }) => {
      expect(store.all("SELECT 1 FROM bond LIMIT 1")).toEqual([]);
      expect(store.all("SELECT friends_left FROM meta")).toEqual([{ friends_left: 0 }]);
    });
  });
});

describe("two players", () => {
  it("become friends when one asks and the other says yes, and a second call of each writes nothing", () =>
    inside("ask", (store) => {
      players(store, "ann", "bob");
      open(store);
      expect(as(store, "ann", "bob", "friend")).toEqual({ refused: "cannot_ask" }); // Nobody can be asked before they allow it.
      allow(store, "bob");
      expect(as(store, "ann", "bob", "friend")).toEqual({ is: "asked" });
      expect(list(store, "bob", "asked_you").people).toEqual([expect.objectContaining({ player: "ann", expires_at: new Date(NOW + 30 * DAY).toISOString() })]);
      expect(ids(store, "ann", "you_asked")).toEqual(["bob"]);
      const before = written(store);
      expect(as(store, "ann", "bob", "friend")).toEqual({ is: "asked" });
      expect(written(store)).toBe(before);
      expect(ids(store, "bob")).toEqual([]);
      // The other asks too: that is a yes. Also with the switch off by now.
      setSwitches(store, { id: "bob" }, { takes_requests: false }, LOTS, NOW);
      expect(as(store, "bob", "ann", "friend")).toEqual({ is: "friend" });
      expect([ids(store, "ann"), ids(store, "bob"), ids(store, "bob", "asked_you")]).toEqual([["bob"], ["ann"], []]);
      const after = written(store);
      for (const [one, other] of [["ann", "bob"], ["bob", "ann"]] as const) for (const kind of ["friend", "follow"] as const) expect(as(store, one, other, kind)).toEqual({ is: "friend" });
      expect(written(store)).toBe(after);
      expect(un(store, "ann", "bob")).toEqual({ removed: true });
      expect(bonds(store)).toEqual([]);
      expect(un(store, "ann", "bob")).toEqual({ removed: false });
    }));

  it("lose a request after 30 days, and the daily run removes it", () =>
    inside("late", (store) => {
      players(store, "ann", "bob");
      open(store);
      allow(store, "bob");
      as(store, "ann", "bob", "friend");
      vi.setSystemTime(NOW + 30 * DAY + 1);
      expect([ids(store, "bob", "asked_you"), ids(store, "ann", "you_asked")]).toEqual([[], []]);
      expect(as(store, "bob", "ann", "friend")).toEqual({ refused: "cannot_ask" }); // Ann takes no requests, and hers is over.
      clean(store, Date.now());
      expect(bonds(store)).toEqual([]);
    }));

  it("follow each other without a yes to each one, if the player allowed followers, who can remove one or all", () =>
    inside("follow", (store) => {
      players(store, "ann", "bob", "cat");
      open(store);
      allow(store, "ann");
      for (const id of ["bob", "cat"]) expect(as(store, id, "ann", "follow")).toEqual({ is: "follow" });
      expect([ids(store, "ann", "followers"), ids(store, "bob", "following"), ids(store, "ann", "following")]).toEqual([["bob", "cat"], ["ann"], []]);
      expect(un(store, "ann", "bob")).toEqual({ removed: true });
      expect(ids(store, "ann", "followers")).toEqual(["cat"]);
      expect(as(store, "bob", "ann", "follow")).toEqual({ is: "follow" }); // Removed, and not blocked.
      expect(setSwitches(store, { id: "ann" }, { takes_followers: false }, LOTS, NOW)).toEqual({ takes_requests: true, takes_followers: false });
      expect(bonds(store)).toEqual([]);
      expect(as(store, "bob", "ann", "follow")).toEqual({ refused: "cannot_ask" });
    }));

  it("are apart after a block, which only the one who made it sees and can lift", () =>
    inside("block", (store) => {
      players(store, "ann", "bob");
      open(store);
      allow(store, "ann", "bob");
      befriend(store, "ann", "bob");
      expect(as(store, "ann", "bob", "block")).toEqual({ is: "block" });
      expect(bonds(store)).toEqual(["ann block bob"]);
      expect([ids(store, "ann", "blocked"), ids(store, "bob", "blocked"), ids(store, "bob")]).toEqual([["bob"], [], []]);
      for (const kind of ["friend", "follow"] as const) {
        expect(as(store, "bob", "ann", kind)).toEqual({ refused: "cannot_ask" });
        expect(as(store, "ann", "bob", kind)).toEqual({ refused: "cannot_ask" });
        expect(as(store, "bob", "ann", "friend", { agreed: true })).toEqual({ refused: "cannot_ask" });
      }
      expect(un(store, "bob", "ann")).toEqual({ removed: false }); // It does not lift the block, and does not tell of it.
      expect(as(store, "bob", "ann", "block")).toEqual({ is: "block" });
      expect(un(store, "ann", "bob")).toEqual({ removed: true });
      expect(bonds(store)).toEqual(["bob block ann"]);
      expect(as(store, "ann", "bob", "friend")).toEqual({ refused: "cannot_ask" });
    }));

  it("get one refusal for every cause, with the same work, so that nobody learns which", () =>
    inside("same", (store) => {
      players(store, "ann", "off", "blocks", "hidden", "kept", "full", "gone");
      open(store);
      allow(store, "blocks", "hidden", "kept", "full", "gone");
      as(store, "blocks", "ann", "block");
      hidePlayer(store, "hidden", "everyone", LOTS, NOW);
      restrictPlayer(store, "kept", true, NOW);
      const full = numberOf(store, "full");
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) INSERT INTO bond SELECT ?, 100000 + i, 'friend', NULL FROM n", full);
      const work = (handle: string, kind: "friend" | "follow") => {
        const spy = vi.spyOn(store, "all");
        const said = relate(store, proven(store, "ann"), { handle }, { as: kind }, LOTS, Date.now());
        const asked = spy.mock.calls.map(([query]) => query).slice(1);
        spy.mockRestore();
        return [said, asked];
      };
      erase(store, "gone", NOW, LOTS, NOW);
      for (const kind of ["friend", "follow"] as const) {
        const first = work("AAAAAAAAAAAA", kind);
        expect(first[0]).toEqual({ refused: "cannot_ask" });
        for (const id of ["ann", "off", "blocks", "hidden", "kept", ...(kind === "friend" ? ["full"] : [])]) expect(work(handleOf(store, id), kind), id).toEqual(first);
      }
      // A block of nobody is answered like one of somebody.
      expect(relate(store, proven(store, "ann"), { handle: "AAAAAAAAAAAA" }, { as: "block" }, LOTS, NOW)).toEqual({ is: "block" });
      expect(as(store, proven(store, "ann"), "off", "block")).toEqual({ is: "block" });
    }));

  it("hold to the limits, and a player at one hears it whoever the other is", () =>
    inside("limits", (store) => {
      players(store, "ann", "bob");
      open(store);
      allow(store, "bob");
      const ann = numberOf(store, "ann");
      const fill = (kind: string, n: number, ends: number | null = null) => (store.all("DELETE FROM bond"), store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO bond SELECT ?, 100000 + i, ?, ? FROM n", n, ann, kind, ends));
      for (const [kind, n, call] of [["friend", FRIENDS.friends, "friend"], ["asked", FRIENDS.asked, "friend"], ["follow", FRIENDS.following, "follow"], ["block", FRIENDS.blocked, "block"]] as const) {
        const ends = kind === "asked" ? NOW + DAY : null;
        fill(kind, n, ends);
        for (const other of ["bob", "nobody"]) expect(as(store, "ann", other, call), `${kind} ${other}`).toEqual({ refused: "too_many_friends" });
        fill(kind, n - 1, ends);
        expect(as(store, "ann", "bob", call)).not.toHaveProperty("refused");
      }
      store.all("DELETE FROM bond");
      const bob = numberOf(store, "bob");
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO bond SELECT 100000 + i, ?, 'follow', NULL FROM n", FRIENDS.followers, bob);
      expect(as(store, "ann", "bob", "follow")).toEqual({ refused: "cannot_ask" });
    }));

  it("are not for a player whom the developer only keeps, who can still take away and block", () =>
    inside("kept", (store) => {
      players(store, "ann", "bob", "cat");
      open(store);
      allow(store, "ann", "bob");
      befriend(store, "ann", "bob");
      restrictPlayer(store, "ann", true, NOW);
      expect(as(store, "ann", "cat", "friend", { agreed: true })).toEqual({ refused: "player_restricted" });
      expect(as(store, "ann", "bob", "follow")).toEqual({ refused: "player_restricted" });
      expect(makeFriendCode(store, { id: "ann" }, LOTS, NOW)).toEqual({ refused: "player_restricted" });
      expect(takeFriendCode(store, { id: "ann" }, "ABCDEFGH", LOTS, NOW)).toEqual({ refused: "player_restricted" });
      setSwitches(store, { id: "ann" }, { takes_requests: false }, LOTS, NOW);
      expect(setSwitches(store, { id: "ann" }, { takes_requests: true }, LOTS, NOW)).toEqual({ refused: "player_restricted" });
      expect(onBoardOf(store, "bob", "friends")).toEqual([]);
      expect(un(store, "ann", "bob")).toEqual({ removed: true });
      expect(as(store, "ann", "bob", "block")).toEqual({ is: "block" });
    }));

  it("cannot be asked or followed by a guest whom the game made, who can say yes and use a code", () =>
    inside("guest", (store) => {
      const [made, player] = [guest(store), signed(store, "pl_a")];
      open(store);
      allow(store, "pl_a", made.holder);
      for (const kind of ["friend", "follow"] as const) expect(as(store, made, "pl_a", kind)).toEqual({ refused: "friend_sign_in_first" });
      expect(as(store, player, made.holder, "friend")).toEqual({ is: "asked" });
      expect(as(store, made, "pl_a", "friend")).toEqual({ is: "friend" });
      expect(relate(store, { holder: "nobody-with-this-secret" }, { handle: "AAAAAAAAAAAA" }, { as: "friend" }, LOTS, NOW)).toEqual({ refused: "bad_player_secret" });
      expect(relate(store, { id: "nobody" }, { id: "pl_a" }, { as: "friend" }, LOTS, NOW)).toEqual({ refused: "no_player" });
    }));
});

describe("a code", () => {
  it("makes two friends once, and every other try gets the same answer and writes nothing", () =>
    inside("code", (store) => {
      players(store, "ann", "bob", "cat", "dan");
      expect(mode(store, "codes")).toMatchObject({ saved: true });
      const make = (id = "ann") => (makeFriendCode(store, { id }, LOTS, Date.now()) as { code: string; expires_at: string }).code;
      const take = (id: string, code: string) => takeFriendCode(store, { id }, code, LOTS, Date.now()) as any;
      const first = make();
      expect(first).toMatch(/^[A-Z2-9]{8}$/);
      expect(JSON.stringify(store.all("SELECT * FROM player_code"))).not.toContain(first);
      const code = make();
      const before = written(store);
      for (const [id, tried] of [["bob", first], ["bob", "ABCDEFGH"], ["ann", code]] as const) expect(take(id, tried)).toEqual({ refused: "wrong_friend_code" });
      expect(written(store)).toBe(before);
      expect(take("bob", code)).toEqual({ friend: expect.objectContaining({ player: "ann", handle: handleOf(store, "ann") }) });
      expect(bonds(store)).toEqual(["ann friend bob", "bob friend ann"]);
      for (const id of ["bob", "cat"]) expect(take(id, code)).toEqual({ refused: "wrong_friend_code" });
      // Somebody who is a friend already uses no code up.
      const second = make();
      expect(take("bob", second).friend.player).toBe("ann");
      as(store, "ann", "cat", "block");
      expect(take("cat", second)).toEqual({ refused: "wrong_friend_code" });
      hidePlayer(store, "ann", "everyone", LOTS, NOW);
      expect(take("dan", second)).toEqual({ refused: "wrong_friend_code" });
      hidePlayer(store, "ann", "nobody", LOTS, NOW);
      vi.setSystemTime(NOW + FRIENDS.code_hours * HOUR + 1);
      expect(take("dan", second)).toEqual({ refused: "wrong_friend_code" });
      clean(store, Date.now());
      expect(store.all("SELECT * FROM player_code")).toEqual([]);
    }));
});

it("ends the open code of a player who blocks somebody, so that nobody comes back with it from another account", () =>
  inside("code and block", (store) => {
    players(store, "ann", "stalker", "alt");
    open(store);
    const { code } = makeFriendCode(store, { id: "ann" }, LOTS, NOW) as { code: string };
    as(store, "ann", "stalker", "block");
    expect(takeFriendCode(store, { id: "alt" }, code, LOTS, NOW)).toEqual({ refused: "wrong_friend_code" });
    expect(bonds(store)).toEqual(["ann block stalker"]);
  }));

describe("a list", () => {
  it("has pages, and a person as a board shows them, with the developer's id for a server only", () =>
    inside("pages", (store) => {
      saveSetup(store, setup.parse({ names: true }), NOW);
      players(store, "ann", ...Array.from({ length: 7 }, (_, i) => `p${i}`));
      play(store, "p0", 50, { name: "Quillon", look: { hat: "red" } });
      open(store);
      allow(store, "ann");
      for (let i = 0; i < 7; i++) as(store, `p${i}`, "ann", "follow");
      const seen: string[] = [];
      for (let from = 0; ; ) {
        const page = list(store, "ann", "followers", from, 3);
        expect(page.people.length).toBeLessThanOrEqual(3);
        seen.push(...page.people.map((one: any) => one.player));
        if (page.next === null) break;
        from = page.next;
      }
      expect(seen).toEqual(Array.from({ length: 7 }, (_, i) => `p${i}`));
      expect(list(store, "ann", "followers").people[0]).toEqual({ player: "p0", handle: handleOf(store, "p0"), name: "Quillon", tag: expect.any(Number), label: "Quillon", look: { hat: "red" } });
      const ann = proven(store, "ann");
      expect(JSON.stringify(list(store, ann, "followers"))).not.toMatch(/"player"|"p\d"/);
      // A name that is taken away is gone at once.
      play(store, "p0", 51, { name: null });
      expect(list(store, "ann", "followers").people[0]).not.toHaveProperty("name");
      expect(JSON.stringify(list(store, "ann", "followers"))).not.toContain("Quillon");
    }));

  it("shows a hidden friend to their friends, but no name to somebody who only follows, asked or blocked them, and nobody who is hidden from everyone", () =>
    inside("shy", (store) => {
      saveSetup(store, setup.parse({ names: true }), NOW);
      players(store, "ann", "bob", "cat");
      play(store, "ann", 50, { name: "Quillon", look: { hat: "red" } });
      open(store);
      allow(store, "ann");
      befriend(store, "ann", "bob");
      as(store, "cat", "ann", "follow");
      hidePlayer(store, "ann", "public", LOTS, NOW, null, true);
      expect(list(store, "bob").people[0]).toMatchObject({ name: "Quillon", look: { hat: "red" } });
      expect(list(store, "cat", "following").people[0]).toEqual({ player: "ann", handle: handleOf(store, "ann"), label: expect.not.stringContaining("Quillon"), look: null });
      as(store, "cat", "ann", "block");
      expect(JSON.stringify(list(store, "cat", "blocked"))).not.toContain("Quillon");
      hidePlayer(store, "ann", "everyone", LOTS, NOW);
      for (const [id, which] of [["bob", "friends"], ["cat", "blocked"]] as const) expect(ids(store, id, which)).toEqual([]);
      expect(un(store, "bob", "ann")).toEqual({ removed: false }); // Gone, and not said.
      expect(bonds(store)).toEqual(["cat block ann"]);
    }));
});

describe("the board of friends", () => {
  it("has places among them, the player always, and nobody who is not on public boards", () =>
    inside("board", (store) => {
      players(store, "ann", "bob", "cat", "dan", "eve", "fay");
      play(store, "eve", 900);
      open(store);
      allow(store, "dan");
      for (const id of ["bob", "cat", "fay"]) befriend(store, "ann", id);
      as(store, "ann", "dan", "follow");
      const read = (of: "friends" | "following", open_ = true) => amongFriends(store, boardFor(store, "wins")!, { periods: [""] }, "ann", onBoardOf(store, "ann", of), open_);
      play(store, "bob", 12);
      const said = read("friends", false);
      // Two with the same score share a place.
      expect(said.list.map((line: any) => [line.player, line.place])).toEqual([["fay", 1], ["bob", 2], ["cat", 2], ["ann", 4]]);
      expect(said).toMatchObject({ of: 4, place: 4 });
      expect(JSON.stringify(read("friends"))).not.toMatch(/"player"|"bob"/);
      expect(read("following", false).list.map((line: any) => line.player)).toEqual(["dan", "ann"]);
      // Whoever left the public boards is on none, also not for friends. The player themself sees their own line.
      hidePlayer(store, "fay", "public", LOTS, NOW, null, true);
      hidePlayer(store, "ann", "public", LOTS, NOW, null, true);
      restrictPlayer(store, "cat", true, NOW);
      expect(read("friends", false).list.map((line: any) => [line.player, line.place])).toEqual([["bob", 1], ["ann", 2]]);
    }));

  it("reads a line for each friend, however many entries the board has", () =>
    inside("bounded", (store) => {
      players(store, "ann", ...Array.from({ length: 400 }, (_, i) => `p${i}`));
      open(store);
      for (let i = 0; i < 20; i++) befriend(store, "ann", `p${i}`);
      const plans = [
        store.all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT p.external_id AS id FROM player me CROSS JOIN bond ON bond.player = me.number CROSS JOIN player p ON p.number = bond.other WHERE me.external_id = 'ann' AND kind = 'friend' AND p.hidden = 0"),
      ].flat();
      expect(plans.map(({ detail }) => detail).filter((detail) => detail.startsWith("SCAN"))).toEqual([]);
      expect(amongFriends(store, boardFor(store, "wins")!, { periods: [""] }, "ann", onBoardOf(store, "ann", "friends"), true).of).toBe(21);
    }));
});

describe("the share of the day", () => {
  it("of new friends never uses up that of blocking, and neither touches scores", () =>
    inside("shares", (store) => {
      const [made, player] = [guest(store), signed(store, "pl_a")];
      players(store, "bob", "cat");
      open(store);
      allow(store, "bob", "cat", "pl_a");
      const budget = room(1000);
      expect(as(store, player, "bob", "friend", { budget })).toEqual({ is: "asked" });
      expect(usage(store).open_friends).toBeGreaterThan(0);
      const scores = usage(store).open_calls;
      used(store, "open_friends", budget.strangers);
      expect(as(store, player, "cat", "friend", { budget })).toMatchObject({ refused: "friends_share_used" });
      expect(makeFriendCode(store, made, budget, NOW)).toMatchObject({ refused: "friends_share_used" });
      expect(as(store, player, "cat", "block", { budget })).toEqual({ is: "block" });
      used(store, "open_taken", budget.strangers);
      // A stranger waits, but for the few of the last share. Whoever has something to do with the player does not.
      expect(as(store, made, "cat", "block", { budget })).toMatchObject({ refused: "friends_share_used" });
      expect(as(store, made, "cat", "block", { budget, last: true })).toEqual({ is: "block" });
      expect(as(store, player, "bob", "block", { budget })).toEqual({ is: "block" });
      expect(usage(store).open_calls).toBe(scores);
    }));

  it("lets a player end what is there on a full day, and a server too", () =>
    inside("full", (store) => {
      players(store, "ann", "bob", "cat");
      open(store);
      allow(store, "ann");
      befriend(store, "ann", "bob");
      as(store, "cat", "ann", "follow");
      const none = room(0);
      expect(as(store, "bob", "cat", "friend", { agreed: true, budget: none })).toMatchObject({ refused: "over_budget" });
      expect(un(store, "ann", "bob", none)).toEqual({ removed: true });
      expect(un(store, "ann", "cat", none)).toEqual({ removed: true });
      expect(as(store, "ann", "bob", "block", { budget: none })).toEqual({ is: "block" });
      expect(setSwitches(store, { id: "ann" }, { takes_requests: false, takes_followers: false }, none, NOW)).toEqual({ takes_requests: false, takes_followers: false });
      expect(un(store, "ann", "bob", none)).toMatchObject({ refused: "over_budget" }); // To lift a block gives.
      const half = room(1000);
      used(store, "friends", half.rows / 2);
      expect(as(store, "ann", "cat", "friend", { agreed: true, budget: half })).toMatchObject({ refused: "friends_share_used" });
    }));
});

describe("what a player has", () => {
  it("is in their copy, without a word of who blocked them, and in counts for the developer", () =>
    inside("copy", (store) => {
      players(store, "ann", "bob", "cat", "dan", "eve");
      open(store);
      expect(copyOf(store, "ann")).not.toHaveProperty("friends");
      expect(placesOf(store, "ann")).not.toHaveProperty("friends");
      allow(store, "ann");
      befriend(store, "ann", "bob");
      as(store, "cat", "ann", "friend");
      as(store, "ann", "dan", "block");
      as(store, "eve", "ann", "block");
      makeFriendCode(store, { id: "ann" }, LOTS, NOW);
      const said = copyOf(store, "ann") as any;
      expect(said.friends).toEqual({
        takes_requests: true, takes_followers: true, friends: [{ handle: handleOf(store, "bob") }], asked_you: [{ handle: handleOf(store, "cat"), expires_at: new Date(NOW + 30 * DAY).toISOString() }],
        blocked: [{ handle: handleOf(store, "dan") }], code: { expires_at: new Date(NOW + DAY).toISOString() },
      });
      expect(JSON.stringify(said)).not.toContain(handleOf(store, "eve"));
      expect(placesOf(store, "ann")).toMatchObject({ friends: { friends: 1, following: 0, followers: 0, blocked: 1 } });
      expect(placesOf(store, "ann", NOW)).not.toHaveProperty("friends"); // What a server and an agent get.
    }));

  it("goes with them on both sides", () =>
    inside("deleted", (store) => {
      players(store, "ann", "bob", "cat", "dan");
      open(store);
      allow(store, "ann", "bob");
      befriend(store, "ann", "bob");
      as(store, "cat", "ann", "follow");
      as(store, "dan", "ann", "block");
      as(store, "bob", "cat", "block");
      makeFriendCode(store, { id: "ann" }, LOTS, NOW);
      erase(store, "ann", NOW, LOTS, NOW);
      expect(bonds(store)).toEqual(["bob block cat"]);
      expect(store.all<{ n: number }>("SELECT count(*) AS n FROM bond")).toEqual([{ n: 1 }]);
      expect(store.all("SELECT * FROM player_code")).toEqual([]);
    }));

  it("counts as something, so that a guest with only a friend loses nobody without a word", () =>
    inside("holds", (store) => {
      const [made, other] = [guest(store), guest(store)];
      open(store);
      expect(hasAnything(store, numberOf(store, made.holder))).toBe(false);
      const { code } = makeFriendCode(store, made, LOTS, NOW) as { code: string };
      expect(takeFriendCode(store, other, code, LOTS, NOW)).toHaveProperty("friend");
      expect(hasAnything(store, numberOf(store, made.holder))).toBe(true);
    }));
});

describe("two that become one", () => {
  it("have all friends of both, without a row between them, and the strictest of two stays", () =>
    inside("merge", (store) => {
      players(store, "g", "to", "both", "enemy", "hates", "asker", "fan");
      open(store);
      allow(store, "g", "to", "both");
      befriend(store, "g", "to");
      befriend(store, "g", "both");
      as(store, "to", "both", "follow");
      befriend(store, "to", "enemy");
      as(store, "g", "enemy", "block");
      befriend(store, "to", "hates");
      as(store, "hates", "g", "block");
      as(store, "asker", "g", "friend");
      as(store, "fan", "g", "follow");
      store.all("UPDATE player SET guest = 1 WHERE external_id = 'g'");
      expect(mergePlayers(store, "to", { guest: "g", add: false } as never, "k", LOTS, NOW)).not.toHaveProperty("refused");
      expect(bonds(store)).toEqual(["asker asked to", "both friend to", "fan follow to", "hates block to", "to block enemy", "to friend both"]);
      expect(store.all("SELECT 1 FROM bond WHERE player NOT IN (SELECT number FROM player) OR other NOT IN (SELECT number FROM player)")).toEqual([]);
      // The old handle is nobody.
      expect(relate(store, { id: "fan" }, { id: "g" }, { as: "follow" }, LOTS, NOW)).toEqual({ refused: "cannot_ask" });
    }));

  it("go into an account that is new, with the switches of the guest", () =>
    inside("sign in", (store) => {
      const made = guest(store);
      players(store, "bob");
      open(store);
      allow(store, made.holder);
      befriend(store, "bob", made.holder);
      as(store, "bob", made.holder, "friend");
      const player = signed(store, "pl_new", made);
      expect(bonds(store)).toEqual(["bob friend pl_new", "pl_new friend bob"]);
      expect(list(store, player)).toMatchObject({ takes_requests: true, takes_followers: true });
    }));

  it("end the open code of the account when a block comes along, and leave it without one", () =>
    inside("code of the account", (store) => {
      const [calm, wary] = [guest(store), guest(store)];
      signed(store, "pl_a");
      players(store, "pl_a", "enemy", "alt", calm.holder, wary.holder);
      open(store);
      as(store, wary, "enemy", "block");
      const { code } = makeFriendCode(store, { id: "pl_a" }, LOTS, NOW) as { code: string };
      const open_ = () => store.all("SELECT 1 FROM player_code").length;
      signed(store, "pl_a", calm);
      expect(open_()).toBe(1);
      signed(store, "pl_a", wary);
      expect(open_()).toBe(0);
      expect(takeFriendCode(store, { id: "alt" }, code, LOTS, NOW)).toEqual({ refused: "wrong_friend_code" });
    }));

  it("keep every block, also when the guest stays a player of their own", () =>
    inside("left", (store) => {
      const made = guest(store);
      const player = signed(store, "pl_a");
      players(store, "pl_a", "enemy", "hates");
      open(store);
      as(store, made, "enemy", "block");
      as(store, "hates", made.holder, "block");
      play(store, made.holder, 7);
      signed(store, "pl_a", made);
      const all = bonds(store);
      expect(all).toContain("pl_a block enemy");
      expect(all).toContain("hates block pl_a");
      expect(idOf(player)).toBe("pl_a");
      expect(scores(store)).toEqual([["pl_a", 10], [made.holder, 7]]); // Both have a score, so the guest stays.
    }));

  it("bring a guest who blocked somebody into a new account with all they have, also when that account has blocks of its own", async () => {
    for (const blocks of [false, true])
      await inside(`blocker ${blocks}`, (store) => {
        const made = guest(store);
        players(store, "bob", "enemy", "other");
        open(store);
        play(store, made.holder, 77);
        befriend(store, made.holder, "bob");
        as(store, made, "enemy", "block");
        if (blocks) as(store, signed(store, "pl_a"), "other", "block");
        signed(store, "pl_a", made);
        expect(scores(store)).toContainEqual(["pl_a", 77]);
        expect(bonds(store)).toEqual(["bob friend pl_a", "pl_a block enemy", ...(blocks ? ["pl_a block other"] : []), "pl_a friend bob"]);
      });
  });

  it("keep an account that has a friend apart from the guest, whose friends stay with the guest", () =>
    inside("apart", (store) => {
      const made = guest(store);
      players(store, "ann", "bob");
      open(store);
      signed(store, "pl_a");
      befriend(store, "pl_a", "ann");
      befriend(store, made.holder, "bob");
      signed(store, "pl_a", made);
      expect(ids(store, "pl_a")).toEqual(["ann"]);
      expect(ids(store, made.holder)).toEqual(["bob"]);
    }));
});

describe("a copy of the app", () => {
  it("has a line for each player with friends, and one that is loaded brings both back", async () => {
    let out: string[] = [];
    await inside("export", (store) => {
      players(store, "ann", "bob", "cat");
      open(store);
      allow(store, "ann");
      befriend(store, "ann", "bob");
      as(store, "cat", "ann", "follow");
      as(store, "bob", "cat", "block");
      out = lines(store);
      expect(out.filter((line) => line.startsWith('{"friends'))).toHaveLength(4); // The setting, and three players.
      expect(out.filter((line) => line.includes('"has_block":true')).map((line) => JSON.parse(line).player)).toEqual(["bob", "cat"]);
      expect(out.findIndex((line) => line.startsWith('{"friends_of"'))).toBeGreaterThan(out.findLastIndex((line) => line.startsWith('{"player"')));
      mode(store, null);
      expect(lines(store).filter((line) => !line.startsWith('{"usage"')).join()).not.toMatch(/friends|has_block/);
    });
    await inside("loaded", (store) => {
      restorePart(store, out, Date.now());
      restorePart(store, out, Date.now());
      expect(bonds(store)).toEqual(["ann friend bob", "bob block cat", "bob friend ann", "cat follow ann"]);
      expect(list(store, "ann")).toMatchObject({ mode: "open", takes_requests: true, takes_followers: true });
    });
  });
});

/* ---- A restore, against the whole path. ---- */

async function newApp(name: string): Promise<App> {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES (?, ?, 0)").bind(name, name),
    env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?, ?, ?, 'eu', 0)").bind(name, name, name),
  ]);
  return { id: name, workspace: name, name, jurisdiction: "eu", status: "live", room: LOTS, created: 0, test_of: null };
}
const within = <T>(app: App, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));

describe("a restore", () => {
  /** Friends as they were when the copy was made, and all that changed since. */
  async function changed(name: string) {
    const app = await newApp(name);
    await within(app, (store) => {
      players(store, "ann", "bob", "cat", "dan", "eve");
      open(store);
      allow(store, "ann", "bob", "cat");
      for (const id of ["bob", "cat", "eve"]) befriend(store, "ann", id);
      as(store, "dan", "ann", "follow");
      as(store, "dan", "bob", "friend");
    });
    await backUp(env, Date.now());
    await within(app, (store) => {
      as(store, "ann", "bob", "block");
      un(store, "ann", "cat");
      un(store, "ann", "dan");
      setSwitches(store, { id: "cat" }, { takes_requests: false }, LOTS, Date.now());
      players(store, "late");
      as(store, "late", "eve", "block");
    });
    return app;
  }
  const after = ["ann block bob", "ann friend eve", "eve friend ann", "late block eve"];

  it("never undoes a block, a removed friend or follower, or a switch, and brings no request back", async () => {
    const app = await changed("friends-restore");
    await restoreApp(env, app, dateOf(Date.now()));
    await within(app, (store) => {
      expect(bonds(store)).toEqual(after);
      expect(list(store, "cat")).toMatchObject({ mode: "open", takes_requests: false, takes_followers: true });
    });
  });

  it("does the same on a second try, after a first that stopped half way", async () => {
    const keep = AppObject.prototype.restorePart;
    let stopped = 0;
    for (let at = 1; ; at++) {
      const app = await changed(`friends-stop-${at}`);
      let calls = 0;
      vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(function (this: AppObject, ...args) {
        if (++calls === at) throw new Error("stopped");
        return keep.apply(this, args);
      });
      const failed = await restoreApp(env, app, dateOf(Date.now())).then(() => false, () => true);
      vi.restoreAllMocks();
      if (failed) await restoreApp(env, app, dateOf(Date.now()));
      await within(app, (store) => expect([at, bonds(store)]).toEqual([at, after]));
      if (!failed) break;
      stopped++;
    }
    expect(stopped).toBeGreaterThan(3); // At each piece that it loads.
  });

  it("keeps friends off that were turned off after the copy, and the mode of now", async () => {
    for (const [to, left] of [[null, []], ["codes", ["ann block bob", "ann friend eve", "eve friend ann", "late block eve"]]] as const) {
      const app = await changed(`friends-${to}`);
      await within(app, (store) => expect(mode(store, to)).toMatchObject({ saved: true }));
      await restoreApp(env, app, dateOf(Date.now()));
      await within(app, (store) => {
        expect(readSetup(store).friends ?? null).toBe(to);
        expect(bonds(store)).toEqual(left);
      });
    }
  });
});

describe("a restore of an app that lost everything", () => {
  async function lost(name: string) {
    const app = await newApp(name);
    await within(app, (store) => {
      players(store, "ann", "bob", "cat", "dan");
      open(store);
      allow(store, "ann");
      befriend(store, "ann", "bob");
      as(store, "ann", "cat", "block");
      as(store, "dan", "ann", "friend");
    });
    await backUp(env, Date.now());
    await appObject(env, app).wipe(false);
    return app;
  }

  it("brings friends, blocks and the setting from the copy, without requests, also on a second try", async () => {
    for (const stops of [0, 2, 3]) {
      const app = await lost(`friends-lost-${stops}`);
      if (stops) {
        const keep = AppObject.prototype.restorePart;
        let calls = 0;
        vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(function (this: AppObject, ...args) {
          if (++calls === stops) throw new Error("stopped");
          return keep.apply(this, args);
        });
        await expect(restoreApp(env, app, dateOf(Date.now()))).rejects.toThrow();
        vi.restoreAllMocks();
      }
      await restoreApp(env, app, dateOf(Date.now()));
      await within(app, (store) => {
        expect(bonds(store)).toEqual(["ann block cat", "ann friend bob", "bob friend ann"]);
        expect(list(store, "ann")).toMatchObject({ mode: "open", takes_requests: true, takes_followers: true });
      });
    }
  });

  it("brings none into an app that is made for children by now", async () => {
    const app = await lost("friends-lost-kids");
    await env.DB.prepare("INSERT INTO profile (app, words, screenshots, created, changed) VALUES (?, '{\"type\":\"game\",\"name\":\"Nest\",\"for_children\":true}', '[]', 0, 0)").bind(app.id).run();
    await restoreApp(env, app, dateOf(Date.now()));
    await within(app, (store) => {
      expect(readSetup(store)).not.toHaveProperty("friends");
      expect(bonds(store)).toEqual([]);
    });
  });
});

it("keeps followers that are on their way out from every copy, so that no restore brings them back", async () => {
  const app = await newApp("friends-leaving");
  await within(app, (store) => {
    players(store, "ann", "bob", "cat");
    open(store);
    allow(store, "ann");
    befriend(store, "ann", "cat");
    as(store, "bob", "ann", "follow");
  });
  await backUp(env, Date.now());
  await within(app, (store) => {
    // As right after a change to codes in a large app: this row waits for its turn.
    store.all("UPDATE meta SET friends = 1, friends_left = 1, friends_round = friends_round + 1");
    expect(bonds(store)).toContain("bob follow ann");
    expect(lines(store).join()).not.toContain('"follow"');
  });
  await restoreApp(env, app, dateOf(Date.now()));
  await within(app, (store) => {
    expect(mode(store, "open")).toMatchObject({ saved: true });
    expect(bonds(store)).toEqual(["ann friend cat", "cat friend ann"]);
  });
});

/* ---- Over the API. ---- */

describe("the calls", () => {
  const actor: Actor = { user: "owner of friends", workspace: "friends", role: "owner" };
  let made: Awaited<ReturnType<typeof liveApp>>;
  let read: string;
  beforeAll(async () => {
    await madeStudio("friends");
    made = await liveApp(actor, { origins: ["https://game.example"] });
    read = await secretFor(actor, made.app, "read");
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    expect((await server("POST", "/setup", { friends: "open", boards: [{ ...ARCADE }, { ...WINS }] })).body.saved).toBe(true);
  });
  let address = 0;
  const call = async (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", "CF-Connecting-IP": `203.0.113.${++address % 250}`, "Idempotency-Key": randomBytes(9).toString("hex"), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as any };
  };
  const server = (method: string, path: string, body?: unknown, key = made.secret) => call(path, method, body, { Authorization: `Bearer ${key}` });
  const game = (secret: string | null, method: string, path: string, body?: unknown) => call(`/public/${made.key}${path}`, method, body, secret ? { Authorization: `Bearer ${secret}` } : {});
  const event = (player: string, score = 5) => server("POST", "/events", { player, occurred_at: new Date(Date.now()).toISOString(), scores: [{ board: "wins", score }] });
  const start = async () => {
    const said = await game(null, "POST", "/players", {});
    expect(said.status, JSON.stringify(said.body)).toBeLessThan(300);
    const { secret, player } = said.body as { secret: string; player?: string };
    const handle = await runInDurableObject(appObject(env, made.app), ({ store }) => store.all<{ handle: string }>("SELECT handle FROM player ORDER BY number DESC LIMIT 1")[0]!.handle);
    return { secret, player, handle };
  };

  it("go the whole way for a game with a server", async () => {
    for (const [id, score] of [["ann", 5], ["bob", 9]] as const) await event(id, score);
    const { code, expires_at } = (await server("POST", "/players/ann/friend-code", {})).body;
    expect([code.length, expires_at]).toEqual([8, expect.any(String)]);
    expect((await server("POST", "/players/bob/friends", { code: `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}` })).body.friend).toMatchObject({ player: "ann" });
    expect((await server("GET", "/players/ann/friends")).body).toMatchObject({ mode: "open", list: "friends", people: [{ player: "bob" }], next: null });
    const board = await server("GET", "/boards/wins/friends?player=ann");
    expect(board.body).toMatchObject({ board: "wins", of: 2, place: 2, list: [{ player: "bob", place: 1 }, { player: "ann", place: 2, me: true }] });
    expect((await server("PUT", "/players/ann/friends/bob", { as: "block" })).body).toEqual({ is: "block" });
    expect(await server("PUT", "/players/bob/friends/ann", { as: "friend", agreed: true })).toMatchObject({ status: 409, body: { error: "cannot_ask" } });
    expect((await server("DELETE", "/players/ann/friends/bob")).body).toEqual({ removed: true });
    expect((await server("PUT", "/players/ann/friends", { takes_requests: true })).body).toEqual({ takes_requests: true, takes_followers: false });
    for (const [method, path, body] of [["PUT", "/players/ann/friends", {}], ["PUT", "/players/ann/friends/bob", { as: "friend", more: 1 }], ["PUT", "/players/ann/friends/bob", { as: "follow", agreed: true }], ["GET", "/players/ann/friends?list=all"], ["GET", "/players/ann/friends?from=x"], ["GET", "/boards/wins/friends"]] as const) expect((await server(method, path, body)).status, path).toBe(400);
    expect(await server("GET", "/players/nobody/friends")).toMatchObject({ status: 404, body: { error: "no_player" } });
    // Who is friends with whom is not for a key that only reads.
    for (const path of ["/players/ann/friends", "/boards/wins/friends?player=ann"]) expect(await server("GET", path, undefined, read)).toMatchObject({ status: 403, body: { error: "key_only_reads" } });
    // Nor from the copy, whose handles are the same list.
    await server("PUT", "/players/ann/friends/bob", { as: "friend", agreed: true });
    expect((await server("GET", "/players/ann")).body.friends).toMatchObject({ friends: [{ handle: expect.any(String) }] });
    const copy = await server("GET", "/players/ann", undefined, read);
    expect([copy.status, "friends" in copy.body, copy.body.player]).toEqual([200, false, "ann"]);
  });

  it("go the whole way for a game without one, and no answer has an id of the developer", async () => {
    await event("the-developers-id", 40);
    const [one, two] = [await start(), await start()];
    const { code } = (await game(one.secret, "POST", "/friend-code", {})).body;
    const said = await game(two.secret, "POST", "/friends", { code });
    expect(said.body.friend.handle).toBe(one.handle);
    expect(said.headers.get("Cache-Control")).toContain("no-store");
    expect((await game(two.secret, "POST", "/friends", { code })).body.friend?.handle ?? "wrong").toBe("wrong");
    expect((await game(one.secret, "GET", "/friends")).body.people).toEqual([expect.objectContaining({ handle: two.handle })]);
    const { handle } = (await server("GET", "/boards/wins/top")).body.list.find((line: any) => line.player === "the-developers-id") ?? {};
    if (handle) expect(await game(one.secret, "PUT", `/friends/${handle}`, { as: "friend" })).toMatchObject({ status: 409 });
    const all = [await game(one.secret, "GET", "/friends"), said, await game(one.secret, "DELETE", `/friends/${two.handle}`)];
    expect(JSON.stringify(all.map(({ body }) => body))).not.toMatch(/"player"|the-developers-id/);
    expect((await game(two.secret, "GET", "/friends")).body.people).toEqual([]);
  });

  it("never open a list to a player token or without a secret, and the board of friends to nothing else", async () => {
    await event("tess", 20);
    const { token } = (await server("POST", "/player-tokens", { player: "tess" })).body;
    for (const secret of [token, null, "sr_nothing"]) {
      expect((await game(secret, "GET", "/friends")).status, String(secret)).toBe(401);
      expect((await game(secret, "PUT", "/friends/AAAAAAAAAAAA", { as: "block" })).status).toBe(401);
    }
    const board = await game(token, "GET", "/boards/wins/friends");
    expect(board).toMatchObject({ status: 200, body: { of: 1, place: 1, list: [{ me: true }] } });
    expect(board.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.stringify(board.body)).not.toContain("tess");
    expect((await game(null, "GET", "/boards/wins/friends")).status).toBe(401);
    await server("POST", "/boards", { boards: [{ ...ARCADE, key: "closed", public: false, unchecked: false }] });
    expect((await game(token, "GET", "/boards/closed/friends")).status).toBe(404);
    expect((await server("GET", "/boards/closed/friends?player=tess")).status).toBe(200);
  });

  it("belong to one app", async () => {
    const other = await liveApp(actor, { name: "Other" });
    expect((await server("GET", "/players/ann/friends", undefined, other.secret)).status).toBe(404);
    expect((await server("PUT", "/players/ann/friends/bob", { as: "block" }, other.secret)).status).toBe(404);
    const one = await start();
    expect((await call(`/public/${other.key}/friends`, "GET", undefined, { Authorization: `Bearer ${one.secret}` })).status).toBe(401);
  });

  it("answer a browser that asks first, with the methods that they use", async () => {
    const res = await worker(`${SITE}/v1/public/${made.key}/friends/AAAAAAAAAAAA`, { method: "OPTIONS", headers: { Origin: "https://game.example", "Access-Control-Request-Method": "DELETE" } });
    for (const method of ["GET", "POST", "PUT", "DELETE"]) expect(res.headers.get("Access-Control-Allow-Methods")).toContain(method);
  });

  it("let a player see, remove and block where the app is closed and where its limit is full, and give nothing there", async () => {
    const [one, two, three] = [await start(), await start(), await start()];
    for (const other of [two, three]) await game(other.secret, "POST", "/friends", { code: (await game(one.secret, "POST", "/friend-code", {})).body.code });
    await limitRows(made.app.id, 0);
    expect((await game(one.secret, "PUT", "/friends", { takes_requests: true })).body.error).toMatch(/over_budget|share_used/);
    expect((await game(one.secret, "PUT", `/friends/${two.handle}`, { as: "block" })).body).toEqual({ is: "block" });
    await env.DB.prepare("UPDATE app SET limits_json = NULL WHERE id = ?").bind(made.app.id).run();
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(made.app.id).run();
    try {
      expect((await game(one.secret, "GET", "/friends")).body.people).toHaveLength(1);
      expect((await game(one.secret, "PUT", "/friends", { takes_requests: false })).status).toBe(200);
      for (const [method, path, body] of [["PUT", "/friends", { takes_requests: true }], ["PUT", `/friends/${two.handle}`, { as: "friend" }], ["POST", "/friend-code", {}]] as const) expect((await game(one.secret, method, path, body)).status, path).toBeGreaterThanOrEqual(400);
      expect((await game(one.secret, "DELETE", `/friends/${three.handle}`)).body).toEqual({ removed: true });
    } finally {
      await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(made.app.id).run();
      await limitRows(made.app.id, 1e6);
    }
  });

  it("count each try of a code for the address", async () => {
    const one = await start();
    countingLimit("LIMIT_OPEN", 2);
    const tries = [];
    for (let i = 0; i < 3; i++) tries.push((await call(`/public/${made.key}/friends`, "POST", { code: "ABCDEFGH" }, { Authorization: `Bearer ${one.secret}`, "CF-Connecting-IP": "203.0.113.251" })).body.error);
    expect(tries).toEqual(["wrong_friend_code", "wrong_friend_code", "slow_down"]);
  });

  it("never let games use up the count of the developer's server for codes", async () => {
    await event("ann");
    const limit = countingLimit("LIMIT_PUBLIC", 2);
    for (let i = 0; i < 4; i++) expect((await game(null, "POST", "/friends", { code: "ABCDEFGH" })).status).toBe(401);
    expect(limit).not.toHaveBeenCalled(); // Without a secret it does not even count for the other players.
    const said = [];
    for (let i = 0; i < 3; i++) said.push((await server("POST", "/players/ann/friends", { code: "ABCDEFGH" })).body.error);
    expect(said).toEqual(["wrong_friend_code", "wrong_friend_code", "slow_down"]);
  });

  it("make one friendship of two calls at once, and take a code once", async () => {
    const [one, two, three] = [await start(), await start(), await start()];
    const { code } = (await game(one.secret, "POST", "/friend-code", {})).body;
    const said = await Promise.all([two, three].map(({ secret }) => game(secret, "POST", "/friends", { code })));
    expect(said.map(({ status }) => status).sort()).toEqual([200, 404]);
    for (const id of ["x1", "x2"]) await event(id);
    for (const id of ["x1", "x2"]) await server("PUT", `/players/${id}/friends`, { takes_requests: true });
    const crossed = await Promise.all([server("PUT", "/players/x1/friends/x2", { as: "friend" }), server("PUT", "/players/x2/friends/x1", { as: "friend" })]);
    expect(crossed.map(({ body }) => body.is).sort()).toEqual(["asked", "friend"]);
    expect((await server("GET", "/players/x1/friends")).body.people).toHaveLength(1);
  });

  it("are not for a member to turn on, and never on in an app for children", async () => {
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = 'friends'").run();
    try {
      // A key of the server has the right of the studio, and an agent has that of its person: test/consent.test.ts.
      expect((await server("POST", "/setup", { friends: "open" })).status).toBe(200);
    } finally {
      await env.DB.prepare("UPDATE member SET role = 'owner' WHERE workspace = 'friends'").run();
    }
    expect((await server("PUT", "/profile", { type: "game", name: "Nest", for_children: true })).body).toMatchObject({ error: "not_for_children", features: expect.arrayContaining(["friends"]) });
    const small = await liveApp(actor, { name: "Small" });
    expect((await server("PUT", "/profile", { type: "game", name: "Small", for_children: true }, small.secret)).status).toBe(200);
    expect((await server("POST", "/setup", { friends: "codes" }, small.secret)).body).toMatchObject({ error: "not_for_children", features: ["friends"] });
  });

  it("come along to a test app as a setting, with its own clock, and go with a reset", async () => {
    const test = (await createTestApp(env, actor, made.app)) as App;
    const app = await appNow(test.id);
    await runInDurableObject(appObject(env, app), ({ store }) => {
      expect(readSetup(store)).toMatchObject({ friends: "open" });
      players(store, "ann", "bob");
      allow(store, "bob");
      as(store, "ann", "bob", "friend");
    });
    await appObject(env, app).forward(31 * 1440, LOTS);
    expect(await appObject(env, app).friends({ id: "bob" }, "asked_you", 0)).toMatchObject({ people: [], takes_requests: true });
    expect(await appObject(env, app).relate({ id: "ann" }, { id: "bob" }, { as: "friend" }, LOTS)).toEqual({ is: "asked" });
    await appObject(env, app).resetClock(LOTS);
    await runInDurableObject(appObject(env, app), ({ store }) => {
      expect(store.all("SELECT * FROM bond")).toEqual([]);
      expect(readSetup(store)).toMatchObject({ friends: "open" });
    });
  });
});

describe("an agent", () => {
  it("sets it, is told what players need, and gets no person of a list", async () => {
    const ann = new Person("friends@scoreroost.test");
    const agent = new Agent();
    vi.useRealTimers();
    await agent.ask(ann);
    const { app } = (await agent.use("create_app", { name: "Nest" })).body;
    const said = (await agent.use("save_setup", { app, friends: "open" })).body;
    expect(said).toMatchObject({ saved: true, friends: { result: expect.any(String) } });
    expect(JSON.stringify(said.needs)).toContain("friends");
    expect((await agent.use("get_setup", { app })).body).toMatchObject({ friends: "open" });
    await runInDurableObject(appObject(env, { id: app, jurisdiction: "eu" }), ({ store }) => {
      players(store, "a", "b");
      befriend(store, "a", "b");
    });
    for (const tool of ["get_status", "get_setup", "get_stats", "list_events"]) expect((await agent.use(tool, { app })).text, tool).not.toMatch(/"friends":(\{|\d)|"people"/);
    // The role of a member is not enough.
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(workspace).run();
    for (const friends of [null, "codes"]) expect((await agent.use("save_setup", { app, friends })).body.error).toBe("not_allowed");
  });
});

describe("what it costs", () => {
  /** The rows that one event writes, with friends off and on. */
  it("is nothing for an event", async () => {
    const cost = (name: string, on: boolean) =>
      inside(`cost ${name}`, (store) => {
        players(store, "ann", "bob");
        if (on) (open(store), befriend(store, "ann", "bob"));
        const before = written(store);
        const read = usage(store).rows_read;
        play(store, "ann", 99);
        return [written(store) - before, usage(store).rows_read! - read!];
      });
    expect(await cost("on", true)).toEqual(await cost("off", false));
  });

  it("goes by keys and never through the whole table", () =>
    inside("plans", (store) => {
      const plan = (query: string) => store.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`).map(({ detail }) => detail).filter((detail) => /^SCAN (?!CONSTANT|meta)/.test(detail));
      const spy = vi.spyOn(store, "all");
      players(store, "ann", "bob");
      open(store);
      allow(store, "ann", "bob");
      as(store, "ann", "bob", "friend");
      as(store, "bob", "ann", "friend");
      for (const which of ["friends", "asked_you", "you_asked", "following", "followers", "blocked"] as const) list(store, "ann", which);
      un(store, "ann", "bob");
      as(store, "ann", "bob", "block");
      dropBonds(store, 1);
      const asked = [...new Set(spy.mock.calls.map(([query]) => query).filter((query) => /\bbond\b/.test(query) && !/friends_left|LIMIT \?\) RETURNING/.test(query)))];
      spy.mockRestore();
      expect(asked.length).toBeGreaterThan(8);
      // Each `?` becomes a number, so that SQLite can plan it.
      for (const query of asked) expect(plan(query.replace(/\?\d*/g, "1")), query).toEqual([]);
    }));
});
