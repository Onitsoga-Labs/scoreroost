import type { z } from "zod";
import type { setup } from "../../worker/schemas";
import { CAP, CURVE, EACH } from "./levels";

/* The setups that /currencies shows, and what the API answers to them. test/market-currencies.test.ts gets the same answers from the real engine. */

type Setup = z.input<typeof setup>;
export const XP = { currencies: [{ key: "xp", title: "XP", levels: CURVE, earn: [{ on: "puzzle_done", each: EACH, day_cap: CAP }] }] } satisfies Setup;
/** Seven puzzles of one day, and what each one pays. */
export const PAID = [10, 10, 10, 10, 10, 0, 0];

export const SHOP = {
  currencies: [{ key: "coins", title: "Coins" }],
  counters: [{ key: "swords", title: "Swords" }],
  rules: [{ key: "buy-sword", title: "Buy a sword", on: "buy_sword", when: ["balance.coins", ">=", 100], do: [{ points: "coins", amount: -100 }, { add: "swords", amount: 1 }] }],
} satisfies Setup;
/** What the event `buy_sword` answers with 120 coins. With 20 coins nothing of it is in the lists. */
export const BOUGHT = {
  duplicate: false,
  scores: [],
  streaks: [],
  points: [{ currency: "coins", amount: -100, balance: 20, level: null }],
  goals: [],
  rules: ["buy-sword"],
  trials: [],
  acts: [],
  counters: [{ counter: "swords", value: 1 }],
};
export const SHORT = { ...BOUGHT, points: [], counters: [], rules: [] };
export const DAY_OF = "2026-12-22T";
/** The coins of one player, the newest change first. */
export const LINES = [
  { currency: "coins", amount: -100, reason: "rule:buy-sword", at: `${DAY_OF}20:41:07.000Z` },
  { currency: "coins", amount: 70, reason: "call:gift", at: `${DAY_OF}18:02:55.000Z` },
  { currency: "coins", amount: 50, reason: "call:welcome", at: `${DAY_OF}17:30:12.000Z` },
];
export const HAS = LINES.reduce((sum, { amount }) => sum + amount, 0);

export const ENERGY = { counters: [{ key: "energy", title: "Energy", start: 5, most: 5, refill: { amount: 1, every_seconds: 1800 } }], rules: [{ key: "spend-energy", title: "A level costs energy", on: "level_started", when: ["counter.energy", ">", 0], do: [{ add: "energy", amount: -1 }] }] } satisfies Setup;
/** Two levels started from a full bar at 14:00 and 14:10, read at 14:12. */
export const TIRED = { counter: "energy", title: "Energy", value: 3, least: 0, most: 5, next_at: `${DAY_OF}14:30:00.000Z` };

export const BOOST = { times: 2, starts: "2026-12-26T00:00:00Z", ends: "2026-12-28T00:00:00Z" };
