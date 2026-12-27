import { SAVES_OFF_DAYS } from "../end-dates";
import { MB } from "../numbers";
import type { SaveFrom, SaveInput } from "../schemas";
import { listDeleted } from "./erase";
import { type Holder, SAVE_SHARES, gameCall, guestNumber, no } from "./made";
import { SIGNED_IN, isGone, isRestricted, playerFor, whyNone } from "./player";
import { type Refusal, brake, overBudget, wrongTime } from "./score";
import { DAY, type Store, dateOf, iso, numberOf } from "./store";
import type { Room } from "../guard";

/**
 * Game saves: a player's progress, in a few named slots. We keep the text exactly as it was sent and never read it, so nothing here may be a proof of anything.
 * No log, webhook, page or tool of an agent has a slot or a text. The sums of the bytes in `meta` change only in this file.
 */

/** `bytes`: of one save. `guest`: of all saves together of a guest that a game made, because anybody can make one of those. */
export const SAVE_LIMITS = { slots: 5, bytes: 65_536, guest: 65_536 };
/** So many at once, and then one for each `every`. A flat wait would refuse the save when a player quits. */
const PACE = { atOnce: 10, every: 30_000 };
/** A save counts once for each started 16 KB. */
const UNIT = 16 * 1024;
/** What the game of one player can use of a day. */
const UNITS_A_DAY = 200;
const PIECE = 500; // Of saves that end, in one change.
export const TOLD_AT = 80; // Percent of the room. Creations take it too.

export type SaveOf = { id: string } | { holder: Holder };
type Meta = { saves: 0 | 1 | 2; saves_off: number | null; saves_room: number; saves_bytes: number; saves_guest_bytes: number; saves_cleared: number };
type Row = { slot: string; version: number; saved: number; bytes: number };
type Line = { slot: string; version: number; saved_at: string; bytes: number };
type Conflict = { version: number; saved_at: string | null; bytes: number };
export type SaveSaid = (Refusal & Partial<Conflict> & { retry_after?: number }) | Omit<Line, "slot">;

const metaOf = (store: Store) => store.all<Meta>("SELECT saves, saves_off, saves_room, saves_bytes, saves_guest_bytes, saves_cleared FROM meta")[0]!;
const told = ({ version, saved, bytes }: Omit<Row, "slot">) => ({ version, saved_at: iso(saved), bytes });
/** What the deleted list keeps of a slot. No id of a player has a space, so it never meets the line of a player. */
const slotHash = (store: Store, id: string, slot: string) => store.hash(`save ${id} ${slot}`);
/** No save of this slot from up to this moment may come back: the slot was deleted, or all saves were. `by`: only a deletion that arrived up to then. */
const goneAt = (store: Store, id: string, slot: string, by = Number.MAX_SAFE_INTEGER) =>
  Math.max(metaOf(store).saves_cleared, store.all<{ at: number }>("SELECT at FROM deleted WHERE hash = ? AND received <= ?", slotHash(store, id, slot), by)[0]?.at ?? 0);
const playerOf = (store: Store, who: SaveOf) => ("holder" in who ? guestNumber(store, who.holder) : numberOf(store, who.id));

/** How saves are set up. `ends`: when those that are left go, after saves were turned off. */
export function savesOf(store: Store): { from: SaveFrom | null; room_mb: number; bytes: number; guest_bytes: number; ends: number | null } {
  const { saves, saves_off, saves_room, saves_bytes, saves_guest_bytes } = metaOf(store);
  return {
    from: saves === 2 ? "game" : saves === 1 ? "server" : null,
    room_mb: saves_room,
    bytes: saves_bytes,
    guest_bytes: saves_guest_bytes,
    ends: !saves && saves_off !== null && saves_bytes ? saves_off + SAVES_OFF_DAYS * DAY : null,
  };
}

/** Whether the end of the saves has come. What the clean-up has not taken yet is not there for anybody. */
const isEnded = (store: Store, now: number) => {
  const { ends } = savesOf(store);
  return ends !== null && ends <= now;
};

/** On again before the end, everything that is left stays. After it `saveSetup` has removed the rest first. */
export function setSaves(store: Store, set: { from: SaveFrom; room_mb: number } | null, now: number) {
  if (set) store.all("UPDATE meta SET saves = ?, saves_room = ?, saves_off = NULL, saves_told = 0", set.from === "game" ? 2 : 1, set.room_mb);
  else store.all("UPDATE meta SET saves = 0, saves_off = ? WHERE saves > 0", now);
}

/** The bytes of the players that games made are counted apart. `device` changes in `leaveGuests` only while a player has a save, and the mark of a guest can. */
function resize(store: Store, device: number, bytes: number) {
  if (bytes) store.all("UPDATE meta SET saves_bytes = saves_bytes + ?, saves_guest_bytes = saves_guest_bytes + ?", bytes, device === 1 ? bytes : 0);
}
const deviceOf = (store: Store, player: number) => store.all<{ device: number }>("SELECT device FROM player WHERE number = ?", player)[0]?.device ?? 0;

/**
 * Saves one slot. `base` is the version that the game loaded, or 0 for a slot that it does not know: another one there is refused, and the game asks the player.
 * What is refused writes nothing and uses no part of the day. The same text again is no new save, whatever `base` says: the answer to the first one was lost.
 */
export function putSave(store: Store, who: SaveOf, slot: string, { base, data }: SaveInput, at: number, budget: Room, now: number): SaveSaid {
  const game = "holder" in who;
  const number = playerOf(store, who);
  if (game && number === undefined) return no(store, { refused: "bad_player_secret" });
  const { saves, saves_room, saves_bytes, saves_guest_bytes } = metaOf(store);
  if (game ? saves !== 2 : !saves) return no(store, { refused: "saves_off" });
  const bytes = new TextEncoder().encode(data).length;
  if (bytes > SAVE_LIMITS.bytes) return no(store, { refused: "save_too_large" });
  if (!game) {
    const late = wrongTime(at, now);
    if (late) return no(store, late);
    if (isGone(store, who.id, at) || (number === undefined && who.id.startsWith(SIGNED_IN))) return no(store, { refused: whyNone(store, who.id) });
  }

  const [player] = number === undefined ? [] : store.all<{ id: string; device: number; guest: number; pace: number; day: string | null; units: number }>("SELECT external_id AS id, device, guest, save_pace AS pace, save_day AS day, save_units AS units FROM player WHERE number = ?", number);
  const [old] = number === undefined ? [] : store.all<Omit<Row, "slot"> & { same: number }>("SELECT version, saved, bytes, data = ? AS same FROM save WHERE player = ? AND slot = ?", data, number, slot);
  if (old?.same) return told(old);
  if (player && isRestricted(store, player.id)) return no(store, { refused: "player_restricted" });
  // A first save that was sent again after the slot was deleted is an old one, and the player deleted it.
  const late = !game && !old && at < goneAt(store, who.id, slot);
  if (late || base !== (old?.version ?? 0)) return no(store, { refused: "save_conflict", ...(old ? told(old) : { version: 0, saved_at: null, bytes: 0 }) } as Refusal & Conflict);

  const made = player?.device === 1 && player.guest === 1;
  const more = bytes - (old?.bytes ?? 0);
  const [{ slots, held }] = store.all<{ slots: number; held: number }>("SELECT count(*) AS slots, ifnull(sum(bytes), 0) AS held FROM save WHERE player = ?", number ?? 0) as [{ slots: number; held: number }];
  if (!old && slots >= SAVE_LIMITS.slots) return no(store, { refused: "too_many_saves" });
  // A save that is not larger than the one it replaces always fits.
  if (more > 0) {
    if (made && held + more > SAVE_LIMITS.guest) return no(store, { refused: "guest_saves_full" });
    if (saves_bytes + more > saves_room * MB || (made && saves_guest_bytes + more > (saves_room * MB) / 2)) return no(store, { refused: "saves_full" });
  }

  const often = (seconds: number) => no(store, { refused: "save_too_often", retry_after: Math.max(1, Math.ceil(seconds)) } as Refusal & { retry_after: number });
  const pace = Math.max(player?.pace ?? 0, now) + PACE.every;
  const wait = pace - now - PACE.atOnce * PACE.every;
  if (wait > 0) return often(wait / 1000);
  // The day of the counts is ours, as in store.ts.
  const real = now - store.offset;
  const today = dateOf(real);
  const units = Math.max(1, Math.ceil(bytes / UNIT));
  const used = (player?.day === today ? player.units : 0) + units;
  if (game && used > UNITS_A_DAY) return often((DAY - (real % DAY)) / 1000);

  const write = () => {
    const id = player?.id ?? (who as { id: string }).id;
    const to = game ? number! : playerFor(store, id, at)!;
    // Higher than what was in the slot before a deletion too, or an old device could take the new save for its own.
    const version = Math.max(now, (old?.version ?? goneAt(store, id, slot)) + 1);
    store.all("INSERT INTO save (player, slot, version, saved, bytes, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (player, slot) DO UPDATE SET version = excluded.version, saved = excluded.saved, bytes = excluded.bytes, data = excluded.data", to, slot, version, now, bytes, data);
    resize(store, player?.device ?? 0, more);
    store.all("UPDATE player SET save_pace = ?, save_day = ?, save_units = ? WHERE number = ?", pace, today, used, to);
    return told({ version, saved: now, bytes });
  };
  if (game) return gameCall(store, budget, now, write, "open_saves", made ? undefined : SAVE_SHARES.player);
  const over = overBudget(store, budget, now);
  if (over) return over;
  const day = store.today(now);
  if (day.saves >= (budget.rows * SAVE_SHARES.server) / 100) return brake(store, now, "saves_share_used", day.refused_json);
  return store.change(now, write, "saves");
}

/** Which saves a player has, without what is in them. */
export const saveList = (store: Store, player: number): Line[] =>
  isEnded(store, store.now()) ? [] : store.all<Row>("SELECT slot, version, saved, bytes FROM save WHERE player = ? ORDER BY slot", player).map(({ slot, ...row }) => ({ slot, ...told(row) }));

/* The reads and the deletion go on when saves are off. */

export function listSaves(store: Store, who: SaveOf): Refusal | { saves: Line[] } {
  const player = playerOf(store, who);
  if (player === undefined && "holder" in who) return no(store, { refused: "bad_player_secret" });
  return { saves: player === undefined ? [] : saveList(store, player) };
}

export function readSave(store: Store, who: SaveOf, slot: string): Refusal | (Line & { data: string }) {
  const player = playerOf(store, who);
  if (player === undefined && "holder" in who) return no(store, { refused: "bad_player_secret" });
  const [row] = store.all<Row & { data: string }>("SELECT version, saved, bytes, data FROM save WHERE player = ? AND slot = ?", player ?? 0, slot);
  return row && !isEnded(store, store.now()) ? { slot, ...told(row), data: row.data } : { refused: "no_save" };
}

/** The line for the deleted lists, and nothing yet, when there is a save to delete. The edge writes it to D1 first, so that no failure leaves a deleted save that a restore brings back.
 * It names the moment and not only the version: after a merge or a restore the version can be lower than one that a copy holds. A save that comes in after this has a higher one, and stays. */
export function saveToDelete(store: Store, who: SaveOf, slot: string, now: number): Refusal | { line: { hash: string; at: number } | null } {
  const player = playerOf(store, who);
  if (player === undefined && "holder" in who) return no(store, { refused: "bad_player_secret" });
  const [row] = store.all<{ id: string; version: number }>("SELECT external_id AS id, version FROM save JOIN player ON player.number = save.player WHERE player = ? AND slot = ?", player ?? 0, slot);
  return { line: row ? { hash: slotHash(store, row.id, slot), at: Math.max(row.version, now - 1) } : null };
}

/** No budget stops it, and a slot that is empty writes nothing. `upto`: the version that the list in D1 names. A newer one, saved in between, stays. */
export function deleteSave(store: Store, who: SaveOf, slot: string, upto: number, now: number): { deleted: boolean } {
  const player = playerOf(store, who);
  if (player === undefined || !store.all("SELECT 1 FROM save WHERE player = ? AND slot = ? AND version <= ?", player, slot, upto).length) return { deleted: false };
  return store.change(now, () => {
    const [{ id, device }] = store.all<{ id: string; device: number }>("SELECT external_id AS id, device FROM player WHERE number = ?", player) as [{ id: string; device: number }];
    const [{ bytes }] = store.all<{ bytes: number }>("DELETE FROM save WHERE player = ? AND slot = ? RETURNING bytes", player, slot) as [{ bytes: number }];
    resize(store, device, -bytes);
    listDeleted(store, slotHash(store, id, slot), upto, now);
    return { deleted: true };
  });
}

/** All saves of a player who goes. Call it before the row of the player goes. */
export function dropSaves(store: Store, player: number) {
  const bytes = store.all<{ bytes: number }>("DELETE FROM save WHERE player = ? RETURNING bytes", player).reduce((sum, one) => sum + one.bytes, 0);
  if (bytes) resize(store, deviceOf(store, player), -bytes);
}

/** For a guest of a game who becomes a player who signed in: their bytes are no longer those of a guest. Before `device` changes. */
export const leaveGuests = (store: Store, player: number) =>
  void store.all("UPDATE meta SET saves_guest_bytes = saves_guest_bytes - (SELECT ifnull(sum(bytes), 0) FROM save WHERE player = ?1) WHERE EXISTS (SELECT 1 FROM save WHERE player = ?1)", player);

/** The slots in which both players have a save, and not the same one. */
export const saveClashes = (store: Store, one: number, other: number) =>
  isEnded(store, store.now()) ? [] : store.all<{ slot: string }>("SELECT a.slot FROM save a JOIN save b ON b.player = ? AND b.slot = a.slot AND b.data <> a.data WHERE a.player = ? ORDER BY a.slot", other, one).map(({ slot }) => slot);

/** The saves of a guest go to the player who stays. A version stays too, unless the slot had a higher one: it never goes down in a slot. `keep`: whose save stands where both have one. More than the usual number of slots stay. */
export function moveSaves(store: Store, from: number, to: { number: number; id: string }, keep: "player" | "guest", now: number) {
  for (const { slot, version, bytes } of saveList(store, from)) {
    const [own] = store.all<{ version: number; bytes: number }>("SELECT version, bytes FROM save WHERE player = ? AND slot = ?", to.number, slot);
    if (own && keep === "player") continue; // Theirs goes with the guest.
    if (own) {
      store.all("DELETE FROM save WHERE player = ? AND slot = ?", to.number, slot);
      resize(store, deviceOf(store, to.number), -own.bytes);
    }
    // The player may have deleted this slot after the guest saved. The line about that must not take this save at a restore. One from after the merge does: a restore runs the merge of then with `now` of then.
    store.all("UPDATE save SET player = ?, version = ? WHERE player = ? AND slot = ?", to.number, Math.max(version, (own?.version ?? 0) + 1, goneAt(store, to.id, slot, now) + 1), from, slot);
    resize(store, deviceOf(store, from), -bytes);
    resize(store, deviceOf(store, to.number), bytes);
  }
}

/** Takes away what is left of saves that were turned off long enough ago, one piece at a time. True when there is more. Its rows are not the app's use, or the end of a feature would stop the scores. */
export function endSaves(store: Store, now: number) {
  if (!isEnded(store, now)) return false;
  return store.change(now, () => {
    store.all("UPDATE meta SET saves_cleared = ?", now);
    const gone = store.all<{ number: number; bytes: number }>("DELETE FROM save WHERE rowid IN (SELECT rowid FROM save LIMIT ?) RETURNING player AS number, bytes", PIECE);
    for (const { number, bytes } of gone) resize(store, deviceOf(store, number), -bytes);
    store.waive();
    return gone.length === PIECE;
  });
}

/** Whether saves are off and some wait for their end. The first `clearSaves` then decides that all of them go. */
export function savesWait(store: Store, now: number) {
  const { ends } = savesOf(store);
  return ends !== null && ends > now;
}

/** The developer does not wait for the end. Only while saves are off. What a restore brings back later goes too, because the end is over. */
export function clearSaves(store: Store, now: number): Refusal | { more: boolean } {
  if (savesOf(store).from) return { refused: "saves_on" };
  if (savesWait(store, now)) store.change(now, () => store.all("UPDATE meta SET saves_off = ?", now - SAVES_OFF_DAYS * DAY));
  return { more: endSaves(store, now) };
}

/** What to tell the owners, once: how full the room is, in percent, of all saves or of those of guests, whichever is more. Null when there is nothing to say. */
export function fullSaves(store: Store): number | null {
  const [{ saves_told }] = store.all<{ saves_told: number }>("SELECT saves_told FROM meta") as [{ saves_told: number }];
  const { from, room_mb, bytes, guest_bytes } = savesOf(store);
  const percent = Math.floor((Math.max(bytes, guest_bytes * 2) * 100) / (room_mb * MB));
  return from && !saves_told && percent >= TOLD_AT ? percent : null;
}
export const toldFull = (store: Store, now: number) => store.change(now, () => store.all("UPDATE meta SET saves_told = 1"));

/* ---- For the player's copy, an export and a restore. ---- */

export const wholeSaves = (store: Store, player: number) =>
  isEnded(store, store.now()) ? [] : store.all<Omit<Row, "bytes"> & { data: string }>("SELECT slot, version, saved, data FROM save WHERE player = ? ORDER BY slot", player).map(({ slot, version, saved, data }) => ({ slot, version, saved_at: iso(saved), data }));

/** The setting. While saves are off, it says when they were turned off, so that a restore gives nothing more time. */
export function savesLine(store: Store) {
  const { from, room_mb } = savesOf(store);
  const { saves_off, saves_cleared } = metaOf(store);
  const cleared = saves_cleared ? { cleared_at: iso(saves_cleared) } : {};
  if (from) return [{ saves: { from, room_mb, ...cleared } }];
  return saves_off === null ? [] : [{ saves: { off_at: iso(saves_off), ...cleared } }];
}
export function restoreSetting(store: Store, sent: ({ from: SaveFrom; room_mb: number } | { off_at: number }) & { cleared_at?: number }) {
  if (sent.cleared_at) store.all("UPDATE meta SET saves_cleared = max(saves_cleared, ?)", sent.cleared_at);
  if ("from" in sent) setSaves(store, sent, 0);
  else store.all("UPDATE meta SET saves_off = ? WHERE saves = 0 AND saves_off IS NULL", sent.off_at);
}

/** A save comes back with its player only, and not when its slot was deleted after it. */
export function restoreSave(store: Store, { player: id, slot, version, saved_at, data }: { player: string; slot: string; version: number; saved_at: number; data: string }) {
  const number = playerOf(store, { id });
  if (number === undefined || version <= goneAt(store, id, slot)) return;
  const bytes = new TextEncoder().encode(data).length;
  if (store.all("INSERT INTO save (player, slot, version, saved, bytes, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING 1", number, slot, version, saved_at, bytes, data).length) resize(store, deviceOf(store, number), bytes);
}

/** The end of a restore. A slot can be deleted while it runs. And saves that came back while the feature is off get their end now, when they have none. */
export function sweepSaves(store: Store, now: number) {
  for (let after = 0; ; ) {
    const rows = store.all<{ row: number; player: number; id: string; slot: string; version: number; bytes: number }>(
      "SELECT save.rowid AS row, player, external_id AS id, slot, version, bytes FROM save JOIN player ON player.number = save.player WHERE save.rowid > ? ORDER BY save.rowid LIMIT 1000",
      after,
    );
    for (const { row, player, id, slot, version, bytes } of rows) {
      if (version > goneAt(store, id, slot)) continue;
      store.all("DELETE FROM save WHERE rowid = ?", row);
      resize(store, deviceOf(store, player), -bytes);
    }
    if (rows.length < 1000) break;
    after = rows.at(-1)!.row;
  }
  store.all("UPDATE meta SET saves_off = ? WHERE saves = 0 AND saves_off IS NULL AND saves_bytes > 0", now);
}
