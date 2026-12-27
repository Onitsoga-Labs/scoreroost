import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { blocksOf } from "../worker/app-object/friends";
import { type By, NEW_SHARES, type NewPart, gameCall, guestRun, guestScores, hasShare, mayGame, partCall, scoreLine, startGuest, takesGuests } from "../worker/app-object/made";
import { partOf, savePart } from "../worker/app-object/parts";
import { countEvent, countLook, playerCall } from "../worker/app-object/score";
import { saveRule } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { runDue, setTimer } from "../worker/app-object/timer";
import { setup } from "../worker/schemas";
import { room } from "./room";

/* The parts of a day that the new parts have, and that an app without them pays what it paid before. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, { id: `shares ${name}`, jurisdiction: "eu" }), (object) => run(object.store, object));

it("counts an event of an app without new parts with the rows of version 0.1.1, written and read", () =>
  inside("rows", async (store, object) => {
    await object.saveSetup(
      setup.parse({
        boards: [{ key: "b", title: "B", mode: "best" }],
        currencies: [{ key: "xp", title: "XP", levels: { steps: [10] } }, { key: "coins", title: "Coins" }],
        streaks: [{ key: "daily", title: "Daily", on: "play", every: "day" }],
        goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 2 }], gives: [{ currency: "coins", amount: 5 }] }],
        rules: [{ key: "r", title: "R", on: "tap", do: [{ points: "xp", amount: 3 }] }],
      }) as never,
      LOTS,
    );
    let key = 0;
    const cost = (more: object) => {
      const before = [store.today(NOW).rows_written, store.rowsRead] as const;
      expect(countEvent(store, { player: "ann", key: `${key++}`, at: NOW, scores: [], ...more } as never, LOTS, NOW)).toMatchObject({ duplicate: false });
      const read = store.rowsRead;
      return [store.today(NOW).rows_written - before[0], read - before[1]];
    };
    const costs = {
      first: cost({ scores: [{ board: "b", score: 1 }] }),
      best: cost({ scores: [{ board: "b", score: 2 }] }),
      kept: cost({ scores: [{ board: "b", score: 2 }] }),
      streak: cost({ actions: [{ name: "play", amount: 1 }] }),
      rule: cost({ actions: [{ name: "tap", amount: 1 }] }),
      goal: cost({ actions: [{ name: "tap", amount: 1 }] }),
      again: cost({ actions: [{ name: "tap", amount: 1 }] }),
    };
    expect(costs).toEqual({ first: [10, 8], best: [7, 11], kept: [3, 9], streak: [4, 13], rule: [7, 8], goal: [11, 16], again: [6, 11] });
    // A player segment is a row of the same table, and none of the new parts.
    expect(await object.saveSetup(setup.parse({ segments: [{ key: "many", title: "Many", when: { all: [["balance.coins", ">", 5]] } }] }) as never, LOTS)).toMatchObject({ saved: true });
    expect(store.extras).toBe(false);
    store.rules = undefined;
    expect(partOf(store, "messages")).toBeNull();
    object.closeOnline("a key");
    expect(store.rules).toBeUndefined();
  }));

const LATE = Date.parse("2026-12-23T23:30:00Z"); // Everything that opens by the hour is open.
const PARTS = Object.keys(NEW_SHARES) as NewPart[];
const spend = (store: Store, rows: number) => {
  for (let i = 0; i < rows; i++) store.all("UPDATE meta SET wakes = wakes + 1");
  return "done";
};
/** An app where games send scores, and a guest of it. */
const openApp = async (store: Store, object: AppObject) => {
  expect(await object.saveSetup(setup.parse({ boards: [{ key: "b", title: "B", mode: "best", most: 1000, run_code: true, least_seconds: 5, unchecked: true }] }) as never, LOTS)).toMatchObject({ saved: true });
  return (startGuest(store, LOTS, LATE) as { player: string }).player;
};
const serverScore = (store: Store, key: string, budget = LOTS, now = LATE) => countEvent(store, { player: "ann", key, at: now, scores: [{ board: "b", score: 5 }] } as never, budget, now);

it("still counts a score of a game and of a server when every share is used up", () =>
  inside("full", async (store, object) => {
    const guest = await openApp(store, object);
    const small = room(200);
    for (const by of ["guest", "player", "server"] as const)
      for (const part of PARTS) {
        let said: unknown;
        for (let i = 0; (said = partCall(store, small, part, by, LATE, () => spend(store, 20))) === "done"; i++) expect(i).toBeLessThan(300);
        expect(said, `${part} ${by}`).toEqual({ refused: "share_used", part });
      }
    // Every call that got in stayed below the line, and the last one can go over it by what it writes itself.
    expect(store.today(LATE).rows_written).toBeLessThan(scoreLine(store, small, LATE, "server") + 60);
    // The older calls of a game stop there too, and only the scores go on.
    for (const [kind, refused] of [["open_saves", "saves_share_used"], ["open_social", "games_share_used"], ["open_friends", "friends_share_used"], ["open_taken", "friends_share_used"]] as const)
      expect(gameCall(store, small, LATE, () => spend(store, 1), kind), kind).toEqual({ refused });
    for (let i = 0; i < 20; i++) {
      const { run } = guestRun(store, guest, "b", small, LATE) as { run: string };
      expect(guestScores(store, guest, { key: `g${i}`, scores: [{ board: "b", score: i + 1, run }] }, small, LATE + 10_000)).toMatchObject({ duplicate: false, scores: [{ result: "counted" }] });
    }
    for (let i = 0; i < 20; i++) expect(serverScore(store, `s${i}`, small)).toMatchObject({ duplicate: false });
  }));

it("gives each part its own count, and opens that of games by the hour", () =>
  inside("counts", (store) => {
    const small = room(100); // 3,000 rows, of which strangers may write 2,333.
    const left = (part: NewPart, by: By, now: number) => {
      let calls = 0;
      while (partCall(store, small, part, by, now, () => spend(store, 9)) === "done") calls++; // And one for the line of the day.
      return calls * 10;
    };
    const day = Date.parse("2026-12-24T00:00:00Z");
    const early = left("items", "guest", day);
    expect(early).toBeLessThanOrEqual(60);
    expect(early + left("items", "guest", day + 23.5 * 3_600_000)).toBe(240); // 10% of strangers, up to the call that goes over.
    expect(left("crashes", "player", day)).toBe(0); // Only for a game.
    expect(left("messages", "server", day)).toBe(750);
    expect(store.today(day)).toMatchObject({ open_items: 240, messages: 750, items: 0 });
  }));

it("books the rows of `under` once, also inside another and in a change that fails", () =>
  inside("under", (store) => {
    store.change(NOW, () => {
      spend(store, 5);
      store.under("messages", () => (spend(store, 7), store.under("items", () => spend(store, 3)), spend(store, 1)));
      expect(store.today(NOW)).toMatchObject({ messages: 8, items: 3 }); // At once, so that the next piece asks a true count.
    }, "rooms");
    expect(store.today(NOW)).toMatchObject({ messages: 8, items: 3, rooms: 6 }); // One for the line of the day.
    expect(() => store.change(NOW, () => (store.under("messages", () => spend(store, 4)), void (() => { throw new Error("made up"); })()), "rooms")).toThrow("made up");
    // Nothing of it stays, and its rows are of the call.
    expect(store.today(NOW)).toMatchObject({ messages: 8, items: 3 });
    expect(store.today(NOW).rooms).toBeGreaterThanOrEqual(10);
  }));

it("books rows ahead once, gives them back, and books nothing in a change that fails", () =>
  inside("book", (store) => {
    const now = () => { const { rows_written, rooms } = store.today(NOW); return { rows_written, rooms }; };
    const lots = room(1e6);
    // Far more than one change may write itself.
    expect(partCall(store, lots, "rooms", "server", NOW, () => store.capped(10, () => (spend(store, 2), store.book("rooms", 6000), now())))).toEqual({ rows_written: 6002, rooms: 6000 });
    expect(now()).toEqual({ rows_written: 6003, rooms: 6003 }); // And one for the line of the day.
    expect(store.all("SELECT rows_written, rooms FROM usage_day")).toEqual([{ rows_written: 6003, rooms: 6003 }]);
    const fails = (rows: number) => expect(() => store.change(NOW, () => (store.book("rooms", rows), void (() => { throw new Error("made up"); })()))).toThrow("made up");
    fails(1000);
    fails(-1000);
    expect(now().rooms).toBe(6003);
    expect(now().rows_written).toBeLessThan(6010);
    const { rows_written } = now();
    store.change(NOW, () => store.book("rooms", -5900));
    expect(now()).toEqual({ rows_written: rows_written - 5900 + 1, rooms: 103 });
  }));

it("lets the developer's server go on when nothing is left for games", () =>
  inside("strangers", (store) => {
    const budget = { ...LOTS, strangers: 0, rows: 90_000 };
    expect(partCall(store, budget, "messages", "server", NOW, () => "done")).toBe("done");
    expect(partCall(store, budget, "items", "player", NOW, () => "done")).toHaveProperty("refused");
    expect([scoreLine(store, budget, NOW, "server"), scoreLine(store, budget, NOW)]).toEqual([72_000, 0]);
  }));

it("looks once whether games send scores, and again after a board changed", () =>
  inside("looks once", async (store, object) => {
    const board = (i: number, more: object = {}) => ({ key: `b${i}`, title: "B", mode: "best", most: 1000, ...more });
    expect(await object.saveSetup(setup.parse({ boards: Array.from({ length: 20 }, (_, i) => board(i)) }) as never, LOTS)).toMatchObject({ saved: true });
    const line = () => scoreLine(store, LOTS, NOW);
    const before = line();
    const read = store.rowsRead;
    expect(line()).toBe(before);
    expect(store.rowsRead - read).toBeLessThan(5);
    expect(await object.saveSetup(setup.parse({ boards: [board(3, { run_code: true, least_seconds: 5, unchecked: true })] }) as never, LOTS)).toMatchObject({ saved: true });
    expect(line()).toBeLessThan(before);
  }));

it("lets an event ask whether a part has room, and says no without one", () =>
  inside("ask", (store) => {
    expect(hasShare(store, "messages", NOW)).toBe(false);
    store.room = room(100);
    expect(hasShare(store, "messages", NOW)).toBe(true);
    store.change(NOW, () => store.under("messages", () => spend(store, 750)));
    expect([hasShare(store, "messages", NOW), hasShare(store, "items", NOW)]).toEqual([false, true]);
    expect(store.today(NOW).refused_json).toBe("{}"); // It refuses nothing.
  }));

it("takes the room from a call", () =>
  inside("room", async (store, object) => {
    await openApp(store, object);
    expect(store.room).toBe(LOTS);
  }));

it("counts a call of a server for a part, and stops it at the share", () =>
  inside("server", (store) => {
    countLook(store, "ann", { avatar: 1 }, NOW, LOTS, NOW);
    const call = (key: string, budget = LOTS) => playerCall(store, "ann", key, budget, NOW, () => (spend(store, 10), { duplicate: false }), "items");
    expect(call("a")).toEqual({ duplicate: false });
    expect(store.today(NOW).items).toBeGreaterThan(10);
    const { items } = store.today(NOW);
    expect(call("a")).toMatchObject({ duplicate: true });
    expect(store.today(NOW).items - items).toBeLessThan(3);
    expect(call("b", room(0.8))).toEqual({ refused: "share_used", part: "items" });
  }));

it("takes guests when a player without a sign-in can do something", () =>
  inside("guests", (store) => {
    const says = (run: () => void) => (store.change(NOW, run), takesGuests(store));
    expect(takesGuests(store)).toBe(false);
    for (const part of ["item_use", "purchases", "creations"] as const) {
      expect(says(() => savePart(store, part, { from: "signed_in" }))).toBe(false);
      expect(says(() => savePart(store, part, { from: "everyone" }))).toBe(true);
      expect(says(() => savePart(store, part, null))).toBe(false);
    }
    expect(says(() => savePart(store, "messages", {}))).toBe(true);
    expect(says(() => savePart(store, "messages", null))).toBe(false);
    expect(says(() => saveRule(store, "rooms", { key: "duel", title: "Duel", off: true }))).toBe(false);
    expect(says(() => saveRule(store, "rooms", { key: "duel", title: "Duel", off: false }))).toBe(true);
  }));

it("says who may do something in a game by `from`", () =>
  inside("may", (store) => {
    const [signedIn, made] = [{ handle: "h", ended: 0 }, "g_secret"] as never[];
    const said = (["server", "signed_in", "everyone"] as const).map((from) => [signedIn, made].map((who) => mayGame(store, from, who!)?.refused ?? null));
    expect(said).toEqual([["server_only", "server_only"], [null, "sign_in_first"], [null, null]]);
  }));

it("runs a streak's warning also behind 500 due timers that another part runs", () =>
  inside("timers", (store) => {
    store.change(NOW, () => {
      for (let i = 0; i < 500; i++) setTimer(store, i % 2 ? "room" : "cup", `${i}`, NOW - 1000 - i);
      setTimer(store, "soon", "one", NOW - 2);
      setTimer(store, "experiment", "1", NOW - 2);
      setTimer(store, "streak", "1:1", NOW - 1);
    });
    expect(store.change(NOW, () => runDue(store, NOW))).toBe(3);
    expect(store.all("SELECT kind, count(*) AS n FROM timer GROUP BY kind ORDER BY kind")).toEqual([{ kind: "cup", n: 250 }, { kind: "room", n: 250 }]);
  }));

it("names who may not be put together with a player, from both sides", () =>
  inside("blocks", (store) => {
    for (const id of ["ann", "bob", "cat", "dan"]) countLook(store, id, { avatar: 1 }, NOW, LOTS, NOW);
    const handle = (number: number) => store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", number)[0]!.handle;
    for (const [player, other, kind] of [[1, 2, "block"], [3, 1, "block"], [2, 1, "block"], [1, 4, "friend"]] as const) store.all("INSERT INTO bond (player, other, kind) VALUES (?, ?, ?)", player, other, kind);
    expect(blocksOf(store, 1)).toEqual([handle(2), handle(3)].sort());
    expect(blocksOf(store, 4)).toEqual([]);
  }));
