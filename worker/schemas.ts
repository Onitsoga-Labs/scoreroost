import { z } from "zod";
import { DAY, MOST, hasPeriods, isDay } from "./app-object/day";
import { type AppPart, OURS, TRIES, type Wording, type WordingPart, wordsFor } from "./clef-words";
import { COUNTRIES } from "./countries";
import { APP_TABLES, INBOX_DAYS, TIMES, type Time } from "./end-dates";
import { VERSION, compareVersions } from "./versions";
import { ICONS } from "./icons";
import { CATEGORIES, CATEGORY_WORDS, LANGUAGES, MOST_SCREENSHOTS, PLATFORMS, PLAY_MODES, PRICES, STATUSES, STORES, TYPES, UNSEEN as HIDDEN, plain } from "./listing-words";
import type { Looks } from "./looks";
import { DEFAULTS_COUNT, isDefault } from "./player-name";
import { CONFIG_LIMITS, CREATIONS, CREATION_REASONS, type CreationReason, CRASHES, DAILY_DRAW, EXPERIMENTS, FIX_REASONS, GAME_VERSIONS, GIFT_CODES, GROUPS, GUEST_DAYS, ITEMS, INVITES, INVITE_LINKS, KEEP_PERIODS, MATCHMAKING, MODULE_ROOMS, NEAR, MOST_AHEAD_DAYS, MOST_COMPARED, MOST_SEGMENTS, NAME_LENGTH, NAME_WAIT, NAME_WORDS, PLAYER_CARDS, RECENT, PLAY_DATA, PLAY_STEPS, PURCHASES, ROOMS, RULES, STAND_INS, LADDER, TOURNAMENTS, SAVES_ROOM, SEASON_DAYS, SIMULATED, TEAM_SIZE, UNUSUAL, WORDING, idForm } from "./numbers";
import { MOST_BEFORE, MOST_NAMES, TRIGGER, TRIGGERS, USUAL, USUAL_PUSH, namesInTexts, ownOf } from "./messages";
import { PARTS } from "./puzzle";
import { MAIL_WORDS, MOST_RETURNS, MOST_SIGN_IN_IDS, MOST_STEAM_APP, OWN_WORDS, PAGE_WORDS, PLAY_SECRET, SIGN_IN_ID, STEAM_KEY, mayReturn } from "./sign-in-words";
import { MOST_LANGUAGES, type Texts, language, texts } from "./texts";

/** What a caller may send. One place, so that the API, the agent's tools and the docs cannot disagree. */

/** An IP address, also with a port. */
export const isAddress = (text: string) => [text, text.replace(/:\d+$/, "")].some((part) => z.ipv4().safeParse(part).success || z.ipv6().safeParse(part).success);

/**
 * A short id of the developer's own. We cannot recognise every name, but an email address does not fit,
 * and neither do an IP address or a phone number with a plus sign.
 */
const id = (max: number) =>
  z
    .string()
    .regex(idForm(max), `Use 1 to ${max} letters, numbers or _ . : | - and never an email address.`)
    .refine((text) => !isAddress(text), "An IP address is not allowed here.");

export const playerId = id(128);
export const eventKey = id(128);
const code = (what: string) => z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, `Use 1 to 32 letters, numbers, _ or - for ${what}.`);
export const boardKey = code("a board key");
export const segment = code("a segment");
export const period = z.iso.date();
export const moment = z.iso.datetime({ offset: true }).transform((text) => Date.parse(text));

// Far from the largest whole number that JavaScript keeps exact, so that no step or sum can pass it.
const whole = z.int().min(-MOST).max(MOST);

/** A few small values that we keep and give back, such as an avatar number. Codes only: a text that people write can hold a name. */
const PERSONAL = /^(e_?mail|mail|ip|phone|mobile|tel|(user|nick|first|last|full|display|real|sur)?_?name|birthday|dob|gender|religion|address)$|_(e?mail|phone|name)$/i;
const valueName = (where: string) =>
  z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/)
    .refine((key) => !PERSONAL.test(key), `${where} no names, email or home addresses, phone numbers, IP addresses, birthdays, gender or religion. A player's public name goes in \`name\`.`);
export const small = z
  .record(
    valueName("`look` and `show` take"),
    z.union([z.number(), z.boolean(), id(64)]),
  )
  .refine((values) => Object.keys(values).length <= 8, "Use 8 values at most.");

/** The same, kept as text in UTC, so that a board reads back as it was sent. */
const exact = moment.transform((at) => new Date(at).toISOString());
const minutes = z.int().min(0).max(7 * 24 * 60); // An event older than 7 days is refused, so a longer wait would promise too much.

/** How people are shown a score. The score itself stays a whole number everywhere: worker/app-object/format.ts. */
const shown = z.strictObject({
  as: z.enum(["number", "time"]).default("number"),
  decimals: z.int().min(0).max(3).default(0), // With `time`: what one of the score is. Seconds, tenths, hundredths or milliseconds.
  unit: z.string().trim().min(1).max(12).regex(/^[^\x00-\x1f\x7f]+$/, "Send a short plain text.").nullable().default(null),
});
export type Shown = z.infer<typeof shown>;
/** How a thing looks to players: worker/looks.ts. */
const PICTURE = /^picture:[\w-]{16}$/;
export const looks = {
  description: z.string().trim().min(1).max(160).nullable(), // Players read it under the title.
  icon: z.union([z.enum(ICONS), z.string().regex(PICTURE, "Use the name of one of our drawings, or `picture:` and the id of a picture that was uploaded for this app.")]).nullable(),
  banner: z.string().regex(PICTURE, "Use `picture:` and the id of a banner that was uploaded for this app.").nullable(),
};
/** What the top places get when a period ends: worker/app-object/timer.ts. */
const prizes = z
  .array(
    z.union([
      z.strictObject({ to: z.int().min(1).max(100), currency: code("a key"), amount: z.int().min(1).max(1e6) }),
      z.strictObject({ to: z.int().min(1).max(100), item: code("a key"), amount: z.int().min(1).max(1e6) }),
    ]),
  )
  .max(5)
  .refine((list) => list.every((one, i) => !i || one.to > list[i - 1]!.to), "Each prize needs a higher `to` than the one before.");
export type Prize = z.infer<typeof prizes>[number];

const settings = {
  mode: z.enum(["first", "best", "latest", "total"]),
  order: z.enum(["high", "low"]).default("high"),
  period: z.enum(["all", "day", "week", "month", "season", "once", "last_24_hours", "last_7_days"]).default("all"),
  starts: exact.nullable().default(null), // For `once`: the moments when its only period starts and ends.
  ends: exact.nullable().default(null),
  season_start: period.nullable().default(null), // The first day of the first season. The others follow it.
  season_days: z.int().min(SEASON_DAYS.least).max(SEASON_DAYS.most).nullable().default(null),
  one_period: z.boolean().default(false),
  opens_before: minutes.default(0),
  closes_after: minutes.default(0),
  ties: z.enum(["shared", "tiebreak"]).default("shared"),
  tiebreak_order: z.enum(["high", "low"]).default("low"),
  segment: z.boolean().default(false),
  // These may change on a board in use. Left out, each stays as it is: worker/app-object/board.ts.
  list_from: whole.nullable().optional(),
  public: z.boolean().optional(),
  page: z.boolean().optional(), // On a page of ours, for whoever has its link: worker/embed.ts. Only while the board is public.
  archived: z.boolean().optional(),
  // Fair play, all off until the developer turns it on: worker/app-object/run.ts.
  least: whole.nullable().optional(),
  most: whole.nullable().optional(),
  run_code: z.boolean().optional(),
  least_seconds: z.int().min(1).max(86_400).nullable().optional(),
  most_each_second: z.int().min(1).max(MOST).nullable().optional(),
  // The game itself sends these scores, with the app's public key, and they can be faked. Not in LIVE: it cannot change on a board in use.
  unchecked: z.boolean().optional(),
  // Teams have places here too: worker/app-object/team.ts. Not in LIVE: what came before would be in no team.
  teams: z.boolean().optional(),
  shown: shown.optional(),
  prizes: prizes.optional(),
  buckets: z.boolean().default(false),
  // These may change on a board in use too, and stay when they are left out.
  description: looks.description.optional(),
  icon: looks.icon.optional(),
  banner: looks.banner.optional(),
  // The id of the leaderboard at Steam that gets these scores: worker/app-object/steam.ts. Steam gives no 0.
  steam: z.int().min(1).max(2 ** 32 - 1).nullable().optional(),
  // How many ended periods stay. Older ones are deleted: worker/app-object/old-periods.ts. Null keeps all.
  keep_periods: z.int().min(KEEP_PERIODS.least).max(KEEP_PERIODS.most).nullable().optional(),
  // Marks scores this many times further out than usual, for a person: worker/app-object/unusual.ts.
  unusual: z.int().min(UNUSUAL.least).max(UNUSUAL.most).nullable().optional(),
  // Each score that the game sends needs a signature: worker/app-object/waiting.ts. Only with `unchecked`.
  signed: z.boolean().optional(),
  // Each score that the game sends waits for the yes of the developer's server, in the same file. Only with `unchecked`.
  proof: z.boolean().optional(),
  // A list for each thing that players built, in place of one for all: worker/app-object/creations.ts. Not in LIVE: what came before would be in no list.
  creations: z.boolean().optional(),
};
export type BoardSettings = z.infer<z.ZodObject<typeof settings>> & Looks & { list_from: number | null; public: boolean; page: boolean; archived: boolean; steam: number | null; shown: Shown; prizes: Prize[]; creations?: boolean };

const title = z.string().trim().min(1).max(80);
export const board = z
  .strictObject({ key: boardKey, title, ...settings })
  .refine((board) => hasPeriods(board) || !(board.one_period || board.opens_before || board.closes_after), {
    message: "one_period, opens_before and closes_after need a board with a period.",
  })
  .refine((board) => (board.period === "season") === (board.season_start !== null) && (board.period === "season") === (board.season_days !== null), {
    message: "A board with period season needs season_start and season_days, and no other board takes them.",
  })
  .refine((board) => (board.period === "once") === (board.starts !== null) && (board.period === "once") === (board.ends !== null), {
    message: "A board with period once needs starts and ends, and no other board takes them.",
  })
  .refine(({ starts, ends }) => starts === null || ends === null || (Date.parse(ends) > Date.parse(starts) && Date.parse(ends) - Date.parse(starts) <= SEASON_DAYS.most * DAY), {
    message: "`ends` must be after `starts`, by 366 days at most.",
  })
  .refine((board) => !(board.period === "once" && board.one_period), { message: "A board that runs once has one entry for each player already, so leave out one_period." })
  .refine((board) => !(board.mode === "total" && board.one_period), { message: "A total has an entry for each period, so one_period does not work with it." });
export type BoardInput = z.infer<typeof board>;
export const saveBoards = z.strictObject({ boards: z.array(board).min(1).max(20), check: z.boolean().default(false) });

/** What was played, on a board with a list for each creation: worker/app-object/creations.ts. `creation_version`: the one that the round began on. */
export const creationCode = typedCodeOf(8);
export const ofCreation = { creation: creationCode.optional(), creation_version: z.int().min(1).optional() };
const result = { score: whole, tiebreak: whole.optional(), version: whole.optional(), period: period.optional(), show: small.optional() };

/** One thing that a player did, besides a score. */
export const action = z.strictObject({ name: code("an action"), amount: z.int().min(1).max(1e9).default(1) });
/**
 * A public name, or null to take it away. No rule here, so that a name that is too long never costs a score: worker/player-name.ts has the rules.
 */
const name = z.string().nullable().optional();
/** Where the player is who chose the name, for the AI check. A code that we do not know counts as none, so that it never costs a score: worker/countries.ts. */
const nameCountry = z.string().max(64).nullable().optional();
/** Minutes from UTC at the player's place. We use it to find their own day, and do not keep it. */
export const utcOffset = z.int().min(-840).max(840);

/** What the game runs on: a platform of the profile, or "other". */
const platform = z.enum([...(Object.keys(PLATFORMS) as (keyof typeof PLATFORMS)[]), "other"]);
/** Where a player plays. A store alone says too little, because one can sell for several platforms. */
const playedOn = { platform: platform.optional(), store: z.enum(Object.keys(STORES) as (keyof typeof STORES)[]).optional() };
const storeOfPlatform = (sent: { platform?: string; store?: string }) => sent.store === undefined || sent.platform !== undefined;
const NO_PLATFORM = { path: ["store"], message: "Send `platform` with `store`." };
/** Both as one text, to read the numbers and the players of one source: `sourceOf` in worker/listing-words.ts. */
export const source = z.string().refine((text) => {
  const [on, from, ...more] = text.split("/");
  return !more.length && platform.safeParse(on).success && playedOn.store.safeParse(from).success;
}, "Send a platform, such as `ios`, or a platform and a store, such as `windows/steam`.");

export const event = z.strictObject({
  player: playerId,
  occurred_at: moment,
  segment: segment.optional(),
  look: small.optional(),
  name,
  country: nameCountry,
  guest: z.boolean().optional(), // True marks a new player, false takes the mark away, left out changes nothing.
  scores: z.array(z.strictObject({ board: boardKey, ...result, ...ofCreation, run: z.string().min(1).max(64).optional() })).min(1).max(10).optional(),
  actions: z.array(action).max(10).optional(),
  utc_offset: utcOffset.optional(),
  segments: z.literal(false).optional(), // The player said no to player segments. A yes has a call of its own.
  ...playedOn,
}).refine((event) => event.scores || event.actions?.length, { message: "An event needs `scores` or `actions`." }).refine(storeOfPlatform, NO_PLATFORM);

export const lookChange = z
  .strictObject({ look: small.optional(), name, country: nameCountry, by_player: z.boolean().default(false), occurred_at: moment, ...playedOn, signed_in_with: z.lazy(() => signedInWith), opened: z.literal(true).optional(), guest: z.literal(true).optional() }) // `by_player`: the player chose the name in the game, so the wait between two changes counts.
  .refine(storeOfPlatform, NO_PLATFORM)
  .refine((sent) => sent.look !== undefined || sent.name !== undefined || sent.platform !== undefined || sent.signed_in_with !== undefined || sent.opened, "Send `look`, `name`, `platform`, `signed_in_with` or `opened`.")
  .refine((sent) => !sent.by_player || sent.name !== undefined, { path: ["by_player"], message: "`by_player` says who chose the `name`, so send one." })
  .refine((sent) => !sent.guest || sent.opened, { path: ["guest"], message: "`guest` goes together with `opened`." });
/** The player's own name, from a game. Null takes it away. With `check` nothing is saved. */
export const gameName = z.strictObject({ name: z.string().max(200).nullable(), check: z.boolean().default(false) });
/** The developer's answer to one player's name: worker/app-object/player.ts. */
export const nameDecision = z.strictObject({ decision: z.enum(["keep", "refuse", "stop", "allow"]), name: z.string().min(1).max(64).optional() }); // `name`: the text that the person read. It can have changed since.
const readFirst = ({ decision, name }: z.output<typeof nameDecision>) => name !== undefined || (decision !== "keep" && decision !== "refuse");
/** For the pages, with the player or the team that it is about. */
export const decisionOn = <Shape extends z.ZodRawShape>(who: Shape) =>
  z.strictObject({ ...who, ...nameDecision.shape }).refine((sent) => readFirst(sent as never), { path: ["name"], message: "Send the name that you decided on." });
export type NameDecision = z.output<typeof nameDecision>["decision"];
/** A visitor reports the name that a public board shows. */
export const nameReport = z.strictObject({ handle: z.string().min(1).max(32), name: z.string().min(1).max(64) });

/** One event alone may ask where the player stands after it. A batch may not: it would read each board again for each line. */
export const oneEvent = event.safeExtend({ places: z.boolean().optional() });
/** Several events in one request, each with the key that POST /v1/events takes as a header. */
export const batchLine = event.safeExtend({ key: eventKey });
export const eventBatch = z.strictObject({ events: z.array(batchLine).min(1).max(50) });
/** The same list before each line is read by itself, so that one that does not fit is refused alone. */
export const eventLines = z.strictObject({ events: z.array(z.unknown()).min(1).max(50) });

export const importBatch = z.strictObject({
  board: boardKey,
  entries: z.array(z.strictObject({ player: playerId, occurred_at: moment, segment: segment.optional(), ...result })).min(1).max(100),
});
export type ImportBatch = z.infer<typeof importBatch>;

/* ---- What an app is set up with besides boards: streaks, currencies and goals ---- */

const on = code("an action");
export const ruleKey = code("a key");
/** Who may do something: the developer's server, or in the game the players who signed in, or all players with guests. It is always in a field `from`. */
export const sentBy = z.enum(["server", "signed_in", "everyone"]);
/** One thing that a player gets. */
export const gift = z.union([
  z.strictObject({ currency: ruleKey, amount: z.int().min(1).max(1_000_000_000) }),
  z.strictObject({ item: ruleKey, amount: z.int().min(1).max(1_000_000) }),
  z.strictObject({ goal: ruleKey }),
]);
export type Gift = z.output<typeof gift>;
/** The same without a goal, for what is given again and again. */
const goods = z.union([gift.options[0], gift.options[1]]);
const namedOnce = (gives: Gift[]) => unique(gives, (give) => ("currency" in give ? `currency ${give.currency}` : "item" in give ? `item ${give.item}` : `goal ${give.goal}`));
const whole0 = (most: number) => z.int().min(0).max(most);
/** `off`: it counts nothing more, and a player's progress leaves it out. What players have stays. */
const rule = { key: ruleKey, title, off: z.boolean().default(false) };
/** The same for a kind that players see. */
const seen = { ...rule, description: looks.description.default(null), icon: looks.icon.default(null), banner: looks.banner.default(null) };
const unique = <Item>(items: Item[], by: (item: Item) => string) => new Set(items.map(by)).size === items.length;

export const streak = z
  .strictObject({
    ...seen,
    on,
    every: z.enum(["day", "week"]).default("day"),
    day_starts: whole0(720).default(0), // Minutes after midnight at the player's place.
    freezes: z.strictObject({ start: whole0(5).default(0), max: whole0(10).default(0), earn_every: whole0(365).default(0) }).prefault({}),
    warn_before: whole0(720).default(0), // Minutes before the day ends. 0 is off.
    // Weekdays that need no action, Monday is 1. In order, so that the same days are the same setting.
    days_off: z
      .array(z.int().min(1).max(7))
      .max(6)
      .refine((days) => unique(days, String), "Name each day once.")
      .overwrite((days) => [...days].sort())
      .default([]),
    unchecked: z.boolean().optional(), // The game itself may send its action, as on a board with the mark. A player can fake it. Left out, it stays as it is, as on a board.
  })
  .refine((streak) => streak.every === "day" || !streak.days_off.length, { path: ["days_off"], message: "Only a streak of days has days off." });
export const currency = z.strictObject({
  ...seen,
  levels: z
    .union([
      z.strictObject({ first: z.int().min(1).max(1e9), growth: whole0(100).default(0) }),
      z.strictObject({ steps: z.array(z.int().min(1).max(MOST)).min(1).max(100).refine((steps) => steps.every((step, i) => !i || step > steps[i - 1]!), "Each level needs more points than the one before.") }),
    ])
    .nullable()
    .default(null),
  earn: z
    .array(z.strictObject({ on, each: z.int().min(-1e6).max(1e6).refine((each) => each !== 0, "Send a number other than 0."), day_cap: z.int().min(1).max(1e12).nullable().default(null), wait_seconds: whole0(86_400).default(0) }))
    .max(10)
    .refine((earn) => unique(earn, (one) => one.on), "Name each action once.")
    .default([]),
  // A time in which the `earn` rules give more. By the moment of the event.
  boost: z
    .strictObject({ times: z.int().min(2).max(10), starts: moment, ends: moment })
    .refine((boost) => boost.starts < boost.ends, { message: "`ends` must be after `starts`." })
    .nullable()
    .default(null),
  most: z.int().min(1).max(MOST).nullable().default(null), // Gains stop here.
});
export const goal = z
  .strictObject({
    ...seen,
    steps: z.array(z.strictObject({ on, count: z.int().min(1).max(1e12) })).min(1).max(5).refine((steps) => unique(steps, (step) => step.on), "Name each action once."),
    levels: z.array(z.int().min(1).max(1e12)).min(2).max(10).refine((levels) => levels.every((level, i) => !i || level > levels[i - 1]!), "Each level needs a higher count than the one before.").nullable().default(null),
    secret: z.boolean().default(false),
    after: z.array(ruleKey).max(10).default([]),
    starts: moment.nullable().default(null),
    ends: moment.nullable().default(null),
    for: z.enum(["player", "everyone", "team"]).default("player"), // `team`: one count for each team.
    gives: z.array(goods).max(5).refine(namedOnce, "Name each currency and each item once.").default([]),
    freeze: ruleKey.nullable().default(null), // The key of a streak that gets one freeze.
    resets: z.enum(["never", "day", "week", "month"]).default("never"), // By UTC, as a counter.
    unchecked: z.boolean().optional(), // As on a streak.
    daily_draw: z.boolean().optional(), // Only some of these are on each day: app-object/draw.ts. Left out, it stays as it is.
    // The API names of achievements at Steam: one, or one for each level. Left out they stay, and null takes them away.
    steam: z.array(z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/, "Use the API name from Steamworks: letters, numbers, `_`, `.` and `-`.")).min(1).max(10).nullable().optional(),
  })
  .refine((goal) => !goal.levels || (goal.steps.length === 1 && goal.steps[0]!.count === goal.levels.at(-1)), { message: "`levels` needs one step, and its `count` is the last level." })
  .refine((goal) => goal.starts === null || goal.ends === null || goal.starts < goal.ends, { message: "`ends` must be after `starts`." })
  .refine((goal) => goal.for === "player" || !goal.after.length, { message: "A shared achievement or quest cannot wait for one that each player reaches alone." })
  .refine((goal) => goal.for === "player" || goal.resets === "never", { path: ["resets"], message: "A shared achievement or quest does not start again. Leave `resets` out." })
  .refine((goal) => goal.for === "player" || !goal.unchecked, { path: ["unchecked"], message: "Only an achievement or a quest of one player can have `unchecked`." })
  .refine((goal) => !goal.daily_draw || (goal.for === "player" && goal.resets === "day" && !goal.secret), { path: ["daily_draw"], message: "The daily draw takes quests of one player that reset each day and are not secret." })
  .refine((goal) => !goal.steam || goal.for === "player", { path: ["steam"], message: "Only an achievement or a quest of one player can have `steam`." })
  .refine((goal) => !goal.steam || goal.steam.length <= (goal.levels?.length ?? 1), { path: ["steam"], message: "`steam` takes one API name, or one for each level." })
  .refine((goal) => !goal.steam || unique(goal.steam, (name) => name), { path: ["steam"], message: "Name each achievement at Steam once." });
export type StreakInput = z.infer<typeof streak>;
export type CurrencyInput = z.infer<typeof currency>;
export type GoalInput = z.infer<typeof goal>;

/* ---- Counters and rules: worker/app-object/{counter,custom}.ts ---- */

export const counter = z
  .strictObject({
    ...seen,
    for: z.enum(["player", "everyone"]).default("player"),
    start: whole.default(0),
    least: whole.default(0),
    most: whole.default(MOST),
    // A negative amount wears the counter down.
    refill: z.strictObject({ amount: whole.refine((amount) => amount !== 0, "Send a number other than 0."), every_seconds: z.int().min(1).max(31_536_000) }).nullable().default(null),
    resets: z.enum(["never", "day", "week", "month"]).default("never"),
    secret: z.boolean().default(false),
    // On: anybody with the public key can read the number. Left out, it stays as it is, so that a file without it does not close it.
    public: z.boolean().optional(),
  })
  .refine((counter) => counter.least <= counter.start && counter.start <= counter.most, "`start` must be from `least` to `most`.")
  .refine((counter) => !counter.public || (counter.for === "everyone" && !counter.secret), { path: ["public"], message: "Only a counter with `for: \"everyone\"` that is not secret can be public." });

export const COMPARE = ["=", "!=", "<", "<=", ">", ">="] as const;
/** A whole number, or the name of something that the setup has. */
export type Side = number | string;
export type Condition = [Side, (typeof COMPARE)[number], Side] | { all: Condition[] } | { any: Condition[] } | { not: Condition };
/** What a condition can name, each with a key, besides `amount`. The docs make their table from this list, so it cannot fall behind. */
export const NAMES = ["counter", "balance", "level", "streak", "goal", "tier", "rating", "segment"] as const;
/**
 * What only the condition of a player segment can name, besides NAMES without `segment`. The two lists are closed on purpose, and a test holds them:
 * no country, platform, city, name, look or sign-in, and nothing that a player wrote. A rule reaches these through a segment, because that respects a player's no.
 */
export const PLAYER_NAMES = ["player.days_away", "player.days_known", "player.guest"] as const;
const SIDE = new RegExp(`^(amount|${PLAYER_NAMES.join("|").replaceAll(".", "\\.")}|(${NAMES.join("|")})\\.[A-Za-z0-9_-]{1,32})$`);
const isSide = (side: unknown) => (typeof side === "string" ? SIDE.test(side) : whole.safeParse(side).success);

/**
 * What is wrong with a condition, or null. A condition is data that a developer sends, so we read it ourselves:
 * the walk stops at the sixth level, and no depth of input can fill the stack.
 */
function wrongCondition(value: unknown) {
  let comparisons = 0;
  const walk = (node: unknown, depth: number): string | null => {
    if (depth > 5) return "A condition can be 5 levels deep at most.";
    if (Array.isArray(node)) {
      if (node.length !== 3 || !isSide(node[0]) || !(COMPARE as readonly unknown[]).includes(node[1]) || !isSide(node[2])) {
        return "A comparison is [left, one of = != < <= > >=, right]. A side is a whole number, `amount`, or a name such as `counter.energy`.";
      }
      return ++comparisons > MOST_COMPARED ? `A condition can have ${MOST_COMPARED} comparisons at most.` : null;
    }
    const [key, ...others] = node && typeof node === "object" ? Object.keys(node) : [];
    const inner = key && !others.length ? (node as Record<string, unknown>)[key] : undefined;
    if (key === "not") return walk(inner, depth + 1);
    if ((key === "all" || key === "any") && Array.isArray(inner) && inner.length) {
      for (const one of inner) {
        const wrong = walk(one, depth + 1);
        if (wrong) return wrong;
      }
      return null;
    }
    return "A condition is a comparison, `{ all: [...] }`, `{ any: [...] }` or `{ not: ... }`.";
  };
  return walk(value, 1);
}

const conditionOf = (wrong: (value: unknown) => string | null) => (z
  // Not `z.custom`: the MCP server must write every input as a JSON Schema, and it cannot write that one.
  .unknown()
  .superRefine((value, ctx) => {
    const message = wrong(value);
    if (message) ctx.addIssue({ code: "custom", message, continue: false }); // What asks for more after this can take it apart.
  })
  // For the docs and for an editor. The check above is what counts.
  .meta({ title: "condition", anyOf: [{ type: "array", minItems: 3, maxItems: 3, items: { type: ["string", "integer"] } }, { type: "object", properties: { all: { type: "array" }, any: { type: "array" }, not: {} } }] })) as unknown as z.ZodType<Condition, Condition>;

/** Every side of a condition. It is as deep as `wrongCondition` lets through. */
export const sidesOf = (when: Condition): Side[] => (Array.isArray(when) ? [when[0], when[2]] : "not" in when ? sidesOf(when.not) : ("all" in when ? when.all : when.any).flatMap(sidesOf));
const ofPlayer = (side: Side) => (PLAYER_NAMES as readonly Side[]).includes(side);
export const condition = conditionOf(
  (value) =>
    wrongCondition(value) ??
    (sidesOf(value as Condition).some(ofPlayer) ? "The names that start with `player.` work only in the condition of a player segment. Make a segment with this condition, and name it in the rule, such as `segment.away`." : null),
);

/** A page on the web that others are sent to. Nothing here opens it. */
export const webAddress = z
  .string()
  .max(300)
  .refine((text) => {
    const url = URL.canParse(text) ? new URL(text) : null;
    return url?.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
  }, "Send the whole https address of a page, such as https://game.example/privacy.")
  .transform((text) => new URL(text).href);

/** The id of an app of ours: worker/apps.ts makes them. */
export const appId = z.string().regex(/^[A-Za-z0-9_-]{16}$/, "Use the id of an app.");

export const effect = z
  .strictObject({
    add: ruleKey.optional(), // A counter, with `amount`.
    set: ruleKey.optional(), // A counter, with `to`.
    act: code("an action").optional(), // An action, with `amount`.
    tell: code("what to tell").optional(), // A code for the webhook `rule.tell`.
    points: ruleKey.optional(), // A currency, with `amount`. Below 0 takes, never below 0.
    item: ruleKey.optional(), // An item, with `amount`. It only gives.
    message: ruleKey.optional(), // A template with `on: "rule"`: app-object/inbox.ts.
    amount: z.union([whole, z.literal("amount")]).optional(),
    to: whole.optional(),
    app: appId.optional(), // With `act`: another app of the workspace gets the action: worker/studio.ts.
  })
  .refine(
    ({ add, set, act, tell, points, item, message, amount, to, app }) =>
      (app === undefined || act !== undefined) &&
      [add, set, act, tell, points, item, message].filter((what) => what !== undefined).length === 1 &&
      (amount !== undefined) === (add !== undefined || act !== undefined || points !== undefined || item !== undefined) &&
      (to !== undefined) === (set !== undefined) &&
      (act === undefined || amount === "amount" || (amount! >= 1 && amount! <= 1e9)) &&
      (points === undefined || (typeof amount === "number" && amount !== 0 && Math.abs(amount) <= 1e6)) &&
      (item === undefined || (typeof amount === "number" && amount >= 1 && amount <= ITEMS.a_rule)),
    "An effect is { add, amount }, { set, to }, { act, amount from 1 to 1,000,000,000 }, { points, amount from -1,000,000 to 1,000,000 and not 0 }, { item, amount from 1 to 1,000 }, { tell } or { message }. `amount` may be the text `amount` for `add` and `act`, and only `act` takes `app`.",
  );

export const customRule = z.strictObject({
  ...rule,
  on,
  when: condition.nullable().default(null),
  once: z.enum(["always", "day", "week", "ever"]).default("always"),
  do: z.array(effect).min(1).max(5),
  trial: z.boolean().default(false),
});
export type CounterInput = z.infer<typeof counter>;
export type Effect = z.infer<typeof effect>;
export type RuleInput = z.infer<typeof customRule>;
/** The developer's own change of a counter: by an amount, or to a number. */
export const counterChange = z
  .strictObject({ counter: ruleKey, add: whole.optional(), set: whole.optional() })
  .refine((sent) => (sent.add === undefined) !== (sent.set === undefined), "Send `add` or `set`, and only one of them.");
/** The same for a counter that everyone shares, without a player. Only to a number, so that the same call twice is one change. */
export const totalSet = z.strictObject({ counter: ruleKey, set: whole });

/* ---- Player segments: worker/app-object/segment.ts. A `segment` of a board is something else. ---- */

/** The names of `when` are checked with the whole setup: worker/app-object/setup.ts. */
export const playerSegment = z.strictObject({ ...rule, when: conditionOf(wrongCondition) });
export type SegmentInput = z.infer<typeof playerSegment>;
/** A player's own choice. False: they are in no segment. */
export const segmentChoice = z.strictObject({ on: z.boolean() });
/** `from` is the `next` of the page before. */
export const segmentPart = z.strictObject({ segment: ruleKey, from: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0) });

/* ---- Leagues: worker/app-object/league.ts ---- */

export const league = z.strictObject({
  ...seen,
  on,
  tiers: z.array(title).min(1).max(10), // Their names, the lowest first.
  size: z.int().min(10).max(50).default(30), // The most players in one group.
  up: z.int().min(1).max(10).default(5),
  down: z.int().min(0).max(10).default(5),
  public: z.boolean().default(false), // On: a page with a player's token shows them their group, so the names and scores of others.
});
export type LeagueInput = z.infer<typeof league>;
export const leagueKey = code("a league key");

/* ---- Live config: worker/app-object/config.ts ---- */

/** Any JSON. Not a type that names itself: the type check of a call to an app's object never ends on one. */
export type Json = string | number | boolean | null | object;
export const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
/** The secrets that have a form of their own: our keys and tokens, a private key and a live key of Stripe. Nobody can recognise the others, so every page also says that values are public. */
export const SECRET = /sr_([sca]k|p[st]|wh)_[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY|[sr]k_live_/;

/** What is wrong with the size of a value, or null. It goes down one level at a time and stops at the limit, so no depth of input can fill the stack. */
function wrongSize(value: unknown, bytes: number) {
  for (let level = [value], depth = 0; level.length; depth++) {
    if (level.some((one) => typeof one === "number" && !Number.isFinite(one))) return "This number is too large.";
    const inner = level.filter((one) => one !== null && typeof one === "object");
    if (inner.length && depth >= CONFIG_LIMITS.depth) return `A value can be ${CONFIG_LIMITS.depth} levels deep at most.`;
    level = inner.flatMap((one) => Object.values(one as object));
  }
  return bytesOf(value) > bytes ? `A value can take up ${bytes / 1024} KB as JSON at most.` : null;
}
function wrongValue(value: unknown) {
  if (value === undefined) return "Send a value, or `null` to remove it.";
  const wrong = wrongSize(value, CONFIG_LIMITS.bytes);
  if (wrong) return wrong;
  return SECRET.test(JSON.stringify(value)) ? "This looks like a secret. Everyone who has your public key can read these values, so replace that secret now if it was real." : null;
}
// `unknown` and not `z.json()`: that one calls itself for each level, and the MCP server cannot write it down.
export const configValue = z.unknown().superRefine((value, ctx) => {
  const wrong = wrongValue(value);
  if (wrong) ctx.addIssue({ code: "custom", message: wrong });
}) as unknown as z.ZodType<Json, Json>;
/** `value: null` removes the value. A note or a `for` that is left out stays, and null removes it. A note is for the people of the studio only. */
export const configItem = z.strictObject({
  key: ruleKey,
  value: configValue,
  note: z.string().trim().min(1).max(CONFIG_LIMITS.note).refine((text) => !SECRET.test(text), "This looks like a secret. Never write one down here.").nullable().optional(),
  // Another value for the players of a segment. The first one that a player is in counts, and everybody else gets `value`.
  for: z
    .array(z.strictObject({ segment: ruleKey, value: configValue.refine((value): boolean => value !== null, "Send a value. To remove it, leave out this line.") }))
    .min(1)
    .max(MOST_SEGMENTS)
    .refine((list) => unique(list, (one) => one.segment), "Name each player segment once.")
    .nullable()
    .optional(),
});
export type ConfigItem = z.infer<typeof configItem>;

/** What a player sends along for others. Codes only, so that nobody can write a message in it. */
export const playData: z.ZodType<Record<string, string | number | boolean>> = z
  .record(valueName("`data` takes"), z.union([z.number(), z.boolean(), code("a value")]))
  .refine((values) => Object.keys(values).length <= PLAY_DATA.values, `Use ${PLAY_DATA.values} values at most.`)
  .refine((values) => bytesOf(values) <= PLAY_DATA.bytes, `\`data\` can take up ${PLAY_DATA.bytes} bytes as JSON at most.`);
/** What only the developer's server sends along: any JSON object. A game reads it. */
export const serverData: z.ZodType<object> = z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
  const wrong = wrongSize(value, PLAY_DATA.server) ?? (SECRET.test(JSON.stringify(value)) ? "This looks like a secret. Players can read `data`, so replace that secret now if it was real." : null);
  if (wrong) ctx.addIssue({ code: "custom", message: wrong });
});
export const catalogPart = z.strictObject({ apps: z.literal("all").optional() });

/** An email address, as we use it. */
export const emailAddress = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const hex = z.string().regex(/^[0-9a-fA-F]{6}$/, "Send 6 hex digits, without #.");
/** What a developer may choose for a frame and for the sign-in page: worker/embed.ts has the fonts. */
export const frameLook = z.strictObject({
  bg: hex.optional(),
  text: hex.optional(),
  accent: hex.optional(),
  look: z.enum(["dark", "light", "auto"]).optional(),
  font: z.enum(["ours", "system", "serif", "mono"]).optional(),
});

/** Sentences of the developer's own, each by its name. */
const ownWords = <Name extends string>(names: readonly Name[]) =>
  z.partialRecord(z.enum(names), z.string().trim().min(1).max(OWN_WORDS).refine(plain, "Send one line of plain words, without an email address, a web address or a phone number.")).nullable().optional();
const idAt = (of: "apple" | "google") => z.string().max(155).regex(SIGN_IN_ID[of].form, SIGN_IN_ID[of].says).nullable().optional();
/** Sign-in with a code by email, and the sign-in page: worker/app-object/sign-in-setup.ts. A field that is left out stays, and null takes it away. */
export const signInSettings = z.strictObject({
  email: z.boolean().optional(),
  contact: z.union([z.email().max(254), webAddress], "Send an email address or the https address of a page.").nullable().optional(), // Of the developer, for players.
  mail: ownWords(MAIL_WORDS),
  page: z
    .strictObject({
      ways: z.array(z.enum(["apple", "email", "google"])).max(3).refine((ways) => unique(ways, (one) => one), "Name each way once.").optional(), // None: the page takes a code from the game only.
      apple: idAt("apple"),
      google: idAt("google"),
      returns: z
        .array(z.string().max(300).refine(mayReturn, "Send the whole address in small letters, such as https://game.example/signed-in, com.example.game:/signed-in or http://127.0.0.1/signed-in without a port. No user name, no # and no `code` or `state` of its own."))
        .max(MOST_RETURNS)
        .refine((returns) => unique(returns, (one) => one), "Name each address once.")
        .optional(),
      look: frameLook.extend({ radius: z.int().min(0).max(24).optional(), logo: z.boolean().optional() }).nullable().optional(),
      words: ownWords(PAGE_WORDS),
    })
    .nullable()
    .optional(),
  delete_with: z.strictObject({ apple: idAt("apple"), google: idAt("google") }).nullable().optional(), // While the page is off: the ids of the page that deletes.
});
export type SignInSettings = z.output<typeof signInSettings>;
/** What is saved of it: no field is null, and one that is not there is off or empty. */
export type SignInNow = { email?: true; contact?: string; mail?: SignInSettings["mail"]; page?: NonNullable<SignInSettings["page"]>; delete_with?: { apple?: string; google?: string } };

/** How names work in an app. A field that is left out keeps its value: worker/app-object/player.ts has the defaults. */
export const nameSettings = z.strictObject({
  from: sentBy, // Who sets a name.
  number: z.enum(["shared", "always", "never"]),
  longest: z.int().min(NAME_LENGTH.least).max(NAME_LENGTH.most),
  spaces: z.boolean(),
  characters: z.enum(["plain", "marks", "english"]), // Of players and teams. plain: letters of any language, digits and _. marks: also - and '. english: A to Z, digits and _.
  change_days: z.int().min(0).max(NAME_WAIT).nullable(), // Null: a player who changed the name once cannot do it again.
  refuse: z.array(z.string().trim().min(1).max(60).regex(/[\p{L}\p{Nd}]/u, "Use a letter or a digit.")).max(NAME_WORDS),
  allow: z.array(z.string().trim().min(1).max(NAME_LENGTH.most)).max(NAME_WORDS),
  unblock: z.array(z.string().trim().toLowerCase().max(60).refine(isDefault, "This word is not one of the default blocked words, so there is nothing to take out.")).max(DEFAULTS_COUNT), // The defaults that the developer took out.
});
/** A text of the developer that a model reads. By characters and not by the units of JavaScript, so that every script has the same room. */
const asked = (most: number) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((text) => [...text].length <= most, `Use ${most} characters at most.`)
    .refine((text) => !HIDDEN.test(text), "Use one line of plain text, without invisible characters.")
    .refine((text) => !SECRET.test(text), "This looks like a secret. Never write one down here.")
    .refine((text) => !hasContact(text), "Leave out email addresses and IP addresses.")
    .meta({ maxLength: most });
const sureness = z.number().min(WORDING.least).max(WORDING.most).multipleOf(WORDING.step, "Use 2 digits after the point at most.");
/** One part of the wording of the AI checks, with the fields of ours: worker/clef-words.ts. A field that is left out is ours, so the two numbers are compared as they will be. */
const wordingOf = <Part extends WordingPart>(part: Part) =>
  z
    .strictObject(Object.fromEntries(Object.entries(OURS[part]).map(([field, ours]) => [field, (typeof ours === "number" ? sureness : asked(field.startsWith("question") || field === "orders" ? WORDING.question : WORDING.meaning)).optional()])))
    .superRefine((sent, ctx) => {
      const { unsure_from, refuse_from } = wordsFor(part, sent) as { unsure_from?: number; refuse_from?: number };
      if (unsure_from === undefined || refuse_from === undefined || unsure_from <= refuse_from) return;
      const low = sent.unsure_from !== undefined;
      ctx.addIssue({ code: "custom", path: [low ? "unsure_from" : "refuse_from"], message: low ? `\`unsure_from\` can't be above \`refuse_from\`, which is ${refuse_from}.` : `\`refuse_from\` can't be below \`unsure_from\`, which is ${unsure_from}.` });
    }) as unknown as z.ZodType<Partial<Wording[Part]>, Partial<Wording[Part]>>;
const part = <Part extends AppPart>(name: Part) => wordingOf(name).nullable().optional();
export const checkConfig = z.strictObject({ names: part("names"), messages: part("messages"), texts: part("texts"), pictures: part("pictures") });
/** The same for the check of uploads, on the desk. */
export const uploadWording = wordingOf("uploads");
/** The texts of one message, in all languages. */
const TEXT_BYTES = 8 * 1024;
const messageTexts = { title: texts(80), text: texts(500) };
const messageLook = { picture: looks.banner.default(null), icon: looks.icon.default(null), group: code("a group").nullable().default(null) };
/** What the app says by itself when something happens: worker/messages.ts has what can. What `of` names is checked with the whole setup: worker/app-object/inbox.ts. */
const messageTemplate = z
  .strictObject({
    key: ruleKey,
    on: z.enum(TRIGGERS),
    of: ruleKey.nullable().default(null), // Left out, for all of its kind.
    ...messageTexts,
    data: serverData.nullable().default(null),
    ...messageLook,
    ends_hours: z.int().min(1).max(720).nullable().default(null), // Null: after `inbox_days`.
    top: z.int().min(1).max(1000).optional(), // For `period.closed`: how many places hear of it.
    hours_before: z.int().min(1).max(MOST_BEFORE).optional(), // For what is about a moment that comes.
    // Push. `to` left out is the inbox only.
    to: z.array(z.enum(["inbox", "push"])).min(1).max(2).refine((all) => unique(all, (one) => one), "Name each place once.").optional(),
    friend: texts(40).optional(), // What stands for `{friend}` on a phone, such as "A friend": Apple and Google never get the name.
    sound: z.boolean().optional(), // False rings without a sound.
    every_hours: z.int().min(0).max(720).optional(), // So long after one push the next one with this text can come to the same player.
    after_days: z.int().min(2).max(60).optional(), // For `come_back`: how long the player has been away.
    off: z.boolean().default(false),
  })
  .refine(({ on, of }) => of === null || (TRIGGER[on].of !== null && (typeof TRIGGER[on].of === "string" || TRIGGER[on].of.includes(of))), { path: ["of"], message: "This `on` does not take that `of`." })
  .refine(({ on, top }) => top === undefined || TRIGGER[on].own === "top", { path: ["top"], message: "Only `period.closed` takes `top`." })
  .refine(({ on, of, hours_before }) => hours_before === undefined || ownOf(on, of) === "hours_before", { path: ["hours_before"], message: "Only `board.starts`, `board.ends`, `sale.ends` and `room` with `of: \"turn_ends\"` take `hours_before`." })
  .refine(({ on, after_days }) => after_days === undefined || TRIGGER[on].own === "after_days", { path: ["after_days"], message: "Only `come_back` takes `after_days`." })
  .refine(({ on, to }) => on !== "come_back" || to?.join() === "push", { path: ["to"], message: "Who is away reads no inbox, so `come_back` needs `to: [\"push\"]`." })
  .refine(({ on, to }) => on !== "creation" || !to?.includes("push"), { path: ["to"], message: "`creation` never rings on a device. Leave `to` out." })
  .refine(({ to, friend, title, text }) => !to?.includes("push") || friend !== undefined || !namesInTexts(title, text).includes("friend"), { path: ["friend"], message: "Apple and Google never get the name of a friend. Send the words that stand for `{friend}` there, such as \"A friend\"." })
  .refine(({ title, text }) => bytesOf([title, text]) <= TEXT_BYTES, "The texts of one message can take up 8 KB as JSON at most, in all languages.");
export type TemplateInput = z.output<typeof messageTemplate>;
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write a time as 21:00.");
/** What rings on devices, for all texts of the app. */
export const pushSetting = z.strictObject({
  quiet: z.strictObject({ from: timeOfDay, to: timeOfDay }).refine(({ from, to }) => from !== to, "Quiet hours need two different times. Send null for none.").nullable().default(USUAL_PUSH.quiet), // By the player's own clock.
  a_day: z.int().min(1).max(10).default(USUAL_PUSH.a_day), // For one player.
  awaited_a_day: z.int().min(1).max(50).default(USUAL_PUSH.awaited_a_day), // The same for what somebody waits for, counted apart.
  news_a_day: z.int().min(1).max(3).default(USUAL_PUSH.news_a_day), // For the whole app.
  web: z.boolean().default(false), // Push in browsers. The copy makes the pair of keys.
  web_open: webAddress.nullable().default(null), // The page that a press in a browser opens.
});
export type PushSetting = z.output<typeof pushSetting>;

/* Health, as a setup takes it. */
/** A version of a game. Four numbers could be an IP address, so there are three at most. */
export const gameVersion = z
  .string()
  .max(GAME_VERSIONS.length)
  .regex(VERSION, "A version has one to three numbers, such as `1.4.0`, and can end with `-beta.2` or `+123`. Write a fourth number as `1.2.3+4`.");
/** An A/B test on live config: worker/app-object/experiment.ts. The values as they are now are the variant `a`, so nobody sends that one. */
export const experiment = z
  .strictObject({
    key: ruleKey,
    title,
    variants: z
      .array(
        z
          .record(ruleKey, configValue.refine((value): boolean => value !== null, "Send a value. A test can't remove one."))
          .refine((values) => Object.keys(values).length > 0, "Name at least one value.")
          .refine((values) => Object.keys(values).length <= EXPERIMENTS.values, `Use ${EXPERIMENTS.values} values at most.`),
      )
      .min(1)
      .max(EXPERIMENTS.variants),
    // What is counted: an action, an achievement or a quest that is reached, or a new player who is back so many days after the first one.
    goal: z.union([z.strictObject({ action: code("an action") }), z.strictObject({ goal: ruleKey }), z.strictObject({ back: z.int().min(1).max(EXPERIMENTS.back) })]),
    share: z.int().min(EXPERIMENTS.share.least).max(EXPERIMENTS.share.most).default(100), // Percent of the players.
    starts: period.refine((day) => day < "2100", "Choose a day before 2100.").optional(), // A UTC day. Left out, it is tomorrow, or as it was.
    days: z.int().min(EXPERIMENTS.days.least).max(EXPERIMENTS.days.most).default(EXPERIMENTS.days.usual),
    off: z.boolean().default(false), // Stops it.
  })
  .refine(({ goal, days }) => !("back" in goal) || days >= goal.back + EXPERIMENTS.days.least, { path: ["days"], message: `With \`back\`, use at least ${EXPERIMENTS.days.least} days more than that.` });
export type ExperimentInput = z.output<typeof experiment>;
const platformRule = z
  .strictObject({ oldest: gameVersion.optional(), newest: gameVersion.optional() })
  .refine(({ oldest, newest }) => oldest !== undefined || newest !== undefined, "Send `oldest`, `newest` or both.")
  .refine(({ oldest, newest }) => oldest === undefined || newest === undefined || compareVersions(oldest, newest) <= 0, "`oldest` can't be above `newest`.");
/** The oldest version that may still play, and the newest one. `must` is the text for a game that is too old, and `offer` for one that is not the newest. `refuse`: calls that write are refused from one that is too old. */
export const gameVersions = z
  .strictObject({
    platforms: z.partialRecord(z.enum(Object.keys(PLATFORMS) as (keyof typeof PLATFORMS)[]), platformRule).refine((all) => Object.keys(all).length > 0, "Send at least one platform."),
    must: texts(GAME_VERSIONS.text).optional(),
    offer: texts(GAME_VERSIONS.text).optional(),
    refuse: z.boolean().default(false),
  })
  .refine(({ must, offer }) => bytesOf([must, offer]) <= GAME_VERSIONS.bytes, `Both texts can take up ${GAME_VERSIONS.bytes / 1024} KB as JSON at most, in all languages.`);
export type GameVersions = z.output<typeof gameVersions>;

/**
 * The parts in a setup. The file of a part has the rest: `check`, `settings` and `words` in worker/app-object/parts.ts.
 * `PART_LISTS` are lists of things with a key, each with the word for one of them. `templates` are in `messages`. `PART_SETTINGS` are the settings beside them.
 * Left out, each stays, also with `complete`. A list that is sent with `complete` turns off what it leaves out, but for `items` and `products`.
 */
export const PART_LISTS = { items: "item", products: "product", groups: "group", rooms: "room", ladders: "ladder", module_rooms: "module_room", tournaments: "tournament", templates: "template" } as const;
export type PartList = keyof typeof PART_LISTS;
export const PART_SETTINGS = ["messages", "languages", "invites", "invite_links", "player_cards", "recent_players", "item_use", "purchases", "crashes", "game_versions", "creations"] as const;
export type PartSetting = (typeof PART_SETTINGS)[number];
const price = z.strictObject({ currency: ruleKey, amount: z.int().min(1).max(1e9) });
/** Something that a player can own, or with `holds` a bundle, which is unpacked when somebody gets it. */
export const item = z
  .strictObject({
    ...seen,
    kind: code("a kind").nullable().default(null), // The developer's own word for a group of items.
    stack: z.boolean().default(false), // Whether a player can own more than one.
    most: z.int().min(1).max(1e9).optional(), // Of a stack, for one player.
    slots: z.array(ruleKey).max(ITEMS.slots).refine((slots) => unique(slots, (one) => one), "Name each slot once.").default([]), // Where it can be worn.
    holds: z.array(goods).min(1).max(ITEMS.held).refine(namedOnce, "Name each currency and each item once.").optional(),
    price: price.nullable().default(null),
    // Of the sale only. What a player owns stays.
    starts: exact.nullable().default(null),
    ends: exact.nullable().default(null),
    secret: z.boolean().default(false), // Left out of the public list.
  })
  .refine(({ holds, stack, most, slots }) => !holds || (!stack && most === undefined && !slots.length), { path: ["holds"], message: "Nobody owns a bundle, so one with `holds` has no `stack`, `most` or `slots`." })
  .refine(({ holds, stack, most }) => !!holds || stack || (most ?? 1) === 1, { path: ["most"], message: "A player can own more than 1 only with `stack`." })
  .refine(({ starts, ends }) => starts === null || ends === null || starts < ends, { path: ["ends"], message: "`ends` must be after `starts`." })
  .overwrite(({ most, ...one }) => ({ ...one, ...(one.stack && { most: most ?? 999 }) }));
export type ItemInput = z.output<typeof item>;
const itemUse = z.strictObject({ from: sentBy.default("server"), show: z.boolean().default(false) });
/* Purchases. Its settings stand here, because the setup needs them. */
const storeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/, "Use the product ID from the store: letters, digits, dots, `_` and `-`.");
/** The bundle ID or the package name of a game at a store. */
const storeApp = z.string().regex(/^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9_-]+)+$/, "Use the bundle ID or the package name, such as com.example.game.").max(155);
/** `apple` and `google`: its ID in each store. `once` can be bought again. The other two can move to another player and end, so they give unique items only: worker/app-object/purchases.ts. */
export const product = z
  .strictObject({
    ...seen,
    kind: z.enum(["once", "permanent", "subscription"]),
    apple: storeId.nullable().default(null),
    google: storeId.nullable().default(null),
    gives: z
      .array(z.union([gift.options[0], gift.options[1]], "Name a currency or an item, with an amount."))
      .min(1)
      .max(PURCHASES.gives)
      .refine((gives) => unique(gives, (one) => ("item" in one ? `item ${one.item}` : `currency ${one.currency}`)), "Name each item and each currency once."),
  })
  .refine(({ apple, google }) => apple !== null || google !== null, "Name the product at one of the two stores: `apple` or `google`.");
export type ProductInput = z.output<typeof product>;
/** `from`: who sends a purchase. `test`: a live app takes test purchases too. */
export const purchaseSettings = z.strictObject({
  apple: z.array(storeApp).max(PURCHASES.bundles).refine((ids) => unique(ids, (one) => one), "Name each app once.").default([]),
  google: storeApp.nullable().default(null),
  from: sentBy.default("server"),
  test: z.boolean().default(false),
});

/** Where the page of an invite link leads. The page writes the code in the place of `{code}`. */
const withCode = (text: string) => text.split("{code}").length === 2;
const pageWithCode = z
  .string()
  .max(300)
  .refine((text) => withCode(text) && webAddress.safeParse(text.replace("{code}", "ABCDEFGH")).success && !new URL(text.replace("{code}", "ABCDEFGH")).host.includes("abcdefgh"), "Send an https address with `{code}` once, after the name of the website, such as https://play.example.com/?invite={code}.");
/** The schemes that do something else than open a game. */
const NO_GAME = /^(?:http|https|javascript|data|file|blob|vbscript|about|intent|view-source|sms|tel|mailto|ftp|smb|ssh|vnc|ms-.*|search.*):/;
const gameWithCode = z
  .string()
  .max(300)
  .refine((text) => withCode(text) && /^[a-z][a-z0-9+.-]{2,30}:\/\/[^\s"'<>\\]+$/.test(text) && !NO_GAME.test(text), "Send an https address, or one with your game's own scheme such as mygame://join/{code}. It needs `{code}` once.");
/** A kind of group on boards, such as a city: worker/app-object/groups.ts. */
export const group = z
  .strictObject({
    ...rule,
    from: z.enum(["server", "player"]).default("server"),
    values: z.array(segment).min(1).max(GROUPS.values).refine((values) => unique(values, (one) => one), "Name each value once.").optional(),
    least: z.int().min(GROUPS.least.least).max(GROUPS.least.most).default(GROUPS.least.usual),
    open: z.boolean().default(false),
    forget_days: z.int().min(GROUPS.forget.least).max(GROUPS.forget.most).nullable().optional(),
  })
  .refine(({ from, values }) => from === "server" || values, { path: ["values"], message: "A group that players choose needs `values`, the list that they choose from." })
  .refine(({ from, open, least }) => !open || (from === "player" && least >= GROUPS.open_least), { path: ["open"], message: `Only a group with \`from: "player"\` and \`least\` of ${GROUPS.open_least} or more can be open.` });
/** What players build and share: worker/app-object/creations.ts. `contact` is where anybody can write about one of them, and it is in each public answer. */
const creationsSetting = z.strictObject({
  from: sentBy.default("server"),
  show: z.enum(["at_once", "after_check", "after_person"]).default("after_person"),
  contact: webAddress,
  tags: z
    .array(z.strictObject({ key: ruleKey, title: z.string().trim().min(1).max(40) }))
    .max(CREATIONS.setup_tags)
    .refine((tags) => unique(tags, ({ key }) => key), "Use each key once.")
    .default([]),
  reports: z.int().min(CREATIONS.hold.least).max(CREATIONS.hold.most).default(CREATIONS.hold.usual),
  room_mb: z.int().min(CREATIONS.room_mb.least).max(CREATIONS.room_mb.most).default(CREATIONS.room_mb.usual),
});
export type CreationsSetting = z.output<typeof creationsSetting>;
const list = <Item extends z.ZodType<{ key: string }>>(item: Item, most: number) => z.array(item).max(most).refine((items) => unique(items, ({ key }) => key), "Use each key once.").optional();
/* Rooms: worker/live-room.ts and worker/app-object/rooms.ts. */
const clock = z.int().min(ROOMS.seconds.least).max(ROOMS.seconds.most).nullable().default(null);
/** A kind of match. `counts_as` names actions of players, as an event does. */
export const roomKind = z
  .strictObject({
    key: ruleKey,
    title,
    off: z.boolean().default(false),
    seats: z.strictObject({ least: z.int().min(ROOMS.seats.least).max(ROOMS.seats.most), most: z.int().min(ROOMS.seats.least).max(ROOMS.seats.most) }).refine(({ least, most }) => least <= most, "`least` cannot be above `most`."),
    moves: z.enum(["free", "turns", "together"]),
    turn_seconds: clock,
    round_seconds: clock,
    rounds: z.int().min(1).max(ROOMS.rounds).default(1),
    away_seconds: z.int().min(ROOMS.away.least).max(ROOMS.away.most).nullable().default(60), // Null: a match over days.
    when_left: z.enum(["last", "stop"]).default("last"),
    rematch: z.boolean().default(true),
    computers: z.boolean().default(false),
    referee: z.enum(["none", "agree", "server", "rules"]).default("none"),
    missed: z.int().min(1).max(ROOMS.misses).nullable().default(null), // Clocks in a row until a seat is lost. Null: `missesOf` in live-room/referee.ts.
    ladder: ruleKey.nullable().default(null),
    rated: z.boolean().default(true), // False: the ladder finds opponents, and no match moves it.
    matchmaking: z
      .strictObject({
        wait_seconds: z.int().min(MATCHMAKING.wait.least).max(MATCHMAKING.wait.most),
        match_on: z.array(z.string().regex(/^[a-z0-9_]{1,32}$/, "Use 1 to 32 small letters, numbers or _ for a name.")).max(MATCHMAKING.match_on).refine((names) => unique(names, (name) => name), "Name each field once.").default([]),
        wait_days: z.int().min(1).max(MATCHMAKING.days).nullable().default(null), // With the game closed, for a match over days.
      })
      .nullable()
      .default(null),
    // Players leave something behind, such as a team, and others play against it while they are away.
    stand_ins: z
      .strictObject({ from: sentBy.default("server"), offer: z.int().min(1).max(STAND_INS.offer.most).default(STAND_INS.offer.usual), keep_days: z.int().min(1).max(STAND_INS.keep_days.most).default(STAND_INS.keep_days.usual) })
      .nullable()
      .default(null),
    counts_as: z.strictObject({ played: action.shape.name.optional(), won: action.shape.name.optional() }).refine(({ played, won }) => played !== undefined || won !== undefined, "Name an action for `played`, `won` or both.").nullable().default(null),
  })
  .refine((kind) => (kind.moves === "turns") === (kind.turn_seconds !== null), { path: ["turn_seconds"], message: '`turn_seconds` goes with `moves: "turns"`, which needs it.' })
  .refine((kind) => kind.moves !== "together" || kind.round_seconds !== null, { path: ["round_seconds"], message: '`moves: "together"` needs `round_seconds`.' })
  .refine((kind) => kind.moves !== "free" || kind.away_seconds !== null, { path: ["away_seconds"], message: '`away_seconds: null` needs `moves` `turns` or `together`: only a missed clock ends a seat there.' })
  .refine((kind) => !kind.matchmaking?.wait_days || kind.away_seconds === null, { path: ["matchmaking", "wait_days"], message: "`wait_days` needs `away_seconds: null`: only a match over days can begin without its players." })
  .refine((kind) => !kind.stand_ins || (kind.referee === "rules" && kind.away_seconds === null && kind.seats.least === 2 && kind.seats.most === 2), { path: ["stand_ins"], message: '`stand_ins` needs `referee: "rules"`, 2 seats and `away_seconds: null`: your server plays the side of whoever is away.' })
  .refine((kind) => kind.rated || kind.ladder !== null, { path: ["rated"], message: "`rated: false` needs a `ladder`, whose ratings find the opponents." })
  .refine((kind) => !kind.counts_as || kind.referee !== "none", { path: ["counts_as"], message: "`counts_as` needs a `referee`." })
  .refine((kind) => kind.referee !== "rules" || (kind.moves === "turns" && kind.rounds === 1 && kind.round_seconds === null), { path: ["referee"], message: '`referee: "rules"` needs `moves: "turns"`, 1 round and no `round_seconds`: your server says when a turn or a round is over.' });
const closeCode = (usual: number) => z.int().min(4000).max(4999).default(usual);
/** A kind of room that the developer's module runs alone: worker/module-room.ts. `close`: the codes with which we close a line by ourselves. `near`: outside the EU, near the players. */
export const moduleRoomKind = z.strictObject({
  key: ruleKey,
  title,
  off: z.boolean().default(false),
  place: z.enum(["eu", "near"]).default("eu"),
  close: z.strictObject({ moved: closeCode(4003), over: closeCode(4002), noisy: closeCode(4004), old: closeCode(4005) }).prefault({}),
  messages: z.int().min(1).max(MODULE_ROOMS.messages.most).default(MODULE_ROOMS.messages.usual),
  message_bytes: z.int().min(1).max(MODULE_ROOMS.message_bytes).default(MODULE_ROOMS.message_bytes),
});
export type ModuleRoomKindInput = z.infer<typeof moduleRoomKind>;
/** Ratings from matches, shown on a board. */
export const ladder = z.strictObject({ key: ruleKey, title, off: z.boolean().default(false), board: boardKey, referee: z.enum(["agree", "server"]) });
export type RoomKindInput = z.infer<typeof roomKind>;
export type LadderInput = z.infer<typeof ladder>;

/* Tournaments: worker/app-object/tournament.ts. */
const minutesTo = (most: number, least = 0) => z.int().min(least).max(most);
/** The minutes from one start to the next. */
export const REPEATS = { never: Infinity, day: 1440, week: 10_080 } as const;
const contest = {
  ...seen,
  starts: exact.refine((at) => Date.parse(at) % 60_000 === 0, "Send a whole minute."), // The first one. The others are counted from it, by UTC.
  repeats: z.enum(["never", "day", "week"]).default("never"),
  sign_up_minutes: minutesTo(TOURNAMENTS.sign_up), // Before the start.
  from: sentBy.exclude(["everyone"]).default("server"),
  least: z.int().min(2).max(TOURNAMENTS.players.score).default(2),
  when: z.lazy(() => condition.refine((when) => !sidesOf(when).includes("amount"), "`amount` is the number of an event, and a sign-up has none.")).nullable().default(null),
  fee: z.strictObject({ currency: ruleKey, amount: z.int().min(1).max(TOURNAMENTS.fee) }).nullable().default(null),
  prizes: z
    .array(z.strictObject({ to: z.int().min(1).max(TOURNAMENTS.players.score), gives: z.array(gift).min(1).max(TOURNAMENTS.gives).refine(namedOnce, "Name each one once.") }))
    .max(TOURNAMENTS.prizes)
    .refine((prizes) => prizes.every(({ to }, i) => !i || to > prizes[i - 1]!.to), "Each `to` must be above the one before.")
    .default([]),
  public: z.boolean().default(false), // The public key reads the players, the matches and the results.
  tell_before: minutesTo(TOURNAMENTS.tell.most).default(TOURNAMENTS.tell.usual), // The reminder. 0 is off.
};
const ofMatches = {
  ...contest,
  most: z.int().min(2).max(TOURNAMENTS.players.matches).default(TOURNAMENTS.players.usual),
  seed_by: z.string().regex(new RegExp(`^(${NAMES.filter((name) => name !== "segment").join("|")})\\.[A-Za-z0-9_-]{1,32}$`), "Send the name of a number of a player, such as `rating.ranked`.").nullable().default(null),
  best_of: z.union([z.literal(1), z.literal(3), z.literal(5), z.literal(7)]).default(1),
  ready_minutes: minutesTo(TOURNAMENTS.ready).default(0), // Who did not say that they are there by then loses. 0: nobody has to.
  round_minutes: minutesTo(TOURNAMENTS.round.most, 1).default(TOURNAMENTS.round.usual),
  break_minutes: minutesTo(TOURNAMENTS.pause.most).default(TOURNAMENTS.pause.usual), // After each round. A result can be corrected in it.
  room: ruleKey.nullable().default(null), // A kind of live room. Without one, the server sends each game.
};
export const tournament = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...contest,
      kind: z.literal("score"),
      most: z.int().min(2).max(TOURNAMENTS.players.score).default(TOURNAMENTS.players.usual),
      board: boardKey,
      counts: z.enum(["best", "total"]).default("best"),
      lasts_minutes: z.int().min(TOURNAMENTS.lasts.least).max(TOURNAMENTS.lasts.most),
      late: z.boolean().default(false), // Players can sign up until the end.
    }),
    z.strictObject({ ...ofMatches, kind: z.literal("knockout") }),
    z.strictObject({ ...ofMatches, kind: z.literal("swiss"), rounds: z.int().min(1).max(TOURNAMENTS.rounds).nullable().default(null) }),
  ])
  .refine(({ least, most }) => least <= most, { path: ["least"], message: "`least` cannot be above `most`." })
  .refine((one) => one.sign_up_minutes > 0 || (one.kind === "score" && one.late), { path: ["sign_up_minutes"], message: "Without `late`, players need at least 1 minute to sign up." })
  .refine((one) => one.sign_up_minutes <= REPEATS[one.repeats], { path: ["sign_up_minutes"], message: "The sign-up cannot be longer than the time from one start to the next." })
  .refine((one) => one.kind !== "score" || one.lasts_minutes <= REPEATS[one.repeats], { path: ["lasts_minutes"], message: "It cannot last longer than the time from one start to the next." })
  .refine((one) => one.kind === "score" || one.ready_minutes < one.round_minutes, { path: ["ready_minutes"], message: "`ready_minutes` must be below `round_minutes`." });
export type TournamentInput = z.infer<typeof tournament>;
const seat = z.int().min(0).max(ROOMS.seats.most - 1);
/** What came out of a match: every seat once. Two with one place are a tie. */
export const roomResult = z
  .array(z.strictObject({ seat, place: z.int().min(1).max(ROOMS.seats.most), score: whole.optional() }))
  .min(1)
  .max(ROOMS.seats.most)
  .refine((lines) => unique(lines, ({ seat }) => String(seat)), "Name each seat once.");
export type RoomResult = z.infer<typeof roomResult>;
const round = z.int().min(1).max(ROOMS.rounds);
/** What the developer's server says of what a player left behind: app-object/stand-ins.ts. A game sends codes and numbers only, because other players see the card. */
export const cardOfServer = z.record(z.string(), z.unknown()).refine((card) => wrongSize(card, STAND_INS.bytes.card) === null, `Send a JSON object of ${STAND_INS.bytes.card} bytes at most.`);
const leftData = z.record(z.string(), z.unknown()).refine((data) => wrongSize(data, STAND_INS.bytes.data) === null, `Send a JSON object of ${STAND_INS.bytes.data / 1024} KB at most.`);
/* What the developer's server answers in a match with `referee: "rules"`: live-room/rules.ts. Fields that we don't know are dropped. */
const said = z.string().regex(new RegExp(`^[a-z0-9_]{1,${RULES.word}}$`), "Use 1 to 32 small letters, numbers or _.");
const views = { view: z.unknown().optional(), views: z.record(z.string(), z.unknown()).optional() };
export const rulesAnswers = {
  no: z.object({ no: said }),
  void: z.object({ void: said }),
  result: z.object({ ...views, result: roomResult }),
  turn: z.object({
    ...views,
    state: z.unknown().refine((state) => state !== undefined && state !== null, "Send the state of the match."),
    turn: z.object({ n: z.int().min(0).max(RULES.turns), seats: z.array(seat).max(ROOMS.seats.most).refine((seats) => new Set(seats).size === seats.length, "Name each seat once."), seconds: z.int().min(RULES.turn.least).max(RULES.turn.most).optional() }),
  }),
};
export type RulesAnswer = { [Form in keyof typeof rulesAnswers]: z.infer<(typeof rulesAnswers)[Form]> }[keyof typeof rulesAnswers];
/** What it answers when a game sends something that a player leaves behind: app-object/stand-ins.ts. Its own `data` or `card` takes the place of what the game sent. */
export const leaveAnswers = { no: rulesAnswers.no, ok: z.object({ ok: z.literal(true), data: leftData.optional(), card: cardOfServer.optional() }) };
export type LeaveAnswer = z.infer<typeof leaveAnswers.no> | z.infer<typeof leaveAnswers.ok>;
/** What a game says in a room. The size of a move is looked at by itself, so that the answer can name it. */
export const roomMessage = z.union([
  z.strictObject({ ready: z.boolean() }),
  z.strictObject({ remove: seat }),
  z.strictObject({ fill: z.int().min(0).max(ROOMS.seats.most - 1) }),
  z.strictObject({ id: z.int().min(1).max(MOST), round: round.default(1), move: z.json(), next: seat.optional(), as: seat.optional() }),
  z.strictObject({ done: round }),
  z.strictObject({ result: roomResult }),
  z.strictObject({ again: z.literal(true) }),
  z.strictObject({ leave: z.literal(true) }),
]);
export type RoomMessage = z.infer<typeof roomMessage>;
/** The one thing that a game says in the line. */
const matchFields = z.record(z.string().max(32), z.string().regex(/^[A-Za-z0-9_.-]{1,32}$/));
export const lineMessage = z.strictObject({
  join: z.union([
    z.strictObject({ party: typedCodeOf(8) }),
    z.strictObject({ fields: matchFields.optional(), party_of: z.int().min(2).max(ROOMS.seats.most).optional() }),
  ]),
});
/** The name of a room. */
export const roomId = z.string().regex(/^[0-9a-f]{32}$/, "Send `room` as the answer that made it has it: 32 hex characters.");
/** `data`: everybody with the code reads it. */
export const gameRoom = z.strictObject({ kind: ruleKey, data: playData.optional() });
/** Strangers for a match over days. */
export const findRoom = z.strictObject({ kind: ruleKey, fields: matchFields.optional() });
/** `yes`: the player agreed that others play against it. */
export const gameStandIn = z.strictObject({ yes: z.literal(true), data: leftData, card: playData.default({}) });
export const serverStandIn = z.strictObject({ yes: z.literal(true), data: leftData, card: cardOfServer.default({}) });
export const houseStandIn = z.strictObject({ data: leftData, card: cardOfServer.default({}), rating: z.int().min(LADDER.floor).max(STAND_INS.rating).optional() });
export const houseName = z.strictObject({ kind: ruleKey, name: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, "Use 1 to 32 letters, numbers, - or _ for a name.") });
export const againstRoom = z.strictObject({ kind: ruleKey, stand_in: z.string().regex(/^[0-9a-f]{32}$/, "Send the `id` of one from the list.") });
/** By the code of a private room, or by the match of a tournament. */
export const joinRoom = z
  .strictObject({ code: typedCodeOf(8).optional(), match: z.string().max(200).regex(/^[A-Za-z0-9_-]+:[A-Za-z0-9_:-]+$/, "Send the tournament and the match, with `:` between them.").optional() })
  .refine(({ code, match }) => (code === undefined) !== (match === undefined), "Send `code` or `match`.");
const ofServer = (one: z.ZodType<string>) => one.refine((text) => !text.startsWith("cup:"), "What starts with `cup:` is for the matches of tournaments.");
export const serverRoom = z.strictObject({
  key: ofServer(eventKey),
  kind: ruleKey,
  players: z.array(playerId).min(ROOMS.seats.least).max(ROOMS.seats.most).refine((ids) => unique(ids, (id) => id), "Name each player once."),
  data: serverData.optional(),
  ref: ofServer(id(64)).optional(),
});
export const roomsPart = z.strictObject({ state: z.enum(["open", "running", "waits", "over"]).optional(), from: roomId.optional() });
export const roomRecordPart = z.strictObject({ from: z.coerce.number().int().min(0).max(1e9).default(0) });
/** How a match ended, or `void`: it counts for nobody. */
export const roomAnswer = z
  .strictObject({ result: roomResult.optional(), void: z.literal(true).optional() })
  .refine((sent) => (sent.result === undefined) !== (sent.void === undefined), "Send `result`, or `void: true`.");
export const roomPrivate = z.strictObject({ player: playerId, data: serverData });
/** What comes in the address of a connection. The version of the game stands there, because a browser can send no header with it. */
const both = ({ platform, version }: { platform?: string; version?: string }) => (platform === undefined) === (version === undefined);
const running = { platform: z.enum(Object.keys(PLATFORMS) as (keyof typeof PLATFORMS)[]).optional(), version: z.lazy(() => gameVersion).optional() };
export const lineOpen = z.strictObject(running);
export const roomOpen = lineOpen.extend(roomRecordPart.shape);
export const linePart = lineOpen.extend({ kind: ruleKey }).refine(both, "Send `platform` and `version`, or neither.");
export const roomPart = roomOpen.extend({ room: roomId }).refine(both, "Send `platform` and `version`, or neither.");
/** Their schemas, by the same names, each `.optional()`, and `.nullable()` where it can be turned off. The page of the setup and the MCP tool take what stands here too. */
export const partFields = {
  // Messages.
  // Push.
  // Social.
  // Items.
  items: z.array(item).max(ITEMS.items).refine((items) => unique(items, ({ key }) => key), "Use each key once.").optional(),
  item_use: itemUse.nullable().optional(), // Who may buy, use and wear items, and whether others see what a player wears.
  // Purchases: worker/app-object/purchases.ts. Off until sent, and null turns them off.
  products: z.array(product).max(PURCHASES.products).refine((items) => unique(items, ({ key }) => key), "Use each key once.").optional(),
  purchases: purchaseSettings.nullable().optional(),
  // Messages. The templates are kept as a list of their own.
  messages: z
    .strictObject({
      inbox_days: z.int().min(1).max(INBOX_DAYS).default(USUAL.inbox_days),
      templates: z
        .array(messageTemplate)
        .max(30)
        .refine((items) => unique(items, ({ key }) => key), "Use each key once.")
        .optional(),
      push: pushSetting.nullable().optional(), // Left out, it stays as it is.
    })
    .nullable()
    .optional(),
  languages: z.array(language).min(1).max(MOST_LANGUAGES).refine((all) => unique(all, (one) => one), "Name each language once.").optional(),
  // Social.
  invites: z.strictObject({ minutes: z.int().min(INVITES.minutes.least).max(INVITES.minutes.most).default(INVITES.minutes.usual) }).nullable().optional(),
  invite_links: z
    .strictObject({
      days: z.int().min(INVITE_LINKS.days.least).max(INVITE_LINKS.days.most).default(INVITE_LINKS.days.usual),
      open: z.union([pageWithCode, gameWithCode]).optional(),
      web: pageWithCode.optional(),
      // `on`: the action that confirms a new player, or null when only the server's call does. `counts_as`: the action that the inviter gets.
      referral: z.strictObject({ on: on.nullable(), counts_as: on, most: z.int().min(INVITE_LINKS.most.least).max(INVITE_LINKS.most.most).default(INVITE_LINKS.most.usual) }).optional(),
    })
    .nullable()
    .optional(),
  groups: z.array(group).max(GROUPS.kinds).refine((items) => unique(items, ({ key }) => key), "Use each key once.").optional(),
  player_cards: z
    .strictObject({
      level: ruleKey.nullable().default(null),
      goals: z.array(ruleKey).max(PLAYER_CARDS.goals).refine((keys) => unique(keys, (one) => one), "Name each one once.").default([]),
      numbers: z.array(z.string().regex(/^(?:balance|counter|streak|board)\.[A-Za-z0-9_-]{1,32}$/, "Send `balance.`, `counter.`, `streak.` or `board.` and a key, such as `streak.daily`.")).max(PLAYER_CARDS.numbers).refine((names) => unique(names, (one) => one), "Name each one once.").default([]),
    })
    .nullable()
    .optional(),
  recent_players: z
    .union([z.boolean(), z.strictObject({ players: z.int().min(RECENT.players.least).max(RECENT.players.most).default(RECENT.players.usual), days: z.int().min(RECENT.days.least).max(RECENT.days.most).default(RECENT.days.usual) })])
    .nullable()
    .optional(),
  // Health.
  crashes: z.boolean().optional(),
  // Sent with `complete`, the tests that it leaves out are stopped.
  experiments: z.array(experiment).max(EXPERIMENTS.open + EXPERIMENTS.ended).refine((items) => unique(items, ({ key }) => key), "Use each key once.").optional(),
  game_versions: gameVersions.nullable().optional(),
  // Creations.
  creations: creationsSetting.nullable().optional(),
  // Rooms.
  rooms: list(roomKind, ROOMS.kinds),
  ladders: list(ladder, ROOMS.ladders),
  module_rooms: list(moduleRoomKind, MODULE_ROOMS.kinds),
  // Tournaments.
  tournaments: list(tournament, TOURNAMENTS.set_up),
};
/** For a `pick` of a setup. */
export const partsPicked = Object.fromEntries(Object.keys(partFields).map((name) => [name, true])) as { [name in keyof typeof partFields]: true };
const daysFor = (time: Time) => z.int().min(TIMES[time].least).max(TIMES[time].most).optional();
/** Everything an app is set up with, in one piece. What is left out stays as it is, or with `complete` is turned off. */
export const setup = z.strictObject({
  $schema: z.string().max(500).optional(), // So that the file of a repo can name its schema for an editor.
  complete: z.boolean().optional(),
  replay: z.boolean().optional(), // Only with `check`: worker/app-object/replay.ts.
  boards: list(board, 20),
  streaks: list(streak, 5),
  currencies: list(currency, 5),
  goals: list(goal, 50),
  counters: list(counter, 20),
  rules: list(customRule, 50),
  leagues: list(league, 3),
  // Player segments. Left out, they stay, also with `complete`. Sent with `complete`, the others are turned off.
  segments: list(playerSegment, MOST_SEGMENTS),
  // Live config. Left out, it stays, also with `complete`. Sent with `complete`, it is all of it.
  config: list(configItem, CONFIG_LIMITS.values),
  guest_days: z.int().min(GUEST_DAYS.least).max(GUEST_DAYS.most).optional(),
  daily_draw_size: z.int().min(DAILY_DRAW.least).max(DAILY_DRAW.most).optional(),
  // How long things stay. Left out, each stays as it is, also with `complete`.
  quiet_days: daysFor("quiet_days"),
  feedback_days: daysFor("feedback_days"),
  ledger_days: daysFor("ledger_days"),
  log_days: daysFor("log_days"),
  // Player names: off until turned on, and off deletes them and keeps these settings. True is on, with the settings that are there. Left out, it stays, also with `complete`.
  names: z.union([z.boolean(), nameSettings.partial()]).nullable().optional(),
  // The AI checks, each with its own switch: worker/clef.ts. Off until turned on. Left out, one stays, also with `complete`.
  checks: z.strictObject({ names: z.boolean().optional(), feedback: z.boolean().optional(), calls: z.boolean().optional(), country: z.boolean().optional(), unseen: z.boolean().optional() }).optional(), // `country`: names are also looked at from the player's country. `unseen`: a name may show before the model looked at it, when the model can't answer. Both work only while `names` is on.
  // The wording of the AI checks: worker/clef-words.ts has ours. A part that is sent replaces that part whole, and null brings back ours. Left out, a part stays, also with `complete`.
  check_config: checkConfig.optional(),
  // Whether players may see the shares of the platforms: worker/app-object/platforms.ts. Off until turned on. Left out, it stays, also with `complete`.
  show_platforms: z.boolean().optional(),
  // Whether players may send messages to the developer: worker/app-object/feedback.ts. Off until turned on. Left out, it stays, also with `complete`.
  feedback: z.boolean().optional(),
  // Friends: worker/app-object/friends.ts. Off until sent. `codes`: only who types a player's code. `open`: also requests and followers, for players who allow them. Null turns them off and removes them. Left out, it stays, also with `complete`.
  friends: z.enum(["codes", "open"]).nullable().optional(),
  // Online status among friends: worker/app-object/online.ts. Off until turned on, and it needs `friends`. Off is off for every player, also when it is on again. Left out, it stays, also with `complete`.
  online: z.boolean().optional(),
  // Where players find the privacy notice of this app. Its public pages link to it. Null takes it away. Left out, it stays, also with `complete`.
  privacy_url: webAddress.nullable().optional(),
  // Whether a web game may count unique visitors: worker/consent.ts. Off until turned on, and it needs `privacy_url`. Left out, it stays, also with `complete`.
  unique_visitors: z.boolean().optional(),
  // Sign-in with a code by email, and the sign-in page. Off until sent, and both need `privacy_url`. `page: null` turns the page off. Left out, it stays, also with `complete`.
  sign_in: signInSettings.optional(),
  // Game saves: worker/app-object/saves.ts. Off until sent. Null turns them off, and what is there goes 30 days later. Left out, it stays, also with `complete`.
  saves: z.strictObject({ from: z.enum(["server", "game"]).default("server"), room_mb: z.int().min(SAVES_ROOM.least).max(SAVES_ROOM.most).default(SAVES_ROOM.usual) }).nullable().optional(),
  // Teams: off until sent. Null turns them off and removes nothing. Left out, it stays, also with `complete`.
  teams: z.strictObject({ size: z.int().min(TEAM_SIZE.least).max(TEAM_SIZE.most).default(TEAM_SIZE.usual) }).nullable().optional(),
  // The apps of the workspace whose actions this one takes: worker/studio.ts.
  studio_from: z.array(appId).max(10).refine((apps) => unique(apps, (one) => one), "Name each app once.").optional(),
  ...partFields,
  check: z.boolean().default(false),
});
export type Setup = z.infer<typeof setup>;
/** Whether a setup turns names, friends or online status off, and does nothing else. That only takes away, so it passes a full limit: the names must not stay public until midnight. */
export const onlyNamesOff = (sent: unknown) => {
  const { names, friends, online, check, ...rest } = (sent ?? {}) as Partial<Setup>;
  return !names && !friends && !online && [names, friends, online].some((one) => one !== undefined) && !check && Object.values(rest).every((one) => one === undefined);
};
export type NameSettings = z.infer<typeof nameSettings>;

/* ---- The simulator of a test app: worker/app-object/simulate.ts ---- */

/** A replay only checks. With it a save would be two things at once. For each schema that is a whole setup or a part of it: Zod takes no part of one that has a rule already. */
export const replayChecks = <Schema extends z.ZodType<{ replay?: boolean; check?: boolean }>>(schema: Schema) => schema.refine(({ replay, check }) => !replay || !!check, { path: ["replay"], message: "`replay` needs `check: true`." });

const playerKind = z.strictObject({
  name: code("a name of a kind of player"),
  plays: z.int().min(1).max(100), // The share of days on which this kind plays, in percent.
  actions: z
    .array(action.extend({ times: z.int().min(1).max(SIMULATED.day).default(1) }))
    .min(1)
    .max(SIMULATED.actions)
    .refine((actions) => actions.reduce((sum, { times }) => sum + times, 0) <= SIMULATED.day, `The \`times\` of one kind of player add up to ${SIMULATED.day} at most.`),
});
export const simulate = z.strictObject({
  setup: setup.optional(), // A draft. Without it, the setup of the test app.
  days: z.int().min(1).max(SIMULATED.days),
  players: z.array(playerKind).min(1).max(SIMULATED.kinds).refine((players) => unique(players, ({ name }) => name), "Use each name once."),
});
export type Simulate = z.infer<typeof simulate>;

/** The steps of one made-up player on the page of the rewards: worker/app-object/play.ts. A day step is midnight. */
export const play = z.strictObject({ steps: z.array(z.union([z.strictObject({ do: action.shape.name, amount: action.shape.amount }), z.strictObject({ day: z.literal(true) })])).min(1).max(PLAY_STEPS) });
export type Play = z.infer<typeof play>;
/** The developer gives a player freezes, or sets their run, to repair it: worker/app-object/streak.ts. */
export const streakChange = z
  .strictObject({ streak: ruleKey, freezes: z.int().min(1).max(100).optional(), run: z.int().min(1).max(100_000).optional(), utc_offset: utcOffset.default(0) })
  .refine((sent) => (sent.freezes === undefined) !== (sent.run === undefined), "Send `freezes` or `run`, and only one of them.");
/** The developer gives a player a goal by hand, up to this level: worker/app-object/progress.ts. */
export const goalGift = z.strictObject({ level: z.int().min(1).max(10).default(1) });
/** A list of what a player has of one kind, each named once. */
const each = <Item extends z.ZodType>(item: Item, most: number, by: (one: z.output<Item>) => string) => z.array(item).max(most).refine((items) => unique(items, by), "Name each one once.").default([]);
/** What players had somewhere else besides board entries: worker/app-object/import.ts. What they have here stays. */
export const importProgress = z.strictObject({
  players: z
    .array(
      z
        .strictObject({
          player: playerId,
          occurred_at: moment,
          points: each(z.strictObject({ currency: ruleKey, balance: whole0(MOST) }), 5, (one) => one.currency),
          streaks: each(z.strictObject({ streak: ruleKey, run: whole0(100_000), best: whole0(100_000).default(0), last: period }), 5, (one) => one.streak),
          goals: each(z.strictObject({ goal: ruleKey, counts: z.array(whole0(1e12)).min(1).max(5) }), 50, (one) => one.goal),
          counters: each(z.strictObject({ counter: ruleKey, value: whole }), 20, (one) => one.counter),
        })
        .refine((line) => line.points.length + line.streaks.length + line.goals.length + line.counters.length > 0, "Send at least one of points, streaks, goals or counters."),
    )
    .min(1)
    .max(100),
});
export type ImportProgress = z.output<typeof importProgress>;

/** A page of a player's ledger, newest first. `from` is the `next` of the page before: the time, currency and number of its last line. */
export const pointsPart = z.strictObject({
  currency: ruleKey.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  from: z
    .string()
    .regex(/^\d{1,16}\.\d{1,16}\.\d{1,16}$/, "Send the `next` of the page before.")
    .transform((text) => text.split(".").map(Number) as [at: number, rule: number, number: number])
    .optional(),
});
export type PointsPart = z.output<typeof pointsPart>;

export const points = z.strictObject({ currency: ruleKey, amount: z.int().min(-1e9).max(1e9).refine((amount) => amount !== 0, "Send a number other than 0."), to_zero: z.boolean().default(false), reason: code("a reason") });
/** What a read of a player's progress asks for. Without the offset, today is the day by UTC. */
export const progressPart = z.strictObject({ utc_offset: z.coerce.number().int().min(-840).max(840).default(0) });

/* ---- Guests, moving and fair play ---- */

/** `keep`: whose totals and counts stand where both have one. `any`: the one who goes away may be no guest: worker/app-object/merge.ts. */
export const mergeGuest = z
  .strictObject({ guest: playerId, add: z.boolean().default(false), keep: z.enum(["player", "guest"]).optional(), saves: z.enum(["player", "guest"]).optional(), any: z.boolean().default(false), signed_in_with: z.lazy(() => signedInWith) })
  .refine((sent) => !(sent.add && sent.keep), { path: ["keep"], message: "Send `add: true` or `keep`, not both." });
export const moveCode = z.strictObject({ kind: z.enum(["move", "recovery"]).default("move") });
export const typedCode = z.strictObject({ code: z.string().min(8).max(40).transform((text) => text.toUpperCase().replace(/[\s-]/g, "")) });
/** A code of letters and digits that `lettersOf` made or a developer chose. People can type it in small letters, with spaces and dashes. */
export function typedCodeOf(least: number, most = least): z.ZodType<string> {
  return z
    .string()
    .max(80)
    .transform((text) => text.toUpperCase().replace(/[\s-]/g, ""))
    .pipe(z.string().regex(new RegExp(`^[A-Z0-9]{${least},${most}}$`), `Send a code of ${least === most ? least : `${least} to ${most}`} letters and digits.`));
}
/** `back` and `challenge`: for the address that opens the game again after a sign-in in the browser. The challenge is S256 of RFC 7636: 32 bytes, so the last letter is one of 16. */
export const gameMoveCode = z
  .strictObject({ back: z.string().max(320).optional(), challenge: z.string().regex(/^[\w-]{42}[AEIMQUYcgkosw048]$/, "Send the SHA-256 of the verifier as base64url: 43 characters, without =.").optional() })
  .refine(({ back, challenge }) => (back === undefined) === (challenge === undefined), "Send `back` and `challenge`, or neither.");
export const gameMove = typedCode
  .extend({ verifier: z.string().regex(/^[\w.~-]{43,128}$/, "Send the verifier that the game made: 43 to 128 letters, digits or - . _ ~").optional(), guest: z.string().max(410).optional() })
  .refine(({ verifier, guest }) => guest === undefined || verifier !== undefined, { path: ["guest"], message: "Only a code that came back from the browser, with its `verifier`, can take the guest along. A typed code never does." });
export const startRun = z.strictObject({ player: playerId, board: boardKey });
export const teamInput = z.strictObject({ name: z.string().nullable().optional(), country: nameCountry }); // As a player's name: worker/player-name.ts has the rules.
export const memberInput = z.strictObject({ role: z.enum(["leader", "member"]).optional() });
export const teamsPage = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(100), from: z.string().regex(/^\d{1,16}$/, "Send the `next` of the page before.").transform(Number).optional() });
/** The same for the players, a screen at a time. `source`: only who played there. `signed_in`: only who signed in, who did not, or who did it in one way. */
export const playersPage = teamsPage.extend({ limit: z.coerce.number().int().min(1).max(100).default(50), source: source.optional(), signed_in: z.lazy(() => signedInBy.optional()) });
/** `played`: only who played today. Without a source: "today" and "on iOS" would not mean today on iOS. */
export const playersAsked = playersPage.extend({ played: z.literal("today").optional() }).refine(({ played, source }) => !played || !source, { path: ["source"], message: "Send `source` without `played`." }).refine(({ played, signed_in }) => !played || !signed_in, { path: ["signed_in"], message: "Send `signed_in` without `played`." });
export const hiddenFrom = z.strictObject({ from: z.enum(["nobody", "public", "everyone"]) });
/** The same from the developer's server, which can also pass on what the player said about themself. */
export const hiddenBy = hiddenFrom
  .extend({ by_player: z.boolean().default(false) })
  .refine((sent) => !sent.by_player || sent.from !== "everyone", { path: ["from"], message: "A player can hide from public lists only. Send `public` or `nobody`." });
/** What one player wants to be to another. `agreed`: the developer's server says that both said yes. */
export const newBond = z.strictObject({ as: z.enum(["friend", "follow", "block"]) });
export const serverBond = newBond.extend({ agreed: z.literal(true).optional() }).refine(({ as, agreed }) => !agreed || as === "friend", { path: ["agreed"], message: "Send `agreed` with `as: friend` only." });
export const friendSwitches = z
  .strictObject({ takes_requests: z.boolean().optional(), takes_followers: z.boolean().optional(), show_online: z.boolean().optional(), takes_invites: z.boolean().optional(), in_recent: z.boolean().optional() })
  .refine((sent) => Object.values(sent).some((one) => one !== undefined), "Send `takes_requests`, `takes_followers`, `show_online`, `takes_invites` or `in_recent`.");
export const friendList = z.enum(["friends", "asked_you", "you_asked", "following", "followers", "blocked", "recent"]);
export const friendHandle = z.string().regex(/^[\w-]{1,32}$/, "Send a `handle` as a board or a list gives it.");

/** A player's own choice in the game. True: they are left out of public lists. */
export const hideChoice = z.strictObject({ on: z.boolean() });
/* ---- A game without a server, under /v1/public/:key: worker/app-object/made.ts. Nothing else of an event is taken. ---- */

/**
 * A message as we keep it: without control signs, and without the invisible ones that hide words or turn a line around. Joiners stay, because emoji and some scripts need them.
 * The length is that of `maxlength` in a web page.
 */
const UNSEEN = /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e0fff}]|\p{Cs}|(?!\n)\p{Cc}/gu;
const cleanMessage = (text: string) => text.normalize("NFC").replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n").replaceAll("\t", " ").replace(UNSEEN, "").replace(/\n(?:[^\S\n]*\n){3,}/g, "\n\n\n").trim();
/** What a player writes to the developer: worker/feedback.ts says what is refused in it, and app-object/feedback.ts keeps it. */
export const gameFeedback = z.strictObject({
  kind: z.enum(["bug", "idea", "other"]),
  text: z
    .string()
    .overwrite(cleanMessage)
    .min(1)
    .max(1000)
    .refine((text) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(text.replace(/\p{Default_Ignorable_Code_Point}/gu, "")), "Send a text with words in it."),
  version: id(32).optional(),
});
/** From a server, with the moment: a late queue must not bring back a deleted player. */
export const serverFeedback = gameFeedback.extend({ occurred_at: moment });
/** A text that the developer's server wants checked: worker/calls/check.ts. A longer one is refused and never cut, because the bad part could stand at the end. */
export const CHECK_LIMITS = { text: 2000, bytes: 1024 * 1024, least: 32, most: 4096, pixels: 16_000_000 };
export const textToCheck = z.strictObject({ text: z.string().refine((text) => text.trim() !== "", "Send a text with words in it.") });
/** A wording is tried before it is saved: worker/pages.ts. The text is cleaned as the check itself gets it, and has no more room than there. */
export const wordingTry = z.discriminatedUnion("part", [
  z.strictObject({ part: z.literal(TRIES[0]), words: wordingOf("names").nullable().default(null), text: z.string().trim().min(1).max(NAME_LENGTH.most), country: z.enum(COUNTRIES as [string, ...string[]]).nullable().default(null) }),
  z.strictObject({ part: z.literal(TRIES[1]), words: wordingOf("messages").nullable().default(null), text: gameFeedback.shape.text }),
  z.strictObject({ part: z.literal(TRIES[2]), words: wordingOf("texts").nullable().default(null), text: textToCheck.shape.text.max(CHECK_LIMITS.text) }),
]);
export type FeedbackInput = z.output<typeof gameFeedback>;
export const feedbackId = z.string().regex(/^[\w-]{16}$/, "Use the `id` of a message.");
/** The list on our page: worker/pages.ts. `from` is the `next` of the page before: the time and the id of its last message. */
export const feedbackPart = z.strictObject({
  state: z.enum(["new", "done", "all"]).default("new"),
  kind: gameFeedback.shape.kind.optional(),
  marked: z.literal("hide").optional(), // Leaves out what the AI check marked.
  from: z
    .string()
    .regex(/^\d{1,16}\.[\w-]{16}$/, "Send the `next` of the page before.")
    .transform((text) => ({ sent: Number(text.split(".")[0]), id: text.split(".")[1]! }))
    .optional(),
});
export type FeedbackPart = z.output<typeof feedbackPart>;

/** A slot of a player's game saves: worker/app-object/saves.ts. */
export const saveSlot = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, "Use 1 to 32 letters, numbers, _ or - for a slot.");
/** `data` is a text and no JSON value: reading it would change a number above 2^53. A NUL and half of a pair would not come back as they were sent. */
/** A text of the game that we give back or sign exactly as it came. */
const untouched = z.string().refine((text) => !text.includes("\0") && text.isWellFormed(), "Send binary data as base64.");
export const gameSave = z.strictObject({
  base: z.int().min(0),
  data: untouched.min(1),
});
/** From a server, with the moment: a late queue must not bring back a deleted player. */
export const serverSave = gameSave.extend({ occurred_at: moment });
export type SaveInput = z.output<typeof gameSave>;
export type SaveFrom = NonNullable<z.output<typeof setup>["saves"]>["from"];

/** A new player, a player token and a move code need no words. */
export const nothingSent = z.strictObject({});

/** What a game was opened on. An open without a platform counts as "other". */
const open = z.strictObject(playedOn).refine(storeOfPlatform, NO_PLATFORM);
/** From the game itself. `first`: a web game says after a yes that this browser is here for the first time today, or this month. Only counted while the app has `unique_visitors`. */
export const publicOpen = open.safeExtend({ first: z.enum(["day", "month"]).optional() });
/** Cloudflare says XX for a country that it does not know, and T1 for Tor. A server may pass that on. */
export const serverOpen = open.safeExtend({
  country: z.string().regex(/^([A-Z]{2}|T1)$/, "Send the two capital letters of the country (ISO 3166), such as PT.").optional().transform((code) => (code && code !== "XX" && code !== "T1" ? code : "unknown")),
});
export const statsPart = z.strictObject({ days: z.coerce.number().int().min(1).max(400).default(30), source: source.optional() });
/** The counts of the actions as a file: as many days as we keep them. */
export const actionDays = z.strictObject({ days: z.coerce.number().int().min(1).max((APP_TABLES.usage_day as { days: number }).days).default(30) });

export const gameRun = z.strictObject({ board: boardKey });
/** One version of the key that a game signs its scores with. */
export const oneSigningKey = z.strictObject({ version: z.int().min(1) });
/** An empty signature or proof is none: Unity writes a text that is not set as "". */
const orNone = (text: string) => text || undefined;
export const gameScores = z
  .strictObject({
    scores: z.array(z.strictObject({ board: boardKey, score: whole, ...ofCreation, run: z.string().min(1).max(64).optional(), signature: z.string().regex(/^([0-9a-f]{64})?$/i, "Send the HMAC-SHA256 in hex, 64 characters.").transform(orNone).optional(), proof: untouched.transform(orNone).optional() })).min(1).max(3).optional(),
    actions: z.array(action).min(1).max(3).optional(),
    utc_offset: utcOffset.optional(),
    ...playedOn,
  })
  .refine((sent) => sent.scores || sent.actions, { message: "Send `scores`, `actions` or both." })
  .refine(storeOfPlatform, NO_PLATFORM);

/* Scores that wait for a yes: worker/app-object/waiting.ts. */
export const proofId = z.string().regex(/^[A-Za-z0-9_-]{16}$/, "Use an id from the list of waiting scores.");
export const proofsPart = z.strictObject({ board: boardKey.optional() });
export const proofAnswer = z.strictObject({ ok: z.boolean() });

/* ---- Google, Apple, Game Center, Play Games and Steam inside a game: worker/calls/sign-in.ts. ---- */

export const provider = z.enum(["google", "apple", "game_center", "play_games", "steam", "email"]);
export type Provider = z.output<typeof provider>;
/** How a player signed in, as a list shows it. `other`: a login of the developer's own. */
export const way = z.enum([...provider.options, "other"]);
export type Way = z.output<typeof way>;
/** As the developer's server says it. Null: they did not, or not any more. */
const signedInWith = way.nullable().optional();
/** The filter of a list of players. */
const signedInBy = z.enum(["yes", "no", ...way.options]);
export type SignedInBy = z.output<typeof signedInBy>;
/** `for`: the player wants to delete the account. That also passes where nobody can sign in any more. */
const purpose = z.literal("delete").optional();
export const startSignIn = z.strictObject({ provider, for: purpose });
const nonce = z.string().regex(/^[\w-]{40,200}$/, "Send the `nonce` of /sign-in/start.");
const guesses = z.array(z.int().min(0).max(1e9)).length(PARTS);
/** A test app takes a made-up name in place of an address, and sends nothing. */
export const mailCodeWith = z.strictObject({ email: z.union([emailAddress, z.string().regex(/^test:[\w-]{1,32}$/)], "Send an email address."), nonce, puzzle: z.string().max(120), guesses, for: purpose });
const bytes = (most: number) => z.string().max(most).regex(/^[\w+/-]+={0,2}$/, "Send these bytes as Base64.");
/** What GameKit gives a game. No dot can be in the id of the player: the signed bytes have nothing between it and the bundle ID. */
const gameCenterProof = z.strictObject({
  player: z.string().regex(/^T:[\w-]{1,100}$/, "Send `teamPlayerID`. It starts with `T:`."),
  bundle: z.string().max(155).regex(SIGN_IN_ID.apple.form, SIGN_IN_ID.apple.says),
  // The address is only a name for one of Apple's keys. No other address is ever asked.
  key_url: z.string().regex(/^https:\/\/static\.gc\.apple\.com\/public-key\/gc-prod-\d{1,3}\.cer$/, "Send `publicKeyURL` as GameKit gave it."),
  signature: bytes(1400),
  salt: bytes(200),
  timestamp: z.int().min(0),
});
/** `code`: the server auth code of Play Games. */
const playGamesProof = z.strictObject({ client_id: z.string().max(155).regex(SIGN_IN_ID.google.form, SIGN_IN_ID.google.says), code: z.string().max(1000).regex(/^[\w./+=~-]+$/, "Send the server auth code as Play Games gave it.") });
const steamAppId = z.int().min(1).max(MOST_STEAM_APP);
/** `ticket`: the bytes of GetAuthTicketForWebApi as hex. Steam gives 2,560 of them at most. */
const steamProof = z.strictObject({ app_id: steamAppId, ticket: z.string().min(40).max(5120).regex(/^([0-9A-Fa-f]{2})+$/, "Send the bytes of the ticket as hex.") });
export type GameCenterProof = z.output<typeof gameCenterProof>;
/** The code that came by email, with the address that it went to. */
const emailProof = z.strictObject({ email: emailAddress, code: typedCode.shape.code });
const proof = z.strictObject({
  provider,
  token: z.union([z.string().max(4096).regex(/^([\w-]+\.[\w-]+\.[\w-]+|test:[\w-]{1,32})$/, "Send the ID token as Google or Apple gave it."), gameCenterProof, playGamesProof, steamProof, emailProof]),
  nonce,
});
/** What the player said about their scores on Steam: worker/app-object/steam.ts. Left out, nothing changes. */
const steam_sync = z.boolean().optional();
const onlySteam = <Body extends z.ZodType<{ provider: string; steam_sync?: boolean }>>(body: Body) => body.refine(({ provider, steam_sync }) => steam_sync === undefined || provider === "steam", { path: ["steam_sync"], message: "Only a sign-in with `steam` takes `steam_sync`." });
/** A body with a proof. Each provider has a form of token of its own. */
const withProof = <Body extends typeof proof>(body: Body) => body.refine(({ provider, token }) => typeof token === "string" ? token.startsWith("test:") || provider === "google" || provider === "apple" : provider === ("email" in token ? "email" : "code" in token ? "play_games" : "ticket" in token ? "steam" : "game_center"), {
  path: ["token"],
  message: "Google and Apple need the ID token as a text, `game_center` the values that GameKit gave the game, `play_games` a `client_id` and a `code`, `steam` an `app_id` and a `ticket`, and `email` an `email` and a `code`.",
});
export const signInWith = onlySteam(withProof(proof.extend({ steam_sync, guest: z.string().max(410).optional() })));
/** Not from a server: an address must never pass through one more place that can keep it. */
const NOT_FROM_SERVER = { path: ["provider"], message: "Only the game itself can send a sign-in by email, with the public key." };
export const serverSignInWith = signInWith.refine(({ provider }) => provider !== "email", NOT_FROM_SERVER);
export const linkCodeWith = withProof(proof);
const signInId = z.string().regex(/^pl_[\w-]{32}$/, "Send an `id` from `sign_ins`.");
export const goneSignIn = z.strictObject({ id: playerId, signIn: signInId });
/** `newer`: also every one that was joined after it. */
export const goneSignInToo = z.strictObject({ newer: z.literal("true").optional() });
export const linkWith = onlySteam(withProof(proof.extend({ steam_sync, code: typedCode.shape.code, keep: z.enum(["account", "this"]).optional() })));
export const unlinkWith = withProof(proof.extend({ remove: z.union([signInId, z.literal("newer")]) }));
export const serverLinkWith = onlySteam(withProof(proof.extend({ steam_sync, add: mergeGuest.shape.add, keep: mergeGuest.shape.keep, saves: mergeGuest.shape.saves }))).refine((sent) => !(sent.add && sent.keep), { path: ["keep"], message: "Send `add: true` or `keep`, not both." }).refine(({ provider }) => provider !== "email", NOT_FROM_SERVER);
/** One client of Play Games. The secret comes in here and never goes out again: worker/sign-in-ids.ts. */
export const playGamesClient = z.strictObject({ client_id: z.string().max(155).regex(SIGN_IN_ID.google.form, SIGN_IN_ID.google.says), secret: z.string().regex(PLAY_SECRET.form, PLAY_SECRET.says) });
export const goneClient = playGamesClient.pick({ client_id: true });
/** One app at Steam. `goneSteamApp` names one by its App ID: to take it away, and to connect an app with it. The publisher key comes in here and never goes out again. */
export const steamApp = z.strictObject({ app_id: steamAppId, key: z.string().regex(STEAM_KEY.form, STEAM_KEY.says) });
export const goneSteamApp = steamApp.pick({ app_id: true });
/** A key at Apple or Google. `key` and `file` come in here and never go out again: worker/outside-keys.ts looks into them. */
const oneApp = z.string().regex(/^[\w-]{1,64}$/, "Send the id of an app of this studio.");
const appleId = z.string().regex(/^[A-Z0-9]{10}$/, "It has 10 capitals and digits.");
const accountFile = z.string().min(1).max(10_000);
export const newOutsideKey = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("apns"),
    key_id: appleId,
    team: appleId,
    bundles: z.array(z.string().regex(SIGN_IN_ID.apple.form, "A bundle ID looks like com.example.game.")).min(1).max(20).refine((list) => unique(list, (one) => one), "Each bundle ID can be there once."),
    key: z.string().min(1).max(2000),
  }),
  z.strictObject({ kind: z.literal("fcm"), file: accountFile }),
  z.strictObject({ kind: z.literal("web_push"), app: oneApp }),
  z.strictObject({ kind: z.literal("google_purchases"), app: oneApp, package: z.string().max(155).regex(/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/, "A package looks like com.example.game."), file: accountFile }),
]);
export type NewOutsideKey = z.output<typeof newOutsideKey>;
export const goneOutsideKey = z.strictObject({ id: z.string().regex(/^[\w-]{16}$/) });
/** Beside what ends the sending: whether we ask Steam to remove our scores first. Without it they stay there. */
export const takeOff = z.strictObject({ take_off: z.boolean().optional() });
const clients = (provider: "google" | "apple") =>
  z
    .array(z.string().max(155).regex(SIGN_IN_ID[provider].form, SIGN_IN_ID[provider].says))
    .max(MOST_SIGN_IN_IDS)
    .refine((ids) => new Set(ids).size === ids.length, "Each id can be there once.");
/** The client ids of a studio. They are public values. A wrong form is most often something else, such as a secret. */
export const signInIds = z.strictObject({ google: clients("google"), apple: clients("apple") });
/** `was`: the ids that the person had read. */
export const savedSignInIds = signInIds.extend({ was: signInIds });

/** The clean-up after an attack: the guests that the game made in a stretch of time. With `check` they are only counted. */
export const madeBetween = z
  .strictObject({ from: moment, to: moment, check: z.boolean() })
  .refine(({ from, to }) => from <= to, { path: ["to"], message: "`to` must not be before `from`." });
/** Whether the developer only keeps a player: worker/app-object/hidden.ts. */
export const restriction = z.strictObject({ on: z.boolean() });
/** A player's answer to the games of one studio: worker/studio.ts. */
export const studioYes = z.strictObject({ on: z.boolean() });

/* ---- Webhooks, the test app, cards and receipts ---- */

export const WEBHOOK_EVENTS = ["period.closed", "streak.at_risk", "goal.done", "level.up", "league.moved", "rule.tell", "feedback.sent", "score.waiting", "room.finished", "message.gift_taken", "player.deleted", "gift_code.redeemed", "purchase.counted", "purchase.refunded", "invite.sent", "referral.done", "crash.opened", "experiment.ended", "creation.waiting", "creation.reported", "creation.decided", "tournament.round", "tournament.ended", "room.move", "room.result"] as const;
export const webhook = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{16}$/, "Use an id from the list of webhooks.").optional(), // Without it, a new one is made.
  url: z.string().max(500),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(WEBHOOK_EVENTS.length).refine((events) => unique(events, (one) => one), "Name each event once."),
  off: z.boolean().default(false),
});
export const oneWebhook = z.strictObject({ id: webhook.shape.id.unwrap() });
export const sendAgain = z.strictObject({ number: z.int().min(1) });
export const forward = z.strictObject({ forward_minutes: z.int().min(1).max(MOST_AHEAD_DAYS * 24 * 60) });
export const cardInput = z.strictObject({ player: playerId, board: boardKey, period: period.optional(), creation: creationCode.optional() });
export const receiptCheck = z.strictObject({ receipt: z.string().max(400), player: playerId });

/** A page of the periods of a board that hold entries, newest first. `from` is the `next` of the page before. */
export const periodsPart = z.strictObject({ board: boardKey, limit: z.coerce.number().int().min(1).max(100).default(100), from: period.optional() });

/** What a read of a board asks for. Several periods are separated by commas. */
export const boardPart = z.strictObject({
  board: boardKey,
  period: z.string().transform((text) => text.split(",")).pipe(z.array(period).min(1).max(4)).optional(),
  segment: segment.optional(),
  creation: creationCode.optional(), // On a board with a list for each creation, and in the place of `period`.
});
/** The same for a board of a player's friends, or of those whom they follow. */
export const friendsPart = boardPart.extend({ of: z.enum(["friends", "following"]).default("friends") });

/** Up to 100 players of the developer's own choice, such as somebody's friends. */
export const amongPlayers = boardPart.omit({ board: true }).extend({ players: z.array(playerId).min(1).max(100) });

/** A pass for one player's own place, for a game without a server between. */
export const playerPass = z.strictObject({ player: playerId, minutes: z.int().min(1).max(1440).default(60) });

/** Where a public key may be used: exact origins, and http only on the developer's own computer. */
const origin = z
  .string()
  .max(200)
  .refine((text) => {
    const url = URL.canParse(text) ? new URL(text) : null;
    return url?.origin === text && !text.includes("*") && (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)));
  }, "Send an origin such as https://game.example, without a path or a slash at the end. http works only for localhost.");
export const origins = z.array(origin).max(10);

/* ---- Module rooms: worker/calls/module-rooms.ts ---- */

/** Also the one text that an iPhone app of a web game sends as its origin. As a URL it has no origin, so it is named here. */
const pageOrigin = z.union([z.literal("capacitor://localhost"), origin]);
const heldData = (bytes: number) => z.json().refine((data) => bytesOf(data) <= bytes, `\`data\` can take up ${bytes} bytes as JSON at most.`);
const rulesName = z.string().min(1).max(MODULE_ROOMS.rules);
/** The developer's own name for a room, such as the code that players type. */
export const moduleRoomKey = id(MODULE_ROOMS.key);
const ticketFor = { player: playerId, data: heldData(MODULE_ROOMS.ticket).default(null), rules: rulesName.optional(), origins: z.array(pageOrigin).max(MODULE_ROOMS.origins).default([]) };
/** `players`: everybody whom `data` names, each with what their ticket needs. Only so a deletion finds every room that knows them. */
export const newModuleRoom = z.strictObject({
  key: moduleRoomKey,
  kind: ruleKey,
  data: heldData(MODULE_ROOMS.data).default(null),
  players: z.array(z.strictObject(ticketFor)).max(MODULE_ROOMS.named).refine((all) => unique(all, ({ player }) => player), "Name each player once.").default([]),
  near: z.enum(NEAR).optional(), // Only for a kind with `place: "near"`, which needs it.
});
export type NewModuleRoom = z.output<typeof newModuleRoom>;
export const moduleRoomTicket = z.strictObject({ key: moduleRoomKey, ...ticketFor });
/** `gone`: as after a deletion, but the player stays. For a guest who signs in and goes on under another id. */
export const cutModuleRoom = z.strictObject({ key: moduleRoomKey, player: playerId, gone: z.boolean().default(false) });
export const askModuleRoom = z.strictObject({ key: moduleRoomKey, what: heldData(MODULE_ROOMS.ticket) });
export const oneModuleRoom = z.strictObject({ key: moduleRoomKey });
/** `older`: what rooms do that run with an older version. `keep`: they end with theirs. `follow`: they go on with this one from their next event. */
export const rulesModuleSent = z.strictObject({ older: z.enum(["keep", "follow"]).default("keep") });

/* ---- Passkeys: worker/app-object/passkey.ts ---- */

/** The page that runs the passkey, as the developer's server names it, and the domain that the passkey belongs to. */
export const passkeySite = z.strictObject({ site: z.string().max(200), domain: z.string().max(253).optional() }).superRefine(({ site, domain }, ctx) => {
  const url = URL.canParse(site) ? new URL(site) : null;
  const host = url?.hostname ?? "";
  const web = url?.protocol === "https:" || (url?.protocol === "http:" && host === "localhost");
  // A passkey cannot belong to an IP address.
  if (url?.origin !== site || !web || /^\[|^[\d.]+$/.test(host)) {
    ctx.addIssue({ code: "custom", path: ["site"], message: "Send an origin such as https://game.example, without a path or a slash at the end. http works only for localhost." });
  } else if (domain !== undefined && domain !== host && !((domain.includes(".") || domain === "localhost") && host.endsWith(`.${domain}`))) {
    ctx.addIssue({ code: "custom", path: ["domain"], message: "Send the host of `site`, or a domain above it, such as game.example for play.game.example." });
  }
});

/** Bytes as base64url, written the one way without padding or spare bits, so that the same bytes are always the same text. */
const base64url = (most: number) =>
  z
    .string()
    .min(1)
    .max(most)
    .regex(/^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?$/, "Send base64url, as `credential.toJSON()` gives it.");
export const passkeyId = base64url(1400);

/** What `credential.toJSON()` gives. A browser adds more fields than these: they are dropped, and never stored. */
const credential = <More extends z.core.$ZodShape>(response: More) =>
  z
    .object({ id: passkeyId, rawId: passkeyId, type: z.literal("public-key"), response: z.object({ clientDataJSON: base64url(4096), authenticatorData: base64url(4096), ...response }) })
    .refine(({ id, rawId }) => id === rawId, { path: ["rawId"], message: "`rawId` and `id` must be the same." });
export const newPasskey = z.strictObject({ credential: credential({ publicKey: base64url(1024), publicKeyAlgorithm: z.int() }) });
// We name no passkey first, so the browser must say whose it is: section 7.2 of WebAuthn.
export const passkeyAnswer = z.strictObject({ credential: credential({ signature: base64url(1024), userHandle: base64url(128) }) });

/** The name of an agent key. Everybody who may see the changes of a studio reads it, so it holds no address of a person or a computer. */
const ADDRESS_INSIDE = /(\d{1,3}\.){3}\d{1,3}|([0-9a-f]{0,4}:){3,}/i; // Also with another sign right before or after it, as in `ip=192.0.2.7`.
/** An email address or an IP address anywhere in it. */
export const hasContact = (text: string) => /\S@\S/.test(text) || ADDRESS_INSIDE.test(text) || text.split(/[\s,;/()[\]]+/).some(isAddress);
export const agentKeyName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((name) => !/\p{C}/u.test(name) && !hasContact(name), "Use a plain name, without an email address or an IP address.");

/** A person who is added to a studio: worker/people.ts. */
export const personInput = z.strictObject({ email: emailAddress, role: z.enum(["admin", "member", "viewer"]) });

/* ---- The profile of an app: worker/profile.ts ---- */

const oneOf = <Words extends object>(words: Words) => z.enum(Object.keys(words) as [keyof Words & string, ...(keyof Words & string)[]]);
const once = <Item>(list: Item[]) => new Set(list).size === list.length;
const some = <Item extends z.ZodType>(item: Item, most: number) => z.array(item).max(most).refine(once, "Name each one once.").default([]);
/** It can stand on a public page one day, so it is checked when it is written. */
const PLAIN = "Use plain text, without a web address, an email address, a phone number or more than 2 symbols in a row.";
const oneLine = (most: number) => z.string().trim().min(1).max(most).refine(plain, PLAIN);
const address = z.string().max(300);

/** The names are close to those of VideoGame and SoftwareApplication in schema.org: `linkedData` in worker/directory.ts writes these. */
export const profile = z
  .strictObject({
    type: oneOf(TYPES),
    name: oneLine(60),
    headline: oneLine(140).nullable().default(null),
    description: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .overwrite((text) => text.replace(/\r\n?/g, "\n"))
      .refine((text) => text.split("\n").every(plain), PLAIN)
      .nullable()
      .default(null),
    categories: some(oneOf(CATEGORY_WORDS), 3),
    platforms: z
      .array(z.strictObject({ platform: oneOf(PLATFORMS), url: address.nullable().default(null) }))
      .max(Object.keys(PLATFORMS).length)
      .refine((list) => once(list.map(({ platform }) => platform)), "Name each one once.")
      .default([]),
    status: oneOf(STATUSES).nullable().default(null),
    play_modes: some(oneOf(PLAY_MODES), 3),
    price: oneOf(PRICES).nullable().default(null),
    languages: some(z.enum(LANGUAGES), LANGUAGES.length),
    for_children: z.boolean().nullable().default(null), // Null: nobody answered yet.
    url: address.nullable().default(null),
    board: boardKey.nullable().default(null),
  })
  .refine(({ type, categories }) => categories.every((one) => Object.hasOwn(CATEGORIES[type], one)), { path: ["categories"], message: "A game and an app have a list of categories each. Choose from the one of its `type`." })
  .refine(({ type, play_modes }) => type === "game" || !play_modes.length, { path: ["play_modes"], message: "Only a game has `play_modes`." });

/** All screenshots of an app, in their order. Each was uploaded before. */
export const screenshots = z.strictObject({
  screenshots: z
    .array(z.strictObject({ id: z.string().regex(/^[\w-]{16}$/), alt: oneLine(160) }))
    .max(MOST_SCREENSHOTS)
    .refine((list) => once(list.map(({ id }) => id)), "Name each one once."),
});

/* Messages. */
/** What a message can give. Never a goal: those are for what a player did. */
const messageGift = z.array(z.union([gift.options[0], gift.options[1]])).min(1).max(5);
export const NO_CONTACT = "Leave out email addresses and IP addresses.";
export const written = (one: Texts) => (typeof one === "string" ? [one] : Object.values(one));
/** What a developer writes for one player, or for everybody. */
export const playerMessage = z
  .strictObject({ ...messageTexts, data: serverData.nullable().default(null), ...messageLook, gift: messageGift.nullable().default(null), sound: z.boolean().optional() })
  .refine(({ title, text }) => bytesOf([title, text]) <= TEXT_BYTES, "The texts of one message can take up 8 KB as JSON at most, in all languages.")
  .refine(({ title, text }) => ![...written(title), ...written(text)].some(hasContact), NO_CONTACT);
export type PlayerMessage = z.output<typeof playerMessage>;
/** POST /v1/messages. `key`: a newer message with it takes the place of the older one. `push`: the message also rings on the player's devices, and a template says that itself. `data`: for this one message, over the data of its template. `awaited`: somebody waits for this player. `at`: when it rings, and it stands in the inbox at once. */
export const messageSend = z
  .strictObject({
    players: z.array(playerId).min(1).max(100).refine((all) => unique(all, (one) => one), "Name each player once."),
    message: playerMessage.optional(),
    template: ruleKey.optional(),
    values: z
      .record(z.string().regex(/^\w{1,32}$/, "Use the name as it stands in the text, without the brackets."), z.union([z.number(), z.string().trim().min(1).max(80).refine((text) => !hasContact(text), NO_CONTACT)]))
      .refine((values) => Object.keys(values).length <= MOST_NAMES, `Use ${MOST_NAMES} values at most.`)
      .optional(),
    data: serverData.refine((data) => !hasContact(JSON.stringify(data).replaceAll("\"", " ")), NO_CONTACT).optional(),
    key: z.string().min(1).max(64).refine((text) => !hasContact(text), NO_CONTACT).optional(),
    ends: moment.optional(),
    push: z.boolean().optional(),
    awaited: z.boolean().optional(),
    at: moment.optional(),
  })
  .refine(({ message, push }) => message !== undefined || push === undefined, { path: ["push"], message: "A template says itself with `to` whether it rings. Leave `push` out." })
  .refine(({ message, template }) => (message === undefined) !== (template === undefined), "Send `message` or `template`, and only one of them.")
  .refine(({ template, values }) => template !== undefined || values === undefined, { path: ["values"], message: "Only a template takes `values`." })
  .refine(({ template, data }) => template !== undefined || data === undefined, { path: ["data"], message: "With `message`, send `data` inside it." });
export type MessageSend = z.output<typeof messageSend>;
const newsPush = z
  .strictObject({ at: moment.optional(), local: z.string().regex(/^20\d\d-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/, "Write it as 2027-01-10T18:00.").refine((text) => isDay(text.slice(0, 10)), "There is no such day.").optional() })
  .refine(({ at, local }) => at === undefined || local === undefined, "Send `at` or `local`, and not both.");
/** News for everybody, or for one player segment. `from`: who can take the gift in the game. `push`: it also rings, now, at a moment, or at an hour of each player's own clock. `shown: false`: it only rings. */
export const newsInput = z
  .strictObject({ message: playerMessage, segment: ruleKey.nullable().default(null), from: z.enum(["signed_in", "everyone"]).default("signed_in"), starts: moment.optional(), ends: moment, shown: z.boolean().default(true), push: newsPush.nullable().optional() })
  // Who took it would be written down, and that would say who was in the segment.
  .refine(({ message, segment }) => !message.gift || segment === null, { path: ["segment"], message: "News with a gift is for everybody. Send a gift to some players with POST /v1/messages." })
  .refine(({ shown, push, message }) => shown || (!!push && !message.gift), { path: ["shown"], message: "News that is in no inbox needs `push`, and has no gift." });
export type NewsInput = z.output<typeof newsInput>;
/** Everything up to this message is read. Left out: up to now. */
export const messagesRead = z.strictObject({ to: z.int().min(0).optional() });
export const feedbackAnswer = z.strictObject({ text: z.string().trim().min(1).max(500).regex(/^[^\x00-\x09\x0b-\x1f\x7f]*$/, "Send a plain text. It can have line breaks.").refine((text) => !hasContact(text), NO_CONTACT) });
/** The number of a message or of a news, as an address has it. */
export const messageId = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** The language that a player reads in, as in `de-AT`. One that the app has no text in gets another one. */
export const messagePart = z.strictObject({ language: z.string().max(35).optional() });
/* Push. */
const zone = z.string().min(1).max(64);
const reads = z.string().regex(/^[A-Za-z]{2,8}([-_][A-Za-z0-9]{1,8}){0,4}$/, "Send a language such as `de-AT`."); // Never free text: it is stored.
/** What a player chose. A no needs nothing else. */
export const pushChoice = z
  .strictObject({ push: z.boolean().optional(), news: z.boolean().optional(), off: z.array(ruleKey).max(32).refine((all) => unique(all, (one) => one), "Name each one once.").optional(), language: reads.optional(), zone: zone.optional() })
  .refine((sent) => Object.values(sent).some((one) => one !== undefined), "Send at least one field.");
export type PushChoice = z.output<typeof pushChoice>;
/** A device or browser of a player who said yes. `app`: the bundle ID at Apple, the project at Firebase. A browser needs none, and sends its `keys`. */
export const pushDevice = z.strictObject({
  yes: z.boolean().optional(),
  channel: z.enum(["apns", "fcm", "web"]),
  app: z.string().min(1).max(155).optional(),
  address: z.string().min(1).max(4096),
  keys: z.strictObject({ p256dh: z.string().max(200), auth: z.string().max(100) }).optional(),
  sandbox: z.boolean().default(false),
  language: reads.nullable().default(null),
  zone,
});
export type PushDevice = z.output<typeof pushDevice>;
export const pushDeviceId = z.string().regex(/^[\w-]{32}$/);
/** A player opened a news, or a message of this kind, from the push. */
export const pushOpened = z.strictObject({ news: z.int().min(1).optional(), kind: z.enum([...TRIGGERS, "direct"]).optional() }).refine(({ news, kind }) => (news === undefined) !== (kind === undefined), "Send `news` or `kind`, and only one of them.");
export const pushTest = z.strictObject({ player: playerId, device: pushDeviceId.optional(), group: messageLook.group.unwrap().optional() });
export const pushStatsPart = z.strictObject({ days: z.coerce.number().int().min(1).max(90).default(30) });
/* Social. */
/** An invite to play, and a link that a player shares. `data` reaches other players, so it is codes only. */
export const withPlayData = z.strictObject({ data: playData.optional() });
export const inviteCode = typedCodeOf(8);
export const typedInviteCode = z.strictObject({ code: inviteCode });
/** In which group a player is, by the key of each kind. Null takes them out of it. `on: false` is a no to all of them. */
export const groupChoice = z
  .strictObject({
    on: z.boolean().optional(),
    groups: z.record(ruleKey, code("a group").nullable()).refine((all) => Object.keys(all).length <= GROUPS.kinds, `Send ${GROUPS.kinds} groups at most.`).optional(),
  })
  .refine(({ on, groups }) => on !== undefined || groups !== undefined, "Send `on`, `groups` or both.");
const groupPart = boardPart.omit({ segment: true }).extend({ group: ruleKey, value: code("a group").optional(), limit: z.coerce.number().int().min(1).max(GROUPS.page).default(10) });
/** A board inside one group. A server names the group, or a player who is in it. A game names the player by their token. */
export const gameGroupPart = groupPart;
export const serverGroupPart = groupPart.extend({ player: playerId.optional() }).refine(({ value, player }) => (value === undefined) !== (player === undefined), "Send `value` or `player`, one of them.");
export const serverCards = z.strictObject({ players: z.array(playerId).min(1).max(PLAYER_CARDS.server) });
export const gameCards = z.strictObject({ handles: z.array(friendHandle).min(1).max(PLAYER_CARDS.game) });
export const metPlayers = z.strictObject({ players: z.array(playerId).min(2).max(RECENT.together) });
/* Items. */
/** A call of the server: above 0 gives, below 0 takes. */
export const itemChange = z.strictObject({ item: ruleKey, amount: z.int().min(-1e6).max(1e6).refine((amount) => amount !== 0, "Send a number other than 0."), to_zero: z.boolean().default(false), reason: code("a reason").default("server") });
/** `price`: that of one, as the game showed it to the player. */
export const itemBuy = z.strictObject({ item: ruleKey, amount: z.int().min(1).max(100).default(1), price });
export const itemUsed = z.strictObject({ item: ruleKey, amount: z.int().min(1).max(1e6).default(1) });
export const wear = z.strictObject({ item: ruleKey.nullable() });
/** A whole outfit: each slot with its item. */
export const outfit = z.strictObject({ worn: z.record(ruleKey, ruleKey).refine((worn) => Object.keys(worn).length <= ITEMS.slots, `Name ${ITEMS.slots} slots at most.`) });
export const itemLogPart = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(100), from: z.coerce.number().int().min(1).optional() });
/** Gift codes. Without `code`, each code of the batch works once. A batch that is there keeps what is left out of `code` and `most`. */
export const codeBatch = z.strictObject({
  title,
  gives: z.array(gift).min(1).max(ITEMS.held).refine(namedOnce, "Name each currency, each item and each goal once."),
  code: typedCodeOf(GIFT_CODES.least, GIFT_CODES.most).optional(),
  most: z.int().min(1).max(GIFT_CODES.players).optional(),
  from: sentBy.default("server"),
  starts: moment.nullable().default(null),
  ends: moment, // The object compares it with `starts`, because one in the past stops a batch that is there.
});
export type CodeBatchInput = z.output<typeof codeBatch>;
export const moreCodes = z.strictObject({ count: z.int().min(1).max(GIFT_CODES.a_call) });
/** What somebody typed as a gift code. Anything that is no code at all is only a wrong one. */
export const redeem = z.strictObject({ code: z.string().max(80).transform((text) => text.toUpperCase().replace(/[\s-]/g, "")) });
/* Purchases. */
/** What a server or a game sends of one purchase: the signed transaction from Apple, or Google's token with the product that it is for. The token becomes a part of an address, so it has visible ASCII only, and is neither `.` nor `..`. */
export const purchaseSent = z.discriminatedUnion("store", [
  z.strictObject({ store: z.literal("apple"), signed: z.string().min(1).max(PURCHASES.signed) }),
  z.strictObject({ store: z.literal("google"), product: storeId, token: z.string().max(PURCHASES.token).regex(/^(?!\.{1,2}$)[\x21-\x7e]+$/, "Send the purchase token as Play Billing gave it.") }),
]);
export type PurchaseSent = z.output<typeof purchaseSent>;
/** What Apple sends to our address. The text is signed, and its size is that of the body. */
export const appleNotice = z.object({ signedPayload: z.string().min(1) });
/* Rooms. */
/* Tournaments. */
/** The name of one time that a tournament runs. */
export const editionId = z.string().regex(/^[A-Za-z0-9_-]{12}$/, "Use an id from the list of tournaments.");
/** The round and the match in it, such as 2-1. */
export const matchId = z.string().regex(/^[1-9]\d?-[1-9]\d{0,2}$/, "Send the round and the match, such as 2-1.");
export const editionPart = z.strictObject({ from: z.coerce.number().int().min(1).max(TOURNAMENTS.players.score).default(1), round: z.coerce.number().int().min(1).max(TOURNAMENTS.rounds).optional() });
export const cupReady = z.strictObject({ match: matchId });
/** A person corrects who won, on our page. `reason` is one of a closed list, so that nobody writes about a player. */
export const cupFix = cupReady.extend({ winner: playerId, reason: z.enum(Object.keys(FIX_REASONS) as (keyof typeof FIX_REASONS)[]) });
/** What a server says of a match. `winner`: null for a draw. */
export const cupResult = z.union([
  z.strictObject({ game: z.int().min(1).max(13), winner: playerId.nullable() }),
  z.strictObject({ forfeit: playerId }),
  z.strictObject({ here: z.array(playerId).min(1).max(2).refine((ids) => unique(ids, (id) => id), "Name each player once.") }),
  z.strictObject({ fix: playerId }),
]);
export type CupResult = z.infer<typeof cupResult>;
/* Health. */
// What a setup takes of this part stands above `partFields`, which needs it.
const crashText = z.string().max(CRASHES.bytes).optional();
/** A crash or an error of a game. It names no player, and there is no field for one. A longer text is cut and not refused, because a program wrote it: worker/crash-text.ts. */
export const gameCrash = z
  .strictObject({ kind: z.enum(["crash", "error"]), name: crashText, message: crashText, stack: crashText, version: gameVersion, platform, engine: crashText })
  .refine(({ name, message, stack }) => [name, message, stack].some((text) => text?.trim()), "Send a `name`, a `message` or a `stack`.");
export type GameCrash = z.output<typeof gameCrash>;
export const CRASH_STATES = ["open", "fixed", "ignored"] as const;
/** What a person or a server says about a crash. */
export const crashMark = z
  .strictObject({ state: z.enum(CRASH_STATES), fixed_in: gameVersion.optional() })
  .refine(({ state, fixed_in }) => (state === "fixed") === (fixed_in !== undefined), { path: ["fixed_in"], message: "Send `fixed_in` with `fixed`, and only then." });
export type CrashMark = z.output<typeof crashMark>;
/** The id of a crash, or `other` for those that found no room. */
export const crashId = z.string().regex(/^([0-9a-f]{16}|other)$/, "Send the `crash` of the list.");
/** What a game says about itself when it reads live config. */
export const configPart = z
  .strictObject({ platform: platform.optional(), version: gameVersion.optional(), language: z.string().regex(/^[A-Za-z]{2,3}([-_][A-Za-z0-9]{1,8}){0,3}$/, "Write a language such as `en` or `pt-br`.").optional() })
  .refine(({ platform, version, language }) => (platform === undefined) === (version === undefined) && (language === undefined || version !== undefined), "Send `platform` and `version` together. `language` needs both.");
export const crashList = z.strictObject({ state: z.enum([...CRASH_STATES, "all"]).default("open") });
/* Creations. */
/** We check a title as a public name, and never look into the content. */
const creationParts = z.strictObject({ title: z.string().max(300), tags: z.array(ruleKey).max(CREATIONS.tags).refine((tags) => unique(tags, (one) => one), "Name each tag once."), content: untouched.min(1) });
const creationVersion = z.int().min(1);
export const newCreation = creationParts.extend({ tags: creationParts.shape.tags.default([]) });
/** From a server, with the moment: a late queue must not bring back a deleted player. */
export const serverCreation = newCreation.extend({ occurred_at: moment });
export const creationChange = creationParts
  .partial()
  .extend({ version: creationVersion })
  .refine(({ title, tags, content }) => [title, tags, content].some((one) => one !== undefined), "Send `title`, `tags` or `content`.");
export const creationHidden = z.strictObject({ hidden: z.boolean() });
export const creationLike = z.strictObject({ liked: z.boolean() });
const creationReason = z.enum(Object.keys(CREATION_REASONS) as [CreationReason, ...CreationReason[]]);
export const creationReport = z.strictObject({ reason: creationReason });
const creationsPage = { limit: z.coerce.number().int().min(1).max(CREATIONS.list.most).default(CREATIONS.list.usual) };
/** 15 digits, so that a number becomes the same text again: the cached part reads it a second time. */
const creationCursor = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,15})?$/, "Send the `cursor` of the page before.")
  .transform((text) => text.split(".").map(Number))
  .optional();
export const creationsPart = z.strictObject({ ...creationsPage, sort: z.enum(["new", "played", "liked"]).default("new"), tag: ruleKey.optional(), by: friendHandle.optional(), cursor: creationCursor });
export const ownCreations = z.strictObject({ of: z.enum(["mine", "friends", "marks"]).default("mine") });
export const creationQueue = z.strictObject({ ...creationsPage, state: z.enum(["waiting", "held", "reported", "down", "shown"]).default("waiting"), cursor: creationCursor });
/** For what the person saw: `version` and `changed_at` of the answer that they looked at. */
export const creationDecision = z
  .strictObject({ decision: z.enum(["keep", "take_down"]), version: creationVersion, changed_at: moment, reason: creationReason.optional(), note: z.string().trim().min(1).max(CREATIONS.note).optional() })
  .refine(({ decision, reason, note }) => (decision === "take_down" ? reason !== undefined : reason === undefined && note === undefined), { path: ["reason"], message: "`take_down` needs a `reason`, and `keep` takes no `reason` and no `note`." });
export const creationStop = z.strictObject({ stop: z.boolean() });
export type NewCreation = z.output<typeof newCreation>;
export type CreationChange = z.output<typeof creationChange>;
export type CreationsPart = z.output<typeof creationsPart>;
export type CreationQueue = z.output<typeof creationQueue>;
export type CreationDecision = z.output<typeof creationDecision>;
