/**
 * The example of the home page: three boards, and players that we made up. The page is built with it and the browser runs it.
 * A test sends the same results to the real API and compares the answers, so the page cannot claim what the boards do not do.
 */

export { nth } from "../worker/app-object/format";

/** Made-up numbers from 0 to 1. A seed always gives the same ones. */
export const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const next = seeded(7);
/** Scores around a middle, the best one first. Always the same ones. */
const some = (n: number, middle: number, wide: number, max: number) =>
  Array.from({ length: n }, () => Math.max(1, Math.min(max, Math.round(middle + ((next() + next() + next()) / 1.5 - 1) * wide * 1.6)))).sort((a, b) => b - a);

/** The score that the visitor starts with. */
export const START = 64;
export const PLAYER = "a91f";
/** When a round ended. Each one has its own time: a board that keeps the first result looks at it. */
export const played = (round: number) => new Date(Date.UTC(2026, 11, 22, 21, 14, 5) + (round - 1) * 20_000).toISOString().replace(".000", "");
export const BOARDS = [
  { key: "today", title: "Today", rule: "Your best score counts", mode: "best", list: "day", period: "2026-12-22", max: 100, others: some(46, 58, 40, 97) },
  { key: "week", title: "This week", rule: "Every score adds up", mode: "total", list: "week", period: "2026-12-21", max: 500, others: some(72, 205, 190, 468) },
  { key: "first-try", title: "First try", rule: "Only your first score counts", mode: "first", list: "day", period: "2026-12-22", max: 100, others: some(46, 47, 38, 91) },
] as const;
export type Board = (typeof BOARDS)[number];

const best = (sent: number[]) => Math.max(...sent);
const stands = ({ mode }: Board, sent: number[]) => (mode === "best" ? best(sent) : mode === "total" ? sent.reduce((sum, score) => sum + score, 0) : sent[0]!);
export const placeOf = (all: readonly number[], score: number) => 1 + all.filter((other) => other > score).length;

/** What stands on a board after these results, and what became of the last one. */
export function after(board: Board, sent: number[]) {
  const score = stands(board, sent);
  const counted = sent.length === 1 || board.mode === "total" || (board.mode === "best" && sent.at(-1)! > best(sent.slice(0, -1)));
  return { score, place: placeOf(board.others, score), of: board.others.length + 1, result: counted ? "counted" : "kept" };
}

export const words = ({ mode }: Board, { score, result }: ReturnType<typeof after>, sent: number[]) =>
  result === "kept" ? `${score} still counts` : mode === "total" && sent.length > 1 ? `${score} in total` : "counted";

/** A wire has this many places. Players with nearly the same score share one, and stand behind each other. scripts/site.tsx writes a class for each place. */
export const STEPS = 44;
export const stepOf = ({ max }: Board, score: number) => Math.round((Math.min(score, max) / max) * STEPS);

/** Everybody else on a board: with which score, on which place of the wire, and how many stand in front of them. */
export function flock(board: Board) {
  const seen: number[] = [];
  return board.others.map((score) => {
    const step = stepOf(board, score);
    seen[step] = (seen[step] ?? -1) + 1;
    return { score, step, deep: seen[step]! };
  });
}

/** Where a score stands on the wire of its line. */
export const along = (score: number) => `${+(score * 0.94 + 3).toFixed(2)}%`;

/** What the page says about a bad night, in the words of the API. The test sends each of these. */
export const NIGHT = {
  resend: { duplicate: true },
  worse: { score: 41, answer: { today: "kept", week: "counted", "first-try": "kept" } },
  late: { score: 77, occurred_at: "2026-12-22T23:52:00Z", arrives: "2026-12-23T00:20:00Z", answer: { board: "today", period: "2026-12-22", result: "counted" } },
  wrong: { error: "bad_request", issues: [{ field: "", message: 'Unrecognized key: "email"' }] },
} as const;
/** A result counts for the day in its own time stamp for this many days: `wrongTime` in worker/app-object/score.ts. */
export const LATE_DAYS = 7;

/** What a player did, as a part of the same event. */
export const ACTION = `"actions": [{ "name": "puzzle" }]`;

/** Where the egg of the home page's score card stands: further right the better the place is, as worker/card.ts draws it. */
export const cardX = (place: number, of: number) => Math.round(96 + (1008 * (of - place)) / (of - 1));
