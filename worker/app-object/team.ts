import { randomBytes } from "node:crypto";
import { z } from "zod";
import { checkName, formOf, sameName } from "../player-name";
import type { BoardSettings, NameDecision } from "../schemas";
import type { Board } from "./board";
import { HIDDEN } from "./hidden";
import { type Called, countCall } from "./log";
import { DECIDED, NO_NAME, type NameRow, allNumbered, allowText, atHome, drawTag, forget, hasName, heldNames, hold, isChecked, isRefused, nameSettings, named, namesOn, refuseText, takenName, waitingOf, whyBad } from "./player";
import { stored } from "./schema";
import { type Refusal, overBudget } from "./score";
import { MOST } from "./day";
import { type Store, hiddenFromAll, iso } from "./store";
import type { Room } from "../guard";

/**
 * Teams of one app. The developer's server makes them and says who is in one.
 * What each member gave to a board is a part of its own, also after they left, so that it can be taken out again. The team's score is what the parts say:
 * their sum, or the best of them. The part of a player who is hidden from everyone is at `board = -id`, as their entry is, and no score has it.
 */

export const MOST_TEAMS = 10_000;

type Team = NameRow & { number: number; external_id: string; name_key: string | null; no_name: number; name_reported: number; created: number };
type Role = "leader" | "member";
type Seat = { team: number; leader: number; joined: number };

const find = (store: Store, id: string) => store.all<Team>("SELECT number, external_id, handle, name, name_key, name_tag, name_late, no_name, name_reported, created FROM team WHERE external_id = ?", id)[0];
const playerIn = (store: Store, id: string) => store.all<{ number: number; device: number; hidden: number; restricted: number | null }>("SELECT number, device, hidden, restricted FROM player WHERE external_id = ?", id)[0];
const seatOf = (store: Store, player: number) => store.all<Seat>("SELECT team, leader, joined FROM team_member WHERE player = ?", player)[0];
const roleOf = (leader: number): Role => (leader ? "leader" : "member");
const sizeOf = (store: Store, team: number) => store.all<{ n: number }>("SELECT count(*) AS n FROM team_member WHERE team = ?", team)[0]!.n;

/** How many members a team can have. 0 while the app has no teams. */
export const teamSize = (store: Store) => store.all<{ team_size: number }>("SELECT team_size FROM meta")[0]!.team_size;
/** The team that a player counts for now. None while teams are off. */
export const teamNow = (store: Store, player: number) => (teamSize(store) ? seatOf(store, player)?.team : undefined);

/** The developer's own id of a team. */
export const teamId = (store: Store, team: number) => store.all<{ external_id: string }>("SELECT external_id FROM team WHERE number = ?", team)[0]!.external_id;

/* ---- The calls of the developer's server. The same call again changes nothing. ---- */

/** It counts as one event and has a line in the log, as a look does. What only takes away has no budget and is not counted. */
const teamCall = <Said extends object>(store: Store, what: Called, budget: Room, now: number, run: () => Said | Refusal): Said | Refusal =>
  overBudget(store, budget, now) ??
  (store.change(now, () => {
    const said = teamSize(store) ? run() : { refused: "teams_off" as const };
    countCall(store, what, now, said);
    return said as never;
  }) as Said | Refusal);

/** The key and the number of a new name, and whether another team has it already. As for a player, without a reservation. */
const numberFor = (store: Store, name: string | null, but = 0) => {
  if (name === null) return [null, null, 0] as const;
  const key = sameName(name);
  return [key, drawTag(store, "team", key), Number(hasName(store, "team", key, but))] as const;
};

/** Writes the public name of a team, or takes it away. */
export function putTeamName(store: Store, number: number, name: string | null) {
  const [old] = store.all<{ name_key: string | null; name_tag: number | null; name_late: number }>("SELECT name_key, name_tag, name_late FROM team WHERE number = ?", number);
  forget(store, 1, number);
  const same = name !== null && sameName(name) === old!.name_key;
  const [key, tag, late] = same ? [old!.name_key, old!.name_tag, old!.name_late] : numberFor(store, name, number);
  // A report stays with another spelling, as for a player.
  store.all("UPDATE team SET name = ?, name_key = ?, name_tag = ?, name_late = ?, name_reported = iif(? AND name_reported > 0, name_reported, 0) WHERE number = ?", name, key, tag, late, Number(same), number);
}
/** The name of a team that waits for the AI check, for the developer. */
const waits = (store: Store, team: number) => {
  const waiting = waitingOf(store, 1, team);
  return waiting && { waiting_name: waiting.name };
};

/** Makes a team, or changes its name. `country`: of the player who chose the name, only for the AI check. A refused name refuses the call. With the AI check on, a new name waits, and the old one stays. */
export const saveTeam = (store: Store, id: string, sent: string | null | undefined, budget: Room, now: number, country: unknown = null) =>
  teamCall(store, { call: "team" }, budget, now, () => {
    const old = find(store, id);
    const last = (old && waitingOf(store, 1, old.number)?.name) ?? old?.name ?? null; // The last one that was sent.
    let name = last;
    if (sent === null) name = null; // To take a name away is always allowed.
    else if (sent !== undefined) {
      if (!namesOn(store)) return { refused: "names_off" };
      if (old?.no_name) return { refused: "name_stopped" };
      // 20 characters and spaces, whatever the settings say for players. Which characters it may have is the same. The names that the developer allows count here too.
      const settings = { ...nameSettings(store), longest: 20, spaces: true, refuse: [] };
      // The same name again is no change, also when the settings allow less now.
      const own = [last, old?.name].find((one) => one != null && one === formOf(sent));
      const checked = own != null ? { name: own } : checkName(sent, settings);
      if ("why" in checked) return { refused: "bad_name", ...whyBad(checked.why, settings) };
      if (old && isRefused(store, 1, old.number, sameName(checked.name))) return { refused: "bad_name", why: "word" };
      const taken = takenName(store, "team", checked.name, old, settings);
      if (taken) return { refused: taken.reason, suggestions: taken.suggestions };
      name = checked.name;
    }
    if (!old) {
      if (store.all<{ n: number }>("SELECT count(*) AS n FROM team")[0]!.n >= MOST_TEAMS) return { refused: "too_many_teams" };
      const now_name = name !== null && isChecked(store, name) ? null : name;
      store.all("INSERT INTO team (external_id, handle, name, name_key, name_tag, name_late, created, empty_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, randomBytes(9).toString("base64url"), now_name, ...numberFor(store, now_name), now, now);
    }
    const team = find(store, id)!;
    if (name !== (old ? last : team.name)) {
      if (name !== null && name !== team.name && isChecked(store, name)) hold(store, 1, team.number, name, 0, country);
      else if (name === team.name) forget(store, 1, team.number, "waiting"); // Back to the name that shows.
      else putTeamName(store, team.number, name);
    }
    return { ...lineOf(find(store, id)!, allNumbered(store)), ...waits(store, team.number), members: sizeOf(store, team.number), result: !old ? ("created" as const) : name !== last ? ("changed" as const) : ("same" as const) };
  });

/** Puts a player into a team. Whoever is in another one stays there, so that a late retry can never move somebody. Without a `role`, a new member is no leader, and the role of one who is there stays. */
export const joinTeam = (store: Store, id: string, playerId: string, role: Role | undefined, budget: Room, now: number) =>
  teamCall(store, { call: "join_team", player: playerId }, budget, now, () => {
    const team = find(store, id);
    if (!team) return { refused: "no_team" };
    const player = playerIn(store, playerId);
    if (!player) return { refused: "no_player" };
    if (player.restricted !== null) return { refused: "player_restricted" };
    if (player.device === 1) return { refused: "made_by_game" };
    const seat = seatOf(store, player.number);
    if (seat && seat.team !== team.number) return { refused: "in_another_team" };
    if (!seat) {
      if (sizeOf(store, team.number) >= teamSize(store)) return { refused: "team_full" };
      store.all("INSERT INTO team_member (player, team, leader, joined) VALUES (?, ?, ?, ?)", player.number, team.number, Number(role === "leader"), now);
      store.all("UPDATE team SET empty_since = NULL WHERE number = ? AND empty_since IS NOT NULL", team.number);
      startGoals(store, player.number);
    } else if (role && role !== roleOf(seat.leader)) store.all("UPDATE team_member SET leader = ? WHERE player = ?", Number(role === "leader"), player.number);
    return { team: id, player: playerId, role: role ?? roleOf(seat?.leader ?? 0), members: sizeOf(store, team.number) };
  });

/** What they gave stays. A team or a player that is not there is no mistake: the call may come twice. */
export const leaveTeam = (store: Store, id: string, playerId: string, now: number) =>
  store.change(now, () => {
    const [team, player] = [find(store, id), playerIn(store, playerId)];
    const there = !!team && !!player && seatOf(store, player.number)?.team === team.number;
    if (there) takeSeat(store, player.number, now);
    return { removed: there };
  });

export const deleteTeam = (store: Store, id: string, now: number) =>
  store.change(now, () => {
    const team = find(store, id);
    if (team) removeTeams(store, [team.number]);
    return { deleted: !!team };
  });

/** Every row of these teams. Their members stay as players, with their own scores. */
export function removeTeams(store: Store, teams: number[]) {
  for (const team of teams) {
    for (const table of ["team_member", "team_part", "team_score", "team_goal"]) store.all(`DELETE FROM ${table} WHERE team = ?`, team);
    store.all("DELETE FROM name_check WHERE team = 1 AND number = ?", team);
    store.all("DELETE FROM team WHERE number = ?", team);
  }
}

/** Teams without a member since before this moment. */
export const emptyTeams = (store: Store, before: number, most: number) => store.all<{ number: number }>("SELECT number FROM team WHERE empty_since < ? LIMIT ?", before, most).map(({ number }) => number);

/** A player leaves the team that they are in, if they are in one. */
export function takeSeat(store: Store, player: number, now: number) {
  const [gone] = store.all<{ team: number }>("DELETE FROM team_member WHERE player = ? RETURNING team", player);
  if (gone && !sizeOf(store, gone.team)) store.all("UPDATE team SET empty_since = ? WHERE number = ?", now, gone.team);
}

/** In a new team a player has added nothing to its goals yet. So nobody gets the rewards of a team by only walking in. The levels that they got before stay, and are not given again. */
const startGoals = (store: Store, player: number) =>
  void store.all(
    `UPDATE progress SET counts_json = (SELECT json_group_array(0) FROM json_each(counts_json))
     WHERE player = ? AND rule IN (SELECT id FROM rule WHERE kind = 'goal' AND settings_json ->> '$.for' = 'team')`,
    player,
  );

/* ---- Counting. Call these only inside `store.change`. ---- */

type Mode = BoardSettings["mode"];
type Part = { team: number; board: number; period: string; player: number; score: number };

/** Adds to a row, or keeps the better of the two. One that changes nothing is not written, because each write is billed. */
const put = (store: Store, table: "team_part" | "team_score", mode: Mode, { player, ...row }: Omit<Part, "player"> & { player?: number }) => {
  const all = { ...row, ...(player !== undefined && { player }) };
  store.all(
    `INSERT INTO ${table} (${Object.keys(all).join(", ")}) VALUES (${Object.keys(all).map(() => "?").join(", ")}) ON CONFLICT DO UPDATE SET ${
      mode === "total" ? `score = max(${-MOST}, min(${MOST}, score + excluded.score)) WHERE excluded.score <> 0` : "score = excluded.score WHERE excluded.score > score"
    }`,
    ...Object.values(all),
  );
};

/** Whether a player was in the team of now already at that moment. */
export const joinedBy = (store: Store, player: number, at: number) => (seatOf(store, player)?.joined ?? Infinity) <= at;

/** What a player sent goes to the team that they are in now. In a team's sum or best, the order of arrival changes nothing. `score` is in the stored form. */
export function countForTeam(store: Store, player: number, { id, settings }: Board, period: string, score: number) {
  const team = teamNow(store, player);
  if (team === undefined) return;
  const apart = hiddenFromAll(store, player);
  put(store, "team_part", settings.mode, { team, board: apart ? -id : id, period, player, score });
  if (!apart) put(store, "team_score", settings.mode, { team, board: id, period, score });
}

/** Works out the scores of teams again from the parts that are left. */
function recount(store: Store, changed: { team: number; board: number; period: string }[]) {
  for (const key of new Set(changed.map(({ team, board, period }) => JSON.stringify([team, Math.abs(board), period])))) {
    const [team, board, period] = JSON.parse(key) as [number, number, string];
    const [{ mode }] = store.all<{ mode: Mode }>("SELECT settings_json ->> '$.mode' AS mode FROM board WHERE id = ?", board) as [{ mode: Mode }];
    const [{ score }] = store.all<{ score: number | null }>(`SELECT ${mode === "total" ? "sum" : "max"}(score) AS score FROM team_part WHERE team = ? AND board = ? AND period = ?`, team, board, period) as [{ score: number | null }];
    if (score === null) store.all("DELETE FROM team_score WHERE team = ? AND board = ? AND period = ?", team, board, period);
    else
      store.all(
        "INSERT INTO team_score (team, board, period, score) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET score = excluded.score WHERE score <> excluded.score",
        team,
        board,
        period,
        Math.max(-MOST, Math.min(MOST, score)),
      );
  }
}

type Changed = { team: number; board: number; period: string };
/** Takes out what a player gave to any team, or only on one board and period. */
export function removeParts(store: Store, player: number, only?: { board: number; period: string }) {
  recount(
    store,
    store.all<Changed>(`DELETE FROM team_part WHERE player = ? ${only ? "AND abs(board) = ? AND period = ?" : ""} RETURNING team, board, period`, player, ...(only ? [only.board, only.period] : [])),
  );
}

/** When a player is hidden from everyone, or shown again. */
export const turnParts = (store: Store, player: number) => recount(store, store.all<Changed>("UPDATE team_part SET board = -board WHERE player = ? RETURNING team, board, period", player));

/**
 * A merge: what the guest gave stays in the teams that got it, now as the player's. A player without a team takes the guest's place in theirs.
 * Says whose counts of a team's goals belong to the team that the player is in now.
 */
export function joinTeams(store: Store, guest: number, player: number) {
  const { hidden, device } = store.all<{ hidden: number; device: number }>("SELECT hidden, device FROM player WHERE number = ?", player)[0]!;
  const parts = store.all<Part & { mode: Mode }>("SELECT team, board, period, player, score, settings_json ->> '$.mode' AS mode FROM team_part JOIN board ON board.id = abs(team_part.board) WHERE player = ?", guest);
  store.all("DELETE FROM team_part WHERE player = ?", guest);
  for (const { mode, ...part } of parts) put(store, "team_part", mode, { ...part, player, board: hidden === 2 ? -Math.abs(part.board) : Math.abs(part.board) });
  recount(store, parts);

  const [mine, theirs] = [seatOf(store, player), seatOf(store, guest)];
  if (!theirs) return { mine: true, theirs: false };
  if (mine) {
    const same = mine.team === theirs.team;
    if (same && theirs.leader && !mine.leader) store.all("UPDATE team_member SET leader = 1 WHERE player = ?", player);
    return { mine: true, theirs: same };
  }
  if (device === 1) return { mine: false, theirs: false };
  store.all("UPDATE team_member SET player = ? WHERE player = ?", player, guest);
  startGoals(store, player);
  return { mine: false, theirs: true };
}

/* ---- Reads ---- */

/** A team as the developer sees it. A public read leaves out `team`, their own id. */
const lineOf = ({ external_id, ...team }: NameRow & { external_id: string }, all: boolean) => ({ team: external_id, handle: team.handle, ...named(team, all) });

/** The members, the leaders first. */
const membersOf = (store: Store, team: number) =>
  store.all<NameRow & { number: number; player: string; hidden: number; leader: number; joined: number }>(
    "SELECT p.number, p.external_id AS player, p.handle, p.name, p.name_tag, p.name_late, p.hidden, leader, joined FROM team_member m CROSS JOIN player p ON p.number = m.player WHERE m.team = ? ORDER BY leader DESC, joined, p.number",
    team,
  );

/** One team with its members. Null when it is not there. */
export function readTeam(store: Store, id: string) {
  const team = find(store, id);
  if (!team) return null;
  const all = allNumbered(store);
  const players = membersOf(store, team.number).map(({ player, hidden, leader, joined, ...row }) => ({ player, handle: row.handle, ...named(row, all), role: roleOf(leader), joined_at: iso(joined), ...(hidden ? { hidden: HIDDEN[hidden]! } : {}) }));
  return { ...lineOf(team, all), ...(team.no_name ? { no_name: true as const } : {}), ...(team.name_reported > 0 ? { name_reported: true as const } : {}), ...atHome(team), ...heldNames(store, 1, team.number), created_at: iso(team.created), members: players.length, players };
}

/** All teams, the oldest first. `next` is where the page after starts. */
export function listTeams(store: Store, limit: number, from = 0) {
  const all = allNumbered(store);
  const rows = store.all<Team & { members: number }>("SELECT number, external_id, handle, name, name_tag, name_late, created, (SELECT count(*) FROM team_member m WHERE m.team = team.number) AS members FROM team WHERE number > ? ORDER BY number LIMIT ?", from, limit);
  return { teams: rows.map((team) => ({ ...lineOf(team, all), members: team.members, created_at: iso(team.created) })), next: rows.length === limit ? String(rows.at(-1)!.number) : null };
}

/** The team of a player, for the developer's page of them. */
export function teamOfPlayer(store: Store, player: number) {
  const [row] = store.all<NameRow & { external_id: string; leader: number }>("SELECT external_id, handle, name, name_tag, name_late, leader FROM team_member JOIN team ON team.number = team_member.team WHERE player = ?", player);
  return row && { ...lineOf(row, allNumbered(store)), role: roleOf(row.leader) };
}

/** A player's own team, for the player themself: no id of the developer's, and nobody who is hidden but the player. */
export function ownTeam(store: Store, player: number) {
  const seat = seatOf(store, player);
  if (!seat) return null;
  const [team] = store.all<NameRow & { external_id: string }>("SELECT external_id, handle, name, name_tag, name_late FROM team WHERE number = ?", seat.team);
  const all = allNumbered(store);
  const { team: _, ...open } = lineOf(team!, all);
  const players = membersOf(store, seat.team)
    .filter(({ hidden, number }) => !hidden || number === player)
    .map(({ number, leader, ...row }) => ({ handle: row.handle, ...named(row, all), role: roleOf(leader), ...(number === player && { me: true as const }) }));
  return { ...open, members: players.length, players };
}

export type TeamSpot = { score: number; player: number }; // `player` is our number of the team: the cursor of a board has this name for it.
/** Whose own line the answer has too, by the developer's id. */
export type Whose = { team?: string; player?: string };

/**
 * The teams of a board in one period, best first, a page at a time. The same score shares a place.
 * `open` is for everybody: no id of the developer's, and the members without who is hidden.
 * The place of a page's first line is a count over the index of this one period, so 10,000 rows at most.
 */
export function teamsTop(store: Store, { id, settings }: Board, periods: string[], limit: number, from: TeamSpot | undefined, open: boolean, whose?: Whose) {
  const [period] = periods; // None before the first season. Never two: a board with `one_period` has no teams.
  const count = (where = "1", ...values: number[]) => (period === undefined ? 0 : store.all<{ n: number }>(`SELECT count(*) AS n FROM team_score WHERE board = ? AND period = ? AND ${where}`, id, period, ...values)[0]!.n);
  type Row = NameRow & { number: number; external_id: string; members: number; score: number };
  const members = open ? "SELECT count(*) FROM team_member m CROSS JOIN player p ON p.number = m.player AND p.hidden = 0 WHERE m.team = t.number" : "SELECT count(*) FROM team_member m WHERE m.team = t.number";
  const read = (where: string, most: number, ...values: number[]) =>
    period === undefined || most < 1
      ? []
      : store.all<Row>(
          `SELECT t.number, t.external_id, t.handle, t.name, t.name_tag, t.name_late, (${members}) AS members, s.score FROM team_score s CROSS JOIN team t ON t.number = s.team
           WHERE s.board = ? AND s.period = ? AND ${where} ORDER BY s.score DESC, s.team LIMIT ?`,
          id,
          period,
          ...values,
          most,
        );
  const equal = from ? read("s.score = ? AND s.team > ?", limit, from.score, from.player) : [];
  const rows = [...equal, ...(from ? read("s.score < ?", limit - equal.length, from.score) : read("1", limit))];
  const all = allNumbered(store);
  const line = ({ number: _, score, members, ...team }: Row, place: number) => {
    const { team: own, ...shown } = lineOf(team, all);
    return { place, ...(!open && { team: own }), ...shown, members, score: stored(settings.order, score), period: period || null };
  };

  const [first] = rows;
  const before = first ? count("score > ?", first.score) : 0;
  const ahead = first ? before + count("score = ? AND team < ?", first.score, first.number) : 0; // How many lines stand before this page.
  const places: number[] = [];
  for (const [i, { score }] of rows.entries()) places.push(i === 0 ? before + 1 : score === rows[i - 1]!.score ? places[i - 1]! : ahead + i + 1);
  const last = rows.at(-1);
  const answer = {
    of: count(),
    list: rows.map((row, i) => line(row, places[i]!)),
    next: last && rows.length === limit ? { score: last.score, tiebreak: 0, player: last.number } : null,
  };
  // For everybody the list can be cut shorter: worker/public.ts.
  if (!whose) return { ...answer, ...(open && { cuts: rows.map(({ score, number }) => ({ score, tiebreak: 0, player: number, listed: true })) }) };

  const player = whose.player === undefined ? undefined : playerIn(store, whose.player);
  if (whose.player !== undefined && !player && !open) return { refused: "no_player" as const };
  const number = whose.team === undefined ? player && seatOf(store, player.number)?.team : find(store, whose.team)?.number;
  if (whose.team !== undefined && number === undefined) return { refused: "no_team" as const };
  if (number === undefined) return { ...answer, own: null };
  const [row] = store.all<Omit<Row, "score">>(`SELECT t.number, t.external_id, t.handle, t.name, t.name_tag, t.name_late, (${members}) AS members FROM team t WHERE t.number = ?`, number) as [Omit<Row, "score">];
  const score = (table: string, board: number, where = "", ...values: number[]) =>
    period === undefined ? undefined : store.all<{ score: number }>(`SELECT score FROM ${table} WHERE team = ? AND board = ? AND period = ? ${where}`, number, board, period, ...values)[0]?.score;
  let has = score("team_score", id);
  // Who is hidden from everyone sees the team with their own part in it, as they see their own line on a board. Nobody else does.
  const apart = open && player?.hidden === 2 ? score("team_part", -id, "AND player = ?", player.number) : undefined;
  if (apart !== undefined) has = has === undefined ? apart : settings.mode === "total" ? has + apart : Math.max(has, apart);
  const mine = has === undefined ? { ...line({ ...row, score: 0 }, 0), place: null, score: null } : line({ ...row, score: has }, 1 + count("score > ?", has));
  return { ...answer, own: { ...mine, ...(open && player && ownTeam(store, player.number)) } };
}

/* ---- Names: player.ts has the same for a player. ---- */

export function decideTeamName(store: Store, id: string, decision: NameDecision, now: number, text?: string) {
  return store.change(now, () => {
    const team = find(store, id);
    if (!team) return { refused: "no_team" as const };
    if (decision === "keep" && team.name !== text) return { refused: "name_changed" as const };
    if (decision === "refuse") {
      if (!namesOn(store)) return { refused: "names_off" as const };
      const key = refuseText(store, 1, team.number, text!);
      if (key === null) return { refused: "bad_request" as const };
      store.all(`UPDATE team SET ${NO_NAME} WHERE number = ? AND name_key = ?`, team.number, key);
    } else if (decision === "allow" && text !== undefined) {
      if (team.no_name) return { refused: "name_stopped" as const };
      const refused = allowText(store, 1, team.number, text);
      if (!refused) return { refused: "name_changed" as const };
      if ((team.name === null || refused.held) && !waitingOf(store, 1, team.number) && !takenName(store, "team", refused.name, team, nameSettings(store))) {
        putTeamName(store, team.number, refused.name);
        store.all("UPDATE team SET name_reported = -1 WHERE number = ?", team.number); // A person read it.
      }
    } else {
      const [set, when] = DECIDED[decision];
      store.all(`UPDATE team SET ${set} WHERE number = ? AND ${when}`, team.number);
      if (decision === "stop") forget(store, 1, team.number);
      if (decision === "keep") store.all("DELETE FROM name_check WHERE team = 1 AND number = ? AND state = 'shown'", team.number);
    }
    const [said] = store.all<{ name: string | null; no_name: number }>("SELECT name, no_name FROM team WHERE external_id = ?", id);
    return { name: said!.name, stopped: !!said!.no_name };
  });
}

/** The names of teams that a visitor reported and the developer has not answered. */
export function reportedTeams(store: Store, most: number) {
  const all = allNumbered(store);
  const rows = store.all<NameRow & { team: string; name: string; name_reported: number }>("SELECT external_id AS team, name, name_tag, name_late, handle, name_reported FROM team WHERE name_reported > 0 ORDER BY number");
  return { of: rows.length, list: rows.slice(0, most).map((row) => ({ team: row.team, name: row.name, tag: row.name_tag!, label: named(row, all).label, ...atHome(row) })) };
}

/* ---- The export, the player's copy and the restore ---- */

const text = z.string().min(1).max(128);
const moment = z.iso.datetime({ offset: true }).transform((value) => Date.parse(value));
const count = z.int().min(0).max(MOST);
/** The line of a team. It comes before the players, who are in one. */
export const TEAM_LINE = z.strictObject({
  team: z.strictObject({
    team: text,
    handle: text,
    name: text.optional(),
    tag: count.optional(),
    waiting_name: text.optional(), // These two are for whoever reads the file. No name comes back.
    refused_names: z.array(z.strictObject({ name: text, until: moment })).optional(),
    no_name: z.literal(true).optional(),
    created_at: moment,
    goals: z.array(z.strictObject({ goal: text, counts: z.array(count).min(1).max(5), level: z.int().min(0).max(10), done_at: moment.nullable() })).optional(),
  }),
});
/** The fields that `teamHoldings` adds to the line of a player. */
export const TEAM_HOLDINGS = {
  team: z.strictObject({ team: text, role: z.enum(["leader", "member"]), joined_at: moment }).optional(),
  team_parts: z.array(z.strictObject({ team: text, board: text, period: z.iso.date().nullable(), score: z.int() })).optional(),
};

/** The teams after this one, in pages: `number` says where the next page starts. */
export const teamLines = (store: Store, after: number, most: number, noNames: boolean) =>
  store
    .all<Team>("SELECT number, external_id, handle, name, name_tag, no_name, created FROM team WHERE number > ? ORDER BY number LIMIT ?", after, most)
    .map(({ number, external_id, handle, name, name_tag, no_name, created }) => {
      const goals = store
        .all<{ key: string; counts_json: string; level: number; done: number | null }>("SELECT key, counts_json, level, done FROM team_goal JOIN rule ON rule.id = team_goal.rule WHERE team = ? ORDER BY rule", number)
        .map(({ key, counts_json, level, done }) => ({ goal: key, counts: JSON.parse(counts_json) as number[], level, done_at: iso(done) }));
      return { number, value: { team: { team: external_id, handle, ...(!noNames && name !== null && { name, tag: name_tag }), ...(!noNames && heldNames(store, 1, number)), ...(no_name ? { no_name: true } : {}), created_at: iso(created), ...(goals.length && { goals }) } } };
    });

/** The team of a player and what they gave to each one, by the developer's own ids. Nothing for most players. */
export function teamHoldings(store: Store, player: number) {
  const [team] = store.all<{ team: string; leader: number; joined: number }>("SELECT external_id AS team, leader, joined FROM team_member JOIN team ON team.number = team_member.team WHERE player = ?", player);
  const parts = store.all<{ team: string; key: string; period: string; score: number; way: "high" | "low" }>(
    `SELECT external_id AS team, key, period, score, settings_json ->> '$.order' AS way FROM team_part CROSS JOIN team ON team.number = team_part.team CROSS JOIN board ON board.id = abs(team_part.board)
     WHERE player = ? ORDER BY team.number, board.id, period`,
    player,
  );
  return {
    ...(team && { team: { team: team.team, role: roleOf(team.leader), joined_at: iso(team.joined) } }),
    ...(parts.length && { team_parts: parts.map(({ team, key, period, score, way }) => ({ team, board: key, period: period || null, score: stored(way, score) })) }),
  };
}

/** Without a name: that of now follows, as for a player (`putNamesBack`). A stop is in the line. The 30 days of a team without members start again. */
export function restoreTeam(store: Store, { team: id, handle, no_name, created_at, goals = [] }: z.output<typeof TEAM_LINE>["team"], goalId: (key: string) => number, now: number) {
  store.all("INSERT OR IGNORE INTO team (external_id, handle, no_name, created, empty_since) VALUES (?, ?, ?, ?, ?)", id, handle, Number(!!no_name), created_at, now);
  const team = find(store, id)!;
  for (const { goal, counts, level, done_at } of goals) store.all("INSERT INTO team_goal (team, rule, counts_json, level, done) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", team.number, goalId(goal), JSON.stringify(counts), level, done_at);
}

/** A row that is there stays as it is, so the same piece twice changes nothing. The scores of the teams come from the parts. Call it after the player's hidden mark is set. */
export function restoreMember(store: Store, player: number, { team, team_parts = [] }: { [name in keyof typeof TEAM_HOLDINGS]?: z.output<(typeof TEAM_HOLDINGS)[name]> }, boardOf: (key: string) => Board) {
  const seat = team && find(store, team.team);
  if (seat) {
    store.all("INSERT INTO team_member (player, team, leader, joined) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", player, seat.number, Number(team.role === "leader"), team.joined_at);
    store.all("UPDATE team SET empty_since = NULL WHERE number = ? AND empty_since IS NOT NULL", seat.number);
  }
  if (!team_parts.length) return;
  const apart = hiddenFromAll(store, player);
  for (const { team: id, board: key, period, score } of team_parts) {
    const [team, board] = [find(store, id), boardOf(key)];
    if (!team) continue;
    const part = { team: team.number, period: period ?? "", score: stored(board.settings.order, score) };
    const added = store.all("INSERT INTO team_part (team, board, period, player, score) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING 1", part.team, apart ? -board.id : board.id, part.period, player, part.score);
    if (added.length && !apart) put(store, "team_score", board.settings.mode, { ...part, board: board.id });
  }
}
