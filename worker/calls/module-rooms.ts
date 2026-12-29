import { type Context, Hono } from "hono";
import { routePath } from "hono/route";
import { PROTOCOL } from "../app-object";
import type { ModuleRooms } from "../contract";
import { moduleRoom } from "../live";
import { appNow } from "../live-room";
import { ENTER, type Enter } from "../module-room-shapes";
import { asksOurs, sealTicket, ticketIn } from "../module-ticket";
import { report } from "../report";
import { askModuleRoom, cutModuleRoom, moduleRoomTicket, newModuleRoom, oneModuleRoom } from "../schemas";
import { type Api, answer, json, object, read, refuse, small, under, upTo } from "../wire";

/* Rooms that the developer's module runs alone, as the developer's server asks for them: app-object/module-rooms.ts and module-room.ts. worker/v1.ts mounts this behind its gate, and the connection before it. */
export const serverModuleRooms = new Hono<Api>();

/** The setup refuses such a kind too. This also stops a call that was made while the profile changed. */
const forChildren = (c: Context<Api>) => (c.var.app.children ? refuse(c, "not_for_children", { features: ["module_rooms"] }) : null);

/** The body of a call about one room. The name in the address wins, as everywhere. */
const sentTo = async (c: Context) => ({ ...((await json(c)) as object | undefined), key: c.req.param("key") });

// 100 players with their `data` and origins fit.
serverModuleRooms.post("/module-rooms", upTo(256 * 1024), async (c) => {
  const body = read(c, newModuleRoom, await json(c));
  if ("no" in body) return body.no;
  const no = forChildren(c);
  if (no) return no;
  const at = Date.now(); // Before the app is asked. Else a ticket that was taken back meanwhile would be the newer one, and work.
  const { key, players } = body.ok;
  const said = await object(c).openModuleRoom(body.ok, c.var.app.room);
  if ("refused" in said) return answer(c, said);
  // The app may have been stopped since the gate looked, and whoever stopped it ended the rooms that had a row by then. This one goes too, and the next call hears why.
  if ((await appNow(c.env, c.var.app)) === "closed") {
    await object(c).endModuleRoom(key);
    return refuse(c, "closed_for_now");
  }
  const { place, over, who, duplicate } = said;
  const tickets = players.map(({ player, data, rules = null, origins }) => [player, sealTicket({ app: c.var.app.id, place, who: who[player]!, data, rules, origins, over, at })]);
  return c.json({ room: key, duplicate, tickets: Object.fromEntries(tickets), connect: `${c.env.AUTH_ORIGIN.replace(/^http/, "ws")}/v1/module-rooms/connect` });
});

serverModuleRooms.post("/module-rooms/:key/tickets", upTo(8 * 1024), async (c) => {
  const body = read(c, moduleRoomTicket, await sentTo(c));
  if ("no" in body) return body.no;
  const no = forChildren(c);
  if (no) return no;
  const at = Date.now(); // As above.
  const { key, player, data, rules = null, origins } = body.ok;
  const said = await object(c).moduleRoomTicket(key, player, c.var.app.room);
  if ("refused" in said) return answer(c, said);
  const { place, over, who } = said;
  return c.json({ ticket: sealTicket({ app: c.var.app.id, place, who, data, rules, origins, over, at }) });
});

serverModuleRooms.post("/module-rooms/:key/tickets/take-back", small, async (c) => {
  const body = read(c, cutModuleRoom, await sentTo(c));
  return "no" in body ? body.no : answer(c, await object(c).cutModuleRoom(body.ok.key, body.ok.player, body.ok.gone));
});

/** What one room answers. A room that cannot be reached is another thing than none, or a game would end a match that goes on. */
serverModuleRooms.post("/module-rooms/:key/ask", small, async (c) => {
  const body = read(c, askModuleRoom, await sentTo(c));
  if ("no" in body) return body.no;
  const place = await object(c).moduleRoomPlace(body.ok.key);
  if (!place) return refuse(c, "no_module_room");
  if (place === "opening") return refuse(c, "module_silent");
  const said = await moduleRoom(c.env, place).ask(body.ok.what).catch((error: Error) => lost(c, c.var.app.id, error));
  return "none" in said ? refuse(c, "no_module_room") : "silent" in said ? refuse(c, "module_silent") : c.json({ reply: said.reply });
});

serverModuleRooms.delete("/module-rooms/:key", async (c) => {
  const asked = read(c, oneModuleRoom, c.req.param());
  return "no" in asked ? asked.no : answer(c, await object(c).endModuleRoom(asked.ok.key));
});

/** A room could not be reached. The message stays out of the log: it can quote what a player sent. */
function lost(c: Context, app: string, { name }: Error) {
  report({ event: "module_room_lost", method: c.req.method, route: routePath(c), app, name });
  return { silent: true as const };
}

/** A refusal through the opened connection, because a page can't read why one never opened. */
function closed(c: Context, code: number) {
  const { 0: page, 1: ours } = new WebSocketPair();
  ours.accept();
  ours.close(code);
  return new Response(null, { status: 101, webSocket: page, headers: asksOurs(c.req.header("Sec-WebSocket-Protocol")) ? { "Sec-WebSocket-Protocol": PROTOCOL } : {} });
}
const [NOT_ALLOWED, BROKEN, LATER] = [1008, 1011, 1013];

/**
 * The connection of a player. It asks neither D1 nor the app, which can be far away: the ticket says who comes and where the room is, and the room says whether both still count.
 * An app that was stopped has ended its rooms, also one that opened at that moment, so its tickets lead nowhere.
 */
export async function connectModuleRoom(c: Context<Api>) {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    c.header("Upgrade", "websocket");
    return refuse(c, "upgrade_needed");
  }
  const ticket = ticketIn(c.req.header("Sec-WebSocket-Protocol"));
  const origin = c.req.header("Origin"); // A phone game or a server sends none.
  if (!ticket || (origin !== undefined && !ticket.origins.includes(origin))) return closed(c, NOT_ALLOWED);
  const { app, place, who, data, rules, over, at } = ticket;
  // Not by address: whoever comes has a ticket already, and a developer can pass all lines through one server of theirs.
  const counts: [RateLimit, string][] = [[c.env.LIMIT_OPEN, `module room ${app} ${who}`], [c.env.LIMIT_PLAYERS, `${app} module rooms`]];
  for (const [limit, key] of counts) if (!(await under(limit, key))) return closed(c, LATER);
  try {
    // A request of our own, with nothing of the caller's in it but what we sealed.
    return await moduleRoom(c.env, place).fetch("https://room.invalid/", { headers: { Upgrade: "websocket", [ENTER]: encodeURIComponent(JSON.stringify({ who, data, rules, over, at } satisfies Enter)) } });
  } catch (error) {
    lost(c, app, error as Error);
    return closed(c, BROKEN);
  }
}

/** For the page of the app: counts only. */
export const readModuleRooms = (c: Parameters<typeof object>[0]): Promise<ModuleRooms> => object(c).moduleRooms();
