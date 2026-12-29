import { z } from "zod";
import { auth } from "./auth";
import { address, whyOf } from "./code";
import type { CloudflareLogin } from "./contract";
import { ownPage } from "./own-page";
import { SKEW, readToken } from "./provider-token";
import type { Reason } from "./reasons";
import { report } from "./report";
import { endSetup } from "./setup-password";

/*
 * Cloudflare's login, for a copy. Cloudflare Access guards /auth/cloudflare and nothing else, and sends a signed token along.
 * Of the token we read the address and the times. Nothing of it is stored, logged or put into an address.
 */

/** Whether people sign in with Cloudflare. Only the word "codes" says no, so that a typing mistake opens nothing. */
export const byCloudflare = (env: Env) => env.SIGN_IN !== "codes";

/** The team and the application, or null when one of them cannot be right. */
const accessOf = ({ ACCESS_TEAM: team, ACCESS_AUD: aud }: { ACCESS_TEAM?: string; ACCESS_AUD?: string }) =>
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(team ?? "") && /^[0-9a-f]{64}$/.test(aud ?? "") ? { team: team!, aud: aud! } : null;

/** What the pages hear of it. The team's host is no secret: Cloudflare shows it to everybody who opens the guarded address. */
export const loginOf = (env: Env): CloudflareLogin | undefined => (byCloudflare(env) ? { team: accessOf(env)?.team ?? null } : undefined);

// A service token has no address, and the token of the whole team has another type.
// Only plain letters in the address: in lower case, the Kelvin sign becomes a k, and that is the address of somebody else.
const claims = z.object({ iss: z.string(), aud: z.array(z.string()), type: z.literal("app"), email: z.string().regex(/^[\x21-\x7e]+$/).pipe(address), exp: z.number(), iat: z.number(), nbf: z.number().optional() });

/** Who came through Cloudflare, and until when it vouches for them. */
async function whoCame(env: Env, request: Request): Promise<{ email: string; until: number } | { no: Reason }> {
  const access = accessOf(env);
  if (!access) return { no: "login_not_set_up" };
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { no: "not_guarded" };
  const issuer = `https://${access.team}`;
  // Our session ends with the token, so one that is over opens nothing, however the clocks differ.
  const read = await readToken({ name: "cloudflare", keys: `${issuer}/cdn-cgi/access/certs` }, token, claims, ({ iss, aud, exp, nbf = 0 }) => {
    const now = Date.now() / 1000;
    return (iss !== issuer || !aud.includes(access.aud) || exp <= now || nbf > now + SKEW) && "wrong_sign_in";
  });
  if ("no" in read) return { no: read.no === "sign_in_unavailable" ? "cloudflare_unavailable" : "wrong_cloudflare_token" };
  return { email: read.said.email, until: read.said.exp * 1000 };
}

type Said = { url?: string; code?: string; error?: string };

/**
 * GET /auth/cloudflare. Opens our session for whoever Cloudflare let in, and sends the browser to `next`, or on with the question of an agent.
 * Every refusal ends on /signin with one word, and that page never goes on by itself. So nothing here can turn in a circle.
 */
export async function signInWithCloudflare(env: Env, request: Request, tooFast: boolean): Promise<Response> {
  const { search, searchParams } = new URL(request.url);
  const question = searchParams.has("client_id") ? search.slice(1) : undefined;
  const next = searchParams.has("next") ? ownPage(searchParams.get("next")) : undefined;
  const to = (page: string) => new Response(null, { status: 302, headers: { Location: new URL(page, env.AUTH_ORIGIN).href } });
  const refuse = (why: Reason | "wrong_question"): Response => {
    const back = new URLSearchParams(question ?? (next && { next }));
    back.set("error", why);
    return to(`/signin?${back}`);
  };
  if (tooFast) return refuse("slow_down");
  const who = await whoCame(env, request);
  if ("no" in who) return refuse(who.no);
  // Only the cookie of the browser goes along: Better Auth ends the session that it opened.
  const headers = new Headers({ Accept: "application/json", Cookie: request.headers.get("Cookie") ?? "" });
  try {
    const res = await (await auth()).api.signInWithCloudflare({ body: { ...who, oauth_query: question }, headers, asResponse: true });
    const said = await res.json<Said>();
    const page = new URL(question ? (said.url ?? "") : (next ?? "/app"), env.AUTH_ORIGIN);
    // The answer to an agent is a page of ours. Anything else would lead to an address that a stranger registered.
    const answer = !res.ok ? refuse(whyOf(said) ?? "internal") : page.origin === new URL(env.AUTH_ORIGIN).origin ? to(page.href) : refuse("wrong_question");
    // Also with a refusal: a session that was opened must not stay without its cookie.
    for (const cookie of res.headers.getSetCookie()) answer.headers.append("Set-Cookie", cookie);
    if (res.ok) await endSetup(env).catch(() => {}); // The person is in, and the next sign-in tries it again.
    return answer;
  } catch (error) {
    // It throws for a question that is over, because that stops before the sign-in.
    const why = (error as Error).name === "APIError" && whyOf((error as { body?: unknown }).body as Said);
    if (why) return refuse(why);
    const { name, message } = error as Error;
    // An error of the database names a table, never a value.
    report({ event: "cloudflare_sign_in_failed", name, message: message.startsWith("D1_") ? message : undefined });
    return refuse("internal");
  }
}
