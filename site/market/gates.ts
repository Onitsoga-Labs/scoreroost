import { nameOf } from "../home/people";

/* The rules of /fair-play: what a fake score meets, and who sees a hidden player. test/market-fair.test.ts holds both against the engine. */

export const BOARD = { key: "arcade", title: "Arcade", mode: "best", most: 500, run_code: true, least_seconds: 20, most_each_second: 10 } as const;
export type Sent = { score: number; seconds: number; code: boolean };
export const FIRST: Sent = { score: 480, seconds: 40, code: true };
/** A fake score with believable numbers. */
export const CLEVER: Sent = { score: 450, seconds: 60, code: true };
/** What is on the wire, in the order in which the board looks. */
export const GATES = [
  { name: "Max score", says: "500" },
  { name: "Run code", says: "one per round" },
  { name: "Min time", says: "20 seconds" },
  { name: "Max rate", says: "10 a second" },
];
type Reason = "out_of_range" | "run_missing" | "too_fast";
/** The first gate that refuses it, and why. Null when it gets through. */
export function stopped({ score, seconds, code }: Sent): { gate: number; reason: Reason } | null {
  if (score > BOARD.most) return { gate: 0, reason: "out_of_range" };
  if (!code) return { gate: 1, reason: "run_missing" };
  if (seconds < BOARD.least_seconds) return { gate: 2, reason: "too_fast" };
  if (score > BOARD.most_each_second * seconds) return { gate: 3, reason: "too_fast" };
  return null;
}
export const answer = (sent: Sent) => {
  const no = stopped(sent);
  return { board: BOARD.key, period: "", ...(no ? { result: "refused", reason: no.reason } : { result: "counted" }) };
};
export const secondsOf = (n: number) => `${n} ${n === 1 ? "second" : "seconds"}`;
/** One sentence about it, with its numbers. */
export function why(sent: Sent) {
  const { score, seconds } = sent;
  return [
    `The maximum score is 500, and this one says ${score}.`,
    "There's no run code, so the board can't tell when the round started.",
    `The round took ${secondsOf(seconds)}, and the minimum is 20.`,
    `${score} points in ${seconds} seconds is ${+(score / seconds).toFixed(1)} a second. The limit is 10.`,
    `${score} points in ${seconds} seconds could be a good round, so the board counts it, real or fake.`,
  ][stopped(sent)?.gate ?? 4]!;
}

export type Level = "nobody" | "public" | "everyone";
/** Eight players, the best one first. `CHEAT` is the one who gets hidden. */
export const PLAYERS = [310, 292, 288, 251, 240, 222, 197, 164].map((score, i) => ({ i, who: nameOf(i + 400), score }));
export const CHEAT = 2;
const places = (all: typeof PLAYERS) => ({ of: all.length, list: all.map(({ i }, at) => ({ i, place: at + 1 })) });
/** What a public list shows, and what the hidden player gets when they look. */
export function seen(level: Level) {
  const everybody = level === "everyone" ? places(PLAYERS.filter(({ i }) => i !== CHEAT)) : places(PLAYERS);
  return { everybody: { ...everybody, list: everybody.list.filter(({ i }) => level === "nobody" || i !== CHEAT) }, self: places(PLAYERS) };
}
