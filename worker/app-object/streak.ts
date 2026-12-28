import type { z } from "zod";
import type { StreakInput, streakChange } from "../schemas";
import { type Refusal, playerCall } from "./score";
import { uncheckedOf } from "./goal";
import { hasTemplate, tell } from "./inbox";
import { rulesOf } from "./setup";
import { MINUTE, weekOf } from "./day";
import { DAY, type Store, dateOf } from "./store";
import { dropTimer, setTimer, warningOf } from "./timer";
import type { Room } from "../guard";

/**
 * A run of days or weeks. A row holds a base, which is where the run stood on the last day that can no longer change,
 * and what counted since then. The run of today is a walk from the base through those days, so a late event
 * gives the same run as one that came in time.
 */

/** `was_unchecked` is as on a goal. */
export type Streak = StreakInput & { id: number; was_unchecked?: true };
type Every = Streak["every"];

/** An event can be 7 days old, 14 hours behind UTC, in a day that starts 12 hours late. No new one can fall before this many days ago. */
const OPEN = 9 * DAY;
const WARNED = 100; // Players in one message.

/** A day or a week as a number that rises by one. */
const unitOf = (every: Every, time: number) => (every === "day" ? Math.floor(time / DAY) : weekOf(Math.floor(time / DAY)));
/** When it starts, if it started at midnight UTC. */
const startOf = (every: Every, unit: number) => (every === "day" ? unit : unit * 7 - 3) * DAY;
/** Its date, or that of its Monday. That is how we keep it. */
const nameOf = (every: Every, unit: number) => dateOf(startOf(every, unit));
/** The player's own day or week at a moment. */
export const playerUnit = (rule: Streak, at: number, offset: number) => unitOf(rule.every, at + (offset - rule.day_starts) * MINUTE);

/** `last` counted, and everything up to `upto` is settled. */
export type Base = { last: string | null; upto: string | null; run: number; freezes: number; best: number };
/** The items of a row: the date of a day that counted, or a `+` and the date when a goal gave a freeze. */
export type Row = { base: Base | null; days: string[] };

type State = { last: number | null; upto: number | null; run: number; freezes: number; best: number };
/** The most that one can hold. The freezes of the start are never cut. */
export const mostFreezes = ({ freezes }: Pick<Streak, "freezes">) => Math.max(freezes.start, freezes.max);
const gift = (item: string) => item.startsWith("+");
const dayOf = (item: string) => item.slice(-10);
/** By date. A gift comes before the day of the same date, and both only add, so either order ends the same. */
const byDate = (a: string, b: string) => dayOf(a).localeCompare(dayOf(b)) || Number(gift(b)) - Number(gift(a));

/** Whether a day needs no action. Monday is 1, and day 0 was a Thursday. A streak of weeks has no days off. */
const isOff = ({ days_off }: Streak, unit: number) => days_off.includes(((unit + 3) % 7) + 1);
/** The next day or week after this one that needs the action. 6 days off at most, so it is near. */
function nextOn(rule: Streak, unit: number) {
  let next = unit + 1;
  while (isOff(rule, next)) next++;
  return next;
}

/** The units after the last settled one and before this one passed without the action. Each that is not off takes a freeze, and without one the run ends. */
function pass(rule: Streak, state: State, unit: number) {
  const gap = state.upto === null ? 0 : unit - state.upto - 1;
  if (gap <= 0) return;
  // The days off of whole weeks by arithmetic, and only the rest one by one: a gap can be years long.
  const weeks = Math.floor(gap / 7);
  let missed = gap - weeks * rule.days_off.length;
  for (let one = state.upto! + 1 + weeks * 7; one < unit; one++) if (isOff(rule, one)) missed--;
  if (state.run) {
    if (missed <= state.freezes) state.freezes -= missed;
    else state.freezes = state.run = 0; // Each day took one while there was one.
  }
  state.upto = unit - 1;
}

function walk(rule: Streak, { base, days }: Row): State {
  const unit = (name: string | null) => (name === null ? null : unitOf(rule.every, Date.parse(name)));
  const state: State = base
    ? { ...base, last: unit(base.last), upto: unit(base.upto) }
    : { last: null, upto: null, run: 0, freezes: rule.freezes.start, best: 0 };
  const most = mostFreezes(rule);
  for (const item of days) {
    const now = unit(dayOf(item))!;
    pass(rule, state, now);
    if (gift(item)) {
      state.freezes = Math.min(most, state.freezes + 1);
      state.upto = Math.max(state.upto ?? now - 1, now - 1);
      continue;
    }
    state.run++;
    if (rule.freezes.earn_every && state.run % rule.freezes.earn_every === 0) state.freezes = Math.min(most, state.freezes + 1);
    state.best = Math.max(state.best, state.run);
    state.last = state.upto = now;
  }
  return state;
}

/**
 * The rows of one streak of two ids that are one person: the days of both.
 * A base cannot be taken apart into its days again. So up to the later of the two bases the longer run stands, and after it the days of both count.
 */
export function joinRows(rule: Streak, a: Row, b: Row): Row {
  const cut = [a.base?.upto, b.base?.upto].filter((day) => typeof day === "string").sort().at(-1);
  const after = [...a.days, ...b.days].filter((item) => !cut || dayOf(item) > cut);
  // A day that both have counts once. Each gift of a freeze is one of its own.
  const days = [...new Set(after.filter((item) => !gift(item))), ...after.filter(gift)].sort(byDate);
  if (!cut) return { base: null, days };
  const until = unitOf(rule.every, Date.parse(cut));
  const [one, two] = [a, b].map((row) => {
    const state = walk(rule, { base: row.base, days: row.days.filter((item) => dayOf(item) <= cut) });
    pass(rule, state, until + 1);
    return state;
  }) as [State, State];
  const { last, run, freezes } = (one.run - two.run || (one.last ?? 0) - (two.last ?? 0) || one.freezes - two.freezes) >= 0 ? one : two;
  return { base: { last: last === null ? null : nameOf(rule.every, last), upto: cut, run, freezes, best: Math.max(one.best, two.best) }, days };
}

/**
 * The base of a run that a player had somewhere else. `last` is the last day that counted, or any day of that week.
 * They have the freezes of the start. Null when that day has begun nowhere on earth yet.
 */
export function importedBase(rule: Streak, { run, best, last }: { run: number; best: number; last: string }, now: number): Base | null {
  const unit = unitOf(rule.every, Date.parse(last));
  if (unit > playerUnit(rule, now, 840)) return null;
  const name = nameOf(rule.every, unit);
  return { last: name, upto: name, run, freezes: rule.freezes.start, best: Math.max(best, run) };
}

export function rowOf(store: Store, player: number, rule: number): Row | null {
  const [row] = store.all<{ base_json: string | null; days_json: string }>("SELECT base_json, days_json FROM streak WHERE player = ? AND rule = ?", player, rule);
  return rowIn(row);
}
/** The same of a row that was read with many others: segment.ts. */
export const rowIn = (row: { base_json: string | null; days_json: string } | undefined): Row | null =>
  row ? { base: row.base_json === null ? null : (JSON.parse(row.base_json) as Base), days: JSON.parse(row.days_json) } : null;

/** Call it only inside `store.change`. */
export function writeRow(store: Store, player: number, rule: number, { base, days }: Row) {
  store.all(
    "INSERT INTO streak (player, rule, base_json, days_json) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET base_json = excluded.base_json, days_json = excluded.days_json",
    player,
    rule,
    base && JSON.stringify(base),
    JSON.stringify(days),
  );
}

/**
 * Adds the player's day of an event, or a freeze that a goal or a call gave on it. A day that is there already, or is settled, writes nothing.
 * A freeze on a settled day goes to the base, or to the latest day after it that counted. What no new event can reach any more goes to the base too.
 * Call it only inside `store.change`.
 */
export function mark(store: Store, player: number, rule: Streak, at: number, offset: number, now: number, freeze = false) {
  const unit = playerUnit(rule, at, offset);
  let name = nameOf(rule.every, unit);
  const row = rowOf(store, player, rule.id) ?? { base: null, days: [] };
  if (!freeze && row.days.includes(name)) return;
  if (row.base?.upto && name <= row.base.upto) {
    if (!freeze) return;
    const { base, days } = row;
    const later = days.filter((item) => !gift(item)).at(-1);
    if (!later) {
      if (base.freezes < mostFreezes(rule)) writeRow(store, player, rule.id, { base: { ...base, freezes: base.freezes + 1 }, days });
      return;
    }
    name = later; // The run went on, or ended, since then. The freeze is kept, and saves no day that was missed before it.
  }
  let days = [...row.days, freeze ? `+${name}` : name].sort(byDate);
  let base = row.base;

  const floor = nameOf(rule.every, unitOf(rule.every, now - OPEN));
  const old = days.filter((item) => dayOf(item) < floor);
  if (old.length) {
    const { last, upto, ...state } = walk(rule, { base, days: old });
    base = { last: last === null ? null : nameOf(rule.every, last), upto: upto === null ? null : nameOf(rule.every, upto), ...state };
    days = days.slice(old.length);
  }
  writeRow(store, player, rule.id, { base, days });
  // Only the latest day moves the warning: it is about the day after it. A freeze needs nothing here, because a run that can hold one keeps its timer until it is over.
  const latest = days.filter((item) => !gift(item)).at(-1) ?? base?.last;
  if (!freeze && latest === name) warn(store, player, rule, { base, days }, offset, now);
}

/** When a day or a week ends at the player's place. */
const endOf = (rule: Streak, unit: number, offset: number) => startOf(rule.every, unit + 1) + (rule.day_starts - offset) * MINUTE;

/**
 * Sets the timer of a run: before the end of the next day that is not off and that the run can still reach with its freezes. Without such a day the timer goes.
 * A run that can hold freezes has one timer more, after the day that would end it: a freeze or a late event can still come on that day. When it is due and none came, the run is over.
 */
export function warn(store: Store, player: number, rule: Streak, row: Row, offset: number, now: number) {
  if (!rule.warn_before) return;
  const ref = `${rule.id}:${player}`;
  const { run, freezes, last, upto } = walk(rule, row);
  const dueOf = (unit: number) => endOf(rule, unit, offset) - rule.warn_before * MINUTE;
  if (!run || last === null) return dropTimer(store, "streak", ref);
  let unit = nextOn(rule, upto!);
  // Each day whose moment has passed takes one freeze, so this ends soon.
  for (let left = freezes; dueOf(unit) <= now; unit = nextOn(rule, unit)) if (!left--) {
    if (!mostFreezes(rule) || endOf(rule, unit, offset) <= now) return dropTimer(store, "streak", ref);
  }
  setTimer(store, "streak", ref, dueOf(unit), nameOf(rule.every, unit));
}

/** The player's offset from UTC, as the timer of their streak has it: the only place where we know it from. Null without a timer. */
export function offsetIn(store: Store, player: number, rule: Streak) {
  const timer = warningOf(store, `${rule.id}:${player}`);
  return timer ? offsetOf(rule, timer) : null;
}
const offsetOf = (rule: Streak, { due, day }: { due: number; day: string }) => (endOf(rule, unitOf(rule.every, Date.parse(day)), 0) - due) / MINUTE - rule.warn_before;

/** The run of a player as it stands, or null without one: whether a warning is still true, app-object/push.ts. */
export function runOf(store: Store, player: number, key: string) {
  const rule = rulesOf(store).streaks.find((one) => one.key === key && !one.off);
  const row = rule && rowOf(store, player, rule.id);
  return row ? walk(rule, row).run : null;
}

/** Where a streak stands today, on the player's clock. A player without a row has the freezes of the start. */
export function standingOf(rule: Streak, row: Row | null, now: number, offset: number) {
  const today = playerUnit(rule, now, offset);
  const state = walk(rule, row ?? { base: null, days: [] });
  pass(rule, state, today);
  const { run, best, freezes, last } = state;
  return {
    run,
    best,
    freezes,
    last: last === null ? null : nameOf(rule.every, last),
    state: last !== null && last >= today ? ("done_today" as const) : run || last === null ? ("open" as const) : ("broken" as const),
  };
}

/**
 * For the timers that came due, each as `<rule>:<player number>`: who has a day that ends soon and has not done it yet. Each run then gets its next timer, or none when it is over.
 * A player who did it has a later timer by now. One whom the developer only keeps hears nothing: they could do nothing about it. Nor does anybody while the streak is off.
 * The player gets a line of their own, when there is a template.
 * The timers of both go on, so that the warnings are right when that ends.
 */
export function atRisk(store: Store, refs: string[], now: number) {
  const rules = new Map(rulesOf(store).streaks.map((rule) => [rule.id, rule]));
  type Line = { streak: string; title: string; unchecked?: true; ends_at: string; players: string[] };
  const lines: Line[] = [];
  const open = new Map<string, Line>();
  for (const ref of refs) {
    const [id, number] = ref.split(":").map(Number) as [number, number];
    const rule = rules.get(id);
    const timer = warningOf(store, ref)!;
    const row = rule && rowOf(store, number, rule.id);
    if (!row || !rule.warn_before) {
      dropTimer(store, "streak", ref);
      continue;
    }
    const offset = offsetOf(rule, timer);
    const unit = unitOf(rule.every, Date.parse(timer.day));
    const ends = endOf(rule, unit, offset);
    const state = walk(rule, row);
    pass(rule, state, unit);
    warn(store, number, rule, row, offset, now);
    // The run ended before this day, the day is done, or the clock jumped past it.
    if (rule.off || !state.run || state.upto! >= unit || ends <= now) continue;
    const [player] = store.all<{ external_id: string }>("SELECT external_id FROM player WHERE number = ? AND restricted IS NULL", number);
    if (!player) continue;
    const same = `${id}:${ends}`;
    let line = open.get(same);
    if (!line || line.players.length === WARNED) {
      line = { streak: rule.key, title: rule.title, ...uncheckedOf(rule), ends_at: new Date(ends).toISOString(), players: [] };
      open.set(same, line);
      lines.push(line);
    }
    line.players.push(player.external_id);
    if (hasTemplate(store, "streak.ends", rule.key)) tell(store, { player: number, kind: "streak.ends", of: rule.key, key: `streak ${rule.key}`, data: { streak: rule.key, days: state.run }, ends, loud: true }, now);
  }
  return lines;
}

/* ---- What the developer changes: freezes as a gift, and a run that they repair ---- */

export type StreakChange = z.output<typeof streakChange>;
export type Changed = (Refusal & { streak?: string }) | { duplicate: true } | ({ duplicate: false; streak: string } & ReturnType<typeof standingOf>);

/** It counts as one event, and the key is kept with the keys of events, so the same call counts once. It never makes a player. */
export function changeStreak(store: Store, id: string, sent: StreakChange, key: string, budget: Room, now: number): Changed {
  const { streak, freezes, run, utc_offset: offset } = sent;
  return playerCall(store, "streak", id, key, budget, now, (player): Changed => {
    const rule = rulesOf(store).streaks.find((one) => one.key === streak && !one.off);
    if (!rule) return { refused: "unknown_streak", streak };
    const standing = () => standingOf(rule, rowOf(store, player, rule.id), now, offset);
    if (run !== undefined) repair(store, player, rule, run, offset, now);
    // Up to the most that the streak holds, so one that is full gets no gift that a later miss would use.
    else for (let left = Math.min(freezes!, mostFreezes(rule) - standing().freezes); left > 0; left--) mark(store, player, rule, now, offset, now, true);
    return { duplicate: false, streak: rule.key, ...standing() };
  });
}

/**
 * Sets the run as it stood at the end of yesterday, on the player's own day. The days up to then are settled, so a late event
 * of one of them changes nothing. What counted today stays and adds to it. The player has the freezes of before the missed days.
 */
function repair(store: Store, player: number, rule: Streak, run: number, offset: number, now: number) {
  const today = playerUnit(rule, now, offset);
  const yesterday = nameOf(rule.every, today - 1);
  const { base, days } = rowOf(store, player, rule.id) ?? { base: null, days: [] };
  const { freezes } = walk(rule, { base, days: days.filter((item) => dayOf(item) <= yesterday) });
  const { best } = walk(rule, { base, days }); // With today, so that a repair never lowers the best run.
  const since = days.filter((item) => dayOf(item) > yesterday);
  // An import can have today in the base, and then it is not among the days. It counted too, so it comes out of there.
  if (base?.last && base.last > yesterday) since.unshift(nameOf(rule.every, today));
  const row = { base: { last: yesterday, upto: yesterday, run, freezes, best: Math.max(best, run) }, days: since };
  writeRow(store, player, rule.id, row);
  warn(store, player, rule, row, offset, now);
}

/** A player's streaks and their warnings go. */
export function removeStreaks(store: Store, player: number) {
  store.all("DELETE FROM timer WHERE kind = 'streak' AND ref IN (SELECT rule || ':' || player FROM streak WHERE player = ?)", player);
  store.all("DELETE FROM streak WHERE player = ?", player);
}
