import { z } from "zod";
import { INBOX_DAYS } from "../end-dates";
import type { InboxMessage, MessageGift, MessagesSent } from "../contract";
import { drawingAt, pictureIn } from "../looks";
import { MESSAGE_LIMITS, MOST_NAMES, type On, TRIGGER, USUAL, fillText, isAwaited, namesInTexts, needsNews, needsOwn } from "../messages";
import { type FeedbackInput, type MessageSend, NO_CONTACT, type PlayerMessage, type Setup, type TemplateInput, hasContact, moment, written } from "../schemas";
import { type Texts, textIn } from "../texts";
import type { Room } from "../guard";
import { type Board, boardFor, foreign, plainBoard } from "./board";
import { counterValue } from "./counter";
import { HOUR, hasPeriods, iso } from "./day";
import { aboutPerson } from "./friends";
import { type Gave, cannotGive, giveAll } from "./items";
import { type Holder, USUAL_MESSAGES, callerNumber, hasShare, no, ownCall, partCall } from "./made";
import { newsBy, newsFor, newsLife, setSoon, soonNews } from "./news";
import { queue } from "./outbox";
import { type Listed, type Joins, type PartLife, type Whole, partOf } from "./parts";
import { planPush, pushInWords } from "./push";
import { endOf } from "./period";
import { type Entry, type Refusal, oneCall } from "./score";
import { type Refused, type Rules, rulesOf, timesOf } from "./setup";
import { DAY, type Store, numberOf } from "./store";
import { type Spot, placed, standing } from "./view";

/** The messages that a player finds in the game, and what they chose about them. News for everybody is in news.ts. */

/** Lines in one inbox. */
export const MOST_LINES = MESSAGE_LIMITS.inbox;
const PIECE = 5000; // Rows of one step of the clean-up.
/** The inbox of each player is looked at once in so many days. No read shows a line that ended, so a late clean-up shows nothing. */
const WALK_DAYS = 7;

/** What a message shows. `title` is null for an answer. */
export type Look = { title: Texts | null; text: Texts; picture: string | null; icon: string | null; group: string | null; sound?: false };
/** A text of the developer, and what it is for. `of`: only for this streak, board or moment. Without it, for all of its kind. `title` is its key, because its own title can have several languages. `banner` is what a save calls `picture`, so that every look at the pictures of a setup finds it. */
export type Template = Listed & { on: On; of?: string | null; says?: { title: Texts; text: Texts }; data?: object | null; banner?: string | null; icon?: string | null; group?: string | null; ends_hours?: number | null; top?: number | null; hours_before?: number | null } & OfPush;
/** `to` left out is the inbox only. `friend` stands for the name of a friend at Apple and Google. */
type OfPush = Pick<TemplateInput, "to" | "friend" | "sound" | "every_hours" | "after_days">;
/**
 * One line for a player. `of`: the key of what it is about, the moment of a room, a tournament or a creation, or the key of the template that a rule names. `key`: a newer line with it takes the place of the older one.
 * `data` is for the game, and has no name of a player. The texts can use `place`, `level` and `days` from it, and for a room and a tournament also `title`. `about`: our number of another player, whom the text may name. `ends`: Infinity when only the template and the setting say it. `loud`: it may ring on a device.
 */
export type Tell = { player: number; kind: On; of?: string; key: string; data: object | null; ends: number; loud: boolean; about?: number };

/** A template as it is kept, and as a save has it, with the fields in the order of the schema. */
export const keptTemplate = ({ title, text, picture, top, hours_before, ...one }: TemplateInput) => ({ ...one, title: one.key, says: { title, text }, banner: picture, top: top ?? null, hours_before: hours_before ?? null });
const sentTemplate = ({ key, on, of, says, data, banner, icon, group, ends_hours, top, hours_before, to, friend, sound, every_hours, after_days, off }: Omit<Template, "id">) => ({
  key, on, of: of ?? null, title: says?.title ?? key, text: says?.text ?? key, data: data ?? null, picture: banner ?? null, icon: icon ?? null, group: group ?? null, ends_hours: ends_hours ?? null,
  ...(top && { top }), ...(hours_before && { hours_before }),
  ...(to && { to }), ...(friend && { friend }), ...(sound !== undefined && { sound }), ...(every_hours !== undefined && { every_hours }), ...(after_days && { after_days }), off,
});
/** All templates in their order. The first one that fits is taken. */
function inOrder({ templates, parts }: Rules): Template[] {
  const order = parts.messages?.order ?? [];
  const at = ({ key }: Template) => (order.includes(key) ? order.indexOf(key) : order.length);
  return [...(templates as Template[])].sort((a, b) => at(a) - at(b));
}
/** Its place in that order. A message without one comes first: somebody wrote it for this player. */
export const rankOf = (store: Store, key: string | null) => (key === null ? -1 : inOrder(rulesOf(store)).findIndex((one) => one.key === key));
/** For the page of the app, which also shows them while messages are off, because the switch brings them back. */
export const describeTemplates = (setup: Rules) => inOrder(setup).map((one) => ({ ...sentTemplate(one), reads: templateInWords(one) }));
const fits = (one: Template, kind: On, of?: string) => !one.off && one.on === kind && (of === undefined || (kind === "rule" || kind === "server" || kind === "come_back" ? one.key === of : one.of === of || (one.of == null && !needsOwn(kind, of))));
/** The template for this, or undefined. */
export const templateFor = (store: Store, kind: On, of?: string) => (hasTemplate(store, kind, of) ? inOrder(rulesOf(store)).find((one) => fits(one, kind, of)) : undefined);
export const lookOf = (one: Template): Look => ({ title: one.says?.title ?? one.key, text: one.says?.text ?? one.key, picture: one.banner ?? null, icon: one.icon ?? null, group: one.group ?? null, ...(one.sound === false && { sound: false }) });

/** Whether the app has a text for this. It is asked before anything is read or written for a message, and answers from memory. Never on trial, so a replay and a simulation tell nobody. */
export const hasTemplate = (store: Store, kind: On, of?: string): boolean =>
  store.extras && !store.onTrial && partOf(store, "messages") !== null && (rulesOf(store).templates as Template[]).some((one) => fits(one, kind, of));

const inboxDays = (store: Store) => partOf(store, "messages")?.inbox_days ?? USUAL.inbox_days;
export const languagesOf = (store: Store) => partOf(store, "languages") ?? ["en"];

/* ---- One line. ---- */

type Row = { id: number; kind: string; key: string | null; template: string | null; about: number | null; values_json: string | null; texts_json: string | null; data_json: string | null; gift_json: string | null; taken: number | null; ends: number };
const COLUMNS = "id, kind, key, template, about, values_json, texts_json, data_json, gift_json, taken, ends";
type Line = { kind: string; key: string | null; template?: string; about?: number; values?: Record<string, string | number>; look?: Look; data?: object | null; gift?: MessageGift[] | null; ends: number };
const json = (value: object | null | undefined) => (value ? JSON.stringify(value) : null);
export const parsed = <Value>(text: string | null) => (text === null ? null : (JSON.parse(text) as Value));

/**
 * Writes a line that shows from `from` on, in the place of the one with its key, and gives its number. Null when the inbox is full of gifts that nobody took.
 * One that shows later leaves the line that players see now: a line that goes away would say when something happened. The read shows the newest of one key only.
 */
function put(store: Store, player: number, line: Line, from: number, now: number): number | null {
  // Those of its key that the one of now hides. Nobody sees them again, and they would push out what players do see.
  if (line.key !== null) store.all("DELETE FROM inbox WHERE player = ?1 AND key = ?2 AND id < (SELECT max(id) FROM inbox WHERE player = ?1 AND key = ?2 AND id <= ?3 AND ends > ?3)", player, line.key, now);
  const all = store.all<{ id: number; key: string | null; ends: number; open: number }>("SELECT id, key, ends, gift_json IS NOT NULL AND taken IS NULL AS open FROM inbox WHERE player = ? ORDER BY id", player);
  const old = line.key === null ? undefined : all.find(({ id, key }) => key === line.key && (from <= now || id > now));
  const drop = old ?? (all.length < MOST_LINES ? undefined : (all.find(({ ends }) => ends <= now) ?? all.find(({ open }) => !open)));
  if (!drop && all.length >= MOST_LINES) return null;
  if (drop) store.all("DELETE FROM inbox WHERE player = ? AND id = ?", player, drop.id);
  const taken = new Set(all.map(({ id }) => id));
  let id = from;
  while (taken.has(id)) id++;
  store.all(
    `INSERT INTO inbox (player, ${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    player, id, line.kind, line.key, line.template ?? null, line.about ?? null, json(line.values), json(line.look), json(line.data), json(line.gift), line.ends,
  );
  return id;
}

/** An uploaded picture or a drawing of ours as an address that a game can load. */
export const shownLook = (store: Store, { title, text, picture, icon, group }: Look, values: Record<string, string | number>, language: string | null) => {
  const says = (one: Texts) => fillText(textIn(one, language, languagesOf(store)), values);
  const at = (named: string | null) => (named === null ? null : pictureIn(named) === null ? drawingAt(store.origin, named) : `${store.origin}/picture/${pictureIn(named)}`);
  return { title: title === null ? null : says(title), text: says(text), picture: at(picture), icon: at(icon), group };
};

/** A line as a player sees it, or null when there is nothing to see: the other player is no friend any more, or the counter is not full. */
function shown(store: Store, player: number, row: Row, language: string | null, read_to: number, now: number): InboxMessage | null {
  const template = row.template === null ? undefined : (rulesOf(store).templates as Template[]).find(({ key }) => key === row.template);
  const look = parsed<Look>(row.texts_json) ?? (template && lookOf(template));
  if (!look) return null;
  const person = row.about === null ? null : aboutPerson(store, player, row.about, row.kind, now);
  if (row.about !== null && !person) return null;
  const data = parsed<Record<string, unknown>>(row.data_json);
  if (row.kind === "counter.full") {
    const counter = rulesOf(store).counters.find(({ key }) => key === data?.counter);
    if (!counter || counterValue(store, counter, player, now) < counter.most) return null; // Something was taken from it since.
  }
  const { title, text, picture, icon, group } = shownLook(store, look, { ...parsed<Record<string, string | number>>(row.values_json), ...(person && { friend: person.label }) }, language);
  return {
    id: row.id, kind: row.kind, title, text, data: template?.data || data ? { ...template?.data, ...data } : null, picture, icon, group,
    gift: parsed<MessageGift[]>(row.gift_json), taken: row.taken !== null, ends: iso(row.ends), read: row.id <= read_to, about: person?.handle ?? null,
  };
}

export const toldOf = (store: Store, player: number) => store.all<Told>("SELECT language, zone, push, news, off_json, read_to, day, sent, awaited, said_json FROM told WHERE player = ?", player)[0];
export const offOf = (told: { off_json: string | null } | undefined) => parsed<string[]>(told?.off_json ?? null) ?? [];

/** Says a line to the game at once, when the player is in it. */
function sayLine(store: Store, player: number, id: number, now: number) {
  const [who] = store.all<{ handle: string }>("SELECT handle FROM player WHERE number = ?", player);
  if (!who || !store.isHere(who.handle)) return;
  const told = toldOf(store, player);
  const message = shown(store, player, store.all<Row>(`SELECT ${COLUMNS} FROM inbox WHERE player = ? AND id = ?`, player, id)[0]!, told?.language ?? null, told?.read_to ?? 0, now);
  if (message) store.note(who.handle, message);
}

/* ---- What the rest of the app calls. These never throw and never refuse: what sets them off counts in any case. Call them only inside `store.change`. They write only in `store.under("messages", ...)`. ---- */

/** The key of a request from this player. A merge changes it with `about`. */
export const friendKey = (player: number) => `friend ${player}`;

/** Writes the line. Who is in the game hears it at once. */
export const tell = (store: Store, line: Tell, now: number): void => send(store, line, now, now);
/** The same at a later moment. Nobody hears it live, and no read shows it before. */
export const later = (store: Store, line: Tell, due: number, now: number): void => send(store, line, due, now);

function send(store: Store, { player, kind, of, key, data, ends, about, loud }: Tell, due: number, now: number) {
  if (store.quiet) return;
  const template = templateFor(store, kind, of);
  if (!template) return;
  if (!hasShare(store, "messages", now, isAwaited(kind, of) ? 100 : USUAL_MESSAGES)) return store.refuse("share_used");
  const [who] = store.all<{ restricted: number; off_json: string | null }>("SELECT restricted IS NOT NULL AS restricted, off_json FROM player LEFT JOIN told ON told.player = number WHERE number = ?", player);
  if (!who || who.restricted || offOf(who).includes(template.key)) return;
  const until = Math.min(ends, due + (template.ends_hours ? template.ends_hours * HOUR : inboxDays(store) * DAY));
  if (until <= due) return;
  const more = TRIGGER[kind].of instanceof Array ? { ...data, what: of } : data;
  store.under("messages", () => {
    const [inbox, push] = [!template.to || template.to.includes("inbox"), template.to?.includes("push")];
    const values = valuesOf(store, kind, of, data);
    const id = inbox ? put(store, player, { kind, key, template: template.key, about, values, data: more, ends: until }, due, now) : null;
    if (inbox && id === null) return; // Full of gifts.
    if (id !== null && due <= now) sayLine(store, player, id, now);
    if (push && loud) planPush(store, { player, kind, of, key, template: template.key, line: id, values, data: more, about, ends: until }, due, now);
  });
}

/** What fills the names of a template, but for the name of another player, which is looked up when the line is read. */
function valuesOf(store: Store, kind: On, of: string | undefined, data: object | null): Record<string, string | number> {
  const { place, level, days, title, rule, kind: match } = (data ?? {}) as Record<string, string | number | undefined>;
  const known = title ?? (kind === "room" ? rulesOf(store).rooms.find(({ key }) => key === match)?.title : titleOf(store, kind, kind === "rule" ? String(rule) : of));
  return Object.fromEntries(Object.entries({ title: known, place, level, days }).filter((one): one is [string, string | number] => one[1] !== undefined && one[1] !== null));
}
export function titleOf(store: Store, kind: On, key: string | undefined) {
  const list = kind === "rule" ? "rules" : TRIGGER[kind].of;
  if (key === undefined || typeof list !== "string") return undefined;
  return list === "boards" ? boardFor(store, key)?.title : (rulesOf(store)[list as "streaks"] as Listed[]).find((one) => one.key === key)?.title;
}

/** Takes back a line, and what waits to ring for it. */
export function untell(store: Store, player: number, key: string): void {
  store.under("messages", () => {
    store.all("DELETE FROM inbox WHERE player = ? AND key = ?", player, key);
    store.all("DELETE FROM push WHERE player = ? AND key = ?", player, key);
  });
}

/** Periods whose places still get their line. In no copy. */
const CLOSING = "closing";
type Closing = { board: string; period: string; from?: Spot };
const closingOf = (store: Store) => store.kv.get<Closing[]>(CLOSING) ?? [];
const setClosing = (store: Store, list: Closing[]) => void (list.length ? store.kv.put(CLOSING, list) : store.kv.delete(CLOSING));
const MOST_CLOSING = 1000;

/** A period closed: everybody in it who has a place that the template asks for gets a line. There can be many, so it only notes the board and the period, and `work` goes on. */
export function tellClosed(store: Store, board: Board, period: string, _now: number): void {
  const all = closingOf(store);
  if (all.length < MOST_CLOSING) setClosing(store, [...all, { board: board.key, period }]);
}
const AT_ONCE = 100; // Lines of one change.
/** The next places of the first of them, as far as the share goes: the rest waits for the next day. Says how many players it looked at. */
function tellPlaces(store: Store, now: number) {
  const [first, ...rest] = closingOf(store);
  if (!first) return 0;
  const board = boardFor(store, first.board);
  const template = templateFor(store, "period.closed", first.board);
  const { list, next } = board && template ? placed(store, board, { periods: [first.period] }, AT_ONCE, first.from) : { list: [], next: null };
  const top = template?.top ?? USUAL.top;
  for (const [i, { number, place }] of list.entries()) {
    if (!hasShare(store, "messages", now, USUAL_MESSAGES)) {
      const [last] = i ? store.all<Spot>("SELECT score, tiebreak, player FROM entry WHERE board = ? AND period = ? AND player = ?", board!.id, first.period, list[i - 1]!.number) : [first.from];
      setClosing(store, [{ ...first, from: last }, ...rest]);
      return 1 + i;
    }
    if (place <= top) tell(store, { player: number, kind: "period.closed", of: first.board, key: `place ${first.board}`, data: { board: first.board, period: first.period, place }, ends: Infinity, loud: true }, now);
  }
  const more = next && !list.some(({ place }) => place > top);
  setClosing(store, more ? [{ ...first, from: next }, ...rest] : rest);
  return 1 + list.length;
}

/** How many friends hear of one score. */
const NEAREST = 3;
/** A line about a friend's score shows from the next of these hours of the UTC day that is an hour away or more. Sooner would say when the friend plays, also of one who hides it. */
const PASSED_EVERY = 6 * HOUR;

/** A new best on a board: the friends that it passed get a line, later. `old` is what stood before. */
export function tellPassed(store: Store, player: number, board: Board, old: Entry | null, entry: Entry, now: number): void {
  const template = templateFor(store, "friend.passed", board.key);
  if (!template || (hasPeriods(board.settings) && endOf(board.settings, entry.period) <= now)) return;
  // Whoever is not on public boards is named to nobody by their score.
  if (!store.all("SELECT 1 FROM player WHERE number = ? AND hidden = 0 AND restricted IS NULL", player).length) return;
  const passed = store.all<{ number: number }>(
    `SELECT number FROM bond CROSS JOIN entry ON entry.player = bond.other AND board = ? AND period = ? CROSS JOIN player ON number = bond.other
     WHERE bond.player = ? AND kind = 'friend' AND score < ? AND score >= ? AND restricted IS NULL ORDER BY score DESC, number LIMIT ?`,
    board.id, entry.period, player, entry.score, old?.period === entry.period ? old.score : -Number.MAX_SAFE_INTEGER, NEAREST,
  );
  if (!passed.length) return;
  const { place } = standing(store, board, entry.period, { ...entry, player });
  if (place === null) return; // Below what the board lists.
  const due = Math.ceil((now + HOUR) / PASSED_EVERY) * PASSED_EVERY;
  for (const { number } of passed) later(store, { player: number, kind: "friend.passed", of: board.key, key: `passed ${board.key}`, data: { board: board.key, period: entry.period, place }, ends: Infinity, loud: true, about: player }, due, now);
}

/** The moment of a news comes. `ref` is the one of the timer `soon`: the trigger, a space, and the key of the board or the item. */
export const tellSoon = (store: Store, ref: string, due: number, now: number): void => soonNews(store, ref, due, now);

/* ---- What a player does. ---- */

export type InboxOf = { id: string } | { holder: Holder };
/** Our number of the player of a call, or why there is none. */
export function playerOf(store: Store, who: InboxOf): number | Refusal {
  const player = callerNumber(store, who);
  return player ?? no(store, { refused: "id" in who ? "no_player" : "bad_player_secret" });
}
/** A change that a player makes, or their developer's server for them. */
export const playerWrites = <Said>(store: Store, who: InboxOf, player: number, budget: Room, now: number, run: () => Said): Said | Refusal =>
  "id" in who ? partCall(store, budget, "messages", "server", now, run) : ownCall(store, player, budget, now, run);

export function linesOf(store: Store, player: number, language: string | null, now: number): InboxMessage[] {
  const read_to = toldOf(store, player)?.read_to ?? 0;
  const keys = new Set<string>();
  return store
    .all<Row>(`SELECT ${COLUMNS} FROM inbox WHERE player = ? AND id <= ? AND ends > ? ORDER BY id DESC`, player, now, now)
    .filter(({ key }) => key === null || (!keys.has(key) && keys.add(key)))
    .flatMap((row) => shown(store, player, row, language, read_to, now) ?? []);
}
function inboxOf(store: Store, player: number, language: string | null, now: number) {
  const [messages, news] = [linesOf(store, player, language, now), newsFor(store, player, language, now)];
  return { unread: [...messages, ...news].filter(({ read }) => !read).length, messages, news };
}
export const unreadOf = (store: Store, player: number, now: number) => inboxOf(store, player, null, now).unread;
/** All that stands in an inbox, newest first, with the news. It goes on while messages are off, for what is left. */
export function readInbox(store: Store, who: InboxOf, language: string | null, now: number) {
  const player = playerOf(store, who);
  return typeof player === "number" ? inboxOf(store, player, language, now) : player;
}

/** Everything up to `to` is read, or all that the player can see now. Not up to this moment: what comes in the same millisecond is new. It writes nothing when nothing was unread. */
export function readUpTo(store: Store, who: InboxOf, to: number | undefined, budget: Room, now: number): Refusal | { unread: number } {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  if (partOf(store, "messages") === null) return no(store, { refused: "part_off", part: "messages" });
  const { unread, messages, news } = inboxOf(store, player, null, now);
  const until = Math.min(to ?? Math.max(0, ...messages.map(({ id }) => id), ...news.map(({ starts }) => Date.parse(starts))), now);
  if (!unread || until <= (toldOf(store, player)?.read_to ?? 0)) return { unread };
  return playerWrites(store, who, player, budget, now, () => {
    store.all("INSERT INTO told (player, read_to) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET read_to = excluded.read_to", player, until);
    return { unread: inboxOf(store, player, null, now).unread };
  });
}

/** A player deletes a line. No budget stops it, and one that is not there writes nothing. */
export function removeMessage(store: Store, who: InboxOf, id: number, now: number): Refusal | { removed: boolean } {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  const [row] = store.all<{ key: string | null }>("SELECT key FROM inbox WHERE player = ? AND id = ? AND id <= ? AND ends > ?", player, id, now, now);
  if (!row) return { removed: false };
  return store.change(now, () => {
    // Its push goes quietly at its turn, and counts as if it had rung (push.ts). The numbers would tell the developer's server otherwise who had the game open.
    store.all("UPDATE push SET values_json = json_remove(json_set(ifnull(values_json, '{}'), '$.here', json('true')), '$.values') WHERE player = ? AND line = ?", player, id);
    // With the older ones of its key, which it hides.
    store.all("DELETE FROM inbox WHERE player = ?1 AND (id = ?2 OR (key = ?3 AND id < ?2))", player, id, row.key);
    return { removed: true };
  });
}

/** Whether a player can get anything of this gift now, or why not. */
export function whyNoGift(store: Store, player: number, gift: MessageGift[], now: number): Refusal | null {
  if (partOf(store, "messages") === null) return { refused: "part_off", part: "messages" };
  if (store.all("SELECT 1 FROM player WHERE number = ? AND restricted IS NOT NULL", player).length) return { refused: "player_restricted" };
  const [{ id }] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) as [{ id: string }];
  return cannotGive(store, { number: player, id }, gift, now);
}
function named(store: Store, [kind, id, amount]: Gave[number]): MessageGift[] {
  const { currencies, items } = rulesOf(store);
  const key = (kind === "item" ? items : currencies).find((one) => one.id === id)?.key;
  return key === undefined ? [] : [kind === "item" ? { item: key, amount } : { currency: key, amount }];
}
/** What came of a gift that was taken before, from the history. Once that is gone, what the gift held. `at`: when it was taken, where we know it. */
export function whatCame(store: Store, player: number, why: string, gift: MessageGift[], at: number | null = null): MessageGift[] {
  const rows = store.all<{ kind: "currency" | "item"; id: number; amount: number }>(
    `SELECT 'currency' AS kind, rule AS id, sum(amount) AS amount FROM ledger WHERE player = ?1 AND why = ?2 AND at = ifnull(?3, at) GROUP BY rule
     UNION ALL SELECT 'item', item, sum(amount) FROM owned_log WHERE player = ?1 AND why = ?2 AND at = ifnull(?3, at) GROUP BY item`,
    player, why, at,
  );
  const came = rows.flatMap(({ kind, id, amount }) => named(store, [kind, id, amount]));
  return came.length ? came : gift;
}
/** Gives it, tells the developer's server, and says what really came. Call it only inside `store.change`. */
export function handOver(store: Store, player: number, gift: MessageGift[], from: { message: number } | { news: number }, now: number): MessageGift[] {
  const [{ id }] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) as [{ id: string }];
  const [[kind, number]] = Object.entries(from) as [[string, number]];
  const came = giveAll(store, { number: player, id }, gift, `${kind}:${number}`, now).flatMap((one) => named(store, one));
  queue(store, "message.gift_taken", { player: id, ...from, gift: came }, now);
  return came;
}

/** Takes the gift of a line, once. Again, it pays nothing. */
export function takeGift(store: Store, who: InboxOf, id: number, budget: Room, now: number): Refusal | { gift: MessageGift[]; again: boolean } {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  const [row] = store.all<Row>(`SELECT ${COLUMNS} FROM inbox WHERE player = ? AND id = ? AND id <= ? AND ends > ?`, player, id, now, now);
  const gift = parsed<MessageGift[]>(row?.gift_json ?? null);
  if (!row || !gift) return no(store, { refused: row ? "no_gift" : "unknown_message" });
  if (row.taken !== null) return { gift: whatCame(store, player, `message:${id}`, gift, row.taken), again: true };
  const why = whyNoGift(store, player, gift, now);
  if (why) return no(store, why);
  return playerWrites(store, who, player, budget, now, () => {
    store.all("UPDATE inbox SET taken = ? WHERE player = ? AND id = ?", now, player, id);
    return { gift: handOver(store, player, gift, { message: id }, now), again: false };
  });
}

/* ---- What the developer's server sends. ---- */

/** Keys of these calls stand beside those of events, as player 0. No key of a developer has a space. */
export function onceOnly<Said extends object>(store: Store, key: string | undefined, now: number, run: () => Said | Refusal): Said | Refusal | { duplicate: true } {
  if (key !== undefined && store.all("SELECT 1 FROM event_key WHERE player = 0 AND key = ?", key).length) return { duplicate: true };
  const said = run();
  if (key !== undefined && !("refused" in said)) store.all("INSERT INTO event_key (player, key, received) VALUES (0, ?, ?)", key, now);
  return said;
}
export const bad = (field: string, message: string): Refused => ({ refused: "bad_request", issues: [{ field, message }] });
/** What a message names that the app does not have, or null. `pictures`: the uploaded ones that it names and the app has. */
export function whyNotThis(store: Store, { gift, icon, picture }: PlayerMessage, pictures: string[], old?: Look): Refusal | null {
  if (foreign({ icon, banner: picture }, old && { icon: old.icon, banner: old.picture }, pictures)) return { refused: "unknown_picture" };
  const { currencies, items } = rulesOf(store);
  const there = (list: { key: string; off: boolean }[], key: string) => list.some((one) => one.key === key && !one.off);
  for (const one of gift ?? []) {
    if ("item" in one ? !there(items, one.item) : !there(currencies, one.currency)) return { refused: "item" in one ? "unknown_item" : "unknown_currency" };
  }
  return null;
}
export const lookIn = ({ title, text, picture, icon, group, sound }: PlayerMessage): Look => ({ title, text, picture, icon, group, ...(sound === false && { sound }) });

/** A message to up to 100 players at once. It makes no player. */
export function sendMessages(store: Store, sent: MessageSend, key: string, pictures: string[], budget: Room, now: number): Refused | { duplicate: true } | MessagesSent {
  return oneCall(store, { call: "messages" }, budget, now, (): Refused | { duplicate: true } | MessagesSent & { duplicate: false } => {
    const said = onceOnly(store, `messages ${key}`, now, (): Refused | MessagesSent => {
      const { message, template: named, values = {}, data = message?.data, awaited, at = now } = sent;
      if (partOf(store, "messages") === null) return { refused: "part_off", part: "messages" };
      const template = named === undefined ? undefined : templateFor(store, "server", named);
      if (named !== undefined && !template) return { refused: "unknown_name", name: named, message: "This app has no template with this key that your server can send, or it is off. It needs `on: \"server\"` in `messages.templates` of the setup." };
      const missing = template && namesInTexts(template.says?.title ?? "", template.says?.text ?? "").find((name) => !Object.hasOwn(values, name));
      if (missing !== undefined) return { refused: "unknown_name", template: named, name: missing, message: "The text of this template needs a value that you did not send. `name` says which one: send it in `values`." };
      const no = message && whyNotThis(store, message, pictures);
      if (no) return no;
      const usual = now + (template?.ends_hours ? template.ends_hours * HOUR : inboxDays(store) * DAY);
      const ends = sent.ends ?? usual;
      if (ends <= now || ends > now + INBOX_DAYS * DAY) return bad("ends", `Send a moment from now on, up to ${INBOX_DAYS} days away.`);
      const [inbox, push] = [!template?.to || template.to.includes("inbox"), sent.push || template?.to?.includes("push")];
      if (at < now || at >= ends || at > now + 30 * DAY) return bad("at", "Send a moment from now on, up to 30 days away and before the message ends.");
      const done: MessagesSent = { sent: 0, ringing: 0, unknown: [], full: [], restricted: [], off: [] };
      for (const id of sent.players) {
        const [who] = store.all<{ number: number; restricted: number | null; off_json: string | null }>("SELECT number, restricted, off_json FROM player LEFT JOIN told ON told.player = number WHERE external_id = ?", id);
        if (!who) done.unknown.push(id);
        else if (who.restricted !== null) done.restricted.push(id);
        else if (template && offOf(who).includes(template.key)) done.off.push(id);
        else {
          const own = sent.key === undefined ? null : `own ${sent.key}`;
          const line = !inbox ? null : put(store, who.number, template ? { kind: "server", key: own, template: template.key, values, data, ends } : { kind: "direct", key: own, look: lookIn(message!), data, gift: message!.gift as MessageGift[] | null, ends }, now, now);
          if (inbox && line === null) {
            done.full.push(id);
            continue;
          }
          done.sent++;
          if (line !== null) sayLine(store, who.number, line, now);
          if (push && planPush(store, { player: who.number, kind: template ? "server" : "direct", key: own ?? String(line ?? template!.key), template: template?.key ?? null, line, values: template && values, data, ends, awaited }, at, now)) done.ringing++;
        }
      }
      return done;
    });
    return "refused" in said || "duplicate" in said ? said : { ...said, duplicate: false };
  }, "messages", sent.awaited ? 100 : USUAL_MESSAGES) as Refused | { duplicate: true } | MessagesSent;
}

const answerKey = (id: string) => `answer ${id}`;
/** The developer's one answer to a message of a player: feedback.ts. False when the inbox is full. Call it only inside `store.change`. */
export function putAnswer(store: Store, player: number, id: string, kind: FeedbackInput["kind"], text: string, now: number) {
  const line = put(store, player, { kind: "answer", key: answerKey(id), look: { title: null, text, picture: null, icon: null, group: null }, data: { feedback: id, kind }, ends: now + inboxDays(store) * DAY }, now, now);
  if (line !== null) sayLine(store, player, line, now);
  return line !== null;
}
/** The player deleted their message, so its answer goes too. */
export const dropAnswer = (store: Store, player: number, id: string) => untell(store, player, answerKey(id));

/* ---- The settings. ---- */

/** Why a template cannot do what it says, or null. It looks at the setup as it will be. */
function wrongTemplate(one: TemplateInput, after: Whole): Refused | null {
  const { of: list, names } = TRIGGER[one.on];
  const used = namesInTexts(one.title, one.text);
  const name = names && used.find((name) => !names.includes(name));
  if (name) return { refused: "unknown_name", name: `{${name}}` };
  if (!names && used.length > MOST_NAMES) return bad("messages.templates.text", `Use ${MOST_NAMES} names at most.`);
  const placed = { room: ["result", "stand_in"], tournament: ["ended"] }[one.on as string];
  if (placed && used.includes("place") && !placed.includes(one.of ?? "")) return bad("messages.templates.text", `Only a text with ${placed.map((of) => `\`"of": "${of}"\``).join(" or ")} has \`{place}\`.`);
  if (one.of === null || typeof list !== "string") return null;
  const wrong = (message: string) => bad("messages.templates.of", message);
  if (list === "boards") {
    const no = plainBoard(after, one.of);
    if (no) return no;
    const board = after.boards.find(({ key }) => key === one.of)!;
    if (one.on === "friend.passed") return board.unchecked ? wrong("The game itself sends the scores of this board, so players can fake them.") : null;
    if (one.on === "period.closed") return hasPeriods(board) ? null : wrong("This board has no periods.");
    return ["season", "once"].includes(board.period) ? null : wrong("This needs a board with a season, or one that runs once.");
  }
  const thing = (after[list] as unknown as (Listed & { warn_before?: number | null; levels?: unknown; refill?: { amount: number } | null; for?: string; ends?: unknown })[]).find(({ key }) => key === one.of);
  if (!thing) return { refused: "unknown_name", name: one.of };
  if (one.on === "streak.ends" && !thing.warn_before) return wrong("This streak needs `warn_before`, which says how long before its day ends the player hears of it.");
  if (one.on === "level.up" && !thing.levels) return wrong("This currency has no levels.");
  if (one.on === "counter.full" && ((thing.refill?.amount ?? 0) <= 0 || thing.for !== "player")) return wrong("This needs a counter for each player that a refill fills up.");
  if (one.on === "sale.ends" && !thing.ends) return wrong("This item has no `ends`.");
  return null;
}

const HEARS: Record<On, string> = {
  "streak.ends": "when a streak ends soon",
  "goal.done": "when they complete an achievement or a quest",
  "level.up": "when they reach a level",
  "period.closed": "when a period of a board closes and they have a place",
  "friend.passed": "when a friend passed them on a board, some hours later",
  "friend.asked": "when somebody asks to be their friend",
  "counter.full": "when a counter is full again",
  room: "about a match",
  invite: "when a friend invites them to play",
  creation: "about something that they made",
  rule: "when a rule names this text",
  server: "when your server sends this text",
  come_back: "when they have been away",
  tournament: "about a tournament",
  "board.starts": "before a board starts",
  "board.ends": "before a board ends",
  "sale.ends": "before an item is not sold any more",
};
function templateInWords({ on, of, top, hours_before, ends_hours, to, every_hours, after_days, off }: Template) {
  return [
    `A player gets this text ${HEARS[on]}.`,
    of == null ? "" : `Only for \`${of}\`.`,
    on === "period.closed" ? `The first ${top ?? USUAL.top} places hear of it. That can write ${top ?? USUAL.top} rows each time a period closes.` : "",
    TRIGGER[on].own === "hours_before" ? `It is news for everybody, ${hours_before ?? USUAL.hours_before} hours before.` : "",
    on === "room" && of === "turn_ends" ? `It reminds whoever still has to move and isn't in the match, ${hours_before ?? USUAL.hours_before} hours before the time for their turn is over. In a turn that is shorter than twice that, it goes out when half of it is left.` : "",
    on === "come_back" ? `That is ${after_days ?? USUAL.after_days} days after they last played.` : "",
    ends_hours ? `It goes ${ends_hours} hours later.` : "",
    to?.includes("push") ? `It rings on the devices of players who said yes${needsNews(on, of ?? undefined) || (on === "tournament" && of == null) ? " to news" : ""}, once push is on${to.includes("inbox") ? "" : ", and stands in no inbox"}.` : "",
    to?.includes("push") && every_hours !== 0 && !isAwaited(on, of ?? undefined) ? `The same player hears it again after ${every_hours ?? USUAL.every_hours} hours at the earliest${on === "server" && every_hours === undefined ? ", but at once when your server sends it with `awaited`" : ""}.` : "",
    off ? "It's off, so nothing new is sent with it." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

type Told = { language: string | null; zone: string; push: number | null; news: number | null; off_json: string | null; read_to: number; day: string | null; sent: number; awaited: number; said_json: string | null };
/** 0 is a no and wins. Null was never asked, so a yes beats it. */
const yesOf = (one: number | null, other: number | null) => (one === 0 || other === 0 ? 0 : (one ?? other));

/** What a player read and chose. */
function joinTold(store: Store, guest: number, stays: number) {
  const [from, own] = [toldOf(store, guest), toldOf(store, stays)];
  if (!from) return;
  if (!own) return void store.all("UPDATE told SET player = ? WHERE player = ?", stays, guest);
  const push = yesOf(own.push, from.push);
  const news = push === 0 && (own.news ?? from.news) !== null ? 0 : yesOf(own.news, from.news); // Without push nothing rings, so the second yes ends with the first.
  const { language, zone } = push !== 1 ? { language: null, zone: "UTC" } : own.push === 1 ? own : from;
  const off = [...new Set([own, from].flatMap(({ off_json }) => (off_json === null ? [] : (JSON.parse(off_json) as string[]))))];
  const said = JSON.parse(own.said_json ?? "{}") as Record<string, number>;
  for (const [template, at] of Object.entries(JSON.parse(from.said_json ?? "{}") as Record<string, number>)) said[template] = Math.max(said[template] ?? 0, at);
  // The counts of one day add up. Of two days, the later one stands.
  const last = own.day === from.day ? { day: own.day, sent: own.sent + from.sent, awaited: own.awaited + from.awaited } : (own.day ?? "") > (from.day ?? "") ? own : from;
  store.all(
    "UPDATE told SET language = ?, zone = ?, push = ?, news = ?, off_json = ?, read_to = ?, day = ?, sent = ?, awaited = ?, said_json = ? WHERE player = ?",
    language, zone, push, news, off.length ? JSON.stringify(off) : null, Math.max(own.read_to, from.read_to), last.day, last.sent, last.awaited, Object.keys(said).length ? JSON.stringify(said) : null, stays,
  );
}

/** The lines of both, up to the most of one inbox: gifts that nobody took first, then the newest. Of two with one key, only the first of them stays. */
function joinLines(store: Store, guest: number, stays: number, now: number, keep: Joins["keep"]) {
  // With `keep` one side stands, and nothing of the other is added to it. So its gifts that nobody took go too.
  if (keep) store.all("DELETE FROM inbox WHERE player = ? AND gift_json IS NOT NULL AND taken IS NULL", keep === "player" ? guest : stays);
  // Their play invites end with the merge, on both sides.
  store.all("DELETE FROM inbox WHERE kind = 'invite' AND (about = ?1 OR player = ?1)", guest);
  // The key of a request has the number of the other one, and SQLite gives the number of the guest out again.
  store.all("DELETE FROM inbox WHERE about = ?1 AND key = ?2 AND EXISTS (SELECT 1 FROM inbox AS other WHERE other.player = inbox.player AND other.key = ?3)", guest, friendKey(guest), friendKey(stays));
  store.all("UPDATE inbox SET about = ?1, key = iif(key = ?3, ?4, key) WHERE about = ?2 AND player <> ?1", stays, guest, friendKey(guest), friendKey(stays));
  const lines = store.all<{ player: number; id: number; key: string | null; self: number }>(
    "SELECT player, id, key, ifnull(about IN (?1, ?2), 0) AS self FROM inbox WHERE player IN (?1, ?2) AND ends > ?3 ORDER BY (gift_json IS NOT NULL AND taken IS NULL) DESC, id DESC",
    guest,
    stays,
    now,
  );
  if (!lines.some(({ player }) => player === guest)) return;
  const keys = new Set<string>();
  let left = MOST_LINES;
  for (const { player, id, key, self } of lines) {
    // A line about the other one of the two would now be about the player themself.
    if (left && !self && (key === null || !keys.has(key))) {
      left--;
      if (key !== null) keys.add(key);
      if (player === stays) continue;
      let free = id;
      while (store.all("SELECT 1 FROM inbox WHERE player = ? AND id = ?", stays, free).length) free++;
      store.all("UPDATE inbox SET player = ?, id = ? WHERE player = ? AND id = ?", stays, free, guest, id);
    } else store.all("DELETE FROM inbox WHERE player = ? AND id = ?", player, id);
  }
}

/* ---- The life of the data. ---- */

const text = z.string().max(200);
const looked = z.strictObject({ title: z.unknown(), text: z.unknown(), picture: z.string().nullable(), icon: z.string().nullable(), group: z.string().nullable(), sound: z.literal(false).optional() });
/** A line of a file has what the row has. Nothing here is checked by the rules of a save again: a rule that gets stricter must not make an old copy useless. */
const kept = z.strictObject({ id: z.int(), kind: text, key: text.nullable(), template: text.nullable(), values: z.record(z.string(), z.union([z.string(), z.number()])).nullable(), look: looked.nullable(), data: z.record(z.string(), z.unknown()).nullable(), gift: z.array(z.unknown()).nullable(), taken_at: moment.nullable(), ends_at: moment });
/** Without the language and the time zone: the game sends them with its device again. */
const toldLine = z.strictObject({ push: z.boolean().nullable(), news: z.boolean().nullable(), off: z.array(text), read_to: moment });
const inboxLine = z.strictObject({ inbox_of: z.string().max(128), told: toldLine.optional(), news_taken: z.array(z.int()).optional(), lines: z.array(kept) });
const yes = (one: number | null) => (one === null ? null : one === 1);
const LINES = 20; // In one line of a file, or it could take up a megabyte.

/** What a player has here, for a file. Without answers and without lines that name another player: a restore must not bring back what a block or a deletion took away. */
function linesFor(store: Store, player: number) {
  const now = store.now();
  const [who] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player);
  const rows = store.all<Row>(`SELECT ${COLUMNS} FROM inbox WHERE player = ? AND ends > ? AND about IS NULL AND kind <> 'answer' ORDER BY id`, player, now);
  const told = toldOf(store, player);
  const news_taken = newsBy(store, player);
  if (!who || (!rows.length && !told && !news_taken.length)) return [];
  const lines = rows.map(({ values_json, texts_json, data_json, gift_json, taken, ends, about: _, ...row }) => ({ ...row, values: parsed(values_json), look: parsed(texts_json), data: parsed(data_json), gift: parsed(gift_json), taken_at: iso(taken), ends_at: iso(ends) }));
  const first = { inbox_of: who.id, ...(told && { told: { push: yes(told.push), news: yes(told.news), off: offOf(told), read_to: iso(told.read_to) } }), ...(news_taken.length && { news_taken }), lines: lines.slice(0, LINES) };
  return [first, ...Array.from({ length: Math.ceil(lines.length / LINES) - 1 }, (_, i) => ({ inbox_of: who.id, lines: lines.slice((i + 1) * LINES, (i + 2) * LINES) }))];
}

/** After a restore: a gift whose payment is not in the history of the player can be taken again, because the copy is from before it. The history can be loaded after the message, so this comes last. It goes by the moment, because a merge can give a message another number. */
const openUnpaid = (store: Store) =>
  store.all(
    `UPDATE inbox SET taken = NULL WHERE taken >= ?
     AND NOT EXISTS (SELECT 1 FROM ledger WHERE ledger.player = inbox.player AND at = taken AND why LIKE 'message:%') AND NOT EXISTS (SELECT 1 FROM owned_log WHERE owned_log.player = inbox.player AND at = taken AND why LIKE 'message:%')`,
    store.now() - timesOf(store).ledger_days * DAY, // The history of an older one is gone.
  );

function restoreLines(store: Store, { inbox_of, told, news_taken = [], lines }: z.output<typeof inboxLine>) {
  const player = numberOf(store, inbox_of);
  if (player === undefined) return;
  const bit = (one: boolean | null) => (one === null ? null : Number(one));
  if (told) store.all("INSERT INTO told (player, push, news, off_json, read_to) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", player, bit(told.push), bit(told.news), told.off.length ? JSON.stringify(told.off) : null, told.read_to);
  for (const news of news_taken) store.all("INSERT INTO news_taken (player, news) VALUES (?, ?) ON CONFLICT DO NOTHING", player, news);
  for (const { id, kind, key, template, values, look, data, gift, taken_at, ends_at } of lines) {
    store.all(`INSERT INTO inbox (player, ${COLUMNS}) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, player, id, kind, key, template, json(values), json(look), json(data), json(gift), taken_at, ends_at);
  }
}

export const inboxLife: PartLife = {
  check(store, sent, after, _now, copied) {
    const { messages } = sent;
    for (const one of copied ? [] : (messages?.templates ?? [])) {
      const old = (rulesOf(store).templates as Template[]).find(({ key }) => key === one.key);
      // One that stays as it is was fine when it was saved. What it is about may have changed since, and that must not stop a change of another one.
      if (old && JSON.stringify(sentTemplate(old)) === JSON.stringify(sentTemplate(keptTemplate(one)))) continue;
      const no =
        old && old.on !== one.on
          ? bad("messages.templates.on", `This text is for \`${old.on}\`, and players can have messages with it already. Turn it off, and give the new one another key.`)
          : [...written(one.title), ...written(one.text)].some(hasContact)
            ? bad("messages.templates.text", NO_CONTACT)
            : one.off ? null : wrongTemplate(one, after);
      if (no) return { ...no, template: one.key };
    }
    if (!after.parts.messages && partOf(store, "messages") === null) return null;
    return {
      writes: [
        () => {
          if (partOf(store, "messages") === null && closingOf(store).length) setClosing(store, []);
          setSoon(store);
        },
      ],
    };
  },
  settings: {
    messages: {
      stored(sent, old) {
        const { inbox_days, templates, push = old?.push } = sent as NonNullable<Setup["messages"]>;
        const keys = templates?.map(({ key }) => key) ?? [];
        return { inbox_days, ...(push && { push }), order: [...keys, ...(old?.order ?? []).filter((key) => !keys.includes(key))] };
      },
      sent: ({ inbox_days, push }, setup) => ({ inbox_days: inbox_days ?? USUAL.inbox_days, templates: inOrder(setup).map(sentTemplate), ...(push && { push }) }),
      words(value, after) {
        if (!value) return "Messages are off. Nothing new is sent, and players can still read and delete what they have.";
        const on = after.templates.filter(({ off }) => !off).length;
        return `Players have an inbox in the game, and see your news there. A message stays for ${value.inbox_days ?? USUAL.inbox_days} days, unless it has an end of its own. ${on ? `The app sends ${on === 1 ? "1 text" : `${on} texts`} by itself.` : "The app sends nothing by itself."} ${pushInWords(value.push, after.templates as Template[])}`;
      },
    },
    languages: {
      words: (value) => `A text in several languages is shown in the player's own when it has that one, or else in ${(value ?? ["en"])[0]}.`,
    },
  },
  words: { templates: (one) => templateInWords(one as Template) },
  copy(store, player) {
    const now = store.now();
    const [inbox, told, news_gifts] = [linesOf(store, player, null, now), toldOf(store, player), newsBy(store, player)];
    return {
      ...(inbox.length && { inbox }),
      ...(told && { message_choices: { push: yes(told.push), news: yes(told.news), off: offOf(told), language: told.language, zone: told.push === 1 ? told.zone : null, read_to: iso(told.read_to) } }),
      ...(news_gifts.length && { news_gifts }),
    };
  },
  playerLines: linesFor,
  appLines: (store, after) => newsLife.appLines(store, after),
  // Not at once: these two files import each other.
  get shapes() {
    return [inboxLine, ...newsLife.shapes];
  },
  restore(store, line) {
    // It fits one of the shapes of a part, and its moments are numbers already.
    if (!("inbox_of" in (line as object))) return newsLife.restore(store, line as object);
    restoreLines(store, line as z.output<typeof inboxLine>);
    return true;
  },
  sweep(store) {
    openUnpaid(store);
    store.all("DELETE FROM news_taken WHERE news NOT IN (SELECT id FROM news)");
    if (partOf(store, "messages") !== null) setSoon(store);
  },
  due(store, now) {
    if (!closingOf(store).length) return null;
    // Without a room nobody knows, and the alarm brings one.
    return partOf(store, "messages") === null || !store.room || hasShare(store, "messages", store.now(), USUAL_MESSAGES) ? now : (Math.floor(now / DAY) + 1) * DAY;
  },
  work(store, _now, room) {
    if (!closingOf(store).length) return 0;
    const now = store.now();
    if (partOf(store, "messages") === null) return store.change(now, () => (setClosing(store, []), 1));
    return room && hasShare(store, "messages", now, USUAL_MESSAGES) ? store.change(now, () => tellPlaces(store, now)) : 0;
  },
  remove(store, player) {
    store.all("DELETE FROM inbox WHERE player = ?", player);
    store.all("DELETE FROM inbox WHERE about = ?", player);
    store.all("DELETE FROM told WHERE player = ?", player);
    store.all("DELETE FROM news_taken WHERE player = ?", player);
  },
  merge(store, guest, stays, now, { keep }) {
    joinTold(store, guest, stays);
    joinLines(store, guest, stays, now, keep);
    store.all("UPDATE OR IGNORE news_taken SET player = ? WHERE player = ?", stays, guest);
  },
  clean(store, now) {
    // The numbers of the players themselves, so that only their own lines are read, and none of a player without an inbox.
    const lines = store.all(
      `WITH RECURSIVE some(player) AS (SELECT ?1 UNION ALL SELECT player + ${WALK_DAYS} FROM some WHERE player + ${WALK_DAYS} <= (SELECT max(player) FROM inbox))
       DELETE FROM inbox WHERE (player, id) IN (SELECT inbox.player, id FROM some CROSS JOIN inbox ON inbox.player = some.player WHERE ends <= ?2 LIMIT ${PIECE}) RETURNING 1`,
      Math.floor(now / DAY) % WALK_DAYS,
      now,
    ).length;
    if (lines === PIECE) return true;
    return newsLife.clean(store, now, PIECE);
  },
};
