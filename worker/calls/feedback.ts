import { Hono } from "hono";
import { feedbackId, playerId, serverFeedback } from "../schemas";
import { type Api, answer, json, keyOf, object, read, upTo } from "../wire";

/* What players write to the developer, for a game with a server: app-object/feedback.ts. A game without one has the same three calls in guests.ts. worker/v1.ts mounts this behind its gate. */
export const feedback = new Hono<Api>();

feedback.post("/players/:id/feedback", upTo(16 * 1024), async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, serverFeedback, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).feedback(id.ok, body.ok, key.ok, c.var.app.room));
});

feedback.get("/players/:id/feedback", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).listFeedback({ id: id.ok }));
});

feedback.delete("/players/:id/feedback/:feedback", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const message = read(c, feedbackId, c.req.param("feedback"));
  return "no" in message ? message.no : answer(c, await object(c).removeFeedback({ id: id.ok }, message.ok));
});
