import type { Room } from "../guard";
import { groups } from "../match-line/match";
import { MATCHMAKING } from "../numbers";
import { HOUR, MINUTE } from "./day";
import { blocksOf } from "./friends";
import { ratingOf } from "./ladder";
import { type Holder, endedOf, guestNumber, isMade, no, partCall } from "./made";
import type { PartLife, RoomKind } from "./parts";
import { isRestricted, playedToday } from "./player";
import { hasMost, isFull, kindFor, ladderOf, lacksRules, lineKind, news, roomFromLine, roomIdOf, seatIn } from "./rooms";
import type { Refusal } from "./score";
import { rulesOf } from "./setup";
import { DAY, type Store, iso } from "./store";
import { dropTimer, setTimer } from "./timer";

/**
 * Strangers for a match over days: nobody stays connected while they wait. Whoever looks for one stands in the table `search`, and the rules of the line put them together (worker/match-line/match.ts), with an hour for each second there.
 * A call looks at once. A timer looks again when two who wait come to fit. It goes by our clock, as the rooms do.
 */

type Row = { player: number; kind: number; want: string; rating: number; at: number; ends: number; call: string | null; room: string | null };
const SLOW = HOUR / 1000;
const SOONEST = 10 * MINUTE; // Between two looks of the timer.
const KEPT = HOUR; // So long the same call again gives the match that it found.

/** What the kind asks for, in one order, so that the same is always the same text. */
const wantOf = ({ matchmaking }: RoomKind, fields: Record<string, string>) => JSON.stringify(Object.fromEntries(matchmaking!.match_on.flatMap((name) => (fields[name] === undefined ? [] : [[name, fields[name]]]))));

/** Everybody who waits for this, the longest first. `near`: only the player of a call and those with the nearest ratings. */
function waiting(store: Store, kind: RoomKind, want: string, near?: Pick<Row, "player" | "rating">) {
  const among = "FROM search WHERE kind = ?1 AND want = ?2 AND room IS NULL AND ends > ?3";
  const rows = near
    ? store.all<Row>(
        `SELECT * FROM (SELECT * ${among} AND rating >= ?4 ORDER BY rating LIMIT ?5) UNION SELECT * FROM (SELECT * ${among} AND rating < ?4 ORDER BY rating DESC LIMIT ?5) UNION SELECT * ${among} AND player = ?6`,
        kind.id, want, Date.now(), near.rating, MATCHMAKING.around / 2, near.player,
      )
    : store.all<Row>(`SELECT * ${among} ORDER BY at LIMIT ?4`, kind.id, want, Date.now(), MATCHMAKING.waiting);
  const [ladder, own, fields] = [ladderOf(store, kind), lineKind(kind), JSON.parse(want) as Record<string, string>];
  return rows.map(({ player, at }) => {
    const [{ id, handle, hidden }] = store.all<{ id: string; handle: string; hidden: number }>("SELECT external_id AS id, handle, hidden FROM player WHERE number = ?", player) as [{ id: string; handle: string; hidden: number }];
    return {
      player, handle, ended: endedOf(store, id), made: isMade(store, player), hidden: hidden === 2, rating: ladder ? ratingOf(store, player, ladder.id) : 1000, blocks: blocksOf(store, player),
      kind: { ...own, wait_seconds: (kind.matchmaking!.wait_days! * DAY) / HOUR }, since: at / SLOW, fields, party: null, party_of: 1,
    };
  });
}

/** Makes every match that can be made now. Says when to look again without anybody new, or null. */
function look(store: Store, kind: RoomKind, want: string, budget: Room, now: number, near?: Pick<Row, "player" | "rating">): number | null {
  for (;;) {
    const all = waiting(store, kind, want, near);
    const { go, next } = groups(all, Date.now() / SLOW, Math.min);
    const out: string[] = [];
    for (const group of go) {
      const said = roomFromLine(store, kind.key, group.map(({ handle, ended }) => ({ handle, ended, party: 0 })), budget, now, JSON.parse(want), (room) => {
        for (const { handle } of group) {
          const { player } = all.find((one) => one.handle === handle)!;
          store.all("UPDATE search SET room = ?, ends = ? WHERE player = ? AND kind = ?", room, Date.now() + KEPT, player, kind.id);
          if (player !== near?.player) news(store, "ready", player, room, kind.key, {}, now); // Whoever asks has the answer.
        }
      });
      if ("full" in said) return Date.now() + SOONEST;
      if ("no" in said) out.push(...said.no.map(({ handle }) => handle));
    }
    // Whoever may not play now looks no more, and the others are looked at again without them.
    if (!out.length) return next === null || all.length < 2 ? null : next * SLOW;
    store.change(now, () => all.forEach(({ handle, player }) => out.includes(handle) && store.all("DELETE FROM search WHERE player = ? AND kind = ?", player, kind.id)));
  }
}
/** Sets the timer, when this is sooner than what it has. */
function plan(store: Store, at: number | null, now: number) {
  if (at === null) return;
  const [had] = store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'search'");
  const due = Math.max(at, Date.now() + SOONEST);
  if (!had || due < had.due) store.change(now, () => setTimer(store, "search", "", due));
}

export type Found = { duplicate?: true; found: true; room: string; kind: string; seat: number } | { found: false; kind: string; waits_until: string };
/** A match with strangers over days: the best one that waits, or a place among those who wait. One for each player and kind, so another call looks again and changes only what it asks for. */
export function findMatch(store: Store, who: Holder, { kind: key, fields = {} }: { kind: string; fields?: Record<string, string> }, sent: string | null, budget: Room, now: number): Refusal | Found {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const call = sent === null ? null : roomIdOf(store, "find", player, sent);
  const [done] = call === null ? [] : store.all<{ room: string }>("SELECT room FROM search WHERE player = ? AND call = ? AND room IS NOT NULL", player, call);
  const seat = done && seatIn(store, done.room, player);
  if (done && seat !== undefined) return { duplicate: true, found: true, room: done.room, kind: key, seat };
  const kind = kindFor(store, key);
  if ("refused" in kind) return no(store, kind);
  if (!kind.matchmaking?.wait_days) return no(store, { refused: "no_matchmaking" });
  if (Object.keys(fields).some((name) => !kind.matchmaking!.match_on.includes(name))) return no(store, { refused: "bad_request", issues: [{ field: "fields", message: "Only the names in `match_on` of this room kind." }] });
  const [{ id }] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) as [{ id: string }];
  if (isRestricted(store, id)) return no(store, { refused: "player_restricted" });
  const [made, ladder] = [isMade(store, player), ladderOf(store, kind)];
  if (made && ladder?.referee === "server") return no(store, { refused: "sign_in_first" });
  if (hasMost(store, player, kind, false)) return no(store, { refused: "too_many_rooms" });
  const payer = made ? "guest" : "player";
  if (isFull(store, payer, kind)) return no(store, { refused: "rooms_full", retry_after: 60 });
  const want = wantOf(kind, fields);
  const mine = () => store.all<Row>("SELECT * FROM search WHERE player = ? AND kind = ? AND ends > ?", player, kind.id, Date.now())[0];
  const was = mine();
  const waits = was && was.room === null && was.want === want;
  const rating = ladder ? ratingOf(store, player, ladder.id) : 1000;
  if (!waits || was.call !== call) {
    const from = waits ? was.at : Date.now();
    const said = partCall(store, budget, "rooms", payer, now, () => {
      store.all("INSERT OR REPLACE INTO search (player, kind, want, rating, at, ends, call) VALUES (?, ?, ?, ?, ?, ?, ?)", player, kind.id, want, rating, from, from + kind.matchmaking!.wait_days! * DAY, call);
      playedToday(store, player);
      return { ok: true };
    });
    if ("refused" in said) return said;
  }
  plan(store, look(store, kind, want, budget, now, { player, rating }), now);
  const now_ = mine();
  if (!now_) return no(store, { refused: "too_many_rooms" }); // Only somebody else who fits less is looked at again, so this can't be. It is here for the types.
  return now_.room ? { found: true, room: now_.room, kind: key, seat: seatIn(store, now_.room, player)! } : { found: false, kind: key, waits_until: iso(now_.ends) };
}

/** What a player waits for, beside the list of their rooms. Without anything it is not there. */
export function searchesOf(store: Store, player: number) {
  const { rooms } = rulesOf(store);
  const rows = store.all<Row>("SELECT * FROM search WHERE player = ? AND room IS NULL AND ends > ? ORDER BY at", player, Date.now());
  return rows.length ? { waiting: rows.map(({ kind, want, at, ends }) => ({ kind: rooms.find(({ id }) => id === kind)?.key ?? "", fields: JSON.parse(want) as Record<string, string>, since: iso(at), until: iso(ends) })) } : {};
}
/** Nobody waits any more. False: they did not wait, or a match was found before. No share stops it. */
export function stopFinding(store: Store, who: Holder, key: string, now: number): Refusal | { stopped: boolean } {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const kind = rulesOf(store).rooms.find((one) => one.key === key);
  if (!kind || !store.all("SELECT 1 FROM search WHERE player = ? AND kind = ? AND room IS NULL", player, kind.id).length) return { stopped: false };
  return store.change(now, () => (store.all("DELETE FROM search WHERE player = ? AND kind = ?", player, kind.id), { stopped: true }));
}

export const searchLife: PartLife = {
  remove: (store, player) => void store.all("DELETE FROM search WHERE player = ?", player),
  // What is left of the guest's goes with `remove`.
  merge: (store, guest, stays) => void store.all("UPDATE OR IGNORE search SET player = ? WHERE player = ?", stays, guest),
  clean: (store) => (store.all("DELETE FROM search WHERE ends <= ?", Date.now()), false),
  copy: searchesOf,
  due: (store) => store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'search'")[0]?.due ?? null,
  work(store, now, given) {
    const budget = given ?? store.room;
    if (!budget || (this.due!(store, now) ?? Infinity) > now) return 0;
    const ours = store.now();
    store.change(ours, () => setTimer(store, "search", "", now + HOUR)); // For when something below fails.
    let next: number | null = null;
    for (const { kind: id, want } of store.all<{ kind: number; want: string }>("SELECT kind, want FROM search WHERE room IS NULL AND ends > ? GROUP BY kind, want HAVING count(*) > 1", now)) {
      const kind = rulesOf(store).rooms.find((one) => one.id === id);
      if (!kind || kind.off || !kind.matchmaking?.wait_days) store.change(ours, () => store.all("DELETE FROM search WHERE kind = ?", id));
      else next = Math.min(next ?? Infinity, lacksRules(store, kind) ? now + HOUR : (look(store, kind, want, budget, ours) ?? Infinity));
    }
    store.change(ours, () => dropTimer(store, "search", ""));
    plan(store, next === Infinity ? null : next, ours);
    return 1;
  },
};
