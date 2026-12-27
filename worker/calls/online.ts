import { type Context, Hono } from "hono";
import { z } from "zod";
import { CONNECT, PROTOCOL } from "../app-object";
import type { Connect } from "../app-object/online";
import { MADE } from "../app-object/player";
import { visitorOf } from "../limit";
import { closeOnline } from "../online";
import { appOfPublicKey, playerOfToken } from "../public-keys";
import { type Api, answer, object, read, refuse, under } from "../wire";
import { closedFor } from "../v1";

/*
 * Online status: app-object/online.ts. A browser can send no header with a WebSocket, so the player token comes as the second name of the protocol, and never in the address, which stands in logs.
 * worker/public.ts mounts this behind its gate, which has checked the key, the app, the website and the limits.
 */
export const online = new Hono<Api>();
const nothing = z.strictObject({});
/** The player token from `scoreroost, sr_pt_...`, as a browser sends `new WebSocket(url, ["scoreroost", token])`. */
const tokenIn = (c: Context) => {
  const [protocol, token, ...rest] = (c.req.header("Sec-WebSocket-Protocol") ?? "").split(",").map((one) => one.trim());
  return protocol === PROTOCOL && token && !rest.length ? token : "";
};

online.get("/:key/online/connect", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    c.header("Upgrade", "websocket");
    return refuse(c, "upgrade_needed");
  }
  const asked = read(c, nothing, c.req.query());
  if ("no" in asked) return asked.no;
  const { app } = c.var;
  const key = c.req.param("key");
  if (!(await under(c.env.LIMIT_VISITOR, `connect ${app.id} ${visitorOf(c.req.raw)}`))) return refuse(c, "slow_down");
  const pass = playerOfToken(app.id, tokenIn(c));
  if (!pass) return refuse(c, "bad_player_token");
  // Anybody can make guests, so they have a count of their own and never use up that of the other players.
  if (!(await under(c.env.LIMIT_OPEN, `connect ${app.id} ${pass.player}`)) || !(await under(c.env.LIMIT_PUBLIC, `${app.id} connects${pass.player.startsWith(MADE) ? " guests" : ""}`))) return refuse(c, "slow_down");

  // A request of our own, with nothing of the caller's in it: who connects is said by the sealed token and the gate only.
  const said = await object(c).fetch("https://app.invalid/", { headers: { Upgrade: "websocket", [CONNECT]: JSON.stringify({ ...pass, key } satisfies Connect) } });
  if (!said.webSocket) return answer(c, await said.json<object>());
  // The key or the app may have been stopped since the gate looked, and whoever stopped it has closed what was open by then. So we look once more, now that this one is open too.
  const now = await appOfPublicKey(c.env.DB, key);
  const origin = c.req.header("Origin");
  const why = !now ? "bad_public_key" : origin !== undefined && !now.origins.includes(origin) ? "origin_not_allowed" : await closedFor(c, now.app, now, true);
  if (!why) return said;
  said.webSocket.accept();
  said.webSocket.close(1000);
  await closeOnline(c.env, [app], key);
  return refuse(c, why);
});
