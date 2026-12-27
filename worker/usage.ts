import { judge } from "./guard";
import { DAY, type Store, dateOf } from "./app-object/store";

type Line = { day: string; events: number; requests: number; players: number; month_players: number; refused_json: string; rows_written: number; rows_read: number; busy_ms: number };

/**
 * Copies what an app used to D1, where the ops desk and the bill read it without waking the app.
 * It writes the totals and never adds, so a copy that runs twice is right. Days that did not change cost no write: the size of the app now goes to the newest day only. `neurons` is not the app's count: worker/guard.ts writes it.
 * After it the marks of the limits are made again.
 */
export async function copyUsage(db: D1Database, app: string, store: Store) {
  // Each open of a game is one more row of the app, also on a day with nothing else. `open_day` counts it, and `visitor_day` the row of a first visit: stats.ts.
  // shortcut: a restore takes these totals back into the app, so the rows of its opens count twice there. They are under 1% of a day's rows.
  const lines = store.all<Line>(
    `SELECT day, ifnull(events, 0) AS events, ifnull(requests, 0) AS requests, ifnull(players, 0) AS players, ifnull(month_players, 0) AS month_players,
       ifnull(refused_json, '{}') AS refused_json, ifnull(rows_written, 0) + ifnull(opens, 0) AS rows_written, ifnull(rows_read, 0) AS rows_read, ifnull(busy_ms, 0) AS busy_ms
     FROM usage_day FULL JOIN (SELECT day, sum(rows) AS opens FROM (SELECT day, count AS rows FROM open_day WHERE day >= ?1 UNION ALL SELECT day, visitors FROM visitor_day WHERE day >= ?1) GROUP BY day) USING (day) WHERE day >= ?1 ORDER BY day`,
    dateOf(Date.now() - 8 * DAY),
  );
  if (!lines.length) return;
  const newest = `excluded.day = '${lines.at(-1)!.day}'`; // Ours, from the counts of the app.
  const save = db.prepare(
    `INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage, rows_read, busy_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET events = excluded.events, requests = excluded.requests, players = excluded.players, month_players = excluded.month_players,
       refused_json = excluded.refused_json, rows_written = excluded.rows_written, storage = iif(${newest}, excluded.storage, storage), rows_read = excluded.rows_read, busy_ms = excluded.busy_ms
       WHERE (rows_written, requests, rows_read) IS NOT (excluded.rows_written, excluded.requests, excluded.rows_read) OR (${newest} AND storage <> excluded.storage)`,
  );
  const saved = await db.batch(lines.map((line) => save.bind(app, line.day, line.events, line.requests, line.players, line.month_players, line.refused_json, line.rows_written, store.size, line.rows_read, line.busy_ms)));
  const today = dateOf(Date.now());
  await judge(db, Date.now(), saved.some(({ meta }, i) => meta.changes > 0 && lines[i]!.day !== today));
}
