import { Hono } from "hono";
import { liveRoom, withRecord } from "../live";
import { playerId, roomAnswer, roomId, roomPrivate, roomRecordPart, roomsPart, serverRoom } from "../schemas";
import { type Api, answer, json, object, read, small, upTo } from "../wire";

/* Live matches, as the developer's server asks for them: app-object/rooms.ts. worker/v1.ts mounts this behind its gate. The calls of a game are in game-rooms.ts. */
export const serverRooms = new Hono<Api>();

serverRooms.post("/rooms", upTo(8 * 1024), async (c) => {
  const body = read(c, serverRoom, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).serverRoom(body.ok, c.var.app.room));
});

serverRooms.get("/rooms", async (c) => {
  const asked = read(c, roomsPart, c.req.query());
  return "no" in asked ? asked.no : answer(c, await object(c).serverRooms(asked.ok));
});

serverRooms.get("/rooms/:room", async (c) => {
  const asked = read(c, roomRecordPart.extend({ room: roomId }), { ...c.req.query(), room: c.req.param("room") });
  if ("no" in asked) return asked.no;
  const known = await object(c).roomFor(asked.ok.room);
  return answer(c, "refused" in known ? known : await withRecord(c.env, c.var.app, known, asked.ok.from));
});

serverRooms.post("/rooms/:room/result", small, async (c) => {
  const room = read(c, roomId, c.req.param("room"));
  if ("no" in room) return room.no;
  const body = read(c, roomAnswer, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).answerRoom(room.ok, body.ok.result ?? null, c.var.app.room));
});

serverRooms.post("/rooms/:room/private", upTo(8 * 1024), async (c) => {
  const room = read(c, roomId, c.req.param("room"));
  if ("no" in room) return room.no;
  const body = read(c, roomPrivate, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  const found = await object(c).seatFor(room.ok, body.ok.player);
  if ("refused" in found) return answer(c, found);
  const begins = found.made && { app: { id: app.id, jurisdiction: app.jurisdiction }, room: room.ok, made: found.made };
  return answer(c, await liveRoom(c.env, app, room.ok).private(found.seat, body.ok.data, begins));
});

serverRooms.delete("/rooms/:room", async (c) => {
  const room = read(c, roomId, c.req.param("room"));
  return "no" in room ? room.no : answer(c, await object(c).closeRoom(room.ok));
});

serverRooms.get("/players/:id/ratings", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).ratings({ id: id.ok }));
});
