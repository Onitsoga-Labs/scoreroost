import type { Simulate } from "../schemas";
import { balanceOf } from "./currency";
import { levelOf } from "./level";
import { DAY, mondayOf } from "./day";
import { seen } from "./player";
import { type Action, applyActions } from "./progress";
import { fromNothing, madeUp } from "./replay";
import { overBudget } from "./score";
import { planSetup, rulesOf } from "./setup";
import type { Store } from "./store";
import { rowOf, standingOf } from "./streak";
import type { Room } from "../guard";

/**
 * Made-up kinds of players, day by day, on the setup of a test app or a draft of it. Nothing is left to chance, so the same request
 * gives the same answer. The clock runs over the days inside a transaction that is always undone. No timer runs.
 */

export const MOST_ACTIONS = 5000; // In one request: the object answers nobody while it runs.
const DAYS_SHOWN = 30;
const APART = 5 * 60_000;
/** From this many times on, one kind of player earns so much more than another that we say it. */
const FAR_APART = 20;

/** `plays` percent of the days, spread evenly, the first day among them. */
export const playsOn = (plays: number, day: number) => Math.ceil(((day + 1) * plays) / 100) > Math.ceil((day * plays) / 100);
const playDays = (plays: number, days: number) => Math.ceil((days * plays) / 100);
const timesADay = ({ actions }: Simulate["players"][number]) => actions.reduce((sum, { times }) => sum + times, 0);

/** The actions of one day, in turns: each action once, then those that come more often, and so on. */
function inTurns(actions: Simulate["players"][number]["actions"]) {
  const day: Action[] = [];
  for (let turn = 0; ; turn++) {
    const due = actions.filter(({ times }) => times > turn);
    if (!due.length) return day;
    day.push(...due.map(({ name, amount }) => ({ name, amount })));
  }
}

function play(store: Store, { days, players }: Simulate, start: number) {
  fromNothing(store);
  const setup = rulesOf(store);
  const currencies = setup.currencies.filter(({ off }) => !off);
  const streaks = setup.streaks.filter(({ off }) => !off);
  const shown = Math.min(days, DAYS_SHOWN);
  // The days that the answer has, spread evenly. The last one is always among them.
  const show = new Set(Array.from({ length: shown }, (_, i) => Math.round(((i + 1) * days) / shown)));
  const kinds = players.map((kind, i) => ({
    ...kind,
    who: madeUp(store, i + 1, start),
    day: inTurns(kind.actions),
    goals: 0,
    balances: new Map<string, number>(),
    /** For each currency with levels: the level, and the day on which it was reached. */
    rose: new Map<string, { level: number; day: number }>(),
    lines: [] as object[],
  }));

  for (let day = 1; day <= days; day++) {
    const midnight = start + (day - 1) * DAY;
    for (const kind of kinds) {
      if (playsOn(kind.plays, day - 1)) {
        for (const [i, action] of kind.day.entries()) {
          const at = midnight + DAY / 2 + i * APART;
          kind.goals += applyActions(store, kind.who, { actions: [action], at, before: seen(store, kind.who.number, at) }, at).goals.length;
        }
      }
      const levels: Record<string, number> = {};
      for (const currency of currencies) {
        const balance = balanceOf(store, kind.who.number, currency.id);
        kind.balances.set(currency.key, balance);
        const { level } = levelOf(currency.levels, balance);
        if (level === null) continue;
        levels[currency.key] = level;
        if (level > (kind.rose.get(currency.key)?.level ?? 1)) kind.rose.set(currency.key, { level, day });
      }
      if (!show.has(day)) continue;
      kind.lines.push({
        day,
        balances: Object.fromEntries(kind.balances),
        levels,
        goals: kind.goals,
        streak: Object.fromEntries(streaks.map((streak) => [streak.key, standingOf(streak, rowOf(store, kind.who.number, streak.id), midnight + DAY - 1, 0).run])),
      });
    }
  }

  return { players: kinds.map(({ name, lines }) => ({ name, days: lines })), warnings: warningsOf(setup, currencies, kinds, days) };
}

type Kind = Simulate["players"][number] & { balances: Map<string, number>; rose: Map<string, { level: number; day: number }> };

/** What a person should look at, in plain words. */
function warningsOf({ rules }: ReturnType<typeof rulesOf>, currencies: ReturnType<typeof rulesOf>["currencies"], kinds: Kind[], days: number) {
  const warnings: string[] = [];
  const long = Math.max(7, Math.ceil(days / 2)); // So many days without a new level are too many.
  for (const { key, levels, earn } of currencies) {
    if (levels) {
      const last = "steps" in levels ? levels.steps.length + 1 : null;
      for (const kind of kinds) {
        const { level, day } = kind.rose.get(key) ?? { level: 1, day: 0 };
        if (level === last) {
          if (day < days) warnings.push(`\`${kind.name}\` reaches the last level of \`${key}\` on day ${day} of ${days}.`);
        } else if (kind.balances.get(key)! > 0 && days - day >= long) {
          warnings.push(`\`${kind.name}\` gains no new \`${key}\` level ${day ? `after day ${day}` : `in ${days} days`}.`);
        }
      }
    }
    const earned = kinds.map((kind) => ({ name: kind.name, balance: kind.balances.get(key)! })).filter(({ balance }) => balance > 0).sort((a, b) => b.balance - a.balance);
    const [most, least] = [earned[0], earned.at(-1)];
    const times = most ? Math.floor(most.balance / least!.balance) : 0;
    if (times >= FAR_APART) warnings.push(`\`${most!.name}\` earns ${times.toLocaleString("en-US")} times as much \`${key}\` as \`${least!.name}\`.`);

    const first = !levels ? null : "steps" in levels ? levels.steps[0]! : levels.first;
    for (const { on, each, day_cap } of earn) {
      if (day_cap !== null || each < 0) continue; // A penalty cannot be farmed.
      const byRule = rules.some((rule) => !rule.off && !rule.trial && rule.do.some(({ act, app }) => act === on && app === undefined));
      const much = first !== null && kinds.some(({ actions }) => actions.some(({ name, amount, times }) => name === on && each * amount * times > first));
      if (byRule || much) warnings.push(`\`${key}\` has no daily cap for \`${on}\`.`);
    }
  }
  return warnings;
}

/** A draft is refused with the words of a save. `apps` and `pictures` are as `saveSetup` takes them. */
export function simulate(store: Store, sent: Simulate, budget: Room, now: number, apps?: Map<string, string>, pictures?: string[]) {
  const actions = sent.players.reduce((sum, kind) => sum + playDays(kind.plays, sent.days) * timesADay(kind), 0);
  if (actions > MOST_ACTIONS) return { refused: "too_many_events" as const };
  const over = overBudget(store, budget, now);
  if (over) return over;
  const said = store.undone(() => {
    if (sent.setup) {
      const plan = planSetup(store, sent.setup, apps, pictures);
      if ("refused" in plan) return plan;
      plan.write();
    }
    // Day 1 is the next Monday, so that weeks fall the same way whenever it is asked in one week.
    return play(store, sent, mondayOf(now) + 7 * DAY);
  });
  store.change(now, () => {}); // The rows that were written, and then undone, count against today.
  return said;
}
