import { boardFor, listBoards } from "./board";
import type { PlayerInfo, PlayerLine, PlayerList, SameName } from "../contract";
import { formOf, sameName } from "../player-name";
import { MOST_PLAYERS } from "../numbers";
import type { Provider } from "../schemas";
import { creationIn, creationPeriod, openCreation, periodOfCode } from "./creations";
import { removeEntries } from "./erase";
import { feedbackOf } from "./feedback";
import { friendCounts, friendsOfCopy } from "./friends";
import { HIDDEN } from "./hidden";
import { messagesAbout } from "./outbox";
import { lives } from "./parts";
import { passkeyAsksOf, passkeysOf } from "./passkey";
import { periodOf } from "./period";
import { type NameRow, allNumbered, atHome, nameChecks, nameCountry, named } from "./player";
import { newestMembers, segmentsOf } from "./segment";
import { rulesOf, timesOf } from "./setup";
import { rowsOf } from "./sign-ins";
import { warningsOf } from "./timer";
import { PLAYER, type Player, madeHow, playerLine, signedInWith } from "./export";
import { ledgerOf } from "./progress";
import { saveList, wholeSaves } from "./saves";
import { stored } from "./schema";
import type { Outcome, Refusal, SentEvent } from "./score";
import { dateOf, windowOf } from "./day";
import { DAY, type Store, iso, numberOf } from "./store";
import { steamOfCopy, takeOff } from "./steam";
import { removeParts, teamOfPlayer } from "./team";
import { marksOf } from "./unusual";
import { proofsOf } from "./waiting";
import { removeRecent } from "./window";
import { standing } from "./view";

/** All that we hold about one player, for a player who asks for a copy. Null when we hold nothing. `byGame`: a game fetches it. */
export function copyOf(store: Store, id: string, byGame = false) {
  // With the mark of a reported name. Only this copy has it: it is for the player, and the export is not.
  const [player] = store.all<Player & { name_reported: number }>(`SELECT ${PLAYER}, name_reported FROM player WHERE external_id = ?`, id);
  if (!player) return null;
  // Left out when there are none, as for most players.
  const segments = segmentTitles(store, player.number);
  const [warnings, messages] = [warningsOf(store, player.number), messagesAbout(store, id)];
  const feedback = feedbackOf(store, player.number, store.now());
  const saves = wholeSaves(store, player.number);
  const friends = friendsOfCopy(store, player.number, store.now());
  const unusual = marksOf(store, player.number);
  const waiting = proofsOf(store, player.number, store.now());
  const steam = steamOfCopy(store, player.number); // Only this copy has the SteamID.
  const { lines: ledger } = ledgerOf(store, player.number, [0, 0], 0, -1); // Every line: -1 is no limit.
  // The codes and their hashes are not in it: they open something, and say nothing about the player.
  const codes = store
    .all<{ kind: string; ends: number }>("SELECT kind, ends FROM move_code WHERE player = ? ORDER BY kind", player.number)
    .map(({ kind, ends }) => ({ kind, expires_at: kind === "recovery" ? null : iso(ends) }));
  // The hashes say nothing to the player, and the one who is gone was theirs too.
  const merged = store.all<{ at: number }>("SELECT at FROM merged WHERE player = ? ORDER BY at", player.number).map(({ at }) => ({ merged_at: iso(at) }));
  const passkeys = passkeysOf(store, player.number); // Without the keys.
  const asks = passkeyAsksOf(store, player.number);
  const runs = store
    .all<{ board: string; started: number; used: number | null }>("SELECT key AS board, started, used FROM run JOIN board ON board.id = run.board WHERE player = ? ORDER BY started", player.number)
    .map(({ board, started, used }) => ({ board, started_at: iso(started), used: used === 1 }));
  return {
    ...playerLine(store, player),
    label: named(player, allNumbered(store)).label, // As a board shows them.
    // A visitor reported their name. "waiting": the developer has not answered. "kept": they looked, and the name stays.
    ...nameChecks(store, player.number),
    ...nameCountry(store, player.number),
    ...(player.name_reported ? { name_reported: player.name_reported < 0 ? "kept" : "waiting" } : {}),
    ...(segments.length ? { segments } : {}), // As it is now: we store no list of who is in one.
    ...(warnings.length ? { warnings } : {}),
    ...(messages.length ? { messages } : {}),
    ...(feedback.length ? { feedback } : {}), // What they wrote to the developer.
    ...(saves.length ? { saves } : {}),
    ...(unusual.length ? { unusual_scores: unusual } : {}),
    ...(waiting.length ? { waiting_scores: waiting } : {}), // With the proofs.
    ...(steam && { steam_sync: steam }),
    ...(friends && { friends }), // Handles only, and never who blocked them.
    ...(ledger.length ? { ledger } : {}),
    ...(codes.length ? { move_codes: codes } : {}),
    ...(merged.length ? { players_merged: merged } : {}),
    ...(passkeys.length ? { passkeys } : {}),
    ...(asks.length ? { passkey_options: asks } : {}),
    ...(runs.length ? { runs } : {}),
    ...(Object.assign({}, ...lives().map((life) => life.copy?.(store, player.number, byGame))) as object),
    event_keys: store.all<{ key: string; received: number }>("SELECT key, received FROM event_key WHERE player = ? ORDER BY received", player.number).map(({ key, received }) => ({ key, received_at: iso(received) })),
    events: store
      .all<{ event_json: string; time: number }>("SELECT event_json, time FROM event_log WHERE json_extract(event_json, '$.player') = ? ORDER BY number", id)
      .map(({ event_json, time }) => ({ received_at: iso(time), event: JSON.parse(event_json) as Record<string, string> })),
  };
}

const segmentTitles = (store: Store, player: number) => {
  const setup = rulesOf(store);
  return segmentsOf(store, setup, setup.segments, player, store.now()).map(({ title }) => title);
};

type LineRow = NameRow & { number: number; external_id: string; created: number; last_day: string | null; loaded: string | null; guest: number; device: number; provider: Provider | null };
const LINE = "number, external_id, handle, name, name_tag, name_late, created, last_day, loaded, guest, device, provider";
/** The last day with an event. An import gives a player a day before it that is none (`loadedDay`), and nothing tells it from a real one of that time, so no day before the import is shown. */
const eventDay = ({ last_day, loaded }: Pick<LineRow, "last_day" | "loaded">) => (last_day !== null && loaded !== null && last_day < loaded ? null : last_day);

function linesOf(store: Store, rows: LineRow[]): PlayerLine[] {
  const all = allNumbered(store, rows);
  return rows.map((row) => {
    const joined = rowsOf(store, row.number).map(({ provider }) => provider); // With a row there, the first sign-in is one of them or gone.
    const ways = joined.length ? joined : row.provider ? [row.provider] : [];
    return {
      player: row.external_id,
      handle: row.handle,
      ...named(row, all),
      first_event_at: iso(row.created),
      last_day: eventDay(row),
      ...(row.guest ? { guest: true as const } : {}),
      ...madeHow(row.device),
      ...(ways.length && { signs_in_with: [...new Set(ways)] }),
    };
  });
}

/** How many players there are, and how many of them we first heard of since midnight UTC, also by a name alone. It reads the newest 10,000 and no more, so that nobody pays for a count of millions of rows. */
export const countPlayers = (store: Store, now: number) =>
  store.all<{ total: number; new_today: number }>(
    `SELECT count(*) AS total, ifnull(sum(created >= ?), 0) AS new_today FROM (SELECT created FROM player ORDER BY number DESC LIMIT ${MOST_PLAYERS})`,
    now - (now % DAY),
  )[0]!;

/** Everybody, who came last first, also a player without an event. `from`: the `next` of the page before. Only the first page counts, because a count reads far more rows than a page. */
export function newestPlayers(store: Store, limit: number, now: number, from?: number): PlayerList {
  const rows = store.all<LineRow>(`SELECT ${LINE} FROM player WHERE number < ? ORDER BY number DESC LIMIT ?`, from ?? Number.MAX_SAFE_INTEGER, limit);
  return { ...(from === undefined && { counts: countPlayers(store, now) }), players: linesOf(store, rows), next: rows.length === limit ? String(rows.at(-1)!.number) : null };
}

const SAME_NAME = 50; // One screen. With its number, a name leads to one player.
/** Two statements, so that each one is a walk of the index: thousands of players can have one name. */
function rowsNamed(store: Store, text: string) {
  const [, name, tag] = /^(.+?)(?:#(\d{4,9}))?$/u.exec(formOf(text)) ?? [];
  const key = sameName(name ?? "");
  if (!key) return [];
  if (tag !== undefined) return store.all<LineRow>(`SELECT ${LINE} FROM player WHERE name_key = ? AND name_tag = ?`, key, Number(tag));
  return store.all<LineRow>(`SELECT ${LINE} FROM player WHERE name_key = ? ORDER BY name_tag LIMIT ?`, key, SAME_NAME + 1);
}
const sameNamed = (store: Store, rows: LineRow[], more: boolean): SameName => ({ same_name: linesOf(store, rows.sort((a, b) => a.number - b.number)), more });

/** Who has this name, in any spelling, such as Ann. With its number, such as Ann#7310, one player at most. Of these, the first to come is the first in the list. */
export function playersNamed(store: Store, text: string): SameName {
  const rows = rowsNamed(store, text);
  return sameNamed(store, rows.slice(0, SAME_NAME), rows.length > SAME_NAME);
}

/** The players in a segment, in the lines of the list of all players. */
export function segmentPlayers(store: Store, key: string, limit: number, now: number, from?: number): Refusal | PlayerList {
  const said = newestMembers(store, key, limit, now, from);
  if ("refused" in said) return said;
  const rows = store.all<LineRow>(`SELECT ${LINE} FROM player WHERE number IN (SELECT value FROM json_each(?)) ORDER BY number DESC`, JSON.stringify(said.numbers));
  return { players: linesOf(store, rows), next: said.next === null ? null : String(said.next) };
}

/** The same search as for all players, by an id or a name, and only who is in the segment now. An id wins when its player is in it. */
export function segmentPlayersNamed(store: Store, key: string, text: string, now: number): Refusal | SameName {
  const setup = rulesOf(store);
  const segment = setup.segments.find((one) => one.key === key);
  if (!segment) return { refused: "unknown_segment" };
  const inIt = ({ number }: LineRow) => segmentsOf(store, setup, [segment], number, now).length > 0;
  const byId = store.all<LineRow>(`SELECT ${LINE} FROM player WHERE external_id = ?`, text).filter(inIt);
  if (byId.length) return sameNamed(store, byId, false);
  const rows = rowsNamed(store, text);
  return sameNamed(store, rows.slice(0, SAME_NAME).filter(inIt), rows.length > SAME_NAME);
}

const ENTRIES = 50; // shortcut: a place costs a sum over the tallies, so only the newest entries. Page them when a developer asks for older ones.

/**
 * One player with the place of each entry, for the developer's page. Null when we hold nothing.
 * With `now`, only the entries of the period that each board is in at that moment, each with how its score is shown. A board with a list for each creation is in none, but for the list of `creation`.
 */
export function placesOf(store: Store, id: string, now?: number, creation?: string): PlayerInfo | null {
  const [player] = store.all<Player & { name_reported: number }>(`SELECT ${PLAYER}, name_reported FROM player WHERE external_id = ?`, id);
  if (!player) return null;
  const open = creation === undefined ? null : openCreation(store, creation);
  const played = open && creationPeriod(open);
  // Before the limit: the old days of a daily board must not push out a board that was not played for a while.
  const running = now === undefined ? null : JSON.stringify(Object.fromEntries(listBoards(store).map(({ key, creations }) => [key, creations ? played : periodOf(boardFor(store, key)!.settings, undefined, now)])));
  const entries = store.all<{ key: string; period: string; segment: string | null; score: number; tiebreak: number; occurred: number }>(
    `SELECT key, period, segment, score, tiebreak, occurred FROM entry JOIN board ON board.id = abs(entry.board)
     WHERE player = ?1 AND (?2 IS NULL OR period = (SELECT value FROM json_each(?2) AS running WHERE running.key = board.key))
     ORDER BY occurred DESC, board.id LIMIT ?3`,
    player.number,
    running,
    ENTRIES,
  );
  const team = teamOfPlayer(store, player.number);
  const segments = now === undefined ? segmentTitles(store, player.number) : [];
  const saves = now === undefined ? saveList(store, player.number) : [];
  const friends = now === undefined ? friendCounts(store, player.number, store.now()) : undefined;
  return {
    player: id,
    handle: player.handle,
    ...named(player, allNumbered(store)),
    ...(player.no_name ? { no_name: true as const } : {}),
    ...(player.no_feedback ? { no_feedback: true as const } : {}),
    ...(player.no_creations ? { no_creations: true as const } : {}),
    first_event_at: iso(player.created),
    last_day: eventDay(player),
    ...(player.guest ? { guest: true as const } : {}),
    ...(player.hidden_dev ? { hidden: HIDDEN[player.hidden_dev]! } : {}),
    ...(player.hidden_self ? { hidden_by_player: true as const } : {}),
    ...(player.studio ? { studio: true as const } : {}),
    ...madeHow(player.device),
    ...(now === undefined && signedInWith(store, player)),
    ...(team && { team }),
    ...(saves.length && { saves }), // Without what is in them.
    ...(friends && { friends }), // How many, and never who.
    ...(segments.length > 0 && { segments }),
    ...(now === undefined && { ...nameChecks(store, player.number), ...(player.name_reported > 0 && { name_reported: true as const }), ...atHome(player) }),
    ...(now === undefined && player.no_segments ? { no_segments: true as const } : {}),
    ...(now === undefined && player.restricted !== null ? { restricted_since: iso(player.restricted) } : {}),
    ...(now === undefined && player.secrets_ended ? { secrets_ended: player.secrets_ended } : {}),
    entries: entries.map(({ key, period, segment, score, tiebreak, occurred }) => {
      const board = boardFor(store, key)!;
      return {
        board: key,
        title: board.title,
        ...(creationIn(period) ? { period: null, ...creationIn(period) } : { period: period || null }),
        segment,
        score: stored(board.settings.order, score),
        tiebreak: stored(board.settings.tiebreak_order, tiebreak),
        ...standing(store, board, period, { score, tiebreak, player: player.number }, player.hidden === 2),
        occurred_at: iso(occurred),
        ...(now !== undefined && { shown: board.settings.shown, ...(board.settings.unchecked && { unchecked: true }) }),
      };
    }),
  };
}

/** The outcomes of an event, each with the place of the player's entry on that board and in that period. A refused result has none. */
export function withPlaces(store: Store, id: string, scores: Outcome[]): (Outcome & { place?: number | null; of?: number })[] {
  const [player] = store.all<{ number: number; hidden: number }>("SELECT number, hidden FROM player WHERE external_id = ?", id);
  return scores.map((one) => {
    const board = boardFor(store, one.board);
    if (!player || !board || one.result === "refused") return one;
    // With one entry on the whole board, the one that was kept can stand in another period.
    const { one_period } = board.settings;
    const pool = player.hidden === 2 ? -board.id : board.id;
    const [entry] = store.all<{ period: string; score: number; tiebreak: number }>(
      `SELECT period, score, tiebreak FROM entry WHERE player = ? AND board = ? ${one_period ? "" : "AND period = ?"}`,
      player.number,
      pool,
      ...(one_period ? [] : [one.period]),
    );
    return entry ? { ...one, ...standing(store, board, entry.period, { ...entry, player: player.number }, player.hidden === 2) } : one;
  });
}

/** Takes one entry off a board, so that a wrong one can be corrected: remove it, then import the right one. */
export function removeEntry(store: Store, id: string, key: string, period: string, now: number, creation?: string, version?: number): Refusal | { removed: number } {
  return store.change(now, (): Refusal | { removed: number } => {
    const board = boardFor(store, key);
    if (!board) return { refused: "unknown_board", board: key };
    if (board.settings.creations) {
      if (period) return { refused: "bad_period", board: key };
      if (creation === undefined) return { refused: "creation_needed", board: key };
      const list = periodOfCode(store, creation, version);
      if (list === null) return { refused: "unknown_creation", board: key };
      period = list;
    } else if (creation !== undefined || version !== undefined) return { refused: "no_creation_here", board: key };
    const player = numberOf(store, id);
    if (player === undefined) return { removed: 0 };
    removeParts(store, player, { board: board.id, period }); // What it gave to a team goes with it.
    // With all that is behind it, or the player's next score would move up. A named period is on no such board, and takes nothing.
    if (windowOf(board.settings) && period === "") removeRecent(store, player, [board]);
    const removed = removeEntries(store, player, { board: board.id, period });
    if (removed && board.settings.steam) takeOff(store, player, board.settings.steam);
    return { removed };
  });
}

/** The last events, newest first, with what became of each. A line past its end date is not shown, even before the cleanup takes it. */
export function lastEvents(store: Store, now: number) {
  return store
    .all<{ number: number; time: number; event_json: string; result: string; reason: string | null; handle: string | null }>(
      `SELECT event_log.number, time, event_json, result, reason, handle FROM event_log LEFT JOIN player ON external_id = json_extract(event_json, '$.player')
       WHERE time >= ? ORDER BY event_log.number DESC`,
      now - timesOf(store).log_days * DAY,
    )
    .map(({ number, time, event_json, result, reason, handle }) => {
      const event = JSON.parse(event_json) as { player?: string; board?: string; actions?: { name: string; amount?: number }[] };
      return {
        id: number,
        received_at: iso(time),
        player: event.player ?? null,
        handle,
        refused: reason,
        board: event.board ?? null, // The one that made us refuse the event.
        scores: reason ? [] : (JSON.parse(result) as Outcome[]),
        actions: (event.actions ?? []).map(({ name, amount }) => ({ name, amount })),
      };
    });
}

/** The same lines for a file of the developer, with the scores and the segment, and without `look` and `show`. */
export function eventsForFile(store: Store, now: number) {
  const { log_days: days } = timesOf(store);
  return store
    .all<{ number: number; time: number; event_json: string; result: string; reason: string | null }>("SELECT number, time, event_json, result, reason FROM event_log WHERE time >= ? ORDER BY number DESC", now - days * DAY)
    .map(({ number, time, event_json, result, reason }) => {
      const received = iso(time)!;
      if (reason !== null) return { number, received, refused: { reason, board: (JSON.parse(event_json) as { board?: string }).board } };
      const { player, key, at, segment, scores = [], actions = [] } = JSON.parse(event_json) as SentEvent;
      const said = JSON.parse(result) as Outcome[]; // In the order of the scores.
      return {
        number,
        received,
        event: { player, key, occurred: iso(at)!, segment, actions, scores: scores.map(({ score, tiebreak }, i) => ({ ...said[i]!, score, tiebreak })) },
      };
    });
}

/** When the last event came. The log forgets it after 7 days or sooner and never has what a game sends by itself. Where that was later, we still know the day, which goes by the real clock. */
export function lastEvent(store: Store, now: number) {
  const [last] = store.all<{ time: number }>("SELECT time FROM event_log WHERE time >= ? ORDER BY number DESC LIMIT 1", now - timesOf(store).log_days * DAY);
  const [{ day }] = store.all<{ day: string | null }>("SELECT max(day) AS day FROM usage_day WHERE players > 0") as [{ day: string | null }];
  return last && (!day || dateOf(last.time - store.offset) >= day) ? iso(last.time) : day && iso(Date.parse(day));
}
