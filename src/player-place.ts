import { DAY, windowOf } from "../worker/app-object/day";
import { endOf, startOf } from "../worker/app-object/period";
import type { BoardLine, PlayerInfo } from "../worker/contract";

/* Where a player stands, worked out from what the server says. Without a page, so that a test can ask it: test/player-place.test.ts. */

export type Entry = PlayerInfo["entries"][number];
/** The time that a board counts whose list moves on, or nothing for every other board. */
export const windowWords = (board: { period: string } | undefined) => board && windowOf(board) && { last_24_hours: "last 24 hours", last_7_days: "last 7 days" }[board.period];
/** The period of an entry in words, or whose list it is on. Only a board without periods has none to name. */
export const periodWords = (board: { period: string } | undefined, period: string | null, creation?: string, version?: number) => (creation && `creation ${creation}, version ${version}`) ?? period ?? windowWords(board) ?? "all time";
/** What else goes with a score that is removed, or the player's next one would take its place. */
export const goesToo = (board: { period: string } | undefined) => (windowWords(board) ? ` All other scores that the player has there from the ${windowWords(board)} go too.` : "");
/** The page with the list that an entry is on. */
export const listAt = (app: string, { board, creation }: Pick<Entry, "board" | "creation">) => `/app/${app}/boards/${board}${creation ? `?creation=${creation}` : ""}`;
type Rules = Pick<BoardLine, "key" | "period" | "season_start" | "season_days" | "starts" | "ends" | "one_period" | "archived">;

/** Whether an entry is on the list that its board shows at this moment. With one entry in all, a player of the period before is still in the game. */
function isNow(board: Rules | undefined, period: string | null, now: number) {
  if (!board || board.archived) return false;
  if (period === null) return true;
  const present = startOf(board, now);
  if (present === null) return false; // Before the first season.
  return period >= present || (board.one_period && endOf(board, period) >= Date.parse(present));
}

/** The entries of now, one for each board and `most` in all, and all the others. The server gives the newest first. */
export function splitEntries(entries: Entry[], boards: Rules[], now: number, most = 6) {
  const current: Entry[] = [];
  for (const entry of entries) {
    if (current.length === most) break;
    const board = boards.find(({ key }) => key === entry.board);
    if (isNow(board, entry.period, now) && !current.some((one) => one.board === entry.board && one.creation === entry.creation)) current.push(entry);
  }
  return { current, others: entries.filter((entry) => !current.includes(entry)) };
}

/** A moment as a person types it, in UTC and to the minute: "2027-01-31 14:00". */
export const toMinute = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
/** The same the other way, or nothing when it is no such day or time. */
export function momentIn(text: string) {
  const typed = text.trim();
  const at = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(typed) ? Date.parse(`${typed.replace(" ", "T")}Z`) : NaN;
  return Number.isNaN(at) || toMinute(at) !== typed ? undefined : at; // 30 February would become a day in March.
}

/** The days, or weeks, between the last one that counted and this one, which starts as late as the streak says. While the run stands, each was covered by a freeze or was a day off. */
export const covered = ({ last, every, state, run, day_starts = 0 }: { last: string | null; every: "day" | "week"; state: string; run: number; day_starts?: number }, now: number) =>
  state === "open" && run > 0 && last !== null ? Math.max(0, Math.floor((now - day_starts * 60_000 - Date.parse(last)) / (every === "week" ? 7 * DAY : DAY)) - 1) : 0;

/** A stretch of time, for "in the last ...". Rounded down, so that it never says more than there is. */
export function lasting(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  const [n, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1440), "day"];
  return n < 1 ? "few seconds" : n === 1 ? unit : `${n} ${unit}s`;
}

export type Changed = { duplicate: boolean; amount?: number; balance?: number; level?: number | null; value?: number };
/**
 * The amount that takes a change of points back: the opposite of what did change, because taking stops at 0. 0 is no way back:
 * nothing moved, or a level was reached, and your server heard of it already. A level that was lost comes back in silence.
 */
export const backOf = ({ amount = 0, level: now }: Changed, before?: number | null) => ((now ?? 0) > (before ?? now ?? 0) ? 0 : -amount || 0);

/** The address of one team. Its id stands after the #, which a browser never sends. */
export const teamAt = (app: string, team: string) => `/app/${app}/players/teams#${encodeURIComponent(team)}`;
