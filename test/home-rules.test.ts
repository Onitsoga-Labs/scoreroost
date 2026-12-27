import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { DAILY, GROUP, HINT, LEVELS, type Move, TIERS, after, fresh, levelOf, placeIn } from "../site/home/rules";
import { appObject } from "../worker/app-object";
import { importProgress } from "../worker/app-object/import";
import { readLeague } from "../worker/app-object/league";
import { moveOf } from "../worker/app-object/league-move";
import { saveEndpoint } from "../worker/app-object/outbox";
import { readProgress } from "../worker/app-object/progress";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { runDue } from "../worker/app-object/timer";
import { importProgress as importSchema, setup as setupSchema } from "../worker/schemas";
import { room } from "./room";

/* The home page has a try-out of everything besides boards. It runs site/home/rules.ts. Here the real engine gets the same moves, and every line must agree. */

const NOON = Date.parse("2026-12-22T12:00:00Z");
const LOTS = room(1e9);
let keys = 0;
const send = (store: Store, player: string, name: string, now: number, amount = 1) =>
  expect(countEvent(store, { player, key: `k${keys++}`, at: now, actions: [{ name, amount }] }, LOTS, now)).toMatchObject({ duplicate: false });
/** What the webhook got about our player. The others of the group have streaks too. */
const kinds = (store: Store) =>
  store
    .all<{ kind: string; body: string }>("SELECT kind, body FROM outbox ORDER BY number")
    .filter(({ body }) => /"players?":\[?("[^"]*",)*"p"/.test(body))
    .map(({ kind }) => kind);

/** The setup of the test app that the page shows, and its player on the 22nd at noon. */
function begin(store: Store) {
  const setup = setupSchema.parse({
    streaks: [{ key: "days", title: "Days", on: "puzzle", freezes: { start: 1, max: 2, earn_every: 7 }, warn_before: 120 }],
    currencies: [
      { key: "xp", title: "Experience", levels: LEVELS, earn: [{ on: "puzzle", each: 10, day_cap: DAILY }, { on: "hint", each: -HINT }] },
      { key: "coins", title: "Coins" },
    ],
    goals: [{ key: "three", title: "Three puzzles", steps: [{ on: "puzzle", count: 3 }], resets: "day", gives: [{ currency: "coins", amount: 5 }] }],
    counters: [{ key: "energy", title: "Energy", start: 5, most: 5, refill: { amount: 1, every_seconds: 1800 } }],
    rules: [{ key: "tired", title: "A puzzle takes energy", on: "puzzle", when: ["counter.energy", ">", 0], do: [{ add: "energy", amount: -1 }] }],
    leagues: [{ key: "weekly", title: "Weekly", on: "puzzle", tiers: TIERS }],
  });
  expect(saveSetup(store, setup, NOON - DAY)).toMatchObject({ saved: true });
  const had = { player: "p", occurred_at: "2026-12-20T10:00:00Z", points: [{ currency: "xp", balance: 335 }, { currency: "coins", balance: 40 }], streaks: [{ streak: "days", run: 5, last: "2026-12-20" }] };
  importProgress(store, importSchema.parse({ players: [had] }), LOTS, NOON - DAY);
  GROUP.forEach((count, i) => send(store, `other-${i}`, "puzzle", NOON - DAY, count));
  send(store, "p", "puzzle", NOON - DAY);
  store.all("UPDATE seat SET score = 14 WHERE player = (SELECT number FROM player WHERE external_id = 'p')");
  expect(saveEndpoint(store, { url: "https://game.example/hook", events: ["goal.done", "level.up", "league.moved", "streak.at_risk"], off: false })).toHaveProperty("id");
}

function play(name: string, moves: Move[]) {
  return runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => {
    begin(store);
    let page = fresh();
    let now = NOON;
    const told: string[] = [];
    const check = (step: string) => {
      const real = readProgress(store, "p", 0, now) as any;
      const { place, name: tier } = readLeague(store, "weekly", "p", now) as any;
      const [xp, coins] = real.currencies;
      const { run, freezes, state } = real.streaks[0];
      expect({ step, run, freezes, done: state === "done_today", xp: xp.balance, level: xp.level, coins: coins.balance, quest: real.goals[0].steps[0].count, energy: real.counters[0].value, seat: place !== null, told: kinds(store) }).toEqual({
        step, run: page.run, freezes: page.freezes, done: page.days.at(-1) === "done", xp: page.xp, level: levelOf(page.xp).level, coins: page.coins, quest: page.quest, energy: page.energy, seat: page.wins !== null, told,
      });
      if (page.wins !== null) expect([step, tier]).toEqual([step, TIERS[page.tier]]);
      // The group of the first week has the same players in both. Later ones are only the page's.
      if (page.others === GROUP && page.wins !== null) expect([step, place]).toEqual([step, placeIn(page)]);
    };
    check("start");
    moves.forEach((move, i) => {
      if (move === "day") {
        now += DAY;
        runDue(store, now - DAY / 2 - 7_200_000); // 22:00, two hours before the end of the day.
      } else send(store, "p", move, now);
      page = after(page, move);
      told.push(...page.told.map(({ kind }) => kind));
      check(`${i + 1} ${move}`);
    });
    return page;
  });
}
const times = (n: number, move: Move) => Array<Move>(n).fill(move);

it("counts a busy week as the engine does: the daily limit, the goal, the levels and a tier up", async () => {
  const end = await play("home-busy", [...times(7, "puzzle"), ...times(4, "hint"), ...times(3, "puzzle"), "day", ...times(6, "puzzle"), "day", "puzzle", "day", "puzzle", "day", "puzzle", "day", "puzzle", "day", "puzzle", "puzzle"]);
  expect(end.tier).toBe(1);
});

it("counts missed days as the engine does: a freeze covers one, and the next one ends the run", async () => {
  const end = await play("home-idle", ["puzzle", "hint", "day", "day", "puzzle", "day", "day", "day", "puzzle", "day", "puzzle", "hint"]);
  expect(end.days).toContain("frozen");
  expect(end.days).toContain("missed");
});

it("moves a player between the tiers as the engine does", () => {
  for (const tier of [0, 1, 2])
    for (let wins = 1; wins < 30; wins++) {
      const sunday = { ...fresh(), day: 5, tier, wins };
      const moved = moveOf([...GROUP, wins], wins, tier + 1, { tiers: TIERS, up: 5, down: 5 });
      expect([tier, wins, after(sunday, "day").move]).toEqual([tier, wins, moved === "up" ? 1 : moved === "down" ? -1 : 0]);
    }
});
