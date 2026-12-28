import { z } from "zod";
import { APP_TABLES } from "../end-dates";
import { type Provider, board as boardInput, moment, provider, source, way, WEBHOOK_EVENTS } from "../schemas";
import { type FlowSpot, flowLines } from "./currency";
import { type Board, type Row as BoardRow, boardFor, read as readBoard, saveBoards } from "./board";
import { dropLostSegments } from "./config";
import { windowOf } from "./day";
import { remove } from "./erase";
import { type How, decide } from "./merge";
import { feedbackKeys, feedbackLines, restoreFeedback } from "./feedback";
import { friendLines, friendsMode, hasBlock, restoreFriends } from "./friends";
import { HIDDEN, levelOf as hiddenLevel, setSelfHidden } from "./hidden";
import { messageLines, restoreMessage, restoreWebhook, webhookLines } from "./outbox";
import { NEW_NOES, lives } from "./parts";
import { HELD_NAMES, heldNames, NO_NAME, playerFor, setLook } from "./player";
import { HOLDINGS, LINES, type LedgerSpot, appLines, holdingsOf, ledgerOf, mechanicLines, oldestLine, partLines, restorer, ruleLines } from "./progress";
import { restoreSave, sweepSaves, wholeSaves } from "./saves";
import { moduleLines, restoreModule } from "./rules-module";
import { stored } from "./schema";
import { putSignIn, signInLines } from "./sign-ins";
import { enter, entryOf } from "./score";
import { setChoice } from "./segment";
import { LEAGUE_HOLDINGS, leagueHoldings, moveHiddenSeats, restoreLeagues } from "./league";
import { COUNTS, type Count, DAY, type Small, type Store, iso, numberOf } from "./store";
import { TEAM_HOLDINGS, TEAM_LINE, restoreMember, teamLines } from "./team";
import { hold, openPeriods, release, restorePeriod, restoreWarning, runDue, warningsOf } from "./timer";
import { allRecent, putRecent } from "./window";

/**
 * Everything in one app, as lines of JSON: the boards, then each player with their entries and their event keys, then the usage of each day.
 * It is the developer's download and our nightly copy. The event keys are in both, because without them a late resend would count twice
 * after a restore. A developer may see them: they are the developer's own ids.
 */

/** What one piece holds at most. A piece travels to the Worker in one call, which takes 32 MiB, and is held in 128 MB of memory. */
const PIECE = { bytes: 4 * 1024 * 1024, players: 500, keys: 1000, deleted: 5000 };
/** A cursor that starts here reads the deleted list, and nothing else. Only a restore asks for it. No export leads to it. */
const DELETED = "deleted";
/** This cursor reads the usage, the opens, what each key did, the webhooks and the rules of the developer, and nothing else: a restore asks what happened since its copy. No export leads to it. */
export const LAST = "last";
/** A cursor that starts here reads the sums of what each currency gave and took. They come after the webhooks. */
const FLOW = "flow";
/** A cursor that starts here reads the messages that wait for a webhook or went to one. They come last of all. */
const MESSAGES = "messages";
/** A cursor that starts here reads what players wrote to the developer. It is the end of a developer's download, and our own copies leave it out. A restore reads it by itself. */
export const FEEDBACK = "feedback";
/** And here the keys of those messages, which only a restore asks for. No export leads to it. */
export const WROTE = "wrote";
/** A cursor that starts here reads what players are to each other. It comes after all players, because a line names two of them. */
const FRIENDS = "friends";
/** A cursor that starts here reads what the parts have of the app: which one, and where it stopped in it. After all players, because these lines name them. */
const PARTS = "parts";
const partSpot = z.tuple([z.int().min(0), z.string().nullable()]);
/** Where a piece stopped: the last player, the last board, where it is in a player who has more event keys or ledger lines, the last rule, the last one of `mechanic`, and the last team. */
const spot = z.tuple([z.int(), z.int(), z.union([z.string(), z.tuple([z.int(), z.int()])]).nullable(), z.int(), z.int(), z.int()]);

const parsed = (json: string | null) => (json === null ? null : (JSON.parse(json) as Small));
const oldestKey = (now: number) => now - (APP_TABLES.event_key as { days: number }).days * DAY;

export type Player = { number: number; external_id: string; handle: string; look_json: string | null; look_at: number | null; created: number; last_day: string | null; loaded: string | null; guest: number; hidden: number; hidden_dev: number; hidden_self: number; studio: number; name: string | null; name_at: number | null; name_tag: number | null; name_late: number; name_was: string | null; name_was_tag: number; name_was_until: number; no_name: number; device: number; no_feedback: number; no_segments: number; no_invites: number; no_recent: number; no_groups: number; no_creations: number; restricted: number | null; secrets_ended: number; provider: string | null; joins: number };
/** Every column of `Player`. */
export const PLAYER = "number, external_id, handle, look_json, look_at, created, last_day, loaded, guest, hidden, hidden_dev, hidden_self, studio, name, name_at, name_tag, name_late, name_was, name_was_tag, name_was_until, no_name, device, no_feedback, no_segments, no_invites, no_recent, no_groups, no_creations, restricted, secrets_ended, provider, joins";
type Row = { key: string; settings_json: string; period: string; segment: string | null; score: number; tiebreak: number; version: number | null; show_json: string | null; occurred: number };

/** How a player came to be, where it was not by the developer's server. */
export const madeHow = (device: number) => (device === 1 ? { made_by_game: true as const } : device === 2 ? { signed_in: true as const } : {});

/** With whom a player signs in. The list is there only for one who has or had more than one. */
export const signedInWith = (store: Store, { number, provider }: Pick<Player, "number" | "provider">) => ({ ...(provider && { signed_in_with: provider as Provider }), ...signInLines(store, number) });

/** With `noNames`, without the name and when it was said. The stop of the developer is in every line. */
export function playerLine(store: Store, player: Player, noNames = false) {
  const entries = store.all<Row>(
    // abs: the entries of a player who is hidden from everyone are in the pool below 0.
    `SELECT key, settings_json, period, segment, score, tiebreak, version, show_json, occurred FROM entry CROSS JOIN board ON board.id = abs(entry.board)
     WHERE player = ? ORDER BY board.id, period`,
    player.number,
  );
  // What is behind an entry on a board for the last 24 hours or 7 days. Who has a row that counts has an entry.
  const recent = entries
    .filter(({ settings_json }) => windowOf(JSON.parse(settings_json)))
    .flatMap(({ key }) => {
      const board = boardFor(store, key)!;
      const { order, tiebreak_order } = board.settings;
      return allRecent(store, board, player.number).map(({ segment, score, tiebreak, show_json, occurred }) => ({ board: key, segment, score: stored(order, score), tiebreak: stored(tiebreak_order, tiebreak), show: parsed(show_json), occurred_at: iso(occurred) }));
    });
  return {
    player: player.external_id,
    handle: player.handle,
    look: parsed(player.look_json),
    look_changed_at: player.look_at === null ? null : iso(player.look_at),
    first_event_at: iso(player.created),
    last_day: player.last_day,
    ...(player.loaded === null ? {} : { imported_on: player.loaded }),
    ...(player.guest ? { guest: true } : {}),
    ...(player.hidden_dev ? { hidden: HIDDEN[player.hidden_dev]! } : {}),
    ...(player.hidden_self ? { hidden_by_player: true } : {}),
    ...(player.studio ? { studio: true } : {}),
    ...(noNames || player.name === null ? {} : { name: player.name, tag: player.name_tag! }),
    // The last name, as we compare it, because its spelling is not kept.
    ...(noNames || player.name_was === null || player.name_was_until <= store.now() ? {} : { reserved_name: { name: player.name_was, tag: player.name_was_tag, until: iso(player.name_was_until) } }),
    ...(noNames || player.name_at === null ? {} : { name_changed_at: iso(player.name_at) }),
    ...(noNames ? {} : heldNames(store, 0, player.number)),
    ...(player.no_name ? { no_name: true } : {}),
    ...(player.no_feedback ? { no_feedback: true } : {}),
    ...(player.no_segments ? { no_segments: true } : {}),
    ...Object.fromEntries(NEW_NOES.filter((no) => player[no]).map((no) => [no, true])),
    ...(player.restricted === null ? {} : { restricted_since: iso(player.restricted) }),
    ...(player.secrets_ended ? { secrets_ended: player.secrets_ended } : {}),
    ...madeHow(player.device),
    ...signedInWith(store, player),
    ...(player.joins ? { joins: player.joins } : {}),
    ...holdingsOf(store, player.number), // Streaks, balances and goals, when they have any.
    ...leagueHoldings(store, player.number), // Tiers and seats.
    entries: entries.map((entry) => {
      const { order, tiebreak_order } = JSON.parse(entry.settings_json);
      return {
        board: entry.key,
        period: entry.period || null,
        segment: entry.segment,
        score: stored(order, entry.score),
        tiebreak: stored(tiebreak_order, entry.tiebreak),
        version: entry.version,
        show: parsed(entry.show_json),
        occurred_at: iso(entry.occurred),
      };
    }),
    ...(recent.length ? { recent } : {}),
  };
}

/**
 * `from` is null for the first piece, and then the `next` of the piece before. Players go by their number, so a piece reads only its own rows.
 * With `noNames`, no player line has a name, and no message of a player is there: our nightly copy, so that what was removed is in none of them.
 * The news of a deletion is in it only while it waits, because it has the id of somebody who is gone, and a restore needs no other.
 */
export function exportPart(store: Store, from: string | null, most = PIECE, noNames = false): { lines: string[]; next: string | null } {
  if (from?.startsWith(DELETED)) return deletedPart(store, from.slice(DELETED.length), most.deleted);
  if (from === LAST) return { lines: lastLines(store), next: null };
  if (from?.startsWith(MESSAGES)) return messagesPart(store, Number(from.slice(MESSAGES.length)), noNames);
  if (from?.startsWith(FEEDBACK)) return feedbackPart(store, from.slice(FEEDBACK.length));
  if (from?.startsWith(WROTE)) {
    const { lines, next } = feedbackKeys(store, Number(from.slice(WROTE.length)));
    return { lines: lines.map((value) => JSON.stringify(value)), next: next === null ? null : WROTE + next };
  }
  if (from?.startsWith(PARTS)) return partsPart(store, ...partSpot.parse(JSON.parse(from.slice(PARTS.length))), most.bytes, noNames);
  if (from?.startsWith(FRIENDS)) {
    const { lines, next } = friendsMode(store) ? friendLines(store, Number(from.slice(FRIENDS.length)), most.bytes, store.now()) : { lines: [], next: null }; // Off while the export ran.
    return { lines, next: next === null ? flowNext(store, noNames) : FRIENDS + next };
  }
  if (from?.startsWith(FLOW)) return flowPart(store, JSON.parse(from.slice(FLOW.length)) as FlowSpot, most.keys, noNames);
  let [player, board, key, rule, mechanic, team] = from === null ? ([0, 0, null, 0, 0, 0] as const) : spot.parse(JSON.parse(from));
  const lines: string[] = [];
  let size = 0;
  const add = (value: object) => {
    const line = JSON.stringify(value);
    lines.push(line);
    size += line.length;
  };
  const stop = () => ({ lines, next: JSON.stringify([player, board, key, rule, mechanic, team]) });

  // How far the clock of a test app is ahead. First of all, because every other time in the file is by it.
  if (from === null && store.offset) add({ clock: store.offset });

  // The boards that are not out yet. One that is made while the export runs still comes before the entries on it.
  for (const row of store.all<BoardRow>("SELECT id, key, title, settings_json FROM board WHERE id > ? ORDER BY id", board)) {
    add({ board: { key: row.key, title: row.title, ...readBoard(row).settings } });
    board = row.id;
  }
  // The periods that are open now, in the first piece only: one that closes while the export runs is paid to some of the players that follow, and `pay` finds that.
  if (from === null) for (const open_period of openPeriods(store)) add({ open_period });
  // Then the rules: before the players, who have things of them.
  for (const { id, value } of ruleLines(store, rule)) {
    add(value);
    rule = id;
  }
  for (const { id, value } of mechanicLines(store, mechanic)) {
    add(value);
    mechanic = id;
  }
  // In the first piece only: what is made while the export runs is not in it.
  if (from === null) for (const value of partLines(store)) add(value);
  // And the teams, before their members. One that is made while the export runs comes with the next piece.
  for (let teams; (teams = teamLines(store, team, most.players, noNames)).length; ) {
    for (const { value } of teams) add(value);
    team = teams.at(-1)!.number;
    if (size >= most.bytes) return stop();
  }

  /** A player's event keys, in lines of their own: one player can have more than a piece holds. Says where it stopped, or null at the end. */
  const addKeys = (number: number, id: string, after: string) => {
    for (;;) {
      const keys = store.all<{ key: string; received: number }>(
        "SELECT key, received FROM event_key WHERE player = ? AND key > ? AND received >= ? ORDER BY key LIMIT ?",
        number,
        after,
        oldestKey(store.now()),
        most.keys,
      );
      if (keys.length) add({ keys_of: id, event_keys: keys.map(({ key, received }) => ({ key, received_at: iso(received) })) });
      if (keys.length < most.keys) return null;
      after = keys.at(-1)!.key;
      if (size >= most.bytes) return after;
    }
  };

  /** The same for their ledger. */
  const addLedger = (number: number, id: string, after: LedgerSpot) => {
    for (;;) {
      const { lines: ledger, next } = ledgerOf(store, number, after, oldestLine(store, store.now()), most.keys);
      if (ledger.length) add({ ledger_of: id, ledger });
      if (!next || size >= most.bytes) return next;
      after = next;
    }
  };

  /** What is left of one player after their line: first the event keys, then the ledger. Null when it is all out. */
  const rest = (number: number, id: string, at: string | LedgerSpot): string | LedgerSpot | null => {
    if (typeof at !== "string") return addLedger(number, id, at);
    const stopped = addKeys(number, id, at);
    if (stopped !== null) return stopped;
    return size >= most.bytes ? [0, 0] : addLedger(number, id, [0, 0]);
  };

  if (key !== null) {
    const [row] = store.all<{ external_id: string }>("SELECT external_id FROM player WHERE number = ?", player);
    key = row ? rest(player, row.external_id, key) : null;
  }
  if (key !== null || size >= most.bytes) return stop();

  const friends = friendsMode(store) !== null; // While they are off, what is left is on its way out.
  const players = store.all<Player>(`SELECT ${PLAYER} FROM player WHERE number > ? ORDER BY number LIMIT ?`, player, most.players);
  for (const row of players) {
    // In the player's own line, so that a player who stays out of a restore brings no passkey. The key is a public one.
    const passkeys = store
      .all<{ id: string; domain: string; key: string; created: number; handle: string }>("SELECT id, domain, key, created, handle FROM passkey WHERE player = ? ORDER BY id", row.number)
      .map(({ created, ...passkey }) => ({ ...passkey, created_at: iso(created) }));
    add({ ...playerLine(store, row, noNames), ...(passkeys.length ? { passkeys } : {}), ...(friends && hasBlock(store, row.number) ? { has_block: true } : {}) });
    // Only for our own copies: it says that somebody was once a guest, and nobody else can do anything with it.
    const merged = noNames ? store.all<{ hash: string; into: string; how: string; at: number; born: number }>('SELECT hash, into_hash AS "into", how_json AS how, at, born FROM merged WHERE player = ? ORDER BY at, hash', row.number) : [];
    if (merged.length) add({ merged_of: row.external_id, merged: merged.map(({ how, ...one }) => ({ ...one, how: JSON.parse(how) as object })) });
    for (const warning of warningsOf(store, row.number)) add({ warning: { player: row.external_id, ...warning } });
    for (const save of wholeSaves(store, row.number)) add({ save: { player: row.external_id, ...save } });
    for (const life of lives()) for (const value of life.playerLines?.(store, row.number, noNames) ?? []) add(value);
    player = row.number;
    key = rest(row.number, row.external_id, "");
    if (key !== null || size >= most.bytes) return stop();
  }
  if (players.length === most.players) return stop();

  for (const value of appLines(store)) add(value);
  // In this piece when they fit, so that an app without them needs no more pieces.
  const parts = partsPart(store, 0, null, most.bytes - size, noNames);
  lines.push(...lastLines(store), ...parts.lines);
  return { lines, next: parts.next };
}

/** The lines of the parts, from one of them on, until the piece is full. */
function partsPart(store: Store, from: number, after: string | null, bytes: number, noNames: boolean): { lines: string[]; next: string | null } {
  const lines: string[] = [];
  let size = 0;
  for (const [i, life] of lives().entries()) {
    if (i < from || !life.appLines) continue;
    do {
      if (size >= bytes) return { lines, next: PARTS + JSON.stringify([i, after]) };
      const part = life.appLines(store, after, noNames);
      for (const value of part.lines) size += lines[lines.push(JSON.stringify(value)) - 1]!.length;
      after = part.next;
    } while (after !== null);
  }
  return { lines, next: friendsMode(store) !== null ? `${FRIENDS}0` : flowNext(store, noNames) };
}

/** The counts that a copy has also when they are 0. */
const ALWAYS = new Set<string>(["events", "requests", "players", "month_players", "new_players", "week_players", "rows_read", "busy_ms"] satisfies Count[]);
function lastLines(store: Store) {
  const lines: string[] = [];
  const add = (value: object) => lines.push(JSON.stringify(value));
  for (const { day, refused_json, actions_json, rows_written, ...counts } of store.all<Record<(typeof COUNTS)[number], number | null> & { day: string; refused_json: string; actions_json: string | null; rows_written: number }>(
    `SELECT day, ${COUNTS}, refused_json, actions_json, rows_written FROM usage_day ORDER BY day`,
  )) {
    // Left out: a count that we do not know, which is null, and one of games or of a part that did nothing.
    const said = Object.fromEntries(Object.entries(counts).filter(([name, times]) => times !== null && (times || ALWAYS.has(name))));
    add({ usage: { day, ...said, rows_written, refused: JSON.parse(refused_json), ...(actions_json !== null && { actions: JSON.parse(actions_json) }) } });
  }
  // One line for each day. shortcut: all in one piece, about 100 bytes a day for a small game. Give them a cursor when an app has players everywhere on every platform.
  for (const { day, counts } of store.all<{ day: string; counts: string }>("SELECT day, json_group_array(json_array(country, platform, count)) AS counts FROM open_day GROUP BY day ORDER BY day")) {
    add({ opens: { day, counts: JSON.parse(counts) } });
  }
  for (const visits of store.all("SELECT day, visitors, month_visitors FROM visitor_day ORDER BY day")) add({ visits });
  for (const key_use of store.all("SELECT day, key, reads, lists, writes, deletions, refused FROM key_day ORDER BY day, key")) add({ key_use });
  for (const value of [...webhookLines(store), ...moduleLines(store)]) add(value);
  return lines;
}

const flowNext = (store: Store, noNames: boolean) => (store.all("SELECT 1 FROM flow LIMIT 1").length ? `${FLOW}${JSON.stringify(["", 0, ""])}` : messagesNext(store, noNames));
const messagesNext = (store: Store, noNames: boolean) => (store.all("SELECT 1 FROM outbox LIMIT 1").length ? `${MESSAGES}0` : feedbackNext(store, noNames));
const feedbackNext = (store: Store, noNames: boolean) => (!noNames && store.all("SELECT 1 FROM feedback LIMIT 1").length ? FEEDBACK : null);

function flowPart(store: Store, after: FlowSpot, most: number, noNames: boolean) {
  const { lines, next } = flowLines(store, after, oldestLine(store, store.now()), most);
  return { lines: lines.map((value) => JSON.stringify(value)), next: next ? `${FLOW}${JSON.stringify(next)}` : messagesNext(store, noNames) };
}

function messagesPart(store: Store, after: number, noNames: boolean) {
  const { lines, next } = messageLines(store, after);
  const kept = noNames ? lines.filter(({ message: { kind, state } }) => kind !== "player.deleted" || state === "waiting") : lines;
  return { lines: kept.map((value) => JSON.stringify(value)), next: next === null ? feedbackNext(store, noNames) : `${MESSAGES}${next}` };
}

function feedbackPart(store: Store, after: string) {
  const { lines, next } = feedbackLines(store, after, store.now());
  return { lines: lines.map((value) => JSON.stringify(value)), next: next === null ? null : FEEDBACK + next };
}

function deletedPart(store: Store, after: string, most: number) {
  const rows = store.all<{ hash: string; at: number; received: number }>("SELECT hash, at, received FROM deleted WHERE hash > ? ORDER BY hash LIMIT ?", after, most);
  return { lines: rows.map((deleted) => JSON.stringify({ deleted })), next: rows.length === most ? DELETED + rows.at(-1)!.hash : null };
}

// The shapes of the lines. Ids and codes are not checked by today's rules again: a rule that gets stricter must not make an old copy useless.
const text = z.string().min(1).max(128);
const values = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).nullable();
const count = z.int().min(0);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const side = z.enum(["player", "guest"]).optional();
const how = z.strictObject({ add: z.boolean(), keep: side, saves: side, fresh: z.boolean().optional(), unsigned: z.boolean().optional(), signed_in_with: way.nullable().optional() });
export const line = z.union([
  z.strictObject({ board: boardInput }),
  z.strictObject({
    player: text,
    handle: text,
    look: values,
    look_changed_at: moment.nullable(),
    first_event_at: moment,
    last_day: z.iso.date().nullable(),
    imported_on: z.iso.date().optional(),
    guest: z.literal(true).optional(),
    hidden: z.enum(["public", "everyone"]).optional(),
    hidden_by_player: z.literal(true).optional(),
    studio: z.literal(true).optional(),
    name: text.optional(),
    tag: count.optional(),
    reserved_name: z.strictObject({ name: text, tag: count, until: moment }).optional(),
    name_changed_at: moment.optional(),
    ...HELD_NAMES, // For whoever reads the file. A restore takes no name from it.
    no_name: z.literal(true).optional(),
    no_feedback: z.literal(true).optional(),
    no_segments: z.literal(true).optional(),
    no_invites: z.literal(true).optional(),
    no_recent: z.literal(true).optional(),
    no_groups: z.literal(true).optional(),
    no_creations: z.literal(true).optional(),
    restricted_since: moment.optional(),
    secrets_ended: count.optional(),
    made_by_game: z.literal(true).optional(),
    signed_in: z.literal(true).optional(),
    signed_in_with: provider.optional(),
    sign_ins: z.array(z.strictObject({ id: text, provider, added_at: moment, used_at: moment.optional() })).optional(),
    joins: count.optional(),
    has_block: z.literal(true).optional(), // For worker/restore-rules.ts. The blocks have lines of their own.
    passkeys: z.array(z.strictObject({ id: z.string().min(1).max(1400), domain: z.string().min(1).max(253), key: z.string().min(1).max(1024), created_at: moment, handle: text })).optional(),
    ...HOLDINGS,
    ...LEAGUE_HOLDINGS,
    ...TEAM_HOLDINGS,
    entries: z.array(
      z.strictObject({ board: text, period: z.union([z.iso.date(), text.regex(/^[A-Z0-9]{8}\.\d+$/)]).nullable(), segment: text.nullable(), score: z.int(), tiebreak: z.int(), version: z.int().nullable(), show: values, occurred_at: moment }),
    ),
    recent: z.array(z.strictObject({ board: text, segment: text.nullable(), score: z.int(), tiebreak: z.int(), show: values, occurred_at: moment })).optional(),
  }),
  z.strictObject({ keys_of: text, event_keys: z.array(z.strictObject({ key: z.string().min(1).max(160), // The key of a message, and of an event from a game, has a word of ours before the 128 of the developer.
      received_at: moment })) }),
  z.strictObject({
    usage: z.strictObject({ day: z.iso.date(), events: count, requests: count, players: count, month_players: count, new_players: count.optional(), week_players: count.optional(), open_calls: count.optional(), open_players: count.optional(), open_month_players: count.optional(), open_saves: count.optional(), open_social: count.optional(), open_friends: count.optional(), open_taken: count.optional(), saves: count.optional(), friends: count.optional(), messages: count.optional(), open_invites: count.optional(), invites: count.optional(), open_items: count.optional(), items: count.optional(), open_rooms: count.optional(), rooms: count.optional(), open_cups: count.optional(), cups: count.optional(), open_creations: count.optional(), creations: count.optional(), open_crashes: count.optional(), rows_read: count.optional(), busy_ms: count.optional(), refused: z.record(z.string(), count), actions: z.array(z.tuple([z.string().max(32), count, count])).optional(), rows_written: count }),
  }),
  z.strictObject({
    source_day: z.strictObject({ day: z.iso.date(), source, players: count, new_players: count, first_players: count, week_players: count, month_players: count, actions: z.array(z.tuple([z.string().max(32), count, count])) }),
  }),
  z.strictObject({ opens: z.strictObject({ day: z.iso.date(), counts: z.array(z.tuple([text, text, count])) }) }),
  z.strictObject({ visits: z.strictObject({ day: z.iso.date(), visitors: count, month_visitors: count }) }),
  z.strictObject({ key_use: z.strictObject({ day: z.iso.date(), key: text, reads: count, lists: count, writes: count, deletions: count, refused: count }) }),
  z.strictObject({ deleted: z.strictObject({ hash, at: z.int(), received: z.int() }) }),
  z.strictObject({ merged_of: text, merged: z.array(z.strictObject({ hash, into: hash, how, at: z.int(), born: z.int() })) }), // Who was merged into this player: `merged` in schema.ts.
  z.strictObject({ join: z.strictObject({ guest: text, player: text, how, at: z.int() }) }), // In no copy. A restore makes it, to run a merge again: restore-rules.ts.
  z.strictObject({ clock: count }),
  z.strictObject({ hold: z.literal(true) }), // A restore begins: no timer runs until `sweep`.
  z.strictObject({ sweep: z.literal(true) }), // It ends: remove everyone who is on the deleted list, and run what is due.
  z.strictObject({ open_period: z.strictObject({ board: text, period: z.iso.date() }) }),
  ...LINES,
  TEAM_LINE,
  z.strictObject({ friends_of: text, takes_requests: z.literal(true).optional(), takes_followers: z.literal(true).optional(), show_online: z.literal(true).optional(), bonds: z.array(z.strictObject({ player: text, kind: z.enum(["asked", "friend", "follow", "block"]), expires_at: moment.optional() })) }),
  z.strictObject({ save: z.strictObject({ player: text, slot: text, version: count, saved_at: moment, data: z.string() }) }),
  z.strictObject({ warning: z.strictObject({ player: text, streak: text, at: moment, day: z.iso.date() }) }),
  z.strictObject({
    webhook: z.strictObject({ id: text, url: z.string(), events: z.array(z.enum(WEBHOOK_EVENTS)), version: z.int(), changed: z.int().nullable(), oldest: z.int().nullable(), off: z.int().nullable(), created: z.int() }),
  }),
  z.strictObject({ rules_module: z.strictObject({ code: z.string(), at: z.int(), can: z.strictObject({ judge: z.boolean(), room: z.boolean(), rules: text.nullable() }) }) }),
  z.strictObject({
    feedback_of: text,
    message: z.strictObject({ id: text, kind: text, text: z.string(), version: text.nullable(), marked: z.literal(true).optional(), sent_at: moment, done_at: moment.nullable(), ends_at: moment }),
  }),
  z.strictObject({
    message: z.strictObject({
      number: z.int(), endpoint: text, kind: z.enum([...WEBHOOK_EVENTS, "studio", "test"]), body: z.string(), state: z.enum(["waiting", "sent", "failed"]),
      tries: count, due: z.int().nullable(), status: z.int().nullable(), ends: z.int(),
    }),
  }),
]);

/** How often something was done, in a list of actions. In SQL. */
const DONE = (list: string) => `(SELECT total(value ->> 1) FROM json_each(${list}))`;
const NO_LINE = "The copy has a line that does not fit.";
type Line = z.output<typeof line>;
/** A line of ours, or one of a part, which nobody here reads. */
function parse(value: string): { own: Line } | { part: unknown } {
  try {
    const said: unknown = JSON.parse(value);
    const own = line.safeParse(said);
    return own.success ? { own: own.data } : { part: z.union(lives().flatMap(({ shapes }) => shapes ?? [])).parse(said) };
  } catch {
    // The cause is not passed on: it can quote the line, and a line holds a player's id.
    throw new Error(NO_LINE);
  }
}

/** Throws when a line does not fit. A restore asks before it empties the app. */
export const checkPart = (lines: string[]) => lines.forEach(parse);

/** A deletion can arrive while a restore runs, after its player is loaded. */
function sweep(store: Store) {
  for (let after = 0; ; ) {
    const players = store.all<{ number: number; id: string; created: number }>("SELECT number, external_id AS id, created FROM player WHERE number > ? ORDER BY number LIMIT 1000", after);
    remove(store, players.filter(({ id, created }) => store.all("SELECT 1 FROM deleted WHERE hash = ? AND at >= ?", store.hash(id), created).length));
    if (players.length < 1000) return;
    after = players.at(-1)!.number;
  }
}

/**
 * Runs a merge again that happened after the copy was made, by the same choice and as at its moment, so that a player who signed in since keeps what they did as a guest. It is the merge itself, so nothing here has to follow its rules.
 * Nobody hears of it: they did when it happened. A total that would be counted against the player's choice is never added. When neither try fits, the guest goes with the sweep.
 */
function joinAgain(store: Store, { guest, player, how: { fresh, unsigned, ...how }, at }: { guest: string; player: string; how: How; at: number }, now: number) {
  const [who] = store.all<{ number: number; restricted: number | null }>("SELECT number, restricted FROM player WHERE external_id = ?", player);
  if (!who || !numberOf(store, guest)) return; // Deleted since, or done by an earlier piece.
  const key = `merge ${store.hash(guest).slice(0, 32)}`;
  // Restricted since: then it was not when the two became one. The mark comes back in the same change.
  const restrict = (since: number | null) => store.all("UPDATE player SET restricted = ? WHERE number = ?", since, who.number);
  if (who.restricted !== null) restrict(null);
  store.quiet = true;
  try {
    const run = (how: How) => decide(store, player, { guest, ...how }, key, Math.min(at, now), who.number, { fresh, unsigned });
    if ("refused" in run(how)) run({ add: false, keep: "player", saves: "player" });
  } finally {
    store.quiet = false;
  }
  if (who.restricted !== null) restrict(who.restricted);
  store.all("DELETE FROM event_key WHERE player = ? AND key = ?", who.number, key); // Nobody sends it.
}

/**
 * Loads lines of an export into an app without players, in the order of the file. The same piece twice changes nothing.
 * A player on the deleted list stays out, by the same rule as a deletion: they were first seen before the moment of it.
 * `players` says how many of the piece are in the app.
 */
export function restorePart(store: Store, lines: string[], now: number): { players: number } {
  const read = lines.map(parse);
  const own = read.flatMap((one) => ("own" in one ? [one.own] : []));
  // Never back: a player of the copy can be from the time that its clock had, and could not be deleted before that time comes.
  const clock = Math.max(store.offset, ...own.map((value) => ("clock" in value ? value.clock : 0)));
  if (clock > store.offset) {
    now += clock - store.offset;
    store.all("UPDATE meta SET clock = ?", clock);
    store.offset = clock;
  }
  const boards = own.flatMap((value) => ("board" in value ? [value.board] : []));
  if (boards.length && "refused" in saveBoards(store, boards, false, now, true)) throw new Error("The boards of the copy do not fit the boards of the app.");

  return store.change(now, () => {
    const found = new Map<string, Board>();
    const boardOf = (key: string) => {
      const board = found.get(key) ?? boardFor(store, key);
      if (!board) throw new Error("The copy has an entry on a board that it does not have.");
      found.set(key, board);
      return board;
    };
    let players = 0;
    const progress = restorer(store, now);
    for (const one of read) {
      if ("part" in one) {
        if (!lives().some((life) => life.restore?.(store, one.part, now))) throw new Error(NO_LINE);
        continue;
      }
      const value = one.own;
      if ("player" in value) {
        const number = playerFor(store, value.player, value.first_event_at, "restored");
        if (number === null) continue;
        players++;
        // A new player got a random handle. Theirs comes back.
        store.all("UPDATE OR IGNORE player SET handle = ? WHERE number = ? AND handle <> ?", value.handle, number, value.handle);
        if (value.last_day) store.all("UPDATE player SET last_day = ? WHERE number = ? AND ifnull(last_day, '') < ?", value.last_day, number, value.last_day);
        if (value.imported_on) store.all("UPDATE player SET loaded = ?1 WHERE number = ?2 AND ifnull(loaded, '') < ?1", value.imported_on, number);
        if (value.guest) store.all("UPDATE player SET guest = 1 WHERE number = ? AND guest = 0", number);
        // Their secret works again, unless it was ended: it is sealed, and we keep none.
        const device = value.made_by_game ? 1 : value.signed_in ? 2 : 0;
        if (device) store.all("UPDATE player SET device = ? WHERE number = ? AND device = 0", device, number);
        if (value.signed_in_with) store.all("UPDATE player SET provider = ? WHERE number = ? AND provider IS NULL", value.signed_in_with, number);
        if (value.joins) store.all("UPDATE player SET joins = ?1 WHERE number = ?2 AND joins < ?1", value.joins, number);
        // Those of now, where the player is there now: worker/restore-rules.ts.
        for (const one of value.sign_ins ?? []) putSignIn(store, number, one.id, one.provider, one.added_at, one.used_at);
        // No name comes from a copy: those of now go in at the end of a restore (`putNamesBack`). A stop does.
        if (value.no_name) store.all(`UPDATE player SET no_name = 1, ${NO_NAME} WHERE number = ? AND no_name = 0`, number);
        if (value.no_feedback) store.all("UPDATE player SET no_feedback = 1 WHERE number = ? AND no_feedback = 0", number);
        // Their no to player segments, of the copy or of now: worker/restore-rules.ts.
        if (value.no_segments) setChoice(store, number, false);
        for (const no of NEW_NOES) if (value[no]) store.all(`UPDATE player SET ${no} = 1 WHERE number = ? AND ${no} = 0`, number);
        if (value.restricted_since !== undefined) store.all("UPDATE player SET restricted = ?1 WHERE number = ?2 AND restricted IS NULL", value.restricted_since, number);
        // The higher number of the copy and of now: worker/restore-rules.ts. A stolen secret must not work again.
        if (value.secrets_ended) store.all("UPDATE player SET secrets_ended = ?1 WHERE number = ?2 AND secrets_ended < ?1", value.secrets_ended, number);
        // `studio` stays no. The player may have taken their yes back after the copy, and only the developer's server knows. It sends the yes again.
        // Before the entries, so that each goes into the right pool.
        if (value.hidden) store.all("UPDATE player SET hidden_dev = ?1 WHERE number = ?2 AND hidden_dev < ?1", hiddenLevel(value.hidden), number);
        if (value.hidden_by_player) setSelfHidden(store, number, true);
        if (value.look && value.look_changed_at !== null) setLook(store, number, value.look, value.look_changed_at);
        for (const { board: key, period, segment, score, tiebreak, version, show, occurred_at } of value.entries) {
          const board = boardOf(key);
          if (windowOf(board.settings)) continue; // It is worked out from `recent`.
          const sent = { score, tiebreak, version: version ?? undefined, show: show ?? undefined };
          enter(store, number, board, entryOf(board.settings, sent, period ?? "", segment ?? undefined, occurred_at));
        }
        for (const [key, rows] of Map.groupBy(value.recent ?? [], ({ board }) => board)) {
          const board = boardOf(key);
          // What left the board since the copy stays out.
          const entries = rows.map(({ score, tiebreak, show, segment, occurred_at }) => entryOf(board.settings, { score, tiebreak, show: show ?? undefined }, "", segment ?? undefined, occurred_at));
          if (windowOf(board.settings)) putRecent(store, number, board, entries, false);
        }
        for (const { id, domain, key, created_at, handle } of value.passkeys ?? []) {
          store.all("INSERT INTO passkey (id, player, domain, key, created, handle) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", id, number, domain, key, created_at, handle);
        }
        progress.player(number, value);
        restoreMember(store, number, value, boardOf);
        restoreLeagues(store, number, value, now);
      } else if ("friends_of" in value) restoreFriends(store, value);
      else if ("feedback_of" in value) restoreFeedback(store, value.feedback_of, value.message);
      else if (progress.line(value)) {
        continue;
      } else if ("keys_of" in value) {
        const player = numberOf(store, value.keys_of);
        if (!player) continue;
        for (const { key, received_at } of value.event_keys) {
          // An old copy holds keys that are past their end date.
          if (received_at >= oldestKey(now)) store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", player, key, received_at);
        }
      } else if ("usage" in value) {
        const { day, refused, actions, rows_written, ...counts } = value.usage;
        // The higher number wins: what an app used did happen, whatever copy it goes back to. A null is not known, so any number is higher.
        store.all(
          `INSERT INTO usage_day (day, ${COUNTS}, refused_json, actions_json, rows_written) VALUES (?, ${COUNTS.map(() => "?")}, ?, ?, ?)
           ON CONFLICT DO UPDATE SET ${COUNTS.map((count) => `${count} = max(ifnull(${count}, excluded.${count}), ifnull(excluded.${count}, ${count}))`)},
             refused_json = iif(excluded.events >= events, excluded.refused_json, refused_json),
             actions_json = iif(actions_json IS NULL OR (excluded.events >= events AND excluded.actions_json IS NOT NULL), excluded.actions_json, actions_json),
             rows_written = max(rows_written, excluded.rows_written)`,
          day,
          ...COUNTS.map((count) => counts[count] ?? (count === "new_players" || count === "week_players" ? null : 0)),
          JSON.stringify(refused),
          actions ? JSON.stringify(actions) : null,
          rows_written,
        );
      } else if ("source_day" in value) {
        const { day, source, actions, ...counts } = value.source_day;
        const names = ["players", "new_players", "first_players", "week_players", "month_players"] as const;
        // The higher number, as for the usage. The list with more in it is the later one: both are of one day.
        store.all(
          `INSERT INTO source_day (day, source, ${names}, actions_json) VALUES (?, ?, ${names.map(() => "?")}, ?)
           ON CONFLICT DO UPDATE SET ${names.map((name) => `${name} = max(${name}, excluded.${name})`)}, actions_json = iif(${DONE("excluded.actions_json")} >= ${DONE("actions_json")}, excluded.actions_json, actions_json)`,
          day,
          source,
          ...names.map((name) => counts[name]),
          JSON.stringify(actions),
        );
      } else if ("opens" in value) {
        const { day, counts } = value.opens;
        for (const one of counts) store.all("INSERT INTO open_day (day, country, platform, count) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET count = max(count, excluded.count)", day, ...one);
      } else if ("visits" in value) {
        const { day, visitors, month_visitors } = value.visits;
        store.all("INSERT INTO visitor_day (day, visitors, month_visitors) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET visitors = max(visitors, excluded.visitors), month_visitors = max(month_visitors, excluded.month_visitors)", day, visitors, month_visitors);
      } else if ("key_use" in value) {
        const { day, key, reads, lists, writes, deletions, refused } = value.key_use;
        store.all(
          `INSERT INTO key_day (day, key, reads, lists, writes, deletions, refused) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET reads = max(reads, excluded.reads), lists = max(lists, excluded.lists), writes = max(writes, excluded.writes), deletions = max(deletions, excluded.deletions), refused = max(refused, excluded.refused)`,
          day, key, reads, lists, writes, deletions, refused,
        );
      } else if ("deleted" in value) {
        const { hash, at, received } = value.deleted;
        store.all("INSERT INTO deleted (hash, at, received) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = max(at, excluded.at), received = max(received, excluded.received)", hash, at, received);
      } else if ("merged_of" in value) {
        const player = numberOf(store, value.merged_of);
        // Those of now come last: they say who has it all now.
        if (player) for (const { hash, into, how, at, born } of value.merged) store.all("INSERT INTO merged (hash, at, player, into_hash, born, how_json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET player = excluded.player", hash, at, player, into, born, JSON.stringify(how));
      } else if ("join" in value) joinAgain(store, value.join, now);
      else if ("hold" in value) hold(store, now);
      else if ("sweep" in value) {
        sweep(store);
        sweepSaves(store, now);
        dropLostSegments(store);
        moveHiddenSeats(store);
        for (const life of lives()) life.sweep?.(store, now);
        // Only now is everything in, so nobody who was deleted gets a prize. Here and not in the alarm, so that these rows are not the app's either.
        release(store);
        runDue(store, now);
      } else if ("open_period" in value) restorePeriod(store, boardOf(value.open_period.board), value.open_period.period, now);
      else if ("warning" in value) restoreWarning(store, value.warning);
      else if ("save" in value) restoreSave(store, value.save);
      else if ("webhook" in value) restoreWebhook(store, value.webhook);
      else if ("rules_module" in value) restoreModule(store, value.rules_module);
      else if ("message" in value) restoreMessage(store, value.message);
    }
    store.waive();
    return { players };
  });
}
