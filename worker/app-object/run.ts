import { randomBytes } from "node:crypto";
import type { Reason } from "../reasons";
import { type Board, boardFor } from "./board";
import { playerFor, whyNone } from "./player";
import { type Refusal, overBudget } from "./score";
import { DAY, type Store } from "./store";
import type { Room } from "../guard";

/**
 * Fair play on one board: `least`, `most` and run codes. All of it is off until the developer turns it on.
 * A run code is asked for when a player starts, and comes back with the score. We keep its hash only.
 */

/** No id of a player has a space, so a code never has the hash of one. */
const hashOf = (store: Store, run: string) => store.hash(`run ${run}`);

/** A code for one player and one board. It may be their first sign of life, so it makes the player. It does not count as an event. */
export function startRun(store: Store, { player: id, board: key }: { player: string; board: string }, budget: Room, now: number): Refusal | { run: string } {
  return (
    overBudget(store, budget, now) ??
    store.change(now, (): Refusal | { run: string } => {
      const board = boardFor(store, key);
      if (!board) return { refused: "unknown_board", board: key };
      if (board.settings.archived) return { refused: "archived", board: key };
      const player = playerFor(store, id, now);
      if (player === null) return { refused: whyNone(store, id) };
      return { run: newRun(store, player, board.id, now) };
    })
  );
}

/** Makes a run code and keeps its hash. `used` is 0 for a run of a guest made by the game, so that the next one finds it: made.ts. */
export function newRun(store: Store, player: number, board: number, now: number, used: 0 | null = null) {
  const run = randomBytes(18).toString("base64url");
  store.all("INSERT INTO run (hash, player, board, started, used) VALUES (?, ?, ?, ?, ?)", hashOf(store, run), player, board, now, used);
  return run;
}

/**
 * Why this board does not take a score, or null. The code of a score that the board takes is used up.
 * So call it only inside `store.change`, after everything that can refuse the whole event.
 */
export function unfair(store: Store, player: number, { id, settings }: Board, { score, run }: { score: number; run?: string }, at: number, now: number): Reason | null {
  const { least, most, run_code, least_seconds, most_each_second } = settings;
  if ((least != null && score < least) || (most != null && score > most)) return "out_of_range";
  if (!run_code) return null;
  if (run === undefined) return "run_missing";
  const hash = hashOf(store, run);
  const [found] = store.all<{ started: number }>("SELECT started FROM run WHERE hash = ? AND player = ? AND board = ? AND used IS NOT 1 AND started > ?", hash, player, id, now - DAY);
  if (!found) return "run_used";
  const seconds = (at - found.started) / 1000;
  if ((least_seconds != null && seconds < least_seconds) || (most_each_second != null && score > most_each_second * Math.max(0, seconds))) return "too_fast";
  store.all("UPDATE run SET used = 1 WHERE hash = ?", hash);
  return null;
}
