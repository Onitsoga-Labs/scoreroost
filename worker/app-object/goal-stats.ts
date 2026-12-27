import type { Stats } from "../contract";
import { type Goal, levelsOf, uncheckedOf } from "./goal";
import { PIECE } from "./segment";
import { rulesOf } from "./setup";
import { DAY, type Store, dateOf } from "./store";

/** Where players stop: for each goal of one player, how many started it, finished it, and left before the end. Counts only. */

/** A player with no event for this long has stopped. A shorter time would call everybody who plays at the weekend gone. */
export const QUIET_DAYS = 14;

type Level = { rule: number; best: number; players: number; quiet: number };
type Steps = { rule: number } & Record<`n${number}`, number | null>;
export type GoalCounts = { levels: Level[]; steps: Map<number, Steps> };

const manySteps = (goal: Goal) => goal.for === "player" && goal.steps.length > 1 && goal.resets === "never";

/**
 * What the progress of all players adds up to, for every goal at once. It stops after each piece of the players, so that the app's object lets events in.
 * shortcut: it reads every line of progress, and the same again when a goal has steps. The app's object keeps the answer for an hour.
 * Keep the counts in a table when those reads cost too much in a large game.
 */
export function* goalCounts(store: Store, now: number, most = PIECE): Generator<void, GoalCounts, void> {
  const many = rulesOf(store).goals.filter(manySteps);
  const [{ last }] = store.all<{ last: number }>("SELECT ifnull(max(player), 0) AS last FROM progress") as [{ last: number }];
  const levels = new Map<string, Level>();
  const steps: GoalCounts["steps"] = new Map();
  for (let from = 0; ; ) {
    const piece = countPiece(store, many, from, from + most, now);
    for (const line of piece.levels) {
      const sum = levels.get(`${line.rule} ${line.best}`);
      levels.set(`${line.rule} ${line.best}`, sum ? { ...sum, players: sum.players + line.players, quiet: sum.quiet + line.quiet } : line);
    }
    for (const line of piece.steps) {
      const sum = steps.get(line.rule);
      steps.set(line.rule, sum ? { ...line, ...Object.fromEntries(AT.map((i) => [`n${i}`, (sum[`n${i}`] ?? 0) + (line[`n${i}`] ?? 0)])) } : line);
    }
    from += most;
    if (from >= last) return { levels: [...levels.values()], steps };
    yield;
  }
}

const AT = [0, 1, 2, 3, 4]; // A goal has 5 steps at most: schemas.ts.
/** The players with a number over `from`, up to `to`. */
function countPiece(store: Store, many: Goal[], from: number, to: number, now: number): { levels: Level[]; steps: Steps[] } {
  // `best` and not `level`, so that a goal that has started again is still finished once.
  const levels = store.all<Level>(
    `SELECT rule, ifnull(best, level) AS best, count(*) AS players, ifnull(sum(last_day < ?), 0) AS quiet
     FROM progress CROSS JOIN player ON number = player WHERE player > ? AND player <= ? GROUP BY 1, 2`,
    dateOf(now - QUIET_DAYS * DAY),
    from,
    to,
  );
  if (!many.length) return { levels, steps: [] };
  // Who has finished has done every step, so only the others are looked into. One line of `need` for each goal: a line for each step was 30 times slower.
  const steps = store.all<Steps>(
    `WITH need AS MATERIALIZED (SELECT CAST(key AS INTEGER) AS goal, ${AT.map((i) => `value ->> ${i} AS s${i}`).join(", ")} FROM json_each(?))
     SELECT rule, ${AT.map((i) => `sum(counts_json ->> ${i} >= s${i}) AS n${i}`).join(", ")} FROM progress JOIN need ON goal = rule WHERE player > ? AND player <= ? AND ifnull(best, level) = 0 GROUP BY rule`,
    JSON.stringify(Object.fromEntries(many.map(({ id, steps }) => [id, steps.map(({ count }) => count)]))),
    from,
    to,
  );
  return { levels, steps };
}

/**
 * The counts, on the goals as they are set up now. A goal for everyone or for a team is not here: one player cannot stop in it.
 * `steps` is null for a goal of several steps that starts again: we keep the steps of a player's last period only.
 */
export function goalStats(store: Store, { levels, steps }: GoalCounts): Stats["goals"] {
  return rulesOf(store)
    .goals.filter((goal) => goal.for === "player" && !goal.off)
    .map((goal) => {
      const mine = levels.filter(({ rule }) => rule === goal.id);
      const most = levelsOf(goal);
      const sum = (what: "players" | "quiet", when: (best: number) => boolean) => mine.reduce((n, line) => (when(line.best) ? n + line[what] : n), 0);
      const finished = sum("players", (best) => best >= most);
      return {
        goal: goal.key,
        title: goal.title,
        ...uncheckedOf(goal),
        ...(goal.daily_draw && { daily_draw: true as const }), // Only the days when it was drawn could move it.
        started: sum("players", () => true),
        finished,
        stopped: sum("quiet", (best) => best < most),
        steps: goal.levels
          ? goal.levels.map((count, i) => ({ on: goal.steps[0]!.on, count, players: sum("players", (best) => best > i) }))
          : goal.steps.length > 1 && !manySteps(goal)
            ? null
            : goal.steps.map(({ on, count }, i) => ({ on, count, players: finished + (steps.get(goal.id)?.[`n${i}`] ?? 0) })),
      };
    });
}
