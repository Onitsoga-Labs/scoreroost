import { type SegmentInput, type Side, type SignedInBy, sidesOf } from "../schemas";
import { counterAt } from "./counter";
import { countOut, countSeen } from "./experiment";
import { levelOf } from "./level";
import { holds } from "./custom";
import { passed } from "./goal";
import { tierIn } from "./league";
import { type Refusal, overBudget } from "./score";
import { type Rules, rulesOf, segmentInWords } from "./setup";
import { HOUR } from "./day";
import { DAY, type Store, iso } from "./store";
import { ON_SOURCE, asked } from "./sources";
import { rowIn, standingOf } from "./streak";
import { only } from "./ways";
import type { Room } from "../guard";
import { LADDER } from "../numbers";

/**
 * Player segments: a group of players by a condition, such as more than 100 coins and 14 days away. A segment of a board is something else.
 * Who is in one is worked out when it is asked, and never stored. Only the last size is. A player who said no (`no_segments`), or whom the developer only keeps, is in none, for every use.
 * One player and a piece of many go through the same code, so a rule, a value of live config, a size and a list cannot disagree.
 */

export type Segment = SegmentInput & { id: number };
type Player = { number: number; player: string; created: number; last_day: string | null; guest: number; provider: string | null; no_segments: number; restricted: number | null };
const PLAYER = "number, external_id AS player, created, last_day, guest, provider, no_segments, restricted";

/** So many players are looked at in one call. Events get in between two of them. */
export const PIECE = 5000;

const dayOf = (time: number) => Math.floor(time / DAY);
const since = (time: number, now: number) => Math.max(0, dayOf(now) - dayOf(time));

type Tables = {
  counter: { value: number; at: number };
  balance: { amount: number };
  streak: { base_json: string | null; days_json: string };
  progress: { level: number; period: string | null };
  rank: { tier: number };
  rating: { rating: number };
};
/** The column that names the thing, and the others that we need. Each of these tables has the player first in its key, so a range of players reads only their rows. */
const COLUMNS: Record<keyof Tables, [of: string, more: string]> = {
  counter: ["counter", "value, at"],
  balance: ["rule", "amount"],
  streak: ["rule", "base_json, days_json"],
  progress: ["rule", "level, period"],
  rank: ["league", "tier"],
  rating: ["ladder", "rating"],
};

/** For the players from `first` to `last`: each name of the conditions as a function of the player. A table is read once, and only when a name needs it. */
function valuesFor(store: Store, setup: Rules, names: Set<string>, first: number, last: number, now: number) {
  const read: { [table in keyof Tables]?: { ids: Set<number>; rows?: Map<string, Tables[table]> } } = {};
  const rowsOf = <Table extends keyof Tables>(table: Table, id: number) => {
    const wanted = (read[table] ??= { ids: new Set() }) as { ids: Set<number>; rows?: Map<string, Tables[Table]> };
    wanted.ids.add(id);
    // Not before the first player is asked about: by then every name has said what it needs.
    return ({ number }: Player) => {
      wanted.rows ??= load(store, table, wanted.ids, first, last);
      return wanted.rows.get(`${id} ${number}`);
    };
  };
  const one = (name: string): ((player: Player) => number) => {
    if (name === "player.days_known") return ({ created }) => since(created, now);
    if (name === "player.days_away") return ({ created, last_day }) => since(last_day === null ? created : Date.parse(last_day), now);
    if (name === "player.guest") return ({ guest }) => guest;
    const [kind, key] = name.split(".") as [string, string];
    const named = <Item extends { key: string }>(list: Item[]) => list.find((item) => item.key === key)!;
    if (kind === "counter") {
      const counter = named(setup.counters);
      const row = rowsOf("counter", counter.id);
      return (player) => counterAt(counter, row(player), now);
    }
    if (kind === "balance" || kind === "level") {
      const currency = named(setup.currencies);
      const row = rowsOf("balance", currency.id);
      const amount = (player: Player) => row(player)?.amount ?? 0;
      return kind === "balance" ? amount : (player) => levelOf(currency.levels, amount(player)).level!;
    }
    if (kind === "streak") {
      const streak = named(setup.streaks);
      const row = rowsOf("streak", streak.id);
      return (player) => standingOf(streak, rowIn(row(player)), now, 0).run; // By UTC: we keep no offset of a player.
    }
    if (kind === "tier") {
      const league = named(setup.leagues);
      const row = rowsOf("rank", league.id);
      return (player) => tierIn(league, row(player)?.tier);
    }
    if (kind === "rating") {
      const row = rowsOf("rating", named(setup.ladders).id);
      return (player) => row(player)?.rating ?? LADDER.start;
    }
    const goal = named(setup.goals);
    const row = rowsOf("progress", goal.id);
    return (player) => {
      const has = row(player);
      return has && !passed(goal, has.period, now) ? has.level : 0;
    };
  };
  return new Map([...names].map((name) => [name, one(name)]));
}

function load<Table extends keyof Tables>(store: Store, table: Table, ids: Set<number>, first: number, last: number) {
  const [of, more] = COLUMNS[table];
  const rows = store.all<{ of: number; player: number }>(
    `SELECT player, ${of} AS "of", ${more} FROM ${table} WHERE player BETWEEN ? AND ? AND ${of} IN (SELECT value FROM json_each(?))`,
    first,
    last,
    JSON.stringify([...ids]),
  );
  return new Map(rows.map((row) => [`${row.of} ${row.player}`, row as unknown as Tables[Table]]));
}

/** For each of the segments, who of these players is in it. The players come in the order of their numbers. One that is off has nobody. */
function membersOf(store: Store, setup: Rules, segments: Segment[], players: Player[], now: number): Player[][] {
  const asked = players.filter(({ no_segments, restricted }) => !no_segments && restricted === null);
  if (!asked.length) return segments.map(() => []);
  const names = new Set(segments.filter(({ off }) => !off).flatMap(({ when }) => sidesOf(when).filter((side) => typeof side === "string")));
  const values = valuesFor(store, setup, names, asked[0]!.number, asked.at(-1)!.number, now);
  return segments.map(({ off, when }) => (off ? [] : asked.filter((player) => holds(when, (side: Side) => (typeof side === "number" ? side : values.get(side)!(player))))));
}

/**
 * The segments, out of these, that one player is in now. `before` is the player's last day before the event that asks: that event has set the new one already,
 * and a rule for somebody who comes back would never see them away.
 */
export function segmentsOf(store: Store, setup: Rules, segments: Segment[], number: number, now: number, before?: string | null) {
  const [player] = segments.length ? store.all<Player>(`SELECT ${PLAYER} FROM player WHERE number = ?`, number) : [];
  if (!player) return [];
  const members = membersOf(store, setup, segments, [before === undefined ? player : { ...player, last_day: before }], now);
  return segments.filter((_, i) => members[i]!.length);
}

/* ---- The sizes and the list, a piece of the players at a time ---- */

const pieceAfter = (store: Store, after: number, most: number) => store.all<Player>(`SELECT ${PLAYER} FROM player WHERE number > ? ORDER BY number LIMIT ?`, after, most);
const nextOf = (players: Player[], most: number) => (players.length === most ? players.at(-1)!.number : null);
/** Everything that a segment can read. It goes with every piece of a count, so that no size is made of two versions of the setup. */
const versionOf = (store: Store, { streaks, currencies, goals, counters, leagues, segments }: Rules) => store.hash(`segments ${JSON.stringify({ streaks, currencies, goals, counters, leagues, segments })}`);

/** A count that goes on: the segments by their numbers, how many were in each so far, and of how many players. */
export type Count = { version: string; from: number; ids: number[]; sizes: number[]; players: number };

/** Null when nothing is due: a segment is counted once an hour, because a count reads every player. */
export function startCount(store: Store, now: number): Count | null {
  const setup = rulesOf(store);
  // A clock that a reset moved back makes it due too.
  const fresh = new Set(store.all<{ segment: number }>("SELECT segment FROM segment_size WHERE at > ? AND at <= ?", now - HOUR, now).map(({ segment }) => segment));
  const ids = setup.segments.filter(({ id, off }) => !off && !fresh.has(id)).map(({ id }) => id);
  return ids.length ? { version: versionOf(store, setup), from: 0, ids, sizes: ids.map(() => 0), players: 0 } : null;
}

/** Counts the next piece, and writes the sizes down after the last one. */
export function countOn(store: Store, count: Count, now: number, most = PIECE): Refusal | { next: Count | null } {
  const setup = rulesOf(store);
  if (versionOf(store, setup) !== count.version) return { refused: "segments_changed" };
  const players = pieceAfter(store, count.from, most);
  const members = membersOf(store, setup, count.ids.map((id) => setup.segments.find((one) => one.id === id)!), players, now);
  const sizes = count.sizes.map((size, i) => size + members[i]!.length);
  const all = count.players + players.length;
  const from = nextOf(players, most);
  if (from !== null) return { next: { ...count, from, sizes, players: all } };
  store.change(now, () => {
    for (const [i, id] of count.ids.entries()) store.all("INSERT OR REPLACE INTO segment_size (segment, size, players, at) VALUES (?, ?, ?, ?)", id, sizes[i]!, all, now);
  });
  return { next: null };
}

/** Every segment with its last size, which is null when it was not counted since it last changed. This counts nothing. */
export function listSegments(store: Store) {
  const { segments, counters } = rulesOf(store);
  const sizes = new Map(store.all<{ segment: number; size: number; players: number; at: number }>("SELECT segment, size, players, at FROM segment_size").map((row) => [row.segment, row]));
  return segments.map((one) => {
    const row = sizes.get(one.id);
    return { segment: one.key, title: one.title, reads: segmentInWords(one, counters), off: one.off, size: row?.size ?? null, players: row?.players ?? null, counted_at: iso(row?.at) };
  });
}

/** The members among the next piece of the players. A page can be short or empty while `next` is set. */
export function segmentPage(store: Store, key: string, after: number, now: number, most = PIECE): Refusal | { segment: string; players: { player: string; last_day: string | null }[]; next: number | null } {
  const setup = rulesOf(store);
  const segment = setup.segments.find((one) => one.key === key);
  if (!segment) return { refused: "unknown_segment" };
  const players = segment.off ? [] : pieceAfter(store, after, most);
  const [members] = membersOf(store, setup, [segment], players, now);
  return { segment: key, players: members!.map(({ player, last_day }) => ({ player, last_day })), next: nextOf(players, most) };
}

const STEP = 500;
/** Some of the players, who came last first, by their numbers: those that `pick` keeps of each piece, which is the oldest first. It ends with `limit` of them, or after PIECE players were looked at: then `next` is set, and a page can be short or empty. `source`: only of who played there. */
export function walkBack(store: Store, limit: number, from: number | undefined, pick: (players: Player[]) => { number: number }[], source?: string): { numbers: number[]; next: number | null } {
  const numbers: number[] = [];
  let next: number | null = from ?? Number.MAX_SAFE_INTEGER;
  for (let looked = 0; next !== null && looked < PIECE && numbers.length < limit; looked += STEP) {
    const players = store
      .all<Player>(`SELECT ${PLAYER} FROM player WHERE ${source === undefined ? "number < ?" : `number IN (${ON_SOURCE})`} ORDER BY number DESC LIMIT ?`, ...(source === undefined ? [next] : [asked(store, source), next, STEP]), STEP)
      .reverse();
    next = players.length === STEP ? players[0]!.number : null;
    numbers.push(...pick(players).map(({ number }) => number).reverse());
  }
  if (numbers.length > limit) next = numbers[limit - 1]!;
  return { numbers: numbers.slice(0, limit), next };
}
/** The members for our page. */
export function newestMembers(store: Store, key: string, limit: number, now: number, from?: number, source?: string, signedIn?: SignedInBy): Refusal | { numbers: number[]; next: number | null } {
  const setup = rulesOf(store);
  const segment = setup.segments.find((one) => one.key === key);
  if (!segment) return { refused: "unknown_segment" };
  return segment.off ? { numbers: [], next: null } : walkBack(store, limit, from, (players) => only(store, membersOf(store, setup, [segment], players, now)[0]!, signedIn), source);
}

/* ---- A player's no ---- */

/** Saves the choice of one player. The same choice again writes nothing. A no is also one to A/B tests, and takes the player out of what they counted. Call it only inside `store.change`. */
export function setChoice(store: Store, number: number, on: boolean, now = store.now()) {
  const [player] = store.all<{ id: string; last_day: string | null; device: number }>("UPDATE player SET no_segments = ?1 WHERE number = ?2 AND no_segments <> ?1 RETURNING external_id AS id, last_day, device", Number(!on), number);
  if (!player || !store.extras) return;
  if (!on) countOut(store, { number, id: player.id }, player.last_day, now);
  else if (player.last_day) countSeen(store, { number, id: player.id }, null, now, player.last_day, player.device);
}
/** The developer's server passes on what the player said. It never makes a player, and no budget stops a no. */
export function chooseSegments(store: Store, id: string, on: boolean, budget: Room, now: number): Refusal | { on: boolean } {
  const [player] = store.all<{ number: number; no_segments: number }>("SELECT number, no_segments FROM player WHERE external_id = ?", id);
  if (!player) return { refused: "no_player" };
  const over = on && player.no_segments ? overBudget(store, budget, now) : null;
  if (over) return over;
  store.change(now, () => setChoice(store, player.number, on, now));
  return { on };
}
