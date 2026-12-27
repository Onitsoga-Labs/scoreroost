/** Who meets whom in a tournament, and who came where. Pure functions, without the store. Players are our numbers. */

/** One match as it is stored. In `a` and `b`, null is nobody and 0 a player who was deleted. `games`: a letter for each game. `here`: 1 for a, 2 for b, 3 for both. `won`: 1 for a, 2 for b, 3 for a draw, 0 for nobody, null while it is open. */
export type Match = { round: number; slot: number; a: number | null; b: number | null; games: string; here: number; won: number | null; how: string | null };
export type Entrant = { player: number; seed: number | null; score: number | null };
/** `place` is null for somebody without a score, and before the start. `points` only by rounds of Swiss: 2 for a win, 1 for a draw. */
export type Placed = { player: number; place: number | null; points?: number };

/** The seeds of the first round in the order of their places. The slots 2n - 1 and 2n of a round meet in slot n of the next, so 1 and 2 can only meet in the final. */
export function seats(size: number) {
  let order = [1];
  while (order.length < size) {
    const sum = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, sum - seed]);
  }
  return order;
}
/** The rounds of a bracket, or of Swiss when the developer gave no number: the smallest n with 2^n >= players. */
export const roundsFor = (players: number) => Math.max(1, Math.ceil(Math.log2(players)));
/** In Swiss nobody has more rounds than others to meet. With an odd number everybody has one free win on the way. */
export const roundsOfSwiss = (players: number, wanted: number | null) => Math.max(1, Math.min(wanted ?? roundsFor(players), players % 2 ? players : players - 1));

/** Points and the sum of the points of all opponents, for each player who is in a match. */
function pointsIn(matches: Match[]) {
  const points = new Map<number, number>();
  const add = (to: Map<number, number>, player: number | null, more: number) => void (player && to.set(player, (to.get(player) ?? 0) + more));
  for (const { a, b, won } of matches) {
    add(points, a, won === 1 ? 2 : won === 3 ? 1 : 0);
    add(points, b, won === 2 ? 2 : won === 3 ? 1 : 0);
  }
  const met = new Map<number, number>();
  for (const { a, b } of matches) {
    add(met, a, (b && points.get(b)) || 0);
    add(met, b, (a && points.get(a)) || 0);
  }
  return { points, met };
}

/** Everybody in order, the best first, with the place. Who is as good as the one before has the same place. */
export function placesIn(kind: "score" | "knockout" | "swiss", entrants: Entrant[], matches: Match[], rounds: number): Placed[] {
  const { points, met } = kind === "swiss" ? pointsIn(matches) : { points: new Map<number, number>(), met: new Map<number, number>() };
  // The round in which a player lost. Who won it and never came to the next one lost there. Who won the last one is past it.
  const lost = new Map<number, number>();
  if (kind === "knockout") for (const { round, a, b, won } of matches) for (const [player, side] of [[a, 1], [b, 2]] as const) if (player) lost.set(player, Math.max(lost.get(player) ?? 0, round + Number(won === side)));
  // Each a list that is compared from the left, more is better. Null has no place.
  const rank = ({ player, score }: Entrant): number[] | null => {
    if (kind === "score") return score === null ? null : [score];
    if (kind === "swiss") return points.has(player) ? [points.get(player)!, met.get(player)!] : null;
    return lost.has(player) ? [lost.get(player)!] : null;
  };
  const compare = (one: number[] | null, other: number[] | null) => (!one || !other ? Number(!one) - Number(!other) : (other.map((value, i) => value - one[i]!).find((gap) => gap) ?? 0));
  const all = entrants.map((entrant) => ({ entrant, rank: rank(entrant) }));
  all.sort((one, other) => compare(one.rank, other.rank) || (one.entrant.seed ?? Infinity) - (other.entrant.seed ?? Infinity) || one.entrant.player - other.entrant.player);
  let place = 0;
  return all.map(({ entrant: { player }, rank }, i) => {
    // In a bracket the place comes from the round, so that place 1 stays empty when nobody won the final.
    if (kind === "knockout") place = rank ? (rank[0]! > rounds ? 1 : 2 ** (rounds - rank[0]!) + 1) : 0;
    else if (!i || compare(all[i - 1]!.rank, rank)) place = i + 1;
    return { player, place: rank ? place : null, ...(kind === "swiss" && rank && { points: rank[0]! }) };
  });
}

const TRIES = 10_000;
/**
 * The pairs of the next round of Swiss. `order`: who is still in, the best first. Each meets the next one whom they did not meet, and it goes back when nobody is left.
 * With an odd number the last one who had no free win gets it. When everybody met everybody, or after many tries, two meet again.
 */
export function pairSwiss(order: number[], played: Pick<Match, "a" | "b">[]): [number, number | null][] {
  const met = new Set<string>();
  const free = new Set<number>();
  for (const { a, b } of played) {
    if (a && b === null) free.add(a);
    if (a && b) met.add(`${a} ${b}`).add(`${b} ${a}`);
  }
  let tries = TRIES;
  const pair = (left: number[], again: boolean): [number, number][] | null => {
    const [first, ...others] = left;
    if (first === undefined) return [];
    const fresh = others.filter((other) => !met.has(`${first} ${other}`));
    for (const second of again && !fresh.length ? others : fresh) {
      if (!again && --tries < 0) return null;
      const rest = pair(others.filter((other) => other !== second), again);
      if (rest) return [[first, second], ...rest];
    }
    return null;
  };
  if (order.length % 2 === 0) return pair(order, false) ?? pair(order, true)!;
  const last = [...order].reverse();
  const without = last.filter((player) => !free.has(player));
  const byes = without.length ? without : last;
  for (const bye of byes) {
    const pairs = pair(order.filter((player) => player !== bye), false);
    if (pairs) return [...pairs, [bye, null]];
  }
  return [...pair(order.filter((player) => player !== byes[0]), true)!, [byes[0]!, null]];
}
