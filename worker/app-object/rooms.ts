import { randomBytes } from "node:crypto";
import { z } from "zod";
import { birdName } from "../bird-name";
import type { Room } from "../guard";
import { LETTERS } from "../letters";
import { liveRoom, matchLine } from "../live";
import { type Ending, type Mode, type Verdict, missesOf, overDays } from "../live-room/referee";
import { USUAL } from "../messages";
import { LADDER, MATCHMAKING, ROOMS } from "../numbers";
import type { Reason } from "../reasons";
import type { RoomResult } from "../schemas";
import { plainBoard } from "./board";
import { searchesOf } from "./find-match";
import { blocksOf } from "./friends";
import { hasTemplate, tell, templateFor, untell } from "./inbox";
import { type Worn, wornOf } from "./items";
import { type Change, type StandsIn, dispute, rate, ratingOf, resetRating } from "./ladder";
import { HOUR } from "./day";
import { type By, type Holder, type Pass, callerNumber, endedOf, guestNumber, isMade, isUsed, no, partCall, scoreLine } from "./made";
import { queue, rulesHook } from "./outbox";
import type { Ladder, PartLife, RoomKind, Whole } from "./parts";
import { allNumbered, isRestricted, named, playedToday } from "./player";
import { ringsAt } from "./push";
import { metTogether } from "./recent";
import { moduleHash, moduleNow } from "./rules-module";
import { type Refusal, countAnswer, decide, log, oneCall, overBudget } from "./score";
import { type Refused, type Rules, rulesOf, sentListed } from "./setup";
import { DAY, type Store, iso, numberOf } from "./store";
import { setTimer } from "./timer";
import { foughtAgainst, sideOf } from "./stand-ins";
import { matchResult, roomOfMatch, waitedAlone } from "./tournament";

/**
 * Live matches, and the ratings of players on ladders. What happens in a match is in an object of its own: worker/live-room.ts.
 * Here is who has which seat, and what came out. Rooms go by our clock, also in a test app with a clock of its own: their connections are real.
 */

type Payer = "guest" | "player" | "server";
type Row = { id: string; kind: number; state: "open" | "running" | "waits" | "over"; code: string | null; payer: Payer; ranked: number; made: number; ends: number; ref: string | null; data_json: string | null; outcome_json: string | null; turn_json: string | null; found: number; against: string | null; against_of: number | null; against_json: string | null };
/** `room.against_json`: what a player left behind, for a match against it. `house`: the name of one of the developer's. `data` goes once the match has begun, and the rest at its end. */
export type Against = { house: string | null; data?: object; card: object; rating: number; games: number; player: string | null; name: string | null; look: object | null; worn?: Worn; label: string };
/** `room.turn_json`. */
type Turn = { seats: number[]; ends: number | null };
/** `room.outcome_json`. `seats`: those that a result has to name, while the room waits for the server. `used`: what the room used is counted. */
type Outcome = Ending & { seats?: number[]; gone?: number[]; used?: true };
export const CUP = "cup:";
/** The party of whoever began a private room, and of a player whom they removed. Parties from the line have higher numbers. */
const [BEGAN, REMOVED] = [1, -1];
/** The party of all in a rematch: after a match among friends, or after one with strangers, which nobody gets a code for and where whoever is hidden stays hidden. */
const [FRIENDS, STRANGERS] = [-2, -3];
const hasParty = (store: Store, room: string, ...parties: number[]) => store.all("SELECT 1 FROM room_seat WHERE room = ? AND party IN (SELECT value FROM json_each(?)) LIMIT 1", room, JSON.stringify(parties)).length > 0;
const countOf = (payer: Payer) => (payer === "server" ? "rooms" : "open_rooms");
const isCup = ({ ref }: Pick<Row, "ref">) => ref?.startsWith(CUP) ?? false;

const roomRow = (store: Store, id: string) => store.all<Row>("SELECT * FROM room WHERE id = ?", id)[0];
/** A row can stand a little after its end, until the clean-up. It is no room any more. */
const liveRow = (store: Store, id: string) => {
  const row = roomRow(store, id);
  return row && row.ends > Date.now() ? row : undefined;
};
const kindOf = (store: Store, { kind }: Pick<Row, "kind">) => rulesOf(store).rooms.find(({ id }) => id === kind);
const seatsOf = (store: Store, room: string) =>
  store.all<{ seat: number; player: number; id: string; party: number; restricted: number | null }>(
    "SELECT seat, player, external_id AS id, party, restricted FROM room_seat JOIN player ON number = player WHERE room = ? AND seat >= 0 ORDER BY seat",
    room,
  );
const seatOf = (store: Store, room: string, player: number) => store.all<{ seat: number; party: number; gone: number }>("SELECT seat, party, gone FROM room_seat WHERE player = ? AND room = ?", player, room)[0];
/** The seat of a player in a room that is there, or undefined. */
export const seatIn = (store: Store, room: string, player: number) => {
  const seat = liveRow(store, room) && seatOf(store, room, player)?.seat;
  return seat === undefined || seat < 0 ? undefined : seat;
};
const isOff = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND restricted IS NOT NULL", player).length > 0;

/** The kind that a call names, or why there is none. */
export function kindFor(store: Store, key: string): RoomKind | Refusal {
  const { rooms } = rulesOf(store);
  if (rooms.every(({ off }) => off)) return { refused: "part_off", part: "rooms" };
  const kind = rooms.find((one) => one.key === key && !one.off);
  return !kind ? { refused: "unknown_room_kind" } : lacksRules(store, kind) ? { refused: "rules_missing" } : kind;
}
/** Whether nobody would judge a match of this kind. The app's own module does it, and without one a webhook that is on and takes the questions. A module that this copy can't run gives way to no webhook: its matches would be judged by other rules. */
export const lacksRules = (store: Store, kind: RoomKind) => kind.referee === "rules" && !(moduleHash(store) ? store.loader : rulesHook(store));
/** For a ladder and a tournament it is the same which of the two ways of the developer's server decides. */
const judgeOf = ({ referee }: Pick<RoomKind, "referee">) => (referee === "rules" ? "server" : referee);
/** Why a tournament cannot play its matches in rooms of this kind, or null. */
export function roomKindFor({ rooms }: Pick<Rules, "rooms">, key: string): Refusal | null {
  if (rooms.every(({ off }) => off)) return { refused: "part_off", part: "rooms" };
  const kind = rooms.find((one) => one.key === key && !one.off);
  return kind && kind.seats.least === 2 && kind.seats.most === 2 && judgeOf(kind) === "server" ? null : { refused: "unknown_room_kind", name: key };
}

/* ---- Words to rooms. A word is a `timer` of kind `room`, written in the change that is its cause. ---- */

/** `ref` is the room or `line`, the word, and what it is about. */
export function word(store: Store, room: string, ...what: (string | number)[]) {
  setTimer(store, "room", [room, ...what].join(" "), Date.now());
  store.words = true;
}
const hasLine = (store: Store) => rulesOf(store).rooms.some(({ matchmaking }) => matchmaking);
/** Seats of a player in rooms that somebody can still be connected to. */
const openSeats = (store: Store, player: number) =>
  store.all<{ room: string; seat: number }>("SELECT room, seat FROM room_seat JOIN room ON id = room WHERE player = ? AND seat >= 0 AND (state <> 'over' OR ends > ?)", player, Date.now() + ROOMS.record.days * DAY - HOUR);

/** A word to every open room of a player, and to the line. `cut`: their secrets ended, and they can come back with a new one. `gone`: the developer only keeps them. */
export function cutRooms(store: Store, player: number, what: "cut" | "gone"): void {
  for (const { room, seat } of openSeats(store, player)) word(store, room, what, seat);
  if (hasLine(store)) for (const { handle } of store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", player)) word(store, "line", "drop", handle);
}
/** Whoever hides now is hidden at once from the strangers in their matches. In a private room their code came from a person, and nothing changes. */
export function hideInRooms(store: Store, player: number): void {
  if (!store.extras || !rulesOf(store).rooms.length) return;
  for (const { room, seat } of store.all<{ room: string; seat: number }>("SELECT room, seat FROM room_seat JOIN room ON id = room WHERE player = ? AND seat >= 0 AND state <> 'over' AND code IS NULL", player)) word(store, room, "hide", seat);
  hideAgainst(store, player);
}
/** A word to every open room and to the line: this public key opens nothing any more, or without a key the whole app is closed. */
export function closeRooms(store: Store, key?: string): void {
  const open = store.all<{ id: string }>("SELECT id FROM room WHERE state <> 'over'");
  for (const { id } of open) word(store, id, ...(key === undefined ? ["close"] : ["cut", key]));
  if (hasLine(store)) word(store, "line", ...(key === undefined ? ["close"] : ["cut", key]));
  if (key === undefined) store.all("DELETE FROM search");
  if (key !== undefined || !open.length) return;
  store.all("UPDATE room SET state = 'over', code = NULL, data_json = NULL, outcome_json = ?, ends = ? WHERE state <> 'over'", JSON.stringify(CLOSED), Date.now() + ROOMS.record.days * DAY);
  store.openRooms = undefined;
}
const CLOSED: Outcome = { why: "closed", counts: false, result: null };
const EMPTY: Outcome = { why: "empty", counts: false, result: null };

/** The rooms that still hold something of players: the open ones, and those with a record. A test app that is emptied reads them first, and closes them once their rows are gone. */
export const heldRooms = (store: Store, after = "", most = -1) =>
  store.all<{ id: string }>("SELECT id FROM room WHERE id > ? AND (state <> 'over' OR ends > ?) ORDER BY id LIMIT ?", after, Date.now() + ROOMS.record.days * DAY - ROOMS.record.hours * HOUR, most).map(({ id }) => id);
export function closeHeld(store: Store, ids: string[]) {
  for (const id of ids) word(store, id, "close");
  if (hasLine(store)) word(store, "line", "close");
}

const AT_ONCE = 200; // Words in one round.
export const AGAIN = 5 * 60_000; // A word that did not arrive.
/** What is on its way now. The alarm and a change can both want to send it. */
const sending = new WeakMap<Store, Set<string>>();
/** Takes the words that wait to their rooms: in the alarm, and beside the answer after a change that wrote one. They stay inside Cloudflare, so they are no calls to the outside. `gone` as in `sendPush`. Says how many arrived. */
export async function sendWords(env: Env, app: string, store: Store, gone: () => boolean): Promise<number> {
  const busy = sending.get(store) ?? new Set<string>();
  sending.set(store, busy);
  const due = store.all<{ ref: string }>("SELECT ref FROM timer WHERE kind = 'room' AND due <= ? ORDER BY due LIMIT ?", Date.now(), AT_ONCE).filter(({ ref }) => !busy.has(ref));
  if (!due.length) return 0;
  due.forEach(({ ref }) => busy.add(ref));
  try {
    const row = await env.DB.prepare("SELECT jurisdiction FROM app WHERE id = ?").bind(app).first<{ jurisdiction: "eu" }>();
    if (gone()) return 0;
    const place = row && { id: app, jurisdiction: row.jurisdiction };
    const said = await Promise.all(
      due.map(async ({ ref }) => {
        const [room, what, ...about] = ref.split(" ") as [string, string, ...string[]];
        // Without its app nothing is left to say it to: a room without an app deletes itself.
        if (!place) return true;
        try {
          if (room === "line") await matchLine(env, place).word(what, about[0]);
          else {
            const row = roomRow(store, room);
            const made = what === "begin" && row ? madeOf(store, row) : null;
            if (what === "begin" && !made) return true;
            await liveRoom(env, place, room).word(what, about[0], { ...(made && { made, app: place, room }), ...(what === "result" && row?.outcome_json && { ending: endingOf(row) }) });
          }
          return true;
        } catch {
          return false;
        }
      }),
    );
    if (gone() || store.away()) return 0;
    store.change(store.now(), () =>
      due.forEach(({ ref }, i) => store.all(said[i] ? "DELETE FROM timer WHERE kind = 'room' AND ref = ?1" : "UPDATE timer SET due = ?2 WHERE kind = 'room' AND ref = ?1", ref, ...(said[i] ? [] : [Date.now() + AGAIN]))),
    );
    return said.filter(Boolean).length;
  } finally {
    due.forEach(({ ref }) => busy.delete(ref));
  }
}

/**
 * Before a restore or a deletion empties the app: the records of its matches go, also of those that are over, or nobody could take a player who is deleted later out of them.
 * It waits for the rooms, because a word goes with the tables. One that does not answer deletes itself by its own clock. Says where to go on, or null.
 */
export async function endRecords(env: Env, app: string, store: Store, after: string): Promise<string | null> {
  const ids = heldRooms(store, after, AT_ONCE);
  const place = ids.length ? await env.DB.prepare("SELECT jurisdiction FROM app WHERE id = ?").bind(app).first<{ jurisdiction: "eu" }>() : null;
  if (place) await Promise.all(ids.map((id) => liveRoom(env, { id: app, jurisdiction: place.jurisdiction }, id).word("close").catch(() => {})));
  return ids.length === AT_ONCE ? ids.at(-1)! : null;
}

/* ---- Places. ---- */

/** Whether the app has no place for one more room. Read once and then kept in memory, so that a new room does not read 2,000 rows. A full one looks again once a minute, because rooms also end by their time. */
export function isFull(store: Store, payer: Payer, kind: RoomKind) {
  const most = overDays(kind) ? ROOMS.of_app_days : ROOMS.of_app;
  const full = () => {
    const { guest, player, server } = store.openRooms![paceOf(kind)];
    return payer === "server" ? server >= most.server : guest + player >= most.games || (payer === "guest" && guest >= most.made);
  };
  if (store.openRooms && (!full() || Date.now() < store.openRooms.at + 60_000)) return full();
  store.openRooms = { usual: { guest: 0, player: 0, server: 0 }, days: { guest: 0, player: 0, server: 0 }, at: Date.now() };
  // One of a tournament is not counted: its places are those of the tournament.
  for (const { payer, kind, n } of store.all<{ payer: Payer; kind: number; n: number }>(`SELECT payer, kind, count(*) AS n FROM room WHERE state <> 'over' AND state <> 'waits' AND ends > ? AND ifnull(ref, '') NOT GLOB '${CUP}*' GROUP BY payer, kind`, Date.now())) store.openRooms[paceOf(kindOf(store, { kind }))][payer] += n;
  return full();
}
/** Matches over days stand for weeks, so they never take the places of the others. */
const paceOf = (kind: RoomKind | undefined) => (kind && overDays(kind) ? "days" : "usual");
const counted = (store: Store, row: Pick<Row, "payer" | "ref" | "kind">, by: 1 | -1) => {
  if (!store.openRooms || isCup(row)) return;
  const places = store.openRooms[paceOf(kindOf(store, row))];
  places[row.payer] = Math.max(0, places[row.payer] + by);
};
const openOf = (store: Store, player: number, kind: RoomKind) =>
  store
    .all<{ kind: number }>("SELECT kind FROM room_seat JOIN room ON id = room WHERE player = ? AND seat >= 0 AND gone = 0 AND state IN ('open', 'running') AND payer <> 'server' AND ends > ?", player, Date.now())
    .filter((one) => paceOf(kindOf(store, one)) === paceOf(kind)).length;
const begunBy = (store: Store, player: number) => store.all<{ n: number }>("SELECT count(*) AS n FROM room_seat WHERE player = ? AND party = ? AND at > ?", player, BEGAN, Date.now() - DAY)[0]!.n;
/** Whether this player has as many rooms of this pace as one can have. `begins`: and as many as one can begin in a day. */
export function hasMost(store: Store, player: number, kind: RoomKind, begins: boolean) {
  const who = isMade(store, player) ? "made" : "usual";
  return openOf(store, player, kind) >= (overDays(kind) ? ROOMS.open_days : ROOMS.open)[who] || (begins && begunBy(store, player) >= ROOMS.made[who]);
}

/** The code of a private room. It is worked out from the room's id, so it stands nowhere, and the one who made the room can always hear it again. */
const codeOf = (store: Store, id: string) => Buffer.from(store.hash(`room code ${id}`), "hex").subarray(0, 8).reduce((code, byte) => code + LETTERS[byte & 31], "");
const hashOfCode = (store: Store, code: string) => store.hash(`room ${code}`);
/** What a call names always gives the same room, so the same call twice makes one. */
export const roomIdOf = (store: Store, ...of: (string | number)[]) => store.hash(["room id", ...of].join(" ")).slice(0, 32);

type New = { id: string; kind: RoomKind; payer: Payer; private?: boolean; ranked?: boolean; found?: boolean; ends: number; ref?: string | null; data?: object | null; seats: { player: number; seat: number; party?: number }[] };
/** Writes a room with its seats, and counts ahead what its own object will use. */
function put(store: Store, { id, kind, payer, private: closed = false, ranked = false, found = false, ends, ref = null, data = null, seats }: New) {
  const now = Date.now();
  store.all("INSERT INTO room (id, kind, state, code, payer, ranked, made, ends, ref, data_json, found) VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)", id, kind.id, closed ? hashOfCode(store, codeOf(store, id)) : null, payer, Number(ranked), now, ends, ref, data && JSON.stringify(data), Number(found));
  for (const { player, seat, party = 0 } of seats) {
    store.all("INSERT INTO room_seat (room, seat, player, party, at) VALUES (?, ?, ?, ?, ?)", id, seat, player, party, now);
    playedToday(store, player);
  }
  counted(store, { payer, ref, kind: kind.id }, 1);
  if (!ref?.startsWith(CUP)) store.book(countOf(payer), ROOMS.booked);
}
/** A match against what a player left behind: stand-ins.ts. It begins by itself, as one between strangers over days. Call it only inside `store.change`. */
export function makeFight(store: Store, { id, kind, payer, player, ranked, tag, owner, what }: { id: string; kind: RoomKind; payer: By; player: number; ranked: boolean; tag: string; owner: number; what: Against }) {
  put(store, { id, kind, payer, ranked, found: true, ends: Date.now() + waitsFor(kind, false), seats: [{ player, seat: 0 }] });
  store.all("UPDATE room SET against = ?, against_of = ?, against_json = ? WHERE id = ?", tag, owner, JSON.stringify(what), id);
  word(store, id, "begin");
}
/** In the matches that run against what this player left behind, nobody sees whose it is any more. The room can still wait for its beginning. */
function hideAgainst(store: Store, player: number, tag: string | null = null) {
  for (const { id } of store.all<{ id: string }>("UPDATE room SET against_json = json_set(against_json, '$.name', NULL, '$.look', NULL, '$.worn', NULL, '$.label', '') WHERE against_of = ?1 AND against = ifnull(?2, against) AND state <> 'over' RETURNING id", player, tag)) word(store, id, "hide", 1);
}
/** The same once they took it back. From then on nothing says whose it was, and the end of a match changes nothing for them. */
export function takenBack(store: Store, player: number, tag: string) {
  hideAgainst(store, player, tag);
  store.all("UPDATE room SET against = '' WHERE against_of = ? AND against = ?", player, tag);
}
/** How long the games can take to say how it ended. */
const answersIn = (kind: RoomKind) => (overDays(kind) ? ROOMS.answer.days : ROOMS.answer.usual) * 1000;
const waitsFor = (kind: RoomKind, short: boolean) => (overDays(kind) && !short ? ROOMS.waits.days : ROOMS.waits.usual) * HOUR;

/* ---- What a game asks. ---- */

type Made = { room: string; code?: string; seat: number; expires_at: string; duplicate?: true };
/** A private room for a player who shows its code to others. */
export function makeRoom(store: Store, who: Holder, { kind: key, data = null }: { kind: string; data?: object | null }, sent: string | null, budget: Room, now: number): Refusal | Made {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const id = sent === null ? randomBytes(16).toString("hex") : roomIdOf(store, player, sent);
  const [was, mine] = [roomRow(store, id), seatOf(store, id, player)];
  // The match began without them, and the id is taken.
  if (was && (!mine || (mine.seat < 0 && (was.state === "running" || was.state === "waits")))) return no(store, { refused: "room_started" });
  if (was && mine) return { duplicate: true, room: id, seat: Math.max(0, mine.seat), expires_at: iso(was.ends) };
  const kind = kindFor(store, key);
  if ("refused" in kind) return no(store, kind);
  if (isOff(store, player)) return no(store, { refused: "player_restricted" });
  if (hasMost(store, player, kind, true)) return no(store, { refused: "too_many_rooms" });
  const payer = isMade(store, player) ? "guest" : "player";
  if (isFull(store, payer, kind)) return no(store, { refused: "rooms_full", retry_after: 60 });
  const ends = Date.now() + waitsFor(kind, payer === "guest");
  return partCall(store, budget, "rooms", payer, now, () => {
    put(store, { id, kind, payer, private: true, ends, data, seats: [{ player, seat: 0, party: BEGAN }] });
    return { room: id, code: codeOf(store, id), seat: 0, expires_at: iso(ends) };
  });
}

type Joined = { room: string; kind: string; state: Row["state"]; seat: number; data: object | null };
const joinedOf = (store: Store, row: Row, seat: number): Joined => ({ room: row.id, kind: kindOf(store, row)?.key ?? "", state: row.state, seat, data: row.data_json && !isCup(row) ? JSON.parse(row.data_json) : null });
/** The first seat that nobody has. One whose player went a moment ago is not free before their room has heard of it, or the word would hit the next player. */
function freeSeat(store: Store, room: string, most: number) {
  const taken = new Set([
    ...store.all<{ seat: number }>("SELECT seat FROM room_seat WHERE room = ? AND seat >= 0", room).map(({ seat }) => seat),
    ...store.all<{ ref: string }>("SELECT ref FROM timer WHERE kind = 'room' AND ref >= ?1 || ' ' AND ref < ?1 || '!'", room).map(({ ref }) => Number(ref.split(" ")[2])),
  ]);
  return Array.from({ length: most }, (_, i) => i).find((i) => !taken.has(i));
}
/** Into a private room by its code, or into the room of a match. Whoever has a seat gets the same answer again. Every reason why a code does not work gives the same refusal. */
export function joinRoom(store: Store, who: Holder, { code, match }: { code?: string; match?: string }, budget: Room, now: number): Refusal | Joined {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  if (match !== undefined) return joinMatch(store, player, match, budget, now);
  const [found] = store.all<Row>("SELECT * FROM room WHERE code = ?", hashOfCode(store, code!));
  const row = found && found.ends > Date.now() ? found : undefined;
  const mine = row && seatOf(store, row.id, player);
  if (row && mine && mine.seat >= 0) return joinedOf(store, row, mine.seat);
  const kind = row && kindOf(store, row);
  // Who began it, also when they left. In the next room of friends that is everybody.
  const hosts = row ? store.all<{ player: number }>("SELECT player FROM room_seat WHERE room = ? AND party IN (?, ?)", row.id, BEGAN, FRIENDS) : [];
  const [handle] = store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", player).map((one) => one.handle);
  const seat = row && kind ? freeSeat(store, row.id, kind.seats.most) : undefined;
  if (!row || !kind || row.state !== "open" || mine?.party === REMOVED || seat === undefined || hosts.some((one) => blocksOf(store, one.player).includes(handle!))) return no(store, { refused: "wrong_room_code" });
  if (isOff(store, player)) return no(store, { refused: "player_restricted" });
  if (hasMost(store, player, kind, false)) return no(store, { refused: "too_many_rooms" });
  return partCall(store, budget, "rooms", isMade(store, player) ? "guest" : "player", now, () => {
    // Who left before the start comes back, and stays the one who began it.
    store.all("INSERT INTO room_seat (room, seat, player, at) VALUES (?, ?, ?, ?) ON CONFLICT (player, room) DO UPDATE SET seat = excluded.seat", row.id, seat, player, Date.now());
    playedToday(store, player);
    return joinedOf(store, row, seat);
  });
}

const MOST_REPLAYS = 9;
const SOONER = 10_000; // A room of a match ends before its round, so that the round hears who waited in it.
/** The room of the next game of a match of a tournament. A game that decided nothing is played again in a new room, so a result that comes twice never finds that one. */
function joinMatch(store: Store, player: number, match: string, budget: Room, now: number): Refusal | Joined {
  if (isOff(store, player)) return no(store, { refused: "player_restricted" });
  const over = overBudget(store, budget, now);
  if (over) return over;
  return store.change(now, (): Refusal | Joined => {
    const said = roomOfMatch(store, match, player);
    if ("refused" in said) return no(store, said);
    const name = `${CUP}${match}:${said.game}`;
    for (let time = 1; time <= MOST_REPLAYS; time++) {
      const id = roomIdOf(store, time === 1 ? name : `${name}:${time}`);
      const row = roomRow(store, id);
      if (row?.state === "over") continue;
      const seat = said.players.indexOf(player);
      if (row) {
        // Who left before the start comes back.
        if (row.state === "open" && seat >= 0) store.all("UPDATE room_seat SET seat = ? WHERE room = ? AND player = ? AND seat < 0", seat, id, player);
        return joinedOf(store, row, seat);
      }
      const kind = rulesOf(store).rooms.find(({ key }) => key === said.type);
      if (!kind || seat < 0) return no(store, { refused: "no_room" });
      if (lacksRules(store, kind)) return no(store, { refused: "rules_missing" });
      put(store, { id, kind, payer: "server", ends: said.ends_at - store.offset + answersIn(kind) + DAY, ref: name, data: { ends: said.ends_at - store.offset - SOONER, booked: time === 1 }, seats: said.players.map((player, seat) => ({ player, seat })) });
      return joinedOf(store, roomRow(store, id)!, seat);
    }
    return no(store, { refused: "no_room" });
  });
}

type Listed = { room: string; kind: string; state: Row["state"]; seat: number; made_at: string; to_move?: number[]; your_turn?: boolean; turn_ends_at?: string | null };
/** The rooms of a player: the open ones, those over days in which it is their turn first, and some of those that are over. `waiting`: the strangers they look for. */
export function listRooms(store: Store, who: Holder): Refusal | ({ rooms: Listed[] } & ReturnType<typeof searchesOf>) {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const rows = store.all<{ room: string; kind: number; state: Row["state"]; seat: number; made: number; turn_json: string | null }>(
    `SELECT room, kind, state, seat, made, iif(state = 'running', turn_json, NULL) AS turn_json FROM room_seat CROSS JOIN room ON id = room WHERE player = ? AND seat >= 0 AND (gone = 0 OR state = 'over') AND ends > ?
     ORDER BY state = 'over', state = 'running' AND EXISTS (SELECT 1 FROM json_each(turn_json, '$.seats') WHERE value = seat) DESC, made DESC LIMIT ?`,
    player, Date.now(), ROOMS.open.usual + ROOMS.open_days.usual + ROOMS.past,
  );
  let past = 0;
  const turnOf = (seat: number, { seats, ends }: Turn) => ({ to_move: seats, your_turn: seats.includes(seat), turn_ends_at: ends === null ? null : iso(ends) });
  return { rooms: rows.filter(({ state }) => state !== "over" || past++ < ROOMS.past).map(({ made, kind, turn_json, ...one }) => ({ ...one, kind: kindOf(store, { kind })?.key ?? "", made_at: iso(made), ...(turn_json && turnOf(one.seat, JSON.parse(turn_json) as Turn)) })), ...searchesOf(store, player) };
}

/** A player gives a seat up. No share stops it. In a match the seat is gone at once. */
export function leaveRoom(store: Store, who: Holder, id: string, now: number): Refusal | { left: true } {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const [row, mine] = [liveRow(store, id), seatOf(store, id, player)];
  if (!row || !mine) return no(store, { refused: "no_room" });
  if (mine.seat < 0 || mine.gone || row.state === "over" || row.state === "waits") return { left: true };
  return store.change(now, () => {
    word(store, id, "gone", mine.seat);
    if (row.state === "open" && row.payer !== "server") unseatRow(store, row, mine.seat, false, now);
    if (row.state === "running") goneFrom(store, id, mine.seat);
    return { left: true as const };
  });
}
function goneFrom(store: Store, room: string, seat: number) {
  for (const { player } of store.all<{ player: number }>("UPDATE room_seat SET gone = 1 WHERE room = ? AND seat = ? AND gone = 0 RETURNING player", room, seat)) noNews(store, player, room);
}
/** The row stays below the seats, so that a room counts for the day of whoever began it, and a removed player does not come back. An open room without anybody is over. */
function unseatRow(store: Store, row: Row, seat: number, removed: boolean, now: number) {
  store.all("UPDATE room_seat SET seat = -player - 1, party = iif(?, ?, party) WHERE room = ? AND seat = ?", Number(removed), REMOVED, row.id, seat);
  if (store.all("SELECT 1 FROM room_seat WHERE room = ? AND seat >= 0", row.id).length) return;
  close(store, row, EMPTY);
  if (row.payer === "server") tellServer(store, row, EMPTY, now);
}

export type Rating = { ladder: string; rating: number; games: number; provisional: boolean };
/** The ratings of a player, as numbers of the ladders that are on. `disputes` is for the developer only. */
export function ratingsOf(store: Store, who: { id: string } | { holder: Holder }): Refusal | { ratings: (Rating & { disputes?: number })[] } {
  const player = callerNumber(store, who);
  if (player === undefined) return no(store, { refused: "id" in who ? "no_player" : "bad_player_secret" });
  return { ratings: heldRatings(store, player, "id" in who) };
}
function heldRatings(store: Store, player: number, disputes: boolean) {
  const { ladders } = rulesOf(store);
  return store
    .all<{ ladder: number; rating: number; games: number; disputes: number }>("SELECT ladder, rating, games, disputes FROM rating WHERE player = ? ORDER BY ladder", player)
    .flatMap((row) => ladders.filter(({ id, off }) => id === row.ladder && (disputes || !off)).map(({ key }) => ({ ladder: key, rating: row.rating, games: row.games, provisional: row.games < 10, ...(disputes && { disputes: row.disputes }) })));
}
/** A person sets a rating back to the start. */
export function startAgain(store: Store, id: string, key: string, budget: Room, now: number): Refusal | { reset: boolean } {
  const ladder = rulesOf(store).ladders.find((one) => one.key === key);
  if (!ladder) return { refused: "unknown_ladder" };
  const player = numberOf(store, id);
  if (player === undefined) return { refused: "no_player" };
  return overBudget(store, budget, now) ?? store.change(now, () => ({ reset: resetRating(store, player, ladder, now) }));
}

/* ---- What the developer's server asks. ---- */

type Named = { key: string; kind: string; players: string[]; data?: object | null; ref?: string | null };
/** A room with players whom the server puts together. The developer decides who meets, also when one blocked another. */
export function serverRoom(store: Store, { key, kind: name, players, data = null, ref = null }: Named, budget: Room, now: number) {
  type Said = { duplicate: boolean; room: string; seats: { seat: number; player: string }[] };
  return oneCall<Said | Refusal>(store, { call: "room" }, budget, now, () => {
    // Those names are for matches of tournaments.
    if (key.startsWith(CUP) || ref?.startsWith(CUP)) return { refused: "bad_request" };
    const id = roomIdOf(store, "server", key);
    const said = (duplicate: boolean) => ({ duplicate, room: id, seats: seatsOf(store, id).map((one) => ({ seat: one.seat, player: one.id })) });
    if (roomRow(store, id)) return said(true);
    const kind = kindFor(store, name);
    if ("refused" in kind) return kind;
    if (players.length < kind.seats.least || players.length > kind.seats.most || new Set(players).size < players.length)
      return { refused: "bad_request", issues: [{ field: "players", message: `This room kind takes ${kind.seats.least === kind.seats.most ? kind.seats.most : `${kind.seats.least} to ${kind.seats.most}`} different players.` }] };
    const numbers: number[] = [];
    for (const one of players) {
      const number = numberOf(store, one);
      if (number === undefined) return { refused: "no_player" };
      if (isRestricted(store, one)) return { refused: "player_restricted" };
      numbers.push(number);
    }
    if (isFull(store, "server", kind)) return { refused: "rooms_full", retry_after: 60 };
    put(store, { id, kind, payer: "server", ranked: isRanked(store, kind), ends: Date.now() + waitsFor(kind, false), ref, data, seats: numbers.map((player, seat) => ({ player, seat })) });
    if (overDays(kind)) word(store, id, "begin"); // It starts without anybody there.
    for (const player of numbers) news(store, "ready", player, id, kind.key, {}, now);
    return said(false);
  }, "rooms");
}

/** A line for the player about a room. It never has a move or the name of another player. */
export function news(store: Store, what: "ready" | "result" | "your_turn" | "turn_ends" | "stand_in", player: number, room: string, kind: string, more: object, now: number, ends = now + 7 * DAY) {
  if (hasTemplate(store, "room", what)) tell(store, { player, kind: "room", of: what, key: newsKey(room), data: { what, room, kind, ...more }, ends, loud: true }, now);
}
const newsKey = (room: string) => `room ${room}`;
const hasNews = (store: Store, player: number, room: string) => store.all("SELECT 1 FROM inbox WHERE player = ?1 AND key = ?2 UNION ALL SELECT 1 FROM push WHERE player = ?1 AND key = ?2", player, newsKey(room)).length > 0;
/** The line is old: they look at the match now, or have no part in it any more. A push that waits for the end of the quiet hours goes with it. Call it only inside `store.change`. */
const noNews = (store: Store, player: number, room: string) => void (hasNews(store, player, room) && untell(store, player, newsKey(room)));

type Waiting = { rooms: { room: string; kind: string; state: Row["state"]; ref: string | null; made_at: string }[]; next: string | null };
/** The rooms of the app, one page after the other by their id. */
export function serverRooms(store: Store, { state, from = "" }: { state?: Row["state"]; from?: string }): Waiting {
  const rows = store.all<Row>(`SELECT * FROM room WHERE ${state ? "state = ?3" : "?3 IS NULL"} ${state && state !== "over" ? "AND state <> 'over'" : ""} AND id > ?1 AND ends > ?4 ORDER BY id LIMIT ?2`, from, ROOMS.page + 1, state ?? null, Date.now());
  return {
    rooms: rows.slice(0, ROOMS.page).map((row) => ({ room: row.id, kind: kindOf(store, row)?.key ?? "", state: row.state, ref: row.ref, made_at: iso(row.made) })),
    next: rows.length > ROOMS.page ? rows[ROOMS.page - 1]!.id : null,
  };
}
/** What the app knows of a room, for the record. The lines come from the room itself. */
export function roomFor(store: Store, id: string) {
  const row = liveRow(store, id);
  if (!row) return { refused: "no_room" as const };
  return { room: id, kind: kindOf(store, row)?.key ?? "", state: row.state, ref: row.ref, ranked: row.ranked === 1, made_at: iso(row.made), seats: seatsOf(store, id).map((one) => ({ seat: one.seat, player: one.id })), outcome: row.outcome_json ? endingOf(row) : null, ...standInOf(store, row) };
}
/** The seat of one player, for a private message of the server. `made`: a room of the server that nobody connected to yet begins with it. */
export function seatFor(store: Store, id: string, player: string): Refusal | { seat: number; made: Beginning | null } {
  const [number, row] = [numberOf(store, player), liveRow(store, id)];
  const mine = row && number !== undefined ? seatOf(store, id, number) : undefined;
  return row && mine && mine.seat >= 0 ? { seat: mine.seat, made: row.state === "open" && row.payer === "server" ? madeOf(store, row) : null } : { refused: "no_room" };
}

/** How a match ended, as the server decides it. `null`: it counts for nobody. The first answer stands. */
export function answerRoom(store: Store, id: string, result: RoomResult | null, budget: Room, now: number) {
  type Said = { duplicate: boolean; result: RoomResult | null; ratings?: Change[] };
  return oneCall<Said | Refusal>(store, { call: "room_result" }, budget, now, () => {
    const row = liveRow(store, id);
    if (!row) return { refused: "no_room" };
    const was = row.outcome_json ? (JSON.parse(row.outcome_json) as Outcome) : null;
    if (row.state === "over") return { duplicate: true, result: was?.result ?? null, ...(was?.ratings && { ratings: was.ratings }) };
    if (row.state !== "waits") return { refused: "room_not_over" };
    if (result && JSON.stringify(result.map(({ seat }) => seat).sort((a, b) => a - b)) !== JSON.stringify(was?.seats)) return { refused: "result_missing_seat", seats: was?.seats };
    const said = settle(store, row, { why: result ? "result" : "void", result, gone: [], disputed: [] }, "server", [], now);
    word(store, id, "result");
    return { duplicate: false, result: said.result, ...(said.ratings && { ratings: said.ratings }) };
  }, "rooms");
}

/** Ends a room for nobody, and its record goes at once. */
export function closeRoom(store: Store, id: string, now: number): Refusal | { closed: true } {
  const row = liveRow(store, id);
  if (!row) return { refused: "no_room" };
  if (row.state === "over" && endingOf(row).why === "closed") return { closed: true };
  return store.change(now, () => (closeRow(store, row, now), { closed: true as const }));
}
/** The server hears of it, or it would wait for ever. An open room of a player is no news. */
export function closeRow(store: Store, row: Row, now: number) {
  word(store, row.id, "close");
  if (row.state === "over") return;
  close(store, row, CLOSED);
  if (row.state !== "open" || row.payer === "server") tellServer(store, row, CLOSED, now);
}

const kept = new WeakMap<Store, Map<string, { until: number; rows: unknown[] }>>();
/** Keeps an answer that read many rows, and the longer the more it read, up to an hour. So a page that stays open can't use up the reads of a day, and an app with few rooms sees its numbers at once. */
export function keep<Row>(store: Store, name: string, count: () => Row[]): Row[] {
  const mine = kept.get(store) ?? new Map<string, { until: number; rows: unknown[] }>();
  kept.set(store, mine);
  const had = mine.get(name);
  if (had && Date.now() < had.until) return had.rows as Row[];
  const from = store.rowsRead;
  const rows = count();
  const read = store.rowsRead - from;
  mine.set(name, { until: read < 1000 ? 0 : Date.now() + Math.min(HOUR, read * 50), rows });
  return rows;
}
/** How many rooms there are, for the pages of the app. It reads the rooms of 7 days. */
export function roomNumbers(store: Store) {
  const all = keep(store, "rooms", () => store.all<{ kind: number; state: Row["state"]; why: string | null; n: number }>("SELECT kind, state, json_extract(outcome_json, '$.why') AS why, count(*) AS n FROM room WHERE ends > ? GROUP BY 1, 2, 3", Date.now()));
  const sum = (of: typeof all, state: Row["state"], ...why: string[]) => of.filter((one) => one.state === state && (!why.length || why.includes(one.why!))).reduce((n, one) => n + one.n, 0);
  const numbers = (of: typeof all) => ({ open: sum(of, "open"), running: sum(of, "running"), waits: sum(of, "waits"), ended_7d: sum(of, "over"), disputed_7d: sum(of, "over", "disputed"), stopped_7d: sum(of, "over", "stopped"), too_long_7d: sum(of, "over", "too_long"), rules_failed_7d: sum(of, "over", "rules_failed") });
  return { ...numbers(all), kinds: Object.fromEntries(rulesOf(store).rooms.map(({ id, key }) => [key, numbers(all.filter(({ kind }) => kind === id))])) };
}
/** How the ratings of each ladder are spread, in steps of 100. It reads every rating. */
export function ladderNumbers(store: Store) {
  const all = keep(store, "ladders", () => store.all<{ ladder: number; from: number; players: number }>('SELECT ladder, rating / 100 * 100 AS "from", count(*) AS players FROM rating GROUP BY 1, 2 ORDER BY 1, 2'));
  return rulesOf(store).ladders.map(({ id, key }) => ({ ladder: key, steps: all.filter(({ ladder }) => ladder === id).map(({ from, players }) => ({ from, players })) }));
}

/* ---- What the line asks. ---- */

export const lineKind = ({ key, seats, computers, matchmaking }: RoomKind) => ({ key, seats, computers, wait_seconds: matchmaking!.wait_seconds, match_on: matchmaking!.match_on });
export type LineKind = ReturnType<typeof lineKind>;
/** Who waits, as the line remembers them. `hidden`: the developer hides this player from everybody, so they only meet others like them. */
export type Waits = { handle: string; ended: number; made: boolean; hidden: boolean; rating: number; blocks: string[] };
/** How often each player went into the line today. In memory: many connections keep the app awake, and few cost little. */
const lined = new WeakMap<Store, { day: number; times: Map<number, number> }>();
function timesInLine(store: Store) {
  const day = Math.floor(Date.now() / DAY);
  const had = lined.get(store);
  if (had?.day === day) return had.times;
  const times = new Map<number, number>();
  lined.set(store, { day, times });
  return times;
}
/** Whether this player may wait for others, and what the line has to know of them. */
export function enterLine(store: Store, { player: id, ended }: Pass, key: string, budget: Room, now: number): Refusal | { kind: LineKind; who: Waits } {
  if (endedOf(store, id) !== ended) return no(store, { refused: "bad_player_token" });
  const [me] = store.all<{ number: number; handle: string; made: number; hidden: number; restricted: number | null }>("SELECT number, handle, device = 1 AND guest = 1 AS made, hidden, restricted FROM player WHERE external_id = ?", id);
  if (!me) return no(store, { refused: "bad_player_token" });
  const kind = kindFor(store, key);
  if ("refused" in kind) return no(store, kind);
  if (!kind.matchmaking) return no(store, { refused: "no_matchmaking" });
  if (me.restricted !== null) return no(store, { refused: "player_restricted" });
  const ladder = ladderOf(store, kind);
  if (me.made && ladder?.referee === "server") return no(store, { refused: "sign_in_first" });
  if (hasMost(store, me.number, kind, false)) return no(store, { refused: "too_many_rooms" });
  // Each connection costs rows of the part that all players share.
  const times = timesInLine(store);
  const before = times.get(me.number) ?? 0;
  if (before >= MATCHMAKING.a_day[me.made ? "made" : "usual"]) return no(store, { refused: "too_many_rooms" });
  return partCall(store, budget, "rooms", me.made ? "guest" : "player", now, () => {
    times.set(me.number, before + 1);
    store.book("open_rooms", MATCHMAKING.booked);
    return { kind: lineKind(kind), who: { handle: me.handle, ended, made: !!me.made, hidden: me.hidden === 2, rating: ladder ? ratingOf(store, me.number, ladder.id) : 1000, blocks: blocksOf(store, me.number).slice(0, 400) } };
  });
}

/** `no`: these don't pass, and the others wait on. `apart`: one of these two blocked the other since. `full`: nobody of them gets a room now. */
export type FromLine = { room: string } | { no: { handle: string; refused: Reason }[] } | { apart: [string, string] } | { full: Refusal };
/**
 * Makes the room of a group from the line. Everything is checked again, in the change that makes it. `fields`: what they all wanted, and the match has to know it.
 * `found`: they looked for each other over days (find-match.ts), so the match begins without anybody there. It is called inside that change.
 */
export function roomFromLine(store: Store, key: string, group: { handle: string; ended: number; party: number }[], budget: Room, now: number, fields: Record<string, string> = {}, whenFound?: (room: string) => void): FromLine {
  const kind = kindFor(store, key);
  if ("refused" in kind) return { full: kind };
  const found = group.map((one) => ({ ...one, row: store.all<{ number: number; id: string; made: number; restricted: number | null }>("SELECT number, external_id AS id, device = 1 AND guest = 1 AS made, restricted FROM player WHERE handle = ?", one.handle)[0] }));
  const refusals = found.flatMap(({ handle, ended, row }) => {
    const refused: Reason | null = !row || endedOf(store, row.id) !== ended ? "bad_player_token" : row.restricted !== null ? "player_restricted" : hasMost(store, row.number, kind, false) ? "too_many_rooms" : null;
    return refused ? [{ handle, refused }] : [];
  });
  if (refusals.length) return { no: refusals };
  for (const { handle, row } of found) {
    const blocks = blocksOf(store, row!.number);
    const other = found.find((one) => blocks.includes(one.handle));
    if (other) return { apart: [handle, other.handle] };
  }
  const payer: By = found.every(({ row }) => row!.made) ? "guest" : "player";
  if (isFull(store, payer, kind)) return { full: { refused: "rooms_full", retry_after: 60 } };
  const said = partCall(store, budget, "rooms", payer, now, () => {
    const id = randomBytes(16).toString("hex");
    // With computers in it no rating can move.
    const ranked = isRanked(store, kind) && group.length >= kind.seats.least;
    put(store, { id, kind, payer, ranked, found: !!whenFound, ends: Date.now() + (whenFound ? waitsFor(kind, false) : 10 * 60_000), data: Object.keys(fields).length ? { match_on: fields } : null, seats: found.map(({ row, party }, seat) => ({ player: row!.number, seat, party: party && party + BEGAN })) });
    if (whenFound) word(store, id, "begin");
    whenFound?.(id);
    return { room: id };
  });
  return "refused" in said ? { full: said } : said;
}

/* ---- What a room asks. `null` says that the app does not know it: it was restored, or a test app was emptied. The room then deletes itself. ---- */

/** How to begin a room: its first call has it, so that its own object can be made. */
export type Beginning = { mode: Mode; kind: Omit<RoomKind, "id" | "counts_as" | "off">; data: object | null; code: string | null; payer: Payer; seats: number[]; computers: number; who?: Omit<Entry, "made">[]; stand_in?: Against; short: boolean; life: number | null; booked: number };
function madeOf(store: Store, row: Row): Beginning | null {
  const kind = kindOf(store, row);
  if (!kind) return null;
  const { id: _, counts_as: _counts, off: _off, ...settings } = kind;
  const mode: Mode = row.against_json ? "against" : isCup(row) ? "cup" : row.payer === "server" ? "server" : row.code || hasParty(store, row.id, STRANGERS) ? "private" : row.found ? "found" : "line";
  const seated = seatsOf(store, row.id);
  const seats = seated.map(({ seat }) => seat);
  const data = row.data_json ? JSON.parse(row.data_json) : null;
  return {
    mode, kind: settings, data: mode === "cup" ? null : data, code: row.code ? codeOf(store, row.id) : null, payer: row.payer, seats, short: row.payer === "guest",
    // A match over days can begin with nobody there, and whoever comes first has to see whom they play.
    ...(kind.away_seconds === null && {
      who: seated.filter(({ restricted }) => restricted === null).map(({ seat, party, player }) => ({ seat, party, ...shownIn(store, row, store.all<Known>("SELECT number, handle, name, name_tag, name_late, look_json, worn_json, hidden FROM player WHERE number = ?", player)[0]!) })),
    }),
    ...(row.against_json && { stand_in: JSON.parse(row.against_json) as Against }),
    computers: mode === "against" ? 1 : (mode === "line" || mode === "found") && kind.computers ? Math.max(0, kind.seats.least - seats.length) : 0,
    life: mode === "cup" ? data.ends : null,
    booked: mode !== "cup" ? ROOMS.booked : data.booked ? ROOMS.booked_cup : 0,
  };
}
export type Entry = { seat: number; party: number; handle: string | null; name: string | null; look: object | null; worn?: Worn; label: string; rating: number | null; made: Beginning | null };
/** The spending limit that is full, or null. */
export type Full = Pick<Refusal, "product" | "level"> | null;
/** Whether this player may connect to a room, and what the others see of them. It writes nothing, but takes back a message that it is their turn. With a full limit only who sits in a match that runs comes in. */
export function enterRoom(store: Store, { player: id, ended }: Pass, room: string, now: number, stop: Full = null): Refusal | Entry {
  if (stop && liveRow(store, room)?.state !== "running") return { refused: "over_budget", ...stop };
  if (endedOf(store, id) !== ended) return no(store, { refused: "bad_player_token" });
  const [me] = store.all<Known & { restricted: number | null }>("SELECT number, handle, name, name_tag, name_late, look_json, worn_json, hidden, restricted FROM player WHERE external_id = ?", id);
  const row = liveRow(store, room);
  const mine = me && row && seatOf(store, room, me.number);
  if (!me || !row || !mine || mine.seat < 0) return no(store, { refused: "no_room" });
  if (mine.gone && row.state === "running") return no(store, { refused: "room_started" }); // Also while the room waits for the developer's server before it lets go of them.
  if (me.restricted !== null) return no(store, { refused: "player_restricted" });
  if ((row.state === "open" || row.state === "running") && hasNews(store, me.number, room)) store.change(now, () => noNews(store, me.number, room));
  const made = row.state === "open" || (row.state === "running" && (row.payer === "server" || row.found)) ? madeOf(store, row) : null;
  return { seat: mine.seat, party: mine.party, ...shownIn(store, row, me), made };
}
type Known = { number: number; handle: string; name: string | null; name_tag: number | null; name_late: number; look_json: string | null; worn_json: string | null; hidden: number };
/** What the others in a room see of a player. */
function shownIn(store: Store, row: Row, me: Known): Pick<Entry, "handle" | "name" | "look" | "worn" | "label" | "rating"> {
  // In a private room a code came from a person. Everywhere else the players are strangers, and who is hidden shows a made-up name only.
  if (me.hidden && !row.code) return { handle: null, name: null, look: null, label: birdName(me.handle), rating: null };
  const kind = kindOf(store, row);
  const ladder = kind && ladderOf(store, kind);
  const { name = null, label } = named(me, allNumbered(store, [me]));
  const worn = wornOf(store, { ...me, restricted: 0 }); // Who is restricted sits in no room.
  return { handle: me.handle, name, look: me.look_json ? JSON.parse(me.look_json) : null, ...(worn && { worn }), label, rating: ladder ? ratingOf(store, me.number, ladder.id) : null };
}

/** What a room used since the last time. `over`: rows above those that were counted ahead, or below 0 at the end when some are left. `all`: since it began, with what was counted ahead. */
export type Use = { rows: number; requests: number; busy: number; all?: { rows: number; requests: number } };
/** Requests are the first limit of a room, so they count in the share of rooms as the rows that they are worth. */
const worth = (requests: number, { step }: Room) => Math.round(requests * Math.max(1, step.rows / step.requests || 1));
function use(store: Store, row: Pick<Row, "payer">, { rows, requests, busy }: Use, budget: Room) {
  if (rows) store.book(countOf(row.payer), rows);
  store.use(countOf(row.payer), worth(requests, budget));
  store.use("requests", requests);
  store.use("busy_ms", busy);
}

/** How long the row of a running match stays: with the time for the results, and a day more, so that a result can wait for the next day when this one is full. A match over days says once a day that it goes on. */
const lastsUntil = (kind: RoomKind) => Date.now() + (overDays(kind) ? ROOMS.life.days : ROOMS.life.usual) * HOUR + answersIn(kind) + DAY;

/**
 * The match begins. `met`: who connected. Whoever did not has no seat any more, as after `unseatRow`, but in a room of the server, which named them.
 * `module`: the rules that judge it to its end. Also when the room asks once more: the first answer never arrived, so nobody was asked about a move yet.
 */
export function roomStarts(store: Store, id: string, met: number[], now: number): { ok: true; module?: { hash: string; code: string } } | null {
  const row = liveRow(store, id);
  if (!row || (row.state !== "open" && row.state !== "running")) return null;
  const kind = kindOf(store, row);
  const module = kind?.referee === "rules" ? moduleNow(store) : undefined;
  const said = { ok: true as const, ...(module && { module }) };
  if (row.state === "running") return said;
  if (!kind) return null;
  return store.change(now, () => {
    const ends = isCup(row) ? row.ends : lastsUntil(kind);
    store.all("UPDATE room SET state = 'running', ends = ?, against_json = json_remove(against_json, '$.data') WHERE id = ?", ends, id); // The room itself has the data by now.
    if (row.payer !== "server") store.all("UPDATE room_seat SET seat = -player - 1 WHERE room = ? AND seat >= 0 AND seat NOT IN (SELECT value FROM json_each(?))", id, JSON.stringify(met));
    return said;
  });
}

/** Counts what a running room used. `limit`: the day is full, or its part for all but scores is, and the match has to end. Also when the part of rooms is used up and this one took more than a match should, or a few rooms could keep all others out. One of a tournament has no part there. */
export function roomReport(store: Store, id: string, used: Use, budget: Room, now: number): "ok" | "limit" | null {
  const row = liveRow(store, id);
  if (!row) return null;
  const kind = kindOf(store, row);
  store.change(now, () => {
    use(store, row, used, budget);
    if (kind && overDays(kind) && row.state === "running" && !isCup(row)) store.all("UPDATE room SET ends = ? WHERE id = ?", lastsUntil(kind), id);
  });
  const by = row.payer;
  const large = !isCup(row) && !!used.all && used.all.rows + worth(used.all.requests, budget) > ROOMS.booked;
  return overBudget(store, budget, now, by !== "server") || store.today(now).rows_written >= scoreLine(store, budget, now, by) || (large && isUsed(store, budget, "rooms", by, now)) ? "limit" : "ok";
}

/** Players gave their seat up before the start, or were removed by whoever began the room. Or a seat is gone from a match that runs. */
export const unseat = (store: Store, id: string, seats: { seat: number; ban: boolean }[], now: number) =>
  store.change(now, () => {
    for (const { seat, ban } of seats) {
      const row = roomRow(store, id);
      if (row?.state === "running") goneFrom(store, id, seat);
      if (row?.state === "open" && store.all("SELECT 1 FROM room_seat WHERE room = ? AND seat = ?", id, seat).length) unseatRow(store, row, seat, ban, now);
    }
  });

/** Who has to move now in a match over days, for the lists of its players. `tell`: those whose turn began while they were not connected. */
export function roomTurn(store: Store, id: string, turn: Turn, tell: number[], now: number) {
  const row = liveRow(store, id);
  const kind = row && kindOf(store, row);
  if (row?.state !== "running" || !kind) return;
  store.change(now, () => {
    store.all("UPDATE room SET turn_json = ? WHERE id = ?", JSON.stringify(turn), id);
    if (tell.length && hasTemplate(store, "room", "your_turn")) for (const { seat, player } of seatsOf(store, id)) if (tell.includes(seat)) news(store, "your_turn", player, id, kind.key, {}, now);
  });
}

/**
 * These seats still have to move in a match over days. Reminds whoever is not connected once their time is close, and says who is done and when to ask again.
 * Whoever is connected at that moment sees the clock. They can still close the game, so they are looked at again when half of what is left is over.
 * `began`, `ends` and `now` are by our clock. Without a text for it all are done.
 */
export function roomRemind(store: Store, id: string, seats: { seat: number; here: boolean }[], began: number, ends: number, now: number): { done: number[]; at: number | null } {
  const row = liveRow(store, id);
  const kind = row?.state === "running" ? kindOf(store, row) : null;
  const template = kind && templateFor(store, "room", "turn_ends");
  if (!template) return { done: seats.map(({ seat }) => seat), at: null };
  const usual = ends - Math.min((template.hours_before ?? USUAL.hours_before) * HOUR, (ends - began) / 2);
  const all = seatsOf(store, id).flatMap(({ seat, player }) => {
    const one = seats.find((other) => other.seat === seat);
    return one ? [{ ...one, player, at: template.to?.includes("push") ? ringsAt(store, player, usual, ends) : usual }] : [];
  });
  const due = all.filter(({ here, at }) => !here && at <= now);
  const ours = store.now();
  const over = ends + store.offset;
  if (due.length) store.change(ours, () => due.forEach(({ player }) => news(store, "turn_ends", player, id, kind.key, { turn_ends_at: iso(over) }, ours, over)));
  const next = all.filter((one) => !due.includes(one)).map(({ at }) => (at > now ? at : now + (ends - now) / 2));
  return { done: due.map(({ seat }) => seat), at: next.length ? Math.min(...next) : null };
}

/** The ladder that a kind uses now: its ratings find opponents, and its matches move them. With `rated: false` they move none, so it can be one with another referee. */
export const ladderOf = (store: Store, kind: RoomKind) => (kind.ladder ? rulesOf(store).ladders.find(({ key, off, referee }) => key === kind.ladder && !off && (kind.rated === false || referee === judgeOf(kind))) : undefined);
export const isRanked = (store: Store, kind: RoomKind) => kind.rated !== false && !!ladderOf(store, kind);
const endingOf = ({ outcome_json }: Pick<Row, "outcome_json">): Ending => {
  const { seats: _, gone: _gone, used: _used, ...ending } = JSON.parse(outcome_json!) as Outcome;
  return ending;
};
/** The room is over. Its row stays for 7 days, for the same two again. One that waited for the server keeps the end that it had, so nothing stays longer than 7 days after the match. */
function close(store: Store, row: Row, outcome: Outcome) {
  if (row.state !== "waits") counted(store, row, -1);
  for (const { player } of seatsOf(store, row.id)) noNews(store, player, row.id); // Before the result, which has the same key.
  store.all("UPDATE room SET state = 'over', code = NULL, data_json = NULL, against_json = NULL, outcome_json = ?, ends = ? WHERE id = ?", JSON.stringify(outcome), Math.min(row.state === "waits" ? row.ends : Infinity, Date.now() + ROOMS.record.days * DAY), row.id);
}
/** Whose a match against what a player left behind was played with, for the developer's server. `player` is null once its owner took it back or is gone. */
function standInOf(store: Store, { against, against_of, against_json }: Row) {
  if (against === null) return {};
  const player = against ? (store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", against_of)[0]?.id ?? null) : null;
  const house = against_of === 0 ? (against_json ? (JSON.parse(against_json) as Against).house : (store.all<{ name: string }>("SELECT name FROM stand_in WHERE tag = ?", against)[0]?.name ?? null)) : null;
  return { stand_in: { seat: 1, player, house } };
}
function tellServer(store: Store, row: Row, { why, result }: Ending, now: number) {
  const kind = kindOf(store, row);
  queue(store, "room.finished", { room: row.id, kind: kind?.key ?? null, ref: row.ref, why, ranked: row.ranked === 1, players: seatsOf(store, row.id).map(({ id }) => id), result, referee: kind?.referee ?? null, ...standInOf(store, row) }, now);
}

/** What a room says at its end. One change, and once: a room that asks again gets the same answer. `later`: the day is full. */
export function roomOver(store: Store, id: string, verdict: Verdict, away: number[], used: Use, budget: Room, now: number): { ending: Ending; waits: boolean } | "later" | null {
  const row = liveRow(store, id);
  if (!row) return null;
  if (row.state === "waits" || row.state === "over") {
    // Its players left, or somebody closed it, before the room could say what it used. That still counts, once.
    const was = JSON.parse(row.outcome_json!) as Outcome;
    if (!was.used)
      store.change(now, () => {
        use(store, row, used, budget);
        store.all("UPDATE room SET outcome_json = ? WHERE id = ?", JSON.stringify({ ...was, used: true } satisfies Outcome), id);
      });
    return { ending: endingOf(row), waits: row.state === "waits" };
  }
  if (overBudget(store, budget, now)) return "later";
  return store.change(now, () => {
    use(store, row, used, budget);
    if (verdict.why !== "server") {
      const ending = settle(store, row, verdict, verdict.rules ? "rules" : "games", away, now);
      return { ending, waits: false };
    }
    const outcome: Outcome = { why: "server", counts: "later", result: verdict.result };
    store.all("UPDATE room SET state = 'waits', code = NULL, data_json = NULL, outcome_json = ?, ends = ? WHERE id = ?", JSON.stringify({ ...outcome, seats: namedIn(store, id), gone: verdict.gone, used: true } satisfies Outcome), Date.now() + ROOMS.record.days * DAY, id);
    counted(store, row, -1);
    tellServer(store, row, outcome, now);
    return { ending: outcome, waits: true };
  });
}
/** The seats that a result of the server names, also of players who were deleted since. */
const namedIn = (store: Store, id: string) => store.all<{ seat: number }>("SELECT seat FROM room_seat WHERE room = ? AND seat >= 0 ORDER BY seat", id).map(({ seat }) => seat);

/** Ratings, actions, the tournament and the news of one match. `by`: who judged. What games agree on can be made up, and what the developer's server says can't, at the end or move by move. Call it only inside `store.change`. */
function settle(store: Store, row: Row, { why, result, gone, disputed }: Verdict, by: "games" | "server" | "rules", away: number[], now: number): Ending {
  const [byServer, trusted] = [by === "server", by !== "games"];
  const kind = kindOf(store, row);
  const seated = seatsOf(store, row.id);
  let ending: Ending = { why, counts: !!result && !!kind && kind.referee !== "none", result };
  const [match, game] = isCup(row) ? [row.ref!.slice(CUP.length, row.ref!.lastIndexOf(":")), Number(row.ref!.slice(row.ref!.lastIndexOf(":") + 1))] : [null, 0];
  if (match && why === "empty" && row.state === "open") {
    const [one, other] = seated.filter(({ seat }) => !away.includes(seat));
    if (one && !other) waitedAlone(store, match, one.player);
  }
  if (match && result) {
    const first = result.filter(({ place }) => place === 1);
    // Only the server decides a match with prizes, whatever its kind says by now.
    const said = trusted && matchResult(store, match, { game, winner: first.length === 1 ? (seated.find(({ seat }) => seat === first[0]!.seat)?.player ?? null) : null }, now);
    if (!said || "refused" in said) ending = { ...ending, counts: false, result: null };
  }
  const found = kind && kind.rated !== false && row.ranked ? ladderOf(store, kind) : undefined;
  // The kind can have another referee since the match began, and what games agreed on never moves a ladder of the server.
  const ladder = found?.referee === "server" && !trusted ? undefined : found;
  let moved: number | null = null;
  const stands: StandsIn | undefined = row.against !== null && row.against_json ? { seat: 1, ...sideOf(store, seated[0]?.player, row.against, row.against_of, JSON.parse(row.against_json) as Against), moved: (rating) => (moved = rating) } : undefined;
  if (ending.counts && ladder) ending.ratings = rate(store, ladder, row.id, seated.map((one) => ({ ...one, writes: one.restricted === null })), result!, now, stands);
  if (stands) foughtAgainst(store, { tag: row.against!, owner: row.against_of, place: ending.result?.find(({ seat }) => seat === stands.seat)?.place ?? null, rating: moved, kind: kind?.key ?? "" }, now);
  if (ladder && disputed.length) dispute(store, ladder, seated.filter(({ seat, restricted }) => disputed.includes(seat) && restricted === null).map(({ player }) => player), now);
  for (const { seat, player, restricted } of seated) if (!gone.includes(seat) && restricted === null) playedToday(store, player);
  close(store, row, { ...ending, used: true }); // `roomOver` counted it, also before the server answered.
  if (ending.counts && kind!.counts_as) {
    const { played, won } = kind!.counts_as;
    for (const { seat, id, restricted } of seated) {
      if (gone.includes(seat) || restricted !== null) continue;
      const names = [played, ...(ending.result!.some((one) => one.seat === seat && one.place === 1) ? [won] : [])].filter((name) => name !== undefined);
      if (!names.length) continue;
      const actions = [...new Set(names)].map((name) => ({ name, amount: names.filter((one) => one === name).length }));
      const event = { player: id, key: `room ${row.id}`, at: now, actions, ...(!trusted && { by_game: true }) } as Parameters<typeof decide>[1];
      const answer = decide(store, event, now);
      if ("duplicate" in answer && answer.duplicate) continue;
      if (trusted) {
        countAnswer(store, answer);
        if (byServer) log(store, event, answer, now); // Players start the others by themselves, so many matches would push out what the server sent: log.ts.
        if (!("refused" in answer)) for (const { name, amount } of actions) store.did(name, amount);
      }
    }
  }
  // Who went before the end did not finish it. For a match that waited for the server, the room said who that was.
  const left = [...gone, ...(row.outcome_json ? ((JSON.parse(row.outcome_json) as Outcome).gone ?? []) : [])];
  if (ending.result) store.under("invites", () => metTogether(store, seated.filter(({ seat }) => !left.includes(seat)).map(({ player }) => player), now));
  // An open room that nobody came to is no news, unless the server made it.
  if (!byServer && (row.state !== "open" || row.payer === "server")) tellServer(store, row, ending, now);
  if (ending.result) for (const { seat, player } of seated) if (byServer || away.includes(seat)) news(store, "result", player, row.id, kind?.key ?? "", { place: ending.result.find((one) => one.seat === seat)?.place ?? null }, now);
  return ending;
}

/** The same players again, in a new room that starts as a private one does: it never moves a rating. `seats`: who is still there. */
export function rematch(store: Store, id: string, seats: number[], budget: Room, now: number): Refusal | { room: string } {
  const row = liveRow(store, id);
  if (!row || row.state !== "over" || row.payer === "server" || row.against !== null) return { refused: "no_room" };
  const kind = kindOf(store, row);
  if (!kind || kind.off) return { refused: "unknown_room_kind" };
  if (lacksRules(store, kind)) return { refused: "rules_missing" };
  const next = roomIdOf(store, "again", id);
  const friends = hasParty(store, id, BEGAN, FRIENDS);
  if (roomRow(store, next)) return { room: next };
  const players = seatsOf(store, id).filter(({ seat }) => seats.includes(seat));
  if (players.some(({ restricted }) => restricted !== null)) return { refused: "player_restricted" };
  if (players.length < seats.length) return { refused: "no_room" };
  if (players.some(({ player }) => hasMost(store, player, kind, false))) return { refused: "too_many_rooms" };
  if (isFull(store, row.payer, kind)) return { refused: "rooms_full" };
  return partCall(store, budget, "rooms", row.payer, now, () => {
    put(store, { id: next, kind, payer: row.payer, private: friends, ends: Date.now() + waitsFor(kind, row.payer === "guest"), seats: players.map(({ player, seat }) => ({ player, seat, party: friends ? FRIENDS : STRANGERS })) });
    return { room: next };
  });
}

/* ---- The setup. ---- */

/** Checks room kinds and ladders with the whole setup as it will be. */
function check(sent: Parameters<NonNullable<PartLife["check"]>>[1], after: Whole): Refused | null {
  if (!sent.rooms && !sent.ladders && !sent.boards) return null;
  const { rooms, ladders, boards } = after;
  for (const { key, ladder, ...kind } of rooms) {
    if (!ladder) continue;
    const found = ladders.find((one) => one.key === ladder);
    if (!found) return { refused: "unknown_ladder", room: key, name: ladder };
    if (kind.rated !== false && found.referee !== judgeOf(kind)) return { refused: "ladder_referee", room: key, name: ladder };
  }
  for (const [i, { key, off, board: name, referee }] of ladders.entries()) {
    const wrong = (because: string): Refused => ({ refused: "wrong_board", ladder: key, board: name, because });
    // Without the ladders: every board of a ladder belongs to one.
    const plain = plainBoard({ boards, ladders: [] }, name);
    if (plain?.because === "archived" && off) continue; // Nothing changes that board any more.
    if (plain) return { ...plain, ladder: key };
    if (ladders.slice(0, i).some((one) => one.board === name)) return wrong("ladder");
    const board = boards.find((one) => one.key === name)!;
    if (board.mode !== "latest") return wrong("mode");
    if (board.order !== "high") return wrong("order");
    if (board.ties === "tiebreak") return wrong("ties");
    if (board.run_code || board.signed || board.proof || board.least != null || board.most != null) return wrong("limits");
    // Two players can agree on a result that never was, so nothing that is worth something comes from it.
    if (referee === "agree" && board.prizes.length) return wrong("prizes");
    if (referee === "agree" && board.steam) return wrong("steam");
  }
  return null;
}
/** Whether a ladder shows its ratings on this board. No other score gets on it. */
export const isOfLadder = (store: Store, board: string) => store.extras && rulesOf(store).ladders.some((one) => one.board === board);
/** Whether two games that agree can make up what is on this board. */
export const isAgreed = (store: Store, board: string) => store.extras && rulesOf(store).ladders.some((one) => one.board === board && one.referee === "agree");

const span = (seconds: number) => (seconds % 86_400 === 0 ? `${seconds / 86_400} day${seconds === 86_400 ? "" : "s"}` : `${seconds} seconds`);
const REFEREE = { none: "No result counts.", agree: "The result counts when all players' games report the same.", server: "Your server decides the result.", rules: "Your server or your module judges each move and says who won." };
function kindInWords(one: RoomKind): string {
  if (one.off) return "Off: no new room of this kind. Matches that run go on.";
  if (!one.seats) return `Rooms for \`${one.key}\`.`;
  const { seats, moves, turn_seconds, round_seconds, rounds, away_seconds, when_left, matchmaking, ladder, counts_as, referee, stand_ins } = one;
  return [
    `A match for ${seats.least === seats.most ? seats.most : `${seats.least} to ${seats.most}`} players.`,
    moves === "turns" ? `They take turns of ${span(turn_seconds!)}.` : moves === "together" ? `All move at the same time, in ${span(round_seconds!)}.` : "Everyone can move at any time.",
    `It has ${rounds === 1 ? "one round" : `up to ${rounds} rounds`}${round_seconds !== null && moves !== "together" ? ` of ${span(round_seconds)}` : ""}.`,
    away_seconds === null ? `No one has to stay connected, and ${missesOf(one) === 1 ? "a missed turn ends a seat" : `${missesOf(one)} missed turns in a row end a seat`}.` : `A player who loses the connection has ${away_seconds} seconds to come back.`,
    when_left === "stop" ? "When a player leaves, the match doesn't count." : "When a player leaves, the others play on.",
    REFEREE[referee],
    ...(ladder ? [one.rated === false ? `The ratings of \`${ladder}\` find opponents, and no match moves them.` : `Matches with strangers and those of your server move the ratings of \`${ladder}\`.`] : []),
    ...(counts_as ? [`Each match counts ${[counts_as.played && `\`${counts_as.played}\` for every player`, counts_as.won && `\`${counts_as.won}\` for the winner`].filter(Boolean).join(", and ")}.`] : []),
    matchmaking ? `Players can wait up to ${matchmaking.wait_seconds} seconds for others${matchmaking.wait_days ? `, or up to ${span(matchmaking.wait_days * 86_400)} with the game closed` : ""}.` : "Players meet by a code, or your server puts them together.",
    ...(stand_ins ? [`Players can leave something behind for ${span(stand_ins.keep_days * 86_400)}, and others play against it while they are away. A player is offered up to ${stand_ins.offer}.`] : []),
  ].join(" ");
}

const ladderInWords = ({ board, referee, off }: Ladder) =>
  off ? "Off: no match moves a rating. The ratings stay." : `Ratings from matches, on the board \`${board}\`. A player starts at ${LADDER.start.toLocaleString("en-US")}.${referee === "agree" ? " Two players can agree on a false result, so it gives no prizes." : ""}`;
/** Both lists as the pages of the app show them. */
export const roomsForPage = ({ rooms, ladders }: Pick<Rules, "rooms" | "ladders">) => ({
  rooms: rooms.map((one) => ({ ...sentListed(one), reads: kindInWords(one) })),
  ladders: ladders.map((one) => ({ ...sentListed(one), reads: ladderInWords(one) })),
});

/* ---- The life of the data. ---- */

const ratings = z.strictObject({
  ratings_of: z.string().max(200),
  ratings: z.array(z.strictObject({ ladder: z.string().max(64), rating: z.int().min(0).max(1e6), games: z.int().min(0).max(1e9), period: z.string().max(40), disputes: z.int().min(0).max(1e9), at: z.iso.datetime({ offset: true }) })).max(10),
});
const played = z.strictObject({ played_of: z.string().max(200), day: z.iso.date() });
const PIECE = 500; // Rooms of one step of the clean-up.

export const roomsLife: PartLife = {
  check: (_store, sent, after) => check(sent, after),
  words: {
    rooms: (one) => kindInWords(one as RoomKind),
    ladders: (one) => ladderInWords(one as Ladder),
  },
  remove(store, player) {
    // Also to the rooms that are over: their record stands for a day more.
    for (const { room, seat } of store.all<{ room: string; seat: number }>("SELECT room, seat FROM room_seat WHERE player = ? AND seat >= 0", player)) word(store, room, "forget", seat);
    if (store.extras && hasLine(store)) for (const { handle } of store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", player)) word(store, "line", "drop", handle);
    store.all("DELETE FROM room_seat WHERE player = ?", player);
    store.all("DELETE FROM rating WHERE player = ?", player);
  },
  merge(store, guest, stays, now) {
    // One person against themself: a match that began counts for nobody, and one that begins later moves no rating. The seat of the guest goes with the guest.
    for (const row of store.all<Row>("SELECT * FROM room WHERE state IN ('running', 'waits') AND id IN (SELECT a.room FROM room_seat a JOIN room_seat b ON b.player = ? AND b.room = a.room AND b.seat >= 0 WHERE a.player = ? AND a.seat >= 0)", stays, guest)) closeRow(store, row, now);
    store.all("UPDATE room SET ranked = 0 WHERE ranked = 1 AND id IN (SELECT a.room FROM room_seat a JOIN room_seat b ON b.player = ? AND b.room = a.room WHERE a.player = ?)", stays, guest);
    store.all("UPDATE OR IGNORE room_seat SET player = ? WHERE player = ?", stays, guest);
    store.all("UPDATE player SET played_day = g.day FROM (SELECT played_day AS day FROM player WHERE number = ?1) AS g WHERE number = ?2 AND g.day > ifnull(player.played_day, '')", guest, stays);
    // Two ratings don't add up. The one with more games stays, whatever `keep` says, and disputes stay as many as the worse of the two has.
    store.all(
      `INSERT INTO rating (player, ladder, rating, games, period, disputes, at) SELECT ?1, ladder, rating, games, period, disputes, at FROM rating WHERE player = ?2
       ON CONFLICT DO UPDATE SET rating = iif(excluded.games > games, excluded.rating, rating), period = iif(excluded.games > games, excluded.period, period), at = iif(excluded.games > games, excluded.at, at),
         games = max(games, excluded.games), disputes = max(disputes, excluded.disputes)`,
      stays,
      guest,
    );
  },
  // By our clock, as the rooms themselves.
  clean(store, now) {
    const over = store.all<Row>(`SELECT * FROM room WHERE ends <= ? LIMIT ${PIECE}`, now - store.offset);
    const ids = JSON.stringify(over.map(({ id }) => id));
    // The room itself only begins with the first connection. So when nobody came, the server hears it from here.
    for (const row of over) if (row.state === "open" && row.payer === "server" && !isCup(row)) tellServer(store, row, EMPTY, now);
    if (over.length) for (const [table, key] of [["room_seat", "room"], ["room", "id"]] as const) store.all(`DELETE FROM ${table} WHERE ${key} IN (SELECT value FROM json_each(?))`, ids);
    if (over.length) store.openRooms = undefined;
    return over.length === PIECE;
  },
  copy(store, player) {
    const rooms = store.all<{ room: string; kind: number; seat: number; made: number; result: string | null }>(
      "SELECT room, kind, seat, made, json_extract(outcome_json, '$.result') AS result FROM room_seat JOIN room ON id = room WHERE player = ? AND seat >= 0 ORDER BY state = 'over', made DESC, room",
      player,
    );
    store.use("requests", Math.min(rooms.length, ROOMS.copied)); // Each is then asked for the moves: worker/live.ts.
    const held = heldRatings(store, player, true);
    const [who] = store.all<{ day: string | null }>("SELECT played_day AS day FROM player WHERE number = ?", player);
    return {
      ...(who?.day && { played_day: who.day }),
      ...(held.length && { ratings: held }),
      ...(rooms.length && { rooms: rooms.map(({ made, kind, result, ...one }) => ({ ...one, kind: kindOf(store, { kind })?.key ?? null, made_at: iso(made), place: result ? ((JSON.parse(result) as RoomResult).find(({ seat }) => seat === one.seat)?.place ?? null) : null })) }),
    };
  },
  playerLines(store, player) {
    if (!store.extras) return [];
    const { ladders } = rulesOf(store);
    const rows = store.all<{ ladder: number; rating: number; games: number; period: string; disputes: number; at: number }>("SELECT ladder, rating, games, period, disputes, at FROM rating WHERE player = ? ORDER BY ladder", player);
    const [{ id, day }] = store.all<{ id: string; day: string | null }>("SELECT external_id AS id, played_day AS day FROM player WHERE number = ?", player) as [{ id: string; day: string | null }];
    return [
      ...(day === null ? [] : [{ played_of: id, day }]), // Or the clean-up after a restore would take whoever only plays matches.
      ...(rows.length ? [{ ratings_of: id, ratings: rows.flatMap(({ ladder, at, ...row }) => ladders.filter(({ id }) => id === ladder).map(({ key }) => ({ ladder: key, ...row, at: iso(at) }))) }] : []),
    ];
  },
  shapes: [ratings, played],
  restore(store, line) {
    const was = played.safeParse(line);
    if (was.success) {
      store.all("UPDATE player SET played_day = ?1 WHERE external_id = ?2 AND ifnull(played_day, '') < ?1", was.data.day, was.data.played_of);
      return true;
    }
    const said = ratings.safeParse(line);
    if (!said.success) return false;
    const player = numberOf(store, said.data.ratings_of);
    const { ladders } = rulesOf(store);
    if (player !== undefined)
      for (const { ladder: key, at, ...row } of said.data.ratings) {
        const ladder = ladders.find((one) => one.key === key);
        if (ladder) store.all("INSERT INTO rating (player, ladder, rating, games, period, disputes, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, ladder.id, row.rating, row.games, row.period, row.disputes, Date.parse(at));
      }
    return true;
  },
  // A word on its way is not due, or the alarm would take it for work that nobody does. It is looked at again after a while, for when the object stopped before it arrived.
  due: (store, now) => store.all<{ due: number | null }>("SELECT min(iif(ref IN (SELECT value FROM json_each(?)), ?, due)) AS due FROM timer WHERE kind = 'room'", JSON.stringify([...(sending.get(store) ?? [])]), now + AGAIN)[0]!.due,
};
