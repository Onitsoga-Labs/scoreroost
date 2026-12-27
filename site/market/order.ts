/* The rounds of one evening on /why, and what they come to in two places. A test sends them to the real API in many orders and compares. */

/** `key` is the one that the event was sent with. Round 3 is in the list twice, because the request timed out and was sent again. */
export const ROUNDS = [
  { key: "round-1", at: "21:14", score: 64 },
  { key: "round-2", at: "21:20", score: 41 },
  { key: "round-3", at: "21:31", score: 88 },
  { key: "round-3", at: "21:31", score: 88 },
  { key: "round-4", at: "21:47", score: 72 },
  { key: "round-5", at: "22:05", score: 90 },
] as const;
/** How they stand on the page before anybody mixes them, by their places in ROUNDS. */
export const MIXED = [2, 0, 4, 3, 5, 1];

const sum = (scores: number[]) => scores.reduce((all, score) => all + score, 0);
export type Came = readonly number[];
/** A table with one row for each request, and the order in which the rows came. */
export function rows(came: Came) {
  const scores = came.map((i) => ROUNDS[i]!.score);
  return { first: scores[0]!, best: Math.max(...scores), total: sum(scores) };
}
/** Three boards: `first`, `best` and `total`. */
export function boards(came: Came) {
  const once = came.map((i) => ROUNDS[i]!).filter((round, i, all) => all.findIndex(({ key }) => key === round.key) === i);
  const scores = once.toSorted((a, b) => a.at.localeCompare(b.at)).map(({ score }) => score);
  return { first: scores[0]!, best: Math.max(...scores), total: sum(scores) };
}
