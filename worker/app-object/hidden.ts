import { boardFor } from "./board";
import { relist } from "./creations";
import { removeEntries } from "./erase";
import { moveSeats } from "./league";
import { leaveRooms } from "./module-rooms";
import { goOn } from "./name-check";
import { dropPush } from "./push";
import { cutRooms, hideInRooms } from "./rooms";
import { type Entry, type Refusal, enter, overBudget } from "./score";
import { rulesOf } from "./setup";
import { markSteam, takeOff } from "./steam";
import { windowOf } from "./day";
import type { Store } from "./store";
import { turnParts } from "./team";
import { restrictCups } from "./tournament";
import { workOut } from "./window";
import type { Room } from "../guard";
import type { Reason } from "../reasons";

/**
 * A player that the developer hid, or who hid themself from public lists. We never do it by ourselves.
 * The two have a mark each, `hidden_dev` and `hidden_self`. All reads go by `hidden`, the stricter one, which the database works out.
 * 1: left out of public lists, and everybody keeps their place. 2: only they see themselves. Their entries are then in a second
 * pool of each board, `board = -id`, with its own tallies, so that no count of the others has them.
 */
export const HIDDEN = [undefined, "public", "everyone"] as const;
export type HiddenFrom = "nobody" | "public" | "everyone";
export const levelOf = (from: HiddenFrom | undefined) => (from === "everyone" ? 2 : from === "public" ? 1 : 0);

/** The player's own mark. It is never above 1, so no entry moves. The same again writes nothing. Call it only inside `store.change`. */
export function setSelfHidden(store: Store, player: number, on: boolean) {
  const changed = store.all<{ handle: string }>("UPDATE player SET hidden_self = ?1 WHERE number = ?2 AND hidden_self <> ?1 RETURNING handle", Number(on), player);
  store.leave(changed);
  if (changed.length) relist(store, player);
  if (on && changed.length) takeOff(store, player);
  if (on && changed.length) hideInRooms(store, player);
  if (!on && changed.length) markSteam(store, player); // They stand on Steam again.
}
export const hidSelf = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND hidden_self = 1", player).length > 0;

/** For the developer: hides a player or shows them again, and moves their entries to the pool that goes with it. Call it only inside `store.change`. */
export function setHidden(store: Store, player: number, level: number) {
  const [{ hidden }] = store.all<{ hidden: number }>("SELECT hidden_dev AS hidden FROM player WHERE number = ?", player) as [{ hidden: number }];
  if (hidden === level) return;
  const moves = (hidden === 2) !== (level === 2);
  const entries = moves ? entriesOf(store, player) : [];
  if (moves) removeEntries(store, player);
  store.leave(store.all("UPDATE player SET hidden_dev = ? WHERE number = ? RETURNING handle", level, player)); // A connection remembers whether it counts: online.ts.
  relist(store, player);
  if (level) takeOff(store, player); // Steam shows a score to everybody.
  if (level) hideInRooms(store, player);
  // `enter` and `workOut` look at the mark, so each entry lands in the right pool.
  for (const entry of entries) {
    const board = boardFor(store, entry.key)!;
    if (windowOf(board.settings)) workOut(store, player, board);
    else enter(store, player, board, entry);
  }
  // In a league too, who is hidden from everyone sits apart.
  if (moves) moveSeats(store, player, level === 2);
  if (moves) turnParts(store, player);
  if (!level) markSteam(store, player);
}

/**
 * The developer only keeps a player, while a question about them is open (GDPR, article 18): events, looks, imports, points, saves and messages are refused, and what is there stays.
 * They are in no player segment, nothing goes to another app, and no AI model looks at a name or a message of theirs. The same again writes nothing and keeps its first day.
 */
export function restrictPlayer(store: Store, id: string, on: boolean, now: number): Refusal | { restricted: boolean } {
  const [player] = store.all<{ number: number; restricted: number | null }>("SELECT number, restricted FROM player WHERE external_id = ?", id);
  if (!player) return { refused: "no_player" };
  if ((player.restricted !== null) === on) return { restricted: on };
  store.change(now, () => {
    store.leave(store.all("UPDATE player SET restricted = ? WHERE number = ? RETURNING handle", on ? now : null, player.number));
    store.waiting = undefined; // Their scores take no place meanwhile: waiting.ts.
    relist(store, player.number);
    if (on) {
      if (rulesOf(store).tournaments.length) restrictCups(store, player.number, now);
      if (store.extras && rulesOf(store).rooms.length) cutRooms(store, player.number, "gone");
      leaveRooms(store, id);
      return dropPush(store, player.number);
    }
    goOn(store, player.number);
    markSteam(store, player.number); // Nothing was sent meanwhile.
  });
  return { restricted: on };
}

/** A player's entries, each with the key of its board, whichever pool they are in. */
export const entriesOf = (store: Store, player: number) =>
  store.all<Entry & { key: string }>(
    "SELECT key, period, segment, score, tiebreak, version, show_json, occurred FROM entry JOIN board ON board.id = abs(entry.board) WHERE player = ? ORDER BY board.id, period",
    player,
  );

/**
 * To hide somebody no budget is asked, and the same again writes nothing. To show them again is: each time all their entries move, and a loop of both would write without end.
 * It may write more than one change usually may, or somebody with many entries could never come back.
 * `byPlayer`: the developer's server passes on what the player said about themself. The answer says what holds after both.
 */
export function hidePlayer(store: Store, id: string, from: HiddenFrom, budget: Room, now: number, closed: Reason | null = null, byPlayer = false): Refusal | { hidden: HiddenFrom; hidden_by_player?: true } {
  const [player] = store.all<{ number: number; dev: number; self: number }>("SELECT number, hidden_dev AS dev, hidden_self AS self FROM player WHERE external_id = ?", id);
  if (!player) return { refused: "no_player" };
  const shows = levelOf(from) < (byPlayer ? player.self : player.dev);
  if (shows && closed) return { refused: closed };
  const over = shows ? overBudget(store, budget, now) : null;
  if (over) return over;
  store.change(now, () => (byPlayer ? setSelfHidden(store, player.number, from !== "nobody") : setHidden(store, player.number, levelOf(from))));
  const [{ hidden, self }] = store.all<{ hidden: number; self: number }>("SELECT hidden, hidden_self AS self FROM player WHERE number = ?", player.number) as [{ hidden: number; self: number }];
  return { hidden: HIDDEN[hidden] ?? "nobody", ...(self && { hidden_by_player: true as const }) };
}
