import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { type Board, boardFor, inWords, listBoards, saveBoards } from "../worker/app-object/board";
import { importEntries } from "../worker/app-object/import";
import { outside, periodOf } from "../worker/app-object/period";
import { withPlaces } from "../worker/app-object/person";
import { playerFor } from "../worker/app-object/player";
import { stepOf, stored } from "../worker/app-object/schema";
import { type GameEvent, countEvent, enter } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { type Part, among, buckets, periods, top, view } from "../worker/app-object/view";
import { formatScore } from "../worker/app-object/format";
import { birdName } from "../worker/bird-name";
import { board as boardInput, importBatch, setup as setupSchema } from "../worker/schemas";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
// The objects read the real clock too, so it stands at that day for the whole file.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
const HOUR = 3_600_000;
const LOTS = room(1e9);
type Settings = Omit<z.input<typeof boardInput>, "key" | "title">;

const inside = (name: string, run: (store: Store, storage: DurableObjectStorage) => void) =>
  runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app, state) => run(app.store, state.storage));

function addBoard(store: Store, key: string, settings: Settings) {
  saveBoards(store, [boardInput.parse({ key, title: key, ...settings })], false, NOW);
  return boardFor(store, key)!;
}

let keys = 0;
/** One result on one board. */
const send = (store: Store, board: string, player: string, score: number, more: Partial<GameEvent> & { tiebreak?: number; version?: number; period?: string; now?: number } = {}) => {
  const { tiebreak, version, period, now = NOW, ...event } = more;
  return countEvent(store, { player, key: `k${keys++}`, at: now, scores: [{ board, score, tiebreak, version, period }], ...event }, LOTS, now);
};
const outcome = (answer: ReturnType<typeof countEvent>) => ("scores" in answer ? answer.scores.map((s) => s.reason ?? s.result).join() : JSON.stringify(answer));
const entries = (store: Store) => store.all<{ player: number; board: number; period: string; segment: string | null; score: number; tiebreak: number }>("SELECT * FROM entry");

/** The tallies must always equal a fresh count of the entries. */
function checkTallies(store: Store, boards: Board[]) {
  const fresh = new Map<string, number>();
  for (const entry of entries(store)) {
    const board = boards.find((b) => b.id === entry.board)!;
    for (const segment of entry.segment ? ["", entry.segment] : [""]) {
      const add = (...key: unknown[]) => fresh.set(key.join("|"), (fresh.get(key.join("|")) ?? 0) + 1);
      add(board.id, entry.period, segment, stepOf(entry.score, board.settings.buckets).step);
      if (board.settings.ties === "tiebreak") add(board.id, entry.period, segment, entry.score, stepOf(entry.tiebreak).step, "tie");
    }
  }
  const kept = new Map<string, number>();
  for (const r of store.all("SELECT * FROM tally")) kept.set([r.board, r.period, r.segment, r.step].join("|"), r.count as number);
  for (const r of store.all("SELECT * FROM tally_tie")) kept.set([r.board, r.period, r.segment, r.score, r.step, "tie"].join("|"), r.count as number);
  expect(Object.fromEntries([...kept].sort())).toEqual(Object.fromEntries([...fresh].sort()));
}

describe("one event", () => {
  it("counts on ten boards at once, and a resend changes nothing", () =>
    inside("ten", (store) => {
      const boards = Array.from({ length: 10 }, (_, i) => addBoard(store, `b${i}`, { mode: "best", segment: true }));
      const event: GameEvent = { player: "p", key: "once", at: NOW, segment: "PT", scores: boards.map((b, i) => ({ board: b.key, score: i })) };
      expect(outcome(countEvent(store, event, LOTS, NOW))).toBe(Array(10).fill("counted").join());
      const before = [entries(store), store.all("SELECT * FROM event_log"), store.all("SELECT * FROM usage_day")];
      expect(countEvent(store, event, LOTS, NOW + HOUR)).toEqual({ duplicate: true });
      expect([entries(store), store.all("SELECT * FROM event_log"), store.all("SELECT * FROM usage_day")]).toEqual(before);
      checkTallies(store, boards);
      // The same key from another player is another event.
      expect(outcome(countEvent(store, { ...event, player: "q" }, LOTS, NOW))).toContain("counted");
    }));

  it("is refused as a whole when it cannot be right, so the same key works after the fix", () =>
    inside("wrong", (store) => {
      addBoard(store, "good", { mode: "best" });
      addBoard(store, "newest", { mode: "latest" });
      addBoard(store, "race", { mode: "best", ties: "tiebreak" });
      addBoard(store, "daily", { mode: "first", period: "day" });
      const one = (score: GameEvent["scores"][number]) => countEvent(store, { player: "p", key: "same", at: NOW, scores: [{ board: "good", score: 1 }, score] }, LOTS, NOW);
      expect(one({ board: "nope", score: 1 })).toEqual({ refused: "unknown_board", board: "nope" });
      expect(one({ board: "newest", score: 1 })).toEqual({ refused: "version_missing", board: "newest" });
      expect(one({ board: "race", score: 1 })).toEqual({ refused: "tiebreak_missing", board: "race" });
      for (const period of ["2026-02-30", "2026-12", "today", "2026-12-23T00:00:00Z"]) expect(one({ board: "daily", score: 1, period })).toEqual({ refused: "bad_period", board: "daily" });
      expect(one({ board: "good", score: 1, period: "2026-12-23" })).toEqual({ refused: "bad_period", board: "good" });
      expect([entries(store), store.all("SELECT * FROM player"), store.all("SELECT * FROM event_key")]).toEqual([[], [], []]);
      expect(store.all("SELECT reason FROM event_log").length).toBe(8);
      expect(outcome(one({ board: "good", score: 2 }))).toBe("counted,counted");
      const [usage] = store.all("SELECT events, players, refused_json FROM usage_day");
      expect({ ...usage, refused_json: JSON.parse(usage!.refused_json as string) }).toEqual({
        events: 9,
        players: 1,
        refused_json: { unknown_board: 1, version_missing: 1, tiebreak_missing: 1, bad_period: 5 },
      });
    }));

  it("goes by when it happened, not when it arrived", () =>
    inside("clock", (store) => {
      addBoard(store, "daily", { mode: "first", period: "day" });
      expect(outcome(send(store, "daily", "queue", 1, { at: NOW - 13 * HOUR }))).toBe("counted"); // It waited past midnight.
      expect(entries(store)[0]!.period).toBe("2026-12-22");
      expect(send(store, "daily", "old", 1, { at: NOW - 7 * DAY - 1 })).toEqual({ refused: "too_old" });
      expect(outcome(send(store, "daily", "old", 1, { at: NOW - 7 * DAY }))).toBe("counted");
      expect(send(store, "daily", "ahead", 1, { at: NOW + 5 * 60_000 + 1 })).toEqual({ refused: "in_the_future" });
      expect(outcome(send(store, "daily", "ahead", 1, { at: NOW + 5 * 60_000 }))).toBe("counted");
    }));

  it("lands only while its period is open", () =>
    inside("window", (store) => {
      addBoard(store, "daily", { mode: "first", period: "day", opens_before: 14 * 60, closes_after: 60 * 60 });
      const at = (time: string) => outcome(send(store, "daily", `p${keys}`, 1, { period: "2026-12-21", at: Date.parse(time), now: Date.parse(time) }));
      expect(at("2026-12-20T09:59:59.999Z")).toBe("not_open_yet");
      expect(at("2026-12-20T10:00:00Z")).toBe("counted");
      expect(at("2026-12-24T12:00:00Z")).toBe("counted");
      expect(at("2026-12-24T12:00:00.001Z")).toBe("closed");
      expect(entries(store).length).toBe(2);
    }));

  it("puts a run from Sunday to Monday in the week that the event names", () =>
    inside("week", (store) => {
      addBoard(store, "week", { mode: "best", period: "week", closes_after: 60 });
      const monday = Date.parse("2026-12-21T00:20:00Z");
      expect(send(store, "week", "p", 1, { at: monday, now: monday, period: "2026-12-20" })).toMatchObject({ refused: "bad_period" }); // A Sunday.
      expect(outcome(send(store, "week", "p", 9, { at: monday, now: monday, period: "2026-12-14" }))).toBe("counted");
      expect(outcome(send(store, "week", "p", 3, { at: monday, now: monday }))).toBe("counted");
      expect(entries(store).map((e) => [e.period, e.score])).toEqual([["2026-12-14", 9], ["2026-12-21", 3]]);
    }));

  it("stops at the rows of the day, and starts again at midnight UTC", () =>
    inside("budget", (store) => {
      addBoard(store, "b", { mode: "best" });
      let rows = 1e9;
      const go = (now: number) => countEvent(store, { player: "p", key: `b${keys++}`, at: now, scores: [{ board: "b", score: keys }] }, { ...LOTS, rows }, now);
      expect([go(NOW), go(NOW), go(NOW)].map(outcome)).toEqual(["counted", "counted", "counted"]);
      const lines = () => store.all("SELECT day, events, rows_written, refused_json FROM usage_day ORDER BY day");
      rows = lines()[0]!.rows_written as number;
      expect(go(NOW)).toEqual({ refused: "over_budget", level: "app", product: "rows_written" });
      const before = lines(); // The first refusal is written at once, so that the desk hears of it.
      expect(before).toMatchObject([{ events: 3, refused_json: '{"over_budget":1}' }]);
      expect(go(NOW)).toMatchObject({ refused: "over_budget" });
      expect(lines()).toEqual(before); // A loop that goes on costs no rows.
      // The next day counts from zero, and the refusals stay with the day they belong to.
      expect(outcome(go(NOW + DAY))).toBe("counted");
      expect(lines().map(({ day, events, refused_json }) => [day, events, refused_json])).toEqual([
        ["2026-12-23", 3, '{"over_budget":2}'],
        ["2026-12-24", 1, "{}"],
      ]);
      expect(outcome(go(NOW + DAY))).toBe("counted");
    }));

  it("stops at the rows too, because one event can write a hundred", () =>
    inside("rows", (store) => {
      for (let i = 0; i < 10; i++) addBoard(store, `b${i}`, { mode: "latest", period: "day", one_period: true, ties: "tiebreak", segment: true, closes_after: 10_000 });
      let sent = 0;
      for (; sent < 100; sent++) {
        const scores = Array.from({ length: 10 }, (_, i) => ({ board: `b${i}`, score: sent, tiebreak: sent, version: sent, period: `2026-12-2${sent % 3}` }));
        if ("refused" in countEvent(store, { player: "p", key: `k${sent}`, at: NOW, segment: `s${sent}`, scores }, room(100), NOW)) break;
      }
      expect(sent).toBeGreaterThan(20);
      expect(sent).toBeLessThan(40); // 100 events may write 3,000 rows.
    }));

  it("keeps the last 100 events", () =>
    inside("log", (store) => {
      addBoard(store, "b", { mode: "best" });
      for (let i = 0; i < 203; i++) send(store, "b", `p${i}`, i); // All in one millisecond.
      const log = store.all<{ event_json: string }>("SELECT event_json FROM event_log ORDER BY number DESC").map((row) => JSON.parse(row.event_json).player);
      expect([log.length, log[0], log.at(-1)]).toEqual([100, "p202", "p103"]);
    }));

  describe("the two circles of the log", () => {
    const boards = (store: Store) => [addBoard(store, "b", { mode: "best" }), addBoard(store, "daily", { mode: "first", period: "day" })];
    const KINDS = {
      taken: (store: Store) => send(store, "b", "p", 1),
      whole: (store: Store) => send(store, "nope", "p", 1), // Refused as a whole.
      part: (store: Store) => countEvent(store, { player: "p", key: `k${keys++}`, at: NOW, scores: [{ board: "b", score: 1 }, { board: "daily", score: 1, period: "2026-12-30" }] }, LOTS, NOW),
    };
    const lines = (store: Store, where = "1") => store.all<{ slot: number; number: number }>(`SELECT slot, number FROM event_log WHERE ${where} ORDER BY number`);
    const numbers = (store: Store, where: string) => lines(store, where).map(({ number }) => number);
    const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

    it("keeps a refusal while a busy app sends hundreds of good events, and the other way around", () =>
      inside("circles", (store) => {
        boards(store);
        expect(outcome(KINDS.part(store))).toBe("counted,not_open_yet");
        KINDS.whole(store);
        for (let i = 0; i < 250; i++) KINDS.taken(store);
        expect(lines(store, "slot >= 100")).toEqual([{ slot: 100, number: 0 }, { slot: 101, number: 1 }]);
        expect(numbers(store, "slot < 100")).toEqual(range(152, 252));
        for (let i = 0; i < 125; i++) (KINDS.whole(store), KINDS.part(store));
        expect(numbers(store, "slot < 100")).toEqual(range(152, 252));
        expect(numbers(store, "slot >= 100")).toEqual(range(402, 502));
        expect(lines(store).length).toBe(200);
      }));

    it("fills both evenly, whatever the order in which they come", () =>
      inside("circles even", (store) => {
        boards(store);
        for (let i = 0; i < 600; i++) KINDS[i % 2 ? "taken" : i % 4 ? "whole" : "part"](store); // Every second number is a refusal.
        expect(numbers(store, "slot < 100")).toEqual(range(200, 300).map((n) => n * 2 + 1));
        expect(numbers(store, "slot >= 100")).toEqual(range(200, 300).map((n) => n * 2));
      }));

    it("goes on with a log from before there were two, and fills a gap before it drops a line", () =>
      inside("circles old", (store) => {
        boards(store);
        // As it was written then: one circle, the slot is the number modulo 100, and each fifth event was refused.
        for (const n of range(150, 250)) store.all("INSERT INTO event_log VALUES (?, ?, '{}', ?, ?, ?)", n % 100, n, n % 5 ? "[]" : "refused", n % 5 ? null : "closed", NOW);
        KINDS.whole(store);
        KINDS.taken(store);
        expect(lines(store, "number >= 250")).toEqual([{ slot: 100, number: 250 }, { slot: 50, number: 251 }]); // The place of 150, the oldest.
        store.all("DELETE FROM event_log WHERE number = 200");
        store.logged = undefined; // As the deletion of a player does.
        KINDS.taken(store);
        expect(lines(store, "slot = 0")).toEqual([{ slot: 0, number: 252 }]);
        expect(numbers(store, "slot < 100")[0]).toBe(151);
        for (let i = 0; i < 99; i++) KINDS.taken(store);
        expect(numbers(store, "slot < 100")).toEqual(range(252, 352)); // The refusals of the old circle left it.
        expect(numbers(store, "slot >= 100")).toEqual([250]);
      }));

    it("writes one row for a line, in an empty circle and in a full one", () =>
      inside("circles rows", (store) => {
        boards(store);
        const cost = (kind: keyof typeof KINDS) => {
          const before = store.today(NOW).rows_written;
          KINDS[kind](store);
          return store.today(NOW).rows_written - before;
        };
        KINDS.taken(store); // The first event of a player writes more.
        const first = { taken: cost("taken"), whole: cost("whole"), part: cost("part") };
        expect(first.whole).toBe(2); // The line, and the count of the day.
        for (let i = 0; i < 110; i++) (KINDS.taken(store), KINDS.whole(store));
        expect({ taken: cost("taken"), whole: cost("whole"), part: cost("part") }).toEqual(first);
      }));
  });

  it("counts each player once a day and once a month", () =>
    inside("active", (store) => {
      addBoard(store, "b", { mode: "best" });
      for (const day of ["2026-12-30T10:00:00Z", "2026-12-30T11:00:00Z", "2026-12-31T10:00:00Z", "2027-01-01T10:00:00Z"]) {
        const now = Date.parse(day);
        send(store, "b", "p", 1, { now });
        if (day > "2026-12-31") send(store, "b", "q", 1, { now });
      }
      expect(store.all("SELECT day, players, month_players FROM usage_day WHERE players ORDER BY day")).toEqual([
        { day: "2026-12-30", players: 1, month_players: 1 },
        { day: "2026-12-31", players: 2, month_players: 1 },
        { day: "2027-01-01", players: 2, month_players: 2 },
      ]);
    }));

  it("keeps what comes with a result, and gives it back", () =>
    inside("extras", (store) => {
      const board = addBoard(store, "b", { mode: "best", order: "low" });
      send(store, "b", "p", 9, { look: { avatar: 1 }, at: NOW - 3000 });
      countEvent(store, { player: "p", key: "show", at: NOW - 2000, look: { avatar: 2 }, scores: [{ board: "b", score: 8, tiebreak: 5, show: { level: "hard" } }] }, LOTS, NOW);
      countEvent(store, { player: "p", key: "late", at: NOW - 4000, look: { avatar: 3 }, scores: [{ board: "b", score: 10 }] }, LOTS, NOW); // An older look arrives last.
      const { handle, label, ...line } = view(store, board, { periods: [""] }, "p").list[0]!;
      expect(line).toEqual({ place: 1, player: "p", score: 8, tiebreak: 5, period: null, show: { level: "hard" }, look: { avatar: 2 } });
      expect(handle).toMatch(/^[\w-]{12}$/);
      expect(label).toBe(birdName(handle));
    }));
});

describe("which result stands", () => {
  // Each case is sent in all six orders. A queue may mix them up, and the board must end the same.
  type Sent = [score: number, tiebreak: number, version: number, hour: number];
  const cases: [name: string, settings: Settings, sent: Sent[], stands: number][] = [
    ["first keeps the first", { mode: "first" }, [[5, 0, 0, 1], [9, 0, 0, 2], [7, 0, 0, 3]], 0],
    ["best keeps the best", { mode: "best" }, [[5, 0, 0, 1], [9, 0, 0, 2], [7, 0, 0, 3]], 1],
    ["best, where low is better", { mode: "best", order: "low" }, [[9, 0, 0, 1], [5, 0, 0, 2], [7, 0, 0, 3]], 1],
    ["best goes on to the tie-break", { mode: "best" }, [[9, 40, 0, 1], [9, 30, 0, 2], [9, 35, 0, 3]], 1],
    ["best, tie-break where high is better", { mode: "best", tiebreak_order: "high" }, [[9, 40, 0, 1], [9, 30, 0, 2], [9, 35, 0, 3]], 0],
    ["best keeps the earliest of equals", { mode: "best" }, [[9, 40, 0, 2], [9, 40, 0, 1], [9, 40, 0, 3]], 1],
    ["latest goes by version, not by time", { mode: "latest" }, [[9, 0, 7, 1], [5, 0, 6, 2], [7, 0, 5, 3]], 0],
    ["latest may go down", { mode: "latest" }, [[9, 0, 5, 1], [7, 0, 6, 2], [5, 0, 7, 3]], 2],
    ["latest, one version twice: the later one", { mode: "latest" }, [[9, 0, 7, 1], [5, 0, 7, 2], [7, 0, 6, 3]], 1],
    ["one entry for all periods", { mode: "latest", period: "day", one_period: true }, [[9, 0, 6, -30], [5, 0, 7, 2], [7, 0, 5, 3]], 1],
    ["an older version removes nothing", { mode: "latest", period: "day", one_period: true }, [[9, 0, 7, -30], [5, 0, 6, 2], [7, 0, 5, 3]], 0],
    ["one entry for all periods, two at one moment", { mode: "best", period: "day", one_period: true, opens_before: 2880 }, [[5, 0, 0, 1], [5, 0, 0, 1], [4, 0, 0, 1]], 1],
    // Nothing decides between these. The answer only has to be the same in every order.
    ["first, all in one moment", { mode: "first" }, [[5, 0, 0, 1], [9, 0, 0, 1], [7, 0, 0, 1]], 1],
    ["best, equal in all but the segment", { mode: "best" }, [[5, 1, 1, 1], [5, 1, 2, 1], [5, 1, 3, 1]], 2],
  ];
  for (const [name, settings, sent, stands] of cases) {
    it(name, async () => {
      for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
        await inside(`${name} ${order}`, (store) => {
          const board = addBoard(store, "b", { ...settings, segment: true });
          for (const i of order) {
            const [score, tiebreak, version, hour] = sent[i]!;
            send(store, "b", "p", score, { tiebreak, version, at: NOW + (hour - 24) * HOUR, segment: `s${i}` });
          }
          const [score, tiebreak, version, hour] = sent[stands]!;
          const { order: up, tiebreak_order } = board.settings;
          expect(store.all("SELECT score, tiebreak, version, occurred, segment FROM entry"), `${order}`).toEqual([
            { score: stored(up, score), tiebreak: stored(tiebreak_order, tiebreak), version, occurred: NOW + (hour - 24) * HOUR, segment: `s${stands}` },
          ]);
          checkTallies(store, [board]);
        });
      }
    });
  }

  it("moves a player to the row that a late daily completes", () =>
    inside("row", (store) => {
      const board = addBoard(store, "row", { mode: "latest", period: "day", one_period: true, opens_before: 14 * 60, closes_after: 60 * 60 });
      send(store, "row", "p", 1, { version: 1, period: "2026-12-21", at: Date.parse("2026-12-21T10:00:00Z") });
      send(store, "row", "p", 1, { version: 2, period: "2026-12-23" });
      // The daily of the 22nd arrives late. The row is now three days, and still ends on the 23rd.
      expect(outcome(send(store, "row", "p", 3, { version: 3, period: "2026-12-23" }))).toBe("counted");
      expect(entries(store).map((e) => [e.period, e.score])).toEqual([["2026-12-23", 3]]);
      checkTallies(store, [board]);
    }));

  it("leaves the segment out when the board has none", () =>
    inside("no segment", (store) => {
      addBoard(store, "b", { mode: "best" });
      send(store, "b", "p", 1, { segment: "PT" });
      expect(entries(store)[0]!.segment).toBe(null);
    }));
});

const total = { mode: "total", ties: "tiebreak", segment: true } as const;

describe("a total", () => {
  it("ends the same in every order, with the newest result's segment and show", async () => {
    // The last two are from one moment, so only the fixed rule decides between them.
    const sent = [[5, 10, 3, "PT"], [-20, 0, 1, "US"], [7, 4, 9, "ES"], [7, 4, 9, "FR"]] as const;
    const orders = sent.flatMap((_, a) => sent.flatMap((_, b) => sent.flatMap((_, c) => sent.flatMap((_, d) => (new Set([a, b, c, d]).size === 4 ? [[a, b, c, d]] : [])))));
    expect(orders.length).toBe(24);
    for (const way of ["high", "low"] as const) {
      for (const order of orders) {
        await inside(`total ${way} ${order}`, (store) => {
          const board = addBoard(store, "b", { ...total, order: way });
          send(store, "b", "other", 0, { tiebreak: 0 });
          for (const i of order) {
            const [score, tiebreak, hour, segment] = sent[i]!;
            const event: GameEvent = { player: "p", key: `t${i}`, at: NOW + (hour - 24) * HOUR, segment, scores: [{ board: "b", score, tiebreak, version: i, show: { from: segment } }] };
            expect(outcome(countEvent(store, event, LOTS, NOW))).toBe("counted");
            expect(countEvent(store, event, LOTS, NOW)).toEqual({ duplicate: true });
            checkTallies(store, [board]);
          }
          expect(store.all("SELECT score, tiebreak, version, occurred, segment, show_json FROM entry WHERE player = 2"), `${order}`).toEqual([
            { score: stored(way, -1), tiebreak: -18, version: null, occurred: NOW - 15 * HOUR, segment: "FR", show_json: '{"from":"FR"}' },
          ]);
          expect(view(store, board, { periods: [""] }, "p").place).toBe(way === "high" ? 2 : 1);
        });
      }
    }
  });

  it("starts again in each period", () =>
    inside("total days", (store) => {
      addBoard(store, "b", { mode: "total", period: "day" });
      for (const at of [NOW - DAY, NOW, NOW - DAY]) send(store, "b", "p", 5, { at });
      expect(entries(store).map((e) => [e.period, e.score])).toEqual([["2026-12-22", 10], ["2026-12-23", 5]]);
    }));

  it("refuses only its own board when it would grow too large, either way, in either number", () =>
    inside("total large", (store) => {
      const boards = [addBoard(store, "sum", total), addBoard(store, "best", { mode: "best" })];
      const both = (player: string, score: number, tiebreak: number) =>
        outcome(countEvent(store, { player, key: `l${keys++}`, at: NOW, scores: [{ board: "sum", score, tiebreak }, { board: "best", score }] }, LOTS, NOW));
      for (const [player, score, tiebreak] of [["up", 1e15, 0], ["down", -1e15, 0], ["tie", 0, 1e15]] as const) {
        expect(both(player, score, tiebreak)).toBe("counted,counted");
        const before = entries(store).filter((e) => e.board === 1);
        expect(both(player, Math.sign(score), Math.sign(tiebreak))).toMatch(/^total_too_large,(counted|kept)$/);
        expect(entries(store).filter((e) => e.board === 1)).toEqual(before);
      }
      expect(both("up", -1, 0)).toBe("counted,kept");
      expect(store.told(NOW).refused).toEqual({ total_too_large: 3 });
      checkTallies(store, boards);
    }));

  it("takes a starting total from an import, and only where none stands", () =>
    inside("total import", (store) => {
      const board = addBoard(store, "b", { mode: "total", period: "month" });
      send(store, "b", "plays", 3);
      const line = (player: string, score: number) => ({ player, occurred_at: "2026-12-01T00:00:00Z", score });
      const load = () => importEntries(store, importBatch.parse({ board: "b", entries: [line("new", 100), line("plays", 100), line("new", 1)] }), LOTS, NOW);
      expect(load()).toEqual({ counted: 1, kept: 2, deleted: 0 });
      expect(load()).toEqual({ counted: 0, kept: 3, deleted: 0 });
      send(store, "b", "new", 5);
      expect(load()).toEqual({ counted: 0, kept: 3, deleted: 0 });
      expect(top(store, board, { periods: ["2026-12-01"] }, 9).list.map((l) => [l.player, l.score])).toEqual([["new", 105], ["plays", 3]]);
      checkTallies(store, [board]);
    }));

  it("writes few rows for an event", () =>
    inside("total rows", (store) => {
      addBoard(store, "b", { mode: "total", period: "month" });
      addBoard(store, "full", total);
      const cost = (score: number, board = "b", more = {}) => {
        const before = store.today(NOW).rows_written;
        send(store, board, "p", score, more);
        return store.today(NOW).rows_written - before;
      };
      // The first makes the player, and sets the timer that closes the month: the line and its index. The second stays in its step of the score.
      // The third moves to another step, so two counts change.
      expect([cost(5000), cost(1), cost(5000)]).toEqual([12, 5, 7]);
      // With a segment and a second number: the most that a board can cost.
      const more = { tiebreak: 1, segment: "PT" };
      expect([cost(1, "full", more), cost(1, "full", more)]).toEqual([10, 14]);
    }));
});

describe("the periods of a board", () => {
  it("are listed newest first with their players, a page at a time, and not those of another board", () =>
    inside("periods", (store) => {
      const [daily, other, all] = [addBoard(store, "d", { mode: "best", period: "day", list_from: 5, segment: true }), addBoard(store, "o", { mode: "best", period: "day" }), addBoard(store, "a", { mode: "best" })];
      expect(periods(store, daily, 100)).toEqual({ periods: [], next: null });
      // Three days with a gap, and on the last of them one player below `list_from`.
      send(store, "d", "p", 7, { now: NOW - 30 * DAY, segment: "PT" });
      for (const player of ["p", "q"]) send(store, "d", player, 7, { now: NOW - DAY });
      send(store, "d", "p", 9, { segment: "PT" });
      send(store, "d", "q", 1);
      send(store, "o", "p", 1, { now: NOW - 2 * DAY });
      send(store, "a", "p", 1);
      const lines = [{ period: "2026-12-23", of: 1 }, { period: "2026-12-22", of: 2 }, { period: "2026-11-23", of: 1 }];
      expect(periods(store, daily, 100)).toEqual({ periods: lines, next: null });
      expect(periods(store, daily, 2)).toEqual({ periods: lines.slice(0, 2), next: "2026-12-22" });
      expect(periods(store, daily, 2, "2026-12-22")).toEqual({ periods: lines.slice(2), next: null });
      expect(periods(store, other, 100).periods).toEqual([{ period: "2026-12-21", of: 1 }]);
      expect(periods(store, all, 100)).toEqual({ periods: [], next: null });
    }));
});

describe("months and seasons", () => {
  const rules = (settings: Settings) => ({ ...boardInput.parse({ key: "k", title: "K", ...settings }), list_from: null, public: false, page: false, archived: false, shown: { as: "number" as const, decimals: 0, unit: null }, prizes: [], description: null, icon: null, banner: null, steam: null });
  const month = rules({ mode: "best", period: "month" });
  const season = rules({ mode: "best", period: "season", season_start: "2028-02-01", season_days: 30 });
  const at = Date.parse;

  it("starts a period on its first moment and ends it on its last", () => {
    const cases: [Board["settings"], string, string][] = [
      [month, "2027-02-01", "2027-03-01"],
      [month, "2028-02-01", "2028-03-01"],
      [month, "2027-04-01", "2027-05-01"],
      [month, "2026-12-01", "2027-01-01"],
      [season, "2028-02-01", "2028-03-02"], // Over February 29.
      [season, "2028-03-02", "2028-04-01"],
    ];
    for (const [board, name, next] of cases) {
      expect([at(name), at(next) - 1, at(next)].map((time) => periodOf(board, undefined, time))).toEqual([name, name, next]);
      expect(periodOf(board, name, 0)).toBe(name);
      expect([at(name) - 1, at(name), at(next), at(next) + 1].map((time) => outside(board, name, time, time))).toEqual(["not_open_yet", null, null, "closed"]);
      const wide = { ...board, opens_before: 60, closes_after: 120 };
      expect([at(name) - HOUR - 1, at(name) - HOUR, at(next) + 2 * HOUR, at(next) + 2 * HOUR + 1].map((time) => outside(wide, name, time, time))).toEqual(["not_open_yet", null, null, "closed"]);
    }
  });

  it("has one period on a board that runs once, from its exact start to its exact end", () => {
    const [starts, ends] = ["2027-01-30T18:00:00.000Z", "2027-01-31T01:30:00.000Z"];
    const once = rules({ mode: "best", period: "once", starts: "2027-01-30T19:00:00+01:00", ends });
    expect(once).toMatchObject({ starts, ends });
    // It is the same list before, in and after the event.
    for (const time of [0, at(starts), at(ends) + 400 * DAY]) expect(periodOf(once, undefined, time)).toBe("2027-01-30");
    expect(periodOf(once, "2027-01-30", 0)).toBe("2027-01-30");
    expect(periodOf(once, "2027-01-31", at(ends))).toBe(null);
    expect([at(starts) - 1, at(starts), at(ends), at(ends) + 1].map((time) => outside(once, "2027-01-30", time, time))).toEqual(["not_open_yet", null, null, "closed"]);
    const wide = { ...once, opens_before: 60, closes_after: 120 };
    expect([at(starts) - HOUR - 1, at(starts) - HOUR, at(ends) + 2 * HOUR, at(ends) + 2 * HOUR + 1].map((time) => outside(wide, "2027-01-30", time, time))).toEqual(["not_open_yet", null, null, "closed"]);
    const wrong = (settings: object) => boardInput.safeParse({ key: "k", title: "K", mode: "best", ...settings }).success;
    expect(wrong({ period: "once", starts, ends })).toBe(true);
    for (const no of [{ period: "once" }, { period: "once", starts }, { period: "once", starts: ends, ends: starts }, { period: "once", starts, ends: starts }, { period: "once", starts, ends: "2028-02-01T00:00:00Z" }, { period: "day", starts, ends }, { starts, ends }, { period: "once", starts, ends, one_period: true }, { period: "once", starts: "2027-01-30", ends }])
      expect(wrong(no)).toBe(false);
  });

  it("knows no other names", () => {
    for (const name of ["2027-02-02", "2027-02", "2027-02-30", "2027-13-01"]) expect(periodOf(month, name, NOW)).toBe(null);
    for (const name of ["2028-02-02", "2028-03-01", "2028-01-02", "2028-02-30"]) expect(periodOf(season, name, NOW)).toBe(null);
    expect(periodOf(season, undefined, at("2028-02-01") - 1)).toBe(null);
  });

  it("counts from the first day of the first season", () =>
    inside("season", (store) => {
      addBoard(store, "s", { mode: "total", period: "season", season_start: "2026-12-23", season_days: 7, opens_before: 60 });
      // Too early for this board. The other board of the event still counts it.
      addBoard(store, "all", { mode: "best", period: "all" });
      const [at, budget] = [Date.parse("2026-12-22T22:30:00Z"), 1000];
      expect(countEvent(store, { player: "p", key: "early", at, scores: [{ board: "s", score: 1 }, { board: "all", score: 1 }] }, room(budget), at)).toMatchObject({
        scores: [{ board: "s", period: "2026-12-23", result: "refused", reason: "not_open_yet" }, { board: "all", result: "counted" }],
      });
      expect(outcome(send(store, "s", "p", 1, { at: Date.parse("2026-12-22T23:30:00Z") }))).toBe("counted");
      send(store, "s", "p", 2);
      send(store, "s", "p", 4, { now: Date.parse("2026-12-30T00:00:00Z") });
      expect(entries(store).filter((e) => e.period).map((e) => [e.period, e.score])).toEqual([["2026-12-23", 3], ["2026-12-30", 4]]);
    }));
});

describe("a board in use", () => {
  it("can be archived and opened again, and an archived one stops only itself", () =>
    inside("archived", (store) => {
      addBoard(store, "open", { mode: "best" });
      const old = addBoard(store, "old", { mode: "latest", ties: "tiebreak" });
      send(store, "old", "p", 1, { version: 1, tiebreak: 1 });
      addBoard(store, "old", { ...old.settings, archived: true });
      // Without version and tiebreak: the developer stopped sending them.
      const both = (key: string) => countEvent(store, { player: "p", key, at: NOW, scores: [{ board: "old", score: 9 }, { board: "open", score: 9 }] }, LOTS, NOW);
      expect(both("a")).toEqual({ duplicate: false, scores: [{ board: "old", period: "", result: "refused", reason: "archived" }, { board: "open", period: "", result: "counted" }] });
      const batch = importBatch.parse({ board: "old", entries: [{ player: "q", occurred_at: "2026-12-01T00:00:00Z", score: 5, tiebreak: 1, version: 1 }] });
      expect(importEntries(store, batch, LOTS, NOW)).toEqual({ refused: "archived", board: "old" });
      expect(view(store, boardFor(store, "old")!, { periods: [""] }, "p")).toMatchObject({ of: 1, place: 1 });
      addBoard(store, "old", { ...old.settings, archived: false });
      expect(importEntries(store, batch, LOTS, NOW)).toMatchObject({ counted: 1 });
    }));

  it("keeps public and archived when a save leaves them out", () =>
    inside("live settings", (store) => {
      const save = (settings: object) => {
        const { public: open, archived } = addBoard(store, "b", { mode: "best", ...settings }).settings;
        return [open, archived];
      };
      expect(save({})).toEqual([false, false]);
      send(store, "b", "p", 1);
      expect(save({ public: true })).toEqual([true, false]);
      expect(save({ archived: true })).toEqual([true, true]);
      expect(save({})).toEqual([true, true]);
      expect(save({ public: false })).toEqual([false, true]);
      expect(listBoards(store)[0]).toMatchObject({ public: false, archived: true, locked: true });
    }));

  it("is private and open without these settings, and saving it again changes nothing", () =>
    inside("old settings", (store) => {
      addBoard(store, "b", { mode: "best" });
      send(store, "b", "p", 1);
      expect(boardFor(store, "b")!.settings).toMatchObject({ public: false, page: false, archived: false, shown: { as: "number", decimals: 0, unit: null }, prizes: [] });
      expect(saveBoards(store, [boardInput.parse({ key: "b", title: "b", mode: "best" })], false, NOW)).toMatchObject({ boards: [{ result: "same" }] });
    }));

  it("changes how scores are shown and its prizes while in use, and compares them by value", () =>
    inside("shown and prizes", (store) => {
      expect(saveSetup(store, setupSchema.parse({ currencies: [{ key: "coins", title: "Coins" }] }), NOW)).toMatchObject({ saved: true });
      const save = (settings: object) => saveBoards(store, [boardInput.parse({ key: "b", title: "b", mode: "best", period: "day", ...settings })], false, NOW);
      const settings = { shown: { as: "time", decimals: 3 }, prizes: [{ to: 3, currency: "coins", amount: 5 }] };
      expect(save(settings)).toMatchObject({ boards: [{ result: "created" }] });
      send(store, "b", "p", 83456);
      // The same again, and with both left out.
      for (const again of [settings, {}]) expect(save(again)).toMatchObject({ boards: [{ result: "same" }] });
      expect(save({ shown: { decimals: 2, unit: "m" }, prizes: [] })).toMatchObject({ boards: [{ result: "changed" }] });
      expect(boardFor(store, "b")!.settings).toMatchObject({ shown: { as: "number", decimals: 2, unit: "m" }, prizes: [] });
      // A board for all time never ends, and with `one_period` the entries have left the period that ends.
      for (const more of [{ period: "all" }, { one_period: true }]) {
        expect(saveBoards(store, [boardInput.parse({ key: "c", title: "c", mode: "best", period: "day", prizes: settings.prizes, ...more })], false, NOW)).toMatchObject({ refused: "bad_request" });
      }
      const rising = [{ to: 2, currency: "coins", amount: 1 }, { to: 2, currency: "coins", amount: 1 }];
      for (const wrong of [{ prizes: rising }, { prizes: [{ to: 101, currency: "coins", amount: 1 }] }, { shown: { decimals: 4 } }, { shown: { unit: "x".repeat(13) } }, { shown: { unit: "a\nb" } }]) {
        expect(boardInput.safeParse({ key: "d", title: "d", mode: "best", period: "day", ...wrong }).success).toBe(false);
      }
    }));

  it("writes a score as its board says", () => {
    const time = (score: number, decimals: number) => formatScore(score, { as: "time", decimals, unit: null });
    expect([time(12, 0), time(3723, 0), time(834, 1), time(1234, 2), time(83456, 3), time(3_723_004, 3), time(-5, 1)]).toEqual(["0:12", "1:02:03", "1:23.4", "0:12.34", "1:23.456", "1:02:03.004", "-0:00.5"]);
    expect([formatScore(1234567), formatScore(1234, { as: "number", decimals: 2, unit: "m" }), formatScore(-5, { as: "number", decimals: 3, unit: null })]).toEqual(["1,234,567", "12.34 m", "-0.005"]);
  });

  it("says its settings in plain words", () =>
    inside("words", (store) => {
      const words = (settings: Settings) => inWords(addBoard(store, `w${keys++}`, settings).settings);
      expect(words({ mode: "total", period: "season", season_start: "2027-01-04", season_days: 28, ties: "tiebreak", list_from: 5, public: true, archived: true })).toBe(
        "Each player has one entry per season. Each new score is added to the player's total. Higher totals rank first. " +
          "When two totals tie, the one with the lower sum of `tiebreak` values ranks higher. " +
          "Each season starts at midnight UTC and lasts 28 days. The first one starts on 2027-01-04, and the next one follows right away. Only totals of 5 or more get a rank. " +
          "Anyone with the public key can read this board: ranks, scores, each player's random public id (`handle`), and the `show` and `look` values you sent. Your own player ids are left out. " +
          "It's closed for new scores. You can still read its list.",
      );
      expect(words({ mode: "best", period: "month" })).toContain("one entry per month. Their best score counts, and higher is better. Players with the same score share a place. It resets at midnight UTC on the first day of each month.");
      expect(words({ mode: "best", period: "day", one_period: true })).toContain("Each day starts at midnight UTC.");
      expect(words({ mode: "best" })).not.toMatch(/public|closed/);
    }));
});

/** The answer by plain counting: sort everybody, then look. It shares no code with the engine. */
function plain(all: { id: string; joined: number; score: number; tiebreak: number; period: string; segment: string | null }[], board: Board, part: Part, player?: string) {
  const { order, tiebreak_order, ties, list_from } = board.settings;
  const better = (a: number, b: number, way: string) => (way === "high" ? a > b : a < b);
  const ahead = (a: (typeof all)[number], b: (typeof all)[number]) => better(a.score, b.score, order) || (ties === "tiebreak" && a.score === b.score && better(a.tiebreak, b.tiebreak, tiebreak_order));
  const on = all
    .filter((e) => part.periods.includes(e.period) && (!part.segment || e.segment === part.segment) && (list_from === null || !better(list_from, e.score, order)))
    .sort((a, b) => (a.score !== b.score ? (better(a.score, b.score, order) ? -1 : 1) : a.tiebreak !== b.tiebreak ? (better(a.tiebreak, b.tiebreak, tiebreak_order) ? -1 : 1) : a.joined - b.joined));
  const me = on.findIndex((e) => e.id === player);
  const place = (e: (typeof all)[number]) => 1 + on.filter((other) => ahead(other, e)).length;
  const list = on.length <= 19 ? on : on.filter((_, i) => i < 3 || (me >= 0 && Math.abs(i - me) <= 2));
  const line = (e: (typeof all)[number]) => [place(e), e.id, e.score, e.tiebreak];
  return {
    of: on.length,
    place: me < 0 ? null : place(on[me]!),
    better: me < 0 ? null : Math.floor((100 * on.filter((e) => ahead(on[me]!, e)).length) / on.length),
    list: list.map(line),
    whole: on.map(line),
  };
}

describe("where a player stands", () => {
  it("gives the same answers as a plain count, on random boards", async () => {
    // A small random generator with a fixed start, so that a failure can be repeated.
    let seed = 20261222;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >>> 8) % n;
    };
    const pick = <T>(list: T[]) => list[random(list.length)]!;
    let views = 0;
    for (let round = 0; round < 40; round++) {
      const period = pick(["all", "day", "week", "month", "season"] as const);
      const range = pick([4, 30, 5000, 2e6]); // Many ties, some, almost none.
      const mode = pick(["first", "best", "latest", "total"] as const);
      const settings: Settings = {
        mode,
        period,
        ...(period === "season" && { season_start: "2026-11-24", season_days: 28 }),
        order: pick(["high", "low"]),
        ties: pick(["shared", "tiebreak"]),
        tiebreak_order: pick(["high", "low"]),
        segment: random(3) > 0,
        one_period: mode !== "total" && period === "day" && random(2) > 0,
        closes_after: period === "all" ? 0 : 7 * 24 * 60,
        list_from: random(3) ? null : random(range) - 3,
      };
      await inside(`random ${round}`, (store) => {
        const board = addBoard(store, "b", settings);
        const people = pick([3, 19, 20, 90]);
        for (let i = 0; i < people * 3; i++) {
          const event = { tiebreak: random(pick([3, 200, 9000])), version: random(9), at: NOW - random(3 * DAY), segment: pick(["PT", "US", undefined]) };
          send(store, "b", `p${random(people)}`, random(range) - 2, event);
        }
        checkTallies(store, [board]);
        const all = store
          .all<{ id: string; joined: number; score: number; tiebreak: number; period: string; segment: string | null }>(
            "SELECT external_id AS id, number AS joined, score, tiebreak, period, segment FROM entry JOIN player ON number = player",
          )
          .map((e) => ({ ...e, score: stored(board.settings.order, e.score), tiebreak: stored(board.settings.tiebreak_order, e.tiebreak) }));
        const periods = [...new Set(all.map((e) => e.period))];
        const parts: Part[] = [...periods.map((p) => ({ periods: [p] })), ...(board.settings.one_period ? [{ periods }] : [])];
        for (const part of parts.flatMap((p) => (board.settings.segment ? [p, { ...p, segment: "PT" }] : [p]))) {
          for (const player of [undefined, "nobody", ...all.map((e) => e.id)]) {
            const { whole, ...want } = plain(all, board, part, player);
            const got = view(store, board, part, player);
            expect({ ...got, list: got.list.map((l) => [l.place, l.player, l.score, l.tiebreak]) }, JSON.stringify({ round, settings, part, player })).toEqual(want);
            views++;
            if (player !== undefined) continue;
            const some = [...new Set(all.map((e) => e.id))].filter(() => random(2));
            const few = plain(all.filter((e) => some.includes(e.id)), board, part).whole;
            const chosen = among(store, board, part, [...some, "nobody", ...some]);
            expect([chosen.of, chosen.list.map((l) => [l.place, l.player, l.score, l.tiebreak])]).toEqual([few.length, few]);
            // The place on the whole board, beside the one among themselves.
            expect([chosen.board_of, chosen.list.map((l) => [l.board_place, l.player, l.score, l.tiebreak])]).toEqual([want.of, whole.filter(([, id]) => some.includes(id as string))]);
            // The plain list, page by page, is the whole board.
            const pages: unknown[] = [];
            for (let page = top(store, board, part, 7); ; page = top(store, board, part, 7, page.next!)) {
              pages.push(...page.list.map((l) => [l.place, l.player, l.score, l.tiebreak]));
              if (!page.next) break;
            }
            expect(pages).toEqual(whole);
          }
        }
      });
    }
    expect(views).toBeGreaterThan(2000);
  });

  it("skips nobody whose own score stays, when others move between two pages", () =>
    inside("moving", (store) => {
      const board = addBoard(store, "b", { mode: "latest" });
      let version = 0;
      const score = (player: string, n: number) => send(store, "b", player, n, { version: ++version });
      for (let i = 0; i < 10; i++) score(`p${i}`, 100 - 10 * i);
      const page = top(store, board, { periods: [""] }, 3);
      expect(page.list.map(({ player }) => player)).toEqual(["p0", "p1", "p2"]);
      score("p1", 35); // From the first page to a later one.
      score("new", 500);
      score("p2", 1); // The line that the next page starts below.
      score("p8", 400); // The known limit: who climbs past the reader is on no later page.
      const later: string[] = [];
      for (let from = page.next; from; ) {
        const next = top(store, board, { periods: [""] }, 3, from);
        later.push(...next.list.map(({ player }) => player));
        from = next.next;
      }
      expect(later).toEqual(["p3", "p4", "p5", "p6", "p1", "p7", "p9", "p2"]);
    }));

  it("does not go on with a page below list_from when that went up in between", () =>
    inside("raised", (store) => {
      const board = addBoard(store, "b", { mode: "best" });
      for (let i = 0; i < 6; i++) send(store, "b", `p${i}`, 5);
      const page = top(store, board, { periods: [""] }, 3);
      expect(page.next).toBeTruthy();
      expect(top(store, addBoard(store, "b", { mode: "best", list_from: 10 }), { periods: [""] }, 3, page.next!)).toEqual({ of: 0, list: [], next: null });
    }));

  it("keeps list_from when a save leaves it out, and clears it when a save says so", () =>
    inside("list_from", (store) => {
      const from = (settings: object) => addBoard(store, "b", { mode: "best", ...settings }).settings.list_from;
      expect([from({}), from({ list_from: 10 }), from({})]).toEqual([null, 10, 10]);
      send(store, "b", "p", 20);
      expect([from({}), from({ list_from: null })]).toEqual([10, null]);
    }));

  it("shows who has which score, the ones below the list too", () =>
    inside("buckets", (store) => {
      const board = addBoard(store, "gut", { mode: "first", list_from: 10, buckets: true });
      [3, 3, 10, 12, 12, 12].forEach((score, i) => send(store, "gut", `p${i}`, score));
      expect(buckets(store, board, { periods: [""] })).toEqual([{ score: 12, count: 3 }, { score: 10, count: 1 }, { score: 3, count: 2 }]);
      const low = addBoard(store, "low", { mode: "first", order: "low", buckets: true });
      [31_234, 31_239, 7].forEach((score, i) => send(store, "low", `p${i}`, score));
      expect(buckets(store, low, { periods: [""] })).toEqual([{ score: 7, count: 1 }, { score: 31_200, count: 2 }]);
      // Every score up to 9,999 has a line of its own. Above that a wide range has an end, and the places stay exact.
      [9998, 9999, 31_300].forEach((score, i) => send(store, "low", `q${i}`, score));
      expect(buckets(store, low, { periods: [""] })).toEqual([{ score: 7, count: 1 }, { score: 9998, count: 1 }, { score: 9999, count: 1 }, { score: 31_200, count: 2 }, { score: 31_300, count: 1 }]);
      expect(top(store, low, { periods: [""] }, 10).list.map(({ place, score }) => [place, score])).toEqual([[1, 7], [2, 9998], [3, 9999], [4, 31_234], [5, 31_239], [6, 31_300]]);
      expect(view(store, low, { periods: [""] }, "p1")).toMatchObject({ of: 6, place: 5 });
      expect(view(store, board, { periods: [""] }, "p0")).toMatchObject({ of: 4, place: null, better: null });
      expect(view(store, board, { periods: [""] }, "p2")).toMatchObject({ of: 4, place: 4, better: 0 });
    }));

  it("reads a few lines of a big board, not the board", () =>
    inside("big", (store, { sql }) => {
      const reads = (run: () => void) => {
        let rows = 0;
        const exec = sql.exec.bind(sql);
        sql.exec = ((query: string, ...values: SqlStorageValue[]) => {
          const cursor = exec(query, ...values);
          const all = cursor.toArray();
          rows += cursor.rowsRead;
          return { toArray: () => all, rowsWritten: 0, rowsRead: 0 };
        }) as typeof sql.exec;
        run();
        sql.exec = exec as typeof sql.exec;
        return rows;
      };
      const fill = (board: Board, score: string, tiebreak: string) =>
        store.change(NOW, () => {
          store.all(`INSERT INTO entry (player, board, period, segment, score, tiebreak, occurred) SELECT number, ?, '', 'PT', ${score}, ${tiebreak}, 0 FROM player`, board.id);
          for (const segment of ["''", "'PT'"]) {
            const step = "iif(score < 1000, score, score / 1000 * 1000)"; // Good enough for the numbers here: stepOf() has the real rule.
            store.all(`INSERT INTO tally SELECT board, '', ${segment}, ${board.key === "spread" ? step : "score"}, count(*) FROM entry WHERE board = ? GROUP BY 4`, board.id);
            if (board.settings.ties === "tiebreak")
              store.all(`INSERT INTO tally_tie SELECT board, '', ${segment}, score, tiebreak, count(*) FROM entry WHERE board = ? GROUP BY score, tiebreak`, board.id);
          }
        });
      store.change(NOW, () =>
        store.all(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
           INSERT INTO player (external_id, handle, created) SELECT 'p' || i, 'h' || i, 0 FROM n`,
        ),
      );
      const settings = { mode: "best", tiebreak_order: "high", segment: true } as const;
      const few = addBoard(store, "few", { ...settings, ties: "tiebreak" });
      fill(few, "number % 25", "(number * 37) % 600");
      const equal = addBoard(store, "equal", { ...settings, ties: "shared" });
      fill(equal, "7", "0");
      const spread = addBoard(store, "spread", settings);
      fill(spread, "100000 + (number * 7919) % 899981", "0");
      for (const board of [few, equal, spread]) {
        for (const segment of [undefined, "PT"]) {
          for (const player of ["p1", "p9999", "p20000"]) {
            const part = { periods: [""], segment };
            expect(view(store, board, part, player).of).toBe(20000);
            const read = reads(() => view(store, board, part, player));
            expect(read, `${board.key} ${segment} ${player}: ${read} rows`).toBeLessThan(board === spread ? 1600 : 1200);
          }
        }
      }
      expect(reads(() => view(store, equal, { periods: [""] }))).toBeLessThan(20);
      // A hundred chosen players: their own rows, and for their places on the whole board the tallies and the few scores that share a step with one of theirs. Measured: 345, 300 and 1,438.
      const friends = Array.from({ length: 100 }, (_, i) => `p${1 + i * 200}`);
      for (const board of [few, equal, spread]) {
        for (const segment of [undefined, "PT"]) {
          const part = { periods: [""], segment };
          expect(among(store, board, part, friends).of).toBe(100);
          const read = reads(() => among(store, board, part, friends));
          expect(read, `${board.key} ${segment}: ${read} rows`).toBeLessThanOrEqual(board === spread ? 1500 : 350);
        }
      }
      expect(reads(() => top(store, few, { periods: [""] }, 100))).toBeLessThan(8000);

      // Scores that share their first three digits all fall in one step. A page of them reads the step once, and not once for each line.
      const close = addBoard(store, "close", settings);
      store.change(NOW, () => {
        store.all("INSERT INTO entry (player, board, period, segment, score, tiebreak, occurred) SELECT number, ?, '', 'PT', 1766000000 + number, 0, 0 FROM player", close.id);
        for (const segment of ["''", "'PT'"]) store.all(`INSERT INTO tally SELECT board, '', ${segment}, ?, count(*) FROM entry WHERE board = ?`, stepOf(1_766_000_001, false).step, close.id);
      });
      const middle = top(store, close, { periods: [""] }, 100, { score: 1_766_010_000, tiebreak: 0, player: 10_000 });
      expect(middle.list.map(({ place }) => place)).toEqual(Array.from({ length: 100 }, (_, i) => 10_002 + i));
      expect(reads(() => top(store, close, { periods: [""] }, 100, { score: 1_766_010_000, tiebreak: 0, player: 10_000 }))).toBeLessThan(25_000);
    }));

  // Measured: the event reads 10 to 18 rows and writes 5 to 9. Its place reads 604, 1,766 and 605 rows more on these three boards.
  it("says where the player stands after a score, for a read of the tallies and no write", () =>
    inside("places", (store, { sql }) => {
      /** The rows that a run reads and writes. */
      const cost = (run: () => unknown) => {
        const rows = { read: 0, written: 0 };
        const exec = sql.exec.bind(sql);
        sql.exec = ((query: string, ...values: SqlStorageValue[]) => {
          const cursor = exec(query, ...values);
          const all = cursor.toArray();
          rows.read += cursor.rowsRead;
          rows.written += cursor.rowsWritten;
          return { toArray: () => all, rowsWritten: cursor.rowsWritten, rowsRead: cursor.rowsRead };
        }) as typeof sql.exec;
        run();
        sql.exec = exec as typeof sql.exec;
        return rows;
      };
      const boards = [
        { board: addBoard(store, "narrow", { mode: "best" }), score: (i: number) => (i * 37) % 600 },
        { board: addBoard(store, "wide", { mode: "best" }), score: (i: number) => 1 + ((i * 7919) % 999_983) },
        { board: addBoard(store, "tied", { mode: "best", ties: "tiebreak" }), score: (i: number) => (i * 37) % 600 },
      ];
      store.change(NOW, () => {
        for (let i = 0; i < 10_000; i++) {
          const player = playerFor(store, `p${i}`, NOW)!;
          for (const { board, score } of boards) enter(store, player, board, { period: "", segment: null, score: score(i), tiebreak: i % 50, version: null, show_json: null, occurred: NOW });
        }
      });
      for (const { board, score } of boards) {
        const answer = send(store, board.key, "p5000", score(5000) + 200, { tiebreak: 7 });
        const said = answer as Extract<typeof answer, { scores: unknown }>;
        let placed: ReturnType<typeof withPlaces> = [];
        const more = cost(() => (placed = withPlaces(store, "p5000", said.scores)));
        const { of, place } = view(store, board, { periods: [""] }, "p5000");
        expect(placed).toEqual([{ ...said.scores[0], of, place }]);
        expect(of).toBe(10_000);
        expect(more.written).toBe(0);
        expect(more.read).toBeLessThan(3500);
      }
    }));
});
