import { type Context, Hono } from "hono";
import { appObject } from "../app-object";
import type { App } from "../apps";
import type { PushPage } from "../contract";
import { full, strangersOut } from "../guard";
import { pushKeys } from "../push";
import { pushChoice, pushDevice, pushDeviceId, pushOpened, pushStatsPart, pushTest } from "../schemas";
import { type Api, answer, closedBy, json, object, read, small, upTo } from "../wire";
import { closed, named, proved } from "./friends";
import { guestOf } from "./guests";

/*
 * What a player chose about push, and their devices: app-object/push.ts. The developer's server names the player. A game without one proves its player with their secret, and reaches no other.
 * The player token opens none of these. worker/v1.ts and worker/public.ts mount them, each behind its gate. The key for browsers is in worker/public.ts, because the cache answers it.
 */
export const serverPush = new Hono<Api>();
export const gamePush = new Hono<Api>();

for (const [calls, base, find, game] of [
  [serverPush, "/players/:id", named, false],
  [gamePush, "/:key", proved, true],
] as const) {
  calls.get(`${base}/push`, async (c) => {
    const found = await find(c, "push reads");
    return "no" in found ? found.no : answer(c, await object(c).readPush(found.who));
  });

  calls.put(`${base}/push`, small, async (c) => {
    const body = read(c, pushChoice, await json(c));
    if ("no" in body) return body.no;
    const { push, news } = body.ok;
    const yes = push !== false && (push || news);
    const no = yes ? closed(c, game) : null;
    if (no) return no;
    // Only a yes counts for the minute of the app, so no flood keeps somebody from a no.
    const found = await find(c, yes ? "push" : null);
    if ("no" in found) return found.no;
    // Whether the rest takes something away depends on what is off now, so the object decides.
    const { app } = c.var;
    const why = closedBy(c) ?? (full(app, { writes: true, stranger: game }) ? "over_budget" : null);
    return answer(c, await object(c).setPush(found.who, body.ok, app.room, why));
  });

  // An address has up to 4 KB, and JSON can write one character of it as more.
  calls.put(`${base}/push/devices`, upTo(8 * 1024), async (c) => {
    const found = await find(c, "push devices");
    if ("no" in found) return found.no;
    const body = read(c, pushDevice, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).setDevice(found.who, body.ok, c.var.app.room));
  });

  calls.delete(`${base}/push/devices/:device`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const id = read(c, pushDeviceId, c.req.param("device"));
    return "no" in id ? id.no : answer(c, await object(c).removeDevice(found.who, id.ok, game && strangersOut(c.var.app.room)));
  });
}

/** Such a signal of a browser is a no to being counted: worker/consent.ts. The answer is the same as for what did not count. */
const saysNo = (c: Context) => c.req.header("DNT") === "1" || c.req.header("Sec-GPC") === "1";

gamePush.post("/:key/push/opened", small, async (c) => {
  const found = await guestOf(c, "push opened");
  if ("no" in found) return found.no;
  const body = read(c, pushOpened, await json(c));
  if ("no" in body) return body.no;
  const { news, kind } = body.ok;
  return saysNo(c) ? c.json({ counted: false }) : answer(c, await object(c).countOpened(found.who, news === undefined ? { kind: kind! } : { news }, c.var.app.room));
});

serverPush.post("/push/test", small, async (c) => {
  const body = read(c, pushTest, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).testPush(body.ok.player, body.ok.device, c.var.app.room, body.ok.group));
});

serverPush.get("/push/stats", async (c) => {
  const asked = read(c, pushStatsPart, c.req.query());
  return "no" in asked ? asked.no : c.json(await object(c).pushStats(asked.ok.days));
});

/** For the page of the app and for an agent: no key, no address and no player. */
export async function pushOfApp(env: Env, app: App): Promise<PushPage> {
  const object = appObject(env, app);
  const [setup, { days }, keys] = await Promise.all([object.setup() as Promise<{ messages?: { push?: { web: boolean } | null } | null }>, object.pushStats(30), pushKeys(env.DB, app.id)]);
  return { on: !!setup.messages?.push, keys: keys.filter(({ channel }) => channel !== "web" || setup.messages?.push?.web).map(({ channel, ids, wrong }) => ({ channel, names: ids.bundles ?? (ids.project ? [ids.project] : []), wrong })), days };
}
