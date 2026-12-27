import { describe, expect, it } from "vitest";
import type { Entry } from "../src/player-place";
import { backOf, covered, goesToo, lasting, momentIn, periodWords, splitEntries, toMinute } from "../src/player-place";

const now = Date.parse("2026-12-23T10:00:00Z");
const entry = (board: string, period: string | null) => ({ board, period }) as Entry;
const board = (key: string, period: "all" | "day" | "month" | "last_24_hours", more = {}) => ({ key, period, starts: null, ends: null, season_start: null, season_days: null, one_period: false, archived: false, ...more });

describe("the page of a player", () => {
  it("puts one entry of each running board first, and every other one stays in the list", () => {
    const boards = [board("high", "all"), board("daily", "day"), board("rating", "day", { one_period: true }), board("month", "month"), board("old", "all", { archived: true })];
    const entries = [entry("daily", "2026-12-24"), entry("daily", "2026-12-23"), entry("rating", "2026-12-22"), entry("month", "2026-11-01"), entry("month", "2026-12-01"), entry("old", null), entry("gone", null), entry("high", null)];
    const { current, others } = splitEntries(entries, boards, now);
    // A player far east is already in tomorrow. On a board with one entry in all, yesterday still counts.
    expect(current).toEqual([entries[0], entries[2], entries[4], entries[7]]);
    expect(others).toEqual([entries[1], entries[3], entries[5], entries[6]]);
    expect(splitEntries(entries, boards, now, 2).others).toHaveLength(6);
    expect(splitEntries([entry("rating", "2026-12-21")], boards, now).current).toEqual([]);
  });

  it("has an entry of the last 24 hours on now, and takes its time from the board", () => {
    const hot = board("hot", "last_24_hours");
    expect(splitEntries([entry("hot", null)], [hot], now).current).toHaveLength(1);
    expect([periodWords(hot, null), periodWords(board("high", "all"), null), periodWords(undefined, null), periodWords(board("daily", "day"), "2026-12-23")]).toEqual(["last 24 hours", "all time", "all time", "2026-12-23"]);
    expect([goesToo(hot), goesToo(board("high", "all"))]).toEqual([" All other scores that the player has there from the last 24 hours go too.", ""]);
  });

  it("counts the days that a freeze or a day off covered, and only while the run stands", () => {
    const streak = { every: "day" as const, state: "open", run: 4, last: "2026-12-20" };
    expect(covered(streak, now)).toBe(2);
    expect(covered({ ...streak, last: "2026-12-22" }, now)).toBe(0);
    expect(covered({ ...streak, state: "broken", run: 0 }, now)).toBe(0);
    expect(covered({ ...streak, every: "week", last: "2026-12-07" }, now)).toBe(1);
  });

  it("starts the day as late as the streak does, so an open day needs no freeze", () => {
    const streak = { every: "day" as const, state: "open", run: 1, last: "2026-12-21", day_starts: 240 };
    expect(covered(streak, Date.parse("2026-12-23T01:00:00Z"))).toBe(0);
    expect(covered(streak, Date.parse("2026-12-23T05:00:00Z"))).toBe(1);
  });

  it("reads a day and a time in UTC, and refuses one that does not exist", () => {
    expect(momentIn(" 2026-12-23 10:00 ")).toBe(now);
    expect(toMinute(now + 59_999)).toBe("2026-12-23 10:00");
    for (const text of ["", "2026-12-23", "2026-02-30 10:00", "2026-12-23 25:00", "2026-12-23 24:00", "2026-12-23T10:00"]) expect(momentIn(text)).toBeUndefined();
  });

  it("says a stretch of time without rounding it up", () => {
    expect([20, 60, 119, 299, 3600, 7100, 86_400 * 2.9].map((seconds) => lasting(seconds * 1000))).toEqual(["few seconds", "minute", "minute", "4 minutes", "hour", "hour", "2 days"]);
  });

  it("takes back what did change, and nothing that brought a level", () => {
    const said = (amount: number, level: number | null = null) => ({ duplicate: false, amount, level });
    expect(backOf(said(-3), null)).toBe(3); // 5 were asked for, and 3 were there.
    expect(backOf(said(5), null)).toBe(-5);
    expect(backOf(said(0), null)).toBe(0);
    expect(backOf(said(5, 2), 2)).toBe(-5);
    expect(backOf(said(5, 3), 2)).toBe(0);
    expect(backOf(said(-5, 1), 2)).toBe(5);
  });
});
