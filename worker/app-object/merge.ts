import { boardFor } from "./board";
import { bothMoved, joinCounters } from "./counter";
import { type Currency, balanceOf, heldOf, levelUp } from "./currency";
import { levelOf as pointsLevel } from "./level";
import { joinRan } from "./custom";
import { MOST, windowOf } from "./day";
import { listDeleted, remove, removeEntries } from "./erase";
import { joinBonds, joinSwitches } from "./friends";
import { type Reached, goalReached, levelAt, progressOfPlayer, removeGoals, setProgress, tellGoal } from "./goal";
import { entriesOf, setHidden, setSelfHidden } from "./hidden";
import { joinLeagues } from "./league";
import { moveLines } from "./log";
import { dropAway, renameInMessages } from "./outbox";
import { type Joins, joinNoes, lives } from "./parts";
import { boughtLeft } from "./purchases";
import { MOST_PASSKEYS, movePasskeys, passkeysOf } from "./passkey";
import { NOT_RESERVED, NO_NAME, isRefused, playerFor, setLook, waitingOf, whyNone } from "./player";
import { payLevels } from "./progress";
import { type Refusal, enter, oneCall } from "./score";
import { setChoice } from "./segment";
import { moveSaves, saveClashes } from "./saves";
import { moveSignIns, signInsApart } from "./sign-ins";
import { rulesOf } from "./setup";
import type { Store } from "./store";
import { joinRows, offsetIn, rowOf, warn, writeRow } from "./streak";
import { joinTeams, removeParts } from "./team";
import { dropStale, moveMarks } from "./unusual";
import { moveProofs } from "./waiting";
import { saySignedIn, waysOf } from "./ways";
import { fits, inWindow, putRecent, removeRecent } from "./window";
import type { Room } from "../guard";
import type { Way } from "../schemas";

/**
 * Puts what a guest has into another player, in one change, and removes the guest. The guest's id goes on the deleted list.
 * Everything that can refuse comes before the first write.
 * Where both have a total, a balance, a count of a goal or a counter, `add` adds them up, and `keep` names the one that stands.
 * Boards, streaks and leagues follow their own rules, whatever is sent. With `any` the one who goes away may be no guest.
 */

export type MergeInput = { guest: string; add: boolean; keep?: "player" | "guest"; saves?: "player" | "guest"; any?: boolean; signed_in_with?: Way | null };
/** `hash` and `at` are for the deleted list in D1. They are not part of an answer. */
export type Merged = (Refusal & { issues?: object[]; slots?: string[] }) | { duplicate: boolean; hash?: string; at?: number };

type Player = { number: number; handle: string; created: number; guest: number; provider: string | null; hidden_dev: number; hidden_self: number; studio: number; look_json: string | null; look_at: number | null; last_day: string | null; loaded: string | null; name: string | null; name_at: number | null; name_key: string | null; name_tag: number | null; name_late: number; name_changed: number | null; name_free: number; no_name: number; name_reported: number; no_feedback: number; no_segments: number; restricted: number | null };
const find = (store: Store, id: string) => store.all<Player>("SELECT number, handle, created, guest, provider, hidden_dev, hidden_self, studio, look_json, look_at, last_day, loaded, name, name_at, name_key, name_tag, name_late, name_changed, name_free, no_name, name_reported, no_feedback, no_segments, restricted FROM player WHERE external_id = ?", id)[0];

export function mergePlayers(store: Store, id: string, sent: MergeInput, key: string, budget: Room, now: number): Merged {
  return oneCall(store, { call: "merge", player: id }, budget, now, () => decide(store, id, sent, key, now));
}

/** What `merged` keeps of the choice, so that a restore makes the same one again. `fresh` and `unsigned` are what a restore cannot see: whether the player was new then, and whether the guest had no sign-in. */
export type How = Pick<MergeInput, "add" | "keep" | "saves" | "signed_in_with"> & Was;
export type Was = { fresh?: boolean; unsigned?: boolean };

/**
 * Call it only inside `store.change`. `here`: the number of the player who takes the guest in, for one who was deleted and came back: an older guest is no reason to keep them away.
 * `wasFresh`: only a restore says it, because by then the player is there in any case.
 */
export function decide(store: Store, id: string, { guest: guestId, add, keep, saves = keep, any, signed_in_with }: MergeInput, key: string, now: number, here?: number, was: Was = {}): Merged {
  if (guestId === id) return { refused: "bad_request", issues: [{ field: "guest", message: "Name the guest, not the player that they go to." }] };
  const hash = store.hash(guestId);
  const old = find(store, id);
  // First: after a merge the guest is gone, and the same call again must not hear that there is none.
  if (old && store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", old.number, key).length) {
    const [gone] = store.all<{ at: number }>("SELECT at FROM deleted WHERE hash = ?", hash);
    return { duplicate: true, ...(gone && { hash, at: gone.at }) };
  }
  const guest = find(store, guestId);
  if (!guest || (!any && !guest.guest)) return { refused: "not_a_guest" };
  // Later than every merge before it that one of the two was in, so that a restore sees the order of two at one moment.
  if (!store.quiet) {
    const before = [["hash", hash], ["hash", store.hash(id)], ["player", guest.number], ["player", old?.number ?? 0]].map(([by, value]) => store.all<{ at: number | null }>(`SELECT max(at) AS at FROM merged WHERE ${by} = ?`, value!)[0]!.at ?? 0);
    now = Math.max(now, ...before.map((at) => at + 1));
  }

  // What the developer only keeps stays where it is, on either side.
  if (guest.restricted !== null || (old && old.restricted !== null)) return { refused: "player_restricted" };

  const entries = entriesOf(store, guest.number);
  for (const entry of old && !keep ? entries : []) {
    const board = boardFor(store, entry.key)!;
    if (board.settings.mode !== "total") continue;
    if (windowOf(board.settings)) {
      const [own, more] = [inWindow(store, board, old!.number), inWindow(store, board, guest.number)];
      if (!own.length || !more.length) continue;
      if (!add) return { refused: "both_have_totals" };
      if (!fits(board, own, more)) return { refused: "total_too_large", board: board.key };
      continue;
    }
    const [mine] = store.all<{ score: number; tiebreak: number }>("SELECT score, tiebreak FROM entry WHERE player = ? AND board IN (?, ?) AND period = ?", old!.number, board.id, -board.id, entry.period);
    if (!mine) continue;
    if (!add) return { refused: "both_have_totals" };
    if (Math.max(Math.abs(mine.score + entry.score), Math.abs(mine.tiebreak + entry.tiebreak)) > MOST) return { refused: "total_too_large", board: board.key };
  }
  const setup = rulesOf(store);
  const { streaks, currencies, goals, counters, leagues } = setup;
  const balances = store.all<{ rule: number; amount: number; top: number }>("SELECT rule, amount, ifnull(top, amount) AS top FROM balance WHERE player = ?", guest.number);
  const theirs = progressOfPlayer(store, guest.number);
  const mine = old ? progressOfPlayer(store, old.number) : new Map<number, never>();
  if (old && !add && !keep) {
    if (balances.some(({ rule, amount }) => amount && balanceOf(store, old.number, rule))) return { refused: "both_have_totals" };
    // A goal for everyone has one count for all. What a player added to it is not a total of theirs.
    // Counts of two periods of a goal that starts again do not add up, so they are no two totals.
    if (goals.some((goal) => goal.for === "player" && theirs.has(goal.id) && mine.has(goal.id) && mine.get(goal.id)!.period === theirs.get(goal.id)!.period)) return { refused: "both_have_totals" };
    if (bothMoved(store, counters, old.number, guest.number, now)) return { refused: "both_have_totals" };
  }
  const clashes = old && !saves ? saveClashes(store, old.number, guest.number) : [];
  if (clashes.length) return { refused: "both_have_saves", slots: clashes };
  // Only with `any`: a guest has no passkey. None is left behind without a word.
  const passkeys = passkeysOf(store, guest.number).length;
  if (passkeys && passkeys + (old ? passkeysOf(store, old.number).length : 0) > MOST_PASSKEYS) return { refused: "too_many_passkeys" };
  // As with passkeys. Game Center can't come along, and that stops no merge: moveSignIns.
  if (any && old && signInsApart(store, guestId, id)?.refused === "too_many_sign_ins") return { refused: "too_many_sign_ins" };
  // One who had nothing, or was not there.
  const fresh = was.fresh ?? (!old || (here !== undefined && !any));
  const unsigned = was.unsigned ?? !waysOf(store, [guest]).size;
  const how: Joins = { add, keep, fresh, unsigned, bought: boughtLeft(store, keep === "guest" && old ? old.number : guest.number) };
  for (const life of lives()) {
    const no = life.clash?.(store, guest.number, old?.number ?? null, how);
    if (no) return no;
  }
  // The player is as old as the earlier of the two. One who was deleted since then stays away.
  const number = playerFor(store, id, guest.created) ?? here ?? null;
  if (number === null) return { refused: whyNone(store, id) };

  store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?)", number, key, now);
  // A guest who was hidden stays hidden: the developer said so about this person, or they did themself.
  setHidden(store, number, Math.max(old?.hidden_dev ?? 0, guest.hidden_dev));
  if (guest.hidden_self) setSelfHidden(store, number, true);
  // A player who was there keeps their own answer to the studio's other games. A new one brings the guest's.
  if (!old && guest.studio) store.all("UPDATE player SET studio = 1 WHERE number = ?", number);
  if (old && !old.studio) dropAway(store, guestId);
  // Who was no guest, or brings a passkey, leaves no guest behind, or all of it would go after the quiet days of a guest.
  if (!guest.guest) store.all("UPDATE player SET guest = 0 WHERE number = ? AND guest = 1", number);
  if (passkeys) movePasskeys(store, guest.number, number);
  // The board's own rule picks the entry that stays, and a total adds up, or with `keep` the one that it names stands.
  for (const entry of entries) {
    const board = boardFor(store, entry.key)!;
    if (windowOf(board.settings)) {
      const more = inWindow(store, board, guest.number);
      if (keep && more.length && board.settings.mode === "total" && inWindow(store, board, number).length) {
        if (keep === "player") continue;
        removeEntries(store, number, { board: board.id, period: "" });
        removeRecent(store, number, [board]);
      }
      putRecent(store, number, board, more, true);
      dropStale(store, number, board);
      continue;
    }
    if (keep && board.settings.mode === "total" && store.all("SELECT 1 FROM entry WHERE player = ? AND board IN (?, ?) AND period = ?", number, board.id, -board.id, entry.period).length) {
      // The one that does not stand leaves the teams too.
      removeParts(store, keep === "player" ? guest.number : number, { board: board.id, period: entry.period });
      if (keep === "player") continue;
      removeEntries(store, number, { board: board.id, period: entry.period });
    }
    enter(store, number, board, entry, true);
    dropStale(store, number, board);
  }

  const inTeam = joinTeams(store, guest.number, number);

  const who = { number, id };
  for (const { rule, ...theirs } of balances) joinBalance(store, currencies.find((one) => one.id === rule)!, who, guest.number, theirs, now, how);

  for (const streak of streaks) {
    const row = rowOf(store, guest.number, streak.id);
    if (!row) continue;
    const own = rowOf(store, number, streak.id);
    const joined = own ? joinRows(streak, own, row) : row;
    writeRow(store, number, streak.id, joined);
    // Of the two, the one who was there last says where the player is. The guest's own warning goes with the guest.
    const lastIn = ({ base, days }: typeof row) => days.at(-1)?.slice(-10) ?? base?.last ?? "";
    const [first, second] = own && lastIn(own) >= lastIn(row) ? [number, guest.number] : [guest.number, number];
    warn(store, number, streak, joined, offsetIn(store, first, streak) ?? offsetIn(store, second, streak) ?? 0, now);
  }

  const reached: Reached[] = [];
  for (const goal of goals) {
    const other = theirs.get(goal.id);
    if (!other) continue;
    const own = mine.get(goal.id);
    const best = own?.best ?? 0;
    // Of two periods, the later one stays as it is.
    if (own && own.period !== other.period) {
      const stays = (own.period ?? "") > (other.period ?? "") ? own : other;
      setProgress(store, number, goal.id, { ...stays, best: Math.max(best, other.best) }, best);
      continue;
    }
    // With `keep`, one of the two stands as it is. A goal for everyone has one count for all, so there is nothing to choose.
    if (own && keep && goal.for === "player") {
      const stays = keep === "guest" ? other : own;
      // `rare` follows a level that falls. A goal that starts again keeps the highest of all its periods.
      const high = goal.resets === "never" ? stays.level : Math.max(best, other.best);
      removeGoals(store, number, goal.id);
      setProgress(store, number, goal.id, { ...stays, best: high }, 0);
      continue;
    }
    const had = Math.max(own?.level ?? 0, other.level);
    // To the goal of a team, only what was added in the team that the player is in now.
    const adds = (side: keyof typeof inTeam) => goal.for !== "team" || inTeam[side];
    const counts = goal.steps.map((step, i) => Math.min(step.count, ((adds("mine") && own?.counts[i]) || 0) + ((adds("theirs") && other.counts[i]) || 0)));
    // A level never goes. Adding the counts can reach a new one, and that one pays. A goal that is off counts nothing more.
    const level = goal.for === "player" && !goal.off ? Math.max(had, levelAt(goal, counts)) : had;
    const done = level > had ? now : ([own, other].flatMap((one) => (one?.level === had && one.done !== null ? [one.done] : [])).sort((a, b) => a - b)[0] ?? null);
    setProgress(store, number, goal.id, { counts, level, done, period: other.period, best: Math.max(best, other.best, level) }, best);
    for (let one = had + 1; one <= level; one++) {
      reached.push({ goal, level: one });
      tellGoal(store, goal, one, id, now, now);
    }
    if (level > had) goalReached(store, goal, level, number, now);
  }
  payLevels(store, who, reached, setup, now);

  joinLeagues(store, leagues, who, guest.number, now);
  joinCounters(store, counters, number, guest.number, now, keep);
  joinRan(store, number, guest.number);
  joinNoes(store, guest.number, number);
  if (guest.no_segments) setChoice(store, number, false, now); // A no on either side wins. Before `last_day` moves, because A/B tests count by it.
  for (const life of lives()) life.merge?.(store, guest.number, number, now, how);
  if (signed_in_with !== undefined) saySignedIn(store, number, signed_in_with, now);

  if (guest.look_json !== null) setLook(store, number, JSON.parse(guest.look_json), guest.look_at!);
  moveName(store, guest.number, number);
  if (guest.last_day) store.all("UPDATE player SET last_day = ? WHERE number = ? AND ifnull(last_day, '') < ?", guest.last_day, number, guest.last_day);
  if (guest.loaded) store.all("UPDATE player SET loaded = ? WHERE number = ? AND ifnull(loaded, '') < ?", guest.loaded, number, guest.loaded);
  // Their messages to the developer, also over the most of one player. A stop on either side wins here too.
  store.all("UPDATE feedback SET player = ? WHERE player = ?", number, guest.number);
  moveSaves(store, guest.number, { number, id }, saves ?? "player", now); // Without a choice they are the same.
  if (guest.no_feedback) store.all("UPDATE player SET no_feedback = 1 WHERE number = ?", number);
  joinBonds(store, guest.number, number);
  // A player who was there keeps their own switches. One who is fresh has those of the guest.
  if (fresh) joinSwitches(store, guest.number, number);
  moveMarks(store, guest.number, number);
  // A score that waits is a new result and no total, so it comes along with any `keep`, also over the most of one player.
  moveProofs(store, guest.number, number);
  // A run that the guest started can end under the new id.
  store.all("UPDATE run SET player = ? WHERE player = ?", number, guest.number);
  // So that an event that is sent again under the new id does not count twice.
  store.all("UPDATE OR IGNORE event_key SET player = ? WHERE player = ?", number, guest.number);
  moveLines(store, guestId, id);
  renameInMessages(store, guestId, id);

  if (any) moveSignIns(store, guestId, id, now); // Only then: a guest has none.

  // For a restore of a copy from before this. A restore itself writes none: the lines of then come back by themselves.
  if (!store.quiet) store.all("INSERT INTO merged (hash, at, player, into_hash, born, how_json) VALUES (?, ?, ?, ?, ?, ?)", hash, now, number, store.hash(id), guest.created, JSON.stringify({ add, keep, saves, fresh, unsigned, signed_in_with } satisfies How));
  store.all("UPDATE merged SET player = ? WHERE player = ?", number, guest.number); // Whom the guest had taken in is the player's now.
  // What is left of the guest, and their codes for moving: a code of a guest must not open an account.
  remove(store, [{ number: guest.number, id: guestId }], true);
  listDeleted(store, hash, now, now);
  return { duplicate: false, hash, at: now };
}

/**
 * A guest's name goes to another player. A stop on either side wins. Else the account keeps its name, and takes the guest's when it has none, with its number, its mark and the time of the last change.
 * A name of the guest that waits for the AI check, or that is still to be looked at, goes along when the account has none and none waits.
 * The names that were refused, and those that the developer keeps for them, go along: it is the same person. So the account gets no name back that was refused for it. The guest has no name after it.
 */
export function moveName(store: Store, guest: number, player: number) {
  const NAME = ["name", "name_at", "name_key", "name_tag", "name_late", "name_changed", "name_free", "name_reported"] as const;
  type Row = Record<(typeof NAME)[number], string | number | null> & { no_name: number };
  const read = (number: number) => store.all<Row>(`SELECT ${NAME.join(", ")}, no_name FROM player WHERE number = ?`, number)[0]!;
  const [from, to] = [read(guest), read(player)];
  const empty = to.name === null && !waitingOf(store, 0, player);
  // `held` says that no newer name came. That is not true for the guest's names beside a name of the account, nor for the account's when it takes a name of the guest.
  if (!empty || from.name !== null || waitingOf(store, 0, guest)) store.all("UPDATE name_check SET held = 0 WHERE team = 0 AND number = ? AND state = 'refused' AND held = 1", empty ? player : guest);
  store.all("UPDATE OR REPLACE name_check SET number = ? WHERE team = 0 AND number = ? AND state IN ('refused', 'only')", player, guest);
  if (!from.no_name && !to.no_name && empty) {
    // From now on it is the name of somebody who signed in. One that was refused for the account stays refused.
    const [waits] = store.all<{ name: string }>(
      `UPDATE name_check SET number = ?1, who = min(who, 1) WHERE team = 0 AND number = ?2 AND state IN ('waiting', 'shown')
         AND NOT EXISTS (SELECT 1 FROM name_check AS no WHERE no.team = 0 AND no.number = ?1 AND no.state = 'refused' AND no.name_key = name_check.name_key) RETURNING iif(state = 'waiting', name, NULL) AS name`,
      player,
      guest,
    ).filter(({ name }) => name !== null);
    if (waits) store.all("UPDATE player SET name_at = ? WHERE number = ?", from.name_at, player);
  }
  store.all("DELETE FROM name_check WHERE team = 0 AND number = ?", guest);
  // First, because a name and its number stand once in an app.
  store.all(`UPDATE player SET ${NO_NAME}, ${NOT_RESERVED} WHERE number = ? AND (name IS NOT NULL OR name_was IS NOT NULL)`, guest);
  if (from.no_name || to.no_name) store.all(`UPDATE player SET ${NO_NAME}, ${NOT_RESERVED}, no_name = 1 WHERE number = ? AND (name IS NOT NULL OR name_was IS NOT NULL OR no_name = 0)`, player);
  else if (from.name !== null && to.name === null && !isRefused(store, 0, player, String(from.name_key))) store.all(`UPDATE player SET ${NAME.map((column) => `${column} = ?`).join(", ")} WHERE number = ?`, ...NAME.map((column) => from[column]), player);
}

/**
 * The guest's lines move behind the player's, and a line `merge` makes them add up to the balance. It holds what a balance could not
 * take, because of the currency's `most`, or with `keep` the side that did not stay. Without either it is 0.
 */
function joinBalance(store: Store, currency: Currency, player: { number: number; id: string }, guest: number, { amount, top }: { amount: number; top: number }, now: number, { keep, bought }: Joins) {
  const { amount: own, top: ownTop } = heldOf(store, player.number, currency.id);
  // The most that either of the two had. A level up to there is not news.
  const had = Math.max(ownTop, top);
  // What the side that gives way bought and still has comes along in any case, also over the most.
  const paid = bought.reduce((sum, [kind, id, n]) => (kind === "currency" && id === currency.id ? sum + n : sum), 0);
  const balance = Math.min(MOST, paid + (keep && own && amount ? (keep === "guest" ? amount : own) : Math.min(Math.max(own, amount - paid, currency.most ?? MOST), own + amount - paid)));
  const last = () => store.all<{ number: number }>("SELECT ifnull(max(number), 0) AS number FROM ledger WHERE player = ? AND rule = ?", player.number, currency.id)[0]!.number;
  store.all("UPDATE ledger SET player = ?, number = number + ? WHERE player = ? AND rule = ?", player.number, last(), guest, currency.id);
  store.all("INSERT INTO balance (player, rule, amount, top) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount, top = excluded.top", player.number, currency.id, balance, Math.max(had, balance));
  store.all("INSERT INTO ledger (player, rule, number, amount, why, at) VALUES (?, ?, ?, ?, 'merge', ?)", player.number, currency.id, last() + 1, balance - own - amount, now);
  const { level } = pointsLevel(currency.levels, balance);
  if (level !== null && level > pointsLevel(currency.levels, had).level!) levelUp(store, player, currency, level, now);
}
