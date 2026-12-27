import { looksOf } from "../looks";
import { z } from "zod";
import { APP_TABLES } from "../end-dates";
import type { LeagueInput } from "../schemas";
import type { Who } from "./currency";
import { MOST, mondayOf } from "./day";
import { wornOf } from "./items";
import { type Move, moveOf } from "./league-move";
import { queue } from "./outbox";
import type { Refusal } from "./score";
import { rulesOf } from "./setup";
import { type NameRow, allNumbered, named } from "./player";
import { DAY, type Small, type Store, dateOf, hiddenFromAll, numberOf } from "./store";

/**
 * Leagues: the players of one tier, in groups, for a week. There is no timer. When a player gets a new seat,
 * their place on the last one says whether they go up, stay or go down.
 */

export type League = LeagueInput & { id: number };
type Rank = { tier: number; week: number; grp: number };

const WEEK = 7 * DAY;
/** The start of the oldest week whose seats still count. The daily cleanup takes the same ones, whether it ran or not. */
const oldestSeat = (now: number) => now - (APP_TABLES.seat as { days: number }).days * DAY;

/** A group's number says its tier, and whether its players are hidden from everyone: those sit by themselves. */
const SPAN = 1e9;
const before = (tier: number, hidden: boolean) => (tier * 2 + Number(hidden)) * SPAN;
const tierOfGroup = (grp: number) => Math.floor(grp / SPAN / 2);

/**
 * The newest group of this kind, or the next one when it is full. Only the newest one fills up:
 * to find a place that a player left in an older group, we would have to read them all.
 */
function openGroup(store: Store, league: League, week: number, tier: number, hidden: boolean) {
  const first = before(tier, hidden);
  const [{ grp }] = store.all<{ grp: number | null }>("SELECT max(grp) AS grp FROM seat WHERE league = ? AND week = ? AND grp > ? AND grp < ?", league.id, week, first, first + SPAN) as [{ grp: number | null }];
  if (grp === null) return first + 1;
  const [{ taken }] = store.all<{ taken: number }>("SELECT count(*) AS taken FROM seat WHERE league = ? AND week = ? AND grp = ?", league.id, week, grp) as [{ taken: number }];
  return taken < league.size ? grp : grp + 1;
}

const rankOf = (store: Store, player: number, league: number) => store.all<Rank>("SELECT tier, week, grp FROM rank WHERE player = ? AND league = ?", player, league)[0];

const setRank = (store: Store, player: number, league: number, { tier, week, grp }: Rank) =>
  void store.all(
    "INSERT INTO rank (player, league, tier, week, grp) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET tier = excluded.tier, week = excluded.week, grp = excluded.grp WHERE tier <> excluded.tier OR week <> excluded.week OR grp <> excluded.grp",
    player,
    league,
    tier,
    week,
    grp,
  );

const scoreOf = (store: Store, player: number, league: number, { week, grp }: Rank) =>
  store.all<{ score: number }>("SELECT score FROM seat WHERE league = ? AND week = ? AND grp = ? AND player = ?", league, week, grp, player)[0]?.score;

/** The tier for a new week, by the place on the last seat. Without that seat, as after a long break, the tier stays. */
function nextTier(store: Store, league: League, player: number, rank: Rank | undefined, now: number) {
  // A league can have fewer tiers than when the player got theirs.
  const from = Math.min(rank?.tier ?? 1, league.tiers.length);
  if (!rank || rank.week < oldestSeat(now)) return { from, tier: from, moved: null as Move };
  const seats = store.all<{ player: number; score: number }>("SELECT player, score FROM seat WHERE league = ? AND week = ? AND grp = ?", league.id, rank.week, rank.grp);
  const mine = seats.find((seat) => seat.player === player);
  const moved = mine ? moveOf(seats.map((seat) => seat.score), mine.score, from, league) : null;
  return { from, tier: from + (moved === "up" ? 1 : moved === "down" ? -1 : 0), moved };
}

const tellMove = (store: Store, league: League, player: string, from: number, to: number, now: number) =>
  queue(store, "league.moved", { league: league.key, title: league.title, player, from, to }, now);

/** The player's tier in a league, from 1. */
export const tierOf = (store: Store, player: number, league: League) => tierIn(league, rankOf(store, player, league.id)?.tier);
export const tierIn = (league: League, tier = 1) => Math.min(tier, league.tiers.length);

/** `moved` is only there with a new seat. */
export type Counted = { league: string; tier: number; name: string; moved: Move };
const counted = ({ key, tiers }: League, tier: number, moved: Move): Counted => {
  const at = Math.min(tier, tiers.length);
  return { league: key, tier: at, name: tiers[at - 1]!, moved };
};

/**
 * Adds the amount of an action to the player's seat of this week, and gives them one when they have none.
 * Call it only inside `store.change`.
 */
function countLeague(store: Store, league: League, player: Who, amount: number, now: number): Counted {
  const week = mondayOf(now);
  const rank = rankOf(store, player.number, league.id);
  if (rank?.week === week) {
    const added = store.all("UPDATE seat SET score = min(score + ?, ?) WHERE league = ? AND week = ? AND grp = ? AND player = ? RETURNING 1", amount, MOST, league.id, week, rank.grp, player.number);
    if (added.length) return counted(league, rank.tier, null);
  }
  const { from, tier, moved } = nextTier(store, league, player.number, rank, now);
  const grp = openGroup(store, league, week, tier, hiddenFromAll(store, player.number));
  store.all("INSERT INTO seat (league, week, grp, player, score) VALUES (?, ?, ?, ?, ?)", league.id, week, grp, player.number, amount);
  setRank(store, player.number, league.id, { tier, week, grp });
  if (moved) tellMove(store, league, player.id, from, tier, now);
  return counted(league, tier, moved);
}

/**
 * Counts on every league that is on and listens to one of these actions. `told` has one line for each league of the event,
 * however often this is called for it, and keeps the move of its new seat.
 */
export function countLeagues(store: Store, leagues: League[], player: Who, totals: Map<string, number>, now: number, told: Map<string, Counted>) {
  for (const league of leagues) {
    const amount = !league.off && totals.get(league.on);
    if (!amount) continue;
    const line = countLeague(store, league, player, amount, now);
    told.set(league.key, { ...line, moved: line.moved ?? told.get(league.key)?.moved ?? null });
  }
}

/* ---- Reads ---- */

type Member = NameRow & { player: number; score: number; external_id: string; look_json: string | null; worn_json: string | null; hidden: number; restricted: number };

/** The players of one group, best first. At most 50 rows: `size` cannot be more. */
const groupOf = (store: Store, league: number, { week, grp }: Rank) =>
  store.all<Member>(
    `SELECT seat.player, score, external_id, handle, look_json, worn_json, restricted IS NOT NULL AS restricted, name, name_tag, name_late, hidden FROM seat JOIN player ON player.number = seat.player
     WHERE league = ? AND week = ? AND grp = ? ORDER BY score DESC, seat.player`,
    league,
    week,
    grp,
  );

const placeOf = (group: Member[], score: number) => 1 + group.filter((member) => member.score > score).length;

/** A league as one player sees it now. Null is a player that we have nothing about. A read moves nobody: the next seat does. */
function standingIn(store: Store, league: League, player: number | null, now: number) {
  const week = mondayOf(now);
  const rank = player === null ? undefined : rankOf(store, player, league.id);
  const tier = Math.min(rank?.tier ?? 1, league.tiers.length);
  const group = rank?.week === week ? groupOf(store, league.id, rank) : [];
  const scores = group.map(({ score }) => score);
  // How many would move if the week ended now.
  const moves = scores.map((score) => moveOf(scores, score, tier, league));
  const mine = group.find((member) => member.player === player);
  return {
    line: {
      league: league.key,
      title: league.title,
      ...looksOf(store.origin, "league", league),
      week: dateOf(week),
      tier,
      name: league.tiers[tier - 1]!,
      place: mine ? placeOf(group, mine.score) : null,
      of: group.length,
      ends_at: new Date(week + WEEK).toISOString(),
      goes_up: moves.filter((move) => move === "up").length,
      goes_down: moves.filter((move) => move === "down").length,
    },
    group,
  };
}

/** What a player's progress says: each league that is on, without its list. */
export const leagueLines = (store: Store, leagues: League[], player: number | null, now: number) =>
  leagues.filter(({ off }) => !off).map((league) => standingIn(store, league, player, now).line);

const leagueFor = (store: Store, key: string) => rulesOf(store).leagues.find((league) => league.key === key);

/** For the developer's server. */
export function readLeague(store: Store, key: string, id: string, now: number) {
  const league = leagueFor(store, key);
  if (!league || league.off) return { refused: "unknown_league" } satisfies Refusal;
  const player = numberOf(store, id);
  if (player === undefined) return { refused: "no_player" } satisfies Refusal;
  const { line, group } = standingIn(store, league, player, now);
  const all = allNumbered(store);
  return { ...line, list: group.map((member) => ({ place: placeOf(group, member.score), player: member.external_id, handle: member.handle, ...named(member, all), score: member.score })) };
}

/** For the player themself, on a page, once the developer made the league public: never an id of the developer's, and no line of another player who is hidden. The places stay. */
export function readPublicLeague(store: Store, key: string, id: string, now: number) {
  const league = leagueFor(store, key);
  if (!league?.public || league.off) return { refused: "unknown_league" } satisfies Refusal;
  const player = numberOf(store, id) ?? null;
  const { line, group } = standingIn(store, league, player, now);
  const all = allNumbered(store);
  const worn = (member: Member) => wornOf(store, member);
  return {
    ...line,
    list: group
      .filter((member) => !member.hidden || member.player === player)
      .map((member) => ({
        place: placeOf(group, member.score),
        handle: member.handle,
        ...named(member, all),
        score: member.score,
        look: member.look_json === null ? null : (JSON.parse(member.look_json) as Small),
        ...(worn(member) && { worn: worn(member) }),
        ...(member.player === player && { me: true as const }),
      })),
  };
}

/* ---- The life of the data: hiding, merging, deletion, the person's copy, the export and the restore ---- */

/** A player who is hidden from everyone, or no longer, moves to groups of that kind, in each week that we still have. Their tier stays. */
export function moveSeats(store: Store, player: number, hidden: boolean) {
  const seats = store.all<{ league: number; week: number; grp: number }>("SELECT league, week, grp FROM seat WHERE player = ?", player);
  if (!seats.length) return;
  const { leagues } = rulesOf(store);
  for (const seat of seats) {
    const league = leagues.find(({ id }) => id === seat.league)!;
    const grp = openGroup(store, league, seat.week, tierOfGroup(seat.grp), hidden);
    store.all("UPDATE seat SET grp = ? WHERE league = ? AND week = ? AND grp = ? AND player = ?", grp, seat.league, seat.week, seat.grp, player);
    store.all("UPDATE rank SET grp = ? WHERE player = ? AND league = ? AND week = ? AND grp = ?", grp, player, seat.league, seat.week, seat.grp);
  }
}

/** The end of a restore: who was hidden from everyone after the copy still sits where the copy had them, among the others. */
export function moveHiddenSeats(store: Store) {
  for (const { player } of store.all<{ player: number }>(`SELECT DISTINCT player FROM player JOIN seat ON seat.player = number WHERE hidden = 2 AND grp / ${SPAN} % 2 = 0`)) moveSeats(store, player, true);
}

/**
 * For a merge: the player gets the higher tier, and of two seats in this week the better score.
 * Call it only inside `store.change`, after the player's hidden mark is set and before the guest is removed.
 */
export function joinLeagues(store: Store, leagues: League[], player: Who, guest: number, now: number) {
  const week = mondayOf(now);
  for (const league of leagues) {
    const theirs = rankOf(store, guest, league.id);
    if (!theirs) continue;
    const mine = rankOf(store, player.number, league.id);
    const a = mine?.week === week ? scoreOf(store, player.number, league.id, mine) : undefined;
    const b = theirs.week === week ? scoreOf(store, guest, league.id, theirs) : undefined;

    // Nobody has played this week: the higher tier stays with its last seat, so that the next move is worked out from there.
    if (a === undefined && b === undefined) {
      if (mine && (mine.tier > theirs.tier || (mine.tier === theirs.tier && mine.week >= theirs.week))) continue;
      // Both may have sat in that group. One seat stays there, the guest's, because their tier does too.
      store.all("UPDATE OR REPLACE seat SET player = ? WHERE league = ? AND week = ? AND grp = ? AND player = ?", player.number, league.id, theirs.week, theirs.grp, guest);
      setRank(store, player.number, league.id, theirs);
      continue;
    }

    // Somebody has. Who has not may still be due a move from their last seat, and it must not get lost.
    const own = a !== undefined ? { from: mine!.tier, tier: mine!.tier, moved: null } : nextTier(store, league, player.number, mine, now);
    const other = b !== undefined ? theirs.tier : nextTier(store, league, guest, theirs, now).tier;
    const tier = Math.min(league.tiers.length, Math.max(own.tier, other));
    const first = before(tier, hiddenFromAll(store, player.number));
    const fits = (grp: number) => grp > first && grp < first + SPAN;
    // A seat that is in a group of the right kind stays where it is.
    const kept = a !== undefined && fits(mine!.grp) ? mine!.grp : b !== undefined && fits(theirs.grp) ? theirs.grp : null;
    const seat = "DELETE FROM seat WHERE league = ? AND week = ? AND grp = ? AND player = ?";
    if (b !== undefined) store.all(seat, league.id, week, theirs.grp, guest);
    if (a !== undefined && kept !== mine!.grp) store.all(seat, league.id, week, mine!.grp, player.number);
    const grp = kept ?? openGroup(store, league, week, tier, hiddenFromAll(store, player.number));
    store.all(
      "INSERT INTO seat (league, week, grp, player, score) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET score = excluded.score WHERE score <> excluded.score",
      league.id,
      week,
      grp,
      player.number,
      Math.max(a ?? 0, b ?? 0),
    );
    setRank(store, player.number, league.id, { tier, week, grp });
    // Not when the guest's tier was higher: then the player did not go where this move led.
    if (own.moved && own.tier === tier) tellMove(store, league, player.id, own.from, own.tier, now);
  }
}

/** A player's seats go, so the places of the others in each group move up. */
export function removeLeagues(store: Store, player: number) {
  store.all("DELETE FROM seat WHERE player = ?", player);
  store.all("DELETE FROM rank WHERE player = ?", player);
}

/** A player's tiers and seats, by the keys of the leagues. A list that is empty is left out. */
export function leagueHoldings(store: Store, player: number) {
  const ranks = store
    .all<Rank & { key: string }>("SELECT key, tier, week, grp FROM rank JOIN mechanic ON mechanic.id = rank.league WHERE player = ? ORDER BY league", player)
    .map(({ key, tier, week, grp }) => ({ league: key, tier, week: dateOf(week), group: grp }));
  const seats = store
    .all<{ key: string; week: number; grp: number; score: number }>("SELECT key, week, grp, score FROM seat JOIN mechanic ON mechanic.id = seat.league WHERE player = ? ORDER BY league, week, grp", player)
    .map(({ key, week, grp, score }) => ({ league: key, week: dateOf(week), group: grp, score }));
  return { ...(ranks.length && { ranks }), ...(seats.length && { seats }) };
}

const text = z.string().min(1).max(128);
const number = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
/** The fields that `leagueHoldings` adds to the line of a player. */
export const LEAGUE_HOLDINGS = {
  ranks: z.array(z.strictObject({ league: text, tier: z.int().min(1).max(10), week: z.iso.date(), group: number })).optional(),
  seats: z.array(z.strictObject({ league: text, week: z.iso.date(), group: number, score: number })).optional(),
};

/** Loads them. A row that is there stays as it is, so the same piece twice changes nothing. A seat past its end date stays out. */
export function restoreLeagues(store: Store, player: number, { ranks = [], seats = [] }: { [name in keyof typeof LEAGUE_HOLDINGS]?: z.output<(typeof LEAGUE_HOLDINGS)[name]> }, now: number) {
  if (!ranks.length && !seats.length) return;
  const ids = new Map(rulesOf(store).leagues.map(({ key, id }) => [key, id]));
  const idOf = (key: string) => {
    const id = ids.get(key);
    if (id === undefined) throw new Error("The copy has data of a league that it does not have.");
    return id;
  };
  for (const { league, tier, week, group } of ranks) {
    store.all("INSERT INTO rank (player, league, tier, week, grp) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, idOf(league), tier, Date.parse(week), group);
  }
  for (const { league, week, group, score } of seats) {
    const start = Date.parse(week);
    if (start >= oldestSeat(now)) store.all("INSERT INTO seat (league, week, grp, player, score) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", idOf(league), start, group, player, score);
  }
}
