import { randomBytes } from "node:crypto";
import { type Row, boardFor, read } from "./board";
import { openBy } from "./day";
import { erase, listDeleted, remove } from "./erase";
import { feedbackOn } from "./feedback";
import { takesGames } from "./goal";
import { type Action, notForGames } from "./progress";
import { rulesOf } from "./setup";
import { newCode } from "./move";
import { hidSelf, setSelfHidden } from "./hidden";
import { MADE, chooseName, closedNames, dropName, hasOwnName, isRestricted, nameOf, playerFor, readName } from "./player";
import { newRun } from "./run";
import { savesOf } from "./saves";
import { AHEAD, type Answer, type Refusal, brake, countAnswer, decide, overBudget } from "./score";
import { setChoice } from "./segment";
import { signInNow } from "./sign-in-setup";
import { type JoinedSignIn, joinedOf } from "./sign-ins";
import { forgetSteam, isOnSteam } from "./steam";
import { type Store, numberOf } from "./store";
import type { Room } from "../guard";
import { OF_GAMES } from "../guard-words";
import { mayGoBack } from "../sign-in-words";

/**
 * Guests that the game makes itself, for a game without a server: /v1/public/:key/... It sends scores to boards with `unchecked` only,
 * and actions that a streak or an achievement with `unchecked` counts.
 * The edge knows such a player from a sealed secret. Here they are looked up first, and never made by a run or a score:
 * a player who was deleted, or who went quiet, stays gone.
 */

/**
 * What the write calls of games may use, in percent of the rows of strangers (`roomOf`): scores, runs and codes, then saves, then messages, choices and reports, then new friends, and last blocking and taking away.
 * Each kind has a count of its own rows, the column with this name, so that a flood of one never stops another. The events and the rows of strangers still stand above all of them.
 */
const GAME_SHARES = { open_calls: OF_GAMES.scores, open_saves: 20, open_social: 10, open_friends: 10, open_taken: 20 };
/** The parts of the day for saves, each by its own rows: from a server, of all rows of the day, and from a game for a player who is no guest. That of guests is above. Scores go on when these are used up. */
export const SAVE_SHARES = { server: 50, player: 35 };
/** The same for messages and choices of a player who is no guest of a game, so that guests who use up theirs never keep one out. */
export const SOCIAL_SHARE = 20;
/** And for friends: of a player who is no guest of a game, below what blocking has, and of a server, of all rows of the day. */
export const FRIEND_SHARES = { player: 15, server: 50 };
const NEW_SHARE = OF_GAMES.players; // The same for the new players that games make. Their count is one of people, so their rows come from it.
/** Both, for players with a good token of Google or Apple. Higher, so that whatever strangers send, a part of the day is left for a real sign-in. */
export const SIGN_IN_SHARES = { calls: 50, players: 20 };
const AT_ONCE = 50; // As many as the clean-up removes in one change.

type Sent = { key: string; scores?: { board: string; score: number; run?: string; signature?: string; proof?: string }[]; actions?: Action[]; utc_offset?: number };

/**
 * Who a secret names: a guest by their id, or a signed-in player by id and handle. One who was deleted and signed in again has a new handle,
 * so a secret from before stays worth nothing. `until`: when the secret ends, by our clock.
 * `ended`: how often the player's secrets had been ended when this one was made. Missing is never.
 */
export type Holder = string | { id: string; ended: number } | { id: string; handle: string; until: number; ended?: number };
const idOf = (who: Holder) => (typeof who === "string" ? who : who.id);
/** Our number of the player of a secret, or undefined. */
export function guestNumber(store: Store, who: Holder) {
  const ended = (typeof who !== "string" && who.ended) || 0;
  const [found] =
    typeof who !== "string" && "handle" in who
      ? store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ? AND device = 2 AND handle = ? AND secrets_ended = ?", who.id, who.handle, ended)
      : store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ? AND device = 1 AND secrets_ended = ?", idOf(who), ended);
  return found?.number;
}

/**
 * Ends every secret that this player has in a game, on all devices, because one of them was stolen. A code for another device and one for a new friend go too: whoever has the secret may have made them.
 * A recovery code and a passkey stay, because only the developer's server gives those out. They bring the player back, and so does a new sign-in. When a sign-in is taken away, both go: `dropSignIns`.
 * False for a player of the developer's server, who has no secret of ours.
 */
export function endSecrets(store: Store, id: string, now: number): Refusal | { ended: boolean } {
  const [player] = store.all<{ number: number; device: number }>("SELECT number, device FROM player WHERE external_id = ?", id);
  if (!player) return { refused: "no_player" };
  if (!player.device) return { ended: false };
  store.change(now, () => endAll(store, player.number));
  return { ended: true };
}
/** The same inside a change. Every secret and every player token has the number of its day sealed in, so all of them stop. */
export function endAll(store: Store, player: number) {
  store.leave(store.all<{ handle: string }>("UPDATE player SET secrets_ended = secrets_ended + 1 WHERE number = ? RETURNING handle", player));
  store.all("DELETE FROM move_code WHERE player = ? AND kind <> 'recovery'", player);
  store.all("DELETE FROM player_code WHERE player = ?", player);
}

/** Who a player token names, and what `endedOf` said when it was made. */
export type Pass = { player: string; ended: number };
/**
 * What is sealed into a new token of this player, and a token with another number opens nothing: how often their secrets were ended, plus the moment we heard of their last deletion.
 * So a token from before a deletion stays worth nothing, also when the same id comes back. When the line of the deletion ends after 60 days, a token of a day at most ends early, and none from before opens again.
 */
export const endedOf = (store: Store, id: string) =>
  store.all<{ ended: number }>("SELECT ifnull((SELECT secrets_ended FROM player WHERE external_id = ?), 0) + ifnull((SELECT received FROM deleted WHERE hash = ?), 0) AS ended", id, store.hash(id))[0]!.ended;
/** The same for whoever holds this secret, or null when it opens nothing. */
export const endedOfGuest = (store: Store, who: Holder) => (hasGuest(store, who) ? endedOf(store, idOf(who)) : null);

export function no(store: Store, refused: Refusal) {
  store.refuse(refused.refused);
  return refused;
}

/** A write call of a game: within the budget of the day, and within the part of it that is open to calls of its kind at this hour. A `share` of its own can go higher. A call that writes nothing uses nothing. */
export function gameCall<Said>(store: Store, budget: Room, now: number, run: () => Said, kind: keyof typeof GAME_SHARES = "open_calls", share = GAME_SHARES[kind]): Said | Refusal {
  const over = overBudget(store, budget, now, true);
  if (over) return over;
  const today = store.today(now);
  // By our clock, as the day of the counts: the moved clock of a test app must not open more.
  if (today[kind] >= openBy((budget.strangers * share) / 100, now - store.offset)) return brake(store, now, kind === "open_saves" ? "saves_share_used" : kind === "open_friends" || kind === "open_taken" ? "friends_share_used" : "games_share_used", today.refused_json);
  return store.change(now, run as () => never, kind) as Said;
}

/** The same for a guest that must be there. One who is not costs no row. */
function guestCall<Said>(store: Store, who: Holder, budget: Room, now: number, run: (player: number) => Said): Said | Refusal {
  const player = guestNumber(store, who);
  return player === undefined ? no(store, { refused: "bad_player_secret" }) : gameCall(store, budget, now, () => run(player));
}

/** Whether the player of a secret is here. For a player token, and as a first look before a deletion. */
export const hasGuest = (store: Store, who: Holder) => guestNumber(store, who) !== undefined;

/**
 * A guest leaves. Looked up and removed in one change: of many calls at the same moment one deletes.
 * The others hear that the secret is wrong, and write nothing. No share and no budget stops it, and it counts as a call of a game:
 * guests who were collected over weeks and all leave on one day must not use up the developer's part.
 * `at` is the moment for the deleted list, as far ahead as an event may be.
 */
export function eraseGuest(store: Store, who: Holder, budget: Room, now: number) {
  if (guestNumber(store, who) === undefined) return no(store, { refused: "bad_player_secret" });
  const at = now + AHEAD;
  return { ...erase(store, idOf(who), at, budget, now, "open_calls"), at };
}

/** A write call of the player about themself, in the share of messages and choices. Guests have less of it than players who signed in. */
function ownCall<Said>(store: Store, player: number, budget: Room, now: number, run: () => Said) {
  const made = store.all("SELECT 1 FROM player WHERE number = ? AND device = 1 AND guest = 1", player).length;
  return gameCall(store, budget, now, run, "open_social", made ? undefined : SOCIAL_SHARE);
}

/** What a player can say no to: the column of the no, and what writes it. */
const NOS = {
  segments: ["no_segments", (store: Store, player: number, no: boolean) => setChoice(store, player, !no)],
  hidden: ["hidden_self", setSelfHidden],
} as const;
/**
 * A player's own choice. A no always gets in: no share and no budget stops it, and it uses none of the share, or it could keep others out. The same choice again writes nothing.
 * The answer is what they sent. It never says whether there is a segment, or that the developer hid them.
 */
export function guestChoice(store: Store, who: Holder, about: keyof typeof NOS, on: boolean, budget: Room, now: number): Refusal | { on: boolean } {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const [column, write] = NOS[about];
  const says = about === "hidden" ? on : !on; // Whether it is the no.
  if (store.all(`SELECT 1 FROM player WHERE number = ? AND ${column} = ?`, player, Number(says)).length) return { on };
  const run = () => {
    write(store, player, says);
    return { on };
  };
  return says ? store.change(now, run) : ownCall(store, player, budget, now, run);
}
/** Whether the player hid themself from public lists. Not whether the developer did: their copy says that. */
export function guestHides(store: Store, who: Holder): Refusal | { on: boolean; sign_ins?: JoinedSignIn[] } {
  const player = guestNumber(store, who);
  return player === undefined ? no(store, { refused: "bad_player_secret" }) : { on: hidSelf(store, player), ...joinedOf(store, player) };
}

/** Whether the scores of this player go to Steam. */
export function readSteam(store: Store, who: Holder): Refusal | { steam_sync: boolean } {
  const player = guestNumber(store, who);
  return player === undefined ? no(store, { refused: "bad_player_secret" }) : { steam_sync: isOnSteam(store, player) };
}
/** The no to that, from the player in a game or passed on by the developer's server. As every no, no share and no budget stops it. The yes comes only with a Steam sign-in. */
export function stopSteam(store: Store, who: { id: string } | { holder: Holder }, now: number): Refusal | { steam_sync: boolean } {
  const player = "id" in who ? numberOf(store, who.id) : guestNumber(store, who.holder);
  if (player === undefined) return no(store, { refused: "id" in who ? "no_player" : "bad_player_secret" });
  if (isOnSteam(store, player)) store.change(now, () => forgetSteam(store, player));
  return { steam_sync: false };
}

/** A player's own name, as the game shows it to them. */
export function guestName(store: Store, who: Holder): Refusal | ReturnType<typeof nameOf> {
  const player = guestNumber(store, who);
  return player === undefined ? no(store, { refused: "bad_player_secret" }) : nameOf(store, player, true);
}

/**
 * The player sets their name in the game, or takes it away. Everything that can refuse comes before the first write, and a refusal uses nothing of the day.
 * To take it away always works: no share, no budget and no setting stops it, and without a name it writes nothing.
 * `country`: where the call comes from, only for the AI check. With `check` nothing is written. Where names are shared it never says that somebody has the name.
 */
export function setGuestName(store: Store, who: Holder, { name, check }: { name: string | null; check: boolean }, budget: Room, now: number, country: unknown = null): Refusal | ({ result: "set" | "same" | "removed" | "free" } & ReturnType<typeof nameOf>) {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const say = <Result extends "set" | "same" | "removed" | "free">(result: Result) => ({ result, ...nameOf(store, player, true) });
  if (name === null) {
    const has = hasOwnName(store, player);
    if (!has || check) return say(has ? "free" : "same");
    return store.change(now, () => (dropName(store, player, now), say("removed")));
  }
  const closed = closedNames(store, player);
  if (closed) return no(store, { refused: closed });
  const read = readName(store, idOf(who), name, true);
  if ("reason" in read) {
    const { reason, ...more } = read;
    return no(store, { refused: reason, ...more });
  }
  const { name: old, waiting_name } = nameOf(store, player, true);
  if (read.name === (waiting_name ?? old)) return say("same");
  return check ? say("free") : ownCall(store, player, budget, now, () => (chooseName(store, player, read.name!, now, country), say("set")));
}

/** Why a game can start no new player at this hour, or null. */
export function noRoom(store: Store, budget: Room, now: number, share = NEW_SHARE) {
  const today = store.today(now);
  return today.open_players * OF_GAMES.rows >= openBy((budget.strangers * share) / 100, now - store.offset) ? brake(store, now, "no_new_players", today.refused_json) : null;
}

/** A new guest, with an id of ours. An app without anything open that has `unchecked` takes none, and writes nothing, unless it takes messages or saves from players. */
export function startGuest(store: Store, budget: Room, now: number): Refusal | { player: string } {
  const boards = store.all<Row>("SELECT id, key, title, settings_json FROM board").map(read);
  const { streaks, goals } = rulesOf(store);
  if (!boards.some(({ settings }) => settings.unchecked && !settings.archived) && ![...streaks, ...goals].some(takesGames) && !feedbackOn(store) && savesOf(store).from !== "game") return no(store, { refused: "unknown_board" });
  const full = noRoom(store, budget, now);
  if (full) return full;
  return gameCall(store, budget, now, () => {
    const id = `${MADE}${randomBytes(16).toString("base64url")}`;
    playerFor(store, id, now, "guest");
    store.use("open_players");
    return { player: id };
  });
}

/** A run code for a guest. It ends their older unused one on this board, or a hundred runs could start at once and count one after another. */
export function guestRun(store: Store, who: Holder, key: string, budget: Room, now: number): Refusal | { run: string } {
  return guestCall(store, who, budget, now, (player): Refusal | { run: string } => {
    const board = boardFor(store, key);
    // A board without the mark is, for a game, not there.
    if (!board?.settings.unchecked) return no(store, { refused: "unknown_board", board: key });
    if (board.settings.archived) return no(store, { refused: "archived", board: key });
    if (isRestricted(store, idOf(who))) return no(store, { refused: "player_restricted" });
    store.all("DELETE FROM run WHERE player = ? AND board = ? AND used = 0", player, board.id);
    return { run: newRun(store, player, board.id, now, 0) };
  });
}

/** Before the key of an event that a game sent. No key of a developer has a space, so a player cannot use up a key that the server will send, and a purchase with it is never taken for a repeat. */
const KEY = "game ";
/** A guest's scores and actions, at our time. It counts as an event, and is not put in the log: a flood of games must not push out the server's lines. */
export function guestScores(store: Store, who: Holder, { key, scores = [], actions, utc_offset }: Sent, budget: Room, now: number): Answer {
  return guestCall(store, who, budget, now, (): Answer => {
    const other = scores.find(({ board }) => !boardFor(store, board)?.settings.unchecked);
    const action = notForGames(store, actions ?? []);
    const answer: Answer = other
      ? { refused: "unknown_board", board: other.board }
      : action !== undefined
        ? { refused: "unknown_action", action }
        : decide(store, { player: idOf(who), key: KEY + key, at: now, scores, actions, utc_offset, by_game: true }, now);
    if ("refused" in answer || !answer.duplicate) countAnswer(store, answer);
    return answer;
  });
}

/**
 * A code that takes a guest to another device. With `way` it goes into an address that opens the game again, after a sign-in in the browser.
 * That address must be one of the developer's own list, and it is looked at before there is a code. The websites of the public key do not count: a stranger could send a code to any page of them.
 * `last`: it is the last step of a sign-in, and has its share. The caller allows that a few times an hour for one player, or one of them could use up what is left for all others.
 */
export function guestCode(store: Store, who: Holder, budget: Room, now: number, way?: { back: string; challenge: string; last: boolean }): Refusal | { code: string; expires_at: string | null } {
  const until = typeof who !== "string" && "until" in who ? who.until : null;
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  if (way && !mayGoBack(signInNow(store).page?.returns, way.back)) return no(store, { refused: "wrong_return" });
  return gameCall(store, budget, now, () => newCode(store, player, way ? "back" : "move", now, until, way?.challenge), "open_calls", way?.last && until !== null ? SIGN_IN_SHARES.calls : undefined);
}

/**
 * The clean-up after an attack: removes the guests that the game made from `from` to `to`, one part of them in a call, until `more` is false.
 * With `check` it only counts them. Their hashes are for the deleted list in D1, as for one deletion, and are not part of an answer.
 * A player whom the server says is no guest any more stays. The budget does not stop it.
 * shortcut: each part walks the players from the start. An index on `created` would cost a row for each guest, so add it when this is slow.
 */
export function removeGuests(store: Store, { from, to, check }: { from: number; to: number; check: boolean }, now: number) {
  const made = "FROM player WHERE device = 1 AND guest = 1 AND created BETWEEN ? AND ?";
  if (check) return { count: store.all<{ n: number }>(`SELECT count(*) AS n ${made}`, from, to)[0]!.n };
  return store.change(now, () => {
    const found = store.all<{ number: number; id: string }>(`SELECT number, external_id AS id ${made} LIMIT ${AT_ONCE}`, from, to);
    remove(store, found);
    const deleted = found.map(({ id }) => {
      const hash = store.hash(id);
      listDeleted(store, hash, now, now);
      return hash;
    });
    return { removed: found.length, more: found.length === AT_ONCE, deleted, at: now };
  });
}
