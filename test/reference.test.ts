import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { PAGES, build, check, fontsOf, styles } from "../scripts/site";
import { START, TOOLS, guides, startEvent } from "../site/guides";
import { jsonOf } from "../site/reference";
import { MOST_RUNS } from "../worker/app-object/custom";
import { MOST_PASSKEYS } from "../worker/app-object/passkey";
import { MOST_JOINS, MOST_SIGN_INS, ONLINE, PROOFS } from "../worker/numbers";
import { MOST_ACTIONS } from "../worker/app-object/simulate";
import { AppObject, appObject } from "../worker/app-object";
import { queue } from "../worker/app-object/outbox";
import { saveSetup } from "../worker/app-object/setup";
import { type Actor, type App, PREFIX, addKey, createApp, createTestApp, hashOfKey } from "../worker/apps";
import { APP_TABLES } from "../worker/end-dates";
import { CANNOT, CONDITION_NAMES, EFFECTS, guide } from "../worker/guide";
import { addPublicKey, sealNonce, sealSteamKey } from "../worker/public-keys";
import { solve } from "../worker/puzzle";
import { savePlayClient } from "../worker/sign-in-ids";
import { forgetRefusals } from "../worker/steam";
import { publicReads } from "../worker/public";
import { type Reason, statusOf } from "../worker/reasons";
import { ALL_CALLS, type Call, EXAMPLE_BOARDS, EXAMPLE_MESSAGE, EXAMPLE_NOW, EXAMPLE_OPENS, EXAMPLE_WEBHOOK, LIMITS, APP, SITE, alwaysOf } from "../worker/reference";
import { NAMES, WEBHOOK_EVENTS, boardPart, origins, setup as setupSchema } from "../worker/schemas";
import { TEMPLATES } from "../worker/templates";
import { v1 } from "../worker/v1";
import { CALLS, refuse, topPart } from "../worker/wire";
import { authenticator } from "./authenticator";
import { liveApp, madeStudio, secretFor, worker } from "./agent";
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
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 204 }));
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

/** An app with online status, and two friends of whom the first shows themself. */
async function onlineApp(workspace: string) {
  const made = await newApp(workspace);
  expect((await send(made, "POST", "/v1/setup", { friends: "open", online: true })).status).toBe(200);
  for (const id of ["u_1", "u_2"]) expect((await sendEvent(made, { player: id, occurred_at: EXAMPLE_NOW, actions: [{ name: "go" }] })).status).toBe(200);
  expect((await send(made, "PUT", "/v1/players/u_1/friends/u_2", { as: "friend", agreed: true })).status).toBe(200);
  expect((await send(made, "PUT", "/v1/players/u_1/friends", { show_online: true })).status).toBe(200);
  return { ...made, token: async (player: string) => (await send(made, "POST", "/v1/player-tokens", { player })).body.token as string };
}

/** The same app with a public key too, for the sign-ins. */
const signInApp = async (made: Made): Promise<Made> => ({ ...made, key: ((await addPublicKey(env.DB, actor(made.app.workspace), made.app, { name: "game", origins: [] })) as { key: string }).key });
const nonceOf = async ({ key }: Made, provider = "google") => (await ask(`/v1/public/${key}/sign-in/start`, { method: "POST", body: JSON.stringify({ provider }) })).body.nonce as string;

/** A call as the reference writes it, with the keys of a real app. */
function request(call: Call, { key, secret }: Made, token = "", more: Record<string, string> = {}, base?: string) {
  const { params = {}, query = {}, headers = {}, body } = call.example;
  const path = call.path.replace(/:(\w+)/g, (_, name) => (name === "key" ? key : params[name]!));
  const search = new URLSearchParams(Object.entries(query).map(([name, value]) => [name, String(value)])).toString();
  const bearer = call.by.includes("secret") ? secret : call.by.includes("player") || call.by.includes("guest") ? token : null;
  return ask(`${path}${search && `?${search}`}`, {
    method: call.method,
    headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), ...headers, ...more },
    body: body && JSON.stringify(body),
  }, base);
}

/** One request with a secret key. */
const send = ({ secret }: Made, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  ask(path, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
let keys = 0;
const sendEvent = (made: Made, body: unknown) => send(made, "POST", "/v1/events", body, { "Idempotency-Key": `event-${++keys}` });
const of = (board: string, more: object = {}, player = "u_2", occurred_at = EXAMPLE_NOW) => ({ player, occurred_at, scores: [{ board, score: 1, ...more }] });

/** What is new in each run is compared by its form. */
const FORMS: Record<string, RegExp> = { run: /^[A-Za-z0-9_-]{24}$/, code: /^[A-HJ-NP-Z2-9]{8}(..)?$/, id: /^[A-Za-z0-9_-]{16}$/, secret: /^sr_(wh|ps)_[A-Za-z0-9_-]{43,}$/, handle: /^[A-Za-z0-9_-]{12}$/, label: /^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d$/, token: /^sr_pt_[A-Za-z0-9_-]{40,}$/, next: /^[A-Za-z0-9_.-]{5,200}$/, receipt: /^sr_rc_[A-Za-z0-9_-]{100,}$/ };
const shape = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(shape);
  // The address of a card holds a sealed text. It starts at our own address, which a test sets.
  if (typeof value === "string" && value.endsWith("/card/...")) return expect.stringMatching(/^https:\/\/[^/]+\/card\/[A-Za-z0-9_-]{100,}$/);
  // So does the address of a drawing, and of a page of the docs.
  if (typeof value === "string" && (value.startsWith(`${SITE}/icons/`) || value.startsWith(`${APP}/docs/`))) return value.replace(/^https:\/\/[^/]+/, env.AUTH_ORIGIN);
  if (typeof value === "string" && value.endsWith("...")) return expect.any(String);
  if (!value || typeof value !== "object") return value;
  // An `id` with a dot is a domain, or one that is cut short: not the id of a webhook.
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, FORMS[name] && typeof inner === "string" && !(name === "id" && inner.includes(".")) && !(name === "label" && inner === "Quillon") ? expect.stringMatching(FORMS[name]) : shape(inner)]));
};

describe("the reference", () => {
  it("has examples that are what the API answers, one after the other on a new app", async () => {
    const made = await newApp("examples");
    let [token, receipt, webhook, code] = ["", "", "", ""];
    let testing: Made | undefined;
    let arcade: Made | undefined;
    let signing: Made | undefined;
    let [guest, chooser, run, written, mate, friend, joined] = ["", "", "", "", "", "", ""];
    const device = authenticator();
    let options: any;
    for (const call of ALL_CALLS) {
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
      if (call.id === "public-online") {
        expect([call.id, await ask(`/v1/public/${(await onlineApp("count")).key}/online`)]).toEqual([call.id, { status: 200, body: call.example.answer }]);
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
    for (const app of [made, broke]) expect((await send(app, "POST", "/v1/boards", { boards: BOARDS })).status).toBe(200);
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
    const usedUp = async (column: "rows_written" | "open_calls" | "open_social" | "open_saves" | "open_friends" | "open_taken" | "saves" | "friends" | "open_players", go: () => ReturnType<typeof ask>, { app } = games) => {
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
    const busy = async (name: "LIMIT_OPEN" | "LIMIT_VISITOR" | "LIMIT_PLAYER", go: () => ReturnType<typeof ask>) => {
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
    const tries: Record<string, Tries> = {
      "save-setup": {
        bad_request: () => setUp({ nothing: true }),
        too_many_boards: () => setUp({ boards: Array.from({ length: LIMITS.boards }, (_, i) => ({ key: `more-${i}`, title: "More", mode: "best" })) }),
        board_in_use: () => setUp({ boards: [{ key: "all", title: "all", mode: "first" }] }),
        // Two are saved already, so five more are one set too many, although one request holds them.
        too_many_rules: () => setUp({ currencies: Array.from({ length: 5 }, (_, i) => ({ key: `more-${i}`, title: "More" })) }),
        setup_in_use: () => setUp({ currencies: [{ key: "held", title: "Held", levels: { first: 10 } }] }),
        unknown_picture: () => setUp({ streaks: [{ key: "drawn", title: "Drawn", on: "go", banner: "picture:AAAAAAAAAAAAAAAA" }] }),
        unknown_currency: () => setUp({ goals: [goal("a", { gives: [{ currency: "nope", amount: 1 }] })] }),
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
        config_too_large: () => setUp({ config: ["a", "b", "c", "d", "e"].map((key) => ({ key, value: "x".repeat(4000) })) }),
      },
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
      },
      "player-token": { bad_request: () => send(made, "POST", "/v1/player-tokens", {}) },
      "public-top": { ...read("top", open), slow_down: () => full("all/top?limit=7") },
      "public-view": { ...read("view", open), slow_down: () => full("all/view"), bad_player_token: () => open("all/view", { Authorization: "Bearer sr_pt_nothing" }) },
      "public-buckets": { ...read("buckets", open), slow_down: () => full("all/buckets"), no_buckets: () => open("plain/buckets") },
      "get-player": { bad_request: () => send(made, "GET", "/v1/players/a%20b"), no_player: () => send(made, "GET", "/v1/players/nobody") },
      "get-places": { bad_request: () => send(made, "GET", "/v1/players/a%20b/places"), no_player: () => send(made, "GET", "/v1/players/nobody/places") },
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
      },
      "delete-player": {
        bad_request: () => send(made, "DELETE", "/v1/players/u_1"),
        over_budget: () => send(broke, "DELETE", `/v1/players/nobody?occurred_at=${EXAMPLE_NOW}`),
        newer_player: () => send(made, "DELETE", `/v1/players/u_1?occurred_at=${LONG_AGO}`),
      },
      "make-card": {
        bad_request: () => send(made, "POST", "/v1/cards", {}),
        unknown_board: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "nope" }),
        bad_period: () => send(made, "POST", "/v1/cards", { player: "u_1", board: "all", period: "2026-12-22" }),
        no_entry: () => send(made, "POST", "/v1/cards", { player: "nobody", board: "all" }),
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
      "list-friends": { bad_request: () => pal("GET", "/friends?list=all"), no_player: () => pal("GET", "/friends", undefined, "nobody") },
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
    const restricted: Tries = {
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
      "join-team": kept(teams, () => "u_3", () => team("other/members/u_3")),
    };
    for (const [id, go] of Object.entries(restricted)) tries[id] = { ...tries[id], player_restricted: go };

    const [sends, reads] = [await secretFor(actor("refusals"), made.app, "send"), await secretFor(actor("refusals"), made.app, "read")];
    const LIMITED = [env.LIMIT_PLAYER, env.LIMIT_OPEN, env.LIMIT_VISITOR];
    onTestFinished(() => LIMITED.forEach((limit) => vi.spyOn(limit, "limit").mockRestore()));
    for (const call of ALL_CALLS) {
      if (call.lines) continue; // test/copies.test.ts
      expect([call.id, !!call.right]).toEqual([call.id, !!CALLS[`${call.method} ${call.path}`]!.right]);
      if (call.right === true) expect([call.id, (await request(call, stopped)).body?.error]).not.toEqual([call.id, "suspended"]);
      const open = call.by.includes("public") || call.by.includes("guest");
      const shared: Tries = {
        https_required: () => request(call, made, "", {}, "http://scoreroost.test"),
        ...(call.right !== true && { suspended: () => request(call.right ? { ...call, example: { ...call.example, body: call.id === "set-look" || "name" in call.example.body! ? call.example.body : "as" in call.example.body! ? { as: "friend" } : "takes_requests" in call.example.body! || "takes_followers" in call.example.body! ? call.example.body : "from" in call.example.body! ? { from: "nobody" } : { on: !["restrict-player", "guest-hidden"].includes(call.id) } } } : call, stopped) }),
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
      if (call.maxKb) {
        const body = (bytes: number) =>
          open ? gameCall(call.path.slice("/v1/public/:key".length).replace(":slot", "main").replace(":other", "AAAAAAAAAAAA"), "x".repeat(bytes), player.secret, {}, call.method) : send(made, call.method, call.path.replace(/:(\w+)/g, (_, name) => call.example.params![name]!), "x".repeat(bytes));
        shared.too_large = () => body(call.maxKb! * 1024 + 1);
        // What is no JSON is read as a picture there.
        expect([call.id, (await body(call.maxKb * 1024)).body.error]).toEqual([call.id, call.id === "check" ? "not_a_picture" : "bad_request"]);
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
  }, 90_000); // It asks for every refusal of every call, and a busy machine needs more than the usual time.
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
  const raw = import.meta.glob<string>("../wrangler.jsonc", { query: "?raw", import: "default", eager: true })["../wrangler.jsonc"]!;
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

  it("has the rate limits and the addresses of wrangler.jsonc, and the other values of the code", () => {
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
    expect(startEvent()).toContain('"occurred_at":"\'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"\'"');
  });

  it("names the tools of the MCP server, and no other", () => {
    const source = import.meta.glob<string>("../worker/mcp.ts", { query: "?raw", import: "default", eager: true })["../worker/mcp.ts"]!;
    // test/mcp.test.ts holds the same names against what the server lists.
    expect([...source.matchAll(/^\s+tool\(\s+"(\w+)",/gm)].map(([, name]) => name)).toEqual(Object.keys(TOOLS));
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
    const pages = { templates: "/docs/templates", rules: "/docs/rules", leagues: "/docs/leagues", simulator: "/docs/simulator", setup_file: "/docs/setup-file", studio: "/docs/studio", sign_in: "/docs/sign-in", player_accounts: "/docs/player-accounts" } as const;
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
      if (path !== pages.sign_in && path !== pages.player_accounts) expect(words(html(path)), path).not.toMatch(/e-?mail/i); // That one says that we keep no address.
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
