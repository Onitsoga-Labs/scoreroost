import { type Context, Hono } from "hono";
import { strangersOut } from "../guard";
import { groupChoice, metPlayers, serverCards, serverGroupPart } from "../schemas";
import { type Api, answer, json, object, read, small, upTo } from "../wire";
import { closed, named, proved } from "./friends";

/*
 * The groups that a player is in and the ranking of a board inside one (app-object/groups.ts), player cards (app-object/player-cards.ts) and who played together (app-object/recent.ts).
 * worker/v1.ts and worker/public.ts mount them, each behind its gate. What a player token opens is in worker/public.ts.
 */
export const serverGroups = new Hono<Api>();
export const gameGroups = new Hono<Api>();

for (const [calls, at, find, game] of [
  [serverGroups, "/players/:id/groups", async (c: Context<Api>) => named(c), false],
  [gameGroups, "/:key/player/groups", proved, true],
] as const) {
  calls.get(at, async (c) => {
    const found = await find(c, "group reads");
    return "no" in found ? found.no : answer(c, await object(c).groups(found.who));
  });

  calls.put(at, small, async (c) => {
    const body = read(c, groupChoice, await json(c));
    if ("no" in body) return body.no;
    const { on, groups = {} } = body.ok;
    const gives = on !== false && (on === true || Object.values(groups).some((value) => value !== null));
    const no = gives ? closed(c, game) : null;
    if (no) return no;
    const found = await find(c, gives ? "groups" : null);
    if ("no" in found) return found.no;
    return answer(c, await object(c).setGroups(found.who, body.ok, c.var.app.room, game && strangersOut(c.var.app.room)));
  });
}

serverGroups.get("/boards/:board/groups/:group", async (c) => {
  const asked = read(c, serverGroupPart, { ...c.req.query(), ...c.req.param() });
  if ("no" in asked) return asked.no;
  const { board, period, ...part } = asked.ok;
  return answer(c, await object(c).groupRanking(board, period, { ...part, open: false }, c.var.app.room.groups));
});

// 50 ids of 128 letters.
serverGroups.post("/player-cards", upTo(8 * 1024), async (c) => {
  const body = read(c, serverCards, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).playerCards(body.ok.players, null));
});

serverGroups.post("/played-together", small, async (c) => {
  const body = read(c, metPlayers, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).playedTogether(body.ok.players, c.var.app.room));
});
