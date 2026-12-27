import type { Board } from "./board";
import { HIDDEN } from "./hidden";
import { wornOf } from "./items";
import { type NameRow, allNumbered, named } from "./player";
import { stepOf, stored } from "./schema";
import type { Small, Store } from "./store";

/** Which part of a board to look at. No period at all before the first season, and then it is empty. More than one period only on a board where each player has one entry in all. */
export type Part = { periods: string[]; segment?: string };

/** One row of the board. Both numbers are in the stored form, where more is better. */
export type Line = NameRow & {
  player: number;
  score: number;
  tiebreak: number;
  period: string;
  show_json: string | null;
  external_id: string;
  look_json: string | null;
  worn_json: string | null;
  restricted: number;
  segment: string | null;
  occurred: number;
  /** 1: left out of public lists. 2: in the second pool, and only they see it: hidden.ts. */
  hidden: number;
  /** The same for the developer's mark alone. */
  hidden_dev: number;
};
export type Spot = Pick<Line, "score" | "tiebreak" | "player">;

const SMALL = 19; // Up to here a player sees everyone.
const TOP = 3;
const NEAR = 2;

export const inOrder = (a: Spot, b: Spot) => b.score - a.score || b.tiebreak - a.tiebreak || a.player - b.player;
export const COLUMNS = "e.player, e.score, e.tiebreak, e.period, e.show_json, e.segment, e.occurred, p.external_id, p.handle, p.look_json, p.worn_json, p.restricted IS NOT NULL AS restricted, p.name, p.name_tag, p.name_late, p.hidden, p.hidden_dev";
export const marks = (list: unknown[]) => list.map(() => "?").join(", ");

/**
 * How many entries of one step are above a number. It counts from the nearest number that was asked before,
 * so that a page of a hundred close scores reads each entry once, and not once for each line.
 */
function inStep(count: (from: number, to: number) => number) {
  const known = new Map<number, number>();
  return (n: number, last: number) => {
    if (n === last) return 0;
    if (!known.has(n)) {
      const near = Math.min(last, ...[...known.keys()].filter((other) => other > n && other <= last));
      known.set(n, (known.get(near) ?? 0) + count(n, near));
    }
    return known.get(n)!;
  };
}

/** The steps of each period of a part. Only those that are not in memory are read. */
function stepsOf(store: Store, board: number, periods: string[], segment: string) {
  const found = new Map(periods.map((period) => [period, store.steps.of(board, period, segment)]));
  const missing = new Map(periods.filter((period) => !found.get(period)).map((period) => [period, new Map<number, number>()]));
  if (missing.size) {
    const rows = store.all<{ period: string; step: number; count: number }>(
      `SELECT period, step, count FROM tally WHERE board = ? AND period IN (${marks([...missing])}) AND segment = ?`,
      board,
      ...missing.keys(),
      segment,
    );
    for (const { period, step, count } of rows) missing.get(period)!.set(step, count);
    for (const [period, steps] of missing) store.steps.keep(board, period, segment, steps);
  }
  return [...found].map(([period, steps]) => steps ?? missing.get(period)!);
}

/**
 * Counts with the tallies, so that a place never needs a walk over the board.
 * It reads one row for each step of the score, unless they are in memory, and the few entries that share a step with the score.
 * `ghost` is one entry more that no tally has: that of a player who is hidden from everyone, while they look.
 */
function counter(store: Store, { id, settings }: Board, { periods, segment }: Part, ghost?: Spot) {
  const { ties, list_from, order } = settings;
  const part = `board = ? AND period IN (${marks(periods)}) AND segment = ?`;
  const parts = stepsOf(store, id, periods, segment ?? "");
  /** How many entries are in the steps above this one. */
  const inSteps = (from: number) => {
    let sum = 0;
    for (const steps of parts) for (const [step, count] of steps) if (step > from) sum += count;
    return sum;
  };
  const entries = (where: string, ...values: number[]) =>
    store.all<{ n: number }>(
      `SELECT count(*) AS n FROM entry WHERE board = ? AND period IN (${marks(periods)}) ${segment ? "AND segment = ?" : ""} AND ${where}`,
      id,
      ...periods,
      ...(segment ? [segment] : []),
      ...values,
    )[0]!.n;

  /** How many entries have a better score. */
  const scoresAbove = inStep((from, to) => entries("score > ? AND score <= ?", from, to));
  const above = (score: number) => {
    const { step, last } = stepOf(score, settings.buckets);
    return inSteps(step) + scoresAbove(score, last);
  };
  /** How many entries are better by score and tie-break together. */
  const tiesAbove = new Map<number, ReturnType<typeof inStep>>(); // For each score its own.
  const aboveBoth = (score: number, tiebreak: number) => {
    const { step, last } = stepOf(tiebreak);
    if (!tiesAbove.has(score)) tiesAbove.set(score, inStep((from, to) => entries("score = ? AND tiebreak > ? AND tiebreak <= ?", score, from, to)));
    const [higher] = store.all<{ n: number }>(`SELECT ifnull(sum(count), 0) AS n FROM tally_tie WHERE ${part} AND score = ? AND step > ?`, id, ...periods, segment ?? "", score, step);
    return above(score) + higher!.n + tiesAbove.get(score)!(tiebreak, last);
  };
  const ahead = ({ score, tiebreak }: Spot) => (ties === "tiebreak" ? aboveBoth(score, tiebreak) : above(score));

  const places = new Map<string, number>(); // Equal lines ask the same question.
  const extra = ghost ? 1 : 0;
  const total = extra + (list_from === null ? inSteps(-Infinity) : above(stored(order, list_from) - 1));
  /** 1 when the extra entry is ahead of a spot. */
  const ghostAbove = ({ score, tiebreak }: Spot) => Number(!!ghost && (ghost.score > score || (ties === "tiebreak" && ghost.score === score && ghost.tiebreak > tiebreak)));
  return {
    total,
    place(spot: Spot) {
      const key = `${spot.score} ${spot.tiebreak}`;
      if (!places.has(key)) places.set(key, 1 + ahead(spot) + ghostAbove(spot));
      return places.get(key)!;
    },
    /** The share of the board that a player beats, in whole percent. It is asked of the player who looks only, so the extra entry is theirs. */
    better({ score, tiebreak }: Spot) {
      const worse = total - extra - (ties === "tiebreak" ? aboveBoth(score, tiebreak - 1) : above(score - 1));
      return Math.floor((100 * worse) / total);
    },
  };
}

/** Walks the board from the top, or from one spot up or down. For each period and query it reads `limit` lines at most, because the index has the same order. */
export function reader(store: Store, { id, settings }: Board, { periods, segment }: Part) {
  const lowest = settings.list_from === null ? Number.MIN_SAFE_INTEGER : stored(settings.order, settings.list_from);
  const read = (where: string, order: string, limit: number, ...values: number[]) =>
    periods.flatMap((period) =>
      store.all<Line>(
        // CROSS JOIN: the board's index comes first, whatever the planner thinks of the player table.
        `SELECT ${COLUMNS} FROM entry e CROSS JOIN player p ON p.number = e.player
         WHERE e.board = ? AND e.period = ? ${segment ? "AND e.segment = ?" : ""} AND ${where} ORDER BY ${order} LIMIT ?`,
        id,
        period,
        ...(segment ? [segment] : []),
        ...values,
        limit,
      ),
    );
  // Three queries, not one OR: the exact equals, then the same score, then the next scores. One condition for all would read every equal row.
  return {
    down(limit: number, from?: Spot) {
      if (from && from.score < lowest) return []; // list_from went up since the page before.
      const order = "e.score DESC, e.tiebreak DESC, e.player";
      const lines = from
        ? [
            ...read("e.score = ? AND e.tiebreak = ? AND e.player > ?", order, limit, from.score, from.tiebreak, from.player),
            ...read("e.score = ? AND e.tiebreak < ?", order, limit, from.score, from.tiebreak),
            ...read("e.score < ? AND e.score >= ?", order, limit, from.score, lowest),
          ]
        : read("e.score >= ?", order, limit, lowest);
      return lines.sort(inOrder).slice(0, limit);
    },
    up(limit: number, from: Spot) {
      const order = "e.score, e.tiebreak, e.player DESC";
      return [
        ...read("e.score = ? AND e.tiebreak = ? AND e.player < ?", order, limit, from.score, from.tiebreak, from.player),
        ...read("e.score = ? AND e.tiebreak > ?", order, limit, from.score, from.tiebreak),
        ...read("e.score > ?", order, limit, from.score),
      ]
        .sort((a, b) => inOrder(b, a))
        .slice(0, limit);
    },
    /** The lines of these players. It starts from their ids, so it never walks the board. In one parameter, because a statement takes 100 at most. */
    of(players: string[]) {
      return store.all<Line>(
        `SELECT ${COLUMNS} FROM json_each(?) ids CROSS JOIN player p ON p.external_id = ids.value CROSS JOIN entry e ON e.player = p.number
         WHERE e.board = ? AND e.period IN (${marks(periods)}) ${segment ? "AND e.segment = ?" : ""} AND e.score >= ?`,
        JSON.stringify([...new Set(players)]),
        id,
        ...periods,
        ...(segment ? [segment] : []),
        lowest,
      );
    },
  };
}

/** How each answer writes its lines. `all`: everybody shows the number behind their name. */
type Write<Shown> = (store: Store, board: Board, line: Line, place: number, me: boolean, all: boolean) => Shown;
/** A line as anybody may see it: the numbers as they were sent, and never the developer's own id. Every line has the handle, and the words for a player without a name come from it. */
export const written = ({ settings }: Board, line: Line, place: number, me: boolean, all: boolean) => ({
  place,
  handle: line.handle,
  ...named(line, all),
  score: stored(settings.order, line.score),
  tiebreak: stored(settings.tiebreak_order, line.tiebreak),
  period: line.period || null,
  show: line.show_json === null ? null : (JSON.parse(line.show_json) as Small),
  look: line.look_json === null ? null : (JSON.parse(line.look_json) as Small),
  ...(me && { me }),
});
/** The same, with what the player wears, where the app shows that. */
export const open = (store: Store, board: Board, line: Line, place: number, me: boolean, all: boolean) => {
  const worn = wornOf(store, line);
  return { ...written(board, line, place, me, all), ...(worn && { worn }) };
};
/** A line as the developer's server gets it, with the developer's own id, and the mark of a player that they hid. */
export const shown = (_store: Store, board: Board, line: Line, place: number, _me: boolean, all: boolean) => ({ player: line.external_id, ...written(board, line, place, false, all), ...(line.hidden ? { hidden: HIDDEN[line.hidden]! } : {}) });
/** Which lines are written. A public list leaves out a hidden player, except where they look themself. Everybody keeps their place. */
type Keep = (line: Line, me: boolean) => boolean;
const all: Keep = () => true;
const listed: Keep = (line, me) => me || !line.hidden;

/**
 * The entry of a player who is hidden from everyone. Only they are shown it, in the place that it would have among the others:
 * a board with nobody but themself would tell them, and be of no use.
 */
export const ghostOf = (store: Store, board: Board, part: Part, player: string) => reader(store, { ...board, id: -board.id }, part).of([player])[0];

/** What one player sees: their place, out of how many, whom they beat, and who is near. Someone without an entry still gets the top. */
const viewWith = <Shown>(write: Write<Shown>, keep: Keep) => (store: Store, board: Board, part: Part, player?: string) => {
  const read = reader(store, board, part);
  const found = player === undefined ? undefined : read.of([player])[0];
  const ghost = player === undefined || found ? undefined : ghostOf(store, board, part, player);
  const mine = found ?? ghost;
  const count = counter(store, board, part, ghost);
  const small = count.total <= SMALL;
  const most = small ? SMALL : TOP;
  const lines = ghost ? [...read.down(most), ghost].sort(inOrder).slice(0, most) : read.down(most);
  if (mine && !small) lines.push(...read.up(NEAR, mine), mine, ...read.down(NEAR, mine));
  const all = allNumbered(store, lines);
  const list = [...new Map(lines.map((line) => [line.player, line])).values()].sort(inOrder);
  const places = list
    .filter((line) => keep(line, line.player === mine?.player))
    .map((line) => write(store, board, line, count.place(line), line.player === mine?.player, all)); // From the top down, which is the cheapest order to count in.
  return { of: count.total, place: mine ? count.place(mine) : null, better: mine ? count.better(mine) : null, list: places };
};
export const view = viewWith(shown, all);
export const publicView = viewWith(open, listed);

/** Whether two entries share a place. */
export const equal = ({ settings }: Board, a: Spot, b: Spot) => a.score === b.score && (settings.ties === "shared" || a.tiebreak === b.tiebreak);

/** The entries of chosen players in the order of the board, with places among themselves, and the place of each on the whole board. */
export function among(store: Store, board: Board, part: Part, players: string[]) {
  const lines = reader(store, board, part).of(players).sort(inOrder);
  const all = allNumbered(store, lines);
  const count = counter(store, board, part);
  // From the top down, which is the cheapest order to count in.
  return { of: lines.length, board_of: count.total, list: lines.map((line) => ({ ...shown(store, board, line, 1 + lines.findIndex((other) => equal(board, other, line)), false, all), board_place: count.place(line) })) };
}

/** The board of one player and those they chose: `onBoardOf` in friends.ts. The player is always there with an entry, also when only they see it. `open`: as a public board writes its lines, without the developer's ids. */
export function amongFriends(store: Store, board: Board, part: Part, player: string, others: string[], open_: boolean) {
  const found = reader(store, board, part).of([player, ...others]);
  const ghost = found.some((line) => line.external_id === player) ? undefined : ghostOf(store, board, part, player);
  const lines = (ghost ? [...found, ghost] : found).sort(inOrder);
  const all = allNumbered(store, lines);
  const place = (line: Line) => 1 + lines.findIndex((other) => equal(board, other, line));
  const mine = lines.find((line) => line.external_id === player);
  return {
    of: lines.length,
    place: mine ? place(mine) : null,
    list: lines.map((line) => ({ ...(open_ ? open : shown)(store, board, line, place(line), false, all), ...(line === mine && { me: true as const }) })),
  };
}

/** Where one entry stands among everyone on its board and period. No place when its score is below list_from. `hidden`: it is in the second pool. */
export function standing(store: Store, board: Board, period: string, spot: Spot, hidden = false) {
  const { list_from, order } = board.settings;
  const count = counter(store, board, { periods: [period] }, hidden ? spot : undefined);
  return { place: list_from === null || spot.score >= stored(order, list_from) ? count.place(spot) : null, of: count.total };
}

/** Where a list can be cut to fewer lines: the spot of each line, and whether the list shows it. */
export type Cut = Spot & { listed: boolean };
/** The plain list, a page at a time. `next` is the last line, and the next page starts below it. `player` is who looks at the first page. With `cuts` the answer can be cut shorter: worker/public.ts. */
const topWith = <Shown>(write: Write<Shown>, keep: Keep) => (store: Store, board: Board, part: Part, limit: number, from?: Spot, player?: string, cuts = false) => {
  const ghost = player === undefined ? undefined : ghostOf(store, board, part, player);
  const count = counter(store, board, part, ghost);
  const read = reader(store, board, part).down(limit, from);
  const lines = ghost ? [...read, ghost].sort(inOrder).slice(0, limit) : read;
  const last = lines.at(-1);
  const listed = (line: Line) => keep(line, line.player === ghost?.player);
  const all = allNumbered(store, lines);
  return {
    of: count.total,
    ...(cuts && { cuts: lines.map((line): Cut => ({ score: line.score, tiebreak: line.tiebreak, player: line.player, listed: listed(line) })) }),
    list: lines.filter(listed).map((line) => write(store, board, line, count.place(line), false, all)),
    next: last && lines.length === limit ? { score: last.score, tiebreak: last.tiebreak, player: last.player } : null,
  };
};
export const top = topWith(shown, all);
export const publicTop = topWith(open, listed);
/** Who has which place, by our number too. A player whom the developer hid keeps their place and is left out: a prize must not go to them. Who hid themself gets theirs: a no must cost nothing. */
export const placed = topWith((_, __, line, place) => ({ number: line.player, id: line.external_id, place }), (line) => !line.hidden_dev);

/** The lines of these players in one period, each with its place among everyone, also below `list_from`: unusual.ts. */
export function placedIn(store: Store, board: Board, period: string, players: string[]) {
  const [whole, part] = [{ ...board, settings: { ...board.settings, list_from: null } }, { periods: [period] }];
  const lines = reader(store, whole, part).of(players);
  const count = counter(store, whole, part);
  const all = allNumbered(store, lines);
  return lines.map((line) => shown(store, whole, line, count.place(line), false, all));
}

/** Where a piece of a file starts: below a line, and with `apart` in the second pool, of the players who are hidden from everyone. */
export type FileSpot = { from?: Spot; apart?: boolean };
const PIECE = 1000;
/**
 * A piece of the whole list for a file, best first. The first new score of a piece asks the tallies for its place, and the others follow by counting on,
 * so that a large board costs one read for each entry. Who is hidden from everyone comes last, without a place.
 */
export function filePiece(store: Store, board: Board, part: Part, { from, apart = false }: FileSpot, limit = PIECE) {
  const pool = apart ? { ...board, id: -board.id } : board;
  const lines = reader(store, pool, part).down(limit, from);
  const count = counter(store, pool, part);
  const places: number[] = [];
  let known: number | undefined; // The line that the others count on from. Not the first one: equal lines may stand in the piece before.
  for (const [i, line] of lines.entries()) {
    if (i && equal(board, lines[i - 1]!, line)) places.push(places[i - 1]!);
    else if (known !== undefined) places.push(places[known]! + i - known);
    else {
      places.push(count.place(line));
      if (i) known = i;
    }
  }
  const last = lines.at(-1);
  const all = allNumbered(store, lines);
  return {
    list: lines.map((line, i) => ({ ...shown(store, board, line, places[i]!, false, all), place: apart ? null : places[i]!, segment: line.segment, occurred: line.occurred })),
    next: last && lines.length === limit ? { from: { score: last.score, tiebreak: last.tiebreak, player: last.player }, apart } : apart ? null : { apart: true },
  };
}

/** The periods that hold entries, newest first, each with the number of players who have a place. */
export function periods(store: Store, board: Board, limit: number, before = "~") {
  const list: { period: string; of: number }[] = [];
  // From one period to the next older one by the key of the tallies, so that no step of any period is read on the way.
  // A board for all time has the period '' only, which is no period.
  for (let at = before; list.length < limit; ) {
    const [{ period }] = store.all<{ period: string | null }>("SELECT max(period) AS period FROM tally WHERE board = ? AND period < ? AND period > ''", board.id, at) as [{ period: string | null }];
    if (period === null) return { periods: list, next: null };
    list.push({ period, of: counter(store, board, { periods: [period] }).total });
    at = period;
  }
  return { periods: list, next: list.at(-1)!.period };
}

/** How many players have each score, best first. From 10,000 one line has all scores with the same first 3 digits. Entries below list_from are in it. */
export function buckets(store: Store, { id, settings }: Board, { periods, segment }: Part) {
  return store
    .all<{ step: number; count: number }>(
      `SELECT step, sum(count) AS count FROM tally WHERE board = ? AND period IN (${marks(periods)}) AND segment = ? GROUP BY step ORDER BY step DESC`,
      id,
      ...periods,
      segment ?? "",
    )
    .map(({ step, count }) => ({ score: stored(settings.order, step), count })); // Below 10,000 every score is its own step: stepOf() in schema.ts.
}
