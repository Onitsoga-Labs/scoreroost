import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { saveRule } from "../worker/app-object/setup";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { takePurchase } from "../worker/calls/purchases";
import { forgetGoogleTokens } from "../worker/google-token";
import { sealSignedIn } from "../worker/public-keys";
import { judge } from "../worker/guard";
import { newsFromApple } from "../worker/refunds";
import { renderToStaticMarkup } from "react-dom/server";
import { sample } from "../site/layout";
import { purchases } from "../site/purchases";
import { Agent, Person, SITE, countingLimit, liveApp, madeStudio, saidBy, api, secretFor, studioOf, worker } from "./agent";
import { madeChain } from "./apple";
import { askedOfGoogle, giveGoogleKey, google } from "./google";
import { appNow, limitRows } from "./room";

/* Purchases through the API: worker/calls/purchases.ts. Apple's certificates and Google's answers are made up here, and nobody asked the real ones. */

/** A whole setup of the part, as a developer keeps it in a file. */
const SETUP = {
  currencies: [{ key: "gems", title: "Gems", most: 1000 }],
  products: [
    { key: "gems-100", title: "100 gems", kind: "once", apple: "com.example.game.gems100", google: "gems_100", gives: [{ currency: "gems", amount: 100 }] },
    { key: "gems-500", title: "500 gems", kind: "once", apple: "com.example.game.gems500", gives: [{ currency: "gems", amount: 500 }] },
  ],
  purchases: { apple: ["com.example.game"], google: "com.example.game", from: "everyone" },
};
type Made = { app: App; secret: string; key: string };
type Answer = { status: number; body: any; wait: string | null };

let logged: string[] = [];
beforeEach(() => {
  forgetGoogleTokens();
  [google.asked, google.confirmed, google.down, google.closed, google.onAsk] = [[], new Set(), false, false, undefined];
  logged = [];
  const { fetch } = globalThis;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const said = askedOfGoogle(input as string, init);
    if (said) await google.onAsk?.();
    return said ?? fetch(input as string, init);
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

const ask = async (path: string, key: string, method = "GET", body?: unknown, headers: Record<string, string> = {}): Promise<Answer> => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, wait: res.headers.get("Retry-After") };
};
const actorOf = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
/** An app with the setup, and Google's key. */
async function shop(name: string, { setup = SETUP as object, key = true } = {}): Promise<Made> {
  await madeStudio(name);
  const made = await liveApp(actorOf(name));
  expect((await ask("/setup", made.secret, "POST", setup)).body).toMatchObject({ saved: true });
  if (key) expect(await giveGoogleKey(actorOf(name), made.app)).toHaveProperty("id");
  return made;
}
const guest = async ({ key }: Made) => (await ask(`/public/${key}/players`, "", "POST", {})).body as { player: string; secret: string };
const sent = (token: string, product = "gems_100") => ({ store: "google", product, token });
const server = ({ secret }: Made, body: unknown, id = "u_1") => ask(`/players/${id}/purchases`, secret, "POST", body);
const game = ({ key }: Made, secret: string, body: unknown, headers: Record<string, string> = {}) => ask(`/public/${key}/purchases`, secret, "POST", body, headers);
const gems = async ({ secret }: Made, id = "u_1") => (await ask(`/players/${id}/points?currency=gems`, secret)).body.lines?.reduce((sum: number, { amount }: { amount: number }) => sum + amount, 0) ?? 0;
const why = ({ status, body }: Answer) => [status, body.error, ...(body.because ? [body.because] : [])];

describe("a purchase from a server", () => {
  it("counts once, gives what the product says, and is confirmed", async () => {
    const made = await shop("buy-server");
    expect(await server(made, sent("one"))).toMatchObject({ status: 200, body: { counted: true, again: false, product: "gems-100", gave: [{ currency: "gems", amount: 100 }], ends_at: null, test: false, finish: true } });
    expect(google.asked).toEqual(["GET one", "POST one"]);
    expect((await server(made, sent("one"))).body).toMatchObject({ again: true, gave: [], finish: true });
    expect(google.asked).toHaveLength(3); // Google said that it knows, so nobody told it again.
    expect(await gems(made)).toBe(100);
    const { status, body } = await ask("/players/u_1/purchases", made.secret);
    expect([status, body]).toEqual([200, { purchases: [{ product: "gems-100", store: "google", quantity: 1, bought_at: expect.any(String), test: false, refunded_at: null, ends_at: null, short: [] }] }]);
    expect(why(await ask("/players/nobody/purchases", made.secret))).toEqual([404, "no_player"]);
    expect(why(await server(made, sent("one"), "u_2"))).toEqual([409, "purchase_used"]);
  });

  it("opens for a full key only, and is of the app of that key", async () => {
    const [made, other] = [await shop("buy-keys"), await shop("buy-other")];
    await server(made, sent("mine"));
    const [send, read] = [await secretFor(actorOf("buy-keys"), made.app, "send"), await secretFor(actorOf("buy-keys"), made.app, "read")];
    expect(why(await ask("/players/u_1/purchases", send, "POST", sent("x")))).toEqual([403, "key_only_sends"]);
    expect(why(await ask("/players/u_1/purchases", read, "POST", sent("x")))).toEqual([403, "key_only_reads"]);
    expect(why(await ask("/players/u_1/purchases", send))).toEqual([403, "key_only_sends"]);
    expect((await ask("/players/u_1/purchases", read)).body.purchases).toHaveLength(1);
    expect(why(await ask("/players/u_1/purchases", "sr_sk_wrong", "POST", sent("x")))).toEqual([401, "bad_key"]);
    expect(why(await ask("/players/u_1/purchases", other.secret))).toEqual([404, "no_player"]);
    // Two apps can sell the same product of one game, and each keeps its own marks.
    expect((await server(other, sent("mine"))).body).toMatchObject({ again: false });
  });

  it("is refused with a reason that says what to do, and is never confirmed then", async () => {
    const made = await shop("buy-refused");
    const said = async (token: string, product?: string) => why(await server(made, sent(token, product)));
    expect(await said("unknown-1")).toEqual([422, "bad_purchase"]);
    expect(await said("fine", "gems_9000")).toEqual([422, "unknown_product"]);
    expect(await said("waits-1")).toEqual([409, "purchase_waits"]);
    expect(await said("refunded-1")).toEqual([409, "purchase_refunded"]);
    expect(await said("old-1")).toEqual([409, "purchase_too_old"]);
    expect(await said("test-1")).toEqual([409, "test_purchase"]);
    expect(await said("silent-1")).toEqual([503, "store_silent", "silent"]);
    expect(google.confirmed.size).toBe(0);
    for (const body of [{}, { store: "steam" }, { ...sent("x"), player: "u_2" }, sent(""), sent("x".repeat(2049)), sent("\ud800"), sent("two words"), sent("."), sent(".."), { store: "apple", signed: 1 }]) expect(why(await server(made, body))).toEqual([400, "bad_request"]);
    expect(why(await server(made, { store: "apple", signed: "x".repeat(17_000) }))).toEqual([413, "too_large"]);
    expect(why(await server(made, { store: "apple", signed: "a.b.c" }))).toEqual([422, "bad_purchase"]);
    expect(why(await ask("/players/ann@example.com/purchases", made.secret, "POST", sent("x")))).toEqual([400, "bad_request"]);
    // A server that sends wrong ones is the developer's own, and has no count of them.
    for (let i = 0; i < 6; i++) expect(await said(`unknown-${i}`)).toEqual([422, "bad_purchase"]);
    // The price of a mistake in the setup is one more save.
    await ask("/setup", made.secret, "POST", { purchases: { apple: ["com.example.game"], google: null } });
    expect(await said("fine")).toEqual([422, "other_store_app"]);
    await ask("/setup", made.secret, "POST", { purchases: null });
    expect(await server(made, sent("fine"))).toMatchObject({ status: 409, body: { error: "part_off", part: "purchases" } });
    expect((await ask("/players/u_1/purchases", made.secret)).status).toBe(404); // Nobody was made on the way.
  });

  it("waits while Google cannot be asked, and says who has to act", async () => {
    const made = await shop("buy-silent", { key: false });
    const none = await server(made, sent("one"));
    expect([why(none), none.wait]).toEqual([[503, "store_silent", "no_key"], "300"]);
    // A key for another package is no key for this one.
    expect(await giveGoogleKey(actorOf("buy-silent"), made.app, "com.example.other")).toHaveProperty("id");
    expect(why(await server(made, sent("one")))).toEqual([503, "store_silent", "no_key"]);
    await env.DB.prepare("DELETE FROM outside_key WHERE app = ?").bind(made.app.id).run();
    await giveGoogleKey(actorOf("buy-silent"), made.app);
    expect(why(await server(made, sent("forbidden-1")))).toEqual([503, "store_silent", "key_refused"]);
    expect(await env.DB.prepare("SELECT wrong FROM outside_key WHERE app = ?").bind(made.app.id).first("wrong")).toBe("no_access");
    expect(logged.join()).toContain("google_key_failed");
    expect(logged.join()).not.toMatch(/forbidden-1|u_1|made-up-access/);
  });

  it("counts when Google does not hear that it did, and is confirmed the next time", async () => {
    const made = await shop("buy-unheard");
    google.down = true;
    expect((await server(made, sent("one"))).body).toMatchObject({ counted: true, again: false, finish: false });
    expect(logged.join()).toContain("purchase_unconfirmed");
    expect(logged.join()).not.toMatch(/"one"|u_1/);
    google.down = false;
    expect((await server(made, sent("one"))).body).toMatchObject({ again: true, gave: [], finish: true });
    expect([await gems(made), google.confirmed.has("one")]).toEqual([100, true]);
  });

  it("shows that Google lets the key confirm nothing, until it does", async () => {
    const made = await shop("buy-closed");
    const wrong = () => env.DB.prepare("SELECT wrong FROM outside_key WHERE app = ?").bind(made.app.id).first("wrong");
    google.closed = true;
    expect((await server(made, sent("one"))).body).toMatchObject({ counted: true, finish: false });
    expect(await wrong()).toBe("no_confirm");
    google.closed = false;
    expect((await server(made, sent("one"))).body).toMatchObject({ again: true, finish: true });
    expect(await wrong()).toBeNull();
  });

  it("is not counted when a restore began while Google answered, and is not lost", async () => {
    const made = await shop("buy-restore");
    const status = (to: string) => env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(to, made.app.id).run();
    google.onAsk = () => status("restoring");
    expect(why(await server(made, sent("one")))).toEqual([503, "closed_for_now"]);
    expect(google.confirmed.size).toBe(0);
    google.onAsk = undefined;
    await status("live");
    expect((await server(made, sent("one"))).body).toMatchObject({ counted: true, again: false, finish: true });
  });

  it("clears what an answer of Google proves wrong, and has the refunds asked for again soon", async () => {
    const made = await shop("buy-marks");
    const set = (wrong: string) => env.DB.prepare("UPDATE outside_key SET wrong = ?, state_json = ? WHERE app = ?").bind(wrong, JSON.stringify({ asked: Date.now(), asked_to: 7 }), made.app.id).run();
    const now = async () => {
      const row = await env.DB.prepare("SELECT wrong, state_json FROM outside_key WHERE app = ?").bind(made.app.id).first<{ wrong: string | null; state_json: string }>();
      const { asked, asked_to } = JSON.parse(row!.state_json);
      return [row!.wrong, asked <= Date.now() - 86_400_000, asked_to];
    };
    await set("refused");
    await server(made, sent("one"));
    expect(await now()).toEqual([null, false, 7]);
    // These can be about the refunds, which only that question can clear.
    for (const wrong of ["no_access", "unreachable"]) {
      await set(wrong);
      await server(made, sent("one"));
      expect(await now()).toEqual([wrong, true, 7]);
    }
  });

  it("in a test app has to be a test, and only there", async () => {
    const made = await shop("buy-test");
    const test = (await createTestApp(env, actorOf("buy-test"), made.app)) as App;
    await giveGoogleKey(actorOf("buy-test"), test);
    const secret = await secretFor(actorOf("buy-test"), test);
    expect(why(await ask("/players/u_1/purchases", secret, "POST", sent("one")))).toEqual([409, "real_purchase"]);
    expect((await ask("/players/u_1/purchases", secret, "POST", sent("test-1"))).body).toMatchObject({ counted: true, test: true });
  });
});

describe("a purchase from a game", () => {
  it("is of the player whose secret came with it, while the setup lets them", async () => {
    const [made, other] = [await shop("game-buy"), await shop("game-other")];
    const [ann, ben] = [await guest(made), await guest(other)];
    expect((await game(made, ann.secret, sent("one"))).body).toMatchObject({ counted: true, product: "gems-100", finish: true });
    expect(await gems(made, ann.player)).toBe(100);
    expect(why(await game(made, ben.secret, sent("two")))).toEqual([401, "bad_player_secret"]);
    expect(why(await game(made, "", sent("two")))).toEqual([401, "bad_player_secret"]);
    expect(why(await game(made, made.secret, sent("two")))).toEqual([401, "bad_player_secret"]);
    expect(why(await game({ ...made, key: "sr_pk_wrong" }, ann.secret, sent("two")))).toEqual([401, "bad_public_key"]);
    expect(why(await game(made, ann.secret, { ...sent("two"), player: ben.player }))).toEqual([400, "bad_request"]);
    // The game cannot read the list of the server.
    expect((await ask(`/public/${made.key}/purchases`, ann.secret)).status).toBe(404);

    const set = (from: string) => ask("/setup", made.secret, "POST", { purchases: { ...SETUP.purchases, from } });
    await set("signed_in");
    expect(why(await game(made, ann.secret, sent("two")))).toEqual([422, "sign_in_first"]);
    await set("server");
    expect(why(await game(made, ann.secret, sent("two")))).toEqual([409, "server_only"]);
    await ask("/setup", made.secret, "POST", { purchases: null });
    expect(why(await game(made, ann.secret, sent("two")))).toEqual([409, "part_off"]);
    expect(google.asked.filter((one) => one.includes("two"))).toEqual([]); // None of these reached Google.
  });

  it("stops wrong ones before Google is asked, and guests never use up what a signed-in player has", async () => {
    const made = await shop("game-wrong");
    const ann = await guest(made);
    for (let i = 0; i < 5; i++) expect(why(await game(made, ann.secret, sent(`unknown-${i}`)))).toEqual([422, "bad_purchase"]);
    const asked = google.asked.length;
    const said = await game(made, ann.secret, sent("fine"));
    expect([why(said), Number(said.wait) > 300 || new Date().getUTCHours() === 23]).toEqual([[503, "store_silent", "too_many_wrong"], true]);
    expect(google.asked).toHaveLength(asked);
    // All guests that games made share a count too.
    await env.DB.prepare("UPDATE verification SET value = '5000' WHERE id = ?").bind(`purchases wrong ${made.app.id}`).run();
    const ben = await guest(made);
    expect(why(await game(made, ben.secret, sent("fine")))).toEqual([503, "store_silent", "too_many_wrong"]);
    const until = Date.now() + 1e8;
    await runInDurableObject(appObject(env, made.app), ({ store }) => void store.all("INSERT INTO player (external_id, handle, created, device) VALUES ('pl_cleo', 'cleo-handle', 0, 2)"));
    const cleo = sealSignedIn(made.app.id, { id: "pl_cleo", handle: "cleo-handle", until });
    expect((await game(made, cleo, sent("fine"))).body).toMatchObject({ counted: true });
    // Nothing that the count keeps names a player.
    const { results } = await env.DB.prepare("SELECT id FROM verification WHERE id LIKE 'purchases%'").all<{ id: string }>();
    expect(JSON.stringify(results)).not.toMatch(new RegExp(`${ann.player}|pl_cleo`));
  });

  it("asks Google nothing about one that we know, and only so often about one that is not paid", async () => {
    const made = await shop("game-known");
    const [ann, ben] = [await guest(made), await guest(made)];
    await game(made, ann.secret, sent("anns"));
    await runInDurableObject(appObject(env, made.app), async (object) => object.countPurchase({ id: ann.player }, { store: "google", id: "gone", app: "com.example.game", product: "gems_100", kind: "once", quantity: 1, test: false, bought: Date.now(), ends: null, said: Date.now(), refunded: null }, { isTest: false, strangers: false }, (await appNow(made.app.id)).room));
    await runInDurableObject(appObject(env, made.app), async (object) => object.purchaseNews([{ what: "refunded", store: "google", id: "gone", at: Date.now(), said: Date.now() }], false, (await appNow(made.app.id)).room));
    const asked = google.asked.length;
    expect(why(await game(made, ben.secret, sent("anns")))).toEqual([409, "purchase_used"]);
    for (const { secret } of [ann, ben]) expect(why(await game(made, secret, sent("gone")))).toEqual([409, "purchase_refunded"]);
    expect(google.asked).toHaveLength(asked);
    expect((await game(made, ann.secret, sent("anns"))).body).toMatchObject({ again: true });

    expect(why(await game(made, ben.secret, sent("waits-1")))).toEqual([409, "purchase_waits"]);
    const set = (value: number, name: string) => env.DB.prepare("UPDATE verification SET value = ? WHERE id GLOB ?").bind(String(value), name).run();
    await set(50, "purchases waiting [!a]*");
    await env.DB.prepare("UPDATE verification SET value = '20000' WHERE id = ?").bind(`purchases waiting ${made.app.id}`).run();
    const before = google.asked.length;
    expect(why(await game(made, ann.secret, sent("waits-1")))).toEqual([503, "store_silent", "too_many_wrong"]);
    expect(google.asked).toHaveLength(before);
    expect(why(await server(made, sent("waits-1")))).toEqual([409, "purchase_waits"]); // A server has no such count.
  });

  it("has 20 an hour for a player, and a count for each address", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(`${new Date().toISOString().slice(0, 13)}:30:00Z`) });
    try {
      const made = await shop("game-many");
      const { secret } = await guest(made);
      for (let i = 0; i < 20; i++) expect((await game(made, secret, sent("same"), { "CF-Connecting-IP": `2001:db8:${i}::1` })).status).toBe(200);
      const said = await game(made, secret, sent("same"), { "CF-Connecting-IP": "2001:db8:99::1" });
      expect([why(said), said.wait, said.body.retry_after]).toEqual([[429, "slow_down"], "1800", 1800]);
      countingLimit("LIMIT_OPEN", 1);
      const from = { "CF-Connecting-IP": "2001:db8:aaaa:1::1" };
      const ben = await guest(made);
      expect((await game(made, ben.secret, sent("ben"), from)).status).toBe(200);
      expect(why(await game(made, ben.secret, sent("ben"), { "CF-Connecting-IP": "2001:db8:aaaa:2::9" }))).toEqual([429, "slow_down"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still counts after games are stopped, up to a number a day, and then the owner hears it", async () => {
    const made = await shop("game-full");
    const { secret } = await guest(made);
    const ben = await guest(made);
    await limitRows(made.app.id, 10_000);
    const use = (rows: number) => runInDurableObject(appObject(env, made.app), ({ store }) => void store.all("UPDATE usage_day SET rows_written = ?", rows));
    await use(8_500);
    expect((await game(made, secret, sent("late"))).body).toMatchObject({ counted: true, finish: true });
    // One that is known takes no place, whoever sends it.
    const places = () => env.DB.prepare("SELECT value FROM verification WHERE id = ?").bind(`purchases late ${made.app.id}`).first("value");
    expect((await game(made, secret, sent("late"))).body).toMatchObject({ again: true });
    expect(why(await game(made, ben.secret, sent("late")))).toEqual([409, "purchase_used"]);
    expect(await places()).toBe("1");
    // What is left of the day for the server is not for more than that.
    await env.DB.prepare("UPDATE verification SET value = '500' WHERE id = ?").bind(`purchases late ${made.app.id}`).run();
    expect(why(await game(made, secret, sent("later")))).toEqual([429, "over_budget"]);
    expect(google.confirmed.has("later")).toBe(false);
    expect(logged.filter((line) => line.includes("purchase_held_back"))).toHaveLength(1);
    expect((await server(made, sent("later"))).body).toMatchObject({ counted: true });
    // The gate too: when the calls of games are stopped, only a purchase passes.
    await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ requests: { n: 100, per: "day" } }), made.app.id).run();
    await env.DB.prepare("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?, date('now'), 0, 85, 0, 0, '{}', 0, 0) ON CONFLICT DO UPDATE SET requests = 85").bind(made.app.id).run();
    await judge(env.DB);
    expect(why(await ask(`/public/${made.key}/players`, "", "POST", {}))).toEqual([429, "over_budget"]);
    expect((await game(made, secret, sent("late"))).body).toMatchObject({ again: true });
  });
});

it("lets Apple send more in a minute than a player", async () => {
  const made = await shop("apple-many", { key: false });
  countingLimit("LIMIT_OPEN", 1);
  const send = () => ask(`/public/${made.key}/purchases/apple`, "", "POST", { signedPayload: "a.b.c" }, { "CF-Connecting-IP": "192.0.2.1" });
  for (let i = 0; i < 3; i++) expect(why(await send())).toEqual([422, "bad_purchase"]);
  countingLimit("LIMIT_VISITOR", 1);
  await send();
  expect(why(await send())).toEqual([429, "slow_down"]);
});

describe("the pages and an agent", () => {
  let owner: Person;
  let made: Made;
  const call = api();
  const said = saidBy();
  beforeAll(async () => {
    owner = new Person("shop-owner@example.com");
    await owner.signIn();
    const id = (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(owner.email).first<string>("id"))!;
    const actor = await studioOf(env.DB, id);
    made = await liveApp(actor);
    expect((await ask("/setup", made.secret, "POST", SETUP)).body).toMatchObject({ saved: true });
    await giveGoogleKey(actor, made.app);
  });

  it("show the newest purchases, the counts and what is missing, to whoever may read the app", async () => {
    await server(made, sent("page-1"), "u_7");
    const path = `/api/apps/${made.app.id}`;
    expect((await call(owner, "GET", `${path}/purchases`)).body).toEqual({
      on: true, today: { bought: 1, refunded: 0 },
      last: [{ player: "u_7", product: "gems-100", store: "google", quantity: 1, bought_at: expect.any(String), test: false, refunded_at: null, ends_at: null, short: [] }],
      google_key: { package: "com.example.game", wrong: null }, apple_address: `${SITE}/v1/public/${made.key}/purchases/apple`,
    });
    expect((await call(owner, "POST", `${path}/players/purchases`, { player: "u_7" })).body.purchases).toHaveLength(1);
    expect(await said(owner, "POST", `${path}/players/purchases`, { player: "nobody" })).toEqual([404, "no_player"]);
    const stranger = new Person("shop-stranger@example.com");
    await stranger.signIn();
    expect(await said(stranger, "GET", `${path}/purchases`)).toEqual([404, "no_app"]);

    const mate = new Person("shop-mate@example.com");
    await mate.signIn();
    for (const role of ["viewer", "member", "admin"]) {
      await env.DB.prepare('INSERT INTO member SELECT ?, id, ?, 0 FROM "user" WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role').bind(made.app.workspace, role, mate.email).run();
      expect([role, await said(mate, "GET", `${path}/purchases`), await said(mate, "POST", `${path}/players/purchases`, { player: "u_7" })]).toEqual([role, [200], [200]]);
      // What gives something for money is for an owner or an admin.
      for (const change of [{ purchases: { ...SETUP.purchases, test: true } }, { products: [{ ...SETUP.products[0], gives: [{ currency: "gems", amount: 9 }] }] }])
        expect([role, await said(mate, "POST", `${path}/setup`, { ...change, check: true })]).toEqual([role, role === "admin" ? [200] : [403, "not_allowed"]]);
    }
  });

  it("gives an agent the settings, counts and the state of the key, and no purchase or player", async () => {
    await server(made, sent("agent-1"), "u_secret_player");
    const agent = new Agent();
    await agent.ask(owner);
    const status = await agent.use("get_status", { app: made.app.id });
    expect(status.body.purchases).toEqual({ today: { bought: 2, refunded: 0 }, google_key: "ok" });
    const setup = await agent.use("get_setup", { app: made.app.id });
    expect(setup.body).toMatchObject({ products: [{ key: "gems-100" }, { key: "gems-500" }], purchases: { from: "everyone" } });
    for (const { text } of [status, setup]) expect(text).not.toMatch(/u_secret_player|agent-1|PRIVATE|gserviceaccount/);
    // Turned on by an agent: only after its person said yes.
    const off = await agent.use("save_setup", { app: made.app.id, purchases: null });
    expect(off.isError).toBe(false);
    const again = { app: made.app.id, purchases: SETUP.purchases };
    const asks = await agent.use("save_setup", again);
    expect([asks.isError, asks.text]).toEqual([true, expect.stringContaining("ask_the_person")]);
    expect((await agent.use("save_setup", { ...again, person_agreed: ["purchases"] })).isError).toBe(false);
    expect((await agent.use("guide", { topic: "purchases" })).text).toContain("# Purchases at Apple and Google");
    await env.DB.prepare("DELETE FROM outside_key WHERE app = ?").bind(made.app.id).run();
    expect((await agent.use("get_status", { app: made.app.id })).body.purchases.google_key).toBe("missing");
  });

  it("say nothing of purchases in an app that never turned them on", async () => {
    const plain = await shop("plain-app", { setup: { currencies: SETUP.currencies }, key: false });
    const status = await appObject(env, plain.app).status((await appNow(plain.app.id)).room);
    expect(status).not.toHaveProperty("purchases");
  });
});

it("runs a whole shop from the setup file to a refund and a deletion", async () => {
  await madeStudio("whole-shop");
  const actor = actorOf("whole-shop");
  const made = await liveApp(actor);
  const chain = await madeChain();
  // 1. The file, first as a dry run. It says what each thing will do.
  const check = await ask("/setup", made.secret, "POST", { ...SETUP, complete: true, check: true });
  expect(check.body).toMatchObject({ saved: false, needs: [{ feature: "purchases", needs: "notice" }] });
  expect(JSON.stringify(check.body)).toContain("A purchase at Apple and Google gives 100 `gems`.");
  expect((await ask("/setup", made.secret, "POST", { ...SETUP, complete: true })).body).toMatchObject({ saved: true });
  const stored = (await ask("/setup", made.secret)).body;
  expect((await ask("/setup", made.secret, "POST", { ...stored, complete: true })).body).toMatchObject({ saved: true }); // What it gives back fits.
  await giveGoogleKey(actor, made.app);
  // 2. A webhook hears of it.
  expect((await ask("/webhooks", made.secret, "POST", { url: "https://game.example/hook", events: ["purchase.counted", "purchase.refunded"] })).status).toBe(200);
  // 3. A guest buys on Android, and on an iPhone with the same account.
  const ann = await guest(made);
  expect((await game(made, ann.secret, sent("android"))).body).toMatchObject({ gave: [{ currency: "gems", amount: 100 }], finish: true });
  const now = Date.now();
  const bought = (more: object = {}) => ({ transactionId: "2000001", originalTransactionId: "2000001", bundleId: "com.example.game", productId: "com.example.game.gems500", type: "Consumable", quantity: 1, purchaseDate: now - 1000, signedDate: now - 1000, environment: "Production", inAppOwnershipType: "PURCHASED", ...more });
  const app = await appNow(made.app.id);
  const apple = async (signed: string) => takePurchase(env, app, { id: ann.player }, { store: "apple", signed }, chain.root);
  const signed = await chain.sign(bought());
  expect(await apple(signed)).toMatchObject({ counted: true, again: false, gave: [{ currency: "gems", amount: 500 }], finish: true });
  expect(await apple(signed)).toMatchObject({ again: true, gave: [] });
  expect(await gems(made, ann.player)).toBe(600);
  // 4. She spends most of it, and Apple gives the money back.
  expect((await ask(`/players/${ann.player}/points`, made.secret, "POST", { currency: "gems", amount: -450, reason: "hat" }, { "Idempotency-Key": "spent" })).status).toBe(200);
  const at = Date.now();
  const notice = await chain.sign({
    notificationType: "REFUND", notificationUUID: "made-up", version: "2.0", signedDate: at,
    data: { bundleId: "com.example.game", environment: "Production", signedTransactionInfo: await chain.sign(bought({ signedDate: at, revocationDate: at, revocationReason: 0 })) },
  });
  expect(await newsFromApple(env, app, notice, chain.root)).toEqual({ changed: 1 });
  expect(await gems(made, ann.player)).toBe(0);
  expect((await ask(`/players/${ann.player}/purchases`, made.secret)).body.purchases).toMatchObject(expect.arrayContaining([expect.objectContaining({ product: "gems-500", refunded_at: expect.any(String), short: [{ currency: "gems", amount: 350 }] })]));
  expect(await apple(signed)).toMatchObject({ refused: "purchase_refunded" });
  // 5. She leaves. The marks stay without her, so nobody can count the same purchases again.
  expect((await ask(`/public/${made.key}/player`, ann.secret, "DELETE")).body).toEqual({ deleted: true, purchase_marks: 2 });
  const ben = await guest(made);
  expect(why(await game(made, ben.secret, sent("android")))).toEqual([409, "purchase_used"]);
  await runInDurableObject(appObject(env, made.app), ({ store }) => expect(store.all("SELECT count(*) AS n FROM purchase WHERE player IS NOT NULL")).toEqual([{ n: 0 }]));
  expect(logged.join("\n")).not.toMatch(new RegExp(`android|2000001|${ann.player}`));
});

it("gives an item that is there once, and moves it to the player who sends the purchase last", async () => {
  const made = await shop("shop-items");
  await runInDurableObject(appObject(env, made.app), ({ store }) => {
    store.change(Date.now(), () => void saveRule(store, "items", { key: "crown", title: "Crown", off: false } as never));
  });
  const setup = await ask("/setup", made.secret, "POST", { products: [{ key: "plus", title: "Plus", kind: "subscription", google: "plus", gives: [{ item: "crown", amount: 1 }] }] });
  expect(setup.body).toMatchObject({ saved: true });
  expect((await server(made, sent("sub", "plus"), "u_1")).body).toMatchObject({ gave: [{ item: "crown", amount: 1 }], ends_at: expect.any(String), finish: true });
  for (const id of ["u_2", "u_1", "u_2"]) expect((await server(made, sent("sub", "plus"), id)).body).toMatchObject({ counted: true, again: false });
  expect(why(await server(made, sent("sub", "plus"), "u_1"))).toEqual([409, "purchase_elsewhere"]);
});


describe("the code of the docs", () => {
  /** The functions of a sample, with what the page says that the developer has. */
  const run = (code: string, name: string, has: Record<string, unknown>) => new Function(...Object.keys(has), `${code}; return ${name};`)(...Object.values(has)) as (...given: unknown[]) => Promise<any>;
  const net = (url: string, init: RequestInit) => worker(url.replace("https://scores.example.com", SITE), init);

  it("counts a purchase from a server and from a game, and finishes only what is done", async () => {
    const made = await shop("buy-docs", { setup: JSON.parse(sample("purchases", 0, "json")) });
    const fromServer = run(sample("purchases", 0), "countPurchase", { fetch: net, user: { id: "u_1" }, process: { env: { SCOREROOST_KEY: made.secret } } });
    expect(await fromServer(sent("docs-1"))).toMatchObject({ counted: true, again: false, finish: true });

    expect((await ask("/setup", made.secret, "POST", { purchases: { ...SETUP.purchases, from: "everyone" } })).body).toMatchObject({ saved: true });
    const { secret } = await guest(made);
    // Behind the code of the page that the docs page names, with a player that this device keeps.
    const text = renderToStaticMarkup(purchases.body as never);
    expect(text.slice(text.indexOf('id="no-server"'), text.indexOf('id="open"'))).toContain('href="/docs/no-server"');
    const kept = { player: "pl_kept", secret, waiting: [] };
    const countPurchase = await new Function("load", "save", "fetch", `return (async () => {\n${sample("no_server", 1)}\n${sample("purchases", 1)}\nreturn countPurchase;\n})();`)(async () => kept, async () => {}, (url: string, init: RequestInit) => net(url.replace("PUBLIC_KEY", made.key), init));
    const finished: string[] = [];
    const open = ["docs-2", "waits-1", "refunded-1", "silent-1", "docs-1"].map((token) => ({ token, sent: sent(token) }));
    const sendOpenPurchases = run(sample("purchases", 2), "sendOpenPurchases", { countPurchase, openPurchases: async () => open, finishPurchase: async ({ token }: { token: string }) => void finished.push(token) });
    await sendOpenPurchases();
    expect(finished).toEqual(["docs-2", "refunded-1", "docs-1"]);
  });
});
