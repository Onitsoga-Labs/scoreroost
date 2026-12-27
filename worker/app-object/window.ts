import { type Board, type Row as BoardRow, read } from "./board";
import { MOST, iso, windowOf } from "./day";
import { type Entry, beats, place, plus, recount } from "./score";
import { type Store, hiddenFromAll } from "./store";
import { dropTimer, setTimer } from "./timer";
import { dropStale, isMarked, markUnusual } from "./unusual";

/**
 * Boards for the last 24 hours and the last 7 days. The table `recent` keeps what a player did in each slot of time, and a timer takes a slot out when it is too old.
 * One function makes the entry: `workOut`. Events, imports, restores, merges, hiding and the timer all end in it, so the order in which things arrive never matters.
 */

type Kept = { segment: string | null; score: number; tiebreak: number; show_json: string | null; occurred: number };

const slotOf = (board: Board, at: number) => Math.floor(at / windowOf(board.settings)!.size);
/** The first slot that counts. */
const firstSlot = (board: Board, now: number) => slotOf(board, now) - windowOf(board.settings)!.back;
/** The lowest slot of a board that has a row. Null when none has. */
const lowest = (store: Store, board: Board) => store.all<{ slot: number | null }>("SELECT min(slot) AS slot FROM recent WHERE board = ?", board.id)[0]!.slot;
/** Every slot of a board from the lowest to the highest one with a row, also what a late alarm has left. It must not go by the clock. */
function allSlots(store: Store, board: Board) {
  const [{ low, high }] = store.all<{ low: number | null; high: number | null }>("SELECT (SELECT min(slot) FROM recent WHERE board = ?1) AS low, (SELECT max(slot) FROM recent WHERE board = ?1) AS high", board.id) as [{ low: number | null; high: number | null }];
  return low === null ? "[]" : slots(low, high!);
}
/** As one value for SQL, so that a player is found by the key and no other row is read. */
const slots = (from: number, to: number) => JSON.stringify(Array.from({ length: to - from + 1 }, (_, i) => from + i));

/** In the order of the slots. A join and no `IN`, which would read each slot twice. */
const rowsIn = (store: Store, board: Board, player: number, list: string) =>
  store
    .all<Kept>("SELECT segment, score, tiebreak, show_json, occurred FROM json_each(?) AS slots CROSS JOIN recent ON board = ? AND slot = slots.value AND player = ?", list, board.id, player)
    .map((row): Entry => ({ period: "", version: null, ...row }));

/** What a player did on a board that still counts, one line for each slot. The slot after the running one is in it: a clock may be some minutes ahead. */
export const inWindow = (store: Store, board: Board, player: number, now = store.now()) => rowsIn(store, board, player, slots(firstSlot(board, now), slotOf(board, now) + 1));
/** All that we hold of a player on a board, for a copy of them. */
export const allRecent = (store: Store, board: Board, player: number) => rowsIn(store, board, player, allSlots(store, board));

/** The boards of this kind. */
export const windowBoards = (store: Store) =>
  store
    .all<BoardRow>("SELECT id, key, title, settings_json FROM board")
    .map(read)
    .filter(({ settings }) => windowOf(settings));

/** The rows of a player with more results in them, by slot. `took`: the results that are in a row now. */
function joined(board: Board, rows: Entry[], sent: Entry[], add: boolean) {
  const bySlot = new Map(rows.map((row) => [slotOf(board, row.occurred), row]));
  const took = new Set<Entry>();
  for (const entry of sent) {
    const slot = slotOf(board, entry.occurred);
    const old = bySlot.get(slot);
    const total = board.settings.mode === "total";
    // As on every board of totals: only an event and a merge add. An import and a restore bring a whole sum, which never touches one that stands.
    if (old && (total ? !add : !beats("best", entry, old))) continue;
    bySlot.set(slot, old && total ? plus(old, entry) : entry);
    took.add(entry);
  }
  return { bySlot, took };
}

/** Exact, also where parts of the sum are larger than a number can be. */
const sum = (rows: Entry[], of: "score" | "tiebreak") => rows.reduce((all, row) => all + BigInt(row[of]), 0n);
const within = (n: bigint) => Number(n > MOST ? BigInt(MOST) : n < -MOST ? BigInt(-MOST) : n);
/** Whether the rows of two players, or of one and a new result, can be added: no slot and no total goes over the most. The merge asks before its first write. */
export function fits(board: Board, rows: Entry[], more: Entry[]) {
  const all = [...joined(board, rows, more, true).bySlot.values()];
  return (["score", "tiebreak"] as const).every((of) => within(sum(all, of)) === Number(sum(all, of)) && all.every((row) => Math.abs(row[of]) <= MOST));
}

/** Whether a new result can never be the player's entry: a better one stays on the list at least as long. */
export const outdone = (store: Store, player: number, board: Board, entry: Entry) =>
  inWindow(store, board, player).some((row) => slotOf(board, row.occurred) >= slotOf(board, entry.occurred) && beats("best", row, entry));

/** Puts results on a board, each in its slot. What is too old for the board stays out. It answers what `enter` answers. */
export function putRecent(store: Store, player: number, board: Board, entries: Entry[], add: boolean): "counted" | "kept" | "total_too_large" {
  const now = store.now();
  const sent = entries.filter(({ occurred }) => slotOf(board, occurred) >= firstSlot(board, now)).map((entry) => ({ ...entry, version: null })); // A version means nothing once the newest result has left.
  if (!sent.length) return "kept";
  const rows = inWindow(store, board, player, now);
  const total = board.settings.mode === "total";
  // A player without a row can bring what somebody else could hold: a sum stops at the most in `workOut`.
  if (total && add && rows.length && !fits(board, rows, sent)) return "total_too_large";
  const { bySlot, took } = joined(board, rows, sent, add);
  for (const [slot, row] of bySlot) {
    if (rows.includes(row)) continue;
    store.all(
      `INSERT INTO recent (board, slot, player, segment, score, tiebreak, show_json, occurred) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET segment = excluded.segment, score = excluded.score, tiebreak = excluded.tiebreak, show_json = excluded.show_json, occurred = excluded.occurred`,
      board.id, slot, player, row.segment, row.score, row.tiebreak, row.show_json, row.occurred,
    );
  }
  const stands = workOut(store, player, board, [...bySlot.values()]);
  tick(store, board);
  return (total ? took.size > 0 : took.has(stands!)) ? "counted" : "kept";
}

/** Makes the entry of a player say what their rows say, and gives it back. A better result that left makes room for the next best one. Call it only inside `store.change`. */
export function workOut(store: Store, player: number, board: Board, rows = inWindow(store, board, player)): Entry | null {
  // As `enter` does: hidden.ts.
  const pool = hiddenFromAll(store, player) ? { ...board, id: -board.id } : board;
  const [old = null] = store.all<Entry>("SELECT period, segment, score, tiebreak, version, show_json, occurred FROM entry WHERE player = ? AND board = ? AND period = ''", player, pool.id);
  const entry = !rows.length
    ? null
    : board.settings.mode === "total"
      ? { ...rows.reduce(plus), score: within(sum(rows, "score")), tiebreak: within(sum(rows, "tiebreak")) }
      : rows.reduce((best, row) => (beats("best", row, best) ? row : best));
  if (entry && !(old && (Object.keys(old) as (keyof Entry)[]).every((name) => old[name] === entry[name]))) place(store, player, pool, old, entry);
  if (!entry && old) {
    store.all("DELETE FROM entry WHERE player = ? AND board = ? AND period = ''", player, pool.id);
    recount(store, pool, old, null);
  }
  // Not when it got better: the mark keeps its first day. What takes the place of a marked score can be unusual too, and no event looks at it again. Who has no open mark gets none here.
  if (old && (!entry || entry.score < old.score)) {
    if (entry && isMarked(store, player, board)) markUnusual(store, player, board, "", store.now());
    else dropStale(store, player, board);
  }
  return entry;
}

/** Sets the timer of a board to the moment when its lowest slot leaves. Every score does it, so a timer that is lost or wrong is right again. */
function tick(store: Store, board: Board) {
  const { size, back } = windowOf(board.settings)!;
  const slot = lowest(store, board);
  if (slot === null) dropTimer(store, "window", String(board.id));
  else setTimer(store, "window", String(board.id), (slot + back + 1) * size);
}

/** The work of that timer: takes up to `most` rows out that are too old, and works out the entries of their players. Says how many it took. While more is due, the timer stays due. */
export function passOut(store: Store, ref: string, now: number, most: number) {
  const [row] = store.all<BoardRow>("SELECT id, key, title, settings_json FROM board WHERE id = ?", Number(ref));
  const board = row && read(row);
  if (!board || !windowOf(board.settings)) {
    dropTimer(store, "window", ref);
    return 0;
  }
  const old = store.all<{ slot: number; player: number }>("SELECT slot, player FROM recent WHERE board = ? AND slot < ? ORDER BY slot, player LIMIT ?", board.id, firstSlot(board, now), most);
  const last = old.at(-1);
  if (last) store.all("DELETE FROM recent WHERE board = ? AND (slot, player) <= (?, ?)", board.id, last.slot, last.player);
  for (const player of new Set(old.map(({ player }) => player))) workOut(store, player, board);
  tick(store, board);
  return old.length;
}

/** Deletes the rows of a player on these boards. Their entries go apart: `removeEntries`. */
export function removeRecent(store: Store, player: number, boards: Board[]) {
  for (const board of boards) store.all("DELETE FROM recent WHERE board = ? AND player = ? AND slot IN (SELECT value FROM json_each(?))", board.id, player, allSlots(store, board));
}

/** No score on the list is older than this. It is the start of the first slot that counts, or of an older one that the alarm has not taken out yet. */
export function sinceOf(store: Store, board: Board, now: number) {
  const first = firstSlot(board, now);
  return iso(Math.min(first, lowest(store, board) ?? first) * windowOf(board.settings)!.size);
}
