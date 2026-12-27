import type { NameSettings } from "./schemas";

/* The limits that the schemas check and the pages show. No other code, so that a page does not bring Zod with it. The largest whole number is MOST in worker/app-object/day.ts. */

/** The form of a developer's own id: worker/schemas.ts also refuses an IP address. */
export const idForm = (most: number) => new RegExp(`^[A-Za-z0-9_.:|-]{1,${most}}$`);
/**
 * Rows that one call writes on boards that keep the best score, for /docs/cost and the guide. test/limits.test.ts sends each one and counts.
 * `three`: a new best on 3 boards, with an action that counts for a streak, points and an achievement. `later`: one more when the key of an event goes, about a week later, or a run code, after a day.
 */
export const ROWS = { kept: 3, best: 7, first: 10, three: 19, run: 3, later: 1 };
/** Of a season, and the most for a board that runs once. */
export const SEASON_DAYS = { least: 7, most: 366 };
export const TEAM_SIZE = { least: 2, most: 100, usual: 50 };
export const GUEST_DAYS = { least: 7, most: 730 };
/** The room for all saves of an app, in MB. */
export const SAVES_ROOM = { least: 10, most: 1000, usual: 200 };
export const MB = 1_000_000;
/** Of one player. `asked`: requests that wait for an answer. `page`: people in one answer. */
export const FRIENDS = { friends: 200, following: 200, followers: 5000, blocked: 1000, asked: 20, asked_days: 30, code_hours: 24, page: 50 };
/**
 * Online status: worker/app-object/online.ts. `connections`: open ones of one app. `made`: of them, those of guests that the game made, which have one each. So signed-in players always find room.
 * `minutes`: how long one connection stays. A game opens the next one after `again_minutes`. `ping` and `late`: how often it pings, and after how long without one somebody is offline, in seconds.
 * `least`: fewer players than this have no count, or a small game would say who is there, and a count is rounded down to steps of it. `kept`: how long a count stands, in seconds.
 */
export const ONLINE = { connections: 2000, made: 1000, devices: 3, minutes: 60, again_minutes: 50, ping: 60, late: 150, least: 10, kept: 60 };
/** Unusual scores: worker/app-object/unusual.ts. `least`, `most` and `usual` are how many times further out than usual a score must lie. `entries`: with fewer in a period we cannot say what is usual. `open`: marks of one board that wait for a person. */
export const UNUSUAL = { least: 2, most: 20, usual: 4, entries: 30, open: 100 };
/** How many ended periods stay on a board that does not keep all: `staysFrom` in worker/app-object/period.ts. */
export const KEEP_PERIODS = { least: 1, most: 1000, usual: 30 };
/** Versions of the key that a game signs its scores with, which work at once: worker/app-object/waiting.ts. */
export const SIGNING_KEYS = 5;
/**
 * The recordings of rounds that a game sends with its scores: worker/app-object/waiting.ts. `bytes`: of all in one call together.
 * `each` and `guest`: scores that can wait for one player, and for a guest that the game made. `app`: in the whole app, and `guests` of them for such guests, so signed-in players always find room. `days`: without an answer they go.
 */
export const PROOFS = { bytes: 64 * 1024, each: 5, guest: 3, app: 1000, guests: 500, days: 7 } as const;
/** Player segments in an app, and in the `for` of one value of live config. */
export const MOST_SEGMENTS = 20;
/** Quests of the daily draw that a player gets each day. */
export const DAILY_DRAW = { least: 1, most: 10, usual: 3 };
/** Comparisons in one condition. */
export const MOST_COMPARED = 30;
/** Sign-ins of one player: five providers, and one to spare. */
export const MOST_SIGN_INS = 6;
/** How often a game can bring the progress of another account into one: worker/app-object/join.ts. */
export const MOST_JOINS = 3;
/** `bytes` is for one value of live config and `together` for all of them, as JSON. */
export const CONFIG_LIMITS = { values: 100, bytes: 4 * 1024, together: 16 * 1024, depth: 8, note: 160 };
/** The simulator. `day`: the most actions of one day of one kind of player, 5 minutes apart from 12:00 to midnight UTC, so that all of a day is one day. */
export const SIMULATED = { kinds: 5, actions: 10, day: 144, days: 90 };
/** Steps of the made-up player on the page of the rewards. */
export const PLAY_STEPS = 60;
/** How far the clock of a test app can be ahead. */
export const MOST_AHEAD_DAYS = 400;
export const NAME_LENGTH = { least: 4, most: 20 };
/** The wording of an AI check: worker/clef-words.ts. Characters of the question and of what one kind of answer means, and how sure a model must be. */
/** The longest made-up text that the page can try a wording with. test/wording-form.test.ts holds them against `wordingTry`. */
export const TRY_LENGTH = { names: NAME_LENGTH.most, messages: 1000, texts: 2000 };
export const WORDING = { question: 300, meaning: 200, least: 0.2, most: 1, step: 0.01 };
/** Days between two changes of a name, and how many words of their own a developer can refuse, or allow. */
export const NAME_WAIT = 365;
export const NAME_WORDS = 100;
export const NAME_DEFAULTS: NameSettings = { from: "server", number: "shared", longest: 20, spaces: false, characters: "plain", change_days: 7, refuse: [], allow: [] };
/** The mails of the copy to its owner: worker/alerts.ts. How long the same error stays quiet, and the mails about errors in an hour. */
export const ALERTS = { quiet_hours: [1, 6, 24], error_mails: { least: 1, most: 30 } } as const;
/** Months without a sign-in. test/logins.test.ts holds MONTHS of worker/quiet-logins.ts against it. */
export const QUIET_MONTHS = { least: 6, most: 120, usual: 24 };
