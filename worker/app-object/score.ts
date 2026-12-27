import type { BoardSettings } from "../schemas";
import { type Board, boardFor } from "./board";
import type { Stop } from "../contract";
import type { FeedbackWhy } from "../feedback";
import type { NameCharacters, NameWhy } from "../player-name";
import type { NewSetting } from "../schemas";
import type { Reason } from "../reasons";
import { creationPeriod, noList, openCreation } from "./creations";
import { type ExperimentWhy, countIn } from "./experiment";
import { hasTemplate, tellPassed } from "./inbox";
import { confirmReferral } from "./links";
import { type NewPart, overShare } from "./made";
import { outside, periodOf } from "./period";
import { type NameSaid, hasOwnName, isRestricted, playerFor, readName, seen, setLook, setName, takeName, whyNone } from "./player";
import { isOfLadder } from "./rooms";
import { unfair } from "./run";
import { setChoice } from "./segment";
import { tooMany } from "./custom";
import { type Action, applyActions, applyFromGame } from "./progress";
import { stepOf, stored } from "./schema";
import { rulesOf } from "./setup";
import { MOST, windowOf } from "./day";
import { markSteam } from "./steam";
import { DAY, type Small, type Store, hiddenFromAll, numberOf } from "./store";
import { countForTeam, joinedBy } from "./team";
import { countForCups } from "./tournament";
import { periodTimer } from "./timer";
import { markUnusual } from "./unusual";
import { gameMisses, wait } from "./waiting";
import { putRecent } from "./window";
import type { Room } from "../guard";

/** A result as the developer sends it. */
type Result = { score: number; tiebreak?: number; version?: number; period?: string; show?: Small };
/** `creation` is the code of what was played, for a board with a list for each creation. `run` is the code of a board that asks for one: run.ts. Only a game sends `signature` and `proof`: waiting.ts. */
type Score = Result & { board: string; creation?: string; creation_version?: number; run?: string; signature?: string; proof?: string };
/** `from`: the app that sent the action of this event, which only worker/studio.ts sets. A caller of the API cannot: the schema takes no such field.
 * `by_game` is the same: the game itself sent the event, and only made.ts sets it. */
export type GameEvent = { player: string; key: string; at: number; segment?: string; look?: Small; name?: string | null; country?: string | null; guest?: boolean; scores: Score[]; actions?: Action[]; utc_offset?: number; segments?: false; from?: string; by_game?: true };
/** As it arrives: an event with `actions` may leave `scores` out. */
export type SentEvent = Omit<GameEvent, "scores"> & { scores?: Score[] };

/** What happened on one board. `waiting`: the developer's server has to say yes first, and only a game hears it. `unusual`: the score is marked for a person to look at. Only the answer to the developer's server has it. */
export type Outcome = { board: string; period: string; result: "counted" | "kept" | "refused" | "waiting"; reason?: Reason; unusual?: true };
/** A refused event or batch changed nothing. It may be sent again, with the same key, when the cause is gone. */
export type Refusal = { refused: Reason; board?: string; line?: number; why?: NameWhy | FeedbackWhy | ExperimentWhy; characters?: NameCharacters; spaces?: boolean; action?: string; name?: string; suggestions?: string[]; next_change_at?: string | null; retry_after?: number; product?: Stop["product"]; level?: Stop["level"]; part?: NewPart | NewSetting | "push"; because?: string } & OfParts;
/** What a refusal of a new part says beside its reason: worker/reasons.ts. `winner` is null for a draw. */
type OfParts = { price?: { currency: string; amount: number }; sign_up_from?: string; starts_at?: string; winner?: string | null; game?: number; experiment?: string; tag?: string; version?: number; taken_down?: object; seats?: number[]; issues?: { field: string; message: string }[] };
/** An event with `actions` also says what they did: see progress.ts. One with `name` says what became of it: player.ts. */
export type Answer = Refusal | { duplicate: true } | ({ duplicate: false; name?: NameSaid; scores: Outcome[] } & Partial<ReturnType<typeof applyActions>>);

/** One row of the entry table. Both numbers are in the stored form, where more is better. */
export type Entry = { period: string; segment: string | null; score: number; tiebreak: number; version: number | null; show_json: string | null; occurred: number };

/** Of each circle of the log: see `log`. */
export const LOG_SLOTS = 100;
/** How far ahead of ours a customer's clock may be. */
export const AHEAD = 5 * 60_000;
/**
 * The brake for a loop: by the rows that the app wrote today, because Cloudflare bills each one. Refusing writes nothing, so a loop that goes on costs no rows.
 * `room` is what worker/guard.ts made of the limits of the app, of its studio and of the whole copy. This is the hard stop for one app: the marks of the three only see what was reported.
 * Calls that did not come from the developer's server, `strangers`, stop earlier, so that a flood of them leaves a part of the day to the server.
 */
export function overBudget(store: Store, room: Room, now: number, strangers = false): Refusal | null {
  const today = store.today(now);
  if (today.rows_written < (strangers ? room.strangers : room.rows)) return null;
  const stop = room.stops.find(({ product }) => product === "rows_written" || product === "stored");
  return { ...brake(store, now, "over_budget", today.refused_json), product: stop?.product ?? "rows_written", level: stop?.level ?? room.level };
}

/** The refusal of a brake of the day. `refused` is today's `refused_json`. */
export function brake(store: Store, now: number, reason: Reason, refused: string): Refusal {
  store.refuse(reason);
  if (!refused.includes(`"${reason}"`)) store.settle(now); // The first one of the day is written at once, so that the desk hears of it.
  return { refused: reason };
}

type Called = Refusal | { duplicate: boolean } | Outcome;
/** Every new part that a server can use. */
type ServerPart = Exclude<NewPart, "crashes">;
/** A change by one call of the developer's server. It counts as one event, also when it is refused. One that was counted before counts nothing. With `part` it stops at the share of that part too, or at `of` percent of it, and its rows are in that count. */
export function oneCall<Said extends Called>(store: Store, budget: Room, now: number, decide: () => Said, part?: ServerPart, of?: number): Said | Refusal {
  const run = (): Called => {
    const answer = decide();
    if ("duplicate" in answer && answer.duplicate) return answer;
    if ("refused" in answer) store.refuse(answer.refused);
    store.use("events");
    return answer;
  };
  return overBudget(store, budget, now) ?? (part ? overShare(store, budget, part, "server", now, of) : null) ?? (store.change(now, run, part) as Said);
}

/** The same for a change of one player, who must be there. The key is kept with the keys of events, so the same call counts once. A refused one keeps no key. */
export function playerCall<Said extends Called>(store: Store, id: string, key: string, budget: Room, now: number, change: (player: number) => Said, part?: ServerPart) {
  return oneCall<Said | Refusal | { duplicate: true }>(store, budget, now, () => {
    const player = numberOf(store, id);
    if (player === undefined) return { refused: "no_player" };
    // Before the other checks: a spend that is sent again must not hear that the player has too little.
    if (store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", player, key).length) return { duplicate: true };
    if (isRestricted(store, id)) return { refused: "player_restricted" };
    const answer = change(player);
    if (!("refused" in answer)) store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?)", player, key, now);
    return answer;
  }, part);
}

/** Everything goes by the moment when it happened. One that is too old may already have been counted and forgotten. */
export function wrongTime(at: number, now: number): Refusal | null {
  if (at < now - 7 * DAY) return { refused: "too_old" };
  if (at > now + AHEAD) return { refused: "in_the_future" };
  return null;
}

/** Counts one event on all its boards, or on none. */
export function countEvent(store: Store, event: SentEvent, budget: Room, now: number): Answer {
  return (
    overBudget(store, budget, now) ??
    store.change(now, () => {
      const answer = decide(store, event, now);
      if ("refused" in answer || !answer.duplicate) {
        countAnswer(store, answer);
        // What was sent and not what a rule did, and only what a player did in this game: `from` is another one.
        if (!("refused" in answer) && event.from === undefined) for (const { name, amount } of event.actions ?? []) store.did(name, amount);
        log(store, event, answer, now);
      }
      return answer;
    })
  );
}

/** Counts an event that was not counted before: itself, and what was refused in it. */
export function countAnswer(store: Store, answer: Exclude<Answer, { duplicate: true }>) {
  if ("refused" in answer) store.refuse(answer.refused);
  else for (const { reason } of answer.scores) if (reason) store.refuse(reason);
  // The code only: a refused name is written nowhere.
  if (!("refused" in answer) && answer.name?.result === "refused") store.refuse(answer.name.reason);
  store.use("events");
}

/**
 * Sets a player's look, name or both without a result. It counts as one event. A refused name refuses all of it. `byPlayer`: the player chose the name.
 * To take a name away and nothing else is a right of the player: no budget stops it, and a player whom the developer only keeps has it too. It makes no player.
 */
export function countLook(store: Store, id: string, look: Small | undefined, at: number, budget: Room, now: number, name?: string | null, byPlayer = false, country: unknown = null): Refusal | { ok: true; name?: NameSaid } {
  const [there] = name === null && !look ? store.all<{ number: number; restricted: number | null }>("SELECT number, restricted FROM player WHERE external_id = ?", id) : [];
  const takes = there && hasOwnName(store, there.number) ? there.number : undefined;
  if (name === null && !look && (!there || (takes === undefined && (there.restricted !== null || store.today(now).rows_written >= budget.rows)))) return { ok: true, name: { result: "same" } };
  return (
    (takes === undefined ? overBudget(store, budget, now) : null) ??
    store.change(now, (): Refusal | { ok: true; name?: NameSaid } => {
      store.use("events");
      const refuse = (answer: Refusal) => {
        store.refuse(answer.refused);
        return answer;
      };
      const late = wrongTime(at, now);
      if (late) return refuse(late);
      // Before the player is made: a refused call leaves nothing behind.
      const read = name === undefined ? undefined : readName(store, id, name, byPlayer);
      if (read && "reason" in read) {
        const { reason, ...more } = read;
        return refuse({ refused: reason, ...more });
      }
      const player = takes ?? playerFor(store, id, at);
      if (player === null) return refuse({ refused: whyNone(store, id) });
      if (look) setLook(store, player, look, at);
      return { ok: true, ...(read && { name: setName(store, player, read.name, at, byPlayer, country) }) };
    })
  );
}

/** What a board needs from a result and did not get. */
export function unfit({ mode, ties }: BoardSettings, sent: Result) {
  if (mode === "latest" && sent.version === undefined) return "version_missing";
  if (ties === "tiebreak" && sent.tiebreak === undefined) return "tiebreak_missing";
  return null;
}

/** The list of a board that a result belongs to: that of a creation, or of the time. The one place that turns `creation` into a period. It is '' for a creation that nobody can open: `noList` refuses that line. */
function periodFor(store: Store, { settings }: Board, { creation, period }: Score, at: number) {
  if (!settings.creations) return periodOf(settings, period, at);
  if (period !== undefined) return null;
  const played = creation === undefined ? null : openCreation(store, creation);
  return played ? creationPeriod(played) : "";
}

/** What one event does. Every check that can refuse it comes before the first write. Call it only inside `store.change`. */
export function decide(store: Store, event: SentEvent, now: number): Answer {
  const late = wrongTime(event.at, now);
  if (late) return late;

  const plan: { board: Board; period: string; sent: Score }[] = [];
  for (const sent of event.scores ?? []) {
    const board = boardFor(store, sent.board);
    if (!board) return { refused: "unknown_board", board: sent.board };
    if (isOfLadder(store, board.key)) return { refused: "board_of_ladder", board: board.key };
    if (board.settings.archived) {
      // Before the checks of the result: a closed board must not stop the other boards of the event.
      plan.push({ board, period: periodFor(store, board, sent, event.at) ?? "", sent });
      continue;
    }
    const missing = unfit(board.settings, sent) ?? (!board.settings.creations === (sent.creation === undefined) ? null : board.settings.creations ? "creation_needed" : "no_creation_here");
    if (missing) return { refused: missing, board: sent.board };
    // Before the first season only this board refuses, and the others count. A season may start next month.
    const period = periodFor(store, board, sent, event.at) ?? (sent.period === undefined ? board.settings.season_start : null);
    if (period === null) return { refused: "bad_period", board: sent.board };
    plan.push({ board, period, sent });
  }
  // Also the developer's own rules refuse before the first write.
  if (event.actions && !event.by_game && tooMany(store, event.actions)) return { refused: "too_many_rules" };

  const player = playerFor(store, event.player, event.at);
  if (player === null) return { refused: whyNone(store, event.player) };
  if (store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", player, event.key).length) return { duplicate: true };
  // After the look at the key, so that a counted score that is sent again is a repeat, also when its signing key ended since.
  const misses = event.by_game && gameMisses(store, plan, player, now);
  if (misses) return misses;
  store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?)", player, event.key, now);
  // Their no to player segments, before the rules of this event ask who is in one.
  if (event.segments === false) setChoice(store, player, false, now);
  // `guest: true` marks a player that is new: no event yet, and no imported entry. So it comes before `seen`. `false` takes the mark away.
  // Who has a passkey, or came with Google or Apple, has signed in, also before their first event.
  const fresh = event.guest ? "AND device <> 2 AND last_day IS NULL AND NOT EXISTS (SELECT 1 FROM entry WHERE player = ?2) AND NOT EXISTS (SELECT 1 FROM passkey WHERE player = ?2) AND NOT EXISTS (SELECT 1 FROM joined_sign_in WHERE player = ?2)" : "";
  if (event.guest !== undefined) store.all(`UPDATE player SET guest = ?1 WHERE number = ?2 AND guest <> ?1 ${fresh}`, Number(event.guest), player);
  const before = seen(store, player, now);
  if (event.look) setLook(store, player, event.look, event.at);
  const name = event.name === undefined ? undefined : takeName(store, event.player, player, event.name, event.at, event.country);
  // The order is fixed: boards, each with its tournaments, then actions, who invited the player, tests.
  const said: Extract<Answer, { duplicate: false }> = {
    duplicate: false,
    ...(name && { name }),
    scores: plan.map(({ board, period, sent }): Outcome => {
      const no = board.settings.archived ? "archived" : (outside(board.settings, period, event.at, now) ?? (board.settings.creations ? noList(store, player, board, sent) : null) ?? unfair(store, player, board, sent, event.at, now));
      if (no) return { board: board.key, period, result: "refused", reason: no };
      const entry = entryOf(board.settings, sent, period, event.segment, event.at);
      if (event.by_game && board.settings.proof) return wait(store, { number: player, id: event.player }, board, entry, sent, now);
      const { unusual, ...said } = land(store, player, board, entry, now);
      return { ...said, ...(unusual && !event.by_game && { unusual }) }; // A game must not hear it.
    }),
    // After the key is stored, so that a resend counts nothing twice.
    ...(event.actions && (event.by_game ? applyFromGame : applyActions)(store, { number: player, id: event.player }, { ...event, actions: event.actions, before }, now)),
  };
  if (store.extras) {
    const setup = rulesOf(store);
    // Only an action that the server sent: a game can make up its own.
    const confirms = event.by_game || event.from !== undefined ? null : setup.parts.invite_links?.referral?.on;
    if (confirms && event.actions?.some(({ name }) => name === confirms)) confirmReferral(store, player, now);
    if (setup.experiments.length) countIn(store, { number: player, id: event.player }, event, before, said.goals?.map(({ goal }) => goal) ?? [], now);
  }
  return said;
}

/** Puts a score that passed every check on its board, for the player, their team and the marks. The one way onto a board for a score that counts.
 * `late`: it waited for a yes, and brings nothing to a team that the player joined since. */
export function land(store: Store, player: number, board: Board, entry: Entry, now: number, late = false): Outcome {
  const { key, settings } = board;
  const { period } = entry;
  const result = enter(store, player, board, entry, true);
  if (result === "total_too_large") return { board: key, period, result: "refused", reason: result };
  // Also a result that the player's own entry did not need: it can be the best one since they joined.
  if (settings.teams && (!late || joinedBy(store, player, entry.occurred))) countForTeam(store, player, board, period, entry.score);
  // Also a score that the board did not keep: a tournament has a window of its own.
  if (store.extras && rulesOf(store).tournaments.length && !store.onTrial) countForCups(store, player, board, entry, now);
  const unusual = result === "counted" && markUnusual(store, player, board, period, now);
  return { board: key, period, result, ...(unusual && { unusual }) };
}

/**
 * Whether a new entry takes the place of the old one. The answer never depends on which of the two arrived first,
 * so a queue that mixes up the order ends with the same board.
 */
export function beats(mode: Exclude<BoardSettings["mode"], "total">, entry: Entry, old: Entry) {
  const by = {
    first: old.occurred - entry.occurred,
    best: entry.score - old.score || entry.tiebreak - old.tiebreak || old.occurred - entry.occurred,
    latest: entry.version! - old.version! || entry.occurred - old.occurred,
  }[mode];
  // The rest has no meaning. It only makes sure that two results from the same moment end the same in both orders.
  const rest = ({ period, score, tiebreak, segment, show_json }: Entry) => JSON.stringify([period, score, tiebreak, segment, show_json]);
  return by ? by > 0 : rest(entry) > rest(old);
}

/** The total with one more result in it. The rest comes from the newest of the two, by a rule that never depends on which arrived first. */
export function plus(old: Entry, entry: Entry): Entry {
  const rest = ({ segment, show_json }: Entry) => JSON.stringify([segment, show_json]);
  const newer = entry.occurred - old.occurred || (rest(entry) > rest(old) ? 1 : -1);
  return { ...(newer > 0 ? entry : old), score: old.score + entry.score, tiebreak: old.tiebreak + entry.tiebreak };
}

/** A result in the form that we store. */
export const entryOf = ({ mode, order, tiebreak_order, segment: grouped }: BoardSettings, sent: Result, period: string, segment: string | undefined, at: number): Entry => ({
  period,
  segment: (grouped && segment) || null,
  score: stored(order, sent.score),
  tiebreak: stored(tiebreak_order, sent.tiebreak ?? 0),
  version: mode === "total" ? null : (sent.version ?? null), // A total has no version of its own.
  show_json: sent.show ? JSON.stringify(sent.show) : null,
  occurred: at,
});

/**
 * What the player has where this entry would go, and whether that is to be kept. A total keeps nothing: it adds.
 * `pool` is the board, with its id below 0 for a player who is hidden from everyone: hidden.ts. Not for a board that moves on, which has slots: window.ts.
 */
export function stands(store: Store, player: number, board: Board, entry: Entry): { pool: Board; old: Entry | null; kept: boolean } {
  // One entry for each period, or one on the whole board.
  const { mode, one_period } = board.settings;
  const pool = hiddenFromAll(store, player) ? { ...board, id: -board.id } : board;
  const [old = null] = store.all<Entry>(
    `SELECT period, segment, score, tiebreak, version, show_json, occurred FROM entry WHERE player = ? AND board = ? ${one_period ? "" : "AND period = ?"}`,
    player,
    pool.id,
    ...(one_period ? [] : [entry.period]),
  );
  return { pool, old, kept: !!old && mode !== "total" && !beats(mode, entry, old) };
}

/**
 * Puts an entry on a board, unless the one that stands is to be kept.
 * On a board of totals, only an event adds (`add`). An import or a restore brings a whole total, so it never touches one that stands.
 */
export function enter(store: Store, player: number, board: Board, entry: Entry, add = false): "counted" | "kept" | "total_too_large" {
  if (windowOf(board.settings)) return putRecent(store, player, board, [entry], add);
  const { pool, old, kept } = stands(store, player, board, entry);
  if (kept) return "kept";
  if (old && board.settings.mode === "total") {
    if (!add) return "kept";
    entry = plus(old, entry);
    if (Math.max(Math.abs(entry.score), Math.abs(entry.tiebreak)) > MOST) return "total_too_large";
  }
  place(store, player, pool, old, entry);
  // Only a score that a player made (`add`), and no import or restore, on a board where nobody could make it up. Who is hidden from everyone passes nobody.
  if (add && pool.id > 0 && !board.settings.unchecked && hasTemplate(store, "friend.passed", board.key)) tellPassed(store, player, board, old, entry, store.now());
  return "counted";
}

/** Writes an entry in the place of the old one, with all that follows from it. `pool` is the board, with its id below 0 for a player who is hidden from everyone. */
export function place(store: Store, player: number, pool: Board, old: Entry | null, entry: Entry) {
  if (old && old.period !== entry.period) store.all("DELETE FROM entry WHERE player = ? AND board = ? AND period = ?", player, pool.id, old.period);
  store.all(
    `INSERT INTO entry (player, board, period, segment, score, tiebreak, version, show_json, occurred) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET segment = excluded.segment, score = excluded.score, tiebreak = excluded.tiebreak, version = excluded.version,
       show_json = excluded.show_json, occurred = excluded.occurred`,
    player,
    pool.id,
    entry.period,
    entry.segment,
    entry.score,
    entry.tiebreak,
    entry.version,
    entry.show_json,
    entry.occurred,
  );
  recount(store, pool, old, entry);
  periodTimer(store, pool, entry.period);
  if (pool.settings.steam && old?.score !== entry.score) markSteam(store, player); // The alarm sends it.
}

/** The steps in memory go along: Store.steps. */
const move = (store: Store, { id }: Board, table: string, values: (string | number)[], by: number) => table === "tally" && store.steps.move(id, ...(values as [string, string, number]), by);

type Count = { table: string; columns: string[]; values: (string | number)[] };
/** Takes so many entries out of one count. */
function lower(store: Store, board: Board, { table, columns, values }: Count, by: number) {
  const where = `WHERE board = ? AND ${columns.map((column) => `${column} = ?`).join(" AND ")}`;
  // The last one takes the row with it, so that a read never meets an empty count.
  const last = store.all(`DELETE FROM ${table} ${where} AND count = ? RETURNING 1`, board.id, ...values, by).length;
  if (!last) store.all(`UPDATE ${table} SET count = count - ? ${where}`, by, board.id, ...values);
  move(store, board, table, values, -by);
}

/** How many entries stand on boards with a list for each creation. They have a room of their own. */
const countCreations = (store: Store, { settings }: Board, by: number) => void (by && settings.creations && store.all("UPDATE meta SET creation_entries = max(0, creation_entries + ?)", by));

/** Takes many entries out of the counts at once, with one write for each count. */
export function uncount(store: Store, board: Board, entries: Counted[]) {
  countCreations(store, board, -entries.length);
  const sums = new Map<string, { count: Count; n: number }>();
  for (const entry of entries) for (const [id, count] of countsOf(board, entry)) sums.set(id, { count, n: (sums.get(id)?.n ?? 0) + 1 });
  for (const { count, n } of sums.values()) lower(store, board, count, n);
}

/** Moves one entry in the counts: the old one out, the new one in. A count that stays the same is not written, because each write is billed. */
export function recount(store: Store, board: Board, old: Entry | null, entry: Entry | null) {
  countCreations(store, board, Number(!!entry) - Number(!!old));
  const out = countsOf(board, old);
  const into = countsOf(board, entry);
  for (const [id, count] of out) if (!into.has(id)) lower(store, board, count, 1);
  for (const [id, { table, columns, values }] of into) {
    if (out.has(id)) continue;
    store.all(
      `INSERT INTO ${table} (board, ${columns.join(", ")}, count) VALUES (?, ${columns.map(() => "?").join(", ")}, 1) ON CONFLICT DO UPDATE SET count = count + 1`,
      board.id,
      ...values,
    );
    move(store, board, table, values, 1);
  }
}

/** Each count that an entry is part of: for everyone and for its segment, by score and, where the tie-break decides, by tie-break. */
type Counted = Pick<Entry, "period" | "segment" | "score" | "tiebreak">;
function countsOf({ settings }: Board, entry: Counted | null) {
  const counts = new Map<string, Count>();
  if (!entry) return counts;
  const { period, score, tiebreak } = entry;
  for (const segment of entry.segment ? ["", entry.segment] : [""]) {
    const add = (table: string, columns: string[], values: (string | number)[]) => counts.set(JSON.stringify([table, values]), { table, columns, values });
    add("tally", ["period", "segment", "step"], [period, segment, stepOf(score, settings.buckets).step]);
    if (settings.ties === "tiebreak") {
      add("tally_tie", ["period", "segment", "score", "step"], [period, segment, score, stepOf(tiebreak).step]);
    }
  }
  return counts;
}

/**
 * The last events, so that a developer can see what became of each one. They are in two circles: slots 0 to 99 have the events that
 * every board took, and slots 100 to 199 those of which something was refused. So a busy app does not push out the refusal that a developer looks for.
 * What came before the second circle has its refusals in the first one too. They leave it as the others do.
 * A refused event is there without its player: that player may be a deleted one, and nothing of them may come back.
 */
function log(store: Store, { utc_offset: _, name: __, segments: ___, country: ____, ...event }: SentEvent, answer: Exclude<Answer, { duplicate: true }>, now: number) {
  const from = "refused" in answer || answer.scores.some(({ result }) => result === "refused") ? LOG_SLOTS : 0;
  const lines = (store.logged ??= store.all<{ slot: number; number: number }>("SELECT slot, number FROM event_log").sort((a, b) => a.number - b.number)); // Sorted here: SQL would read each line twice.
  const circle = lines.map(({ slot }) => slot).filter((slot) => slot >= from && slot < from + LOG_SLOTS);
  // The deletion of a player leaves gaps. They fill first, so that the oldest line goes only when the circle is full.
  const free = circle.length < LOG_SLOTS ? Array.from({ length: LOG_SLOTS }, (_, i) => from + i).find((slot) => !circle.includes(slot)) : undefined;
  const [slot, number] = [free ?? circle[0]!, (lines.at(-1)?.number ?? -1) + 1];
  store.all(
    "INSERT OR REPLACE INTO event_log (slot, number, event_json, result, reason, time) VALUES (?, ?, ?, ?, ?, ?)",
    slot,
    number,
    // Without the run codes: the log has no use for them. And without a name and its country: a removed one must not stay here.
    JSON.stringify("refused" in answer ? { board: answer.board } : { ...event, scores: event.scores?.map(({ run: _, ...score }) => score) }),
    "refused" in answer ? "refused" : JSON.stringify(answer.scores.map(({ unusual: _, ...score }) => score)), // The mark is only in the table `unusual`.
    "refused" in answer ? answer.refused : null,
    now,
  );
  store.logged = [...lines.filter((line) => line.slot !== slot), { slot, number }];
}
