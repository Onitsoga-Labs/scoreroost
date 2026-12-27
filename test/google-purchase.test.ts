import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { balanceOf } from "../worker/app-object/currency";
import type { Fact } from "../worker/app-object/purchases";
import { rulesOf, saveRule, saveSetup } from "../worker/app-object/setup";
import type { Actor, App } from "../worker/apps";
import { askGoogle, refundsAtGoogle, tellGoogle } from "../worker/google-purchase";
import { forgetGoogleTokens } from "../worker/google-token";
import { addOutsideKey } from "../worker/outside-keys";
import { askForRefunds } from "../worker/refunds";
import { setup } from "../worker/schemas";
import { SITE, liveApp, studioOf, worker } from "./agent";
import { limitRows, room } from "./room";

/* What Google says of a purchase. Google is answered here, from what its pages say, and nobody asked the real one. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const [HOUR, DAY] = [3_600_000, 86_400_000];
const BACK = 29 * DAY; // A day less than Google goes, so that a long list keeps its start.
const APP = "com.example.game";
const BASE = `/androidpublisher/v3/applications/${APP}/purchases`;
let key: { email: string; private_key: string };
let asked: { method: string; path: string; query: URLSearchParams; auth: string | null; redirect?: string }[] = [];
let logged: string[] = [];
let answer: (path: string, query: URLSearchParams) => Response | Promise<Response>;

beforeAll(async () => {
  const { privateKey } = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as CryptoKeyPair;
  const bytes = Buffer.from((await crypto.subtle.exportKey("pkcs8", privateKey)) as ArrayBuffer).toString("base64");
  const line = (word: string) => `-----${word} ${"PRIVATE"} KEY-----\n`;
  key = { email: "shop@made-up-game.iam.gserviceaccount.com", private_key: `${line("BEGIN")}${bytes.replace(/.{64}/g, "$&\n")}\n${line("END")}` };
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  forgetGoogleTokens();
  [asked, logged] = [[], []];
  answer = () => new Response(null, { status: 404 });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { host, pathname, searchParams } = new URL(String(input));
    if (host === "oauth2.googleapis.com") return Response.json({ access_token: "made-up-access", expires_in: 3599, token_type: "Bearer" });
    expect(host).toBe("androidpublisher.googleapis.com");
    asked.push({ method: init?.method ?? "GET", path: pathname, query: searchParams, auth: new Headers(init?.headers).get("Authorization"), redirect: init?.redirect });
    return answer(pathname, searchParams);
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pack = (more: object = {}) => ({ kind: "androidpublisher#productPurchase", purchaseTimeMillis: String(NOW - 5), purchaseState: 0, consumptionState: 0, orderId: "GPA.1", acknowledgementState: 0, regionCode: "PT", ...more });
const plus = (more: object = {}) => ({
  subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", startTime: "2026-12-01T00:00:00.123Z", acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING", lineItems: [{ productId: "g_plus", expiryTime: "2027-01-01T00:00:00Z" }], ...more,
});
const ask = async (body: object | Response, kind: Fact["kind"] = "once", product = kind === "subscription" ? "g_plus" : "g_pack", token = "tok.en-1") => {
  answer = () => (body instanceof Response ? body : Response.json(body));
  const said = await askGoogle(key, APP, product, token, kind);
  return "failed" in said ? said.failed : said;
};

describe("a purchase at Google", () => {
  it("is asked for by its product and token, and read as we count it", async () => {
    expect(await ask(pack())).toEqual({ fact: { store: "google", id: "tok.en-1", app: APP, product: "g_pack", kind: "once", said: NOW, quantity: 1, test: false, bought: NOW - 5, ends: null, refunded: null }, told: false });
    expect(asked).toEqual([{ method: "GET", path: `${BASE}/products/g_pack/tokens/tok.en-1`, query: new URLSearchParams(), auth: "Bearer made-up-access", redirect: "manual" }]);
    expect(await ask(pack({ purchaseType: 0, quantity: 3, consumptionState: 1 }))).toMatchObject({ fact: { test: true, quantity: 3 }, told: true });
    expect(await ask(pack({ purchaseType: 1 }))).toMatchObject({ fact: { test: false } }); // A gift code of the shop.
    expect(await ask(pack({ purchaseState: 1 }))).toMatchObject({ fact: { refunded: NOW } });
    expect(await ask(pack({ purchaseState: 2 }))).toMatchObject({ fact: { waits: true } });
    expect(await ask(pack({ acknowledgementState: 1 }), "permanent")).toMatchObject({ told: true });
    expect([await ask(pack({ purchaseState: 9 })), await ask(pack({ productId: "g_other" })), await ask({ hello: 1 })]).toEqual(["wrong", "wrong", "silent"]);
    // What a game sends cannot lead to another address.
    await ask(pack(), "once", "g_pack", "../../x?y#z");
    expect(asked.at(-1)!.path).toBe(`${BASE}/products/g_pack/tokens/..%2F..%2Fx%3Fy%23z`);
  });

  it("of a subscription must name the product that was sent, or a cheap one passes for a dear one", async () => {
    expect(await ask(plus(), "subscription")).toEqual({
      fact: { store: "google", id: "tok.en-1", app: APP, product: "g_plus", kind: "subscription", said: NOW, quantity: 1, test: false, bought: Date.parse("2026-12-01T00:00:00.123Z"), ends: Date.parse("2027-01-01T00:00:00Z"), refunded: null }, told: false,
    });
    expect(asked[0]!.path).toBe(`${BASE}/subscriptionsv2/tokens/tok.en-1`);
    expect(await ask(plus(), "subscription", "g_max")).toBe("wrong");
    for (const state of ["IN_GRACE_PERIOD", "ON_HOLD", "PAUSED", "CANCELED", "EXPIRED"]) expect(await ask(plus({ subscriptionState: `SUBSCRIPTION_STATE_${state}` }), "subscription"), state).toMatchObject({ fact: { ends: Date.parse("2027-01-01T00:00:00Z") } });
    expect(await ask(plus({ subscriptionState: "SUBSCRIPTION_STATE_PENDING", startTime: undefined, lineItems: [{ productId: "g_plus" }] }), "subscription")).toMatchObject({ fact: { waits: true } });
    expect(await ask(plus({ testPurchase: {}, linkedPurchaseToken: "old", acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" }), "subscription")).toMatchObject({ fact: { test: true, older: "old" }, told: true });
    expect([await ask(plus({ subscriptionState: "SUBSCRIPTION_STATE_NEW" }), "subscription"), await ask(plus({ lineItems: [] }), "subscription"), await ask(plus({ lineItems: [{ productId: "g_plus" }] }), "subscription")]).toEqual(["wrong", "silent", "silent"]);
  });

  it("is wrong, or the key is, or Google is silent", async () => {
    const status = async (n: number) => ask(new Response("The token tok.en-1 is not valid", { status: n }));
    expect([await status(400), await status(404), await status(410), await status(401), await status(403), await status(429), await status(500), await status(503)]).toEqual(["wrong", "wrong", "wrong", "refused", "no_access", "silent", "silent", "silent"]);
    expect(await ask(new Response("x".repeat(70_000)))).toBe("silent");
    answer = () => Promise.reject(new Error("tok.en-1 timed out"));
    expect(await askGoogle(key, APP, "g_pack", "tok.en-1", "once")).toEqual({ failed: "silent" });
    expect(logged.join()).not.toContain("tok.en-1");
  });

  it("is finished in the way of its kind", async () => {
    answer = () => new Response(null, { status: 204 });
    const one = { app: APP, product: "g_pack", id: "t" };
    for (const kind of ["once", "permanent", "subscription"] as const) expect(await tellGoogle(key, { ...one, kind })).toBeNull();
    expect(asked.map(({ method, path }) => [method, path.slice(BASE.length)])).toEqual([["POST", "/products/g_pack/tokens/t:consume"], ["POST", "/products/g_pack/tokens/t:acknowledge"], ["POST", "/subscriptions/g_pack/tokens/t:acknowledge"]]);
    for (const [status, why] of [[500, "silent"], [403, "no_access"], [401, "refused"]] as const) {
      answer = () => new Response(null, { status });
      expect(await tellGoogle(key, { ...one, kind: "once" })).toBe(why);
    }
  });

  it("has a list of refunds", async () => {
    answer = () => Response.json({ voidedPurchases: [{ purchaseToken: "a", voidedTimeMillis: "7", orderId: "x", voidedSource: 1 }], tokenPagination: { nextPageToken: "more" } });
    expect(await refundsAtGoogle(key, APP, 1, 9, "before")).toEqual({ refunds: [{ id: "a", at: 7 }], next: "more" });
    expect(Object.fromEntries(asked[0]!.query)).toEqual({ startTime: "1", endTime: "9", type: "1", maxResults: "1000", token: "before" });
    answer = () => Response.json({});
    expect(await refundsAtGoogle(key, APP, 1, 9)).toEqual({ refunds: [], next: undefined });
  });
});

describe("the job that asks for refunds", () => {
  beforeEach(async () => void (await env.DB.prepare("DELETE FROM outside_key").run()));

  async function shop(name: string) {
    const actor: Actor = await studioOf(env.DB, `google ${name}`);
    const { app, secret } = await liveApp(actor);
    const body = { currencies: [{ key: "coins", title: "Coins" }], products: [{ key: "pack", title: "Pack", kind: "once", google: "g_pack", gives: [{ currency: "coins", amount: 100 }] }], purchases: { google: APP } };
    expect((await worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) })).status).toBe(200);
    const file = JSON.stringify({ type: "service_account", project_id: "made-up-game", private_key: key.private_key, client_email: key.email });
    expect(await addOutsideKey(env.DB, actor, { kind: "google_purchases", app: app.id, package: APP, file })).not.toHaveProperty("refused");
    return app;
  }
  const buy = (app: App, id: string) =>
    appObject(env, app).countPurchase({ id: "ann" }, { store: "google", id, app: APP, product: "g_pack", kind: "once", quantity: 1, test: false, bought: Date.now(), ends: null, said: Date.now(), refunded: null }, { isTest: false, strangers: false }, room(1e9));
  const coins = (app: App) => runInDurableObject(appObject(env, app), ({ store }) => balanceOf(store, 1, rulesOf(store).currencies[0]!.id));
  const state = async (app: App) => {
    const row = await env.DB.prepare("SELECT wrong, state_json FROM outside_key WHERE app = ?").bind(app.id).first<{ wrong: string | null; state_json: string | null }>();
    return { wrong: row!.wrong, ...JSON.parse(row!.state_json ?? "{}") };
  };
  const gone = (...tokens: string[]) => Response.json({ voidedPurchases: tokens.map((purchaseToken) => ({ purchaseToken, voidedTimeMillis: String(Date.now()) })) });

  it("takes them back once a day, from where the last answer ended", async () => {
    const app = await shop("daily");
    for (const id of ["one", "two"]) expect(await buy(app, id)).toMatchObject({ counted: true, finish: false });
    vi.setSystemTime(NOW + HOUR);
    answer = () => gone("one", "never seen");
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 1 refunds taken back, 0 failed");
    expect([await coins(app), await state(app)]).toEqual([100, { wrong: null, asked: NOW + HOUR, asked_to: NOW + HOUR }]);
    expect(asked[0]!.query.get("startTime")).toBe(String(NOW + HOUR - BACK)); // Before the key came: it can stand in the place of an older one.
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 0 refunds taken back, 0 failed");
    vi.setSystemTime(NOW + 60 * DAY);
    answer = () => gone("one");
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 0 refunds taken back, 0 failed");
    // Google goes 30 days back at most.
    expect(Number(asked.at(-1)!.query.get("startTime"))).toBeGreaterThan(NOW + 30 * DAY);
  });

  it("goes on in the next hour with a list that is too long", async () => {
    const app = await shop("long");
    await buy(app, "last");
    vi.setSystemTime(NOW + HOUR);
    answer = (_, query) => {
      const page = Number(query.get("token") ?? 0);
      return Response.json({ voidedPurchases: page === 4 ? [{ purchaseToken: "last", voidedTimeMillis: "5" }] : [], tokenPagination: page < 4 ? { nextPageToken: String(page + 1) } : {} });
    };
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 0 refunds taken back, 0 failed");
    expect([asked.length, (await state(app)).next, (await state(app)).asked_to]).toEqual([3, "3", undefined]);
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 1 refunds taken back, 0 failed");
    // The start and the end of the list are those of the first question, because its next page belongs to that one.
    expect(asked.map(({ query }) => [query.get("startTime"), query.get("endTime")])).toEqual(Array(5).fill([String(NOW + HOUR - BACK), String(NOW + HOUR)]));
    expect([await coins(app), await state(app)]).toEqual([0, { wrong: null, asked: NOW + 2 * HOUR, asked_to: NOW + HOUR }]);
  });

  it("asks again for what an app could not take, and for what Google did not answer", async () => {
    const app = await shop("full");
    await buy(app, "one");
    await limitRows(app.id, 0);
    vi.setSystemTime(NOW + HOUR);
    answer = () => gone("one");
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 0 refunds taken back, 0 failed");
    expect([await coins(app), await state(app)]).toEqual([100, { wrong: null, asked: NOW + HOUR * 1.5 - DAY }]);
    await limitRows(app.id, 1e6);
    vi.setSystemTime(NOW + 2 * HOUR);
    answer = () => new Response(null, { status: 500 });
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 0 refunds taken back, 1 failed");
    expect(await state(app)).toEqual({ wrong: "unreachable", asked: NOW + 2 * HOUR });
    expect(logged.join()).not.toContain("google_key_failed");
    vi.setSystemTime(NOW + 26 * HOUR);
    answer = () => gone("one");
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 1 refunds taken back, 0 failed");
    expect([asked.at(-1)!.query.get("startTime"), await coins(app), (await state(app)).wrong]).toEqual([String(NOW + 26 * HOUR - BACK), 0, null]);
  });

  it("lets an app that cannot take refunds keep nobody else out", async () => {
    const full = [];
    for (let i = 0; i < 10; i++) full.push(await shop(`stuck ${i}`));
    // One of them has a key that this copy cannot open.
    for (const app of full.slice(1)) await limitRows(app.id, 0);
    await env.DB.prepare("UPDATE outside_key SET sealed = 'x' WHERE app = ?").bind(full[0]!.id).run();
    await env.DB.prepare("UPDATE outside_key SET state_json = json('{\"asked\":1,\"asked_to\":7}')").run();
    for (const app of full.slice(1)) await buy(app, "one");
    const last = await shop("behind them");
    await env.DB.prepare("UPDATE outside_key SET state_json = json('{\"asked\":2}') WHERE app = ?").bind(last.id).run();
    await buy(last, "one");
    vi.setSystemTime(NOW + HOUR);
    answer = () => gone("one");
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 0 refunds taken back, 0 failed");
    for (const app of full) expect(await state(app)).toEqual({ wrong: null, asked: NOW + HOUR * 1.5 - DAY, asked_to: 7 });
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 1 refunds taken back, 0 failed");
    expect(await coins(last)).toBe(0);
  });

  it("asks Google about a subscription before a refund ends it, and never makes more calls than a run may", async () => {
    const app = await shop("subs");
    await runInDurableObject(appObject(env, app), ({ store }) => {
      store.change(NOW, () => void saveRule(store, "items", { key: "crown", title: "Crown", off: false } as never));
      expect(saveSetup(store, setup.parse({ products: [{ key: "plus", title: "Plus", kind: "subscription", google: "g_plus", gives: [{ item: "crown", amount: 1 }] }] }) as never, NOW)).toMatchObject({ saved: true });
    });
    const sub = (id: string) => appObject(env, app).countPurchase({ id }, { store: "google", id, app: APP, product: "g_plus", kind: "subscription", quantity: 1, test: false, bought: NOW, ends: NOW + 30 * DAY, said: NOW, refunded: null }, { isTest: false, strangers: false }, room(1e9));
    const crowns = () => runInDurableObject(appObject(env, app), ({ store }) => store.all<{ id: string }>("SELECT external_id AS id FROM owned JOIN player ON number = player ORDER BY number").map(({ id }) => id));
    const many = Array.from({ length: 50 }, (_, i) => `sub-${i}`);
    for (const id of many) expect(await sub(id)).toMatchObject({ counted: true });
    vi.setSystemTime(NOW + HOUR);
    const ends = (id: string) => (id === "sub-0" || id === "sub-49" ? "2026-12-23T12:30:00Z" : "2027-01-22T12:00:00Z");
    const list = gone(...many);
    const text = await list.text();
    vi.setSystemTime(NOW + HOUR + 60_000);
    answer = (path) => (path.includes("/subscriptionsv2/") ? Response.json(plus({ lineItems: [{ productId: "g_plus", expiryTime: ends(path.split("/tokens/")[1]!) }] })) : new Response(text));
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 1 refunds taken back, 0 failed");
    expect(asked).toHaveLength(39); // And one for the token.
    expect([(await crowns()).length, (await state(app)).asked_to]).toEqual([49, undefined]);
    // The next run asks only about those that are left.
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 1 refunds taken back, 0 failed");
    expect(asked).toHaveLength(39 + 1 + 12);
    expect(await crowns()).toEqual(many.slice(1, -1));
  });

  it("keeps its place when a restore begins while Google answers", async () => {
    const app = await shop("restore");
    await buy(app, "one");
    vi.setSystemTime(NOW + HOUR);
    answer = async () => {
      await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ?").bind(app.id).run();
      return gone("one");
    };
    expect(await askForRefunds(env, Date.now())).toBe("0 apps asked, 0 refunds taken back, 0 failed");
    expect([await coins(app), await state(app)]).toEqual([100, { wrong: null, asked: NOW + HOUR * 1.5 - DAY }]);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(app.id).run();
    vi.setSystemTime(NOW + 2 * HOUR);
    answer = () => gone("one");
    expect(await askForRefunds(env, Date.now())).toBe("1 apps asked, 1 refunds taken back, 0 failed");
  });

  it("does not call a key good that Google lets confirm nothing", async () => {
    const app = await shop("no confirm");
    await env.DB.prepare("UPDATE outside_key SET wrong = 'no_confirm' WHERE app = ?").bind(app.id).run();
    answer = () => new Response(null, { status: 500 });
    await askForRefunds(env, Date.now());
    expect((await state(app)).wrong).toBe("no_confirm");
    vi.setSystemTime(NOW + 25 * HOUR);
    answer = () => gone();
    expect(await askForRefunds(env, Date.now())).toMatch(/^1 apps asked/);
    expect((await state(app)).wrong).toBe("no_confirm");
  });

  it("marks a key that Google refuses and tells the owner, and the other apps go on", async () => {
    const [bad, good] = [await shop("bad"), await shop("good")];
    await buy(good, "one");
    vi.setSystemTime(NOW + HOUR);
    let first = true;
    answer = () => (first ? ((first = false), new Response(null, { status: 403 })) : gone("one"));
    expect(await askForRefunds(env, Date.now())).toMatch(/^1 apps asked, \d refunds taken back, 1 failed$/);
    expect([(await state(bad)).wrong, (await state(good)).wrong].sort()).toEqual(["no_access", null]);
    expect(logged.join()).toContain("google_key_failed");
    expect(logged.join()).not.toMatch(/iam\.gserviceaccount|made-up-access/);
  });
});
