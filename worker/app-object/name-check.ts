import { REFUSED_NAME_DAYS } from "../end-dates";
import type { NoVerdict } from "../clef";
import { type OwnWords, type Verdict, ownAfter } from "../clef-words";
import { HOUR, MINUTE } from "./day";
import { DAY, type Store, dateOf } from "./store";
import { NO_NAME, isChecked, isDoubted, refuseText, showName, takeRefused } from "./player";
import { putTeamName } from "./team";

/**
 * The AI check of names. What is here is pure: which names are looked at next, and what each answer does. The model is asked in worker/clef.ts, and the alarm of the object brings the two together.
 * A name that waits is not public, also while the model does not answer. Only with "unseen" on it shows then, and is looked at later. All times are by our clock.
 */

export const AT_ONCE = 6;
const UNSEEN = 50; // So many names show in one change without a look.
/** So many names of one player are looked at in a day. A later one waits until midnight UTC. */
export const LOOKS_A_DAY = 5;
/** So many rounds in a row without any answer mean that there is no model. Fewer can be one slow answer, and stop nobody. */
export const FAILS = 3;
/** At how many percent of the day's neurons the check stops, by who set the name: the server, a player, a guest. So guests can hold back each other, and nobody else. */
export const SHARES = [90, 70, 50] as const;
type Who = 0 | 1 | 2;

/**
 * What the object remembers from one round to the next, as moments. When it sleeps it forgets them, and one try finds out again. `full`: by who set the name.
 * `failed`: how many rounds of names in a row got no answer. That one is stored, or an object that sleeps between two tries would start again with full rounds.
 */
export type Pauses = { full: [number, number, number]; broken: number; stopped: number; failed: number };
export const noPauses = (): Pauses => ({ full: [0, 0, 0], broken: 0, stopped: 0, failed: 0 });

/** One name to look at. */
export type Look = { team: 0 | 1; number: number; state: "waiting" | "shown"; name_key: string; name: string; who: Who; country: string | null; ends: number; due: number };
/** `again`: it waits although our own list refuses a word in it. The model then has to be sure that it is fine. */
export type Taken = Look & { again: boolean };
const LOOK = "team, number, state, name_key, name, who, country, ends, due";
const GROUPS = (["waiting", "shown"] as const).flatMap((state) => ([0, 1, 2] as const).map((who) => ({ state, who })));

/** What the look at all names passes over: a name that a person kept or allowed, and one that is on the list as ordinary where its player is. Without the country, which is gone, the model would refuse it. */
const SWEPT = "name IS NOT NULL AND name_reported NOT IN (-1, 2)";

const midnight = (now: number) => (Math.floor(now / DAY) + 1) * DAY;
/** With "unseen" on: whether a name that waits shows without a look. A name of a player does that only when there is no model, or a stranger could use up the day first and then put bad names on the boards. */
const passes = ({ full, broken }: Pauses, who: Who, now: number) => broken > now || (who === 0 && full[0] > now);
const sweepOf = (store: Store) => store.all<{ checked_player: number | null; checked_team: number | null; check_names: number; check_unseen: number; check_failed: number }>("SELECT checked_player, checked_team, check_names, check_unseen, check_failed FROM meta")[0]!;
export const failedOf = (store: Store) => sweepOf(store).check_failed;
export const saveFailed = (store: Store, failed: number) => void store.all("UPDATE meta SET check_failed = ?1 WHERE check_failed <> ?1", failed);

/** Of `name_check`: not the name of a player whom the developer only keeps. It stays as it is and goes to no model until that ends: hidden.ts. */
const OPEN = "due IS NOT NULL AND NOT EXISTS (SELECT 1 FROM player p WHERE team = 0 AND p.number = name_check.number AND restricted IS NOT NULL)";

/** When the first name is due, or null. Always null while the check is off, so nothing then asks a model. */
export function firstName(store: Store, pauses: Pauses, now: number) {
  const { checked_player, checked_team, check_names, check_unseen } = sweepOf(store);
  if (!check_names) return null;
  const times: number[] = [];
  if (store.all("SELECT 1 FROM name_check WHERE due IS NOT NULL LIMIT 1").length)
    for (const { state, who } of GROUPS) {
      const [row] = store.all<{ due: number }>(`SELECT due FROM name_check WHERE ${OPEN} AND state = ? AND who = ? ORDER BY due LIMIT 1`, state, who);
      if (row) times.push(state === "waiting" && check_unseen && passes(pauses, who, now) ? row.due : Math.max(row.due, pauses.full[who], pauses.broken));
    }
  if (checked_player !== null || checked_team !== null) times.push(Math.max(now, pauses.full[2], pauses.broken));
  return times.length ? Math.max(Math.min(...times), pauses.stopped) : null;
}

/* ---- One round: some names show without a look, some are taken to be looked at, and then the answers are written. Call each inside `store.change`. ---- */

const drop = (store: Store, { team, number, state, name_key }: Look) => store.all("DELETE FROM name_check WHERE team = ? AND number = ? AND state = ? AND name_key = ?", team, number, state, name_key);
const show = (store: Store, { team, number, name, who }: Look) => (team ? putTeamName(store, number, name) : showName(store, number, name, who > 0));
/** No model looked, so our own list decides: what it says no to is refused, and all else shows. Says whether it shows. */
function showAlone(store: Store, look: Look) {
  if (isDoubted(store, look.name)) return refuseText(store, look.team, look.number, look.name), false;
  show(store, look);
  return true;
}
/** The developer allowed exactly this name after it was sent, so no model reads it and no answer counts. */
const isAllowed = (store: Store, name: string) => !isChecked(store, name) && !isDoubted(store, name);
/** The same, and a name that shows stays in the row of what is to be looked at. Its end stays that of the day when it was sent: the notice says how long we keep the country. */
function showUnseen(store: Store, look: Look, due: number) {
  if (!showAlone(store, look)) return;
  store.all("INSERT INTO name_check (team, number, state, name_key, name, who, due, ends, country) VALUES (?, ?, 'shown', ?, ?, ?, ?, ?, ?)", look.team, look.number, look.name_key, look.name, look.who, due, look.ends, look.country);
}

/** Only with "unseen" on. Says how many showed, or were refused by our own list. */
export function letPass(store: Store, pauses: Pauses, now: number) {
  if (!sweepOf(store).check_unseen) return 0;
  let left = UNSEEN;
  for (const who of [0, 1, 2] as const) {
    if (left < 1 || !passes(pauses, who, now)) continue;
    const rows = store.all<Look>(`SELECT ${LOOK} FROM name_check WHERE ${OPEN} AND state = 'waiting' AND who = ? AND due <= ? ORDER BY due LIMIT ?`, who, now, left);
    for (const row of rows) showUnseen(store, row, pauses.broken > now ? pauses.broken : midnight(now));
    left -= rows.length;
  }
  return UNSEEN - left;
}

/** Puts the next of the names that are here in the row, for the developer who asked for it. They have the share of guests, so that no new name waits longer for them than it must. */
function sweep(store: Store, now: number) {
  const { checked_player, checked_team } = sweepOf(store);
  const [table, column, from] = checked_player !== null ? (["player", "checked_player", checked_player] as const) : (["team", "checked_team", checked_team] as const);
  if (from === null || store.all(`SELECT 1 FROM name_check WHERE ${OPEN} AND state = 'shown' AND who = 2 AND due <= ? LIMIT 1`, now).length) return 0;
  const rows = store.all<{ number: number; name: string; name_key: string }>(`SELECT number, name, name_key FROM ${table} WHERE number > ? AND ${SWEPT} ORDER BY number LIMIT ?`, from, AT_ONCE);
  for (const { number, name, name_key } of rows)
    if (isChecked(store, name))
      store.all("INSERT OR IGNORE INTO name_check (team, number, state, name_key, name, who, due, ends) VALUES (?, ?, 'shown', ?, ?, 2, ?, ?)", Number(table === "team"), number, name_key, name, now, now + REFUSED_NAME_DAYS * DAY);
  store.all(`UPDATE meta SET ${column} = ?`, rows.length < AT_ONCE ? null : rows.at(-1)!.number);
  return Math.max(1, rows.length);
}

/**
 * Takes the names for this round and moves them an hour ahead, so a stop in the middle means one more try and never a call that nobody counted. `did`: whether anything moved.
 * A turn for each of the three, so that a server that sends many names does not hold back a player.
 * After a pause one name tries whether the model is back, and not a whole round.
 */
export function takeLooks(store: Store, pauses: Pauses, now: number): { looks: Taken[]; did: boolean } {
  if (pauses.broken > now) return { looks: [], did: false };
  let did = pauses.full[2] <= now && sweep(store, now) > 0;
  const today = dateOf(now);
  const most = pauses.failed < FAILS ? AT_ONCE : 1;
  const rows = GROUPS.filter(({ who }) => pauses.full[who] <= now)
    .flatMap(({ state, who }) => store.all<Look>(`SELECT ${LOOK} FROM name_check WHERE ${OPEN} AND state = ? AND who = ? AND due <= ? ORDER BY due LIMIT ?`, state, who, now, AT_ONCE).map((look, turn) => ({ look, turn })))
    .sort((a, b) => (most === 1 ? a.look.due - b.look.due : a.turn - b.turn)); // One at a time goes by who waits longest, so no name without an answer holds back the others.
  const looks: Taken[] = [];
  for (const { look } of rows) {
    if (looks.length === most) break;
    if (isAllowed(store, look.name)) {
      (look.state === "waiting" ? show : drop)(store, look);
      did = true;
      continue;
    }
    const used = !look.team && store.all("SELECT 1 FROM player WHERE number = ? AND name_day = ? AND name_looks >= ?", look.number, today, LOOKS_A_DAY).length > 0;
    store.all("UPDATE name_check SET due = ? WHERE team = ? AND number = ? AND state = ? AND name_key = ?", used ? midnight(now) : now + HOUR, look.team, look.number, look.state, look.name_key);
    did = true;
    if (!used) looks.push({ ...look, again: look.state === "waiting" && isDoubted(store, look.name) });
  }
  return { looks, did };
}

/** What an answer does. It counts only for the text that was asked: a newer name, a deletion or a stop has taken the row away. `atHome`: it may be an ordinary name where the player is. */
export function settleLook(store: Store, look: Look, said: Verdict | NoVerdict, now: number, atHome = false) {
  const { team, number, state, name_key, name, who } = look;
  const table = team ? "team" : "player";
  const today = dateOf(now);
  // The developer began to only keep this player while the model was asked. The name is looked at again when that ends.
  if (!team && store.all("SELECT 1 FROM player WHERE number = ? AND restricted IS NOT NULL", number).length) return;
  if (!team && ["ok", "unsure", "refuse", "odd"].includes(said))
    store.all("UPDATE player SET name_looks = iif(name_day IS ?1, name_looks, 0) + 1, name_tries = iif(name_day IS ?1, name_tries, 0), name_day = ?1 WHERE number = ?2", today, number);
  const [row] = store.all<{ country: string | null }>("SELECT country FROM name_check WHERE team = ? AND number = ? AND state = ? AND name_key = ? AND name = ?", team, number, state, name_key, name);
  if (!row) return;
  // Without an answer, again after as long as it has waited: a minute at least and an hour at most. `ends` says when it was sent, and never moves.
  const again = now + Math.min(HOUR, Math.max(MINUTE, now - (look.ends - REFUSED_NAME_DAYS * DAY)));

  if (said === "ok" || said === "unsure" || (said === "refuse" && isAllowed(store, name))) {
    if (state === "waiting") show(store, look);
    else drop(store, look);
    // On the list of names to look at, where those that a visitor reported are. It stays public.
    if (said === "unsure") store.all(`UPDATE ${table} SET name_reported = ? WHERE number = ? AND name = ? AND name_reported = 0`, atHome ? 2 : 1, number, name);
  } else if (said === "refuse") {
    // A name that waited goes, and another one that shows stays. The same name leaves the boards, also in another spelling, as when the developer refuses it.
    if (refuseText(store, team, number, name) === null) return void drop(store, look);
    // A person kept the one that shows, and has the last word.
    if (store.all(`SELECT 1 FROM ${table} WHERE number = ? AND name_key = ? AND name_reported = -1`, number, name_key).length) return;
    if (team) store.all(`UPDATE team SET ${NO_NAME} WHERE number = ? AND name_key = ?`, number, name_key);
    else takeRefused(store, number, name_key);
  } else if (state === "waiting" && sweepOf(store).check_unseen && (said === "broken" || said === "odd" || (who === 0 && !(said === "busy" && isDoubted(store, name))))) showUnseen(store, { ...look, country: row.country }, said === "full" || said === "spent" ? midnight(now) : said === "broken" ? again : now + HOUR);
  else if (state === "waiting" && said === "broken") store.all("UPDATE name_check SET due = ? WHERE team = ? AND number = ? AND state = ? AND name_key = ?", again, team, number, state, name_key);
  else if (said === "busy" || (state === "shown" && (said === "full" || said === "spent")))
    store.all("UPDATE name_check SET due = ? WHERE team = ? AND number = ? AND state = ? AND name_key = ?", said === "busy" ? now + MINUTE : midnight(now), team, number, state, name_key);
}

/**
 * What a round says about the next ones. For messages and titles, a round in which all fail means that there is no model, and the next try is in an hour.
 * With `names` one slow answer stops nobody: a pause comes from the third such round in a row, and is 1, 2, 4 and up to 60 minutes. Any answer ends the count. A round that asked nothing, or was only full, spent or busy, says nothing about the model.
 */
export function pausesAfter(pauses: Pauses, said: { who: Who; said: Verdict | NoVerdict }[], now: number, names = false): Pauses {
  const full = [...pauses.full] as Pauses["full"];
  const stop = (from: number, until: number) => ([0, 1, 2] as const).forEach((who) => who >= from && (full[who] = Math.max(full[who], until)));
  for (const { who, said: one } of said) {
    if (one === "full") stop(who, (Math.floor(now / HOUR) + 1) * HOUR); // More opens with the next hour.
    if (one === "spent") stop(0, midnight(now));
    if (one === "busy") stop(0, now + MINUTE);
  }
  if (!names) return { ...pauses, full, broken: said.length && said.every(({ said: one }) => one === "broken") ? now + HOUR : pauses.broken };
  if (said.some(({ said: one }) => ["ok", "unsure", "refuse", "odd"].includes(one))) return { ...pauses, full, broken: 0, failed: 0 };
  if (!said.some(({ said: one }) => one === "broken")) return { ...pauses, full };
  const failed = pauses.failed + 1;
  return { ...pauses, full, failed, broken: failed < FAILS ? 0 : now + Math.min(HOUR, MINUTE * 2 ** (failed - FAILS)) };
}

/* ---- The switch, and the names that were here before it ---- */

/** Which AI checks are on. `feedback`: the mark on messages. `calls`: what the developer's server sends to be checked. `country`: names also from the player's country. `unseen` is no check: a name may show before the model looked at it, when the model cannot answer. Both only while `names` is on. */
export function checksOf(store: Store) {
  type Checks = { names: number; feedback: number; calls: number; country: number; unseen: number };
  const [row] = store.all<Checks>("SELECT check_names AS names, check_feedback AS feedback, check_calls AS calls, check_country AS country, check_unseen AS unseen FROM meta") as [Checks];
  return { names: !!row.names, feedback: !!row.feedback, calls: !!row.calls, country: !!row.country, unseen: !!row.unseen };
}
export const checksNames = (store: Store) => checksOf(store).names;
/** Only those that are on, for a line of a setup or a copy. Undefined when all are off, as before there were any. */
export function checksSent(store: Store) {
  const on = Object.entries(checksOf(store)).filter(([, is]) => is);
  return on.length ? (Object.fromEntries(on) as { names?: true; feedback?: true; calls?: true; country?: true; unseen?: true }) : undefined;
}

/** What the developer changed in the wording of the checks. It does not matter whether they are on. */
export const ownWording = (store: Store) => ownAfter(JSON.parse(store.all<{ own: string | null }>("SELECT check_config AS own FROM meta")[0]!.own ?? "{}") as OwnWords);
export const saveWording = (store: Store, own: OwnWords) => void store.all("UPDATE meta SET check_config = ?1 WHERE check_config IS NOT ?1", Object.keys(own).length ? JSON.stringify(own) : null);

/** Nothing asks for a country any more, so none stays. */
export const forgetCountries = (store: Store) => void store.all("UPDATE name_check SET country = NULL WHERE country IS NOT NULL");

/** The check goes off: what waits shows, because our own rules passed it, and what they did not pass is refused. What was refused stays refused, and what belongs to a player whom the developer only keeps goes on waiting: `goOn`. shortcut: all of them in one change, in parts when an app has over 10,000 that wait. */
export function endChecks(store: Store) {
  for (const look of store.all<Look>(`SELECT ${LOOK} FROM name_check WHERE state = 'waiting' AND ${OPEN}`)) showAlone(store, look);
  store.all("DELETE FROM name_check WHERE state = 'shown'");
  store.all("UPDATE meta SET checked_player = NULL, checked_team = NULL WHERE checked_player IS NOT NULL OR checked_team IS NOT NULL");
}

/** The developer no longer only keeps this player. A name that waited is due again, or shows when the check went off meanwhile. */
export function goOn(store: Store, player: number) {
  if (checksNames(store)) return;
  for (const look of store.all<Look>(`SELECT ${LOOK} FROM name_check WHERE team = 0 AND number = ? AND state = 'waiting'`, player)) showAlone(store, look);
}

/** Starts over with the first name. The alarm does the rest, some at a time and inside the limits. */
export const startSweep = (store: Store) => void store.all("UPDATE meta SET checked_player = 0, checked_team = 0");

/** How far it is. `waiting`: names that are not public yet. `left`: names that show and are still to be looked at. */
export function checkState(store: Store) {
  const { checked_player, checked_team } = sweepOf(store);
  const count = (from: string, ...values: number[]) => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...values)[0]!.n;
  const after = (table: "player" | "team", from: number | null) => (from === null ? 0 : count(`${table} WHERE number > ? AND ${SWEPT}`, from));
  return {
    running: checked_player !== null || checked_team !== null,
    waiting: count("name_check WHERE state = 'waiting'"),
    left: count("name_check WHERE state = 'shown'") + after("player", checked_player) + after("team", checked_team),
  };
}
