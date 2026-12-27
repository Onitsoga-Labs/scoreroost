/* The spending limits as numbers and words: what each Cloudflare product gives, what it costs, and how much of a limit one day may use. No server code, so that the pages can read it. worker/guard.ts stops the calls. */

import { DAY, dateOf } from "./app-object/day";

const [M, GB] = [1e6, 1e9];

/** `counted`: we count each one. `about`: worked out from a sample. */
export type Known = "counted" | "about";
export type Per = "day" | "month" | "stored";
type Made = {
  /** What Cloudflare gives on its Free plan, and what it includes in the Paid plan. Read in its docs on 2026-12-24. */
  free: number;
  paid: number;
  per: { free: Per; paid: Per };
  /** Above that: `price` dollars for each `unit`. */
  price: number;
  unit: number;
  known: Known;
  /** The lowest level that can have a number of its own. */
  to: "copy" | "studio" | "app";
};
const daily = { free: "day", paid: "month" } as const;
const both = (per: Per) => ({ free: per, paid: per });

/** Every product that can have a limit, the ones that matter first. Object time is in GB-seconds, and stored data in bytes. */
export const PRODUCTS = {
  rows_written: { free: 100_000, paid: 50 * M, per: daily, price: 1, unit: M, known: "counted", to: "app" },
  requests: { free: 100_000, paid: M, per: daily, price: 0.15, unit: M, known: "about", to: "app" },
  stored: { free: 5 * GB, paid: 5 * GB, per: both("stored"), price: 0.2, unit: GB, known: "counted", to: "app" },
  rows_read: { free: 5 * M, paid: 25_000 * M, per: daily, price: 0.001, unit: M, known: "about", to: "app" },
  busy: { free: 13_000, paid: 400_000, per: daily, price: 12.5, unit: M, known: "about", to: "app" },
  neurons: { free: 10_000, paid: 10_000, per: both("day"), price: 0.011, unit: 1000, known: "counted", to: "app" },
  r2_b: { free: 10 * M, paid: 10 * M, per: both("month"), price: 0.36, unit: M, known: "about", to: "studio" },
  r2_a: { free: M, paid: M, per: both("month"), price: 4.5, unit: M, known: "about", to: "copy" },
  r2_stored: { free: 10 * GB, paid: 10 * GB, per: both("stored"), price: 0.0185, unit: GB, known: "counted", to: "copy" },
  d1_read: { free: 5 * M, paid: 25_000 * M, per: daily, price: 0.001, unit: M, known: "about", to: "copy" },
  d1_written: { free: 100_000, paid: 50 * M, per: daily, price: 1, unit: M, known: "about", to: "copy" },
  d1_stored: { free: 5 * GB, paid: 5 * GB, per: both("stored"), price: 0.75, unit: GB, known: "counted", to: "copy" },
  mails: { free: 3000, paid: 3000, per: both("month"), price: 0.35, unit: 1000, known: "counted", to: "copy" },
  worker_requests: { free: 100_000, paid: 10 * M, per: daily, price: 0.3, unit: M, known: "about", to: "copy" }, // It only warns: a call that we refuse has cost one already.
} satisfies Record<string, Made>;
export type Product = keyof typeof PRODUCTS;
export type Plan = "free" | "paid";
export const ALL = Object.keys(PRODUCTS) as Product[];
/** The first limit of a copy: what Cloudflare gives or includes. Only calls start above it on the Paid plan. A busy game used up the included 1 million long before its rows, and then everything stopped. */
export const usualOf = (product: Product, plan: Plan): number => (product === "requests" && plan === "paid" ? 20 * M : PRODUCTS[product][plan]);
/** The products that a studio or an app can have a number for. */
export const productsOf = (level: "studio" | "app") => ALL.filter((product) => (PRODUCTS[product] as Made).to === "app" || (PRODUCTS[product] as Made).to === level);

/** Each one by the name of Cloudflare's product, but for the databases of the apps: no public text says which product they are (scripts/scan-build.ts). */
export const ON_BILL: Record<Product, string> = {
  worker_requests: "Workers, requests",
  requests: "Databases of the apps, requests",
  busy: "Databases of the apps, running time in GB-seconds",
  rows_read: "Databases of the apps, rows read",
  rows_written: "Databases of the apps, rows written",
  stored: "Databases of the apps, stored data",
  d1_read: "D1, rows read",
  d1_written: "D1, rows written",
  d1_stored: "D1, stored data",
  r2_a: "R2, calls that write or list",
  r2_b: "R2, calls that read",
  r2_stored: "R2, stored files",
  mails: "Emails",
  neurons: "Workers AI, neurons",
};

/** What the owner of a copy sets for the whole copy, and what each number is until then. */
export const COPY = {
  plan: "free" as Plan,
  /** The day of the month on which Cloudflare's paid plan renews. Null: the first. */
  renews: null as number | null,
  /** The part of a day for calls that do not come from a developer's server, in percent. */
  strangers: 70,
  /** Where calls that only read stop, in percent of a day. From there to `FULL` the day is kept for results and other changes. The same number as `FULL` turns this off. */
  reads: 80,
  /** The most of the copy's day for one studio without a number from the desk, once there are two. For stored data worker/guard.ts says when it counts. */
  studio_share: 50,
  /** The same for a test app, always. */
  test_share: 20,
  /** When the warning mails go, in percent of a limit. */
  warn: [50, 75, 90],
  /** How many of our copies of an app stay: worker/backup.ts. Null: none goes before its end date. */
  backups: 7 as number | null,
  /** The limits of the copy about which no mail goes out: worker/limit-mails.ts. The desk shows them all the same. */
  quiet: [] as Product[],
};
/** `copy`: null turns the limit of a product off, and one that is left out has that of `usualOf`. */
export type CopyLimits = typeof COPY & { copy: Partial<Record<Product, number | null>> };
/** Where everything stops but what takes away, in percent of a day. It is no setting: the rest is for deletions, which a player has a right to. */
export const FULL = 90;

/** What games without a server may use of the part for strangers, in percent: for their scores, and for new players. And the rows that one new player writes. */
export const OF_GAMES = { scores: 40, players: 10, rows: 4 };

/** Dollars a month above what the plan gives. Cloudflare bills whole units. A limit for a day counts 30 times. */
export function dollars(product: Product, plan: Plan, limit: number) {
  const { price, unit, per, ...given }: Made = PRODUCTS[product];
  const over = Math.max(0, limit - given[plan]) * (per[plan] === "day" ? 30 : 1);
  return Math.round(Math.ceil(over / unit) * price * 100) / 100;
}

/** The limit after one press of "Allow up to $1 more": whole units for a dollar at most. Null when one unit costs more, and on the Free plan, where money buys nothing but R2. */
export function dollarMore(product: Product, plan: Plan, limit: number) {
  const { price, unit, per, ...given }: Made = PRODUCTS[product];
  if (plan === "free" && !product.startsWith("r2_")) return null;
  const units = Math.floor(1 / price + 1e-9);
  if (!units) return null;
  return Math.max(limit, given[plan]) + Math.max(1, Math.floor((units * unit) / (per[plan] === "day" ? 30 : 1)));
}

/** The month that a moment is in: its first day, how many days it has, and how many come after this one. `renews` 31 is the last day of a shorter month. */
export function monthOf(now: number, renews: number | null) {
  const today = Math.floor(now / DAY) * DAY;
  const at = new Date(today);
  const start = (more: number) => {
    const [year, month] = [at.getUTCFullYear(), at.getUTCMonth() + more];
    return Date.UTC(year, month, Math.min(renews ?? 1, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()));
  };
  const begins = start(0) <= today ? start(0) : start(-1);
  const ends = start(0) <= today ? start(1) : start(0);
  return { day: dateOf(today), begins: dateOf(begins), ends: dateOf(ends), days: (ends - begins) / DAY, after: (ends - today) / DAY - 1 };
}
export type Month = ReturnType<typeof monthOf>;

/**
 * How much of a limit today may use, and an even share of it. `left` is the limit less what was used before today.
 * A day may use three even shares, so that a busy day is no trouble, and always leaves half a share for each day that comes.
 */
export function dayOf(limit: number, per: Per, left: number, { days, after }: Pick<Month, "days" | "after">) {
  if (per !== "month") return { today: limit, base: limit };
  const base = limit / days;
  return { today: Math.max(0, Math.min(3 * base, left - (after * base) / 2)), base };
}
