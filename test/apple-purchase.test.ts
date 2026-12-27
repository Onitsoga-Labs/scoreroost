import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import { balanceOf } from "../worker/app-object/currency";
import { savePart } from "../worker/app-object/parts";
import { rulesOf } from "../worker/app-object/setup";
import { APPLE_ROOT, appleNews, applePurchase, readApple } from "../worker/apple-purchase";
import { createTestApp, type App } from "../worker/apps";
import { newsFromApple } from "../worker/refunds";
import { SITE, liveApp, studioOf, worker } from "./agent";
import { madeChain, part } from "./apple";
import { appNow, limitRows, room } from "./room";

/* What Apple signed. The certificates are made here, so nothing in this file was ever tried with a text from Apple. */

const NOW = Date.now(); // A purchase must be from the last few days.
const DAY = 86_400_000;
let ours: Awaited<ReturnType<typeof madeChain>>;
beforeAll(async () => void (ours = await madeChain()));

const bought = (more: object = {}) => ({
  transactionId: "2000000001", originalTransactionId: "2000000001", bundleId: "com.example.game", productId: "com.example.game.coins", purchaseDate: NOW, originalPurchaseDate: NOW,
  quantity: 1, type: "Consumable", inAppOwnershipType: "PURCHASED", signedDate: NOW, environment: "Production", storefront: "PRT", ...more,
});
const subscribed = (more: object = {}) => bought({ type: "Auto-Renewable Subscription", transactionId: "2000000009", originalTransactionId: "2000000005", productId: "com.example.game.plus", expiresDate: NOW + 30 * DAY, ...more });
const read = async (body: object) => applePurchase(await ours.sign(body), ours.root);

describe("the three certificates", () => {
  const body = { signedDate: NOW, hello: "there" };

  it("must lead to the root of Apple, whose SHA-256 is the one that Apple publishes", async () => {
    expect(APPLE_ROOT).toBe("63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179");
    const text = await ours.sign(body);
    expect(await readApple(text, ours.root)).toEqual(body);
    expect(await readApple(text, ours.root)).toEqual(body); // From the chain that is remembered.
    expect(await readApple(text)).toBeNull(); // It was good for another root, and is not for this one.
    expect(await readApple(text, (await madeChain()).root)).toBeNull();
  });

  it("must be three, in their order, and signed by each other", async () => {
    const [leaf, middle, top] = ours.x5c as [string, string, string];
    const other = await madeChain();
    for (const x5c of [[middle, leaf, top], [leaf, top, middle], [top, middle, leaf], [leaf, middle], [leaf, middle, top, top], [leaf, top, top], [leaf, other.x5c[1], top], [leaf, other.x5c[1], other.x5c[2]], [other.x5c[0], middle, top], [], ["AAAA", middle, top], "AAAA", undefined])
      for (const root of [ours.root, other.root]) expect(await readApple(await ours.sign(body, { x5c }), root), JSON.stringify(x5c)?.slice(0, 40)).toBeNull();
  });

  it("must have the marks of Apple, and only the upper two may sign others", async () => {
    for (const wrong of [{ leafMark: null }, { middleMark: null }, { leafMark: "1.2.840.113635.100.6.11.2" }, { middleCa: false }, { leafCa: true }]) {
      const chain = await madeChain(wrong);
      expect(await readApple(await chain.sign(body), chain.root), JSON.stringify(wrong)).toBeNull();
    }
  });

  it("must be good on the day of the signature, and not today", async () => {
    const old = await madeChain({ from: NOW - 800 * DAY, to: NOW - 400 * DAY });
    const at = async (signedDate: unknown) => (await readApple(await old.sign({ signedDate }), old.root)) !== null;
    expect([await at(NOW - 500 * DAY), await at(NOW), await at(NOW - 801 * DAY), await at(undefined), await at("today")]).toEqual([true, false, false, false, false]);
  });
});

describe("a text", () => {
  it("counts only with the signature of its first certificate", async () => {
    const text = await ours.sign({ signedDate: NOW });
    const [head, body, signature] = text.split(".") as [string, string, string];
    const other = (await (await madeChain()).sign({ signedDate: NOW }, { x5c: ours.x5c })).split(".")[2];
    for (const wrong of [
      `${head}.${part({ signedDate: NOW, more: 1 })}.${signature}`, `${head}.${body}.${other}`, `${head}.${body}.`, `${head}.${body}`, `${text}.${signature}`, "", "a.b.c", `${head}.${body}.${signature.slice(4)}`,
      // Another way to sign, which would let anybody write a text.
      `${part({ alg: "none", x5c: ours.x5c })}.${body}.`, await ours.sign({ signedDate: NOW }, { alg: "HS256" }), await ours.sign({ signedDate: NOW }, { alg: "none" }),
    ])
      expect(await readApple(wrong, ours.root), wrong.slice(-30)).toBeNull();
  });
});

describe("a transaction", () => {
  it("says what was bought, and which ID stays the same", async () => {
    const same = { store: "apple", app: "com.example.game", product: "com.example.game.coins", quantity: 1, test: false, bought: NOW, ends: null, said: NOW, refunded: null };
    expect(await read(bought())).toEqual({ ...same, id: "2000000001", kind: "once" });
    expect(await read(bought({ type: "Non-Renewing Subscription", quantity: 3, transactionId: "7" }))).toEqual({ ...same, id: "7", kind: "once", quantity: 3 });
    // A permanent one that comes back on a new device has a new transaction.
    expect(await read(bought({ type: "Non-Consumable", transactionId: "8" }))).toMatchObject({ id: "2000000001", kind: "permanent" });
    expect(await read(subscribed())).toMatchObject({ id: "2000000005", kind: "subscription", ends: NOW + 30 * DAY });
    for (const environment of ["Sandbox", "SANDBOX", "Xcode"]) expect(await read(bought({ environment }))).toMatchObject({ test: true });
    expect(await read(bought({ environment: "PRODUCTION" }))).toMatchObject({ test: false });
    expect(await read(bought({ revocationDate: NOW + 5, revocationReason: 1 }))).toMatchObject({ refunded: NOW + 5 });
  });

  it("is no refund when the player changed to a bundle: the subscription only ends", async () => {
    expect(await read(subscribed({ revocationDate: NOW + DAY, revocationReason: 2 }))).toMatchObject({ refunded: null, ends: NOW + DAY });
  });

  it("is refused when a field is missing or a kind is new", async () => {
    for (const wrong of [{ type: "Something" }, { transactionId: undefined }, { bundleId: 5 }, { purchaseDate: -1 }, { type: "Auto-Renewable Subscription" }, { quantity: 1.5 }]) expect(await read(bought(wrong)), JSON.stringify(wrong)).toBeNull();
  });
});

describe("news from Apple", () => {
  const news = async (notificationType: string, transaction: object | null, more: object = {}, data: object = {}) =>
    ours.sign({
      notificationType, notificationUUID: "1", version: "2.0", signedDate: NOW + 9,
      data: { bundleId: "com.example.game", environment: "Production", ...(transaction && { signedTransactionInfo: await ours.sign(transaction) }), ...data },
      ...more,
    });

  it("says what happened to which purchase", async () => {
    const what = async (type: string, transaction: object) => (await appleNews(await news(type, transaction), ours.root))!.what;
    const gone = { revocationDate: NOW + 5, revocationReason: 0 };
    expect([await what("REFUND", bought(gone)), await what("REVOKE", bought(gone)), await what("REFUND_REVERSED", bought()), await what("DID_RENEW", subscribed()), await what("EXPIRED", subscribed())]).toEqual(["refunded", "refunded", "reversed", "renewed", "renewed"]);
    expect(await what("REFUND", subscribed({ revocationDate: NOW + 5, revocationReason: 2 }))).toBe("renewed");
    for (const type of ["REFUND_DECLINED", "SUBSCRIBED", "PRICE_INCREASE", "SOMETHING_NEW"]) expect(await appleNews(await news(type, bought()), ours.root)).toEqual({ app: "com.example.game" });
    expect(await appleNews(await news("TEST", null), ours.root)).toEqual({ app: "com.example.game" });
  });

  it("needs both signatures, and the same app in both", async () => {
    const other = await madeChain();
    const signedTransactionInfo = await other.sign(bought({ revocationDate: NOW }));
    expect(await appleNews(await news("REFUND", null, {}, { signedTransactionInfo }), ours.root)).toBeNull();
    expect(await appleNews(await news("REFUND", bought({ bundleId: "com.example.other", revocationDate: NOW })), ours.root)).toBeNull();
    expect(await appleNews(await other.sign({ notificationType: "TEST", signedDate: NOW }), ours.root)).toBeNull();
  });

  const rows = (app: App) => runInDurableObject(appObject(env, app), ({ store }) => store.all<{ refunded: number | null; player: number | null }>("SELECT refunded, player FROM purchase"));
  const coins = (app: App) => runInDurableObject(appObject(env, app), ({ store }) => balanceOf(store, 1, rulesOf(store).currencies[0]!.id));

  it("takes back a refund in its own app, once, and tells Apple when it could not", async () => {
    const actor = await studioOf(env.DB, "apple news");
    const { app, secret, key } = await liveApp(actor);
    const setUp = (body: object) => worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
    const send = async (type: string, transaction: object | null, data: object = {}) => newsFromApple(env, await appNow(app.id), await news(type, transaction, {}, data), ours.root);
    const refund = bought({ revocationDate: NOW + 5, revocationReason: 0, signedDate: NOW + 5 });
    expect(await send("TEST", null)).toMatchObject({ refused: "part_off", part: "purchases" });
    const set = await setUp({ currencies: [{ key: "coins", title: "Coins" }], products: [{ key: "pack", title: "Pack", kind: "once", apple: "com.example.game.coins", gives: [{ currency: "coins", amount: 100 }] }], purchases: { apple: ["com.example.game"] } });
    expect(await set.json()).toMatchObject({ saved: true });
    expect(await send("TEST", null)).toEqual({ changed: 0 });
    expect(await send("TEST", null, { bundleId: "com.example.other" })).toMatchObject({ refused: "other_store_app" });

    const fact = (await read(bought()))!;
    expect(await appObject(env, app).countPurchase({ id: "ann" }, fact, { isTest: false, strangers: false }, room(1e9))).toMatchObject({ counted: true, gave: [{ currency: "coins", amount: 100 }], finish: true });
    expect(await coins(app)).toBe(100);
    // A full day: Apple gets no 2xx, so it sends the news again.
    await limitRows(app.id, 0);
    expect(await send("REFUND", refund)).toHaveProperty("refused");
    expect([await coins(app), (await rows(app))[0]!.refunded]).toEqual([100, null]);
    await env.DB.prepare("UPDATE app SET limits_json = NULL WHERE id = ?").bind(app.id).run();
    await limitRows(app.id, 1e6);
    expect(await send("REFUND", refund)).toEqual({ changed: 1 });
    expect(await send("REFUND", refund)).toEqual({ changed: 0 });
    expect([await coins(app), (await rows(app))[0]!.refunded]).toEqual([0, NOW + 5]);

    // The address itself takes only Apple's own root.
    const post = (body: string, at = key) => worker(`${SITE}/v1/public/${at}/purchases/apple`, { method: "POST", body });
    const res = await post(JSON.stringify({ signedPayload: await news("REFUND", refund) }));
    expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([422, "bad_purchase"]);
    expect([(await post("{}")).status, (await post("x")).status, (await post(JSON.stringify({ signedPayload: "x".repeat(70_000) }))).status, (await post("{}", "sr_pk_nothing")).status]).toEqual([400, 400, 413, 401]);
  });

  it("takes back a refund of what is here while purchases are off or the app is not named, and marks nothing new", async () => {
    const { app, secret } = await liveApp(await studioOf(env.DB, "apple off"));
    const setUp = async (body: object) => expect(await (await worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) })).json()).toMatchObject({ saved: true });
    const send = async (type: string, transaction: object) => newsFromApple(env, await appNow(app.id), await news(type, transaction), ours.root);
    await setUp({ currencies: [{ key: "coins", title: "Coins" }], products: [{ key: "pack", title: "Pack", kind: "once", apple: "com.example.game.coins", gives: [{ currency: "coins", amount: 100 }] }], purchases: { apple: ["com.example.game"] } });
    const [one, two] = [bought({ transactionId: "off-1" }), bought({ transactionId: "off-2" })];
    const gone = (one: object) => ({ ...one, revocationDate: NOW + 5, revocationReason: 0, signedDate: NOW + 5 });
    for (const each of [one, two]) expect(await appObject(env, app).countPurchase({ id: "ann" }, (await read(each))!, { isTest: false, strangers: false }, room(1e9))).toMatchObject({ counted: true });
    await setUp({ purchases: null });
    expect(await send("REFUND", gone(one))).toEqual({ changed: 1 });
    expect(await coins(app)).toBe(100);
    expect(await send("REFUND", gone(bought({ transactionId: "never seen" })))).toMatchObject({ refused: "part_off" });
    await setUp({ purchases: { apple: ["com.example.other"] } });
    expect(await send("REFUND", gone(two))).toEqual({ changed: 1 });
    expect(await coins(app)).toBe(0);
    expect(await send("REFUND", gone(bought({ transactionId: "never seen" })))).toMatchObject({ refused: "other_store_app" });
    expect(await rows(app)).toHaveLength(2);
  });

  it("keeps the sandbox out of a live app, and the shop out of a test app", async () => {
    const actor = await studioOf(env.DB, "apple sandbox");
    const { app } = await liveApp(actor);
    const test = (await createTestApp(env, actor, app)) as App;
    const gone = (more: object) => bought({ revocationDate: NOW + 5, revocationReason: 0, ...more });
    for (const [at, environment, kept] of [[app, "Sandbox", 0], [app, "Production", 1], [test, "Production", 0], [test, "Sandbox", 1]] as const) {
      await runInDurableObject(appObject(env, at), async (object) => {
        const { store } = object;
        store.change(store.now(), () => store.all("DELETE FROM purchase"));
        store.change(store.now(), () => savePart(store, "purchases", { apple: ["com.example.game"], google: null, from: "server", test: false }));
      });
      // Nobody sent this purchase yet. Its mark says no when it comes.
      expect(await newsFromApple(env, await appNow(at.id), await news("REFUND", gone({ environment })), ours.root)).toEqual({ changed: kept });
      expect(await rows(at)).toEqual(kept ? [{ refunded: NOW + 5, player: null }] : []);
    }
  });
});
