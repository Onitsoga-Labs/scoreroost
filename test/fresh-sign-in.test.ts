import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { app } from "../worker/app";
import { createApp } from "../worker/apps";
import { Person, SITE, countingLimit, studioOf } from "./agent";

/* A stolen session that is some minutes old must not delete an app, a studio or a person, and must not give a studio away. */

/** Each of them needs a sign-in of the last 10 minutes. */
const FRESH = [
  "DELETE /api/account",
  "DELETE /api/apps/:app",
  "DELETE /api/studios/:workspace",
  "POST /api/studios/:workspace/handover",
  "POST /api/studios/:workspace/handover/accept",
  "POST /api/studios/:workspace/take",
  "DELETE /api/ops/people/:user",
  "DELETE /api/ops/studios/:workspace",
  "POST /api/ops/studios/:workspace/owner",
  "POST /api/ops/studios/:workspace/offer",
  "DELETE /api/ops/ending",
  "PUT /api/ops/ending",
];
/** What sounds like one of them, and is none: a picture, a line, a key, a place in a studio, an offer that is stopped, or something of one player. */
const SMALLER = [
  "DELETE /api/agents",
  "DELETE /api/agents/:client",
  "DELETE /api/apps/:app/banner",
  "DELETE /api/apps/:app/listing",
  "DELETE /api/apps/:app/logo",
  "DELETE /api/apps/:app/profile/screenshots/:id",
  "DELETE /api/apps/:app/steam", // As the key of the studio below: a connection, and no player.
  "DELETE /api/ops/license",
  "DELETE /api/ops/mail/alert-to", // The alerts go to the sign-in address again.
  "DELETE /api/ops/mail/players-from", // The codes to players come from the usual sender again.
  "DELETE /api/ops/studios/:workspace/offer",
  "DELETE /api/ops/studios/:workspace/pictures/:picture",
  "DELETE /api/people/:workspace/agents/:user/:client",
  "DELETE /api/people/:workspace/members/:user",
  "DELETE /api/studios/:workspace/handover",
  "DELETE /api/studios/:workspace/logo",
  "DELETE /api/studios/:workspace/outside-keys", // A connection, and no player.
  "DELETE /api/studios/:workspace/play-games",
  "DELETE /api/studios/:workspace/steam",
  "DELETE /api/apps/:app/rules-module", // Its developer has the file, and matches that run keep it.
  "DELETE /api/apps/:app/gift-codes/:batch", // No code of it works any more. What players got stays theirs.
  "POST /api/apps/:app/crashes/delete", // Reports without a player.
  "POST /api/apps/:app/creations/delete", // One creation, as one message of a player.
  "POST /api/apps/:app/feedback/delete",
  "POST /api/apps/:app/news/delete", // Ends one piece of news.
  "POST /api/apps/:app/players/delete",
  "POST /api/apps/:app/players/saves/delete",
  "POST /api/apps/:app/rooms/:room/close", // One match ends without a result.
  "POST /api/apps/:app/saves/delete",
  "POST /api/apps/:app/tournaments/:id/remove", // One player, out of one tournament.
  "POST /api/apps/:app/signing-keys/end", // Stops a key, as revoking a secret key does.
  "POST /api/ops/directory/:app/down", // Takes a line out of the directory.
];

it("knows every route that deletes or hands over, so that a new one is put in one of the two lists", () => {
  const sounds = /^DELETE |\/(delete|remove|end|close|take|owner|offer|handover|transfer|accept|ending|down)(\/|$)/;
  const known = new Set([...FRESH, ...SMALLER, "POST /api/apps/:app/webhooks/remove"]);
  const routes = new Set(app.routes.filter(({ method, path }) => path.startsWith("/api/") && !["GET", "ALL"].includes(method)).map(({ method, path }) => `${method} ${path}`));
  expect([...routes].filter((route) => sounds.test(route) && !known.has(route))).toEqual([]);
  expect(FRESH.filter((route) => !routes.has(route))).toEqual([]);
});

it("asks for a fresh sign-in on each of them", async () => {
  countingLimit("LIMIT_MCP", 1000);
  const boss = new Person("owner@scoreroost.test"); // The owner of the copy, of a studio and of an app, so that no other gate says no first.
  await boss.signIn();
  const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(boss.email).first<string>("id"))!;
  const actor = await studioOf(env.DB, user);
  const game = (await createApp(env.DB, actor, "Night Owl"))!;
  const asks = async () => {
    const said: Record<string, string> = {};
    for (const route of FRESH) {
      const [method, path] = route.split(" ") as [string, string];
      const res = await boss.open(path.replace(":app", game.id).replace(":workspace", actor.workspace).replace(":user", user), { method, body: "{}", headers: { Origin: SITE, "Content-Type": "application/json" } });
      said[route] = ((await res.json()) as { error: string }).error;
    }
    return said;
  };
  // A body that names nothing: a fresh session gets past the gate, and still nothing goes.
  expect(Object.values(await asks())).not.toContain("sign_in_again");
  await env.DB.prepare("UPDATE session SET createdAt = ? WHERE userId = ?").bind(new Date(Date.now() - 11 * 60_000).toISOString(), user).run();
  expect(await asks()).toEqual(Object.fromEntries(FRESH.map((route) => [route, "sign_in_again"])));
});
