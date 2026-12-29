import { APP_TABLES, EMPTY_MADE_DAYS, EMPTY_TEAM_DAYS, ONLY_SAVES_DAYS, QUIET_PLAYER_DAYS } from "../end-dates";
import { FETCH_DAYS } from "../last-day";
import { HAS_ANYTHING, HAS_MORE_THAN_SAVES, remove, tellDeleted } from "./erase";
import { endSaves } from "./saves";
import { dropUnused, rowsOf } from "./sign-ins";
import { dropOldPeriods } from "./old-periods";
import { lives } from "./parts";
import { NOT_RESERVED } from "./player";
import { endMarksNow, guestDays, rulesOf, timesOf } from "./setup";
import { overAt } from "./groups";
import { DAY, type Store, dateOf } from "./store";
import { dropSources } from "./sources";
import { emptyTeams, removeTeams } from "./team";

// A step looks at so many rows, or players, at once. A run ends once it read LOOK rows, or removed as many as one step looks at. The object answers nobody while it runs.
const ROWS = 5000;
const PLAYERS = 25;
const LOOK = 50_000;
/** An entry with its two indexes, its counts and what it gave to a team writes no more than this. */
const ROWS_OF_ENTRY = 10;
const ROWS_OF_GROUP = 2; // The line and its index.
/** The last sign of a player: an event, an import, a new look, a name that the developer's server sent, a message to the developer that is still here, something that they built or reported, a match, an item that they bought, used or wore, a purchase, or a game save. A save is no event, so it leaves `last_day` alone.
 * `save_day` is also there after the save was deleted, and is by our clock. */
const LAST_SIGN = "max(ifnull(last_day, date(created / 1000, 'unixepoch')), ifnull(loaded, ''), ifnull(date(look_at / 1000, 'unixepoch'), ''), ifnull(date(name_at / 1000, 'unixepoch'), ''), ifnull((SELECT date(max(sent) / 1000, 'unixepoch') FROM feedback WHERE feedback.player = player.number), ''), ifnull(save_day, ''), ifnull(creation_day, ''), ifnull(played_day, ''), ifnull((SELECT date(max(bought) / 1000, 'unixepoch') FROM purchase WHERE purchase.player = player.number), ''), ifnull((SELECT date(max(saved) / 1000, 'unixepoch') FROM save WHERE save.player = player.number), ''))";
/** A match over days is no event, and a guest without anything else is still in it. A room that the module runs knows them by their id. */
const IN_MATCH = "(EXISTS (SELECT 1 FROM room_seat CROSS JOIN room ON room.id = room_seat.room WHERE room_seat.player = player.number AND seat >= 0 AND gone = 0 AND state <> 'over') OR EXISTS (SELECT 1 FROM module_guest WHERE module_guest.external_id = player.external_id))";
/** Their end dates are on our clock, also in a test app whose clock moved: see outbox.ts, and Store.now() for the usage days. */
const OUR_CLOCK = ["usage_day", "module_day", "source_day", "open_day", "visitor_day", "key_day", "outbox", "sign_in_nonce", "name_check", "steam_gone", "steam_count", "pushed", "receiver", "push"];

type Key = SqlStorageValue[];

export const isClean = (store: Store, now: number) => store.all<{ cleaned: string | null }>("SELECT cleaned FROM meta")[0]!.cleaned === dateOf(now);

/**
 * Removes what has reached its end date, once a day. True when there is more to remove or to look at: the next run goes on where this one stopped.
 * `end`: when the service ended, on our clock. After it nobody can play and give a sign, so the age of a player stands still while the studios may still download everything. Then it goes on.
 * `rows`: what the app may write today. Old periods of boards take half of it at most, and the rest goes on another day: a large board must not use up the day of the game.
 * A player whom the developer only keeps stays longer: until that ends, or for QUIET_PLAYER_DAYS after it began.
 */
export function clean(store: Store, now: number, end: number | null = null, rows = Infinity) {
  const today = dateOf(now);
  if (isClean(store, now)) return false;
  const last = end === null ? now : now - Math.min(Math.max(0, now - end - store.offset), FETCH_DAYS * DAY);
  const times = timesOf(store);
  const saves = endSaves(store, now); // A change of its own: its rows are not the app's use.
  const before = store.cleaning?.day === today ? store.cleaning : { step: 0, after: [], parts: [] };
  // The ends that the list gives in words. Each part in a change of its own, so that one that fails keeps nothing else from its end date.
  const parts = [...before.parts];
  const failed: unknown[] = [];
  const began = store.rowsRead;
  for (const life of lives()) {
    if (!life.clean || parts.includes(life)) continue;
    try {
      const left = store.change(now, () => life.clean!(store, now));
      if (!left) parts.push(life);
      if (left || store.rowsRead - began >= LOOK) {
        store.cleaning = { ...before, day: today, parts };
        return true;
      }
    } catch (error) {
      failed.push(error);
    }
  }
  const { at, more } = store.change(now, () => {
    let full = 0; // The share of what one run may remove.
    const steps: ((after: Key) => Key | null)[] = Object.entries(APP_TABLES).flatMap(([table, end]) => {
      if (typeof end === "string") return [];
      const ends = now - (end.time ? times[end.time] : end.days) * DAY - (OUR_CLOCK.includes(table) ? store.offset : 0);
      const key = store.all<{ name: string }>("SELECT name FROM pragma_table_info(?) WHERE pk ORDER BY pk", table).map(({ name }) => name);
      return (after: Key) => {
        const { found, next } = look(store, table, key, `${end.column} < ?`, [end.column === "day" ? dateOf(ends) : ends], after, ROWS);
        full += found.length / ROWS;
        if (table === "event_log") store.logged = undefined;
        if (found.length) store.all(`DELETE FROM ${table} WHERE (${key}) IN (SELECT ${key.map((_, i) => `value ->> ${i}`)} FROM json_each(?))`, JSON.stringify(found));
        return next;
      };
    });
    const again = () => (full++, []); // The same step in the next run, from its start.
    // The last names of players, once nobody can go back to them. A read asks for the end too, so a late clean-up reserves nothing longer.
    steps.push(() => (store.all(`UPDATE player SET ${NOT_RESERVED} WHERE number IN (SELECT number FROM player WHERE name_was IS NOT NULL AND name_was_until <= ? LIMIT ${ROWS}) RETURNING 1`, now).length === ROWS ? again() : null));
    steps.push((after) => {
      const { found, next } = look(
        store,
        "player",
        ["number"],
        `((restricted IS NULL AND (${LAST_SIGN} < iif(guest, ?, ?)
           OR (device = 1 AND guest = 1 AND ${LAST_SIGN} < ? AND NOT ${HAS_ANYTHING} AND NOT ${IN_MATCH})
           OR (device = 1 AND guest = 1 AND ${LAST_SIGN} < ? AND NOT ${HAS_MORE_THAN_SAVES} AND NOT ${IN_MATCH})))
           OR date(restricted / 1000, 'unixepoch') < ?)`,
        [
          // After the days that the developer set. A guest never stays longer than another player.
          dateOf(last - Math.min(guestDays(store), times.quiet_days) * DAY),
          dateOf(last - times.quiet_days * DAY),
          dateOf(last - EMPTY_MADE_DAYS * DAY),
          dateOf(last - ONLY_SAVES_DAYS * DAY),
          dateOf(last - QUIET_PLAYER_DAYS * DAY),
        ],
        after,
        PLAYERS,
      );
      const quiet = store.all<{ number: number; id: string; studio: number }>("SELECT number, external_id AS id, studio FROM player WHERE number IN (SELECT value ->> 0 FROM json_each(?)) ORDER BY number", JSON.stringify(found));
      full += quiet.length / PLAYERS;
      const signIns = quiet.map(({ number }) => rowsOf(store, number).map(({ id }) => id)); // Before they go.
      remove(store, quiet);
      quiet.forEach(({ id, studio }, i) => tellDeleted(store, id, "inactive", studio === 1, now, signIns[i]));
      return next;
    });
    steps.push(() => (dropSources(store, rows, now) ? again() : null));
    // Groups that nobody chose again: `forget_days`. It has no index on the day, which would cost a row for each choice, so it looks at every line. With at most half of the day's rows, as old periods.
    let left = Math.floor((rows / 2 - store.today(now).rows_written) / ROWS_OF_GROUP);
    steps.push((after) => {
      const ends = rulesOf(store).groups.flatMap((one) => (one.off || overAt(one, now) < 0 ? [] : [one.id, overAt(one, now)]));
      if (!ends.length || left <= 0) return null;
      const { found, next } = look(store, "grouped", ["player", "kind"], `value IS NOT NULL AND (${Array(ends.length / 2).fill("(kind = ? AND day <= ?)").join(" OR ")})`, ends, after, Math.min(ROWS, left));
      left -= found.length;
      full += found.length / ROWS;
      if (found.length) store.all("DELETE FROM grouped WHERE (player, kind) IN (SELECT value ->> 0, value ->> 1 FROM json_each(?))", JSON.stringify(found));
      return next;
    });
    steps.push(() => (dropUnused(store, last, PLAYERS) === PLAYERS ? again() : null));
    steps.push(() => {
      const empty = emptyTeams(store, last - EMPTY_TEAM_DAYS * DAY, PLAYERS);
      removeTeams(store, empty);
      return empty.length === PLAYERS ? again() : null;
    });
    steps.push(() => {
      const size = Math.min(ROWS, Math.floor((rows / 2 - store.today(now).rows_written) / ROWS_OF_ENTRY));
      const gone = size > 0 ? dropOldPeriods(store, last, size) : 0;
      full += gone / ROWS;
      return size > 0 && gone === size ? [] : null;
    });
    // After the players: the last of them may have been the reason for a mark.
    steps.push(() => (endMarksNow(store), null));

    const from = store.rowsRead;
    let { step, after } = before;
    while (step < steps.length && full < 1 && store.rowsRead - from < LOOK) {
      const next = steps[step]!(after);
      if (!next) step++;
      after = next ?? [];
    }
    const more = saves || step < steps.length;
    if (!more && !failed.length) store.all("UPDATE meta SET cleaned = ?", today);
    return { at: { day: today, step, after, parts }, more };
  });
  store.cleaning = more || failed.length ? at : undefined; // Now that the change stands.
  if (!more && failed.length) throw failed[0]; // All else is done. The next run of today tries only what failed.
  return more;
}

/** The keys of the next `size` rows of a table, after the last one that was looked at, with those for which `where` is true apart. So a clean-up reads each row once, over all its runs. */
function look(store: Store, table: string, key: string[], where: string, values: SqlStorageValue[], after: Key, size: number): { found: Key[]; next: Key | null } {
  const rows = store.all<Record<string, SqlStorageValue>>(
    `SELECT ${key}, ${where} AS ended FROM ${table} ${after.length ? `WHERE (${key}) > (${after.map(() => "?")})` : ""} ORDER BY ${key} LIMIT ${size}`,
    ...values,
    ...after,
  );
  const keyOf = (row: (typeof rows)[number]) => key.map((name) => row[name]!);
  return { found: rows.filter(({ ended }) => ended).map(keyOf), next: rows.length === size ? keyOf(rows.at(-1)!) : null };
}

/** Whether the app still holds something about a person, or a crash: a text in one can be about somebody, and its end date is promised to players. When it does not, it needs no alarm: its old counts leave when it is used again. */
export const holdsPeople = (store: Store) => ["player", "event_key", "event_log", "deleted", "outbox", "passkey_ask", "team", "steam_gone", "steam_count", "sign_in_nonce", "purchase", "crash", "module_guest"].some((table) => store.all(`SELECT 1 FROM ${table} LIMIT 1`).length > 0);
