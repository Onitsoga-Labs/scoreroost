import { Hono } from "hono";
import { z } from "zod";
import { leagueKey, playerId } from "../schemas";
import { type Api, answer, object, read } from "../wire";

/* A player's group in a league. worker/v1.ts mounts this behind its gate. */
export const leagues = new Hono<Api>();

leagues.get("/players/:id/leagues/:league", async (c) => {
  const asked = read(c, z.strictObject({ id: playerId, league: leagueKey }), c.req.param());
  return "no" in asked ? asked.no : answer(c, await object(c).league(asked.ok.league, asked.ok.id));
});
