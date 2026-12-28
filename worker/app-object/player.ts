import { randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import { ADJECTIVES, BIRDS, birdName } from "../bird-name";
import { countryOf } from "../countries";
import { REFUSED_NAME_DAYS } from "../end-dates";
import { type NameCharacters, type NameWhy, checkName, formOf, ownWord, sameName } from "../player-name";
import { NAME_DEFAULTS } from "../numbers";
import type { NameDecision, NameSettings } from "../schemas";
import { weekOf } from "./day";
import { gameCall } from "./made";
import { overBudget } from "./score";
import { DAY, type Small, type Store, dateOf, iso } from "./store";
import { reportedTeams } from "./team";
import type { Room } from "../guard";

/** What every id of a player who signed in with Google or Apple starts with. Only a checked token makes such a player: signed-in.ts. */
export const SIGNED_IN = "pl_";
/** The start of the id of a guest that a game made. They keep it when they sign in later. */
export const MADE = "open-";

/** Whether the developer only keeps this player: `restrictPlayer` in hidden.ts. */
export const isRestricted = (store: Store, id: string) => store.all("SELECT 1 FROM player WHERE external_id = ? AND restricted IS NOT NULL", id).length > 0;
/** Why `playerFor` gave nobody. */
export const whyNone = (store: Store, id: string) =>
  isRestricted(store, id) ? ("player_restricted" as const) : id.startsWith(SIGNED_IN) && !store.all("SELECT 1 FROM player WHERE external_id = ?", id).length ? ("not_signed_in" as const) : ("deleted" as const);

/** Whether this player was deleted after `at`. */
export const isGone = (store: Store, id: string, at: number) => store.all("SELECT 1 FROM deleted WHERE hash = ? AND at >= ?", store.hash(id), at).length > 0;

/**
 * The only place where a player comes to exist, so a deleted one stays deleted.
 * Null for anything that happened before the deletion: a late queue, a look or an import cannot bring a player back.
 * Null also for one whom the developer only keeps: nothing new about them is taken, and what is there stays.
 * Null also for a signed-in player who is not here, unless `signedIn` says that a sign-in or our own copy brings them. So no server makes one up.
 */
export function playerFor(store: Store, id: string, at: number, came?: "guest" | "signed in" | "restored", provider: string | null = null) {
  if (isGone(store, id, at)) return null;
  const [player] = store.all<{ number: number; created: number; restricted: number | null }>("SELECT number, created, restricted FROM player WHERE external_id = ?", id);
  if (player) {
    if (player.restricted !== null && came !== "restored") return null;
    if (at < player.created) store.all("UPDATE player SET created = ? WHERE number = ?", at, player.number);
    return player.number;
  }
  if (id.startsWith(SIGNED_IN) && !came) return null;
  return store.all<{ number: number }>(
    "INSERT INTO player (external_id, handle, created, guest, device, provider) VALUES (?, ?, ?, ?, ?, ?) RETURNING number",
    id,
    randomBytes(9).toString("base64url"),
    at,
    Number(came === "guest"),
    came === "guest" ? 1 : came === "signed in" ? 2 : 0,
    provider,
  )[0]!.number;
}

/** The small public picture of a player. The newest one wins, whatever arrives last. Of two from the same moment, always the same one. */
export function setLook(store: Store, player: number, look: Small, at: number) {
  const json = JSON.stringify(look);
  store.all("UPDATE player SET look_json = ?, look_at = ? WHERE number = ? AND (look_at IS NULL OR look_at < ? OR (look_at = ? AND look_json < ?))", json, at, player, at, at, json);
}

/* ---- Player names. An app shows none until its setup turns them on, and while it is off every name is NULL: no read has to ask. ---- */

export const namesOn = (store: Store) => !!store.all<{ names: number }>("SELECT names FROM meta")[0]!.names;

/** How names work here. It stays while they are off. */
export const nameSettings = (store: Store): NameSettings => ({ ...NAME_DEFAULTS, ...(JSON.parse(store.all<{ names_json: string | null }>("SELECT names_json FROM meta")[0]!.names_json ?? "{}") as Partial<NameSettings>) });
/** Whether everybody shows a number. Read it once for an answer, and not for each line. With `rows` it reads nothing where nobody has a name. */
export const allNumbered = (store: Store, rows?: { name: string | null }[]) => (!rows || rows.some(({ name }) => name !== null)) && nameSettings(store).number === "always";

/** What `named` needs of a row, of a player or of a team. */
export type NameRow = { name: string | null; name_tag: number | null; name_late: number; handle: string };
/** The text to show. The only place that puts a number behind a name. */
const labelOf = ({ name, name_tag, name_late, handle }: NameRow, all: boolean) => (name === null ? birdName(handle) : all || name_late ? `${name}#${name_tag}` : name);
/** What a line says of who it is about: the text to show, and for one with a name also the name and its number. */
export const named = (row: NameRow, all: boolean): { name?: string; tag?: number; label: string } => ({ ...(row.name !== null && { name: row.name, tag: row.name_tag! }), label: labelOf(row, all) });

type Table = "player" | "team";
/** What takes a name away, in both tables, and what ends the reservation of the last one. */
export const NO_NAME = "name = NULL, name_key = NULL, name_tag = NULL, name_late = 0, name_reported = 0";
export const NOT_RESERVED = "name_was = NULL, name_was_tag = NULL, name_was_late = NULL, name_was_until = NULL";

/** The keys of our made-up names. `m` and `rn` have one key, and "Clever Nuthatch" has an r before an n. */
const spelled = (key: string) => key.replaceAll("m", "rn");
const oneOf = (words: string[]) => `(?:${words.map((word) => spelled(sameName(word))).join("|")})`;
const MADE_UP = new RegExp(`^${oneOf(ADJECTIVES)}${oneOf(BIRDS)}[lo2-9]{2}$`);

/**
 * Whether somebody else has this name, or has it reserved. Players and teams are compared apart, and no name of a team is reserved.
 * One of our made-up names counts as taken: it can be what a player without a name shows, and nobody may pass for them.
 */
export const hasName = (store: Store, table: Table, key: string, but: number) =>
  MADE_UP.test(spelled(key)) ||
  isOnlyFor(store, table, key, but) ||
  store.all(`SELECT 1 FROM ${table} WHERE name_key = ? AND number <> ? LIMIT 1`, key, but).length > 0 ||
  (table === "player" && store.all("SELECT 1 FROM player WHERE name_was = ? AND number <> ? AND name_was_until > ? LIMIT 1", key, but, store.now()).length > 0);

/** Whether the developer keeps this name for one player, who is not this one. It holds for teams too, whatever the settings say. */
const isOnlyFor = (store: Store, table: Table, key: string, but: number) =>
  store.all("SELECT 1 FROM name_check WHERE state = 'only' AND name_key = ? AND number <> ? LIMIT 1", key, table === "player" ? but : 0).length > 0;

/** Codes of hate groups. */
const CODES = /88|69|1488|8814|1818/;
const DRAWS = 8;
/** A free number for a name. After some draws that are all used it gets one digit more, so a name is never full, and no query looks for a free one. */
export function drawTag(store: Store, table: Table, key: string) {
  for (let least = 1000; ; least *= 10) {
    for (let drawn = 0; drawn < DRAWS; ) {
      const tag = randomInt(least, least * 10);
      if (CODES.test(String(tag))) continue;
      drawn++;
      if (store.all(`SELECT 1 FROM ${table} WHERE name_key = ? AND name_tag = ?`, key, tag).length) continue;
      if (table === "player" && store.all("SELECT 1 FROM player WHERE name_was = ? AND name_was_tag = ? AND name_was_until > ?", key, tag, store.now()).length) continue;
      return tag;
    }
  }
}

/** Whether somebody else waits for the check of this name. Only the mode `never` asks: else two could get it. */
const isAwaited = (store: Store, table: Table, key: string, but: number) =>
  store.all("SELECT 1 FROM name_check WHERE state = 'waiting' AND name_key = ? AND team = ? AND number <> ? LIMIT 1", key, Number(table === "team"), but).length > 0;

/** Free names near one that is taken. Fewer than 3 only when nearly nothing near it passes our own check, such as for a name in `allow`. */
export function suggest(store: Store, table: Table, name: string, { longest, spaces, characters, refuse, unblock }: Pick<NameSettings, "longest" | "spaces" | "characters" | "refuse" | "unblock">, but: number) {
  const found = new Set<string>();
  for (let tries = 0; found.size < 3 && tries < 60; tries++) {
    const size = 2 + Math.floor(tries / 20); // Two digits, and more when those are used up.
    const digits = String(randomInt(10 ** (size - 1), 10 ** size));
    if (CODES.test(digits) || /14|18/.test(digits)) continue;
    const cut = [...name].slice(0, longest - size).join("").replace(/\p{Nd}+$/u, ""); // The digits never join others, which could make a code.
    const checked = checkName(((cut.match(/\p{Nd}/gu)?.length ?? 0) + size > 5 ? cut.replace(/\p{Nd}/gu, "") : cut).trim() + digits, { longest, spaces, characters, unblock });
    if ("name" in checked && !ownWord(checked.name, refuse) && !hasName(store, table, sameName(checked.name), but) && !isAwaited(store, table, sameName(checked.name), but)) found.add(checked.name);
  }
  return [...found];
}

/* The names that were refused, of a player or with team = 1 of a team. A row for each key, so nothing that comes later takes a refusal away. Their end is by our clock. */

const refusedAt = (store: Store, ends: number) => ends - REFUSED_NAME_DAYS * DAY + store.offset;
/** The newest first. */
export const refusedNames = (store: Store, team: 0 | 1, number: number) =>
  store.all<{ name: string; ends: number }>("SELECT name, ends FROM name_check WHERE team = ? AND number = ? AND state = 'refused' AND ends > ? ORDER BY ends DESC, name_key", team, number, store.now() - store.offset);
export const isRefused = (store: Store, team: 0 | 1, number: number, key: string) =>
  store.all("SELECT 1 FROM name_check WHERE team = ? AND number = ? AND state = 'refused' AND name_key = ? AND ends > ?", team, number, key, store.now() - store.offset).length > 0;
/** The same for an answer to the developer, with the day when each refusal ends. Left out when there is none. */
export function refusedOf(store: Store, team: 0 | 1, number: number) {
  const list = refusedNames(store, team, number).map(({ name, ends }) => ({ name, until: iso(ends)! }));
  return list.length ? { refused_names: list } : {};
}
/** Writes a refusal down, and says the key. Null for a text that can be nobody's name. A name that waited goes with it, and the one before it stays. */
export function refuseText(store: Store, team: 0 | 1, number: number, text: string) {
  const read = checkName(text, { spaces: true, characters: "marks", allow: [text] });
  if ("why" in read) return null;
  const key = sameName(read.name);
  const open = store.all<{ state: string }>("DELETE FROM name_check WHERE team = ? AND number = ? AND state <> 'refused' AND name_key = ? RETURNING state", team, number, key);
  const held = Number(open.some(({ state }) => state === "waiting"));
  // The same again writes nothing, and does not make it longer.
  if (!isRefused(store, team, number, key)) store.all("INSERT OR REPLACE INTO name_check (team, number, state, name_key, name, ends, held) VALUES (?, ?, 'refused', ?, ?, ?, ?)", team, number, key, read.name, store.now() - store.offset + REFUSED_NAME_DAYS * DAY, held);
  return key;
}
/** Takes a refusal back, and says the name and when it was refused. `held`: it never showed, so the name that stands is an older one. Undefined when there is none, or no more. */
export function allowText(store: Store, team: 0 | 1, number: number, text: string) {
  const [row] = store.all<{ name: string; ends: number; held: number }>("DELETE FROM name_check WHERE team = ? AND number = ? AND state = 'refused' AND name_key = ? AND ends > ? RETURNING name, ends, held", team, number, sameName(text), store.now() - store.offset);
  return row && { name: row.name, at: refusedAt(store, row.ends), held: !!row.held };
}

/* When a player may choose another name. We store when the last change was, and never when the next one is: a change of the setting holds at once. */

const NAMES_A_DAY = 20;
/** Who deletes the account and comes back waits so long for the first name, or a name that the developer stopped would be back in a minute. */
const COMEBACK_DAYS = 7;
/**
 * When that wait ends, or 0. It goes by the deleted list, which this app has anyway: its line stays when the player signs in again, with the time when we were told.
 * So who never deleted an account here has no wait, and nothing new is stored. It knows the id only: with another sign-in the same person is a new player.
 */
const comebackEnds = (store: Store, id: string) =>
  id.startsWith(SIGNED_IN) ? (store.all<{ received: number }>("SELECT received FROM deleted WHERE hash = ?", store.hash(id))[0]?.received ?? -Infinity) + COMEBACK_DAYS * DAY : 0;
/** `name_changed`: null when the player never chose a name, 0 with the first one, else when they changed it. `name_free`: one choice without a wait. */
type Chosen = { external_id: string; name_changed: number | null; name_free: number; name_day: string | null; name_tries: number };
/** 0 now, null never, or a time by the app's clock. The names of a day are counted by our clock. `spelling`: only the same name in another way, which has no wait. */
function nextChoice(store: Store, player: Chosen, { change_days: days }: NameSettings, spelling = false) {
  const today = dateOf(store.now() - store.offset);
  const tomorrow = player.name_day === today && player.name_tries >= NAMES_A_DAY ? Date.parse(today) + DAY + store.offset : 0;
  if (spelling || player.name_free) return tomorrow;
  if (player.name_changed === null) {
    const next = Math.max(tomorrow, comebackEnds(store, player.external_id));
    return next > store.now() ? next : 0;
  }
  if (!player.name_changed) return tomorrow;
  if (days === null) return null;
  const next = Math.max(tomorrow, player.name_changed + days * DAY);
  return next > store.now() ? next : 0;
}

type NameRefusal = { reason: "names_off" | "name_stopped" | "bad_name" | "player_name_taken" | "name_too_soon"; why?: NameWhy; characters?: NameCharacters; spaces?: boolean; suggestions?: string[]; next_change_at?: string | null; retry_after?: number };
/** What became of a name that was sent. `check`: it is not public until the AI check looked at it. */
export type NameSaid = { result: "set" | "same" | "kept" | "removed"; check?: "waiting" } | ({ result: "refused" } & NameRefusal);

/**
 * The name in the form that we keep, or why this player may not have it. It only reads, so it can come before the player exists.
 * `chosen`: the player chose it in the game, so the words that the developer refuses and the wait count too. The server may still give such a word to a member of staff.
 * A name that was refused for this player is refused for both, or a server that sends it again would bring it back.
 */
export function readName(store: Store, id: string, sent: string | null, chosen = false): { name: string | null } | NameRefusal {
  if (sent === null) return { name: null }; // To take a name away is always allowed.
  if (!namesOn(store)) return { reason: "names_off" };
  const [player] = store.all<Chosen & { number: number; no_name: number; name: string | null; name_key: string | null; name_looks: number }>("SELECT number, external_id, no_name, name, name_key, name_changed, name_free, name_day, name_tries, name_looks FROM player WHERE external_id = ?", id);
  if (player?.no_name) return { reason: "name_stopped" };
  // The answer was lost, and the same name comes again. Or the player goes back to the name that shows, while the other one waits. It stands, also when the settings allow less now.
  const own = player ? [waitingOf(store, 0, player.number)?.name, player.name].find((name) => name != null && name === formOf(sent)) : undefined;
  if (chosen && own != null) return { name: own };
  const settings = nameSettings(store);
  const read = checkName(sent, settings);
  const name = formOf(sent);
  if ("why" in read && own == null && !(read.again && looksAgain(store, name, player))) return { reason: "bad_name", ...whyBad(read.why, settings) };
  const checked = { name };
  const key = sameName(checked.name);
  if ((chosen && ownWord(checked.name, settings.refuse)) || (player && isRefused(store, 0, player.number, key))) return { reason: "bad_name", why: "word" };
  const next = chosen && player ? nextChoice(store, player, settings, key === player.name_key) : 0;
  if (next !== 0) return { reason: "name_too_soon", next_change_at: iso(next), ...(next !== null && { retry_after: Math.ceil((next - store.now()) / 1000) }) };
  return takenName(store, "player", checked.name, player, settings) ?? checked;
}

/** Why a name cannot be used. With `characters`, also what this app allows, so that a game can say it. */
export const whyBad = (why: NameWhy, { characters, spaces }: NameSettings) => ({ why, ...(why === "characters" && { characters, spaces }) });

/** Somebody else has this name, in the mode `never`, or it is kept for one player. Whoever has it already may write it in another way. */
export function takenName(store: Store, table: Table, name: string, own: { number: number; name_key: string | null } | undefined, settings: NameSettings) {
  const key = sameName(name);
  if (own?.name_key === key) return;
  const but = own?.number ?? 0;
  if (!isOnlyFor(store, table, key, but) && (settings.number !== "never" || !(hasName(store, table, key, but) || isAwaited(store, table, key, but)))) return;
  return { reason: "player_name_taken" as const, suggestions: suggest(store, table, name, settings, own?.number ?? 0) };
}

/* A name that waits is in `name_check` and nowhere else, so no read of a name can show it. What decides about it is in name-check.ts. */

type Waiting = { name: string; name_key: string };
export const waitingOf = (store: Store, team: 0 | 1, number: number) => store.all<Waiting>("SELECT name, name_key FROM name_check WHERE team = ? AND number = ? AND state = 'waiting'", team, number)[0];
/** For the file of the developer: the name that waits and those that were refused. */
export const heldNames = (store: Store, team: 0 | 1, number: number) => {
  const waiting = waitingOf(store, team, number);
  return { ...(waiting && { waiting_name: waiting.name }), ...refusedOf(store, team, number) };
};
export const HELD_NAMES = { waiting_name: z.string().max(200).optional(), refused_names: z.array(z.strictObject({ name: z.string().max(200), until: z.string().max(40) })).optional() };
/** Whether a new name waits for the AI check. The developer's own words in `allow` pass without it. */
export const isChecked = (store: Store, name: string) =>
  !!store.all<{ check_names: number }>("SELECT check_names FROM meta")[0]!.check_names && !nameSettings(store).allow.some((word) => sameName(word) === sameName(name));
/** Of the looks that a player has in a day, so many can go to names that our own list refuses. The others are left for a good name. */
const SECOND_LOOKS = 3;
/** Whether a name that our own list refuses waits for the AI check and is not refused at once. */
const looksAgain = (store: Store, name: string, player?: { name_day: string | null; name_looks: number }) =>
  isChecked(store, name) && !(player && player.name_looks >= SECOND_LOOKS && player.name_day === dateOf(store.now() - store.offset));
/** Whether our own list says no to a name that waits, so that only the AI check can let it show. */
export function isDoubted(store: Store, name: string) {
  const { allow, unblock } = nameSettings(store);
  const read = checkName(name, { spaces: true, characters: "marks", allow, unblock });
  return "why" in read && read.why === "word";
}
/** Every name that is not settled goes, because a newer one came. A name that was refused stays refused, and one that is kept for the player stays kept. */
export function forget(store: Store, team: 0 | 1, number: number, only: "waiting" | null = null) {
  store.all(`DELETE FROM name_check WHERE team = ? AND number = ? AND ${only ? "state = 'waiting'" : "state IN ('waiting', 'shown')"}`, team, number);
  store.all("UPDATE name_check SET held = 0 WHERE team = ? AND number = ? AND state = 'refused' AND held = 1", team, number);
}
/** A name that waits for its check. `ends`: a check that never comes does not keep it for good. `country` is written only while the check asks for it. */
export function hold(store: Store, team: 0 | 1, number: number, name: string, who: 0 | 1 | 2, country: unknown = null) {
  const at = store.all<{ on: number }>('SELECT check_country AS "on" FROM meta')[0]!.on ? countryOf(country) : null;
  const now = store.now() - store.offset;
  forget(store, team, number, "waiting");
  store.all("INSERT INTO name_check (team, number, state, name_key, name, who, due, ends, country) VALUES (?, ?, 'waiting', ?, ?, ?, ?, ?, ?)", team, number, sameName(name), name, who, now, now + REFUSED_NAME_DAYS * DAY, at);
}

type Named = { name: string | null; name_at: number | null; name_key: string | null; name_tag: number | null; name_late: number; name_was: string | null; name_was_tag: number; name_was_late: number; name_was_until: number; device: number; guest: number };
const readNamed = (store: Store, player: number) =>
  store.all<Named>("SELECT name, name_at, name_key, name_tag, name_late, name_was, name_was_tag, name_was_late, name_was_until, device, guest FROM player WHERE number = ?", player)[0]!;
/** One more name of today, by our clock. The day goes for both counts, so a new one starts both. */
const COUNTED = "name_tries = iif(name_day IS ?, name_tries, 0) + 1, name_looks = iif(name_day IS ?, name_looks, 0), name_day = ?";

/**
 * Takes a name that `readName` passed, or takes the name away. The newest wins, whatever arrives last. Another name is not reported any more.
 * `chosen`: by the player, so it counts for the day, and another name counts as a change.
 * `country`: where the player is, only for the AI check.
 * With the AI check on, a new name waits, and what everybody sees stays as it was. `name_at` is then the time of the name that waits, and no answer of the check moves it.
 */
export function setName(store: Store, player: number, name: string | null, at: number, chosen = false, country: unknown = null): NameSaid {
  if (name === null && !namesOn(store)) return { result: "same" }; // There is none to take.
  const old = readNamed(store, player);
  const last = waitingOf(store, 0, player)?.name ?? old.name; // The last one that was sent.
  const same: NameSaid = { result: "same", ...(name !== null && last !== old.name && { check: "waiting" }) };
  // Of two from the same moment: none wins, and of two names always the same one.
  const newer = old.name_at === null || at > old.name_at || (at === old.name_at && (name === null || (last !== null && name > last)));
  if (name !== last && !newer) return { result: "kept" };
  if (!newer || (chosen && name !== null && name === last)) return same;
  if (name !== null && name !== last && name !== old.name && isChecked(store, name)) {
    hold(store, 0, player, name, !chosen ? 0 : old.device === 1 && old.guest ? 2 : 1, country);
    const today = dateOf(store.now() - store.offset);
    store.all(`UPDATE player SET name_at = ?${chosen ? `, ${COUNTED}` : ""} WHERE number = ?`, at, ...(chosen ? [today, today, today] : []), player);
    return { result: "set", check: "waiting" };
  }
  if (name !== null && name === last && last !== old.name) {
    store.all("UPDATE player SET name_at = ? WHERE number = ?", at, player); // Only the time: it still waits.
    return same;
  }
  forget(store, 0, player, name === old.name ? "waiting" : null); // Back to the name that shows: that one is still to be looked at, if it was.
  putName(store, player, old, name, at, chosen);
  return { result: name === last ? "same" : name === null ? "removed" : "set" };
}

/**
 * Writes the public name. A new name gets a new number, so that nobody can keep one and wait for a famous pair. The last name stays reserved with its number, and the way back to it gives both again.
 * Who is first with a name is decided here, once: nobody's name on a board changes because of somebody else.
 * `counts`: whether it is one more name of today. One that waited was counted when it was sent.
 */
function putName(store: Store, player: number, old: Named, name: string | null, at: number | null, chosen: boolean, counts = chosen) {
  const today = dateOf(store.now() - store.offset);
  const [count, days_of] = counts ? [`, ${COUNTED}`, [today, today, today]] : ["", []];
  if (name === null) return void store.all(`UPDATE player SET ${NO_NAME}, ${NOT_RESERVED}, name_at = ? WHERE number = ?`, at, player);
  const key = sameName(name);
  // It leaves the key out, or SQLite writes the index again. A report stays: another spelling is no answer to it.
  if (key === old.name_key) return void store.all(`UPDATE player SET name = ?, name_at = ?, name_reported = iif(name IS ? OR name_reported > 0, name_reported, 0)${count} WHERE number = ?`, name, at, name, ...days_of, player);
  const back = old.name_was === key && old.name_was_until > store.now();
  const [tag, late] = back ? [old.name_was_tag, old.name_was_late] : [drawTag(store, "player", key), Number(hasName(store, "player", key, player))];
  const { change_days: days } = nameSettings(store);
  const keeps = old.name_key !== null && days !== null; // With "never" nobody can go back, so nothing is reserved.
  store.all(
    `UPDATE player SET name = ?, name_key = ?, name_tag = ?, name_late = ?, name_at = ?, name_reported = 0,
       name_was = ?, name_was_tag = ?, name_was_late = ?, name_was_until = ?${count}
       ${chosen ? ", name_changed = iif(name_free, name_changed, iif(name_changed IS NULL, 0, ?)), name_free = 0" : ""} WHERE number = ?`,
    ...[name, key, tag, late, at],
    ...(keeps ? [old.name_key, old.name_tag, old.name_late, store.now() + Math.max(14, days + 7) * DAY] : [null, null, null, null]),
    ...days_of,
    ...(chosen ? [store.now()] : []),
    player,
  );
}
/** A name that waited shows now, with the time at which it was sent. */
export function showName(store: Store, player: number, name: string, chosen: boolean) {
  const old = readNamed(store, player);
  forget(store, 0, player);
  putName(store, player, old, name, old.name_at, chosen, false);
}
/** The present name goes when it has this key, nobody can go back to it, and the player can choose another one without a wait. */
export function takeRefused(store: Store, player: number, key: string) {
  store.all(`UPDATE player SET ${NO_NAME}, name_free = 1 WHERE number = ? AND name_key = ?`, player, key);
  store.all(`UPDATE player SET ${NOT_RESERVED} WHERE number = ? AND name_was = ?`, player, key);
}

/** A time for a change that is an order of its own: after everything that was sent before, also by a server whose clock is ahead. */
const after = (store: Store, player: number, now: number) => Math.max(now, 1 + (store.all<{ name_at: number | null }>("SELECT name_at FROM player WHERE number = ?", player)[0]!.name_at ?? 0));
/** Takes the player's name away, also one that waits. Without one it writes nothing. A name that was refused stays refused. Call it only inside `store.change`. */
export function dropName(store: Store, player: number, now: number) {
  if (hasOwnName(store, player)) setName(store, player, null, after(store, player, now));
}
/** Also one that waits: a player can take it back before anybody saw it. */
export const hasOwnName = (store: Store, player: number) =>
  store.all("SELECT 1 FROM player WHERE number = ?1 AND (name IS NOT NULL OR EXISTS (SELECT 1 FROM name_check WHERE team = 0 AND number = ?1 AND state = 'waiting'))", player).length > 0;
/** The name of a player who chose it in the game. */
export const chooseName = (store: Store, player: number, name: string, now: number, country: unknown = null) => setName(store, player, name, after(store, player, now), true, country);

/** Why this player cannot set a name in the game, apart from what the name is. Null when they can. */
export function closedNames(store: Store, player: number) {
  const [{ restricted, guest, no_name }] = store.all<{ restricted: number | null; guest: number; no_name: number }>("SELECT restricted, device = 1 AND guest = 1 AS guest, no_name FROM player WHERE number = ?", player) as [{ restricted: number | null; guest: number; no_name: number }];
  const { from } = nameSettings(store);
  if (!namesOn(store)) return "names_off";
  if (restricted !== null) return "player_restricted";
  if (from === "server") return "player_names_closed";
  if (from === "signed_in" && guest) return "sign_in_first";
  return no_name ? "name_stopped" : null;
}

/** What a player hears about their own name. `refused_name`: the last one that was refused, until the player sent a newer one or took their name away. `inGame`: whether the game can change it, and not only the server with `by_player`. */
export function nameOf(store: Store, player: number, inGame: boolean) {
  const [row] = store.all<NameRow & Chosen & { name_at: number | null; no_name: number; restricted: number | null }>("SELECT external_id, handle, name, name_tag, name_late, name_at, name_changed, name_free, name_day, name_tries, no_name, restricted FROM player WHERE number = ?", player);
  const { name = null, tag = null, label } = named(row!, allNumbered(store));
  const waiting = waitingOf(store, 0, player);
  const [refused] = refusedNames(store, 0, player);
  const newer = (row!.name_at ?? 0) - (refused ? refusedAt(store, refused.ends) : 0); // Also when the newer name was taken away again.
  const closed = inGame ? closedNames(store, player) !== null : !namesOn(store) || !!row!.no_name || row!.restricted !== null;
  const next = closed ? null : nextChoice(store, row!, nameSettings(store));
  return {
    name,
    tag,
    label,
    waiting_name: waiting?.name ?? null,
    refused_name: refused && (newer < 0 || (newer === 0 && name === null)) ? refused.name : null,
    can_change: next === 0,
    next_change_at: next ? iso(next) : null,
  };
}

/** For the copy of the player's data, and nowhere else: the country beside a name that is still to be looked at. */
export function nameCountry(store: Store, player: number) {
  const [row] = store.all<{ country: string }>("SELECT country FROM name_check WHERE team = 0 AND number = ? AND country IS NOT NULL LIMIT 1", player);
  return row ? { name_country: row.country } : {};
}

/** The same for the developer's page and the copy of the player's data. No backup has it. A restore keeps what the app has: `keepNames`. */
export function nameChecks(store: Store, player: number) {
  if (!namesOn(store)) return {};
  const [row] = store.all<Omit<Chosen, "external_id">>("SELECT name_changed, name_free, name_day, name_tries FROM player WHERE number = ?", player);
  const { waiting_name, can_change, next_change_at } = nameOf(store, player, false);
  return {
    ...(waiting_name !== null ? { waiting_name } : {}),
    ...refusedOf(store, 0, player),
    ...onlyNames(store, player),
    ...(row!.name_changed ? { name_chosen_at: iso(row!.name_changed)! } : {}),
    ...(row!.name_day === dateOf(store.now() - store.offset) && row!.name_tries ? { names_today: row!.name_tries } : {}),
    can_change_name: can_change,
    next_name_change_at: next_change_at,
  };
}

/**
 * A name that came with an event. A refused one changes nothing, and the old one stays.
 * While players choose their names, an event changes none: a server that sends an old one with each score would undo what the player chose, or bring back what they removed.
 */
export function takeName(store: Store, id: string, player: number, sent: string | null, at: number, country: unknown = null): NameSaid {
  if (namesOn(store) && nameSettings(store).from !== "server") return { result: "kept" };
  const read = readName(store, id, sent);
  return "reason" in read ? { result: "refused", ...read } : setName(store, player, read.name, at, false, country);
}

/* A name that the developer keeps for one player. It is a row of `name_check` without an end, so it goes with the player and with the names of the app, and a restore leaves it. */

const FOR_GOOD = Number.MAX_SAFE_INTEGER;
function onlyNames(store: Store, player: number) {
  const names = store.all<{ name: string }>("SELECT name FROM name_check WHERE team = 0 AND number = ? AND state = 'only' ORDER BY name_key", player).map(({ name }) => name);
  return names.length ? { only_names: names } : {};
}

/**
 * Keeps the name that this player has now for them, or lets everybody use it again. Who has the same name already keeps it, until the developer refuses it on their page: nobody loses a name by a switch for somebody else.
 * A name that waits for its check is not public yet, so it goes: it would show later.
 */
export function keepName(store: Store, id: string, name: string, on: boolean, now: number) {
  return store.change(now, () => {
    const [player] = store.all<{ number: number; name: string | null; name_key: string | null }>("SELECT number, name, name_key FROM player WHERE external_id = ?", id);
    if (!player) return { refused: "no_player" as const };
    if (!on) store.all("DELETE FROM name_check WHERE team = 0 AND number = ? AND state = 'only' AND name_key = ?", player.number, sameName(name));
    else {
      if (player.name !== name) return { refused: "name_changed" as const };
      if (isOnlyFor(store, "player", player.name_key!, player.number)) return { refused: "player_name_taken" as const };
      store.all("INSERT OR REPLACE INTO name_check (team, number, state, name_key, name, ends) VALUES (0, ?, 'only', ?, ?, ?)", player.number, player.name_key, name, FOR_GOOD);
      store.all("DELETE FROM name_check WHERE state = 'waiting' AND name_key = ? AND (team = 1 OR number <> ?)", player.name_key, player.number);
    }
    return { on };
  });
}

/** What each answer to a name writes, on the row of a player or of a team, and when there is something to write. */
export const DECIDED = {
  keep: ["name_reported = iif(name IS NULL, 0, -1)", "name_reported <> iif(name IS NULL, 0, -1)"],
  stop: [`${NO_NAME}, no_name = 1`, "(name IS NOT NULL OR no_name = 0 OR name_reported <> 0)"],
  allow: ["no_name = 0", "no_name = 1"],
} as const;

/**
 * The developer's answer to a name. `keep`: a report of it counts no more. `refuse`: this name goes, and the player can choose another one at once. `stop`: this player has no name.
 * `allow`: they may again, or with `text` the refused name goes in place, unless a newer one came or, where names are not shared, somebody has it.
 * `text` is the name that the developer read. A player can change it before the answer comes, and nobody decides on a name that they did not read.
 */
export function decideName(store: Store, id: string, decision: NameDecision, now: number, text?: string) {
  return store.change(now, () => {
    const [player] = store.all<{ number: number; name: string | null; name_key: string | null; name_at: number | null; no_name: number }>("SELECT number, name, name_key, name_at, no_name FROM player WHERE external_id = ?", id);
    if (!player) return { refused: "no_player" as const };
    const { number } = player;
    if (decision === "keep" && player.name !== text) return { refused: "name_changed" as const };
    if (decision === "refuse") {
      if (!namesOn(store)) return { refused: "names_off" as const }; // Off means that no name is kept.
      const key = refuseText(store, 0, number, text!);
      if (key === null) return { refused: "bad_request" as const };
      // The refusal used nothing up: a free choice, and the names of the day start again. It needs a person each time.
      if (player.name_key === key) store.all("UPDATE player SET name_tries = 0 WHERE number = ? AND name_tries > 0", number);
      takeRefused(store, number, key);
    } else if (decision === "allow" && text !== undefined) {
      if (player.no_name) return { refused: "name_stopped" as const };
      const refused = allowText(store, 0, number, text);
      if (!refused) return { refused: "name_changed" as const };
      const newer = !refused.held && (player.name !== null || (player.name_at ?? 0) > refused.at); // Also when the newer one was taken away again.
      if (!newer && waitingOf(store, 0, number) === undefined && !takenName(store, "player", refused.name, player, nameSettings(store))) {
        const old = readNamed(store, number);
        forget(store, 0, number);
        putName(store, number, old, refused.name, after(store, number, now), false);
        // A person read it, so no check looks at it again while the player keeps it.
        store.all("UPDATE player SET name_free = 0, name_reported = -1 WHERE number = ?", number);
      }
    } else {
      const [set, when] = DECIDED[decision];
      const more = decision === "stop" ? `, ${NOT_RESERVED}` : decision === "allow" ? ", name_free = 1" : "";
      store.all(`UPDATE player SET ${set}${more} WHERE number = ? AND ${when}`, number);
      if (decision === "stop") forget(store, 0, number);
      // A person looked, so the check has nothing left to say about this name.
      if (decision === "keep") store.all("DELETE FROM name_check WHERE team = 0 AND number = ? AND state = 'shown'", number);
    }
    const [{ name, no_name }] = store.all<{ name: string | null; no_name: number }>("SELECT name, no_name FROM player WHERE number = ?", number) as [{ name: string | null; no_name: number }];
    return { name, stopped: !!no_name };
  });
}

/**
 * A visitor says that a name must not stand. A mark, not a count: one write for each name, whatever a flood sends.
 * It never hides a name. Nothing about the visitor is kept, and no answer says whether it counted.
 * From a stranger it shares the part of the day of what players write. One that marks nothing uses none of it: a flood of made-up names must not keep out the messages of players. The developer's server has no part there.
 */
export function reportName(store: Store, handle: string, name: string, budget: Room, now: number, server = false) {
  // A player or a team: both handles are random, so one fits one of them.
  const table = ["player", "team"].find((one) => store.all(`SELECT 1 FROM ${one} WHERE handle = ? AND name = ? AND name_reported = 0`, handle, name).length);
  if (!table) return;
  const mark = () => void store.all(`UPDATE ${table} SET name_reported = 1 WHERE handle = ?`, handle);
  if (!server) gameCall(store, budget, now, mark, "open_social");
  else if (!overBudget(store, budget, now)) store.change(now, mark);
}

/**
 * The names of players and teams that a person or the AI check refused, the newest first, so that a mistake can be found and allowed. 50 at most, and `more` says that there are others.
 * Not those of who has no name at all: `allow` needs that to end first.
 */
export function allRefused(store: Store) {
  const rows = store.all<{ team: number; id: string; name: string; ends: number }>(
    `SELECT team, coalesce(p.external_id, t.external_id) AS id, c.name, ends FROM name_check c
     LEFT JOIN player p ON c.team = 0 AND p.number = c.number LEFT JOIN team t ON c.team = 1 AND t.number = c.number
     WHERE state = 'refused' AND ends > ? AND coalesce(p.no_name, t.no_name) = 0 ORDER BY ends DESC LIMIT ?`,
    store.now() - store.offset,
    REPORTED + 1,
  );
  return { list: rows.slice(0, REPORTED).map(({ team, id, name, ends }) => ({ ...(team ? { team: id } : { player: id }), name, until: iso(ends)! })), more: rows.length > REPORTED };
}

/* A restore leaves names as they are now, and no copy of ours holds one. So they wait in the app itself while it is emptied: `wipe` in app-object.ts. All of it, and not only the text: a refusal, a reservation and a wait between two changes go on. */

const HAS_NAME = ["name", "name_key", "name_tag", "name_late", "name_reported"] as const;
const WAS_NAMED = ["name_was", "name_was_tag", "name_was_late", "name_was_until"] as const;
const KEPT = { player: [...HAS_NAME, ...WAS_NAMED, "name_at", "name_changed", "name_free", "name_day", "name_tries", "name_looks"], team: [...HAS_NAME] };
type KeptName = { table: Table; id: string; row: Record<string, string | number | null>; checks: Record<string, string | number | null>[] };
const [NAMES_SIZE, NAMES_READ] = [400_000, 1000]; // Characters in one piece, because a value has 2 MB at most, and names in one read.

/**
 * Everything about names, in pieces of lines. By the id of the player or the team, because the numbers are others after a restore. Empty while the app shows no names.
 * shortcut: all pieces are in memory once, about 300 bytes for each name. Write them before the wipe in another way when an app has more than some 200,000 names.
 */
export function keepNames(store: Store): string[][] {
  if (!namesOn(store)) return [];
  type Kept = { number: number } & Record<string, string | number | null>;
  const pieces: string[][] = [];
  let size = Infinity;
  for (const [team, table] of (["player", "team"] as const).entries()) {
    const has = table === "player" ? "coalesce(name, name_at, name_was, name_changed, name_day) IS NOT NULL OR name_free = 1" : "name IS NOT NULL";
    for (let rows: Kept[], after = 0; ; after = rows.at(-1)!.number) {
      rows = store.all<Kept>(`SELECT number, external_id, ${KEPT[table]} FROM ${table} WHERE number > ?1 AND (${has} OR EXISTS (SELECT 1 FROM name_check WHERE team = ?2 AND name_check.number = ${table}.number)) ORDER BY number LIMIT ?3`, after, team, NAMES_READ);
      if (!rows.length) break;
      const checks = Map.groupBy(store.all<Kept>("SELECT * FROM name_check WHERE team = ? AND number BETWEEN ? AND ?", team, rows[0]!.number, rows.at(-1)!.number), ({ number }) => number);
      for (const { number, external_id, ...row } of rows) {
        const line = JSON.stringify({ table, id: external_id as string, row: Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)), checks: checks.get(number) ?? [] } satisfies KeptName);
        if (size + line.length > NAMES_SIZE) (pieces.push([]), (size = 0));
        size += line.length;
        pieces.at(-1)!.push(line);
      }
    }
  }
  return pieces;
}

/**
 * Puts one piece back, when the players and the teams are in. Nobody can clash with somebody else: all of it is from one moment. Whom the copy or now stops gets no name and no way back to the last one. What was refused for them stays refused, and what is kept for them stays kept.
 * The clock of a test app can go back, so no change of a name is later than now. Call it only inside `store.change`.
 */
export function putNamesBack(store: Store, piece: string[], now: number) {
  if (!namesOn(store)) return;
  for (const { table, id, row, checks } of piece.map((line) => JSON.parse(line) as KeptName)) {
    const [one] = store.all<{ number: number; no_name: number }>(`SELECT number, no_name FROM ${table} WHERE external_id = ?`, id);
    if (!one) continue;
    for (const at of ["name_at", "name_changed"]) if (row[at] != null) row[at] = Math.min(row[at] as number, now);
    const columns = KEPT[table].filter((column) => !one.no_name || !([...HAS_NAME, ...WAS_NAMED] as string[]).includes(column));
    if (columns.length) store.all(`UPDATE ${table} SET ${columns.map((column) => `${column} = ?`)} WHERE number = ?`, ...columns.map((column) => row[column] ?? null), one.number);
    for (const check of checks) {
      if (one.no_name && check.state !== "refused" && check.state !== "only") continue;
      const values = { ...check, number: one.number };
      store.all(`INSERT OR REPLACE INTO name_check (${Object.keys(values)}) VALUES (${Object.keys(values).map(() => "?")})`, ...Object.values(values));
    }
  }
}

const REPORTED = 50; // One screen. The rest follow when these are answered.

/** For a name that the check found bad, and an ordinary one where the player is. It names no country. */
export const atHome = ({ name_reported }: { name_reported: number }) => (name_reported === 2 ? { at_home: true as const } : {});
/** The names that a visitor reported, or that the AI check was not sure about, and the developer has not answered, and how many there are in all. */
export function reportedNames(store: Store) {
  const all = allNumbered(store);
  const rows = store.all<NameRow & { player: string; name: string; name_reported: number }>("SELECT external_id AS player, name, name_tag, name_late, handle, name_reported FROM player WHERE name_reported > 0 ORDER BY number LIMIT ?", REPORTED);
  const [{ of }] = store.all<{ of: number }>("SELECT count(*) AS of FROM player WHERE name_reported > 0") as [{ of: number }];
  const teams = reportedTeams(store, REPORTED);
  return { of: of + teams.of, list: rows.map((row) => ({ player: row.player, name: row.name, tag: row.name_tag!, label: labelOf(row, all), ...atHome(row) })), ...(teams.of && { teams: teams.list }) };
}

/** Notes that a player had a seat in a match or did something with an item. Neither has to be an event, and what they leave goes long before the player would. By our clock, and one row a day at most. */
export const playedToday = (store: Store, player: number) => void store.all("UPDATE player SET played_day = ?1 WHERE number = ?2 AND ifnull(played_day, '') < ?1", dateOf(Date.now()), player);

/** Whether a day is the first one of a player in its week and in its month. `last`: their last day before. */
export const firstIn = (last: string | null, day: string) => ({ week: last === null || weekOf(Date.parse(last) / DAY) !== weekOf(Date.parse(day) / DAY), month: last?.slice(0, 7) !== day.slice(0, 7) });
/** Notes that a player was here, and says their last day before this. Only the first event of a day writes. A player that the game made, or who signed in there, is counted apart too, so that a plan can leave them out. */
export function seen(store: Store, player: number, now: number) {
  const today = dateOf(now);
  const [{ last_day, device }] = store.all<{ last_day: string | null; device: number }>("SELECT last_day, device FROM player WHERE number = ?", player) as [{ last_day: string | null; device: number }];
  if (last_day === today) return last_day;
  store.all("UPDATE player SET last_day = ? WHERE number = ?", today, player);
  store.use("players");
  const { week, month } = firstIn(last_day, today);
  if (month) {
    store.use("month_players");
    if (device) store.use("open_month_players");
  }
  // An import gives its players a day, and a merge brings the guest's, so neither of them is new.
  if (last_day === null) store.use("new_players");
  if (week) store.use("week_players");
  return last_day;
}
