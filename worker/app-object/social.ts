import { groupsOf } from "./groups";
import { rulesOf } from "./setup";
import { DAY, type Store, numberOf } from "./store";

/** What our pages and an agent see of invites, links and groups: how many there are, and never who or what. */

const MOST = 10_000; // Lines that one of these counts looks at, so that a page costs the same in a large app.
const count = (store: Store, from: string, ...values: (string | number)[]) => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...values)[0]!.n;

/** Of the whole app. Only what is not 0 is in it. `referrals`: new players who were confirmed, for as long as their line stays. */
export function socialCounts(store: Store, now: number): { invites_today?: number; open_links?: number; referrals?: number; groups?: Record<string, number> } {
  if (!store.extras) return {};
  const [{ invites }] = store.all<{ invites: number }>(`SELECT ifnull(sum(times), 0) AS invites FROM (SELECT sent, times FROM play_invite LIMIT ${MOST}) WHERE sent >= ?`, now - (now % DAY)) as [{ invites: number }];
  const links = count(store, `(SELECT ends FROM invite_link LIMIT ${MOST}) WHERE ends > ?`, now);
  const referrals = count(store, `(SELECT done FROM referral LIMIT ${MOST}) WHERE done IS NOT NULL`);
  const groups = rulesOf(store).groups.flatMap(({ id, key, off }) => (off ? [] : [[key, count(store, `(SELECT 1 FROM grouped WHERE kind = ? AND value IS NOT NULL LIMIT ${MOST})`, id)] as const]));
  return { ...(invites && { invites_today: invites }), ...(links && { open_links: links }), ...(referrals && { referrals }), ...(groups.length && { groups: Object.fromEntries(groups) }) };
}

/** Of one player, or null when nobody has this id. */
export function socialOf(store: Store, id: string, now: number) {
  const player = numberOf(store, id);
  if (player === undefined) return null;
  const [one] = store.all<{ referred: number; no_invites: number; no_groups: number; no_recent: number }>("SELECT referred, no_invites, no_groups, no_recent FROM player WHERE number = ?", player);
  return { groups: groupsOf(store, player), open_links: count(store, "invite_link WHERE player = ? AND ends > ?", player, now), referred: one!.referred, no_invites: !!one!.no_invites, no_groups: !!one!.no_groups, no_recent: !!one!.no_recent };
}
