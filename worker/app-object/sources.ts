import { z } from "zod";
import type { PlayerSource } from "../contract";
import { partsOf } from "../listing-words";
import { source as sourceText } from "../schemas";
import type { PartLife } from "./parts";
import { firstIn } from "./player";
import type { Action } from "./progress";
import { DAY, type Store, addActions, dateOf, numberOf } from "./store";

/**
 * Where players play, for the numbers of the developer: a platform, and the store when one was named. Such as `ios` or `windows/steam`.
 * It is only what an event, a look or a game says. We never work it out, and we don't read it from the header Game-Version.
 * A player on two of them counts in both. The numbers of the whole app stay in `usage_day`, where they count once.
 * An app made for children has none of it, and nothing of what a server said about a sign-in: ways.ts. The gates leave it out there, and the mark below stops a call that came through them before the profile said so.
 */

/** In the app itself, because only here a save of the profile and an event come one after the other. `on`: made for children. `ends`: no longer, and the old rows are still going. */
export const NO_SOURCES = "no_sources";
const PIECE = 5000;
const ROWS = 2; // The line and its index.
/** While the mark is there, nothing is stored and nobody reads what is left. */
export const noSources = (store: Store) => store.kv.get(NO_SOURCES) !== undefined;
/** The profile says for whom the app is. `rows`: what the app may write today. Call it only inside `store.change`. */
export function setChildren(store: Store, on: boolean, rows: number, now: number) {
  if (!on && !noSources(store)) return;
  store.kv.put(NO_SOURCES, on ? "on" : "ends");
  dropSources(store, rows, now);
}
/** A piece of what an app made for children had. With at most half of the day's rows, or a large app would take no score until midnight: the clean-up goes on, today or on another day. True: there can be more for today. */
export function dropSources(store: Store, rows: number, now: number) {
  if (!noSources(store)) return false;
  const most = Math.max(0, Math.min(PIECE, Math.floor((rows / 2 - store.today(now).rows_written) / ROWS)));
  const sources = store.all("DELETE FROM player_source WHERE (player, source) IN (SELECT player, source FROM player_source LIMIT ?) RETURNING 1", most).length;
  const gone = sources + store.all("DELETE FROM said_sign_in WHERE (player, way) IN (SELECT player, way FROM said_sign_in LIMIT ?) RETURNING 1", most - sources).length;
  if (store.kv.get(NO_SOURCES) === "ends" && !store.all("SELECT 1 FROM player_source UNION ALL SELECT 1 FROM said_sign_in LIMIT 1").length) store.kv.delete(NO_SOURCES);
  return gone === PIECE;
}

/** A look or a name says where the player plays. That is no activity, so no day has it yet. */
export const noteSource = (store: Store, player: number, source: string, now: number) =>
  void (noSources(store) || store.all("INSERT INTO player_source (player, source, first_day) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", player, source, dateOf(now)));

/** Whether a player's row for a source is there, and with `day` whether they were there on that day. */
export const hasSource = (store: Store, player: number, source: string, day: string | null) =>
  noSources(store) || store.all("SELECT 1 FROM player_source WHERE player = ?1 AND source = ?2 AND (?3 IS NULL OR last_day = ?3)", player, source, day).length > 0;

/**
 * Whether today is the day of a player's first event ever, also when that one named another source or none. `before` as in `countSource`.
 * No row says it, and one would cost a write. A new player has nothing from before 7 days ago, because no event is older, and an event of these days left its key. An open leaves none, and one that named a source left its day there.
 * shortcut: somebody who only signed in, or got a look, more than 7 days before their first event counts as known. So does somebody who had points, an item or a message before this day and no event. Off by one on that day only. Store the day on the player when that shows.
 */
function isFirstDay(store: Store, player: number, before: string | null, now: number) {
  if (before !== dateOf(now)) return before === null;
  const midnight = now - (now % DAY);
  return store.all("SELECT 1 FROM player WHERE number = ?1 AND loaded IS NULL AND created >= ?2 AND NOT EXISTS (SELECT 1 FROM event_key WHERE player = ?1 AND received < ?3) AND NOT EXISTS (SELECT 1 FROM player_source WHERE player = ?1 AND last_day IS NOT NULL AND first_day < ?4)", player, midnight - 7 * DAY, midnight, dateOf(now)).length > 0;
}

/**
 * The same as `seen`, for the source that an event names. Only the first event of a day there writes the player's row. `before`: their last day in the whole app, null when this is their first event ever.
 * `actions`: what `usage_day` counts too. The day of the player goes by the clock of the app, and that of the counts by ours, as there.
 */
export function countSource(store: Store, player: number, source: string, before: string | null, actions: Action[], now: number) {
  if (noSources(store)) return;
  const today = dateOf(now);
  const last = store.all<{ last_day: string | null }>("SELECT last_day FROM player_source WHERE player = ? AND source = ?", player, source)[0]?.last_day ?? null;
  const here = last === today;
  if (here && !actions.length) return;
  if (!here) store.all("INSERT INTO player_source (player, source, first_day, last_day) VALUES (?1, ?2, ?3, ?3) ON CONFLICT DO UPDATE SET first_day = iif(last_day IS NULL, ?3, first_day), last_day = ?3", player, source, today);
  const { week, month } = firstIn(last, today);
  const day = dateOf(now - store.offset);
  const did = store.all<{ did: string }>("SELECT actions_json AS did FROM source_day WHERE day = ? AND source = ?", day, source)[0]?.did ?? "[]";
  store.all(
    `INSERT INTO source_day (day, source, players, new_players, first_players, week_players, month_players, actions_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET players = players + excluded.players, new_players = new_players + excluded.new_players, first_players = first_players + excluded.first_players, week_players = week_players + excluded.week_players,
       month_players = month_players + excluded.month_players, actions_json = excluded.actions_json`,
    day,
    source,
    Number(!here),
    Number(!here && before === null),
    Number(!here && isFirstDay(store, player, before, now)),
    Number(!here && week),
    Number(!here && month),
    addActions(did, actions.map(({ name, amount }) => [name, 1, amount])),
  );
}

/** Every source that a player of the app has, for a filter. It steps from one to the next in the index, or it would read each player. */
export const sourcesHere = (store: Store) =>
  noSources(store)
    ? []
    : store
        .all<{ source: string }>("WITH RECURSIVE one (source) AS (SELECT min(source) FROM player_source UNION ALL SELECT (SELECT min(source) FROM player_source WHERE source > one.source) FROM one WHERE source IS NOT NULL) SELECT source FROM one WHERE source IS NOT NULL")
        .map(({ source }) => partsOf(source));

/** What a read of one source asks the table for. No row has an empty one, so an app made for children finds nobody. */
export const asked = (store: Store, source: string) => (noSources(store) ? "" : source);
/** The players on one source with a number below this one, who came last first. In SQL, with the source, that number and how many. */
export const ON_SOURCE = "SELECT player FROM player_source WHERE source = ? AND player < ? ORDER BY player DESC LIMIT ?";

/** Where these players play, by our number of each. The last one first. */
export function sourcesOf(store: Store, players: number[]) {
  const all = new Map<number, PlayerSource[]>();
  if (noSources(store)) return all;
  const rows = store.all<{ player: number; source: string; first_day: string; last_day: string | null }>(
    "SELECT player, source, first_day, last_day FROM player_source WHERE player IN (SELECT value FROM json_each(?)) ORDER BY player, last_day DESC, source",
    JSON.stringify(players),
  );
  for (const { player, source, ...days } of rows) all.set(player, [...(all.get(player) ?? []), { ...partsOf(source), ...days }]);
  return all;
}

const line = z.strictObject({ sources_of: z.string().min(1), sources: z.array(z.tuple([sourceText, z.iso.date(), z.iso.date().nullable()])) });
const LINES = 100;
/** Two rows of one player and source are one: the first day of both, and the last. The day of a look is none beside that of an event. */
const BOTH = "ON CONFLICT DO UPDATE SET first_day = iif((last_day IS NULL) = (excluded.last_day IS NULL), min(first_day, excluded.first_day), iif(last_day IS NULL, excluded.first_day, first_day)), last_day = nullif(max(ifnull(last_day, ''), ifnull(excluded.last_day, '')), '')";

export const sourcesLife: PartLife = {
  remove: (store, player) => void store.all("DELETE FROM player_source WHERE player = ?", player),
  merge: (store, guest, stays) =>
    void store.all(`INSERT INTO player_source (player, source, first_day, last_day) SELECT ?, source, first_day, last_day FROM player_source WHERE player = ? ${BOTH}`, stays, guest),
  copy(store, player) {
    const sources = sourcesOf(store, [player]).get(player);
    return sources ? { sources } : {};
  },
  playerLines(store, player) {
    if (noSources(store)) return [];
    const rows = store.all<{ id: string; source: string; first_day: string; last_day: string | null }>(
      "SELECT external_id AS id, source, first_day, player_source.last_day FROM player_source JOIN player ON number = player WHERE player = ? ORDER BY source",
      player,
    );
    return rows.length ? [{ sources_of: rows[0]!.id, sources: rows.map(({ source, first_day, last_day }) => [source, first_day, last_day]) }] : [];
  },
  /** The counts of each day, a piece at a time: two years of a game with many stores and actions are more than one answer of the object can hold. */
  appLines(store, after) {
    const rows = store.all<{ day: string; source: string; actions_json: string }>(
      "SELECT day, source, players, new_players, first_players, week_players, month_players, actions_json FROM source_day WHERE (day, source) > (?, ?) ORDER BY day, source LIMIT ?",
      ...((after ? JSON.parse(after) : ["", ""]) as [string, string]),
      LINES,
    );
    const last = rows.at(-1);
    return { lines: rows.map(({ actions_json, ...counts }) => ({ source_day: { ...counts, actions: JSON.parse(actions_json) } })), next: rows.length === LINES ? JSON.stringify([last!.day, last!.source]) : null };
  },
  shapes: [line],
  restore(store, one) {
    if (!("sources_of" in (one as object))) return false;
    const { sources_of, sources } = one as z.output<typeof line>;
    const player = noSources(store) ? undefined : numberOf(store, sources_of);
    if (player !== undefined) for (const [source, first, last] of sources) store.all(`INSERT INTO player_source (player, source, first_day, last_day) VALUES (?, ?, ?, ?) ${BOTH}`, player, source, first, last);
    return true;
  },
};
