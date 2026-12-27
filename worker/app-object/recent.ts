import { RECENT } from "../numbers";
import type { Room } from "../guard";
import { SHOWN, type Shown, type Side } from "./friends";
import { no, partCall } from "./made";
import { type PartLife, type Parts, partOf } from "./parts";
import type { Refusal } from "./score";
import { dateOf } from "./day";
import { DAY, type Store } from "./store";

/** With whom a player played lately. */

/** The players in one list, and the days that a line shows and stays. What is left after it was turned off goes by our own numbers. */
export const metNumbers = (setting: Parts["recent_players"] | null | undefined) => ({ players: setting?.players ?? RECENT.players.usual, days: setting?.days ?? RECENT.days.usual });
const numbersNow = (store: Store) => metNumbers(partOf(store, "recent_players"));
/** `ends` is the time of the oldest line and this, whatever the setting is, so another number of days holds for every list at once. Never change it. */
const MARK = RECENT.days.usual * DAY;
const PIECE = 500; // Lists of one step of the clean-up.

type Met = { player: number; list_json: string; dropped: number; ends: number };
type Line = [handle: string, at: number];
const linesOf = (one: Met | undefined) => (one ? (JSON.parse(one.list_json) as Line[]) : []);
const metOf = (store: Store, player: number) => store.all<Met>("SELECT player, list_json, dropped, ends FROM met WHERE player = ?", player)[0];
const handleOf = (store: Store, player: number) => store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", player)[0]!.handle;
const saysNo = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND no_recent <> 0", player).length > 0;
/** What `ends` is for a list. It goes by the oldest line, so a line is never in one of two lists only because the other list ended first. */
export const endOf = (list: Line[]) => Math.min(...list.map(([, at]) => at)) + MARK;
/** The newest line of each player, the newest first. */
const newest = (lines: Line[]) => [...new Map(lines.toSorted(([, a], [, b]) => a - b))].sort(([, a], [, b]) => b - a);

type Written = Met & { list: Line[] };
/** The lists that a round changes. Nobody who said no, is hidden or is only kept gets into one, and no two of whom one blocked the other. */
function planMet(store: Store, players: number[], now: number): Written[] {
  const settings = partOf(store, "recent_players");
  const all = [...new Set(players)];
  if (!settings || all.length < 2 || all.length > RECENT.together) return [];
  const { players: most } = metNumbers(settings);
  const ids = JSON.stringify(all);
  const people = store.all<{ number: number; handle: string }>("SELECT number, handle FROM json_each(?) AS one CROSS JOIN player ON number = one.value WHERE no_recent = 0 AND hidden = 0 AND restricted IS NULL", ids);
  const blocks = new Set(
    store.all<{ player: number; other: number }>("SELECT player, other FROM json_each(?1) AS one CROSS JOIN bond ON player = one.value WHERE kind = 'block' AND other IN (SELECT value FROM json_each(?1))", ids).flatMap(({ player, other }) => [`${player} ${other}`, `${other} ${player}`]),
  );
  const lists = people.flatMap(({ number }) => {
    const others = people.filter((one) => one.number !== number && !blocks.has(`${number} ${one.number}`)).map(({ handle }) => handle);
    return others.length ? [{ number, others, old: metOf(store, number) }] : [];
  });
  // The same people from round to round write once in an hour.
  const lately = Math.max(settings.since, now - RECENT.again_minutes * 60_000);
  const isKnown = ({ others, old }: (typeof lists)[number]) => {
    const known = new Set(linesOf(old).flatMap(([handle, at]) => (at >= lately ? [handle] : [])));
    return others.filter((handle) => known.has(handle)).length >= Math.min(others.length, most); // A short list can't have them all.
  };
  if (lists.every(isKnown)) return [];
  // Everybody in the round, also who has the others already: both sides of two players keep the same time.
  return lists.map(({ number: player, others, old }) => {
    const whole = newest([...linesOf(old), ...others.map((handle): Line => [handle, now])]);
    const list = whole.slice(0, most);
    return { player, list, list_json: JSON.stringify(list), dropped: Number(!!old?.dropped || whole.length > most), ends: endOf(list) };
  });
}
const putMet = (store: Store, { player, list_json, dropped, ends }: Met) =>
  void store.all("INSERT INTO met (player, list_json, dropped, ends) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET list_json = excluded.list_json, dropped = excluded.dropped, ends = excluded.ends", player, list_json, dropped, ends);

/** These players were in one match: each gets the others in their list. Rooms calls it inside its change, in `store.under`. Says how many lists changed. */
export function metTogether(store: Store, players: number[], now: number): number {
  const lists = planMet(store, players, now);
  for (const one of lists) putMet(store, one);
  return lists.length;
}
/** The same from the developer's server, by its own ids. An id that is not here is left out. */
export function playedTogether(store: Store, ids: string[], budget: Room, now: number): Refusal | { noted: number } {
  if (!partOf(store, "recent_players")) return no(store, { refused: "part_off", part: "recent_players" });
  const players = store.all<{ number: number }>("SELECT number FROM json_each(?) AS one CROSS JOIN player ON external_id = one.value", JSON.stringify(ids)).map(({ number }) => number);
  if (!planMet(store, players, now).length) return { noted: 0 };
  return partCall(store, budget, "invites", "server", now, () => ({ noted: metTogether(store, players, now) }));
}

type Recent = Shown & { met_on: string; friend: boolean };
/** Whom a player met, the newest first. It asks everything again, so a no and a block count at once for people whom they met before. */
export function recentOf(store: Store, me: Pick<Side, "number" | "no_recent">, now: number): Refusal | Recent[] {
  const settings = partOf(store, "recent_players");
  if (!settings) return no(store, { refused: "part_off", part: "recent_players" });
  if (me.no_recent) return [];
  const { players, days } = metNumbers(settings);
  return metSince(store, me.number, Math.max(settings.since, now - days * DAY)).slice(0, players);
}
const metSince = (store: Store, player: number, from: number): Recent[] =>
  store
    .all<Shown & { at: number; kind: string | null }>(
      `SELECT ${SHOWN}, one.value ->> 1 AS at, bond.kind AS kind FROM met CROSS JOIN json_each(met.list_json) AS one CROSS JOIN player ON handle = one.value ->> 0 LEFT JOIN bond ON bond.player = met.player AND bond.other = number
       WHERE met.player = ?1 AND at >= ?2 AND no_recent = 0 AND hidden = 0 AND restricted IS NULL AND ifnull(bond.kind, '') <> 'block'
         AND NOT EXISTS (SELECT 1 FROM bond AS back WHERE back.player = number AND back.other = ?1 AND back.kind = 'block') ORDER BY one.key`,
      player, from,
    )
    .map(({ at, kind, ...one }) => ({ ...one, met_on: dateOf(at), friend: kind === "friend" }));

/** The lists of others that this player is in. Who is in their own list has them too. Once that one was cut, somebody else can have them, and then it reads every list. */
const listsWith = (store: Store, own: Met, handle: string) =>
  own.dropped
    ? store.all<Met>("SELECT player, list_json, dropped, ends FROM met WHERE instr(list_json, ?) AND player <> ?", JSON.stringify(handle), own.player)
    : store.all<Met>("SELECT met.player, met.list_json, met.dropped, met.ends FROM json_each(?) AS one CROSS JOIN player ON handle = one.value ->> 0 CROSS JOIN met ON met.player = number", own.list_json);

/** Takes a player out of the lists of others and their own list away, for a deletion and for a no. */
export function leaveMet(store: Store, player: number) {
  const own = metOf(store, player);
  if (!own) return;
  const me = handleOf(store, player);
  for (const other of listsWith(store, own, me)) {
    const lines = linesOf(other);
    const list = lines.filter(([handle]) => handle !== me);
    if (list.length === lines.length) continue;
    // A list that was cut stays, also when it is empty, or nobody knows any more that others can have this player.
    if (list.length || other.dropped) store.all("UPDATE met SET list_json = ? WHERE player = ?", JSON.stringify(list), other.player);
    else store.all("DELETE FROM met WHERE player = ?", other.player);
  }
  store.all("DELETE FROM met WHERE player = ?", player);
}

export const recentLife: PartLife = {
  settings: {
    recent_players: {
      // Off and on again starts empty: what is older than this never shows.
      // `true` keeps the numbers that are there.
      stored: (asked, old, now) => (typeof asked === "object" ? { since: old?.since ?? now, ...asked } : (old ?? { since: now })),
      sent: ({ players, days }) => (players === undefined ? true : { players, days }),
      words(value) {
        const { players, days } = metNumbers(value);
        return value ? `A player sees the last ${players === 1 ? "person" : `${players} people`} they played with, for ${days === 1 ? "1 day" : `${days} days`}, and can ask them to be friends. Each player can say no to being seen there.` : "Players don't see whom they played with.";
      },
    },
  },
  // Also what is left after the developer turned it off, and what a shorter list doesn't show: it is stored.
  copy(store, player) {
    const met = metSince(store, player, store.now() - numbersNow(store).days * DAY);
    return !met.length ? {} : { recent_players: met.map(({ handle, met_on }) => ({ handle, met_on })) };
  },
  remove: leaveMet,
  // The newest of both lists. Whoever the guest met has the player who stays in the place of the guest, so that both sides still know each other.
  merge(store, guest, stays) {
    if (saysNo(store, stays)) return leaveMet(store, stays); // The no can be the guest's.
    const [from, own] = [metOf(store, guest), metOf(store, stays)];
    if (!from) return;
    const [gone, me] = [handleOf(store, guest), handleOf(store, stays)];
    // Somebody who said no gets into no other list. `remove` takes the guest out of theirs.
    const no = new Set(store.all<{ handle: string }>("SELECT handle FROM json_each(?) AS one CROSS JOIN player ON handle = one.value ->> 0 WHERE no_recent <> 0", from.list_json).map(({ handle }) => handle));
    for (const other of listsWith(store, from, gone)) {
      if (other.player === stays || saysNo(store, other.player)) continue;
      store.all("UPDATE met SET list_json = ? WHERE player = ?", JSON.stringify(newest(linesOf(other).map(([handle, at]) => [handle === gone ? me : handle, at]))), other.player);
    }
    const list = newest([...linesOf(from).filter(([handle]) => !no.has(handle)), ...linesOf(own)].filter(([handle]) => handle !== gone && handle !== me));
    const { players: most } = numbersNow(store);
    const kept = list.slice(0, most);
    const dropped = Number(from.dropped || own?.dropped || list.length > most);
    if (!kept.length && !dropped) return;
    putMet(store, { player: stays, list_json: JSON.stringify(kept), dropped, ends: kept.length ? endOf(kept) : Math.max(from.ends, own?.ends ?? 0) });
  },
  // The lines that are over go, and the list with the last of them.
  clean(store, now) {
    const { days } = numbersNow(store);
    const due = store.all<Met>(`SELECT player, list_json, dropped, ends FROM met WHERE ends < ? LIMIT ${PIECE}`, now + MARK - days * DAY);
    for (const one of due) {
      const list = linesOf(one).filter(([, at]) => at + days * DAY >= now);
      if (list.length) store.all("UPDATE met SET list_json = ?, ends = ? WHERE player = ?", JSON.stringify(list), endOf(list), one.player);
      else store.all("DELETE FROM met WHERE player = ?", one.player);
    }
    return due.length === PIECE;
  },
};
