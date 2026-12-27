import { createHash } from "node:crypto";
import { DAY, dateOf } from "./day";
import type { Goal } from "./goal";
import type { Store } from "./store";

/**
 * The daily draw: of the quests that the developer marked, every player gets the same few on the same day. Nothing is stored for a day:
 * the day and the list decide. Whoever knows the keys can work it out ahead, and the docs say so.
 */

export const drawSize = (store: Store) => store.all<{ daily_draw_size: number }>("SELECT daily_draw_size FROM meta")[0]!.daily_draw_size;

/** The quests of the draw on the UTC day of a moment, by our number. Each one has its own hash and the lowest win, so one quest more or less changes one place at most. */
export function drawnOn(store: Store, goals: Goal[], at: number): Set<number> {
  const day = dateOf(at);
  const from = Date.parse(day);
  const hash = ({ key }: Goal) => createHash("sha256").update(`${day} ${key}`).digest("hex");
  // Only one that is open at some time of the day takes a place.
  const list = goals.filter((one) => one.daily_draw && !one.off && (one.starts === null || one.starts < from + DAY) && (one.ends === null || one.ends > from));
  return new Set(
    list.length
      ? list
          .map((one) => ({ id: one.id, hash: hash(one) }))
          .sort((a, b) => (a.hash < b.hash ? -1 : 1))
          .slice(0, drawSize(store))
          .map(({ id }) => id)
      : [],
  );
}

/** What a read says of one quest of the draw: whether it is on today, and when the next draw is. Of any other goal nothing. */
export const drawOf = (goal: Goal, drawn: Set<number>, now: number) => (goal.daily_draw ? { drawn: drawn.has(goal.id), next_draw_at: new Date(Date.parse(dateOf(now)) + DAY).toISOString() } : {});
