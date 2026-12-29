import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { MODULE_ROOM_GAME } from "../worker/guide";
import { moduleRoom } from "../worker/live";
import { closeOnline } from "../worker/online";
import { ticketIn } from "../worker/module-ticket";
import { MODULE_ROOMS } from "../worker/numbers";
import { eraseByProof } from "../worker/players";
import type { Json } from "../worker/schemas";
import { Person, SITE, api, liveApp, madeStudio, worker } from "./agent";
import { appNow, limitRows, room as roomOf } from "./room";
import { heldBack, turns } from "./wait";

/*
 * Module rooms from end to end: the calls of a developer's server, the lines of the players, the app, the room and a real module. Only the developer's server that takes the results is pretended.
 * The numbers are the promises of such a room. The parts alone: module-room.test.ts, module-room-deletion.test.ts and module-room-tickets.test.ts. All names are made up.
 */

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const PAGE = "https://game.example";
const RESULTS = "https://game.example/results";
const CLOSE = { moved: 4403, over: 4402, noisy: 4404, old: 4405 };

/** What reached the developer's server, and how it answers. */
let posts: { id: string; type: string; data: { room: string; kind: string; n: number; result: any } }[] = [];
let server: () => number | Promise<number>;
let start = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + DAY + 12 * HOUR) }); // The noon of tomorrow, so that no alarm goes off by itself.
  [posts, server] = [[], () => 200];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input) !== RESULTS) return real(input, init);
    posts.push(JSON.parse(init!.body as string));
    return new Response(null, { status: await server() });
  });
});
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const at = (ms: number) => vi.setSystemTime(start + ms);
/** Waits until something is so. The test then says what is missing. */
const until = async (so: () => unknown) => {
  for (let i = 0; i < 1500 && !(await so()); i++) await turns(5);
};

/**
 * Does what it is told, and writes down what it heard. `does` in a message or in the data of a ticket: what this event does. `plan`: what later events do, by their name.
 * With `playing`, a match that began with other rules can't go on.
 */
const PUPPET = (rules: string) => `
export const rules = ${JSON.stringify(rules)};
const failed = {};
export async function room(event, state, now) {
  const s = state ?? { id: event.data.id, rules, log: [], plan: event.data.plan ?? {}, playing: false };
  if (event.is === "asks") return { state, reply: s };
  if (s.rules !== rules && s.playing) return { state: null };
  const said = event.what ?? event.data ?? {};
  const does = { ...s.plan[event.is], ...said.does };
  if (does.wait) await new Promise((done) => setTimeout(done, does.wait));
  const key = [s.id, event.is, event.who, said.tag].join();
  if (does.fails && (failed[key] = (failed[key] ?? 0) + 1) <= does.fails) throw new Error("swordfish");
  s.log.push([[event.is, event.who, said.tag].filter(Boolean).join(" "), now]);
  Object.assign(s.plan, said.plan);
  if (does.play) s.playing = true;
  return { state: does.large ? { ...s, more: "x".repeat(does.large) } : s, ...does.answer };
}`;

let games = 0;
type Game = Awaited<ReturnType<typeof newGame>>;
async function newGame(code: string, more: object = {}, kind: object = {}) {
  const workspace = `whole-${++games}`;
  const actor = { user: `owner of ${workspace}`, workspace, role: "owner" as const };
  await madeStudio(workspace);
  const game = { ...(await liveApp(actor, { name: `Nest ${games}` })), email: `owner-of-${workspace}@made.test` };
  for (const [method, path, body] of [["PUT", "/rules-module", code], ["POST", "/webhooks", { url: RESULTS, events: ["room.result"] }], ["POST", "/setup", { module_rooms: [{ key: "duel", title: "Duel", close: CLOSE, ...kind }], ...more }]] as const)
    expect([path, (await call(game, method, path, body)).status]).toEqual([path, 200]);
  return game;
}
async function call({ secret }: { secret: string }, method: string, path: string, body?: unknown) {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: body === undefined || typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, retry: res.headers.get("Retry-After"), body: (await res.json()) as any };
}
/** A room for these players, with a ticket for each. */
async function make(game: Game, key: string, players: string[], { data, rules = "1" }: { data?: Json; rules?: string } = {}) {
  const { status, body } = await call(game, "POST", "/module-rooms", { key, kind: "duel", data: data ?? { id: `${game.app.id} ${key}`, players }, players: players.map((player) => ({ player, rules, origins: [PAGE] })) });
  expect([key, status, body]).toEqual([key, 200, expect.objectContaining({ room: key, duplicate: false })]);
  return body.tickets as Record<string, string>;
}
const ticketFor = (game: Game, key: string, player: string, more: object = {}) => call(game, "POST", `/module-rooms/${key}/tickets`, { player, rules: "1", origins: [PAGE], ...more });
type Line = { socket: WebSocket; heard: any[]; closed: number[]; say: (what: Json) => void };
/** Connects as the page of the game does. */
async function connect(ticket: string, origin = PAGE): Promise<Line> {
  const res = await worker(`${SITE}/v1/module-rooms/connect`, { headers: { Upgrade: "websocket", Origin: origin, "Sec-WebSocket-Protocol": `scoreroost, ${ticket}` } });
  expect([res.status, res.headers.get("Sec-WebSocket-Protocol")]).toEqual([101, "scoreroost"]);
  const socket = res.webSocket!;
  const line: Line = { socket, heard: [], closed: [], say: (what) => socket.send(JSON.stringify(what)) };
  socket.addEventListener("message", ({ data }) => void line.heard.push(data === "pong" ? data : JSON.parse(String(data))));
  socket.addEventListener("close", ({ code }) => void line.closed.push(code));
  socket.accept();
  return line;
}
/** The code that a ticket closes with, or "open" when it is let in. */
async function dials(ticket: string) {
  const line = await connect(ticket);
  for (let i = 0; i < 20 && !line.closed.length; i++) await turns(5);
  return line.closed[0] ?? "open";
}
const ask = (game: Game, key: string) => call(game, "POST", `/module-rooms/${key}/ask`, { what: {} });
/** What the module of a room has heard, without the moments. */
const log = async (game: Game, key: string) => ((await ask(game, key)).body.reply?.log ?? []).map(([is]: [string]) => is) as string[];
async function hears(game: Game, key: string, all: string[]) {
  await until(async () => (await log(game, key)).length >= all.length);
  await turns(15);
  expect(await log(game, key)).toEqual(all);
}
const object = (ticket: string) => moduleRoom(env, ticketIn(`scoreroost, ${ticket}`)!.place);
/** The clock of the room, or of the app. */
const ring = async (ticket: string) => (await runDurableObjectAlarm(object(ticket)), await turns(25));
const appRings = async ({ app }: Game) => (await runDurableObjectAlarm(appObject(env, app)), await turns(25));
const counts = ({ app }: Game) => runInDurableObject(appObject(env, app), (one) => one.moduleRooms());
const isEmpty = (ticket: string) => runInDurableObject(object(ticket), (_, { storage }) => !storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'self'").toArray().length);
const guests = ({ app }: Game) => runInDurableObject(appObject(env, app), ({ store }) => store.all<{ who: string }>("SELECT who FROM module_guest").map(({ who }) => who));

/** Two players in a game of the guide. `wins`: this one finds the number, with the hints that both get. */
async function duel(game: Game, key: string, players: [string, string]) {
  const tickets = await make(game, key, players);
  const lines = Object.fromEntries(await Promise.all(players.map(async (who) => [who, await connect(tickets[who]!)]))) as Record<string, Line>;
  const last = (who: string) => lines[who]!.heard.findLast(({ type }) => type === "view");
  await until(() => players.every((who) => last(who)?.playing));
  const wins = async (who: string) => {
    for (let [low, high] = [1, 100]; ; ) {
      const seen = last(who);
      const mine = players[seen.turn] === who;
      const guess = mine ? Math.floor((low + high) / 2) : 1; // The other one only passes the turn on, if 1 is not the number.
      const now = seen.guesses.length;
      lines[players[seen.turn]!]!.say({ guess });
      await until(() => last(who) !== seen);
      const { hint } = last(who).guesses.at(-1);
      expect(last(who).guesses.length, "a turn").toBe(Math.min(now + 1, 20));
      if (hint === "right") return players[seen.turn]!;
      if (mine) hint === "higher" ? (low = guess + 1) : (high = guess - 1);
    }
  };
  const again = async () => {
    const seen = last(players[0]);
    for (const who of players) lines[who]!.say({ again: true });
    await until(() => last(players[0]) !== seen && last(players[1]).playing);
  };
  return { tickets, lines, last, wins, again };
}

it("one module runs several kinds, and hears of which kind each room is", async () => {
  const game = await newGame("export const room = (event, state) => (event.is === 'asks' ? { state, reply: state } : { state: state ?? event });");
  expect((await call(game, "POST", "/setup", { module_rooms: [{ key: "party", title: "Party" }] })).status).toBe(200);
  for (const kind of ["duel", "party"]) {
    expect((await call(game, "POST", "/module-rooms", { key: `a-${kind}`, kind, data: { level: 4 }, players: [] })).status).toBe(200);
    expect((await ask(game, `a-${kind}`)).body.reply).toEqual({ is: "open", kind, data: { level: 4 } });
  }
});

describe("a module room keeps its promise", () => {
  it("1: one event after the other, each with the moment of its arrival, also behind a slow answer and at a second try", async () => {
    const game = await newGame(PUPPET("1"));
    const tickets = await make(game, "one", ["ann", "bob"], { data: { id: "first", plan: { away: { fails: 1 } } } });
    const [ann, bob] = [await connect(tickets.ann!), await connect(tickets.bob!)];
    await hears(game, "one", ["open", "join ann", "join bob"]);
    at(SECOND);
    ann.say({ tag: "slow", does: { wait: 300, answer: { send: [["ann", 1], ["bob", 1]] } } });
    await turns(50);
    at(2 * SECOND);
    bob.say({ tag: "behind", does: { answer: { send: [["ann", 2]] } } });
    await turns(50);
    at(9 * SECOND);
    expect([ann.heard, bob.heard]).toEqual([[], []]);
    await until(() => ann.heard.length === 2);
    expect([ann.heard, bob.heard]).toEqual([[1, 2], [1]]);
    bob.socket.close();
    await turns(100); // The first try fails.
    at(20 * SECOND);
    await ring(tickets.ann!);
    await hears(game, "one", ["open", "join ann", "join bob", "says ann slow", "says bob behind", "away bob"]);
    expect((await ask(game, "one")).body.reply.log.map(([, now]: [string, number]) => now - start)).toEqual([0, 0, 0, SECOND, 2 * SECOND, 9 * SECOND]);
  });

  it("2: we tell nobody anything, and nobody hears something before their join", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers, bob: his } = await make(game, "one", ["ann", "bob"]);
    const ann = await connect(hers!);
    await hears(game, "one", ["open", "join ann"]);
    ann.say({ tag: "slow", does: { wait: 200, answer: { send: [["bob", "too early"], ["ann", "for ann"]], result: { ann: 1 } } } });
    await turns(25);
    const bob = await connect(his!);
    await until(() => posts.length);
    await hears(game, "one", ["open", "join ann", "says ann slow", "join bob", "done"]);
    const second = await connect(hers!);
    second.say({ tag: "last" });
    await hears(game, "one", ["open", "join ann", "says ann slow", "join bob", "done", "join ann", "says ann last"]);
    expect([ann.heard, bob.heard, second.heard]).toEqual([["for ann"], [], []]);
  });

  it("3: ping gets pong by itself, also while the room sleeps, and the module hears nothing of it", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers } = await make(game, "one", ["ann"]);
    const ann = await connect(hers!);
    await hears(game, "one", ["open", "join ann"]);
    ann.socket.send("ping");
    await until(() => ann.heard.length === 1);
    await evictDurableObject(object(hers!));
    ann.socket.send("ping");
    await until(() => ann.heard.length === 2);
    expect(ann.heard).toEqual(["pong", "pong"]);
    await hears(game, "one", ["open", "join ann"]);
  });

  it("4: each close has the code of the kind, also after everything is wiped", async () => {
    const game = await newGame(PUPPET("1"), {}, { messages: 3 });
    const { ann: hers, bob: his } = await make(game, "one", ["ann", "bob"]);
    const older = await connect(hers!);
    const ann = await connect(hers!);
    await until(() => older.closed.length);
    for (let i = 0; i < 4; i++) ann.say({ tag: `${i}` });
    await until(() => ann.closed.length);
    const bob = await connect(his!);
    await hears(game, "one", ["open", "join ann", "join ann", "says ann 0", "says ann 1", "says ann 2", "away ann", "join bob"]);
    const other = (await ticketFor(game, "one", "bob", { rules: "0" })).body.ticket;
    expect([older.closed, ann.closed, await dials(other)]).toEqual([[CLOSE.moved], [CLOSE.noisy], CLOSE.old]);
    bob.say({ does: { answer: { close: [["bob", 4001]] } } });
    await until(() => bob.closed.length);
    expect(bob.closed).toEqual([4001]); // The module's own.
    const again = await connect(his!);
    await hears(game, "one", ["open", "join ann", "join ann", "says ann 0", "says ann 1", "says ann 2", "away ann", "join bob", "says bob", "join bob"]);
    expect(await call(game, "DELETE", "/module-rooms/one")).toMatchObject({ status: 200, body: { told: true } });
    await until(() => again.closed.length);
    expect([again.closed, await isEmpty(his!), await dials(his!), await dials(hers!)]).toEqual([[CLOSE.over], true, CLOSE.over, CLOSE.over]);
    expect([(await ticketFor(game, "one", "ann")).body.error, (await ask(game, "one")).body.error, await counts(game)]).toEqual(["no_module_room", "no_module_room", { open: 0, results: { waiting: 0, since: null }, fault: null }]);
  });

  it("5: only a message can be lost, and everything else is tried again in its order, for 5 minutes", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers, bob: his, cat: theirs } = await make(game, "one", ["ann", "bob", "cat"]);
    const [first, bob] = [await connect(hers!), await connect(his!)];
    first.say({ tag: "lost", does: { fails: 1 } });
    await until(() => first.closed.length);
    expect(first.closed).toEqual([1011]); // So the page knows it, and says it again.
    const ann = await connect(hers!);
    ann.say({ tag: "fine", plan: { away: { fails: 1 }, join: { fails: 1 } } });
    const all = ["open", "join ann", "join bob", "away ann", "join ann", "says ann fine"];
    await hears(game, "one", all);
    // Whom the module does not take in hears that, and nobody else does.
    expect(await dials(theirs!)).toBe(1011);
    ann.socket.close();
    await turns(100);
    bob.socket.close();
    await turns(25);
    expect((await ask(game, "one")).body.error).toBe("module_silent");
    for (const seconds of [2, 4, 8]) (at(seconds * SECOND), await ring(hers!));
    await hears(game, "one", [...all, "away ann", "away bob"]);
    // Without a good answer the match is over in the end.
    const cat = await connect((await ticketFor(game, "one", "cat")).body.ticket);
    cat.say({ plan: { away: { fails: 1000 } } });
    await hears(game, "one", [...all, "away ann", "away bob", "join cat", "says cat"]);
    cat.socket.close();
    await turns(100);
    at(MODULE_ROOMS.keep * SECOND - MINUTE);
    await ring(hers!);
    expect((await ask(game, "one")).body.error).toBe("module_silent");
    at(MODULE_ROOMS.keep * SECOND + MINUTE);
    await ring(hers!);
    await until(async () => await isEmpty(hers!));
    expect([await dials(hers!), (await ticketFor(game, "one", "cat")).body.error, posts]).toEqual([CLOSE.over, "no_module_room", []]);
    // Without a first answer there is no room at all, and the developer sees why.
    const no = await call(game, "POST", "/module-rooms", { key: "two", kind: "duel", data: { id: "two", plan: { open: { fails: 1 } } }, players: [{ player: "ann" }] });
    expect([no.status, no.body.error, no.body.tickets, (await ask(game, "two")).body.error]).toEqual([503, "module_failed", undefined, "no_module_room"]);
    await vi.waitFor(async () => expect((await call(game, "GET", "/rules-module")).body.module.fault).toMatchObject({ because: "threw" }));
  });

  it("6: after a stop, whoever has no line is away, and a second window takes over without that", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers, bob: his } = await make(game, "one", ["ann", "bob"]);
    const [ann, bob] = [await connect(hers!), await connect(his!)];
    await hears(game, "one", ["open", "join ann", "join bob"]);
    await evictDurableObject(object(hers!));
    ann.say({ does: { answer: { send: [["bob", "awake"]] } } });
    await until(() => bob.heard.length);
    const window = await connect(hers!);
    await until(() => ann.closed.length);
    window.say({ tag: "from the new one" });
    const all = ["open", "join ann", "join bob", "says ann", "join ann", "says ann from the new one"];
    await hears(game, "one", all);
    expect([ann.closed, window.closed]).toEqual([[CLOSE.moved], []]);
    await evictDurableObject(object(hers!), { webSockets: "close" });
    await hears(game, "one", [...all, "away ann", "away bob"]);
  });

  it("7: a result arrives though the webhook is down, a newer one takes its place, and it outlives the match", async () => {
    const game = await newGame(MODULE_ROOM_GAME);
    server = () => 503;
    const { tickets, lines, wins, again } = await duel(game, "one", ["ann", "bob"]);
    const score = { ann: 0, bob: 0 } as Record<string, number>;
    score[await wins("ann")]!++;
    await until(() => posts.length);
    at(5 * SECOND);
    await ring(tickets.ann!);
    await until(() => posts.length === 2);
    const { id: first } = posts[0]!;
    expect(posts).toEqual([1, 1].map((n) => ({ id: first, type: "room.result", data: { room: "one", kind: "duel", n, result: { rounds: 1, wins: { ...score } } } })));
    await until(async () => (await counts(game)).results.waiting);
    expect(await counts(game)).toMatchObject({ results: { waiting: 1, since: new Date(start).toISOString() }, fault: { because: "webhook_503" } });
    // A rematch, whose result comes while the first one is on its way.
    let answer!: (status: number) => void;
    const answered = new Promise<number>((done) => (answer = done));
    server = () => answered;
    at(MINUTE);
    await ring(tickets.ann!);
    await until(() => posts.length === 3);
    await again();
    score[await wins("bob")]!++;
    await turns(50);
    expect(posts.map(({ data }) => data.n)).toEqual([1, 1, 1]); // Never two at once.
    server = () => 503;
    answer(503);
    await until(() => posts.length === 4);
    expect(posts[3]).toMatchObject({ id: first.replace(/:1$/, ":2"), data: { n: 2, result: { rounds: 2, wins: score } } });
    // The match is over, and its result waits for 6 days.
    for (const line of Object.values(lines)) line.socket.close();
    await turns(100);
    at(6 * DAY);
    server = () => 200;
    await ring(tickets.ann!);
    await until(() => posts.length === 5);
    expect(posts[4]).toEqual(posts[3]);
  });

  it("7: a result that waits is all that is left of a match that is over", async () => {
    const game = await newGame(PUPPET("1"));
    server = () => 503;
    const { ann: hers } = await make(game, "one", ["ann"]);
    const ann = await connect(hers!);
    ann.say({ tag: "last word", does: { answer: { state: null, send: [["ann", "bye"]], result: "won" } } });
    await until(() => ann.closed.length && posts.length);
    expect([ann.heard, ann.closed]).toEqual([["bye"], [CLOSE.over]]);
    const kept = await runInDurableObject(object(hers!), (_, { storage }) => JSON.stringify(["self", "game", "event", "owed", "refused"].flatMap((table) => storage.sql.exec(`SELECT * FROM ${table}`).toArray())));
    expect(kept).not.toMatch(/last word|swordfish|\bann\b/);
    await until(async () => (await counts(game)).results.waiting);
    expect([(await ask(game, "one")).body.error, await dials(hers!), (await counts(game)).open]).toEqual(["no_module_room", CLOSE.over, 0]);
    server = () => 204;
    at(MODULE_ROOMS.owed * DAY - HOUR);
    await ring(hers!);
    await until(async () => await isEmpty(hers!));
    expect(posts.map(({ data }) => data.result)).toEqual(["won", "won"]);
    expect([await counts(game), await guests(game)]).toEqual([{ open: 0, results: { waiting: 0, since: null }, fault: null }, []]);
  });

  it("8: deleted stays deleted, and the server hears yes only when the match has heard it", async () => {
    const game = await newGame(PUPPET("1"));
    const tickets = await make(game, "one", ["ann", "bob"], { data: { id: "eight", plan: { gone: { fails: 1 } } } });
    const [ann, bob] = [await connect(tickets.ann!), await connect(tickets.bob!)];
    bob.say({ tag: "first", does: { answer: { result: { ann: 1 } } } });
    await hears(game, "one", ["open", "join ann", "join bob", "says bob first", "done"]);
    server = () => 503;
    bob.say({ tag: "second", does: { answer: { result: { ann: 2 } } } });
    await until(() => posts.length === 2);
    const erase = () => call(game, "DELETE", `/players/ann?occurred_at=${new Date(start).toISOString()}`);
    expect(await erase()).toMatchObject({ status: 503, retry: "30", body: { error: "match_not_told", deleted: true } });
    expect([ann.closed, await dials(tickets.ann!), (await ticketFor(game, "one", "ann")).body.error]).toEqual([[CLOSE.over], CLOSE.over, "player_left_room"]);
    server = () => 200;
    at(5 * SECOND);
    await ring(tickets.bob!);
    const all = ["open", "join ann", "join bob", "says bob first", "done", "says bob second", "gone ann"];
    await hears(game, "one", all);
    expect(await erase()).toMatchObject({ status: 200, body: { deleted: true, receipt: expect.any(String) } });
    expect(await erase()).toMatchObject({ status: 200, body: { deleted: false } });
    at(HOUR);
    await ring(tickets.bob!);
    await hears(game, "one", all);
    expect([posts.length, await guests(game), await dials(tickets.ann!)]).toEqual([2, ["bob"], CLOSE.over]);
    // Somebody who comes with the same ID after the deletion is new to the app. This match stays closed to them.
    expect(await dials((await ticketFor(game, "one", "ann")).body.ticket)).toBe(CLOSE.over);
    expect([bob.closed, (await ticketFor(game, "one", "bob")).status]).toEqual([[], 200]); // And bob plays on.
  });

  it("9: a match keeps the version that it began with, whatever is uploaded or removed", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers } = await make(game, "one", ["ann"]);
    const ann = await connect(hers!);
    expect((await call(game, "PUT", "/rules-module", PUPPET("2"))).body).toMatchObject({ result: "saved", module: { can: { rules: "2" } } });
    const { ann: other } = await make(game, "two", ["ann"], { rules: "2" });
    expect((await call(game, "DELETE", "/rules-module")).body).toEqual({ removed: true });
    await appRings(game);
    await evictDurableObject(object(hers!));
    ann.say({ tag: "on" });
    await hears(game, "one", ["open", "join ann", "says ann on"]);
    expect([(await ask(game, "one")).body.reply.rules, (await ask(game, "two")).body.reply.rules, ann.closed]).toEqual(["1", "2", []]);
    expect([await dials(hers!), await dials(other!), await dials((await ticketFor(game, "two", "ann")).body.ticket)]).toEqual(["open", "open", CLOSE.old]);
    expect((await call(game, "POST", "/module-rooms", { key: "three", kind: "duel", players: [] })).body.error).toBe("module_no_room");
  });

  it("10: a page plays only with the rules of the match, and with older=follow a new version takes over the open ones", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers, bob: his } = await make(game, "waits", ["ann", "bob"]);
    const { cat: theirs } = await make(game, "plays", ["cat"]);
    const [ann, cat] = [await connect(hers!), await connect(theirs!)];
    cat.say({ does: { play: true } });
    await hears(game, "plays", ["open", "join cat", "says cat"]);
    expect((await call(game, "PUT", "/rules-module?older=follow", "export default () => 1")).body.error).toBe("module_no_room");
    const upload = () => call(game, "PUT", "/rules-module?older=follow", PUPPET("2"));
    expect((await upload()).body.result).toBe("saved");
    // Whoever loads the page again before the clock of the app rings gets a ticket that fits.
    const fresh = await connect((await ticketFor(game, "waits", "ann", { rules: "2" })).body.ticket);
    await until(() => ann.closed.length);
    expect([ann.closed, await dials(his!)]).toEqual([[CLOSE.old], CLOSE.old]);
    await hears(game, "waits", ["open", "join ann", "away ann", "join ann"]);
    expect(fresh.closed).toEqual([]);
    // The new version ends the match that it can't go on with, and nobody gets a result.
    await appRings(game);
    await until(() => cat.closed.length);
    await until(async () => await isEmpty(theirs!));
    expect([cat.closed, (await ticketFor(game, "plays", "cat")).body.error, posts]).toEqual([[CLOSE.old], "no_module_room", []]);
    expect((await upload()).body.result).toBe("same");
    await appRings(game);
    await hears(game, "waits", ["open", "join ann", "away ann", "join ann"]);
  });

  it("11: a spending limit stops only new matches, and what is too large changes nothing", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers } = await make(game, "one", ["ann"]);
    const early = await connect(hers!);
    early.say({ tag: "too large", does: { large: 2_000_000 } });
    await hears(game, "one", ["open", "join ann", "away ann"]);
    expect(early.closed).toEqual([1011]);
    const ann = await connect(hers!);
    await limitRows(game.app.id, 0);
    await appRings(game);
    expect((await call(game, "POST", "/module-rooms", { key: "two", kind: "duel", players: [] })).body.error).toBe("over_budget");
    expect((await ticketFor(game, "one", "bob")).body.ticket).toMatch(/^sr_mt_/);
    ann.say({ tag: "on", does: { answer: { result: 1 } } });
    await hears(game, "one", ["open", "join ann", "away ann", "join ann", "says ann on", "done"]);
    const back = await connect((await ticketFor(game, "one", "ann")).body.ticket);
    await until(() => ann.closed.length);
    expect([ann.closed, back.closed, posts.length]).toEqual([[CLOSE.moved], [], 1]);
    expect(await call(game, "DELETE", "/module-rooms/one")).toMatchObject({ status: 200, body: { told: true } });
    await until(() => back.closed.length);
    expect(back.closed).toEqual([CLOSE.over]);
  });
});

describe("a room that is open", () => {
  const finds = (path: string, body: object, game: Game) => call(game, "PUT", path, body);
  it("stands in the way of a profile for children, also when its kind is off, until it is over", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers } = await make(game, "one", ["ann"]);
    const young = () => finds("/profile", { type: "game", name: "Nest", for_children: true }, game);
    expect((await call(game, "POST", "/setup", { module_rooms: [{ key: "duel", title: "Duel", off: true }] })).body.saved).toBe(true);
    expect(await young()).toMatchObject({ status: 409, body: { error: "not_for_children", features: ["module_rooms"] } });
    expect(await dials(hers!)).toBe("open");
    expect((await call(game, "DELETE", "/module-rooms/one")).body).toEqual({ told: true });
    expect((await young()).status).toBe(200);
  });

  it("ends after the last day of the service, and nothing of it goes out any more", async () => {
    const game = await newGame(PUPPET("1"));
    const { ann: hers, bob: his } = await make(game, "one", ["ann", "bob"]);
    const { cat: theirs } = await make(game, "two", ["cat"]);
    const [ann, cat] = [await connect(hers!), await connect(theirs!)];
    await hears(game, "one", ["open", "join ann"]);
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('last_day', ?)").bind(new Date(start).toISOString().slice(0, 10)).run();
    try {
      at(HOUR); // The last day itself is one of play.
      ann.say({ does: { answer: { result: "today" } } });
      await until(() => posts.length);
      at(DAY);
      ann.say({ does: { answer: { result: "too late" } } });
      await until(() => ann.closed.length);
      // One in which nothing happens finds out by its word of each day.
      at(2 * DAY);
      await ring(theirs!);
      await until(() => cat.closed.length);
      expect([posts.map(({ data }) => data.result), ann.closed, cat.closed, await dials(his!), await isEmpty(hers!)]).toEqual([["today"], [CLOSE.over], [CLOSE.over], CLOSE.over, true]);
    } finally {
      await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'last_day'").run();
    }
  });
});

/* ---- Whoever leaves for good, on each way in. ---- */

const LOTS = roomOf(1e9);
const FROM_GAMES = { boards: [{ key: "wins", title: "Wins", mode: "best", public: true, most: 100, run_code: true, least_seconds: 1, unchecked: true }] };
const played = async (game: Game, player: string, more: object = {}) =>
  expect((await worker(`${SITE}/v1/events`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${game.secret}`, "Idempotency-Key": `first-${player}` }, body: JSON.stringify({ player, occurred_at: new Date(start).toISOString(), scores: [{ board: "wins", score: 1 }], ...more }) })).status).toBe(200);
const proof = (nonce: string) => ({ id: "pl_ann", provider: "google" as const, nonce, ends: start + DAY });

/** Each way: how the player got here, and how they leave. `said`: what the first and the second call answer. */
type Way = { comes?: (game: Game) => Promise<{ who: string; secret?: string } | void>; leaves: (game: Game, player: { who: string; secret?: string }, nth: number) => Promise<unknown>; said: [unknown, unknown] };
const WAYS: Record<string, Way> = {
  "a deletion by the server": { leaves: (game, { who }) => call(game, "DELETE", `/players/${who}?occurred_at=${new Date(start).toISOString()}`), said: [{ status: 200, body: { deleted: true } }, { status: 200, body: { deleted: false } }] },
  "a deletion of somebody who only has a ticket": { comes: async () => ({ who: "new" }), leaves: (game, { who }) => call(game, "DELETE", `/players/${who}?occurred_at=${new Date(start).toISOString()}`), said: [{ status: 200, body: { deleted: true } }, { status: 200, body: { deleted: false } }] },
  "a deletion on our page": {
    leaves: async ({ app, email }, { who }) => {
      const owner = new Person(email, false);
      await owner.signIn({ added: false });
      return api()(owner, "POST", `/api/apps/${app.id}/players/delete`, { player: who });
    },
    said: [{ status: 200, body: { deleted: true } }, { status: 200, body: { deleted: false } }],
  },
  "a guest who deletes themself": {
    comes: async ({ key }) => {
      const { player, secret } = await (await worker(`${SITE}/v1/public/${key}/players`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json<{ player: string; secret: string }>();
      return { who: player, secret };
    },
    leaves: async ({ key }, { secret }) => {
      const res = await worker(`${SITE}/v1/public/${key}/player`, { method: "DELETE", headers: { Authorization: `Bearer ${secret}` } });
      return { status: res.status, body: await res.json() };
    },
    said: [{ status: 200, body: { deleted: true } }, { status: 401 }],
  },
  "a fresh proof of a sign-in": {
    comes: async ({ app }) => (await runInDurableObject(appObject(env, app), async (one) => expect(await one.signIn({ ...proof("n0"), server: false } as never, LOTS)).not.toHaveProperty("refused")), { who: "pl_ann" }),
    leaves: async ({ app }, _, nth) => eraseByProof(env, await appNow(app.id), proof(`n${nth}`)),
    said: [{ deleted: true }, { deleted: true }],
  },
  "a player who is only kept": { leaves: (game, { who }) => call(game, "PUT", `/players/${who}/restricted`, { on: true }), said: [{ status: 200, body: { restricted: true } }, { status: 200, body: { restricted: true } }] },
  "a guest who becomes the other one": {
    comes: async (game) => (await played(game, "gus", { guest: true }), { who: "gus" }),
    leaves: async (game, _, nth) => {
      const res = await worker(`${SITE}/v1/players/bob/merge`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${game.secret}`, "Idempotency-Key": `merge-${nth}` }, body: JSON.stringify({ guest: "gus", add: true }) });
      return { status: res.status, body: await res.json() };
    },
    said: [{ status: 200 }, { status: 409, body: { error: "not_a_guest" } }],
  },
  "a ticket that is taken back for good": { leaves: (game, { who }) => call(game, "POST", "/module-rooms/one/tickets/take-back", { player: who, gone: true }), said: [{ status: 200, body: { told: true } }, { body: { error: "no_module_room" } }] },
};

describe("whoever leaves for good", () => {
  it.each(Object.keys(WAYS))("is out of the match by %s, and their result goes to nobody", async (name) => {
    const { comes, leaves, said } = WAYS[name]!;
    const game = await newGame(MODULE_ROOM_GAME, FROM_GAMES);
    const player = (await comes?.(game)) ?? { who: "ann" };
    const { who } = player;
    if (who === "ann") await played(game, who);
    await played(game, "bob");
    server = () => 503;
    const { tickets, lines, wins } = await duel(game, "one", [who, "bob"]);
    await wins(who);
    await until(() => posts.length);
    expect(await leaves(game, player, 1)).toMatchObject(said[0] as object);
    server = () => 200;
    await until(async () => await isEmpty(tickets[who]!));
    expect([lines[who]!.closed, lines.bob!.closed, lines.bob!.heard.at(-1)]).toEqual([[CLOSE.over], [CLOSE.over], { type: "closed" }]);
    expect(await leaves(game, player, 2)).toMatchObject(said[1] as object);
    for (const time of [MINUTE, HOUR, DAY]) (at(time), await ring(tickets[who]!), await appRings(game));
    expect([posts.length, await dials(tickets[who]!), await dials(tickets.bob!)]).toEqual([1, CLOSE.over, CLOSE.over]);
    expect([await guests(game), (await ticketFor(game, "one", who)).body.error]).toEqual([[], "no_module_room"]);
  });

  it("gets no ticket for another match either, and a match of others goes on", async () => {
    const game = await newGame(PUPPET("1"), FROM_GAMES);
    await played(game, "ann");
    await make(game, "one", ["ann", "bob"]);
    const { bob: his } = await make(game, "two", ["bob"]);
    await call(game, "DELETE", `/players/ann?occurred_at=${new Date(start).toISOString()}`);
    expect(await log(game, "one")).toEqual(["open", "gone ann"]);
    expect(await log(game, "two")).toEqual(["open"]);
    for (const key of ["one", "two"]) expect((await ticketFor(game, key, "ann")).body.error).toBe("player_left_room");
    expect((await call(game, "POST", "/module-rooms", { key: "three", kind: "duel", players: [{ player: "ann" }] })).body.error).toBe("player_left_room");
    expect(await dials(his!)).toBe("open");
  });

  it("is told to the page as deleted when a match has not heard it yet", async () => {
    const game = await newGame(PUPPET("1"), FROM_GAMES);
    await played(game, "ann");
    const { ann: hers } = await make(game, "one", ["ann"], { data: { id: "page", plan: { gone: { fails: 1 } } } });
    expect(await WAYS["a deletion on our page"]!.leaves(game, { who: "ann" }, 1)).toEqual({ status: 200, body: { deleted: true, matches_pending: true } });
    at(2 * SECOND);
    await ring(hers!);
    at(MINUTE + 2 * SECOND);
    await appRings(game);
    await until(async () => !(await guests(game)).length);
    expect([await log(game, "one"), await guests(game)]).toEqual([["open", "gone ann"], []]);
  });
});

it("ends with its app, and nothing of it goes out any more", async () => {
  const game = await newGame(PUPPET("1"));
  const { ann: hers } = await make(game, "one", ["ann"]);
  const ann = await connect(hers!);
  server = () => 503;
  ann.say({ does: { answer: { result: 1 } } });
  await until(() => posts.length);
  const owner = new Person(game.email, false);
  await owner.signIn({ added: false });
  expect((await api()(owner, "DELETE", `/api/apps/${game.app.id}`, { name: `Nest ${games}` })).body).toEqual({ deleted: true });
  await until(() => ann.closed.length);
  server = () => 200;
  for (const time of [MINUTE, DAY]) (at(time), await ring(hers!));
  expect([ann.closed, await isEmpty(hers!), await dials(hers!), posts.length]).toEqual([[CLOSE.over], true, CLOSE.over, 1]);
});

it("opens for nobody when its app is stopped while the call is on its way", async () => {
  const game = await newGame(PUPPET("1"));
  const one = (sql: string) => env.DB.prepare(sql).bind(game.app.id).first();
  await one("UPDATE api_key SET last_used = NULL WHERE app = ?");
  const body = heldBack({ key: "late", kind: "duel", data: { id: "late" }, players: [{ player: "ann", rules: "1", origins: [PAGE] }] }, async () => {
    await until(() => one("SELECT 1 FROM api_key WHERE app = ? AND last_used IS NOT NULL")); // The gate has let the call in.
    await one("UPDATE app SET status = 'suspended' WHERE id = ?");
    await closeOnline(env, [game.app]);
  });
  const post = (body: BodyInit) => worker(`${SITE}/v1/module-rooms`, { method: "POST", body, headers: { "Content-Type": "application/json", Authorization: `Bearer ${game.secret}` } });
  const said = await post(body);
  expect([said.status, await said.json()]).toEqual([503, { error: "closed_for_now", message: expect.any(String) }]);
  const again = await post("{}");
  expect([again.status, ((await again.json()) as { error: string }).error]).toEqual([403, "suspended"]);
  const left = () => runInDurableObject(appObject(env, game.app), ({ store }) => store.all("SELECT word FROM module_room"));
  await until(async () => !(await left()).length);
  expect(await left()).toEqual([]);
});
