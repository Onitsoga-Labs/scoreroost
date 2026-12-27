/** What people read for a goal. Small and without the list of drawings: the pages, the embed and the docs share it. */

type Named = { resets?: string; starts?: unknown; ends?: unknown; for: string };

/** One that starts again or has dates is a quest. */
export const isQuest = ({ resets = "never", starts = null, ends = null }: Omit<Named, "for">) => resets !== "never" || starts !== null || ends !== null;
export const goalKind = (goal: Named) => `${{ everyone: "shared ", team: "team " }[goal.for] ?? ""}${isQuest(goal) ? "quest" : "achievement"}`;

/**
 * The ring of a badge, as dashes on a circle whose `pathLength` is the number of levels: one arc for each, with a gap between two.
 * `all` is every arc and `lit` those of the levels that the player has. One level is a whole ring. `from` puts half a gap at each side of the top.
 */
export function ringOf(levels: number, level: number) {
  const n = (value: number) => `${+value.toFixed(3)}`;
  const gap = levels < 2 ? 0 : levels * 0.024;
  const arc = `${n(1 - gap)} ${n(gap)}`;
  return { all: arc, lit: level < 1 ? null : [...Array<string>(level - 1).fill(arc), `${n(1 - gap)} ${n(levels - level + gap)}`].join(" "), from: n(-gap / 2) };
}
