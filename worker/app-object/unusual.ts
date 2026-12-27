import { UNUSUAL } from "../numbers";
import { type Board, boardFor } from "./board";
import { MINUTE, iso } from "./day";
import { stored } from "./schema";
import type { Refusal } from "./score";
import { type Store, numberOf } from "./store";
import { placedIn } from "./view";

/**
 * Scores that lie far from what is usual on a board, marked for a person to look at. A mark refuses nothing and hides nothing.
 * Only the developer sees it: it is in no public answer, no answer to a game, no webhook, no log and no copy of ours. An agent hears how many there are.
 */

/** What is usual in one period: the middle, and how far from it the good scores lie. With `log` all of it is on logarithms. */
export type Usual = { middle: number; spread: number; log: boolean };
/** How long it stands in memory, so that not every event reads the tally. */
const KEPT = 10 * MINUTE;

/** A time, from its stored form, on a logarithm. Nobody can be faster than nothing, so 0 and less are half of the smallest one. */
const log = (score: number) => -Math.log(Math.max(-score, 0.5));

/**
 * From the counts of a tally, the worst score first, in the stored form where more is better. Null with too few entries.
 * It goes by the median and the 90th percentile, which a few cheats do not move. When more than one in ten cheats, it finds none of them.
 */
export function usualIn(steps: { step: number; count: number }[], order: "high" | "low"): Usual | null {
  const all = steps.reduce((sum, { count }) => sum + count, 0);
  if (all < UNUSUAL.entries) return null;
  const at = (share: number) => {
    let left = Math.ceil(all * share);
    return steps.find(({ count }) => (left -= count) <= 0)!.step;
  };
  const [middle, far] = [at(0.5), at(0.9)];
  // A time cannot go below 0, so plain distances would never mark one. The two marks are above 0, and not each entry: a single faked 0 must not change the scale.
  // As below, one step better than the middle is never further than usual: 1 try where most need 2.
  if (order === "low" && far < 0) return { middle: log(middle), spread: Math.max(log(far) - log(middle), Math.log(1.1), log(middle + 1) - log(middle)), log: true };
  return { middle, spread: Math.max(far - middle, Math.abs(middle) / 10, 1), log: false };
}
/** How many times further out than usual a score lies on the good side. */
export const timesOut = ({ middle, spread, log: logs }: Usual, score: number) => ((logs ? log(score) : score) - middle) / spread;

/** What is usual on a board in a period, or in the one before while this one has too few entries. */
function usualFor(store: Store, { id, settings: { order } }: Board, period: string, now: number) {
  const key = `${id} ${period}`; // A save of the board forgets it: board.ts.
  const known = store.usual.get(key);
  if (known && now >= known.at && now < known.at + KEPT) return known.is;
  const read = (of: string) => usualIn(store.all<{ step: number; count: number }>("SELECT step, count FROM tally WHERE board = ? AND period = ? AND segment = '' ORDER BY step", id, of), order);
  let is = read(period);
  if (!is) {
    const last = store.all<{ period: string | null }>("SELECT max(period) AS period FROM tally WHERE board = ? AND period < ?", id, period)[0]!.period;
    is = last === null ? null : read(last);
  }
  // Too few in both is not kept: it costs few rows, and the next entry can be the one that is enough.
  if (!is) return null;
  if (store.usual.size >= 200) store.usual.clear();
  store.usual.set(key, { at: now, is });
  return is;
}

type Mark = { period: string; score: number; tenths: number; at: number; fine: number };

/**
 * Looks at the entry that an event just put on a board, and says whether it is marked. Without the setting it asks the database nothing. Call it only inside `store.change`.
 * A player has one mark on a board: the one that is furthest out. One that a person called fine stands for all scores up to it.
 */
export function markUnusual(store: Store, player: number, board: Board, period: string, now: number): boolean {
  const { unusual, mode, one_period } = board.settings;
  if (!unusual) return false;
  // On a board of totals this is the total. Of a player who is hidden from everyone there is none here: their entries are in the pool below 0.
  const [entry] = store.all<{ score: number }>("SELECT score FROM entry WHERE player = ? AND board = ? AND period = ?", player, board.id, period);
  if (!entry) return false;
  const { score } = entry;
  const usual = usualFor(store, board, period, now);
  const [old] = store.all<Mark>("SELECT period, score, tenths, at, fine FROM unusual WHERE board = ? AND player = ?", board.id, player);
  const replaced = old && (one_period || old.period === period); // The entry that was marked is the one that this event changed.
  const open = replaced && !old.fine;
  // Too few entries to say what is usual. A mark stays on an entry that only got better, or its player could clear it with one more score. A lower one that takes its place, on a board whose old scores leave, loses the mark then: nothing says that it is odd.
  const tenths = usual ? Math.min(1e9, Math.floor(timesOut(usual, score) * 10 + 1e-6)) : open && score >= old.score ? old.tenths : 0;
  if (tenths < 10 * unusual) {
    if (open) store.all("DELETE FROM unusual WHERE board = ? AND player = ?", board.id, player);
    return false;
  }
  // A total rises with every event, so a new one is news only when it went as far again.
  if (old?.fine && (score <= old.score || (mode === "total" && tenths < old.tenths + 10 * unusual))) return false;
  if (old && !old.fine && (replaced ? old.period === period && old.score === score : old.tenths >= tenths)) return true;
  if (!old || old.fine) {
    const others = store.all<{ player: number; tenths: number }>("SELECT player, tenths FROM unusual WHERE board = ? AND fine = 0 ORDER BY tenths, at DESC", board.id);
    if (others.length >= UNUSUAL.open) {
      if (others[0]!.tenths >= tenths) return true;
      store.all("DELETE FROM unusual WHERE board = ? AND player = ?", board.id, others[0]!.player);
    }
  }
  // The mark of an entry keeps its first day, or one on a total would never end.
  store.all("INSERT OR REPLACE INTO unusual (board, player, period, score, tenths, at) VALUES (?, ?, ?, ?, ?, ?)", board.id, player, period, score, tenths, open ? old.at : now);
  return true;
}

/** The marks of a player go with their entries: all, or the one of this board and period. */
export function dropMarks(store: Store, player: number, only?: { board: number; period: string }) {
  if (only) store.all("DELETE FROM unusual WHERE board = ? AND player = ? AND period = ?", only.board, player, only.period);
  else store.all("DELETE FROM unusual WHERE board IN (SELECT id FROM board) AND player = ?", player); // By the key, which starts with the board.
}

/** Whether a mark of the player on this board waits for a person. Without the setting it asks the database nothing. */
export const isMarked = (store: Store, player: number, { id, settings: { unusual } }: Board) =>
  !!unusual && store.all("SELECT 1 FROM unusual WHERE board = ? AND player = ? AND fine = 0", id, player).length > 0;

/** An import and a merge mark nobody. So where one of them replaced a marked entry, its open mark goes. A total that rose is still the marked one. */
export function dropStale(store: Store, player: number, { id, settings: { unusual, mode } }: Board) {
  if (!unusual) return;
  store.all(
    `DELETE FROM unusual WHERE board = ?1 AND player = ?2 AND fine = 0
       AND NOT EXISTS (SELECT 1 FROM entry WHERE entry.player = ?2 AND entry.board = ?1 AND entry.period = unusual.period AND entry.score ${mode === "total" ? ">=" : "="} unusual.score)`,
    id,
    player,
  );
}

/** The marks of a guest go to the player who took their entries, where the marked entry is the one that stands now. Before the guest is removed. */
export function moveMarks(store: Store, guest: number, player: number) {
  const of = (number: number) => store.all<Mark & { board: number }>("SELECT board, period, score, tenths, at, fine FROM unusual WHERE board IN (SELECT id FROM board) AND player = ?", number);
  const theirs = of(guest);
  if (!theirs.length) return;
  const mine = new Map(of(player).map((mark) => [mark.board, mark]));
  for (const mark of theirs) {
    const [entry] = store.all<{ score: number }>("SELECT score FROM entry WHERE player = ? AND board = ? AND period = ?", player, mark.board, mark.period);
    // A total has both in it now, so it is higher than the marked one. Any other entry above it is the player's own.
    const total = !!entry && store.all("SELECT 1 FROM board WHERE id = ? AND settings_json ->> 'mode' = 'total'", mark.board).length > 0;
    if (!entry || (total ? entry.score < mark.score : entry.score !== mark.score)) continue;
    const own = mine.get(mark.board);
    const wins = !own || (own.period === mark.period && !total ? mark.score > own.score : !mark.fine && (own.fine ? mark.score > own.score : mark.tenths > own.tenths));
    if (wins) store.all("UPDATE OR REPLACE unusual SET player = ?, score = ? WHERE board = ? AND player = ?", player, entry.score, mark.board, guest);
  }
}

/** The marks of a board that nobody has looked at, the furthest out first, each with the player's entry as it stands now. `hidden` can be the player's own wish, so the developer's mark is there too. */
export function listUnusual(store: Store, board: Board) {
  const marks = store.all<{ player: string; period: string; tenths: number; at: number; by_you: number }>(
    "SELECT external_id AS player, period, tenths, at, hidden_dev AS by_you FROM unusual JOIN player ON player.number = unusual.player WHERE board = ? AND fine = 0 ORDER BY tenths DESC, at",
    board.id,
  );
  const lines = new Map(
    [...new Set(marks.map(({ period }) => period))].map((period) => [period, new Map(placedIn(store, board, period, marks.filter((mark) => mark.period === period).map(({ player }) => player)).map((line) => [line.player, line]))]),
  );
  return marks.flatMap(({ player, period, tenths, at, by_you }) => {
    const line = lines.get(period)!.get(player);
    return line ? [{ ...line, ...(by_you && { hidden_by_you: "public" as const }), times: tenths / 10, at: iso(at) }] : [];
  });
}

/** How many of them each board has, by its key. Boards without one are left out. */
export const countUnusual = (store: Store): Record<string, number> =>
  Object.fromEntries(store.all<{ key: string; n: number }>("SELECT key, count(*) AS n FROM unusual JOIN board ON board.id = unusual.board WHERE fine = 0 GROUP BY board.id").map(({ key, n }) => [key, n]));

/** A person looked, and the score is fine. It holds until the mark would have ended: a notice says 30 days at the latest. */
export function markFine(store: Store, id: string, key: string, period: string, now: number): Refusal | { fine: boolean } {
  const board = boardFor(store, key);
  if (!board) return { refused: "unknown_board", board: key };
  const player = numberOf(store, id);
  if (player === undefined) return { refused: "no_player" };
  return store.change(now, () => ({ fine: store.all("UPDATE unusual SET fine = 1 WHERE board = ? AND player = ? AND period = ? AND fine = 0 RETURNING 1", board.id, player, period).length > 0 }));
}

/** For the copy of one player's data. */
export const marksOf = (store: Store, player: number) =>
  store
    .all<Mark & { key: string }>("SELECT key, period, score, tenths, fine, at FROM board CROSS JOIN unusual ON unusual.board = board.id AND player = ? ORDER BY board.id", player)
    .map(({ key, period, score, tenths, fine, at }) => ({ board: key, period: period || null, score: stored(boardFor(store, key)!.settings.order, score), times: tenths / 10, at: iso(at), ...(fine && { fine: true as const }) }));
