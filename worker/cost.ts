import { ON_BILL, PRODUCTS, type Product } from "./guard-words";

/**
 * What an app costs us, estimated from what we record in `usage_day`, by the prices of worker/guard-words.ts.
 * Left out, so the real bill can differ: the Worker's CPU time, D1, R2 and email.
 * The amounts that Workers Paid includes are left out on purpose: they belong to the account, not to one app.
 * A request in our counts is one call to the app's object. We price it as one request to the object and one to the Worker.
 */
export const READ_ON = "2026-12-24";

const UNITS: Record<number, string> = { 1e3: "1,000", 1e6: "million", 1e9: "GB-month" };
const PRICED: Product[] = ["rows_written", "rows_read", "requests", "worker_requests", "busy", "stored", "neurons"];
export const PRICE_LIST = PRICED.map((product) => ({ what: ON_BILL[product], price: `$${PRODUCTS[product].price} per ${UNITS[PRODUCTS[product].unit]}` }));

/** The columns of `usage_day` that cost money. `storage` is the size, and not a sum. */
export type Used = Partial<Record<"rows_written" | "rows_read" | "requests" | "busy_ms" | "neurons" | "storage", number | null>>;
/** Dollars. The storage is kept for `days`, of a month of 30. */
export function cost({ rows_written, rows_read, requests, busy_ms, neurons, storage }: Used, days = 1) {
  const of = (product: Product, amount?: number | null) => ((amount ?? 0) / PRODUCTS[product].unit) * PRODUCTS[product].price;
  // An object has 128 MB, and Cloudflare bills that for each second that it is awake.
  return of("rows_written", rows_written) + of("rows_read", rows_read) + of("requests", requests) + of("worker_requests", requests) + of("busy", ((busy_ms ?? 0) / 1000) * 0.128) + (of("stored", storage) * days) / 30 + of("neurons", neurons);
}
