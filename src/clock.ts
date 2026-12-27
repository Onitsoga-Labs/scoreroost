import { DAY, MINUTE, hasPeriods, isDay, windowOf } from "../worker/app-object/day";
import { endOf, startOf } from "../worker/app-object/period";
import type { BoardLine } from "../worker/contract";
import { MOST_AHEAD_DAYS } from "../worker/numbers";

/* What the clock of a test app passes on its way. The engine's own functions say when a period ends. No screen here, so a test reads it too. */


/** The periods of a board that stopped taking results after `from` and until `to`: how many, and the first day of the last one. */
function closedOf(board: BoardLine, from: number, to: number) {
  if (!hasPeriods(board) || board.archived) return null;
  const late = board.closes_after * MINUTE; // For so long after its end a period still takes results.
  if (board.period === "once") {
    const last = startOf(board, from)!;
    const end = endOf(board, last) + late;
    return end > from && end <= to ? { key: board.key, title: board.title, period: "event", times: 1, last, late: board.closes_after } : null;
  }
  let last = "";
  let times = 0;
  let name = startOf(board, from - late) ?? board.season_start!;
  for (let end; (end = endOf(board, name)) + late <= to; name = startOf(board, end)!) {
    times++;
    last = name;
  }
  return times ? { key: board.key, title: board.title, period: board.period, times, last, late: board.closes_after } : null;
}
export const closed = (boards: BoardLine[], from: number, to: number) => boards.flatMap((board) => closedOf(board, from, to) ?? []);

/** The boards of the last 24 hours or 7 days whose list moved on after `from`, and how far back each goes at `to`. A closed one moves on too. */
export const movedOn = (boards: BoardLine[], from: number, to: number) =>
  boards.flatMap((board) => {
    const window = windowOf(board);
    if (!window) return [];
    const sinceAt = (at: number) => (Math.floor(at / window.size) - window.back) * window.size;
    return sinceAt(to) > sinceAt(from) ? { key: board.key, title: board.title, since: sinceAt(to) } : [];
  });

/** "1 minute", "90 minutes" or "2 hours": whole hours are said as hours. */
export function lasts(minutes: number) {
  const [many, unit] = minutes % 60 ? [minutes, "minute"] : [minutes / 60, "hour"];
  return `${many.toLocaleString("en")} ${unit}${many === 1 ? "" : "s"}`;
}

/** Why a period closed this long after its end: it still takes results for so long. Empty when it closes at its end. */
export const lateWords = (period: string, minutes: number) => (minutes ? `Each ${period} takes results for ${lasts(minutes)} after it ends.` : "");

/** How many midnights and Mondays, by UTC, came after `from` and until `to`. */
export const ended = (from: number, to: number) => ({
  days: Math.floor(to / DAY) - Math.floor(from / DAY),
  weeks: Math.floor((Math.floor(to / DAY) + 3) / 7) - Math.floor((Math.floor(from / DAY) + 3) / 7), // Day 0 was a Thursday.
});

/** The whole weeks from this one on, from Monday, by UTC. */
export function weeksFrom(now: number, weeks: number) {
  const today = Math.floor(now / DAY);
  const monday = today - ((today + 3) % 7);
  return Array.from({ length: weeks * 7 }, (_, i) => (monday + i) * DAY);
}

/** How many minutes until a day begins, by UTC, or what is wrong with that day. `now` is the time in the app, and `real` is ours. */
export function until(day: string, now: number, real: number): { minutes: number } | { wrong: string } {
  const at = Date.parse(day);
  if (!isDay(day)) return { wrong: "Write the date as year, month and day, such as 2027-01-31." };
  if (at <= now) return { wrong: "The clock goes forward only. Choose a later day." };
  const minutes = Math.ceil((at - now) / MINUTE);
  return now + minutes * MINUTE - real > MOST_AHEAD_DAYS * DAY ? { wrong: `The clock can be ${MOST_AHEAD_DAYS} days ahead at most.` } : { minutes };
}
