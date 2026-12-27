import { LADDER } from "../numbers";
import type { RoomResult } from "../schemas";
import { boardFor } from "./board";
import { periodOf } from "./period";
import { enter, entryOf } from "./score";
import type { Ladder } from "./parts";
import { DAY, type Store } from "./store";

/** Ratings of players from their matches. The rating is also the player's score on the board of the ladder, with twice the number of counted matches as its version, so that there is one between two matches for a reset. */

type Rated = { rating: number; games: number; period: string; disputes: number };
/** One seat of a rating that is worked out. `player` is our number, or null for somebody who was deleted since. */
type Side = { seat: number; player: number | null; party: number; place: number; rating: number; games: number };
export type Change = { seat: number; rating: number; change: number };

const rowOf = (store: Store, player: number, ladder: number) => store.all<Rated>("SELECT rating, games, period, disputes FROM rating WHERE player = ? AND ladder = ?", player, ladder)[0];
/** The rating of a player as it stands, with what a new one starts with. */
export const ratingOf = (store: Store, player: number, ladder: number) => rowOf(store, player, ladder)?.rating ?? LADDER.start;

/**
 * How far each rating moves, by Elo's rule over all pairs. `weight` says how much a match of two counts.
 * A pair that went into the line together counts nothing. For a player with some matches, one against somebody newer counts half, because that rating says little yet.
 */
export const changesOf = (sides: Side[], weight: (one: Side, other: Side) => number): Change[] =>
  sides.map((one) => {
    let sum = 0;
    for (const other of sides) {
      if (other === one || (one.party && one.party === other.party)) continue;
      const expected = 1 / (1 + 10 ** ((other.rating - one.rating) / 400));
      const came = one.place < other.place ? 1 : one.place === other.place ? 0.5 : 0;
      sum += (came - expected) * weight(one, other) * (one.games >= LADDER.first && other.games < LADDER.first ? 0.5 : 1);
    }
    const k = one.games < LADDER.first ? LADDER.fast : LADDER.slow;
    const rating = Math.max(LADDER.floor, one.rating + Math.round((k / (sides.length - 1)) * sum));
    return { seat: one.seat, rating, change: rating - one.rating };
  });

/** How much the next match of these two counts, by how many of theirs moved a rating within 24 hours. `counted` is that moment, by our clock, because a match over days ends long after they sat down. */
function again(store: Store, one: number, other: number) {
  const [{ n }] = store.all<{ n: number }>(
    "SELECT count(*) AS n FROM room_seat a CROSS JOIN room_seat b ON b.player = ? AND b.room = a.room WHERE a.player = ? AND a.counted > ? AND b.counted > 0",
    other,
    one,
    Date.now() - DAY,
  ) as [{ n: number }];
  return braked(n);
}
const braked = (times: number) => (times + 1 >= LADDER.none ? 0 : times + 1 >= LADDER.half ? 0.5 : 1);

/** Halfway back to the start when the board began a new period since the last match. It happens with the next match, so no job writes a row for each player. */
const fresh = (row: Rated | undefined, period: string | null): Rated =>
  !row ? { rating: LADDER.start, games: 0, period: period ?? "", disputes: 0 } : period === null || row.period === period ? row : { ...row, period, rating: Math.round(LADDER.start + (row.rating - LADDER.start) / 2) };

const put = (store: Store, player: number, ladder: number, { rating, games, period, disputes }: Rated) =>
  store.all(
    `INSERT INTO rating (player, ladder, rating, games, period, disputes, at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET rating = excluded.rating, games = excluded.games, period = excluded.period, disputes = excluded.disputes, at = excluded.at`,
    player, ladder, rating, games, period, disputes, store.now(),
  );

/** A rating on the board of its ladder. A board that takes nothing at this moment leaves the rating as it is. */
function show(store: Store, player: number, ladder: Ladder, { rating, games, period }: Rated, now: number, reset = false) {
  const board = boardFor(store, ladder.board);
  if (board && !board.settings.archived && periodOf(board.settings, undefined, now) === period) enter(store, player, board, entryOf(board.settings, { score: rating, version: games * 2 + Number(reset) }, period, undefined, now), true);
}
const periodNow = (store: Store, ladder: Ladder, now: number) => {
  const board = boardFor(store, ladder.board);
  return board && periodOf(board.settings, undefined, now);
};

/** Who sat where, for a result. `writes` is false for a player whom the developer only keeps: they are an opponent, and nothing about them is written. */
export type Seated = { seat: number; player: number; party: number; writes: boolean };
/** The side of what a player left behind: stand-ins.ts. It has a rating of its own, and `times` says how often the two met within 24 hours. `moved` hears the new rating. */
export type StandsIn = { seat: number; rating: number; games: number; times: number; moved: (rating: number) => void };
/** Moves the ratings of a match. A player who was deleted counts as one with the rating of the start. Call it only inside `store.change`. */
export function rate(store: Store, ladder: Ladder, room: string, seated: Seated[], result: RoomResult, now: number, stands?: StandsIn): Change[] {
  const period = periodNow(store, ladder, now);
  const rows = new Map<number, Rated>();
  const sides = result.map(({ seat, place }): Side => {
    const who = seated.find((one) => one.seat === seat);
    if (seat === stands?.seat) return { seat, player: null, party: 0, place, rating: stands.rating, games: stands.games };
    if (!who) return { seat, player: null, party: 0, place, rating: LADDER.start, games: LADDER.first };
    const row = fresh(rowOf(store, who.player, ladder.id), period);
    rows.set(seat, row);
    return { seat, player: who.player, party: who.party, place, rating: row.rating, games: row.games };
  });
  if (sides.length < 2) return [];
  const known = new Map<string, number>();
  const weight = (one: Side, other: Side) => {
    if (stands && (one.seat === stands.seat || other.seat === stands.seat)) return braked(stands.times);
    if (one.player === null || other.player === null) return 1;
    const pair = `${Math.min(one.seat, other.seat)} ${Math.max(one.seat, other.seat)}`;
    if (!known.has(pair)) known.set(pair, again(store, one.player, other.player));
    return known.get(pair)!;
  };
  const all = changesOf(sides, weight);
  if (stands) stands.moved(all.find(({ seat }) => seat === stands.seat)!.rating);
  const changes = all.filter(({ seat }) => seated.some((one) => one.seat === seat && one.writes));
  for (const { seat, rating } of changes) {
    const { player } = seated.find((one) => one.seat === seat)!;
    const row = rows.get(seat)!;
    const next = { ...row, rating, games: row.games + 1, disputes: Math.max(0, row.disputes - 1) };
    put(store, player, ladder.id, next);
    show(store, player, ladder, next, now);
  }
  store.all("UPDATE room_seat SET counted = ? WHERE room = ? AND seat >= 0", Date.now(), room);
  return changes;
}

/** One more dispute for each of these players. It is a number for the developer, and nothing follows from it by itself. */
export function dispute(store: Store, ladder: Ladder, players: number[], now: number) {
  const period = periodNow(store, ladder, now);
  for (const player of players) {
    const row = rowOf(store, player, ladder.id) ?? fresh(undefined, period);
    put(store, player, ladder.id, { ...row, disputes: row.disputes + 1 });
  }
}

/** A person sets a rating back to the start. The number of matches stays. False: there is none. */
export function resetRating(store: Store, player: number, ladder: Ladder, now: number) {
  const row = rowOf(store, player, ladder.id);
  if (!row) return false;
  const next = { ...row, rating: LADDER.start, disputes: 0, period: periodNow(store, ladder, now) ?? row.period };
  put(store, player, ladder.id, next);
  if (row.games) show(store, player, ladder, next, now, true);
  return true;
}
