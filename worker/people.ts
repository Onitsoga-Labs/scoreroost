import { randomBytes } from "node:crypto";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { Pages } from "./api";
import { freshSignIn } from "./account";
import { AGENT_PREFIX, addAgentKey } from "./agent-keys";
import { DAY } from "./app-object/store";
import { type App, WORKS, hashOfKey, trail } from "./apps";
import { changesOf } from "./changes";
import { agentsIn, disconnect } from "./connection";
import type { Changes, Invite, InviteInfo, Invited, LeftKeys, Member, People, StudioAgents } from "./contract";
import { inviteMails } from "./deletion";
import { type Role, TAKES_NEW, may, rolesWho, whyNot } from "./gate";
import { takeOne } from "./limit";
import { canMail, notify, sendMail } from "./mail";
import { closeOnline } from "./online";
import { INVITE, lineOf, placeIn, placesOf } from "./member";
import { body, can, hash, name } from "./pages";
import { AGENT_KEY_DAYS } from "./plans";
import { agentKeyName, inviteInput } from "./schemas";
import { read, refuse, small } from "./wire";

/** Who is in a studio, under /api/people. The gate in api.ts has run: the person is known. */
export const people = new Hono<Pages>();

const INVITE_DAYS = 7;
const MOST_INVITES = 10; // Open ones, for each workspace.
/* Somebody could make and take back invites in a loop. We must not become a way to mail strangers. Past these the link is still shown. */
const MAILS_A_DAY = 20; // By one person.
const MAILS_TO_ONE = 3; // To one address, whoever asks.

/*
 * Two people act at the same moment, so every rule stands inside the statement that makes the change.
 * A studio has one owner. That person cannot leave, be removed or get another role, and nobody else gets theirs here: each change below says `role <> 'owner'`.
 * In each query: ?1 the workspace, ?2 the person who is changed, ?3 who changes it, ?4 the role that the gate saw for them.
 */
const STILL = "EXISTS (SELECT 1 FROM member me WHERE me.workspace = ?1 AND me.user = ?3 AND me.role = ?4) AND NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = ?3)";
/** An invite is worth what its maker may do. It ends when they leave or lose the right, or a person on the way out could let themselves in again. */
const endInvites = (db: D1Database, workspace: string) =>
  db.prepare(`DELETE FROM invite WHERE workspace = ?1 AND created_by NOT IN (SELECT user FROM member WHERE workspace = ?1 AND role IN ${rolesWho("manage")})`).bind(workspace);

const roleOf = (db: D1Database, workspace: string, user: string) => db.prepare("SELECT role FROM member WHERE workspace = ? AND user = ?").bind(workspace, user).first<Role>("role");

people.get("/", async (c) => {
  const lines = (await placesOf(c.env.DB, c.var.user)).map(lineOf);
  const seen = JSON.stringify(lines.filter((line) => line.may.clear).map(({ id }) => id));
  const [members, invites] = await Promise.all([
    c.env.DB.prepare(`SELECT m.workspace, m.user, u.email, m.role, m.created AS since FROM member m JOIN user u ON u.id = m.user WHERE m.workspace IN (SELECT value FROM json_each(?)) ORDER BY m.created, m.user`)
      .bind(seen)
      .all<Omit<Member, "you"> & { workspace: string }>(),
    // The hash of the code is the id. Nobody can make the link from it.
    c.env.DB.prepare("SELECT workspace, hash AS id, email, role, created, expires FROM invite WHERE workspace IN (SELECT value FROM json_each(?)) AND expires > ? ORDER BY created")
      .bind(seen, Date.now())
      .all<Invite & { workspace: string }>(),
  ]);
  const workspaces = lines.map((line) => ({
    ...line,
    people: line.may.clear ? members.results.filter(({ workspace }) => workspace === line.id).map(({ workspace: _, ...member }) => ({ ...member, you: member.user === c.var.user })) : null,
    invites: line.may.clear ? invites.results.filter(({ workspace }) => workspace === line.id).map(({ workspace: _, ...invite }) => invite) : null,
  }));
  return c.json({ workspaces } satisfies People);
});

/* An invite, for the person who has the link. These stand before the gate below: the person is not in the studio yet. */

const code = z.strictObject({ code: z.string().max(100) });
const inviteId = hash; // Of its code.

/** A live invite, for whoever knows its code. */
const inviteOf = (db: D1Database, hash: string) =>
  db
    .prepare(`SELECT w.id, w.name AS workspace, i.role, u.email AS "by", i.expires, i.email ${INVITE} WHERE i.hash = ? AND i.expires > ?`)
    .bind(hash, Date.now())
    .first<InviteInfo & { id: string; email: string }>();

people.post("/invite", small, async (c) => {
  const asked = await body(c, code);
  if ("no" in asked) return asked.no;
  const invite = await inviteOf(c.env.DB, hashOfKey(asked.ok.code));
  if (!invite) return refuse(c, "no_invite");
  if (invite.email !== c.var.email.toLowerCase()) return refuse(c, "other_address");
  const { workspace, role, by, expires } = invite;
  return c.json({ workspace, role, by, expires } satisfies InviteInfo);
});

people.post("/invite/accept", small, async (c) => {
  // From the link, or from the person's own list. The address decides in both: the statement below asks for it.
  const asked = await body(c, z.union([code, z.strictObject({ id: inviteId })]));
  if ("no" in asked) return asked.no;
  const db = c.env.DB;
  const { user } = c.var;
  const email = c.var.email.toLowerCase();
  const hash = "id" in asked.ok ? asked.ok.id : hashOfKey(asked.ok.code);
  const invite = await inviteOf(db, hash);
  if (!invite) return refuse(c, "no_invite");
  if (invite.email !== email) return refuse(c, "other_address");
  const [joined, , used] = await db.batch([
    db
      .prepare(
        `INSERT INTO member (workspace, user, role, created) SELECT i.workspace, ?2, i.role, ?3 FROM invite i JOIN workspace w ON w.id = i.workspace AND ${TAKES_NEW}
         WHERE i.hash = ?1 AND i.expires > ?3 AND i.email = ?4 ON CONFLICT DO NOTHING`,
      )
      .bind(hash, user, Date.now(), email),
    trail(db, { user, workspace: invite.id }, `member.join ${invite.role}`),
    db.prepare("DELETE FROM invite WHERE hash = ? AND email = ?").bind(hash, email),
  ]);
  if (!joined!.meta.changes) return used!.meta.changes ? refuse(c, "already_here") : refuse(c, "no_invite");
  const { results: owners } = await db.prepare("SELECT user FROM member WHERE workspace = ? AND role = 'owner'").bind(invite.id).all<{ user: string }>();
  c.executionCtx.waitUntil(Promise.all(owners.map((owner) => notify(c.env, owner.user, "joined"))));
  return c.json({ workspace: invite.id });
});

/** A "no" from the person's own list. Anybody can invite any address, so the person needs a way to take it away. */
people.post("/invite/decline", small, async (c) => {
  const asked = await body(c, z.strictObject({ id: inviteId }));
  if ("no" in asked) return asked.no;
  const { meta } = await c.env.DB.prepare("DELETE FROM invite WHERE hash = ? AND email = ?").bind(asked.ok.id, c.var.email.toLowerCase()).run();
  return meta.changes ? c.json({ declined: true }) : refuse(c, "no_invite");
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

people.post("/:workspace/invites", can("manage"), small, async (c) => {
  const asked = await body(c, inviteInput);
  if ("no" in asked) return asked.no;
  const { email, role } = asked.ok;
  const db = c.env.DB;
  const { user, workspace, role: mine } = c.var.actor;
  const secret = randomBytes(32).toString("base64url");
  const now = Date.now();
  const HERE = "SELECT 1 FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ?1 AND lower(u.email) = ?2";
  const [, made] = await db.batch([
    // A second invite for one address takes the place of the first, because nobody can see the first link again.
    db.prepare(`DELETE FROM invite WHERE workspace = ?1 AND email = ?2 AND ${STILL}`).bind(workspace, email, user, mine),
    db
      .prepare(
        `INSERT INTO invite (hash, workspace, email, role, created_by, created, expires) SELECT ?5, ?1, ?2, ?6, ?3, ?7, ?8
         WHERE ${STILL} AND EXISTS (SELECT 1 FROM workspace w WHERE w.id = ?1 AND ${TAKES_NEW}) AND NOT EXISTS (${HERE}) AND (SELECT count(*) FROM invite WHERE workspace = ?1 AND expires > ?7) < ?9`,
      )
      .bind(workspace, email, user, mine, hashOfKey(secret), role, now, now + INVITE_DAYS * DAY, MOST_INVITES),
    trail(db, c.var.actor, `invite.add ${role}`),
  ]);
  if (!made!.meta.changes) {
    if (await db.prepare(HERE).bind(workspace, email).first()) return refuse(c, "already_here");
    return (await roleOf(db, workspace, user)) === mine ? refuse(c, "too_many_invites") : refuse(c, "not_allowed");
  }
  // After the #, so that the browser never sends it to a server.
  const link = `${c.env.AUTH_ORIGIN}/invite#${secret}`;
  const tomorrow = now + DAY;
  const sent =
    canMail(c.env) &&
    (await takeOne(`invites by ${user}`, MAILS_A_DAY, tomorrow)) &&
    (await takeOne(inviteMails(email), MAILS_TO_ONE, tomorrow)) &&
    // Without the name of the studio: a person can type anything there, and we would mail it to a stranger.
    (await sendMail(c.env, {
      to: email,
      rank: "last",
      subject: "You are invited to a studio on ScoreRoost",
      text: `${c.var.email} invites you to work together on ScoreRoost, where developers keep the leaderboards of their games.\n\nOpen this link and sign in with this email address:\n${link}\n\nIt works once, for ${INVITE_DAYS} days. If you do not know who sent it, there is nothing to do.\n`,
    }));
  return c.json({ link, sent } satisfies Invited);
});

people.post("/:workspace/invites/revoke", can("clear"), small, async (c) => {
  const asked = await body(c, z.strictObject({ id: inviteId }));
  if ("no" in asked) return asked.no;
  const [revoked] = await c.env.DB.batch([c.env.DB.prepare("DELETE FROM invite WHERE hash = ? AND workspace = ?").bind(asked.ok.id, c.var.actor.workspace), trail(c.env.DB, c.var.actor, "invite.revoke")]);
  return revoked!.meta.changes ? c.json({ revoked: true }) : refuse(c, "no_invite");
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
    endInvites(db, workspace),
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
    endInvites(db, workspace),
  ]);
  const [removed] = done.slice(-3);
  if (asked.ok.stop_keys) await Promise.all((done.at(-4)!.results as (Pick<App, "id" | "jurisdiction"> & { key: string })[]).map(({ key, ...app }) => closeOnline(c.env, [app], key)));
  if (!removed!.meta.changes) return unchanged(c, target);
  if (target !== user) c.executionCtx.waitUntil(notify(c.env, target, "removed"));
  return c.json({ removed: true });
});

people.post("/:workspace/leave", async (c) => {
  const db = c.env.DB;
  const { user, workspace } = c.var.actor;
  const [left] = await db.batch([db.prepare("DELETE FROM member WHERE workspace = ? AND user = ? AND role <> 'owner'").bind(workspace, user), trail(db, c.var.actor, "member.leave"), endInvites(db, workspace)]);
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
