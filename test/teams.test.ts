import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { boardFor } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { hidePlayer } from "../worker/app-object/hidden";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, placesOf, removeEntry } from "../worker/app-object/person";
import { reportName, reportedNames } from "../worker/app-object/player";
import { readProgress } from "../worker/app-object/progress";
import { type SentEvent, countEvent, countLook } from "../worker/app-object/score";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { type Whose, decideTeamName, deleteTeam, joinTeam, leaveTeam, listTeams, readTeam, saveTeam, teamsTop } from "../worker/app-object/team";
import { type Actor, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { pick } from "../worker/frame";
import { checkName } from "../worker/player-name";
import { setup as setupSchema } from "../worker/schemas";
import { liveApp, madeStudio } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2035-05-16T12:00:00Z"); // A Wednesday, far ahead of the real alarm.
const LOTS = room(1e9);
const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

type Sent = z.input<typeof setupSchema>;
const save = (store: Store, sent: Sent, now = NOW) => saveSetup(store, setupSchema.parse(sent), now) as any;
const BOARDS = [
  { key: "sum", title: "Sum", mode: "total", teams: true, public: true },
  { key: "top", title: "Top", mode: "best", teams: true, public: true },
  { key: "fast", title: "Fast", mode: "best", order: "low", teams: true },
  { key: "daily", title: "Daily", mode: "total", period: "day", teams: true },
  { key: "plain", title: "Plain", mode: "best" },
] satisfies Sent["boards"];
const game = (store: Store, more: Sent = {}) => expect(save(store, { teams: { size: 3 }, names: true, boards: BOARDS, ...more })).toMatchObject({ saved: true });

let keys = 0;
type More = Partial<SentEvent> & { now?: number };
const send = (store: Store, player: string, scores: Record<string, number>, more: More = {}) => {
  const { now = NOW, ...event } = more;
  const list = Object.entries(scores).map(([board, score]) => ({ board, score }));
  return countEvent(store, { player, key: `k${keys++}`, at: now, ...(list.length && { scores: list }), ...event }, LOTS, now) as any;
};
const put = (store: Store, team: string, name?: string | null, now = NOW) => saveTeam(store, team, name, LOTS, now) as any;
const join = (store: Store, team: string, player: string, role?: "leader" | "member", now = NOW) => joinTeam(store, team, player, role, LOTS, now) as any;
/** A team with these members, who are made first. */
const make = (store: Store, team: string, ...players: string[]) => {
  put(store, team);
  for (const player of players) {
    if (!store.all("SELECT 1 FROM player WHERE external_id = ?", player).length) countLook(store, player, { a: 1 }, NOW, LOTS, NOW);
    expect(join(store, team, player)).toMatchObject({ team, player });
  }
};
const list = (store: Store, board: string, { period = "", open = false, limit = 100, whose }: { period?: string; open?: boolean; limit?: number; whose?: Whose } = {}) =>
  teamsTop(store, boardFor(store, board)!, [period], limit, undefined, open, whose) as any;
/** The scores of a board, by team. */
const scores = (store: Store, board: string, period = "") => Object.fromEntries(list(store, board, { period }).list.map((line: any) => [line.team, line.score]));
const TABLES = ["team", "team_member", "team_part", "team_score", "team_goal"];
const rows = (store: Store) => Object.fromEntries(TABLES.map((table) => [table, store.all(`SELECT * FROM ${table}`)]));

/** Each team's score is what the parts of the players who are not hidden from everyone say. */
const adds = (store: Store) =>
  expect(store.all("SELECT team, board, period, score FROM team_score ORDER BY team, board, period")).toEqual(
    store.all(
      `SELECT team, board, period, iif(settings_json ->> '$.mode' = 'total', sum(score), max(score)) AS score FROM team_part JOIN board ON board.id = team_part.board GROUP BY team, board, period ORDER BY team, board, period`,
    ),
  );

describe("the setup", () => {
  it("has no teams until they are turned on, and refuses what needs them", () =>
    inside("off", (store) => {
      expect(readSetup(store)).not.toHaveProperty("teams");
      expect(put(store, "t")).toEqual({ refused: "teams_off" });
      expect(save(store, { boards: [BOARDS[0]!] })).toMatchObject({ refused: "teams_off", board: "sum" });
      expect(save(store, { goals: [{ key: "g", title: "G", for: "team", steps: [{ on: "win", count: 2 }] }] })).toMatchObject({ refused: "teams_off", goal: "g" });
      expect(save(store, { teams: {}, boards: [BOARDS[0]!], check: true }).teams).toMatchObject({ result: "changed", reads: expect.stringContaining("50 players") });
      expect(readSetup(store)).not.toHaveProperty("teams");
      game(store);
      expect(readSetup(store).teams).toEqual({ size: 3 });
      // What was read saves again and changes nothing, and a file without `teams` leaves them on.
      expect(save(store, readSetup(store) as Sent).teams.result).toBe("same");
      save(store, { complete: true });
      expect(readSetup(store).teams).toEqual({ size: 3 });
    }));

  it("takes a board only with best or total, and keeps the setting while the board is in use", () =>
    inside("modes", (store) => {
      for (const mode of ["first", "latest"] as const) expect(save(store, { teams: {}, boards: [{ key: "b", title: "B", mode, teams: true }] })).toMatchObject({ refused: "bad_request", issues: [{ field: "boards.teams" }] });
      expect(save(store, { teams: {}, boards: [{ key: "b", title: "B", mode: "best", period: "week", one_period: true, teams: true }] })).toMatchObject({ refused: "bad_request" });
      game(store);
      send(store, "p", { sum: 1, plain: 1 });
      expect(save(store, { boards: [{ ...BOARDS[4]!, teams: true }] })).toMatchObject({ refused: "board_in_use", fields: ["teams"] });
      const { teams: _, ...without } = BOARDS[0]!;
      expect(save(store, { boards: [without] }).boards[0].result).toBe("same");
    }));

  it("stops counting when they go off, and removes nothing", () =>
    inside("turned off", (store) => {
      game(store);
      make(store, "red", "a");
      send(store, "a", { sum: 5 });
      expect(save(store, { teams: null }).teams).toMatchObject({ result: "changed" });
      send(store, "a", { sum: 5 });
      expect(scores(store, "sum")).toEqual({ red: 5 });
      expect(join(store, "red", "a")).toEqual({ refused: "teams_off" });
      expect(readTeam(store, "red")).toMatchObject({ members: 1 });
      // Taking away still works.
      expect(leaveTeam(store, "red", "a", NOW)).toEqual({ removed: true });
      expect(deleteTeam(store, "red", NOW)).toEqual({ deleted: true });
      expect(rows(store)).toEqual({ team: [], team_member: [], team_part: [], team_score: [], team_goal: [] });
    }));
});

describe("teams and members", () => {
  it("does the same call twice once", () =>
    inside("twice", (store) => {
      game(store);
      expect(put(store, "red", "Red  Foxes")).toMatchObject({ team: "red", name: "Red Foxes", tag: expect.any(Number), members: 0, result: "created" });
      expect(put(store, "red", "Red Foxes")).toMatchObject({ result: "same" });
      expect(put(store, "red")).toMatchObject({ name: "Red Foxes", result: "same" });
      expect(put(store, "red", null)).toMatchObject({ result: "changed" });
      countLook(store, "a", { a: 1 }, NOW, LOTS, NOW);
      expect(join(store, "red", "a", "leader")).toEqual({ team: "red", player: "a", role: "leader", members: 1 });
      const before = rows(store);
      expect(join(store, "red", "a")).toEqual({ team: "red", player: "a", role: "leader", members: 1 });
      expect(rows(store)).toEqual(before);
      expect(join(store, "red", "a", "member").role).toBe("member");
      expect([leaveTeam(store, "red", "a", NOW), leaveTeam(store, "red", "a", NOW)]).toEqual([{ removed: true }, { removed: false }]);
      expect([deleteTeam(store, "red", NOW), deleteTeam(store, "red", NOW)]).toEqual([{ deleted: true }, { deleted: false }]);
    }));

  it("refuses a full team, a second team, a player that is not there and a guest that the game made", () =>
    inside("refused", (store) => {
      game(store);
      make(store, "red", "a", "b", "c");
      put(store, "blue");
      countLook(store, "d", { a: 1 }, NOW, LOTS, NOW);
      expect(join(store, "red", "d")).toEqual({ refused: "team_full" });
      expect(join(store, "red", "a", "leader")).toMatchObject({ role: "leader" }); // Who is in is in.
      expect(join(store, "blue", "a")).toEqual({ refused: "in_another_team" });
      expect(join(store, "green", "d")).toEqual({ refused: "no_team" });
      expect(join(store, "blue", "nobody")).toEqual({ refused: "no_player" });
      expect(store.all("SELECT 1 FROM player WHERE external_id = 'nobody'")).toEqual([]);
      store.change(NOW, () => store.all("UPDATE player SET device = 1 WHERE external_id = 'd'"));
      expect(join(store, "blue", "d")).toEqual({ refused: "made_by_game" });
      // Over the day's limit nothing is made, and taking away goes on.
      expect(saveTeam(store, "late", undefined, room(1), NOW)).toMatchObject({ refused: "over_budget" });
      expect(joinTeam(store, "blue", "a", undefined, room(1), NOW)).toMatchObject({ refused: "over_budget" });
      expect(leaveTeam(store, "red", "a", NOW)).toEqual({ removed: true });
    }));

  it("lists the teams in pages, and one with its members", () =>
    inside("pages", (store) => {
      game(store);
      for (const id of ["one", "two", "three"]) put(store, id);
      make(store, "one", "a", "b");
      join(store, "one", "b", "leader");
      const first = listTeams(store, 2);
      expect(first.teams.map(({ team, members }) => [team, members])).toEqual([["one", 2], ["two", 0]]);
      expect(listTeams(store, 2, Number(first.next))).toMatchObject({ teams: [{ team: "three" }], next: null });
      expect(readTeam(store, "one")!.players.map(({ player, role }) => [player, role])).toEqual([["b", "leader"], ["a", "member"]]);
      expect(readTeam(store, "none")).toBe(null);
      expect(placesOf(store, "a")!.team).toMatchObject({ team: "one", role: "member" });
    }));
});

describe("counting", () => {
  it("counts a result for the team that the player is in when it arrives", () =>
    inside("arrival", (store) => {
      game(store);
      send(store, "a", { sum: 100, top: 100 });
      make(store, "red", "a", "b");
      send(store, "a", { sum: 5, top: 40, fast: 90 });
      send(store, "b", { sum: 7, top: 30, fast: 70 });
      // What came before is not the team's, and an old best score hides no new one.
      expect([scores(store, "sum"), scores(store, "top"), scores(store, "fast")]).toEqual([{ red: 12 }, { red: 40 }, { red: 70 }]);
      leaveTeam(store, "red", "a", NOW);
      make(store, "blue", "a");
      // Late: it happened while they were in red, and it arrives now.
      send(store, "a", { sum: 3 }, { at: NOW - DAY });
      expect(scores(store, "sum")).toEqual({ red: 12, blue: 3 });
      adds(store);
    }));

  it("counts an event once, and in any order the same", () =>
    inside("order", (store) => {
      game(store);
      make(store, "red", "a", "b");
      send(store, "a", { sum: 5, top: 5 }, { key: "same" });
      expect(send(store, "a", { sum: 5, top: 5 }, { key: "same" }).duplicate).toBe(true);
      expect([scores(store, "sum"), scores(store, "top")]).toEqual([{ red: 5 }, { red: 5 }]);
      make(store, "blue", "c", "d");
      const events: [string, number][] = [["c", 3], ["d", 9], ["c", 8], ["d", -2], ["c", 1]];
      for (const [player, score] of events) send(store, player, { sum: score, top: score, fast: score });
      const forward = [scores(store, "sum").blue, scores(store, "top").blue, scores(store, "fast").blue];
      deleteTeam(store, "blue", NOW);
      make(store, "blue", "c", "d");
      for (const [player, score] of events.reverse()) send(store, player, { sum: score, top: score, fast: score });
      expect([scores(store, "sum").blue, scores(store, "top").blue, scores(store, "fast").blue]).toEqual(forward);
      expect(forward).toEqual([19, 9, -2]);
      adds(store);
    }));

  it("keeps each period apart, and nothing on a board without teams", () =>
    inside("periods", (store) => {
      game(store);
      make(store, "red", "a");
      send(store, "a", { daily: 2, plain: 9 });
      send(store, "a", { daily: 3 }, { now: NOW + DAY });
      expect([scores(store, "daily", "2035-05-16"), scores(store, "daily", "2035-05-17")]).toEqual([{ red: 2 }, { red: 3 }]);
      expect(store.all("SELECT 1 FROM team_part WHERE board = (SELECT id FROM board WHERE key = 'plain')")).toEqual([]);
    }));

  it("gives equal scores one place, over the pages too", () =>
    inside("places", (store) => {
      game(store);
      const all = { t1: 9, t2: 7, t3: 7, t4: 7, t5: 1 };
      for (const [team, score] of Object.entries(all)) {
        make(store, team, `of ${team}`);
        send(store, `of ${team}`, { sum: score });
      }
      put(store, "t6"); // It has no score, so no line.
      const board = boardFor(store, "sum")!;
      const seen: [string, number][] = [];
      for (let from: any; ; ) {
        const page = teamsTop(store, board, [""], 2, from, false) as any;
        expect(page.of).toBe(5);
        seen.push(...page.list.map((line: any) => [line.team, line.place]));
        if (!(from = page.next)) break;
      }
      expect(seen).toEqual([["t1", 1], ["t2", 2], ["t3", 2], ["t4", 2], ["t5", 5]]);
      expect(list(store, "sum", { whose: { team: "t5" }, limit: 1 }).own).toMatchObject({ team: "t5", place: 5, score: 1, members: 1 });
      expect(list(store, "sum", { whose: { player: "of t3" } }).own).toMatchObject({ team: "t3", place: 2 });
      expect(list(store, "sum", { whose: { team: "t6" } }).own).toMatchObject({ team: "t6", place: null, score: null });
      expect(list(store, "sum", { whose: { team: "no" } })).toEqual({ refused: "no_team" });
      expect(list(store, "sum", { whose: { player: "no" } })).toEqual({ refused: "no_player" });
    }));

  it("reads the list from its index", () =>
    inside("plan", (store) => {
      const plan = store.all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT team FROM team_score s WHERE s.board = 1 AND s.period = '' AND s.score < 5 ORDER BY s.score DESC, s.team LIMIT 100").map(({ detail }) => detail).join();
      expect(plan).toContain("team_score_place");
      expect(plan).not.toContain("TEMP B-TREE");
      expect(store.all<{ detail: string }>("EXPLAIN QUERY PLAN DELETE FROM team_part WHERE player = 1").map(({ detail }) => detail).join()).toContain("team_part_player");
    }));

  it("writes few rows more for a member", () =>
    inside("cost", (store) => {
      game(store);
      const written = () => store.all<{ n: number }>("SELECT sum(rows_written) AS n FROM usage_day")[0]!.n;
      const cost = (run: () => void) => {
        const before = written();
        run();
        return written() - before;
      };
      send(store, "alone", { sum: 1, top: 1 });
      make(store, "red", "member");
      send(store, "member", { sum: 1, top: 1 });
      // A result that changes the entry: one row for the part, and the team's score with its index. One that changes nothing writes nothing more.
      for (const board of ["sum", "top"]) expect([board, ...["alone", "member"].map((player) => cost(() => send(store, player, { [board]: 5 })))]).toEqual([board, 7, 10]);
      expect(["alone", "member"].map((player) => cost(() => send(store, player, { top: 2 })))).toEqual([3, 3]);
    }));
});

describe("taking away", () => {
  it("counts again from what is left when a player or an entry goes", () =>
    inside("away", (store) => {
      game(store);
      make(store, "red", "a", "b");
      send(store, "a", { sum: 5, top: 50, fast: 10, daily: 1 });
      send(store, "b", { sum: 7, top: 30, fast: 20 });
      removeEntry(store, "a", "top", "", NOW);
      expect(scores(store, "top")).toEqual({ red: 30 });
      // A member who left gave this, and it stays until the player goes.
      leaveTeam(store, "red", "a", NOW);
      expect(scores(store, "sum")).toEqual({ red: 12 });
      expect(erase(store, "a", NOW, LOTS, NOW)).toMatchObject({ deleted: true });
      expect([scores(store, "sum"), scores(store, "top"), scores(store, "fast"), scores(store, "daily", "2035-05-16")]).toEqual([{ red: 7 }, { red: 30 }, { red: 20 }, {}]);
      adds(store);
      erase(store, "b", NOW, LOTS, NOW);
      expect(rows(store)).toMatchObject({ team: [{ external_id: "red", empty_since: expect.any(Number) }], team_member: [], team_part: [], team_score: [] });
    }));

  it("leaves out who is hidden from everyone, and only them", () =>
    inside("hidden", (store) => {
      game(store);
      make(store, "red", "a", "b");
      send(store, "a", { sum: 5, top: 50 });
      send(store, "b", { sum: 7, top: 30 });
      hidePlayer(store, "a", "public", room(1e9), NOW);
      expect(scores(store, "sum")).toEqual({ red: 12 });
      expect(list(store, "sum", { open: true }).list[0].members).toBe(1);
      hidePlayer(store, "a", "everyone", room(1e9), NOW);
      send(store, "a", { sum: 100, top: 100 });
      expect([scores(store, "sum"), scores(store, "top")]).toEqual([{ red: 7 }, { red: 30 }]);
      // The other sees no trace, and the hidden player sees the team as it would be.
      const own = (player: string, board = "sum") => list(store, board, { open: true, whose: { player } }).own;
      expect(own("b")).toMatchObject({ score: 7, members: 1, players: [{ me: true }] });
      expect(own("a")).toMatchObject({ score: 112, members: 2 });
      expect(own("a", "top")).toMatchObject({ score: 100 });
      adds(store);
      hidePlayer(store, "a", "nobody", room(1e9), NOW);
      expect([scores(store, "sum"), scores(store, "top")]).toEqual([{ red: 112 }, { red: 100 }]);
      adds(store);
    }));

  it("moves what a guest gave to the player who takes them in", () =>
    inside("merged", (store) => {
      game(store);
      send(store, "g", {}, { guest: true, actions: [{ name: "x", amount: 1 }] });
      make(store, "red", "g", "b");
      send(store, "g", { sum: 5, top: 50 });
      expect(mergePlayers(store, "new", { guest: "g", add: false, any: false }, "m1", LOTS, NOW)).toMatchObject({ duplicate: false });
      expect(readTeam(store, "red")!.players.map(({ player }) => player).sort()).toEqual(["b", "new"]);
      expect(scores(store, "sum")).toEqual({ red: 5 });
      // The player is in another team: they stay there, and red keeps what the guest gave.
      send(store, "g2", {}, { guest: true, actions: [{ name: "x", amount: 1 }] });
      make(store, "red", "g2");
      send(store, "g2", { sum: 4 });
      make(store, "blue", "c");
      send(store, "c", { sum: 9 });
      expect(mergePlayers(store, "c", { guest: "g2", add: true, any: false }, "m2", LOTS, NOW)).toMatchObject({ duplicate: false });
      expect([scores(store, "sum"), readTeam(store, "blue")!.members, readTeam(store, "red")!.members]).toEqual([{ red: 9, blue: 9 }, 1, 2]);
      adds(store);
      erase(store, "c", NOW, LOTS, NOW);
      expect(scores(store, "sum")).toEqual({ red: 5 });
    }));

  it("takes out the total that a merge does not keep", () => {
    const run = (keep: "player" | "guest") =>
      inside(`keep ${keep}`, (store) => {
        game(store);
        send(store, "g", {}, { guest: true, actions: [{ name: "x", amount: 1 }] });
        make(store, "red", "g", "c");
        send(store, "g", { sum: 4 });
        send(store, "c", { sum: 9 });
        expect(mergePlayers(store, "c", { guest: "g", add: false, keep, any: false }, "m", LOTS, NOW)).toMatchObject({ duplicate: false });
        adds(store);
        return scores(store, "sum");
      });
    return Promise.all([run("player"), run("guest")]).then((said) => expect(said).toEqual([{ red: 9 }, { red: 4 }]));
  });

  it("removes a team without members after 30 days, and a quiet guest's part with the guest", () =>
    inside("ends", (store) => {
      game(store, { guest_days: 7 });
      send(store, "g", {}, { guest: true, actions: [{ name: "x", amount: 1 }] });
      make(store, "red", "g", "b");
      send(store, "g", { sum: 5 });
      send(store, "b", { sum: 2 });
      put(store, "empty");
      clean(store, NOW + 10 * DAY);
      expect([scores(store, "sum"), readTeam(store, "red")!.members]).toEqual([{ red: 2 }, 1]);
      expect(readTeam(store, "empty")).not.toBe(null);
      clean(store, NOW + 32 * DAY);
      expect([readTeam(store, "empty"), readTeam(store, "red")?.members]).toEqual([null, 1]);
    }));
});

describe("goals of a team", () => {
  const goals = [{ key: "win", title: "Win", for: "team", steps: [{ on: "win", count: 5 }], levels: [2, 5], gives: [{ currency: "coin", amount: 10 }] }] satisfies Sent["goals"];
  const setUp = (store: Store) => game(store, { currencies: [{ key: "coin", title: "Coin" }], goals });
  const win = (store: Store, player: string, amount = 1, name = "win") => send(store, player, {}, { actions: [{ name, amount }] });
  const goal = (store: Store, player: string) => (readProgress(store, player, 0, NOW) as any).goals[0];
  const coins = (store: Store, player: string) => (readProgress(store, player, 0, NOW) as any).currencies[0].balance;

  it("counts for the team together, and pays who took part at their next event", () =>
    inside("goal", (store) => {
      setUp(store);
      make(store, "red", "a", "b", "idle");
      make(store, "blue", "c");
      win(store, "a");
      expect(win(store, "b").goals).toMatchObject([{ goal: "win", level: 1 }]);
      win(store, "c");
      win(store, "nobody", 9);
      expect(["a", "idle", "c", "nobody"].map((player) => goal(store, player).steps[0].count)).toEqual([2, 2, 1, 0]);
      expect([coins(store, "a"), coins(store, "b")]).toEqual([0, 10]);
      win(store, "a", 1, "other");
      win(store, "a", 1, "other");
      win(store, "idle", 1, "other");
      expect([coins(store, "a"), coins(store, "idle")]).toEqual([10, 0]);
      expect(goal(store, "a")).toMatchObject({ level: 1, levels: 2, for: "team" });
    }));

  it("pays nobody for walking into a team that is done", () =>
    inside("walk in", (store) => {
      setUp(store);
      make(store, "red", "a");
      make(store, "blue", "b");
      win(store, "b");
      win(store, "a", 5);
      expect(coins(store, "a")).toBe(20);
      leaveTeam(store, "blue", "b", NOW);
      join(store, "red", "b");
      win(store, "b", 3);
      expect([coins(store, "b"), goal(store, "b").done]).toEqual([0, true]);
      // Nor twice for the same level in another team.
      leaveTeam(store, "red", "a", NOW);
      join(store, "blue", "a");
      win(store, "a", 5);
      expect(coins(store, "a")).toBe(20);
    }));

  it("keeps a team's goal through an export", () =>
    inside("goal out", (store) => {
      setUp(store);
      make(store, "red", "a");
      win(store, "a", 3);
      expect(exportPart(store, null).lines.map((line) => JSON.parse(line)).find((line) => "team" in line)).toMatchObject({ team: { team: "red", goals: [{ goal: "win", counts: [3], level: 1 }] } });
      expect(save(store, { goals: [{ ...goals[0]!, steps: [{ on: "win", count: 6 }], levels: [2, 6] }] })).toMatchObject({ refused: "setup_in_use" });
    }));
});

describe("names of teams", () => {
  it("go by the check of a player's name, with spaces between words", () => {
    expect(checkName("Red Foxes", { spaces: true })).toEqual({ name: "Red Foxes" });
    expect(checkName(" Red   Foxes ", { spaces: true })).toEqual({ name: "Red Foxes" });
    expect(checkName("Red Foxes")).toEqual({ why: "characters" });
    for (const [sent, why] of [["   ", "length"], ["a".repeat(21), "length"], ["me@mail.example", "characters"], ["a\u00a0\u200bb", "characters"], ["call 555 123 45", "digits"], ["x.example", "characters"]] as const) expect(checkName(sent, { spaces: true }), sent).toEqual({ why });
  });

  it("are refused without the switch, can be reported and stopped, and go when it goes off", () =>
    inside("names", (store) => {
      game(store, { names: false });
      expect(put(store, "red", "Red")).toEqual({ refused: "names_off" });
      expect(readTeam(store, "red")).toBe(null);
      save(store, { names: true });
      const { handle } = put(store, "red", "Red One");
      expect(put(store, "red", "x@y.example")).toEqual({ refused: "bad_name", why: "characters", characters: "plain", spaces: true });
      reportName(store, handle, "Red One", room(1e9), NOW);
      expect(reportedNames(store)).toMatchObject({ of: 1, list: [], teams: [{ team: "red", name: "Red One" }] });
      expect(decideTeamName(store, "red", "keep", NOW, "Red One")).toEqual({ name: "Red One", stopped: false });
      reportName(store, handle, "Red One", room(1e9), NOW);
      expect(reportedNames(store).of).toBe(0);
      expect(decideTeamName(store, "red", "stop", NOW)).toEqual({ name: null, stopped: true });
      expect(put(store, "red", "Red")).toEqual({ refused: "name_stopped" });
      expect(put(store, "red", null)).toMatchObject({ result: "same" });
      decideTeamName(store, "red", "allow", NOW);
      put(store, "red", "Red");
      save(store, { names: false });
      expect(store.all("SELECT name, name_reported FROM team")).toEqual([{ name: null, name_reported: 0 }]);
      expect(decideTeamName(store, "none", "stop", NOW)).toEqual({ refused: "no_team" });
    }));
});

describe("copies", () => {
  it("brings everything back but the names", async () => {
    const lines = await inside("out", (store) => {
      game(store);
      make(store, "red", "a", "b");
      make(store, "blue", "c");
      join(store, "red", "b", "leader");
      put(store, "red", "Red Foxes");
      put(store, "bare");
      decideTeamName(store, "blue", "stop", NOW);
      send(store, "a", { sum: 5, top: 50, fast: 3, daily: 2 });
      send(store, "b", { sum: 7, top: 30, fast: 9 });
      send(store, "c", { sum: 9 });
      hidePlayer(store, "a", "everyone", room(1e9), NOW);
      leaveTeam(store, "red", "a", NOW);
      const whole = exportPart(store, null).lines;
      expect(whole.join()).toContain("Red Foxes");
      const nightly = exportPart(store, null, undefined, true).lines;
      expect(nightly.join()).not.toContain("Red Foxes");
      // In pieces of one line each it is the same file.
      const small: string[] = [];
      for (let from: string | null = null; ; ) {
        const piece = exportPart(store, from, { bytes: 1, players: 1, keys: 1000, deleted: 1 });
        small.push(...piece.lines);
        if (!(from = piece.next)) break;
      }
      expect(small).toEqual(whole);
      expect(copyOf(store, "a")).toMatchObject({ team_parts: [{ team: "red", board: "sum", period: null, score: 5 }, { board: "top" }, { board: "fast", score: 3 }, { board: "daily", period: "2035-05-16" }] });
      expect(copyOf(store, "b")).toMatchObject({ team: { team: "red", role: "leader" } });
      return { whole, rows: rows(store) };
    });
    await inside("back", (store) => {
      restorePart(store, lines.whole, NOW);
      restorePart(store, lines.whole, NOW);
      const { team, ...rest } = rows(store);
      const { team: before, ...others } = lines.rows;
      expect(rest).toEqual(others);
      expect(team).toEqual(before!.map((row) => ({ ...row, name: null, name_key: null, name_tag: null })));
      adds(store);
      expect(readSetup(store).teams).toEqual({ size: 3 });
    });
  });
});

/* ---- Over the API ---- */

const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
async function newApp(workspace: string) {
  await madeStudio(workspace);
  return liveApp(actor(workspace));
}
type Made = Awaited<ReturnType<typeof newApp>>;
const ask = async (bearer: string | null, method: string, path: string, body?: object, headers = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, headers: res.headers, body: JSON.parse(text) };
};
let mine: Made;
let theirs: Made;
beforeAll(async () => {
  [mine, theirs] = [await newApp("teams mine"), await newApp("teams theirs")];
  for (const { secret } of [mine, theirs]) expect((await ask(secret, "POST", "/setup", { teams: { size: 3 }, names: true, boards: BOARDS })).body.teams.result).toBe("changed");
  const event = (player: string, score: number) => ask(mine.secret, "POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "sum", score }] }, { "Idempotency-Key": `${player}-${score}` });
  for (const player of ["secret-a", "secret-b", "secret-c"]) await event(player, 1);
  for (const [team, name] of [["team-red", "Red Foxes"], ["team-blue", undefined]] as const) expect((await ask(mine.secret, "PUT", `/teams/${team}`, name ? { name } : undefined)).status).toBe(200);
  for (const [team, player] of [["team-red", "secret-a"], ["team-red", "secret-b"], ["team-blue", "secret-c"]]) expect((await ask(mine.secret, "PUT", `/teams/${team}/members/${player}`)).status).toBe(200);
  await event("secret-a", 5);
  await event("secret-c", 3);
});
const token = async (player: string, { secret } = mine) => (await ask(secret, "POST", "/player-tokens", { player })).body.token as string;

describe("the calls", () => {
  it("gives an app only its own teams", async () => {
    for (const [method, path] of [["GET", "/teams/team-red"], ["PUT", "/teams/team-red/members/secret-a"]] as const) expect(await ask(theirs.secret, method, path)).toMatchObject({ status: 404, body: { error: "no_team" } });
    expect((await ask(theirs.secret, "GET", "/boards/sum/teams?team=team-red"))).toMatchObject({ status: 404, body: { error: "no_team" } });
    expect((await ask(theirs.secret, "GET", "/teams")).body).toEqual({ teams: [], next: null });
    expect((await ask(theirs.secret, "DELETE", "/teams/team-red/members/secret-a")).body).toEqual({ removed: false });
    expect((await ask(theirs.secret, "DELETE", "/teams/team-red")).body).toEqual({ deleted: false });
    expect((await ask(mine.secret, "GET", "/teams/team-red")).body).toMatchObject({ team: "team-red", name: "Red Foxes", members: 2 });
    // A public key opens none of these.
    for (const path of ["/teams", "/teams/team-red", "/boards/sum/teams"]) expect((await ask(mine.key, "GET", path)).status).toBe(401);
  });

  it("reads strictly", async () => {
    for (const [method, path, body] of [
      ["PUT", "/teams/me@mail.example"],
      ["PUT", "/teams/x", { name: "X", size: 5 }],
      ["PUT", "/teams/x", { name: 5 }],
      ["PUT", "/teams/team-red/members/secret-a", { role: "owner" }],
      ["GET", "/teams?limit=101"],
      ["GET", "/teams?from=x"],
      ["GET", "/teams?all=1"],
      ["GET", "/boards/sum/teams?segment=PT"],
      ["GET", "/boards/sum/teams?team=a&player=b"],
    ] as [string, string, object?][]) expect(await ask(mine.secret, method, path, body), path).toMatchObject({ status: 400, body: { error: "bad_request" } });
    expect(await ask(mine.secret, "GET", "/boards/plain/teams")).toMatchObject({ status: 422, body: { error: "no_teams" } });
    expect(await ask(mine.secret, "PUT", "/teams/team-red/members/secret-c")).toMatchObject({ status: 409, body: { error: "in_another_team" } });
  });

  it("gives the developer the list with ids, and everybody without", async () => {
    const own = await ask(mine.secret, "GET", "/boards/sum/teams?limit=1&player=secret-c");
    expect(own.body).toMatchObject({ of: 2, list: [{ team: "team-red", place: 1, score: 5, members: 2 }], next: expect.any(String), own: { team: "team-blue", place: 2, score: 3 } });
    expect((await ask(mine.secret, "GET", `/boards/sum/teams?from=${own.body.next}`)).body.list).toMatchObject([{ team: "team-blue", place: 2 }]);

    const open = await ask(null, "GET", `/public/${mine.key}/boards/sum/teams?limit=1`);
    expect(open.headers.get("Cache-Control")).toBe("public, max-age=10");
    expect(open.body.list).toEqual([{ place: 1, handle: expect.any(String), name: "Red Foxes", label: "Red Foxes", tag: expect.any(Number), members: 2, score: 5, period: null }]);
    expect(open.body).not.toHaveProperty("own");
    const next = await ask(null, "GET", `/public/${mine.key}/boards/sum/teams?from=${open.body.next}`);
    expect(next.body.list).toMatchObject([{ place: 2, score: 3 }]);
    for (const { text } of [open, next]) expect(text).not.toMatch(/secret-|team-(red|blue)|"player"/);
    // A cursor of ours in the clear is no cursor, and the query of the developer's server is closed here.
    for (const query of [`from=${own.body.next}`, "team=team-red", "player=secret-a"]) expect((await ask(null, "GET", `/public/${mine.key}/boards/sum/teams?${query}`)).status).toBe(400);
    for (const board of ["fast", "none"]) expect((await ask(null, "GET", `/public/${mine.key}/boards/${board}/teams`)).body.error).toBe("unknown_board");
  });

  it("shows a player with a token their own team, and nobody else's members", async () => {
    const said = await ask(await token("secret-a"), "GET", `/public/${mine.key}/boards/sum/teams`);
    expect(said.headers.get("Cache-Control")).toBe("no-store");
    expect(said.body.own).toMatchObject({ name: "Red Foxes", place: 1, score: 5, members: 2, players: [{ role: "member", me: true }, { role: "member" }] });
    expect(said.text).not.toMatch(/secret-|team-(red|blue)|"player"|"team"/);
    expect((await ask(await token("secret-nobody"), "GET", `/public/${mine.key}/boards/sum/teams`)).body.own).toBe(null);
    // A token of another app opens nothing.
    expect((await ask(await token("secret-a", theirs), "GET", `/public/${mine.key}/boards/sum/teams`)).body.error).toBe("bad_player_token");
  });

  it("draws the teams of a board in a frame, and marks the player's own", async () => {
    const frame = async (query: string, bearer?: string) => {
      const res = await exports.default.fetch(`https://scoreroost.test/embed/${mine.key}/${query}`, { headers: bearer ? { Authorization: `Bearer ${bearer}` } : {} });
      return { status: res.status, text: await res.text(), cache: res.headers.get("Cache-Control") };
    };
    const open = await frame("sum?teams=1&rows=3");
    expect(open).toMatchObject({ status: 200, cache: "public, max-age=10" });
    for (const part of ["2 teams", '<th scope="col">Team</th>', '<bdi class="who">Red Foxes</bdi>', "/embed.js"]) expect(open.text).toContain(part);
    expect(open.text).not.toMatch(/secret-|team-(red|blue)|Your team/);
    // Its own entry in the cache: the same address without the setting is still the players.
    expect((await frame("sum?rows=3")).text).toContain("3 players");
    const own = await frame("sum?teams=1&rows=3", await token("secret-c"));
    expect(own.cache).toBe("no-store");
    expect(own.text.match(/Your team/g)).toHaveLength(1);
    expect(own.text).not.toMatch(/secret-|team-(red|blue)/);
    expect((await frame("top?teams=1", await token("secret-c"))).text).toContain("No scores yet.");
    expect((await frame("sum?teams=1&segment=PT")).text).toContain("a wrong value for segment");
    expect((await frame("fast?teams=1")).text).toContain("unknown_board");
  });

  it("puts a team from further down on the last line, alone", () => {
    const line = (place: number, me = false) => ({ place, handle: `h${place}`, score: 100 - place, me });
    expect(pick([1, 2, 3, 4].map((place) => line(place)), [line(9, true)], 4).map(({ line: { place }, skips }) => [place, skips])).toEqual([[1, false], [2, false], [3, false], [9, true]]);
  });

  it("copies the setup to a test app, and no team", async () => {
    const test = (await createTestApp(env, actor("teams mine"), mine.app)) as Made["app"];
    const object = appObject(env, test);
    expect((await object.setup()).teams).toEqual({ size: 3 });
    expect((await object.teams(100)).teams).toEqual([]);
  });

  it("comes back from the nightly copy, and a name that was stopped since stays stopped", async () => {
    await backUp(env, Date.now());
    const { secret, app } = mine;
    await appObject(env, app).decideTeamName("team-red", "stop", room(1e9));
    await restoreApp(env, app, new Date().toISOString().slice(0, 10));
    expect((await ask(secret, "GET", "/teams/team-red")).body).toMatchObject({ no_name: true, members: 2 });
    expect((await ask(secret, "GET", "/boards/sum/teams")).body.list).toMatchObject([{ team: "team-red", score: 5 }, { team: "team-blue", score: 3 }]);
    expect((await ask(secret, "GET", "/players/secret-a")).body).toMatchObject({ team: { team: "team-red", role: "member" }, team_parts: [{ board: "sum", score: 5 }] });
  });
});
