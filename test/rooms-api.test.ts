import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import type { App, Actor } from "../worker/apps";
import { FEATURES, lineOf } from "../worker/consent";
import { judge } from "../worker/guard";
import { CANNOT, MODULE_ROOMS_SETUP, guide } from "../worker/guide";
import { ENTER, LiveRoom } from "../worker/live-room";
import { REASONS } from "../worker/reasons";
import { setup } from "../worker/schemas";
import { Agent, Person, SITE, api, countingLimit, liveApp, madeStudio, ownerOf, secretFor, studioOf, worker } from "./agent";
import EXAMPLE from "./rooms-setup.json";
import { turns } from "./wait";

/* The calls of live rooms, through the whole Worker: a whole example app in one setup file, played from start to end. All names and ids are made up. */

afterEach(() => vi.restoreAllMocks());
const GAME = "https://game.example";
type Game = { app: App; key: string; secret: string };
let games = 0;
async function newGame({ sent = EXAMPLE, actor }: { sent?: object | null; actor?: Actor } = {}): Promise<Game> {
  const workspace = `rooms-api-${++games}`;
  if (!actor) await madeStudio(workspace);
  const game = await liveApp(actor ?? { user: `owner of ${workspace}`, workspace, role: "owner" }, { name: "Card house", origins: [GAME] });
  if (sent) expect((await server(game, "POST", "/setup", sent)).body).toMatchObject({ saved: true });
  return game;
}
const call = async (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};
const server = ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => call(path, method, body, { Authorization: `Bearer ${secret}`, ...headers });
type Player = { player: string; secret: string; token: string };
const inGame = ({ key }: Pick<Game, "key">, { secret }: Pick<Player, "secret">, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => call(`/public/${key}${path}`, method, body, { Authorization: `Bearer ${secret}`, ...headers });
/** Somebody who opened the game: a guest whom it made. */
async function guest(game: Game): Promise<Player> {
  const { player, secret } = (await call(`/public/${game.key}/players`, "POST", {})).body;
  return { player, secret, token: (await inGame(game, { secret }, "POST", "/player-tokens", {})).body.token };
}
const inStore = ({ app }: Pick<Game, "app">, sql: string, ...values: string[]) => runInDurableObject(appObject(env, app), ({ store }) => store.all<any>(sql, ...values));

const until = async <T>(find: () => T | Promise<T>): Promise<NonNullable<T>> => {
  for (let i = 0; i < 300; i++) {
    const found = await find();
    if (found) return found;
    await turns(20);
  }
  throw new Error("It never came.");
};
/** Connects as a game does. `heard` has every message. */
async function connect({ key }: Pick<Game, "key">, token: string, path: string, headers: Record<string, string> = {}) {
  const res = await worker(`${SITE}/v1/public/${key}${path}`, { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `scoreroost, ${token}`, ...headers } });
  const [heard, closed]: [any[], number[]] = [[], []];
  const socket = res.webSocket;
  socket?.addEventListener("message", ({ data }) => void heard.push(JSON.parse(String(data))));
  socket?.addEventListener("close", ({ code }) => void closed.push(code));
  socket?.accept();
  return { status: res.status, body: socket ? null : ((await res.json()) as any), heard, closed, say: (message: object) => socket!.send(JSON.stringify(message)), close: () => socket!.close(), next: (type: string) => until(() => heard.find((one) => one.type === type)) };
}
type Socket = Awaited<ReturnType<typeof connect>>;
/** The first round begins some seconds after the start. The test waits until it does. */
async function started(...sockets: Socket[]) {
  const rounds = await Promise.all(sockets.map((one) => one.next("round")));
  await new Promise((done) => setTimeout(done, Math.max(0, rounds[0].starts_at - Date.now()) + 20));
  return rounds[0];
}
const names = async (game: Game, ...ids: string[]) => {
  for (const player of ids) expect((await server(game, "POST", "/events", { player, occurred_at: new Date().toISOString(), actions: [{ name: "opened" }] }, { "Idempotency-Key": crypto.randomUUID() })).status).toBe(200);
};
const tokenOf = async (game: Game, player: string) => (await server(game, "POST", "/player-tokens", { player })).body.token as string;

it("lets a player back into a match that runs when a spending limit is full, and into no other room", async () => {
  const game = await newGame();
  const [ann, bob] = [await guest(game), await guest(game)];
  const rooms: string[] = [];
  for (const key of ["runs", "waits"]) rooms.push((await server(game, "POST", "/rooms", { key, kind: "final", players: [ann.player, bob.player] })).body.room);
  await inStore(game, "UPDATE room SET state = 'running' WHERE id = ?", rooms[0]!);
  const back = () => Promise.all(rooms.map((room) => connect(game, ann.token, `/rooms/${room}/connect`)));
  await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ requests: { n: 0, per: "day" } }), game.app.id).run();
  await judge(env.DB);
  const [runs, waits] = await back();
  expect([runs!.status, waits!.status, waits!.body.error]).toEqual([101, 429, "over_budget"]);
});

describe("a whole example app", () => {
  it("is one setup file, and goes in and out as the same", async () => {
    expect(setup.safeParse(EXAMPLE).error).toBeUndefined();
    // A game that sends scores already, before its first room kind.
    const game = await newGame({ sent: { boards: [{ key: "arcade", title: "Arcade", mode: "best", most: 10, run_code: true, least_seconds: 1, unchecked: true }] } });
    const who = await guest(game);
    expect((await inGame(game, who, "POST", "/rooms", { kind: "duel" })).body).toMatchObject({ error: "part_off", part: "rooms", message: REASONS.part_off });
    const checked = (await server(game, "POST", "/setup", { ...EXAMPLE, check: true })).body;
    expect(checked.rooms.map(({ reads }: any) => reads).join(" ")).toMatch(/A match for 2 players\. They take turns of 30 seconds\..*Your server decides the result\./s);
    expect((await server(game, "POST", "/setup", EXAMPLE)).body.saved).toBe(true);
    const saved = (await server(game, "GET", "/setup")).body;
    expect((await server(game, "POST", "/setup", { rooms: saved.rooms, ladders: saved.ladders })).body.saved).toBe(true);
    expect((await server(game, "GET", "/setup")).body).toEqual(saved);
  });

  it("plays a private match among friends, which counts for the streak and moves no rating", async () => {
    const game = await newGame();
    const [ann, bob, eve] = [await guest(game), await guest(game), await guest(game)];
    const made = await inGame(game, ann, "POST", "/rooms", { kind: "duel", data: { level: 4 } }, { "Idempotency-Key": "first" });
    expect(made).toMatchObject({ status: 200, body: { room: expect.stringMatching(/^[0-9a-f]{32}$/), code: expect.stringMatching(/^[A-Z0-9]{8}$/), seat: 0 } });
    const { room, code } = made.body;
    // A lost answer: the same call again makes no second room, and the room has the code.
    expect((await inGame(game, ann, "POST", "/rooms", { kind: "duel" }, { "Idempotency-Key": "first" })).body).toEqual({ duplicate: true, room, seat: 0, expires_at: made.body.expires_at });
    // As a person types it.
    expect((await inGame(game, bob, "POST", "/rooms/join", { code: `${code.slice(0, 4).toLowerCase()} ${code.slice(4)}` })).body).toEqual({ room, kind: "duel", state: "open", seat: 1, data: { level: 4 } });
    expect((await inGame(game, eve, "POST", "/rooms/join", { code })).body.error).toBe("wrong_room_code"); // It is full.
    expect((await connect(game, eve.token, `/rooms/${room}/connect`)).body).toMatchObject({ error: "no_room" });

    let [one, two] = [await connect(game, ann.token, `/rooms/${room}/connect`), await connect(game, bob.token, `/rooms/${room}/connect?platform=web&version=1.4.0`)];
    expect(await one.next("hello")).toMatchObject({ seat: 0, code, data: { level: 4 }, state: "open" });
    one.say({ ready: true });
    two.say({ ready: true });
    const round = await started(one, two);
    expect(round).toMatchObject({ round: 1, turn: 0, seed: expect.stringMatching(/^[0-9a-f]{32}$/) });
    two.say({ id: 1, round: 1, move: { card: 3 } });
    expect(await two.next("no")).toMatchObject({ reason: "not_your_turn", id: 1 });
    one.say({ id: 1, round: 1, move: { card: 9 } });
    const moved = await two.next("move");
    expect(moved).toMatchObject({ seat: 0, move: { card: 9 }, turn: 1 });
    // The connection is lost, and the player comes back with the last line that they have.
    two.close();
    await one.next("away");
    two = await connect(game, bob.token, `/rooms/${room}/connect?from=${moved.n}`);
    await one.next("back");
    expect(two.heard.filter(({ type }) => type === "move")).toEqual([]);
    two.say({ id: 2, round: 1, move: { card: 3 } });
    await until(() => one.heard.filter(({ type }) => type === "move").length === 2);
    const result = [{ seat: 0, place: 1, score: 9 }, { seat: 1, place: 2, score: 3 }];
    one.say({ result });
    two.say({ result });
    expect(await one.next("ended")).toMatchObject({ why: "result", counts: true, result });
    expect(await one.next("ended")).not.toHaveProperty("ratings");
    expect((await inGame(game, ann, "GET", "/ratings")).body).toEqual({ ratings: [] });
    expect((await inGame(game, ann, "GET", "/rooms")).body.rooms).toEqual([{ room, kind: "duel", state: "over", seat: 0, made_at: expect.any(String) }]);

    // The copy of a player has their own moves, and none of the other. A key that only reads gets no moves.
    const copy = (await inGame(game, bob, "GET", "/player")).body;
    expect(copy.rooms).toMatchObject([{ room, seat: 1, moves: [{ round: 1, at: expect.any(String), move: { card: 3 } }] }]);
    expect(JSON.stringify(copy)).not.toContain('"card":9');
    expect((await server(game, "GET", `/players/${bob.player}`)).body.rooms[0].moves).toHaveLength(1);
    const reads = { secret: await secretFor({ user: `owner of ${game.app.workspace}`, workspace: game.app.workspace, role: "owner" }, game.app, "read") };
    expect(JSON.stringify((await server(reads, "GET", `/players/${bob.player}`)).body)).not.toContain('"card"');
  });

  it("takes a name in any script to the room without a sign in the header that a runtime would warn of", async () => {
    const game = await newGame();
    const ann = await guest(game);
    await inStore(game, "UPDATE player SET name = 'Zoë 100% 日本' WHERE external_id = ?", ann.player);
    const { room } = (await inGame(game, ann, "POST", "/rooms", { kind: "duel" })).body;
    const asked = vi.spyOn(LiveRoom.prototype, "fetch");
    const one = await connect(game, ann.token, `/rooms/${room}/connect`);
    expect((await one.next("joined")).name).toBe("Zoë 100% 日本");
    expect(asked.mock.calls[0]![0].headers.get(ENTER)).toMatch(/^[!-~]+$/);
  });

  it("puts strangers together, and their match moves the ladder and its board", async () => {
    const game = await newGame();
    const [ann, bob] = [await guest(game), await guest(game)];
    const lines = [await connect(game, ann.token, "/matchmaking/duel/connect"), await connect(game, bob.token, "/matchmaking/duel/connect")];
    lines.forEach((line) => line.say({ join: { fields: { language: "de" } } }));
    const found = await Promise.all(lines.map((line) => until(() => line.heard.find(({ room }) => room))));
    expect(found[0]).toEqual(found[1]);
    await until(() => lines.every(({ closed }) => closed.length));
    const { room } = found[0] as { room: string };
    const seat = [await connect(game, ann.token, `/rooms/${room}/connect`), await connect(game, bob.token, `/rooms/${room}/connect`)];
    await started(...seat);
    const mine = (await seat[0]!.next("hello")).seat as number;
    const result = [{ seat: mine, place: 1 }, { seat: 1 - mine, place: 2 }];
    seat.forEach((one) => one.say({ result }));
    expect(await seat[0]!.next("ended")).toMatchObject({ why: "result", counts: true, ratings: expect.arrayContaining([{ seat: mine, rating: 1020, change: 20 }]) });
    expect((await inGame(game, ann, "GET", "/ratings")).body).toEqual({ ratings: [{ ladder: "ranked", rating: 1020, games: 1, provisional: true }] });
    expect((await server(game, "GET", `/players/${bob.player}/ratings`)).body).toEqual({ ratings: [{ ladder: "ranked", rating: 980, games: 1, provisional: true, disputes: 0 }] });
    expect((await call(`/public/${game.key}/boards/ratings/top`, "GET")).body.list.map(({ score }: any) => score)).toEqual([1020, 980]);
  });

  it("lets the server of the game deal cards, read the record and decide", async () => {
    const game = await newGame();
    await names(game, "u_1", "u_2");
    // Nothing leaves the test.
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 204 }));
    expect((await server(game, "POST", "/webhooks", { url: "https://cards.example/hook", events: ["room.finished"] })).status).toBe(200);
    const asked = { key: "final-7", kind: "final", players: ["u_1", "u_2"], data: { questions: [4, 8] }, ref: "final-7" };
    const made = await server(game, "POST", "/rooms", asked);
    expect(made.body).toEqual({ duplicate: false, room: expect.any(String), seats: [{ seat: 0, player: "u_1" }, { seat: 1, player: "u_2" }] });
    const { room } = made.body;
    expect((await server(game, "POST", "/rooms", asked)).body).toEqual({ ...made.body, duplicate: true });
    // Cards that come before anybody is there. Only their player ever gets them.
    expect((await server(game, "POST", `/rooms/${room}/private`, { player: "u_2", data: { cards: ["7h"] } })).body).toEqual({ n: 1 });
    const [one, two] = [await connect(game, await tokenOf(game, "u_1"), `/rooms/${room}/connect`), await connect(game, await tokenOf(game, "u_2"), `/rooms/${room}/connect`)];
    expect(await two.next("private")).toMatchObject({ data: { cards: ["7h"] } });
    await started(one, two);
    expect((await server(game, "POST", `/rooms/${room}/result`, { void: true })).body.error).toBe("room_not_over");
    one.say({ id: 1, round: 1, move: { answer: 2 } });
    two.say({ id: 1, round: 1, move: { answer: 5 } });
    const result = [{ seat: 0, place: 1 }, { seat: 1, place: 2 }];
    one.say({ result });
    two.say({ result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] }); // The other game lies.
    one.say({ done: 1 });
    two.say({ done: 1 });
    expect(await one.next("ended")).toMatchObject({ why: "server", counts: "later", result: null });
    expect(JSON.stringify(one.heard)).not.toMatch(/\b7h\b/);
    expect((await server(game, "GET", "/rooms?state=waits")).body).toEqual({ rooms: [{ room, kind: "final", state: "waits", ref: "final-7", made_at: expect.any(String) }], next: null });
    const [message] = await inStore(game, "SELECT body FROM outbox WHERE kind = 'room.finished'");
    expect(JSON.parse(message.body)).toMatchObject({ type: "room.finished", data: { room, kind: "final", ref: "final-7", why: "server", players: ["u_1", "u_2"], result: null } });
    expect(message.body).not.toContain("answer");

    const record = (await server(game, "GET", `/rooms/${room}`)).body;
    expect(record).toMatchObject({ room, state: "waits", ranked: true, seats: made.body.seats, data: { questions: [4, 8] }, settings: { key: "final", referee: "server" }, next: null });
    expect(record.lines.filter(({ type }: any) => type === "move").map(({ seat, move }: any) => [seat, move])).toEqual([[0, { answer: 2 }], [1, { answer: 5 }]]);
    expect(record.lines.filter(({ type }: any) => type === "reported")).toHaveLength(2);
    expect((await server(game, "GET", `/rooms/${room}?from=${record.lines.at(-1).n}`)).body.lines).toEqual([]);

    expect((await server(game, "POST", `/rooms/${room}/result`, { result: result.slice(1) })).body).toMatchObject({ error: "result_missing_seat", seats: [0, 1] });
    const answered = (await server(game, "POST", `/rooms/${room}/result`, { result })).body;
    expect(answered).toEqual({ duplicate: false, result, ratings: [{ seat: 0, rating: 1020, change: 20 }, { seat: 1, rating: 980, change: -20 }] });
    // The first answer stands.
    expect((await server(game, "POST", `/rooms/${room}/result`, { void: true })).body).toEqual({ ...answered, duplicate: true });
    await until(() => one.heard.filter(({ type }) => type === "ended").length === 2);
    expect((await server(game, "DELETE", `/rooms/${room}`)).body).toEqual({ closed: true });
    expect((await server(game, "GET", `/players/u_1/ratings`)).body.ratings[0].rating).toBe(1020); // It keeps what came of it.
    await until(async () => (await server(game, "GET", `/rooms/${room}`)).body.settings === null);
  });

  it("says who may be in a match of a server, and closes one for nobody", async () => {
    const game = await newGame();
    await names(game, "u_1", "u_2", "u_3");
    const make = (more: object) => server(game, "POST", "/rooms", { key: "a", kind: "final", players: ["u_1", "u_2"], ...more });
    expect((await make({ players: ["u_1", "u_2", "u_3"] })).body).toMatchObject({ error: "bad_request", issues: [{ field: "players", message: "This room kind takes 2 different players." }] });
    expect((await make({ players: ["u_1", "u_1"] })).body.issues[0].message).toBe("Name each player once.");
    expect((await make({ players: ["u_1", "nobody"] })).body.error).toBe("no_player");
    expect((await make({ key: "cup:1" })).body.issues[0].message).toMatch(/tournaments/);
    const { room } = (await make({})).body;
    const one = await connect(game, await tokenOf(game, "u_1"), `/rooms/${room}/connect`);
    expect((await server(game, "DELETE", `/rooms/${room}`)).body).toEqual({ closed: true });
    expect(await one.next("ended")).toMatchObject({ why: "closed", counts: false, result: null });
    expect((await server(game, "DELETE", `/rooms/${room}`)).body).toEqual({ closed: true });
    expect((await server(game, "POST", `/rooms/${room}/result`, { void: true })).body).toEqual({ duplicate: true, result: null });
  });
});

describe("who may call", () => {
  it("opens nothing with the key, the player or the room of another app", async () => {
    const [mine, other] = [await newGame(), await newGame()];
    const [ann, eve] = [await guest(mine), await guest(other)];
    const { room, code } = (await inGame(mine, ann, "POST", "/rooms", { kind: "duel" })).body;
    await names(other, "u_1");
    for (const [method, path, body] of [["GET", `/rooms/${room}`], ["POST", `/rooms/${room}/result`, { void: true }], ["POST", `/rooms/${room}/private`, { player: "u_1", data: {} }], ["DELETE", `/rooms/${room}`]] as const)
      expect([path, (await server(other, method, path, body)).body.error]).toEqual([path, "no_room"]);
    expect((await server(other, "GET", "/rooms")).body.rooms).toEqual([]);
    expect((await server(other, "GET", `/players/${ann.player}/ratings`)).body.error).toBe("no_player");
    // The secret and the token of a player work with a key of their own app only.
    for (const [method, path, body] of [["GET", "/rooms"], ["GET", "/ratings"], ["POST", "/rooms", { kind: "duel" }], ["POST", "/rooms/join", { code }], ["DELETE", `/rooms/${room}`]] as const)
      expect([path, (await inGame(mine, eve, method, path, body)).body.error]).toEqual([path, "bad_player_secret"]);
    for (const path of [`/rooms/${room}/connect`, "/matchmaking/duel/connect"]) expect([path, (await connect(mine, eve.token, path)).body.error]).toEqual([path, "bad_player_token"]);
    expect((await inGame(other, eve, "POST", "/rooms/join", { code })).body.error).toBe("wrong_room_code");
    expect((await connect(other, eve.token, `/rooms/${room}/connect`)).body.error).toBe("no_room");
    // A secret key opens no call of a game, and a player secret none of a server.
    expect((await server({ secret: ann.secret }, "GET", "/rooms")).status).toBe(401);
    expect((await inGame(mine, { secret: mine.secret }, "GET", "/rooms")).body.error).toBe("bad_player_secret");
  });

  it("closes the connection of a key that was stopped, and lets the match go on", async () => {
    const game = await newGame();
    const [ann, bob] = [await guest(game), await guest(game)];
    const { room, code } = (await inGame(game, ann, "POST", "/rooms", { kind: "duel" })).body;
    await inGame(game, bob, "POST", "/rooms/join", { code });
    const one = await connect(game, ann.token, `/rooms/${room}/connect`);
    // Nothing that a caller sends as our own header says who they are.
    const forged = await connect(game, bob.token, `/rooms/${room}/connect`, { "X-Room-Enter": JSON.stringify({ entry: { seat: 0 } }) });
    expect((await forged.next("hello")).seat).toBe(1);
    await env.DB.prepare("DELETE FROM public_key WHERE key = ?").bind(game.key).run();
    await appObject(env, game.app).closeOnline(game.key);
    await until(() => one.closed.length);
    expect((await connect(game, ann.token, `/rooms/${room}/connect`)).body.error).toBe("bad_public_key");
    expect((await server(game, "GET", `/rooms/${room}`)).body.state).toBe("open");
  });

  it("lets one address try few codes, whoever it says it is", async () => {
    const game = await newGame();
    const some = [await guest(game), await guest(game), await guest(game)];
    countingLimit("LIMIT_OPEN");
    const said = [];
    for (const who of some) said.push((await inGame(game, who, "POST", "/rooms/join", { code: "AAAAAAAA" })).body.error);
    expect(said).toEqual(["wrong_room_code", "wrong_room_code", "slow_down"]);
  });

  it("stops at the share of games, and the server still makes rooms", async () => {
    const game = await newGame();
    const ann = await guest(game);
    await names(game, "u_1", "u_2");
    await inStore(game, "INSERT INTO usage_day (day, open_rooms) VALUES (?1, 1000000000) ON CONFLICT DO UPDATE SET open_rooms = 1000000000", new Date().toISOString().slice(0, 10));
    const said = await inGame(game, ann, "POST", "/rooms", { kind: "duel" });
    expect([said.status, said.body.error, said.body.part]).toEqual([429, "share_used", "rooms"]);
    expect(Number(said.headers.get("Retry-After"))).toBeLessThanOrEqual(3600);
    expect((await connect(game, ann.token, "/matchmaking/duel/connect")).body).toMatchObject({ error: "share_used", part: "rooms" });
    expect((await server(game, "POST", "/rooms", { key: "a", kind: "final", players: ["u_1", "u_2"] })).status).toBe(200);
    // Scores go on.
    await names(game, "u_1");
  });

  it("is refused for a kind that is off, and for a game made for children", async () => {
    const game = await newGame();
    const ann = await guest(game);
    const duel = EXAMPLE.rooms.find(({ key }) => key === "duel")!;
    expect((await server(game, "POST", "/setup", { rooms: [{ ...duel, off: true }] })).body.saved).toBe(true);
    expect((await inGame(game, ann, "POST", "/rooms", { kind: "duel" })).body.error).toBe("unknown_room_kind");
    expect((await connect(game, ann.token, "/matchmaking/duel/connect")).body.error).toBe("unknown_room_kind");
    const young = await newGame({ sent: null });
    expect((await server(young, "PUT", "/profile", { type: "game", name: "Nest", for_children: true })).status).toBe(200);
    expect((await server(young, "POST", "/setup", EXAMPLE)).body.error).toBe("not_for_children");
  });
});

describe("the pages of an app", () => {
  it("show the matches to all, the moves to who manages, and let a person decide", async () => {
    const [ann, vic] = [new Person("rooms-ann@scoreroost.test"), new Person("rooms-vic@scoreroost.test")];
    for (const person of [ann, vic]) await person.signIn();
    const idOf = async ({ email }: Person) => (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<string>("id"))!;
    const actor = await studioOf(env.DB, await idOf(ann));
    await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'viewer', 0)").bind(actor.workspace, await idOf(vic)).run();
    const game = await newGame({ actor });
    const page = api(`/api/apps/${game.app.id}`);
    await names(game, "u_1", "u_2");
    const { room } = (await server(game, "POST", "/rooms", { key: "a", kind: "final", players: ["u_1", "u_2"], ref: "a" })).body;
    await server(game, "POST", `/rooms/${room}/private`, { player: "u_1", data: { cards: ["Kd"] } });
    expect((await page(vic, "GET", "/rooms")).body).toMatchObject({ open: 1, running: 0, waits: 0, kinds: { final: { open: 1 }, duel: { open: 0 } }, ladders: [{ ladder: "ranked", steps: [] }, { ladder: "finals", steps: [] }], list: [{ room, kind: "final", state: "open" }], next: null });
    expect((await page(vic, "GET", `/rooms/${room}`)).body).toMatchObject({ room, seats: [{ seat: 0, player: "u_1" }, { seat: 1, player: "u_2" }], settings: null, data: null, lines: null });
    expect((await page(ann, "GET", `/rooms/${room}`)).body.lines).toMatchObject([{ type: "private", data: { cards: ["Kd"] } }]);
    for (const [path, body] of [[`/rooms/${room}/result`, { void: true }], [`/rooms/${room}/close`, {}], ["/players/rating", { player: "u_1", ladder: "finals" }]] as const) expect([path, (await page(vic, "POST", path, body)).status]).toEqual([path, 403]);
    expect((await page(ann, "POST", `/rooms/${room}/result`, { void: true })).body.error).toBe("room_not_over");
    // It waits, as after the end of a match whose server is down.
    await inStore(game, "UPDATE room SET state = 'waits', outcome_json = '{\"why\":\"server\",\"counts\":\"later\",\"result\":null,\"seats\":[0,1]}'");
    expect((await page(vic, "GET", "/rooms?state=waits")).body).toEqual({ list: [expect.objectContaining({ room })], next: null });
    expect((await page(ann, "POST", `/rooms/${room}/result`, { result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] })).body).toMatchObject({ duplicate: false, ratings: [{ seat: 0, rating: 1020 }, { seat: 1, rating: 980 }] });
    expect((await page(vic, "POST", "/players/ratings", { player: "u_1" })).body.ratings).toMatchObject([{ ladder: "finals", rating: 1020, disputes: 0 }]);
    expect((await page(ann, "POST", "/players/rating", { player: "u_1", ladder: "finals" })).body).toEqual({ reset: true });
    expect((await page(ann, "POST", "/players/ratings", { player: "u_1" })).body.ratings).toMatchObject([{ rating: 1000, games: 1 }]);
    expect((await page(ann, "POST", "/players/rating", { player: "u_1", ladder: "nope" })).body).toMatchObject({ error: "unknown_ladder" });
    expect((await page(ann, "POST", `/rooms/${room}/close`, {})).body).toEqual({ closed: true });
    expect((await page(ann, "GET", "/rooms/nothing")).status).toBe(400);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND (what LIKE 'room.%' OR what LIKE 'player.%') ORDER BY id").bind(game.app.id).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual(["room.answer", "room.answer", "player.rating", "player.rating", "room.close"].map((what) => `${what} (asked for)`));
  });
});

describe("an agent", () => {
  it("sees how many matches there are and closes one, and never who played or what they did", async () => {
    const [ann, agent] = [new Person("rooms-agent@scoreroost.test"), new Agent()];
    await agent.ask(ann);
    const { app: id } = (await agent.use("create_app", { name: "Cards" })).body;
    const sent = { app: id, ...EXAMPLE };
    // Its person has to say yes first.
    const asked = await agent.use("save_setup", sent);
    expect(asked.body).toMatchObject({ error: "ask_the_person" });
    expect(asked.body.needs.map(({ feature }: any) => feature)).toEqual(["matchmaking"]);
    expect((await agent.use("rooms", { app: id })).body.next).toContain("Read the guide `rooms`");
    expect((await agent.use("save_setup", { ...sent, person_agreed: ["matchmaking"] })).body.saved).toBe(true);
    const app = (await env.DB.prepare("SELECT id, workspace, jurisdiction, name FROM app WHERE id = ?").bind(id).first<App>())!;
    const game = { app, secret: await secretFor(await ownerOf(app.workspace), app), key: "" };
    await names(game, "secret_player_1", "secret_player_2");
    const { room } = (await server(game, "POST", "/rooms", { key: "a", kind: "final", players: ["secret_player_1", "secret_player_2"], ref: "secret_player_1", data: { word: "hidden_word" } })).body;
    await inStore(game, "UPDATE room SET state = 'waits', outcome_json = '{\"why\":\"server\",\"counts\":\"later\",\"result\":null,\"seats\":[0,1]}'");
    const said = (await agent.use("rooms", { app: id })).body;
    expect(said).toMatchObject({ waits: 1, waiting: [{ room, kind: "final", made_at: expect.any(String) }], kinds: { final: { waits: 1 } } });
    expect(JSON.stringify(said)).not.toMatch(/secret_player|hidden_word|ref/);
    expect((await agent.use("close_room", { app: id, room: "0".repeat(32) })).body.error).toBe("no_room");
    expect((await agent.use("close_room", { app: id, room })).body).toEqual({ closed: true });
    expect((await agent.use("rooms", { app: id })).body.waits).toBe(0);
  });

  it("sees the rooms that a module runs, also in an app without any other kind", async () => {
    const [ann, agent] = [new Person("module-agent@scoreroost.test"), new Agent()];
    await agent.ask(ann);
    const { app: id } = (await agent.use("create_app", { name: "Guess" })).body;
    const app = (await env.DB.prepare("SELECT id, workspace, jurisdiction, name FROM app WHERE id = ?").bind(id).first<App>())!;
    const game = { app, secret: await secretFor(await ownerOf(app.workspace), app), key: "" };
    expect((await server(game, "POST", "/setup", MODULE_ROOMS_SETUP)).status).toBe(200);
    await inStore(game, "INSERT INTO module_room (id, key, asked, kind, over, version, opened, made, ends) VALUES ('r', 'secret_key', 'x', 'guess', 1, 'v', 1, 1, 9e12)");
    const { body } = await agent.use("rooms", { app: id });
    expect(body).toMatchObject({ module_rooms: { kinds: ["guess"], open: 1, results: { waiting: 0, since: null }, fault: null } });
    expect(body.next).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("secret_key");
  });
});

describe("the guide", () => {
  const text = guide("rooms", SITE);
  const js = (topic: "rooms" | "no_server") => [...guide(topic, SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
  const [connects, byCode, withStrangers, judges, deals] = js("rooms") as [string, string, string, string, string];

  it("has a setup that saves, both notices and what it can't do", async () => {
    const game = await newGame({ sent: null });
    expect((await server(game, "POST", "/setup", JSON.parse(/```json\n([\s\S]*?)```/.exec(text)![1]!))).body.saved).toBe(true);
    for (const name of ["rooms", "matchmaking"] as const) {
      expect(FEATURES).toContain(name);
      expect(text).toContain(lineOf(name).notice!);
    }
    for (const line of CANNOT.rooms) expect(text).toContain(`- ${line}`);
    expect(text).not.toMatch(/[—!]\s/);
  });

  /** One copy of the game, with the code of the two guides as it stands. */
  async function play({ key }: Game) {
    const opened: any[] = [];
    class Browser {
      static OPEN = 1;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      onclose?: (event: { code: number }) => void;
      readyState = 0;
      real: WebSocket | null = null;
      constructor(address: string, protocols: string[]) {
        opened.push(this);
        void worker(address.replace(/^ws/, "http").replace("PUBLIC_KEY", key), { headers: { Origin: GAME, Upgrade: "websocket", "Sec-WebSocket-Protocol": protocols.join(", ") } }).then((res) => {
          this.real = res.webSocket;
          if (!this.real) return this.onclose?.({ code: 1006 });
          this.readyState = 1;
          this.real.addEventListener("message", ({ data }) => this.onmessage?.({ data: String(data) }));
          this.real.addEventListener("close", ({ code }) => ((this.readyState = 3), this.onclose?.({ code })));
          this.real.accept();
          this.onopen?.();
        });
      }
      send = (data: string) => this.real!.send(data);
      close = () => ((this.readyState = 3), this.real?.close());
    }
    let disk: unknown;
    const send = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
    // A lost connection comes back at once here.
    const soon = (run: () => void, ms: number) => setTimeout(run, ms > 1000 ? 5 : ms);
    const game = await new Function("load", "save", "fetch", "WebSocket", "setTimeout", `return (async () => {\n${js("no_server").find((code) => code.includes("async function call("))}\n${connects}\n${byCode}\n${withStrangers}\nreturn { join, hostRoom, joinRoom, findMatch, enterRoom, sayReady, sendMove, sendResult, giveUp, closeMatch, match: () => match };\n})()`)(
      async () => disk, async (value: unknown) => void (disk = structuredClone(value)), send, Browser, soon);
    await game.join();
    const heard: any[] = [];
    return { ...game, opened, heard, on: (message: any) => void heard.push(message), next: (type: string) => until(() => heard.find((one) => one.type === type)) };
  }
  const begun = async (one: any) => {
    const { starts_at } = await one.next("round");
    await new Promise((done) => setTimeout(done, Math.max(0, starts_at - Date.now()) + 20));
  };

  it("has code for the game that plays a match by a code, comes back after a lost connection, and finds strangers", async () => {
    const game = await newGame();
    const [one, two] = [await play(game), await play(game)];
    const { code } = await one.hostRoom(one.on);
    expect(await two.joinRoom("AAAAAAAA", two.on)).toMatchObject({ error: "wrong_room_code" });
    expect(await two.joinRoom(code, two.on)).toMatchObject({ seat: 1 });
    for (const player of [one, two]) await player.next("hello"), player.sayReady();
    await Promise.all([begun(one), begun(two)]);
    // The connection goes right as the player moves. The move arrives with the next one, once.
    one.opened[0].close();
    one.sendMove({ card: 9 });
    expect(await two.next("move")).toMatchObject({ seat: 0, move: { card: 9 }, turn: 1 });
    await until(() => !one.match().sent.length);
    two.sendMove({ card: 3 });
    await until(() => one.heard.filter(({ type }: any) => type === "move").length === 2);
    for (const player of [one, two]) player.sendResult([{ seat: 0, place: 1 }, { seat: 1, place: 2 }]);
    for (const player of [one, two]) expect(await player.next("ended")).toMatchObject({ why: "result", counts: true });
    expect([one.opened.length, two.opened.length]).toEqual([2, 1]);

    for (const player of [one, two]) player.heard.length = 0, await player.findMatch(player.on, { language: "de" });
    for (const player of [one, two]) await player.next("round");
    two.giveUp();
    expect(await one.next("ended")).toMatchObject({ why: "walkover", result: [{ seat: expect.any(Number), place: 1 }, { seat: expect.any(Number), place: 2 }] });
  });

  it("has code for the server that makes a room, reads the record and decides", async () => {
    const game = await newGame();
    await names(game, "u_1", "u_2");
    const given = { fetch: worker, process: { env: { SCOREROOST_KEY: game.secret } } };
    const room = await new Function(...Object.keys(given), `${deals}\nreturn dealFor("a", "final", ["u_1", "u_2"], { u_1: ["7h"], u_2: ["Kd"] });`)(...Object.values(given));
    expect((await server(game, "GET", `/rooms/${room}`)).body.lines.map(({ only, data }: any) => [only, data.cards])).toEqual([[0, ["7h"]], [1, ["Kd"]]]);
    const seen: any[] = [];
    const winnerOf = (lines: any[], seats: any[]) => (seen.push(lines.length, seats.length), [{ seat: 0, place: 2 }, { seat: 1, place: 1 }]);
    const judge = new Function("winnerOf", ...Object.keys(given), `${judges}\nreturn judge;`)(winnerOf, ...Object.values(given));
    await judge({ type: "room.finished", data: { room, why: "result" } });
    expect(seen).toEqual([]);
    await inStore(game, "UPDATE room SET state = 'waits', outcome_json = '{\"why\":\"server\",\"counts\":\"later\",\"result\":null,\"seats\":[0,1]}'");
    for (let i = 0; i < 2; i++) await judge({ type: "room.finished", data: { room, why: "server" } });
    expect(seen).toEqual([2, 2, 3, 2]); 
    expect((await server(game, "GET", "/players/u_2/ratings")).body.ratings[0].rating).toBe(1020);
  });
});
