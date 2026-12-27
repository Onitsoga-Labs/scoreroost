import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { BOOST, BOUGHT, ENERGY, HAS, LINES, PAID, SHOP, SHORT, TIRED, XP } from "../site/market/economy";
import { CAP, levelIn, startsOf } from "../site/market/levels";
import { appObject } from "../worker/app-object";
import { addPoints } from "../worker/app-object/currency";
import { levelOf } from "../worker/app-object/level";
import { readProgress } from "../worker/app-object/progress";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { setup } from "../worker/schemas";
import { room } from "./room";

/* /currencies shows rules and answers of the engine. Here the engine says them itself. */

const LOTS = room(1e9);
const NOON = Date.parse("2026-12-22T12:00:00Z");
let keys = 0;
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => run(store));
const save = (store: Store, sent: object) => expect(saveSetup(store, setup.parse(sent), NOON - 1000)).toMatchObject({ saved: true });
const act = (store: Store, name: string, now: number) => countEvent(store, { player: "p", key: `k${keys++}`, at: now, actions: [{ name, amount: 1 }] }, LOTS, now) as any;
const progress = (store: Store, now: number) => readProgress(store, "p", 0, now) as any;

it("has the levels of the engine for every place of the two sliders", () => {
  for (let first = 20; first <= 300; first += 10)
    for (let growth = 0; growth <= 100; growth += 5) {
      const starts = startsOf({ first, growth });
      starts.forEach((start, i) => {
        for (const points of [start - 1, start]) {
          if (points < 0 || i === starts.length - 1) continue;
          expect({ first, growth, points, ...levelOf({ first, growth }, points) }).toEqual({ first, growth, points, level: levelIn(starts, points), next_at: starts[levelIn(starts, points)] });
        }
      });
    }
});

it("pays each puzzle of a day as the page says, and a day at most the limit", () =>
  inside("market-cap", (store) => {
    save(store, XP);
    let had = 0;
    const paid = PAID.map(() => {
      act(store, "puzzle_done", NOON);
      const { balance } = progress(store, NOON).currencies[0];
      const gave = balance - had;
      had = balance;
      return gave;
    });
    expect(paid).toEqual(PAID);
    expect(had).toBe(CAP);
  }));

it("sells the sword once, writes the lines, and refuses the second one", () =>
  inside("market-shop", (store) => {
    save(store, SHOP);
    act(store, "hello", NOON);
    const [, gift, welcome] = LINES;
    for (const line of [welcome!, gift!]) addPoints(store, "p", { currency: "coins", amount: line.amount, reason: line.reason.slice(5), to_zero: false }, `g${keys++}`, LOTS, Date.parse(line.at));
    const at = Date.parse(LINES[0]!.at);
    const bought = act(store, "buy_sword", at);
    expect(bought).toEqual(BOUGHT);
    expect(Object.keys(bought)).toEqual(Object.keys(BOUGHT));
    expect(act(store, "buy_sword", at)).toEqual(SHORT);
    expect(progress(store, at)).toMatchObject({ currencies: [{ balance: HAS }], counters: [{ value: 1 }] });
    expect(store.all("SELECT amount, why AS reason, at FROM ledger ORDER BY number DESC")).toEqual(LINES.map(({ amount, reason, at }) => ({ amount, reason, at: Date.parse(at) })));
    expect(addPoints(store, "p", { currency: "coins", amount: -HAS - 1, reason: "x", to_zero: false }, "s", LOTS, at)).toEqual({ refused: "not_enough" });
  }));

it("fills the energy as the page says", () =>
  inside("market-energy", (store) => {
    save(store, ENERGY);
    act(store, "level_started", Date.parse("2026-12-22T14:00:00Z"));
    act(store, "level_started", Date.parse("2026-12-22T14:10:00Z"));
    expect(progress(store, Date.parse("2026-12-22T14:12:00Z")).counters[0]).toMatchObject(TIRED);
  }));

it("doubles between the two moments and stops by itself", () =>
  inside("market-boost", (store) => {
    save(store, { currencies: [{ key: "xp", title: "Experience", earn: [{ on: "go", each: 10 }], boost: BOOST }] });
    const [starts, ends] = [Date.parse(BOOST.starts), Date.parse(BOOST.ends)];
    const after = [starts - 1, starts, ends - 1, ends].map((now) => (act(store, "go", now), progress(store, now).currencies[0].balance));
    expect(after).toEqual([10, 30, 50, 60]);
  }));
