import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { HOLDS, erase, hasAnything, remove } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { importEntries } from "../worker/app-object/import";
import { copyOf, lastEvent, lastEvents, placesOf, removeEntry } from "../worker/app-object/person";
import { decideName, reportName } from "../worker/app-object/player";
import { type GameEvent, countEvent, countLook } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, type Store, dateOf } from "../worker/app-object/store";
import { view } from "../worker/app-object/view";
import { APP_TABLES, D1_TABLES, QUIET_PLAYER_DAYS } from "../worker/end-dates";
import { cleanD1 } from "../worker/jobs";
import { board, importBatch, setup as setupSchema } from "../worker/schemas";
import { fill } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const open = (id: string) => appObject(env, { id, jurisdiction: "eu" });
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(open(name), ({ store }) => run(store));

const addBoards = (store: Store) =>
  saveBoards(
    store,
    [
      board.parse({ key: "all", title: "All", mode: "best", ties: "tiebreak", segment: true }),
      board.parse({ key: "daily", title: "Daily", mode: "first", period: "day", segment: true, closes_after: 10_000 }),
    ],
    false,
    NOW,
  );
const play = (store: Store, player: string, score: number, more: Partial<GameEvent> & { now?: number } = {}) => {
  const { now = NOW, ...rest } = more;
  const event = { player, key: `${player}-${score}`, at: now, segment: "PT", look: { avatar: 7 }, scores: [{ board: "all", score, tiebreak: score, show: { level: "x" } }, { board: "daily", score }], ...rest };
  return countEvent(store, event, LOTS, now);
};
/** Counts on one board and is refused on the other, so it stands in the second circle of the log, with its player. */
const half = (store: Store, player: string, more: Partial<GameEvent> & { now?: number } = {}) =>
  play(store, player, 1, { key: `${player}-half`, scores: [{ board: "all", score: 1, tiebreak: 1 }, { board: "daily", score: 1, period: "2027-12-31" }], ...more });
const tables = (store: Store) => store.all<{ name: string }>("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'").map(({ name }) => name);
/** Everything in the object, as text. */
const everything = (store: Store) => JSON.stringify(tables(store).map((table) => [table, store.all(`SELECT * FROM ${table}`)]));

it("removes every trace of a player, and nothing of anybody else", () =>
  inside("erase", (store) => {
    addBoards(store);
    play(store, "stays", 5);
    const before = store.all("SELECT * FROM tally ORDER BY 1, 2, 3, 4");
    play(store, "goes", 9);
    play(store, "goes", 4, { at: NOW - 2 * DAY });
    countEvent(store, { player: "goes", key: "bad", at: NOW, scores: [{ board: "nope", score: 1 }] }, LOTS, NOW);
    // Each table with player data must have a row about them, or this test proves nothing.
    const number = 2;
    for (const table of ["entry", "event_key"]) expect(store.all(`SELECT 1 FROM ${table} WHERE player = ?`, number).length, table).toBeGreaterThan(0);
    expect(view(store, boardFor(store, "all")!, { periods: [""] }, "stays")).toMatchObject({ of: 2, place: 2 });

    expect(erase(store, "goes", NOW + 1, LOTS, NOW + 1)).toMatchObject({ deleted: true });
    expect(everything(store)).not.toContain("goes");
    for (const table of ["entry", "event_key"]) expect(store.all(`SELECT 1 FROM ${table} WHERE player = ?`, number), table).toEqual([]);
    expect(store.all("SELECT * FROM tally ORDER BY 1, 2, 3, 4")).toEqual(before);
    expect(store.all("SELECT sum(count) AS n FROM tally_tie")).toEqual([{ n: 2 }]); // Everyone and the segment, once each.
    expect(view(store, boardFor(store, "all")!, { periods: [""] }, "stays")).toMatchObject({ of: 1, place: 1 });
  }));

/** The tables of a player that do not say whether they have anything, and why. A new table is in `HOLDS` or here. */
const SAYS_NOTHING = {
  unusual: "a mark stands only beside an entry, and that one says it",
  recent: "what an entry is worked out from, and that one says it",
  player_source: "where they played, which says nothing of what they did there",
  said_sign_in: "how they signed in, which says nothing of what they did there",
  former_id: "an id that they had before",
  event_key: "only that an event came: what it gave is in the others",
  ledger: "explains a balance, and that is there too",
  ran: "how often a rule ran",
  seat: "the place in a group of a league, for some weeks",
  team_member: "the developer's server puts players into teams",
  team_part: "what an entry gave to a team",
  run: "a run that began, for a day",
  merged: "that somebody was merged into them, and what that brought is in the others",
  move_code: "a code, for some minutes",
  player_code: "a code for a new friend, for a day",
  passkey: "a way in, and nothing that was earned",
  joined_sign_in: "a way in too",
  steam_player: "where their scores go, and the scores are there",
  passkey_ask: "a passkey that is being made, for 10 minutes",
  inbox: "what others told them. A gift that nobody took counts, and test/messages.test.ts has that",
  told: "what they read and chose about messages",
  receiver: "a device that rings",
  push: "what waits to ring, for a day",
  news_taken: "that a gift of the news was taken, and what it gave is in the others",
  play_invite: "an invite to play, for a day, or until it ends where that is later",
  invite_link: "a link that they shared, for some days",
  referral: "by whom they came",
  grouped: "a choice, such as a city",
  met: "with whom they played, for a week",
  owned_log: "explains what they own, and that is there too",
  code_used: "that a code was used, and what it gave is in the others",
  room_seat: "a place in a match, which the rating counts",
  search: "a wait for a stranger, for some days, and nothing that was earned",
  experiment_done: "that a test counted them once",
};

it("empties every table that names a player, and each one says whether it counts as having something", () =>
  inside("holds", (store) => {
    addBoards(store);
    saveBoards(store, [board.parse({ key: "hot", title: "Hot", mode: "best", period: "last_24_hours" })], false, NOW);
    play(store, "goes", 9);
    countEvent(store, { player: "goes", key: "hot", at: Date.now(), scores: [{ board: "hot", score: 1 }] }, LOTS, Date.now());
    const number = 1;
    const named = tables(store).filter((table) => store.all("SELECT 1 FROM pragma_table_info(?) WHERE name = 'player'", table).length);
    const has = (table: string) => store.all(`SELECT 1 FROM ${table} WHERE player = ?`, number).length > 0;
    for (const table of named) if (!has(table)) fill(store, table, number);
    expect(named.filter((table) => !has(table))).toEqual([]);
    // This one has the developer's id, and its row goes only when the match has heard of it.
    fill(store, "module_guest", number, { external_id: "goes" });
    remove(store, [{ number, id: "goes" }]);
    expect(named.filter(has)).toEqual([]);
    expect(store.all("SELECT external_id, word FROM module_guest")).toEqual([{ external_id: "goes", word: "gone" }]);
    expect(named.sort()).toEqual([...HOLDS, ...Object.keys(SAYS_NOTHING)].sort());

    // One row in one of the tables is enough, and it is the row of this player.
    for (const table of HOLDS) {
      store.all("INSERT INTO player (number, external_id, handle, created) VALUES (7, 'seven', 'h7', 0), (8, 'eight', 'h8', 0)");
      expect(hasAnything(store, 7), table).toBe(false);
      fill(store, table, 7);
      expect([hasAnything(store, 7), hasAnything(store, 8)], table).toEqual([true, false]);
      store.all(`DELETE FROM ${table}`);
      store.all("DELETE FROM player");
    }
  }));

it("copies a player's lines of the log, leaves them without the player after a deletion, and keeps no player with a refused event", () =>
  inside("circles", (store) => {
    addBoards(store);
    for (const player of ["goes", "stays"]) {
      play(store, player, 5);
      half(store, player);
      countEvent(store, { player, key: "bad", at: NOW, scores: [{ board: "nope", score: 1 }] }, LOTS, NOW);
    }
    const log = () => store.all<{ slot: number; player: string | null }>("SELECT slot, json_extract(event_json, '$.player') AS player FROM event_log ORDER BY slot").map(({ slot, player }) => [slot, player]);
    expect(log()).toEqual([[0, "goes"], [1, "stays"], [100, "goes"], [101, null], [102, "stays"], [103, null]]);
    expect(copyOf(store, "goes")!.events.map(({ event }) => event.key)).toEqual(["goes-5", "goes-half"]);
    erase(store, "goes", NOW + 1, LOTS, NOW + 1);
    expect(everything(store)).not.toContain("goes");
    expect(log()).toEqual([[0, null], [1, "stays"], [100, null], [101, null], [102, "stays"], [103, null], [200, null]]); // The last one is the deletion.
  }));

it("does not let a late event, look or import bring a player back, and leaves no trace of it", () =>
  inside("late", (store) => {
    addBoards(store);
    play(store, "goes", 9);
    erase(store, "goes", NOW + 10, LOTS, NOW + 10);
    const { hash } = erase(store, "goes", NOW + 10, LOTS, NOW + 20) as { hash: string };
    expect(play(store, "goes", 3, { at: NOW + 10, now: NOW + 100 })).toEqual({ refused: "deleted" });
    expect(countEvent(store, { player: "goes", key: "k", at: NOW, scores: [{ board: "nope", score: 1 }] }, LOTS, NOW + 100)).toMatchObject({ refused: "unknown_board" });
    expect(countLook(store, "goes", { avatar: 1 }, NOW + 5, LOTS, NOW + 100)).toEqual({ refused: "deleted" });
    const batch = importBatch.parse({ board: "all", entries: [{ player: "goes", occurred_at: new Date(NOW).toISOString(), score: 1, tiebreak: 1 }] });
    expect(importEntries(store, batch, LOTS, NOW + 100)).toEqual({ counted: 0, kept: 0, deleted: 1 });
    expect(everything(store)).not.toContain("goes");
    expect(store.all("SELECT * FROM deleted")).toEqual([{ hash, at: NOW + 10, received: NOW + 10 }]);

    // After the deletion the same person may play again, as somebody new. A second delivery of the old deletion leaves them alone, and says so.
    expect(play(store, "goes", 3, { at: NOW + 11, now: NOW + 100 })).toMatchObject({ duplicate: false });
    expect(erase(store, "goes", NOW + 10, LOTS, NOW + 200)).toEqual({ refused: "newer_player", hash });
    expect(copyOf(store, "goes")!.entries.length).toBe(2);

    // The event of 11:00 came before the deletion of 10:00. A result of 09:00 that is still on its way stays out.
    play(store, "back", 4, { at: NOW });
    expect(erase(store, "back", NOW - 10, LOTS, NOW)).toMatchObject({ refused: "newer_player" });
    expect(play(store, "back", 99, { at: NOW - 20 })).toEqual({ refused: "deleted" });
    expect(copyOf(store, "back")!.entries.map(({ score }) => score)).toEqual([4, 4]);
  }));

it("keeps a deletion for 60 days from when we heard it, also when it names an old moment", () =>
  inside("old deletion", (store) => {
    addBoards(store);
    const load = (now: number) => importEntries(store, importBatch.parse({ board: "all", entries: [{ player: "p", occurred_at: "2025-11-01T00:00:00Z", score: 1, tiebreak: 1 }] }), LOTS, now);
    load(NOW);
    expect(erase(store, "p", NOW - 61 * DAY, LOTS, NOW)).toMatchObject({ deleted: true });
    clean(store, NOW + 59 * DAY);
    expect(load(NOW + 59 * DAY)).toEqual({ counted: 0, kept: 0, deleted: 1 });
  }));

it("hashes a deleted id with our secret and the app, so that nobody can guess it or link two apps", async () => {
  const hash = (app: string) => runInDurableObject(open(app), ({ store }) => store.hash("p"));
  expect(await hash("one")).toMatch(/^[0-9a-f]{64}$/);
  expect(await hash("one")).not.toBe(await hash("two"));
  expect(await hash("one")).not.toBe("148de9c5a7a44d19e56cd9ae1a554bf67847afb0c58f6e12fa29ac7ddfca9940"); // Plain SHA-256 of "p".
});

it("deletes a player also when the app is over its budget, but takes no loop of unknown ids", () =>
  inside("over", (store) => {
    addBoards(store);
    play(store, "p", 1);
    expect(erase(store, "nobody", NOW, room(0), NOW)).toMatchObject({ refused: "over_budget" });
    expect(erase(store, "p", NOW, room(0), NOW)).toMatchObject({ deleted: true });
  }));

it("copies all that we hold about one player, and only theirs", () =>
  inside("copy", (store) => {
    addBoards(store);
    play(store, "p", 9);
    play(store, "other", 8);
    const copy = copyOf(store, "p")!;
    expect(copy).toMatchObject({ player: "p", look: { avatar: 7 }, last_day: "2026-12-23", first_event_at: "2026-12-23T12:00:00.000Z" });
    expect(copy.entries).toEqual([
      { board: "all", period: null, segment: "PT", score: 9, tiebreak: 9, version: null, show: { level: "x" }, occurred_at: "2026-12-23T12:00:00.000Z" },
      { board: "daily", period: "2026-12-23", segment: "PT", score: 9, tiebreak: 0, version: null, show: null, occurred_at: "2026-12-23T12:00:00.000Z" },
    ]);
    expect(copy.event_keys).toEqual([{ key: "p-9", received_at: "2026-12-23T12:00:00.000Z" }]);
    expect(copy.events.map(({ event }) => event.player)).toEqual(["p"]);
    expect(JSON.stringify(copy)).not.toContain("other");
    expect(copyOf(store, "nobody")).toBe(null);
  }));

it("says in the copy that a name was reported, and that the developer kept it", () =>
  inside("copy-reported", (store) => {
    saveSetup(store, setupSchema.parse({ names: true, boards: [{ key: "all", title: "All", mode: "best" }] }), NOW);
    countEvent(store, { player: "p", key: "k", at: NOW, name: "Quillon", scores: [{ board: "all", score: 1 }] }, LOTS, NOW);
    expect(copyOf(store, "p")).not.toHaveProperty("name_reported");
    const [{ handle }] = store.all<{ handle: string }>("SELECT handle FROM player") as [{ handle: string }];
    reportName(store, handle, "Quillon", room(1e9), NOW);
    expect(copyOf(store, "p")).toMatchObject({ name: "Quillon", name_reported: "waiting" });
    // The download of the app and our copies are no answer to the player, and do not have it.
    expect(exportPart(store, null).lines.join()).not.toContain("name_reported");
    decideName(store, "p", "keep", NOW, "Quillon");
    expect(copyOf(store, "p")).toMatchObject({ name_reported: "kept" });
  }));

it("corrects a wrong first result: remove it, then import the right one", () =>
  inside("correct", (store) => {
    addBoards(store);
    play(store, "p", 99);
    play(store, "q", 50);
    expect(removeEntry(store, "p", "daily", "2026-12-23", NOW)).toEqual({ removed: 1 });
    expect(removeEntry(store, "p", "daily", "2026-12-23", NOW)).toEqual({ removed: 0 });
    expect(removeEntry(store, "p", "nope", "", NOW)).toEqual({ refused: "unknown_board", board: "nope" });
    const right = importBatch.parse({ board: "daily", entries: [{ player: "p", occurred_at: "2026-12-23T10:00:00Z", score: 9 }] });
    expect(importEntries(store, right, LOTS, NOW)).toEqual({ counted: 1, kept: 0, deleted: 0 });
    expect(view(store, boardFor(store, "daily")!, { periods: ["2026-12-23"] }, "p")).toMatchObject({ of: 2, place: 2 });
    expect(copyOf(store, "p")!.entries.map(({ board, score }) => [board, score])).toEqual([["all", 99], ["daily", 9]]);
  }));

it("copies, corrects and removes a player on boards of months and seasons", () =>
  inside("long periods", (store) => {
    const rules = { mode: "total", ties: "shared" } as const;
    const boards = [
      board.parse({ key: "month", title: "Month", ...rules, period: "month" }),
      board.parse({ key: "season", title: "Season", ...rules, period: "season", season_start: "2026-12-14", season_days: 7 }),
    ];
    saveBoards(store, boards, false, NOW);
    const add = (player: string, key: string) => countEvent(store, { player, key, at: NOW, scores: [{ board: "month", score: 4 }, { board: "season", score: 4 }] }, LOTS, NOW);
    for (const player of ["p", "q"]) for (const key of ["1", "2"]) add(player, key);
    expect(copyOf(store, "p")!.entries.map(({ board, period, score }) => [board, period, score])).toEqual([["month", "2026-12-01", 8], ["season", "2026-12-21", 8]]);
    expect(placesOf(store, "p")!.entries).toMatchObject([{ board: "month", place: 1, of: 2 }, { board: "season", place: 1, of: 2 }]);
    expect(removeEntry(store, "p", "season", "2026-12-21", NOW)).toEqual({ removed: 1 });
    const right = importBatch.parse({ board: "season", entries: [{ player: "p", occurred_at: "2026-12-23T10:00:00Z", score: 3 }] });
    expect(importEntries(store, right, LOTS, NOW)).toMatchObject({ counted: 1 });
    clean(store, NOW + (QUIET_PLAYER_DAYS + 1) * DAY);
    for (const table of ["player", "entry", "tally"]) expect(store.all(`SELECT * FROM ${table}`), table).toEqual([]);
  }));

it("loads old entries once, all of a batch or none of it", () =>
  inside("import", (store) => {
    addBoards(store);
    const old = (player: string, score: number, more = {}) => ({ player, occurred_at: "2021-05-01T10:00:00Z", segment: "PT", score, tiebreak: 1, ...more });
    const load = (entries: object[], budget = LOTS) => importEntries(store, importBatch.parse({ board: "all", entries }), budget, NOW);
    const good = [old("a", 1), old("b", 2), old("a", 3)];
    expect(load([...good, old("c", 4, { tiebreak: undefined })])).toEqual({ refused: "tiebreak_missing", board: "all", line: 3 });
    expect(load([...good, old("c", 4, { period: "2021-05-01" })])).toEqual({ refused: "bad_period", board: "all", line: 3 });
    expect(load([...good, old("c", 4, { occurred_at: "2027-01-01T00:00:00Z" })])).toEqual({ refused: "in_the_future", board: "all", line: 3 });
    expect(load(good, room(0))).toMatchObject({ refused: "over_budget" });
    expect(copyOf(store, "a")).toBe(null);
    expect(load(good)).toEqual({ counted: 3, kept: 0, deleted: 0 });
    const loaded = store.all("SELECT * FROM entry");
    expect(load(good)).toEqual({ counted: 0, kept: 3, deleted: 0 });
    expect(store.all("SELECT * FROM entry")).toEqual(loaded);
    expect(store.all("SELECT events FROM usage_day")).toEqual([{ events: 9 }]); // A refused batch counts as one.
    // Somebody whose last result is years old is not gone the next day.
    clean(store, NOW + DAY);
    expect(copyOf(store, "a")!.entries[0]!.score).toBe(3);
  }));

it("counts an imported player in the month when they really play, and slows down a loop of bad batches", () =>
  inside("import month", (store) => {
    addBoards(store);
    const batch = importBatch.parse({ board: "all", entries: ["a", "b"].map((player) => ({ player, occurred_at: "2021-05-01T10:00:00Z", score: 1, tiebreak: 1 })) });
    importEntries(store, batch, LOTS, NOW);
    for (const player of ["a", "b", "c"]) play(store, player, 5);
    for (const player of ["a", "b", "c"]) play(store, player, 6, { now: NOW + DAY });
    expect(store.all("SELECT players, month_players FROM usage_day ORDER BY day")).toEqual([{ players: 3, month_players: 3 }, { players: 3, month_players: 0 }]);
    const bad = { ...batch, board: "nope" };
    const answers = [1e9, 1e9, 0].map((parts) => importEntries(store, bad, room(parts), NOW + 2 * DAY));
    expect(answers.map((answer) => "refused" in answer && answer.refused)).toEqual(["unknown_board", "unknown_board", "over_budget"]);
    expect(store.told(NOW + 2 * DAY)).toMatchObject({ events: 2, refused: { unknown_board: 2, over_budget: 1 } });
  }));

it("does not call a player quiet who still changes their look", () =>
  inside("look", (store) => {
    countLook(store, "p", { avatar: 1 }, NOW, LOTS, NOW);
    const later = NOW + QUIET_PLAYER_DAYS * DAY;
    countLook(store, "p", { avatar: 2 }, later, LOTS, later);
    clean(store, later + DAY);
    expect(copyOf(store, "p")).toMatchObject({ look: { avatar: 2 } });
    clean(store, later + (QUIET_PLAYER_DAYS + 1) * DAY);
    expect(copyOf(store, "p")).toBe(null);
  }));

it("gives every table an end date, or a reason why it has none", async () => {
  await inside("ends", (store) => expect(tables(store).sort()).toEqual(Object.keys(APP_TABLES).sort()));
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name <> 'd1_migrations'").all<{ name: string }>();
  expect(results.map(({ name }) => name).sort()).toEqual(Object.keys(D1_TABLES).sort());
});

it("removes each kind of data on its end date, and not a day before", () =>
  inside("clean", (store) => {
    addBoards(store);
    play(store, "p", 1);
    play(store, "old", 2);
    erase(store, "gone", NOW, LOTS, NOW);
    const count = (table: string) => store.all(`SELECT 1 FROM ${table}`).length;
    const after = (days: number) => {
      play(store, "p", 1, { key: `d${days}`, now: NOW + days * DAY }); // One player goes on playing.
      while (clean(store, NOW + days * DAY)); // Until there is nothing more to remove.
    };
    const had = { event_log: 3, event_key: 2, deleted: 1 }; // In the order in which they go.
    for (const [table, rows] of Object.entries(had)) {
      const { days, column } = APP_TABLES[table] as { days: number; column: string };
      const old = () => store.all(`SELECT 1 FROM ${table} WHERE ${column} <= ?`, NOW).length;
      after(days);
      expect(old(), `${table} on its last day`).toBe(rows);
      after(days + 1);
      expect(old(), `${table} a day later`).toBe(0);
    }
    after(QUIET_PLAYER_DAYS);
    expect(count("player")).toBe(2);
    after(QUIET_PLAYER_DAYS + 1);
    expect(copyOf(store, "old")).toBe(null);
    expect(everything(store)).not.toContain('"old"');
    expect(copyOf(store, "p")).not.toBe(null);
    expect(store.all("SELECT sum(count) AS n FROM tally WHERE period = ''")).toEqual([{ n: 2 }]);
    after(760 + 1);
    expect(store.all("SELECT min(day) AS day FROM usage_day")[0]!.day).toBe(dateOf(NOW + 7 * DAY)); // The first day with an event after today's.
  }));

it("reads each row once in a clean-up of many runs, also when most of them stay", () =>
  inside("clean large", (store) => {
    const [all, old] = [130_000, 12_000];
    // The old ones are spread over the whole table.
    store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) INSERT INTO event_key SELECT i / 100, 'k' || i, iif(i % 10 = 0 AND i <= ?2 * 10, ?3, ?4) FROM n", all, old, NOW - 9 * DAY, NOW);
    const before = store.rowsRead;
    let runs = 1;
    for (; clean(store, NOW); runs++) expect(store.all<{ n: number }>("SELECT count(*) AS n FROM event_key WHERE received < ?", NOW)[0]!.n).toBeGreaterThan(old - runs * 10_000);
    const read = store.rowsRead - before - (runs - 1) * all; // Without our own counts.
    expect(store.all("SELECT count(*) AS n FROM event_key")).toEqual([{ n: all - old }]);
    expect(read).toBeLessThan(all + 3 * old);
    expect(runs).toBeLessThanOrEqual(5);
    expect(clean(store, NOW)).toBe(false);
  }));

it("goes on with the players where the last run stopped, and starts again the next day", () =>
  inside("clean players", (store) => {
    // Every 10th of 2,000 went quiet.
    store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) INSERT INTO player (number, external_id, handle, created, last_day) SELECT i, 'p' || i, 'h' || i, 0, iif(i % 10 = 0, '2020-01-01', ?) FROM n", dateOf(NOW));
    const quiet = () => store.all("SELECT 1 FROM player WHERE last_day < '2021-01-01'").length;
    expect(clean(store, NOW)).toBe(true);
    expect(quiet()).toBeGreaterThan(150); // A run removes fewer than 50.
    expect(quiet()).toBeLessThan(200);
    // One of those that the first run passed. It waits for the next day.
    store.all("UPDATE player SET last_day = '2020-01-01' WHERE number = 1");
    while (clean(store, NOW));
    expect(quiet()).toBe(1);
    while (clean(store, NOW + DAY));
    expect(quiet()).toBe(0);
    expect(store.all("SELECT count(*) AS n FROM player")).toEqual([{ n: 1799 }]);
  }));

it("keeps an imported player for the whole time of a quiet one, also after a restore", async () => {
  const day = (date: string) => Date.parse(`${date}T12:00:00Z`);
  const batch = importBatch.parse({ board: "all", entries: [{ player: "p", occurred_at: "2021-05-01T10:00:00Z", score: 1, tiebreak: 1 }] });
  let lines: string[] = [];
  await inside("import short", (store) => {
    addBoards(store);
    saveSetup(store, setupSchema.parse({ quiet_days: 30 }), NOW);
    importEntries(store, batch, LOTS, day("2027-01-20"));
    importEntries(store, batch, LOTS, day("2027-01-30")); // The newest one counts.
    expect(copyOf(store, "p")).toMatchObject({ last_day: "2026-12-31", imported_on: "2027-01-30" });
    lines = exportPart(store, null).lines;
    while (clean(store, day("2027-03-01")));
    expect(copyOf(store, "p")).not.toBe(null);
    while (clean(store, day("2027-03-02")));
    expect(copyOf(store, "p")).toBe(null);
  });
  await inside("import short copy", (store) => {
    restorePart(store, lines, day("2027-01-30"));
    expect(copyOf(store, "p")).toMatchObject({ last_day: "2026-12-31", imported_on: "2027-01-30" });
  });
});

it("says when the last event came from one line of the log", () =>
  inside("last event", (store) => {
    addBoards(store);
    for (let i = 0; i < 60; i++) play(store, "p", i, { now: NOW + i });
    const before = store.rowsRead;
    expect(lastEvent(store, NOW + 100)).toBe(new Date(NOW + 59).toISOString());
    expect(store.rowsRead - before).toBeLessThan(150);
    expect(lastEvent(store, NOW + 20 * DAY)).toBe("2026-12-23T00:00:00.000Z");
    // A game that sends by itself is not in the log, but its day counts. A line of the same day has the time, too.
    store.all("INSERT INTO usage_day (day, players) VALUES ('2026-12-24', 1)");
    expect(lastEvent(store, NOW + 100)).toBe("2026-12-24T00:00:00.000Z");
  }));

it("shows no line of the log past its end date, even before the cleanup", () =>
  inside("log end", (store) => {
    addBoards(store);
    play(store, "p", 1);
    half(store, "p");
    expect(lastEvents(store, NOW + 7 * DAY).length).toBe(2); // One of each circle.
    expect(lastEvents(store, NOW + 7 * DAY + 1)).toEqual([]);
    expect(lastEvents(store, NOW)[1]).toMatchObject({ player: "p", refused: null, scores: [{ board: "all", result: "counted" }, { board: "daily", result: "counted" }] });
    clean(store, NOW + 7 * DAY);
    expect(store.all("SELECT 1 FROM event_log").length).toBe(2);
    clean(store, NOW + 8 * DAY);
    expect(store.all("SELECT 1 FROM event_log")).toEqual([]);
  }));

it("cleans D1 once a day", async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO deleted_player (app, hash, at, received) VALUES ('a', 'old', 0, ?), ('a', 'new', 0, ?)").bind(NOW - 60 * DAY - 1, NOW - 60 * DAY),
    env.DB.prepare("INSERT INTO trail (workspace, who, what, time) VALUES ('w', 'u', 'old', ?), ('w', 'u', 'new', ?)").bind(NOW - 365 * DAY - 1, NOW - 365 * DAY),
    env.DB.prepare("INSERT INTO usage_day VALUES ('a', ?, 1, 1, 1, 1, '{}', 1, 1, 0, 0, 0), ('a', ?, 1, 1, 1, 1, '{}', 1, 1, 0, 0, 0)").bind(dateOf(NOW - 761 * DAY), dateOf(NOW - 760 * DAY)),
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES ('w', 'W', 0)"),
    env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES ('a', 'w', 'A', 'eu', 0)"),
    env.DB.prepare("INSERT INTO api_key (hash, app, prefix, name, created, revoked) VALUES ('old', 'a', 'x', 'x', 0, ?), ('new', 'a', 'x', 'x', 0, ?), ('live', 'a', 'x', 'x', 0, NULL)").bind(NOW - 365 * DAY - 1, NOW - 365 * DAY),
    env.DB.prepare("INSERT INTO copy_key VALUES ('old', 'w', 'x', 'u', 0, NULL, ?), ('new', 'w', 'x', 'u', 0, NULL, ?), ('live', 'w', 'x', 'u', 0, NULL, NULL)").bind(NOW - 365 * DAY - 1, NOW - 365 * DAY),
    env.DB.prepare("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u', '', 'u@example.test', 1, '2026-01-01', '2026-01-01')"),
    env.DB.prepare("INSERT INTO member VALUES ('w', 'u', 'owner', 0)"),
    env.DB.prepare("INSERT INTO agent_key VALUES ('old', 'w', 'u', '1', 'x', 1, 0, NULL, ?), ('new', 'w', 'u', '2', 'x', 1, 0, NULL, ?), ('live', 'w', 'u', '3', 'x', 1, 0, NULL, 9e15)").bind(NOW - 365 * DAY - 1, NOW - 365 * DAY),
  ]);
  await cleanD1(env.DB, NOW);
  const left = async (query: string) => (await env.DB.prepare(query).all<{ v: string }>()).results.map(({ v }) => v);
  expect(await left("SELECT hash AS v FROM deleted_player")).toEqual(["new"]);
  expect(await left("SELECT what AS v FROM trail")).toEqual(["new"]);
  expect(await left("SELECT day AS v FROM usage_day")).toEqual([dateOf(NOW - 760 * DAY)]);
  expect(await left("SELECT hash AS v FROM api_key ORDER BY 1")).toEqual(["live", "new"]);
  expect(await left("SELECT hash AS v FROM copy_key ORDER BY 1")).toEqual(["live", "new"]);
  expect(await left("SELECT hash AS v FROM agent_key ORDER BY 1")).toEqual(["live", "new"]);
});

it("copies its usage to D1 when the alarm comes, twice with the same totals, and goes on after a failure", async () => {
  const app = open("alarm");
  await app.saveBoards([board.parse({ key: "b", title: "B", mode: "best" })], false, room(1e9));
  const event = (key: string, parts = 1e9) => app.record({ player: "p", key, at: Date.now(), scores: [{ board: "b", score: 1 }] }, room(parts));
  await event("1");
  await event("2");
  expect(await event("3", 0)).toMatchObject({ refused: "over_budget" });
  const alarm = () => runInDurableObject(app, (_, state) => state.storage.getAlarm());
  const next = (await alarm())!;
  expect(next).toBeGreaterThan(Date.now() + 3_500_000);
  expect(next).toBeLessThanOrEqual(Date.now() + 3_600_000);

  const inD1 = () => env.DB.prepare("SELECT events, players, month_players, rows_written, storage FROM usage_day WHERE app = 'alarm'").all();
  const inApp = () => runInDurableObject(app, ({ store }) => store.all("SELECT events, players, month_players, rows_written FROM usage_day"));
  expect(await runDurableObjectAlarm(app)).toBe(true);
  const first = (await inD1()).results;
  expect(first).toMatchObject(await inApp());
  expect(first).toMatchObject([{ events: 2, players: 1, month_players: 1 }]);
  expect(first[0]!.storage).toBeGreaterThan(0);
  // A quiet app wakes once a day, until nothing is left that will expire.
  expect(await alarm()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  expect(await runDurableObjectAlarm(app)).toBe(true);
  expect((await inD1()).results).toMatchObject([{ events: 2, players: 1 }]);

  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  await env.DB.exec("ALTER TABLE usage_day RENAME TO away");
  expect(await runDurableObjectAlarm(app)).toBe(true);
  await env.DB.exec("ALTER TABLE away RENAME TO usage_day");
  expect(said.mock.calls.flat().join()).toContain("alarm_failed");
  said.mockRestore();
  expect(await alarm()).toBeLessThanOrEqual(Date.now() + 3_600_000);
});

it("lets an empty app sleep", async () => {
  const app = open("sleeper");
  await app.saveBoards([board.parse({ key: "b", title: "B", mode: "best" })], false, room(1e9));
  await runDurableObjectAlarm(app);
  expect(await runInDurableObject(app, (_, state) => state.storage.getAlarm())).toBe(null);
});
