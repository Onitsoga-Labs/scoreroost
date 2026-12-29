import { isDay } from "../../worker/app-object/day";

/* What the desk works out from the numbers it gets: a normal day, the quiet days, and how much of a budget is used. */

type Day = { day: string; events: number; refused: number; apps?: number; errors?: number; sign_ups?: number; players?: number };

/** A day on which nothing happened. It is one short line. */
export const quiet = (day: Day) => !day.events && !day.refused && !day.apps && !day.errors && !day.sign_ups && !day.players;

/** The middle value of the earlier days that had something: what a normal day looks like. Undefined before there is one. */
export function normal<T extends Day>(days: T[], value: (day: T) => number) {
  const values = days.filter((day) => !quiet(day)).map(value).sort((a, b) => a - b);
  const half = values.length >> 1;
  if (!values.length) return undefined;
  return values.length % 2 ? values[half]! : (values[half - 1]! + values[half]!) / 2;
}

/** The days, newest first, with each run of quiet days as one line. */
export function dayLines<T extends Day>(days: T[]) {
  const lines: ({ day: T } | { from: string; to: string })[] = [];
  for (const day of [...days].sort((a, b) => b.day.localeCompare(a.day))) {
    const last = lines.at(-1);
    if (!quiet(day)) lines.push({ day });
    else if (last && "from" in last) last.from = day.day;
    else lines.push({ from: day.day, to: day.day });
  }
  return lines;
}

/** What the state of a job says. Without a run on record it is not on time: it has not run. */
export const jobState = ({ late, runs }: { late: boolean; runs: { ok?: boolean | null }[] }) =>
  runs[0]?.ok === false ? (["bad", late ? "failed last time, and late" : "failed last time"] as const) : late ? (["warn", "late"] as const) : runs.length ? (["good", "on time"] as const) : (["none", "has not run yet"] as const);

/** How much of what an app may write today is gone, from 0 to 1, by the lowest of its limits. */
export const usedOf = ({ used }: { used: number | null }) => (used ?? 0) / 100;

/** What the state of a studio says. A stop comes first: then nothing else of it counts. */
export const studioState = ({ state, frozen }: { state: string; frozen: boolean }) =>
  frozen ? (["bad", "stopped"] as const) : state === "active" ? (["good", "open"] as const) : state === "closing" ? (["warn", "closing"] as const) : (["wait", "being deleted"] as const);

const FORM = "Write the day as year, month and day, such as 2027-01-31.";
/** What is wrong with the last day of the service, or nothing. `first`: the earliest one, and `set`: the day that is set already. */
export function wrongLastDay(text: string, first: string, set: string | null) {
  const day = text.trim();
  if (!day) return undefined;
  if (!isDay(day)) return FORM;
  if (day > "2099-12-31") return "Choose no day after 2099.";
  return set === null ? (day < first ? `The first day that you can pick is ${first}.` : undefined) : day <= set ? `Choose a day after ${set}.` : undefined;
}
