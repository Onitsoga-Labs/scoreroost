import { env } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { inboxOf, isThrowaway } from "./inbox";
import { isOwner } from "./mail";

/**
 * Better Auth, which is large: worker/better-auth.ts. It loads with the first call that needs it. So a machine that was asleep answers a game sooner, and only a sign-in or a page waits for it.
 * That happens once in each process. The free plan has 10 ms for a request, and lets a process go over that now and then.
 */
export const auth = async () => (await import("./better-auth")).auth;

/** What an agent may do. A person can leave out "write", and gives "manage" only when they pick it. */
export const READ = "read";
export const WRITE = "write";
export const MANAGE = "manage"; // The settings of the studio and its apps, the spending limits, and what reaches players.

/** A keyed hash. A code and an email address are easy to guess from a plain one. */
export const sealed = (text: string) => createHmac("sha256", env.BETTER_AUTH_SECRET).update(text).digest("base64url");

/* Who may join: nobody signs up. An admin adds an address (worker/add-login.ts), and only the owner of the copy and whoever Cloudflare lets in get a login by themselves. */

/** The name under which we remember that an inbox stays out: worker/ops.ts and worker/deletion.ts. */
export const barredHash = (email: string) => sealed(`barred ${inboxOf(email)}`);
/** The name under which an inbox has its count of new apps and studios of the day. A new account on the same inbox gets the same one. */
export const placeHash = (email: string) => sealed(`free place ${inboxOf(email)}`);
export const isBarred = async (email: string) => !!(await env.DB.prepare("SELECT 1 FROM barred WHERE hash = ? AND until > ?").bind(barredHash(email), Date.now()).first());
/** Whether an account may move to this address: worker/new-email.ts. */
export const mayJoin = async (email: string) => isOwner(email) || (!isThrowaway(email) && !(await isBarred(email)));

/** How long a code works. */
export const CODE_LASTS = 10 * 60_000;

// Wrangler checks that a secret has a name, not that it has a value. With an empty one, anybody could make our seals.
for (const name of ["BETTER_AUTH_SECRET", "PLAYER_HASH_KEY", "PLAYER_SECRET_KEY"] as const) if ((env[name] ?? "").length < 32) throw new Error(`${name} needs 32 characters or more.`);
