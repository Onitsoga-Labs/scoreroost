/** The badges on the wire of /achievements, and how one of them counts. test/market-achievements.test.ts plays the same on the engine. */

export const BADGES = [
  { icon: "puzzle-piece", title: "Puzzler", on: "puzzle_done", press: "Solve a puzzle", many: "puzzles" },
  { icon: "skull", title: "Boss hunter", on: "boss_beaten", press: "Beat a boss", many: "bosses" },
  { icon: "book-open", title: "Bookworm", on: "lesson_done", press: "Finish a lesson", many: "lessons" },
  { icon: "footprints", title: "Wanderer", on: "walk_done", press: "Take a walk", many: "walks" },
  { icon: "treasure-chest", title: "Collector", on: "chest_found", press: "Find a chest", many: "chests" },
  { icon: "crown", title: "Unbeaten", on: "duel_won", press: "Win a duel", many: "duels" },
] as const;
export type Kind = (typeof BADGES)[number];

/** The counts at which each level is reached, by the number of levels. */
export const LADDERS: Record<number, readonly number[]> = { 1: [5], 3: [3, 6, 10], 5: [2, 4, 6, 9, 12] };
export const PAYS = 25;
export const START = { levels: 3, count: 4 };

/** The achievement as a setup holds it. */
export const goalOf = ({ icon, title, on }: Kind, levels: number) => {
  const ladder = LADDERS[levels]!;
  return { key: icon, title, icon, steps: [{ on, count: ladder.at(-1)! }], ...(levels > 1 && { levels: [...ladder] }), gives: [{ currency: "coins", amount: PAYS }] };
};

/** Where a player stands after so many. A count stops at the last level. */
export function standing(levels: number, sent: number) {
  const ladder = LADDERS[levels]!;
  const last = ladder.at(-1)!;
  const count = Math.min(sent, last);
  const level = ladder.filter((at) => count >= at).length;
  return { count, level, of: ladder[Math.min(level, levels - 1)]!, last, coins: level * PAYS, done: level === levels };
}

/** One arc for each level, as dashes on a circle. An arc that is not reached has no length, so it can grow. */
export const arcsOf = (levels: number, level: number) =>
  Array.from({ length: 5 }, (_, i) => {
    const gap = levels < 2 ? 0 : levels * 0.024;
    return { pathLength: levels, strokeDasharray: `${i < level && i < levels ? +(1 - gap).toFixed(3) : 0} ${levels}`, strokeDashoffset: +(-Math.min(i, levels - 1) - gap / 2).toFixed(3) };
  });
