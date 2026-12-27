import { seeded } from "../demo";
import { nameOf } from "../home/people";
import { PERIOD, type Said } from "./cards";
import { runOf } from "../streak";

/*
 * The daily puzzle of /daily-puzzles: its stars, the made-up players of the day, and what the boards and the streak make of a try.
 * test/market-daily-puzzles.test.ts sends the same tries to the real API and compares the whole answer.
 */

/** Eight stars, in the order of their numbers. x and y are percent of the sky. Joined, they are a swallow. */
export const STARS: [number: number, x: number, y: number][] = [
  [7, 93, 25],
  [12, 78, 12],
  [19, 57, 33],
  [26, 29, 8],
  [31, 36, 50],
  [44, 6, 70],
  [58, 45, 84],
  [63, 75, 53],
];
/** The order in which the page has them, so that the keyboard has to search too. */
export const MIXED = [4, 1, 6, 3, 0, 5, 2, 7];

const next = seeded(11);
/** The times of the others in tenths of a second, the fastest first. */
export const TIMES = Array.from({ length: 40 }, () => Math.round(53 * Math.exp(next() ** 1.15 * 2.1))).sort((a, b) => a - b);
/** What the others have after Monday and Tuesday. */
export const WEEK = Array.from({ length: 58 }, () => 24 + Math.round(next() ** 0.6 * 160)).sort((a, b) => b - a);
/** What this player got on Monday. */
export const MONDAY = 88;
export const leader = nameOf(41);

/** What this game gives for a time: 100 points, less one for each second, and 10 at least. */
export const pointsOf = (tenths: number) => Math.max(10, 100 - Math.floor(tenths / 10));
/** 94 tenths are 0:09.4, as the board shows them. */
export const clock = (tenths: number) => `${Math.floor(tenths / 600)}:${`${Math.floor(tenths / 10) % 60}`.padStart(2, "0")}.${tenths % 10}`;

/** Where a time stands on the wire: 45 seconds at the left end, four seconds at the right one, and half the time is always the same step. */
export const along = (tenths: number) => Math.min(1, Math.max(0, Math.log(450 / tenths) / Math.log(450 / 40)));

/** The last eight days of this player. Friday is missing, and the last one is today, a Tuesday. */
export const DAYS = ["Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Mon", "Today"];
const PLAYED = [true, true, true, false, true, true, true];
export const streakOf = (done: boolean) => runOf([...PLAYED, done]);

/** What stands after these tries. The board keeps the first. The game sends points for the week with the first try only. */
export function after(tries: number[]) {
  const time = tries[0]!;
  const week = MONDAY + pointsOf(time);
  return { time, place: 1 + TIMES.filter((other) => other < time).length, of: TIMES.length + 1, week, weekPlace: 1 + WEEK.filter((other) => other > week).length, weekOf: WEEK.length + 1, result: tries.length > 1 ? "kept" : "counted" };
}

export const PLAYER = "a91f";
export const TODAY = "2026-12-22";
export const at = (tries: number) => `${TODAY}T21:${13 + tries}:05Z`;
export const requestOf = (tries: number[]) => ({
  player: PLAYER,
  occurred_at: at(tries.length),
  utc_offset: 60,
  scores: [{ board: "daily", score: tries.at(-1)! }, ...(tries.length > 1 ? [] : [{ board: "week", score: pointsOf(tries[0]!) }])],
  actions: [{ name: "puzzle_done" }],
  places: true,
});
export function answerOf(tries: number[]) {
  const { place, of, weekPlace, weekOf, result } = after(tries);
  const { run, best, freezes, state } = streakOf(true);
  return {
    duplicate: false,
    scores: [{ board: "daily", period: TODAY, result, place, of }, ...(tries.length > 1 ? [] : [{ board: "week", period: "2026-12-21", result: "counted", place: weekPlace, of: weekOf }])],
    streaks: [{ streak: "days", run, best, freezes, state }],
    points: [],
    goals: [],
  };
}

const flat = (value: object) => JSON.stringify(value).replace(/([:,])(?=["\d[{])/g, "$1 ").replace(/^\{/, "{ ").replace(/\}$/, " }");
/** The two as code, with what changes between ** marks. */
export const requestIn = (tries: number[]) => {
  const { scores, actions, ...rest } = requestOf(tries);
  return `POST /v1/events\nIdempotency-Key: ${TODAY}-try-${tries.length}\n\n{\n  "player": "${rest.player}",\n  "occurred_at": "${rest.occurred_at}",\n  "utc_offset": ${rest.utc_offset},\n  "scores": [\n${scores.map((one) => `    ${flat(one).replace(/\d+(?= \}$)/, "**$&**")}`).join(",\n")}\n  ],\n  "actions": [${flat(actions[0]!)}],\n  "places": true\n}`;
};
export const answerIn = (tries: number[]) => {
  const { scores, streaks } = answerOf(tries);
  return `{\n  "duplicate": false,\n  "scores": [\n${scores.map((one) => `    ${flat(one).replace(/"(counted|kept)"/, '**"$1"**')}`).join(",\n")}\n  ],\n  "streaks": [\n    ${flat(streaks[0]!).replace(/"run": \d+/, "**$&**")}\n  ],\n  "points": [],\n  "goals": []\n}`;
};
/** The numbers of the picture before anybody plays. */
export const EXAMPLE = 94;

/** What the score card of this player says. */
export const cardSays = ({ place, of, time }: ReturnType<typeof after>): Said => ({ title: "Today's puzzle", period: PERIOD, place, of, score: clock(time), name: "Swift Oriole 96" });
