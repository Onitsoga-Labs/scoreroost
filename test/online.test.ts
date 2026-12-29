import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject, CONNECT, appObject } from "../worker/app-object";
import { dateOf } from "../worker/app-object/day";
import { friendsOfCopy } from "../worker/app-object/friends";
import { countEvent } from "../worker/app-object/score";
import { savePart } from "../worker/app-object/parts";
import { readSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { deleteApp, deleteStudio } from "../worker/deletion";
import { ONLINE } from "../worker/numbers";
import { Agent, Person, SITE, countingLimit, liveApp, madeStudio, ownerOf, secretFor, worker } from "./agent";
import { appNow, limitRows, room } from "./room";
import { turns } from "./wait";

/* Online status: worker/app-object/online.ts and worker/calls/online.ts, through the whole Worker. All names and ids are made up. */

const LOTS = room(1e9);
const [SECOND, MINUTE] = [1000, 60_000];
const ORIGIN = "https://game.example";
let start = 0;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = new Date().getTime()) })); // From the real time, because the time of a ping is the runtime's own.
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const later = (ms: number) => vi.setSystemTime(start + ms);

type Game = { app: App; key: string; secret: string; actor: Actor };
let games = 0;
const actorOf = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
async function newGame({ on = true, workspace = `online-${++games}` } = {}): Promise<Game> {
  const actor = actorOf(workspace);
  await madeStudio(workspace);
  const game = { ...(await liveApp(actor, { origins: [ORIGIN], name: `Game ${++games}` })), actor };
  const wins = { key: "wins", title: "Wins", mode: "best", public: true };
  const arcade = { key: "arcade", title: "Arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 1, unchecked: true };
  expect((await server(game, "POST", "/setup", { friends: "open", ...(on && { online: true }), boards: [wins, arcade] })).body.saved).toBe(true);
  return game;
}
let address = 0;
const call = async (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", "CF-Connecting-IP": `203.0.113.${++address % 250}`, "Idempotency-Key": randomBytes(9).toString("hex"), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as any };
};
const server = ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown) => call(path, method, body, { Authorization: `Bearer ${secret}` });
const fromGame = ({ key }: Game, secret: string | null, method: string, path: string, body?: unknown) => call(`/public/${key}${path}`, method, body, secret ? { Authorization: `Bearer ${secret}` } : {});
const event = async (game: Game, player: string, score = 5) => expect((await server(game, "POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "wins", score }] })).status).toBe(200);
const show = (game: Game, id: string, on = true) => server(game, "PUT", `/players/${id}/friends`, { show_online: on });
const befriend = async (game: Game, one: string, other: string) => expect((await server(game, "PUT", `/players/${one}/friends/${other}`, { as: "friend", agreed: true })).body).toEqual({ is: "friend" });
const tokenOf = async (game: Game, player: string) => (await server(game, "POST", "/player-tokens", { player })).body.token as string;

type Opened = { status: number; socket: WebSocket | null; body: any; headers: Headers; closed: { code: number; reason: string }[]; heard: string[] };
/** Connects as a game does. */
async function connect({ key }: Pick<Game, "key">, token: string | null, headers: Record<string, string> = {}, path = "/online/connect"): Promise<Opened> {
  const res = await worker(`${SITE}/v1/public/${key}${path}`, { headers: { Upgrade: "websocket", "CF-Connecting-IP": `203.0.113.${++address % 250}`, ...(token !== null && { "Sec-WebSocket-Protocol": `scoreroost, ${token}` }), ...headers } });
  const [closed, heard]: [Opened["closed"], string[]] = [[], []];
  const socket = res.webSocket;
  socket?.addEventListener("message", ({ data }) => void heard.push(String(data)));
  socket?.addEventListener("close", ({ code, reason }) => void closed.push({ code, reason }));
  socket?.accept();
  return { status: res.status, socket, headers: res.headers, body: socket ? null : await res.json(), closed, heard };
}
const settle = () => turns(20);
const ping = async (one: Opened) => (one.socket!.send("ping"), await settle());
const inside = <T>({ app }: Pick<Game, "app">, run: (store: Store, object: AppObject, state: DurableObjectState) => T) => runInDurableObject(appObject(env, app), (object, state) => run(object.store, object, state));
/** Friends of a player with their status, by the developer's id. */
const seen = async (game: Game, id: string) => Object.fromEntries((await server(game, "GET", `/players/${id}/friends`)).body.people.map((one: any) => [one.player, one.online]));
/** Two friends who both show themselves. */
async function pair(game: Game, one = "ann", other = "bob") {
  for (const id of [one, other]) (await event(game, id), expect((await show(game, id)).status).toBe(200));
  await befriend(game, one, other);
}
async function online(game: Game, id: string) {
  const opened = await connect(game, await tokenOf(game, id));
  expect([opened.status, opened.body]).toEqual([101, null]);
  return opened;
}
/** Everything in every table, without what counts the use of the app and names nobody. */
const everything = (game: Game) =>
  inside(game, (store) => {
    const tables = store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").map(({ name }) => name);
    expect(tables).toEqual(expect.arrayContaining(["player", "bond", "event_log", "usage_day", "key_day"]));
    return Object.fromEntries(tables.filter((name) => name !== "usage_day").map((name) => [name, store.all(`SELECT * FROM ${name}`)]));
  });

describe("who sees whom", () => {
  it("is off for the app and for each player, and nothing says a word of it", async () => {
    const game = await newGame({ on: false });
    for (const id of ["ann", "bob"]) await event(game, id);
    await befriend(game, "ann", "bob");
    expect((await server(game, "GET", "/setup")).body).not.toHaveProperty("online");
    expect((await show(game, "ann")).body.error).toBe("online_off");
    expect((await connect(game, await tokenOf(game, "ann"))).body.error).toBe("online_off");
    const list = (await server(game, "GET", "/players/ann/friends")).body;
    expect([list, list.people[0]].filter((one) => "online" in one || "show_online" in one)).toEqual([]);
    // On for the app is still off for each of them.
    expect((await server(game, "POST", "/setup", { online: true })).body).toMatchObject({ online: { result: "changed" }, needs: [{ feature: "online", needs: "ask" }] });
    expect((await server(game, "GET", "/players/ann/friends")).body.show_online).toBe(false);
    expect((await connect(game, await tokenOf(game, "ann"))).body.error).toBe("not_shown");
  });

  it("needs a yes of both friends, and shows nobody else", async () => {
    const game = await newGame();
    for (const id of ["ann", "bob", "cat", "dan"]) await event(game, id);
    await befriend(game, "ann", "bob");
    await befriend(game, "ann", "cat");
    for (const id of ["ann", "bob", "dan"]) await show(game, id);
    await server(game, "PUT", "/players/ann/friends", { takes_followers: true });
    await server(game, "PUT", "/players/dan/friends/ann", { as: "follow" });
    const bob = await online(game, "bob");
    // Cat said nothing: no status, which is not the same as offline.
    expect(await seen(game, "ann")).toEqual({ bob: true, cat: undefined });
    expect(await seen(game, "cat")).toEqual({ ann: undefined });
    expect(await seen(game, "bob")).toEqual({ ann: false });
    for (const [id, list] of [["dan", "following"], ["ann", "followers"]]) for (const one of (await server(game, "GET", `/players/${id}/friends?list=${list}`)).body.people) expect(one).not.toHaveProperty("online");
    // A no of one side takes it from both, and closes the connection.
    expect((await show(game, "bob", false)).body).toEqual({ takes_requests: false, takes_followers: false, show_online: false });
    await settle();
    expect(bob.closed).toEqual([{ code: 1000, reason: "" }]);
    expect(await seen(game, "ann")).toEqual({ bob: undefined, cat: undefined });
    expect(await seen(game, "bob")).toEqual({ ann: undefined });
  });

  it("goes offline after 150 seconds without a ping, stays with one, and is offline after 60 minutes in any case", async () => {
    const game = await newGame();
    await pair(game);
    const bob = await online(game, "bob");
    expect(JSON.parse(bob.heard[0] ?? (await settle(), bob.heard[0]!))).toEqual({ ping_every: 60, reconnect_after: 3000 });
    later(ONLINE.late * SECOND - 1000);
    expect(await seen(game, "ann")).toEqual({ bob: true });
    later(ONLINE.late * SECOND + 1000);
    expect(await seen(game, "ann")).toEqual({ bob: false });
    // The answer to a ping has the runtime's own time, so the clock goes back to it.
    later(0);
    await new Promise((done) => setTimeout(done, 1100));
    await ping(bob);
    expect(bob.heard.at(-1)).toBe("pong");
    later(ONLINE.late * SECOND + 500);
    expect(await seen(game, "ann")).toEqual({ bob: true });
    // An hour after it opened a ping helps no more. The runtime cannot be moved, so the start is.
    later(0);
    await inside(game, (_store, _object, state) => state.getWebSockets().forEach((socket) => socket.serializeAttachment({ ...socket.deserializeAttachment(), opened: Date.now() - ONLINE.minutes * MINUTE })));
    await ping(bob);
    expect(await seen(game, "ann")).toEqual({ bob: false });
  });

  it("holds while the object slept, and its last ping too", async () => {
    const game = await newGame();
    await pair(game);
    const bob = await online(game, "bob");
    await ping(bob);
    await evictDurableObject(appObject(env, game.app));
    expect(await seen(game, "ann")).toEqual({ bob: true });
    await ping(bob);
    expect(bob.heard.filter((said) => said === "pong")).toHaveLength(2);
    await evictDurableObject(appObject(env, game.app));
    await show(game, "bob", false);
    await settle();
    expect(bob.closed).toHaveLength(1);
  });

  it("changes no row about a player: not to connect, to ping, to close, or to be seen", async () => {
    const game = await newGame();
    await pair(game);
    const token = await tokenOf(game, "bob");
    await inside(game, (store) => store.settle(store.now()));
    const before = await everything(game);
    const written = await inside(game, (store) => store.told(store.now()).rows_written);
    const alarm = await inside(game, (_store, _object, state) => state.storage.getAlarm());
    const bob = await connect(game, token);
    await ping(bob);
    expect(await appObject(env, game.app).friends({ id: "ann" }, "friends", 0)).toMatchObject({ people: [{ online: true }] });
    bob.socket!.close(1000);
    await settle();
    expect((await connect(game, token)).status).toBe(101);
    expect(await everything(game)).toEqual(before);
    // No alarm because of a connection, and nothing for the ping. One of 100 reads writes the line of the day, with no name on it.
    expect(await inside(game, (_store, _object, state) => state.storage.getAlarm())).toBe(alarm);
    expect((await inside(game, (store) => store.told(store.now()).rows_written)) - written).toBeLessThanOrEqual(4);
  });
});

describe("the call to connect", () => {
  it("says why not", async () => {
    const game = await newGame();
    await pair(game);
    const token = await tokenOf(game, "ann");
    const other = await newGame();
    expect(await connect(game, token, { Upgrade: "h2c" })).toMatchObject({ status: 426, body: { error: "upgrade_needed" } });
    expect((await call(`/public/${game.key}/online/connect`, "GET")).headers.get("Upgrade")).toBe("websocket");
    for (const wrong of [null, "sr_pt_wrong", await tokenOf(other, "ann"), `${token}x`]) expect(await connect(game, wrong), String(wrong)).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    // Only as the second name of the protocol: not alone, with a third, in a header or in the address.
    for (const names of [token, `other, ${token}`, `scoreroost, ${token}, more`]) expect((await connect(game, null, { "Sec-WebSocket-Protocol": names })).status).toBe(401);
    expect((await connect(game, null, { Authorization: `Bearer ${token}`, "Sec-WebSocket-Protocol": "scoreroost" })).status).toBe(401);
    expect((await connect(game, null, {}, `/online/connect?token=${token}`)).body.error).toBe("bad_request");
    expect(await connect(game, await tokenOf(game, "nobody"))).toMatchObject({ status: 409, body: { error: "not_shown" } });
    await event(game, "alone");
    await show(game, "alone");
    expect(await connect(game, await tokenOf(game, "alone"))).toMatchObject({ status: 409, body: { error: "no_friends_yet" } });
    await server(game, "PUT", "/players/ann/restricted", { on: true });
    expect(await connect(game, token)).toMatchObject({ status: 409, body: { error: "player_restricted" } });
    expect((await connect({ key: "sr_pk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, token)).body.error).toBe("bad_public_key");
    expect(await inside(game, (_store, _object, state) => state.getWebSockets().length)).toBe(0);
  });

  it("goes by the website of the key", async () => {
    const game = await newGame();
    await pair(game);
    const token = await tokenOf(game, "ann");
    expect(await connect(game, token, { Origin: "https://other.example" })).toMatchObject({ status: 403, body: { error: "origin_not_allowed" } });
    expect((await connect(game, token, { Origin: ORIGIN })).status).toBe(101);
    expect((await connect(game, token)).status).toBe(101); // A game on a phone sends none.
  });

  it("takes who connects from the token alone, whatever a header or the address says", async () => {
    const game = await newGame();
    await pair(game);
    await event(game, "cat");
    const [bob, token] = [await inside(game, (store) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = 'bob'")[0]!.handle), await tokenOf(game, "ann")];
    const said = await connect(game, token, { [CONNECT]: JSON.stringify({ player: "bob", ended: 0, key: "k" }) });
    expect(said.status).toBe(101);
    expect(await inside(game, (_store, _object, state) => state.getWebSockets().map((socket) => state.getTags(socket)))).toEqual([[expect.not.stringContaining(bob), `k ${game.key}`]]);
    expect(await seen(game, "ann")).toEqual({ bob: false });
    // The header alone opens nothing.
    expect((await connect(game, null, { [CONNECT]: JSON.stringify({ player: "bob", ended: 0, key: "k" }) })).status).toBe(401);
  });

  it("passes the open connection on as it is, and every other answer keeps its headers", async () => {
    const game = await newGame();
    await pair(game);
    const token = await tokenOf(game, "ann");
    const opened = await connect(game, token, { Origin: ORIGIN });
    expect([...opened.headers.keys()].filter((name) => !/^(upgrade|connection|sec-websocket-)/i.test(name))).toEqual([]);
    expect(opened.headers.get("Sec-WebSocket-Protocol")).toBe("scoreroost"); // And never the token.
    const refused = await connect(game, null, { Origin: ORIGIN });
    expect(Object.fromEntries(refused.headers)).toMatchObject({ "access-control-allow-origin": ORIGIN, vary: expect.stringContaining("Origin"), "cache-control": "no-store", "content-security-policy": "default-src 'none'; frame-ancestors 'none'", "x-frame-options": "DENY", "strict-transport-security": expect.any(String), "x-content-type-options": "nosniff" });
    const list = await worker(`${SITE}/v1/public/${game.key}/online`, { headers: { Origin: ORIGIN } });
    expect(Object.fromEntries(list.headers)).toMatchObject({ "access-control-allow-origin": ORIGIN, "x-frame-options": "DENY" });
  });

  it("hears a ping and nothing else", async () => {
    const game = await newGame();
    await pair(game);
    for (const said of ["Ping", "x".repeat(5000), "{}"]) {
      const ann = await online(game, "ann");
      ann.socket!.send(said);
      await settle();
      expect(ann.closed).toEqual([{ code: 1008, reason: "" }]);
      expect(await seen(game, "bob")).toEqual({ ann: false });
    }
  });

  it("has counts of its own, and a spending limit that is full refuses it", async () => {
    const game = await newGame();
    await pair(game);
    const token = await tokenOf(game, "ann");
    const limit = countingLimit("LIMIT_OPEN", 2);
    const tries = [];
    for (let i = 0; i < 3; i++) tries.push((await connect(game, token)).status);
    expect(tries).toEqual([101, 101, 429]);
    limit.mockRestore();
    const keys = vi.spyOn(env.LIMIT_PUBLIC, "limit");
    await connect(game, token);
    await server(game, "GET", "/players/ann/friends");
    const { code } = (await server(game, "POST", "/players/ann/move-code", {})).body;
    expect(code).toBeDefined();
    expect(keys.mock.calls.map(([{ key }]) => key)).toEqual([`${game.app.id} connects`]); // Not the one of the boards.
    await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ requests: { n: 0, per: "day" } }), game.app.id).run();
    const { judge } = await import("../worker/guard");
    await judge(env.DB);
    expect((await connect(game, token)).body.error).toBe("over_budget");
  });
});

describe("how many fit", () => {
  it("closes the oldest of a player's devices, and a guest of the game has one", async () => {
    const game = await newGame();
    await pair(game);
    const four = [];
    for (let i = 0; i < 4; i++) (later(i * SECOND), four.push(await online(game, "ann")));
    await settle();
    expect(four.map(({ closed }) => closed.length)).toEqual([1, 0, 0, 0]);
    const { secret } = (await fromGame(game, null, "POST", "/players", {})).body;
    const { code } = (await server(game, "POST", "/players/bob/friend-code", {})).body;
    expect((await fromGame(game, secret, "POST", "/friends", { code })).status).toBe(200);
    expect((await fromGame(game, secret, "PUT", "/friends", { show_online: true })).body.show_online).toBe(true);
    const { token } = (await fromGame(game, secret, "POST", "/player-tokens", {})).body;
    const two = [await connect(game, token), await connect(game, token)];
    await settle();
    expect(two.map(({ status, closed }) => [status, closed.length])).toEqual([[101, 1], [101, 0]]);
    expect((await fromGame(game, secret, "GET", "/friends")).body.people).toEqual([expect.objectContaining({ online: false })]); // Bob shows himself and is not there.
  });

  it("gives no room to a connection that stopped to ping, long before its hour is over", async () => {
    const game = await newGame();
    await pair(game);
    const full = ONLINE as { connections: number };
    const before = full.connections;
    try {
      full.connections = 2;
      const [one, two] = [await online(game, "ann"), await online(game, "ann")];
      expect((await connect(game, await tokenOf(game, "bob"))).body.error).toBe("online_full");
      later((ONLINE.late + 1) * SECOND);
      await online(game, "bob");
      await settle();
      expect([one, two].map(({ closed }) => closed.length)).toEqual([1, 1]);
    } finally {
      full.connections = before;
    }
  });

  it("counts the connects of guests of the game apart, so that they never keep the others out", async () => {
    const game = await newGame();
    await pair(game);
    const { secret } = (await fromGame(game, null, "POST", "/players", {})).body;
    const { token } = (await fromGame(game, secret, "POST", "/player-tokens", {})).body;
    vi.spyOn(env.LIMIT_PUBLIC, "limit").mockImplementation(async ({ key }) => ({ success: key !== `${game.app.id} connects guests` }));
    expect((await connect(game, token)).body.error).toBe("slow_down");
    await online(game, "ann");
  });

  it("answers online_full only after it closed the old ones, and guests never fill it up for the others", async () => {
    const game = await newGame();
    await pair(game);
    const full = ONLINE as { connections: number; made: number };
    const before = { ...full };
    try {
      Object.assign(full, { connections: 3, made: 1 });
      const guest = async () => {
        const { secret } = (await fromGame(game, null, "POST", "/players", {})).body;
        const { code } = (await server(game, "POST", "/players/bob/friend-code", {})).body;
        await fromGame(game, secret, "POST", "/friends", { code });
        await fromGame(game, secret, "PUT", "/friends", { show_online: true });
        return connect(game, (await fromGame(game, secret, "POST", "/player-tokens", {})).body.token);
      };
      const first = await guest();
      expect(first.status).toBe(101);
      const second = await guest();
      expect([second.status, second.body.error, second.headers.get("Retry-After")]).toEqual([503, "online_full", "300"]);
      const [ann, bob] = [await online(game, "ann"), await online(game, "bob")];
      expect((await connect(game, await tokenOf(game, "ann"))).body.error).toBe("online_full");
      later(ONLINE.minutes * MINUTE);
      // The tokens are an hour old too, so new ones. All three are old by now and make room.
      expect((await connect(game, await tokenOf(game, "ann"))).status).toBe(101);
      await settle();
      expect([first, ann, bob].map(({ closed }) => closed.length)).toEqual([1, 1, 1]);
    } finally {
      Object.assign(full, before);
    }
    expect(ONLINE.made).toBeLessThan(ONLINE.connections);
  });
});

describe("the count", () => {
  it("is null for a few, has each player once, leaves out who is hidden, and stands for a minute", async () => {
    const game = await newGame();
    await pair(game);
    const ids = Array.from({ length: ONLINE.least }, (_, i) => `p${i}`);
    for (const id of ids) (await event(game, id), await show(game, id), await befriend(game, id, "bob"));
    for (const id of ids.slice(1)) await online(game, id);
    await online(game, ids[1]!); // A second device.
    const count = () => appObject(env, game.app).onlineCount();
    expect(await count()).toEqual({ online: null });
    await online(game, ids[0]!);
    expect(await count()).toEqual({ online: null }); // As it was, for a minute.
    later(ONLINE.kept * SECOND);
    expect(await count()).toEqual({ online: ids.length });
    expect((await fromGame(game, null, "GET", "/online")).body).toEqual({ online: ids.length });
    // Who hides is closed at once, and a new connection of theirs does not count.
    await server(game, "PUT", `/players/${ids[0]}/hidden`, { from: "public" });
    expect((await connect(game, await tokenOf(game, ids[0]!))).status).toBe(101);
    later(2 * ONLINE.kept * SECOND);
    expect(await count()).toEqual({ online: null });
  });

  it("goes in steps of ten, so that nobody sees one player leave", async () => {
    const game = await newGame();
    await pair(game);
    for (let i = 0; i < 14; i++) (await event(game, `p${i}`), await show(game, `p${i}`), await befriend(game, `p${i}`, "bob"), await online(game, `p${i}`));
    expect(await appObject(env, game.app).onlineCount()).toEqual({ online: 10 });
  });

  it("belongs to a public key, and no secret key or player token is asked for", async () => {
    const game = await newGame();
    expect((await call(`/public/sr_pk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/online`, "GET")).status).toBe(401);
    expect((await fromGame(game, null, "GET", "/online?more=1")).status).toBe(400);
    expect((await server(game, "GET", "/online")).status).toBe(404);
  });
});

/* ---- What ends a connection at once. ---- */

/** What each of these ends: the connection of ann, whose friend bob is open too. `both`: his goes as well. */
const ENDS: Record<string, { both?: true; end: (game: Game) => Promise<unknown> }> = {
  "the player's own no": { end: (game) => show(game, "ann", false) },
  "a deletion": { end: (game) => server(game, "DELETE", `/players/ann?occurred_at=${encodeURIComponent(new Date(Date.now() + 1).toISOString())}`) },
  "a player who is only kept": { end: (game) => server(game, "PUT", "/players/ann/restricted", { on: true }) },
  "a player whom the developer hid": { end: (game) => server(game, "PUT", "/players/ann/hidden", { from: "everyone" }) },
  "a player who hid themself": { end: (game) => server(game, "PUT", "/players/ann/hidden", { from: "public", by_player: true }) },
  "a merge into another player": {
    end: async (game) => {
      await event(game, "stays");
      await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE player SET guest = 1 WHERE external_id = 'ann'")));
      return server(game, "POST", "/players/stays/merge", { guest: "ann", add: true });
    },
  },
  "ended secrets": { end: async (game) => (await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE player SET device = 2 WHERE external_id = 'ann'"))), server(game, "POST", "/players/ann/end-secrets", {})) },
  "a sign-in that is taken away": {
    end: async (game) => {
      const [first, second] = ["A", "B"].map((one) => `pl_${one.repeat(32)}`);
      await inside(game, (store) => store.change(store.now(), () => [first, second].forEach((id, i) => store.all("INSERT INTO joined_sign_in (id, player, provider, added) VALUES (?, (SELECT number FROM player WHERE external_id = 'ann'), 'google', ?)", id!, i))));
      const { sign_ins } = (await server(game, "GET", "/players/ann")).body;
      return server(game, "DELETE", `/players/ann/sign-ins/${sign_ins[1].id}`);
    },
  },
  "online status that goes off": { both: true, end: (game) => server(game, "POST", "/setup", { online: false }) },
  "friends that go off": { both: true, end: (game) => server(game, "POST", "/setup", { friends: null }) },
  "a public key that is revoked": { both: true, end: async (game) => (await owner(game)).post(`/api/apps/${game.app.id}/public-keys/revoke`, { key: game.key }) },
  "a website that is taken off the key": { both: true, end: async (game) => (await owner(game)).open(`/api/apps/${game.app.id}/public-keys`, { method: "PATCH", body: JSON.stringify({ key: game.key, origins: [] }), headers: { "Content-Type": "application/json", Origin: SITE, "Sec-Fetch-Mode": "cors" } }) },
  "an app that we suspend": { both: true, end: async (game) => desk("PATCH", `/apps/${game.app.id}`, { status: "suspended" }) },
  "a studio that we stop": { both: true, end: async (game) => desk("POST", `/studios/${game.actor.workspace}/freeze`, { frozen: true }) },
  "an owner whom we stop": { both: true, end: async (game) => {
      const { email } = await owner(game);
      return desk("POST", `/people/${await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first("id")}/freeze`, { frozen: true });
    } },
  "an app that is deleted": { both: true, end: ({ app }) => deleteApp(env, app).then(() => ({ status: 200 })) },
  "a studio that is deleted": { both: true, end: ({ actor }) => deleteStudio(env, actor.workspace).then(() => ({ status: 200 })) },
};
const deskOf = new Person(env.OPS_ROOT_EMAIL);
let deskIsIn = false;
async function desk(method: string, path: string, body: unknown) {
  if (!deskIsIn) (await deskOf.signIn(), (deskIsIn = true));
  return deskOf.open(`/api/ops${path}`, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: SITE, "Sec-Fetch-Mode": "cors" } });
}
/** Somebody who can sign in, as an owner of this game's studio too. */
async function owner(game: Game) {
  const one = new Person(`${game.actor.workspace}@made.test`, false);
  await one.signIn();
  await env.DB.prepare(`UPDATE member SET user = (SELECT id FROM "user" WHERE email = ?) WHERE workspace = ? AND role = 'owner'`).bind(one.email, game.actor.workspace).run();
  return one;
}

describe("ends at once", () => {
  it.each(Object.entries(ENDS))("%s", async (_what, { both, end }) => {
    const game = await newGame();
    await pair(game);
    const [ann, bob] = [await online(game, "ann"), await online(game, "bob")];
    const said = (await end(game)) as { status: number };
    expect(said.status).toBe(200);
    await settle();
    expect([ann.closed, bob.closed.length]).toEqual([[{ code: 1000, reason: "" }], both ? 1 : 0]);
  });

  it("lets nobody in again with a player token from before the secrets were ended", async () => {
    const game = await newGame();
    await pair(game);
    const old = await tokenOf(game, "ann");
    await ENDS["ended secrets"]!.end(game);
    expect((await connect(game, old)).body?.error).toBe("bad_player_token");
    expect((await connect(game, await tokenOf(game, "ann"))).status).toBe(101);
  });

  it("a public key that an agent revokes", async () => {
    vi.useRealTimers();
    const [person, agent] = [new Person("online-key@scoreroost.test"), new Agent()];
    await agent.ask(person);
    const { app: id } = (await agent.use("create_app", { name: "Keys" })).body;
    const app = await appNow(id);
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(id).first<{ workspace: string }>())!;
    const actor = await ownerOf(workspace);
    const { addPublicKey } = await import("../worker/public-keys");
    const { key } = (await addPublicKey(env.DB, actor, app, { name: "game", origins: [] })) as { key: string };
    const game = { app, key, secret: await secretFor(actor, app), actor };
    await server(game, "POST", "/setup", { friends: "open", online: true, boards: [{ key: "wins", title: "Wins", mode: "best" }] });
    await pair(game);
    const ann = await online(game, "ann");
    expect((await agent.use("revoke_public_key", { app: id, key })).body).toMatchObject({ revoked: true });
    await settle();
    expect(ann.closed).toHaveLength(1);
  });

  it("the keys of somebody who leaves the studio", async () => {
    const game = await newGame();
    await pair(game);
    const boss = await owner(game);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('gone-member', '', 'gone-member@made.test', 1, 0, 0)`),
      env.DB.prepare("INSERT INTO member VALUES (?, 'gone-member', 'admin', 0)").bind(game.actor.workspace),
      env.DB.prepare("UPDATE public_key SET created_by = 'gone-member' WHERE key = ?").bind(game.key),
    ]);
    const ann = await online(game, "ann");
    const res = await boss.open(`/api/people/${game.actor.workspace}/members/gone-member`, { method: "DELETE", body: JSON.stringify({ stop_keys: true }), headers: { "Content-Type": "application/json", Origin: SITE, "Sec-Fetch-Mode": "cors" } });
    expect(res.status, await res.text()).toBe(200);
    await settle();
    expect(ann.closed).toHaveLength(1);
  });

  it("a test app that is reset, and one key leaves those of another alone", async () => {
    const game = await newGame();
    await pair(game);
    const test = await appNow(((await createTestApp(env, game.actor, game.app)) as App).id);
    expect(await appObject(env, test).setup()).toMatchObject({ friends: "open", online: true });
    const secret = await secretFor(game.actor, test);
    const { addPublicKey } = await import("../worker/public-keys");
    const { key } = (await addPublicKey(env.DB, game.actor, test, { name: "test", origins: [] })) as { key: string };
    const tested = { app: test, key, secret, actor: game.actor };
    await pair(tested);
    const [ann, other] = [await online(tested, "ann"), await online(game, "ann")];
    await appObject(env, test).closeOnline(game.key);
    await settle();
    expect(ann.closed).toEqual([]);
    expect((await server(tested, "POST", "/clock/reset", {})).status).toBe(200);
    await settle();
    expect([ann.closed.length, other.closed.length]).toEqual([1, 0]);
  });

  it("nothing when the change fails, or is only tried", async () => {
    const game = await newGame();
    await pair(game);
    const ann = await online(game, "ann");
    await inside(game, (store) => {
      expect(() => store.change(store.now(), () => (store.leave("all"), (() => { throw new Error("made up"); })()))).toThrow("made up");
      store.undone(() => store.leave("all"));
      store.change(store.now(), () => store.all("UPDATE player SET no_segments = no_segments")); // Nothing is left over for the next one.
    });
    expect((await server(game, "POST", "/setup", { online: false, check: true })).body).toMatchObject({ saved: false, online: { result: "changed" } });
    await settle();
    expect(ann.closed).toEqual([]);
    expect(await seen(game, "bob")).toEqual({ ann: true });
  });

  it("a connection that opens while the key is stopped", async () => {
    const game = await newGame();
    await pair(game);
    const token = await tokenOf(game, "ann");
    // The gate has let it through, and before the object answers the key is stopped and its connections are closed.
    const connects = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockImplementation(async ({ key }) => {
      if (key.endsWith(" connects")) await env.DB.prepare("UPDATE public_key SET revoked = 1 WHERE key = ?").bind(game.key).run();
      return { success: true };
    });
    expect(await connect(game, token)).toMatchObject({ status: 401, body: { error: "bad_public_key" } });
    connects.mockRestore();
    await settle();
    expect(await inside(game, (_store, _object, state) => state.getWebSockets().filter(({ readyState }) => readyState === WebSocket.OPEN).length)).toBe(0);
  });
});

it("gives a new player with an old id nothing of the one before", async () => {
  const game = await newGame();
  await pair(game);
  await online(game, "ann");
  const old = await tokenOf(game, "ann");
  await server(game, "DELETE", `/players/ann?occurred_at=${encodeURIComponent(new Date(Date.now() + 1).toISOString())}`);
  expect((await connect(game, old)).body?.error).toBe("bad_player_token");
  later(5 * SECOND); // An event from before the deletion brings nobody back.
  await event(game, "ann");
  await befriend(game, "ann", "bob");
  await show(game, "ann");
  expect(await seen(game, "bob")).toEqual({ ann: false });
  expect((await connect(game, old)).body?.error).toBe("bad_player_token");
  expect((await connect(game, await tokenOf(game, "ann"))).status).toBe(101);
});

/* ---- The setting, a copy, a restore. ---- */

describe("the setting", () => {
  it("needs friends, goes with them, and a new start asks each player again", async () => {
    const game = await newGame();
    await pair(game);
    expect((await server(game, "POST", "/setup", { friends: null, online: true })).body.error).toBe("friends_off");
    expect((await server(game, "POST", "/setup", { complete: true, boards: [] })).status).toBe(200);
    expect((await server(game, "GET", "/setup")).body.online).toBe(true); // Left out, it stays.
    expect((await server(game, "POST", "/setup", { online: false })).body).toMatchObject({ online: { result: "changed" } });
    expect((await server(game, "POST", "/setup", { online: true })).body.saved).toBe(true);
    expect((await server(game, "GET", "/players/ann/friends")).body.show_online).toBe(false);
    await show(game, "ann");
    expect((await server(game, "POST", "/setup", { friends: null })).body).toMatchObject({ friends: { result: "changed" }, online: { result: "changed" } });
    expect((await server(game, "GET", "/setup")).body).not.toHaveProperty("online");
    expect((await server(game, "POST", "/setup", { online: true })).body.error).toBe("friends_off");
    // From requests to codes it stays, as friends do.
    const more = await newGame();
    await pair(more);
    await server(more, "POST", "/setup", { friends: "codes" });
    expect((await server(more, "GET", "/players/ann/friends")).body).toMatchObject({ mode: "codes", show_online: true });
    expect((await show(more, "ann", false)).status).toBe(200);
    expect((await show(more, "ann")).status).toBe(200);
  });

  it("is never on in an app for children, and an app that has it is not for them", async () => {
    const game = await newGame();
    expect((await server(game, "PUT", "/profile", { type: "game", name: "Nest", for_children: true })).body).toMatchObject({ error: "not_for_children", features: expect.arrayContaining(["friends", "online"]) });
    const small = await liveApp(game.actor, { name: "Small" });
    expect((await server(small, "PUT", "/profile", { type: "game", name: "Small", for_children: true })).status).toBe(200);
    expect((await server(small, "POST", "/setup", { friends: "codes", online: true })).body).toMatchObject({ error: "not_for_children", features: ["friends", "online"] });
  });

  it("goes off at a full limit, and on only with room", async () => {
    const game = await newGame();
    await pair(game);
    await limitRows(game.app.id, 0);
    expect((await show(game, "ann", false)).status).toBe(200);
    expect((await show(game, "ann")).status).toBeGreaterThan(400);
    expect((await server(game, "POST", "/setup", { online: false })).body).toMatchObject({ saved: true });
    expect((await server(game, "POST", "/setup", { online: true })).body.error).toBe("over_budget");
  });

  it("lets an agent turn it on only after its person agreed", async () => {
    vi.useRealTimers();
    const [ann, agent] = [new Person("online@scoreroost.test"), new Agent()];
    await agent.ask(ann);
    const { app } = (await agent.use("create_app", { name: "Nest" })).body;
    const asked = (await agent.use("save_setup", { app, friends: "codes", online: true })).body;
    expect(asked).toMatchObject({ error: "ask_the_person", needs: [{ feature: "online" }] });
    expect((await agent.use("save_setup", { app, friends: "codes", online: true, person_agreed: ["online"] })).body).toMatchObject({ saved: true });
    expect((await agent.use("get_setup", { app })).body).toMatchObject({ online: true });
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(workspace).run();
    expect((await agent.use("save_setup", { app, online: false })).body.error).toBe("not_allowed");
  });
});

describe("a copy", () => {
  it("has the player's switch and never whether they were there", async () => {
    const game = await newGame();
    await pair(game);
    await online(game, "ann");
    const copy = (await server(game, "GET", "/players/ann")).body;
    expect(copy.friends).toMatchObject({ show_online: true });
    expect(JSON.stringify(copy)).not.toMatch(/"online"|last_seen|opened/);
    await event(game, "cat");
    await show(game, "cat"); // Without a friend, only the switch.
    await inside(game, (store) => expect(friendsOfCopy(store, store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'cat'")[0]!.number, store.now())).toEqual({ show_online: true }));
  });

  it("ends every connection when it is restored, and brings back the app's setting of now and nobody's yes", async () => {
    const game = await newGame();
    await pair(game);
    await event(game, "cat");
    await show(game, "cat");
    await backUp(env, Date.now());
    const text = await (await env.BACKUPS.get(`apps/${game.app.id}/${dateOf(Date.now())}.jsonl`))!.text();
    expect(text).toContain('{"online":true}');
    expect(text).toContain('{"friends_of":"cat","show_online":true,"bonds":[]}');
    const ann = await online(game, "ann");
    await restoreApp(env, await appNow(game.app.id), dateOf(Date.now()));
    await settle();
    expect(ann.closed).toHaveLength(1);
    expect((await server(game, "GET", "/setup")).body).toMatchObject({ friends: "open", online: true });
    expect((await server(game, "GET", "/players/ann/friends")).body).toMatchObject({ show_online: false, people: [{ player: "bob" }] });
    // Off since the copy: it stays off, in the first try and in the second.
    await server(game, "POST", "/setup", { online: false });
    for (let i = 0; i < 2; i++) {
      await restoreApp(env, await appNow(game.app.id), dateOf(Date.now()));
      await inside(game, (store) => expect(readSetup(store)).not.toHaveProperty("online"));
    }
  });

  it("stays off when a restore that stopped goes on", async () => {
    const game = await newGame();
    await pair(game);
    await backUp(env, Date.now());
    await server(game, "POST", "/setup", { online: false });
    const app = await appNow(game.app.id);
    // After it emptied the app, so that only the copy from right before says what stood.
    const stops = vi.spyOn(AppObject.prototype, "restorePart").mockImplementationOnce(async () => {
      throw new Error("made up");
    });
    await expect(restoreApp(env, app, dateOf(Date.now()))).rejects.toThrow("made up");
    stops.mockRestore();
    await inside(game, (store) => expect(store.all("SELECT 1 FROM player")).toEqual([]));
    await restoreApp(env, app, dateOf(Date.now()));
    await inside(game, (store) => expect([readSetup(store).friends, "online" in readSetup(store)]).toEqual(["open", false]));
  });
});

it("moves the switch of a guest to an account that is new, and ends the guest's connection", async () => {
  const game = await newGame();
  await pair(game);
  await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE player SET guest = 1 WHERE external_id = 'ann'")));
  const ann = await online(game, "ann");
  expect((await server(game, "POST", "/players/account/merge", { guest: "ann", add: true })).status).toBe(200);
  await settle();
  expect(ann.closed).toHaveLength(1);
  expect((await server(game, "GET", "/players/account/friends")).body).toMatchObject({ show_online: true, people: [{ player: "bob", online: false }] });
  expect(await seen(game, "bob")).toEqual({ account: false });
});

it("costs an event nothing", async () => {
  const cost = async (on: boolean) => {
    const game = await newGame({ on });
    for (const id of ["ann", "bob"]) await event(game, id);
    await befriend(game, "ann", "bob");
    if (on) (await show(game, "ann"), await online(game, "ann"));
    return inside(game, (store) => {
      const run = () => {
        const [written, read] = [store.told(store.now()).rows_written, store.rowsRead];
        countEvent(store, { player: "ann", key: randomBytes(8).toString("hex"), at: store.now(), scores: [{ board: "wins", score: 50 }] } as never, LOTS, store.now());
        const now = store.rowsRead;
        return [store.told(store.now()).rows_written - written, now - read];
      };
      return run();
    });
  };
  expect(await cost(true)).toEqual(await cost(false));
});

/* Messages come over the same connection. Their own part writes them: here a change notes one by hand. */
describe("a connection that is only for messages", () => {
  const messages = (game: Game, on = true) => inside(game, (store) => store.change(store.now(), () => savePart(store, "messages", on ? {} : null)));
  const handleOf = (game: Game, id: string) => inside(game, (store) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", id)[0]!.handle);
  const note = async (game: Game, id: string, message: object) => {
    const handle = await handleOf(game, id);
    await inside(game, (store) => store.change(store.now(), () => store.note(handle, message)));
    await settle();
  };

  it("opens without online status, without a yes and without a friend, and says of nobody that they are here", async () => {
    const game = await newGame({ on: false });
    await event(game, "ann");
    expect(await connect(game, await tokenOf(game, "ann"))).toMatchObject({ status: 409, body: { error: "online_off" } });
    await messages(game);
    const ann = await online(game, "ann");
    expect(await inside(game, (_, object, state) => state.getWebSockets().map((socket) => (socket.deserializeAttachment() as any).counts))).toEqual([false]);
    expect(ann.status).toBe(101);

    const other = await newGame();
    await messages(other);
    await pair(other);
    await show(other, "ann", false);
    await online(other, "ann");
    const bob = await online(other, "bob");
    expect(await seen(other, "bob")).toEqual({ ann: undefined });
    expect(await seen(other, "ann")).toEqual({ bob: undefined }); // Who doesn't show themself sees nobody.
    expect(await inside(other, (_, object, state) => state.getWebSockets().map((socket) => (socket.deserializeAttachment() as any).shown).sort())).toEqual([false, true]);
    expect(await inside(other, (store) => ["ann", "bob"].map((id) => store.isHere(store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", id)[0]!.handle)))).toEqual([true, true]);
    bob.socket!.close();
  });

  it("hands over what a change noted, to every connection of that player, and nothing of a change that is undone", async () => {
    const game = await newGame({ on: false });
    await messages(game);
    for (const id of ["ann", "bob"]) await event(game, id);
    const [phone, tablet, bob] = [await online(game, "ann"), await online(game, "ann"), await online(game, "bob")];
    await note(game, "ann", { id: "m1", kind: "goal.done" });
    const line = JSON.stringify({ type: "message", message: { id: "m1", kind: "goal.done" } });
    const lines = (one: Opened) => one.heard.filter((said) => said.includes("\"type\""));
    expect([phone, tablet, bob].map(lines)).toEqual([[line], [line], []]);

    const handle = await handleOf(game, "ann");
    await inside(game, (store) => {
      expect(() => store.change(store.now(), () => (store.note(handle, { id: "failed" }), void (() => { throw new Error("made up"); })()))).toThrow("made up");
      store.undone(() => store.note(handle, { id: "tried" }));
      store.change(store.now(), () => store.all("UPDATE player SET no_segments = no_segments"));
    });
    await settle();
    expect(lines(phone)).toEqual([line]);
  });

  it("makes the game connect again when the player starts to show themself, and closes when messages end", async () => {
    const game = await newGame();
    await messages(game);
    await event(game, "ann");
    const first = await online(game, "ann");
    expect((await show(game, "ann")).status).toBe(200);
    await settle();
    expect(first.closed).toHaveLength(1);
    const second = await online(game, "ann"); // Without a friend yet. The first one sees them at once.
    await event(game, "bob");
    await show(game, "bob");
    await befriend(game, "ann", "bob");
    expect(await seen(game, "bob")).toEqual({ ann: true });
    await messages(game, false);
    await settle();
    expect(second.closed).toHaveLength(1);
  });

  it("still refuses a player whom the developer only keeps, and one who is not here", async () => {
    const game = await newGame();
    await messages(game);
    await event(game, "ann");
    const [ann, nobody] = [await tokenOf(game, "ann"), await tokenOf(game, "nobody")];
    expect(await connect(game, nobody)).toMatchObject({ body: { error: "not_shown" } });
    await inside(game, (_, object) => object.restrict("ann", true, LOTS));
    expect(await connect(game, ann)).toMatchObject({ body: { error: "player_restricted" } });
  });

  it("gives its place to a player who shows their status when the app is full", async () => {
    const game = await newGame();
    await messages(game);
    await pair(game);
    for (const id of ["cat", "dan"]) await event(game, id);
    const [cat, dan] = [await tokenOf(game, "cat"), await tokenOf(game, "dan")];
    const full = ONLINE.connections;
    (ONLINE as { connections: number }).connections = 1;
    try {
      const quiet = await connect(game, cat);
      expect(quiet.status).toBe(101);
      expect((await connect(game, dan)).body).toMatchObject({ error: "online_full" }); // Only for messages too, so it waits.
      const ann = await online(game, "ann");
      await settle();
      expect([quiet.closed.length, ann.closed.length]).toEqual([1, 0]);
      expect((await connect(game, await tokenOf(game, "bob"))).body).toMatchObject({ error: "online_full" });
    } finally {
      (ONLINE as { connections: number }).connections = full;
    }
  });
});
