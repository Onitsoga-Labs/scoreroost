import { type Context, Hono } from "hono";
import { noteChange } from "../changes";
import { redeemGift } from "../gift-code-tries";
import { full, strangersOut } from "../guard";
import { visitorOf } from "../limit";
import { codeBatch, itemBuy, itemChange, itemLogPart, itemUsed, moreCodes, outfit, playerId, redeem, ruleKey, wear } from "../schemas";
import { type Api, answer, json, keyOf, object, read, refuse, small, under } from "../wire";
import { named, proved } from "./friends";

/*
 * What players own, and gift codes: app-object/items.ts and app-object/gift-codes.ts. The developer's server names the player. A game proves its player with their secret, and reaches no other.
 * What a game may do is the setting `from` of the app or of the batch, and the object asks it. worker/v1.ts and worker/public.ts mount these, each behind its gate.
 */
export const serverItems = new Hono<Api>();
export const gameItems = new Hono<Api>();


for (const [calls, base, find] of [
  [serverItems, "/players/:id", async (c: Context<Api>) => named(c)],
  [gameItems, "/:key", proved],
] as const) {
  calls.post(`${base}/items/buy`, small, async (c) => {
    const found = await find(c, "items");
    if ("no" in found) return found.no;
    const body = read(c, itemBuy, await json(c));
    if ("no" in body) return body.no;
    const key = keyOf(c);
    return "no" in key ? key.no : answer(c, await object(c).buyItem(found.who, body.ok, key.ok, c.var.app.room));
  });

  calls.post(`${base}/items/use`, small, async (c) => {
    const found = await find(c, "items");
    if ("no" in found) return found.no;
    const body = read(c, itemUsed, await json(c));
    if ("no" in body) return body.no;
    const key = keyOf(c);
    return "no" in key ? key.no : answer(c, await object(c).consumeItem(found.who, body.ok, key.ok, c.var.app.room));
  });

  // To take something off passes a full limit. To put it on does not, and is refused before it uses up what a player may still take away today.
  const overFull = (c: Context<Api>) => {
    const stop = calls === serverItems ? full(c.var.app, { writes: true, stranger: false }) : null;
    if (stop) return refuse(c, "over_budget", { product: stop.product, level: stop.level });
    return calls === gameItems && strangersOut(c.var.app.room) ? refuse(c, "over_budget") : null;
  };
  calls.put(`${base}/worn/:slot`, small, async (c) => {
    const slot = read(c, ruleKey, c.req.param("slot"));
    if ("no" in slot) return slot.no;
    const body = read(c, wear, await json(c));
    if ("no" in body) return body.no;
    const puts = body.ok.item !== null;
    const stop = puts && overFull(c);
    if (stop) return stop;
    const found = await find(c, puts ? "items" : null);
    return "no" in found ? found.no : answer(c, await object(c).wearItem(found.who, slot.ok, body.ok.item, c.var.app.room));
  });

  calls.put(`${base}/worn`, small, async (c) => {
    const body = read(c, outfit, await json(c));
    if ("no" in body) return body.no;
    const puts = Object.keys(body.ok.worn).length > 0;
    const stop = puts && overFull(c);
    if (stop) return stop;
    const found = await find(c, puts ? "items" : null);
    return "no" in found ? found.no : answer(c, await object(c).wearOutfit(found.who, body.ok.worn, c.var.app.room));
  });

  calls.post(`${base}/redeem`, small, async (c) => {
    // One person can have many guests, so their address counts too. As for new players, a whole IPv6 site counts as one.
    if (calls === gameItems && !(await under(c.env.LIMIT_OPEN, `redeem ${c.var.app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
    const found = await find(c, "gift codes");
    if ("no" in found) return found.no;
    const body = read(c, redeem, await json(c));
    if ("no" in body) return body.no;
    const key = keyOf(c);
    return "no" in key ? key.no : answer(c, await redeemGift(object(c), c.var.app.id, found.who, body.ok.code, key.ok, c.var.app.room));
  });
}

serverItems.get("/items", async (c) => c.json(await object(c).itemList(false)));

serverItems.get("/players/:id/items", async (c) => {
  const found = named(c);
  return "no" in found ? found.no : answer(c, await object(c).itemsOf(found.who));
});

serverItems.get("/players/:id/items/log", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const asked = read(c, itemLogPart, c.req.query());
  return "no" in asked ? asked.no : answer(c, await object(c).itemLog(id.ok, asked.ok));
});

serverItems.post("/players/:id/items", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, itemChange, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).changeItem(id.ok, body.ok, key.ok, c.var.app.room));
});

/* Gift codes. Only the server and our own page make them, and a code is in one answer and never in another. */

serverItems.get("/gift-codes", async (c) => c.json(await object(c).giftCodes()));

serverItems.put("/gift-codes/:batch", small, async (c) => {
  const batch = read(c, ruleKey, c.req.param("batch"));
  if ("no" in batch) return batch.no;
  const body = read(c, codeBatch, await json(c));
  if ("no" in body) return body.no;
  const said = await object(c).saveGiftCodes(batch.ok, body.ok, c.var.app.room);
  return answer(c, await noteChange(c.env.DB, "key", c.var.app, said, "result" in said && said.result === "same" ? null : `gift_code.save ${batch.ok}`));
});

serverItems.post("/gift-codes/:batch/codes", small, async (c) => {
  const batch = read(c, ruleKey, c.req.param("batch"));
  if ("no" in batch) return batch.no;
  const body = read(c, moreCodes, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  if ("no" in key) return key.no;
  return answer(c, await noteChange(c.env.DB, "key", c.var.app, await object(c).makeGiftCodes(batch.ok, body.ok.count, key.ok, c.var.app.room), `gift_code.make ${batch.ok}`));
});

serverItems.delete("/gift-codes/:batch", async (c) => {
  const batch = read(c, ruleKey, c.req.param("batch"));
  if ("no" in batch) return batch.no;
  const said = await object(c).deleteGiftCodes(batch.ok);
  return c.json(await noteChange(c.env.DB, "key", c.var.app, said, said.deleted ? `gift_code.delete ${batch.ok}` : null));
});
