import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import type { Pages } from "./api";
import { APP, alone, trail } from "./apps";
import { auth } from "./auth";
import { isThrowaway } from "./inbox";
import { connectionsOf } from "./connection";
import type { Account, CodeSent } from "./contract";
import { STAYS, deletePerson } from "./deletion";
import { ownedBy } from "./gate";
import { address } from "./code";
import { askNewEmail, mayChangeEmail, useNewEmail } from "./new-email";
import { typedCode } from "./schemas";
import { isOwner, notify } from "./mail";
import { alertTo } from "./mail-state";
import { countJob } from "./meter";
import { placesOf } from "./member";
import { read, refuse } from "./wire";

/** A person's own account, under /api/account. */
export const account = new Hono<Pages>();

const FRESH = 10 * 60_000;
const ms = (iso: string) => Date.parse(iso); // Better Auth writes its dates as ISO texts.

const isFresh = (session: { createdAt: Date }) => Date.now() - session.createdAt.getTime() < FRESH;
/** Its session comes from the gate before it: worker/api.ts, or worker/ops.ts for the desk. */
export const signedInNow = (c: Context) => isFresh(c.var.session);
/** Stands before what nobody can take back: a stolen session that is a few days old must not be able to do it. */
export const freshSignIn: MiddlewareHandler = async (c, next) => (signedInNow(c) ? next() : refuse(c, "sign_in_again"));

const userOf = (db: D1Database, user: string) => db.prepare('SELECT email, createdAt, updatedAt, emailVerified FROM "user" WHERE id = ?').bind(user).first<{ email: string; createdAt: string; updatedAt: string; emailVerified: number }>();
const sessionsOf = async (db: D1Database, user: string) =>
  (await db.prepare("SELECT id, createdAt, expiresAt FROM session WHERE userId = ? AND expiresAt > ? ORDER BY createdAt DESC").bind(user, new Date().toISOString()).all<{ id: string; createdAt: string; expiresAt: string }>()).results;

account.get("/", async (c) => {
  const { user, session } = c.var;
  const db = c.env.DB;
  const [me, sessions, agents, places, owned, signIns, may_change_email] = await Promise.all([
    userOf(db, user),
    sessionsOf(db, user),
    connectionsOf(db, user),
    placesOf(db, user),
    db.prepare(`SELECT w.id, ${STAYS} AS stays, (SELECT count(*) FROM member WHERE workspace = w.id) AS people FROM workspace w WHERE w.id IN (${ownedBy("?1")})`).bind(user).all<{ id: string; stays: number; people: number }>(),
    db.prepare("SELECT time FROM trail WHERE workspace = ?1 AND who = ?1 AND what = 'session.start' ORDER BY time DESC LIMIT 10").bind(user).all<{ time: number }>(),
    mayChangeEmail(c.env, user, c.var.email),
  ]);
  return c.json({
    email: me!.email,
    created: ms(me!.createdAt),
    studios: places.map(({ id, name, role, apps }) => {
      const mine = owned.results.find((studio) => studio.id === id);
      return { id, name, role, ...(mine && { then: { stays: !!mine.stays, apps, people: mine.people } }) };
    }),
    agents: agents.length,
    sessions: sessions.map(({ id, createdAt, expiresAt }) => ({ created: ms(createdAt), ends: ms(expiresAt), here: id === session.id })),
    sign_ins: signIns.results.map(({ time }) => time),
    may_change_email,
    fresh: isFresh(session),
  } satisfies Account);
});

/** All that we keep about the person. No token, no hash of a key, and nothing about players: that is the export of each app. */
account.get("/copy", async (c) => {
  const { user } = c.var;
  // It reads many tables, and each row is billed. The name keeps it apart from the tries of a copy key.
  if (!(await c.env.LIMIT_OPEN.limit({ key: `account copy ${user}` })).success) return refuse(c, "slow_down");
  const db = c.env.DB;
  // An app of somebody else is not this person's data, whatever they may do in it.
  const mine = ownedBy("?1");
  const all = async (query: string) => (await db.prepare(query).bind(user).all<Record<string, unknown>>()).results;
  const [me, sessions, agents, workspaces, apps, keys, copyKeys, agentKeys, publicKeys, listings, profiles, pictures, invited, invites, lines, others, desk, offers, ending, lastSignIn, frozen, alerts] = await Promise.all([
    userOf(db, user),
    sessionsOf(db, user),
    connectionsOf(db, user),
    // What stands between us and the owner of a studio is for the owner only. The rest is on the pages of everybody in it.
    all(`SELECT w.id, w.name, w.logo, m.role, m.created AS member_since, w.created, w.frozen, w.state, w.state_until, iif(m.role = 'owner', w.warned, NULL) AS warned, iif(m.role = 'owner', w.limits_json, NULL) AS limits_json
      FROM member m JOIN workspace w ON w.id = m.workspace WHERE m.user = ?1`),
    all(`SELECT ${APP}, logo FROM app WHERE workspace IN (${mine})`),
    // Also a key that they registered in a studio that they have left.
    all(`SELECT app, name, prefix, kind, created, last_used, revoked, iif(created_by = ?1, 1, 0) AS registered_by_you FROM api_key WHERE created_by = ?1 OR app IN (SELECT id FROM app WHERE workspace IN (${mine}))`),
    // The same for the copy keys of a studio.
    all(`SELECT workspace, prefix, created, last_used, revoked, iif(created_by = ?1, 1, 0) AS made_by_you FROM copy_key WHERE created_by = ?1 OR workspace IN (${mine})`),
    // Without the person when it is not theirs.
    all(`SELECT workspace, prefix, name, write, created, last_used, ends, iif(user = ?1, 1, 0) AS made_by_you FROM agent_key WHERE user = ?1 OR workspace IN (${mine})`),
    all(`SELECT app, name, key, origins_json, created, revoked, iif(created_by = ?1, 1, 0) AS made_by_you FROM public_key WHERE created_by = ?1 OR app IN (SELECT id FROM app WHERE workspace IN (${mine}))`),
    // What their apps say about themselves in the directory.
    all(`SELECT * FROM listing WHERE app IN (SELECT id FROM app WHERE workspace IN (${mine}))`),
    all(`SELECT * FROM profile WHERE app IN (SELECT id FROM app WHERE workspace IN (${mine}))`),
    // Also a picture that they sent to a studio of somebody else. Nobody else is named.
    all(`SELECT id, workspace, app, kind, type, bytes, created, iif(made_by = ?1, 1, 0) AS made_by_you FROM picture WHERE made_by = ?1 OR workspace IN (${mine})`),
    all('SELECT w.name AS workspace, i.role, i.created, i.expires FROM invite i JOIN workspace w ON w.id = i.workspace WHERE i.email = (SELECT lower(email) FROM "user" WHERE id = ?1)'),
    // Without the address: it belongs to somebody else.
    all("SELECT workspace, role, created, expires FROM invite WHERE created_by = ?1"),
    all("SELECT workspace, app, via, what, time FROM trail WHERE who = ?1 ORDER BY time"),
    // What others changed about them. A line about a member or their agent ends with the id of a person.
    all("SELECT workspace, what, time FROM trail WHERE who <> ?1 AND (what GLOB 'member.*' OR what GLOB 'agent.stop *') AND substr(what, -length(?1) - 1) = ' ' || ?1 ORDER BY time"),
    all(`SELECT what, target, detail, time FROM ops_audit WHERE target = ?1 OR target IN (${mine}) OR target IN (SELECT id FROM app WHERE workspace IN (${mine})) ORDER BY time`),
    // One without a maker is from our desk.
    all(`SELECT workspace, CASE WHEN maker = ?1 THEN 'you made it' WHEN receiver <> ?1 THEN 'we made it to an admin, because you did not answer' WHEN maker IS NULL THEN 'we made it to you, because the owner did not answer' ELSE 'it is for you' END AS side, created, expires
      FROM handover WHERE ?1 IN (maker, receiver) OR (maker IS NULL AND workspace IN (${mine}))`),
    all("SELECT last_day, step, told FROM ending_mail WHERE user = ?1"),
    all("SELECT month, warned FROM last_sign_in WHERE user = ?1"),
    db.prepare("SELECT created FROM frozen_person WHERE user = ?").bind(user).first<number>("created"),
    // The owner of the copy can have chosen another address for the alerts.
    isOwner(c.var.email, c.env) ? alertTo(c.env) : null,
  ]);
  const copy = {
    account: { id: user, email: me!.email, email_checked: !!me!.emailVerified, created: me!.createdAt, changed: me!.updatedAt, frozen },
    sessions: sessions.map(({ createdAt, expiresAt }) => ({ created: createdAt, ends: expiresAt })),
    workspaces,
    apps,
    keys,
    copy_keys: copyKeys,
    agent_keys: agentKeys,
    public_keys: publicKeys,
    directory_listings: listings,
    app_profiles: profiles,
    pictures,
    agents: agents.filter((agent) => !("ends" in agent)), // Those with a key stand above.
    handover_offers: offers,
    invites_for_you: invited,
    invites_by_you: invites,
    your_changes: lines,
    changes_about_you: others,
    our_changes_to_your_account: desk,
    mail_about_the_end: ending,
    last_sign_in: lastSignIn[0] ?? null,
    ...(alerts && { address_for_alerts: alerts.to }),
  };
  return c.body(JSON.stringify(copy, null, 2), 200, { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="scoreroost-account.json"', "Cache-Control": "no-store" });
});

account.post("/sign-out-others", async (c) => {
  const { user, session } = c.var;
  const [ended] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM session WHERE userId = ? AND id <> ?").bind(user, session.id),
    trail(c.env.DB, alone(user), "session.end_others"),
  ]);
  return c.json({ ended: ended!.meta.changes });
});

const small = bodyLimit({ maxSize: 1024, onError: (c) => refuse(c, "too_large") });

/* Another email address: worker/new-email.ts. */
account.post("/email", small, freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ email: address }), await c.req.json().catch(() => undefined));
  if ("no" in asked) return asked.no;
  if (!(await mayChangeEmail(c.env, c.var.user, c.var.email))) return refuse(c, "fixed_email");
  const said = await askNewEmail(c.env, c.var.user, asked.ok.email);
  if (typeof said === "string") return refuse(c, said);
  c.executionCtx.waitUntil(said.work());
  return c.json({ sent: true, throwaway: isThrowaway(asked.ok.email) } satisfies CodeSent); // It depends on the text of the address only.
});
// Without a fresh sign-in: a code exists only after one, and it can take some minutes to arrive.
account.post("/email/check", small, async (c) => {
  const asked = read(c, typedCode.extend({ email: address }), await c.req.json().catch(() => undefined));
  if ("no" in asked) return asked.no;
  const { user, email, session } = c.var;
  if (!(await mayChangeEmail(c.env, user, email))) return refuse(c, "fixed_email");
  const why = await useNewEmail(c.env, { user, email, session: session.id }, asked.ok.email, asked.ok.code);
  return why ? refuse(c, why) : c.json({ email: asked.ok.email });
});

account.delete("/", small, freshSignIn, async (c) => {
  const asked = read(c, z.strictObject({ email: z.string().max(320) }), await c.req.json().catch(() => undefined));
  if ("no" in asked) return asked.no;
  if (asked.ok.email.trim().toLowerCase() !== c.var.email.toLowerCase()) return refuse(c, "confirm_mismatch");
  // Written first, and once: a deletion that stopped half way is asked for again. The line has the id and never the address.
  await c.env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'person.left', ?1, 'account to deleted', ?2 WHERE NOT EXISTS (SELECT 1 FROM ops_audit WHERE what = 'person.left' AND target = ?1)").bind(c.var.user, Date.now()).run();
  await countJob(c.env, (env) => deletePerson(env, c.var.user));
  c.executionCtx.waitUntil(notify(c.env, { email: c.var.email }, "deleted"));
  // Nothing of ours stays in the browser either.
  const { name, attributes } = (await auth.$context).authCookies.sessionToken;
  setCookie(c, name, "", { ...attributes, maxAge: 0 });
  return c.json({ deleted: true });
});
