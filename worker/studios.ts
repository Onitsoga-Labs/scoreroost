import { type Context, Hono } from "hono";
import { z } from "zod";
import type { Pages } from "./api";
import { freshSignIn } from "./account";
import { newId, trail } from "./apps";
import { placeHash } from "./auth";
import { COPY_PREFIX, addCopyKey, copyKeysOf, revokeCopyKey, sendLines, spentOf, studioLines } from "./copies";
import type { StudioLimits } from "./contract";
import { CAN_OWN, mayOf, whyNot } from "./gate";
import { asLimits, copyOf, limitsIn, limitsOfLevel, mostIn, numbersFor, saveLimits, tooHigh } from "./guard";
import { maySaveLimits, midnight, takeOne } from "./limit";
import { addOutsideKey, dropOutsideKey, outsideKeys } from "./outside-keys";
import { body, can, hash, name } from "./pages";
import { inStudio } from "./people";
import { setLogo, takeLogo, uploadLimit } from "./pictures";
import { NEW_STUDIOS_A_DAY } from "./plans";
import { GOES_ON, isEnding } from "./settings";
import { goneClient, goneOutsideKey, goneSteamApp, newOutsideKey, playGamesClient, savedSignInIds, steamApp, takeOff } from "./schemas";
import { dropPlayClient, dropSteamKey, idsBeside, savePlayClient, saveSignInIds, saveSteamKey, steamUsesOf, waysOf } from "./sign-in-ids";
import { refuse, small, upTo } from "./wire";

/** A person's studios, under /api/studios. The gate in api.ts has run: the person is known, and we did not stop them. */
export const studios = new Hono<Pages>();

studios.post("/", small, async (c) => {
  const asked = await body(c, z.strictObject({ name }));
  if ("no" in asked) return asked.no;
  const db = c.env.DB;
  if (await isEnding(db)) return refuse(c, "service_ending");
  const { user, email } = c.var;
  // By the inbox and not by the account, so that a new account gives no fresh count.
  if (!(await takeOne(`studios:${placeHash(email)}`, NEW_STUDIOS_A_DAY, midnight()))) return refuse(c, "too_many_studios");
  const [id, now] = [newId(), Date.now()];
  const [made] = await db.batch([
    // None comes in while we stop the person, or after a deletion ended their sessions: it would stay after them.
    db.prepare(`INSERT INTO workspace (id, name, created) SELECT ?2, ?3, ?4 WHERE ${CAN_OWN} AND ${GOES_ON}`).bind(user, id, asked.ok.name, now),
    db.prepare("INSERT INTO member (workspace, user, role, created) SELECT ?, ?, 'owner', ? WHERE changes() > 0").bind(id, user, now),
    trail(db, { user, workspace: id }, "workspace.create"),
  ]);
  return made!.meta.changes ? c.json({ id }) : refuse(c, (await isEnding(db)) ? "service_ending" : "cannot_own");
});

/* The logo of a studio. worker/pictures.ts has the rules. */
studios.post("/:workspace/logo", inStudio, can("manage"), uploadLimit("logo"), (c) => setLogo(c));
studios.delete("/:workspace/logo", inStudio, can("clear"), (c) => takeLogo(c));

/* Everything in it, as one file: worker/copies.ts. Also while it closes. */
studios.get("/:workspace/export", inStudio, can("clear"), freshSignIn, async (c) => {
  if (await spentOf(c.env.DB, c.var.place.id)) return refuse(c, "over_budget");
  if (c.req.query("check")) return c.json({ ok: true }); // As for one app: pages.ts.
  await trail(c.env.DB, c.var.actor, "studio.file", null, true).run();
  return sendLines(c, studioLines(c.env, c.var.place), { studio: c.var.place.id });
});

/* Whether its viewers read what players write to the developer. */
studios.put("/:workspace/viewers", inStudio, can("clear"), small, async (c) => {
  const asked = await body(c, z.strictObject({ messages: z.boolean() }));
  if ("no" in asked) return asked.no;
  const { messages } = asked.ok;
  // To close it stays possible while the studio closes.
  const why = messages ? whyNot(c.var.actor.role, "manage", c.var.place.state) : null;
  if (why) return refuse(c, why);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE workspace SET viewer_messages = ?1 WHERE id = ?2 AND viewer_messages <> ?1").bind(Number(messages), c.var.place.id),
    trail(c.env.DB, c.var.actor, messages ? "studio.viewers_on" : "studio.viewers_off"),
  ]);
  return c.json({ messages });
});

/* The spending limits of the studio: worker/guard.ts. An answer has the numbers and the use of this studio, and nothing of the copy or of another studio. */
const studioLimits = async (c: Context<Pages>): Promise<StudioLimits> => {
  const { settings: _, ...said } = await limitsOfLevel(c.env.DB, { studio: c.var.place.id });
  return { ...said, may: mayOf(c.var.place.role, c.var.place.state, c.var.place) };
};
studios.get("/:workspace/limits", inStudio, can("read"), async (c) => c.json(await studioLimits(c)));
studios.put("/:workspace/limits", inStudio, can("manage"), small, async (c) => {
  const asked = await body(c, z.strictObject({ limits: numbersFor("studio").nullable() }));
  if ("no" in asked) return asked.no;
  const { id } = c.var.place;
  const row = await c.env.DB.prepare("SELECT own_limits AS old, limits_json, (SELECT value FROM ops_setting WHERE name = 'limits') AS copy FROM workspace WHERE id = ?").bind(id).first<{ old: string | null; limits_json: string | null; copy: string | null }>();
  const limits = asked.ok.limits && asLimits(asked.ok.limits, copyOf(row!.copy).plan, limitsIn(row!.old));
  const high = limits && tooHigh(limits, mostIn(row!.limits_json));
  if (high) return refuse(c, "limit_too_high", high);
  if (!(await maySaveLimits(c.var.user))) return refuse(c, "too_many_limit_saves");
  await saveLimits(c.env.DB, { studio: id }, limits, trail(c.env.DB, c.var.actor, limits && Object.keys(limits).length ? "studio.limits" : "studio.limits_off"));
  return c.json(await studioLimits(c));
});

/* With which ids of Google and Apple players sign in inside the games: worker/calls/sign-in.ts. */
studios.get("/:workspace/sign-in", inStudio, can("clear"), async (c) => c.json(await waysOf(c.env.DB, c.var.place.id)));
studios.put("/:workspace/sign-in", inStudio, can("clear"), upTo(16 * 1024), async (c) => {
  const asked = await body(c, savedSignInIds);
  if ("no" in asked) return asked.no;
  const { was, ...now } = asked.ok;
  // To take one away is still possible while a studio closes, as with a key: its games go on, and so does sign-in in them.
  const why = idsBeside(now, was).length ? whyNot(c.var.actor.role, "manage", c.var.place.state) : null;
  if (why) return refuse(c, why);
  return (await saveSignInIds(c.env.DB, c.var.actor, was, now)) ? c.json(now) : refuse(c, "sign_in_ids_changed");
});
/* Play Games needs a secret of Google too. It goes in here, and nothing gives it back. */
studios.put("/:workspace/play-games", inStudio, can("manage"), small, async (c) => {
  const asked = await body(c, playGamesClient);
  if ("no" in asked) return asked.no;
  if (!(await savePlayClient(c.env.DB, c.var.actor, asked.ok.client_id, asked.ok.secret))) return refuse(c, "too_many_play_games");
  return c.json({ play_games: (await waysOf(c.env.DB, c.var.place.id)).play_games });
});
studios.delete("/:workspace/play-games", inStudio, can("clear"), small, async (c) => {
  const asked = await body(c, goneClient);
  if ("no" in asked) return asked.no;
  await dropPlayClient(c.env.DB, c.var.actor, asked.ok.client_id);
  return c.json({ play_games: (await waysOf(c.env.DB, c.var.place.id)).play_games });
});

/* Steam needs a publisher key. The same: it goes in, and nothing gives it back. */
studios.get("/:workspace/steam", inStudio, can("clear"), async (c) => c.json(await steamUsesOf(c.env.DB, c.var.place.id)));
studios.put("/:workspace/steam", inStudio, can("manage"), small, async (c) => {
  const asked = await body(c, steamApp);
  if ("no" in asked) return asked.no;
  const why = await saveSteamKey(c.env, c.var.actor, asked.ok.app_id, asked.ok.key);
  return why ? refuse(c, why) : c.json({ steam: (await waysOf(c.env.DB, c.var.place.id)).steam });
});
studios.delete("/:workspace/steam", inStudio, can("clear"), small, async (c) => {
  const asked = await body(c, goneSteamApp.extend(takeOff.shape));
  if ("no" in asked) return asked.no;
  const why = await dropSteamKey(c.env, c.var.actor, asked.ok.app_id, asked.ok.take_off);
  return why ? refuse(c, why) : c.json({ steam: (await waysOf(c.env.DB, c.var.place.id)).steam });
});

/* The keys at Apple and Google, for push and for purchases. The same again. The file of a service account does not fit in the usual body. */
studios.get("/:workspace/outside-keys", inStudio, can("clear"), async (c) => c.json({ keys: await outsideKeys(c.env.DB, c.var.place.id) }));
studios.post("/:workspace/outside-keys", inStudio, can("manage"), upTo(16 * 1024), async (c) => {
  const asked = await body(c, newOutsideKey);
  if ("no" in asked) return asked.no;
  const said = await addOutsideKey(c.env.DB, c.var.actor, asked.ok);
  return "refused" in said ? refuse(c, said.refused) : c.json(said);
});
studios.delete("/:workspace/outside-keys", inStudio, can("clear"), small, async (c) => {
  const asked = await body(c, goneOutsideKey);
  if ("no" in asked) return asked.no;
  await dropOutsideKey(c.env.DB, c.var.actor, asked.ok.id);
  return c.json({ keys: await outsideKeys(c.env.DB, c.var.place.id) });
});

const prefix = z.string().regex(COPY_PREFIX, "Send only the first 12 characters of the key.");

studios.get("/:workspace/copy-keys", inStudio, can("clear"), async (c) => c.json({ keys: await copyKeysOf(c.env.DB, c.var.place.id) }));

studios.post("/:workspace/copy-keys", inStudio, can("own"), small, freshSignIn, async (c) => {
  const asked = await body(c, z.strictObject({ prefix, hash }));
  if ("no" in asked) return asked.no;
  const why = await addCopyKey(c.env, c.var.actor, asked.ok, (work) => c.executionCtx.waitUntil(work));
  return why ? refuse(c, why) : c.json({ prefix: asked.ok.prefix });
});

studios.post("/:workspace/copy-keys/revoke", inStudio, can("clear"), small, async (c) => {
  const asked = await body(c, z.strictObject({ prefix }));
  if ("no" in asked) return asked.no;
  return (await revokeCopyKey(c.env.DB, c.var.actor, asked.ok.prefix)) ? c.json({ revoked: true }) : refuse(c, "no_copy_key");
});
