import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Room } from "../guard";
import { PROOFS, SIGNING_KEYS } from "../numbers";
import { type Board, boardFor } from "./board";
import { DAY, MINUTE, windowOf } from "./day";
import type { Called } from "./log";
import { isMade } from "./made";
import { queue } from "./outbox";
import { type NameRow, allNumbered, named } from "./player";
import { type Entry, type Outcome, type Refusal, entryOf, land, oneCall, stands } from "./score";
import type { Store } from "./store";
import { outdone } from "./window";

/**
 * Two checks for scores that the game itself sends. They work alone or together, and both are off by default.
 * `proof` on a board: a score waits until the developer's server says yes. That half is at the end of this file.
 * `signed`: the game signs each score with a key that is built into it. It stops who changes a request, and not who takes the game apart. No key is stored: it is worked out from its version, and only the versions are kept.
 */

/** `last` only goes up, so an ended version never comes back. `made` is by our clock. */
export type Signing = { last: number; live: { version: number; made: number }[] };

const signingOf = (store: Store): Signing => JSON.parse(store.all<{ is: string | null }>('SELECT signing_json AS "is" FROM meta')[0]!.is ?? '{"last":0,"live":[]}');
export const saveSigning = (store: Store, signing: Signing) => void store.all("UPDATE meta SET signing_json = ?1 WHERE signing_json IS NOT ?1", JSON.stringify(signing));

/** The versions that work now, the oldest first. */
export const signingKeys = (store: Store) => signingOf(store).live;
/** For a copy: the versions, and never a key. Nothing while there never was one. */
export function signingLine(store: Store) {
  const signing = signingOf(store);
  return signing.last ? [{ signing }] : [];
}

const needsKey = (store: Store) => store.all("SELECT 1 FROM board WHERE settings_json ->> '$.signed' = 1 AND settings_json ->> '$.archived' IS NOT 1 LIMIT 1").length > 0;

/** A new version. The older ones go on, because older builds of the game have them. Call it only inside `store.change`. */
export function addSigningKey(store: Store): Refusal | Signing["live"][number] {
  const { last, live } = signingOf(store);
  if (live.length >= SIGNING_KEYS) return { refused: "too_many_signing_keys" };
  const made = { version: last + 1, made: Date.now() };
  saveSigning(store, { last: made.version, live: [...live, made] });
  return made;
}

/** After a save of boards: an open board with `signed` always has a key that works. */
export function keepSigningKey(store: Store) {
  if (needsKey(store) && !signingKeys(store).length) addSigningKey(store);
}

/** Ends a version for good. Call it only inside `store.change`. */
export function endSigningKey(store: Store, version: number): Refusal | { ended: true } {
  const { last, live } = signingOf(store);
  const left = live.filter((one) => one.version !== version);
  if (left.length === live.length) return { refused: "no_signing_key" };
  if (!left.length && needsKey(store)) return { refused: "last_signing_key" };
  saveSigning(store, { last, live: left });
  return { ended: true };
}

/** The key of a version that works, or null. */
export const signingKeyOf = (store: Store, version: number) => (signingKeys(store).some((one) => one.version === version) ? store.signingKey(version) : null);

type Sent = { score: number; creation?: string; run?: string; signature?: string; proof?: string };
const bytesOf = (proof = "") => Buffer.byteLength(proof);

/** What the game signs. The first line is the version of this form. After a board with a list for each creation stands the code. The proof is last, so it may have line breaks. */
export const signedText = (board: string, { score, creation, run, proof = "" }: Sent) => ["1", run, board, ...(creation === undefined ? [] : [creation]), score, proof].join("\n");

/** Why the scores of a game are refused as a whole, or null. It writes nothing, so the run codes and the key of the event still work after a refusal. */
export function gameMisses(store: Store, plan: { board: Board; sent: Sent }[], player: number, now: number): Refusal | null {
  if (plan.reduce((sum, { sent }) => sum + bytesOf(sent.proof), 0) > PROOFS.bytes) return { refused: "proof_too_large" };
  // A closed board refuses by itself, and so does one that gets no run code.
  const open = plan.filter(({ board: { settings }, sent }) => !settings.archived && sent.run !== undefined);
  const signed = open.filter(({ board }) => board.settings.signed);
  const keys = signed.length ? signingKeys(store).map(({ version }) => store.signingKey(version)) : [];
  for (const { board, sent } of signed) {
    if (sent.signature === undefined) return { refused: "signature_missing", board: board.key };
    const [text, signature] = [signedText(board.key, sent), Buffer.from(sent.signature, "hex")];
    if (!keys.some((key) => timingSafeEqual(createHmac("sha256", key).update(text).digest(), signature))) return { refused: "signature_wrong", board: board.key };
  }
  const waits = open.filter(({ board }) => board.settings.proof);
  if (!waits.length) return null;
  const bare = waits.find(({ sent }) => sent.proof === undefined);
  if (bare) return { refused: "proof_missing", board: bare.board.key };
  const full = noPlace(store, player, waits.length, now);
  return full && { refused: full };
}

/* ---- Scores that wait for the yes of the developer's server: `proof` on a board. ---- */

/**
 * How long the count of the app stands in memory. So a full list costs one count in this time, whatever strangers send.
 * A new score adds itself. An answer, a deletion, a merge, a save of boards and a restriction forget the count. The end of a score and a guest who signs in do not, so their places can open this much later.
 */
const COUNTED = 5 * MINUTE;
/** Nobody can answer a score on a closed board, or of a player whom the developer only keeps. So those take no place. */
const CLOSED = "SELECT id FROM board WHERE settings_json ->> '$.archived' = 1";

/** Why no more scores of this player can wait, or null. */
function noPlace(store: Store, player: number, more: number, now: number) {
  const made = isMade(store, player);
  const [mine] = store.all<{ n: number }>(`SELECT count(*) AS n FROM waiting_score WHERE player = ? AND ends > ? AND board NOT IN (${CLOSED})`, player, now);
  if (mine!.n + more > (made ? PROOFS.guest : PROOFS.each)) return "player_proofs_full" as const;
  if (!store.waiting || now < store.waiting.at || now >= store.waiting.at + COUNTED)
    store.waiting = { at: now, ...store.all<{ all: number; made: number }>(`SELECT count(*) AS "all", ifnull(sum(device = 1 AND guest = 1), 0) AS made FROM waiting_score CROSS JOIN player ON number = waiting_score.player WHERE ends > ? AND restricted IS NULL AND board NOT IN (${CLOSED})`, now)[0]! };
  return store.waiting.all + more > PROOFS.app || (made && store.waiting.made + more > PROOFS.guests) ? ("proofs_full" as const) : null;
}

type Line = { id: string; player: string; board: string; period: string; score: number; bytes: number; at: number; ends: number };
/** What a server gets of one, also in the webhook. Never the proof: a message is kept longer, and is in the nightly copy. */
const lineOf = ({ id, player, board, period, score, bytes, at, ends }: Line) => ({ id, player, board, period, score, bytes, occurred_at: new Date(at).toISOString(), ends_at: new Date(ends).toISOString() });

/** Keeps a score that passed every check, unless the player has a better one. Call it only inside `store.change`, after `gameMisses`. */
export function wait(store: Store, player: { number: number; id: string }, board: Board, entry: Entry, { score, proof = "" }: Sent, now: number): Outcome {
  const { key, settings } = board;
  const { period } = entry;
  // A team can still need a score that the player's own entry does not.
  const beaten = !settings.teams && settings.mode !== "total" && (windowOf(settings) ? outdone(store, player.number, board, entry) : stands(store, player.number, board, entry).kept);
  if (beaten) return { board: key, period, result: "kept" };
  const line = { id: randomBytes(12).toString("base64url"), player: player.id, board: key, period, score, bytes: bytesOf(proof), at: entry.occurred, ends: now + PROOFS.days * DAY };
  store.all("INSERT INTO waiting_score (id, player, board, period, score, at, ends, bytes, proof) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", line.id, player.number, board.id, period, score, line.at, line.ends, line.bytes, proof);
  if (store.waiting) {
    store.waiting.all++;
    if (isMade(store, player.number)) store.waiting.made++;
  }
  queue(store, "score.waiting", lineOf(line), now);
  return { board: key, period, result: "waiting" };
}

/** From the scores outwards, because they are few. */
const JOINED = "FROM waiting_score AS w CROSS JOIN player ON player.number = w.player CROSS JOIN board ON board.id = w.board";
/** Nobody can answer the others: the board is closed, or the developer only keeps the player. */
const ANSWERABLE = "w.ends > ? AND restricted IS NULL AND settings_json ->> '$.archived' IS NOT 1";
const COLUMNS = "w.id, external_id AS player, board.key AS board, w.period, w.score, w.bytes, w.at, w.ends";
const PAGE = 100;

/** The oldest that wait, without a proof. */
export function listProofs(store: Store, now: number, key?: string): Refusal | { proofs: ReturnType<typeof lineOf>[]; more: boolean } {
  if (key !== undefined && !boardFor(store, key)) return { refused: "unknown_board", board: key };
  const rows = store.all<Line>(`SELECT ${COLUMNS} ${JOINED} WHERE ${ANSWERABLE} AND (?2 IS NULL OR board.key = ?2) ORDER BY w.at, w.id LIMIT ${PAGE + 1}`, now, key ?? null);
  return { proofs: rows.slice(0, PAGE).map(lineOf), more: rows.length > PAGE };
}
/** The same for a person on the page of a board, with the names of the players and how many wait there. */
export function proofsOn(store: Store, { key }: Board, now: number) {
  const all = allNumbered(store);
  const list = store
    .all<Line & NameRow>(`SELECT ${COLUMNS}, handle, name, name_tag, name_late ${JOINED} WHERE ${ANSWERABLE} AND board.key = ?2 ORDER BY w.at, w.id LIMIT ${PAGE}`, now, key)
    .map((row) => ({ id: row.id, player: row.player, handle: row.handle, ...named(row, all), period: row.period || null, score: row.score, bytes: row.bytes, at: new Date(row.at).toISOString(), ends: new Date(row.ends).toISOString() }));
  return { of: countProofs(store, now)[key] ?? 0, list };
}
/** How many wait on each board, by its key. Boards without one are left out. */
export const countProofs = (store: Store, now: number): Record<string, number> =>
  Object.fromEntries(store.all<{ key: string; n: number }>(`SELECT board.key AS key, count(*) AS n ${JOINED} WHERE ${ANSWERABLE} GROUP BY board.id`, now).map(({ key, n }) => [key, n]));

/** One that can be answered now. */
function find(store: Store, id: string, now: number): Refusal | { row: Line & { number: number }; board: Board } {
  const [row] = store.all<Line & { number: number; restricted: number | null }>(`SELECT ${COLUMNS}, w.player AS number, restricted ${JOINED} WHERE w.id = ? AND w.ends > ?`, id, now);
  if (!row) return { refused: "no_proof" };
  const board = boardFor(store, row.board)!;
  if (board.settings.archived) return { refused: "archived", board: board.key };
  return row.restricted === null ? { row, board } : { refused: "player_restricted" };
}

/** One of them with its proof, exactly as the game sent it. */
export function readProof(store: Store, id: string, now: number): Refusal | (ReturnType<typeof lineOf> & { proof: string }) {
  const found = find(store, id, now);
  return "refused" in found ? found : { ...lineOf(found.row), proof: store.all<{ proof: string }>("SELECT proof FROM waiting_score WHERE id = ?", id)[0]!.proof };
}

/** The yes or the no. The score goes in both, in one change with what it does, so it counts once. It counts with the time and the period in which it was sent. */
export function answerProof(store: Store, id: string, ok: boolean, budget: Room, now: number): Refusal | Outcome {
  const what: Called = { call: "proof" };
  return oneCall<Refusal | Outcome>(store, what, budget, now, () => {
    const found = find(store, id, now);
    if ("refused" in found) return found;
    const { row, board } = found;
    what.player = row.player;
    store.all("DELETE FROM waiting_score WHERE id = ?", id);
    store.waiting = undefined;
    if (!ok) return { board: board.key, period: row.period, result: "refused" };
    return land(store, row.number, board, entryOf(board.settings, row, row.period, undefined, row.at), now, true);
  });
}

/** For the copy of one player's data. */
export const proofsOf = (store: Store, player: number, now: number) =>
  store
    .all<{ board: string; period: string; score: number; at: number; ends: number; proof: string }>("SELECT key AS board, period, score, at, ends, proof FROM waiting_score AS w JOIN board ON board.id = w.board WHERE player = ? AND ends > ? ORDER BY at, w.id", player, now)
    .map(({ board, period, score, at, ends, proof }) => ({ board, period: period || null, score, occurred_at: new Date(at).toISOString(), ends_at: new Date(ends).toISOString(), proof }));

export function dropProofs(store: Store, player: number) {
  store.all("DELETE FROM waiting_score WHERE player = ?", player);
  store.waiting = undefined;
}
export function moveProofs(store: Store, guest: number, player: number) {
  store.all("UPDATE waiting_score SET player = ? WHERE player = ?", player, guest);
  store.waiting = undefined;
}
