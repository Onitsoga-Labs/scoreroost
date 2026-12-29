import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { creationsLife } from "../worker/app-object/creations";
import { listFriends, relate } from "../worker/app-object/friends";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { linesOf } from "../worker/app-object/inbox";
import { roomsLife, sendWords } from "../worker/app-object/rooms";
import type { Store } from "../worker/app-object/store";
import * as cups from "../worker/app-object/tournament";
import { MATCHMAKING } from "../worker/numbers";
import { importBatch, setup } from "../worker/schemas";
import { room as budgetOf } from "./room";
import { rows } from "./social";
import { DUEL, JUDGED, LOTS, WIN, inApp, newGame, numberOf, players, roomIn, settle } from "./rooms";

/* What the app knows of its rooms: worker/app-object/rooms.ts. The matches themselves are in live-room.test.ts. */

afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const [HOUR, DAY] = [3_600_000, 86_400_000];
const USED = { rows: 0, requests: 0, busy: 0 };
const WON = { why: "result" as const, result: WIN.result, gone: [], disputed: [] };
const handle = (id: string) => `h${id}`.padEnd(12, "0");
const duo = async (more: Record<string, unknown> = {}, ids = ["ann", "bob"]) => {
  const game = await newGame(more);
  await players(game, ids);
  return game;
};
const lined = (object: AppObject, ids = ["ann", "bob"], kind = "duel", budget = LOTS) => object.roomFromLine(kind, ids.map((id) => ({ handle: handle(id), ended: 0, party: 0 })), budget) as Promise<{ room: string }>;
const over = (object: AppObject, room: string, verdict: object = WON, budget = LOTS) => object.roomOver(room, verdict as typeof WON, [], USED, budget) as Promise<any>;
/** A match from the line that began. */
const running = async (object: AppObject, ids?: string[], kind?: string) => {
  const { room } = await lined(object, ids, kind);
  expect(await object.roomStarts(room, [0, 1])).toEqual({ ok: true });
  return room;
};

describe("players of a match", () => {
  const ids = ["ann", "bob", "cat"];
  const TRIO = { ...DUEL, key: "trio", title: "Trio", seats: { least: 2, most: 3 }, ladder: undefined, computers: true };
  const both = (more: object = {}) => ({ ...WON, result: [0, 1, 2].map((seat) => ({ seat, place: seat + 1 })), ...more });
  const setting = { friends: "codes", recent_players: true, rooms: [DUEL, JUDGED, TRIO, { ...TRIO, key: "ruled", title: "Ruled", referee: "server" }] };
  const met = (store: Store) => Object.fromEntries(ids.map((id) => [id, (listFriends(store, { id }, "recent", 0, store.now()) as any).people.map((one: any) => one.player).sort()]));
  const NOBODY = { ann: [], bob: [], cat: [] };
  const ALL = { ann: ["bob", "cat"], bob: ["ann", "cat"], cat: ["ann", "bob"] };
  const trio = async (object: AppObject, kind = "trio") => {
    const { room } = await lined(object, ids, kind);
    expect(await object.roomStarts(room, [0, 1, 2])).toEqual({ ok: true });
    return room;
  };

  it("become recent players of each other when it ends with a result", async () => {
    const game = await duo(setting, ids);
    await inApp(game, async (store, object) => {
      const room = await trio(object);
      expect(met(store)).toEqual(NOBODY); // Not when it starts.
      await over(object, room, both());
      expect(met(store)).toEqual(ALL);
    });
  });

  it("don't when it ends without one, or was closed", async () => {
    const game = await duo(setting, ids);
    await inApp(game, async (store, object) => {
      for (const why of ["disagree", "too_long", "limit"]) await over(object, await trio(object), { why, result: null, gone: [], disputed: [] });
      await object.closeRoom(await trio(object));
      const waits = await trio(object, "ruled");
      await over(object, waits, both({ why: "server" }));
      expect(met(store)).toEqual(NOBODY); // The server hasn't said yet that it counts.
      await object.answerRoom(waits, null, LOTS);
      expect([met(store), rows(store, "met")]).toEqual([NOBODY, 0]);
    });
  });

  it("don't when they went before the end, also when the server says how it ended", async () => {
    const [agreed, judged] = [await duo(setting, ids), await duo(setting, ids)];
    const WITHOUT_CAT = { ann: ["bob"], bob: ["ann"], cat: [] };
    await inApp(agreed, async (store, object) => {
      await over(object, await trio(object), both({ gone: [2] }));
      expect(met(store)).toEqual(WITHOUT_CAT);
    });
    await inApp(judged, async (store, object) => {
      const room = await trio(object, "ruled");
      await over(object, room, both({ why: "server", gone: [2] }));
      await object.answerRoom(room, both().result, LOTS);
      expect(met(store)).toEqual(WITHOUT_CAT);
    });
  });

  it("don't meet a computer, or anybody who is hidden, restricted, blocked or said no", async () => {
    const alone = await duo(setting, ids);
    await inApp(alone, async (store, object) => {
      const { room } = await lined(object, ["ann"], "trio");
      await object.roomStarts(room, [0]);
      await over(object, room, both());
      expect(rows(store, "met")).toBe(0);
    });
    const change: Record<string, (store: Store) => void> = {
      hidden: (store) => hidePlayer(store, "cat", "public", LOTS, store.now()),
      restricted: (store) => restrictPlayer(store, "cat", true, store.now()),
      no: (store) => store.all("UPDATE player SET no_recent = 1 WHERE external_id = 'cat'"),
    };
    for (const [why, stop] of Object.entries(change)) {
      const game = await duo(setting, ids);
      await inApp(game, async (store, object) => {
        const room = await trio(object);
        stop(store);
        await over(object, room, both());
        expect([why, store.all("SELECT player FROM met ORDER BY player")]).toEqual([why, [{ player: numberOf(store, "ann") }, { player: numberOf(store, "bob") }]]);
        expect([why, store.all<{ list_json: string }>("SELECT list_json FROM met").some(({ list_json }) => list_json.includes(handle("cat")))]).toEqual([why, false]);
      });
    }
    const game = await duo(setting, ids);
    await inApp(game, async (store, object) => {
      const room = await trio(object);
      relate(store, { id: "ann" }, { id: "cat" }, { as: "block" }, LOTS, store.now());
      await over(object, room, both());
      expect(met(store)).toEqual({ ann: ["bob"], bob: ["ann", "cat"], cat: ["bob"] });
    });
  });
});

describe("a room with a code", () => {
  it("is made once for a key, and joined once by each player", async () => {
    const game = await duo({}, ["ann", "bob", "cat"]);
    await inApp(game, async (store, object) => {
      const made = (await object.makeRoom("ann", { kind: "duel" }, "k", LOTS)) as { room: string; code: string };
      expect(await object.makeRoom("ann", { kind: "duel" }, "k", LOTS)).toMatchObject({ duplicate: true, room: made.room });
      // The same key of another player is another room.
      expect(((await object.makeRoom("cat", { kind: "duel" }, "k", LOTS)) as { room: string }).room).not.toBe(made.room);
      const joins = await Promise.all([object.joinRoom("bob", { code: made.code }, LOTS), object.joinRoom("bob", { code: made.code }, LOTS)]);
      expect(joins.map((one) => (one as { seat: number }).seat)).toEqual([1, 1]);
      expect(await object.joinRoom("cat", { code: made.code }, LOTS)).toEqual({ refused: "wrong_room_code" }); // Full.
      expect(JSON.stringify(store.all("SELECT * FROM room"))).not.toContain(made.code);
      expect(await object.listRooms("bob")).toEqual({ rooms: [{ room: made.room, kind: "duel", state: "open", seat: 1, made_at: expect.any(String) }] });
    });
  });

  it("says the same to every wrong code, and to a player who was blocked", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const { room, code } = (await object.makeRoom("ann", { kind: "duel" }, null, LOTS)) as { room: string; code: string };
      store.change(store.now(), () => store.all("INSERT INTO bond (player, other, kind) VALUES (?, ?, 'block')", numberOf(store, "ann"), numberOf(store, "bob")));
      expect(await object.joinRoom("bob", { code }, LOTS)).toEqual({ refused: "wrong_room_code" });
      store.change(store.now(), () => store.all("DELETE FROM bond"));
      store.change(store.now(), () => store.all("UPDATE room SET ends = 1 WHERE id = ?", room));
      expect(await object.joinRoom("bob", { code }, LOTS)).toEqual({ refused: "wrong_room_code" });
      expect(await object.joinRoom("nobody", { code }, LOTS)).toEqual({ refused: "bad_player_secret" });
    });
  });

  it("stays closed to a player whom somebody of the match blocked, also in the next one", async () => {
    const game = await duo({ rooms: [{ ...DUEL, seats: { least: 2, most: 3 } }, JUDGED] }, ["ann", "bob", "cat", "dan"]);
    await inApp(game, async (store, object) => {
      const { room, code } = (await object.makeRoom("ann", { kind: "duel" }, null, LOTS)) as { room: string; code: string };
      await object.joinRoom("bob", { code }, LOTS);
      store.change(store.now(), () => store.all("INSERT INTO bond (player, other, kind) VALUES (?, ?, 'block')", numberOf(store, "ann"), numberOf(store, "cat")));
      await object.unseat(room, [{ seat: 0, ban: false }]); // Ann leaves, and her block still counts.
      expect(await object.joinRoom("cat", { code }, LOTS)).toEqual({ refused: "wrong_room_code" });
      await object.joinRoom("ann", { code }, LOTS);
      await object.roomStarts(room, [0, 1]);
      await over(object, room);
      const next = (await object.rematch(room, [0, 1], LOTS)) as { room: string };
      const again = ((await object.enterRoom({ player: "ann", ended: 0 }, next.room)) as any).made as { code: string };
      expect(again.code).toMatch(/^\w{8}$/);
      expect(await object.joinRoom("cat", { code: again.code }, LOTS)).toEqual({ refused: "wrong_room_code" });
      expect(await object.joinRoom("dan", { code: again.code }, LOTS)).toMatchObject({ room: next.room, seat: 2 });
    });
  });

  it("frees a seat, but never for one whom the first player removed", async () => {
    const game = await duo({}, ["ann", "bob", "cat"]);
    await inApp(game, async (_, object) => {
      const { room, code } = (await object.makeRoom("ann", { kind: "duel" }, null, LOTS)) as { room: string; code: string };
      await object.joinRoom("bob", { code }, LOTS);
      await object.unseat(room, [{ seat: 1, ban: false }]);
      expect(await object.joinRoom("bob", { code }, LOTS)).toMatchObject({ seat: 1 });
      await object.unseat(room, [{ seat: 1, ban: true }]);
      expect(await object.joinRoom("bob", { code }, LOTS)).toEqual({ refused: "wrong_room_code" });
      expect(await object.joinRoom("cat", { code }, LOTS)).toMatchObject({ seat: 1 });
      expect(await object.leaveRoom("cat", room)).toEqual({ left: true });
      expect(await object.leaveRoom("cat", room)).toEqual({ left: true });
      expect(await object.leaveRoom("ann", room)).toEqual({ left: true });
    });
  });

  it("says that the match began to whoever made the room and never came, and still counts it for their day", async () => {
    const game = await duo({ rooms: [{ ...DUEL, computers: true, seats: { least: 2, most: 3 } }, JUDGED] });
    await inApp(game, async (store, object) => {
      const { room, code } = (await object.makeRoom("ann", { kind: "duel" }, "k", LOTS)) as { room: string; code: string };
      await object.joinRoom("bob", { code }, LOTS);
      await object.roomStarts(room, [1]);
      expect(await object.makeRoom("ann", { kind: "duel" }, "k", LOTS)).toEqual({ refused: "room_started" });
      expect(store.all("SELECT party FROM room_seat WHERE room = ? AND player = ?", room, numberOf(store, "ann"))).toEqual([{ party: 1 }]);
      await object.erase("ann", store.now(), LOTS);
      await players(game, ["ann"]);
      expect(await object.enterRoom({ player: "ann", ended: 0 }, room)).toMatchObject({ refused: expect.any(String) });
    });
  });

  it("is refused to who may not, and has a most for each player", async () => {
    const game = await duo();
    await inApp(game, async (_, object) => {
      expect(await object.makeRoom("nobody", { kind: "duel" }, null, LOTS)).toEqual({ refused: "bad_player_secret" });
      expect(await object.makeRoom("ann", { kind: "none" }, null, LOTS)).toEqual({ refused: "unknown_room_kind" });
      expect(await object.makeRoom("ann", { kind: "duel" }, null, budgetOf(0))).toMatchObject({ refused: "over_budget" });
      const said: any[] = [];
      for (let i = 0; i < 30; i++) said.push(await object.makeRoom("ann", { kind: "duel" }, null, LOTS));
      expect(said.at(-1)).toEqual({ refused: "too_many_rooms" });
      await object.restrict("bob", true, LOTS);
      expect(await object.makeRoom("bob", { kind: "duel" }, null, LOTS)).toEqual({ refused: "player_restricted" });
    });
  });

  it("does not know a room of another app", async () => {
    const [game, other] = [await duo(), await duo()];
    const room = await inApp(other, (_, object) => running(object));
    await inApp(game, async (_, object) => {
      const none = { refused: "no_room" };
      expect([await object.enterRoom({ player: "ann", ended: 0 }, room), await object.leaveRoom("ann", room), await object.closeRoom(room), await object.answerRoom(room, WIN.result, LOTS), await object.roomFor(room), await object.seatFor(room, "ann"), await object.rematch(room, [0], LOTS)]).toEqual(Array(7).fill(none));
      expect([await object.roomStarts(room, [0]), await object.roomReport(room, USED, LOTS), await over(object, room)]).toEqual([null, null, null]);
    });
  });
});

describe("who may connect", () => {
  it("needs a seat and a token that still counts, and shows a hidden player as a made-up name only", async () => {
    const game = await duo();
    await inApp(game, async (_, object) => {
      const { room } = await lined(object);
      expect(await object.enterRoom({ player: "ann", ended: 0 }, room)).toMatchObject({ seat: 0, handle: handle("ann"), made: { mode: "line" } });
      expect(await object.enterRoom({ player: "ann", ended: 7 }, room)).toEqual({ refused: "bad_player_token" });
      await object.hide("bob", "everyone", LOTS);
      expect(await object.enterRoom({ player: "bob", ended: 0 }, room)).toMatchObject({ seat: 1, handle: null, name: null, look: null, rating: null, label: expect.any(String) });
    });
  });
});

describe("the end of a match", () => {
  it("counts once, also when it is said twice at the same moment", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const room = await running(object);
      const [one, other] = await Promise.all([over(object, room), over(object, room, { ...WON, result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] })]);
      expect(one).toMatchObject({ ending: { counts: true, ratings: [{ change: 20 }, { change: -20 }] }, waits: false });
      expect(other).toEqual(one);
      expect(store.all("SELECT games FROM rating")).toEqual([{ games: 1 }, { games: 1 }]);
    });
  });

  it("waits for the next day when this one is full", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const room = await running(object);
      expect(await over(object, room, WON, budgetOf(0))).toBe("later");
      expect(store.all("SELECT * FROM rating")).toEqual([]);
      expect(await object.roomReport(room, USED, budgetOf(0))).toBe("limit");
      expect(await over(object, room)).toMatchObject({ ending: { counts: true } });
    });
  });

  it("gives what games agree on only to what counts for games, and what the server says to everything", async () => {
    const counts = { counts_as: { played: "match", won: "win" } };
    const steps = [{ on: "win", count: 1 }];
    const game = await duo({
      rooms: [{ ...DUEL, ...counts }, { ...JUDGED, ...counts }],
      goals: [{ key: "real", title: "Real", steps }, { key: "loose", title: "Loose", steps, unchecked: true }],
      currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 5 }] }],
    });
    await inApp(game, async (store, object) => {
      const done = () => store.all<{ key: string }>("SELECT key FROM progress JOIN rule ON rule.id = progress.rule WHERE done IS NOT NULL ORDER BY key").map(({ key }) => key);
      await over(object, await running(object));
      const agreed = [done(), store.all("SELECT * FROM balance WHERE amount > 0").length];
      const { room } = (await object.serverRoom({ key: "one", kind: "judged", players: ["ann", "bob"] }, LOTS)) as { room: string };
      await object.roomStarts(room, [0, 1]);
      expect(await over(object, room, { ...WON, why: "server" })).toMatchObject({ waits: true, ending: { counts: "later" } });
      const said = await Promise.all([object.answerRoom(room, WIN.result, LOTS), object.answerRoom(room, WIN.result, LOTS)]);
      expect(said.map((one) => (one as { duplicate: boolean }).duplicate).sort()).toEqual([false, true]);
      expect([agreed, done(), store.all("SELECT amount FROM balance WHERE amount > 0")]).toEqual([[["loose"], 0], ["loose", "real"], [{ amount: 5 }]]);
      // What the server says is an event of each player, beside its two calls. What games agreed on is none, and has no line.
      const { events, today } = object.events();
      expect(events.map(({ player, call, actions }) => [player, call ?? actions.map(({ name }) => name).join()]).sort()).toEqual([[null, "room"], [null, "room_result"], ["ann", "match,win"], ["bob", "match"]]);
      expect(today.events).toMatchObject({ n: 4, listed: 4 });
    });
  });

  it("takes an answer of the server only for a match that waits, with every seat, and once", async () => {
    const game = await duo();
    await inApp(game, async (_, object) => {
      const named = { key: "one", kind: "judged", players: ["ann", "bob"], ref: "table 1" };
      const { room } = (await object.serverRoom(named, LOTS)) as { room: string };
      expect(await object.serverRoom(named, LOTS)).toMatchObject({ duplicate: true, room });
      expect(await object.serverRoom({ ...named, key: "two", players: ["ann"] }, LOTS)).toMatchObject({ refused: "bad_request" });
      expect(await object.serverRoom({ ...named, key: "two", players: ["ann", "nobody"] }, LOTS)).toMatchObject({ refused: "no_player" });
      expect(await object.serverRoom({ ...named, key: "cup:1" }, LOTS)).toMatchObject({ refused: "bad_request" });
      expect(await object.answerRoom(room, WIN.result, LOTS)).toMatchObject({ refused: "room_not_over" });
      await object.roomStarts(room, [0, 1]);
      await over(object, room, { ...WON, why: "server" });
      expect(await object.serverRooms({ state: "waits" })).toMatchObject({ rooms: [{ room, ref: "table 1" }], next: null });
      expect(await object.answerRoom(room, [{ seat: 0, place: 1 }], LOTS)).toMatchObject({ refused: "result_missing_seat" });
      const ends = Date.now() + DAY; // As when the server takes 6 of its 7 days.
      await object.store.change(object.store.now(), () => object.store.all("UPDATE room SET ends = ? WHERE id = ?", ends, room));
      expect(await object.answerRoom(room, null, LOTS)).toMatchObject({ duplicate: false, result: null });
      expect(object.store.all("SELECT state, ends FROM room WHERE id = ?", room)).toEqual([{ state: "over", ends }]);
      expect(await object.answerRoom(room, WIN.result, LOTS)).toMatchObject({ duplicate: true, result: null });
      expect(await object.roomFor(room)).toMatchObject({ state: "over", outcome: { why: "void", counts: false } });
      expect(await object.ratings({ id: "ann" })).toEqual({ ratings: [] });
    });
  });

  it("keeps its place until the games had the time to say how it ended", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const game = await duo({ rooms: [{ ...DUEL, moves: "turns", turn_seconds: 86_400, away_seconds: null }, JUDGED] });
    await inApp(game, async (_, object) => {
      const room = await running(object);
      vi.setSystemTime(Date.now() + 33 * DAY + HOUR);
      expect(await over(object, room)).toMatchObject({ ending: { counts: true } });
    });
  });

  it("counts what a room used after its players left, and once", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const { room } = (await object.makeRoom("ann", { kind: "duel" }, null, LOTS)) as { room: string };
      await object.leaveRoom("ann", room);
      const used = () => store.today(store.now()).open_rooms;
      const before = used();
      const end = () => object.roomOver(room, { why: "empty", result: null, gone: [], disputed: [] }, [], { ...USED, rows: 600 }, LOTS);
      expect(await end()).toEqual({ ending: { why: "empty", counts: false, result: null }, waits: false });
      const once = used();
      expect(once - before).toBeGreaterThanOrEqual(600);
      await end();
      expect(used()).toBe(once);
    });
  });

  it("tells the server of its room that was closed or that nobody came to, and of no open room of a player", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const game = await duo();
    await inApp(game, async (store, object) => {
      store.change(store.now(), () => store.all("INSERT INTO endpoint (id, url, events_json, created) VALUES ('e', 'https://hooks.example.test/', '[\"room.finished\"]', 1)"));
      const heard = () => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data).map(({ room, why, ref }) => ({ room, why, ref }));
      const make = async (key: string) => ((await object.serverRoom({ key, kind: "judged", players: ["ann", "bob"], ref: key }, LOTS)) as { room: string }).room;
      const mine = (await object.makeRoom("ann", { kind: "duel" }, null, LOTS)) as { room: string };
      await object.closeRoom(mine.room);
      expect(heard()).toEqual([]);
      const closed = await make("t1");
      await object.closeRoom(closed);
      await object.closeRoom(closed);
      expect(heard()).toEqual([{ room: closed, why: "closed", ref: "t1" }]);
      const left = await make("t2");
      await object.unseat(left, [{ seat: 0, ban: false }, { seat: 1, ban: false }]);
      const empty = await make("t3");
      vi.setSystemTime(Date.now() + 2 * HOUR);
      store.change(store.now(), () => roomsLife.clean!(store, store.now()));
      expect(heard().slice(1)).toEqual([{ room: left, why: "empty", ref: "t2" }, { room: empty, why: "empty", ref: "t3" }]);
    });
  });

  it("tells the server which players, how it ended and nothing else", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      store.change(store.now(), () => store.all("INSERT INTO endpoint (id, url, events_json, created) VALUES ('e', 'https://hooks.example.test/', '[\"room.finished\"]', 1)"));
      const heard = () => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data);
      const room = await running(object);
      await over(object, room);
      await over(object, room);
      expect(heard()).toEqual([{ room, kind: "duel", ref: null, why: "result", ranked: true, players: ["ann", "bob"], result: WIN.result, referee: "agree" }]);
      // One that waits is told once, and not again after the server's own answer.
      const judged = await running(object, undefined, "judged");
      await over(object, judged, { ...WON, why: "server", gone: [1] });
      await object.answerRoom(judged, WIN.result, LOTS);
      expect(heard().slice(1)).toEqual([{ room: judged, kind: "judged", ref: null, why: "server", ranked: true, players: ["ann", "bob"], result: WIN.result, referee: "server" }]);
      expect(await object.roomFor(judged)).not.toHaveProperty("outcome.gone");
    });
  });

  it("closes a room for nobody", async () => {
    const game = await duo();
    await inApp(game, async (_, object) => {
      const room = await running(object);
      expect([await object.closeRoom(room), await object.closeRoom(room)]).toEqual([{ closed: true }, { closed: true }]);
      expect(await over(object, room)).toMatchObject({ ending: { why: "closed", counts: false } });
      expect(await object.roomNumbers()).toMatchObject({ running: 0, ended_7d: 1, kinds: { duel: { running: 0 } } });
    });
  });
});

describe("the board of a ladder", () => {
  it("takes no other score: not from a server, an import or a game", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const sent = { player: "ann", key: "k1", at: store.now(), scores: [{ board: "ratings", score: 9999, version: 1 }] };
      expect(JSON.stringify(await object.record(sent as never, LOTS))).toContain("board_of_ladder");
      const batch = importBatch.parse({ board: "ratings", entries: [{ player: "ann", occurred_at: new Date(store.now()).toISOString(), score: 5, version: 1 }] });
      expect(JSON.stringify(await object.import(batch as never, LOTS))).toContain("board_of_ladder");
      expect(store.all("SELECT * FROM entry")).toEqual([]);
    });
  });

  it("has to fit its ladder", async () => {
    const game = await newGame();
    const save = (sent: object) => inApp(game, (_, object) => object.saveSetup(setup.parse(sent) as never, LOTS)) as Promise<any>;
    const board = { key: "x", title: "X", mode: "latest" };
    const ladder = { key: "x", title: "X", board: "x", referee: "agree" };
    for (const [more, because] of [[{ mode: "best" }, "mode"], [{ order: "low" }, "order"], [{ archived: true }, "archived"], [{ most: 5 }, "limits"]] as const)
      expect(await save({ boards: [{ ...board, ...more }], ladders: [ladder] })).toMatchObject({ refused: "wrong_board", ladder: "x", because });
    expect(await save({ ladders: [{ ...ladder, board: "none" }] })).toMatchObject({ refused: "wrong_board", because: "missing" });
    expect(await save({ ladders: [{ ...ladder, board: "ratings" }] })).toMatchObject({ refused: "wrong_board", because: "ladder" });
    expect(await save({ rooms: [{ ...DUEL, ladder: "none" }] })).toMatchObject({ refused: "unknown_ladder", room: "duel", name: "none" });
    expect(await save({ rooms: [{ ...DUEL, ladder: "fair" }] })).toMatchObject({ refused: "ladder_referee" });
  });
});

describe("a match of a tournament", () => {
  it("has one room for each game, and a new one after a tie", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const list = [numberOf(store, "ann"), numberOf(store, "bob")];
      vi.spyOn(cups, "roomOfMatch").mockReturnValue({ type: "judged", players: list, game: 1, ends_at: store.now() + DAY } as never);
      const heard = vi.spyOn(cups, "matchResult").mockReturnValue({ duplicate: false } as never);
      const join = async (id = "ann") => (await object.joinRoom(id, { match: "a:1" }, LOTS)) as { room: string; seat: number };
      const { room } = await join();
      expect(await join("bob")).toMatchObject({ room, seat: 1 });
      expect(await object.enterRoom({ player: "ann", ended: 0 }, room)).toMatchObject({ made: { mode: "cup", data: null } });
      await object.roomStarts(room, [0, 1]);
      await over(object, room, { ...WON, why: "server" });
      expect((await join()).room).toBe(room);
      await object.answerRoom(room, [{ seat: 0, place: 1 }, { seat: 1, place: 1 }], LOTS);
      expect(heard.mock.calls.map(([, match, said]) => [match, said])).toEqual([["a:1", { game: 1, winner: null }]]);
      const next = await join();
      expect(next.room).not.toBe(room);
      expect(await object.answerRoom(room, WIN.result, LOTS)).toMatchObject({ duplicate: true });
      expect(heard).toHaveBeenCalledTimes(1);
      expect(store.all("SELECT state FROM room WHERE id = ?", next.room)).toEqual([{ state: "open" }]);
    });
  });
});

it("lets a player who left a room of a tournament before the start come back", async () => {
  const game = await duo();
  await inApp(game, async (store, object) => {
    vi.spyOn(cups, "roomOfMatch").mockReturnValue({ type: "judged", players: [numberOf(store, "ann"), numberOf(store, "bob")], game: 1, ends_at: store.now() + DAY } as never);
    const join = async () => (await object.joinRoom("ann", { match: "a:1" }, LOTS)) as { room: string };
    const { room } = await join();
    await object.unseat(room, [{ seat: 0, ban: false }]);
    expect(await object.enterRoom({ player: "ann", ended: 0 }, room)).toEqual({ refused: "no_room" });
    expect(await join()).toMatchObject({ room, state: "open", seat: 0 });
    expect(await object.enterRoom({ player: "ann", ended: 0 }, room)).toMatchObject({ seat: 0 });
  });
});

describe("a player who goes", () => {
  it("has the place of a match that the others play on, and the result still names the seat", async () => {
    const game = await newGame();
    await players(game, ["g1", "g2"], true);
    await inApp(game, async (store, object) => {
      const rooms = [await running(object, ["g1", "g2"]), await running(object, ["g1", "g2"])];
      expect(await object.makeRoom("g1", { kind: "duel" }, null, LOTS)).toEqual({ refused: "too_many_rooms" });
      expect(await object.leaveRoom("g1", rooms[0]!)).toEqual({ left: true });
      expect(await object.leaveRoom("g1", rooms[0]!)).toEqual({ left: true });
      await object.unseat(rooms[1]!, [{ seat: 0, ban: false }]); // As the room says it.
      expect(await object.listRooms("g1")).toEqual({ rooms: [] });
      expect(await object.makeRoom("g1", { kind: "duel" }, null, LOTS)).toHaveProperty("room");
      expect(store.all("SELECT seat FROM room_seat WHERE room = ? ORDER BY seat", rooms[0]!)).toEqual([{ seat: 0 }, { seat: 1 }]);
      expect(await object.makeRoom("g2", { kind: "duel" }, null, LOTS)).toEqual({ refused: "too_many_rooms" });
    });
  });

  it("leaves the message that asks the server for a result, while another player is in it", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      store.change(store.now(), () => store.all("INSERT INTO endpoint (id, url, events_json, created) VALUES ('e', 'https://hooks.example.test/', '[\"room.finished\"]', 1)"));
      const room = await running(object, undefined, "judged");
      await over(object, room, { ...WON, why: "server" });
      const heard = () => store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body).data);
      const [before] = heard();
      await object.erase("ann", store.now(), LOTS);
      expect(heard()).toEqual([{ ...before, players: ["bob"] }]);
      await object.erase("bob", store.now(), LOTS);
      expect(heard()).toEqual([]);
    });
  });

  it("leaves nothing here, and the match of the others goes on", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const room = await running(object);
      await over(object, room);
      const bob = numberOf(store, "bob");
      const copy = (await object.player("bob")) as any;
      expect(copy).toMatchObject({ ratings: [{ ladder: "ranked", rating: 980 }], rooms: [{ room, seat: 1, place: 2 }] });
      await object.erase("bob", store.now(), LOTS);
      for (const table of ["room_seat", "rating"]) expect(store.all(`SELECT * FROM ${table} WHERE player = ?`, bob)).toEqual([]);
      expect(store.all("SELECT * FROM rating")).toHaveLength(1);
    });
  });

  it("brings a guest's rating along when it has more games, and never plays against themself for a rating", async () => {
    const game = await duo({}, ["ann"]);
    await players(game, ["guest"], true);
    await inApp(game, async (store, object) => {
      const { room } = await lined(object, ["ann", "guest"]);
      store.change(store.now(), () => {
        const [{ id }] = store.all<{ id: number }>("SELECT id FROM extra WHERE kind = 'ladder' ORDER BY id") as [{ id: number }];
        store.all("INSERT INTO rating (player, ladder, rating, games, period, disputes, at) VALUES (?1, ?3, 1010, 2, '', 0, 1), (?2, ?3, 1200, 9, '', 3, 1)", numberOf(store, "ann"), numberOf(store, "guest"), id);
      });
      expect(await object.merge("ann", { guest: "guest", add: false } as never, "m", LOTS)).not.toHaveProperty("refused");
      expect(store.all("SELECT rating, games, disputes FROM rating")).toEqual([{ rating: 1200, games: 9, disputes: 3 }]);
      expect(store.all("SELECT ranked FROM room WHERE id = ?", room)).toEqual([{ ranked: 0 }]);
    });
  });
});

it("counts a match for nobody when both players turn out to be one person", async () => {
  const game = await duo({ rooms: [{ ...DUEL, counts_as: { won: "win" } }, JUDGED], goals: [{ key: "first", title: "First", steps: [{ on: "win", count: 1 }], unchecked: true }] }, ["ann"]);
  await players(game, ["guest"], true);
  await inApp(game, async (store, object) => {
    const room = await running(object, ["ann", "guest"]);
    expect(await object.merge("ann", { guest: "guest", add: false } as never, "m", LOTS)).not.toHaveProperty("refused");
    expect(await over(object, room)).toMatchObject({ ending: { why: "closed", counts: false } });
    expect(store.all("SELECT * FROM progress WHERE done IS NOT NULL")).toEqual([]);
  });
});

it("moves no ladder of the server by what games agreed on, when the kind changed during the match", async () => {
  const game = await duo();
  await inApp(game, async (store, object) => {
    const room = await running(object);
    expect(await object.saveSetup(setup.parse({ rooms: [{ ...DUEL, referee: "server", ladder: "fair" }] }) as never, LOTS)).toMatchObject({ saved: true });
    expect((await over(object, room)).ending).not.toHaveProperty("ratings");
    expect(store.all("SELECT * FROM rating")).toEqual([]);
  });
});

describe("the limits", () => {
  it("end a room that took more than a match should once the part of rooms is used, and no other one", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const room = await running(object);
      const report = (rows: number, requests = 0) => object.roomReport(room, { ...USED, all: { rows, requests } }, LOTS);
      expect(await report(1000)).toBe("ok");
      store.change(store.now(), () => store.all("UPDATE usage_day SET open_rooms = 1000000000000"));
      expect([await report(100), await report(1000), await report(100, 100)]).toEqual(["ok", "limit", "limit"]);
      store.change(store.now(), () => store.all("UPDATE room SET ref = 'cup:a:1:1' WHERE id = ?", room));
      expect(await report(1000)).toBe("ok");
    });
  });

  it("let one player go into the line so often in a day, and nobody else pays for it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const game = await duo();
    await players(game, ["g1"], true);
    await inApp(game, async (_, object) => {
      const enter = async (player: string) => (await object.enterLine({ player, ended: 0 }, "duel", LOTS)) as { refused?: string };
      for (const [id, most] of [["ann", MATCHMAKING.a_day.usual], ["g1", MATCHMAKING.a_day.made]] as const) {
        for (let i = 0; i < most; i++) expect(await enter(id)).not.toHaveProperty("refused");
        expect(await enter(id)).toEqual({ refused: "too_many_rooms" });
      }
      expect(await enter("bob")).not.toHaveProperty("refused");
      vi.setSystemTime(Date.now() + DAY);
      expect(await enter("ann")).not.toHaveProperty("refused");
    });
  });

  it("read many ratings once for the numbers of a page, and few each time", async () => {
    const game = await duo();
    await inApp(game, async (store, object) => {
      const reads = (from = store.rowsRead) => (object.roomNumbers(), store.rowsRead - from);
      reads();
      await over(object, await running(object));
      expect(object.roomNumbers()).toMatchObject({ ended_7d: 1 });
      store.change(store.now(), () => store.all("WITH RECURSIVE n (i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO rating (player, ladder, rating, games, period, at) SELECT i, 1, 1000, 1, '', 1 FROM n"));
      expect(reads()).toBeGreaterThan(2000);
      expect(reads()).toBeLessThan(100);
    });
  });

  it("keep a share for scores, whatever strangers do with rooms", async () => {
    const game = await duo({}, ["ann"]);
    await players(game, ["g1"], true);
    const budget = budgetOf(20);
    await inApp(game, async (store, object) => {
      const said: any[] = [];
      for (let i = 0; i < 60; i++) {
        const made = (await object.makeRoom("g1", { kind: "duel" }, null, budget)) as any;
        said.push(made.refused);
        if (made.room) await object.closeRoom(made.room);
      }
      expect(said.at(-1)).toBeDefined();
      expect(await object.record({ player: "ann", key: "s", at: store.now(), scores: [], actions: [{ name: "go", amount: 1 }] } as never, budget)).not.toHaveProperty("refused");
    });
  });

  it("write nothing for an app without rooms", async () => {
    const game = await newGame({ rooms: [], ladders: [], boards: [] });
    await players(game, ["ann"]);
    await inApp(game, async (store, object) => {
      const before = store.today(store.now()).rows_written;
      expect(await object.makeRoom("ann", { kind: "duel" }, null, LOTS)).toEqual({ refused: "part_off", part: "rooms" });
      expect(await object.enterLine({ player: "ann", ended: 0 }, "duel", LOTS)).toEqual({ refused: "part_off", part: "rooms" });
      expect(store.today(store.now()).rows_written - before).toBeLessThanOrEqual(1); // That it refused.
      await object.endSecrets("ann");
      expect(store.all("SELECT * FROM timer")).toEqual([]);
    });
  });
});

describe("the end date", () => {
  it("of an empty guest waits for a match over days, and not for one that they left", async () => {
    const game = await newGame({ rooms: [{ ...DUEL, ladder: undefined, moves: "turns", turn_seconds: 86_400, away_seconds: null }] });
    await players(game, ["g1", "g2", "g3"], true);
    await inApp(game, async (store, object) => {
      const room = await running(object, ["g1", "g2"]);
      const left = async (days: number) => {
        while (clean(store, store.now() + days * DAY));
        return store.all<{ id: string }>("SELECT external_id AS id FROM player ORDER BY number").map(({ id }) => id);
      };
      expect(await left(4)).toEqual(["g1", "g2"]);
      await object.leaveRoom("g1", room);
      expect(await left(5)).toEqual(["g2"]);
    });
  });

  it("takes a room away after its days, by our clock and not the one of a test app", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const game = await duo();
    const room = await inApp(game, async (store, object) => {
      const room = await running(object);
      await over(object, room);
      store.change(store.now(), () => store.all("UPDATE meta SET clock = ?", 90 * DAY));
      store.offset = 90 * DAY;
      return room;
    });
    const run = (store: Store) => store.change(store.now(), () => roomsLife.clean!(store, store.now()));
    await inApp(game, (store) => run(store));
    expect(await roomIn(game, room)).toBeDefined();
    vi.setSystemTime(Date.now() + 8 * DAY + HOUR);
    await inApp(game, run);
    expect([await roomIn(game, room), await inApp(game, (store) => store.all("SELECT * FROM room_seat"))]).toEqual([undefined, []]);
  });
});

it("sends each word once, and again after a while when it did not arrive", async () => {
  const game = await duo();
  const room = await inApp(game, (_, object) => running(object));
  await settle(50);
  await inApp(game, async (store) => {
    store.change(store.now(), () => store.all("INSERT INTO timer (kind, ref, due) VALUES ('room', ?, 1)", `${room} cut 0`));
    const both = await Promise.all([sendWords(env, game.app.id, store, () => false), sendWords(env, game.app.id, store, () => false)]);
    expect(both.sort()).toEqual([0, 1]);
    expect(store.all("SELECT * FROM timer WHERE kind = 'room'")).toEqual([]);
    store.change(store.now(), () => store.all("INSERT INTO timer (kind, ref, due) VALUES ('room', ?, 1)", `${room} cut 0`));
    const broken = { ...env, DB: env.DB, ROOMS: { getByName: () => { throw new Error("made up"); } } } as unknown as Env;
    expect(await sendWords(broken, game.app.id, store, () => false)).toBe(0);
    expect(store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'room'")[0]!.due).toBeGreaterThan(Date.now());
  });
});

it("fills the names of its texts", async () => {
  const say = (of: string, text: string) => ({ key: of, on: "room", of, title: "{title}", text });
  const game = await duo({ messages: { templates: [say("ready", "Your {title} is ready."), say("result", "You were number {place}.")] } });
  await inApp(game, async (store, object) => {
    const said = () => ["ann", "bob"].map((id) => linesOf(store, numberOf(store, id), null, store.now()).map(({ title, text }) => [title, text]));
    const { room } = (await object.serverRoom({ key: "k", kind: "judged", players: ["ann", "bob"] }, LOTS)) as { room: string };
    expect(said()).toEqual([[["Judged", "Your Judged is ready."]], [["Judged", "Your Judged is ready."]]]);
    await object.roomStarts(room, [0, 1]);
    await over(object, room, { why: "server", result: null, gone: [], disputed: [] });
    expect(await object.answerRoom(room, WIN.result, LOTS)).not.toHaveProperty("refused");
    expect(said()).toEqual([[["Judged", "You were number 1."]], [["Judged", "You were number 2."]]]);
    // Only the result has a place.
    expect(await object.saveSetup(setup.parse({ messages: { templates: [say("ready", "Number {place}")] } }) as never, LOTS)).toMatchObject({ refused: "bad_request" });
  });
});

it("brings ratings back with a restore, and no room", async () => {
  const [game, copy] = [await duo(), await duo()];
  const lines = await inApp(game, async (store, object) => {
    await over(object, await running(object));
    return ["ann", "bob"].flatMap((id) => roomsLife.playerLines!(store, numberOf(store, id), false));
  });
  expect(lines.filter((line) => "ratings_of" in line)).toHaveLength(2);
  expect(JSON.stringify(lines)).not.toContain("room");
  await inApp(copy, (store) => {
    store.change(store.now(), () => lines.forEach((line) => expect(roomsLife.restore!(store, line, store.now())).toBe(true)));
    expect(store.all("SELECT rating, games FROM rating ORDER BY player")).toEqual([{ rating: 1020, games: 1 }, { rating: 980, games: 1 }]);
    expect([store.all("SELECT * FROM room"), roomsLife.restore!(store, { other: 1 }, store.now())]).toEqual([[], false]);
  });
});

it("keeps the pace of the app when one part of it fails", async () => {
  const game = await duo();
  const room = await inApp(game, (_, object) => running(object));
  await settle(50);
  const stuck = () => inApp(game, (store) => store.all<{ stuck_until: number }>("SELECT stuck_until FROM meta")[0]!.stuck_until);
  const word = () => inApp(game, (store) => store.change(store.now(), () => store.all("INSERT INTO timer (kind, ref, due) VALUES ('room', ?, 1) ON CONFLICT DO UPDATE SET due = 1", `${room} cut 0`)));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const real = await inApp(game, (_, object) => (object as any).env as Env);
  const given = (more: object) => inApp(game, (_, object) => void ((object as any).env = { ...real, DB: real.DB, ...more }));

  // A word that is on its way while the alarm runs.
  await word();
  let arrive = () => {};
  const slow = new Promise<void>((done) => (arrive = done));
  await inApp(game, async (store, object) => {
    const sending = sendWords({ ...real, DB: real.DB, ROOMS: { getByName: () => ({ word: () => slow }), jurisdiction: () => ({ getByName: () => ({ word: () => slow }) }) } } as never, game.app.id, store, () => false);
    await object.alarm();
    expect(roomsLife.due!(store, Date.now())).toBeGreaterThan(Date.now());
    arrive();
    await sending;
  });
  expect(await stuck()).toBe(0);

  // The words fail as a whole, before one is sent.
  await word();
  await given({ DB: { prepare: (sql: string) => { if (/jurisdiction FROM app/.test(sql)) throw new Error("made up"); return real.DB.prepare(sql); }, batch: real.DB.batch.bind(real.DB) } });
  await inApp(game, (_, object) => object.alarm());
  expect(await stuck()).toBe(0);
  await given({});

  // A part that cannot say when it is due. The call that just wrote still counts.
  vi.spyOn(roomsLife, "due").mockImplementation(() => { throw new Error("made up"); });
  await inApp(game, async (store, object) => {
    expect(await object.record({ player: "ann", key: "after", at: store.now(), scores: [], actions: [{ name: "go" }] } as never, LOTS)).not.toHaveProperty("refused");
    await object.alarm();
  });
  expect(await stuck()).toBe(0);
});

it("counts a match as a sign of life, also after a merge and a restore", async () => {
  const game = await duo({}, ["ann", "bob", "cat"]);
  const today = new Date().toISOString().slice(0, 10);
  const days = () => inApp(game, (store) => Object.fromEntries(store.all<{ id: string; day: string | null }>("SELECT external_id AS id, played_day AS day FROM player").map(({ id, day }) => [id, day])));
  await inApp(game, (_, object) => running(object));
  expect(await days()).toEqual({ ann: today, bob: today, cat: null });
  await inApp(game, (store) => {
    store.change(store.now(), () => store.all("UPDATE player SET created = 1, last_day = '2020-01-01'"));
    while (clean(store, store.now()));
  });
  expect(Object.keys(await days())).toEqual(["ann", "bob"]);
  expect(await inApp(game, (store) => roomsLife.copy!(store, numberOf(store, "ann"), false))).toMatchObject({ played_day: today });
  const lines = await inApp(game, (store) => roomsLife.playerLines!(store, numberOf(store, "ann"), false));
  expect(lines).toEqual([{ played_of: "ann", day: today }]);
  const copy = await duo();
  await inApp(copy, (store) => store.change(store.now(), () => {
    expect(roomsLife.shapes!.some((shape) => shape.safeParse(lines[0]).success)).toBe(true);
    expect(roomsLife.restore!(store, lines[0], store.now())).toBe(true);
    roomsLife.merge!(store, numberOf(store, "ann"), numberOf(store, "bob"), store.now(), { fresh: false, unsigned: false, bought: {} as never });
    expect(store.all("SELECT DISTINCT played_day AS day FROM player")).toEqual([{ day: today }]);
  }));
});

it("ends everything else on its date when one part fails", async () => {
  const game = await duo();
  vi.spyOn(roomsLife, "clean").mockImplementation(() => { throw new Error("made up"); });
  const run = (store: Store) => { while (clean(store, store.now())); };
  const meta = (store: Store) => store.all<{ cleaned: string | null }>("SELECT cleaned FROM meta")[0]!.cleaned;
  await inApp(game, (store) => {
    store.change(store.now(), () => store.all("UPDATE player SET created = 1, last_day = '2020-01-01' WHERE external_id = 'ann'"));
    const others = vi.spyOn(creationsLife, "clean");
    expect(() => run(store)).toThrow("made up");
    expect(store.all("SELECT external_id AS id FROM player")).toEqual([{ id: "bob" }]);
    expect(meta(store)).toBeNull();
    // Later that day only the part that failed runs again.
    const ran = others.mock.calls.length;
    expect(ran).toBeGreaterThan(0);
    vi.mocked(roomsLife.clean!).mockImplementation(() => false);
    run(store);
    expect(others.mock.calls.length).toBe(ran);
    expect(meta(store)).toBe(new Date(store.now()).toISOString().slice(0, 10));
  });
});
