import { boardFor } from "./board";
import { removeLeagues } from "./league";
import { dropBonds } from "./friends";
import { queue, removeMessages } from "./outbox";
import { type Entry, type Refusal, overBudget, recount } from "./score";
import { removeProgress } from "./progress";
import { dropSaves } from "./saves";
import { leaveRooms, leaving, ticketSince } from "./module-rooms";
import { lives } from "./parts";
import { marksLeft } from "./purchases";
import { countCall, emptyLines } from "./log";
import { rowsOf } from "./sign-ins";
import { forgetSteam } from "./steam";
import type { Store } from "./store";
import { removeParts, takeSeat } from "./team";
import { dropMarks } from "./unusual";
import { dropProofs } from "./waiting";
import { removeRecent, windowBoards } from "./window";
import type { Room } from "../guard";

/** `sign_ins`: the ids of the sign-ins that were joined to the player. `purchase_marks`: how many marks of purchases stay without them. `in_rooms`: a module room has to hear of it. */
type Erased = { deleted: boolean; hash: string; studio?: true; sign_ins?: string[]; purchase_marks?: number; in_rooms?: true };
/**
 * Removes a player and every row about them. A hash of the id stays on the deleted list, so that a late event cannot bring them back.
 * A player whose first event is newer than the deletion stays: they came back after it. The caller must hear that, or a wrong clock would hide a deletion that did nothing.
 * The list gets its line also then, so that nothing from before the deletion can still arrive.
 * The budget never stops the deletion of a player that we have. Every other one asks for room, and one that the list has already writes nothing.
 * An id without a player can still have a ticket for a module room, and counts as one that we have. The same call again says once more to these rooms what they did not hear yet.
 * `counts`: whose part of the day it is. A guest who leaves by themself costs the developer's server nothing of its own.
 */
export function erase(store: Store, id: string, at: number, budget: Room, now: number, counts: "events" | "open_calls" = "events"): Refusal | (Refusal & { hash: string }) | Erased {
  const hash = store.hash(id);
  const [player] = store.all<{ number: number; created: number; studio: number }>("SELECT number, created, studio FROM player WHERE external_id = ?", id);
  const since = player ? player.created : ticketSince(store, id);
  const newer = since !== null && since > at;
  const waits = !player && leaving(store, id).length > 0;
  const has = !!player || since !== null || waits;
  if (!has || newer || waits) {
    const known = store.all("SELECT 1 FROM deleted WHERE hash = ? AND at >= ?", hash, at).length > 0;
    if (known && waits) store.change(now, () => leaveRooms(store, id, at));
    if (known) return newer ? { refused: "newer_player", hash } : { deleted: waits, hash, ...(waits && { in_rooms: true as const }) };
    const over = waits ? null : overBudget(store, budget, now);
    if (over) return over;
  }
  const run = () => {
    const said = decide();
    if (counts === "events") countCall(store, { call: "delete" }, now, said); // Without the player, who is gone.
    return said;
  };
  const decide = (): (Refusal & { hash: string }) | Erased => {
    listDeleted(store, hash, at, now);
    if (newer) return { refused: "newer_player", hash };
    // Read before the rows go: in another game the same person can be a player under each of these ids.
    const signIns = player ? rowsOf(store, player.number).map((one) => one.id) : [];
    const marks = player ? marksLeft(store, player.number) : 0;
    if (player) remove(store, [{ number: player.number, id }]);
    else leaveRooms(store, id, at);
    if (player) tellDeleted(store, id, counts === "events" ? "developer" : "player", player.studio === 1, now, signIns);
    // `studio` tells the developer's server to delete them in the other games too: we delete in this app only.
    return { deleted: has, hash, ...(player?.studio ? { studio: true as const } : {}), ...(signIns.length > 0 && { sign_ins: signIns }), ...(marks > 0 && { purchase_marks: marks }), ...(leaving(store, id).length > 0 && { in_rooms: true as const }) };
  };
  return store.change(now, run, counts === "events" ? undefined : counts);
}

/**
 * Tells the developer's server that a player is gone, so that it can delete what it has too. After `remove`, which takes every other message about them.
 * It is the one thing that still names them, and it ends as every message does. Not after a merge, which the developer asked for, nor after `removeGuests`: thousands can go there at once.
 */
export const tellDeleted = (store: Store, player: string, cause: "developer" | "player" | "inactive" | "steam", studio: boolean, now: number, signIns: string[] = []) =>
  queue(store, "player.deleted", { player, cause, ...(studio && { studio: true }), ...(signIns.length > 0 && { sign_ins: signIns }), occurred_at: new Date(now).toISOString() }, now);

/** Nothing of this id from before `at` comes back. A line that says so already is not written again. */
export function listDeleted(store: Store, hash: string, at: number, now: number) {
  store.all("INSERT INTO deleted (hash, at, received) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, received = excluded.received WHERE excluded.at > at", hash, at, now);
}

/**
 * The tables that say whether a player has anything that is worth keeping. A feature that gives a player something adds its table here.
 * Two questions go by it: may a guest that the game made go early (clean.ts), and may an account take a guest in (signed-in.ts).
 */
export const HOLDS = ["entry", "balance", "streak", "progress", "counter", "rank", "feedback", "save", "bond", "waiting_score", "owned", "purchase", "rating", "cup_player", "creation", "creation_mark", "stand_in"];
/** A gift in the inbox that nobody took is worth keeping too. The rest of an inbox is not, or a welcome text would keep every empty guest. */
const HAS_OPEN_GIFT = "EXISTS (SELECT 1 FROM inbox WHERE inbox.player = player.number AND gift_json IS NOT NULL AND taken IS NULL)";
/** The same as SQL, about the row of `player` in the statement around it. */
const has = (tables: string[]) => `(${tables.map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE ${table}.player = player.number)`).join(" OR ")} OR ${HAS_OPEN_GIFT})`;
export const HAS_ANYTHING = has(HOLDS);
export const HAS_MORE_THAN_FEEDBACK = has(HOLDS.filter((table) => table !== "feedback"));
/** A block goes along with a guest in any case, so an account that has only blocks is still empty for one: signed-in.ts. */
export const HAS_MORE_THAN_BLOCKS = `(${has(HOLDS.filter((table) => table !== "bond"))} OR EXISTS (SELECT 1 FROM bond WHERE bond.player = player.number AND kind <> 'block'))`;
export const HAS_MORE_THAN_SAVES = has(HOLDS.filter((table) => table !== "save"));
export const hasAnything = (store: Store, number: number, what = HAS_ANYTHING) => store.all(`SELECT 1 FROM player WHERE number = ? AND ${what}`, number).length > 0;

/** Every row about these players, in every table. A new table with player data joins this list, or `remove` of its part: parts.ts. `renamed`: no message names them any more, and to look for one reads all that have a list. */
export function remove(store: Store, players: { number: number; id: string }[], renamed = false) {
  if (!players.length) return;
  const moving = windowBoards(store);
  for (const { number, id } of players) {
    forgetSteam(store, number); // What Steam has of them waits to be taken off.
    removeEntries(store, number);
    removeRecent(store, number, moving);
    removeProgress(store, number); // Streaks, points and goals.
    removeLeagues(store, number);
    removeParts(store, number); // Their share of each team's score.
    takeSeat(store, number, store.now());
    store.all("DELETE FROM run WHERE player = ?", number);
    store.all("DELETE FROM move_code WHERE player = ?", number);
    dropBonds(store, number); // On both sides, and their code.
    store.all("DELETE FROM feedback WHERE player = ?", number);
    dropSaves(store, number);
    dropProofs(store, number);
    store.all("DELETE FROM passkey WHERE player = ?", number);
    store.all("DELETE FROM joined_sign_in WHERE player = ?", number);
    store.all("DELETE FROM merged WHERE player = ?", number); // Where others went who were merged into them.
    store.all("DELETE FROM passkey_ask WHERE player = ?", number);
    store.all("DELETE FROM event_key WHERE player = ?", number);
    emptyLines(store, id);
    for (const life of lives()) life.remove?.(store, number, store.now()); // While the row of the player is there.
    store.all("DELETE FROM name_check WHERE team = 0 AND number = ?", number);
    store.leave(store.all<{ handle: string }>("DELETE FROM player WHERE number = ? RETURNING handle", number)); // An open connection ends with them.
  }
  if (!renamed) removeMessages(store, players.map(({ id }) => id));
}

/** Takes a player's entries off the boards, or only the one on this board and period. Says how many it was. What `recent` has of them stays: `removeRecent`. */
export function removeEntries(store: Store, number: number, only?: { board: number; period: string }) {
  // A hidden player's entries are in the pool below 0, with its own counts: hidden.ts.
  const where = only ? "AND abs(entry.board) = ? AND period = ?" : "";
  const values = [number, ...(only ? [only.board, only.period] : [])];
  const entries = store.all<Entry & { key: string; pool: number }>(
    `SELECT key, entry.board AS pool, period, segment, score, tiebreak, version, show_json, occurred FROM entry JOIN board ON board.id = abs(entry.board) WHERE player = ? ${where}`,
    ...values,
  );
  for (const entry of entries) recount(store, { ...boardFor(store, entry.key)!, id: entry.pool }, entry, null);
  store.all(`DELETE FROM entry WHERE player = ? ${where}`, ...values);
  dropMarks(store, number, only);
  return entries.length;
}
