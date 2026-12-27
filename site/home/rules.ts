import { DAY } from "../../worker/app-object/day";
import { many, nth } from "../../worker/app-object/format";
import { levelOf as realLevel } from "../../worker/app-object/level";
import { startsOf } from "../market/levels";

/**
 * One made-up player, and what else counts their actions: a streak with freezes, points with levels and a daily limit, a daily goal,
 * a weekly league, energy, and webhooks. test/home.test.ts does the same things with the real engine and compares every line.
 */

/** What the player did, or a day that passes. */
export type Move = "puzzle" | "hint" | "day";
export const HINT = 15; // What a hint costs.
export const DAILY = 50; // The most points in a day from puzzles.
export const LEVELS = { first: 100, growth: 20 };
export const TIERS = ["Bronze", "Silver", "Gold"];
/** The puzzles of this week, for the 29 others of the group. */
export const GROUP = [24, 22, 21, 19, 18, 18, 16, 15, 14, 13, 13, 12, 11, 10, 10, 9, 8, 8, 7, 7, 6, 5, 5, 4, 3, 3, 2, 1, 1];
const NEXT_GROUP = GROUP.map((count) => Math.max(1, Math.floor(count / 8)));
const START = Date.UTC(2026, 11, 22); // A Tuesday.

/** The level, and the points at which it starts and ends. */
export function levelOf(points: number) {
  const { level, next_at } = realLevel(LEVELS, points);
  return { level: level!, from: startsOf(LEVELS, level!).at(-1)!, next: next_at! };
}

type Kind = "done" | "frozen" | "missed" | "";
export const fresh = () => ({
  day: 0,
  days: ["done", "done", "done", "frozen", "done", "done", "done", ""] as Kind[], // The last one is today.
  run: 6,
  freezes: 1,
  xp: 345,
  top: 345, // The most they ever had. A level is told once.
  today: 0,
  quest: 0,
  coins: 40,
  wins: 14 as number | null, // Null: a new week, and no seat yet.
  tier: 0,
  move: 0,
  others: GROUP,
  energy: 5,
  told: [] as { at: string; kind: string }[],
});
export type State = ReturnType<typeof fresh>;

const dayOf = (day: number) => new Date(START + day * DAY);
const name = (day: number, more: Intl.DateTimeFormatOptions) => dayOf(day).toLocaleDateString("en-GB", { timeZone: "UTC", ...more });
export const dateOf = ({ day }: State) => name(day, { weekday: "short", day: "numeric", month: "short" });
export const weekdays = ({ day, days }: State) => days.map((_, i) => name(day + 1 - days.length + i, { weekday: "short" }));
export const placeIn = ({ others, wins }: State) => 1 + others.filter((other) => other > (wins ?? 0)).length;

/** `told` has what this move sends to the webhook, and nothing of before. */
export function after(now: State, move: Move): State {
  if (move === "day") return tomorrow(now);
  const next: State = { ...now, days: [...now.days], told: [] };
  if (move === "hint") return { ...next, xp: Math.max(0, now.xp - HINT) };
  const tell = (kind: string) => next.told.push({ at: `${name(now.day, { day: "2-digit", month: "short" })} 12:00`, kind });
  if (next.days.at(-1) !== "done") {
    next.days[next.days.length - 1] = "done";
    next.run++;
    if (next.run % 7 === 0) next.freezes = Math.min(2, next.freezes + 1);
  }
  const gain = Math.min(10, DAILY - now.today);
  next.xp += gain;
  next.today += gain;
  next.top = Math.max(now.top, next.xp);
  if (levelOf(next.top).level > levelOf(now.top).level) tell("level.up");
  if (next.quest < 3 && ++next.quest === 3) {
    next.coins += 5;
    tell("goal.done");
  }
  if (now.wins === null) {
    // The first puzzle of a new week takes a seat. The place on the last one decides the tier.
    if (now.move) tell("league.moved");
    Object.assign(next, { tier: now.tier + now.move, move: 0, others: NEXT_GROUP, wins: 1 });
  } else next.wins = now.wins + 1;
  next.energy = Math.max(0, now.energy - 1);
  return next;
}

/** The clock of the test app goes one day forward. */
function tomorrow(now: State): State {
  const next: State = { ...now, day: now.day + 1, today: 0, quest: 0, energy: 5, told: [], days: [...now.days.slice(1), ""] };
  if (now.days.at(-1) !== "done") {
    if (now.run > 0) next.told.push({ at: `${name(now.day, { day: "2-digit", month: "short" })} 22:00`, kind: "streak.at_risk" });
    const covered = now.run > 0 && now.freezes > 0;
    next.days[next.days.length - 2] = covered ? "frozen" : "missed";
    if (covered) next.freezes--;
    else next.run = next.freezes = 0;
  }
  if (dayOf(next.day).getUTCDay() === 1 && now.wins !== null) {
    const place = placeIn(now);
    next.move = place <= 5 && now.tier < TIERS.length - 1 ? 1 : place >= 26 && now.tier > 0 ? -1 : 0;
    Object.assign(next, { wins: null, others: [] });
  }
  return next;
}

/** What each of the first five says: a large word and a small one. */
export function says(now: State): [string, string][] {
  const { level, next } = levelOf(now.xp);
  return [
    [many(now.run, "day"), `${now.days.at(-1) === "done" ? "done today" : now.run ? "not done yet today" : "streak lost"}, ${many(now.freezes, "freeze")} left`],
    [`Level ${level}`, `${now.xp} XP, ${now.today === DAILY ? `daily limit of ${DAILY} reached` : `${next - now.xp} to the next level`}`],
    [now.quest === 3 ? "Done" : `${now.quest} of 3`, `${now.quest === 3 ? "3 " : ""}puzzles today, ${now.coins} coins`],
    now.wins === null ? ["New week", "finish a puzzle to join a group"] : [`${nth(placeIn(now))} of 30`, `${TIERS[now.tier]}, ${many(now.wins, "puzzle")} this week`],
    [`${now.energy} of 5`, now.energy ? "energy, and a puzzle takes 1" : "energy, and it refills over time"],
  ];
}
