import { type Context, Hono } from "hono";
import { noteChange } from "../changes";
import { forward, oneWebhook, sendAgain, webhook } from "../schemas";
import { oneModule, putModule, readModule, removeModule } from "./rules-module";
import { type Api, answer, json, object, read, refuse, small } from "../wire";

/* Webhooks, the module that judges matches in their place, and the clock of a test app. worker/v1.ts mounts this behind its gate. */
export const time = new Hono<Api>();

/** The answer to a change, with its line in the trail. */
const noted = async (c: Context<Api>, said: object, what: string) => answer(c, await noteChange(c.env.DB, "key", c.var.app, said, what));

// The one answer with the secrets of the webhooks: it goes to the developer's own server.
time.get("/webhooks", async (c) => c.json(await object(c).webhooks()));

time.post("/webhooks", small, async (c) => {
  const body = read(c, webhook, await json(c));
  if ("no" in body) return body.no;
  const { moved: _, ...said } = { moved: false, ...(await object(c).saveWebhook(body.ok, c.var.app.room)) };
  return noted(c, said, "webhook.save");
});

time.post("/webhooks/send-again", small, async (c) => {
  const body = read(c, sendAgain, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).sendAgain(body.ok.number, c.var.app.room));
});

time.post("/webhooks/:id/test", async (c) => {
  const asked = read(c, oneWebhook, c.req.param());
  return "no" in asked ? asked.no : answer(c, await object(c).testWebhook(asked.ok.id, c.var.app.room));
});

time.delete("/webhooks/:id", async (c) => {
  const asked = read(c, oneWebhook, c.req.param());
  return "no" in asked ? asked.no : noted(c, await object(c).removeWebhook(asked.ok.id), "webhook.remove");
});

time.post("/webhooks/:id/new-secret", async (c) => {
  const asked = read(c, oneWebhook, c.req.param());
  return "no" in asked ? asked.no : noted(c, await object(c).newSecret(asked.ok.id, c.var.app.room), "webhook.new_secret");
});

time.get("/rules-module", async (c) => c.json(await readModule(c)));
time.put("/rules-module", oneModule, async (c) => answer(c, await putModule(c, "key", await c.req.arrayBuffer())));
time.delete("/rules-module", async (c) => c.json(await removeModule(c, "key")));

// The object looks up itself whether its app is a test app. This look only answers a live app without waking it.
time.post("/clock", small, async (c) => {
  const body = read(c, forward, await json(c));
  if ("no" in body) return body.no;
  return c.var.app.test_of === null ? refuse(c, "not_a_test_app") : noted(c, await object(c).forward(body.ok.forward_minutes, c.var.app.room), "clock.forward");
});

time.post("/clock/reset", async (c) => (c.var.app.test_of === null ? refuse(c, "not_a_test_app") : noted(c, await object(c).resetClock(c.var.app.room), "clock.reset")));
