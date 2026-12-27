import { waitUntil } from "cloudflare:workers";
import { agentKeyIn } from "./agent-keys";
import { HOUR } from "./app-object/day";
import { type Actor, trail } from "./apps";
import { MANAGE, READ, WRITE } from "./auth";
import { notify } from "./mail";

/** An agent that a person let in: the person, the one studio that they picked for it, with its name and state, and what the agent may do. `manage`: also the settings, the limits and what reaches players. `key`: it has an agent key, and did not sign in. */
export type Connection = Actor & { via: string; studio: string; state: string; state_until: number | null; write: boolean; manage: boolean; key: boolean };

/** The form in which Better Auth stores a token. */
async function hashOfToken(token: string) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("base64url");
}

/* What both kinds of agents have in a query on `member m` and `workspace w`: the studio, and what we stopped. */
const PLACE = `m.workspace, m.role, w.name AS studio, w.state, w.state_until`;
const OPEN = `NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = m.user)
       AND NOT EXISTS (SELECT 1 FROM ops_setting WHERE name = 'mcp' AND value = 'off')`;

/** The same for an agent key: it works, its person is in the studio and is no viewer, and we stopped none of them. */
async function connectionOfKey(db: D1Database, hash: string): Promise<Connection | null> {
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT k.user, k.prefix AS via, k.write, ${PLACE} FROM agent_key k
         JOIN member m ON m.user = k.user AND m.workspace = k.workspace AND m.role <> 'viewer' JOIN workspace w ON w.id = m.workspace AND w.frozen IS NULL
       WHERE k.hash = ? AND k.ends > ? AND ${OPEN}`,
    )
    .bind(hash, now)
    .first<Omit<Connection, "write" | "manage" | "key"> & { write: number }>();
  if (!row) return null;
  // Once an hour at most, as for the other keys.
  waitUntil(db.prepare("UPDATE agent_key SET last_used = ? WHERE hash = ? AND ifnull(last_used, 0) < ?").bind(now, hash, now - HOUR).run());
  return { ...row, write: !!row.write, manage: false, key: true }; // It can work with nobody there to ask.
}

/**
 * One read for each call, so that nothing is remembered. No row means no access: the token is unknown, expired or stopped,
 * the approval is gone or newer than the token, no studio was picked for it, or we stopped the studio, the person or all agents.
 * It reaches one studio, with the role that the person has there now.
 * `state_until` is the day on which a studio without an owner goes.
 * The studio and the right come from one approval: only the tokens of its code count, and never more than the approval says.
 */
export async function connectionOf(env: Env, request: Request): Promise<Connection | null> {
  const header = request.headers.get("Authorization") ?? "";
  const key = agentKeyIn(header);
  if (key) return connectionOfKey(env.DB, key);
  const token = /^Bearer ([A-Za-z]{32})$/i.exec(header)?.[1];
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT t.userId AS user, t.clientId AS via, t.scopes, a.scopes AS allowed, t.resources, ${PLACE}
     FROM oauthAccessToken t JOIN oauthClient c ON c.clientId = t.clientId AND ifnull(c.disabled, 0) = 0
       JOIN oauthConsent a ON a.clientId = t.clientId AND a.userId = t.userId AND a.updatedAt <= t.createdAt
       JOIN agent_studio s ON s.user = t.userId AND s.client = t.clientId AND s.code = t.authorizationCodeId
       JOIN member m ON m.user = s.user AND m.workspace = s.workspace JOIN workspace w ON w.id = m.workspace AND w.frozen IS NULL
     WHERE t.token = ? AND t.revoked IS NULL AND t.confirmation IS NULL AND t.expiresAt > ?
       AND ${OPEN}`,
  )
    .bind(await hashOfToken(token), new Date().toISOString())
    .first<Omit<Connection, "write" | "manage" | "key"> & { via: string; scopes: string; allowed: string; resources: string | null }>();
  if (!row) return null;
  const { scopes, allowed, resources, ...who } = row;
  const may = (JSON.parse(scopes) as string[]).filter((scope) => (JSON.parse(allowed) as string[]).includes(scope));
  if (!may.includes(READ) || !(JSON.parse(resources ?? "[]") as string[]).includes(env.MCP_URL)) return null;
  return { ...who, write: may.includes(WRITE), manage: may.includes(WRITE) && may.includes(MANAGE), key: false };
}

/** The answer that makes an agent sign in, or renew its sign-in. */
export function signInFirst(env: Env, request: Request) {
  const { origin, pathname } = new URL(env.MCP_URL);
  const error = request.headers.has("Authorization") ? 'error="invalid_token", ' : "";
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message: "Sign in to use this server." }, id: null },
    { status: 401, headers: { "WWW-Authenticate": `Bearer ${error}resource_metadata="${origin}/.well-known/oauth-protected-resource${pathname}", scope="${READ} ${WRITE}"` } },
  );
}

/**
 * What we change in an agent's request for approval. Without offline_access it would have to ask again after an hour.
 * An older agent does not name the server that it wants to call, and its token would then open nothing.
 * And the person is asked each time: any program on their computer can use another one's name, so an old approval must not answer for it.
 * Whoever asks to write is also offered "manage" on our page, where the person picks it or not. An agent that registered before it existed gets it added, or its question would be refused.
 */
export async function askEachTime(env: Env, request: Request) {
  const url = new URL(request.url);
  const scopes = new Set(url.searchParams.get("scope")?.split(" ").filter(Boolean) ?? [READ, WRITE]);
  if (scopes.has(WRITE)) {
    scopes.add(MANAGE);
    await env.DB.prepare("UPDATE oauthClient SET scopes = json_insert(scopes, '$[#]', ?2) WHERE clientId = ?1 AND json_valid(scopes) AND scopes LIKE '%\"write\"%' AND scopes NOT LIKE '%\"manage\"%'").bind(url.searchParams.get("client_id"), MANAGE).run();
  }
  url.searchParams.set("scope", [...scopes.add("offline_access")].join(" "));
  if (!url.searchParams.has("resource")) url.searchParams.set("resource", env.MCP_URL);
  url.searchParams.set("prompt", url.searchParams.get("prompt")?.split(" ").includes("login") ? "login consent" : "consent");
  return new Request(url, request);
}

/**
 * Two windows of one agent often renew at the same moment. Better Auth refuses the second one until it has stored the answer of the first,
 * and the agent then throws its sign-in away. So we wait for that answer and ask once more, and both get the same tokens.
 * An old token that comes back later may be stolen. Better Auth then deletes all tokens of that agent and says nothing, so we tell the person. The row goes too, so it is told once.
 */
export async function renew(env: Env, request: Request, handler: (request: Request) => Promise<Response>) {
  const db = env.DB;
  const again = request.clone();
  const token = new URLSearchParams(await again.clone().text()).get("refresh_token");
  if (!token) return handler(request);
  const hash = await hashOfToken(token);
  const row = (which: string) => db.prepare(`SELECT userId FROM oauthRefreshToken WHERE token = ? ${which}`).bind(hash).first<string>("userId");
  const user = await row("AND revoked IS NOT NULL"); // Read before, because the row says whose it was.
  const response = await handler(request);
  if (response.status !== 400) return response;
  if (user && !(await row(""))) {
    waitUntil(notify(env, user, "agent_ended"));
    return response;
  }
  for (let i = 0; i < 8; i++) {
    const row = await db
      .prepare("SELECT rotationReplayResponse IS NOT NULL AS ready FROM oauthRefreshToken WHERE token = ? AND rotationReplayExpiresAt > ?")
      .bind(hash, new Date().toISOString())
      .first<{ ready: number }>();
    if (!row) return response;
    if (row.ready) return handler(again);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return response;
}

const tokensOf = (db: D1Database, user: string, client: string | null) =>
  ["oauthAccessToken", "oauthRefreshToken"].map((table) => db.prepare(`DELETE FROM ${table} WHERE userId = ?1 AND (?2 IS NULL OR clientId = ?2)`).bind(user, client));

/**
 * Lets an agent into one studio, around the approval of Better Auth. The old choice goes first and the new one is written last,
 * so that the new tokens never open the old studio. No choice means no access.
 * The choice holds the code of its approval. Two approvals can cross, and a code of an earlier one still works for 10 minutes: its tokens then open nothing.
 * When nothing was approved, the old choice comes back, but never over one that another page made meanwhile.
 */
export async function letIn(db: D1Database, user: string, client: string, workspace: string, approve: () => Promise<Response>) {
  const old = await db.prepare("DELETE FROM agent_studio WHERE user = ? AND client = ? RETURNING workspace, code").bind(user, client).first<{ workspace: string; code: string | null }>();
  // A viewer lets nobody in. The statement asks, because the role can change while we work.
  const pick = (into: string, code: string | null, clash: string) =>
    db
      .prepare(`INSERT INTO agent_studio (user, client, workspace, created, code) SELECT user, ?2, workspace, ?4, ?5 FROM member WHERE user = ?1 AND workspace = ?3 AND role <> 'viewer'
        ON CONFLICT DO ${clash}`)
      .bind(user, client, into, Date.now(), code);
  // An old page, or an error, must not cut off an agent that works.
  const back = async () => void (old !== null && (await pick(old.workspace, old.code, "NOTHING").run()));
  const response = await approve().catch(async (error) => {
    await back();
    throw error;
  });
  // Without a code nothing was approved, whatever the status says: the answer can also send the person to our sign-in.
  const { url } = response.ok ? await response.clone().json<{ url?: string }>().catch(() => ({ url: undefined })) : {};
  const code = url && new URL(url, "http://localhost").searchParams.get("code");
  if (!code) await back();
  // The new code is still in our hands, so these are all tokens of an earlier approval.
  else await db.batch([...tokensOf(db, user, client), pick(workspace, await hashOfToken(code), "UPDATE SET workspace = excluded.workspace, created = excluded.created, code = excluded.code"), trail(db, { user, workspace, via: client }, "agent.allow", null, true)]);
  return response;
}

/** Stops one agent, or all of a person's agents, with their agent keys. Better Auth's own call leaves the tokens behind. */
export async function disconnect(db: D1Database, user: string, client: string | null) {
  const which = "WHERE userId = ?1 AND (?2 IS NULL OR clientId = ?2)";
  const keys = "WHERE user = ?1 AND (?2 IS NULL OR prefix = ?2) AND ends > ?3";
  const now = Date.now();
  const [, stopped, , stoppedKeys] = await db.batch([
    // One line for each agent, in the studio that it reached. Written first, because it reads what goes.
    db
      .prepare(`INSERT INTO trail (workspace, who, what, time) SELECT DISTINCT ifnull((SELECT workspace FROM agent_studio WHERE user = userId AND client = clientId), userId), userId, 'agent.stop ' || clientId, ?3 FROM oauthConsent ${which}`)
      .bind(user, client, now),
    db.prepare(`DELETE FROM oauthConsent ${which}`).bind(user, client),
    db.prepare(`INSERT INTO trail (workspace, who, what, time) SELECT workspace, user, 'agent.stop ' || prefix, ?3 FROM agent_key ${keys}`).bind(user, client, now),
    db.prepare(`UPDATE agent_key SET ends = ?3 ${keys}`).bind(user, client, now),
    db.prepare("DELETE FROM agent_studio WHERE user = ?1 AND (?2 IS NULL OR client = ?2)").bind(user, client),
    ...tokensOf(db, user, client),
  ]);
  return stopped!.meta.changes + stoppedKeys!.meta.changes;
}

/* An agent in a list, from an approval `a`. */
const AGENT = "a.clientId AS client, c.name, a.scopes, a.updatedAt AS since, (SELECT max(createdAt) FROM oauthAccessToken t WHERE t.clientId = a.clientId AND t.userId = a.userId) AS seen";
type AgentRow = { client: string; name: string | null; scopes: string; since: string; seen: string | null };
const lineOf = <Row extends AgentRow>({ scopes, ...row }: Row) => ({ ...row, write: (JSON.parse(scopes) as string[]).includes(WRITE), manage: (JSON.parse(scopes) as string[]).includes(MANAGE) });

/* The same from an agent key `k` that works. The last value is the time of now. */
const KEY = "k.prefix AS client, k.name, k.write, k.created, k.last_used, k.ends";
const LIVE = "k.ends > ? ORDER BY k.created DESC";
type KeyRow = { client: string; name: string; write: number; created: number; last_used: number | null; ends: number };
const lineOfKey = <Row extends KeyRow>({ write, created, last_used, ...row }: Row) => ({ ...row, write: !!write, manage: false, since: new Date(created).toISOString(), seen: last_used === null ? null : new Date(last_used).toISOString() });

/** A person's agents, each with the name of the studio that it reaches, or null when it reaches none. The name is what the agent calls itself, so it proves nothing. */
export async function connectionsOf(db: D1Database, user: string) {
  const [agents, keys] = await db.batch([
    db.prepare(
      `SELECT ${AGENT},
         (SELECT w.name FROM agent_studio s JOIN workspace w ON w.id = s.workspace WHERE s.user = a.userId AND s.client = a.clientId) AS studio
       FROM oauthConsent a JOIN oauthClient c ON c.clientId = a.clientId WHERE a.userId = ? ORDER BY a.updatedAt DESC`,
    ).bind(user),
    db.prepare(`SELECT ${KEY}, w.name AS studio FROM agent_key k JOIN workspace w ON w.id = k.workspace WHERE k.user = ? AND ${LIVE}`).bind(user, Date.now()),
  ]);
  return [...(agents!.results as (AgentRow & { studio: string | null })[]).map(lineOf), ...(keys!.results as (KeyRow & { studio: string })[]).map(lineOfKey)];
}

/** The agents that reach a studio, each with the person who let it in. With `user`, only those of that person. */
export async function agentsIn(db: D1Database, workspace: string, user: string | null) {
  const [agents, keys] = await db.batch([
    db.prepare(
      `SELECT ${AGENT}, s.user, u.email FROM agent_studio s JOIN oauthConsent a ON a.userId = s.user AND a.clientId = s.client JOIN oauthClient c ON c.clientId = s.client JOIN user u ON u.id = s.user
       WHERE s.workspace = ?1 AND (?2 IS NULL OR s.user = ?2) ORDER BY a.updatedAt DESC`,
    ).bind(workspace, user),
    db.prepare(`SELECT ${KEY}, k.user, u.email FROM agent_key k JOIN user u ON u.id = k.user WHERE k.workspace = ?1 AND (?2 IS NULL OR k.user = ?2) AND ${LIVE}`).bind(workspace, user, Date.now()),
  ]);
  type Whose = { user: string; email: string };
  return [...(agents!.results as (AgentRow & Whose)[]).map(lineOf), ...(keys!.results as (KeyRow & Whose)[]).map(lineOfKey)];
}
