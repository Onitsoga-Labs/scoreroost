import { WorkerEntrypoint, env, exports } from "cloudflare:workers";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { appObject } from "./app-object";
import type { Pass } from "./app-object/made";
import type { Cut } from "./app-object/view";
import { type App, faceOf } from "./apps";
import { gameFriends } from "./calls/friends";
import { guests } from "./calls/guests";
import { online } from "./calls/online";
import { gameSaves } from "./calls/saves";
import { signIn } from "./calls/sign-in";
import { visitorOf } from "./limit";
import { oneMore } from "./meter";
import { FOR_CHILDREN } from "./profile";
import { appForRead, appOfPublicKey, isOpen, openCursor, playerOfToken, sealCursor } from "./public-keys";
import { boardPart, friendsPart, leagueKey, progressPart, publicOpen, serverOpen } from "./schemas";
import { closedFor, onlyHttps, stopped } from "./v1";
import { answer, callOf, cursor, cursorText, object, opens, passes, read, refuse, teamsList, topPart } from "./wire";

/**
 * For a web page or a game without a server: /v1/public/:key/... It reads only boards that are public, and no line holds a player's id.
 * A game may also write here, with guests that it makes itself, to boards with `unchecked`: calls/guests.ts. Players sign in with Google or Apple here: calls/sign-in.ts.
 * The key, the app and the website are checked on every request. Only then may a cached answer go out.
 */
// A cursor that is not ours becomes an empty text, and that is refused like any other wrong one.
const from = z.string().transform((sealed) => openCursor(sealed) ?? "").pipe(cursor).optional();
const PARTS = {
  top: topPart.extend({ from }),
  teams: teamsList.extend({ from }),
  view: boardPart,
  buckets: boardPart,
};
type What = keyof typeof PARTS;
/** Enough of an app to reach its object. */
type Place = Pick<App, "id" | "jurisdiction">;

/** The player of a token, or why not. The object has the last word: a token that is older than the end of the player's secrets, or than their deletion, opens nothing. The player is counted first, then the address, because one person can have many guests, and the app last, so that one who asks too often does not use up what the app has. */
export async function playerIn(env: Env, { id }: Place, request: Request): Promise<Pass | { no: "bad_player_token" | "slow_down" }> {
  const pass = playerOfToken(id, /^Bearer (\S+)$/.exec(request.headers.get("Authorization") ?? "")?.[1] ?? "");
  if (pass === null) return { no: "bad_player_token" };
  const fits = (await env.LIMIT_PLAYER.limit({ key: `${id} ${pass.player}` })).success && (await env.LIMIT_VISITOR.limit({ key: `mine ${id} ${visitorOf(request)}` })).success && (await env.LIMIT_PLAYERS.limit({ key: id })).success;
  return fits ? pass : { no: "slow_down" };
}
/** The same for a visitor without a token: the public key stands in every page that shows a board, so anybody can ask with it. Visitors have a total of their own, so that strangers cannot shut out the players. */
export const roomFor = async (env: Env, app: string, visitor: string) =>
  (await env.LIMIT_VISITOR.limit({ key: `${app} ${visitor}` })).success && (await env.LIMIT_PUBLIC.limit({ key: `${app} visitors` })).success;

/** An answer with its cursor sealed: it holds our number of a player or a team. */
const sealed = (said: { refused: string } | { next: Parameters<typeof cursorText>[0] }) => ("refused" in said ? said : { ...said, next: said.next && sealCursor(cursorText(said.next)!) });

/** Not a board key, so no board can be asked for by it. */
const CATALOG = "+catalog";
const CONFIG = "+config";
export const NOTICE = "+notice";
export const PLAY = "+play";
const COUNTERS = "+counters";
const ONLINE = "+online";
const VIEW = 19; // As many lines as a player sees on a small board.

/** The sizes of a list in the cache. A list of another size is cut from the next larger one, so that nobody makes a new entry with each number. */
const SIZES = [10, 25, 50, 100];
/** The first `limit` lines, and where the next ones start. The spots never leave here open: they hold our number of a player or a team. */
function cutTo({ cuts, ...said }: { cuts: Cut[]; list: object[] }, limit: number) {
  const lines = cuts.slice(0, limit);
  const last = lines.at(-1);
  return { ...said, list: said.list.slice(0, lines.filter(({ listed }) => listed).length), next: last && lines.length === limit ? sealCursor(cursorText(last)!) : null };
}

const VISITOR = "Visitor"; // A header, because it must not be part of the cache key.

/**
 * The part of a public read that Cloudflare may cache for a few seconds. It is only called through cachedRead(), after the key was checked.
 * It knows the app from us, and the rest from an address that we wrote. Of the caller's request it gets only who to count.
 */
export class PublicBoards extends WorkerEntrypoint<Env, { app: Place }> {
  override async fetch(request: Request) {
    // Counted here, so that an answer from the cache uses up nothing of the app's minute.
    const said = (await roomFor(this.env, this.ctx.props.app.id, request.headers.get(VISITOR)!)) ? await this.#read(new URL(request.url)) : { refused: "slow_down" };
    // A refusal is never cached.
    return Response.json(said, "refused" in said ? { status: 422, headers: { "Cache-Control": "no-store" } } : { headers: { "Cache-Control": "public, max-age=10" } });
  }

  async #read({ pathname, searchParams }: URL): Promise<object> {
    const { app } = this.ctx.props;
    const [, , board, what] = pathname.split("/");
    const asked = { ...Object.fromEntries(searchParams), board };
    // The sign-in page opens always, because a player can delete their account there.
    if (board !== PLAY && !(await isOpen(this.env.DB, app.id))) return { refused: "closed_for_now" };
    const object = appObject(this.env, app);
    if (board === CATALOG) return { has: await object.catalog(true) };
    if (board === CONFIG) return object.liveConfig();
    if (board === NOTICE) return { privacy_url: await object.privacyUrl() };
    if (board === PLAY) return object.playPage();
    if (board === COUNTERS) return { counters: await object.totals(true) };
    if (board === ONLINE) return object.onlineCount();
    if (what === "top") {
      const { board, limit, from, ...part } = topPart.parse(asked);
      return object.publicTop(board, part, limit, from, true);
    }
    if (what === "teams") {
      const { board, limit, from, ...part } = teamsList.parse(asked);
      return object.boardTeams(board, part, limit, from, true);
    }
    // The lines that worker/embed.ts draws.
    if (what === "embed" || what === "embed-teams" || what === "page") {
      const { board, limit, from: _, ...part } = topPart.parse(asked);
      return object.publicEmbed(board, part, limit, undefined, { page: what === "page", teams: what === "embed-teams" });
    }
    const { board: key, ...part } = boardPart.parse(asked);
    if (what === "buckets") return object.publicBuckets(key, part);
    const said = await object.publicTop(key, part, VIEW);
    if ("refused" in said) return said;
    const { next, ...page } = said;
    return { ...page, place: null, better: null };
  }
}

/**
 * Asks the cached part. The address has the app and the known names in a fixed order, so that the same question is one entry in the cache.
 * Each ask is one more request, also when the cache answers, so one visitor has a count here too. A list can come back longer than asked: the caller cuts it.
 */
export async function cachedRead(request: Request, { id, jurisdiction }: Place, what: What | "embed" | "embed-teams" | "page", { board, period, segment, ...page }: z.output<typeof boardPart> & Partial<z.output<typeof topPart>>) {
  const visitor = visitorOf(request);
  if (!(await env.LIMIT_PUBLIC.limit({ key: `door ${id} ${visitor}` })).success) return Response.json({ refused: "slow_down" }, { status: 422 });
  const address = new URL(`https://public.invalid/${id}/${board}/${what}`);
  const query = { period: period?.join(), segment, limit: page.limit && SIZES.find((size) => size >= page.limit!), from: page.from && cursorText(page.from) };
  for (const [name, value] of Object.entries(query)) if (value !== undefined) address.searchParams.set(name, String(value));
  oneMore(env);
  return exports.PublicBoards({ props: { app: { id, jurisdiction } } }).fetch(address, { headers: { [VISITOR]: visitor } });
}

/** What our own sign-in page asks: worker/play-page.ts. For these calls the copy's own address counts as a website of every key, and for no other call. */
const FROM_PLAY = ["POST sign-in/start", "POST sign-in/code", "POST sign-in", "POST sign-in/delete", "POST moves", "POST move-code", "GET player/name", "PUT player/name", "DELETE player"];
const fromPlay = (c: Context, origin: string) => origin === new URL(c.env.AUTH_ORIGIN).origin && FROM_PLAY.includes(`${c.req.method} ${c.req.path.split("/").slice(4).join("/")}`);

/** The same as an answer of the API. */
async function fromCache(c: Context, place: Place, what: What, asked: Parameters<typeof cachedRead>[3]) {
  const res = await cachedRead(c.req.raw, place, what, asked);
  if (!res.ok) return answer(c, await res.json<object>());
  const cache = { "Cache-Control": res.headers.get("Cache-Control")! };
  if (what === "top" || what === "teams") return c.json(cutTo(await res.json(), asked.limit!), 200, cache);
  return c.body(res.body!, 200, { "Content-Type": "application/json", ...cache });
}

type Public = { Bindings: Env; Variables: { app: App; children: boolean } };
export const publicReads = new Hono<Public>();

/** What the cache answers when no player asks. */
const FROM_CACHE = new RegExp(`^(?:boards/[^/]+/(?:${Object.keys(PARTS).join("|")})|catalog|config|counters|online)$`);

publicReads.use(onlyHttps);
publicReads.use("/:key/*", async (c, next) => {
  const cached = c.req.method === "GET" && c.req.header("Authorization") === undefined && FROM_CACHE.test(c.req.path.split("/").slice(4).join("/"));
  let found = await (cached ? appForRead : appOfPublicKey)(c.env.DB, c.req.param("key"), FOR_CHILDREN);
  if (!found) return refuse(c, "bad_public_key");
  // A browser names the website that asks. A phone game or a server sends no Origin.
  const origin = c.req.header("Origin");
  // A website that was added just now is not in what we remember.
  if (cached && origin !== undefined && !found.origins.includes(origin)) found = await appOfPublicKey(c.env.DB, c.req.param("key"), FOR_CHILDREN);
  if (!found) return refuse(c, "bad_public_key");
  if (origin !== undefined && !found.origins.includes(origin) && !fromPlay(c, origin)) return refuse(c, "origin_not_allowed");
  const closed = c.req.method === "OPTIONS" ? null : await closedFor(c, found.app, found, true);
  if (c.req.method === "OPTIONS") {
    c.res = c.body(null, 204, { "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key", "Access-Control-Max-Age": "7200" });
  } else if (closed) c.res = refuse(c, closed);
  else if (!opens(c, "public") && !opens(c, "guest")) c.res = refuse(c, "not_found");
  else if (found.intake === "off" && callOf(c)!.writes && !passes(c, "closed_for_now")) c.res = refuse(c, "closed_for_now");
  else if (stopped(c, found.app, true)) c.res = refuse(c, "over_budget");
  else {
    c.set("app", found.app);
    c.set("children", !!found.more);
    await next();
  }
  if (c.res.status === 101) return; // An open connection. Its answer takes no header, and a browser reads none.
  // Also on a refusal, so that the game can read why, and when to try again. No cookies: Allow-Credentials is not set.
  if (origin !== undefined) {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Access-Control-Expose-Headers", "Retry-After");
  }
  c.header("Vary", "Origin");
});

for (const what of Object.keys(PARTS) as What[]) {
  publicReads.get(`/:key/boards/:board/${what}`, async (c) => {
    const asked = read(c, PARTS[what], { ...c.req.query(), board: c.req.param("board") });
    if ("no" in asked) return asked.no;
    const app = c.var.app;
    const sent = opens(c, "player") ? c.req.header("Authorization") : undefined;
    if (sent === undefined) return fromCache(c, app, what, asked.ok);

    // One player's own place. It never goes near the cache.
    const who = await playerIn(c.env, app, c.req.raw);
    if ("no" in who) return refuse(c, who.no);
    if (what === "teams") {
      const { board, limit, from, ...part } = asked.ok as z.output<(typeof PARTS)["teams"]>;
      return answer(c, sealed(await appObject(c.env, app).boardTeams(board, part, limit, from, true, { player: who.player }, who.ended)));
    }
    const { board, ...part } = asked.ok;
    return answer(c, await appObject(c.env, app).publicView(board, part, who.player, who.ended));
  });
}

const nothing = z.strictObject({});
/** The player whose token came with a read of their own, or the refusal. Such an answer never goes near the cache. */
async function mine(c: Context<Public>) {
  const who = await playerIn(c.env, c.var.app, c.req.raw);
  return "no" in who ? { no: refuse(c, who.no) } : who;
}

/** Everything of the app that is public, for a menu. The name and the pictures of the app are read each time, and the list may be 10 seconds old. */
publicReads.get("/:key/catalog", async (c) => {
  const asked = read(c, nothing, c.req.query());
  if ("no" in asked) return asked.no;
  const app = c.var.app;
  const res = await cachedRead(c.req.raw, app, "view", { board: CATALOG });
  if (!res.ok) return answer(c, await res.json<object>());
  const { has } = await res.json<{ has: object[] }>();
  return c.json({ apps: [{ ...(await faceOf(c.env, app)), has }] }, 200, { "Cache-Control": "public, max-age=10" });
});

/** The counters that all players share and that the developer made public. No player is in it. */
publicReads.get("/:key/counters", async (c) => {
  const asked = read(c, nothing, c.req.query());
  return "no" in asked ? asked.no : fromCache(c, c.var.app, "view", { board: COUNTERS });
});

/** How many players are online, for everybody. Null for only a few: app-object/online.ts. */
publicReads.get("/:key/online", async (c) => {
  const asked = read(c, nothing, c.req.query());
  return "no" in asked ? asked.no : fromCache(c, c.var.app, "view", { board: ONLINE });
});

/** The values of live config, the same for everybody. This read never says or asks who the player is, because its answer is cached for all. */
publicReads.get("/:key/config", async (c) => {
  const asked = read(c, nothing, c.req.query());
  return "no" in asked ? asked.no : fromCache(c, c.var.app, "view", { board: CONFIG });
});

/** The same values for one player. Some can differ for the players of a segment, and the answer does not say that they do. It needs a player token. */
publicReads.get("/:key/config/mine", async (c) => {
  const asked = read(c, nothing, c.req.query());
  if ("no" in asked) return asked.no;
  const who = await mine(c);
  return "no" in who ? who.no : answer(c, await object(c).configFor(who.player, true, who.ended));
});

/** A player's own streaks, currencies and goals. It needs a player token. */
publicReads.get("/:key/progress", async (c) => {
  const asked = read(c, progressPart, c.req.query());
  if ("no" in asked) return asked.no;
  const who = await mine(c);
  return "no" in who ? who.no : answer(c, await object(c).publicProgress(who.player, asked.ok.utc_offset, who.ended));
});

/** A player's own group in a league. It needs a player token. */
publicReads.get("/:key/leagues/:league", async (c) => {
  const asked = read(c, leagueKey, c.req.param("league"));
  if ("no" in asked) return asked.no;
  const who = await mine(c);
  return "no" in who ? who.no : answer(c, await object(c).publicLeague(asked.ok, who.player, who.ended));
});

/** The board of a player and their friends, or of those whom they follow. It needs a player token. */
publicReads.get("/:key/boards/:board/friends", async (c) => {
  const asked = read(c, friendsPart, { ...c.req.query(), board: c.req.param("board") });
  if ("no" in asked) return asked.no;
  const who = await mine(c);
  if ("no" in who) return who.no;
  const { board, of, ...part } = asked.ok;
  return answer(c, await object(c).friendsBoard(board, part, who.player, of, true, who.ended));
});

/**
 * The game was opened. We keep the country that Cloudflare names and the platform that the game names, and nothing about who it was.
 * The answer is the same when it was not counted, so nobody learns where a limit is. No body is read, so that a browser asks for no permission first.
 */
publicReads.post("/:key/opens", async (c) => {
  const asked = read(c, publicOpen, c.req.query());
  if ("no" in asked) return asked.no;
  const { id, room } = c.var.app;
  // A browser with one of these signals said no already, and in an app made for children nobody can say yes: worker/consent.ts.
  if (c.var.children || c.req.header("DNT") === "1" || c.req.header("Sec-GPC") === "1") return c.body(null, 204);
  const fits = (await c.env.LIMIT_OPEN.limit({ key: `open ${id} ${visitorOf(c.req.raw)}` })).success && (await c.env.LIMIT_PUBLIC.limit({ key: `${id} opens` })).success;
  if (fits) await appObject(c.env, c.var.app).countOpen({ ...asked.ok, country: serverOpen.shape.country.catch("unknown").parse(c.req.raw.cf?.country) }, room);
  return c.body(null, 204);
});

/** On which platforms the game is opened, everywhere and in the country of the one who asks. The country is used for this answer and not kept. It never goes near the cache, because the answer depends on it. */
publicReads.get("/:key/platforms", async (c) => {
  const { app } = c.var;
  if (!(await roomFor(c.env, app.id, visitorOf(c.req.raw)))) return refuse(c, "slow_down");
  return answer(c, await object(c).platforms(serverOpen.shape.country.catch("unknown").parse(c.req.raw.cf?.country)));
});

publicReads.route("/", guests);
publicReads.route("/", gameSaves);
publicReads.route("/", gameFriends);
publicReads.route("/", signIn);
publicReads.route("/", online);

// The gate for secret keys comes after this, and nothing here may fall through to it.
publicReads.all("*", (c) => refuse(c, "not_found"));
