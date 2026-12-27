import { levelOf } from "../../worker/app-object/level";

/* The rules that /currencies shows. test/market-currencies.test.ts plays the same on the real engine. */

export type Curve = { first: number; growth: number };
/** What the page starts with, and what a full day of play gives. */
export const CURVE: Curve = { first: 100, growth: 20 };
export const EACH = 10;
export const CAP = 50;
export const SHOWN = 8; // Levels in the picture.

/** Where each of the first levels starts, in points. */
export function startsOf(curve: Curve, levels = SHOWN + 1) {
  const starts = [0];
  while (starts.length < levels) starts.push(levelOf(curve, starts.at(-1)!).next_at!);
  return starts;
}
/** The level of a number of points, as long as it is in the list. */
export const levelIn = (starts: number[], points: number) => starts.filter((start) => start <= points).length;
/** Full days of play from here to there. */
export const daysTo = (points: number, goal: number) => Math.max(0, Math.ceil((goal - points) / CAP));
/** What the page says about a player. */
export function saysOf(curve: Curve, points: number) {
  const starts = startsOf(curve);
  const level = levelIn(starts, points);
  const n = (value: number) => value.toLocaleString("en-US");
  if (level >= SHOWN) return { big: `Level ${SHOWN}${level > SHOWN ? " and up" : ""}`, small: `${n(points)} XP. The levels keep going past this chart.` };
  const days = daysTo(points, starts[SHOWN - 1]!);
  return { big: `Level ${level}`, small: `${n(points)} XP, ${n(starts[level]! - points)} to go. At this pace, level ${SHOWN} is ${n(days)} ${days === 1 ? "day" : "days"} away.` };
}
