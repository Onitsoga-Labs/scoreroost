import { describe, expect, it } from "vitest";
import { type Match, pairSwiss, placesIn, roundsFor, roundsOfSwiss, seats } from "../worker/app-object/pairing";

const match = (round: number, slot: number, a: number | null, b: number | null, won: number | null, more: Partial<Match> = {}): Match => ({ round, slot, a, b, games: "", here: 0, won, how: "played", ...more });
const entrants = (count: number) => Array.from({ length: count }, (_, i) => ({ player: i + 1, seed: i + 1, score: null }));

describe("the seats of a bracket", () => {
  it("has each seed once, the two best only in the final, and the free wins for the best", () => {
    for (let players = 2; players <= 256; players++) {
      const size = 2 ** roundsFor(players);
      const order = seats(size);
      expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: size }, (_, i) => i + 1));
      expect(Math.floor(order.indexOf(1) / (size / 2))).not.toBe(Math.floor(order.indexOf(2) / (size / 2)));
      const free: number[] = [];
      for (let i = 0; i < size; i += 2) {
        const [one, other] = [order[i]!, order[i + 1]!];
        expect(Math.min(one, other)).toBeLessThanOrEqual(players); // Never two empty seats.
        if (Math.max(one, other) > players) free.push(Math.min(one, other));
      }
      expect(free.sort((a, b) => a - b)).toEqual(Array.from({ length: size - players }, (_, i) => i + 1));
    }
  });
});

/** Whether these can be paired without a match that was there. `free` had a free win. */
function canPair(left: number[], met: Set<string>, free: Set<number>): boolean {
  if (left.length % 2) {
    const without = left.filter((one) => !free.has(one));
    return (without.length ? without : left).some((bye) => canPair(left.filter((one) => one !== bye), met, free));
  }
  const [first, ...others] = left;
  return first === undefined || others.some((second) => !met.has(`${first} ${second}`) && canPair(others.filter((one) => one !== second), met, free));
}

describe("the rounds of Swiss", () => {
  it("pairs everybody once in a round, repeats nothing that need not be, and gives one free win at most", () => {
    for (let players = 2; players <= 33; players++) {
      const rounds = roundsOfSwiss(players, 10);
      const matches: Match[] = [];
      const [met, free] = [new Set<string>(), new Set<number>()];
      for (let round = 1; round <= rounds; round++) {
        const order = placesIn("swiss", entrants(players), matches, rounds).map(({ player }) => player);
        const pairs = pairSwiss(order, matches);
        expect(pairs.flat().filter((one) => one !== null).sort((a, b) => a! - b!)).toEqual(entrants(players).map(({ player }) => player));
        const again = pairs.filter(([a, b]) => b !== null && met.has(`${a} ${b}`));
        if (players <= 10 && again.length) expect(canPair(order, met, free), `${players} players, round ${round}`).toBe(false);
        if (players > 10) expect(again, `${players} players, round ${round}`).toEqual([]);
        for (const [a, b] of pairs) {
          if (b === null) expect(free.has(a), `${players} players, round ${round}`).toBe(false), free.add(a);
          else met.add(`${a} ${b}`).add(`${b} ${a}`);
        }
        // Every kind of result, the same in each run.
        matches.push(...pairs.map(([a, b], i) => match(round, i + 1, a, b, b === null ? 1 : [1, 2, 3][(a * 7 + round) % 3]!)));
      }
    }
  });

  it("has no more rounds than there are others", () => {
    expect([[2, null], [3, 10], [4, 10], [9, null], [9, 2], [64, null], [256, 10]].map(([players, wanted]) => roundsOfSwiss(players!, wanted!))).toEqual([1, 3, 3, 4, 2, 6, 10]);
  });

  it("lets two meet again when nobody else is left", () => {
    expect(pairSwiss([1, 2], [{ a: 1, b: 2 }])).toEqual([[1, 2]]);
    expect(pairSwiss([1], [])).toEqual([[1, null]]);
    expect(pairSwiss([], [])).toEqual([]);
  });
});

describe("places", () => {
  it("shares the place of equal scores, and has none without a score", () => {
    const all = [[1, 5], [2, 9], [3, null], [4, 9], [5, 1]].map(([player, score]) => ({ player: player!, seed: null, score: score! }));
    expect(placesIn("score", all, [], 0)).toEqual([{ player: 2, place: 1 }, { player: 4, place: 1 }, { player: 1, place: 3 }, { player: 5, place: 4 }, { player: 3, place: null }]);
  });

  it("goes by the round in a bracket", () => {
    const bracket = [match(1, 1, 1, null, 1), match(1, 2, 4, 5, 2), match(1, 3, 2, 7, 1), match(1, 4, 3, 6, 1), match(2, 1, 1, 5, 1), match(2, 2, 2, 3, 2)];
    const place = (more: Match[]) => Object.fromEntries(placesIn("knockout", entrants(7), [...bracket, ...more], 3).map(({ player, place }) => [player, place]));
    expect(place([match(3, 1, 1, 3, 2)])).toEqual({ 1: 2, 3: 1, 2: 3, 5: 3, 4: 5, 6: 5, 7: 5 });
    // Nobody came to the final.
    expect(place([match(3, 1, 1, 3, 0)])).toMatchObject({ 1: 2, 3: 2 });
    // Player 3 won the half-final and left.
    expect(place([match(3, 1, 1, null, 1)])).toMatchObject({ 1: 1, 3: 2 });
    expect(placesIn("knockout", entrants(2), [], 1)).toEqual([{ player: 1, place: null }, { player: 2, place: null }]);
  });

  it("goes by points and then by the points of the others in Swiss", () => {
    const played = [match(1, 1, 1, 2, 1), match(1, 2, 3, 4, 1), match(2, 1, 1, 3, 1), match(2, 2, 2, 4, 3)];
    expect(placesIn("swiss", entrants(4), played, 2)).toEqual([{ player: 1, place: 1, points: 4 }, { player: 3, place: 2, points: 2 }, { player: 2, place: 3, points: 1 }, { player: 4, place: 4, points: 1 }]);
    // A player who was deleted is a 0, and shifts nobody's points.
    expect(placesIn("swiss", entrants(2), [match(1, 1, 1, 0, 1), match(1, 2, 2, null, 1)], 1)).toEqual([{ player: 1, place: 1, points: 2 }, { player: 2, place: 1, points: 2 }]);
  });
});
