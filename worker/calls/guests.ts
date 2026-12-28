import { type Context, Hono } from "hono";
import { matchedRoutes } from "hono/route";
import { HOUR } from "../app-object/day";
import { countryOf } from "../countries";
import { sealed } from "../auth";
import { strangersOut } from "../guard";
import { midnight, takeOne, visitorOf } from "../limit";
import { withMoves } from "../live";
import { eraseGuest, recordDeletion } from "../players";
import type { Holder } from "../app-object/made";
import { MADE } from "../app-object/player";
import { guestOfSecret, sealGuest, sealPlayer, sealSignedIn } from "../public-keys";
import { feedbackId, gameFeedback, gameMove, gameMoveCode, gameName, gameRun, gameScores, hideChoice, nameReport, nothingSent, segmentChoice } from "../schemas";
import { type Api, answer, callOf, json, keyOf, noYes, object, read, refuse, small, under, upTo } from "../wire";

/*
 * A game without a server: the guests that it makes itself, the players who signed in there, and their scores. worker/public.ts mounts this behind its gate.
 * The app comes from the public key, and the player from their secret: a body names neither. The object looks the player up before anything.
 */
export const guests = new Hono<Api>();

/** What one visitor sends, whoever they say they are. Scores and codes have a count of their own, so that many players behind one address, such as a school, never lose scores because their games read an inbox or a room. */
const visitorRoom = (c: Context<Api>, what: "send" | "parts") => under(c.env.LIMIT_VISITOR, `${what} ${c.var.app.id} ${visitorOf(c.req.raw)}`);

/**
 * What a guest may still take away in a day after strangers used up their part of the calls. Each such call costs one, whatever it changes, so without an end a few guests could cost the owner money for ever.
 * Each kind has a count of its own, so that nothing keeps somebody from leaving. The hash under which we count ends at midnight.
 */
const LAST_CALLS = 10;
const HIGH = ["sends", "inbox reads", "push reads", "push devices", "tournament ready", "match rooms"];
export const mayTake = (c: Context<Api>, player: string) =>
  takeOne(`takes ${matchedRoutes(c).find(({ method }) => method === c.req.method)!.path} ${sealed(`${c.var.app.id} ${player}`)}`, LAST_CALLS, midnight());

/**
 * The player whose secret came with the call, or the refusal. A guest and a signed-in player may do the same. Every wrong secret gets the same answer.
 * What all guests of the app send is counted only after the secret was right, so that junk cannot use it up. `counted` names that count of a minute:
 * a kind of call that must not use up the minute of the scores gets its own name, which can depend on who sends it. A deletion has none: a flood of scores must not keep somebody from leaving.
 * Only `HIGH` have the high number: at a launch all players send scores at once, and each game reads its inbox and the push choice and sends its device when it starts. Whoever does not say in time that they are there loses their match, so a few players must not fill that count for all.
 */
export async function guestOf(c: Context<Api>, counted: string | null | ((who: Holder) => string) = "sends"): Promise<{ who: Holder; player: string } | { no: Response }> {
  const { id } = c.var.app;
  if (!(await visitorRoom(c, counted === "sends" || typeof counted === "function" ? "send" : "parts"))) return { no: refuse(c, "slow_down") };
  const who = guestOfSecret(id, /^Bearer (\S+)$/.exec(c.req.header("Authorization") ?? "")?.[1] ?? "");
  if (who === null) return { no: refuse(c, "bad_player_secret") };
  const player = typeof who === "string" ? who : who.id;
  const name = typeof counted === "function" ? counted(who) : counted;
  // Anybody can make guests, so they have a count of their own and never use up that of the other players.
  const all = `${id} ${name}${player.startsWith(MADE) ? " guests" : ""}`;
  const fits = (await under(c.env.LIMIT_PLAYER, `send ${id} ${player}`)) && (name === null || (await under(HIGH.includes(name) ? c.env.LIMIT_PLAYERS : c.env.LIMIT_PUBLIC, all)));
  if (!fits) return { no: refuse(c, "slow_down") };
  return callOf(c)?.takes && strangersOut(c.var.app.room) && !(await mayTake(c, player)) ? { no: refuse(c, "over_budget") } : { who, player };
}

/** The answers with a secret: a new guest, and a player on a new device. Who signed in gets one with the same end as on the old device. */
const withSecret = (c: Context<Api>, said: { player: string; ended?: number; signed?: { handle: string; until: number } } | { refused: string }) => {
  if ("refused" in said) return answer(c, said);
  const { player, ended, signed } = said;
  const { id } = c.var.app;
  return c.json(signed ? { player, secret: sealSignedIn(id, { id: player, ended, ...signed }), expires_at: new Date(signed.until).toISOString() } : { player, secret: sealGuest(id, player, ended) });
};

guests.post("/:key/players", small, async (c) => {
  // Anybody with the key can ask, and each yes makes a row. So a visitor gets few, and a whole IPv6 site counts as one.
  if (!(await under(c.env.LIMIT_OPEN, `new ${c.var.app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  const body = read(c, nothingSent, await json(c));
  return "no" in body ? body.no : withSecret(c, await object(c).startGuest(c.var.app.room));
});

guests.post("/:key/player-tokens", small, async (c) => {
  const who = await guestOf(c);
  if ("no" in who) return who.no;
  const body = read(c, nothingSent, await json(c));
  if ("no" in body) return body.no;
  const ended = await object(c).endedOfGuest(who.who);
  return ended === null ? refuse(c, "bad_player_secret") : c.json(sealPlayer(c.var.app.id, who.player, 60, ended));
});

guests.post("/:key/runs", small, async (c) => {
  const who = await guestOf(c);
  if ("no" in who) return who.no;
  const body = read(c, gameRun, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).guestRun(who.who, body.ok.board, c.var.app.room));
});

// JSON can write one character of a proof as six. The body is read only after the secret was checked.
guests.post("/:key/events", upTo(400 * 1024), async (c) => {
  const who = await guestOf(c);
  if ("no" in who) return who.no;
  const body = read(c, gameScores, await json(c));
  if ("no" in body) return body.no;
  if (c.var.app.children) body.ok.platform = body.ok.store = undefined; // Nothing there says where a player plays: consent.ts.
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).guestScores(who.who, { key: key.ok, ...body.ok }, c.var.app.room));
});

/* What the player writes to the developer: app-object/feedback.ts. The player token does not open these, because it can stand in the address of a page. */

const letter = upTo(16 * 1024);

guests.post("/:key/feedback", letter, async (c) => {
  // As for new players: a whole IPv6 site counts as one.
  if (!(await under(c.env.LIMIT_OPEN, `feedback ${c.var.app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  const who = await guestOf(c, "feedback");
  if ("no" in who) return who.no;
  const body = read(c, gameFeedback, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).guestFeedback(who.who, body.ok, key.ok, c.var.app.room));
});

guests.get("/:key/feedback", async (c) => {
  const who = await guestOf(c, "feedback reads");
  return "no" in who ? who.no : answer(c, await object(c).listFeedback({ holder: who.who }));
});

guests.delete("/:key/feedback/:feedback", async (c) => {
  const who = await guestOf(c, null);
  if ("no" in who) return who.no;
  const id = read(c, feedbackId, c.req.param("feedback"));
  return "no" in id ? id.no : answer(c, await object(c).removeFeedback({ holder: who.who }, id.ok, strangersOut(c.var.app.room)));
});

const WAYS_BACK = 5; // An hour for one player, in the share of a sign-in. More of them stand in the share of scores.
const signedIn = (who: Holder) => typeof who !== "string" && "until" in who;
guests.post("/:key/move-code", small, async (c) => {
  const body = read(c, gameMoveCode, await json(c));
  if ("no" in body) return body.no;
  const { back, challenge } = body.ok;
  // The last step of a sign-in, so a flood of scores must not stop it.
  const who = await guestOf(c, (who) => (back !== undefined && signedIn(who) ? "ways back" : "sends"));
  if ("no" in who) return who.no;
  const { app } = c.var;
  const way = back === undefined ? undefined : { back, challenge: challenge!, last: signedIn(who.who) && (await takeOne(`ways back ${sealed(`${app.id} ${who.player}`)}`, WAYS_BACK, Date.now() + HOUR)) };
  return answer(c, await object(c).guestCode(who.who, app.room, way));
});

// No secret yet: the code is what proves the player. Each try counts here, for the address. A wrong one writes nothing and uses no part of the day.
// One that a person types counts for the app too, because it is short. One that came back from the browser can't be guessed, so a flood of junk must not keep it out.
guests.post("/:key/moves", small, async (c) => {
  const { app } = c.var;
  if (!(await under(c.env.LIMIT_OPEN, `move ${app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  const body = read(c, gameMove, await json(c));
  if ("no" in body) return body.no;
  const { code, verifier } = body.ok;
  if (verifier === undefined && !(await under(c.env.LIMIT_PUBLIC, `${app.id} move`))) return refuse(c, "slow_down");
  // Before the code is used, so that the game can drop the secret and send the rest again.
  const guest = body.ok.guest === undefined ? undefined : guestOfSecret(app.id, body.ok.guest);
  if (guest === null) return refuse(c, "bad_player_secret");
  const said = await object(c).guestMove({ code, verifier, guest }, app.room);
  // The guest went into the account, so they are a deleted player: for a restore, as after a sign-in.
  if ("gone" in said && said.gone) await recordDeletion(c.env, app, said.gone.hash, said.gone.at);
  return withSecret(c, said);
});

// From a game that draws its own board. A report only marks a name for the developer: `reportName`. The answer is the same whatever became of it, so it says nothing about a name or a player.
guests.post("/:key/names/report", small, async (c) => {
  const { app } = c.var;
  if (!(await under(c.env.LIMIT_OPEN, `report ${app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  const body = read(c, nameReport, await json(c));
  if ("no" in body) return body.no;
  await object(c).reportName(body.ok.handle, body.ok.name, app.room);
  return c.body(null, 204);
});

/** The player's choice about player segments. As a deletion, a no waits for no other count of a minute. */
guests.put("/:key/player/segments", small, async (c) => {
  const body = read(c, segmentChoice, await json(c));
  if ("no" in body) return body.no;
  const closed = body.ok.on ? noYes(c) : null;
  if (closed) return closed;
  const who = await guestOf(c, body.ok.on ? "choices" : null);
  return "no" in who ? who.no : answer(c, await object(c).guestChoice(who.who, "segments", body.ok.on, c.var.app.room));
});

/** Whether the player wants to be in public lists. To hide is the no, and passes as one. What the developer said about them is apart: app-object/hidden.ts. */
guests.put("/:key/player/hidden", small, async (c) => {
  const body = read(c, hideChoice, await json(c));
  if ("no" in body) return body.no;
  const closed = body.ok.on ? null : noYes(c);
  if (closed) return closed;
  const who = await guestOf(c, body.ok.on ? null : "choices");
  return "no" in who ? who.no : answer(c, await object(c).guestChoice(who.who, "hidden", body.ok.on, c.var.app.room));
});

guests.get("/:key/player/hidden", async (c) => {
  const who = await guestOf(c, "choice reads");
  return "no" in who ? who.no : answer(c, await object(c).guestHides(who.who));
});

/** Whether the player's scores go to Steam, for the switch in the game. The yes comes only with a sign-in with Steam: calls/sign-in.ts. */
guests.get("/:key/player/steam", async (c) => {
  const who = await guestOf(c, "choice reads");
  return "no" in who ? who.no : answer(c, await object(c).readSteam(who.who));
});
guests.delete("/:key/player/steam", async (c) => {
  const who = await guestOf(c, null);
  return "no" in who ? who.no : answer(c, await object(c).stopSteam({ holder: who.who }, strangersOut(c.var.app.room)));
});

/** The player's own name. Only to take it away passes a closed app and a full limit, and it waits for no other count of a minute. */
guests.put("/:key/player/name", small, async (c) => {
  const body = read(c, gameName, await json(c));
  if ("no" in body) return body.no;
  const { id, room: left } = c.var.app;
  const { name, check } = body.ok;
  const takes = name === null && !check;
  if (!takes) {
    const closed = noYes(c);
    if (closed) return closed;
    // Here, or such calls would use up what the player may still take away today.
    if (strangersOut(left)) return refuse(c, "over_budget");
    // As for new players: a whole IPv6 site counts as one. A check saves nothing, so only the player's own minute counts it.
    if (!check && !(await under(c.env.LIMIT_OPEN, `name ${id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  }
  const who = await guestOf(c, takes ? null : "names");
  return "no" in who ? who.no : answer(c, await object(c).setGuestName(who.who, { name, check }, left, countryOf(c.req.raw.cf?.country)));
});

guests.get("/:key/player/name", async (c) => {
  const who = await guestOf(c, "name reads");
  return "no" in who ? who.no : answer(c, await object(c).guestName(who.who));
});

/** All that we hold about the player, as the developer's server gets it: what is hidden or blocked is in it too. It has a count of its own, because it reads much. */
guests.get("/:key/player", async (c) => {
  const who = await guestOf(c, "copies");
  if ("no" in who) return who.no;
  const copy = await object(c).guestCopy(who.who);
  return copy ? c.json(await withMoves(c.env, c.var.app, copy)) : refuse(c, "bad_player_secret");
});

guests.delete("/:key/player", async (c) => {
  const who = await guestOf(c, null);
  return "no" in who ? who.no : answer(c, await eraseGuest(c.env, c.var.app, who.who));
});
