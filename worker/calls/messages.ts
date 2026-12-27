import { type Context, Hono } from "hono";
import type { InboxOf } from "../app-object/inbox";
import { noteChange } from "../changes";
import { strangersOut } from "../guard";
import { feedbackAnswer, feedbackId, messageId, messagePart, messageSend, messagesRead, newsInput, playerId } from "../schemas";
import { type Api, answer, json, keyOf, object, read, refuse, small, under, upTo } from "../wire";
import { guestOf } from "./guests";

/*
 * Messages to players and news: app-object/inbox.ts and app-object/news.ts. The developer's server names the player. A game without one proves its player with their secret, and reaches no other.
 * The player token opens none of these, because it can stand in the address of a page. worker/v1.ts and worker/public.ts mount them, each behind its gate. News for a page without a player is in worker/public.ts, because the cache answers it.
 */
type Found = { who: InboxOf } | { no: Response };
export const serverMessages = new Hono<Api>();
export const gameMessages = new Hono<Api>();

/** 8 KB of texts, and JSON can write one character as six. */
export const letter = upTo(64 * 1024);

const named = async (c: Context<Api>): Promise<Found> => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id : { who: { id: id.ok } };
};
/** `counted`: the count of a minute for all players of the app, so that an inbox never uses up that of the scores. */
const proved = async (c: Context<Api>, counted: string | null): Promise<Found> => {
  const said = await guestOf(c, counted);
  if ("no" in said) return said;
  // One read looks at the whole inbox, so a player has fewer of these in a minute than other reads.
  const often = counted === "inbox reads" && !(await under(c.env.LIMIT_OPEN, `inbox ${c.var.app.id} ${said.player}`));
  return often ? { no: refuse(c, "slow_down") } : { who: { holder: said.who } };
};

for (const [calls, base, find] of [
  [serverMessages, "/players/:id", named],
  [gameMessages, "/:key", proved],
] as const) {
  calls.get(`${base}/messages`, async (c) => {
    const found = await find(c, "inbox reads");
    if ("no" in found) return found.no;
    const asked = read(c, messagePart, c.req.query());
    return "no" in asked ? asked.no : answer(c, await object(c).readInbox(found.who, asked.ok.language ?? null));
  });

  calls.post(`${base}/messages/read`, small, async (c) => {
    const found = await find(c, "inbox");
    if ("no" in found) return found.no;
    const body = read(c, messagesRead, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).readUpTo(found.who, body.ok.to, c.var.app.room));
  });

  calls.delete(`${base}/messages/:message`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const id = read(c, messageId, c.req.param("message"));
    return "no" in id ? id.no : answer(c, await object(c).removeMessage(found.who, id.ok, "holder" in found.who && strangersOut(c.var.app.room)));
  });

  calls.post(`${base}/messages/:message/take`, async (c) => {
    const found = await find(c, "inbox");
    if ("no" in found) return found.no;
    const id = read(c, messageId, c.req.param("message"));
    return "no" in id ? id.no : answer(c, await object(c).takeGift(found.who, id.ok, c.var.app.room));
  });

  calls.post(`${base}/news/:news/take`, async (c) => {
    const found = await find(c, "inbox");
    if ("no" in found) return found.no;
    const id = read(c, messageId, c.req.param("news"));
    return "no" in id ? id.no : answer(c, await object(c).takeNews(found.who, id.ok, c.var.app.room));
  });
}

serverMessages.post("/messages", letter, async (c) => {
  const body = read(c, messageSend, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : answer(c, await object(c).sendMessages(body.ok, key.ok, c.var.app.room));
});

/** What every player reads is a change of the app, so it has a line in its trail. A repeat has none. */
const noted = async (c: Context<Api>, said: object, what: string | null) => answer(c, await noteChange(c.env.DB, "key", c.var.app, said, "duplicate" in said ? null : what));

serverMessages.get("/news", async (c) => c.json(await object(c).listNews()));

serverMessages.post("/news", letter, async (c) => {
  const body = read(c, newsInput, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  return "no" in key ? key.no : noted(c, await object(c).saveNews(body.ok, { key: key.ok }, c.var.app.room), "news.publish");
});

serverMessages.put("/news/:news", letter, async (c) => {
  const id = read(c, messageId, c.req.param("news"));
  if ("no" in id) return id.no;
  const body = read(c, newsInput, await json(c));
  return "no" in body ? body.no : noted(c, await object(c).saveNews(body.ok, { id: id.ok }, c.var.app.room), "news.publish");
});

serverMessages.delete("/news/:news", async (c) => {
  const id = read(c, messageId, c.req.param("news"));
  if ("no" in id) return id.no;
  const said = await object(c).endNews(id.ok);
  return noted(c, said, said.removed ? "news.end" : null);
});

serverMessages.post("/feedback/:feedback/answer", small, async (c) => {
  const id = read(c, feedbackId, c.req.param("feedback"));
  if ("no" in id) return id.no;
  const body = read(c, feedbackAnswer, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).answerFeedback(id.ok, body.ok.text, c.var.app.room));
});
