import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { type AppObject, appObject } from "../worker/app-object";
import { boardFor, inWords, listBoards, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { DAY, openBy, toNextHour } from "../worker/app-object/day";
import { HOLDS, erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { eraseGuest, gameCall, guestCode, guestRun, guestScores, hasGuest, removeGuests, startGuest } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { makeCode, useCode } from "../worker/app-object/move";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf, lastEvents, placesOf } from "../worker/app-object/person";
import { startRun } from "../worker/app-object/run";
import { guestMove } from "../worker/app-object/signed-in";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { runDue } from "../worker/app-object/timer";
import { publicTop, top } from "../worker/app-object/view";
import { board as boardSchema, gameRun, gameScores, madeBetween, playerId, setup } from "../worker/schemas";
import { fill } from "./agent";
import { room } from "./room";

const NOW = Date.now();
const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
const LOTS = room(1e9);
const ALL = { periods: [""] };

const app = (name: string) => appObject(env, { id: name, jurisdiction: "eu" });
const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(app(name), (object) => run(object.store, object));

/** A board that takes scores from the game itself. */
const OPEN = { key: "g", title: "Game", mode: "best", most: 1000, run_code: true, least_seconds: 5, unchecked: true } as const;
const SERVER = { key: "s", title: "Server", mode: "best" } as const;
type Sent = z.input<typeof boardSchema>;
const save = (store: Store, ...boards: Sent[]) => saveBoards(store, boards.map((one) => boardSchema.parse(one)), false, NOW) as any;
const game = (store: Store, more: Partial<Sent> = {}) => expect(save(store, { ...OPEN, ...more }, SERVER)).toMatchObject({ saved: true });

const guest = (store: Store, now = NOW) => (startGuest(store, LOTS, now) as { player: string }).player;
const run = (store: Store, id: string, now = NOW, board = "g") => (guestRun(store, id, board, LOTS, now) as { run: string }).run;
let keys = 0;
/** A whole round: a run, and its score ten seconds later. */
const round = (store: Store, id: string, score: number, now = NOW) => guestScores(store, id, { key: `k${keys++}`, scores: [{ board: "g", score, run: run(store, id, now) }] }, LOTS, now + 10_000) as any;
const server = (store: Store, player: string, score: number, now = NOW, budget = LOTS) => countEvent(store, { player, key: `k${keys++}`, at: now, scores: [{ board: "s", score }] }, budget, now) as any;

const row = (store: Store, id: string) => store.all<{ number: number; guest: number; device: number; last_day: string | null }>("SELECT number, guest, device, last_day FROM player WHERE external_id = ?", id)[0];
const players = (store: Store) => store.all("SELECT 1 FROM player").length;
const usage = (store: Store, now = NOW) =>
  store.all<{ events: number; open_calls: number; open_players: number; open_month_players: number; month_players: number; refused_json: string; rows_written: number }>(
    "SELECT * FROM usage_day WHERE day = ?",
    new Date(now).toISOString().slice(0, 10),
  )[0]!;
/** So that a test starts near a limit and never fills a real one. */
const used = (store: Store, column: "events" | "open_calls" | "open_players" | "open_saves" | "open_social" | "rows_written", n: number, now = NOW) =>
  store.all(`INSERT INTO usage_day (day, ${column}) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET ${column} = ?2`, new Date(now).toISOString().slice(0, 10), n);
const copy = (store: Store) => {
  const all: string[] = [];
  for (let next: string | null = null; ; ) {
    const piece: { lines: string[]; next: string | null } = exportPart(store, next);
    all.push(...piece.lines);
    if ((next = piece.next) === null) return all;
  }
};

describe("the mark of a board", () => {
  it("needs the limits that keep a faked score within bounds", () =>
    inside("mark-needs", (store) => {
      const wrong = (more: object) => save(store, { ...OPEN, ...more } as Sent).issues?.[0].field;
      expect(wrong({ most: null })).toBe("boards.most");
      expect(wrong({ order: "low", most: 1000 })).toBe("boards.least");
      expect(wrong({ run_code: false, least_seconds: null })).toBe("boards.run_code");
      expect(wrong({ least_seconds: null })).toBe("boards.least_seconds");
      expect(wrong({ mode: "latest" })).toBe("boards.mode");
      expect(wrong({ ties: "tiebreak" })).toBe("boards.ties");
      expect(wrong({ period: "day", prizes: [{ to: 1, currency: "c", amount: 1 }] })).toBe("boards.prizes");
      expect(listBoards(store)).toEqual([]);
      for (const more of [{}, { mode: "first" }, { mode: "total" }, { order: "low", most: null, least: 1 }]) expect(save(store, { ...OPEN, ...more } as Sent)).toMatchObject({ saved: true });
    }));

  it("stays when a save leaves it out, and cannot change once the board has entries", () =>
    inside("mark-kept", (store) => {
      game(store);
      const { unchecked: _, ...without } = OPEN;
      expect(save(store, without).boards[0].result).toBe("same");
      expect(boardFor(store, "g")!.settings.unchecked).toBe(true);
      expect(boardFor(store, "s")!.settings.unchecked).toBe(false);
      round(store, guest(store), 5);
      expect(save(store, { ...OPEN, unchecked: false })).toMatchObject({ refused: "board_in_use", fields: ["unchecked"] });
      server(store, "p", 1);
      expect(save(store, { ...SERVER, most: 10, run_code: true, least_seconds: 5, unchecked: true })).toMatchObject({ refused: "board_in_use" });
      // The words before a save say what it means.
      expect(inWords(boardFor(store, "g")!.settings)).toContain("can be faked");
      expect(inWords(boardFor(store, "s")!.settings)).not.toContain("faked");
      // True for a game without a server too: the game asks for its own run code.
      expect(inWords(boardFor(store, "g")!.settings)).toContain("a run code, requested when the player starts");
    }));
});

describe("a guest made by the game", () => {
  it("is not made while no open board takes its scores, and that costs nothing", () =>
    inside("no-board", (store) => {
      const refusedForFree = () => {
        const before = store.all("SELECT * FROM usage_day");
        expect(startGuest(store, LOTS, NOW)).toEqual({ refused: "unknown_board" });
        expect(store.all("SELECT * FROM usage_day")).toEqual(before);
      };
      save(store, SERVER);
      refusedForFree();
      game(store, { archived: true });
      refusedForFree();
      expect(players(store)).toBe(0);
    }));

  it("gets an id of ours, and counts scores on a marked board only, with a run of its own", () =>
    inside("plays", (store) => {
      game(store);
      const id = guest(store);
      expect(id).toMatch(/^open-[A-Za-z0-9_-]{22}$/);
      expect(playerId.safeParse(id).success).toBe(true);
      expect(row(store, id)).toMatchObject({ guest: 1, device: 1, last_day: null });
      expect(hasGuest(store, id)).toBe(true);

      expect(guestRun(store, id, "s", LOTS, NOW)).toEqual({ refused: "unknown_board", board: "s" });
      expect(guestRun(store, id, "nope", LOTS, NOW)).toEqual({ refused: "unknown_board", board: "nope" });
      const code = run(store, id);
      const send = (key: string, scores: { board: string; score: number; run?: string }[], now = NOW + 10_000) => guestScores(store, id, { key, scores }, LOTS, now) as any;
      expect(send("a", [{ board: "g", score: 7, run: code }, { board: "s", score: 1 }])).toEqual({ refused: "unknown_board", board: "s" });
      expect(send("a", [{ board: "g", score: 7 }]).scores[0]).toMatchObject({ result: "refused", reason: "run_missing" });
      expect(send("b", [{ board: "g", score: 1001, run: code }]).scores[0].reason).toBe("out_of_range");
      expect(send("c", [{ board: "g", score: 7, run: code }], NOW + 2000).scores[0].reason).toBe("too_fast");
      expect(send("d", [{ board: "g", score: 7, run: code }])).toEqual({ duplicate: false, scores: [{ board: "g", period: "", result: "counted" }] });
      expect(send("d", [{ board: "g", score: 9, run: code }])).toEqual({ duplicate: true });
      expect(top(store, boardFor(store, "g")!, ALL, 10).list).toMatchObject([{ player: id, score: 7 }]);

      // Its events are in no log, and its refusals are counted. An event sent twice counts once.
      expect(lastEvents(store, NOW + 10_000)).toEqual([]);
      expect(usage(store)).toMatchObject({ events: 5, open_players: 1, month_players: 1, open_month_players: 1 });
      expect(JSON.parse(usage(store).refused_json)).toEqual({ unknown_board: 3, run_missing: 1, out_of_range: 1, too_fast: 1 });
      server(store, "p", 1);
      expect(usage(store)).toMatchObject({ month_players: 2, open_month_players: 1 });
      expect(lastEvents(store, NOW)).toHaveLength(1);
    }));

  it("starts a hundred runs at once and can use only the last", () =>
    inside("hundred", (store) => {
      game(store, { mode: "total" });
      const id = guest(store);
      // A server's run for the same player is not the game's to end.
      const theirs = (startRun(store, { player: id, board: "g" }, LOTS, NOW) as { run: string }).run;
      const codes = Array.from({ length: 100 }, () => run(store, id));
      const results = codes.map((code) => (guestScores(store, id, { key: `k${keys++}`, scores: [{ board: "g", score: 1000, run: code }] }, LOTS, NOW + 10_000) as any).scores[0]);
      expect(results.filter(({ result }) => result === "counted")).toHaveLength(1);
      expect(results.at(-1).result).toBe("counted");
      expect(top(store, boardFor(store, "g")!, ALL, 10).list).toMatchObject([{ score: 1000 }]);
      expect(store.all("SELECT 1 FROM run")).toHaveLength(2);
      expect((guestScores(store, id, { key: "theirs", scores: [{ board: "g", score: 1, run: theirs }] }, LOTS, NOW + 10_000) as any).scores[0].result).toBe("counted");
      // By the index, so that a new run reads no run of another player.
      const plan = store.all<{ detail: string }>("EXPLAIN QUERY PLAN DELETE FROM run WHERE player = 1 AND board = 1 AND used = 0");
      expect(plan.map(({ detail }) => detail).join()).toContain("run_player");
    }));

  it("never comes back once it was deleted or went quiet", () =>
    inside("gone", (store) => {
      game(store);
      const [deleted, quiet] = [guest(store), guest(store)];
      round(store, quiet, 3);
      round(store, deleted, 4);
      const code = run(store, deleted);
      expect(erase(store, deleted, NOW + 20_000, LOTS, NOW + 20_000)).toMatchObject({ deleted: true });
      clean(store, NOW + 100 * DAY); // Past the 90 days of a guest.
      expect(players(store)).toBe(0);
      for (const [id, now] of [[deleted, NOW + 30_000], [quiet, NOW + 100 * DAY]] as const) {
        const before = store.all("SELECT * FROM usage_day");
        const no = { refused: "bad_player_secret" };
        expect(guestRun(store, id, "g", LOTS, now)).toEqual(no);
        expect(guestScores(store, id, { key: "late", scores: [{ board: "g", score: 4, run: code }] }, LOTS, now)).toEqual(no);
        expect(guestCode(store, id, LOTS, now)).toEqual(no);
        expect(hasGuest(store, id)).toBe(false);
        expect(store.all("SELECT * FROM usage_day")).toEqual(before); // Not even a row of the counts.
      }
      expect(players(store)).toBe(0);
      // The server may name the id again, later. That is a player of the server, which the old secret does not open.
      server(store, deleted, 1, NOW + DAY);
      expect(row(store, deleted)).toMatchObject({ device: 0 });
      expect(guestRun(store, deleted, "g", LOTS, NOW + DAY)).toEqual({ refused: "bad_player_secret" });
    }));

  it("is in no table after a deletion, with an entry, a run that was not used and a move code", () =>
    inside("traces", (store) => {
      game(store);
      const id = guest(store);
      round(store, id, 7);
      run(store, id);
      guestCode(store, id, LOTS, NOW);
      /** The tables that hold a row, and everything in them as text. */
      const filled = () =>
        store
          .all<{ name: string }>("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'")
          .map(({ name }) => [name, store.all(`SELECT * FROM ${name}`)] as const)
          .filter(([, rows]) => rows.length)
          .sort(([a], [b]) => a.localeCompare(b));
      expect(filled().map(([name]) => name)).toEqual(expect.arrayContaining(["entry", "move_code", "player", "run", "tally"]));
      expect(eraseGuest(store, id, LOTS, NOW)).toMatchObject({ deleted: true });
      // What is left counts, or keeps them away: the hash on the deleted list, and no id.
      expect(filled().map(([name]) => name)).toEqual(["board", "deleted", "meta", "usage_day"]);
      expect(JSON.stringify(filled())).not.toContain(id);
      expect(eraseGuest(store, id, LOTS, NOW)).toEqual({ refused: "bad_player_secret" });
    }));

  it("is never deleted by the game when the server made the player", () =>
    inside("not-mine", (store) => {
      game(store);
      server(store, "p", 1);
      expect(eraseGuest(store, "p", LOTS, NOW)).toEqual({ refused: "bad_player_secret" });
      expect(players(store)).toBe(1);
    }));

  it("goes after 2 days when it has no entry", () =>
    inside("empty", (store) => {
      game(store);
      const [empty, playing, claimed, refused] = [guest(store), guest(store), guest(store), guest(store)];
      round(store, playing, 3);
      server(store, "p", 1);
      store.all("UPDATE player SET guest = 1 WHERE external_id = 'p'");
      countEvent(store, { player: claimed, key: "c", at: NOW, guest: false, scores: [] }, LOTS, NOW);
      store.all("DELETE FROM entry WHERE player IN (SELECT number FROM player WHERE external_id = 'p')");
      guestScores(store, refused, { key: "r", scores: [{ board: "g", score: 3 }] }, LOTS, NOW);
      const left = () => [empty, playing, claimed, "p", refused].map((id) => !!row(store, id));
      clean(store, NOW + 2 * DAY);
      expect(left()).toEqual([true, true, true, true, true]);
      clean(store, NOW + 3 * DAY);
      // Not one with an entry, not one that the server says is no guest, and not a guest of the server.
      expect(left()).toEqual([false, true, true, true, false]);
    }));

  it("stays longer when it has something else than an entry, whichever table it is in", () =>
    inside("holds", (store) => {
      game(store);
      // What somebody left behind goes with its room kind, and this game has none.
      const holds = HOLDS.filter((table) => table !== "stand_in").map((table) => ({ table, id: guest(store) }));
      const empty = guest(store);
      for (const { table, id } of holds) fill(store, table, row(store, id)!.number);
      clean(store, NOW + 3 * DAY);
      expect(holds.filter(({ id }) => !row(store, id))).toEqual([]);
      expect(row(store, empty)).toBeUndefined();
      // The days of a quiet guest still end.
      clean(store, NOW + 92 * DAY);
      expect(players(store)).toBe(0);
    }));

  it("stays when it has only a place in a league", () =>
    inside("league-only", (store) => {
      game(store);
      saveSetup(store, setup.parse({ leagues: [{ key: "weekly", title: "Weekly", on: "go", tiers: ["One"] }] }), NOW);
      const [plays, empty] = [guest(store), guest(store)];
      countEvent(store, { player: plays, key: "go", at: NOW, scores: [], actions: [{ name: "go", amount: 1 }] }, LOTS, NOW);
      clean(store, NOW + 4 * DAY);
      expect([plays, empty].map((id) => !!row(store, id))).toEqual([true, false]);
    }));

  it("moves by a code, which opens no player of the server", () =>
    inside("move", (store) => {
      game(store);
      const id = guest(store);
      const mine = guestCode(store, id, LOTS, NOW) as { code: string; expires_at: string };
      expect(mine.expires_at).toBe(new Date(NOW + 600_000).toISOString());
      expect(guestMove(store, mine, LOTS, NOW)).toEqual({ player: id, ended: 0 });
      expect(guestMove(store, mine, LOTS, NOW)).toEqual({ refused: "wrong_move_code" });
      server(store, "p", 1);
      const theirs = (makeCode(store, "p", "move", LOTS, NOW) as { code: string }).code;
      expect(guestMove(store, { code: theirs }, LOTS, NOW)).toEqual({ refused: "wrong_move_code" });
      expect(useCode(store, theirs, room(1e9), NOW)).toEqual({ player: "p" }); // It was not used up.
      expect(JSON.parse(usage(store).refused_json)).toEqual({ wrong_move_code: 2 });
    }));
});

describe("the brakes", () => {
  const BUDGET = 900; // 21,000 rows of it are for strangers: 8,400 for calls, 4,200 for saves, and room for 525 new players.

  it("opens the share over the day: a quarter at midnight, all of it from 23:00", () => {
    expect([0, 1, 12, 22, 23].map((hour) => openBy(400, MIDNIGHT + hour * 3_600_000))).toEqual([100, 113, 256, 386, 400]);
    expect(toNextHour(MIDNIGHT)).toBe(3600);
    expect(toNextHour(MIDNIGHT + 3_599_001)).toBe(1);
  });

  it("stops the games at their share, and the server's events still count", () =>
    inside("share", (store) => {
      game(store);
      const noon = MIDNIGHT + 12 * 3_600_000;
      const id = guest(store, noon);
      const first = run(store, id, noon);
      used(store, "open_calls", openBy(8400, noon) - 1, noon);
      const second = guestRun(store, id, "g", room(BUDGET), noon) as { run: string };
      expect(second.run).toBeTruthy();
      expect(guestRun(store, id, "g", room(BUDGET), noon)).toEqual({ refused: "games_share_used" });
      // Only the first refusal of the day is written.
      const rows = () => usage(store, noon).rows_written;
      const written = rows();
      for (let i = 0; i < 20; i++) {
        expect(guestScores(store, id, { key: "k", scores: [{ board: "g", score: 1, run: second.run }] }, room(BUDGET), noon + 10_000)).toEqual({ refused: "games_share_used" });
        expect(guestCode(store, id, room(BUDGET), noon)).toEqual({ refused: "games_share_used" });
        expect(guestMove(store, { code: "NOPENOPE" }, room(BUDGET), noon)).toEqual({ refused: "wrong_move_code" }); // It writes nothing, so it needs no share.
        expect(startGuest(store, room(BUDGET), noon)).toEqual({ refused: "games_share_used" });
      }
      expect(rows()).toBe(written);
      expect(players(store)).toBe(1);
      expect(server(store, "p", 1, noon, room(BUDGET)).scores[0].result).toBe("counted");
      // An hour later there is room again, with the same key and run.
      expect((guestScores(store, id, { key: "k", scores: [{ board: "g", score: 1, run: second.run }] }, room(BUDGET), noon + 3_600_000) as any).scores[0].result).toBe("counted");
      expect(first).not.toBe(second.run);
    }));

  it("counts each kind of call apart, so that a flood of one stops no other", () =>
    inside("kinds", (store) => {
      const noon = MIDNIGHT + 12 * 3_600_000;
      const call = (kind?: "open_calls" | "open_saves" | "open_social", budget = BUDGET) => gameCall(store, room(budget), noon, () => (store.all("UPDATE meta SET wakes = 0"), "done"), kind); // One row, and the line of the day.
      used(store, "open_calls", 8400, noon);
      expect([call(), call("open_saves"), call("open_social")]).toEqual([{ refused: "games_share_used" }, "done", "done"]);
      expect(usage(store, noon)).toMatchObject({ events: 0, open_calls: 8400, open_saves: 2, open_social: 2 });
      used(store, "open_calls", 0, noon);
      const open = openBy(4200, noon);
      used(store, "open_saves", open, noon);
      expect([call(), call("open_saves"), call("open_social")]).toEqual(["done", { refused: "saves_share_used" }, "done"]);
      // They are in the copy, and a restore gives nobody their share again.
      const lines = copy(store);
      expect(lines.find((line) => line.startsWith('{"usage"'))).toContain(`"open_saves":${open},"open_social":4,`);
      used(store, "open_saves", 5, noon);
      restorePart(store, lines, noon);
      expect(usage(store, noon)).toMatchObject({ open_calls: 2, open_saves: open, open_social: 4 });
      // The rows of the day stand above all of them.
      used(store, "rows_written", BUDGET * 30, noon);
      expect([call(), call("open_saves"), call("open_social")]).toMatchObject(Array(3).fill({ refused: "over_budget" }));
    }));

  it("gives new players a share of their own, and known players go on", () =>
    inside("new-share", (store) => {
      game(store);
      const id = guest(store, MIDNIGHT);
      used(store, "open_players", Math.ceil(openBy(2100, MIDNIGHT) / 4) - 1, MIDNIGHT); // Each writes 4 rows.
      expect(startGuest(store, room(BUDGET), MIDNIGHT)).toHaveProperty("player");
      expect(startGuest(store, room(BUDGET), MIDNIGHT)).toEqual({ refused: "no_new_players" });
      const written = usage(store, MIDNIGHT).rows_written;
      expect(startGuest(store, room(BUDGET), MIDNIGHT)).toEqual({ refused: "no_new_players" });
      expect(usage(store, MIDNIGHT).rows_written).toBe(written);
      expect(players(store)).toBe(2);
      expect(guestRun(store, id, "g", room(BUDGET), MIDNIGHT)).toHaveProperty("run");
      expect(startGuest(store, room(BUDGET), MIDNIGHT + 3_600_000)).toHaveProperty("player");
    }));

  it("keeps the budget of the day as the outer brake", () =>
    inside("outer", (store) => {
      game(store);
      const id = guest(store);
      used(store, "rows_written", BUDGET * 30);
      for (const said of [startGuest(store, room(BUDGET), NOW), guestRun(store, id, "g", room(BUDGET), NOW), guestScores(store, id, { key: "k", scores: [] }, room(BUDGET), NOW), guestCode(store, id, room(BUDGET), NOW)]) {
        expect(said).toMatchObject({ refused: "over_budget" });
      }
    }));

  it("removes the guests of a stretch of time, a part in each call, and counts them first", () =>
    inside("attack", (store) => {
      game(store);
      const early = guest(store, NOW - DAY);
      const made = Array.from({ length: 60 }, () => guest(store));
      round(store, made[0]!, 1000);
      const late = guest(store, NOW + DAY);
      server(store, "p", 1);
      countEvent(store, { player: made[1]!, key: "claimed", at: NOW, guest: false, scores: [] }, LOTS, NOW);
      const span = { from: NOW - 1000, to: NOW + 1000 };
      expect(removeGuests(store, { ...span, check: true }, NOW)).toEqual({ count: 59 });
      expect(players(store)).toBe(63);
      const first = removeGuests(store, { ...span, check: false }, NOW) as { removed: number; more: boolean; deleted: string[]; at: number };
      expect(first).toMatchObject({ removed: 50, more: true, at: NOW });
      expect(removeGuests(store, { ...span, check: false }, NOW)).toMatchObject({ removed: 9, more: false });
      expect([early, late, made[1]!, "p"].every((id) => row(store, id))).toBe(true);
      expect(players(store)).toBe(4);
      expect(top(store, boardFor(store, "g")!, ALL, 10).of).toBe(0);
      // On the deleted list, as one deletion is, so that a restore brings none back.
      expect(first.deleted).toContain(store.hash(made[0]!));
      expect(store.all("SELECT 1 FROM deleted")).toHaveLength(59);
      expect(madeBetween.safeParse({ from: "2026-01-02T00:00:00Z", to: "2026-01-01T00:00:00Z", check: true }).success).toBe(false);
    }));

  it("takes nothing else of a game", () => {
    const fits = (sent: object) => gameScores.safeParse(sent).success;
    const one = { board: "g", score: 1, run: "r" };
    expect(fits({ scores: [one, one, one] })).toBe(true);
    expect(fits({ scores: [one, one, one, one] })).toBe(false);
    expect(fits({ scores: [] })).toBe(false);
    for (const more of ["player", "occurred_at", "look", "name", "show", "segment", "guest", "actions"]) expect(fits({ scores: [one], [more]: 1 }), more).toBe(false);
    expect(fits({ utc_offset: 60 })).toBe(false);
    for (const more of ["tiebreak", "version", "period", "show"]) expect(fits({ scores: [{ ...one, [more]: 1 }] }), more).toBe(false);
    expect(gameRun.safeParse({ board: "g", player: "p" }).success).toBe(false);
  });
});

describe("what is shown and kept", () => {
  it("says on every read of a marked board that it is not checked, and nothing on another", async () => {
    const object = app("shown");
    await inside("shown", (store) => {
      game(store, { public: true, buckets: true });
      save(store, { ...SERVER, public: true, buckets: true });
      round(store, guest(store), 5);
      server(store, "p", 1);
    });
    for (const [board, marked] of [["g", true], ["s", false]] as const) {
      const answers = [
        await object.view(board, {}, "p"),
        await object.top(board, {}, 10),
        await object.among(board, {}, ["p"]),
        await object.buckets(board, {}),
        await object.publicTop(board, {}, 10),
        await object.publicView(board, {}),
        await object.publicBuckets(board, {}),
        await object.publicEmbed(board, {}, 10),
      ];
      for (const answer of answers) expect((answer as { unchecked?: boolean }).unchecked, board).toBe(marked ? true : undefined);
      if (!marked) expect(JSON.stringify(answers)).not.toContain("unchecked");
    }
    expect(await object.card("g", {}, "p")).toEqual({ refused: "no_card", board: "g" });
    expect(await object.card("s", {}, "p")).toMatchObject({ score: 1 });
    await inside("shown", (store) => {
      const id = publicTop(store, boardFor(store, "g")!, ALL, 10);
      expect(JSON.stringify(id)).not.toContain("open-");
      const [{ external_id }] = store.all<{ external_id: string }>("SELECT external_id FROM player WHERE device = 1") as [{ external_id: string }];
      expect(placesOf(store, external_id, NOW)!.entries[0]).toMatchObject({ unchecked: true });
      expect(placesOf(store, "p", NOW)!.entries[0]).not.toHaveProperty("unchecked");
      // The developer's page says who was made by the game, and does not guess it from the form of the id.
      expect(placesOf(store, external_id)).toMatchObject({ made_by_game: true });
      expect(placesOf(store, "p")).not.toHaveProperty("made_by_game");
    });
  });

  it("says it in the webhook of a closed period", () =>
    inside("hook", (store) => {
      game(store, { period: "day" });
      save(store, { ...SERVER, period: "day" });
      store.change(NOW, () => saveEndpoint(store, { url: "https://game.example/hooks", events: ["period.closed"], off: false }));
      round(store, guest(store), 5);
      server(store, "p", 1);
      store.change(NOW + 2 * DAY, () => runDue(store, NOW + 2 * DAY));
      const sent = store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data ?? JSON.parse(body));
      expect(sent).toHaveLength(2);
      expect(sent.find(({ board }) => board === "g")).toMatchObject({ unchecked: true });
      expect(sent.find(({ board }) => board === "s")).not.toHaveProperty("unchecked");
    }));

  it("is in the export, the person's copy and a restore, after which the secret works again", async () => {
    const lines = await inside("from", (store) => {
      game(store);
      const id = guest(store);
      round(store, id, 5);
      server(store, "p", 1);
      expect(copyOf(store, id)).toMatchObject({ made_by_game: true, guest: true, entries: [{ board: "g", score: 5 }], runs: [{ board: "g", used: true }] });
      guestRun(store, id, "g", LOTS, NOW + 1); // Later, so that the two runs have an order.
      guestCode(store, id, LOTS, NOW);
      expect(copyOf(store, id)).toMatchObject({ move_codes: [{ kind: "move" }], runs: [{ used: true }, { used: false }] });
      expect(copyOf(store, "p")).not.toHaveProperty("made_by_game");
      return { id, all: copy(store) };
    });
    expect(lines.all.filter((line) => line.includes("made_by_game"))).toHaveLength(1);
    expect(lines.all.find((line) => line.startsWith('{"usage"'))).toContain('"open_players":1');
    await inside("to", (store) => {
      restorePart(store, lines.all, NOW);
      expect(row(store, lines.id)).toMatchObject({ device: 1, guest: 1 });
      expect(row(store, "p")).toMatchObject({ device: 0 });
      expect(usage(store)).toMatchObject({ open_players: 1, open_month_players: 1 });
      expect(boardFor(store, "g")!.settings.unchecked).toBe(true);
      expect(round(store, lines.id, 8, NOW + 20_000).scores[0].result).toBe("counted");
    });
    // An app without games has usage lines as before.
    const plain = await inside("plain", (store) => {
      save(store, SERVER);
      server(store, "p", 1);
      return copy(store);
    });
    expect(plain.join()).not.toContain("open_");
  });

  it("keeps the account's own mark in a merge, and ends the guest's secret", () =>
    inside("merge", (store) => {
      game(store);
      const id = guest(store);
      round(store, id, 5);
      server(store, "account", 1);
      expect(mergePlayers(store, "account", { guest: id, add: false }, "m", LOTS, NOW)).toMatchObject({ duplicate: false });
      expect(row(store, "account")).toMatchObject({ device: 0 });
      expect(top(store, boardFor(store, "g")!, ALL, 10).list).toMatchObject([{ player: "account", score: 5 }]);
      expect(guestRun(store, id, "g", LOTS, NOW)).toEqual({ refused: "bad_player_secret" });
      expect(guestRun(store, "account", "g", LOTS, NOW)).toEqual({ refused: "bad_player_secret" });
    }));

  it("is reached through the object", async () => {
    const object = app("object");
    await object.saveBoards([boardSchema.parse(OPEN)], false, room(1e9));
    const { player } = (await object.startGuest(LOTS)) as { player: string };
    const { run: code } = (await object.guestRun(player, "g", LOTS)) as { run: string };
    expect(await object.guestScores(player, { key: "k", scores: [{ board: "g", score: 2, run: code }] }, LOTS)).toMatchObject({ scores: [{ reason: "too_fast" }] });
    const moved = (await object.guestCode(player, LOTS)) as { code: string };
    expect(await object.guestMove(moved, LOTS)).toEqual({ player, ended: 0 });
    expect(await object.hasGuest(player)).toBe(true);
    expect(await object.removeGuests({ from: 0, to: Date.now() + 1000, check: true })).toEqual({ count: 1 });
  });
});
