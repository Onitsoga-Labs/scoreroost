import { Hono } from "hono";
import { SETUP_BYTES } from "../numbers";
import { simulate } from "../schemas";
import { type Api, answer, json, object, read, refuse, upTo } from "../wire";

/* The simulator. A replay is part of the check of a setup: calls/progress.ts. worker/v1.ts mounts this behind its gate. */
export const tries = new Hono<Api>();

tries.post("/simulate", upTo(SETUP_BYTES), async (c) => {
  const body = read(c, simulate, await json(c));
  if ("no" in body) return body.no;
  // The object looks up itself whether its app is a test app. This look only answers a live app without waking it.
  return c.var.app.test_of === null ? refuse(c, "not_a_test_app") : answer(c, await object(c).simulate(body.ok, c.var.app.room));
});
