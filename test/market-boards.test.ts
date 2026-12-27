import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
import type { z } from "zod";
import { CIRCLES, FRIENDS, MOST, OTHERS, PERIODS, PRIZES, RESULTS, SECONDS, START, WEEK, around, kept, paid, type Mode } from "../site/market/around";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { importEntries } from "../worker/app-object/import";
import { outside, periodOf } from "../worker/app-object/period";
import { countEvent } from "../worker/app-object/score";
import { DAY, type Store } from "../worker/app-object/store";
import { among, top, view } from "../worker/app-object/view";
import { board as boardInput, importBatch } from "../worker/schemas";
import { room } from "./room";

/* /leaderboards says what a board answers. Here the engine gets the same players and results, and every line must agree. */

const NOW = Date.parse("2026-12-22T12:00:00Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
const LOTS = room(1e9);
let keys = 0;
type Settings = Omit<z.input<typeof boardInput>, "key" | "title">;
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => run(store));
function add(store: Store, key: string, settings: Settings) {
  expect(saveBoards(store, [boardInput.parse({ key, title: key, ...settings })], false, NOW)).toMatchObject({ saved: true });
  return boardFor(store, key)!;
}
const send = (store: Store, board: string, player: string, score: number, more: { at?: number; version?: number; tiebreak?: number; segment?: string } = {}) => {
  const { at = NOW, segment, ...sent } = more;
  return expect(countEvent(store, { player, key: `k${keys++}`, at, segment, scores: [{ board, score, ...sent }] }, LOTS, NOW)).toMatchObject({ scores: [{ result: "counted" }] });
};

it("shows each score the list, the place and the share that a read of the board gives", () =>
  inside("market-around", (store) => {
    // The latest result stays, so that one player can stand on every score, one after the other.
    const board = add(store, "high", { mode: "latest", segment: true });
    const entries = OTHERS.map(({ i, score, country }) => ({ player: `${i}`, occurred_at: "2026-12-21T12:00:00Z", score, segment: country, version: 1 }));
    for (let i = 0; i < entries.length; i += 100) importEntries(store, importBatch.parse({ board: "high", entries: entries.slice(i, i + 100) }), LOTS, NOW);
    for (let score = 0; score <= MOST; score++) {
      send(store, "high", "me", score, { version: score + 2, segment: "PT" });
      const { list, gap: _, ...page } = around(score);
      const lines = (all: typeof list) => all.map(({ i, place, score: own, me }) => [me ? "me" : `${i}`, place, own]);
      const real = view(store, board, { periods: [""] }, "me");
      expect([score, page, lines(list)]).toEqual([score, { place: real.place, of: real.of, better: real.better }, real.list.map((line) => [line.player, line.place, line.score])]);
      const [, country, friends] = CIRCLES.map(({ all }) => around(score, all));
      const inCountry = view(store, board, { periods: [""], segment: "PT" }, "me");
      expect([score, country!.place, country!.of]).toEqual([score, inCountry.place, inCountry.of]);
      const known = among(store, board, { periods: [""] }, [...FRIENDS.map(String), "me"]);
      expect([score, lines(friends!.list)]).toEqual([score, known.list.map((line) => [line.player, line.place, line.score])]);
    }
    expect(around(START).place).toBe(36);
  }));

it("keeps the same of five results as each kind of board", () =>
  inside("market-modes", (store) => {
    for (const mode of ["first", "best", "latest", "total"] as Mode[]) {
      const board = add(store, mode, { mode });
      RESULTS.forEach((score, i) => countEvent(store, { player: "p", key: `r${mode}${i}`, at: NOW - 3_600_000 + i * 60_000, scores: [{ board: mode, score, ...(mode === "latest" && { version: i + 1 }) }] }, LOTS, NOW));
      expect([mode, kept(mode).score]).toEqual([mode, view(store, board, { periods: [""] }, "p").list[0]!.score]);
    }
  }));

it("hangs the lists of one December where the engine opens and closes them", () =>
  inside("market-periods", (store) => {
    const from = Date.parse("2026-12-01T00:00:00Z");
    for (const { period, more, lists, name } of PERIODS) {
      const { settings } = add(store, period, { mode: "best", period, ...more });
      expect([period, periodOf(settings, undefined, Date.parse("2026-12-22T09:00:00Z"))]).toEqual([period, name]);
      for (const [start, end] of lists) {
        if (period === "all") continue;
        const named = periodOf(settings, undefined, from + start * DAY)!;
        expect([period, start, outside(settings, named, from + start * DAY, from), outside(settings, named, from + end * DAY - 1, from)]).toEqual([period, start, null, null]);
        expect(outside(settings, named, from + start * DAY - 1, from)).toBe("not_open_yet");
        expect(outside(settings, named, from + end * DAY + 1, from)).toBe("closed");
      }
    }
  }));

it("gives the places of a tie, and the seconds part them", () =>
  inside("market-ties", (store) => {
    const shared = add(store, "shared", { mode: "best" });
    const parted = add(store, "parted", { mode: "best", ties: "tiebreak" });
    WEEK.forEach((score, i) => {
      send(store, "shared", `${i}`, score);
      send(store, "parted", `${i}`, score, { tiebreak: SECONDS[i] ?? 60 });
    });
    expect(top(store, shared, { periods: [""] }, 10).list.map(({ place }) => place)).toEqual(WEEK.map((score) => paid(score).place));
    expect(top(store, parted, { periods: [""] }, 3).list.map(({ place, tiebreak }) => [place, tiebreak])).toEqual(SECONDS.map((seconds, i) => [i + 1, seconds]));
    // The prizes are ones that a board takes. test/progress.test.ts holds who is paid.
    expect(boardInput.safeParse({ key: "week", title: "Week", mode: "best", period: "week", prizes: PRIZES }).success).toBe(true);
  }));
