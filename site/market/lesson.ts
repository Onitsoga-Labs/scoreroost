import { nth } from "../demo";
import { DAILY, LEVELS, type State, TIERS, after, fresh, levelOf, placeIn, says } from "../home/rules";

/*
 * The learning app of /learning-apps: nine lessons, and what one event for each of them moves. The counting is site/home/rules.ts.
 * test/market-learning-apps.test.ts sends the same lessons to the real API and compares every answer.
 */

export const LESSONS = ["Hello", "Numbers", "At the bar", "Directions", "The market", "The train", "The weather", "At work", "Dinner"];
/** So many were done before today. */
export const BEFORE = 3;
const ICON = "https://scores.example.com/icons/medal.svg";
export const PLAYER = "a91f";

export const SETUP = {
  streaks: [{ key: "days", title: "Days of learning", on: "lesson_done", freezes: { start: 1, max: 2, earn_every: 7 }, days_off: [6, 7], warn_before: 120 }],
  currencies: [
    { key: "xp", title: "XP", levels: LEVELS, earn: [{ on: "lesson_done", each: 10, day_cap: DAILY }] },
    { key: "coins", title: "Coins" },
  ],
  goals: [{ key: "three", title: "Three lessons", steps: [{ on: "lesson_done", count: 3 }], resets: "day", gives: [{ currency: "coins", amount: 5 }] }],
  leagues: [{ key: "weekly", title: "This week", on: "lesson_done", tiers: TIERS }],
};

/** The states from the start of today to the last lesson. */
export const STATES: State[] = [fresh()];
while (STATES.length <= LESSONS.length - BEFORE) STATES.push(after(STATES.at(-1)!, "puzzle"));

export const requestOf = (n: number) => ({ player: PLAYER, occurred_at: `2026-12-22T19:${10 + 4 * n}:00Z`, utc_offset: 60, actions: [{ name: "lesson_done" }] });
/** The same as it stands on the page. */
export const written = (n: number) => {
  const { player, occurred_at, utc_offset, actions } = requestOf(n);
  return `{\n  "player": "${player}",\n  "occurred_at": "${occurred_at}",\n  "utc_offset": ${utc_offset},\n  "actions": [{ "name": **"${actions[0]!.name}"** }]\n}`;
};
/** The answer to lesson `n` of today, from 1. */
export function answerOf(n: number) {
  const [was, now] = [STATES[n - 1]!, STATES[n]!];
  const xp = now.xp - was.xp;
  const quest = now.quest === 3 && was.quest < 3;
  return {
    duplicate: false,
    scores: [],
    streaks: [{ streak: "days", run: now.run, best: now.run, freezes: now.freezes, state: "done_today" }],
    points: [...(xp ? [{ currency: "xp", amount: xp, balance: now.xp, level: levelOf(now.top).level }] : []), ...(quest ? [{ currency: "coins", amount: 5, balance: now.coins, level: null }] : [])],
    goals: quest ? [{ goal: "three", level: 1, title: "Three lessons", description: null, icon: ICON, banner: null }] : [],
    leagues: [{ league: "weekly", tier: now.tier + 1, name: TIERS[now.tier]!, moved: null }],
  };
}
export { DAILY, levelOf, placeIn };

/** What stands in the picture: a large word and a small one for the streak, the level, the quest and the league. */
export function facts(now: State): [string, string][] {
  const [streak, level] = says(now);
  return [
    streak!,
    level!,
    [now.quest === 3 ? "Quest done" : `${now.quest} of 3 lessons`, now.quest === 3 ? "5 coins for today's quest" : "5 coins for finishing three"],
    [`${nth(placeIn(now))} of 30`, `${TIERS[now.tier]} league, ${now.wins} lessons this week`],
  ];
}
/** How full the level is, from 0 to 1. */
export const filled = ({ xp }: State) => {
  const { from, next } = levelOf(xp);
  return (xp - from) / (next - from);
};
/** What each part of the answer says, and the part itself. */
export function parts(n: number): [string, string][] {
  const [was, now, { streaks, points, goals, leagues }] = [STATES[n - 1]!, STATES[n]!, answerOf(n)];
  const list = (name: string, lines: object[]) => `"${name}": ${lines.length ? `[${lines.map((one) => `{ ${Object.entries(one).map(([key, value]) => `"${key}": ${LIT.includes(key) ? "**" : ""}${JSON.stringify(value)}${LIT.includes(key) ? "**" : ""}`).join(", ")} }`).join(",\n  ")}]` : "[]"}`;
  const rose = levelOf(now.top).level > levelOf(was.top).level;
  return [
    [was.run < now.run ? `First lesson of the day, so the streak is now ${now.run} days.` : `Today already counted, so the streak stays at ${now.run} days.`, list("streaks", streaks)],
    [now.xp === was.xp ? `They've reached the daily cap of ${DAILY} XP, so this lesson adds none.` : rose ? `10 more XP, and that's level ${levelOf(now.xp).level}.` : goals.length ? "10 XP for the lesson, and 5 coins from the quest." : "10 XP for the lesson.", list("points", points)],
    [goals.length ? "The third lesson finishes the daily quest." : now.quest === 3 ? "The daily quest is already done. It resets tomorrow." : `${now.quest} of 3 lessons for the daily quest, so nothing is finished yet.`, list("goals", goals)],
    [placeIn(now) < placeIn(was) ? `One more lesson this week, and that's ${nth(placeIn(now))} place in ${TIERS[now.tier]}.` : `One more lesson this week. Still in ${nth(placeIn(now))} place.`, list("leagues", leagues)],
  ];
}
const LIT = ["run", "balance", "goal", "name"];

/** Two weeks from a Monday, for a player who had 4 days: what each day is, and the run at its end. */
export const FORTNIGHT = "2026-12-07";
export const DAYS: [is: "done" | "earned" | "freeze" | "off", run: number][] = [
  ["done", 5], ["done", 6], ["freeze", 6], ["earned", 7], ["done", 8], ["off", 8], ["off", 8],
  ["done", 9], ["done", 10], ["done", 11], ["done", 12], ["done", 13], ["off", 13], ["off", 13],
];

/** Made-up learners for the simulator: how often they come, and how many lessons they do then. */
export const KINDS = [
  { name: "steady", plays: 100, actions: [{ name: "lesson_done", times: 2 }] },
  { name: "sometimes", plays: 30, actions: [{ name: "lesson_done", times: 1 }] },
  { name: "all_night", plays: 100, actions: [{ name: "lesson_done", times: 40 }] },
];
export const DRAFT = { ...SETUP, currencies: [{ ...SETUP.currencies[0]!, earn: [{ on: "lesson_done", each: 10 }] }, SETUP.currencies[1]!] };
/** 28 days of them, without the daily limit and with it: the level of each at the end, and what the simulator warns of. */
export const TRIED = [
  { setup: DRAFT, levels: [5, 1, 18], warnings: ["`sometimes` gains no new `xp` level in 28 days.", "`all_night` earns 124 times as much `xp` as `sometimes`.", "`xp` has no daily cap for `lesson_done`."] },
  { setup: SETUP, levels: [5, 1, 8], warnings: ["`sometimes` gains no new `xp` level in 28 days."] },
];
/** What your support sends for a player who lost the run of those two weeks. */
export const REPAIR = { streak: "days", run: 13 };
