import type { GoalInput } from "../schemas";
import { drawnOn } from "./draw";
import { hasTemplate, tell } from "./inbox";
import { queue } from "./outbox";
import { startOf } from "./period";
import { markGoal } from "./steam";
import type { Store } from "./store";
import { teamId, teamNow } from "./team";

/** Achievements, quests and challenges: counts of actions, for one player or for everyone together. */

/** `was_unchecked`: `unchecked` is off again, and players still have something from the time when it was on. */
export type Goal = GoalInput & { id: number; was_unchecked?: true };
type Marked = { unchecked?: boolean; was_unchecked?: true; off: boolean };
/** Whether players could have made up what they have of a streak or a goal. Nothing of worth may come from it: `paysFaked` in setup.ts. */
export const canBeFaked = ({ unchecked, was_unchecked }: Marked) => !!unchecked || !!was_unchecked;
/** The same, for an answer. A board says it in the same word. */
export const uncheckedOf = (one: Marked) => (canBeFaked(one) ? { unchecked: true as const } : {});
/** Whether a game may send its action now. */
export const takesGames = ({ unchecked, off }: Marked) => !!unchecked && !off;
/**
 * `level`: how many levels are done, or for a player of a goal for everyone or for a team, how many they got. `done`: when the last of them was.
 * `period`: for a goal that starts again, the first day of the one that the counts belong to. `best`: the highest level ever, which `rare` counts.
 */
export type Progress = { counts: number[]; level: number; done: number | null; period?: string | null; best?: number };
type Row = { rule: number; counts_json: string; level: number; done: number | null; period: string | null; best: number };

/** The first day of the period that a moment is in, for a goal that starts again. By UTC, as a counter. Null for one that never does. */
export const periodAt = ({ resets }: Goal, at: number) => (resets === "never" ? null : startOf({ period: resets, season_start: null, season_days: null }, at)!);
/** Whether a player's counts and level are of a period before the one of this moment. Then they count as none. */
export const passed = (goal: Goal, period: string | null | undefined, at: number) => goal.resets !== "never" && (period ?? "") < periodAt(goal, at)!;

export const levelsOf = (goal: Goal) => goal.levels?.length ?? 1;
export const levelAt = (goal: Goal, counts: number[]) =>
  goal.levels ? goal.levels.filter((level) => counts[0]! >= level).length : Number(goal.steps.every((step, i) => counts[i]! >= step.count));

const byRule = (rows: Row[]) => new Map(rows.map(({ rule, counts_json, ...rest }) => [rule, { counts: JSON.parse(counts_json) as number[], ...rest }]));
export const progressOfPlayer = (store: Store, player: number) =>
  byRule(store.all<Row>("SELECT rule, counts_json, level, done, period, ifnull(best, level) AS best FROM progress WHERE player = ?", player));
export const sharedCounts = (store: Store) => byRule(store.all<Row>("SELECT rule, counts_json, level, done, NULL AS period, level AS best FROM shared"));
const teamCounts = (store: Store, team: number) => byRule(store.all<Row>("SELECT rule, counts_json, level, done, NULL AS period, level AS best FROM team_goal WHERE team = ?", team));
/** The counts that this player shares: those of everyone, and those of the team that they are in now. Each is read only when a goal needs it. */
export function countsWith(store: Store, goals: Goal[], player: number | null) {
  const team = player === null || !goals.some((goal) => goal.for === "team") ? undefined : teamNow(store, player);
  const everyone: Map<number, Progress> = goals.some((goal) => goal.for === "everyone") ? sharedCounts(store) : new Map();
  const teams: Map<number, Progress> = team === undefined ? new Map() : teamCounts(store, team);
  return { team, of: (goal: Goal) => (goal.for === "everyone" ? everyone : teams).get(goal.id) };
}

/**
 * The counts with the new actions in them, or null when nothing moved. A count stops at its target, so a goal that is done writes no more.
 */
function counted(goal: Goal, old: number[] | undefined, adds: number[]) {
  const counts = goal.steps.map((step, i) => Math.min(step.count, (old?.[i] ?? 0) + adds[i]!));
  return counts.some((count, i) => count !== (old?.[i] ?? 0)) ? counts : null;
}

/** Saves a player's progress, and counts them in each level that is new to them: `before` is the highest that they had. */
export function setProgress(store: Store, player: number, rule: number, { counts, level, done, period = null, best = level }: Progress, before: number) {
  store.all(
    `INSERT INTO progress (player, rule, counts_json, level, done, period, best) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET counts_json = excluded.counts_json, level = excluded.level, done = excluded.done, period = excluded.period, best = excluded.best`,
    player,
    rule,
    JSON.stringify(counts),
    level,
    done,
    period,
    best > level ? best : null,
  );
  if (best > before) markGoal(store, player, rule);
  for (let now = before + 1; now <= best; now++) store.all("INSERT INTO rare (rule, level, count) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET count = count + 1", rule, now);
}

/** The count of everyone, or of one team. */
function setShared(store: Store, rule: number, team: number | null, { counts, level, done }: Progress) {
  store.all(
    `INSERT INTO ${team === null ? "shared (rule, " : "team_goal (team, rule, "}counts_json, level, done) VALUES (${team === null ? "" : "?, "}?, ?, ?, ?) ON CONFLICT DO UPDATE SET counts_json = excluded.counts_json, level = excluded.level, done = excluded.done`,
    ...(team === null ? [] : [team]),
    rule,
    JSON.stringify(counts),
    level,
    done,
  );
}

/**
 * A player's progress goes, of one goal or of all, and leaves the count of each level. The shared counts stay: they name nobody.
 * Says whether there was any.
 */
export function removeGoals(store: Store, player: number, only: number | null = null) {
  const had = store.all<{ rule: number; best: number }>("SELECT rule, ifnull(best, level) AS best FROM progress WHERE player = ? AND rule = ifnull(?, rule)", player, only);
  for (const { rule, best } of had) {
    // The last one takes the row with it, as in the tallies of a board.
    for (let one = 1; one <= best; one++) {
      if (!store.all("DELETE FROM rare WHERE rule = ? AND level = ? AND count = 1 RETURNING 1", rule, one).length) store.all("UPDATE rare SET count = count - 1 WHERE rule = ? AND level = ?", rule, one);
    }
  }
  if (had.length) store.all("DELETE FROM progress WHERE player = ? AND rule = ifnull(?, rule)", player, only);
  return had.length > 0;
}

/** A level that a player got with this event. */
export type Reached = { goal: Goal; level: number };

/** The message to the developer's server, and not to the player: that is `goalReached`. `who` is null for a goal of everyone or of a team, and `team` says which one. */
export const tellGoal = (store: Store, goal: Goal, level: number, who: string | null, at: number, now: number, team?: string) =>
  queue(store, "goal.done", { goal: goal.key, title: goal.title, level, player: who, ...uncheckedOf(goal), ...(team !== undefined && { team }), occurred_at: new Date(at).toISOString() }, now);

/** The line for the player, for the last level of several. */
export function goalReached(store: Store, { key }: Goal, level: number, player: number, now: number) {
  if (hasTemplate(store, "goal.done", key)) tell(store, { player, kind: "goal.done", of: key, key: `goal ${key}`, data: { goal: key, level }, ends: Infinity, loud: true }, now);
}

/**
 * Gives a player each level of a goal up to `upTo` that they do not have, as if they had done what it counts. The caller pays what each gives.
 * What they counted beyond it stays. It goes by hand, so `starts`, `ends` and `after` do not hold it up. Only for a goal of one player.
 */
export function giveLevels(store: Store, goal: Goal, player: { number: number; id: string }, upTo: number, now: number): { level: number; reached: Reached[] } {
  const old = progressOfPlayer(store, player.number).get(goal.id);
  const here = passed(goal, old?.period, now) ? undefined : old;
  const before = here?.level ?? 0;
  if (before >= upTo) return { level: before, reached: [] };
  const counts = goal.steps.map((step, i) => Math.max(here?.counts[i] ?? 0, goal.levels?.[upTo - 1] ?? step.count));
  const best = old?.best ?? 0;
  // An event may be some minutes ahead, so the player's period can be the next one already.
  setProgress(store, player.number, goal.id, { counts, level: upTo, done: now, period: here?.period ?? periodAt(goal, now), best: Math.max(best, upTo) }, best);
  const reached = Array.from({ length: upTo - before }, (_, i) => ({ goal, level: before + i + 1 }));
  for (const { level } of reached) tellGoal(store, goal, level, player.id, now, now);
  goalReached(store, goal, upTo, player.number, now);
  return { level: upTo, reached };
}

/**
 * Counts the actions of one event on every goal, and says which levels the player got by it. The caller pays what each gives.
 * What a goal waits for is what stood before this event. `byGame`: the game sent them itself, so only goals with `unchecked` count them.
 * Call it only inside `store.change`.
 */
export function countGoals(store: Store, goals: Goal[], player: { number: number; id: string }, totals: Map<string, number>, at: number, now: number, byGame = false): Reached[] {
  if (!goals.length) return [];
  let drawn: Set<number> | undefined; // Worked out only for an action that a quest of the draw counts.
  const mine = progressOfPlayer(store, player.number);
  const { team, of } = countsWith(store, goals, player.number);
  const isDone = (key: string) => {
    const goal = goals.find((one) => one.key === key)!;
    return ((goal.for === "player" ? mine.get(goal.id) : of(goal))?.level ?? 0) >= levelsOf(goal);
  };
  const reached: Reached[] = [];

  for (const goal of goals) {
    if (goal.off || (byGame && !goal.unchecked)) continue;
    if (goal.daily_draw && !(goal.steps.some(({ on }) => totals.has(on)) && (drawn ??= drawnOn(store, goals, at)).has(goal.id))) continue;
    const open = (goal.starts === null || at >= goal.starts) && (goal.ends === null || at < goal.ends) && goal.after.every(isDone);
    const adds = goal.steps.map((step) => (open ? (totals.get(step.on) ?? 0) : 0));
    const adding = adds.some((add) => add > 0);
    const old = mine.get(goal.id);

    if (goal.for === "player") {
      const period = periodAt(goal, at);
      // An event of a period before the one that the player is in counts for nothing here.
      if (!adding || (period !== null && period < (old?.period ?? ""))) continue;
      // The first action of a new period starts from 0.
      const here = passed(goal, old?.period, at) ? undefined : old;
      const before = here?.level ?? 0;
      const counts = counted(goal, here?.counts, adds);
      if (!counts) continue;
      const level = levelAt(goal, counts);
      const best = old?.best ?? 0;
      setProgress(store, player.number, goal.id, { counts, level, done: level > before ? at : (here?.done ?? null), period, best: Math.max(best, level) }, best);
      for (let one = before + 1; one <= level; one++) {
        reached.push({ goal, level: one });
        tellGoal(store, goal, one, player.id, at, now);
      }
      if (level > before) goalReached(store, goal, level, player.number, now);
      continue;
    }

    // One count for everyone, or for the team. Who added to it has a row, and gets each level at their next event after it was done.
    if (goal.for === "team" && team === undefined) continue;
    const before = old?.level ?? 0;
    let shared = of(goal);
    let own = old?.counts;
    if (adding && (shared?.level ?? 0) < levelsOf(goal)) {
      const counts = counted(goal, shared?.counts, adds);
      if (counts) {
        const was = shared?.level ?? 0;
        const level = levelAt(goal, counts);
        shared = { counts, level, done: level > was ? at : (shared?.done ?? null) };
        const group = goal.for === "team" ? team! : null;
        setShared(store, goal.id, group, shared);
        for (let one = was + 1; one <= level; one++) tellGoal(store, goal, one, null, at, now, group === null ? undefined : teamId(store, group));
        own = counted(goal, own, adds) ?? own;
      }
    }
    const level = Math.max(before, shared?.level ?? 0);
    // A row of only zeros is of somebody who joined the team, and did not add to this goal there.
    if (!own?.some(Boolean) || (own === old?.counts && level === before)) continue;
    setProgress(store, player.number, goal.id, { counts: own, level, done: level > before ? shared!.done : (old?.done ?? null) }, before);
    for (let one = before + 1; one <= level; one++) reached.push({ goal, level: one });
    if (level > before) goalReached(store, goal, level, player.number, now);
  }
  return reached;
}
