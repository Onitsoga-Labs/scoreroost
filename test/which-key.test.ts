import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { type Actor, type App, PREFIX, addKey, hashOfKey, keysOf, revokeKey, rotateKey } from "../worker/apps";
import { GUIDE, guide } from "../worker/guide";
import { addPublicKey, sealGuest, sealPlayer } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { ALL_CALLS, alwaysOf, keyOfCall } from "../worker/reference";
import { CALLS, READS, SECRET_KINDS, callsFor, callsOf, needsKey } from "../worker/which-key";
import { PAGES } from "../scripts/site";
import { SITE, Person, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";
import { limitRows } from "./room";

/* What a secret key may do: full, only send, or only read. The list is CALLS in worker/which-key.ts, and the gate is in worker/v1.ts. */

/** Every call for a secret key, by the keys with fewer rights that open it. Written out by hand: a new call fails here until somebody decided. */
const SEND = ["POST /v1/events", "POST /v1/events/batch", "POST /v1/players/:id/feedback", "POST /v1/player-tokens", "POST /v1/runs", "POST /v1/opens", "POST /v1/cards", "POST /v1/check", "POST /v1/players/:id/referral", "POST /v1/played-together", "POST /v1/players/:id/names/report",
  "POST /v1/players/:id/creations", "PUT /v1/players/:id/creations/:code", ...["hidden", "play", "like", "report"].map((what) => `POST /v1/players/:id/creations/:code/${what}`),
  "POST /v1/rooms", "POST /v1/rooms/:room/private", "DELETE /v1/rooms/:room", "PUT /v1/players/:id/stand-ins/:kind", "DELETE /v1/players/:id/stand-ins/:kind",
  "POST /v1/module-rooms", "POST /v1/module-rooms/:key/tickets", "POST /v1/module-rooms/:key/tickets/take-back", "DELETE /v1/module-rooms/:key",
];
const READ = [
  "GET /v1/boards", "GET /v1/boards/:board/view", "GET /v1/boards/:board/top", "GET /v1/boards/:board/buckets", "GET /v1/boards/:board/periods", "GET /v1/boards/:board/unusual", "POST /v1/boards/:board/among", "GET /v1/boards/:board/teams",
  "GET /v1/teams", "GET /v1/teams/:team",
  "GET /v1/players/:id", "GET /v1/players/:id/feedback", "GET /v1/players/:id/saves", "GET /v1/players/:id/saves/:slot", "GET /v1/players/:id/purchases", "GET /v1/players/:id/config", "GET /v1/players/:id/progress", "GET /v1/players/:id/places", "GET /v1/players/:id/points", "GET /v1/players/:id/leagues/:league",
  "GET /v1/news",
  "GET /v1/push/stats",
  "GET /v1/segments", "GET /v1/segments/:segment/players", "GET /v1/setup", "GET /v1/catalog", "GET /v1/profile", "GET /v1/counters", "GET /v1/trials", "GET /v1/stats",
  "GET /v1/items", "GET /v1/players/:id/items", "GET /v1/players/:id/items/log", "GET /v1/gift-codes",
  "GET /v1/players/:id/groups", "GET /v1/boards/:board/groups/:group", "POST /v1/player-cards",
  "GET /v1/crashes", "GET /v1/crashes/:crash", "GET /v1/experiments",
  "GET /v1/creations", "GET /v1/creations/:code", "GET /v1/players/:id/creations",
  "GET /v1/rooms", "GET /v1/players/:id/ratings", "GET /v1/rules-module",
  "GET /v1/tournaments", "GET /v1/tournaments/:id",
  "GET /v1/stand-ins/:kind",
];
const BOTH = ["POST /v1/receipts"];
const FULL = [
  "PUT /v1/crashes/:crash",
  "POST /v1/import", "POST /v1/import/progress", "POST /v1/boards", "POST /v1/setup", "PUT /v1/profile", "POST /v1/simulate", "POST /v1/clock", "POST /v1/clock/reset", "POST /v1/segments/count",
  "PUT /v1/teams/:team", "DELETE /v1/teams/:team", "PUT /v1/teams/:team/members/:player", "DELETE /v1/teams/:team/members/:player",
  "PUT /v1/players/:id", "DELETE /v1/players/:id", "DELETE /v1/players/:id/entries", "DELETE /v1/players/:id/feedback/:feedback", "PUT /v1/players/:id/saves/:slot", "DELETE /v1/players/:id/saves/:slot", "POST /v1/players/:id/purchases",
  "POST /v1/players/:id/merge", "POST /v1/players/:id/move-code", "POST /v1/move-code", "POST /v1/players/:id/passkey-options", "POST /v1/players/:id/passkeys", "POST /v1/passkey-options", "POST /v1/passkeys", "DELETE /v1/players/:id/passkeys/:passkey", "POST /v1/sign-in", "POST /v1/players/:id/sign-ins", "DELETE /v1/players/:id/sign-ins/:signIn", "DELETE /v1/players/:id/steam",
  "PUT /v1/players/:id/hidden", "PUT /v1/players/:id/restricted", "POST /v1/players/:id/end-secrets", "PUT /v1/players/:id/studio", "PUT /v1/players/:id/segments",
  "POST /v1/players/:id/goals/:goal", "DELETE /v1/players/:id/goals/:goal", "POST /v1/players/:id/points", "POST /v1/players/:id/streaks", "POST /v1/players/:id/counters", "POST /v1/counters",
  // Who is friends with whom: no key with fewer rights reads a list, or a board that names the friends.
  "GET /v1/players/:id/friends", "PUT /v1/players/:id/friends", "POST /v1/players/:id/friends", "POST /v1/players/:id/friend-code", "PUT /v1/players/:id/friends/:other", "DELETE /v1/players/:id/friends/:other", "GET /v1/boards/:board/friends",
  // The same for invites and links, whose codes let somebody in.
  "GET /v1/players/:id/invites", "PUT /v1/players/:id/invites/:other", "POST /v1/players/:id/invites/:other/accept", "DELETE /v1/players/:id/invites/:other",
  "GET /v1/players/:id/invite-links", "POST /v1/players/:id/invite-links", "POST /v1/players/:id/invite-links/use", "DELETE /v1/players/:id/invite-links/:code", "PUT /v1/players/:id/groups",
  // Texts of strangers, and a yes that puts a score on a board.
  "GET /v1/proofs", "GET /v1/proofs/:id", "POST /v1/proofs/:id",
  // What a player owns has a price, and a code gives something to whoever has it.
  "POST /v1/players/:id/items", "POST /v1/players/:id/items/buy", "POST /v1/players/:id/items/use", "PUT /v1/players/:id/worn/:slot", "PUT /v1/players/:id/worn", "POST /v1/players/:id/redeem", "PUT /v1/gift-codes/:batch", "POST /v1/gift-codes/:batch/codes", "DELETE /v1/gift-codes/:batch",
  // What one player was sent, and what every player reads.
  "GET /v1/players/:id/push", "PUT /v1/players/:id/push", "PUT /v1/players/:id/push/devices", "DELETE /v1/players/:id/push/devices/:device", "POST /v1/push/test",
  "GET /v1/players/:id/messages", "POST /v1/players/:id/messages/read", "DELETE /v1/players/:id/messages/:message", "POST /v1/players/:id/messages/:message/take", "POST /v1/players/:id/news/:news/take",
  "POST /v1/messages", "POST /v1/news", "PUT /v1/news/:news", "DELETE /v1/news/:news", "POST /v1/feedback/:feedback/answer",
  // What takes something from a player, and a decision about what others see.
  "DELETE /v1/players/:id/creations/:code", "POST /v1/players/:id/creations/stop", "POST /v1/creations/:code/decision",
  // What players did together, and a result that moves their ratings.
  "GET /v1/rooms/:room", "POST /v1/rooms/:room/result",
  // What the developer's own module says, which can name players.
  "POST /v1/module-rooms/:key/ask",
  // Whom every player can play against.
  "PUT /v1/stand-ins/:kind/:name", "DELETE /v1/stand-ins/:kind/:name",
  // What leads to a prize, and what takes a player out.
  "PUT /v1/tournaments/:id/players/:player", "DELETE /v1/tournaments/:id/players/:player", "POST /v1/tournaments/:id/matches/:match", "DELETE /v1/tournaments/:id",
  "PUT /v1/rules-module", "DELETE /v1/rules-module", "GET /v1/webhooks", "POST /v1/webhooks", "DELETE /v1/webhooks/:id", "POST /v1/webhooks/:id/new-secret", "POST /v1/webhooks/send-again", "POST /v1/webhooks/:id/test",
];
const opened = { full: [...SEND, ...READ, ...BOTH, ...FULL], send: [...SEND, ...BOTH], read: [...READ, ...BOTH] };
const WHY = { full: "", send: "key_only_sends", read: "key_only_reads" };

const actor: Actor = { user: "owner of which", workspace: "which", role: "owner" };
let app: App;
const keys = {} as Record<(typeof SECRET_KINDS)[number], string>;
const ask = async (key: string, method: string, path: string, body?: unknown) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": randomBytes(9).toString("hex") }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};
const uses = (of: App) => runInDurableObject(appObject(env, of), ({ store }) => store.all<{ key: string; reads: number; writes: number; refused: number }>("SELECT key, reads, writes, refused FROM key_day ORDER BY key"));

beforeAll(async () => {
  await madeStudio("which");
  ({ app, secret: keys.full } = await liveApp(actor));
  keys.send = await secretFor(actor, app, "send");
  keys.read = await secretFor(actor, app, "read");
  expect((await ask(keys.full, "POST", "/setup", { boards: [{ key: "best", title: "Best", mode: "best" }] })).body.saved).toBe(true);
});

describe("the kinds of a secret key", () => {
  it("are decided for every call", () => {
    const real = Object.entries(CALLS).filter(([, { by }]) => by.includes("secret"));
    expect(real.map(([call]) => call).sort()).toEqual([...opened.full].sort());
    for (const kind of ["send", "read"] as const) expect(real.filter(([, { kinds }]) => kinds?.includes(kind)).map(([call]) => call).sort()).toEqual([...opened[kind]].sort());
    // No other key has kinds.
    expect(Object.values(CALLS).filter(({ by, kinds }) => kinds && !by.includes("secret"))).toEqual([]);
  });

  it("hold at the gate, for every call", async () => {
    for (const kind of SECRET_KINDS)
      for (const call of opened.full) {
        const [method, path] = call.split(" ") as [string, string];
        // An empty body does nothing. Only the reset of a clock takes none, and a live app has no such clock.
        const { status, body } = await ask(keys[kind], method, path.slice("/v1".length).replace(/:\w+/g, "nothing"), method === "GET" || method === "DELETE" ? undefined : {});
        if (opened[kind].includes(call)) expect([kind, call, Object.values(WHY).includes(body?.error)]).toEqual([kind, call, false]);
        else expect([kind, call, status, body]).toEqual([kind, call, 403, { error: WHY[kind], message: REASONS[WHY[kind] as "key_only_sends"] }]);
      }
    // The other gate, and an address that is not there, stay as they were.
    for (const kind of SECRET_KINDS) expect((await ask(keys[kind], "GET", "/nothing")).body.error).toBe("not_found");
    expect((await worker(`${SITE}/v1/webhooks`, { method: "HEAD", headers: { Authorization: `Bearer ${keys.read}` } })).status).toBe(403);
  });

  it("are the only ones: no other key opens such a call", async () => {
    const { key } = (await addPublicKey(env.DB, actor, app, { name: "page", origins: [] })) as { key: string };
    const others = [key, sealPlayer(app.id, "u_other", 60).token, sealGuest(app.id, "u_other")];
    for (const call of opened.full) {
      const [method, path] = call.split(" ") as [string, string];
      for (const other of others) expect([call, other.slice(0, 5), await ask(other, method, path.slice("/v1".length).replace(/:\w+/g, "nothing"), method === "GET" || method === "DELETE" ? undefined : {})]).toMatchObject([call, other.slice(0, 5), { status: 401, body: { error: "bad_key" } }]);
    }
  });

  it("say what a key for sending still sees and changes of a player whose id it knows", async () => {
    const setup = { names: true, streaks: [{ key: "days", title: "Days", on: "go" }] };
    expect((await ask(keys.full, "POST", "/setup", setup)).body.saved).toBe(true);
    const event = (more: object) => ({ player: "u_named", occurred_at: new Date().toISOString(), actions: [{ name: "go" }], ...more });
    expect((await ask(keys.full, "POST", "/events", event({ name: "Bluebird" }))).body.name).toMatchObject({ result: "set" });
    expect((await ask(keys.send, "POST", "/events", event({ name: null }))).body).toMatchObject({ name: { result: "removed" }, streaks: [{ streak: "days", run: 1 }] });
    for (const text of [guide("key", SITE), renderToStaticMarkup(PAGES.find(({ path }) => path === "/docs")!.body)]) expect(text).toMatch(/change or remove the look and the public name with an event/);
    expect((await ask(keys.full, "POST", "/setup", { names: false, streaks: [{ ...setup.streaks[0], off: true }] })).body.saved).toBe(true);
  });

  it("let a game server send, and a dashboard read what it sent", async () => {
    const sent = { player: "u_1", occurred_at: new Date().toISOString(), scores: [{ board: "best", score: 7 }] };
    expect((await ask(keys.read, "POST", "/events", sent)).status).toBe(403);
    expect((await ask(keys.full, "GET", "/players/u_1")).status).toBe(404);
    expect((await ask(keys.send, "POST", "/events", sent)).body.scores).toMatchObject([{ result: "counted" }]);
    expect((await ask(keys.send, "GET", "/boards/best/top")).body).not.toHaveProperty("list");
    expect((await ask(keys.send, "DELETE", `/players/u_1?occurred_at=${sent.occurred_at}`)).status).toBe(403);
    expect((await ask(keys.read, "GET", "/boards/best/top")).body.list).toMatchObject([{ player: "u_1", score: 7 }]);
    expect((await ask(keys.read, "GET", "/players/u_1")).status).toBe(200);
  });

  it("count a refused call for its own key, unless the day is full", async () => {
    const made = await liveApp(actor, { name: "Counted" });
    const key = await secretFor(actor, made.app, "read");
    expect((await ask(key, "GET", "/boards")).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await ask(key, "POST", "/events", {})).status).toBe(403);
    await vi.waitFor(async () => expect(await uses(made.app)).toEqual([{ key: key.slice(0, PREFIX), reads: 1, writes: 0, refused: 2 }]));
    await limitRows(made.app.id, 0);
    expect((await ask(key, "POST", "/events", {})).body.error).toBe("key_only_reads"); // Not that it can come back tomorrow.
    await limitRows(made.app.id, 1e6);
    expect((await ask(key, "POST", "/events", {})).status).toBe(403);
    await vi.waitFor(async () => expect((await uses(made.app))[0]!.refused).toBe(3));
  });

  it("stay when a key is rotated, and cannot be raised", async () => {
    const made = await liveApp(actor, { name: "Turned" });
    const [old, next] = [await secretFor(actor, made.app, "read"), `sr_sk_${randomBytes(32).toString("base64url")}`];
    const same = { name: "read", prefix: old.slice(0, PREFIX), hash: hashOfKey(old) };
    // The same key again, as a full one: the first one stays.
    expect(await addKey(env.DB, actor, made.app, { ...same, kind: "full" })).toEqual({ name: "read", prefix: same.prefix, kind: "read", fresh: false });
    expect(await rotateKey(env.DB, actor, made.app, { name: "read", prefix: same.prefix, new_prefix: next.slice(0, PREFIX), hash: hashOfKey(next), overlap: true })).toMatchObject({ fresh: true });
    for (const key of [old, next]) expect((await ask(key, "POST", "/events", {})).body.error).toBe("key_only_reads");
    expect((await keysOf(env.DB, made.app)).map(({ name, kind }) => [name, kind])).toEqual([["server", "full"], ["read", "read"], ["read", "read"]]);
    // Stopped, it does not come back with more.
    await revokeKey(env.DB, actor, made.app, { name: "read", prefix: next.slice(0, PREFIX) });
    expect(await addKey(env.DB, actor, made.app, { name: "read", prefix: next.slice(0, PREFIX), hash: hashOfKey(next), kind: "full" })).toBe("used_before");
    await expect(env.DB.prepare("UPDATE api_key SET kind = 'all' WHERE app = ?").bind(made.app.id).run()).rejects.toThrow("CHECK");
  });

  it("are chosen on the page of the keys, and are in the changes", async () => {
    const ann = new Person("ann-keys@scoreroost.test");
    await ann.signIn();
    const { user } = (await env.DB.prepare('SELECT id AS user FROM "user" WHERE email = ?').bind(ann.email).first<{ user: string }>())!;
    const who = await studioOf(env.DB, user);
    const made = await liveApp(who);
    const at = `/api/apps/${made.app.id}`;
    const add = async (more: object) => {
      const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
      return { key, res: await ann.post(`${at}/keys`, { name: "new", prefix: key.slice(0, PREFIX), hash: hashOfKey(key), ...more }) };
    };
    for (const kind of ["send", "read"] as const) expect(await (await add({ kind })).res.json()).toMatchObject({ name: "new", kind });
    const plain = await add({});
    expect(await plain.res.json()).toMatchObject({ kind: "full" });
    expect((await ask(plain.key, "GET", "/webhooks")).status).toBe(200);
    for (const kind of ["all", "", null, ["full"]]) expect((await add({ kind })).res.status).toBe(400);
    expect(((await (await ann.open(at)).json()) as any).keys.map(({ kind }: any) => kind)).toEqual(["full", "send", "read", "full"]);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'key.%' ORDER BY id").bind(made.app.id).all();
    expect(results.map(({ what }) => what)).toEqual(["key.add full", "key.add send", "key.add read", "key.add full"]);
  });
});

describe("the docs", () => {
  it("say of each call which key it needs, from the one list", () => {
    const by = (kind: "send" | "read") => ALL_CALLS.filter((call) => call.by.includes("secret") && !alwaysOf(call).includes(WHY[kind] as "key_only_sends")).map(({ method, path }) => `${method} ${path}`);
    for (const kind of ["send", "read"] as const) expect(by(kind).sort()).toEqual([...opened[kind]].sort());
    expect(keyOfCall({ method: "POST", path: "/v1/events" })).toBe("a secret key for sending, or a full one");
    expect(keyOfCall({ method: "GET", path: "/v1/webhooks" })).toBe("a full secret key");
    expect(callsFor("read")).toBe("`POST /v1/boards/:board/among`, `POST /v1/receipts` and `POST /v1/player-cards`");
    const page = renderToStaticMarkup(PAGES.find(({ path }) => path === "/docs/reference")!.body);
    expect(page).toContain("Needs a secret key for reading, or a full one.");
  });

  it("say it under each sample too, and read every call in one", () => {
    const samples = Object.keys(GUIDE).flatMap((topic) => [...guide(topic as keyof typeof GUIDE, SITE).matchAll(/^```\w+\n([\s\S]*?)^```\n\n(.*)/gm)].map(([, code, after]) => ({ topic, code: code!, after })));
    const withKey = samples.filter(({ code }) => code.includes("SCOREROOST_KEY"));
    expect(withKey.length).toBeGreaterThan(40);
    for (const { topic, code, after } of withKey) {
      expect([topic, after]).toEqual([topic, needsKey(code)]);
      // One sample has its address in a name of its own, so it says a full key, which it needs.
      if (topic !== "no_server") expect(callsOf(code).filter((call) => !(call in CALLS)), code).toEqual([]);
      if (topic !== "no_server") expect(callsOf(code).length, code).toBeGreaterThan(0);
    }
    const of = (topic: string) => withKey.filter((one) => one.topic === topic).map(({ code }) => callsOf(code));
    expect(of("events")).toEqual([["POST /v1/events"], ["GET /v1/boards/:board/view"], ["DELETE /v1/players/:id"], ["POST /v1/events/batch"]]);
    expect(of("setup_file")).toEqual([["GET /v1/setup"], ["POST /v1/setup", "POST /v1/setup"]]);
    expect(of("saves")).toEqual([["GET /v1/players/:id/saves/:slot", "PUT /v1/players/:id/saves/:slot"]]);
    expect(of("items")).toEqual([["POST /v1/players/:id/items/buy", "POST /v1/players/:id/items", "GET /v1/players/:id/items"]]);
    expect(of("gift_codes")).toEqual([["PUT /v1/gift-codes/:batch"], ["PUT /v1/gift-codes/:batch", "POST /v1/gift-codes/:batch/codes"], ["POST /v1/players/:id/redeem"]]);
    expect(of("purchases")).toEqual([["POST /v1/players/:id/purchases"]]);
    expect(of("messages")).toEqual([["POST /v1/messages"], ["POST /v1/news"], ["POST /v1/feedback/:feedback/answer"], ["GET /v1/players/:id/messages", "POST /v1/players/:id/messages/read", "POST /v1/players/:id/messages/:message/take", "DELETE /v1/players/:id/messages/:message"]]);
    expect(of("online")).toEqual([["PUT /v1/players/:id/friends", "POST /v1/player-tokens"]]);
    expect(of("friends")).toEqual([["POST /v1/players/:id/friend-code", "POST /v1/players/:id/friends", "PUT /v1/players/:id/friends/:other", "PUT /v1/players/:id/friends/:other", "DELETE /v1/players/:id/friends/:other", "PUT /v1/players/:id/friends", "GET /v1/players/:id/friends", "GET /v1/boards/:board/friends"]]);
    expect(of("invites")).toEqual([
      ["PUT /v1/players/:id/invites/:other", "GET /v1/players/:id/invites", "POST /v1/players/:id/invites/:other/accept", "DELETE /v1/players/:id/invites/:other", "PUT /v1/players/:id/friends"],
      ["POST /v1/players/:id/invite-links", "GET /v1/players/:id/invite-links", "POST /v1/players/:id/invite-links/use", "DELETE /v1/players/:id/invite-links/:code"],
    ]);
    expect(of("groups")).toEqual([["PUT /v1/players/:id/groups", "PUT /v1/players/:id/groups", "GET /v1/players/:id/groups", "GET /v1/boards/:board/groups/:group"]]);
    expect(of("player_cards")).toEqual([["POST /v1/player-cards", "POST /v1/played-together"]]);
    expect(needsKey('fetch("https://a.example/v1/boards")')).toBeNull();
  });
});

it("knows the calls that only read, which stop before results do", () => {
  const [reads, others] = [true, false].map((is) => Object.keys(CALLS).filter((name) => READS.has(CALLS[name]!) === is));
  for (const name of reads!) expect(CALLS[name], name).not.toMatchObject({ writes: true });
  expect(reads!.filter((name) => CALLS[name]!.takes || CALLS[name]!.right || name.endsWith("/connect"))).toEqual([]);
  expect(reads!.filter((name) => !name.startsWith("GET "))).toEqual(["POST /v1/boards/:board/among", "POST /v1/player-cards", "POST /v1/public/:key/player-cards"]);
  // A GET that goes on is a right of a player or an open connection.
  expect(others!.filter((name) => name.startsWith("GET ") && !CALLS[name]!.right && !name.endsWith("/connect"))).toEqual([]);
  for (const name of ["GET /v1/boards/:board/top", "GET /v1/players/:id/places", "GET /v1/setup", "GET /v1/public/:key/boards/:board/top"]) expect(reads, name).toContain(name);
  for (const name of ["POST /v1/events", "POST /v1/module-rooms/:key/ask", "POST /v1/player-tokens", "POST /v1/check", "GET /v1/players/:id/saves"]) expect(others, name).toContain(name);
});
