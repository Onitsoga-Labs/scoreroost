import { env } from "cloudflare:workers";
import { type Actor, type App } from "../worker/apps";
import { addOutsideKey } from "../worker/outside-keys";

/* A made-up Google Play, from what its pages say. Nobody asked the real one. What is in the token says how it answers. */

export const PACKAGE = "com.example.game";
const DAY = 86_400_000;

/** The file of a service account, with a key that works. */
export async function accountFile() {
  const { privateKey } = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as CryptoKeyPair;
  const bytes = Buffer.from((await crypto.subtle.exportKey("pkcs8", privateKey)) as ArrayBuffer).toString("base64");
  const line = (word: string) => `-----${word} ${"PRIVATE"} KEY-----\n`;
  return JSON.stringify({ type: "service_account", project_id: "made-up-game", client_email: "shop@made-up-game.iam.gserviceaccount.com", private_key: `${line("BEGIN")}${bytes.replace(/.{64}/g, "$&\n")}\n${line("END")}` });
}
let file: Promise<string> | undefined;
/** Gives an app a key at Google. */
export const giveGoogleKey = async (actor: Actor, app: App, of = PACKAGE) => addOutsideKey(env.DB, actor, { kind: "google_purchases", app: app.id, package: of, file: await (file ??= accountFile()) });

/** What was asked, and which purchases are confirmed. */
export const google = { asked: [] as string[], confirmed: new Set<string>(), down: false, closed: false, onAsk: undefined as undefined | (() => Promise<unknown>) };
/** What Google answers, or null for another address. */
export function askedOfGoogle(input: RequestInfo | URL, init?: RequestInit): Response | null {
  const { host, pathname } = new URL(input instanceof Request ? input.url : String(input));
  if (host === "oauth2.googleapis.com") return Response.json({ access_token: "made-up-access", expires_in: 3599, token_type: "Bearer" });
  if (host !== "androidpublisher.googleapis.com") return null;
  const [token, does] = decodeURIComponent(pathname.split("/tokens/")[1] ?? "").split(":") as [string, string?];
  google.asked.push(`${init?.method ?? "GET"} ${token}`);
  if (does) {
    if (google.down || google.closed) return new Response(null, { status: google.down ? 500 : 403 });
    google.confirmed.add(token);
    return new Response(null, { status: 204 });
  }
  const status = { unknown: 404, silent: 503, forbidden: 403 }[token.split("-")[0]!];
  if (status) return new Response(`The token ${token} is not valid`, { status });
  const has = (word: string) => token.startsWith(word);
  const now = Date.now();
  if (pathname.includes("/subscriptionsv2/"))
    return Response.json({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", startTime: new Date(now - DAY).toISOString(), acknowledgementState: `ACKNOWLEDGEMENT_STATE_${google.confirmed.has(token) ? "ACKNOWLEDGED" : "PENDING"}`, lineItems: [{ productId: "plus", expiryTime: new Date(now + 30 * DAY).toISOString() }] });
  const done = Number(google.confirmed.has(token));
  return Response.json({ purchaseTimeMillis: String(has("old") ? now - 100 * DAY : now), purchaseState: has("refunded") ? 1 : has("waits") ? 2 : 0, ...(has("test") && { purchaseType: 0 }), consumptionState: done, acknowledgementState: done, orderId: "GPA.made-up", regionCode: "PT" });
}
