import { randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import type { CupRooms, RoomState } from "../contract";
import { CUP_DAYS } from "../end-dates";
import type { Room } from "../guard";
import { PRODUCTS } from "../guard-words";
import { DEFAULT_ICONS, looksOf } from "../looks";
import { ROOMS, TOURNAMENTS } from "../numbers";
import { type CupResult, type Gift, REPEATS, type TournamentInput, sidesOf } from "../schemas";
import { type Board, boardFor, plainBoard } from "./board";
import { award, balanceOf } from "./currency";
import { holds, read } from "./custom";
import { HOUR, MINUTE, MOST, windowOf } from "./day";
import { type Caller, canBeBought, giftsInWords, giveAll, goalOf, keyIn, namesIn, unpacked } from "./items";
import { hasTemplate, tell } from "./inbox";
import { countCall } from "./log";
import { type Holder, type Pass, callerNumber, endedOf, mayGame, no, partCall, scoreLine } from "./made";
import { queue } from "./outbox";
import { oldestLine } from "./progress";
import { type Entrant, type Match, type Placed, pairSwiss, placesIn, roundsFor, roundsOfSwiss, seats } from "./pairing";
import type { PartLife, Tournament, Whole } from "./parts";
import { type NameRow, allNumbered, isRestricted, named, playedToday } from "./player";
import { CUP, roomKindFor } from "./rooms";
import { stored } from "./schema";
import { type Entry, type Refusal, overBudget } from "./score";
import { type Refused, type Rules, known, notOfPlayer, rulesOf } from "./setup";
import { DAY, type Store, hiddenFromAll, numberOf } from "./store";
import { dropTimer, setTimer } from "./timer";

/**
 * Tournaments. What is set up is in `extra`. An edition is one time that it runs: a row of `cup`, its players in `cup_player` and its matches in `cup_match`.
 * An edition keeps the settings that it opened with. Its timer of kind `cup` names its next step, and `next:<id>` when a tournament opens its next edition.
 * Every function that writes is called inside `store.change`, except those of the calls at the end.
 */

/** A running edition whose scores come from a board, as `store.cups` keeps it. `board` is our number of it. */
export type OpenCup = { id: string; board: number; starts: number; ends: number; counts: "best" | "total" };
/** What games read, as `store.cupPages` keeps it for some seconds. */
export type CupPages = Map<string, { at: number; said: unknown }>;
/** The match of a room, with our numbers of the two players. `game`: the next one. */
export type RoomOfMatch = { type: string; players: [number, number]; best_of: number; game: number; starts_at: number; here_by: number; ends_at: number };
/** How a game ended: `winner` is null for a tie. Or who gives up, or who is there. All are our numbers. */
export type MatchResult = { game: number; winner: number | null } | { forfeit: number } | { here: number[] };

/** As they are in `settings_json`, there without `off`. */
type Settings = TournamentInput;
type OfMatches = Exclude<Settings, { kind: "score" }>;
type State = "open" | "running" | "done" | "cancelled";
type Why = "too_few" | "stopped" | "too_late" | "day_full" | "restored";
type Row = {
  id: string; tournament: number; starts: number; state: State; settings_json: string; players: number; round: number; round_at: number | null; again: number; booked: number; rest: number | null; told: number; ended: number | null; why: Why | null;
};
type Cup = Row & { set: Settings };
const COLUMNS = "id, tournament, starts, state, settings_json, players, round, round_at, again, booked, rest, told, ended, why";
const readCup = (row: Row): Cup => ({ ...row, set: JSON.parse(row.settings_json) as Settings });
const cupOf = (store: Store, id: string) => store.all<Row>(`SELECT ${COLUMNS} FROM cup WHERE id = ?`, id).map(readCup)[0];
const opened = (store: Store, tournament: number) => store.all<Row>(`SELECT ${COLUMNS} FROM cup WHERE tournament = ? AND state IN ('open', 'running') ORDER BY starts`, tournament).map(readCup);

const iso = (time: number) => new Date(time).toISOString();
const LATE = TOURNAMENTS.late * MINUTE;
const NEXT = "next:";
/** When scores stop to count. */
const endOf = ({ starts, set }: Cup) => (set.kind === "score" ? starts + set.lasts_minutes * MINUTE : Infinity);
const signUpFrom = ({ starts, set }: Cup) => starts - set.sign_up_minutes * MINUTE;
const readyBy = ({ round_at }: Cup, set: OfMatches) => round_at! + (set.ready_minutes || set.round_minutes) * MINUTE;
const roundEnd = ({ round_at }: Cup, set: OfMatches) => round_at! + set.round_minutes * MINUTE;
const roundsIn = ({ players, set }: Cup) => (set.kind === "knockout" ? roundsFor(players) : set.kind === "swiss" ? roundsOfSwiss(players, set.rounds) : 0);
const isLate = ({ set }: Cup) => set.kind === "score" && set.late;
/** With the edition, so that `wasPaid` never takes the money of another one for this. The sums by source leave it out: `sourceOf` in currency.ts. */
const whyOf = ({ id, set }: Cup) => `tournament:${set.key}:${id}`;
/** The state changed, so the scores that count and what games read are worked out again. */
const forgetCups = (store: Store) => void (store.cups = store.cupPages = undefined);

/* ---- Players and matches. ---- */

type Seat = { cup: string; player: number; joined: number; joins: number; fee: number; paid: number; seed: number | null; score: number | null; out: number | null };
const seatOf = (store: Store, cup: string, player: number) => store.all<Seat>("SELECT * FROM cup_player WHERE cup = ? AND player = ?", cup, player)[0];
/** Who is in, or was in at the start. */
const entrantsOf = (store: Store, cup: string) => store.all<Entrant>("SELECT player, seed, score FROM cup_player WHERE cup = ? AND ifnull(out, 1) > 0", cup);
const MATCH = "round, slot, a, b, games, here, won, how";
const matchesOf = (store: Store, cup: string) => store.all<Match>(`SELECT ${MATCH} FROM cup_match WHERE cup = ? ORDER BY round, slot`, cup);
const roundOf = (store: Store, { id, round }: Cup) => store.all<Match>(`SELECT ${MATCH} FROM cup_match WHERE cup = ? AND round = ? ORDER BY slot`, id, round);
const nameOf = ({ round, slot }: Pick<Match, "round" | "slot">) => `${round}-${slot}`;
/** The match that a name such as 2-1 means. */
function matchFor(store: Store, cup: Cup, name: string) {
  const [round, slot] = name.split("-").map(Number) as [number, number];
  return store.all<Match>(`SELECT ${MATCH} FROM cup_match WHERE cup = ? AND round = ? AND slot = ?`, cup.id, round, slot)[0];
}
const sideOf = ({ a, b }: Match, player: number) => (a === player ? 1 : b === player ? 2 : 0);
const winsOf = ({ games }: Match) => [games.split("a").length - 1, games.split("b").length - 1] as const;
const placesOf = (store: Store, cup: Cup) => placesIn(cup.set.kind, entrantsOf(store, cup.id), cup.set.kind === "score" ? [] : matchesOf(store, cup.id), roundsIn(cup));
/** The players who can still meet somebody: nobody who left, and nobody whom the developer hid from everyone. */
const stillIn = (store: Store, cup: string) => new Set(store.all<{ player: number }>("SELECT player FROM cup_player CROSS JOIN player ON number = player WHERE cup = ? AND out IS NULL AND hidden < 2", cup).map(({ player }) => player));

const decide = (store: Store, { id }: Cup, { round, slot }: Match, won: number, how: string) => void store.all("UPDATE cup_match SET won = ?, how = ? WHERE cup = ? AND round = ? AND slot = ?", won, how, id, round, slot);
function markHere(store: Store, { id }: Cup, { round, slot, here, a, b }: Match, sides: number) {
  if ((here | sides) === here) return;
  store.all("UPDATE cup_match SET here = here | ? WHERE cup = ? AND round = ? AND slot = ?", sides, id, round, slot);
  for (const player of [sides & 1 && a, sides & 2 && b]) if (player) playedToday(store, player);
}
/** The open match of a player goes to the other one. */
const giveUp = (store: Store, { id, round }: Cup, player: number, how: string) =>
  void store.all("UPDATE cup_match SET won = iif(a = ?3, 2, 1), how = ?4 WHERE cup = ?1 AND round = ?2 AND won IS NULL AND (a = ?3 OR b = ?3)", id, round, player, how);
/** When the last open match of the round is decided, the break begins. */
function settle(store: Store, cup: Cup, now: number) {
  if (cup.state !== "running" || !cup.round || cup.rest !== null || cup.set.kind === "score" || store.all("SELECT 1 FROM cup_match WHERE cup = ? AND round = ? AND won IS NULL LIMIT 1", cup.id, cup.round).length) return;
  cup.rest = now + (cup.set.break_minutes ?? 0) * MINUTE;
  store.all("UPDATE cup SET rest = ? WHERE id = ?", cup.rest, cup.id);
  setTimer(store, "cup", cup.id, cup.rest);
}

/** Money goes back also when the currency is off. Says how much came: it stops at the currency's `most`. */
function refund(store: Store, cup: Cup, player: number, fee: number, now: number) {
  const currency = fee && cup.set.fee && rulesOf(store).currencies.find(({ key }) => key === cup.set.fee!.currency);
  const [who] = currency ? store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) : [];
  return currency && who ? award(store, { number: player, id: who.id }, currency, fee, whyOf(cup), now).added : 0;
}

/* ---- Scores. ---- */

const openCups = (store: Store): OpenCup[] =>
  (store.cups ??= store.all<Row>(`SELECT ${COLUMNS} FROM cup WHERE state IN ('open', 'running') AND settings_json ->> '$.kind' = 'score'`).map(readCup).flatMap((cup) => {
    const board = cup.set.kind === "score" && boardFor(store, cup.set.board);
    return cup.set.kind === "score" && board ? [{ id: cup.id, board: board.id, starts: cup.starts, ends: endOf(cup), counts: cup.set.counts }] : [];
  }));

/** A score that a board did not refuse, for the editions that count this board. `land` in score.ts calls it, also for one that waited for a yes, and never for an import, a merge, a restore or a trial. */
export function countForCups(store: Store, player: number, board: Board, { score, occurred }: Entry, _now: number): void {
  for (const { id, board: number, starts, ends, counts } of openCups(store)) {
    if (number !== board.id || occurred < starts || occurred > ends) continue;
    const mine = "WHERE cup = ? AND player = ? AND out IS NULL AND joined <= ?";
    if (counts === "best") store.all(`UPDATE cup_player SET score = ? ${mine} AND (score IS NULL OR score < ?)`, score, id, player, occurred, score);
    else if (score) store.all(`UPDATE cup_player SET score = max(-${MOST}, min(${MOST}, ifnull(score, 0) + ?)) ${mine}`, score, id, player, occurred);
    else store.all(`UPDATE cup_player SET score = 0 ${mine} AND score IS NULL`, id, player, occurred);
  }
}

/* ---- The step. ---- */

const cupKey = (id: string) => `cup ${id}`;
const factsOf = ({ id, set }: Cup) => ({ tournament: set.key, title: set.title, id });
/** Tells everybody who is in. */
function tellAll(store: Store, cup: Cup, what: "soon" | "cancelled", data: (seat: { player: number; fee: number }) => object, ends: number, loud: boolean, now: number) {
  if (!hasTemplate(store, "tournament", what)) return;
  for (const seat of store.all<{ player: number; fee: number }>("SELECT player, fee FROM cup_player WHERE cup = ? AND out IS NULL ORDER BY joined, player", cup.id))
    tell(store, { player: seat.player, kind: "tournament", of: what, key: cupKey(cup.id), data: { ...factsOf(cup), ...data(seat) }, ends, loud }, now);
}
const TOLD = 7 * DAY; // How long the news of an end stays in an inbox.

/** The first players, for the webhook and nobody else. */
function topOf(store: Store, cup: Cup) {
  const order = orderOf(store, cup);
  const scores = new Map(entrantsOf(store, cup.id).map(({ player, score }) => [player, score]));
  return placesOf(store, cup)
    .filter(({ place }) => place !== null)
    .slice(0, TOURNAMENTS.top)
    .flatMap(({ player, place, points }) =>
      store.all<{ player: string; handle: string }>("SELECT external_id AS player, handle FROM player WHERE number = ?", player).map((who) => ({ place, ...who, ...(points !== undefined && { points }), ...(order && { score: stored(order, scores.get(player)!) }) })),
    );
}
/** Whether more is better on the board of a tournament of kind `score`, or null for the others. */
const orderOf = (store: Store, { set }: Cup) => (set.kind === "score" ? (boardFor(store, set.board)?.settings.order ?? "high") : null);

/** The last change of an edition. After it only money moves. */
function end(store: Store, cup: Cup, state: "done" | "cancelled", why: Why | null, now: number) {
  store.all("UPDATE cup SET state = ?, why = ?, ended = ?, rest = NULL WHERE id = ?", state, why, now, cup.id);
  Object.assign(cup, { state, why, ended: now, rest: null });
  forgetCups(store);
  queue(store, "tournament.ended", { ...factsOf(cup), state, ...(why && { why }), players: cup.players, top: topOf(store, cup) }, now);
  if (state === "cancelled") tellAll(store, cup, "cancelled", ({ fee }) => ({ ...(fee && { given_back: fee }) }), now + TOLD, false, now);
  const pays = state === "done" ? cup.set.prizes.length > 0 : store.all("SELECT 1 FROM cup_player WHERE cup = ? AND fee > 0 LIMIT 1", cup.id).length > 0;
  if (pays) setTimer(store, "cup", cup.id, now);
  else dropTimer(store, "cup", cup.id);
  planCups(store, now);
}
/** An edition that nobody is in goes without a word. */
function dropCup(store: Store, id: string) {
  for (const [table, key] of [["cup_match", "cup"], ["cup_player", "cup"], ["cup", "id"]] as const) store.all(`DELETE FROM ${table} WHERE ${key} = ?`, id);
  dropTimer(store, "cup", id);
  forgetCups(store);
}

/** The time of the next step. */
function nextStep(cup: Cup, now: number) {
  const { set, state, starts, told, rest, round_at } = cup;
  if (state === "open") return told ? starts : starts - set.tell_before * MINUTE;
  if (set.kind === "score") return round_at ?? endOf(cup) + LATE;
  return rest ?? (set.ready_minutes && now < readyBy(cup, set) ? readyBy(cup, set) : roundEnd(cup, set));
}
const setNext = (store: Store, cup: Cup, now: number) => setTimer(store, "cup", cup.id, nextStep(cup, now));

const DAY_PART = 0.9; // Of the rows of a day, for the steps of tournaments: the rest is for scores.
/** What the day still has for steps. `room` is null in the clock of a test app, which plays all of it at once. */
const leftOf = (store: Store, room: Room | null, now: number) => (room ? room.rows * DAY_PART - store.today(now).rows_written : Infinity);
/** Whether a step has to wait for the next day by our clock. One that is too large for any day goes on when the day is still new, or it would wait for ever. */
function waits(store: Store, ref: string, rows: number, room: Room | null, now: number) {
  if (rows <= leftOf(store, room, now) || store.today(now).rows_written < room!.rows * (1 - DAY_PART)) return false;
  setTimer(store, "cup", ref, (Math.floor((now - store.offset) / DAY) + 1) * DAY + store.offset);
  return true;
}

/** Does what is due now for one edition, one step at a time, and sets the timer of the next. It can run twice without harm. */
function stepCup(store: Store, id: string, now: number, room: Room | null) {
  const cup = cupOf(store, id);
  if (!cup) return dropTimer(store, "cup", id);
  const { set, state } = cup;
  if (state === "done" || state === "cancelled") return payCup(store, cup, now, room);
  // An open round is looked at in any case: the time to be there is over once `nextStep` names the end.
  if (now < (state === "running" && set.kind !== "score" ? (cup.rest ?? 0) : nextStep(cup, now))) return setNext(store, cup, now);
  if (state === "open") {
    if (now >= cup.starts) return start(store, cup, now, room);
    tellAll(store, cup, "soon", () => ({ starts_at: iso(cup.starts) }), cup.starts, true, now);
    store.all("UPDATE cup SET told = 1 WHERE id = ?", id);
    return setNext(store, { ...cup, told: 1 }, now);
  }
  if (set.kind !== "score") return stepRound(store, cup, set, now, room);
  // After a full day the server can still send what was refused.
  if (now - nextStep(cup, now) > LATE && !cup.again) {
    const until = now + TOURNAMENTS.again * MINUTE;
    store.all("UPDATE cup SET again = 1, round_at = ? WHERE id = ?", until, id);
    return setTimer(store, "cup", id, until);
  }
  if (!cup.players) {
    dropCup(store, id);
    return planCups(store, now);
  }
  // The others were enough at the start, and who is deleted since then must not cost the winners their prize.
  if (isLate(cup) && cup.players < set.least) return end(store, cup, "cancelled", "too_few", now);
  end(store, cup, "done", null, now);
}

const matchesAt = (cup: Cup, round: number) => (cup.set.kind === "swiss" ? Math.floor(cup.players / 2) : round === 1 ? cup.players - 2 ** (roundsIn(cup) - 1) : 2 ** (roundsIn(cup) - round));
const rowsOfRooms = (cup: Cup, set: OfMatches, round: number) => matchesAt(cup, round) * set.best_of * ROOMS.booked_cup;

/** The rooms of rounds that never come, on the day whose rows the start took. One that began after midnight keeps them. */
function giveRoomsBack(store: Store, cup: Cup, now: number) {
  const { set, starts, booked } = cup;
  const day = (time: number) => Math.floor((time - store.offset) / DAY);
  if (set.kind === "score" || day(starts) !== day(now)) return;
  let rows = 0;
  for (let round = cup.round + 1; round <= booked; round++) rows += rowsOfRooms(cup, set, round);
  if (rows) store.book("rooms", -rows);
}

function start(store: Store, cup: Cup, now: number, room: Room | null) {
  const { set } = cup;
  if (!cup.players && !isLate(cup)) {
    dropCup(store, cup.id);
    return planCups(store, now);
  }
  if (set.kind !== "score" && now - cup.starts > TOURNAMENTS.too_late * MINUTE) return end(store, cup, "cancelled", "too_late", now);
  if (cup.players < set.least && !isLate(cup)) return end(store, cup, "cancelled", "too_few", now);
  if (set.kind === "score") {
    store.all("UPDATE cup SET state = 'running' WHERE id = ?", cup.id);
    return setNext(store, { ...cup, state: "running" }, now);
  }
  if (waits(store, cup.id, cup.players * 1.5 + 4, room, now)) return;
  if (set.room && room) {
    // Every round that can begin before midnight if each takes its whole time. Nobody starts in what the day can't hold.
    const midnight = (Math.floor((now - store.offset) / DAY) + 1) * DAY + store.offset;
    let [rows, booked] = [0, 0];
    for (let round = 1; round <= roundsIn(cup) && now + (round - 1) * (set.round_minutes + set.break_minutes) * MINUTE < midnight; round++) [rows, booked] = [rows + rowsOfRooms(cup, set, round), round];
    if (store.today(now).rows_written + rows > scoreLine(store, room, now, "server")) return end(store, cup, "cancelled", "day_full", now);
    store.book("rooms", rows);
    cup.booked = booked;
  }
  const setup = rulesOf(store);
  const value = (player: number, id: string) => (set.seed_by && known(setup, set.seed_by) ? (read(store, setup, set.seed_by, { player: { number: player, id }, offset: 0, at: now, now }) ?? -Infinity) : 0);
  const inOrder = store
    .all<{ player: number; id: string }>("SELECT player, external_id AS id FROM cup_player CROSS JOIN player ON number = player WHERE cup = ? AND out IS NULL", cup.id)
    .map(({ player, id }) => ({ player, value: value(player, id), lot: randomInt(2 ** 40) }))
    .sort((one, other) => (other.value === one.value ? one.lot - other.lot : other.value > one.value ? 1 : -1));
  inOrder.forEach(({ player }, i) => store.all("UPDATE cup_player SET seed = ? WHERE cup = ? AND player = ?", i + 1, cup.id, player));
  cup.state = "running";
  pairRound(store, cup, set, 1, now);
}

/** Pairs a round, and starts it at once. */
function pairRound(store: Store, cup: Cup, set: OfMatches, round: number, now: number) {
  const left = stillIn(store, cup.id);
  let pairs: [number | null, number | null][];
  if (set.kind === "swiss") {
    pairs = pairSwiss(placesOf(store, cup).map(({ player }) => player).filter((player) => left.has(player)), matchesOf(store, cup.id));
    if (!pairs.length) return end(store, cup, "done", null, now); // Everybody left.
  } else {
    const before = round === 1 ? [] : roundOf(store, { ...cup, round: round - 1 });
    const winner = (slot: number) => {
      const match = before[slot - 1]!;
      return match.won === 1 ? match.a : match.won === 2 ? match.b : null;
    };
    const seeds = new Map(entrantsOf(store, cup.id).map(({ player, seed }) => [seed, player]));
    const sides = (round === 1 ? seats(2 ** roundsIn(cup)).map((seed) => seeds.get(seed)) : before.map((_, i) => winner(i + 1))).map((player) => (player && left.has(player) ? player : null));
    pairs = Array.from({ length: sides.length / 2 }, (_, i) => [sides[i * 2]!, sides[i * 2 + 1]!]);
  }
  // Two empty sides give a match that nobody wins.
  const open = pairs.flatMap(([a, b], i) => {
    const won = a && b ? null : a ? 1 : b ? 2 : 0;
    store.all("INSERT INTO cup_match (cup, round, slot, a, b, won, how) VALUES (?, ?, ?, ?, ?, ?, ?)", cup.id, round, i + 1, a, b, won, won === null ? null : "bye");
    return a && b ? [{ match: nameOf({ round, slot: i + 1 }), a, b }] : [];
  });
  Object.assign(cup, { round, round_at: now, rest: open.length ? null : now, booked: Math.max(cup.booked, set.room ? round : 0) });
  store.all("UPDATE cup SET state = 'running', round = ?, round_at = ?, rest = ?, booked = ? WHERE id = ?", round, now, cup.rest, cup.booked, cup.id);
  setNext(store, cup, now);
  if (!open.length) return;
  const times = { starts_at: iso(now), ends_at: iso(roundEnd(cup, set)) };
  const ids = new Map(store.all<{ number: number; id: string }>("SELECT number, external_id AS id FROM cup_player CROSS JOIN player ON number = player WHERE cup = ?", cup.id).map(({ number, id }) => [number, id]));
  queue(store, "tournament.round", { ...factsOf(cup), round, ...times, matches: open.map(({ match, a, b }) => ({ match, a: { player: ids.get(a)! }, b: { player: ids.get(b)! } })) }, now);
  if (!hasTemplate(store, "tournament", "match")) return;
  for (const { match, a, b } of open)
    for (const [player, about] of [[a, b], [b, a]] as const) tell(store, { player, kind: "tournament", of: "match", key: cupKey(cup.id), data: { ...factsOf(cup), match, ...times }, ends: roundEnd(cup, set), loud: true, about }, now);
}

/** What the clock decides in a round, and what comes after it. */
function stepRound(store: Store, cup: Cup, set: OfMatches, now: number, room: Room | null) {
  if (cup.rest === null) {
    let open = roundOf(store, cup).filter(({ won }) => won === null);
    if (waits(store, cup.id, open.length + 3, room, now)) return;
    // The day stops games sooner than the server. Then nobody can say that they are there, so nobody loses for it.
    const shut = !!room && (room.stops.some(({ who }) => who !== "reads") || store.today(now).rows_written >= room.strangers);
    const missing = !shut && set.ready_minutes && now >= readyBy(cup, set) ? open.filter(({ here }) => here !== 3) : [];
    const over = now >= roundEnd(cup, set);
    // A day that was full refused what would have counted, so the round has its time once more.
    if (cup.again !== cup.round && ((missing.length && now - readyBy(cup, set) > LATE) || (over && open.length && now - roundEnd(cup, set) > LATE))) {
      store.all("UPDATE cup SET round_at = ?, again = round WHERE id = ?", now, cup.id);
      return setNext(store, { ...cup, round_at: now }, now);
    }
    const left = stillIn(store, cup.id);
    for (const match of open) if (!left.has(match.a!) || !left.has(match.b!)) decide(store, cup, match, left.has(match.a!) ? 1 : left.has(match.b!) ? 2 : 0, "gone");
    open = open.filter(({ a, b }) => left.has(a!) && left.has(b!));
    for (const match of missing) if (open.includes(match)) decide(store, cup, match, match.here, "no_show");
    open = open.filter((match) => !missing.includes(match));
    if (over && open.length) {
      const seeds = new Map(entrantsOf(store, cup.id).map(({ player, seed }) => [player, seed ?? Infinity]));
      for (const match of open) {
        const [a, b] = winsOf(match);
        const { here, games } = match;
        decide(store, cup, match, a !== b ? (a > b ? 1 : 2) : here === 1 || here === 2 ? here : !here && !games && !shut ? 0 : set.kind === "swiss" ? 3 : seeds.get(match.a!)! < seeds.get(match.b!)! ? 1 : 2, "time");
      }
    }
    settle(store, cup, now);
    return setNext(store, cup, now);
  }
  if (cup.round >= roundsIn(cup)) return end(store, cup, "done", null, now);
  const round = cup.round + 1;
  const rooms = room && set.room && round > cup.booked ? rowsOfRooms(cup, set, round) : 0;
  if (waits(store, cup.id, matchesAt(cup, round) + 4 + rooms, room, now)) return;
  if (rooms) store.book("rooms", rooms);
  pairRound(store, cup, set, round, now);
}

/** Whether a player took part: not when every match was a free win, a loss because they did not come or gave up, or one where they were not and no game was played. */
const tookPart = (matches: Match[], player: number) =>
  matches.some((match) => {
    const side = sideOf(match, player);
    return side && match.how !== "bye" && !(match.won !== side && (match.how === "no_show" || match.how === "forfeit")) && !(match.how === "time" && !match.games && !(match.here & side));
  });
/** Who gets what at the end, the best place first. All who share a place get its prize. */
function prizesOf(store: Store, cup: Cup) {
  const { prizes, kind } = cup.set;
  if (!prizes?.length) return [];
  const matches = kind === "score" ? [] : matchesOf(store, cup.id);
  const who = new Map(store.all<{ player: number; id: string; paid: number }>("SELECT player, external_id AS id, paid FROM cup_player CROSS JOIN player ON number = player WHERE cup = ? AND hidden_dev = 0", cup.id).map((one) => [one.player, one]));
  return placesOf(store, cup).flatMap(({ player, place }) => {
    const prize = place !== null && prizes.find(({ to }) => to >= place);
    const one = who.get(player);
    return prize && one && !one.paid && (kind === "score" || tookPart(matches, player)) ? [{ player, id: one.id, place: place!, gives: prize.gives }] : [];
  });
}
/** Whether the live app paid this while the copy was made that the edition came from. */
function wasPaid(store: Store, cup: Cup, player: number, gift: Gift) {
  if (cup.told !== 2) return false;
  const { currencies, items } = rulesOf(store);
  const id = ("item" in gift ? items : currencies).find(({ key }) => key === keyIn(gift))?.id;
  return id !== undefined && store.all(`SELECT 1 FROM ${"item" in gift ? "owned_log WHERE item" : "ledger WHERE rule"} = ? AND player = ? AND why = ? AND at >= ? AND amount > 0 LIMIT 1`, id, player, whyOf(cup), cup.ended).length > 0;
}

/** What of a prize still has to come. A bundle is unpacked first, because only what was in it has a line. */
const unpaid = (store: Store, cup: Cup, player: number, gives: Gift[]) => unpacked(rulesOf(store), gives).filter((gift) => !wasPaid(store, cup, player, gift));

/** The next piece of the prizes, or of the fees that go back. Each player is marked in the same change, so nobody is paid twice. The timer stays until nobody is left. */
function payCup(store: Store, cup: Cup, now: number, room: Room | null) {
  const { id, set, state } = cup;
  const fees = state === "cancelled" ? store.all<{ player: number; fee: number }>("SELECT player, fee FROM cup_player WHERE cup = ? AND paid = 0 AND fee > 0 ORDER BY joined, player", id) : [];
  const prizes = state === "done" ? prizesOf(store, cup) : [];
  const rows = [...fees.map(() => 4), ...prizes.map(({ gives }) => 1 + 3 * gives.length)];
  if (!rows.length) return dropTimer(store, "cup", id);
  if (waits(store, id, rows[0]!, room, now)) return;
  let left = leftOf(store, room, now);
  let count = 0;
  while (count < rows.length && count < TOURNAMENTS.piece && (!count || rows[count]! <= left)) left -= rows[count++]!;
  for (const { player, fee } of fees.slice(0, count)) {
    if (!set.fee || !wasPaid(store, cup, player, { ...set.fee })) refund(store, cup, player, fee, now);
    store.all("UPDATE cup_player SET paid = 1 WHERE cup = ? AND player = ?", id, player);
  }
  for (const { player, id: who, place, gives } of prizes.slice(0, count)) {
    giveAll(store, { number: player, id: who }, unpaid(store, cup, player, gives), whyOf(cup), now);
    store.all("UPDATE cup_player SET paid = 1 WHERE cup = ? AND player = ?", id, player);
    if (hasTemplate(store, "tournament", "ended")) tell(store, { player, kind: "tournament", of: "ended", key: cupKey(id), data: { ...factsOf(cup), place }, ends: now + TOLD, loud: false }, now);
  }
  if (count === rows.length) dropTimer(store, "cup", id);
  else setTimer(store, "cup", id, now);
}

/* ---- Opening. ---- */

/** The next start that has no edition yet and is ahead, or with `late` whose end is. Null when there is none. */
function nextStart(store: Store, one: Tournament, now: number) {
  const first = Date.parse(one.starts);
  const every = REPEATS[one.repeats] * MINUTE;
  const lasts = one.kind === "score" && one.late ? one.lasts_minutes * MINUTE : 0;
  const has = new Set(store.all<{ starts: number }>("SELECT starts FROM cup WHERE tournament = ? AND starts + ? > ?", one.id, lasts, now).map(({ starts }) => starts));
  if (one.repeats === "never") return first + lasts > now && !has.has(first) ? first : null;
  let at = first + Math.max(0, Math.floor((now - lasts - first) / every) + 1) * every;
  while (has.has(at)) at += every;
  return at;
}
const isReady = (one: Tournament) => !one.off && !!one.kind;
/** Sets the time at which each tournament opens its next edition. With two that are open or run there is none, and the end of one of them comes here again. */
export function planCups(store: Store, now: number) {
  for (const one of store.extras ? rulesOf(store).tournaments : []) {
    const at = isReady(one) && opened(store, one.id).length < TOURNAMENTS.open ? nextStart(store, one, now) : null;
    if (at === null) dropTimer(store, "cup", NEXT + one.id);
    else setTimer(store, "cup", NEXT + one.id, Math.max(now, at - one.sign_up_minutes * MINUTE));
  }
}
function openNext(store: Store, ref: string, now: number, room: Room | null) {
  const one = rulesOf(store).tournaments.find(({ id }) => NEXT + id === ref);
  const at = one && isReady(one) && opened(store, one.id).length < TOURNAMENTS.open ? nextStart(store, one, now) : null;
  if (!one || at === null) return dropTimer(store, "cup", ref);
  if (at - one.sign_up_minutes * MINUTE > now) return planCups(store, now);
  if (waits(store, ref, 7, room, now)) return;
  const { id: tournament, off: _, ...set } = one;
  const told = Number(!set.tell_before || at - set.tell_before * MINUTE <= now);
  const id = randomBytes(9).toString("base64url");
  store.all("INSERT INTO cup (id, tournament, starts, state, settings_json, told) VALUES (?, ?, ?, 'open', ?, ?)", id, tournament, at, JSON.stringify(set), told);
  forgetCups(store);
  setTimer(store, "cup", id, told ? at : at - set.tell_before * MINUTE);
  planCups(store, now);
}
/** Runs one timer of kind `cup`. */
export const runCup = (store: Store, ref: string, now: number, room: Room | null) => (ref.startsWith(NEXT) ? openNext : stepCup)(store, ref, now, room);
/** The first timer of a tournament, by the app's clock. */
export const firstCup = (store: Store) => store.all<{ ref: string; due: number }>("SELECT ref, due FROM timer WHERE kind = 'cup' ORDER BY due, ref LIMIT 1")[0];

/** After a save: an edition that nobody signed up for is made again with the settings of now. */
function renewCups(store: Store, now: number) {
  for (const one of rulesOf(store).tournaments) {
    const { id: _, off, ...set } = one;
    for (const { id, state, players, settings_json } of opened(store, one.id)) if (state === "open" && !players && (off || settings_json !== JSON.stringify(set))) dropCup(store, id);
  }
  planCups(store, now);
}

/* ---- Leaving, in every way. ---- */

type Named = Seat & { state: State; kind: Settings["kind"] };
const seatsOf = (store: Store, player: number) => store.all<Named>("SELECT cup_player.*, state, settings_json ->> '$.kind' AS kind FROM cup_player CROSS JOIN cup ON cup.id = cup_player.cup WHERE cup_player.player = ?", player);
/** Before the start the place is free again, and the fee goes back. After it the number of players stands. Says what went back. */
function leave(store: Store, cup: Cup, { player, fee }: Seat, how: "forfeit" | "gone", now: number) {
  if (cup.state === "open") {
    store.all("UPDATE cup_player SET out = 0, fee = 0 WHERE cup = ? AND player = ?", cup.id, player);
    store.all("UPDATE cup SET players = players - 1 WHERE id = ?", cup.id);
    return refund(store, cup, player, fee, now);
  }
  store.all("UPDATE cup_player SET out = ? WHERE cup = ? AND player = ?", cup.round || 1, cup.id, player);
  giveUp(store, cup, player, how);
  settle(store, cup, now);
  return 0;
}
/** The developer only keeps this player: they leave every edition, and what they paid comes back. By score they stay in with what they have, because nothing new counts for them anyway. */
export function restrictCups(store: Store, player: number, now: number): void {
  for (const seat of seatsOf(store, player)) {
    if (seat.out !== null || (seat.state !== "open" && seat.state !== "running")) continue;
    const cup = cupOf(store, seat.cup)!;
    if (cup.state === "running") {
      store.all("UPDATE cup_player SET fee = 0 WHERE cup = ? AND player = ? AND fee > 0", cup.id, player);
      refund(store, cup, player, seat.fee, now);
    }
    if (cup.state === "open" || cup.set.kind !== "score") leave(store, cup, seat, "gone", now);
  }
}
/** Takes a player out of the matches of an edition: a 0 stays, and the match that is open goes to the other one. */
function leaveMatches(store: Store, cup: Cup, player: number, now: number) {
  store.all(
    `UPDATE cup_match SET won = ifnull(won, iif(a = ?2, 2, 1)), how = iif(won IS NULL, 'gone', how), a = iif(a = ?2, 0, a), b = iif(b = ?2, 0, b) WHERE cup = ?1 AND (a = ?2 OR b = ?2)`,
    cup.id,
    player,
  );
  settle(store, cup, now);
}
/** The row of a player goes. By score the place is free also after the start, and also of one who left then. In matches the number stays, because the rounds come from it. */
const freePlace = (store: Store, { cup, out, state, kind }: Named) =>
  void ((state === "open" ? out === null : state === "running" && kind === "score" && out !== 0) && store.all("UPDATE cup SET players = players - 1 WHERE id = ?", cup));
/**
 * Whose place goes when two who are in one edition become one player. Whom the server took out stays out, or a second sign-in would bring them back.
 * Then the one who is still in stays, then the one with the better score or place, and else the player who stays.
 */
function losesPlace(store: Store, cup: Cup, mine: Named, theirs: Named) {
  if (mine.joins < 0) return theirs;
  if (theirs.joins < 0) return mine;
  if ((mine.out === null) !== (theirs.out === null)) return mine.out === null ? theirs : mine;
  if (cup.set.kind === "score") return (theirs.score ?? -Infinity) > (mine.score ?? -Infinity) ? mine : theirs;
  if (!cup.round) return theirs;
  const places = new Map(placesOf(store, cup).map(({ player, place }) => [player, place ?? Infinity]));
  return (places.get(theirs.player) ?? Infinity) < (places.get(mine.player) ?? Infinity) ? mine : theirs;
}
/** What a guest who becomes one with a player still had to get: the fee of what never started, or the prize of what is over. */
function payOwed(store: Store, cup: Cup, { player, fee, paid }: Seat, to: { number: number; id: string }, now: number) {
  if (paid) return;
  if (cup.state === "open" || cup.state === "cancelled") return void refund(store, cup, to.number, fee, now);
  const waiting = cup.state === "done" && store.all("SELECT 1 FROM timer WHERE kind = 'cup' AND ref = ?", cup.id).length > 0;
  const prize = waiting && prizesOf(store, cup).find((one) => one.player === player);
  if (prize) giveAll(store, to, unpaid(store, cup, player, prize.gives), whyOf(cup), now);
}

/* ---- The settings. ---- */

/** Why these tournaments can't be, with the whole setup as it will be. One that is off is only held to names that are there. */
function wrongCups(store: Store, sent: { tournaments?: unknown; boards?: unknown; ladders?: unknown; rooms?: unknown; items?: unknown; products?: unknown }, after: Whole): Refused | null {
  const board = (key: string, tournament: string): Refused | null => {
    const plain = plainBoard(after, key);
    if (plain) return { ...plain, tournament };
    const one = after.boards.find((one) => one.key === key)!;
    const because = one.unchecked ? "unchecked" : windowOf(one) ? "window" : null;
    return because && { refused: "wrong_board", tournament, board: key, because };
  };
  const boards = sent.boards ?? sent.ladders; // A ladder takes a board for itself.
  for (const one of after.tournaments) {
    if (!one.kind || (!sent.tournaments && !boards && !sent.rooms)) continue;
    const wrong = (sent.tournaments || boards) && !one.off && one.kind === "score" ? board(one.board, one.key) : null;
    if (wrong) return wrong;
    const tournament = one.key;
    const room = (sent.tournaments || sent.rooms) && !one.off && one.kind !== "score" && one.room ? roomKindFor(after, one.room) : null;
    if (room) return { ...room, tournament };
    if (!sent.tournaments) continue;
    const names = [...(one.when ? sidesOf(one.when) : []), ...("seed_by" in one && one.seed_by ? [one.seed_by] : [])].filter((name) => typeof name === "string");
    const name = names.find((name) => !known(after, name)) ?? ("seed_by" in one && one.seed_by && notOfPlayer(after, one.seed_by) ? one.seed_by : undefined);
    if (name !== undefined) return { refused: "unknown_name", tournament, name };
    const gives = namesIn(one.prizes.flatMap(({ gives }) => gives));
    if (one.kind === "score" && one.off && after.boards.every(({ key }) => key !== one.board)) return { refused: "wrong_board", tournament, board: one.board, because: "missing" };
    if ([...gives.currencies, ...(one.fee ? [one.fee.currency] : [])].some((key) => after.currencies.every((currency) => currency.key !== key))) return { refused: "unknown_currency", tournament };
    if (gives.items.some((key) => after.items.every((item) => item.key !== key))) return { refused: "unknown_item", tournament };
    if (one.off) continue;
    if (one.fee && after.currencies.find(({ key }) => key === one.fee!.currency)!.off) return { refused: "unknown_currency", tournament };
    if (one.fee && canBeBought(after, one.fee.currency)) return { refused: "fee_bought", tournament, currency: one.fee.currency };
    if (gives.goals.some((key) => !goalOf(after, key))) return { refused: "unknown_goal", tournament };
  }
  if (!boards && !sent.rooms && !sent.items && !sent.products) return null;
  // What is open or runs keeps its board, its rooms and its fee, also when the tournament is off or has others since.
  for (const { settings_json } of store.all<{ settings_json: string }>("SELECT settings_json FROM cup WHERE state IN ('open', 'running')")) {
    const set = JSON.parse(settings_json) as Settings;
    const wrong = boards && set.kind === "score" ? board(set.board, set.key) : null;
    if (wrong) return wrong;
    // A kind can be turned off meanwhile, but it can't let the players decide.
    const room = sent.rooms && set.kind !== "score" && set.room ? roomKindFor({ rooms: after.rooms.map((one) => ({ ...one, off: false })) }, set.room) : null;
    if (room) return { ...room, tournament: set.key };
    if (set.fee && canBeBought(after, set.fee.currency)) return { refused: "fee_bought", tournament: set.key, currency: set.fee.currency };
  }
  return null;
}

const n = (value: number) => value.toLocaleString("en-US");
const span = (minutes: number) => {
  const [size, unit] = minutes && minutes % 1440 === 0 ? [1440, "day"] : minutes && minutes % 60 === 0 ? [60, "hour"] : [1, "minute"];
  return `${n(minutes / size)} ${unit}${minutes === size ? "" : "s"}`;
};
const at = (time: string) => time.slice(0, 16).replace("T", " ");
const FREE = PRODUCTS.rows_written.free;
/** The most rows that prizes of one end can write: with equal scores all share the first place. */
const rowsOfPrizes = ({ most, prizes }: Settings) => most * Math.max(0, ...prizes.map(({ gives }) => 1 + 3 * gives.length));
/** What a tournament does, for the answer of a save and the page. */
export function cupInWords(one: Settings, after: Pick<Rules, "rooms">): string {
  if (one.off) return "Off: it opens no new sign-up. One that is open or runs goes on.";
  if (!("kind" in one)) return `A tournament, \`${(one as Settings).key}\`.`;
  const rounds = one.kind === "swiss" ? (one.rounds ?? roundsFor(one.most)) : roundsFor(one.most);
  const rooms = one.kind !== "score" && one.room ? (one.kind === "swiss" ? rounds * Math.floor(one.most / 2) : one.most - 1) * one.best_of * ROOMS.booked_cup : 0;
  return [
    one.kind === "score" ? `Everybody plays in the same ${span(one.lasts_minutes)}, and the ${one.counts === "best" ? "best score" : "sum of all scores"} on \`${one.board}\` wins.` : one.kind === "knockout" ? "A bracket. Lose a match and you're out." : `Rounds against somebody with about as many points, ${rounds === 1 ? "1 round" : `up to ${rounds} rounds`}.`,
    `It starts ${one.repeats === "never" ? `once, at ${at(one.starts)} UTC` : `every ${one.repeats}, first at ${at(one.starts)} UTC`}.`,
    `${one.from === "server" ? "Your server signs players up" : "Players who signed in can sign up in the game, and your server can sign them up too"}${one.sign_up_minutes ? `, from ${span(one.sign_up_minutes)} before the start` : ""}${one.kind === "score" && one.late ? " until the end" : ""}.`,
    `It needs ${n(one.least)} players and has room for ${n(one.most)}.`,
    ...(one.when ? ["Only players who meet the condition can enter."] : []),
    one.fee ? `Entering costs ${n(one.fee.amount)} \`${one.fee.currency}\`. Players get the fee back if they leave before the start or the tournament is canceled.` : "Entering is free.",
    ...(one.kind === "score"
      ? []
      : [
          `A match is best of ${one.best_of}, and a round takes up to ${span(one.round_minutes)}${one.break_minutes ? `, with a break of ${span(one.break_minutes)} after it` : ". Without a break no result can be corrected"}.`,
          one.ready_minutes ? `Players who don't check in within ${span(one.ready_minutes)} lose the match.` : "",
          one.room ? `Each game is played in a room of \`${one.room}\`, and your server decides it.` : "Your server sends the result of each game.",
        ]),
    one.prizes.length ? `Prizes: ${one.prizes.map(({ to, gives }) => `up to place ${n(to)}, ${giftsInWords(gives)}`).join("; ")}. All who share a place get its prize.` : "There are no prizes.",
    one.public ? "Anyone with your public key can read the players and results." : "Only your server and the players in it can read about it.",
    ...(rowsOfPrizes(one) > FREE / 5 ? [`Its prizes can write ${n(rowsOfPrizes(one))} rows at one end. Cloudflare's free plan has ${n(FREE)} a day for your whole copy, and what doesn't fit is paid on the next day.`] : []),
    ...(rooms > FREE / 5 ? [`With all places taken its rooms write about ${n(rooms)} rows, and Cloudflare's free plan has ${n(FREE)} a day for your whole copy. If a day can't hold them, it is cancelled and the fees go back. Use longer rounds, fewer players or no rooms.`] : []),
  ].filter(Boolean).join(" ");
}

/* ---- The calls. ---- */

/** Whether a game may know of this tournament. */
const forGames = ({ public: open, from }: Settings) => open || from === "signed_in";
/** Who reads: the developer's server, or a game with the public key. `me` is from a player token. */
export type CupReader = { server: true } | { server: false; me: Pass | null };
/** Our number of the player of a token, null without one, or why it opens nothing. */
function readerNumber(store: Store, reader: CupReader): number | null | Refusal {
  if (reader.server || !reader.me) return null;
  const { player, ended } = reader.me;
  return (endedOf(store, player) === ended ? numberOf(store, player) : undefined) ?? { refused: "bad_player_token" };
}

function lineOf(cup: Cup) {
  const { id, state, starts, players, set, ended, why, round_at, round } = cup;
  // How long it takes at most: it is known when it runs.
  const last = set.kind === "score" ? endOf(cup) : round ? roundEnd(cup, set) + (set.break_minutes + (roundsIn(cup) - round) * (set.round_minutes + set.break_minutes)) * MINUTE : null;
  const ends = state === "done" || state === "cancelled" ? ended : last && Math.max(last, set.kind === "score" ? 0 : round_at!);
  return { id, state, starts_at: iso(starts), ends_at: ends === null ? null : iso(ends), sign_up_from: iso(signUpFrom(cup)), players, most: set.most, ...(why && { why }) };
}
const factsFor = (store: Store, one: Settings) => ({ tournament: one.key, title: one.title, ...looksOf(store.origin, "tournament", { ...one, icon: one.icon ?? DEFAULT_ICONS.tournament }), kind: one.kind });

const [KEPT, MOST_KEPT] = [10_000, 20];
/** Works out what all games get once in some seconds, as at the edge: a player with a token asks past the edge, and a large bracket is many rows to read. What is different for each player never goes in here. */
function kept<Said>(store: Store, name: string, make: () => Said): Said {
  const pages = (store.cupPages ??= new Map());
  const had = pages.get(name);
  if (had && Date.now() - had.at < KEPT) return had.said as Said;
  if (pages.size >= MOST_KEPT) pages.clear();
  const said = make();
  pages.set(name, { at: Date.now(), said });
  return said;
}

/** Each tournament with its editions: those that are open or run, and the last ones that ended. */
export function listCups(store: Store, reader: CupReader) {
  const me = readerNumber(store, reader);
  if (me !== null && typeof me === "object") return no(store, me);
  const make = () =>
    (store.extras ? rulesOf(store).tournaments : [])
      .filter((one) => reader.server || (!one.off && forGames(one)))
      .map((one) => {
        const past = store.all<Row>(`SELECT ${COLUMNS} FROM cup WHERE tournament = ? AND ended IS NOT NULL ORDER BY ended DESC, starts DESC LIMIT ?`, one.id, TOURNAMENTS.past).map(readCup);
        return { ...factsFor(store, one), off: one.off, editions: [...opened(store, one.id), ...past].filter(({ set }) => reader.server || forGames(set)).map(lineOf) };
      });
  const list = reader.server ? make() : kept(store, "list", make);
  if (me === null) return { tournaments: list };
  const mine = new Set(store.all<{ cup: string }>("SELECT cup FROM cup_player WHERE player = ? AND ifnull(out, 1) > 0", me).map(({ cup }) => cup));
  return { tournaments: list.map((one) => ({ ...one, editions: one.editions.map((cup) => ({ ...cup, ...(mine.has(cup.id) && { mine: true as const }) })) })) };
}

/** Whether players can sign up or play in one now, also when its tournament is off. */
export const cupsGoOn = (store: Store) => store.all("SELECT 1 FROM cup WHERE state IN ('open', 'running') LIMIT 1").length > 0;

/** How many there are, for an agent. Never who. `cancelled` has the reasons of the last 90 days. */
export function cupCounts(store: Store) {
  const rows = store.all<{ state: State; why: Why | null; editions: number; players: number }>("SELECT state, why, count(*) AS editions, sum(players) AS players FROM cup GROUP BY state, why");
  const of = (state: State) => rows.filter((row) => row.state === state).reduce((sum, row) => ({ editions: sum.editions + row.editions, players: sum.players + row.players }), { editions: 0, players: 0 });
  return { open: of("open"), running: of("running"), done: of("done").editions, cancelled: Object.fromEntries(rows.flatMap(({ state, why, editions }) => (state === "cancelled" ? [[why!, editions]] : []))) };
}
/** The tournaments of one player, for the page of the developer. */
export const cupsOf = (store: Store, id: string) => {
  const player = numberOf(store, id);
  return player === undefined ? no(store, { refused: "no_player" }) : { tournaments: copyOf(store, player) };
};

/** The rooms of one match, the first game first, for the page of the developer. A room leaves this list 7 days after it ended. */
export function roomsOfCup(store: Store, id: string, name: string): Refusal | CupRooms {
  const cup = cupOf(store, id);
  if (!cup) return no(store, { refused: "unknown_tournament" });
  const match = matchFor(store, cup, name);
  if (!match) return no(store, { refused: "unknown_match" });
  const kind = cup.set.kind === "score" ? null : cup.set.room;
  if (!kind) return { kind, rooms: [] };
  const ref = `${CUP}${id}:${nameOf(match)}:`;
  const rows = store.all<{ room: string; state: RoomState; made: number; ref: string }>("SELECT DISTINCT id AS room, state, made, ref FROM room_seat CROSS JOIN room ON id = room WHERE player IN (?, ?) AND substr(ref, 1, ?) = ? AND ends > ? ORDER BY made", match.a, match.b, ref.length, ref, Date.now());
  return { kind, rooms: rows.map(({ room, state, made, ref: of }) => ({ room, state, game: Number(of.slice(ref.length)), made_at: iso(made) })) };
}

type Shown = NameRow & { number: number; id: string; hidden: number };
type Asked = { from: number; round?: number };
/** One edition. `from`: the first line of the list of players, and it has 100. `round`: a round of Swiss, else the one that is on. */
export function readCupPage(store: Store, id: string, asked: Asked, reader: CupReader) {
  const me = readerNumber(store, reader);
  if (me !== null && typeof me === "object") return no(store, me);
  const cup = cupOf(store, id);
  if (!cup || !(reader.server || forGames(cup.set))) return no(store, { refused: "unknown_tournament" });
  if (reader.server) return cutTo(cup, asked, pageOf(store, cup, true));
  // With where it stands in the name, so that nobody reads the round before. Never with what was asked for, or each number would read all players again.
  const { state, round, round_at, rest, again } = cup;
  const whole = kept(store, [id, state, round, round_at, rest, again].join(), () => pageOf(store, cup, false));
  const page = cutTo(cup, asked, whole);
  return me === null ? page : { ...page, me: mineIn(store, cup, me, whole.places, whole.matches) };
}
/** The part of an edition that somebody asked for. */
const cutTo = ({ set, round: now }: Cup, { from, round = now }: Asked, { page, lines, shown }: ReturnType<typeof pageOf>) => ({
  ...page,
  ...(lines && { players_list: lines.slice(from - 1, from - 1 + TOURNAMENTS.page), next: lines.length >= from + TOURNAMENTS.page ? from + TOURNAMENTS.page : null }),
  ...(shown && { matches: set.kind === "knockout" ? shown : shown.filter((match) => match.round === round) }),
});
/** What only the player of a token gets, as it is now. `places` and `matches` can be some seconds old. */
function mineIn(store: Store, cup: Cup, me: number, places: Placed[], matches: Match[]) {
  const { set } = cup;
  const seat = seatOf(store, cup.id, me);
  if (!seat || seat.out === 0) return { in: false as const };
  const placed = places.find(({ player }) => player === me);
  const order = orderOf(store, cup);
  const now = set.kind === "score" ? undefined : store.all<Match>(`SELECT ${MATCH} FROM cup_match WHERE cup = ? AND round = ? AND (a = ? OR b = ?)`, cup.id, cup.round, me, me)[0];
  const open = cup.state === "running" && now?.won === null ? now : undefined;
  const last = now && now.won !== null ? now : matches.filter((one) => one.round < cup.round && sideOf(one, me)).at(-1);
  const side = open ? sideOf(open, me) : 0;
  const [other] = open ? store.all<NameRow>("SELECT number, handle, name, name_tag, name_late FROM player WHERE number = ?", side === 1 ? open.b! : open.a!) : [];
  return {
    in: seat.out === null, place: placed?.place ?? null, ...(order ? { score: seat.score === null ? null : stored(order, seat.score) } : set.kind === "swiss" ? { points: placed?.points ?? 0 } : {}), out: seat.out,
    ...(open && other && set.kind !== "score" && {
      match: {
        match: nameOf(open), opponent: { handle: other.handle, label: named(other, allNumbered(store, [other])).label }, here: !!(open.here & side), opponent_here: !!(open.here & (3 - side)),
        starts_at: iso(cup.round_at!), here_by: iso(readyBy(cup, set)), ends_at: iso(roundEnd(cup, set)), ...(set.room && { room: set.room }),
      },
    }),
    // Without this, a player in a tournament that is not public would not hear how a match ended.
    ...(last && { last: { match: nameOf(last), winner: winnerFor(last, me), how: last.how } }),
  };
}
const winnerFor = (match: Match, player: number) => (match.won === null ? null : match.won === sideOf(match, player) ? "you" : match.won === 3 ? "draw" : match.won ? "opponent" : "nobody");
/** All of an edition, for `cutTo`. */
function pageOf(store: Store, cup: Cup, server: boolean) {
  const { id, set, state } = cup;
  const all = new Map(store.all<Shown & { out: number | null; seed: number | null; score: number | null }>("SELECT number, external_id AS id, handle, name, name_tag, name_late, hidden, out, seed, score FROM cup_player CROSS JOIN player ON number = player WHERE cup = ? AND ifnull(out, 1) > 0", id).map((one) => [one.number, one]));
  const numbered = allNumbered(store, [...all.values()]);
  const order = orderOf(store, cup);
  const places = placesOf(store, cup);
  const result = ({ player, points }: Placed) => {
    const { score } = all.get(player)!;
    return order ? { score: score === null ? null : stored(order, score) } : set.kind === "swiss" ? { points: points ?? 0 } : {};
  };
  const line = (placed: Placed) => {
    const one = all.get(placed.player)!;
    return { place: placed.place, ...(server && { player: one.id, ...(one.hidden && { hidden: true as const }) }), handle: one.handle, ...named(one, numbered), ...(one.seed !== null && { seed: one.seed }), ...result(placed), ...(one.out !== null && { out: one.out }) };
  };
  const person = (number: number | null) => {
    if (number === null) return null;
    const one = all.get(number);
    if (!one) return { deleted: true as const };
    if (!server && one.hidden) return { hidden: true as const };
    return { ...(server && { player: one.id }), handle: one.handle, label: named(one, numbered).label, seed: one.seed };
  };
  const matches = set.kind === "score" ? [] : matchesOf(store, id);
  const winner = ({ won }: Match) => (won === null ? null : (["nobody", "a", "b", "draw"] as const)[won]!);
  const shownMatch = (match: Match) => ({
    match: nameOf(match), round: match.round, a: person(match.a), b: person(match.b), wins: [...winsOf(match)], winner: winner(match), how: match.how,
    ...(set.kind !== "score" && match.round === cup.round && state === "running" && { starts_at: iso(cup.round_at!), ends_at: iso(roundEnd(cup, set)) }),
  });
  const open = server || set.public;
  const listed = places.filter(({ player }) => server || !all.get(player)!.hidden);
  const step = state === "open" ? cup.starts : state === "running" ? store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'cup' AND ref = ?", id)[0]?.due : undefined;
  const page = {
    ...factsFor(store, set), ...lineOf(cup), fee: set.fee, prizes: set.prizes, least: set.least,
    ...(set.kind !== "score" && { best_of: set.best_of, round: cup.round, rounds: state === "open" ? null : roundsIn(cup) }),
    next_at: step === undefined ? null : iso(step),
  };
  return { page, lines: open && listed.map(line), shown: open && set.kind !== "score" && matches.map(shownMatch), places, matches };
}

/** Signs a player up. The same again says so, and costs nothing. */
export function joinCup(store: Store, who: Caller, id: string, budget: Room, now: number): Refusal | { in: true; already: boolean; players: number; balance?: number } {
  const byGame = "holder" in who;
  const cup = cupOf(store, id);
  if (!cup || (byGame && !forGames(cup.set))) return no(store, { refused: "unknown_tournament" });
  const { set, state, starts } = cup;
  const may = byGame && mayGame(store, set.from, who.holder);
  if (may) return may;
  const player = callerNumber(store, who);
  if (player === undefined) return no(store, { refused: byGame ? "bad_player_secret" : "no_player" });
  const setup = rulesOf(store);
  const currency = set.fee && setup.currencies.find(({ key }) => key === set.fee!.currency);
  const seat = seatOf(store, id, player);
  const says = (already: boolean, players: number) => ({ in: true as const, already, players, ...(currency && { balance: balanceOf(store, player, currency.id) }) });
  if (seat?.out === null) return says(true, cup.players);
  if (state === "done" || state === "cancelled") return no(store, { refused: "tournament_over" });
  if (now >= (isLate(cup) ? endOf(cup) : starts)) return no(store, { refused: "entry_closed", sign_up_from: iso(signUpFrom(cup)), starts_at: iso(starts) });
  const joins = seat?.joins ?? 0;
  if (byGame && joins < 0) return no(store, { refused: "cannot_join" });
  if (Math.abs(joins) >= TOURNAMENTS.joins) return no(store, { refused: "left_too_often" });
  // Who left after the start still has their place in the number of players.
  const back = !!seat?.out;
  if (!back && cup.players >= set.most) return no(store, { refused: "tournament_full" });
  const [{ external_id }] = store.all<{ external_id: string }>("SELECT external_id FROM player WHERE number = ?", player) as [{ external_id: string }];
  if (isRestricted(store, external_id)) return no(store, { refused: "player_restricted" });
  const meets = !set.when || holds(set.when, (side) => (typeof side === "number" ? side : known(setup, side) ? read(store, setup, side, { player: { number: player, id: external_id }, offset: 0, at: now, now }) : 0));
  if (hiddenFromAll(store, player) || !meets) return no(store, { refused: "cannot_join" });
  if (set.fee && (!currency || currency.off)) return no(store, { refused: "unknown_currency", name: set.fee.currency });
  if (set.fee && currency && balanceOf(store, player, currency.id) < set.fee.amount) return no(store, { refused: "not_enough" });
  return partCall(store, budget, "cups", byGame ? "player" : "server", now, () => {
    if (!byGame) countCall(store, { call: "tournament", player: external_id }, now); // As with items: only a call of the server is an event.
    const fee = set.fee && currency ? -award(store, { number: player, id: external_id }, currency, -set.fee.amount, whyOf(cup), now).added : 0;
    store.all(
      "INSERT INTO cup_player (cup, player, joined, fee) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET joined = excluded.joined, joins = abs(joins) + 1, fee = fee + excluded.fee, score = NULL, out = NULL",
      id, player, now, fee,
    );
    if (!back) store.all("UPDATE cup SET players = players + 1 WHERE id = ?", id);
    playedToday(store, player);
    return says(false, cup.players + Number(!back));
  });
}

/**
 * A player leaves. No share and no budget stops it. Whom the server or a person takes out can't come back by themself, and has no score any more, so the others move up.
 * That also works for one who left a tournament by score and kept their place.
 */
export function leaveCup(store: Store, who: Caller, id: string, now: number): Refusal | { in: false; given_back: number } {
  const byGame = "holder" in who;
  const cup = cupOf(store, id);
  if (!cup || (byGame && !forGames(cup.set))) return no(store, { refused: "unknown_tournament" });
  const player = callerNumber(store, who);
  if (player === undefined) return no(store, { refused: byGame ? "bad_player_secret" : "no_player" });
  const seat = seatOf(store, id, player);
  const keeps = cup.set.kind === "score" && cup.state === "running" && seat?.score != null;
  if (!seat || (seat.out !== null && (byGame || !keeps))) return no(store, { refused: "not_in_tournament" });
  if (cup.state === "done" || cup.state === "cancelled") return no(store, { refused: "tournament_over" });
  return store.change(now, () => {
    const given_back = leave(store, cup, seat, "forfeit", now);
    if (!byGame) store.all("UPDATE cup_player SET joins = -abs(joins), score = NULL WHERE cup = ? AND player = ?", id, player);
    return { in: false as const, given_back };
  }, byGame ? "open_cups" : "cups");
}

const winnerIn = (store: Store, { a, b, won }: Match) => {
  const number = won === 1 ? a : won === 2 ? b : null;
  return number ? (store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", number)[0]?.id ?? null) : null;
};
/** The match of a call, or why it can't change. `player`: who has to be in it. */
function openMatch(store: Store, cup: Cup, name: string): Match | Refusal {
  if (cup.state === "done" || cup.state === "cancelled") return { refused: "tournament_over" };
  return matchFor(store, cup, name) ?? { refused: "unknown_match" };
}

/** A player says that they are there. */
export function readyCup(store: Store, who: Holder, id: string, name: string, budget: Room, now: number): Refusal | { here: true; opponent_here: boolean } {
  const cup = cupOf(store, id);
  if (!cup || !forGames(cup.set)) return no(store, { refused: "unknown_tournament" });
  const player = callerNumber(store, { holder: who });
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const match = openMatch(store, cup, name);
  if ("refused" in match) return no(store, match);
  const side = sideOf(match, player);
  if (!side) return no(store, { refused: "not_your_match" });
  if (match.won !== null) return no(store, { refused: "match_over" });
  const says = { here: true as const, opponent_here: !!(match.here & (3 - side)) };
  if (match.here & side) return says;
  return overBudget(store, budget, now, true) ?? store.change(now, () => (markHere(store, cup, match, side), says), "open_cups");
}

/** One game, who gives up, or who is there, with our numbers. `byRoom`: a game that decided nothing is no refusal, because the room is over in any case. */
function take(store: Store, cup: Cup, match: Match, said: MatchResult, byRoom: boolean, now: number): Refusal | { duplicate: boolean } {
  const set = cup.set as OfMatches;
  const over = (): Refusal => ({ refused: "match_over", ...(!byRoom && { winner: winnerIn(store, match) }) });
  if ("game" in said) {
    const side = said.winner === null ? 0 : sideOf(match, said.winner);
    if (said.winner !== null && !side) return { refused: "not_your_match" };
    const letter = "dab"[side]!;
    const before = match.games[said.game - 1];
    if (before === letter) return { duplicate: true };
    if (match.won !== null) return over();
    if (before || said.game !== match.games.length + 1) return { refused: "wrong_game", game: match.games.length + 1 };
    const draw = !side && set.kind === "swiss" && set.best_of === 1;
    if (!side && !draw) return byRoom ? { duplicate: false } : { refused: "no_draw" };
    match.games += letter;
    for (const player of [match.a, match.b]) if (player) playedToday(store, player);
    const won = draw ? 3 : winsOf(match)[side - 1]! > set.best_of / 2 ? side : null;
    store.all("UPDATE cup_match SET games = ?, here = 3, won = ?, how = ? WHERE cup = ? AND round = ? AND slot = ?", match.games, won, won === null ? null : "played", cup.id, match.round, match.slot);
  } else {
    const players = "forfeit" in said ? [said.forfeit] : said.here;
    if (players.some((player) => !sideOf(match, player))) return { refused: "not_your_match" };
    if ("forfeit" in said && match.how === "forfeit" && match.won === 3 - sideOf(match, said.forfeit)) return { duplicate: true };
    if (match.won !== null) return over();
    if ("forfeit" in said) decide(store, cup, match, 3 - sideOf(match, said.forfeit), "forfeit");
    else {
      const sides = players.reduce((sum, player) => sum | sideOf(match, player), 0);
      if ((match.here | sides) === match.here) return { duplicate: true };
      markHere(store, cup, match, sides);
    }
  }
  settle(store, cup, now);
  return { duplicate: false };
}
/** A person corrects who won, until the break after the round is over. */
function fix(store: Store, cup: Cup, match: Match, player: number, now: number): Refusal | { duplicate: boolean } {
  const side = sideOf(match, player);
  if (!side) return { refused: "not_your_match" };
  if (match.round !== cup.round || (cup.rest !== null && now >= cup.rest)) return { refused: "too_late_to_fix" };
  if (match.won === side) return { duplicate: true };
  decide(store, cup, match, side, "fixed");
  settle(store, cup, now);
  return { duplicate: false };
}

/** What the developer's server says of a match, or a person on our page. */
export function resultOfMatch(store: Store, id: string, name: string, said: CupResult, budget: Room, now: number) {
  const cup = cupOf(store, id);
  if (!cup) return no(store, { refused: "unknown_tournament" });
  const match = openMatch(store, cup, name);
  if ("refused" in match) return no(store, match);
  if ("game" in said && cup.set.kind !== "score" && cup.set.room) return no(store, { refused: "result_by_room" });
  const ids = "game" in said ? (said.winner === null ? [] : [said.winner]) : "here" in said ? said.here : ["forfeit" in said ? said.forfeit : said.fix];
  const numbers = ids.map((player) => numberOf(store, player));
  if (numbers.some((number) => number === undefined)) return no(store, { refused: "no_player" });
  const [player] = numbers as number[];
  const over = overBudget(store, budget, now);
  if (over) return over;
  return store.change(now, () => {
    const did = "fix" in said ? fix(store, cup, match, player!, now) : take(store, cup, match, "game" in said ? { game: said.game, winner: player ?? null } : "here" in said ? { here: numbers as number[] } : { forfeit: player! }, false, now);
    if ("refused" in did) return no(store, did);
    const is = matchFor(store, cup, name)!;
    return { duplicate: did.duplicate, match: name, wins: [...winsOf(is)], winner: is.won === 3 ? "draw" as const : is.won === 0 ? "nobody" as const : winnerIn(store, is) === null ? null : (["a", "b"] as const)[is.won! - 1]!, how: is.how };
  }, "cups");
}

/** A person or the server stops an edition. Says how many get their fee back: the alarm pays them. */
export function stopCup(store: Store, id: string, now: number): Refusal | { state: "cancelled"; given_back: number } {
  const cup = cupOf(store, id);
  if (!cup) return no(store, { refused: "unknown_tournament" });
  if (cup.state === "done") return no(store, { refused: "tournament_over" });
  if (cup.state !== "cancelled")
    store.change(now, () => {
      giveRoomsBack(store, cup, now);
      end(store, cup, "cancelled", "stopped", now);
    }, "cups");
  return { state: "cancelled", given_back: store.all<{ n: number }>("SELECT count(*) AS n FROM cup_player WHERE cup = ? AND fee > 0", id)[0]!.n };
}

/* ---- For rooms. ---- */

const PART_OFF: Refusal = { refused: "part_off", part: "cups" };
/** The edition and the match of `<edition>:<match>`. */
function refOf(store: Store, ref: string): { cup: Cup; match: Match } | Refusal {
  if (!store.extras || !rulesOf(store).tournaments.length) return PART_OFF;
  const [id, name] = ref.split(":") as [string, string];
  const cup = cupOf(store, id);
  if (!cup) return { refused: "unknown_tournament" };
  const match = openMatch(store, cup, name);
  return "refused" in match ? match : { cup, match };
}
/** What a room needs to know of a match. It marks the player as there, so call it only inside a change. `ref` is `<edition>:<match>`. */
export function roomOfMatch(store: Store, ref: string, player: number): RoomOfMatch | Refusal {
  const found = refOf(store, ref);
  if ("refused" in found) return found;
  const { cup, match } = found;
  const side = sideOf(match, player);
  if (!side) return { refused: "not_your_match" };
  if (match.won !== null) return { refused: "match_over" };
  if (cup.set.kind === "score" || !cup.set.room) return { refused: "no_room" };
  markHere(store, cup, match, side);
  return { type: cup.set.room, players: [match.a!, match.b!], best_of: cup.set.best_of, game: match.games.length + 1, starts_at: cup.round_at!, here_by: readyBy(cup, cup.set), ends_at: roundEnd(cup, cup.set) };
}
/** A room ended before its game began, with only this player in it. The other one can have said that they come, but was not there. Call it only inside a change. */
export function waitedAlone(store: Store, ref: string, player: number) {
  const found = refOf(store, ref);
  if ("refused" in found || found.match.won !== null) return;
  const { cup, match } = found;
  const side = sideOf(match, player);
  if (side) store.all("UPDATE cup_match SET here = ? WHERE cup = ? AND round = ? AND slot = ?", side, cup.id, match.round, match.slot);
}
/** Writes down how a game of a match ended, inside the change of the room. A tie that decides nothing is no refusal: `over` is false, and `next_game` is the same one. */
export function matchResult(store: Store, ref: string, result: MatchResult, now: number): { duplicate: boolean; over: boolean; next_game: number | null } | Refusal {
  const found = refOf(store, ref);
  if ("refused" in found) return found;
  const said = take(store, found.cup, found.match, result, true, now);
  if ("refused" in said) return said;
  const { won, games } = matchFor(store, found.cup, nameOf(found.match))!;
  return { duplicate: said.duplicate, over: won !== null, next_game: won === null ? games.length + 1 : null };
}

/* ---- The life of the data. ---- */

/** What a player did in each tournament. Of the others only the public handle. */
const copyOf = (store: Store, player: number) =>
  seatsOf(store, player).map((seat) => {
    const cup = cupOf(store, seat.cup)!;
    const order = orderOf(store, cup);
    const placed = seat.out === 0 ? undefined : placesOf(store, cup).find((one) => one.player === player);
    const handleOf = (number: number | null) => (number ? (store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", number)[0]?.handle ?? null) : null);
    return {
      id: cup.id, tournament: cup.set.key, title: cup.set.title, starts_at: iso(cup.starts), state: cup.state, signed_up_at: iso(seat.joined), sign_ups: Math.abs(seat.joins), ...(seat.joins < 0 && { taken_out: true as const }), seed: seat.seed,
      ...(order && { score: seat.score === null ? null : stored(order, seat.score) }), ...(placed?.points !== undefined && { points: placed.points }), place: placed?.place ?? null, out: seat.out, fee: seat.fee, paid: !!seat.paid,
      matches: matchesOf(store, cup.id).filter((match) => sideOf(match, player)).map((match) => {
        const mine = sideOf(match, player);
        const wins = winsOf(match);
        return { match: nameOf(match), opponent: handleOf(mine === 1 ? match.b : match.a), wins: mine === 1 ? [...wins] : [wins[1], wins[0]], winner: winnerFor(match, player), here: !!(match.here & mine), how: match.how };
      }),
    };
  });

const time = z.iso.datetime({ offset: true }).transform((text) => Date.parse(text));
const whole = z.int();
const idIn = z.string().min(1).max(200);
const side = z.union([idIn, z.literal(0), z.null()]);
/** `pays`: something was still to be paid, or it ended so shortly before the copy that the balances in it can be older. */
const cupLine = z.strictObject({
  cup: z.strictObject({
    id: z.string().max(64), tournament: z.string().max(64), starts_at: time, state: z.enum(["open", "running", "done", "cancelled"]), settings: z.record(z.string(), z.unknown()), players: whole, round: whole, round_at: time.nullable(), again: whole, booked: whole,
    rest: time.nullable(), told: whole, ended_at: time.nullable(), why: z.enum(["too_few", "stopped", "too_late", "day_full", "restored"]).nullable(), pays: z.literal(true).optional(),
    entrants: z.array(z.strictObject({ player: idIn, joined_at: time, joins: whole, fee: whole, paid: whole, seed: whole.nullable(), score: whole.nullable(), out: whole.nullable() })),
    matches: z.array(z.strictObject({ round: whole, slot: whole, a: side, b: side, games: z.string().max(20), here: whole, won: whole.nullable(), how: z.string().max(20).nullable() })),
  }),
});

export const tournamentLife: PartLife = {
  check(store, sent, after, now) {
    const wrong = wrongCups(store, sent, after);
    if (wrong) return wrong;
    return sent.tournaments ? { writes: [() => renewCups(store, now)] } : null;
  },
  words: { tournaments: (one, after) => cupInWords(one as Tournament, after) },
  remove(store, player, now) {
    for (const seat of seatsOf(store, player)) {
      leaveMatches(store, cupOf(store, seat.cup)!, player, now);
      freePlace(store, seat);
    }
    store.all("DELETE FROM cup_player WHERE player = ?", player);
  },
  // Where both are in one edition, one place goes: `losesPlace`.
  merge(store, guest, stays, now) {
    const own = new Map(seatsOf(store, stays).map((seat) => [seat.cup, seat]));
    const [to] = store.all<{ number: number; id: string }>("SELECT number, external_id AS id FROM player WHERE number = ?", stays);
    for (const theirs of seatsOf(store, guest)) {
      const mine = own.get(theirs.cup);
      if (mine) {
        const cup = cupOf(store, theirs.cup)!;
        const goes = losesPlace(store, cup, mine, theirs);
        payOwed(store, cup, goes, to!, now);
        leaveMatches(store, cup, goes.player, now);
        freePlace(store, goes);
        // Both paid. When it is cancelled later, both fees go back.
        if (cup.state === "running") store.all("UPDATE cup_player SET fee = fee + ? WHERE cup = ? AND player = ?", goes.fee, cup.id, goes === mine ? guest : stays);
        store.all("DELETE FROM cup_player WHERE cup = ? AND player = ?", cup.id, goes.player);
        if (goes === theirs) continue;
      }
      store.all("UPDATE cup_player SET player = ? WHERE cup = ? AND player = ?", stays, theirs.cup, guest);
      store.all("UPDATE cup_match SET a = iif(a = ?2, ?3, a), b = iif(b = ?2, ?3, b) WHERE cup = ?1 AND (a = ?2 OR b = ?2)", theirs.cup, guest, stays);
    }
  },
  // One edition at a time. One that still pays has a timer, and stays until it is done.
  clean(store, now) {
    const [over] = store.all<{ id: string }>("SELECT id FROM cup WHERE ended < ? AND NOT EXISTS (SELECT 1 FROM timer WHERE kind = 'cup' AND ref = cup.id) LIMIT 1", now - CUP_DAYS * DAY);
    if (over) dropCup(store, over.id);
    return !!over;
  },
  copy(store, player) {
    const tournaments = copyOf(store, player);
    return tournaments.length ? { tournaments } : {};
  },
  // One edition in a line, after all players. Players by the developer's id, and never a name.
  appLines(store, after) {
    const [cup] = store.all<Row>(`SELECT ${COLUMNS} FROM cup WHERE id > ? ORDER BY id LIMIT 1`, after ?? "").map(readCup);
    if (!cup) return { lines: [], next: null };
    const { id, state, players, round, again, booked, told, why, set, ended } = cup;
    const [{ key } = { key: set.key }] = store.all<{ key: string }>("SELECT key FROM extra WHERE id = ? AND kind = 'tournament'", cup.tournament);
    const order = orderOf(store, cup);
    const date = (time: number | null) => (time === null ? null : iso(time));
    const seats = store.all<Seat & { id: string }>("SELECT cup_player.*, external_id AS id FROM cup_player CROSS JOIN player ON number = player WHERE cup = ? ORDER BY player", id);
    const ids = new Map(seats.map((seat) => [seat.player, seat.id]));
    const who = (number: number | null) => (number === null ? null : (ids.get(number) ?? 0));
    const pays = (ended !== null && ended > store.now() - DAY) || store.all("SELECT 1 FROM timer WHERE kind = 'cup' AND ref = ? AND ? IS NOT NULL", id, ended).length > 0;
    const line = {
      id, tournament: key ?? "", starts_at: iso(cup.starts), state, settings: set, players, round, round_at: date(cup.round_at), again, booked, rest: date(cup.rest), told, ended_at: date(ended), why, ...(pays && { pays: true }),
      entrants: seats.map(({ id, joined, joins, fee, paid, seed, score, out }) => ({ player: id, joined_at: iso(joined), joins, fee, paid, seed, score: score === null || !order ? score : stored(order, score), out })),
      matches: matchesOf(store, id).map((match) => ({ ...match, a: who(match.a), b: who(match.b) })),
    };
    return { lines: [{ cup: line }], next: id };
  },
  shapes: [cupLine],
  // A player who is not here has no row, and is a 0 in the matches. So nobody who was deleted comes back.
  restore(store, line, now) {
    if (!("cup" in (line as object))) return false;
    const { entrants, matches, settings, ...cup } = (line as z.infer<typeof cupLine>).cup; // `shapes` has read it.
    const [tournament] = store.all<{ id: number }>("SELECT id FROM extra WHERE kind = 'tournament' AND key = ?", cup.tournament);
    if (!tournament) return true;
    const row: Cup = { ...cup, tournament: tournament.id, starts: cup.starts_at, settings_json: JSON.stringify(settings), ended: cup.ended_at, set: settings as Settings, told: cup.pays ? 2 : cup.told };
    if (!store.all(`INSERT INTO cup (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING 1`, row.id, row.tournament, row.starts, row.state, row.settings_json, row.players, row.round, row.round_at, row.again, row.booked, row.rest, row.told, row.ended, row.why).length) return true;
    const order = orderOf(store, row);
    // The balance of a player was copied before this line, and they can have joined or left in between. What they paid is what the ledger that came with the balance says, while it still has all lines of this edition.
    const byLedger = !row.ended && signUpFrom(row) > oldestLine(store, now);
    const paidBy = (player: number) => Math.max(0, -(store.all<{ sum: number | null }>("SELECT sum(amount) AS sum FROM ledger WHERE player = ? AND why = ?", player, whyOf(row))[0]!.sum ?? 0));
    const numbers = new Map(entrants.map(({ player }) => [player, numberOf(store, player)]));
    for (const { player, joined_at, joins, fee, paid, seed, score, out } of entrants) {
      const number = numbers.get(player);
      if (number !== undefined) store.all("INSERT INTO cup_player (cup, player, joined, joins, fee, paid, seed, score, out) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", row.id, number, joined_at, joins, byLedger ? paidBy(number) : fee, cup.pays ? 0 : paid, seed, score === null || !order ? score : stored(order, score), out);
    }
    const who = (id: string | 0 | null) => (typeof id === "string" ? (numbers.get(id) ?? 0) : id);
    for (const { round, slot, a, b, games, here, won, how } of matches) store.all("INSERT INTO cup_match (cup, round, slot, a, b, games, here, won, how) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", row.id, round, slot, who(a), who(b), games, here, won, how);
    if (cup.pays) setTimer(store, "cup", row.id, now);
    return true;
  },
  // Nobody has to be somewhere at a time that has passed. `restore` made each fee what the balance of the copy has paid, so all are even when those go back.
  sweep(store, now) {
    for (const cup of store.all<Row>(`SELECT ${COLUMNS} FROM cup WHERE state IN ('open', 'running') ORDER BY id`).map(readCup)) end(store, cup, "cancelled", "restored", now);
    planCups(store, now);
  },
  due: (store) => {
    const first = firstCup(store);
    return first ? first.due - store.offset : null;
  },
  // Each in a change of its own. One that fails waits an hour, and holds up no other.
  work(store, _now, given) {
    const room = given ?? store.room;
    if (!room) return 0;
    const now = store.now();
    const due = store.all<{ ref: string }>("SELECT ref FROM timer WHERE kind = 'cup' AND due <= ? ORDER BY due, ref LIMIT ?", now, TOURNAMENTS.at_once);
    for (const { ref } of due)
      try {
        store.change(now, () => runCup(store, ref, now, room), "cups");
      } catch (error) {
        const { name, message } = error as Error;
        // Only read when it is needed: the script that writes the docs reads this file too, and has no Worker around it.
        void import("../report").then(({ report }) => report({ event: "tournament_failed", app: store.app, tournament: ref, name, message }));
        store.change(now, () => setTimer(store, "cup", ref, now + HOUR));
      }
    return due.length;
  },
};
