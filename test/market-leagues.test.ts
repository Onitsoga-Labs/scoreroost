import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { BEGIN, DOWN, LEAGUE, MOST_WINS, MOVED, TEAM, TIERS, UP, group } from "../site/market/league-night";
import { appObject } from "../worker/app-object";
import { readLeague } from "../worker/app-object/league";
import { moveOf } from "../worker/app-object/league-move";
import { saveEndpoint } from "../worker/app-object/outbox";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { joinTeam, leaveTeam, saveTeam, teamsTop } from "../worker/app-object/team";
import { league, setup } from "../worker/schemas";
import { room } from "./room";

/* /leagues lets a visitor end a week. Its rules are a copy, and here the real ones say the same. */

const LOTS = room(1e9);
const NOW = Date.parse("2026-12-22T18:20:00Z"); // A Tuesday.
let keys = 0;
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => run(store));

it("moves everybody as the engine does, in every group, tier and score that the page can show", () => {
  const { up, down, size } = league.parse(LEAGUE);
  expect([up, down, size]).toEqual([UP, DOWN, BEGIN.size]);
  for (let tier = 1; tier <= TIERS.length; tier++)
    for (let size = 3; size <= 30; size++)
      for (let score = 1; score <= MOST_WINS; score++) {
        const all = group({ tier, size, score });
        const scores = all.map((one) => one.score);
        expect(all.length).toBe(size);
        for (const one of all) expect([tier, size, one.score, { up: 1, down: -1 }[moveOf(scores, one.score, tier, { tiers: TIERS, up, down }) as "up"] ?? 0]).toEqual([tier, size, one.score, one.move]);
      }
});

it("gives the places of the page, and moves the player with the first win of the next week", () =>
  inside("market-league", (store) => {
    expect(saveSetup(store, setup.parse({ leagues: [LEAGUE] }), NOW - DAY)).toMatchObject({ saved: true });
    expect(saveEndpoint(store, { url: "https://game.example/hook", events: ["league.moved"], off: false })).toHaveProperty("id");
    const win = (player: string, amount: number, now: number) => countEvent(store, { player, key: `k${keys++}`, at: now, actions: [{ name: "match_won", amount }] }, LOTS, now) as any;
    const all = group({ ...BEGIN, score: 20 });
    const id = (who: number) => (who < 0 ? "u_1001" : `o${who}`);
    // The page starts in Silver, so everybody is put there first.
    for (const one of all) win(id(one.who), one.score, NOW);
    store.all("UPDATE rank SET tier = 2");
    store.all("UPDATE seat SET grp = grp + 2000000000");
    store.all("UPDATE rank SET grp = grp + 2000000000");
    const list = (readLeague(store, "weekly", "u_1001", NOW) as any).list as { player: string; place: number }[];
    for (const one of all) expect(list.find(({ player }) => player === id(one.who))!.place).toBe(one.place);
    expect(store.all("SELECT 1 FROM outbox")).toHaveLength(0);
    expect(win("u_1001", 1, NOW + 7 * DAY).leagues).toEqual([{ league: "weekly", tier: 3, name: "Gold", moved: "up" }]);
    expect(store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body))).toEqual([MOVED]);
  }));

it("keeps what a member gave, and takes nothing over from before they came", () =>
  inside("market-team", (store) => {
    const board = { key: "clans", title: "Clans", mode: "total" as const, teams: true };
    expect(saveSetup(store, setup.parse({ boards: [board], teams: { size: 50 } }), NOW)).toMatchObject({ saved: true });
    const give = (player: string, score: number) => expect(countEvent(store, { player, key: `k${keys++}`, at: NOW, scores: [{ board: "clans", score }] } as never, LOTS, NOW)).toMatchObject({ duplicate: false });
    const has = () => (teamsTop(store, { id: 1, settings: { mode: "total", order: "high" } } as never, [""], 10, undefined, false) as any).list[0].score;
    saveTeam(store, "t", undefined, LOTS, NOW);
    const [three, , , four] = TEAM;
    give("new", 900);
    three!.parts.forEach((part, i) => {
      give(`m${i}`, 0);
      expect(joinTeam(store, "t", `m${i}`, undefined, LOTS, NOW)).toMatchObject({ team: "t" });
      give(`m${i}`, part);
    });
    const said = [has()];
    expect(leaveTeam(store, "t", "m0", NOW)).toEqual({ removed: true });
    said.push(has());
    expect(joinTeam(store, "t", "new", undefined, LOTS, NOW)).toMatchObject({ team: "t" });
    said.push(has());
    give("new", four!.parts.at(-1)!);
    said.push(has());
    expect(said).toEqual(TEAM.map((one) => one.has));
  }));
