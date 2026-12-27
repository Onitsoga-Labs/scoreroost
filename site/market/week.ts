/** One week of a made-up player on /achievements, and what it does to three quests. A test sends the same puzzles to the engine. */

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const PUZZLES = [3, 1, 4, 0, 3, 5, 2];
const step = (count: number) => [{ on: "puzzle_done", count }];
export const QUESTS = [
  { key: "three-today", title: "Three today", steps: step(3), resets: "day" },
  { key: "fifteen-a-week", title: "Fifteen this week", steps: step(15), resets: "week" },
  { key: "ten-puzzles", title: "Ten puzzles", steps: step(10) },
  { key: "secret-room", title: "The hidden room", steps: step(5), after: ["ten-puzzles"] },
] as const;

export type Told = { day: number; week: number; room: number | null };
/** At the end of each day. `room` is null as long as the quest waits. The puzzle that ends the wait does not count for it. */
export function weekOf(puzzles: readonly number[]): Told[] {
  let [all, room] = [0, 0];
  return puzzles.map((many) => {
    for (let i = 0; i < many; i++) {
      if (all >= 10) room++;
      all++;
    }
    return { day: Math.min(3, many), week: Math.min(15, all), room: all >= 10 ? Math.min(5, room) : null };
  });
}
