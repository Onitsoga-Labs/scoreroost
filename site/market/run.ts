/**
 * The rule of a daily streak with days off, for the wire on /streaks. The engine's own code brings its storage with it, so this is a short copy.
 * test/market-streaks.test.ts holds it against the engine for every pattern of the 14 days.
 */
export const FREEZES = { start: 1, max: 2, earn_every: 7 };
export const WEEKEND = [6, 7]; // Monday is 1.

export type Is = "played" | "earned" | "freeze" | "off" | "ended" | "missed" | "today";
export type Run = ReturnType<typeof runOf>;

/** The two weeks of a made-up player. The last day is today. */
export const FIRST = "2026-12-09"; // A Wednesday.
export const PLAYED = [1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1].map(Boolean);
export const dayOf = (i: number) => new Date(Date.parse(FIRST) + i * 86_400_000);
export const weekdayOf = (i: number) => ((i + 2) % 7) + 1;

/** One entry for each day. `off` holds the weekdays that need no action. */
export function runOf(played: readonly boolean[], off: readonly number[] = []) {
  let [run, best, freezes, last] = [0, 0, FREEZES.start, -1];
  const today = played.length - 1;
  const days = played.map((yes, i): { run: number; is: Is } => {
    if (yes) {
      best = Math.max(best, ++run);
      last = i;
      const earned = run % FREEZES.earn_every === 0 && freezes < FREEZES.max;
      if (earned) freezes++;
      return { run, is: earned ? "earned" : "played" };
    }
    if (i === today) return { run, is: "today" }; // It is not over yet.
    if (off.includes(weekdayOf(i))) return { run, is: "off" };
    if (!run) return { run, is: "missed" };
    if (freezes) {
      freezes--;
      return { run, is: "freeze" };
    }
    run = 0;
    return { run, is: "ended" };
  });
  const state = last === today ? "done_today" : run || last < 0 ? "open" : "broken";
  return { days, run, best, freezes, last, state };
}

/** What stands under each day. */
export const SAYS: Record<Is, string> = { played: "Played", earned: "+1 freeze", freeze: "Freeze", off: "Day off", ended: "Broken", missed: "Missed", today: "Not yet" };
export const left = (freezes: number) => ["No freezes left", "One freeze left", "Two freezes left"][freezes]!;
/** The streak in words. */
export function tell({ days, run, best, freezes, state }: Run) {
  if (state === "broken") return `The streak is broken. The best was ${best}, and the next day played starts a new one.`;
  if (!run) return "No streak yet. Add a day to start one.";
  const used = days.slice(days.findLastIndex(({ is }) => is === "ended") + 1).filter(({ is }) => is === "freeze").length;
  return [
    `${run}-day streak.`,
    best > run ? `The best was ${best}.` : "",
    used ? `${used === 1 ? "One missed day" : `${["", "", "Two", "Three"][used]} missed days`} ${used > 1 ? "each " : ""}used a freeze.` : "",
    `${left(freezes)}${state === "open" ? ", and today isn't done yet" : ""}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
