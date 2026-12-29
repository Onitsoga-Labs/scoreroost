import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { auth, sealed } from "./auth";
import { address, checkBody, no, signInWithCode } from "./code";
import type { Door } from "./contract";
import { giveBack, isFull, midnight, takeOne } from "./limit";

/*
 * The way in for the owner of a copy that came from Cloudflare's deploy button. Nobody has a terminal there, and a new copy sends no email.
 * The person types a password into Cloudflare's form, and it becomes the secret SETUP_PASSWORD of their Worker. Any one will do. It lets in the owner, who is the address of OPS_ROOT_EMAIL, once.
 * It also ends when somebody comes in with Cloudflare's login, used or not: from then on nobody needs it.
 * A new value works once again. Whoever can write a secret of the Worker can also change its code, so this gives nobody more than they have.
 * Our own Worker, and a copy from `bun run setup`, have no such secret.
 */

const TRIES = 50; // A day, for one value, which can be short. A stranger who uses them up locks out nobody for good: a new value has a new count.
const FOR_GOOD = Date.UTC(2200, 0, 1);

/** Each value has its own two counts: whether it was used, and how often somebody tried. */
const countsOf = (password: string) => ({ used: `setup used ${sealed(`setup ${password}`)}`, tries: `setup tries ${sealed(`setup ${password}`)}` });

/** A space or a line end around the value is a slip of the hand, at Cloudflare or on our page. */
const secretOf = (env: Env) => env.SETUP_PASSWORD?.trim();

/** What the sign-in page hears of it. Nothing for a copy without this way in. */
export async function setupOf(env: Env): Promise<Door["setup"]> {
  if (!address.safeParse(env.OPS_ROOT_EMAIL).success) return "no_owner";
  const ours = secretOf(env);
  if (!ours) return undefined;
  return (await isFull(countsOf(ours).used, 1)) ? "used" : "open";
}

/** Cloudflare's login works, so the password has done its part, also when nobody used it. */
export async function endSetup(env: Env) {
  const ours = secretOf(env);
  if (ours) await takeOne(countsOf(ours).used, 1, FOR_GOOD);
}

export const setupBody = z.strictObject({ password: z.string().min(1).max(5000), oauth_query: checkBody.shape.oauth_query });

/** POST /auth/setup. The same answer for a wrong password and a used one, and for a copy without an owner. */
export async function signInWithPassword(env: Env, request: Request, { password, oauth_query }: z.infer<typeof setupBody>) {
  const ours = secretOf(env);
  const email = address.safeParse(env.OPS_ROOT_EMAIL).data;
  if (!email || !ours) return no("wrong_setup");
  const { used, tries } = countsOf(ours);
  if (!(await takeOne(tries, TRIES, midnight()))) return no("setup_tries");
  // Sealed, both have one length.
  const [one, two] = [password.trim(), ours].map((text) => Buffer.from(sealed(`setup ${text}`)));
  if (!timingSafeEqual(one!, two!)) return no("wrong_setup");
  if (!(await takeOne(used, 1, FOR_GOOD))) return no("wrong_setup"); // Taken before the sign-in, so that two at once cannot both use it.
  // From here on it is a sign-in like every other, with a code that nobody sees.
  try {
    const code = await (await auth()).api.createVerificationOTP({ body: { email, type: "sign-in" } });
    const answer = await signInWithCode(env, request, { email, code, oauth_query });
    if (!answer.ok) await giveBack(used);
    return answer;
  } catch (error) {
    await giveBack(used); // Nobody got in, so it was not used.
    throw error;
  }
}
