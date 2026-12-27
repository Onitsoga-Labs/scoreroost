import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { Pages } from "./api";
import { freshSignIn } from "./account";
import { loginFor, tellAdded } from "./add-login";
import { AGENT_PREFIX, addAgentKey } from "./agent-keys";
import { type App, WORKS, trail } from "./apps";
import { changesOf } from "./changes";
import { agentsIn, disconnect } from "./connection";
import type { Added, Changes, LeftKeys, Member, People, StudioAgents } from "./contract";
import { deletePerson } from "./deletion";
import { type Role, TAKES_NEW, may, whyNot } from "./gate";
import { notify } from "./mail";
import { closeOnline } from "./online";
import { lineOf, placeIn, placesOf } from "./member";
import { body, can, hash, name } from "./pages";
import { AGENT_KEY_DAYS } from "./plans";
import { agentKeyName, personInput } from "./schemas";
import { read, refuse, small } from "./wire";

/** Who is in a studio, under /api/people. The gate in api.ts has run: the person is known. */
export const people = new Hono<Pages>();

/*
 * Two people act at the same moment, so every rule stands inside the statement that makes the change.
 * A studio has one owner. That person cannot leave, be removed or get another role, and nobody else gets theirs here: each change below says `role <> 'owner'`.
 * In each query: ?1 the workspace, ?2 the person who is changed, ?3 who changes it, ?4 the role that the gate saw for them.
 */
const STILL = "EXISTS (SELECT 1 FROM member me WHERE me.workspace = ?1 AND me.user = ?3 AND me.role = ?4) AND NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = ?3)";

const roleOf = (db: D1Database, workspace: string, user: string) => db.prepare("SELECT role FROM member WHERE workspace = ? AND user = ?").bind(workspace, user).first<Role>("role");

people.get("/", async (c) => {
  const lines = (await placesOf(c.env.DB, c.var.user)).map(lineOf);
  const seen = JSON.stringify(lines.filter((line) => line.may.clear).map(({ id }) => id));
  const { results: members } = await c.env.DB.prepare(
    "SELECT m.workspace, m.user, u.email, m.role, m.created AS since, u.emailVerified = 0 AS waits FROM member m JOIN user u ON u.id = m.user WHERE m.workspace IN (SELECT value FROM json_each(?)) ORDER BY m.created, m.user",
  )
    .bind(seen)
    .all<Omit<Member, "you" | "waits"> & { workspace: string; waits: number }>();
  const workspaces = lines.map((line) => ({
    ...line,
    people: line.may.clear ? members.filter(({ workspace }) => workspace === line.id).map(({ workspace: _, waits, ...member }) => ({ ...member, waits: !!waits, you: member.user === c.var.user })) : null,
  }));
  return c.json({ workspaces } satisfies People);
});

/** The gate to a studio. One that the person is not in and one that does not exist get the same answer. From here on the actor has the role in this one. */
export const inStudio: MiddlewareHandler<Pages> = async (c, next) => {
  const { user } = c.var;
  const place = await placeIn(c.env.DB, user, c.req.param("workspace")!);
  if (!place) return refuse(c, "no_workspace");
  // A person can always leave, also a studio that we stopped.
  if (place.frozen && !(c.req.method === "POST" && c.req.path.endsWith("/leave"))) return refuse(c, "studio_frozen");
  c.set("place", place);
  c.set("actor", { user, workspace: place.id, role: place.role, ...(c.var.via && { via: c.var.via }) });
  await next();
};
people.use("/:workspace/*", inStudio);

people.patch("/:workspace", can("manage"), small, async (c) => {
  const asked = await body(c, z.strictObject({ name }));
  if ("no" in asked) return asked.no;
  const { workspace } = c.var.actor;
  await c.env.DB.batch([c.env.DB.prepare("UPDATE workspace SET name = ? WHERE id = ?").bind(asked.ok.name, workspace), trail(c.env.DB, c.var.actor, "workspace.rename")]);
  return c.json({ id: workspace, name: asked.ok.name });
});

/** Adds a person by the address that they sign in with. They are in the studio at once, and there is nothing for them to accept. */
people.post("/:workspace/members", can("manage"), small, async (c) => {
  const asked = await body(c, personInput);
  if ("no" in asked) return asked.no;
  const { email, role } = asked.ok;
  const db = c.env.DB;
  const { user, workspace, role: mine } = c.var.actor;
  const by = { user, email: c.var.email };
  const login = await loginFor(c.env, by, email);
  if (typeof login === "string") return refuse(c, login);
  const [added] = await db.batch([
    db
      .prepare(`INSERT INTO member (workspace, user, role, created) SELECT ?1, ?2, ?5, ?6 WHERE ${STILL} AND EXISTS (SELECT 1 FROM workspace w WHERE w.id = ?1 AND ${TAKES_NEW}) ON CONFLICT DO NOTHING`)
      .bind(workspace, login.user, user, mine, role, Date.now()),
    trail(db, c.var.actor, `member.add ${login.user}`),
  ]);
  if (!added!.meta.changes) return refuse(c, (await roleOf(db, workspace, login.user)) ? "already_here" : "not_allowed");
  if (mine !== "owner") {
    const owner = await db.prepare("SELECT user FROM member WHERE workspace = ? AND role = 'owner'").bind(workspace).first<string>("user");
    if (owner) c.executionCtx.waitUntil(notify(c.env, owner, "joined"));
  }
  return c.json({ sent: await tellAdded(c.env, by, email, "studio") } satisfies Added);
});

people.patch("/:workspace/members/:user", can("manage"), small, async (c) => {
  const asked = await body(c, z.strictObject({ role: z.enum(["admin", "member", "viewer"]) }));
  if ("no" in asked) return asked.no;
  const { role } = asked.ok;
  const db = c.env.DB;
  const { user, workspace, role: mine } = c.var.actor;
  const target = c.req.param("user");
  const now = await roleOf(db, workspace, target);
  if (!now) return refuse(c, "no_member");
  if (now === role) return c.json({ role });
  const [changed] = await db.batch([
    db
      .prepare(`UPDATE member SET role = ?5 WHERE workspace = ?1 AND user = ?2 AND role <> ?5 AND ${STILL} AND role <> 'owner'`)
      .bind(workspace, target, user, mine, role),
    trail(db, c.var.actor, `member.${role} ${target}`),
    // A viewer lets no agent in, so theirs go. For somebody who is out of the studio the database does it: migrations/0001_start.sql.
    db.prepare("DELETE FROM agent_studio WHERE workspace = ?1 AND user = ?2 AND EXISTS (SELECT 1 FROM member WHERE workspace = ?1 AND user = ?2 AND role = 'viewer')").bind(workspace, target),
    // Their agent keys stop for good, and do not come back with another role.
    db.prepare("UPDATE agent_key SET ends = ?3 WHERE workspace = ?1 AND user = ?2 AND ends > ?3 AND EXISTS (SELECT 1 FROM member WHERE workspace = ?1 AND user = ?2 AND role = 'viewer')").bind(workspace, target, Date.now()),
    // Only an admin can become the owner. Without this the offer waits for the day when they are one again, and stands in the way of another.
    db.prepare("DELETE FROM handover WHERE workspace = ?1 AND receiver = ?2 AND NOT EXISTS (SELECT 1 FROM member WHERE workspace = ?1 AND user = ?2 AND role = 'admin')").bind(workspace, target),
  ]);
  return changed!.meta.changes ? c.json({ role }) : unchanged(c, target);
});

/** The keys that ?2 made in the apps of the studio ?1 and that still work. The 5 makes the `?` of WORKS the fifth value: the time of now. */
const LEFT = `created_by = ?2 AND app IN (SELECT id FROM app WHERE workspace = ?1) AND ${WORKS}5`;

people.get("/:workspace/members/:user/keys", can("clear"), async (c) => {
  const db = c.env.DB;
  const { user, workspace, role } = c.var.actor;
  const target = c.req.param("user");
  if (!(await roleOf(db, workspace, target))) return refuse(c, "no_member");
  const { results: keys } = await db
    .prepare(
      `SELECT k.kind, k.app, app.name AS app_name, k.name, k.key FROM (SELECT 'secret' AS kind, app, name, prefix AS key, created FROM api_key WHERE ${LEFT}
         UNION ALL SELECT 'public', app, name, key, created FROM public_key WHERE ${LEFT}) k JOIN app ON app.id = k.app ORDER BY app.created, app.id, k.created, k.key`,
    )
    .bind(workspace, target, user, role, Date.now())
    .all<LeftKeys["keys"][number]>();
  return c.json({ keys } satisfies LeftKeys);
});

people.delete("/:workspace/members/:user", can("clear"), small, async (c) => {
  // No body is fine. A broken one is not: the person would think that the keys had stopped.
  const asked = (await c.req.text()) ? await body(c, z.strictObject({ stop_keys: z.boolean().optional() })) : { ok: {} as { stop_keys?: boolean } };
  if ("no" in asked) return asked.no;
  const db = c.env.DB;
  const { user, workspace, role: mine } = c.var.actor;
  const target = c.req.param("user");
  // The same rule as for the removal, and first, so that both happen or neither.
  const goes = `${STILL} AND EXISTS (SELECT 1 FROM member WHERE workspace = ?1 AND user = ?2 AND role <> 'owner')`;
  const stops = [
    `INSERT INTO trail (workspace, app, who, what, time) SELECT ?1, app, ?3, 'key.revoke', ?5 FROM api_key WHERE ${LEFT} AND ${goes} UNION ALL SELECT ?1, app, ?3, 'public_key.revoke', ?5 FROM public_key WHERE ${LEFT} AND ${goes}`,
    `UPDATE api_key SET revoked = ?5 WHERE ${LEFT} AND ${goes}`,
    `UPDATE public_key SET revoked = ?5 WHERE ${LEFT} AND ${goes} RETURNING key, app AS id, (SELECT jurisdiction FROM app WHERE id = public_key.app) AS jurisdiction`,
  ].map((query) => db.prepare(query).bind(workspace, target, user, mine, Date.now()));
  const done = await db.batch([
    ...(asked.ok.stop_keys ? stops : []),
    db.prepare(`DELETE FROM member WHERE workspace = ?1 AND user = ?2 AND ${STILL} AND role <> 'owner'`).bind(workspace, target, user, mine),
    trail(db, c.var.actor, `member.remove ${target}`),
  ]);
  const [removed] = done.slice(-2);
  if (asked.ok.stop_keys) await Promise.all((done.at(-3)!.results as (Pick<App, "id" | "jurisdiction"> & { key: string })[]).map(({ key, ...app }) => closeOnline(c.env, [app], key)));
  if (!removed!.meta.changes) return unchanged(c, target);
  // Somebody who never signed in and is in no other studio was a slip of the hand, or was not wanted after all. So their way in goes too, unless whoever runs the copy gave it.
  const unused = await db.prepare(`SELECT 1 FROM "user" WHERE id = ?1 AND emailVerified = 0 AND NOT EXISTS (SELECT 1 FROM member WHERE user = ?1) AND NOT EXISTS (SELECT 1 FROM ops_audit WHERE what = 'person.add' AND target = ?1)`).bind(target).first();
  if (unused) await deletePerson(c.env, target);
  else if (target !== user) c.executionCtx.waitUntil(notify(c.env, target, "removed"));
  return c.json({ removed: true });
});

people.post("/:workspace/leave", async (c) => {
  const db = c.env.DB;
  const { user, workspace } = c.var.actor;
  const [left] = await db.batch([db.prepare("DELETE FROM member WHERE workspace = ? AND user = ? AND role <> 'owner'").bind(workspace, user), trail(db, c.var.actor, "member.leave")]);
  return left!.meta.changes ? c.json({ left: true }) : refuse(c, "last_owner");
});

/** Who changed what: worker/changes.ts. */
people.get("/:workspace/changes", can("clear"), async (c) => {
  const before = z.string().regex(/^\d{1,16}\.\d{1,16}$/).transform((text) => text.split(".").map(Number) as [number, number]).transform(([time, id]) => ({ time, id }));
  const asked = read(c, z.strictObject({ app: z.string().max(40).optional(), before: before.optional() }), c.req.query());
  return "no" in asked ? asked.no : c.json((await changesOf(c.env.DB, c.var.actor, asked.ok)) satisfies Changes);
});

people.get("/:workspace/agents", async (c) => {
  const { user, workspace, role } = c.var.actor;
  const agents = await agentsIn(c.env.DB, workspace, may(role, "clear", c.var.place.state) ? null : user);
  return c.json({ agents: agents.map((agent) => ({ ...agent, you: agent.user === user })) } satisfies StudioAgents);
});

const agentKey = z.strictObject({
  name: agentKeyName,
  write: z.boolean(),
  days: z.literal([...AGENT_KEY_DAYS]),
  prefix: z.string().regex(AGENT_PREFIX, "Send only the first 12 characters of the key."),
  hash,
});

/** A key for an agent without a browser: worker/agent-keys.ts. Whoever may let an agent in makes it, for themself. */
people.post("/:workspace/agents", can("boards"), small, freshSignIn, async (c) => {
  const asked = await body(c, agentKey);
  if ("no" in asked) return asked.no;
  const added = await addAgentKey(c.env.DB, c.var.actor, asked.ok);
  if (typeof added === "string") return refuse(c, added);
  if (added.fresh) c.executionCtx.waitUntil(notify(c.env, c.var.user, "agent_key", { studio: c.var.place.name }));
  return c.json({ client: asked.ok.prefix });
});

people.delete("/:workspace/agents/:user/:client", async (c) => {
  const db = c.env.DB;
  const { user, workspace, role: mine } = c.var.actor;
  const { user: target, client } = c.req.param();
  if (target === user) {
    // One of their own stops as a whole. But not from here when it reaches another studio by now.
    const here = await db
      .prepare("SELECT 1 FROM agent_studio WHERE workspace = ?1 AND user = ?2 AND client = ?3 UNION ALL SELECT 1 FROM agent_key WHERE workspace = ?1 AND user = ?2 AND prefix = ?3")
      .bind(workspace, user, client)
      .first();
    return here && (await disconnect(db, user, client)) ? c.json({ stopped: true }) : refuse(c, "no_agent");
  }
  const why = whyNot(mine, "clear", c.var.place.state);
  if (why) return refuse(c, why);
  // The approval belongs to the other person, so only the way into this studio goes. Without it the agent opens nothing. An agent key reaches only this studio, so it ends.
  const [stopped] = await db.batch([
    AGENT_PREFIX.test(client)
      ? db.prepare(`UPDATE agent_key SET ends = ?6 WHERE workspace = ?1 AND user = ?2 AND prefix = ?5 AND ends > ?6 AND ${STILL}`).bind(workspace, target, user, mine, client, Date.now())
      : db.prepare(`DELETE FROM agent_studio WHERE workspace = ?1 AND user = ?2 AND client = ?5 AND ${STILL}`).bind(workspace, target, user, mine, client),
    trail(db, c.var.actor, `agent.stop ${client} ${target}`),
  ]);
  if (stopped!.meta.changes) return c.json({ stopped: true });
  return (await roleOf(db, workspace, user)) === mine ? refuse(c, "no_agent") : refuse(c, "not_allowed");
});

/** Why a change to a member did nothing. Read after the change, so it says how things are now. */
async function unchanged(c: Context<Pages>, target: string) {
  const now = await roleOf(c.env.DB, c.var.actor.workspace, target);
  return now ? (now === "owner" ? refuse(c, "last_owner") : refuse(c, "not_allowed")) : refuse(c, "no_member");
}
