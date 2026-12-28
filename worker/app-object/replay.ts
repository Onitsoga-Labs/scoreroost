import type { Setup } from "../schemas";
import type { Who } from "./currency";
import { tooMany } from "./custom";
import { DAY } from "./day";
import { playerFor, seen } from "./player";
import { type Action, applyActions } from "./progress";
import { CALLED, LOG_SLOTS } from "./log";
import { overBudget } from "./score";
import { forgetRefills, planSetup, saveSetup, timesOf } from "./setup";
import type { Store } from "./store";
import type { Room } from "../guard";

/**
 * What a draft of the setup would have done with the last events of the app that counted: what the log has, and 100 at most. Made-up players do them again, from nothing,
 * once with the setup of now and once with the draft, inside a transaction that is always undone. The answer has counts only.
 */

/* ---- What a try needs. The simulator uses these too. Call them only inside `store.undone`. ---- */

/**
 * From half of the day's budget on, a live app has no room for a try: the rest is for real events. The simulator needs no such rule, because it only
 * runs on a test app. The largest try of the rewards page writes about 10,000 rows, and no change writes more than `once`: worker/guard.ts.
 */
export const halfUsed = (store: Store, budget: Room, now: number) => store.today(now).rows_written >= budget.rows / 2;

/** A player that nobody is: no id of a player has a space. */
export function madeUp(store: Store, number: number, at: number): Who {
  const id = `try ${number}`;
  return { id, number: playerFor(store, id, at)! };
}

/** What all players share starts from nothing too: the counts of the goals for everyone, and the counters for everyone. A made-up player is in no team. */
export function fromNothing(store: Store) {
  store.all("DELETE FROM shared");
  store.all("DELETE FROM counter WHERE player = 0");
  forgetRefills(store);
}

/* ---- The replay. ---- */

type Logged = { player: string; at: number; actions?: Action[]; time: number };

/** The newest events that counted, on one board at least or with their actions, oldest first, with the moment when each arrived. A refused one has no player and no actions in the log, and neither has one of a player who is gone. A call that is no event did nothing that a rule listens to. */
const logged = (store: Store, now: number) =>
  store
    .all<{ event_json: string; time: number }>(
      "SELECT event_json, time FROM event_log WHERE slot < ? AND reason IS NULL AND event_json ->> '$.gone' IS NULL AND time >= ? ORDER BY number DESC LIMIT ?",
      CALLED * LOG_SLOTS,
      now - timesOf(store).log_days * DAY, // A line past its end date is not used, even before the cleanup takes it.
      LOG_SLOTS, // The first two circles of the log have events that counted.
    )
    .reverse()
    .map(({ event_json, time }): Logged => ({ ...(JSON.parse(event_json) as Omit<Logged, "time">), time }));

/** How much of something happened, and to how many players. */
type Tally = Map<string, { n: number; players: Set<number> }>;
function add(tally: Tally, key: string, n: number, player: number) {
  const line = tally.get(key) ?? { n: 0, players: new Set<number>() };
  line.n += n;
  tally.set(key, line);
  line.players.add(player);
}
/** By key, so that the two sums of a replay can be read side by side. */
const lines = <Line>(tally: Tally, line: (key: string, n: number, players: number) => Line) => [...tally].sort(([a], [b]) => a.localeCompare(b)).map(([key, { n, players }]) => line(key, n, players.size));

/** Counts the actions of the events as an event does. Boards are left out: nothing of this sum comes from a score. */
function sum(store: Store, events: Logged[]) {
  fromNothing(store);
  const players = new Map<string, Who>();
  const [points, goals, rules, streaks]: [Tally, Tally, Tally, Tally] = [new Map(), new Map(), new Map(), new Map()];
  const longest = new Map<string, number>();
  for (const { player, at, time, actions } of events) {
    // An event that would start too many rules is refused, as it is when it arrives.
    if (!actions?.length || tooMany(store, actions)) continue;
    let who = players.get(player);
    if (!who) players.set(player, (who = madeUp(store, players.size + 1, at)));
    const said = applyActions(store, who, { actions, at, before: seen(store, who.number, time) }, time);
    for (const { currency, amount } of said.points) add(points, currency, amount, who.number);
    for (const { goal } of said.goals) add(goals, goal, 1, who.number);
    for (const rule of said.rules ?? []) add(rules, rule, 1, who.number);
    for (const { streak, best } of said.streaks) {
      add(streaks, streak, 0, who.number);
      longest.set(streak, Math.max(best, longest.get(streak) ?? 0));
    }
  }
  return {
    points: lines(points, (currency, amount, players) => ({ currency, amount, players })),
    goals: lines(goals, (goal, times, players) => ({ goal, times, players })),
    rules: lines(rules, (rule, times, players) => ({ rule, times, players })),
    streaks: lines(streaks, (streak) => ({ streak, longest: longest.get(streak)! })),
  };
}

/**
 * A check of the draft, with what it would have done besides. A replay writes rows that cost us money, so half of the day is all that it may start in.
 * `apps` and `pictures` are as `saveSetup` takes them.
 */
export function replay(store: Store, sent: Setup, budget: Room, now: number, apps?: Map<string, string>, pictures?: string[]) {
  const over = overBudget(store, budget, now);
  if (over) return over;
  if (halfUsed(store, budget, now)) return { refused: "half_used" as const };
  const checked = saveSetup(store, { ...sent, check: true }, now, apps, pictures);
  if ("refused" in checked) return checked;
  const events = logged(store, now);
  const counted = {
    events: events.length,
    players: new Set(events.map(({ player }) => player)).size,
    now: store.undone(() => sum(store, events)),
    then: store.undone(() => {
      const plan = planSetup(store, sent, apps, pictures);
      if ("write" in plan) plan.write();
      return sum(store, events);
    }),
  };
  store.change(now, () => {}); // The rows that were written, and then undone, count against today.
  return { ...checked, replay: counted };
}
