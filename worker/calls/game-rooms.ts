import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { Refusal } from "../app-object/score";
import type { Pass } from "../app-object/made";
import { full } from "../guard";
import { visitorOf } from "../limit";
import { liveRoom, matchLine } from "../live";
import { ENTER, type Enter } from "../live-room";
import { WAIT, type Enter as Wait } from "../match-line";
import { updateStop } from "../public";
import { findRoom, gameRoom, joinRoom, linePart, roomId, roomPart } from "../schemas";
import { type Api, answer, json, keyOf, object, read, refuse, small, under } from "../wire";
import { guestOf } from "./guests";
import { passOf, stillOpen } from "./online";

/*
 * Live matches, as a game asks for them: app-object/rooms.ts. The player is proved by their secret, or for a connection by the player token.
 * Only worker/public.ts imports this, behind its gate. The two imports of each other are fine that way: nothing here is asked before both are loaded.
 */
export const gameRooms = new Hono<Api>();
/** For all players of the app together, so that rooms never use up the minute of the scores. */
const COUNTED = "rooms";

gameRooms.get("/:key/rooms", async (c) => {
  const who = await guestOf(c, COUNTED);
  return "no" in who ? who.no : answer(c, await object(c).listRooms(who.who));
});

gameRooms.post("/:key/rooms", small, async (c) => {
  const who = await guestOf(c, COUNTED);
  if ("no" in who) return who.no;
  const key = c.req.header("Idempotency-Key") === undefined ? { ok: null } : keyOf(c);
  if ("no" in key) return key.no;
  const body = read(c, gameRoom, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).makeRoom(who.who, body.ok, key.ok, c.var.app.room));
});

gameRooms.post("/:key/rooms/find", small, async (c) => {
  const who = await guestOf(c, COUNTED);
  if ("no" in who) return who.no;
  const key = c.req.header("Idempotency-Key") === undefined ? { ok: null } : keyOf(c);
  if ("no" in key) return key.no;
  const body = read(c, findRoom, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).findMatch(who.who, body.ok, key.ok, c.var.app.room));
});

gameRooms.delete("/:key/rooms/find/:kind", async (c) => {
  const who = await guestOf(c, null);
  return "no" in who ? who.no : answer(c, await object(c).stopFinding(who.who, c.req.param("kind")));
});

gameRooms.post("/:key/rooms/join", small, async (c) => {
  const body = read(c, joinRoom, await json(c));
  if ("no" in body) return body.no;
  // Who joins the room of a match also says that they are there.
  const who = await guestOf(c, body.ok.match ? "match rooms" : COUNTED);
  if ("no" in who) return who.no;
  // Each try of a code counts for the address, or many guests of one person could guess.
  if (body.ok.code && !(await under(c.env.LIMIT_OPEN, `room code ${c.var.app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  return answer(c, await object(c).joinRoom(who.who, body.ok, c.var.app.room));
});

gameRooms.delete("/:key/rooms/:room", async (c) => {
  const who = await guestOf(c, null);
  if ("no" in who) return who.no;
  const room = read(c, roomId, c.req.param("room"));
  return "no" in room ? room.no : answer(c, await object(c).leaveRoom(who.who, room.ok));
});

gameRooms.get("/:key/ratings", async (c) => {
  const who = await guestOf(c, COUNTED);
  return "no" in who ? who.no : answer(c, await object(c).ratings({ holder: who.who }));
});

/** A connection. `open` asks the app who comes, and gives our own request to the object that keeps the connection, with nothing of the caller's in it. */
async function connect<Part extends z.ZodType<{ platform?: string; version?: string }>>(c: Context<Api>, part: Part, asked: object, open: (asked: z.output<Part>, pass: Pass, key: string) => Promise<Refusal | Response>) {
  const said = await passOf(c, part, { ...c.req.query(), ...asked }, "room connect", c.env.LIMIT_PLAYERS); // The large one: after a restart all players of an app come back at once.
  if ("no" in said) return said.no;
  const { platform, version } = said.ok;
  // A browser can send no header with a WebSocket, so the version comes in the address.
  if (await updateStop(c.env, c.var.app, platform ? `${platform}/${version}` : c.req.header("Game-Version"))) return refuse(c, "update_required");
  const opened = await open(said.ok, said.pass, c.req.param("key")!);
  return opened instanceof Response ? stillOpen(c, opened) : answer(c, opened);
}
const placeOf = ({ var: { app } }: Context<Api>) => ({ id: app.id, jurisdiction: app.jurisdiction });

gameRooms.get("/:key/rooms/:room/connect", (c) =>
  connect(c, roomPart, { room: c.req.param("room") }, async ({ room, from }, pass, key) => {
    const stop = full(c.var.app, { writes: false, stranger: true });
    const entry = await object(c).enterRoom(pass, room, stop && { product: stop.product, level: stop.level });
    if ("refused" in entry) return entry;
    return liveRoom(c.env, c.var.app, room).fetch("https://room.invalid/", { headers: { Upgrade: "websocket", [ENTER]: encodeURIComponent(JSON.stringify({ entry, app: placeOf(c), room, key, from } satisfies Enter)) } });
  }),
);

gameRooms.get("/:key/matchmaking/:kind/connect", (c) =>
  connect(c, linePart, { kind: c.req.param("kind") }, async ({ kind }, pass, key) => {
    const said = await object(c).enterLine(pass, kind, c.var.app.room);
    if ("refused" in said) return said;
    return matchLine(c.env, c.var.app).fetch("https://line.invalid/", { headers: { Upgrade: "websocket", [WAIT]: encodeURIComponent(JSON.stringify({ ...said, app: placeOf(c), key } satisfies Wait)) } });
  }),
);
