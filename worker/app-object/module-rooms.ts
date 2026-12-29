import { NEAR_WARNING } from "../consent";
import type { ModuleCan, ModuleRooms } from "../contract";
import type { Room } from "../guard";
import { moduleRoom } from "../live";
import type { Near, Opened, Opening, RoomModule, RoomPlace, RoomReport } from "../module-room-shapes";
import { MODULE_ROOMS } from "../numbers";
import type { NewModuleRoom } from "../schemas";
import { MINUTE, dateOf } from "./day";
import { scoreLine } from "./made";
import { resultHook } from "./outbox";
import type { ModuleRoomKind, PartLife } from "./parts";
import { isGone, isRestricted, playedToday } from "./player";
import { type Refusal, brake, oneCall, overBudget } from "./score";
import { type Rules, rulesOf, sentListed } from "./setup";
import { DAY, type Store, iso, numberOf } from "./store";

/**
 * What the app knows of the rooms that the developer's module runs: which there are, and who has a ticket for one. What happens in one stays in the room: worker/module-room.ts.
 * The rows say themselves what a room still has to hear, by `word` and `due`. So a word outlives a failure, a full day and a kind that is gone from the setup.
 * `who` is how the module knows somebody, and `external_id` whose place it is now. A merge changes only that.
 */

type Row = { id: string; key: string; asked: string; kind: string; near: Near | null; over: number; version: string; opened: number; word: string | null; due: number | null; owes: number | null; fault_json: string | null; made: number; ends: number };
/** `gone`: they go, and so does the row. `left`: they are out of this room for good, and stay in the app. `cut`: only their older tickets end. */
type Guest = { room: string; who: string; external_id: string; since: number; word: "gone" | "left" | "cut" | null; at: number | null; due: number | null };

const AGAIN = MINUTE; // A word that did not arrive.
const OPENS = 2 * MINUTE; // How long a room whose `open` got no answer waits for the same call.
const LONGEST = 30_000; // For one answer of a room.
const AT_ONCE = 200; // Rooms in one round.
const LIFE = (MODULE_ROOMS.days + MODULE_ROOMS.owed + 1) * DAY;
const FOLLOW = "follow ";
const STAYS = "ifnull(word, '') NOT IN ('gone', 'left')";

const roomOf = (store: Store, key: string) => store.all<Row>("SELECT * FROM module_room WHERE key = ?", key)[0];
/** One that is open and does not have to end. */
const openRoomOf = (store: Store, key: string) => [roomOf(store, key)].find((row) => row?.opened && row.word !== "end");
const placeOf = ({ id, near }: Row): RoomPlace => ({ id, near });

/** The answer, or `otherwise` when it takes too long. */
export async function within<Said>(ms: number, asked: Promise<Said>, otherwise: Said): Promise<Said> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<Said>((done) => void (timer = setTimeout(() => done(otherwise), ms)));
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

/* ---- How many there are. Kept in memory, or each new room would read all of them. ---- */

const counts = new WeakMap<Store, { open: number; owing: number; at: number }>();
function placesOf(store: Store) {
  const is = counts.get(store);
  const full = is && (is.open >= MODULE_ROOMS.rooms.open || is.owing >= MODULE_ROOMS.rooms.owing);
  if (is && Date.now() < is.at + (full ? MINUTE : 60 * MINUTE)) return is;
  const [{ open, owing }] = store.all<{ open: number; owing: number }>("SELECT count(*) - count(owes) AS open, count(owes) AS owing FROM module_room") as [{ open: number; owing: number }];
  const now = { open, owing, at: Date.now() };
  counts.set(store, now);
  return now;
}
function count(store: Store, owes: number | null, by: 1 | -1) {
  const is = counts.get(store);
  if (is) is[owes === null ? "open" : "owing"] += by;
}
/** The room has nothing left, so nobody has a place in it. Call it only inside `store.change`. */
function drop(store: Store, id: string) {
  store.all("DELETE FROM module_guest WHERE room = ?", id);
  for (const { owes } of store.all<{ owes: number | null }>("DELETE FROM module_room WHERE id = ? RETURNING owes", id)) count(store, owes, -1);
}

/* ---- What they may use of a day. ---- */

/** Adds to what the rooms used today. Call it only inside `store.change`. */
const spent = (store: Store, now: number, rows: number, requests: number) =>
  store.all("INSERT INTO module_day (day, rows, requests) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET rows = rows + excluded.rows, requests = requests + excluded.requests", dateOf(now - store.offset), rows, requests);
/** Why no new room opens today, or null. They have a share of the day's rows and of its requests, apart from live rooms, and it grows with those two limits. What runs goes on. */
function overDay(store: Store, budget: Room, now: number): Refusal | null {
  const [used = { rows: 0, requests: 0 }] = store.all<{ rows: number; requests: number }>("SELECT rows, requests FROM module_day WHERE day = ?", dateOf(now - store.offset));
  const most = (n: number) => (n * MODULE_ROOMS.share) / 100;
  const today = store.today(now);
  // Asked as in `isUsed`: without a limit the line is no number, and nothing is past it.
  const full = used.rows >= most(budget.rows) || used.requests >= most(budget.requests) || today.rows_written >= scoreLine(store, budget, now, "server", today);
  return full ? { ...brake(store, now, "share_used", today.refused_json), part: "module_rooms" } : null;
}

/* ---- What the developer's server asks. ---- */

const moduleFor = (store: Store): RoomModule | undefined => {
  const [row] = store.all<{ hash: string; code: string; can_json: string }>("SELECT hash, code, can_json FROM module WHERE can_json ->> 'room' = 1");
  return row && { hash: row.hash, code: row.code, rules: (JSON.parse(row.can_json) as ModuleCan).rules };
};
const kindFor = (store: Store, key: string) => rulesOf(store).module_rooms.find((one) => one.key === key && !one.off);
/** Why this player gets no ticket, or null. */
const mayNot = (store: Store, player: string, now: number): Refusal | null =>
  isRestricted(store, player) ? { refused: "player_restricted", player } : isGone(store, player, now) ? { refused: "player_left_room", player } : null;
function plays(store: Store, player: string) {
  const number = numberOf(store, player);
  if (number !== undefined) playedToday(store, number);
}
const sit = (store: Store, room: string, player: string, now: number) => {
  store.all("INSERT INTO module_guest (room, who, external_id, since) VALUES (?1, ?2, ?2, ?3)", room, player, now);
  plays(store, player);
};

type Made = { id: string; place: RoomPlace; over: number; who: { [player: string]: string }; duplicate: boolean; opened: boolean };
/** The rows of a new room. With `opened` false the caller opens it next, also when the same call came before and got no answer. */
export function makeRoom(store: Store, { key, kind: name, data, players, near }: NewModuleRoom, budget: Room, now: number): Made | Refusal {
  const no = overBudget(store, budget, now) ?? (roomOf(store, key) ? null : overDay(store, budget, now)); // The same call again finds its room on a full day too.
  if (no) return no;
  return oneCall<Made | Refusal>(store, { call: "module_room" }, budget, now, () => {
    const ids = players.map(({ player }) => player);
    const asked = store.hash(`module room ${JSON.stringify([name, data, near ?? null, ids])}`);
    const row = roomOf(store, key);
    if (row && (row.asked !== asked || row.word === "end")) return { refused: "module_room_key_taken" };
    // In a new room everybody has the name that they were sent with.
    const who = Object.fromEntries(ids.map((id) => [id, id]));
    const stays = row && new Set(store.all<{ who: string }>(`SELECT who FROM module_guest WHERE room = ? AND ${STAYS}`, row.id).map((one) => one.who));
    const left = stays && ids.find((id) => !stays.has(id));
    if (left !== undefined) return { refused: "player_left_room", player: left };
    if (row?.opened) return { id: row.id, place: placeOf(row), over: row.over, who, duplicate: true, opened: true };

    const kind = kindFor(store, name);
    if (!kind) return { refused: "unknown_module_room_kind" };
    if ((kind.place === "near") !== (near !== undefined)) return { refused: "near_needed" };
    if (!store.loader) return { refused: "module_off" };
    const module = moduleFor(store);
    if (!module) return { refused: "module_no_room" };
    if (!resultHook(store)) return { refused: "no_result_webhook" };
    for (const id of ids) {
      const no = mayNot(store, id, now);
      if (no) return no;
    }
    const due = Date.now() + OPENS;
    if (row) {
      // An older `open` may have arrived all the same, with an older module. So nobody knows the version, and a word to follow goes to it in any case.
      store.all("UPDATE module_room SET version = '', over = ?, due = ? WHERE id = ?", kind.close.over, due, row.id);
      return { id: row.id, place: placeOf(row), over: kind.close.over, who, duplicate: true, opened: false };
    }
    const { open, owing } = placesOf(store);
    if (open >= MODULE_ROOMS.rooms.open || owing >= MODULE_ROOMS.rooms.owing) return { refused: "too_many_module_rooms" };
    const id = crypto.randomUUID();
    store.all(
      "INSERT INTO module_room (id, key, asked, kind, near, over, version, due, made, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, key, asked, name, near ?? null, kind.close.over, module.hash, due, Date.now(), Date.now() + LIFE,
    );
    count(store, null, 1);
    for (const player of ids) sit(store, id, player, now);
    spent(store, now, 5 + 3 * ids.length, 1); // By our count: these rows, with their indexes.
    return { id, place: { id, near: near ?? null }, over: kind.close.over, who, duplicate: false, opened: false };
  });
}

const opening = new WeakMap<Store, Map<string, Promise<Refusal | null>>>();
const telling = new WeakMap<Store, Map<string, Promise<number>>>();
function mapOf<Value>(all: WeakMap<Store, Map<string, Value>>, store: Store) {
  const is = all.get(store) ?? new Map<string, Value>();
  all.set(store, is);
  return is;
}

/** Opens a room that has its rows. Null: it is open. Two calls at the same moment share one answer. `write`: how the app writes. */
export function openRoom(env: Env, app: string, store: Store, id: string, { key, kind: name, data }: NewModuleRoom, write: (run: () => Refusal | null) => Promise<Refusal | null>): Promise<Refusal | null> {
  const busy = mapOf(opening, store);
  const before = busy.get(id);
  if (before) return before;
  const [row, kind, module] = [roomOf(store, key), kindFor(store, name), moduleFor(store)];
  if (row?.id !== id || !kind || !module) return Promise.resolve({ refused: "module_silent" });
  const object = moduleRoom(env, placeOf(row));
  const { close, messages, message_bytes } = kind;
  const first: Opening = { app: { id: app, jurisdiction: "eu" }, place: placeOf(row), key, kind: name, closes: close, messages, message_bytes, module, data };
  const run = (async () => {
    const said = await within<Opened | null>(LONGEST, object.open(first).catch(() => null), null);
    return write(() => store.change(store.now(), () => opened(store, id, said, () => void object.end().catch(() => {}))));
  })().finally(() => busy.delete(id));
  busy.set(id, run);
  return run;
}
/** What the answer of the room changes. `end`: for a room whose row went while it opened. */
function opened(store: Store, id: string, said: Opened | null, end: () => void): Refusal | null {
  const [row] = store.all<Row>("SELECT * FROM module_room WHERE id = ?", id);
  if (!row) {
    end();
    return { refused: said === "failed" ? "module_failed" : "module_silent" };
  }
  if (said === null) return { refused: "module_silent" }; // It can be open all the same. The same call finds out, or `due` ends it.
  if (said === "failed") {
    drop(store, id);
    return { refused: "module_failed" };
  }
  store.all("UPDATE module_room SET opened = 1, due = iif(word IS NULL, NULL, ?) WHERE id = ?", Date.now(), id);
  store.words = true; // Somebody may have left meanwhile.
  return row.word === "end" ? { refused: "no_module_room" } : null;
}

/** The room that has to hear of a new version before somebody gets a ticket for it. */
export const followsFirst = (store: Store, key: string) => {
  const row = openRoomOf(store, key);
  return row?.word?.startsWith(FOLLOW) ? row.id : null;
};
/** A room that runs goes on when the day is full, also for somebody who is new in it. */
export function ticketFor(store: Store, key: string, player: string, now: number): { place: RoomPlace; over: number; who: string } | Refusal {
  const row = openRoomOf(store, key);
  if (!row) return { refused: [roomOf(store, key)].some((one) => one && one.word !== "end") ? "module_silent" : "no_module_room" };
  if (row.word) return { refused: "module_silent" };
  const no = mayNot(store, player, now);
  if (no) return no;
  const said = (who: string) => ({ place: placeOf(row), over: row.over, who });
  const [has] = store.all<{ who: string }>(`SELECT who FROM module_guest WHERE room = ? AND external_id = ? AND ${STAYS}`, row.id, player);
  if (has) return store.change(now, () => (plays(store, player), said(has.who)));
  if (store.all("SELECT 1 FROM module_guest WHERE room = ?1 AND (external_id = ?2 OR who = ?2)", row.id, player).length) return { refused: "player_left_room", player };
  if (store.all<{ n: number }>("SELECT count(*) AS n FROM module_guest WHERE room = ?", row.id)[0]!.n >= MODULE_ROOMS.players) return { refused: "module_room_full" };
  return store.change(now, () => (sit(store, row.id, player, now), spent(store, now, 4, 1), said(player)));
}

/** Takes the tickets of one player back, or with `gone` takes them out of the room for good. `room` is null where there is nothing to say. */
export function cutRoom(store: Store, key: string, player: string, gone: boolean, now: number): { room: string | null } | Refusal {
  const row = roomOf(store, key);
  if (!row || row.word === "end") return { refused: "no_module_room" };
  const said = store.change(now, () =>
    gone
      ? store.all(`UPDATE module_guest SET word = iif(word = 'gone', 'gone', 'left'), due = ?1 WHERE room = ?2 AND external_id = ?3 AND (due IS NOT NULL OR ${STAYS}) RETURNING 1`, Date.now(), row.id, player)
      : store.all(`UPDATE module_guest SET word = 'cut', at = ?1, due = ?1 WHERE room = ?2 AND external_id = ?3 AND ${STAYS} RETURNING 1`, Date.now(), row.id, player),
  );
  if (said.length) store.words = true;
  return { room: said.length ? row.id : null };
}
/** Whether somebody in this room still waits for a word to arrive. */
export const waitsIn = (store: Store, room: string, player: string) => store.all("SELECT 1 FROM module_guest WHERE room = ? AND external_id = ? AND due IS NOT NULL", room, player).length > 0;

export function endRoom(store: Store, key: string, now: number): { room: string } | Refusal {
  const row = roomOf(store, key);
  if (!row) return { refused: "no_module_room" };
  store.change(now, () => endThem(store, row.id));
  return { room: row.id };
}
/** All of them, or one. Call it only inside `store.change`. */
export function endThem(store: Store, id: string | null = null) {
  if (store.all("UPDATE module_room SET word = 'end', due = ?1 WHERE ifnull(?2, id) = id RETURNING 1", Date.now(), id).length) store.words = true;
}
export const hasRooms = (store: Store) => store.all("SELECT 1 FROM module_room LIMIT 1").length > 0;
export const hasRoom = (store: Store, id: string) => store.all("SELECT 1 FROM module_room WHERE id = ?", id).length > 0;
/** Null: there is none, or it is over. "opening": its module has not answered to `open` yet, so a question waits. */
export function roomPlace(store: Store, key: string): RoomPlace | "opening" | null {
  const row = roomOf(store, key);
  return !row || row.word === "end" ? null : row.opened ? placeOf(row) : "opening";
}

/** The rooms with another version go on with the one of now. The word names it, so that a later upload that keeps older rooms as they are is never told to them. */
export function followRooms(store: Store, now: number) {
  const module = moduleFor(store);
  if (!module) return;
  store.change(now, () => {
    if (store.all("UPDATE module_room SET word = ?1, due = iif(opened, ?2, due) WHERE version <> ?3 AND ifnull(word, '') <> 'end' RETURNING 1", FOLLOW + module.hash, Date.now(), module.hash).length) store.words = true;
  });
}

/** For the page. Counts, and never a room or a player. */
export function roomCounts(store: Store): ModuleRooms {
  const [row] = store.all<{ open: number; waiting: number; since: number | null }>("SELECT count(*) - count(owes) AS open, count(owes) AS waiting, min(owes) AS since FROM module_room WHERE opened = 1");
  const [last] = store.all<{ fault_json: string }>("SELECT fault_json FROM module_room WHERE fault_json IS NOT NULL ORDER BY fault_json ->> 'at' DESC LIMIT 1");
  return { open: row!.open, results: { waiting: row!.waiting, since: row!.since === null ? null : iso(row!.since) }, fault: last ? (JSON.parse(last.fault_json) as ModuleRooms["fault"]) : null };
}

/* ---- What a room says. ---- */

/** Null: there is no such room, or it has to end, and it throws away what it has. */
export function report(store: Store, id: string, { rows, requests, busy, owes, fault, over }: RoomReport, now: number): { ok: true } | null {
  const [row] = store.all<Row>("SELECT * FROM module_room WHERE id = ?", id);
  return store.change(now, () => {
    if (rows) store.book(null, rows);
    if (rows || requests) spent(store, now, rows, requests);
    store.use("requests", requests);
    store.use("busy_ms", busy);
    if (!row || row.word === "end") return null;
    if (over) drop(store, id);
    else {
      const was = row.fault_json ? (JSON.parse(row.fault_json) as { because: string }).because : null;
      if ((row.owes === null) !== (owes === null)) (count(store, row.owes, -1), count(store, owes, 1));
      if (row.owes !== owes || was !== fault) store.all("UPDATE module_room SET owes = ?, fault_json = ? WHERE id = ?", owes, was === fault ? row.fault_json : fault && JSON.stringify({ at: iso(Date.now()), because: fault }), id);
    }
    return { ok: true as const };
  });
}
/** The webhook for a result, or null where the room has to throw it away. Nobody hears of a match while somebody who left it is still in its result. */
export function hookFor(store: Store, id: string) {
  const [row] = store.all<Row>("SELECT * FROM module_room WHERE id = ?", id);
  if (!row || row.word === "end") return null;
  const leaves = store.all("SELECT 1 FROM module_guest WHERE room = ? AND word IN ('gone', 'left') AND due IS NOT NULL", id).length > 0;
  return leaves ? ("later" as const) : { hook: resultHook(store) };
}

/* ---- What the rooms have to hear. ---- */

/** A player goes, or is only kept. `at`: for an id without a player, only the tickets from before the deletion. Call it only inside `store.change`. */
export function leaveRooms(store: Store, player: string, at = Number.MAX_SAFE_INTEGER) {
  if (store.all("UPDATE module_guest SET word = 'gone', due = ?1 WHERE external_id = ?2 AND (since <= ?3 OR word = 'gone') RETURNING 1", Date.now(), player, at).length) store.words = true;
}
/** The rooms that this player left, and that did not say yes yet. */
export const leaving = (store: Store, player: string) => store.all<{ room: string }>("SELECT DISTINCT room FROM module_guest WHERE external_id = ? AND word = 'gone'", player).map(({ room }) => room);
/** Since when somebody whom we may not know otherwise has a ticket. */
export const ticketSince = (store: Store, player: string) => store.all<{ since: number | null }>("SELECT min(since) AS since FROM module_guest WHERE external_id = ? AND ifnull(word, '') <> 'gone'", player)[0]!.since;
/** Every ticket of this player ends, and they stay in their matches. Says whether there was one. Call it only inside `store.change`. */
export function cutTickets(store: Store, player: string) {
  const had = store.all(`UPDATE module_guest SET word = 'cut', at = ?1, due = ?1 WHERE external_id = ?2 AND ${STAYS} RETURNING 1`, Date.now(), player).length > 0;
  if (had) store.words = true;
  return had;
}

/** When the first word is due, by our clock. One that is on its way comes again only after its time. */
export function wordsDue(store: Store): number | null {
  const ids = [...mapOf(telling, store).keys(), ...mapOf(opening, store).keys()];
  const busy = JSON.stringify(ids);
  const first = [
    ...store.all<{ due: number }>("SELECT due FROM module_room WHERE due IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY due LIMIT 1", busy),
    ...store.all<{ due: number }>("SELECT g.due FROM module_guest g CROSS JOIN module_room r ON r.id = g.room WHERE g.due IS NOT NULL AND opened = 1 AND g.room NOT IN (SELECT value FROM json_each(?)) ORDER BY g.due LIMIT 1", busy),
  ].map(({ due }) => due);
  if (ids.length) first.push(Date.now() + AGAIN);
  return first.length ? Math.min(...first) : null;
}

/** Takes the words that are due to their rooms. They stay inside Cloudflare, so they are no calls to the outside. `gone`: the app was emptied meanwhile. Says how many arrived. */
export async function sendWords(env: Env, store: Store, gone: () => boolean): Promise<number> {
  const now = Date.now();
  const due = store.all<{ id: string }>(
    `SELECT id FROM (SELECT id FROM module_room WHERE due <= ?1 ORDER BY due LIMIT ${AT_ONCE})
     UNION SELECT id FROM (SELECT r.id FROM module_guest g CROSS JOIN module_room r ON r.id = g.room WHERE g.due <= ?1 AND opened = 1 ORDER BY g.due LIMIT ${AT_ONCE})`,
    now,
  );
  return (await Promise.all(due.map(({ id }) => tell(env, store, id, gone)))).reduce((sum, n) => sum + n, 0);
}
/** All that one room has to hear, one word after the other. Whoever asks while it goes on waits for the same. */
export function tell(env: Env, store: Store, id: string, gone: () => boolean): Promise<number> {
  const busy = mapOf(telling, store);
  const run = busy.get(id) ?? tellAll(env, store, id, gone).finally(() => busy.delete(id));
  busy.set(id, run);
  return run;
}
const yes = (said: Promise<boolean>) => within(LONGEST, said.then((done) => done === true, () => false), false);
async function tellAll(env: Env, store: Store, id: string, gone: () => boolean) {
  await mapOf(opening, store).get(id)?.catch(() => {}); // Nobody can leave a room that is not there yet.
  for (let told = 0; ; told++) {
    if (gone() || store.away()) return told;
    const [row] = store.all<Row>("SELECT * FROM module_room WHERE id = ?", id);
    if (!row) return told;
    const isDue = row.due !== null && row.due <= Date.now();
    const room = moduleRoom(env, placeOf(row));
    const write = (run: () => void) => !gone() && !store.away() && store.change(store.now(), run);
    const later = () => store.all("UPDATE module_room SET due = ? WHERE id = ?", Date.now() + AGAIN, id);

    if (isDue && (row.word === "end" || !row.opened)) {
      const done = await yes(room.end());
      write(() => void (done ? drop(store, id) : later()));
      return told + Number(done);
    }
    if (!row.opened) return told;
    if (isDue && row.word) {
      const module = moduleFor(store);
      // Another version came since, which older rooms do not follow. This one is not here any more.
      const fits = row.word === FOLLOW + module?.hash;
      const done = !fits || (await yes(room.follow(module!)));
      write(() => {
        if (done && fits) store.all("UPDATE module_room SET version = ? WHERE id = ?", module!.hash, id);
        if (done) store.all("UPDATE module_room SET word = NULL, due = NULL WHERE id = ? AND word = ?", id, row.word);
        else later();
      });
      if (!done) return told;
      continue;
    }
    const guests = store.all<Guest>("SELECT * FROM module_guest WHERE room = ? AND due <= ?", id, Date.now());
    if (!guests.length) return told;
    const said = await Promise.all(guests.map(({ who, word, at }) => yes(word === "cut" ? room.cut(who, at!) : room.gone(who))));
    write(() =>
      guests.forEach(({ who, word, at }, i) => {
        // Only the word that was said: another one can have come meanwhile.
        if (!said[i]) store.all("UPDATE module_guest SET due = ? WHERE room = ? AND who = ?", Date.now() + AGAIN, id, who);
        else if (word === "gone") store.all("DELETE FROM module_guest WHERE room = ? AND who = ? AND word = 'gone'", id, who);
        else if (word === "left") store.all("UPDATE module_guest SET due = NULL WHERE room = ? AND who = ? AND word = 'left'", id, who);
        else store.all("UPDATE module_guest SET word = NULL, at = NULL, due = NULL WHERE room = ? AND who = ? AND word = 'cut' AND at = ?", id, who, at);
      }),
    );
  }
}

/** Before a deletion or a restore empties the app. It waits for the rooms, and one that does not answer finds out by its next report. Says where to go on, or null. */
export async function endRooms(env: Env, store: Store, after: string): Promise<string | null> {
  const rows = store.all<Row>("SELECT * FROM module_room WHERE id > ? ORDER BY id LIMIT ?", after, AT_ONCE);
  await Promise.all(rows.map((row) => yes(moduleRoom(env, placeOf(row)).end())));
  return rows.length === AT_ONCE ? rows.at(-1)!.id : null;
}

/* ---- The words, and the life of the data. ---- */

function kindInWords({ off, place, messages, message_bytes, close }: ModuleRoomKind) {
  if (off) return "Off: no new room of this kind. Rooms that are open go on.";
  return [
    "Your module runs the match and decides everything in it, and we tell the players nothing by ourselves.",
    place === "near" ? NEAR_WARNING : "The match is stored in the EU until it's over.",
    `A player can send ${messages} messages in ${MODULE_ROOMS.messages.seconds} seconds and ${(messages * MODULE_ROOMS.messages.hour).toLocaleString("en-US")} in an hour, of up to ${message_bytes.toLocaleString("en-US")} bytes each.`,
    `A connection closes with ${close.moved} when the player opens a newer one, ${close.over} when the room is over, ${close.noisy} after too many messages, and ${close.old} when the page has older rules.`,
  ].join(" ");
}
export const moduleRoomsForPage = ({ module_rooms }: Pick<Rules, "module_rooms">) => ({ module_rooms: module_rooms.map((one) => ({ ...sentListed(one), reads: kindInWords(one) })) });

const PIECE = 50; // Rooms of one step of the clean-up, each with up to 1,000 guests.
const idOf = "(SELECT external_id FROM player WHERE number = ?)";
export const moduleRoomsLife: PartLife = {
  words: { module_rooms: (one) => kindInWords(one as ModuleRoomKind) },
  remove(store, player) {
    for (const { id } of store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player)) leaveRooms(store, id);
  },
  merge(store, guest, stays) {
    // One person can't be there twice. Everywhere else the module goes on with the name that it knows.
    if (store.all(`UPDATE module_guest SET word = 'gone', due = ? WHERE external_id = ${idOf} AND room IN (SELECT room FROM module_guest WHERE external_id = ${idOf} AND ${STAYS}) RETURNING 1`, Date.now(), guest, stays).length) store.words = true;
    store.all(`UPDATE module_guest SET external_id = ${idOf} WHERE external_id = ${idOf} AND ${STAYS}`, stays, guest);
  },
  // The room says itself when it is over. This is for one that never did.
  clean(store, now) {
    const over = store.all<{ id: string }>(`SELECT id FROM module_room WHERE ends <= ? LIMIT ${PIECE}`, now - store.offset);
    for (const { id } of over) drop(store, id);
    return over.length === PIECE;
  },
  copy(store, player, byGame) {
    if (byGame) return {}; // We tell a player nothing about such a room.
    const rooms = store.all<{ room: string; kind: string; made: number }>(`SELECT key AS room, kind, made FROM module_guest JOIN module_room ON id = room WHERE external_id = ${idOf} ORDER BY made, key`, player);
    return rooms.length ? { module_rooms: rooms.map(({ made, ...one }) => ({ ...one, made_at: iso(made) })) } : {};
  },
};
