import { X509Certificate, createHash } from "node:crypto";
import { z } from "zod";
import { HOUR, MINUTE } from "./app-object/day";
import type { Reason } from "./reasons";
import { report } from "./report";
import type { GameCenterProof } from "./schemas";

/**
 * Checks the ID token that Google or Apple gave a game, and what Game Center signed. It says who signed in, and nothing else of the token leaves this file:
 * no name, no address and no picture. No failure says what was in it, and nothing of it is ever logged.
 */

/** Where the keys of a signer are, and its name for our log. The address comes from our code or our settings, and never from a token. `late`: for one more hour its old keys count while it does not answer. Only for players: a key of Cloudflare's login that was taken back must not live longer. */
type Signer = { name: string; keys: string; certificate?: true; late?: true };
const PROVIDERS: Record<"google" | "apple", Signer & { issuers: string[] }> = {
  google: { name: "google", keys: "https://www.googleapis.com/oauth2/v3/certs", issuers: ["https://accounts.google.com", "accounts.google.com"], late: true },
  apple: { name: "apple", keys: "https://appleid.apple.com/auth/keys", issuers: ["https://appleid.apple.com"], late: true },
};

const SECOND = 1000;
/** Whether this answer of a provider means "try again later", and not "refused". */
export const isDown = (status: number) => status === 429 || status >= 500 || (status >= 300 && status < 400);
export const SKEW = 60; // Seconds that the clocks may differ.
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

/** The keys of each signer, by their address, for this isolate. `asked`: when we last read them again for a name that was not there. `failed`: when the signer last did not answer. */
type Kept = { keys: Map<string, CryptoKey>; until: number; asked: number; failed: number };
const kept = new Map<string, Kept>();
/** For the tests. */
export const forgetKeys = () => kept.clear();

const keySet = z.object({ keys: z.array(z.unknown()).max(20) });
const rsaKey = z.object({ kty: z.literal("RSA"), kid: z.string().min(1).max(200), n: z.string().max(2000), e: z.string().max(20), alg: z.literal("RS256").default("RS256") });

async function fetchKeys({ keys: address, certificate }: Signer): Promise<Pick<Kept, "keys" | "until">> {
  const res = await fetch(address, { signal: AbortSignal.timeout(3 * SECOND), redirect: "manual" });
  // The game names the certificate, so one that does not exist is a wrong sign-in, and no fault of Apple.
  if (certificate && res.status === 404) {
    await res.body?.cancel();
    return { keys: new Map(), until: Date.now() + 5 * MINUTE };
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Status ${res.status}`);
  }
  const keys = new Map<string, CryptoKey>();
  if (certificate) return { keys: await keyIn(await res.arrayBuffer()), until: Date.now() + HOUR };
  // Each one alone: a new kind of key beside the good ones must not take them along.
  for (const one of keySet.parse(await res.json()).keys) {
    const { data } = rsaKey.safeParse(one);
    if (!data) continue;
    const { kid, ...jwk } = data;
    const key = await crypto.subtle.importKey("jwk", jwk, RSA, false, ["verify"]).catch(() => null);
    if (key) keys.set(kid, key);
  }
  if (!keys.size) throw new Error("No key that we can use");
  // Google says for how long. Apple says that nobody may keep them, and a fetch for each sign-in would be a way to flood Apple through us.
  const age = Number(/max-age=(\d{1,9})/.exec(res.headers.get("Cache-Control") ?? "")?.[1] ?? 3600) * SECOND;
  return { keys, until: Date.now() + Math.min(24 * HOUR, Math.max(5 * MINUTE, age)) };
}

/**
 * The key in a certificate of Game Center, while the certificate is valid. Apple keeps the old ones online, and those must not count.
 * shortcut: we trust it because it came over HTTPS from Apple's own address, and do not follow it up to the authority that signed it. Do that when Workers can check a chain.
 */
async function keyIn(bytes: ArrayBuffer) {
  const { subject, validFrom, validTo, publicKey } = new X509Certificate(Buffer.from(bytes));
  const now = Date.now();
  if (!subject.split("\n").includes("O=Apple Inc.") || now < Date.parse(validFrom) || now > Date.parse(validTo)) return new Map<string, CryptoKey>();
  const key = await crypto.subtle.importKey("spki", publicKey.export({ type: "spki", format: "der" }) as Buffer<ArrayBuffer>, RSA, false, ["verify"]);
  return new Map([["", key]]);
}

/**
 * The key that a token names, or why there is none. A made-up name costs one fetch a minute, and a signer that is down one in 10 seconds.
 * Requests at the same moment fetch for themselves, because one request cannot wait for the fetch of another. The count of each visitor holds them.
 */
async function keyOf(signer: Signer, kid: string): Promise<CryptoKey | "wrong_sign_in" | "sign_in_unavailable"> {
  const { name: provider, keys: address, certificate, late } = signer;
  const now = Date.now();
  const have = kept.get(address) ?? { keys: new Map(), until: 0, asked: 0, failed: 0 };
  kept.set(address, have);
  const known = have.until > now;
  if (known) {
    const key = have.keys.get(kid);
    if (key) return key;
    if (certificate || now < have.asked + MINUTE) return "wrong_sign_in";
  }
  const older = () => (late && Date.now() < have.until + HOUR && have.keys.get(kid)) || "sign_in_unavailable";
  if (now < have.failed + 10 * SECOND) return older();
  try {
    // Only an answer starts the minute. A good token of a new key must not hear that it is wrong while that key is on its way, or did not come.
    Object.assign(have, await fetchKeys(signer), known && { asked: Date.now() });
  } catch (error) {
    const first = Date.now() >= have.failed + 10 * SECOND;
    have.failed = Date.now();
    if (!first) return older(); // Another request wrote it down.
    const { name, message } = error as Error;
    // The provider and the kind of failure. A message of ours has a status, and no other one is passed on.
    report({ event: "sign_in_keys_failed", provider, name, message: message.startsWith("Status ") ? message : undefined });
    return older();
  }
  return have.keys.get(kid) ?? "wrong_sign_in";
}

const header = z.object({ alg: z.literal("RS256"), kid: z.string().min(1).max(200), crit: z.undefined().optional() });
const claims = z.object({ iss: z.string(), aud: z.string(), sub: z.string().min(1).max(255), exp: z.number(), iat: z.number(), nonce: z.string().max(400).optional() });

/** One part of a token, or null. The message of a parser can quote what it read, so it goes nowhere. */
function part<Schema extends z.ZodType>(schema: Schema, text: string): z.output<Schema> | null {
  try {
    return schema.safeParse(JSON.parse(Buffer.from(text, "base64url").toString())).data ?? null;
  } catch {
    return null;
  }
}

/** Google and Apple give back the nonce as they got it. Many iOS games send its SHA-256 instead, in hex, as Google's guide for Apple does. */
const isNonce = (claim: string | undefined, nonce: string) => {
  const hash = createHash("sha256").update(nonce).digest();
  return claim !== undefined && [nonce, hash.toString("hex"), hash.toString("base64url")].includes(claim);
};

/**
 * What a token says, or why we do not believe it. For everything that is signed with RS256: worker/cloudflare-login.ts too.
 * What costs nothing is checked first. `wrong` looks at the claims, before any key is asked for.
 */
export async function readToken<Said extends { exp: number; iat: number }>(signer: Signer, token: string, claims: z.ZodType<Said>, wrong: (said: Said) => Reason | false): Promise<{ said: Said } | { no: Reason }> {
  const [head = "", body = "", signature = ""] = token.split(".");
  const [top, said] = [part(header, head), part(claims, body)];
  const now = Date.now() / SECOND;
  if (!top || !said || said.exp <= now - SKEW || said.iat > now + SKEW) return { no: "wrong_sign_in" };
  const no = wrong(said);
  if (no) return { no };
  const key = await keyOf(signer, top.kid);
  if (typeof key === "string") return { no: key };
  const good = await crypto.subtle.verify(RSA, key, Buffer.from(signature, "base64url"), new TextEncoder().encode(`${head}.${body}`));
  return good ? { said } : { no: "wrong_sign_in" };
}

/** The provider's own id of the person, or why not. */
export async function whoSigned(provider: "google" | "apple", token: string, clients: string[], nonce: string): Promise<{ who: string } | { no: Reason }> {
  const signer = PROVIDERS[provider];
  const read = await readToken(signer, token, claims, (said) => (!signer.issuers.includes(said.iss) ? "wrong_sign_in" : !clients.includes(said.aud) ? "wrong_client_id" : !isNonce(said.nonce, nonce) && "wrong_nonce"));
  return "no" in read ? read : { who: read.said.sub };
}

const GAME_CENTER_MINUTES = 10;

/**
 * The player whom Game Center signed for, or why not. Apple signs no nonce, so `once` goes to the app's object: the same signature counts once, until it is too old by itself.
 * What Apple signed is in its docs, under `fetchItems(forIdentityVerificationSignature:)`. They name no hash: SHA-256 is what its keys and its older call use.
 */
export async function whoIsInGameCenter({ player, bundle, key_url, signature, salt, timestamp }: GameCenterProof, bundles: string[]): Promise<{ who: string; once: { text: string; ends: number } } | { no: Reason }> {
  if (!bundles.includes(bundle)) return { no: "wrong_client_id" };
  const ends = timestamp + GAME_CENTER_MINUTES * MINUTE;
  if (ends <= Date.now() || timestamp > Date.now() + SKEW * SECOND) return { no: "wrong_sign_in" };
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(timestamp));
  const signed = Buffer.concat([Buffer.from(player + bundle), time, Buffer.from(salt, "base64")]);
  const key = await keyOf({ name: "game_center", keys: key_url, certificate: true }, "");
  if (typeof key === "string") return { no: key };
  if (!(await crypto.subtle.verify(RSA, key, Buffer.from(signature, "base64"), signed))) return { no: "wrong_sign_in" };
  // The signed bytes, and not the signature or the salt as they were sent: the same bytes can be written in more than one way.
  return { who: player, once: { text: `game center ${signed.toString("base64")}`, ends } };
}
