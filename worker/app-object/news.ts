import { z } from "zod";
import type { InboxNews, MessageGift, NewsLine } from "../contract";
import { INBOX_DAYS, NEWS_DAYS } from "../end-dates";
import type { Room } from "../guard";
import { type On, USUAL, fillTexts } from "../messages";
import { type NewsInput, moment } from "../schemas";
import { boardFor } from "./board";
import { HOUR, iso } from "./day";
import { type InboxOf, type Look, bad, handOver, lookIn, lookOf, onceOnly, offOf, parsed, playerOf, playerWrites, shownLook, templateFor, titleOf, toldOf, whatCame, whyNoGift, whyNotThis } from "./inbox";
import { mayGame, no, partCall } from "./made";
import { type Listed, partOf } from "./parts";
import { type NewsPush, dayOfPush, dropNewsPush, hasRoomForNews, isGoingOut, pushOf, setWaves, wavesOf } from "./push";
import { beginOf, endOf, startOf } from "./period";
import type { Refusal } from "./score";
import { segmentsOf } from "./segment";
import { type Refused, rulesOf } from "./setup";
import { DAY, type Store } from "./store";
import { dropTimer, setTimer } from "./timer";

/** News: one text for everybody or for one player segment, in the inbox of each. It costs no row for each player, only one for each who takes its gift. */

/** Drafts and news that have not ended, for one app. What the app writes itself has as many places of its own, so that it never takes those of the developer. */
const MOST_NEWS = 50;
/** Whether it can still change. A draft waits for a person, also when its end is over: they choose a new one. */
const OPEN = "state <> 'ended' AND (state = 'draft' OR ends > ?)";
const LIST = 200;

type Row = { id: number; state: "draft" | "live" | "ended"; shown: number; template: string | null; segment: string | null; texts_json: string; data_json: string | null; gift_json: string | null; from: "signed_in" | "everyone" | null; starts: number; ends: number; sent: number; failed: number; opened: number; taken: number; created: number; push_json: string | null; due: number | null };
const COLUMNS = 'id, state, shown, template, segment, texts_json, data_json, gift_json, "from", starts, ends, sent, failed, opened, taken, created';
const WITH_PUSH = `${COLUMNS}, push_json, due`;
const json = (value: object | null) => (value ? JSON.stringify(value) : null);

/* ---- What players read. ---- */

const liveNews = (store: Store, now: number) => (partOf(store, "messages") === null ? [] : store.all<Row>(`SELECT ${COLUMNS} FROM news WHERE state = 'live' AND shown = 1 AND starts <= ? AND ends > ? ORDER BY starts DESC, id DESC`, now, now));
function shown(store: Store, row: Row, language: string | null, taken: boolean, read: boolean): InboxNews {
  const { group: _, title, ...look } = shownLook(store, JSON.parse(row.texts_json) as Look, {}, language);
  return { id: row.id, title: title!, ...look, data: parsed(row.data_json), gift: parsed<MessageGift[]>(row.gift_json), taken, starts: iso(row.starts), ends: iso(row.ends), read };
}
/** Whether this player is told: they are in the segment now, and did not turn the text off. Nobody is in a segment that is off or gone. */
export function isFor(store: Store, player: number, { segment, template }: Pick<Row, "segment" | "template">, now: number) {
  if (template !== null && offOf(toldOf(store, player)).includes(template)) return false;
  if (segment === null) return true;
  const setup = rulesOf(store);
  return segmentsOf(store, setup, setup.segments.filter(({ key }) => key === segment), player, now).length > 0;
}

export function newsFor(store: Store, player: number, language: string | null, now: number): InboxNews[] {
  const rows = liveNews(store, now).filter((row) => isFor(store, player, row, now));
  if (!rows.length) return [];
  const [taken, read_to] = [new Set(newsBy(store, player)), toldOf(store, player)?.read_to ?? 0];
  return rows.map((row) => shown(store, row, language, taken.has(row.id), row.starts <= read_to));
}
/** For a page that knows no player: what is for everybody, without what one player did. */
export const publicNews = (store: Store, language: string | null, now: number) => ({
  news: liveNews(store, now)
    .filter(({ segment }) => segment === null)
    .map((row) => shown(store, row, language, false, false))
    .map(({ taken: _, read: __, ...news }) => news),
});

/** The news whose gift a player took. */
export const newsBy = (store: Store, player: number) => store.all<{ news: number }>("SELECT news FROM news_taken WHERE player = ? ORDER BY news", player).map(({ news }) => news);

/** Takes the gift of a news, once for each player. */
export function takeNews(store: Store, who: InboxOf, id: number, budget: Room, now: number): Refusal | { gift: MessageGift[]; again: boolean } {
  const player = playerOf(store, who);
  if (typeof player !== "number") return player;
  if (partOf(store, "messages") === null) return no(store, { refused: "part_off", part: "messages" });
  const row = liveNews(store, now).find((one) => one.id === id);
  if (!row || !isFor(store, player, row, now)) return no(store, { refused: "unknown_news" });
  const gift = parsed<MessageGift[]>(row.gift_json);
  if (!gift) return no(store, { refused: "no_gift" });
  if (newsBy(store, player).includes(id)) return { gift: whatCame(store, player, `news:${id}`, gift), again: true };
  if ("holder" in who) {
    const signedIn = typeof who.holder !== "string" && "handle" in who.holder;
    const closed = mayGame(store, row.from ?? "signed_in", who.holder);
    if (closed) return closed;
    // Anybody can make guests without end, so only one from before the news gets something.
    if (!signedIn && store.all("SELECT 1 FROM player WHERE number = ? AND created >= ?", player, row.starts).length) return no(store, { refused: "gift_too_new" });
  }
  const why = whyNoGift(store, player, gift, now);
  if (why) return no(store, why);
  return playerWrites(store, who, player, budget, now, () => {
    store.all("INSERT INTO news_taken (player, news) VALUES (?, ?)", player, id);
    store.all("UPDATE news SET taken = taken + 1 WHERE id = ?", id);
    return { gift: handOver(store, player, gift, { news: id }, now), again: false };
  });
}

/* ---- What the developer writes. ---- */

/** `may_ring` false: whoever writes it may not ring on devices. */
export type NewsHow = { id?: number; key?: string; draft?: boolean; may_ring?: boolean };
/** Makes news, or changes one that has not ended. A draft is seen by nobody. One that is live never becomes a draft: whoever may only write drafts must not change what players see. */
export function saveNews(store: Store, sent: NewsInput, { id, key, draft = false, may_ring = true }: NewsHow, pictures: string[], budget: Room, now: number): Refused | { duplicate: true } | { id: number } {
  const change = (): Refused | { id: number } => {
    if (partOf(store, "messages") === null) return { refused: "part_off", part: "messages" };
    const [old] = id === undefined ? [] : store.all<Row>(`SELECT ${WITH_PUSH} FROM news WHERE id = ? AND ${OPEN}`, id, now);
    if (id !== undefined && !old) return { refused: "unknown_news" };
    if (draft && old?.state === "live") return { refused: "news_is_live" };
    if (old && isGoingOut(store, old.id)) return { refused: "news_going_out" };
    const { message, segment, from, shown } = sent;
    // What rang once never rings again, so a change of it keeps its push as it was.
    const rang = old?.state === "live" && old.push_json !== null && old.due === null;
    const push = rang ? null : (sent.push ?? null);
    if (push && !draft && !may_ring) return { refused: "not_allowed" };
    if (push && !pushOf(store)) return { refused: "part_off", part: "push" };
    const missing = whyNotThis(store, message, pictures, old && (JSON.parse(old.texts_json) as Look));
    if (missing) return missing;
    if (segment !== null && !rulesOf(store).segments.some((one) => one.key === segment)) return { refused: "unknown_name", name: `segment.${segment}`, message: "This app has no player segment with this key. Save it in `segments` of the setup first, or leave `segment` out to reach everybody." };
    const live = !draft;
    // One that began stays where it is. Whatever begins now cannot begin in the past, or players who read their inbox since would never see that it is new.
    const starts = old?.state === "live" && old.starts <= now ? old.starts : live ? Math.max(sent.starts ?? now, now) : (sent.starts ?? now);
    if (sent.ends <= Math.max(starts, now) || sent.ends > starts + INBOX_DAYS * DAY) return bad("ends", `News ends after it starts, and ${INBOX_DAYS} days after that at most.`);
    if (!old && store.all<{ n: number }>(`SELECT count(*) AS n FROM news WHERE template IS NULL AND ${OPEN}`, now)[0]!.n >= MOST_NEWS) return { refused: "too_many_news" };
    if (push?.at !== undefined && push.at >= sent.ends) return bad("push.at", "News rings before it ends.");
    const day = push && live ? dayOfPush(store, push, Math.max(starts, now)) : null;
    if (day && !hasRoomForNews(store, day, old?.id)) return { refused: "too_many_news_pushes" };
    /** With its push, or without the one that it had. */
    const ring = (id: number) => {
      if (rang || (!push && !old?.push_json)) return { id };
      store.all("UPDATE news SET push_json = ?, push_day = ? WHERE id = ?", json(push), day, id);
      if (old?.push_json) dropNewsPush(store, id);
      setWaves(store, id, push && live ? wavesOf(store, push, starts, sent.ends, now) : []);
      return { id };
    };
    const values = [Number(shown), live ? "live" : "draft", segment, JSON.stringify(lookIn(message)), json(message.data), json(message.gift), from, starts, sent.ends];
    if (old) {
      store.all('UPDATE news SET shown = ?, state = ?, segment = ?, texts_json = ?, data_json = ?, gift_json = ?, "from" = ?, starts = ?, ends = ? WHERE id = ?', ...values, old.id);
      return ring(old.id);
    }
    return ring(store.all<{ id: number }>('INSERT INTO news (shown, state, segment, texts_json, data_json, gift_json, "from", starts, ends, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', ...values, now)[0]!.id);
  };
  const said = partCall(store, budget, "messages", "server", now, () => onceOnly(store, key === undefined ? undefined : `news ${key}`, now, change));
  if ("refused" in said) store.refuse(said.refused);
  return said;
}

/** Ends news now, or deletes a draft. The counts of one that was live stay until it goes by its age. */
export function endNews(store: Store, id: number, now: number): { removed: boolean } {
  const [row] = store.all<Row>(`SELECT ${COLUMNS} FROM news WHERE id = ? AND ${OPEN}`, id, now);
  if (!row) return { removed: false };
  return store.change(now, () => {
    if (row.state === "draft") store.all("DELETE FROM news WHERE id = ?", id);
    else store.all("UPDATE news SET state = 'ended', starts = min(starts, ?1), ends = ?1, waves_json = NULL, due = NULL WHERE id = ?2", now, id);
    return { removed: true };
  });
}

/** All news for the developer, the newest first, with their counts. */
export const listNews = (store: Store, now: number): { news: NewsLine[] } => ({
  news: store.all<Row>(`SELECT ${WITH_PUSH} FROM news ORDER BY id DESC LIMIT ${LIST}`).map(({ texts_json, data_json, gift_json, shown, starts, ends, created, state, from, push_json, due, ...row }) => ({
    ...row,
    state: state === "live" && ends <= now ? "ended" : state,
    message: { ...(JSON.parse(texts_json) as Look & { title: string }), data: parsed(data_json), gift: parsed<MessageGift[]>(gift_json) },
    from: from ?? "signed_in",
    shown: shown === 1,
    starts: iso(starts),
    ends: iso(ends),
    created: iso(created),
    push: pushLine(parsed<NewsPush>(push_json), due === null ? null : due + store.offset),
  })),
});
const pushLine = (push: NewsPush | null, next: number | null) => push && { at: push.at === undefined ? null : iso(push.at), local: push.local ?? null, next: iso(next) };

/** The uploaded pictures of news that can still change, so that no clean-up takes them. */
export const newsLooks = (store: Store, now: number) => store.all<{ id: number; texts_json: string }>(`SELECT id, texts_json FROM news WHERE ${OPEN}`, now).map(({ id, texts_json }) => ({ id, look: JSON.parse(texts_json) as Look }));
export const setNewsLook = (store: Store, id: number, look: Look) => void store.all("UPDATE news SET texts_json = ? WHERE id = ?", JSON.stringify(look), id);

/* ---- News of the app itself, before a board starts or ends, or an item is not sold any more. ---- */

const SOON = ["board.starts", "board.ends", "sale.ends"] as const satisfies On[];
type Soon = (typeof SOON)[number];

/** The next moment of this kind that is more than `before` away, or null. */
function nextOf(store: Store, on: Soon, key: string, before: number, now: number): number | null {
  const from = now + before;
  const after = (at: number) => (at > from ? at : null);
  if (on === "sale.ends") {
    const item = rulesOf(store).items.find((one) => one.key === key);
    return !item || item.off || !item.price || !item.ends ? null : after(Date.parse(item.ends));
  }
  const settings = boardFor(store, key)?.settings;
  if (!settings || settings.archived || !["season", "once"].includes(settings.period)) return null;
  const starts = on === "board.starts";
  if (settings.period === "once") return after(starts ? beginOf(settings, "") : endOf(settings, ""));
  const period = startOf(settings, from);
  if (period === null) return starts ? beginOf(settings, settings.season_start!) : endOf(settings, settings.season_start!);
  return endOf(settings, period); // Where one season ends, the next one starts.
}

/** Sets a timer for each board and item that a template speaks of, and takes away the others. Call it only inside `store.change`, after the setup is written. */
export function setSoon(store: Store) {
  const now = store.now();
  const wanted = new Map<string, number>();
  if (partOf(store, "messages") !== null) {
    const { templates, items } = rulesOf(store);
    for (const on of SOON) {
      if (!templates.some((one) => !one.off && (one as Listed & { on?: On }).on === on)) continue;
      const keys = on === "sale.ends" ? items.map(({ key }) => key) : store.all<{ key: string }>("SELECT key FROM board ORDER BY id").map(({ key }) => key);
      for (const key of keys) {
        const template = templateFor(store, on, key);
        const before = (template?.hours_before ?? USUAL.hours_before) * HOUR;
        const at = template ? nextOf(store, on, key, before, now) : null;
        if (at !== null) wanted.set(`${on} ${key}`, at - before);
      }
    }
  }
  for (const { ref } of store.all<{ ref: string }>("SELECT ref FROM timer WHERE kind = 'soon'")) if (!wanted.has(ref)) dropTimer(store, "soon", ref);
  for (const [ref, due] of wanted) setTimer(store, "soon", ref, due);
}

/** Such a moment comes: the text becomes news for everybody, and the timer goes to the next one. `due` is when the timer was for. It can run late, and what is over by then is no news. */
export function soonNews(store: Store, ref: string, due: number, now: number) {
  const [on, key] = ref.split(" ") as [Soon, string];
  const template = templateFor(store, on, key);
  if (!template) return;
  store.under("messages", () => {
    const before = (template.hours_before ?? USUAL.hours_before) * HOUR;
    const about = nextOf(store, on, key, before, due - 1); // The moment itself. The news ends with it.
    const ends = Math.min(about ?? now, now + (template.ends_hours ? template.ends_hours * HOUR : INBOX_DAYS * DAY));
    const { title, text, ...look } = lookOf(template);
    const values = { title: titleOf(store, on, key) ?? key };
    const [shown, day] = [!template.to || template.to.includes("inbox"), dayOfPush(store, {}, now)];
    const rings = !!template.to?.includes("push") && hasRoomForNews(store, day);
    if (ends > now && (shown || rings) && store.all<{ n: number }>(`SELECT count(*) AS n FROM news WHERE template IS NOT NULL AND ${OPEN}`, now)[0]!.n < MOST_NEWS) {
      const [{ id }] = store.all<{ id: number }>(
        "INSERT INTO news (state, shown, template, texts_json, data_json, starts, ends, created) VALUES ('live', ?, ?, ?, ?, ?, ?, ?) RETURNING id",
        Number(shown), template.key, JSON.stringify({ title: fillTexts(title!, values), text: fillTexts(text, values), ...look }), JSON.stringify({ ...template.data, [on === "sale.ends" ? "item" : "board"]: key }), now, ends, now,
      ) as [{ id: number }];
      if (rings) {
        store.all("UPDATE news SET push_json = '{}', push_day = ? WHERE id = ?", day, id);
        setWaves(store, id, wavesOf(store, {}, now, ends, now));
      }
    }
    const next = nextOf(store, on, key, before, now);
    if (next !== null) setTimer(store, "soon", ref, next - before);
  });
}

/* ---- The life of the data. ---- */

const name = z.string().max(200).nullable();
const line = z.strictObject({
  news: z.strictObject({
    id: z.int().min(1), state: z.enum(["draft", "live", "ended"]), shown: z.boolean(), template: name, segment: name, look: z.record(z.string(), z.unknown()), data: z.record(z.string(), z.unknown()).nullable(), gift: z.array(z.unknown()).nullable(), from: name,
    starts: moment, ends: moment, created: moment, sent: z.int(), failed: z.int(), opened: z.int(), taken: z.int(),
  }),
});
const FILE = 50; // In one piece of a file.

/** A part of `inboxLife`. */
export const newsLife = {
  shapes: [line],
  /** Without when it rings: a restore rings nobody. */
  appLines(store: Store, after: string | null) {
    const rows = store.all<Row>(`SELECT ${COLUMNS} FROM news WHERE id > ? ORDER BY id LIMIT ${FILE}`, Number(after ?? 0));
    return {
      lines: rows.map(({ texts_json, data_json, gift_json, shown, starts, ends, created, ...row }) => ({ news: { ...row, shown: shown === 1, look: JSON.parse(texts_json) as object, data: parsed(data_json), gift: parsed(gift_json), starts: iso(starts), ends: iso(ends), created: iso(created) } })),
      next: rows.length === FILE ? String(rows.at(-1)!.id) : null,
    };
  },
  restore(store: Store, sent: object) {
    if (!("news" in sent)) return false;
    const { id, state, shown, template, segment, look, data, gift, from, starts, ends, created, sent: rang, failed, opened, taken } = (sent as z.output<typeof line>).news;
    store.all(
      `INSERT INTO news (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      id, state, Number(shown), template, segment, JSON.stringify(look), json(data), json(gift), from, starts, ends, rang, failed, opened, taken, created,
    );
    return true;
  },
  /** True: more is left. */
  clean(store: Store, now: number, piece: number) {
    const ids = JSON.stringify(store.all<{ id: number }>("SELECT id FROM news WHERE ends < ?", now - NEWS_DAYS * DAY).map(({ id }) => id));
    if (ids === "[]") return false;
    if (store.all(`DELETE FROM news_taken WHERE (player, news) IN (SELECT player, news FROM news_taken WHERE news IN (SELECT value FROM json_each(?)) LIMIT ${piece}) RETURNING 1`, ids).length === piece) return true;
    store.all("DELETE FROM news WHERE id IN (SELECT value FROM json_each(?))", ids);
    return false;
  },
};
