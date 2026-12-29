import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { boardFor, inWords, listBoards, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { hidePlayer } from "../worker/app-object/hidden";
import { importEntries } from "../worker/app-object/import";
import { mergePlayers } from "../worker/app-object/merge";
import { makeCode, useCode } from "../worker/app-object/move";
import { queue, saveEndpoint } from "../worker/app-object/outbox";
import { playerFor } from "../worker/app-object/player";
import { countPlayers } from "../worker/app-object/ways";
import { copyOf, newestPlayers, placesOf, removeEntry } from "../worker/app-object/person";
import { readProgress } from "../worker/app-object/progress";
import { startRun } from "../worker/app-object/run";
import { stepOf } from "../worker/app-object/schema";
import { type SentEvent, countEvent, countLook } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { putSignIn } from "../worker/app-object/sign-ins";
import { DAY, type Store } from "../worker/app-object/store";
import { joinTeam, saveTeam } from "../worker/app-object/team";
import { publicTop, publicView, top, view } from "../worker/app-object/view";
import { type Actor, createApp } from "../worker/apps";
import { board as boardSchema, event as eventSchema, importBatch, setup as setupSchema } from "../worker/schemas";
import { madeStudio, secretFor } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
const HOUR = 3_600_000;
const MINUTE = 60_000;
const LOTS = room(1e9);
const ALL = { periods: [""] };

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

const boardsOf = (...boards: object[]) => boards.map((one) => boardSchema.parse({ title: "Board", mode: "best", ...one }));
const boards = (store: Store, ...list: object[]) => expect(saveBoards(store, boardsOf(...list), false, NOW)).toMatchObject({ saved: true });
const setUp = (store: Store, sent: z.input<typeof setupSchema>) => expect(saveSetup(store, setupSchema.parse(sent), NOW)).toMatchObject({ saved: true });

let keys = 0;
type More = Partial<SentEvent> & { now?: number };
const send = (store: Store, player: string, scores: SentEvent["scores"], more: More = {}) => {
  const { now = NOW, ...event } = more;
  return countEvent(store, { player, key: `k${keys++}`, at: now, scores, ...event }, LOTS, now) as any;
};
const score = (store: Store, player: string, board: string, value: number, more: More = {}) => send(store, player, [{ board, score: value }], more);
const guestScore = (store: Store, player: string, board: string, value: number, more: More = {}) => score(store, player, board, value, { guest: true, ...more });
const merge = (store: Store, player: string, guest: string, add = false, key = `m${keys++}`, now = NOW) => mergePlayers(store, player, { guest, add }, key, LOTS, now) as any;

const player = (store: Store, id: string) =>
  store.all<{ number: number; guest: number; hidden: number; created: number }>("SELECT number, guest, hidden, created FROM player WHERE external_id = ?", id)[0];

/** Every table that has rows of a player, and how many the player with this number has. */
const PLAYER_TABLES = ["entry", "recent", "event_key", "streak", "balance", "ledger", "progress", "run", "move_code", "passkey", "passkey_ask", "team_member", "team_part"];
const rowsOf = (store: Store, number: number) =>
  Object.fromEntries(PLAYER_TABLES.map((table) => [table, store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE player = ?`, number)[0]!.n]));
const NONE = Object.fromEntries(PLAYER_TABLES.map((table) => [table, 0]));

/** All that is stored, to show that a refusal changed nothing. */
const everything = (store: Store) =>
  Object.fromEntries(
    ["player", "entry", "recent", "tally", "tally_tie", "event_key", "streak", "balance", "ledger", "progress", "rare", "shared", "timer", "run", "move_code", "passkey", "passkey_ask", "deleted", "outbox"].map((table) => [
      table,
      store.all(`SELECT * FROM ${table}`).map((row) => JSON.stringify(row)).sort(),
    ]),
  );

/** The tallies must equal a fresh count, also those of the pool of hidden players. */
function checkTallies(store: Store) {
  const settings = new Map(store.all<{ id: number; key: string }>("SELECT id, key FROM board").map(({ id, key }) => [id, boardFor(store, key)!.settings]));
  const fresh = new Map<string, number>();
  for (const entry of store.all<{ board: number; period: string; segment: string | null; score: number; tiebreak: number; player: number }>("SELECT * FROM entry")) {
    const board = settings.get(Math.abs(entry.board))!;
    // Each entry is in the pool that goes with its player.
    const hidden = store.all<{ hidden: number }>("SELECT hidden FROM player WHERE number = ?", entry.player)[0]!.hidden;
    expect(entry.board < 0).toBe(hidden === 2);
    for (const segment of entry.segment ? ["", entry.segment] : [""]) {
      const add = (...key: unknown[]) => fresh.set(key.join("|"), (fresh.get(key.join("|")) ?? 0) + 1);
      add(entry.board, entry.period, segment, stepOf(entry.score, board.buckets).step);
      if (board.ties === "tiebreak") add(entry.board, entry.period, segment, entry.score, stepOf(entry.tiebreak).step, "tie");
    }
  }
  const kept = new Map<string, number>();
  for (const r of store.all("SELECT * FROM tally")) kept.set([r.board, r.period, r.segment, r.step].join("|"), r.count as number);
  for (const r of store.all("SELECT * FROM tally_tie")) kept.set([r.board, r.period, r.segment, r.score, r.step, "tie"].join("|"), r.count as number);
  expect(Object.fromEntries([...kept].sort())).toEqual(Object.fromEntries([...fresh].sort()));
}

function checkLedger(store: Store) {
  const sums = store.all("SELECT player, rule, sum(amount) AS amount FROM ledger GROUP BY player, rule ORDER BY player, rule");
  expect(sums).toEqual(store.all("SELECT player, rule, amount FROM balance ORDER BY player, rule"));
}

function checkRare(store: Store) {
  const fresh = new Map<string, number>();
  for (const { rule, level } of store.all<{ rule: number; level: number }>("SELECT rule, ifnull(best, level) AS level FROM progress")) {
    for (let one = 1; one <= level; one++) fresh.set(`${rule}:${one}`, (fresh.get(`${rule}:${one}`) ?? 0) + 1);
  }
  const kept = store.all<{ rule: number; level: number; count: number }>("SELECT rule, level, count FROM rare").map((r) => [`${r.rule}:${r.level}`, r.count] as const);
  expect(Object.fromEntries(kept)).toEqual(Object.fromEntries(fresh));
}

/** A number from a seed, so that a failure can be run again. */
const dice = (seed: number) => (below: number) => {
  seed = (seed * 48271) % 2147483647;
  return seed % below;
};

describe("a guest", () => {
  it("is marked at their first event, and only then", () =>
    inside("guest-mark", (store) => {
      boards(store, { key: "b" });
      guestScore(store, "g", "b", 1);
      score(store, "a", "b", 1);
      // Somebody who played already is no new guest.
      guestScore(store, "a", "b", 2);
      expect([player(store, "g")!.guest, player(store, "a")!.guest]).toEqual([1, 0]);
      // Left out, the mark stays. False takes it away, and it does not come back.
      score(store, "g", "b", 2);
      expect(player(store, "g")!.guest).toBe(1);
      score(store, "g", "b", 3, { guest: false });
      expect(player(store, "g")!.guest).toBe(0);
      guestScore(store, "g", "b", 4);
      expect(player(store, "g")!.guest).toBe(0);
    }));

  it("can start a run or have a look before their first event, and is still marked at it", () =>
    inside("guest-run", (store) => {
      boards(store, { key: "b" });
      expect(startRun(store, { player: "g", board: "b" }, LOTS, NOW)).toHaveProperty("run");
      countLook(store, "h", { avatar: 1 }, NOW, LOTS, NOW);
      guestScore(store, "g", "b", 1);
      guestScore(store, "h", "b", 1);
      expect([player(store, "g")!.guest, player(store, "h")!.guest]).toEqual([1, 1]);
    }));

  it("is not somebody whose old results were imported", () =>
    inside("guest-imported", (store) => {
      boards(store, { key: "b" });
      importEntries(store, importBatch.parse({ board: "b", entries: [{ player: "old", occurred_at: new Date(NOW - DAY).toISOString(), score: 1 }] }), LOTS, NOW);
      guestScore(store, "old", "b", 2);
      expect(player(store, "old")!.guest).toBe(0);
    }));

  it("is not unmarked by a resend, which changes nothing", () =>
    inside("guest-resend", (store) => {
      boards(store, { key: "b" });
      guestScore(store, "g", "b", 1);
      score(store, "g", "b", 2, { key: "once" });
      expect(score(store, "g", "b", 2, { key: "once", guest: false })).toEqual({ duplicate: true });
      expect(player(store, "g")!.guest).toBe(1);
    }));

  it("goes after the quiet days of the app, and others stay", () =>
    inside("guest-quiet", (store) => {
      boards(store, { key: "b" });
      setUp(store, { guest_days: 30 });
      guestScore(store, "quiet", "b", 1);
      guestScore(store, "looked", "b", 2);
      score(store, "member", "b", 3);
      countLook(store, "looked", { avatar: 1 }, NOW + 20 * DAY, LOTS, NOW + 20 * DAY);
      const numbers = ["quiet", "looked", "member"].map((id) => player(store, id)!.number);
      const names = () => store.all<{ external_id: string }>("SELECT external_id FROM player ORDER BY number").map((row) => row.external_id);
      clean(store, NOW + 30 * DAY);
      expect(names()).toEqual(["quiet", "looked", "member"]);
      clean(store, NOW + 31 * DAY);
      expect(names()).toEqual(["looked", "member"]);
      expect(rowsOf(store, numbers[0]!)).toEqual(NONE);
      clean(store, NOW + 52 * DAY);
      expect(names()).toEqual(["member"]);
      checkTallies(store);
    }));
});

const RULES = [
  { key: "first", mode: "first" },
  { key: "best", mode: "best", order: "low", ties: "tiebreak", segment: true },
  { key: "latest", mode: "latest", period: "day", one_period: true, opens_before: 10080, closes_after: 10080 },
  { key: "daily", mode: "best", period: "day", opens_before: 10080, closes_after: 10080 },
  { key: "sum", mode: "total", period: "week", ties: "tiebreak", segment: true, opens_before: 10080, closes_after: 10080 },
];
const SETUP = {
  streaks: [{ key: "days", title: "Days", on: "go", freezes: { start: 1, max: 2, earn_every: 3 } }],
  currencies: [{ key: "xp", title: "XP", levels: { first: 5 }, earn: [{ on: "go", each: 1 }] }],
  goals: [
    { key: "few", title: "Few", steps: [{ on: "go", count: 3 }] },
    { key: "many", title: "Many", steps: [{ on: "go", count: 40 }], levels: [2, 10, 40] },
    { key: "all", title: "All", steps: [{ on: "go", count: 1000 }], for: "everyone" as const },
  ],
} satisfies z.input<typeof setupSchema>;

/** One made-up result of somebody, at most 6 days old. */
const random = (roll: ReturnType<typeof dice>): More & { at: number; scores: NonNullable<SentEvent["scores"]> } => ({
  at: NOW - roll(6 * 24) * HOUR,
  segment: [undefined, "PT", "ES"][roll(3)],
  look: roll(4) ? undefined : { avatar: roll(9) },
  scores: [...new Set([roll(RULES.length), roll(RULES.length)])].map((i) => ({ board: RULES[i]!.key, score: roll(8) ? roll(12) : 1000 + roll(5000), tiebreak: roll(4), version: roll(5) })),
  actions: roll(3) ? [{ name: "go", amount: 1 + roll(4) }] : undefined,
});

/** What the players of an app have, by their ids, so that two apps can be held against each other. */
const holds = (store: Store) => ({
  players: store.all("SELECT external_id, look_json, created, last_day, hidden FROM player ORDER BY external_id"),
  entries: store.all("SELECT external_id, board, period, segment, score, tiebreak, version, occurred FROM entry JOIN player ON number = player ORDER BY external_id, board, period"),
  balances: store.all("SELECT external_id, rule, amount FROM balance JOIN player ON number = player ORDER BY external_id, rule"),
  goals: store.all("SELECT external_id, rule, counts_json, level FROM progress JOIN player ON number = player ORDER BY external_id, rule"),
  streaks: store.all<{ external_id: string }>("SELECT external_id FROM player ORDER BY external_id").map(({ external_id }) => (readProgress(store, external_id, 0, NOW) as any).streaks),
  rare: store.all("SELECT * FROM rare ORDER BY rule, level"),
  tally: store.all("SELECT * FROM tally ORDER BY board, period, segment, step"),
  ties: store.all("SELECT * FROM tally_tie ORDER BY board, period, segment, score, step"),
});

describe("a merge", () => {
  it("is the same as if the player had sent everything under one id, on random games", async () => {
    for (let game = 0; game < 25; game++) {
      const roll = dice(game * 7 + 3);
      const events: { who: string; event: ReturnType<typeof random>; key: string }[] = [];
      // Two others stand on the boards too, and must not be touched.
      for (let i = 0; i < 40; i++) events.push({ who: ["account", "guest", "other", "third"][roll(4)]!, event: random(roll), key: `${game}-${i}` });
      const hide = ["nobody", "public", "everyone"] as const;
      const [mine, theirs] = [hide[roll(3)]!, hide[roll(3)]!];
      const play = (store: Store, as: (who: string) => string) => {
        boards(store, ...RULES);
        setUp(store, SETUP);
        for (const { who, event, key } of events) countEvent(store, { ...event, player: as(who), key, guest: as(who) === "guest" ? true : undefined }, LOTS, NOW);
      };
      const merged = await inside(`merged-${game}`, (store) => {
        play(store, (who) => who);
        const [guest, account] = [player(store, "guest"), player(store, "account")];
        if (!guest) return null;
        hidePlayer(store, "guest", theirs, room(1e9), NOW);
        hidePlayer(store, "account", mine, room(1e9), NOW);
        expect(merge(store, "account", "guest", true)).toMatchObject({ duplicate: false });
        checkTallies(store);
        checkLedger(store);
        checkRare(store);
        expect(player(store, "guest")).toBeUndefined();
        expect(rowsOf(store, guest.number)).toEqual(NONE);
        expect(player(store, "account")!.created).toBe(Math.min(guest.created, account?.created ?? guest.created));
        return holds(store);
      });
      if (!merged) continue;
      const single = await inside(`single-${game}`, (store) => {
        play(store, (who) => (who === "guest" ? "account" : who));
        // The stronger of the two marks stays.
        hidePlayer(store, "account", hide[Math.max(hide.indexOf(mine), hide.indexOf(theirs))]!, room(1e9), NOW);
        return holds(store);
      });
      expect([game, merged]).toEqual([game, single]);
    }
  });

  it("refuses when both have a total, points or a goal, and changes nothing", () =>
    inside("merge-both", (store) => {
      boards(store, { key: "sum", mode: "total" }, { key: "b" });
      setUp(store, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "buy", each: 1 }] }], goals: [{ key: "ten", title: "Ten", steps: [{ on: "go", count: 10 }] }] });
      const pairs: [string, SentEvent["scores"], SentEvent["actions"]][] = [
        ["total", [{ board: "sum", score: 4 }], undefined],
        ["points", [], [{ name: "buy", amount: 3 }]],
        ["goal", [], [{ name: "go", amount: 3 }]],
      ];
      for (const [what, scores, actions] of pairs) {
        send(store, `account-${what}`, scores, { actions });
        send(store, `guest-${what}`, scores, { actions, guest: true });
        const before = everything(store);
        expect(merge(store, `account-${what}`, `guest-${what}`)).toEqual({ refused: "both_have_totals" });
        expect(everything(store)).toEqual(before);
        expect(merge(store, `account-${what}`, `guest-${what}`, true)).toMatchObject({ duplicate: false });
      }
      // Only one of the two has it: no `add` is needed.
      send(store, "account-empty", [{ board: "b", score: 1 }]);
      send(store, "guest-full", [{ board: "sum", score: 9 }], { actions: [{ name: "buy", amount: 9 }, { name: "go", amount: 9 }], guest: true });
      expect(merge(store, "account-empty", "guest-full")).toMatchObject({ duplicate: false });
      expect(top(store, boardFor(store, "sum")!, ALL, 10).list.map(({ player: id, score: n }) => [id, n])).toEqual([["account-empty", 9], ["account-total", 8]]);
      checkTallies(store);
      checkLedger(store);
    }));

  it("refuses a total that would be too large, and changes nothing", () =>
    inside("merge-large", (store) => {
      boards(store, { key: "sum", mode: "total" });
      score(store, "a", "sum", 1e15);
      guestScore(store, "g", "sum", 1);
      const before = everything(store);
      expect(merge(store, "a", "g", true)).toEqual({ refused: "total_too_large", board: "sum" });
      expect(everything(store)).toEqual(before);
    }));

  it("stops a balance at the most of its currency, and keeps one that was above it", () =>
    inside("merge-most", (store) => {
      const coins = (most: number | null) => setUp(store, { currencies: [{ key: "coins", title: "Coins", most, earn: [{ on: "buy", each: 1 }] }] });
      const get = (id: string, amount: number) => send(store, id, [], { actions: [{ name: "buy", amount }], guest: true });
      const has = (id: string) => store.all("SELECT amount, top FROM balance JOIN player ON number = player WHERE external_id = ?", id);
      coins(null);
      get("above", 150);
      coins(100);
      for (const id of ["full", "g1", "g2"]) get(id, 100);
      get("half", 30);
      get("g3", 40);
      merge(store, "full", "g1", true);
      expect(has("full")).toEqual([{ amount: 100, top: 100 }]);
      merge(store, "above", "g2", true);
      expect(has("above")).toEqual([{ amount: 150, top: 150 }]);
      merge(store, "half", "g3", true);
      expect(has("half")).toEqual([{ amount: 70, top: 70 }]);
      checkLedger(store);
    }));

  it("brings the day of an import along", () =>
    inside("merge-import", (store) => {
      boards(store, { key: "b" });
      guestScore(store, "g", "b", 1, { now: NOW - 40 * DAY });
      importEntries(store, importBatch.parse({ board: "b", entries: [{ player: "g", occurred_at: new Date(NOW - DAY).toISOString(), score: 1 }] }), LOTS, NOW);
      merge(store, "a", "g");
      expect(copyOf(store, "a")).toMatchObject({ last_day: "2026-11-13", imported_on: "2026-12-23" });
    }));

  it("reads no message and no run of others, and neither does a deletion", () =>
    inside("merge-busy", (store) => {
      boards(store, { key: "b" });
      store.change(NOW, () => saveEndpoint(store, { url: "https://game.example/hook", events: ["level.up", "streak.at_risk"], off: false }));
      for (const id of ["a", "g"]) guestScore(store, id, "b", 1);
      const about = (n: number, data: object) => store.all("INSERT INTO outbox (number, endpoint, kind, body, state, ends) VALUES (?, 'x', 'level.up', ?, 'sent', 9e15)", n, JSON.stringify({ type: "level.up", data }));
      store.all("WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 3099) INSERT INTO outbox (number, endpoint, kind, body, state, ends) SELECT i, 'x', 'level.up', json_object('type', 'level.up', 'data', json_object('player', 'p' || i)), 'sent', 9e15 FROM n");
      store.all("WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 3099) INSERT INTO run (hash, player, board, started, used) SELECT 'h' || i, i, 1, ?, 1 FROM n", NOW);
      about(1, { player: "g" });
      about(2, { players: ["g", "p100"] });
      about(3, { top: [{ player: "g", place: 1 }, { player: "p101", place: 2 }] });
      const bodies = () => store.all<{ body: string }>("SELECT body FROM outbox WHERE number < 100 ORDER BY number").map(({ body }) => JSON.parse(body).data);
      const read = (run: () => unknown) => {
        const before = store.rowsRead;
        run();
        return store.rowsRead - before;
      };
      expect(read(() => merge(store, "a", "g"))).toBeLessThan(300);
      expect(bodies()).toEqual([{ player: "a" }, { players: ["a", "p100"] }, { top: [{ player: "a", place: 1 }, { player: "p101", place: 2 }] }]);
      expect(copyOf(store, "a")!.messages).toHaveLength(3);
      expect(read(() => erase(store, "a", NOW + 1, LOTS, NOW + 1))).toBeLessThan(300);
      expect(bodies()).toEqual([]);
      expect(store.all("SELECT count(*) AS n FROM outbox")).toEqual([{ n: 3000 }]);
    }));

  it("reads the messages with a list of players once in a merge", () =>
    inside("merge-lists", (store) => {
      boards(store, { key: "b" });
      for (const id of ["a", "g"]) guestScore(store, id, "b", 1);
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) INSERT INTO outbox (number, endpoint, kind, body, state, ends) SELECT i, 'x', 'streak.at_risk', json_object('type', 'streak.at_risk', 'data', json_object('players', json_array(iif(i = 7, 'g', 'p'), 'q'))), 'sent', 9e15 FROM n");
      const asked = vi.spyOn(store, "all");
      merge(store, "a", "g");
      const reads = asked.mock.calls.filter(([query]) => /FROM outbox WHERE \(player IN/.test(query));
      asked.mockRestore();
      expect(reads).toHaveLength(1);
      expect(store.all("SELECT number FROM outbox WHERE body LIKE '%\"g\"%'")).toEqual([]);
      expect(JSON.parse(store.all<{ body: string }>("SELECT body FROM outbox WHERE number = 7")[0]!.body).data.players).toEqual(["a", "q"]);
    }));

  it("takes a guest only, and never the player themself", () =>
    inside("merge-who", (store) => {
      boards(store, { key: "b" });
      score(store, "a", "b", 1);
      score(store, "c", "b", 2);
      guestScore(store, "g", "b", 3);
      const before = everything(store);
      expect(merge(store, "a", "c")).toEqual({ refused: "not_a_guest" });
      expect(merge(store, "a", "nobody")).toEqual({ refused: "not_a_guest" });
      expect(merge(store, "g", "g")).toMatchObject({ refused: "bad_request" });
      expect(everything(store)).toEqual(before);
      // A player that we have nothing about is made, and is no guest.
      expect(merge(store, "new", "g")).toMatchObject({ duplicate: false });
      expect(player(store, "new")).toMatchObject({ guest: 0 });
    }));

  it("keeps the side that `keep` names where both have one, and the ledger and the counts of levels stay right", () =>
    inside("merge-keep", (store) => {
      boards(store, { key: "sum", mode: "total" }, { key: "b" });
      setUp(store, {
        currencies: [{ key: "coins", title: "Coins", levels: { first: 5 }, earn: [{ on: "buy", each: 1 }] }],
        goals: [
          { key: "go", title: "Go", steps: [{ on: "go", count: 10 }], levels: [5, 10] },
          { key: "today", title: "Today", steps: [{ on: "go", count: 10 }], levels: [1, 10], resets: "day" },
          { key: "all", title: "All", steps: [{ on: "go", count: 100 }], for: "everyone" },
        ],
        counters: [{ key: "lives", title: "Lives", start: 3, least: 0, most: 9 }],
        rules: [{ key: "lose", title: "Lose", on: "lose", do: [{ add: "lives", amount: -1 }] }],
      });
      const play = (id: string, total: number, best: number, buy: number, go: number, lost: number, more: More = {}) => {
        send(store, id, [{ board: "sum", score: total }, { board: "b", score: best }], { actions: [{ name: "buy", amount: buy }, { name: "go", amount: go }], ...more });
        for (let i = 0; i < lost; i++) send(store, id, [], { actions: [{ name: "lose", amount: 1 }], ...more });
      };
      for (const keep of ["player", "guest"] as const) {
        const [id, guest] = [`account-${keep}`, `guest-${keep}`];
        play(id, 10, 5, 12, 7, 1);
        play(guest, 2, 9, 3, 2, 2, { guest: true });
        // Entries of a player who is hidden from everyone are in the other pool, and are still found.
        hidePlayer(store, id, "everyone", room(1e9), NOW);
        expect(mergePlayers(store, id, { guest, add: false, keep }, `keep-${keep}`, LOTS, NOW)).toMatchObject({ duplicate: false });
        const stands = keep === "player" ? { total: 10, coins: 12, count: 7, level: 1, lives: 2 } : { total: 2, coins: 3, count: 2, level: 0, lives: 1 };
        expect(copyOf(store, id)!.entries.map(({ board, score: n }) => [board, n])).toEqual([["sum", stands.total], ["b", 9]]);
        const progress = readProgress(store, id, 0, NOW) as any;
        expect(progress.currencies[0]).toMatchObject({ balance: stands.coins });
        expect(progress.goals[0]).toMatchObject({ level: stands.level, steps: [{ count: stands.count }] });
        // A goal that starts again stands as the counts do, and keeps the highest level for `rare`. One for everyone has nothing to choose.
        expect(progress.goals[1]).toMatchObject({ level: 1, steps: [{ count: stands.count }] });
        expect(progress.counters[0]).toMatchObject({ value: stands.lives });
        const number = player(store, id)!.number;
        // The most that either of the two had.
        expect(store.all("SELECT ifnull(top, amount) AS top FROM balance WHERE player = ?", number)).toEqual([{ top: 12 }]);
        expect(store.all("SELECT amount FROM ledger WHERE player = ? AND why = 'merge'", number)).toEqual([{ amount: stands.coins - 15 }]);
        checkTallies(store);
        checkLedger(store);
        checkRare(store);
      }
    }));

  it("takes a player without the guest mark with `any`, and leaves no guest behind", () =>
    inside("merge-any", (store) => {
      boards(store, { key: "b" });
      guestScore(store, "g", "b", 3);
      score(store, "c", "b", 2);
      expect(merge(store, "g", "c")).toEqual({ refused: "not_a_guest" });
      const any = (guest: string) => mergePlayers(store, "g", { guest, add: false, any: true }, `any-${guest}`, LOTS, NOW);
      const before = everything(store);
      expect(any("nobody")).toEqual({ refused: "not_a_guest" });
      expect(everything(store)).toEqual(before);
      expect(any("c")).toMatchObject({ duplicate: false });
      expect(player(store, "c")).toBeUndefined();
      // Or all that the real player had would go after the quiet days of a guest.
      expect(player(store, "g")).toMatchObject({ guest: 0 });
      expect(score(store, "c", "b", 9)).toEqual({ refused: "deleted" });
      checkTallies(store);
    }));

  it("counts once, and a late event of the guest is refused", () =>
    inside("merge-once", (store) => {
      boards(store, { key: "sum", mode: "total" });
      score(store, "a", "sum", 1);
      guestScore(store, "g", "sum", 2, { key: "guest-run-1" });
      const first = merge(store, "a", "g", true, "signup");
      expect(first).toMatchObject({ duplicate: false, at: NOW });
      expect(merge(store, "a", "g", true, "signup", NOW + MINUTE)).toEqual({ duplicate: true, hash: first.hash, at: NOW });
      expect(score(store, "g", "sum", 2, { at: NOW - HOUR, now: NOW + MINUTE })).toEqual({ refused: "deleted" });
      // The same event of the guest, sent again under the new id, does not count twice.
      expect(score(store, "a", "sum", 2, { key: "guest-run-1", now: NOW + MINUTE })).toEqual({ duplicate: true });
      expect(top(store, boardFor(store, "sum")!, ALL, 10).list.map(({ player: id, score: n }) => [id, n])).toEqual([["a", 3]]);
    }));

  it("refuses a player who was deleted after the guest began", () =>
    inside("merge-deleted", (store) => {
      boards(store, { key: "b" });
      guestScore(store, "g", "b", 2, { at: NOW - DAY });
      erase(store, "a", NOW - HOUR, LOTS, NOW);
      const before = everything(store);
      expect(merge(store, "a", "g")).toEqual({ refused: "deleted" });
      expect(everything(store)).toEqual(before);
    }));

  it("moves the ledger with a line that says so, pays a level of a goal that the counts reach together, and tells the webhooks under the new id", () =>
    inside("merge-goals", (store) => {
      setUp(store, {
        currencies: [{ key: "xp", title: "XP", levels: { first: 10 }, earn: [{ on: "go", each: 3 }] }, { key: "coins", title: "Coins" }],
        streaks: [{ key: "days", title: "Days", on: "go" }],
        goals: [{ key: "four", title: "Four", steps: [{ on: "go", count: 4 }], gives: [{ currency: "coins", amount: 7 }], freeze: "days" }],
      });
      saveEndpoint(store, { url: "https://game.example/hook", events: ["goal.done", "level.up"], off: false });
      const go = (id: string, amount: number, more: More = {}) => send(store, id, [], { actions: [{ name: "go", amount }], ...more });
      go("a", 2);
      go("g", 4, { guest: true, at: NOW - DAY });
      go("h", 2, { guest: true });
      // The guest g has done the goal. The player gets it with them, and nothing is paid again.
      merge(store, "a", "g", true);
      const progress = () => readProgress(store, "a", 0, NOW) as any;
      expect(progress().goals[0]).toMatchObject({ level: 1, done: true, rare: 1 });
      expect(progress().currencies.map((one: any) => [one.currency, one.balance, one.level])).toEqual([["xp", 18, 2], ["coins", 7, null]]);
      const lines = store.all<{ why: string; amount: number }>("SELECT why, amount FROM ledger WHERE player = ? ORDER BY rule, number", player(store, "a")!.number);
      expect(lines.map(({ why, amount }) => `${why} ${amount}`)).toEqual(["on:go 6", "on:go 12", "merge 0", "goal:four 7", "merge 0"]);
      // Two halves make one.
      go("b", 2);
      merge(store, "b", "h", true);
      expect((readProgress(store, "b", 0, NOW) as any).goals[0]).toMatchObject({ level: 1, rare: 2 });
      expect((readProgress(store, "b", 0, NOW) as any).currencies[1]).toMatchObject({ balance: 7 });
      const messages = store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body));
      expect(JSON.stringify(messages)).not.toMatch(/"g"|"h"/);
      expect(messages.filter(({ type }) => type === "goal.done").map(({ data }) => data.player)).toEqual(["a", "b"]);
      expect(messages.filter(({ type, data }) => type === "level.up" && data.player === "b")).toHaveLength(1);
      checkLedger(store);
      checkRare(store);
    }));

  it("cuts a balance at the most one can hold, and the merge line says what was cut", () =>
    inside("merge-cap", (store) => {
      setUp(store, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "buy", each: 1 }] }] });
      send(store, "a", [], { actions: [{ name: "buy", amount: 5 }] });
      send(store, "g", [], { actions: [{ name: "buy", amount: 5 }], guest: true });
      store.change(NOW, () => {
        store.all("UPDATE balance SET amount = ? WHERE player = ?", 1e15 - 1, player(store, "a")!.number);
        store.all("UPDATE ledger SET amount = ? WHERE player = ?", 1e15 - 1, player(store, "a")!.number);
      });
      merge(store, "a", "g", true);
      expect(store.all("SELECT amount FROM balance")).toEqual([{ amount: 1e15 }]);
      expect(store.all("SELECT amount FROM ledger WHERE why = 'merge'")).toEqual([{ amount: -4 }]);
      checkLedger(store);
    }));

  it("keeps the most that either of the two had, so a level that one of them reached is not news", () =>
    inside("merge-top", (store) => {
      setUp(store, { currencies: [{ key: "xp", title: "XP", levels: { steps: [10, 50] }, earn: [{ on: "win", each: 1 }, { on: "fail", each: -1 }] }] });
      saveEndpoint(store, { url: "https://game.example/hook", events: ["level.up"], off: false });
      const go = (id: string, name: string, amount: number, guest = false) => send(store, id, [], { actions: [{ name, amount }], ...(guest && { guest }) });
      const held = () => store.all("SELECT amount, top FROM balance");
      const told = () => store.all("SELECT * FROM outbox").length;
      // The player was at level 3 and fell. The guest was at level 2 and fell.
      go("a", "win", 60);
      go("a", "fail", 55);
      go("g", "win", 20, true);
      go("g", "fail", 15, true);
      expect(told()).toBe(2);
      merge(store, "a", "g", true);
      expect(held()).toEqual([{ amount: 10, top: 60 }]);
      go("a", "win", 50);
      expect(held()).toEqual([{ amount: 60, top: 60 }]);
      expect(told()).toBe(2);
      // A player who is new takes what the guest had reached.
      go("h", "win", 20, true);
      go("h", "fail", 20, true);
      merge(store, "b", "h", true);
      go("b", "win", 20);
      expect(told()).toBe(3);
      checkLedger(store);
    }));

  it("joins streak days that are older than the days that can still change", () =>
    inside("merge-streak", (store) => {
      setUp(store, { streaks: [{ key: "days", title: "Days", on: "go", warn_before: 60 }] });
      const go = (id: string, day: number, more: More = {}) => send(store, id, [], { actions: [{ name: "go", amount: 1 }], at: NOW + day * DAY, now: NOW + day * DAY, ...more });
      // The account played for 20 days, so most of them are in its base. The guest played the 3 days after.
      for (let day = -23; day < -3; day++) go("a", day);
      go("g", -3, { guest: true });
      go("g", -2);
      go("g", -1);
      go("g", 0);
      merge(store, "a", "g");
      expect((readProgress(store, "a", 0, NOW) as any).streaks[0]).toMatchObject({ run: 24, best: 24, state: "done_today" });
      // One warning is left, and it is the player's: the end of tomorrow.
      expect(store.all("SELECT ref, due FROM timer")).toEqual([{ ref: `1:${player(store, "a")!.number}`, due: Date.parse("2026-12-25T00:00:00Z") - HOUR }]);
      // A new one goes on from there.
      go("a", 1);
      expect((readProgress(store, "a", 0, NOW + DAY) as any).streaks[0]).toMatchObject({ run: 25 });
    }));

  it("puts the player in the place of the guest in a warning that waits, once", () =>
    inside("merge-warning", (store) => {
      boards(store, { key: "b" });
      for (const id of ["a", "other"]) score(store, id, "b", 1);
      guestScore(store, "g", "b", 1);
      store.change(NOW, () => {
        saveEndpoint(store, { url: "https://game.example/hook", events: ["streak.at_risk"], off: false });
        for (const players of [["g", "other"], ["g", "a"]]) queue(store, "streak.at_risk", { streak: "days", title: "Days", players }, NOW);
      });
      merge(store, "a", "g");
      expect(store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data.players)).toEqual([["a", "other"], ["a"]]);
    }));

  it("lets a run of the guest end under the new id, and ends the codes of the guest", () =>
    inside("merge-codes", (store) => {
      boards(store, { key: "r", run_code: true });
      score(store, "a", "r", 1);
      guestScore(store, "g", "r", 1);
      const { run } = startRun(store, { player: "g", board: "r" }, LOTS, NOW) as { run: string };
      const guest = makeCode(store, "g", "recovery", LOTS, NOW) as { code: string };
      const mine = makeCode(store, "a", "recovery", LOTS, NOW) as { code: string };
      merge(store, "a", "g");
      expect(send(store, "a", [{ board: "r", score: 8, run }]).scores[0]).toMatchObject({ result: "counted" });
      expect(useCode(store, guest.code, room(1e9), NOW)).toEqual({ refused: "wrong_move_code" });
      expect(useCode(store, mine.code, room(1e9), NOW)).toEqual({ player: "a" });
    }));
});

describe("a code for a new device", () => {
  it("works once, and a wrong, a used and an old one answer the same", () =>
    inside("move", (store) => {
      boards(store, { key: "b" });
      score(store, "a", "b", 1);
      const made = makeCode(store, "a", "move", LOTS, NOW) as { code: string; expires_at: string };
      expect(made.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      expect(made.expires_at).toBe(new Date(NOW + 10 * MINUTE).toISOString());
      expect(JSON.stringify(store.all("SELECT * FROM move_code"))).not.toContain(made.code);
      const wrong = { refused: "wrong_move_code" };
      expect(useCode(store, "AAAAAAAA", room(1e9), NOW)).toEqual(wrong);
      expect(useCode(store, made.code, room(1e9), NOW + 10 * MINUTE)).toEqual(wrong);
      expect(useCode(store, made.code, room(1e9), NOW + 10 * MINUTE - 1)).toEqual({ player: "a" });
      expect(useCode(store, made.code, room(1e9), NOW)).toEqual(wrong);
      expect(makeCode(store, "nobody", "move", LOTS, NOW)).toEqual({ refused: "no_player" });
    }));

  it("is one of each kind, and a recovery code has no end", () =>
    inside("recovery", (store) => {
      boards(store, { key: "b" });
      score(store, "a", "b", 1);
      const [old, move] = (["recovery", "move"] as const).map((kind) => (makeCode(store, "a", kind, LOTS, NOW) as { code: string }).code);
      const next = makeCode(store, "a", "recovery", LOTS, NOW) as { code: string; expires_at: null };
      expect(next).toMatchObject({ code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{26}$/), expires_at: null });
      expect(useCode(store, old!, room(1e9), NOW)).toEqual({ refused: "wrong_move_code" });
      // Years later, after the clean-up has run.
      clean(store, NOW + 400 * DAY);
      expect(store.all("SELECT kind FROM move_code")).toEqual([{ kind: "recovery" }]);
      expect(useCode(store, move!, room(1e9), NOW + 400 * DAY)).toEqual({ refused: "wrong_move_code" });
      expect(useCode(store, next.code, room(1e9), NOW + 400 * DAY)).toEqual({ player: "a" });
      expect(store.all("SELECT * FROM move_code")).toEqual([]);
    }));
});

describe("a run code", () => {
  const RUN = { key: "r", run_code: true, least_seconds: 10, most_each_second: 100 };
  const start = (store: Store, id: string, board = "r", now = NOW) => (startRun(store, { player: id, board }, LOTS, now) as { run: string }).run;
  const finish = (store: Store, id: string, run: string | undefined, value: number, seconds: number, board = "r") =>
    send(store, id, [{ board, score: value, run }], { at: NOW + seconds * 1000, now: NOW + seconds * 1000 }).scores[0];

  it("is needed, works once, and only for its player and board", () =>
    inside("run", (store) => {
      boards(store, RUN, { key: "s", run_code: true }, { key: "plain" });
      const run = start(store, "a");
      expect(JSON.stringify(store.all("SELECT * FROM run"))).not.toContain(run);
      expect(finish(store, "a", undefined, 5, 20)).toMatchObject({ result: "refused", reason: "run_missing" });
      expect(finish(store, "a", "nothing", 5, 20)).toMatchObject({ reason: "run_used" });
      expect(finish(store, "b", run, 5, 20)).toMatchObject({ reason: "run_used" });
      expect(finish(store, "a", run, 5, 20, "s")).toMatchObject({ reason: "run_used" });
      expect(finish(store, "a", run, 5, 20)).toMatchObject({ result: "counted" });
      expect(finish(store, "a", run, 500, 20)).toMatchObject({ reason: "run_used" });
      // A board that asks for no code does not look at one.
      expect(finish(store, "a", "anything", 5, 20, "plain")).toMatchObject({ result: "counted" });
      // Nothing of a code is in the log.
      expect(JSON.stringify(store.all("SELECT event_json FROM event_log"))).not.toContain(run);
    }));

  it("lasts 24 hours", () =>
    inside("run-day", (store) => {
      boards(store, { key: "r", run_code: true });
      const [early, late] = [start(store, "a"), start(store, "a")];
      expect(finish(store, "a", early, 5, 24 * 3600 - 1)).toMatchObject({ result: "counted" });
      expect(finish(store, "a", late, 9, 24 * 3600)).toMatchObject({ reason: "run_used" });
      clean(store, NOW + DAY + 1);
      expect(store.all("SELECT * FROM run")).toEqual([]);
    }));

  it("refuses a run that was too short or too fast, and keeps the code for a fair one", () =>
    inside("run-fast", (store) => {
      boards(store, RUN);
      const run = start(store, "a");
      expect(finish(store, "a", run, 5, 9)).toMatchObject({ reason: "too_fast" });
      expect(finish(store, "a", run, 1001, 10)).toMatchObject({ reason: "too_fast" });
      expect(finish(store, "a", run, 1000, 10)).toMatchObject({ result: "counted" });
      // A clock that is behind ours makes the run look as if it ended before it began.
      expect(finish(store, "a", start(store, "a"), 1, -5)).toMatchObject({ reason: "too_fast" });
    }));

  it("is not used up by a resend, or by an event that is refused as a whole", () =>
    inside("run-resend", (store) => {
      boards(store, { key: "r", run_code: true }, { key: "tie", ties: "tiebreak" });
      const run = start(store, "a");
      // The second board refuses the whole event.
      expect(send(store, "a", [{ board: "r", score: 5, run }, { board: "tie", score: 1 }])).toEqual({ refused: "tiebreak_missing", board: "tie" });
      const sent = () => send(store, "a", [{ board: "r", score: 5, run }], { key: "one" });
      expect(sent().scores[0]).toMatchObject({ result: "counted" });
      expect(sent()).toEqual({ duplicate: true });
    }));

  it("is not given for a board that is not there or is closed, or to a deleted player", () =>
    inside("run-no", (store) => {
      boards(store, { key: "old", archived: true }, { key: "r" });
      erase(store, "gone", NOW, LOTS, NOW);
      expect(startRun(store, { player: "a", board: "nope" }, LOTS, NOW)).toEqual({ refused: "unknown_board", board: "nope" });
      expect(startRun(store, { player: "a", board: "old" }, LOTS, NOW)).toEqual({ refused: "archived", board: "old" });
      expect(startRun(store, { player: "gone", board: "r" }, LOTS, NOW)).toEqual({ refused: "deleted" });
      expect(store.all("SELECT * FROM player")).toEqual([]);
    }));
});

describe("least and most", () => {
  it("refuse a score outside them on that board only, and a score at the edge counts", () =>
    inside("range", (store) => {
      boards(store, { key: "r", least: 2, most: 5 }, { key: "any" });
      const at = (value: number) => send(store, "a", [{ board: "r", score: value }, { board: "any", score: value }]).scores.map((one: any) => one.reason ?? one.result);
      expect(at(6)).toEqual(["out_of_range", "counted"]);
      expect(at(1)).toEqual(["out_of_range", "kept"]);
      expect([at(2), at(5)]).toEqual([["counted", "kept"], ["counted", "kept"]]);
    }));

  it("change on a board in use, stay when a save leaves them out, and go with null", () =>
    inside("range-save", (store) => {
      const settings = () => boardFor(store, "r")!.settings;
      boards(store, { key: "r" });
      score(store, "a", "r", 100);
      boards(store, { key: "r", least: 1, most: 9, run_code: true, least_seconds: 3, most_each_second: 4 });
      boards(store, { key: "r", title: "New title" });
      expect(settings()).toMatchObject({ least: 1, most: 9, run_code: true, least_seconds: 3, most_each_second: 4 });
      expect(inWords(settings())).toContain("Only scores from 1 to 9 count.");
      expect(inWords(settings())).toContain("run code");
      expect(listBoards(store)[0]).toMatchObject({ locked: true, most: 9 });
      boards(store, { key: "r", least: null, most: null, run_code: false, least_seconds: null, most_each_second: null });
      expect(settings()).toMatchObject({ least: null, most: null, run_code: false });
      expect(inWords(settings())).not.toMatch(/run code|count\./);
    }));

  it("are refused when they could let nothing count, or would do nothing", () =>
    inside("range-wrong", (store) => {
      const save = (more: object) => saveBoards(store, boardsOf({ key: "r", ...more }), false, NOW);
      expect(save({ least: 2, most: 1 })).toMatchObject({ refused: "bad_request", issues: [{ field: "boards.least" }] });
      expect(save({ least_seconds: 5 })).toMatchObject({ refused: "bad_request", issues: [{ field: "boards.run_code" }] });
      expect(save({ most_each_second: 5 })).toMatchObject({ refused: "bad_request" });
      expect(listBoards(store)).toEqual([]);
      // Turning run codes off while a limit still needs them.
      boards(store, { key: "r", run_code: true, least_seconds: 5 });
      expect(save({ run_code: false })).toMatchObject({ refused: "bad_request" });
    }));
});

/** Every read of a board that somebody else makes, for each of these viewers. */
function reads(store: Store, viewers: (string | undefined)[]) {
  return ["b", "t"].flatMap((key) => {
    const board = boardFor(store, key)!;
    return (board.settings.segment ? [undefined, "PT"] : [undefined]).flatMap((segment) => {
      const part = { ...ALL, segment };
      const strip = (list: object[]) => list.map(({ handle: _, label: __, ...line }: any) => line);
      const pages = [top(store, board, part, 100), publicTop(store, board, part, 100)].map(({ of, list }) => ({ of, list: strip(list) }));
      const views = viewers.flatMap((who) => [view(store, board, part, who), publicView(store, board, part, who)]).map(({ list, ...rest }) => ({ ...rest, list: strip(list) }));
      return [...pages, ...views];
    });
  });
}

describe("a hidden player", () => {
  const BOTH = [
    { key: "b", segment: true, public: true, buckets: true },
    { key: "t", ties: "tiebreak", public: true },
  ];
  const result = (store: Store, id: string, a: number, b: number, segment?: string) => send(store, id, [{ board: "b", score: a }, { board: "t", score: a, tiebreak: b }], { key: id, segment });

  it("from everyone sees the board as before, and nobody else sees or counts them, on random boards", async () => {
    for (let game = 0; game < 12; game++) {
      const roll = dice(game * 13 + 5);
      // Small boards, where everybody sees everyone, and larger ones.
      const count = game % 2 ? 8 : 30;
      const results = Array.from({ length: count }, (_, i) => [`p${i}`, roll(15), roll(4), roll(2) ? "PT" : "ES"] as const);
      const hidden = `p${[0, count - 1, roll(count), roll(count)][game % 4]}`;
      const others = results.filter(([id]) => id !== hidden).map(([id]) => id);
      // The numbers of the players differ between the two apps, so those without the hidden one hold them in the same order.
      const without = await inside(`without-${game}`, (store) => {
        boards(store, ...BOTH);
        for (const [id, a, b, segment] of results) if (id !== hidden) result(store, id, a, b, segment);
        return reads(store, [undefined, ...others.slice(0, 8)]);
      });
      await inside(`with-${game}`, (store) => {
        boards(store, ...BOTH);
        for (const [id, a, b, segment] of results) result(store, id, a, b, segment);
        const own = () => reads(store, [hidden]).slice(2);
        const own_views = () => ["b", "t"].map((key) => [view(store, boardFor(store, key)!, ALL, hidden), publicView(store, boardFor(store, key)!, ALL, hidden)]);
        const stored = () => everything(store);
        const [before, sawBefore, ownBefore] = [stored(), own_views(), own()];
        expect(hidePlayer(store, hidden, "everyone", room(1e9), NOW)).toEqual({ hidden: "everyone" });
        checkTallies(store);
        expect([game, reads(store, [undefined, ...others.slice(0, 8)])]).toEqual([game, without]);
        for (const key of ["b", "t"]) {
          const board = boardFor(store, key)!;
          for (const answer of [top(store, board, ALL, 100), publicTop(store, board, ALL, 100), view(store, board, ALL, others[0])]) {
            expect(JSON.stringify(answer)).not.toMatch(new RegExp(`"${hidden}"|everyone`));
          }
        }
        // To themself nothing changed, except that the developer's own read marks their line.
        const unmarked = JSON.parse(JSON.stringify(own_views()).replaceAll(',"hidden":"everyone"', ""));
        expect([game, unmarked]).toEqual([game, JSON.parse(JSON.stringify(sawBefore))]);
        expect(JSON.stringify(view(store, boardFor(store, "b")!, ALL, hidden))).toContain('"hidden":"everyone"');
        expect(JSON.stringify(publicView(store, boardFor(store, "b")!, ALL, hidden))).not.toContain("hidden");
        expect(own().length).toBe(ownBefore.length);
        // A later result of theirs stays in their pool.
        send(store, hidden, [{ board: "b", score: 100 }]);
        checkTallies(store);
        expect(top(store, boardFor(store, "b")!, ALL, 100).of).toBe(count - 1);
        expect(view(store, boardFor(store, "b")!, ALL, hidden)).toMatchObject({ of: count, place: 1 });
        hidePlayer(store, hidden, "nobody", room(1e9), NOW);
        checkTallies(store);
        expect(top(store, boardFor(store, "b")!, ALL, 100).of).toBe(count);
        const after = stored();
        for (const table of ["tally_tie", "player"]) expect(after[table]).toEqual(before[table]);
      });
    }
  });

  it("from the public is left out of public lists, and everybody keeps their place", () =>
    inside("hide-public", (store) => {
      boards(store, ...BOTH);
      for (const [i, id] of ["a", "b", "c"].entries()) result(store, id, 9 - i, 1);
      const board = boardFor(store, "b")!;
      hidePlayer(store, "b", "public", room(1e9), NOW);
      const places = (list: { place: number }[]) => list.map((line) => line.place);
      for (const answer of [publicTop(store, board, ALL, 10), publicView(store, board, ALL, "a"), publicView(store, board, ALL)]) {
        expect([answer.of, places(answer.list)]).toEqual([3, [1, 3]]);
      }
      const mine = publicView(store, board, ALL, "b");
      expect(places(mine.list)).toEqual([1, 2, 3]);
      expect(mine.list[1]).toMatchObject({ me: true });
      expect(JSON.stringify(mine)).not.toContain("hidden");
      // The developer's server has them, with the mark.
      expect(top(store, board, ALL, 10).list.map((line: any) => [line.player, line.hidden])).toEqual([["a", undefined], ["b", "public"], ["c", undefined]]);
      // A page that ends on their line still says where the next one starts.
      const page = publicTop(store, board, ALL, 2);
      expect([places(page.list), places(publicTop(store, board, ALL, 2, page.next!).list)]).toEqual([[1], [3]]);
    }));

  it("has no score card, is not in the embed of others, and sees themself in their own", async () => {
    const app = appObject(env, { id: "hide-shown", jurisdiction: "eu" });
    await app.saveBoards(boardsOf({ key: "b", public: true }), false, room(1e9));
    const at = Date.now();
    for (let i = 0; i < 25; i++) await app.record({ player: `p${i}`, key: "k", at, scores: [{ board: "b", score: 100 - i }] }, LOTS);
    const handle = async (id: string) => ((await app.places(id)) as { handle: string }).handle;
    const hidden = await handle("p1");
    expect(await app.card("b", {}, "p1")).toMatchObject({ place: 2 });
    for (const from of ["public", "everyone"] as const) {
      await app.hide("p1", from, room(1e9));
      expect(await app.card("b", {}, "p1")).toEqual({ refused: "no_entry", board: "b" });
      expect(JSON.stringify(await app.publicEmbed("b", {}, 5))).not.toContain(hidden);
      expect(JSON.stringify(await app.publicEmbed("b", {}, 5, "p9"))).not.toContain(hidden);
      const own = (await app.publicEmbed("b", {}, 5, "p1")) as { list: { handle: string; place: number }[]; near: { handle: string; place: number; me?: boolean }[] };
      expect(own.near.find((line) => line.me)).toMatchObject({ handle: hidden, place: 2 });
      // From everyone: the lines of the page agree with each other, as if they were not hidden.
      if (from === "everyone") expect(own.list.map((line) => line.place)).toEqual([1, 2, 3, 4, 5]);
      await app.hide("p1", "nobody", room(1e9));
    }
    await app.hide("p1", "everyone", room(1e9));
    expect(await app.places("p1")).toMatchObject({ hidden: "everyone", entries: [{ board: "b", place: 2, of: 25 }] });
    expect(await app.player("p1")).toMatchObject({ hidden: "everyone", entries: [{ board: "b", score: 99 }] });
    expect(await app.among("b", {}, ["p1", "p2"])).toMatchObject({ of: 1, list: [{ player: "p2", place: 1 }] });
  });

  it("keeps a board in use, and their entry can be removed and they can be deleted", () =>
    inside("hide-only", (store) => {
      boards(store, { key: "b", period: "day" });
      score(store, "a", "b", 5);
      hidePlayer(store, "a", "everyone", room(1e9), NOW);
      expect(listBoards(store)[0]).toMatchObject({ locked: true });
      expect(saveBoards(store, boardsOf({ key: "b", period: "day", order: "low" }), false, NOW)).toMatchObject({ refused: "board_in_use" });
      expect(removeEntry(store, "a", "b", "2026-12-23", NOW)).toEqual({ removed: 1 });
      expect(store.all("SELECT * FROM tally")).toEqual([]);
      score(store, "a", "b", 5);
      erase(store, "a", NOW, LOTS, NOW);
      expect([store.all("SELECT * FROM entry"), store.all("SELECT * FROM tally")]).toEqual([[], []]);
      expect(hidePlayer(store, "a", "public", room(1e9), NOW)).toEqual({ refused: "no_player" });
    }));
});

/** The rows of a passkey and of options that wait, as passkey.ts writes them. test/passkey.test.ts makes real ones. */
const keyFor = (store: Store, id: string) => {
  const { number } = player(store, id)!;
  store.all("INSERT INTO passkey (id, player, domain, key, created, handle) SELECT ?, number, 'game.example', 'AAAA', ?, handle FROM player WHERE number = ?", `key-of-${id}`, NOW, number);
  store.all("INSERT INTO passkey_ask (hash, player, site, domain, ends) VALUES (?, ?, 'https://game.example', 'game.example', ?)", `ask-of-${id}`, number, NOW + 10 * MINUTE);
};

describe("the data of guests, codes and hidden players", () => {
  const seed = (store: Store) => {
    boards(store, { key: "b", ties: "tiebreak" }, { key: "r", run_code: true });
    setUp(store, { guest_days: 30 });
    send(store, "a", [{ board: "b", score: 5, tiebreak: 1 }], { guest: true });
    send(store, "c", [{ board: "b", score: 4, tiebreak: 1 }]);
    hidePlayer(store, "a", "everyone", room(1e9), NOW);
    hidePlayer(store, "c", "public", room(1e9), NOW);
    for (const kind of ["move", "recovery"] as const) makeCode(store, "a", kind, LOTS, NOW);
    startRun(store, { player: "a", board: "r" }, LOTS, NOW);
    keyFor(store, "a");
  };

  it("goes when the player is deleted, and when they go quiet", () =>
    inside("data-gone", (store) => {
      seed(store);
      setUp(store, { teams: {}, boards: [{ key: "t", title: "Teams", mode: "total", teams: true }] });
      saveTeam(store, "team", undefined, LOTS, NOW);
      joinTeam(store, "team", "a", undefined, LOTS, NOW);
      send(store, "a", [{ board: "t", score: 5 }]);
      const { number } = player(store, "a")!;
      expect(rowsOf(store, number)).toMatchObject({ entry: 2, run: 1, move_code: 2, passkey: 1, passkey_ask: 1, team_member: 1, team_part: 1 });
      erase(store, "a", NOW, LOTS, NOW);
      expect(rowsOf(store, number)).toEqual(NONE);
      checkTallies(store);
      send(store, "g", [{ board: "b", score: 5, tiebreak: 1 }], { guest: true });
      makeCode(store, "g", "recovery", LOTS, NOW);
      keyFor(store, "g");
      const quiet = player(store, "g")!.number;
      clean(store, NOW + 40 * DAY);
      expect(rowsOf(store, quiet)).toEqual(NONE);
      checkTallies(store);
    }));

  it("is in the player's copy, without the codes themselves", () =>
    inside("data-copy", (store) => {
      seed(store);
      expect(copyOf(store, "a")).toMatchObject({
        guest: true,
        hidden: "everyone",
        entries: [{ board: "b", score: 5 }],
        move_codes: [{ kind: "move", expires_at: new Date(NOW + 10 * MINUTE).toISOString() }, { kind: "recovery", expires_at: null }],
        runs: [{ board: "r", started_at: new Date(NOW).toISOString(), used: false }],
      });
      for (const { hash } of store.all<{ hash: string }>("SELECT hash FROM move_code UNION SELECT hash FROM run")) expect(JSON.stringify(copyOf(store, "a"))).not.toContain(hash);
      expect(placesOf(store, "a")).toMatchObject({ guest: true, hidden: "everyone" });
    }));

  it("comes back from an export with the marks and the pools, also when loaded twice, and without codes", () =>
    inside("data-restore", (store) => {
      seed(store);
      const copy: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next);
        copy.push(...piece.lines);
        if ((next = piece.next) === null) break;
      }
      const marks = () => store.all("SELECT external_id, guest, hidden FROM player ORDER BY external_id");
      const stored = () => ({ marks: marks(), entries: store.all("SELECT board, score, period FROM entry ORDER BY board, score"), tally: store.all("SELECT * FROM tally ORDER BY board, step") });
      const before = stored();
      expect(before.entries.map((row: any) => Math.sign(row.board))).toEqual([-1, 1]);
      expect(copy.join()).not.toMatch(/move_code|"run"\s*:/);
      store.change(NOW, () => {
        for (const table of ["player", "entry", "tally", "tally_tie", "event_key", "run", "move_code", "passkey", "passkey_ask", "board", "meta"]) {
          store.all(table === "meta" ? "UPDATE meta SET guest_days = 90" : `DELETE FROM ${table}`);
        }
      });
      for (let time = 0; time < 2; time++) {
        restorePart(store, copy, NOW);
        expect(stored()).toEqual(before);
      }
      checkTallies(store);
    }));
});

/** An app with a key, as a developer has it. */
async function newApp(workspace: string) {
  await madeStudio(workspace);
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  const app = (await createApp(env.DB, actor, "Game"))!;
  const secret = await secretFor(actor, app);
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { app, call };
}

describe("the calls", () => {
  const event = (id: string, more: object = {}) => ({ player: id, occurred_at: new Date().toISOString(), scores: [{ board: "r", score: 5 }], ...more });

  it("merge, move, run and hide, and another app reaches none of it", async () => {
    const [mine, theirs] = [await newApp("players-mine"), await newApp("players-theirs")];
    for (const { call } of [mine, theirs]) expect((await call("POST", "/boards", { boards: [{ key: "r", title: "R", mode: "best" }] })).status).toBe(200);
    expect((await mine.call("POST", "/events", event("guest-1", { guest: true }), { "Idempotency-Key": "1" })).status).toBe(200);
    expect((await mine.call("POST", "/events", event("user-1"), { "Idempotency-Key": "2" })).status).toBe(200);
    const run = (await mine.call("POST", "/runs", { player: "user-1", board: "r" })).body.run;
    const code = (await mine.call("POST", "/players/user-1/move-code", { kind: "move" })).body.code;

    // The same ids and codes, asked with the other app's key.
    const merge = { guest: "guest-1" };
    expect(await theirs.call("POST", "/players/user-1/merge", merge, { "Idempotency-Key": "m" })).toMatchObject({ status: 409, body: { error: "not_a_guest" } });
    expect(await theirs.call("POST", "/players/user-1/move-code", {})).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect(await theirs.call("POST", "/move-code", { code })).toMatchObject({ status: 404, body: { error: "wrong_move_code" } });
    expect(await theirs.call("PUT", "/players/user-1/hidden", { from: "everyone" })).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect((await theirs.call("POST", "/boards", { boards: [{ key: "r", title: "R", mode: "best", run_code: true }] })).status).toBe(200);
    expect((await theirs.call("POST", "/events", event("user-1", { scores: [{ board: "r", score: 9, run }] }), { "Idempotency-Key": "3" })).body.scores[0].reason).toBe("run_used");

    // Typed with spaces and small letters.
    expect(await mine.call("POST", "/move-code", { code: `${code.slice(0, 4).toLowerCase()} - ${code.slice(4)}` })).toEqual({ status: 200, body: { player: "user-1" } });
    expect(await mine.call("POST", "/players/user-1/merge", merge)).toMatchObject({ status: 400 });
    expect(await mine.call("POST", "/players/user-1/merge", { ...merge, add: true, keep: "guest" }, { "Idempotency-Key": "m" })).toMatchObject({ status: 400, body: { issues: [{ field: "keep" }] } });
    expect(await theirs.call("POST", "/players/user-1/merge", { ...merge, any: true }, { "Idempotency-Key": "m" })).toMatchObject({ status: 409, body: { error: "not_a_guest" } });
    expect(await mine.call("POST", "/players/user-1/merge", merge, { "Idempotency-Key": "m" })).toEqual({ status: 200, body: { duplicate: false } });
    expect(await mine.call("POST", "/players/user-1/merge", merge, { "Idempotency-Key": "m" })).toEqual({ status: 200, body: { duplicate: true } });
    // The guest is on the list that outlives the app's object.
    const listed = await env.DB.prepare("SELECT count(*) AS n FROM deleted_player WHERE app = ?").bind(mine.app.id).first<number>("n");
    expect(listed).toBe(1);
    expect(await mine.call("PUT", "/players/user-1/hidden", { from: "everyone" })).toEqual({ status: 200, body: { hidden: "everyone" } });
    expect((await mine.call("GET", "/boards/r/top")).body).toMatchObject({ of: 0, list: [] });
  });

  it("give a code of each kind to one of 20 that ask at once", async () => {
    const { call } = await newApp("players-at-once");
    expect((await call("POST", "/boards", { boards: [{ key: "r", title: "R", mode: "best" }] })).status).toBe(200);
    expect((await call("POST", "/events", event("user-1"), { "Idempotency-Key": "1" })).status).toBe(200);
    for (const kind of ["move", "recovery"]) {
      const { code } = (await call("POST", "/players/user-1/move-code", { kind })).body;
      const said = await Promise.all(Array.from({ length: 20 }, () => call("POST", "/move-code", { code })));
      expect(said.filter(({ status }) => status === 200)).toEqual([{ status: 200, body: { player: "user-1" } }]);
      expect(said.filter(({ status, body }) => status === 404 && body.error === "wrong_move_code")).toHaveLength(19);
    }
  });

  it("slows down an app that tries many codes, before the code is read", async () => {
    const { app, call } = await newApp("players-slow");
    const limit = vi.spyOn(env.LIMIT_MOVE, "limit").mockResolvedValue({ success: false });
    expect(await call("POST", "/move-code", {})).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(limit).toHaveBeenCalledWith({ key: app.id });
    limit.mockRestore();
  });

  it("takes the new fields of an event, and refuses one that is not a yes or a no", () => {
    const sent = { player: "a", occurred_at: new Date().toISOString(), scores: [{ board: "b", score: 1, run: "x" }], guest: true };
    expect(eventSchema.safeParse(sent).success).toBe(true);
    expect(eventSchema.safeParse({ ...sent, guest: 1 }).success).toBe(false);
  });
});

describe("the list of the newest players", () => {
  it("has who only signed in, and says how each one came", () =>
    inside("newest", (store) => {
      boards(store, { key: "best" });
      playerFor(store, "server", NOW - DAY);
      playerFor(store, "guest", NOW, "guest");
      const google = playerFor(store, "google", NOW, "signed in", "google")!;
      const both = playerFor(store, "both", NOW, "signed in", "google")!;
      putSignIn(store, both, "a", "apple", NOW);
      putSignIn(store, both, "b", "email", NOW + 1);
      const { players, ...rest } = newestPlayers(store, 50, NOW);
      expect(rest).toEqual({ counts: { total: 4, new_today: 3, signed_in: 2, not_signed_in: 2 }, sources: [], ways: ["google", "apple", "email"], next: null });
      expect(players.map(({ player, guest, signs_in_with }) => [player, guest, signs_in_with])).toEqual([["both", undefined, ["apple", "email"]], ["google", undefined, ["google"]], ["guest", true, undefined], ["server", undefined, undefined]]);
      const further = newestPlayers(store, 50, NOW, google);
      expect([further.players.map(({ player }) => player), further.counts]).toEqual([["guest", "server"], undefined]); // A count reads far more than a page.
      expect(countPlayers(store, NOW + DAY)).toEqual({ total: 4, new_today: 0, signed_in: 2, not_signed_in: 2 });
    }));

  it("shows no last day with an event for a player who was only imported", () =>
    inside("only imported", (store) => {
      playerFor(store, "old", NOW);
      store.all("UPDATE player SET loaded = '2026-12-22', last_day = '2026-11-30'"); // As loadedDay leaves it.
      const days = () => [newestPlayers(store, 50, NOW).players[0]!.last_day, placesOf(store, "old")!.last_day];
      expect(days()).toEqual([null, null]);
      store.all("UPDATE player SET last_day = '2026-12-22'");
      expect(days()).toEqual(["2026-12-22", "2026-12-22"]);
    }));

  it("counts nobody in an app without players", () => inside("nobody yet", (store) => expect(newestPlayers(store, 50, NOW)).toEqual({ counts: { total: 0, new_today: 0, signed_in: 0, not_signed_in: 0 }, sources: [], ways: [], players: [], next: null })));
});
