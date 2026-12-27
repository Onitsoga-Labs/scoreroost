import { Hono } from "hono";
import { cupReady, cupResult, editionId, editionPart, matchId, nothingSent, playerId } from "../schemas";
import { type Api, answer, json, object, read, small } from "../wire";
import { guestOf } from "./guests";

/*
 * Tournaments: app-object/tournament.ts. Two sides: the developer's server with a secret key, and a game with the secret of a player.
 * Both are mounted behind their gate, in worker/v1.ts and worker/public.ts. What a game reads without a secret stands in worker/public.ts.
 * No call needs an `Idempotency-Key`: each says what should be true, so the same again changes nothing.
 */
export const serverTournaments = new Hono<Api>();

serverTournaments.get("/tournaments", async (c) => {
  const asked = read(c, nothingSent, c.req.query());
  return "no" in asked ? asked.no : answer(c, await object(c).listCups({ server: true }));
});

serverTournaments.get("/tournaments/:id", async (c) => {
  const asked = read(c, editionPart.extend({ id: editionId }), { ...c.req.query(), id: c.req.param("id") });
  if ("no" in asked) return asked.no;
  const { id, ...part } = asked.ok;
  return answer(c, await object(c).readCup(id, part, { server: true }));
});

const entrant = nothingSent.extend({ id: editionId, player: playerId });

serverTournaments.put("/tournaments/:id/players/:player", small, async (c) => {
  const asked = read(c, entrant, c.req.param());
  if ("no" in asked) return asked.no;
  const body = read(c, nothingSent, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).joinCup({ id: asked.ok.player }, asked.ok.id, c.var.app.room));
});

serverTournaments.delete("/tournaments/:id/players/:player", async (c) => {
  const asked = read(c, entrant, c.req.param());
  return "no" in asked ? asked.no : answer(c, await object(c).leaveCup({ id: asked.ok.player }, asked.ok.id));
});

serverTournaments.post("/tournaments/:id/matches/:match", small, async (c) => {
  const [id, match] = [read(c, editionId, c.req.param("id")), read(c, matchId, c.req.param("match"))];
  if ("no" in id) return id.no;
  if ("no" in match) return match.no;
  const body = read(c, cupResult, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).resultOfMatch(id.ok, match.ok, body.ok, c.var.app.room));
});

serverTournaments.delete("/tournaments/:id", async (c) => {
  const id = read(c, editionId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).stopCup(id.ok));
});

/** The calls of a game. The player is the one whose secret came with the call, and no body can name another. No call here takes a result. */
export const gameTournaments = new Hono<Api>();
/** The sign-ups of all players of the app together, so that they never use up the minute of the scores. */
const COUNTED = "tournaments";

gameTournaments.put("/:key/tournaments/:id/me", small, async (c) => {
  const who = await guestOf(c, COUNTED);
  if ("no" in who) return who.no;
  const id = read(c, editionId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, nothingSent, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).joinCup({ holder: who.who }, id.ok, c.var.app.room));
});

gameTournaments.delete("/:key/tournaments/:id/me", async (c) => {
  const who = await guestOf(c, null);
  if ("no" in who) return who.no;
  const id = read(c, editionId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).leaveCup({ holder: who.who }, id.ok));
});

gameTournaments.put("/:key/tournaments/:id/ready", small, async (c) => {
  const who = await guestOf(c, "tournament ready");
  if ("no" in who) return who.no;
  const id = read(c, editionId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, cupReady, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).readyCup(who.who, id.ok, body.ok.match, c.var.app.room));
});
