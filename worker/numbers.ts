import type { NameSettings } from "./schemas";

/* The limits that the schemas check and the pages show. No other code, so that a page does not bring Zod with it. The largest whole number is MOST in worker/app-object/day.ts. */

/** The form of a developer's own id: worker/schemas.ts also refuses an IP address. */
export const idForm = (most: number) => new RegExp(`^[A-Za-z0-9_.:|-]{1,${most}}$`);
/**
 * Rows that one call writes on boards that keep the best score, for /docs/cost and the guide. test/limits.test.ts sends each one and counts.
 * `three`: a new best on 3 boards, with an action that counts for a streak, points and an achievement. `later`: one more when the key of an event goes, about a week later, or a run code, after a day.
 */
export const ROWS = { kept: 3, best: 7, first: 10, three: 19, run: 3, later: 1 };
/** Boards in an app. Each one adds to the cost of an event. */
export const BOARDS = 20;
/** Keys of an app that work at once, for each kind. */
export const MOST_KEYS = 5;
export const MOST_PUBLIC_KEYS = 5;
/** Of a season, and the most for a board that runs once. */
export const SEASON_DAYS = { least: 7, most: 366 };
export const TEAM_SIZE = { least: 2, most: 100, usual: 50 };
export const GUEST_DAYS = { least: 7, most: 730, usual: 90 };
/** The room for all saves of an app, in MB. */
export const SAVES_ROOM = { least: 10, most: 1000, usual: 200 };
export const MB = 1_000_000;
/** The largest setup that one call can send. A larger file goes in parts, because what is left out stays. The check of this much is what fits in the 10 ms of the free plan when the Worker has just started. */
export const SETUP_BYTES = 128 * 1024;
/** `values` and `bytes`: what a player sends along for others. `server`: bytes of what a server sends along. `playData` and `serverData` in worker/schemas.ts. */
export const PLAY_DATA = { values: 8, bytes: 512, server: 1024 };
/** Calls to Apple, Google and the makers of browsers at the same time: as many as a Worker may wait for. */
export const PUSH_AT_ONCE = 6;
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
/** What players own: worker/app-object/items.ts. `held`: things in one bundle or in one gift code. */
export const ITEMS = { items: 1000, slots: 20, held: 10, each: 1e6, a_rule: 1000 };
/** Gift codes: worker/app-object/gift-codes.ts. `unused` and `a_day`: codes that work once. `players`: who can use one shared code. `short`: a shorter one is easy to guess. */
export const GIFT_CODES = { batches: 50, unused: 10_000, a_day: 10_000, a_call: 1000, players: 1e6, days: 366, least: 6, most: 24, short: 8 };
/** Wrong gift codes a day: a chosen code can be short, so nobody may try many. `back`: how many tries of a right code that gave nothing a player gets back, because each one writes. */
export const GIFT_CODE_TRIES = { player: 20, guests: 5000, back: 100 };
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
export const NAME_DEFAULTS: NameSettings = { from: "server", number: "shared", longest: 20, spaces: false, characters: "plain", change_days: 7, refuse: [], allow: [], unblock: [] };
/** Purchases at Apple and Google: worker/app-object/purchases.ts. `quantity` is of one purchase. A purchase counts for `young_days` and its mark stays for `kept_days`, so none comes back after we forgot it. One that was refunded stays marked for `refund_days`. */
export const PURCHASES = { products: 50, gives: 10, bundles: 5, quantity: 100, young_days: 90, kept_days: 180, refund_days: 400, moves: 3, move_days: 30, listed: 100, signed: 12_000, token: 2048, notice_kb: 64, sent_kb: 16, sent_an_hour: 20, wrong_a_day: 5, wrong_guests_a_day: 5000, waits_a_day: 50, waits_guests_a_day: 20_000, late_a_day: 500, shown: 50 };
/** The mails of the copy to its owner: worker/alerts.ts. How long the same error stays quiet, and the mails about errors in an hour. */
export const ALERTS = { quiet_hours: [1, 6, 24], error_mails: { least: 1, most: 30 } } as const;
/** Months without a sign-in. test/logins.test.ts holds MONTHS of worker/quiet-logins.ts against it. */
export const QUIET_MONTHS = { least: 6, most: 120, usual: 24 };
/* Social. */
/**
 * Invites to play. `minutes`: how long one stays open, 7 days at most, for a match over days. `same`: minutes in which another invite to the same friend only changes the first one, without a ring. `push`: minutes between two that ring for one player.
 * `sent`, `got`: of one player in a UTC day. Past either they stay silent. `most`: the end for new ones in a UTC day, and for changes of the invites made in this UTC day or in the last hour.
 */
export const INVITES = { minutes: { least: 1, most: 7 * 24 * 60, usual: 10 }, same: 60, push: 15, sent: 20, most: 100, got: 8, shown: 20 };
/** Invite links of one player: `open` at the same time, `made` in 24 hours. `new_hours`: who came longer ago is no new player. `wait_days`: for the confirmation. `waiting`: of one inviter. */
export const INVITE_LINKS = { days: { least: 1, most: 90, usual: 14 }, open: 3, made: 10, new_hours: 24, wait_days: 30, waiting: 50, most: { least: 1, most: 100, usual: 10 } };
/**
 * `open_least`: the smallest `least` of an open group. `changes`: of one kind by a player in a UTC day. `members`: a larger group has no ranking.
 * `fresh`: seconds that a ranking stands for each 1,000 members, `soonest` at least. `ranked`: players in memory, of all groups together.
 * `reads`: percent of the rows that a copy may read on an even day, for the rankings of one app. The apps of a copy share `most`, and each has `least`. `forget`: days until a value ends that nobody chose again.
 */
export const GROUPS = { kinds: 3, values: 300, least: { least: 2, most: 100, usual: 10 }, open_least: 10, changes: 2, members: 20_000, fresh: 60, soonest: 10, ranked: 200_000, page: 100, reads: { most: 25, least: 5 }, forget: { least: 1, most: 90 } };
/** Player cards in one call, and what one card has at most. */
export const PLAYER_CARDS = { game: 20, server: 50, goals: 6, numbers: 4 };
/**
 * Who somebody played with. `players` and `days`: of one list. `together`: the most players of one round. `again_minutes`: the same people are noted once in that time.
 * A deletion can have to read every list of the app, so a longer one needs a table of pairs first.
 */
export const RECENT = { players: { least: 1, most: 100, usual: 20 }, days: { least: 1, most: 90, usual: 7 }, together: 16, again_minutes: 60 };
/**
 * Crash reports: worker/app-object/crash.ts. `bytes`: of one report. `message`, `stack` and `lines`: what is kept of one. `groups`: crashes that are not the same, and `fresh` new ones in an hour.
 * `hour`: reports of one app in an hour. `visitor`: reports of one address in an hour, never more than one `part` of those of the app, and `fresh` new crashes a day: one phone often fails in several ways at once, and a home or an office shares an address. `kinds`: pairs of version and platform on one day. `samples`: whole reports of one crash, each of another version.
 */
export const CRASHES = { bytes: 16 * 1024, message: 300, stack: 4000, lines: 40, groups: 200, fresh: 10, hour: { least: 20, most: 1000 }, visitor: { hour: 20, part: 5, fresh: 5 }, kinds: 20, samples: 3 };
/** How long a group of crashes stays with its counts, after its last report, and the sample report of each. */
export const CRASH_DAYS = { counts: 90, sample: 30 };
/**
 * A/B tests: worker/app-object/experiment.ts. `open`: planned and running ones. `ended`: those that are kept. `variants`: beside what is there now. `values`: in one variant. `back`: the last day on which a player can come back.
 * `least`: players in each variant, and `did`: how many of them did it and how many did not, before a result says anything. `share`: percent of the players.
 */
export const EXPERIMENTS = { open: 3, ended: 20, variants: 3, values: 10, days: { least: 7, most: 60, usual: 14 }, back: 30, least: 100, did: 10, share: { least: 10, most: 100 } };
/** Characters of a text for a player whose game is old, and of one version. `bytes`: of both texts in all languages. */
export const GAME_VERSIONS = { text: 300, length: 32, bytes: 24 * 1024 };
/**
 * What players build and share: worker/app-object/creations.ts. `bytes`: of one content, and `least` the room that a smaller one takes too. `each`: creations of one maker, and `guest` of one that the game made.
 * `day`: new ones and changes of one maker, and `reports` of one player. `marks`: what one player did with creations, and `all_marks` what all did. `entries`: on the boards with a list for each creation, and `own_entries` of one player on one board.
 * Guests that a game made stop at half of the room, of all marks and of all entries, so players who signed in always find some. `read`: rows for one page of a list. `down`: days that one stays after it was taken down. `tries`: of the AI check.
 */
export const CREATIONS = {
  bytes: 65_536, least: 5000, title: { least: 2, most: 40 }, tags: 3, setup_tags: 20, each: 100, guest: 5, day: 20, reports: 20,
  marks: 2000, all_marks: 500_000, boards: 3, entries: 200_000, own_entries: 500, note: 300, list: { usual: 20, most: 50 }, read: 200, down: 90, tries: 5,
  hold: { least: 2, most: 50, usual: 3 }, room_mb: { least: 10, most: 1000, usual: 100 },
} as const;
/** Why a creation is reported or taken down. The maker reads the sentence. */
export const CREATION_REASONS = {
  illegal: "It can break the law.",
  sexual: "It has sexual content.",
  hate: "It attacks or insults people.",
  violence: "It shows or praises cruel violence.",
  personal_data: "It says something private about a person.",
  stolen: "It copies someone else's work.",
  broken: "It does not work.",
  cheating: "It gives players an unfair advantage.",
  other: "It breaks the rules of the game.",
} as const;
export type CreationReason = keyof typeof CREATION_REASONS;
/**
 * Live rooms: worker/live-room.ts and worker/app-object/rooms.ts. `kinds`, `ladders`: of one app. `bytes`: of a move, a private message and the `data` of a server, and of a whole message. `burst`: messages of one connection in so many seconds, and refused ones in a row.
 * `lines`: rows of one record. `life`: hours of a match, and for one over days since the last move and in all. `waits`: hours until a room that never starts goes, and the same for a match over days. `missed`: clocks in a row that a player can miss, when the kind says nothing else, and the most that it can say.
 * `ahead`: seconds before a round. `answer`: seconds for the results of the games, and the same for a match over days. `record`: hours that the record stays after the end, and days that it waits for the developer's server.
 * `open` and `made`: rooms of one player, open and started in a day, and the same for a guest that the game made. `of_app`: open rooms from games, those of guests among them, and those of a server. Matches over days are counted apart: `open_days` and `of_app_days`.
 * `start`: seconds until a match begins without those who did not come, from the line and from a server. `rematch`: seconds. `booked`: rows that the app counts ahead for one room.
 */
export const ROOMS = {
  kinds: 10, ladders: 5, seats: { least: 2, most: 16 }, bytes: { move: 1024, message: 1536 }, burst: { messages: 100, seconds: 10, refused: 20 }, lines: 2000, changes: 10, rounds: 50,
  seconds: { least: 5, most: 1_209_600 }, away: { least: 30, most: 600 }, life: { usual: 3, days: 30 * 24, most: 365 * 24 }, waits: { usual: 2, days: 7 * 24 }, missed: 3, misses: 10, ahead: 3, answer: { usual: 30, days: 3 * 86_400 },
  record: { hours: 24, days: 7 }, open: { usual: 10, made: 2 }, made: { usual: 50, made: 20 }, of_app: { games: 2000, made: 1000, server: 2000 }, open_days: { usual: 30, made: 5 }, of_app_days: { games: 10_000, made: 5000, server: 10_000 }, start: { line: 20, server: 60 }, rematch: 120, booked: 135, booked_cup: 150,
  report: 50, ping: 60, late: 150, again_within: 15, page: 50, past: 20, lines_page: 200, copied: 20,
};
/**
 * A match that the developer's server judges: worker/live-room/rules.ts. `bytes`: of its state, of one view and of a whole answer. `seconds`: for one answer. `silent`: seconds without any answer until the match ends for nobody.
 * `waits`: seconds before the next try. `tries`: of a question that fails while the server is well. `noes`: refused moves of one player in one turn. `idle`: turns in a row that end without a move until the match ends for nobody, because each one asks again. `turn`: seconds of a turn that an answer names.
 */
export const RULES = {
  bytes: { state: 32_768, view: 8192, answer: 131_072 }, seconds: { usual: 5, days: 10 }, silent: { usual: 60, days: 3 * 86_400 }, waits: { usual: [1, 2, 4, 5], days: [60, 300, 900] },
  tries: { move: 2, usual: 5 }, noes: 30, idle: 2000, turn: { least: 1, most: 1_209_600 }, turns: 1_000_000, word: 32,
};
/**
 * A module of the developer that judges in place of their server: worker/rules-module.ts. `bytes`: of its state, of one view, of an answer without its state, and of the module itself. `cpu`: milliseconds of computing for one call, which Cloudflare stops. `seconds`: until we stop waiting.
 * `a_day`: new ones of one app, because Cloudflare bills each one that ran on a day.
 */
export const MODULE = { bytes: { state: 131_072, view: 4096, answer: 65_536, code: 1_048_576 }, cpu: 1000, seconds: 5, a_day: 50 };
/**
 * Rooms that the developer's module runs alone: worker/module-room.ts. `messages`: of one player in 10 seconds. `ticket`: bytes of its `data`. `waiting`: messages of one player that wait for the module, and those of a room.
 * `events`: in the whole life of a room. `alone`: `timer` and `done` in a row with nobody there. `timers`: so many in 10 seconds, then the next one waits a second. `dones`: results in a row that came in the answer to `done`, then the next one waits, up to a minute. `rooms`: of one app without a waiting result, and those that only wait for theirs.
 * `quiet`: days without a word of a player. `keep`: seconds until a room ends whose module does not answer to an event that must arrive. `owed`: days for which a result is sent again. `told`: seconds that a deletion waits for its rooms.
 */
export const MODULE_ROOMS = {
  kinds: 10, key: 64, data: 16_384, ticket: 1024, origins: 4, rules: 64, reply: 16_384, messages: { usual: 100, most: 300, seconds: 10, hour: 100 }, message_bytes: 1536, lines: 32, players: 1000, named: 100, waiting: { each: 30, all: 200 },
  events: 500_000, alone: 2000, timers: 100, dones: 10, rooms: { open: 20_000, owing: 20_000 }, share: 50, quiet: 7, days: 30, keep: 300, owed: 7, told: 5,
};
/** Where a module room can stand outside the EU: the location hints of Cloudflare. */
export const NEAR = ["wnam", "enam", "sam", "weur", "eeur", "apac", "oc", "afr", "me"] as const;
/** Who waits for others: worker/match-line.ts. `waiting`: of one app, and of them guests that the game made. `near`, `wider`: how far apart two ratings can be, and how much further for each second of waiting. `booked`: rows for one connection. `join`: seconds in which a connection has to say what it waits for. `a_day`: connections of one player.
 * With the game closed, for a match over days (worker/app-object/find-match.ts): `days`: how long somebody can wait. `wider` counts for each hour there. `around`: how many of the nearest ratings one call looks at. */
export const MATCHMAKING = { days: 7, around: 100, waiting: 1000, made: 500, wait: { least: 10, most: 300 }, match_on: 3, near: 100, wider: 20, booked: 5, join: 30, a_day: { usual: 100, made: 40 } };
/**
 * What players leave behind for others to play against: worker/app-object/stand-ins.ts. `offer`: how many one player sees. `near`: they are drawn from this many times as many with the nearest ratings. `minutes`: how long they stay the same, and one can be chosen for as long again.
 * `again`: the last ones that somebody played against come last. `house`: those of the developer, for each kind. `a_day`: matches of one player against them.
 */
export const STAND_INS = { bytes: { data: 8192, card: 1024 }, offer: { usual: 3, most: 10 }, near: 4, minutes: 15, again: 10, keep_days: { usual: 30, most: 90 }, house: 20, a_day: { usual: 100, made: 30 }, rating: 10_000 };
/** Ratings: worker/app-object/ladder.ts. `first`: games in which a rating moves faster, by `fast` and then by `slow`. `half`, `none`: from which match of the same two in 24 hours it counts half, and not at all. */
export const LADDER = { start: 1000, floor: 100, first: 10, fast: 40, slow: 20, half: 3, none: 6 };
/**
 * Tournaments: worker/app-object/tournament.ts. All times are minutes. `open`: how many times one tournament can be open or run at the same moment. `players`: of kind `score`, and of the others. `joins`: how often one player can sign up for the same one.
 * `late`: a step this long after its moment decides nothing yet. `too_late`: a bracket that would start later is cancelled. `again`: how long a late end waits for scores that were refused.
 */
export const TOURNAMENTS = {
  set_up: 10, open: 2, players: { usual: 64, score: 1000, matches: 256 }, joins: 3, sign_up: 43_200, lasts: { least: 5, most: 129_600 }, fee: 1_000_000, prizes: 8, gives: 5,
  rounds: 10, round: { usual: 30, most: 10_080 }, ready: 60, pause: { usual: 2, most: 1440 }, tell: { usual: 10, most: 1440 }, late: 5, too_late: 60, again: 60, piece: 200, at_once: 20, past: 10, page: 100, top: 10,
};
/** Why a person corrects who won a match. Only the list of changes has it, without the match or a player. */
export const FIX_REASONS = { result: "The wrong result was sent", rules: "A player broke the rules", broke: "The game or the connection broke", other: "Another reason" } as const;
/** So many players are counted, and no more: a count reads a row for each. */
export const MOST_PLAYERS = 10_000;
