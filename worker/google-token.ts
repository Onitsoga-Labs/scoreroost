import { createHash } from "node:crypto";
import { z } from "zod";
import { SKEW, isDown } from "./provider-token";
import { WAIT, bodyOf } from "./steam";

/**
 * Signs in to Google as the developer's service account, for push and for purchases. We sign a short text with the account's key, and Google gives a token for it.
 * The key and the token are never stored here, logged or in an error.
 */
const TOKEN = "https://oauth2.googleapis.com/token";
const HOUR = 3600; // The longest that Google takes.
const EARLY = 300; // Seconds before its end at which a token is not used any more.
const MOST_BYTES = 16 * 1024;
const MOST_TOKENS = 500;

/** The bytes of a private key in PKCS #8, from the text of a file with its first and last line, or without them. */
export const keyBytes = (text: string) => Buffer.from(text.replace(/-----[A-Z ]+-----|\s/g, ""), "base64");

const granted = z.object({ access_token: z.string().min(1).max(4096), expires_in: z.number().positive() });
/** For this isolate, by a hash of the account, its key and the scope. */
const tokens = new Map<string, { token: string; until: number }>();
export const forgetGoogleTokens = () => tokens.clear(); // For the tests.

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** "refused": Google does not take this account or its key. "silent": no answer that we can use, so try again later. */
export async function googleToken(account: { email: string; private_key: string }, scope: string): Promise<{ token: string } | { failed: "refused" | "silent" }> {
  const name = createHash("sha256").update(JSON.stringify([account.email, account.private_key, scope])).digest("base64url");
  const known = tokens.get(name);
  const now = Math.floor(Date.now() / 1000);
  if (known && known.until > now) return { token: known.token };

  let signed: string;
  try {
    const key = await crypto.subtle.importKey("pkcs8", keyBytes(account.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const said = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: account.email, scope, aud: TOKEN, iat: now - SKEW, exp: now - SKEW + HOUR })}`;
    signed = `${said}.${Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, Buffer.from(said))).toString("base64url")}`;
  } catch {
    return { failed: "refused" }; // This text is no key.
  }
  try {
    const res = await fetch(TOKEN, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signed }),
      redirect: "manual",
      signal: AbortSignal.timeout(WAIT),
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      return { failed: isDown(res.status) ? "silent" : "refused" };
    }
    const { data } = granted.safeParse(await bodyOf(res, MOST_BYTES));
    if (!data) return { failed: "silent" };
    if (tokens.size >= MOST_TOKENS) tokens.clear();
    tokens.set(name, { token: data.access_token, until: now + data.expires_in - EARLY });
    return { token: data.access_token };
  } catch {
    return { failed: "silent" };
  }
}
