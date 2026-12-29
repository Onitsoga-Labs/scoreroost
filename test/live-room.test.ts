import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { linesOf } from "../worker/app-object/inbox";
import { ringsAt } from "../worker/app-object/push";
import { backUp, restoreApp } from "../worker/backup";
import type { Store } from "../worker/app-object/store";
import { deleteApp } from "../worker/deletion";
import { closeOnline } from "../worker/online";
import { liveRoom, withMoves } from "../worker/live";
import { limitRows, room as budgetOf } from "./room";
import { DUEL, type Game, LOTS, LOSS, WIN, connect, inApp, inRoom, last, newGame, numberOf, pair, players, roomIn, say, settle, types } from "./rooms";
import { until } from "./wait";

/* One match with real connections: worker/live-room.ts, with its app beside it. */

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const CHESS = { key: "chess", title: "Chess", seats: { least: 2, most: 2 }, moves: "turns" as const, turn_seconds: 86_400, away_seconds: null, referee: "agree" as const };
let start = 0;
// The noon of tomorrow: Cloudflare stamps each ping with the real clock, which must never be past ours.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + DAY + 12 * HOUR) }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const at = (ms: number) => vi.setSystemTime(start + ms);
const ring = async ({ app }: Game, room: string) => (await runDurableObjectAlarm(liveRoom(env, app, room)), await settle());
const tables = (game: Game, room: string) => inRoom(game, room, (_, state) => state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'self'").toArray().length);
const secretMove = (id: number, move: unknown = { x: id }) => ({ id, round: 1, move });
const duel = async (more: object = {}) => {
  const game = await newGame({ rooms: [{ ...DUEL, ...more }] });
  await players(game, ["ann", "bob"]);
  return game;
};
/** Both play to the end and say the same. */
const finish = async ({ one, other }: { one: Parameters<typeof say>[0]; other: Parameters<typeof say>[0] }, result: object = WIN) => {
  at(5 * SECOND);
  await say(one, result);
  await say(other, result);
  await settle();
};

describe("a match", () => {
  it("goes from a code to a result, and each player hears the same lines", async () => {
    const game = await duel();
    const made = await inApp(game, (_, object) => object.makeRoom("ann", { kind: "duel", data: { level: 3 } }, "k", LOTS)) as any;
    expect(made).toMatchObject({ seat: 0, code: expect.stringMatching(/^[A-Z2-9]{8}$/) });
    const ann = await connect(game, "ann", made.room);
    expect(ann.heard[0]).toMatchObject({ type: "hello", seat: 0, code: made.code, data: { level: 3 }, state: "open", last: 1, ping_every: 60, again_within: 15, kind: { key: "duel" }, seats: [{ seat: 0, status: "here", label: expect.any(String), player: "hann00000000", rating: 1000 }, { seat: 1, status: "free" }] });
    expect(ann.heard[0].kind).not.toHaveProperty("id");
    expect(await inApp(game, (_, object) => object.joinRoom("bob", { code: made.code }, LOTS))).toEqual({ room: made.room, kind: "duel", state: "open", seat: 1, data: { level: 3 } });
    const bob = await connect(game, "bob", made.room);
    expect(last(ann)).toMatchObject({ type: "joined", seat: 1, player: "hbob00000000" });
    // Nothing from before they sat down.
    expect(bob.heard.map(({ type, seat }) => [type, seat])).toEqual([["hello", 1], ["joined", 1]]);
    await say(ann, { ready: true });
    await say(bob, { ready: true });
    expect(last(bob)).toMatchObject({ type: "round", round: 1, seed: expect.stringMatching(/^[0-9a-f]{32}$/), starts_at: start + 3 * SECOND });
    expect((await roomIn(game, made.room))!.state).toBe("running");
    await say(ann, secretMove(1));
    expect(last(ann)).toEqual({ type: "no", reason: "too_early", id: 1 });
    at(4 * SECOND);
    await say(ann, secretMove(1));
    expect(last(bob)).toMatchObject({ type: "move", seat: 0, move: { x: 1 }, id: 1 });
    await finish({ one: ann, other: bob });
    expect(last(bob)).toMatchObject({ type: "ended", why: "result", counts: true, result: WIN.result });
    expect(last(bob)).not.toHaveProperty("ratings"); // It came from a code.
    expect(types(ann).filter((type) => type === "ended")).toHaveLength(1);
    expect(await roomIn(game, made.room)).toMatchObject({ state: "over", code: null, data_json: null });
  });

  it("moves the ratings of a match from the line, once", async () => {
    const game = await duel();
    const both = await pair(game);
    await finish(both);
    expect(last(both.one)).toMatchObject({ type: "ended", ratings: [{ seat: 0, rating: 1020, change: 20 }, { seat: 1, rating: 980, change: -20 }] });
    expect(await inApp(game, (_, object) => object.ratings({ id: "ann" }))).toEqual({ ratings: [{ ladder: "ranked", rating: 1020, games: 1, provisional: true, disputes: 0 }] });
    expect(await inApp(game, (store) => store.all("SELECT score, version FROM entry ORDER BY score"))).toEqual([{ score: 980, version: 2 }, { score: 1020, version: 2 }]);
  });

  it("gives all lines after `from` to whoever comes back, and the newer device the seat", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    at(4 * SECOND);
    await say(one, secretMove(1));
    const seen = last(other).n;
    other.socket!.close();
    await settle();
    expect(last(one)).toMatchObject({ type: "away", seat: 1, gone_at: start + 64 * SECOND });
    await say(one, secretMove(2));
    const again = await connect(game, "bob", room, seen);
    expect(again.heard.slice(1).map(({ type, id }) => [type, id])).toEqual([["away", undefined], ["move", 2], ["back", undefined]]);
    await say(again, { result: WIN.result });
    const newer = await connect(game, "bob", room, 0);
    expect(again.closed).toEqual([{ code: 4001, reason: "elsewhere" }]);
    expect(newer.heard[0]).toMatchObject({ type: "hello", state: "running", round: 1 });
    expect(newer.heard[0]).not.toHaveProperty("code");
    expect(last(newer, "reported")).not.toHaveProperty("result");
    expect(types(one).slice(-1)).toEqual(["reported"]); // The seat was never away for the others.
  });

  it("holds a move back while all move together, live and for whoever comes back", async () => {
    const game = await duel({ moves: "together", round_seconds: 30, rounds: 2 });
    const { room, one, other } = await pair(game);
    at(4 * SECOND);
    await say(one, secretMove(1, { hidden: 7 }));
    expect(last(other)).toMatchObject({ type: "moved", seat: 0, round: 1 });
    expect(JSON.stringify(other.heard)).not.toContain("hidden");
    const again = await connect(game, "bob", room);
    expect(JSON.stringify(again.heard)).not.toContain("hidden");
    await say(again, secretMove(1, { mine: 1 }));
    expect(last(one, "shown")).toMatchObject({ round: 1, moves: [{ seat: 0, move: { hidden: 7 } }, { seat: 1, move: { mine: 1 } }] });
  });

  it("gives a message of the server to one player only", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    expect(await liveRoom(env, game.app, room).private(1, { cards: [1, 2] })).toEqual({ n: last(other).n });
    expect(last(other)).toMatchObject({ type: "private", data: { cards: [1, 2] } });
    expect(types(one)).not.toContain("private");
    const record = await liveRoom(env, game.app, room).record(0);
    expect(record).toMatchObject({ settings: { key: "duel" }, next: null, lines: [{ type: "joined" }, { type: "joined" }, { type: "round" }, { type: "private", only: 1, data: { cards: [1, 2] } }] });
  });
});

describe("what a game sends wrong", () => {
  it("is refused one by one, and closes the connection after 20 in a row, or at once when it is no message", async () => {
    const game = await duel();
    const { one, other } = await pair(game);
    at(4 * SECOND);
    for (const bad of [{ hello: 1 }, { id: 1, round: 1 }, { ready: "yes" }, 5]) await say(one, bad);
    expect(one.heard.slice(-4).map(({ type, reason }) => [type, reason])).toEqual(Array(4).fill(["no", "bad_request"]));
    await say(one, { id: 3, round: 1, move: "x".repeat(1100) });
    expect(last(one)).toEqual({ type: "no", reason: "too_large", id: 3 });
    await say(one, secretMove(4));
    for (let i = 0; i < 25; i++) one.socket!.send(JSON.stringify(secretMove(4))); // Sent again: no mistake.
    await settle();
    expect(last(one)).toEqual({ type: "no", reason: "already_moved", id: 4 });
    expect(one.closed).toEqual([]);
    for (let i = 0; i < 20; i++) one.socket!.send(JSON.stringify({ done: 9 }));
    await settle(60);
    expect(one.closed.map(({ code }) => code)).toEqual([1008]);
    expect(last(other)).toMatchObject({ type: "away", seat: 0 });
    await say(other, "no json");
    expect(other.closed.map(({ code }) => code)).toEqual([1008]);
  });

  it("closes the connection of a flood", async () => {
    const game = await duel();
    const { one } = await pair(game);
    at(4 * SECOND);
    for (let i = 1; i <= 101; i++) one.socket!.send(JSON.stringify(secretMove(i)));
    await until(() => one.closed.length);
    expect([one.closed.map(({ code }) => code), one.heard.filter(({ type }) => type === "move").length]).toEqual([[1008], 100]);
  });
});

describe("the clock", () => {
  it("wakes the room for the next thing only, and gives the win to who stayed", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    const alarm = () => inRoom(game, room, (_, state) => state.storage.getAlarm());
    other.socket!.close();
    await settle();
    expect(await alarm()).toBeLessThanOrEqual(start + 60 * SECOND);
    await ring(game, room); // Too early: nothing is due.
    expect(types(one).at(-1)).toBe("away");
    expect(await alarm()).toBe(start + 60 * SECOND);
    at(60 * SECOND);
    await say(one, "ping");
    await ring(game, room);
    expect(last(one)).toMatchObject({ type: "ended", why: "walkover", result: WIN.result, ratings: [{ seat: 0 }, { seat: 1 }] });
  });

  it("finds a lost signal by itself while the other player only waits", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    at(21 * SECOND);
    await ring(game, room); // The one that was set before the start.
    expect(await inRoom(game, room, (_, state) => state.storage.getAlarm())).toBe(start + 150 * SECOND);
    at(100 * SECOND);
    await say(one, secretMove(1));
    at(150 * SECOND);
    await ring(game, room);
    expect(last(one)).toMatchObject({ type: "away", seat: 1, gone_at: start + 210 * SECOND });
    expect(other.closed).toHaveLength(1);
    // Nobody waits for the next look: it is the clock of the one who is gone.
    expect(await inRoom(game, room, (_, state) => state.storage.getAlarm())).toBe(start + 210 * SECOND);
  });

  it.each([[2 * DAY, DAY + 5 * SECOND], [DAY, DAY + 3 * SECOND]])("waits for the next try of a daily report, or for a turn that ends before it (%i)", async (turn, next) => {
    const game = await newGame({ rooms: [{ ...CHESS, turn_seconds: turn / SECOND }] });
    await players(game, ["ann", "bob"]);
    const { room } = (await inApp(game, (_, object) => object.serverRoom({ key: "one", kind: "chess", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
    await settle(80);
    vi.spyOn(AppObject.prototype, "roomReport").mockRejectedValue(new Error("made up"));
    at(DAY);
    await ring(game, room);
    expect(await inRoom(game, room, (_, state) => state.storage.getAlarm())).toBe(start + next);
  });

  it("finds after a restart that one of two is gone, and all of it stands in one row", async () => {
    const game = await duel();
    const { room, one } = await pair(game);
    at(4 * SECOND);
    await say(one, secretMove(1));
    // A crash cuts connections without a word: here the room no longer knows the second one.
    await inRoom(game, room, (_, state) => state.getWebSockets("s 1").forEach((socket) => socket.serializeAttachment(null)));
    await evictDurableObject(liveRoom(env, game.app, room));
    await say(one, secretMove(2));
    expect(one.heard.slice(-2).map(({ type, seat }) => [type, seat])).toEqual([["away", 1], ["move", 0]]);
    at(65 * SECOND);
    await ring(game, room);
    expect(last(one)).toMatchObject({ type: "ended", why: "walkover" });
  });

  it("deletes everything a day after the end, and closes the connections after 2 minutes", async () => {
    const game = await duel();
    const both = await pair(game);
    await finish(both);
    at(5 * SECOND + 2 * MINUTE);
    await ring(game, both.room);
    expect([both.one.closed.length, await tables(game, both.room)]).toEqual([1, 1]);
    at(5 * SECOND + DAY);
    await ring(game, both.room);
    expect(await tables(game, both.room)).toBe(0);
    expect(await inRoom(game, both.room, (_, state) => state.storage.getAlarm())).toBe(null);
  });

  it("makes nothing for a room that nobody began", async () => {
    const game = await duel();
    const stub = liveRoom(env, game.app, "nothing");
    await stub.word("close");
    expect([await stub.record(0), await stub.moves(0), await stub.private(0, {}), await tables(game, "nothing")]).toEqual([null, [], { refused: "no_room" }, 0]);
  });
});

describe("the end", () => {
  it("is asked again until the app answers", async () => {
    const game = await duel();
    const both = await pair(game);
    vi.spyOn(AppObject.prototype, "roomOver").mockRejectedValueOnce(new Error("made up"));
    await finish(both);
    expect(types(both.one)).not.toContain("ended");
    at(11 * SECOND);
    await ring(game, both.room);
    expect(last(both.one)).toMatchObject({ type: "ended", counts: true });
  });

  it("counts after midnight when the day is full, and the players hear it at once", async () => {
    const game = await duel();
    const both = await pair(game);
    // The day fills up while they play.
    await limitRows(game.app.id, 1);
    await finish(both);
    expect(last(both.one)).toMatchObject({ type: "ended", why: "result", counts: "later" });
    expect((await roomIn(game, both.room))!.state).toBe("running");
    await env.DB.prepare("UPDATE app SET limits_json = NULL WHERE id = ?").bind(game.app.id).run();
    at(12 * HOUR + 11 * MINUTE);
    await ring(game, both.room);
    expect((await roomIn(game, both.room))!.state).toBe("over");
    expect(await inApp(game, (_, object) => object.ratings({ id: "ann" }))).toMatchObject({ ratings: [{ rating: 1020, games: 1 }] });
  });

  it("closes a match whose app is gone, or does not know it", async () => {
    const [gone, other] = [await duel(), await duel()];
    const [first, second] = [await pair(gone), await pair(other)];
    for (const sql of ["DELETE FROM api_key WHERE app = ?", "DELETE FROM public_key WHERE app = ?", "DELETE FROM app WHERE id = ?"]) await env.DB.prepare(sql).bind(gone.app.id).run();
    await inApp(other, (store) => store.change(store.now(), () => (store.all("DELETE FROM room"), store.all("DELETE FROM room_seat"))));
    for (const [game, both] of [[gone, first], [other, second]] as const) {
      await finish(both);
      expect(last(both.one)).toMatchObject({ type: "ended", why: "closed", counts: false });
      expect([both.one.closed.length, await tables(game, both.room)]).toEqual([1, 0]);
    }
  });

  it("closes a match when the last day of the service is over", async () => {
    const game = await duel();
    const both = await pair(game);
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('last_day', ?)").bind(new Date(start - DAY).toISOString().slice(0, 10)).run();
    try {
      await finish(both);
      expect(last(both.one)).toMatchObject({ type: "ended", why: "closed", counts: false });
    } finally {
      await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'last_day'").run();
    }
  });

  it("ends a running match at its limit", async () => {
    const game = await duel();
    const { room, one } = await pair(game);
    vi.spyOn(AppObject.prototype, "roomReport").mockResolvedValue("limit");
    at(4 * SECOND);
    for (let i = 1; i <= 60; i++) one.socket!.send(JSON.stringify(secretMove(i)));
    await settle(150);
    expect(last(one, "ended")).toMatchObject({ why: "limit", counts: false, result: null });
    expect((await roomIn(game, room))!.state).toBe("over");
  });

  it("tries an hour later when it can't read its state, and is gone after a day", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const game = await duel();
    const { room } = await pair(game);
    await inRoom(game, room, (_, state) => void state.storage.sql.exec("UPDATE log SET after_json = 'broken'"));
    await evictDurableObject(liveRoom(env, game.app, room));
    await ring(game, room);
    expect(await inRoom(game, room, (_, state) => state.storage.getAlarm())).toBe(start + HOUR);
    at(DAY);
    await ring(game, room);
    expect(await inRoom(game, room, (_, state) => [state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'log'").toArray().length, state.getWebSockets().length])).toEqual([0, 0]);
  });

  it("plays again in a new room that moves no rating", async () => {
    const game = await duel();
    const both = await pair(game);
    await finish(both);
    await say(both.one, { again: true });
    expect(last(both.other)).toMatchObject({ type: "again", seat: 0 });
    await say(both.other, { again: true });
    await settle();
    const { room } = last(both.one, "again");
    expect(await roomIn(game, room)).toMatchObject({ state: "open", ranked: 0 });
    const [one, other] = [await connect(game, "ann", room), await connect(game, "bob", room)];
    await say(one, { ready: true });
    await say(other, { ready: true });
    expect(last(other)).toMatchObject({ type: "round" });
  });
});

describe("what others never learn", () => {
  const hidden = async () => {
    const game = await duel();
    await inApp(game, (_, object) => object.hide("bob", "everyone", LOTS));
    return game;
  };

  it("is the rating and the name of a hidden player, at the end and in the rematch", async () => {
    const game = await duel();
    const { room } = await inApp(game, async (_, object) => {
      const said = (await object.roomFromLine("duel", ["ann", "bob"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS)) as { room: string };
      await object.hide("bob", "everyone", LOTS);
      return said;
    });
    const [one, other] = [await connect(game, "ann", room), await connect(game, "bob", room)];
    await finish({ one, other });
    expect(last(one, "ended").ratings).toEqual([{ seat: 0, rating: 1020, change: 20 }]);
    expect(last(other, "ended").ratings).toHaveLength(2);
    await say(one, { again: true });
    await say(other, { again: true });
    await settle();
    const next = last(one, "again").room;
    const [ann, bob] = [await connect(game, "ann", next), await connect(game, "bob", next)];
    expect(last(ann, "joined")).toMatchObject({ seat: 1, player: null, name: null, rating: null });
    expect([ann.heard[0].code, bob.heard[0].code]).toEqual([undefined, undefined]);
    await say(ann, { ready: true });
    await say(bob, { ready: true });
    expect(last(ann)).toMatchObject({ type: "round" });
  });

  it("is the name of a player who hides during a match with strangers, at once", async () => {
    const game = await duel();
    const both = await pair(game);
    const seen = async () => (await connect(game, "ann", both.room)).heard;
    expect(JSON.stringify(await seen())).toContain("hbob");
    await inApp(game, (_, object) => object.hide("bob", "public", LOTS));
    await settle(60);
    const heard = await seen();
    expect(JSON.stringify(heard)).not.toContain("hbob");
    expect(heard[0].seats[1]).toMatchObject({ player: null, name: null, look: null, rating: null, label: expect.any(String) });
    expect(heard.find(({ type, seat }) => type === "joined" && seat === 1)).toMatchObject({ player: null, label: heard[0].seats[1].label });
  });

  it("has what a player wears, as a board does, while the app shows that", async () => {
    const hat = { key: "hat", title: "Hat", slots: ["head"] };
    const game = await newGame({ rooms: [DUEL], items: [hat], item_use: { from: "everyone", show: true } });
    await players(game, ["ann", "bob"]);
    await inApp(game, (store) => store.all("UPDATE player SET worn_json = ? WHERE external_id = 'bob'", JSON.stringify({ head: "hat", back: "cape" })));
    const both = await pair(game);
    const seen = async () => (await connect(game, "ann", both.room)).heard;
    const first = await seen();
    expect(first[0].seats[1]).toMatchObject({ player: "hbob00000000", worn: { head: "hat" } }); // Nobody has a cape any more.
    expect(first[0].seats[0]).not.toHaveProperty("worn");
    expect(first.find(({ type, seat }) => type === "joined" && seat === 1)).toMatchObject({ worn: { head: "hat" } });
    // Who hides wears nothing for strangers, at once.
    await inApp(game, (_, object) => object.hide("bob", "public", LOTS));
    await settle(60);
    expect(JSON.stringify(await seen())).not.toMatch(/\bhat\b/);
  });

  it("is a name that was taken away, from the next connection on, and nobody hides in a private room", async () => {
    const game = await duel();
    const { room } = await pair(game);
    await inRoom(game, room, (_, state) => void state.storage.sql.exec("UPDATE seat SET name = 'Bobby', label = 'Bobby' WHERE seat = 1"));
    await connect(game, "bob", room);
    const { seats } = (await connect(game, "ann", room)).heard[0];
    expect(seats[1]).toMatchObject({ player: "hbob00000000", name: null });
    expect(seats[1].label).not.toBe("Bobby");
    const made = (await inApp(game, (_, object) => object.makeRoom("ann", { kind: "duel" }, null, LOTS))) as { room: string; code: string };
    await inApp(game, (_, object) => object.joinRoom("bob", { code: made.code }, LOTS));
    await connect(game, "bob", made.room);
    await inApp(game, (_, object) => object.hide("bob", "everyone", LOTS));
    await settle(60);
    await connect(game, "bob", made.room);
    expect((await connect(game, "ann", made.room)).heard[0].seats[1]).toMatchObject({ player: "hbob00000000" });
  });

  it("stays as it was after a match among friends", async () => {
    const game = await hidden();
    const made = await inApp(game, async (_, object) => {
      const said = (await object.makeRoom("ann", { kind: "duel" }, null, LOTS)) as { room: string; code: string };
      await object.joinRoom("bob", { code: said.code }, LOTS);
      return said;
    });
    const [one, other] = [await connect(game, "ann", made.room), await connect(game, "bob", made.room)];
    for (const each of [one, other]) await say(each, { ready: true });
    await finish({ one, other });
    for (const each of [one, other]) await say(each, { again: true });
    await settle();
    const next = last(one, "again").room;
    const [ann] = [await connect(game, "ann", next), await connect(game, "bob", next)];
    expect(ann.heard[0].code).toMatch(/^[A-Z2-9]{8}$/);
    expect(last(ann, "joined")).toMatchObject({ seat: 1, player: "hbob00000000" });
  });
});

it("keeps nothing of a player who left before the start", async () => {
  const game = await duel();
  const made = (await inApp(game, (_, object) => object.makeRoom("ann", { kind: "duel" }, null, LOTS))) as { room: string; code: string };
  await inApp(game, (_, object) => object.joinRoom("bob", { code: made.code }, LOTS));
  await connect(game, "ann", made.room);
  const bob = await connect(game, "bob", made.room);
  await say(bob, { leave: true });
  await settle();
  await inApp(game, (store, object) => object.erase("bob", store.now(), LOTS));
  await settle(60);
  const kept = JSON.stringify(await liveRoom(env, game.app, made.room).record(0));
  expect(kept).toContain("hann");
  expect(kept).not.toContain("hbob");
});

it("tells the app that a player left a match that goes on, and what it used in all", async () => {
  const game = await duel({ seats: { least: 2, most: 3 } });
  await players(game, ["cat"]);
  const room = await inApp(game, async (_, object) => ((await object.roomFromLine("duel", ["ann", "bob", "cat"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS)) as { room: string }).room);
  const [ann, bob] = [await connect(game, "ann", room), await connect(game, "bob", room), await connect(game, "cat", room)];
  at(4 * SECOND);
  await say(ann, { leave: true });
  await settle(60);
  expect(last(bob)).toMatchObject({ type: "left", seat: 0 });
  expect(await inApp(game, (_, object) => object.listRooms("ann"))).toEqual({ rooms: [] });
  expect(await inApp(game, (_, object) => object.listRooms("bob"))).toMatchObject({ rooms: [{ room, state: "running" }] });
  const report = vi.spyOn(AppObject.prototype, "roomReport");
  for (let i = 1; i <= 60; i++) bob.socket!.send(JSON.stringify(secretMove(i)));
  await settle(150);
  expect(report.mock.calls.at(-1)![1].all!.rows).toBeGreaterThan(50);
});

it("ends the record of a match that is over before a restore empties the app", async () => {
  const game = await duel();
  await backUp(env, Date.now());
  const both = await pair(game);
  await finish(both);
  expect(await tables(game, both.room)).toBe(1);
  await closeOnline(env, [game.app]); // Closed alone, as a suspended app is, it keeps them.
  await settle(60);
  expect(await tables(game, both.room)).toBe(1);
  await restoreApp(env, game.app, new Date().toISOString().slice(0, 10));
  expect(await tables(game, both.room)).toBe(0);
});

it("ends the record of a match that is over when the app is deleted", async () => {
  const game = await duel();
  const both = await pair(game);
  await finish(both);
  expect(await tables(game, both.room)).toBe(1);
  await deleteApp(env, game.app);
  expect(await tables(game, both.room)).toBe(0);
});

it("counts what is written in an open room", async () => {
  const game = await duel({ computers: true });
  const { room } = (await inApp(game, (_, object) => object.makeRoom("ann", { kind: "duel" }, null, LOTS))) as { room: string };
  const used = () => inApp(game, (store) => store.today(store.now()).open_rooms);
  const [ann, before] = [await connect(game, "ann", room), await used()];
  for (let round = 0; round < 5; round++) {
    at(round * 11 * SECOND);
    const had = ann.heard.length;
    for (let i = 0; i < 90; i++) ann.socket!.send(JSON.stringify({ fill: i % 2 }));
    // All of them, also on a busy machine: the next ones would fall into the same seconds and close it.
    for (let i = 0; i < 100 && ann.heard.length < had + 90; i++) await settle();
    expect(ann.heard.length - had).toBe(90);
  }
  expect(await used() - before).toBeGreaterThan(250); // 450 lines, and 135 were counted ahead.
  expect(ann.closed).toEqual([]);
});

it("closes the matches of a test app that is emptied", async () => {
  const game = await duel();
  const { room, one } = await pair(game);
  await env.DB.prepare("UPDATE app SET test_of = ? WHERE id = ?").bind((await newGame()).app.id, game.app.id).run();
  expect(await inApp(game, (_, object) => object.resetClock(LOTS))).not.toHaveProperty("refused");
  await settle(80);
  expect(last(one)).toMatchObject({ type: "ended", why: "closed", counts: false });
  expect([one.closed.length, await tables(game, room)]).toEqual([1, 0]);
});

describe("words of the app", () => {
  it("cut a stolen secret, and the player comes back with a new one", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    expect(await inApp(game, (_, object) => object.endSecrets("bob"))).toEqual({ ended: true });
    await settle();
    expect([other.closed.length, last(one)]).toEqual([1, expect.objectContaining({ type: "away", seat: 1 })]);
    expect((await connect(game, "bob", room)).status).toBe(101);
    expect(last(one)).toMatchObject({ type: "back", seat: 1 });
  });

  it("take a player out whom the developer only keeps, and nothing is written about them", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    await inApp(game, (_, object) => object.restrict("bob", true, LOTS));
    await settle(60);
    expect(other.closed).toHaveLength(1);
    expect(last(one)).toMatchObject({ type: "ended", why: "walkover", ratings: [{ seat: 0, change: 20 }] });
    expect(await inApp(game, (store) => store.all("SELECT player FROM rating"))).toHaveLength(1);
    expect((await connect(game, "bob", room)).body).toEqual({ refused: "player_restricted" });
  });

  it("forget a deleted player: their name, their moves and their seat", async () => {
    const game = await duel({ seats: { least: 2, most: 3 } });
    await players(game, ["cat"]);
    const room = await inApp(game, async (store, object) => ((await object.roomFromLine("duel", ["ann", "bob", "cat"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS)) as { room: string }).room);
    const [ann, bob] = [await connect(game, "ann", room), await connect(game, "bob", room), await connect(game, "cat", room)];
    at(4 * SECOND);
    await say(bob, secretMove(1, { word: "swordfish" }));
    expect(await liveRoom(env, game.app, room).moves(1)).toEqual([{ round: 1, at: expect.any(String), move: { word: "swordfish" } }]);
    await inApp(game, (store, object) => object.erase("bob", store.now(), LOTS));
    await settle(60);
    expect(last(ann)).toMatchObject({ type: "gone", seat: 1 });
    const kept = await inRoom(game, room, (_, state) => JSON.stringify([state.storage.sql.exec("SELECT * FROM seat").toArray(), state.storage.sql.exec("SELECT * FROM log").toArray()]));
    expect(kept).not.toContain("swordfish");
    expect(kept).not.toContain("hbob");
    expect(kept).toContain("hcat");
    // The others play on, and the deleted player counts as one with 1,000.
    const again = await connect(game, "cat", room);
    await say(ann, { result: [{ seat: 0, place: 1 }, { seat: 2, place: 2 }] });
    await say(again, { result: [{ seat: 0, place: 1 }, { seat: 2, place: 2 }] });
    await settle(60);
    expect(last(ann)).toMatchObject({ type: "ended", result: [{ seat: 0, place: 1 }, { seat: 1, place: 3 }, { seat: 2, place: 2 }], ratings: [{ seat: 0, change: 20 }, { seat: 2, change: 0 }] });
  });

  it("cut the connections of a revoked key, and close all when the app is closed", async () => {
    const game = await duel();
    const { room, one, other } = await pair(game);
    await closeOnline(env, [game.app], "another key");
    await settle();
    expect(one.closed).toEqual([]);
    await closeOnline(env, [game.app], game.key);
    await settle(60);
    expect([one.closed.length, other.closed.length]).toEqual([1, 1]);
    const back = await connect(game, "ann", room);
    expect(back.status).toBe(101);
    await closeOnline(env, [game.app]);
    await settle(60);
    expect(last(back)).toMatchObject({ type: "ended", why: "closed", counts: false });
    expect([await tables(game, room), (await roomIn(game, room))!.state]).toEqual([0, "over"]);
  });

  it("counts what a room used in the share of rooms, and gives back what was left", async () => {
    const game = await duel();
    const rows = () => inApp(game, (store) => store.today(store.now()));
    const before = await rows();
    const both = await pair(game);
    expect((await rows()).open_rooms - before.open_rooms).toBeGreaterThan(135);
    at(4 * SECOND);
    for (let i = 1; i <= 5; i++) await say(both.one, secretMove(i));
    await finish(both);
    const used = (await rows()).open_rooms - before.open_rooms;
    expect(used).toBeGreaterThan(25);
    expect(used).toBeLessThan(110);
  });

  it("writes no rating for a disputed match, and counts it for both", async () => {
    const game = await duel();
    const both = await pair(game);
    at(5 * SECOND);
    await say(both.one, WIN);
    await say(both.other, LOSS);
    expect(types(both.one)).not.toContain("ended"); // They can still agree before the end.
    for (const each of [both.one, both.other]) await say(each, { done: 1 });
    await settle();
    expect(last(both.one)).toMatchObject({ type: "ended", why: "disputed", counts: false, result: null });
    expect(await inApp(game, (store) => store.all("SELECT player, rating, games, disputes FROM rating ORDER BY player"))).toEqual(["ann", "bob"].map((_, i) => ({ player: i + 1, rating: 1000, games: 0, disputes: 1 })));
    expect(await inApp(game, (store) => numberOf(store, "ann"))).toBe(1);
    expect(await inApp(game, (store) => store.all("SELECT * FROM entry"))).toEqual([]);
  });
});

it("starts a server's match over days without anybody there, and lets a missed clock end a seat", async () => {
  const game = await newGame({ rooms: [{ key: "chess", title: "Chess", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 86_400, away_seconds: null, referee: "agree" }] });
  await players(game, ["ann", "bob"]);
  const { room } = (await inApp(game, (_, object) => object.serverRoom({ key: "one", kind: "chess", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
  await settle(80);
  expect((await roomIn(game, room))!.state).toBe("running");
  const ann = await connect(game, "ann", room);
  expect(ann.heard[0]).toMatchObject({ type: "hello", state: "running", turn: 0, turn_ends_at: start + 3 * SECOND + DAY, seats: [{ status: "here" }, { status: "away" }] });
  at(4 * SECOND);
  await say(ann, secretMove(1));
  expect(last(ann)).toMatchObject({ type: "move", turn: 1 });
  ann.socket!.close();
  await settle();
  at(4 * SECOND + DAY);
  await ring(game, room);
  await settle(50);
  expect(JSON.parse((await roomIn(game, room))!.outcome_json)).toMatchObject({ why: "walkover", counts: true, result: WIN.result });
});

/** Each call says whose turn it is, for the lists of the players. These are the ones that also ring somebody. */
const told = (turn: { mock: { calls: [string, object, number[]][] } }) => turn.mock.calls.flatMap(([room, , seats]) => seats.map((seat) => [room, seat]));

it("still tells whose turn it is when the one who moved closes the game at once", async () => {
  const game = await newGame({ rooms: [CHESS] });
  await players(game, ["ann", "bob"]);
  const { room } = (await inApp(game, (_, object) => object.serverRoom({ key: "one", kind: "chess", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
  await settle(80);
  const ann = await connect(game, "ann", room);
  const turn = vi.spyOn(AppObject.prototype, "roomTurn");
  // The database answers late.
  await inRoom(game, room, (object) => {
    const own = object as unknown as { env: Env };
    const { DB } = own.env;
    own.env = { ...own.env, DB: { prepare: (sql: string) => ({ bind: (...values: string[]) => ({ first: async () => (await settle(80), DB.prepare(sql).bind(...values).first()) }) }) } as unknown as D1Database };
  });
  at(4 * SECOND);
  ann.socket!.send(JSON.stringify(secretMove(1)));
  await settle(5);
  ann.socket!.close();
  await settle(300);
  expect(told(turn)).toEqual([[room, 1]]);
});

it("tells a player whose phone vanished before their turn began, and nobody who heard of it", async () => {
  const game = await newGame({ rooms: [CHESS] });
  await players(game, ["ann", "bob"]);
  const turn = vi.spyOn(AppObject.prototype, "roomTurn");
  const play = async (key: string, from: number, meanwhile: (bob: Awaited<ReturnType<typeof connect>>) => unknown) => {
    at(from);
    const { room } = (await inApp(game, (_, object) => object.serverRoom({ key, kind: "chess", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
    await settle(80);
    turn.mockClear();
    const [ann, bob] = [await connect(game, "ann", room), await connect(game, "bob", room)];
    at(from + 100 * SECOND);
    await say(ann, secretMove(1));
    expect(last(bob)).toMatchObject({ type: "move", turn: 1 }); // For the room bob is still there.
    expect(told(turn)).toEqual([]);
    await meanwhile(bob);
    at(from + 151 * SECOND);
    await ring(game, room);
    const early = told(turn).length;
    at(from + 600 * SECOND);
    await ring(game, room);
    await settle(60);
    return [early, told(turn)];
  };
  const gone = await play("one", 0, () => {});
  expect(gone).toEqual([1, [[expect.any(String), 1]]]);
  // Their game answered after the turn began, so they know.
  expect(await play("two", HOUR, async (bob) => (at(HOUR + 140 * SECOND), await say(bob, { ready: true })))).toEqual([0, []]);
  // And whoever closed the game had it open until then.
  expect(await play("three", 2 * HOUR, async (bob) => (bob.socket!.close(1000), await settle()))).toEqual([0, []]);
});

it("takes the message back when they open the match, lose it, or it's over", async () => {
  const game = await newGame({ rooms: [CHESS], messages: { templates: [{ key: "turn", on: "room", of: "your_turn", title: "Your turn", text: "In {title}." }], push: null } });
  await players(game, ["ann", "bob"]);
  const lines = (player: string) => inApp(game, (store) => store.all<{ what: string }>("SELECT data_json ->> '$.what' AS what FROM inbox WHERE player = ?", numberOf(store, player)).map(({ what }) => what));
  // As a push that waits for the end of the quiet hours.
  const waits = (player: string, room: string) => inApp(game, (store) => store.change(store.now(), () => store.all("INSERT INTO push (player, kind, key, template, due, ends) VALUES (?, 'room', ?, 'turn', ?, ?)", numberOf(store, player), `room ${room}`, start + 9 * HOUR, start + 7 * DAY)));
  const pushes = () => inApp(game, (store) => store.all("SELECT 1 FROM push").length);
  const begin = async (key: string) => {
    const { room } = (await inApp(game, (_, object) => object.serverRoom({ key, kind: "chess", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
    await settle(80);
    expect(await lines("ann")).toEqual(["your_turn"]);
    await waits("ann", room);
    return room;
  };
  const first = await begin("one");
  const ann = await connect(game, "ann", first);
  expect([await lines("ann"), await pushes()]).toEqual([[], 0]);
  ann.socket!.close(1000);
  await settle();
  const second = await begin("two");
  await inApp(game, (_, object) => object.closeRoom(second));
  expect([await lines("ann"), await pushes()]).toEqual([[], 0]);
  const third = await begin("three");
  at(DAY + 4 * SECOND);
  await ring(game, third); // Their turn is over, and with it the match.
  await settle(60);
  expect([await lines("ann"), await pushes()]).toEqual([[], 0]);
});

describe("the reminder before a turn is over", () => {
  const REMINDER = { key: "soon", on: "room" as const, of: "turn_ends", title: "Your turn ends soon", text: "Play in {title}." };
  const TURN = { key: "turn", on: "room" as const, of: "your_turn", title: "Your turn", text: "In {title}." };
  const over = 3 * SECOND + DAY; // The first turn begins 3 seconds after the start.
  const inboxOf = (game: Game, player: string) => inApp(game, (store) => store.all<{ what: string }>("SELECT data_json ->> '$.what' AS what FROM inbox WHERE player = ? ORDER BY id", numberOf(store, player)).map(({ what }) => what));
  /** A match over days that a server began, and nobody is there. */
  const begun = async (templates: object[], kind: object = {}, push: object | null = null, first?: (store: Store) => void) => {
    const game = await newGame({ rooms: [{ ...CHESS, ...kind }], messages: { templates, push } } as Parameters<typeof newGame>[0]);
    await players(game, ["ann", "bob"]);
    if (first) await inApp(game, (store) => store.change(store.now(), () => first(store)));
    const { room } = (await inApp(game, (_, object) => object.serverRoom({ key: "one", kind: "chess", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
    await settle(80);
    return { game, room };
  };
  const alarmOf = async (game: Game, room: string) => (await inRoom(game, room, (_, state) => state.storage.getAlarm()))! - start;

  it("comes so many hours before as the text says, once, in the place of the first message", async () => {
    const { game, room } = await begun([TURN, { ...REMINDER, hours_before: 3 }]);
    expect(await inboxOf(game, "ann")).toEqual(["your_turn"]);
    expect(await alarmOf(game, room)).toBe(over - 18 * HOUR); // The first look, before any text can be due in a day.
    at(over - 18 * HOUR);
    await ring(game, room);
    expect(await inboxOf(game, "ann")).toEqual(["your_turn"]);
    expect(await alarmOf(game, room)).toBe(over - 3 * HOUR);
    const app = vi.spyOn(AppObject.prototype, "roomRemind");
    at(over - 3 * HOUR);
    await ring(game, room);
    expect(await inApp(game, (store) => linesOf(store, numberOf(store, "ann"), null, store.now()))).toMatchObject([{ title: "Your turn ends soon", text: "Play in Chess.", data: { what: "turn_ends", room, kind: "chess", turn_ends_at: new Date(start + over).toISOString() } }]);
    expect(await inboxOf(game, "bob")).toEqual([]);
    expect(app).toHaveBeenCalledTimes(1);
    at(over - 2 * HOUR);
    await ring(game, room);
    expect(app).toHaveBeenCalledTimes(1);
    // It goes with the turn.
    at(over);
    await ring(game, room);
    await settle(60);
    expect(await inboxOf(game, "ann")).toEqual([]);
  });

  it("goes when they open the match, and the next turn has its own", async () => {
    const { game, room } = await begun([REMINDER]);
    at(over - 18 * HOUR);
    await ring(game, room);
    at(over - 12 * HOUR); // 24 hours is what a text says without a number, and that is more than half of this turn.
    await ring(game, room);
    expect(await inboxOf(game, "ann")).toEqual(["turn_ends"]);
    const ann = await connect(game, "ann", room);
    expect(await inboxOf(game, "ann")).toEqual([]);
    await say(ann, secretMove(1));
    expect(last(ann)).toMatchObject({ type: "move", turn: 1 });
    const next = over - 12 * HOUR + DAY;
    at(next - 18 * HOUR);
    await ring(game, room);
    at(next - 12 * HOUR);
    await ring(game, room);
    expect([await inboxOf(game, "ann"), await inboxOf(game, "bob")]).toEqual([[], ["turn_ends"]]);
  });

  it("waits while they have the match open, and still comes after they close it", async () => {
    const { game, room } = await begun([{ ...REMINDER, hours_before: 8 }]);
    at(over - 18 * HOUR);
    await ring(game, room);
    at(over - 8 * HOUR - MINUTE);
    const ann = await connect(game, "ann", room);
    at(over - 8 * HOUR);
    await ring(game, room);
    expect(await inboxOf(game, "ann")).toEqual([]);
    expect(await alarmOf(game, room)).toBe(over - 4 * HOUR); // Half of what is left.
    ann.socket!.close(1000);
    await settle();
    at(over - 4 * HOUR);
    await ring(game, room);
    expect(await inboxOf(game, "ann")).toEqual(["turn_ends"]);
  });

  it("goes to everybody who has not moved yet when all move together", async () => {
    const { game, room } = await begun([{ ...REMINDER, hours_before: 2 }], { moves: "together", turn_seconds: undefined, round_seconds: 86_400 });
    const ann = await connect(game, "ann", room);
    at(4 * SECOND);
    await say(ann, secretMove(1));
    ann.socket!.close(1000);
    await settle();
    at(over - 18 * HOUR);
    await ring(game, room);
    at(over - 2 * HOUR);
    await ring(game, room);
    expect([await inboxOf(game, "ann"), await inboxOf(game, "bob")]).toEqual([[], ["turn_ends"]]);
  });

  it("needs a text of its own that is on, and a turn of 2 hours or more", async () => {
    const remind = vi.spyOn(AppObject.prototype, "roomRemind");
    for (const text of [{ ...REMINDER, of: null }, { ...REMINDER, off: true }]) {
      const { game, room } = await begun([text]);
      remind.mockClear();
      const before = await inboxOf(game, "ann");
      for (const hours of [18, 12, 1]) at(over - hours * HOUR), await ring(game, room);
      expect(remind).toHaveBeenCalledTimes(1); // Asked once for the turn, and never again.
      expect(await inboxOf(game, "ann")).toEqual(before);
      at(0);
    }
    const { game, room } = await begun([REMINDER], { turn_seconds: 7199 });
    remind.mockClear();
    expect(await alarmOf(game, room)).toBe(3 * SECOND + 7199 * SECOND);
    at(1.9 * HOUR);
    await ring(game, room);
    expect(remind).not.toHaveBeenCalled();
  });

  const saidYes = (store: Store) => {
    store.all("INSERT INTO told (player, push, zone) VALUES (?, 1, 'UTC')", numberOf(store, "ann"));
    store.all("INSERT INTO receiver (player, id, channel, app, sandbox, address, seen) VALUES (?, 'one', 'fcm', 'nest', 0, 'made-up', ?)", numberOf(store, "ann"), store.now());
  };
  it("rings in the place of a first push that still waits for the morning", async () => {
    const both = ["inbox", "push"];
    // From noon to 18:00, and quiet until 16:00.
    const { game, room } = await begun([{ ...TURN, to: both }, { ...REMINDER, to: both }], { turn_seconds: 21_600 }, { quiet: { from: "11:00", to: "16:00" } }, saidYes);
    const waits = () => inApp(game, (store) => store.all<{ template: string; due: number }>("SELECT template, due FROM push").map(({ template, due }) => [template, due - start]));
    expect(await waits()).toEqual([["turn", 4 * HOUR]]);
    at(1.6 * HOUR);
    await ring(game, room);
    at(3 * HOUR + 3 * SECOND);
    await ring(game, room);
    expect(await waits()).toEqual([["soon", 4 * HOUR]]);
  });

  it("goes out before a night that would swallow it", async () => {
    const { game } = await begun([{ ...REMINDER, to: ["inbox", "push"] }], {}, { quiet: { from: "21:00", to: "10:00" } }, saidYes);
    const clock = (player: string, before: string, ends: string) => inApp(game, (store) => new Date(ringsAt(store, numberOf(store, player), Date.parse(`2027-03-0${before}:00Z`), Date.parse(`2027-03-0${ends}:00Z`))).toISOString().slice(9, 16));
    expect(await clock("ann", "2T15:00", "2T18:00")).toBe("2T15:00"); // By day.
    expect(await clock("ann", "2T08:00", "2T20:00")).toBe("2T08:00"); // It rings at 10:00, and that is early enough.
    expect(await clock("ann", "2T07:00", "2T09:00")).toBe("1T20:30"); // It would ring at 10:00, an hour too late.
    expect(await clock("ann", "1T22:30", "2T10:30")).toBe("1T20:30");
    expect(await clock("bob", "2T07:00", "2T09:00")).toBe("2T07:00"); // Nothing rings for them.
  });
});

it("says in a player's copy which matches it did not ask for the moves", async () => {
  const game = await duel();
  const rooms = Array.from({ length: 22 }, (_, i) => ({ room: String(i).padStart(32, "0"), seat: 0 }));
  const copy = await withMoves(env, game.app, { rooms });
  expect(copy.rooms.map((one) => "moves_left_out" in one)).toEqual(rooms.map((_, i) => i >= 20));
});
