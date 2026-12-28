import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { matchedRoutes } from "hono/route";
import { z } from "zod";
import { appObject } from "./app-object";
import { toNextHour } from "./app-object/day";
import type { App } from "./apps";
import { midnight } from "./limit";
import { REASONS, type Reason, statusOf } from "./reasons";
import { boardPart, eventKey, playerId } from "./schemas";
import { CALLS, type Kind } from "./which-key";

/** What every call shares: which key opens it, how a body is read, and how we answer. It imports nothing that mounts a route, so every file may use it while it loads. */
export type Api = { Bindings: Env; Variables: { app: App } };

// The list is in a file of its own, because the docs read it on the build machine.
export { CALLS };
export const callOf = (c: Context) => {
  const method = c.req.method === "HEAD" ? "GET" : c.req.method;
  return matchedRoutes(c).map(({ path }) => CALLS[`${method} ${path}`]).find(Boolean);
};
/** Lets a player's right pass where the app is closed, and remembers why it is. */
export const passes = (c: Context, why: Reason) => {
  if (!callOf(c)?.right) return false;
  if (!c.get("closed")) c.set("closed", why);
  return true;
};
/** Why the app is closed for all other calls, when this one passed. */
export const closedBy = (c: Context): Reason | null => c.get("closed") ?? null;
/** For a call that passed: a yes, or anything else that gives, is refused as all other calls are. Null when it may go on. */
export const noYes = (c: Context) => {
  const why = closedBy(c);
  return why ? refuse(c, why) : null;
};
export const opens = (c: Context, kind: Kind) => !!callOf(c)?.by.includes(kind);

/** For the pages and the pictures that the Worker writes with headers of their own. The rest of the Worker gets these in app.ts, and our other pages in public/_headers. */
export const SAFE = { "X-Content-Type-Options": "nosniff", "Strict-Transport-Security": "max-age=31536000; includeSubDomains" };
/** No search engine lists the frames, the cards or the directory. At the launch: here and in public/_headers. */
export const UNLISTED = { "X-Robots-Tag": "noindex" };

/** A body of at most so many bytes. */
export const upTo = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => refuse(c, "too_large") });
export const small = upTo(4 * 1024);
/** The body as JSON. Broken JSON is one more way not to fit the description. */
export const json = (c: Context) => c.req.json().catch(() => undefined);
export const object = ({ env, var: { app } }: { env: Env; var: { app: App } }) => appObject(env, app);
/** One more for a count of one minute, or false when it is full. */
export const under = async (limit: RateLimit, key: string) => (await limit.limit({ key })).success;

export const toMidnight = () => Math.ceil((midnight() - Date.now()) / 1000);
/** A refusal has a code that never changes, and a sentence that says what to do. */
export function refuse(c: Context, error: Reason, more: { retry_after?: number; [name: string]: unknown } = {}) {
  if (error === "over_budget" || error === "half_used" || error === "too_many_copies" || error === "too_many_modules") c.header("Retry-After", String(toMidnight()));
  // A game reads that it must wait, and not whose limit it is.
  if (error === "over_budget" && callOf(c) && !callOf(c)!.by.includes("secret")) more = {};
  // At random, so that all who were refused in one moment do not come back in one.
  if (error === "slow_down") c.header("Retry-After", String(60 + Math.floor(Math.random() * 31)));
  if (error === "busy") c.header("Retry-After", String(2 + Math.floor(Math.random() * 9)));
  if (more.retry_after !== undefined) c.header("Retry-After", String(more.retry_after));
  // For games the part of the day opens by the hour. For a server all of it is open at once, so the next one is tomorrow's.
  if (error === "saves_share_used" || error === "friends_share_used" || error === "share_used") c.header("Retry-After", String(opens(c, "guest") || opens(c, "public") ? toNextHour(Date.now()) : toMidnight()));
  if (error === "games_share_used" || error === "no_new_players") c.header("Retry-After", String(toNextHour(Date.now())));
  // A game's part opens by the hour, and that of a server is there from midnight.
  if (error === "steam_busy") c.header("Retry-After", String(opens(c, "secret") ? toMidnight() : toNextHour(Date.now())));
  if (error === "too_many_steam_tries" || error === "creation_too_often") c.header("Retry-After", String(toMidnight()));
  if (error === "sign_in_unavailable") c.header("Retry-After", "10");
  if (error === "closed_for_now" || error === "online_full") c.header("Retry-After", "300");
  return c.json({ error, message: REASONS[error], ...more }, statusOf(error));
}

/** The answer names the field and the rule, and never repeats the value: it may be an email address. */
export const issuesOf = (error: z.ZodError) => error.issues.slice(0, 10).map(({ path, message }) => ({ field: path.join("."), message }));

/** Checks what came in. */
export function read<Schema extends z.ZodType>(c: Context, schema: Schema, value: unknown): { ok: z.output<Schema> } | { no: Response } {
  const parsed = schema.safeParse(value);
  return parsed.success ? { ok: parsed.data } : { no: refuse(c, "bad_request", { issues: issuesOf(parsed.error) }) };
}

/** The key of a call that counts once. */
export function keyOf(c: Context): { ok: string } | { no: Response } {
  const sent = read(c, z.strictObject({ "Idempotency-Key": eventKey }), { "Idempotency-Key": c.req.header("Idempotency-Key") });
  return "no" in sent ? sent : { ok: sent.ok["Idempotency-Key"] };
}

/** Passes on what the app's object said. */
export const answer = (c: Context, said: object) => {
  if (!("refused" in said) || typeof said.refused !== "string") return c.json(said);
  const { refused, ...more } = said;
  return refuse(c, refused as Reason, more);
};

/** Where the next page starts: score, tie-break and number of the last line. */
export const cursor = z
  .string()
  .regex(/^-?\d{1,16}\.-?\d{1,16}\.\d{1,16}$/, "Send the `next` of the page before.")
  .transform((text) => text.split(".").map(Number) as [number, number, number])
  .transform(([score, tiebreak, player]) => ({ score, tiebreak, player }));
export const cursorText = (spot: z.output<typeof cursor> | null) => spot && `${spot.score}.${spot.tiebreak}.${spot.player}`;
export const topPart = boardPart.extend({ limit: z.coerce.number().int().min(1).max(100).default(100), from: cursor.optional() });
/** A list of teams has no segments. */
export const teamsList = topPart.omit({ segment: true });
export const teamsPart = teamsList
  .extend({ team: playerId.optional(), player: playerId.optional() })
  .refine(({ team, player }) => team === undefined || player === undefined, "Send `team` or `player`, not both.");
