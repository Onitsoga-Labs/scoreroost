import type { Reason } from "../reasons";
import type { ImportBatch, ImportProgress } from "../schemas";
import { boardFor } from "./board";
import { held } from "./counter";
import { MOST, mondayOf, windowOf } from "./day";
import { testsBegan } from "./experiment";
import { levelAt, periodAt } from "./goal";
import { outside, periodOf, staysFrom } from "./period";
import { playerFor, whyNone } from "./player";
import { restorer } from "./progress";
import { isOfLadder } from "./rooms";
import { type Refusal, enter, entryOf, overBudget, unfit, wrongTime } from "./score";
import { rulesOf } from "./setup";
import { DAY, type Store, dateOf } from "./store";
import { importedBase, warn } from "./streak";
import { dropStale } from "./unusual";
import type { Room } from "../guard";

/**
 * Loads entries that already exist. A batch goes in as a whole or not at all, and the same batch twice changes nothing,
 * because an entry never replaces an equal one, and a total that stands is never touched. Old results are welcome here, so there is no 7 day limit. Only a board for the last 24 hours or 7 days takes no older ones.
 */
export function importEntries(store: Store, batch: ImportBatch, budget: Room, now: number): Refusal | Loaded {
  return (
    overBudget(store, budget, now) ??
    store.change(now, () => {
      const answer = load(store, batch, now);
      if ("refused" in answer) store.refuse(answer.refused);
      // A refused batch counts as one, or a developer who corrects a script would use up the day of the live game.
      store.use("events", "refused" in answer ? 1 : batch.entries.length);
      return answer;
    })
  );
}

type Loaded = { counted: number; kept: number; deleted: number };
function load(store: Store, { board: key, entries }: ImportBatch, now: number): Refusal | Loaded {
  const board = boardFor(store, key);
  if (!board) return { refused: "unknown_board", board: key };
  if (isOfLadder(store, key)) return { refused: "board_of_ladder", board: key };
  if (board.settings.archived) return { refused: "archived", board: key };
  if (board.settings.creations) return { refused: "creation_needed", board: key }; // A batch names no creation.
  const plan = [];
  const first = staysFrom(board.settings, now);
  for (const [line, sent] of entries.entries()) {
    const period = periodOf(board.settings, sent.period, sent.occurred_at);
    const missing = unfit(board.settings, sent);
    if (missing) return { refused: missing, board: key, line };
    if (period === null) return { refused: "bad_period", board: key, line };
    // On the other boards an old result has an old period. On `once` it would stand among those of the event, and on a board for the last hours or days it is too old.
    const no = board.settings.period === "once" || windowOf(board.settings) ? outside(board.settings, period, sent.occurred_at, now) : null;
    if (no) return { refused: no, board: key, line };
    if (first !== null && period < first) return { refused: "not_recent", board: key, line }; // The clean-up would take it again.
    if (wrongTime(sent.occurred_at, now)?.refused === "in_the_future") return { refused: "in_the_future", board: key, line };
    plan.push({ sent, period });
  }

  const count: Counts = { counted: 0, kept: 0, deleted: 0 };
  for (const { sent, period } of plan) {
    const player = playerFor(store, sent.player, sent.occurred_at);
    if (player === null) {
      add(count, whyNone(store, sent.player));
      continue;
    }
    loadedDay(store, player, now);
    const result = enter(store, player, board, entryOf(board.settings, sent, period, sent.segment, sent.occurred_at));
    if (result === "counted") dropStale(store, player, board);
    count[result === "counted" ? "counted" : "kept"]++;
  }
  return count;
}

/** `not_signed_in` is there only when it counts something: an id of a player who signs in, which no import can make up. So is `player_restricted`: the developer only keeps them. */
type Counts = { counted: number; kept: number; deleted: number; not_signed_in?: number; player_restricted?: number };
const add = (count: Counts, what: keyof Counts) => void (count[what] = (count[what] ?? 0) + 1);

/**
 * Notes the day of the import, so that a player with only loaded data does not count as quiet before their time. `last_day` gets a day too, or their
 * first real event would count them as new. With one of this month or this week, that event would not count them in it.
 * It also lies before the A/B tests that run, or they would never count as seen in one.
 */
const loadedDay = (store: Store, player: number, now: number) =>
  void store.all("UPDATE player SET loaded = ?1, last_day = ifnull(last_day, ?2) WHERE number = ?3 AND loaded IS NOT ?1", dateOf(now), dateOf(Math.min(Date.parse(`${dateOf(now).slice(0, 7)}-01`), mondayOf(now), testsBegan(store, now)) - DAY), player);

/**
 * Loads what players had somewhere else besides board entries: points, streaks, goals and counters. Also a whole batch or nothing.
 * What a player already has stays, so the same batch twice changes nothing. Nothing is paid, and no webhook hears of it.
 */
export function importProgress(store: Store, batch: ImportProgress, budget: Room, now: number): LineRefusal | LoadedProgress {
  return (
    overBudget(store, budget, now) ??
    store.change(now, () => {
      const answer = loadProgress(store, batch, now);
      if ("refused" in answer) store.refuse(answer.refused);
      // As a batch of entries: a refused one counts as one.
      store.use("events", "refused" in answer ? 1 : batch.players.length);
      return answer;
    })
  );
}

type LineRefusal = Refusal & { issues?: object[] };
type LoadedProgress = Counts & { results: (keyof Counts)[] };

function loadProgress(store: Store, { players }: ImportProgress, now: number): LineRefusal | LoadedProgress {
  const { streaks, currencies, goals, counters } = rulesOf(store);
  const on = <Rule extends { key: string; off: boolean }>(rules: Rule[], key: string) => rules.find((rule) => rule.key === key && !rule.off);
  const plan = [];
  // Nothing here is taken as it is sent, as a restore takes it: each name and number goes by the rules of this app.
  for (const [line, sent] of players.entries()) {
    const no = (refused: Reason) => ({ refused, line });
    const bad = (field: string, message: string) => ({ ...no("bad_request"), issues: [{ field: `players.${line}.${field}`, message }] });
    if (wrongTime(sent.occurred_at, now)?.refused === "in_the_future") return no("in_the_future");

    const balances = [];
    for (const { currency: key, balance } of sent.points) {
      const currency = on(currencies, key);
      if (!currency) return no("unknown_currency");
      // A balance of 0 is the same as none.
      if (balance) balances.push({ id: currency.id, currency: key, balance: Math.min(balance, currency.most ?? MOST) });
    }

    const runs = [];
    for (const [i, { streak: key, ...had }] of sent.streaks.entries()) {
      const streak = on(streaks, key);
      if (!streak) return no("unknown_streak");
      const base = importedBase(streak, had, now);
      if (!base) return bad(`streaks.${i}.last`, "This day has not begun yet.");
      if (base.best) runs.push({ id: streak.id, streak: key, base, days: [] });
    }

    const reached = [];
    for (const [i, { goal: key, counts }] of sent.goals.entries()) {
      const goal = on(goals, key);
      if (!goal) return no("unknown_goal");
      if (goal.for !== "player") return no("goal_for_everyone");
      if (counts.length !== goal.steps.length) return bad(`goals.${i}.counts`, `Send one count for each step of this achievement or quest. It has ${goal.steps.length}.`);
      // A count stops at its target, as an event's does, and the level is ours to work out.
      const stopped = goal.steps.map((step, one) => Math.min(step.count, counts[one]!));
      const level = levelAt(goal, stopped);
      if (stopped.some(Boolean)) reached.push({ id: goal.id, goal: key, counts: stopped, level, done_at: level ? sent.occurred_at : null, period: periodAt(goal, sent.occurred_at) ?? undefined });
    }

    const values = [];
    for (const { counter: key, value } of sent.counters) {
      const counter = on(counters, key);
      if (!counter) return no("unknown_counter");
      if (counter.for === "everyone") return no("counter_for_everyone");
      values.push({ id: counter.id, counter: key, value: held(counter, value), at: sent.occurred_at });
    }
    plan.push({ sent, balances, runs, reached, values });
  }

  const restore = restorer(store, now);
  const loaded: LoadedProgress = { counted: 0, kept: 0, deleted: 0, results: [] };
  for (const { sent, balances, runs, reached, values } of plan) {
    const player = playerFor(store, sent.player, sent.occurred_at);
    let result: keyof Counts = whyNone(store, sent.player);
    if (player !== null) {
      loadedDay(store, player, now);
      const missing = (table: "balance" | "streak" | "progress" | "counter", column: "rule" | "counter", id: number) =>
        !store.all(`SELECT 1 FROM ${table} WHERE player = ? AND ${column} = ?`, player, id).length;
      const fresh = {
        balances: balances.filter(({ id }) => missing("balance", "rule", id)),
        streaks: runs.filter(({ id }) => missing("streak", "rule", id)),
        goals: reached.filter(({ id }) => missing("progress", "rule", id)),
        counters: values.filter(({ id }) => missing("counter", "counter", id)),
      };
      restore.player(player, fresh);
      // By UTC until the player's first event says where they are.
      for (const { id, ...row } of fresh.streaks) warn(store, player, streaks.find((one) => one.id === id)!, row, 0, now);
      // One line for each balance, so that the lines add up to it.
      for (const { id, balance } of fresh.balances) {
        store.all("INSERT INTO ledger (player, rule, number, amount, why, at) SELECT ?1, ?2, ifnull(max(number), 0) + 1, ?3, 'import', ?4 FROM ledger WHERE player = ?1 AND rule = ?2", player, id, balance, now);
      }
      result = Object.values(fresh).some((list) => list.length) ? "counted" : "kept";
    }
    add(loaded, result);
    loaded.results.push(result);
  }
  return loaded;
}
