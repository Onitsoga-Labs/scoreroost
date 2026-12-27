import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { HOUR } from "./app-object/day";
import type { Actor } from "./apps";
import type { AgentAsks, BrokenPage, Me, MyAgents } from "./contract";
import { connectionsOf, disconnect } from "./connection";
import { account } from "./account";
import { D1_FULL, copyFull } from "./guard";
import { handover } from "./handover";
import { takeOne } from "./limit";
import { isOwner } from "./mail";
import { mailNow } from "./mail-state";
import { type Place, isFrozen, lineOf, noAgent, noAgentIn, personOf, placesOf } from "./member";
import { RIGHTS, pages } from "./pages";
import { PAGE_NAMES } from "./page-names";
import { people } from "./people";
import { REASONS, type Reason } from "./reasons";
import { report } from "./report";
import { studios } from "./studios";
import { read, refuse, under } from "./wire";

/** What our own pages call. The person comes from the session cookie. `actor` is empty until pages.ts or people.ts has checked a studio: a person can be in none. */
export type Session = { id: string; createdAt: Date };
export type Pages = { Bindings: Env; Variables: { user: string; email: string; session: Session; actor: Actor; place: Place; via?: string } }; // `via`: an agent that works for the person, in by-agent.ts.
export const api = new Hono<Pages>();

/** What a person may still do when we stopped them: get a copy of their data, leave a studio, and delete the account (GDPR, articles 15 and 17). And what a player of a studio that they own has a right to: `RIGHTS`, whose gate looks at the role. */
const ALWAYS = /^\/api\/((me|account)(\/|$)|people\/[^/]+\/leave$)/;

const READS = /^(GET|HEAD) /;
/** What only takes away, and what a player or the person has a right to: a deletion, a copy, a no. Nothing holds these up. */
const TAKES = /^DELETE |\/(copy|delete|remove|remove-entry|remove-made|remove-goal|restricted|end-secrets|revoke|decline|leave|sign-out-others)$/;
/** What goes on too when the database of the whole copy has no writes or no room left: POSTs that only read, hiding a player, and the limits themselves, which have a count of their own (worker/limit.ts). */
const PASSES = /\/(limits|find|progress|league|history|hidden|invite)$/;

api.use(async (c, next) => {
  const person = await personOf(c.req.raw);
  if (!person) return c.json({ error: "signed_out", message: "Sign in first." }, 401);
  if (!ALWAYS.test(c.req.path) && !RIGHTS.test(c.req.path) && (await isFrozen(c.env.DB, person.user))) return c.json({ error: "frozen", message: REASONS.frozen }, 403);
  const call = `${c.req.method} ${c.req.path}`;
  const free = READS.test(call) || TAKES.test(call) || RIGHTS.test(c.req.path);
  // One count for each person, whatever they write to and in how many studios they are. It stores nothing.
  if (!free && !(await under(c.env.LIMIT_MCP, `pages ${person.user}`))) return refuse(c, "slow_down");
  // Reads wake the objects of the apps, and all studios share what a copy may use. A person's own page and copy are not counted.
  if (READS.test(call) && !TAKES.test(call) && !ALWAYS.test(c.req.path) && !(await under(c.env.LIMIT_VISITOR, `pages reads ${person.user}`))) return refuse(c, "slow_down");
  const stop = free || PASSES.test(call) ? null : await copyFull(c.env.DB, D1_FULL);
  if (stop) return refuse(c, "over_budget", stop);
  c.set("email", person.email);
  c.set("user", person.user);
  c.set("session", person.session);
  await next();
});

/** What the owner of the copy has to see on every page, also when mail cannot say it. */
const deskSign = async (env: Env) => {
  const [errors, { state }] = await Promise.all([env.DB.prepare("SELECT count(*) AS n FROM ops_error WHERE solved IS NULL").first<number>("n"), mailNow(env)]);
  return { errors: errors!, mail: state };
};
api.get("/me", async (c) => {
  const ops = isOwner(c.var.email);
  return c.json({ email: c.var.email, mcp: c.env.MCP_URL, ops, ...(ops && { desk: await deskSign(c.env) }) } satisfies Me);
});

/** A page that broke. Closed lists and numbers only, so nothing that was typed or shown can come along. */
const broken = z.strictObject({
  page: z.enum(PAGE_NAMES),
  name: z.string().regex(/^[A-Za-z]{1,40}$/),
  file: z.string().regex(/^[\w-]{1,60}\.js$/),
  line: z.int().min(0).max(1e7),
  column: z.int().min(0).max(1e8),
}) satisfies z.ZodType<BrokenPage>;
/** What a browser calls its errors. Any other name counts as "Error", so nobody chooses a word in the owner's mail or makes one cause after the other. */
const KINDS_OF_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "InternalError", "NotFoundError", "SecurityError", "QuotaExceededError"]);
const BROKEN_AN_HOUR = 10; // For one person. A page that breaks at each load is one cause.
api.post("/broken", bodyLimit({ maxSize: 1024, onError: (c) => refuse(c, "too_large") }), async (c) => {
  const asked = read(c, broken, await c.req.json().catch(() => undefined));
  if ("no" in asked) return asked.no;
  if (!(await takeOne(`pages that broke ${c.var.user}`, BROKEN_AN_HOUR, Date.now() + HOUR))) return refuse(c, "slow_down"); // With the id of the person, so it goes with the account.
  const { page, name, file, line, column } = asked.ok;
  report({ event: "page_broke", route: page, name: KINDS_OF_ERRORS.has(name) ? name : "Error", message: `${file}:${line}:${column}` });
  return c.json({ noted: true });
});
api.route("/apps", pages);
api.route("/people", people);
api.route("/studios", studios);
api.route("/studios/:workspace", handover);
api.route("/account", account);

/** Who asks for access, and where it can go. The name is what the agent calls itself. */
api.get("/agents/:client", async (c) => {
  const agent = await c.env.DB.prepare("SELECT name FROM oauthClient WHERE clientId = ?").bind(c.req.param("client")).first<{ name: string | null }>();
  if (!agent) return c.json({ error: "not_found" }, 404);
  const places = await placesOf(c.env.DB, c.var.user);
  const says = (why: Reason | null) => why && REASONS[why];
  return c.json({ name: agent.name, email: c.var.email, studios: places.map((place) => ({ ...lineOf(place), refused: says(noAgentIn(place)) })), refused: says(noAgent(places)) } satisfies AgentAsks);
});

const stop = async (c: Context<Pages>, client: string | null) => c.json({ stopped: await disconnect(c.env.DB, c.var.user, client) });
api.get("/agents", async (c) => c.json({ agents: await connectionsOf(c.env.DB, c.var.user) } satisfies MyAgents));
api.delete("/agents", (c) => stop(c, null));
api.delete("/agents/:client", (c) => stop(c, c.req.param("client")));
