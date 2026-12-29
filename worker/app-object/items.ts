import { z } from "zod";
import type { Call } from "../call-words";
import type { Room } from "../guard";
import { type Looks, looksOf } from "../looks";
import { ITEMS } from "../numbers";
import { type Gift, type ItemInput, moment } from "../schemas";
import { type Who, award, balanceOf } from "./currency";
import { MOST } from "./day";
import { listed } from "./format";
import { canBeFaked, giveLevels, levelsOf, passed, progressOfPlayer } from "./goal";
import { type By, GAME_KEY, type Holder, REPEATED, callerNumber, guestNumber, isMade, mayGame, no, partCall } from "./made";
import { type Listed, type PartLife, type Parts, partOf } from "./parts";
import { oldestLine, payLevels } from "./progress";
import { markUsed } from "./purchases";
import { isRestricted, playedToday } from "./player";
import { type Refusal, playerCall } from "./score";
import { type Refused, type Rules, rulesOf } from "./setup";
import { DAY, type Store, iso, numberOf } from "./store";

/** What players own, and the one way in which a player gets something. */

/** `stack`: a player can own many of it. Without it the item is unique. `most`: of a stack. `holds`: a bundle, which nobody owns. */
export type Item = Listed & Partial<Omit<ItemInput, keyof Listed>>;

/** What really came of a gift, with our numbers. A unique item with 0 was there already, but would have gone with its subscription or a refund, and is now the player's for good. `used`: a unique item of a purchase that was used up or taken since, so no other purchase, merge or restore brings it back. */
export type Gave = [kind: "item" | "currency" | "goal", id: number, amount: number, used?: 1][];

const PIECE = 500; // Rows of one step of the clean-up.

/** Every slot that an item can be worn in. */
const slotsOf = ({ slots = [] }: Item) => slots;

/** A board looks up what each line wears, so a loaded setup gets its items by key and by number once. */
const indexes = new WeakMap<Rules, { keys: Map<string, Item>; ids: Map<number, Item> }>();
function indexOf(setup: Rules) {
  let index = indexes.get(setup);
  if (!index) indexes.set(setup, (index = { keys: new Map(setup.items.map((one) => [one.key, one])), ids: new Map(setup.items.map((one) => [one.id, one])) }));
  return index;
}

type Owned = { item: number; amount: number; ends: number | null; earned: number };
type Held = Owned & { stack: number; most: number };
const heldBy = (store: Store, player: number) =>
  store.all<Held>(
    `SELECT item, amount, ends, earned, ifnull(settings_json ->> '$.stack', 0) AS stack, ifnull(settings_json ->> '$.most', ${MOST}) AS most FROM owned LEFT JOIN extra ON extra.id = item WHERE player = ? ORDER BY item`,
    player,
  );

const lastLine = (store: Store, player: number) => store.all<{ number: number }>("SELECT ifnull(max(number), 0) AS number FROM owned_log WHERE player = ?", player)[0]!.number;
const log = (store: Store, player: number, item: number, amount: number, why: string, now: number) =>
  void store.all("INSERT INTO owned_log (player, number, item, amount, why, at) VALUES (?, ?, ?, ?, ?, ?)", player, lastLine(store, player) + 1, item, amount, why, now);

/** Takes an item off a player who does not own it any more. */
function takeItOff(store: Store, player: number, item: number) {
  const [row] = store.all<{ worn_json: string; key: string }>("SELECT worn_json, key FROM player JOIN extra ON extra.id = ? WHERE number = ? AND worn_json IS NOT NULL", item, player);
  if (!row) return;
  const worn = Object.entries(JSON.parse(row.worn_json) as Record<string, string>);
  const left = worn.filter(([, key]) => key !== row.key);
  if (left.length < worn.length) store.all("UPDATE player SET worn_json = ? WHERE number = ?", left.length ? JSON.stringify(Object.fromEntries(left)) : null, player);
}

const isOver = (store: Store, { ends }: Pick<Owned, "ends">, now: number) => ends !== null && ends <= now - store.offset;
/** One that ended goes, with its line. */
function endItem(store: Store, player: number, { item, amount }: Pick<Owned, "item" | "amount">, now: number) {
  store.all("DELETE FROM owned WHERE player = ? AND item = ?", player, item);
  log(store, player, item, -amount, "ended", now);
  takeItOff(store, player, item);
}

/** `past`: over the most and through `off`, because somebody paid. `ends`: when a unique item of a subscription goes, by our clock. */
type Paid = { past?: true; ends?: number };

/** Whether a gift changes nothing: a stack is full, or a unique item is the player's for good. One that only a purchase brought can still be earned. */
const isFull = (one: Item, row: Owned) => (one.stack ? row.amount >= (one.most ?? MOST) : row.earned === 1 && row.ends === null);

/**
 * The only way to change what a player owns, but for a merge and the end of a subscription. It says what really changed: it stops at 0 and at the most.
 * Without `past` a unique item is earned: it has no end any more, also when it was there already, and no refund takes it. Call it only inside `store.change`.
 */
export function giveItem(store: Store, { number: player }: Who, item: number, amount: number, why: string, now: number, { past, ends }: Paid = {}): number {
  const one = indexOf(rulesOf(store)).ids.get(item);
  if (!one || one.holds || (amount > 0 && one.off && !past)) return 0;
  let [row] = store.all<Owned>("SELECT item, amount, ends, earned FROM owned WHERE player = ? AND item = ?", player, item);
  if (row && isOver(store, row, now)) {
    endItem(store, player, row, now);
    row = undefined;
  }
  const old = row?.amount ?? 0;
  const most = !one.stack ? 1 : past ? MOST : (one.most ?? MOST);
  const added = Math.max(-old, Math.min(amount, Math.max(0, most - old))) || 0; // Never -0.
  const earned = Number(!one.stack && !past);
  if (!added) {
    if (amount > 0 && row && earned && !isFull(one, row)) store.all("UPDATE owned SET earned = 1, ends = NULL WHERE player = ? AND item = ?", player, item);
    return 0;
  }
  if (old + added === 0) store.all("DELETE FROM owned WHERE player = ? AND item = ?", player, item);
  else store.all("INSERT INTO owned (player, item, amount, ends, earned) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount", player, item, old + added, (!one.stack && past && ends) || null, earned);
  // The same reason on the same UTC day goes into the last line, when that is the one.
  const [last] = store.all<{ number: number; item: number; amount: number; why: string; at: number }>("SELECT number, item, amount, why, at FROM owned_log WHERE player = ? ORDER BY number DESC LIMIT 1", player);
  if (last?.item === item && last.why === why && Math.floor(last.at / DAY) === Math.floor(now / DAY) && Math.sign(last.amount) === Math.sign(added)) store.all("UPDATE owned_log SET amount = ?, at = ? WHERE player = ? AND number = ?", last.amount + added, now, player, last.number);
  else log(store, player, item, added, why, now);
  if (old + added === 0) takeItOff(store, player, item);
  return added;
}

/** The same list with what a bundle holds in its place. One that is off stays as it is, and nothing comes of it, but for somebody who paid. */
export const unpacked = <One extends Gift>({ items }: Rules, gives: One[], past?: boolean): (One | NonNullable<Item["holds"]>[number])[] =>
  gives.flatMap((give): (One | NonNullable<Item["holds"]>[number])[] => {
    const one = "item" in give ? items.find(({ key }) => key === give.item) : undefined;
    return one?.holds && (!one.off || past) ? one.holds.map((held) => ({ ...held, amount: held.amount * (give as { amount: number }).amount })) : [give];
  });

/** The goal that a gift can bring: one of a player that nobody could have made up. */
export const goalOf = ({ goals }: Rules, key: string) => goals.find((goal) => goal.key === key && !goal.off && goal.for === "player" && !canBeFaked(goal));

/**
 * Gives all of it, and says what really came. It refuses nothing and leaves out what cannot come: what is off, not there, or full. Whoever uses something up for a gift asks `cannotGive` first.
 * A goal comes with all its levels, and with what they give. Call it only inside `store.change`. `quiet`: as in `award`.
 */
export function giveAll(store: Store, who: Who, gives: Gift[], why: string, now: number, options: Paid & { quiet?: boolean } = {}): Gave {
  const setup = rulesOf(store);
  return unpacked(setup, gives, options.past).flatMap((give): Gave => {
    if ("currency" in give) {
      const one = setup.currencies.find(({ key, off }) => key === give.currency && (!off || options.past));
      const added = one ? award(store, who, one, give.amount, why, now, options).added : 0;
      return added ? [["currency", one!.id, added]] : [];
    }
    if ("item" in give) {
      const one = indexOf(setup).keys.get(give.item);
      if (!one) return [];
      const earns = !one.stack && !one.off && !options.past && cannotGive(store, who, [give], now) === null;
      const added = giveItem(store, who, one.id, give.amount, why, now, options);
      return added || earns ? [["item", one.id, added]] : [];
    }
    const goal = goalOf(setup, give.goal);
    if (!goal) return [];
    const { reached } = giveLevels(store, goal, who, levelsOf(goal), now);
    payLevels(store, who, reached, setup, now);
    return reached.length ? [["goal", goal.id, reached.length]] : [];
  });
}

/** Why nothing at all of it would come, or null when something does. Ask it before the first write. `times`: the same list so often, and then it asks about the last one. */
export function cannotGive(store: Store, { number }: Who, gives: Gift[], now: number, times = 1): Refusal | null {
  const setup = rulesOf(store);
  let first: Refusal | null = null;
  for (const give of unpacked(setup, gives)) {
    let no: Refusal | null;
    if ("currency" in give) {
      const one = setup.currencies.find(({ key, off }) => key === give.currency && !off);
      no = !one ? { refused: "unknown_currency" } : balanceOf(store, number, one.id) + (times - 1) * give.amount >= (one.most ?? MOST) ? { refused: "item_full" } : null;
    } else if ("item" in give) {
      const found = indexOf(setup).keys.get(give.item);
      const one = found?.off ? undefined : found;
      const [row] = one ? store.all<Owned>("SELECT item, amount, ends, earned FROM owned WHERE player = ? AND item = ?", number, one.id) : [];
      const old = row && !isOver(store, row, now) ? row : undefined;
      const full = one?.stack ? (old?.amount ?? 0) + (times - 1) * give.amount >= (one.most ?? MOST) : times > 1 || (!!one && !!old && isFull(one, old));
      no = !one ? { refused: "unknown_item" } : full ? { refused: "item_full" } : null;
    } else {
      const goal = goalOf(setup, give.goal);
      const old = goal && progressOfPlayer(store, number).get(goal.id);
      no = !goal ? { refused: "unknown_goal", goal: give.goal } as Refusal : old && !passed(goal, old.period, now) && old.level >= levelsOf(goal) ? { refused: "item_full" } : null;
    }
    if (!no) return null;
    first ??= no;
  }
  return first;
}

/** Takes back what came, as far as it is still there, and says what was missing. A goal stays with the player, so it is among the missing. */
export function takeAll(store: Store, who: Who, gave: Gave, why: string, now: number): Gave {
  const { currencies } = rulesOf(store);
  return gave.flatMap(([kind, id, amount]): Gave => {
    const currency = kind === "currency" && currencies.find((one) => one.id === id);
    const taken = kind === "item" ? -giveItem(store, who, id, -amount, why, now) : currency ? -award(store, who, currency, -amount, why, now).added : 0;
    return taken < amount ? [[kind, id, amount - taken]] : [];
  });
}

/** Whether a bundle holds something that is off, so that somebody would pay for what can't come. */
const lacksPart = ({ items, currencies }: Rules, { holds = [] }: Item) => holds.some((held) => ("item" in held ? items.find(({ key }) => key === held.item) : "currency" in held ? currencies.find(({ key }) => key === held.currency) : undefined)?.off !== false);

/** The key that a gift names. */
export const keyIn = (give: Gift) => ("currency" in give ? give.currency : "item" in give ? give.item : give.goal);
/** The keys that a list of gifts names, for a save that looks whether they are there. */
export const namesIn = (gives: Gift[]) => ({
  currencies: gives.flatMap((give) => ("currency" in give ? [give.currency] : [])),
  items: gives.flatMap((give) => ("item" in give ? [give.item] : [])),
  goals: gives.flatMap((give) => ("goal" in give ? [give.goal] : [])),
});

/** What came, in the words of the setup. */
export const gaveInKeys = (setup: Rules, gave: Gave): (Gift & { amount?: number })[] =>
  gave.flatMap(([kind, id, amount]): Gift[] => {
    const key = setup[kind === "item" ? "items" : kind === "currency" ? "currencies" : "goals"].find((one) => one.id === id)?.key;
    return key === undefined ? [] : kind === "item" ? [{ item: key, amount }] : kind === "currency" ? [{ currency: key, amount }] : [{ goal: key }];
  });

const giving = (one: Listed) => (one as Listed & { gives?: Gift[] }).gives ?? [];
/** The currencies that somebody can get for money: from a product, also inside a bundle and also while the product is off, or from a bundle that is sold for one of these. */
function boughtOnes(setup: Rules) {
  const bought = new Set(namesIn(unpacked(setup, setup.products.flatMap(giving), true)).currencies);
  for (let size = -1; size !== bought.size; ) {
    size = bought.size;
    for (const { off, price, holds = [] } of setup.items) if (!off && price && bought.has(price.currency)) for (const key of namesIn(holds).currencies) bought.add(key);
  }
  return bought;
}
/** Whether somebody can get this currency for money, so that nothing with a prize may ask for it as a fee. */
export const canBeBought = (setup: Rules, currency: string): boolean => boughtOnes(setup).has(currency);

export type Worn = Record<string, string>;
/** What still fits: an item that was turned off or lost its slot stays in the row, and nobody sees it. */
function fitting(setup: Rules, worn_json: string | null): Worn {
  const { keys } = indexOf(setup);
  return Object.fromEntries(
    Object.entries(JSON.parse(worn_json ?? "{}") as Worn).filter(([slot, key]) => {
      const one = keys.get(key);
      return one && !one.off && slotsOf(one).includes(slot);
    }),
  );
}
/** What a player wears, for others to see, while the app shows that. A hidden or restricted player shows nothing. */
export function wornOf(store: Store, { worn_json, hidden, restricted }: { worn_json: string | null; hidden: number; restricted: number }): Worn | undefined {
  if (worn_json === null || hidden || restricted || !partOf(store, "item_use")?.show) return undefined;
  const worn = fitting(rulesOf(store), worn_json);
  return Object.keys(worn).length ? worn : undefined;
}

/* ---- The calls. Each function is one call, of the developer's server or of a game. ---- */

/** Who calls: the developer's server for a player, or whoever holds the secret of one. */
export type Caller = { id: string } | { holder: Holder };
const holderId = (holder: Holder) => (typeof holder === "string" ? holder : holder.id);
const nobody = (who: Caller): Refusal => ({ refused: "id" in who ? "no_player" : "bad_player_secret" });

/**
 * A call that changes what one player has, counted once by its key. `decide` looks and writes nothing: it says why not, or what to do.
 * So what a game may not do costs no row. `call`: the word for the log, which has a line only for the server.
 */
export function ownerCall<Said extends { duplicate: false }>(store: Store, call: Call, who: Caller, from: Parts["item_use"]["from"], key: string, budget: Room, now: number, decide: (player: Who) => Refusal | (() => Said)): Refusal | { duplicate: true } | Said {
  if ("id" in who)
    return playerCall<Said | Refusal>(
      store,
      call,
      who.id,
      key,
      budget,
      now,
      (number) => {
        const said = decide({ number, id: who.id });
        return typeof said === "function" ? said() : said;
      },
      "items",
    ) as Refusal | { duplicate: true } | Said;
  const number = guestNumber(store, who.holder);
  if (number === undefined) return no(store, nobody(who));
  if (store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", number, GAME_KEY + key).length) return { duplicate: true };
  const id = holderId(who.holder);
  if (isRestricted(store, id)) return no(store, { refused: "player_restricted" });
  const may = mayGame(store, from, who.holder);
  if (may) return may;
  const said = decide({ number, id });
  if (typeof said !== "function") return no(store, said);
  return partCall(store, budget, "items", byOf(store, number), now, () => {
    store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?)", number, GAME_KEY + key, now);
    return said();
  });
}
const byOf = (store: Store, number: number): By => (isMade(store, number) ? "guest" : "player");
const usersOf = (store: Store) => partOf(store, "item_use")?.from ?? "server";

/** What a player owns of one item now. What ended counts as none. */
function ownedNow(store: Store, player: number, item: number, now: number) {
  const [row] = store.all<Owned>("SELECT item, amount, ends, earned FROM owned WHERE player = ? AND item = ?", player, item);
  return row && !isOver(store, row, now) ? row : undefined;
}
const amountNow = (store: Store, who: Caller, key: string, now: number) => {
  const [number, one] = [callerNumber(store, who), indexOf(rulesOf(store)).keys.get(key)];
  return number === undefined || !one ? 0 : (ownedNow(store, number, one.id, now)?.amount ?? 0);
};

export type ItemSaid = Refusal | { duplicate: true; item: string; amount: number } | { duplicate: false; item: string; amount: number };
export type ItemChanged = Refusal | { duplicate: true; item: string; amount: number } | { duplicate: false; item: string; amount: number; changed: number; gave?: Gift[] };
/** The developer's server gives or takes. Of a bundle nobody owns any, so its answer says what came of it. What is off can still be taken. */
export function changeItem(store: Store, id: string, { item: key, amount, to_zero, reason }: { item: string; amount: number; to_zero: boolean; reason: string }, sent: string, budget: Room, now: number): ItemChanged {
  const said = ownerCall(store, amount < 0 ? "take_item" : "give_item", { id }, "server", sent, budget, now, (who): Refusal | (() => Exclude<ItemChanged, Refusal | { duplicate: true }>) => {
    const setup = rulesOf(store);
    const one = indexOf(setup).keys.get(key);
    if (!one || (one.off && amount >= 0)) return { refused: "unknown_item" };
    const why = `call:${reason}`;
    if (one.holds) {
      if (amount < 0) return { refused: "not_enough_items" };
      return () => {
        const gave = giveAll(store, who, [{ item: key, amount }], why, now);
        return { duplicate: false, item: key, amount: 0, changed: gave.length ? amount : 0, gave: gaveInKeys(setup, gave) };
      };
    }
    const old = ownedNow(store, who.number, one.id, now)?.amount ?? 0;
    if (amount < 0 && !to_zero && old + amount < 0) return { refused: "not_enough_items" };
    return () => {
      const changed = giveItem(store, who, one.id, amount, why, now);
      if (changed < 0 && !one.stack) markUsed(store, who.number, one.id, now);
      return { duplicate: false, item: key, amount: old + changed, changed };
    };
  });
  return "duplicate" in said && said.duplicate ? { ...said, item: key, amount: amountNow(store, { id }, key, now) } : (said as ItemChanged);
}

type Price = { currency: string; amount: number };
export type Bought = Refusal | { duplicate: true; balance: number } | { duplicate: false; gave: Gift[]; balance: number };
/** A player buys with a currency of the app. They never pay a price that they did not see. */
export function buyItem(store: Store, who: Caller, { item: key, amount, price }: { item: string; amount: number; price: Price }, sent: string, budget: Room, now: number): Bought {
  const said = ownerCall(store, "buy_item", who, usersOf(store), sent, budget, now, (player): Refusal | (() => Exclude<Bought, Refusal | { duplicate: true }>) => {
    const setup = rulesOf(store);
    const one = indexOf(setup).keys.get(key);
    if (!one || one.off) return { refused: "unknown_item" };
    const currency = setup.currencies.find((other) => other.key === one.price?.currency && !other.off);
    if (!one.price || !currency || lacksPart(setup, one) || (one.starts && Date.parse(one.starts) > now) || (one.ends && Date.parse(one.ends) <= now)) return { refused: "not_for_sale" };
    if (one.price.currency !== price.currency || one.price.amount !== price.amount) return { refused: "price_changed", price: { ...one.price } };
    const gift = [{ item: key, amount }];
    if (one.holds) {
      // A part of a bundle can be there already. But nobody pays for one more that adds nothing.
      const full = cannotGive(store, player, one.holds, now, amount);
      if (full) return full;
    } else {
      // All of it or none, because all of it is paid.
      const most = one.stack ? (one.most ?? MOST) : 1;
      if ((ownedNow(store, player.number, one.id, now)?.amount ?? 0) + amount > most) return { refused: "item_full" };
    }
    const cost = one.price.amount * amount;
    if (balanceOf(store, player.number, currency.id) < cost) return { refused: "not_enough" };
    return () => {
      playedToday(store, player.number);
      award(store, player, currency, -cost, `buy:${key}`, now);
      const gave = gaveInKeys(setup, giveAll(store, player, gift, `buy:${key}`, now));
      return { duplicate: false, gave, balance: balanceOf(store, player.number, currency.id) }; // After both: a bundle can hold the same currency.
    };
  });
  if (!("duplicate" in said && said.duplicate)) return said as Bought;
  const [number, currency] = [callerNumber(store, who), rulesOf(store).currencies.find((one) => one.key === price.currency)];
  return { ...said, balance: number === undefined || !currency ? 0 : balanceOf(store, number, currency.id) };
}

/** A player uses some up. One that is off can still be used. */
export function consumeItem(store: Store, who: Caller, { item: key, amount }: { item: string; amount: number }, sent: string, budget: Room, now: number): ItemSaid {
  const said = ownerCall(store, "use_item", who, usersOf(store), sent, budget, now, (player): Refusal | (() => Exclude<ItemSaid, Refusal | { duplicate: true }>) => {
    const one = indexOf(rulesOf(store)).keys.get(key);
    if (!one) return { refused: "unknown_item" };
    const old = ownedNow(store, player.number, one.id, now)?.amount ?? 0;
    if (old < amount) return { refused: "not_enough_items" };
    return () => {
      playedToday(store, player.number);
      const left = old + giveItem(store, player, one.id, -amount, "use", now);
      if (!one.stack) markUsed(store, player.number, one.id, now);
      return { duplicate: false, item: key, amount: left };
    };
  });
  return "duplicate" in said && said.duplicate ? { ...said, item: key, amount: amountNow(store, who, key, now) } : (said as ItemSaid);
}

/**
 * Changes what a player wears to what `next` makes of it. `named`: what gets put on, as slot and item. Without any, something only comes off.
 * `done`: it is so already, and nothing is written.
 */
function dress(store: Store, who: Caller, named: [slot: string, item: string][], next: (old: Worn) => Worn, done: (old: Worn) => boolean, budget: Room, now: number): (Refusal & { slot?: string }) | { worn: Worn } {
  const number = callerNumber(store, who);
  if (number === undefined) return no(store, nobody(who));
  const setup = rulesOf(store);
  const [{ worn_json }] = store.all<{ worn_json: string | null }>("SELECT worn_json FROM player WHERE number = ?", number) as [{ worn_json: string | null }];
  const old = JSON.parse(worn_json ?? "{}") as Worn;
  const as = () => ({ worn: fitting(setup, worn_json) });
  const put = () => {
    const worn = next(old);
    const json = Object.keys(worn).length ? JSON.stringify(worn) : null;
    store.all("UPDATE player SET worn_json = ? WHERE number = ?", json, number);
    return { worn: fitting(setup, json) };
  };
  if (!named.length) return done(old) ? as() : store.change(now, put);
  if (isRestricted(store, "id" in who ? who.id : holderId(who.holder))) return no(store, { refused: "player_restricted" });
  const may = "id" in who ? null : mayGame(store, usersOf(store), who.holder);
  if (may) return may;
  const { keys } = indexOf(setup);
  const wrong = named.find(([slot, key]) => {
    const one = keys.get(key);
    return !one || one.off || !slotsOf(one).includes(slot) || !ownedNow(store, number, one.id, now);
  });
  if (wrong) return no(store, { refused: "not_worn_there", slot: wrong[0] });
  if (done(old)) return as();
  const run = () => {
    playedToday(store, number);
    return put();
  };
  return partCall(store, budget, "items", "id" in who ? "server" : byOf(store, number), now, run, REPEATED);
}

/** A player puts one item in a slot, or takes off what is there with null. The same again writes nothing. To take it off always works, whatever the app has used and whoever may wear something. */
export function wearItem(store: Store, who: Caller, slot: string, key: string | null, budget: Room, now: number): Refusal | { worn: Worn } {
  if (key === null) return dress(store, who, [], ({ [slot]: _, ...left }) => left, (old) => !Object.hasOwn(old, slot), budget, now);
  // A slot that no item has any more goes, or the row would grow with every new name.
  const next = (old: Worn) => {
    const slots = new Set(rulesOf(store).items.flatMap(slotsOf));
    return { ...Object.fromEntries(Object.entries(old).filter(([at]) => slots.has(at))), [slot]: key };
  };
  const said = dress(store, who, [[slot, key]], next, (old) => Object.hasOwn(old, slot) && old[slot] === key, budget, now);
  // The call for one slot names it in its address.
  if ("slot" in said) delete said.slot;
  return said;
}

/** The whole outfit at once, all of it or nothing: what is not named comes off. `{}` takes everything off, as `null` does for one slot. */
export function wearOutfit(store: Store, who: Caller, worn: Worn, budget: Room, now: number): (Refusal & { slot?: string }) | { worn: Worn } {
  const named = Object.entries(worn);
  return dress(store, who, named, () => worn, (old) => Object.keys(old).length === named.length && named.every(([slot, key]) => Object.hasOwn(old, slot) && old[slot] === key), budget, now);
}

/** What a player owns now, in the order in which the items were made. With title and icon, because the public list leaves out a secret one. */
export function itemsOf(store: Store, who: Caller, now: number) {
  const number = callerNumber(store, who);
  if (number === undefined) return no(store, nobody(who));
  const { ids } = indexOf(rulesOf(store));
  const [{ worn_json }] = store.all<{ worn_json: string | null }>("SELECT worn_json FROM player WHERE number = ?", number) as [{ worn_json: string | null }];
  const worn = Object.values(fitting(rulesOf(store), worn_json));
  return {
    items: heldBy(store, number).flatMap((row) => {
      const one = ids.get(row.item);
      return !one || isOver(store, row, now) ? [] : [{ item: one.key, title: one.title, icon: looksOf(store.origin, "item", looksIn(one)).icon, amount: row.amount, worn: worn.includes(one.key), ends_at: iso(row.ends) }];
    }),
  };
}
const looksIn = ({ description = null, icon = null, banner = null }: Item): Looks => ({ description, icon, banner });

/** What came and went for one player, newest first. `next` is the `from` of the page after it. */
export function itemLog(store: Store, id: string, { limit, from }: { limit: number; from?: number }) {
  const number = numberOf(store, id);
  if (number === undefined) return no(store, { refused: "no_player" });
  const rows = store.all<{ number: number; key: string; amount: number; why: string; at: number }>(
    "SELECT number, key, amount, why, at FROM owned_log JOIN extra ON extra.id = item WHERE player = ? AND number <= ? ORDER BY number DESC LIMIT ?",
    number,
    from ?? Number.MAX_SAFE_INTEGER,
    limit + 1,
  );
  return { log: rows.slice(0, limit).map(({ key, amount, why, at }) => ({ item: key, amount, why, at: new Date(at).toISOString() })), next: rows[limit]?.number ?? null };
}

/** Every item with its settings. `open`: for anybody, so without those that are off or secret, and without a bundle that nobody can buy because a part of it is off. */
export function itemList(store: Store, open: boolean) {
  const setup = rulesOf(store);
  return {
    items: setup.items
      .filter((one) => !open || (!one.off && !one.secret && !lacksPart(setup, one)))
      .map((one) => ({
        key: one.key,
        title: one.title,
        ...looksOf(store.origin, "item", looksIn(one)),
        kind: one.kind ?? null,
        ...(one.holds ? { holds: one.holds } : { stack: !!one.stack, most: one.stack ? (one.most ?? MOST) : 1, slots: slotsOf(one) }),
        price: one.price ?? null,
        starts: one.starts ?? null,
        ends: one.ends ?? null,
        ...(!open && { secret: !!one.secret, off: one.off }),
      })),
  };
}

const MOST_COUNTED = 10_000;
/** How many different things players own, all players together. It stops at this number, so that nobody pays for a count of millions of rows. */
export const countOwned = (store: Store) => store.all<{ n: number }>(`SELECT count(*) AS n FROM (SELECT 1 FROM owned LIMIT ${MOST_COUNTED})`)[0]!.n;

/**
 * How many players own each item. No index has the item, so it reads one row for each thing that somebody owns, all items in one read:
 * a million of them are a million rows. So only the page of the items asks for it, once when it opens.
 */
export const ownersOf = (store: Store) =>
  Object.fromEntries(store.all<{ key: string; n: number }>("SELECT key, n FROM (SELECT item, count(*) AS n FROM owned GROUP BY item) JOIN extra ON extra.id = item").map(({ key, n }) => [key, n]));

/* ---- The setup ---- */

/** Why this setup can't be, as far as items go. */
function wrongItems(sent: { items?: unknown; products?: unknown }, after: Rules): Refused | null {
  const [items, currencies] = [new Map(after.items.map((one) => [one.key, one])), new Map(after.currencies.map((one) => [one.key, one]))];
  if (new Set(after.items.flatMap(slotsOf)).size > ITEMS.slots) return { refused: "bad_request", issues: [{ field: "items.slots", message: `An app can have ${ITEMS.slots} slots at most.` }] };
  for (const { key, off, holds = [], price } of after.items) {
    const names = namesIn(holds);
    if ([...names.currencies, ...(price ? [price.currency] : [])].some((name) => !currencies.has(name))) return { refused: "unknown_currency", item: key };
    if (names.items.some((name) => !items.has(name))) return { refused: "unknown_item", item: key };
    if (names.items.some((name) => items.get(name)!.holds)) return { refused: "bad_request", item: key, issues: [{ field: "items.holds", message: "A bundle can't hold another bundle." }] };
    if (!off && price && currencies.get(price.currency)!.off) return { refused: "setup_in_use", currency: price.currency, item: key, fields: ["off"] };
  }
  // Somebody can pay for a product at the store at any time.
  for (const product of after.products) {
    if (product.off) continue;
    const names = namesIn(giving(product));
    const item = names.items.find((name) => items.get(name)?.off);
    if (item !== undefined) return { refused: "setup_in_use", item, product: product.key, fields: ["off"] } as Refused;
    const currency = names.currencies.find((name) => currencies.get(name)?.off);
    if (currency !== undefined) return { refused: "setup_in_use", currency, product: product.key, fields: ["off"] } as Refused;
  }
  if (!sent.items && !sent.products) return null;
  const bought = boughtOnes(after);
  for (const cup of after.tournaments as (Listed & { fee?: { currency: string } | null })[])
    if (!cup.off && cup.fee && bought.has(cup.fee.currency)) return { refused: "setup_in_use", currency: cup.fee.currency, tournament: cup.key, fields: ["fee"] };
  return null;
}

const n = (value: number) => value.toLocaleString("en-US");
/** Gifts in words. */
export const giftsInWords = (gives: Gift[]) => listed(gives.map((give) => ("goal" in give ? `\`${give.goal}\`` : `${n(give.amount)} \`${keyIn(give)}\``)));
function itemInWords(one: Item) {
  const { holds, stack, most, price, starts, ends, secret, off } = one;
  const slots = slotsOf(one).map((slot) => `\`${slot}\``);
  const sale = [starts ? `from ${starts}` : "", ends ? `until ${ends}` : ""].filter(Boolean).join(" ");
  return [
    holds ? `A bundle. Whoever gets it gets ${giftsInWords(holds)}.` : stack ? `A player can own up to ${n(most ?? MOST)}.` : "A player can own one.",
    slots.length > 1 ? `It can be worn in the slots ${listed(slots)}, in one or in several at once.` : slots.length ? `It can be worn in the slot ${slots[0]}.` : "",
    price ? `It costs ${n(price.amount)} \`${price.currency}\`${sale && `, and is sold ${sale}`}.` : "It isn't sold.",
    secret ? "The public list doesn't show it." : "",
    off ? "It's off: nobody can get it or wear it. Players keep what they have." : "",
  ].filter(Boolean).join(" ");
}
const ITEM_USERS = { server: "Only your server can buy, use and put on items for players.", signed_in: "Players who signed in can buy, use and wear items in the game.", everyone: "All players can buy, use and wear items in the game, also guests." };

/* ---- The lines of a copy ---- */

const text = z.string().min(1).max(200);
const ownedLine = z.strictObject({ owned_by: text, owned: z.array(z.strictObject({ item: text, amount: z.int().min(1), ends_at: moment.optional(), earned: z.literal(true).optional() })), worn: z.record(z.string(), z.string()).optional() });
const ownedLog = z.strictObject({ owned_log_of: text, lines: z.array(z.strictObject({ number: z.int(), item: text, amount: z.int(), why: text, at: moment })) });
const LOG_LINES = 500; // Of one line of a copy.

export const itemsLife: PartLife = {
  check: (_, sent, after) => wrongItems(sent, after),
  settings: {
    item_use: {
      words: (value) => (value ? `${ITEM_USERS[value.from]} ${value.show ? "Others can see what a player wears." : "Others don't see what a player wears."}` : `${ITEM_USERS.server} Others don't see what a player wears.`),
    },
  },
  words: { items: itemInWords },
  remove(store, player) {
    store.all("DELETE FROM owned WHERE player = ?", player);
    store.all("DELETE FROM owned_log WHERE player = ?", player);
  },
  // Two amounts of one stack are two totals, as two balances are.
  clash(store, guest, stays, { add, keep }) {
    if (stays === null || add || keep) return null;
    const own = new Set(heldBy(store, stays).map(({ item }) => item));
    return own.size && heldBy(store, guest).some(({ item, stack }) => stack && own.has(item)) ? { refused: "both_have_totals" } : null;
  },
  merge(store, guest, stays, now, { keep, bought }) {
    store.all("UPDATE owned_log SET player = ?1, number = number + ?3 WHERE player = ?2", stays, guest, lastLine(store, stays));
    const own = new Map(heldBy(store, stays).map((one) => [one.item, one]));
    for (const theirs of heldBy(store, guest)) {
      const mine = own.get(theirs.item);
      if (!mine) {
        store.all("UPDATE owned SET player = ? WHERE player = ? AND item = ?", stays, guest, theirs.item);
        continue;
      }
      if (!theirs.stack) {
        // One without an end stays without. Whether it was earned is asked of the side that stands, or of both.
        const ends = mine.ends === null || theirs.ends === null ? null : Math.max(mine.ends, theirs.ends);
        const earned = keep === "player" ? mine.earned : keep === "guest" ? theirs.earned : Math.max(mine.earned, theirs.earned);
        store.all("UPDATE owned SET ends = ?1, earned = ?2 WHERE player = ?3 AND item = ?4 AND (ends IS NOT ?1 OR earned <> ?2)", ends, earned, stays, theirs.item);
        continue;
      }
      // What the side that gives way bought and still has comes along in any case, also over the most.
      const paid = bought.reduce((sum, [kind, id, amount]) => (kind === "item" && id === theirs.item ? sum + amount : sum), 0);
      const both = mine.amount + theirs.amount;
      const free = both - paid;
      const amount = Math.min(MOST, paid + (keep ? (keep === "guest" ? theirs.amount : mine.amount) : Math.min(Math.max(mine.amount, theirs.amount - paid, theirs.most), free)));
      if (amount !== mine.amount) store.all("UPDATE owned SET amount = ? WHERE player = ? AND item = ?", amount, stays, theirs.item);
      if (amount !== both) log(store, stays, theirs.item, amount - both, "merge", now);
    }
    // What the player who stays wears stands.
    store.all("UPDATE player SET worn_json = g.worn FROM (SELECT worn_json AS worn FROM player WHERE number = ?) AS g WHERE number = ? AND worn_json IS NULL AND g.worn IS NOT NULL", guest, stays);
  },
  // Items of a subscription that is over, by our clock.
  clean(store, now) {
    const over = store.all<{ player: number; item: number; amount: number }>(`SELECT player, item, amount FROM owned WHERE ends <= ? LIMIT ${PIECE}`, now - store.offset);
    for (const { player, ...one } of over) endItem(store, player, one, now);
    return over.length === PIECE;
  },
  copy(store, player) {
    if (!rulesOf(store).items.length) return {};
    const { ids } = indexOf(rulesOf(store));
    const items = heldBy(store, player).map(({ item, amount, ends }) => ({ item: ids.get(item)?.key, amount, ends_at: iso(ends) }));
    const items_log = store
      .all<{ item: number; amount: number; why: string; at: number }>("SELECT item, amount, why, at FROM owned_log WHERE player = ? ORDER BY number", player)
      .map(({ item, amount, why, at }) => ({ item: ids.get(item)?.key, amount, why, at: new Date(at).toISOString() }));
    const [{ worn_json }] = store.all<{ worn_json: string | null }>("SELECT worn_json FROM player WHERE number = ?", player) as [{ worn_json: string | null }];
    return { ...(items.length && { items }), ...(items_log.length && { items_log }), ...(worn_json !== null && { worn: JSON.parse(worn_json) }) };
  },
  playerLines(store, player) {
    if (!rulesOf(store).items.length) return [];
    const [row] = store.all<{ id: string; worn_json: string | null }>("SELECT external_id AS id, worn_json FROM player WHERE number = ?", player);
    const { ids } = indexOf(rulesOf(store));
    const owned = heldBy(store, player).map(({ item, amount, ends, earned }) => ({ item: ids.get(item)?.key, amount, ...(ends !== null && { ends_at: iso(ends) }), ...(earned && { earned: true }) }));
    const log = store
      .all<{ number: number; item: number; amount: number; why: string; at: number }>("SELECT number, item, amount, why, at FROM owned_log WHERE player = ? AND at >= ? ORDER BY number", player, oldestLine(store, store.now()))
      .map(({ item, at, ...line }) => ({ ...line, item: ids.get(item)?.key, at: new Date(at).toISOString() }));
    const lines: object[] = owned.length || row?.worn_json ? [{ owned_by: row!.id, owned, ...(row!.worn_json && { worn: JSON.parse(row!.worn_json) }) }] : [];
    for (let at = 0; at < log.length; at += LOG_LINES) lines.push({ owned_log_of: row!.id, lines: log.slice(at, at + LOG_LINES) });
    return lines;
  },
  shapes: [ownedLine, ownedLog],
  restore(store, line, now) {
    const idOf = (key: string) => {
      const id = indexOf(rulesOf(store)).keys.get(key)?.id;
      if (id === undefined) throw new Error("The copy has an item that it does not list.");
      return id;
    };
    if ("owned_by" in (line as object)) {
      const { owned_by, owned, worn } = line as z.output<typeof ownedLine>;
      const player = numberOf(store, owned_by); // Nobody, when the player is on the deleted list.
      if (player === undefined) return true;
      for (const { item, amount, ends_at, earned } of owned) store.all("INSERT INTO owned (player, item, amount, ends, earned) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, idOf(item), amount, ends_at ?? null, Number(!!earned));
      if (worn) store.all("UPDATE player SET worn_json = ? WHERE number = ? AND worn_json IS NULL", JSON.stringify(worn), player);
      return true;
    }
    if (!("owned_log_of" in (line as object))) return false;
    const { owned_log_of, lines } = line as z.output<typeof ownedLog>;
    const player = numberOf(store, owned_log_of);
    // An old copy holds lines that are past their end date.
    if (player !== undefined) for (const { number, item, amount, why, at } of lines) if (at >= oldestLine(store, now)) store.all("INSERT INTO owned_log (player, number, item, amount, why, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, number, idOf(item), amount, why, at);
    return true;
  },
};
