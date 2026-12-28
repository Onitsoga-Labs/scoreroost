import { looksOf } from "../looks";
import { z } from "zod";
import type { counterChange, CounterInput, totalSet } from "../schemas";
import { hasTemplate, later } from "./inbox";
import { startOf } from "./period";
import { type Refusal, oneCall, playerCall } from "./score";
import { rulesOf } from "./setup";
import type { Store } from "./store";
import type { Room } from "../guard";

/**
 * Whole numbers that only a rule or the developer's own server changes: energy, a pity count, a yes or no.
 * A refill and a reset are worked out when the counter is read, so there is no timer and a read writes nothing.
 */

/**
 * When its refill runs. `refill_from`: the save that added it. What a player had before counts from there.
 * `off_at`: when it was turned off. `pauses`: when it was off before, oldest first. Only a copy of the app says these.
 */
export type Clock = { refill_from?: number; off_at?: number; pauses?: [off: number, on: number][] };
export type Counter = CounterInput & { id: number } & Clock;
type Row = { value: number; at: number };
export type CounterChange = z.output<typeof counterChange>;

/** A counter for everyone has one row, under a player that nobody is: players are numbered from 1. */
const holderOf = (counter: Counter, player: number) => (counter.for === "everyone" ? 0 : player);
export const held = ({ least, most }: Counter, value: number) => Math.min(most, Math.max(least, value));
const rowOf = (store: Store, holder: number, counter: Counter) => store.all<Row>("SELECT value, at FROM counter WHERE player = ? AND counter = ?", holder, counter.id)[0];

/** Whether two moments are in the same day, week or month. All by UTC, as the periods of a board. */
export function sameSpan(period: "day" | "week" | "month", a: number, b: number) {
  const periods = { period, season_start: null, season_days: null };
  return startOf(periods, a) === startOf(periods, b);
}
const reset = ({ resets }: Counter, at: number, now: number) => resets !== "never" && !sameSpan(resets, at, now);

/** The moment at which a refill that counts from `from` has run for so long. The time in which the counter was off does not count. */
function momentAfter(pauses: [number, number][], from: number, ran: number) {
  let at = from + ran;
  for (const [off, on] of pauses) if (on > from && off < at) at += on - Math.max(off, from);
  return at;
}

/**
 * Where a counter stands at a moment. One that is off stands where it stood when it was turned off. `at` is where its refill counts from after a change at this moment:
 * the last refill, or now when the counter is full or new, so that the clock starts when something is taken from it.
 */
function standing(counter: Counter, row: Row | undefined, moment: number) {
  const now = counter.off ? (counter.off_at ?? moment) : moment;
  // A value from before a reset counts as no value at all.
  const old = row && !reset(counter, row.at, now) ? row : undefined;
  const { refill, refill_from = 0, pauses = [], start, least, most } = counter;
  if (!refill) return { value: held(counter, old?.value ?? start), at: now, next_at: null };
  const every = refill.every_seconds * 1000;
  const from = Math.max(old?.at ?? 0, refill_from);
  const off = pauses.reduce((sum, [off, on]) => sum + Math.max(0, on - Math.max(off, from)), 0);
  const ticks = old ? Math.max(0, Math.floor((now - from - off) / every)) : 0;
  const value = held(counter, (old?.value ?? start) + ticks * refill.amount);
  if (!old || (refill.amount > 0 ? value >= most : value <= least)) return { value, at: now, next_at: null };
  const at = momentAfter(pauses, from, ticks * every);
  const next = momentAfter(pauses, at, every);
  // A refill that would come after the reset never happens.
  return { value, at, next_at: reset(counter, next, now) ? null : next };
}

/** A player's value now. `player` is 0 for a player that we have nothing about. */
export const counterValue = (store: Store, counter: Counter, player: number, now: number) => counterAt(counter, rowOf(store, holderOf(counter, player), counter), now);
/** The same of a row that was read with many others: segment.ts. */
export const counterAt = (counter: Counter, row: Row | undefined, now: number) => standing(counter, row, now).value;

/**
 * Changes a counter by an amount, or to a number. It stops at `least` and `most`. Nothing is written when the value stays.
 * Call it only inside `store.change`.
 */
export function changeCounter(store: Store, player: number, counter: Counter, { add, set }: { add?: number; set?: number }, now: number) {
  const holder = holderOf(counter, player);
  const before = standing(counter, rowOf(store, holder, counter), now);
  const value = held(counter, set ?? before.value + add!);
  const changed = value !== before.value;
  if (changed) write(store, holder, counter, value, before.at);
  if (changed && holder && value < counter.most && (counter.refill?.amount ?? 0) > 0 && hasTemplate(store, "counter.full", counter.key)) {
    const full = fullAt(counter, value, before.at, now);
    if (full !== null) later(store, { player, kind: "counter.full", of: counter.key, key: `counter ${counter.key}`, data: { counter: counter.key }, ends: Infinity, loud: true }, full, now);
  }
  return { value, changed };
}
/** When a refill makes this value full, with nothing taken meanwhile. Null when a reset comes first. */
function fullAt(counter: Counter, value: number, at: number, now: number) {
  const { refill, refill_from = 0, pauses = [], most } = counter;
  const full = momentAfter(pauses, Math.max(at, refill_from), Math.ceil((most - value) / refill!.amount) * refill!.every_seconds * 1000);
  return reset(counter, full, now) ? null : full;
}
/** When this counter of a player is full, or now when it is. Null when nothing fills it up. */
export function fullAgain(store: Store, key: string, player: number, now: number): number | null {
  const counter = rulesOf(store).counters.find((one) => one.key === key && !one.off);
  if (!counter || (counter.refill?.amount ?? 0) <= 0) return null;
  const { value, at } = standing(counter, rowOf(store, holderOf(counter, player), counter), now);
  return value >= counter.most ? now : fullAt(counter, value, at, now);
}
const write = (store: Store, holder: number, counter: Counter, value: number, at: number) =>
  void store.all("INSERT INTO counter (player, counter, value, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, at = excluded.at", holder, counter.id, value, at);

/** What a player's progress says about each counter that is on. `open` is for the player's own page, which has no secret one. */
export const counterLines = (store: Store, counters: Counter[], player: number | null, now: number, open: boolean) =>
  counters
    .filter(({ off, secret }) => !off && !(open && secret))
    .map((counter) => {
      const { value, next_at } = standing(counter, rowOf(store, holderOf(counter, player ?? 0), counter), now);
      const { key, title, least, most } = counter;
      return { counter: key, title, ...looksOf(store.origin, "counter", counter), value, least, most, next_at: next_at === null ? null : new Date(next_at).toISOString() };
    });

export type Changed = Refusal | { duplicate: true } | { duplicate: false; counter: string; value: number };

/**
 * The developer's own server changes a counter. It counts as one event, and the key is kept with the keys of events,
 * so the same call counts once. It never makes a player.
 */
export function setByCall(store: Store, id: string, sent: CounterChange, key: string, budget: Room, now: number): Changed {
  return playerCall(store, "counter", id, key, budget, now, (player): Changed => {
    const counter = rulesOf(store).counters.find((one) => one.key === sent.counter && !one.off);
    return counter ? { duplicate: false, counter: counter.key, value: changeCounter(store, player, counter, sent, now).value } : { refused: "unknown_counter" };
  });
}

/**
 * The counters for everyone that are on, without a player. `open` is for anybody: only the public ones.
 * Only a call with the secret key can change one: a rule starts from an action, and a player secret sends none (calls/guests.ts).
 */
export function totals(store: Store, now: number, open: boolean): (ReturnType<typeof counterLines>[number] & { public?: boolean; secret?: boolean })[] {
  const shared = rulesOf(store).counters.filter((one) => one.for === "everyone" && (!open || one.public));
  const marks = new Map(shared.map((one) => [one.key, { public: !!one.public, secret: one.secret }]));
  return counterLines(store, shared, null, now, open).map((line) => (open ? line : { ...line, ...marks.get(line.counter)! }));
}

/** The developer sets a counter for everyone, such as to an old total. It counts as one event. */
export function setTotal(store: Store, { counter: key, set }: z.output<typeof totalSet>, budget: Room, now: number) {
  const said = oneCall(store, { call: "total" }, budget, now, (): Refusal | { duplicate: false; counter: string; value: number } => {
    const counter = rulesOf(store).counters.find((one) => one.key === key && !one.off);
    if (!counter) return { refused: "unknown_counter" };
    if (counter.for !== "everyone") return { refused: "counter_of_a_player" };
    return { duplicate: false, counter: key, value: changeCounter(store, 0, counter, { set }, now).value };
  });
  return "refused" in said ? said : { counter: said.counter, value: said.value };
}

/* ---- The life of the data: deletion, merging, the person's copy, the export and the restore ---- */

/** A player's counters go. The ones for everyone name nobody, and stay. */
export const removeCounters = (store: Store, player: number) => void store.all("DELETE FROM counter WHERE player = ?", player);

/** Each counter that a guest and a player both moved away from its start. A merge must be told to add those up. */
export function bothMoved(store: Store, counters: Counter[], player: number, guest: number, now: number) {
  return counters.some((counter) => counter.for === "player" && [player, guest].every((one) => counterValue(store, counter, one, now) !== counter.start));
}

/**
 * A guest's counters go to the player, with the time that a refill waited already. Where both moved one, the two are added up,
 * and stop at its limits, or with `keep` the one that it names stands.
 */
export function joinCounters(store: Store, counters: Counter[], player: number, guest: number, now: number, keep?: "player" | "guest") {
  for (const counter of counters) {
    if (counter.for === "everyone") continue;
    const stands = (one: number) => standing(counter, rowOf(store, one, counter), now);
    const [theirs, mine] = [stands(guest), stands(player)];
    if (theirs.value === counter.start) continue;
    // Also a counter that is off: what the guest had of it stays with the player.
    if (mine.value === counter.start || keep === "guest") write(store, player, counter, theirs.value, theirs.at);
    else if (!keep) write(store, player, counter, held(counter, mine.value + theirs.value), Math.min(mine.at, theirs.at));
  }
}

/** A player's counters, by their keys. A list that is empty is left out. */
export function counterHoldings(store: Store, player: number) {
  const counters = store
    .all<Row & { key: string }>("SELECT key, value, at FROM counter JOIN mechanic ON mechanic.id = counter.counter WHERE player = ? ORDER BY counter", player)
    .map(({ key, value, at }) => ({ counter: key, value, at: new Date(at).toISOString() }));
  return counters.length ? { counters } : {};
}

/** Loads them. A row that is there stays as it is, so the same piece twice changes nothing. */
export function restoreCounters(store: Store, player: number, counters: { counter: string; value: number; at: number }[], idOf: (key: string) => number) {
  for (const { counter, value, at } of counters) store.all("INSERT INTO counter (player, counter, value, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", player, idOf(counter), value, at);
}

/** The counters for everyone, which belong to the app. */
export const sharedCounterLines = (store: Store) => (counterHoldings(store, 0).counters ?? []).map((everyone_counter) => ({ everyone_counter }));
