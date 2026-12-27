import { DAY } from "./app-object/store";
import { type Actor, hashOfKey, trail } from "./apps";
import { CAN_OWN, TAKES_NEW, rolesWho } from "./gate";
import { MOST_AGENT_KEYS } from "./plans";
import type { Reason } from "./reasons";

/**
 * Agent keys, for an agent without a browser. The browser of the person makes a key, and only its first characters and its hash arrive here.
 * A key is an agent everywhere: `connectionOf` in worker/connection.ts opens /mcp with it, and the lists and the stops there know it too.
 */

const AGENT_KEY = /^Bearer (sr_ak_[A-Za-z0-9_-]{43})$/i;
/** The first 12 characters. They stand where the id of a signed-in agent does: in the lists, in the address that stops it, and as `via` in the trail. */
export const AGENT_PREFIX = /^sr_ak_[A-Za-z0-9_-]{6}$/;
/** The hash of the agent key in this header, or null when it holds none. */
export const agentKeyIn = (header: string) => {
  const key = AGENT_KEY.exec(header)?.[1];
  return key ? hashOfKey(key) : null;
};

/** Registers a key by its hash, for the person who asks. `fresh` is false when it was there already. Every rule stands in the statement, so two at once cannot both be the last one. */
export async function addAgentKey(db: D1Database, actor: Actor, key: { name: string; write: boolean; days: number; prefix: string; hash: string }): Promise<{ fresh: boolean } | Reason> {
  const { user, workspace } = actor;
  const now = Date.now();
  const [added] = await db.batch([
    db
      .prepare(
        `INSERT INTO agent_key (hash, workspace, user, prefix, name, write, created, ends) SELECT ?2, w.id, ?1, ?4, ?5, ?6, ?7, ?8 FROM workspace w
         WHERE w.id = ?3 AND ${TAKES_NEW} AND ${CAN_OWN} AND EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND user = ?1 AND role IN ${rolesWho("boards")})
           AND (SELECT count(*) FROM agent_key WHERE workspace = w.id AND user = ?1 AND ends > ?7) < ?9 ON CONFLICT DO NOTHING`,
      )
      .bind(user, key.hash, workspace, key.prefix, key.name, key.write ? 1 : 0, now, now + key.days * DAY, MOST_AGENT_KEYS),
    trail(db, actor, `agent.key ${key.prefix}`),
  ]);
  if (added!.meta.changes) return { fresh: true };
  // The same call again, after a lost answer, is fine.
  const same = await db
    .prepare("SELECT max(hash = ?1 AND workspace = ?2 AND user = ?3 AND ends > ?5) AS mine FROM agent_key WHERE hash = ?1 OR (workspace = ?2 AND prefix = ?4)")
    .bind(key.hash, workspace, user, key.prefix, now)
    .first<number | null>("mine");
  if (same !== null) return same ? { fresh: false } : "used_before";
  const live = await db.prepare("SELECT count(*) AS n FROM agent_key WHERE workspace = ? AND user = ? AND ends > ?").bind(workspace, user, now).first<number>("n");
  if (live! >= MOST_AGENT_KEYS) return "too_many_agent_keys";
  return (await db.prepare(`SELECT 1 FROM workspace w WHERE id = ? AND ${TAKES_NEW}`).bind(workspace).first()) ? "not_allowed" : "studio_closing";
}
