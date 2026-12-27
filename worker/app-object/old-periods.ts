import { type Board, type Row, read } from "./board";
import { staysFrom } from "./period";
import { type Entry, uncount } from "./score";
import type { Store } from "./store";
import { heldSince } from "./timer";

/**
 * Deletes the old periods of the boards with `keep_periods`, `size` rows at most, and says how many went. Call it only inside `store.change`.
 * The worst entries go first, so that the places of those that are left are right after each piece.
 */
export function dropOldPeriods(store: Store, now: number, size: number) {
  if (heldSince(store) !== undefined) return 0; // Half of a copy is loaded, and nobody knows yet which prizes are still due.
  let left = size;
  for (const board of store.all<Row>("SELECT id, key, title, settings_json FROM board ORDER BY id").map(read)) {
    const first = staysFrom(board.settings, now);
    if (first === null) continue;
    const waits = waiting(store, board);
    // The oldest first. What waits stays, and does not hold up the others.
    const old = (table: "tally" | "team_score", id: number) => {
      for (let at = ""; ; ) {
        const { period } = store.all<{ period: string | null }>(`SELECT min(period) AS period FROM ${table} WHERE board = ? AND period > ? AND period < ?`, id, at, first)[0]!;
        if (period === null || !waits.has(period)) return period;
        at = period;
      }
    };
    // Below 0 are the players who are hidden from everyone: hidden.ts.
    for (const id of [board.id, -board.id]) {
      for (let period = old("tally", id); period !== null && left > 0; period = old("tally", id)) left -= dropEntries(store, { ...board, id }, period, left);
    }
    // After the parts of their players, or a team would lose places while they go.
    for (let period = old("team_score", board.id); period !== null && left > 0; period = old("team_score", board.id)) {
      left -= store.all("DELETE FROM team_score WHERE (team, board, period) IN (SELECT team, board, period FROM team_score WHERE board = ? AND period = ? ORDER BY score, team DESC LIMIT ?) RETURNING 1", board.id, period, left).length;
    }
    if (left <= 0) break;
  }
  return size - left;
}

/**
 * The periods of a board that something still needs: a prize or the news that is due, that news while a webhook has not taken it, and a score that waits for a yes.
 * `kind <> 'studio'` says nothing new, but SQLite uses the index `outbox_next` only with it, and reads every message of the last week without.
 */
const waiting = (store: Store, { id, key }: Board) =>
  new Set(
    store
      .all<{ period: string }>(
        `SELECT substr(ref, instr(ref, ':') + 1) AS period FROM timer WHERE kind IN ('period', 'prize') AND ref GLOB ?1
         UNION SELECT period FROM waiting_score WHERE board = ?2
         UNION SELECT body ->> '$.data.period' FROM outbox WHERE kind = 'period.closed' AND due IS NOT NULL AND kind <> 'studio' AND body ->> '$.data.board' = ?3`,
        `${id}:*`,
        id,
        key,
      )
      .map(({ period }) => period),
  );

/** The worst entries of one period, with all that hangs on them. */
export function dropEntries(store: Store, board: Board, period: string, most: number) {
  const entries = store.all<Pick<Entry, "period" | "segment" | "score" | "tiebreak"> & { player: number }>(
    "SELECT player, period, segment, score, tiebreak FROM entry WHERE board = ? AND period = ? ORDER BY score, tiebreak, player DESC LIMIT ?",
    board.id,
    period,
    most,
  );
  const players = JSON.stringify(entries.map(({ player }) => player));
  store.all("DELETE FROM entry WHERE (player, board, period) IN (SELECT value, ?, ? FROM json_each(?))", board.id, period, players);
  uncount(store, board, entries);
  store.all("DELETE FROM unusual WHERE board = ? AND period = ?", Math.abs(board.id), period);
  // Whoever gave something to a team has an entry on the same board.
  if (board.settings.teams) store.all("DELETE FROM team_part WHERE player IN (SELECT value FROM json_each(?)) AND board = ? AND period = ?", players, board.id, period);
  return entries.length;
}
