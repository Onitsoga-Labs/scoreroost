/**
 * When each kind of data goes. This is the only list: the cleanups follow it, and the privacy page must say the same.
 * Every table is here, with its days or with the reason why it has none. A test fails for a table that is missing.
 */
import { CRASH_DAYS, RECENT } from "./numbers";

type End = { column: string; days: number; iso?: true; time?: Time } | string;

/** After this long without a sign of a player, the player goes with all their entries. */
export const QUIET_PLAYER_DAYS = 730;
/** What the developer may set lower for an app, in days. The longest is what we do without a setting. */
export const TIMES = {
  quiet_days: { least: 30, most: QUIET_PLAYER_DAYS },
  feedback_days: { least: 7, most: 180 },
  ledger_days: { least: 30, most: 400 },
  log_days: { least: 1, most: 7 },
} as const;
export type Time = keyof typeof TIMES;
export const TIME_NAMES = Object.keys(TIMES) as Time[];
/** A guest that the game made and that has nothing (HAS_ANYTHING in app-object/erase.ts) goes after this: anybody can make one. */
export const EMPTY_MADE_DAYS = 2;
/** And one that has a save and nothing else goes this long after the last one. It makes it harder for a stranger to fill the room for months, and does not stop it: with one score or message such a guest stays for `guest_days`. Then the developer removes the guests of that time (`removeGuests`). */
export const ONLY_SAVES_DAYS = 14;
/** Saves go this long after the developer turned them off. */
export const SAVES_OFF_DAYS = 30;
/** A team without members goes after this, with its scores. */
export const EMPTY_TEAM_DAYS = 30;
/** A message of a player to the developer goes this long after it was sent, and this long after the developer marked it as done, whichever comes first. */
export const FEEDBACK_DAYS = { sent: TIMES.feedback_days.most, done: 30 };
/** A public name that was refused is remembered this long, so that the same player cannot take it again and the developer can correct a mistake. */
export const REFUSED_NAME_DAYS = 30;
/** A mark on an unusual score goes this long after it was made, also when the score rose or a person said that it is fine. */
export const UNUSUAL_DAYS = 30;
/** For so long we ask Steam to take a score off. Until then we hold the SteamID that it belongs to. */
export const STEAM_GONE_DAYS = 2;
/** Creations go this long after they were turned off: app-object/creations.ts. */
export const CREATIONS_OFF_DAYS = 30;
/** News go this long after their end, with the list of who took their gift. */
export const NEWS_DAYS = 30;
/** The longest that a message of one player stays. News is there for as long at most. */
export const INBOX_DAYS = 90;
/** A batch of gift codes goes this long after its end, with its codes and with the list of who used one. */
export const CODES_DAYS = 30;
/** One time that a tournament ran goes this long after it ended, with its players and matches. */
export const CUP_DAYS = 90;

/** How long the page of a score card answers. We store no card: the date is sealed into its address. Never longer than `deleted_player` below, which ends the cards of a player who was deleted. */
export const CARD_DAYS = 60;

/** How long we remember that a player was deleted. */
export const DELETED_DAYS = 60;
/** An event can come 7 days late. For a day longer we know its key, and its period stays, so that it never counts twice or on an emptied list. */
export const LATE_DAYS = 8;

/** In each app's object. */
export const APP_TABLES: Record<string, End> = {
  event_key: { column: "received", days: LATE_DAYS },
  event_log: { column: "time", days: TIMES.log_days.most, time: "log_days" },
  deleted: { column: "received", days: DELETED_DAYS }, // Longer than any backup, so that a restore cannot bring a player back.
  merged: { column: "at", days: DELETED_DAYS }, // Into whom a player went, by hashes, so that a restore of an older copy can do it again. It goes with that player too.
  usage_day: { column: "day", days: 760 }, // With how often each action was done. It names nobody.
  key_day: { column: "day", days: 90 }, // How much each secret key read, listed, wrote and deleted, so that a developer can say what a stolen one did. It names nobody.
  open_day: { column: "day", days: 760 }, // How often the game was opened, by day, country, platform and store. It names nobody.
  source_day: { column: "day", days: 760 }, // Players and actions of a day, by platform and store. It names nobody.
  player_source: "goes with its player", // The platforms and stores where they played: app-object/sources.ts.
  said_sign_in: "goes with its player, or when the server says null", // How they signed in at the developer's server: app-object/ways.ts.
  former_id: "goes with its player", // The keyed hash of an id that they had before they signed in, for the search.
  visitor_day: { column: "day", days: 760 }, // How many browsers came for the first time on a day, and in a month, after a yes. It names nobody, and nothing says which browser it was.
  player: "`quiet_days`, QUIET_PLAYER_DAYS at most, a guest after `guest_days`, and a guest made by the game after EMPTY_MADE_DAYS when it has nothing, or ONLY_SAVES_DAYS when it has only saves. The reserved last name of a player goes at `name_was_until`: clean.ts",
  entry: "goes with its player. On a board with `keep_periods` also with its period, LATE_DAYS after that closed at the earliest", // app-object/old-periods.ts
  unusual: { column: "at", days: UNUSUAL_DAYS }, // Sooner with the entry, the player or the setting, and when the player is hidden from everyone.
  recent: "goes when its slot leaves the window of its board, or with its player", // app-object/window.ts
  tally: "counts only, and goes with the entries",
  tally_tie: "counts only, and goes with the entries",
  board: "settings only",
  meta: "settings only",
  rule: "settings only",
  mechanic: "settings only", // Counters, rules and leagues.
  extra: "settings only", // Player segments. Who is in one is never stored.
  segment_size: "counts only",
  config: "settings only", // Live config. It names no player: the docs say so to the developer.
  counter: "goes with its player", // A counter for everyone belongs to nobody, and stays.
  ran: "goes with its player",
  trial: "counts only",
  streak: "goes with its player",
  balance: "goes with its player",
  ledger: { column: "at", days: TIMES.ledger_days.most, time: "ledger_days" }, // The balance has it all, so a line only explains the last year.
  flow: { column: "day", days: TIMES.ledger_days.most, time: "ledger_days" }, // Sums of the ledger that name no player, so they go as its lines do.
  progress: "goes with its player",
  shared: "counts only",
  rare: "counts only",
  timer: "goes when it is due, or with its player",
  endpoint: "until the developer removes it",
  module: "until the developer removes it or sends another. It names no player. A room keeps its copy until its match ends", // app-object/rules-module.ts, worker/live-room.ts, worker/module-room.ts
  outbox: { column: "ends", days: 0 }, // 7 days after it arrived, a warning about streaks 1 day, and 30 after we gave up. The news that a player was deleted too: it holds their id. A line for another app of the studio goes when it arrived, after 2 days at most. A line about a player goes with them.
  save: "goes with its player, when the player or the developer deletes it, or SAVES_OFF_DAYS after saves were turned off", // app-object/saves.ts
  run: { column: "started", days: 1 },
  move_code: { column: "ends", days: 0 },
  bond: { column: "ends", days: 0 }, // A request goes 30 days after it was sent. The rest has no end of its own, and goes with either of the two players, or when friends are turned off: app-object/friends.ts.
  player_code: { column: "ends", days: 0 }, // 24 hours after it was made, or when it is used.
  sign_in_nonce: { column: "ends", days: 0 }, // 10 minutes after it was asked for. Only the hash of a nonce that was used. A code by email that waits: an hour, or until it is used.
  joined_sign_in: "goes with its player, or when it is taken away. One by email that nobody used for 24 months goes too, when the player has another one", // app-object/sign-ins.ts
  passkey: "goes with its player", // Or when the developer removes it.
  steam_player: "goes with its player, with the Steam sign-in, when the player says no, when Steam lists the account as deleted, or when the app is no longer connected with Steam", // app-object/steam.ts
  steam_gone: { column: "ends", days: 0 }, // STEAM_GONE_DAYS after a score had to come off Steam, or when it did.
  steam_count: { column: "day", days: 0 }, // The next day. A keyed hash of a SteamID with a number, for somebody who said no or was deleted that day.
  steam_state: "settings and counts only",
  passkey_ask: { column: "ends", days: 0 }, // 10 minutes after the options were asked for: those for a new passkey that wait, and those of a sign-in that were used.
  feedback: { column: "ends", days: 0 }, // `feedback_days` after it was sent, sooner when the developer marks it as done, or with its player.
  waiting_score: { column: "ends", days: 0 }, // 7 days after it was sent, or when it is answered. Sooner with its player: app-object/waiting.ts.
  seat: { column: "week", days: 42 }, // 35 days after its week: league.ts.
  rank: "goes with its player", // The tier stays when the seats have gone.
  team: "EMPTY_TEAM_DAYS after its last member, or when the developer deletes it", // clean.ts. It names no player.
  team_member: "goes with its player, or with its team",
  team_part: "goes with its player, with its team, or with the entries of an old period",
  team_score: "goes with its team, or with an old period",
  team_goal: "goes with its team",
  name_check: { column: "ends", days: 0 }, // Names that wait for a check, and names that were refused, REFUSED_NAME_DAYS after that. A name that the developer keeps for one player has no end of its own. All sooner with the player or the team, or when names are turned off.
  inbox: "goes with its player, or within 7 days after its own end, which no read shows. A line about another player goes with that one too", // app-object/inbox.ts
  told: "goes with its player",
  news: "NEWS_DAYS after its end", // app-object/inbox.ts
  news_taken: "goes with its player, or with the news",
  pushed: { column: "day", days: 90 }, // Counts only.
  receiver: { column: "seen", days: 90 }, // The last sign of a device. Sooner with its player, or after a no to push.
  push: { column: "ends", days: 0 }, // What waits to ring. Sooner when it rang, or with either of the two players.
  play_invite: { column: "gone", days: 0 }, // 24 hours after it was sent, or when it ends where that is later. Sooner with either of the two players.
  invite_link: { column: "ends", days: 0 }, // Sooner with its player.
  referral: { column: "ends", days: 0 }, // Sooner with either of the two players.
  met: `each line goes after the days in the setup, ${RECENT.days.usual} unless changed and ${RECENT.days.most} at most, or with either of the two players`, // app-object/recent.ts.
  grouped: "goes with its player, when the group is turned off, or `forget_days` after it was last set. One that was taken out goes the next day", // app-object/groups.ts
  owned: "goes with its player, or at its own end when it came from a subscription", // app-object/items.ts
  owned_log: { column: "at", days: TIMES.ledger_days.most, time: "ledger_days" }, // As the lines of `ledger`.
  code_batch: "CODES_DAYS after its end", // app-object/gift-codes.ts
  code_once: "goes when it is used, or with its batch",
  code_used: "goes with its player, or with the batch",
  purchase: "at `goes`: a kind that can be bought again after 180 days, a refund after 400. Such a row stays without its player when that one is deleted, or the same purchase would count again. The others go with their player", // app-object/purchases.ts
  room: "at its `ends`", // app-object/rooms.ts
  room_seat: "goes with its player, or with its room",
  module_room: "when the room says that it is over and its last result arrived, or at its `ends`", // app-object/module-rooms.ts
  module_guest: "goes with its room. After a deletion, when the room has heard of it",
  module_day: { column: "day", days: 1 }, // What the rooms used today. It names nobody.
  stand_in: { column: "ends", days: 0 }, // `keep_days` after it was saved, or sooner with its player. The developer's own say nothing of anybody and stay.
  search: { column: "ends", days: 0 }, // Sooner with its player, or when the player stops.
  rating: "goes with its player",
  cup: "CUP_DAYS after it ended, once all are paid", // app-object/tournament.ts
  cup_player: "goes with its player, or with the tournament",
  cup_match: "goes with the tournament. A player who is deleted leaves a 0",
  crash: { column: "day", days: CRASH_DAYS.counts }, // After the last report. No player is in these three.
  crash_day: { column: "day", days: CRASH_DAYS.counts },
  crash_sample: { column: "at", days: CRASH_DAYS.sample },
  experiment: { column: "ended", days: 365 },
  experiment_day: { column: "day", days: 430 }, // Counts only. No test runs for so long that one goes before its test.
  experiment_done: { column: "ends", days: 0 }, // When the test was planned to end. Sooner with its player, or after a no.
  creation: "goes with its maker, when the maker deletes it, 90 days after it was taken down, or CREATIONS_OFF_DAYS after creations were turned off", // app-object/creations.ts
  creation_mark: "goes with its player, or with the creation",
  creation_left: "goes when its rows are gone, and holds no player",
};

/** What the docs, the reference and the guide all say after a deletion: we remember it only that long. */
export const DELETE_AT_SOURCE = `Delete the player in your own data too. After ${DELETED_DAYS} days, an import of an old export can bring them back.`;

/** In D1. */
export const D1_TABLES: Record<string, End> = {
  // Better Auth's tables. It writes a date as a text.
  user: "until they delete their account, or `quiet_login_months` after the last sign-in, 24 by default. 30 days after somebody added them, when they never signed in. Never while they own a studio", // worker/quiet-logins.ts
  last_sign_in: "goes with its user",
  account: "goes with its user",
  session: { column: "expiresAt", days: 0, iso: true },
  verification: { column: "expiresAt", days: 0, iso: true },
  oauthConsent: "until the person stops the agent, or its last token expires", // worker/jobs.ts
  oauthClient: "90 days after it registered, when no approval is left", // worker/jobs.ts
  oauthAccessToken: { column: "expiresAt", days: 0, iso: true },
  oauthRefreshToken: { column: "expiresAt", days: 0, iso: true },
  oauthClientAssertion: { column: "expiresAt", days: 0, iso: true },
  oauthClientResource: "goes with its client",
  oauthResource: "settings only",
  barred: { column: "until", days: 0 }, // Without an end while the person is frozen. worker/deletion.ts sets it a year ahead.
  member: "goes with the studio or the person",
  agent_studio: "goes with its member, or with the approval of the agent", // worker/jobs.ts
  handover: { column: "expires", days: 0 }, // 7 days after it was made, or 44 when our desk made it. Sooner when it is answered, or when one of the two leaves.
  frozen_person: "goes with its person, or when the owner of the service lifts it",
  // Ours.
  usage_day: { column: "day", days: 760 },
  spend_day: { column: "day", days: 760 }, // Sums of a studio, for the spending limits. With the studio they go to the sum of the copy.
  deleted_player: { column: "received", days: 60 },
  api_key: { column: "revoked", days: 365 },
  copy_key: { column: "revoked", days: 365 },
  play_games_client: "until an admin takes it away, or goes with its studio",
  outside_key: "until an admin takes it away, or goes with its app or studio",
  steam_app: { column: "closing", days: 1 }, // Until an admin takes it away, or goes with its studio. When scores come off Steam first, 2 days after that. The day more is for an app that could not end it itself.
  agent_key: { column: "ends", days: 365 }, // Sooner when its person leaves the studio.
  public_key: { column: "revoked", days: 365 },
  listing: "goes with its app",
  profile: "goes with its app",
  picture: "until it is replaced or taken away, or goes with its app or studio. An icon or a banner that nothing shows: 31 days", // worker/pictures.ts
  trail: { column: "time", days: 365 },
  workspace: "until its owner deletes it or their account. With an admin in it, it stays for 30 days after the account, and longer when one of them takes it or while it is played",
  app: "until its owner deletes it",
  // The owner's desk.
  ops_setting: "settings, and the license of this copy with the name of its studio, until the owner replaces or removes it. It has the addresses that the copy sends from. The address for alerts also goes with the owner's account and with a new owner",
  ending_mail: "goes with its person, or when the service goes on and everybody was told so", // worker/ending.ts
  ops_error: { column: "last", days: 90 },
  ops_error_hour: { column: "hour", days: 90, iso: true },
  ops_alert: { column: "sent", days: 90 },
  job_run: { column: "started", days: 90 },
  ops_audit: { column: "time", days: 365 },
};
