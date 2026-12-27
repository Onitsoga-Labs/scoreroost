import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { award, balanceOf } from "../worker/app-object/currency";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { changeItem, consumeItem, giveItem } from "../worker/app-object/items";
import { mergePlayers } from "../worker/app-object/merge";
import { startGuest } from "../worker/app-object/made";
import { copyOf } from "../worker/app-object/person";
import { type Counted, type Fact, type News, boughtLeft, countPurchase, purchaseNews, purchasesOf } from "../worker/app-object/purchases";
import { countLook } from "../worker/app-object/score";
import { rulesOf, saveRule, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { restoreRules } from "../worker/restore-rules";
import { setup } from "../worker/schemas";
import { room } from "./room";

/* Purchases, from the moment that a store confirmed them: each counts once, and goes after a refund. What the stores say is written here by hand. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const [ANN, BOB] = [1, 2];
const REAL = { isTest: false, strangers: false };
const PRODUCTS = [
  { key: "pack", title: "Pack", kind: "once", apple: "g.pack", google: "g_pack", gives: [{ currency: "coins", amount: 100 }, { item: "potion", amount: 2 }] },
  { key: "hat", title: "Hat", kind: "permanent", apple: "g.hat", google: "g_hat", gives: [{ item: "hat", amount: 1 }] },
  { key: "plus", title: "Plus", kind: "subscription", apple: "g.plus", google: "g_plus", gives: [{ item: "crown", amount: 1 }] },
  { key: "max", title: "Max", kind: "subscription", apple: "g.max", google: "g_max", gives: [{ item: "crown", amount: 1 }, { item: "hat", amount: 1 }] },
  { key: "both", title: "Both", kind: "once", apple: "g.both", gives: [{ item: "hat", amount: 1 }] },
];
const thing = (key: string, more: object = {}) => ({ key, title: key, off: false, ...more });
const setUp = (store: Store, sent: object, now = NOW) => saveSetup(store, setup.parse(sent) as never, now);
function fill(store: Store) {
  store.change(NOW, () => {
    saveRule(store, "items", thing("potion", { stack: true, most: 10 }));
    saveRule(store, "items", thing("hat"));
    saveRule(store, "items", thing("crown"));
  });
  expect(setUp(store, { currencies: [{ key: "coins", title: "Coins", most: 250 }], products: PRODUCTS, purchases: { apple: ["com.example.game"], google: "com.example.game" } })).toMatchObject({ saved: true });
  for (const id of ["ann", "bob"]) countLook(store, id, { avatar: 1 }, NOW, LOTS, NOW);
}
const inside = (name: string, run: (store: Store, object: AppObject) => unknown) =>
  runInDurableObject(appObject(env, { id: `purchases ${name}`, jurisdiction: "eu" }), async (object) => (fill(object.store), await run(object.store, object)));

let ids = 0;
const fact = (more: Partial<Fact> = {}): Fact => {
  const store = more.store ?? "apple";
  const product = { once: "pack", permanent: "hat", subscription: "plus" }[more.kind ?? "once"];
  return { store, id: `t${++ids}`, app: "com.example.game", product: store === "apple" ? `g.${product}` : `g_${product}`, kind: "once", quantity: 1, test: false, bought: NOW, ends: more.kind === "subscription" ? NOW + 30 * DAY : null, said: NOW, refunded: null, ...more };
};
const count = (store: Store, id: string, one: Fact, now = NOW, by = REAL) => countPurchase(store, { id }, one, by, LOTS, now) as Counted & { refused?: string };
const news = (store: Store, what: News["what"], one: object, now = NOW, isTest = false) => purchaseNews(store, [{ at: now, ...one, what } as News], isTest, LOTS, now);
const refund = (store: Store, one: Fact, now = NOW + 1) => news(store, "refunded", { ...one, refunded: now, said: now, at: now }, now);
const item = (store: Store, key: string) => rulesOf(store).items.find((one) => one.key === key)!.id;
const coins = (store: Store, player = ANN) => balanceOf(store, player, rulesOf(store).currencies[0]!.id);
const owned = (store: Store, player = ANN) =>
  Object.fromEntries(store.all<{ item: number; amount: number; ends: number | null; earned: number }>("SELECT * FROM owned WHERE player = ?", player).map((one) => [rulesOf(store).items.find(({ id }) => id === one.item)!.key, [one.amount, one.ends, one.earned]]));
const row = (store: Store) => store.all<Record<string, any>>("SELECT * FROM purchase").at(-1)!;
const spend = (store: Store, amount: number, player = ANN) => store.change(NOW, () => award(store, { number: player, id: "" }, rulesOf(store).currencies[0]!, -amount, "call:spend", NOW));
const messages = (store: Store) => store.all<{ kind: string; body: string }>("SELECT * FROM outbox WHERE kind GLOB 'purchase.*' ORDER BY rowid");

describe("counting", () => {
  it("gives what a bundle holds, and takes it back", () =>
    inside("bundle", (store) => {
      store.change(NOW, () => saveRule(store, "items", thing("box", { holds: [{ currency: "coins", amount: 10 }, { item: "potion", amount: 1 }, { item: "crown", amount: 1 }] })));
      const box = (kind: string) => setUp(store, { products: [{ key: "crate", title: "Crate", kind, apple: "g.crate", gives: [{ item: "box", amount: 2 }] }] });
      // Only a player who has one can lose it again, so the other kinds hold no bundle.
      for (const kind of ["permanent", "subscription"]) expect(box(kind)).toMatchObject({ refused: "bad_request", product: "crate" });
      expect(box("once")).toMatchObject({ saved: true });
      const one = fact({ product: "g.crate" });
      expect(count(store, "ann", one)).toMatchObject({ counted: true, gave: [{ currency: "coins", amount: 20 }, { item: "potion", amount: 2 }, { item: "crown", amount: 1 }] });
      expect([coins(store), owned(store)]).toEqual([20, { potion: [2, null, 0], crown: [1, null, 0] }]);
      refund(store, one);
      expect([coins(store), owned(store)]).toEqual([0, {}]);
    }));
  it("gives once what the product says, whoever sends it", () =>
    inside("once", (store) => {
      const one = fact({ quantity: 2 });
      expect(count(store, "ann", one)).toEqual({ counted: true, again: false, product: "pack", gave: [{ currency: "coins", amount: 200 }, { item: "potion", amount: 4 }], ends_at: null, test: false, finish: true });
      expect(count(store, "ann", one)).toEqual({ counted: true, again: true, product: "pack", gave: [], ends_at: null, test: false, finish: true });
      expect(count(store, "bob", one)).toMatchObject({ refused: "purchase_used" });
      expect([coins(store), owned(store), coins(store, BOB)]).toEqual([200, { potion: [4, null, 0] }, 0]);
      // The same number at the other store is another purchase, and Google has to be told.
      expect(count(store, "bob", fact({ store: "google", id: one.id }))).toMatchObject({ again: false, finish: false });
      // Nothing of ours opens it at the store.
      const text = JSON.stringify(store.all("SELECT * FROM purchase"));
      expect(text).not.toContain(one.id);
      expect(store.all("SELECT source FROM flow")).toContainEqual({ source: "purchase:pack" });
    }));

  it("counts once when the same purchase comes twice at the same moment", () =>
    inside("twice", async (store, object) => {
      const one = fact({ bought: Date.now(), said: Date.now() }); // The object asks the real clock.
      const said = (await Promise.all(["ann", "ann", "bob"].map((id) => object.countPurchase({ id }, one, REAL, LOTS)))) as (Counted & { refused?: string })[];
      expect(said.map(({ again, refused }) => refused ?? again)).toEqual([false, true, "purchase_used"]);
      expect(coins(store)).toBe(100);
    }));

  it("gives all that was paid for: over the most, and what is off", () =>
    inside("off", (store) => {
      count(store, "ann", fact({ quantity: 6 }));
      expect([coins(store), owned(store).potion![0]]).toEqual([600, 12]);
      expect(setUp(store, { currencies: [{ key: "coins", title: "Coins", off: true }], products: [{ ...PRODUCTS[0], off: true }] })).toMatchObject({ saved: true });
      expect(count(store, "bob", fact())).toMatchObject({ counted: true, gave: [{ currency: "coins", amount: 100 }, { item: "potion", amount: 2 }] });
    }));

  it("makes a new player, and keeps out who is gone or only kept, but for what a server sends for a kept one", () =>
    inside("who", (store, object) => {
      expect(count(store, "new", fact())).toMatchObject({ counted: true });
      expect(count(store, "pl_unknown", fact())).toHaveProperty("refused");
      object.restrict("bob", true, LOTS);
      expect(count(store, "bob", fact())).toMatchObject({ counted: true });
      expect(store.all("SELECT count(*) AS n FROM purchase")).toEqual([{ n: 2 }]);
    }));

  it("says why it takes none, and writes nothing", () =>
    inside("refusals", (store) => {
      const why = (more: Partial<Fact>, by = REAL) => count(store, "ann", fact(more), NOW, by).refused;
      expect([
        why({ app: "com.example.other" }), why({ store: "google", app: "com.example.other" }), why({ product: "g.none" }), why({ product: "g_pack" }), why({ product: "g.hat" }), why({ quantity: 0 }), why({ quantity: 101 }),
        why({ test: true }), why({}, { isTest: true, strangers: false }), why({ waits: true }), why({ refunded: NOW }), why({ bought: NOW - 91 * DAY }),
      ]).toEqual([
        "other_store_app", "other_store_app", "unknown_product", "unknown_product", "bad_purchase", "bad_purchase", "bad_purchase", "test_purchase", "real_purchase", "purchase_waits", "purchase_refunded", "purchase_too_old",
      ]);
      expect(store.all("SELECT * FROM purchase")).toEqual([]);
      // A permanent one is never too old: it comes back on a new phone.
      expect(count(store, "ann", fact({ kind: "permanent", bought: NOW - 900 * DAY }))).toMatchObject({ counted: true });
      expect(count(store, "ann", fact({ test: true }), NOW, { isTest: true, strangers: false })).toMatchObject({ counted: true, test: true });
      setUp(store, { purchases: { apple: ["com.example.game"], test: true } });
      expect([why({ test: true }), why({ store: "google" })]).toEqual([undefined, "other_store_app"]);
      setUp(store, { purchases: null });
      expect(why({})).toBe("part_off");
    }));

  it("takes a purchase of a game only from whom the setting names, and stops strangers before the server", () =>
    inside("games", (store) => {
      setUp(store, { purchases: { apple: ["com.example.game"], from: "everyone" } });
      const { player } = startGuest(store, LOTS, NOW) as { player: string };
      setUp(store, { purchases: { apple: ["com.example.game"], from: "server" } });
      const from = (holder: unknown, budget = LOTS) => countPurchase(store, { holder: holder as never }, fact(), { isTest: false, strangers: true }, budget, NOW) as Counted & { refused?: string };
      expect(from(player).refused).toBeTruthy();
      setUp(store, { purchases: { apple: ["com.example.game"], from: "everyone" } });
      expect(from(player)).toMatchObject({ counted: true });
      expect(from("nobody").refused).toBe("bad_player_secret");
      const { n } = store.all<{ n: number }>("SELECT rows_written AS n FROM usage_day")[0]!;
      const tight = { ...LOTS, rows: n + 500, own: n + 500, strangers: n - 1 };
      expect(from(player, tight).refused).toBeTruthy();
      expect(countPurchase(store, { holder: player as never }, fact(), REAL, tight, NOW)).toMatchObject({ counted: true });
    }));
});

describe("what moves and what runs", () => {
  it("answers on a full day what needs no row", () =>
    inside("full", (store) => {
      const [one, hat] = [fact({ store: "google" }), fact({ kind: "permanent" })];
      count(store, "ann", one);
      count(store, "ann", hat);
      const full = (id: string, one: Fact) => {
        const said = countPurchase(store, { id }, one, REAL, room(0), NOW) as Counted & { refused?: string };
        return said.refused ?? said.again;
      };
      // Google can still be told of the first one, because it says that it counted.
      expect([full("ann", one), full("ann", hat), full("bob", one), full("bob", fact({ refunded: NOW })), full("bob", fact({ bought: NOW - 91 * DAY }))]).toEqual([true, true, "purchase_used", "purchase_refunded", "purchase_too_old"]);
      expect([full("bob", hat), full("bob", fact()), full("ann", { ...one, refunded: NOW })]).toEqual(["over_budget", "over_budget", "over_budget"]);
      expect([owned(store).hat, coins(store)]).toEqual([[1, null, 0], 100]);
    }));

  it("takes no old text of a permanent purchase, whose refund could be forgotten", () =>
    inside("old text", (store) => {
      const hat = fact({ kind: "permanent" });
      count(store, "ann", hat);
      refund(store, hat, NOW + DAY);
      while (clean(store, NOW + 402 * DAY));
      expect(store.all("SELECT 1 FROM purchase")).toEqual([]);
      expect(count(store, "ann", hat, NOW + 402 * DAY).refused).toBe("purchase_too_old");
      // A text that the store signed now says what is true now.
      expect(count(store, "ann", { ...hat, said: NOW + 402 * DAY }, NOW + 402 * DAY)).toMatchObject({ counted: true });
    }));

  it("moves a permanent purchase 3 times in 30 days, and settles both players", () =>
    inside("moves", (store) => {
      const one = fact({ kind: "permanent" });
      expect(count(store, "ann", one)).toMatchObject({ gave: [{ item: "hat", amount: 1 }] });
      for (const [i, id] of ["bob", "ann", "bob"].entries()) expect(count(store, id, one, NOW + i)).toMatchObject({ counted: true, again: false, gave: [{ item: "hat", amount: 1 }] });
      expect([owned(store), owned(store, BOB)]).toEqual([{}, { hat: [1, null, 0] }]);
      expect(count(store, "ann", one, NOW + 5).refused).toBe("purchase_elsewhere");
      expect(count(store, "ann", one, NOW + 31 * DAY)).toMatchObject({ counted: true });
      expect([owned(store), owned(store, BOB)]).toEqual([{ hat: [1, null, 0] }, {}]);
    }));

  it("keeps a hat that was earned, and one that another purchase still brings", () =>
    inside("earned", (store) => {
      const [one, two] = [fact({ kind: "permanent" }), fact({ product: "g.both" })];
      count(store, "ann", one);
      expect(count(store, "ann", two)).toMatchObject({ gave: [] }); // It was there already.
      refund(store, one);
      expect(owned(store)).toEqual({ hat: [1, null, 0] });
      refund(store, two);
      expect(owned(store)).toEqual({});
      store.change(NOW, () => giveItem(store, { number: ANN, id: "ann" }, item(store, "hat"), 1, "goal:ten", NOW));
      const three = fact({ kind: "permanent" });
      count(store, "ann", three);
      refund(store, three);
      expect(owned(store)).toEqual({ hat: [1, null, 1] });
    }));

  it("moves the end of a subscription forward, never back to an older period", () =>
    inside("renewal", (store) => {
      const one = fact({ kind: "subscription" });
      expect(count(store, "ann", one)).toMatchObject({ gave: [{ item: "crown", amount: 1 }], ends_at: new Date(NOW + 30 * DAY).toISOString() });
      const next = { ...one, bought: NOW + 30 * DAY, ends: NOW + 60 * DAY, said: NOW + 30 * DAY };
      expect(news(store, "renewed", next, NOW + 29 * DAY)).toEqual({ changed: 1 });
      expect(news(store, "renewed", next, NOW + 29 * DAY)).toEqual({ changed: 0 });
      expect(owned(store)).toEqual({ crown: [1, NOW + 60 * DAY, 0] });
      expect(count(store, "ann", one)).toMatchObject({ again: true, ends_at: new Date(NOW + 60 * DAY).toISOString() });
      expect(news(store, "renewed", one, NOW + 30 * DAY)).toEqual({ changed: 0 });
      // It ended, and the clean-up takes the item.
      while (clean(store, NOW + 61 * DAY));
      expect(owned(store)).toEqual({});
      // They come back a month later, with the same ID at Apple.
      expect(count(store, "ann", { ...one, bought: NOW + 90 * DAY, ends: NOW + 120 * DAY, said: NOW + 90 * DAY }, NOW + 90 * DAY)).toMatchObject({ again: true });
      expect(owned(store)).toEqual({ crown: [1, NOW + 120 * DAY, 0] });
    }));

  it("changes to another product with the next period, and takes what the new one does not give", () =>
    inside("changes", (store) => {
      const one = fact({ kind: "subscription", product: "g.max" });
      count(store, "ann", one);
      expect(Object.keys(owned(store)).sort()).toEqual(["crown", "hat"]);
      expect(news(store, "renewed", { ...one, product: "g.plus", bought: NOW + 30 * DAY, ends: NOW + 60 * DAY, said: NOW + 30 * DAY })).toEqual({ changed: 1 });
      expect([owned(store), row(store).product]).toEqual([{ crown: [1, NOW + 60 * DAY, 0] }, rulesOf(store).products.find(({ key }) => key === "plus")!.id]);
      // The text of the old period does not bring the old product back.
      count(store, "ann", one);
      expect(Object.keys(owned(store))).toEqual(["crown"]);
    }));

  it("ends the old subscription at Google that a new one takes the place of", () =>
    inside("older", (store) => {
      const old = fact({ store: "google", kind: "subscription", product: "g_max" });
      count(store, "ann", old);
      count(store, "ann", fact({ store: "google", kind: "subscription", ends: NOW + 9 * DAY, older: old.id }), NOW + 1);
      expect(owned(store)).toEqual({ crown: [1, NOW + 9 * DAY, 0] });
    }));

  it("counts a subscription that is over, and gives nothing for it", () =>
    inside("over", (store) => {
      expect(count(store, "ann", fact({ kind: "subscription", bought: NOW - 60 * DAY, ends: NOW - 30 * DAY }))).toMatchObject({ counted: true, gave: [] });
      expect(owned(store)).toEqual({});
    }));

  it("goes by our clock in a test app whose clock moved", () =>
    inside("clock", (store) => {
      store.offset = 200 * DAY;
      const now = NOW + store.offset;
      count(store, "ann", fact(), now);
      expect(row(store)).toMatchObject({ bought: NOW, goes: NOW + 180 * DAY });
      count(store, "ann", fact({ kind: "subscription" }), now);
      while (clean(store, now + 1));
      expect([store.all("SELECT 1 FROM purchase").length, owned(store).crown]).toEqual([2, [1, NOW + 30 * DAY, 0]]);
      while (clean(store, now + 180 * DAY));
      expect(store.all("SELECT 1 FROM purchase").length).toBe(1);
      expect(owned(store).crown).toBeUndefined();
      store.offset = 0;
    }));
});

describe("refunds", () => {
  it("take back what is left, say what was missing, and work once", () =>
    inside("refund", async (store, object) => {
      expect(await object.saveWebhook({ url: "https://game.example/hook", events: ["purchase.counted", "purchase.refunded"] } as never, LOTS)).not.toHaveProperty("refused");
      const one = fact();
      count(store, "ann", one);
      spend(store, 70);
      expect(refund(store, one)).toEqual({ changed: 1 });
      expect(refund(store, one)).toEqual({ changed: 0 });
      expect([coins(store), owned(store), count(store, "ann", one).refused, count(store, "bob", one).refused]).toEqual([0, {}, "purchase_refunded", "purchase_refunded"]);
      expect(row(store)).toMatchObject({ refunded: NOW + 1, goes: NOW + 1 + 400 * DAY });
      expect(purchasesOf(store, "ann")).toMatchObject({ purchases: [{ product: "pack", short: [{ currency: "coins", amount: 70 }] }] });
      // The store changed its mind: only what was really taken comes back.
      expect(news(store, "reversed", { ...one, said: NOW + 2 }, NOW + 2)).toEqual({ changed: 1 });
      expect([coins(store), owned(store), row(store).refunded]).toEqual([30, { potion: [2, null, 0] }, null]);
      const said = messages(store).map(({ kind, ...rest }) => [kind, JSON.stringify(rest)] as const);
      expect(said.map(([kind]) => kind)).toEqual(["purchase.counted", "purchase.refunded", "purchase.refunded"]);
      expect(said[1]![1]).toContain("70");
      expect(said[2]![1]).toContain("reversed");
      expect(JSON.stringify(said)).not.toContain(one.id);
    }));

  it("come before the purchase at Apple, and stop it", () =>
    inside("early", (store) => {
      const one = fact();
      expect(refund(store, one)).toEqual({ changed: 1 });
      expect(row(store)).toMatchObject({ player: null, product: null, refunded: NOW + 1, goes: NOW + 1 + 400 * DAY });
      expect(count(store, "ann", one).refused).toBe("purchase_refunded");
      news(store, "reversed", { ...one, said: NOW + 2 });
      expect(count(store, "ann", one)).toMatchObject({ counted: true });
      // Google is asked about each one, and a test purchase is nobody's business in a live app.
      expect(news(store, "refunded", { store: "google", id: "unknown", said: NOW })).toEqual({ changed: 0 });
      expect(refund(store, fact({ test: true }))).toEqual({ changed: 0 });
      expect(news(store, "renewed", fact({ kind: "subscription" }))).toEqual({ changed: 0 });
      expect(messages(store)).toEqual([]);
    }));

  it("that come again after the store took them back do nothing", () =>
    inside("reversed first", (store) => {
      const one = fact();
      count(store, "ann", one);
      const back = { ...one, said: NOW + 2 };
      expect([news(store, "reversed", back, NOW + 2), news(store, "reversed", back, NOW + 2)]).toEqual([{ changed: 1 }, { changed: 0 }]);
      expect(refund(store, one, NOW + 1)).toEqual({ changed: 0 });
      expect([coins(store), count(store, "ann", one).again]).toEqual([100, true]);
      expect(refund(store, one, NOW + 3)).toEqual({ changed: 1 }); // A new one.
    }));

  it("take a subscription, which can be bought again", () =>
    inside("subscription", (store) => {
      const one = fact({ kind: "subscription" });
      count(store, "ann", one);
      const next = { ...one, bought: NOW + 30 * DAY, ends: NOW + 60 * DAY, said: NOW + 30 * DAY };
      news(store, "renewed", next, NOW + 30 * DAY);
      // The refund of the first month does not end the second.
      expect(refund(store, one, NOW + 31 * DAY)).toEqual({ changed: 0 });
      expect(refund(store, next, NOW + 32 * DAY)).toEqual({ changed: 1 });
      expect([owned(store), count(store, "ann", next, NOW + 32 * DAY).refused]).toEqual([{}, "purchase_refunded"]);
      const again = { ...one, bought: NOW + 40 * DAY, ends: NOW + 70 * DAY, said: NOW + 40 * DAY };
      expect(count(store, "ann", again, NOW + 40 * DAY)).toMatchObject({ counted: true, again: false });
      expect([owned(store), row(store).refunded]).toEqual([{ crown: [1, NOW + 70 * DAY, 0] }, null]);
      // At Google the live answer says that it runs, and older news of the list does not end it.
      const other = fact({ store: "google", kind: "subscription", said: NOW + 5 });
      count(store, "ann", other);
      expect(news(store, "refunded", { store: "google", id: other.id, at: NOW, said: NOW })).toEqual({ changed: 0 });
      expect(news(store, "refunded", { store: "google", id: other.id, at: NOW + 9, said: NOW + 9 })).toEqual({ changed: 1 });
    }));

  it("of Google count for a pack also when they are older than our question", () =>
    inside("google", (store) => {
      const one = fact({ store: "google", said: NOW + 5 });
      count(store, "ann", one);
      expect(news(store, "refunded", { store: "google", id: one.id, at: NOW, said: NOW })).toEqual({ changed: 1 });
      expect(coins(store)).toBe(0);
    }));

  it("still come while purchases are off, and wait on a full day", () =>
    inside("off refund", (store) => {
      const one = fact();
      count(store, "ann", one);
      setUp(store, { purchases: null });
      expect(purchaseNews(store, [{ ...one, what: "refunded", at: NOW }], false, room(0), NOW)).toHaveProperty("refused");
      expect(coins(store)).toBe(100);
      expect(refund(store, one)).toEqual({ changed: 1 });
      expect(coins(store)).toBe(0);
    }));
});

describe("a unique item that was used up", () => {
  let calls = 0;
  const use = (store: Store, id = "ann", key = "hat", now = NOW) => expect(consumeItem(store, { id }, { item: key, amount: 1 }, `use ${++calls}`, LOTS, now)).toMatchObject({ duplicate: false, amount: 0 });
  const both = () => fact({ product: "g.both" });
  const HAT = [{ item: "hat", amount: 1 }];

  it("does not come back with the refund of another purchase, and the refund says that it was used", () =>
    inside("used refund", async (store, object) => {
      await object.saveWebhook({ url: "https://game.example/hook", events: ["purchase.refunded"] } as never, LOTS);
      const [one, two] = [both(), both()];
      count(store, "ann", one);
      use(store);
      expect(count(store, "ann", two)).toMatchObject({ gave: HAT });
      expect(owned(store)).toEqual({ hat: [1, null, 0] });
      refund(store, two); // Not used, so it goes.
      expect(owned(store)).toEqual({});
      const three = both();
      count(store, "ann", three);
      use(store);
      refund(store, three);
      expect(owned(store)).toEqual({});
      const short = () => (purchasesOf(store, "ann") as { purchases: { short: object[] }[] }).purchases.map((one) => one.short).filter((one) => one.length);
      expect(short()).toEqual([HAT]);
      // The store changed its mind. What was used up does not come again, and the next refund says so again.
      news(store, "reversed", { ...three, said: NOW + 2 }, NOW + 2);
      expect([owned(store), short()]).toEqual([{}, []]);
      refund(store, three, NOW + 3);
      expect([owned(store), short()]).toEqual([{}, [HAT]]);
      expect(JSON.parse(messages(store).at(-1)!.body).data).toMatchObject({ short: HAT });
    }));

  it("does not come back when the server took it, or when the purchase moves", () =>
    inside("used moved", (store) => {
      const one = fact({ kind: "permanent" });
      count(store, "ann", one);
      expect(changeItem(store, "ann", { item: "hat", amount: -1, to_zero: false, reason: "abuse" }, "took", LOTS, NOW)).toMatchObject({ changed: -1 });
      expect(count(store, "bob", one, NOW + 1)).toMatchObject({ counted: true, gave: [] });
      expect([owned(store), owned(store, BOB)]).toEqual([{}, {}]);
      // The next period of a subscription is paid again, so it gives again.
      const sub = fact({ kind: "subscription" });
      count(store, "ann", sub);
      use(store, "ann", "crown");
      news(store, "renewed", { ...sub, said: NOW + 1 }, NOW + 1);
      expect(owned(store)).toEqual({});
      news(store, "renewed", { ...sub, bought: NOW + 30 * DAY, ends: NOW + 60 * DAY, said: NOW + 30 * DAY }, NOW + 30 * DAY);
      expect(owned(store)).toEqual({ crown: [1, NOW + 60 * DAY, 0] });
    }));

  it("does not come back with a merge, and one that was not used moves and can be refunded", () =>
    inside("used merge", (store) => {
      const merge = (guest: string, key: string) => expect(mergePlayers(store, "ann", { guest, any: true, add: false } as never, key, LOTS, NOW)).not.toHaveProperty("refused");
      count(store, "bob", both());
      use(store, "bob");
      merge("bob", "one");
      expect(owned(store)).toEqual({});
      const kept = both();
      count(store, "cat", kept);
      merge("cat", "two");
      expect(owned(store)).toEqual({ hat: [1, null, 0] });
      refund(store, kept);
      expect(owned(store)).toEqual({});
    }));

  it("makes no other hat the player's for good when its purchase is forgotten", () =>
    inside("used forgotten", (store) => {
      count(store, "ann", both());
      use(store);
      const later = fact({ kind: "permanent", bought: NOW + 100 * DAY, said: NOW + 100 * DAY });
      count(store, "ann", later, NOW + 100 * DAY);
      while (clean(store, NOW + 181 * DAY));
      expect(owned(store)).toEqual({ hat: [1, null, 0] });
    }));

  it("keeps the kind of an item that a purchase gave", () =>
    inside("used kind", (store) => {
      count(store, "ann", fact());
      expect(consumeItem(store, { id: "ann" }, { item: "potion", amount: 2 }, "all", LOTS, NOW)).toMatchObject({ amount: 0 });
      expect(setUp(store, { items: [{ key: "potion", title: "potion", stack: false }] })).toMatchObject({ refused: "setup_in_use", item: "potion" });
    }));
});

describe("a player who goes", () => {
  it("leaves only a code behind, so a purchase never counts twice", () =>
    inside("gone", (store) => {
      const [one, two, sub] = [fact(), fact(), fact({ kind: "subscription", bought: NOW + 1 })];
      for (const each of [one, two, sub]) count(store, "ann", each);
      refund(store, two);
      expect(copyOf(store, "ann")).toMatchObject({ purchases: [{ product: "plus", gave: [{ item: "crown", amount: 1 }] }, { gave: [{ currency: "coins", amount: 100 }, { item: "potion", amount: 2 }] }, {}] });
      expect(JSON.stringify(copyOf(store, "ann"))).not.toContain(row(store).id);
      expect(copyOf(store, "bob")).not.toHaveProperty("purchases");
      erase(store, "ann", NOW + DAY, LOTS, NOW + DAY);
      expect(store.all("SELECT player, gave_json, short_json FROM purchase")).toEqual([{ player: null, gave_json: "[]", short_json: null }, { player: null, gave_json: "[]", short_json: null }]);
      expect([count(store, "ann", one, NOW + 2 * DAY).refused, count(store, "bob", one, NOW + 2 * DAY).refused, count(store, "bob", two, NOW + 2 * DAY).refused]).toEqual(["purchase_used", "purchase_used", "purchase_refunded"]);
      expect(count(store, "bob", sub, NOW + 2 * DAY)).toMatchObject({ counted: true });
      expect(refund(store, one, NOW + 2 * DAY)).toEqual({ changed: 1 });
      // After its end nothing of it is left.
      while (clean(store, NOW + 500 * DAY));
      expect(store.all("SELECT player FROM purchase")).toEqual([{ player: BOB }]);
    }));

  it("is the other half of a merge, and a refund finds what was bought", () =>
    inside("merge", (store) => {
      const [one, sub] = [fact(), fact({ kind: "subscription" })];
      count(store, "bob", one);
      count(store, "bob", sub);
      count(store, "ann", fact({ kind: "subscription", ends: NOW + 90 * DAY }));
      spend(store, 40, BOB);
      expect(boughtLeft(store, BOB).map(([kind, , amount]) => [kind, amount])).toEqual([["currency", 60], ["item", 2]]);
      expect(mergePlayers(store, "ann", { guest: "bob", any: true, add: false } as never, "merge", LOTS, NOW)).not.toHaveProperty("refused");
      expect([coins(store), owned(store)]).toEqual([60, { potion: [2, null, 0], crown: [1, NOW + 90 * DAY, 0] }]);
      expect(count(store, "ann", one)).toMatchObject({ again: true });
      refund(store, one);
      expect([coins(store), owned(store).potion]).toEqual([0, undefined]);
    }));

  it("keeps the hat of a pack for good once the pack is forgotten", () =>
    inside("forgotten", (store) => {
      count(store, "ann", fact({ product: "g.both" }));
      while (clean(store, NOW + 180 * DAY));
      expect([store.all("SELECT 1 FROM purchase"), owned(store)]).toEqual([[], { hat: [1, null, 1] }]);
    }));
});

describe("the setup", () => {
  it("takes only products that can work", () =>
    inside("setup", (store) => {
      const with_ = (more: object) => setUp(store, { products: [{ key: "new", title: "New", kind: "once", apple: "g.new", gives: [{ item: "hat", amount: 1 }], ...more }] }) as Record<string, any>;
      expect(with_({})).toMatchObject({ saved: true });
      expect(with_({ gives: [{ item: "none", amount: 1 }] })).toMatchObject({ refused: "unknown_item", product: "new" });
      expect(with_({ gives: [{ currency: "none", amount: 1 }] })).toMatchObject({ refused: "unknown_currency", product: "new" });
      for (const wrong of [{ apple: "g.pack" }, { key: "other", kind: "permanent", gives: [{ currency: "coins", amount: 1 }] }, { key: "other", kind: "subscription", gives: [{ item: "potion", amount: 1 }] }]) expect(with_(wrong), JSON.stringify(wrong)).toMatchObject({ refused: "bad_request", issues: [{}] });
      expect(setUp(store, { currencies: [{ key: "coins", title: "Coins", off: true }] })).toMatchObject({ refused: "setup_in_use", product: "pack" });
      expect(setUp(store, { check: true, products: PRODUCTS.slice(0, 1) })).not.toHaveProperty("refused");
      for (const wrong of [{ gives: [] }, { gives: [{ goal: "ten" }] }, { gives: [{ item: "hat", amount: 1 }, { item: "hat", amount: 1 }] }, { apple: undefined }, { apple: "two words" }]) expect(setup.safeParse({ products: [{ key: "a", title: "A", kind: "once", apple: "g.a", gives: [{ item: "hat", amount: 1 }], ...wrong }] }).success, JSON.stringify(wrong)).toBe(false);
      expect(setup.safeParse({ purchases: { apple: ["not an app"] } }).success).toBe(false);
    }));

  it("says in words what a product and the setting do", () =>
    inside("words", (store) => {
      const said = JSON.stringify(setUp(store, { purchases: { apple: ["com.example.new"], from: "signed_in", test: true }, products: [{ ...PRODUCTS[0], title: "Bag" }] }));
      expect(said).toContain("Players who signed in send purchases from the game. They have to be from `com.example.new`.");
      expect(said).toContain("A purchase at Apple and Google gives 100 `coins` and 2 `potion`.");
      expect(said).not.toMatch(/—|!/);
    }));
});

describe("a restore", () => {
  const lines = (store: Store) => {
    const all: string[] = [];
    for (let at: any = null; ; ) {
      const part = exportPart(store, at) as { lines: string[]; next: unknown };
      all.push(...part.lines);
      if (!part.next) return all;
      at = part.next;
    }
  };

  it("brings a purchase back as it was, and the same piece twice changes nothing", async () => {
    let copy: string[] = [];
    let was: unknown;
    const state = (store: Store) => [coins(store), owned(store), store.all("SELECT id, player, quantity, gave_json, short_json, refunded, bought, ends, moves, goes FROM purchase ORDER BY id")];
    await inside("copy", (store) => {
      const two = fact();
      for (const one of [fact(), two, fact({ kind: "subscription" })]) count(store, "ann", one);
      spend(store, 150);
      refund(store, two);
      refund(store, fact());
      [copy, was] = [lines(store), state(store)];
    });
    await inside("copy back", (store) => {
      store.all("DELETE FROM player");
      const parts = copy.filter((line) => /^\{"(player|purchase|owned|wallet)/.test(line));
      for (let i = 0; i < 2; i++) restorePart(store, parts, NOW);
      expect((state(store) as [number, object, object[]])[2]).toEqual((was as [number, object, object[]])[2]);
    });
  });

  it("brings no unique item back that was used up in the copy", async () => {
    let copy: string[] = [];
    await inside("used copy", (store) => {
      count(store, "ann", fact({ product: "g.both" }));
      consumeItem(store, { id: "ann" }, { item: "hat", amount: 1 }, "use", LOTS, NOW);
      copy = lines(store);
    });
    await inside("used back", (store) => {
      for (const table of ["player", "purchase", "owned"]) store.all(`DELETE FROM ${table}`);
      const rules = restoreRules();
      copy.forEach(rules.see);
      restorePart(store, copy.filter((line) => /^\{"(player|purchase|owned)/.test(line)).flatMap(rules.load), NOW);
      for (let i = 0; i < 2; i++) restorePart(store, copy.flatMap(rules.again), NOW);
      expect([owned(store), store.all("SELECT 1 FROM purchase").length]).toEqual([{}, 1]);
      // Another purchase and its refund find the mark too.
      const two = fact({ product: "g.both" });
      count(store, "ann", two);
      refund(store, two);
      expect(owned(store)).toEqual({});
    });
  });

  it("goes by what happened since: a new purchase gives again, and a refunded one goes", async () => {
    const [kept, refunded, moved, later, sub, news2] = [fact(), fact(), fact({ kind: "permanent" }), fact(), fact({ kind: "subscription" }), fact()];
    let [before, now] = [[] as string[], [] as string[]];
    await inside("since", (store) => {
      count(store, "ann", kept);
      count(store, "ann", refunded);
      count(store, "ann", moved);
      count(store, "ann", sub);
      before = lines(store);
      refund(store, refunded);
      count(store, "bob", moved, NOW + 1);
      count(store, "bob", later);
      news(store, "renewed", { ...sub, bought: NOW + 30 * DAY, ends: NOW + 60 * DAY, said: NOW + 30 * DAY });
      count(store, "cat", news2); // A player whom the copy does not know.
      now = lines(store);
      for (const table of ["player", "purchase", "owned", "balance"]) store.all(`DELETE FROM ${table}`);
      const rules = restoreRules();
      now.forEach(rules.see);
      const mine = (line: string) => /^\{"(player|purchase)/.test(line);
      restorePart(store, before.filter(mine).flatMap(rules.load), NOW);
      // The copy has the coins of the first two in the player's line. The items have lines of their own.
      store.change(NOW, () => giveItem(store, { number: ANN, id: "ann" }, item(store, "potion"), 4, "server", NOW));
      for (let i = 0; i < 2; i++) {
        restorePart(store, now.flatMap(rules.again), NOW);
        const cat = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'cat'")[0]!.number;
        const bob = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'bob'")[0]!.number;
        expect([coins(store), owned(store)]).toEqual([100, { potion: [2, null, 0], crown: [1, NOW + 60 * DAY, 0] }]);
        expect([coins(store, bob), owned(store, bob)]).toEqual([100, { hat: [1, null, 0], potion: [2, null, 0] }]);
        expect([coins(store, cat), owned(store, cat)]).toEqual([100, { potion: [2, null, 0] }]);
      }
      expect(count(store, "ann", refunded).refused).toBe("purchase_refunded");
      expect(count(store, "ann", later).refused).toBe("purchase_used");
    });
  });
});
