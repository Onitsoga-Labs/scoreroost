import { GROUPS } from "../numbers";
import type { Room } from "../guard";
import { type Board, listBoards, plainBoard } from "./board";
import { many } from "./format";
import { type FriendsOf, isGame, mine } from "./friends";
import { HOUR, openBy, toNextHour } from "./day";
import { SOCIAL_SHARE, gameCall, no, partCall } from "./made";
import type { Group, PartLife } from "./parts";
import { callerOf, freely, secondsUntil } from "./play-invites";
import { allNumbered } from "./player";
import { stored } from "./schema";
import type { Refusal } from "./score";
import { rulesOf } from "./setup";
import { DAY, type Store, iso } from "./store";
import { COLUMNS, type Line, type Part, type Spot, equal, ghostOf, inOrder, marks, open, reader, shown } from "./view";

/**
 * The groups that a player is in, such as a city or a school, and the ranking of a board inside one. A score writes nothing for it: a ranking starts from the members and is kept in memory for a while.
 * A group is where a player is now, so results from before they came count in it too.
 */

const PIECE = 5000; // Rows of one step of the clean-up.
const kindOf = (store: Store, key: string) => rulesOf(store).groups.find((one) => one.key === key && !one.off);

/** Values of this UTC day or an earlier one are over. -1: none is. Those from before `forget_days` was turned on have their days from then. */
export function overAt({ forget_days, forget_since = -1 }: Group, now: number) {
  const at = forget_days ? Math.floor(now / DAY) - forget_days : -1;
  return at >= forget_since ? at : -1;
}

/** What the player is in now, by the key of each kind that is on. A value past its end is in no read, also before the clean-up. `kept`: only kinds whose values never end, for our own copies. */
export function groupsOf(store: Store, player: number, kept = false): Record<string, string> {
  if (!store.extras) return {};
  const kinds = new Map(rulesOf(store).groups.flatMap((one) => (one.off || (kept && one.forget_days) ? [] : [[one.id, { key: one.key, over: overAt(one, store.now()) }]])));
  if (!kinds.size) return {};
  return Object.fromEntries(store.all<{ kind: number; value: string; day: number }>("SELECT kind, value, day FROM grouped WHERE player = ? AND value IS NOT NULL ORDER BY kind", player).flatMap(({ kind, value, day }) => {
    const found = kinds.get(kind);
    return found && day > found.over ? [[found.key, value]] : [];
  }));
}
const saysNo = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND no_groups <> 0", player).length > 0;

/** Out of one kind, or of all. The line of somebody who chose today stays without a value, or out and in again would give new choices. A value of the server alone leaves none. */
function takeOut(store: Store, player: number, today: number, kind: number | null = null) {
  store.all("UPDATE grouped SET value = NULL WHERE player = ?1 AND kind = ifnull(?2, kind) AND day = ?3 AND changes > 0 AND value IS NOT NULL", player, kind, today);
  store.all("DELETE FROM grouped WHERE player = ?1 AND kind = ifnull(?2, kind) AND value IS NOT NULL", player, kind);
}

export type GroupsSent = { on?: boolean; groups?: Record<string, string | null> };
type GroupsSaid = { on: boolean; groups: Record<string, string> };

export function readGroups(store: Store, who: FriendsOf): Refusal | GroupsSaid {
  const me = mine(store, who);
  return "refused" in me ? me : { on: !saysNo(store, me.number), groups: groupsOf(store, me.number) };
}

/** Puts a player into groups and takes them out. Only what differs is written, and where values end, the same value on a later day starts its days anew. A no and taking out always work, and come before what asks for room. */
export function setGroups(store: Store, who: FriendsOf, { on, groups = {} }: GroupsSent, budget: Room, now: number): Refusal | GroupsSaid {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const refuses = saysNo(store, me.number);
  const today = Math.floor(now / DAY);
  if (on === false) {
    if (!refuses)
      freely(store, who, now, () => {
        store.all("UPDATE player SET no_groups = 1 WHERE number = ?", me.number);
        takeOut(store, me.number, today);
      });
    return { on: false, groups: {} };
  }
  const game = isGame(who);
  const [outs, sets, again]: [number[], { kind: number; value: string }[], number[]] = [[], [], []];
  for (const [key, value] of Object.entries(groups)) {
    const group = kindOf(store, key);
    if (!group) return no(store, { refused: "unknown_group", name: key });
    if (game && value !== null && group.from === "server") return no(store, { refused: "server_only", name: key });
    const [old] = store.all<{ value: string | null; day: number; changes: number }>("SELECT value, day, changes FROM grouped WHERE player = ? AND kind = ?", me.number, group.id);
    const is = old && old.day > overAt(group, now) ? old.value : null;
    if (is === value) {
      if (value !== null && group.forget_days && old!.day !== today && !me.restricted && (!group.values || group.values.includes(value))) again.push(group.id);
      continue;
    }
    if (value === null) {
      outs.push(group.id);
      continue;
    }
    if (group.values && !group.values.includes(value)) return no(store, { refused: "unknown_group_value", name: key });
    if (game && (!refuses || on) && old?.day === today && old.changes >= GROUPS.changes) return no(store, { refused: "group_changed_twice", name: key, retry_after: secondsUntil((today + 1) * DAY, now) });
    sets.push({ kind: group.id, value });
  }
  const yes = on === true && refuses;
  if (yes || sets.length) {
    if (me.restricted) return no(store, { refused: "player_restricted" });
    if (refuses && !on) return no(store, { refused: "groups_said_no" });
  }
  if (outs.length)
    freely(store, who, now, () => {
      for (const kind of outs) takeOut(store, me.number, today, kind);
    });
  if (yes || sets.length || again.length) {
    const run = () => {
      if (yes) store.all("UPDATE player SET no_groups = 0 WHERE number = ?", me.number);
      for (const { kind, value } of sets)
        store.all(
          game
            ? "INSERT INTO grouped (player, kind, value, day, changes) VALUES (?1, ?2, ?3, ?4, 1) ON CONFLICT DO UPDATE SET value = excluded.value, changes = iif(day = ?4, changes + 1, 1), day = ?4"
            : "INSERT INTO grouped (player, kind, value, day) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET value = excluded.value, changes = iif(day = ?4, changes, 0), day = ?4",
          me.number, kind, value, today,
        );
      for (const kind of again) store.all("UPDATE grouped SET day = ?, changes = 0 WHERE player = ? AND kind = ?", today, me.number, kind);
      return null;
    };
    // A choice in the game is one like the others that a player has. A server's call has the share of this part.
    const over = game ? gameCall(store, budget, now, run, "open_social", me.made ? undefined : SOCIAL_SHARE) : partCall(store, budget, "invites", callerOf(who, me), now, run);
    if (over) return over;
  }
  return { on: !refuses || yes, groups: groupsOf(store, me.number) };
}

/* ---- The ranking of a board inside one group. ---- */

/** The players of one ranking, best first, in the stored form. `at`: when it was worked out, by the app's clock. `large`: there are too many for one. */
export type Ranked = { at: number; members: number; large: boolean; players: Float64Array; scores: Float64Array; tiebreaks: Float64Array };

const MOST_KEPT = 2000; // Rankings in memory. A small group counts too.
const TIGHT = 0.75; // From this part of what is open now, a ranking stands for up to an hour. What is left is for groups that have none yet.
const SAVED = 1000; // Rows that are read until the count is written down. A written row costs as much as these.
/** Who asks for a ranking. A stranger has only the public key, or is a guest that the game made. */
type Reader = "server" | "player" | "stranger";
export type Reads = { day: number; rows: number; games: number; strangers: number };
/** The parts of the rows that all games together, and strangers, can use. So nobody outside takes all of it from the players and the server. */
const PARTS = { games: 0.75, strangers: 0.5 };
/** One that is new enough, or a new one while there is room for the rows that it reads. Else the older one stands. `rows`: the share of the day, which opens by the hour. */
function rankedOf(store: Store, board: Board, part: Part, group: Group, value: string, by: Reader, rows: number, now: number): Ranked | null {
  const all = (store.ranked ??= new Map<string, Ranked>());
  const over = overAt(group, now);
  const key = JSON.stringify([board.id, part.periods, group.id, value, over]);
  const old = all.get(key);
  if (old && now >= old.at && now - old.at < Math.max(GROUPS.soonest, (GROUPS.fresh * old.members) / 1000) * 1000) return old;
  const empty = { at: now, members: 0, large: false, players: new Float64Array(), scores: new Float64Array(), tiebreaks: new Float64Array() }; // Nothing to keep, whatever somebody makes up.
  // Any old date is a period, so this comes before the members are read.
  if (!store.all(`SELECT 1 FROM entry WHERE board = ? AND period IN (${marks(part.periods)}) LIMIT 1`, board.id, ...part.periods).length) return empty;
  const ours = now - store.offset; // By our clock, as every budget.
  const [day, share] = [Math.floor(ours / DAY), openBy(rows, ours)];
  if (store.groupReads?.day !== day) {
    const kept = store.kv.get<Reads>("group_reads");
    store.groupReads = { ...(kept?.day === day ? kept : { day, rows: 0, games: 0, strangers: 0 }), unsaved: 0 };
  }
  const used = store.groupReads;
  const isOut = (part: number) => used.rows >= share * part || (by !== "server" && used.games >= share * PARTS.games * part) || (by === "stranger" && used.strangers >= share * PARTS.strangers * part);
  if (old && now >= old.at && now - old.at < HOUR && isOut(TIGHT)) return old;
  if (isOut(1)) return old ?? null;

  const from = store.rowsRead;
  const { order, list_from } = board.settings;
  // From the members, each with their one entry in these periods, or none. So their number needs no query of its own.
  const members = store.all<{ player: number; score: number | null; tiebreak: number | null }>(
    `SELECT g.player, e.score, e.tiebreak FROM (SELECT player FROM grouped WHERE kind = ? AND value = ?${over < 0 ? "" : " AND day > ?"} LIMIT ?) g
     LEFT JOIN entry e ON e.player = g.player AND e.board = ? AND e.period IN (${marks(part.periods)}) AND e.score >= ?`,
    group.id, value, ...(over < 0 ? [] : [over]), GROUPS.members + 1, board.id, ...part.periods, list_from === null ? Number.MIN_SAFE_INTEGER : stored(order, list_from),
  );
  const large = members.length > GROUPS.members;
  const spots = large ? [] : members.filter((one): one is Spot => one.score !== null).sort(inOrder);
  const made: Ranked = { at: now, members: members.length, large, players: Float64Array.from(spots, (one) => one.player), scores: Float64Array.from(spots, (one) => one.score), tiebreaks: Float64Array.from(spots, (one) => one.tiebreak) };
  const cost = store.rowsRead - from;
  used.rows += cost;
  if (by !== "server") used.games += cost;
  if (by === "stranger") used.strangers += cost;
  used.unsaved += cost;
  // Written down now and then only. What an object forgets when it sleeps is a thousandth of the share at most, and the app's own count of read rows has it.
  if (used.unsaved >= Math.max(SAVED, rows / 1000)) {
    used.unsaved = 0;
    store.kv.put("group_reads", { day, rows: used.rows, games: used.games, strangers: used.strangers } satisfies Reads);
    store.bill(1);
  }
  // One of the list is kept without members too, or its `as_of` would tell that nobody is in it.
  if (!members.length && !group.values?.includes(value)) return empty;
  all.delete(key);
  all.set(key, made);
  let held = 0;
  for (const one of all.values()) held += one.players.length;
  for (const [name, one] of all) {
    if (held <= GROUPS.ranked && all.size <= MOST_KEPT) break;
    if (name === key) continue;
    all.delete(name);
    held -= one.players.length;
  }
  return made;
}

/** `player`: the developer's id of who looks. `value`: which group, or that of the player. `open`: a public read, with a player token or with none. */
export type GroupAsked = { group: string; value?: string; player?: string; limit: number; open: boolean };
const NEAR = 2;

export function groupRanking(store: Store, board: Board, part: Part, { group: key, value: asked, player: id, limit, open: public_ }: GroupAsked, rows: number, now: number) {
  const group = store.extras ? kindOf(store, key) : undefined;
  // A closed group shows a player their own only, and says no more to somebody who names another.
  if (!group || (public_ && !group.open && (asked !== undefined || id === undefined))) return no(store, { refused: "unknown_group" });
  const wrong = plainBoard({ boards: listBoards(store), ladders: rulesOf(store).ladders }, board.key);
  if (wrong) return no(store, wrong);
  const [me] = id === undefined ? [] : store.all<{ number: number; hidden: number; made: number; value: string | null; day: number }>("SELECT number, hidden, device = 1 AND guest = 1 AS made, value, day FROM player LEFT JOIN grouped ON grouped.player = number AND kind = ? WHERE external_id = ?", group.id, id);
  if (public_ && !group.open && group.from === "player" && me?.made) return no(store, { refused: "sign_in_first" });
  const over = overAt(group, now);
  const theirs = me && me.day > over ? me.value : null;
  const value = asked ?? theirs;
  if (value === null) return no(store, { refused: "unknown_group" });

  const by = !public_ ? "server" : id === undefined || me?.made ? "stranger" : "player";
  const ranked = rankedOf(store, board, part, group, value, by, rows, now);
  if (!ranked) return no(store, { refused: "slow_down", retry_after: toNextHour(now - store.offset) });
  if (ranked.large) return no(store, { refused: "group_too_large" });
  const { players, scores, tiebreaks } = ranked;
  // Who looks is read anew, and takes the place of their old entry.
  const inIt = !!me && theirs === value;
  const own = inIt ? (me.hidden > 1 ? ghostOf(store, board, part, id!) : reader(store, board, part).of([id!])[0]) : undefined;
  const old = inIt ? players.indexOf(me.number) : -1;
  const kept = players.length - Number(old >= 0);
  const others = (i: number): Spot => {
    const at = old >= 0 && i >= old ? i + 1 : i;
    return { player: players[at]!, score: scores[at]!, tiebreak: tiebreaks[at]! };
  };
  /** How many of the others stand before a spot, by a rule that holds for the first ones and for no later one. */
  const first = (most: number, before: (i: number) => boolean) => {
    let [low, high] = [0, most];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (before(middle)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const mine = own ? first(kept, (i) => inOrder(others(i), own) < 0) : -1;
  const of = kept + Number(!!own);
  const at = (i: number): Spot => (!own || i < mine ? others(i) : i === mine ? own : others(i - 1));
  const placeOf = (i: number) => 1 + first(i, (j) => !equal(board, at(j), at(i)));

  const said = { board: board.key, group: key, value, period: part.periods, as_of: iso(ranked.at)! };
  if (public_ && of - Number(!!own && me!.hidden > 1) < group.least) return { ...said, of: null, place: null, better: null, list: [], least: group.least };
  // Who shares a place with them is not beaten, as in `view`.
  const worse = own ? of - first(of, (i) => inOrder(at(i), own) < 0 || equal(board, at(i), own)) : 0;
  const shows = [...new Set([...Array(Math.min(limit, of)).keys(), ...(own ? Array.from({ length: 2 * NEAR + 1 }, (_, i) => mine - NEAR + i).filter((i) => i >= 0 && i < of) : [])])].sort((a, b) => a - b);
  // Read by number, with the group: who left it since, or is gone, shows in no line. The others keep their place.
  const lines = new Map(
    store
      .all<Line>(
        `SELECT ${COLUMNS} FROM json_each(?) ids CROSS JOIN player p ON p.number = ids.value CROSS JOIN grouped g ON g.player = p.number AND g.kind = ? AND g.value = ? AND g.day > ? CROSS JOIN entry e ON e.player = p.number WHERE e.board = ? AND e.period IN (${marks(part.periods)})`,
        JSON.stringify(shows.map((i) => at(i).player)), group.id, value, over, board.id, ...part.periods,
      )
      .map((line) => [line.player, line]),
  );
  if (own) lines.set(own.player, own);
  const all = allNumbered(store, [...lines.values()]);
  return {
    ...said,
    of,
    place: own ? placeOf(mine) : null,
    better: own ? Math.floor((100 * worse) / of) : null,
    list: shows.flatMap((i) => {
      const spot = at(i);
      const line = lines.get(spot.player);
      const isMe = !!own && i === mine;
      if (!line || (public_ && line.hidden && !isMe)) return [];
      return [{ ...(public_ ? open : shown)(store, board, { ...line, score: spot.score, tiebreak: spot.tiebreak }, placeOf(i), false, all), ...(isMe && { me: true as const }) }];
    }),
  };
}

/* ---- For the setup, a restore and the end of a player. ---- */

/** What everybody can know of the groups, for whoever draws the choice. A game has to say that a group is open before a player chooses. */
export const groupCatalog = (store: Store) =>
  rulesOf(store).groups.flatMap(({ key, title, from, open, values, off }) => (off ? [] : [{ key, title, from, open, ...(values && { values }) }]));

/** A no of the player comes first, and a kind that is off or gone has no value. One whose values end gets none back: nobody could say when they were chosen, and a value that is gone stays gone. */
export function restoreGroups(store: Store, player: number, groups: Record<string, string>) {
  if (saysNo(store, player)) return;
  for (const [key, value] of Object.entries(groups)) {
    const group = kindOf(store, key);
    if (group && !group.forget_days) store.all("INSERT INTO grouped (player, kind, value) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", player, group.id, value);
  }
}

/** Whether values of a kind that was turned off are still there. */
export const groupsLeave = (store: Store) => store.extras && store.all<{ groups_left: number }>("SELECT groups_left FROM meta")[0]!.groups_left === 1;
const words = ({ from, values, least, open: isOpen, off, forget_days }: Group) => {
  if (off) return "Nobody is in it. What players had chosen or were given is deleted.";
  const list = values ? ` from a list of ${values.length === 1 ? "1 value" : `${values.length} values`}` : "";
  return `${from === "player" ? `A player chooses one${list}, ${GROUPS.changes} times a day at most.` : `Only your server puts a player into one${values ? `,${list}` : ""}.`} Every board can rank the players of a group, once ${least} of them have a score. ${
    forget_days ? `It is forgotten ${many(forget_days, "day")} after it was last chosen or sent. ` : ""
  }${
    isOpen ? "Anybody can read the ranking of any group." : from === "player" ? "A player reads the ranking of their own group. They can choose another one and read that, so it is not closed." : "A player reads the ranking of their own group only."
  }`;
};

export const groupsLife: PartLife = {
  words: { groups: words },
  // Values of the time before would come back with the kind.
  check(store, sent) {
    const back = sent.groups?.some(({ key, off }) => !off && rulesOf(store).groups.some((old) => old.key === key && old.off));
    return back && groupsLeave(store) ? { refused: "groups_ending" } : null;
  },
  remove(store, player) {
    store.all("DELETE FROM grouped WHERE player = ?", player);
    // Their number can be given to somebody new.
    for (const { players } of store.ranked?.values() ?? []) {
      const at = players.indexOf(player);
      if (at >= 0) players[at] = -1;
    }
  },
  // The player who stays keeps theirs, and gets the kinds that they don't have.
  merge(store, guest, stays) {
    store.all("UPDATE OR IGNORE grouped SET player = ?1 WHERE player = ?2 AND (SELECT no_groups FROM player WHERE number = ?1) = 0", stays, guest);
  },
  // Who was taken out on an earlier day. By the index, so that it reads nobody who is in a group.
  clean: (store, now) =>
    store.all(
      `DELETE FROM grouped WHERE (player, kind) IN (SELECT player, grouped.kind FROM extra CROSS JOIN grouped ON grouped.kind = extra.id WHERE value IS NULL AND day < ? LIMIT ${PIECE}) RETURNING 1`,
      Math.floor(now / DAY),
    ).length === PIECE,
  copy(store, player) {
    const groups = groupsOf(store, player);
    return Object.keys(groups).length ? { groups } : {};
  },
  due: (store, now) => (groupsLeave(store) ? now : null),
  // What a kind left that was turned off. Its rows are not the app's use, or the end of a group would stop the scores.
  work(store) {
    if (!groupsLeave(store)) return 0;
    return store.change(store.now(), () => {
      const kinds = JSON.stringify(rulesOf(store).groups.flatMap(({ id, off }) => (off ? [id] : [])));
      const gone = store.all(`DELETE FROM grouped WHERE (player, kind) IN (SELECT player, kind FROM grouped WHERE kind IN (SELECT value FROM json_each(?)) LIMIT ${PIECE}) RETURNING 1`, kinds).length;
      if (gone < PIECE) store.all("UPDATE meta SET groups_left = 0");
      store.waive();
      return Math.max(1, gone);
    });
  },
};
