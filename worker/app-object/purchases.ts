import { z } from "zod";
import type { PurchaseCounts, PurchasesOfApp } from "../contract";
import type { Room } from "../guard";
import { PURCHASES } from "../numbers";
import type { Gift, ProductInput, purchaseSettings } from "../schemas";
import { type Who, balanceOf } from "./currency";
import { listed } from "./format";
import { type Gave, giveAll, giftsInWords, giveItem, takeAll, unpacked } from "./items";
import { callerNumber, guestNumber, mayGame, no } from "./made";
import { type PartLife, type Whole, partOf } from "./parts";
import { playerFor, whyNone } from "./player";
import { queue } from "./outbox";
import type { SaveOf } from "./saves";
import { type Refusal, overBudget } from "./score";
import { type Refused, type Rules, rulesOf } from "./setup";
import { DAY, type Store, iso, numberOf } from "./store";

/**
 * Purchases that Apple or Google confirmed: worker/apple-purchase.ts and worker/google-purchase.ts read what they say. Each counts once, gives what its product says, and gives it back after a refund.
 * We keep a keyed hash of the store's id, and never the id, a token, an order number or a price. Every time in the table is by our clock, also in a test app whose clock moved.
 */

export type Product = ProductInput & { id: number };
export type PurchaseSettings = z.output<typeof purchaseSettings>;
type StoreName = "apple" | "google";

/** One purchase as the store tells it. `id` is what the same purchase always has there, and goes no further than into its hash. */
export type Fact = {
  store: StoreName;
  id: string;
  app: string; // The bundle ID or the package.
  product: string; // Its ID in the store.
  kind: Product["kind"];
  quantity: number;
  test: boolean;
  bought: number;
  ends: number | null; // Of a subscription: when the period ends.
  said: number; // When the store said it.
  refunded: number | null;
  waits?: true; // The player has not paid yet.
  older?: string; // At Google: the subscription that this one takes the place of.
};
/** What a store tells by itself. `renewed` is also the end of a subscription. Google names only the token and the time of a refund. */
export type News = { what: "refunded" | "reversed" | "renewed"; at: number } & (Fact | Pick<Fact, "store" | "id" | "said">);
/** What came of one purchase. For Google `finish` is false until the Worker told Google. */
export type Counted = { counted: true; again: boolean; product: string; gave: Gift[]; ends_at: string | null; test: boolean; finish: boolean };
export type PurchaseLine = { product: string; store: StoreName; quantity: number; bought_at: string; test: boolean; refunded_at: string | null; ends_at: string | null; short: Gift[] };

const PIECE = 5000;
const IN_FILE = 500; // Lines of one piece of an export.

type Row = {
  id: string; player: number | null; product: number | null; store: StoreName; quantity: number; gave_json: string; short_json: string | null;
  refunded: number | null; test: number; bought: number; ends: number | null; news: number; moves: number; moved: number | null; goes: number | null;
};
const rowOf = (store: Store, id: string) => store.all<Row>("SELECT * FROM purchase WHERE id = ?", id)[0];
const hashOf = (store: Store, { store: at, id }: Pick<Fact, "store" | "id">) => store.hash(`purchase\n${at}\n${id}`);
function save(store: Store, row: Row) {
  const names = Object.keys(row);
  store.all(`INSERT INTO purchase (${names}) VALUES (${names.map(() => "?")}) ON CONFLICT DO UPDATE SET ${names.slice(1).map((name) => `${name} = excluded.${name}`)}`, ...Object.values(row));
}
const goesAt = (kind: Product["kind"] | undefined, { refunded, bought }: Pick<Row, "refunded" | "bought">) =>
  refunded !== null ? refunded + PURCHASES.refund_days * DAY : kind === "once" ? bought + PURCHASES.kept_days * DAY : null;

const productBy = (store: Store, id: number | null) => rulesOf(store).products.find((one) => one.id === id);
const whoIs = (store: Store, number: number): Who => ({ number, id: store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", number)[0]?.id ?? "" });
const isUnique = (store: Store, item: number) => rulesOf(store).items.some(({ id, stack }) => id === item && !stack);

/** What a row gave: the unique items, which `settle` works out, and the rest, which is counted. `used`: those of the unique items that are used up. */
function partsOf(store: Store, { gave_json }: Pick<Row, "gave_json">) {
  const gave = JSON.parse(gave_json) as Gave;
  const [items, used, rest] = [[] as number[], [] as number[], [] as Gave];
  for (const one of gave) {
    if (one[0] !== "item" || !isUnique(store, one[1])) rest.push(one);
    else {
      items.push(one[1]);
      if (one[3]) used.push(one[1]);
    }
  }
  return { items, used, rest };
}
/** A unique item as a row keeps it. */
const unique = (id: number, amount: number, used: boolean): Gave[number] => (used ? ["item", id, amount, 1] : ["item", id, amount]);
/** The same paid time of the same purchase. What was used up in it stays used up, whoever has the purchase. Another period gives again. */
const isSamePeriod = (one: Pick<Row, "bought" | "ends"> | undefined, other: Pick<Row, "bought" | "ends">) => one?.bought === other.bought && one.ends === other.ends;
const LIVE = "refunded IS NULL AND (ends IS NULL OR ends > ?)";

/** A player used up a unique item, or the developer took it. Every purchase that brings it now has given it, so `settle` does not count these any more. Call it only inside `store.change`. */
export function markUsed(store: Store, player: number, item: number, now: number): void {
  for (const row of store.all<Pick<Row, "id" | "gave_json">>(`SELECT id, gave_json FROM purchase WHERE player = ? AND ${LIVE}`, player, now - store.offset)) {
    const gave = JSON.parse(row.gave_json) as Gave;
    if (gave.some(([kind, id, , used]) => kind === "item" && id === item && !used)) store.all("UPDATE purchase SET gave_json = ? WHERE id = ?", JSON.stringify(gave.map((one) => (one[0] === "item" && one[1] === item ? unique(item, one[2], true) : one))), row.id);
  }
}
/** Without our numbers. What is not in the setup any more, or came to nothing, is left out. */
function named(store: Store, gave: Gave): Gift[] {
  const { items, currencies } = rulesOf(store);
  return gave.flatMap(([kind, id, amount]): Gift[] => {
    const key = (kind === "item" ? items : currencies).find((one) => one.id === id)?.key;
    return key === undefined || kind === "goal" || amount <= 0 ? [] : [kind === "item" ? { item: key, amount } : { currency: key, amount }];
  });
}
/** What a refund took: all that came, less what was missing. */
const taken = (rest: Gave, short: Gave): Gave =>
  rest.map(([kind, id, amount]) => [kind, id, amount - short.reduce((sum, [as, one, missing]) => (as === kind && one === id ? sum + missing : sum), 0)] as Gave[number]).filter(([, , amount]) => amount > 0);

/**
 * Works out one unique item from whether it was earned and from the live purchases that name it and whose item is not used up: it comes, its end moves, or it goes. Call it only inside `store.change`.
 */
export function settle(store: Store, who: Who, item: number, why: string, now: number): void {
  if (!isUnique(store, item)) return;
  const ours = now - store.offset;
  const live = store.all<{ ends: number | null }>(
    `SELECT ends FROM purchase WHERE player = ? AND ${LIVE} AND EXISTS (SELECT 1 FROM json_each(gave_json) WHERE value ->> 0 = 'item' AND value ->> 1 = ? AND value ->> 3 IS NULL)`,
    who.number,
    ours,
    item,
  );
  const [own] = store.all<{ ends: number | null; earned: number }>("SELECT ends, earned FROM owned WHERE player = ? AND item = ?", who.number, item);
  if (own?.earned) return; // For good, whatever was paid.
  if (!live.length) return void giveItem(store, who, item, -1, why, now);
  const ends = live.some((one) => one.ends === null) ? null : Math.max(...live.map((one) => one.ends!));
  // One that ended gives way to a new one here.
  if (!giveItem(store, who, item, 1, why, now, { past: true, ...(ends !== null && { ends }) }) && own?.ends !== ends) store.all("UPDATE owned SET ends = ? WHERE player = ? AND item = ?", ends, who.number, item);
}
const settleAll = (store: Store, who: Who, items: number[], why: string, now: number) => new Set(items).forEach((item) => settle(store, who, item, why, now));

/** For a merge: of each currency and each stack, what was bought with purchases that can be bought again and is still there. */
export function boughtLeft(store: Store, player: number): Gave {
  const sums = new Map<string, Gave[number]>();
  const once = new Set(store.extras ? rulesOf(store).products.filter(({ kind }) => kind === "once").map(({ id }) => id) : []);
  if (!once.size) return [];
  for (const row of store.all<Row>("SELECT * FROM purchase WHERE player = ? AND refunded IS NULL", player)) {
    if (!once.has(row.product!)) continue;
    for (const [kind, id, amount] of partsOf(store, row).rest) sums.set(`${kind} ${id}`, [kind, id, amount + (sums.get(`${kind} ${id}`)?.[2] ?? 0)]);
  }
  return [...sums.values()].flatMap(([kind, id, amount]): Gave => {
    const there = kind === "currency" ? balanceOf(store, player, id) : (store.all<{ amount: number }>("SELECT amount FROM owned WHERE player = ? AND item = ?", player, id)[0]?.amount ?? 0);
    return there > 0 ? [[kind, id, Math.min(amount, there)]] : [];
  });
}

/* ---- What one purchase does. Call these only inside `store.change`. ---- */

/** Writes a purchase that gives from now on, and gives it. What it gave before, and does not any more, goes. It says what came. */
function give(store: Store, row: Row, product: Product, who: Who, now: number, quiet = false): Gave {
  const [why, { items: before, used }] = [`purchase:${product.key}`, partsOf(store, row)];
  const gone = new Set(isSamePeriod(rowOf(store, row.id), row) ? used : []);
  const { items } = rulesOf(store);
  // Nobody owns a bundle, so the purchase gives what it holds.
  const gives = unpacked(rulesOf(store), product.gives, true);
  const uniques = [...new Set(gives.flatMap((one) => ("item" in one ? items.filter(({ key, stack }) => key === one.item && !stack).map(({ id }) => id) : [])))];
  const rest = gives.filter((one) => !("item" in one) || !items.some(({ id, key }) => key === one.item && uniques.includes(id)));
  const had = new Set(store.all<{ item: number }>("SELECT item FROM owned WHERE player = ? AND (ends IS NULL OR ends > ?)", who.number, now - store.offset).map(({ item }) => item));
  const gave: Gave = [...giveAll(store, who, rest.map((one) => ({ ...one, amount: one.amount * row.quantity })), why, now, { past: true, quiet }), ...uniques.map((id) => unique(id, had.has(id) || gone.has(id) ? 0 : 1, gone.has(id)))];
  save(store, { ...row, player: who.number, product: product.id, gave_json: JSON.stringify(gave), short_json: null, refunded: null, goes: goesAt(product.kind, { refunded: null, bought: row.bought }) });
  settleAll(store, who, [...before, ...uniques], why, now);
  return row.ends !== null && row.ends <= now - store.offset ? [] : gave;
}

/** The store took it back. What is left of it goes, and the rest is written down. */
function takeBack(store: Store, row: Row, at: number, now: number, tells = true) {
  const product = productBy(store, row.product);
  const why = `refund:${product?.key}`;
  const next: Row = { ...row, refunded: at, goes: goesAt(product?.kind, { refunded: at, bought: row.bought }) };
  if (row.player === null) return save(store, next);
  const who = whoIs(store, row.player);
  const { items, rest } = partsOf(store, row);
  const usedUp = (JSON.parse(row.gave_json) as Gave).filter(([kind, id, amount, used]) => kind === "item" && used && amount > 0 && items.includes(id));
  const short: Gave = [...takeAll(store, who, rest, why, now), ...usedUp.map(([, id]) => unique(id, 1, false))];
  save(store, { ...next, short_json: short.length ? JSON.stringify(short) : null });
  settleAll(store, who, items, why, now);
  if (tells) tell(store, "purchase.refunded", row, who, { gave: named(store, JSON.parse(row.gave_json) as Gave), short: named(store, short) }, now);
}

/** The store gave it back to the player after a refund: what was really taken comes again. */
function comeAgain(store: Store, row: Row, now: number) {
  const product = productBy(store, row.product);
  // Its player is gone, or it never came to us. Without the row a purchase that never came can still count.
  if (row.player === null) {
    if (product?.kind === "once") return save(store, { ...row, refunded: null, goes: goesAt("once", { refunded: null, bought: row.bought }) });
    return void store.all("DELETE FROM purchase WHERE id = ?", row.id);
  }
  const who = whoIs(store, row.player);
  const { items, rest } = partsOf(store, row);
  const [why, back] = [`purchase:${product?.key}`, taken(rest, JSON.parse(row.short_json ?? "[]") as Gave)];
  giveAll(store, who, named(store, back), why, now, { past: true });
  save(store, { ...row, refunded: null, short_json: null, goes: goesAt(product?.kind, { refunded: null, bought: row.bought }) });
  settleAll(store, who, items, why, now);
  tell(store, "purchase.refunded", row, who, { gave: named(store, JSON.parse(row.gave_json) as Gave), short: [], reversed: true }, now);
}

function tell(store: Store, kind: "purchase.counted" | "purchase.refunded", row: Row, who: Who, more: object, now: number) {
  queue(store, kind, { player: who.id, product: productBy(store, row.product)?.key, store: row.store, ...more, test: !!row.test }, now);
}

/** A newer word on a subscription: another period, or another end of the same one. */
const isLater = (row: Row, { bought, said }: Pick<Fact, "bought" | "said">) => bought > row.bought || (bought === row.bought && said >= row.news);
/** Whether a refunded subscription runs again. Apple keeps its ID when somebody comes back later, so a period from after the refund counts. Google said it live, so its end counts. */
const runsAgain = (row: Row, { store, kind, bought, ends, said }: Fact) => kind === "subscription" && (store === "apple" ? bought > row.refunded! : said >= row.refunded! && (ends ?? 0) > row.refunded!);
const inPeriod = (row: Row, { bought, ends, said }: Pick<Fact, "bought" | "ends" | "said">): Row => ({ ...row, bought, ends, news: Math.max(row.news, said) });

/* ---- The calls. ---- */

/** The product that a store ID means, or why this app does not take it. A product that is off still counts, because somebody paid. */
function productFor(store: Store, { store: at, app, product }: Pick<Fact, "store" | "app" | "product">): Product | Refusal {
  const settings = partOf(store, "purchases")!;
  if (at === "apple" ? !settings.apple.includes(app) : settings.google !== app) return no(store, { refused: "other_store_app" });
  return rulesOf(store).products.find((one) => one[at] === product) ?? no(store, { refused: "unknown_product" });
}

/** Whether this player may send a purchase here. For one of Google also what to ask Google for, unless we know the answer already. It writes nothing. */
export function beforePurchase(store: Store, who: SaveOf, google?: { product: string; token: string }): Refusal | { package: string | null; kind: Product["kind"] | null } {
  const settings = partOf(store, "purchases");
  if (!settings) return no(store, { refused: "part_off", part: "purchases" });
  if ("holder" in who) {
    const stop = mayGame(store, settings.from, who.holder);
    if (stop) return stop;
    if (guestNumber(store, who.holder) === undefined) return no(store, { refused: "bad_player_secret" });
  }
  if (google === undefined) return { package: null, kind: null };
  if (settings.google === null) return no(store, { refused: "other_store_app" });
  const product = productFor(store, { store: "google", app: settings.google, product: google.product });
  if ("refused" in product) return product;
  // As in `countPurchase`. So nobody makes us ask Google again and again with a token that it knows.
  const row = rowOf(store, hashOf(store, { store: "google", id: google.token }));
  const kind = row && productBy(store, row.product)?.kind;
  if (kind && kind !== "subscription" && row.refunded !== null) return no(store, { refused: "purchase_refunded" });
  if (kind === "once" && row!.player !== callerNumber(store, who)) return no(store, { refused: "purchase_used" });
  return { package: settings.google, kind: product.kind };
}

/**
 * Counts a purchase that the store confirmed. The same one again gives nothing, whoever sends it at the same moment.
 * `isTest`: a test app takes only test purchases. `strangers`: a game sent it, so it stops earlier in a full day. The Worker may then call again without it.
 * A player who is only kept still gets what they paid for. What is refused here must not be finished at the store.
 */
export function countPurchase(store: Store, who: SaveOf, fact: Fact, { isTest, strangers }: { isTest: boolean; strangers: boolean }, room: Room, now: number): Refusal | Counted {
  const may = beforePurchase(store, who);
  if ("refused" in may) return may;
  const product = productFor(store, fact);
  if ("refused" in product) return product;
  if (product.kind !== fact.kind || fact.quantity < 1 || fact.quantity > PURCHASES.quantity) return no(store, { refused: "bad_purchase" });
  if (isTest && !fact.test) return no(store, { refused: "real_purchase" });
  if (!isTest && fact.test && !partOf(store, "purchases")!.test) return no(store, { refused: "test_purchase" });
  if (fact.waits) return no(store, { refused: "purchase_waits" });

  // First all that writes nothing: it is answered on a full day too, and takes none of the late places that the Worker has for purchases that are new.
  const [id, ours] = [hashOf(store, fact), now - store.offset];
  const row = rowOf(store, id);
  if (fact.refunded !== null) {
    // The store says it before its own news of the refund came.
    if (row && row.refunded === null && (product.kind !== "subscription" || fact.bought >= row.bought)) {
      const over = overBudget(store, room, now, strangers);
      if (over) return over;
      store.change(now, () => takeBack(store, row, fact.refunded!, now), "items");
    }
    return no(store, { refused: "purchase_refunded" });
  }
  if (row && row.refunded !== null && !runsAgain(row, fact)) return no(store, { refused: "purchase_refunded" });
  const known = callerNumber(store, who);
  // Before a new player is made. A purchase that can be made again stays with whoever had it, also when that player is gone.
  if (row && product.kind === "once" && row.player !== known) return no(store, { refused: "purchase_used" });
  if (!row && product.kind === "once" && ours - fact.bought > PURCHASES.young_days * DAY) return no(store, { refused: "purchase_too_old" });
  // The mark of a refund may have been here and be gone by now, and a text from before the refund does not name it. Google is asked live, so what it says is never old.
  if (!row && product.kind === "permanent" && ours - fact.said >= PURCHASES.refund_days * DAY) return no(store, { refused: "purchase_too_old" });
  const said = (again: boolean, gave: Gave, ends: number | null): Counted => ({ counted: true, again, product: product.key, gave: named(store, gave), ends_at: iso(ends), test: fact.test, finish: fact.store === "apple" });

  const later = !row || isLater(row, fact);
  const mine = !!row && row.player === known;
  let next: Row;
  if (!row) {
    next = { id, player: null, product: product.id, store: fact.store, quantity: fact.quantity, gave_json: "[]", short_json: null, refunded: null, test: Number(fact.test), bought: fact.bought, ends: fact.ends, news: fact.said, moves: 0, moved: null, goes: null };
  } else {
    next = later ? inPeriod(row, fact) : row;
    // One that can be used up never comes twice, whatever time the store says now.
    if (mine && row.refunded === null && (product.kind === "once" || (next.bought === row.bought && next.ends === row.ends))) return said(true, [], next.ends);
    if (row.player !== null && !mine) {
      const moves = row.moved !== null && ours - row.moved < PURCHASES.move_days * DAY ? row.moves : 0;
      if (moves >= PURCHASES.moves) return no(store, { refused: "purchase_elsewhere" });
      next = { ...next, moves: moves + 1, moved: ours };
    }
  }
  const over = overBudget(store, room, now, strangers);
  if (over) return over;

  return store.change(now, (): Refusal | Counted => {
    const number = known ?? playerFor(store, (who as { id: string }).id, now);
    if (number === null) return no(store, { refused: whyNone(store, (who as { id: string }).id) });
    const me = whoIs(store, number);
    if (mine && row.refunded === null) {
      give(store, next, product, me, now); // Another period.
      return said(true, [], next.ends);
    }
    // The signed text can be of an older period, from before the player changed to another subscription.
    const gives = later ? product : (productBy(store, row!.product) ?? product);
    const gave = give(store, next, gives, me, now);
    if (row && row.player !== null && !mine) settleAll(store, whoIs(store, row.player), partsOf(store, row).items, `purchase:${product.key}`, now);
    if (fact.older !== undefined) {
      const older = rowOf(store, hashOf(store, { store: fact.store, id: fact.older }));
      if (older && older.id !== id && (older.ends === null || older.ends > ours)) {
        save(store, { ...older, ends: ours });
        if (older.player !== null) settleAll(store, whoIs(store, older.player), partsOf(store, older).items, `purchase:${product.key}`, now);
      }
    }
    tell(store, "purchase.counted", { ...next, product: gives.id }, me, { quantity: next.quantity, gave: named(store, gave), ends_at: iso(next.ends) }, now);
    return said(false, gave, next.ends);
  }, "items");
}

/**
 * What a store told by itself. Each piece of news is a change of its own, and the same one again does nothing.
 * News of a purchase that we never saw is dropped, but for a refund at Apple: its mark says no when the purchase comes later. Google is asked about each one, so it needs none.
 * It works while purchases are off too, or the app is not named any more: players still have what they bought. Only that mark needs the setting. A full day refuses, and the caller sends it again.
 * shortcut: a reversal of a purchase that we never saw leaves nothing, so a refund that Apple sends again after it still marks the purchase. Keep the time of the reversal if that ever happens.
 */
export function purchaseNews(store: Store, news: News[], isTest: boolean, room: Room, now: number): Refusal | { changed: number } {
  let changed = 0;
  for (const one of news) {
    const id = hashOf(store, one);
    const row = rowOf(store, id);
    const fact = "kind" in one ? one : null;
    const product = row && productBy(store, row.product);
    const subscribed = (product?.kind ?? fact?.kind) === "subscription";
    let run: (() => void) | undefined;
    if (!row) {
      const settings = partOf(store, "purchases");
      const counts = fact && settings?.apple.includes(fact.app) && (isTest ? fact.test : !fact.test || settings.test);
      if (counts && one.what === "refunded" && fact.store === "apple")
        run = () => save(store, { id, player: null, product: null, store: fact.store, quantity: fact.quantity, gave_json: "[]", short_json: null, refunded: one.at, test: Number(fact.test), bought: fact.bought, ends: fact.ends, news: one.said, moves: 0, moved: null, goes: goesAt(undefined, { refunded: one.at, bought: 0 }) });
    } else if (one.said < row.news && (fact || subscribed)) continue; // It is older than what we know. Google names the time of the refund, and may have told us of a purchase that was already on its way back.
    else if (one.what === "refunded") {
      if (row.refunded === null && !(subscribed && fact && fact.bought < row.bought)) run = () => takeBack(store, { ...(subscribed && fact ? inPeriod(row, fact) : row), news: Math.max(row.news, one.said) }, one.at, now);
    } else if (one.what === "reversed") {
      const next = { ...row, news: Math.max(row.news, one.said) };
      if (subscribed && fact && fact.bought < row.bought) continue;
      if (row.refunded !== null) run = () => comeAgain(store, next, now);
      // The refund did not reach us yet. Apple sends it again, and it is older than this.
      else if (next.news > row.news) run = () => save(store, next);
    } else if (fact && subscribed && row.player !== null && (row.refunded === null ? isLater(row, fact) && (fact.bought !== row.bought || fact.ends !== row.ends) : runsAgain(row, fact))) {
      const next = rulesOf(store).products.find((other) => other[fact.store] === fact.product && other.kind === "subscription") ?? product!;
      run = () => void give(store, inPeriod(row, fact), next, whoIs(store, row.player!), now);
    }
    // Google says now that it runs. So a refund from before that, of a period that is over, does not end it.
    else if (one.what === "renewed" && fact?.store === "google" && subscribed && row.refunded === null && one.said > row.news) run = () => save(store, { ...row, news: one.said });
    if (!run) continue;
    const over = overBudget(store, room, now);
    if (over) return over;
    store.change(now, run, "items");
    changed++;
  }
  return { changed };
}

/** Of refunds at Google, those that would end a subscription here. All its periods share one token, so the caller asks Google first whether it still runs. `product` is its ID there. */
export function refundsToAsk(store: Store, refunds: { id: string; at: number }[]): { id: string; product: string }[] {
  const asks = new Map<string, string>();
  for (const { id, at } of refunds) {
    const row = rowOf(store, hashOf(store, { store: "google", id }));
    const product = row && row.refunded === null && at >= row.news ? productBy(store, row.product) : undefined;
    if (product?.kind === "subscription" && product.google !== null) asks.set(id, product.google);
  }
  return [...asks].map(([id, product]) => ({ id, product }));
}

const lineOf = (store: Store, row: Row): PurchaseLine => ({
  product: productBy(store, row.product)?.key ?? "",
  store: row.store,
  quantity: row.quantity,
  bought_at: iso(row.bought),
  test: !!row.test,
  refunded_at: iso(row.refunded),
  ends_at: iso(row.ends),
  short: named(store, JSON.parse(row.short_json ?? "[]") as Gave),
});
/** A player's purchases, the newest first. Nothing in a line of them opens one at the store. */
const rowsOf = (store: Store, player: number, most = -1) => store.all<Row>("SELECT * FROM purchase WHERE player = ? ORDER BY bought DESC, id LIMIT ?", player, most);
export function purchasesOf(store: Store, id: string): Refusal | { purchases: PurchaseLine[] } {
  const player = numberOf(store, id);
  return player === undefined ? no(store, { refused: "no_player" }) : { purchases: rowsOf(store, player, PURCHASES.listed).map((row) => lineOf(store, row)) };
}

/** Whether anybody can have bought something here. Products stay in the setup when purchases are turned off. */
export const sells = (store: Store) => store.extras && (partOf(store, "purchases") !== null || rulesOf(store).products.length > 0);

/** The purchases of a player whose mark stays after a deletion: `remove` below. */
export const marksLeft = (store: Store, player: number) => store.all<{ n: number }>("SELECT count(*) AS n FROM purchase WHERE player = ? AND goes IS NOT NULL", player)[0]!.n;

/** How many came or were renewed since midnight UTC by our clock, and how many were taken back. */
export function purchaseCounts(store: Store, now: number): PurchaseCounts {
  const from = new Date(now - store.offset).setUTCHours(0, 0, 0, 0);
  const count = (where: string, ...values: number[]) => store.all<{ n: number }>(`SELECT count(*) AS n FROM purchase WHERE ${where}`, ...values)[0]!.n;
  // A refund goes a fixed time after it came, so the index on that finds those of today.
  return { bought: count("bought >= ? AND product IS NOT NULL", from), refunded: count("goes >= ? AND refunded >= ?", from + PURCHASES.refund_days * DAY, from) };
}
/** For the page of the app: the newest purchases of all players. */
export const purchasePage = (store: Store, now: number): Pick<PurchasesOfApp, "on" | "today" | "last"> => ({
  on: partOf(store, "purchases") !== null,
  today: purchaseCounts(store, now),
  last: store
    .all<Row & { who: string | null }>("SELECT purchase.*, external_id AS who FROM purchase LEFT JOIN player ON player.number = purchase.player WHERE product IS NOT NULL ORDER BY bought DESC LIMIT ?", PURCHASES.shown)
    .map((row) => ({ ...lineOf(store, row), player: row.who })),
});

/* ---- The setup. ---- */

const productInWords = ({ kind, apple, google, gives, off }: Product) => {
  const at = listed([...(apple === null ? [] : ["Apple"]), ...(google === null ? [] : ["Google"])], "and");
  const how = { once: "It can be bought again.", permanent: "It is bought once, and the player keeps it.", subscription: "It is there while the subscription runs." }[kind];
  return `A purchase at ${at} gives ${giftsInWords(gives)}. ${how}${off ? " It is off, but a purchase at the store still counts, so take it out of the store too." : ""}`;
};
const FROM = { server: "Only your server sends purchases.", signed_in: "Players who signed in send purchases from the game.", everyone: "Every player sends purchases from the game, guests too." };
const settingsInWords = (value: PurchaseSettings | null) =>
  value === null
    ? "Purchases are off. None is counted. Refunds of those from before are still taken back."
    : `${FROM[value.from]} ${value.apple.length || value.google !== null ? `They have to be from ${listed([...value.apple, ...(value.google === null ? [] : [value.google])].map((app) => `\`${app}\``), "or")}.` : "No app at a store is named yet, so none is taken."} ${value.test ? "Test purchases count too, and give for real." : "Test purchases count only in the test app."}`;

/** Why this setup can't be. It looks at every product, because an item or a currency can go too. */
function wrongIn({ products, items, currencies }: Whole): Refused | null {
  // In other refusals `product` is what a spending limit is of.
  const no = (product: string, said: Omit<Refused, "product">) => ({ ...said, product }) as Refused;
  const bad = (product: string, field: string, message: string) => no(product, { refused: "bad_request", issues: [{ field: `products.${field}`, message }] });
  for (const { key, kind, apple, google, gives, off } of products) {
    for (const one of gives) {
      const thing = "item" in one ? items.find((item) => item.key === one.item) : currencies.find((currency) => currency.key === one.currency);
      if (!thing) return no(key, { refused: "item" in one ? "unknown_item" : "unknown_currency" });
      if (thing.off && !off) return bad(key, "gives", `\`${thing.key}\` is off. Turn the product off first, so that nobody buys something that is not there.`);
      if (kind !== "once" && (!("item" in one) || ("stack" in thing && thing.stack) || ("holds" in thing && thing.holds))) return bad(key, "gives", "This kind of product can move to another player and end, so it gives unique items only.");
    }
    for (const at of ["apple", "google"] as const) {
      const id = { apple, google }[at];
      if (id !== null && products.some((other) => other.key !== key && other[at] === id)) return bad(key, at, "Another product has this ID already. Each one belongs to one product.");
    }
  }
  return null;
}

/* ---- Exports and restores. ---- */

const text = z.string().max(300);
const time = z.iso.datetime().transform((said) => Date.parse(said)); // `restore` gets what this makes of a line.
const amount = z.int().min(0);
const gaveLine = z.array(z.union([z.strictObject({ item: text, amount, used: z.literal(true).optional() }), z.strictObject({ currency: text, amount })]));
/** `again`: a purchase of now that comes back after a restore: worker/restore-rules.ts. */
const shape = z.strictObject({
  purchase: z.strictObject({
    id: text, player: text.nullable(), product: text.nullable(), store: z.enum(["apple", "google"]), quantity: z.int().min(1), gave: gaveLine, short: gaveLine.nullable(), refunded_at: time.nullable(), test: z.boolean(),
    bought_at: time, ends_at: time.nullable(), news_at: time, moves: z.int().min(0), moved_at: time.nullable(), goes_at: time.nullable(), again: z.literal(true).optional(),
  }),
});
/** With an amount of 0 too: a unique item that was there already. */
const keyed = (rules: Rules, gave: Gave) =>
  gave.flatMap(([kind, id, amount, used]) => {
    const key = (kind === "item" ? rules.items : rules.currencies).find((one) => one.id === id)?.key;
    return key === undefined || kind === "goal" ? [] : [{ [kind]: key, amount, ...(used && { used: true }) }];
  });
const numbered = (rules: Rules, gave: z.output<typeof gaveLine>): Gave =>
  gave.flatMap((one): Gave => {
    const found = "item" in one ? rules.items.find(({ key }) => key === one.item) : rules.currencies.find(({ key }) => key === one.currency);
    return !found ? [] : "item" in one ? [unique(found.id, one.amount, !!one.used)] : [["currency", found.id, one.amount]];
  });
function fileLine(store: Store, player: string | null, row: Row) {
  const rules = rulesOf(store);
  return {
    purchase: {
      id: row.id, player, product: productBy(store, row.product)?.key ?? null, store: row.store, quantity: row.quantity, gave: keyed(rules, JSON.parse(row.gave_json) as Gave), short: row.short_json && keyed(rules, JSON.parse(row.short_json) as Gave), refunded_at: iso(row.refunded), test: !!row.test,
      bought_at: iso(row.bought), ends_at: iso(row.ends), news_at: iso(row.news), moves: row.moves, moved_at: iso(row.moved), goes_at: iso(row.goes),
    },
  };
}

/**
 * Loads one line. A line of the copy is written as it was: what it gave is in the copy too. One of now, `again`, is about what happened after the copy:
 * a purchase that the copy does not have gives again, and one that was refunded since is taken back. So nobody loses what they paid for.
 */
function load(store: Store, line: z.output<typeof shape>["purchase"], now: number) {
  const rules = rulesOf(store);
  const product = line.product === null ? undefined : rules.products.find(({ key }) => key === line.product);
  const player = line.player === null ? null : (numberOf(store, line.player) ?? null);
  const there = rowOf(store, line.id);
  const row: Row = {
    id: line.id, player, product: product?.id ?? null, store: line.store, quantity: line.quantity, gave_json: player === null ? "[]" : JSON.stringify(numbered(rules, line.gave)), short_json: line.short && JSON.stringify(numbered(rules, line.short)), refunded: line.refunded_at, test: Number(line.test),
    bought: line.bought_at, ends: line.ends_at, news: line.news_at, moves: line.moves, moved: line.moved_at, goes: line.goes_at,
  };
  // The player is on the deleted list. What must outlive them stays without them, as after a deletion.
  const goneToo = line.player !== null && player === null && row.goes === null;
  // The product was made after the copy and is gone. Without the row the purchase can count again when somebody makes the product again.
  const lost = line.product !== null && !product && row.refunded === null;
  if (goneToo || lost) return;
  if (!line.again) return void (there || save(store, row));
  if (row.refunded !== null) {
    if (there?.refunded === null) return takeBack(store, there, row.refunded, now, false);
    return void (there || save(store, row));
  }
  if (player === null) return void (there || save(store, row));
  const who = whoIs(store, player);
  const why = `purchase:${product!.key}`;
  const { items, rest } = partsOf(store, row);
  // The copy has what it gave, or what a refund left of it that did not stand.
  const has = there && there.player !== null ? partsOf(store, there).rest : null;
  const missing = !has ? rest : there!.refunded === null ? [] : taken(has, JSON.parse(there!.short_json ?? "[]") as Gave);
  const came = giveAll(store, who, named(store, missing), why, now, { past: true, quiet: true });
  // What was used up after the copy is there again, as a stack is. What was used up in the copy stays so.
  const used = isSamePeriod(there, row) ? partsOf(store, there!).used : [];
  const uniques = (JSON.parse(row.gave_json) as Gave).flatMap(([kind, id, amount]) => (kind === "item" && items.includes(id) ? [unique(id, amount, used.includes(id))] : []));
  save(store, { ...row, gave_json: JSON.stringify([...(has ?? came), ...uniques]) });
  settleAll(store, who, items, why, now);
  // It moved to another player since, or gives something else now.
  if (there && there.player !== null) settleAll(store, whoIs(store, there.player), partsOf(store, there).items, why, now);
}

export const purchasesLife: PartLife = {
  check: (_store, _sent, after, _now, copied) => (copied ? null : wrongIn(after)),
  settings: { purchases: { words: settingsInWords } },
  words: { products: (one) => productInWords(one as Product) },
  // Without its row somebody could delete their data, come back and count the same purchase again.
  remove(store, player) {
    store.all("UPDATE purchase SET player = NULL, gave_json = '[]', short_json = NULL WHERE player = ? AND goes IS NOT NULL", player);
    store.all("DELETE FROM purchase WHERE player = ?", player);
  },
  merge(store, guest, stays, now) {
    const moved = store.all<Pick<Row, "gave_json">>("UPDATE purchase SET player = ? WHERE player = ? RETURNING gave_json", stays, guest);
    if (moved.length) settleAll(store, whoIs(store, stays), moved.flatMap((row) => partsOf(store, row).items), "merge", now);
  },
  // `goes` is by our clock.
  clean(store, now) {
    const ours = now - store.offset;
    const gone = store.all<Row>("SELECT * FROM purchase WHERE goes <= ? LIMIT ?", ours, PIECE);
    if (!gone.length) return false;
    // We forget the purchase, and no refund comes any more. So what it gave is the player's for good.
    for (const row of gone) {
      if (row.player === null || row.refunded !== null) continue;
      const { items, used } = partsOf(store, row);
      for (const item of items) if (!used.includes(item)) store.all("UPDATE owned SET earned = 1 WHERE player = ? AND item = ? AND ends IS NULL", row.player, item);
    }
    store.all("DELETE FROM purchase WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(gone.map(({ id }) => id)));
    return gone.length === PIECE;
  },
  copy(store, player) {
    const purchases = rowsOf(store, player).map((row) => ({ ...lineOf(store, row), gave: named(store, JSON.parse(row.gave_json) as Gave) }));
    return purchases.length ? { purchases } : {};
  },
  playerLines(store, player) {
    const rows = store.all<Row>("SELECT * FROM purchase WHERE player = ? ORDER BY id", player);
    return rows.length ? rows.map((row) => fileLine(store, whoIs(store, player).id, row)) : [];
  },
  // Those without a player. They have an end, so the index of the ends finds them.
  appLines(store, after) {
    const [goes, id] = after === null ? [0, ""] : (JSON.parse(after) as [number, string]);
    const rows = store.all<Row>("SELECT * FROM purchase WHERE goes IS NOT NULL AND player IS NULL AND (goes, id) > (?, ?) ORDER BY goes, id LIMIT ?", goes, id, IN_FILE);
    const last = rows.at(-1);
    return { lines: rows.map((row) => fileLine(store, null, row)), next: rows.length === IN_FILE ? JSON.stringify([last!.goes, last!.id]) : null };
  },
  shapes: [shape],
  restore(store, line, now) {
    if (!(line as object).hasOwnProperty("purchase")) return false;
    load(store, (line as z.output<typeof shape>).purchase, now);
    return true;
  },
};
