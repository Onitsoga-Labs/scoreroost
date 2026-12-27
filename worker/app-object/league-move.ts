import type { LeagueInput } from "../schemas";

/* Who goes up and who goes down. It needs nothing from the Worker, so /leagues of the website asks it too. */

export type Move = "up" | "down" | null;
/** A group with fewer players moves a third of it at most, so that nobody goes up alone. */
const SMALL = 15;

/**
 * What becomes of one score in a group. The same score shares a place, and everybody in a place that goes up goes up.
 * Nobody goes down with the same score as somebody who stays.
 */
export function moveOf(scores: number[], score: number, tier: number, { tiers, up, down }: Pick<LeagueInput, "tiers" | "up" | "down">): Move {
  const most = (n: number) => (scores.length < SMALL ? Math.min(n, Math.floor(scores.length / 3)) : n);
  const higher = scores.filter((other) => other > score).length;
  if (tier < tiers.length && higher < most(up)) return "up";
  if (tier > 1 && scores.length - higher <= most(down)) return "down";
  return null;
}
