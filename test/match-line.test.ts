import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { matchLine } from "../worker/live";
import { type Waiting, groups } from "../worker/match-line/match";
import { MATCHMAKING } from "../worker/numbers";
import { closeOnline } from "../worker/online";
import { DUEL, type Game, JUDGED, LOTS, connect, inApp, inLine, last, newGame, players, roomIn, say, settle, wait } from "./rooms";

/* Who waits for whom: worker/match-line/match.ts by itself, then worker/match-line.ts with real connections. */

const [SECOND, NOW] = [1000, 1_800_000_000_000];

describe("who goes together", () => {
  const KIND = { key: "duel", seats: { least: 2, most: 2 }, computers: false, wait_seconds: 60, match_on: [] as string[] };
  let made = 0;
  const one = (more: Partial<Waiting> = {}): Waiting => ({ handle: `h${++made}`, ended: 0, made: false, hidden: false, rating: 1000, blocks: [], kind: KIND, since: NOW, fields: {}, party: null, party_of: 1, ...more });
  const sizes = (all: Waiting[], now = NOW) => groups(all, now).go.map((group) => group.length);

  it("puts the first ones together, and the longer both wait the further apart they can be", () => {
    expect(groups([one(), one(), one()], NOW)).toMatchObject({ go: [[{}, {}]], nobody: [], next: NOW + 30 * SECOND });
    const far = [one({ rating: 1000 }), one({ rating: 1300, since: NOW + 5 * SECOND })];
    expect(groups(far, NOW + 5 * SECOND)).toMatchObject({ go: [], next: NOW + 15 * SECOND });
    expect([sizes(far, NOW + 14 * SECOND), sizes(far, NOW + 15 * SECOND)]).toEqual([[], [2]]);
  });

  it("never mixes kinds, fields or hidden players, and never a player with one they blocked", () => {
    const by = { ...KIND, match_on: ["language"] };
    expect(sizes([one(), one({ kind: { ...KIND, key: "other" } })])).toEqual([]);
    expect(sizes([one({ kind: by, fields: { language: "de" } }), one({ kind: by, fields: { language: "en" } }), one({ kind: by, fields: { language: "de" } })])).toEqual([2]);
    expect(sizes([one({ hidden: true }), one()])).toEqual([]);
    expect(sizes([one({ hidden: true }), one({ hidden: true })])).toEqual([2]);
    for (const [a, b] of [[["x2"], []], [[], ["x1"]]]) expect(groups([one({ handle: "x1", blocks: a! }), one({ handle: "x2", blocks: b! })], NOW)).toMatchObject({ go: [], next: NOW + 30 * SECOND });
  });

  it("waits half of the time for a full match, and says at the end that nobody came", () => {
    const four = { ...KIND, seats: { least: 2, most: 4 } };
    const two = [one({ kind: four }), one({ kind: four })];
    expect([sizes(two, NOW + 29 * SECOND), sizes(two, NOW + 30 * SECOND)]).toEqual([[], [2]]);
    expect(sizes([1, 2, 3, 4, 5].map(() => one({ kind: four })))).toEqual([4]);
    const alone = one();
    expect(groups([alone], NOW + 60 * SECOND)).toEqual({ go: [], nobody: [alone], next: null });
    expect(groups([one({ kind: { ...KIND, computers: true } })], NOW + 60 * SECOND)).toMatchObject({ go: [[{}]], nobody: [] });
  });

  it("keeps a party together, and lets it wait until all are there", () => {
    const four = { ...KIND, seats: { least: 4, most: 4 } };
    const mate = (more = {}) => one({ kind: four, party: "ABCDEFGH", party_of: 2, ...more });
    const all = [one({ kind: four }), mate(), one({ kind: four }), one({ kind: four })];
    expect(groups(all, NOW)).toMatchObject({ go: [], nobody: [] });
    const [group] = groups([...all, mate()], NOW).go;
    expect(group!.filter(({ party }) => party)).toHaveLength(2);
    expect(group).toHaveLength(4);
    expect(groups([mate()], NOW + 60 * SECOND).nobody).toHaveLength(1);
    // A party that fills the match goes at once, and a party that does not fit stays behind.
    expect(sizes([one({ party: "ABCDEFGH", party_of: 2 }), one({ party: "ABCDEFGH", party_of: 2 })])).toEqual([2]);
    expect(sizes([one(), one({ party: "ABCDEFGH", party_of: 2 }), one({ party: "ABCDEFGH", party_of: 2 }), one()])).toEqual([2, 2]);
  });
});

describe("the line", () => {
  let start = 0;
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 36 * 3_600_000) })); // The noon of tomorrow, so that the real clock of the pings is never past it.
  afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
  const at = (ms: number) => vi.setSystemTime(start + ms);
  const ring = async ({ app }: Game) => (await runDurableObjectAlarm(matchLine(env, app)), await settle(40));
  const pool = async (ids = ["ann", "bob", "cat"], kinds: object[] = [DUEL, JUDGED]) => {
    const game = await newGame({ rooms: kinds as never });
    await players(game, ids);
    return game;
  };

  it("makes a room for two, and both can go in", async () => {
    const game = await pool();
    const [ann, bob] = [await wait(game, "ann"), await wait(game, "bob")];
    await settle(60);
    const { room } = last(ann);
    expect([ann.heard, bob.heard]).toEqual([[{ waiting: {} }, { room }], [{ waiting: {} }, { room }]]);
    expect([ann.closed.length, bob.closed.length]).toEqual([1, 1]);
    expect(await roomIn(game, room)).toMatchObject({ state: "open", payer: "player", ranked: 1, code: null });
    await connect(game, "ann", room);
    await connect(game, "bob", room);
    await settle();
    expect((await roomIn(game, room))!.state).toBe("running");
  });

  it("holds a player once, and wakes up once or twice for one who waits alone", async () => {
    const game = await pool();
    const [old, ann] = [await wait(game, "ann"), await wait(game, "ann")];
    expect(old.closed).toEqual([{ code: 4001, reason: "elsewhere" }]);
    const alarm = () => inLine(game, (_, state) => state.storage.getAlarm());
    expect(await alarm()).toBe(start + 30 * SECOND);
    at(30 * SECOND);
    await say(ann, "ping");
    await ring(game);
    expect(await alarm()).toBe(start + 60 * SECOND);
    at(60 * SECOND);
    await ring(game);
    expect(last(ann)).toEqual({ nobody: true });
    expect([ann.closed.length, await alarm()]).toEqual([1, null]);
  });

  it("remembers who waits when it was asleep", async () => {
    const game = await pool();
    const ann = await wait(game, "ann");
    await evictDurableObject(matchLine(env, game.app));
    await wait(game, "bob");
    await settle(60);
    expect(last(ann)).toEqual({ room: expect.any(String) });
  });

  it("starts with computers when nobody came", async () => {
    const game = await pool(["ann"], [{ ...DUEL, computers: true }]);
    const ann = await wait(game, "ann");
    at(60 * SECOND);
    await say(ann, "ping");
    await ring(game);
    const { room } = last(ann);
    expect(await roomIn(game, room)).toMatchObject({ ranked: 0 });
    const alone = await connect(game, "ann", room);
    expect(last(alone, "round")).toMatchObject({ round: 1 });
  });

  it("puts friends together with a code, and refuses a wrong one", async () => {
    const game = await pool();
    const ann = await wait(game, "ann", "duel", { party_of: 2 });
    const { party } = ann.heard[0].waiting;
    expect(party).toMatch(/^[A-Z2-9]{8}$/);
    const cat = await wait(game, "cat", "duel", { party: party === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA" });
    expect(cat.heard).toEqual([{ type: "no", reason: "wrong_room_code" }]);
    await wait(game, "bob", "duel", { party });
    await settle(60);
    const { room } = last(ann);
    expect(await inApp(game, (store) => store.all("SELECT seat, party FROM room_seat WHERE room = ? ORDER BY seat", room))).toMatchObject([{ party: 2 }, { party: 2 }]);
  });

  it("does not say to a blocked player that the code was right", async () => {
    const game = await pool();
    await inApp(game, (store) => store.change(store.now(), () => store.all("INSERT INTO bond (player, other, kind) SELECT a.number, b.number, 'block' FROM player a, player b WHERE a.external_id = 'ann' AND b.external_id = 'bob'")));
    const ann = await wait(game, "ann", "duel", { party_of: 2 });
    const bob = await wait(game, "bob", "duel", { party: ann.heard[0].waiting.party });
    expect(bob.heard).toEqual([{ type: "no", reason: "wrong_room_code" }]);
  });

  it("looks again when one blocked the other while they waited", async () => {
    const game = await pool();
    vi.spyOn(AppObject.prototype, "roomFromLine").mockImplementationOnce((async (_: string, [one, other]: { handle: string }[]) => ({ apart: [one!.handle, other!.handle] })) as never);
    const [ann, bob] = [await wait(game, "ann"), await wait(game, "bob")];
    await settle(60);
    expect([ann.heard.length, bob.heard.length]).toEqual([1, 1]);
    await wait(game, "cat");
    await settle(60);
    expect([last(ann).room, last(bob).room].filter(Boolean)).toHaveLength(1);
  });

  it("ends a party when one of it blocks the other while they wait", async () => {
    const game = await pool(["ann", "bob", "cat", "dan"], [{ ...DUEL, seats: { least: 4, most: 4 } }]);
    const ann = await wait(game, "ann", "duel", { party_of: 2 });
    const bob = await wait(game, "bob", "duel", { party: ann.heard[0].waiting.party });
    await inApp(game, (store) => store.change(store.now(), () => store.all("INSERT INTO bond (player, other, kind) SELECT a.number, b.number, 'block' FROM player a, player b WHERE a.external_id = 'ann' AND b.external_id = 'bob'")));
    const asked = vi.spyOn(AppObject.prototype, "roomFromLine");
    const [cat, dan] = [await wait(game, "cat"), await wait(game, "dan")];
    await settle(60);
    expect([last(ann), last(bob), ann.closed.length, bob.closed.length]).toEqual([{ type: "no", reason: "wrong_room_code" }, { type: "no", reason: "wrong_room_code" }, 1, 1]);
    expect([asked.mock.calls.length, cat.closed.length, dan.closed.length]).toEqual([1, 0, 0]);
  });

  it("goes on with the alarm when a run takes too many rounds", async () => {
    const game = await pool();
    const asked = vi.spyOn(AppObject.prototype, "roomFromLine").mockResolvedValue({ apart: ["nobody", "nobody else"] } as never);
    await wait(game, "ann");
    await wait(game, "bob");
    await settle(200);
    expect(asked).toHaveBeenCalledTimes(20);
    expect(await inLine(game, (_, state) => state.storage.getAlarm())).toBe(start + SECOND);
  });

  it("gives the place of a connection that never says what it waits for to somebody else", async () => {
    const limits = MATCHMAKING as { waiting: number };
    const before = limits.waiting;
    try {
      limits.waiting = 1;
      const game = await pool();
      const idle = await wait(game, "ann", "duel", null);
      at(29 * SECOND);
      expect((await wait(game, "bob")).body).toMatchObject({ refused: "matchmaking_full" });
      at(30 * SECOND);
      expect((await wait(game, "bob")).status).toBe(101);
      expect(idle.closed).toHaveLength(1);
    } finally {
      limits.waiting = before;
    }
  });

  it("takes one message and no wrong one", async () => {
    const game = await pool(["ann", "bob"], [{ ...DUEL, matchmaking: { wait_seconds: 60, match_on: ["language"] } }]);
    expect((await wait(game, "ann", "duel", { fields: { country: "de" } })).heard).toEqual([{ type: "no", reason: "bad_request" }]);
    expect((await wait(game, "ann", "duel", { party_of: 3 })).heard).toEqual([{ type: "no", reason: "bad_request" }]);
    const twice = await wait(game, "ann", "duel", { fields: { language: "de" } });
    await say(twice, { join: {} });
    expect(twice.closed.map(({ code }) => code)).toEqual([1008]);
    const none = await wait(game, "ann", "duel", null);
    await say(none, "no json");
    expect(none.closed.map(({ code }) => code)).toEqual([1008]);
  });

  it("holds so many, and half of them can be guests that the game made", async () => {
    const limits = MATCHMAKING as { waiting: number; made: number };
    const before = { ...limits };
    try {
      Object.assign(limits, { waiting: 3, made: 1 });
      const game = await pool(["ann", "bob", "cat", "dan"], [{ ...DUEL, seats: { least: 4, most: 4 } }]);
      await players(game, ["g1", "g2"], true);
      const first = await wait(game, "g1");
      expect((await wait(game, "g2")).body).toEqual({ refused: "matchmaking_full", retry_after: 60 });
      for (const id of ["ann", "bob"]) expect((await wait(game, id)).status).toBe(101);
      expect((await wait(game, "cat")).body).toMatchObject({ refused: "matchmaking_full" });
      first.socket!.close();
      await settle();
      expect((await wait(game, "cat")).status).toBe(101);
    } finally {
      Object.assign(limits, before);
    }
  });

  it("lets nobody in who may not wait", async () => {
    const game = await pool(["ann", "kept"], [{ ...DUEL }, { ...JUDGED, matchmaking: { wait_seconds: 60 } }, { key: "code", title: "Code", seats: { least: 2, most: 2 }, moves: "free" }]);
    await players(game, ["made"], true);
    await inApp(game, (_, object) => object.restrict("kept", true, LOTS));
    for (const [id, kind, refused] of [["ann", "code", "no_matchmaking"], ["ann", "nothing", "unknown_room_kind"], ["kept", "duel", "player_restricted"], ["made", "judged", "sign_in_first"], ["nobody", "duel", "bad_player_token"]] as const)
      expect((await wait(game, id, kind)).body).toMatchObject({ refused });
  });

  it("drops who was deleted or restricted or whose secrets ended, and all when the app is closed", async () => {
    const game = await pool(["ann", "bob", "cat", "dan", "eve"], [{ ...DUEL, seats: { least: 8, most: 8 } }]);
    const [ann, bob, cat, dan, eve] = [await wait(game, "ann"), await wait(game, "bob"), await wait(game, "cat"), await wait(game, "dan"), await wait(game, "eve")];
    await inApp(game, async (store, object) => {
      await object.erase("ann", store.now(), LOTS);
      await object.restrict("bob", true, LOTS);
      await object.endSecrets("cat");
    });
    await settle(60);
    expect([ann, bob, cat, dan, eve].map(({ closed }) => closed.length)).toEqual([1, 1, 1, 0, 0]);
    await closeOnline(env, [game.app], "another key");
    await settle(40);
    expect(dan.closed).toEqual([]);
    await closeOnline(env, [game.app], game.key);
    await settle(60);
    expect([dan.closed.length, eve.closed.length]).toEqual([1, 1]);
  });

  it("closes when the app is closed, and tries again when the app did not answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const game = await pool();
    vi.spyOn(AppObject.prototype, "roomFromLine").mockRejectedValueOnce(new Error("made up"));
    const [ann, bob] = [await wait(game, "ann"), await wait(game, "bob")];
    await settle(60);
    expect([ann.heard.length, bob.heard.length]).toEqual([1, 1]);
    at(5 * SECOND);
    await ring(game);
    expect(last(bob)).toEqual({ room: expect.any(String) });
    const cat = await wait(game, "cat");
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    await wait(game, "ann");
    await settle(60);
    expect([cat.closed.length, cat.heard.length]).toEqual([1, 1]);
  });
});
