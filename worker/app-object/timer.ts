import type { BoardSettings, Gift } from "../schemas";
import { type Board, type Row as BoardRow, read } from "./board";
import { MINUTE, hasPeriods } from "./day";
import { endExperiment } from "./experiment";
import { hasTemplate, tellClosed, tellSoon } from "./inbox";
import { giveAll, keyIn, unpacked } from "./items";
import { queue } from "./outbox";
import { endOf } from "./period";
import { rulesOf } from "./setup";
import { type Store, dateOf } from "./store";
import { atRisk } from "./streak";
import { placed, top } from "./view";
import { passOut } from "./window";

/**
 * Work that is due at a moment. The object has one alarm, and it wakes for the first timer that is due.
 * Call these only inside `store.change`. The same timer again moves it, so a caller need not know whether it is there.
 */
const KINDS = [
  "period",
  "streak",
  "window", // A slot of a board for the last 24 hours or 7 days leaves: window.ts.
  "prize", // A period of a copy that closed before the restore. The developer has had its news, so only its prizes are due.
  "soon", // The moment that a news of the app is about comes: `ref` is its trigger and the key of what it is about, such as `sale.ends hat`: inbox.ts.
  "experiment", // An A/B test is over: `ref` is its number.
  "hold", // No work. While it is there nothing runs, because a restore is not done. Its `due` is when that began.
] as const;
/** These run in `work` of their part (parts.ts), so that many of them never hold back a streak. Here they only wait. */
export const OWN_WORK = ["room", "cup"] as const;
export type TimerKind = (typeof KINDS)[number] | (typeof OWN_WORK)[number];
/** A timer that a newer version set stays, and wakes nobody: somebody can go back to this version and forward again. */
const KNOWN = `kind IN ('${KINDS.join("', '")}')`;

export function setTimer(store: Store, kind: TimerKind, ref: string, due: number, day: string | null = null) {
  store.all("INSERT INTO timer (kind, ref, due, day) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET due = excluded.due, day = excluded.day WHERE due <> excluded.due OR day IS NOT excluded.day", kind, ref, due, day);
}
/** The timer of one player's streak. */
export const warningOf = (store: Store, ref: string) => store.all<{ due: number; day: string }>("SELECT due, day FROM timer WHERE kind = 'streak' AND ref = ?", ref)[0];

export const dropTimer = (store: Store, kind: TimerKind, ref: string) => void store.all("DELETE FROM timer WHERE kind = ? AND ref = ?", kind, ref);

export const heldSince = (store: Store) => store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'hold'")[0]?.due;
/** Stops every timer until `release`: an app that is half loaded must pay nobody. By our clock, because the copy can still move the app's. */
export const hold = (store: Store, now: number) => setTimer(store, "hold", "", now - store.offset);
export const release = (store: Store) => dropTimer(store, "hold", "");

/** When the first one is due, or null when nothing waits. */
export const firstTimer = (store: Store) => (heldSince(store) === undefined ? store.all<{ due: number | null }>(`SELECT min(due) AS due FROM timer WHERE ${KNOWN}`)[0]!.due : null);

/** The news of a closed period waits this long, for results from its last minutes that are still on their way. */
const LATE = 5 * MINUTE;
const dueOf = (settings: BoardSettings, period: string) => endOf(settings, period) + settings.closes_after * MINUTE + LATE;

/**
 * Sets the timer of a period that has an entry: its end, plus the time in which results still count, plus `LATE`.
 * A period whose moment has passed gets none. It was told already, and an import of old results must not send news of last year.
 */
export function periodTimer(store: Store, { id, settings }: { id: number; settings: BoardSettings }, period: string) {
  // A board below 0 is the second pool of a board, where hidden players are. It closes with its board.
  if (!hasPeriods(settings) || id < 0) return;
  const due = dueOf(settings, period);
  if (due > store.now()) setTimer(store, "period", `${id}:${period}`, due);
}

/** The periods that have not closed yet, for the export. */
export const openPeriods = (store: Store) =>
  store.all<{ board: string; period: string }>(
    `SELECT DISTINCT key AS board, substr(ref, instr(ref, ':') + 1) AS period FROM timer JOIN board ON board.id = CAST(substr(ref, 1, instr(ref, ':') - 1) AS INTEGER)
     WHERE timer.kind IN ('period', 'prize') ORDER BY board.id, period`,
  );

/** One of them from a copy. When it closed before the restore began, its message is not sent again. The same one twice changes nothing: `pay` looks for what it paid. */
export function restorePeriod(store: Store, { id, settings }: Board, period: string, now: number) {
  const due = dueOf(settings, period);
  const began = heldSince(store) ?? now - store.offset;
  setTimer(store, due - store.offset <= began ? "prize" : "period", `${id}:${period}`, due);
}

/** When we look next whether each streak of a player is at risk, and the player's day that it is about. For their copy and the export. */
export const warningsOf = (store: Store, player: number) =>
  store
    // A bound number is not a whole one to SQL, and would read as `1.0` in the text.
    .all<{ streak: string; due: number; day: string }>("SELECT rule.key AS streak, due, day FROM rule JOIN timer ON timer.kind = 'streak' AND ref = rule.id || ':' || CAST(? AS INTEGER) WHERE rule.kind = 'streak' ORDER BY rule.id", player)
    .map(({ streak, due, day }) => ({ streak, at: new Date(due).toISOString(), day }));

/** A warning from an export. The same one twice changes nothing. */
export function restoreWarning(store: Store, { player, streak, at, day }: { player: string; streak: string; at: number; day: string }) {
  const [found] = store.all<{ ref: string }>("SELECT rule.id || ':' || player.number AS ref FROM rule, player WHERE rule.kind = 'streak' AND rule.key = ? AND external_id = ?", streak, player);
  if (found) setTimer(store, "streak", found.ref, at, day);
}

const TOP = 10;
const PAID = 1000; // Players of one period who get a prize, at most.
export const TIMERS_AT_ONCE = 500; // In one run, and as many rows of `recent`. The object answers nobody while it runs.

/** Whether a player has a line of this prize from `from` until `to`. */
function wasPaid(store: Store, player: number, gift: Gift, why: string, from: number, to: number) {
  const { currencies, items } = rulesOf(store);
  const id = ("item" in gift ? items : currencies).find(({ key }) => key === keyIn(gift))?.id;
  return id !== undefined && store.all(`SELECT 1 FROM ${"item" in gift ? "owned_log WHERE item" : "ledger WHERE rule"} = ? AND player = ? AND why = ? AND at >= ? AND at < ? LIMIT 1`, id, player, why, from, to).length > 0;
}

/**
 * The prizes of a period, from the whole board and never from a segment. In the change that drops the timer, so they are paid once.
 * The first prize whose `to` is not below a player's place is theirs. A currency or an item that is off since the save pays nothing.
 * With `again` the period is from a copy, and `now` is when it was due. The live app may have paid it while the copy was made, so a player
 * who has a line of this prize from then until the next period is due gets nothing. A level that it reaches is no news either.
 */
function pay(store: Store, board: Board, period: string, now: number, again = false) {
  const { settings } = board;
  if (!settings.prizes.length) return;
  const why = `prize:${board.key}`;
  const next = settings.period === "once" ? Number.MAX_SAFE_INTEGER : dueOf(settings, dateOf(endOf(settings, period)));
  for (const { number, id, place } of placed(store, board, { periods: [period] }, PAID).list) {
    const prize = settings.prizes.find(({ to }) => to >= place);
    if (!prize) continue;
    const { to: _, ...gift } = prize;
    // A bundle is unpacked first, because only what was in it has a line.
    const gives = again ? unpacked(rulesOf(store), [gift]).filter((one) => !wasPaid(store, number, one, why, now, next)) : [gift];
    giveAll(store, { number, id }, gives, why, now, { quiet: again });
  }
}

/** The board and the period that a timer names. Null when the board is gone. */
function named(store: Store, ref: string) {
  const [id, period] = ref.split(":") as [string, string];
  const [row] = store.all<BoardRow>("SELECT id, key, title, settings_json FROM board WHERE id = ?", Number(id));
  return row ? { board: read(row), period } : null;
}

/** The first lines of a period that has closed, as they are now. A result from before its end that arrives later still counts on the board, and no second message comes: a game that pays twice is worse. */
function closed(store: Store, ref: string, now: number) {
  const found = named(store, ref);
  if (!found) return;
  const { board, period } = found;
  const { of, list } = top(store, board, { periods: [period] }, TOP);
  // Every entry can be gone since the timer was set.
  if (!of) return;
  const lines = list.map(({ place, player, handle, score, tiebreak, hidden }) => ({ place, player, handle, score, tiebreak, ...(hidden && { hidden }) }));
  queue(store, "period.closed", { board: board.key, title: board.title, period, of, ...(board.settings.unchecked && { unchecked: true }), top: lines }, now);
  pay(store, board, period, now);
  if (hasTemplate(store, "period.closed", board.key)) tellClosed(store, board, period, now);
}

/** Runs what is due at `now`, the object's time, earliest first. Call it only inside `store.change`. Says how many timers it ran, and how many rows it took out of `recent`. */
export function runDue(store: Store, now: number) {
  if (heldSince(store) !== undefined) return 0;
  const due = store.all<{ kind: TimerKind; ref: string; due: number }>(`SELECT kind, ref, due FROM timer WHERE due <= ? AND ${KNOWN} ORDER BY due, kind, ref LIMIT ?`, now, TIMERS_AT_ONCE);
  const streaks = due.filter(({ kind }) => kind === "streak").map(({ ref }) => ref);
  // This also gives each of these timers its next moment, or takes it away.
  if (streaks.length) for (const line of atRisk(store, streaks, now)) queue(store, "streak.at_risk", line, now);
  let taken = 0;
  for (const { kind, ref, due: at } of due) {
    if (kind === "window") {
      // It gives its timer the next moment. With no row left for this run, the timer stays due.
      if (taken < TIMERS_AT_ONCE) taken += passOut(store, ref, now, TIMERS_AT_ONCE - taken);
      continue;
    }
    if (kind === "soon") {
      dropTimer(store, kind, ref); // First, because it can set the next one.
      tellSoon(store, ref, at, now);
      continue;
    }
    if (kind === "period") closed(store, ref, now);
    const paid = kind === "prize" && named(store, ref);
    if (paid) pay(store, paid.board, paid.period, at, true);
    if (kind === "experiment") endExperiment(store, Number(ref), "done", now);
    if (kind !== "streak") dropTimer(store, kind, ref);
  }
  return due.length + taken;
}
