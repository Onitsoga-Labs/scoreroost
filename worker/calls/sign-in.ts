import { type Context, Hono } from "hono";
import { appObject } from "../app-object";
import { puzzleOf, solved } from "../code";
import { isThrowaway } from "../inbox";
import { bitsFor } from "../puzzle";
import type { Opened } from "../app-object/join";
import type { Proof } from "../app-object/sign-ins";
import { DAY, HOUR, openBy } from "../app-object/day";
import type { App } from "../apps";
import { mailText } from "../app-object/mail-code";
import { full, playerMails, strangersOut } from "../guard";
import { isFull, midnight, takeOne, visitorOf } from "../limit";
import { openPart, playerMailOf, sendPlayerCode } from "../player-mail";
import { cameBack, eraseByProof, recordDeletion } from "../players";
import { whoPlays } from "../play-games";
import { whoIsInGameCenter, whoSigned } from "../provider-token";
import { madeForChildren } from "../profile";
import { endOfNonce, guestOfSecret, sealNonce, sealSignedIn, signedInId, steamIdentity } from "../public-keys";
import { goneSignIn, goneSignInToo, linkCodeWith, linkWith, mailCodeWith, playerId, serverLinkWith, serverSignInWith, signInWith, startSignIn, unlinkWith } from "../schemas";
import { playSecretOf, steamKeyOf, waysOf } from "../sign-in-ids";
import { isPaused, whoIsOnSteam } from "../steam";
import type { z } from "zod";
import { SIGNED_IN_DAYS } from "../sign-in-words";
import type { Reason } from "../reasons";
import { report } from "../report";
import { type Api, answer, json, noYes, object, read, refuse, under, upTo } from "../wire";
import { mayTake } from "./guests";

/*
 * Players sign in with Google, Apple, Game Center, Play Games, Steam or a code by email inside the game. The game sends us what the provider gave it: a signed token, a signature, a code or a ticket.
 * We keep the id that we make from it, and nothing else. worker/public.ts mounts `signIn` behind its gate, and worker/v1.ts `serverSignIn` behind its own.
 */
export const signIn = new Hono<Api>();
export const serverSignIn = new Hono<Api>();

const small = upTo(8 * 1024);
/** Which list of the studio has the ids. Game Center signs for a bundle ID, and those are in the list of Apple. */
const LIST = { google: "google", apple: "apple", game_center: "apple", play_games: "play_games", steam: "steam" } as const;

signIn.post("/:key/sign-in/start", small, async (c) => {
  const { app } = c.var;
  // More than for a sign-in, because it stores nothing, and a page with both buttons asks twice.
  if (!(await under(c.env.LIMIT_VISITOR, `sign-in start ${app.id} ${visitorOf(c.req.raw)}`))) return refuse(c, "slow_down");
  const body = read(c, startSignIn, await json(c));
  if ("no" in body) return body.no;
  const { provider, for: purpose } = body.ok;
  // Who wants to leave can, whatever the app has become.
  if (!purpose && (await madeForChildren(c.env.DB, app.id))) return forChildren(c);
  // Whether codes by email are on is asked by the next call, which has to wake the app anyway.
  if (provider === "email") return c.json({ ...sealNonce(app.id, provider), ...puzzleOf(bitsFor(openPart((await playerMails(c.env.DB, app.id)).open).filled), undefined, puzzlesOf(app)) });
  // A test app takes a made-up token too, and that needs no client id.
  if (!app.test_of && !(await waysOf(c.env.DB, app.workspace))[LIST[provider]].length) return refuse(c, "sign_in_not_set_up");
  const made = sealNonce(app.id, provider);
  return c.json(provider === "steam" ? { ...made, identity: steamIdentity(made.nonce) } : made);
});

const puzzlesOf = ({ id }: App) => ` of players ${id}`;
/**
 * Sends a code by email. Every refusal here goes by the app, the text of the address and the part of the mails that is open to all, and never by whether the address has a player.
 * The mail goes out after the answer, so neither the answer nor its time says it.
 */
signIn.post("/:key/sign-in/code", small, async (c) => {
  if (!(await visitorFits(c))) return refuse(c, "slow_down");
  const body = read(c, mailCodeWith, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  const { email, nonce, for: purpose } = body.ok;
  const forDelete = purpose !== undefined;
  // A closed app still takes a deletion, and nothing else.
  const closed = forDelete ? null : noYes(c);
  if (closed) return closed;
  // The code would open nothing: the sign-in with it is refused.
  if (!forDelete && full(app, { writes: true, stranger: true })) return refuse(c, "over_budget");
  if (!forDelete && (await madeForChildren(c.env.DB, app.id))) return forChildren(c);
  if (endOfNonce(app.id, "email", nonce) === null) return refuse(c, "wrong_nonce");
  if (email.startsWith("test:") !== !!app.test_of) return refuse(c, app.test_of ? "test_app_address" : "wrong_sign_in");
  if (!forDelete && isThrowaway(email)) return refuse(c, "throwaway_address");
  if (!app.test_of) {
    if (!forDelete && !(await object(c).takesMailCodes())) return refuse(c, "sign_in_not_set_up");
    if ((await playerMailOf(c.env, app.workspace)) !== "ready") return refuse(c, "no_mail");
  }
  const puzzle = await solved(body.ok, puzzlesOf(app));
  if (!puzzle) return refuse(c, "wrong_puzzle");
  if (app.test_of) return c.json({ sent: true });
  const places = await playerMails(c.env.DB, app.id);
  const { until } = openPart(places.open);
  // Once that part is full, a flood must write nothing, so the puzzle then works again until its end, for this address only. Who has a player still gets a code, from the part that is kept for them.
  if (until === null && !(await takeOne(puzzle.name, 1, puzzle.until))) return refuse(c, "wrong_puzzle");
  c.executionCtx.waitUntil(sendPlayerCode(c.env, app, object(c), c.req.param("key"), email, forDelete, places));
  return until === null ? c.json({ sent: true }) : refuse(c, "mail_full", { retry_after: Math.ceil((until - Date.now()) / 1000) });
});

signIn.post("/:key/sign-in", small, async (c) => {
  return (await visitorFits(c)) ? enter(c, false) : refuse(c, "slow_down");
});

serverSignIn.post("/sign-in", small, (c) => enter(c, true));

async function enter(c: Context<Api>, server: boolean) {
  const { app } = c.var;
  const body = read(c, server ? serverSignInWith : signInWith, await json(c));
  if ("no" in body) return body.no;
  if (await madeForChildren(c.env.DB, app.id)) return forChildren(c);
  // Before the nonce is used, so that the game can drop the secret and send the rest again.
  const guest = body.ok.guest === undefined ? undefined : guestOfSecret(app.id, body.ok.guest);
  if (guest === null) return refuse(c, endOfNonce(app.id, body.ok.provider, body.ok.nonce) === null ? "wrong_nonce" : "bad_player_secret");
  const { proof, no } = await proven(c, body.ok, server);
  if (no) return no;
  const said = await appObject(c.env, app).signIn({ ...proof, guest, server }, app.room);
  if ("refused" in said) return refusedFor(c, body.ok, server, said);
  // The lists in D1, for a restore: the guest who went into the account is a deleted player, and the one who came back is none any more. When one fails, the next sign-in writes it.
  if (said.gone) await recordDeletion(c.env, app, said.gone.hash, said.gone.at);
  if (said.back) await cameBack(c.env, app, said.back.hash, said.back.at);
  // The developer's own id has the developer's own sign-in, so it gets no secret of ours.
  return c.json(said.own ? { player: said.player, sign_ins: said.sign_ins, steam_sync: said.steam_sync } : withSecret(app, said));
}

/*
 * One account across sign-ins: app-object/join.ts. Each call needs a proof of its own, and a secret of ours opens none of them.
 * In a game they count as sign-ins, for the visitor, the person and the app.
 */

signIn.post("/:key/sign-in/link-code", small, async (c) => {
  if (!(await visitorFits(c))) return refuse(c, "slow_down");
  const body = read(c, linkCodeWith, await json(c));
  if ("no" in body) return body.no;
  if (await madeForChildren(c.env.DB, c.var.app.id)) return forChildren(c);
  const { proof, no } = await proven(c, body.ok, false);
  if (no) return no;
  const said = await object(c).linkCode(proof, c.var.app.room);
  return "refused" in said ? refusedFor(c, body.ok, false, said) : c.json(said);
});

signIn.post("/:key/sign-in/link", small, async (c) => {
  if (!(await visitorFits(c))) return refuse(c, "slow_down");
  const body = read(c, linkWith, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  if (await madeForChildren(c.env.DB, app.id)) return forChildren(c);
  const { proof, no } = await proven(c, body.ok, false);
  if (no) return no;
  const said = await object(c).link(proof, body.ok.code, body.ok.keep, app.room);
  if ("refused" in said) return refusedFor(c, body.ok, false, said);
  if (said.gone) await recordDeletion(c.env, app, said.gone.hash, said.gone.at); // When it fails, the next sign-in writes it.
  return c.json({ ...withSecret(app, said), merged: said.merged });
});

// It only takes away, so no share of the day stops it, and it passes a closed app. In a game that is made for children by now nobody gets a nonce, so there the developer's server does it.
signIn.post("/:key/sign-in/unlink", small, async (c) => {
  if (!(await visitorFits(c))) return refuse(c, "slow_down");
  const body = read(c, unlinkWith, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  const { proof, no } = await proven(c, body.ok, false, " removals");
  if (no) return no;
  const extra = strangersOut(app.room);
  if (extra && !(await mayTake(c, proof.id))) return refuse(c, "over_budget");
  const said = await object(c).unlink(proof, body.ok.remove, extra);
  if ("refused" in said) return refusedFor(c, body.ok, false, said);
  return c.json("left" in said ? said : { ...withSecret(app, said), ...(said.stayed && { stayed: said.stayed }) });
});

// A right of the player, as DELETE /player: for one whose secret has ended or is on no device. The answer is the same when there was nobody.
signIn.post("/:key/sign-in/delete", small, async (c) => {
  if (!(await visitorFits(c))) return refuse(c, "slow_down");
  const body = read(c, linkCodeWith, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  const { proof, no } = await proven(c, body.ok, false, DELETIONS);
  if (no) return no;
  if (strangersOut(app.room) && !(await mayTake(c, proof.id))) return refuse(c, "over_budget");
  const said = await eraseByProof(c.env, app, proof);
  return "refused" in said ? refusedFor(c, body.ok, false, said) : c.json(said);
});

serverSignIn.post("/players/:id/sign-ins", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, serverLinkWith, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  if (await madeForChildren(c.env.DB, app.id)) return forChildren(c);
  const { proof, no } = await proven(c, body.ok, true);
  if (no) return no;
  const { add, keep, saves } = body.ok;
  const said = await object(c).serverJoin(id.ok, proof, { add, keep, saves }, app.room);
  if ("refused" in said) return answer(c, said);
  const { gone, ...rest } = said;
  if (gone) await recordDeletion(c.env, app, gone.hash, gone.at);
  return c.json(rest);
});

serverSignIn.delete("/players/:id/sign-ins/:signIn", async (c) => {
  const asked = read(c, goneSignIn, c.req.param());
  if ("no" in asked) return asked.no;
  const too = read(c, goneSignInToo, c.req.query());
  return "no" in too ? too.no : answer(c, await object(c).serverUnlink(asked.ok.id, asked.ok.signIn, too.ok.newer !== undefined));
});

const forChildren = (c: Context<Api>) => refuse(c, "not_for_children", { features: ["sign_in"] });
/** Before the token is looked at: a check of a signature is work, and anybody with the key can ask for one. */
const visitorFits = (c: Context<Api>) => under(c.env.LIMIT_OPEN, `sign-in ${c.var.app.id} ${visitorOf(c.req.raw, 48)}`);

/** Steam says yes to the same ticket again, so one good ticket would otherwise use up its checks. */
async function refusedFor(c: Context<Api>, { token }: Sent, server: boolean, said: { refused: string }) {
  if (typeof token !== "string" && "ticket" in token && !server) await countJunk(c.var.app, token.app_id);
  return answer(c, said);
}

/** The player with a new secret, and the list of their sign-ins when they have more than one. */
function withSecret(app: App, { player, handle, ended, sign_ins, steam_sync }: Opened) {
  const until = Date.now() + SIGNED_IN_DAYS * DAY;
  return { player, secret: sealSignedIn(app.id, { id: player, handle, ended, until }), expires_at: new Date(until).toISOString(), ...(sign_ins && { sign_ins }), ...(steam_sync !== undefined && { steam_sync }) };
}

const DELETIONS = " deletions";
type Sent = z.output<typeof linkCodeWith> & { steam_sync?: boolean };
/** The proof in this body, checked and counted. The app's object uses it up. */
async function proven(c: Context<Api>, sent: Sent, server: boolean, what = server ? " server" : ""): Promise<{ proof: Proof; no?: undefined } | { proof?: undefined; no: Response }> {
  const { app } = c.var;
  const { provider, nonce } = sent;
  const ends = endOfNonce(app.id, provider, nonce);
  if (ends === null) return { no: refuse(c, "wrong_nonce") };
  const checked = await idOf(c, app, sent, server, what === DELETIONS);
  if ("no" in checked) return { no: refuse(c, checked.no) };
  // Counted only now, so that junk cannot use it up. The person comes first: one good token, sent again and again, must not stop the others.
  // Games, the developer's server and removals have a count each, so that a flood of sign-ins in games stops neither of the others.
  const count = `${app.id} sign-in${what}`;
  if (!(await under(c.env.LIMIT_PLAYER, `${count} ${checked.id}`)) || !(await under(c.env.LIMIT_PUBLIC, count))) return { no: refuse(c, "slow_down") };
  // The SteamID goes on only with the player's yes.
  const steam = sent.steam_sync === undefined ? undefined : sent.steam_sync ? (checked.steam ?? null) : null;
  return { proof: { id: checked.id, provider, nonce, ends, once: checked.once, mail: checked.mail, ...(steam !== undefined && { steam }) } };
}

/** Our id of the person whom the token is about, or why it does not pass. `once`: what else may be used one time only. `mail`: the code by email that is used up with it. `steam`: the SteamID. */
async function idOf(c: Context<Api>, app: App, { provider, token, nonce }: Sent, server: boolean, forDelete: boolean): Promise<{ id: string; once?: { text: string; ends: number }; mail?: string; steam?: string } | { no: Reason }> {
  const idFor = (who: string) => signedInId(app.workspace, app.test_of ? "test" : "live", provider, who);
  if (typeof token === "string" && token.startsWith("test:")) return app.test_of ? { id: signedInId(app.workspace, "made up", provider, token.slice(5)) } : { no: "wrong_sign_in" };
  if (provider === "email") {
    if (typeof token === "string" || !("email" in token)) return { no: "wrong_sign_in" }; // The schema lets no such token through.
    if (app.test_of) return { no: "test_app_address" };
    const id = idFor(token.email);
    const mail = mailText(id, token.code, forDelete);
    const said = await object(c).codeFits(mail, forDelete);
    return "refused" in said ? { no: said.refused as Reason } : { id, mail };
  }
  const ways = await waysOf(c.env.DB, app.workspace);
  if (!ways[LIST[provider]].length) return { no: "sign_in_not_set_up" };
  if (typeof token !== "string" && "ticket" in token) {
    const plays = await whoHasTicket(c, app, token, nonce, server);
    return "no" in plays ? plays : { id: idFor(plays.who), steam: plays.who };
  }
  const ids = ways[provider === "google" || provider === "play_games" ? provider : "apple"];
  if (typeof token !== "string") {
    if ("email" in token) return { no: "wrong_sign_in" };
    if (!("code" in token)) {
      const signed = await whoIsInGameCenter(token, ids);
      return "no" in signed ? signed : { id: idFor(signed.who), once: signed.once };
    }
    const secret = await playSecretOf(c.env.DB, app.workspace, token.client_id);
    if (!secret) return { no: "wrong_client_id" };
    const plays = await whoPlays(token.client_id, secret, token.code);
    return "no" in plays ? plays : { id: idFor(plays.who) };
  }
  if (provider !== "google" && provider !== "apple") return { no: "wrong_sign_in" }; // The schema lets no such text through.
  const signed = await whoSigned(provider, token, ids, nonce);
  return "no" in signed ? signed : { id: idFor(signed.who) };
}

/** Checks of tickets a day, for each Steam app. Valve's terms allow 100,000 calls, and the developer may use some for something else. */
const CHECKS = { game: 40_000, server: 10_000 };
const MANY_REFUSED = 100; // In an hour.
const junkOf = ({ workspace }: App, steamApp: number) => `steam refused ${workspace} ${steamApp}`;
/** One more try that came to nothing. A full count is not written again. */
const countJunk = (app: App, steamApp: number) => takeOne(junkOf(app, steamApp), MANY_REFUSED, Date.now() + HOUR);
/** The desk hears that a count is full, without which Steam app or player. */
const busy = ({ id }: App) => {
  report({ event: "steam_checks_used", app: id });
  return { no: "steam_busy" as const };
};

/**
 * The SteamID of the one who plays. A stranger with the public key can make us ask Steam, so games have a count of their own that opens by the hour:
 * a flood of junk costs them an hour and not the day, and never the developer's server. While Steam refuses many, one visitor gets few tries a minute.
 */
async function whoHasTicket(c: Context<Api>, app: App, { app_id, ticket }: { app_id: number; ticket: string }, nonce: string, server: boolean): Promise<{ who: string } | { no: Reason }> {
  const { workspace } = app;
  const key = await steamKeyOf(c.env.DB, workspace, app_id);
  if (!key) return { no: "wrong_client_id" };
  if (isPaused(app_id, key)) return { no: "steam_refused" };
  const of = `${workspace} ${app_id}`;
  if (server) {
    if (!(await takeOne(`steam server ${of}`, CHECKS.server, midnight()))) return busy(app);
    return whoIsOnSteam(app_id, key, ticket, steamIdentity(nonce));
  }
  if ((await isFull(junkOf(app, app_id), MANY_REFUSED)) && !(await under(c.env.LIMIT_STEAM, `${of} ${visitorOf(c.req.raw, 48)}`))) return { no: "slow_down" };
  if (!(await takeOne(`steam games ${of}`, openBy(CHECKS.game, Date.now()), midnight()))) return busy(app);
  const said = await whoIsOnSteam(app_id, key, ticket, steamIdentity(nonce));
  if ("no" in said && said.no === "wrong_sign_in") await countJunk(app, app_id);
  return said;
}
