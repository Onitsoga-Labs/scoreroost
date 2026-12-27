import { STEAM_GONE_DAYS } from "../end-dates";
import type { SteamSync } from "../contract";
import type { Said } from "../steam";
import type { Proof } from "./sign-ins";
import { HOUR, MINUTE, openBy, toNextHour } from "./day";
import { stored } from "./schema";
import { rulesOf } from "./setup";
import { DAY, type Store, dateOf, iso, numberOf } from "./store";

/**
 * The players whose scores go to Steam. Three things have to be true before a SteamID is stored: an owner or an admin connected the app, the player said yes, and the app is not for children.
 * Everywhere else we keep only an id that is made from it. No answer but the copy of that one player has it, and no log, message, file or backup.
 * `steam_state` is there while the app is connected. The row in D1 has the key, and only one app can have it: worker/sign-in-ids.ts.
 *
 * We send what stands, and never an event: the alarm compares it with `sent_json` and sends the difference. So the same again does no harm, and a call that was lost is made up for.
 */

/** What Steam has from us: the score on each leaderboard by its id, and the API names of achievements. A score of null may be there: a call is on its way, or got no answer. So a no takes that one off too. */
type Sent = { boards?: Record<string, number | null>; goals?: string[] };

/** The App ID that this app is connected with, or null. */
export const steamAppOf = (store: Store) => store.all<{ steam_app: number }>("SELECT steam_app FROM steam_state")[0]?.steam_app ?? null;
/** Until when the scores come off Steam before the app is disconnected, or null. Nobody new is linked then. */
export const steamLeaves = (store: Store) => store.all<{ leaving: number | null }>("SELECT leaving FROM steam_state")[0]?.leaving ?? null;
/** shortcut: disconnecting deletes the counts of the day too, so whoever connects again starts them again. Keep them in `meta` when somebody uses that to pass the limit of Steam. */
export function connectSteam(store: Store, steamApp: number) {
  store.offSteam = false;
  store.all("INSERT INTO steam_state (one, steam_app) VALUES (1, ?) ON CONFLICT DO NOTHING", steamApp);
}

/** Forgets every SteamID at once. The scores that are on Steam stay there. Without a WHERE, so that it is quick with many players, and the rows are not the app's use. Call it only inside `store.change`. */
export function disconnectSteam(store: Store) {
  store.taking(() => {
    for (const table of ["steam_player", "steam_gone", "steam_count", "steam_state"]) store.all(`DELETE FROM ${table}`);
  });
  store.waive();
}

/** Whether this player's scores go to Steam. */
export const isOnSteam = (store: Store, player: number) => store.all("SELECT 1 FROM steam_player WHERE player = ?", player).length > 0;

/**
 * What the player said beside a Steam sign-in: a yes comes with the SteamID, a no is null, and undefined changes nothing. The answer says what holds now.
 * A SteamID belongs to one player. The newest proof wins, and what Steam has goes along, because it is still there.
 * While the developer only keeps a player, nothing new is stored about them. Call it only inside `store.change`.
 */
export function chooseSteam(store: Store, player: number, { id, steam }: Pick<Proof, "id" | "steam">, now: number): { steam_sync?: boolean } {
  if (steam === undefined) return {};
  if (steam === null) forgetSteam(store, player);
  else if (store.all("SELECT 1 FROM steam_state WHERE leaving IS NULL").length && store.all("SELECT 1 FROM player WHERE number = ? AND restricted IS NULL", player).length) {
    const [mine] = store.all<{ steam: string }>("SELECT steam FROM steam_player WHERE player = ?", player);
    if (mine?.steam !== steam) {
      forgetSteam(store, player);
      store.all(
        `INSERT INTO steam_player (player, steam, sign_in, yes, day, sends) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (steam) DO UPDATE SET player = excluded.player, sign_in = excluded.sign_in, yes = excluded.yes, due = NULL`,
        player,
        steam,
        id,
        now,
        dateOf(Date.now()),
        countOf(store, steam),
      );
      markSteam(store, player);
      takeOffHidden(store, player);
    }
  }
  return { steam_sync: isOnSteam(store, player) };
}

/* ---- What waits. ---- */

const [FEW, MANY] = [10, 50]; // Calls for one player in a day.
/** When the next change of a player may go, and whether others go first. Several changes make one call, and nobody can use up the calls of all the others. */
function turnOf(sends: number, now: number) {
  if (sends < FEW) return { due: now + 5000, often: 0 };
  return sends < MANY ? { due: now + 10 * MINUTE, often: 1 } : { due: nextDay(now), often: 0 };
}
/* The calls of today for a SteamID that is linked no more. Whoever says no and yes in turn waits as everybody does. A removal needs no count of its own: each one follows a call that is counted. */
const whoIs = (store: Store, steam: string) => store.hash(`steam ${steam}`);
const countOf = (store: Store, steam: string) => store.all<{ sends: number }>("SELECT sends FROM steam_count WHERE who = ? AND day = ?", whoIs(store, steam), dateOf(Date.now()))[0]?.sends ?? 0;
const keepCount = (store: Store, steam: string, sends: number) =>
  void (sends && store.all("INSERT INTO steam_count (who, day, sends) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET day = excluded.day, sends = excluded.sends", whoIs(store, steam), dateOf(Date.now()), sends));
const nextDay = (now: number) => (Math.floor(now / DAY) + 1) * DAY;

/** Something of this player that goes to Steam may have changed. One who is not linked, or who waits already, costs no row. Call it only inside `store.change`. */
export function markSteam(store: Store, player: number) {
  const [row] = store.all<{ day: string | null; sends: number }>("SELECT day, sends FROM steam_player WHERE player = ? AND due IS NULL", player);
  if (!row) return;
  const now = Date.now();
  const { due, often } = turnOf(row.day === dateOf(now) ? row.sends : 0, now);
  store.all("UPDATE steam_player SET due = ?, often = ?, tries = 0, failed = NULL WHERE player = ?", due, often, player);
}
/** A player got a level of this goal that they never had. */
export function markGoal(store: Store, player: number, rule: number) {
  if (rulesOf(store).goals.some(({ id, steam }) => id === rule && steam)) markSteam(store, player);
}
/** A board or a goal goes somewhere else at Steam. The alarm looks at everybody, piece by piece. Without a connection it writes nothing. */
export const sweepSteam = (store: Store) => void store.all("UPDATE steam_state SET sweep = 0 WHERE sweep IS NULL OR sweep > 0");

/** Forgets the SteamID of a player, with `signIn` only when it came with that sign-in. What Steam has of them waits to be taken off. Nothing there writes nothing. */
export function forgetSteam(store: Store, player: number, signIn?: string) {
  const [row] = store.all<Pick<Row, "steam" | "day" | "sends">>("SELECT steam, day, sends FROM steam_player WHERE player = ?1 AND (?2 IS NULL OR sign_in = ?2)", player, signIn ?? null);
  if (!row) return;
  takeOff(store, player);
  keepCount(store, row.steam, sendsOf(row, Date.now()));
  store.all("DELETE FROM steam_player WHERE player = ?", player);
}

/** The account was deleted at Steam: nothing of it stays, and nothing waits to come off. */
export function dropSteam(store: Store, steam: string) {
  for (const table of ["steam_gone", "steam_player"]) store.all(`DELETE FROM ${table} WHERE steam = ?`, steam);
  store.all("DELETE FROM steam_count WHERE who = ?", whoIs(store, steam));
}

/**
 * The scores of a player come off Steam: all of them, or only the one on this leaderboard. The player stays linked.
 * Achievements stay: Valve does not say how to lock one again.
 */
export function takeOff(store: Store, player: number, leaderboard?: number) {
  const [row] = store.all<{ steam: string; sent_json: string }>("SELECT steam, sent_json FROM steam_player WHERE player = ?", player);
  if (!row) return;
  const sent: Sent = JSON.parse(row.sent_json);
  const gone = Object.keys(sent.boards ?? {}).filter((id) => leaderboard === undefined || id === String(leaderboard));
  if (!gone.length) return;
  waitToGo(store, row.steam, gone);
  store.all("UPDATE steam_player SET sent_json = ? WHERE player = ?", JSON.stringify({ ...sent, boards: Object.fromEntries(Object.entries(sent.boards!).filter(([id]) => !gone.includes(id))) }), player);
}
/** By our clock, because Steam's is no other. A line that waits already gets its time again. */
function waitToGo(store: Store, steam: string, leaderboards: string[]) {
  const now = Date.now();
  for (const id of leaderboards) {
    store.all("INSERT INTO steam_gone (steam, board, due, ends) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET due = excluded.due, tries = 0, ends = excluded.ends", steam, Number(id), now, now + STEAM_GONE_DAYS * DAY);
  }
}
/** Who is hidden, by whom ever, has no score on Steam. */
function takeOffHidden(store: Store, player: number) {
  if (store.all("SELECT 1 FROM player WHERE number = ? AND hidden > 0", player).length) takeOff(store, player);
}

/** For a merge, with the sign-ins. When both have a SteamID, that of the player stays, and `remove` takes the other one off. */
export function moveSteam(store: Store, from: number, to: number) {
  if (!store.all("UPDATE steam_player SET player = ?2 WHERE player = ?1 AND NOT EXISTS (SELECT 1 FROM steam_player WHERE player = ?2) RETURNING 1", from, to).length) return;
  markSteam(store, to);
  takeOffHidden(store, to);
}

/** For the copy of one player. */
export function steamOfCopy(store: Store, player: number) {
  const [row] = store.all<{ steam: string; yes: number; sent_json: string }>("SELECT steam, yes, sent_json FROM steam_player WHERE player = ?", player);
  if (!row) return null;
  const { boards = {}, goals = [] }: Sent = JSON.parse(row.sent_json);
  // A score of null: we sent one, and Steam did not say whether it arrived.
  return { steam_id: row.steam, yes_at: iso(row.yes), leaderboards: Object.entries(boards).map(([id, score]) => ({ id: Number(id), score })), achievements: goals };
}

/** Counts only, for the page of the app. */
export function steamNow(store: Store): Omit<SteamSync, "app_id" | "choices"> {
  const [state] = store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) return { state: "off", why: null, until: null, linked: 0, waiting: 0, failed: 0, too_large: 0, removing: 0, not_removed: 0, calls_today: 0 };
  const [counts] = store.all<{ linked: number; waiting: number; failed: number; too_large: number }>("SELECT count(*) AS linked, count(due) AS waiting, count(failed) AS failed, ifnull(sum(too_large), 0) AS too_large FROM steam_player");
  const [{ n }] = store.all<{ n: number }>("SELECT count(*) AS n FROM steam_gone") as [{ n: number }];
  const { calls, gone } = callsOf(state, Date.now());
  // It is over by itself, also when nothing was left to send. A key that Steam refused has to work first.
  const over = state.paused === "steam_slow" && state.paused_until! <= Date.now();
  const paused = over ? null : (state.paused as SteamSync["why"]);
  return {
    state: state.leaving !== null ? "leaving" : paused === null ? "on" : "paused",
    why: paused,
    until: iso(state.leaving ?? (over ? null : state.paused_until)),
    ...counts!,
    removing: n,
    not_removed: state.not_removed,
    calls_today: calls + gone,
  };
}

/* ---- Sending. The alarm does it, after the webhooks: worker/app-object.ts. All times are on our clock. ---- */

const SCORES = 36_000; // Calls a day, open by the hour. Valve allows 100,000 for a key, and sign-ins have 50,000 of them.
const REMOVALS = 4_000; // Of their own, so that no flood of scores holds one up. While the app is leaving they have all.
const CALLS = 20; // In one wake.
const LOOKS = 50; // Players in one wake, because most of them need no call after all.
const PIECE = 200; // Players of a look at everybody, or of a goodbye, in one wake.
const NAMES = 50; // Achievements in one call.
const WAITS = [1, 5, 30, 2 * 60, 6 * 60, 24 * 60].map((minutes) => minutes * MINUTE); // Before the next try. After the last one we give up on the player until something changes.
const LONGEST = 6 * HOUR; // Between two tries of a removal, which has 2 days.

type State = {
  steam_app: number; day: string | null; calls: number; gone_calls: number; paused: string | null; paused_until: number | null; told: number;
  sweep: number | null; again: number; leaving: number | null; not_removed: number; not_removed_told: number; not_removed_at: number | null;
};
const STATE_COLUMNS = ["steam_app", "day", "calls", "gone_calls", "paused", "paused_until", "told", "sweep", "again", "leaving", "not_removed", "not_removed_told", "not_removed_at"] as const satisfies (keyof State)[];
const STATE = STATE_COLUMNS.join(", ");
const callsOf = ({ day, calls, gone_calls }: Pick<State, "day" | "calls" | "gone_calls">, now: number) => (day === dateOf(now) ? { calls, gone: gone_calls } : { calls: 0, gone: 0 });
/** How many more calls may go now. */
function roomOf(state: State, now: number) {
  const { calls, gone } = callsOf(state, now);
  return { scores: openBy(SCORES, now) - calls, removals: state.leaving === null ? REMOVALS - gone : SCORES + REMOVALS - calls - gone };
}

/** What the object keeps in memory: no call goes before these. */
export type SteamRest = { all: number; scores: number };
/** When the first removal and the first score may go. Null when none waits, or when the app is not connected. Each event asks this, so it remembers that, and reads nothing then. */
export function steamDue(store: Store, now: number, rest: SteamRest): { removal: number | null; score: number | null } {
  const [state] = store.offSteam ? [] : store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) {
    store.offSteam = true;
    return { removal: null, score: null };
  }
  const room = roomOf(state, now);
  const all = Math.max(rest.all, state.paused_until ?? 0);
  const [line] = store.all<{ due: number }>("SELECT due FROM steam_gone ORDER BY due LIMIT 1");
  // At its end a line goes, whatever holds up the calls: we said how long we keep a SteamID.
  const removal = line ? Math.min(Math.max(line.due, all, room.removals > 0 ? 0 : nextDay(now)), store.all<{ ends: number }>("SELECT ends FROM steam_gone ORDER BY ends LIMIT 1")[0]!.ends) : null;
  if (state.leaving !== null) {
    // A player who is still linked, or nothing left at all: the next piece of the goodbye, which asks Steam nothing.
    const step = !line || store.all("SELECT 1 FROM steam_player LIMIT 1").length > 0;
    return { removal: step ? rest.all : Math.min(removal!, Math.max(rest.all, state.leaving)), score: null };
  }
  if (state.sweep !== null) return { removal, score: rest.scores };
  const next = [0, 1].flatMap((often) => store.all<{ due: number }>("SELECT due FROM steam_player WHERE due IS NOT NULL AND often = ? ORDER BY due LIMIT 1", often)).map(({ due }) => due);
  return { removal, score: next.length ? Math.max(Math.min(...next), all, rest.scores, room.scores > 0 ? 0 : now + toNextHour(now) * 1000) : null };
}

/** What may stand at Steam of this player now. A hidden player, and one whom the developer only keeps, have nothing to send. A board without an entry is null. `large`: scores that Steam cannot hold. */
function wantOf(store: Store, player: number) {
  const boards = new Map<string, number | null>();
  let large = 0;
  if (!store.all("SELECT 1 FROM player WHERE number = ? AND hidden = 0 AND restricted IS NULL", player).length) return { boards, goals: [], large };
  for (const { id, settings_json } of store.all<{ id: number; settings_json: string }>("SELECT id, settings_json FROM board")) {
    const { steam, order } = JSON.parse(settings_json) as { steam?: number | null; order: "high" | "low" };
    if (!steam) continue;
    const [entry] = store.all<{ score: number }>("SELECT score FROM entry WHERE player = ? AND board = ? ORDER BY occurred DESC LIMIT 1", player, id);
    const score = entry ? stored(order, entry.score) : null;
    if (score !== null && score !== (score | 0)) large++;
    else boards.set(String(steam), score);
  }
  const named = rulesOf(store).goals.filter(({ steam }) => steam);
  const goals = named.flatMap(({ id, steam }) => {
    const [row] = store.all<{ best: number }>("SELECT ifnull(best, level) AS best FROM progress WHERE player = ? AND rule = ?", player, id);
    return steam!.slice(0, row?.best ?? 0); // A goal that starts again keeps its best: what is unlocked at Steam stays.
  });
  return { boards, goals, large };
}
type Want = ReturnType<typeof wantOf>;

/** The difference. `off`: what Steam has of a board on which the player has nothing any more. `held`: until when a removal of the same score waits, which goes first. */
function lacks(store: Store, steam: string, { boards, goals }: Want, sent: Sent) {
  const waits = new Map(store.all<{ board: number; due: number }>("SELECT board, due FROM steam_gone WHERE steam = ?", steam).map(({ board, due }) => [String(board), due]));
  const other = [...boards].filter((one): one is [string, number] => one[1] !== null && one[1] !== sent.boards?.[one[0]]);
  return {
    scores: other.filter(([id]) => !waits.has(id)),
    held: other.flatMap(([id]) => waits.get(id) ?? []).reduce<number | null>((first, due) => Math.min(first ?? due, due), null),
    off: [...boards].filter(([id, score]) => score === null && id in (sent.boards ?? {})).map(([id]) => Number(id)),
    names: goals.filter((name) => !sent.goals?.includes(name)),
  };
}
const nothing = ({ scores, names, off, held }: ReturnType<typeof lacks>) => !scores.length && !names.length && !off.length && held === null;

type Row = { player: number; steam: string; sent_json: string; due: number | null; tries: number; day: string | null; sends: number; too_large: number };
const ROW = "player, steam, sent_json, due, tries, day, sends, too_large";
const sendsOf = ({ day, sends }: Pick<Row, "day" | "sends">, now: number) => (day === dateOf(now) ? sends : 0);

/** One call to Steam. `said` is missing when it was not made. "none": by then there was nothing to do. */
export type SteamTask = { steam: string; said?: Said | "none" } & ({ kind: "remove" | "score"; board: number } | { kind: "goals" });
/** The calls of one player in a row, or one removal. `fresh`: leaderboards that had nothing of them before. `cut`: more waits than this wake has room for. */
type Group = { steam: string; tasks: SteamTask[]; want?: string; fresh: string[]; cut?: boolean };

/**
 * What needs no call: the next piece of a look at everybody or of a goodbye, and the removals whose time is over. Says how much it did.
 * Before the clean-up of the day, which would take those without a count. `may`: whether the app has room for what gives.
 */
export function stepSteam(store: Store, now: number, may: boolean) {
  const [state] = store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) return 0;
  const ended = endLines(store, now);
  if (state.leaving !== null) {
    const players = store.all<{ player: number }>("SELECT player FROM steam_player ORDER BY player LIMIT ?", PIECE);
    store.taking(() => players.forEach(({ player }) => forgetSteam(store, player)));
    return ended + players.length;
  }
  if (state.sweep === null || !may) return ended;
  const rows = store.all<Row>(`SELECT ${ROW} FROM steam_player WHERE player > ? ORDER BY player LIMIT ?`, state.sweep, PIECE);
  for (const row of rows) {
    const want = wantOf(store, row.player);
    let sent: Sent = JSON.parse(row.sent_json);
    if (state.again) {
      sent = { boards: Object.fromEntries(Object.entries(sent.boards ?? {}).map(([id, score]) => [id, want.boards.has(id) ? null : score])), goals: [] };
      // One who waits for another try goes in their turn again, as one on whom we gave up.
      store.all("UPDATE steam_player SET sent_json = ?1, due = iif(tries > 0, NULL, due) WHERE player = ?2 AND (sent_json <> ?1 OR tries > 0)", JSON.stringify(sent), row.player);
    }
    if (!nothing(lacks(store, row.steam, want, sent)) || want.large !== row.too_large) markSteam(store, row.player);
  }
  if (rows.length < PIECE) store.all("UPDATE steam_state SET sweep = NULL, again = 0");
  else store.all("UPDATE steam_state SET sweep = ?", rows.at(-1)!.player);
  return ended + rows.length + 1;
}
/** Removals that Steam did not take in time. We let go of the SteamID all the same, and count them. A player who is still linked may still have that score there, so a later no asks once more. */
function endLines(store: Store, now: number) {
  const ended = store.all<{ steam: string; board: number }>("DELETE FROM steam_gone WHERE ends <= ? RETURNING steam, board", now);
  for (const { steam, board } of ended) {
    const [row] = store.all<{ sent_json: string }>("SELECT sent_json FROM steam_player WHERE steam = ?", steam);
    if (!row) continue;
    const sent: Sent = JSON.parse(row.sent_json);
    write(store, steam, { ...sent, boards: { [board]: null, ...sent.boards } });
  }
  if (ended.length) store.all("UPDATE steam_state SET not_removed = not_removed + ?", ended.length);
  return ended.length;
}

/** How many calls of this wake are for removals, which go before anything else. */
export const removalsDue = (store: Store, now: number) => store.all("SELECT 1 FROM steam_gone WHERE due <= ? LIMIT ?", now, CALLS).length;

/** The calls of this wake: removals first, then players with few calls today. Who needs none after all is done here. `most`: so many calls are left. Call it only inside `store.change`. */
export function planSteam(store: Store, now: number, scores: boolean, most = CALLS): { groups: Group[]; did: number } {
  const [state] = store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) return { groups: [], did: 0 };
  const room = roomOf(state, now);
  const groups: Group[] = [];
  let did = 0;
  const lines = store.all<{ steam: string; board: number }>("SELECT steam, board FROM steam_gone WHERE due <= ? ORDER BY due LIMIT ?", now, Math.max(0, Math.min(CALLS, most, room.removals)));
  for (const { steam, board } of lines) groups.push({ steam, tasks: [{ kind: "remove", steam, board }], fresh: [] });
  // A look at everybody goes on during a pause, and wakes the app for that.
  if ((state.paused_until ?? 0) > now) return { groups: [], did };
  let left = Math.min(Math.min(CALLS, most) - groups.length, room.scores);
  if (!scores || state.leaving !== null) return { groups, did };
  const rows = [0, 1].flatMap((often) => store.all<Row>(`SELECT ${ROW} FROM steam_player WHERE due <= ? AND often = ? ORDER BY due LIMIT ?`, now, often, LOOKS)).slice(0, LOOKS);
  for (const row of rows) {
    if (left <= 0) break;
    const want = wantOf(store, row.player);
    const sent = takeEmpty(store, row, want);
    const { scores, names } = lacks(store, row.steam, want, sent);
    const tasks: SteamTask[] = [...(names.length ? [{ kind: "goals" as const, steam: row.steam }] : []), ...scores.map(([board]) => ({ kind: "score" as const, steam: row.steam, board: Number(board) }))];
    if (!tasks.length) {
      did++;
      nextFor(store, row, sent, want, now, sendsOf(row, now));
      continue;
    }
    const mine = tasks.slice(0, left);
    left -= mine.length;
    // Written before the call: a no that comes while it is on its way, or after we were cut off, takes this score off too.
    const fresh = mine.flatMap((task) => (task.kind === "score" && !(task.board in (sent.boards ?? {})) ? [String(task.board)] : []));
    if (fresh.length) write(store, row.steam, { ...sent, boards: { ...sent.boards, ...Object.fromEntries(fresh.map((id) => [id, null])) } });
    groups.push({ steam: row.steam, tasks: mine, want: JSON.stringify([[...want.boards], want.goals]), fresh, cut: mine.length < tasks.length });
  }
  return { groups, did };
}
const write = (store: Store, steam: string, sent: Sent) => void store.all("UPDATE steam_player SET sent_json = ? WHERE steam = ?", JSON.stringify(sent), steam);
/** Has the scores of boards without an entry taken off, and says what Steam has after that. */
function takeEmpty(store: Store, { player, steam, sent_json }: Row, want: Want): Sent {
  const { off } = lacks(store, steam, want, JSON.parse(sent_json));
  for (const board of off) takeOff(store, player, board);
  return off.length ? JSON.parse(store.all<{ sent_json: string }>("SELECT sent_json FROM steam_player WHERE steam = ?", steam)[0]!.sent_json) : JSON.parse(sent_json);
}
/** When this player is due next, after a round in which nothing went wrong. */
function nextFor(store: Store, { steam }: Pick<Row, "steam">, sent: Sent, want: Want, now: number, sends: number, more: { due?: number | null; tries?: number; failed?: number | null } = {}) {
  const { scores, names, held } = lacks(store, steam, want, sent);
  const turn = turnOf(sends, now);
  const due = more.due !== undefined ? more.due : scores.length || names.length ? turn.due : held !== null ? Math.max(held, now) + 1000 : null;
  store.all(
    "UPDATE steam_player SET sent_json = ?, due = ?, often = ?, tries = ?, failed = ?, day = ?, sends = ?, too_large = ? WHERE steam = ?",
    JSON.stringify(sent), due, turn.often, more.tries ?? 0, more.failed ?? null, dateOf(now), sends, want.large, steam,
  );
}

/** What a call sends, by what stands right before it, or null when there is nothing to do any more: the player said no, was hidden, or was deleted a moment ago. */
export function valueOf(store: Store, task: SteamTask): { remove: number } | { board: number; score: number } | { names: string[] } | null {
  if (task.kind === "remove") return store.all("SELECT 1 FROM steam_gone WHERE steam = ? AND board = ?", task.steam, task.board).length ? { remove: task.board } : null;
  const [row] = store.all<Row>(`SELECT ${ROW} FROM steam_player WHERE steam = ?`, task.steam);
  if (!row || steamLeaves(store) !== null) return null;
  const sent: Sent = JSON.parse(row.sent_json);
  const { scores, names } = lacks(store, task.steam, wantOf(store, row.player), sent);
  if (task.kind === "goals") return names.length ? { names: names.slice(0, NAMES) } : null;
  const id = String(task.board);
  const score = scores.find(([board]) => board === id)?.[1];
  return score === undefined || !(id in (sent.boards ?? {})) ? null : { board: task.board, score };
}

/** Writes down how the calls went. `went`: what each one sent. `stop`: why the rest was not tried. Call it only inside `store.change`. */
export function settleSteam(store: Store, groups: Group[], went: Map<SteamTask, NonNullable<ReturnType<typeof valueOf>>>, stop: "steam_refused" | "steam_slow" | "down" | null, now: number) {
  const [state] = store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) return; // Disconnected meanwhile, and all of it went.
  let [calls, removals] = [0, 0];
  for (const { steam, tasks, want: before, fresh, cut } of groups) {
    const made = tasks.filter((task) => went.has(task)).length;
    if (before === undefined) {
      removals += made;
      const [task] = tasks as [SteamTask & { kind: "remove" }];
      if (!task.said || task.said === "none") continue;
      if (task.said === "ok") {
        store.all("DELETE FROM steam_gone WHERE steam = ? AND board = ?", steam, task.board);
        // A new score of the same player may have waited for this.
        store.all("UPDATE steam_player SET due = ?1 WHERE steam = ?2 AND due > ?1 AND tries = 0 AND often = 0 AND sends < ?3", now + 1000, steam, MANY);
      } else {
        const [line] = store.all<{ tries: number }>("SELECT tries FROM steam_gone WHERE steam = ? AND board = ?", steam, task.board);
        if (line) store.all("UPDATE steam_gone SET tries = tries + 1, due = min(ends, ?) WHERE steam = ? AND board = ?", now + Math.min(LONGEST, WAITS[line.tries] ?? LONGEST), steam, task.board);
      }
      continue;
    }
    calls += made;
    const [row] = store.all<Row>(`SELECT ${ROW} FROM steam_player WHERE steam = ?`, steam);
    if (!row) {
      keepCount(store, steam, countOf(store, steam) + made); // Gone meanwhile. What may be there has its line in steam_gone.
      continue;
    }
    const sent: Sent = JSON.parse(row.sent_json);
    const boards = { ...sent.boards };
    const goals = [...(sent.goals ?? [])];
    let [lost, failed]: [boolean, number | null] = [false, null];
    for (const task of tasks) {
      const value = went.get(task);
      const { said } = task;
      if (said === "later") lost = true;
      if (typeof said === "object") failed = said.failed;
      if (value && "names" in value && said === "ok") goals.push(...value.names);
      // Taken off while the call was on its way: that line stands, and this one is not written back.
      if (task.kind !== "score" || !(task.board in boards)) continue;
      if (value && "score" in value && said === "ok") boards[task.board] = value.score;
      else if (said === "later") boards[task.board] = null;
      else if (fresh.includes(String(task.board)) && boards[task.board] === null) delete boards[task.board];
    }
    const after: Sent = { boards, goals };
    const want = wantOf(store, row.player);
    const changed = JSON.stringify([[...want.boards], want.goals]) !== before;
    const sends = sendsOf(row, now) + made;
    const wait = lost ? WAITS[row.tries] : undefined;
    if (wait) nextFor(store, row, after, want, now, sends, { due: now + wait, tries: row.tries + 1 });
    // Only after something arrived: calls that all fail must not go round without a wait.
    else if (!lost && (tasks.some(({ said }) => !said) || (cut && tasks.some(({ said }) => said === "ok")))) nextFor(store, row, after, want, now, sends, { due: now, tries: row.tries });
    else if ((lost || failed !== null) && !changed) nextFor(store, row, after, want, now, sends, { due: null, failed: failed ?? 0 });
    else nextFor(store, row, after, want, now, sends);
  }
  const today = callsOf(state, now);
  const worked = groups.some(({ tasks }) => tasks.some(({ said }) => said === "ok"));
  const [paused, until] = stop === "steam_refused" ? [stop, now + DAY] : stop === "steam_slow" ? [stop, now + HOUR] : worked ? [null, null] : [state.paused, state.paused_until];
  store.all("UPDATE steam_state SET day = ?, calls = ?, gone_calls = ?, paused = ?, paused_until = ?, told = ?", dateOf(now), today.calls + calls, today.gone + removals, paused, until, worked ? 0 : state.told);
}

/** Has another try go at once: the key is new, or an owner looked after it. */
export const wakeSteam = (store: Store) => void store.all("UPDATE steam_state SET paused = NULL, paused_until = NULL WHERE paused = 'steam_refused'");
/** Sends everything once more, also what Steam should have already. */
export function sendSteamAgain(store: Store) {
  wakeSteam(store);
  store.all("UPDATE steam_state SET sweep = 0, again = 1");
}
/** The scores come off Steam first, and then the app is disconnected. The same again does not make it longer. */
export const leaveSteam = (store: Store, now: number) => void store.all("UPDATE steam_state SET leaving = ?, sweep = NULL, again = 0 WHERE leaving IS NULL", now + STEAM_GONE_DAYS * DAY);
/** Whether the goodbye is over: all of it is done, or its time is up. What is left then counts as not removed. Call it only inside `store.change`. */
export function hasLeft(store: Store, now: number) {
  const until = steamLeaves(store);
  if (until === null) return false;
  if (until <= now) store.all("UPDATE steam_state SET not_removed = not_removed + ?", store.all("DELETE FROM steam_gone RETURNING 1").length);
  return until <= now || !["steam_player", "steam_gone"].some((table) => store.all(`SELECT 1 FROM ${table} LIMIT 1`).length);
}

/** What the owners have to hear, or null. Each only once, and the removals that did not work once a day at most, unless the app is leaving. */
export function steamNews(store: Store, now: number, last = false): { refused: boolean; not_removed: number } | null {
  const [state] = store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) return null;
  const refused = state.paused === "steam_refused" && !state.told;
  const not_removed = last || (state.not_removed_at ?? 0) <= now - DAY ? state.not_removed - state.not_removed_told : 0;
  return refused || not_removed ? { refused, not_removed } : null;
}
export function steamTold(store: Store, { refused, not_removed }: NonNullable<ReturnType<typeof steamNews>>, sent: { refused: boolean; not_removed: boolean }, now: number) {
  if (refused && sent.refused) store.all("UPDATE steam_state SET told = 1");
  if (not_removed) store.all("UPDATE steam_state SET not_removed_at = ?, not_removed_told = not_removed_told + ?", now, sent.not_removed ? not_removed : 0);
}

/* ---- A restore. Our copies have no SteamID, so what stands now waits in the app itself, as the messages of players do, and never leaves it. ---- */

type Player = { id: string; steam: string; sign_in: string; yes: number; sent_json: string; day: string | null; sends: number };
type Gone = { steam: string; board: number; due: number; tries: number; ends: number };
export type KeptSteam = { state: State } | { gone: Gone[] } | { players: Player[] };

const AT_ONCE = 25; // A value has 2 MB at most, and what was sent of one player can have 65 KB.
/** Everything, in pieces. Empty when the app is not connected. By the id of the player, because the numbers are others after a restore. */
export function keepSteam(store: Store): KeptSteam[] {
  const [state] = store.all<State>(`SELECT ${STATE} FROM steam_state`);
  if (!state) return [];
  const parts = <One>(all: One[]) => Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, i) => all.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
  return [
    { state },
    ...parts(store.all<Gone>("SELECT steam, board, due, tries, ends FROM steam_gone")).map((gone) => ({ gone })),
    ...parts(store.all<Player>("SELECT external_id AS id, steam, sign_in, yes, sent_json, day, sends FROM steam_player JOIN player ON number = steam_player.player")).map((players) => ({ players })),
  ];
}
/** Puts it back when the players are in, and before those who were deleted go again. The scores of a player who is not in the copy come off Steam. Call it only inside `store.change`. */
export function putSteamBack(store: Store, kept: KeptSteam[]) {
  for (const part of kept) {
    if ("state" in part) {
      store.offSteam = false;
      store.all(`INSERT INTO steam_state (one, ${STATE}) VALUES (1, ${STATE_COLUMNS.map(() => "?")}) ON CONFLICT DO NOTHING`, ...STATE_COLUMNS.map((column) => part.state[column]));
    } else if ("gone" in part) for (const { steam, board, due, tries, ends } of part.gone) store.all("INSERT INTO steam_gone (steam, board, due, tries, ends) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", steam, board, due, tries, ends);
    else
      for (const { id, steam, sign_in, yes, sent_json, day, sends } of part.players) {
        const player = numberOf(store, id);
        if (player === undefined) waitToGo(store, steam, Object.keys((JSON.parse(sent_json) as Sent).boards ?? {}));
        else {
          store.all("INSERT INTO steam_player (player, steam, sign_in, yes, sent_json, day, sends) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, steam, sign_in, yes, sent_json, day, sends);
          markSteam(store, player); // Their scores may be older ones now.
          takeOffHidden(store, player);
        }
      }
  }
}
