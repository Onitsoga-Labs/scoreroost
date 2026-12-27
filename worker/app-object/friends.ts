import { FRIENDS } from "../numbers";
import { lettersOf } from "../letters";
import { friendKey, hasTemplate, tell, untell } from "./inbox";
import { wornOf } from "./items";
import { FRIEND_SHARES, type Holder, gameCall, guestNumber, no } from "./made";
import { partOf } from "./parts";
import { dropInvites, dropUnfriended, endInvites, quietInvites } from "./play-invites";
import { type NameRow, allNumbered, named } from "./player";
import { leaveMet, recentOf } from "./recent";
import { type Refusal, brake, overBudget } from "./score";
import { DAY, type Small, type Store, iso, numberOf } from "./store";
import type { Room } from "../guard";

/**
 * Friends, followers and blocks. A friendship needs a yes from both: a code that one gives and the other types, or a request that is accepted. A block is told to nobody.
 * Everything that is refused because of the other person has one answer, `cannot_ask`, or `wrong_friend_code` for a code. So nobody learns of a block, of a hidden player, or whether a handle exists.
 * Nothing here is part of an event.
 */

export type FriendsMode = "codes" | "open" | null;
const LEVELS: FriendsMode[] = [null, "codes", "open"];
type Kind = "asked" | "friend" | "follow" | "block";
/** Who asks: the developer's server names a player, and a game proves one. And whom it is about: a game knows a handle, and a server its own id. */
export type FriendsOf = { id: string } | { holder: Holder };
export type Other = { id: string } | { handle: string };
export type FriendList = keyof typeof LISTS | "recent";
/** What is still being taken away: requests and followers, or all of it. */
const [OPEN_ONLY, ALL] = [1, 2];
const PIECE = 5000;

type Meta = { friends: 0 | 1 | 2; friends_left: number; friends_round: number; online: 0 | 1; online_round: number };
const metaOf = (store: Store) => store.all<Meta>("SELECT friends, friends_left, friends_round, online, online_round FROM meta")[0]!;
export const friendsMode = (store: Store) => LEVELS[metaOf(store).friends]!;
/** Whether friends can see who is online: online.ts. Never without friends. */
export const onlineOn = (store: Store) => metaOf(store).online === 1;
/** Whether something is still being taken away after friends were turned off or down. */
export const friendsEnding = (store: Store) => metaOf(store).friends_left > 0;

/* ---- The setting. ---- */

/** Whether a save has to wait: what was there before must be gone first, or it would show again. */
export function mustWait(store: Store, to: FriendsMode) {
  const { friends, friends_left } = metaOf(store);
  const level = LEVELS.indexOf(to);
  return level > friends && (friends_left === ALL || (friends_left === OPEN_ONLY && level === 2));
}

/** Off and down work at once: every call asks the setting first, and a new round turns off the switches of all players. The rows go in pieces after it: `endFriends`. */
export function setFriends(store: Store, to: FriendsMode) {
  const { friends } = metaOf(store);
  const level = LEVELS.indexOf(to);
  const left = level === 0 ? ALL : friends === 2 ? OPEN_ONLY : 0;
  store.all("UPDATE meta SET friends = ?1, friends_left = max(friends_left, ?2), friends_round = friends_round + ?3 WHERE friends <> ?1", level, left, Number(level < friends));
  if (!level) setOnline(store, false);
}

/** Online status, as a save sets it. Off closes every connection, and a new round turns off what every player chose. */
export function setOnline(store: Store, on: boolean) {
  const changed = store.all("UPDATE meta SET online = ?1, online_round = online_round + 1 - ?1 WHERE online <> ?1 RETURNING 1", Number(on)).length > 0;
  if (changed && !on) store.leave("all");
}

/** Takes away one piece of what a change of the setting ended. True when there is more. Its rows are not the app's use, or the end of a feature would stop the scores. */
export function endFriends(store: Store, now: number, piece = PIECE) {
  const { friends_left } = metaOf(store);
  if (!friends_left) return false;
  return store.change(now, () => {
    const some = friends_left === ALL ? "" : "WHERE kind <> 'friend' AND kind IN ('asked', 'follow')";
    let gone = friends_left === ALL ? endInvites(store, piece) : 0;
    gone += store.all(`DELETE FROM bond WHERE (player, other) IN (SELECT player, other FROM bond ${some} LIMIT ?) RETURNING 1`, piece - gone).length;
    if (gone < piece && friends_left === ALL) gone += store.all("DELETE FROM player_code WHERE (player, kind) IN (SELECT player, kind FROM player_code WHERE kind = 'friend' LIMIT ?) RETURNING 1", piece - gone).length;
    const more = gone === piece;
    if (!more) store.all("UPDATE meta SET friends_left = 0");
    store.waive();
    return more;
  });
}

/* ---- Two players. ---- */

/** What `personOf` needs of a player, and how to read it. */
export type Shown = NameRow & { id: string; look_json: string | null; worn_json: string | null; hidden: number; restricted: number };
export const SHOWN = "external_id AS id, handle, name, name_tag, name_late, look_json, worn_json, hidden, restricted IS NOT NULL AS restricted";
export type Side = Shown & { number: number; made: number; requests: number; followers: number; shows: number; no_invites: number; no_recent: number };
const SIDE = `number, ${SHOWN}, no_invites, no_recent, device = 1 AND guest = 1 AS made,
  takes_requests = friends_round AS requests, takes_followers = friends_round AS followers, show_online = online_round AS shows FROM player CROSS JOIN meta`;
export const sideOf = (store: Store, number: number) => store.all<Side>(`SELECT ${SIDE} WHERE number = ?`, number)[0]!;
export const findOther = (store: Store, other: Other) => ("id" in other ? store.all<Side>(`SELECT ${SIDE} WHERE external_id = ?`, other.id) : store.all<Side>(`SELECT ${SIDE} WHERE handle = ?`, other.handle))[0];
export const isGame = (who: FriendsOf): who is { holder: Holder } => "holder" in who;

/** The player of a call, who must be there: no call about other players makes one. */
export function mine(store: Store, who: FriendsOf): Side | Refusal {
  const number = isGame(who) ? guestNumber(store, who.holder) : numberOf(store, who.id);
  return number === undefined ? no(store, { refused: isGame(who) ? "bad_player_secret" : "no_player" }) : sideOf(store, number);
}

/** What one is to the other. A request that is past its end is not there. */
export const bondOf = (store: Store, player: number, other: number, now: number) => store.all<{ kind: Kind }>("SELECT kind FROM bond WHERE player = ? AND other = ? AND (ends IS NULL OR ends > ?)", player, other, now)[0]?.kind;
/** How many of each kind a player has. */
function heldBy(store: Store, player: number, now: number) {
  const rows = store.all<{ kind: Kind; n: number }>("SELECT kind, count(*) AS n FROM bond WHERE player = ? AND (ends IS NULL OR ends > ?) GROUP BY kind", player, now);
  return Object.fromEntries((["asked", "friend", "follow", "block"] as const).map((kind) => [kind, rows.find((row) => row.kind === kind)?.n ?? 0])) as Record<Kind, number>;
}
const isFollowedBy = (store: Store, player: number) =>
  store.all<{ n: number }>("SELECT count(*) AS n FROM (SELECT 1 FROM bond WHERE kind = 'follow' AND kind <> 'friend' AND other = ? LIMIT ?)", player, FRIENDS.followers)[0]!.n;

const put = (store: Store, player: number, other: number, kind: Kind, ends: number | null = null) =>
  void store.all("INSERT INTO bond (player, other, kind, ends) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET kind = excluded.kind, ends = excluded.ends", player, other, kind, ends);
function makeFriends(store: Store, one: number, other: number) {
  put(store, one, other, "friend");
  put(store, other, one, "friend");
  endAsk(store, one, other);
}
/** A request between two players is answered or over, so no line asks for an answer any more. */
function endAsk(store: Store, one: number, other: number) {
  if (partOf(store, "messages") === null) return;
  untell(store, one, friendKey(other));
  untell(store, other, friendKey(one));
}

/**
 * The room of a write call. What adds has a share of the day, and blocking has one of its own that is larger, so that no flood of new friends keeps somebody from blocking.
 * `free`: it asks nothing. Such a call only ends what an earlier one with room made, or it is one of the few that a player has each day when the share is used up: worker/calls/friends.ts.
 */
function write<Said>(store: Store, who: FriendsOf, me: Side, what: "adds" | "blocks" | "free", budget: Room, now: number, run: () => Said): Said | Refusal {
  const game = isGame(who);
  if (what === "free") return store.change(now, run as () => never, game ? "open_taken" : "friends") as Said;
  if (game) return what === "adds" ? gameCall(store, budget, now, run, "open_friends", me.made ? undefined : FRIEND_SHARES.player) : gameCall(store, budget, now, run, "open_taken");
  const over = overBudget(store, budget, now);
  if (over) return over;
  const today = store.today(now);
  if (today.friends >= (budget.rows * FRIEND_SHARES.server) / 100) return brake(store, now, "friends_share_used", today.refused_json);
  return store.change(now, run as () => never, "friends") as Said;
}

export type Asked = { as: "friend" | "follow" | "block"; agreed?: true };
/**
 * Asks to be friends, accepts, follows or blocks. The same again writes nothing.
 * Every question about the other person is asked in each case, also when there is no such person, so that the time of an answer says nothing either.
 * What is refused because of the caller alone comes first. It depends on nobody else.
 */
export function relate(store: Store, who: FriendsOf, other: Other, { as, agreed }: Asked, budget: Room, now: number, last = false): Refusal | { is: Kind } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const { friends: level } = metaOf(store);
  if (!level) return no(store, { refused: "friends_off" });
  const found = findOther(store, other);
  const them = found?.number === me.number ? undefined : found;
  const number = them?.number ?? 0;
  const [own, theirs] = [bondOf(store, me.number, number, now), bondOf(store, number, me.number, now)];
  const [held, others] = [heldBy(store, me.number, now), heldBy(store, number, now)];

  if (as === "block") {
    if (own === "block") return { is: "block" };
    if (held.block >= FRIENDS.blocked) return no(store, { refused: "too_many_friends" });
    // A game hears the same for a handle that is not there, and there is nothing to block. A server names its own players, so it hears that it has none.
    if (!them) return isGame(who) ? { is: "block" } : no(store, { refused: "no_player" });
    const ends = own !== undefined || (theirs !== undefined && theirs !== "block");
    return write(store, who, me, ends || last || !isGame(who) ? "free" : "blocks", budget, now, () => {
      store.all("DELETE FROM bond WHERE player = ? AND other = ? AND kind <> 'block'", number, me.number);
      put(store, me.number, number, "block");
      endAsk(store, me.number, number);
      dropInvites(store, me.number, number);
      store.all("DELETE FROM player_code WHERE player = ? AND kind = 'friend'", me.number); // Or who was blocked could use it with another account.
      return { is: "block" as const };
    });
  }

  if (me.restricted) return no(store, { refused: "player_restricted" });
  const may = !!them && them.hidden < 2 && !them.restricted && own !== "block" && theirs !== "block";
  if (may && own === "friend") return { is: "friend" };
  if (as === "follow") {
    const followers = isFollowedBy(store, number);
    if (level === 2 && me.made) return no(store, { refused: "friend_sign_in_first" });
    if (may && level === 2 && own === "follow") return { is: "follow" };
    if (held.follow >= FRIENDS.following) return no(store, { refused: "too_many_friends" });
    if (!may || level < 2 || !them.followers || followers >= FRIENDS.followers) return no(store, { refused: "cannot_ask" });
    return write(store, who, me, "adds", budget, now, () => (put(store, me.number, number, "follow"), { is: "follow" as const }));
  }

  const accepts = may && level === 2 && theirs === "asked";
  if (held.friend >= FRIENDS.friends) return no(store, { refused: "too_many_friends" });
  if (!accepts && !agreed) {
    if (level === 2 && me.made) return no(store, { refused: "friend_sign_in_first" });
    if (may && level === 2 && own === "asked") return { is: "asked" };
    if (held.asked >= FRIENDS.asked) return no(store, { refused: "too_many_friends" });
  }
  if (!may || others.friend >= FRIENDS.friends || !(accepts || agreed || (level === 2 && them.requests))) return no(store, { refused: "cannot_ask" });
  return write(store, who, me, "adds", budget, now, () => {
    if (accepts || agreed) makeFriends(store, me.number, number);
    else {
      const ends = now + FRIENDS.asked_days * DAY;
      put(store, me.number, number, "asked", ends);
      if (hasTemplate(store, "friend.asked")) tell(store, { player: number, kind: "friend.asked", key: friendKey(me.number), data: null, ends, loud: true, about: me.number }, now);
    }
    return { is: accepts || agreed ? ("friend" as const) : ("asked" as const) };
  });
}

/**
 * Ends everything between two players but the other one's block: it unfriends, declines, takes a request back, unfollows, removes a follower and lifts a block.
 * It works while friends are off too, for what is left. To lift a block asks for room, as it is no way out of anything, and a loop with blocking would write without end.
 */
export function unrelate(store: Store, who: FriendsOf, other: Other, budget: Room, now: number, last = false): Refusal | { removed: boolean } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const them = findOther(store, other);
  if (!them) return { removed: false };
  const kindOf = (player: number, to: number) => store.all<{ kind: Kind }>("SELECT kind FROM bond WHERE player = ? AND other = ?", player, to)[0]?.kind;
  const [own, theirs] = [kindOf(me.number, them.number), kindOf(them.number, me.number)];
  const both = theirs !== undefined && theirs !== "block";
  if (own === undefined && !both) return { removed: false };
  return write(store, who, me, own === "block" && !both && !last ? "blocks" : "free", budget, now, () => {
    store.all("DELETE FROM bond WHERE player = ? AND other = ?", me.number, them.number);
    store.all("DELETE FROM bond WHERE player = ? AND other = ? AND kind <> 'block'", them.number, me.number);
    endAsk(store, me.number, them.number);
    dropInvites(store, me.number, them.number);
    return { removed: them.hidden < 2 }; // Whoever is hidden from everyone is in no list, so this says nothing of them either.
  });
}

export type Switches = { takes_requests?: boolean; takes_followers?: boolean; show_online?: boolean; takes_invites?: boolean; in_recent?: boolean };
type SwitchesOf = Switches & { takes_requests: boolean; takes_followers: boolean };
/** The two that are on until the player says no: the column of the no, and the part of the app. */
const NOES = { takes_invites: ["no_invites", "invites"], in_recent: ["no_recent", "recent_players"] } as const;
const isNo = (name: string): name is keyof typeof NOES => name in NOES;
/** Those two as an answer says them: only when the app has the part, or somebody sent one. */
const noesOf = (store: Store, me: Side, sent: Switches = {}): Switches =>
  Object.fromEntries((["takes_invites", "in_recent"] as const).flatMap((name) => (sent[name] !== undefined || partOf(store, NOES[name][1]) ? [[name, sent[name] ?? !me[NOES[name][0]]]] : [])));
/** Whether others may ask this player, follow them, invite them to play and see them among recent players, and whether friends see when they are online. Off always works, comes first, and takes the followers and the connections along. On again is a new yes. */
export function setSwitches(store: Store, who: FriendsOf, sent: Switches, budget: Room, now: number): Refusal | SwitchesOf {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const { friends, friends_round, online, online_round } = metaOf(store);
  const is = { takes_requests: !!me.requests, takes_followers: !!me.followers, show_online: !!me.shows, takes_invites: !me.no_invites, in_recent: !me.no_recent };
  const names = (["takes_requests", "takes_followers", "show_online", "takes_invites", "in_recent"] as const).filter((name) => sent[name] !== undefined && sent[name] !== is[name]);
  const [off, on] = [names.filter((name) => !sent[name]), names.filter((name) => sent[name])];
  if (off.length) {
    write(store, who, me, "free", budget, now, () => {
      store.all(`UPDATE player SET ${off.map((name) => (isNo(name) ? `${NOES[name][0]} = 1` : `${name} = 0`))} WHERE number = ?`, me.number);
      // However many there are: nobody can ask for fewer.
      if (off.includes("takes_followers")) store.taking(() => void store.all("DELETE FROM bond WHERE kind = 'follow' AND kind <> 'friend' AND other = ?", me.number));
      if (off.includes("show_online")) store.leave([me]);
      if (off.includes("in_recent")) leaveMet(store, me.number); // What is stored would only wait for its end.
      if (off.includes("takes_invites")) quietInvites(store, me.number);
    });
  }
  if ((sent.takes_requests || sent.takes_followers) && friends < 2) return no(store, { refused: "friends_off" });
  if (sent.show_online && !online) return no(store, { refused: "online_off" });
  if (on.length) {
    if (me.restricted) return no(store, { refused: "player_restricted" });
    const said = write(store, who, me, "adds", budget, now, () => {
      store.all(`UPDATE player SET ${on.map((name) => (isNo(name) ? `${NOES[name][0]} = 0` : `${name} = ${name === "show_online" ? online_round : friends_round}`))} WHERE number = ?`, me.number);
      if (on.includes("show_online")) store.leave([me]); // One that was only for messages shows nobody. The game opens a new one.
    });
    if (said) return said;
  }
  const { takes_requests = is.takes_requests, takes_followers = is.takes_followers, show_online = is.show_online } = sent;
  return { takes_requests, takes_followers, ...((online || sent.show_online !== undefined) && { show_online }), ...noesOf(store, me, sent) };
}

/* ---- A code: whoever types it is a friend at once, because one gave it and the other took it. ---- */

const hashOf = (store: Store, code: string) => store.hash(`friend ${code}`);

/** A new code takes the place of the one before. We keep the hash only. */
export function makeFriendCode(store: Store, who: FriendsOf, budget: Room, now: number): Refusal | { code: string; expires_at: string } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  if (!metaOf(store).friends) return no(store, { refused: "friends_off" });
  if (me.restricted) return no(store, { refused: "player_restricted" });
  return write(store, who, me, "adds", budget, now, () => {
    const code = lettersOf(8);
    const ends = now + (FRIENDS.code_hours * DAY) / 24;
    store.all("INSERT INTO player_code (player, kind, hash, ends) VALUES (?, 'friend', ?, ?) ON CONFLICT (player, kind) DO UPDATE SET hash = excluded.hash, ends = excluded.ends", me.number, hashOf(store, code), ends);
    return { code, expires_at: iso(ends)! };
  });
}

/** Once. A wrong code, an old one, a used one, one's own, and one of somebody who blocked the caller or cannot take a friend get the same answer, and write nothing. */
export function takeFriendCode(store: Store, who: FriendsOf, code: string, budget: Room, now: number): Refusal | { friend: Person } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  if (!metaOf(store).friends) return no(store, { refused: "friends_off" });
  if (me.restricted) return no(store, { refused: "player_restricted" });
  const [owner] = store.all<{ player: number }>("SELECT player FROM player_code WHERE hash = ? AND kind = 'friend' AND ends > ?", hashOf(store, code), now);
  const number = owner?.player ?? 0;
  const them = sideOf(store, number) as Side | undefined;
  const [own, theirs] = [bondOf(store, me.number, number, now), bondOf(store, number, me.number, now)];
  const [held, others] = [heldBy(store, me.number, now), heldBy(store, number, now)];
  const may = !!them && number !== me.number && them.hidden < 2 && !them.restricted && own !== "block" && theirs !== "block";
  const friend = () => personOf(store, them!, isGame(who));
  if (may && own === "friend") return { friend: friend() };
  if (held.friend >= FRIENDS.friends) return no(store, { refused: "too_many_friends" });
  if (!may || others.friend >= FRIENDS.friends) return no(store, { refused: "wrong_friend_code" });
  return write(store, who, me, "adds", budget, now, () => {
    store.all("DELETE FROM player_code WHERE player = ? AND kind = 'friend'", number);
    makeFriends(store, me.number, number);
    return { friend: friend() };
  });
}

/* ---- Lists. ---- */

export type Person = { player?: string; handle: string; name?: string; tag?: number; label: string; look: Small | null; worn?: Record<string, string> };
/** Somebody in a list, as a board shows them. `shy`: without a name and a look for one who is not on public boards, or a list would show more than a board does. */
export function personOf(store: Store, row: Shown, game: boolean, shy = false): Person {
  const closed = shy && row.hidden > 0;
  const worn = wornOf(store, row);
  return {
    ...(!game && { player: row.id }),
    handle: row.handle,
    ...named(closed ? { ...row, name: null } : row, allNumbered(store, [row])),
    look: closed || row.look_json === null ? null : (JSON.parse(row.look_json) as Small),
    ...(worn && { worn }),
  };
}

/** The other player whom a message names, as the list of friends shows them: inbox.ts. Null when the player must not hear of them any more: they are no friend, a request is over, one of the two blocked the other, or they are hidden from everyone. The other one of a match in a tournament is named also without a friendship, and in spite of a block: they play against each other. */
export function aboutPerson(store: Store, player: number, other: number, kind: string, now: number): { handle: string; label: string } | null {
  const row = sideOf(store, other);
  if (!row || row.hidden > 1) return null;
  const [mine, theirs] = [bondOf(store, player, other, now), bondOf(store, other, player, now)];
  if (kind === "tournament") {
    const { handle, label } = personOf(store, row, true, false);
    return { handle, label };
  }
  if (mine === "block" || theirs === "block") return null;
  if (kind === "friend.asked" ? theirs !== "asked" : mine !== "friend") return null;
  // Invites that are turned off keep their lines, and no line may show one.
  if (kind === "invite" && (row.restricted || !partOf(store, "invites"))) return null;
  const { handle, label } = personOf(store, row, true, kind !== "friend.asked");
  return { handle, label };
}

/** Each list: its kind, whose rows it has, and whether the people in it have not come to this player by themselves. */
const LISTS = {
  friends: ["friend", "player", false],
  asked_you: ["asked", "other", false],
  you_asked: ["asked", "player", true],
  following: ["follow", "player", true],
  followers: ["follow", "other", false],
  blocked: ["block", "player", true],
} as const;

/** One page of a player's own list, and their switches. `isOnline`: a friend has `online` only while both let friends see it, so that nobody looks without being seen. Whoever is hidden from everyone is in none. It goes on while friends are off, for what is left. `next` is our number of the last person. */
export function listFriends(store: Store, who: FriendsOf, list: FriendList, from: number, now: number, page = FRIENDS.page, isOnline: (handle: string) => boolean = () => false) {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const { online } = metaOf(store);
  const about = { mode: friendsMode(store), takes_requests: !!me.requests, takes_followers: !!me.followers, ...(online && { show_online: !!me.shows }), ...noesOf(store, me), list };
  if (list === "recent") {
    const met = recentOf(store, me, now);
    return "refused" in met ? met : { ...about, people: met.map(({ met_on, friend, ...row }) => ({ ...personOf(store, row, isGame(who)), met_on, ...(friend && { friend: true as const }) })), next: null };
  }
  const [kind, whose, shy] = LISTS[list];
  const theirs = whose === "other";
  const rows = store.all<Shown & { number: number; shows: number; ends: number | null }>(
    `SELECT number, ${SHOWN}, show_online = online_round AS shows, ends FROM bond CROSS JOIN player ON number = ${theirs ? "bond.player" : "bond.other"} CROSS JOIN meta
     WHERE kind = ? ${theirs ? "AND kind <> 'friend' AND bond.other = ? AND bond.player > ?" : "AND bond.player = ? AND bond.other > ?"} AND (ends IS NULL OR ends > ?) AND hidden < 2 ORDER BY ${theirs ? "bond.player" : "bond.other"} LIMIT ?`,
    kind,
    me.number,
    from,
    now,
    page + 1,
  );
  const people = rows.slice(0, page);
  const sees = online && me.shows && list === "friends";
  return {
    ...about,
    people: people.map((row) => ({ ...personOf(store, row, isGame(who), shy), ...(sees && row.shows && { online: isOnline(row.handle) }), ...(row.ends !== null && { expires_at: iso(row.ends)! }) })),
    next: rows.length > page ? people.at(-1)!.number : null,
  };
}

/** The player who connects, for online.ts: by our id. And whether they have a friend whom a list would show. */
export function onlineSide(store: Store, id: string) {
  const [me] = store.all<Side>(`SELECT ${SIDE} WHERE external_id = ?`, id);
  return me && { ...me, friend: store.all("SELECT 1 FROM bond CROSS JOIN player ON number = other WHERE bond.player = ? AND kind = 'friend' AND hidden < 2 LIMIT 1", me.number).length > 0 };
}

/** The handles of everybody whom a player blocked and who blocked them, for whoever puts players together. Never for an answer: nobody may see who blocked them. */
export const blocksOf = (store: Store, player: number) =>
  store
    .all<{ handle: string }>(
      `SELECT handle FROM bond JOIN player ON number = other WHERE bond.player = ?1 AND kind = 'block'
       UNION SELECT handle FROM bond JOIN player ON number = bond.player WHERE other = ?1 AND kind = 'block' ORDER BY handle`,
      player,
    )
    .map(({ handle }) => handle);

/** The developer's ids of those who have a line on a player's board of friends. Nobody whom the developer only keeps, and nobody who is not on public boards: a player who hid themself was told that nobody else sees their line. */
export const onBoardOf = (store: Store, id: string, of: "friends" | "following") =>
  store
    .all<{ id: string }>(
      "SELECT p.external_id AS id FROM player me CROSS JOIN bond ON bond.player = me.number CROSS JOIN player p ON p.number = bond.other WHERE me.external_id = ? AND kind = ? AND p.hidden = 0 AND p.restricted IS NULL",
      id,
      of === "friends" ? "friend" : "follow",
    )
    .map((row) => row.id);

/** How many of each a player has, for the developer's page: numbers only. Undefined when there is nothing. */
export function friendCounts(store: Store, player: number, now: number) {
  const { friend: friends, follow: following, block: blocked } = heldBy(store, player, now);
  const followers = isFollowedBy(store, player);
  return friends || following || blocked || followers ? { friends, following, followers, blocked } : undefined;
}

type FriendsCopy = Partial<Switches & Record<keyof typeof LISTS, { handle: string; expires_at?: string }[]> & { code: { expires_at: string } }>;
/**
 * For the player's own copy. The others are a handle and nothing more, because the rest is data of theirs. It never says who blocked this player: that is theirs too.
 * Nor does it have anybody who is hidden from everyone, whom no list has.
 */
export function friendsOfCopy(store: Store, player: number, now: number): FriendsCopy | undefined {
  const me = sideOf(store, player);
  const lists = Object.entries(LISTS).flatMap(([list, [kind, whose]]): [string, { handle: string; expires_at?: string }[]][] => {
    const theirs = whose === "other";
    const rows = store.all<{ handle: string; ends: number | null }>(
      `SELECT handle, ends FROM bond CROSS JOIN player ON number = ${theirs ? "bond.player" : "bond.other"} WHERE kind = ? ${theirs ? "AND kind <> 'friend' AND bond.other" : "AND bond.player"} = ? AND hidden < 2 AND (ends IS NULL OR ends > ?) ORDER BY number`,
      kind,
      player,
      now,
    );
    return rows.length ? [[list, rows.map(({ handle, ends }) => ({ handle, ...(ends !== null && { expires_at: iso(ends)! }) }))]] : [];
  });
  const [code] = store.all<{ ends: number }>("SELECT ends FROM player_code WHERE player = ? AND kind = 'friend'", player);
  const said = { ...(me.requests && { takes_requests: true }), ...(me.followers && { takes_followers: true }), ...(me.shows && { show_online: true }), ...Object.fromEntries(lists), ...(code && { code: { expires_at: iso(code.ends)! } }) };
  return Object.keys(said).length ? said : undefined;
}

/* ---- When a player goes, or two become one. ---- */

/** All of it on both sides, and the code. In four statements that each go by a key: one with OR would read the whole table. */
export function dropBonds(store: Store, player: number) {
  store.all("DELETE FROM bond WHERE (player, other) IN (SELECT other, player FROM bond WHERE player = ?)", player);
  store.all("DELETE FROM bond WHERE kind IN ('asked', 'follow', 'block') AND kind <> 'friend' AND other = ?", player);
  store.all("DELETE FROM bond WHERE player = ?", player);
  store.all("DELETE FROM player_code WHERE player = ?", player);
}

/** The strictest of two rows about the same person stays: a block, a friend, a request, a follow. */
const STRICTER = "ON CONFLICT DO UPDATE SET kind = excluded.kind, ends = excluded.ends WHERE instr('follow asked friend block', excluded.kind) > instr('follow asked friend block', kind)";
/**
 * What a guest has goes to the player who stays, in both columns, and what is between the two goes. With `blocks` only blocks go along, and the guest keeps theirs: they stay a player of their own.
 * A block on either side ends the rest. No limit stops it. What is left of the guest goes with `remove`.
 */
export function joinBonds(store: Store, guest: number, to: number, blocks = false) {
  const only = blocks ? "AND kind = 'block'" : "";
  for (const [one, other] of [[guest, to], [to, guest]] as const) if (!blocks) store.all("DELETE FROM bond WHERE player = ? AND other = ?", one, other);
  store.all(`INSERT INTO bond (player, other, kind, ends) SELECT ?1, other, kind, ends FROM bond WHERE player = ?2 AND other <> ?1 ${only} ${STRICTER}`, to, guest);
  store.all(`INSERT INTO bond (player, other, kind, ends) SELECT player, ?1, kind, ends FROM bond WHERE kind IN ('asked', 'follow', 'block') AND kind <> 'friend' AND other = ?2 AND player <> ?1 ${only} ${STRICTER}`, to, guest);
  if (!blocks) store.all(`INSERT INTO bond (player, other, kind, ends) SELECT other, ?1, 'friend', NULL FROM bond WHERE player = ?2 AND kind = 'friend' ${STRICTER}`, to, guest);
  store.all("DELETE FROM bond WHERE player = ?1 AND kind <> 'block' AND other IN (SELECT player FROM bond WHERE kind = 'block' AND kind <> 'friend' AND other = ?1)", to);
  store.all("DELETE FROM bond WHERE (player, other) IN (SELECT other, player FROM bond WHERE player = ? AND kind = 'block') AND kind <> 'block'", to);
  // A block that came along ends the open code, as one made by hand does. It is asked while the guest still has their rows.
  store.all("DELETE FROM player_code WHERE player = ? AND kind = 'friend' AND EXISTS (SELECT 1 FROM bond WHERE player = ? AND kind = 'block')", to, guest);
  dropUnfriended(store, to);
}
/** For a player who has nothing of their own yet. */
export const joinSwitches = (store: Store, guest: number, to: number) =>
  void store.all(
    "UPDATE player SET takes_requests = max(takes_requests, g.requests), takes_followers = max(takes_followers, g.followers), show_online = max(show_online, g.shows) FROM (SELECT takes_requests AS requests, takes_followers AS followers, show_online AS shows FROM player WHERE number = ?) AS g WHERE number = ? AND (g.requests <> 0 OR g.followers <> 0 OR g.shows <> 0)",
    guest,
    to,
  );

/* ---- For an export and a restore. ---- */

/** Whether a player blocked somebody, or somebody blocked them. A restore brings back both, also when the older copy has neither: worker/restore-rules.ts. */
export const hasBlock = (store: Store, player: number) =>
  store.all("SELECT 1 FROM bond WHERE player = ?1 AND kind = 'block' UNION ALL SELECT 1 FROM bond WHERE kind = 'block' AND kind <> 'friend' AND other = ?1 LIMIT 1", player).length > 0;

/** The lines of the players after `from` who have somebody, or a switch that is on. `bytes`: about how long a piece may get. */
export function friendLines(store: Store, from: number, bytes: number, now: number) {
  // With codes only, requests and followers that are still there are on their way out. A copy must not keep them, or a restore would bring them back for good.
  const kinds = friendsMode(store) === "open" ? "" : "AND kind IN ('friend', 'block')";
  const players = store.all<{ number: number; id: string; requests: number; followers: number; shows: number }>(
    `SELECT ${SIDE} WHERE number > ? AND (takes_requests = friends_round OR takes_followers = friends_round OR show_online = online_round OR EXISTS (SELECT 1 FROM bond WHERE bond.player = number)) ORDER BY number LIMIT 500`,
    from,
  );
  const lines: string[] = [];
  let size = 0;
  for (const { number, id, requests, followers, shows } of players) {
    const bonds = store
      .all<{ player: string; kind: Kind; ends: number | null }>(`SELECT external_id AS player, kind, ends FROM bond CROSS JOIN player ON number = other WHERE bond.player = ? ${kinds} AND (ends IS NULL OR ends > ?) ORDER BY other`, number, now)
      .map(({ player, kind, ends }) => ({ player, kind, ...(ends !== null && { expires_at: iso(ends) }) }));
    const line = JSON.stringify({ friends_of: id, ...(requests && { takes_requests: true }), ...(followers && { takes_followers: true }), ...(shows && { show_online: true }), bonds });
    lines.push(line);
    size += line.length;
    from = number;
    if (size >= bytes) return { lines, next: from };
  }
  return { lines, next: players.length === 500 ? from : null };
}

export type FriendsLine = { friends_of: string; takes_requests?: true; takes_followers?: true; show_online?: true; bonds: { player: string; kind: string; expires_at?: number }[] };
/** Both have to be here. `show_online` never comes back: whether friends see somebody online is only ever their own new yes. Loaded after all players, from the copy that worker/restore-rules.ts chooses. */
export function restoreFriends(store: Store, { friends_of, takes_requests, takes_followers, bonds }: FriendsLine) {
  const player = numberOf(store, friends_of);
  if (player === undefined) return;
  const { friends_round } = metaOf(store);
  if (takes_requests || takes_followers) store.all("UPDATE player SET takes_requests = ?, takes_followers = ? WHERE number = ?", takes_requests ? friends_round : 0, takes_followers ? friends_round : 0, player);
  for (const { player: id, kind, expires_at } of bonds) {
    const other = numberOf(store, id);
    if (other !== undefined) store.all("INSERT INTO bond (player, other, kind, ends) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", player, other, kind, expires_at ?? null);
  }
}
export const restoreMode = (store: Store, mode: "codes" | "open") => void store.all("UPDATE meta SET friends = ?1 WHERE friends <> ?1", LEVELS.indexOf(mode));
export const restoreOnline = (store: Store) => void store.all("UPDATE meta SET online = 1 WHERE online = 0");
