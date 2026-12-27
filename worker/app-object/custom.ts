import type { Condition, Effect, Gift, RuleInput, Side } from "../schemas";
import { type Who, balanceOf } from "./currency";
import { levelOf } from "./level";
import { changeCounter, counterValue, sameSpan } from "./counter";
import { countsWith, passed } from "./goal";
import { hasTemplate, tell } from "./inbox";
import { ratingOf } from "./ladder";
import { tierOf } from "./league";
import { queue } from "./outbox";
import { segmentsOf } from "./segment";
import { type Rules, rulesOf } from "./setup";
import { rowOf, standingOf } from "./streak";
import type { Store } from "./store";

/**
 * A developer's own rules: when an action arrives and a condition holds, do what the rule says. A rule is data that we
 * read ourselves. Nothing of it is ever run as code, or made into SQL.
 */

export type Rule = RuleInput & { id: number };

/** The most rules that one event may start. The save refuses more rules than this on one action. */
export const MOST_RUNS = 20;

/** Whether the actions of one event would start more rules than an event may. Rules on trial count, because they are checked too. */
export function tooMany(store: Store, actions: { name: string }[]) {
  const names = new Set(actions.map(({ name }) => name));
  // One action alone cannot: the save refuses that. So most events read nothing here.
  return names.size > 1 && rulesOf(store).rules.filter(({ off, on }) => !off && names.has(on)).length > MOST_RUNS;
}

/** What the rules of one event did. `away` is what goes to other apps of the studio, one line for each app and action. */
export type Ran = { rules: string[]; trials: string[]; acts: Map<string, number>; away: Map<string, { app: string; action: string; amount: number }>; counters: Map<string, number> };
export const nothingRan = (): Ran => ({ rules: [], trials: [], acts: new Map(), away: new Map(), counters: new Map() });
export const ranAnswer = ({ rules, trials, acts, away, counters }: Ran) => ({
  rules,
  trials,
  acts: [...[...acts].map(([action, amount]) => ({ action, amount })), ...away.values()],
  counters: [...counters].map(([counter, value]) => ({ counter, value })),
});

/** What the event is to its rules: the player, their own offset from UTC, its own moment, the moment by our clock, and their last day before it: segment.ts. */
type Moment = { player: Who; offset: number; at: number; now: number; before?: string | null };

/** The number behind a name of a condition, as it is now. A name is checked when the setup is saved. A test holds segment.ts against it. */
export function read(store: Store, setup: Rules, name: string, { player: { number }, offset, at, now, before }: Moment) {
  const [kind, key] = name.split(".") as [string, string];
  const named = <Item extends { key: string }>(list: Item[]) => list.find((one) => one.key === key)!;
  if (kind === "counter") return counterValue(store, named(setup.counters), number, now);
  if (kind === "balance") return balanceOf(store, number, named(setup.currencies).id);
  if (kind === "level") {
    const currency = named(setup.currencies);
    return levelOf(currency.levels, balanceOf(store, number, currency.id)).level!;
  }
  if (kind === "streak") {
    const streak = named(setup.streaks);
    return standingOf(streak, rowOf(store, number, streak.id), now, offset).run;
  }
  if (kind === "tier") return tierOf(store, number, named(setup.leagues));
  if (kind === "rating") return ratingOf(store, number, named(setup.ladders).id);
  if (kind === "segment") return segmentsOf(store, setup, [named(setup.segments)], number, now, before).length;
  const goal = named(setup.goals);
  const [row] =
    goal.for !== "player"
      ? [countsWith(store, [goal], number).of(goal)].map((row) => row && { level: row.level, period: null })
      : store.all<{ level: number; period: string | null }>("SELECT level, period FROM progress WHERE player = ? AND rule = ?", number, goal.id);
  // A goal that starts again is at 0 for an event of a later period than its last count.
  return row && !passed(goal, row.period, at) ? row.level : 0;
}

const COMPARE = {
  "=": (a: number, b: number) => a === b,
  "!=": (a: number, b: number) => a !== b,
  "<": (a: number, b: number) => a < b,
  "<=": (a: number, b: number) => a <= b,
  ">": (a: number, b: number) => a > b,
  ">=": (a: number, b: number) => a >= b,
};

/** A condition is 5 levels deep at most (schemas.ts), so this cannot fill the stack. */
export function holds(when: Condition, value: (side: Side) => number): boolean {
  if (Array.isArray(when)) return COMPARE[when[1]](value(when[0]), value(when[2]));
  if ("all" in when) return when.all.every((one) => holds(one, value));
  if ("any" in when) return when.any.some((one) => holds(one, value));
  return !holds(when.not, value);
}

/** Whether a rule with `once` has run in this day, this week or ever. A run on trial does not use up the real one. The real one stands also while the rule is on trial, or it would come a second time after it. */
function ranBefore(store: Store, player: number, { id, once, trial }: Rule, now: number) {
  if (once === "always") return false;
  const [row] = store.all<{ at: number; trial: number }>("SELECT at, trial FROM ran WHERE player = ? AND rule = ?", player, id);
  return !!row && row.trial <= Number(trial) && (once === "ever" || sameSpan(once, row.at, now));
}

/**
 * Runs the rules that listen to one action, in the order in which they were made. Each effect is done before the next one is looked at.
 * `act` counts an action as an event does, for streaks, currencies, goals and leagues. It is not this function, so a rule never starts a rule.
 * `send` takes an `act` that names another app: worker/studio.ts.
 */
export function runRules(
  store: Store,
  setup: Rules,
  listening: Rule[],
  amount: number,
  when: Moment,
  act: (action: string, amount: number) => void,
  send: (app: string, action: string, amount: number) => void,
  pay: (gives: Gift[], why: string) => void,
  ran: Ran,
) {
  const { player, now } = when;
  // A name is read once, until something changes.
  const known = new Map<string, number>();
  const value = (side: Side) => {
    if (typeof side === "number") return side;
    if (side === "amount") return amount;
    let found = known.get(side);
    if (found === undefined) known.set(side, (found = read(store, setup, side, when)));
    return found;
  };
  const by = (sent: Effect["amount"]) => (sent === "amount" ? amount : sent!);
  const change = (key: string, to: { add?: number; set?: number }) => {
    const counter = setup.counters.find((one) => one.key === key)!;
    // One that is off keeps its last value.
    if (counter.off) return;
    const { value, changed } = changeCounter(store, player.number, counter, to, now);
    if (changed) ran.counters.set(key, value);
  };

  for (const rule of listening) {
    if (ranBefore(store, player.number, rule, now)) continue;
    if (rule.when && !holds(rule.when, value)) continue;
    if (rule.once !== "always") {
      store.all("INSERT INTO ran (player, rule, at, trial) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, trial = excluded.trial", player.number, rule.id, now, Number(rule.trial));
    }
    if (rule.trial) {
      store.all("INSERT INTO trial (rule, times, last) VALUES (?, 1, ?) ON CONFLICT DO UPDATE SET times = times + 1, last = excluded.last", rule.id, now);
      ran.trials.push(rule.key);
      continue;
    }
    ran.rules.push(rule.key);
    for (const effect of rule.do) {
      if (effect.add !== undefined) change(effect.add, { add: by(effect.amount) });
      else if (effect.set !== undefined) change(effect.set, { set: effect.to! });
      else if (effect.app !== undefined) send(effect.app, effect.act!, by(effect.amount));
      else if (effect.points !== undefined) pay([{ currency: effect.points, amount: by(effect.amount) }], `rule:${rule.key}`);
      else if (effect.item !== undefined) pay([{ item: effect.item, amount: by(effect.amount) }], `rule:${rule.key}`);
      else if (effect.act !== undefined) {
        act(effect.act, by(effect.amount));
        ran.acts.set(effect.act, (ran.acts.get(effect.act) ?? 0) + by(effect.amount));
      } else if (effect.message !== undefined) {
        if (hasTemplate(store, "rule", effect.message)) tell(store, { player: player.number, kind: "rule", of: effect.message, key: `rule ${rule.key} ${effect.message}`, data: { rule: rule.key }, ends: Infinity, loud: true }, now);
      } else queue(store, "rule.tell", { rule: rule.key, title: rule.title, tell: effect.tell!, player: player.id, amount }, now);
      known.clear();
    }
  }
}

/** How often each rule that was on trial would have run. */
export const readTrials = (store: Store) =>
  store
    .all<{ rule: string; title: string; times: number; last: number }>("SELECT key AS rule, title, times, last FROM trial JOIN mechanic ON mechanic.id = trial.rule ORDER BY trial.rule")
    .map(({ last, ...line }) => ({ ...line, last_at: new Date(last).toISOString() }));

/* ---- The life of the data: deletion, merging, the person's copy, the export and the restore ---- */

/** When a player's rules with `once` ran goes with the player. The counts of the trials name nobody, and stay. */
export const removeRan = (store: Store, player: number) => void store.all("DELETE FROM ran WHERE player = ?", player);

/** For a merge: what one of the two ran, the player has run. Of two runs of one rule, the later one stays, and a real one before a trial. */
export function joinRan(store: Store, player: number, guest: number) {
  store.all(
    `INSERT INTO ran (player, rule, at, trial) SELECT ?1, rule, at, trial FROM ran WHERE player = ?2
     ON CONFLICT DO UPDATE SET at = excluded.at, trial = excluded.trial WHERE excluded.trial < trial OR (excluded.trial = trial AND excluded.at > at)`,
    player,
    guest,
  );
}

/** A player's runs, by the keys of the rules. A list that is empty is left out. */
export function ranHoldings(store: Store, player: number) {
  const ran = store
    .all<{ key: string; at: number; trial: number }>("SELECT key, at, trial FROM ran JOIN mechanic ON mechanic.id = ran.rule WHERE player = ? ORDER BY ran.rule", player)
    .map(({ key, at, trial }) => ({ rule: key, at: new Date(at).toISOString(), ...(trial && { trial: true as const }) }));
  return ran.length ? { ran } : {};
}

export const trialLines = (store: Store) => readTrials(store).map(({ title: _, ...trial }) => ({ trial }));

/* A row that is there stays as it is, so the same piece twice changes nothing. */
export function restoreRan(store: Store, player: number, ran: { rule: string; at: number; trial?: true }[], idOf: (key: string) => number) {
  for (const { rule, at, trial } of ran) store.all("INSERT INTO ran (player, rule, at, trial) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", player, idOf(rule), at, Number(!!trial));
}

export function restoreTrial(store: Store, { rule, times, last_at }: { rule: string; times: number; last_at: number }, idOf: (key: string) => number) {
  store.all("INSERT INTO trial (rule, times, last) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", idOf(rule), times, last_at);
}
