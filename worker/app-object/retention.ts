import { weekOf } from "./day";
import { asked } from "./sources";
import { DAY, type Store, dateOf } from "./store";

/**
 * Do players come back: for those who joined in each of the last 8 weeks, how many had an event 7 days or more later, and 30.
 * We keep only a player's first moment and last day, so that is all it can say. Counts only.
 * shortcut: it reads every player, so the app's object keeps the answer in memory for an hour. Add an index on `created` when the cost shows.
 * A player who is deleted in that hour can stay in the counts until it ends. The counts name nobody.
 */
const WEEKS = 8;
const LATER = [7, 30] as const;

/** With `source`: those whose first day there was in that week, and whether they played there again. */
export function retention(store: Store, now: number, source?: string) {
  const today = Math.floor(now / DAY);
  const last = weekOf(today);
  const rows = new Map(
    store
      .all<{ week: number; joined: number; seen7: number; seen30: number }>(
        // The day is written into the text: a bound number is not whole in SQLite, and these divisions must be.
        `SELECT (first + 3) / 7 AS week, count(*) AS joined, sum(last - first >= ?1) AS seen7, sum(last - first >= ?2) AS seen30
         FROM (SELECT ${source === undefined ? `created / ${DAY}` : "unixepoch(first_day) / 86400"} AS first, unixepoch(last_day) / 86400 AS last
           FROM ${source === undefined ? "player" : "player_source"} WHERE last_day IS NOT NULL ${source === undefined ? "" : "AND source = ?4"})
         WHERE first >= ?3 GROUP BY week`,
        ...LATER,
        (last - WEEKS + 1) * 7 - 3,
        ...(source === undefined ? [] : [asked(store, source)]),
      )
      .map((row) => [row.week, row]),
  );
  // The newest week first.
  return Array.from({ length: WEEKS }, (_, i) => {
    const week = last - i;
    const row = rows.get(week);
    const sunday = week * 7 + 3;
    /** Null while the last to join that week has not had the days yet: a 0 would say that nobody came back. */
    const after = (days: number, n: number) => (today >= sunday + days ? n : null);
    return { week: dateOf((week * 7 - 3) * DAY), joined: row?.joined ?? 0, after_7: after(LATER[0], row?.seen7 ?? 0), after_30: after(LATER[1], row?.seen30 ?? 0) };
  });
}
