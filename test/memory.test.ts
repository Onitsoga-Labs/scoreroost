import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { DAY, HOUR } from "../worker/app-object/day";
import { erase, remove } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { hidePlayer, setHidden } from "../worker/app-object/hidden";
import { importEntries } from "../worker/app-object/import";
import { mergePlayers } from "../worker/app-object/merge";
import { removeEntry, withPlaces } from "../worker/app-object/person";
import { countEvent } from "../worker/app-object/score";
import { type Store, iso } from "../worker/app-object/store";
import { firstTimer, runDue } from "../worker/app-object/timer";
import { top, view } from "../worker/app-object/view";
import { type App, createApp, createTestApp } from "../worker/apps";
import { board as boardSchema, importBatch } from "../worker/schemas";
import { madeStudio } from "./agent";
import { room } from "./room";

/* What the store keeps in memory of `tally` and `event_log` is what the tables say, whatever happens. All players are made up. */

const NOW = Date.parse("2038-12-22T12:20:00Z"); // A Wednesday in the future, because no real alarm can be set in the past.
const LOTS = room(1e9);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: `memory ${name}`, jurisdiction: "eu" }), (app) => run(app.store));
const save = (store: Store, ...list: object[]) => expect(saveBoards(store, list.map((one) => boardSchema.parse({ title: "B", mode: "best", ...one })), false, Date.now())).toMatchObject({ saved: true });
const boardsOf = (store: Store) => store.all<{ key: string }>("SELECT key FROM board").map(({ key }) => boardFor(store, key)!);
let keys = 0;
const send = (store: Store, player: string, scores: object[], more: object = {}) => countEvent(store, { player, key: `k${keys++}`, at: Date.now(), scores: scores as never, ...more }, LOTS, Date.now()) as any;

/** Always the same numbers for the same seed, so that a failure comes again. */
function dice(seed: number) {
  return (below: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * below);
  };
}

const BOARDS = [
  { key: "best", segment: true },
  { key: "total", mode: "total", period: "day", closes_after: 7 * 24 * 60 },
  { key: "one", mode: "latest", period: "day", one_period: true, closes_after: 7 * 24 * 60, segment: true },
  { key: "tied", ties: "tiebreak", tiebreak_order: "low", order: "low", list_from: 900_000 },
  { key: "hot", period: "last_24_hours", segment: true },
];
type Entry = { board: number; player: number; period: string; segment: string | null; score: number; tiebreak: number };

/** Every part that memory holds is the one in the table. Says how many it holds. */
function checkSteps(store: Store) {
  let held = 0;
  const days = ["", ...Array.from({ length: 12 }, (_, i) => iso(NOW + (i - 6) * DAY).slice(0, 10))];
  for (const { id } of boardsOf(store))
    for (const board of [id, -id])
      for (const period of days)
        for (const segment of ["", "PT", "US"]) {
          const known = store.steps.of(board, period, segment);
          if (!known) continue;
          held++;
          const rows = store.all<{ step: number; count: number }>("SELECT step, count FROM tally WHERE board = ? AND period = ? AND segment = ? ORDER BY step", board, period, segment);
          expect([...known].sort(([a], [b]) => a - b), `${board} ${period} ${segment}`).toEqual(rows.map(({ step, count }) => [step, count]));
        }
  return held;
}

/** The places of everybody are those of a plain count of the entries. It also fills the memory. */
function checkPlaces(store: Store) {
  const all = store.all<Entry & { id: string }>("SELECT entry.*, external_id AS id FROM entry JOIN player ON number = player");
  for (const board of boardsOf(store)) {
    const { list_from, ties, one_period } = board.settings;
    const lowest = list_from === null ? -Infinity : -list_from; // Only `tied` has one, and there less is better.
    const mine = all.filter((entry) => entry.board === board.id);
    const periods = [...new Set(mine.map(({ period }) => period))];
    for (const part of [...periods.map((period) => [period]), ...(one_period && periods.length > 1 ? [periods] : [])]) {
      for (const segment of board.settings.segment ? [undefined, "PT"] : [undefined]) {
        const entries = mine.filter((entry) => part.includes(entry.period) && (!segment || entry.segment === segment) && entry.score >= lowest);
        const want = entries.map((entry) => [entry.id, 1 + entries.filter((other) => other.score > entry.score || (ties === "tiebreak" && other.score === entry.score && other.tiebreak > entry.tiebreak)).length]);
        const got = top(store, board, { periods: part, segment }, 1000);
        expect(got.of).toBe(entries.length);
        expect(Object.fromEntries(got.list.map(({ player, place }) => [player, place])), `${board.key} ${part} ${segment}`).toEqual(Object.fromEntries(want));
      }
      // Who is hidden from everyone sees themself among the others, and the pool below 0 is its own part.
      for (const { id, score, tiebreak, period } of all.filter((entry) => entry.board === -board.id && part.length === 1 && entry.period === part[0])) {
        const others = mine.filter((entry) => entry.period === period && entry.score >= lowest);
        if (score >= lowest) expect(view(store, board, { periods: part }, id).place).toBe(1 + others.filter((other) => other.score > score || (ties === "tiebreak" && other.score === score && other.tiebreak > tiebreak)).length);
        top(store, { ...board, id: -board.id }, { periods: part }, 1);
      }
    }
  }
}

/** The log as a store that just woke up would go on with it. */
const slots = (store: Store) => store.all<{ slot: number; number: number }>("SELECT slot, number FROM event_log ORDER BY number");
const checkLog = (store: Store) => store.logged && expect(store.logged).toEqual(slots(store));

/** Everything that changes a board. */
function step(store: Store, random: (below: number) => number) {
  const who = () => `p${random(14)}`;
  const pick = <T>(from: T[]) => from[random(from.length)]!;
  const at = () => Date.now() - random(2 * DAY);
  const event = (player = who()) =>
    send(store, player, BOARDS.filter(() => random(2)).map(({ key }) => ({ board: key, score: random(pick([4, 3000, 2_000_000])), ...(key === "tied" && { tiebreak: random(5) }) })), { at: at(), segment: pick(["PT", "US", undefined]) });
  const kinds: Record<string, () => unknown> = {
    event,
    more: event,
    again: event,
    refused: () => send(store, who(), [{ board: "nope", score: 1 }]),
    fails: () =>
      expect(() =>
        store.change(Date.now(), () => {
          const { id: number, ...board } = boardFor(store, "best")!;
          const [entry] = store.all<Entry>("SELECT * FROM entry WHERE board = ? LIMIT 1", number);
          if (entry) hidden(store, entry.player, { id: number, ...board });
          throw new Error("no");
        }),
      ).toThrow("no"),
    undone: () => store.undone(() => void (boardFor(store, "best") && store.all("SELECT 1 FROM entry").length && hidden(store, store.all<Entry>("SELECT * FROM entry LIMIT 1")[0]!.player, boardFor(store, "best")!))),
    merge: () => mergePlayers(store, who(), { guest: who(), add: random(2) > 0, any: true, keep: pick(["player", "guest"]) }, `m${keys++}`, LOTS, Date.now()),
    hide: () => hidePlayer(store, who(), pick(["everyone", "public"]), LOTS, Date.now()),
    show: () => hidePlayer(store, who(), "nobody", LOTS, Date.now()),
    remove: () => {
      const [one] = store.all<{ key: string; period: string; id: string }>("SELECT key, period, external_id AS id FROM entry JOIN board ON board.id = abs(entry.board) JOIN player ON number = player LIMIT 1 OFFSET ?", random(20));
      if (one) expect(removeEntry(store, one.id, one.key, one.period, Date.now())).toEqual({ removed: 1 });
    },
    erase: () => erase(store, who(), Date.now(), LOTS, Date.now()),
    load: () => importEntries(store, importBatch.parse({ board: "best", entries: [{ player: who(), score: random(9000), occurred_at: iso(at()) }] }), LOTS, Date.now()),
    later: () => {
      vi.setSystemTime(Date.now() + random(5) * HOUR);
      for (let due; (due = firstTimer(store)) !== null && due <= Date.now(); ) store.change(Date.now(), () => runDue(store, Date.now()));
      while (clean(store, Date.now()));
    },
  };
  const kind = pick(Object.keys(kinds));
  kinds[kind]!();
  return kind;
}
/** Moves the entries of a player to the other pool, in a change that is about to be undone, and looks at the result. */
function hidden(store: Store, player: number, board: NonNullable<ReturnType<typeof boardFor>>) {
  const [{ hidden_dev }] = store.all<{ hidden_dev: number }>("SELECT hidden_dev FROM player WHERE number = ?", player) as [{ hidden_dev: number }];
  setHidden(store, player, hidden_dev === 2 ? 0 : 2);
  top(store, board, { periods: [""] }, 5);
  top(store, { ...board, id: -board.id }, { periods: [""] }, 5);
}

describe("the steps in memory", () => {
  it("are those of the table after each of many random steps, and every place is that of a plain count", async () => {
    const seen = new Set<string>();
    let held = 0;
    for (let seed = 1; seed <= 6; seed++) {
      vi.setSystemTime(NOW);
      const copy = await inside(`random ${seed}`, (store) => {
        save(store, ...BOARDS);
        const random = dice(seed);
        for (let i = 0; i < 120; i++) {
          const kind = step(store, random);
          seen.add(kind);
          held += checkSteps(store);
          checkLog(store);
          if (i % 2) checkPlaces(store); // Not after each one: a part that nobody read since is a case too.
        }
        checkPlaces(store);
        const lines: string[] = [];
        for (let next: string | null = null, first = true; first || next !== null; first = false) {
          const piece = exportPart(store, next);
          lines.push(...piece.lines);
          next = piece.next;
        }
        return lines;
      });
      await inside(`restored ${seed}`, (store) => {
        for (let i = 0; i < copy.length; i += 7) {
          restorePart(store, copy.slice(i, i + 7), Date.now());
          checkSteps(store);
          checkPlaces(store);
        }
      });
    }
    expect(seen.size).toBe(13);
    expect(held).toBeGreaterThan(2000);
  });

  it("make a second place cheap, also after a score", () =>
    inside("cheap", (store) => {
      save(store, { key: "b" });
      for (let i = 0; i < 1500; i++) send(store, `p${i}`, [{ board: "b", score: 1000 + ((i * 7919) % 899_981) }]);
      const reads = (run: () => void) => {
        const before = store.rowsRead;
        run();
        return store.rowsRead - before;
      };
      const place = () => withPlaces(store, "p7", [{ board: "b", period: "", result: "counted" }]);
      store.forget();
      expect(reads(place)).toBeGreaterThan(800);
      const first = place();
      send(store, "p7", [{ board: "b", score: 1 }]); // The log is read once too.
      expect(reads(place)).toBeLessThan(20);
      expect(reads(() => (send(store, "p7", [{ board: "b", score: 950_000 }]), place()))).toBeLessThan(40);
      expect([first[0]!.of, place()[0]]).toEqual([1500, expect.objectContaining({ place: 1, of: 1500 })]);
    }));

  it("have an end, in steps and in parts, and keep no part that nobody has", () =>
    inside("bound", (store) => {
      const { steps } = store;
      const part = (size: number) => new Map(Array.from({ length: size }, (_, i) => [i, 1]));
      const held = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => steps.of(from + i, "", "")).filter(Boolean).length;
      steps.keep(1, "", "", part(0));
      steps.keep(2, "", "", part(100_001)); // More than all may be together.
      expect(held(0, 3)).toBe(0);
      for (let i = 0; i < 5000; i++) steps.keep(i, "", "", part(1));
      expect(held(0, 5000)).toBeLessThan(1000);
      steps.clear();
      for (let i = 0; i < 4; i++) steps.keep(i, "", "", part(30_000));
      expect([held(0, 3), held(3, 4)]).toEqual([0, 1]);
      // What scores add counts too.
      for (let i = 0; i < 70_000; i++) steps.move(3, "", "", -1 - i, 1);
      expect(held(3, 4)).toBe(0);
    }));

  it("go when a test app is emptied, and so does the log", async () => {
    await madeStudio("memory");
    const actor = { user: "owner of memory", workspace: "memory", role: "owner" as const };
    const test = (await createTestApp(env, actor, (await createApp(env.DB, actor, "Game"))!)) as App;
    const object = appObject(env, test);
    const fill = ({ store }: { store: Store }) => {
      save(store, { key: "b" });
      for (let i = 0; i < 5; i++) send(store, `p${i}`, [{ board: "b", score: i }]);
      const { of } = top(store, boardFor(store, "b")!, { periods: [""] }, 9);
      checkSteps(store);
      return [of, slots(store).length, store.logged?.length];
    };
    expect(await runInDurableObject(object, fill)).toEqual([5, 5, 5]);
    expect(await object.resetClock(LOTS)).toMatchObject({ ahead_minutes: 0 });
    expect(await runInDurableObject(object, fill)).toEqual([5, 5, 5]);
    await object.wipe();
    expect(await runInDurableObject(object, fill)).toEqual([5, 5, 5]);
  });
});

describe("the log in memory", () => {
  it("writes the lines that a store without memory writes, through a failed change, a deletion and a clean-up", async () => {
    const run = (name: string, forgets: boolean) =>
      inside(name, (store) => {
        vi.setSystemTime(NOW);
        keys = 0;
        save(store, { key: "b" });
        const events = (count: number) => {
          for (let i = 0; i < count; i++) {
            if (forgets) store.logged = undefined;
            send(store, `p${i % 7}`, [{ board: i % 5 ? "b" : "nope", score: i }]);
            checkLog(store);
          }
        };
        events(250);
        expect(() => store.change(Date.now(), () => removeAndFail(store))).toThrow();
        events(3);
        erase(store, "p3", Date.now(), LOTS, Date.now());
        events(20);
        vi.setSystemTime(NOW + 8 * DAY);
        events(10);
        while (clean(store, Date.now()));
        events(150);
        return store.all("SELECT slot, number, event_json, result, reason, time FROM event_log ORDER BY slot");
      });
    const lines = await run("log", false);
    expect(lines.length).toBeGreaterThan(100);
    expect(lines).toEqual(await run("log forgets", true));
  });

  it("reads few rows for an event when both circles are full", () =>
    inside("log rows", (store) => {
      save(store, { key: "b" });
      for (let i = 0; i < 220; i++) send(store, "p", [{ board: i % 2 ? "b" : "nope", score: i }]);
      expect(slots(store).length).toBe(200);
      const before = store.rowsRead;
      send(store, "p", [{ board: "b", score: 1000 }]);
      expect(store.rowsRead - before).toBeLessThan(40);
    }));
});

/** Deletes lines of the log as the deletion of a player does, and fails. */
function removeAndFail(store: Store) {
  remove(store, store.all<{ number: number; id: string }>("SELECT number, external_id AS id FROM player WHERE external_id = 'p1'"));
  throw new Error("no");
}
