import { z } from "zod";
import type { Verdict } from "../clef-words";
import type { NoVerdict } from "../clef";
import { CREATIONS_OFF_DAYS } from "../end-dates";
import type { Room } from "../guard";
import { lettersOf } from "../letters";
import { CREATIONS, CREATION_REASONS, type CreationReason, MB } from "../numbers";
import { checkName } from "../player-name";
import type { Reason } from "../reasons";
import type { CreationChange, CreationDecision, CreationQueue, CreationsPart, CreationsSetting, NewCreation } from "../schemas";
import { type Board, type Row as BoardRow, plainBoard, read } from "./board";
import { listDeleted } from "./erase";
import { friendsMode, onBoardOf } from "./friends";
import { hasTemplate, tell } from "./inbox";
import { type By, type Holder, callerNumber, hasShare, mayGame, no, partCall } from "./made";
import type { Pauses } from "./name-check";
import { dropEntries } from "./old-periods";
import { queue } from "./outbox";
import { type PartLife, partOf } from "./parts";
import { type NameRow, SIGNED_IN, allNumbered, isGone, nameSettings, named, playerFor, whyBad, whyNone } from "./player";
import { TOLD_AT } from "./saves";
import { type Refusal, wrongTime } from "./score";
import { DAY, type Store, dateOf, iso, numberOf } from "./store";

/**
 * What players build and share, such as levels. The four counts in `meta` follow each change here.
 * We never look into the content: it is given out as it came. Nothing is taken down for good without a person. Reports only hold a creation, and a model only lets a title show.
 */

const PIECE = 500; // Creations of one step of the clean-up, and entries or marks of one step of the alarm.

/** One that this app knows. `maker` is our number of the player. */
export type OpenCreation = { code: string; version: number; maker: number };
/** The name of its list on a board with `creations`. A new version starts a new list. */
export const creationPeriod = ({ code, version }: Pick<OpenCreation, "code" | "version">) => `${code}.${version}`;
/** The other way. Null for a period that is a date. */
export function creationIn(period: string) {
  const [, code, version] = /^([A-Z0-9]{8})\.(\d+)$/.exec(period) ?? [];
  return code ? { creation: code, creation_version: Number(version) } : null;
}

type State = "waiting" | "shown" | "held" | "down";
/** A row without its content, and what a line needs of its maker. */
type Row = NameRow & {
  number: number; code: string; player: number; title: string; tags_json: string; version: number; state: State; own_hidden: number; plays: number; likes: number; reports: number;
  reasons_json: string | null; kept: number | null; look: string | null; reason: CreationReason | null; note: string | null; decided: number | null; made: number; changed: number; ends: number | null; bytes: number;
  maker: string; maker_hidden: number; restricted: number | null; stopped: number;
};
const ROW = `c.number, code, c.player, title, tags_json, version, state, c.hidden AS own_hidden, plays, likes, reports, reasons_json, kept, look, reason, note, decided, made, changed, ends, bytes,
  p.external_id AS maker, p.hidden AS maker_hidden, restricted, no_creations AS stopped, handle, name, name_tag, name_late`;
const WITH_MAKER = "CROSS JOIN player p ON p.number = c.player";
const rowOf = (store: Store, code: string): Row | undefined => store.all<Row>(`SELECT ${ROW} FROM creation c ${WITH_MAKER} WHERE code = ?`, code)[0];

/** Whether others can open it. A maker who is hidden from everyone is hidden with all that they built. */
const isOpen = ({ state, own_hidden, maker_hidden, restricted }: Row) => state === "shown" && !own_hidden && maker_hidden < 2 && restricted === null;

/** The creation with this code, when others can open it. */
export function openCreation(store: Store, code: string): OpenCreation | null {
  const row = partOf(store, "creations") && rowOf(store, code);
  return row && isOpen(row) ? { code, version: row.version, maker: row.player } : null;
}

/** The player of a call: named by the developer's server, or whoever holds the secret of a game. */
export type Who = { id: string } | { holder: Holder };
type Player = { number: number; id: string; made: boolean; restricted: number | null; no_creations: number; day: string | null; writes: number; reports: number };
const playerOf = (store: Store, number: number) => {
  const [{ made, ...row }] = store.all<Omit<Player, "made"> & { made: number }>(
    "SELECT number, external_id AS id, device = 1 AND guest = 1 AS made, restricted, no_creations, creation_day AS day, creation_writes AS writes, creation_reports AS reports FROM player WHERE number = ?",
    number,
  ) as [Omit<Player, "made"> & { made: number }];
  return { ...row, made: !!made };
};
/** Who calls, when they are here. */
function whoIs(store: Store, who: Who): Refusal | Player {
  const number = callerNumber(store, who);
  return number === undefined ? no(store, { refused: "holder" in who ? "bad_player_secret" : "no_player" }) : playerOf(store, number);
}
const byOf = (who: Who, made: boolean): By => ("id" in who ? "server" : made ? "guest" : "player");
/** What takes something away is held back by no share and no budget. From a game it counts with the others of its kind. */
const taking = <Said>(store: Store, who: Who, now: number, run: () => Said) => store.change(now, run as () => never, "holder" in who ? "open_taken" : "creations") as Said;

const off = (store: Store) => no(store, { refused: "part_off", part: "creations" });
const isRefused = (said: object): said is Refusal => "refused" in said;

/* ---- What each caller reads ---- */

export type Card = { code: string; title: string; tags: string[]; version: number; plays: number; likes: number; made_at: string; changed_at: string; by: ({ handle: string; label: string; name?: string; tag?: number }) | null };
type TakenDown = { reason: CreationReason; sentence: string; note?: string; at: string; ends_at: string; contact: string | null };
/** `check`: a person or the check of the title still has to look at it. */
export type Mine = Omit<Card, "by"> & { state: State; hidden: boolean; bytes: number; check?: "waiting"; sentence?: string; taken_down?: TakenDown };
/** For the developer. `player` is the developer's own id. `open`: whether others can open it now. `stopped`: its maker publishes nothing more. */
export type Full = Card & { player: string; state: State; hidden: boolean; open: boolean; stopped?: true; bytes: number; reports: number; reasons: Partial<Record<CreationReason, number>>; look: string | null; reason: CreationReason | null; note: string | null };
export type CreationMark = { code: string; played: boolean; liked: boolean; report?: { reason: CreationReason; at: string; decision: "open" | "kept" | "taken_down" | "gone" } };

const HELD = "Players reported this. Somebody will look at it.";
const contactOf = (store: Store) => partOf(store, "creations")?.contact ?? null;
/** The tags that the setup still has. One that left it is in no answer. */
const tagsOf = (store: Store, { tags_json }: Pick<Row, "tags_json">) => {
  const known = partOf(store, "creations")?.tags;
  return (JSON.parse(tags_json) as string[]).filter((tag) => !known || known.some(({ key }) => key === tag));
};
const factsOf = (store: Store, row: Row) => ({ code: row.code, title: row.title, tags: tagsOf(store, row), version: row.version, plays: row.plays, likes: row.likes, made_at: iso(row.made)!, changed_at: iso(row.changed)! });
const cardOf = (store: Store, row: Row, all: boolean): Card => ({ ...factsOf(store, row), by: row.maker_hidden ? null : { handle: row.handle, ...named(row, all) } });
const cardsOf = (store: Store, rows: Row[]) => {
  const all = allNumbered(store, rows);
  return rows.map((row) => cardOf(store, row, all));
};
const mineOf = (store: Store, row: Row): Mine => ({
  ...factsOf(store, row),
  state: row.state,
  hidden: !!row.own_hidden,
  bytes: row.bytes,
  ...(row.state === "waiting" && { check: "waiting" as const }),
  ...(row.state === "held" && { sentence: HELD }),
  ...(row.state === "down" && { taken_down: takenDown(store, row) }),
});
const takenDown = (store: Store, { reason, note, decided, ends }: Row): TakenDown => ({ reason: reason!, sentence: CREATION_REASONS[reason!], ...(note !== null && { note }), at: iso(decided)!, ends_at: iso(ends)!, contact: contactOf(store) });
const fullOf = (store: Store, row: Row): Full => ({
  ...cardOf(store, row, allNumbered(store, [row])),
  player: row.maker, state: row.state, hidden: !!row.own_hidden, open: isOpen(row), ...(row.stopped && { stopped: true as const }), bytes: row.bytes, reports: row.reports, reasons: JSON.parse(row.reasons_json ?? "{}"), look: row.look, reason: row.reason, note: row.note,
});
/** One of the maker's own, right after a change of it. */
const mineNow = (store: Store, code: string) => mineOf(store, rowOf(store, code)!);

/** What a webhook says. Never a title, the content or a note. */
const news = ({ code, version, maker }: Pick<Row, "code" | "version" | "maker">, now: number) => ({ code, version, occurred_at: iso(now), player: maker });
/** The maker hears that others see it now, or why they do not. */
function tellMaker(store: Store, { player, code }: Pick<Row, "player" | "code">, what: "shown" | "taken_down", now: number, reason?: CreationReason) {
  if (hasTemplate(store, "creation", what)) tell(store, { player, kind: "creation", of: what, key: `creation ${code}`, data: { what, code, ...(reason && { reason }) }, ends: now + 30 * DAY, loud: false }, now);
}

/* ---- The maker ---- */

const bytesOf = (content: string) => new TextEncoder().encode(content).length;
/** The day of the counts is ours, as in store.ts. Of an older day nothing counts. */
const paceOf = (store: Store, { day, writes, reports }: Player, now: number) => {
  const today = dateOf(now - store.offset);
  return day === today ? { today, writes, reports } : { today, writes: 0, reports: 0 };
};
const setPace = (store: Store, player: number, { today, writes, reports }: ReturnType<typeof paceOf>) =>
  void store.all("UPDATE player SET creation_day = ?, creation_writes = ?, creation_reports = ? WHERE number = ?", today, writes, reports, player);

/** Why this player cannot publish or change anything here, or null. */
function closedFor(store: Store, { from }: CreationsSetting, who: Who, player: Player | null): Refusal | null {
  if (player?.restricted != null) return no(store, { refused: "player_restricted" });
  if (player?.no_creations) return no(store, { refused: "cannot_publish" });
  return "holder" in who ? mayGame(store, from, who.holder) : null;
}
function wrongTags(store: Store, { tags: known }: CreationsSetting, tags: string[]): Refusal | null {
  const tag = tags.find((one) => !known.some(({ key }) => key === one));
  return tag === undefined ? null : no(store, { refused: "unknown_tag", tag });
}
/** Whether so many bytes more fit. Guests that a game made stop at half. */
function isFull(store: Store, { room_mb }: CreationsSetting, more: number, made: boolean) {
  const [{ all, guests }] = store.all<{ all: number; guests: number }>('SELECT creation_bytes AS "all", creation_guest_bytes AS guests FROM meta') as [{ all: number; guests: number }];
  return more > 0 && (all + more > room_mb * MB || (made && guests + more > (room_mb * MB) / 2));
}
/** The title as we keep it, and what becomes of a creation with it. A word of our list that is honest somewhere needs a person, and never shows at once. */
function titled(store: Store, { show }: CreationsSetting, sent: string): Refusal | { title: string; state: "shown" | "waiting"; look: "due" | null } {
  const settings = { ...nameSettings(store), spaces: true };
  const said = checkName(sent, { longest: CREATIONS.title.most, spaces: true, characters: settings.characters });
  if ("why" in said && !(said.again && show !== "at_once")) return no(store, { refused: "bad_title", ...whyBad(said.why, settings) });
  const title = "name" in said ? said.name : sent.normalize("NFKC").replace(/ +/g, " ").trim();
  if ([...title].length < CREATIONS.title.least) return no(store, { refused: "bad_title", why: "length" });
  return { title, state: show === "at_once" ? "shown" : "waiting", look: show === "after_check" && "name" in said ? "due" : null };
}

/** No key of a developer has a space, so none of a game takes up one that the server will send. */
const keyFor = (who: Who, key: string) => `${"holder" in who ? "game " : ""}creation ${key}`;
/** A new code. 32 signs make more than a million millions of them, so one that is taken is rare. */
function newCreationCode(store: Store) {
  for (let i = 0; i < 5; i++) {
    const code = lettersOf(8);
    if (!store.all("SELECT 1 FROM creation WHERE code = ?1 UNION ALL SELECT 1 FROM creation_left WHERE period >= ?1 || '.' AND period < ?1 || '/'", code).length) return code;
  }
  throw new Error("No free code was found for a creation.");
}

/** Publishes one. `at`: when the developer's server took it. The same key again makes nothing new. */
export function publish(store: Store, who: Who, key: string, { title: sent, tags, content }: NewCreation, at: number, budget: Room, now: number): Refusal | { duplicate: true } | Mine {
  const setting = partOf(store, "creations");
  if (!setting) return off(store);
  const number = callerNumber(store, who);
  if ("id" in who) {
    const late = wrongTime(at, now);
    if (late) return no(store, late);
    // A late queue must not bring back a player who was deleted.
    if (isGone(store, who.id, at) || (number === undefined && who.id.startsWith(SIGNED_IN))) return no(store, { refused: whyNone(store, who.id) });
  } else if (number === undefined) return no(store, { refused: "bad_player_secret" });
  const player = number === undefined ? null : playerOf(store, number);
  if (player && store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", player.number, keyFor(who, key)).length) return { duplicate: true };
  const closed = closedFor(store, setting, who, player) ?? wrongTags(store, setting, tags);
  if (closed) return closed;
  const bytes = bytesOf(content);
  if (bytes > CREATIONS.bytes) return no(store, { refused: "creation_too_large" });
  const made = !!player?.made;
  const pace = paceOf(store, player ?? { day: null, writes: 0, reports: 0 } as Player, now);
  if (pace.writes >= CREATIONS.day) return no(store, { refused: "creation_too_often" });
  if (player && store.all<{ n: number }>("SELECT count(*) AS n FROM creation WHERE player = ?", player.number)[0]!.n >= (made ? CREATIONS.guest : CREATIONS.each)) return no(store, { refused: "too_many_creations" });
  const takes = roomOf([{ bytes }]);
  if (isFull(store, setting, takes, made)) return no(store, { refused: "creations_full" });
  const read = titled(store, setting, sent);
  if (isRefused(read)) return read;
  const { title, state, look } = read;

  return partCall(store, budget, "creations", byOf(who, made), now, () => {
    const maker = player?.number ?? playerFor(store, (who as { id: string }).id, at)!;
    const code = newCreationCode(store);
    store.all(
      "INSERT INTO creation (code, player, title, tags_json, version, state, guest, look, made, changed, bytes, content) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)",
      code, maker, title, JSON.stringify(tags), state, Number(made), look, now, now, bytes, content,
    );
    resize(store, takes, made ? takes : 0);
    setPace(store, maker, { ...pace, writes: pace.writes + 1 });
    store.all("INSERT INTO event_key (player, key, received) VALUES (?, ?, ?)", maker, keyFor(who, key), now);
    if (state === "shown") relist(store, maker);
    const row = rowOf(store, code)!;
    if (state === "waiting" && look === null) queue(store, "creation.waiting", { ...news(row, now), why: "person" }, now);
    return mineOf(store, row);
  });
}

/** The creation, when it is this player's own. Everybody else hears that there is none. */
function ownOf(store: Store, player: Player, code: string): Refusal | Row {
  const row = rowOf(store, code);
  return row?.player === player.number ? row : no(store, { refused: "unknown_creation" });
}

/** Changes one. `version` is the one that the maker changed, so that two devices never overwrite each other. What is the same as before writes nothing. */
export function change(store: Store, who: Who, code: string, { version, title: sent, tags, content }: CreationChange, budget: Room, now: number): Refusal | Mine {
  const setting = partOf(store, "creations");
  if (!setting) return off(store);
  const player = whoIs(store, who);
  if (isRefused(player)) return player;
  const row = ownOf(store, player, code);
  if (isRefused(row)) return row;
  const closed = closedFor(store, setting, who, player);
  if (closed) return closed;
  if (row.state === "down") return no(store, { refused: "creation_taken_down", taken_down: takenDown(store, row) });
  if (version !== row.version) return no(store, { refused: "creation_changed", version: row.version });
  const wrong = tags && wrongTags(store, setting, tags);
  if (wrong) return wrong;
  const bytes = content === undefined ? row.bytes : bytesOf(content);
  if (bytes > CREATIONS.bytes) return no(store, { refused: "creation_too_large" });
  const other = content !== undefined && !store.all("SELECT 1 FROM creation WHERE number = ? AND content = ?", row.number, content).length;
  // Also with a new content alone: what the title may be can have changed since.
  const read = other || (sent !== undefined && sent !== row.title) ? titled(store, setting, sent ?? row.title) : null;
  if (read && isRefused(read)) return read;
  const looksNew = read && (other || read.title !== row.title) ? read : null;
  const retagged = tags !== undefined && JSON.stringify(tags) !== row.tags_json;
  if (!looksNew && !retagged) return mineOf(store, row);
  const pace = paceOf(store, player, now);
  if (pace.writes >= CREATIONS.day) return no(store, { refused: "creation_too_often" });
  const more = roomOf([{ bytes }]) - roomOf([row]);
  const inGuests = store.all("SELECT 1 FROM creation WHERE number = ? AND guest = 1", row.number).length > 0;
  if (isFull(store, setting, more, inGuests)) return no(store, { refused: "creations_full" });

  return partCall(store, budget, "creations", byOf(who, player.made), now, () => {
    // One that players reported stays held, whatever the maker changes. Only a person frees it.
    const state = looksNew && row.state !== "held" ? looksNew.state : row.state;
    const look = !looksNew ? row.look : state === "held" ? null : looksNew.look;
    // Reports of what a person kept say nothing about the new one, so they do not help to hold it. Open ones that nobody has decided about go on to count, or a change would be a way out.
    const again = looksNew && row.kept !== null && row.reports > 0;
    if (again) forgetReports(store, code);
    store.all(
      `UPDATE creation SET title = ?, tags_json = ?, version = ?, state = ?, look = ?, changed = ?, bytes = ? ${looksNew ? `, looks = 0, kept = NULL${again ? ", reports = 0" : ""}` : ""} ${other ? ", content = ?" : ""} WHERE number = ?`,
      looksNew?.title ?? row.title, tags ? JSON.stringify(tags) : row.tags_json, row.version + Number(other), state, look, later(row, now), bytes, ...(other ? [content] : []), row.number,
    );
    if (other) store.all("INSERT INTO creation_left (period, marks) VALUES (?, 0) ON CONFLICT DO NOTHING", creationPeriod(row)); // The scores of the older version.
    resize(store, more, inGuests ? more : 0);
    setPace(store, player.number, { ...pace, writes: pace.writes + 1 });
    if (state !== row.state) relist(store, player.number);
    const mine = rowOf(store, code)!;
    if (looksNew && state === "waiting" && look === null) queue(store, "creation.waiting", { ...news(mine, now), why: "person" }, now);
    return mineOf(store, mine);
  });
}
/** A change is always later than the one before, because a decision names the moment of what the person saw. */
const later = ({ changed }: Pick<Row, "changed">, now: number) => Math.max(now, changed + 1);

/** What the deleted list keeps of one. No id of a player has a space, so it never meets the line of a player. */
const goneHash = (store: Store, code: string) => store.hash(`creation ${code}`);
/** The line for the deleted lists, and nothing yet, when there is one to delete. The edge writes it to D1 first, so that no failure leaves a deleted one that a restore brings back. */
export function creationToDelete(store: Store, who: Who, code: string, now: number): Refusal | { line: { hash: string; at: number } | null } {
  const player = whoIs(store, who);
  if (isRefused(player)) return player.refused === "no_player" ? { line: null } : player;
  return { line: rowOf(store, code)?.player === player.number ? { hash: goneHash(store, code), at: now } : null };
}
/** Who made it, also while creations are off. */
export const makerOf = (store: Store, code: string) => store.all<{ id: string }>("SELECT external_id AS id FROM creation JOIN player ON player.number = creation.player WHERE code = ?", code)[0]?.id ?? null;
/** Deletes one of the player's own, for good. It is a right: it also works while creations are off, and nothing holds it back. */
export function removeOne(store: Store, who: Who, code: string, now: number): { deleted: boolean } {
  const player = whoIs(store, who);
  const rows = isRefused(player) ? [] : store.all<Creation>(`SELECT ${COLUMNS} FROM creation WHERE code = ? AND player = ?`, code, player.number);
  if (!rows.length) return { deleted: false };
  return taking(store, who, now, () => {
    dropCreations(store, rows);
    listDeleted(store, goneHash(store, code), now, now);
    return { deleted: true };
  });
}

/** The maker takes it out of sight, or shows it again. */
export function setHiddenByMaker(store: Store, who: Who, code: string, hidden: boolean, budget: Room, now: number): Refusal | Mine {
  if (!partOf(store, "creations")) return off(store);
  const player = whoIs(store, who);
  if (isRefused(player)) return player;
  const row = ownOf(store, player, code);
  if (isRefused(row)) return row;
  if (player.restricted !== null) return no(store, { refused: "player_restricted" });
  if (!hidden && player.no_creations) return no(store, { refused: "cannot_publish" });
  if (!!row.own_hidden === hidden) return mineOf(store, row);
  const run = () => {
    store.all("UPDATE creation SET hidden = ? WHERE number = ?", Number(hidden), row.number);
    relist(store, player.number);
    return mineNow(store, code);
  };
  return hidden ? taking(store, who, now, run) : partCall(store, budget, "creations", byOf(who, player.made), now, run);
}

/* ---- Everybody else ---- */

type Mark = { code: string; played: number; liked: number; reason: string | null; reported: number | null; counted: number };
const MARK = "code, played, liked, reason, reported, counted";
const markOf = (store: Store, player: number, code: string) => store.all<Mark>(`SELECT ${MARK} FROM creation_mark WHERE player = ? AND code = ?`, player, code)[0];
const ownMarks = (store: Store, player: number) => store.all<{ n: number }>("SELECT count(*) AS n FROM creation_mark WHERE player = ?", player)[0]!.n;
/** Whether the player, or the app, holds as many marks as it can. */
const marksFull = (store: Store, { number, made }: Player) =>
  ownMarks(store, number) >= CREATIONS.marks || store.all<{ n: number }>("SELECT creation_marks AS n FROM meta")[0]!.n >= (made ? CREATIONS.all_marks / 2 : CREATIONS.all_marks);
/** Adds to the mark of a player, and makes it when there is none. */
function mark(store: Store, player: number, code: string, set: "played = 1" | "liked = 1" | "reason = ?3, reported = ?4, counted = ?5", ...values: (string | number)[]) {
  const isNew = store.all("INSERT INTO creation_mark (player, code) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING 1", player, code).length;
  store.all(`UPDATE creation_mark SET ${set} WHERE player = ?1 AND code = ?2`, player, code, ...values);
  if (isNew) store.all("UPDATE meta SET creation_marks = creation_marks + 1");
}

/** The reports up to now no longer count: `reports` of the creation becomes 0 beside this. */
const forgetReports = (store: Store, code: string) => void store.all("UPDATE creation_mark SET counted = 0 WHERE code = ? AND counted = 1", code);

/** A player and a creation that they can open. */
function meets(store: Store, who: Who, code: string): Refusal | { player: Player; row: Row; setting: CreationsSetting } {
  const setting = partOf(store, "creations");
  if (!setting) return off(store);
  const player = whoIs(store, who);
  if (isRefused(player)) return player;
  if (player.restricted !== null) return no(store, { refused: "player_restricted" });
  const row = rowOf(store, code);
  return row && (row.player === player.number || isOpen(row)) ? { player, row, setting } : no(store, { refused: "unknown_creation" });
}

/** Counts a player once for each creation, for good. Their own do not count, and nor does one above the limits. */
export function play(store: Store, who: Who, code: string, budget: Room, now: number): Refusal | { plays: number; counted: boolean } {
  const met = meets(store, who, code);
  if (isRefused(met)) return met;
  const { player, row } = met;
  const has = markOf(store, player.number, code);
  if (row.player === player.number || has?.played || (!has && marksFull(store, player))) return { plays: row.plays, counted: false };
  return partCall(store, budget, "creations", byOf(who, player.made), now, () => {
    mark(store, player.number, code, "played = 1");
    store.all("UPDATE creation SET plays = plays + 1 WHERE number = ?", row.number);
    return { plays: row.plays + 1, counted: true };
  });
}

/** A like, or the end of one. To take it back also works on one that nobody can open now. */
export function like(store: Store, who: Who, code: string, liked: boolean, budget: Room, now: number): Refusal | { likes: number; liked: boolean } {
  if (!liked) {
    if (!partOf(store, "creations")) return off(store);
    const player = whoIs(store, who);
    if (isRefused(player)) return player;
    const has = markOf(store, player.number, code);
    if (has?.liked)
      return taking(store, who, now, () => {
        if (has.played || has.reported !== null) store.all("UPDATE creation_mark SET liked = 0 WHERE player = ? AND code = ?", player.number, code);
        else {
          store.all("DELETE FROM creation_mark WHERE player = ? AND code = ?", player.number, code);
          store.all("UPDATE meta SET creation_marks = max(0, creation_marks - 1)");
        }
        const [row] = store.all<{ likes: number }>("UPDATE creation SET likes = max(0, likes - 1) WHERE code = ? RETURNING likes", code);
        return { likes: row?.likes ?? 0, liked };
      });
  }
  const met = meets(store, who, code);
  if (isRefused(met)) return met;
  const { player, row } = met;
  if (row.player === player.number) return no(store, { refused: "own_creation" });
  const has = markOf(store, player.number, code);
  if (!!has?.liked === liked) return { likes: row.likes, liked };
  if (!has && marksFull(store, player)) return no(store, { refused: "creations_full" });
  return partCall(store, budget, "creations", byOf(who, player.made), now, () => {
    mark(store, player.number, code, "liked = 1");
    store.all("UPDATE creation SET likes = likes + 1 WHERE number = ?", row.number);
    return { likes: row.likes + 1, liked };
  });
}

/**
 * One report for each player and creation, for good. Each puts the creation before a person. Enough of them hold it at once, but not one that a person kept.
 * A guest that a game made never holds anything, because anybody can make many of those.
 */
export function reportCreation(store: Store, who: Who, code: string, reason: CreationReason, budget: Room, now: number): Refusal | { reported: true; at: string; contact: string } {
  // The same report again is answered as before, also when the first one took the creation out of sight.
  const known = partOf(store, "creations") && whoIs(store, who);
  const before = known && !isRefused(known) ? markOf(store, known.number, code) : undefined;
  if (before?.reported != null) return { reported: true, at: iso(before.reported)!, contact: contactOf(store)! };
  const met = meets(store, who, code);
  if (isRefused(met)) return met;
  const { player, row, setting } = met;
  if (row.player === player.number) return no(store, { refused: "own_creation" });
  const pace = paceOf(store, player, now);
  if (pace.reports >= CREATIONS.reports) return no(store, { refused: "creation_too_often" });
  return partCall(store, budget, "creations", byOf(who, player.made), now, () => {
    // At the limit a mark that is only a play makes room. The play stays counted.
    if (!before && ownMarks(store, player.number) >= CREATIONS.marks) {
      const [old] = store.all<Mark>(`SELECT ${MARK} FROM creation_mark WHERE player = ? AND liked = 0 AND reported IS NULL LIMIT 1`, player.number);
      if (old) dropMarks(store, player.number, [old]);
    }
    mark(store, player.number, code, "reason = ?3, reported = ?4, counted = ?5", reason, now, Number(!player.made));
    const reasons = JSON.parse(row.reasons_json ?? "{}") as Partial<Record<CreationReason, number>>;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    const reports = row.reports + Number(!player.made);
    const held = !player.made && row.state === "shown" && row.kept === null && reports >= setting.reports;
    store.all("UPDATE creation SET reports = ?, reasons_json = ?, state = ? WHERE number = ?", reports, JSON.stringify(reasons), held ? "held" : row.state, row.number);
    if (held) relist(store, row.player);
    setPace(store, player.number, { ...pace, reports: pace.reports + 1 });
    // The first one since a person looked, and once more when it is held.
    if (held || row.reasons_json === null) queue(store, "creation.reported", { ...news(row, now), held, reasons }, now);
    return { reported: true as const, at: iso(now)!, contact: setting.contact };
  });
}

/* ---- The developer ---- */

/** What a person says of what they saw: `version` and `changed_at` of their page. A newer one has to be looked at first. A yes also brings back what was taken down. */
export function decideCreation(store: Store, code: string, { decision, version, changed_at, reason, note = undefined }: CreationDecision, budget: Room, now: number): Refusal | Full {
  if (!partOf(store, "creations")) return off(store);
  const row = rowOf(store, code);
  if (!row) return no(store, { refused: "unknown_creation" });
  if (version !== row.version || changed_at !== row.changed) return no(store, { refused: "creation_changed", version: row.version });
  const keep = decision === "keep";
  const same = keep ? row.state === "shown" && row.kept === row.version && row.reasons_json === null : row.state === "down" && row.reason === reason && row.note === (note ?? null);
  if (same) return fullOf(store, row);
  const run = () => {
    const state = keep ? "shown" : "down";
    if (row.reports) forgetReports(store, code);
    store.all(
      "UPDATE creation SET state = ?, kept = ?, reason = ?, note = ?, ends = ?, decided = ?, reports = 0, reasons_json = NULL, look = NULL WHERE number = ?",
      state, keep ? row.version : null, reason ?? null, note ?? null, keep ? null : now + CREATIONS.down * DAY, now, row.number,
    );
    relist(store, row.player);
    queue(store, "creation.decided", { ...news(row, now), state, by: "person", ...(reason && { reason }) }, now);
    if (row.state !== state) tellMaker(store, row, keep ? "shown" : "taken_down", now, reason);
    return fullOf(store, rowOf(store, code)!);
  };
  // To take one down needs no room in the day.
  return keep ? partCall(store, budget, "creations", "server", now, run) : (store.change(now, run as () => never, "creations") as Full);
}

/** Stops one player from publishing and changing, or lets them again. What they have stays as it is. */
export const stopCreations = (store: Store, id: string, stop: boolean, now: number): Refusal | { stopped: boolean } =>
  store.change(now, (): Refusal | { stopped: boolean } => {
    const player = numberOf(store, id);
    if (player === undefined) return { refused: "no_player" };
    store.all("UPDATE player SET no_creations = ?1 WHERE number = ?2 AND no_creations <> ?1", Number(stop), player);
    return { stopped: stop };
  });

/* ---- Lists ---- */

type Order = { from: string; by: [column: string, down: boolean][]; values?: (string | number)[] };
/** One page: `limit` rows that `takes` says yes to, out of so many that are read. So a page can be short and still have a next one. */
function page(store: Store, { from, by, values = [] }: Order, limit: number, cursor: number[] | undefined, takes?: (row: Row) => boolean) {
  const most = takes ? CREATIONS.read - 1 : limit;
  const spot = cursor?.length === by.length ? cursor : undefined;
  const [first, second] = by;
  const past = !spot ? "" : second ? `AND (${first![0]}, ${second[0]}) ${first![1] ? "<" : ">"} (?, ?)` : `AND ${first![0]} ${first![1] ? "<" : ">"} ?`;
  const rows = store.all<Row & { spot: string }>(
    `SELECT ${ROW}, json_array(${by.map(([column]) => column)}) AS spot ${from} ${past} ORDER BY ${by.map(([column, down]) => `${column}${down ? " DESC" : ""}`)} LIMIT ?`,
    ...values,
    ...(spot ?? []),
    most + 1,
  );
  const found: Row[] = [];
  let at = 0;
  for (const row of rows.slice(0, most)) {
    if (found.length === limit) break;
    at++;
    if (!takes || takes(row)) found.push(row);
  }
  return { rows: found, ...(at > 0 && at < rows.length && { cursor: (JSON.parse(rows[at - 1]!.spot) as number[]).join(".") }) };
}

const SORTS = {
  new: { index: "creation_new", by: [["c.number", true]] },
  played: { index: "creation_played", by: [["plays", true], ["c.number", true]] },
  liked: { index: "creation_liked", by: [["likes", true], ["c.number", true]] },
} satisfies Record<CreationsPart["sort"], { index: string; by: Order["by"] }>;
/** The list for everybody. `by` is the public handle of a maker. */
export function listOpen(store: Store, { sort, tag, by: handle, limit, cursor }: CreationsPart): Refusal | { creations: Card[]; cursor?: string; contact: string } {
  const setting = partOf(store, "creations");
  if (!setting) return off(store);
  if (tag !== undefined) {
    const wrong = wrongTags(store, setting, [tag]);
    if (wrong) return wrong;
  }
  const { index, by } = SORTS[sort];
  const maker = handle === undefined ? undefined : (store.all<{ number: number }>("SELECT number FROM player WHERE handle = ?", handle)[0]?.number ?? 0);
  const from = `FROM creation c INDEXED BY ${maker === undefined ? index : "creation_player"} ${WITH_MAKER} WHERE listed = 1${maker === undefined ? "" : " AND c.player = ?"}`;
  const { rows, ...next } = page(store, { from, by, values: maker === undefined ? [] : [maker] }, limit, cursor, tag === undefined ? undefined : ({ tags_json }) => (JSON.parse(tags_json) as string[]).includes(tag));
  return { creations: cardsOf(store, rows), ...next, contact: setting.contact };
}

/** All that a player made, the newest first, whatever its state. It is a right, and also there while creations are off. */
export function listMine(store: Store, who: Who): Refusal | { creations: Mine[] } {
  const player = whoIs(store, who);
  if (isRefused(player)) return player;
  return { creations: store.all<Row>(`SELECT ${ROW} FROM creation c INDEXED BY creation_player ${WITH_MAKER} WHERE c.player = ? ORDER BY c.number DESC`, player.number).map((row) => mineOf(store, row)) };
}

/** The newest that the player's friends made. shortcut: it reads all of theirs, 20,000 rows at the very most. Give it an index of its own when somebody has such friends. */
export function listFriendCreations(store: Store, who: Who): Refusal | { creations: Card[] } {
  if (!partOf(store, "creations")) return off(store);
  const player = whoIs(store, who);
  if (isRefused(player)) return player;
  if (!friendsMode(store)) return { creations: [] };
  const rows = store.all<Row>(
    `SELECT ${ROW} FROM json_each(?) ids CROSS JOIN player p ON p.external_id = ids.value CROSS JOIN creation c INDEXED BY creation_player ON c.player = p.number WHERE listed = 1 ORDER BY c.number DESC LIMIT ?`,
    JSON.stringify(onBoardOf(store, player.id, "friends")),
    CREATIONS.list.most,
  );
  return { creations: cardsOf(store, rows) };
}

const decisionOf = (reported: number, state: State | null, decided: number | null) => (state === null ? "gone" : state === "down" ? "taken_down" : decided !== null && decided >= reported ? "kept" : "open");
const marksSaid = (store: Store, player: number): CreationMark[] =>
  store
    .all<Mark & { state: State | null; decided: number | null }>("SELECT m.code, played, liked, m.reason, reported, state, decided FROM creation_mark m LEFT JOIN creation c ON c.code = m.code WHERE m.player = ? ORDER BY m.code", player)
    .map(({ code, played, liked, reason, reported, state, decided }) => ({
      code, played: !!played, liked: !!liked,
      ...(reported !== null && { report: { reason: reason as CreationReason, at: iso(reported)!, decision: decisionOf(reported, state, decided) } }),
    }));
/** What a player did with the creations of others, and what became of each report. */
export function listMarks(store: Store, who: Who): Refusal | { marks: CreationMark[] } {
  const player = whoIs(store, who);
  return isRefused(player) ? player : { marks: marksSaid(store, player.number) };
}

/** Those that the index of the queue has: they wait, are held, or were reported since a person looked. */
const QUEUED = "(state IN ('waiting', 'held') OR reasons_json IS NOT NULL)";
/** What a person has to look at, the oldest first. What is shown or was taken down has the newest first. */
export function listQueue(store: Store, { state, limit, cursor }: CreationQueue): Refusal | { creations: Full[]; cursor?: string } {
  if (!partOf(store, "creations")) return off(store);
  const order: Order =
    state === "down"
      ? { from: `FROM creation c INDEXED BY creation_ends ${WITH_MAKER} WHERE ends IS NOT NULL`, by: [["ends", true], ["c.number", true]] }
      : state === "shown"
        ? { from: `FROM creation c ${WITH_MAKER} WHERE state = 'shown'`, by: [["c.number", true]] }
        : { from: `FROM creation c INDEXED BY creation_queue ${WITH_MAKER} WHERE ${QUEUED} AND ${state === "reported" ? "reasons_json IS NOT NULL" : `state = '${state}'`}`, by: [["changed", false], ["c.number", false]] };
  const { rows, ...next } = page(store, order, limit, cursor);
  return { creations: rows.map((row) => fullOf(store, row)), ...next };
}

const contentOf = (store: Store, { number }: Row) => store.all<{ content: string }>("SELECT content FROM creation WHERE number = ?", number)[0]!.content;
/** One with its content, as everybody can open it. With `who`, the maker opens their own in every state, also while creations are off. */
export function openOne(store: Store, code: string, who?: Who): Refusal | (Card & { content: string; contact: string | null }) {
  const viewer = who && whoIs(store, who);
  if (viewer && isRefused(viewer)) return viewer;
  const row = rowOf(store, code);
  const own = !!row && row.player === viewer?.number;
  if (!own && !partOf(store, "creations")) return off(store);
  if (!row || !(own || isOpen(row))) return no(store, { refused: "unknown_creation" });
  return { ...cardsOf(store, [row])[0]!, content: contentOf(store, row), contact: contactOf(store) };
}
/** One with its content, for the developer. */
export function readCreation(store: Store, code: string): Refusal | (Full & { content: string }) {
  if (!partOf(store, "creations")) return off(store);
  const row = rowOf(store, code);
  return row ? { ...fullOf(store, row), content: contentOf(store, row) } : no(store, { refused: "unknown_creation" });
}

const COUNTED = 10 * 60_000;
const shownOf = new WeakMap<Store, { at: number; n: number }>();
/** Numbers only, for the pages and an agent. How many are shown is counted at most once in 10 minutes. */
export function creationCounts(store: Store) {
  const setting = partOf(store, "creations");
  if (!setting) return { shown: 0, waiting: 0, held: 0, reported: 0, oldest_waiting_at: null, room_percent: 0 };
  let shown = shownOf.get(store);
  if (!shown || Date.now() >= shown.at + COUNTED) shownOf.set(store, (shown = { at: Date.now(), n: store.all<{ n: number }>("SELECT count(*) AS n FROM creation INDEXED BY creation_new WHERE listed = 1")[0]!.n }));
  const [counts] = store.all<{ waiting: number; held: number; reported: number; oldest: number | null }>(
    `SELECT ifnull(sum(state = 'waiting'), 0) AS waiting, ifnull(sum(state = 'held'), 0) AS held, ifnull(sum(reasons_json IS NOT NULL), 0) AS reported, min(iif(state = 'waiting', changed, NULL)) AS oldest FROM creation INDEXED BY creation_queue WHERE ${QUEUED}`,
  );
  const { oldest, ...rest } = counts!;
  return { shown: shown.n, ...rest, oldest_waiting_at: oldest, room_percent: roomUsed(store, setting).percent };
}
function roomUsed(store: Store, { room_mb }: CreationsSetting) {
  const [{ all, guests, told }] = store.all<{ all: number; guests: number; told: number }>('SELECT creation_bytes AS "all", creation_guest_bytes AS guests, creation_told AS told FROM meta') as [{ all: number; guests: number; told: number }];
  return { percent: Math.floor((Math.max(all, guests * 2) * 100) / (room_mb * MB)), told: !!told };
}
/** What to tell the owners, once: how full the room is, in percent, as `fullSaves` does. */
export function fullCreations(store: Store): number | null {
  const setting = partOf(store, "creations");
  if (!setting) return null;
  const { percent, told } = roomUsed(store, setting);
  return !told && percent >= TOLD_AT ? percent : null;
}
export const toldCreations = (store: Store, now: number) => store.change(now, () => store.all("UPDATE meta SET creation_told = 1"));

/* ---- Scores on a board with a list for each creation ---- */

/** Why such a board takes no score for this creation, or null. The rest of the event counts. */
export function noList(store: Store, player: number, { id }: Board, { creation, creation_version }: { creation?: string; creation_version?: number }): Reason | null {
  const open = openCreation(store, creation!);
  if (!open) return "unknown_creation";
  if (creation_version !== undefined && creation_version !== open.version) return "creation_changed";
  if (store.all("SELECT 1 FROM entry WHERE player = ? AND board IN (?, ?) AND period = ?", player, id, -id, creationPeriod(open)).length) return null;
  const [{ all }] = store.all<{ all: number }>('SELECT creation_entries AS "all" FROM meta') as [{ all: number }];
  if (all >= (playerOf(store, player).made ? CREATIONS.entries / 2 : CREATIONS.entries)) return "creations_full";
  return store.all<{ n: number }>("SELECT count(*) AS n FROM entry WHERE player = ? AND board IN (?, ?)", player, id, -id)[0]!.n >= CREATIONS.own_entries ? "creations_full" : null;
}

/** The list of a creation for a developer who corrects an entry, in every state. An older `version` has one until the alarm has taken it away. */
export const periodOfCode = (store: Store, code: string, version?: number) => {
  const row = rowOf(store, code);
  return row ? creationPeriod({ code, version: version ?? row.version }) : null;
};

/* ---- The AI check of a title. The object's alarm asks the model, as for names. It only lets one show, and never refuses or deletes. ---- */

export type Unseen = { number: number; changed: number; title: string };
/** Not those of a player whom the developer only keeps: they wait until that ends. */
const UNSEEN = "creation c INDEXED BY creation_look CROSS JOIN player p ON p.number = c.player WHERE look = 'due' AND restricted IS NULL";
/** When the next title is to be looked at, on our clock, or null. */
export const firstUnseen = (store: Store, pauses: Pauses) =>
  partOf(store, "creations")?.show === "after_check" && store.all(`SELECT 1 FROM ${UNSEEN} LIMIT 1`).length ? Math.max(0, pauses.full[2], pauses.broken, pauses.stopped) : null;
/** Takes the titles for this round. Each is a try, also when the round stops in the middle. Call it inside `store.change`. */
export const takeCreations = (store: Store, pauses: Pauses, most: number, now: number): Unseen[] =>
  most <= 0 || (firstUnseen(store, pauses) ?? Infinity) > now ? [] : store.all<Unseen>(`UPDATE creation SET looks = looks + 1 WHERE number IN (SELECT c.number FROM ${UNSEEN} ORDER BY c.number LIMIT ?) RETURNING number, changed, title`, most);
/** The check ends with the setting. What still waits for it waits for a person from now on, also when the check comes back. */
function endCheck(store: Store, now: number) {
  for (const { code } of store.all<{ code: string }>("UPDATE creation SET look = NULL, looks = 0 WHERE look = 'due' RETURNING code")) queue(store, "creation.waiting", { ...news(rowOf(store, code)!, now), why: "person" }, now);
}
/** What an answer does. It counts only for the title that was asked, and while the creation still waits for it. */
export function settleCreation(store: Store, { number, changed }: Unseen, said: Verdict | NoVerdict, now: number) {
  if (partOf(store, "creations")?.show !== "after_check") return; // The setting changed while the model answered.
  const [asked] = store.all<{ code: string; looks: number; restricted: number | null }>("SELECT code, looks, restricted FROM creation c CROSS JOIN player p ON p.number = c.player WHERE c.number = ? AND changed = ? AND look = 'due' AND state = 'waiting'", number, changed);
  if (!asked || asked.restricted !== null) return;
  // At a limit nothing was asked, so it is no try. The pause says when to go on.
  if (said === "full" || said === "spent" || said === "busy") return void store.all("UPDATE creation SET looks = looks - 1 WHERE number = ?", number);
  if (said === "broken" || said === "odd") {
    if (asked.looks < CREATIONS.tries) return;
    store.all("UPDATE creation SET look = NULL WHERE number = ?", number);
  } else store.all("UPDATE creation SET look = ?, state = ? WHERE number = ?", said, said === "ok" ? "shown" : "waiting", number);
  const row = rowOf(store, asked.code)!;
  if (said !== "ok") return queue(store, "creation.waiting", { ...news(row, now), why: "check" }, now);
  relist(store, row.player);
  queue(store, "creation.decided", { ...news(row, now), state: "shown", by: "check" }, now);
  tellMaker(store, row, "shown", now);
}

/* ---- What every way to delete, to merge and to end shares ---- */

type Creation = { number: number; code: string; version: number; bytes: number; guest: number };
const COLUMNS = "number, code, version, bytes, guest";
const roomOf = (rows: Pick<Creation, "bytes">[]) => rows.reduce((sum, { bytes }) => sum + Math.max(bytes, CREATIONS.least), 0);
const resize = (store: Store, all: number, guests: number) =>
  void ((all || guests) && store.all("UPDATE meta SET creation_bytes = max(0, creation_bytes + ?), creation_guest_bytes = max(0, creation_guest_bytes + ?)", all, guests));

/** Every way to delete creations. It gives back their room. Their entries and marks go later, in pieces: `creation_left`. */
export function dropCreations(store: Store, rows: Creation[]) {
  if (!rows.length) return;
  for (const { number, code, version } of rows) {
    store.all("INSERT INTO creation_left (period, marks) VALUES (?, 1) ON CONFLICT DO UPDATE SET marks = 1", creationPeriod({ code, version }));
    store.all("DELETE FROM creation WHERE number = ?", number);
  }
  resize(store, -roomOf(rows), -roomOf(rows.filter(({ guest }) => guest)));
}

/** A guest of a game who becomes a player who signed in: what they made no longer takes the room of guests. */
export function leaveGuestRoom(store: Store, player: number) {
  const rows = store.all<{ bytes: number }>("UPDATE creation SET guest = 0 WHERE player = ? AND guest = 1 RETURNING bytes", player);
  resize(store, 0, -roomOf(rows));
}

/** The one place that writes `listed`: whether public lists may have the creations of a player. It writes only what changes. */
export const relist = (store: Store, player: number) =>
  void store.all(
    `UPDATE creation SET listed = 1 - listed WHERE player = ?1 AND listed <> (state = 'shown' AND creation.hidden = 0 AND EXISTS (SELECT 1 FROM player WHERE number = ?1 AND player.hidden = 0 AND restricted IS NULL))`,
    player,
  );

const marksOf = (store: Store, player: number) => store.all<Mark>(`SELECT ${MARK} FROM creation_mark WHERE player = ?`, player);
/** Takes marks of one player away, with what they added to `likes`, to the `reports` that count and, for two marks of one person, to `plays`. */
function dropMarks(store: Store, player: number, marks: Mark[], twice = false) {
  for (const { code, played, liked, counted } of marks) {
    if (liked || counted || (twice && played)) store.all("UPDATE creation SET likes = max(0, likes - ?), reports = max(0, reports - ?), plays = max(0, plays - ?) WHERE code = ?", liked, counted, twice ? played : 0, code);
    store.all("DELETE FROM creation_mark WHERE player = ? AND code = ?", player, code);
  }
  if (marks.length) store.all("UPDATE meta SET creation_marks = max(0, creation_marks - ?)", marks.length);
}

/** The line that `player_gone` in schema.ts leaves when an older version deleted a player with creations or marks: the sums are wrong. */
const RECOUNT = "";
/** Works the sums out from what is there. */
function countAgain(store: Store) {
  store.all("UPDATE creation SET likes = (SELECT count(*) FROM creation_mark m WHERE m.code = creation.code AND liked = 1) WHERE likes <> (SELECT count(*) FROM creation_mark m WHERE m.code = creation.code AND liked = 1)");
  store.all(
    `UPDATE meta SET creation_bytes = (SELECT ifnull(sum(max(bytes, ?1)), 0) FROM creation), creation_guest_bytes = (SELECT ifnull(sum(max(bytes, ?1)), 0) FROM creation WHERE guest = 1),
       creation_marks = (SELECT count(*) FROM creation_mark), creation_entries = (SELECT count(*) FROM entry JOIN board ON board.id = abs(entry.board) WHERE settings_json ->> '$.creations' = 1)`,
    CREATIONS.least,
  );
}

/** Takes away one piece of what stands on lists that are gone, and says how much went. */
export function sweepLeft(store: Store, most: number) {
  const [left] = store.all<{ period: string; marks: number }>("SELECT period, marks FROM creation_left ORDER BY period LIMIT 1");
  if (!left) return 0;
  if (left.period === RECOUNT) {
    store.all("UPDATE creation SET reports = (SELECT count(*) FROM creation_mark m WHERE m.code = creation.code AND counted = 1) WHERE reports > (SELECT count(*) FROM creation_mark m WHERE m.code = creation.code AND counted = 1)");
    countAgain(store);
    store.all("DELETE FROM creation_left WHERE period = ?", RECOUNT);
    return 1;
  }
  let went = 0;
  for (const board of store.all<BoardRow>("SELECT id, key, title, settings_json FROM board WHERE settings_json ->> '$.creations' = 1").map(read))
    // Below 0 are the players who are hidden from everyone: hidden.ts.
    for (const id of [board.id, -board.id]) if (went < most) went += dropEntries(store, { ...board, id }, left.period, most - went);
  if (left.marks && went < most) {
    const code = left.period.split(".")[0]!;
    const marks = store.all("DELETE FROM creation_mark WHERE (player, code) IN (SELECT player, code FROM creation_mark WHERE code = ? LIMIT ?) RETURNING 1", code, most - went).length;
    if (marks) store.all("UPDATE meta SET creation_marks = max(0, creation_marks - ?)", marks);
    went += marks;
  }
  if (went < most) store.all("DELETE FROM creation_left WHERE period = ?", left.period);
  return went + 1; // Also an empty list is work that was done.
}

/** Whether the app may write nothing because of what it stores, and for no other reason. Then a share of the day says nothing, as there are no rows at all. */
const onlyStored = ({ rows, stops }: Room) => rows <= 0 && stops.some(({ product }) => product === "stored") && !stops.some(({ product }) => product === "rows_written");

/* ---- For an export and a restore ---- */

const text = z.string();
const at = z.iso.datetime();
const ms = (said: string | null) => (said === null ? null : Date.parse(said));
const flag = z.literal(true).optional();
const creationLine = z.strictObject({
  code: text, player: text, title: text, tags: z.array(text), version: z.int(), state: z.enum(["waiting", "shown", "held", "down"]), hidden: flag, plays: z.int(), likes: z.int(), reports: z.int(), reasons: z.record(text, z.int()).nullable(),
  kept: z.int().nullable(), look: text.nullable(), reason: text.nullable(), note: text.nullable(), decided_at: at.nullable(), made_at: at, changed_at: at, ends_at: at.nullable(), content: text,
});
const marksLine = z.strictObject({ creation_marks_of: text, marks: z.array(z.strictObject({ code: text, played: flag, liked: flag, reason: text.optional(), reported_at: at.optional(), counted: flag })) });
/** `creations_off`: the day when they were turned off, so that a restore gives nothing more time. */
const shape = z.union([z.strictObject({ creation: creationLine }), marksLine, z.strictObject({ creations_off: z.iso.date() })]);
const LINES = 20; // Creations in one piece of an export: 1.3 MB at most.
/** When all of them go, while they are off, or null. */
export function creationsEnd(store: Store) {
  const [{ off, bytes }] = store.all<{ off: string | null; bytes: number }>("SELECT creations_off AS off, creation_bytes AS bytes FROM meta") as [{ off: string | null; bytes: number }];
  return off === null || !bytes || partOf(store, "creations") ? null : iso(Date.parse(off) + CREATIONS_OFF_DAYS * DAY);
}
/** How many of them a person has to look at, for the navigation. */
export const creationsToSee = (store: Store) => (partOf(store, "creations") ? store.all<{ n: number }>(`SELECT count(*) AS n FROM creation INDEXED BY creation_queue WHERE ${QUEUED}`)[0]!.n : 0);

const offSince = (store: Store) => store.all<{ off: string | null }>("SELECT creations_off AS off FROM meta")[0]!.off;

export const creationsLife: PartLife = {
  check(store, _sent, after, now, copied) {
    if (copied) return null;
    const lists = after.boards.filter(({ creations }) => creations);
    if (lists.length > CREATIONS.boards)
      return { refused: "bad_request", board: lists.at(-1)!.key, issues: [{ field: "boards.creations", message: `An app has at most ${CREATIONS.boards} boards with \`creations\`.` }] };
    const named = after.ladders.find(({ board }) => lists.some(({ key }) => key === board));
    if (named) return plainBoard(after, named.board);
    // The day when they were turned off, by the app's clock. On again before the end, everything is back.
    const [is, was] = [after.parts.creations ?? null, partOf(store, "creations")];
    const writes: (() => void)[] = [];
    if (!is !== !was) writes.push(() => void store.all("UPDATE meta SET creations_off = ?", is ? null : dateOf(now)));
    if (is && is.show !== "after_check" && is.show !== was?.show) writes.push(() => endCheck(store, now));
    if (is && is.room_mb !== was?.room_mb) writes.push(() => void store.all("UPDATE meta SET creation_told = 0 WHERE creation_told = 1"));
    return writes.length ? { writes } : null;
  },
  settings: {
    creations: {
      words(value) {
        if (!value) return `Players share nothing that they built. What they had shared is deleted ${CREATIONS_OFF_DAYS} days after creations were turned off.`;
        const { from, show, contact, tags, reports, room_mb } = value;
        return [
          `Players can share what they build, such as levels. ${{ server: "Only your server publishes them.", signed_in: "Players who signed in can publish them from the game.", everyone: "All players can publish them from the game, also guests." }[from]}`,
          { at_once: "Others see a new one at once.", after_check: "An AI model looks at the title first. Others see it when the title is fine, or when a person says yes.", after_person: "Others see it when a person says yes." }[show],
          "Nobody checks what is in a creation.",
          `It is out of sight once ${reports} signed-in players reported it, until a person decides.`,
          `Anybody can write about one at ${contact}.`,
          tags.length ? `The tags are ${tags.map(({ key }) => `\`${key}\``).join(", ")}.` : "",
          `All of them together have ${room_mb} MB.`,
        ].filter(Boolean).join(" ");
      },
    },
  },
  remove(store, player) {
    dropMarks(store, player, marksOf(store, player)); // `plays` stays: they did play.
    dropCreations(store, store.all<Creation>(`SELECT ${COLUMNS} FROM creation WHERE player = ?`, player));
  },
  merge(store, guest, stays) {
    const [account] = store.all<{ device: number }>("SELECT device FROM player WHERE number = ?", stays);
    if (account!.device !== 1) leaveGuestRoom(store, guest);
    if (store.all("UPDATE creation SET player = ? WHERE player = ? RETURNING 1", stays, guest).length) relist(store, stays);
    // Nobody marks their own.
    const isOwn = new Set(store.all<{ code: string }>("SELECT code FROM creation WHERE player = ?", stays).map(({ code }) => code));
    const apart = (marks: Mark[]) => Object.groupBy(marks, ({ code }) => (isOwn.has(code) ? "own" : "others"));
    const [theirs, mine] = [apart(marksOf(store, guest)), apart(marksOf(store, stays))];
    dropMarks(store, guest, theirs.own ?? []);
    dropMarks(store, stays, mine.own ?? []);
    const own = new Map((mine.others ?? []).map((mark) => [mark.code, mark]));
    for (const mark of theirs.others ?? []) {
      const both = own.get(mark.code);
      if (!both) {
        store.all("UPDATE creation_mark SET player = ? WHERE player = ? AND code = ?", stays, guest, mark.code);
        continue;
      }
      // What only one of them did stays counted, and what both did counts once. The older report stands.
      const older = both.reported !== null && (mark.reported === null || both.reported <= mark.reported) ? both : mark;
      dropMarks(store, guest, [{ ...mark, played: Math.min(mark.played, both.played), liked: Math.min(mark.liked, both.liked), counted: Math.min(mark.counted, both.counted) }], true);
      store.all(
        "UPDATE creation_mark SET played = ?, liked = ?, reason = ?, reported = ?, counted = ? WHERE player = ? AND code = ?",
        Math.max(mark.played, both.played), Math.max(mark.liked, both.liked), older.reason, older.reported, Math.max(mark.counted, both.counted), stays, mark.code,
      );
    }
    // The later day, and of one day both counts together.
    store.all(
      `UPDATE player SET creation_day = g.day, creation_writes = g.writes + iif(creation_day IS g.day, creation_writes, 0), creation_reports = g.reports + iif(creation_day IS g.day, creation_reports, 0)
       FROM (SELECT creation_day AS day, creation_writes AS writes, creation_reports AS reports FROM player WHERE number = ?) AS g WHERE number = ? AND g.day >= ifnull(creation_day, '')`,
      guest,
      stays,
    );
  },
  // Those that were taken down long enough ago, by the index, and all of them some time after they were turned off.
  clean(store, now) {
    const off = offSince(store);
    const all = off !== null && off <= dateOf(now - CREATIONS_OFF_DAYS * DAY);
    const rows = store.all<Creation>(`SELECT ${COLUMNS} FROM creation ${all ? "" : "WHERE ends <= ?"} LIMIT ${PIECE}`, ...(all ? [] : [now]));
    dropCreations(store, rows);
    return rows.length === PIECE;
  },
  copy(store, player) {
    const creations = store.all<{ code: string; title: string; tags_json: string; version: number; state: State; hidden: number; plays: number; likes: number; reports: number; look: string | null; reason: string | null; note: string | null; made: number; changed: number; ends: number | null; content: string }>(
      "SELECT code, title, tags_json, version, state, hidden, plays, likes, reports, look, reason, note, made, changed, ends, content FROM creation WHERE player = ? ORDER BY number",
      player,
    );
    const marks = marksSaid(store, player);
    return {
      ...(creations.length && { creations: creations.map(({ tags_json, hidden, made, changed, ends, ...row }) => ({ ...row, hidden: !!hidden, tags: JSON.parse(tags_json) as string[], made_at: iso(made), changed_at: iso(changed), ...(ends !== null && { ends_at: iso(ends) }) })) }),
      ...(marks.length && { creation_marks: marks }),
    };
  },
  playerLines(store, player) {
    const marks = marksOf(store, player);
    if (!marks.length) return [];
    const [{ id }] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) as [{ id: string }];
    return [{ creation_marks_of: id, marks: marks.map(({ code, played, liked, reason, reported, counted }) => ({ code, ...(played && { played: true }), ...(liked && { liked: true }), ...(reported !== null && { reason, reported_at: iso(reported) }), ...(counted && { counted: true }) })) }];
  },
  appLines(store, after) {
    const off = after === null ? offSince(store) : null;
    const rows = store.all<Record<"number" | "version" | "hidden" | "plays" | "likes" | "reports" | "made" | "changed", number> & Record<"code" | "player" | "title" | "tags_json" | "state" | "content", string> & Record<"kept" | "decided" | "ends", number | null> & Record<"reasons_json" | "look" | "reason" | "note", string | null>>(
      `SELECT c.number, code, external_id AS player, title, tags_json, version, state, c.hidden, plays, likes, reports, reasons_json, kept, look, reason, note, decided, made, changed, ends, content FROM creation c ${WITH_MAKER} WHERE c.number > ? ORDER BY c.number LIMIT ?`,
      Number(after ?? 0),
      LINES,
    );
    return {
      lines: [
        ...(off === null ? [] : [{ creations_off: off }]),
        // `code` stands first: a restore reads it without the rest of the line.
        ...rows.map(({ number: _, code, player, title, tags_json, hidden, reasons_json, decided, made, changed, ends, ...row }) => ({
          creation: { code, player, title, tags: JSON.parse(tags_json), ...(hidden && { hidden: true }), reasons: JSON.parse(reasons_json ?? "null"), decided_at: iso(decided), made_at: iso(made), changed_at: iso(changed), ends_at: iso(ends), ...row },
        })),
      ],
      next: rows.length === LINES ? String(rows.at(-1)!.number) : null,
    };
  },
  shapes: [shape],
  // `sweep` does the counts. A line about a player who is not here brings nothing.
  restore(store, line) {
    const read = shape.safeParse(line);
    if (!read.success) return false;
    const said = read.data;
    if ("creations_off" in said) {
      if (!partOf(store, "creations")) store.all("UPDATE meta SET creations_off = ? WHERE creations_off IS NULL", said.creations_off);
    } else if ("creation" in said) {
      const { code, player: id, title, tags, version, state, hidden, plays, likes, reports, reasons, kept, look, reason, note, decided_at, made_at, changed_at, ends_at, content } = said.creation;
      const player = numberOf(store, id);
      if (player === undefined || store.all("SELECT 1 FROM deleted WHERE hash = ?", goneHash(store, code)).length) return true;
      store.all(
        `INSERT INTO creation (code, player, title, tags_json, version, state, hidden, guest, plays, likes, reports, reasons_json, kept, look, reason, note, decided, made, changed, ends, bytes, content)
         SELECT ?, number, ?, ?, ?, ?, ?, device = 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM player WHERE number = ? ON CONFLICT DO NOTHING`,
        code, title, JSON.stringify(tags), version, state, Number(!!hidden), plays, likes, reports, reasons && JSON.stringify(reasons), kept, look, reason, note, ms(decided_at), ms(made_at), ms(changed_at), ms(ends_at), bytesOf(content), content, player,
      );
    } else {
      const player = numberOf(store, said.creation_marks_of);
      if (player === undefined) return true;
      for (const { code, played, liked, reason, reported_at, counted } of said.marks)
        store.all("INSERT INTO creation_mark (player, code, played, liked, reason, reported, counted) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, code, Number(!!played), Number(!!liked), reason ?? null, ms(reported_at ?? null), Number(!!counted));
    }
    return true;
  },
  sweep(store, now) {
    // One can be deleted while the restore runs.
    for (let after = 0; ; ) {
      const rows = store.all<Creation>(`SELECT ${COLUMNS} FROM creation WHERE number > ? ORDER BY number LIMIT 1000`, after);
      dropCreations(store, rows.filter(({ code }) => store.all("SELECT 1 FROM deleted WHERE hash = ?", goneHash(store, code)).length));
      if (rows.length < 1000) break;
      after = rows.at(-1)!.number;
    }
    // Scores and marks whose creation or version is not here go as those of a deleted one.
    store.all(
      `INSERT INTO creation_left (period, marks) SELECT DISTINCT period, 0 FROM entry JOIN board ON board.id = abs(entry.board)
       WHERE settings_json ->> '$.creations' = 1 AND NOT EXISTS (SELECT 1 FROM creation WHERE code = substr(period, 1, 8) AND code || '.' || version = period) ON CONFLICT DO NOTHING`,
    );
    store.all("INSERT INTO creation_left (period, marks) SELECT DISTINCT code || '.0', 1 FROM creation_mark m WHERE NOT EXISTS (SELECT 1 FROM creation c WHERE c.code = m.code) ON CONFLICT DO NOTHING");
    // A person can have decided after the marks were copied.
    store.all("UPDATE creation_mark SET counted = 0 WHERE counted = 1 AND EXISTS (SELECT 1 FROM creation c WHERE c.code = creation_mark.code AND (reports = 0 OR decided >= reported))");
    countAgain(store);
    // Building is a sign of life, and its day is in no copy.
    for (const { player, changed } of store.all<{ player: number; changed: number }>("SELECT player, max(changed) AS changed FROM creation GROUP BY player")) {
      const day = dateOf(changed - store.offset);
      store.all("UPDATE player SET creation_day = ?1, creation_writes = 0, creation_reports = 0 WHERE number = ?2 AND ifnull(creation_day, '') < ?1", day, player);
      relist(store, player);
    }
    // What came back while they are off gets its end now, when it has none.
    if (!partOf(store, "creations")) store.all("UPDATE meta SET creations_off = ? WHERE creations_off IS NULL AND creation_bytes > 0", dateOf(now));
  },
  // The rows of what is gone go in the share of this part, so a large deletion can take more than a day. When only stored data stops the app, they go at once: that is what gives it room again.
  due(store, now) {
    if (!store.all("SELECT 1 FROM creation_left LIMIT 1").length) return null;
    return !store.room || onlyStored(store.room) || hasShare(store, "creations", store.now()) ? now : (Math.floor(now / DAY) + 1) * DAY;
  },
  work(store, _now, room) {
    if (!room || !store.all("SELECT 1 FROM creation_left LIMIT 1").length) return 0;
    if (onlyStored(room))
      return store.change(store.now(), () => {
        const went = sweepLeft(store, PIECE);
        store.waive();
        return went;
      });
    if (!hasShare(store, "creations", store.now())) return 0;
    const said = partCall(store, room, "creations", "server", store.now(), () => ({ went: sweepLeft(store, PIECE) }));
    return isRefused(said) ? 0 : said.went;
  },
};
