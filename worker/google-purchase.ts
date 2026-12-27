import { z } from "zod";
import type { Fact } from "./app-object/purchases";
import { googleToken } from "./google-token";
import { isDown } from "./provider-token";
import { bodyOf } from "./steam";

/**
 * Asks Google Play about a purchase, with the key of the developer's own service account. Google gets a token that it made itself.
 * No address, token or answer goes into a log or an error: the token stands in the address.
 */
const HOST = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const WAIT = 10_000;
const PURCHASE_BYTES = 64 * 1024;
const LIST_BYTES = 2 * 1024 * 1024; // A full page has 1,000 tokens.
const PAGE = 1000;

/** The account and its private key. */
export type GoogleKey = { email: string; private_key: string };
/** `wrong`: Google knows no such purchase. `refused` and `no_access` are about the key, and a person must look at them. `silent`: no answer that we can use, so try again later. */
export type GoogleNo = { failed: "wrong" | "refused" | "no_access" | "silent" };

async function call(key: GoogleKey, path: string, most: number, method: "GET" | "POST" = "GET"): Promise<GoogleNo | { body: unknown }> {
  const token = await googleToken(key, SCOPE);
  if ("failed" in token) return token;
  try {
    const res = await fetch(`${HOST}/${path}`, { method, headers: { Authorization: `Bearer ${token.token}` }, redirect: "manual", signal: AbortSignal.timeout(WAIT) });
    if (method === "GET" && res.status === 200) return { body: await bodyOf(res, most) };
    await res.body?.cancel();
    if (res.ok) return { body: null };
    if (isDown(res.status)) return { failed: "silent" };
    return { failed: res.status === 401 ? "refused" : res.status === 403 ? "no_access" : "wrong" };
  } catch {
    return { failed: "silent" };
  }
}

const part = encodeURIComponent;
const pathOf = (kind: Fact["kind"], app: string, product: string, token: string) => `${part(app)}/purchases/${kind === "subscription" ? "subscriptions" : "products"}/${part(product)}/tokens/${part(token)}`;

const whole = z.union([z.int(), z.string().regex(/^\d{1,15}$/).transform(Number)]); // Google writes long numbers as text.
const bought = z.object({ purchaseState: z.int(), purchaseTimeMillis: whole, purchaseType: z.int().optional(), quantity: z.int().optional(), productId: z.string().optional(), consumptionState: z.int().optional(), acknowledgementState: z.int().optional() });
const subscribed = z.object({
  subscriptionState: z.string(),
  startTime: z.string().optional(),
  lineItems: z.array(z.object({ productId: z.string(), expiryTime: z.string().optional() })).min(1),
  linkedPurchaseToken: z.string().min(1).optional(),
  testPurchase: z.unknown().optional(),
  acknowledgementState: z.string().optional(),
});
const RUNS = ["ACTIVE", "IN_GRACE_PERIOD", "ON_HOLD", "PAUSED", "CANCELED", "EXPIRED"].map((state) => `SUBSCRIPTION_STATE_${state}`); // Each until its end, which is in the past for some.
const PAID = 0;
const CANCELLED = 1;
const PENDING = 2;

/** One purchase as we count it. `told`: Google knows already that it counted, so nobody has to say it again. `product` is what was sent, and Google's answer has the last word on it. */
export async function askGoogle(key: GoogleKey, app: string, product: string, token: string, kind: Fact["kind"]): Promise<GoogleNo | { fact: Fact; told: boolean }> {
  const said = await call(key, kind === "subscription" ? `${part(app)}/purchases/subscriptionsv2/tokens/${part(token)}` : pathOf(kind, app, product, token), PURCHASE_BYTES);
  if ("failed" in said) return said;
  const now = Date.now();
  const fact = { store: "google" as const, id: token, app, product, kind, said: now };
  if (kind !== "subscription") {
    const { data } = bought.safeParse(said.body);
    if (!data) return { failed: "silent" };
    const state = data.purchaseState;
    if ((data.productId !== undefined && data.productId !== product) || ![PAID, CANCELLED, PENDING].includes(state)) return { failed: "wrong" };
    return {
      fact: { ...fact, quantity: data.quantity ?? 1, test: data.purchaseType === 0, bought: data.purchaseTimeMillis, ends: null, refunded: state === CANCELLED ? now : null, ...(state === PENDING && { waits: true as const }) },
      told: (kind === "once" ? data.consumptionState : data.acknowledgementState) === 1,
    };
  }
  const { data } = subscribed.safeParse(said.body);
  if (!data) return { failed: "silent" };
  // The address names no product, so somebody could send a cheap subscription as a dear one.
  const line = data.lineItems.find(({ productId }) => productId === product);
  const waits = data.subscriptionState === "SUBSCRIPTION_STATE_PENDING";
  if (!line || !(waits || RUNS.includes(data.subscriptionState))) return { failed: "wrong" };
  const [start, ends] = [Date.parse(data.startTime ?? ""), Date.parse(line.expiryTime ?? "")];
  if (!waits && (Number.isNaN(start) || Number.isNaN(ends))) return { failed: "silent" };
  return {
    fact: { ...fact, quantity: 1, test: data.testPurchase !== undefined && data.testPurchase !== null, bought: start || now, ends: ends || now, refunded: null, ...(waits && { waits: true as const }), ...(data.linkedPurchaseToken && { older: data.linkedPurchaseToken }) },
    told: data.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
  };
}

/** Tells Google that the player got it. Without this Google gives the money back after 3 days. Null when Google took it, or why not: send it again later. */
export async function tellGoogle(key: GoogleKey, { app, product, id, kind }: Pick<Fact, "app" | "product" | "id" | "kind">): Promise<GoogleNo["failed"] | null> {
  const said = await call(key, `${pathOf(kind, app, product, id)}:${kind === "once" ? "consume" : "acknowledge"}`, 0, "POST");
  return "failed" in said ? said.failed : null;
}

const voided = z.object({
  voidedPurchases: z.array(z.object({ purchaseToken: z.string().min(1), voidedTimeMillis: whole })).default([]),
  tokenPagination: z.object({ nextPageToken: z.string().min(1).max(4096).optional() }).optional(),
});
/** One page of what was refunded or taken back between two moments, subscriptions too. Google goes 30 days back at most. */
export async function refundsAtGoogle(key: GoogleKey, app: string, from: number, to: number, next?: string): Promise<GoogleNo | { refunds: { id: string; at: number }[]; next?: string }> {
  const query = new URLSearchParams({ startTime: String(from), endTime: String(to), type: "1", maxResults: String(PAGE), ...(next && { token: next }) });
  const said = await call(key, `${part(app)}/purchases/voidedpurchases?${query}`, LIST_BYTES);
  if ("failed" in said) return said;
  const { data } = voided.safeParse(said.body);
  return data ? { refunds: data.voidedPurchases.map(({ purchaseToken, voidedTimeMillis }) => ({ id: purchaseToken, at: voidedTimeMillis })), next: data.tokenPagination?.nextPageToken } : { failed: "silent" };
}
