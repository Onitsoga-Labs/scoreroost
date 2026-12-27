import { X509Certificate, createHash } from "node:crypto";
import { z } from "zod";
import type { Fact } from "./app-object/purchases";

/**
 * What Apple signed: a purchase that a game or a server sends us, and the news that Apple sends to our address. Nobody is asked, so it needs no key.
 * A text counts only when its three certificates lead to Apple's own root, and nothing of it is read before that.
 */

/** SHA-256 of "Apple Root CA - G3", as Apple publishes it. */
export const APPLE_ROOT = "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";
/** What Apple puts into the certificates that sign purchases, as the bytes of its number: 1.2.840.113635.100.6.11.1 in the first, and .6.2.1 in the second. */
const MARKS = ["060a2a864886f76364060b01", "060a2a864886f76364060201"].map((hex) => Buffer.from(hex, "hex"));
const MOST_CHAINS = 5;

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
type Chain = { key: CryptoKey; from: number; to: number };
/** The last good chains, by the hash of the root and of the certificates as they were sent. Apple uses the same ones for months, so most calls check one signature and not three. */
const known = new Map<string, Chain>();

async function chainOf(x5c: string[], root: string): Promise<Chain | null> {
  const name = sha256(JSON.stringify([root, x5c]));
  const before = known.get(name);
  if (before) return before;
  const all = x5c.map((one) => new X509Certificate(Buffer.from(one, "base64")));
  const [leaf, middle, top] = all as [X509Certificate, X509Certificate, X509Certificate];
  if (sha256(top.raw) !== root) return null;
  if (!top.ca || !middle.ca || leaf.ca) return null;
  if (!middle.checkIssued(top) || !middle.verify(top.publicKey) || !leaf.checkIssued(middle) || !leaf.verify(middle.publicKey)) return null;
  if (!leaf.raw.includes(MARKS[0]!) || !middle.raw.includes(MARKS[1]!)) return null;
  const key = await crypto.subtle.importKey("spki", leaf.publicKey.export({ type: "spki", format: "der" }), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const chain = { key, from: Math.max(...all.map(({ validFrom }) => Date.parse(validFrom))), to: Math.min(...all.map(({ validTo }) => Date.parse(validTo))) };
  if (known.size >= MOST_CHAINS) known.delete(known.keys().next().value!);
  known.set(name, chain);
  return chain;
}

const header = z.object({ alg: z.literal("ES256"), x5c: z.array(z.string().min(1).max(8000)).length(3) });
const dated = z.looseObject({ signedDate: z.int().min(0) });
const PARTS = /^([\w-]+)\.([\w-]+)\.([\w-]+)$/;

/** What Apple signed, or null when it was not Apple. `root` is another one in the tests only. */
export async function readApple(jws: string, root = APPLE_ROOT): Promise<z.output<typeof dated> | null> {
  const [, head, body, signature] = PARTS.exec(jws) ?? [];
  if (!head || !body || !signature) return null;
  try {
    const { x5c } = header.parse(JSON.parse(Buffer.from(head, "base64url").toString()));
    const chain = await chainOf(x5c, root);
    if (!chain || !(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, chain.key, Buffer.from(signature, "base64url"), Buffer.from(`${head}.${body}`)))) return null;
    const said = dated.parse(JSON.parse(Buffer.from(body, "base64url").toString()));
    // The certificates had to be good on the day of the signature. An old purchase keeps its old ones.
    return said.signedDate >= chain.from && said.signedDate <= chain.to ? said : null;
  } catch {
    return null; // It is no such text. The error can hold a part of it.
  }
}

const moment = z.int().min(0);
const id = z.string().min(1).max(300);
const transaction = z.object({
  transactionId: id,
  originalTransactionId: id,
  bundleId: id,
  productId: id,
  purchaseDate: moment,
  expiresDate: moment.optional(),
  quantity: z.int().optional(),
  type: z.string(),
  environment: z.string(),
  revocationDate: moment.optional(),
  revocationReason: z.int().optional(),
  signedDate: moment,
});
/** A subscription without a renewal can be bought again and says no end, so it is like the first. */
const KINDS: Record<string, Fact["kind"]> = { Consumable: "once", "Non-Renewing Subscription": "once", "Non-Consumable": "permanent", "Auto-Renewable Subscription": "subscription" };
/** The money went nowhere: the player changed to a bundle of subscriptions, and the old one ended. */
const TO_BUNDLE = 2;

/** One signed transaction as we count it, or null when Apple did not sign it or its kind is new to us. */
export async function applePurchase(jws: string, root = APPLE_ROOT): Promise<Fact | null> {
  const { data } = transaction.safeParse(await readApple(jws, root));
  const kind = data && KINDS[data.type];
  if (!kind || (kind === "subscription" && data.expiresDate === undefined)) return null;
  const changed = data.revocationReason === TO_BUNDLE && data.revocationDate !== undefined;
  const ends = kind === "subscription" ? data.expiresDate! : null;
  return {
    store: "apple",
    // A new device and a renewal have a new transaction, and only the first one stays the same.
    id: kind === "once" ? data.transactionId : data.originalTransactionId,
    app: data.bundleId,
    product: data.productId,
    kind,
    quantity: data.quantity ?? 1,
    test: data.environment.toLowerCase() !== "production",
    bought: data.purchaseDate,
    ends: changed && ends !== null ? Math.min(ends, data.revocationDate!) : ends,
    said: data.signedDate,
    refunded: changed ? null : (data.revocationDate ?? null),
  };
}

const notice = z.object({ notificationType: z.string(), data: z.object({ bundleId: z.string(), signedTransactionInfo: z.string().optional() }).optional() });
/** News from Apple: of which app, what happened, and to which purchase. Null: Apple did not sign it. A kind that means nothing to us has no `what`. */
export async function appleNews(jws: string, root = APPLE_ROOT): Promise<{ app: string | null; what?: "refunded" | "reversed" | "renewed"; fact?: Fact } | null> {
  const { data } = notice.safeParse(await readApple(jws, root));
  if (!data) return null;
  const what = ({ REFUND: "refunded", REVOKE: "refunded", REFUND_REVERSED: "reversed", DID_RENEW: "renewed", EXPIRED: "renewed" } as const)[data.notificationType];
  const app = data.data?.bundleId ?? null;
  const signed = data.data?.signedTransactionInfo;
  if (!what || signed === undefined) return { app };
  const fact = await applePurchase(signed, root);
  if (!fact || fact.app !== app) return null;
  // A change into a bundle comes as a refund too, and the subscription only ends.
  return { app, what: what === "refunded" && fact.refunded === null ? "renewed" : what, fact };
}
