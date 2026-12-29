import { env } from "cloudflare:workers";
import { evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { liveRoom } from "../worker/live";
import { setup } from "../worker/schemas";
import { signature } from "../worker/webhooks";
import { START, by, cupGame, enter as enterCup, matches, signUp, to } from "./cups";
import { room as budgetOf } from "./room";
import { DUEL, type Game, LOTS, type Opened, WIN, connect, inApp, inRoom, last, newGame, numberOf, pair, players, roomIn, say, settle, types, wait } from "./rooms";
import { turns, until } from "./wait";

/* A match that the developer's server judges: worker/live-room/rules.ts and worker/ask-rules.ts, with a made-up server that knows a small game. */

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
let start = 0;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + DAY + 12 * HOUR) }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const at = (ms: number) => vi.setSystemTime(start + ms);
const ring = async ({ app }: Game, room: string) => (await runDurableObjectAlarm(liveRoom(env, app, room)), await settle());

const NIM = { key: "nim", title: "Nim", seats: { least: 2, most: 2 }, moves: "turns" as const, turn_seconds: 60, referee: "rules" as const, ladder: "fair", matchmaking: { wait_seconds: 60, match_on: ["size"] } };
const DAYS = { ...NIM, turn_seconds: 86_400, away_seconds: null };
const HOOK = "https://rules.example/hook";

type Asked = { type: string; room: string; kind: string; step: number; now: number; seats: { seat: number; in: boolean }[]; data: any; event: any; state: any };
/** Players take 1 to 3 sticks from a heap of 7, and whoever takes the last one wins. Each sees the heap, and a secret of their own. */
function nim({ state, event, seats }: Asked): object {
  const left = event.is === "start" ? 7 : state.left;
  const turn = event.is === "start" ? 0 : state.turn;
  const n = event.is === "start" ? 1 : state.n + 1;
  const see = (left: number) => ({ views: { 0: { left, secret: "zero" }, 1: { left, secret: "one" } } });
  if (event.is === "move" && !(event.move.take >= 1 && event.move.take <= Math.min(3, left))) return { no: "too_many" };
  const now = event.is === "move" ? left - event.move.take : left;
  if (now === 0) return { ...see(0), result: seats.map(({ seat }) => ({ seat, place: seat === event.seat ? 1 : 2 })) };
  const next = event.is === "start" ? 0 : 1 - turn;
  return { state: { left: now, turn: next, n }, ...see(now), turn: { n, seats: [next] } };
}
/** Stands in for the developer's server. `answer` can be changed during a test. */
function server(answer: (asked: Asked) => unknown = nim) {
  const heard: Asked[] = [];
  const one = { answer, heard, there: true, checks: 0, sent: [] as { url: string; text: string; signature: string }[] };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith("https://rules.example/")) throw new Error(`No call to ${url}.`);
    if (!one.there) throw new Error("down");
    const text = String(init!.body);
    one.sent.push({ url, text, signature: new Headers(init!.headers).get("ScoreRoost-Signature")! });
    const asked = JSON.parse(text) as Asked;
    if (asked.type === "room.check") return one.checks++, new Response(null, { status: 204 });
    heard.push(asked);
    const said = await one.answer(asked);
    return said instanceof Response ? said : Response.json(said);
  });
  return one;
}
async function game(kind: object = NIM, hook: object | null = {}) {
  const game = await newGame({ rooms: [kind] });
  await players(game, ["ann", "bob"]);
  if (hook) expect(await inApp(game, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false, ...hook }, LOTS))).toHaveProperty("secret");
  return game;
}
let id = 0;
const take = (one: Opened, take: number) => say(one, { id: ++id, move: { take } });
/** The state of the match, as it stands in the newest row. */
const stateIn = (game: Game, room: string) => inRoom(game, room, (_, state) => JSON.parse(state.storage.sql.exec<{ s: string }>("SELECT after_json AS s FROM log ORDER BY n DESC LIMIT 1").one().s).state);
/** All that the room's object holds, as text. */
const all = (game: Game, room: string) => inRoom(game, room, (_, state) => JSON.stringify(["self", "seat", "log", "rules"].map((table) => state.storage.sql.exec(`SELECT * FROM ${table}`).toArray())));
const live = async (kind: object = NIM) => {
  const one = await game(kind);
  const { room, one: ann, other: bob } = await pair(one, ["ann", "bob"], "nim");
  return { game: one, room, ann, bob };
};
/** A match over days that a server began, with nobody there. */
const long = async (kind: object = {}, more: object = {}) => {
  const one = await newGame({ rooms: [{ ...DAYS, ...kind }], ...more });
  await players(one, ["ann", "bob"]);
  await inApp(one, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false }, LOTS));
  const { room } = (await inApp(one, (_, object) => object.serverRoom({ key: "one", kind: "nim", players: ["ann", "bob"] }, budgetOf(1e6)))) as { room: string };
  await settle(100);
  return { game: one, room };
};
/** Holds back each answer until it is let go. The room looks by itself, because an answer made by the test would belong to the test. */
function held(judge: ReturnType<typeof server>) {
  const waits: { go?: true }[] = [];
  const { answer } = judge;
  judge.answer = async (asked) => {
    const one: (typeof waits)[number] = {};
    waits.push(one);
    while (!one.go) await turns(5);
    return answer(asked);
  };
  return { waits, next: async () => ((waits.shift()!.go = true), await settle(50)) };
}
const hookIn = (game: Game) => inApp(game, (_, object) => object.webhooks().webhooks[0]!) as Promise<{ id: string; url: string; secret: string; rules_fault: { because: string; status: number | null } | null }>;

describe("a live match", () => {
  it("asks about each move, shows each player their own view, and moves the ladder of the server", async () => {
    const { heard } = server();
    const one = await game();
    const { room, one: ann, other: bob } = await pair(one, ["ann", "bob"], "nim");
    expect(heard[0]).toEqual({ type: "room.move", room, kind: "nim", step: 1, clock: 0, now: expect.any(Number), seats: [{ seat: 0, in: true, computer: false }, { seat: 1, in: true, computer: false }], event: { is: "start" }, data: null, state: null });
    expect(last(ann)).toEqual({ type: "view", step: 1, view: { left: 7, secret: "zero" }, to_move: [0], turn_ends_at: start + 60 * SECOND, clock: 0 });
    expect(last(bob, "view")).toMatchObject({ view: { left: 7, secret: "one" }, to_move: [0] });
    await take(bob, 1);
    expect(last(bob)).toMatchObject({ type: "no", reason: "not_your_turn" });
    expect(heard).toHaveLength(1);
    at(10 * SECOND);
    await take(ann, 3);
    expect(heard[1]).toMatchObject({ step: 2, clock: 10 * SECOND, event: { is: "move", seat: 0, move: { take: 3 } }, state: { left: 7, turn: 0, n: 1 } });
    expect(ann.heard.slice(-2)).toMatchObject([{ type: "move", seat: 0, move: { take: 3 } }, { type: "view", step: 2, view: { left: 4, secret: "zero" }, to_move: [1], turn_ends_at: start + 70 * SECOND }]);
    // The others learn that somebody moved, and the rest is in their view.
    expect(bob.heard.at(-2)).toEqual({ type: "moved", n: expect.any(Number), at: start + 10 * SECOND, seat: 0 });
    await take(bob, 9);
    expect(last(bob)).toEqual({ type: "no", id, reason: "rules", said: "too_many" });
    expect(types(ann).at(-1)).toBe("view");
    await take(bob, 3);
    await take(ann, 1);
    expect(last(ann, "view")).toMatchObject({ view: { left: 0 }, to_move: [], turn_ends_at: null });
    expect(last(bob)).toMatchObject({ type: "ended", why: "result", counts: true, result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }], ratings: [{ seat: 0, rating: 1020 }, { seat: 1, rating: 980 }] });
    expect(await roomIn(one, room)).toMatchObject({ state: "over" });
    expect(await inApp(one, (store) => store.all("SELECT * FROM outbox WHERE kind = 'room.move'"))).toEqual([]);
  });
});

describe("the question", () => {
  it("is signed with the secret of the webhook, and for a day also with the one before", async () => {
    const judge = server();
    const { game: one, room } = await long({ turn_seconds: 10 * 86_400 });
    const { id: hook, secret } = await hookIn(one);
    const signed = (...secrets: string[]) => {
      const { text, signature: sent } = judge.sent.at(-1)!;
      expect(sent).toBe(signature(secrets, text, Number(/^t=(\d+)/.exec(sent)![1]) * 1000));
    };
    signed(secret);
    const { secret: next } = (await inApp(one, (_, object) => object.newSecret(hook, LOTS))) as { secret: string };
    expect(next).not.toBe(secret);
    const ann = await connect(one, "ann", room);
    at(HOUR);
    await take(ann, 9);
    signed(next, secret);
    at(DAY + HOUR);
    await take(await connect(one, "ann", room), 9);
    signed(next);
  });

  it("follows no redirect", async () => {
    const judge = server();
    const { game: one, ann } = await live();
    judge.answer = () => new Response(null, { status: 302, headers: { Location: "https://rules.example/other" } });
    await take(ann, 1);
    expect(new Set(judge.sent.map(({ url }) => url))).toEqual(new Set([HOOK]));
    expect((await hookIn(one)).rules_fault).toMatchObject({ because: "status", status: 302 });
  });

  it("says nothing about who plays, and no phone sees the state or the view of another", async () => {
    const judge = server((asked) => {
      const said = nim(asked) as { state?: object };
      return said.state ? { ...said, state: { ...said.state, deck: "swordfish" } } : said;
    });
    const one = await game();
    await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET name = 'Annabel', name_tag = 7 WHERE external_id = 'ann'")));
    const { room, one: ann, other: bob } = await pair(one, ["ann", "bob"], "nim");
    await take(ann, 3);
    await take(bob, 1);
    const seats = last(ann, "hello").seats as { player: string; label: string }[];
    const names = [...seats.flatMap(({ player, label }) => [player, label]), "ann", "bob", "Annabel", one.app.id].filter(Boolean);
    expect(names.length).toBeGreaterThan(5);
    expect(judge.heard.at(-1)!.state).toMatchObject({ deck: "swordfish" });
    for (const { text } of judge.sent) for (const name of names) expect(text).not.toContain(name);
    // They come back and read every line again.
    const again = [await connect(one, "ann", room), await connect(one, "bob", room)] as const;
    await take(again[0], 3);
    expect(last(again[1])).toMatchObject({ type: "ended" });
    const after = [await connect(one, "ann", room), await connect(one, "bob", room)] as const;
    for (const [phones, theirs] of [[[ann, again[0], after[0]], "one"], [[bob, again[1], after[1]], "zero"]] as const) {
      const text = JSON.stringify(phones.map(({ heard }) => heard));
      expect(text).not.toContain("swordfish");
      expect(text).not.toContain(`"secret":"${theirs}"`);
    }
    // A move of another seat is only a sign that they moved, also for whoever comes back after the end.
    expect(after[1].heard.filter(({ type, seat }) => (type === "move" || type === "moved") && seat === 0)).toEqual(Array(2).fill({ type: "moved", n: expect.any(Number), at: expect.any(Number), seat: 0 }));
    const stub = liveRoom(env, one.app, room);
    expect(JSON.stringify([await stub.moves(0), await stub.record(0)])).not.toMatch(/swordfish|secret/);
    expect(((await stub.moves(0)) as { move: unknown }[]).map(({ move }) => move)).toEqual([{ take: 3 }, { take: 3 }]);
  });
});

describe("a phone that comes back", () => {
  it("has all that it needs in the first line", async () => {
    const judge = server();
    const { game: one, room, ann } = await live();
    at(5 * SECOND);
    await take(ann, 2);
    const mine = id;
    const bob = await connect(one, "bob", room);
    expect(bob.heard[0]).toMatchObject({ type: "hello", state: "running", step: 2, view: { left: 5, secret: "one" }, to_move: [1], turn_ends_at: start + 65 * SECOND, moved: 0, paused: false });
    expect(bob.heard[0]).not.toHaveProperty("round");
    expect((await connect(one, "ann", room)).heard[0]).toMatchObject({ view: { secret: "zero" }, moved: mine });
    judge.there = false;
    await take(bob, 1);
    expect((await connect(one, "ann", room)).heard[0]).toMatchObject({ step: 2, view: { left: 5 }, paused: true });
  });

  it("finds the match going on after the object stopped in the middle of a question", async () => {
    const judge = server();
    const { game: one, room, ann, bob } = await live();
    judge.answer = () => ({ no: "lost" });
    const hold = held(judge);
    await take(ann, 3);
    expect(judge.heard).toHaveLength(2);
    // It wakes up by itself, also when nothing else does it.
    expect(await inRoom(one, room, (_, state) => state.storage.getAlarm())).toBeLessThanOrEqual(start + 30 * SECOND);
    // An object that waits for a call can't be stopped here. So the answer changes nothing, and the row of the open question comes back.
    const row = "FROM log ORDER BY n DESC LIMIT 1";
    const open = await inRoom(one, room, (_, state) => state.storage.sql.exec<{ after_json: string }>(`SELECT after_json ${row}`).one().after_json);
    judge.answer = () => ({ no: "lost" });
    await hold.next();
    await inRoom(one, room, (_, state) => void state.storage.sql.exec(`UPDATE log SET after_json = ? WHERE n = (SELECT n ${row})`, open));
    await evictDurableObject(liveRoom(env, one.app, room));
    judge.answer = nim;
    at(30 * SECOND);
    await ring(one, room);
    expect(judge.heard).toHaveLength(3);
    expect(judge.heard[2]).toEqual({ ...judge.heard[1], now: start + 30 * SECOND }); // The same step again.
    expect([ann, bob].map((phone) => last(phone))).toMatchObject([{ type: "view", step: 2, view: { left: 4 } }, { type: "view", step: 2, turn_ends_at: start + 90 * SECOND }]);
  });
});

describe("an answer that comes too late", () => {
  it("changes nothing after the match, or after another question", async () => {
    const judge = server();
    const { game: one, room, ann } = await live();
    const hold = held(judge);
    await take(ann, 3);
    at(3 * HOUR + MINUTE);
    const other = await connect(one, "bob", room);
    expect(last(other)).toMatchObject({ type: "ended", why: "too_long", counts: false, result: null });
    const before = await stateIn(one, room);
    await hold.next();
    expect([types(other).at(-1), await stateIn(one, room)]).toEqual(["ended", before]);
    expect((await roomIn(one, room))!.state).toBe("over");
  });

  it("does not bring a deleted player back", async () => {
    const judge = server();
    const one = await game({ ...NIM, seats: { least: 2, most: 3 } });
    await players(one, ["cat"]);
    judge.answer = ({ event }) => (event.is === "move" && event.move.word === "refused" ? { no: "bad" } : { state: { any: 1 }, views: { 0: "of ann", 1: "of bob", 2: "of cat" }, turn: { n: 1, seats: [0, 1] } });
    const room = await inApp(one, async (_, object) => ((await object.roomFromLine("nim", ["ann", "bob", "cat"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS)) as { room: string }).room);
    const [ann, bob] = [await connect(one, "ann", room), await connect(one, "bob", room), await connect(one, "cat", room)];
    await settle();
    const hold = held(judge);
    await say(ann, { id: ++id, move: { word: "swordfish" } });
    await say(bob, { id: ++id, move: { word: "mackerel" } });
    expect(await all(one, room)).toContain("swordfish");
    await inApp(one, (store, object) => object.erase("ann", store.now(), LOTS));
    await settle(60);
    const kept = await all(one, room);
    for (const theirs of ["swordfish", "of ann", "hann"]) expect(kept).not.toContain(theirs);
    expect(kept).toContain("of bob");
    await hold.next(); // What was said to their move.
    expect(await all(one, room)).not.toContain("swordfish");
    expect(types(bob)).not.toContain("moved");
    await hold.next(); // To the move of the other one.
    await hold.next(); // And to their empty seat.
    expect(judge.heard.map(({ event }) => event.is)).toEqual(["start", "move", "move", "left"]);
    expect(judge.heard.at(-1)).toMatchObject({ event: { is: "left", seat: 0, why: "deleted" }, seats: [{ in: false }, { in: true }, { in: true }] });
    expect(judge.sent.filter(({ text }) => text.includes("swordfish"))).toHaveLength(1);
    expect(await all(one, room)).not.toMatch(/swordfish|of ann|hann/);
    expect(last(bob, "gone")).toMatchObject({ seat: 0 });
  });

  it("forgets a view of any shape", async () => {
    const deep = JSON.parse(`${"[".repeat(3000)}"of ann"${"]".repeat(3000)}`);
    server(() => ({ state: 1, views: { 0: deep, 1: "of bob", 2: "of cat" }, turn: { n: 1, seats: [1] } }));
    const one = await game({ ...NIM, seats: { least: 3, most: 3 } });
    await players(one, ["cat"]);
    const room = await inApp(one, async (_, object) => ((await object.roomFromLine("nim", ["ann", "bob", "cat"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS)) as { room: string }).room);
    for (const who of ["ann", "bob", "cat"]) await connect(one, who, room);
    await settle();
    expect(await all(one, room)).toContain("of ann");
    await inRoom(one, room, (object) => object.word("forget", "0"));
    expect(await all(one, room)).not.toMatch(/hann|of ann/);
  });
});

describe("a server that fails", () => {
  const big = (bytes: number) => "x".repeat(bytes);
  const bad: [string, (asked: Asked) => unknown, string, number | null][] = [
    ["is too slow", () => Promise.reject(new Error("time")), "no_answer", null],
    ["breaks", () => new Response("no", { status: 500 }), "status", 500],
    ["says too much", () => new Response(big(200_000)), "too_large", 200],
    ["sends no JSON", () => new Response("<html>"), "not_json", 200],
    ["leaves out a view", (asked) => ({ ...nim(asked), views: { 0: {} } }), "views", 200],
    ["has a large state", (asked) => ({ ...nim(asked), state: big(32_768) }), "state", 200],
    ["has a large view", (asked) => ({ ...nim(asked), views: { 0: 1, 1: big(8192) } }), "views", 200],
    ["counts down", (asked) => ({ ...nim(asked), turn: { n: 0, seats: [1] } }), "turn.n", 200],
    ["gives a turn to nobody's seat", (asked) => ({ ...nim(asked), turn: { n: 2, seats: [5] } }), "turn.seats", 200],
    ["forgets a seat", (asked) => ({ ...nim(asked), result: [{ seat: 0, place: 1 }] }), "result", 200],
  ];
  it.each(bad)("refuses the move when the server %s, and the match goes on", async (_, answer, because, status) => {
    const judge = server();
    const { game: one, room, ann, bob } = await live();
    judge.answer = answer;
    at(10 * SECOND);
    await take(ann, 2);
    expect(judge.checks).toBe(1);
    expect(types(ann).at(-1)).toBe("view"); // Nothing yet: it's asked once more.
    expect((await hookIn(one)).rules_fault).toEqual({ at: new Date(start + 10 * SECOND).toISOString(), because, status });
    at(11 * SECOND);
    await ring(one, room);
    expect(last(ann)).toEqual({ type: "no", id, reason: "rules_failed" });
    expect([judge.heard.length, types(ann).includes("paused"), (await stateIn(one, room)).turn_ends]).toEqual([3, false, start + 61 * SECOND]);
    judge.answer = nim;
    await take(ann, 2);
    expect(last(bob)).toMatchObject({ type: "view", step: 2, view: { left: 5 }, to_move: [1] });
  });

  it("does not save whoever loses", async () => {
    const judge = server(({ event }) => (event.is === "move" ? new Response(null, { status: 500 }) : event.is === "start" ? { state: 1, view: 1, turn: { n: 1, seats: [0] } } : { view: 1, result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] }));
    const { game: one, room, ann } = await live();
    at(59 * SECOND);
    await take(ann, 1);
    at(60 * SECOND);
    await ring(one, room);
    expect(last(ann)).toMatchObject({ type: "no", reason: "rules_failed" });
    at(61 * SECOND);
    await ring(one, room);
    expect(judge.heard.at(-1)!.event).toEqual({ is: "time_up", seats: [0] });
    expect(last(ann)).toMatchObject({ type: "ended", why: "result", ratings: [{ seat: 0, change: -20 }, { seat: 1, change: 20 }] });
  });

  it("ends the match for nobody after 5 tries of what is no move", async () => {
    const judge = server(() => ({ no: "never" }));
    const { game: one, room, ann } = await live();
    for (let i = 1; i <= 4; i++) {
      expect([judge.heard.length, types(ann).includes("ended")]).toEqual([i, false]);
      at(i * SECOND);
      await ring(one, room);
    }
    expect(judge.heard).toHaveLength(5);
    expect(last(ann)).toMatchObject({ type: "ended", why: "rules_failed", counts: false, result: null });
    expect(await inApp(one, (store) => store.all("SELECT * FROM rating"))).toEqual([]);
    expect((await hookIn(one)).rules_fault).toMatchObject({ because: "no" });
  });

  it("holds the match still while it is down, and goes on when it is back", async () => {
    const judge = server();
    const { game: one, room, ann, bob } = await live();
    judge.there = false;
    at(50 * SECOND);
    await take(ann, 3);
    expect([last(ann), last(bob)]).toEqual([{ type: "paused" }, { type: "paused" }]);
    const alarm = () => inRoom(one, room, async (_, state) => ((await state.storage.getAlarm())! - start) / SECOND);
    for (const [now, next] of [[51, 53], [53, 57], [57, 62], [62, 67]] as const) {
      at(now * SECOND);
      await ring(one, room);
      expect(await alarm()).toBe(next);
    }
    expect(types(ann).filter((type) => type === "paused")).toHaveLength(1);
    judge.there = true;
    at(67 * SECOND);
    await ring(one, room);
    expect(last(bob)).toMatchObject({ type: "view", view: { left: 4 }, to_move: [1], turn_ends_at: start + 127 * SECOND });
    // And when it does not come back.
    judge.there = false;
    at(70 * SECOND);
    await take(bob, 1);
    at(130 * SECOND);
    await ring(one, room);
    expect(last(ann)).toMatchObject({ type: "ended", why: "rules_failed", counts: false });
  });

  it("refuses a move that takes the whole server down, and does not end the match for nobody", async () => {
    const judge = server((asked) => {
      if (asked.event.is !== "move") return nim(asked);
      judge.there = false; // It crashed, and starts again.
      throw new Error("down");
    });
    const { game: one, room, ann } = await live();
    at(10 * SECOND);
    await take(ann, 2);
    expect(last(ann)).toEqual({ type: "paused" });
    // Still down: the move isn't sent again.
    at(11 * SECOND);
    await ring(one, room);
    expect(judge.heard).toHaveLength(2);
    for (const now of [13, 17, 22, 27]) {
      judge.there = true;
      at(now * SECOND);
      await ring(one, room);
    }
    expect(judge.heard.length).toBeLessThanOrEqual(4);
    expect(ann.heard).toContainEqual({ type: "no", id, reason: "rules_failed" });
    expect(types(ann)).not.toContain("ended");
    expect((await stateIn(one, room)).turn_ends).not.toBeNull();
  });

  it("holds a match over days still for up to 3 days", async () => {
    const judge = server();
    const { game: one, room } = await long();
    const ann = await connect(one, "ann", room);
    judge.there = false;
    at(HOUR);
    await take(ann, 3);
    const remind = vi.spyOn(AppObject.prototype, "roomRemind");
    for (const [now, next] of [[60, 360], [360, 1260], [1260, 2160]] as const) {
      at(HOUR + now * SECOND);
      await ring(one, room);
      expect((await stateIn(one, room)).rules.next).toBe(start + HOUR + next * SECOND);
    }
    at(2 * DAY);
    await ring(one, room);
    expect((await stateIn(one, room)).phase).toBe("running");
    expect(remind).not.toHaveBeenCalled(); // They moved, so nobody asks them to.
    judge.there = true;
    at(2 * DAY + 900 * SECOND);
    await ring(one, room);
    const [, bob] = [await settle(60), await connect(one, "bob", room)];
    expect(bob.heard[0]).toMatchObject({ to_move: [1], turn_ends_at: start + 3 * DAY + 900 * SECOND });
    judge.there = false;
    await take(bob, 1);
    at(5 * DAY + 901 * SECOND);
    await ring(one, room);
    await settle(60);
    expect(JSON.parse((await roomIn(one, room))!.outcome_json)).toMatchObject({ why: "rules_failed", counts: false }); // Bob is not connected any more.
  });

  it("tells the app about the newest failure, once a minute", async () => {
    const judge = server();
    const { game: one, room, ann } = await live();
    const told = vi.spyOn(AppObject.prototype, "rulesFailed");
    judge.answer = () => new Response(null, { status: 500 });
    await take(ann, 1);
    judge.there = false;
    for (let now = 5; now <= 55; now += 5) (at(now * SECOND), await ring(one, room));
    expect(told).toHaveBeenCalledTimes(1);
    judge.there = true;
    judge.answer = () => new Response("<html>");
    at(60 * SECOND);
    await ring(one, room);
    at(62 * SECOND);
    await take(ann, 1);
    expect([told.mock.calls.length, (await hookIn(one)).rules_fault!.because]).toEqual([2, "not_json"]);
  });
});

describe("the webhook", () => {
  it("can be off, removed or somewhere else during a match", async () => {
    const judge = server();
    const { game: one, room, ann, bob } = await live({ ...NIM, turn_seconds: 600 });
    const { id: hook } = await hookIn(one);
    const save = (more: object) => inApp(one, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false, ...more }, LOTS));
    await save({ id: hook, off: true });
    at(62 * SECOND); // The room knows an address for a minute.
    await take(ann, 1);
    expect([last(ann), judge.heard.length]).toEqual([{ type: "paused" }, 1]);
    await save({ id: hook, url: "https://rules.example/moved" });
    at(63 * SECOND);
    await ring(one, room);
    expect([last(bob).view.left, judge.sent.at(-1)!.url]).toEqual([6, "https://rules.example/moved"]);
    await inApp(one, (_, object) => object.removeWebhook(hook));
    at(125 * SECOND);
    await take(bob, 1);
    expect([last(bob), judge.heard.length]).toEqual([{ type: "paused" }, 2]);
    await save({}); // Another one takes over.
    at(126 * SECOND);
    await ring(one, room);
    expect(last(ann)).toMatchObject({ type: "view", view: { left: 5 } });
  });

  it("is not asked while the app is closed for a while", async () => {
    const judge = server();
    const { game: one, room, ann } = await live({ ...NIM, turn_seconds: 600 });
    const status = (to: string) => env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(to, one.app.id).run();
    await status("suspended");
    at(2 * MINUTE);
    await take(ann, 1);
    expect([last(ann), judge.heard.length]).toEqual([{ type: "paused" }, 1]);
    await status("live");
    at(2 * MINUTE + SECOND);
    await ring(one, room);
    expect(last(ann)).toMatchObject({ type: "view", view: { left: 6 } });
  });

  it("has to be there before any room of the kind is made", async () => {
    server();
    const missing = { refused: "rules_missing" };
    for (const hook of [null, { off: true }]) {
      const one = await game(NIM, hook);
      expect(await inApp(one, (_, object) => object.makeRoom("ann", { kind: "nim" }, "k", LOTS))).toMatchObject(missing);
      expect(await inApp(one, (_, object) => object.serverRoom({ key: "one", kind: "nim", players: ["ann", "bob"] }, LOTS))).toMatchObject(missing);
      expect((await wait(one, "ann", "nim")).body).toMatchObject(missing);
      expect(await inApp(one, (_, object) => object.roomFromLine("nim", ["ann", "bob"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS))).toMatchObject({ full: missing });
      expect(await inApp(one, (store) => store.all("SELECT * FROM room"))).toEqual([]);
    }
  });

  it("has to be there for a match of a tournament, which the walkover of the rules decides", async () => {
    vi.useRealTimers();
    const judge = server();
    const { matchmaking: _, ladder: _ladder, ...kind } = NIM;
    const cup = { key: "cup", title: "Cup", kind: "knockout", starts: new Date(START).toISOString(), sign_up_minutes: 240, from: "signed_in", least: 2, round_minutes: 30, room: "nim" };
    const one = await cupGame([cup], { rooms: [kind] });
    const id = await inApp(one, async (store, object) => (enterCup(store, ["ann", "bob"]), signUp(object, ["ann", "bob"])));
    const join = (who: string) => inApp(one, (_, object) => object.joinRoom(by(who).holder, { match: `${id}:1-1` }, LOTS)) as Promise<any>;
    await inApp(one, (store) => to(store, START));
    expect(await join("ann")).toMatchObject({ refused: "rules_missing" });
    await inApp(one, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false }, LOTS));
    const { room } = await join("ann");
    await join("bob");
    const [ann, bob] = [await connect(one, "ann", room), await connect(one, "bob", room)];
    await settle(60);
    expect(judge.heard[0]).toMatchObject({ data: null, event: { is: "start" } });
    await say(bob, { leave: true });
    await settle(60);
    expect(last(ann)).toMatchObject({ type: "ended", why: "walkover", counts: true });
    const [match] = await inApp(one, (store) => matches(store));
    expect([match!.how, match!.won === 1 ? match!.a : match!.b]).toEqual(["played", "ann"]);
  });
});

it("keeps nothing of the server's state after the end, however the match ends", async () => {
  server();
  const { game: one, room, ann } = await live();
  const state = () => inRoom(one, room, (_, { storage }) => storage.sql.exec("SELECT state_json FROM rules").one().state_json);
  expect(await state()).toContain("left");
  await say(ann, { leave: true });
  expect([(await stateIn(one, room)).phase, await state()]).toEqual(["ended", null]);
});

it("asks on after an alarm that found nothing to do", async () => {
  const judge = server();
  const { game: one, room, ann, bob } = await live();
  at(SECOND);
  await ring(one, room);
  await take(ann, 1);
  expect([judge.heard.length, last(bob).view]).toEqual([2, { left: 6, secret: "one" }]);
});

it("does not set its alarm again for each question", async () => {
  server();
  const { game: one, room, ann, bob } = await live({ ...NIM, turn_seconds: 600 });
  const set = await inRoom(one, room, (_, state) => vi.spyOn(state.storage, "setAlarm"));
  for (let i = 0; i < 6; i++) (at((1 + i) * SECOND), await take(i % 2 ? bob : ann, i < 5 ? 1 : 9));
  expect(set.mock.calls.length).toBeLessThan(2);
});

describe("a match over days", () => {
  const TEXTS = { messages: { templates: [{ key: "turn", on: "room", of: "your_turn", title: "Your turn", text: "In {title}." }, { key: "soon", on: "room", of: "turn_ends", title: "It ends soon", text: "In {title}.", hours_before: 3 }], push: null } };
  const inbox = (game: Game, player: string) => inApp(game, (store) => store.all<{ what: string }>("SELECT data_json ->> '$.what' AS what FROM inbox WHERE player = ? ORDER BY id", numberOf(store, player)).map(({ what }) => what));
  const rooms = (game: Game, player: string) => inApp(game, (_, object) => (object.listRooms(player) as { rooms: any[] }).rooms);
  const rung = (turn: { mock: { calls: unknown[][] } }) => turn.mock.calls.flatMap(([, , seats]) => seats as number[]);

  it("tells each new turn once, shows it in the lists, and begins without anybody there", async () => {
    server();
    const turn = vi.spyOn(AppObject.prototype, "roomTurn");
    const { game: one, room } = await long({}, TEXTS);
    expect([rung(turn), await inbox(one, "ann"), await inbox(one, "bob")]).toEqual([[0], ["your_turn"], []]);
    expect(await rooms(one, "ann")).toMatchObject([{ room, state: "running", seat: 0, to_move: [0], your_turn: true, turn_ends_at: new Date(start + DAY).toISOString() }]);
    expect(await rooms(one, "bob")).toMatchObject([{ your_turn: false }]);
    const ann = await connect(one, "ann", room);
    expect(await inbox(one, "ann")).toEqual([]);
    turn.mockClear();
    await take(ann, 9); // Refused: it is still the same turn.
    expect(turn).not.toHaveBeenCalled();
    at(HOUR);
    await take(ann, 1);
    await settle();
    expect([rung(turn), await inbox(one, "bob")]).toEqual([[1], ["your_turn"]]);
    expect(await rooms(one, "bob")).toMatchObject([{ your_turn: true, turn_ends_at: new Date(start + DAY + HOUR).toISOString() }]);
    // Own turns come first, also before a newer match.
    at(2 * HOUR);
    await inApp(one, (_, object) => object.serverRoom({ key: "two", kind: "nim", players: ["ann", "bob"] }, budgetOf(1e6)));
    await settle(100);
    expect((await rooms(one, "bob")).map(({ your_turn }) => your_turn)).toEqual([true, false]);
    expect((await rooms(one, "ann")).map(({ your_turn }) => your_turn)).toEqual([true, false]);
  });

  it("rings nobody twice for one turn", async () => {
    // Both may move in the first turn. After the move of one the other one still has it.
    server(({ event }) => ({ state: 1, view: 1, turn: event.is === "start" ? { n: 1, seats: [0, 1] } : { n: 1, seats: [1] } }));
    const turn = vi.spyOn(AppObject.prototype, "roomTurn");
    const { game: one, room } = await long({}, TEXTS);
    expect(rung(turn)).toEqual([0, 1]);
    const ann = await connect(one, "ann", room);
    await take(ann, 1);
    await settle();
    expect(rung(turn)).toEqual([0, 1]);
    expect(await rooms(one, "ann")).toMatchObject([{ to_move: [1], your_turn: false }]);
  });

  it("reminds before an end that moved, and the list has the new end", async () => {
    const judge = server();
    const { game: one, room } = await long({}, TEXTS);
    const ann = await connect(one, "ann", room);
    judge.there = false;
    at(HOUR);
    await take(ann, 9);
    ann.socket!.close(1000);
    await settle();
    judge.there = true;
    at(7 * HOUR);
    await ring(one, room); // The move is refused, after 6 hours.
    await settle(60);
    expect(await rooms(one, "ann")).toMatchObject([{ your_turn: true, turn_ends_at: new Date(start + 30 * HOUR).toISOString() }]);
    at(21 * HOUR); // 3 hours before the end that it had.
    await ring(one, room);
    expect(await inbox(one, "ann")).toEqual([]);
    at(27 * HOUR);
    await ring(one, room);
    expect(await inbox(one, "ann")).toEqual(["turn_ends"]);
    at(30 * HOUR);
    await ring(one, room);
    await settle(60);
    expect(JSON.parse((await roomIn(one, room))!.outcome_json)).toMatchObject({ why: "walkover", counts: true });
  });
});

describe("what a result is worth", () => {
  const counts = { counts_as: { won: "win" } };
  const more = { goals: [{ key: "real", title: "Real", steps: [{ on: "win", count: 1 }] }], currencies: [{ key: "coins", title: "Coins", earn: [{ on: "win", each: 5 }] }] };
  const worth = (game: Game) => inApp(game, (store) => [store.all("SELECT 1 FROM progress WHERE done IS NOT NULL").length, store.all<{ amount: number }>("SELECT amount FROM balance WHERE amount > 0").map(({ amount }) => amount), store.all("SELECT 1 FROM rating").length]);

  it("counts as said by the server", async () => {
    server();
    const one = await newGame({ rooms: [{ ...NIM, ...counts }], ...more });
    await players(one, ["ann", "bob"]);
    await inApp(one, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false }, LOTS));
    const { one: ann, other: bob } = await pair(one, ["ann", "bob"], "nim");
    for (const [who, n] of [[ann, 3], [bob, 3], [ann, 1]] as const) await take(who, n);
    await settle();
    expect(last(ann)).toMatchObject({ type: "ended", ratings: [{ seat: 0, rating: 1020 }, { seat: 1, rating: 980 }] });
    expect(await worth(one)).toEqual([1, [5], 2]);
    // Players start such a match by themselves, so it counts without a line: many of them must not push out what the server sent.
    const { events, today } = await inApp(one, (_, object) => object.events());
    expect(events).toEqual([]);
    expect(today.events).toEqual({ n: expect.any(Number), listed: 0, why: ["match"] });
  });

  it("is not trusted when the games agreed, whatever the kind says by then", async () => {
    server();
    const one = await newGame({ rooms: [{ ...DUEL, ...counts }], ...more });
    await players(one, ["ann", "bob"]);
    await inApp(one, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false }, LOTS));
    const { one: ann, other: bob } = await pair(one);
    expect(await inApp(one, (_, object) => object.saveSetup(setup.parse({ rooms: [{ ...NIM, ...counts, key: "duel" }] }) as never, LOTS))).toMatchObject({ saved: true });
    at(5 * SECOND);
    await say(ann, WIN);
    await say(bob, WIN);
    await settle();
    expect(last(ann)).toMatchObject({ type: "ended", why: "result", result: WIN.result });
    expect(last(ann)).not.toHaveProperty("ratings");
    expect(await worth(one)).toEqual([0, [], 0]);
  });
});

/** The rules of the same game as a file. The room asks this copy of them, and never the server. */
const CODE = `export default ${nim}`;
const upload = (game: Game, code = CODE) => inApp(game, (_, object) => object.saveModule(code, { judge: true, room: false, rules: null }, LOTS));
/** A match that begins with the module, while the webhook would answer everything wrong. */
async function judged(code = CODE, kind: object = NIM) {
  const judge = server(() => ({ void: "wrong_judge" }));
  const one = await game(kind);
  await upload(one, code);
  const { room, one: ann, other: bob } = await pair(one, ["ann", "bob"], "nim");
  await settle(60);
  return { judge, game: one, room, ann, bob };
}
const moduleIn = (game: Game) => inApp(game, (_, object) => object.rulesModule());
/** The code that a room keeps, or null. */
const kept = (game: Game, room: string) =>
  inRoom(game, room, (_, { storage }) => (storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'module'").toArray().length ? (storage.sql.exec<{ code: string }>("SELECT code FROM module").toArray()[0]?.code ?? null) : null));
describe("a module in place of the server", () => {
  it("judges a match as the server does, line by line", async () => {
    const play = async (ann: Opened, bob: Opened) => {
      const views = () => ann.heard.filter(({ type }) => type === "view").length;
      for (const [one, n] of [[ann, 3], [bob, 3], [ann, 1]] as const) {
        const before = views();
        await take(one, n);
        await until(() => views() > before);
      }
      await until(() => last(bob).type === "ended");
      return [ann, bob].map(({ heard }) => heard.filter(({ type }) => type !== "hello" && type !== "here"));
    };
    id = 0;
    server();
    const asked = await live();
    const theirs = await play(asked.ann, asked.bob);
    id = 0;
    const { judge, game: one, room, ann, bob } = await judged();
    expect(await play(ann, bob)).toEqual(theirs);
    expect(judge.sent).toEqual([]);
    expect(await kept(one, room)).toBe(null); // Only a match that runs needs it.
  });

  it("needs no webhook, and is refused where the copy can't run one", async () => {
    server();
    const one = await game(NIM, null);
    const make = (key: string) => inApp(one, (_, object) => object.makeRoom("ann", { kind: "nim" }, key, LOTS));
    expect(await make("a")).toMatchObject({ refused: "rules_missing" });
    await upload(one);
    expect(await make("b")).toHaveProperty("room");
    await inApp(one, (store) => void (store.loader = false));
    expect(await make("c")).toMatchObject({ refused: "rules_missing" });
  });

  it("keeps the version that the match began with, after another one, after none and after the object stopped", async () => {
    const { judge, game: one, room, ann, bob } = await judged();
    await upload(one, 'export default () => ({ void: "new_rules" });');
    await take(ann, 3);
    await until(() => last(bob).step === 2);
    await inApp(one, (_, object) => object.dropModule());
    await evictDurableObject(liveRoom(env, one.app, room));
    const [again, other] = [await connect(one, "ann", room), await connect(one, "bob", room)];
    await take(other, 3);
    await until(() => last(again).step === 3);
    expect(last(again)).toMatchObject({ view: { left: 1, secret: "zero" } });
    expect([await kept(one, room), judge.sent]).toEqual([CODE, []]);
  });

  it("leaves a match alone that began with the webhook", async () => {
    const judge = server();
    const { game: one, room, ann, bob } = await live();
    await upload(one, 'export default () => ({ void: "new_rules" });');
    await take(ann, 3);
    expect([last(bob).view.left, judge.heard.length, await kept(one, room)]).toEqual([4, 2, null]);
  });

  it("gets the module again when the answer to the start was lost", async () => {
    const real = AppObject.prototype.roomStarts;
    vi.spyOn(AppObject.prototype, "roomStarts").mockImplementationOnce(function (this: AppObject, ...args) {
      real.apply(this, args);
      throw new Error("lost");
    });
    const { game: one, room, ann } = await judged();
    at(30 * SECOND);
    await ring(one, room);
    await until(() => last(ann).type === "view");
    expect([last(ann).view.left, await kept(one, room)]).toEqual([7, CODE]);
  });

  it("refuses a move on which it throws, and says that to the developer without a word of it", async () => {
    const { game: one, room, ann, bob } = await judged(`const nim = ${nim}; export default (asked) => { if (asked.event.move?.take === 2) throw new Error("swordfish"); return nim(asked); }`);
    const told = vi.spyOn(AppObject.prototype, "moduleFailed");
    await take(ann, 2);
    await until(() => told.mock.calls.length);
    expect((await moduleIn(one))!.fault).toEqual({ because: "threw", at: new Date(start).toISOString() });
    at(SECOND);
    await ring(one, room);
    await until(() => last(ann).type === "no");
    expect(last(ann)).toEqual({ type: "no", id, reason: "rules_failed" });
    await take(ann, 3);
    await until(() => last(bob).step === 2);
    expect(await all(one, room)).not.toContain("swordfish");
    expect(JSON.stringify(await moduleIn(one))).not.toMatch(/swordfish|asked/);
  });

  it("ends the match for nobody when it throws on the start, and keeps no code", async () => {
    const { game: one, room, ann } = await judged('export default () => { throw new Error("x"); }');
    for (let i = 1; i <= 5 && last(ann).type !== "ended"; i++) {
      at(i * SECOND);
      await ring(one, room);
      await settle(60);
    }
    expect(last(ann)).toMatchObject({ type: "ended", why: "rules_failed", counts: false });
    expect(await kept(one, room)).toBe(null);
  });

  it("holds the match still when the copy can't run it any more, and ends it for nobody", async () => {
    const { game: one, room, ann } = await judged();
    const loader = await inRoom(one, room, (object) => {
      const given = (object as unknown as { env: Env }).env;
      (object as unknown as { env: Env }).env = { ...given, LOADER: undefined };
      return given;
    });
    await take(ann, 1);
    await settle(60);
    expect(last(ann)).toEqual({ type: "paused" });
    await inRoom(one, room, (object) => void ((object as unknown as { env: Env }).env = loader));
    at(5 * SECOND);
    await ring(one, room);
    await until(() => last(ann).type === "view");
    expect(last(ann).view.left).toBe(6);
  });

  it.each([["leaves", { leave: true }], ["is called off by the rules", { move: { take: "stop" } }]])("forgets the code when somebody %s", async (_, message: object) => {
    const { game: one, room, ann, bob } = await judged(`const nim = ${nim}; export default (asked) => (asked.event.move?.take === "stop" ? { void: "enough" } : nim(asked));`);
    expect(await kept(one, room)).toContain("nim");
    await say(ann, "move" in message ? { id: ++id, ...message } : message);
    await until(() => last(bob).type === "ended");
    expect(await kept(one, room)).toBe(null);
  });

  it("forgets the code of a match that ends in the step in which it starts", async () => {
    server();
    const one = await game({ ...NIM, seats: { least: 2, most: 3 }, when_left: "stop", ladder: null, matchmaking: null });
    await players(one, ["cleo"]);
    await upload(one);
    const { room } = (await inApp(one, (_, object) => object.serverRoom({ key: "one", kind: "nim", players: ["ann", "bob", "cleo"] }, LOTS))) as { room: string };
    const [ann] = [await connect(one, "ann", room), await connect(one, "bob", room)];
    for (let i = 1; i <= 20 && last(ann).type !== "ended"; i++) {
      at(i * MINUTE);
      await ring(one, room).catch(() => {});
    }
    expect(last(ann)).toMatchObject({ type: "ended", why: "stopped" });
    expect(await kept(one, room)).toBe(null);
  });

  it("is no reason for a spending limit to end or hold a match that runs", async () => {
    const report = vi.spyOn(AppObject.prototype, "roomReport").mockResolvedValue("limit");
    const { game: one, room } = await judged(CODE, { ...DAYS, turn_seconds: 10 * 86_400 });
    at(DAY + HOUR); // Once a day the room says that it goes on.
    const [ann, bob] = [await connect(one, "ann", room), await connect(one, "bob", room)];
    await take(ann, 1);
    await until(() => report.mock.calls.length);
    await take(bob, 1);
    await until(() => last(ann).step === 3);
    expect(types(ann)).not.toContain("ended");
  });

  it("is asked nothing about who plays", async () => {
    // It gives back the whole question as the view, so a player's phone has it.
    const { game: one, ann } = await judged("export default (asked) => ({ state: 1, view: asked, turn: { n: asked.step, seats: [0] } });");
    const { view } = last(ann, "view");
    expect(view).toMatchObject({ type: "room.move", event: { is: "start" }, data: null });
    const names = (last(ann, "hello").seats as { player: string; label: string }[]).flatMap(({ player, label }) => [player, label]);
    for (const name of [...names, "ann", "bob", one.app.id].filter(Boolean)) expect(JSON.stringify(view)).not.toContain(name);
  });
});
