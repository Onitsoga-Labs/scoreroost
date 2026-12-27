/* The rules that /leagues shows. test/market-leagues.test.ts compares them with the real ones. */

import { nth } from "../../worker/app-object/format";
import { moveOf } from "../../worker/app-object/league-move";

export const TIERS = ["Bronze", "Silver", "Gold", "Sapphire", "Diamond"];
/** The wins of a full group beside the visitor, best first. */
const GROUP = [24, 22, 21, 19, 18, 17, 15, 15, 14, 13, 13, 12, 11, 10, 10, 9, 8, 8, 7, 7, 6, 5, 5, 4, 3, 3, 2, 1, 1];
export const UP = 5;
export const DOWN = 5;
export const BEGIN = { tier: 2, size: 30, score: 16 };

/** What becomes of one score in a group: 1 up, -1 down, 0 stays. `tier` counts from 1. */
const moveIn = (scores: number[], score: number, tier: number) => {
  const move = moveOf(scores, score, tier, { tiers: TIERS, up: UP, down: DOWN });
  return move === "up" ? 1 : move === "down" ? -1 : 0;
};
const PACE = [0.6, 1, 1.2, 1.4, 1.6]; // Higher tiers win more.
/** The wins of the others in a group of this size, best first. */
export const rivals = (size: number, tier: number) =>
  Array.from({ length: size - 1 }, (_, i) => Math.max(1, Math.round(GROUP[Math.round((i * (GROUP.length - 1)) / (size - 2))]! * PACE[tier - 1]!)));

export type Night = typeof BEGIN;
/** Everybody in the group from the last to the first, with their place and where they go. `who` is -1 for the visitor. */
export function group({ tier, size, score }: Night) {
  const all = [...rivals(size, tier).map((score, who) => ({ who, score })), { who: -1, score }];
  const scores = all.map((one) => one.score);
  return all
    .sort((a, b) => a.score - b.score || b.who - a.who)
    .map((one) => ({ ...one, place: 1 + scores.filter((other) => other > one.score).length, move: moveIn(scores, one.score, tier) }));
}
export const counts = (of: ReturnType<typeof group>) => ({ up: of.filter(({ move }) => move > 0).length, down: of.filter(({ move }) => move < 0).length });

/** How many more wins take the visitor up. Null when nothing does. */
export function winsToUp(night: Night, most: number) {
  for (let score = night.score + 1; score <= most; score++) if (group({ ...night, score }).find(({ who }) => who < 0)!.move > 0) return score - night.score;
  return null;
}
export const MOST_WINS = 40;
/** What the page says to the visitor: before the week ends, and after. */
export function saysOf(night: Night, ended: boolean) {
  const mine = group(night).find(({ who }) => who < 0)!;
  const [here, there] = [TIERS[night.tier - 1]!, TIERS[night.tier - 1 + mine.move]!];
  if (ended)
    return {
      big: mine.move > 0 ? `Up to ${there}` : mine.move < 0 ? `Down to ${there}` : `Another week in ${here}`,
      small: `You finished ${nth(mine.place)} of ${night.size} with ${night.score} ${night.score === 1 ? "win" : "wins"}.`,
    };
  const more = winsToUp(night, MOST_WINS);
  const small =
    mine.move > 0 ? `If the week ended now, you'd move up to ${there}.` : mine.move < 0 ? `If the week ended now, you'd drop to ${there}.` : night.tier === TIERS.length ? `${here} is the top tier. Stay out of the bottom places to keep it.` : more ? `You'd stay in ${here}. ${more} more ${more === 1 ? "win" : "wins"} would move you up.` : `You'd stay in ${here}.`;
  return { big: `${nth(mine.place)} of ${night.size}`, small };
}

/** The setup of the page, and the message that a move sends. */
export const LEAGUE = { key: "weekly", title: "Weekly league", on: "match_won", tiers: TIERS };
export const MOVED = { type: "league.moved", created_at: "2026-12-29T18:20:00.000Z", data: { league: "weekly", title: "Weekly league", player: "u_1001", from: 2, to: 3 } };

/** A team's week: who does what, and what the team has after it. */
export const TEAM = [
  { does: "Three members earn points", parts: [40, 25, 10], has: 75 },
  { does: "The member with 40 leaves", parts: [40, 25, 10], has: 75 },
  { does: "A player with 900 points of their own joins", parts: [40, 25, 10], has: 75 },
  { does: "The new member earns 15", parts: [40, 25, 10, 15], has: 90 },
];
