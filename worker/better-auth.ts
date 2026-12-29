import { mcp } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { emailOTP } from "better-auth/plugins/email-otp";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { alone, trail } from "./apps";
import { CODE_LASTS, MANAGE, READ, WRITE, isBarred, sealed } from "./auth";
import { lettersOf } from "./letters";
import { isOwner } from "./mail";
import { report } from "./report";
import { isEnding } from "./settings";

/* Sign-in for people and their agents. Only `auth` in worker/auth.ts loads this file: a plain import of it would make every start of the Worker slower. */

/** The same for somebody whom Cloudflare Access let in. Its policy is the list of who may join. */
const mayJoinByCloudflare = async (email: string) => isOwner(email) || (!(await isEnding(env.DB)) && !(await isBarred(email)));

/** The name of our own way in for worker/cloudflare-login.ts. Better Auth gives it to the hooks below, and no request can choose it. */
const BY_CLOUDFLARE = "/sign-in/cloudflare";
/** Opens a session for an address that Cloudflare proved. Better Auth's router leaves it out, so only our code can call it. No code is written, so two tabs at once do not disturb each other. */
const signInWithCloudflare = createAuthEndpoint(
  BY_CLOUDFLARE,
  // The mcp plugin reads `oauth_query`, and goes on with the question of an agent. A question that is over stops there, before any session.
  { method: "POST", body: z.object({ email: z.string(), until: z.number(), oauth_query: z.string().optional() }), metadata: { SERVER_ONLY: true } },
  async (c) => {
    const { internalAdapter } = c.context;
    const { email } = c.body;
    const known = async () => (await internalAdapter.findUserByEmail(email))?.user;
    const user =
      (await known()) ??
      (await internalAdapter.createUser({ email, emailVerified: true, name: "" }, { method: "cloudflare" }).catch(async (error) => {
        const other = await known(); // The other tab of a new person was first.
        if (!other) throw error;
        return other;
      }));
    const session = await internalAdapter.createSession(user.id);
    await setSessionCookie(c, { session, user });
    return c.json({ ok: true });
  },
);

type Config = Pick<Env, "AUTH_ORIGIN" | "MCP_URL" | "BETTER_AUTH_SECRET">;

/** Sign-in for developers, and OAuth for their agents. The migration is made from these options. */
export const authOptions = (database: BetterAuthOptions["database"], config: Config) =>
  ({
    appName: "ScoreRoost",
    database,
    // Fixed, never from the request. The issuer that agents see is this origin and path.
    baseURL: config.AUTH_ORIGIN,
    basePath: "/auth",
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.AUTH_ORIGIN],
    onAPIError: { errorURL: `${config.AUTH_ORIGIN}/signin` },
    telemetry: { enabled: false },
    // After a colon comes what it refused, and the other things it logs can hold an email address or a token. An error of the database names a table, never a value.
    logger: {
      level: "error",
      log: (_level, message, ...rest) => {
        const cause = rest.find((thing): thing is Error => thing instanceof Error)?.message;
        // A stranger can cause an "Invalid ..." with any address in a body, so it is no news. And it wants to read D1 while the Worker starts, which is not allowed. It does so again at the first request.
        if (!message.includes("at startup") && !message.startsWith("Invalid ")) report({ event: "auth_error", message: message.split(":")[0], cause: cause?.startsWith("D1_") ? cause : undefined });
      },
    },
    advanced: {
      // `__Host-` is stricter than the library's own `__Secure-`: no page on another subdomain can plant a session here. A browser takes it only over https.
      ...(config.AUTH_ORIGIN.startsWith("https:") ? { cookiePrefix: "__Host-scoreroost", defaultCookieAttributes: { secure: true } } : { cookiePrefix: "scoreroost" }),
      useSecureCookies: false, // It would put its own prefix in front.
      ipAddress: { disableIpTracking: true },
    },
    rateLimit: { enabled: false }, // It counts by IP address in the database. We use Cloudflare's limiter, which stores nothing.
    session: { expiresIn: 7 * 24 * 3600, disableSessionRefresh: true }, // Seven days from the sign-in at most, also for a copied cookie.
    // A code's row is found by the address, so the row holds a keyed hash of it.
    verification: { storeIdentifier: { default: "plain", overrides: { "sign-in-otp": { hash: async (name: string) => sealed(name) } } } },
    // We keep an email address. No name, no picture, no IP address and no browser.
    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => {
            // The sign-in page says why.
            if (!user.email || !user.emailVerified || !(await (context?.path === BY_CLOUDFLARE ? mayJoinByCloudflare : isOwner)(user.email))) throw new APIError("FORBIDDEN", { code: "SIGN_UP_CLOSED" });
            return { data: { ...user, name: "", image: null } };
          },
        },
      },
      session: {
        create: {
          before: async (session, context) => {
            // It never outlives what Cloudflare vouched for.
            const expiresAt = context?.path === BY_CLOUDFLARE ? new Date(Math.min(session.expiresAt.getTime(), context.body.until)) : session.expiresAt;
            return { data: { ...session, expiresAt, ipAddress: null, userAgent: null } };
          },
          // The new cookie takes the place of the one that the browser sent, and then nobody could sign that session out any more. So it ends here.
          // shortcut: two sign-ins of one browser at the same moment both end the old session only, so one of the two new ones stays until its end. Nobody holds its cookie, and "End all others" on the account page ends it. Do more when that extra session in the count confuses people.
          // The line says that somebody signed in, and when. No address and no browser. It stays when the session is gone, so that a person can see a sign-in that was not theirs.
          after: async (session, context) => {
            await env.DB.batch([
              trail(env.DB, alone(session.userId), "session.start", null, true),
              // Whoever Cloudflare let in proved the address too. A code did so before.
              env.DB.prepare('UPDATE "user" SET emailVerified = 1 WHERE id = ? AND emailVerified = 0').bind(session.userId),
              env.DB.prepare("INSERT INTO last_sign_in (user, month) VALUES (?, ?) ON CONFLICT DO UPDATE SET month = excluded.month, warned = NULL").bind(session.userId, new Date().toISOString().slice(0, 7)),
            ]);
            const old = await context?.getSignedCookie(context.context.authCookies.sessionToken.name, context.context.secret);
            if (old) await env.DB.prepare("DELETE FROM session WHERE token = ?").bind(old).run();
          },
        },
      },
    },
    plugins: [
      mcp({
        resource: config.MCP_URL,
        loginPage: `${config.AUTH_ORIGIN}/signin`,
        consentPage: `${config.AUTH_ORIGIN}/connect`,
        disableJwtPlugin: true, // The tokens are random texts, and D1 has their hash. So a stopped connection ends at once. After a renewal it also has a sealed copy of the new ones, until the next cleanup.
        scopes: [READ, WRITE, MANAGE, "offline_access"],
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 3600,
        refreshTokenExpiresIn: 90 * 24 * 3600,
        refreshTokenReuseInterval: 30,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        resourceSeedScope: "process",
      }),
      // Sign-in by a code. Its routes stay closed in app.ts. worker/code.ts decides who gets a code, sends it, and passes on only a right one.
      // 8 of 32 signs, so guessing is hopeless and we count no tries. With six digits we must count them, and then any stranger could use up the tries of somebody else.
      emailOTP({
        generateOTP: () => lettersOf(8),
        expiresIn: CODE_LASTS / 1000,
        storeOTP: { hash: async (code) => sealed(code) },
        sendVerificationOTP: async () => {
          throw new Error("worker/code.ts sends the mail");
        },
      }),
      { id: "cloudflare", endpoints: { signInWithCloudflare } },
    ],
  }) satisfies BetterAuthOptions;

/**
 * The database of the request that runs, and not the one of the start, so that worker/meter.ts sees what a sign-in uses.
 * It answers nothing while this file loads. Better Auth would read it then and wait, inside the first request that needs a sign-in. If that person leaves before the answer, the file never ends to load, and nobody could sign in until Cloudflare starts the program again: scripts/starts.ts tries it.
 * Better Auth reads the same again in the first call that needs it.
 */
let loaded = false;
const store = () => {
  if (!loaded) throw new Error("The sign-in is still loading");
  return env.DB;
};
const DB = {
  prepare: (query) => store().prepare(query),
  batch: (statements) => store().batch(statements),
  exec: (query) => store().exec(query),
} as D1Database;
/** Built once, while this file loads. */
export const auth = betterAuth(authOptions(DB, env));
await auth.$context;
loaded = true;
