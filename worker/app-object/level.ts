import type { CurrencyInput } from "../schemas";

/** The level that a number of points is, and where the next one starts. Both null without levels. */
export function levelOf(levels: CurrencyInput["levels"], points: number): { level: number | null; next_at: number | null } {
  if (!levels) return { level: null, next_at: null };
  if ("steps" in levels) {
    const level = 1 + levels.steps.filter((step) => step <= points).length;
    return { level, next_at: levels.steps[level - 1] ?? null };
  }
  const { first, growth } = levels;
  if (!growth) {
    const level = 1 + Math.floor(points / first);
    return { level, next_at: level * first };
  }
  let level = 1;
  let step = first;
  let next = first;
  // Each step is larger than the one before, so this ends soon: 3,000 turns at most.
  while (next <= points) {
    level++;
    step *= 1 + growth / 100;
    next += Math.round(step);
  }
  return { level, next_at: next };
}
