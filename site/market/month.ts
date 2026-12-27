/*
 * /simulator: one small game with two setups, and what the simulator answered to each. test/market-simulator.test.ts sends the same
 * requests to the real one and compares every number and every word, so the page cannot drift from it.
 */

export const DAYS = 30;
/** Three made-up kinds of players. `says` is how the page tells it. */
export const PLAYERS = [
  { name: "casual", plays: 30, actions: [{ name: "puzzle_done", times: 1 }] },
  { name: "daily", plays: 100, actions: [{ name: "puzzle_done", times: 3 }] },
  { name: "nonstop", plays: 100, actions: [{ name: "puzzle_done", times: 40 }] },
];
/** `first` has the two mistakes: no daily limit, and a list of levels that ends. */
export const SETUPS = {
  first: { currencies: [{ key: "xp", title: "XP", levels: { steps: [100, 300, 600, 1000] }, earn: [{ on: "puzzle_done", each: 10 }] }] },
  second: { currencies: [{ key: "xp", title: "XP", levels: { first: 40, growth: 25 }, earn: [{ on: "puzzle_done", each: 10, day_cap: 50 }] }] },
};
export type Which = keyof typeof SETUPS;

/** What the simulator answers, by day: the points and the level of each kind, in the order of PLAYERS. */
export const POINTS: Record<Which, number[][]> = {
  first: [
    [10, 10, 10, 20, 20, 20, 30, 30, 30, 30, 40, 40, 40, 50, 50, 50, 60, 60, 60, 60, 70, 70, 70, 80, 80, 80, 90, 90, 90, 90],
    [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480, 510, 540, 570, 600, 630, 660, 690, 720, 750, 780, 810, 840, 870, 900],
    [400, 800, 1200, 1600, 2000, 2400, 2800, 3200, 3600, 4000, 4400, 4800, 5200, 5600, 6000, 6400, 6800, 7200, 7600, 8000, 8400, 8800, 9200, 9600, 10000, 10400, 10800, 11200, 11600, 12000],
  ],
  second: [
    [10, 10, 10, 20, 20, 20, 30, 30, 30, 30, 40, 40, 40, 50, 50, 50, 60, 60, 60, 60, 70, 70, 70, 80, 80, 80, 90, 90, 90, 90],
    [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480, 510, 540, 570, 600, 630, 660, 690, 720, 750, 780, 810, 840, 870, 900],
    [50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 850, 900, 950, 1000, 1050, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1450, 1500],
  ],
};
export const LEVELS: Record<Which, number[][]> = {
  first: [
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
    [3, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
  ],
  second: [
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3],
    [1, 2, 3, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6, 6, 7, 7, 7, 7, 7, 8, 8, 8, 8, 8, 8, 9, 9, 9, 9],
    [2, 3, 3, 4, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 9, 9, 10, 10, 10, 10, 10, 10, 11, 11, 11, 11],
  ],
};
export const WARNINGS: Record<Which, string[]> = {
  first: [
    "`casual` gains no new `xp` level in 30 days.",
    "`nonstop` reaches the last level of `xp` on day 3 of 30.",
    "`nonstop` earns 133 times as much `xp` as `casual`.",
    "`xp` has no daily cap for `puzzle_done`.",
  ],
  second: [],
};

/* The test app and its clock: one round on a Monday at 18:00 UTC, and then a week in one call. */
export const APP_SETUP = {
  boards: [
    { key: "today", title: "Today", mode: "first", order: "low", period: "day" },
    { key: "week", title: "This week", mode: "total", period: "week" },
  ],
  streaks: [{ key: "puzzle-days", title: "Days in a row", on: "puzzle_done", warn_before: 180 }],
} as const;
export const WEEK = { forward_minutes: 7 * 24 * 60 };
/** The messages of that call: when, what, and about what. */
export const MESSAGES: [when: string, type: string, key: string][] = [
  ["Tuesday 00:05", "period.closed", "today"],
  ["Tuesday 21:00", "streak.at_risk", "puzzle-days"],
  ["Monday 00:05", "period.closed", "week"],
];

/* A replay and a trial over the same hundred events: three players on one evening. */
export const HUNDRED = [4, 12, 84];
/** Only the limit is new: the levels of points that players have cannot change. */
export const LIMITED = { currencies: [{ ...SETUPS.first.currencies[0]!, earn: [{ on: "puzzle_done", each: 10, day_cap: 50 }] }] };
export const REPLAY = {
  events: 100,
  players: 3,
  now: { points: [{ currency: "xp", amount: 1000, players: 3 }], goals: [], rules: [], streaks: [] },
  then: { points: [{ currency: "xp", amount: 140, players: 3 }], goals: [], rules: [], streaks: [] },
};
export const TRIAL = { key: "keen", title: "A bonus from level 3", on: "puzzle_done", when: ["level.xp", ">=", 3], do: [{ points: "xp", amount: 5 }], trial: true } as const;
export const TRIALS = { trials: [{ rule: "keen", title: "A bonus from level 3", times: 55, last_at: "2030-06-10T18:00:00.000Z" }] };
