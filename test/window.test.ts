import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { boardFor, inWords, saveBoards } from "../worker/app-object/board";
import { DAY, HOUR, MINUTE, MOST, hasPeriods, windowOf } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { importEntries } from "../worker/app-object/import";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, removeEntry } from "../worker/app-object/person";
import { startRun } from "../worker/app-object/run";
import { stepOf, stored } from "../worker/app-object/schema";
import { type SentEvent, countEvent, enter, entryOf } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { signIn } from "../worker/app-object/signed-in";
import { type Store, iso, numberOf } from "../worker/app-object/store";
import { firstTimer, runDue } from "../worker/app-object/timer";
import { countUnusual, listUnusual, markFine } from "../worker/app-object/unusual";
import { buckets, top, view } from "../worker/app-object/view";
import { sinceOf } from "../worker/app-object/window";
import { type App, createTestApp } from "../worker/apps";
import { needsOf, turnsOn } from "../worker/consent";
import { board as boardSchema, importBatch, setup as setupSchema } from "../worker/schemas";
import { liveApp, madeStudio } from "./agent";
import { limitRows, room } from "./room";

/* Boards for the last 24 hours and the last 7 days: worker/app-object/window.ts. The clock stands still until a test moves it. All players are made up. */

const NOW = Date.parse("2038-12-23T12:20:00Z"); // In the future, because no real alarm can be set in the past.
const LOTS = room(1e9);
const ALL = { periods: [""] };
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const to = (time: number | string) => vi.setSystemTime(typeof time === "string" ? Date.parse(time) : time);

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: `window ${name}`, jurisdiction: "eu" }), (app) => run(app.store));
const parse = (one: object) => boardSchema.parse({ key: "hot", title: "Hot", mode: "best", period: "last_24_hours", ...one });
const save = (store: Store, ...list: object[]) => saveBoards(store, (list.length ? list : [{}]).map(parse), false, Date.now()) as any;
const made = (store: Store, ...list: object[]) => expect(save(store, ...list)).toMatchObject({ saved: true });
let keys = 0;
type More = Partial<SentEvent> & { board?: string; tiebreak?: number; version?: number; show?: Record<string, string> };
const send = (store: Store, player: string, score: number, { board = "hot", tiebreak, version, show, ...more }: More = {}) =>
  countEvent(store, { player, key: `k${keys++}`, at: Date.now(), scores: [{ board, score, tiebreak, version, show }], ...more }, LOTS, Date.now()) as any;
const result = (...sent: Parameters<typeof send>) => ((one) => one.reason ?? one.result)(send(...sent).scores[0]);
/** Runs all that is due, as the alarm does. Says in how many rounds. */
function due(store: Store) {
  for (let rounds = 0; ; rounds++) {
    const first = firstTimer(store);
    if (first === null || first > Date.now()) return rounds;
    store.change(Date.now(), () => runDue(store, Date.now()));
  }
}
const list = (store: Store, key = "hot") => top(store, boardFor(store, key)!, ALL, 100).list.map(({ player, score }) => [player, score]);
const recent = (store: Store) => store.all<{ slot: number; player: number; score: number }>("SELECT * FROM recent ORDER BY board, slot, player");
const since = (store: Store, key = "hot") => sinceOf(store, boardFor(store, key)!, Date.now());
const timers = (store: Store) => store.all<{ ref: string; due: number }>("SELECT ref, due FROM timer WHERE kind = 'window' ORDER BY ref").map(({ due }) => iso(due));
const load = (store: Store, ...entries: { player: string; score: number; at: number; period?: string }[]) =>
  importEntries(store, importBatch.parse({ board: "hot", entries: entries.map(({ at, ...one }) => ({ ...one, occurred_at: iso(at) })) }), LOTS, Date.now()) as any;
const merge = (store: Store, player: string, guest: string, more: object = {}) => mergePlayers(store, player, { guest, add: false, any: true, ...more }, `m${keys++}`, LOTS, Date.now()) as any;

/** Each entry equals what the rows of its player say, each tally a fresh count, and each place a fresh sort. */
function whole(store: Store) {
  const kept = new Map<string, number>();
  const fresh = new Map<string, number>();
  for (const row of store.all<{ id: number; key: string }>("SELECT id, key FROM board")) {
    const board = boardFor(store, row.key)!;
    const window = windowOf(board.settings);
    if (!window) continue;
    const first = Math.floor(Date.now() / window.size) - window.back;
    const rows = store.all<{ slot: number; player: number; score: number; tiebreak: number }>("SELECT slot, player, score, tiebreak FROM recent WHERE board = ? AND slot >= ?", row.id, first);
    const entries = store.all<{ player: number; board: number; score: number; tiebreak: number; segment: string | null; hidden: number }>("SELECT player, board, score, tiebreak, segment, hidden FROM entry JOIN player ON number = player WHERE abs(board) = ? ORDER BY score DESC, tiebreak DESC", row.id);
    expect(entries.map(({ player }) => player).sort()).toEqual([...new Set(rows.map(({ player }) => player))].sort());
    for (const { player, board: pool, score, tiebreak, segment, hidden } of entries) {
      const own = rows.filter((one) => one.player === player);
      const best = [...own].sort((a, b) => b.score - a.score || b.tiebreak - a.tiebreak)[0]!;
      const sum = (of: "score" | "tiebreak") => Math.max(-MOST, Math.min(MOST, own.reduce((all, one) => all + one[of], 0)));
      expect([score, tiebreak]).toEqual(board.settings.mode === "total" ? [sum("score"), sum("tiebreak")] : [best.score, best.tiebreak]);
      expect(pool < 0).toBe(hidden === 2);
      for (const part of segment ? ["", segment] : [""]) {
        const add = (...key: unknown[]) => fresh.set(key.join("|"), (fresh.get(key.join("|")) ?? 0) + 1);
        add(pool, part, stepOf(score, board.settings.buckets).step);
        if (board.settings.ties === "tiebreak") add(pool, part, score, stepOf(tiebreak).step, "tie");
      }
      if (hidden === 2) continue;
      const seen = entries.filter((one) => one.hidden < 2);
      const place = 1 + seen.filter((one) => one.score > score || (board.settings.ties === "tiebreak" && one.score === score && one.tiebreak > tiebreak)).length;
      expect(view(store, board, ALL, store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player)[0]!.id)).toMatchObject({ place, of: seen.length });
    }
    if (board.settings.buckets) expect(buckets(store, board, ALL).reduce((all, { count }) => all + count, 0)).toBe(entries.filter(({ hidden }) => hidden < 2).length);
  }
  for (const r of store.all("SELECT * FROM tally")) kept.set([r.board, r.segment, r.step].join("|"), r.count as number);
  for (const r of store.all("SELECT * FROM tally_tie")) kept.set([r.board, r.segment, r.score, r.step, "tie"].join("|"), r.count as number);
  expect(Object.fromEntries([...kept].sort())).toEqual(Object.fromEntries([...fresh].sort()));
}

/* ---- Time ---- */

describe("time", () => {
  it("a score counts for 24 hours and leaves with its hour", () =>
    inside("day", (store) => {
      made(store);
      expect(result(store, "ann", 50)).toBe("counted"); // 12:20, in the slot of 12:00.
      expect(since(store)).toBe("2038-12-22T12:00:00.000Z");
      expect(timers(store)).toEqual(["2038-12-24T13:00:00.000Z"]);
      to(Date.parse("2038-12-24T13:00:00Z") - 1);
      expect(due(store)).toBe(0);
      expect(list(store)).toEqual([["ann", 50]]);
      expect(since(store)).toBe("2038-12-23T12:00:00.000Z");
      to("2038-12-24T13:00:00Z");
      expect(due(store)).toBe(1);
      expect([list(store), recent(store), timers(store), store.all("SELECT * FROM tally")]).toEqual([[], [], [], []]);
      expect(since(store)).toBe("2038-12-23T13:00:00.000Z");
    }));

  it("seven days move on every six hours, UTC", () =>
    inside("week", (store) => {
      made(store, { period: "last_7_days" });
      send(store, "ann", 50); // 12:20, in the slot of 12:00 to 18:00.
      expect(since(store)).toBe("2038-12-16T12:00:00.000Z");
      expect(timers(store)).toEqual(["2038-12-30T18:00:00.000Z"]);
      to(Date.parse("2038-12-30T18:00:00Z") - 1);
      due(store);
      expect(list(store)).toEqual([["ann", 50]]);
      to("2038-12-30T18:00:00Z");
      due(store);
      expect(list(store)).toEqual([]);
      expect(since(store)).toBe("2038-12-23T18:00:00.000Z");
      // Every event that we accept is in time.
      expect(result(store, "bob", 1, { at: Date.now() - 7 * DAY })).toBe("counted");
    }));

  it("the next best score takes the place", () =>
    inside("next", (store) => {
      made(store, { ties: "tiebreak", tiebreak_order: "high", segment: true });
      send(store, "ann", 90, { tiebreak: 1, segment: "PT", show: { level: "a" }, version: 7 });
      to(NOW + 2 * HOUR);
      expect(result(store, "ann", 40, { tiebreak: 5, segment: "FR", show: { level: "b" }, version: 8 })).toBe("kept");
      send(store, "bob", 60, { tiebreak: 0, segment: "FR" });
      const entry = () => store.all("SELECT score, tiebreak, segment, show_json, occurred, version FROM entry WHERE player = 1");
      expect(entry()).toEqual([{ score: 90, tiebreak: 1, segment: "PT", show_json: '{"level":"a"}', occurred: NOW, version: null }]);
      to("2038-12-24T13:00:00Z");
      due(store);
      expect(entry()).toEqual([{ score: 40, tiebreak: 5, segment: "FR", show_json: '{"level":"b"}', occurred: NOW + 2 * HOUR, version: null }]);
      expect(list(store)).toEqual([["bob", 60], ["ann", 40]]);
      expect(top(store, boardFor(store, "hot")!, { ...ALL, segment: "FR" }, 10).of).toBe(2);
      whole(store);
    }));

  it("a total loses what leaves", async () => {
    for (const order of ["high", "low"] as const)
      await inside(`total ${order}`, (store) => {
        made(store, { mode: "total", order });
        const total = () => store.all<{ score: number }>("SELECT score FROM entry").map(({ score }) => stored(order, score));
        const steps = [MOST, -MOST, 5, -20, MOST - 100];
        steps.forEach((score, i) => {
          to(NOW + i * HOUR);
          expect(result(store, "ann", score)).toBe("counted");
        });
        expect(total()).toEqual([MOST - 115]);
        // No total goes over the most, either way, and a refused score changes nothing.
        const before = recent(store);
        expect(result(store, "ann", 200)).toBe("total_too_large");
        expect(recent(store)).toEqual(before);
        // The first one leaves: the sum is exact, though its parts are large.
        const left = steps.map((_, i) => steps.slice(i + 1).reduce((all, score) => all + score, 0));
        for (const [i, sum] of left.entries()) {
          to(Date.parse("2038-12-24T13:00:00Z") + i * HOUR);
          due(store);
          expect(total()).toEqual(i < 4 ? [sum] : []);
        }
      });
  });

  it("a sum stops at the most when a loss leaves before the gains", () =>
    inside("clamp", (store) => {
      made(store, { mode: "total" });
      for (const [i, score] of [-MOST, MOST, MOST].entries()) (to(NOW + i * HOUR), expect(result(store, "ann", score)).toBe("counted"));
      to("2038-12-24T13:00:00Z");
      due(store);
      expect(list(store)).toEqual([["ann", MOST]]);
      to("2038-12-24T14:00:00Z");
      due(store);
      expect(list(store)).toEqual([["ann", MOST]]);
      whole(store);
    }));

  it("any order of the same events ends in the same board", async () => {
    // [score, hours ago, segment]. The one from 23 hours ago leaves at the first expiry.
    const sent = [[50, 24, "PT"], [70, 23, "FR"], [70, 5, "DE"], [20, 5, "PT"], [60, 0, "FR"]] as const;
    const orders = [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [2, 0, 4, 1, 3], [3, 1, 0, 4, 2]];
    for (const mode of ["best", "total"] as const) {
      const ends = new Set<string>();
      for (const order of orders)
        for (const pause of [1, 3, 9])
          await inside(`order ${mode} ${order} ${pause}`, (store) => {
            to(NOW);
            made(store, { mode, segment: true });
            for (const [n, i] of order.entries()) {
              const [score, ago, segment] = sent[i]!;
              if (n === pause) (to(NOW + HOUR), due(store));
              send(store, "ann", score, { at: NOW - ago * HOUR, segment, show: { from: segment } });
              whole(store);
            }
            to(NOW + HOUR);
            due(store);
            whole(store);
            ends.add(JSON.stringify([store.all("SELECT * FROM entry"), recent(store), timers(store)]));
          });
      expect(ends.size).toBe(1);
    }
  });

  it("a late score goes in its own slot, one too old is refused on this board only, and a clock may be five minutes ahead", () =>
    inside("late", (store) => {
      made(store, {}, { key: "all", period: "all" });
      expect(result(store, "ann", 5, { at: NOW - 20 * HOUR })).toBe("counted");
      expect(timers(store)).toEqual(["2038-12-23T17:00:00.000Z"]); // 16:20 the day before.
      const at = Date.parse("2038-12-22T12:00:00Z");
      expect(result(store, "bob", 5, { at })).toBe("counted"); // The first moment of the first slot.
      const both = [{ board: "hot", score: 9 }, { board: "all", score: 9 }];
      const event = { player: "cid", key: "old", at: at - 1, scores: both };
      expect(countEvent(store, event, LOTS, NOW)).toEqual({ duplicate: false, scores: [{ board: "hot", period: "", result: "refused", reason: "not_recent" }, { board: "all", period: "", result: "counted" }] });
      expect(countEvent(store, event, LOTS, NOW)).toEqual({ duplicate: true }); // It has used its key.
      expect(store.told(NOW).refused).toEqual({ not_recent: 1 });
      to("2038-12-23T12:58:00Z");
      expect(result(store, "dan", 8, { at: Date.now() + 5 * MINUTE })).toBe("counted"); // 13:03.
      expect(list(store)[0]).toEqual(["dan", 8]);
      to("2038-12-24T13:59:59Z");
      due(store);
      expect(list(store)).toEqual([["dan", 8]]);
      to("2038-12-24T14:00:00Z");
      due(store);
      expect(list(store)).toEqual([]);
    }));

  it("the same event twice counts once, also after its slot left", () =>
    inside("twice", (store) => {
      made(store, { mode: "total" });
      const event = { player: "ann", key: "one", at: NOW, scores: [{ board: "hot", score: 5 }] };
      expect(countEvent(store, event, LOTS, NOW)).toMatchObject({ duplicate: false });
      expect(countEvent(store, event, LOTS, NOW)).toEqual({ duplicate: true });
      expect(list(store)).toEqual([["ann", 5]]);
      to(NOW + 2 * DAY);
      due(store);
      expect(countEvent(store, event, LOTS, Date.now())).toEqual({ duplicate: true });
      expect(list(store)).toEqual([]);
    }));

  it("tallies, places and buckets equal a fresh count", () =>
    inside("fresh", (store) => {
      let seed = 11;
      const roll = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
      const boards = [{ key: "a", ties: "tiebreak", segment: true }, { key: "b", mode: "total", order: "low", buckets: true }, { key: "c", mode: "total", ties: "tiebreak", period: "last_7_days", segment: true }];
      made(store, ...boards);
      for (let i = 0; i < 400; i++) {
        to(Date.now() + roll(90) * MINUTE);
        if (roll(3)) due(store); // Else the alarm is late.
        const scores = boards.map(({ key }) => ({ board: key, score: roll(2000) - 500, tiebreak: roll(50) }));
        countEvent(store, { player: `p${roll(8)}`, key: `r${i}`, at: Date.now() - roll(26 * 60) * MINUTE, segment: ["PT", "FR"][roll(2)], scores }, LOTS, Date.now());
        if (i % 50 === 0) hidePlayer(store, `p${roll(8)}`, (["everyone", "nobody", "public"] as const)[roll(3)]!, LOTS, Date.now());
        if (i % 10 === 0) (due(store), whole(store));
      }
      due(store);
      whole(store);
      expect(recent(store).length).toBeGreaterThan(50);
      to(Date.now() + 8 * DAY);
      due(store);
      for (const table of ["recent", "entry", "tally", "tally_tie", "timer"]) expect(store.all(`SELECT * FROM ${table}`), table).toEqual([]);
    }));
});

/* ---- What such a board has, and what not ---- */

describe("the settings", () => {
  const REFUSED: [string, object, string?][] = [
    ["mode", { mode: "first" }, "A board for the last 24 hours or 7 days takes `mode` `best` or `total`."],
    ["mode", { mode: "latest" }, "A board for the last 24 hours or 7 days takes `mode` `best` or `total`."],
    ["teams", { teams: true }, "`teams` do not work with a board for the last 24 hours or 7 days."],
    ["prizes", { prizes: [{ to: 1, currency: "coins", amount: 5 }] }, "`prizes` need a board with a period that ends: day, week, month, season or once."],
    ["steam", { steam: 7001 }],
  ];
  it("what such a board can't have is refused", () =>
    inside("limits", (store) => {
      for (const period of ["last_24_hours", "last_7_days"]) {
        for (const [field, more, message] of REFUSED) {
          const no = { refused: "bad_request", board: "hot", issues: [{ field: `boards.${field}`, message: message ?? expect.stringContaining("`steam` needs") }] };
          expect(save(store, { period, ...more }), field).toEqual(no); // A new board.
          made(store, { key: "hot", period: "all", mode: "best" });
          expect(save(store, { period, ...more }), field).toEqual(no); // And a change of one.
          store.change(NOW, () => store.all("DELETE FROM board"));
        }
        for (const more of [{ one_period: true }, { opens_before: 5 }, { closes_after: 5 }]) expect(boardSchema.safeParse({ key: "hot", title: "Hot", mode: "best", period, ...more }).success).toBe(false);
        for (const mode of ["best", "total"]) made(store, { period, mode });
      }
      expect(["all", "last_24_hours", "last_7_days", "day", "once"].map((period) => hasPeriods({ period }))).toEqual([false, false, false, true, true]);
    }));

  it("says in words what it does", () => {
    const words = (more: object) => inWords({ ...parse(more), list_from: null, public: false, page: false, archived: false, steam: null, shown: { as: "number", decimals: 0, unit: null }, prizes: [], description: null, icon: null, banner: null, ...more } as any);
    expect(words({})).toBe("Each player has one entry. Their best score counts, and higher is better. Players with the same score share a place. Only the last 24 hours count. The list moves on every full hour, so a score leaves it 24 to 25 hours after it happened. The player's next best score from that time then takes its place.");
    expect(words({ mode: "total", period: "last_7_days" })).toMatch(/Only the last 7 days count\. The list moves on every 6 hours, from midnight UTC, so a score leaves it 7 days to 7 days and 6 hours after it happened\. A total loses what leaves\.$/);
    expect(words({ archived: true })).toMatch(/It's closed for new scores, so its list becomes empty as time passes\.$/);
  });

  it("a named period is bad_period", async () => {
    await inside("named", (store) => {
      made(store);
      expect(countEvent(store, { player: "ann", key: "k", at: NOW, scores: [{ board: "hot", score: 1, period: "2038-12-23" }] }, LOTS, NOW)).toEqual({ refused: "bad_period", board: "hot" });
      expect(load(store, { player: "ann", score: 1, at: NOW, period: "2038-12-23" })).toEqual({ refused: "bad_period", board: "hot", line: 0 });
    });
    const said = await runInDurableObject(appObject(env, { id: "window named", jurisdiction: "eu" }), (app) => [app.top("hot", { period: ["2038-12-23"] }, 10), app.top("hot", {}, 10)]);
    expect(said[0]).toEqual({ refused: "bad_period", board: "hot" });
    expect(said[1]).toMatchObject({ board: "hot", period: [""], since: "2038-12-22T12:00:00.000Z", of: 0, list: [] });
  });

  it("only such a board says `since`, in every read", async () => {
    const read = await runInDurableObject(appObject(env, { id: "window since", jurisdiction: "eu" }), (app) => {
      made(app.store, { public: true, page: true, buckets: true }, { key: "all", period: "all", public: true, page: true, buckets: true });
      send(app.store, "ann", 5);
      return ["hot", "all"].map((key) => [app.top(key, {}, 5), app.view(key, {}, "ann"), app.buckets(key, {}), app.among(key, {}, ["ann"]), app.publicTop(key, {}, 5), app.publicView(key, {}), app.publicBuckets(key, {}), app.publicEmbed(key, {}, 5)].map((said) => (said as { since?: string }).since));
    });
    expect(read).toEqual([Array(8).fill("2038-12-22T12:00:00.000Z"), Array(8).fill(undefined)]);
  });

  it("a board can't change its rules while a slot is left", () =>
    inside("locked", (store) => {
      made(store);
      send(store, "ann", 5);
      expect(save(store, { period: "last_7_days" })).toEqual({ refused: "board_in_use", board: "hot", fields: ["period"] });
      // The alarm is late, and the entry went another way. The slot still holds the board.
      to(NOW + 2 * DAY);
      hidePlayer(store, "ann", "everyone", LOTS, Date.now());
      expect([store.all("SELECT * FROM entry"), recent(store).length]).toEqual([[], 1]);
      expect(save(store, { period: "all" })).toMatchObject({ refused: "board_in_use" });
      due(store);
      made(store, { period: "all" });
    }));

  it("a closed board becomes empty", () =>
    inside("closed", (store) => {
      made(store);
      send(store, "ann", 5);
      made(store, { archived: true });
      expect(result(store, "bob", 5)).toBe("archived");
      expect(list(store)).toEqual([["ann", 5]]);
      to(NOW + 25 * HOUR);
      due(store);
      expect(list(store)).toEqual([]);
    }));

  it("needs no yes of its own from players", () => {
    const needs = (period: string) => needsOf(turnsOn({ boards: [parse({ period })] }, { boards: [] }), "https://x.test");
    expect(needs("last_24_hours")).toEqual(needs("all"));
  });
});

/* ---- The alarm ---- */

describe("the alarm", () => {
  /** Rows of many players in the slot of now, without an event for each. `later`: every such player has a worse score an hour later too. */
  const fill = (store: Store, n: number, later = 0) =>
    store.change(Date.now(), () => {
      const board = boardFor(store, "hot")!;
      for (let i = 1; i <= n; i++) {
        store.all("INSERT INTO player (number, external_id, handle, created) VALUES (?, ?, ?, 0)", i, `f${i}`, `handle ${i}`);
        enter(store, i, board, entryOf(board.settings, { score: 100 + i }, "", undefined, Date.now()), true);
        if (later && i % later === 0) enter(store, i, board, entryOf(board.settings, { score: i % 50 }, "", undefined, Date.now() + 5 * MINUTE), true);
      }
    });

  it("1,200 players leave in pieces", () =>
    inside("pieces", (store) => {
      made(store);
      fill(store, 1200);
      to("2038-12-24T13:00:00Z");
      const round = () => store.change(Date.now(), () => runDue(store, Date.now()));
      expect(round()).toBe(501); // The timer and 500 rows.
      expect([recent(store).length, list(store).length, since(store)]).toEqual([700, 100, "2038-12-23T12:00:00.000Z"]);
      expect(timers(store)).toEqual(["2038-12-24T13:00:00.000Z"]); // Still due.
      // An event between two pieces, of somebody who still has an old row.
      expect(result(store, "f1100", 3)).toBe("counted");
      expect(store.all("SELECT score FROM entry WHERE player = 1100")).toEqual([{ score: 3 }]);
      expect([round(), round(), round()]).toEqual([501, 201, 0]);
      expect(list(store)).toEqual([["f1100", 3]]);
      expect(timers(store)).toEqual(["2038-12-25T14:00:00.000Z"]);
      whole(store);
    }));

  it("a late alarm", () =>
    inside("late alarm", (store) => {
      made(store);
      for (const [i, score] of [90, 80, 70].entries()) (to(NOW + i * HOUR), send(store, "ann", score), send(store, "bob", score));
      to(NOW + 26 * HOUR); // 14:20: two slots are too old, and nobody took them out.
      expect(since(store)).toBe("2038-12-23T12:00:00.000Z");
      expect(list(store)).toEqual([["ann", 90], ["bob", 90]]);
      expect(result(store, "ann", 10)).toBe("kept"); // 70 still stands.
      expect(list(store)).toEqual([["bob", 90], ["ann", 70]]);
      expect(due(store)).toBe(1); // Both slots at once.
      expect(list(store)).toEqual([["ann", 70], ["bob", 70]]);
      expect(since(store)).toBe("2038-12-23T14:00:00.000Z");
      whole(store);
    }));

  it("the next score sets a timer that was lost or is wrong", () =>
    inside("lost", (store) => {
      made(store);
      send(store, "ann", 5);
      const right = timers(store);
      for (const harm of ["DELETE FROM timer", "UPDATE timer SET due = due + 86400000"]) {
        store.change(NOW, () => store.all(harm));
        send(store, "bob", 5);
        expect(timers(store)).toEqual(right);
      }
      // One of a board that is gone goes too.
      store.change(NOW, () => (store.all("DELETE FROM board"), store.all("UPDATE timer SET due = 0")));
      due(store);
      expect(timers(store)).toEqual([]);
    }));

  it("a full day waits for midnight", async () => {
    await madeStudio("window-full");
    const { app } = await liveApp({ user: "owner of window-full", workspace: "window-full", role: "owner" });
    const object = appObject(env, app);
    await runInDurableObject(object, ({ store }) => (made(store), fill(store, 1200)));
    to("2038-12-24T13:00:00Z");
    await limitRows(app.id, 1);
    await runInDurableObject(object, (_, { storage }) => storage.setAlarm(Date.now()));
    await runDurableObjectAlarm(object);
    const look = () => runInDurableObject(object, async ({ store }, { storage }) => ({ left: recent(store).length, since: since(store), next: iso(await storage.getAlarm()) }));
    // The day was not full when it woke, so it looks once more.
    expect(await look()).toMatchObject({ left: 700 });
    await runDurableObjectAlarm(object);
    expect(await look()).toEqual({ left: 200, since: "2038-12-23T12:00:00.000Z", next: "2038-12-25T00:00:00.000Z" });
    expect(await runInDurableObject(object, ({ store }) => list(store).length)).toBe(100); // The old scores still stand, and `since` says so.
    to("2038-12-25T00:00:00Z");
    await runDurableObjectAlarm(object);
    expect(await look()).toMatchObject({ left: 0, since: "2038-12-24T00:00:00.000Z" });
  });

  it("500 streaks, a period and a window that are due all run in one wake", async () => {
    await madeStudio("window-busy");
    const { app } = await liveApp({ user: "owner of window-busy", workspace: "window-busy", role: "owner" });
    const object = appObject(env, app);
    await runInDurableObject(object, ({ store }) => {
      made(store, {}, { key: "daily", period: "day" });
      saveSetup(store, setupSchema.parse({ streaks: [{ key: "days", title: "Days", on: "won", warn_before: 60 }] }), NOW);
      fill(store, 600);
      send(store, "ann", 5, { board: "daily" });
      store.change(NOW, () => {
        for (let i = 1; i <= 500; i++) store.all("INSERT INTO timer (kind, ref, due, day) VALUES ('streak', ?, ?, '2038-12-23')", `1:${i}`, NOW);
      });
    });
    to("2038-12-24T13:00:00Z");
    await runInDurableObject(object, (_, { storage }) => storage.setAlarm(Date.now()));
    await runDurableObjectAlarm(object);
    const left = await runInDurableObject(object, ({ store }) => [store.all<{ n: number }>("SELECT count(*) AS n FROM timer WHERE due <= ?", Date.now())[0]!.n, recent(store).length, list(store).length]);
    expect(left).toEqual([0, 0, 0]);
  });

  it("the clock of a test app moves through every slot, and a reset empties the table", async () => {
    const actor = { user: "owner of window-clock", workspace: "window-clock", role: "owner" } as const;
    await madeStudio("window-clock");
    const { app } = await liveApp(actor);
    const test = (await createTestApp(env, actor, app)) as App;
    const object = appObject(env, test);
    await runInDurableObject(object, ({ store }) => made(store, {}, { key: "sum", mode: "total", period: "last_7_days" }));
    const play = (score: number) => runInDurableObject(object, ({ store }) => countEvent(store, { player: "ann", key: `c${keys++}`, at: store.now(), scores: [{ board: "hot", score }, { board: "sum", score }] }, LOTS, store.now()));
    const lists = () => runInDurableObject(object, ({ store }) => [list(store), list(store, "sum")]);
    await play(50);
    await object.forward(120, LOTS);
    await play(20);
    expect(await lists()).toEqual([[["ann", 50]], [["ann", 70]]]);
    await object.forward(23 * 60, LOTS); // 13:20 the next day.
    expect(await lists()).toEqual([[["ann", 20]], [["ann", 70]]]);
    await object.forward(8 * 24 * 60, LOTS);
    expect(await lists()).toEqual([[], []]);
    await play(5);
    await object.resetClock(LOTS);
    expect(await runInDurableObject(object, ({ store }) => ["recent", "entry", "tally", "timer"].flatMap((table) => store.all(`SELECT * FROM ${table}`)))).toEqual([]);
  });
});

/* ---- Players ---- */

describe("a player", () => {
  it("hidden from everyone and back, with an expiry in between", () =>
    inside("hidden", (store) => {
      made(store, {}, { key: "sum", mode: "total" });
      const both = (player: string, score: number) => countEvent(store, { player, key: `k${keys++}`, at: Date.now(), scores: [{ board: "hot", score }, { board: "sum", score }] }, LOTS, Date.now());
      both("ann", 90);
      both("bob", 50);
      to(NOW + HOUR);
      both("ann", 30);
      hidePlayer(store, "ann", "everyone", LOTS, Date.now());
      whole(store);
      expect([list(store), recent(store).filter(({ player }) => player === 1).length]).toEqual([[["bob", 50]], 4]);
      to("2038-12-24T13:00:00Z");
      due(store);
      whole(store);
      both("ann", 10); // Still in the second pool.
      expect(store.all("SELECT score FROM entry WHERE board < 0 ORDER BY score")).toEqual([{ score: 30 }, { score: 40 }]);
      hidePlayer(store, "ann", "nobody", LOTS, Date.now());
      whole(store);
      expect([list(store), list(store, "sum")]).toEqual([[["ann", 30]], [["ann", 40]]]);
    }));

  it("restricted: nothing new comes in, and time goes on", () =>
    inside("restricted", (store) => {
      made(store);
      send(store, "ann", 5);
      restrictPlayer(store, "ann", true, NOW);
      expect(send(store, "ann", 9)).toEqual({ refused: "player_restricted" });
      to(NOW + 25 * HOUR);
      due(store);
      expect([list(store), recent(store)]).toEqual([[], []]);
    }));

  it("removing an entry takes the reserve too", () =>
    inside("remove entry", (store) => {
      made(store, {}, { key: "sum", mode: "total" });
      send(store, "ann", 9000);
      to(NOW + HOUR);
      send(store, "ann", 8000);
      send(store, "ann", 7, { board: "sum" });
      const all = recent(store).length;
      // A named period is on no such board.
      expect(removeEntry(store, "ann", "hot", "2038-12-23", Date.now())).toEqual({ removed: 0 });
      expect(recent(store)).toHaveLength(all);
      expect(removeEntry(store, "ann", "hot", "", Date.now())).toEqual({ removed: 1 });
      expect([list(store), list(store, "sum")]).toEqual([[], [["ann", 7]]]);
      expect(send(store, "ann", 3).scores[0].result).toBe("counted");
      expect(list(store)).toEqual([["ann", 3]]);
      whole(store);
    }));

  it("deleting a player leaves no row", () =>
    inside("delete", (store) => {
      made(store, {}, { key: "week", period: "last_7_days" }, { key: "sum", mode: "total" });
      for (const player of ["ann", "bob"]) for (const board of ["hot", "week", "sum"]) for (const ago of [0, 3, 20]) send(store, player, 10 + ago, { board, at: NOW - ago * HOUR });
      const bob = () => store.all("SELECT * FROM recent WHERE player = 2");
      const before = bob();
      to(NOW + 9 * DAY); // The alarm is late, and every slot is too old.
      hidePlayer(store, "ann", "everyone", LOTS, Date.now()); // So there is no entry to find them by.
      erase(store, "ann", Date.now(), LOTS, Date.now());
      expect(store.all("SELECT * FROM recent WHERE player = 1")).toEqual([]);
      expect(bob()).toEqual(before);
    }));

  it("a copy has all of it", () =>
    inside("copy", (store) => {
      made(store, { order: "low", segment: true });
      send(store, "ann", 60, { segment: "PT", show: { level: "a" }, at: NOW - HOUR });
      send(store, "ann", 40);
      send(store, "bob", 1);
      expect(copyOf(store, "ann")!.recent).toEqual([
        { board: "hot", segment: "PT", score: 60, tiebreak: 0, show: { level: "a" }, occurred_at: iso(NOW - HOUR) },
        { board: "hot", segment: null, score: 40, tiebreak: 0, show: null, occurred_at: iso(NOW) },
      ]);
      made(store, { key: "all", period: "all" });
      send(store, "cid", 1, { board: "all" });
      expect(copyOf(store, "cid")).not.toHaveProperty("recent");
    }));
});

describe("a merge", () => {
  /** ann has 50 now and 10 an hour ago, and the guest 80 an hour ago and 5 now. */
  const two = (store: Store, more: object = {}) => {
    made(store, more);
    for (const [player, score, ago] of [["ann", 50, 0], ["ann", 10, 1], ["guest", 80, 1], ["guest", 5, 0]] as const) send(store, player, score, { at: NOW - ago * HOUR });
  };
  const rows = (store: Store) => recent(store).map(({ player, score }) => [player, score]);

  it("keeps the best of each slot", () =>
    inside("merge best", (store) => {
      two(store);
      expect(merge(store, "ann", "guest")).toMatchObject({ duplicate: false });
      expect([rows(store), list(store)]).toEqual([[[1, 80], [1, 50]], [["ann", 80]]]);
      whole(store);
      to("2038-12-24T12:00:00Z");
      due(store);
      expect(list(store)).toEqual([["ann", 50]]);
    }));

  it("adds up totals, or keeps the one that is named", async () => {
    await inside("merge ask", (store) => {
      two(store, { mode: "total" });
      const before = [rows(store), list(store)];
      expect(merge(store, "ann", "guest")).toEqual({ refused: "both_have_totals" });
      expect([rows(store), list(store)]).toEqual(before);
      merge(store, "ann", "guest", { add: true });
      expect([rows(store), list(store)]).toEqual([[[1, 90], [1, 55]], [["ann", 145]]]);
      whole(store);
    });
    for (const [keep, sum] of [["player", 60], ["guest", 85]] as const)
      await inside(`merge ${keep}`, (store) => {
        two(store, { mode: "total" });
        merge(store, "ann", "guest", { keep });
        expect([rows(store).reduce((all, [, score]) => all + score!, 0), list(store)]).toEqual([sum, [["ann", sum]]]);
        whole(store);
      });
  });

  it("near the largest number loses nothing", () =>
    inside("merge large", (store) => {
      made(store, { mode: "total" });
      send(store, "ann", 5e14, { at: NOW - HOUR });
      send(store, "guest", 9e14, { at: NOW - HOUR });
      send(store, "guest", -9e14);
      const all = () => JSON.stringify(["player", "entry", "recent", "tally", "event_key"].map((table) => store.all(`SELECT * FROM ${table}`)));
      const before = all();
      // The two totals fit, and one slot does not.
      expect(merge(store, "ann", "guest", { add: true })).toEqual({ refused: "total_too_large", board: "hot" });
      expect(all()).toBe(before);
      // Nobody is there yet, so nothing is added up.
      expect(merge(store, "new", "guest", { add: true })).toMatchObject({ duplicate: false });
      expect(recent(store).filter(({ player }) => player === numberOf(store, "new")).map(({ score }) => score)).toEqual([9e14, -9e14]);
      whole(store);
    }));

  it("changes nothing for a guest whose rows are all too old", () =>
    inside("merge old", (store) => {
      made(store, { mode: "total" });
      send(store, "guest", 80);
      to(NOW + 26 * HOUR); // The alarm is late.
      send(store, "ann", 50);
      expect(merge(store, "ann", "guest", { keep: "guest" })).toMatchObject({ duplicate: false });
      expect(list(store)).toEqual([["ann", 50]]);
      due(store);
      whole(store);
    }));

  it("comes with a sign-in, from the guest of the device", async () => {
    const object = appObject(env, { id: "window sign-in", jurisdiction: "eu" });
    await runInDurableObject(object, ({ store }) => {
      made(store, { mode: "total", unchecked: true, run_code: true, least_seconds: 1, most: 1000 });
      send(store, "open-1", 0, { guest: true, scores: [] });
      store.change(NOW, () => store.all("UPDATE player SET device = 1, guest = 1"));
      for (const ago of [2, 0]) {
        to(NOW - ago * HOUR);
        const { run } = startRun(store, { player: "open-1", board: "hot" }, LOTS, Date.now()) as { run: string };
        to(Date.now() + 5000);
        expect(countEvent(store, { player: "open-1", key: `s${ago}`, at: Date.now(), scores: [{ board: "hot", score: 10 + ago, run }] }, LOTS, Date.now())).toMatchObject({ scores: [{ result: "counted" }] });
      }
      const said = signIn(store, { id: `pl_${"x".repeat(32)}`, provider: "google", nonce: "n1", ends: Date.now() + HOUR, guest: { id: "open-1", ended: 0 } } as never, LOTS, Date.now());
      expect(said).not.toHaveProperty("refused");
      expect(list(store)).toEqual([[`pl_${"x".repeat(32)}`, 22]]);
      expect(new Set(recent(store).map(({ player }) => player))).toEqual(new Set([numberOf(store, `pl_${"x".repeat(32)}`)]));
      whole(store);
    });
  });
});

/* ---- Imports, and marks ---- */

describe("an import", () => {
  it("twice changes nothing", async () => {
    for (const mode of ["best", "total"])
      await inside(`import ${mode}`, (store) => {
        made(store, { mode });
        const lines = [{ player: "ann", score: 50, at: NOW - 3 * HOUR }, { player: "ann", score: 20, at: NOW }, { player: "bob", score: 5, at: NOW }];
        expect(load(store, ...lines)).toEqual({ counted: mode === "best" ? 2 : 3, kept: mode === "best" ? 1 : 0, deleted: 0 });
        const all = () => JSON.stringify([recent(store), store.all("SELECT * FROM entry"), store.all("SELECT * FROM tally")]);
        const before = all();
        expect(load(store, ...lines)).toEqual({ counted: 0, kept: 3, deleted: 0 });
        expect(all()).toBe(before);
        expect(list(store)).toEqual([["ann", mode === "best" ? 50 : 70], ["bob", 5]]);
        // A slot that has a sum keeps it.
        if (mode === "total") expect(load(store, { player: "ann", score: 999, at: NOW })).toMatchObject({ kept: 1 });
        whole(store);
      });
  });

  it("an old line refuses the batch", () =>
    inside("import old", (store) => {
      made(store);
      expect(load(store, { player: "ann", score: 50, at: NOW }, { player: "bob", score: 50, at: NOW - 25 * HOUR })).toEqual({ refused: "not_recent", board: "hot", line: 1 });
      expect([list(store), recent(store)]).toEqual([[], []]);
    }));
});

describe("an unusual mark", () => {
  const filled = (store: Store) => {
    made(store, { unusual: 4 });
    // Honest scores of later, so that they stay when the marked one leaves.
    for (let i = 0; i < 30; i++) load(store, { player: `p${i}`, score: 100 + i, at: Date.now() });
  };
  const marks = (store: Store) => listUnusual(store, boardFor(store, "hot")!).map(({ player, score, at }) => [player, score, at]);

  it("goes with its score, and keeps its first day when the score gets better", () =>
    inside("mark", (store) => {
      filled(store);
      expect(send(store, "cheat", 9000).scores[0]).toMatchObject({ unusual: true });
      to(NOW + HOUR);
      for (let i = 0; i < 30; i++) load(store, { player: `p${i}`, score: 100 + i, at: Date.now() });
      expect(send(store, "cheat", 9500).scores[0]).toMatchObject({ unusual: true });
      expect(marks(store)).toEqual([["cheat", 9500, iso(NOW)]]);
      send(store, "cheat", 120, { at: Date.now() + 5 * MINUTE });
      to("2038-12-24T13:00:00Z");
      due(store);
      expect(marks(store)).toEqual([["cheat", 9500, iso(NOW)]]); // Only the 9000 left.
      to("2038-12-24T14:00:00Z");
      due(store);
      expect([marks(store), countUnusual(store)]).toEqual([[], {}]);
    }));

  it("stays on a total when only the harmless part of it leaves", () =>
    inside("mark-total", (store) => {
      made(store, { unusual: 4, mode: "total" });
      send(store, "cheat", 10);
      to(NOW + HOUR);
      for (let i = 0; i < 30; i++) load(store, { player: `p${i}`, score: 100 + i, at: Date.now() });
      expect(send(store, "cheat", 100_000).scores[0]).toMatchObject({ unusual: true });
      to("2038-12-24T13:00:00Z");
      due(store);
      expect([list(store)[0], marks(store), countUnusual(store)]).toEqual([["cheat", 100_000], [["cheat", 100_000, iso(NOW + HOUR)]], { hot: 1 }]);
    }));

  it("goes to the next best score when that is unusual too, and to nobody who had none", () =>
    inside("mark-best", (store) => {
      filled(store);
      expect(send(store, "cheat", 9000).scores[0]).toMatchObject({ unusual: true });
      load(store, { player: "brought", score: 9100, at: NOW }); // An import marks nobody.
      to(NOW + HOUR);
      for (let i = 0; i < 30; i++) load(store, { player: `p${i}`, score: 100 + i, at: Date.now() });
      expect(result(store, "cheat", 8990)).toBe("kept");
      load(store, { player: "brought", score: 8980, at: Date.now() });
      to("2038-12-24T13:00:00Z");
      due(store);
      expect([list(store).slice(0, 2), marks(store)]).toEqual([[["cheat", 8990], ["brought", 8980]], [["cheat", 8990, iso(NOW)]]]);
    }));

  it("that a person called fine stays", () =>
    inside("fine", (store) => {
      filled(store);
      send(store, "good", 9000);
      expect(markFine(store, "good", "hot", "", NOW)).toEqual({ fine: true });
      to(NOW + 25 * HOUR);
      due(store);
      expect(list(store)).toEqual([]);
      expect(store.all("SELECT score, fine FROM unusual")).toEqual([{ score: 9000, fine: 1 }]);
      expect(marks(store)).toEqual([]);
      filled(store);
      expect(send(store, "good", 8900).scores[0]).not.toHaveProperty("unusual");
    }));
});

/* ---- What it costs ---- */

describe("the cost", () => {
  it("an event without such a board costs no more than before", () =>
    inside("free", (store) => {
      made(store, { key: "all", period: "all" }, { key: "daily", period: "day" });
      send(store, "ann", 5, { board: "all" });
      const asked = vi.spyOn(store, "all");
      const written = store.today(NOW).rows_written;
      send(store, "ann", 6, { scores: [{ board: "all", score: 6 }, { board: "daily", score: 6 }] });
      const queries = asked.mock.calls.map(([query]) => query).join("\n");
      asked.mockRestore();
      expect(queries).toContain("INSERT INTO entry");
      expect(queries).not.toMatch(/recent|'window'/);
      expect(store.today(NOW).rows_written - written).toBe(12); // With its key, its line in the log, the player and the count of the day.
    }));

  /** Only what the board costs: the key, the log, the player and the line of the day are the same on every board. */
  const cost = (store: Store, run: () => void) =>
    store.change(Date.now(), () => {
      const [written, read] = [store.today(Date.now()).rows_written, store.rowsRead];
      run();
      const reads = store.rowsRead - read;
      return { written: store.today(Date.now()).rows_written - written, read: reads };
    });
  const put = (store: Store, player: number, score: number, at = Date.now(), key = "hot") => {
    const board = boardFor(store, key)!;
    return cost(store, () => enter(store, player, board, entryOf(board.settings, { score }, "", undefined, at), true));
  };
  const people = (store: Store, n: number) =>
    store.change(Date.now(), () => {
      for (let i = 1; i <= n; i++) store.all("INSERT INTO player (number, external_id, handle, created) VALUES (?, ?, ?, 0)", i, `f${i}`, `handle ${i}`);
    });

  it("rows of an event and of an expiry", () =>
    inside("rows", (store) => {
      made(store, {}, { key: "week", period: "last_7_days" }, { key: "all", period: "all" });
      people(store, 3);
      put(store, 2, 77); // The timer of the board is there, and somebody is in this step.
      put(store, 2, 77, NOW, "week");
      put(store, 2, 77, NOW, "all");
      const said = {
        "all time, first": put(store, 1, 50, NOW, "all"),
        first: put(store, 1, 50),
        "better, same slot": put(store, 1, 60),
        "worse, same slot": put(store, 1, 40),
        "worse, later slot": put(store, 1, 40, NOW + HOUR - 20 * MINUTE),
        "better, later slot": put(store, 1, 70, NOW + HOUR - 20 * MINUTE),
        "7 days, first": put(store, 1, 50, NOW, "week"),
        "7 days, worse, same slot": put(store, 1, 40, NOW, "week"),
      };
      expect(Object.fromEntries(Object.entries(said).map(([what, { written }]) => [what, written]))).toEqual({
        "all time, first": 3, first: 4, "better, same slot": 5, "worse, same slot": 0, "worse, later slot": 1, "better, later slot": 5, "7 days, first": 4, "7 days, worse, same slot": 0,
      });
      for (const [what, { read }] of Object.entries(said)) expect(read, what).toBeLessThanOrEqual(what.startsWith("all time") ? 1 : what.startsWith("7") ? 34 : 33);
    }));

  it("a score leaves with fewer rows than it came with", async () => {
    const N = 1000;
    for (const later of [false, true])
      await inside(`leaves ${later}`, (store) => {
        to(NOW);
        made(store);
        people(store, N);
        let came = 0;
        for (let i = 1; i <= N; i++) came += put(store, i, 100 + i).written;
        if (later) for (let i = 2; i <= N; i += 2) came += put(store, i, i % 50, NOW + HOUR).written; // Half have a later one, which is worse.
        to("2038-12-24T13:00:00Z");
        let [left, read, rounds] = [0, 0, 0];
        while ((firstTimer(store) ?? Infinity) <= Date.now()) {
          const one = cost(store, () => runDue(store, Date.now()));
          [left, read, rounds] = [left + one.written, read + one.read, rounds + 1];
        }
        expect(recent(store)).toHaveLength(later ? N / 2 : 0);
        whole(store);
        expect(left).toBeLessThan(came);
        expect(left / N).toBeLessThanOrEqual(later ? 4.1 : 3.1);
        expect(read / N).toBeLessThanOrEqual(34);
      });
  });

  it("the worst case is a worse score every hour: each one that leaves makes room for the next, and costs more than it did to come", () =>
    inside("worst", (store) => {
      made(store);
      const written = (run: () => void) => {
        const before = store.today(Date.now()).rows_written;
        run();
        return store.today(Date.now()).rows_written - before;
      };
      const [players, hours] = [50, 24];
      let [came, left] = [0, 0];
      for (let hour = 0; hour < hours; hour++) {
        to(NOW + hour * HOUR);
        came += written(() => { for (let i = 0; i < players; i++) send(store, `w${i}`, 90_000 - hour * 3000 - i * 50); });
      }
      for (let hour = 0; hour < hours; hour++) (to(NOW + (25 + hour) * HOUR), (left += written(() => due(store))));
      expect(recent(store)).toEqual([]);
      expect(left).toBeGreaterThan(came);
      expect([came / players / hours <= 4.4, left / players / hours <= 5]).toEqual([true, true]);
    }));
});
