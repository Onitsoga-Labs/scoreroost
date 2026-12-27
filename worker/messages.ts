import type { Texts } from "./texts";

/** Messages to players: what the inbox (app-object/inbox.ts) and the pages say in the same words. */

/** What can make the app tell a player something. A template names one, and what it is about with `of`. This is the only list. */
export const TRIGGERS = [
  "streak.ends",
  "goal.done",
  "level.up",
  "period.closed",
  "friend.passed",
  "friend.asked",
  "counter.full",
  "room", // `of`: `your_turn`, `turn_ends`, `ready`, `result` or `stand_in`.
  "invite",
  "creation", // `of`: `shown` or `taken_down`.
  "rule",
  "server",
  "come_back",
  "tournament", // `of`: `soon`, `match`, `ended` or `cancelled`.
  "board.starts",
  "board.ends",
  "sale.ends",
] as const;
export type On = (typeof TRIGGERS)[number];

/**
 * What `of` may name for each trigger, which names its texts can use, and which setting of its own it has. A list of words is `of` itself.
 * `names` null: the developer's server sends names of its own with the message.
 */
export const TRIGGER: Record<On, { of: "streaks" | "goals" | "currencies" | "boards" | "counters" | "items" | readonly string[] | null; names: readonly string[] | null; own?: "top" | "after_days" | "hours_before" }> = {
  "streak.ends": { of: "streaks", names: ["title", "days"] },
  "goal.done": { of: "goals", names: ["title"] },
  "level.up": { of: "currencies", names: ["title", "level"] },
  "period.closed": { of: "boards", names: ["title", "place"], own: "top" },
  "friend.passed": { of: "boards", names: ["title", "friend", "place"] },
  "friend.asked": { of: null, names: ["friend"] },
  "counter.full": { of: "counters", names: ["title"] },
  room: { of: ["your_turn", "turn_ends", "ready", "result", "stand_in"], names: ["title", "place"] },
  invite: { of: null, names: ["friend"] },
  creation: { of: ["shown", "taken_down"], names: [] },
  rule: { of: null, names: ["title"] },
  server: { of: null, names: null },
  come_back: { of: null, names: [], own: "after_days" },
  tournament: { of: ["soon", "match", "ended", "cancelled"], names: ["title", "place"] },
  "board.starts": { of: "boards", names: ["title"], own: "hours_before" },
  "board.ends": { of: "boards", names: ["title"], own: "hours_before" },
  "sale.ends": { of: "items", names: ["title"], own: "hours_before" },
};
/** A reminder, and the news that somebody played against what a player left behind, need a text of their own: one for all news about a match was not written for them. */
export const needsOwn = (kind: On, of?: string | null) => kind === "room" && (of === "turn_ends" || of === "stand_in");
/** The setting that a text about this has. */
export const ownOf = (on: On, of?: string | null) => (on === "room" && of === "turn_ends" ? "hours_before" : TRIGGER[on].own);
/** Names of its own that a text for the server can have. */
export const MOST_NAMES = 8;
/** Templates of one app, players in one call, gifts in one message, and messages in one inbox. */
export const MESSAGE_LIMITS = { templates: 30, players: 100, gifts: 5, inbox: 100, title: 80, text: 500 };
/** The most hours before something that a text about it can go out. */
export const MOST_BEFORE = 72;
/** What a template has when it says nothing else. */
export const USUAL = { inbox_days: 30, top: 100, hours_before: 24, every_hours: 20, after_days: 7 };
/** And what the setting for push has. `quiet` is by the player's own clock. */
export const USUAL_PUSH = { quiet: { from: "21:00", to: "10:00" }, a_day: 2, awaited_a_day: 10, news_a_day: 1 };
/** Somebody waits for this player, so it rings at once and has a limit of its own. */
export const isAwaited = (kind: On, of?: string) => (kind === "room" && of !== "stand_in") || kind === "invite" || (kind === "tournament" && of === "match");
/** What draws a player back or sells something. It rings only for who said yes to news too. */
export const needsNews = (kind: On, of?: string) => ["come_back", "board.starts", "board.ends", "sale.ends"].includes(kind) || (kind === "tournament" && of === "soon");

/** About how many players can take a gift of news in the game on one day. Each take writes 3 rows, and each part of the gift 3 more. `rows`: what they may write on that day. */
export const takesADay = (rows: number, parts: number) => Math.floor(rows / (3 + 3 * parts));

const NAME = /\{(\w{1,32})\}/g;
/** The names in curly brackets that these texts use, in every language. */
export const namesInTexts = (...all: Texts[]) => [...new Set(all.flatMap((texts) => (typeof texts === "string" ? [texts] : Object.values(texts))).flatMap((text) => [...text.matchAll(NAME)].map(([, name]) => name!)))];
/** Puts the values in the place of the names. A name without a value stays as it is, so that somebody sees what is missing. */
export const fillText = (text: string, values: Record<string, string | number>) => text.replace(NAME, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
/** The same in every language. */
export const fillTexts = (texts: Texts, values: Record<string, string | number>): Texts =>
  typeof texts === "string" ? fillText(texts, values) : Object.fromEntries(Object.entries(texts).map(([language, text]) => [language, fillText(text, values)]));

/** The size of a message is the real limit: 8 KB for all its languages. */
export const MOST_LANGUAGES = 50;
/** The text for a player who asked for this language: the whole tag, its first part, the app's first language, and then the first text there is. */
export function textIn(texts: Texts, asked: string | null, languages: string[]): string {
  if (typeof texts === "string") return texts;
  const tag = asked?.toLowerCase().replaceAll("_", "-");
  const found = [tag, tag?.split("-")[0], languages[0]].find((one) => one !== undefined && Object.hasOwn(texts, one));
  return found === undefined ? Object.values(texts)[0]! : texts[found]!;
}
