import { type Context, Hono } from "hono";
import { z } from "zod";
import type { FriendsOf, Other } from "../app-object/friends";
import { full, strangersOut } from "../guard";
import { visitorOf } from "../limit";
import { openCursor, sealCursor } from "../public-keys";
import { boardKey, friendHandle, friendList, friendSwitches, friendsPart, newBond, nothingSent, playerId, serverBond, typedCode } from "../schemas";
import { type Api, answer, json, noYes, object, read, refuse, small, under } from "../wire";
import { guestOf, mayTake } from "./guests";

/*
 * Friends, followers and blocks: app-object/friends.ts. The developer's server names both players by its own ids. A game without one proves its player with their secret,
 * and names the other by handle. The player token opens none of these. worker/v1.ts and worker/public.ts mount them, each behind its gate.
 */
type Found = { who: FriendsOf; player?: string } | { no: Response };
export const serverFriends = new Hono<Api>();
export const gameFriends = new Hono<Api>();

// Sealed, as it holds our number of a player. The word keeps a cursor of a board out.
const cursor = z
  .string()
  .transform((sealed) => openCursor(sealed) ?? "")
  .pipe(z.string().regex(/^friend \d{1,16}$/, "Send the `next` of the page before.").transform((text) => Number(text.slice(7))))
  .optional();
const listPart = z.strictObject({ list: friendList.default("friends"), from: cursor });

const named = (c: Context<Api>): Found => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id : { who: { id: id.ok } };
};
/** `counted`: the count of a minute for all players of the app. What takes away has none, so that no flood keeps somebody from it. */
const proved = async (c: Context<Api>, counted: string | null): Promise<Found> => {
  const said = await guestOf(c, counted);
  return "no" in said ? said : { who: { holder: said.who }, player: said.player };
};
/** For what gives and shares its call with something that takes away: a closed app and a full limit refuse it here, as the gate does for all other calls. */
const closed = (c: Context<Api>, game: boolean) => {
  const { app } = c.var;
  const stop = full(app, { writes: true, stranger: game });
  return noYes(c) ?? (stop && refuse(c, "over_budget", { product: stop.product, level: stop.level }));
};
/** Blocking and taking away always get in. When their share of the day is used up too, a player of a game still has a few: `mayTake`. */
async function always(c: Context<Api>, { player }: { player?: string }, run: (last: boolean) => Promise<object>) {
  const last = player !== undefined && strangersOut(c.var.app.room); // Counted already: `guestOf`.
  const said = await run(last);
  const full = "refused" in said && (said.refused === "friends_share_used" || said.refused === "over_budget");
  return answer(c, full && player !== undefined && !last && (await mayTake(c, player)) ? await run(true) : said);
}

for (const [calls, at, find, game] of [
  [serverFriends, "/players/:id", async (c: Context<Api>) => named(c), false],
  [gameFriends, "/:key", proved, true],
] as const) {
  const other = (c: Context<Api>): { ok: Other } | { no: Response } => {
    const name = c.req.param("other");
    const sent = game ? read(c, friendHandle, name) : read(c, playerId, name);
    return "no" in sent ? sent : { ok: game ? { handle: sent.ok } : { id: sent.ok } };
  };

  calls.get(`${at}/friends`, async (c) => {
    const found = await find(c, "friend reads");
    if ("no" in found) return found.no;
    const asked = read(c, listPart, c.req.query());
    if ("no" in asked) return asked.no;
    const said = await object(c).friends(found.who, asked.ok.list, asked.ok.from ?? 0);
    return answer(c, "refused" in said ? said : { ...said, next: said.next === null ? null : sealCursor(`friend ${said.next}`) });
  });

  calls.put(`${at}/friends`, small, async (c) => {
    const body = read(c, friendSwitches, await json(c));
    if ("no" in body) return body.no;
    const gives = Object.values(body.ok).includes(true);
    const no = gives ? closed(c, game) : null;
    if (no) return no;
    const found = await find(c, gives ? "friends" : null);
    if ("no" in found) return found.no;
    return answer(c, await object(c).setSwitches(found.who, body.ok, c.var.app.room, game && strangersOut(c.var.app.room)));
  });

  calls.post(`${at}/friend-code`, small, async (c) => {
    const found = await find(c, "friends");
    if ("no" in found) return found.no;
    const body = read(c, nothingSent, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).friendCode(found.who, c.var.app.room));
  });

  calls.post(`${at}/friends`, small, async (c) => {
    // Each try counts: for a game by its address here, and for the app in `guestOf`, after the secret. All calls of a server come from one address, and its count is its own, so that no flood of games stops it.
    const { id } = c.var.app;
    if (!(await (game ? under(c.env.LIMIT_OPEN, `friend code ${id} ${visitorOf(c.req.raw, 48)}`) : under(c.env.LIMIT_PUBLIC, `${id} friend codes server`)))) return refuse(c, "slow_down");
    const found = await find(c, "friends");
    if ("no" in found) return found.no;
    const body = read(c, typedCode, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).takeFriendCode(found.who, body.ok.code, c.var.app.room));
  });

  calls.put(`${at}/friends/:other`, small, async (c) => {
    const body = read(c, game ? newBond : serverBond, await json(c));
    if ("no" in body) return body.no;
    const blocks = body.ok.as === "block";
    const no = blocks ? null : closed(c, game);
    if (no) return no;
    const found = await find(c, blocks ? null : "friends");
    if ("no" in found) return found.no;
    const to = other(c);
    if ("no" in to) return to.no;
    const run = (last: boolean) => object(c).relate(found.who, to.ok, body.ok, c.var.app.room, last);
    return blocks ? always(c, found, run) : answer(c, await run(false));
  });

  calls.delete(`${at}/friends/:other`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const to = other(c);
    return "no" in to ? to.no : always(c, found, (last) => object(c).unrelate(found.who, to.ok, c.var.app.room, last));
  });
}

serverFriends.get("/boards/:board/friends", async (c) => {
  const asked = read(c, friendsPart.extend({ board: boardKey, player: playerId }), { ...c.req.query(), ...c.req.param() });
  if ("no" in asked) return asked.no;
  const { board, player, of, ...part } = asked.ok;
  return answer(c, await object(c).friendsBoard(board, part, player, of, false));
});
