import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import { saveBoards } from "../worker/app-object/board";
import { setTotal } from "../worker/app-object/counter";
import { addPoints } from "../worker/app-object/currency";
import { erase, remove } from "../worker/app-object/erase";
import { importEntries } from "../worker/app-object/import";
import { dayOfLog } from "../worker/app-object/log";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, eventsForFile, lastEvent, lastEvents, newestPlayers, playersOfToday } from "../worker/app-object/person";
import { replay } from "../worker/app-object/replay";
import { type GameEvent, countEvent, countLook } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { type Store, DAY } from "../worker/app-object/store";
import { joinTeam, saveTeam } from "../worker/app-object/team";
import { CALLS, callDid, callWanted } from "../worker/call-words";
import type { EventLine } from "../worker/contract";
import { eventLines } from "../worker/csv";
import { NOTHING_HERE, REASONS, type Reason, statusOf } from "../worker/reasons";
import { board, importBatch, setup } from "../worker/schemas";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const SETUP = {
  names: true,
  teams: { size: 5 },
  currencies: [{ key: "gems", title: "Gems" }],
  counters: [{ key: "all", title: "All", for: "everyone" as const }],
  boards: [{ key: "best", title: "Best", mode: "best" as const }, { key: "shut", title: "Shut", mode: "best" as const, archived: true }],
};
const inside = (name: string, run: (store: Store) => void) =>
  runInDurableObject(appObject(env, { id: `log-${name}`, jurisdiction: "eu" }), ({ store }) => {
    const { boards, ...rest } = SETUP;
    saveBoards(store, boards.map((one) => board.parse(one)), false, NOW);
    expect(saveSetup(store, setup.parse(rest), NOW)).toMatchObject({ saved: true });
    run(store);
  });
let keys = 0;
const play = (store: Store, player: string, more: Partial<GameEvent> = {}, now = NOW) => countEvent(store, { player, key: `k${keys++}`, at: now, scores: [{ board: "best", score: 5 }], ...more }, LOTS, now);
const look = (store: Store, player: string, now = NOW) => countLook(store, player, { avatar: 1 }, now, LOTS, now);
const all = (store: Store, now = NOW) => lastEvents(store, now);
const day = (store: Store, now = NOW) => dayOfLog(store, all(store, now), now);
/** Without what every line has. */
const short = (lines: EventLine[]) => lines.map(({ player, call, n, refused, gone }) => ({ player, ...(call && { call }), ...(n && { n }), ...(refused && { refused }), ...(gone && { gone }) }));

describe("a line for each number", () => {
  it("has one for a look, a merge, a call for a team, points, a counter and an import", () =>
    inside("calls", (store) => {
      play(store, "ann");
      store.all("INSERT INTO player (number, external_id, handle, created, guest) VALUES (50, 'guest', 'h50', ?, 1)", NOW);
      expect(look(store, "ann")).toMatchObject({ ok: true });
      expect(mergePlayers(store, "ann", { guest: "guest", add: false }, "m", LOTS, NOW)).toMatchObject({ duplicate: false });
      expect(saveTeam(store, "blue", undefined, LOTS, NOW)).toMatchObject({ result: "created" });
      expect(joinTeam(store, "blue", "ann", undefined, LOTS, NOW)).toMatchObject({ team: "blue" });
      expect(addPoints(store, "ann", { currency: "gems", amount: 5 } as never, "p1", LOTS, NOW)).toMatchObject({ duplicate: false });
      expect(addPoints(store, "ann", { currency: "gems", amount: -2 } as never, "p2", LOTS, NOW)).toMatchObject({ duplicate: false });
      addPoints(store, "ann", { currency: "gems", amount: -2 } as never, "p2", LOTS, NOW); // The same again counts nothing.
      setTotal(store, { counter: "all", set: 3 }, LOTS, NOW);
      const entries = [1, 2, 3].map((score) => ({ player: "bob", occurred_at: "2026-01-01T00:00:00Z", score }));
      expect(importEntries(store, importBatch.parse({ board: "best", entries }), LOTS, NOW)).toMatchObject({ counted: 3 });
      expect(short(all(store)).reverse()).toEqual([
        { player: "ann" },
        { player: "ann", call: "look" },
        { player: "ann", call: "merge" },
        { player: null, call: "team" },
        { player: "ann", call: "join_team" },
        { player: "ann", call: "points" },
        { player: "ann", call: "spend" },
        { player: null, call: "total" },
        { player: null, call: "import_results", n: 3 },
      ]);
      expect(day(store)).toEqual({ day: "2026-12-23", players: 1, events: { n: 11, listed: 11, why: [] }, refused: [] });
      // The file has them too, each with what it counts as.
      const file = eventLines(eventsForFile(store, NOW));
      expect(file).toContain(",,,,call,import_results,,,,,,3,\n");
      expect(file).toContain(",,,ann,call,look,,,,,,1,\n");
    }));

  it("lets no number of looks push out a score, and says that older lines are gone", () =>
    inside("flood", (store) => {
      play(store, "ann");
      play(store, "ann", { scores: [{ board: "nope", score: 1 }] });
      for (let i = 0; i < 300; i++) look(store, "bob", NOW + i);
      const lines = all(store, NOW + 300);
      expect(lines.filter(({ call }) => call)).toHaveLength(100);
      expect(short(lines.filter(({ call }) => !call))).toEqual([{ player: null, refused: "unknown_board" }, { player: "ann" }]);
      expect(day(store, NOW + 300)).toMatchObject({ events: { n: 302, listed: 102, why: ["full"] }, refused: [{ reason: "unknown_board", n: 1, listed: 1, why: [] }] });
    }));

  it("lists a refused call with its reason and without its player, and a refused name of an event that counted", () =>
    inside("refused", (store) => {
      play(store, "ann", { name: "a@b.example" });
      addPoints(store, "ann", { currency: "gems", amount: -9 } as never, "p", LOTS, NOW);
      const batch = importBatch.parse({ board: "nope", entries: Array.from({ length: 40 }, () => ({ player: "bob", occurred_at: "2026-01-01T00:00:00Z", score: 1 })) });
      expect(importEntries(store, batch, LOTS, NOW)).toMatchObject({ refused: "unknown_board" });
      const [load, spend, named] = all(store);
      expect(load).toMatchObject({ call: "import_results", refused: "unknown_board", player: null });
      expect(load!.n).toBeUndefined(); // A refused one counts as one.
      expect(spend).toMatchObject({ call: "spend", refused: expect.any(String), player: null });
      expect(named).toMatchObject({ player: "ann", refused: null, name_refused: expect.any(String), scores: [{ result: "counted" }] });
      expect(JSON.stringify(store.all("SELECT * FROM event_log"))).not.toContain("a@b");
      const said = day(store);
      expect(said.events).toEqual({ n: 3, listed: 3, why: [] });
      expect(said.refused).toHaveLength(3);
      for (const one of said.refused) expect(one, one.reason).toMatchObject({ n: 1, listed: 1, why: [] });
      expect(eventLines(eventsForFile(store, NOW))).toContain(`,ann,name,,,refused,${named!.name_refused},,,,\n`);
    }));

  it("counts and lists nothing for an answer that there is nothing here", () =>
    inside("nothing", (store) => {
      saveTeam(store, "blue", undefined, LOTS, NOW);
      const before = [day(store), all(store)];
      expect(joinTeam(store, "blue", "nobody", undefined, LOTS, NOW)).toEqual({ refused: "no_player" });
      expect(joinTeam(store, "red", "nobody", undefined, LOTS, NOW)).toEqual({ refused: "no_team" });
      expect(addPoints(store, "nobody", { currency: "gems", amount: 5 } as never, "p", LOTS, NOW)).toEqual({ refused: "no_player" });
      expect([day(store), all(store)]).toEqual(before);
    }));

  it("says why a refusal has no line: a limit writes none", () =>
    inside("limit", (store) => {
      play(store, "ann");
      expect(countLook(store, "ann", { avatar: 2 }, NOW, room(0), NOW)).toMatchObject({ refused: "over_budget" });
      expect(day(store)).toMatchObject({ events: { n: 1, listed: 1 }, refused: [{ reason: "over_budget", n: 1, listed: 0, why: ["limit"] }] });
    }));
});

describe("a player who goes", () => {
  it("leaves as many lines as events, and nothing of the player", () =>
    inside("gone", (store) => {
      play(store, "goes", { scores: [{ board: "best", score: 77 }, { board: "shut", score: 88 }], actions: [{ name: "danced", amount: 9 }], segment: "PT" });
      play(store, "goes", { name: "a@b.example" });
      look(store, "goes");
      play(store, "stays");
      const before = day(store);
      expect(erase(store, "goes", NOW + 1, LOTS, NOW + 1)).toMatchObject({ deleted: true });
      const lines = all(store, NOW + 1);
      expect(short(lines)).toEqual([{ player: null, call: "delete" }, { player: "stays" }, { player: null, call: "look", gone: true }, { player: null, gone: true }, { player: null, gone: true }]);
      // Only what was refused of it stays, so that the refusals of the day still have their line.
      expect(lines.at(-1)).toMatchObject({ actions: [], scores: [{ board: "shut", period: "", result: "refused", reason: "archived" }] });
      expect(JSON.stringify(store.all("SELECT event_json, result FROM event_log WHERE event_json ->> '$.player' IS NOT 'stays'"))).not.toMatch(/goes|danced|77|88|PT|counted|\bk\d/);
      expect(day(store, NOW + 1)).toEqual({ ...before, events: { n: 5, listed: 5, why: [] } });
      expect(copyOf(store, "goes")).toBeNull();
      const file = eventLines(eventsForFile(store, NOW + 1));
      expect(file).toContain(",,,,deleted,,,,,,,,\n");
      expect(file).toContain(",,,,board,shut,,refused,archived,,,,\n");
      // The app still knows when its last event came, also when only lines of deleted players are left.
      remove(store, [{ number: store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'stays'")[0]!.number, id: "stays" }]);
      expect(lastEvent(store, NOW + 1)).toBe("2026-12-23T12:00:00.000Z");
    }));

  it("leaves a call a call, so a look is still no event and a full list still says so", () =>
    inside("gone-look", (store) => {
      for (let i = 0; i < 120; i++) look(store, i % 9 ? "stays" : "goes", NOW + i);
      expect(day(store, NOW + 120).events).toEqual({ n: 120, listed: 100, why: ["full"] });
      erase(store, "goes", NOW + 120, LOTS, NOW + 120);
      expect(day(store, NOW + 120).events).toEqual({ n: 121, listed: 100, why: ["full"] });
      expect(lastEvent(store, NOW + 120)).toBeNull();
    }));

  it("moves the lines of a guest to the player", () =>
    inside("merged", (store) => {
      play(store, "guest");
      store.all("UPDATE player SET guest = 1");
      play(store, "ann");
      mergePlayers(store, "ann", { guest: "guest", add: false }, "m", LOTS, NOW);
      expect(short(all(store))).toEqual([{ player: "ann", call: "merge" }, { player: "ann" }, { player: "ann" }]);
      expect(copyOf(store, "ann")!.events).toHaveLength(3);
    }));
});

it("takes a look for no event: not as the last one, and not in a replay", () =>
  inside("look", (store) => {
    look(store, "ann");
    expect(lastEvent(store, NOW)).toBeNull();
    play(store, "ann", { actions: [{ name: "go", amount: 1 }], scores: undefined });
    play(store, "goes", { actions: [{ name: "go", amount: 1 }], scores: undefined });
    for (let i = 0; i < 100; i++) look(store, "ann", NOW + i);
    expect(lastEvent(store, NOW + 100)).toBe("2026-12-23T12:00:00.000Z");
    const events = () => replay(store, setup.parse({ check: true }), LOTS, NOW + 100);
    const before = JSON.stringify(events());
    erase(store, "goes", NOW + 100, LOTS, NOW + 100);
    expect(before).toMatch(/"events":2\b/);
    expect(JSON.stringify(events())).toMatch(/"events":1\b/);
  }));

it("says that a restore emptied the list on that day only", () =>
  inside("restored", (store) => {
    play(store, "ann", { scores: [{ board: "nope", score: 1 }] });
    play(store, "ann");
    store.all("DELETE FROM event_log");
    store.logged = undefined;
    expect(dayOfLog(store, all(store), NOW, "2026-12-23")).toMatchObject({ events: { n: 2, listed: 0, why: ["restored"] }, refused: [{ reason: "unknown_board", n: 1, listed: 0, why: ["restored", "early"] }] });
    expect(dayOfLog(store, all(store), NOW, "2026-12-22").events.why).toEqual(["unsure"]);
  }));

describe("who played today", () => {
  it("lists them, newest first, a page at a time, and nobody who was only imported or came yesterday", () =>
    inside("today", (store) => {
      play(store, "old", {}, NOW - DAY);
      for (const player of ["a", "b", "c"]) play(store, player);
      importEntries(store, importBatch.parse({ board: "best", entries: [{ player: "loaded", occurred_at: "2026-01-01T00:00:00Z", score: 1 }] }), LOTS, NOW);
      const first = playersOfToday(store, 2, NOW);
      expect(first).toMatchObject({ day: { day: "2026-12-23", players: 3 }, players: [{ player: "c" }, { player: "b" }], next: expect.any(String) });
      const second = playersOfToday(store, 2, NOW, Number(first.next));
      expect(second).toMatchObject({ players: [{ player: "a" }], next: null });
      expect(second).not.toHaveProperty("day");
      // Somebody who came long ago is there too.
      play(store, "old");
      expect(playersOfToday(store, 9, NOW).players.map(({ player }) => player)).toEqual(["c", "b", "a", "old"]);
      expect(playersOfToday(store, 9, NOW).players).toEqual(newestPlayers(store, 9, NOW).players.filter(({ player }) => player !== "loaded"));
      // The day has counted who was deleted since, and the list can't have them.
      erase(store, "b", NOW, LOTS, NOW);
      expect(playersOfToday(store, 9, NOW)).toMatchObject({ day: { players: 4 }, players: [{ player: "c" }, { player: "a" }, { player: "old" }] });
    }));
});

it("has a sentence for each call, and says how many an import had", () => {
  for (const call of Object.keys(CALLS) as (keyof typeof CALLS)[]) expect(`${callDid(call, 2)} ${callWanted(call)}`, call).not.toMatch(/[{}]/);
  expect([callDid("import_results", 1500), callDid("import_players"), callDid("look")]).toEqual(["imported 1,500 results", "imported the progress of 1 player", "set a player's look, name, platform or sign-in, or said they opened the game"]);
});

it("has decided for each 404 whether it is a refusal", () => {
  const found = (Object.keys(REASONS) as Reason[]).filter((reason) => statusOf(reason) === 404 && !NOTHING_HERE.has(reason));
  expect([...NOTHING_HERE].filter((reason) => statusOf(reason) !== 404)).toEqual([]);
  const setup = ["unknown_board", "unknown_league", "unknown_segment", "unknown_item", "unknown_gift_codes", "unknown_group", "unknown_room_kind", "unknown_module_room_kind", "unknown_ladder", "unknown_steam_app"];
  const lost = ["unknown_creation", "unknown_match"];
  const typed = ["wrong_friend_code", "wrong_link_code", "wrong_move_code", "wrong_passkey", "wrong_invite_code", "wrong_gift_code", "wrong_room_code"];
  // No app ever counts one of these.
  const worker = ["page_off", "not_found", "no_app", "no_workspace", "no_key", "no_copy_key", "no_agent", "no_member", "no_offer", "no_person", "no_picture", "no_backup", "no_desk_offer", "no_error", "studio_gone", "no_public_key", "no_signing_key", "no_listing", "no_profile"];
  expect(found.sort()).toEqual([...setup, ...lost, ...typed, ...worker].sort());
});
