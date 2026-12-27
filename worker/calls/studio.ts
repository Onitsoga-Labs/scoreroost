import { Hono } from "hono";
import { appObject } from "../app-object";
import { faceOf } from "../apps";
import { noteChange } from "../changes";
import { profileOf, saveProfile } from "../profile";
import { catalogPart, playerId, profile, studioYes } from "../schemas";
import { neighbours } from "../studio";
import { type Api, answer, json, noYes, object, read, refuse, small, upTo } from "../wire";

/* A player's yes to the games of one studio, what these games have, and the profile of the app: worker/studio.ts and worker/profile.ts. worker/v1.ts mounts this behind its gate. */
export const studio = new Hono<Api>();

studio.put("/players/:id/studio", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, studioYes, await json(c));
  if ("no" in body) return body.no;
  return (body.ok.on && noYes(c)) || answer(c, await object(c).studio(id.ok, body.ok.on, c.var.app.room));
});

/**
 * Everything that the app has, for a menu. With `apps=all` also the other apps of the studio that take this app's actions: the same `studio_from` says both.
 * Of those, only what is public, because the answer goes on to a game. An app that gave no right is not in it, and nothing says that there is one.
 * Each app's own object is asked each time, so a right that is taken back ends at once.
 * shortcut: one call for each other app of the studio. Keep the answers in D1 when a studio has more than 100 apps.
 */
studio.get("/catalog", async (c) => {
  const asked = read(c, catalogPart, c.req.query());
  if ("no" in asked) return asked.no;
  const { app } = c.var;
  const line = async (one: { id: string; name: string }, has: object[] | null) => (has ? [{ app: one.id, ...(await faceOf(c.env, one)), has }] : []);
  const others = asked.ok.apps === "all" ? await neighbours(c.env.DB, app.id) : [];
  const apps = await Promise.all([line(app, await appObject(c.env, app).catalog(false)), ...others.map(async (one) => line(one, await appObject(c.env, one).catalogFor(app.id)))]);
  return c.json({ apps: apps.flat() });
});

/** The words of the profile, and its screenshots by their id. A picture comes only from a person, in the app. */
studio.get("/profile", async (c) => {
  if (c.var.app.test_of !== null) return refuse(c, "test_app_profile");
  return c.json({ profile: await profileOf(c.env.DB, c.var.app.id) });
});
studio.put("/profile", upTo(16 * 1024), async (c) => {
  const body = read(c, profile, await json(c));
  return "no" in body ? body.no : answer(c, await noteChange(c.env.DB, "key", c.var.app, await saveProfile(c.env, null, c.var.app, body.ok), "profile.save"));
});
