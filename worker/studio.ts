import { dropAway } from "./app-object/outbox";
import { countEvent, overBudget } from "./app-object/score";
import { type Store, numberOf } from "./app-object/store";
import { appsNamed } from "./consent";
import type { Setup } from "./schemas";
import { type Room, guards, roomOf } from "./guard";

/**
 * One player in the games of one studio: a rule of one app may count an action in another app of the same workspace.
 * This is the one place where something of one app reaches another. The rule of the product is that nothing does, so all
 * of these hold, or nothing arrives:
 * - an admin of the workspace named the other app in the setup, never an event or a request of a player,
 * - the other app names the sender in `studio_from`, so that the key of one app is not enough to reach a second one,
 * - the developer's server sent the player's yes to both apps,
 * - D1 says, right before each delivery, that both apps may (`gate` below).
 * The sender hears nothing back: not even whether the other app knows the player.
 */

/** One action on its way. `player` is the developer's id, which both games use. */
export type Away = { app: string; player: string; action: string; amount: number };

/**
 * Whether an action of the app `from` may go to the app `to` now. Both exist and are live, both belong to one workspace that
 * we did not stop, and neither is a test app unless both are. "later" while one of them loads a backup, or while we take no new data.
 * Null means never: the action is dropped.
 */
export async function gate(db: D1Database, from: string, to: string) {
  const row = await db
    .prepare(
      `SELECT b.id, b.jurisdiction, ${guards("b")},
         a.status = 'restoring' OR b.status = 'restoring' OR ifnull((SELECT value FROM ops_setting WHERE name = 'intake'), 'on') = 'off' AS later
       FROM app a JOIN app b ON b.id = ?2 AND b.id <> a.id AND b.workspace = a.workspace AND (b.test_of IS NULL) = (a.test_of IS NULL)
       JOIN workspace w ON w.id = a.workspace AND w.frozen IS NULL
       WHERE a.id = ?1 AND a.status IN ('live', 'restoring') AND b.status IN ('live', 'restoring')`,
    )
    .bind(from, to)
    .first<{ id: string; jurisdiction: DurableObjectJurisdiction; guards: string; later: number }>();
  if (!row) return null;
  const { later, guards: text, ...app } = row;
  return later ? ("later" as const) : { ...app, room: roomOf(text) };
}

/** The other apps of this app's workspace among `ids`, with their names. A setup may name no other app. */
export async function studioApps(db: D1Database, app: string, ids: string[]) {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.name FROM app a JOIN app b ON b.workspace = a.workspace AND b.id <> a.id AND b.status <> 'deleting'
       WHERE a.id = ?1 AND b.id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(app, JSON.stringify(ids))
    .all<{ id: string; name: string }>();
  return new Map(results.map(({ id, name }) => [id, name]));
}

/**
 * Of these pictures, each as "<kind> <id>", the ones that this app may show: its own, and for a test app those of its live app. They count as in use from now on,
 * in the same statement, so that the cleanup cannot take one between this look and the save.
 */
export async function picturesOf(db: D1Database, app: string, ids: string[]) {
  const { results } = await db
    .prepare(
      `UPDATE picture SET unused = NULL WHERE kind <> 'logo' AND ifnull(unused, 1) > 0 AND id IN (SELECT substr(value, instr(value, ' ') + 1) FROM json_each(?2)) AND kind || ' ' || id IN (SELECT value FROM json_each(?2))
         AND app = (SELECT ifnull(test_of, id) FROM app WHERE id = ?1) RETURNING kind || ' ' || id AS named`,
    )
    .bind(app, JSON.stringify(ids))
    .all<{ named: string }>();
  return results.map(({ named }) => named);
}

/** The other apps that one could read the catalog of, as `gate` says it. Each one's own object has the last word. */
export async function neighbours(db: D1Database, app: string) {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.jurisdiction, b.name FROM app a JOIN app b ON b.workspace = a.workspace AND b.id <> a.id AND (b.test_of IS NULL) = (a.test_of IS NULL) AND b.status = 'live'
       JOIN workspace w ON w.id = a.workspace AND w.frozen IS NULL WHERE a.id = ? ORDER BY b.created, b.id`,
    )
    .bind(app)
    .all<{ id: string; jurisdiction: DurableObjectJurisdiction; name: string }>();
  return results;
}

/** Whether saving this reaches past its app: it names another one, or it replaces something saved that does. Only an owner or an admin may, because nobody else could put it back. */
export const reachesOut = (sent: Partial<Setup>, saved: { rules: { key: string; do: { app?: string }[] }[]; studio_from?: string[] }) =>
  sent.studio_from !== undefined ||
  appsNamed(sent).length > 0 ||
  appsNamed({ rules: saved.rules.filter(({ key }) => sent.complete || sent.rules?.some((rule) => rule.key === key)), studio_from: sent.complete ? saved.studio_from : [] }).length > 0;

/* ---- Inside an app's object. ---- */

/** The apps whose actions this one takes. */
export const studioFrom = (store: Store) => JSON.parse(store.all<{ studio_from: string }>("SELECT studio_from FROM meta")[0]!.studio_from) as string[];

/** Whether the developer sent this player's yes to this app. The default is no. */
export const saidYes = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND studio = 1", player).length > 0;

/** The developer's server sends the player's answer. A no takes effect at once, also for what waits. It never makes a player. */
export function setStudio(store: Store, id: string, on: boolean, now: number) {
  return store.change(now, () => {
    const player = numberOf(store, id);
    if (player === undefined) return { refused: "no_player" as const };
    // Only a change writes.
    store.all("UPDATE player SET studio = ?1 WHERE number = ?2 AND studio <> ?1", Number(on), player);
    if (!on) dropAway(store, id);
    return { studio: on };
  });
}

/**
 * An action that another app sends, after `gate` said yes. It counts as one event, against this app's own budget, and only for a player
 * that we have, with a yes. It makes no player. False means: send it again later.
 */
export function receive(store: Store, from: string, number: number, { player, action, amount }: Away, budget: Room, now: number) {
  if (!studioFrom(store).includes(from)) return true;
  // Before the player is looked at: an answer that depended on them would tell the sender whether we have them.
  if (overBudget(store, budget, now)) return false;
  const [known] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ? AND studio = 1", player);
  // The key holds the number of the message, so that the same delivery twice counts once.
  if (known) countEvent(store, { player, key: `studio:${from}:${number}`, at: now, actions: [{ name: action, amount }], from }, budget, now);
  return true;
}
