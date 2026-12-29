import { z } from "zod";
import { lettersOf } from "../letters";
import { INVITE_LINKS } from "../numbers";
import type { Room } from "../guard";
import { HOUR } from "./day";
import { type FriendsOf, type Person, isGame, mine, personOf, sideOf } from "./friends";
import { groupsOf, restoreGroups } from "./groups";
import { parsed } from "./inbox";
import { REPEATED, isUsed, no, partCall } from "./made";
import { queue } from "./outbox";
import { type PartLife, type Whole, partOf } from "./parts";
import { callerOf, freely, isBlocked } from "./play-invites";
import { applyActions } from "./progress";
import type { Refusal } from "./score";
import { DAY, type Store, iso, numberOf } from "./store";

/**
 * Links that a player shares, and who came by one. The code stands in an address that is made to be passed on, so it opens nothing but the page and what was sent with the link.
 * A new player who sends the code counts once for who invited them, after the developer's server says that they are real: with the action that the setup names, or with a call.
 */

type Link = { code: string; player: number; data_json: string | null; created: number; ends: number; taken: number };
const COLUMNS = "code, player, data_json, created, ends, taken";
const urlOf = (store: Store, app: string, code: string) => `${store.origin}/i/${app}/${code}`;
const openLinks = (store: Store, player: number, now: number) => store.all<Link>(`SELECT ${COLUMNS} FROM invite_link WHERE player = ? AND ends > ? ORDER BY created DESC, code`, player, now);
const referredOf = (store: Store, player: number) => store.all<{ referred: number }>("SELECT referred FROM player WHERE number = ?", player)[0]!.referred;
const off = (store: Store) => no(store, { refused: "part_off", part: "invite_links" });

/** `app`: the id of this app, for the address of the page. */
export function makeLink(store: Store, who: FriendsOf, data: object | null, app: string, budget: Room, now: number): Refusal | { code: string; url: string; expires_at: string } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const settings = partOf(store, "invite_links");
  if (!settings) return off(store);
  if (me.restricted) return no(store, { refused: "player_restricted" });
  const [{ open, made }] = store.all<{ open: number; made: number }>("SELECT ifnull(sum(ends > ?), 0) AS open, ifnull(sum(created > ?), 0) AS made FROM invite_link WHERE player = ?", now, now - DAY, me.number) as [{ open: number; made: number }];
  if (open >= INVITE_LINKS.open || made >= INVITE_LINKS.made) return no(store, { refused: "too_many_invite_links" });
  return partCall(store, budget, "invites", callerOf(who, me), now, () => {
    const [code, ends] = [lettersOf(8), now + settings.days * DAY];
    store.all("INSERT INTO invite_link (code, player, data_json, created, ends) VALUES (?, ?, ?, ?, ?)", code, me.number, data && JSON.stringify(data), now, ends);
    return { code, url: urlOf(store, app, code), expires_at: iso(ends)! };
  });
}

/** A player's own open links, and how many new players counted for them. It goes on while the part is off, for what is left. */
export function listLinks(store: Store, who: FriendsOf, app: string, now: number) {
  const me = mine(store, who);
  if ("refused" in me) return me;
  return {
    links: openLinks(store, me.number, now).map(({ code, data_json, ends, taken }) => ({ code, url: urlOf(store, app, code), data: parsed<object>(data_json), expires_at: iso(ends)!, taken })),
    referred: referredOf(store, me.number),
  };
}

/** Its line stays until the clean-up, so that the links of a day are still counted. */
export function removeLink(store: Store, who: FriendsOf, code: string, now: number): Refusal | { removed: boolean } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  if (!store.all("SELECT 1 FROM invite_link WHERE code = ? AND player = ? AND ends > ?", code, me.number, now).length) return { removed: false };
  return freely(store, who, now, () => (store.all("UPDATE invite_link SET ends = ? WHERE code = ?", now, code), { removed: true }));
}

/** A code that works now, with its owner. */
function linkOf(store: Store, code: string, now: number) {
  const [link] = store.all<Link>(`SELECT ${COLUMNS} FROM invite_link WHERE code = ? AND ends > ?`, code, now);
  const owner = link && sideOf(store, link.player);
  return link && owner && !owner.restricted && owner.hidden < 2 ? { link, owner } : null;
}

/** What the page of a link shows: where it leads, and nothing of who shared it. Null when the code opens nothing. */
export function linkPage(store: Store, code: string, now: number) {
  const settings = partOf(store, "invite_links");
  return settings && linkOf(store, code, now) ? { open: settings.open?.replace("{code}", code) ?? null, web: settings.web?.replace("{code}", code) ?? null } : null;
}

/** A player sends the code of a link. Everybody gets what was sent with it. Whether they count for who shared it is only for somebody new, and once. */
export function useLink(store: Store, who: FriendsOf, code: string, budget: Room, now: number): Refusal | { data: object | null; from: Person | null; referral: boolean } {
  const me = mine(store, who);
  if ("refused" in me) return me;
  const settings = partOf(store, "invite_links");
  if (!settings) return off(store);
  if (me.restricted) return no(store, { refused: "player_restricted" });
  const found = linkOf(store, code, now);
  if (isBlocked(store, me.number, found?.owner.number ?? 0, now) || !found) return no(store, { refused: "wrong_invite_code" });
  const { link, owner } = found;
  const said = { data: parsed<object>(link.data_json), from: owner.number === me.number || owner.hidden ? null : personOf(store, owner, isGame(who)) };
  if (owner.number === me.number) return { ...said, referral: false };
  const [came] = store.all<{ other: number }>("SELECT other FROM referral WHERE player = ?", me.number);
  if (came?.other === owner.number) return { ...said, referral: true }; // The answer got lost, and nobody counts twice.
  const { most } = settings.referral ?? { most: 0 };
  const counts =
    !came &&
    referredOf(store, owner.number) < most &&
    store.all("SELECT 1 FROM player WHERE number = ? AND created > ?", me.number, now - INVITE_LINKS.new_hours * HOUR).length > 0 &&
    store.all<{ n: number }>("SELECT count(*) AS n FROM referral WHERE other = ? AND done IS NULL AND ends > ?", owner.number, now)[0]!.n < INVITE_LINKS.waiting;
  const by = callerOf(who, me);
  if (!counts && isUsed(store, budget, "invites", by, now, REPEATED)) return { ...said, referral: false }; // Nobody counts for it, so it is only not written down.
  return partCall(store, budget, "invites", by, now, () => {
    store.all("UPDATE invite_link SET taken = taken + 1 WHERE code = ?", code);
    if (counts) store.all("INSERT INTO referral (player, other, ends) VALUES (?, ?, ?)", me.number, owner.number, now + INVITE_LINKS.wait_days * DAY);
    return { ...said, referral: counts };
  });
}

/**
 * This player did what makes them count for who invited them. False: nobody did, it was counted before, or the inviter has all that they can get. Call it only inside `store.change`.
 * The inviter gets an action, which counts as one that a server sent. It confirms nobody else, and it makes no active day of theirs.
 */
export function confirmReferral(store: Store, player: number, now: number): boolean {
  const referral = partOf(store, "invite_links")?.referral;
  if (!referral) return false;
  const [inviter] = store.all<{ number: number; id: string; last_day: string | null; referred: number }>(
    "SELECT number, external_id AS id, last_day, referred FROM referral CROSS JOIN player ON number = referral.other WHERE referral.player = ? AND done IS NULL AND referral.ends > ? AND restricted IS NULL AND referred < ?",
    player, now, referral.most,
  );
  if (!inviter) return false;
  store.all("UPDATE referral SET done = ? WHERE player = ?", now, player);
  store.all("UPDATE player SET referred = referred + 1 WHERE number = ?", inviter.number);
  queue(store, "referral.done", { player: inviter.id, times: inviter.referred + 1 }, now);
  applyActions(store, { number: inviter.number, id: inviter.id }, { actions: [{ name: referral.counts_as, amount: 1 }], at: now, before: inviter.last_day }, now);
  return true;
}

/** The same from the developer's server. `id` is the new player. */
export function confirmByServer(store: Store, id: string, budget: Room, now: number): Refusal | { confirmed: boolean } {
  const player = numberOf(store, id);
  if (player === undefined) return no(store, { refused: "no_player" });
  if (!partOf(store, "invite_links")?.referral) return off(store);
  const [line] = store.all<{ done: number | null }>("SELECT done FROM referral WHERE player = ? AND (done IS NOT NULL OR ends > ?)", player, now);
  if (!line) return no(store, { refused: "no_referral" });
  if (line.done !== null) return { confirmed: true };
  return partCall(store, budget, "invites", "server", now, () => ({ confirmed: confirmReferral(store, player, now) }));
}

/** Whether anything counts an action. */
const listens = ({ streaks, goals, currencies, leagues, rules }: Whole, action: string) =>
  [...streaks, ...leagues].some((one) => !one.off && one.on === action) ||
  goals.some((goal) => !goal.off && goal.steps.some(({ on }) => on === action)) ||
  currencies.some((currency) => !currency.off && currency.earn.some(({ on }) => on === action)) ||
  rules.some((rule) => !rule.off && rule.on === action);

/* ---- For an export and a restore. The groups of a player stand in the same line. ---- */

const text = z.string();
const when = z.iso.datetime();
const SOCIAL = z.strictObject({
  social_of: text,
  groups: z.record(text, text).optional(),
  links: z.array(z.strictObject({ code: text, data: z.record(text, z.unknown()).nullable(), created_at: when, expires_at: when, taken: z.int() })).optional(),
});
const CAME = z.strictObject({ came_by: text, player: text, confirmed_at: when.nullable(), expires_at: when });
const REFERRED = z.strictObject({ referred: z.int(), player: text });
const PAGE = 200; // Players of one piece.

export const linksLife: PartLife = {
  settings: {
    invite_links: {
      words(value, after) {
        if (!value) return "Players can't make invite links, and those that they made open nothing.";
        const { days, open, web, referral } = value;
        const confirmed = referral && (referral.on === null ? "when your server confirms them" : `when your server sends \`${referral.on}\` for them, or confirms them`);
        return [
          `A player can make a link and share it. It works for ${days === 1 ? "1 day" : `${days} days`}.`,
          !open && !web && "Its page has no button that opens the game. Set `open` or `web`, or add a store address to the profile of the app.",
          referral && `A new player who came by one counts for who shared it ${confirmed}. That gives the action \`${referral.counts_as}\` to who shared it, for up to ${referral.most} new player${referral.most === 1 ? "" : "s"}.`,
          referral && !listens(after, referral.counts_as) && `Nothing counts \`${referral.counts_as}\` yet, so they get nothing for it.`,
        ].filter(Boolean).join(" ");
      },
    },
  },
  remove(store, player) {
    store.all("DELETE FROM invite_link WHERE player = ?", player);
    store.all("DELETE FROM referral WHERE player = ?", player);
    store.all("DELETE FROM referral WHERE other = ?", player);
  },
  merge(store, guest, stays, _, { fresh }) {
    store.all("UPDATE invite_link SET player = ? WHERE player = ?", stays, guest);
    store.all("UPDATE player SET referred = referred + g.more FROM (SELECT referred AS more FROM player WHERE number = ?) AS g WHERE number = ? AND g.more > 0", guest, stays);
    // Nobody invites themself.
    store.all("DELETE FROM referral WHERE player = ? AND other = ?", stays, guest);
    store.all("UPDATE referral SET other = ? WHERE other = ?", stays, guest);
    // Only for somebody new: a player who was there before came by no link.
    if (fresh) store.all("UPDATE OR IGNORE referral SET player = ?1 WHERE player = ?2 AND other <> ?1", stays, guest);
  },
  // By whom they came is the other player's data, so it is not in it.
  copy(store, player) {
    const links = openLinks(store, player, store.now()).map(({ code, data_json, created, ends, taken }) => ({ code, data: parsed<object>(data_json), created_at: iso(created), expires_at: iso(ends), taken }));
    const referred = referredOf(store, player);
    const [came] = store.all<{ done: number | null; ends: number }>("SELECT done, ends FROM referral WHERE player = ?", player);
    return { ...(links.length && { invite_links: links }), ...(referred && { referred }), ...(came && { came_by_link: { confirmed_at: iso(came.done), expires_at: iso(came.ends) } }) };
  },
  // From the copy at a restore, as the progress that it earned.
  playerLines(store, player) {
    const referred = store.extras ? referredOf(store, player) : 0;
    return referred ? [{ referred, player: store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player)[0]!.id }] : [];
  },
  /** First the groups and links of each player, then who came by a link. `after`: which of the two, and our number of the last player. */
  appLines(store, after, noNames) {
    const [part, from] = after === null ? ["social", 0] : [after.split(" ")[0]!, Number(after.split(" ")[1])];
    if (part === "social") {
      const players = store.all<{ number: number; id: string }>(
        `SELECT number, external_id AS id FROM (
           SELECT player FROM (SELECT DISTINCT player FROM grouped WHERE player > ?1 ORDER BY player LIMIT ${PAGE}) UNION
           SELECT player FROM (SELECT DISTINCT player FROM invite_link WHERE player > ?1 ORDER BY player LIMIT ${PAGE}) ORDER BY 1 LIMIT ${PAGE}
         ) AS one CROSS JOIN player ON number = one.player ORDER BY number`,
        from,
      );
      const lines = players.flatMap(({ number, id }) => {
        const groups = groupsOf(store, number, noNames); // A value that ends is in none of our nightly copies, or it would outlive its end there.
        const links = openLinks(store, number, store.now()).map(({ code, data_json, created, ends, taken }) => ({ code, data: parsed<object>(data_json), created_at: iso(created), expires_at: iso(ends), taken }));
        return Object.keys(groups).length || links.length ? [{ social_of: id, ...(Object.keys(groups).length && { groups }), ...(links.length && { links }) }] : [];
      });
      return { lines, next: players.length === PAGE ? `social ${players.at(-1)!.number}` : "came 0" };
    }
    const came = store.all<{ number: number; id: string; other: string; done: number | null; ends: number }>(
      `SELECT referral.player AS number, new.external_id AS id, old.external_id AS other, done, ends FROM referral CROSS JOIN player AS new ON new.number = referral.player CROSS JOIN player AS old ON old.number = referral.other WHERE referral.player > ? ORDER BY referral.player LIMIT ${PAGE}`,
      from,
    );
    return { lines: came.map(({ id, other, done, ends }) => ({ came_by: other, player: id, confirmed_at: iso(done), expires_at: iso(ends) })), next: came.length === PAGE ? `came ${came.at(-1)!.number}` : null };
  },
  shapes: [SOCIAL, CAME, REFERRED],
  // Each line fits one of the shapes already.
  restore(store, line) {
    const one = line as z.output<typeof SOCIAL> | z.output<typeof CAME> | z.output<typeof REFERRED>;
    if ("social_of" in one) {
      const player = numberOf(store, one.social_of);
      if (player === undefined) return true;
      restoreGroups(store, player, one.groups ?? {});
      for (const { code, data, created_at, expires_at, taken } of one.links ?? [])
        store.all("INSERT INTO invite_link (code, player, data_json, created, ends, taken) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", code, player, data && JSON.stringify(data), Date.parse(created_at), Date.parse(expires_at), taken);
    } else if ("came_by" in one) {
      const [player, other] = [numberOf(store, one.player), numberOf(store, one.came_by)];
      if (player !== undefined && other !== undefined) store.all("INSERT INTO referral (player, other, done, ends) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", player, other, one.confirmed_at && Date.parse(one.confirmed_at), Date.parse(one.expires_at));
    } else if ("referred" in one) store.all("UPDATE player SET referred = ? WHERE external_id = ?", one.referred, one.player);
    else return false;
    return true;
  },
};
