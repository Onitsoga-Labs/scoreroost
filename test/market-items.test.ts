import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build, fileOf } from "../scripts/site";
import { BATCH, BEGIN, BUY, BUY_KEY, COUNTED, FROM_APPLE, FROM_GOOGLE, NOW_COSTS, PACK, REFUNDED_AT, SETUP, SHARED, SINGLE, codeOf, refund, saysOf } from "../site/market/loot";
import { appObject } from "../worker/app-object";
import { addPoints, balanceOf } from "../worker/app-object/currency";
import { makeCodes, redeemCode, saveBatch } from "../worker/app-object/gift-codes";
import { buyItem, giveAll, itemsOf, wearItem, wornOf } from "../worker/app-object/items";
import { countPurchase, purchaseNews } from "../worker/app-object/purchases";
import { countLook } from "../worker/app-object/score";
import { rulesOf, saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { appleNews, applePurchase } from "../worker/apple-purchase";
import { GIFT_CODES, GIFT_CODE_TRIES } from "../worker/numbers";
import { codeBatch, eventKey, itemBuy, purchaseSent, setup } from "../worker/schemas";
import { madeChain } from "./apple";
import { room } from "./room";

/* /items shows a refund, a shop and gift codes. Here the engine says the same, with a purchase that a made-up certificate signed. */

const LOTS = room(1e9);
const NOW = Date.parse(REFUNDED_AT);
const WHO = { id: "u_1001" };
const REAL = { isTest: false, strangers: false };
const read = (code: string) => JSON.parse(code.replaceAll("**", ""));
let keys = 0;
/** An app with the setup of the page, and its player with nothing. */
const inside = (name: string, run: (store: Store) => unknown) =>
  runInDurableObject(appObject(env, { id: `market items ${name}`, jurisdiction: "eu" }), async ({ store }) => {
    expect(saveSetup(store, setup.parse(read(SETUP)) as never, NOW - 1000)).toMatchObject({ saved: true });
    countLook(store, WHO.id, { avatar: 1 }, NOW - 1000, LOTS, NOW - 1000);
    store.change(NOW, () => store.all("INSERT INTO endpoint (id, url, events_json, created) VALUES ('w', 'https://hooks.example.test', '[\"purchase.refunded\"]', 0)"));
    await run(store);
  });
const points = (store: Store, currency: string, amount: number) => expect(addPoints(store, WHO.id, { currency, amount, reason: "test", to_zero: false }, `p${++keys}`, LOTS, NOW)).not.toHaveProperty("refused");
const balance = (store: Store, currency: string) => balanceOf(store, 1, rulesOf(store).currencies.find(({ key }) => key === currency)!.id);
const owned = (store: Store) => Object.fromEntries((itemsOf(store, WHO, NOW) as { items: { item: string; amount: number }[] }).items.map(({ item, amount }) => [item, amount]));

const chain = await madeChain({ from: Date.parse("2026-06-01T00:00:00Z") });
/** The crown pack as Apple would sign it, and the news of its refund. */
async function pack(id: string) {
  const one = { transactionId: id, originalTransactionId: id, bundleId: "com.example.game", productId: "com.example.crownpack", purchaseDate: NOW - 5000, type: "Consumable", environment: "Production", signedDate: NOW - 5000 };
  const fact = (await applePurchase(await chain.sign(one), chain.root))!;
  const tell = async (notificationType: string, more: object) => {
    const news = (await appleNews(await chain.sign({ notificationType, signedDate: NOW, data: { bundleId: one.bundleId, signedTransactionInfo: await chain.sign({ ...one, signedDate: NOW, ...more }) } }), chain.root))!;
    return [{ ...news.fact!, what: news.what!, at: NOW }];
  };
  return { fact, refunded: await tell("REFUND", { revocationDate: NOW, revocationReason: 0 }), reversed: await tell("REFUND_REVERSED", {}) };
}

it("takes back for every place of the slider what the page says, and keeps a crown that was won", async () => {
  for (let left = 0; left <= PACK; left += 10)
    for (const won of [false, true]) {
      const { fact, refunded, reversed } = await pack(`t${left}${won}`);
      await inside(`refund ${left} ${won}`, (store) => {
        const said = countPurchase(store, WHO, fact, REAL, LOTS, NOW);
        expect(JSON.stringify(said)).toBe(JSON.stringify(read(COUNTED)));
        expect(countPurchase(store, WHO, fact, REAL, LOTS, NOW)).toMatchObject({ again: true, gave: [], finish: true });
        if (left < PACK) points(store, "gems", left - PACK);
        if (won) store.change(NOW, () => giveAll(store, { number: 1, id: WHO.id }, [{ item: "crown", amount: 1 }], "goal:quest", NOW));
        expect([balance(store, "gems"), owned(store)]).toEqual([left, { crown: 1 }]);

        expect(purchaseNews(store, refunded as never, false, LOTS, NOW)).toEqual({ changed: 1 });
        const { taken, short } = refund(left);
        expect([balance(store, "gems"), left - taken, PACK - taken, owned(store)]).toEqual([0, 0, short, won ? { crown: 1 } : {}]);
        const [sent] = store.all<{ body: string }>("SELECT body FROM outbox WHERE kind = 'purchase.refunded'");
        expect(sent!.body).toBe(JSON.stringify(read(codeOf("refunded", left).code)));

        // Apple cancels the refund: what it took comes again.
        expect(purchaseNews(store, reversed as never, false, LOTS, NOW)).toEqual({ changed: 1 });
        expect([balance(store, "gems"), owned(store)]).toEqual([left, { crown: 1 }]);
      });
    }
});

it("says the same number of gems in the words and in the webhook", () => {
  for (let left = 0; left <= PACK; left += 10) {
    const { big, small } = saysOf("refunded", left);
    const { short } = read(codeOf("refunded", left).code).data;
    expect(short).toEqual(left === PACK ? [] : [{ currency: "gems", amount: PACK - left }]);
    expect(big).toContain(left ? `${left} gems` : "no gems left");
    if (short.length) expect(small).toContain(`${PACK - left}`);
    expect(saysOf("bought", left).big).toContain(left ? `${left} gems` : "No gems");
  }
});

it("sells the crown at the price of the page, and says the new one after a change", () =>
  inside("shop", (store) => {
    const body = itemBuy.parse(read(BUY));
    eventKey.parse(BUY_KEY);
    points(store, "coins", 1000);
    const sent = read(SETUP);
    const cost = (amount: number) => expect(saveSetup(store, setup.parse({ items: [{ ...sent.items[0], price: { currency: "coins", amount } }] }) as never, NOW)).toMatchObject({ saved: true });
    cost(NOW_COSTS);
    expect(buyItem(store, WHO, body, "a", LOTS, NOW)).toEqual({ refused: "price_changed", price: { currency: "coins", amount: NOW_COSTS } });
    expect([balance(store, "coins"), owned(store)]).toEqual([1000, {}]);
    cost(body.price.amount);
    expect(buyItem(store, WHO, body, "b", LOTS, NOW)).toEqual({ duplicate: false, gave: [{ item: "crown", amount: 1 }], balance: 500 });
    expect(buyItem(store, WHO, body, "c", LOTS, NOW)).toEqual({ refused: "item_full" });
    // Out of the shop, and the player keeps it. Others see it because of `show`.
    saveSetup(store, setup.parse({ items: [{ ...sent.items[0], price: null }] }) as never, NOW);
    expect(buyItem(store, WHO, body, "d", LOTS, NOW)).toEqual({ refused: "not_for_sale" });
    expect(owned(store)).toEqual({ crown: 1 });
    expect(wearItem(store, WHO, "head", "crown", LOTS, NOW)).toEqual({ worn: { head: "crown" } });
    const row = store.all<{ worn_json: string; hidden: number; restricted: number }>("SELECT worn_json, hidden, restricted FROM player")[0]!;
    expect(wornOf(store, row)).toEqual({ head: "crown" });
    saveSetup(store, setup.parse({ item_use: null }) as never, NOW);
    expect(wornOf(store, row)).toBeUndefined();
  }));

it("takes both bodies of a purchase", () => {
  for (const body of [FROM_APPLE, FROM_GOOGLE]) expect(purchaseSent.parse(read(body))).toEqual(read(body));
});

it("makes and redeems the codes as the page says", () =>
  inside("codes", (store) => {
    const batch = codeBatch.parse(read(BATCH));
    const open = { player: false, guests: false };
    const use = (code: string, closed = open) => redeemCode(store, WHO, code, closed, `c${++keys}`, LOTS, NOW) as { refused?: string; gave?: object[] };
    expect(saveBatch(store, "launch", batch, LOTS, NOW)).toMatchObject({ result: "created" });
    expect(use(SHARED).gave).toEqual(read(BATCH).gives);
    expect(use(SHARED).refused).toBe("gift_code_had");

    const { code: _, most: __, ...single } = batch;
    expect(saveBatch(store, "press", { ...single, from: "server" }, LOTS, NOW)).toMatchObject({ result: "created" });
    const { codes } = makeCodes(store, "press", 2, "k", LOTS, NOW) as { codes: string[] };
    expect(codes[0]).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/);
    expect(SINGLE).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/);
    // Behind the closed door only a code that works once still does.
    const shut = { player: true, guests: false };
    expect(use("SOMETHING9", shut).refused).toBe("gift_code_tries");
    expect(use(codes[0]!.replaceAll("-", ""), shut).gave).toBeDefined();
    expect(use(codes[1]!.replaceAll("-", "")).refused).toBe("gift_code_had");
    expect(store.all("SELECT 1 FROM code_once")).toHaveLength(1);
    expect(JSON.stringify(store.all("SELECT * FROM code_once"))).not.toContain(codes[1]!.replaceAll("-", ""));
    expect([GIFT_CODES.a_call, GIFT_CODE_TRIES.player]).toEqual([1000, 20]); // The heading says "a thousand" in words.
  }));

it("shows the finished refund without the script, and what nobody has tried", () => {
  const html = build(undefined, true)[fileOf("/items")]!;
  const { big, small } = saysOf("refunded", BEGIN);
  for (const text of [big, small, `${BEGIN} gems before`, "No real purchase or refund has gone through them."]) expect(html).toContain(text);
  expect(html).toMatch(/<input[^>]*id="left"[^>]*hidden/);
  expect(html).toMatch(/<button[^>]*id="refund"[^>]*hidden/);
});
