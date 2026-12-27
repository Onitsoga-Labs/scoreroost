import { type Context, Hono } from "hono";
import type { SaveOf } from "../app-object/saves";
import { deleteSave } from "../players";
import { gameSave, playerId, saveSlot, serverSave } from "../schemas";
import { type Api, answer, json, object, read, upTo } from "../wire";
import { guestOf } from "./guests";

/*
 * Game saves: app-object/saves.ts. The developer's server names the player. A game without one proves its player with their secret, and reaches no other.
 * The player token opens none of these, because it can stand in the address of a page. worker/v1.ts and worker/public.ts mount them, each behind its gate.
 */
type Found = { who: SaveOf } | { no: Response };
export const serverSaves = new Hono<Api>();
export const gameSaves = new Hono<Api>();

/** JSON can write one character as six, and the 64 KB of a save are counted without that. */
const large = upTo(400 * 1024);

const named = (c: Context<Api>): Found => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id : { who: { id: id.ok } };
};
/** `counted`: the count of a minute for all players of the app, so that saves never use up that of the scores. */
const proved = async (c: Context<Api>, counted: string | null): Promise<Found> => {
  const said = await guestOf(c, counted);
  return "no" in said ? said : { who: { holder: said.who } };
};

for (const [calls, base, find] of [
  [serverSaves, "/players/:id/saves", async (c: Context<Api>) => named(c)],
  [gameSaves, "/:key/saves", proved],
] as const) {
  calls.get(base, async (c) => {
    const found = await find(c, "save reads");
    return "no" in found ? found.no : answer(c, await object(c).saves(found.who));
  });

  calls.get(`${base}/:slot`, async (c) => {
    const found = await find(c, "save reads");
    if ("no" in found) return found.no;
    const slot = read(c, saveSlot, c.req.param("slot"));
    return "no" in slot ? slot.no : answer(c, await object(c).readSave(found.who, slot.ok));
  });

  calls.put(`${base}/:slot`, large, async (c) => {
    const found = await find(c, "saves");
    if ("no" in found) return found.no;
    const slot = read(c, saveSlot, c.req.param("slot"));
    if ("no" in slot) return slot.no;
    const sent = await json(c);
    const body = "id" in found.who ? read(c, serverSave, sent) : read(c, gameSave, sent);
    if ("no" in body) return body.no;
    const { base, data, occurred_at } = { occurred_at: undefined, ...body.ok };
    return answer(c, await object(c).putSave(found.who, slot.ok, { base, data }, c.var.app.room, occurred_at));
  });

  calls.delete(`${base}/:slot`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const slot = read(c, saveSlot, c.req.param("slot"));
    return "no" in slot ? slot.no : answer(c, await deleteSave(c.env, c.var.app, found.who, slot.ok));
  });
}
