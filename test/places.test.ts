import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { nth } from "../worker/app-object/format";
import { ahead, boardHeight, changes, gapInWords, gapOf, holds, leftOut, merge, progressHeight, seats, shares, spread, twoResults } from "../src/places";
import { signed } from "../src/setup-form";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { countEvent } from "../worker/app-object/score";
import { top, view } from "../worker/app-object/view";
import { board as boardInput } from "../worker/schemas";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z");

it("keeps the result in the picture beside the form that the engine keeps", () =>
  runInDurableObject(appObject(env, { id: "places-picture", jurisdiction: "eu" }), ({ store }) => {
    for (const mode of ["best", "first", "latest", "total"] as const)
      for (const order of ["high", "low"] as const) {
        const key = `${mode}-${order}`;
        saveBoards(store, [boardInput.parse({ key, title: key, mode, order })], false, NOW);
        const [one, two] = twoResults(mode, order);
        [one, two].forEach((score, i) => countEvent(store, { player: "robin", key: `${key} ${i}`, at: NOW + i, scores: [{ board: key, score, ...(mode === "latest" && { version: i + 1 }) }] }, room(1e9), NOW + i));
        expect([key, top(store, boardFor(store, key)!, { periods: [""] }, 10).list[0]!.score]).toEqual([key, holds(mode, order, one, two)]);
      }
  }));

it("finds the gap to the next place, and the players that are left out, in what the engine answers", () =>
  runInDurableObject(appObject(env, { id: "places-gaps", jurisdiction: "eu" }), ({ store }) => {
    saveBoards(store, [boardInput.parse({ key: "b", title: "b", mode: "best" })], false, NOW);
    // Two players share each score: 1000, 990, 980 and so on, 60 players in all.
    for (let i = 0; i < 60; i++) countEvent(store, { player: `p${i}`, key: `k${i}`, at: NOW, scores: [{ board: "b", score: 1000 - Math.floor(i / 2) * 10 }] }, room(1e9), NOW);
    const { list, place } = view(store, boardFor(store, "b")!, { periods: [""] }, "p40");
    const lines = merge(top(store, boardFor(store, "b")!, { periods: [""] }, 10).list, list);
    const i = lines.findIndex(({ player }) => player === "p40");
    expect(place).toBe(41);
    expect(ahead(lines, i)).toEqual({ place: 39, gap: 10 });
    expect(shares(lines, i)).toBe(true);
    // Ten lines at the top, then the two before the player: 28 of the 38 with a better result than theirs are missing.
    expect(lines.map((_, n) => leftOut(lines, n)).filter(Boolean)).toEqual([28]);
    expect(ahead(lines, 0)).toBeUndefined();
    expect(ahead(lines, 10)).toBeUndefined(); // Nobody knows who stands right above.
  }));

it("says the way to the next place only as far as it is true", () => {
  const board = { mode: "best", order: "high", ties: "shared" } as const;
  const next = { place: 18, gap: 24 };
  expect(gapInWords(board, next, "24")).toBe("24 more for 18th");
  expect(gapInWords({ ...board, order: "low" }, next, "24")).toBe("24 less for 18th");
  expect(gapInWords({ ...board, mode: "first" }, next, "24")).toBe("24 behind 18th");
  expect(gapInWords({ ...board, mode: "total", order: "low" }, next, "24")).toBe("24 behind 18th");
  expect(gapInWords({ ...board, ties: "tiebreak" }, next, "24")).toBe("24 behind 18th");
  expect(gapInWords({ ...board, ties: "tiebreak" }, { place: 18, gap: 0 }, "0")).toContain("second number decides");
  expect([1, 2, 3, 4, 11, 12, 13, 21, 1002].map(nth)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "1,002nd"]);
});

it("says how far a first place is ahead, only when it is alone there", () => {
  const board = { mode: "best", order: "high", ties: "shared" } as const;
  const line = (place: number, score: number) => ({ place, player: `p${score}${place}`, score, tiebreak: 0 });
  const of = (lines: ReturnType<typeof line>[], i: number) => gapOf(board, lines, i, String);
  expect(of([line(1, 50), line(2, 26)], 0)).toBe("24 ahead of 2nd");
  expect(of([line(1, 50), line(2, 26)], 1)).toBe("24 more for 1st");
  expect(of([line(1, 50), line(1, 50), line(3, 26)], 0)).toBe("");
  expect(of([line(1, 50)], 0)).toBe("");
  expect([signed(5), signed(-5), signed(0)]).toEqual(["+5", "\u22125", "0"]);
});

it("counts each player that changed once", () => {
  const line = (player: string, score: number, tiebreak = 0) => ({ place: 1, player, score, tiebreak });
  const old = [line("a", 3), line("b", 2), line("c", 1)];
  expect(changes(old, old.map((one) => ({ ...one, place: 9 })))).toBe(0);
  expect(changes(old, [line("a", 3), line("b", 2, 5), line("c", 4)])).toBe(2);
  expect(changes(old, [line("d", 9), line("a", 3), line("b", 2)])).toBe(1); // "c" was only pushed off the page.
  expect(changes(old, [line("a", 3)])).toBe(2);
});

it("puts every player on the wire once, the best on the right and the followed one in front", () => {
  const lines = [5, 5, 5, 4, 1].map((score, i) => ({ player: `p${i}`, score }));
  expect(spread(lines, "high").map(({ at }) => at)).toEqual([1, 1, 1, 0.75, 0]);
  expect(spread(lines, "low").map(({ at }) => at)).toEqual([0, 0, 0, 0.25, 1]);
  expect(spread(lines.slice(0, 1), "low")[0]!.at).toBe(1);
  const placed = seats(spread(lines, "high"), 10, "p2");
  expect(new Set(placed.map(({ player }) => player)).size).toBe(5);
  expect(placed.filter(({ at }) => at === 1).map(({ player, deep }) => [player, deep])).toEqual([["p2", 0], ["p0", 1], ["p1", 2]]);
});

it("gives the frame of the progress room for all that is on, and nothing for what is off or has no level", () => {
  const goal = (steps: number, more = {}) => ({ off: false, steps: Array(steps).fill({}), levels: null, ...more });
  const height = (streaks: object[], currencies: object[], goals: object[]) => progressHeight({ streaks, currencies, goals } as unknown as Parameters<typeof progressHeight>[0]);
  const on = { off: false };
  const small = height([on], [], [goal(1)]);
  expect(height([on, { off: true }], [{ off: false, levels: null }], [goal(1), goal(1, { off: true })])).toBe(small);
  for (const more of [height([on, on], [], [goal(1)]), height([on], [{ off: false, levels: {} }], [goal(1)]), height([on], [], [goal(3)]), height([on], [], [goal(1, { description: "Finish ten puzzles in one day." })]), height([on], [], [goal(1, { resets: "day" })])]) expect(more).toBeGreaterThan(small);
  expect(boardHeight(10, true) - boardHeight(6, true)).toBe(147); // 36.75 for each row, as in public/embed.css.
});
