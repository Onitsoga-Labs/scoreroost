import { boardFor, listBoards } from "./board";
import type { PlayerInfo, PlayerLine, PlayerList, PlayersFound, EventLine } from "../contract";
import { formOf, sameName } from "../player-name";
import type { Provider, SignedInBy } from "../schemas";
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
import { newestMembers, segmentsOf, walkBack } from "./segment";
import { rulesOf, timesOf } from "./setup";
import { warningsOf } from "./timer";
import { PLAYER, type Player, madeHow, playerLine, signedInWith } from "./export";
import { ledgerOf } from "./progress";
import { ON_SOURCE, asked, sourcesHere, sourcesOf } from "./sources";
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
import { countPlayers, nowOf, only, toldOf, waysHere, waysOf } from "./ways";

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
  const sources = sourcesOf(store, rows.map(({ number }) => number));
  const ways = waysOf(store, rows);
  return rows.map((row) => {
    return {
      player: row.external_id,
      handle: row.handle,
      ...named(row, all),
      first_event_at: iso(row.created),
      last_day: eventDay(row),
      ...(row.guest ? { guest: true as const } : {}),
      ...madeHow(row.device),
      ...(ways.has(row.number) && { signs_in_with: ways.get(row.number)! }),
      ...(sources.has(row.number) && { sources: sources.get(row.number)! }),
    };
  });
}

/**
 * Everybody, who came last first, also a player without an event. `from`: the `next` of the page before. `source`: only who played there. `signedIn`: only who signed in, or did not, or with one way.
 * Only the first page counts, because a count reads far more rows than a page, and names the sources and the ways for the filters. With `signedIn` it looks at a piece of the players only, so a page can be short: `walkBack`.
 */
export function newestPlayers(store: Store, limit: number, now: number, from?: number, source?: string, signedIn?: SignedInBy): PlayerList {
  const first = from === undefined && { counts: countPlayers(store, now, source), ...filtersOf(store) };
  if (signedIn !== undefined) return { ...first, ...pageOf(store, walkBack(store, limit, from, (players) => only(store, players, signedIn), source)) };
  const below = from ?? Number.MAX_SAFE_INTEGER;
  const rows = source === undefined
    ? store.all<LineRow>(`SELECT ${LINE} FROM player WHERE number < ? ORDER BY number DESC LIMIT ?`, below, limit)
    : store.all<LineRow>(`SELECT ${LINE} FROM player WHERE number IN (${ON_SOURCE}) ORDER BY number DESC`, asked(store, source), below, limit);
  return { ...first, players: linesOf(store, rows), next: rows.length === limit ? String(rows.at(-1)!.number) : null };
}
const filtersOf = (store: Store) => ({ sources: sourcesHere(store), ways: waysHere(store) });

const FOUND = 50; // One screen. More letters, or the number of a name, lead to fewer.
/** Behind every text that begins with it, so a search by the beginning is a walk of the index. */
const past = (text: string) => `${text}\u{10ffff}`;
/**
 * The rows for a search, one more than fit. By name: everybody whose name begins so, in any spelling, and first who has exactly this one. With its number, such as Ann#7310, one player at most.
 * By id: the player with exactly this id, or else those whose id begins so.
 * shortcut: "rn" is compared as "m", so "Cor" does not find "Corner", and "Corn" does. Compare the letters before that step when somebody misses a name.
 */
function rowsFound(store: Store, by: "name" | "player", text: string) {
  if (by === "player") {
    const exact = store.all<LineRow>(`SELECT ${LINE} FROM player WHERE external_id = ?`, text);
    return exact.length ? exact : store.all<LineRow>(`SELECT ${LINE} FROM player WHERE external_id > ? AND external_id < ? ORDER BY external_id LIMIT ?`, text, past(text), FOUND + 1);
  }
  const [, name, tag] = /^(.+?)(?:#(\d{4,9}))?$/u.exec(formOf(text)) ?? [];
  const key = sameName(name ?? "");
  if (!key) return [];
  if (tag !== undefined) return store.all<LineRow>(`SELECT ${LINE} FROM player WHERE name_key = ? AND name_tag = ?`, key, Number(tag));
  return store.all<LineRow>(`SELECT ${LINE} FROM player WHERE name_key >= ? AND name_key < ? ORDER BY name_key, name_late, number LIMIT ?`, key, past(key), FOUND + 1);
}

/** The players that a search of our pages finds. */
export function findPlayers(store: Store, by: "name" | "player", text: string): PlayersFound {
  const rows = rowsFound(store, by, text);
  // Nobody has this id now, but somebody had it before they signed in. That one comes before all whose id only begins so.
  const since = by === "player" && rows[0]?.external_id !== text ? nowOf(store, text) : undefined;
  if (since !== undefined) return { players: linesOf(store, store.all<LineRow>(`SELECT ${LINE} FROM player WHERE number = ?`, since)), more: false, old_id: true };
  return { players: linesOf(store, rows.slice(0, FOUND)), more: rows.length > FOUND };
}

/** The players in a segment, in the lines of the list of all players. */
export function segmentPlayers(store: Store, key: string, limit: number, now: number, from?: number, source?: string, signedIn?: SignedInBy): Refusal | PlayerList {
  const said = newestMembers(store, key, limit, now, from, source, signedIn);
  return "refused" in said ? said : { ...(from === undefined && filtersOf(store)), ...pageOf(store, said) };
}
/** Who played today, by the app's clock, who came last first. `day` is on the first page only: the day has counted some who are not in the list, because they were deleted or became one with another player since. */
export function playersOfToday(store: Store, limit: number, now: number, from?: number): PlayerList {
  const day = dateOf(now);
  const said = walkBack(store, limit, from, (players) => players.filter(({ last_day }) => last_day === day));
  return { ...(from === undefined && { day: { day, players: store.told(now).players } }), ...pageOf(store, said) };
}
function pageOf(store: Store, said: { numbers: number[]; next: number | null }): PlayerList {
  const rows = store.all<LineRow>(`SELECT ${LINE} FROM player WHERE number IN (SELECT value FROM json_each(?)) ORDER BY number DESC`, JSON.stringify(said.numbers));
  return { players: linesOf(store, rows), next: said.next === null ? null : String(said.next) };
}

/** The same search, and only who is in the segment now. */
export function findInSegment(store: Store, key: string, by: "name" | "player", text: string, now: number): Refusal | PlayersFound {
  const setup = rulesOf(store);
  const segment = setup.segments.find((one) => one.key === key);
  if (!segment) return { refused: "unknown_segment" };
  const inIt = ({ number }: LineRow) => segmentsOf(store, setup, [segment], number, now).length > 0;
  const rows = rowsFound(store, by, text);
  return { players: linesOf(store, rows.slice(0, FOUND).filter(inIt)), more: rows.length > FOUND };
}

const SHARERS = 10;
/** Who else has the same name now, for the developer's page only. No copy of a player's data has it. */
function sharesName(store: Store, { number, name_key }: { number: number; name_key: string | null }) {
  if (name_key === null) return {};
  const rows = store.all<LineRow>(`SELECT ${LINE} FROM player WHERE name_key = ? AND number <> ? ORDER BY name_tag LIMIT ?`, name_key, number, SHARERS + 1);
  return rows.length ? { shares_name: { players: linesOf(store, rows.slice(0, SHARERS)), more: rows.length > SHARERS } } : {};
}

const ENTRIES = 50; // shortcut: a place costs a sum over the tallies, so only the newest entries. Page them when a developer asks for older ones.

/**
 * One player with the place of each entry, for the developer's page. Null when we hold nothing.
 * With `now`, only the entries of the period that each board is in at that moment, each with how its score is shown. A board with a list for each creation is in none, but for the list of `creation`.
 */
export function placesOf(store: Store, id: string, now?: number, creation?: string): PlayerInfo | null {
  const [player] = store.all<Player & { name_reported: number; name_key: string | null }>(`SELECT ${PLAYER}, name_reported, name_key FROM player WHERE external_id = ?`, id);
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
  const sources = now === undefined ? sourcesOf(store, [player.number]).get(player.number) : undefined;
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
    ...(now === undefined && { ...signedInWith(store, player), ...toldOf(store, player.number) }),
    ...(team && { team }),
    ...(sources && { sources }),
    ...(saves.length && { saves }), // Without what is in them.
    ...(friends && { friends }), // How many, and never who.
    ...(segments.length > 0 && { segments }),
    ...(now === undefined && { ...nameChecks(store, player.number), ...sharesName(store, player), ...(player.name_reported > 0 && { name_reported: true as const }), ...atHome(player) }),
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
export function lastEvents(store: Store, now: number): EventLine[] {
  const rows = store.all<{ number: number; time: number; event_json: string; result: string; reason: string | null } & (NameRow | { [Key in keyof NameRow]: null })>(
    `SELECT event_log.number, time, event_json, result, reason, handle, name, name_tag, name_late FROM event_log LEFT JOIN player ON external_id = json_extract(event_json, '$.player')
     WHERE time >= ? ORDER BY event_log.number DESC`,
    now - timesOf(store).log_days * DAY,
  );
  const all = allNumbered(store, rows);
  return rows.map((row) => {
    const { number, time, event_json, result, reason, handle } = row;
    const event = JSON.parse(event_json) as { player?: string; board?: string; actions?: { name: string; amount?: number }[] } & Pick<EventLine, "call" | "n" | "gone" | "name_refused">;
    return {
      id: number,
      received_at: iso(time),
      player: event.player ?? null,
      handle,
      ...(row.handle !== null && row.name !== null && named(row, all)),
      refused: reason,
      board: event.board ?? null, // The one that made us refuse the event.
      scores: reason ? [] : (JSON.parse(result) as EventLine["scores"]), // None that waits: only a game sends one of those, and that has no line.
      actions: (event.actions ?? []).map(({ name, amount }) => ({ name, amount })),
      call: event.call,
      n: event.n,
      gone: event.gone,
      name_refused: event.name_refused,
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
      const line = JSON.parse(event_json) as SentEvent & Pick<EventLine, "call" | "n" | "gone" | "name_refused"> & { board?: string };
      const { player, key, at, segment, scores = [], actions = [], call, n, name_refused } = line;
      if (reason !== null) return { number, received, call, refused: { reason, board: line.board } };
      const said = JSON.parse(result) as Outcome[]; // In the order of the scores.
      if (call) return { number, received, call, player, n: n ?? 1 };
      if (line.gone) return { number, received, name_refused, gone: said };
      return {
        number,
        received,
        name_refused,
        event: { player, key, occurred: iso(at)!, segment, actions, scores: scores.map(({ score, tiebreak }, i) => ({ ...said[i]!, score, tiebreak })) },
      };
    });
}

/** When the last event came, also one of a player who is gone. A call that is no event is none here: a look alone does not mean that the game plays. The log forgets it after 7 days or sooner and never has what a game sends by itself. Where that was later, we still know the day, which goes by the real clock. */
export function lastEvent(store: Store, now: number) {
  const [last] = store.all<{ time: number }>("SELECT time FROM event_log WHERE time >= ? AND event_json ->> '$.call' IS NULL ORDER BY number DESC LIMIT 1", now - timesOf(store).log_days * DAY);
  const [{ day }] = store.all<{ day: string | null }>("SELECT max(day) AS day FROM usage_day WHERE players > 0") as [{ day: string | null }];
  return last && (!day || dateOf(last.time - store.offset) >= day) ? iso(last.time) : day && iso(Date.parse(day));
}
