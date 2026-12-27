import { type Context, Hono } from "hono";
import { deleteCreation } from "../creations";
import { full, strangersOut } from "../guard";
import { creationChange, creationCode, creationDecision, creationHidden, creationLike, creationQueue, creationReport, creationStop, newCreation, ownCreations, playerId, serverCreation } from "../schemas";
import { type Api, answer, json, keyOf, noYes, object, read, refuse, small, under, upTo } from "../wire";
import { named, proved } from "./friends";

/*
 * What players build and share: app-object/creations.ts. The developer's server names the player. A game without one proves its player with their secret, and changes no other's.
 * The player token opens none of these, because it can stand in the address of a page. worker/v1.ts and worker/public.ts mount them, each behind its gate. The two reads for everybody are in worker/public.ts.
 */
export const serverCreations = new Hono<Api>();
export const gameCreations = new Hono<Api>();

/** JSON can write one character as six, and the 64 KB of a content are counted without that. */
const large = upTo(400 * 1024);

/** To show one again and to like share their call with what takes away, which a full limit lets in. So the limit is asked here. */
const limited = (c: Context<Api>, stranger: boolean) => {
  const stop = full(c.var.app, { writes: true, stranger });
  return stop && refuse(c, "over_budget", { product: stop.product, level: stop.level });
};
const codeIn = (c: Context<Api>) => read(c, creationCode, c.req.param("code"));

for (const [calls, base, own, find, game] of [
  [serverCreations, "/players/:id/creations", "/players/:id/creations", async (c: Context<Api>) => named(c), false],
  [gameCreations, "/:key/creations", "/:key/player/creations", proved, true],
] as const) {
  calls.get(own, async (c) => {
    const asked = read(c, ownCreations, c.req.query());
    if ("no" in asked) return asked.no;
    const { of } = asked.ok;
    if (of === "friends") {
      const no = noYes(c); // What a player made and marked is their right. What their friends made is not.
      if (no) return no;
      // It says who their friends are, and a key that only reads gets that nowhere.
      if (!game && c.var.app.key_kind !== "full") return refuse(c, "key_only_reads");
    }
    const found = await find(c, "creation reads");
    if ("no" in found) return found.no;
    if (game && !(await under(c.env.LIMIT_OPEN, `read ${c.var.app.id} ${found.player}`))) return refuse(c, "slow_down");
    return answer(c, await object(c).creationsOf(found.who, of));
  });

  calls.post(base, large, async (c) => {
    const found = await find(c, "creations");
    if ("no" in found) return found.no;
    const sent = await json(c);
    const body = game ? read(c, newCreation, sent) : read(c, serverCreation, sent);
    if ("no" in body) return body.no;
    const key = keyOf(c);
    if ("no" in key) return key.no;
    const { occurred_at, ...made } = { occurred_at: undefined, ...body.ok };
    return answer(c, await object(c).publishCreation(found.who, made, key.ok, c.var.app.room, occurred_at));
  });

  calls.put(`${base}/:code`, large, async (c) => {
    const found = await find(c, "creations");
    if ("no" in found) return found.no;
    const code = codeIn(c);
    if ("no" in code) return code.no;
    const body = read(c, creationChange, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).changeCreation(found.who, code.ok, body.ok, c.var.app.room));
  });

  calls.delete(`${base}/:code`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const code = codeIn(c);
    return "no" in code ? code.no : answer(c, await deleteCreation(c.env, c.var.app, found.who, code.ok));
  });

  calls.post(`${base}/:code/hidden`, small, async (c) => {
    const body = read(c, creationHidden, await json(c));
    if ("no" in body) return body.no;
    const { hidden } = body.ok;
    const no = hidden ? null : limited(c, game);
    if (no) return no;
    const found = await find(c, hidden ? null : "creations");
    if ("no" in found) return found.no;
    const code = codeIn(c);
    return "no" in code ? code.no : answer(c, await object(c).hideCreation(found.who, code.ok, hidden, c.var.app.room, game && strangersOut(c.var.app.room)));
  });

  calls.post(`${base}/:code/like`, small, async (c) => {
    const body = read(c, creationLike, await json(c));
    if ("no" in body) return body.no;
    const { liked } = body.ok;
    const no = liked ? limited(c, game) : null;
    if (no) return no;
    const found = await find(c, liked ? "creation marks" : null);
    if ("no" in found) return found.no;
    const code = codeIn(c);
    return "no" in code ? code.no : answer(c, await object(c).likeCreation(found.who, code.ok, liked, c.var.app.room, game && strangersOut(c.var.app.room)));
  });

  // Plays have a count of their own: with many players they come often, and must not stop a report.
  calls.post(`${base}/:code/play`, async (c) => {
    const found = await find(c, "creation plays");
    if ("no" in found) return found.no;
    const code = codeIn(c);
    return "no" in code ? code.no : answer(c, await object(c).playCreation(found.who, code.ok, c.var.app.room));
  });

  calls.post(`${base}/:code/report`, small, async (c) => {
    const found = await find(c, "creations");
    if ("no" in found) return found.no;
    const code = codeIn(c);
    if ("no" in code) return code.no;
    const body = read(c, creationReport, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).reportCreation(found.who, code.ok, body.ok.reason, c.var.app.room));
  });
}

/** The maker opens their own in every state, such as one that waits. For anybody else it is the same answer as without a secret. */
gameCreations.get("/:key/creations/:code", async (c) => {
  const found = await proved(c, "creation reads");
  if ("no" in found) return found.no;
  const code = codeIn(c);
  return "no" in code ? code.no : answer(c, await object(c).openCreation(code.ok, found.who));
});

/* For the developer: what a person has to look at, and the decision. */

serverCreations.get("/creations", async (c) => {
  const asked = read(c, creationQueue, c.req.query());
  return "no" in asked ? asked.no : answer(c, await object(c).creationQueue(asked.ok));
});

serverCreations.get("/creations/:code", async (c) => {
  const code = codeIn(c);
  return "no" in code ? code.no : answer(c, await object(c).creation(code.ok));
});

serverCreations.post("/creations/:code/decision", small, async (c) => {
  const code = codeIn(c);
  if ("no" in code) return code.no;
  const body = read(c, creationDecision, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).decideCreation(code.ok, body.ok, c.var.app.room));
});

/** The developer stops a player from publishing, or lets them again. */
serverCreations.post("/players/:id/creations/stop", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, creationStop, await json(c));
  if ("no" in body) return body.no;
  const no = body.ok.stop ? null : limited(c, false);
  return no ?? answer(c, await object(c).stopCreations(id.ok, body.ok.stop, c.var.app.room));
});
