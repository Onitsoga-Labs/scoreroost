import { randomBytes } from "node:crypto";
import { FEEDBACK_DAYS } from "../end-dates";
import type { FeedbackDone, FeedbackLine, FeedbackMessage } from "../contract";
import { whyNoFeedback } from "../feedback";
import type { FeedbackInput, FeedbackPart } from "../schemas";
import { HOUR, openBy } from "./day";
import { HAS_MORE_THAN_FEEDBACK } from "./erase";
import { dropAnswer, putAnswer } from "./inbox";
import { type Holder, SOCIAL_SHARE, callerNumber, gameCall, guestNumber, no, partCall } from "./made";
import { queue } from "./outbox";
import { partOf } from "./parts";
import { playerFor, whyNone } from "./player";
import { type Refusal, brake, oneCall, wrongTime } from "./score";
import { timesOf } from "./setup";
import { DAY, type Store, dateOf, iso, numberOf } from "./store";
import type { Room } from "../guard";
import type { NoVerdict } from "../clef";
import type { Verdict } from "../clef-words";
import { type Pauses, checksOf } from "./name-check";

/**
 * What players write to the developer. There is one answer at most, in the inbox, and none to that, so it never becomes a chat.
 * The text is read here and on our page, by the player and by the developer's server, and nowhere else: no log, webhook, mail, copy of ours or tool of an agent has it.
 */

/** For each player, and for a guest that a game made: anybody can make one of those. */
const LIMITS = { player: { day: 5, stored: 20 }, guest: { day: 1, stored: 3 } };
/** For the app, and what all guests of games may have of it, so that strangers never keep out a player who signed in. */
const MOST = { stored: 1000, guests: 500, guestsDay: 100 };
const PAGE = 50;
const PIECE = 500; // Of an export: 2 MB at most.
/** The keys of these calls stand beside those of events, so that a game may send one key for a score and for a message. No key of a developer has a space. */
const KEY = "feedback ";
const KEYS = "key >= 'feedback ' AND key < 'feedback!'";
const MADE = "device = 1 AND guest = 1"; // Of the table `player`. No other table here has these columns.

type Row = { id: string; kind: FeedbackInput["kind"]; text: string; version: string | null; sent: number; done: number | null; ends: number; marked: number; answered?: number | null };
const COLUMNS = "feedback.id, kind, text, version, sent, done, ends, marked"; // Not `answered` for a file: after a restore the answer is gone, so another one can be sent.
const SHOWN = `${COLUMNS}, answered`;
const said = <T extends Row>({ sent, done, ends, marked, answered = null, ...row }: T) => ({ ...row, ...(marked && { marked: true as const }), ...(answered !== null && { answered_at: iso(answered) }), sent_at: iso(sent), done_at: iso(done), ends_at: iso(ends) });

export const feedbackOn = (store: Store) => !!store.all<{ on: number }>('SELECT feedback AS "on" FROM meta')[0]!.on;

/** How many wait for the developer. A message past its end date is not there, even before the clean-up takes it: every read here goes by that. */
export const newFeedback = (store: Store, now: number) => store.all<{ n: number }>("SELECT count(*) AS n FROM feedback WHERE done IS NULL AND ends > ?", now)[0]!.n;

const count = (store: Store, where: string, ...values: SqlStorageValue[]) => store.all<{ n: number }>(`SELECT count(*) AS n FROM feedback JOIN player ON player.number = feedback.player WHERE ${where}`, ...values)[0]!.n;

type Player = { number: number; made: number; no_feedback: number; restricted: number | null };
const DUPLICATE = { duplicate: true as const };

/** Why this message cannot be saved, or what has to go first. It writes nothing. `player`: undefined for one who is new. */
function check(store: Store, player: Player | undefined, sent: FeedbackInput, key: string, now: number): typeof DUPLICATE | Refusal | { drop?: string } {
  // First: the same call again must hear what became of it, whatever was changed since.
  if (player && store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", player.number, KEY + key).length) return DUPLICATE;
  if (!feedbackOn(store)) return { refused: "feedback_off" };
  if (player && player.restricted !== null) return { refused: "player_restricted" };
  if (player?.no_feedback) return { refused: "feedback_stopped" };
  const why = whyNoFeedback(sent.text);
  if (why) return { refused: "bad_feedback", why };
  const most = player?.made ? LIMITS.guest : LIMITS.player;
  if (player) {
    // By the keys and not by the messages: who deletes one does not get a new day.
    const [{ n }] = store.all<{ n: number }>(`SELECT count(*) AS n FROM event_key WHERE player = ? AND ${KEYS} AND received > ?`, player.number, now - DAY) as [{ n: number }];
    if (n >= most.day || count(store, "feedback.player = ? AND ends > ?", player.number, now) >= most.stored) return { refused: "too_much_feedback" };
  }
  if (count(store, "ends > ?", now) < MOST.stored && !(player?.made && count(store, `ends > ? AND ${MADE}`, now) >= MOST.guests)) return {};
  // It is full. A guest's message that the developer has finished makes room for another guest's, or else the oldest of a guest who has nothing but messages: a stranger who fills it must not lock out all guests.
  const [old] = player?.made ? store.all<{ id: string }>(`SELECT feedback.id FROM feedback JOIN player ON player.number = feedback.player WHERE ${MADE} AND (done IS NOT NULL OR NOT ${HAS_MORE_THAN_FEEDBACK}) ORDER BY done IS NULL, sent, feedback.id LIMIT 1`) : [];
  return old ? { drop: old.id } : { refused: "feedback_full" };
}

/** Call it only inside `store.change`, after `check` said yes. */
function save(store: Store, player: { number: number; id: string }, { kind, text, version }: FeedbackInput, key: string, at: number, now: number, drop?: string) {
  if (drop) store.all("DELETE FROM feedback WHERE id = ?", drop);
  const id = randomBytes(12).toString("base64url");
  store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?)", player.number, KEY + key, now);
  store.all("INSERT INTO feedback (id, player, kind, text, version, sent, ends, look) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, player.number, kind, text, version ?? null, at, at + timesOf(store).feedback_days * DAY, checksOf(store).feedback ? now - store.offset : null);
  // Without the text and the version, because the outbox is in our nightly copy. The server reads the message with its key.
  queue(store, "feedback.sent", { id, player: player.id, kind, occurred_at: iso(at) }, now);
  return { duplicate: false as const, id };
}

export type FeedbackSaid = Refusal | { duplicate: true } | { duplicate: false; id: string };

/** From the developer's server. A player who is new comes to exist: somebody may write because the game does not start. */
export function serverFeedback(store: Store, id: string, sent: FeedbackInput, at: number, key: string, budget: Room, now: number): FeedbackSaid {
  return oneCall(store, { call: "feedback", player: id }, budget, now, (): FeedbackSaid => {
    const late = wrongTime(at, now);
    if (late) return late;
    const [player] = store.all<Player>(`SELECT number, (${MADE}) AS made, no_feedback, restricted FROM player WHERE external_id = ?`, id);
    const checked = check(store, player, sent, key, now);
    if ("refused" in checked || "duplicate" in checked) return checked;
    const number = playerFor(store, id, at);
    return number === null ? { refused: whyNone(store, id) } : save(store, { number, id }, sent, key, at, now, checked.drop);
  });
}

/** From a game, for the player of a secret. What is refused, or was counted before, costs no row: only the visitor's minute. */
export function guestFeedback(store: Store, who: Holder, sent: FeedbackInput, key: string, budget: Room, now: number): FeedbackSaid {
  const number = guestNumber(store, who);
  if (number === undefined) return no(store, { refused: "bad_player_secret" });
  const [player] = store.all<Player & { id: string }>(`SELECT number, external_id AS id, (${MADE}) AS made, no_feedback, restricted FROM player WHERE number = ?`, number) as [Player & { id: string }];
  const checked = check(store, player, sent, key, now);
  if ("duplicate" in checked) return checked;
  if ("refused" in checked) return no(store, checked);
  // All guests together, by the hour and on our clock, as the shares in made.ts.
  const real = now - store.offset;
  const today = dateOf(real);
  if (player.made) {
    const [{ n }] = store.all<{ n: number }>("SELECT iif(feedback_day = ?, feedback_guests, 0) AS n FROM meta", today) as [{ n: number }];
    if (n >= openBy(MOST.guestsDay, real)) return brake(store, now, "games_share_used", store.today(now).refused_json);
  }
  return gameCall(
    store,
    budget,
    now,
    () => {
      if (player.made) store.all("UPDATE meta SET feedback_guests = iif(feedback_day = ?1, feedback_guests, 0) + 1, feedback_day = ?1", today);
      return save(store, player, sent, key, now, now, checked.drop);
    },
    "open_social",
    player.made ? undefined : SOCIAL_SHARE,
  );
}

/** The developer's one answer. It goes into the player's inbox, and never rings. Nobody can answer it, so it never becomes a chat. */
export function answerFeedback(store: Store, id: string, text: string, budget: Room, now: number): Refusal | { answered: string } {
  const [row] = store.all<{ player: number; kind: FeedbackInput["kind"]; answered: number | null; restricted: number }>(
    "SELECT player, kind, answered, restricted IS NOT NULL AS restricted FROM feedback JOIN player ON player.number = feedback.player WHERE feedback.id = ? AND ends > ?",
    id,
    now,
  );
  const why = !row ? "no_feedback" : row.answered !== null ? "already_answered" : row.restricted ? "player_restricted" : null;
  if (!row || why) return no(store, { refused: why ?? "no_feedback" });
  if (partOf(store, "messages") === null) return no(store, { refused: "part_off", part: "messages" });
  const said = partCall(store, budget, "messages", "server", now, (): Refusal | { answered: string } => {
    if (!putAnswer(store, row.player, id, row.kind, text, now)) return { refused: "inbox_full" };
    store.all("UPDATE feedback SET answered = ? WHERE id = ?", now, id);
    return { answered: iso(now) };
  });
  if ("refused" in said && said.refused === "inbox_full") store.refuse("inbox_full");
  return said;
}

/** All of one player's messages, newest first. */
export const feedbackOf = (store: Store, player: number, now: number): FeedbackMessage[] => store.all<Row>(`SELECT ${SHOWN} FROM feedback WHERE player = ? AND ends > ? ORDER BY sent DESC, id DESC`, player, now).map(said);


export function listFeedback(store: Store, who: { id: string } | { holder: Holder }, now: number) {
  const player = callerNumber(store, who);
  if (player === undefined) return no(store, { refused: "id" in who ? "no_player" : "bad_player_secret" });
  return { feedback: feedbackOf(store, player, now) };
}

/** A player takes a message back. No budget stops it, and one that is not there, or is another player's, writes nothing. The switch does not matter. */
export function removeFeedback(store: Store, who: { id: string } | { holder: Holder }, id: string, now: number): Refusal | { removed: boolean } {
  const player = callerNumber(store, who);
  if (player === undefined && "holder" in who) return no(store, { refused: "bad_player_secret" });
  if (player === undefined || !store.all("SELECT 1 FROM feedback WHERE id = ? AND player = ?", id, player).length) return { removed: false };
  return store.change(now, () => {
    dropAnswer(store, player, id);
    return { removed: store.all("DELETE FROM feedback WHERE id = ? RETURNING 1", id).length > 0 };
  });
}

/* ---- For the page of the developer. ---- */

/** Messages of guests that a game made and that have nothing else, such as a score. After an attack they go with one press. */
const ofEmptyGuests = () => `EXISTS (SELECT 1 FROM player WHERE number = feedback.player AND ${MADE} AND NOT ${HAS_MORE_THAN_FEEDBACK})`; // A function: these files load each other in a circle.

export function feedbackPage(store: Store, { state, kind, marked, from }: FeedbackPart, now: number) {
  const here = `ends > ?1 AND (?2 = 'all' OR (done IS NOT NULL) = (?2 = 'done')) AND (?3 IS NULL OR kind = ?3)`;
  const where = marked ? `${here} AND marked = 0` : here;
  const list = store.all<Row & { player: string; handle: string; no_feedback: number }>(
    `SELECT ${SHOWN}, external_id AS player, handle, no_feedback FROM feedback JOIN player ON player.number = feedback.player
     WHERE ${where} AND (?4 IS NULL OR (sent, feedback.id) < (?4, ?5)) ORDER BY sent DESC, feedback.id DESC LIMIT ?6`,
    now,
    state,
    kind ?? null,
    from?.sent ?? null,
    from?.id ?? null,
    PAGE + 1,
  );
  const page = list.slice(0, PAGE);
  const last = page.at(-1);
  return {
    of: store.all<{ n: number }>(`SELECT count(*) AS n FROM feedback WHERE ${where}`, now, state, kind ?? null)[0]!.n,
    marked: store.all<{ n: number }>(`SELECT count(*) AS n FROM feedback WHERE ${here} AND marked = 1`, now, state, kind ?? null)[0]!.n,
    empty_guests: store.all<{ n: number }>(`SELECT count(*) AS n FROM feedback WHERE ends > ? AND ${ofEmptyGuests()}`, now)[0]!.n,
    list: page.map(({ no_feedback, ...row }): FeedbackLine => ({ ...said(row), ...(no_feedback && { stopped: true as const }) })),
    next: list.length > PAGE ? `${last!.sent}.${last!.id}` : null,
  };
}

/** The developer has finished with a message, or takes that back. Finished again, it keeps its first day. */
export function finishFeedback(store: Store, id: string, done: boolean, now: number): Refusal | FeedbackDone {
  return store.change(now, (): Refusal | FeedbackDone => {
    if (done) store.all("UPDATE feedback SET done = ?1, ends = min(ends, ?2) WHERE id = ?3 AND done IS NULL AND ends > ?1", now, now + FEEDBACK_DAYS.done * DAY, id);
    else store.all("UPDATE feedback SET done = NULL, ends = sent + ? WHERE id = ? AND done IS NOT NULL AND ends > ?", timesOf(store).feedback_days * DAY, id, now);
    const [row] = store.all<{ done: number | null; ends: number }>("SELECT done, ends FROM feedback WHERE id = ? AND ends > ?", id, now);
    return row ? { done_at: iso(row.done), ends_at: iso(row.ends) } : { refused: "no_feedback" };
  });
}

export type WhichFeedback = { id: string } | { all: true } | { empty_guests: true };
/** The developer deletes one message, all of them, or those of guests who have nothing else. */
export function clearFeedback(store: Store, which: WhichFeedback, now: number) {
  return store.change(now, () => ({
    removed: ("id" in which ? store.all("DELETE FROM feedback WHERE id = ? RETURNING 1", which.id) : store.all(`DELETE FROM feedback ${"all" in which ? "" : `WHERE ${ofEmptyGuests()}`} RETURNING 1`)).length,
  }));
}

/** Stops the messages of one player, or allows them again. Those that are there stay. */
export function stopFeedback(store: Store, id: string, stop: boolean, now: number): Refusal | { stopped: boolean } {
  return store.change(now, (): Refusal | { stopped: boolean } => {
    const player = numberOf(store, id);
    if (player === undefined) return { refused: "no_player" };
    store.all("UPDATE player SET no_feedback = ?1 WHERE number = ?2 AND no_feedback <> ?1", Number(stop), player);
    return { stopped: stop };
  });
}

/* ---- The AI check: a mark on a message that is rude or spam. The object's alarm asks the model, as for names. It never refuses, hides or deletes a message. ---- */

const TRIES = 5; // A message that the model never answers must not cost something for ever. Then it has no mark.
export type Unread = { id: string; text: string };

/** Not those of a player whom the developer only keeps: they wait until that ends. */
const UNREAD = "feedback JOIN player ON player.number = feedback.player WHERE look IS NOT NULL AND restricted IS NULL";

/** When the next message is to be looked at, on our clock, or null. */
export function firstUnread(store: Store, pauses: Pauses) {
  const [first] = store.all<{ look: number }>(`SELECT look FROM ${UNREAD} ORDER BY look LIMIT 1`);
  return !first ? null : Math.max(first.look, pauses.full[2], pauses.broken, pauses.stopped);
}

/** Takes the messages for this round, and moves them an hour ahead, so a stop in the middle means one more try and never a call that nobody counted. Call it inside `store.change`. */
export const takeUnread = (store: Store, pauses: Pauses, most: number, now: number): Unread[] =>
  (firstUnread(store, pauses) ?? Infinity) > now ? [] : store.all<Unread>(`UPDATE feedback SET look = ?, looks = looks + 1 WHERE id IN (SELECT feedback.id FROM ${UNREAD} AND look <= ? ORDER BY look LIMIT ?) RETURNING id, text`, now + HOUR, now, most);

/** What an answer does. One that was deleted, or whose check went off meanwhile, stays as it is. So does one of a player whom the developer only keeps since then. */
export function settleUnread(store: Store, { id }: Unread, said: Verdict | NoVerdict, now: number) {
  if (store.all("SELECT 1 FROM feedback JOIN player ON player.number = feedback.player WHERE feedback.id = ? AND restricted IS NOT NULL", id).length) return;
  // At a limit nothing was asked, so it is no try. The pause says when to go on.
  if (said === "full" || said === "spent" || said === "busy") store.all("UPDATE feedback SET look = ?, looks = looks - 1 WHERE id = ? AND look IS NOT NULL", now, id);
  else if (said === "broken") store.all("UPDATE feedback SET look = NULL WHERE id = ? AND look IS NOT NULL AND looks >= ?", id, TRIES);
  else store.all("UPDATE feedback SET look = NULL, marked = ? WHERE id = ? AND look IS NOT NULL", Number(said === "refuse"), id);
}

/** The check goes off: no message waits for it, and the marks go. */
export const endFeedbackCheck = (store: Store) => void store.all("UPDATE feedback SET look = NULL, looks = 0, marked = 0 WHERE look IS NOT NULL OR marked <> 0");

/* ---- For the developer's export and a restore. A copy of ours has none of it: export.ts. ---- */

export function feedbackLines(store: Store, after: string, now: number) {
  const rows = store.all<Row & { player: string }>(`SELECT ${COLUMNS}, external_id AS player FROM feedback JOIN player ON player.number = feedback.player WHERE feedback.id > ? AND ends > ? ORDER BY feedback.id LIMIT ?`, after, now, PIECE);
  return { lines: rows.map(({ player, ...row }) => ({ feedback_of: player, message: said(row) })), next: rows.length === PIECE ? rows.at(-1)!.id : null };
}

/**
 * The keys of the messages, for a restore only: the messages of now stay, so the same call again must still hear that it was counted, also when the copy is older than the message.
 * They stand in the order of the primary key, so a piece goes on after its last player.
 */
export function feedbackKeys(store: Store, after: number) {
  const rows = store.all<{ number: number; id: string; keys: string }>(
    `SELECT number, external_id AS id, json_group_array(json_array(key, received)) AS keys FROM event_key JOIN player ON player.number = event_key.player WHERE player > ? AND ${KEYS} GROUP BY player ORDER BY player LIMIT ?`,
    after,
    PIECE,
  );
  return {
    lines: rows.map(({ id, keys }) => ({ keys_of: id, event_keys: (JSON.parse(keys) as [string, number][]).map(([key, received]) => ({ key, received_at: iso(received) })) })),
    next: rows.length === PIECE ? rows.at(-1)!.number : null,
  };
}

/** A message comes back with its player only: one who is not in the copy, or was deleted, brings none. */
export function restoreFeedback(store: Store, of: string, { id, kind, text, version, marked, sent_at, done_at, ends_at }: { id: string; kind: string; text: string; version: string | null; marked?: true; sent_at: number; done_at: number | null; ends_at: number }) {
  const player = numberOf(store, of);
  if (player === undefined) return;
  store.all("INSERT INTO feedback (id, player, kind, text, version, sent, done, ends, marked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", id, player, kind, text, version, sent_at, done_at, ends_at, Number(!!marked));
}
