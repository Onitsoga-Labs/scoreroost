import { WorkerEntrypoint, env, exports } from "cloudflare:workers";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { appObject } from "./app-object";
import type { Pass } from "./app-object/made";
import type { Cut } from "./app-object/view";
import { type App, faceOf } from "./apps";
import { gameCrashes } from "./calls/crashes";
import { gameCreations } from "./calls/creations";
import { gameFriends } from "./calls/friends";
import { gameGroups } from "./calls/groups";
import { gameRooms } from "./calls/game-rooms";
import { guests, guestOf } from "./calls/guests";
import { gameItems } from "./calls/items";
import { gameMessages } from "./calls/messages";
import { gameInvites } from "./calls/invites";
import { online } from "./calls/online";
import { gamePurchases } from "./calls/purchases";
import { gamePush } from "./calls/push";
import { gameSaves } from "./calls/saves";
import { signIn } from "./calls/sign-in";
import { gameTournaments } from "./calls/tournaments";
import type { Room } from "./guard";
import { updateFor } from "./game-version";
import { visitorOf } from "./limit";
import { oneMore } from "./meter";
import { PURCHASES } from "./numbers";
import { FOR_CHILDREN } from "./profile";
import { appForRead, appOfPublicKey, isOpen, openCursor, playerOfToken, sealCursor } from "./public-keys";
import { newsFromApple } from "./refunds";
import { appleNotice, type GameVersions, boardPart, configPart, creationCode, creationsPart, editionId, editionPart, friendsPart, gameVersion, gameCards, gameGroupPart, leagueKey, messagePart, progressPart, publicOpen, serverOpen } from "./schemas";
import { language } from "./texts";
import { closedFor, onlyHttps, stopped } from "./v1";
import { stopsOld } from "./which-key";
import { type Api, answer, callOf, cursor, cursorText, json, object, opens, passes, read, refuse, small, teamsList, topPart, under, upTo } from "./wire";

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
const START = "+start";
export const NOTICE = "+notice";
export const PLAY = "+play";
/** Before the code of an invite link: worker/link-page.ts. */
export const LINK = "+link-";
const COUNTERS = "+counters";
const ONLINE = "+online";
const ITEMS = "+items";
const NEWS = "+news";
const PUSH = "+push";
/** What a board inside one group is called in the cache. */
const GROUP = "group";
const TOURNAMENTS = "+tournaments";
const CREATIONS = "+creations";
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
    const seconds = new URL(request.url).pathname.split("/")[2]!.startsWith(LINK) ? 60 : 10; // Many people open one link, and it changes only when it ends.
    return Response.json(said, "refused" in said ? { status: 422, headers: { "Cache-Control": "no-store" } } : { headers: { "Cache-Control": `public, max-age=${seconds}` } });
  }

  async #read({ pathname, searchParams }: URL): Promise<object> {
    const { app } = this.ctx.props;
    const [, , board, what] = pathname.split("/");
    const asked = { ...Object.fromEntries(searchParams), board };
    // The sign-in page opens always, because a player can delete their account there.
    if (board !== PLAY && !(await isOpen(this.env.DB, app.id))) return { refused: "closed_for_now" };
    const object = appObject(this.env, app);
    // Right after a deploy the object can still run the version before, which knows no groups. The rest of the catalog is older, and goes on.
    if (board === CATALOG) return { has: await object.catalog(true), groups: await object.groupCatalog().catch(() => []) };
    if (board === CONFIG) return object.liveConfig();
    if (board === START) return this.#start(object);
    if (board === NOTICE) return { privacy_url: await object.privacyUrl() };
    if (board === PLAY) return object.playPage();
    if (board!.startsWith(LINK)) return object.linkPage(board!.slice(LINK.length));
    if (board === COUNTERS) return { counters: await object.totals(true) };
    if (board === ONLINE) return object.onlineCount();
    if (board === ITEMS) return object.itemList(true);
    if (board === NEWS) return object.publicNews(searchParams.get("language"));
    if (board === PUSH) return object.pushKey();
    if (board === TOURNAMENTS) {
      const { id, ...part } = Object.fromEntries(searchParams);
      return id ? object.readCup(id, editionPart.parse(part), { server: false, me: null }) : object.listCups({ server: false, me: null });
    }
    if (board === CREATIONS) {
      const { code, ...part } = Object.fromEntries(searchParams);
      return code ? object.openCreation(code) : object.creations(creationsPart.parse(part));
    }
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
    if (what === GROUP) {
      const { plan, ...rest } = asked as { plan?: string }; // Ours, from cachedRead.
      const { board, period, ...part } = gameGroupPart.parse(rest);
      return object.groupRanking(board, period, { ...part, open: true }, plan === "paid" ? plan : "free");
    }
    const { board: key, ...part } = boardPart.parse(asked);
    if (what === "buckets") return object.publicBuckets(key, part);
    const said = await object.publicTop(key, part, VIEW);
    if ("refused" in said) return said;
    const { next, ...page } = said;
    return { ...page, place: null, better: null };
  }

  /** What a game asks for when it starts and says its version. One entry in the cache for all versions and languages, so nobody makes a new one with each number. A test app has the addresses of its live app. */
  async #start(object: ReturnType<typeof appObject>) {
    const [{ values }, versions] = await Promise.all([object.liveConfig(), object.gameVersions()]);
    const stores =
      versions.game_versions &&
      (await this.env.DB.prepare("SELECT json_extract(words, '$.platforms') AS platforms FROM profile WHERE app = (SELECT ifnull(test_of, id) FROM app WHERE id = ?)").bind(this.ctx.props.app.id).first<string>("platforms"));
    return { values, ...versions, stores: JSON.parse(stores || "[]") } satisfies Start;
  }
}
type Start = { values: Record<string, unknown>; game_versions: GameVersions | null; languages: string[]; stores: { platform: string; url: string | null }[] };

/**
 * Asks the cached part. The address has the app and the known names in a fixed order, so that the same question is one entry in the cache.
 * Each ask is one more request, also when the cache answers, so one visitor has a count here too. A list can come back longer than asked: the caller cuts it.
 */
export async function cachedRead(request: Request, { id, jurisdiction }: Place, what: What | "embed" | "embed-teams" | "page" | typeof GROUP, { board, period, segment, creation, language, group, value, plan, ...page }: z.output<typeof boardPart> & Partial<z.output<typeof topPart>> & { language?: string; group?: string; value?: string; plan?: Room["plan"] }, more: Record<string, string | number | undefined> = {}) {
  const visitor = visitorOf(request);
  if (!(await env.LIMIT_PUBLIC.limit({ key: `door ${id} ${visitor}` })).success) return Response.json({ refused: "slow_down" }, { status: 422 });
  const address = new URL(`https://public.invalid/${id}/${board}/${what}`);
  const query = { period: period?.join(), segment, creation, limit: page.limit && SIZES.find((size) => size >= page.limit!), from: page.from && cursorText(page.from), language, group, value, plan, ...more };
  for (const [name, value] of Object.entries(query)) if (value !== undefined) address.searchParams.set(name, String(value));
  oneMore(env);
  return exports.PublicBoards({ props: { app: { id, jurisdiction } } }).fetch(address, { headers: { [VISITOR]: visitor } });
}

/** What our own sign-in page asks: worker/play-page.ts. For these calls the copy's own address counts as a website of every key, and for no other call. */
const FROM_PLAY = ["POST sign-in/start", "POST sign-in/code", "POST sign-in", "POST sign-in/delete", "POST moves", "POST move-code", "GET player/name", "PUT player/name", "DELETE player"];
const fromPlay = (c: Context, origin: string) => origin === new URL(c.env.AUTH_ORIGIN).origin && FROM_PLAY.includes(`${c.req.method} ${c.req.path.split("/").slice(4).join("/")}`);

/** The same as an answer of the API. */
async function fromCache(c: Context, place: Place, what: What, asked: Parameters<typeof cachedRead>[3], more?: Parameters<typeof cachedRead>[4]) {
  const res = await cachedRead(c.req.raw, place, what, asked, more);
  if (!res.ok) return answer(c, await res.json<object>());
  const cache = { "Cache-Control": res.headers.get("Cache-Control")! };
  if (what === "top" || what === "teams") return c.json(cutTo(await res.json(), asked.limit!), 200, cache);
  return c.body(res.body!, 200, { "Content-Type": "application/json", ...cache });
}

type Public = { Bindings: Env; Variables: { app: App; children: boolean } };
export const publicReads = new Hono<Public>();

/** What the cache answers when no player asks. */
const FROM_CACHE = new RegExp(`^(?:boards/[^/]+/(?:${Object.keys(PARTS).join("|")})|boards/[^/]+/groups/[^/]+|catalog|config|counters|online|items|news|push-key|tournaments(?:/[^/]+)?|creations(?:/[^/]+)?)$`);

/** The rule for versions of each app, as this isolate read it last. */
const versionRules = new Map<string, { at: number; rules: GameVersions | null }>();
const VERSIONS_KEPT = 30_000;
/**
 * Whether the version in the header `Game-Version`, such as `ios/1.4.0`, is too old for this app. Without a header, or with one that nobody can read, it is not: a store can call us too.
 * When the app does not answer, the call passes. A changed game can send another version, so this is order and no protection. What opens a connection asks it too.
 */
export async function updateStop(env: Env, app: Place, header: string | undefined): Promise<boolean> {
  const [, platform, sent] = /^([a-z]{1,20})\/(.+)$/.exec(header ?? "") ?? [];
  const version = gameVersion.safeParse(sent);
  if (!platform || !version.success) return false;
  try {
    let known = versionRules.get(app.id);
    if (!known || Date.now() - known.at >= VERSIONS_KEPT) {
      const { game_versions } = await appObject(env, app).gameVersions();
      if (versionRules.size >= 1000) versionRules.clear();
      versionRules.set(app.id, (known = { at: Date.now(), rules: game_versions }));
    }
    return !!known.rules?.refuse && updateFor(known.rules, { platform, version: version.data }, [], null).state === "must";
  } catch {
    return false;
  }
}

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
    c.res = c.body(null, 204, { "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key, Game-Version", "Access-Control-Max-Age": "7200" });
  } else if (closed) c.res = refuse(c, closed);
  else if (!opens(c, "public") && !opens(c, "guest")) c.res = refuse(c, "not_found");
  else if (found.intake === "off" && callOf(c)!.writes && !passes(c, "closed_for_now")) c.res = refuse(c, "closed_for_now");
  else if (stopsOld(callOf(c)) && (await updateStop(c.env, found.app, c.req.header("Game-Version")))) c.res = refuse(c, "update_required");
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
  const { has, groups } = await res.json<{ has: object[]; groups: object[] }>();
  return c.json({ apps: [{ ...(await faceOf(c.env, app)), has, ...(groups.length > 0 && { groups }) }] }, 200, { "Cache-Control": "public, max-age=10" });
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

/** The news for everybody, in one language. A tag that no text can have is cut to its first part or left out, so that odd ones make no entries in the cache. */
publicReads.get("/:key/news", async (c) => {
  const asked = read(c, messagePart, c.req.query());
  if ("no" in asked) return asked.no;
  const tag = asked.ok.language?.toLowerCase().replaceAll("_", "-") ?? "";
  return fromCache(c, c.var.app, "view", { board: NEWS, language: [tag, tag.split("-")[0]].find((one) => language.safeParse(one).success) });
});

/** The values of live config, the same for everybody. This read never says or asks who the player is, because its answer is cached for all. */
publicReads.get("/:key/config", async (c) => {
  const asked = read(c, configPart, c.req.query());
  if ("no" in asked) return asked.no;
  if (asked.ok.version === undefined) return fromCache(c, c.var.app, "view", { board: CONFIG });
  const start = await startOf(c, asked.ok);
  return "no" in start ? start.no : c.json({ values: start.values, update: start.update }, 200, { "Cache-Control": "public, max-age=10" });
});

/** The values for everybody, and what a game of this version hears: worker/game-version.ts. */
async function startOf(c: Context<Public>, { platform, version, language }: z.output<typeof configPart>) {
  const res = await cachedRead(c.req.raw, c.var.app, "view", { board: START });
  if (!res.ok) return { no: answer(c, await res.json<object>()) };
  const { values, game_versions, languages, stores } = await res.json<Start>();
  const store = stores.find((one) => one.platform === platform)?.url ?? null;
  return { values, update: updateFor(game_versions, { platform: platform!, version: version!, language }, languages, store) };
}

/** The same values for one player. Some can differ for the players of a segment, and the answer does not say that they do. It needs a player token. */
publicReads.get("/:key/config/mine", async (c) => {
  const asked = read(c, configPart, c.req.query());
  if ("no" in asked) return asked.no;
  const who = await mine(c);
  if ("no" in who) return who.no;
  const said = await object(c).configFor(who.player, true, who.ended);
  if ("refused" in said || asked.ok.version === undefined) return answer(c, said);
  const start = await startOf(c, asked.ok);
  return "no" in start ? start.no : c.json({ ...said, update: start.update });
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
// Messages.
publicReads.route("/", gameMessages);
// Push.
publicReads.route("/", gamePush);
/** The key that a browser asks for before it makes an address. It is the same for everybody. */
publicReads.get("/:key/push-key", async (c) => {
  const asked = read(c, nothing, c.req.query());
  return "no" in asked ? asked.no : fromCache(c, c.var.app, "view", { board: PUSH });
});
// Social.
publicReads.route("/", gameInvites);
publicReads.route("/", gameGroups);

/** The player of a token, for a call that reads many rows. So each player gets fewer of these in a minute than of the other reads. */
async function mineSlowly(c: Context<Public>) {
  const who = await mine(c);
  return "no" in who || (await under(c.env.LIMIT_OPEN, `read ${c.var.app.id} ${who.player}`)) ? who : { no: refuse(c, "slow_down") };
}

/** A board inside one group. With a player token it is the player's own group, and only a group with `open` can be asked for by its value, also without a token. */
publicReads.get("/:key/boards/:board/groups/:group", async (c) => {
  const asked = read(c, gameGroupPart, { ...c.req.query(), board: c.req.param("board"), group: c.req.param("group") });
  if ("no" in asked) return asked.no;
  const { app } = c.var;
  const { board, period, ...part } = asked.ok;
  const { plan } = app.room;
  if (part.value !== undefined && c.req.header("Authorization") === undefined) {
    const res = await cachedRead(c.req.raw, app, GROUP, { board, period, plan, ...part });
    if (!res.ok) return answer(c, await res.json<object>());
    const said = await res.json<{ list: object[] }>();
    return c.json({ ...said, list: said.list.slice(0, part.limit) }, 200, { "Cache-Control": res.headers.get("Cache-Control")! });
  }
  const who = await mineSlowly(c);
  return "no" in who ? who.no : answer(c, await object(c).groupRanking(board, period, { ...part, player: who.player, open: true }, plan, who.ended));
});

/** The cards of other players, for the player of a token. */
publicReads.post("/:key/player-cards", small, async (c) => {
  const body = read(c, gameCards, await json(c));
  if ("no" in body) return body.no;
  const who = await mineSlowly(c);
  return "no" in who ? who.no : answer(c, await object(c).playerCards(body.ok.handles, who.player, who.ended));
});
// Items.
publicReads.route("/", gameItems);

/** What players can own, with prices. Without what is secret or off. The same for everybody, so its answer is cached for all. */
publicReads.get("/:key/items", async (c) => {
  const asked = read(c, nothing, c.req.query());
  return "no" in asked ? asked.no : fromCache(c, c.var.app, "view", { board: ITEMS });
});

/** What one player owns. A player token opens it too, so that a page of the developer can show it. The list can be long, so each player has fewer of these reads. */
publicReads.get("/:key/items/mine", async (c) => {
  const asked = read(c, nothing, c.req.query());
  if ("no" in asked) return asked.no;
  const { id } = c.var.app;
  const seldom = (player: string) => under(c.env.LIMIT_OPEN, `read ${id} ${player}`);
  if (c.req.header("Authorization")?.startsWith("Bearer sr_ps_")) {
    const who = await guestOf(c as unknown as Context<Api>, "item reads");
    if ("no" in who) return who.no;
    return (await seldom(who.player)) ? answer(c, await object(c).itemsOf({ holder: who.who })) : refuse(c, "slow_down");
  }
  const who = await mine(c);
  if ("no" in who) return who.no;
  return (await seldom(who.player)) ? answer(c, await object(c).itemsOf({ id: who.player }, who.ended)) : refuse(c, "slow_down");
});
// Purchases.
publicReads.route("/", gamePurchases);
/** Apple sends each refund and each renewal here. It tries again for some days when we do not answer with a 2xx. */
publicReads.post("/:key/purchases/apple", upTo(PURCHASES.notice_kb * 1024), async (c) => {
  // Higher than for a player: all renewals of a game can come from a few addresses of Apple.
  if (!(await under(c.env.LIMIT_VISITOR, `apple ${c.var.app.id} ${visitorOf(c.req.raw)}`))) return refuse(c, "slow_down");
  const sent = read(c, appleNotice, await json(c));
  if ("no" in sent) return sent.no;
  const said = await newsFromApple(c.env, c.var.app, sent.ok.signedPayload);
  return "refused" in said ? answer(c, said) : c.body(null, 204);
});
publicReads.route("/", gameRooms); // Rooms.
// Tournaments.
/** What is on and what was. With a player token also which ones they are in, and that never goes near the cache. */
publicReads.get("/:key/tournaments", async (c) => {
  const asked = read(c, nothing, c.req.query());
  if ("no" in asked) return asked.no;
  if (c.req.header("Authorization") === undefined) return fromCache(c, c.var.app, "view", { board: TOURNAMENTS });
  const who = await mineSlowly(c);
  return "no" in who ? who.no : answer(c, await object(c).listCups({ server: false, me: who }));
});
/** One of them. With a player token also their seat and their open match, as they are now. */
publicReads.get("/:key/tournaments/:id", async (c) => {
  const asked = read(c, editionPart.extend({ id: editionId }), { ...c.req.query(), id: c.req.param("id") });
  if ("no" in asked) return asked.no;
  const { id, ...part } = asked.ok;
  if (c.req.header("Authorization") === undefined) return fromCache(c, c.var.app, "view", { board: TOURNAMENTS }, { id, ...part });
  const who = await mineSlowly(c);
  return "no" in who ? who.no : answer(c, await object(c).readCup(id, part, { server: false, me: who }));
});
publicReads.route("/", gameTournaments);
publicReads.route("/", gameCrashes);
// Creations.
/** What players shared, for everybody. */
publicReads.get("/:key/creations", async (c) => {
  const asked = read(c, creationsPart, c.req.query());
  if ("no" in asked) return asked.no;
  const { sort, tag, by, limit, cursor } = asked.ok;
  return fromCache(c, c.var.app, "view", { board: CREATIONS }, { sort, tag, by, limit, cursor: cursor?.join(".") });
});
/** One with its content. A game that sends the secret of a player gets it from calls/creations.ts, and never from the cache. */
publicReads.get("/:key/creations/:code", async (c, next) => {
  if (c.req.header("Authorization") !== undefined) return next();
  const code = read(c, creationCode, c.req.param("code"));
  return "no" in code ? code.no : fromCache(c, c.var.app, "view", { board: CREATIONS }, { code: code.ok });
});
publicReads.route("/", gameCreations);

// The gate for secret keys comes after this, and nothing here may fall through to it.
publicReads.all("*", (c) => refuse(c, "not_found"));
