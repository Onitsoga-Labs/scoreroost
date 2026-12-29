import { type Context, type ErrorHandler, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import { api } from "./api";
import { appObject } from "./app-object";
import { AWAY } from "./app-object/store";
import { runBy } from "./settings";
import { MANAGE, WRITE, auth } from "./auth";
import { card } from "./card";
import { byCloudflare, loginOf, signInWithCloudflare } from "./cloudflare-login";
import { setupBody, setupOf, signInWithPassword } from "./setup-password";
import { askBody, checkBody, nextPuzzle, sendCode, signInWithCode, solved } from "./code";
import { askEachTime, connectionOf, letIn, renew, signInFirst } from "./connection";
import { boardPage, embed } from "./embed";
import { directory, isOpen } from "./directory";
import { D1_FULL, copyFull } from "./guard";
import { NEW_AGENTS, midnight, takeOne, visitorOf } from "./limit";
import { SETUP_BYTES } from "./numbers";
import { canMail, notify } from "./mail";
import { sendersOf } from "./mail-state";
import { pictures } from "./pictures";
import { links } from "./link-page";
import { play } from "./play-page";
import type { CodeSent, Door } from "./contract";
import { isFrozen, personOf, pickedFrom, placesOf } from "./member";
import { hasDesk, ops } from "./ops";
import { publicReads } from "./public";
import { REASONS } from "./reasons";
import { report } from "./report";
import { v1 } from "./v1";
import { refuse as refuseCall } from "./wire";

/** The caller learns that it failed, never why. Our log gets the cause, without anything that can hold a player's id. */
export const onError: ErrorHandler = (error, c) => {
  // Hono throws these for a request it cannot read, such as broken JSON. That is the caller's fault, so it is not logged as ours.
  if (error instanceof HTTPException && error.status < 500) return c.json({ error: "bad_request", message: REASONS.bad_request }, error.status);
  // A call that came through just before the app went to an earlier minute: worker/backup.ts. Nothing was written.
  if (error.message.endsWith(AWAY)) return c.json({ error: "closed_for_now", message: REASONS.closed_for_now }, 503, { "Retry-After": "300" });
  report({
    event: "request_failed",
    method: c.req.method,
    route: routePath(c), // The pattern, not the URL.
    ray: c.req.header("CF-Ray"),
    name: error.name,
    // A JSON error quotes the text it could not read. The first line of a stack repeats the message.
    message: error instanceof SyntaxError ? undefined : error.message,
    stack: error.stack?.split("\n").filter((line) => line.startsWith("    at ")),
  });
  // An app's object or D1 has more calls than it can take. Never tried again from here: that would add to them.
  if ((error as { overloaded?: boolean }).overloaded === true || /is overloaded/i.test(error.message)) return refuseCall(c, "busy");
  return c.json({ error: "internal", message: REASONS.internal }, 500);
};

export const app = new Hono<{ Bindings: Env }>();

// The pages that the Worker writes, each with its own headers. They stand before the headers below: the embed has to be framed.
app.route("/embed", embed);
app.route("/b", boardPage);
app.route("/card", card);
app.route("/play", play);
app.route("/i", links);
app.route("/picture", pictures); // A logo, with headers of its own.

// The directory writes pages too. While it is off, its addresses fall through and are "not found" like any other.
directory.onError(onError);
app.use("/apps/*", async (c, next) => ((await isOpen(c.env.DB)) ? directory.fetch(c.req.raw, c.env, c.executionCtx) : next()));

// Everything else that the Worker answers is data. Our other pages get their headers from public/_headers.
const secure = secureHeaders({
  contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  xFrameOptions: "DENY",
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
});
// The answer that opens a WebSocket (worker/calls/online.ts) goes out as it is: its headers cannot change, and nobody reads them.
app.use(async (c, next) => {
  await next();
  if (c.res.status !== 101) await secure(c, async () => {});
});

// Nothing is cached unless a route says so.
app.use(async (c, next) => {
  await next();
  if (c.res.status !== 101 && !c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
});

// A browser may only write from our own pages. /v1 takes keys, not cookies, so it sits outside this gate.
app.use("/api/*", async (c, next) => {
  const reads = ["GET", "HEAD", "OPTIONS"].includes(c.req.method);
  if (!reads && c.req.header("Origin") !== new URL(c.req.url).origin) return c.json({ error: "forbidden" }, 403);
  await next();
});

// The code of the ops desk says how we run the service, so only the owner gets the file. wrangler.app.jsonc sends its address here first.
app.get("/assets/:desk{ops-.+}", async (c) => {
  if (!(await hasDesk(c.req.raw))) return c.notFound();
  const file = await c.env.ASSETS.fetch(c.req.raw);
  return new Response(file.body, { status: file.status, headers: { "Content-Type": file.headers.get("Content-Type") ?? "text/javascript" } });
});

let healthy = 0; // Until when the last good answer stands, so that a flood of this call reads nothing.
app.get("/health", async (c) => {
  if (healthy < Date.now()) {
    await c.env.DB.prepare("SELECT 1").run();
    // The database, and one app object. No app has a name this short, because an app id has 16 characters.
    await appObject(c.env, { id: "health", jurisdiction: "eu" }).ping();
    healthy = Date.now() + 10_000;
  }
  return c.json({ ok: true });
});

// What the sign-in page needs to know before anybody types. Public, so it stands before the gate of /api.
app.get("/api/door", async (c) => {
  if (await tooFast(c)) return slowDown(c);
  return c.json({ ready: !byCloudflare(c.env) && (await canMail(c.env)), signed_in: !!(await personOf(c.req.raw)), run_by: await runBy(c.env.DB), cloudflare: loginOf(c.env), setup: await setupOf(c.env) } satisfies Door);
});
app.route("/v1/public", publicReads); // Before the gate for secret keys. It has its own.
app.route("/v1", v1);
app.route("/api/ops", ops); // Its own gate, which answers 404 to everybody but the owner.
app.route("/api", api);

/* Sign-in, for people and for their agents. Only the calls below exist. Better Auth has many more, and each is a way in that nobody watches. */

/** Hands on only the fields that we use. Better Auth stores the rest as it is, and a stranger can put anything there. */
const only = async (c: Context, schema: z.ZodType) => {
  const body = schema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_client_metadata", error_description: REASONS.bad_request }, 400);
  const until = midnight();
  // Taken before the registration, so that two at once cannot both have the last place.
  // Strangers register, so they stop first when the database has few writes left.
  if ((await copyFull(c.env.DB, D1_FULL, true)) || !(await takeOne(NEW_AGENTS.name, NEW_AGENTS.most, until)))
    return c.json({ error: "temporarily_unavailable", error_description: "Too many agents registered today. Try again after midnight UTC." }, 429, { "Retry-After": `${Math.ceil((until - Date.now()) / 1000)}` });
  const headers = new Headers(c.req.raw.headers);
  headers.delete("Content-Length");
  // One that Better Auth refuses keeps its place: it cost its rows too, and a stranger who sends only wrong ones must meet the end of the day as well.
  return (await auth()).handler(new Request(c.req.url, { method: "POST", headers, body: JSON.stringify(body.data) }));
};
const words = z.array(z.string().max(40)).max(5).optional();
/** The name that an agent gives itself, as a person sees it when they are asked. Without what nobody sees: such a sign can turn the words after it around, and a name of nothing else would look empty. */
const seen = (name: string) => name.replace(/\s+/g, " ").replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, "").trim().slice(0, 80) || undefined;
const agent = z.object({
  client_name: z.string().transform(seen).optional(),
  // The usual mistakes stop here, before a place is taken. Better Auth has the whole rule.
  redirect_uris: z.array(z.string().max(300).refine((uri) => URL.canParse(uri) && !/^(javascript|data|vbscript):/i.test(uri))).min(1).max(10),
  grant_types: words,
  response_types: words,
  token_endpoint_auth_method: z.string().max(40).optional(),
  scope: z.string().max(200).optional(),
  application_type: z.string().max(20).optional(),
});

const ours = (c: Context) => c.req.header("Origin") === new URL(c.env.AUTH_ORIGIN).origin;
/** For calls that anybody can make without a key. The address is only counted for a minute, and never stored. */
const tooFast = async (c: Context<{ Bindings: Env }>) => !(await c.env.LIMIT_OPEN.limit({ key: visitorOf(c.req.raw) })).success;
/** The same for the calls of agents that connect, with a count of their own: they must not use up the sign-in of the person at the same address. */
const slowly: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => ((await c.env.LIMIT_OPEN.limit({ key: `agent ${visitorOf(c.req.raw)}` })).success ? next() : slowDown(c));
const slowDown = (c: Context) => c.json({ error: "slow_down", message: "Too many tries. Wait a minute." }, 429, { "Retry-After": "60" });
const toAuth = async (c: Context) => (await auth()).handler(c.req.raw);

/* Sign-in with a code by email. worker/code.ts has the rules. */
const refuse = (c: Context, error: "bad_request" | "forbidden" | "bot_check" | "not_found", status: 400 | 403 | 404) => c.json({ error, message: REASONS[error] }, status);
const small = bodyLimit({ maxSize: 8 * 1024 });
/** The body of a call from our sign-in page, or the answer that refuses it. */
const asked = async <T>(c: Context<{ Bindings: Env }>, schema: z.ZodType<T>) => {
  if (!ours(c)) return { no: refuse(c, "forbidden", 403) };
  const body = schema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return { no: refuse(c, "bad_request", 400) };
  return (await tooFast(c)) ? { no: slowDown(c) } : { ok: body.data };
};
// With Cloudflare's login nobody gets a code by mail, also while its settings are wrong. Else somebody who was taken off its list would come back in with one.
const mailed: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => (byCloudflare(c.env) ? refuse(c, "not_found", 404) : next());
app.get("/auth/puzzle", mailed, async (c) => ((await tooFast(c)) ? slowDown(c) : c.json(nextPuzzle())));
app.post("/auth/code", mailed, small, async (c) => {
  if (!(await sendersOf(c.env)).from) return refuse(c, "not_found", 404);
  const body = await asked(c, askBody);
  if ("no" in body) return body.no;
  if (!(await solved(body.ok))) return refuse(c, "bot_check", 403);
  // Nothing about the address is read before the answer, so that it is the same, and as fast, for everybody.
  c.executionCtx.waitUntil(sendCode(c.env, body.ok.email));
  return c.json({ sent: true } satisfies CodeSent);
});
// Open without email and with Cloudflare's login too: `bun run code` of scripts/install.ts writes a code into the database of a copy.
app.post("/auth/code/check", small, async (c) => {
  const body = await asked(c, checkBody);
  return "no" in body ? body.no : signInWithCode(c.env, c.req.raw, body.ok);
});
// Open only in a copy that has such a password: worker/setup-password.ts.
app.post("/auth/setup", small, async (c) => {
  if (!c.env.SETUP_PASSWORD) return refuse(c, "not_found", 404);
  const body = await asked(c, setupBody);
  return "no" in body ? body.no : signInWithPassword(c.env, c.req.raw, body.ok);
});
app.get("/auth/cloudflare", async (c) => (byCloudflare(c.env) ? signInWithCloudflare(c.env, c.req.raw, await tooFast(c)) : refuse(c, "not_found", 404)));
app.post("/auth/sign-out", small, (c) => (ours(c) ? toAuth(c) : c.json({ error: "forbidden" }, 403)));
// The answer is a page of ours: sign-in, or the question. A wrong request would go straight to the address that a stranger registered, so a link to us could lead anywhere.
app.get("/auth/oauth2/authorize", slowly, async (c) => {
  const answer = await (await auth()).handler(await askEachTime(c.env, c.req.raw));
  const to = answer.headers.get("Location");
  const { origin } = new URL(c.env.AUTH_ORIGIN);
  return !to || new URL(to, origin).origin === origin ? answer : c.redirect(`${origin}/signin?error=wrong_question`);
});
app.post("/auth/oauth2/register", bodyLimit({ maxSize: 16 * 1024 }), slowly, (c) => only(c, agent));
// Better Auth writes what it refuses straight to the console, past our own log, so another kind of body stops here.
const formOnly: MiddlewareHandler = async (c, next) => (c.req.header("Content-Type")?.split(";")[0]!.trim().toLowerCase() === "application/x-www-form-urlencoded" ? next() : c.json({ error: "invalid_request", error_description: "Send a form: application/x-www-form-urlencoded." }, 400));
app.post("/auth/oauth2/token", bodyLimit({ maxSize: 16 * 1024 }), slowly, formOnly, async (c) => renew(c.env, c.req.raw, (await auth()).handler));
app.post("/auth/oauth2/revoke", bodyLimit({ maxSize: 16 * 1024 }), slowly, formOnly, toAuth);
app.post("/auth/oauth2/consent", bodyLimit({ maxSize: 16 * 1024 }), slowly, async (c) => {
  if (!ours(c)) return c.json({ error: "forbidden" }, 403);
  const person = await personOf(c.req.raw);
  if (!person) return c.json({ error: "signed_out" }, 401);
  const answer = z.object({ accept: z.boolean(), oauth_query: z.string(), scope: z.string().optional(), studio: z.string().optional() }).safeParse(await c.req.raw.clone().json().catch(() => null));
  // Without `scope` Better Auth would give all that was asked for. So a yes always says what it is for.
  if (!answer.success || (answer.data.accept && answer.data.scope === undefined)) return c.json({ error: "bad_request", message: REASONS.bad_request }, 400);
  const question = new URLSearchParams(answer.data.oauth_query);
  const client = question.get("client_id");
  if (!answer.data.accept || !client) return toAuth(c);
  if (await isFrozen(c.env.DB, person.user)) return c.json({ error: "frozen", message: REASONS.frozen }, 403);
  const picked = pickedFrom(await placesOf(c.env.DB, person.user), answer.data.studio);
  if ("no" in picked) return c.json({ error: picked.no, message: REASONS[picked.no] }, picked.status);
  // Better Auth reads the same body, and drops `studio`, which it does not know.
  const response = await letIn(c.env.DB, person.user, client, picked.place.id, () => toAuth(c));
  if (!response.ok) return response;
  const given = answer.data.scope!.split(" ");
  if (given.includes(WRITE)) c.executionCtx.waitUntil(notify(c.env, person.user, given.includes(MANAGE) ? "agent_manage" : "agent"));
  return response;
});
// Better Auth also names its call that looks into a token. That one is closed here, so nobody is sent there.
app.get("/.well-known/oauth-authorization-server/auth", async (c) => {
  const answer = await toAuth(c);
  if (!answer.ok) return answer;
  const about = Object.entries(await answer.json<object>()).filter(([name]) => !name.startsWith("introspection_"));
  const headers = new Headers(answer.headers);
  headers.delete("Content-Length");
  return new Response(JSON.stringify(Object.fromEntries(about)), { status: answer.status, headers });
});
app.get("/.well-known/oauth-protected-resource", toAuth);
app.get("/.well-known/oauth-protected-resource/mcp", toAuth);

app.all("/mcp", bodyLimit({ maxSize: SETUP_BYTES }), async (c) => {
  const resource = new URL(c.env.MCP_URL);
  if (new URL(c.req.url).host !== resource.host) return c.notFound();
  if (c.req.method === "GET" && !c.req.header("Authorization") && c.req.header("Accept")?.includes("text/html"))
    return c.text(`This address is for coding agents. Add it to yours as an MCP server: ${resource.href}\n`);
  // An agent sends no Origin. A web page always does.
  if (c.req.header("Origin") !== undefined && !ours(c)) return c.json({ error: "forbidden" }, 403);
  const connection = await connectionOf(c.env, c.req.raw);
  if (!connection) return signInFirst(c.env, c.req.raw);
  if (!(await c.env.LIMIT_MCP.limit({ key: `${connection.user} ${connection.via}` })).success) return slowDown(c);
  // The older version lets an agent put a hundred calls in one request, and the limit would count them as one.
  if (c.req.method === "POST" && Array.isArray(await c.req.raw.clone().json().catch(() => null))) return c.json({ jsonrpc: "2.0", error: { code: -32600, message: "Send one call in each request." }, id: null }, 400);
  // Large, so it loads with the first call of an agent: `auth` in worker/auth.ts says why.
  return (await import("./mcp")).mcpHandler.fetch(c.req.raw, { authInfo: { token: "", clientId: connection.via, scopes: [], resource, extra: connection } });
});

// The links that the tool make_link hands out: worker/agent-links.ts.
app.all("/mcp/file", async (c) => (await import("./agent-links")).fileLink(c));

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError(onError);
