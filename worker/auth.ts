import { mcp } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { emailOTP } from "better-auth/plugins/email-otp";
import { env } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { alone, trail } from "./apps";
import { TAKES_NEW } from "./gate";
import { inboxOf, isThrowaway } from "./inbox";
import { lettersOf } from "./letters";
import { midnight, takeOne } from "./limit";
import { isOwner } from "./mail";
import { report } from "./report";
import { GOES_ON, isEnding, settings } from "./settings";

/** What an agent may do. A person can leave out "write", and gives "manage" only when they pick it. */
export const READ = "read";
export const WRITE = "write";
export const MANAGE = "manage"; // The settings of the studio and its apps, the spending limits, and what reaches players.

/** A keyed hash. A code and an email address are easy to guess from a plain one. */
export const sealed = (text: string) => createHmac("sha256", env.BETTER_AUTH_SECRET).update(text).digest("base64url");

/* Who may join: whoever has an invite, and anybody with a real address, up to `sign_ups_per_day`. The owner changes that on the desk, and zero closes it for people without an invite. The places free up at midnight UTC. */
const NEW_PEOPLE = "sign-up";
const ASKS = "codes asked for";
const nextHour = () => new Date().setUTCMinutes(60, 0, 0);
/**
 * Asking takes no place, so it has its own count: we must not become a way to mail strangers. An hour has as many asks as a day has places.
 * It starts again each hour, so whoever uses it up to keep others out must go on all day, and hears nothing for it.
 */
const asksAnHour = (places: number) => places && Math.max(20, places);

/** Today's places, and how many are taken. `invites`: whether an invite lets somebody in. `asked` is how much of this hour's asks is gone, from 0 to 1. `again`: when a full count starts anew. */
export async function newPeople(db: D1Database) {
  const { sign_ups_per_day, last_day } = await settings(db);
  const places = last_day ? 0 : Number(sign_ups_per_day) || 0; // Nobody new comes in once the service has a last day.
  const { results } = await db
    .prepare("SELECT id, value + 0 AS n FROM verification WHERE id IN (?, ?) AND expiresAt > ?")
    .bind(NEW_PEOPLE, ASKS, new Date().toISOString())
    .all<{ id: string; n: number }>();
  const count = (name: string) => results.find(({ id }) => id === name)?.n ?? 0;
  const left = Math.max(0, places - count(NEW_PEOPLE));
  const asked = places ? Math.min(1, count(ASKS) / asksAnHour(places)) : 0;
  return { places, left, asked, invites: !last_day, open: left > 0 && asked < 1, again: !places ? null : left ? nextHour() : midnight() };
}

/**
 * Counts one ask for a code, and says whether the hour had one left. It counts for every address, known or not, and before we look at it:
 * how many are gone shows on the sign-in page, so a count of strangers only would tell who has an account.
 */
export const countAsk = async () => takeOne(ASKS, asksAnHour((await newPeople(env.DB)).places), nextHour());

/** The name under which we remember that an inbox stays out: worker/ops.ts and worker/deletion.ts. */
export const barredHash = (email: string) => sealed(`barred ${inboxOf(email)}`);
/** The name under which an inbox has its count of new apps and studios of the day. A new account on the same inbox gets the same one. */
export const placeHash = (email: string) => sealed(`free place ${inboxOf(email)}`);
const isBarred = async (email: string) => !!(await env.DB.prepare("SELECT 1 FROM barred WHERE hash = ? AND until > ?").bind(barredHash(email), Date.now()).first());
export const mayJoin = async (email: string) => isOwner(email) || (!isThrowaway(email) && !(await isBarred(email)));
/** The same for somebody whom Cloudflare Access let in. Its policy is the list of who may join, so they need no place of the day and no invite. */
const mayJoinByCloudflare = async (email: string) => isOwner(email) || (!(await isEnding(env.DB)) && !(await isBarred(email)));

/** Codes a day for all the invites of one person. The id of the person comes after the name. */
export const FOR_INVITER = { name: "codes for invites by ", most: 20 };
/**
 * Who invited this address, with an invite that still works. Of several, one whose codes of the day are not used up, so that nobody can spoil the invite of somebody else. It lets them in when nobody else can join. The address is the one that a code goes to, or that a code has proved.
 * The studio must still take people, as in worker/people.ts.
 */
export const inviterOf = async (email: string) =>
  (await mayJoin(email))
    ? env.DB.prepare(`SELECT i.created_by FROM invite i JOIN workspace w ON w.id = i.workspace AND ${TAKES_NEW} WHERE i.email = ? AND i.expires > ? AND ${GOES_ON}
          ORDER BY EXISTS (SELECT 1 FROM verification v WHERE v.id = ? || i.created_by AND v.expiresAt > ? AND v.value + 0 >= ?), i.created DESC LIMIT 1`)
        .bind(email.toLowerCase(), Date.now(), FOR_INVITER.name, new Date().toISOString(), FOR_INVITER.most)
        .first<string>("created_by")
    : null;

/** Whether an address without an account and without an invite gets a code. */
export const mayAsk = async (email: string) => isOwner(email) || ((await newPeople(env.DB)).left > 0 && (await mayJoin(email)));
/** Whether an address that a code has proved may open an account. It takes one of the day's places. When none is left, an invite is enough. */
const takePlace = async (email: string) => isOwner(email) || ((await mayJoin(email)) && (await takeOne(NEW_PEOPLE, (await newPeople(env.DB)).places, midnight()))) || !!(await inviterOf(email));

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

/** How long a code works. */
export const CODE_LASTS = 10 * 60_000;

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
            if (!user.email || !user.emailVerified || !(await (context?.path === BY_CLOUDFLARE ? mayJoinByCloudflare : takePlace)(user.email))) throw new APIError("FORBIDDEN", { code: "SIGN_UP_CLOSED" });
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

// Wrangler checks that a secret has a name, not that it has a value. With an empty one, anybody could make our seals.
for (const name of ["BETTER_AUTH_SECRET", "PLAYER_HASH_KEY", "PLAYER_SECRET_KEY"] as const) if ((env[name] ?? "").length < 32) throw new Error(`${name} needs 32 characters or more.`);

/** The database of the request that runs, and not the one of the start, so that worker/meter.ts sees what a sign-in uses. */
const DB = new Proxy(env.DB, {
  get(_, name) {
    const own = Reflect.get(env.DB, name) as unknown;
    return typeof own === "function" ? own.bind(env.DB) : own;
  },
});
/** Built once, while the Worker starts. It costs about 14 ms, and a request on the free plan has 10. */
export const auth = betterAuth(authOptions(DB, env));
await auth.$context;
