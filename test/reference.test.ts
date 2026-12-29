import { createExecutionContext, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { PAGES, build, check, fontsOf, styles } from "../scripts/site";
import { FIRST_GOAL } from "../site/features";
import { START, TOOLS, guides, startEvent } from "../site/guides";
import { jsonOf } from "../site/reference";
import { MOST_RUNS } from "../worker/app-object/custom";
import { MOST_PASSKEYS } from "../worker/app-object/passkey";
import { app as copy } from "../worker/app";
import { takeOne } from "../worker/limit";
import { liveRoom } from "../worker/live";
import { ModuleRoom } from "../worker/module-room";
import type { RoomWords } from "../worker/module-room-shapes";
import { GROUPS, INVITES, INVITE_LINKS, CREATIONS, MATCHMAKING, MODULE, MODULE_ROOMS, MOST_JOINS, MOST_SIGN_INS, ONLINE, PROOFS, ROOMS, STAND_INS } from "../worker/numbers";
import { MOST_ACTIONS } from "../worker/app-object/simulate";
import { AppObject, appObject } from "../worker/app-object";
import { queue } from "../worker/app-object/outbox";
import { saveRule, saveSetup } from "../worker/app-object/setup";
import { addOutsideKey } from "../worker/outside-keys";
import { runCup } from "../worker/app-object/tournament";
import { type Actor, type App, PREFIX, addKey, createApp, createTestApp, hashOfKey } from "../worker/apps";
import { APP_TABLES } from "../worker/end-dates";
import { CANNOT, CONDITION_NAMES, EFFECTS, ITEMS_SETUP, MODULE_ROOMS_SETUP, MODULE_ROOM_GAME, guide } from "../worker/guide";
import { addPublicKey, sealGuest, sealNonce, sealSignedIn, sealSteamKey } from "../worker/public-keys";
import { solve } from "../worker/puzzle";
import { savePlayClient } from "../worker/sign-in-ids";
import { forgetRefusals } from "../worker/steam";
import { publicReads } from "../worker/public";
import { type Reason, statusOf } from "../worker/reasons";
import { stopsOld } from "../worker/which-key";
import { ALL_CALLS, type Call, EXAMPLE_BOARDS, EXAMPLE_MESSAGE, EXAMPLE_NOW, EXAMPLE_OPENS, EXAMPLE_SOCIAL, EXAMPLE_CUP, EXAMPLE_AWAY_KIND, EXAMPLE_ROOM_KIND, EXAMPLE_WEBHOOK, LIMITS, APP, SITE, alwaysOf } from "../worker/reference";
import { NAMES, WEBHOOK_EVENTS, boardPart, origins, setup as setupSchema } from "../worker/schemas";
import { TEMPLATES } from "../worker/templates";
import { v1 } from "../worker/v1";
import { CALLS, refuse, topPart } from "../worker/wire";
import { authenticator } from "./authenticator";
import { liveApp, madeStudio, secretFor, worker } from "./agent";
import { accountFile, askedOfGoogle, giveGoogleKey } from "./google";
import { part, png } from "./picture-files";
import { limitRows, room } from "./room";

const actor = (workspace: string): Actor => ({ user: `user of ${workspace}`, workspace, role: "owner" });
const ask = async (path: string, init: RequestInit = {}, base = "https://scoreroost.test") => {
  const res = await exports.default.fetch(`${base}${path}`, init);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};

/** A new app with a secret key and a public key, as a developer has them. */
async function newApp(workspace: string) {
  await madeStudio(workspace);
  return liveApp(actor(workspace), { origins: ["https://game.example"] });
}
type Made = Awaited<ReturnType<typeof newApp>>;

// The examples name one moment, so the clock stands still there for the whole file.
// Nothing leaves the test: a webhook of the examples is answered here.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(EXAMPLE_NOW));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => (input === RULES_HOOK ? judge(JSON.parse(String(init!.body)).type) : null) ?? askedOfGoogle(input as string, init) ?? (String(input).startsWith("https://fcm.") ? Response.json({ name: "made-up" }) : new Response(null, { status: 204 })));
});
afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The test app of an app, with a key of its own. */
async function testAppOf(workspace: string, { app }: Made) {
  const test = (await createTestApp(env, actor(workspace), app)) as App;
  const secret = await secretFor(actor(workspace), test);
  return { app: test, secret, key: "" };
}

/** A message in the outbox, as a period that closed makes one. */
const message = (made: Made) =>
  runInDurableObject(appObject(env, made.app), ({ store }) => store.change(store.now(), () => queue(store, "period.closed", { board: "daily", of: 0, top: [] }, store.now())));

/** The calls with which a game without a server writes, and those that its player secret opens. */
const ofGames = (call: Call) => call.by.includes("guest") || call.method !== "GET" && call.path.startsWith("/v1/public/");

/** An app with the board that the examples of a game without a server name. */
async function arcadeApp(workspace: string) {
  const made = await newApp(workspace);
  const board = { key: "arcade", title: "Arcade", mode: "best", public: true, most: 10_000, run_code: true, least_seconds: 10, unchecked: true };
  expect((await send(made, "POST", "/v1/boards", { boards: [board] })).status).toBe(200);
  return made;
}

/** An app that counts purchases, with a key at Google: test/google.ts. */
async function shopApp(workspace: string) {
  const made = await newApp(workspace);
  const setup = { currencies: [{ key: "gems", title: "Gems" }], products: [{ key: "gems-100", title: "100 gems", kind: "once", google: "gems_100", gives: [{ currency: "gems", amount: 100 }] }, { key: "hat", title: "Hat", kind: "once", google: "other", gives: [{ currency: "gems", amount: 1 }] }], purchases: { google: "com.example.game", from: "everyone" } };
  expect((await send(made, "POST", "/v1/setup", setup)).status).toBe(200);
  expect(await giveGoogleKey(actor(workspace), made.app)).toHaveProperty("id");
  return made;
}

const RINGS = /\/push(-key|\/|$)/;
/** An app with push for browsers and for the phones of one Firebase project, with a player of its server and one of its game. */
async function pushApp(workspace: string) {
  const made = await newApp(workspace);
  expect((await send(made, "POST", "/v1/setup", { messages: { push: { web: true } } })).status).toBe(200);
  expect(await addOutsideKey(env.DB, actor(workspace), { kind: "fcm", file: (await accountFile()).replaceAll("made-up-game", "my-game") })).toHaveProperty("id");
  expect((await sendEvent(made, { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
  const { player, secret } = (await ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string };
  return { ...made, player, guest: secret };
}

const LEVELS = { from: "everyone", contact: "https://game.example/report", tags: [{ key: "hard", title: "Hard" }] };
/** An app whose players build and share, with two players of its server and two guests of its game. */
async function buildersApp(workspace = "builders", more: object = {}) {
  const app = await newApp(workspace);
  expect((await send(app, "POST", "/v1/setup", { creations: { ...LEVELS, ...more } })).status).toBe(200);
  for (const id of ["u_1001", "u_1002"]) expect((await sendEvent(app, { player: id, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
  const guest = async () => (await ask(`/v1/public/${app.key}/players`, { method: "POST", body: "{}" })).body.secret as string;
  return { app, maker: await guest(), friend: await guest(), code: "" };
}

/** An app with online status, and two friends of whom the first shows themself. */
async function onlineApp(workspace: string) {
  const made = await newApp(workspace);
  expect((await send(made, "POST", "/v1/setup", { friends: "open", online: true })).status).toBe(200);
  for (const id of ["u_1", "u_2"]) expect((await sendEvent(made, { player: id, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
  expect((await send(made, "PUT", "/v1/players/u_1/friends/u_2", { as: "friend", agreed: true })).status).toBe(200);
  expect((await send(made, "PUT", "/v1/players/u_1/friends", { show_online: true })).status).toBe(200);
  return { ...made, token: async (player: string) => (await send(made, "POST", "/v1/player-tokens", { player })).body.token as string };
}

const ofItems = ({ path }: Call) => /\/(items|gift-codes|worn|redeem)(\/|$)/.test(path);
/** The shop of the guide, where guests may buy too, with a player of the server and one of the game. Both have 500 coins. */
async function stallApp(workspace: string) {
  const made = await arcadeApp(workspace);
  expect((await send(made, "POST", "/v1/setup", { ...ITEMS_SETUP, item_use: { from: "everyone", show: true } })).status).toBe(200);
  const { player, secret } = (await ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string };
  expect((await sendEvent(made, { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
  for (const id of ["u_1001", player]) expect((await send(made, "POST", `/v1/players/${id}/points`, { currency: "coins", amount: 500, reason: "start" }, { "Idempotency-Key": "start" })).status).toBe(200);
  expect((await send(made, "POST", `/v1/players/${player}/items`, { item: "potion", amount: 3 }, { "Idempotency-Key": "potions" })).status).toBe(200);
  return { ...made, player, guest: secret };
}

/** The app of the examples for invites, links, groups and cards, with two friends of a server and two of the game. */
async function matesApp(workspace: string) {
  const made = await arcadeApp(workspace);
  expect((await send(made, "POST", "/v1/boards", { boards: [EXAMPLE_BOARDS.find(({ key }) => key === "high-score")!] })).status).toBe(200);
  expect(await send(made, "POST", "/v1/setup", EXAMPLE_SOCIAL)).toMatchObject({ status: 200 });
  for (const [player, score, done] of [["u_1001", 1500, 1], ["u_1002", 1200, 0]] as const) {
    expect((await sendEvent(made, { player, occurred_at: EXAMPLE_NOW, scores: [{ board: "high-score", score }], ...(done && { actions: [{ name: "puzzle_done" }] }) })).status).toBe(200);
  }
  const guests = [];
  for (let i = 0; i < 2; i++) guests.push((await ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string });
  const [one, two] = guests as [{ player: string; secret: string }, { player: string; secret: string }];
  for (const [id, other] of [["u_1001", "u_1002"], [one.player, two.player]] as const) expect((await send(made, "PUT", `/v1/players/${id}/friends/${other}`, { as: "friend", agreed: true })).status).toBe(200);
  const handle = (id: string) => runInDurableObject(appObject(env, made.app), ({ store }) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", id)[0]!.handle);
  return { ...made, one, two, handle, token: async (player: string) => (await send(made, "POST", "/v1/player-tokens", { player })).body.token as string };
}

/** An app with live matches: two players of a server, who are guests of the game too, with their secrets and tokens. */
async function matchApp(workspace: string) {
  const made = await newApp(workspace);
  const boards = [{ key: "ratings", title: "Ratings", mode: "latest" }, { key: "tournament", title: "Tournament", mode: "latest" }, { key: "arcade", title: "Arcade", mode: "best", most: 10, run_code: true, least_seconds: 10, unchecked: true }];
  const ladders = [{ key: "ranked", title: "Ranked", board: "ratings", referee: "agree" }, { key: "judged", title: "Judged", board: "tournament", referee: "server" }];
  const free = { title: "x", seats: { least: 2, most: 2 }, moves: "free", matchmaking: { wait_seconds: 60 } };
  const rooms = [EXAMPLE_ROOM_KIND, { key: "judged", title: "Judged", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30, referee: "server" }, { ...free, key: "alone", matchmaking: null }, { ...free, key: "closed", off: true }, { ...free, key: "strict", referee: "server", ladder: "judged" }];
  const saved = await send(made, "POST", "/v1/setup", { boards, ladders, rooms });
  expect([saved.status, saved.body.error]).toEqual([200, undefined]);
  const people: Record<string, { player: string; secret: string; token: string }> = {};
  const newPlayer = async (name: string) => {
    const { player, secret } = (await ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" })).body;
    // As one who signed in, so that nobody has the limits of a guest. The examples show the public handles of the reference.
    await runInDurableObject(appObject(env, made.app), ({ store }) => void store.all("UPDATE player SET guest = 0, handle = ? WHERE external_id = ?", ({ u_1001: "Tq0bXh6nRZ2a", u_1002: "m4VfLc9sKd1e" } as Record<string, string>)[name] ?? name.padEnd(12, "0"), player));
    return (people[name] = { player, secret, token: (await ask(`/v1/public/${made.key}/player-tokens`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: "{}" })).body.token });
  };
  for (const name of ["u_1001", "u_1002"]) await newPlayer(name);
  for (const name of ["u_1001", "u_1002"]) expect((await sendEvent(made, { player: name, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
  const game = (method: string, path: string, body?: unknown, by = "u_1001", headers: Record<string, string> = {}) => ask(`/v1/public/${made.key}${path}`, { method, headers: { Authorization: `Bearer ${people[by]?.secret ?? by}`, ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const connect = (path: string, by = "u_1001", headers: Record<string, string> = {}) => worker(`${SITE}/v1/public/${made.key}${path}`, { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `scoreroost, ${people[by]?.token ?? by}`, ...headers } });
  return { ...made, people, newPlayer, game, connect };
}

/** The developer's server that judges matches. A test can change what it says about something that a player leaves behind. */
const RULES_HOOK = "https://rules.example/hook";
const rulesSay: { left: () => Response | Promise<Response> } = { left: () => Response.json({ ok: true }) };
const judge = (type: string) => (type === "room.stand_in" ? rulesSay.left() : type === "room.move" ? Response.json({ state: {}, turn: { n: 1, seats: [0] } }) : new Response(null, { status: 204 }));
/** The same app with matches over days that this server judges. */
async function awayApp(workspace: string, more: object[] = []) {
  const made = await matchApp(workspace);
  expect((await send(made, "POST", "/v1/setup", { rooms: [EXAMPLE_AWAY_KIND, ...more] })).status).toBe(200);
  expect((await send(made, "POST", "/v1/webhooks", { url: RULES_HOOK, events: ["room.move"] })).status).toBe(200);
  return made;
}

/** An app with a tournament that is open now, with the id of the examples. Its players signed in, and hold gold. `joined`: who is in it already. */
async function cupApp(workspace: string, { joined = [] as string[], tournaments = [EXAMPLE_CUP] as object[], more = {} as object } = {}) {
  const made = await newApp(workspace);
  expect((await send(made, "POST", "/v1/setup", { currencies: [{ key: "gold", title: "Gold" }], ...more, tournaments })).body).toMatchObject({ saved: true });
  const secrets: Record<string, string> = {};
  const handles: Record<string, string> = { u_1001: "Tq0bXh6nRZ2a", u_1002: "m4VfLc9sKd1e", u_1003: "Zp7aWj3uYg5o" };
  for (const [id, gold] of [["u_1001", 100], ["u_1002", 50], ["u_1003", 1]] as const) {
    expect((await sendEvent(made, { player: id, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    expect((await send(made, "POST", `/v1/players/${id}/points`, { currency: "gold", amount: gold, reason: "start" }, { "Idempotency-Key": "start" })).status).toBe(200);
    secrets[id] = sealSignedIn(made.app.id, { id, handle: handles[id]!, until: Date.parse(EXAMPLE_NOW) + 1e9 });
  }
  const run = <T>(go: (store: AppObject["store"]) => T) => runInDurableObject(appObject(env, made.app), ({ store }) => go(store));
  const id = "Kq7vT2mXc9Rb";
  await run((store) => {
    for (const [player, handle] of Object.entries(handles)) store.all("UPDATE player SET handle = ?, device = 2 WHERE external_id = ?", handle, player);
    for (const { ref } of store.all<{ ref: string }>("SELECT ref FROM timer WHERE kind = 'cup' AND due <= ?", store.now())) store.change(store.now(), () => runCup(store, ref, store.now(), null));
    const [{ old }] = store.all<{ old: string }>("SELECT cup.id AS old FROM cup JOIN extra ON extra.id = tournament WHERE extra.kind = 'tournament' AND key = ?", (tournaments[0] as { key: string }).key) as [{ old: string }];
    store.all("UPDATE cup SET id = ? WHERE id = ?", id, old);
    store.all("UPDATE timer SET ref = ? WHERE kind = 'cup' AND ref = ?", id, old);
    store.forget();
  });
  for (const player of joined) expect((await send(made, "PUT", `/v1/tournaments/${id}/players/${player}`, {})).body).toMatchObject({ in: true });
  /** Goes on to the start of the first round. */
  const start = () => run((store) => ((store.offset = Date.parse(EXAMPLE_CUP.starts) - Date.now()), store.change(store.now(), () => runCup(store, id, store.now(), null)), store.forget()));
  const game = (method: string, path: string, body?: unknown, by = "u_1001") => ask(`/v1/public/${made.key}/tournaments${path}`, { method, headers: { Authorization: `Bearer ${secrets[by] ?? by}` }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const token = async (player = "u_1001") => (await send(made, "POST", "/v1/player-tokens", { player })).body.token as string;
  const idOf = (key: string) => run((store) => store.all<{ id: string }>("SELECT cup.id FROM cup JOIN extra ON extra.id = tournament WHERE extra.kind = 'tournament' AND key = ? ORDER BY starts", key)[0]!.id);
  return { ...made, id, secrets, run, start, game, token, idOf };
}

/** The same app with a public key too, for the sign-ins. */
const signInApp = async (made: Made): Promise<Made> => ({ ...made, key: ((await addPublicKey(env.DB, actor(made.app.workspace), made.app, { name: "game", origins: [] })) as { key: string }).key });
const nonceOf = async ({ key }: Made, provider = "google") => (await ask(`/v1/public/${key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider }) })).body.nonce as string;

/** A call as the reference writes it, with the keys of a real app. */
function request(call: Call, { key, secret }: Made, token = "", more: Record<string, string> = {}, base?: string) {
  const { params = {}, query = {}, headers = {}, body } = call.example;
  const path = call.path.replace(/:(\w+)/g, (_, name) => (name === "key" && call.path.startsWith("/v1/public/") ? key : params[name]!));
  const search = new URLSearchParams(Object.entries(query).map(([name, value]) => [name, String(value)])).toString();
  const bearer = call.by.includes("secret") ? secret : call.by.includes("player") || call.by.includes("guest") ? token : null;
  return ask(`${path}${search && `?${search}`}`, {
    method: call.method,
    headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), ...headers, ...more },
    body: call.file ?? (body && JSON.stringify(body)),
  }, base);
}

/** One request with a secret key. */
const send = ({ secret }: Made, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  ask(path, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
let keys = 0;
const sendEvent = (made: Made, body: unknown) => send(made, "POST", "/v1/events", body, { "Idempotency-Key": `event-${++keys}` });
const of = (board: string, more: object = {}, player = "u_2", occurred_at = EXAMPLE_NOW) => ({ player, occurred_at, scores: [{ board, score: 1, ...more }] });

const MATES = /\/invites|\/invite-links|\/referral$|\/groups|\/player-cards$|\/played-together$/;
const LOOKS: Record<string, object> = { u_1001: { avatar: 5 } };

/** What is new in each run is compared by its form. */
const FORMS: Record<string, RegExp> = { room: /^[0-9a-f]{32}$/, run: /^[A-Za-z0-9_-]{24}$/, code: /^[A-HJ-NP-Z2-9]{8}(..)?$/, id: /^([A-Za-z0-9_-]{16}|[0-9a-f]{32})$/, secret: /^sr_(wh|ps)_[A-Za-z0-9_-]{43,}$/, handle: /^[A-Za-z0-9_-]{12}$/, label: /^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d$/, token: /^sr_pt_[A-Za-z0-9_-]{40,}$/, next: /^[A-Za-z0-9_.-]{5,200}$/, receipt: /^sr_rc_[A-Za-z0-9_-]{100,}$/ };
const shape = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(shape);
  // The address of a card holds a sealed text. It starts at our own address, which a test sets.
  if (typeof value === "string" && value.endsWith("/card/...")) return expect.stringMatching(/^https:\/\/[^/]+\/card\/[A-Za-z0-9_-]{100,}$/);
  // So does the address of a drawing, and of a page of the docs.
  if (typeof value === "string" && (value.startsWith(`${SITE}/icons/`) || value.startsWith(`${APP}/docs/`))) return value.replace(/^https:\/\/[^/]+/, env.AUTH_ORIGIN);
  if (typeof value === "string" && value.endsWith("...")) return expect.any(String);
  if (!value || typeof value !== "object") return value;
  // An `id` with a dot is a domain, or one that is cut short: not the id of a webhook. A `room` in capitals is what a game wrote in an invite.
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, FORMS[name] && typeof inner === "string" && !(name === "id" && inner.includes(".")) && !(name === "room" && /[A-Z]/.test(inner)) && !(name === "label" && inner === "Quillon") ? expect.stringMatching(FORMS[name]) : shape(inner)]));
};

/** An app that can make module rooms: the module of the guide, a webhook for results and the kind. */
async function moduleApp(workspace: string, module = MODULE_ROOM_GAME, hook = true) {
  const made = await newApp(workspace);
  expect((await send(made, "PUT", "/v1/rules-module", module)).status).toBe(200);
  if (hook) expect((await send(made, "POST", "/v1/webhooks", { url: "https://game.example/results", events: ["room.result"] })).status).toBe(200);
  expect((await send(made, "POST", "/v1/setup", MODULE_ROOMS_SETUP)).status).toBe(200);
  return made;
}

describe("the reference", () => {
  it("has examples that are what the API answers, one after the other on a new app", async () => {
    const made = await newApp("examples");
    let [token, receipt, webhook, code] = ["", "", "", ""];
    let testing: Made | undefined;
    let arcade: Made | undefined;
    let signing: Made | undefined;
    let shop: Made | undefined;
    let matches: Awaited<ReturnType<typeof matchApp>> | undefined;
    let quiet: Made | undefined;
    let away: typeof matches;
    let offered = "";
    let [roomOfExample, roomCode] = ["", ""];
    let [guest, chooser, run, written, mate, friend, joined] = ["", "", "", "", "", "", ""];
    const device = authenticator();
    let options: any;
    let stall: Awaited<ReturnType<typeof stallApp>> | undefined;
    let mates: Awaited<ReturnType<typeof matesApp>> | undefined;
    let link = "";
    let builders: Awaited<ReturnType<typeof buildersApp>> | undefined;
    let bells: Awaited<ReturnType<typeof pushApp>> | undefined;
    let deviceId = "";
    for (const call of ALL_CALLS) {
      // Push, on its own app. The id of a device and the name of the copy's own key are new in each run.
      if (RINGS.test(call.path)) {
        bells ??= await pushApp("bells");
        const params = { ...call.example.params, ...(call.example.params?.device && { device: deviceId }) };
        const { status, body } = await request({ ...call, example: { ...call.example, params } } as Call, bells, bells.guest);
        if (body.id) deviceId = body.id;
        expect(deviceId).toMatch(/^[\w-]{32}$/);
        const answer = JSON.parse(JSON.stringify(call.example.answer).replaceAll((ALL_CALLS.find(({ id }) => id === "add-device")!.example.answer as { id: string }).id, deviceId));
        for (const one of answer.devices ?? []) if (one.channel === "web") one.app = expect.stringMatching(/^[\w-]{16}$/);
        expect([call.id, status, body]).toEqual([call.id, 200, call.id === "push-key" ? { key: expect.stringMatching(/^[\w-]{87}$/) } : answer]);
        continue;
      }
      // Invites, links, groups and cards, on their own app. The second player of a side is the friend, who accepts and types the code.
      if (MATES.test(call.path)) {
        if (!mates) {
          mates = await matesApp("mates");
          for (const id of ["u_1001", "u_1002"]) if (LOOKS[id]) expect((await send(mates, "PUT", `/v1/players/${id}`, { look: LOOKS[id], occurred_at: EXAMPLE_NOW })).status).toBe(200);
        }
        const second = /accept|use$/.test(call.path) || call.id.endsWith("list-invites");
        if (call.id === "group-board") expect((await send(mates, "PUT", "/v1/players/u_1002/groups", { groups: { city: "lisbon" } })).status).toBe(200);
        const params = { ...call.example.params };
        if (call.by.includes("guest") && params.other) params.other = await mates.handle(second ? mates.one.player : mates.two.player);
        if (params.code) params.code = link;
        const body = call.example.body && { ...call.example.body };
        if (body && "code" in body) body.code = link;
        if (body && "handles" in body) body.handles = [await mates.handle("u_1001")];
        const bearer = call.by.includes("guest") ? (second ? mates.two : mates.one).secret : call.by.includes("player") ? await mates.token("u_1001") : "";
        const { status, body: said } = await request({ ...call, example: { ...call.example, params, body } } as Call, mates, bearer);
        if (said.code) link = said.code;
        // The address has the id of the test's own app, and the code of this run.
        const text = JSON.stringify(call.example.answer).replace(/\/i\/[^/]+\/\w{8}/, `/i/${mates.app.id}/${link}`).replaceAll(`${APP}/i/`, `${env.AUTH_ORIGIN}/i/`);
        expect([call.id, status, said]).toEqual([call.id, 200, shape(JSON.parse(text))]);
        continue;
      }
      if (call.lines) continue; // A file, for a key of another kind: test/copies.test.ts.
      // An app that shows its players the platforms, and somebody who asks from Portugal.
      if (call.id === "public-platforms") {
        const shown = await signInApp(await newApp("shown"));
        expect((await send(shown, "POST", "/v1/setup", { show_platforms: true })).status).toBe(200);
        await runInDurableObject(appObject(env, shown.app), ({ store }) => {
          for (const [country, platform, count] of [["PT", "ios", 62], ["PT", "android", 38], ["US", "android", 56], ["US", "ios", 20], ["US", "web", 24]]) store.all("INSERT INTO open_day (day, country, platform, count) VALUES (?, ?, ?, ?)", EXAMPLE_NOW.slice(0, 10), country!, platform!, count!);
        });
        const res = await worker(`${env.AUTH_ORIGIN}/v1/public/${shown.key}/platforms`, { cf: { country: "PT" } });
        expect([call.id, res.status, await res.json()]).toEqual([call.id, 200, call.example.answer]);
        continue;
      }
      // A board with enough entries to know what is usual, and one score far above them.
      if (call.id === "list-unusual") {
        const marks = await newApp("marks");
        expect((await send(marks, "POST", "/v1/boards", { boards: [{ ...EXAMPLE_BOARDS[1]!, unusual: 4 }] })).status).toBe(200);
        expect((await send(marks, "POST", "/v1/import", { board: "high-score", entries: Array.from({ length: 30 }, (_, i) => ({ player: `other_${i}`, score: 1000 + 50 * i, occurred_at: EXAMPLE_NOW })) })).status).toBe(200);
        expect((await sendEvent(marks, { player: "u_1001", occurred_at: EXAMPLE_NOW, scores: [{ board: "high-score", score: 4800 }] })).status).toBe(200);
        const res = await worker(`${env.AUTH_ORIGIN}${call.path.replace(":board", "high-score")}`, { headers: { Authorization: `Bearer ${marks.secret}` } });
        expect([call.id, res.status, await res.json()]).toEqual([call.id, 200, shape(call.example.answer)]);
        continue;
      }
      // An app where one score of a game waits.
      if (call.id.endsWith("-proof") || call.id === "list-proofs") {
        const checks = await arcadeApp(call.id);
        await runInDurableObject(appObject(env, checks.app), ({ store }) => {
          store.all("INSERT INTO player (number, external_id, handle, created) VALUES (99, 'u_1001', 'h', 0)");
          store.all("INSERT INTO waiting_score SELECT ?, 99, id, '', 1500, ?, ?, 20, 'seed 7: up, up, left' FROM board WHERE key = 'arcade'", "Vx3nQ8rTz1LmK5cW", Date.parse(EXAMPLE_NOW), Date.parse(EXAMPLE_NOW) + PROOFS.days * 86_400_000);
        });
        const res = await worker(`${env.AUTH_ORIGIN}${call.path.replace(":id", "Vx3nQ8rTz1LmK5cW")}`, { method: call.method, headers: { Authorization: `Bearer ${checks.secret}` }, body: call.example.body && JSON.stringify(call.example.body) });
        expect([call.id, res.status, await res.json()]).toEqual([call.id, 200, call.example.answer]);
        continue;
      }
      // An app whose game reported a crash, and one with an A/B test that runs. The rows are those of the examples.
      if (call.id === "send-crash" || call.path.startsWith("/v1/crashes") || call.id === "list-experiments") {
        const health = await newApp(call.id);
        expect((await send(health, "POST", "/v1/setup", { crashes: true, config: [{ key: "enemy_speed", value: 5 }] })).status).toBe(200);
        await runInDurableObject(appObject(env, health.app), ({ store }) => {
          if (call.id === "send-crash") return;
          const first = Date.parse("2026-12-20T09:00:00Z");
          store.all("INSERT INTO crash VALUES ('9f2c41d07ab35e18', 'crash', 'NullReferenceException: at Enemy.Move () in Enemy.cs:41', ?, '2026-12-22', 2, 'open', NULL, 0)", first);
          store.all("INSERT INTO crash_day VALUES ('9f2c41d07ab35e18', '2026-12-22', '1.4.0', 'android', 310), ('9f2c41d07ab35e18', '2026-12-20', '1.4.0', 'ios', 30)");
          store.all("INSERT INTO crash_sample VALUES ('9f2c41d07ab35e18', '1.4.0', ?, 'android', 'Unity 6000.1', 'Object reference not set', ?)", first, "at Enemy.Move () in Enemy.cs:41\nat Level.Update ()");
          store.all("INSERT INTO experiment (id, key, title, settings_json, starts, until) VALUES (1, 'slower_enemies', 'Slower enemies', ?, '2026-12-15', '2026-12-29')", JSON.stringify({ variants: [{ enemy_speed: 3 }], goal: { action: "level_done" }, share: 50 }));
          store.all("INSERT INTO experiment_day VALUES (1, '2026-12-15', 0, 410, 61), (1, '2026-12-15', 1, 402, 88)");
        });
        const { status, body } = await request(call, health);
        expect([call.id, status, body]).toEqual([call.id, call.example.answer === null ? 204 : 200, call.example.answer]);
        if (call.id === "send-crash") expect((await send(health, "GET", "/v1/crashes")).body.crashes).toMatchObject([{ title: "NullReferenceException: at Enemy.Move () in Enemy.cs:41", count: 1 }]);
        continue;
      }
      // A tournament with two players, in an app of its own for each call: open, or in its first round.
      if (/\/tournaments\b/.test(call.path)) {
        const running = ["public-tournament", "guest-ready", "list-tournaments", "get-tournament", "tournament-result"].includes(call.id);
        const cup = await cupApp(`cups ${call.id}`, { joined: call.id === "guest-join-tournament" ? ["u_1002"] : call.id === "add-tournament-player" ? ["u_1001"] : ["u_1001", "u_1002"] });
        if (running) await cup.start();
        const { status, body } = await request(call, cup, call.by.includes("guest") ? cup.secrets.u_1001 : call.by.includes("player") ? await cup.token() : "");
        expect([call.id, status, body]).toEqual([call.id, 200, JSON.parse(JSON.stringify(call.example.answer).replaceAll(`${APP}/icons/`, `${env.AUTH_ORIGIN}/icons/`))]);
        continue;
      }
      // Strangers for a match over days, and what players leave behind: one after the other. The second player finds what the first one left.
      if (/\/stand-ins\/|\/rooms\/(find|against)/.test(call.path)) {
        away ??= await awayApp("away");
        const { params = {}, headers, body } = call.example;
        const second = ["guest-list-stand-ins", "guest-play-stand-in"].includes(call.id);
        const said = call.by.includes("guest")
          ? await away.game(call.method, call.path.replace("/v1/public/:key", "").replace(":kind", params.kind!), call.id === "guest-play-stand-in" ? { ...body, stand_in: offered } : body, second ? "u_1002" : "u_1001", headers)
          : await request(call, away);
        expect([call.id, said.status, said.body]).toEqual([call.id, 200, shape(call.example.answer)]);
        if (call.id === "guest-list-stand-ins") offered = said.body.stand_ins[0].id;
        continue;
      }
      // Module rooms, one after the other, in an app of their own with the module of the guide.
      if (call.path.startsWith("/v1/module-rooms")) {
        quiet ??= await moduleApp("module-rooms");
        const expected = call.example.answer as Record<string, unknown>;
        if (call.socket) {
          // The room of the examples before is over, so the player dials into another one.
          const { body } = await send(quiet, "POST", "/v1/module-rooms", { ...ALL_CALLS.find(({ id }) => id === "make-module-room")!.example.body, key: "m-1002" });
          const res = await worker(`${SITE}/v1/module-rooms/connect`, { headers: { Upgrade: "websocket", Origin: "https://game.example", "Sec-WebSocket-Protocol": `scoreroost, ${body.tickets.u_1001}` } });
          expect([call.id, res.status]).toEqual([call.id, 101]);
          const first = new Promise((done) => res.webSocket!.addEventListener("message", ({ data }) => done(JSON.parse(String(data)))));
          res.webSocket!.accept();
          expect([call.id, await first]).toEqual([call.id, expected]);
          res.webSocket!.close();
          continue;
        }
        const want = "tickets" in expected ? { ...expected, tickets: { u_1001: expect.any(String), u_1002: expect.any(String) }, connect: `${env.AUTH_ORIGIN.replace("http", "ws")}/v1/module-rooms/connect` } : "ticket" in expected ? { ticket: expect.any(String) } : expected;
        const { status, body } = await request(call, quiet);
        expect([call.id, status, body]).toEqual([call.id, 200, want]);
        continue;
      }
      // Live matches, one after the other in an app of their own.
      if (call.path.startsWith("/v1/rooms") || /\/(rooms|matchmaking|ratings)\b/.test(call.path)) {
        matches ??= await matchApp("matches");
        const { example } = call;
        // What one example answers, a later one sends: first the private room, then the one of the server.
        const path = call.path.replace("/v1/public/:key", "").replace(":room", roomOfExample).replace(":kind", example.params?.kind ?? "").replace(":id", example.params?.id ?? "");
        const search = new URLSearchParams(Object.entries(example.query ?? {}).map(([name, value]) => [name, String(value)])).toString();
        const body = example.body && ("code" in example.body ? { code: roomCode } : example.body);
        if (call.socket) {
          const res = await matches.connect(path);
          expect([call.id, res.status]).toEqual([call.id, 101]);
          const first = new Promise((done) => res.webSocket!.addEventListener("message", ({ data }) => done(JSON.parse(String(data)))));
          res.webSocket!.accept();
          if (call.id === "connect-matchmaking") res.webSocket!.send(JSON.stringify({ join: {} }));
          // The second player joined in the example before.
          const answer = call.id === "connect-room" ? { ...example.answer, seats: [(example.answer as any).seats[0], { seat: 1, status: "expected", computer: false }] } : example.answer;
          expect([call.id, await first]).toEqual([call.id, shape(answer)]);
          res.webSocket!.close();
          continue;
        }
        // Ratings come from matches: test/rooms-api.test.ts plays them. Here one stands as a match left it.
        if (call.id === "guest-ratings" || call.id === "get-ratings") {
          const player = call.id === "get-ratings" ? "u_1001" : matches.people.u_1001!.player;
          await runInDurableObject(appObject(env, matches.app), ({ store }) => void store.all("INSERT INTO rating (player, ladder, rating, games, period, disputes, at) SELECT number, (SELECT id FROM extra WHERE kind = 'ladder' AND key = 'ranked'), 1020, 1, '', 0, 1 FROM player WHERE external_id = ?", player));
        }
        // The match is over for the games, and it waits.
        if (call.id === "answer-room") await runInDurableObject(appObject(env, matches.app), ({ store }) => void store.all("UPDATE room SET state = 'waits', outcome_json = ? WHERE id = ?", JSON.stringify({ why: "server", counts: "later", result: null, seats: [0, 1] }), roomOfExample));
        if (call.id === "make-room") expect((await matches.game("DELETE", `/rooms/${roomOfExample}`, undefined, "u_1002")).status).toBe(200); // So that this one is the only open room.
        const said = call.by.includes("guest")
          ? await matches.game(call.method, path, body, call.id === "guest-join-room" ? "u_1002" : "u_1001", example.headers)
          : await send(matches, call.method, `${path}${search && `?${search}`}`, body);
        expect([call.id, said.status, said.body]).toEqual([call.id, 200, shape(example.answer)]);
        if (call.id === "guest-make-room" || call.id === "make-room") roomOfExample = said.body.room;
        if (call.id === "guest-make-room") roomCode = said.body.code;
        continue;
      }
      // It opens a connection, and its first message is the example. In an app of its own, because an answer above shows a list without a status.
      if (call.socket) {
        const seen = await onlineApp("seen");
        const res = await worker(`${SITE}/v1/public/${seen.key}/online/connect`, { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": call.example.headers!["Sec-WebSocket-Protocol"]!.replace("sr_pt_...", await seen.token("u_1")) } });
        expect([call.id, res.status]).toEqual([call.id, 101]);
        const first = new Promise((done) => res.webSocket!.addEventListener("message", ({ data }) => done(JSON.parse(String(data)))));
        res.webSocket!.accept();
        expect(await first).toEqual(call.example.answer);
        continue;
      }
      // An app that sells at Google. The list has the purchase of the call before.
      if (["count-purchase", "list-purchases", "guest-count-purchase"].includes(call.id)) {
        if (call.id !== "list-purchases") shop = await shopApp(call.id);
        const buyer = call.by.includes("guest") ? (await ask(`/v1/public/${shop!.key}/players`, { method: "POST", body: "{}" })).body.secret : "";
        expect([call.id, await request(call, shop!, buyer)]).toEqual([call.id, { status: 200, body: call.example.answer }]);
        continue;
      }
      // Nobody can make a text that Apple signed: test/apple-purchase.test.ts.
      if (call.id === "apple-purchase-news") {
        expect((await request(call, await signInApp(made))).body.error).toBe("bad_purchase");
        continue;
      }
      if (call.id === "public-online") {
        expect([call.id, await ask(`/v1/public/${(await onlineApp("count")).key}/online`)]).toEqual([call.id, { status: 200, body: call.example.answer }]);
        continue;
      }
      // An app of their own, because most apps have no items.
      if (ofItems(call)) {
        stall ??= await stallApp("shop");
        if (call.id === "make-gift-codes") expect((await send(stall, "PUT", "/v1/gift-codes/press", { title: "For the press", gives: [{ item: "red-hat", amount: 1 }], ends: "2027-01-31T00:00:00Z" })).status).toBe(200);
        const { status, body } = await request(call, stall, stall.guest);
        expect([call.id, status, body]).toEqual([call.id, 200, shape(call.example.answer)]);
        if (call.id === "make-gift-codes") for (const code of body.codes) expect(code).toMatch(/^([A-HJ-NP-Z2-9]{4}-){2}[A-HJ-NP-Z2-9]{4}$/);
        continue;
      }
      // Players who build and share, on an app of their own. The first calls are of a server, and then a game does the same.
      if (call.path.includes("/creations")) {
        const all = (builders ??= await buildersApp());
        const [guests, own] = [call.by.includes("guest") && call.id !== "public-creation", all.code];
        const { status, body } = await (async () => {
          if (call.id.includes("change-")) vi.setSystemTime(Date.parse(EXAMPLE_NOW) + 60_000);
          const sends = call.example.params?.code ? { ...call, example: { ...call.example, params: { ...call.example.params, code: own } } } : call;
          return request(sends, all.app, guests ? (/play|like|report/.test(call.id) ? all.friend : all.maker) : "");
        })();
        vi.setSystemTime(new Date(EXAMPLE_NOW));
        expect([call.id, status, body]).toEqual([call.id, 200, shape(call.example.answer)]);
        if (call.id.endsWith("publish-creation")) all.code = body.code;
        if (call.id === "guest-publish-creation") expect((await send(all.app, "POST", `/v1/creations/${body.code}/decision`, { decision: "keep", version: 1, changed_at: body.changed_at })).status).toBe(200);
        continue;
      }
      // What one example answers, a later one sends.
      let sends = call.example.body && "receipt" in call.example.body ? { ...call, example: { ...call.example, body: { ...call.example.body, receipt } } } : call;
      if (call.example.body && "code" in call.example.body) sends = { ...call, example: { ...call.example, body: { ...call.example.body, code } } };
      if (call.id === "guest-scores") sends = { ...call, example: { ...call.example, body: { scores: [{ board: "arcade", score: 1500, run }] } } };
      // A browser's answer to the options of the call before.
      if (call.example.body && "credential" in call.example.body) sends = { ...call, example: { ...call.example, body: { credential: call.id === "save-passkey" ? device.create(options) : device.get(options) } } };
      if (call.example.params?.passkey) sends = { ...call, example: { ...call.example, params: { ...call.example.params, passkey: device.id } } };
      // Two players in a group of the league, and a goal that has begun. The second event makes the place in the group.
      if (call.id === "get-progress" || call.id === "get-league") {
        for (const [player, amount] of call.id === "get-league" ? ([["u_1001", 2]] as const) : ([["u_1002", 5], ["u_1001", 1]] as const)) {
          expect((await sendEvent(made, { player, occurred_at: EXAMPLE_NOW, actions: [{ name: "puzzle_done", amount }] })).status).toBe(200);
        }
      }
      if (call.id === "save-team") expect((await send(made, "POST", "/v1/setup", { teams: {}, boards: [{ key: "team-points", title: "Team points", mode: "total", teams: true, public: true }] })).status).toBe(200);
      if (call.id === "board-teams") expect((await sendEvent(made, of("team-points", { score: 30 }, "u_1002"))).status).toBe(200);
      // A player who shares a puzzle, for the rule that is on trial.
      // A counter that all players share, and that everybody may read.
      if (call.id === "set-total") expect((await send(made, "POST", "/v1/setup", { counters: [{ key: "dragons", title: "Dragons slain", for: "everyone", public: true }] })).status).toBe(200);
      if (call.id === "get-trials") expect((await sendEvent(made, { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "puzzle_shared" }] })).status).toBe(200);
      // What the numbers are of. One open is from the example before.
      if (call.id === "get-stats") {
        for (const [platform, countries] of Object.entries(EXAMPLE_OPENS) as ["web" | "ios", Record<string, number>][]) {
          for (const [country, n] of Object.entries(countries)) for (let i = platform === "ios" && country === "PT" ? 1 : 0; i < n; i++) await appObject(env, made.app).countOpen({ platform, country }, room(100_000));
        }
      }
      // A guest of a game, whose secret was stolen.
      if (call.id === "end-player-secrets") sends = { ...call, example: { ...call.example, params: { id: (await ask(`/v1/public/${(arcade ??= await arcadeApp("arcade")).key}/players`, { method: "POST", body: "{}" })).body.player } } };
      // A guest for the merge to take.
      if (call.id === "merge-guest") expect((await sendEvent(made, { ...of("high-score", {}, "guest_7f3c"), guest: true })).status).toBe(200);
      if (call.example.params?.id === EXAMPLE_WEBHOOK) sends = { ...call, example: { ...call.example, params: { id: webhook } } };
      if (call.id === "send-again") await message(made);
      // An app that takes messages from players, and a guest to send one. The next calls name the message.
      if (call.id === "send-feedback") expect((await send(made, "POST", "/v1/setup", { feedback: true })).status).toBe(200);
      if (call.id === "guest-send-feedback") {
        expect((await send(arcade!, "POST", "/v1/setup", { feedback: true })).status).toBe(200);
        guest = (await ask(`/v1/public/${arcade!.key}/players`, { method: "POST", body: "{}" })).body.secret;
      }
      // An app where players choose their names, and a guest of their own. Off again after it, because most apps have none.
      const names = call.id.endsWith("-name") && ofGames(call) && call.example.answer !== null;
      if (call.id === "guest-set-name") {
        expect((await send(arcade!, "POST", "/v1/setup", { names: { from: "everyone" } })).status).toBe(200);
        chooser = (await ask(`/v1/public/${arcade!.key}/players`, { method: "POST", body: "{}" })).body.secret;
      }
      if (call.id === "guest-copy") expect((await send(arcade!, "POST", "/v1/setup", { names: false })).status).toBe(200);
      // An app that takes saves. The next calls name the one that the first call stored.
      if (call.id === "put-save") expect((await send(made, "POST", "/v1/setup", { saves: {} })).status).toBe(200);
      if (call.id === "guest-put-save") expect((await send(arcade!, "POST", "/v1/setup", { saves: { from: "game" } })).status).toBe(200);
      // Friends: two players of a server, and two guests of a game, of whom the second types the code of the first.
      if (call.id === "friend-code") {
        expect((await send(made, "POST", "/v1/setup", { friends: "open" })).status).toBe(200);
        // An example before this one restricted and hid the second player.
        for (const [path, body] of [["restricted", { on: false }], ["hidden", { from: "nobody" }]] as const) expect([path, (await send(made, "PUT", `/v1/players/u_1002/${path}`, body)).status]).toEqual([path, 200]);
      }
      // Another one took their best score away.
      if (call.id === "friends-board") expect((await sendEvent(made, { player: "u_1001", occurred_at: EXAMPLE_NOW, scores: [{ board: "high-score", score: 1500 }] })).status).toBe(200);
      if (call.id === "guest-friend-code") {
        expect((await send(arcade!, "POST", "/v1/setup", { friends: "open" })).status).toBe(200);
        mate = (await ask(`/v1/public/${arcade!.key}/players`, { method: "POST", body: "{}" })).body.secret;
      }
      if (call.id.startsWith("guest-") && call.example.params?.other) sends = { ...call, example: { ...call.example, params: { other: friend } } };
      // An inbox, in both apps. The second one has a guest from before its news, who got a message.
      if (call.id === "send-messages") expect((await send(made, "POST", "/v1/setup", { messages: {} })).status).toBe(200);
      if (call.id === "answer-feedback") written = (await send(made, "POST", "/v1/players/u_1001/feedback", { kind: "bug", text: "The door stays shut.", occurred_at: EXAMPLE_NOW }, { "Idempotency-Key": "to-answer" })).body.id;
      if (call.id === "guest-list-messages") {
        expect((await send(arcade!, "POST", "/v1/setup", { messages: {}, currencies: [{ key: "coins", title: "Coins" }] })).status).toBe(200);
        const { player, secret } = (await ask(`/v1/public/${arcade!.key}/players`, { method: "POST", body: "{}" })).body;
        guest = secret;
        await runInDurableObject(appObject(env, arcade!.app), ({ store }) => void store.all("UPDATE player SET created = 0"));
        const [letter, news] = ["send-messages", "change-news"].map((id) => ALL_CALLS.find((one) => one.id === id)!.example.body!);
        expect((await send(arcade!, "POST", "/v1/messages", { ...letter, players: [player] }, { "Idempotency-Key": "a" })).body.sent).toBe(1);
        expect((await send(arcade!, "POST", "/v1/news", news, { "Idempotency-Key": "b" })).body).toEqual({ id: 1 });
      }
      if (call.example.params?.feedback) sends = { ...call, example: { ...call.example, params: { ...call.example.params, feedback: written } } };
      // A made-up token needs a test app, and each sign-in a nonce of its own.
      if (call.example.body && "token" in call.example.body) sends = { ...sends, example: { ...sends.example, body: { ...sends.example.body, nonce: await nonceOf(signing!, (call.example.body as { provider?: string }).provider) } } };
      if (call.id === "mail-sign-in-code") {
        const { nonce, puzzle, bits } = (await ask(`/v1/public/${signing!.key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider: "email" }) })).body;
        sends = { ...call, example: { ...call.example, body: { ...call.example.body, nonce, puzzle, guesses: await solve(puzzle, "test:ann", bits) } } };
      }
      // The sign-in that the call before joined.
      if (call.id === "remove-sign-in") sends = { ...sends, example: { ...sends.example, body: { ...sends.example.body, remove: joined } } };
      if (call.id === "server-remove-sign-in") sends = { ...call, example: { ...call.example, params: { ...call.example.params, signIn: joined } } };
      if (call.id === "server-join-sign-in") expect((await sendEvent(signing!, { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
      // No model is asked in a test app: test/checks.test.ts has the answers of a pretended one.
      if (call.id === "check") expect((await send((testing ??= await testAppOf("examples", made)), "POST", "/v1/setup", { checks: { calls: true } })).status).toBe(200);
      // The clock moves only in a test app, and only one has a simulator. A game without a server has an app and a board of its own.
      const by = call.path.startsWith("/v1/clock") || call.id === "simulate" || call.id === "check" ? (testing ??= await testAppOf("examples", made)) : call.id === "end-player-secrets" ? (arcade ??= await arcadeApp("arcade")) : call.id.endsWith("sign-in") || call.id === "mail-sign-in-code" ? (signing ??= await signInApp(await testAppOf("signing", await newApp("signing")))) : ofGames(call) ? (arcade ??= await arcadeApp("arcade")) : made;
      // A round takes some seconds.
      if (call.id === "guest-scores") vi.setSystemTime(Date.parse(EXAMPLE_NOW) + 30_000);
      const { status, body } = await request(sends, by, names ? chooser : call.id === "guest-take-friend-code" ? mate : ofGames(call) ? guest : token);
      vi.setSystemTime(new Date(EXAMPLE_NOW));
      // The number of a name is random.
      if (names) expect(body).toHaveProperty("tag", expect.any(Number)), (body.tag = 4821);
      expect([call.id, status, body]).toEqual([call.id, call.example.answer === null ? 204 : 200, shape(call.example.answer)]);
      if (ofGames(call)) guest = body?.secret ?? guest;
      else token = body?.token ?? token;
      run = body?.run ?? run;
      receipt = body?.receipt ?? receipt;
      code = body?.code ?? code;
      options = body?.options ?? options;
      webhook = body?.id ?? webhook;
      if (call.id.endsWith("send-feedback")) written = body.id;
      friend = body?.people?.[0]?.handle ?? friend;
      joined = body?.sign_ins?.at(-1)?.id ?? joined;
    }
    expect(EXAMPLE_MESSAGE).toBe(Date.parse(EXAMPLE_NOW) + 1);
  });

  it("has every call of the API, and no other", () => {
    const real = [...v1.routes.map(({ method, path }) => `${method} /v1${path}`), ...publicReads.routes.map(({ method, path }) => `${method} /v1/public${path}`)].filter((call) => !call.startsWith("ALL "));
    const listed = ALL_CALLS.map(({ method, path }) => `${method} ${path}`);
    expect([...listed].sort()).toEqual([...new Set(real)].sort());
    for (const { method, path, by, id } of ALL_CALLS) expect(by, id).toEqual(CALLS[`${method} ${path}`]!.by);
    expect(new Set(ALL_CALLS.map(({ id }) => id)).size).toBe(ALL_CALLS.length);
  });
});

/** Boards that can each refuse something. */
const BOARDS = [
  { key: "levels", mode: "best", public: true, buckets: true, creations: true },
  { key: "plain", mode: "best", public: true },
  { key: "rolling", mode: "best", period: "last_24_hours" },
  { key: "all", mode: "best", public: true, buckets: true },
  { key: "day", mode: "best", period: "day", public: true, buckets: true },
  { key: "latest", mode: "latest" },
  { key: "tie", mode: "best", ties: "tiebreak" },
  { key: "old", mode: "best", archived: true },
  { key: "total", mode: "total" },
  { key: "range", mode: "best", most: 10 },
  { key: "runs", mode: "best", run_code: true, least_seconds: 30 },
  { key: "later", mode: "best", period: "season", season_start: "2027-01-04", season_days: 28 },
  { key: "cup", mode: "best", period: "once", starts: "2026-12-01T18:00:00Z", ends: "2026-12-01T21:30:00Z" },
].map((board) => ({ ...board, title: board.key }));

type Tries = Record<string, () => ReturnType<typeof ask>>;
type Tables = Record<string, Tries>;

describe("the refusals of the reference", () => {
  it("writes the status that the API sends for each reason", async () => {
    const app = new Hono().get("/:reason", (c) => refuse(c, c.req.param("reason") as Reason));
    // The reasons that the docs print. `internal` is not sent by refuse(): it is what an error that nobody caught becomes.
    const printed = new Set<Reason>(["not_found", ...ALL_CALLS.flatMap((call) => [...alwaysOf(call), ...call.reasons])]);
    printed.delete("internal");
    for (const reason of printed) expect([reason, (await app.request(`/${reason}`)).status]).toEqual([reason, statusOf(reason)]);
  });

  it("gets each listed refusal from the real API, and the body limit that it states", async () => {
    // The app's own alarm waits here. It would remove what `friends_ending` needs, and carry the made-up full counts to D1, whenever it falls between two calls.
    const alarm = vi.spyOn(AppObject.prototype, "alarm").mockResolvedValue();
    onTestFinished(() => alarm.mockRestore());
    const [made, broke, stopped, restoring, closing] = [await newApp("refusals"), await newApp("broke"), await newApp("stopped"), await newApp("restoring"), await newApp("closing")];
    for (const app of [made, broke]) {
      expect((await send(app, "POST", "/v1/setup", { creations: { ...LEVELS, from: "server" } })).status).toBe(200);
      expect((await send(app, "POST", "/v1/boards", { boards: BOARDS })).status).toBe(200);
    }
    await limitRows(broke.app.id, 0);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(stopped.app.id).run();
    await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ?").bind(restoring.app.id).run();
    await env.DB.prepare("UPDATE workspace SET state = 'closing' WHERE id = 'closing'").run();
    const first = { player: "u_1", occurred_at: EXAMPLE_NOW, scores: ["plain", "all", "day"].map((board) => ({ board, score: 1 })) };
    expect((await sendEvent(made, first)).status).toBe(200);
    expect((await sendEvent(made, of("total", { score: 1e15 }, "u_1"))).status).toBe(200);
    expect((await send(made, "DELETE", `/v1/players/gone?occurred_at=${EXAMPLE_NOW}`)).status).toBe(200);

    const AHEAD = "2027-06-01T00:00:00Z";
    const LONG_AGO = "2026-12-01T00:00:00Z";
    const load = (app: Made, board: string, more: object = {}, occurred_at = EXAMPLE_NOW) => send(app, "POST", "/v1/import", { board, entries: [{ player: "u_3", occurred_at, score: 1, ...more }] });
    const look = (app: Made, occurred_at: string, player = "u_1", body: object = { look: { avatar: 1 }, occurred_at }) => send(app, "PUT", `/v1/players/${player}`, body);
    const read = (what: string, go: (path: string) => ReturnType<typeof ask>): Tries => ({
      bad_request: () => go(`all/${what}?period=x`),
      unknown_board: () => go(`nope/${what}`),
      no_segments: () => go(`all/${what}?segment=fr`),
      one_period_only: () => go(`day/${what}?period=2026-12-21,2026-12-22`),
      bad_period: () => go(`all/${what}?period=2026-12-22`),
      creation_needed: () => go(`levels/${what}`),
      no_creation_here: () => go(`all/${what}?creation=AAAAAAAA`),
      unknown_creation: () => go(`levels/${what}?creation=AAAAAAAA`),
    });
    const secret = (what: string) => read(what, (path) => send(made, "GET", `/v1/boards/${path}`));
    const open = (path: string, headers: Record<string, string> = {}) => ask(`/v1/public/${made.key}/boards/${path}`, { headers });
    const full = async (path: string) => {
      const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
      const said = await open(path);
      limit.mockRestore();
      return said;
    };
    const among = (board: string, more: object = {}) => send(made, "POST", `/v1/boards/${board}/among`, { players: ["u_1"], ...more });
    const merge = (app: Made, id: string, guest: string, add = false) => send(app, "POST", `/v1/players/${id}/merge`, { guest, add }, { "Idempotency-Key": `merge-${++keys}` });
    const result = (app: Made, board: string, more: object = {}, player?: string, at?: string) => () => sendEvent(app, of(board, more, player, at));
    const had = (app: Made, what: object, occurred_at = EXAMPLE_NOW) => send(app, "POST", "/v1/import/progress", { players: [{ player: "u_4", occurred_at, ...what }] });

    const setUp = (body: object) => send(made, "POST", "/v1/setup", body);
    const picture = (file: Uint8Array) => ask("/v1/check", { method: "POST", headers: { Authorization: `Bearer ${made.secret}` }, body: file as BodyInit });
    /** An app that has its texts checked, with these limits, in a copy without a model. */
    const checked = async (limits: object | null) => {
      const app = await newApp(limits ? "checked-full" : "checked");
      expect((await send(app, "POST", "/v1/setup", { checks: { calls: true } })).status).toBe(200);
      await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(limits && JSON.stringify(limits), app.app.id).run();
      const { AI } = env as { AI?: unknown };
      const put = (value: unknown) => Object.defineProperty(env, "AI", { configurable: true, enumerable: true, writable: true, value });
      put(limits ? { run: () => Promise.reject(new Error("No test asks a model.")) } : undefined);
      try {
        return await send(app, "POST", "/v1/check", { text: "x" });
      } finally {
        put(AI);
      }
    };
    const goal = (key: string, more: object = {}) => ({ key, title: key, steps: [{ on: "go", count: 1 }], ...more });
    const points = (app: Made, currency: string, amount: number, player = "u_1") => send(app, "POST", `/v1/players/${player}/points`, { currency, amount, reason: "test" }, { "Idempotency-Key": `points-${++keys}` });
    const streakCall = (app: Made, body: object, player = "u_1") => send(app, "POST", `/v1/players/${player}/streaks`, { streak: "nope", ...body }, { "Idempotency-Key": `streak-${++keys}` });
    const counter = (app: Made, body: object, player = "u_1") => send(app, "POST", `/v1/players/${player}/counters`, body, { "Idempotency-Key": `counter-${++keys}` });
    const gift = (app: Made, key: string, body: object = {}, player = "u_1") => send(app, "POST", `/v1/players/${player}/goals/${key}`, body, { "Idempotency-Key": `gift-${++keys}` });
    // A currency that a player holds, one that has levels, and nothing else.
    expect((await setUp({ currencies: [{ key: "held", title: "Held" }, { key: "xp", title: "XP", levels: { first: 10 } }] })).status).toBe(200);
    expect((await points(made, "held", 1)).status).toBe(200);
    const progress = (path: string, headers: Record<string, string> = {}) => ask(`/v1/public/${made.key}/progress${path}`, { headers });
    const pass = async () => ({ Authorization: `Bearer ${(await send(made, "POST", "/v1/player-tokens", { player: "u_1" })).body.token}` });

    const [testing, hooks] = [await testAppOf("refusals", made), await newApp("hooks")];
    // The apps of this test write about 68,000 rows together. A free copy stops its test apps at 70,000, and a slow run gets there.
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('limits', '{\"plan\":\"paid\"}')").run();
    await limitRows(testing.app.id, 1e9);
    const options = (player: string, app = made) => send(app, "POST", `/v1/players/${player}/passkey-options`, { site: "https://game.example" });
    /* Players who build and share: a creation of a player of the server, and one of a guest of the game. */
    const crew = { ...(await buildersApp("refused-builders", { show: "at_once" })), guests: "" };
    const dark = await buildersApp("no-builders"); // It had creations, and turned them off.
    for (const key of ["levels", "plain"]) expect((await send(crew.app, "POST", "/v1/boards", { boards: [{ key, title: key, mode: "best", public: true, unchecked: true, most: 100, run_code: true, least_seconds: 10, creations: key === "levels" }] })).status).toBe(200);
    const level = (id: string, method: string, path = "", body?: unknown, app = crew.app) => send(app, method, `/v1/players/${id}/creations${path}`, body as object, { "Idempotency-Key": `level-${++keys}` });
    const fromGame = (method: string, path = "", body?: unknown, secret = crew.maker, app = crew.app) =>
      ask(`/v1/public/${app.key}${path.startsWith("/player/") ? path : `/creations${path}`}`, { method, headers: { ...(secret && { Authorization: `Bearer ${secret}` }), "Idempotency-Key": `level-${++keys}` }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    crew.code = (await level("u_1001", "POST", "", { title: "Ice cave", content: "x", occurred_at: EXAMPLE_NOW })).body.code;
    crew.guests = (await fromGame("POST", "", { title: "Hot cave", content: "x" })).body.code;
    expect((await send(dark.app, "POST", "/v1/setup", { creations: null })).status).toBe(200);
    const NONE = "/AAAAAAAA";
    /** The same call while something in the object is different. */
    const changed = async (sql: string, back: string, go: () => ReturnType<typeof ask>) => {
      const run = (one: string) => runInDurableObject(appObject(env, crew.app.app), ({ store }) => void store.all(one));
      await run(sql);
      const said = await go();
      await run(back);
      return said;
    };
    const levelScores = (go: (more: object) => ReturnType<typeof ask>): Tries => ({
      creation_needed: () => go({ board: "levels" }),
      no_creation_here: () => go({ board: "plain", creation: crew.code }),
      unknown_creation: () => go({ board: "levels", creation: "AAAAAAAA" }),
      creation_changed: () => go({ board: "levels", creation: crew.code, creation_version: 7 }),
      creations_full: () => changed("UPDATE meta SET creation_entries = 1000000000", "UPDATE meta SET creation_entries = 0", () => go({ board: "levels", creation: crew.code })),
    });
    /** The calls that a server and a game both have. `go` sends one, as the maker or as somebody else. */
    const levelsOf = (prefix: string, own: () => string, go: (method: string, path?: string, body?: unknown, by?: "friend" | "stranger" | "off") => ReturnType<typeof ask>, sent: object): Tables => {
      const game = !!prefix;
      const share = game ? "open_creations" : "creations";
      const made = "UPDATE player SET creation_day = NULL, creation_writes = 0, creation_reports = 0";
      const today = made.replace("NULL", `'${EXAMPLE_NOW.slice(0, 10)}'`).replaceAll("= 0", `= ${CREATIONS.day}`);
      const always = (method: string, path: string, body?: unknown): Tries => ({
        [game ? "bad_player_secret" : "no_player"]: () => go(method, path, body, "stranger"),
        ...(game && { slow_down: () => busy("LIMIT_PLAYER", () => go(method, path, body)) }),
      });
      const writes = (method: string, path: string, body: unknown, by?: "friend"): Tries => ({
        ...always(method, path, body),
        bad_request: () => (path ? go(method, path.replace(own(), "x"), body, by) : go(method, path, {}, by)),
        part_off: () => go(method, path, body, "off"),
        share_used: () => usedUp(share, () => go(method, path, body, by), crew.app),
        over_budget: () => usedUp("rows_written", () => go(method, path, body, by), crew.app),
      });
      const publishes = (method: string, path: string, more: object): Tries => ({
        ...writes(method, path, { title: "New cave", content: "xx", ...more }),
        cannot_publish: () => changed("UPDATE player SET no_creations = 1", "UPDATE player SET no_creations = 0", () => go(method, path, { title: "New cave", content: "xx", ...more })),
        bad_title: () => go(method, path, { title: "Ice-cave", content: "xx", ...more }),
        unknown_tag: () => go(method, path, { title: "New cave", content: "xx", tags: ["nope"], ...more }),
        creation_too_large: () => go(method, path, { title: "New cave", content: "é".repeat(CREATIONS.bytes / 2 + 1), ...more }),
        creations_full: () => changed("UPDATE meta SET creation_bytes = creation_bytes + 1000000000", "UPDATE meta SET creation_bytes = creation_bytes - 1000000000", () => go(method, path, { title: "New cave", content: "x".repeat(6000), ...more })),
        creation_too_often: () => changed(today, made, () => go(method, path, { title: "New cave", content: "xx", ...more })),
        ...(game && {
          server_only: async () => {
            const from = async (one: string) => expect((await send(crew.app, "POST", "/v1/setup", { creations: { ...LEVELS, show: "at_once", from: one } })).status).toBe(200);
            await from("server");
            const said = await go(method, path, { title: "New cave", content: "xx", ...more });
            await from("everyone");
            return said;
          },
          sign_in_first: async () => {
            const from = async (one: string) => expect((await send(crew.app, "POST", "/v1/setup", { creations: { ...LEVELS, show: "at_once", from: one } })).status).toBe(200);
            await from("signed_in");
            const said = await go(method, path, { title: "New cave", content: "xx", ...more });
            await from("everyone");
            return said;
          },
        }),
      });
      const many = game ? CREATIONS.guest : CREATIONS.each;
      const met = (path: string, body?: unknown): Tries => ({ ...writes("POST", `/${own()}${path}`, body, "friend"), unknown_creation: () => go("POST", `${NONE}${path}`, body, "friend") });
      return {
        [`${prefix}publish-creation`]: {
          ...Object.fromEntries(Object.entries(publishes("POST", "", sent)).filter(([reason]) => reason !== "no_player")), // The server's first call makes the player.
          too_many_creations: () =>
            changed(
              `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${many}) INSERT INTO creation (code, player, title, tags_json, version, state, made, changed, bytes, content) SELECT 'copy' || i, player, title, tags_json, 1, 'down', made, changed, 0, '' FROM n, creation WHERE code = '${own()}'`,
              "DELETE FROM creation WHERE code LIKE 'copy%'",
              () => go("POST", "", { title: "New cave", content: "xx", ...sent }),
            ),
          ...(!game && {
            too_old: () => go("POST", "", { title: "New cave", content: "xx", occurred_at: LONG_AGO }),
            in_the_future: () => go("POST", "", { title: "New cave", content: "xx", occurred_at: AHEAD }),
            deleted: async () => {
              expect((await send(crew.app, "DELETE", `/v1/players/gone?occurred_at=${EXAMPLE_NOW}`)).status).toBe(200);
              return level("gone", "POST", "", { title: "New cave", content: "xx", ...sent });
            },
            not_signed_in: () => level("pl_nobody", "POST", "", { title: "New cave", content: "xx", ...sent }),
          }),
        },
        [`${prefix}change-creation`]: {
          ...publishes("PUT", `/${own()}`, { version: 1 }),
          unknown_creation: () => go("PUT", NONE, { tags: [], version: 1 }),
          creation_changed: () => go("PUT", `/${own()}`, { tags: [], version: 7 }),
          creation_taken_down: () => changed(`UPDATE creation SET state = 'down', reason = 'other', decided = 1, ends = 9e12 WHERE code = '${own()}'`, `UPDATE creation SET state = 'shown', reason = NULL, decided = NULL, ends = NULL WHERE code = '${own()}'`, () => go("PUT", `/${own()}`, { tags: [], version: 1 })),
        },
        [`${prefix}hide-creation`]: {
          ...writes("POST", `/${own()}/hidden`, { hidden: false }),
          // To show one that is not hidden writes nothing.
          share_used: () => changed("UPDATE creation SET hidden = 1", "UPDATE creation SET hidden = 0", () => usedUp(share, () => go("POST", `/${own()}/hidden`, { hidden: false }), crew.app)),
          unknown_creation: () => go("POST", `${NONE}/hidden`, { hidden: true }),
          cannot_publish: () => changed("UPDATE player SET no_creations = 1", "UPDATE player SET no_creations = 0", () => go("POST", `/${own()}/hidden`, { hidden: false })),
        },
        [`${prefix}play-creation`]: met("/play"),
        [`${prefix}like-creation`]: {
          ...met("/like", { liked: true }),
          own_creation: () => go("POST", `/${own()}/like`, { liked: true }),
          creations_full: () => changed("UPDATE meta SET creation_marks = creation_marks + 1000000000", "UPDATE meta SET creation_marks = creation_marks - 1000000000", () => go("POST", `/${own()}/like`, { liked: true }, "friend")),
        },
        [`${prefix}report-creation`]: {
          ...met("/report", { reason: "other" }),
          own_creation: () => go("POST", `/${own()}/report`, { reason: "other" }),
          creation_too_often: () => changed(today, made, () => go("POST", `/${own()}/report`, { reason: "other" }, "friend")),
        },
      };
    };
    const lists = (method: string, path: string, app = crew.app) => send(app, method, `/v1/creations${path}`);
    const verdict = (path: string, body: object = {}, app = crew.app) => send(app, "POST", `/v1/creations${path}/decision`, { decision: "keep", version: 1, changed_at: EXAMPLE_NOW, ...body });
    const flooded = async (path: string) => {
      const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
      const said = await fromGame("GET", path, undefined, "");
      limit.mockRestore();
      return said;
    };
    const levelTries: Tables = {
      ...levelsOf("", () => crew.code, (method, path, body, by) => level(by === "friend" ? "u_1002" : by === "stranger" ? "nobody" : "u_1001", method, path, body, by === "off" ? dark.app : crew.app), { occurred_at: EXAMPLE_NOW }),
      ...levelsOf("guest-", () => crew.guests, (method, path, body, by) => fromGame(method, path, body, by === "off" ? dark.maker : by === "stranger" ? "sr_ps_nothing" : by ? crew.friend : crew.maker, by === "off" ? dark.app : crew.app), {}),
      "player-creations": { bad_request: () => level("u_1001", "GET", "?of=x"), no_player: () => level("nobody", "GET"), part_off: () => level("u_1001", "GET", "?of=friends", undefined, dark.app), key_only_reads: async () => level("u_1001", "GET", "?of=friends", undefined, { ...crew.app, secret: await secretFor(actor("refused-builders"), crew.app.app, "read") }) },
      "guest-creations": {
        bad_request: () => fromGame("GET", "/player/creations?of=x"),
        bad_player_secret: () => fromGame("GET", "/player/creations", undefined, "sr_ps_nothing"),
        part_off: () => fromGame("GET", "/player/creations?of=friends", undefined, dark.maker, dark.app),
        slow_down: () => busy("LIMIT_OPEN", () => fromGame("GET", "/player/creations")),
      },
      "list-creations": { bad_request: () => lists("GET", "?state=x"), part_off: () => lists("GET", "", dark.app) },
      "get-creation": { bad_request: () => lists("GET", "/x"), part_off: () => lists("GET", NONE, dark.app), unknown_creation: () => lists("GET", NONE) },
      "decide-creation": {
        bad_request: () => verdict(`/${crew.code}`, { decision: "ban" }),
        part_off: () => verdict(NONE, {}, dark.app),
        unknown_creation: () => verdict(NONE),
        creation_changed: () => verdict(`/${crew.code}`, { version: 7 }),
        share_used: () => usedUp("creations", () => verdict(`/${crew.code}`), crew.app),
        over_budget: () => usedUp("rows_written", () => verdict(`/${crew.code}`), crew.app),
      },
      "stop-creations": {
        bad_request: () => level("u_1001", "POST", "/stop", {}),
        no_player: () => level("nobody", "POST", "/stop", { stop: true }),
        over_budget: () => usedUp("rows_written", () => level("u_1001", "POST", "/stop", { stop: false }), crew.app),
      },
      "public-creations": { bad_request: () => fromGame("GET", "?sort=x", undefined, ""), unknown_tag: () => fromGame("GET", "?tag=nope", undefined, ""), part_off: () => fromGame("GET", "", undefined, "", dark.app), slow_down: () => flooded("?limit=7") },
      "public-creation": {
        bad_request: () => fromGame("GET", "/x", undefined, ""),
        unknown_creation: () => fromGame("GET", NONE, undefined, ""),
        part_off: () => fromGame("GET", NONE, undefined, "", dark.app),
        bad_player_secret: () => fromGame("GET", NONE, undefined, "sr_ps_nothing"),
        slow_down: () => flooded(`/${crew.guests}`),
      },
      "delete-creation": { bad_request: () => level("u_1001", "DELETE", "/x") },
      "guest-delete-creation": {
        bad_request: () => fromGame("DELETE", "/x"),
        bad_player_secret: () => fromGame("DELETE", NONE, undefined, "sr_ps_nothing"),
        over_budget: () => noCalls(() => fromGame("DELETE", NONE), crew.app),
        slow_down: () => busy("LIMIT_PLAYER", () => fromGame("DELETE", NONE)),
      },
    };
    const savePasskey = (player: string, credential: object, app = made) => send(app, "POST", `/v1/players/${player}/passkeys`, { credential });
    /** A credential for options that we never gave. */
    const unasked = () => authenticator().create({ challenge: "AAAA", rp: { id: "game.example" }, user: { id: "AAAA" } });
    /** A new player with so many passkeys. */
    const holder = async (player: string, passkeys: number) => {
      await sendEvent(made, of("plain", {}, player));
      for (let i = 0; i < passkeys; i++) expect((await savePasskey(player, authenticator().create((await options(player)).body.options))).status).toBe(200);
    };
    const simulate = (app: Made, body: object = {}) => send(app, "POST", "/v1/simulate", { days: 1, players: [{ name: "a", plays: 100, actions: [{ name: "go" }] }], ...body });
    const draft = (setup: object) => simulate(testing, { setup });
    // A game without a server: an app whose boards take its scores, and one guest of it.
    const games = await arcadeApp("refusals-games");
    const more = [
      { key: "old", archived: true },
      { key: "sum", mode: "total", most: 1e15 },
      { key: "later", period: "season", season_start: "2027-01-04", season_days: 28 },
      { key: "signed", signed: true },
      { key: "checked", proof: true, most: 1e15 },
    ].map((board) => ({ title: board.key, mode: "best", most: 10, run_code: true, least_seconds: 10, unchecked: true, ...board }));
    expect((await send(games, "POST", "/v1/boards", { boards: more })).status).toBe(200);
    const gameCall = (path: string, body: unknown, secret = "", headers: Record<string, string> = {}, method = "POST") =>
      ask(`/v1/public/${games.key}${path}`, { method, headers: { ...(secret && { Authorization: `Bearer ${secret}` }), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const player = (await gameCall("/players", {})).body as { player: string; secret: string };
    const WRONG = "sr_ps_nothing";
    let moving = ""; // A code of that guest.
    const guestPost = (path: string, body: unknown, secret = player.secret) => gameCall(path, body, secret);
    const newRun = async (board: string) => (await guestPost("/runs", { board })).body.run as string;
    const scores = (board: string, more: object = {}, secret = player.secret) => gameCall("/events", { scores: [{ board, score: 1, ...more }] }, secret, { "Idempotency-Key": `round-${++keys}` });
    const tester = (await gameCall("/players", {})).body as typeof player; // The first guest is near the limit of calls in a minute.
    /** Scores of one player that wait. The last one has this id. */
    const waits = (id: string, { board = "checked", who = player.player, many = 1, score = 1 } = {}) =>
      runInDurableObject(appObject(env, games.app), ({ store }) => {
        store.all("DELETE FROM waiting_score");
        store.waiting = undefined;
        for (let i = 1; i <= many; i++) store.all("INSERT INTO waiting_score SELECT ?, (SELECT number FROM player WHERE external_id = ?), id, '', ?, ?, ?, 1, 'x' FROM board WHERE key = ?", i === many ? id : `${id}${i}`, who, score, Date.now(), Date.now() + 1e8, board);
      });
    // Purchases. What is in a token says how the made-up Google answers.
    const shop = await shopApp("refusals-shop");
    await runInDurableObject(appObject(env, shop.app), ({ store }) => store.change(store.now(), () => void saveRule(store, "items", { key: "crown", title: "Crown", off: false } as never)));
    expect((await send(shop, "POST", "/v1/setup", { products: [{ key: "plus", title: "Plus", kind: "subscription", google: "plus", gives: [{ item: "crown", amount: 1 }] }] })).status).toBe(200);
    const bought = (token: string, product = "gems_100") => ({ store: "google", product, token });
    const buyers = new Map<string, string>();
    /** From a guest of its own each time, or from the one of this name. */
    const gamePurchase = async (body: unknown, app = shop, name?: string) => {
      const secret = (name && buyers.get(name)) || (await ask(`/v1/public/${app.key}/players`, { method: "POST", body: "{}" })).body.secret;
      if (name) buyers.set(name, secret);
      return ask(`/v1/public/${app.key}/purchases`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
    };
    const moved = async (go: (id: string) => ReturnType<typeof ask>) => {
      for (const id of ["m_1", "m_2", "m_1", "m_2"]) expect((await go(id)).status).toBe(200);
      return go("m_1");
    };
    /** The guest was there before the developer changed who may send one. */
    const purchasing = async (name: string, purchases: object | null) => {
      const app = await shopApp(`shop-${name}`);
      expect((await gamePurchase(bought("before"), app, name)).status).toBe(200);
      expect((await send(app, "POST", "/v1/setup", { purchases })).status).toBe(200);
      return gamePurchase(bought("x"), app, name);
    };
    const purchaseTries = (go: (body: object, app?: Made) => ReturnType<typeof ask>): Tries => ({
      bad_request: () => go({ store: "steam" }),
      part_off: async () => go(bought("x"), await newApp(`no-shop-${++keys}`)),
      bad_purchase: () => go(bought("unknown-1")),
      other_store_app: async () => {
        const app = await newApp(`apple-shop-${++keys}`);
        expect((await send(app, "POST", "/v1/setup", { purchases: { apple: ["com.example.game"], from: "everyone" } })).status).toBe(200);
        return go(bought("x"), app);
      },
      unknown_product: () => go(bought("x", "not_there")),
      purchase_waits: () => go(bought("waits-1")),
      purchase_refunded: () => go(bought("refunded-1")),
      purchase_used: async () => {
        expect((await send(shop, "POST", "/v1/players/first/purchases", bought("used-1"))).status).toBe(200);
        return go(bought("used-1"));
      },
      purchase_too_old: () => go(bought("old-1")),
      test_purchase: () => go(bought("test-1")),
      real_purchase: async () => {
        const live = await shopApp(`tested-${++keys}`);
        const test = await signInApp(await testAppOf(live.app.workspace, live));
        await giveGoogleKey(actor(live.app.workspace), test.app);
        return go(bought("x"), test);
      },
      store_silent: () => go(bought("silent-1")),
    });
    const PROOF = "AAAAAAAAAAAAAAAA";
    const proofCall = (id = PROOF, method = "GET", body?: object) => send(games, method, `/v1/proofs/${id}`, body);
    const ofProof = (go: () => ReturnType<typeof ask>) => ({
      no_proof: async () => (await waits("BBBBBBBBBBBBBBBB"), go()),
      archived: async () => (await waits(PROOF, { board: "old" }), go()),
      player_restricted: async () => {
        await runInDurableObject(appObject(env, games.app), ({ store }) => void store.all("INSERT OR IGNORE INTO player (external_id, handle, created, restricted) VALUES ('kept', 'k', 0, 1)"));
        await waits(PROOF, { who: "kept" });
        return go();
      },
    });
    /** A score 30 seconds after its run began. */
    const played = async (board: string, score: number) => {
      const run = await newRun(board);
      vi.setSystemTime(Date.parse(EXAMPLE_NOW) + 30_000);
      const said = await scores(board, { score, run });
      vi.setSystemTime(new Date(EXAMPLE_NOW));
      return said;
    };
    /** The same call with one count of the day at its end. */
    const usedUp = async (column: "rows_written" | "open_calls" | "open_social" | "open_saves" | "open_friends" | "open_taken" | "saves" | "friends" | "messages" | "invites" | "open_invites" | "open_players" | "items" | "open_items" | "creations" | "open_creations" | "rooms" | "open_rooms" | "cups" | "open_cups", go: () => ReturnType<typeof ask>, { app } = games) => {
      // The rows have a limit of the app. A made-up use of them would reach D1 and fill the whole copy.
      if (column === "rows_written") {
        await limitRows(app.id, 0);
        const said = await go();
        await limitRows(app.id, 1e9);
        return said;
      }
      const set = (n: number) =>
        runInDurableObject(appObject(env, app), ({ store }) => {
          store.all(`INSERT INTO usage_day (day, ${column}) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET ${column} = ?2`, EXAMPLE_NOW.slice(0, 10), n);
        });
      await set(1e9);
      const said = await go();
      await set(0);
      return said;
    };
    const busy = async (name: "LIMIT_OPEN" | "LIMIT_PUBLIC" | "LIMIT_VISITOR" | "LIMIT_PLAYER", go: () => ReturnType<typeof ask>) => {
      const limit = vi.spyOn(env[name], "limit").mockResolvedValue({ success: false });
      const said = await go();
      // This test sends more than a player or a visitor may in a minute, so the limit stays open after its first try. The end of the test closes it.
      limit.mockResolvedValue({ success: true });
      return said;
    };
    /** The same with no calls left, after the ten that a guest still has. */
    const noCalls = async (go: () => ReturnType<typeof ask>, { app } = games) => {
      await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ requests: { n: 0, per: "day" } }), app.id).run();
      vi.spyOn(env.LIMIT_PLAYER, "limit").mockResolvedValue({ success: true });
      let said = await go();
      for (let i = 0; i < 10; i++) {
        expect(said.body.error).not.toBe("over_budget");
        said = await go();
      }
      await limitRows(app.id, 1e9);
      return said;
    };
    /** What every write of a guest can say, for one that is made with `go`. */
    const ofGuest = (go: () => ReturnType<typeof ask>): Tries => ({ games_share_used: () => usedUp("open_calls", go), over_budget: () => usedUp("rows_written", go), slow_down: () => busy("LIMIT_PLAYER", go) });

    const named = await newApp("naming");
    expect((await send(named, "POST", "/v1/setup", { names: true })).status).toBe(200);
    expect((await sendEvent(named, { player: "u_1", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    await appObject(env, named.app).decideName("u_1", "stop", room(1e9));
    const naming = (app: Made, player: string, name: string) => look(app, EXAMPLE_NOW, player, { name, occurred_at: EXAMPLE_NOW });

    // Messages from players: over a server, and from a game.
    const letters = await newApp("letters");
    for (const app of [letters, games]) expect((await send(app, "POST", "/v1/setup", { feedback: true })).status).toBe(200);
    expect((await send(letters, "DELETE", `/v1/players/gone?occurred_at=${EXAMPLE_NOW}`)).status).toBe(200);
    const letter = { kind: "bug", text: "The door stays shut." };
    const write = (app: Made, player = "u_1", more: object = {}) => send(app, "POST", `/v1/players/${player}/feedback`, { ...letter, occurred_at: EXAMPLE_NOW, ...more }, { "Idempotency-Key": `letter-${++keys}` });
    const newGuest = async () => (await gameCall("/players", {})).body as { player: string; secret: string };
    const writeFrom = (secret: string, more: object = {}) => gameCall("/feedback", { ...letter, ...more }, secret, { "Idempotency-Key": `letter-${++keys}` });
    const silence = async (app: Made, player: string) => void (await appObject(env, app.app).stopFeedback(player, true, room(1e9)));
    /** The app with as many messages as fit, and without them again. */
    const filled = async (app: Made, go: () => ReturnType<typeof ask>) => {
      const change = (sql: string) => runInDurableObject(appObject(env, app.app), ({ store }) => void store.all(sql));
      await change("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) INSERT INTO feedback (id, player, kind, text, sent, ends) SELECT 'full-' || i, (SELECT min(number) FROM player), 'bug', 'x', 1, 9e15 FROM n");
      // Every player has more than messages now, or the oldest one of such a guest would make room.
      await change("INSERT INTO counter (player, counter, value, at) SELECT number, 999, 1, 1 FROM player");
      const said = await go();
      await change("DELETE FROM counter WHERE counter = 999");
      await change("DELETE FROM feedback WHERE id LIKE 'full-%'");
      return said;
    };

    // Game saves: from a server, and from a game.
    const savers = await newApp("savers");
    expect((await send(savers, "POST", "/v1/setup", { saves: {} })).status).toBe(200);
    expect((await send(games, "POST", "/v1/setup", { saves: { from: "game" } })).status).toBe(200);
    expect((await send(savers, "DELETE", `/v1/players/gone?occurred_at=${EXAMPLE_NOW}`)).status).toBe(200);
    const keepSave = (app: Made, id = "u_1", more: object = {}, slot = "main") => send(app, "PUT", `/v1/players/${id}/saves/${slot}`, { base: 0, data: "x", occurred_at: EXAMPLE_NOW, ...more });
    const saveFrom = (secret: string, more: object = {}, slot = "main") => gameCall(`/saves/${slot}`, { base: 0, data: "x", ...more }, secret, {}, "PUT");
    const inStore = (app: Made, sql: string) => runInDurableObject(appObject(env, app.app), ({ store }) => void store.all(sql));
    // Friends: an app of a server, and the game.
    const pals = await newApp("pals");
    for (const app of [pals, games]) expect((await send(app, "POST", "/v1/setup", { friends: "open" })).status).toBe(200);
    for (const id of ["u_1", "u_2"]) expect((await sendEvent(pals, { player: id, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    const pal = (method: string, path: string, body?: object, id = "u_1") => send(pals, method, `/v1/players/${id}${path}`, body);
    const codeOf = async (id: string) => (await pal("POST", "/friend-code", {}, id)).body.code as string;
    const blocks = (app: Made, id: string, other: string) => appObject(env, app.app).relate({ id }, { id: other }, { as: "block" }, room(1e9));
    const without = async (app: Made, mode: 0 | 1, go: () => ReturnType<typeof ask>) => {
      await inStore(app, `UPDATE meta SET friends = ${mode}`);
      const said = await go();
      await inStore(app, "UPDATE meta SET friends = 2");
      return said;
    };
    /** With as many of a kind as a player may have. */
    const crowded = async (app: Made, id: string, kind: string, go: () => ReturnType<typeof ask>) => {
      await inStore(app, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) INSERT INTO bond SELECT (SELECT number FROM player WHERE external_id = '${id}'), 900000 + i, '${kind}', NULL FROM n`);
      const said = await go();
      await inStore(app, "DELETE FROM bond WHERE other > 900000");
      return said;
    };
    const seen = await onlineApp("refused-online");
    const connect = async (player = "u_1", { app = seen, path = "", headers = {} as Record<string, string> } = {}) =>
      ask(`/v1/public/${app.key}/online/connect${path}`, { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `scoreroost, ${await app.token(player)}`, ...headers } });
    // Live matches.
    const duels = await matchApp("refused-rooms");
    expect((await send(duels, "POST", "/v1/setup", { rooms: [{ key: "trio", title: "Trio", seats: { least: 2, most: 3 }, moves: "free", referee: "server" }, { key: "asked", title: "Asked", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30, referee: "rules", matchmaking: { wait_seconds: 60 } }] })).status).toBe(200);
    const NO_ROOM = "0".repeat(32);
    /** Each time by a new player, because one has 10 open rooms at most. */
    const makes = async (by?: string) => {
      const name = by ?? "u_1001";
      if (!by) await inStore(duels, "DELETE FROM room_seat WHERE player = (SELECT min(number) FROM player)");
      return duels.game("POST", "/rooms", { kind: "duel" }, name);
    };
    await duels.newPlayer("host");
    const aCode = (await duels.game("POST", "/rooms", { kind: "duel" }, "host")).body.code as string;
    const judged = (more: object = {}) => send(duels, "POST", "/v1/rooms", { key: `room-${++keys}`, kind: "judged", players: ["u_1001", "u_1002"], ...more });
    const decides = (room: string, body: object = { void: true }) => send(duels, "POST", `/v1/rooms/${room}/result`, body);
    const opens = async (path: string, by?: string, headers?: Record<string, string>) => {
      const res = await duels.connect(path, by, headers);
      return { status: res.status, body: res.webSocket ? null : ((await res.json()) as any) };
    };
    const fullRooms = async (go: () => ReturnType<typeof ask>) => {
      const most = [ROOMS.of_app, ROOMS.of_app_days].map((of) => [of, { ...of }] as const);
      for (const [of] of most) Object.assign(of, { games: 0, server: 0 });
      const said = await go();
      for (const [of, was] of most) Object.assign(of, was);
      return said;
    };
    const mostRooms = async (go: () => ReturnType<typeof ask>) => {
      const most = [ROOMS.open, ROOMS.open_days].map((of) => [of, { ...of }] as const);
      for (const [of] of most) Object.assign(of, { usual: 0 });
      const said = await go();
      for (const [of, was] of most) Object.assign(of, was);
      return said;
    };
    const keptPlayer = async (name: string, go: () => ReturnType<typeof ask>, game = duels) => {
      const id = game.people[name]!.player;
      expect(await appObject(env, game.app).restrict(id, true, room(1e9))).toEqual({ restricted: true });
      const said = await go();
      await appObject(env, game.app).restrict(id, false, room(1e9));
      return said;
    };
    const gameRoomTries = (go: (by?: string) => ReturnType<typeof ask>, game = duels): Tries => ({
      too_many_rooms: () => mostRooms(go),
      share_used: () => usedUp("open_rooms", go, game),
      over_budget: () => usedUp("rows_written", go, game),
      slow_down: () => busy("LIMIT_PLAYER", go),
      player_restricted: () => keptPlayer("u_1001", go, game),
    });
    // Matches over days, and what players leave behind. `asked` of the app above has nobody who judges it.
        const aways = await awayApp("refused-away", [{ ...EXAMPLE_AWAY_KIND, key: "fair", ladder: "judged" }, { ...EXAMPLE_AWAY_KIND, key: "served", matchmaking: null, stand_ins: {} }]);
    const LEFT = { yes: true, data: { team: ["owl"] }, card: { power: 1 } };
    const own = { data: { team: ["robin"] } };
    for (const kind of ["arena", "fair"]) expect((await send(aways, "PUT", `/v1/stand-ins/${kind}/robin`, own)).status).toBe(200);
    const offeredIn = async (kind: string) => (await aways.game("GET", `/stand-ins/${kind}`)).body.stand_ins[0].id as string;
    const [inArena, inFair] = [await offeredIn("arena"), await offeredIn("fair")];
    const leave = (kind = "arena", by?: string, body: object = LEFT) => aways.game("PUT", `/stand-ins/${kind}`, body, by);
    const against = (kind = "arena", stand_in = inArena, by?: string) => aways.game("POST", "/rooms/against", { kind, stand_in }, by);
    const finds = (kind = "arena", by?: string, more: object = {}) => aways.game("POST", "/rooms/find", { kind, ...more }, by);
    const leavesBy = (kind = "arena", id = "u_1001", body: object = LEFT, app: Made = aways) => send(app, "PUT", `/v1/players/${id}/stand-ins/${kind}`, body);
    const house = (kind = "arena", name = "wren", body: object = own, app: Made = aways) => send(app, "PUT", `/v1/stand-ins/${kind}/${name}`, body);
    /** As a guest that the game made. */
    const asMade = async (go: () => ReturnType<typeof ask>) => {
      await inStore(aways, "UPDATE player SET guest = 1 WHERE device = 1");
      const said = await go();
      await inStore(aways, "UPDATE player SET guest = 0 WHERE device = 1");
      return said;
    };
    const answers = async (left: () => Response | Promise<Response>, go: () => ReturnType<typeof ask>) => {
      const was = rulesSay.left;
      rulesSay.left = left;
      const said = await go();
      rulesSay.left = was;
      return said;
    };
    // An app of its own, because an app remembers its rule for half a minute.
    const oldDuels = await matchApp("refused-old-rooms");
    expect((await send(oldDuels, "POST", "/v1/setup", { game_versions: { platforms: { ios: { oldest: "1.4.0" } }, refuse: true } })).status).toBe(200);
    const connectTries = (path: string): Tries => ({
      update_required: async () => {
        const said = async (version: string) => {
          const res = await oldDuels.connect(`${path}${path.includes("?") ? "&" : "?"}platform=ios&version=${version}`);
          return { status: res.status, body: res.webSocket ? null : ((await res.json()) as any) };
        };
        expect((await said("1.4.0")).body?.error).not.toBe("update_required");
        return said("1.3.9");
      },
      upgrade_needed: () => opens(path, undefined, { Upgrade: "h2c" }),
      bad_player_token: () => opens(path, "sr_pt_nothing"),
      slow_down: () => busy("LIMIT_OPEN", () => opens(path)),
      over_budget: async () => {
        const limit = (json: string) => env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(json, duels.app.id).run();
        await limit(JSON.stringify({ requests: { n: 0, per: "day" } }));
        const said = await opens(path);
        await limitRows(duels.app.id, 1e9);
        return said;
      },
    });
    const friendTries = (path: string, body: object): Tries => ({
      over_budget: () => usedUp("rows_written", () => pal("POST", path, body), pals),
      friends_off: () => without(pals, 0, () => pal("POST", path, body)),
      friends_share_used: () => usedUp("friends", () => pal("POST", path, body), pals),
      no_player: () => pal("POST", path, body, "nobody"),
    });
    const gameFriendTries = (go: () => ReturnType<typeof ask>, method: string, path: string, body: object): Tries => ({
      bad_player_secret: () => gameCall(path, body, WRONG, {}, method),
      over_budget: () => usedUp("rows_written", go),
      friends_off: () => without(games, 0, go),
      friends_share_used: () => usedUp("open_friends", go),
      slow_down: () => busy("LIMIT_PLAYER", go),
    });
    /* Invites, links, groups and cards. The first guest is a friend of the second, as u_1001 is of u_1002. */
    const mates = await matesApp("refused-mates");
    expect((await send(mates, "POST", "/v1/boards", { boards: [{ key: "gone", title: "Gone", mode: "best", public: true, archived: true }, { key: "daily", title: "Daily", mode: "best", period: "day", public: true }] })).status).toBe(200);
    expect((await send(mates, "POST", "/v1/setup", { groups: [{ key: "school", title: "School" }] })).status).toBe(200);
    /** Back in both groups, whatever a try before this one did. */
    const grouped = async <T>(run: () => Promise<T>) => {
      expect((await send(mates, "PUT", "/v1/players/u_1001/groups", { groups: { city: "lisbon", school: "s1" } })).status).toBe(200);
      return run();
    };
    const [A, B] = [mates.one, mates.two];
    const CODE = "AAAAAAAA";
    const mateCall = (method: string, path: string, body?: object, secret = A.secret) => ask(`/v1/public/${mates.key}${path}`, { method, headers: { Authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) });
    const mate = (method: string, path: string, body?: object, id = "u_1001") => send(mates, method, `/v1/players/${id}${path}`, body);
    const mateKept = (id: string, go: () => ReturnType<typeof ask>) => async () => {
      await appObject(env, mates.app).restrict(id, true, room(1e9));
      const said = await go();
      await appObject(env, mates.app).restrict(id, false, room(1e9));
      return said;
    };
    /** One call with a setting off, which then comes back. */
    const switched = async (off: object, go: () => ReturnType<typeof ask>, body: object = EXAMPLE_SOCIAL) => {
      expect((await send(mates, "POST", "/v1/setup", off)).status).toBe(200);
      const said = await go();
      expect((await send(mates, "POST", "/v1/setup", body)).status).toBe(200);
      return said;
    };
    const fresh = () => inStore(mates, "DELETE FROM play_invite").then(() => inStore(mates, "DELETE FROM invite_link"));
    /** The refusals that both sides of a call have. */
    const both = (go: () => ReturnType<typeof ask>, game: boolean): Tries => ({
      over_budget: () => usedUp("rows_written", go, mates),
      share_used: () => usedUp(game ? "open_invites" : "invites", go, mates),
      ...(game && { slow_down: () => busy("LIMIT_PLAYER", go) }),
    });
    const mateHandle = await mates.handle(B.player);
    const mateTries = (game: boolean): Record<string, Tries> => {
      const [call, id, other] = game ? ([mateCall, A.player, mateHandle] as const) : ([mate, "u_1001", "u_1002"] as const);
      const name = (key: string) => (game ? `guest-${key}` : key);
      const go = (method: string, path: string, body?: object) => () => call(method, path, body);
      const wrong = (method: string, path: string, body?: object): Tries => (game ? { bad_player_secret: () => mateCall(method, path, body, WRONG) } : { no_player: () => mate(method, path, body, "nobody") });
      /** After `make` on an app without invites and links. */
      const after = (run: () => ReturnType<typeof ask>, ...make: (() => ReturnType<typeof ask>)[]) => async () => {
        await fresh();
        for (const one of make) expect((await one()).status).toBe(200);
        return run();
      };
      const [ask_, link] = [go("PUT", `/invites/${other}`, {}), go("POST", "/invite-links", {})];
      // The friend's invite to the one who calls.
      const asked = async () => (game ? mateCall("PUT", `/invites/${await mates.handle(A.player)}`, {}, B.secret) : mate("PUT", "/invites/u_1001", {}, "u_1002"));
      const accept = go("POST", `/invites/${other}/accept`, {});
      // The code of the friend's link. It is new in each try.
      const use = async () => {
        await fresh();
        const { code } = (await (game ? mateCall("POST", "/invite-links", {}, B.secret) : mate("POST", "/invite-links", {}, "u_1002"))).body;
        await inStore(mates, "DELETE FROM referral");
        return () => call("POST", "/invite-links/use", { code });
      };
      const withCode = (column: "rows_written" | "invites" | "open_invites") => async () => usedUp(column, await use(), mates);
      const takes = (path: string): Tries => ({
        bad_request: go("DELETE", path.replace(/[^/]+$/, "a%20b")),
        ...wrong("DELETE", path),
        ...(game && { over_budget: () => noCalls(go("DELETE", path), mates), slow_down: () => busy("LIMIT_PLAYER", go("DELETE", path)) }),
      });
      const [groups, city] = [game ? "/player/groups" : "/groups", (value: string | null) => ({ groups: { city: value } })];
      const choose = go("PUT", groups, city("berlin"));
      const out = () => inStore(mates, "DELETE FROM grouped WHERE player = (SELECT number FROM player WHERE external_id = '" + id + "')");
      return {
        [name("invite-to-play")]: {
          bad_request: go("PUT", `/invites/${other}`, { data: { text: "come and play" } }),
          ...wrong("PUT", `/invites/${other}`, {}),
          ...Object.fromEntries(Object.entries(both(ask_, game)).map(([reason, run]) => [reason, after(run)])),
          part_off: () => switched({ invites: null }, ask_),
          cannot_invite: go("PUT", `/invites/${game ? "AAAAAAAAAAAA" : "nobody"}`, {}),
          invited_lately: async () => {
            await fresh();
            await ask_();
            await inStore(mates, `UPDATE play_invite SET changes = ${INVITES.most}`);
            return go("PUT", `/invites/${other}`, { data: { room: "B" } })();
          },
          too_many_play_invites: async () => {
            await fresh();
            await inStore(mates, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${INVITES.most}) INSERT INTO play_invite (player, other, sent, ends, state, times, gone) SELECT 900000 + i, (SELECT number FROM player WHERE external_id = '${id}'), ${Date.parse(EXAMPLE_NOW)}, 1, 'open', 1, 9e15 FROM n`);
            return ask_();
          },
          player_restricted: mateKept(id, ask_),
        },
        [name("list-invites")]: {
          ...(!game && { bad_request: () => mate("GET", "/invites", undefined, "a%20b") }),
          ...wrong("GET", "/invites"),
          part_off: () => switched({ invites: null }, go("GET", "/invites")),
          ...(game && { slow_down: () => busy("LIMIT_PLAYER", go("GET", "/invites")) }),
        },
        [name("accept-invite")]: {
          bad_request: go("POST", `/invites/${other}/accept`, { x: 1 }),
          ...wrong("POST", `/invites/${other}/accept`, {}),
          over_budget: after(() => usedUp("rows_written", accept, mates), asked),
          share_used: after(() => usedUp(game ? "open_invites" : "invites", accept, mates), asked),
          ...(game && { slow_down: () => busy("LIMIT_PLAYER", accept) }),
          part_off: () => switched({ invites: null }, accept),
          no_play_invite: after(accept),
          player_restricted: mateKept(id, accept),
        },
        [name("remove-invite")]: takes(`/invites/${other}`),
        [name("create-invite-link")]: {
          bad_request: go("POST", "/invite-links", { data: { "a b": 1 } }),
          ...wrong("POST", "/invite-links", {}),
          ...Object.fromEntries(Object.entries(both(link, game)).map(([reason, run]) => [reason, after(run)])),
          part_off: () => switched({ invite_links: null }, link),
          too_many_invite_links: after(link, ...Array(INVITE_LINKS.open).fill(link)),
          player_restricted: mateKept(id, link),
        },
        [name("list-invite-links")]: {
          ...(!game && { bad_request: () => mate("GET", "/invite-links", undefined, "a%20b") }),
          ...wrong("GET", "/invite-links"),
          ...(game && { slow_down: () => busy("LIMIT_PLAYER", go("GET", "/invite-links")) }),
        },
        [name("use-invite-link")]: {
          bad_request: go("POST", "/invite-links/use", { code: "short" }),
          ...wrong("POST", "/invite-links/use", { code: CODE }),
          over_budget: withCode("rows_written"),
          share_used: withCode(game ? "open_invites" : "invites"),
          part_off: () => switched({ invite_links: null }, go("POST", "/invite-links/use", { code: CODE })),
          wrong_invite_code: go("POST", "/invite-links/use", { code: CODE }),
          player_restricted: mateKept(id, go("POST", "/invite-links/use", { code: CODE })),
          slow_down: async () => {
            if (game) return busy("LIMIT_OPEN", go("POST", "/invite-links/use", { code: CODE }));
            const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
            const said = await go("POST", "/invite-links/use", { code: CODE })();
            limit.mockRestore();
            return said;
          },
        },
        [name("remove-invite-link")]: takes(`/invite-links/${CODE}`),
        [name("set-groups")]: {
          bad_request: go("PUT", groups, {}),
          ...wrong("PUT", groups, city("berlin")),
          over_budget: () => out().then(() => usedUp("rows_written", choose, mates)),
          ...(game ? { games_share_used: () => out().then(() => usedUp("open_social", choose, mates)), slow_down: () => busy("LIMIT_PLAYER", choose), server_only: go("PUT", groups, { groups: { school: "s1" } }) } : { share_used: () => out().then(() => usedUp("invites", choose, mates)) }),
          unknown_group: go("PUT", groups, { groups: { nope: "x" } }),
          unknown_group_value: go("PUT", groups, city("atlantis")),
          ...(game && {
            group_changed_twice: async () => {
              await out();
              for (const value of ["berlin", "lisbon"]) expect((await call("PUT", groups, city(value))).status).toBe(200);
              return choose();
            },
          }),
          groups_said_no: async () => {
            await call("PUT", groups, { on: false });
            const said = await choose();
            await inStore(mates, "UPDATE player SET no_groups = 0");
            return said;
          },
          player_restricted: () => out().then(mateKept(id, choose)),
        },
        [name("get-groups")]: {
          ...(!game && { bad_request: () => mate("GET", "/groups", undefined, "a%20b") }),
          ...wrong("GET", groups),
          ...(game && { slow_down: () => busy("LIMIT_PLAYER", go("GET", groups)) }),
        },
      };
    };
    const mateToken = await mates.token("u_1001");
    /** A ranking inside a group. The one of the game reads the group of the player. */
    const groupTries = (go: (path: string) => ReturnType<typeof ask>, who: string): Tries => ({
      bad_request: () => go("high-score/groups/city?limit=0"),
      unknown_board: () => go(`nope/groups/city${who}`),
      unknown_group: () => go(`high-score/groups/nope${who}`),
      wrong_board: () => go(`gone/groups/city${who}`),
      one_period_only: () => go(`daily/groups/city${who}${who ? "&" : "?"}period=2026-12-21,2026-12-22`),
      bad_period: () => go(`high-score/groups/city${who}${who ? "&" : "?"}period=2026-12-22`),
      group_too_large: async () => {
        await grouped(() => inStore(mates, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${GROUPS.members}) INSERT INTO grouped (player, kind, value) SELECT 900000 + i, (SELECT kind FROM grouped WHERE value = 's1'), 's1' FROM n`));
        const said = await go(`high-score/groups/school${who}`);
        await inStore(mates, "DELETE FROM grouped WHERE player > 900000");
        return said;
      },
    });
    /** No rows are left today for a new ranking. */
    const unread = async (go: () => ReturnType<typeof ask>) => {
      const set = (rows: number) => runInDurableObject(appObject(env, mates.app), ({ store }) => {
        store.ranked = store.groupReads = undefined;
        store.kv.put("group_reads", { day: Math.floor(Date.parse(EXAMPLE_NOW) / 86_400_000), rows });
      });
      await set(1e12);
      const said = await go();
      await set(0);
      return said;
    };
    const withToken = (path: string, token = mateToken) => ask(`/v1/public/${mates.key}/boards/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const cards = (body: object, token = mateToken) => mateCall("POST", "/player-cards", body, token);
    const HANDLE = { handles: [mateHandle] };
    const together = () => send(mates, "POST", "/v1/played-together", { players: ["u_1001", "u_1002"] });
    /** The same people within the hour write nothing, and what writes nothing needs no room. */
    const met = async (column: "rows_written" | "invites") => (await inStore(mates, "DELETE FROM met"), usedUp(column, together, mates));
    const [referred, newMate] = [
      async (id: string) => mate("POST", "/referral", {}, id),
      async () => {
        await fresh();
        const { code } = (await mate("POST", "/invite-links", {})).body;
        const id = `new-${++keys}`;
        expect((await sendEvent(mates, { player: id, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
        expect((await mate("POST", "/invite-links/use", { code }, id)).body).toMatchObject({ referral: true });
        return id;
      },
    ];
    const socialTries: Record<string, Tries> = {
      ...mateTries(false),
      ...mateTries(true),
      "confirm-referral": {
        bad_request: () => mate("POST", "/referral", { x: 1 }),
        no_player: () => referred("nobody"),
        part_off: () => switched({ invite_links: {} }, () => referred("u_1002")),
        no_referral: () => referred("u_1001"),
        over_budget: async () => {
          const id = await newMate();
          return usedUp("rows_written", () => referred(id), mates);
        },
        share_used: async () => {
          const id = await newMate();
          return usedUp("invites", () => referred(id), mates);
        },
      },
      "group-board": { ...groupTries((path) => grouped(() => send(mates, "GET", `/v1/boards/${path}`)), "?player=u_1001"), slow_down: () => grouped(() => unread(() => send(mates, "GET", "/v1/boards/high-score/groups/school?value=s1"))) },
      "public-group-board": {
        ...groupTries((path) => grouped(() => withToken(path)), ""),
        bad_player_token: () => withToken("high-score/groups/city", "sr_pt_nothing"),
        slow_down: () => busy("LIMIT_OPEN", () => withToken("high-score/groups/city")),
        sign_in_first: async () => {
          const { token } = (await mateCall("POST", "/player-tokens", {})).body;
          return withToken("high-score/groups/city", token);
        },
      },
      "player-cards": { bad_request: () => send(mates, "POST", "/v1/player-cards", {}), part_off: () => switched({ player_cards: null }, () => send(mates, "POST", "/v1/player-cards", { players: ["u_1001"] })) },
      "public-player-cards": {
        bad_request: () => cards({}),
        part_off: () => switched({ player_cards: null }, () => cards(HANDLE)),
        bad_player_token: () => cards(HANDLE, "sr_pt_nothing"),
        slow_down: () => busy("LIMIT_OPEN", () => cards(HANDLE)),
      },
      "played-together": {
        bad_request: () => send(mates, "POST", "/v1/played-together", { players: ["u_1001"] }),
        part_off: () => switched({ recent_players: false }, together),
        over_budget: () => met("rows_written"),
        share_used: () => met("invites"),
      },
    };

    /** A player in the app that has no room, from before. */
    const known = () => appObject(env, broke.app).record({ player: "u_1", key: "before", at: Date.parse(EXAMPLE_NOW), scores: [] }, room(1e9));
    /** A test app without any room. */
    const spent = async (name: string) => {
      const none = await testAppOf(name, broke);
      await limitRows(none.app.id, 0);
      return none;
    };
    /** The same refusals for both: `one` gives a player of their own and a way to save. */
    const saveTries = (app: Made, one: () => Promise<(more?: object, slot?: string) => ReturnType<typeof ask>>): Tries => ({
      save_too_large: async () => (await one())({ data: "x".repeat(65_537) }),
      save_conflict: async () => {
        const go = await one();
        expect((await go()).status).toBe(200);
        return go({ data: "y" });
      },
      too_many_saves: async () => {
        const go = await one();
        for (const slot of "abcde") expect((await go({}, slot)).status).toBe(200);
        return go({}, "f");
      },
      saves_full: async () => {
        const go = await one();
        await inStore(app, "UPDATE meta SET saves_bytes = saves_bytes + 200000000");
        const said = await go();
        await inStore(app, "UPDATE meta SET saves_bytes = saves_bytes - 200000000");
        return said;
      },
      save_too_often: async () => {
        const go = await one();
        for (let i = 0; i < 5; i++) for (const slot of "ab") await inStore(app, `DELETE FROM save WHERE slot = '${slot}'`).then(() => go({}, slot));
        return go({}, "c");
      },
    });
    /** A guest that a game made fills 64 KB, and then their game or a server sends more. */
    const fullGuest = async (go: (one: { player: string; secret: string }) => ReturnType<typeof ask>) => {
      const one = await newGuest();
      expect((await saveFrom(one.secret, { data: "x".repeat(65_536) })).status).toBe(200);
      return go(one);
    };

    // One player more than a piece of a count.
    const sorted = await newApp("sorted");
    expect((await send(sorted, "POST", "/v1/setup", { segments: [{ key: "all", title: "All", when: [0, "=", 0] }] })).status).toBe(200);
    await runInDurableObject(appObject(env, sorted.app), ({ store }) => {
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001) INSERT INTO player (number, external_id, handle, created) SELECT i, 'm_' || i, 'handle-' || i, ? FROM n", store.now());
    });

    const backIn = async () => {
      await gameCall("/player/segments", { on: false }, player.secret, {}, "PUT");
      return gameCall("/player/segments", { on: true }, player.secret, {}, "PUT");
    };

    /** The same for a player who hid themself. */
    const shownAgain = async () => {
      await gameCall("/player/hidden", { on: true }, player.secret, {}, "PUT");
      return gameCall("/player/hidden", { on: false }, player.secret, {}, "PUT");
    };
    const choose = (name: string, secret = player.secret) => gameCall("/player/name", { name }, secret, {}, "PUT");
    const setNames = async (names: object | boolean) => expect((await send(games, "POST", "/v1/setup", { names })).status).toBe(200);

    const NOBODY = "0000000000000000";

    // A test app whose studio has one id of Google, and a token whose signature nobody can check: the keys do not come here.
    const signing = await signInApp(testing);
    const GOOGLE = "1234567890-abc123def456.apps.googleusercontent.com";
    const ids = (google: string[]) => env.DB.prepare("UPDATE workspace SET google_clients = ? WHERE id = 'refusals'").bind(JSON.stringify(google)).run();
    await ids([GOOGLE]);
    const unsigned = async (more: object = {}) => {
      const now = Date.parse(EXAMPLE_NOW) / 1000;
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
      return `${part({ alg: "RS256", kid: "a" })}.${part({ iss: "https://accounts.google.com", aud: GOOGLE, sub: "1", iat: now, exp: now + 60, nonce: "x", ...more })}.x`;
    };
    const signTest = async () => ask(`/v1/public/${signing.key}/sign-in`, { method: "POST", body: JSON.stringify({ provider: "google", nonce: await nonceOf(signing), token: "test:new" }) });
    /** An app made for children, whose players try to sign in. */
    const young = async (name: string) => {
      const app = await signInApp(await newApp(name));
      expect((await aboutIt(app, { for_children: true })).status).toBe(200);
      return app;
    };
    const signInTries = (go: (body: object) => ReturnType<typeof ask>): Tries => {
      const one = async (more: object = {}, claims: object = {}) => {
        const nonce = await nonceOf(signing);
        return go({ provider: "google", nonce, token: await unsigned({ nonce, ...claims }), ...more });
      };
      const steam = async (answer?: () => Promise<Response>) => {
        await env.DB.prepare("INSERT OR REPLACE INTO steam_app (workspace, steam_app, sealed, created) VALUES ('refusals', 480, ?, 1)").bind(sealSteamKey("refusals", 480, "0".repeat(32))).run();
        const { nonce } = (await ask(`/v1/public/${signing.key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider: "steam" }) })).body;
        if (answer) vi.spyOn(globalThis, "fetch").mockImplementationOnce(answer);
        return go({ provider: "steam", nonce, token: { app_id: 480, ticket: "ab".repeat(40) } });
      };
      return {
        bad_request: () => one({ token: "x" }),
        wrong_nonce: () => one({ nonce: "x".repeat(60) }),
        sign_in_not_set_up: async () => {
          await ids([]);
          const said = await one();
          await ids([GOOGLE]);
          return said;
        },
        wrong_client_id: () => one({}, { aud: "2.apps.googleusercontent.com" }),
        wrong_sign_in: () => one({}, { iss: "https://elsewhere.example" }),
        play_games_refused: async () => {
          await savePlayClient(env.DB, { user: "u1", workspace: "refusals", role: "owner" }, GOOGLE, "made-up-secret-of-a-test");
          vi.spyOn(globalThis, "fetch").mockImplementationOnce(async () => Response.json({ error: "invalid_client" }, { status: 401 }));
          return go({ provider: "play_games", nonce: (await ask(`/v1/public/${signing.key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider: "play_games" }) })).body.nonce, token: { client_id: GOOGLE, code: "4/x" } });
        },
        steam_refused: () => {
          forgetRefusals();
          return steam(async () => new Response(null, { status: 403 }));
        },
        steam_busy: async () => {
          forgetRefusals();
          await env.DB.batch(["games", "server"].map((who) => env.DB.prepare("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, '40000', '9999-01-01T00:00:00.000Z', '', '')").bind(`steam ${who} refusals 480`)));
          const said = await steam(); // Steam is not asked.
          await env.DB.prepare("DELETE FROM verification WHERE id LIKE 'steam %'").run();
          return said;
        },
        sign_in_unavailable: () => one(),
      };
    };
    /* Joined sign-ins, with the made-up tokens of a test app. */
    const NO_SIGN_IN = `pl_${"x".repeat(32)}`;
    /** A live app that sends codes by email. The mail service is pretended, and nothing here gets as far as a mail. */
    let mailer: Made | undefined;
    const mailing = async () => {
      const app = (mailer ??= await signInApp(await newApp("mailing")));
      await env.DB.prepare("UPDATE workspace SET player_mail = 1 WHERE id = ?").bind(app.app.workspace).run();
      expect((await send(app, "POST", "/v1/setup", { privacy_url: "https://game.example/privacy", sign_in: { email: true } })).status).toBe(200);
      return app;
    };
    /** What only the calls of a game say, because only they take a code by email. */
    const mailTries = (path: string, more: object = {}): Tries => {
      const typed = async (app: Made) => ask(`/v1/public/${app.key}/sign-in${path}`, { method: "POST", body: JSON.stringify({ provider: "email", nonce: await nonceOf(app, "email"), token: { email: "ann@people.example", code: "AAAAAAAAAA" }, ...more }) });
      return { test_app_address: () => typed(signing), wrong_code: async () => typed(await mailing()) };
    };
    /** Asks for a code, with a puzzle that is solved. */
    const askCode = async (app: Made, more: object = {}, email = "ann@people.example") => {
      const { nonce, puzzle, bits } = (await ask(`/v1/public/${app.key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider: "email" }) })).body;
      return ask(`/v1/public/${app.key}/sign-in/code`, { method: "POST", body: JSON.stringify({ email, nonce, puzzle, guesses: await solve(puzzle, email, bits), ...more }) });
    };
    const proof = async (name: string, provider = "google") => ({ provider, nonce: await nonceOf(signing, provider), token: `test:${name}` });
    const inGame = (path: string) => (body: object) => ask(`/v1/public/${signing.key}/sign-in${path}`, { method: "POST", body: JSON.stringify(body) });
    const enter = async (name: string, provider?: string) => (await inGame("")(await proof(name, provider))).body as { player: string; secret: string };
    const serverJoins = (id: string, body: object) => send(signing, "POST", `/v1/players/${id}/sign-ins`, body);
    const scoredAs = async (player: string, board: string, score = 1) => expect((await sendEvent(signing, of(board, { score }, player))).body.scores[0].result).toBe("counted");
    const playedAs = async (name: string) => scoredAs((await enter(name)).player, "best");
    expect((await send(signing, "POST", "/v1/boards", { boards: [{ key: "best", title: "best", mode: "best" }, { key: "total", title: "total", mode: "total" }] })).status).toBe(200);
    await scoredAs("u_all", "best");
    await enter("ann");
    /** A player with an id of the developer, whom this sign-in opens. */
    const ofServer = async (name: string) => {
      await scoredAs(`u_${name}`, "best");
      expect((await serverJoins(`u_${name}`, await proof(name))).status).toBe(200);
    };
    const codeFor = async (name: string) => ((await enter(name)), (await inGame("/link-code")(await proof(name))).body.code as string);
    /** What keeps two sign-ins apart. `go` joins the second one to the player of the first. */
    let pair = 0;
    const joinTries = (go: (account: string, other: object) => ReturnType<typeof ask>): Tries => {
      const names = () => [`one-${++pair}`, `two-${pair}`] as const;
      return {
        sign_in_linked: async () => {
          const [one, two] = names();
          expect((await inGame("/link")({ ...(await proof(`${two}-more`)), code: await codeFor(two) })).status).toBe(200);
          return go(one, await proof(two));
        },
        too_many_sign_ins: async () => {
          const [one, two] = names();
          const { player } = await enter(one);
          for (let i = 1; i < MOST_SIGN_INS; i++) expect((await serverJoins(player, await proof(`${one}-${i}`))).status).toBe(200);
          return go(one, await proof(two));
        },
        // The passkeys of a game come from the developer's server.
        too_many_passkeys: async () => {
          const [one, two] = names();
          for (const [name, keys] of [[one, MOST_PASSKEYS], [two, 1]] as const) {
            const { player } = await enter(name);
            await runInDurableObject(appObject(env, signing.app), ({ store }) => {
              for (let i = 0; i < keys; i++) store.all("INSERT INTO passkey (id, player, domain, key, created) SELECT ?, number, 'a.example', 'x', 1 FROM player WHERE external_id = ?", `${name}-${i}`, player);
            });
          }
          return go(one, await proof(two));
        },
        player_restricted: async () => {
          const [one, two] = names();
          const { player } = await enter(two);
          await appObject(env, signing.app).restrict(player, true, room(1e9));
          return go(one, await proof(two));
        },
        game_center_not_joined: async () => {
          const [one, two] = names();
          return go(one, await proof(two, "game_center"));
        },
      };
    };
    /** The upload in a copy without the binding that runs a module. */
    const loaderless = async ({ secret }: Made) => {
      const res = await copy.fetch(new Request("https://scoreroost.test/v1/rules-module", { method: "PUT", headers: { Authorization: `Bearer ${secret}` }, body: "export default () => 1" }), { ...env, LOADER: undefined }, createExecutionContext());
      return { status: res.status, body: (await res.json()) as any };
    };
    const putModule = (made: Made, code: string) => send(made, "PUT", "/v1/rules-module", code);
    // One module room that runs, and what stands in the way of another one.
    const ROOM_CALL = ALL_CALLS.find(({ id }) => id === "make-module-room")!.example.body!;
    const quiet = await moduleApp("module-refusals");
    // Its room goes on when somebody leaves it for good.
    const stays = await moduleApp("staying", "export const room = (event, state) => ({ state: state ?? {} });");
    await send(stays, "POST", "/v1/module-rooms", ROOM_CALL);
    await send(quiet, "POST", "/v1/module-rooms", ROOM_CALL);
    /** The object of the app in a copy without that binding. */
    const unloaded = async (go: () => ReturnType<typeof ask>) => {
      const loader = (is: boolean) => runInDurableObject(appObject(env, quiet.app), ({ store }) => void (store.loader = is));
      await loader(false);
      const said = await go();
      await loader(true);
      return said;
    };
    const fewer = async (of: "open" | "players", go: () => ReturnType<typeof ask>) => {
      const limits = (of === "open" ? MODULE_ROOMS.rooms : MODULE_ROOMS) as unknown as Record<string, number>;
      const most = limits[of]!;
      limits[of] = of === "open" ? 0 : 2;
      const said = await go();
      limits[of] = most;
      return said;
    };
    const hook = (app: Made, url: string, event = "level.up") => send(app, "POST", "/v1/webhooks", { url, events: [event] });

    const aboutIt = (made: Made, more: object = {}) => send(made, "PUT", "/v1/profile", { type: "game", name: "Nest", ...more });
    /* An app with teams of two, and names. */
    const teams = await newApp("teaming");
    const team = (path: string, method = "PUT", body: object | undefined = {}, app = teams) => send(app, method, `/v1/teams/${path}`, method === "PUT" ? body : undefined);
    const clans = { key: "clans", title: "Clans", mode: "best", period: "day", teams: true, public: true };
    expect((await send(teams, "POST", "/v1/setup", { teams: { size: 2 }, names: true, boards: [clans, { key: "ever", title: "Ever", mode: "total", teams: true, public: true }, { key: "all", title: "All", mode: "best", public: true }] })).status).toBe(200);
    for (const player of ["u_1", "u_2", "u_3"]) await sendEvent(teams, of("all", {}, player));
    for (const path of ["full", "other", "full/members/u_1", "full/members/u_2"]) expect((await team(path)).status).toBe(200);
    await appObject(env, teams.app).decideTeamName("other", "stop", room(1e9));
    const clanTries = (go: (path: string) => ReturnType<typeof ask>): Tries => ({
      bad_request: () => go("clans/teams?period=x"),
      unknown_board: () => go("nope/teams"),
      one_period_only: () => go("clans/teams?period=2026-12-21,2026-12-22"),
      bad_period: () => go("ever/teams?period=2026-12-22"),
      no_teams: () => go("all/teams"),
    });
    const openTeams = (path: string, headers: Record<string, string> = {}) => ask(`/v1/public/${teams.key}/boards/${path}`, { headers });
    const teamTries: Record<string, Tries> = {
      "save-team": {
        bad_request: () => team("a%20b"),
        over_budget: () => team("new", "PUT", {}, broke),
        teams_off: () => team("new", "PUT", {}, made),
        too_many_teams: () =>
          runInDurableObject(appObject(env, teams.app), ({ store }) => {
            store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000) INSERT INTO team (external_id, handle, created) SELECT 'many ' || i, 'many ' || i, 0 FROM n");
          }).then(async () => {
            const said = await team("new");
            await runInDurableObject(appObject(env, teams.app), ({ store }) => void store.all("DELETE FROM team WHERE created = 0"));
            return said;
          }),
        names_off: async () => {
          expect((await send(teams, "POST", "/v1/setup", { names: false })).status).toBe(200);
          const said = await team("full", "PUT", { name: "Foxes" });
          expect((await send(teams, "POST", "/v1/setup", { names: true })).status).toBe(200);
          return said;
        },
        name_stopped: () => team("other", "PUT", { name: "Foxes" }),
        bad_name: () => team("full", "PUT", { name: "a@b.example" }),
        player_name_taken: async () => {
          expect((await send(teams, "POST", "/v1/setup", { names: { number: "never" } })).status).toBe(200);
          expect((await team("full", "PUT", { name: "Red Foxes" })).status).toBe(200);
          return team("new", "PUT", { name: "red foxes" });
        },
      },
      "join-team": {
        bad_request: () => team("full/members/u_1", "PUT", { role: "boss" }),
        over_budget: () => team("full/members/u_1", "PUT", {}, broke),
        teams_off: () => team("full/members/u_1", "PUT", {}, made),
        no_team: () => team("nope/members/u_3"),
        no_player: () => team("full/members/nobody"),
        in_another_team: () => team("other/members/u_1"),
        team_full: () => team("full/members/u_3"),
        made_by_game: async () => {
          await runInDurableObject(appObject(env, teams.app), ({ store }) => void store.all("UPDATE player SET device = 1 WHERE external_id = 'u_3'"));
          return team("other/members/u_3");
        },
      },
      "list-teams": { bad_request: () => send(teams, "GET", "/v1/teams?limit=0") },
      "get-team": { bad_request: () => team("a%20b", "GET"), no_team: () => team("nope", "GET") },
      "board-teams": {
        ...clanTries((path) => send(teams, "GET", `/v1/boards/${path}`)),
        no_team: () => send(teams, "GET", "/v1/boards/clans/teams?team=nope"),
        no_player: () => send(teams, "GET", "/v1/boards/clans/teams?player=nobody"),
      },
      "public-teams": {
        ...clanTries(openTeams),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await openTeams("clans/teams?limit=7");
          limit.mockRestore();
          return said;
        },
        bad_player_token: () => openTeams("clans/teams", { Authorization: "Bearer sr_pt_nothing" }),
      },
      "leave-team": { bad_request: () => team("full/members/a%20b", "DELETE") },
      "delete-team": { bad_request: () => team("a%20b", "DELETE") },
    };
    // Items: a shop whose two players own a hat and three potions, and codes that each refuse something.
    const [stall, shelf] = [await stallApp("stall"), await newApp("shelf")];
    const stallSetUp = async (body: object) => expect((await send(stall, "POST", "/v1/setup", body)).body.saved).toBe(true);
    const later = { currencies: [{ key: "gems", title: "Gems" }], items: [{ key: "free", title: "Free" }, { key: "gone", title: "Gone" }] };
    await stallSetUp(later);
    const stallCall = (method: string, path: string, body?: object, id = "u_1001") => send(stall, method, `/v1/players/${id}${path}`, body, { "Idempotency-Key": `stall-${++keys}` });
    const shopCall = (method: string, path: string, body?: object, secret = stall.guest) =>
      ask(`/v1/public/${stall.key}${path}`, { method, headers: { ...(secret && { Authorization: `Bearer ${secret}` }), "Idempotency-Key": `shop-${++keys}` }, body: body && JSON.stringify(body) });
    for (const id of ["u_1001", stall.player]) expect((await stallCall("POST", "/items", { item: "red-hat", amount: 1 }, id)).status).toBe(200);
    expect((await stallCall("POST", "/items", { item: "potion", amount: 3 })).status).toBe(200);
    const shut = (await ask(`/v1/public/${stall.key}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string };
    expect((await sendEvent(stall, { player: "shut", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    for (const id of ["shut", shut.player]) expect((await stallCall("PUT", "/restricted", { on: true }, id)).status).toBe(200);
    const batch = (key: string, more: object = {}, app: Made = stall) => send(app, "PUT", `/v1/gift-codes/${key}`, { title: key, gives: [{ currency: "coins", amount: 1 }], ends: "2027-01-31T00:00:00Z", ...more });
    const codes: [string, object][] = [["opencode", {}], ["servercode", { from: "server" }], ["membercode", { from: "signed_in" }], ["fullcode", { gives: [{ item: "red-hat", amount: 1 }] }], ["gemcode", { gives: [{ currency: "gems", amount: 1 }] }], ["gonecode", { gives: [{ item: "gone", amount: 1 }] }], ["goalcode", { gives: [{ goal: "ten-bosses" }] }]];
    for (const [key, more] of codes) expect((await batch(key, { code: key, most: 10, from: "everyone", ...more })).status).toBe(200);
    expect((await batch("once")).status).toBe(200);
    await stallSetUp({ currencies: [{ ...later.currencies[0]!, off: true }], items: [{ ...later.items[1]!, off: true }], goals: [{ ...ITEMS_SETUP.goals[0]!, off: true }] });
    const usedBy = async (from: string, go: () => ReturnType<typeof ask>) => {
      await stallSetUp({ item_use: { from } });
      const said = await go();
      await stallSetUp({ item_use: { from: "everyone" } });
      return said;
    };
    const PRICE = { currency: "coins", amount: 20 };
    const wrongCodes = async (id: string) => {
      for (let i = 0; i < 20; i++) expect((await stallCall("POST", "/redeem", { code: `WRONG${i}` }, id)).body.error).toBe("wrong_gift_code");
    };
    /** What a call for one player refuses, from the server or from a game. */
    const itemTries = (go: (body: object, id?: string) => ReturnType<typeof ask>, method: string, path: string, body: object, game: boolean): Tries => ({
      bad_request: () => go({ nothing: 1 }),
      player_restricted: () => go(body, game ? shut.secret : "shut"),
      share_used: () => usedUp(game ? "open_items" : "items", () => go(body), stall),
      ...(game
        ? {
            bad_player_secret: () => go(body, WRONG),
            slow_down: () => busy("LIMIT_PLAYER", () => go(body)),
            over_budget: () => usedUp("rows_written", () => go(body), stall),
            ...(!path.startsWith("/redeem") && { server_only: () => usedBy("server", () => go(body)), sign_in_first: () => usedBy("signed_in", () => go(body)) }),
          }
        : { no_player: () => go(body, "nobody"), over_budget: () => send(broke, method, `/v1/players/u_1${path}`, body) }),
    });
    const ofShop = (game: boolean): Record<string, Tries> => {
      const go = (method: string, path: string) => (body: object, who?: string) => (game ? shopCall : stallCall)(method, path, body, who);
      const [buy, use, wear, redeem] = [go("POST", "/items/buy"), go("POST", "/items/use"), go("PUT", "/worn/hat"), go("POST", "/redeem")];
      const dress = go("PUT", "/worn");
      return {
        "buy-item": {
          ...itemTries(buy, "POST", "/items/buy", { item: "potion", price: PRICE }, game),
          unknown_item: () => buy({ item: "nope", price: PRICE }),
          not_for_sale: () => buy({ item: "free", price: PRICE }),
          price_changed: () => buy({ item: "potion", price: { ...PRICE, amount: 1 } }),
          item_full: () => buy({ item: "red-hat", price: { ...PRICE, amount: 200 } }),
          not_enough: () => buy({ item: "potion", amount: 60, price: PRICE }),
        },
        "use-item": {
          ...itemTries(use, "POST", "/items/use", { item: "potion" }, game),
          unknown_item: () => use({ item: "nope" }),
          not_enough_items: () => use({ item: "potion", amount: 90 }),
        },
        "wear-item": { ...itemTries(wear, "PUT", "/worn/hat", { item: "red-hat" }, game), not_worn_there: () => wear({ item: "potion" }) },
        "wear-outfit": { ...itemTries(dress, "PUT", "/worn", { worn: { hat: "red-hat" } }, game), not_worn_there: () => dress({ worn: { hat: "potion" } }) },
        "redeem-code": {
          ...itemTries(redeem, "POST", "/redeem", { code: "OPENCODE" }, game),
          wrong_gift_code: () => redeem({ code: "NOPE" }),
          gift_code_had: async () => {
            expect((await redeem({ code: "OPENCODE" })).status).toBe(200);
            return redeem({ code: "OPENCODE" });
          },
          gift_code_tries: async () => {
            await wrongCodes(game ? tired.player : "tired");
            return redeem({ code: "OPENCODE" }, game ? tired.secret : "tired");
          },
          item_full: () => redeem({ code: "FULLCODE" }),
          unknown_currency: () => redeem({ code: "GEMCODE" }),
          unknown_item: () => redeem({ code: "GONECODE" }),
          unknown_goal: () => redeem({ code: "GOALCODE" }),
          ...(game && { server_only: () => redeem({ code: "SERVERCODE" }), sign_in_first: () => redeem({ code: "MEMBERCODE" }) }),
        },
      };
    };
    const tired = (await ask(`/v1/public/${stall.key}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string };
    expect((await sendEvent(stall, { player: "tired", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    const make = (key: string, count = 1, more = `make-${++keys}`, app: Made = stall) => send(app, "POST", `/v1/gift-codes/${key}/codes`, { count }, { "Idempotency-Key": more });
    /** With as many batches, or unused codes, as an app may have. */
    const fullShelf = async (go: () => ReturnType<typeof ask>) => {
      await inStore(shelf, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50) INSERT OR IGNORE INTO code_batch (id, key, title, gives_json, "from", ends) SELECT i, 'b' || i, 'B', '[]', 'server', 9e15 FROM n`);
      await inStore(shelf, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000) INSERT OR IGNORE INTO code_once (code, batch) SELECT 'c' || i, 1 FROM n");
      return go();
    };

    // Messages to players: an app with a server, and the game with a guest from before all news.
    const COIN = [{ currency: "note-coin", amount: 1 }];
    const note = (more: object = {}) => ({ title: "Hi", text: "Hello", gift: COIN, ...more });
    const ENDS = "2027-01-05T00:00:00Z";
    for (const app of [letters, games]) expect((await send(app, "POST", "/v1/setup", { messages: {}, currencies: [{ key: "note-coin", title: "Coin" }] })).status).toBe(200);
    expect((await sendEvent(letters, { player: "u_in", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    const early = await newGuest();
    await inStore(games, `UPDATE player SET created = 0 WHERE external_id = '${early.player}'`);
    const post = (app: Made, path: string, body: object) => send(app, "POST", path, body, { "Idempotency-Key": `note-${++keys}` });
    const publish = (more: object = {}, app = letters) => post(app, "/v1/news", { message: note(), ends: ENDS, ...more });
    const newNews = async (app: Made, more: object = {}) => (await publish({ message: note(more), from: "everyone" }, app)).body.id as number;
    const newNote = async (app: Made, id: string, more: object = {}) => {
      await inStore(app, "DELETE FROM inbox"); // The clock stands still, and a second message of the same moment shows a millisecond later.
      expect((await post(app, "/v1/messages", { players: [id], message: note(more) })).body.sent).toBe(1);
      return (await send(app, "GET", `/v1/players/${id}/messages`)).body.messages[0].id as number;
    };
    const withoutMessages = async (app: Made, go: () => ReturnType<typeof ask>) => {
      expect((await send(app, "POST", "/v1/setup", { messages: null })).status).toBe(200);
      const said = await go();
      expect((await send(app, "POST", "/v1/setup", { messages: {} })).status).toBe(200);
      return said;
    };
    /** The clock stands still, so nothing is sent. */
    const withPushOn = async (go: () => ReturnType<typeof ask>) => {
      await inStore(letters, "DELETE FROM news");
      expect((await send(letters, "POST", "/v1/setup", { messages: { push: {} } })).status).toBe(200);
      const said = await go();
      expect((await send(letters, "POST", "/v1/setup", { messages: { push: null } })).status).toBe(200);
      await inStore(letters, "DELETE FROM news");
      return said;
    };
    /** What the developer writes for players is checked in the same way in each of these calls. */
    const writtenTries = (go: (more?: object) => ReturnType<typeof ask>): Tries => ({
      bad_request: () => go({ message: { title: "Hi" } }),
      part_off: () => withoutMessages(letters, go),
      unknown_picture: () => go({ message: note({ picture: `picture:${"0".repeat(16)}` }) }),
      unknown_item: () => go({ message: note({ gift: [{ item: "nope", amount: 1 }] }) }),
      unknown_currency: () => go({ message: note({ gift: [{ currency: "nope", amount: 1 }] }) }),
      share_used: () => usedUp("messages", go, letters),
      over_budget: () => usedUp("rows_written", go, letters),
    });
    const giftTries = (what: "messages" | "news", app: Made, { player: id, secret }: { player: string; secret?: string }): Tries => {
      const take = (n: number | string) => (secret ? gameCall(`/${what}/${n}/take`, undefined, secret) : send(app, "POST", `/v1/players/${id}/${what}/${n}/take`));
      const fresh = (more: object = {}) => (what === "news" ? newNews(app, more) : newNote(app, id, more));
      const later = (go: (n: number) => ReturnType<typeof ask>) => async () => go(await fresh());
      /** Its gift names what the app had once. */
      const lost = (gift: string) => later(async (n) => (await inStore(app, `UPDATE ${what === "news" ? "news" : "inbox"} SET gift_json = '[${gift}]' WHERE id = ${n}`), take(n)));
      return {
        bad_request: () => take("x"),
        [what === "news" ? "unknown_news" : "unknown_message"]: () => take(999_999),
        no_gift: async () => take(await fresh({ gift: null })),
        part_off: later((n) => withoutMessages(app, () => take(n))),
        player_restricted: later((n) => kept(app, () => id, () => take(n))()),
        item_full: async () => {
          expect((await take(await fresh())).status).toBe(200);
          const n = await fresh();
          await inStore(app, "UPDATE balance SET amount = 1000000000000000");
          const said = await take(n);
          await inStore(app, "UPDATE balance SET amount = 1");
          return said;
        },
        unknown_item: lost('{"item":"gone","amount":1}'),
        unknown_currency: lost('{"currency":"gone","amount":1}'),
        over_budget: later((n) => usedUp("rows_written", () => take(n), app)),
        ...(secret
          ? { bad_player_secret: () => gameCall(`/${what}/1/take`, undefined, WRONG), games_share_used: later((n) => usedUp("open_social", () => take(n))), slow_down: () => busy("LIMIT_PLAYER", () => take(1)) }
          : { no_player: () => send(app, "POST", `/v1/players/nobody/${what}/1/take`), share_used: later((n) => usedUp("messages", () => take(n), app)) }),
      };
    };
    /** A message of a new player that waits for an answer. */
    const asked = async () => {
      const from = `asks_${++keys}`;
      return { from, id: (await write(letters, from)).body.id as string };
    };
    const reply = (id: string, text = "Thanks.") => send(letters, "POST", `/v1/feedback/${id}/answer`, { text });
    const inInbox = (method: string, path: string, body?: object, secret = early.secret) => gameCall(`/messages${path}`, body, secret, {}, method);
    // Push: a player of the server and one of the game, who both said yes, and one who did not.
    const bells = await pushApp("refused-bells");
    expect((await sendEvent(bells, { player: "u_quiet", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
    const pushCall = (id: string, method: string, path: string, body?: object, secret = bells.guest) =>
      id ? send(bells, method, `/v1/players/${id}/push${path}`, body) : ask(`/v1/public/${bells.key}/push${path}`, { method, headers: { Authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) });
    for (const id of ["u_1001", ""]) expect((await pushCall(id, "PUT", "", { push: true })).status).toBe(200);
    const withoutPush = async (go: () => ReturnType<typeof ask>) => {
      expect((await send(bells, "POST", "/v1/setup", { messages: { push: null } })).status).toBe(200);
      const said = await go();
      expect((await send(bells, "POST", "/v1/setup", { messages: { push: { web: true } } })).status).toBe(200);
      return said;
    };
    const pushTries: Record<string, Tries> = {};
    for (const [id, game] of [["u_1001", ""], ["", "guest-"]] as const) {
      const device = (more: object = {}, secret?: string) => pushCall(id, "PUT", "/devices", { yes: true, channel: "fcm", app: "my-game", address: `made-up-token-${String(++keys).padStart(8, "0")}`, zone: "UTC", ...more }, secret);
      const choose = (body: object = { push: true }, secret?: string) => pushCall(id, "PUT", "", body, secret);
      const keeps = (go: () => ReturnType<typeof ask>) => kept(bells, () => id || bells.player, go)();
      const own = (go: () => ReturnType<typeof ask>, wrong: () => ReturnType<typeof ask>): Tries => ({
        part_off: () => withoutPush(go),
        player_restricted: () => keeps(go),
        over_budget: () => usedUp("rows_written", go, bells),
        ...(id
          ? { share_used: () => usedUp("messages", go, bells) }
          : { bad_player_secret: wrong, games_share_used: () => usedUp("open_social", go, bells), slow_down: () => busy("LIMIT_PLAYER", go) }),
      });
      const nobody = (method: string, path: string, body?: object): Tries => (id ? { no_player: () => pushCall("nobody", method, path, body) } : {});
      pushTries[`${game}add-device`] = {
        ...own(device, () => device({}, WRONG)),
        ...nobody("PUT", "/devices", { yes: true, channel: "fcm", app: "my-game", address: "made-up-token-of-nobody", zone: "UTC" }),
        bad_request: () => device({ channel: "pager" }),
        push_needs_yes: () => device({ yes: false }),
        bad_push_address: () => device({ address: "short" }),
        unknown_push_app: () => device({ app: "another-game" }),
      };
      pushTries[`${game}choose-push`] = {
        ...own(choose, () => choose({ push: true }, WRONG)),
        ...nobody("PUT", "", { push: true }),
        bad_request: () => choose({}),
        unknown_name: () => choose({ off: ["nope"] }),
        news_needs_push: async () => {
          if (id) return pushCall("u_quiet", "PUT", "", { news: true });
          const { secret } = (await ask(`/v1/public/${bells.key}/players`, { method: "POST", body: "{}" })).body;
          return choose({ news: true }, secret);
        },
      };
      const gone = () => pushCall(id, "DELETE", `/devices/${"A".repeat(32)}`);
      pushTries[`${game}remove-device`] = {
        ...nobody("DELETE", `/devices/${"A".repeat(32)}`),
        bad_request: () => pushCall(id, "DELETE", "/devices/x"),
        ...(!id && { bad_player_secret: () => pushCall(id, "DELETE", `/devices/${"A".repeat(32)}`, undefined, WRONG), over_budget: () => noCalls(gone, bells), slow_down: () => busy("LIMIT_PLAYER", gone) }),
      };
      const reads = (secret?: string) => pushCall(id, "GET", "", undefined, secret);
      pushTries[`${game}get-push`] = id ? { ...nobody("GET", ""), bad_request: () => pushCall("a%20b", "GET", "") } : { bad_player_secret: () => reads(WRONG), slow_down: () => busy("LIMIT_PLAYER", reads) };
    }
    const opened = (body: object = { kind: "direct" }, secret?: string) => pushCall("", "POST", "/opened", body, secret);
    pushTries["push-opened"] = {
      bad_request: () => opened({ kind: "direct", news: 1 }),
      bad_player_secret: () => opened(undefined, WRONG),
      part_off: () => withoutPush(opened),
      games_share_used: async () => (expect((await pushCall("", "PUT", "", { push: true })).status).toBe(200), usedUp("open_social", opened, bells)),
      over_budget: () => usedUp("rows_written", opened, bells),
      slow_down: () => busy("LIMIT_PLAYER", opened),
    };
    const testPush = (body: object = { player: "u_1001" }) => send(bells, "POST", "/v1/push/test", body);
    pushTries["test-push"] = {
      bad_request: () => testPush({}),
      no_player: () => testPush({ player: "nobody" }),
      player_restricted: () => kept(bells, () => "u_1001", testPush)(),
      part_off: () => withoutPush(testPush),
      over_budget: () => usedUp("rows_written", testPush, bells),
      slow_down: async () => {
        expect((await pushCall("u_1001", "PUT", "", { push: true })).status).toBe(200);
        for (let i = 0; i < 20; i++) expect((await testPush()).body.results).toBeDefined();
        return testPush();
      },
    };
    pushTries["push-stats"] = { bad_request: () => send(bells, "GET", "/v1/push/stats?days=91") };
    pushTries["push-key"] = {
      bad_request: () => ask(`/v1/public/${bells.key}/push-key?player=u_1`),
      part_off: () => ask(`/v1/public/${games.key}/push-key`),
      slow_down: () => busy("LIMIT_PUBLIC", () => ask(`/v1/public/${bells.key}/push-key`)),
    };
    // An app with an A/B test that runs, and one that has ended.
    const tested = await newApp("tested");
    const cup = (more: object) => ({ key: "cup", title: "Cup", kind: "knockout", starts: "2099-01-01T10:00:00Z", sign_up_minutes: 60, ...more });
    const abTest = (key: string, values: object) => ({ key, title: key, variants: [values], goal: { action: "win" } });
    const NO_CRASH = "0123456789abcdef";
    const REPORT = { kind: "crash", name: "Oops", version: "1.4.0", platform: "ios" };
    expect((await send(tested, "POST", "/v1/setup", { config: [{ key: "speed", value: 1 }], experiments: [abTest("over", { speed: 2 })] })).status).toBe(200);
    await runInDurableObject(appObject(env, tested.app), ({ store }) => (store.all("UPDATE experiment SET starts = '2026-12-20'"), store.forget()));
    await appObject(env, tested.app).saveSetup(setupSchema.parse({ experiments: [{ ...abTest("over", { speed: 2 }), off: true }] }) as never, room(1e9));
    expect((await send(tested, "POST", "/v1/setup", { experiments: [abTest("runs", { speed: 2 })] })).status).toBe(200);
    await inStore(tested, "UPDATE experiment SET starts = '2026-12-20' WHERE key = 'runs'");
    await runInDurableObject(appObject(env, tested.app), ({ store }) => store.forget());
    // Tournaments: one app where they are open, one where a match is on, and one whose matches are played in rooms.
    const { fee: _, ...freeCup } = EXAMPLE_CUP;
    const entry = await cupApp("cups-open", {
      tournaments: [EXAMPLE_CUP, { ...freeCup, key: "free" }, { ...freeCup, key: "small", most: 2 }, { ...freeCup, key: "served", from: "server" }, { ...freeCup, key: "rich", when: ["balance.gold", ">=", 1000] }, { ...freeCup, key: "gone" }, { ...freeCup, key: "silver", fee: { currency: "silver", amount: 1 } }],
      more: { currencies: [{ key: "gold", title: "Gold" }, { key: "silver", title: "Silver" }] },
    });
    const playing = await cupApp("cups-running", { joined: ["u_1001", "u_1002"], tournaments: [EXAMPLE_CUP, { ...freeCup, key: "gone" }] });
    await playing.start();
    const duel = { key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "free", referee: "server" };
    const roomed = await cupApp("cups-rooms", { joined: ["u_1001", "u_1002"], tournaments: [{ ...EXAMPLE_CUP, room: "duel" }, { ...freeCup, key: "gone", room: "duel" }], more: { rooms: [duel] } });
    await roomed.start();
    const toMatch = (match: string, by = "u_1001") => ask(`/v1/public/${roomed.key}/rooms/join`, { method: "POST", headers: { Authorization: `Bearer ${roomed.secrets[by]}` }, body: JSON.stringify({ match }) });
    const cancelled = async (app: typeof entry, key: string) => {
      const id = await app.idOf(key);
      expect((await send(app, "DELETE", `/v1/tournaments/${id}`)).body).toEqual({ state: "cancelled", given_back: 0 });
      return id;
    };
    const NO_CUP = "AAAAAAAAAAAA";
    /** The same call at another time of the app. */
    const atTime = async (app: typeof entry, time: number, go: () => ReturnType<typeof ask>) => {
      const was = await app.run((store) => { const { offset } = store; store.offset = time - Date.now(); return offset; });
      const said = await go();
      await app.run((store) => void (store.offset = was));
      return said;
    };
    const entryTries = (go: (id: string, by?: string) => ReturnType<typeof ask>, share: "cups" | "open_cups", leave: (id: string) => ReturnType<typeof ask>): Tries => ({
      bad_request: () => go("short"),
      unknown_tournament: () => go(NO_CUP),
      entry_closed: () => atTime(entry, Date.parse(EXAMPLE_CUP.starts), () => go(entry.id)),
      tournament_full: async () => {
        const id = await entry.idOf("small");
        for (const player of ["u_1001", "u_1002"]) expect((await send(entry, "PUT", `/v1/tournaments/${id}/players/${player}`, {})).status).toBe(200);
        return go(id, "u_1003");
      },
      cannot_join: async () => go(await entry.idOf("rich")),
      left_too_often: async () => {
        for (let i = 0; i < 3; i++) for (const step of [() => go(entry.id), () => leave(entry.id)]) expect((await step()).status).toBe(200);
        const said = await go(entry.id);
        await entry.run((store) => void store.all("DELETE FROM cup_player WHERE cup = ?", entry.id));
        return said;
      },
      tournament_over: async () => go(await cancelled(entry, "gone")),
      unknown_currency: async () => {
        const off = async (is: boolean) => entry.run((store) => (store.all(`UPDATE rule SET ${is ? "key = 'was'" : "key = 'silver'"} WHERE key = '${is ? "silver" : "was"}'`), store.forget()));
        await off(true);
        const said = await go(await entry.idOf("silver"));
        await off(false);
        return said;
      },
      not_enough: () => go(entry.id, "u_1003"),
      player_restricted: async () => {
        await appObject(env, entry.app).restrict("u_1003", true, room(1e9));
        const said = await go(await entry.idOf("free"), "u_1003");
        await appObject(env, entry.app).restrict("u_1003", false, room(1e9));
        return said;
      },
      share_used: () => usedUp(share, () => go(entry.id), entry),
      over_budget: () => usedUp("rows_written", () => go(entry.id), entry),
    });
    const ofPlayer = (go: (by: string) => ReturnType<typeof ask>): Tries => ({ bad_player_secret: () => go(WRONG), slow_down: () => busy("LIMIT_PLAYER", () => go("u_1001")) });
    const signs = (id: string, player = "u_1001") => send(entry, "PUT", `/v1/tournaments/${id}/players/${player}`, {});
    const removes = (id: string, player = "u_1001") => send(entry, "DELETE", `/v1/tournaments/${id}/players/${player}`);
    const enters = (id: string, by?: string) => entry.game("PUT", `/${id}/me`, {}, by);
    const leaves = (id: string, by?: string) => entry.game("DELETE", `/${id}/me`, undefined, by);
    const ready = (id: string, match = "1-1", by?: string) => playing.game("PUT", `/${id}/ready`, { match }, by);
    const says = (body: object, match = "1-1", id = playing.id, app = playing) => send(app, "POST", `/v1/tournaments/${id}/matches/${match}`, body);
    const publicCup = (path: string, token?: string) => ask(`/v1/public/${entry.key}/tournaments${path}`, { headers: token === undefined ? {} : { Authorization: `Bearer ${token}` } });
    const tries: Record<string, Tries> = {
      "public-tournaments": { bad_request: () => publicCup("?x=1"), bad_player_token: () => publicCup("", "sr_pt_nothing"), slow_down: () => busy("LIMIT_VISITOR", () => publicCup("")) },
      "public-tournament": { bad_request: () => publicCup("/short"), bad_player_token: () => publicCup(`/${entry.id}`, "sr_pt_nothing"), unknown_tournament: () => publicCup(`/${NO_CUP}`), slow_down: () => busy("LIMIT_VISITOR", () => publicCup(`/${entry.id}`)) },
      "guest-join-tournament": {
        ...entryTries(enters, "open_cups", leaves),
        ...ofPlayer((by) => enters(entry.id, by)),
        server_only: async () => enters(await entry.idOf("served")),
        sign_in_first: async () => enters(await entry.idOf("free"), sealGuest(entry.app.id, "u_1001")),
      },
      "guest-ready": {
        ...ofPlayer((by) => ready(playing.id, "1-1", by)),
        bad_request: () => ready(playing.id, "1"),
        unknown_tournament: () => ready(NO_CUP),
        unknown_match: () => ready(playing.id, "2-1"),
        not_your_match: () => ready(playing.id, "1-1", "u_1003"),
        over_budget: () => usedUp("rows_written", () => ready(playing.id), playing),
        tournament_over: async () => ready(await cancelled(playing, "gone")),
        match_over: async () => {
          expect((await says({ game: 1, winner: "u_1001" })).status).toBe(200);
          const said = await ready(playing.id);
          await playing.run((store) => void (store.all("UPDATE cup_match SET won = NULL, games = '', how = NULL"), store.all("UPDATE cup SET rest = NULL")));
          return said;
        },
      },
      "guest-leave-tournament": {
        ...ofPlayer((by) => leaves(entry.id, by)),
        bad_request: () => leaves("short"),
        unknown_tournament: () => leaves(NO_CUP),
        not_in_tournament: () => leaves(entry.id),
        tournament_over: async () => {
          const id = await entry.idOf("free");
          expect((await signs(id)).status).toBe(200);
          await entry.run((store) => void store.all("UPDATE cup SET state = 'done' WHERE id = ?", id));
          const said = await leaves(id);
          await entry.run((store) => void store.all("UPDATE cup SET state = 'open' WHERE id = ?", id));
          return said;
        },
        over_budget: () => noCalls(() => leaves(entry.id), entry),
      },
      "list-tournaments": { bad_request: () => send(entry, "GET", "/v1/tournaments?x=1") },
      "get-tournament": { bad_request: () => send(entry, "GET", `/v1/tournaments/${entry.id}?from=0`), unknown_tournament: () => send(entry, "GET", `/v1/tournaments/${NO_CUP}`) },
      "add-tournament-player": { ...entryTries(signs, "cups", removes), no_player: () => signs(entry.id, "nobody") },
      "remove-tournament-player": {
        bad_request: () => removes("short"),
        no_player: () => removes(entry.id, "nobody"),
        unknown_tournament: () => removes(NO_CUP),
        not_in_tournament: () => removes(entry.id),
        tournament_over: async () => {
          const id = await entry.idOf("free");
          await entry.run((store) => void store.all("UPDATE cup SET state = 'done' WHERE id = ?", id));
          return removes(id);
        },
      },
      "tournament-result": {
        bad_request: () => says({ game: 1 }),
        unknown_tournament: () => says({ game: 1, winner: "u_1001" }, "1-1", NO_CUP),
        unknown_match: () => says({ game: 1, winner: "u_1001" }, "2-1"),
        no_player: () => says({ game: 1, winner: "nobody" }),
        not_your_match: () => says({ game: 1, winner: "u_1003" }),
        wrong_game: () => says({ game: 2, winner: "u_1001" }),
        no_draw: () => says({ game: 1, winner: null }),
        over_budget: () => usedUp("rows_written", () => says({ game: 1, winner: "u_1001" }), playing),
        result_by_room: () => says({ game: 1, winner: "u_1001" }, "1-1", roomed.id, roomed),
        match_over: async () => {
          expect((await says({ game: 1, winner: "u_1001" })).status).toBe(200);
          return says({ forfeit: "u_1001" });
        },
        too_late_to_fix: () => atTime(playing, Date.parse(EXAMPLE_CUP.starts) + 60 * 60_000, () => says({ fix: "u_1002" })),
        tournament_over: async () => says({ fix: "u_1002" }, "1-1", await playing.idOf("gone")),
      },
      "cancel-tournament": {
        bad_request: () => send(entry, "DELETE", "/v1/tournaments/short"),
        unknown_tournament: () => send(entry, "DELETE", `/v1/tournaments/${NO_CUP}`),
        tournament_over: async () => send(entry, "DELETE", `/v1/tournaments/${await entry.idOf("free")}`),
      },
      ...ofShop(false),
      ...Object.fromEntries(Object.entries(ofShop(true)).map(([id, said]) => [`guest-${id}`, said])),
      "change-item": {
        ...itemTries((body, id) => stallCall("POST", "/items", body, id), "POST", "/items", { item: "potion", amount: 1 }, false),
        unknown_item: () => stallCall("POST", "/items", { item: "nope", amount: 1 }),
        not_enough_items: () => stallCall("POST", "/items", { item: "potion", amount: -90 }),
      },
      "player-items": { bad_request: () => send(stall, "GET", "/v1/players/a%20b/items"), no_player: () => send(stall, "GET", "/v1/players/nobody/items") },
      "item-log": { bad_request: () => send(stall, "GET", "/v1/players/u_1001/items/log?limit=0"), no_player: () => send(stall, "GET", "/v1/players/nobody/items/log") },
      "public-items": { bad_request: () => shopCall("GET", "/items?player=u_1", undefined, ""), slow_down: () => busy("LIMIT_VISITOR", () => shopCall("GET", "/items", undefined, "")) },
      "my-items": {
        bad_request: () => shopCall("GET", "/items/mine?player=u_1"),
        bad_player_token: () => shopCall("GET", "/items/mine", undefined, ""),
        bad_player_secret: () => shopCall("GET", "/items/mine", undefined, WRONG),
        slow_down: () => busy("LIMIT_OPEN", () => shopCall("GET", "/items/mine")),
      },
      "save-gift-codes": {
        bad_request: () => batch("new", { ends: LONG_AGO }),
        over_budget: () => batch("new", {}, broke),
        unknown_currency: () => batch("new", { gives: [{ currency: "nope", amount: 1 }] }),
        unknown_item: () => batch("new", { gives: [{ item: "gone", amount: 1 }] }),
        unknown_goal: () => batch("new", { gives: [{ goal: "nope" }] }),
        gift_code_started: async () => {
          expect((await stallCall("POST", "/redeem", { code: "SERVERCODE" })).status).toBe(200);
          return batch("servercode", { code: "servercode", most: 10, gives: [{ currency: "coins", amount: 2 }] });
        },
        gift_codes_full: () => fullShelf(async () => (await send(shelf, "POST", "/v1/setup", { currencies: [{ key: "coins", title: "Coins" }] }), batch("new", {}, shelf))),
        share_used: () => usedUp("items", () => batch("new"), stall),
      },
      "make-gift-codes": {
        bad_request: () => make("once", 1001),
        over_budget: () => make("once", 1, "x", broke),
        unknown_gift_codes: () => make("nope"),
        codes_shown: async () => {
          expect((await make("once", 1, "twice")).status).toBe(200);
          return make("once", 1, "twice");
        },
        gift_codes_full: () => fullShelf(() => make("b1", 1, "more", shelf)),
        share_used: () => usedUp("items", () => make("once"), stall),
      },
      "delete-gift-codes": { bad_request: () => send(stall, "DELETE", "/v1/gift-codes/a%20b") },
      "send-messages": {
        ...writtenTries((more = {}) => post(letters, "/v1/messages", { players: ["u_in"], message: note(), ...more })),
        unknown_name: () => post(letters, "/v1/messages", { players: ["u_in"], template: "nope" }),
      },
      "list-messages": { bad_request: () => send(letters, "GET", "/v1/players/a%20b/messages"), no_player: () => send(letters, "GET", "/v1/players/nobody/messages") },
      "read-messages": {
        bad_request: () => send(letters, "POST", "/v1/players/u_in/messages/read", { to: "now" }),
        no_player: () => send(letters, "POST", "/v1/players/nobody/messages/read", {}),
        part_off: () => withoutMessages(letters, () => send(letters, "POST", "/v1/players/u_in/messages/read", {})),
        share_used: async () => (await newNote(letters, "u_in"), usedUp("messages", () => send(letters, "POST", "/v1/players/u_in/messages/read", {}), letters)),
        over_budget: () => usedUp("rows_written", () => send(letters, "POST", "/v1/players/u_in/messages/read", {}), letters),
      },
      "take-message-gift": giftTries("messages", letters, { player: "u_in" }),
      "delete-message": { bad_request: () => send(letters, "DELETE", "/v1/players/u_in/messages/x"), no_player: () => send(letters, "DELETE", "/v1/players/nobody/messages/1") },
      "publish-news": {
        ...writtenTries(publish),
        unknown_name: () => publish({ message: note({ gift: null }), segment: "nope" }),
        too_many_news: async () => {
          for (let i = 0; i < 50; i++) await publish();
          const said = await publish();
          await inStore(letters, "DELETE FROM news");
          return said;
        },
        too_many_news_pushes: () => withPushOn(async () => (await publish({ push: {} }), publish({ push: {} }))),
      },
      "change-news": {
        ...writtenTries(async (more = {}) => send(letters, "PUT", `/v1/news/${await appObject(env, letters.app).listNews().then(({ news }) => news[0]?.id ?? newNews(letters))}`, { message: note(), ends: ENDS, ...more })),
        unknown_name: async () => send(letters, "PUT", `/v1/news/${await newNews(letters)}`, { message: note({ gift: null }), segment: "nope", ends: ENDS }),
        unknown_news: () => send(letters, "PUT", "/v1/news/999999", { message: note(), ends: ENDS }),
        too_many_news_pushes: () => withPushOn(async () => (await publish({ push: {} }), send(letters, "PUT", `/v1/news/${await newNews(letters)}`, { message: note(), ends: ENDS, push: {} }))),
        news_going_out: () =>
          withPushOn(async () => {
            const { id } = (await publish({ push: {} })).body;
            await inStore(letters, `UPDATE news SET waves_json = '[["UTC",0,0]]', due = 0 WHERE id = ${id}`);
            return send(letters, "PUT", `/v1/news/${id}`, { message: note(), ends: ENDS });
          }),
      },
      "end-news": { bad_request: () => send(letters, "DELETE", "/v1/news/x") },
      "public-news": { bad_request: () => ask(`/v1/public/${made.key}/news?lang=de`), slow_down: () => busy("LIMIT_PUBLIC", () => ask(`/v1/public/${made.key}/news`)) },
      "take-news-gift": giftTries("news", letters, { player: "u_in" }),
      "answer-feedback": {
        bad_request: () => reply("x"),
        no_feedback: () => reply("a".repeat(16)),
        already_answered: async () => {
          const { id } = await asked();
          expect((await reply(id)).status).toBe(200);
          return reply(id);
        },
        player_restricted: async () => {
          const { id, from } = await asked();
          return kept(letters, () => from, () => reply(id))();
        },
        part_off: async () => {
          const { id } = await asked();
          return withoutMessages(letters, () => reply(id));
        },
        inbox_full: async () => {
          const { id, from } = await asked();
          await inStore(letters, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100) INSERT INTO inbox (player, id, kind, gift_json, ends) SELECT (SELECT number FROM player WHERE external_id = '${from}'), i, 'direct', '[]', 9e15 FROM n`);
          return reply(id);
        },
        share_used: async () => {
          const { id } = await asked();
          return usedUp("messages", () => reply(id), letters);
        },
        over_budget: async () => {
          const { id } = await asked();
          return usedUp("rows_written", () => reply(id), letters);
        },
      },
      "guest-list-messages": {
        bad_request: () => inInbox("GET", "?lang=de"),
        bad_player_secret: () => inInbox("GET", "", undefined, WRONG),
        slow_down: () => busy("LIMIT_OPEN", () => inInbox("GET", "")),
      },
      "guest-read-messages": {
        bad_request: () => inInbox("POST", "/read", { to: "now" }),
        bad_player_secret: () => inInbox("POST", "/read", {}, WRONG),
        part_off: () => withoutMessages(games, () => inInbox("POST", "/read", {})),
        games_share_used: async () => (await newNote(games, early.player), usedUp("open_social", () => inInbox("POST", "/read", {}))),
        over_budget: () => usedUp("rows_written", () => inInbox("POST", "/read", {})),
        slow_down: () => busy("LIMIT_PLAYER", () => inInbox("POST", "/read", {})),
      },
      "guest-take-message-gift": giftTries("messages", games, early),
      "guest-take-news-gift": {
        ...giftTries("news", games, early),
        sign_in_first: async () => gameCall(`/news/${(await publish({}, games)).body.id}/take`, undefined, early.secret),
        gift_too_new: async () => gameCall(`/news/${await newNews(games)}/take`, undefined, player.secret),
      },
      "guest-delete-message": {
        bad_request: () => inInbox("DELETE", "/x"),
        bad_player_secret: () => inInbox("DELETE", "/1", undefined, WRONG),
        over_budget: () => noCalls(() => inInbox("DELETE", "/1")),
        slow_down: () => busy("LIMIT_PLAYER", () => inInbox("DELETE", "/1")),
      },
      ...socialTries,
      ...pushTries,
      "save-setup": {
        bad_request: () => setUp({ nothing: true }),
        too_many_boards: () => setUp({ boards: Array.from({ length: LIMITS.boards }, (_, i) => ({ key: `more-${i}`, title: "More", mode: "best" })) }),
        board_in_use: () => setUp({ boards: [{ key: "all", title: "all", mode: "first" }] }),
        // Two are saved already, so five more are one set too many, although one request holds them.
        too_many_rules: () => setUp({ currencies: Array.from({ length: 5 }, (_, i) => ({ key: `more-${i}`, title: "More" })) }),
        setup_in_use: () => setUp({ currencies: [{ key: "held", title: "Held", levels: { first: 10 } }] }),
        unknown_picture: () => setUp({ streaks: [{ key: "drawn", title: "Drawn", on: "go", banner: "picture:AAAAAAAAAAAAAAAA" }] }),
        unknown_currency: () => setUp({ goals: [goal("a", { gives: [{ currency: "nope", amount: 1 }] })] }),
        unknown_item: () => setUp({ goals: [goal("a", { gives: [{ item: "nope", amount: 1 }] })] }),
        unknown_goal: () => setUp({ goals: [goal("a", { after: ["nope"] })] }),
        after_resets: () => setUp({ goals: [goal("a", { resets: "day" }), goal("b", { after: ["a"] })] }),
        unknown_streak: () => setUp({ goals: [goal("a", { freeze: "nope" })] }),
        unchecked_pays: () => setUp({ currencies: [{ key: "coins", title: "Coins" }], goals: [goal("a", { unchecked: true, gives: [{ currency: "coins", amount: 1 }] })] }),
        goals_in_a_circle: () => setUp({ goals: [goal("a", { after: ["b"] }), goal("b", { after: ["a"] })] }),
        not_for_segments: () => setUp({ segments: [{ key: "a", title: "a", when: ["amount", ">", 0] }] }),
        unknown_name: () => setUp({ rules: [{ key: "a", title: "a", on: "go", when: ["counter.nope", ">", 0], do: [{ tell: "a" }] }] }),
        over_budget: () => send(broke, "POST", "/v1/setup", { check: true, replay: true }),
        half_used: async () => {
          const half = await newApp("half");
          await limitRows(half.app.id, 12); // An event of one action writes more than half of it.
          expect((await sendEvent(half, { player: "u_1", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
          return send(half, "POST", "/v1/setup", { check: true, replay: true });
        },
        unknown_app: () => setUp({ studio_from: ["AAAAAAAAAAAAAAAA"] }),
        teams_off: () => setUp({ goals: [goal("a", { for: "team" })] }),
        not_for_children: async () => {
          const young = await newApp("young");
          expect((await aboutIt(young, { for_children: true })).status).toBe(200);
          return send(young, "POST", "/v1/setup", { feedback: true });
        },
        privacy_link_missing: () => setUp({ unique_visitors: true }),
        ...Object.fromEntries(
          ([["no_mail", { email: true }], ["sign_in_page_incomplete", { page: { ways: ["google"] } }], ["sign_in_page_id", { contact: "help@game.example", page: { ways: ["google"], google: "1234567890-unknown12345.apps.googleusercontent.com" } }]] as const).map(([reason, sign_in]) => [reason, () => setUp({ privacy_url: "https://game.example/privacy", sign_in })]),
        ),
        friends_off: () => setUp({ friends: null, online: true }),
        friends_ending: async () => {
          await inStore(made, "UPDATE meta SET friends_left = 2");
          const said = await setUp({ friends: "codes" });
          await inStore(made, "UPDATE meta SET friends_left = 0");
          return said;
        },
        groups_ending: async () => {
          for (const off of [false, true]) expect((await setUp({ groups: [{ key: "city", title: "City", off }] })).status).toBe(200);
          return setUp({ groups: [{ key: "city", title: "City" }] });
        },
        config_too_large: () => setUp({ config: ["a", "b", "c", "d", "e"].map((key) => ({ key, value: "x".repeat(4000) })) }),
        bad_experiment: () => setUp({ experiments: [abTest("one", { nope: 2 })] }),
        too_many_experiments: () => setUp({ config: ["a", "b", "c", "d"].map((key) => ({ key, value: 1 })), experiments: ["a", "b", "c", "d"].map((key) => abTest(key, { [key]: 2 })) }),
        experiment_running: () => send(tested, "POST", "/v1/setup", { experiments: [{ ...abTest("runs", { speed: 3 }), starts: "2026-12-20" }] }),
        experiment_ended: () => send(tested, "POST", "/v1/setup", { experiments: [abTest("over", { speed: 3 })] }),
        value_in_experiment: () => send(tested, "POST", "/v1/setup", { config: [{ key: "speed", value: 5 }] }),
        wrong_board: () => setUp({ tournaments: [cup({ kind: "score", board: "nope", lasts_minutes: 60 })] }),
        part_off: () => setUp({ tournaments: [cup({ room: "duel" })] }),
        unknown_room_kind: () => setUp({ rooms: [{ key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "free" }], tournaments: [cup({ room: "nope" })] }),
        fee_bought: async () => {
          const sells = await newApp("sells");
          expect((await send(sells, "POST", "/v1/setup", { currencies: [{ key: "gems", title: "Gems" }], products: [{ key: "pack", title: "Pack", kind: "once", apple: "pack", gives: [{ currency: "gems", amount: 1 }] }] })).status).toBe(200);
          return send(sells, "POST", "/v1/setup", { tournaments: [cup({ fee: { currency: "gems", amount: 1 } })] });
        },
      },
      "send-crash": {
        bad_request: () => gameCall("/crashes", { ...REPORT, player: "u_1" }),
        part_off: () => gameCall("/crashes", REPORT),
        over_budget: () => usedUp("rows_written", () => gameCall("/crashes", REPORT)),
      },
      "list-crashes": { bad_request: () => send(tested, "GET", "/v1/crashes?state=gone") },
      "get-crash": { bad_request: () => send(tested, "GET", "/v1/crashes/nope"), no_crash: () => send(tested, "GET", `/v1/crashes/${NO_CRASH}`) },
      "mark-crash": {
        bad_request: () => send(tested, "PUT", `/v1/crashes/${NO_CRASH}`, { state: "fixed" }),
        no_crash: () => send(tested, "PUT", `/v1/crashes/${NO_CRASH}`, { state: "ignored" }),
        over_budget: () => usedUp("rows_written", () => send(tested, "PUT", `/v1/crashes/${NO_CRASH}`, { state: "ignored" }), tested),
      },
      "list-experiments": {},
      "get-setup": {},
      "public-config": { bad_request: () => ask(`/v1/public/${made.key}/config?player=u_1`), slow_down: () => busy("LIMIT_VISITOR", () => ask(`/v1/public/${made.key}/config`)) },
      "send-open": { bad_request: () => send(made, "POST", "/v1/opens", { player: "u_1" }) },
      "public-platforms": { platforms_off: () => ask(`/v1/public/${made.key}/platforms`), slow_down: () => busy("LIMIT_VISITOR", () => ask(`/v1/public/${made.key}/platforms`)) },
      "public-open": { bad_request: () => ask(`/v1/public/${made.key}/opens?platform=fridge`, { method: "POST" }) },
      "get-stats": { bad_request: () => send(made, "GET", "/v1/stats?days=401") },
      catalog: { bad_request: () => send(made, "GET", "/v1/catalog?apps=some") },
      "public-catalog": {
        bad_request: () => ask(`/v1/public/${made.key}/catalog?apps=all`),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await ask(`/v1/public/${made.key}/catalog`);
          limit.mockRestore();
          return said;
        },
      },
      "add-points": {
        bad_request: () => points(made, "held", 0),
        over_budget: () => points(broke, "held", 1),
        no_player: () => points(made, "held", 1, "nobody"),
        unknown_currency: () => points(made, "nope", 1),
        not_enough: () => points(made, "held", -5),
      },
      "give-goal": {
        bad_request: () => gift(made, "mine", { level: 0 }),
        over_budget: () => gift(broke, "mine"),
        no_player: async () => {
          expect((await setUp({ goals: [goal("mine"), goal("ours", { for: "everyone" })] })).status).toBe(200);
          return gift(made, "mine", {}, "nobody");
        },
        unknown_goal: () => gift(made, "nope"),
        goal_for_everyone: () => gift(made, "ours"),
        unknown_level: () => gift(made, "mine", { level: 2 }),
      },
      "remove-goal": {
        bad_request: () => send(made, "DELETE", "/v1/players/u_1/goals/a%20b"),
        no_player: async () => {
          expect((await setUp({ goals: [goal("mine"), goal("ours", { for: "everyone" })] })).status).toBe(200);
          return send(made, "DELETE", "/v1/players/nobody/goals/mine");
        },
        unknown_goal: () => send(made, "DELETE", "/v1/players/u_1/goals/nope"),
        goal_for_everyone: () => send(made, "DELETE", "/v1/players/u_1/goals/ours"),
      },
      "change-counter": {
        bad_request: () => counter(made, { counter: "taps" }),
        over_budget: () => counter(broke, { counter: "taps", add: 1 }),
        no_player: () => counter(made, { counter: "taps", add: 1 }, "nobody"),
        unknown_counter: () => counter(made, { counter: "nope", add: 1 }),
      },
      "set-total": {
        bad_request: () => send(made, "POST", "/v1/counters", { counter: "taps", add: 1 }),
        over_budget: () => send(broke, "POST", "/v1/counters", { counter: "taps", set: 1 }),
        unknown_counter: () => send(made, "POST", "/v1/counters", { counter: "nope", set: 1 }),
        counter_of_a_player: async () => {
          expect((await send(made, "POST", "/v1/setup", { counters: [{ key: "own", title: "Own" }] })).status).toBe(200);
          return send(made, "POST", "/v1/counters", { counter: "own", set: 1 });
        },
      },
      "public-totals": {
        bad_request: () => ask(`/v1/public/${made.key}/counters?counter=taps`),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await ask(`/v1/public/${made.key}/counters`);
          limit.mockRestore();
          return said;
        },
      },
      "get-progress": { bad_request: () => send(made, "GET", "/v1/players/u_1/progress?utc_offset=900"), no_player: () => send(made, "GET", "/v1/players/nobody/progress") },
      "public-progress": {
        bad_request: async () => progress("?utc_offset=900", await pass()),
        bad_player_token: () => progress("", { Authorization: "Bearer sr_pt_nothing" }),
        slow_down: async () => {
          const headers = await pass();
          const limit = vi.spyOn(env.LIMIT_PLAYERS, "limit").mockResolvedValue({ success: false });
          const said = await progress("", headers);
          limit.mockRestore();
          return said;
        },
      },
      "get-league": {
        bad_request: () => send(made, "GET", "/v1/players/u_1/leagues/a%20b"),
        unknown_league: () => send(made, "GET", "/v1/players/u_1/leagues/nope"),
        no_player: async () => {
          expect((await setUp({ leagues: [{ key: "weekly", title: "Weekly", on: "go", tiers: ["One", "Two"] }] })).status).toBe(200);
          return send(made, "GET", "/v1/players/nobody/leagues/weekly");
        },
      },
      "public-league": {
        bad_request: async () => ask(`/v1/public/${made.key}/leagues/a%20b`, { headers: await pass() }),
        bad_player_token: () => ask(`/v1/public/${made.key}/leagues/weekly`, { headers: { Authorization: "Bearer sr_pt_nothing" } }),
        unknown_league: async () => ask(`/v1/public/${made.key}/leagues/nope`, { headers: await pass() }),
        slow_down: async () => {
          const headers = await pass();
          const limit = vi.spyOn(env.LIMIT_PLAYERS, "limit").mockResolvedValue({ success: false });
          const said = await ask(`/v1/public/${made.key}/leagues/weekly`, { headers });
          limit.mockRestore();
          return said;
        },
      },
      "save-boards": {
        not_for_children: async () => {
          const app = await newApp("young-boards");
          expect((await aboutIt(app, { for_children: true })).status).toBe(200);
          return send(app, "POST", "/v1/boards", { boards: [{ key: "open", title: "Open", mode: "best", unchecked: true, run_code: true, least_seconds: 5, most: 100 }] });
        },
        over_budget: () => send(broke, "POST", "/v1/boards", { boards: [{ key: "new", title: "New", mode: "best" }] }),
        bad_request: () => send(made, "POST", "/v1/boards", {}),
        too_many_boards: () => send(made, "POST", "/v1/boards", { boards: Array.from({ length: LIMITS.boards }, (_, i) => ({ key: `more-${i}`, title: "More", mode: "best" })) }),
        board_in_use: () => send(made, "POST", "/v1/boards", { boards: [{ key: "all", title: "all", mode: "first" }] }),
        unknown_picture: () => send(made, "POST", "/v1/boards", { boards: [{ key: "drawn", title: "Drawn", mode: "best", icon: "picture:AAAAAAAAAAAAAAAA" }] }),
        unknown_currency: () => send(made, "POST", "/v1/boards", { boards: [{ key: "paid", title: "Paid", mode: "best", period: "day", prizes: [{ to: 1, currency: "nope", amount: 5 }] }] }),
      },
      "import-progress": {
        bad_request: () => send(made, "POST", "/v1/import/progress", {}),
        over_budget: () => had(broke, { points: [{ currency: "held", balance: 1 }] }),
        in_the_future: () => had(made, { points: [{ currency: "held", balance: 1 }] }, AHEAD),
        unknown_currency: () => had(made, { points: [{ currency: "nope", balance: 1 }] }),
        unknown_streak: () => had(made, { streaks: [{ streak: "nope", run: 1, last: "2026-12-01" }] }),
        unknown_goal: () => had(made, { goals: [{ goal: "nope", counts: [1] }] }),
        goal_for_everyone: async () => {
          expect((await setUp({ goals: [goal("ours", { for: "everyone" })] })).status).toBe(200);
          return had(made, { goals: [{ goal: "ours", counts: [1] }] });
        },
        unknown_counter: () => had(made, { counters: [{ counter: "nope", value: 1 }] }),
        counter_for_everyone: async () => {
          expect((await setUp({ counters: [{ key: "all-of-us", title: "Ours", for: "everyone" }] })).status).toBe(200);
          return had(made, { counters: [{ counter: "all-of-us", value: 1 }] });
        },
      },
      import: {
        bad_request: () => send(made, "POST", "/v1/import", {}),
        over_budget: () => load(broke, "plain"),
        unknown_board: () => load(made, "nope"),
        archived: () => load(made, "old"),
        version_missing: () => load(made, "latest"),
        tiebreak_missing: () => load(made, "tie"),
        bad_period: () => load(made, "plain", { period: "2026-12-22" }),
        not_open_yet: () => load(made, "cup", {}, "2026-12-01T17:59:59Z"),
        closed: () => load(made, "cup", {}, "2026-12-01T21:30:01Z"),
        in_the_future: () => load(made, "plain", {}, AHEAD),
        not_recent: () => load(made, "rolling", {}, LONG_AGO),
        creation_needed: () => load(made, "levels"),
      },
      "send-event": {
        bad_request: () => sendEvent(made, {}),
        over_budget: result(broke, "plain"),
        too_old: result(made, "plain", {}, "u_2", LONG_AGO),
        in_the_future: result(made, "plain", {}, "u_2", AHEAD),
        unknown_board: result(made, "nope"),
        version_missing: result(made, "latest"),
        tiebreak_missing: result(made, "tie"),
        bad_period: result(made, "plain", { period: "2026-12-22" }),
        deleted: result(made, "plain", {}, "gone"),
        not_signed_in: result(made, "plain", {}, "pl_nobody"),
        // 11 rules on one action and 10 on another: each may, but one event with both starts too many.
        too_many_rules: async () => {
          const rules = Array.from({ length: 21 }, (_, i) => ({ key: `many-${i}`, title: "Many", on: i < 11 ? "many_a" : "many_b", do: [{ tell: "a" }] }));
          expect((await setUp({ rules })).status).toBe(200);
          return sendEvent(made, { player: "u_1", occurred_at: EXAMPLE_NOW, actions: [{ name: "many_a" }, { name: "many_b" }] });
        },
        not_recent: result(made, "rolling", {}, "u_2", new Date(Date.parse(EXAMPLE_NOW) - 2 * 86_400_000).toISOString()),
        not_open_yet: result(made, "later"),
        closed: result(made, "day", { period: "2026-12-20" }),
        archived: result(made, "old"),
        total_too_large: result(made, "total", { score: 1e15 }, "u_1"),
        out_of_range: result(made, "range", { score: 11 }),
        run_missing: result(made, "runs"),
        run_used: result(made, "runs", { run: "not-a-code" }),
        too_fast: async () => {
          const { body } = await send(made, "POST", "/v1/runs", { player: "u_2", board: "runs" });
          return sendEvent(made, of("runs", { run: body.run }));
        },
        ...levelScores((more) => sendEvent(crew.app, { player: "u_1002", occurred_at: EXAMPLE_NOW, scores: [{ score: 1, ...more }] })),
      },
      "merge-guest": {
        bad_request: () => merge(made, "u_1", "u_1"),
        over_budget: () => merge(broke, "u_1", "nobody"),
        not_a_guest: () => merge(made, "u_1", "u_2"),
        both_have_totals: async () => {
          await sendEvent(made, { ...of("total", {}, "g_1"), guest: true });
          return merge(made, "u_1", "g_1");
        },
        both_have_saves: async () => {
          await sendEvent(savers, { player: "g_2", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }], guest: true });
          for (const [id, data] of [["g_2", "a"], ["u_2", "b"]] as const) expect((await keepSave(savers, id, { data })).status).toBe(200);
          return merge(savers, "u_2", "g_2");
        },
        total_too_large: () => merge(made, "u_1", "g_1", true),
        // Ten that one has, and one that the other brings.
        too_many_passkeys: async () => {
          await holder("ten", LIMITS.passkeys);
          await holder("one", 1);
          return send(made, "POST", "/v1/players/ten/merge", { guest: "one", any: true }, { "Idempotency-Key": `merge-${++keys}` });
        },
        too_many_sign_ins: async () => {
          const [{ player }, other] = [await enter("full"), await enter("over")];
          for (let i = 1; i < MOST_SIGN_INS; i++) expect((await serverJoins(player, await proof(`full-${i}`))).status).toBe(200);
          return send(signing, "POST", `/v1/players/${player}/merge`, { guest: other.player, any: true }, { "Idempotency-Key": `merge-${++keys}` });
        },
        deleted: async () => {
          await sendEvent(made, { ...of("plain", {}, "g_2"), guest: true });
          return merge(made, "gone", "g_2");
        },
        not_signed_in: () => merge(made, "pl_nobody", "g_2"),
      },
      "make-move-code": {
        bad_request: () => send(made, "POST", "/v1/players/u_1/move-code", { kind: "other" }),
        over_budget: () => send(broke, "POST", "/v1/players/u_1/move-code", {}),
        no_player: () => send(made, "POST", "/v1/players/nobody/move-code", {}),
      },
      "use-move-code": {
        over_budget: async () => {
          await known();
          const said = await appObject(env, broke.app).moveCode("u_1", "move", room(1e9));
          return send(broke, "POST", "/v1/move-code", { code: "code" in said ? said.code : "" });
        },
        bad_request: () => send(made, "POST", "/v1/move-code", {}),
        wrong_move_code: () => send(made, "POST", "/v1/move-code", { code: "AAAAAAAA" }),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_MOVE, "limit").mockResolvedValue({ success: false });
          const said = await send(made, "POST", "/v1/move-code", { code: "AAAAAAAA" });
          limit.mockRestore();
          return said;
        },
      },
      "start-run": {
        bad_request: () => send(made, "POST", "/v1/runs", {}),
        over_budget: () => send(broke, "POST", "/v1/runs", { player: "u_1", board: "all" }),
        unknown_board: () => send(made, "POST", "/v1/runs", { player: "u_1", board: "nope" }),
        archived: () => send(made, "POST", "/v1/runs", { player: "u_1", board: "old" }),
        deleted: () => send(made, "POST", "/v1/runs", { player: "gone", board: "all" }),
        not_signed_in: () => send(made, "POST", "/v1/runs", { player: "pl_nobody", board: "all" }),
      },
      "passkey-options": {
        bad_request: () => send(made, "POST", "/v1/players/u_1/passkey-options", {}),
        over_budget: () => options("u_1", broke),
        no_player: () => options("nobody"),
        too_many_passkeys: async () => {
          await holder("u_full", MOST_PASSKEYS);
          return options("u_full");
        },
      },
      "save-passkey": {
        over_budget: () => savePasskey("u_1", unasked(), broke),
        bad_request: () => savePasskey("u_1", {}),
        no_player: () => savePasskey("nobody", unasked()),
        wrong_passkey: () => savePasskey("u_1", unasked()),
        too_many_passkeys: async () => {
          await holder("u_nine", MOST_PASSKEYS - 1);
          const [first, second] = [(await options("u_nine")).body.options, (await options("u_nine")).body.options];
          expect((await savePasskey("u_nine", authenticator().create(first))).status).toBe(200);
          return savePasskey("u_nine", authenticator().create(second));
        },
      },
      "passkey-sign-in-options": {
        bad_request: () => send(made, "POST", "/v1/passkey-options", {}),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await send(made, "POST", "/v1/passkey-options", {});
          limit.mockRestore();
          return said;
        },
      },
      "use-passkey": {
        over_budget: () => send(broke, "POST", "/v1/passkeys", { credential: authenticator().get({ challenge: "AAAA", rpId: "game.example" }) }),
        bad_request: () => send(made, "POST", "/v1/passkeys", {}),
        wrong_passkey: () => send(made, "POST", "/v1/passkeys", { credential: authenticator().get({ challenge: "AAAA", rpId: "game.example" }) }),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await send(made, "POST", "/v1/passkeys", {});
          limit.mockRestore();
          return said;
        },
      },
      "remove-passkey": { bad_request: () => send(made, "DELETE", "/v1/players/u_1/passkeys/a") },
      ...teamTries,
      studio: {
        over_budget: () => send(broke, "PUT", "/v1/players/u_1/studio", { on: true }),
        bad_request: () => send(made, "PUT", "/v1/players/u_1/studio", { on: "yes" }),
        no_player: () => send(made, "PUT", "/v1/players/nobody/studio", { on: true }),
      },
      "report-player-name": {
        bad_request: () => send(made, "POST", "/v1/players/u_1/names/report", {}),
        over_budget: () => send(broke, "POST", "/v1/players/u_1/names/report", { handle: "nobody", name: "Quillon" }),
        slow_down: () => busy("LIMIT_OPEN", () => send(made, "POST", "/v1/players/u_1/names/report", { handle: "nobody", name: "Quillon" })),
      },
      "restrict-player": {
        // To restrict always gets in. To lift it needs room.
        over_budget: async () => {
          await known();
          expect((await send(broke, "PUT", "/v1/players/u_1/restricted", { on: true })).status).toBe(200);
          return send(broke, "PUT", "/v1/players/u_1/restricted", { on: false });
        },
        bad_request: () => send(made, "PUT", "/v1/players/u_1/restricted", {}),
        no_player: () => send(made, "PUT", "/v1/players/nobody/restricted", { on: true }),
      },
      "end-player-secrets": {
        bad_request: () => send(made, "POST", "/v1/players/u_1/end-secrets", { player: "u_1" }),
        no_player: () => send(made, "POST", "/v1/players/nobody/end-secrets", {}),
      },
      "hide-player": {
        // Hiding always gets in. Showing the player again needs room.
        over_budget: async () => {
          await known();
          expect((await send(broke, "PUT", "/v1/players/u_1/hidden", { from: "public" })).status).toBe(200);
          return send(broke, "PUT", "/v1/players/u_1/hidden", { from: "nobody" });
        },
        bad_request: () => send(made, "PUT", "/v1/players/u_1/hidden", {}),
        no_player: () => send(made, "PUT", "/v1/players/nobody/hidden", { from: "public" }),
      },
      view: secret("view"),
      "list-periods": {
        bad_request: () => send(made, "GET", "/v1/boards/all/periods?limit=0"),
        unknown_board: () => send(made, "GET", "/v1/boards/nope/periods"),
      },
      "list-proofs": {
        bad_request: () => send(made, "GET", "/v1/proofs?board=Not%20a%20key"),
        unknown_board: () => send(made, "GET", "/v1/proofs?board=nope"),
      },
      "get-proof": { bad_request: () => proofCall("short"), ...ofProof(() => proofCall()) },
      "answer-proof": {
        bad_request: () => proofCall(PROOF, "POST", { ok: "yes" }),
        too_large: () => proofCall(PROOF, "POST", { ok: "x".repeat(5000) }),
        over_budget: () => usedUp("rows_written", () => proofCall(PROOF, "POST", { ok: true })),
        ...ofProof(() => proofCall(PROOF, "POST", { ok: true })),
        total_too_large: async () => {
          const who = (await gameCall("/players", {})).body.player as string;
          await waits(PROOF, { board: "sum", score: 1e15, who });
          expect((await proofCall(PROOF, "POST", { ok: true })).body.result).toBe("counted");
          await waits(PROOF, { board: "sum", score: 1e15, who });
          return proofCall(PROOF, "POST", { ok: true });
        },
      },
      "list-unusual": {
        bad_request: () => send(made, "GET", "/v1/boards/Not%20a%20key/unusual"),
        unknown_board: () => send(made, "GET", "/v1/boards/nope/unusual"),
      },
      "change-streak": {
        bad_request: () => streakCall(made, { freezes: 1, run: 1 }),
        over_budget: () => streakCall(broke, { freezes: 1 }),
        no_player: () => streakCall(made, { freezes: 1 }, "nobody"),
        unknown_streak: () => streakCall(made, { freezes: 1 }),
      },
      top: secret("top"),
      buckets: { ...secret("buckets"), no_buckets: () => send(made, "GET", "/v1/boards/plain/buckets") },
      among: {
        bad_request: () => among("all", { period: "x" }),
        unknown_board: () => among("nope"),
        no_segments: () => among("all", { segment: "fr" }),
        one_period_only: () => among("day", { period: "2026-12-21,2026-12-22" }),
        bad_period: () => among("all", { period: "2026-12-22" }),
        creation_needed: () => among("levels"),
        no_creation_here: () => among("all", { creation: "AAAAAAAA" }),
        unknown_creation: () => among("levels", { creation: "AAAAAAAA" }),
      },
      "player-token": { bad_request: () => send(made, "POST", "/v1/player-tokens", {}) },
      "public-top": { ...read("top", open), slow_down: () => full("all/top?limit=7") },
      "public-view": { ...read("view", open), slow_down: () => full("all/view"), bad_player_token: () => open("all/view", { Authorization: "Bearer sr_pt_nothing" }) },
      "public-buckets": { ...read("buckets", open), slow_down: () => full("all/buckets"), no_buckets: () => open("plain/buckets") },
      "get-player": { bad_request: () => send(made, "GET", "/v1/players/a%20b"), no_player: () => send(made, "GET", "/v1/players/nobody") },
      "get-places": { bad_request: () => send(made, "GET", "/v1/players/a%20b/places"), no_player: () => send(made, "GET", "/v1/players/nobody/places") },
      ...levelTries,
      "list-points": {
        bad_request: () => send(made, "GET", "/v1/players/u_1/points?limit=101"),
        no_player: () => send(made, "GET", "/v1/players/nobody/points"),
        unknown_currency: () => send(made, "GET", "/v1/players/u_1/points?currency=nope"),
      },
      "send-events": { bad_request: () => send(made, "POST", "/v1/events/batch", { events: [] }) },
      "set-look": {
        bad_request: () => look(made, EXAMPLE_NOW, "u_1", {}),
        over_budget: () => look(broke, EXAMPLE_NOW),
        too_old: () => look(made, LONG_AGO),
        in_the_future: () => look(made, AHEAD),
        deleted: () => look(made, EXAMPLE_NOW, "gone"),
        not_signed_in: () => look(made, EXAMPLE_NOW, "pl_nobody"),
        names_off: () => naming(made, "u_1", "Ann"),
        name_stopped: () => naming(named, "u_1", "Ann"),
        not_for_children: async () => look(await young("young-look"), EXAMPLE_NOW, "u_1", { opened: true, occurred_at: EXAMPLE_NOW }),
        bad_name: () => naming(named, "u_2", "Ann Lee"),
        player_name_taken: async () => {
          expect((await send(named, "POST", "/v1/setup", { names: { number: "never" } })).status).toBe(200);
          expect((await naming(named, "u_3", "Bob")).status).toBe(200);
          return naming(named, "u_2", "B0B");
        },
        name_too_soon: async () => {
          const chosen = (name: string, seconds: number) => look(named, EXAMPLE_NOW, "u_4", { name, by_player: true, occurred_at: new Date(Date.parse(EXAMPLE_NOW) - seconds * 1000).toISOString() });
          for (const [i, name] of ["Wrenna", "Finchly"].entries()) expect((await chosen(name, 2 - i)).body.name).toEqual({ result: "set" });
          return chosen("Larkin", 0);
        },
      },
      "remove-entry": {
        bad_request: () => send(made, "DELETE", "/v1/players/u_1/entries"),
        unknown_board: () => send(made, "DELETE", "/v1/players/u_1/entries?board=nope"),
        bad_period: () => send(made, "DELETE", "/v1/players/u_1/entries?board=levels&creation=AAAAAAAA&period=2026-12-22"),
        creation_needed: () => send(made, "DELETE", "/v1/players/u_1/entries?board=levels"),
        no_creation_here: () => send(made, "DELETE", "/v1/players/u_1/entries?board=all&creation=AAAAAAAA"),
        unknown_creation: () => send(made, "DELETE", "/v1/players/u_1/entries?board=levels&creation=AAAAAAAA"),
      },
      "delete-player": {
        bad_request: () => send(made, "DELETE", "/v1/players/u_1"),
        over_budget: () => send(broke, "DELETE", `/v1/players/nobody?occurred_at=${EXAMPLE_NOW}`),
        newer_player: () => send(made, "DELETE", `/v1/players/u_1?occurred_at=${LONG_AGO}`),
        match_not_told: async () => {
          const app = await moduleApp("untold");
          expect((await send(app, "POST", "/v1/module-rooms", ROOM_CALL)).status).toBe(200);
          const gone = vi.spyOn(ModuleRoom.prototype as unknown as RoomWords, "gone").mockResolvedValue(false);
          const said = await send(app, "DELETE", `/v1/players/u_1001?occurred_at=${EXAMPLE_NOW}`);
          gone.mockRestore();
          return said;
        },
      },
      "make-card": {
        bad_request: () => send(made, "POST", "/v1/cards", {}),
        unknown_board: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "nope" }),
        bad_period: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "all", period: "2026-12-22" }),
        no_entry: () => send(made, "POST", "/v1/cards", { player: "nobody", board: "all" }),
        creation_needed: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "levels" }),
        no_creation_here: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "all", creation: "AAAAAAAA" }),
        unknown_creation: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "levels", creation: "AAAAAAAA" }),
        no_card: () => send(games, "POST", "/v1/cards", { player: player.player, board: "arcade" }),
      },
      "start-guest": {
        bad_request: () => gameCall("/players", { player: "me" }),
        unknown_board: () => ask(`/v1/public/${made.key}/players`, { method: "POST", body: "{}" }),
        no_new_players: () => usedUp("open_players", () => gameCall("/players", {})),
        games_share_used: () => usedUp("open_calls", () => gameCall("/players", {})),
        over_budget: () => usedUp("rows_written", () => gameCall("/players", {})),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/players", {})),
      },
      "guest-token": {
        bad_request: () => guestPost("/player-tokens", { minutes: 5 }),
        bad_player_secret: () => guestPost("/player-tokens", {}, WRONG),
        slow_down: () => busy("LIMIT_PLAYER", () => guestPost("/player-tokens", {})),
      },
      "guest-run": {
        ...ofGuest(() => guestPost("/runs", { board: "arcade" })),
        bad_request: () => guestPost("/runs", {}),
        bad_player_secret: () => guestPost("/runs", { board: "arcade" }, WRONG),
        unknown_board: () => guestPost("/runs", { board: "nope" }),
        archived: () => guestPost("/runs", { board: "old" }),
      },
      "guest-scores": {
        ...ofGuest(() => scores("arcade")),
        bad_request: () => guestPost("/events", {}),
        bad_player_secret: () => scores("arcade", {}, WRONG),
        unknown_board: () => scores("nope"),
        // Another guest: the first one is near the limit of calls in a minute.
        unknown_action: async () => gameCall("/events", { actions: [{ name: "nothing_counts_this" }] }, (await gameCall("/players", {})).body.secret, { "Idempotency-Key": "nothing" }),
        not_open_yet: () => scores("later"),
        archived: () => scores("old"),
        total_too_large: async () => {
          expect((await played("sum", 1e15)).body.scores[0].result).toBe("counted");
          return played("sum", 1);
        },
        out_of_range: () => scores("arcade", { score: 10_001 }),
        run_missing: () => scores("arcade"),
        run_used: () => scores("arcade", { run: "not-a-code" }),
        too_fast: async () => scores("arcade", { run: await newRun("arcade") }),
        signature_missing: async () => scores("signed", { run: await newRun("signed") }),
        signature_wrong: async () => scores("signed", { run: await newRun("signed"), signature: "0".repeat(64) }),
        proof_missing: () => scores("checked", { run: "any" }, tester.secret),
        player_proofs_full: async () => (await waits(PROOF, { who: tester.player, many: PROOFS.guest }), scores("checked", { run: "any", proof: "x" }, tester.secret)),
        proofs_full: async () => {
          await waits(PROOF, { many: PROOFS.guests });
          return scores("checked", { run: "any", proof: "x" }, tester.secret);
        },
        ...levelScores((more) => ask(`/v1/public/${crew.app.key}/events`, { method: "POST", headers: { Authorization: `Bearer ${crew.friend}`, "Idempotency-Key": `round-${++keys}` }, body: JSON.stringify({ scores: [{ score: 1, ...more }] }) })),
        proof_too_large: () => scores("arcade", { run: "any", proof: "x".repeat(PROOFS.bytes + 1) }),
      },
      "guest-move-code": {
        ...ofGuest(() => guestPost("/move-code", {})),
        bad_request: () => guestPost("/move-code", { kind: "recovery" }),
        bad_player_secret: () => guestPost("/move-code", {}, WRONG),
        wrong_return: () => guestPost("/move-code", { back: "https://game.example/signed-in", challenge: "A".repeat(43) }),
      },
      "guest-move": {
        // Only a right code writes, so only that needs room.
        ...Object.fromEntries(Object.entries(ofGuest(async () => gameCall("/moves", { code: moving }))).map(([reason, go]) => [reason, async () => {
          moving = (await guestPost("/move-code", {})).body.code;
          return go();
        }])),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/moves", { code: "AAAAAAAA" })),
        bad_request: () => gameCall("/moves", {}),
        wrong_move_code: () => gameCall("/moves", { code: "AAAAAAAA" }),
        bad_player_secret: () => gameCall("/moves", { code: "A".repeat(26), verifier: "v".repeat(43), guest: WRONG }),
      },
      "report-name": {
        bad_request: () => gameCall("/names/report", {}),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/names/report", { handle: "nobody", name: "Quillon" })),
        over_budget: () => usedUp("rows_written", () => gameCall("/names/report", { handle: "nobody", name: "Quillon" })),
      },
      "list-segments": {},
      "count-segments": {
        bad_request: () => send(sorted, "POST", "/v1/segments/count", { segment: "all" }),
        // The setup changes between the first piece and the second.
        segments_changed: async () => {
          const real = AppObject.prototype.countSegments;
          const spy = vi.spyOn(AppObject.prototype, "countSegments").mockImplementation(async function (this: AppObject, count, budget) {
            if (count) saveSetup(this.store, setupSchema.parse({ segments: [{ key: "all", title: "Changed", when: [0, "=", 0] }] }), this.store.now());
            return real.call(this, count, budget);
          });
          const said = await send(sorted, "POST", "/v1/segments/count", {});
          spy.mockRestore();
          return said;
        },
        over_budget: () => usedUp("rows_written", () => send(sorted, "POST", "/v1/segments/count", {}), sorted),
        slow_down: async () => {
          expect(await appObject(env, sorted.app).countSegments(null, room(1e9))).toMatchObject({ next: { from: 5000 } });
          return send(sorted, "POST", "/v1/segments/count", {});
        },
      },
      "segment-players": {
        bad_request: () => send(sorted, "GET", "/v1/segments/all/players?from=x"),
        unknown_segment: () => send(sorted, "GET", "/v1/segments/nope/players"),
      },
      "player-config": { bad_request: () => send(made, "GET", "/v1/players/a%20b/config"), no_player: () => send(made, "GET", "/v1/players/nobody/config") },
      "public-player-config": {
        bad_request: async () => ask(`/v1/public/${made.key}/config/mine?player=u_1`, { headers: await pass() }),
        bad_player_token: () => ask(`/v1/public/${made.key}/config/mine`),
        slow_down: async () => {
          const headers = await pass();
          const limit = vi.spyOn(env.LIMIT_PLAYERS, "limit").mockResolvedValue({ success: false });
          const said = await ask(`/v1/public/${made.key}/config/mine`, { headers });
          limit.mockRestore();
          return said;
        },
      },
      "player-segments": {
        over_budget: async () => {
          await known();
          expect((await send(broke, "PUT", "/v1/players/u_1/segments", { on: false })).status).toBe(200);
          return send(broke, "PUT", "/v1/players/u_1/segments", { on: true });
        },
        bad_request: () => send(made, "PUT", "/v1/players/u_1/segments", {}),
        no_player: () => send(made, "PUT", "/v1/players/nobody/segments", { on: false }),
      },
      "guest-segments": {
        // A no is never refused for a budget, and neither is a choice that changes nothing. Taking a no back is.
        ...ofGuest(backIn),
        games_share_used: () => usedUp("open_social", backIn),
        bad_request: () => gameCall("/player/segments", {}, player.secret, {}, "PUT"),
        bad_player_secret: () => gameCall("/player/segments", { on: false }, WRONG, {}, "PUT"),
      },
      "guest-hidden": {
        // The same: to hide is the no.
        ...ofGuest(shownAgain),
        games_share_used: () => usedUp("open_social", shownAgain),
        bad_request: () => gameCall("/player/hidden", {}, player.secret, {}, "PUT"),
        bad_player_secret: () => gameCall("/player/hidden", { on: true }, WRONG, {}, "PUT"),
      },
      "guest-hides": {
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/player/hidden", undefined, player.secret, {}, "GET")),
        bad_player_secret: () => gameCall("/player/hidden", undefined, WRONG, {}, "GET"),
      },
      "guest-steam": {
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/player/steam", undefined, player.secret, {}, "GET")),
        bad_player_secret: () => gameCall("/player/steam", undefined, WRONG, {}, "GET"),
      },
      "guest-stop-steam": {
        over_budget: () => noCalls(() => gameCall("/player/steam", undefined, player.secret, {}, "DELETE")),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/player/steam", undefined, player.secret, {}, "DELETE")),
        bad_player_secret: () => gameCall("/player/steam", undefined, WRONG, {}, "DELETE"),
      },
      "stop-steam": { no_player: () => send(made, "DELETE", "/v1/players/nobody/steam") },
      "guest-set-name": {
        names_off: async () => (await setNames(false), choose("Wrenna")),
        player_names_closed: async () => (await setNames(true), choose("Wrenna")),
        sign_in_first: async () => (await setNames({ from: "signed_in" }), choose("Wrenna")),
        bad_name: async () => (await setNames({ from: "everyone", change_days: 7 }), choose("Wr enna")),
        player_name_taken: async () => {
          await setNames({ number: "never" });
          expect((await choose("Wrenna", (await newGuest()).secret)).body.result).toBe("set");
          const said = await choose("Wrenna");
          await setNames({ number: "shared" });
          return said;
        },
        name_too_soon: async () => {
          for (const name of ["Wrenna", "Finchly"]) expect((await choose(name)).body.result).toBe("set");
          return choose("Larkin");
        },
        ...ofGuest(async () => choose("Larkin", (await newGuest()).secret)),
        // The guest comes first: a new one has no room when the rows are used up.
        over_budget: async () => {
          const { secret } = await newGuest();
          return usedUp("rows_written", () => choose("Larkin", secret));
        },
        games_share_used: async () => {
          const { secret } = await newGuest();
          return usedUp("open_social", () => choose("Larkin", secret));
        },
        slow_down: () => busy("LIMIT_OPEN", () => choose("Larkin")),
        name_stopped: async () => {
          const one = await newGuest();
          await appObject(env, games.app).decideName(one.player, "stop", room(1e9));
          return choose("Larkin", one.secret);
        },
        bad_request: () => gameCall("/player/name", {}, player.secret, {}, "PUT"),
        bad_player_secret: () => choose("Larkin", WRONG),
      },
      "guest-name": {
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/player/name", undefined, player.secret, {}, "GET")),
        bad_player_secret: () => gameCall("/player/name", undefined, WRONG, {}, "GET"),
      },
      "send-feedback": {
        bad_request: () => write(letters, "u_1", { kind: "praise" }),
        over_budget: () => write(broke),
        too_old: () => write(letters, "u_1", { occurred_at: LONG_AGO }),
        in_the_future: () => write(letters, "u_1", { occurred_at: AHEAD }),
        feedback_off: () => write(made),
        feedback_stopped: async () => {
          expect((await write(letters, "u_9")).status).toBe(200);
          await silence(letters, "u_9");
          return write(letters, "u_9");
        },
        bad_feedback: () => write(letters, "u_1", { text: "See https://game.example" }),
        too_much_feedback: async () => {
          for (let i = 0; i < 5; i++) expect((await write(letters, "u_8")).status).toBe(200);
          return write(letters, "u_8");
        },
        feedback_full: () => filled(letters, () => write(letters, "u_7")),
        deleted: () => write(letters, "gone"),
        not_signed_in: () => write(letters, "pl_nobody"),
      },
      "list-feedback": { bad_request: () => send(letters, "GET", "/v1/players/a%20b/feedback"), no_player: () => send(letters, "GET", "/v1/players/nobody/feedback") },
      "delete-feedback": { bad_request: () => send(letters, "DELETE", "/v1/players/u_1/feedback/x") },
      "guest-send-feedback": {
        games_share_used: async () => usedUp("open_social", async () => writeFrom((await newGuest()).secret)),
        over_budget: async () => {
          const { secret } = await newGuest();
          return usedUp("rows_written", () => writeFrom(secret));
        },
        slow_down: () => busy("LIMIT_OPEN", () => writeFrom(player.secret)),
        bad_request: () => writeFrom(player.secret, { occurred_at: EXAMPLE_NOW }),
        bad_player_secret: () => writeFrom(WRONG),
        feedback_off: async () => {
          expect((await send(games, "POST", "/v1/setup", { feedback: false })).status).toBe(200);
          const said = await writeFrom(player.secret);
          expect((await send(games, "POST", "/v1/setup", { feedback: true })).status).toBe(200);
          return said;
        },
        feedback_stopped: async () => {
          const one = await newGuest();
          await silence(games, one.player);
          return writeFrom(one.secret);
        },
        bad_feedback: () => writeFrom(player.secret, { text: "Write to ann@mail.example" }),
        too_much_feedback: async () => {
          const { secret } = await newGuest();
          expect((await writeFrom(secret)).status).toBe(200);
          return writeFrom(secret);
        },
        feedback_full: async () => {
          const { secret } = await newGuest();
          return filled(games, () => writeFrom(secret));
        },
      },
      "guest-list-feedback": { bad_player_secret: () => gameCall("/feedback", undefined, WRONG, {}, "GET"), slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/feedback", undefined, player.secret, {}, "GET")) },
      "guest-delete-feedback": {
        bad_request: () => gameCall("/feedback/x", undefined, player.secret, {}, "DELETE"),
        bad_player_secret: () => gameCall(`/feedback/${"a".repeat(16)}`, undefined, WRONG, {}, "DELETE"),
        over_budget: () => noCalls(() => gameCall(`/feedback/${"a".repeat(16)}`, undefined, player.secret, {}, "DELETE")),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall(`/feedback/${"a".repeat(16)}`, undefined, player.secret, {}, "DELETE")),
      },
      "put-save": {
        ...saveTries(savers, async () => {
          const id = `saver_${++keys}`;
          return (more, slot) => keepSave(savers, id, more, slot);
        }),
        bad_request: () => keepSave(savers, "u_1", { data: 1 }),
        over_budget: async () => {
          await inStore(broke, "UPDATE meta SET saves = 1");
          return keepSave(broke);
        },
        too_old: () => keepSave(savers, "u_1", { occurred_at: LONG_AGO }),
        in_the_future: () => keepSave(savers, "u_1", { occurred_at: AHEAD }),
        saves_off: () => keepSave(made),
        guest_saves_full: () => fullGuest((one) => keepSave(games, one.player, {}, "b")),
        saves_share_used: () => usedUp("saves", () => keepSave(savers, "u_5"), savers),
        deleted: () => keepSave(savers, "gone"),
        not_signed_in: () => keepSave(savers, "pl_nobody"),
      },
      "list-saves": { bad_request: () => send(savers, "GET", "/v1/players/a%20b/saves") },
      "get-save": { bad_request: () => send(savers, "GET", "/v1/players/u_1/saves/a%20b"), no_save: () => send(savers, "GET", "/v1/players/nobody/saves/main") },
      "delete-save": { bad_request: () => send(savers, "DELETE", "/v1/players/u_1/saves/a%20b") },
      "guest-put-save": {
        ...saveTries(games, async () => {
          const { secret } = await newGuest();
          return (more, slot) => saveFrom(secret, more, slot);
        }),
        bad_request: () => saveFrom(player.secret, { player: "u_1" }),
        bad_player_secret: () => saveFrom(WRONG),
        saves_off: async () => {
          await inStore(games, "UPDATE meta SET saves = 1"); // Only the server saves.
          const said = await saveFrom(player.secret);
          await inStore(games, "UPDATE meta SET saves = 2");
          return said;
        },
        guest_saves_full: () => fullGuest((one) => saveFrom(one.secret, {}, "b")),
        saves_share_used: () => usedUp("open_saves", () => saveFrom(player.secret)),
        over_budget: () => usedUp("rows_written", () => saveFrom(player.secret)),
        slow_down: () => busy("LIMIT_PLAYER", () => saveFrom(player.secret)),
      },
      "guest-list-saves": { bad_player_secret: () => gameCall("/saves", undefined, WRONG, {}, "GET"), slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/saves", undefined, player.secret, {}, "GET")) },
      "guest-get-save": {
        bad_request: () => gameCall("/saves/a%20b", undefined, player.secret, {}, "GET"),
        bad_player_secret: () => gameCall("/saves/main", undefined, WRONG, {}, "GET"),
        no_save: () => gameCall("/saves/none", undefined, player.secret, {}, "GET"),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/saves/main", undefined, player.secret, {}, "GET")),
      },
      "guest-delete-save": {
        bad_request: () => gameCall("/saves/a%20b", undefined, player.secret, {}, "DELETE"),
        bad_player_secret: () => gameCall("/saves/main", undefined, WRONG, {}, "DELETE"),
        over_budget: () => noCalls(() => gameCall("/saves/main", undefined, player.secret, {}, "DELETE")),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/saves/main", undefined, player.secret, {}, "DELETE")),
      },
      "friend-code": { ...friendTries("/friend-code", {}), bad_request: () => pal("POST", "/friend-code", { kind: "x" }) },
      "take-friend-code": {
        ...friendTries("/friends", {}),
        bad_request: () => pal("POST", "/friends", {}),
        friends_share_used: async () => {
          const code = await codeOf("u_2");
          return usedUp("friends", () => pal("POST", "/friends", { code }), pals);
        },
        wrong_friend_code: () => pal("POST", "/friends", { code: "AAAAAAAA" }),
        too_many_friends: () => crowded(pals, "u_1", "friend", () => pal("POST", "/friends", { code: "AAAAAAAA" })),
        no_player: () => pal("POST", "/friends", { code: "AAAAAAAA" }, "nobody"),
        friends_off: () => without(pals, 0, () => pal("POST", "/friends", { code: "AAAAAAAA" })),
        over_budget: () => usedUp("rows_written", () => pal("POST", "/friends", { code: "AAAAAAAA" }), pals),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await pal("POST", "/friends", { code: "AAAAAAAA" });
          limit.mockRestore();
          return said;
        },
      },
      "list-friends": { bad_request: () => pal("GET", "/friends?list=all"), part_off: () => pal("GET", "/friends?list=recent"), no_player: () => pal("GET", "/friends", undefined, "nobody") },
      "friend-switches": { online_off: () => pal("PUT", "/friends", { show_online: true }),
        bad_request: () => pal("PUT", "/friends", {}),
        over_budget: () => usedUp("rows_written", () => pal("PUT", "/friends", { takes_requests: true }), pals),
        friends_off: () => without(pals, 1, () => pal("PUT", "/friends", { takes_requests: true })),
        friends_share_used: () => usedUp("friends", () => pal("PUT", "/friends", { takes_requests: true }), pals),
        no_player: () => pal("PUT", "/friends", { takes_requests: true }, "nobody"),
      },
      befriend: {
        bad_request: () => pal("PUT", "/friends/u_2", { as: "foe" }),
        over_budget: () => usedUp("rows_written", () => pal("PUT", "/friends/u_2", { as: "friend" }), pals),
        friends_off: () => without(pals, 0, () => pal("PUT", "/friends/u_2", { as: "friend" })),
        friends_share_used: () => usedUp("friends", () => pal("PUT", "/friends/u_2", { as: "friend", agreed: true }), pals),
        cannot_ask: () => pal("PUT", "/friends/u_2", { as: "friend" }),
        too_many_friends: () => crowded(pals, "u_1", "friend", () => pal("PUT", "/friends/u_2", { as: "friend" })),
        friend_sign_in_first: () => send(games, "PUT", `/v1/players/${player.player}/friends/nobody`, { as: "friend" }),
        no_player: () => pal("PUT", "/friends/u_2", { as: "friend" }, "nobody"),
      },
      unfriend: {
        bad_request: () => pal("DELETE", "/friends/a%20b"),
        no_player: () => pal("DELETE", "/friends/u_2", undefined, "nobody"),
        over_budget: () => usedUp("rows_written", async () => (await blocks(pals, "u_1", "u_2"), pal("DELETE", "/friends/u_2")), pals),
        friends_share_used: () => usedUp("friends", async () => (await blocks(pals, "u_1", "u_2"), pal("DELETE", "/friends/u_2")), pals),
      },
      "friends-board": { ...read("friends", (path) => send(made, "GET", `/v1/boards/${path}${path.includes("?") ? "&" : "?"}player=u_1`)), friends_off: () => send(made, "GET", "/v1/boards/all/friends?player=u_1") },
      "public-friends-board": {
        ...read("friends", async (path) => open(path, await pass())),
        friends_off: async () => open("all/friends", await pass()),
        bad_player_token: () => open("all/friends"),
        slow_down: async () => {
          const headers = await pass();
          return busy("LIMIT_PLAYER", () => open("all/friends", headers));
        },
      },
      "guest-friend-code": { ...gameFriendTries(() => guestPost("/friend-code", {}), "POST", "/friend-code", {}), bad_request: () => guestPost("/friend-code", { kind: "x" }) },
      "guest-take-friend-code": {
        ...gameFriendTries(() => guestPost("/friends", { code: "AAAAAAAA" }), "POST", "/friends", { code: "AAAAAAAA" }),
        bad_request: () => guestPost("/friends", {}),
        slow_down: () => busy("LIMIT_OPEN", () => guestPost("/friends", { code: "AAAAAAAA" })),
        wrong_friend_code: () => guestPost("/friends", { code: "AAAAAAAA" }),
        too_many_friends: () => crowded(games, player.player, "friend", () => guestPost("/friends", { code: "AAAAAAAA" })),
        friends_share_used: async () => {
          const { code } = (await gameCall("/friend-code", {}, (await newGuest()).secret)).body;
          return usedUp("open_friends", () => guestPost("/friends", { code }));
        },
      },
      "guest-list-friends": {
        part_off: () => gameCall("/friends?list=recent", undefined, player.secret, {}, "GET"),
        bad_request: () => gameCall("/friends?list=all", undefined, player.secret, {}, "GET"),
        bad_player_secret: () => gameCall("/friends", undefined, WRONG, {}, "GET"),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/friends", undefined, player.secret, {}, "GET")),
      },
      "guest-friend-switches": { online_off: () => gameCall("/friends", { show_online: true }, player.secret, {}, "PUT"), ...gameFriendTries(() => gameCall("/friends", { takes_requests: true }, player.secret, {}, "PUT"), "PUT", "/friends", { takes_requests: true }), bad_request: () => gameCall("/friends", {}, player.secret, {}, "PUT") },
      "guest-befriend": {
        ...gameFriendTries(() => gameCall(`/friends/${NOBODY}`, { as: "friend" }, player.secret, {}, "PUT"), "PUT", `/friends/${NOBODY}`, { as: "friend" }),
        bad_request: () => gameCall(`/friends/${NOBODY}`, { as: "foe" }, player.secret, {}, "PUT"),
        cannot_ask: () => without(games, 1, () => gameCall(`/friends/${NOBODY}`, { as: "friend" }, player.secret, {}, "PUT")),
        friend_sign_in_first: () => gameCall(`/friends/${NOBODY}`, { as: "friend" }, player.secret, {}, "PUT"),
        too_many_friends: () => crowded(games, player.player, "friend", () => gameCall(`/friends/${NOBODY}`, { as: "friend" }, player.secret, {}, "PUT")),
        friends_share_used: async () => {
          const one = await newGuest();
          await inStore(games, `INSERT INTO bond (player, other, kind, ends) SELECT a.number, b.number, 'asked', 8000000000000000 FROM player a, player b WHERE a.external_id = '${one.player}' AND b.external_id = '${player.player}'`);
          const list = await gameCall("/friends?list=asked_you", undefined, player.secret, {}, "GET");
          expect(list.body).toHaveProperty("people");
          const { handle } = list.body.people[0];
          return usedUp("open_friends", () => gameCall(`/friends/${handle}`, { as: "friend" }, player.secret, {}, "PUT"));
        },
      },
      "connect-online": {
        upgrade_needed: () => connect("u_1", { headers: { Upgrade: "h2c" } }),
        bad_request: () => connect("u_1", { path: "?token=x" }),
        bad_player_token: () => connect("u_1", { headers: { "Sec-WebSocket-Protocol": "scoreroost" } }),
        online_off: async () => connect("u_1", { app: { ...pals, token: async () => (await send(pals, "POST", "/v1/player-tokens", { player: "u_1" })).body.token } }),
        not_shown: () => connect("u_2"),
        no_friends_yet: async () => {
          expect((await sendEvent(seen, { player: "alone", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
          expect((await send(seen, "PUT", "/v1/players/alone/friends", { show_online: true })).status).toBe(200);
          return connect("alone");
        },
        player_restricted: async () => {
          await send(seen, "PUT", "/v1/players/u_1/restricted", { on: true });
          const said = await connect();
          await send(seen, "PUT", "/v1/players/u_1/restricted", { on: false });
          return said;
        },
        online_full: async () => {
          const room = ONLINE.connections;
          (ONLINE as { connections: number }).connections = 0;
          const said = await connect();
          (ONLINE as { connections: number }).connections = room;
          return said;
        },
        slow_down: () => busy("LIMIT_OPEN", () => connect()),
        over_budget: async () => {
          const limit = (json: string) => env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(json, seen.app.id).run();
          await limit(JSON.stringify({ requests: { n: 0, per: "day" } }));
          const said = await connect("u_2", { headers: { "Sec-WebSocket-Protocol": "scoreroost" } });
          await limit("{}");
          return said;
        },
      },
      "count-purchase": {
        ...purchaseTries((body, app = shop) => send(app, "POST", "/v1/players/u_1/purchases", body)),
        purchase_elsewhere: () => moved((id) => send(shop, "POST", `/v1/players/${id}/purchases`, bought("plus-1", "plus"))),
        over_budget: () => usedUp("rows_written", () => send(shop, "POST", "/v1/players/u_1/purchases", bought("full")), shop),
        deleted: async () => {
          expect((await send(shop, "POST", "/v1/players/gone/purchases", bought("of-gone"))).status).toBe(200);
          expect((await send(shop, "DELETE", `/v1/players/gone?occurred_at=${EXAMPLE_NOW}`)).status).toBe(200);
          return send(shop, "POST", "/v1/players/gone/purchases", bought("after"));
        },
        not_signed_in: () => send(shop, "POST", "/v1/players/pl_nobody/purchases", bought("nobody")),
      },
      "list-purchases": { bad_request: () => send(shop, "GET", "/v1/players/a%20b/purchases"), no_player: () => send(shop, "GET", "/v1/players/nobody/purchases") },
      "guest-count-purchase": {
        ...purchaseTries((body, app = shop) => gamePurchase(body, app)),
        part_off: () => purchasing("off", null),
        purchase_elsewhere: () => moved((id) => gamePurchase(bought("plus-2", "plus"), shop, id)),
        bad_player_secret: () => ask(`/v1/public/${shop.key}/purchases`, { method: "POST", headers: { Authorization: `Bearer ${WRONG}` }, body: "{}" }),
        server_only: () => purchasing("server", { google: "com.example.game", from: "server" }),
        sign_in_first: () => purchasing("signed-in", { google: "com.example.game", from: "signed_in" }),
        over_budget: () => usedUp("rows_written", () => gamePurchase(bought("full-2")), shop),
        slow_down: () => busy("LIMIT_OPEN", () => gamePurchase(bought("x"))),
      },
      // The other ways need a text that Apple signed: test/apple-purchase.test.ts.
      "apple-purchase-news": { slow_down: () => busy("LIMIT_VISITOR", () => gameCall("/purchases/apple", {})), bad_request: () => gameCall("/purchases/apple", {}), bad_purchase: () => gameCall("/purchases/apple", { signedPayload: "a.b.c" }) },
      "public-online": {
        bad_request: () => ask(`/v1/public/${seen.key}/online?of=all`),
        online_off: () => ask(`/v1/public/${pals.key}/online`),
        slow_down: async () => {
          const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
          const said = await ask(`/v1/public/${seen.key}/online`);
          limit.mockRestore();
          return said;
        },
      },
      "guest-make-room": {
        ...gameRoomTries(makes),
        bad_request: () => duels.game("POST", "/rooms", { kind: "duel", data: { note: "a text of a player" } }),
        bad_player_secret: () => makes(WRONG),
        part_off: () => gameCall("/rooms", { kind: "duel" }, player.secret),
        unknown_room_kind: () => duels.game("POST", "/rooms", { kind: "closed" }),
        rules_missing: () => duels.game("POST", "/rooms", { kind: "asked" }),
        rooms_full: () => fullRooms(() => makes()),
        // The same call again, after the match began without the one who made the room.
        room_started: async () => {
          const again = () => duels.game("POST", "/rooms", { kind: "duel" }, "host", { "Idempotency-Key": "late" });
          const { room } = (await again()).body;
          await inStore(duels, `UPDATE room SET state = 'running' WHERE id = '${room}'`);
          await inStore(duels, `UPDATE room_seat SET seat = -player - 1 WHERE room = '${room}'`);
          return again();
        },
      },
      "guest-join-room": {
        ...gameRoomTries((by) => duels.game("POST", "/rooms/join", { code: aCode }, by)),
        bad_request: () => duels.game("POST", "/rooms/join", {}),
        bad_player_secret: () => duels.game("POST", "/rooms/join", { code: "AAAAAAAA" }, WRONG),
        part_off: () => duels.game("POST", "/rooms/join", { match: "cup:1" }),
        wrong_room_code: () => duels.game("POST", "/rooms/join", { code: "AAAAAAAA" }),
        unknown_tournament: () => toMatch("AAAAAAAAAAAA:1-1"),
        unknown_match: () => toMatch(`${roomed.id}:9-1`),
        not_your_match: () => toMatch(`${roomed.id}:1-1`, "u_1003"),
        // The kind changed after the tournament began, and nobody judges it.
        rules_missing: async () => {
          expect((await send(roomed, "POST", "/v1/setup", { rooms: [{ ...duel, moves: "turns", turn_seconds: 30, referee: "rules" }] })).status).toBe(200);
          const said = await toMatch(`${roomed.id}:1-1`);
          expect((await send(roomed, "POST", "/v1/setup", { rooms: [duel] })).status).toBe(200);
          return said;
        },
        match_over: async () => {
          expect((await send(roomed, "POST", `/v1/tournaments/${roomed.id}/matches/1-1`, { forfeit: "u_1002" })).body).toMatchObject({ winner: "a", how: "forfeit" });
          return toMatch(`${roomed.id}:1-1`);
        },
        tournament_over: async () => toMatch(`${await cancelled(roomed, "gone")}:1-1`),
      },
      "guest-list-rooms": { bad_player_secret: () => duels.game("GET", "/rooms", undefined, WRONG), slow_down: () => busy("LIMIT_PLAYER", () => duels.game("GET", "/rooms")) },
      "guest-ratings": { bad_player_secret: () => duels.game("GET", "/ratings", undefined, WRONG), slow_down: () => busy("LIMIT_PLAYER", () => duels.game("GET", "/ratings")) },
      "guest-leave-room": {
        bad_request: () => duels.game("DELETE", "/rooms/short"),
        bad_player_secret: () => duels.game("DELETE", `/rooms/${NO_ROOM}`, undefined, WRONG),
        no_room: () => duels.game("DELETE", `/rooms/${NO_ROOM}`),
        over_budget: () => noCalls(() => duels.game("DELETE", `/rooms/${NO_ROOM}`), duels),
        slow_down: () => busy("LIMIT_PLAYER", () => duels.game("DELETE", `/rooms/${NO_ROOM}`)),
      },
      "connect-room": {
        ...connectTries(`/rooms/${NO_ROOM}/connect`),
        bad_request: () => opens(`/rooms/${NO_ROOM}/connect?platform=ios`),
        no_room: () => opens(`/rooms/${NO_ROOM}/connect`),
        // The match began a minute after the first one came, with two of three.
        room_started: async () => {
          const { room } = (await send(duels, "POST", "/v1/rooms", { key: `late-${++keys}`, kind: "trio", players: ["u_1001", "u_1002", duels.people.u_1001!.player] })).body;
          const token = async (id: string) => (await send(duels, "POST", "/v1/player-tokens", { player: id })).body.token as string;
          for (const id of ["u_1001", "u_1002"]) (await duels.connect(`/rooms/${room}/connect`, await token(id))).webSocket!.accept();
          await runInDurableObject(liveRoom(env, duels.app, room), async (object) => {
            vi.setSystemTime(Date.now() + 61_000);
            await object.alarm();
          });
          const said = await opens(`/rooms/${room}/connect`);
          vi.setSystemTime(new Date(EXAMPLE_NOW));
          return said;
        },
        player_restricted: async () => {
          const { room } = (await makes()).body;
          return keptPlayer("u_1001", () => opens(`/rooms/${room}/connect`));
        },
      },
      "connect-matchmaking": {
        ...connectTries("/matchmaking/duel/connect"),
        bad_request: () => opens("/matchmaking/duel/connect?from=1"),
        part_off: async () => {
          const { token } = (await gameCall("/player-tokens", {}, player.secret)).body;
          return ask(`/v1/public/${games.key}/matchmaking/duel/connect`, { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": `scoreroost, ${token}` } });
        },
        unknown_room_kind: () => opens("/matchmaking/closed/connect"),
        rules_missing: () => opens("/matchmaking/asked/connect"),
        no_matchmaking: () => opens("/matchmaking/alone/connect"),
        sign_in_first: async () => {
          await inStore(duels, "UPDATE player SET guest = 1 WHERE device = 1");
          const said = await opens("/matchmaking/strict/connect");
          await inStore(duels, "UPDATE player SET guest = 0 WHERE device = 1");
          return said;
        },
        too_many_rooms: () => mostRooms(() => opens("/matchmaking/duel/connect")),
        matchmaking_full: async () => {
          const most = MATCHMAKING.waiting;
          (MATCHMAKING as { waiting: number }).waiting = 0;
          const said = await opens("/matchmaking/duel/connect");
          (MATCHMAKING as { waiting: number }).waiting = most;
          return said;
        },
        share_used: () => usedUp("open_rooms", () => opens("/matchmaking/duel/connect"), duels),
        player_restricted: () => keptPlayer("u_1001", () => opens("/matchmaking/duel/connect")),
      },
      "guest-find-match": {
        ...gameRoomTries((by) => finds("arena", by), aways),
        bad_request: () => finds("arena", undefined, { fields: { size: "9" } }),
        bad_player_secret: () => finds("arena", WRONG),
        part_off: () => gameCall("/rooms/find", { kind: "arena" }, player.secret),
        unknown_room_kind: () => finds("closed"),
        rules_missing: () => duels.game("POST", "/rooms/find", { kind: "asked" }),
        no_matchmaking: () => finds("served"),
        sign_in_first: () => asMade(() => finds("fair")),
        rooms_full: () => fullRooms(() => finds()),
      },
      "guest-stop-finding": {
        bad_player_secret: () => aways.game("DELETE", "/rooms/find/arena", undefined, WRONG),
        over_budget: () => noCalls(() => aways.game("DELETE", "/rooms/find/arena"), aways),
        slow_down: () => busy("LIMIT_PLAYER", () => aways.game("DELETE", "/rooms/find/arena")),
      },
      "guest-leave-stand-in": {
        share_used: () => usedUp("open_rooms", () => leave(), aways),
        over_budget: () => usedUp("rows_written", () => leave(), aways),
        slow_down: () => busy("LIMIT_PLAYER", () => leave()),
        player_restricted: () => keptPlayer("u_1001", () => leave(), aways),
        bad_request: () => leave("arena", undefined, { ...LEFT, yes: false }),
        bad_player_secret: () => leave("arena", WRONG),
        part_off: () => gameCall("/stand-ins/arena", LEFT, player.secret, {}, "PUT"),
        unknown_room_kind: () => leave("closed"),
        rules_missing: () => duels.game("PUT", "/stand-ins/asked", LEFT),
        no_stand_ins: () => leave("alone"),
        server_only: () => leave("served"),
        sign_in_first: () => asMade(() => leave("fair")),
        rules_silent: () => answers(() => new Response(null, { status: 500 }), leave),
        taken_back: () =>
          answers(async () => {
            await aways.game("DELETE", "/stand-ins/arena");
            return Response.json({ ok: true });
          }, leave),
        stand_in_refused: async () => {
          const said = await answers(() => Response.json({ no: "too_strong" }), leave);
          expect(said.body.because).toBe("too_strong");
          return said;
        },
      },
      "guest-list-stand-ins": {
        bad_player_secret: () => aways.game("GET", "/stand-ins/arena", undefined, WRONG),
        part_off: () => gameCall("/stand-ins/arena", undefined, player.secret, {}, "GET"),
        unknown_room_kind: () => aways.game("GET", "/stand-ins/closed"),
        rules_missing: () => duels.game("GET", "/stand-ins/asked"),
        no_stand_ins: () => aways.game("GET", "/stand-ins/alone"),
        slow_down: () => busy("LIMIT_PLAYER", () => aways.game("GET", "/stand-ins/arena")),
      },
      "guest-play-stand-in": {
        ...gameRoomTries((by) => against("arena", inArena, by), aways),
        bad_request: () => against("arena", "short"),
        bad_player_secret: () => against("arena", inArena, WRONG),
        part_off: () => gameCall("/rooms/against", { kind: "arena", stand_in: inArena }, player.secret),
        unknown_room_kind: () => against("closed"),
        rules_missing: () => duels.game("POST", "/rooms/against", { kind: "asked", stand_in: inArena }),
        no_stand_ins: () => against("alone"),
        stand_in_gone: () => against("arena", NO_ROOM),
        sign_in_first: () => asMade(() => against("fair", inFair)),
        rooms_full: () => fullRooms(() => against()),
      },
      "guest-take-back-stand-in": {
        bad_player_secret: () => aways.game("DELETE", "/stand-ins/arena", undefined, WRONG),
        over_budget: () => noCalls(() => aways.game("DELETE", "/stand-ins/arena"), aways),
        slow_down: () => busy("LIMIT_PLAYER", () => aways.game("DELETE", "/stand-ins/arena")),
      },
      "leave-stand-in": {
        bad_request: () => leavesBy("arena", "u_1001", { data: {} }),
        part_off: () => leavesBy("arena", "u_1", LEFT, made),
        unknown_room_kind: () => leavesBy("closed"),
        rules_missing: () => leavesBy("asked", "u_1001", LEFT, duels),
        no_stand_ins: () => leavesBy("alone"),
        no_player: () => leavesBy("arena", "nobody"),
        player_restricted: async () => {
          await send(aways, "PUT", "/v1/players/u_1001/restricted", { on: true });
          const said = await leavesBy();
          await send(aways, "PUT", "/v1/players/u_1001/restricted", { on: false });
          return said;
        },
        share_used: () => usedUp("rooms", () => leavesBy(), aways),
        over_budget: () => usedUp("rows_written", () => leavesBy(), aways),
      },
      "take-back-stand-in": { bad_request: () => send(aways, "DELETE", "/v1/players/a%20b/stand-ins/arena"), no_player: () => send(aways, "DELETE", "/v1/players/nobody/stand-ins/arena") },
      "save-house-stand-in": {
        bad_request: () => house("arena", "wren", {}),
        part_off: () => house("arena", "wren", own, made),
        unknown_room_kind: () => house("closed"),
        rules_missing: () => house("asked", "wren", own, duels),
        no_stand_ins: () => house("alone"),
        too_many_house: async () => {
          for (let i = 1; i < STAND_INS.house; i++) expect((await house("fair", `wren-${i}`)).status).toBe(200);
          return house("fair", "one-more");
        },
        share_used: () => usedUp("rooms", () => house(), aways),
        over_budget: () => usedUp("rows_written", () => house(), aways),
      },
      "list-house-stand-ins": {
        part_off: () => send(made, "GET", "/v1/stand-ins/arena"),
        unknown_room_kind: () => send(aways, "GET", "/v1/stand-ins/closed"),
        rules_missing: () => send(duels, "GET", "/v1/stand-ins/asked"),
        no_stand_ins: () => send(aways, "GET", "/v1/stand-ins/alone"),
      },
      "make-room": {
        bad_request: () => judged({ players: ["u_1001", "u_1002", "u_1003"] }),
        part_off: () => send(made, "POST", "/v1/rooms", { key: "a", kind: "duel", players: ["u_1", "u_2"] }),
        unknown_room_kind: () => judged({ kind: "closed" }),
        rules_missing: () => judged({ kind: "asked" }),
        no_player: () => judged({ players: ["u_1001", "nobody"] }),
        player_restricted: async () => {
          await send(duels, "PUT", "/v1/players/u_1001/restricted", { on: true });
          const said = await judged();
          await send(duels, "PUT", "/v1/players/u_1001/restricted", { on: false });
          return said;
        },
        rooms_full: () => fullRooms(() => judged()),
        share_used: () => usedUp("rooms", () => judged(), duels),
        over_budget: () => usedUp("rows_written", () => judged(), duels),
      },
      "private-room": {
        bad_request: () => send(duels, "POST", `/v1/rooms/${NO_ROOM}/private`, { player: "u_1001" }),
        no_room: () => send(duels, "POST", `/v1/rooms/${NO_ROOM}/private`, { player: "u_1001", data: {} }),
      },
      "list-rooms": { bad_request: () => send(duels, "GET", "/v1/rooms?state=old") },
      "get-room": { bad_request: () => send(duels, "GET", "/v1/rooms/short"), no_room: () => send(duels, "GET", `/v1/rooms/${NO_ROOM}`) },
      "answer-room": {
        bad_request: () => decides(NO_ROOM, {}),
        no_room: () => decides(NO_ROOM),
        room_not_over: async () => decides((await judged()).body.room),
        result_missing_seat: async () => {
          const { room } = (await judged()).body;
          await inStore(duels, `UPDATE room SET state = 'waits', outcome_json = '{"why":"server","counts":"later","result":null,"seats":[0,1]}' WHERE id = '${room}'`);
          return decides(room, { result: [{ seat: 0, place: 1 }] });
        },
        share_used: () => usedUp("rooms", () => decides(NO_ROOM), duels),
        over_budget: () => usedUp("rows_written", () => decides(NO_ROOM), duels),
      },
      "close-room": { bad_request: () => send(duels, "DELETE", "/v1/rooms/short"), no_room: () => send(duels, "DELETE", `/v1/rooms/${NO_ROOM}`) },
      "get-ratings": { bad_request: () => send(duels, "GET", "/v1/players/a%20b/ratings"), no_player: () => send(duels, "GET", "/v1/players/nobody/ratings") },
      "guest-unfriend": {
        bad_request: () => gameCall("/friends/a%20b", undefined, player.secret, {}, "DELETE"),
        bad_player_secret: () => gameCall(`/friends/${NOBODY}`, undefined, WRONG, {}, "DELETE"),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall(`/friends/${NOBODY}`, undefined, player.secret, {}, "DELETE")),
        over_budget: () => noCalls(() => gameCall(`/friends/${NOBODY}`, undefined, player.secret, {}, "DELETE")),
        // To lift a block is the one thing here that gives. Even then each player still has a few.
        friends_share_used: async () => {
          const [mine, foe] = [await newGuest(), await newGuest()];
          return usedUp("open_taken", async () => {
            for (let i = 0; ; i++) {
              await blocks(games, mine.player, foe.player);
              const list = await gameCall("/friends?list=blocked", undefined, mine.secret, {}, "GET");
              expect(list.body).toHaveProperty("people");
              const { handle } = list.body.people[0];
              const said = await gameCall(`/friends/${handle}`, undefined, mine.secret, {}, "DELETE");
              if (said.body.error || i > 10) return said;
            }
          });
        },
      },
      "guest-copy": {
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/player", undefined, player.secret, {}, "GET")),
        bad_player_secret: () => gameCall("/player", undefined, WRONG, {}, "GET"),
      },
      "guest-delete": {
        over_budget: async () => {
          const { secret } = await newGuest();
          return noCalls(() => gameCall("/player", undefined, secret, {}, "DELETE"));
        },
        bad_player_secret: () => gameCall("/player", undefined, WRONG, {}, "DELETE"),
        slow_down: () => busy("LIMIT_PLAYER", () => gameCall("/player", undefined, player.secret, {}, "DELETE")),
      },
      "start-sign-in": {
        bad_request: () => gameCall("/sign-in/start", { provider: "other" }),
        sign_in_not_set_up: () => gameCall("/sign-in/start", { provider: "google" }),
        slow_down: () => busy("LIMIT_VISITOR", () => gameCall("/sign-in/start", { provider: "google" })),
        not_for_children: async () => ask(`/v1/public/${(await young("young-start")).key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider: "google" }) }),
      },
      "mail-sign-in-code": {
        bad_request: async () => askCode(await mailing(), { guesses: [1] }),
        wrong_nonce: async () => askCode(await mailing(), { nonce: "x".repeat(60) }),
        wrong_puzzle: async () => askCode(await mailing(), { guesses: [1, 2, 3, 4, 5, 6, 7, 8] }),
        test_app_address: () => askCode(signing),
        wrong_sign_in: async () => askCode(await mailing(), {}, "test:ann"),
        throwaway_address: async () => askCode(await mailing(), {}, "ann@mailinator.com"),
        sign_in_not_set_up: () => askCode(made),
        no_mail: async () => {
          const app = await mailing();
          await env.DB.prepare("UPDATE workspace SET player_mail = 0 WHERE id = ?").bind(app.app.workspace).run();
          return askCode(app);
        },
        mail_full: async () => {
          const app = await mailing();
          await env.DB.prepare("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, '100000', '9999-01-01T00:00:00.000Z', '2026-01-01', '2026-01-01')").bind("player mails open hour").run();
          const said = await askCode(app);
          await env.DB.prepare("DELETE FROM verification WHERE id LIKE 'player mails %'").run();
          return said;
        },
        not_for_children: async () => {
          const app = await young("young-mail");
          return ask(`/v1/public/${app.key}/sign-in/code`, { method: "POST", body: JSON.stringify({ email: "test:ann", nonce: sealNonce(app.app.id, "email").nonce, puzzle: "x", guesses: [1, 2, 3, 4, 5, 6, 7, 8] }) });
        },
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/sign-in/code", {})),
      },
      "sign-in": {
        ...signInTries(inGame("")),
        ...mailTries(""),
        bad_player_secret: async () => inGame("")({ provider: "google", nonce: await nonceOf(signing), token: "test:ann", guest: WRONG }),
        sign_in_on_server: async () => ((await ofServer("own-1")), inGame("")(await proof("own-1"))),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/sign-in", {})),
        not_for_children: async () => {
          const app = await young("young-game");
          return ask(`/v1/public/${app.key}/sign-in`, { method: "POST", body: JSON.stringify({ provider: "google", nonce: sealNonce(app.app.id, "google").nonce, token: "test:ann" }) });
        },
        games_share_used: () => usedUp("open_calls", signTest, signing),
        no_new_players: () => usedUp("open_players", signTest, signing),
        over_budget: () => usedUp("rows_written", signTest, signing),
      },
      "server-sign-in": {
        ...signInTries((body) => send(signing, "POST", "/v1/sign-in", body)),
        bad_player_secret: async () => send(signing, "POST", "/v1/sign-in", { provider: "google", nonce: await nonceOf(signing), token: "test:ann", guest: WRONG }),
        not_for_children: async () => {
          const app = await young("young-server");
          return send(app, "POST", "/v1/sign-in", { provider: "google", nonce: sealNonce(app.app.id, "google").nonce, token: "test:ann" });
        },
        slow_down: async () => {
          const nonce = await nonceOf(signing);
          return busy("LIMIT_PLAYER", () => send(signing, "POST", "/v1/sign-in", { provider: "google", nonce, token: "test:busy" }));
        },
        over_budget: () => usedUp("rows_written", async () => send(signing, "POST", "/v1/sign-in", { provider: "google", nonce: await nonceOf(signing), token: "test:new" }), signing),
      },
      "code-to-join-sign-in": {
        ...signInTries(inGame("/link-code")),
        ...mailTries("/link-code"),
        no_player: async () => inGame("/link-code")(await proof("nobody")),
        sign_in_on_server: async () => ((await ofServer("own-2")), inGame("/link-code")(await proof("own-2"))),
        player_restricted: async () => {
          const { player } = await enter("held-1");
          await appObject(env, signing.app).restrict(player, true, room(1e9));
          return inGame("/link-code")(await proof("held-1"));
        },
        game_center_not_joined: async () => ((await enter("center-1", "game_center")), inGame("/link-code")(await proof("center-1", "game_center"))),
        not_for_children: async () => {
          const app = await young("young-code");
          return ask(`/v1/public/${app.key}/sign-in/link-code`, { method: "POST", body: JSON.stringify({ provider: "google", nonce: sealNonce(app.app.id, "google").nonce, token: "test:ann" }) });
        },
        games_share_used: () => usedUp("open_calls", async () => inGame("/link-code")(await proof("ann")), signing),
        over_budget: () => usedUp("rows_written", async () => inGame("/link-code")(await proof("ann")), signing),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/sign-in/link-code", {})),
      },
      "join-sign-in": {
        ...signInTries((body) => inGame("/link")({ code: "AAAAAAAAAA", ...body })),
        ...mailTries("/link", { code: "AAAAAAAAAA" }),
        ...joinTries(async (name, other) => inGame("/link")({ ...other, code: await codeFor(name) })),
        wrong_link_code: async () => inGame("/link")({ ...(await proof("stranger")), code: "AAAAAAAAAA" }),
        both_have_progress: async () => {
          for (const name of ["both-1", "both-2"]) await playedAs(name);
          return inGame("/link")({ ...(await proof("both-2")), code: await codeFor("both-1") });
        },
        joined_too_often: async () => {
          const { player } = await enter("often-1");
          await playedAs("often-2");
          await inStore(signing, `UPDATE player SET joins = ${MOST_JOINS} WHERE external_id = '${player}'`);
          return inGame("/link")({ ...(await proof("often-2")), code: await codeFor("often-1"), keep: "this" });
        },
        not_for_children: async () => {
          const app = await young("young-join");
          return ask(`/v1/public/${app.key}/sign-in/link`, { method: "POST", body: JSON.stringify({ provider: "google", nonce: sealNonce(app.app.id, "google").nonce, token: "test:ann", code: "AAAAAAAAAA" }) });
        },
        games_share_used: () => usedUp("open_calls", async () => inGame("/link")({ ...(await proof("ann")), code: "AAAAAAAAAA" }), signing),
        over_budget: () => usedUp("rows_written", async () => inGame("/link")({ ...(await proof("ann")), code: "AAAAAAAAAA" }), signing),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/sign-in/link", {})),
      },
      "remove-sign-in": {
        ...signInTries((body) => inGame("/unlink")({ remove: NO_SIGN_IN, ...body })),
        ...mailTries("/unlink", { remove: NO_SIGN_IN }),
        sign_in_too_old: async () => {
          await enter("mailed", "email");
          const { code } = (await inGame("/link-code")(await proof("mailed", "email"))).body;
          const { sign_ins } = (await inGame("/link")({ ...(await proof("mailed")), code })).body;
          await inStore(signing, `UPDATE joined_sign_in SET added = added - ${31 * 86_400_000} WHERE provider = 'google' AND id = '${sign_ins[1].id}'`);
          await inStore(signing, `UPDATE joined_sign_in SET added = added - ${40 * 86_400_000} WHERE id = '${sign_ins[0].id}'`);
          return inGame("/unlink")({ ...(await proof("mailed", "email")), remove: sign_ins[1].id });
        },
        unknown_sign_in: async () => ((await enter("alone")), inGame("/unlink")({ ...(await proof("alone")), remove: NO_SIGN_IN })),
        only_sign_in: async () => {
          const { player } = await enter("alone");
          return inGame("/unlink")({ ...(await proof("alone")), remove: player });
        },
        sign_in_too_new: async () => {
          const { player } = await enter("older");
          expect((await inGame("/link")({ ...(await proof("newer")), code: await codeFor("older") })).status).toBe(200);
          return inGame("/unlink")({ ...(await proof("newer")), remove: player });
        },
        sign_in_on_server: async () => ((await ofServer("own-3")), inGame("/unlink")({ ...(await proof("own-3")), remove: NO_SIGN_IN })),
        over_budget: () => noCalls(async () => inGame("/unlink")({ ...(await proof("eleven")), remove: NO_SIGN_IN }), signing),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/sign-in/unlink", {})),
      },
      "delete-by-sign-in": {
        ...signInTries(inGame("/delete")),
        ...mailTries("/delete"),
        over_budget: () => noCalls(async () => inGame("/delete")(await proof("eleven")), signing),
        slow_down: () => busy("LIMIT_OPEN", () => gameCall("/sign-in/delete", {})),
      },
      "server-join-sign-in": {
        ...signInTries((body) => serverJoins("u_all", body)),
        ...joinTries(async (name, other) => serverJoins((await enter(name)).player, other)),
        no_player: async () => serverJoins("nobody", await proof("some")),
        both_have_totals: async () => {
          await scoredAs("u_sum", "total");
          await scoredAs((await enter("sum")).player, "total");
          return serverJoins("u_sum", await proof("sum"));
        },
        total_too_large: async () => {
          await scoredAs("u_much", "total", 1e15);
          await scoredAs((await enter("much")).player, "total", 1e15);
          return serverJoins("u_much", { ...(await proof("much")), add: true });
        },
        both_have_saves: async () => {
          expect((await send(signing, "POST", "/v1/setup", { saves: {} })).status).toBe(200);
          for (const id of ["u_slot", (await enter("slot")).player]) {
            await scoredAs(id, "best");
            expect((await keepSave(signing, id, { data: id })).status).toBe(200);
          }
          return serverJoins("u_slot", await proof("slot"));
        },
        not_for_children: async () => {
          const app = await young("young-server-join");
          return send(app, "POST", "/v1/players/u_1/sign-ins", { provider: "google", nonce: sealNonce(app.app.id, "google").nonce, token: "test:ann" });
        },
        slow_down: async () => {
          const one = await proof("busy-join");
          return busy("LIMIT_PLAYER", () => serverJoins("u_all", one));
        },
        over_budget: () => usedUp("rows_written", async () => serverJoins("u_sum", await proof("late")), signing),
      },
      "server-remove-sign-in": {
        bad_request: () => send(signing, "DELETE", "/v1/players/u_all/sign-ins/x"),
        no_player: () => send(signing, "DELETE", `/v1/players/nobody/sign-ins/${NO_SIGN_IN}`),
        only_sign_in: async () => {
          const { player } = await enter("last");
          return send(signing, "DELETE", `/v1/players/${player}/sign-ins/${player}`);
        },
      },
      check: {
        bad_request: () => send(made, "POST", "/v1/check", { text: "" }),
        not_a_picture: () => send(made, "POST", "/v1/check", "<svg/>"),
        broken_picture: () => picture(png(64, 64).slice(0, 40)),
        picture_moves: () => picture(png(64, 64, part("acTL", [0, 0, 0, 2, 0, 0, 0, 0]))),
        picture_sides: () => picture(png(31, 64)),
        check_off: () => send(made, "POST", "/v1/check", { text: "x" }),
        checks_used_up: () => checked({ neurons: { n: 1, per: "day" } }),
        // Without the binding, so this test never reaches a model.
        check_unavailable: () => checked(null),
      },
      "check-receipt": { bad_request: () => send(made, "POST", "/v1/receipts", {}) },
      "get-profile": { test_app_profile: () => send(testing, "GET", "/v1/profile") },
      "save-profile": {
        bad_request: () => aboutIt(made, { headline: "See www.example.com" }),
        test_app_profile: () => aboutIt(testing),
        not_for_children: async () => {
          const grown = await newApp("grown");
          expect((await send(grown, "POST", "/v1/setup", { feedback: true })).status).toBe(200);
          return aboutIt(grown, { for_children: true });
        },
        bad_profile_url: () => aboutIt(made, { url: "https://10.0.0.1/" }),
        unknown_board: () => aboutIt(made, { board: "nope" }),
        board_title_not_listable: async () => {
          expect((await send(made, "POST", "/v1/boards", { boards: [{ key: "linked", title: "Go to nest.example", mode: "best", public: true }] })).status).toBe(200);
          return aboutIt(made, { board: "linked" });
        },
      },
      "save-webhook": {
        over_budget: () => hook(broke, "https://game.example/hook"),
        bad_request: () => send(made, "POST", "/v1/webhooks", {}),
        bad_webhook_url: () => hook(made, "http://game.example/hook"),
        no_webhook: () => send(made, "POST", "/v1/webhooks", { id: NOBODY, url: "https://game.example/hook", events: ["level.up"] }),
        too_many_webhooks: async () => {
          for (const n of [1, 2, 3]) await hook(hooks, `https://game.example/${n}`);
          return hook(hooks, "https://game.example/4");
        },
        one_result_webhook: async () => {
          await hook(tested, "https://game.example/results", "room.result");
          return hook(tested, "https://game.example/other-results", "room.result");
        },
        one_rules_webhook: async () => {
          expect(await hook(tested, "https://game.example/rules", "room.move")).toMatchObject({ status: 200, body: { rules_fault: null } });
          return hook(tested, "https://game.example/other", "room.move");
        },
      },
      "new-webhook-secret": {
        over_budget: () => send(broke, "POST", `/v1/webhooks/${NOBODY}/new-secret`),
        bad_request: () => send(made, "POST", "/v1/webhooks/short/new-secret"),
        no_webhook: () => send(made, "POST", `/v1/webhooks/${NOBODY}/new-secret`),
      },
      "send-again": {
        bad_request: () => send(made, "POST", "/v1/webhooks/send-again", {}),
        no_webhook: () => send(made, "POST", "/v1/webhooks/send-again", { number: 1 }),
        over_budget: () => send(broke, "POST", "/v1/webhooks/send-again", { number: 1 }),
        webhook_off: async () => {
          const { body } = await hook(made, "https://game.example/off", "period.closed");
          await message(made);
          await send(made, "POST", "/v1/webhooks", { id: body.id, url: body.url, events: body.events, off: true });
          return send(made, "POST", "/v1/webhooks/send-again", { number: (await send(made, "GET", "/v1/webhooks")).body.messages[0].number });
        },
      },
      "test-webhook": {
        bad_request: () => send(made, "POST", "/v1/webhooks/short/test"),
        no_webhook: () => send(made, "POST", `/v1/webhooks/${NOBODY}/test`),
        over_budget: () => send(broke, "POST", `/v1/webhooks/${NOBODY}/test`),
        webhook_off: async () => {
          const { body } = await hook(made, "https://game.example/off", "period.closed");
          await send(made, "POST", "/v1/webhooks", { id: body.id, url: body.url, events: body.events, off: true });
          return send(made, "POST", `/v1/webhooks/${body.id}/test`);
        },
      },
      "remove-webhook": {
        bad_request: () => send(made, "DELETE", "/v1/webhooks/short"),
        no_webhook: () => send(made, "DELETE", `/v1/webhooks/${NOBODY}`),
      },
      "save-rules-module": {
        over_budget: () => putModule(broke, "export default () => 1"),
        module_off: () => loaderless(made),
        bad_module: () => putModule(made, "export default 1"),
        bad_request: () => send(made, "PUT", "/v1/rules-module?older=maybe", "export default () => 1"),
        module_no_room: () => send(made, "PUT", "/v1/rules-module?older=follow", "export default () => 1"),
        too_many_modules: async () => {
          for (let n = 0; n < MODULE.a_day; n++) await takeOne(`rules module ${hooks.app.id}`, MODULE.a_day, Date.now() + 1e9);
          return putModule(hooks, "export default () => 1");
        },
      },
      "make-module-room": {
        bad_request: () => send(made, "POST", "/v1/module-rooms", {}),
        over_budget: () => send(broke, "POST", "/v1/module-rooms", ROOM_CALL),
        module_off: () => unloaded(() => send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-2" })),
        module_no_room: async () => send(await moduleApp("judge-only", "export default () => 1"), "POST", "/v1/module-rooms", ROOM_CALL),
        module_failed: async () => send(await moduleApp("failing", 'export function room() { throw new Error("no"); }'), "POST", "/v1/module-rooms", ROOM_CALL),
        unknown_module_room_kind: () => send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-2", kind: "other" }),
        module_room_key_taken: () => send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, data: { players: [] } }),
        too_many_module_rooms: () => fewer("open", () => send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-2" })),
        no_result_webhook: async () => send(await moduleApp("no-hook", MODULE_ROOM_GAME, false), "POST", "/v1/module-rooms", ROOM_CALL),
        near_needed: async () => {
          await send(quiet, "POST", "/v1/setup", { module_rooms: [{ key: "far", title: "Far", place: "near" }] });
          return send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-3", kind: "far" });
        },
        not_for_children: async () => send(await young("young-module"), "POST", "/v1/module-rooms", ROOM_CALL),
        share_used: () => usedUp("rooms", () => send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-5" }), quiet),
        // The room gives no answer, so the app does not know if it is there.
        module_silent: async () => {
          const open = vi.spyOn(ModuleRoom.prototype as unknown as RoomWords, "open").mockRejectedValue(new Error("lost"));
          const said = await send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-6" });
          open.mockRestore();
          return said;
        },
        player_left_room: async () => {
          await send(stays, "POST", "/v1/module-rooms/m-1001/tickets/take-back", { player: "u_1002", gone: true });
          return send(stays, "POST", "/v1/module-rooms", ROOM_CALL);
        },
      },
      "module-room-ticket": {
        bad_request: () => send(made, "POST", "/v1/module-rooms/m-1001/tickets", {}),
        not_for_children: async () => send(await young("young-ticket"), "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_1001" }),
        // Only somebody new needs room.
        over_budget: () => usedUp("rows_written", async () => (expect((await send(stays, "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_1001" })).status).toBe(200), send(stays, "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_8" })), stays),
        share_used: () => usedUp("rooms", () => send(stays, "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_8" }), stays),
        module_silent: () => send(quiet, "POST", "/v1/module-rooms/m-6/tickets", { player: "u_1001" }),
        no_module_room: () => send(stays, "POST", "/v1/module-rooms/nothing/tickets", { player: "u_1001" }),
        module_room_full: () => fewer("players", () => send(stays, "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_9" })),
        player_left_room: () => send(stays, "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_1002" }),
      },
      "module-room-take-back": {
        bad_request: () => send(made, "POST", "/v1/module-rooms/m-1001/tickets/take-back", {}),
        no_module_room: () => send(quiet, "POST", "/v1/module-rooms/nothing/tickets/take-back", { player: "u_1001" }),
      },
      "ask-module-room": {
        bad_request: () => send(made, "POST", "/v1/module-rooms/m-1001/ask", {}),
        no_module_room: () => send(quiet, "POST", "/v1/module-rooms/nothing/ask", { what: {} }),
        module_silent: async () => {
          const app = await moduleApp("silent", 'export function room(event, state) { if (event.is === "asks") throw new Error("no"); return { state: state ?? {} }; }');
          await send(app, "POST", "/v1/module-rooms", ROOM_CALL);
          return send(app, "POST", "/v1/module-rooms/m-1001/ask", { what: {} });
        },
      },
      "end-module-room": {
        bad_request: () => send(made, "DELETE", "/v1/module-rooms/a%20b"),
        no_module_room: () => send(quiet, "DELETE", "/v1/module-rooms/nothing"),
      },
      "connect-module-room": { upgrade_needed: () => ask("/v1/module-rooms/connect") },
      "move-clock": {
        over_budget: async () => send(await spent("clock"), "POST", "/v1/clock", { forward_minutes: 1 }),
        bad_request: () => send(testing, "POST", "/v1/clock", {}),
        not_a_test_app: () => send(made, "POST", "/v1/clock", { forward_minutes: 1 }),
        clock_too_far: async () => {
          await send(testing, "POST", "/v1/clock", { forward_minutes: 400 * 24 * 60 });
          return send(testing, "POST", "/v1/clock", { forward_minutes: 1 });
        },
      },
      "reset-clock": {
        over_budget: async () => {
          const app = await spent("clock-back");
          await inStore(app, "UPDATE meta SET clock = 60000");
          return send(app, "POST", "/v1/clock/reset");
        },
        not_a_test_app: () => send(made, "POST", "/v1/clock/reset"),
      },
      simulate: {
        bad_request: () => simulate(testing, { days: 91 }),
        not_a_test_app: () => simulate(made),
        over_budget: async () => {
          return simulate(await spent("broke"));
        },
        too_many_events: () => simulate(testing, { days: 90, players: [{ name: "a", plays: 100, actions: [{ name: "go", times: 144 }] }] }),
        too_many_boards: () => draft({ boards: Array.from({ length: LIMITS.boards }, (_, i) => ({ key: `more-${i}`, title: "More", mode: "best" })) }),
        board_in_use: async () => {
          expect((await sendEvent(testing, { ...of("plain"), player: "u_1" })).status).toBe(200);
          return draft({ boards: [{ key: "plain", title: "plain", mode: "first" }] });
        },
        too_many_rules: () => draft({ currencies: Array.from({ length: 5 }, (_, i) => ({ key: `more-${i}`, title: "More" })) }),
        setup_in_use: async () => {
          expect((await points(testing, "held", 1)).status).toBe(200);
          return draft({ currencies: [{ key: "held", title: "Held", levels: { first: 10 } }] });
        },
        unknown_currency: () => draft({ goals: [goal("a", { gives: [{ currency: "nope", amount: 1 }] })] }),
        unknown_goal: () => draft({ goals: [goal("a", { after: ["nope"] })] }),
        after_resets: () => draft({ goals: [goal("a", { resets: "day" }), goal("b", { after: ["a"] })] }),
        unknown_streak: () => draft({ goals: [goal("a", { freeze: "nope" })] }),
        unchecked_pays: () => draft({ currencies: [{ key: "coins", title: "Coins" }], goals: [goal("a", { unchecked: true, gives: [{ currency: "coins", amount: 1 }] })] }),
        goals_in_a_circle: () => draft({ goals: [goal("a", { after: ["b"] }), goal("b", { after: ["a"] })] }),
        not_for_segments: () => draft({ segments: [{ key: "a", title: "a", when: ["amount", ">", 0] }] }),
        unknown_name: () => draft({ rules: [{ key: "a", title: "a", on: "go", when: ["counter.nope", ">", 0], do: [{ tell: "a" }] }] }),
        unknown_app: () => draft({ rules: [{ key: "a", title: "a", on: "go", do: [{ act: "b", amount: 1, app: "0000000000000000" }] }] }),
      },
    };

    /** The same call for a player whom the developer only keeps, and then lets go again. */
    const kept = (app: Made, id: () => string, go: () => ReturnType<typeof ask>) => async () => {
      expect(await appObject(env, app.app).restrict(id(), true, room(1e9))).toEqual({ restricted: true });
      const said = await go();
      await appObject(env, app.app).restrict(id(), false, room(1e9));
      return said;
    };
    const [one, guest] = [() => "u_1", () => player.player];
    // The guest of the game who holds this secret, by the only id that a guest has.
    const [maker, friend] = await Promise.all([crew.maker, crew.friend].map(async (secret) => (await ask(`/v1/public/${crew.app.key}/player`, { headers: { Authorization: `Bearer ${secret}` } })).body.player as string));
    const ofCrew = (player: string, secret: string, id: string, method: string, path = "", body?: unknown): Tries => ({
      [id]: kept(crew.app, () => player, () => (secret ? fromGame(method, path, body, secret) : level(player, method, path, body))),
    });
    const ownLevel = `/${crew.code}`;
    const gameLevel = `/${crew.guests}`;
    const restricted: Tries = {
      "make-module-room": async () => {
        await sendEvent(quiet, { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] });
        return kept(quiet, () => "u_1001", () => send(quiet, "POST", "/v1/module-rooms", { ...ROOM_CALL, key: "m-4" }))();
      },
      "module-room-ticket": async () => {
        await sendEvent(stays, { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] });
        return kept(stays, () => "u_1001", () => send(stays, "POST", "/v1/module-rooms/m-1001/tickets", { player: "u_1001" }))();
      },
      "send-event": kept(made, one, result(made, "plain", {}, "u_1")),
      "set-look": kept(made, one, () => look(made, EXAMPLE_NOW)),
      "merge-guest": kept(made, one, () => merge(made, "u_1", "g_2")),
      "start-run": kept(made, one, () => send(made, "POST", "/v1/runs", { player: "u_1", board: "runs" })),
      "add-points": kept(made, one, () => points(made, "held", 1)),
      "give-goal": kept(made, one, () => gift(made, "mine")),
      "change-streak": kept(made, one, () => streakCall(made, { freezes: 1 })),
      "change-counter": kept(made, one, () => counter(made, { counter: "own", add: 1 })),
      "send-feedback": async () => {
        await sendEvent(letters, { player: "u_k", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] });
        return kept(letters, () => "u_k", () => write(letters, "u_k"))();
      },
      "put-save": async () => {
        await sendEvent(savers, { player: "u_k", occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] });
        return kept(savers, () => "u_k", () => keepSave(savers, "u_k"))();
      },
      "friend-code": kept(pals, one, () => pal("POST", "/friend-code", {})),
      "take-friend-code": kept(pals, one, () => pal("POST", "/friends", { code: "AAAAAAAA" })),
      "friend-switches": kept(pals, one, () => pal("PUT", "/friends", { takes_requests: true })),
      befriend: kept(pals, one, () => pal("PUT", "/friends/u_2", { as: "friend" })),
      "guest-friend-code": kept(games, guest, () => guestPost("/friend-code", {})),
      "guest-take-friend-code": kept(games, guest, () => guestPost("/friends", { code: "AAAAAAAA" })),
      "guest-friend-switches": kept(games, guest, () => gameCall("/friends", { takes_requests: true }, player.secret, {}, "PUT")),
      "guest-befriend": kept(games, guest, () => gameCall(`/friends/${NOBODY}`, { as: "friend" }, player.secret, {}, "PUT")),
      "guest-send-feedback": kept(games, guest, () => writeFrom(player.secret)),
      "guest-put-save": kept(games, guest, () => saveFrom(player.secret)),
      "guest-set-name": kept(games, guest, () => choose("Finchly")),
      "guest-run": kept(games, guest, () => guestPost("/runs", { board: "arcade" })),
      "guest-scores": kept(games, guest, () => scores("arcade")),
      ...ofCrew("u_1001", "", "publish-creation", "POST", "", { title: "Kept", content: "x", occurred_at: EXAMPLE_NOW }),
      ...ofCrew("u_1001", "", "change-creation", "PUT", ownLevel, { tags: [], version: 1 }),
      ...ofCrew("u_1001", "", "hide-creation", "POST", `${ownLevel}/hidden`, { hidden: true }),
      ...ofCrew("u_1002", "", "play-creation", "POST", `${ownLevel}/play`),
      ...ofCrew("u_1002", "", "like-creation", "POST", `${ownLevel}/like`, { liked: true }),
      ...ofCrew("u_1002", "", "report-creation", "POST", `${ownLevel}/report`, { reason: "other" }),
      ...ofCrew(maker!, crew.maker, "guest-publish-creation", "POST", "", { title: "Kept", content: "x" }),
      ...ofCrew(maker!, crew.maker, "guest-change-creation", "PUT", gameLevel, { tags: [], version: 1 }),
      ...ofCrew(maker!, crew.maker, "guest-hide-creation", "POST", `${gameLevel}/hidden`, { hidden: true }),
      ...ofCrew(friend!, crew.friend, "guest-play-creation", "POST", `${gameLevel}/play`),
      ...ofCrew(friend!, crew.friend, "guest-like-creation", "POST", `${gameLevel}/like`, { liked: true }),
      ...ofCrew(friend!, crew.friend, "guest-report-creation", "POST", `${gameLevel}/report`, { reason: "other" }),
      "join-team": kept(teams, () => "u_3", () => team("other/members/u_3")),
    };
    for (const [id, go] of Object.entries(restricted)) tries[id] = { ...tries[id], player_restricted: go };

    const [sends, reads] = [await secretFor(actor("refusals"), made.app, "send"), await secretFor(actor("refusals"), made.app, "read")];
    const tooOld = await newApp("too-old");
    expect((await send(tooOld, "POST", "/v1/setup", { game_versions: { platforms: { ios: { oldest: "1.4.0" } }, refuse: true } })).status).toBe(200);
    const LIMITED = [env.LIMIT_PLAYER, env.LIMIT_OPEN, env.LIMIT_PUBLIC, env.LIMIT_VISITOR];
    onTestFinished(() => LIMITED.forEach((limit) => vi.spyOn(limit, "limit").mockRestore()));
    for (const call of ALL_CALLS) {
      if (call.lines) continue; // test/copies.test.ts
      expect([call.id, !!call.right]).toEqual([call.id, !!CALLS[`${call.method} ${call.path}`]!.right]);
      if (call.right === true) expect([call.id, (await request(call, stopped)).body?.error]).not.toEqual([call.id, "suspended"]);
      const open = call.by.includes("public") || call.by.includes("guest");
      // A ticket opens the line, and everything else it can be refused for comes through the socket.
      const shared: Tries = call.by.includes("ticket") ? { https_required: () => request(call, made, "", {}, "http://scoreroost.test") } : {
        https_required: () => request(call, made, "", {}, "http://scoreroost.test"),
        ...(call.right !== true && { suspended: () => request(call.right ? { ...call, example: { ...call.example, body: call.id === "set-look" || "name" in call.example.body! ? call.example.body : "as" in call.example.body! ? { as: "friend" } : "takes_requests" in call.example.body! || "takes_followers" in call.example.body! || "news" in call.example.body! ? call.example.body : "from" in call.example.body! ? { from: "nobody" } : { on: !["restrict-player", "guest-hidden"].includes(call.id) } } } : call, stopped) }),
        closed_for_now: () => request(call, restoring),
        ...(CALLS[`${call.method} ${call.path}`]!.setup && { studio_closing: () => request(call, closing) }),
        ...(open
          ? { bad_public_key: () => request(call, { ...made, key: "sr_pk_nothing" }), origin_not_allowed: () => request(call, made, "", { Origin: "https://elsewhere.example" }) }
          : {
              bad_key: () => request(call, { ...made, secret: "sr_sk_nothing" }),
              ...(!CALLS[`${call.method} ${call.path}`]!.kinds?.includes("send") && { key_only_sends: () => request(call, { ...made, secret: sends }) }),
              ...(!CALLS[`${call.method} ${call.path}`]!.kinds?.includes("read") && { key_only_reads: () => request(call, { ...made, secret: reads }) }),
            }),
      };
      if (stopsOld(CALLS[`${call.method} ${call.path}`]) && open) shared.update_required = () => request(call, tooOld, "", { "Game-Version": "ios/1.3.9" });
      if (call.maxKb) {
        const body = (bytes: number) =>
          open ? gameCall(call.path.slice("/v1/public/:key".length).replace(":slot", "main").replace(":other", "AAAAAAAAAAAA").replace(":code", "AAAAAAAA"), "x".repeat(bytes), player.secret, {}, call.method) : send(made, call.method, call.path.replace(/:(\w+)/g, (_, name) => call.example.params![name]!), "x".repeat(bytes));
        shared.too_large = () => body(call.maxKb! * 1024 + 1);
        // What is no JSON is read as a picture or as a module there.
        expect([call.id, (await body(call.maxKb * 1024)).body.error]).toEqual([call.id, call.id === "check" ? "not_a_picture" : call.file ? "bad_module" : "bad_request"]);
      }
      const own = { ...shared, ...tries[call.id] };
      const listed = [...alwaysOf(call), ...call.reasons, ...(call.boardReasons ?? [])].filter((reason) => reason !== "internal" && reason !== "busy"); // Both are faults of ours: test/app.test.ts.
      expect([call.id, Object.keys(own).sort()]).toEqual([call.id, [...new Set(listed)].sort()]);
      for (const [reason, go] of Object.entries(own)) {
        const { status, body } = await go();
        if (call.boardReasons?.includes(reason as Reason)) expect([call.id, reason, status, (body.scores?.[0] ?? body).reason]).toEqual([call.id, reason, 200, reason]);
        else expect([call.id, reason, status, body.error]).toEqual([call.id, reason, statusOf(reason as Reason), reason]);
      }
    }
  });
});

describe("the webhook code of the guide", () => {
  const [ofWorker, ofNode] = [...guide("webhooks", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);

  it("takes a real message once, and nothing that was changed, old or signed by somebody else", async () => {
    const made = await newApp("signed");
    const url = "https://signed.example/hook";
    const { id } = (await send(made, "POST", "/v1/webhooks", { url, events: ["period.closed"] })).body;
    const secretNow = async () => (await send(made, "GET", "/v1/webhooks")).body.webhooks[0].secret as string;
    /** The request that worker/webhooks.ts made, as our server would send it. */
    const delivered = async (nth: number) => {
      await message(made);
      await runDurableObjectAlarm(appObject(env, made.app));
      const call = await vi.waitFor(() => {
        const found = vi.mocked(fetch).mock.calls.filter(([to]) => String(to) === url)[nth];
        expect(found).toBeDefined();
        return found!;
      });
      const { body, headers } = call[1] as { body: string; headers: Record<string, string> };
      return { body, header: headers["ScoreRoost-Signature"]! };
    };
    const first = await delivered(0);
    const secret = await secretNow();

    let broken = false;
    let handled = 0;
    const log = {
      log: () => {
        if (broken) throw new Error("The developer's own code failed.");
        handled++;
      },
    };
    // The Worker sample, with the table that its comment names.
    await env.DB.exec(/CREATE TABLE handled \([^)]*\)/.exec(ofWorker!)![0]);
    const receiver = new Function("console", ofWorker!.replace("export default", "return"))(log) as { fetch(request: Request, env: object): Promise<Response> };
    const inWorker = async ({ body, header }: typeof first, key = secret) =>
      (await receiver.fetch(new Request(url, { method: "POST", body, headers: { "ScoreRoost-Signature": header } }), { DB: env.DB, SCOREROOST_WEBHOOK_SECRET: key })).status;
    // The Node sample, with a server that only keeps the handler.
    const inNode = (key: string) => {
      let handler: (req: object, res: object) => Promise<unknown>;
      const createServer = (given: typeof handler) => ({ listen: () => void (handler = given) });
      new Function("createHmac", "timingSafeEqual", "createServer", "process", "Buffer", "console", ofNode!.replace(/^import .*$/gm, ""))(
        createHmac, timingSafeEqual, createServer, { env: { SCOREROOST_WEBHOOK_SECRET: key } }, Buffer, log,
      );
      return async ({ body, header }: typeof first) => {
        let status = 0;
        const res = { writeHead: (code: number) => ((status = code), { end: () => {} }) };
        await handler({ method: "POST", headers: { "scoreroost-signature": header }, async *[Symbol.asyncIterator]() { yield Buffer.from(body); } }, res);
        return status;
      };
    };
    const node = inNode(secret);

    // The developer's code fails: nothing is marked as done, so the next try does it.
    broken = true;
    await expect(inWorker(first)).rejects.toThrow("own code");
    expect(await node(first)).toBe(500);
    broken = false;
    expect([await inWorker(first), await inWorker(first), handled]).toEqual([204, 204, 1]);
    expect([await node(first), await node(first), handled]).toEqual([204, 204, 2]);

    const changed = { ...first, body: first.body.replace('"of":0', '"of":1') };
    expect(changed.body).not.toBe(first.body);
    for (const wrong of [changed, { ...first, header: "" }, { ...first, header: first.header.replace(/v1=\w+/, "v1=zz") }]) {
      expect([await inWorker(wrong), await node(wrong)]).toEqual([401, 401]);
    }
    expect([await inWorker(first, "sr_wh_another"), await inWorker(first, ""), await inNode("sr_wh_another")(first)]).toEqual([401, 401, 401]);
    // The same request, sent again by somebody who caught it, after the 5 minutes.
    vi.setSystemTime(Date.parse(EXAMPLE_NOW) + 6 * 60_000);
    expect([await inWorker(first), await node(first)]).toEqual([401, 401]);
    vi.setSystemTime(new Date(EXAMPLE_NOW));

    // For a day after a new secret both of them work.
    expect((await send(made, "POST", `/v1/webhooks/${id}/new-secret`)).status).toBe(200);
    const fresh = await secretNow();
    expect(fresh).not.toBe(secret);
    const second = await delivered(1);
    for (const key of [secret, fresh]) expect([await inWorker(second, key), await inNode(key)(second)]).toEqual([204, 204]);

    // The example with a known result, for a port to another language.
    const [, key, t, body, v1] = /secret `(.+?)`, `t` `(\d+)`, body `(.+?)`, `v1` `(\w+)`/.exec(guide("webhooks", SITE))!;
    vi.setSystemTime(Number(t) * 1000);
    const known = { body: body!, header: `t=${t},v1=${v1}` };
    expect([await inWorker(known, key), await inNode(key!)(known)]).toEqual([204, 204]);
    vi.setSystemTime(new Date(EXAMPLE_NOW));
    const page = renderToStaticMarkup(PAGES.find(({ path }) => path === "/docs/webhooks")!.body).replaceAll("&quot;", '"');
    for (const part of [key, t, body, v1]) expect(page).toContain(`<code>${part}</code>`);
    await env.DB.exec("DROP TABLE handled");
  });
});

describe("the limits of the reference", () => {
  const raw = import.meta.glob<string>("../wrangler.app.jsonc", { query: "?raw", import: "default", eager: true })["../wrangler.app.jsonc"]!;
  const count = (table: string, app: string) => env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE app = ? AND revoked IS NULL`).bind(app).first<number>("n");

  it("are the ones that the code keeps", async () => {
    const made = await newApp("limits");
    expect([LIMITS.apps, LIMITS.newStudiosADay]).toEqual([100, 3]);
    for (let i = 0; i < 8; i++) {
      await addKey(env.DB, actor("limits"), made.app, { name: `${i}`, prefix: "sr_sk_abcdef", hash: hashOfKey(`${i}`) });
      await addPublicKey(env.DB, actor("limits"), made.app, { name: `${i}`, origins: [] });
    }
    expect(await count("api_key", made.app.id)).toBe(LIMITS.secretKeys);
    expect(await count("public_key", made.app.id)).toBe(LIMITS.publicKeys);
    const boards = Array.from({ length: LIMITS.boards }, (_, i) => ({ key: `b${i}`, title: "Board", mode: "best" }));
    expect((await send(made, "POST", "/v1/boards", { boards })).status).toBe(200);

    // A deleted app gives its place back, but not its place in the day.
    await madeStudio("again");
    let apps = 0;
    for (let i = 0; i < 12; i++) {
      const app = await createApp(env.DB, actor("again"), `Game ${i}`);
      if (!app) break;
      apps++;
      await env.DB.prepare("DELETE FROM app WHERE id = ?").bind(app.id).run();
    }
    expect(apps).toBe(LIMITS.newAppsADay);

    expect([LIMITS.rulesOnOneAction, LIMITS.simulatedActions]).toEqual([MOST_RUNS, MOST_ACTIONS]);
    expect(LIMITS.passkeys).toBe(MOST_PASSKEYS); // The two of copy keys: test/copies.test.ts.
  });

  it("says that the new apps of a day are for all studios of one owner", async () => {
    await madeStudio("two-a", "owner of both");
    await madeStudio("two-b", "owner of both");
    let made = 0;
    while (made <= LIMITS.newAppsADay && (await createApp(env.DB, actor("two-a"), `Game ${made}`))) made++;
    expect([made, await createApp(env.DB, actor("two-b"), "First one here")]).toEqual([LIMITS.newAppsADay, null]);
    const page = renderToStaticMarkup(guides.find(({ path }) => path === "/docs/limits")!.body);
    expect(page).toContain(`${LIMITS.newAppsADay} apps and ${LIMITS.newAppsADay} test apps for one owner, in all their studios together`);
  });

  it("are the ones that the guide writes out", () => {
    const most = (list: "counters" | "rules" | "leagues") => (jsonOf(setupSchema).properties![list] as { maxItems: number }).maxItems;
    expect(guide("rules", SITE)).toContain(`${most("counters")} counters and ${most("rules")} rules at most, and ${MOST_RUNS} rules at most on one action`);
    expect(guide("leagues", SITE)).toContain(`${most("leagues")} leagues at most`);
    expect(guide("simulator", SITE)).toContain(`${MOST_ACTIONS.toLocaleString("en-US")} actions in one request`);
  });

  it("shows everyone up to the number that the docs give, and only the top after it", async () => {
    const made = await newApp("small");
    await send(made, "POST", "/v1/boards", { boards: [{ key: "all", title: "All", mode: "best" }] });
    const load = (from: number, to: number) =>
      send(made, "POST", "/v1/import", { board: "all", entries: Array.from({ length: to - from }, (_, i) => ({ player: `p${from + i}`, occurred_at: EXAMPLE_NOW, score: from + i })) });
    const lines = async () => (await send(made, "GET", "/v1/boards/all/view")).body.list.length;
    await load(0, LIMITS.viewEveryone);
    expect(await lines()).toBe(LIMITS.viewEveryone);
    await load(LIMITS.viewEveryone, LIMITS.viewEveryone + 1);
    expect(await lines()).toBe(3);
  });

  it("has the rate limits and the addresses of wrangler.app.jsonc, and the other values of the code", () => {
    const rate = (name: string) => new RegExp(`"${name}".*?"limit": (\\d+), "period": 60 `).exec(raw)?.[1];
    expect(rate("LIMIT_PUBLIC")).toBe(`${LIMITS.publicReadsAMinute}`);
    expect(rate("LIMIT_PLAYERS")).toBe(`${LIMITS.playerCallsAMinute}`);
    expect(rate("LIMIT_PLAYER")).toBe(`${LIMITS.playerReadsAMinute}`);
    expect(rate("LIMIT_VISITOR")).toBe(`${LIMITS.visitorReadsAMinute}`);
    expect(rate("LIMIT_MCP")).toBe(`${LIMITS.agentCallsAMinute}`);
    expect(rate("LIMIT_MOVE")).toBe(`${LIMITS.moveTriesAMinute}`);
    expect(PREFIX).toBe(12); // The page about agents says how much of a key we get.
    expect(origins.safeParse(["https://game.example", "http://localhost:5173"]).success).toBe(true);
  });

  it("lists the query fields that the routes take", () => {
    const fields = (id: string) => Object.keys((ALL_CALLS.find((call) => call.id === id)!.query as any).shape).sort();
    const part = Object.keys(boardPart.shape).filter((name) => name !== "board");
    for (const id of ["top", "public-top"]) expect(fields(id)).toEqual(Object.keys(topPart.shape).filter((name) => name !== "board").sort());
    expect(fields("view")).toEqual([...part, "player"].sort());
    for (const id of ["buckets", "public-view", "public-buckets"]) expect(fields(id)).toEqual([...part].sort());
  });
});

describe("the docs site", () => {
  const files = build();
  const html = (path: string) => files[`${path.slice(1)}.html`]!;

  it("has pages with one heading each, no script but ours, no style on an element and no long dash", () => {
    expect(PAGES.map(({ path }) => path)).toContain("/docs/reference");
    for (const { path, title, description } of PAGES) {
      expect([path, html(path).match(/<h1/g)?.length]).toEqual([path, 1]);
      expect(html(path), path).toContain(`<title>${title.replaceAll("'", "&#x27;")}</title>`);
      expect(html(path), path).toContain(description.split("'")[0]);
      expect(html(path), path).not.toMatch(/<script(?! type="application\/ld\+json">| type="module" src="\/docs\.js" blocking="render"><\/script>)|<style| style="/);
    }
    for (const [name, text] of Object.entries(files)) expect(text, name).not.toContain("\u2014");
  });

  it("says after a deletion to delete at the source too, for as long as we remember one", () => {
    const { days } = APP_TABLES.deleted as { days: number };
    const sentence = `Delete the player in your own data too. After ${days} days, an import of an old export can bring them back.`;
    expect(html("/docs/players").replace(/<[^>]+>/g, "")).toContain(sentence);
    expect(ALL_CALLS.find(({ id }) => id === "delete-player")!.does).toContain(sentence);
  });

  it("says in the copy of the page and in the guide which id of a login of your own to send", () => {
    for (const text of [files["docs/results.md"]!, guide("events", SITE)]) {
      expect(text).toContain("Never send an email address or a hash of one.");
      expect(text).toContain("Never take the id from what the browser or game sends. Read it from the verified session.");
    }
  });

  it("finds a dead link and a dead anchor", () => {
    expect(check(files)).toEqual([]);
    const broken = (from: string, to: string) => check({ ...files, "docs.html": html("/docs").replace(from, to) });
    expect(broken('href="/docs/results"', 'href="/docs/gone"')).toEqual([expect.stringContaining("/docs/gone")]);
    expect(broken('href="/docs/results"', 'href="/docs/errors#gone"')).toEqual([expect.stringContaining("nothing has that id")]);
  });

  it("starts with a board and a result that work as written", async () => {
    const made = await newApp("start");
    expect((await send(made, "POST", "/v1/boards", START.boards)).status).toBe(200);
    expect(await sendEvent(made, { ...START.event, occurred_at: EXAMPLE_NOW })).toEqual({ status: 200, body: START.answer });
    expect(await send(made, "GET", `/v1/boards/high-score/view?player=${START.event.player}`)).toMatchObject({ status: 200, body: { place: 1, of: 1 } });
    // The first achievement of its page needs nothing else in the setup.
    expect((await send(made, "POST", "/v1/setup", FIRST_GOAL)).status).toBe(200);
    expect(await send(made, "POST", "/v1/events", { player: "u_1001", occurred_at: EXAMPLE_NOW, actions: [{ name: "puzzle_done" }] }, { "Idempotency-Key": "first-goal" })).toMatchObject({ status: 200, body: { goals: [{ goal: "first-puzzle" }] } });
    expect(startEvent()).toContain('"occurred_at":"\'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"\'"');
  });

  it("names the tools of the MCP server, and no other", () => {
    const source = Object.values(import.meta.glob<string>(["../worker/mcp.ts", "../worker/agent-*.ts"], { query: "?raw", import: "default", eager: true })).join("\n");
    // test/mcp.test.ts holds the same names against what the server lists.
    expect([...source.matchAll(/^\s+tool\(\s+"(\w+)",/gm)].map(([, name]) => name).sort()).toEqual(Object.keys(TOOLS).sort());
  });

  it("tells crawlers to stay away, and programs where to look", () => {
    expect(files["robots.txt"]).toContain("User-agent: *\nDisallow: /\n");
    for (const { path } of PAGES) {
      expect(files["llms.txt"]).toContain(`(${SITE}${path}.md)`);
    }
    const api = JSON.parse(files["openapi.json"]!);
    const operations = Object.entries<any>(api.paths).flatMap(([path, item]) => Object.entries<any>(item).map(([method, operation]) => ({ path, method, operation })));
    expect(operations.map(({ method, path }) => `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ":$1")}`).sort()).toEqual(ALL_CALLS.map(({ method, path }) => `${method} ${path}`).sort());
    for (const { path, operation } of operations) {
      const inPath = operation.parameters.filter((parameter: any) => parameter.in === "path").map((parameter: any) => parameter.name);
      expect([path, inPath.sort()]).toEqual([path, [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort()]);
    }
    // A list that can also be null has the words of its fields too.
    const { config } = api.paths["/v1/setup"].post.requestBody.content["application/json"].schema.properties;
    const players = config.items.properties.for.anyOf.find((one: any) => one.items).items.properties;
    expect([players.segment.description, players.value.description]).toEqual([expect.any(String), expect.any(String)]);
    // A board can be read without a player token. A player's own progress cannot.
    const security = (id: string) => operations.find(({ operation }) => operation.operationId === id)!.operation.security;
    expect([security("public-view"), security("public-progress")]).toEqual([[{}, { playerToken: [] }], [{ playerToken: [] }]]);
  });

  /** A page as a person reads it: no tags, and no code marks. */
  const words = (text: string) => text.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").replaceAll("`", "");

  it("lists every kind of webhook in the guide, on its page and in the reference", () => {
    for (const kind of WEBHOOK_EVENTS) {
      expect(guide("webhooks", SITE), kind).toContain(`\n| \`${kind}\` | `);
      expect(html("/docs/webhooks"), kind).toContain(`<code>${kind}</code>`);
      expect(words(html("/docs/reference")), kind).toContain(`${kind} has `);
    }
  });

  it("has one table of the names of a condition, and every place that shows a condition leads to it", () => {
    expect(CONDITION_NAMES.map(([name]) => name)).toEqual(["amount", ...NAMES.map((name) => `${name}.<key>`)]);
    for (const [name] of CONDITION_NAMES) {
      expect(guide("rules", SITE)).toContain(`\n| \`${name}\` | `);
      expect(words(html("/docs/rules"))).toContain(name);
      expect(words(html("/docs/reference"))).toContain(name);
    }
    expect(html("/docs/rules")).toContain('id="conditions"');
    expect(html("/docs/reference")).toContain('<a href="/docs/rules#conditions">condition</a>');
    expect(words(html("/docs/reference"))).not.toContain("list of 3 to 3");
    for (const [effect] of EFFECTS) expect(words(html("/docs/rules"))).toContain(effect);
  });

  it("shows the templates of the code, in the guide and on their page", () => {
    const blocks = [...guide("templates", SITE).matchAll(/```json\n(.*)\n```/g)].map(([, json]) => JSON.parse(json!));
    expect(blocks).toEqual(TEMPLATES.map(({ setup }) => setup));
    for (const sent of blocks) expect(setupSchema.safeParse(sent).success).toBe(true);
    for (const { key, title, says, needs } of TEMPLATES) {
      expect(guide("templates", SITE)).toContain(`## ${title} (\`${key}\`)`);
      expect(html("/docs/templates")).toContain(`id="${key}"`);
      for (const text of [title, says, needs]) expect(words(html("/docs/templates"))).toContain(words(text));
    }
  });

  it("says on the page of each newer thing what it does not do, in the words of the guide", () => {
    const pages = { module_rooms: "/docs/module-rooms", templates: "/docs/templates", rules: "/docs/rules", leagues: "/docs/leagues", simulator: "/docs/simulator", setup_file: "/docs/setup-file", studio: "/docs/studio", sign_in: "/docs/sign-in", player_accounts: "/docs/player-accounts", messages: "/docs/messages" } as const;
    for (const [topic, path] of Object.entries(pages) as [keyof typeof pages, string][]) {
      for (const line of CANNOT[topic]) {
        expect(guide(topic, SITE)).toContain(`- ${line}`);
        expect(line.match(/\b(not|no|never|nothing)\b/gi)?.length ?? 0, line).toBeLessThanOrEqual(1); // Two in one line are hard to read.
        expect(words(html(path))).toContain(line.replaceAll("`", "")); // Not through `words`: `<key>` is no tag here.
      }
    }
    // The directory is off, so it has no guide. Nothing is mailed yet, so no guide says that we send an email.
    expect(PAGES.map(({ path }) => path).join()).not.toContain("directory");
    for (const path of Object.values(pages)) {
      if (path !== pages.sign_in && path !== pages.player_accounts && path !== pages.messages) expect(words(html(path)), path).not.toMatch(/e-?mail/i); // Those say that we keep no address, or that a text may have none.
      expect(PAGES.find((page) => page.path === path)!.title.length).toBeLessThanOrEqual(60);
      expect(PAGES.find((page) => page.path === path)!.description.length).toBeLessThanOrEqual(155);
    }
  });

  // Vitest empties a style sheet that it imports, so the build runs this on the real ones, and here we see that it stops.
  it("takes the tokens and fonts of the app, and refuses a colour or a token of its own", () => {
    const app = '@font-face { src: url("./fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2"); }\n@font-face { src: url("./fonts/a.woff2"); }\n:root {\n  --ink: white; --s-1: 4px;\n}\n.button { margin: 0; }\n/* Fields. */\n.later { margin: 0; }';
    const css = styles(app, "p { color: var(--ink); margin: var(--s-1); }");
    expect(css).not.toContain("@font-face");
    expect(fontsOf(app)).toMatch(/url\("\/docs\/fonts\/atkinson[\s\S]*url\("\/docs\/fonts\/a\.woff2"\)/);
    expect(() => fontsOf(app.replace("atkinson", "other"))).toThrow("main font");
    expect(css).toContain(".button {");
    expect(css).not.toContain(".later");
    expect(styles(app, "/* A note of ours. */ p { margin: 0; }")).not.toContain("/*");
    expect(() => styles(app, "p { color: #fff; }")).toThrow("colour of its own");
    expect(() => styles(app, "p { color: var(--gone); }")).toThrow("--gone");
  });
});
