import { type Context, Hono } from "hono";
import { strangersOut } from "../guard";
import { inviteCode, nothingSent, playerId, typedInviteCode, withPlayData } from "../schemas";
import { type Api, answer, json, object, read, refuse, small } from "../wire";
import { mayTry, named, otherOf, proved } from "./friends";

/*
 * Invites to play, links that a player shares, and who came by one: app-object/play-invites.ts and app-object/links.ts. Who calls and how each side names a player is as in calls/friends.ts.
 * worker/v1.ts and worker/public.ts mount them, each behind its gate.
 */
export const serverInvites = new Hono<Api>();
export const gameInvites = new Hono<Api>();

for (const [calls, at, find, game] of [
  [serverInvites, "/players/:id", async (c: Context<Api>) => named(c), false],
  [gameInvites, "/:key", proved, true],
] as const) {
  /** What takes away gets in also when strangers used up their part, a few times a day: `guestOf` has counted this one. */
  const last = (c: Context<Api>) => game && strangersOut(c.var.app.room);

  calls.get(`${at}/invites`, async (c) => {
    const found = await find(c, "invite reads");
    return "no" in found ? found.no : answer(c, await object(c).playInvites(found.who));
  });

  calls.put(`${at}/invites/:other`, small, async (c) => {
    const found = await find(c, "invites");
    if ("no" in found) return found.no;
    const to = otherOf(c, game);
    if ("no" in to) return to.no;
    const body = read(c, withPlayData, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).invite(found.who, to.ok, body.ok.data ?? null, c.var.app.room));
  });

  calls.post(`${at}/invites/:other/accept`, small, async (c) => {
    const found = await find(c, "invites");
    if ("no" in found) return found.no;
    const from = otherOf(c, game);
    if ("no" in from) return from.no;
    const body = read(c, nothingSent, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).acceptInvite(found.who, from.ok, c.var.app.room));
  });

  calls.delete(`${at}/invites/:other`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const other = otherOf(c, game);
    return "no" in other ? other.no : answer(c, await object(c).removeInvite(found.who, other.ok, last(c)));
  });

  calls.get(`${at}/invite-links`, async (c) => {
    const found = await find(c, "invite reads");
    return "no" in found ? found.no : answer(c, await object(c).inviteLinks(found.who));
  });

  calls.post(`${at}/invite-links`, small, async (c) => {
    const found = await find(c, "invites");
    if ("no" in found) return found.no;
    const body = read(c, withPlayData, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).makeInviteLink(found.who, body.ok.data ?? null, c.var.app.room));
  });

  calls.post(`${at}/invite-links/use`, small, async (c) => {
    if (!(await mayTry(c, game, "invite"))) return refuse(c, "slow_down");
    const found = await find(c, "invites");
    if ("no" in found) return found.no;
    const body = read(c, typedInviteCode, await json(c));
    return "no" in body ? body.no : answer(c, await object(c).useInviteLink(found.who, body.ok.code, c.var.app.room));
  });

  calls.delete(`${at}/invite-links/:code`, async (c) => {
    const found = await find(c, null);
    if ("no" in found) return found.no;
    const code = read(c, inviteCode, c.req.param("code"));
    return "no" in code ? code.no : answer(c, await object(c).removeInviteLink(found.who, code.ok, last(c)));
  });
}

/** The developer's server says that a new player is real. */
serverInvites.post("/players/:id/referral", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, nothingSent, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).confirmReferral(id.ok, c.var.app.room));
});
