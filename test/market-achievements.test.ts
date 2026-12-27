import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build, fileOf } from "../scripts/site";
import { BADGES, LADDERS, arcsOf, goalOf, standing } from "../site/market/ribbons";
import { PUZZLES, QUESTS, weekOf } from "../site/market/week";
import { appObject } from "../worker/app-object";
import { readProgress } from "../worker/app-object/progress";
import { countEvent } from "../worker/app-object/score";
import { goalInWords, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { ringOf } from "../worker/goal-words";
import { goal, setup } from "../worker/schemas";
import { room } from "./room";

/* /achievements counts in the browser. Here the engine gets the same presses, and the same week. */

const MONDAY = Date.parse("2026-12-14T10:00:00Z");
let keys = 0;
const send = (store: Store, name: string, at: number) => expect(countEvent(store, { player: "p", key: `k${keys++}`, at, actions: [{ name, amount: 1 }] }, room(1e9), at)).toMatchObject({ duplicate: false });
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => run(store));

it.each(Object.keys(LADDERS).map(Number))("fills a badge with %i levels as the engine does", (levels) =>
  inside(`market-levels-${levels}`, (store) => {
    const [badge] = BADGES;
    expect(saveSetup(store, setup.parse({ currencies: [{ key: "coins", title: "Coins" }], goals: [goalOf(badge, levels)] }), MONDAY)).toMatchObject({ saved: true });
    for (let sent = 1; sent <= LADDERS[levels]!.at(-1)! + 2; sent++) {
      send(store, badge.on, MONDAY + sent * 1000);
      const { goals, currencies } = readProgress(store, "p", 0, MONDAY + sent * 1000) as any;
      const { count, level, of, coins, done } = standing(levels, sent);
      expect({ sent, count: goals[0].steps[0].count, of: goals[0].steps[0].of, level: goals[0].level, done: goals[0].done, coins: currencies[0].balance }).toEqual({ sent, count, of, level, done, coins });
    }
  }),
);

it("draws the arcs of the ring as the app does", () => {
  for (const levels of [1, 3, 5])
    for (let level = 0; level <= levels; level++) {
      const lit = arcsOf(levels, level).filter(({ strokeDasharray }) => !strokeDasharray.startsWith("0 "));
      expect(lit).toHaveLength(level);
      for (const { strokeDasharray } of lit) expect(strokeDasharray.split(" ")[0]).toBe(ringOf(levels, level).all.split(" ")[0]);
    }
});

it("says the sentence of the API, also after the page has put another badge into it", () => {
  const html = build(undefined, true)[fileOf("/achievements")]!;
  const plain = (text: string) => text.replaceAll("&quot;", '"').replaceAll("&#x27;", "'");
  for (const levels of Object.keys(LADDERS).map(Number)) {
    const line = plain(new RegExp(`data-reads="${levels}"[^>]*>(.*?)</p>`).exec(html)![1]!);
    for (const badge of BADGES) {
      // The script writes the first and the last piece of code again.
      const codes = [...line.matchAll(/<code>(.*?)<\/code>/g)];
      const said = line.replace(/<code>(.*?)<\/code>/g, (all, _, at: number) => (at === codes[0]!.index ? `\`${badge.on}\`` : at === codes.at(-1)!.index ? `\`${badge.icon}\`` : all.replace(/<\/?code>/g, "`")));
      expect(said).toBe(goalInWords(goal.parse(goalOf(badge, levels))));
    }
  }
});

it("tells the week of three quests as the engine counts it", () =>
  inside("market-week", (store) => {
    expect(saveSetup(store, setup.parse({ goals: QUESTS.map((one) => ({ ...one, steps: [...one.steps] , ...("after" in one && { after: [...one.after] }) })) }), MONDAY)).toMatchObject({ saved: true });
    const page = weekOf(PUZZLES);
    PUZZLES.forEach((many, day) => {
      const at = MONDAY + day * DAY;
      for (let i = 0; i < many; i++) send(store, "puzzle_done", at + i * 60_000);
      const read = readProgress(store, "p", 0, at + 3_600_000) as any;
      const count = (key: string) => read.goals.find((one: any) => one.goal === key).steps[0].count;
      const open = read.goals.find((one: any) => one.goal === "ten-puzzles").done;
      expect({ day, told: { day: count("three-today"), week: count("fifteen-a-week"), room: open ? count("secret-room") : null } }).toEqual({ day, told: page[day] });
    });
  }));
