import { Hono } from "hono";
import { z } from "zod";
import { noteChange, savedAll } from "../changes";
import { full } from "../guard";
import { SETUP_BYTES } from "../numbers";
import { goalGift, onlyNamesOff, playerId, points, pointsPart, progressPart, replayChecks, ruleKey, setup, streakChange } from "../schemas";
import { type Api, answer, json, keyOf, object, read, refuse, small, upTo } from "../wire";

/* The setup of an app, and a player's progress. worker/v1.ts mounts this behind its gate. */
export const progress = new Hono<Api>();

progress.get("/setup", async (c) => c.json(await object(c).setup()));

const asked = replayChecks(setup);

progress.post("/setup", upTo(SETUP_BYTES), async (c) => {
  const sent = await json(c);
  const stop = onlyNamesOff(sent) ? null : full(c.var.app, { writes: true, stranger: false });
  if (stop) return refuse(c, "over_budget", { product: stop.product, level: stop.level });
  const body = read(c, asked, sent);
  if ("no" in body) return body.no;
  return answer(c, body.ok.replay ? await object(c).replay(body.ok, c.var.app.room) : savedAll(body.ok, await noteChange(c.env.DB, "key", c.var.app, await object(c).saveSetup(body.ok, c.var.app.room))));
});

progress.get("/players/:id/progress", async (c) => {
  const asked = read(c, progressPart.extend({ id: playerId }), { ...c.req.query(), ...c.req.param() });
  return "no" in asked ? asked.no : answer(c, await object(c).progress(asked.ok.id, asked.ok.utc_offset));
});

const oneGoal = z.strictObject({ id: playerId, goal: ruleKey });

progress.post("/players/:id/goals/:goal", small, async (c) => {
  const asked = read(c, oneGoal, c.req.param());
  if ("no" in asked) return asked.no;
  const body = read(c, goalGift, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).giveGoal(asked.ok.id, asked.ok.goal, body.ok.level, key.ok, c.var.app.room));
});

progress.delete("/players/:id/goals/:goal", async (c) => {
  const asked = read(c, oneGoal, c.req.param());
  return "no" in asked ? asked.no : answer(c, await object(c).removeGoal(asked.ok.id, asked.ok.goal));
});

progress.get("/players/:id/points", async (c) => {
  const asked = read(c, pointsPart.extend({ id: playerId }), { ...c.req.query(), ...c.req.param() });
  if ("no" in asked) return asked.no;
  const { id, ...part } = asked.ok;
  return answer(c, await object(c).pointsLines(id, part));
});

progress.post("/players/:id/points", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, points, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).points(id.ok, body.ok, key.ok, c.var.app.room));
});

progress.post("/players/:id/streaks", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, streakChange, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).streak(id.ok, body.ok, key.ok, c.var.app.room));
});
