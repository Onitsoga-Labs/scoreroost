import type { z } from "zod";
import type { event, setup } from "./schemas";

/**
 * Ready setups for common game features: plain data, with plain words. `POST /v1/setup` saves one.
 * A save changes a thing that has the same key, so send it with `check: true` first: each key of a template should answer `created`.
 * test/templates.test.ts saves every one into an empty app, sends its events and holds it to what its words say.
 */
export type Template = {
  key: string;
  title: string;
  says: string; // What the players get.
  needs: string; // What the game does for it.
  setup: z.input<typeof setup>;
  /** Events to try it with. Add `occurred_at`, and send each with an Idempotency-Key of its own. */
  try: Omit<z.input<typeof event>, "occurred_at">[];
};

const COINS = { key: "coins", title: "Coins" };

export const TEMPLATES: Template[] = [
  {
    key: "daily-puzzle",
    title: "Daily puzzle with a streak",
    says: "Each player gets one score a day, on that day's leaderboard. Playing every day builds a streak, and a freeze covers a missed day.",
    needs: "When a player finishes, send `puzzle_done` and their time in seconds as the score, where lower is better. Send `utc_offset` too, so that the streak's day ends at the player's own midnight. The leaderboard's day is the UTC day.",
    setup: {
      boards: [{ key: "daily-puzzle", title: "Daily puzzle", mode: "first", order: "low", period: "day" }],
      streaks: [{ key: "puzzle-days", title: "Days in a row", on: "puzzle_done", freezes: { start: 1, max: 2, earn_every: 7 } }],
    },
    try: [
      { player: "u_1", scores: [{ board: "daily-puzzle", score: 74 }], actions: [{ name: "puzzle_done" }] },
      { player: "u_2", scores: [{ board: "daily-puzzle", score: 102 }], actions: [{ name: "puzzle_done" }] },
    ],
  },
  {
    key: "login-calendar",
    title: "7-day login calendar",
    says: "Players get seven rewards, one for each day they open the game. A day counts once, in UTC, and a player who skips a day picks up where they left off.",
    needs: "Send `app_opened` whenever a player opens the game. The achievements `day-1` to `day-7` show which days a player has reached, and each one pays `coins` once.",
    setup: {
      currencies: [COINS],
      // One `calendar_day` for each day with an `app_opened`, however often the game was opened.
      rules: [{ key: "calendar-day", title: "Count each day once", on: "app_opened", once: "day", do: [{ act: "calendar_day", amount: 1 }] }],
      goals: [10, 15, 20, 25, 30, 40, 100].map((amount, i) => ({
        key: `day-${i + 1}`,
        title: `Day ${i + 1}`,
        icon: i === 6 ? "treasure-chest" : "calendar-check",
        steps: [{ on: "calendar_day", count: i + 1 }],
        gives: [{ currency: "coins", amount }],
      })),
    },
    try: [{ player: "u_1", actions: [{ name: "app_opened" }] }],
  },
  {
    key: "season-pass",
    title: "Season pass with 10 levels",
    says: "Players climb 10 levels of 100 points each, and every level pays 50 coins. The tenth level completes the pass.",
    needs: "Send `pass_points` with the `amount` that a match or quest is worth. For a season with dates, set `starts` and `ends` on the pass, which makes it a quest. For the next season, add one with a new key.",
    setup: {
      currencies: [COINS],
      goals: [
        {
          key: "season-1",
          title: "Season 1",
          icon: "mountains",
          steps: [{ on: "pass_points", count: 1000 }],
          levels: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
          gives: [{ currency: "coins", amount: 50 }],
        },
      ],
    },
    try: [{ player: "u_1", actions: [{ name: "pass_points", amount: 250 }] }],
  },
  {
    key: "energy",
    title: "Energy that refills",
    says: "Players start with 5 energy, and each level costs 1. One comes back every 30 minutes until they have all 5 again.",
    needs: "Send `level_started` before a level begins, and only start it if the response has `spend-energy` in `rules`. The player's progress has the `value` of `energy`, and `next_at` says when the next one comes back.",
    setup: {
      counters: [{ key: "energy", title: "Energy", start: 5, most: 5, refill: { amount: 1, every_seconds: 1800 } }],
      rules: [{ key: "spend-energy", title: "A level costs energy", on: "level_started", when: ["counter.energy", ">", 0], do: [{ add: "energy", amount: -1 }] }],
    },
    try: [{ player: "u_1", actions: [{ name: "level_started" }] }],
  },
  {
    key: "lucky-draw",
    title: "Lucky draw with a pity timer",
    says: "This counts how many draws a player has lost in a row, so that the 10th can be a guaranteed win. Your own server does the draw.",
    needs: "Before each draw, read `misses` in the player's progress, and let them win if it's 9. Then send `draw_won` or `draw_lost`. A new player has no progress yet, so start at 0. A draw that players pay for counts as gambling in some countries, so check the law before you sell one.",
    setup: {
      counters: [{ key: "misses", title: "Lost draws in a row", most: 9 }],
      rules: [
        { key: "count-a-loss", title: "Count a lost draw", on: "draw_lost", do: [{ add: "misses", amount: 1 }] },
        { key: "start-again", title: "A win resets the count", on: "draw_won", do: [{ set: "misses", to: 0 }] },
      ],
    },
    try: [
      { player: "u_1", actions: [{ name: "draw_lost" }] },
      { player: "u_1", actions: [{ name: "draw_won" }] },
    ],
  },
  {
    key: "weekly-league",
    title: "Weekly league",
    says: "Players compete for a week in groups of up to 30 from their own tier. In a full group, the top 5 move up a tier when they next play, and the last 5 move down.",
    needs: "Send `match_won` for each win. Read a player's group with `GET /v1/players/:id/leagues/weekly-league`. In a group of fewer than 15, only up to a third move each way, so try it with more players.",
    setup: { leagues: [{ key: "weekly-league", title: "Weekly league", on: "match_won", tiers: ["Bronze", "Silver", "Gold"] }] },
    try: [
      { player: "u_1", actions: [{ name: "match_won", amount: 3 }] },
      { player: "u_2", actions: [{ name: "match_won" }] },
    ],
  },
];
