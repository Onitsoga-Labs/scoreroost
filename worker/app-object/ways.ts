import { z } from "zod";
import type { PlayerInfo } from "../contract";
import { MOST_PLAYERS } from "../numbers";
import { type Provider, type SignedInBy, type Way, moment, way } from "../schemas";
import type { PartLife } from "./parts";
import { MADE } from "./player";
import { ON_SOURCE, asked, noSources } from "./sources";
import { DAY, type Store, iso, numberOf } from "./store";

/**
 * Who signed in, and with what, for the lists of the developer. A player signed in when a sign-in of ours opens them, or when the developer's server said so.
 * What the server says is only for showing and filtering. It opens no account, and nothing that acts on a sign-in reads it: `whose` in sign-ins.ts and steam.ts never look here.
 * In an app made for children nothing of it is stored, by the same mark as the sources: sources.ts.
 */

/** What the server said, by player. In SQL, and nobody while the app is made for children. */
const said = (store: Store) => (noSources(store) ? "(SELECT 0 AS player, '' AS way, 0 AS since WHERE 0)" : "said_sign_in");

/** The server says how a player signed in, or with null that they did not. Call it only inside `store.change`. */
export function saySignedIn(store: Store, player: number, by: Way | null, now: number) {
  if (noSources(store)) return;
  if (by === null) return void store.all("DELETE FROM said_sign_in WHERE player = ?", player);
  // A guest with an account is none, as with `guest: false` in an event, or the quiet days of a guest would delete them. One that the game made has a secret of its own, and stays what they are.
  const [guest] = store.all<{ id: string }>("UPDATE player SET guest = 0 WHERE number = ? AND guest = 1 AND device = 0 RETURNING external_id AS id", player);
  if (guest) keepOld(store, store.hash(guest.id), player, now);
  store.all("INSERT INTO said_sign_in (player, way, since) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", player, by, now);
}
/** Whether that would change nothing. */
export const isSaid = (store: Store, player: number, by: Way | null) =>
  noSources(store) || store.all("SELECT 1 FROM said_sign_in WHERE player = ?1 AND (?2 IS NULL OR way = ?2) LIMIT 1", player, by).length === Number(by !== null);

/** An id that somebody had before they signed in, as its hash. */
const keepOld = (store: Store, hash: string, player: number, until: number) =>
  void store.all("INSERT INTO former_id (hash, player, until) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET player = excluded.player, until = excluded.until", hash, player, until);
/** Who has it all now that was under this id. */
export const nowOf = (store: Store, id: string) => store.all<{ player: number }>("SELECT player FROM former_id WHERE hash = ?", store.hash(id))[0]?.player;

/** With what each of these signs in: the sign-ins that open them, the oldest first, and then what the server said. Who did not sign in is left out. */
export function waysOf(store: Store, players: { number: number; provider: string | null }[]) {
  const all = new Map<number, Way[]>();
  const add = (player: number, by: Way) => {
    const has = all.get(player) ?? [];
    if (!has.includes(by)) all.set(player, [...has, by]);
  };
  const ids = JSON.stringify(players.map(({ number }) => number));
  // With a row there, the first sign-in is one of them or gone.
  for (const { player, provider } of store.all<{ player: number; provider: Provider }>("SELECT player, provider FROM joined_sign_in WHERE player IN (SELECT value FROM json_each(?)) ORDER BY player, added", ids)) add(player, provider);
  for (const { number, provider } of players) if (provider && !all.has(number)) add(number, provider as Provider);
  for (const { player, way } of store.all<{ player: number; way: Way }>(`SELECT player, way FROM ${said(store)} WHERE player IN (SELECT value FROM json_each(?)) ORDER BY player, since, way`, ids)) add(player, way);
  return all;
}

/** Keeps of these players only those of the filter. */
export function only<Player extends { number: number; provider: string | null }>(store: Store, players: Player[], by: SignedInBy | undefined) {
  if (by === undefined) return players;
  const ways = waysOf(store, players);
  return players.filter(({ number }) => (by === "no" ? !ways.has(number) : by === "yes" ? ways.has(number) : ways.get(number)?.includes(by)));
}

/** The newest players, or those on one source, and no more than we count: a count of millions of rows would cost each reader. */
const newest = (store: Store, source: string | undefined) =>
  [
    `WITH some AS MATERIALIZED (SELECT number, created, provider FROM player ${source === undefined ? `ORDER BY number DESC LIMIT ${MOST_PLAYERS}` : `WHERE number IN (${ON_SOURCE})`})`,
    source === undefined ? [] : [asked(store, source), Number.MAX_SAFE_INTEGER, MOST_PLAYERS],
  ] as const;
const JOINED = "EXISTS (SELECT 1 FROM joined_sign_in WHERE player = number)";

/** How many players there are, or on one source, how many of them signed in, and how many we first heard of since midnight UTC, also by a name alone. */
export function countPlayers(store: Store, now: number, source?: string) {
  const [some, values] = newest(store, source);
  const [{ signed_in, ...counts }] = store.all<{ total: number; new_today: number; signed_in: number }>(
    `${some} SELECT count(*) AS total, ifnull(sum(created >= ?), 0) AS new_today, ifnull(sum(provider IS NOT NULL OR ${JOINED} OR EXISTS (SELECT 1 FROM ${said(store)} WHERE player = number)), 0) AS signed_in FROM some`,
    ...values,
    now - (now % DAY),
  ) as [{ total: number; new_today: number; signed_in: number }];
  return { ...counts, signed_in, not_signed_in: counts.total - signed_in };
}

/**
 * Every way that somebody signs in with, for the filter.
 * shortcut: it looks at the newest 10,000 players, so a way that only older ones use is not named. The table has no index on it. Add one when somebody misses a way.
 */
export function waysHere(store: Store): Way[] {
  const [some, values] = newest(store, undefined);
  const found = store
    .all<{ way: Way }>(
      `${some} SELECT provider AS way FROM some WHERE provider IS NOT NULL AND NOT ${JOINED}
       UNION SELECT joined_sign_in.provider FROM some CROSS JOIN joined_sign_in ON player = number
       UNION SELECT way FROM some CROSS JOIN ${said(store)} ON player = number`,
      ...values,
    )
    .map(({ way }) => way);
  return way.options.filter((one) => found.includes(one));
}

/** What the server said of one player, and until when they played without a sign-in: the first time that they gave up another id, or got a sign-in on the one that the game made. */
export function toldOf(store: Store, player: number): Pick<PlayerInfo, "said_sign_ins" | "without_sign_in_until"> {
  const list = store.all<{ way: Way; since: number }>(`SELECT way, since FROM ${said(store)} WHERE player = ? ORDER BY since, way`, player);
  const [{ id, provider, old, joined }] = store.all<{ id: string; provider: string | null; old: number | null; joined: number | null }>(
    "SELECT external_id AS id, provider, (SELECT min(until) FROM former_id WHERE player = number) AS old, (SELECT min(added) FROM joined_sign_in WHERE player = number) AS joined FROM player WHERE number = ?",
    player,
  ) as [{ id: string; provider: string | null; old: number | null; joined: number | null }];
  const first = [joined, list[0]?.since ?? null].filter((at) => at !== null);
  const until = !first.length && !provider ? null : (old ?? (id.startsWith(MADE) && first.length ? Math.min(...first) : null));
  return {
    ...(list.length && { said_sign_ins: list.map(({ way, since }) => ({ signed_in_with: way, since: iso(since) })) }),
    ...(until !== null && { without_sign_in_until: iso(until) }),
  };
}

const line = z.strictObject({ signed_in_of: z.string().min(1), said: z.array(z.tuple([way, moment])), without_sign_in_until: moment.optional(), old_ids: z.array(z.tuple([z.string().min(1).max(100), moment])).optional() });

export const waysLife: PartLife = {
  remove(store, player) {
    store.all("DELETE FROM said_sign_in WHERE player = ?", player);
    store.all("DELETE FROM former_id WHERE player = ?", player);
  },
  merge(store, guest, stays, now, { unsigned }) {
    // Whether the one who stays has signed in is asked when it is read: a server can say it after the merge.
    if (unsigned) keepOld(store, store.hash(store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", guest)[0]!.id), stays, now);
    store.all("UPDATE former_id SET player = ? WHERE player = ?", stays, guest);
    store.all("INSERT INTO said_sign_in (player, way, since) SELECT ?, way, since FROM said_sign_in WHERE player = ? ON CONFLICT DO UPDATE SET since = min(since, excluded.since)", stays, guest);
  },
  copy: (store, player) => toldOf(store, player),
  /** The hashes are in our own nightly copy only. */
  playerLines(store, player, noNames) {
    const { said_sign_ins = [], without_sign_in_until } = toldOf(store, player);
    const old = noNames ? store.all<{ hash: string; until: number }>("SELECT hash, until FROM former_id WHERE player = ? ORDER BY hash", player) : [];
    if (!said_sign_ins.length && !old.length && (noNames || !without_sign_in_until)) return [];
    const [{ id }] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) as [{ id: string }];
    return [
      {
        signed_in_of: id,
        said: said_sign_ins.map(({ signed_in_with, since }) => [signed_in_with, since]),
        ...(!noNames && without_sign_in_until && { without_sign_in_until }),
        ...(old.length && { old_ids: old.map(({ hash, until }) => [hash, iso(until)]) }),
      },
    ];
  },
  shapes: [line],
  restore(store, one) {
    if (!("signed_in_of" in (one as object))) return false;
    const { signed_in_of, said, old_ids = [] } = one as z.output<typeof line>;
    const player = numberOf(store, signed_in_of);
    if (player === undefined) return true;
    if (!noSources(store)) for (const [by, since] of said) store.all("INSERT INTO said_sign_in (player, way, since) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET since = min(since, excluded.since)", player, by, since);
    for (const [hash, until] of old_ids) keepOld(store, hash, player, until);
    return true;
  },
};
