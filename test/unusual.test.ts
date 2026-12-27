import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import { boardFor, inWords, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { MINUTE } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { exportPart } from "../worker/app-object/export";
import { hidePlayer, setSelfHidden } from "../worker/app-object/hidden";
import { importEntries } from "../worker/app-object/import";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, lastEvents, removeEntry } from "../worker/app-object/person";
import { stepOf, stored } from "../worker/app-object/schema";
import { type SentEvent, countEvent } from "../worker/app-object/score";
import { DAY, type Store } from "../worker/app-object/store";
import { countUnusual, listUnusual, markFine, timesOut, usualIn } from "../worker/app-object/unusual";
import { readSetup } from "../worker/app-object/setup";
import { turnsOn } from "../worker/consent";
import { UNUSUAL } from "../worker/numbers";
import { board as boardSchema, importBatch } from "../worker/schemas";
import { Agent, Person, SITE, api, liveApp, saidBy, secretFor, worker } from "./agent";
import { room } from "./room";

/* Scores that lie far from what is usual: worker/app-object/unusual.ts. All players and scores are made up. */

/* ---- The statistics, as a pure function ---- */

/** A number from 0 to 1 from a seed, so that a failure can be run again. */
const dice = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const tallyOf = (scores: number[]) => {
  const steps = new Map<number, number>();
  for (const score of scores) steps.set(stepOf(score).step, (steps.get(stepOf(score).step) ?? 0) + 1);
  return [...steps].map(([step, count]) => ({ step, count })).sort((a, b) => a.step - b.step);
};
const usual = (sent: number[], order: "high" | "low" = "high") => usualIn(tallyOf(sent.map((score) => stored(order, score))), order);
const times = (sent: number[], score: number, order: "high" | "low" = "high") => timesOut(usual(sent, order)!, stored(order, score));

/** Made-up honest scores. */
const normal = (roll: () => number) => Math.sqrt(-2 * Math.log(roll())) * Math.cos(2 * Math.PI * roll());
const HONEST: Record<string, [order: "high" | "low", next: (roll: () => number) => number]> = {
  normal: ["high", (roll) => Math.round(1000 + 200 * normal(roll))],
  exponential: ["high", (roll) => Math.round(-1000 * Math.log(roll()))],
  "long tail (lognormal, sigma 1)": ["high", (roll) => Math.round(1000 * Math.exp(normal(roll)))],
  "very long tail (Pareto, alpha 1.5)": ["high", (roll) => Math.round(1000 * roll() ** (-1 / 1.5))],
  "times (lognormal, sigma 0.4)": ["low", (roll) => Math.round(60_000 * Math.exp(0.4 * normal(roll)))],
  "fewest tries (most need 2, few need 1)": ["low", (roll) => 1 + Math.floor(Math.log(roll()) / Math.log(0.3) + 0.95)],
  "tiny (0 to 5)": ["high", (roll) => Math.floor(6 * roll())],
  "tiny, mostly 0 (geometric, a half)": ["high", (roll) => Math.floor(Math.log(roll()) / Math.log(0.5))],
};
/** How many of 100,000 honest scores are marked, in one board of `size` after the other. */
function marked(name: string, size: number) {
  const [order, next] = HONEST[name]!;
  const [roll, found, all] = [dice(7), { 2: 0, 4: 0, 8: 0 }, 99_000];
  for (let n = 0; n < all; n += size) {
    const scores = Array.from({ length: size }, () => next(roll));
    const is = usual(scores, order)!;
    for (const score of scores) for (const least of [2, 4, 8] as const) if (timesOut(is, stored(order, score)) >= least) found[least]++;
  }
  return Object.fromEntries(Object.entries(found).map(([least, n]) => [least, (100 * n) / all]));
}

describe("what is usual", () => {
  it("marks few honest scores, whatever their shape", () => {
    const rates = Object.keys(HONEST).flatMap((name) => [30, 1000].map((size) => ({ name, size, ...marked(name, size) }) as { name: string; size: number; 2: number; 4: number; 8: number }));
    console.log(rates.map(({ name, size, ...at }) => `${name}, ${size} entries: ${[2, 4, 8].map((least) => `${least}: ${at[least as 2].toFixed(3)}%`).join("  ")}`).join("\n"));
    for (const { name, 2: two, 4: four, 8: eight } of rates) {
      expect(two, name).toBeGreaterThanOrEqual(four);
      expect(four, name).toBeGreaterThanOrEqual(eight);
      expect(four, name).toBeLessThan(name.startsWith("very") ? 4 : 1.5);
    }
  });

  it("knows nothing with 29 entries, and something with 30", () => {
    expect(usual(Array(29).fill(5))).toBeNull();
    expect(usual(Array(30).fill(5))).toEqual({ middle: 5, spread: 1, log: false });
  });

  it("does not divide by nothing where all are equal", () => {
    expect(times(Array(40).fill(100), 140)).toBe(4); // The least distance is a tenth of the middle.
    expect(times(Array(40).fill(70), 98)).toBe(4); // Exactly, or the edge would go by how a computer rounds.
    expect(times(Array(40).fill(0), 4)).toBe(4);
    expect(times(Array(40).fill(-100), -60)).toBe(4);
  });

  it("goes by times on another scale, because nobody is faster than nothing", () => {
    const honest = Array.from({ length: 100 }, (_, i) => 60_000 + 200 * i);
    expect(times(honest, 60_000, "low")).toBeLessThan(2);
    expect(times(honest, 5000, "low")).toBeGreaterThan(8);
    expect(times(Array(40).fill(60_000), 0, "low")).toBeGreaterThan(20);
    expect(times(Array(40).fill(60_000), 0, "low")).toBeLessThan(200); // And a finite number.
    // One step better is never far, also where the numbers are small.
    expect(times([1, 1, ...Array(25).fill(2), ...Array(13).fill(3)], 1, "low")).toBeCloseTo(1);
    expect(times(Array(40).fill(1), 0, "low")).toBeCloseTo(1);
    // One faked 0 does not change the scale for the others.
    expect(usual([...honest, 0], "low")!.log).toBe(true);
    // Fewer strokes than par: no times.
    expect(usual(Array.from({ length: 40 }, (_, i) => i - 30), "low")!.log).toBe(false);
    expect(times(Array.from({ length: 40 }, (_, i) => i - 30), 20, "low")).toBeLessThan(0); // The bad side is never marked.
  });

  it("finds a cheat, and three of thirty, and says plainly that it misses more than one in ten", () => {
    const honest = Array.from({ length: 27 }, (_, i) => 100 + i);
    expect(times([...honest, 9000, 9000, 9000], 9000)).toBeGreaterThan(20);
    expect(times([...honest, 9000, 9000, 9000, 9000], 9000)).toBeLessThan(2);
  });
});

/* ---- The marks ---- */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: `unusual ${name}`, jurisdiction: "eu" }), (app) => run(app.store));
const save = (store: Store, one: object) => saveBoards(store, [boardSchema.parse({ key: "b", title: "Board", mode: "best", ...one })], false, NOW) as any;
let keys = 0;
const score = (store: Store, player: string, value: number, { now = NOW, ...more }: Partial<SentEvent> & { now?: number; version?: number } = {}) =>
  (countEvent(store, { player, key: `k${keys++}`, at: now, scores: [{ board: "b", score: value, version: more.version }], ...more }, LOTS, now) as any).scores?.[0];
/** Honest entries from 100 to 129, or fewer. They come with an import, which marks nothing. */
const fill = (store: Store, n = 30, at = NOW, from = (i: number) => 100 + i) =>
  expect(importEntries(store, importBatch.parse({ board: "b", entries: Array.from({ length: n }, (_, i) => ({ player: `p${i}`, score: from(i), occurred_at: new Date(at).toISOString() })) }), LOTS, NOW)).toMatchObject({ counted: n });
const list = (store: Store) => listUnusual(store, boardFor(store, "b")!).map(({ player, period, score, place, times }) => ({ player, period, score, place, times }));
const who = (store: Store) => list(store).map(({ player }) => player);
const rows = (store: Store) => store.all("SELECT * FROM unusual");
const fine = (store: Store, player: string, period = "", now = NOW) => markFine(store, player, "b", period, now);

describe("a mark", () => {
  it("comes with a score far out, and only on a board with the setting", () =>
    inside("mark", (store) => {
      save(store, { unusual: 4 });
      fill(store);
      expect(score(store, "good", 135)).toEqual({ board: "b", period: "", result: "counted" });
      expect(score(store, "cheat", 9000)).toEqual({ board: "b", period: "", result: "counted", unusual: true });
      expect(list(store)).toEqual([{ player: "cheat", period: null, score: 9000, place: 1, times: expect.any(Number) }]);
      expect(countUnusual(store)).toEqual({ b: 1 });
      // A kept score is no news, and neither is an event that comes twice.
      expect(score(store, "cheat", 8000)).toMatchObject({ result: "kept" });
      expect(score(store, "cheat", 8000)).not.toHaveProperty("unusual");
      const twice = { player: "two", key: "same", at: NOW, scores: [{ board: "b", score: 9000 }] };
      expect(countEvent(store, twice, LOTS, NOW)).toMatchObject({ scores: [{ unusual: true }] });
      expect(countEvent(store, twice, LOTS, NOW)).toEqual({ duplicate: true });
      expect(rows(store)).toHaveLength(2);
      // It is in no log, and in no copy of ours.
      expect(JSON.stringify([lastEvents(store, NOW), store.all("SELECT * FROM event_log")])).not.toContain("unusual");
      expect(JSON.stringify([exportPart(store, null), exportPart(store, null, undefined, true)]).replaceAll('\\"unusual\\":4', "")).not.toMatch(/unusual|times|tenths/);
      expect(copyOf(store, "cheat")).toMatchObject({ unusual_scores: [{ board: "b", period: null, score: 9000 }] });
      expect(copyOf(store, "good")).not.toHaveProperty("unusual_scores");
    }));

  it("adds no row to an event while the setting is off, and few while it is on", () =>
    inside("rows", (store) => {
      save(store, {});
      fill(store);
      const cost = (player: string, value: number) => {
        score(store, player, value); // The first event makes the player and the counts of the day.
        // The log of the last events reads more with each one, so it is left out of the sum.
        let [read, asked] = [0, 0];
        const [all, written] = [store.all, store.today(NOW).rows_written];
        store.all = function (this: Store, query: string, ...values: SqlStorageValue[]) {
          const from = this.rowsRead;
          const rows = all.call(this, query, ...values);
          if (!query.includes("event_log")) read += this.rowsRead - from;
          if (/unusual/.test(query)) asked++;
          return rows;
        } as typeof store.all;
        score(store, player, value + 1);
        store.all = all;
        return { read, asked, written: store.today(NOW).rows_written - written };
      };
      const off = cost("a", 110);
      const [far, plain] = [cost("d", 9000), off.asked];
      expect([plain, far.asked]).toEqual([0, 0]);
      save(store, { unusual: 4 });
      const on = cost("b", 110);
      const marks = cost("c", 9000);
      console.log("rows of an event", { off, on, far, marks });
      expect(on.written).toBe(off.written);
      expect(on.read - off.read).toBe(1); // The entry. That there is no mark is no row.
      expect(marks.written - far.written).toBe(1);
    }));

  it("needs 30 entries, or a period before with 30", () =>
    inside("few", (store) => {
      save(store, { unusual: 4, period: "day" });
      fill(store, 28, NOW - 2 * DAY);
      expect(score(store, "a", 9000, { at: NOW - 2 * DAY })).not.toHaveProperty("unusual"); // The 29th.
      expect(score(store, "b", 9000, { at: NOW - 2 * DAY })).toHaveProperty("unusual"); // The 30th.
      // The first entries of the next day go by that day.
      expect(score(store, "c", 9000, { at: NOW - DAY })).toHaveProperty("unusual");
      expect(score(store, "d", 120, { at: NOW - DAY })).not.toHaveProperty("unusual");
      // One period back only: yesterday has two.
      expect(score(store, "e", 9000)).not.toHaveProperty("unusual");
      expect(list(store).map(({ player, period }) => [player, period])).toEqual([["b", "2026-12-21"], ["c", "2026-12-22"]]);
    }));

  it("keeps what is usual for 10 minutes", () =>
    inside("kept", (store) => {
      save(store, { unusual: 4 });
      fill(store);
      score(store, "a", 110);
      fill(store, 100, NOW, (i) => 9000 + i); // Everybody is that good now.
      expect(score(store, "b", 9000)).toHaveProperty("unusual");
      expect(score(store, "c", 9000, { now: NOW + 11 * MINUTE })).not.toHaveProperty("unusual");
      // The marked entry got better and is usual now, so its mark goes.
      expect(score(store, "b", 9050, { now: NOW + 11 * MINUTE })).not.toHaveProperty("unusual");
      expect(rows(store)).toEqual([]);
    }));

  it("reads times and totals the right way round", async () => {
    await inside("low", (store) => {
      save(store, { unusual: 4, order: "low" });
      fill(store, 30, NOW, (i) => 60_000 + 500 * i);
      expect(score(store, "slow", 900_000)).not.toHaveProperty("unusual");
      expect(score(store, "cheat", 1000)).toHaveProperty("unusual");
      expect(list(store)).toEqual([expect.objectContaining({ player: "cheat", score: 1000, place: 1 })]);
      expect(copyOf(store, "cheat")).toMatchObject({ unusual_scores: [{ score: 1000 }] });
    });
    await inside("total", (store) => {
      save(store, { unusual: 4, mode: "total" });
      fill(store);
      expect(score(store, "a", 100)).not.toHaveProperty("unusual");
      expect(score(store, "a", 900)).toHaveProperty("unusual"); // 1000 together.
      expect(list(store)).toMatchObject([{ player: "a", score: 1000 }]);
      expect(fine(store, "a")).toEqual({ fine: true });
      expect(score(store, "a", 1)).not.toHaveProperty("unusual"); // Or each event would bring it back.
      expect(score(store, "a", 5000)).toHaveProperty("unusual");
    });
  });

  it("stays away after a person said that it is fine, until there is a better score", () =>
    inside("fine", (store) => {
      save(store, { unusual: 4, period: "day" });
      fill(store);
      score(store, "a", 5000);
      expect(fine(store, "a", "2026-12-22")).toEqual({ fine: false }); // Another day.
      expect(fine(store, "nobody", "2026-12-23")).toEqual({ refused: "no_player" });
      expect(markFine(store, "a", "none", "", NOW)).toEqual({ refused: "unknown_board", board: "none" });
      expect(fine(store, "a", "2026-12-23")).toEqual({ fine: true });
      expect(fine(store, "a", "2026-12-23")).toEqual({ fine: false });
      expect(list(store)).toEqual([]);
      expect(copyOf(store, "a")).toMatchObject({ unusual_scores: [{ fine: true }] });
      expect(score(store, "a", 5000, { now: NOW + DAY })).not.toHaveProperty("unusual"); // As good as the one that is fine.
      expect(score(store, "a", 5001, { now: NOW + DAY })).toHaveProperty("unusual");
      expect(list(store)).toMatchObject([{ player: "a", period: "2026-12-24", score: 5001 }]);
      expect(removeEntry(store, "a", "b", "2026-12-23", NOW)).toEqual({ removed: 1 }); // Another entry than the marked one.
      expect(rows(store)).toHaveLength(1);
      // A guest whose mark is on another day and less far out leaves this one alone, and one that is further out takes its place.
      for (const [guest, value] of [["g1", 4000], ["g2", 7000]] as const) {
        expect(score(store, guest, value, { guest: true })).toHaveProperty("unusual");
        mergePlayers(store, "a", { guest, add: false }, guest, LOTS, NOW + DAY);
        expect(list(store)).toMatchObject([{ player: "a", score: Math.max(5001, value) }]);
        expect(rows(store)).toHaveLength(1);
      }
    }));

  it("follows the entry: a newer one that is usual takes it away, and so does its removal", () =>
    inside("entry", (store) => {
      save(store, { unusual: 4, mode: "latest" });
      importEntries(store, importBatch.parse({ board: "b", entries: Array.from({ length: 30 }, (_, i) => ({ player: `p${i}`, score: 100 + i, version: 1, occurred_at: new Date(NOW).toISOString() })) }), LOTS, NOW);
      expect(score(store, "a", 9000, { version: 1 })).toHaveProperty("unusual");
      expect(score(store, "a", 120, { version: 2 })).not.toHaveProperty("unusual");
      expect(rows(store)).toEqual([]);
      score(store, "a", 9000, { version: 3 });
      expect(removeEntry(store, "a", "b", "", NOW)).toEqual({ removed: 1 });
      expect(rows(store)).toEqual([]);
    }));

  it("goes with the player, with the setting, after 30 days, and when the player is hidden from everyone", () =>
    inside("gone", (store) => {
      const again = () => {
        save(store, { unusual: 4 });
        for (const one of ["a", "b"]) if (!score(store, one, 9000 + keys)?.unusual) throw new Error("not marked");
      };
      save(store, { unusual: 4 });
      fill(store);
      again();
      erase(store, "a", NOW, LOTS, NOW);
      expect(who(store)).toEqual(["b"]);
      hidePlayer(store, "b", "public", LOTS, NOW);
      expect(listUnusual(store, boardFor(store, "b")!)).toMatchObject([{ player: "b", hidden: "public" }]);
      hidePlayer(store, "b", "everyone", LOTS, NOW);
      expect(rows(store)).toEqual([]);
      expect(score(store, "b", 99_000)).toEqual({ board: "b", period: "", result: "counted" }); // Nobody else sees it.
      hidePlayer(store, "b", "nobody", LOTS, NOW);
      score(store, "b", 99_001);
      expect(rows(store)).toHaveLength(1);
      expect(save(store, { unusual: 5 })).toMatchObject({ saved: true });
      expect(rows(store)).toHaveLength(1);
      save(store, { title: "Left out" });
      expect(rows(store)).toHaveLength(1);
      save(store, { unusual: null });
      expect(rows(store)).toEqual([]);
      save(store, { unusual: 4 });
      score(store, "b", 99_002);
      clean(store, NOW + 29 * DAY);
      expect(rows(store)).toHaveLength(1);
      clean(store, NOW + 31 * DAY);
      expect(rows(store)).toEqual([]);
    }));

  it("keeps the 100 that are furthest out", () =>
    inside("most", (store) => {
      save(store, { unusual: 4 });
      fill(store);
      for (let i = 0; i < UNUSUAL.open; i++) expect(score(store, `c${i}`, 5000 + 100 * i)).toHaveProperty("unusual");
      expect(score(store, "less", 4000)).toHaveProperty("unusual"); // The answer is true, and the list is full of worse ones.
      expect(rows(store)).toHaveLength(100);
      expect(who(store)).not.toContain("less");
      score(store, "more", 90_000);
      expect(rows(store)).toHaveLength(100);
      expect(who(store)[0]).toBe("more");
      expect(who(store)).not.toContain("c0");
    }));

  it("goes along with a guest", () =>
    inside("merge", (store) => {
      save(store, { unusual: 4 });
      fill(store);
      const merge = (player: string, guest: string) => expect(mergePlayers(store, player, { guest, add: false }, `m${keys++}`, LOTS, NOW)).toEqual({ duplicate: false, hash: expect.any(String), at: expect.any(Number) }); // Each a little later than the one before.
      score(store, "g1", 5000, { guest: true });
      merge("new", "g1");
      expect(list(store)).toMatchObject([{ player: "new", score: 5000 }]);
      // The better entry stands, and its mark with it.
      score(store, "g2", 6000, { guest: true });
      merge("new", "g2");
      expect(list(store)).toMatchObject([{ player: "new", score: 6000 }]);
      score(store, "g3", 5500, { guest: true });
      merge("new", "g3");
      expect(list(store)).toMatchObject([{ player: "new", score: 6000 }]);
      expect(rows(store)).toHaveLength(1);
      // What a person called fine stays fine.
      score(store, "g4", 7000, { guest: true });
      fine(store, "g4");
      merge("new", "g4");
      expect(list(store)).toEqual([]);
      expect(rows(store)).toMatchObject([{ fine: 1, score: 7000 }]);
      expect(importEntries(store, importBatch.parse({ board: "b", entries: [{ player: "loaded", score: 9000, occurred_at: new Date(NOW).toISOString() }] }), LOTS, NOW)).toMatchObject({ counted: 1 });
      expect(rows(store)).toHaveLength(1); // An import marks nobody.
    }));

  it("forgets what was usual when an emptied board changes its order", () =>
    inside("order", (store) => {
      save(store, { unusual: 4, order: "low" });
      fill(store);
      score(store, "a", 110);
      for (const { id } of store.all<{ id: string }>("SELECT external_id AS id FROM player")) removeEntry(store, id, "b", "", NOW);
      expect(save(store, { unusual: 4, order: "high" })).toMatchObject({ saved: true });
      expect(score(store, "a", 1)).not.toHaveProperty("unusual");
      expect(inWords(boardFor(store, "b")!.settings)).toContain("at least 4 times further out than usual");
      // Also when single scores become totals.
      score(store, "a", 2);
      fill(store);
      score(store, "a", 110);
      for (const { id } of store.all<{ id: string }>("SELECT external_id AS id FROM player")) removeEntry(store, id, "b", "", NOW);
      expect(save(store, { unusual: 4, mode: "total" })).toMatchObject({ saved: true });
      expect(score(store, "a", 900)).not.toHaveProperty("unusual");
    }));

  it("ends 30 days after its first day, whatever happens to it meanwhile", async () => {
    await inside("end fine", (store) => {
      save(store, { unusual: 4 });
      fill(store);
      score(store, "a", 9000);
      expect(markFine(store, "a", "b", "", NOW + 29 * DAY)).toEqual({ fine: true });
      clean(store, NOW + 29 * DAY);
      expect(rows(store)).toHaveLength(1);
      clean(store, NOW + 31 * DAY);
      expect(rows(store)).toEqual([]);
    });
    await inside("end total", (store) => {
      save(store, { unusual: 4, mode: "total" });
      fill(store);
      score(store, "a", 9000);
      for (let day = 6; day < 30; day += 6) expect(score(store, "a", 1, { now: NOW + day * DAY })).toHaveProperty("unusual");
      expect(rows(store)).toMatchObject([{ score: 9004, at: NOW }]);
      clean(store, NOW + 31 * DAY);
      expect(rows(store)).toEqual([]);
    });
  });

  it("goes when an import or a merge replaces its entry", async () => {
    const load = (store: Store, player: string, value: number, version?: number) =>
      expect(importEntries(store, importBatch.parse({ board: "b", entries: [{ player, score: value, version, occurred_at: new Date(NOW).toISOString() }] }), LOTS, NOW)).toMatchObject({ counted: 1 });
    const merge = (store: Store, guest: string) => expect(mergePlayers(store, "a", { guest, add: true }, `m${keys++}`, LOTS, NOW)).toMatchObject({ duplicate: false });
    for (const how of ["import", "merge"]) {
      const replace = (store: Store, value: number, version?: number) => {
        if (how === "import") return load(store, "a", value, version);
        score(store, "g", 1, { guest: true, version: 0 });
        load(store, "g", value, version);
        merge(store, "g");
      };
      await inside(`latest ${how}`, (store) => {
        save(store, { unusual: 4, mode: "latest" });
        importEntries(store, importBatch.parse({ board: "b", entries: Array.from({ length: 30 }, (_, i) => ({ player: `p${i}`, score: 100 + i, version: 1, occurred_at: new Date(NOW).toISOString() })) }), LOTS, NOW);
        expect(score(store, "a", 9000, { version: 1 })).toHaveProperty("unusual");
        replace(store, 120, 2);
        expect([list(store), rows(store)]).toEqual([[], []]);
      });
      await inside(`moved ${how}`, (store) => {
        save(store, { unusual: 4, period: "day", one_period: true });
        fill(store, 30, NOW - DAY);
        expect(score(store, "a", 9000, { at: NOW - DAY })).toHaveProperty("unusual");
        replace(store, 9500);
        expect(store.all("SELECT period FROM entry JOIN player ON number = player WHERE external_id = 'a'")).toEqual([{ period: "2026-12-23" }]);
        expect([list(store), countUnusual(store)]).toEqual([[], {}]);
      });
    }
    // An entry that still stands keeps its mark, and so does a total that rose.
    await inside("stands", (store) => {
      save(store, { unusual: 4, mode: "total" });
      fill(store);
      score(store, "a", 9000);
      score(store, "g", 5, { guest: true });
      merge(store, "g");
      expect(list(store)).toMatchObject([{ player: "a", score: 9005 }]);
    });
  });

  it("is not cleared by a better score while too few entries say what is usual", () =>
    inside("unknown", (store) => {
      save(store, { unusual: 4, mode: "latest" });
      const at = (version: number, value: number, later: number) => score(store, "a", value, { version, now: NOW + later * MINUTE });
      importEntries(store, importBatch.parse({ board: "b", entries: Array.from({ length: 29 }, (_, i) => ({ player: `p${i}`, score: 100 + i, version: 1, occurred_at: new Date(NOW).toISOString() })) }), LOTS, NOW);
      expect(at(1, 9000, 0)).toHaveProperty("unusual");
      const [{ tenths }] = rows(store) as [{ tenths: number }];
      removeEntry(store, "p0", "b", "", NOW);
      expect(at(2, 9500, 11)).toHaveProperty("unusual");
      expect(rows(store)).toMatchObject([{ score: 9500, tenths, at: NOW }]);
      // A lower one is another matter: the old number would say something false about it.
      expect(at(3, 120, 12)).not.toHaveProperty("unusual");
      expect(rows(store)).toEqual([]);
      expect(at(4, 9000, 13)).not.toHaveProperty("unusual"); // No new mark either.
    }));

  it("says apart who hid the player", () =>
    inside("who hid", (store) => {
      save(store, { unusual: 4 });
      fill(store);
      score(store, "a", 9000);
      const line = () => listUnusual(store, boardFor(store, "b")!)[0];
      store.change(NOW, () => setSelfHidden(store, store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'a'")[0]!.number, true));
      expect(line()).toMatchObject({ hidden: "public" });
      expect(line()).not.toHaveProperty("hidden_by_you");
      hidePlayer(store, "a", "public", LOTS, NOW);
      expect(line()).toMatchObject({ hidden: "public", hidden_by_you: "public" });
    }));

  it("is something that players hear of in the notice", () =>
    inside("notice", (store) => {
      const off = readSetup(store);
      expect(turnsOn({ boards: [{ key: "b", unusual: 4 }] }, off)).toEqual(["unusual_scores"]);
      expect(turnsOn({ boards: [{ key: "b" }] }, off)).toEqual([]);
      expect(turnsOn({ boards: [{ key: "b", unusual: null }] }, { boards: [{ key: "b", unusual: 4 }] })).toEqual([]);
      for (const unusual of [1, 21, 2.5]) expect(boardSchema.safeParse({ key: "b", title: "B", mode: "best", unusual }).success).toBe(false);
    }));
});

/* ---- The calls ---- */

describe("who sees it", () => {
  const [ann, vic, zed] = ["ann", "vic", "zed"].map((name) => new Person(`${name}@unusual.test`)) as [Person, Person, Person];
  const agent = new Agent();
  let made: Awaited<ReturnType<typeof liveApp>>;
  let keyOf: Record<"send" | "read", string>;
  const at = () => `/api/apps/${made.app.id}`;
  const [as, said] = [api(), saidBy()];
  const v1 = async (secret: string, method: string, path: string, body?: object) => {
    const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": `u${keys++}` }, body: body && JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const event = (player: string, value: number) => ({ player, occurred_at: new Date().toISOString(), scores: [{ board: "b", score: value }] });

  beforeAll(async () => {
    for (const person of [ann, vic, zed]) await person.signIn();
    const idOf = async (person: Person) => (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(person.email).first<string>("id"))!;
    const { id: workspace } = (await env.DB.prepare("SELECT workspace AS id FROM member WHERE user = ? AND role = 'owner'").bind(await idOf(ann)).first<{ id: string }>())!;
    await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'viewer', 0)").bind(workspace, await idOf(vic)).run();
    const actor = { user: await idOf(ann), workspace, role: "owner" as const };
    made = await liveApp(actor);
    keyOf = { send: await secretFor(actor, made.app, "send"), read: await secretFor(actor, made.app, "read") };
    const boards = [{ key: "b", title: "Board", mode: "best", public: true, unusual: 4 }, { key: "game", title: "Game", mode: "best", public: true, unusual: 4, unchecked: true, run_code: true, least_seconds: 1, most: 1_000_000 }];
    expect((await v1(made.secret, "POST", "/boards", { boards })).status).toBe(200);
    for (const board of ["b", "game"]) expect((await v1(made.secret, "POST", "/import", { board, entries: Array.from({ length: 30 }, (_, i) => ({ player: `p${i}`, score: 100 + i, occurred_at: new Date().toISOString() })) })).status).toBe(200);
  });

  it("is the server, with a full key or one for sending, also in a batch", async () => {
    expect((await v1(made.secret, "POST", "/events", event("cheat", 9000))).body).toEqual({ duplicate: false, scores: [{ board: "b", period: "", result: "counted", unusual: true }] });
    expect((await v1(keyOf.send, "POST", "/events", { ...event("cheat", 9001), places: true })).body.scores).toEqual([{ board: "b", period: "", result: "counted", unusual: true, place: 1, of: 31 }]);
    expect((await v1(keyOf.send, "POST", "/events/batch", { events: [{ ...event("other", 8000), key: "x" }] })).body.results[0].scores[0]).toMatchObject({ unusual: true });
    expect((await v1(made.secret, "GET", "/boards/b/unusual")).body.list).toMatchObject([{ player: "cheat", place: 1, score: 9001 }, { player: "other", place: 2 }]);
    expect((await v1(keyOf.read, "GET", "/boards/b/unusual")).status).toBe(200);
    expect(await v1(keyOf.send, "GET", "/boards/b/unusual")).toMatchObject({ status: 403, body: { error: "key_only_sends" } });
    expect(await v1(made.secret, "GET", "/boards/none/unusual")).toMatchObject({ body: { error: "unknown_board" } });
  });

  it("is never a game, a player, a stranger or an agent", async () => {
    const open = async (method: string, path: string, body?: object, secret?: string) => {
      const res = await worker(`${SITE}/v1/public/${made.key}${path}`, { method, headers: { "Content-Type": "application/json", "Idempotency-Key": `g${keys++}`, ...(secret && { Authorization: `Bearer ${secret}` }) }, body: body && JSON.stringify(body) });
      return { status: res.status, text: await res.text() };
    };
    const { player, secret } = JSON.parse((await open("POST", "/players", {})).text);
    const { run } = JSON.parse((await open("POST", "/runs", { board: "game" }, secret)).text);
    await runInDurableObject(appObject(env, made.app), ({ store }) => void store.all("UPDATE run SET started = started - 60000"));
    expect(JSON.parse((await open("POST", "/events", { scores: [{ board: "game", score: 500_000, run }] }, secret)).text).scores).toEqual([{ board: "game", period: "", result: "counted" }]);
    // It is marked all the same.
    expect((await v1(made.secret, "GET", "/boards/game/unusual")).body.list).toMatchObject([{ player }]);
    expect((await v1(made.secret, "GET", `/players/${player}`)).body.unusual_scores).toHaveLength(1);
    const answers = [await open("GET", "/player", undefined, secret), ...(await Promise.all(["/boards/game/top", "/boards/game/view", "/boards/b/top", "/catalog"].map((path) => open("GET", path))))];
    for (const { status, text } of answers) {
      expect(status).toBe(200);
      expect(text).not.toMatch(/unusual|"times"/);
    }
    expect((await open("GET", "/boards/b/unusual")).status).toBe(404);

    await agent.ask(ann);
    const status = await agent.use("get_status", { app: made.app.id });
    expect(status.body.unusual_scores).toEqual({ b: 2, game: 1 });
    for (const [tool, more] of [["get_status", {}], ["list_events", {}], ["read_board", { board: "b" }], ["get_setup", {}]] as const) {
      const { text, isError } = await agent.use(tool, { app: made.app.id, ...more });
      expect([tool, isError]).toEqual([tool, false]);
      expect(text).not.toMatch(/"unusual": ?true|cheat|"times"/);
    }
  });

  it("is everybody in the studio, and only who may manage says that a score is fine", async () => {
    const { body } = await as(vic, "GET", `${at()}/boards/b/unusual`);
    expect(Object.keys(body)).toEqual(["board", "list"]);
    expect(body.list[0]).toEqual({ player: "cheat", handle: expect.any(String), label: expect.any(String), place: 1, period: null, score: 9001, times: expect.any(Number), at: expect.any(String) });
    const path = `${at()}/boards/b/unusual/fine`;
    expect(await said(vic, "POST", path, { player: "cheat", period: null })).toEqual([403, "not_allowed"]);
    // Another studio hears the same as for an app that is not there.
    expect((await said(zed, "GET", `${at()}/boards/b/unusual`))[0]).toBe(404);
    expect((await said(zed, "POST", path, { player: "cheat", period: null }))[0]).toBe(404);
    expect(await said(ann, "POST", path, { player: "made-up", period: null })).toEqual([404, "no_player"]);
    expect((await said(ann, "POST", path, { player: "cheat", period: null, more: 1 }))[0]).toBe(400);
    expect((await as(ann, "POST", path, { player: "p1", period: null })).body).toEqual({ fine: false });
    expect((await as(ann, "POST", path, { player: "cheat", period: null })).body).toEqual({ fine: true });
    expect((await as(ann, "GET", `${at()}/boards/b/unusual`)).body.list.map((one: any) => one.player)).toEqual(["other"]);
  });

  it("is not for a game that is made for children", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO profile (app, words, created, changed) VALUES (?, ?, 0, 0)").bind(made.app.id, JSON.stringify({ for_children: true })).run();
    const { status, body } = await v1(made.secret, "POST", "/boards", { boards: [{ key: "kids", title: "Kids", mode: "best", unusual: 4 }] });
    expect([status, body.error]).toEqual([409, "not_for_children"]);
  });
});
