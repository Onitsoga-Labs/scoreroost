import { z } from "zod";
import { TIMES, type Time } from "../end-dates";
import { looksOf } from "../looks";
import * as s from "../schemas";
import { type OwnWords, ownAfter } from "../clef-words";
import { configLines, restoreConfig } from "./config";
import { type Currency, type Who, balanceOf, earn, restoreFlow } from "./currency";
import { levelOf } from "./level";
import { counterHoldings, counterLines, removeCounters, restoreCounters, sharedCounterLines } from "./counter";
import { nothingRan, ranAnswer, ranHoldings, removeRan, restoreRan, restoreTrial, runRules, trialLines } from "./custom";
import { MOST } from "./day";
import { saveSigning, signingLine } from "./waiting";
import { drawOf, drawSize, drawnOn } from "./draw";
import { type Goal, type Progress, type Reached, countGoals, countsWith, giveLevels, levelsOf, passed, progressOfPlayer, removeGoals, setProgress, takesGames, uncheckedOf } from "./goal";
import { giveAll } from "./items";
import { type Counted, countLeagues, leagueLines } from "./league";
import { queueAway } from "./outbox";
import { feedbackOn } from "./feedback";
import { friendsMode, onlineOn, restoreMode, restoreOnline } from "./friends";
import { restoreSetting, savesLine } from "./saves";
import { checksSent, ownWording, saveWording } from "./name-check";
import { type Parts, savePart } from "./parts";
import { platformsShown } from "./platforms";
import { type NameRow, allNumbered, named, namesOn } from "./player";
import { type Rules, guestDays, noticeAt, rulesOf, saveRule, shorterTimes, timesOf, sentCounter, sentCurrency, sentGoal, sentLeague, sentListed, sentRule, sentSegment, sentStreak } from "./setup";
import { type Refusal, playerCall } from "./score";
import { joinedOf } from "./sign-ins";
import { countsVisitors } from "./stats";
import { saveSignIn, signInAfter, signInNow } from "./sign-in-setup";
import { type Streak, mark, removeStreaks, rowOf, standingOf } from "./streak";
import { DAY, type Store, dateOf, iso, numberOf } from "./store";
import { type TEAM_LINE, restoreTeam, teamHoldings, teamSize } from "./team";
import { saidYes, studioFrom } from "../studio";
import type { Room } from "../guard";
import { DAILY_DRAW } from "../numbers";

/** Everything that a player has besides their entries: what an event adds to it, what a read says, and how it is copied and removed. */

export type Action = z.output<typeof s.action>;

/** Gives or takes points, for a goal or a rule. A currency that is off counts nothing. `count` hears what was added. */
const payer = (store: Store, player: Who, currencies: Currency[], now: number, count?: (currency: Currency, added: number) => void) => (gives: s.Gift[], why: string) => {
  // One after the other, because an answer also names a currency of which nothing came: the player has the most of it.
  for (const give of gives) {
    const gave = giveAll(store, player, [give], why, now);
    if (!count) continue;
    const named = "currency" in give && currencies.find((one) => one.key === give.currency && !one.off);
    if (named) count(named, 0);
    for (const [kind, id, added] of gave) if (kind === "currency") count(currencies.find((one) => one.id === id)!, added);
  }
};

/** What each level of a goal gives: points, and a freeze for a streak. An event, a gift by hand and a merge pay the same. */
export function payLevels(store: Store, player: Who, levels: Reached[], { currencies, streaks }: Pick<Rules, "currencies" | "streaks">, now: number, pay = payer(store, player, currencies, now), freeze = (streak: Streak) => mark(store, player.number, streak, now, 0, now, true)) {
  for (const { goal } of levels) {
    pay(goal.gives, `goal:${goal.key}`);
    const streak = streaks.find(({ key, off }) => key === goal.freeze && !off);
    if (streak) freeze(streak);
  }
}

function totalsOf(actions: Action[]) {
  const totals = new Map<string, number>();
  for (const { name, amount } of actions) totals.set(name, (totals.get(name) ?? 0) + amount);
  return totals;
}
/** What an answer says of a streak that the event moved, and of a level that it reached: enough to show it at once. */
function movedStreak(store: Store, player: number, streak: Streak, now: number, offset: number) {
  const { last: _, ...standing } = standingOf(streak, rowOf(store, player, streak.id), now, offset);
  return { streak: streak.key, ...uncheckedOf(streak), ...standing };
}
const reachedGoal = (store: Store, { goal, level }: Reached) => ({ goal: goal.key, level, title: goal.title, ...uncheckedOf(goal), ...looksOf(store.origin, "goal", goal) });

/** The first of these actions that no streak and no achievement with `unchecked` counts. A game may not send that one. */
export function notForGames(store: Store, actions: Action[]) {
  const { streaks, goals } = rulesOf(store);
  const taken = new Set([...streaks.filter(takesGames).map(({ on }) => on), ...goals.filter(takesGames).flatMap(({ steps }) => steps.map(({ on }) => on))]);
  return actions.find(({ name }) => !taken.has(name))?.name;
}

/**
 * The actions that a game sent itself, with the secret of its player. Anybody can make them up. So they move the streaks and the achievements with `unchecked` and
 * nothing else: no currency, level, counter, league, rule or other app, and no streak or achievement without the mark that counts the same action.
 * Such an achievement gives nothing but a freeze for such a streak, because a save refuses the rest: `paysFaked` in setup.ts.
 */
export function applyFromGame(store: Store, player: Who, { actions, at, utc_offset: offset = 0 }: { actions: Action[]; at: number; utc_offset?: number }, now: number) {
  const { streaks, goals } = rulesOf(store);
  const open = streaks.filter(takesGames);
  const totals = totalsOf(actions);
  const marked = new Set(open.filter(({ on }) => totals.has(on)));
  for (const streak of marked) mark(store, player.number, streak, at, offset, now);
  const reached = countGoals(store, goals, player, totals, at, now, true);
  for (const { goal } of reached) {
    const streak = open.find(({ key }) => key === goal.freeze);
    if (!streak) continue;
    mark(store, player.number, streak, at, offset, now, true);
    marked.add(streak);
  }
  return { streaks: open.filter((one) => marked.has(one)).map((one) => movedStreak(store, player.number, one, now, offset)), goals: reached.map((one) => reachedGoal(store, one)) };
}

/**
 * Applies the actions of one event: streaks, then goals, then what they and the currencies give, then leagues, then the developer's
 * own rules. Says what happened. An action that nothing listens to does nothing. Call it only inside `store.change`, after the event's key is stored.
 * `from` is the app that sent the action, when it came from another app of the studio. `before` is the last day of the player before this event, as `seen` says it.
 */
export function applyActions(store: Store, player: Who, { actions, at, utc_offset: offset = 0, from, before }: { actions: Action[]; at: number; utc_offset?: number; from?: string; before: string | null }, now: number) {
  const setup = rulesOf(store);
  const { streaks, currencies, goals, counters, rules, leagues } = setup;
  const totals = totalsOf(actions);

  const marked = new Set<number>();
  const reached: Reached[] = [];
  const added = new Map<Currency, number>();
  const count = (currency: Currency, amount = 0) => added.set(currency, (added.get(currency) ?? 0) + amount);
  const inLeagues = new Map<string, Counted>();
  const pay = payer(store, player, currencies, now, count);

  /** Counts actions on everything that listens to them, but not on rules. An event does this, and so does the `act` of a rule. */
  const give = (totals: Map<string, number>) => {
    for (const streak of streaks) {
      if (streak.off || !totals.has(streak.on)) continue;
      mark(store, player.number, streak, at, offset, now);
      marked.add(streak.id);
    }
    const levels = countGoals(store, goals, player, totals, at, now);
    for (const currency of currencies) {
      if (currency.off) continue;
      for (const rule of currency.earn) {
        const times = totals.get(rule.on);
        if (times) count(currency, earn(store, player, currency, rule, times, at, now)?.added);
      }
    }
    payLevels(store, player, levels, setup, now, pay, (streak) => {
      mark(store, player.number, streak, at, offset, now, true);
      marked.add(streak.id);
    });
    countLeagues(store, leagues, player, totals, now, inLeagues);
    reached.push(...levels);
  };

  const listening = rules.filter(({ off, on }) => !off && totals.has(on));
  const ran = nothingRan();
  // Only for a player who said yes here. And what came from another app goes no further, so no loop goes from app to app.
  let yes: boolean | undefined;
  const send = (app: string, action: string, amount: number) => {
    if (from !== undefined || !(yes ??= saidYes(store, player.number))) return;
    const before = ran.away.get(`${app} ${action}`)?.amount ?? 0;
    ran.away.set(`${app} ${action}`, { app, action, amount: Math.min(1e9, before + amount) }); // As much as one action of an event can carry.
  };
  if (!listening.length) give(totals);
  else {
    // A rule sees what its action did, and not yet what the next one does. So one action after the other.
    for (const [action, amount] of totals) {
      give(new Map([[action, amount]]));
      const mine = listening.filter(({ on }) => on === action);
      runRules(store, setup, mine, amount, { player, offset, at, now, before }, (name, amount) => give(new Map([[name, amount]])), send, pay, ran);
    }
  }
  // In the same change as the event. The object's alarm delivers them.
  for (const line of ran.away.values()) queueAway(store, { ...line, player: player.id }, now);

  return {
    streaks: streaks
      .filter(({ id }) => marked.has(id))
      .map((streak) => movedStreak(store, player.number, streak, now, offset)),
    points: [...added]
      .filter(([, amount]) => amount)
      .map(([currency, amount]) => {
        const balance = balanceOf(store, player.number, currency.id);
        return { currency: currency.key, amount, balance, level: levelOf(currency.levels, balance).level };
      }),
    goals: reached.map((one) => reachedGoal(store, one)),
    ...(leagues.some(({ off }) => !off) && { leagues: [...inLeagues.values()] }),
    // What the developer's own rules did. An app without counters and rules hears nothing of them.
    ...((counters.length || rules.length) && ranAnswer(ran)),
  };
}

/* ---- Reads ---- */

/** How far a player is with everything. Null is a player that we have nothing about. `open` leaves out secret goals that they do not have yet. */
function progressOf(store: Store, player: number | null, offset: number, now: number, open = false) {
  const { streaks, currencies, goals, counters, leagues } = rulesOf(store);
  const mine: Map<number, Progress> = player === null ? new Map() : progressOfPlayer(store, player);
  const { of } = countsWith(store, goals, player);
  const rowFor = (one: Goal) => (one.for === "player" ? mine.get(one.id) : of(one));
  const drawn = drawnOn(store, goals, now);
  const rare = new Map(store.all<{ rule: number; level: number; count: number }>("SELECT rule, level, count FROM rare").map(({ rule, level, count }) => [`${rule}:${level}`, count]));

  const goal = (one: Goal) => {
    // A goal for everyone or for a team shows the count and the levels of all of them, not what one player added.
    const row = rowFor(one);
    // A goal that starts again shows 0 when its period has passed.
    const at = row && !passed(one, row.period, now) ? row : undefined;
    const level = at?.level ?? 0;
    const levels = levelsOf(one);
    return {
      goal: one.key,
      title: one.title,
      ...uncheckedOf(one),
      ...drawOf(one, drawn, now),
      ...looksOf(store.origin, "goal", one),
      // With levels, `of` is what the next one needs.
      steps: one.steps.map((step, i) => ({ on: step.on, count: at?.counts[i] ?? 0, of: one.levels?.[Math.min(level, levels - 1)] ?? step.count })),
      level,
      levels,
      done: level >= levels,
      done_at: iso(at?.done),
      // How many players have the level that this one has, or the first one.
      rare: rare.get(`${one.id}:${Math.max(1, level)}`) ?? 0,
      secret: one.secret,
      starts: iso(one.starts),
      ends: iso(one.ends),
      resets: one.resets,
      for: one.for,
    };
  };

  return {
    streaks: streaks
      .filter(({ off }) => !off)
      .map((streak) => ({ streak: streak.key, title: streak.title, ...uncheckedOf(streak), ...looksOf(store.origin, "streak", streak), every: streak.every, ...standingOf(streak, player === null ? null : rowOf(store, player, streak.id), now, offset) })),
    currencies: currencies
      .filter(({ off }) => !off)
      .map((currency) => {
        const balance = player === null ? 0 : balanceOf(store, player, currency.id);
        return { currency: currency.key, title: currency.title, ...looksOf(store.origin, "currency", currency), balance, ...levelOf(currency.levels, balance) };
      }),
    // A secret goal that the player ever had is no secret to them, also when it has started again.
    goals: goals.filter((one) => !one.off && !(open && one.secret && !rowFor(one)?.best)).map(goal),
    ...(leagues.some(({ off }) => !off) && { leagues: leagueLines(store, leagues, player, now) }),
    ...(counters.some(({ off }) => !off) && { counters: counterLines(store, counters, player, now, open) }),
  };
}

const playerOf = (store: Store, id: string) => store.all<NameRow & { number: number }>("SELECT number, handle, name, name_tag, name_late FROM player WHERE external_id = ?", id)[0];

/** For the developer's server. */
export function readProgress(store: Store, id: string, offset: number, now: number) {
  const player = playerOf(store, id);
  return player ? { player: id, ...named(player, allNumbered(store)), ...progressOf(store, player.number, offset, now) } : { refused: "no_player" as const };
}

/** A page of a player's ledger, newest first by time: a merge gives old lines high numbers. Nothing past its end date, also before the cleanup takes it.
 * shortcut: a page reads all of the player's lines to sort them by time. Add an index on (player, at) when one player's ledger grows large. */
export function pointsLines(store: Store, id: string, { currency, limit, from = [Number.MAX_SAFE_INTEGER, 0, 0] }: s.PointsPart, now: number) {
  const player = playerOf(store, id);
  if (!player) return { refused: "no_player" as const };
  // Also of a currency that is off: the lines are still there.
  const rule = currency === undefined ? null : rulesOf(store).currencies.find((one) => one.key === currency)?.id;
  if (rule === undefined) return { refused: "unknown_currency" as const };
  const rows = store.all<{ rule: number; key: string; number: number; amount: number; why: string; at: number }>(
    `SELECT rule, key, number, amount, why, at FROM ledger JOIN rule ON rule.id = ledger.rule
     WHERE player = ? AND rule = ifnull(?, rule) AND at >= ? AND (at, rule, number) < (?, ?, ?) ORDER BY at DESC, rule DESC, number DESC LIMIT ?`,
    player.number,
    rule,
    oldestLine(store, now),
    ...from,
    limit,
  );
  const last = rows.at(-1);
  return {
    player: id,
    lines: rows.map(({ key, amount, why, at }) => ({ currency: key, amount, reason: why, at: iso(at) })),
    next: rows.length === limit ? `${last!.at}.${last!.rule}.${last!.number}` : null,
  };
}

/** For the developer's own page: the progress, with the last lines of each balance. Days are those of UTC. Null is a player that we have nothing about. */
export function readPlayer(store: Store, id: string, now: number) {
  const player = playerOf(store, id);
  if (!player) return null;
  const { currencies, ...rest } = progressOf(store, player.number, 0, now);
  const ids = new Map(rulesOf(store).currencies.map(({ key, id }) => [key, id]));
  // Our page counts the days since the last one that counted, so it must know when a day starts.
  const starts = new Map(rulesOf(store).streaks.map((one) => [one.key, one.day_starts]));
  // Our page says so before a change: this one is not the player's own.
  const shared = new Set(rulesOf(store).counters.flatMap((one) => (one.for === "everyone" ? [one.key] : [])));
  // A goal for everyone or for a team cannot be taken back from one player, so the page offers that for no such goal.
  const together = new Set(rulesOf(store).goals.flatMap((one) => (one.for !== "player" ? [one.key] : [])));
  return {
    ...rest,
    streaks: rest.streaks.map((one) => (starts.get(one.streak) ? { ...one, day_starts: starts.get(one.streak)! } : one)),
    goals: rest.goals.map((one) => (together.has(one.goal) ? { ...one, shared: true as const } : one)),
    ...(rest.counters && { counters: rest.counters.map((one) => (shared.has(one.counter) ? { ...one, shared: true as const } : one)) }),
    currencies: currencies.map((one) => ({
      ...one,
      // By time first, as in `pointsLines`: a merge gives old lines high numbers.
      lines: store
        .all<{ number: number; amount: number; why: string; at: number }>("SELECT number, amount, why, at FROM ledger WHERE player = ? AND rule = ? ORDER BY at DESC, number DESC LIMIT 10", player.number, ids.get(one.currency)!)
        .map((line) => ({ ...line, at: iso(line.at) })),
    })),
  };
}

/** For the player themself, on a page: never the developer's id, and no secret goal before they have it. */
export function readPublicProgress(store: Store, id: string, offset: number, now: number) {
  const player = playerOf(store, id);
  return { handle: player?.handle ?? null, ...(player && { ...named(player, allNumbered(store)), ...joinedOf(store, player.number) }), ...progressOf(store, player?.number ?? null, offset, now, true) };
}

/* ---- The life of the data: deletion, the person's copy, the export and the restore ---- */

/** Every row about one player in the tables of streaks, currencies, goals, counters and rules. */
export function removeProgress(store: Store, player: number) {
  removeStreaks(store, player);
  removeGoals(store, player);
  removeCounters(store, player);
  removeRan(store, player);
  store.all("DELETE FROM balance WHERE player = ?", player);
  store.all("DELETE FROM ledger WHERE player = ?", player);
}

/**
 * Gives a player a goal by hand, up to a level, with all that an event would have given for it. What they have already is not given again.
 * It counts as one event, the same key counts once, and it never makes a player.
 */
export function giveGoal(store: Store, id: string, key: string, level: number, sent: string, budget: Room, now: number) {
  return playerCall(store, "goal", id, sent, budget, now, (number): (Refusal & { goal: string }) | { duplicate: false; goal: string; level: number; given: boolean } => {
    const setup = rulesOf(store);
    const goal = setup.goals.find((one) => one.key === key && !one.off);
    if (!goal) return { refused: "unknown_goal", goal: key };
    if (goal.for !== "player") return { refused: "goal_for_everyone", goal: key };
    if (level > levelsOf(goal)) return { refused: "unknown_level", goal: key };
    const player = { number, id };
    const has = giveLevels(store, goal, player, level, now);
    payLevels(store, player, has.reached, setup, now);
    return { duplicate: false, goal: key, level: has.level, given: has.reached.length > 0 };
  });
}

/**
 * Takes a goal back from a player: its counts, its level and their part of `rare`. What it gave stays with them.
 * They can earn it again, and are paid again.
 */
export function removeGoal(store: Store, id: string, key: string, now: number) {
  return store.change(now, () => {
    const goal = rulesOf(store).goals.find((one) => one.key === key);
    if (!goal) return { refused: "unknown_goal" as const, goal: key };
    if (goal.for !== "player") return { refused: "goal_for_everyone" as const, goal: key };
    const player = playerOf(store, id);
    if (!player) return { refused: "no_player" as const };
    return { removed: removeGoals(store, player.number, goal.id) };
  });
}

/** What a player has, by the keys of the rules. A list that is empty is left out. */
export function holdingsOf(store: Store, player: number) {
  const streaks = store
    .all<{ key: string; base_json: string | null; days_json: string }>("SELECT key, base_json, days_json FROM streak JOIN rule ON rule.id = streak.rule WHERE player = ? ORDER BY rule", player)
    .map(({ key, base_json, days_json }) => ({ streak: key, base: base_json === null ? null : (JSON.parse(base_json) as z.output<typeof base>), days: JSON.parse(days_json) as string[] }));
  // `top` only where the player had more before: a copy without it would send `level.up` again.
  const balances = store
    .all<{ currency: string; balance: number; top: number | null }>("SELECT key AS currency, amount AS balance, top FROM balance JOIN rule ON rule.id = balance.rule WHERE player = ? ORDER BY rule", player)
    .map(({ top, ...line }) => (top !== null && top > line.balance ? { ...line, top } : line));
  // `period` only of a goal that starts again, and `best` only where the player had a higher level before.
  const goals = store
    .all<{ key: string; counts_json: string; level: number; done: number | null; period: string | null; best: number | null }>("SELECT key, counts_json, level, done, period, best FROM progress JOIN rule ON rule.id = progress.rule WHERE player = ? ORDER BY rule", player)
    .map(({ key, counts_json, level, done, period, best }) => ({ goal: key, counts: JSON.parse(counts_json) as number[], level, done_at: iso(done), ...(period !== null && { period }), ...(best !== null && { best }) }));
  return { ...(streaks.length && { streaks }), ...(balances.length && { balances }), ...(goals.length && { goals }), ...counterHoldings(store, player), ...ranHoldings(store, player), ...teamHoldings(store, player) };
}

/** Where a piece of the ledger stopped: the rule and the number of the last line. */
export type LedgerSpot = [rule: number, number: number];

/** A player's ledger lines after a spot, oldest first for each currency. */
export function ledgerOf(store: Store, player: number, [rule, number]: LedgerSpot, since: number, most: number) {
  const rows = store.all<{ rule: number; key: string; number: number; amount: number; why: string; at: number }>(
    "SELECT rule, key, number, amount, why, at FROM ledger JOIN rule ON rule.id = ledger.rule WHERE player = ? AND (rule, number) > (?, ?) AND at >= ? ORDER BY rule, number LIMIT ?",
    player,
    rule,
    number,
    since,
    most,
  );
  const last = rows.at(-1);
  return {
    lines: rows.map(({ key, number, amount, why, at }) => ({ currency: key, number, amount, why, at: iso(at) })),
    next: rows.length === most ? ([last!.rule, last!.number] as LedgerSpot) : null,
  };
}

/** The oldest ledger line that an export or a restore takes. The balance has the older ones in it. */
export const oldestLine = (store: Store, now: number) => now - timesOf(store).ledger_days * DAY;

const linesAfter = (after: number, lines: { id: number; value: object }[]) => lines.filter(({ id }) => id > after).sort((a, b) => a.id - b.id);

/** The rules that are not out yet, in the order they were made, in the form that `POST /v1/setup` takes. */
export function ruleLines(store: Store, after: number) {
  const { streaks, currencies, goals } = rulesOf(store);
  return linesAfter(after, [
    // With the mark, or players could be paid after a restore for what they made up before.
    ...streaks.map((rule) => ({ id: rule.id, value: { streak: { ...sentStreak(rule), was_unchecked: rule.was_unchecked } } })),
    ...currencies.map((rule) => ({ id: rule.id, value: { currency: sentCurrency(rule) } })),
    ...goals.map((rule) => ({ id: rule.id, value: { goal: { ...sentGoal(rule), was_unchecked: rule.was_unchecked } } })),
  ]);
}

/** The same for what the table `mechanic` keeps. It numbers its rows by itself, so it has its own place in an export. */
export function mechanicLines(store: Store, after: number) {
  const { counters, rules, leagues } = rulesOf(store);
  const when = (at?: number) => (at === undefined ? undefined : iso(at));
  return linesAfter(after, [
    // With when its refill ran, or players would get other values after a restore.
    ...counters.map((rule) => ({ id: rule.id, value: { counter: { ...sentCounter(rule), refill_from: when(rule.refill_from), off_at: when(rule.off_at), pauses: rule.pauses?.map((pause) => pause.map(iso)) } } })),
    ...rules.map((rule) => ({ id: rule.id, value: { rule: sentRule(rule) } })),
    ...leagues.map((rule) => ({ id: rule.id, value: { league: sentLeague(rule) } })),
  ]);
}

/** The settings and lists of the parts, before the players, who have things of them. */
export function partLines(store: Store) {
  const setup = rulesOf(store);
  return [
    ...Object.entries(setup.parts).map(([key, value]) => ({ part: { key, value } })),
    ...(Object.keys(s.PART_LISTS) as s.PartList[]).flatMap((list) => setup[list].map((one) => ({ listed: { list, one: sentListed(one) } }))),
  ];
}

/** What belongs to the app and not to a player: the shared counts, the counters for everyone, the counts of the rules on trial, and after how long a guest goes. The rare counts are made again from the players. */
export function appLines(store: Store) {
  const days = guestDays(store);
  const draw = drawSize(store);
  const times = shorterTimes(store);
  const shared = store
    .all<{ key: string; counts_json: string; level: number; done: number | null }>("SELECT key, counts_json, level, done FROM shared JOIN rule ON rule.id = shared.rule ORDER BY rule")
    .map(({ key, counts_json, level, done }) => ({ shared: { goal: key, counts: JSON.parse(counts_json) as number[], level, done_at: iso(done) } }));
  // 90 is the default of the table, so a new app needs no line.
  const studio = studioFrom(store);
  // The switch and the settings, not the names. A restore keeps those of that moment: worker/restore-rules.ts.
  const [{ names_json: chosen }] = store.all<{ names_json: string | null }>("SELECT names_json FROM meta") as [{ names_json: string | null }];
  const names: object[] = [...(namesOn(store) ? [{ names: true }] : []), ...(chosen === null ? [] : [{ name_settings: JSON.parse(chosen) as object }])];
  const checks = checksSent(store);
  if (checks) names.push({ checks }); // A restore keeps the switches of now.
  const wording = ownWording(store);
  if (Object.keys(wording).length) names.push({ check_config: wording }); // Also while the checks are off. It turns nothing on: worker/restore-rules.ts.
  const size = teamSize(store);
  const platforms = platformsShown(store) ? [{ show_platforms: true }] : []; // As the names: on after a restore only when it is on now.
  const notice = noticeAt(store);
  const visitors = countsVisitors(store) ? [{ unique_visitors: true }] : []; // The same.
  const sign = signInNow(store); // A restore keeps that of now.
  const feedback = feedbackOn(store) ? [{ feedback: true }] : []; // The same.
  const mode = friendsMode(store); // A restore keeps that of now.
  // After the players, who have nothing from a segment.
  const segments = rulesOf(store).segments.map((one) => ({ segment: sentSegment(one) }));
  return [...segments, ...names, ...platforms, ...(notice ? [{ privacy_url: notice }] : []), ...visitors, ...(Object.keys(sign).length ? [{ sign_in: sign }] : []), ...feedback, ...(mode ? [{ friends: mode }] : []), ...(onlineOn(store) ? [{ online: true }] : []), ...savesLine(store), ...(size ? [{ teams: { size } }] : []), ...(days === 90 ? [] : [{ guest_days: days }]), ...(draw === DAILY_DRAW.usual ? [] : [{ daily_draw_size: draw }]), ...(Object.keys(times).length ? [{ times }] : []), ...signingLine(store), ...(studio.length ? [{ studio_from: studio }] : []), ...shared, ...sharedCounterLines(store), ...trialLines(store), ...configLines(store)];
}

// The shapes of the lines of a copy.
const text = z.string().min(1).max(128);
const count = z.int().min(0).max(MOST);
const date = z.iso.date();
const base = z.strictObject({ last: date.nullable(), upto: date.nullable(), run: count, freezes: count, best: count }).nullable();
const goalCounts = { counts: z.array(count).min(1).max(5), level: z.int().min(0).max(10), done_at: s.moment.nullable() };
const counterHolding = z.strictObject({ counter: text, value: z.int(), at: s.moment });

/** The fields that `holdingsOf` adds to the line of a player. */
export const HOLDINGS = {
  streaks: z.array(z.strictObject({ streak: text, base, days: z.array(z.string().regex(/^\+?\d{4}-\d{2}-\d{2}$/)) })).optional(),
  balances: z.array(z.strictObject({ currency: text, balance: count, top: count.optional() })).optional(),
  goals: z.array(z.strictObject({ goal: text, ...goalCounts, period: date.optional(), best: z.int().min(0).max(10).optional() })).optional(),
  counters: z.array(counterHolding).optional(),
  ran: z.array(z.strictObject({ rule: text, at: s.moment, trial: z.literal(true).optional() })).optional(),
};
const days = (time: Time) => z.int().min(1).max(TIMES[time].most).optional();
const WAS = { was_unchecked: z.literal(true).optional() };
/** The other lines: a player's ledger, the rules, and what `appLines` gives. */
export const LINES = [
  z.strictObject({ ledger_of: text, ledger: z.array(z.strictObject({ currency: text, number: z.int().min(1), amount: z.int(), why: text, at: s.moment })) }),
  z.strictObject({ flow: z.strictObject({ day: date, currency: text, source: text, given: count, taken: count }) }),
  z.strictObject({ streak: s.streak.safeExtend(WAS) }),
  z.strictObject({ currency: s.currency }),
  z.strictObject({ goal: s.goal.safeExtend(WAS) }),
  z.strictObject({ league: s.league }),
  z.strictObject({ counter: s.counter.safeExtend({ refill_from: s.moment.optional(), off_at: s.moment.optional(), pauses: z.array(z.tuple([s.moment, s.moment])).optional() }) }),
  z.strictObject({ rule: s.customRule }),
  z.strictObject({ segment: s.playerSegment }),
  // As with live config: a setting that was saved must load.
  z.strictObject({ part: z.strictObject({ key: z.enum(s.PART_SETTINGS), value: z.union([z.literal(true), z.array(text), z.record(z.string(), z.json())]) }) }),
  z.strictObject({ listed: z.strictObject({ list: z.enum(Object.keys(s.PART_LISTS) as [s.PartList, ...s.PartList[]]), one: z.object({ key: text, title: z.string(), off: z.boolean() }).catchall(z.json()) }) }),
  z.strictObject({ everyone_counter: counterHolding }),
  z.strictObject({ trial: z.strictObject({ rule: text, times: z.int().min(1), last_at: s.moment }) }),
  z.strictObject({ shared: z.strictObject({ goal: text, ...goalCounts }) }),
  // Not by the limits of today, or of the secrets that we know today: a value that was saved must load.
  z.strictObject({ config: z.strictObject({ key: text, value: z.unknown().refine((value) => value !== undefined) as unknown as z.ZodType<s.Json>, note: z.string().optional(), for: z.array(z.strictObject({ segment: text, value: z.unknown().refine((value) => value !== undefined) as unknown as z.ZodType<s.Json> })).optional(), changed_at: s.moment.optional() }) }),
  z.strictObject({ guest_days: z.int().min(7).max(730) }),
  z.strictObject({ daily_draw_size: z.int().min(DAILY_DRAW.least).max(DAILY_DRAW.most) }),
  z.strictObject({ times: z.strictObject({ quiet_days: days("quiet_days"), feedback_days: days("feedback_days"), ledger_days: days("ledger_days"), log_days: days("log_days") }) }),
  z.strictObject({ signing: z.strictObject({ last: z.int().min(1), live: z.array(z.strictObject({ version: z.int().min(1), made: z.int() })) }) }),
  z.strictObject({ studio_from: z.array(text).max(10) }),
  z.strictObject({ names: z.literal(true) }),
  z.strictObject({ name_settings: s.nameSettings.partial() }),
  z.strictObject({ checks: z.strictObject({ names: z.literal(true).optional(), feedback: z.literal(true).optional(), calls: z.literal(true).optional(), country: z.literal(true).optional(), unseen: z.literal(true).optional() }) }),
  // Not by the limits of today, as for `config`. What is no field of ours is left out where it is read: `wordsFor`.
  z.strictObject({ check_config: z.record(z.string(), z.record(z.string(), z.union([z.string(), z.number()]))) }),
  z.strictObject({ show_platforms: z.literal(true) }),
  z.strictObject({ feedback: z.literal(true) }),
  z.strictObject({ friends: z.enum(["codes", "open"]) }),
  z.strictObject({ online: z.literal(true) }),
  z.strictObject({ privacy_url: z.string().max(300) }),
  z.strictObject({ unique_visitors: z.literal(true) }),
  z.strictObject({ sign_in: s.signInSettings }),
  z.strictObject({ saves: z.union([z.strictObject({ from: z.enum(["server", "game"]), room_mb: z.int().min(1), cleared_at: s.moment.optional() }), z.strictObject({ off_at: s.moment, cleared_at: s.moment.optional() })]) }),
  z.strictObject({ teams: z.strictObject({ size: z.int().min(2).max(100) }) }),
] as const;

type Held = { [name in keyof typeof HOLDINGS]?: z.output<(typeof HOLDINGS)[name]> };
type Line = z.output<(typeof LINES)[number]>;

/**
 * Loads the lines of one restore into an app. A row that is there stays as it is, so the same piece twice changes nothing.
 * Call it only inside `store.change`, in the order of the file: the rules come before what players have of them.
 */
export function restorer(store: Store, now: number) {
  let ids: Map<string, number> | null = null;
  const idOf = (kind: "streaks" | "currencies" | "goals" | "counters" | "rules", key: string) => {
    ids ??= new Map(Object.entries({ ...rulesOf(store), parts: [] }).flatMap(([list, rules]) => (rules as { key: string; id: number }[]).map((rule) => [`${list} ${rule.key}`, rule.id] as const)));
    const id = ids.get(`${kind} ${key}`);
    if (id === undefined) throw new Error("The copy has data of a rule that it does not have.");
    return id;
  };
  const rule = (...args: Parameters<typeof saveRule> extends [unknown, ...infer Rest] ? Rest : never) => {
    saveRule(store, ...args);
    ids = null;
  };

  return {
    player(number: number, { streaks = [], balances = [], goals = [], counters = [], ran = [] }: Held) {
      restoreCounters(store, number, counters, (key) => idOf("counters", key));
      restoreRan(store, number, ran, (key) => idOf("rules", key));
      for (const { streak, base, days } of streaks) {
        store.all("INSERT INTO streak (player, rule, base_json, days_json) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", number, idOf("streaks", streak), base && JSON.stringify(base), JSON.stringify(days));
      }
      for (const { currency, balance, top } of balances) {
        store.all("INSERT INTO balance (player, rule, amount, top) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", number, idOf("currencies", currency), balance, top ?? null);
      }
      for (const { goal, counts, level, done_at, period, best } of goals) {
        const id = idOf("goals", goal);
        // Only a row that is new adds to the counts of who has each level.
        if (!store.all("SELECT 1 FROM progress WHERE player = ? AND rule = ?", number, id).length) setProgress(store, number, id, { counts, level, done: done_at, period, best }, 0);
      }
    },
    /** True when the line was one of these. */
    line(value: Line | object) {
      if ("ledger_of" in value) {
        const player = numberOf(store, value.ledger_of);
        if (!player) return true;
        const oldest = oldestLine(store, now);
        for (const { currency, number, amount, why, at } of value.ledger) {
          if (at < oldest) continue;
          store.all("INSERT INTO ledger (player, rule, number, amount, why, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, idOf("currencies", currency), number, amount, why, at);
        }
      } else if ("flow" in value) {
        const { currency, ...flow } = (value as Extract<Line, { flow: unknown }>).flow;
        if (flow.day >= dateOf(oldestLine(store, now))) restoreFlow(store, { ...flow, rule: idOf("currencies", currency) });
      } else if ("streak" in value) rule("streaks", value.streak as z.output<typeof s.streak>);
      else if ("currency" in value) rule("currencies", value.currency as z.output<typeof s.currency>);
      else if ("goal" in value) rule("goals", value.goal as z.output<typeof s.goal>);
      else if ("league" in value) rule("leagues", value.league as z.output<typeof s.league>);
      else if ("counter" in value) rule("counters", value.counter as z.output<typeof s.counter>);
      else if ("segment" in value) rule("segments", value.segment as z.output<typeof s.playerSegment>);
      else if ("part" in value) {
        const { key, value: is } = (value as Extract<Line, { part: unknown }>).part;
        savePart(store, key, is as Parts[typeof key]);
      } else if ("listed" in value) {
        const { list, one } = (value as Extract<Line, { listed: unknown }>).listed;
        rule(list, one);
      } else if ("rule" in value) rule("rules", value.rule as z.output<typeof s.customRule>);
      else if ("everyone_counter" in value) restoreCounters(store, 0, [(value as Extract<Line, { everyone_counter: unknown }>).everyone_counter], (key) => idOf("counters", key));
      else if ("trial" in value) restoreTrial(store, (value as Extract<Line, { trial: unknown }>).trial, (key) => idOf("rules", key));
      else if ("shared" in value) {
        const { goal, counts, level, done_at } = (value as Extract<Line, { shared: unknown }>).shared;
        store.all("INSERT INTO shared (rule, counts_json, level, done) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", idOf("goals", goal), JSON.stringify(counts), level, done_at);
      } else if ("studio_from" in value) store.all("UPDATE meta SET studio_from = ?1 WHERE studio_from <> ?1", JSON.stringify((value as { studio_from: string[] }).studio_from));
      else if ("teams" in value) store.all("UPDATE meta SET team_size = ?1 WHERE team_size <> ?1", (value as Extract<Line, { teams: unknown }>).teams.size);
      else if ("team" in value) restoreTeam(store, (value as z.output<typeof TEAM_LINE>).team, (key) => idOf("goals", key), now);
      else if ("config" in value) restoreConfig(store, (value as Extract<Line, { config: unknown }>).config, now);
      else if ("names" in value) store.all("UPDATE meta SET names = 1 WHERE names = 0");
      else if ("name_settings" in value) store.all("UPDATE meta SET names_json = ?1 WHERE names_json IS NOT ?1", JSON.stringify((value as { name_settings: object }).name_settings));
      else if ("checks" in value) {
        const { names, feedback, calls, country, unseen } = (value as Extract<Line, { checks: unknown }>).checks;
        store.all("UPDATE meta SET check_names = max(check_names, ?), check_feedback = max(check_feedback, ?), check_calls = max(check_calls, ?), check_country = max(check_country, ?), check_unseen = max(check_unseen, ?)", Number(!!names), Number(!!feedback), Number(!!calls), Number(!!country), Number(!!unseen));
      }
      else if ("check_config" in value) saveWording(store, ownAfter((value as { check_config: OwnWords }).check_config));
      else if ("show_platforms" in value) store.all("UPDATE meta SET show_platforms = 1 WHERE show_platforms = 0");
      else if ("privacy_url" in value) store.all("UPDATE meta SET privacy_url = ?1 WHERE privacy_url IS NOT ?1", (value as { privacy_url: string }).privacy_url);
      else if ("unique_visitors" in value) store.all("UPDATE meta SET unique_visitors = 1 WHERE unique_visitors = 0");
      else if ("sign_in" in value) saveSignIn(store, signInAfter({}, (value as Extract<Line, { sign_in: unknown }>).sign_in));
      else if ("saves" in value) restoreSetting(store, (value as Extract<Line, { saves: unknown }>).saves);
      else if ("feedback" in value) store.all("UPDATE meta SET feedback = 1 WHERE feedback = 0");
      else if ("online" in value) restoreOnline(store);
      else if ("friends" in value) restoreMode(store, (value as { friends: "codes" | "open" }).friends);
      else if ("guest_days" in value) store.all("UPDATE meta SET guest_days = ?1 WHERE guest_days <> ?1", (value as { guest_days: number }).guest_days);
      else if ("daily_draw_size" in value) store.all("UPDATE meta SET daily_draw_size = ?1 WHERE daily_draw_size <> ?1", (value as { daily_draw_size: number }).daily_draw_size);
      else if ("signing" in value) saveSigning(store, (value as Extract<Line, { signing: unknown }>).signing);
      else if ("times" in value) for (const [name, days] of Object.entries((value as { times: Partial<Record<Time, number>> }).times)) store.all(`UPDATE meta SET ${name} = ?1 WHERE ${name} <> ?1`, days);
      else return false;
      return true;
    },
  };
}
