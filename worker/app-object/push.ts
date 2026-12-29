import type { DeviceLine, PushChoices, PushCounts } from "../contract";
import type { Room } from "../guard";
import { PRODUCTS } from "../guard-words";
import { type On, USUAL, isAwaited, needsNews } from "../messages";
import type { Call, Channel, Device, PushKey, Ring, Said } from "../push";
import type { Reason } from "../reasons";
import type { PushChoice, PushDevice, PushSetting } from "../schemas";
import type { Texts } from "../texts";
import { isQuietAt, localOf, minutesOf, momentOf, quietEnd, zoneOf } from "../zones";
import { fullAgain } from "./counter";
import { HOUR, MINUTE, dateOf, iso } from "./day";
import { aboutPerson } from "./friends";
import { type InboxOf, type Look, type Template, bad, friendKey, lookOf, offOf, playerOf, playerWrites, rankOf, shownLook, tell, toldOf, unreadOf } from "./inbox";
import { type Holder, USUAL_MESSAGES, hasShare, isMade, no, ownCall } from "./made";
import { isFor } from "./news";
import { type PartLife, partOf } from "./parts";
import type { Refusal } from "./score";
import { type Refused, type Rules, rulesOf } from "./setup";
import { DAY, type Store } from "./store";
import { runOf } from "./streak";
import { heldSince } from "./timer";

/**
 * The devices of a player, what they chose, and what waits to ring on them. The calls to Apple, Google and the makers of browsers are in push-send.ts and worker/push.ts: this file is a part of every app and loads before them.
 * `due`, `ends`, `seen` and the days of the counts are by our clock, also in a test app whose own clock moved.
 */

/** Devices of one player, and of a guest that the game made. */
export const MOST_DEVICES = 5;
const MOST_OF_MADE = 2;
const LOOKED = 500; // Players of a news that one round looks at.
const MOST_ZONES = 600; // More than there are: about 450 names.
const STEP = 5 * MINUTE; // What nobody waits for goes out in steps, so that a game is not woken for each.
const AGAIN = [MINUTE, 5 * MINUTE, 15 * MINUTE]; // Until the next try.
const NEWS_SHARE = 15; // Percent of the running time of a day that news by push may take.
const SEEN_EVERY = 7 * DAY; // A device that registers at each start is written once in this time.
const PIECE = 500;
const LONGEST_AWAY = 720 * HOUR;

/** The setting, or null when nothing may ring. */
export const pushOf = (store: Store): PushSetting | null => partOf(store, "messages")?.push ?? null;
const parsed = <Value>(text: string | null) => (text === null ? null : (JSON.parse(text) as Value));
const midnightAfter = (now: number) => (Math.floor(now / DAY) + 1) * DAY;
const templatesOf = (store: Store) => rulesOf(store).templates as Template[];

/* ---- What rests. In no copy. ---- */

/** Until when something waits: everything, all news, a key of the studio, or one of those that we call. `day`: when we last told about the key. `slow`: the key is fine, and its maker wants us to wait. `times`: how often in a row. `tests`: the hour, and how many tests it had. */
type Rests = { all?: number; news?: number; key: Record<string, { until: number; day: string; slow?: true }>; host: Record<string, { until: number; times: number }>; tests?: [hour: number, n: number] };
const RESTS = "push_rest";
/** The moment at which push was turned off, until all of it is deleted. A device from before never rings again. */
const SINCE = "push_since";
/** How far the zones and languages are forgotten, once the devices are. */
const FORGOT = "push_forgot";
/** How far the look for players who are away has come today. */
const AWAY = "push_away";
export const PUSH_KV = [RESTS, SINCE, FORGOT, AWAY];
export const restsOf = (store: Store): Rests => store.kv.get<Rests>(RESTS) ?? { key: {}, host: {} };
export const setRests = (store: Store, rests: Rests) => store.kv.put(RESTS, rests);
export const hold = (store: Store, until: number) => store.change(store.now(), () => setRests(store, { ...restsOf(store), all: until }));

/* ---- Keys. ---- */

/** The key for a device, by the name of its app: the bundle ID, the project, or the web key itself. */
export const keyOf = (keys: PushKey[], { channel, app }: { channel: Channel; app: string }) =>
  keys.find((key) => key.channel === channel && (channel === "apns" ? key.ids.bundles?.includes(app) : channel === "fcm" ? key.ids.project === app : key.id === app));
/** Whose servers a device hangs on. When they are slow, the others go on. The name can be made up by a player, so it goes into no log and no alert. */
export const hostOf = ({ channel, address }: Pick<Device, "channel" | "address">) => (channel === "web" ? new URL(address).hostname : channel);
const MAKERS = [["googleapis.com", "Google"], ["mozilla.com", "Mozilla"], ["apple.com", "Apple"], ["windows.com", "Microsoft"]] as const;
/** The same for an alert. */
const makerOf = (host: string) => {
  const maker = MAKERS.find(([end]) => host.endsWith(`.${end}`));
  return maker ? `web, at ${maker[1]}` : host;
};
/** The names that no player can make up. */
const KNOWN = ["apns", "fcm", "fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];

/* ---- What a player says about push. ---- */

const yes = (one: number | null | undefined) => (one === null || one === undefined ? null : one === 1);
export const devicesOf = (store: Store, player: number) => store.all<Device & { seen: number }>("SELECT player, id, channel, app, sandbox, address, keys_json, seen FROM receiver WHERE player = ? ORDER BY seen DESC, id", player);
const told = (store: Store, player: number) => {
  store.all("INSERT INTO told (player) VALUES (?) ON CONFLICT DO NOTHING", player);
  return toldOf(store, player)!;
};
/** What a player can turn off one by one. */
const kindsOf = (store: Store) => [...templatesOf(store).filter(({ off }) => !off).map(({ key }) => key), "direct", "news"];

/** Everything that a player chose, and their devices without an address. It goes on while push is off, for what is left. */
export function readPush(store: Store, who: InboxOf): Refusal | PushChoices {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  const is = toldOf(store, player);
  const devices: DeviceLine[] = devicesOf(store, player).map(({ id, channel, app, seen }) => ({ id, channel, app, seen: iso(seen) }));
  return { push: yes(is?.push), news: yes(is?.news), off: offOf(is), kinds: pushOf(store) ? kindsOf(store) : [], language: is?.language ?? null, zone: is?.push === 1 ? is.zone : null, devices };
}

/** Whether a call only takes something away. Then nothing may stop it: no closed app, no share and no setting. `before`: what is off now. */
const isNo = ({ push, news, off, language, zone }: PushChoice, before: string[]) =>
  push === false || (!push && !news && language === undefined && zone === undefined && before.every((one) => !off || off.includes(one)));

type Going = { id: number; push: NewsPush; starts: number; ends: number; waves: Wave[] };
const goingOut = (store: Store): Going[] =>
  store.all<{ id: number; push_json: string; starts: number; ends: number; waves_json: string }>("SELECT id, push_json, starts, ends, waves_json FROM news WHERE due IS NOT NULL").map(({ push_json, waves_json, ...row }) => ({ ...row, push: JSON.parse(push_json) as NewsPush, waves: JSON.parse(waves_json) as Wave[] }));
const waveOf = ({ waves }: Going, zone: string) => waves.find(([one]) => one === zone);
/** Whether the turn of a zone without a wave is still to come. Nobody was in it when the news was planned. */
const isAhead = ({ push, starts, ends }: Going, zone: string, now: number) => {
  const due = dueIn(zone, push, starts);
  return due > now && due < ends;
};
/** Whether this news still comes to the player in this zone. */
const comesTo = (news: Going, zone: string, player: number, now: number) => {
  const wave = waveOf(news, zone);
  return wave ? wave[2] < player : isAhead(news, zone, now);
};

/** While a news goes out by zones, a player who heard it and moves keeps the old zone until the new one had its turn too. Else it would ring twice for them. */
function zoneNow(store: Store, player: number, is: { zone: string; push: number | null; news: number | null } | undefined, wanted: string, now: number) {
  if (is?.push !== 1 || is.news !== 1 || is.zone === wanted) return wanted;
  return goingOut(store).some((news) => !comesTo(news, is.zone, player, now) && comesTo(news, wanted, player, now)) ? is.zone : wanted;
}
/** After a player said yes to news or moved: the news that goes out by zones finds them. `was`: what stood before. */
function joinNews(store: Store, player: number, was: { zone: string; push: number | null; news: number | null }, now: number) {
  const { zone, push, news } = toldOf(store, player)!;
  const heard = was.push === 1 && was.news === 1;
  if (push !== 1 || news !== 1 || (heard && was.zone === zone)) return;
  const quiet = pushOf(store)?.quiet ?? null;
  for (const one of goingOut(store)) {
    if (!waveOf(one, zone) && isAhead(one, zone, now)) {
      const due = dueIn(zone, one.push, one.starts) - store.offset;
      setWaves(store, one.id, [...one.waves, [zone, quietEnd(quiet, zone, due) ?? due, 0]]);
    } else if (heard && comesTo(one, was.zone, player, now) && !comesTo(one, zone, player, now)) {
      // The new zone had its turn, so it rings for this player alone, when it would have in the old one.
      const due = waveOf(one, was.zone)?.[1] ?? dueIn(was.zone, one.push, one.starts) - store.offset;
      store.all(`INSERT INTO push (${WAITING}) VALUES (?, 'news', ?, NULL, NULL, NULL, NULL, ?, ?, 0) ON CONFLICT DO NOTHING`, player, String(one.id), due, one.ends - store.offset);
    }
  }
}
export const isKept = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND restricted IS NOT NULL", player).length > 0;

/** Writes what a player chose. `closed`: why the app takes nothing but a no. */
export function setPush(store: Store, who: InboxOf, sent: PushChoice, budget: Room, now: number, closed: Reason | null = null): Refusal | PushChoices {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  const { push, news, language, zone } = sent;
  const old = toldOf(store, player);
  const before = offOf(old);
  const free = isNo(sent, before);
  // A no passes every limit, so it turns nothing on again. Else two of them in turn could write without end.
  const off = free && sent.off ? [...new Set([...before, ...sent.off])] : sent.off;
  const unknown = off?.find((one) => !before.includes(one) && !kindsOf(store).includes(one));
  if (unknown !== undefined) return no(store, { refused: "unknown_name", name: unknown });
  const setOff = () => {
    if (off) store.all("UPDATE told SET off_json = ? WHERE player = ?", off.length ? JSON.stringify(off) : null, player);
  };
  if (free) {
    const same = !off || off.length === before.length;
    if (old && same && (push === false ? old.push === 0 && old.news !== 1 && !devicesOf(store, player).length : news !== false || old.news === 0)) return readPush(store, who);
    store.change(now, () => {
      told(store, player);
      setOff();
      // Without push no news rings, so the second yes ends with the first.
      if (push === false) {
        store.all("UPDATE told SET push = 0, news = iif(news IS NULL, NULL, 0), language = NULL, zone = 'UTC', day = NULL, sent = 0, awaited = 0, said_json = NULL WHERE player = ?", player);
        dropDevices(store, player);
      } else if (news === false) store.all("UPDATE told SET news = 0 WHERE player = ?", player);
    });
    return readPush(store, who);
  }
  if (closed) return { refused: closed };
  if (!pushOf(store)) return no(store, { refused: "part_off", part: "push" });
  if (isKept(store, player)) return no(store, { refused: "player_restricted" });
  if (news && !push && old?.push !== 1) return no(store, { refused: "news_needs_push" });
  const said = playerWrites(store, who, player, budget, now, () => {
    const is = told(store, player);
    setOff();
    if (push) store.all("UPDATE told SET push = 1 WHERE player = ?", player);
    if (news !== undefined) store.all("UPDATE told SET news = ? WHERE player = ?", Number(news), player);
    // Only while they are used.
    if (push || is.push === 1) store.all("UPDATE told SET language = ?, zone = ? WHERE player = ?", language ?? is.language, zone === undefined ? is.zone : zoneNow(store, player, is, zoneOf(zone), now), player);
    joinNews(store, player, is, now);
    return null;
  });
  return said ?? readPush(store, who);
}

/** A device or browser of a player who said yes. `app`: the name of the app that has a key: the bundle, the project, or the id of the web key. It rings for nobody else from now on. */
export function setDevice(store: Store, who: InboxOf, sent: PushDevice, app: string, budget: Room, now: number): Refusal | { id: string } {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  if (!pushOf(store)) return no(store, { refused: "part_off", part: "push" });
  if (isKept(store, player)) return no(store, { refused: "player_restricted" });
  if (sent.yes !== true) return no(store, { refused: "push_needs_yes" });
  const id = store.hash(JSON.stringify(["device", sent.channel, app, sent.address])).slice(0, 32);
  const [ours, is, since] = [Date.now(), toldOf(store, player), store.kv.get<number>(SINCE) ?? 0];
  const zone = zoneNow(store, player, is, zoneOf(sent.zone), now);
  const keys_json = sent.keys ? JSON.stringify(sent.keys) : null;
  const old = devicesOf(store, player).find((one) => one.id === id);
  if (old && old.keys_json === keys_json && old.sandbox === Number(sent.sandbox) && old.seen > Math.max(since, ours - SEEN_EVERY) && is?.push === 1 && is.zone === zone && is.language === sent.language) return { id };
  return playerWrites(store, who, player, budget, now, () => {
    const was = told(store, player);
    store.all("UPDATE told SET push = 1, language = ?, zone = ? WHERE player = ?", sent.language, zone, player);
    joinNews(store, player, was, now);
    store.all("DELETE FROM receiver WHERE id = ? AND player <> ?", id, player);
    store.all(
      "INSERT INTO receiver (player, id, channel, app, sandbox, address, keys_json, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (player, id) DO UPDATE SET sandbox = excluded.sandbox, keys_json = excluded.keys_json, seen = excluded.seen",
      player, id, sent.channel, app, Number(sent.sandbox), sent.address, keys_json, ours,
    );
    keepNewest(store, player, isMade(store, player) ? MOST_OF_MADE : MOST_DEVICES);
    return { id };
  });
}
const keepNewest = (store: Store, player: number, most: number) =>
  void store.all("DELETE FROM receiver WHERE player = ?1 AND id IN (SELECT id FROM receiver WHERE player = ?1 ORDER BY seen DESC, id LIMIT -1 OFFSET ?2)", player, most);

/** Takes one device away. No setting, share or closed app stops it. */
export function removeDevice(store: Store, who: InboxOf, id: string, now: number): Refusal | { removed: boolean } {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  if (!store.all("SELECT 1 FROM receiver WHERE player = ? AND id = ?", player, id).length) return { removed: false };
  return store.change(now, () => (store.all("DELETE FROM receiver WHERE player = ? AND id = ?", player, id), { removed: true }));
}

/** A game says that a push was opened. It counts for the page only, and names nobody. */
export function countOpened(store: Store, holder: Holder, sent: { news: number } | { kind: string }, budget: Room, now: number): Refusal | { counted: boolean } {
  const player = playerOf(store, { holder });
  if (typeof player !== "number") return player;
  if (!pushOf(store)) return no(store, { refused: "part_off", part: "push" });
  if (toldOf(store, player)?.push !== 1 || ("news" in sent && !store.all("SELECT 1 FROM news WHERE id = ? AND sent > 0", sent.news).length)) return { counted: false };
  return ownCall(store, player, budget, now, () => {
    count(store, "news" in sent ? "news" : sent.kind, { opened: 1 });
    if ("news" in sent) store.all("UPDATE news SET opened = opened + 1 WHERE id = ?", sent.news);
    return { counted: true };
  });
}

/* ---- Counts. ---- */

type Counts = { sent?: number; failed?: number; dropped?: number; opened?: number; ms?: number };
function count(store: Store, kind: string, { sent = 0, failed = 0, dropped = 0, opened = 0, ms = 0 }: Counts) {
  store.all(
    `INSERT INTO pushed (day, kind, sent, failed, dropped, opened, ms) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET sent = sent + excluded.sent, failed = failed + excluded.failed, dropped = dropped + excluded.dropped, opened = opened + excluded.opened, ms = ms + excluded.ms`,
    dateOf(Date.now()), kind, sent, failed, dropped, opened, ms,
  );
}
/** Counts of one change, written once for each kind. */
export class Tally {
  #all = new Map<string, Counts>();
  add(kind: string, what: keyof Counts, n = 1) {
    const is = this.#all.get(kind) ?? {};
    this.#all.set(kind, { ...is, [what]: (is[what] ?? 0) + n });
  }
  write(store: Store) {
    for (const [kind, counts] of this.#all) count(store, kind, counts);
  }
}
/** How often what rang, by UTC day and kind, for the developer. Counts only. `news` is one kind, and `test` another. */
export const pushStats = (store: Store, days: number): PushCounts => ({
  days: store.all<PushCounts["days"][number]>("SELECT day, kind, sent, failed, dropped, opened FROM pushed WHERE day > ? ORDER BY day, kind", dateOf(Date.now() - days * DAY)),
});
/** How many players said yes to news by push, and how many devices they have. It reads all of them, so it is asked only before news goes out. */
export const newsReach = (store: Store) =>
  store.all<{ players: number; devices: number }>("SELECT count(DISTINCT told.player) AS players, count(receiver.id) AS devices FROM told LEFT JOIN receiver ON receiver.player = told.player WHERE news = 1 AND push = 1")[0]!;

/* ---- Planning: what waits for one player. ---- */

export type Plan = { player: number; kind: On | "direct"; of?: string; key: string; template: string | null; line: number | null; values?: Record<string, string | number>; data?: object | null; about?: number; ends: number; awaited?: boolean };
/** What a line has beside its columns. `awaited` and `news`: which limit and which yes it goes by. `here`: the player had the game open, so it is said there and never rings. The index push_awaited reads `awaited`. */
type More = { values?: Record<string, string | number>; data?: object; awaited?: true; news?: true; here?: true };
type Waiting = { player: number; kind: string; key: string; template: string | null; line: number | null; values_json: string | null; about: number | null; due: number; ends: number; tries: number };
const WAITING = "player, kind, key, template, line, values_json, about, due, ends, tries";

/** How long this text rests for a player after it rang. For what somebody waits for there is no rest unless the developer sets one. */
const restOf = (template: Template | undefined, awaited: boolean) => (template ? (template.every_hours ?? (awaited ? 0 : USUAL.every_hours)) * HOUR : 0);
const saidLately = (said_json: string | null, template: Template | undefined, awaited: boolean, due: number) =>
  !!template && due < ((parsed<Record<string, number>>(said_json) ?? {})[template.key] ?? -Infinity) + restOf(template, awaited);

/** Whether something of this key still waits to ring for the player. */
export const isWaiting = (store: Store, player: number, kind: Plan["kind"], key: string) => store.all("SELECT 1 FROM push WHERE player = ? AND kind = ? AND key = ?", player, kind, key).length > 0;
/**
 * Notes that something may ring at `due`, by the app's clock. Whoever is in the game sees it there. It writes nothing for a player who did not say yes, or has no device. Call it only inside `store.under`.
 * True: it rings now, as far as we know before Apple or Google is asked. Who is in the game counts as well, and it waits, ends and uses up the limits for them as for all others. Otherwise this answer or a later one would say who is online.
 */
export function planPush(store: Store, plan: Plan, due: number, now: number): boolean {
  const setting = pushOf(store);
  if (!setting) return false;
  const { player, kind, of, key, template, line, values, data, about } = plan;
  const news = kind !== "direct" && needsNews(kind, of);
  const awaited = !!plan.awaited || (kind !== "direct" && isAwaited(kind, of));
  const [who] = store.all<{ handle: string; zone: string; off_json: string | null; said_json: string | null; day: string | null; sent: number; awaited: number }>(
    `SELECT handle, zone, off_json, said_json, day, sent, awaited FROM told JOIN player ON number = told.player
     WHERE told.player = ? AND push = 1 AND (news = 1 OR ?) AND restricted IS NULL AND EXISTS (SELECT 1 FROM receiver WHERE receiver.player = told.player)`,
    player, Number(!news),
  );
  if (!who || offOf(who).includes(template ?? "direct")) return false;
  const [ours, ends] = [due - store.offset, plan.ends - store.offset];
  const step = Math.ceil(ours / STEP) * STEP;
  const next = awaited || step >= ends ? ours : step; // A step never takes it past its end.
  const at = quietEnd(setting.quiet, who.zone, next) ?? next;
  if (at >= ends) return false; // Worth nothing any more by then.
  if (!isWaiting(store, player, kind, key) && saidLately(who.said_json, templatesOf(store).find((one) => one.key === template), awaited, at)) return false;
  const full = who.day === dateOf(localOf(who.zone, at)) && (awaited ? who.awaited >= setting.awaited_a_day : who.sent >= setting.a_day);
  const rings = due <= now && at <= now - store.offset + STEP && !full && reachable(store, player).length > 0;
  // What the server sends rings when it says, also when a newer one with the key rings later. A trigger that comes again never puts it off.
  const moves = kind === "direct" || kind === "server";
  const more: More = { ...(values && Object.keys(values).length && { values }), ...(data && { data }), ...(awaited && { awaited }), ...(news && { news }), ...(due <= now && store.isHere(who.handle) && { here: true }) };
  store.all(
    `INSERT INTO push (${WAITING}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT DO UPDATE SET template = excluded.template, line = excluded.line, values_json = excluded.values_json, about = excluded.about, due = ${moves ? "excluded.due" : "min(due, excluded.due)"}, ends = excluded.ends, tries = 0`,
    player, kind, key, template, line, Object.keys(more).length ? JSON.stringify(more) : null, about ?? null, at, ends,
  );
  return rings;
}

/** When something has to be said so that it still rings for the player: at `at`, or half an hour before quiet hours that last until it is too late. All by our clock. */
export function ringsAt(store: Store, player: number, at: number, ends: number) {
  const quiet = pushOf(store)?.quiet;
  const is = toldOf(store, player);
  const over = quiet && is?.push === 1 ? quietEnd(quiet, is.zone, at) : null;
  if (over === null || over <= ends - HOUR) return at;
  const length = (minutesOf(quiet!.to) - minutesOf(quiet!.from) + 1440) % 1440;
  return momentOf(is!.zone, localOf(is!.zone, over) - length * MINUTE) - 30 * MINUTE;
}

/* ---- News, zone by zone. ---- */

/** One zone of a news that goes out: when it is due, the last player that had its turn, and how often it waited for a slow channel. */
type Wave = [zone: string, due: number, last: number, waits?: number];
/** `at` by the app's clock, or `local` as `2027-01-10T18:00` by the clock of each player. Neither is now. */
export type NewsPush = { at?: number; local?: string };

/** When a news rings in a zone, by the app's clock, and before the quiet hours are looked at. */
const dueIn = (zone: string, { at, local }: NewsPush, starts: number) => Math.max(local === undefined ? (at ?? starts) : momentOf(zone, Date.parse(`${local}Z`)), starts);

/** The zones of everybody who said yes, each with its moment. One read for each zone, because the index gives the next one. */
export function wavesOf(store: Store, push: NewsPush, starts: number, ends: number, now: number): Wave[] {
  const quiet = pushOf(store)?.quiet ?? null;
  const waves: Wave[] = [];
  for (let zone: string | null = ""; waves.length < MOST_ZONES; ) {
    zone = store.all<{ zone: string | null }>("SELECT min(zone) AS zone FROM told WHERE news = 1 AND zone > ?", zone)[0]!.zone;
    if (zone === null) break;
    const due = Math.max(dueIn(zone, push, starts), now) - store.offset;
    waves.push([zone, quietEnd(quiet, zone, due) ?? due, 0]);
  }
  return waves.filter(([, due]) => due < ends - store.offset);
}
/** The UTC day that this news counts for. One whose hour is over rings now, so it counts today. */
export const dayOfPush = (store: Store, { at, local }: NewsPush, now: number) => dateOf(Math.max(local === undefined ? (at ?? now) : Date.parse(`${local}Z`), now) - store.offset);
export const hasRoomForNews = (store: Store, day: string, id = 0) => store.all<{ n: number }>("SELECT count(*) AS n FROM news WHERE push_day = ? AND id <> ?", day, id)[0]!.n < (pushOf(store)?.news_a_day ?? 0);
export const setWaves = (store: Store, id: number, waves: Wave[]) =>
  void store.all("UPDATE news SET waves_json = ?, due = ? WHERE id = ?", waves.length ? JSON.stringify(waves) : null, waves.length ? Math.min(...waves.map(([, due]) => due)) : null, id);
/** What waits for single players of a news that changes. Its waves are worked out again, and find everybody. */
export const dropNewsPush = (store: Store, id: number) => void store.all("DELETE FROM push WHERE kind = 'news' AND key = ?", String(id));
const stopWaves = (store: Store) => void store.all("UPDATE news SET waves_json = NULL, due = NULL WHERE due IS NOT NULL");
/** Whether some of it rang already, or may at any moment. */
export function isGoingOut(store: Store, id: number) {
  const [row] = store.all<{ waves_json: string; due: number; began: number }>("SELECT waves_json, due, sent + failed > 0 AS began FROM news WHERE id = ? AND due IS NOT NULL", id);
  return !!row && (!!row.began || row.due <= Date.now() || (JSON.parse(row.waves_json) as Wave[]).some(([, , last]) => last > 0));
}

/* ---- The alarm. ---- */

/** When something may ring next, or null. What is due and may not go now has the moment at which it may, so that the alarm never comes for nothing. While it is due, webhooks leave half of the calls of a wake to it. */
export function pushDue(store: Store, now: number): number | null {
  if (!pushOf(store) || heldSince(store) !== undefined) return null;
  type First = { line: number | null; awaited: number | null; news: number | null };
  const [{ line, awaited, news }] = store.all<First>(
    "SELECT (SELECT min(due) FROM push) AS line, (SELECT min(due) FROM push INDEXED BY push_awaited WHERE values_json ->> '$.awaited' = 1) AS awaited, (SELECT min(due) FROM news WHERE due IS NOT NULL) AS news",
  ) as [First];
  const first = Math.min(line ?? Infinity, news ?? Infinity);
  if (first > now) return first === Infinity ? null : first;
  const rests = restsOf(store);
  // Without a room nobody knows, and the alarm brings one.
  const used = (of?: number) => (store.room && !hasShare(store, "messages", store.now(), of) ? midnightAfter(now) : 0);
  const all = Math.max(rests.all ?? 0, used());
  const usual = Math.max(all, used(USUAL_MESSAGES)); // To ring writes as much as to send. So without this, news would use up what is kept for a challenge.
  return Math.min(Math.max(awaited ?? Infinity, all), Math.max(line ?? Infinity, usual), Math.max(news ?? Infinity, usual, rests.news ?? 0));
}

/** One text for one player, on all their devices. A line leaves its table before the first call, so that nothing rings twice. `news`: the one that it belongs to. `kind`: under which kind it counts. */
type Job = { row: Waiting; kind: string; handle: string; news?: number; calls: Call[] };
/** What a round can use. `taken`: the calls so far, with one for each sign-in at Google. */
type Round = { store: Store; keys: PushKey[]; rests: Rests; now: number; most: number; taken: number; google: Set<string>; jobs: Job[]; tally: Tally };

/** The devices of a player that are still in use. A browser stays stored while browsers are off, and is no failure then. */
function reachable(store: Store, player: number, since = store.kv.get<number>(SINCE) ?? 0) {
  const web = !!pushOf(store)?.web;
  return devicesOf(store, player).filter(({ seen, channel }) => seen >= since && (web || channel !== "web"));
}
/** The devices that can ring: those with a key that works, and until when the first of the others rests. Null when no key is there for any. */
function readyFor({ store, keys, rests, now }: Round, player: number) {
  const all = reachable(store, player).map((device) => ({ device, key: keyOf(keys, device) }));
  const withKey = all.filter((one): one is { device: Device & { seen: number }; key: PushKey } => !!one.key);
  const until = ({ device, key }: (typeof withKey)[number]) => ({ key: rests.key[key.id]?.until ?? 0, waits: !!rests.key[key.id]?.slow, host: rests.host[hostOf(device)]?.until ?? 0 });
  const waits = withKey.map((one) => ({ one, ...until(one) }));
  return {
    all: all.length,
    ready: waits.filter(({ key, host }) => key <= now && host <= now).map(({ one }) => one),
    // A refused key is no reason to wait for news, and a slow maker is. A name that a player can make up is none either, or a few guests would hold back everybody.
    slow: waits.filter(({ key, waits }) => key <= now || waits).map(({ one, key, host }) => Math.max(key, KNOWN.includes(hostOf(one.device)) ? host : 0)).filter((until) => until > now),
    rest: waits.length ? Math.min(...waits.map(({ key, host }) => Math.max(key, host))) : null,
  };
}
const costOf = ({ google }: Round, ready: { key: PushKey }[]) => ready.length + new Set(ready.filter(({ key }) => key.channel === "fcm" && !google.has(key.id)).map(({ key }) => key.id)).size;

/** Puts the calls for one text together. */
function addJob(round: Round, row: Waiting, kind: string, handle: string, ready: { device: Device; key: PushKey }[], what: { look: Look; values: Record<string, string | number>; friend: [name: string, instead: Texts] | null; data: object | null; badge: number | null; language: string | null; news?: number }) {
  const { store, jobs, google } = round;
  const { look, values, friend, data, badge, language, news } = what;
  const opens = pushOf(store)?.web_open ?? null;
  const ringFor = (web: boolean): Ring => {
    const instead = friend && (web ? friend[0] : shownLook(store, { ...look, title: null, text: friend[1] }, {}, language).text);
    const { title, text, picture, icon, group } = shownLook(store, look, { ...values, ...(instead !== null && { friend: instead }) }, language);
    return {
      title: title ?? "", text, picture, icon, group, badge, data, opens, sound: look.sound !== false, calm: news !== undefined, ends: row.ends,
      // Never the key itself: it can hold our number of another player.
      tag: store.hash(`${row.kind} ${row.key}`).slice(0, 16),
      about: { kind: row.kind, ...(news === undefined ? row.line !== null && { line: row.line } : { news }) },
    };
  };
  round.taken += costOf(round, ready);
  for (const { key } of ready) if (key.channel === "fcm") google.add(key.id);
  jobs.push({ row, kind, handle, news, calls: ready.map(({ device, key }) => ({ device, key, ring: ringFor(device.channel === "web") })) });
}

type Who = { handle: string; restricted: number; zone: string; push: number | null; news: number | null; off_json: string | null; language: string | null; day: string | null; sent: number; awaited: number; said_json: string | null; read_to: number };
export const whoIs = (store: Store, player: number) =>
  store.all<Who>("SELECT handle, restricted IS NOT NULL AS restricted, zone, push, news, off_json, language, day, sent, awaited, said_json, read_to FROM player JOIN told ON told.player = number WHERE number = ?", player)[0];
type NewsRow = { id: number; template: string | null; segment: string | null; texts_json: string; data_json: string | null; ends: number };
const newsContent = (row: NewsRow) => ({ look: JSON.parse(row.texts_json) as Look, values: {}, friend: null, data: parsed<object>(row.data_json), badge: null, news: row.id });
const NEWS = "SELECT id, template, segment, texts_json, data_json, ends FROM news WHERE state = 'live'";

/** Everything that waits for one player: the best of it goes out, and the rest is dropped, because it stands in the inbox. False when the calls of this round are not enough. */
function planPlayer(round: Round, player: number, usual: boolean): boolean {
  const { store, now, tally } = round;
  const setting = pushOf(store)!;
  const rows = store.all<Waiting>(`SELECT ${WAITING} FROM push WHERE player = ? AND due <= ?${usual ? "" : " AND values_json ->> '$.awaited' = 1"}`, player, now); // Else a usual one could ring in the place of a challenge.
  const take = (row: Waiting) => store.all("DELETE FROM push WHERE player = ? AND kind = ? AND key = ?", player, row.kind, row.key);
  const drop = (row: Waiting) => (take(row), tally.add(row.kind, "dropped"));
  const move = (row: Waiting, due: number) => (due < row.ends ? void store.all("UPDATE push SET due = ? WHERE player = ? AND kind = ? AND key = ?", due, player, row.kind, row.key) : drop(row));
  const who = whoIs(store, player);
  if (!who || who.restricted || who.push !== 1) return rows.forEach(drop), true;
  const day = dateOf(localOf(who.zone, now));
  const [sent, awaited] = who.day === day ? [who.sent, who.awaited] : [0, 0];
  const quiet = quietEnd(setting.quiet, who.zone, now);
  const { ready, rest } = readyFor(round, player);

  const fits = rows.flatMap((row) => {
    const found = contentOf(store, who, row, now);
    if (!found || row.ends <= now) return drop(row), [];
    if (found.full !== undefined) return move(row, Math.ceil(found.full / STEP) * STEP), [];
    if (quiet !== null) return move(row, quiet), [];
    if (rest === null) return drop(row), []; // No key is there for any device of theirs.
    if (!ready.length) return move(row, rest), [];
    // One that waited for an answer was counted when it went out first.
    if (!row.tries && row.kind !== "news" && (found.awaited ? awaited >= setting.awaited_a_day : sent >= setting.a_day)) return drop(row), [];
    if (!row.tries && saidLately(who.said_json, found.template, found.awaited, row.due)) return drop(row), [];
    return [{ row, ...found }];
  });
  if (!fits.length) return true;
  const here = store.isHere(who.handle);
  // The open game shows it, or they read it. Then it goes quietly. News ring also in an open game.
  const rings = fits.sort((a, b) => a.rank - b.rank || a.row.due - b.row.due).find((one) => one.news !== undefined || !(here || one.seen));
  if (rings && round.taken && round.taken + costOf(round, ready) > round.most) return false;
  // The first one counts, whether it rings, another one does or none. The numbers would tell the developer's server otherwise who had the game open.
  const [{ row, template, awaited: waited }, ...others] = fits as [(typeof fits)[number], ...typeof fits];
  take(row);
  others.forEach(({ row }) => drop(row));
  const devices = ready.slice(0, round.most);
  if (rings) addJob(round, rings.row, row.kind, who.handle, devices, { ...rings, language: who.language, badge: rings.news === undefined ? unreadOf(store, player, store.now()) : null });
  else tally.add(row.kind, "sent", devices.length);
  if (!row.tries && row.kind !== "news") {
    const said = Object.fromEntries(Object.entries(parsed<Record<string, number>>(who.said_json) ?? {}).filter(([, at]) => at > now - LONGEST_AWAY));
    if (template && restOf(template, waited)) said[template.key] = row.due;
    store.all("UPDATE told SET day = ?, sent = ?, awaited = ?, said_json = ? WHERE player = ?", day, sent + Number(!waited), awaited + Number(waited), Object.keys(said).length ? JSON.stringify(said) : null, player);
  }
  return true;
}

/** Stands in for a text that is gone, because it never rings. */
const UNSEEN: Look = { title: null, text: {}, picture: null, icon: null, group: null };
/** What a line says, looked at again at the last moment, or null when it is worth nothing any more. `full`: the counter is not full yet, and will be then. */
function contentOf(store: Store, who: Who, row: Waiting, now: number) {
  const app = now + store.offset;
  const off = offOf(who);
  const more = parsed<More>(row.values_json) ?? {};
  const awaited = !!more.awaited;
  if (row.kind === "news") {
    const [news] = store.all<NewsRow>(`${NEWS} AND id = ? AND ends > ?`, Number(row.key), app);
    return news && who.news === 1 && !off.includes("news") && isFor(store, row.player, news, app) ? { ...newsContent(news), awaited, seen: false, rank: Infinity, template: undefined, full: undefined } : null;
  }
  if ((more.news && who.news !== 1) || off.includes(row.template ?? "direct")) return null;
  const [line] = row.line === null ? [] : store.all<{ texts_json: string | null }>("SELECT texts_json FROM inbox WHERE player = ? AND id = ?", row.player, row.line);
  const seen = !!more.here || (row.line !== null && (row.line <= who.read_to || !line)); // They had the game open, or they read or deleted it since.
  const template = templatesOf(store).find(({ key, off, to }) => key === row.template && !off && to?.includes("push"));
  const look = row.template === null ? (parsed<Look>(line?.texts_json ?? null) ?? (seen ? UNSEEN : null)) : template && lookOf(template);
  if (!look) return null;
  const person = row.about === null ? null : aboutPerson(store, row.player, row.about, row.kind, app);
  if (row.about !== null && !person) return null;
  const data = (more.data ?? {}) as Record<string, unknown>;
  if (row.kind === "streak.ends" && runOf(store, row.player, String(data.streak)) !== data.days) return null; // They played since.
  // The match was decided since, or the tournament is over.
  if (row.kind === "tournament" && data.what === "match" && !store.all("SELECT 1 FROM cup JOIN cup_match m ON m.cup = id WHERE id = ? AND state = 'running' AND m.round || '-' || slot = ? AND won IS NULL", String(data.id), String(data.match)).length) return null;
  if (row.kind === "counter.full") {
    const full = fullAgain(store, String(data.counter), row.player, app);
    if (full === null) return null;
    if (full > app) return { full: full - store.offset, awaited, seen: false, rank: 0 };
  }
  // What was sent along with an invite, a match, a tournament or a creation stays in the game.
  const open = { ...template?.data, ...(!["invite", "room", "tournament", "creation"].includes(row.kind) && more.data) };
  return { look, values: more.values ?? {}, friend: person && ([person.label, template?.friend ?? person.label] as [string, Texts]), data: Object.keys(open).length ? open : null, awaited, seen, template, rank: rankOf(store, row.template), news: undefined, full: undefined };
}

/** The next players of the news that are due. Says how many it looked at, with the zones that moved. */
function planNews(round: Round) {
  const { store, now, most, tally } = round;
  const app = now + store.offset;
  const quiet = pushOf(store)!.quiet;
  let looked = 0;
  for (const news of store.all<NewsRow & { waves_json: string }>("SELECT id, template, segment, texts_json, data_json, ends, waves_json FROM news WHERE due <= ? ORDER BY due, id", now)) {
    if (round.taken >= most || looked >= LOOKED) break;
    let waves = JSON.parse(news.waves_json) as Wave[];
    let failed = 0;
    const ends = news.ends - store.offset;
    while (round.taken < most && looked < LOOKED) {
      waves = waves.filter(([, due]) => due < ends && now < ends).sort((a, b) => a[1] - b[1]);
      const wave = waves[0];
      if (!wave || wave[1] > now) break;
      looked++;
      const [zone] = wave;
      const night = quietEnd(quiet, zone, now);
      if (night !== null) {
        wave[1] = night;
        continue;
      }
      const page = Math.min(LOOKED - looked + 1, most - round.taken);
      const players = store.all<Who & { player: number }>(
        `SELECT told.player AS player, handle, restricted IS NOT NULL AS restricted, zone, push, news, off_json, language, day, sent, awaited, said_json, read_to FROM told CROSS JOIN player ON number = told.player
         WHERE zone = ? AND news = 1 AND told.player > ? ORDER BY told.player LIMIT ?`,
        zone, wave[2], page,
      );
      let stopped = false;
      for (const who of players) {
        const goes = !who.restricted && who.push === 1 && !offOf(who).includes("news") && isFor(store, who.player, news, app);
        const { all, ready, slow } = goes ? readyFor(round, who.player) : { all: 0, ready: [], slow: [] };
        // It waits for a slow maker of devices three times, and then it goes on without it.
        if (slow.length && (wave[3] ?? 0) < AGAIN.length) {
          wave[1] = Math.min(...slow);
          wave[3] = (wave[3] ?? 0) + 1;
          stopped = true;
          break;
        }
        if (round.taken && round.taken + costOf(round, ready) > most) {
          stopped = true;
          break;
        }
        looked++;
        wave[2] = who.player;
        failed += all - ready.length;
        if (ready.length) addJob(round, { player: who.player, kind: "news", key: String(news.id), template: null, line: null, values_json: null, about: null, due: now, ends, tries: 0 }, "news", who.handle, ready.slice(0, most), { ...newsContent(news), language: who.language });
      }
      if (stopped) {
        if (wave[1] <= now) break; // This round is full.
      } else if (players.length < page) waves = waves.slice(1);
    }
    if (failed) {
      tally.add("news", "failed", failed);
      store.all("UPDATE news SET failed = failed + ? WHERE id = ?", failed, news.id);
    }
    setWaves(store, news.id, waves);
  }
  return looked;
}

/** Takes what goes out in this round from the tables. Call it only inside `store.change`. */
export function planRound(store: Store, keys: PushKey[], most: number, now: number) {
  const round: Round = { store, keys, rests: restsOf(store), now, most, taken: 0, google: new Set(), jobs: [], tally: new Tally() };
  let moved = 0;
  // What somebody waits for goes first. The index serves this order.
  const due = (which: string) => store.all<{ player: number }>(`SELECT player FROM push ${which} due <= ? ORDER BY due LIMIT ?`, now, LOOKED).map(({ player }) => player);
  const usual = hasShare(store, "messages", store.now(), USUAL_MESSAGES); // The rest of the part of the day is for what somebody waits for: pushDue.
  const players = new Set([...due("INDEXED BY push_awaited WHERE values_json ->> '$.awaited' = 1 AND"), ...(usual ? due("WHERE") : [])]);
  for (const player of players) {
    if (round.taken >= most || !planPlayer(round, player, usual)) break;
    moved++;
  }
  if (usual && round.taken < most && (round.rests.news ?? 0) <= now) moved += planNews(round);
  round.tally.write(store);
  return { jobs: round.jobs, moved };
}

/** Writes down what became of a round. Gives the keys that Apple or Google refused and we have not told about today, and the makers that do not answer. */
export function settleRound(store: Store, jobs: Job[], said: Said[], ms: number, room: Room | null, now: number) {
  const tally = new Tally();
  const rests = restsOf(store);
  const day = dateOf(now);
  const wrong = new Map<string, string>();
  const down: { channel: string; reason: string }[] = [];
  const hosts = new Map<string, Said[]>();
  let at = 0;
  for (const { row, kind, handle, news, calls } of jobs) {
    const answers = calls.map(({ device, key }) => {
      const answer = said[at++]!;
      if (answer.is === "gone" || answer.is === "refused") store.all("DELETE FROM receiver WHERE player = ? AND id = ?", device.player, device.id);
      if (answer.is === "key") {
        const until = now + (answer.after ?? HOUR);
        const known = rests.key[key.id];
        if (answer.after === undefined && known?.day !== day) wrong.set(key.id, answer.reason);
        rests.key[key.id] = { until, day: answer.after === undefined ? day : (known?.day ?? ""), ...(answer.after !== undefined && { slow: true }) };
      }
      if (answer.status || answer.is === "wait") hosts.set(hostOf(device), [...(hosts.get(hostOf(device)) ?? []), answer]);
      return { ...answer, key };
    });
    const sent = answers.filter(({ is }) => is === "sent").length;
    const later = answers.filter(({ is, after }) => is === "wait" || is === "unsent" || (is === "key" && (news === undefined || after !== undefined)));
    let failed = answers.filter(({ is, after }) => is === "failed" || is === "refused" || (is === "key" && news !== undefined && after === undefined)).length;
    // Again only when no device of theirs rang, or the others would ring twice.
    if (!sent && later.length) {
      const asked = later.some(({ is }) => is === "wait");
      const tries = row.tries + Number(asked);
      const due = now + Math.min(...later.map(({ is, after, key }) => (is === "wait" ? (after ?? AGAIN[Math.min(row.tries, 2)]!) : is === "key" ? rests.key[key.id]!.until - now : 0)));
      if (tries <= AGAIN.length && due < row.ends) waitAgain(store, { ...row, due, tries: Math.max(1, tries) }, handle);
      else failed += later.length;
    } else failed += later.length;
    if (sent) tally.add(kind, "sent", sent);
    if (failed) tally.add(kind, "failed", failed);
    if (news !== undefined && sent + failed) store.all("UPDATE news SET sent = sent + ?, failed = failed + ? WHERE id = ?", sent, failed, news);
  }
  for (const [host, all] of hosts) {
    if (all.length < 4) continue;
    const waits = all.filter(({ is }) => is === "wait");
    if (Math.max(waits.length, all.filter(({ ms }) => ms > 2000).length) * 2 < all.length) {
      delete rests.host[host];
      continue;
    }
    const times = rests.host[host]?.times ?? 0;
    rests.host[host] = { until: now + Math.max(AGAIN[Math.min(times, 2)]!, ...waits.map(({ after }) => after ?? 0)), times: times + 1 };
    // A browser's address can name a server that never was. So one that only stays silent is no news, unless its name is one that we know.
    if (times + 1 === AGAIN.length && (all.some(({ status }) => status) || KNOWN.includes(host))) down.push({ channel: makerOf(host), reason: waits[0]?.reason ?? "slow" });
  }
  tally.add(jobs[0]!.news === undefined ? jobs[0]!.row.kind : "news", "ms", ms);
  tally.write(store);
  store.awake(ms);
  // Long rests that are over say nothing any more, but for the day of a key.
  for (const [host, { until }] of Object.entries(rests.host)) if (until < now - DAY) delete rests.host[host];
  for (const [key, { until }] of Object.entries(rests.key)) if (until < now - DAY) delete rests.key[key];
  const { free, paid, per } = PRODUCTS.busy;
  const a_day = room?.plan === "paid" ? paid / (per.paid === "month" ? 30 : 1) : free;
  const ran = store.all<{ ms: number }>("SELECT ifnull(sum(ms), 0) AS ms FROM pushed WHERE day = ?", day)[0]!.ms;
  if ((ran / 1000) * 0.128 >= (a_day * NEWS_SHARE) / 100) rests.news = midnightAfter(now); // 0.128 GB, as Cloudflare bills it.
  setRests(store, rests);
  return { wrong, down };
}
/** A key works again: what waited for the end of its rest goes now. The rest of a very long list keeps its moment. */
export function wakeKey(store: Store, id: string, now: number) {
  const rests = restsOf(store);
  const rest = rests.key[id];
  if (!rest) return;
  delete rests.key[id];
  setRests(store, rests);
  store.all("UPDATE push SET due = ?1 WHERE due = ?2 AND (player, kind, key) IN (SELECT player, kind, key FROM push WHERE due = ?2 AND due > ?1 LIMIT ?3)", now, rest.until, PIECE);
}
/** Puts back what got no answer. Not when the player left, said no, or lost the line meanwhile, and not over a newer one. */
function waitAgain(store: Store, row: Waiting, handle: string) {
  store.all(
    `INSERT INTO push (${WAITING}) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM player JOIN told ON told.player = number WHERE number = ?1 AND handle = ?11 AND restricted IS NULL AND push = 1
       AND (?5 IS NULL OR EXISTS (SELECT 1 FROM inbox WHERE player = ?1 AND id = ?5)) AND (?7 IS NULL OR EXISTS (SELECT 1 FROM player AS other WHERE other.number = ?7)) ON CONFLICT DO NOTHING`,
    row.player, row.kind, row.key, row.template, row.line, row.values_json, row.about, row.due, row.ends, row.tries, handle,
  );
}

/** Nothing rings any more for a player whom the developer only keeps. What stands in the inbox stays. */
export const dropPush = (store: Store, player: number) => void store.all("DELETE FROM push WHERE player = ?", player);
/** Their devices hear nothing any more, because somebody else may hold one. A new sign-in brings its own. */
export function dropDevices(store: Store, player: number) {
  store.all("DELETE FROM receiver WHERE player = ?", player);
  dropPush(store, player);
}

/* ---- The life of the data. ---- */

const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** The reminders of a streak that could never ring, because the quiet hours last until its day is over: what to do, by the streak and the text. */
function neverRings({ parts, templates, streaks }: Rules) {
  const quiet = parts.messages?.push?.quiet;
  const found = new Map<string, { template: string; streak: string; message: string }>();
  for (const one of quiet ? (templates as Template[]) : []) {
    if (one.off || one.on !== "streak.ends" || !one.to?.includes("push")) continue;
    for (const { key, off, day_starts, warn_before } of streaks) {
      if (off || !warn_before || (one.of && one.of !== key)) continue;
      const minute = (((day_starts - warn_before) % 1440) + 1440) % 1440;
      // It goes out in steps of 5 minutes, so one that comes right before the quiet hours falls into them.
      const inside = isQuietAt(quiet!, minute) || isQuietAt(quiet!, (minute + 4) % 1440);
      if (!inside || (minutesOf(quiet!.to) - minute + 1440) % 1440 < warn_before) continue;
      const least = ((day_starts - minutesOf(quiet!.from) + 1440) % 1440) + 5;
      found.set(`${one.key} ${key} ${warn_before}`, { template: one.key, streak: key, message: `The day of the streak \`${key}\` ends at ${clockOf(day_starts % 1440)}, and quiet hours begin at ${quiet!.from}, so this text could never ring. Set \`warn_before\` to ${least} or more, or begin the quiet hours later.` });
    }
  }
  return found;
}

/** What a save of the setting says in words. */
export const pushInWords = (push: PushSetting | null | undefined, templates: Template[]) => {
  if (!push) return "Nothing rings on a device.";
  const ring = templates.filter(({ off, to }) => !off && to?.includes("push")).length;
  return [
    `Messages can ring on the devices of players who said yes, ${push.a_day === 1 ? "once" : `${push.a_day} times`} a day at most, and ${push.awaited_a_day === 1 ? "once" : `${push.awaited_a_day} times`} for what somebody waits for.`,
    `The app can send ${push.news_a_day === 1 ? "1 news" : `${push.news_a_day} news`} a day by push.`,
    push.quiet ? `Nothing rings from ${push.quiet.from} to ${push.quiet.to} on the player's own clock.` : "There are no quiet hours, so a push can come at night.",
    ring ? `${ring === 1 ? "1 text rings" : `${ring} texts ring`}.` : "No text rings yet: it needs `to` with `push`.",
    push.web ? "Browsers can ring too." : "Browsers don't ring.",
  ].join(" ");
};

type AwayAt = { day: string; zone: string; player: number; done?: true };
const AWAY_PLAYERS = 5000;
/** Tells who has been away for just so many days. Each of them has that day once, so nobody hears it twice. True when more is left. */
function tellAway(store: Store, now: number) {
  const texts = pushOf(store) ? templatesOf(store).filter(({ on, off }) => on === "come_back" && !off) : [];
  if (!texts.length) return false;
  const day = dateOf(now);
  const kept = store.kv.get<AwayAt>(AWAY);
  const from = kept?.day === day ? kept : { zone: "", player: 0 };
  if ("done" in from && from.done) return false;
  const rows = store.all<{ zone: string; player: number; last_day: string | null }>(
    "SELECT zone, told.player AS player, last_day FROM told CROSS JOIN player ON number = told.player WHERE news = 1 AND (zone, told.player) > (?, ?) ORDER BY zone, told.player LIMIT ?",
    from.zone, from.player, AWAY_PLAYERS,
  );
  for (const { player, last_day } of rows) {
    const text = texts.find(({ after_days }) => last_day === dateOf(now - (after_days ?? USUAL.after_days) * DAY));
    if (text) tell(store, { player, kind: "come_back", of: text.key, key: "come_back", data: null, ends: now + 2 * DAY, loud: true }, now);
  }
  const last = rows.at(-1);
  const more = rows.length === AWAY_PLAYERS;
  store.kv.put<AwayAt>(AWAY, { day, zone: last?.zone ?? "", player: last?.player ?? 0, ...(!more && { done: true }) });
  return more;
}

/** Zone and language are there for push only. The yes stays, and the next device brings both back. Says how many players it looked at. */
function forgetZones(store: Store, since: number) {
  const from = store.kv.get<number>(FORGOT) ?? 0;
  const players = store.all<{ player: number }>("SELECT player FROM told WHERE player > ? ORDER BY player LIMIT ?", from, PIECE);
  const last = players.at(-1)?.player ?? from;
  store.all(
    "UPDATE told SET language = NULL, zone = 'UTC' WHERE player > ? AND player <= ? AND (language IS NOT NULL OR zone <> 'UTC') AND NOT EXISTS (SELECT 1 FROM receiver WHERE receiver.player = told.player AND seen >= ?)",
    from, last, since,
  );
  if (players.length === PIECE) store.kv.put(FORGOT, last);
  else for (const name of [SINCE, FORGOT]) store.kv.delete(name);
  return players.length;
}

export const pushLife: PartLife = {
  check(store, sent, after) {
    const [was, will] = [pushOf(store), after.parts.messages?.push ?? null];
    if (sent.messages || sent.streaks) {
      const before = neverRings(rulesOf(store));
      for (const [name, { template, streak, message }] of neverRings(after as Rules)) if (!before.has(name)) return { ...bad(sent.streaks && !sent.messages ? "streaks.warn_before" : "messages.templates.on", message), template, streak } as Refused;
    }
    if (!was || will) return null;
    return { writes: [() => (stopWaves(store), store.kv.put(SINCE, Date.now()), store.kv.delete(FORGOT))] };
  },
  // The devices of a player with their addresses, for the player alone.
  copy(store, player) {
    const devices = devicesOf(store, player).map(({ id, channel, app, address, seen }) => ({ id, channel, app, address, seen: iso(seen) }));
    return devices.length ? { push_devices: devices } : {};
  },
  clean: tellAway,
  /** After push was turned off, what is left goes piece by piece, also when it was turned on again meanwhile. */
  due: (store, now) => (store.extras && store.kv.get(SINCE) !== undefined ? now : null),
  work(store) {
    const since = store.extras ? store.kv.get<number>(SINCE) : undefined;
    if (since === undefined) return 0;
    return store.change(store.now(), () => {
      const lines = store.all("DELETE FROM push WHERE (player, kind, key) IN (SELECT player, kind, key FROM push WHERE NOT EXISTS (SELECT 1 FROM receiver WHERE receiver.player = push.player AND seen >= ?) LIMIT ?) RETURNING 1", since, PIECE).length;
      const devices = lines < PIECE ? store.all("DELETE FROM receiver WHERE id IN (SELECT id FROM receiver WHERE seen < ? LIMIT ?) RETURNING 1", since, PIECE).length : PIECE;
      const zones = devices < PIECE ? forgetZones(store, since) : 0;
      return lines + devices + zones + 1;
    }, "messages");
  },
  remove(store, player) {
    dropDevices(store, player);
    store.all("DELETE FROM push WHERE about = ?", player);
  },
  // After the inbox, which joined the answers of both.
  merge(store, guest, stays) {
    store.all("DELETE FROM push WHERE kind = 'invite' AND (about = ?1 OR player = ?1)", guest);
    store.all("DELETE FROM push WHERE about = ? AND line IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inbox WHERE inbox.player = push.player AND inbox.id = push.line)", guest);
    // Where the player who stays waits to ring with the same key, that one stands, and the other goes with the guest.
    store.all("UPDATE OR IGNORE push SET about = ?1, key = iif(key = ?3, ?4, key) WHERE about = ?2 AND player <> ?1", stays, guest, friendKey(guest), friendKey(stays));
    if (store.all("SELECT 1 FROM told WHERE player = ? AND push = 0", stays).length) {
      store.all("DELETE FROM receiver WHERE player IN (?, ?)", guest, stays);
      store.all("DELETE FROM push WHERE player = ?", stays);
      return;
    }
    store.all("UPDATE receiver SET player = ? WHERE player = ?", stays, guest);
    store.all("DELETE FROM receiver WHERE player = ?1 AND id IN (SELECT id FROM receiver WHERE player = ?1 ORDER BY seen DESC, id LIMIT -1 OFFSET ?2)", stays, MOST_DEVICES);
    // Only with its line, which can have another number now, or did not come along.
    store.all(
      `UPDATE OR IGNORE push SET player = ?1 WHERE player = ?2 AND ifnull(about, 0) <> ?1
         AND (line IS NULL OR EXISTS (SELECT 1 FROM inbox WHERE inbox.player = ?1 AND inbox.id = push.line AND ifnull(inbox.key, inbox.id) = push.key))`,
      stays,
      guest,
    );
  },
};
