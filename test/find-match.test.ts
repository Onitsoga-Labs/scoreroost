import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { rate } from "../worker/app-object/ladder";
import { copyOf } from "../worker/app-object/person";
import { rulesOf } from "../worker/app-object/setup";
import { setup } from "../worker/schemas";
import { room as budgetOf } from "./room";
import { type Game, LADDERS, LOTS, connect, inApp, last, newGame, numberOf, players, roomIn, say, settle, types } from "./rooms";

/* Strangers for a match over days, with the game closed: worker/app-object/find-match.ts. */

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
let start = 0;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + DAY + 12 * HOUR) }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const at = (ms: number) => vi.setSystemTime(start + ms);

const LETTERS = { key: "letters", title: "Letters", seats: { least: 2, most: 2 }, moves: "turns" as const, turn_seconds: 86_400, away_seconds: null, referee: "agree" as const, ladder: "ranked", matchmaking: { wait_seconds: 60, match_on: ["language"], wait_days: 3 } };
const TEXTS = { messages: { templates: [{ key: "ready", on: "room", of: "ready", title: "Your match", text: "It is ready in {title}." }], push: null } };
const game = async (kind: object = {}, ids = ["ann", "bob", "cid", "dee"], more: object = {}) => {
  const one = await newGame({ rooms: [{ ...LETTERS, ...kind }], ...more });
  await players(one, ids);
  return one;
};
const find = (one: Game, id: string, fields: Record<string, string> = { language: "en" }, key: string | null = null, kind = "letters", budget = LOTS) => inApp(one, (_, object) => object.findMatch(id, { kind, fields }, key, budget)) as Promise<any>;
const rate_ = (one: Game, id: string, rating: number) => inApp(one, (store) => store.change(store.now(), () => store.all("INSERT OR REPLACE INTO rating (player, ladder, rating, games, period, at) VALUES (?, ?, ?, 20, 'all', 1)", numberOf(store, id), rulesOf(store).ladders[0]!.id, rating)));
const ring = async (one: Game) => (await runDurableObjectAlarm(appObject(env, one.app)), await settle());
const waits = (one: Game) => inApp(one, (store) => store.all<{ id: string; room: string | null }>("SELECT external_id AS id, room FROM search JOIN player ON number = player ORDER BY id"));

it("puts two who look for the same into a match that begins without them, and tells who waited", async () => {
  const one = await game({}, undefined, TEXTS);
  expect(await find(one, "ann")).toEqual({ found: false, kind: "letters", waits_until: new Date(start + 3 * DAY).toISOString() });
  expect(await find(one, "bob", { language: "de" })).toMatchObject({ found: false });
  at(HOUR);
  const said = await find(one, "cid");
  expect(said).toEqual({ found: true, room: expect.stringMatching(/^[0-9a-f]{32}$/), kind: "letters", seat: 1 });
  await settle(80);
  expect(await roomIn(one, said.room)).toMatchObject({ state: "running", payer: "player", ranked: 1, found: 1, code: null, data_json: '{"match_on":{"language":"en"}}' });
  // Whoever waited hears of it, and whoever asked has the answer.
  expect(await inApp(one, (store) => store.all("SELECT external_id AS id FROM inbox JOIN player ON number = player"))).toEqual([{ id: "ann" }]);
  expect(await inApp(one, (_, object) => object.listRooms("ann"))).toEqual({ rooms: [expect.objectContaining({ room: said.room, state: "running", seat: 0, your_turn: true })] });
  expect(await inApp(one, (_, object) => object.listRooms("bob"))).toEqual({ rooms: [], waiting: [{ kind: "letters", fields: { language: "de" }, since: new Date(start).toISOString(), until: new Date(start + 3 * DAY).toISOString() }] });
  // Each plays when they have time.
  const ann = await connect(one, "ann", said.room);
  expect(ann.heard[0]).toMatchObject({ type: "hello", seat: 0, state: "running", data: { match_on: { language: "en" } }, seats: [{ status: "here" }, { status: "away" }] });
  at(HOUR + 5000);
  await say(ann, { id: 1, move: { word: 1 } });
  expect(last(ann)).toMatchObject({ type: "move", seat: 0, turn: 1 });
  ann.socket!.close();
  const cid = await connect(one, "cid", said.room, 0);
  expect(types(cid)).toContain("move");
});

it("keeps one search for each player and kind, and gives the same call the match that it found", async () => {
  const one = await game();
  await find(one, "ann", undefined, "a");
  at(HOUR);
  const written = await inApp(one, (store) => store.today(store.now()).rows_written);
  expect(await find(one, "ann", undefined, "a")).toMatchObject({ waits_until: new Date(start + 3 * DAY).toISOString() });
  expect(await inApp(one, (store) => store.today(store.now()).rows_written)).toBe(written); // A game that asks again and again writes nothing.
  expect(await waits(one)).toEqual([{ id: "ann", room: null }]);
  // Something else begins a new wait.
  expect(await find(one, "ann", { language: "de" }, "b")).toMatchObject({ waits_until: new Date(start + HOUR + 3 * DAY).toISOString() });
  const said = await find(one, "bob", { language: "de" }, "c");
  expect(said).toMatchObject({ found: true, seat: 1 });
  expect(await find(one, "ann", { language: "de" }, "b")).toEqual({ duplicate: true, found: true, room: said.room, kind: "letters", seat: 0 });
  expect(await find(one, "bob", { language: "de" }, "c")).toMatchObject({ duplicate: true, room: said.room });
  // Another press of the button looks for another match, also with the same two.
  expect(await find(one, "bob", { language: "de" }, "d")).toMatchObject({ found: false });
  const next = await find(one, "ann", { language: "de" }, "e");
  expect(next.found).toBe(true);
  expect(next.room).not.toBe(said.room);
  at(5 * DAY);
  await ring(one);
  expect(await waits(one)).toEqual([]);
});

it("finds players with a near rating first, and others the longer somebody waits, also without a new call", async () => {
  const one = await game();
  for (const [id, rating] of [["ann", 1000], ["bob", 1300], ["cid", 2000]] as const) await rate_(one, id, rating);
  expect([await find(one, "ann"), await find(one, "bob"), await find(one, "cid")].map(({ found }) => found)).toEqual([false, false, false]);
  // 100 points and 20 for each hour: 200 more are 10 hours.
  at(9 * HOUR);
  await ring(one);
  expect((await waits(one)).every(({ room }) => room === null)).toBe(true);
  at(10 * HOUR + MINUTE);
  await ring(one);
  const now = await waits(one);
  expect(now[0]!.room).toMatch(/^[0-9a-f]{32}$/);
  expect(now.map(({ room }) => room === now[0]!.room)).toEqual([true, true, false]);
  // Whoever waited longest decides, so a new player takes them at once.
  await rate_(one, "dee", 1200);
  at(40 * HOUR);
  expect(await find(one, "dee")).toMatchObject({ found: true, seat: 1 });
});

it("never puts together who blocked the other, or somebody hidden with somebody who is not", async () => {
  const one = await game();
  await inApp(one, (store) => store.change(store.now(), () => {
    store.all("INSERT INTO bond VALUES (?, ?, 'block', NULL)", numberOf(store, "ann"), numberOf(store, "bob"));
    store.all("UPDATE player SET hidden_dev = 2 WHERE external_id = 'cid'");
  }));
  for (const id of ["ann", "bob", "cid"]) expect(await find(one, id)).toMatchObject({ found: false });
  expect(await find(one, "dee")).toMatchObject({ found: true });
  expect((await waits(one)).filter(({ room }) => room).map(({ id }) => id)).toEqual(["ann", "dee"]);
});

it("refuses who can't play now, and takes them out when a match would come", async () => {
  const one = await game({}, ["ann", "bob", "cid"]);
  await players(one, ["guest"], true);
  expect(await find(one, "ann", undefined, null, "nothing")).toMatchObject({ refused: "unknown_room_kind" });
  expect(await find(one, "nobody")).toMatchObject({ refused: "bad_player_secret" });
  expect(await find(one, "ann", { level: "1" })).toMatchObject({ refused: "bad_request" });
  await find(one, "ann");
  await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET restricted = 1 WHERE external_id = 'ann'")));
  expect(await find(one, "ann")).toMatchObject({ refused: "player_restricted" });
  expect(await find(one, "bob")).toMatchObject({ found: false });
  expect((await waits(one)).map(({ id }) => id)).toEqual(["bob"]);
  // The day is full: nobody loses the place, and the match comes later.
  expect(await find(one, "cid", undefined, null, "letters", budgetOf(1))).toHaveProperty("refused");
  expect(await waits(one)).toEqual([{ id: "bob", room: null }]);
  const live = await newGame({ rooms: [{ ...LETTERS, matchmaking: { wait_seconds: 60 } }] });
  await players(live, ["ann"]);
  expect(await find(live, "ann", {})).toMatchObject({ refused: "no_matchmaking" });
  const fair = await newGame({ rooms: [{ ...LETTERS, referee: "server", ladder: "fair" }] });
  await players(fair, ["guest"], true);
  expect(await find(fair, "guest")).toMatchObject({ refused: "sign_in_first" });
});

it("stops when the player says so, is deleted, or the kind is turned off, and moves with a joined sign-in", async () => {
  const one = await game();
  await find(one, "ann");
  expect(await inApp(one, (_, object) => object.stopFinding("ann", "letters"))).toEqual({ stopped: true });
  expect(await inApp(one, (_, object) => object.stopFinding("ann", "letters"))).toEqual({ stopped: false });
  await find(one, "bob");
  expect(await inApp(one, (store) => copyOf(store, "bob"))).toMatchObject({ waiting: [{ kind: "letters", fields: { language: "en" } }] });
  await inApp(one, (store, object) => object.erase("bob", store.now(), LOTS));
  expect(await waits(one)).toEqual([]);
  await players(one, ["guest"], true);
  await find(one, "guest");
  expect(await inApp(one, (_, object) => object.merge("ann", { guest: "guest", add: false } as never, "m", LOTS))).not.toHaveProperty("refused");
  expect(await waits(one)).toEqual([{ id: "ann", room: null }]);
  await inApp(one, (_, object) => object.stopFinding("ann", "letters"));
  await rate_(one, "cid", 3000);
  await find(one, "cid");
  await find(one, "dee");
  await inApp(one, (store, object) => object.saveSetup(setup.parse({ ...LADDERS, rooms: [{ ...LETTERS, off: true }] }) as never, LOTS));
  at(5 * DAY);
  await ring(one);
  expect(await waits(one)).toEqual([]);
});

it("starts a match for more players with enough of them after half of the time", async () => {
  const one = await game({ seats: { least: 2, most: 4 }, matchmaking: { wait_seconds: 60, wait_days: 2 }, ladder: null });
  await find(one, "ann", {});
  at(HOUR);
  expect(await find(one, "bob", {})).toMatchObject({ found: false });
  at(DAY + MINUTE);
  await ring(one);
  const now = await waits(one);
  expect(now[0]!.room).toMatch(/./);
  expect(now[1]!.room).toBe(now[0]!.room);
});

describe("ratings", () => {
  it("find opponents and never move with `rated: false`, whatever the ladder's referee is", async () => {
    const one = await game({ rated: false, ladder: "fair" });
    const first = await find(one, "ann");
    expect(first).toMatchObject({ found: false });
    const { room } = await find(one, "bob");
    expect(await roomIn(one, room)).toMatchObject({ ranked: 0 });
    expect(setup.safeParse({ ...LADDERS, rooms: [{ ...LETTERS, ladder: null, rated: false }] }).success).toBe(false);
    expect(setup.safeParse({ ...LADDERS, rooms: [{ ...LETTERS, away_seconds: 60 }] }).success).toBe(false);
  });

  it("count the same two by when their matches ended, so matches over weeks are no way around it", async () => {
    const one = await game();
    const changes = await inApp(one, (store) => {
      const ladder = rulesOf(store).ladders[0]!;
      const [ann, bob] = [numberOf(store, "ann"), numberOf(store, "bob")];
      return store.change(store.now(), () =>
        Array.from({ length: 6 }, (_, i) => {
          const room = `r${i}`;
          // They sat down weeks ago.
          [ann, bob].forEach((player, seat) => store.all("INSERT INTO room_seat (room, seat, player, at) VALUES (?, ?, ?, ?)", room, seat, player, start - 20 * DAY));
          return rate(store, ladder, room, [{ seat: 0, player: ann, party: 0, writes: true }, { seat: 1, player: bob, party: 0, writes: true }], [{ seat: 0, place: 1 }, { seat: 1, place: 2 }], store.now())[0]!.change;
        }),
      );
    });
    expect(changes.at(-1)).toBe(0);
    expect(changes[2]!).toBeLessThan(changes[1]! * 0.6);
  });
});

it("shows both players whom they play, whoever comes first, and nothing of somebody who hid since", async () => {
  const one = await game();
  await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET name = CASE external_id WHEN 'ann' THEN 'Annika' ELSE 'Robert' END WHERE external_id IN ('ann', 'bob')")));
  await find(one, "ann");
  const { room } = await find(one, "bob");
  await settle(80);
  const bob = await connect(one, "bob", room);
  // Ann never opened the game since.
  expect(bob.heard[0]).toMatchObject({ type: "hello", seats: [{ seat: 0, status: "away", player: "hann00000000", name: "Annika" }, { seat: 1, player: "hbob00000000", name: "Robert" }] });
  const ann = await connect(one, "ann", room);
  expect(ann.heard[0].seats).toMatchObject([{ name: "Annika" }, { name: "Robert" }]);
  await inApp(one, (_, object) => object.hide("ann", "public", LOTS));
  await settle(80);
  expect((await connect(one, "bob", room)).heard[0].seats[0]).toMatchObject({ player: null, name: null });
});

it("lets nobody back who left while they were not connected", async () => {
  const one = await game();
  await find(one, "ann");
  const { room } = await find(one, "bob");
  await settle(80);
  // Also before the room heard of it.
  expect(await inApp(one, async (_, object) => [await object.leaveRoom("bob", room), object.enterRoom({ player: "bob", ended: 0 }, room)])).toMatchObject([{ left: true }, { refused: "room_started" }]);
});
