import { many } from "../worker/app-object/format";
import { type Run, runOf } from "./market/run";

/* The streak of the try-out in the docs. Its rule is the one of /streaks, and a test holds it against the engine for every pattern of 14 days. */
export { FREEZES, runOf } from "./market/run";
export type Day = Run["days"][number];

/** The two weeks of the made-up player, up to the day of the examples. */
export const FIRST_DAY = "2026-12-09";
export const PLAYED = [1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0, 1].map(Boolean);
export const dateOf = (day: number) => new Date(Date.parse(FIRST_DAY) + day * 86_400_000).toISOString().slice(0, 10);

/** What each day says under its date. */
export const SAYS: Record<Day["is"], string> = { played: "Played", earned: "+1 freeze", freeze: "Freeze", off: "Day off", ended: "Streak ends", missed: "Missed", today: "Open" };
/** The streak in a sentence or two. */
export function inWords({ days, run, best, freezes, state }: ReturnType<typeof runOf>) {
  if (state === "broken") return `The streak ended. The best is still ${many(best, "day")}, and the next day played starts a new streak at 1.`;
  if (!run) return "No streak yet. Mark a day as played to start one.";
  const covered = days.slice(days.findLastIndex(({ is }) => is === "ended") + 1).filter(({ is }) => is === "freeze").length;
  const left = freezes ? `${many(freezes, "freeze")} left` : "No freezes left";
  return `${many(run, "day")} in a row${covered ? `, with ${many(covered, "missed day")} covered by ${covered === 1 ? "a freeze" : "freezes"}` : ""}. ${left}${state === "open" ? ", and today is still open" : ""}.`;
}
/** The streak as an answer of the API has it. */
export const answerOf = ({ run, best, freezes, last, state }: ReturnType<typeof runOf>) =>
  JSON.stringify({ streak: "puzzle-days", title: "Days in a row", every: "day", run, best, freezes, last: last < 0 ? null : dateOf(last), state }, null, 2);
/** The classes of one day: its run, and those of the days beside it, so that its piece of wire meets theirs. */
export const classOf = (days: Day[], i: number) =>
  `day r${days[i]!.run} p${(days[i - 1] ?? days[i]!).run} f${(days[i + 1] ?? days[i]!).run}${/played|earned/.test(days[i]!.is) ? " on" : ""}`;
