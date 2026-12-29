import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { balanceOf } from "../worker/app-object/currency";
import { exportPart } from "../worker/app-object/export";
import { listFriends, relate } from "../worker/app-object/friends";
import { type Caller, canBeBought, giveAll } from "../worker/app-object/items";
import { openBy } from "../worker/app-object/day";
import { PART_SHARES } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import { rulesOf, saveRule } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { codeBatch, item as itemSchema, itemBuy, setup } from "../worker/schemas";
import { type App, createApp, createTestApp } from "../worker/apps";
import { studioOf } from "./agent";
import { room } from "./room";

/* What players own: the calls, what a save refuses, and what stays after a merge, an end and a restore. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const ANN: Caller = { id: "ann" };
const COINS = (amount: number) => ({ currency: "coins", amount });
const SETUP = {
  boards: [{ key: "b", title: "B", mode: "best", public: true, period: "day", prizes: [{ to: 1, item: "hat", amount: 1 }] }],
  currencies: [{ key: "coins", title: "Coins" }, { key: "gems", title: "Gems" }],
  goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 1 }], gives: [{ item: "potion", amount: 2 }, COINS(1)] }],
  rules: [{ key: "r", title: "R", on: "drop", do: [{ item: "potion", amount: 5 }] }],
  leagues: [{ key: "week", title: "Week", on: "tap", tiers: ["One"], size: 10, up: 1, down: 0, public: true }],
  items: [
    { key: "hat", title: "Hat", slots: ["head"], price: COINS(50) },
    { key: "cap", title: "Cap", slots: ["head"] },
    { key: "potion", title: "Potion", stack: true, most: 10, price: COINS(5), secret: true },
    { key: "pack", title: "Pack", holds: [{ item: "hat", amount: 1 }, { item: "potion", amount: 3 }, COINS(4)], price: COINS(20) },
    { key: "old", title: "Old", stack: true, off: true },
    { key: "soon", title: "Soon", price: COINS(1), starts: "2026-12-24T12:00:00Z", ends: "2026-12-25T12:00:00Z" },
  ],
};
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

let apps = 0;
const open = () => appObject(env, { id: `items ${++apps}`, jurisdiction: "eu" });
const save = (object: AppObject, sent: object) => object.saveSetup(setup.parse(sent) as never, LOTS) as Promise<any>;
/** An app with items, and Ann with 100 coins. */
const inside = (run: (store: Store, object: AppObject) => Promise<void> | void, more: object = {}) =>
  runInDurableObject(open(), async (object) => {
    expect(await save(object, { ...SETUP, ...more })).toMatchObject({ saved: true });
    await object.record({ player: "ann", key: "start", at: NOW, scores: [{ board: "b", score: 5 }] } as never, LOTS);
    await object.points("ann", { ...COINS(100), to_zero: false, reason: "start" }, "coins", LOTS);
    await run(object.store, object);
  });
let keys = 0;
const change = (object: AppObject, item: string, amount: number, more: object = {}, id = "ann") => object.changeItem(id, { item, amount, to_zero: false, reason: "shop", ...more }, `k${++keys}`, LOTS) as Promise<any>;
const buy = (object: AppObject, item: string, amount: number, price: object, who: Caller = ANN, key = `k${++keys}`) => object.buyItem(who, itemBuy.parse({ item, amount, price }), key, LOTS) as Promise<any>;
const use = (object: AppObject, item: string, amount: number, who: Caller = ANN) => object.consumeItem(who, { item, amount }, `k${++keys}`, LOTS) as Promise<any>;
const wear = (object: AppObject, slot: string, item: string | null, who: Caller = ANN) => object.wearItem(who, slot, item, LOTS) as Promise<any>;
const outfit = (object: AppObject, worn: Record<string, string>, who: Caller = ANN, budget = LOTS) => object.wearOutfit(who, worn, budget) as Promise<any>;
const amounts = (object: AppObject, who: Caller = ANN) => Object.fromEntries(((object.itemsOf(who) as any).items as { item: string; amount: number }[]).map(({ item, amount }) => [item, amount]));
const rows = (store: Store) => store.today(store.now()).rows_written;
/** What each player owns is the sum of their lines, while all of these are there. */
const adds = (store: Store) =>
  expect(store.all("SELECT player, item, amount FROM owned ORDER BY 1, 2")).toEqual(store.all("SELECT player, item, sum(amount) AS amount FROM owned_log GROUP BY 1, 2 HAVING sum(amount) <> 0 ORDER BY 1, 2"));

it("gives and takes, stops at the most, and counts one call once", () =>
  inside(async (store, object) => {
    expect(await change(object, "potion", 8)).toEqual({ duplicate: false, item: "potion", amount: 8, changed: 8 });
    expect(await change(object, "potion", 8)).toMatchObject({ amount: 10, changed: 2 });
    expect(await change(object, "potion", -11)).toEqual({ refused: "not_enough_items" });
    expect(await change(object, "potion", -11, { to_zero: true })).toMatchObject({ amount: 0, changed: -10 });
    expect([await change(object, "none", 1), await change(object, "old", 1), await change(object, "hat", 1, {}, "nobody")]).toEqual([{ refused: "unknown_item" }, { refused: "unknown_item" }, { refused: "no_player" }]);
    const again = () => object.changeItem("ann", { item: "potion", amount: 3, to_zero: false, reason: "shop" }, "same", LOTS);
    expect([await again(), await again()]).toEqual([{ duplicate: false, item: "potion", amount: 3, changed: 3 }, { duplicate: true, item: "potion", amount: 3 }]);
    // Nobody owns a bundle: it is unpacked.
    expect(await change(object, "pack", 2)).toEqual({ duplicate: false, item: "pack", amount: 0, changed: 2, gave: [{ item: "hat", amount: 1 }, { item: "potion", amount: 6 }, COINS(8)] });
    expect(await change(object, "pack", -1)).toEqual({ refused: "not_enough_items" });
    expect(amounts(object)).toEqual({ hat: 1, potion: 9 });
    adds(store);
    const { log, next } = object.itemLog("ann", { limit: 2 }) as any;
    expect(log.map(({ item, amount, why }: any) => [item, amount, why])).toEqual([["potion", 6, "call:shop"], ["hat", 1, "call:shop"]]);
    expect((object.itemLog("ann", { limit: 100, from: next }) as any).log).toHaveLength(3);
    expect(object.itemLog("nobody", { limit: 1 })).toEqual({ refused: "no_player" });
  }));

it("sells for the price that the player saw, and takes nothing when it cannot give all", () =>
  inside(async (store, object) => {
    const [coins] = rulesOf(store).currencies;
    expect(await buy(object, "potion", 2, COINS(5), ANN, "one")).toEqual({ duplicate: false, gave: [{ item: "potion", amount: 2 }], balance: 90 });
    expect(await buy(object, "potion", 2, COINS(5), ANN, "one")).toEqual({ duplicate: true, balance: 90 });
    expect(await buy(object, "potion", 1, COINS(4))).toEqual({ refused: "price_changed", price: COINS(5) });
    expect(await buy(object, "potion", 1, { currency: "gems", amount: 5 })).toMatchObject({ refused: "price_changed" }); // The same number of something else is another price.
    expect(await buy(object, "potion", 9, COINS(5))).toEqual({ refused: "item_full" });
    expect(await buy(object, "cap", 1, COINS(5))).toEqual({ refused: "not_for_sale" });
    expect(await buy(object, "old", 1, COINS(5))).toEqual({ refused: "unknown_item" });
    expect(await buy(object, "hat", 1, COINS(50))).toMatchObject({ balance: 40 });
    expect(await buy(object, "hat", 1, COINS(50))).toEqual({ refused: "item_full" });
    // The hat is there already. The rest comes, and the price stays.
    expect(await buy(object, "pack", 1, COINS(20))).toEqual({ duplicate: false, gave: [{ item: "potion", amount: 3 }, COINS(4)], balance: 24 });
    await change(object, "potion", 5);
    expect(await buy(object, "pack", 2, COINS(20))).toEqual({ refused: "not_enough" });
    expect([balanceOf(store, 1, coins!.id), amounts(object)]).toEqual([24, { hat: 1, potion: 10 }]);
    expect(store.all("SELECT why, sum(amount) AS n FROM ledger WHERE why LIKE 'buy:%' GROUP BY why ORDER BY why")).toEqual([{ why: "buy:hat", n: -50 }, { why: "buy:pack", n: -16 }, { why: "buy:potion", n: -10 }]);
    adds(store);
    // A sale has a start and an end, by the clock of the app.
    expect(await buy(object, "soon", 1, COINS(1))).toEqual({ refused: "not_for_sale" });
    vi.setSystemTime(NOW + DAY);
    expect(await buy(object, "soon", 1, COINS(1))).toMatchObject({ duplicate: false });
    vi.setSystemTime(NOW + 2 * DAY);
    expect(await buy(object, "soon", 1, COINS(1))).toEqual({ refused: "not_for_sale" });
  }));

it("refuses a bundle only when nothing of it would come", () =>
  inside(async (_, object) => {
    await save(object, { items: [{ key: "duo", title: "Duo", holds: [{ item: "hat", amount: 1 }, { item: "cap", amount: 1 }], price: COINS(1) }] });
    await change(object, "hat", 1);
    expect(await buy(object, "duo", 1, COINS(1))).toMatchObject({ gave: [{ item: "cap", amount: 1 }], balance: 99 });
    expect(await buy(object, "duo", 1, COINS(1))).toEqual({ refused: "item_full" });
  }));

it("sells no copy of a bundle that adds nothing", () =>
  inside(async (store, object) => {
    await save(object, { items: [{ key: "box", title: "Box", holds: [{ item: "hat", amount: 1 }], price: COINS(1) }, { key: "crate", title: "Crate", holds: [{ item: "hat", amount: 1 }, { item: "potion", amount: 4 }], price: COINS(1) }] });
    expect(await buy(object, "box", 100, COINS(1))).toEqual({ refused: "item_full" });
    // 3 crates fill the 10 potions, and the third still brings 2. A fourth would bring none.
    expect(await buy(object, "crate", 4, COINS(1))).toEqual({ refused: "item_full" });
    expect(await buy(object, "crate", 3, COINS(1))).toMatchObject({ gave: [{ item: "hat", amount: 1 }, { item: "potion", amount: 10 }], balance: 97 });
    expect(await buy(object, "crate", 1, COINS(1))).toEqual({ refused: "item_full" });
    adds(store);
  }));

it("does not sell or list a bundle while a part of it is off", () =>
  inside(async (store, object) => {
    const [hat] = SETUP.items as [object];
    const [coins] = rulesOf(store).currencies;
    const listed = (open: boolean) => (object.itemList(open) as any).items.some(({ key }: { key: string }) => key === "pack");
    expect(listed(true)).toBe(true);
    await save(object, { items: [{ ...hat, off: true }] });
    expect(await buy(object, "pack", 1, COINS(20))).toEqual({ refused: "not_for_sale" });
    expect([balanceOf(store, 1, coins!.id), listed(true), listed(false)]).toEqual([100, false, true]);
    await save(object, { items: [hat] });
    expect(await buy(object, "pack", 1, COINS(20))).toMatchObject({ duplicate: false });
    // The same for a currency in it.
    await save(object, { items: [{ key: "purse", title: "Purse", holds: [{ item: "potion", amount: 1 }, { currency: "gems", amount: 1 }], price: COINS(1) }], currencies: [{ key: "gems", title: "Gems", off: true }] });
    expect(await buy(object, "purse", 1, COINS(1))).toEqual({ refused: "not_for_sale" });
  }));

it("serves two calls at the same moment one after the other", async () => {
  const stub = open();
  await stub.saveSetup(setup.parse(SETUP) as never, LOTS);
  await stub.record({ player: "ann", key: "start", at: NOW, scores: [] } as never, LOTS);
  await stub.points("ann", { ...COINS(60), to_zero: false, reason: "start" }, "coins", LOTS);
  const said = (await Promise.all(["a", "b"].map((key) => stub.buyItem(ANN, itemBuy.parse({ item: "hat", price: COINS(50) }), key, LOTS)))) as any[];
  expect(said.map((one) => one.refused ?? one.balance).sort()).toEqual([10, "item_full"]);
});

it("uses up what is there, and takes off what is gone", () =>
  inside(async (store, object) => {
    await change(object, "potion", 3);
    await change(object, "hat", 1);
    expect([await use(object, "potion", 2), await use(object, "potion", 2), await use(object, "none", 1)]).toEqual([{ duplicate: false, item: "potion", amount: 1 }, { refused: "not_enough_items" }, { refused: "unknown_item" }]);
    expect(await wear(object, "head", "hat")).toEqual({ worn: { head: "hat" } });
    const before = rows(store);
    expect(await wear(object, "head", "hat")).toEqual({ worn: { head: "hat" } });
    expect(rows(store)).toBe(before);
    expect([await wear(object, "head", "cap"), await wear(object, "hand", "hat"), await wear(object, "head", "none")]).toEqual(Array(3).fill({ refused: "not_worn_there" }));
    expect((object.itemsOf(ANN) as any).items).toMatchObject([{ item: "hat", title: "Hat", amount: 1, worn: true, ends_at: null }, { item: "potion", worn: false }]);
    expect(await use(object, "hat", 1)).toMatchObject({ amount: 0 });
    expect(store.all("SELECT worn_json FROM player")).toEqual([{ worn_json: null }]);
    await change(object, "cap", 1);
    await wear(object, "head", "cap");
    expect([await wear(object, "head", null), await wear(object, "head", null)]).toEqual([{ worn: {} }, { worn: {} }]);
    // One that is off can still be used up.
    await save(object, { items: [{ ...SETUP.items[2], off: true }] });
    expect(await use(object, "potion", 1)).toMatchObject({ amount: 0 });
    adds(store);
  }));

it("shows what a player wears on public boards, in leagues and to nobody who asked for less", () =>
  inside(async (store, object) => {
    await change(object, "hat", 1);
    await wear(object, "head", "hat");
    await object.record({ player: "ann", key: "tap", at: NOW, scores: [], actions: [{ name: "tap", amount: 1 }] } as never, LOTS);
    const { handle } = store.all<{ handle: string }>("SELECT handle FROM player")[0]!;
    const shown = () => [(object.publicView("b", {} as never) as any).list?.[0]?.worn, (object.publicLeague("week", "ann") as any).list?.[0]?.worn];
    expect(handle).toBeTruthy();
    expect(shown()).toEqual([undefined, undefined]);
    await save(object, { item_use: { show: true } });
    expect(shown()).toEqual([{ head: "hat" }, { head: "hat" }]);
    expect((object.view("b", {} as never) as any).list[0]).not.toHaveProperty("worn"); // The server has a call of its own.
    // Off, in another slot, or restricted: nobody sees it, and no row is written.
    const hat = SETUP.items[0]!;
    await save(object, { items: [{ ...hat, slots: ["hand"] }] });
    expect(shown()).toEqual([undefined, undefined]);
    await save(object, { items: [{ ...hat, off: true }] });
    expect(shown()).toEqual([undefined, undefined]);
    await save(object, { items: [hat] });
    expect(shown()).toEqual([{ head: "hat" }, { head: "hat" }]);
    await object.restrict("ann", true, LOTS);
    expect(shown()).toEqual([undefined, undefined]);
  }));

it("lets a restricted player get nothing by themself, and take off what they wear", () =>
  inside(async (_, object) => {
    await change(object, "hat", 1);
    await wear(object, "head", "hat");
    await change(object, "cap", 1);
    await object.restrict("ann", true, LOTS);
    for (const said of [await buy(object, "potion", 1, COINS(5)), await use(object, "hat", 1), await wear(object, "head", "cap")]) expect(said).toEqual({ refused: "player_restricted" });
    expect(await wear(object, "head", null)).toEqual({ worn: {} });
  }));

it("shows friends nothing of what a restricted player wears", () =>
  inside(async (store, object) => {
    await save(object, { friends: "open", item_use: { show: true } });
    await change(object, "hat", 1);
    await wear(object, "head", "hat");
    await object.record({ player: "bob", key: "b", at: NOW, scores: [{ board: "b", score: 1 }] } as never, LOTS);
    expect(relate(store, { id: "bob" }, { id: "ann" }, { as: "friend", agreed: true }, LOTS, NOW)).toEqual({ is: "friend" });
    const seen = () => (listFriends(store, { id: "bob" }, "friends", 0, NOW) as any).people;
    expect(seen()).toMatchObject([{ player: "ann", worn: { head: "hat" } }]);
    await object.restrict("ann", true, LOTS);
    expect(seen()[0]).not.toHaveProperty("worn");
  }));

it("lets a game do what the setting allows, in its own share of the day", () =>
  inside(async (store, object) => {
    await save(object, { item_use: { from: "everyone" } });
    const { player } = (await object.startGuest(LOTS)) as { player: string };
    const guest: Caller = { holder: player };
    await object.points(player, { ...COINS(100), to_zero: false, reason: "start" }, "g", LOTS);
    expect(await buy(object, "hat", 1, COINS(50), guest, "same")).toMatchObject({ balance: 50 });
    // The key of a game is another one than the same key of the server.
    expect(await buy(object, "hat", 1, COINS(50), guest, "same")).toEqual({ duplicate: true, balance: 50 });
    expect(await object.changeItem(player, { item: "cap", amount: 1, to_zero: false, reason: "x" }, "same", LOTS)).toMatchObject({ duplicate: false });
    expect(await wear(object, "head", "hat", guest)).toEqual({ worn: { head: "hat" } });
    expect(store.today(NOW).open_items).toBeGreaterThan(5);
    const before = [rows(store), store.today(NOW).open_items];
    for (const said of [await buy(object, "hat", 1, COINS(50), guest), await use(object, "potion", 1, guest), await wear(object, "head", "potion", guest)]) expect(said).toHaveProperty("refused");
    expect([rows(store), store.today(NOW).open_items]).toEqual(before); // What is refused costs nothing.
    await save(object, { item_use: { from: "signed_in" } });
    expect(await buy(object, "potion", 1, COINS(5), guest)).toEqual({ refused: "sign_in_first" });
    await save(object, { item_use: null });
    expect([await use(object, "hat", 1, guest), await wear(object, "head", "cap", guest), await buy(object, "potion", 1, COINS(5), { holder: "ann" })]).toEqual([{ refused: "server_only" }, { refused: "server_only" }, { refused: "bad_player_secret" }]);
    expect(await wear(object, "head", null, guest)).toEqual({ worn: {} });
    expect(amounts(object, guest)).toEqual({ hat: 1, cap: 1 });
    // Guests have used their share. The server goes on.
    await save(object, { item_use: { from: "everyone" } });
    const small = room(1000);
    store.change(NOW, () => store.all("UPDATE usage_day SET open_items = 5000"));
    expect(await object.consumeItem(guest, { item: "hat", amount: 1 }, "late", small)).toMatchObject({ refused: "share_used", part: "items" });
    expect(await object.consumeItem({ id: player }, { item: "hat", amount: 1 }, "late", small)).toMatchObject({ duplicate: false });
  }));

it("keeps half of a game's share for buying, however often one player changes what they wear", () =>
  inside(async (store, object) => {
    await save(object, { item_use: { from: "everyone" } });
    const { player } = (await object.startGuest(LOTS)) as { player: string };
    const guest: Caller = { holder: player };
    for (const item of ["hat", "cap"]) await change(object, item, 1, {}, player);
    await object.points(player, { ...COINS(100), to_zero: false, reason: "start" }, "g", LOTS);
    await wear(object, "head", "hat", guest);
    const small = room(1000);
    const most = openBy((small.strangers * PART_SHARES.items.guest) / 100, NOW);
    const used = (n: number) => store.change(NOW, () => store.all("UPDATE usage_day SET open_items = ?", n));
    used(Math.floor(most / 2) - 1);
    expect(await outfit(object, { head: "cap" }, guest, small)).toEqual({ worn: { head: "cap" } });
    used(Math.ceil(most / 2));
    for (const said of [await outfit(object, { head: "hat" }, guest, small), await object.wearItem(guest, "head", "hat", small)]) expect(said).toMatchObject({ refused: "share_used", part: "items" });
    expect(await object.buyItem(guest, itemBuy.parse({ item: "potion", amount: 2, price: COINS(5) }), "b", small)).toMatchObject({ duplicate: false });
    expect(await object.consumeItem(guest, { item: "potion", amount: 1 }, "u", small)).toMatchObject({ amount: 1 });
    expect(await object.wearItem(guest, "head", null, small)).toEqual({ worn: {} });
    expect(await object.wearItem({ id: player }, "head", "hat", small)).toEqual({ worn: { head: "hat" } });
    // A full day is still the reason that comes first.
    store.change(NOW, () => store.all("UPDATE usage_day SET rows_written = ?", small.rows));
    expect(await object.wearItem(guest, "head", "cap", small)).toMatchObject({ refused: "over_budget" });
  }));

it("gives items from achievements, rules and prizes", () =>
  inside(async (store, object) => {
    await object.record({ player: "ann", key: "tap", at: NOW, scores: [], actions: [{ name: "tap", amount: 1 }, { name: "drop", amount: 1 }] } as never, LOTS);
    expect(amounts(object)).toEqual({ potion: 7 });
    expect(store.all("SELECT why, amount FROM owned_log ORDER BY number")).toEqual([{ why: "goal:ten", amount: 2 }, { why: "rule:r", amount: 5 }]);
    vi.setSystemTime(NOW + 2 * DAY);
    await object.alarm();
    expect(amounts(object)).toEqual({ potion: 7, hat: 1 });
    expect(store.all("SELECT why FROM owned_log WHERE why LIKE 'prize%'")).toHaveLength(1);
    adds(store);
  }));

it("refuses a setup that names what is not there, or closes what somebody can pay for", () =>
  inside(async (store, object) => {
    const [hat, , potion] = SETUP.items as [object, object, object];
    const wrong = async (sent: object) => {
      const said = await save(object, sent);
      expect(said, JSON.stringify(sent)).toHaveProperty("refused");
      return said;
    };
    expect(await wrong({ items: [{ key: "a", title: "A", price: { currency: "none", amount: 1 } }] })).toMatchObject({ refused: "unknown_currency", item: "a" });
    expect(await wrong({ items: [{ key: "a", title: "A", holds: [{ item: "none", amount: 1 }] }] })).toMatchObject({ refused: "unknown_item", item: "a" });
    expect(await wrong({ items: [{ key: "a", title: "A", holds: [{ item: "pack", amount: 1 }] }] })).toMatchObject({ refused: "bad_request", item: "a" });
    expect(await wrong({ goals: [{ key: "a", title: "A", steps: [{ on: "x", count: 1 }], gives: [{ item: "none", amount: 1 }] }] })).toMatchObject({ refused: "unknown_item", goal: "a" });
    expect(await wrong({ goals: [{ key: "a", title: "A", steps: [{ on: "x", count: 1 }], unchecked: true, gives: [{ item: "hat", amount: 1 }] }] })).toMatchObject({ refused: "unchecked_pays", name: "item.hat" });
    expect(await wrong({ rules: [{ key: "a", title: "A", on: "x", do: [{ item: "none", amount: 1 }] }] })).toMatchObject({ refused: "unknown_name", name: "item.none" });
    expect(await wrong({ boards: [{ key: "c", title: "C", mode: "best", period: "day", prizes: [{ to: 1, item: "old", amount: 1 }] }] })).toMatchObject({ refused: "unknown_item" });
    // A price needs its currency, also when a whole file leaves the currency out.
    expect(await wrong({ currencies: [{ key: "coins", title: "Coins", off: true }] })).toMatchObject({ refused: "setup_in_use", currency: "coins", item: "hat" });
    expect(await wrong({ complete: true, items: [] })).toMatchObject({ refused: "setup_in_use" });
    expect(await wrong({ items: Array.from({ length: 20 }, (_, i) => ({ key: `s${i}`, title: "S", slots: [`slot${i}`] })) })).toMatchObject({ refused: "bad_request" });
    // What a player has fixes what it is.
    await change(object, "potion", 2);
    expect(await wrong({ items: [{ ...potion, stack: false, most: 1 }] })).toMatchObject({ refused: "setup_in_use", item: "potion", fields: ["stack"] });
    expect(await save(object, { items: [{ ...potion, most: 1 }] })).toMatchObject({ saved: true });
    expect(await change(object, "potion", 1)).toMatchObject({ amount: 2, changed: 0 });
    // Somebody can pay for a product at any time, so what it gives stays on.
    store.change(NOW, () => saveRule(store, "products", { key: "pro", title: "Pro", kind: "once", off: false, gives: [{ item: "pack", amount: 1 }] } as never));
    expect(await wrong({ items: [{ ...SETUP.items[3], off: true }] })).toMatchObject({ refused: "setup_in_use", item: "pack", product: "pro" });
    // What nobody owns and nothing names can go off, and it says so.
    const said = await save(object, { items: [{ ...hat, off: true }] });
    expect(said.items[0].reads).toBe("A player can own one. It can be worn in the slot `head`. It costs 50 `coins`. It's off: nobody can get it or wear it. Players keep what they have.");
  }));

it("says which currencies somebody can get for money, and keeps them out of a fee", () =>
  inside(async (store, object) => {
    const bought = () => ["coins", "gems"].map((key) => canBeBought(rulesOf(store), key));
    expect(bought()).toEqual([false, false]);
    store.change(NOW, () => saveRule(store, "products", { key: "pro", title: "Pro", kind: "once", apple: "g.pro", off: true, gives: [{ currency: "gems", amount: 5 }] } as never));
    expect(bought()).toEqual([false, true]); // Also while the product is off: a purchase still gives.
    store.change(NOW, () => saveRule(store, "tournaments", { key: "cup", title: "Cup", off: false, fee: COINS(5) } as never));
    // A bundle turns gems into coins.
    expect(await save(object, { items: [{ key: "trade", title: "Trade", holds: [COINS(10)], price: { currency: "gems", amount: 1 } }] })).toMatchObject({ refused: "setup_in_use", currency: "coins", tournament: "cup" });
    store.change(NOW, () => saveRule(store, "tournaments", { key: "cup", title: "Cup", off: true, fee: COINS(5) } as never));
    expect(await save(object, { items: [{ key: "trade", title: "Trade", holds: [COINS(10)], price: { currency: "gems", amount: 1 } }] })).toMatchObject({ saved: true });
    expect(bought()).toEqual([true, true]);
  }));

it("keeps a file as it was sent, and fills in what is left out", () => {
  expect(itemSchema.parse({ key: "a", title: "A", stack: true }).most).toBe(999);
  expect(itemSchema.parse({ key: "a", title: "A", most: 1 })).not.toHaveProperty("most");
  for (const wrong of [{ most: 2 }, { holds: [] }, { holds: [COINS(1)], stack: true }, { holds: [COINS(1)], slots: ["head"] }, { holds: [{ goal: "ten" }] }, { holds: [COINS(1), COINS(2)] }, { starts: "2026-12-24T00:00:00Z", ends: "2026-12-23T00:00:00Z" }, { price: COINS(0) }])
    expect(itemSchema.safeParse({ key: "a", title: "A", ...wrong }).success, JSON.stringify(wrong)).toBe(false);
  return inside(async (_, object) => {
    const file = (await object.setup()) as any;
    expect(await save(object, { ...file, complete: true, check: true })).toMatchObject({ items: SETUP.items.map(({ key }) => ({ key, result: "same" })), turned_off: [] });
  });
});

it("lists items for the server, and for anybody without the secret ones and those that are off", () =>
  inside((_, object) => {
    const keys = (open: boolean) => (object.itemList(open) as any).items.map(({ key }: { key: string }) => key);
    expect(keys(false)).toEqual(["hat", "cap", "potion", "pack", "old", "soon"]);
    expect(keys(true)).toEqual(["hat", "cap", "pack", "soon"]);
    expect((object.itemList(true) as any).items[0]).toEqual({ key: "hat", title: "Hat", description: null, icon: expect.stringContaining("treasure-chest"), banner: null, kind: null, stack: false, most: 1, slots: ["head"], price: COINS(50), starts: null, ends: null });
  }));

/** The text that says that a sale ends in an hour: worker/app-object/news.ts sets the timer. */
const LAST_HOUR = { messages: { templates: [{ key: "last", on: "sale.ends", hours_before: 1, title: "Sale", text: "Last hour for {title}" }] } };
const HOUR = 3600e3;
it("sets one timer for the end of a sale while a text speaks of it, and takes it away with the sale", () =>
  inside(async (store, object) => {
    const timers = () => store.all("SELECT ref, due FROM timer WHERE kind = 'soon'");
    const soon = SETUP.items[5]!;
    expect(timers()).toEqual([]);
    await save(object, LAST_HOUR);
    expect(timers()).toEqual([{ ref: "sale.ends soon", due: Date.parse(soon.ends!) - HOUR }]);
    await save(object, { items: [{ ...soon, ends: "2026-12-26T12:00:00Z" }] });
    expect(timers()).toEqual([{ ref: "sale.ends soon", due: Date.parse("2026-12-26T12:00:00Z") - HOUR }]);
    await save(object, { items: [{ ...soon, price: null }] });
    expect(timers()).toEqual([]);
  }));

it("goes by the clock of a test app for a sale, and sets its end again when the clock goes back", async () => {
  const actor = await studioOf(env.DB, "items-clock");
  const test = (await createTestApp(env, actor, (await createApp(env.DB, actor, "Game"))!)) as App;
  await runInDurableObject(appObject(env, test), async (object) => {
    await save(object, { ...SETUP, ...LAST_HOUR });
    const start = async () => {
      await object.record({ player: "ann", key: "start", at: object.store.now(), scores: [] } as never, LOTS);
      await object.points("ann", { ...COINS(100), to_zero: false, reason: "start" }, "coins", LOTS);
    };
    await start();
    expect(await buy(object, "soon", 1, COINS(1))).toEqual({ refused: "not_for_sale" });
    await object.forward(36 * 60, LOTS);
    expect(await buy(object, "soon", 1, COINS(1))).toMatchObject({ duplicate: false });
    await object.forward(24 * 60, LOTS);
    const timers = () => object.store.all("SELECT ref, due FROM timer WHERE kind = 'soon'");
    expect(timers()).toEqual([]);
    expect(await object.resetClock(LOTS)).toMatchObject({ ahead_minutes: 0 });
    expect(timers()).toEqual([{ ref: "sale.ends soon", due: Date.parse(SETUP.items[5]!.ends!) - HOUR }]);
    expect(object.store.all("SELECT * FROM owned")).toEqual([]);
    await start();
    expect(await buy(object, "soon", 1, COINS(1))).toEqual({ refused: "not_for_sale" });
    // The codes that were made today count from 0 again too.
    const made = (key: string, count: number) => object.makeGiftCodes(key, count, `m${++keys}`, LOTS) as Promise<any>;
    const batch = (key: string) => object.saveGiftCodes(key, codeBatch.parse({ title: "B", gives: [{ item: "hat", amount: 1 }], ends: "2027-01-23T12:00:00Z" }), LOTS);
    await batch("one");
    for (let i = 0; i < 10; i++) expect((await made("one", 1000)).codes).toHaveLength(1000);
    await object.deleteGiftCodes("one");
    await batch("two");
    expect(await made("two", 1)).toEqual({ refused: "gift_codes_full" });
    await object.resetClock(LOTS);
    expect((await made("two", 1)).codes).toHaveLength(1);
  });
});

it("counts one that ended as none, before the clean-up takes it", () =>
  inside(async (store, object) => {
    const hat = [{ item: "hat", amount: 1 }];
    store.change(NOW, () => giveAll(store, { number: 1, id: "ann" }, hat, "purchase:pro", NOW, { past: true, ends: NOW + DAY }));
    expect(await buy(object, "hat", 1, COINS(50))).toEqual({ refused: "item_full" });
    expect((object.itemsOf(ANN) as any).items[0].ends_at).toBe(new Date(NOW + DAY).toISOString());
    vi.setSystemTime(NOW + DAY);
    expect([amounts(object), await use(object, "hat", 1), await wear(object, "head", "hat")]).toEqual([{}, { refused: "not_enough_items" }, { refused: "not_worn_there" }]);
    expect(await buy(object, "hat", 1, COINS(50))).toMatchObject({ gave: hat });
    expect(store.all("SELECT ends, earned FROM owned")).toEqual([{ ends: null, earned: 1 }]);
    adds(store);
  }));

it("is in the copy of the player and in an export, and goes with the player", async () => {
  const lines: string[] = [];
  let kept: object[][] = [];
  const both = (store: Store) => ["owned", "owned_log"].map((table) => store.all(`SELECT * FROM ${table}`));
  await inside(async (store, object) => {
    await change(object, "hat", 1);
    await change(object, "potion", 4);
    await wear(object, "head", "hat");
    const at = new Date(NOW).toISOString();
    expect(copyOf(store, "ann")).toMatchObject({
      items: [{ item: "hat", amount: 1, ends_at: null }, { item: "potion", amount: 4, ends_at: null }],
      items_log: [{ item: "hat", amount: 1, why: "call:shop", at }, { item: "potion", amount: 4, why: "call:shop", at }],
      worn: { head: "hat" },
    });
    for (let from: string | null = null; ; ) {
      const part = exportPart(store, from);
      lines.push(...part.lines);
      if (!(from = part.next)) break;
    }
    kept = both(store);
    await object.erase("ann", NOW, LOTS);
    expect(both(store)).toEqual([[], []]);
  });
  await runInDurableObject(open(), async (other) => {
    await other.restorePart(lines);
    await other.restorePart(lines.filter((line) => line.startsWith('{"owned'))); // The same piece twice changes nothing.
    expect(both(other.store)).toEqual(kept);
    expect(other.store.all("SELECT worn_json FROM player")).toEqual([{ worn_json: '{"head":"hat"}' }]);
  });
});

it("adds what two players have who become one", () =>
  inside(async (store, object) => {
    const { player } = (await (await save(object, { item_use: { from: "everyone" } }), object.startGuest(LOTS))) as { player: string };
    await change(object, "potion", 6);
    await change(object, "potion", 7, {}, player);
    await change(object, "hat", 1, {}, player);
    await wear(object, "head", "hat", { id: player });
    expect(mergePlayers(store, "ann", { guest: player, add: false } as never, "m1", LOTS, NOW)).toMatchObject({ refused: "both_have_totals" });
    expect(mergePlayers(store, "ann", { guest: player, add: true } as never, "m2", LOTS, NOW)).not.toHaveProperty("refused");
    expect(amounts(object)).toEqual({ hat: 1, potion: 10 });
    expect((object.itemsOf(ANN) as any).items[0].worn).toBe(true);
    adds(store);
  }));

it("counts an item that somebody buys, uses or wears as a sign of life", () =>
  inside(async (store, object) => {
    const day = () => store.all<{ day: string | null }>("SELECT played_day AS day FROM player")[0]!.day;
    const forget = () => store.change(store.now(), () => store.all("UPDATE player SET played_day = NULL"));
    expect(day()).toBeNull();
    for (const does of [() => buy(object, "hat", 1, COINS(50)), () => buy(object, "potion", 1, COINS(5)), () => use(object, "potion", 1), () => wear(object, "head", "hat")]) {
      expect(await does()).not.toHaveProperty("refused");
      expect(day()).toBe("2026-12-23");
      forget();
    }
    await wear(object, "head", null);
    expect(day()).toBeNull();
  }));

const PAINT = { key: "paint", title: "Paint", slots: ["car", "helmet"] };
const HORN = { key: "horn", title: "Horn", slots: ["car"] };
/** The same app with a paint for two places, and Ann owns it, the hat and the horn. */
const painted = (run: (store: Store, object: AppObject) => Promise<void> | void) =>
  inside(async (store, object) => {
    expect(await save(object, { items: [PAINT, HORN] })).toMatchObject({ saved: true });
    for (const item of ["paint", "horn", "hat"]) await change(object, item, 1);
    await run(store, object);
  });
const stored = (store: Store) => store.all<{ worn_json: string | null }>("SELECT worn_json FROM player WHERE external_id = 'ann'")[0]!.worn_json;

it("lets one item fit several places, and takes it out of all of them when it is gone", () =>
  painted(async (store, object) => {
    expect(await wear(object, "car", "paint")).toEqual({ worn: { car: "paint" } });
    expect(await wear(object, "helmet", "paint")).toEqual({ worn: { car: "paint", helmet: "paint" } });
    expect(await wear(object, "head", "paint")).toEqual({ refused: "not_worn_there" });
    const listed = (object.itemList(false) as any).items.filter(({ key }: any) => ["paint", "horn", "pack"].includes(key));
    expect(listed.map(({ key, slots }: any) => [key, slots])).toEqual([["pack", undefined], ["paint", ["car", "helmet"]], ["horn", ["car"]]]);
    // The setup reads back as it was sent, so that it can be saved again.
    const read = (await object.setup()) as any;
    const [paint, horn] = ["paint", "horn"].map((key) => read.items.find((one: any) => one.key === key));
    expect([paint.slots, horn.slots]).toEqual([["car", "helmet"], ["car"]]);
    expect((await save(object, { items: [paint, horn], check: true })).items.map(({ result }: any) => result)).toEqual(["same", "same"]);
    const said = await save(object, { items: [PAINT], check: true });
    expect(said.items[0]).toMatchObject({ result: "same", reads: "A player can own one. It can be worn in the slots `car` and `helmet`, in one or in several at once. It isn't sold." });
    // It loses one place, and nobody sees it there.
    expect(await save(object, { items: [{ key: "paint", title: "Paint", slots: ["helmet"] }] })).toMatchObject({ saved: true });
    expect((await outfit(object, { helmet: "paint" })).worn).toEqual({ helmet: "paint" });
    await save(object, { items: [PAINT] });
    await outfit(object, { car: "paint", helmet: "paint" });
    await change(object, "paint", -1);
    expect(stored(store)).toBeNull();
  }));

it("refuses a bundle with places, one place twice and more places than there can be", () => {
  const many = (length: number) => Array.from({ length }, (_, i) => `s${i}`);
  for (const wrong of [{ holds: [COINS(1)] }, { slots: ["car", "car"] }, { slots: many(21) }]) expect(itemSchema.safeParse({ ...PAINT, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
  expect(itemSchema.safeParse({ ...PAINT, slots: many(20) }).success).toBe(true);
});

it("counts every place of every item toward the limit, and changes where an owned one fits", () =>
  painted(async (_, object) => {
    // head, car and helmet are there: 17 more are 20.
    const more = (length: number) => ({ items: [{ key: "big", title: "Big", slots: Array.from({ length }, (_, i) => `s${i}`) }] });
    expect(await save(object, more(18))).toMatchObject({ refused: "bad_request" });
    expect(await save(object, more(17))).toMatchObject({ saved: true });
    expect(await save(object, { items: [{ ...PAINT, slots: ["car", "head"] }] })).toMatchObject({ saved: true });
  }));

it("sets a whole outfit at once, all of it or nothing", () =>
  painted(async (store, object) => {
    await wear(object, "head", "hat");
    expect(await outfit(object, { car: "paint", helmet: "paint" })).toEqual({ worn: { car: "paint", helmet: "paint" } }); // The hat comes off.
    const all = { head: "hat", car: "horn", helmet: "paint" };
    expect(await outfit(object, all)).toEqual({ worn: all });
    const before = rows(store);
    expect(await outfit(object, { helmet: "paint", car: "horn", head: "hat" })).toEqual({ worn: all });
    expect(rows(store)).toBe(before);
    // The first wrong one is named, and nothing changes: not there, not owned, not an item, off.
    expect(await outfit(object, { car: "paint", head: "horn", helmet: "horn" })).toEqual({ refused: "not_worn_there", slot: "head" });
    expect(await outfit(object, { head: "cap" })).toEqual({ refused: "not_worn_there", slot: "head" });
    expect(await outfit(object, { car: "none" })).toEqual({ refused: "not_worn_there", slot: "car" });
    await save(object, { items: [{ ...HORN, off: true }] });
    expect(await outfit(object, all)).toEqual({ refused: "not_worn_there", slot: "car" });
    expect(stored(store)).toBe(JSON.stringify(all));
    expect(await outfit(object, all, { id: "nobody" })).toEqual({ refused: "no_player" });
    // To take everything off passes a restriction and a full limit, and the second time writes nothing.
    await object.restrict("ann", true, LOTS);
    expect(await outfit(object, { head: "hat" })).toEqual({ refused: "player_restricted" });
    expect(await outfit(object, {}, ANN, room(0))).toEqual({ worn: {} });
    const after = rows(store);
    expect(await outfit(object, {}, ANN, room(0))).toEqual({ worn: {} });
    expect([stored(store), rows(store)]).toEqual([null, after]);
  }));

it("lets a game set its outfit only while it may, and take it off at any time", () =>
  painted(async (_, object) => {
    await save(object, { item_use: { from: "everyone" } });
    const { player } = (await object.startGuest(LOTS)) as { player: string };
    const guest: Caller = { holder: player };
    await change(object, "paint", 1, {}, player);
    expect(await outfit(object, { car: "paint" }, guest)).toEqual({ worn: { car: "paint" } });
    await save(object, { item_use: null });
    expect(await outfit(object, { helmet: "paint" }, guest)).toEqual({ refused: "server_only" });
    expect(await outfit(object, {}, guest)).toEqual({ worn: {} });
    expect(await outfit(object, {}, { holder: "nobody" })).toEqual({ refused: "bad_player_secret" });
  }));

it("holds 1,000 items in 20 places, and a copy brings all of them back", async () => {
  const slots = Array.from({ length: 19 }, (_, i) => `place${i}`); // `head` is the 20th.
  const items = Array.from({ length: 1000 - SETUP.items.length }, (_, i) => ({ key: `thing-${i}`, title: `Thing number ${i}`, slots: [slots[i % 19]!, slots[(i + 1) % 19]!] }));
  const lines: string[] = [];
  let worn: Record<string, string> = {};
  await inside(async (_, object) => {
    for (let at = 0; at < items.length; at += 250) expect(await save(object, { items: items.slice(at, at + 250) })).toMatchObject({ saved: true });
    expect(await save(object, { items: [{ key: "one-more", title: "M" }] })).toMatchObject({ refused: "too_many_rules" });
    for (let i = 0; i < 19; i++) await change(object, `thing-${i}`, 1);
    worn = Object.fromEntries(slots.map((slot, i) => [slot, `thing-${i}`]));
    expect(await outfit(object, worn)).toEqual({ worn });
    expect((object.itemList(true) as any).items.length).toBeGreaterThan(990);
    for (let from: string | null = null; ; ) {
      const part = exportPart(object.store, from);
      lines.push(...part.lines);
      if (!(from = part.next)) break;
    }
  });
  await runInDurableObject(open(), async (other) => {
    await other.checkPart(lines);
    await other.restorePart(lines);
    expect(rulesOf(other.store).items).toHaveLength(1000);
    expect((other.itemsOf(ANN) as any).items.filter(({ worn }: any) => worn)).toHaveLength(19);
    expect(await outfit(other, worn)).toEqual({ worn });
  });
});
