import { Hono } from "hono";
import { counterChange, playerId, totalSet } from "../schemas";
import { type Api, answer, json, keyOf, object, read, small } from "../wire";

/* A developer's own counters and rules. worker/v1.ts mounts this behind its gate. */
export const custom = new Hono<Api>();

custom.post("/players/:id/counters", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, counterChange, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).counter(id.ok, body.ok, key.ok, c.var.app.room));
});

/* The counters that all players share, without a player. */
custom.get("/counters", async (c) => c.json({ counters: await object(c).totals(false) }));

custom.post("/counters", small, async (c) => {
  const body = read(c, totalSet, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).setTotal(body.ok, c.var.app.room));
});

custom.get("/trials", async (c) => c.json({ trials: await object(c).trials() }));
