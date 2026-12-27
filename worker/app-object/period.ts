import { LATE_DAYS } from "../end-dates";
import type { Reason } from "../reasons";
import type { BoardSettings } from "../schemas";
import { DAY, MINUTE, dateOf, hasPeriods, mondayOf, windowOf } from "./day";

type Periods = Pick<BoardSettings, "period" | "season_start" | "season_days"> & Partial<Pick<BoardSettings, "starts" | "ends">>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The first day of the period that a moment falls in, UTC. That day is the name of the period. Null before the first season.
 * A board that runs once has one period, whatever the moment: it is shown before its start and after its end, and `outside` refuses the results.
 */
export function startOf({ period, season_start, season_days, starts }: Periods, at: number) {
  if (period === "once") return starts!.slice(0, 10);
  if (period === "month") return `${dateOf(at).slice(0, 7)}-01`;
  if (period === "week") return dateOf(mondayOf(at));
  if (period !== "season") return dateOf(at);
  const first = Date.parse(season_start!);
  const length = season_days! * DAY;
  return at < first ? null : dateOf(first + Math.floor((at - first) / length) * length);
}

/** The moment when a period starts. */
export const beginOf = ({ period, starts }: Periods, name: string) => Date.parse(period === "once" ? starts! : name);

/** The moment when a period ends, which is the start of the next one where there is a next one. */
export function endOf({ period, season_days, ends }: Periods, name: string) {
  if (period === "once") return Date.parse(ends!);
  const start = new Date(name);
  if (period === "month") return start.setUTCMonth(start.getUTCMonth() + 1);
  return start.getTime() + { day: 1, week: 7, season: season_days!, all: Infinity, last_24_hours: Infinity, last_7_days: Infinity }[period] * DAY;
}

/** The period of a result: the one that the event names, or the one that its moment falls in. Null when the board has no such period. */
export function periodOf(board: BoardSettings, named: string | undefined, at: number) {
  if (!hasPeriods(board)) return named === undefined ? "" : null;
  if (named === undefined) return startOf(board, at);
  // A date that does not exist, such as February 30, either fails to parse or comes back as another day.
  const start = DATE.test(named) ? Date.parse(named) : NaN;
  return !Number.isNaN(start) && startOf(board, start) === named ? named : null;
}

/**
 * The oldest period that stays on a board with `keep_periods`. Those before it go: old-periods.ts. Null when none goes, as on a closed board, which would only become empty.
 * It counts by the calendar, also the periods in which nobody played. One that a late event can still reach stays too, whatever the number.
 */
export function staysFrom(board: Periods & Pick<BoardSettings, "closes_after" | "keep_periods" | "archived">, now: number) {
  if (!board.keep_periods || board.archived) return null;
  let at = now;
  for (let i = 0; i < board.keep_periods; i++) {
    const start = startOf(board, at);
    if (start === null) return null; // No season is that old.
    at = beginOf(board, start) - 1;
  }
  const [kept, late] = [startOf(board, at), startOf(board, now - board.closes_after * MINUTE - LATE_DAYS * DAY)];
  return kept === null || late === null ? null : kept < late ? kept : late;
}

/** Why a result comes too early or too late for its period or its board, or null when it is on time. */
export function outside(board: BoardSettings, name: string, at: number, now: number): Reason | null {
  const window = windowOf(board);
  if (window) return Math.floor(at / window.size) < Math.floor(now / window.size) - window.back ? "not_recent" : null;
  if (!hasPeriods(board)) return null;
  if (at < beginOf(board, name) - board.opens_before * MINUTE) return "not_open_yet";
  if (at > endOf(board, name) + board.closes_after * MINUTE) return "closed";
  return null;
}
