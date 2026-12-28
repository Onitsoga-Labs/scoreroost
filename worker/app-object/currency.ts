import type { z } from "zod";
import type { CurrencyInput, points } from "../schemas";
import { MOST } from "./day";
import { hasTemplate, tell } from "./inbox";
import { levelOf } from "./level";
import { queue } from "./outbox";
import { type Refusal, playerCall } from "./score";
import { rulesOf } from "./setup";
import { DAY, type Store, dateOf } from "./store";
import type { Room } from "../guard";

/** Points, coins and XP. Every change of a balance is in a line of the ledger, so a balance can be explained. */

export type Currency = CurrencyInput & { id: number };
/** Who: our number, and the developer's id, which a message to their server names. */
export type Who = { number: number; id: string };

export type PointsInput = z.output<typeof points>;

/** What a player has, and the most that they ever had. A row without `top` never had more than now. */
export const heldOf = (store: Store, player: number, rule: number) =>
  store.all<{ amount: number; top: number }>("SELECT amount, ifnull(top, amount) AS top FROM balance WHERE player = ? AND rule = ?", player, rule)[0] ?? { amount: 0, top: 0 };
export const balanceOf = (store: Store, player: number, rule: number) => heldOf(store, player, rule).amount;

/**
 * The only way to change a balance. It never goes below 0, and gains stop at the currency's `most`, or at 1e15: `added` is what did change.
 * A balance that is above `most` already stays, and gains nothing. With `quiet` a new level sends no message. With `past` it comes over `most`, because somebody paid. Whether the currency is on is asked by the caller. Call it only inside `store.change`.
 */
export function award(store: Store, player: Who, currency: Currency, amount: number, why: string, now: number, { quiet, past }: { quiet?: boolean; past?: boolean } = {}) {
  const { amount: old, top } = heldOf(store, player.number, currency.id);
  const added = Math.max(-old, Math.min(amount, Math.max(0, ((past ? null : currency.most) ?? MOST) - old))) || 0; // Never -0.
  const balance = old + added;
  const { level } = levelOf(currency.levels, balance);
  if (!added) return { added, balance, level };
  store.all(
    "INSERT INTO balance (player, rule, amount) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount, top = max(ifnull(top, amount), excluded.amount)",
    player.number,
    currency.id,
    balance,
  );
  if (!folded(store, player.number, currency.id, added, why, now))
    store.all(
      "INSERT INTO ledger (player, rule, number, amount, why, at) SELECT ?1, ?2, ifnull(max(number), 0) + 1, ?3, ?4, ?5 FROM ledger WHERE player = ?1 AND rule = ?2",
      player.number,
      currency.id,
      added,
      why,
      now,
    );
  addFlow(store, { day: dateOf(now), rule: currency.id, source: sourceOf(why), given: Math.max(0, added), taken: Math.max(0, -added) });
  // Against the most they ever had: who falls a level and climbs back hears nothing new.
  if (!quiet && level !== null && level > levelOf(currency.levels, top).level!) levelUp(store, player, currency, level, now);
  return { added, balance, level };
}

/** The news of a level, for the developer's server and for the player. */
export function levelUp(store: Store, player: Who, { key, title }: Currency, level: number, now: number) {
  queue(store, "level.up", { currency: key, title, player: player.id, level }, now);
  if (hasTemplate(store, "level.up", key)) tell(store, { player: player.number, kind: "level.up", of: key, key: `level ${key}`, data: { currency: key, level }, ends: Infinity, loud: true }, now);
}

/**
 * What an action earns goes into its line of the same UTC day, among the player's last 20, or a game where every action pays fills its object in months.
 * A gift and a penalty never share a line, because a day cap counts them apart. The line has the time of the last one, which `wait_seconds` goes by.
 * All other reasons keep a line for each change. True when there was such a line. A sum above MOST would not be exact, so it starts a new one.
 */
const folded = (store: Store, player: number, rule: number, added: number, why: string, now: number) =>
  why.startsWith("on:") &&
  store.all(
    `UPDATE ledger SET amount = amount + ?3, at = max(at, ?5) WHERE player = ?1 AND rule = ?2 AND number = (
       SELECT max(number) FROM (SELECT number, amount, why, at FROM ledger WHERE player = ?1 AND rule = ?2 ORDER BY number DESC LIMIT 20)
       WHERE why = ?4 AND at >= ?6 AND at < ?6 + ${DAY} AND sign(amount) = sign(?3) AND abs(amount + ?3) <= ${MOST}) RETURNING 1`,
    player,
    rule,
    added,
    why,
    now,
    Math.floor(now / DAY) * DAY,
  ).length > 0;

/* ---- What was given and taken, without a player: one row for each day, currency and source. ---- */

/**
 * Where points came from, for the sums. The reason of a call is the developer's own text, which could be an order number or say something
 * about a person, so every call counts as one. So does every message and all news, or each would be a row. Every other reason names a key of our own setup, which keeps the number of rows small. A tournament also names the time that it ran, which is left out here.
 */
const sourceOf = (why: string) => /^(call|app|message|news|tournament:[^:]+):/.exec(why)?.[1] ?? why;

type Flow = { day: string; rule: number; source: string; given: number; taken: number };
function addFlow(store: Store, { day, rule, source, given, taken }: Flow) {
  store.all(
    "INSERT INTO flow (day, rule, source, given, taken) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO UPDATE SET given = min(given + ?4, ?6), taken = min(taken + ?5, ?6)",
    day,
    rule,
    source,
    given,
    taken,
    MOST,
  );
}

const FLOW_DAYS = 30;
/** The sums of the last 30 days, today among them, by UTC. The biggest gift of each currency first. */
export const flowOf = (store: Store, now: number) =>
  store.all<{ currency: string; source: string; given: number; taken: number }>(
    `SELECT key AS currency, source, sum(given) AS given, sum(taken) AS taken FROM flow JOIN rule ON rule.id = flow.rule
     WHERE day > ? GROUP BY flow.rule, source ORDER BY flow.rule, given DESC, taken DESC, source`,
    dateOf(now - FLOW_DAYS * DAY),
  );

/** A day of sums in a copy, after the spot where the piece before stopped, oldest first. Nothing past its end date. */
export function flowLines(store: Store, [day, rule, source]: FlowSpot, since: number, most: number) {
  const rows = store.all<Flow & { currency: string }>(
    `SELECT day, rule, key AS currency, source, given, taken FROM flow JOIN rule ON rule.id = flow.rule
     WHERE (day, rule, source) > (?, ?, ?) AND day >= ? ORDER BY day, rule, source LIMIT ?`,
    day,
    rule,
    source,
    dateOf(since),
    most,
  );
  const last = rows.at(-1);
  return {
    lines: rows.map(({ rule: _, ...flow }) => ({ flow })),
    next: rows.length === most ? ([last!.day, last!.rule, last!.source] as FlowSpot) : null,
  };
}
export type FlowSpot = [day: string, rule: number, source: string];

/** A day of a copy. Of two sums of one day the higher one wins, so the same piece twice changes nothing. */
export const restoreFlow = (store: Store, { day, rule, source, given, taken }: Flow) =>
  void store.all("INSERT INTO flow (day, rule, source, given, taken) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO UPDATE SET given = max(given, ?4), taken = max(taken, ?5)", day, rule, source, given, taken);

/**
 * What one action earns by the rule of a currency, or takes when `each` is below 0. Null when nothing is due now.
 * `at` is the event's own moment, which a boost goes by. The limits go by `now`, our clock.
 * shortcut: a limit reads the lines of this player and currency, up to 400 days of them, with one for each action and day. Add an index on (player, rule, why, at) when that shows in the cost.
 */
export function earn(store: Store, player: Who, currency: Currency, rule: Currency["earn"][number], times: number, at: number, now: number) {
  const why = `on:${rule.on}`;
  const { boost } = currency;
  // A penalty is not multiplied.
  let amount = rule.each * times * (boost && rule.each > 0 && at >= boost.starts && at < boost.ends ? boost.times : 1);
  if (rule.wait_seconds) {
    const [{ at }] = store.all<{ at: number | null }>("SELECT max(at) AS at FROM ledger WHERE player = ? AND rule = ? AND why = ?", player.number, currency.id, why) as [{ at: number | null }];
    if (at !== null && now - at < rule.wait_seconds * 1000) return null;
  }
  if (rule.day_cap !== null) {
    // Only what went the same way counts, so a rule that was turned from a gift into a penalty starts its day fresh.
    const way = Math.sign(rule.each);
    const [{ sum }] = store.all<{ sum: number }>(
      "SELECT ifnull(sum(amount), 0) AS sum FROM ledger WHERE player = ? AND rule = ? AND why = ? AND at >= ? AND amount * ? > 0",
      player.number,
      currency.id,
      why,
      Math.floor(now / DAY) * DAY,
      way,
    ) as [{ sum: number }];
    amount = way * Math.min(way * amount, Math.max(0, rule.day_cap - way * sum));
  }
  return amount ? award(store, player, currency, amount, why, now) : null;
}

export type Points = Refusal | { duplicate: true } | { duplicate: false; currency: string; amount: number; balance: number; level: number | null };

/**
 * The developer adds points, spends them or takes them away. It counts as one event, and the key is kept with the keys of events, so the same call counts once.
 * It never makes a player.
 */
export function addPoints(store: Store, id: string, sent: PointsInput, key: string, budget: Room, now: number, from: "call" | "app" = "call"): Points {
  const { currency: name, amount, to_zero, reason } = sent;
  return playerCall(store, amount < 0 ? "spend" : "points", id, key, budget, now, (number): Points => {
    const currency = rulesOf(store).currencies.find((one) => one.key === name && !one.off);
    if (!currency) return { refused: "unknown_currency" };
    // With `to_zero`, `award` takes what is there.
    if (amount < 0 && !to_zero && balanceOf(store, number, currency.id) + amount < 0) return { refused: "not_enough" };
    const { added, balance, level } = award(store, { number, id }, currency, amount, `${from}:${reason}`, now);
    return { duplicate: false, currency: name, amount: added, balance, level };
  });
}
