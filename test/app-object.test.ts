/// <reference types="vite/types/importMeta.d.ts" />
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { liveRoom, matchLine } from "../worker/live";
import { type AppObject, appObject } from "../worker/app-object";
import type { BoardInput } from "../worker/schemas";
import { board } from "../worker/schemas";
import { STEPS, migrate, stepOf, stored } from "../worker/app-object/schema";
import { rulesOf } from "../worker/app-object/setup";
import { firstTimer, runDue, setTimer } from "../worker/app-object/timer";
import { room } from "./room";

afterEach(() => vi.unstubAllEnvs());

const open = (id: string) => appObject(env, { id, jurisdiction: "eu" });
const NOW = Date.now();
/** Runs a test inside the app's object, with its own storage. */
const inside = (name: string, run: (app: AppObject, storage: DurableObjectStorage) => void) =>
  runInDurableObject(open(name), (app, state) => run(app, state.storage));
/** Each table with its key, in order. A key can never change once an app is live. */
const tables = ({ sql }: DurableObjectStorage) =>
  sql
    .exec<{ line: string }>(
      `SELECT name || ' (' || (SELECT group_concat(name, ', ' ORDER BY pk) FROM pragma_table_info(t.name) WHERE pk) || ')'
         || iif(wr, '', ' rowid') || iif(strict, '', ' LOOSE') AS line
       FROM pragma_table_list t WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name`,
    )
    .toArray()
    .map((row) => row.line);
const indexes = ({ sql }: DurableObjectStorage) =>
  sql
    .exec<{ line: string }>(
      `SELECT t.name || ' (' || (SELECT group_concat(ifnull(name, 'ifnull(used, added)'), ', ' ORDER BY seqno) FROM pragma_index_info(i.name)) || ')' || iif("unique", ' unique', '') AS line
       FROM pragma_table_list t, pragma_index_list(t.name) i WHERE t.schema = 'main' AND origin <> 'pk' AND t.name NOT GLOB '_cf_*' ORDER BY line`,
    )
    .toArray()
    .map((row) => row.line);
const version = ({ sql }: DurableObjectStorage) => sql.exec("SELECT schema_version FROM meta").one().schema_version;
const ENTRY = "INSERT INTO entry (player, board, period, segment, score, tiebreak, occurred) VALUES (?, 1, '', ?, ?, ?, 0)";

it("gives a new app every table, with its keys and indexes", () =>
  inside("new", (_, storage) => {
    expect(tables(storage)).toEqual([
      "balance (player, rule)",
      "board (id) rowid",
      "bond (player, other)",
      "code_batch (id) rowid",
      "code_once (code)",
      "code_used (player, batch)",
      "config (key)",
      "counter (player, counter)",
      "crash (id)",
      "crash_day (crash, day, version, platform)",
      "crash_sample (crash, version)",
      "creation (number) rowid",
      "creation_left (period)",
      "creation_mark (player, code)",
      "cup (id)",
      "cup_match (cup, round, slot)",
      "cup_player (cup, player)",
      "deleted (hash)",
      "endpoint (id)",
      "entry (player, board, period)",
      "event_key (player, key)",
      "event_log (slot) rowid",
      "experiment (id) rowid",
      "experiment_day (experiment, day, variant)",
      "experiment_done (player, experiment)",
      "extra (id) rowid",
      "feedback (id) rowid",
      "flow (day, rule, source)",
      "grouped (player, kind)",
      "inbox (player, id)",
      "invite_link (code)",
      "joined_sign_in (id)",
      "key_day (day, key)",
      "ledger (player, rule, number)",
      "mechanic (id) rowid",
      "merged (hash, at)",
      "met (player) rowid",
      "meta (one) rowid",
      "move_code (player, kind)",
      "name_check (team, number, state, name_key)",
      "news (id) rowid",
      "news_taken (player, news)",
      "open_day (day, country, platform)",
      "outbox (number) rowid",
      "owned (player, item)",
      "owned_log (player, number)",
      "passkey (id)",
      "passkey_ask (hash)",
      "play_invite (player, other)",
      "player (number) rowid",
      "player_code (player, kind)",
      "progress (player, rule)",
      "purchase (id)",
      "push (player, kind, key)",
      "pushed (day, kind)",
      "ran (player, rule)",
      "rank (player, league)",
      "rare (rule, level)",
      "rating (player, ladder)",
      "receiver (player, id)",
      "recent (board, slot, player)",
      "referral (player) rowid",
      "room (id)",
      "room_seat (room, seat)",
      "rule (id) rowid",
      "run (hash)",
      "save (player, slot) rowid",
      "seat (league, week, grp, player)",
      "segment_size (segment) rowid",
      "shared (rule) rowid",
      "sign_in_nonce (hash)",
      "steam_count (who)",
      "steam_gone (steam, board)",
      "steam_player (player) rowid",
      "steam_state (one) rowid",
      "streak (player, rule)",
      "tally (board, period, segment, step)",
      "tally_tie (board, period, segment, score, step)",
      "team (number) rowid",
      "team_goal (team, rule)",
      "team_member (player) rowid",
      "team_part (team, board, period, player)",
      "team_score (team, board, period)",
      "timer (kind, ref)",
      "told (player) rowid",
      "trial (rule) rowid",
      "unusual (board, player)",
      "usage_day (day)",
      "visitor_day (day)",
      "waiting_score (id)",
    ]);
    expect(indexes(storage)).toEqual([
      "board (key) unique",
      "bond (kind, other)",
      "code_batch (code) unique",
      "code_batch (key) unique",
      "creation (changed, number)",
      "creation (code) unique",
      "creation (ends)",
      "creation (likes, number)",
      "creation (number)",
      "creation (number)",
      "creation (player, number)",
      "creation (plays, number)",
      "creation_mark (code)",
      "cup (tournament, starts) unique",
      "cup_player (player)",
      "entry (board, period, score, tiebreak, player)",
      "entry (board, period, segment, score, tiebreak, player)",
      "experiment (key) unique",
      "extra (kind, key) unique",
      "feedback (look)",
      "feedback (player, sent)",
      "grouped (kind, value)",
      "inbox (about)",
      "invite_link (player)",
      "joined_sign_in (ifnull(used, added))", // The only one on an expression, and only for `email`.
      "joined_sign_in (player, added)",
      "mechanic (kind, key) unique",
      "merged (player, at)",
      "move_code (hash) unique",
      "name_check (ends)",
      "name_check (name_key)",
      "name_check (state, who, due)",
      "news (due)",
      "outbox (due)",
      "outbox (endpoint, due)",
      "outbox (number)",
      "outbox (player)",
      "owned (ends)",
      "passkey (player)",
      "play_invite (other)",
      "player (external_id) unique",
      "player (handle) unique",
      "player (name_key, name_tag) unique",
      "player (name_reported)",
      "player (name_was)",
      "player_code (hash) unique",
      "purchase (bought)",
      "purchase (goes)",
      "purchase (player)",
      "push (about)",
      "push (due)",
      "push (due)", // Of what somebody waits for: `awaited`.
      "receiver (id) unique",
      "referral (other)",
      "room (code) unique",
      "room (state)",
      "room_seat (player, room) unique",
      "rule (kind, key) unique",
      "run (player, board)",
      "seat (player)",
      "steam_gone (due)",
      "steam_gone (ends)",
      "steam_player (often, due)",
      "steam_player (steam) unique",
      "team (external_id) unique",
      "team (handle) unique",
      "team (name_key, name_tag) unique",
      "team_member (team)",
      "team_part (player)",
      "team_score (board, period, score, team)",
      "timer (due)",
      "told (zone, player)",
      "waiting_score (player)",
    ]);
    expect(version(storage)).toBe(STEPS.length);
  }));

it("adds what an older app misses, once, and keeps its data", () =>
  inside("older", (app, storage) => {
    app.store.change(NOW, () => app.store.all(ENTRY, 1, "PT", 27, -212));
    const done = Array<string>(STEPS.length).fill("never again");
    const steps = [...done, "ALTER TABLE entry ADD COLUMN extra TEXT", "ALTER TABLE meta ADD COLUMN extra TEXT"];
    migrate(storage, steps);
    expect(version(storage)).toBe(STEPS.length + 2);
    migrate(storage, steps); // A column cannot be added twice, so this would throw if a step ran again.
    expect(storage.sql.exec("SELECT player, score, extra FROM entry").toArray()).toEqual([{ player: 1, score: 27, extra: null }]);

    migrate(storage); // The Worker was rolled back to older code.
    expect(version(storage)).toBe(STEPS.length + 2);
  }));

it("gives an app of the first version the tables of the parts, and keeps its rows", () =>
  runInDurableObject(open("first version"), async ({ store }, state) => {
    await state.storage.deleteAll();
    migrate(state.storage, STEPS.slice(0, 1));
    expect(version(state.storage)).toBe(1);
    const { sql } = state.storage;
    sql.exec(ENTRY, 1, "PT", 27, -212);
    sql.exec("INSERT INTO player (number, external_id, handle, created) VALUES (1, 'p', 'h', 5)");
    sql.exec("INSERT INTO usage_day (day, events) VALUES ('2026-12-26', 3)");
    const before = tables(state.storage);
    expect(before).not.toContain("inbox (player, id)");
    migrate(state.storage);
    expect(version(state.storage)).toBe(STEPS.length);
    expect(before.filter((table) => !tables(state.storage).includes(table))).toEqual([]);
    expect(tables(state.storage)).toContain("inbox (player, id)");
    expect(store.all("SELECT player, score FROM entry")).toEqual([{ player: 1, score: 27 }]);
    expect(store.all("SELECT external_id, created, no_invites, referred, worn_json, creation_day FROM player")).toEqual([{ external_id: "p", created: 5, no_invites: 0, referred: 0, worn_json: null, creation_day: null }]);
    expect(store.all("SELECT events, messages, creations FROM usage_day")).toEqual([{ events: 3, messages: 0, creations: 0 }]);
    expect(store.all("SELECT groups_left, creation_bytes, creations_off FROM meta")).toEqual([{ groups_left: 0, creation_bytes: 0, creations_off: null }]);
  }));

it("finds a push that somebody waits for also when it waited before the update", () =>
  runInDurableObject(open("second version"), async ({ store }, state) => {
    await state.storage.deleteAll();
    migrate(state.storage, STEPS.slice(0, 2));
    state.storage.sql.exec("INSERT INTO player (number, external_id, handle, created) VALUES (1, 'p', 'h', 5)");
    state.storage.sql.exec(`INSERT INTO push (player, kind, key, due, ends, values_json) VALUES (1, 'server', 'a', 5, 9, '{"awaited":true}'), (1, 'server', 'b', 4, 9, NULL)`);
    migrate(state.storage);
    expect(store.all("SELECT key FROM push INDEXED BY push_awaited WHERE values_json ->> '$.awaited' = 1")).toEqual([{ key: "a" }]);
  }));

it("still opens an app that a newer version set up, and leaves what it does not know", () =>
  inside("newer", ({ store }) => {
    const settings = rulesOf(store);
    store.change(NOW, () => {
      for (const kind of ["part", "made up"]) store.all("INSERT INTO extra (kind, key, title, settings_json) VALUES (?, 'one', 'One', ?)", kind, kind === "part" ? "true" : "{}");
      for (const kind of ["cup", "made up"]) store.all("INSERT INTO timer (kind, ref, due) VALUES (?, 'one', ?)", kind, NOW - 1000);
    });
    store.rules = undefined;
    expect(rulesOf(store)).toEqual(settings);
    expect(firstTimer(store)).toBeNull(); // Or the object would wake again and again.
    store.change(NOW, () => setTimer(store, "streak", "9:9", NOW - 500));
    expect(store.change(NOW, () => runDue(store, NOW))).toBe(1);
    expect(store.all("SELECT kind FROM timer WHERE kind <> 'streak' ORDER BY kind")).toEqual([{ kind: "cup" }, { kind: "made up" }]);
  }));

it("adds nothing when one step fails", () =>
  inside("broken", (_, storage) => {
    const before = tables(storage);
    const done = Array<string>(STEPS.length).fill("never again");
    expect(() => migrate(storage, [...done, "CREATE TABLE half (n INTEGER)", "CREATE TABLE more (n INTEGER); not SQL"])).toThrow();
    expect(tables(storage)).toEqual(before);
    expect(version(storage)).toBe(STEPS.length);
  }));

it("never shows one app the rows of another", async () => {
  await inside("mine", ({ store }) => store.change(NOW, () => store.all(ENTRY, 1, null, 27, 0)));
  const count = (name: string) => runInDurableObject(open(name), ({ store }) => store.all("SELECT * FROM entry").length);
  expect(await count("mine")).toBe(1);
  expect(await count("theirs")).toBe(0);
});

it("names an app's object in one place only", () => {
  const files = import.meta.glob<string>("../worker/**/*.ts", { query: "?raw", import: "default", eager: true });
  expect(Object.keys(files).filter((file) => /\bAPPS\b/.test(files[file]!))).toEqual(["../worker/app-object.ts"]);
});

it("names the rooms and the line of an app in one place only too", () => {
  const files = import.meta.glob<string>("../worker/**/*.ts", { query: "?raw", import: "default", eager: true });
  expect(Object.keys(files).filter((file) => /\.(ROOMS|MATCHMAKING)\b/.test(files[file]!))).toEqual(["../worker/live.ts"]);
});

it("opens a room and a line in the EU, each with the app in its name", async () => {
  const asked: unknown[] = [];
  const space = (kind: string) => ({ getByName: () => expect.unreachable(), jurisdiction: (place: string) => ({ getByName: (name: string) => asked.push([kind, place, name]) }) });
  vi.stubEnv("DEV", false);
  const [fake, app] = [{ ROOMS: space("room"), MATCHMAKING: space("line") } as unknown as Env, { id: "a", jurisdiction: "eu" } as const];
  liveRoom(fake, app, "r1");
  matchLine(fake, app);
  expect(asked).toEqual([["room", "eu", "a:r1"], ["line", "eu", "a"]]);
  vi.unstubAllEnvs();
  // Both are there, each with a database of its own.
  for (const stub of [liveRoom(env, app, "r1"), matchLine(env, app)]) expect(await runInDurableObject(stub as DurableObjectStub, (_, state) => state.storage.sql.databaseSize)).toEqual(expect.any(Number));
});

it("opens an app in the EU, and in a real build there is no way around it", () => {
  const asked: unknown[] = [];
  const space = (where: string) => ({ getByName: (name: string) => asked.push([where, name]) });
  const fake = { APPS: { ...space("anywhere"), jurisdiction: (place: string) => space(place) } } as unknown as Env;
  vi.stubEnv("DEV", false);
  appObject(fake, { id: "a", jurisdiction: "eu" });
  expect(asked).toEqual([["eu", "a"]]);
});

it("refuses a fraction and an empty segment", () =>
  inside("strict", ({ store }) => {
    expect(() => store.change(NOW, () => store.all(ENTRY, 1, null, 12.34, 0))).toThrow("REAL");
    expect(() => store.change(NOW, () => store.all(ENTRY, 1, "", 12, 0))).toThrow("CHECK");
  }));

it("counts every row written, and undoes a change that fails", () =>
  inside("cost", ({ store }) => {
    const written = () => store.all("SELECT rows_written FROM usage_day WHERE day = ?", new Date().toISOString().slice(0, 10))[0]?.rows_written;
    // One row for the entry and one for each index on it. The price in the spec, section 10, rests on these counts.
    store.change(NOW, () => store.all(ENTRY, 1, null, 27, 0));
    expect(written()).toBe(2 + 1); // The entry and its place, then the line that counts them.
    store.change(NOW, () => store.all(ENTRY, 2, "PT", 27, 0));
    expect(written()).toBe(3 + 3 + 1); // One more for the place in the segment.
    store.change(NOW, () => store.all("SELECT * FROM entry"));
    expect(written()).toBe(7); // A read costs nothing.

    expect(() =>
      store.change(NOW, () => {
        store.all(ENTRY, 3, null, 27, 0);
        throw new Error("half way");
      }),
    ).toThrow("half way");
    expect(store.all("SELECT * FROM entry").length).toBe(2);
    expect(written()).toBe(7 + 2 + 1); // The undone entry did run, so it is written down at once: a change that always fails must not be free.
    expect(store.change(NOW, () => "done")).toBe("done");
    expect(written()).toBe(10);

    // @ts-expect-error An async change would keep its second half when it fails.
    const neverCalled = () => store.change(NOW, async () => {});
    expect(neverCalled).toBeTypeOf("function");
  }));

const day = (days: number) => new Date(NOW + days * 86_400_000).toISOString().slice(0, 10);
const save = (name: string, ...boards: object[]) => open(name).saveBoards(boards.map((settings): BoardInput => board.parse({ title: "T", mode: "best", ...settings })), false, room(1e9));
const play = (name: string, player: string, score: number, ...on: string[]) =>
  open(name).record({ player, key: `${player}-${score}`, at: Date.now(), look: { avatar: 1 }, scores: on.map((key) => ({ board: key, score, show: { level: "x" } })) }, room(1e9));

it("shows everybody the public boards only, and never the developer's player id", async () => {
  const app = open("public");
  await save("public", { key: "open", public: true, buckets: true, segment: true }, { key: "plain", public: true }, { key: "shut", buckets: true });
  for (let i = 0; i < 25; i++) await play("public", `secret-id-${i}`, i, "open", "plain", "shut");
  const answers = [
    await app.publicTop("open", {}, 10),
    await app.publicTop("open", {}, 100),
    await app.publicView("open", {}, "secret-id-7"),
    await app.publicView("open", {}, "secret-id-unknown"),
    await app.publicView("open", {}),
    await app.publicBuckets("open", {}),
    await app.publicTop("shut", {}, 10),
    await app.publicTop("open", { period: ["2026-01-01"] }, 10),
    await app.publicBuckets("plain", {}),
  ];
  expect(JSON.stringify(answers)).not.toContain("secret-id");
  const [page, , mine, unknown, nobody] = answers as { of: number; place: number | null; list: Record<string, unknown>[] }[];
  const known = (await app.top("open", {}, 10)) as { list: { player: string; handle: string }[] };
  expect(page!.list).toEqual(known.list.map(({ player, ...line }) => line));
  expect(Object.keys(page!.list[0]!).sort()).toEqual(["handle", "label", "look", "period", "place", "score", "show", "tiebreak"]);
  expect(mine!.place).toBe(18);
  expect(mine!.list.filter((line) => "me" in line)).toMatchObject([{ me: true, place: 18, score: 7 }]);
  for (const answer of [unknown!, nobody!]) expect(answer).toMatchObject({ of: 25, place: null });
  expect(JSON.stringify([unknown, nobody])).not.toContain('"me"');

  // A board that is not public looks like one that is not there, whatever is asked of it.
  for (const key of ["shut", "nope"]) {
    const no = { refused: "unknown_board", board: key };
    expect(await app.publicTop(key, { segment: "PT" }, 10)).toEqual(no);
    expect(await app.publicView(key, { period: ["2026-01-01"] }, "secret-id-1")).toEqual(no);
    expect(await app.publicBuckets(key, {})).toEqual(no);
  }
  expect(answers.at(-1)).toEqual({ refused: "no_buckets", board: "plain" });
  await save("public", { key: "open", public: false, buckets: true, segment: true });
  expect(await app.publicTop("open", {}, 10)).toEqual({ refused: "unknown_board", board: "open" });
  expect((await app.boards()).map(({ key, public: seen, archived }) => [key, seen, archived])).toEqual([["open", false, false], ["plain", true, false], ["shut", false, false]]);
  expect((await app.status(room(1e9))).boards[1]).toMatchObject({ public: true, archived: false });
});

it("ranks chosen players among themselves", async () => {
  const app = open("among");
  await save("among", { key: "b", segment: true, list_from: 2 }, { key: "race", ties: "tiebreak" }, { key: "plain" });
  const send = (player: string, score: number, tiebreak: number, segment: string) =>
    app.record({ player, key: "1", at: Date.now(), segment, scores: [{ board: "b", score }, { board: "race", score, tiebreak }] }, room(1e9));
  await send("a", 5, 9, "PT");
  await send("top", 9, 1, "PT");
  await send("b", 5, 3, "ES");
  await send("c", 3, 1, "PT");
  await send("below", 1, 1, "PT");
  const ids = ["c", "a", "nobody", "b", "a", "below", ...Array.from({ length: 94 }, (_, i) => `x${i}`)];
  const places = async (key: string, asked = {}) => {
    const said = await app.among(key, asked, ids);
    return "refused" in said ? said.refused : [said.of, ...said.list.map(({ place, player, board_place }) => `${place} ${player}, ${board_place} of ${said.board_of}`)];
  };
  expect(await places("b")).toEqual([3, "1 a, 2 of 4", "1 b, 2 of 4", "3 c, 4 of 4"]);
  expect(await places("race")).toEqual([4, "1 b, 2 of 5", "2 a, 3 of 5", "3 c, 4 of 5", "4 below, 5 of 5"]);
  expect(await places("b", { segment: "PT" })).toEqual([2, "1 a, 2 of 3", "2 c, 3 of 3"]);
  expect(await places("race", { segment: "PT" })).toBe("no_segments");
  expect(await places("nope")).toBe("unknown_board");
  expect(await places("plain")).toEqual([0]);
});

it("answers with an empty list before the first season, and with the current period after", async () => {
  const app = open("seasons");
  const season = { period: "season", season_days: 7, public: true, buckets: true };
  await save("seasons", { key: "later", ...season, season_start: day(3) }, { key: "now", ...season, season_start: day(-8) }, { key: "month", period: "month" });
  const shown = { as: "number", decimals: 0, unit: null };
  const looks = { description: null, icon: "https://scoreroost.test/icons/ranking.svg", banner: null };
  const none = { board: "later", ...looks, shown, period: [], of: 0, list: [] };
  expect(await app.top("later", {}, 10)).toEqual({ ...none, next: null });
  expect(await app.view("later", {}, "p")).toEqual({ ...none, place: null, better: null });
  expect(await app.among("later", {}, ["p"])).toEqual({ ...none, board_of: 0 });
  expect(await app.buckets("later", {})).toEqual({ board: "later", ...looks, shown, period: [], buckets: [] });
  expect(await app.publicTop("later", {}, 10)).toEqual({ ...none, next: null });
  expect(await app.publicView("later", {}, "p")).toEqual({ ...none, place: null, better: null });
  expect(await app.publicBuckets("later", {})).toEqual({ board: "later", ...looks, shown, period: [], buckets: [] });
  expect(await app.top("later", { period: [day(3)] }, 10)).toMatchObject({ period: [day(3)], of: 0 });
  expect(await app.top("later", { period: [day(-4)] }, 10)).toEqual({ refused: "bad_period", board: "later" });

  await play("seasons", "p", 4, "now", "month");
  expect(await app.top("now", {}, 10)).toMatchObject({ period: [day(-1)], of: 1 });
  expect(await app.top("month", {}, 10)).toMatchObject({ period: [`${day(0).slice(0, 7)}-01`], of: 1 });
});

it("stores a low number so that more is better, and gives it back", () => {
  expect(stored("low", 90)).toBeLessThan(stored("low", 30));
  expect(stored("high", 90)).toBeGreaterThan(stored("high", 30));
  for (const order of ["low", "high"] as const) for (const n of [0, 212, -7]) expect(stored(order, stored(order, n))).toBe(n);
});

it("counts a number in one step only, and keeps the steps in order", () => {
  expect([0, 7, 999, 1000, 1009, 1010, 123_456, 1e15].map((n) => stepOf(n))).toEqual(
    [[0, 0], [7, 7], [999, 999], [1000, 1009], [1000, 1009], [1010, 1019], [123_000, 123_999], [1e15, 1.01e15 - 1]].map(([step, last]) => ({ step, last })),
  );
  expect([9999, 10_000, 123_456, -9999, -10_050].map((n) => stepOf(n, true))).toEqual([[9999, 9999], [10_000, 10_099], [123_000, 123_999], [-9999, -9999], [-10_000, -10_000]].map(([step, last]) => ({ step, last })));
  for (const exact of [false, true]) for (let n = -30_000; n < 30_000; n++) {
    const [here, next] = [stepOf(n, exact), stepOf(n + 1, exact)];
    // Either the same step, or this one ends here and the next one is higher.
    if (here.step === next.step ? n >= here.last : here.last !== n || next.step <= here.step) throw new Error(`${n}`);
  }
});
