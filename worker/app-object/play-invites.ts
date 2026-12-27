import { INVITES } from "../numbers";
import type { Room } from "../guard";
import { MINUTE } from "./day";
import { many } from "./format";
import { type FriendsOf, type Other, type Person, SHOWN, type Shown, type Side, bondOf, findOther, friendsMode, isGame, mine, personOf } from "./friends";
import { hasTemplate, parsed, tell, untell } from "./inbox";
import { type By, no, partCall } from "./made";
import { queue } from "./outbox";
import { type PartLife, partOf, savePart } from "./parts";
import { isWaiting } from "./push";
import type { Refusal } from "./score";
import { DAY, type Store, iso } from "./store";

/**
 * Invites of a friend to play. One line for two players in one direction, by the app's clock. It stays open for the time of the setup, from a minute to 7 days.
 * The line stays for a day because the limits are counted from it, and longer while the invite is open: `gone`.
 * Within an hour another one to the same friend changes the first, and rings nothing. Later, one with other `data` is a new one, also while the first is open.
 * Who sends one never learns that it was declined, and hears the same answer whatever the reason is that somebody cannot be invited. So a declined line changes as an open one does, and only the friend doesn't see it. That holds for the hour, also when it was taken back in between.
 */

type State = "open" | "accepted" | "declined" | "withdrawn";
type Line = { sent: number; ends: number; state: State; data_json: string | null; times: number; changes: number };
/** `player` is who is invited, and `other` who invites. */
const lineOf = (store: Store, player: number, other: number) => store.all<Line>("SELECT sent, ends, state, data_json, times, changes FROM play_invite WHERE player = ? AND other = ?", player, other)[0];
const inboxKey = (inviter: number) => `invite ${inviter}`;
export const secondsUntil = (then: number, now: number) => Math.max(1, Math.ceil((then - now) / 1000));

/** Who calls, for the share of the day. */
export const callerOf = (who: FriendsOf, me: Side): By => (!isGame(who) ? "server" : me.made ? "guest" : "player");
/** A no, a removal or a decline. It asks for no room, and what it writes keeps nobody else out. */
export const freely = <Said>(store: Store, who: FriendsOf, now: number, run: () => Said): Said => store.change(now, run as () => never, isGame(who) ? "open_taken" : "invites") as Said;
export const isBlocked = (store: Store, one: number, other: number, now: number) => [bondOf(store, one, other, now), bondOf(store, other, one, now)].includes("block");

/** Invites a friend, or changes the invite of this hour. */
export function invite(store: Store, who: FriendsOf, other: Other, data: object | null, budget: Room, now: number): Refusal | { invited: true; expires_at: string } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const settings = partOf(store, "invites");
  if (!settings) return no(store, { refused: "part_off", part: "invites" });
  if (me.restricted) return no(store, { refused: "player_restricted" });
  // Everything about the other one is read in each case, so that the time of an answer says nothing either.
  const found = findOther(store, other);
  const them = found?.number === me.number ? undefined : found;
  const number = them?.number ?? 0;
  const [own, theirs, line] = [bondOf(store, me.number, number, now), bondOf(store, number, me.number, now), lineOf(store, number, me.number)];
  if (!them || own !== "friend" || theirs === "block" || them.restricted || them.hidden > 1 || them.no_invites) return no(store, { refused: "cannot_invite" });

  const data_json = data && JSON.stringify(data);
  // The same answer whatever became of it: a declined one looks like one that nobody answered, and an answer can get lost.
  if (line && line.ends > now && line.state !== "withdrawn" && line.data_json === data_json) return { invited: true, expires_at: iso(line.ends)! };
  const today = now - (now % DAY);
  const ends = now + settings.minutes * MINUTE;
  const [used] = store.all<{ sent: number; changes: number }>("SELECT ifnull(sum(iif(sent >= ?1, times, 0)), 0) AS sent, ifnull(sum(iif(sent >= ?1 OR sent > ?2, changes, 0)), 0) AS changes FROM play_invite WHERE other = ?3", today, now - INVITES.same * MINUTE, me.number) as [{ sent: number; changes: number }];
  const say = (loud: boolean) => {
    // Who is hidden from everyone is not in the friend's list, so nothing may tell of the invite.
    if (me.hidden < 2 && hasTemplate(store, "invite")) tell(store, { player: number, kind: "invite", key: inboxKey(me.number), data, ends, loud, about: me.number }, now);
    return { invited: true as const, expires_at: iso(ends)! };
  };

  const again = line ? line.sent + INVITES.same * MINUTE : 0;
  if (line && again > now) {
    if (used.changes >= INVITES.most) return no(store, { refused: "invited_lately", retry_after: secondsUntil(again, now) });
    return partCall(store, budget, "invites", callerOf(who, me), now, () => {
      store.all("UPDATE play_invite SET ends = ?, gone = max(sent + ?, ?), data_json = ?, state = iif(state = 'declined', state, 'open'), changes = changes + 1 WHERE player = ? AND other = ?", ends, DAY, ends, data_json, number, me.number);
      if (line.state === "declined") return { invited: true as const, expires_at: iso(ends)! };
      // A ring that still waits is for the line that goes now, so it is planned again. It is the same one.
      return say(isWaiting(store, number, "invite", inboxKey(me.number)));
    });
  }
  if (used.sent >= INVITES.most) return no(store, { refused: "too_many_play_invites", retry_after: secondsUntil(today + DAY, now) });
  const [got] = store.all<{ n: number; loud: number | null }>("SELECT ifnull(sum(iif(sent >= ?, times, 0)), 0) AS n, max(loud) AS loud FROM play_invite WHERE player = ?", today, number) as [{ n: number; loud: number | null }];
  const rings = used.sent < INVITES.sent;
  const loud = rings && got.n < INVITES.got && now - (got.loud ?? -Infinity) > INVITES.push * MINUTE; // The sender is not told.

  return partCall(store, budget, "invites", callerOf(who, me), now, () => {
    const same = !!line && line.sent >= today;
    store.all(
      `INSERT INTO play_invite (player, other, sent, ends, state, data_json, loud, times, gone, changes) VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET sent = excluded.sent, ends = excluded.ends, state = 'open', data_json = excluded.data_json, loud = excluded.loud, times = excluded.times, gone = excluded.gone, changes = excluded.changes`,
      number, me.number, now, ends, data_json, loud ? now : null, same ? line.times + 1 : 1, Math.max(now + DAY, ends), same ? line.changes : 0,
    );
    if (rings && me.hidden < 2) queue(store, "invite.sent", { player: them.id }, now);
    // A silent one can take the place of one that still waits for the end of the quiet hours. That ring is planned again, or it would go with the old line.
    return say(loud || isWaiting(store, number, "invite", inboxKey(me.number)));
  });
}

/** Says yes. The same answer again until the invite ends, because an answer can get lost. */
export function acceptInvite(store: Store, who: FriendsOf, other: Other, budget: Room, now: number): Refusal | { from: Person; data: object | null } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  if (!partOf(store, "invites")) return no(store, { refused: "part_off", part: "invites" });
  if (me.restricted) return no(store, { refused: "player_restricted" });
  const them = findOther(store, other);
  const line = them && lineOf(store, me.number, them.number);
  if (!them || !line || bondOf(store, me.number, them.number, now) !== "friend" || line.ends <= now || them.hidden > 1 || them.restricted || me.no_invites || (line.state !== "open" && line.state !== "accepted")) return no(store, { refused: "no_play_invite" });
  const said = { from: personOf(store, them, isGame(who)), data: parsed<object>(line.data_json) };
  if (line.state === "accepted") return said;
  return partCall(store, budget, "invites", callerOf(who, me), now, () => {
    store.all("UPDATE play_invite SET state = 'accepted' WHERE player = ? AND other = ?", me.number, them.number);
    quiet(store, me.number, them.number);
    return said;
  });
}

/** Declines the invite of the other one, and takes back one's own. It also works while invites are off. */
export function removeInvite(store: Store, who: FriendsOf, other: Other, now: number): Refusal | { removed: boolean } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const them = findOther(store, other);
  if (!them) return { removed: false };
  const [theirs, own] = [lineOf(store, me.number, them.number), lineOf(store, them.number, me.number)];
  const [declines, withdraws] = [theirs?.state === "open" && theirs.ends > now, !!own && own.state !== "withdrawn" && own.ends > now];
  if (!declines && !withdraws) return { removed: false };
  return freely(store, who, now, () => {
    if (declines) store.all("UPDATE play_invite SET state = 'declined' WHERE player = ? AND other = ?", me.number, them.number);
    // One that was declined stays that, or the next invite would come through. It ends, so it is in no list, as any other that was taken back.
    if (withdraws) store.all("UPDATE play_invite SET data_json = NULL, ends = iif(state = 'declined', 0, ends), state = iif(state = 'declined', state, 'withdrawn') WHERE player = ? AND other = ?", them.number, me.number);
    if (declines) quiet(store, me.number, them.number);
    if (withdraws) quiet(store, them.number, me.number);
    return { removed: them.hidden < 2 }; // As in `unrelate`: whoever is hidden from everyone is in no list.
  });
}

type Listed = Shown & Line & { no_invites: number };
const TO_ME = "play_invite.player = ?1 AND number = other AND restricted IS NULL AND state IN ('open', 'accepted')";
const FROM_ME = "play_invite.other = ?1 AND number = play_invite.player AND state <> 'withdrawn'";
/** Only between friends: when the developer turns friends off, the invites go piece by piece. */
const linesOf = (store: Store, player: number, where: string, now: number) =>
  store.all<Listed>(`SELECT ${SHOWN}, no_invites, sent, ends, state, data_json, times, changes FROM play_invite CROSS JOIN player WHERE ${where} AND ends > ?2 AND hidden < 2 AND EXISTS (SELECT 1 FROM bond WHERE bond.player = ?1 AND bond.other = number AND kind = 'friend') ORDER BY sent DESC, number LIMIT ${INVITES.shown}`, player, now);
const timesOf = (line: Line) => ({ sent_at: iso(line.sent)!, expires_at: iso(line.ends)!, accepted: line.state === "accepted" });

export function listInvites(store: Store, who: FriendsOf, now: number) {
  const me = mine(store, who);
  if ("refused" in me) return me;
  if (!partOf(store, "invites")) return no(store, { refused: "part_off", part: "invites" });
  const person = (line: Listed) => personOf(store, line, isGame(who));
  return {
    to_me: me.no_invites ? [] : linesOf(store, me.number, TO_ME, now).map((line) => ({ from: person(line), data: parsed<object>(line.data_json), ...timesOf(line) })),
    from_me: linesOf(store, me.number, FROM_ME, now).map((line) => ({ to: person(line), ...timesOf(line) })),
  };
}

/** The line in the inbox goes, and what waits to ring for it. */
function quiet(store: Store, player: number, inviter: number) {
  if (partOf(store, "messages") !== null) untell(store, player, inboxKey(inviter));
}
/** A player says no to invites: those that wait for an answer leave the inbox, with the name of the friend and the data to join. */
export function quietInvites(store: Store, player: number) {
  if (!store.extras) return;
  for (const { other } of store.all<{ other: number }>("SELECT other FROM play_invite WHERE player = ? AND state = 'open'", player)) quiet(store, player, other);
}
/** What is between two players ends with their friendship. Call it only inside `store.change`. */
export function dropInvites(store: Store, one: number, other: number) {
  if (!store.extras) return;
  for (const [player, inviter] of [[one, other], [other, one]] as const) if (store.all("DELETE FROM play_invite WHERE player = ? AND other = ? RETURNING 1", player, inviter).length) quiet(store, player, inviter);
}
/** One piece of all invites, after friends were turned off. How many went. Call it only inside `store.change`. */
export function endInvites(store: Store, piece: number) {
  if (!store.extras) return 0;
  const gone = store.all<{ player: number; other: number }>("DELETE FROM play_invite WHERE (player, other) IN (SELECT player, other FROM play_invite LIMIT ?) RETURNING player, other", piece);
  for (const { player, other } of gone) quiet(store, player, other);
  return gone.length;
}
/** `dropInvites` for all with whom a player is no friend any more, after a merge brought a block. */
export function dropUnfriended(store: Store, player: number) {
  if (!store.extras) return;
  const lines = store.all<{ one: number; other: number }>("SELECT player AS one, other FROM play_invite WHERE player = ?1 UNION SELECT player, other FROM play_invite WHERE other = ?1", player);
  for (const { one, other } of lines) if (!store.all("SELECT 1 FROM bond WHERE player = ? AND other = ? AND kind = 'friend'", one, other).length) dropInvites(store, one, other);
}

/** A time in the largest unit that holds it without a rest: 30 minutes, 2 hours, 7 days. */
const lasts = (minutes: number) => (minutes % 1440 === 0 ? many(minutes / 1440, "day") : minutes % 60 === 0 ? many(minutes / 60, "hour") : many(minutes, "minute"));

// A merge ends the invites of a guest, both ways: the line goes with the guest, and inbox.ts and push.ts take what says it. No copy has an invite either. The game sends it again.
export const playInvitesLife: PartLife = {
  settings: {
    invites: {
      words: (value, { parts, templates }) =>
        !value
          ? "Players can't invite each other to play."
          : `A player can invite a friend to play. An invite ends after ${lasts(value.minutes)}, and each player can say no to all of them.${
              parts.messages && !templates.some((one) => one.on === "invite" && !one.off) ? " The game has to ask for the list, because no message template has `on: \"invite\"`." : ""
            }`,
    },
  },
  // Both go with friends, which this save can turn off or on.
  check(store, sent, after) {
    if (sent.friends === undefined ? friendsMode(store) : sent.friends) return null;
    if (sent.invites || sent.recent_players) return { refused: "friends_off" };
    const ends = (["invites", "recent_players"] as const).filter((name) => after.parts[name] !== undefined);
    for (const name of ends) delete after.parts[name];
    return { writes: ends.map((name) => () => savePart(store, name, null)) };
  },
  remove(store, player) {
    store.all("DELETE FROM play_invite WHERE player = ?", player);
    for (const { invited } of store.all<{ invited: number }>("DELETE FROM play_invite WHERE other = ? RETURNING player AS invited", player)) quiet(store, invited, player);
  },
  // After a restore no invite is there, so its line leaves the inbox too. It could name a match for days, and accept none.
  sweep(store) {
    store.all("DELETE FROM inbox WHERE kind = 'invite' AND NOT EXISTS (SELECT 1 FROM play_invite WHERE player = inbox.player AND other = inbox.about)");
  },
  copy(store, player) {
    const now = store.now();
    const [me] = store.all<{ no_invites: number }>("SELECT no_invites FROM player WHERE number = ?", player);
    const said = (line: Listed) => ({ handle: line.handle, data: parsed<object>(line.data_json), ...timesOf(line) });
    const to_me = me?.no_invites ? [] : linesOf(store, player, TO_ME, now).map(said);
    const from_me = linesOf(store, player, FROM_ME, now).filter((line) => !line.no_invites).map(said); // That a friend said no to invites is theirs to tell.
    return to_me.length || from_me.length ? { play_invites: { to_me, from_me } } : {};
  },
};
