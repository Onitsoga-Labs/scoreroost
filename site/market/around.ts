import { seeded } from "../demo";
import { nameOf } from "../home/people";

/* The board of /leaderboards: 119 made-up players and the visitor, and what a read says about one player. test/market-boards.test.ts holds it against the engine. */

export const MOST = 200; // The best score of the game on this page.
export const START = 118;
const next = seeded(29);
export type Other = { i: number; who: string; score: number; country: string };
/** The best one first, as they stand on the board. Every twelfth one is from Portugal. */
export const OTHERS: Other[] = Array.from({ length: 119 }, () => Math.round(Math.max(3, Math.min(MOST - 4, 104 + ((next() + next() + next()) / 1.5 - 1) * 118))))
  .sort((a, b) => b - a)
  .map((score, i) => ({ i, who: nameOf(i + 330), score, country: i % 12 === 5 ? "PT" : "DE" }));
export const FRIENDS = [14, 47, 66, 92];

/** The places of `all` with somebody who has `score`. Equal scores share a place, and the visitor stands behind those who were there first. */
export function around(score: number, all: Other[] = OTHERS) {
  const above = all.filter((one) => one.score > score).length;
  const same = all.filter((one) => one.score === score).length;
  const of = all.length + 1;
  const lines = all.map(({ i, who, score: own }) => ({ i, who, score: own, me: false, place: 1 + all.filter((one) => one.score > own).length + Number(score > own) }));
  lines.splice(above + same, 0, { i: -1, who: "You", score, me: true, place: above + 1 });
  const mine = above + same;
  // With 19 players or fewer the read has everybody. With more it has the top three, two above, the player and two below.
  const list = of <= 19 ? lines : lines.filter((_, at) => at < 3 || Math.abs(at - mine) < 3);
  return { place: above + 1, of, better: Math.floor((100 * (all.length - above - same)) / of), list, gap: of > 19 && mine > 5 ? 3 : 0 };
}
/** The same score among everybody, in one country and among friends. */
export const CIRCLES = [
  { key: "all", who: "overall", all: OTHERS },
  { key: "country", who: "in Portugal", all: OTHERS.filter(({ country }) => country === "PT") },
  { key: "friends", who: "friends", all: OTHERS.filter(({ i }) => FRIENDS.includes(i)) },
];

/** In which row each egg stands, when an egg next to it would hide it. `at` is where they stand, from the right to the left. */
export function rowsOf(at: number[], wide: number) {
  const ends: number[] = [];
  return at.map((x) => {
    let row = ends.findIndex((end) => end - x >= wide);
    if (row < 0) row = ends.length;
    ends[row] = x;
    return row;
  });
}

/** Five results of one player, in the order in which they were played, and what a board of each kind keeps. */
export const RESULTS = [64, 88, 41, 79, 72];
export type Mode = "first" | "best" | "latest" | "total";
export function kept(mode: Mode) {
  const at = { first: [0], best: [RESULTS.indexOf(Math.max(...RESULTS))], latest: [RESULTS.length - 1], total: RESULTS.map((_, i) => i) }[mode];
  return { at, score: at.reduce((sum, i) => sum + RESULTS[i]!, 0) };
}

/** Ten players of a finished week, the seconds of the first three, and what the places pay. */
export const WEEK = [96, 96, 96, 91, 88, 84, 83, 79, 75, 70];
export const SECONDS = [41, 44, 52];
export const PRIZES = [
  { to: 1, currency: "coins", amount: 100 },
  { to: 3, currency: "coins", amount: 50 },
  { to: 10, currency: "coins", amount: 10 },
];
export const paid = (score: number) => {
  const place = 1 + WEEK.filter((other) => other > score).length;
  return { place, amount: PRIZES.find(({ to }) => place <= to)!.amount };
};

/** The lists of one December, as days from the 1st. `open` is the one that takes a result of the 22nd, and `name` is what the API calls it. */
const DAYS = 31;
const every = (from: number, step: number) => Array.from({ length: Math.ceil((DAYS - from) / step) }, (_, i) => [from + i * step, from + (i + 1) * step] as [number, number]);
export const PERIODS: { period: "day" | "week" | "month" | "season" | "once" | "all"; more: object; says: string; lists: [number, number][]; name: string }[] = [
  { period: "day", more: {}, says: "Resets at midnight UTC", lists: every(0, 1), name: "2026-12-22" },
  { period: "week", more: {}, says: "Resets every Monday", lists: every(-1, 7), name: "2026-12-21" },
  { period: "month", more: {}, says: "Resets on the 1st", lists: [[0, 31]], name: "2026-12-01" },
  { period: "season", more: { season_start: "2026-12-05", season_days: 14 }, says: "Any length from 7 to 366 days, here 14", lists: every(4, 14), name: "2026-12-19" },
  { period: "once", more: { starts: "2026-12-18T12:00:00.000Z", ends: "2026-12-27T18:00:00.000Z" }, says: "For an event, with a start and an end you choose", lists: [[17.5, 26.75]], name: "2026-12-18" },
  { period: "all", more: {}, says: "Never resets", lists: [[-6, 37]], name: "" },
];
