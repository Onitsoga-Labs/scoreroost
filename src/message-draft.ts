import type { NewsLine, Rewards, TemplateLine } from "../worker/contract";
import { MESSAGE_LIMITS, MOST_NAMES, type On, TRIGGER, namesInTexts } from "../worker/messages";
import type { Texts } from "../worker/texts";

/* What the forms for messages hold while a person writes, and how that becomes a save. No screen here, so a test reads it too. */

const DAY = 86_400_000;

/* ---- Texts in several languages ---- */

export type Words = { title: string; text: string };
/** What was typed, by language. */
export type Written = Record<string, Words>;

/** The English name of a language, such as "Brazilian Portuguese" for `pt-br`. */
export function languageName(tag: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** The languages of the app, and others that a text has already, such as one that came over the API. */
export const languagesOf = (app: string[], old?: { title: Texts | null; text: Texts; friend?: Texts }) => [...new Set([...app, ...[old?.title, old?.text, old?.friend].flatMap((one) => (one && typeof one !== "string" ? Object.keys(one) : []))])];

const said = (one: Texts | null | undefined, language: string, first: string) => (typeof one === "string" ? (language === first ? one : "") : (one?.[language] ?? ""));
export const writtenOf = (languages: string[], old?: { title: Texts | null; text: Texts }): Written =>
  Object.fromEntries(languages.map((one) => [one, { title: said(old?.title, one, languages[0]!), text: said(old?.text, one, languages[0]!) }]));

const has = ({ title, text }: Words) => !!title.trim() || !!text.trim();
export const wrongText = (text: string, most: number) => (text.trim().length > most ? `Use ${most} characters or fewer. These are ${text.trim().length}.` : undefined);
/** What is still missing, in one sentence, or nothing. The first language is what everyone gets who reads none of the others. */
export function lacksText(written: Written): string | undefined {
  const [first, ...more] = Object.keys(written) as [string, ...string[]];
  const named = (one: string) => (more.length ? ` in ${languageName(one)}` : "");
  for (const one of [first, ...more]) {
    const words = written[one]!;
    if (one !== first && !has(words)) continue;
    if (!words.title.trim()) return `Write a title${named(one)}.`;
    if (!words.text.trim()) return `Write a text${named(one)}.`;
    if (wrongText(words.title, MESSAGE_LIMITS.title) || wrongText(words.text, MESSAGE_LIMITS.text)) return `The words${named(one)} are too long.`;
  }
}
/** As a save takes it. One text alone, in the first language, needs no language. */
export function textsOf(written: Written): { title: Texts; text: Texts } {
  const [first] = Object.keys(written);
  const used = Object.entries(written).filter(([, words]) => has(words));
  if (used.length === 1 && used[0]![0] === first) return { title: used[0]![1].title.trim(), text: used[0]![1].text.trim() };
  return { title: Object.fromEntries(used.map(([one, { title }]) => [one, title.trim()])), text: Object.fromEntries(used.map(([one, { text }]) => [one, text.trim()])) };
}
/** The language that a player with this one reads, or null while nothing is written. */
export const readsIn = (written: Written, asked: string) => [asked, asked.split("-")[0]!, ...Object.keys(written)].find((one) => written[one] && has(written[one])) ?? null;

/* ---- The texts that the app sends by itself ---- */

/** Every trigger that a template can have: worker/schemas.ts. `about` ends "Sent …". `thing` is what `of` names. The ready words are in English. */
export const MOMENTS = {
  "goal.done": { label: "An achievement is done", about: "When a player completes an achievement or a quest.", thing: "achievement or quest", title: "You did it", text: "You completed {title}." },
  "streak.ends": { label: "A streak ends soon", about: "Before a player loses a streak. The streak needs a warning time.", thing: "streak", title: "Your streak ends soon", text: "Play before the day is over to keep your streak of {days}." },
  "level.up": { label: "A new level", about: "When a player reaches a level.", thing: "currency", title: "Level {level}", text: "You reached level {level} in {title}." },
  "period.closed": { label: "A board's period closes", about: "To the best players of a day, a week, a month or a season.", thing: "board", title: "You finished number {place}", text: "{title} is over. You finished number {place}." },
  "counter.full": { label: "A counter is full again", about: "When a refill reaches the top, for example energy or lives.", thing: "counter", title: "{title} is full", text: "You're ready for another round." },
  "friend.passed": { label: "A friend passed them", about: "Some hours after a friend took their place on a board. The place in the text is the friend's.", thing: "board", title: "{friend} passed you", text: "{friend} is now number {place} in {title}." },
  invite: { label: "An invite to play", about: "When a friend invites them to play.", thing: null, title: "{friend} invites you", text: "{friend} wants to play with you." },
  "friend.asked": { label: "A friend request", about: "When someone asks to be their friend.", thing: null, title: "New friend request", text: "{friend} wants to be your friend." },
  room: { label: "News about a match", about: "When a match is ready, when it's the player's turn, before the time for that turn is over, when the match ended without them there, or when someone played against what they left behind.", thing: "news about a match", title: "News about your match", text: "Open the game to see it." },
  tournament: { label: "News about a tournament", about: "Before a tournament starts, when a match of it is ready, or when it's over or cancelled.", thing: "news about a tournament", title: "News about your tournament", text: "Open the game to see what's next." },
  creation: { label: "News about something they made", about: "When others can see something that the player made, or when it's taken down.", thing: "news about something they made", title: "News about what you made", text: "Open the game to see if others can find it." },
  "board.starts": { label: "A board starts soon", about: "News for everyone before a season or an event starts.", thing: "board", title: "{title} starts soon", text: "Get ready for the first round." },
  "board.ends": { label: "A board ends soon", about: "News for everyone before a season or an event ends.", thing: "board", title: "{title} ends soon", text: "There's still time to climb." },
  "sale.ends": { label: "A sale ends soon", about: "News for everyone before an item is no longer sold. The item needs an end for its sale.", thing: "item", title: "Last chance for {title}", text: "{title} is only for sale for a short time." },
  come_back: { label: "A player stays away", about: "Some days after a player last played. It only rings, for players who said yes to news.", thing: null, title: "The next round is waiting", text: "Play a round today." },
  rule: { label: "A rule sends it", about: "You pick this text in a rule, and the rule decides when.", thing: null, title: "Welcome back", text: "It's good to see you again." },
  server: { label: "Your server sends it", about: "Your server names this text and fills in its own names.", thing: null, title: "Fixed", text: "The bug in {level} is gone. Thanks for telling us." },
} as const satisfies Record<On, { label: string; about: string; thing: string | null; title: string; text: string }>;
export type Moment = keyof typeof MOMENTS;
/** Those that a person can choose. */
export const OFFERED = Object.keys(MOMENTS) as Moment[];
const ORDER = Object.keys(MOMENTS);
/** By what sets them off, so that a save, which changes the order that the app keeps, moves no line of the page. */
export const byMoment = (all: TemplateLine[]) => [...all].sort((a, b) => (ORDER.indexOf(a.on) + 99) % 99 - (ORDER.indexOf(b.on) + 99) % 99);
export const isMoment = (on: string): on is Moment => Object.hasOwn(MOMENTS, on);

/** Where `of` is a word and no key: each word, and what it means. */
const OF: Partial<Record<Moment, Record<string, string>>> = {
  room: { ready: "A match is ready", your_turn: "It's their turn", turn_ends: "Their turn ends soon", result: "A match ended without them there", stand_in: "Someone played against what they left behind" },
  tournament: { soon: "It starts soon", match: "Their match is ready", ended: "It's over", cancelled: "It's cancelled" },
  creation: { shown: "Others can see it", taken_down: "It's taken down" },
};

/** Ready words for one word of `of`, where those of its kind say too little. */
const READY: Partial<Record<string, { title: string; text: string }>> = {
  "room ready": { title: "Your match is ready", text: "Open the game to play {title}." },
  "room your_turn": { title: "It's your turn", text: "Make your move in {title}." },
  "room turn_ends": { title: "Your turn ends soon", text: "You still have a move to make in {title}." },
  "room result": { title: "Your match is over", text: "Open the game to see how {title} ended." },
  "room stand_in": { title: "Someone played against you", text: "Open the game to see how it went in {title}." },
};
/** What a text is about, in a list of them. */
export function aboutText({ on, of }: Pick<TemplateLine, "on" | "of">) {
  if (!isMoment(on)) return on;
  const word = of ? OF[on]?.[of] : undefined;
  return MOMENTS[on].label + (word ? `: ${word[0]!.toLowerCase()}${word.slice(1)}` : "");
}
export const readyFor = (on: Moment, of: string) => READY[`${on} ${of}`] ?? MOMENTS[on];

/** What a text of this kind can be about, by key and title. Only what the server takes. */
export function thingsFor(on: Moment, { boards, ...data }: Pick<Rewards, "streaks" | "goals" | "currencies" | "counters" | "items"> & { boards: { key: string; title: string; period: string; unchecked?: boolean }[] }) {
  const all: Partial<Record<Moment, { key: string; title: string }[]>> = {
    "goal.done": data.goals,
    "streak.ends": data.streaks.filter(({ warn_before }) => warn_before),
    "level.up": data.currencies.filter(({ levels }) => levels),
    "counter.full": data.counters.filter(({ refill, for: whose }) => (refill?.amount ?? 0) > 0 && whose === "player"),
    "period.closed": boards.filter(({ period }) => ["day", "week", "month", "season"].includes(period)),
    "friend.passed": boards.filter(({ unchecked }) => !unchecked),
    "board.starts": boards.filter(({ period }) => ["season", "once"].includes(period)),
    "board.ends": boards.filter(({ period }) => ["season", "once"].includes(period)),
    "sale.ends": data.items.filter(({ ends }) => ends),
  };
  if (OF[on]) return Object.entries(OF[on]).map(([key, title]) => ({ key, title }));
  return (all[on] ?? []).map(({ key, title }) => ({ key, title }));
}

/** A line of a text as a save takes it. */
export const toSave = ({ reads: _, ...one }: TemplateLine) => one;

/** Kinds whose text a caller names, as `fits` in worker/app-object/inbox.ts finds them. */
const BY_KEY = new Set<string>(["rule", "server", "come_back"]);
/**
 * What to send for a new or changed text. The first that fits is sent, and a save puts what it has before the rest. So a text for one thing goes with the others for
 * that thing, and one for all goes with its whole kind, those for one thing first. The rest is left out, because its order says nothing about this one.
 * shortcut: one request has room for about 15 texts in 50 languages. Send them in parts, the last ones first, when a kind has more beside one for all.
 */
export function withText(all: TemplateLine[], one: ReturnType<typeof toSave>) {
  if (BY_KEY.has(one.on)) return [one];
  const near = all.filter(({ on, of, key }) => on === one.on && (key === one.key || one.of === null || of === one.of));
  const at = near.findIndex(({ key }) => key === one.key);
  const same = near.filter(({ key }) => key !== one.key).map(toSave);
  same.splice(at < 0 ? same.length : at, 0, one);
  return [...same.filter(({ of }) => of !== null), ...same.filter(({ of }) => of === null)];
}

/** Made-up values for the preview, so that a text shows as a player reads it. */
export const EXAMPLE: Record<string, string | number> = { title: "Sky Race", days: 12, level: 5, place: 3, friend: "Ann" };
/** The names in the texts that this kind does not fill in, or what is wrong with them. */
export function wrongNames(on: Moment, written: Written) {
  const used = namesInTexts(...Object.values(written).flatMap(({ title, text }) => [title, text]));
  const { names } = TRIGGER[on];
  const wrong = names && used.find((name) => !names.includes(name));
  if (wrong) return `This text can't use {${wrong}}. ${names.length ? `It can use ${names.map((name) => `{${name}}`).join(" and ")}.` : "It has no names to fill in."}`;
  return !names && used.length > MOST_NAMES ? `Use ${MOST_NAMES} names or fewer.` : undefined;
}

/* ---- Moments ---- */

/** A moment as a `datetime-local` field writes it, in the time zone of the browser. */
export const local = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
export const inUtc = (time: number) => `${new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** What is wrong with the times of news, by field. `now` is the time of the app, and `begun` the start of news that is live already. The server decides again. */
export function wrongTimes({ starts, ends }: { starts: string | null; ends: string }, now: number, most: number, begun?: number) {
  const from = begun ?? (starts === null ? now : new Date(starts).getTime());
  const to = new Date(ends).getTime();
  return {
    starts: begun === undefined && starts && from < now - 60_000 ? "This time is over. Choose a later one, or start now." : undefined,
    ends: !ends || Number.isNaN(from) ? undefined : to <= Math.max(from, now) ? "The end has to be after the start, and not over yet." : to > from + most * DAY ? `News can stay for up to ${most} days.` : undefined,
  };
}

/** How news is now, for its line. */
export const stateOf = ({ state, starts }: Pick<NewsLine, "state" | "starts">, now: number) => (state === "live" && Date.parse(starts) > now ? "waits" : state);

/** The ids that somebody pasted, one on each line or with commas between them. */
export const idsIn = (text: string) => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
