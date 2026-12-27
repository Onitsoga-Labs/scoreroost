import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { award, balanceOf } from "../worker/app-object/currency";
import { type Gave, cannotGive, giveAll, giveItem, namesIn, takeAll, wornOf } from "../worker/app-object/items";
import { savePart } from "../worker/app-object/parts";
import { countLook } from "../worker/app-object/score";
import { rulesOf, saveRule } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { type Gift, setup } from "../worker/schemas";
import { room } from "./room";

/* The one way in which a player gets something, whoever gives it. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const ANN = { number: 1, id: "ann" };
const item = (key: string, more: object = {}) => ({ key, title: key, off: false, ...more });
/** An app with a player, two currencies, two goals and three items. */
const inside = (name: string, run: (store: Store, object: AppObject) => void) =>
  runInDurableObject(appObject(env, { id: `gives ${name}`, jurisdiction: "eu" }), async (object) => {
    const { store } = object;
    expect(await object.saveSetup(
      setup.parse({
        currencies: [{ key: "coins", title: "Coins", most: 100 }, { key: "old", title: "Old", off: true }],
        goals: [
          { key: "ten", title: "Ten", levels: [1, 5], steps: [{ on: "tap", count: 5 }], gives: [{ currency: "coins", amount: 5 }] },
          { key: "open", title: "Open", steps: [{ on: "tap", count: 1 }], unchecked: true },
        ],
      }) as never,
      LOTS,
    )).toMatchObject({ saved: true });
    countLook(store, ANN.id, { avatar: 1 }, NOW, LOTS, NOW);
    store.change(NOW, () => {
      saveRule(store, "items", item("potion", { stack: true, most: 10 }));
      saveRule(store, "items", item("hat", { slots: ["head"] }));
      saveRule(store, "items", item("gone", { off: true }));
    });
    await run(store, object);
  });
const idOf = (store: Store, key: string) => rulesOf(store).items.find((one) => one.key === key)!.id;
const give = (store: Store, gives: Gift[], why = "server", now = NOW, options = {}) => store.change(now, () => giveAll(store, ANN, gives, why, now, options)) as Gave;
const owned = (store: Store) => store.all("SELECT item, amount, ends, earned FROM owned ORDER BY item");
const log = (store: Store) => store.all<{ amount: number; why: string }>("SELECT amount, why FROM owned_log ORDER BY number").map(({ amount, why }) => [amount, why]);

it("gives one of each kind, says what came, and leaves out what cannot come", () =>
  inside("kinds", (store) => {
    const { currencies, goals } = rulesOf(store);
    const [coins, ten] = [currencies.find(({ key }) => key === "coins")!.id, goals.find(({ key }) => key === "ten")!.id];
    expect(give(store, [{ currency: "coins", amount: 7 }, { item: "potion", amount: 3 }, { item: "hat", amount: 1 }, { goal: "ten" }], "message:4")).toEqual([
      ["currency", coins, 7], ["item", idOf(store, "potion"), 3], ["item", idOf(store, "hat"), 1], ["goal", ten, 2],
    ]);
    expect(balanceOf(store, 1, coins)).toBe(17); // Each level of the goal gives 5.
    // Off, not there, or a goal that a game could have made up.
    expect(give(store, [{ currency: "old", amount: 1 }, { currency: "none", amount: 1 }, { item: "gone", amount: 1 }, { item: "none", amount: 1 }, { goal: "open" }, { goal: "ten" }, { item: "hat", amount: 1 }])).toEqual([]);
    expect(give(store, [{ currency: "coins", amount: 500 }, { item: "potion", amount: 50 }])).toEqual([["currency", coins, 83], ["item", idOf(store, "potion"), 7]]);
    expect(store.all("SELECT source, given FROM flow WHERE source LIKE 'message%'")).toEqual([{ source: "message", given: 7 }]); // One line for all messages.
  }));

it("goes over the most and through `off` when somebody paid", () =>
  inside("past", (store) => {
    give(store, [{ currency: "coins", amount: 90 }, { item: "potion", amount: 8 }]);
    const [coins, old] = rulesOf(store).currencies.map(({ id }) => id);
    expect(give(store, [{ currency: "coins", amount: 50 }, { currency: "old", amount: 2 }, { item: "potion", amount: 5 }, { item: "gone", amount: 1 }], "purchase:x", NOW, { past: true })).toEqual([
      ["currency", coins, 50], ["currency", old, 2], ["item", idOf(store, "potion"), 5], ["item", idOf(store, "gone"), 1],
    ]);
    // What stands over the most stays, and cannot grow.
    expect(give(store, [{ currency: "coins", amount: 1 }, { item: "potion", amount: 1 }])).toEqual([]);
    expect(balanceOf(store, 1, coins!)).toBe(140);
  }));

it("keeps a unique item that was earned, also when a subscription brought it first", () =>
  inside("unique", (store) => {
    const hat = idOf(store, "hat");
    expect(give(store, [{ item: "hat", amount: 1 }], "purchase:x", NOW, { past: true, ends: NOW + DAY })).toEqual([["item", hat, 1]]);
    expect(owned(store)).toEqual([{ item: hat, amount: 1, ends: NOW + DAY, earned: 0 }]);
    // So a gift code is not refused for it, and says that it did something.
    expect(cannotGive(store, ANN, [{ item: "hat", amount: 1 }], NOW)).toBeNull();
    expect(give(store, [{ item: "hat", amount: 1 }], "goal:ten")).toEqual([["item", hat, 0]]);
    expect(cannotGive(store, ANN, [{ item: "hat", amount: 1 }], NOW)).toEqual({ refused: "item_full" });
    expect(give(store, [{ item: "hat", amount: 1 }], "goal:ten")).toEqual([]);
    expect(store.change(NOW, () => takeAll(store, ANN, [["item", hat, 0]], "refund", NOW))).toEqual([]);
    expect(owned(store)).toEqual([{ item: hat, amount: 1, ends: null, earned: 1 }]);
    expect(log(store)).toEqual([[1, "purchase:x"]]);
  }));

it("treats an item that is over as gone, before the clean-up came by", () =>
  inside("over", (store) => {
    const hat = idOf(store, "hat");
    give(store, [{ item: "hat", amount: 1 }], "purchase:x", NOW, { past: true, ends: NOW + DAY });
    store.all("UPDATE player SET worn_json = '{\"head\":\"hat\"}'");
    expect(give(store, [{ item: "hat", amount: 1 }], "server", NOW + DAY)).toEqual([["item", hat, 1]]);
    expect(log(store)).toEqual([[1, "purchase:x"], [-1, "ended"], [1, "server"]]);
    expect(owned(store)).toEqual([{ item: hat, amount: 1, ends: null, earned: 1 }]);
    store.all("UPDATE owned SET ends = ?", NOW);
    while (clean(store, NOW + DAY));
    expect([owned(store), log(store).at(-1), store.all("SELECT worn_json FROM player")]).toEqual([[], [-1, "ended"], [{ worn_json: null }]]);
  }));

it("writes one line a day for the same reason", () =>
  inside("log", (store) => {
    for (const now of [NOW, NOW + 1, NOW + DAY]) give(store, [{ item: "potion", amount: 1 }], "goal:ten", now);
    give(store, [{ item: "potion", amount: 1 }], "server", NOW + DAY);
    store.change(NOW + DAY, () => giveItem(store, ANN, idOf(store, "potion"), -1, "server", NOW + DAY));
    expect(log(store)).toEqual([[2, "goal:ten"], [1, "goal:ten"], [1, "server"], [-1, "server"]]);
  }));

it("takes back what is there, never below 0, and says what was missing", () =>
  inside("take", (store) => {
    const gave = give(store, [{ currency: "coins", amount: 50 }, { item: "potion", amount: 5 }, { goal: "ten" }]);
    const [coins, potion, ten] = gave.map(([, id]) => id) as [number, number, number];
    store.change(NOW, () => {
      award(store, ANN, rulesOf(store).currencies[0]!, -40, "call:spend", NOW);
      giveItem(store, ANN, potion, -2, "use", NOW);
    });
    const missing = store.change(NOW, () => takeAll(store, ANN, gave, "refund", NOW)) as Gave;
    expect(missing).toEqual([["currency", coins, 30], ["item", potion, 2], ["goal", ten, 2]]); // 50 and 10 of the goal, less 40.
    expect([balanceOf(store, 1, coins), owned(store)]).toEqual([0, []]);
    expect(store.change(NOW, () => giveItem(store, ANN, potion, -3, "use", NOW))).toBe(0);
  }));

it("says beforehand why nothing would come, and only then", () =>
  inside("cannot", (store) => {
    const cannot = (...gives: Gift[]) => cannotGive(store, ANN, gives, NOW)?.refused ?? null;
    expect([cannot({ item: "none", amount: 1 }), cannot({ item: "gone", amount: 1 }), cannot({ currency: "old", amount: 1 }), cannot({ goal: "open" })]).toEqual(["unknown_item", "unknown_item", "unknown_currency", "unknown_goal"]);
    expect(cannot({ item: "potion", amount: 1 }, { goal: "ten" })).toBeNull();
    give(store, [{ item: "potion", amount: 10 }, { goal: "ten" }]);
    expect(cannot({ item: "potion", amount: 1 }, { goal: "ten" })).toBe("item_full");
    expect(cannot({ item: "potion", amount: 1 }, { currency: "coins", amount: 1 })).toBeNull();
    expect(cannot()).toBeNull();
    expect(namesIn([{ item: "a", amount: 1 }, { currency: "b", amount: 2 }, { goal: "c" }])).toEqual({ items: ["a"], currencies: ["b"], goals: ["c"] });
  }));

it("shows what a player wears only while the app shows it, and never of a hidden player", () =>
  inside("worn", (store) => {
    const worn = (hidden = 0, worn_json: string | null = '{"head":"hat"}') => wornOf(store, { worn_json, hidden, restricted: 0 });
    expect(worn()).toBeUndefined();
    store.change(NOW, () => savePart(store, "item_use", { from: "everyone", show: true }));
    expect([worn(), worn(1), worn(0, null)]).toEqual([{ head: "hat" }, undefined, undefined]);
  }));
