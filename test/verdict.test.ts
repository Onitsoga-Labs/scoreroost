import { describe, expect, it } from "vitest";
import { type Counts, verdict, verdictInWords } from "../worker/verdict";

/* What the counts of an A/B test say. The numbers were worked out by hand from the formulas in worker/verdict.ts. */

const of = (...pairs: [number, number][]): Counts[] => pairs.map(([seen, did]) => ({ seen, did }));

describe("the verdict", () => {
  it.each([
    ["nobody", of([0, 0], [0, 0]), "too_early", null],
    ["99 players in one", of([100, 50], [99, 50]), "too_early", null],
    ["9 who did it", of([100, 9], [100, 50]), "too_early", null],
    ["9 who did not", of([100, 50], [100, 91]), "too_early", null],
    ["everybody did it", of([500, 500], [500, 500]), "too_early", null],
    ["more did it than were seen", of([500, 700], [500, 250]), "too_early", null],
    ["the same", of([1000, 200], [1000, 200]), "no_clear_difference", null],
    ["a small difference", of([1000, 200], [1000, 230]), "no_clear_difference", null],
    ["a clear one", of([1000, 200], [1000, 240]), "better", 1],
    ["a loss", of([1000, 240], [1000, 200]), "no_clear_difference", null],
    ["parts that are not equal", of([1000, 200], [1200, 300]), "uneven", null],
    ["the best of four", of([1000, 200], [1000, 260], [1000, 300], [1000, 200]), "better", 2],
    ["a difference that is enough for two and not for four", of([1000, 200], [1000, 238], [1000, 200], [1000, 200]), "no_clear_difference", null],
  ] as const)("for %s", (_, counts, said, winner) => expect(verdict(counts as Counts[])).toMatchObject({ verdict: said, winner }));

  it("needs the last player and the last one who did it", () => {
    expect(verdict(of([100, 10], [100, 50]))).toMatchObject({ verdict: "better" });
    expect(verdict(of([1000, 200], [1000, 238]))).toMatchObject({ verdict: "better", winner: 1 });
  });
});

describe("its words", () => {
  const words = (counts: Counts[], after: "applied" | "by_game" | "gone" = "applied") => verdictInWords(verdict(counts), counts, after);
  it("say what was found and what happens now", () => {
    const won = of([1000, 200], [1000, 260]);
    expect(words(won)).toBe("Variant B is better: 26.0% did it, against 20.0% with A. That's about 6 points more, and most likely between 2.3 and 9.7. Its values are now the ones for everyone.");
    expect(words(won, "by_game")).toContain("so nothing changed");
    expect(words(won, "gone")).toContain("so nothing was set");
    expect(words(of([1000, 260], [1000, 200]))).toContain("Variant A, what you had, did better than B");
    expect(words(of([1000, 200], [1200, 200]))).toContain("Look for crashes");
    expect(words(of([1000, 200], [1000, 200]))).toContain("No clear difference");
    expect(words(of([10, 2], [10, 2]))).toContain("at least 100 players");
  });
});
