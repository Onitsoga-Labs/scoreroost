import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { appObject } from "./app-object";
import { check } from "./calls/check";
import { serverHealth } from "./calls/crashes";
import { serverCreations } from "./calls/creations";
import { custom } from "./calls/custom";
import { feedback } from "./calls/feedback";
import { serverFriends } from "./calls/friends";
import { proofs } from "./calls/proofs";
import { serverItems } from "./calls/items";
import { serverGroups } from "./calls/groups";
import { serverInvites } from "./calls/invites";
import { leagues } from "./calls/league";
import { connectModuleRoom, serverModuleRooms } from "./calls/module-rooms";
import { serverMessages } from "./calls/messages";
import { players } from "./calls/players";
import { progress } from "./calls/progress";
import { serverPush } from "./calls/push";
import { serverPurchases } from "./calls/purchases";
import { serverRooms } from "./calls/rooms";
import { serverStandIns } from "./calls/stand-ins";
import { segments } from "./calls/segments";
import { shown } from "./calls/shown";
import { serverSaves } from "./calls/saves";
import { serverSignIn } from "./calls/sign-in";
import { studio } from "./calls/studio";
import { teams } from "./calls/teams";
import { time } from "./calls/time";
import { serverTournaments } from "./calls/tournaments";
import { tries } from "./calls/try";
import { type App, appOfKey, shut } from "./apps";
import { noteChange } from "./changes";
import { sendLines, studioLines, studioOfKey } from "./copies";
import { takesNew } from "./gate";
import { sourceOf } from "./listing-words";
import { countKey } from "./key-use";
import { isOver } from "./last-day";
import { visitorOf } from "./limit";
import { full } from "./guard";
import { withMoves } from "./live";
import { erasePlayer } from "./players";
import { sealPlayer } from "./public-keys";
import { REASONS, type Reason } from "./reasons";
import { amongPlayers, batchLine, boardKey, boardPart, creationCode, eventLines, importBatch, importProgress, lookChange, moment, oneEvent, period, periodsPart, playerId, playerPass, saveBoards, serverOpen, statsPart } from "./schemas";
import { READS } from "./which-key";
import { type Api, answer, callOf, cursorText, issuesOf, json, keyOf, noYes, object, opens, passes, read, refuse, small, topPart, upTo } from "./wire";

/** The API for a developer's server. The app comes from the key and from nothing else. */
export const v1 = new Hono<Api>();

/** The limit that keeps this call out before it reaches the app's object, or null: worker/guard.ts. */
export function stopped(c: Context, app: App, stranger: boolean) {
  const call = callOf(c)!;
  const stop = call.takes || call.comes_back ? null : full(app, { writes: !!call.writes, stranger: stranger && !call.any_version, reads: READS.has(call) });
  return stop && { product: stop.product, level: stop.level };
}
/** Why the app takes no such call now, or null. Both gates ask it. */
export async function closedFor(c: Context, app: App, { last_day, restoring }: { last_day: string | null; restoring: number }, stranger = false): Promise<Reason | null> {
  const why = isOver(last_day) ? "service_ended" : shut(app);
  if (!why || !callOf(c)?.right) return why;
  // A suspended app keeps that status while it is restored, so its object is asked.
  if (restoring) return "closed_for_now";
  // Anybody has a public key, so what one visitor can ask is counted before the object wakes.
  if (stranger && !(await c.env.LIMIT_VISITOR.limit({ key: `closed ${app.id} ${visitorOf(c.req.raw)}` })).success) return "slow_down";
  if (await appObject(c.env, app).halfRestored()) return "closed_for_now";
  return passes(c, why) ? null : why;
}
const LOCAL = ["localhost", "127.0.0.1"];

/** Before a key is read. A redirect would come too late, because the key has already travelled. */
export const onlyHttps: MiddlewareHandler = async (c, next) => {
  const { protocol, hostname } = new URL(c.req.url);
  return protocol !== "https:" && !LOCAL.includes(hostname) ? refuse(c, "https_required") : next();
};

v1.use(onlyHttps);
// Before the gate for secret keys, because this call has a key of its own.
v1.get("/studio/export", async (c) => {
  const studio = await studioOfKey(c); // It writes the line in the trail too.
  return typeof studio === "string" ? refuse(c, studio) : sendLines(c, studioLines(c.env, studio), { studio: studio.id });
});
// And this one, whose ticket says all that it needs. Behind the gate each connection would ask D1.
v1.get("/module-rooms/connect", connectModuleRoom);
v1.use(async (c, next) => {
  const app = await appOfKey(c.env.DB, c.req.header("Authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? "", (work) => c.executionCtx.waitUntil(work));
  if (!app) return refuse(c, "bad_key");
  const closed = await closedFor(c, app, app);
  if (closed) return refuse(c, closed);
  if (!opens(c, "secret")) return refuse(c, "not_found");
  if (app.key_kind !== "full" && !callOf(c)!.kinds?.includes(app.key_kind!)) {
    // Counted, so that its developer sees what somebody tried with a stolen key. A full day stays as it is.
    if (!full(app, { writes: true, stranger: false })) countKey(c, app, {}, true);
    return refuse(c, app.key_kind === "send" ? "key_only_sends" : "key_only_reads");
  }
  if (callOf(c)!.setup && !takesNew(app.state)) return refuse(c, "studio_closing");
  if (app.intake === "off" && callOf(c)!.writes && !passes(c, "closed_for_now")) return refuse(c, "closed_for_now");
  const stop = stopped(c, app, false);
  if (stop) return refuse(c, "over_budget", stop);
  c.set("app", app);
  await next();
  // An open is counted already, and takes nothing from the rows that scores need.
  if (c.res.ok && c.req.path !== "/v1/opens") countKey(c, app, callOf(c) ?? {});
});

/** What the address says: the query, and the names in the path, which win. */
const given = (c: Context) => ({ ...c.req.query(), ...c.req.param() });

/** In an app made for children nothing says where a player plays or how they signed in, as in worker/public.ts. The rest of the call counts, so that no score is lost: worker/consent.ts. */
const withSource = <Sent extends { platform?: string; store?: string; signed_in_with?: string | null }>({ children }: App, sent: Sent): Sent => (children ? { ...sent, platform: undefined, store: undefined, signed_in_with: undefined } : sent);

v1.post("/events", upTo(16 * 1024), async (c) => {
  const body = read(c, oneEvent, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  if ("no" in key) return key.no;
  const { occurred_at, places, ...rest } = body.ok;
  return answer(c, await object(c).record({ ...withSource(c.var.app, rest), at: occurred_at, key: key.ok }, c.var.app.room, places));
});

// Each line has a change of its own, its own key and its own answer. One that does not fit, or is refused, stops no other.
v1.post("/events/batch", upTo(64 * 1024), async (c) => {
  const body = read(c, eventLines, await json(c));
  if ("no" in body) return body.no;
  const lines = body.ok.events.map((line) => batchLine.safeParse(line));
  const fit = lines.flatMap(({ data }) => (data ? [data] : [])).map(({ occurred_at, ...line }) => ({ ...withSource(c.var.app, line), at: occurred_at }));
  const said = fit.length ? await object(c).recordAll(fit, c.var.app.room) : [];
  let next = 0;
  const results = lines.map((line) => {
    if (!line.success) return { error: "bad_request", message: REASONS.bad_request, issues: issuesOf(line.error) };
    const result = said[next++]!;
    if (!("refused" in result)) return result;
    const { refused, ...more } = result;
    return { error: refused, message: REASONS[refused], ...more };
  });
  return c.json({ results });
});

v1.post("/import/progress", upTo(64 * 1024), async (c) => {
  const body = read(c, importProgress, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).importProgress(body.ok, c.var.app.room));
});

v1.post("/import", upTo(64 * 1024), async (c) => {
  const body = read(c, importBatch, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).import(body.ok, c.var.app.room));
});

v1.get("/boards", async (c) => c.json({ boards: await object(c).boards() }));

v1.post("/boards", upTo(16 * 1024), async (c) => {
  const body = read(c, saveBoards, await json(c));
  return "no" in body ? body.no : answer(c, await noteChange(c.env.DB, "key", c.var.app, await object(c).saveBoards(body.ok.boards, body.ok.check, c.var.app.room)));
});

v1.get("/boards/:board/view", async (c) => {
  const asked = read(c, boardPart.extend({ player: playerId.optional() }), given(c));
  if ("no" in asked) return asked.no;
  const { board, player, ...part } = asked.ok;
  return answer(c, await object(c).view(board, part, player));
});

v1.get("/boards/:board/top", async (c) => {
  const asked = read(c, topPart, given(c));
  if ("no" in asked) return asked.no;
  const { board, limit, from, ...part } = asked.ok;
  const said = await object(c).top(board, part, limit, from);
  return "refused" in said ? answer(c, said) : c.json({ ...said, next: cursorText(said.next) });
});

v1.get("/boards/:board/buckets", async (c) => {
  const asked = read(c, boardPart, given(c));
  if ("no" in asked) return asked.no;
  const { board, ...part } = asked.ok;
  return answer(c, await object(c).buckets(board, part));
});

v1.get("/boards/:board/periods", async (c) => {
  const asked = read(c, periodsPart, given(c));
  if ("no" in asked) return asked.no;
  const { board, limit, from } = asked.ok;
  return answer(c, await object(c).periods(board, limit, from));
});

v1.get("/boards/:board/unusual", async (c) => {
  const board = read(c, boardKey, c.req.param("board"));
  return "no" in board ? board.no : answer(c, await object(c).unusual(board.ok));
});

// A POST, although it only reads: a player's id stays out of the address, and a hundred of them do not fit there.
v1.post("/boards/:board/among", upTo(16 * 1024), async (c) => {
  const board = read(c, boardKey, c.req.param("board"));
  if ("no" in board) return board.no;
  const body = read(c, amongPlayers, await json(c));
  if ("no" in body) return body.no;
  const { players, ...part } = body.ok;
  return answer(c, await object(c).among(board.ok, part, players));
});

/** For a page of the game that shows a player their own place. We store nothing, and this never says whether we know the player. The app is asked only which older tokens have ended. */
v1.post("/player-tokens", small, async (c) => {
  const body = read(c, playerPass, await json(c));
  return "no" in body ? body.no : c.json(sealPlayer(c.var.app.id, body.ok.player, body.ok.minutes, await object(c).endedOf(body.ok.player)));
});

/** The same count as for a game that has only a public key: public.ts. The server names the country, because the call comes from its own. */
v1.post("/opens", upTo(1024), async (c) => {
  const body = read(c, serverOpen, await json(c));
  if ("no" in body) return body.no;
  await object(c).countOpen(body.ok, c.var.app.room);
  return c.body(null, 204);
});

v1.get("/stats", async (c) => {
  const asked = read(c, statsPart, c.req.query());
  if ("no" in asked) return asked.no;
  const { days, source } = asked.ok;
  return c.json(source === undefined ? await object(c).stats(days) : await object(c).sourceStats(days, source));
});

v1.get("/players/:id", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const copy = await object(c).player(id.ok);
  if (!copy) return refuse(c, "no_player");
  // A key that only reads gets no list of friends, and the handles here would be the same list. So would those of invites and recent players. Nor the inbox, which names friends too and has what was sent to one player. Nor the proofs of scores that wait, the addresses of devices, or a link that still works, nor what somebody did in a match.
  const { friends, play_invites, recent_players, invite_links, inbox, message_choices, news_gifts, waiting_scores, push_devices, ...rest } = copy as typeof copy & { [part in "play_invites" | "recent_players" | "invite_links" | "inbox" | "message_choices" | "news_gifts" | "push_devices"]?: unknown };
  return c.json(c.var.app.key_kind === "full" ? await withMoves(c.env, c.var.app, copy) : rest);
});

v1.get("/players/:id/places", async (c) => {
  const asked = read(c, z.object({ id: playerId, creation: creationCode.optional() }), given(c));
  if ("no" in asked) return asked.no;
  const found = await object(c).places(asked.ok.id, true, asked.ok.creation);
  if (!found) return refuse(c, "no_player");
  const { player, name, tag, label, entries } = found; // The name and its number are there only for a player who has one.
  return c.json({ player, name, tag, label, places: entries });
});

v1.put("/players/:id", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const sent = await json(c);
  // To take a name away and nothing else is a player's right. Everything else waits as all other calls do.
  if (!sent || typeof sent !== "object" || !("name" in sent) || sent.name !== null || ["look", "signed_in_with", "opened"].some((more) => more in sent)) {
    const stop = full(c.var.app, { writes: true, stranger: false });
    const closed = noYes(c) ?? (stop && refuse(c, "over_budget", { product: stop.product, level: stop.level }));
    if (closed) return closed;
  }
  const body = read(c, lookChange, sent);
  if ("no" in body) return body.no;
  const { look, name, country, by_player, occurred_at, platform, store, signed_in_with, opened, guest } = withSource(c.var.app, body.ok);
  // As for an open that a game sends: it is only there to count somebody. So nothing of the call is saved.
  if (opened && c.var.app.children) return refuse(c, "not_for_children", { features: ["opened"] });
  return answer(c, await object(c).look(id.ok, look, occurred_at, c.var.app.room, name, by_player, country, { source: platform && sourceOf({ platform, store }), signed_in_with, opened, guest }));
});

v1.delete("/players/:id", async (c) => {
  const asked = read(c, z.strictObject({ id: playerId, occurred_at: moment }), given(c));
  if ("no" in asked) return asked.no;
  return answer(c, await erasePlayer(c.env, c.var.app, asked.ok.id, asked.ok.occurred_at, true));
});

v1.delete("/players/:id/entries", async (c) => {
  const asked = read(c, z.strictObject({ id: playerId, board: boardKey, period: period.optional(), creation: creationCode.optional(), creation_version: z.coerce.number().int().min(1).optional() }), given(c));
  return "no" in asked ? asked.no : answer(c, await object(c).removeEntry(asked.ok.id, asked.ok.board, asked.ok.period ?? "", asked.ok.creation, asked.ok.creation_version));
});

v1.route("/", shown); // Score cards and receipts.
v1.route("/", progress); // The setup, and what players have besides boards.
v1.route("/", time); // Webhooks, the module that judges matches, and the clock of a test app.
v1.route("/", players); // Guests, moving to a new device, run codes and hiding.
v1.route("/", serverSignIn); // Google and Apple, for a game with a server.
v1.route("/", leagues);
v1.route("/", feedback); // What players write to the developer.
v1.route("/", serverSaves); // Game saves.
v1.route("/", proofs); // Scores that wait for a yes.
v1.route("/", serverFriends); // Friends, followers and blocks.
v1.route("/", check); // Texts and pictures for the AI check.
v1.route("/", custom); // Counters, and the rules that are on trial.
v1.route("/", segments); // Player segments, and live config for one player.
v1.route("/", studio); // A player's yes to the games of one studio.
v1.route("/", teams);
v1.route("/", tries); // The simulator of a test app.
// Messages.
v1.route("/", serverMessages); // The inbox of a player, and news.
// Push.
v1.route("/", serverPush); // What players chose, and their devices.
// Social.
v1.route("/", serverInvites); // Invites to play, invite links and referrals.
v1.route("/", serverGroups); // Groups on boards, player cards and who played together.
// Items.
v1.route("/", serverItems); // What players own, and gift codes.
// Purchases.
v1.route("/", serverPurchases);
v1.route("/", serverRooms); // Rooms.
v1.route("/", serverModuleRooms); // Rooms that the developer's module runs alone.
v1.route("/", serverStandIns);
v1.route("/", serverTournaments); // Tournaments.
v1.route("/", serverHealth); // Crash reports, and the results of A/B tests.
// Creations.
v1.route("/", serverCreations); // What players build and share.

v1.notFound((c) => refuse(c, "not_found"));
