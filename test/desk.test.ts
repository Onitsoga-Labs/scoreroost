import { describe, expect, it } from "vitest";
import { dayLines, jobState, normal, studioState, usedOf } from "../src/ops/normal";

const day = (date: string, events: number, more: { refused?: number; errors?: number; apps?: number } = {}) => ({ day: date, events, refused: 0, errors: 0, apps: 0, ...more });

describe("what the desk works out", () => {
  const days = [day("2026-12-18", 0), day("2026-12-19", 10), day("2026-12-20", 0), day("2026-12-21", 0), day("2026-12-22", 30), day("2026-12-23", 0, { errors: 1 })];

  it("takes a normal day from the days that had something", () => {
    expect(normal(days, (one) => one.events)).toBe(10);
    expect(normal(days.slice(0, 5), (one) => one.events)).toBe(20);
    expect(normal([day("2026-12-18", 0)], (one) => one.events)).toBeUndefined();
  });

  it("makes one line of each run of quiet days, the newest first", () => {
    expect(dayLines(days).map((line) => ("day" in line ? line.day.day : `${line.from} to ${line.to}`))).toEqual(["2026-12-23", "2026-12-22", "2026-12-20 to 2026-12-21", "2026-12-19", "2026-12-18 to 2026-12-18"]);
    // A day with a refused event, or with only reads, is not quiet.
    expect(dayLines([day("a", 0, { refused: 1 }), day("b", 0, { apps: 1 })])).toHaveLength(2);
    expect(dayLines([day("a", 0), day("b", 0)])).toEqual([{ from: "a", to: "b" }]);
  });

  it("does not call a job on time that never ran", () => {
    expect(jobState({ late: false, runs: [] })).toEqual(["none", "has not run yet"]);
    expect(jobState({ late: false, runs: [{}] })).toEqual(["good", "on time"]);
    expect(jobState({ late: false, runs: [{ ok: false }, { ok: true }] })).toEqual(["bad", "failed last time"]); // Never "on time" after a failure.
    expect(jobState({ late: true, runs: [] })).toEqual(["warn", "late"]);
  });

  it("says first that a studio is stopped", () => {
    expect(studioState({ state: "closing", frozen: true })).toEqual(["bad", "stopped"]);
    expect(["active", "closing", "deleting"].map((state) => studioState({ state, frozen: false })[1])).toEqual(["open", "closing", "being deleted"]);
  });

  it("shows how much of what an app may write today is used, and nothing without a limit", () => {
    expect([usedOf({ used: 55 }), usedOf({ used: 100 }), usedOf({ used: null })]).toEqual([0.55, 1, 0]);
  });
});
