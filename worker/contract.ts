import type { z } from "zod";
import type { Call } from "./call-words";
import type { AppPart, OwnWords, Tried, TryPart, Wording, WordingState } from "./clef-words";
import type { Role } from "./gate";
import type { CopyLimits, Known, Per, Plan, Product } from "./guard-words";
import type { NEEDED, SHOTS } from "./listing-words";
import type { looksOf } from "./looks";
import type { BoardInput, FeedbackInput, BoardSettings, Gift, Shown, CounterInput, CurrencyInput, GoalInput, LadderInput, ModuleRoomKindInput, TournamentInput, LeagueInput, NameSettings, RoomKindInput, ProductInput, PushSetting, RuleInput, SegmentInput, SignInNow, StreakInput, Json, Provider, Way, TemplateInput, profile, purchaseSettings, GameVersions } from "./schemas";
import type { Texts } from "./texts";
import type { SecretKind } from "./which-key";
import type { CreationReason } from "./numbers";

/**
 * What our pages and the Worker agree on. Only types, so that the pages can import this file.
 * A time that ends in `_at` is an ISO text. Every other time is in milliseconds.
 * An error is always { error: a code of reasons.ts, message: a sentence for the person }.
 * A player's id never goes into an address: the browser and every proxy would keep it. So a search for a player is a POST.
 */

/** GET /api/me */
export type Me = { email: string; mcp: string; ops: boolean; desk?: DeskSign };
/** Only for the owner of the copy, for the number on the menu of the desk and the sign in the app. `errors`: how many causes are open. `mail`: whether email works. */
export type DeskSign = { errors: number; mail: MailNow["state"] };
/** POST /api/broken → { noted: true }, for a page that broke in the browser of somebody who is signed in. `page`: `pageOf(location.pathname)` of worker/page-names.ts. `name`: of the error, letters only. `file`: the name of our script without its folder. Never send the message of the error: it can hold what was typed. 10 in an hour for each person, then 429 slow_down. */
export type BrokenPage = { page: string; name: string; file: string; line: number; column: number };

/* ---- Spending limits: worker/guard.ts. The words and the prices are in worker/guard-words.ts, which a page may import. ---- */

/** What is full. `who`: strangers are calls that do not come from the developer's server, and they stop first. `reads`: calls of the API that only read, also from that server. They stop before its results do. `level` is whose limit it is. For a studio or an app, "copy" also stands for its part of the copy's day. */
export type Stop = { product: Product; level: "copy" | "studio" | "app"; who: "all" | "strangers" | "reads" };
/** One product at one level. Object time is in GB-seconds, and stored data in bytes. */
export type LimitLine = {
  product: Product;
  known: Known; // "about": from a sample, so the page says "about".
  per: Per; // What the limit counts: a day in UTC, the month, or what is stored now.
  used_today: number | null; // Null for stored data, and for what is not counted yet.
  used_month: number | null; // The same for the month, with today.
  used: number | null; // Of the day or the month of the limit, with today. For stored data: now.
  limit: number | null; // The number of this level. Null: it has none, and on the desk the limit is off.
  most?: number; // For an app the number of its studio, and for a studio the most that the desk allows. A higher number is refused.
  usual?: number; // On the desk: the default, for "Back to the default".
  dollars?: number; // On the desk: what this limit can cost a month above the plan.
  full: { who: Stop["who"]; level: Stop["level"] } | null;
  reaches: string | null; // At this pace the limit of the month is used up on this day, such as "2027-01-15".
};
type LimitsOf = { begins: string; ends: string; lines: LimitLine[]; rows_per_score: number | null }; // The month of the counts: its first day, and the first day of the next. `rows_per_score`: measured here, null before 100 scores.
/** GET /api/apps/:app/limits. PUT { limits: { rows_written: 50000 } } or { limits: null } for "Use the studio's limits" answers the same. A product that is left out has no number. 422 limit_too_high { product, most }. 429 too_many_limit_saves. */
export type AppLimits = LimitsOf & { own: boolean; may: May };
/** GET and PUT /api/studios/:workspace/limits, in the same way. Null is "Use the limits of the whole copy". */
export type StudioLimits = AppLimits;
/** GET /api/ops/limits. PUT takes `settings` whole and answers the same: a product that is left out goes back to its default, and null turns its limit off. */
export type OpsLimits = LimitsOf & { settings: CopyLimits; defaults: CopyLimits; mail: boolean; backups: FewerBackups }; // `mail`: false when no warning can reach the owner.
/** `fewer`: apps that lost old backups in the last 30 days because the storage was full, and the day. `none`: apps that got no new one in the last night, for the same reason. `settings.backups` says how many stay: null deletes none. `settings.quiet`: the limits of the copy about which no mail goes out. */
export type FewerBackups = { fewer: { app: string; name: string; since: string }[]; none: { app: string; name: string }[] };

/* ---- Studios. Tables, routes and fields say `workspace`. ---- */

/* POST /api/studios { name } → { id }. 429 too_many_studios. */
/** GET /api/studios/:workspace, for the owner: what a deletion takes away. `players`: at least so many, because it is the best month of each app. DELETE { name } answers { deleted: true }. */
export type StudioGoes = { apps: number; players: number; people: number; fresh: boolean };
/* What needs a sign-in of the last 10 minutes answers 403 sign_in_again when it is older: the deletion above, that of an app and of an account, and each POST of a handover. On the desk also what makes somebody the owner.
   POST /api/studios/:workspace/handover { receiver, name } → { from, until }, by the owner. DELETE …/handover → { stopped: true }, by the owner or the receiver.
   POST …/handover/accept → { accepted: true }, by the receiver. POST …/take → { taken: true }, by an admin of a studio without an owner. */
/** GET /api/studios/:workspace/sign-in, for whoever may `clear`: the client ids with which players sign in inside its games. PUT them with `was`, the ids that were read before, answers what is saved, or 409 sign_in_ids_changed. A new id needs `manage`. */
export type SignInIds = { google: string[]; apple: string[] };
/**
 * GET /api/apps/:app/player-accounts, for whoever may `clear`: what sign-in needs for this app. The settings are `sign_in` in the setup, and POST …/setup takes `sign_in: { email, contact, mail, page }`: what is left out stays, also inside `page`, and null takes a field away.
 * Any change needs `manage`. 409 privacy_link_missing, 409 no_mail, 409 sign_in_page_incomplete with `fields`, 409 sign_in_page_id. `page: null` turns the page off and forgets its settings, except the ids, which go to `delete_with` for the page that deletes accounts.
 * `ways`: "ready", "off", or what is missing in words. `mail`: whether this app can send codes. "no_yes": the owner of the copy has to allow the studio on the desk. `mails`: how many the whole copy can send to players in a month and on a busy day.
 * `addresses`: of the sign-in page and of the page that deletes an account, both null in an app without a public key, and `back`: the one that Google and Apple need as return address. Its host is the domain that Apple asks for.
 * The first two are open whatever `ways.page` says: the page then tells a player that it is closed, and the deletion still works.
 * `clients`: the ids of the studio that the page can use. A test app sends no mail, and takes `test:` and a made-up name.
 * POST …/player-accounts/preview { contact, page, screen } → { html }: the page itself with these settings, without its script. `screen`: "first", "email" or "name". It saves nothing.
 */
export type PlayerAccounts = { ways: Record<Provider | "page", string>; mail: "ready" | "no_sender" | "no_yes"; mails: { a_month: number; a_day: number }; clients: SignInIds; addresses: { page: string | null; delete: string | null; back: string } };
/** What that GET answers. `play_games`: the client ids at Google Play Games, each with a secret that no answer has.
 * PUT /api/studios/:workspace/play-games { client_id, secret } adds one or gives it a new secret, and DELETE { client_id } takes it away. Both answer { play_games }. 422 too_many_play_games.
 * `steam`: the App IDs at Steam, each with a publisher key that no answer has. PUT /api/studios/:workspace/steam { app_id, key } asks Steam once and then adds one or replaces its key. It needs `manage`.
 * 409 steam_refused, 503 steam_unavailable, 429 too_many_steam_tries, 422 too_many_steam_apps: then nothing is saved. DELETE { app_id, take_off } takes it away, for whoever may `clear`. Both answer { steam }. `take_off` as in SteamSync. */
export type SignInWays = SignInIds & { play_games: string[]; steam: number[] };
/**
 * GET /api/studios/:workspace/outside-keys → { keys: OutsideKeyInfo[] }, for whoever may `clear`: the keys at Apple and Google, for push and for purchases. No answer has a key.
 * POST adds one and answers { id }. It needs `manage`. { kind: "apns", key_id, team, bundles, key }: `key` is the text of the .p8 file. { kind: "fcm", file } and { kind: "google_purchases", app, package, file }:
 * `file` is the text of the service account's JSON file. { kind: "web_push", app }: we make the pair. 422 bad_outside_key, 409 too_many_outside_keys, 404 no_app: then nothing is saved. DELETE { id } takes one away, for `clear`, and answers { keys }.
 */
export type OutsideKind = "apns" | "fcm" | "web_push" | "google_purchases";
/** What is no secret. `apns`: `key_id`, `team` and `bundles`. `fcm`: `project` and `email`. `web_push`: `public_key`. `google_purchases`: `package` and `email`. The email is that of the service account. */
export type OutsideIds = { key_id?: string; team?: string; bundles?: string[]; project?: string; email?: string; package?: string; public_key?: string };
/** `app`: the one app that uses it, or null for all apps of the studio. `wrong`: why Apple or Google refused it last, until it works again. */
export type OutsideKeyInfo = { id: string; kind: OutsideKind; app: string | null; ids: OutsideIds; wrong: string | null; created: number };
/** GET /api/studios/:workspace/steam, for whoever may `clear`: which of its apps sends scores to which Steam app, so that the page asks about them before a key or the studio goes. Also one whose scores come off now. */
export type SteamUses = { uses: { app_id: number; app: string }[] };
/**
 * GET /api/apps/:app/steam, for everybody in the studio: whether the scores of this app go to Steam. Counts only, and no answer has a SteamID.
 * `app_id`: the App ID that the app is connected with, or null. `choices`: the App IDs of the studio that this app can take, so not those of another app. A test app has none.
 * `state`: "paused" says that nothing is sent now, and `why` has the reason: "steam_refused" (the key) or "steam_slow" (too many calls). `until`: when we ask Steam again. A new key has it asked at once.
 * "leaving": the scores come off Steam first, and then the app is disconnected, at the latest at `until`. No score goes there any more.
 * `linked`: players who said yes. `waiting`: of those, how many have something to send. `failed`: how many we gave up on, until something of theirs changes. `too_large`: scores that Steam cannot hold, so they are not sent.
 * `removing`: scores that we ask Steam to remove. `not_removed`: scores that Steam did not remove within 2 days, since the app was connected. The owners get one mail about them, at most once a day.
 * PUT { app_id } connects it, for `manage`: 409 steam_live_only, 404 unknown_steam_app, 409 steam_app_taken, 409 steam_connected with another one, 409 steam_leaving, 409 not_for_children. The same again changes nothing.
 * DELETE disconnects it, for `clear`. The page asks "Take our scores off Steam first?" With { take_off: true } the state is "leaving" until that is done. Without it, or without a body, every SteamID is deleted at once and the scores stay on Steam. That also ends a goodbye that runs.
 * It works in a closed app and over every limit. During a restore, with `take_off`: 503 closed_for_now, here and in the three calls below. Both answer as the GET does.
 * The same `take_off` goes with DELETE /api/studios/:workspace/steam, DELETE /api/apps/:app and DELETE /api/studios/:workspace. The app or the studio is closed at once, and its data goes when the scores are off, after 2 days at the latest.
 * POST …/steam/again, for `manage`, sends everything once more: { sending: true }. 409 steam_not_connected, 409 steam_leaving.
 * What a board or a goal sends is `steam` in the setup: the id of a leaderboard on a board, a list of API names on a goal, null for nothing. A change of it needs `manage`.
 */
export type SteamSync = {
  app_id: number | null; choices: number[]; state: "off" | "on" | "paused" | "leaving"; why: "steam_refused" | "steam_slow" | null; until: string | null;
  linked: number; waiting: number; failed: number; too_large: number; removing: number; not_removed: number; calls_today: number;
};
/** GET /api/apps/:app/steam/leaderboards, for `manage`: asks Steam each time. 409 steam_not_connected, 409 steam_refused, 503 steam_unavailable. Steam's names are as the developer typed them there. */
export type SteamLeaderboards = { leaderboards: { id: number; name: string }[] };
/**
 * GET /api/agents/:client: who asks to come in, and the studios of the person. `refused` on a studio: why the agent cannot go into that one.
 * `refused` beside them: why it can go into none. The yes is POST /auth/oauth2/consent with `studio`, the id of the one that the person picked.
 */
export type AgentAsks = { name: string | null; email: string; studios: (WorkspaceLine & { refused: string | null })[]; refused: string | null };
/**
 * GET /api/people/:workspace/agents: the agents that reach this studio. Whoever may `clear` sees all of them, everybody else their own.
 * An agent key that works is one of them: `client` is its first 12 characters, `name` is from its person, `seen` is its last call, and `ends` is there.
 * POST { name, write, days, prefix, hash } makes one for the person → { client }. It needs a sign-in of the last 10 minutes, or it answers 403 sign_in_again.
 * `user` and `email` are of the person who let it in, and `name` is what it calls itself. DELETE /api/people/:workspace/agents/:user/:client → { stopped: true }, or 404 no_agent.
 */
export type StudioAgents = { agents: StudioAgent[] };
export type StudioAgent = AgentLine & { user: string; email: string; you: boolean };
/**
 * GET /api/people/:workspace/changes?app=&before=: who changed what in the last 12 months, newest first, for whoever may `clear`. `before` is the `next` of the page before.
 * `who`: the address of a person who is in the studio now, or the name of the secret key. `agent`: what the agent calls itself, or the name of its agent key. Each is null when it is gone, but of an agent key that is gone the first characters stay.
 * `what`: the kind of change, and `on` what it was about: src/changes.tsx has the words. `apps`: all of the studio, for the filter.
 */
export type Changes = { lines: ChangeLine[]; apps: { id: string; name: string }[]; next: string | null };
export type ChangeLine = { id: number; time: number; app: { id: string; name: string | null } | null; by: "person" | "agent" | "key" | "scoreroost"; who: string | null; you: boolean; agent: string | null; what: string; on: string | null };
type AgentLine = { client: string; name: string | null; write: boolean; manage: boolean; since: string; seen: string | null; ends?: number };
/** GET /api/agents: the person's own, in every studio. `studio` is the name of the one that it reaches, or null. DELETE /api/agents/:client stops one, and DELETE /api/agents all of them. */
export type MyAgents = { agents: (AgentLine & { studio: string | null })[] };

/*
 * Logos. `logo` of a studio or an app is null (the page draws one from the id), 'own:<n>' (one of our drawings, 0 to 11) or the address of a picture, /picture/<id>.
 * POST /api/studios/:workspace/logo and POST /api/apps/:app/logo: the body is the picture itself (PNG, JPEG or WebP, 256 by 256, 200 KB at most) or { own } → { logo }.
 * DELETE on both → { logo: null }. A test app shows the logo of its live app.
 */

/* ---- The apps: /api/apps ---- */

/** GET /api/apps. POST { name, workspace } makes one and answers { id }. */
export type Apps = { apps: AppLine[]; workspaces: WorkspaceLine[]; last_day?: string }; // `workspaces` is empty for somebody without a studio. `last_day`: when the service ends, such as "2027-03-31" in UTC.
/**
 * A studio that the person is in, the ones that they own first. `state` is one of gate.ts, with `state_until` for its end. A closing one without that date waits for our desk.
 * `most`: how many live apps it may have. `room`: how many more fit now.
 * `viewer_messages`: whether its viewers read what players write to the developer, no by default. PUT /api/studios/:workspace/viewers { messages } → { messages }: `manage` turns it on, `clear` turns it off.
 * `owned`: false when its owner deleted the account. Then an admin can take it. `offer`: an open one to change the owner.
 */
export type WorkspaceLine = { id: string; name: string; logo: string | null; role: Role; state: string; state_until: number | null; frozen: boolean; may: May; most: number; room: number; owned: boolean; viewer_messages: boolean; offer: Offer | null };
/**
 * An open offer to make somebody else the owner. Only the owner and that admin see it. The role in the line says which of the two reads it.
 * `desk`: we made it, because the owner does not answer. The receiver can say yes between `from` and `until`. The owner can stop it at any time.
 */
export type Offer = { desk: boolean; receiver: string; from: number; until: number };
/** `clear`: what only takes away or gives out, such as an export, a deleted player, a stopped key or a removed person. `messages`: read what players wrote to the developer. Both stay while a studio closes. */
export type May = { boards: boolean; manage: boolean; clear: boolean; messages: boolean; own: boolean };
/** `used`: how much of its fullest own limit is gone today, in percent, for the numbers of the app and of its studio. 100 when it is full. Null when only the limits of the whole copy count, which a studio does not see. */
/** `test`: a test app of the live app `test_of`, whose clock is `ahead` of ours by so many milliseconds. */
export type AppLine = { test?: true; test_of?: string; ahead?: number; id: string; name: string; logo: string | null; workspace: string; status: "live" | "suspended" | "restoring"; boards: number; keys: number; events: number; used: number | null; players: number; refused: number; last_event_at: string | null; rewards?: true };

/** GET /api/apps/:app. PATCH { name } answers { id, name }. DELETE { name } answers { deleted: true }. */
export type AppInfo = {
  id: string;
  name: string;
  logo: string | null;
  banner: string | null; // The path of the picture. A test app has that of its live app.
  workspace: { id: string; name: string };
  may: May; // What this person may do in this app.
  status: "live" | "suspended" | "restoring";
  created: number;
  /** What is full now, for the calls of the developer's server. A `level` of "copy" is no number of this studio: the whole copy has no room left for it. Nothing when all goes on. */
  full?: { product: Product; level: Stop["level"] };
  boards: BoardLine[];
  keys: KeyLine[];
  today: { events: number; used: number | null; players: number; refused: Record<string, number>; last_line: number }; // `last_line`: the `id` of the newest EventLine when this was read, and -1 without one. A line with a higher one is not in these numbers yet.
  month_players: number;
  days: DayLine[]; // The last 30, oldest first. A day without an event is left out.
  last_event_at: string | null;
  hooks?: Pick<WebhookLine, "off" | "failing_since">[]; // Only when the app has a webhook.
  reported?: number; // How many player names visitors reported and nobody answered. Only above 0.
  feedback?: number; // How many messages of players the developer has not finished. Only above 0.
  sells?: true; // It has products, or takes purchases.
  crashes?: number; // How many crashes are open. Only above 0, and only while reports are on.
  ended_tests?: { experiment: string; title: string }[]; // A/B tests that came to their end in the last 7 days.
  creations?: number; // How many creations of players wait for a person, are held or were reported. Only above 0.
  /** On a test app: the live app that it copies, and how far its clock is ahead of ours in milliseconds. */
  test_of?: { id: string; name: string };
  ahead?: number;
  for_children: boolean | null; // What the profile says, and null until somebody answered. A test app goes by its live app.
  test_app?: string; // On a live app: the id of its test app.
};
/** POST /api/apps/:app/test { test: true } → { id } of the test app. POST …/clock { forward_minutes } → { now, ahead_minutes }. POST …/clock/reset { reset: true } answers the same. */
export type DayLine = { day: string; events: number; players: number; refused: number };

/** GET /api/apps/:app/boards → { boards }. POST { boards, check } answers Saved, or 409 board_in_use with `fields`. */
export type BoardLine = { key: string; title: string; locked: boolean; reads: string } & BoardSettings;
export type { BoardInput };
export type Saved = { saved: boolean; needs?: FeatureNeed[]; for_children?: string; boards: { key: string; result: "created" | "changed" | "same"; reads: string }[] };

/** GET /api/apps/:app/boards/:board/top?period=&segment=&from= . POST …/find { player, period?, segment? } answers Found. GET …/buckets?period=&segment= answers Buckets. */
// GET …/boards/:board/csv?period=&segment= → the whole list as a file, for who may take data out: worker/csv.ts.
export type Top = { board: string; shown: Shown; unchecked?: true; period: string[]; creation?: string; creation_version?: number; since?: string; of: number; list: PlaceLine[]; next: string | null }; // `unchecked`: the game sends these scores itself. `since`: only on a board for the last 24 hours or 7 days. No score on the list is from before. `creation`: on a board with a list for each creation, where `period` is empty and the address needs `creation=<code>`.
export type Found = { board: string; shown: Shown; unchecked?: true; period: string[]; creation?: string; creation_version?: number; since?: string; of: number; place: number | null; better: number | null; list: PlaceLine[] };
export type PlaceLine = { place: number; player: string; handle: string; name?: string; tag?: number; label: string; score: number; tiebreak: number; period: string | null; hidden?: "public" | "everyone" }; // `name` and `tag`: only for a player with a name. `label`: the text to show.
/**
 * GET /api/apps/:app/boards/:board/unusual → Unusual, for who may read. Only while the board's setting `unusual` is a number, else the list is empty. The one that is furthest out comes first, 100 at most.
 * A line goes when a person says that it is fine, when the entry is removed, when the player is hidden from everyone, or after 30 days.
 * POST …/unusual/fine { player, period } → { fine }, for who may `manage`. `period` as in the line, null on a board for all time. `fine: false`: there was no such mark any more.
 * To remove the score: POST …/players/remove-entry { player, board, period, creation?, creation_version? }. To hide the player: POST …/players/hidden { player, from }. `public` keeps the line here, with `hidden`.
 * It is a sign for a person, never a proof. Never show it to a player.
 */
export type Unusual = { board: string; list: UnusualLine[] };
/** `times`: how many times further than usual the score lies, with one decimal. `at`: when it was marked. `score` is in the form that the developer sent. `place` counts everyone, also below `list_from`. `hidden_by_you`: what the developer set, while `hidden` can also be the player's own wish. */
export type UnusualLine = Pick<PlaceLine, "player" | "handle" | "name" | "tag" | "label" | "place" | "score" | "period" | "hidden"> & { hidden_by_you?: "public"; times: number; at: string };
/**
 * GET /api/apps/:app/boards/:board/waiting → Waiting: the scores of a board with `proof` that wait for a yes, for who may read. The oldest first, 100 at most, and `of` how many there are. Also after `proof` went off.
 * POST /api/apps/:app/waiting { id, ok } → { board, period, result }, for who may `manage`. `result`: "counted", "kept" (the player has a better one), or "refused" (after a no, or with `reason` `total_too_large`). 404 `no_proof` when it was answered before or ended.
 * The proof is never in it. Only the developer's server reads it.
 */
export type Waiting = { board: string; of: number; list: WaitingLine[] };
/** `at`: when it was sent, and it counts with that time. `ends`: then it goes, and never counts. `bytes`: how large the proof is. `score` is in the form that the game sent. */
export type WaitingLine = Pick<PlaceLine, "player" | "handle" | "name" | "tag" | "label" | "score" | "period"> & { id: string; bytes: number; at: string; ends: string };
export type Buckets = { board: string; shown: Shown; unchecked?: true; period: string[]; since?: string; buckets: { score: number; count: number }[] };

/**
 * GET /api/apps/:app/boards/:board/teams?period&from → TeamTop. GET /api/apps/:app/teams?from → TeamList. POST …/teams/find { team } → TeamInfo, or 404 no_team.
 * POST …/teams/name { team, decision, name? } → NameDecided, as for a player.
 */
export type TeamLine = { place: number; team: string; handle: string; name?: string; tag?: number; label: string; members: number; score: number; period: string | null };
export type TeamTop = { board: string; shown: Shown; unchecked?: true; period: string[]; of: number; list: TeamLine[]; next: string | null };
export type TeamRole = "leader" | "member";
export type TeamList = { teams: { team: string; handle: string; name?: string; tag?: number; label: string; members: number; created_at: string }[]; next: string | null };
export type TeamInfo = TeamList["teams"][number] & { no_name?: true; name_reported?: true; at_home?: true; waiting_name?: string; refused_names?: RefusedName[]; players: { player: string; handle: string; name?: string; tag?: number; label: string; role: TeamRole; joined_at: string; hidden?: "public" | "everyone" }[] };

/** A name that the developer or the AI check refused, and until when the player or the team cannot have it again. */
export type RefusedName = { name: string; until: string };
/**
 * GET /api/apps/:app/players?from → PlayerList: everybody, who came last first, also a player without an event. `counts` is on the first page only: `total` stops at 10,000, and `new_today` counts those we first heard of today, also by a name alone, by the app's clock in UTC.
 * GET /api/apps/:app/players?played=today&from → PlayerList without `counts`: who played today, by the app's clock in UTC. A page can be short or empty while `next` is set. `day` is on the first page only: the day counted `players` of them, and null on a test app, whose clock is not that of the counts. When the last page is read and the list is shorter, the others were deleted or became one with another player since.
 * GET …/segments/:segment/players?from → PlayerList without `counts`: who is in the player segment now, for whoever may `clear`. A page can be short or empty while `next` is set. POST …/segments/:segment/find { player } or { name } → PlayersFound with who of them is in it, also none. 404 unknown_segment.
 * POST …/players/find { name } → PlayersFound: whose name begins so, in any spelling, and first who has exactly this one. 50 at most, also none. With its number, such as Ann#7310, one at most.
 * With `source=`, such as `ios` or `windows/steam`, the list of everybody and that of a segment have only who played there, and `counts` counts those. `sources`: every source that a player of the app has, for the filter, on the first page of both only. Not together with `played`.
 * With `signed_in=`, `yes`, `no` or a way such as `play_games`, both lists have only those. It goes together with `source`, and not with `played`. A page can then be short or empty while `next` is set. `counts` never goes by it: `signed_in` and `not_signed_in` are the two parts of `total`. `ways`: with what the newest 10,000 players of the app sign in, for the filter, on the first page only.
 * `signs_in_with`: a sign-in of ours, and what the developer's server said (`signed_in_with`). Without it the player did not sign in, as far as we know. `old_id`: nobody has the id that was searched, but this one player had it before they signed in.
 */
export type PlayerLine = Pick<PlayerInfo, "player" | "handle" | "name" | "tag" | "label" | "first_event_at" | "last_day" | "guest" | "made_by_game" | "signed_in" | "sources"> & { signs_in_with?: Way[] };
export type PlayerList = { counts?: { total: number; new_today: number; signed_in: number; not_signed_in: number }; day?: { day: string; players: number | null }; sources?: Source[]; ways?: Way[]; players: PlayerLine[]; next: string | null };
export type PlayersFound = { players: PlayerLine[]; more: boolean; old_id?: true };

/** Where somebody plays: a platform, and the store when one was named. `source` has both, such as `ios` or `windows/steam`. */
export type Source = { source: string; platform: string; store: string | null };
/** `first_day` and `last_day`: of their first and last event that named it. While only a look or a name did, `last_day` is null and `first_day` the day of that. */
export type PlayerSource = Source & { first_day: string; last_day: string | null };

/** POST /api/apps/:app/players/find { player } → PlayerInfo, or 404 no_player. For the beginning of an id that nobody has as a whole, PlayersFound. The same with /copy gives the whole copy as a file. */
export type PlayerInfo = {
  player: string;
  handle: string;
  name?: string;
  tag?: number; // The number of the name. Together they are unique in an app.
  label: string; // The text to show: the name, the name with its number, or the words for a player without one.
  no_name?: true; // The developer stopped names for this player.
  waiting_name?: string; // A name that is not public yet.
  name_reported?: true; // It is in ReportedNames, and nobody has answered. Only on our page.
  at_home?: true; // As there.
  refused_names?: RefusedName[]; // The newest first. The player cannot take one of them again before its day.
  only_names?: string[]; // The names that the developer keeps for this player. No other player and no team can take one.
  shares_name?: PlayersFound; // Who else has the same name now. Only on our page.
  name_chosen_at?: string; // When the player last changed the name themself.
  names_today?: number; // How many names the player set today, of 20.
  can_change_name?: boolean; // Now, by the player or with `by_player`. Only while names are on.
  next_name_change_at?: string | null;
  no_feedback?: true; // The developer stopped messages of this player.
  no_creations?: true; // The same for what they publish.
  feedback?: FeedbackMessage[]; // What they wrote to the developer, newest first. Only on our page, and only for who may `messages`.
  saves?: { slot: string; version: number; saved_at: string; bytes: number }[]; // Their game saves. What is in one is only in the copy of the player's data.
  friends?: { friends: number; following: number; followers: number; blocked: number }; // How many of each. Who they are is only in the copy of the player's data. Not there when all are 0.
  no_segments?: true; // They said no to player segments and A/B tests, so they are in none.
  restricted_since?: string | null; // The developer only keeps them since then: nothing new about them is taken.
  segments?: string[]; // The titles of the player segments that they are in now.
  sources?: PlayerSource[]; // Where they play, the last one first. Not there when nothing named a platform.
  said_sign_ins?: { signed_in_with: Way; since: string }[]; // How they signed in, as the developer's server said it, the oldest first. No sign-in of ours, and it opens nothing.
  without_sign_in_until?: string; // They played without a sign-in until then.
  first_event_at: string;
  last_day: string | null;
  guest?: true;
  hidden?: "public" | "everyone"; // The developer hid them from public lists, or from everyone but themself.
  hidden_by_player?: true; // They hid themself from public lists. The developer cannot undo it.
  studio?: true; // They said yes to the other games of the studio.
  made_by_game?: true; // A guest that the game made itself, without a server.
  team?: { team: string; handle: string; name?: string; tag?: number; label: string; role: TeamRole };
  signed_in?: true; // They signed in inside the game, with Google, Apple, Game Center, Play Games, Steam or a code by email.
  signed_in_with?: Provider; // The one of their first sign-in. Not there for a player with an id of the developer, or a guest who got a sign-in later.
  sign_ins?: { id: string; provider: Provider; added_at: string; used_at?: string }[]; // Oldest first. Only for who has or had more than one, and then it says it all: `signed_in_with` can be gone from it. No page can join or remove one, because nobody at a studio can prove whose it is.
  entries: { board: string; title: string; period: string | null; creation?: string; creation_version?: number; segment: string | null; score: number; tiebreak: number; place: number | null; of: number; occurred_at: string; shown?: Shown; unchecked?: true }[]; // `shown` and `unchecked` only on /v1.
};
/** POST …/players/delete { player } → { deleted, studio?, sign_ins? }. `studio`: they had said yes to the other games too. `sign_ins`: the ids of their joined sign-ins, told only now. In the other games the same person can be a player under each. POST …/players/remove-entry { player, board, period, creation?, creation_version? } → { removed }. */

/**
 * POST …/players/progress { player } → PlayerProgress. Days are those of UTC.
 * POST …/players/league { player, league } → LeagueGroup.
 * POST …/players/hidden { player, from } → { hidden, hidden_by_player? }: what holds after it. A player who hid themself stays hidden from the public. POST …/players/restricted { player, on } → { restricted }, for who may `clear`. POST …/players/end-secrets { player } → { ended }, for who may `clear`: every secret of the player in a game stops. `ended` is false for a player who never had one. POST …/players/move-code { player, kind } → { code, expires_at }, shown once.
 */
/** How a thing looks. `icon` and `banner` are full addresses of ours: worker/looks.ts. */
export type Shows = ReturnType<typeof looksOf>;
export type PlayerProgress = {
  streaks: (Shows & { streak: string; title: string; unchecked?: true; every: "day" | "week"; run: number; best: number; freezes: number; last: string | null; state: "done_today" | "open" | "broken"; day_starts?: number })[]; // `day_starts`: minutes after midnight, only above 0.
  currencies: (Shows & { currency: string; title: string; balance: number; level: number | null; next_at: number | null; lines: { number: number; amount: number; why: string; at: string }[] })[];
  // `unchecked`: the game can send its actions itself, so it can be faked. `drawn` only on a quest of the daily draw: whether it is on today. The next draw is at `next_draw_at`.
  goals: (Shows & { goal: string; title: string; unchecked?: true; drawn?: boolean; next_draw_at?: string; rare: number; starts: string | null; ends: string | null; resets: GoalInput["resets"]; for: GoalInput["for"]; steps: { on: string; count: number; of: number }[]; level: number; levels: number; done: boolean; done_at: string | null; secret: boolean; shared?: true })[]; // `rare`: how many players have this level, or the first one. `shared`: one for everyone.
  counters?: (Shows & { counter: string; title: string; value: number; least: number; most: number; next_at: string | null; shared?: true })[]; // Only with a counter that is on. `shared`: one for everyone.
  leagues?: (Shows & { league: string; title: string; week: string; tier: number; name: string; place: number | null; of: number; ends_at: string; goes_up: number; goes_down: number })[]; // Only with a league that is on.
};

/**
 * POST …/players/points { player, key, currency, amount, to_zero?, reason } → as POST /v1/players/:id/points.
 * POST …/players/counters { player, key, counter, add } → as POST /v1/players/:id/counters.
 * `key` is new for each change, and the same one again counts once.
 * POST …/players/streaks { player, key, streak, freezes | run } → StreakChanged. Days are those of UTC.
 * POST …/players/give-goal { player, key, goal, level? } → GoalGiven.
 * POST …/players/remove-goal { player, goal } → { removed }.
 * POST …/players/history { player, currency?, limit?, from? } → PointsHistory, newest first. `next` is the `from` of the page after.
 * GET /api/apps/:app/boards/:board/periods?limit=&from= → Periods, the newest first, each by its first day.
 */
export type StreakChanged = { duplicate: true } | { duplicate: false; streak: string; run: number; best: number; freezes: number };
export type GoalGiven = { duplicate: true } | { duplicate: false; goal: string; level: number; given: boolean }; // `level`: what the player has now. `given`: false when they had it already.
export type PointsHistory = { player: string; lines: { currency: string; amount: number; reason: string; at: string }[]; next: string | null };
export type Periods = { board: string; periods: { period: string; of: number }[]; next: string | null };

/** GET /v1/public/:key/platforms: shares of the opens of the last days, in whole percent. Null when there are too few. */
type Share = { platform: string; percent: number };
export type Platforms = { days: number; everywhere: Share[] | null; country: string | null; in_country: Share[] | null };
export type Opens<Of extends "country" | "platform"> = Record<Of, string> & { opens: number };
/**
 * GET /api/apps/:app/stats/csv?days= , 1 to 760 → a file with how often each action was done on each day, for every member: worker/csv.ts.
 * GET /api/apps/:app/stats?days= → Stats, and GET /v1/stats answers the same. Counts only, by UTC. Null is a number that was not counted.
 * `days`: oldest first, today last. `active.week_before` and `month_before` go up to the same day of the week and the month.
 * `span`: the days of `days` together. `returning` counts a player once for each day. `before`: the same for as many days before them.
 * `new_from`: the first day with a count of new players, when a day before it has none. `opens_from`: the day of the first open that we have.
 * `country`: an ISO code or "unknown". `other_countries`: the opens of all countries that are too small for a line.
 * `actions`: what your events said that players did, the most frequent first, 30 at most. `times`: how often it was sent. `by_day`: the same for each of `days`.
 * `other_actions`: how often all others were sent. `actions_from`: the first day with these counts, when a day of the span has none.
 * `goals`: each goal of one player that is on. `stopped`: started, not finished, and no event for 14 days. `steps`: how many reached each step or level.
 * Null for a goal of several steps that starts again. `goals` and `weeks` can be an hour old.
 * `sources`: each source with a player or an open in `days`, side by side, the one with the most active days first. A player on two of them is in both. An event that names no platform is in none, and an open that names none counts as `other`.
 * With `source=` the answer is a SourceStats: the same numbers of that source alone. A player is `new` there when their first event ever came from it. On the day of that event they are `returning` nowhere, so `new` and `returning` can be fewer than `active`.
 * `weeks` then has those whose first event on that source was in the week, and whether they had an event there later. What we don't show by source isn't in it.
 * `weeks`: the last 8, the newest first, each from its Monday. `after_7` and `after_30`: how many of `joined` had an event that many days or more after their first. Null: not yet.
 */
export type Stats = {
  days: { day: string; active: number; new: number | null; returning: number | null; opens: number | null; visitors: number | null }[];
  visitors_month: number | null; // Browsers that said yes and came for the first time this month. Null before the first one. The days cannot be added up.
  active: { today: number; yesterday: number; week: number | null; week_before: number | null; month: number; month_before: number };
  span: Totals;
  before: Totals;
  new_from: string | null;
  opens_from: string | null;
  countries: Opens<"country">[];
  other_countries: number;
  platforms: Opens<"platform">[]; // All stores of a platform together.
  sources: SourceLine[];
  actions: { action: string; times: number; amount: number; by_day: (number | null)[] }[];
  other_actions: number;
  actions_from: string | null;
  goals: { goal: string; title: string; unchecked?: true; daily_draw?: true; started: number; finished: number; stopped: number; steps: { on: string; count: number; players: number }[] | null }[];
  weeks: { week: string; joined: number; after_7: number | null; after_30: number | null }[];
};
type Totals = { new: number | null; returning: number | null; opens: number | null };
/** `new`, `returning` and `opens`: in the days that were asked for. `opens` is null while no open was ever counted. */
export type SourceLine = Source & { active: { today: number; week: number; month: number }; new: number; returning: number; opens: number | null };
export type SourceStats = Omit<Stats, "days" | "visitors_month" | "countries" | "other_countries" | "platforms" | "goals"> & { source: string; days: Omit<Stats["days"][number], "visitors">[] };

/** A league as one player sees it now: their line of the progress, and their group. */
export type LeagueGroup = NonNullable<PlayerProgress["leagues"]>[number] & { list: { place: number; player: string; handle: string; name?: string; tag?: number; label: string; score: number }[] };

/**
 * GET /api/apps/:app/players/reported → ReportedNames: 50 at most, and how many there are in all.
 * GET …/players/refused → RefusedNames: the names of players and teams that a person or the AI check refused, the newest first, 50 at most.
 * POST …/players/name { player, decision, name? } → NameDecided. `name` is the text that the person read, and `keep` and `refuse` need it. 409 name_changed: it is another one by now.
 * `keep`: a report of the name counts no more. `refuse`: this name goes for 30 days, and the player can choose another one at once. `stop`: the player has no name. `allow`: they may again. With a `name` from `refused_names` it takes that refusal back.
 * POST …/players/remove-made { from, to, check } → RemovedMade: the guests that the game made from `from` to `to`, by the app's clock.
 * With `check` they are counted. Else one part of them goes, and the page sends the same again while `more` is true.
 */
export type ReportedNames = { of: number; list: { player: string; name: string; tag: number; label: string; at_home?: true }[]; teams?: { team: string; name: string; tag: number; label: string; at_home?: true }[] };
export type RefusedNames = { list: ({ player?: string; team?: string } & RefusedName)[]; more: boolean };
/** POST …/players/keep-name { player, name, on } → { on }: nobody else can take this name from then on, whatever the settings say, or everybody can again. To keep one it has to be the player's name now: 409 name_changed. */
export type NameKept = { on: boolean };
export type NameDecided = { name: string | null; stopped: boolean };
export type RemovedMade = { count: number } | { removed: number; more: boolean };

/**
 * The AI check of names. `checks: { names }` in the setup turns it on and off, which needs the right to manage. 409 no_ai_checks: this copy has no model.
 * GET /api/apps/:app/names/check → NameChecks. `ready`: whether the switch can go on here. `waiting`: names of players and teams that are not public yet.
 * POST …/names/check {} → NameChecks, for who may `manage`: looks at the names that are here, some at a time and inside the spending limits. `running` until it is through, and `left` is how many are still to go.
 * 409 names_off, name_check_off. Pressed again it starts over. In PlayerInfo and TeamInfo, `waiting_name` is a name that waits. A refused one is in `refused_names`, and `allow` of NameDecided puts it in place.
 * One that the check is not sure about shows, and is in ReportedNames like one that a visitor reported. With `at_home` there, say: "It may be an ordinary word where the player lives." No page hears which country that is.
 * The switch `checks: { country }` in the setup works only while `checks.names` is on. Say so beside it, and that nobody has measured it yet.
 * `checks: { unseen }`, off by default, also works only while `checks.names` is on: a name shows when the model can't answer, and is looked at later. Without it the name waits, for up to REFUSED_NAME_DAYS days. Ask before it goes on. A copy without a model can still save it.
 */
export type NameChecks = { on: boolean; ready: boolean; running: boolean; waiting: number; left: number };

/**
 * The wording of the AI checks. `check_config` of Rewards has each part with the words that count, the fields that are not ours (`changed`), ours beside them, and `times`: about how many times as much as with ours one question costs.
 * POST …/setup takes `check_config: { names?, messages?, texts?, pictures? }`, for who may `manage`. A part that is sent replaces that part whole, so send every field that is not ours. A field that is left out is ours, `null` brings back ours for the part, and a part that is left out stays.
 * The limits are WORDING in worker/numbers.ts. `question` and `orders` are questions, the other texts say what an answer means, and `unsure_from` is never above `refuse_from`. The answer has a line for each part that was sent, with `key`.
 * POST /api/apps/:app/checks/try WordingTry → WordingTried, for who may `manage`, on a live app, also while the check is off. It stores nothing. `words` is a part as the setup takes it, and null or left out is ours. Pictures have no try.
 * For `names` a try can have `country`, one of COUNTRIES in worker/countries.ts, whose names are `countryName`. Then `at_home: true` beside `unsure` says that the name is bad for the world and ordinary there. It works also while the switch is off.
 * `kind` is the field that decided, or null for `ok`. A message is `marked` or `ok`. When the wording is ours, both are the same answer and the model is asked once. A test app gives fixed answers for `test_refuse` and `test-unsure`.
 * 409 no_ai_checks, not_for_children. 422 wording_unanswered. 429 checks_used_up { retry_after } in seconds, slow_down. 503 check_unavailable { retry_after }.
 * On the desk, `upload_wording` of OpsSettings is the same for uploads. PATCH /settings { upload_wording: { …fields } or null }.
 */
export type CheckConfig = { [Part in AppPart]: WordingState<Part> };
export type { AppPart, OwnWords, Tried, TryPart, Wording, WordingState };
export type WordingTry = { [Part in TryPart]: { part: Part; words?: Partial<Wording[Part]> | null; text: string } & (Part extends "names" ? { country?: string | null } : object) }[TryPart];
export type WordingTried = { yours: Tried; ours: Tried };

/**
 * What players wrote to the developer. The text is plain text, never HTML and never Markdown, and a player can write anything in it.
 * GET /api/apps/:app/feedback?state=new|done|all&kind=&marked=hide&from= → FeedbackList, for who may `messages`, else 403 not_allowed, 50 at a time and newest first. `state` left out is `new`. `from` is the `next` of the page before.
 * `marked: true` on a message: the AI check takes it for rude or spam. `marked=hide` leaves those out. The switch is `checks: { feedback }` in the setup, for who may `manage`, and 409 no_ai_checks when this copy has no model. Turned off, the marks go.
 * The third switch, `checks: { calls }`, opens POST /v1/check for the developer's server. It has no page of its own.
 * POST …/feedback/done { id, done } → FeedbackDone, or 404 no_feedback. For who may `boards`.
 * POST …/feedback/delete { id } | { all: true } | { empty_guests: true } → { removed }, how many went. For who may `clear`.
 * POST …/players/feedback { player, stop } → { stopped }, or 404 no_player. For who may `manage`. It stops new messages, and leaves those that are there.
 */
export type FeedbackKind = FeedbackInput["kind"];
export type FeedbackMessage = { id: string; kind: FeedbackKind; text: string; version: string | null; marked?: true; sent_at: string; answered_at?: string; done_at: string | null; ends_at: string };
export type FeedbackLine = FeedbackMessage & { player: string; handle: string; stopped?: true };
/** `of`: how many in this state and of this kind, without the marked ones when they are hidden. `marked`: how many of them the AI check marked, whether they are hidden or not. `empty_guests`: how many, in all, are from guests that the game made and that have nothing else. */
export type FeedbackList = { of: number; marked: number; empty_guests: number; list: FeedbackLine[]; next: string | null };
export type FeedbackDone = Pick<FeedbackMessage, "done_at" | "ends_at">;

/**
 * GET /api/apps/:app/setup → Rewards. POST { boards?, streaks?, currencies?, goals?, counters?, rules?, leagues?, config?, guest_days?, daily_draw_size?, quiet_days?, feedback_days?, ledger_days?, log_days?, names?, checks?, check_config?, show_platforms?, feedback?, friends?, online?, saves?, teams?, studio_from?, check, replay? }
 * answers SavedRewards, or 409 setup_in_use with `fields`. `guest_days`, a change of the four other times, `studio_from`, a rule that names another app, a change of `names`, `checks` or `check_config` and a change
 * of the `unchecked` of a board, a streak or an achievement, or of anything that has it, need the right to manage the app. `replay`, only with `check`, adds what the last events would count, as Replayed.
 * `config`: [{ key, value, note?, for? }]. `value: null` removes one, a `note` or a `for` that is left out stays, and `null` removes it. Any real change needs the right to manage. Too much is 422 config_too_large.
 * POST …/simulate { days, players } → Simulated, on a test app.
 * POST …/play { steps } → Played, on any app. A step is { do: an action, amount? } or { day: true }, 60 at most.
 */
type Told = { reads: string; held: boolean }; // `held`: players have something from it, so most of it stays as it is.
export type StreakLine = StreakInput & Told;
export type CurrencyLine = Omit<CurrencyInput, "boost"> & { boost: { times: number; starts: string; ends: string } | null } & Told;
export type GoalLine = Omit<GoalInput, "starts" | "ends"> & { starts: string | null; ends: string | null; players: { level: number; count: number }[]; drawn?: boolean; next_draw_at?: string } & Told; // The last two as in PlayerProgress.
/** `value`: only on one that all players share, its number now. `public`, left out of a save, stays as it is. To turn it on needs the right to manage the app.
 * POST /api/apps/:app/counters { counter, set } → { counter, value }, for whoever may `manage`: sets a shared one, and keeps it between its `least` and `most`. 422 counter_of_a_player. */
export type CounterLine = CounterInput & Told & { value?: number };
export type RuleLine = RuleInput & Told & { tried: { times: number; last_at: string } | null }; // `tried`: what it would have done while on trial.
export type LeagueLine = LeagueInput & Told;
/** A player segment: a group of players by a condition. Not the `segment` of a board. Saved with POST …/setup as `segments`: [{ key, title, off?, when }], 20 at most. Any change forgets its size. 422 not_for_segments { segment, name }. */
export type SegmentLine = SegmentInput & { reads: string };
/**
 * GET /api/apps/:app/segments → Segments, with the last sizes. It counts nothing. `size`, `players` (of how many) and `counted_at` are null before the first count.
 * POST …/segments/count {} → Segments, for whoever may `boards`. It counts each one that is on and that has no size of the last hour. 409 segments_changed, 429 slow_down while another count runs.
 * GET …/segments/:segment/csv → the players in it as a file, for whoever may `clear`: worker/csv.ts. 404 unknown_segment.
 */
export type Segments = { segments: { segment: string; title: string; reads: string; off: boolean; size: number | null; players: number | null; counted_at: string | null }[] };
/**
 * `friends` in the setup: null is off, `codes` is by a code only, `open` is also requests and followers. Any change needs the right to manage. The answer of a check and of a save has `friends: { reads, result }`.
 * From `open` to `codes` every request and follower goes, and with null everything does: ask before that. `friends_ending`: what a change ended is still being removed, for some minutes in a large app.
 * Until then nothing can be turned on again: 409 friends_ending. With `open` left on the way to `codes`, only `open` has to wait. 409 not_for_children as for the other features.
 * `online` in the setup: whether friends see who of them is online. Any change needs the right to manage. The answer of a check and of a save has `online: { reads, result }`.
 * It needs `friends`, now or in the same save: else 409 friends_off. `friends: null` turns it off too, and the answer then has a line for both. Off ends what each player chose, so ask before that.
 */
export type Rewards = { segments: SegmentLine[]; streaks: StreakLine[]; currencies: CurrencyLine[]; goals: GoalLine[]; counters: CounterLine[]; rules: RuleLine[]; leagues: LeagueLine[]; guest_days: number; daily_draw_size: number; quiet_days: number; feedback_days: number; ledger_days: number; log_days: number; names: NameSettings | null; checks: { names: boolean; feedback: boolean; calls: boolean; country: boolean; unseen: boolean }; check_config: CheckConfig; show_platforms: boolean; feedback: boolean; friends: "codes" | "open" | null; friends_ending: boolean; online: boolean; privacy_url: string | null; unique_visitors: boolean; sign_in: SignInNow; saves: SavesSetup | null; teams: { size: number } | null; studio_from: string[]; creations: CreationsSetup | null; creations_end_at: string | null; config: ConfigLine[]; flow: FlowLine[]; crashes: boolean; experiments: { key: string }[]; game_versions: GameVersions | null; products: ProductInput[]; purchases: z.output<typeof purchaseSettings> | null; messages: { inbox_days: number; push: PushSetting | null } | null; templates: TemplateLine[]; languages: string[]; rooms: RoomKindLine[]; ladders: LadderLine[]; module_rooms: ModuleRoomKindLine[]; items: ItemLine[]; tournaments: TournamentLine[] } & SocialSetup;
/**
 * Game saves, or null when they are off and none is left. `from`: who may save, or null while they are off. The setup takes `saves: { from, room_mb }` or null, and any change needs the right to manage.
 * `bytes`: of all saves. `guest_bytes`: of them, those of players that games made, which can have half of the room. 1 MB is 1,000,000 bytes.
 * `ends_at`: when what is left goes, 30 days after saves were turned off.
 * POST /api/apps/:app/saves/delete {} → { more }, for who may `clear`: deletes all that is left now, while saves are off, else 409 saves_on. One part goes with each call, and the page sends the same again while `more` is true.
 * POST …/players/saves/delete { player, slot } → { deleted }, for who may `clear`. The list is in PlayerInfo.
 */
export type SavesSetup = { from: "server" | "game" | null; room_mb: number; bytes: number; guest_bytes: number; ends_at: string | null };
/** A value of live config, by its key. `value` is any JSON but null. Its limits are CONFIG_LIMITS in worker/numbers.ts, and `configItem` in worker/schemas.ts checks one. */
export type ConfigLine = { key: string; value: Json; note: string | null; for: { segment: string; value: Json }[] | null; changed_at: string }; // `for`: other values for the players of a segment, the first match counts.
/**
 * What one currency gave and took in the last 30 days, by UTC, from one source: `call` for your server, `app` for a change on our pages,
 * or `on:`, `goal:`, `rule:`, `prize:`, `buy:` or `code:` and a key. It names no player. A currency that nothing moved has no line.
 */
export type FlowLine = { currency: string; source: string; given: number; taken: number };
/**
 * What a feature needs that a save turns on: worker/consent.ts. In the answer of a check and of a save, for POST …/setup and POST …/boards, and only for what was off. Left out when that is nothing.
 * `docs` is a whole address. `for_children` beside it is a question: the profile does not say yet if the app is made for children, and what this turns on is not for them.
 */
export type FeatureNeed = { feature: string; needs: "ask" | "object" | "notice" | "nothing"; who: string; why: string; todo: string; docs: string };
export type SavedRewards = { saved: boolean; needs?: FeatureNeed[]; for_children?: string } & Record<Exclude<keyof Rewards, "guest_days" | "daily_draw_size" | "quiet_days" | "feedback_days" | "ledger_days" | "log_days" | "names" | "checks" | "check_config" | "show_platforms" | "feedback" | "friends" | "friends_ending" | "online" | "privacy_url" | "unique_visitors" | "sign_in" | "saves" | "teams" | "studio_from" | "creations" | "creations_end_at" | "purchases" | "config" | "flow" | "segments" | "messages" | "languages" | "crashes" | "experiments" | "game_versions" | "rooms" | "ladders" | "module_rooms" | "tournaments" | keyof SocialSetup> | "boards", { key: string; reads: string; result: "created" | "changed" | "same" }[]> & { segments?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; rooms?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; ladders?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; module_rooms?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; tournaments?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; config?: { key: string; reads: string; result: "created" | "changed" | "same" | "removed" }[]; check_config?: { key: AppPart; reads: string; result: "changed" | "same" }[]; experiments?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; game_versions?: { reads: string; result: "changed" | "same" } };
/** What the events of the log count, with the setup of now and with the draft. Counts only. */
export type Counted = {
  points: { currency: string; amount: number; players: number }[];
  goals: { goal: string; times: number; players: number }[];
  rules: { rule: string; times: number; players: number }[];
  streaks: { streak: string; longest: number }[];
};
export type Replayed = { events: number; players: number; now: Counted; then: Counted };
/**
 * One made-up player after all the steps. `day`: the date that it is for them, by UTC. `days`: the last 7 days of each streak of days, today last.
 * `moved`: what the last step changed. `refused`: what listens to its action and did not move, and why. Without a `list` nothing listens to the action.
 */
export type Played = {
  day: string;
  progress: PlayerProgress;
  days: Record<string, ("done" | "frozen" | "missed" | "off" | "none" | "open")[]>;
  moved: {
    points: { currency: string; amount: number; balance: number; level: number | null }[];
    levels: { currency: string; level: number; was: number }[];
    goals: { goal: string; level: number; reached: boolean }[];
    streaks: { streak: string; run: number; was: number; freezes: number; had: number }[];
    counters: { counter: string; value: number; was: number }[];
    leagues: string[];
    rules: string[];
    trials: string[];
    acts: { action: string; amount: number }[];
  };
  refused: { list: "streaks" | "currencies" | "goals" | "rules" | null; key: string; why: "unheard" | "team" | "counted" | "wait" | "day_cap" | "most" | "empty" | "done" | "after" | "not_drawn" | "not_open" | "condition" | "condition_or_once" | "once" }[];
};
/** Each kind of made-up player on at most 30 days, spread evenly. `warnings` are in words. */
export type Simulated = {
  players: { name: string; days: { day: number; balances: Record<string, number>; levels: Record<string, number>; goals: number; streak: Record<string, number> }[] }[];
  warnings: string[];
};

/**
 * GET /api/apps/:app/signing-keys → SigningKeys: the versions of the key that the game signs its scores with, the oldest first. For who may read.
 * POST …/signing-keys {} → SigningKeyLine, a new version, for who may `manage`. The older ones go on. 409 `too_many_signing_keys` at the sixth.
 * POST …/signing-keys/show { version } → { version, key }, for who may `clear`. The only answer with a key.
 * POST …/signing-keys/end { version } → { ended: true }, for who may `clear`. 409 `last_signing_key` while an open board has `signed`. 404 `no_signing_key` for an unknown or ended one, also from `show`.
 */
export type SigningKeyLine = { version: number; made: number }; // `made` in milliseconds.
export type SigningKeys = { keys: SigningKeyLine[] };

/**
 * GET /api/apps/:app/webhooks → Webhooks. Without the right to manage, an address ends after its host.
 * POST { id?, url, events, off } answers the WebhookLine. POST …/webhooks/secret { id } → { secret }.
 * POST …/webhooks/new-secret { id } → { secret, old_secret_until }. POST …/webhooks/remove { id } → { removed: true }.
 * POST …/webhooks/message { number } → { sent }, the text of that message. For whoever may manage: it can name players.
 * POST …/webhooks/send-again { number } → { queued: true }. POST …/webhooks/test { id } → { queued: true, number }.
 */
/** `rules_fault`: only with the event `room.move`. The last question that got no good answer: `because` is `no_answer`, `status`, `too_large`, `not_json` or the name of a field, and never what was in it. */
export type WebhookLine = { id: string; url: string; events: string[]; off: boolean; failing_since: string | null; rules_fault?: { at: string; status: number | null; because: string } | null };
/**
 * GET /api/apps/:app/rules-module → RulesModule: the module that judges matches in place of the webhook. For who may read.
 * PUT …/rules-module?older=keep|follow, the file as the body → { result, module }, for who may manage. `older`: what module rooms do that run with an older version. 409 `module_off` where the copy can't run one, 422 `bad_module`.
 * DELETE …/rules-module → { removed }, for who may clear. No answer has the code.
 */
/** What a module of the developer can do: judge moves (`export default`), run a room (`export function room`), or both. `rules`: the version that all pages of a room must share. */
export type ModuleCan = { judge: boolean; room: boolean; rules: string | null };
/** `hash`: which version it is. `can`: what it exports. `fault`: the last question without a good answer, as `rules_fault` below, and its `because` can also be `threw`. */
export type ModuleLine = { hash: string; bytes: number; uploaded_at: string; can: ModuleCan; fault: { at: string; because: string } | null };
/** `possible`: this copy can run one. */
export type RulesModule = { possible: boolean; module: ModuleLine | null };
/**
 * GET /api/apps/:app/module-rooms → ModuleRooms, for who may read: the rooms that the module runs alone, as counts. No room, no player and no state is ever in it.
 * `results`: rooms that wait for the webhook with `room.result` to take theirs, and since when the oldest one does. `fault`: what last went wrong with that webhook, or with the module in such a room.
 */
export type ModuleRooms = { open: number; results: { waiting: number; since: string | null }; fault: { at: string; because: string } | null };
export type MessageLine = { number: number; webhook: string; type: string; created_at: string; state: "waiting" | "sent" | "failed"; tries: number; status: number | null; next_try_at: string | null };
export type Webhooks = { webhooks: WebhookLine[]; messages: MessageLine[] };

/* GET /api/apps/:app/events/csv → the same events with their scores as a file, for whoever may `clear`: worker/csv.ts. */
/**
 * GET /api/apps/:app/events → EventList, newest first, 100 at most of each of three kinds: events that every board took, all of which something was refused (`refused`, `name_refused`, or a score with the result "refused"), and calls that are no event (`call`).
 * The oldest line of each kind says how far back that kind reaches. Further back, the list has lines of the other kinds only.
 */
export type EventList = { events: EventLine[]; today: LogDay | null }; // `today`: null on a test app, whose clock is not that of the counts.
/** What today counted, in UTC, and why the list has less. */
export type LogDay = { day: string; players: number; events: Listed; refused: ({ reason: string } & Listed)[] };
/** `n`: what the day counted. `listed`: how many of them have a line, where a line of an import counts as its `n`. `why`: only when lines are missing. */
export type Listed = { n: number; listed: number; why: NotListed[] };
/**
 * `full`: there were more than 100 of a kind today, and the older ones are gone. `game`: the game itself sends scores or actions, and those have no line.
 * `limit`: a spending limit or a share of the day refused it, and that writes no line. `early`: it was refused before it changed anything, such as a call of the game itself. `match`: a match that players started counts its actions without a line. `restored`: a restore on this day emptied the list. `unsure`: none of these is known.
 */
export type NotListed = "full" | "game" | "match" | "limit" | "early" | "restored" | "unsure";
export type EventLine = {
  id: number; // Rises with each line.
  received_at: string;
  player: string | null;
  handle: string | null;
  name?: string; // The public name of the player now, as in PlayerInfo.
  tag?: number;
  label?: string;
  refused: string | null; // A code. The whole event was refused.
  board: string | null; // The board that made us refuse it.
  scores: { board: string; period: string; result: "counted" | "kept" | "refused"; reason?: string }[];
  actions: { name: string; amount?: number }[];
  call?: Call; // Not an event, but a call that counts as one: `callDid` and `callWanted` in worker/call-words.ts have its sentence. With `refused`, it did nothing.
  n?: number; // How many events the call counts as, when it is not 1: the lines of an import.
  gone?: true; // The player was deleted. Only when it came and what was refused of it are left.
  name_refused?: string; // A code. The event counted, but the name in it was refused.
};

/** GET /api/apps/:app/keys → { keys }. POST { name, prefix, hash, kind? } answers { name, prefix, kind }. POST …/keys/revoke { name, prefix } answers { revoked: true }.
 * `kind`: "full" (the default), "send" or "read", from worker/which-key.ts. It never changes, and a rotation keeps it.
 * POST …/keys/rotate { name, prefix, new_prefix, hash, overlap } answers { name, prefix, old_stops }, with null when the old one has stopped. `revoked` is when a key stops: after a rotation with an overlap it is ahead, and the key still `works`. */
/** Why a key deserves a look: `old` was made more than a year ago, `unused` did nothing for 90 days. Missing when neither is so. We never stop one for it. */
export type KeyHint = { hint?: "old" | "unused" };
export type KeyLine = KeyHint & { name: string; prefix: string; kind: SecretKind; created: number; last_used: number | null; revoked: number | null; works: boolean; made_by?: string }; // `made_by`: the address of who made it, in GET /api/apps/:app for who may `manage`, while that person is in the studio.

/** GET /api/apps/:app/public-keys → { keys }. POST { name, origins } answers the new PublicKeyLine. PATCH { key, name?, origins? } answers it changed. POST …/public-keys/revoke { key } answers { revoked: true }. A public key is no secret, so we make it and show it at any time. */
export type PublicKeyLine = { key: string; name: string; origins: string[]; created: number; revoked: number | null };

/**
 * GET /api/apps/:app/keys/use → KeyUses, for everybody in the studio: how many calls of each kind each secret key made, by day in UTC, the newest day first, for 90 days. `key`: its first 12 characters. A key that is gone keeps its lines.
 * `lists`: calls whose answer names several players. `deletions`: calls that delete. `refused`: calls that the kind of the key does not open. Of the rest, only calls that were answered count. Of a key with more than 100 calls a day, up to 1 percent can be missing.
 */
export type KeyUses = { days: { day: string; key: string; reads: number; lists: number; writes: number; deletions: number; refused: number }[] };

/* Both exports below, of an app and of a studio, need a sign-in of the last 10 minutes, or they answer 403 sign_in_again. So ask for `fresh` of GET /api/account before the link is pressed. */
/* GET /api/apps/:app/export is a file of JSON lines: each board, each player with their entries, their event keys ("keys_of" lines), then the usage of each day. */

/**
 * GET /api/studios/:workspace/export is a file with every app of the studio: worker/copies.ts. GET /v1/studio/export is the same file for an export key.
 * GET /api/studios/:workspace/copy-keys → { keys }. POST { prefix, hash } answers { prefix }. POST …/copy-keys/revoke { prefix } answers { revoked: true }.
 */
export type CopyKeyLine = KeyHint & { prefix: string; created: number; last_used: number | null };

/* Messages. */
export type MessageGift = { currency: string; amount: number } | { item: string; amount: number };
/** One message of one player. `title` is null for the developer's answer, `picture` and `icon` are addresses, `about` is the handle of the friend whom it names. */
export type InboxMessage = { id: number; kind: string; title: string | null; text: string; data: object | null; picture: string | null; icon: string | null; group: string | null; gift: MessageGift[] | null; taken: boolean; ends: string; read: boolean; about: string | null };
export type InboxNews = { id: number; title: string; text: string; data: object | null; picture: string | null; icon: string | null; gift: MessageGift[] | null; taken: boolean; starts: string; ends: string; read: boolean };
/** How many got it, on how many players' devices it rings now, and who did not get it. `off`: they turned this text off. */
export type MessagesSent = { sent: number; ringing: number; unknown: string[]; full: string[]; restricted: string[]; off: string[] };
/** A text that the app sends by itself, in the form of a save, with what it does in words. A save of one sends `messages: { inbox_days, templates: [it] }`, and the others stay. Any change needs the right to manage. */
export type TemplateLine = TemplateInput & { reads: string };
/** News for its developer, with `message` as a save takes it. */
export type NewsLine = {
  id: number; state: "draft" | "live" | "ended"; shown: boolean; template: string | null; segment: string | null; from: "signed_in" | "everyone"; starts: string; ends: string; created: string;
  message: { title: Texts; text: Texts; picture: string | null; icon: string | null; group: string | null; data: object | null; gift: MessageGift[] | null; sound?: false };
  sent: number; failed: number; opened: number; taken: number; push: NewsPushLine | null;
};
/**
 * POST /api/apps/:app/messages { key, send } → MessagesSent, for who may `manage`, because a gift in it is worth something. `send` is what POST /v1/messages takes.
 * GET /api/apps/:app/messages → NewsList, for everybody in the studio: the newest first, with drafts and what ended.
 * POST …/news { id?, news } publishes and POST …/news/save { id?, news } keeps a draft → { id }, for who may `boards`. `news` is what POST /v1/news takes. A gift or a push needs `manage` to publish, else 403 not_allowed. 409 news_is_live for a draft over news that is live.
 * POST …/news/delete { id } → { removed }: it ends news, and deletes a draft. For who may `boards`. While the studio closes, only a key can do it.
 * POST …/feedback/answer { id, text } → { answered }, for who may `boards`, or 409 already_answered. The message then has `answered_at`.
 */
/** `gift_rows`: what players may write about their own inbox in a day, by who can take a gift. `takesADay` in worker/messages.ts makes players of it. */
export type NewsList = { news: NewsLine[]; gift_rows: { signed_in: number; everyone: number } };
/* Push. */
/**
 * GET /api/apps/:app/push → PushPage, for everybody in the studio. `days`: the last 30, the oldest first, and only kinds that something happened to.
 * GET …/push/reach → { players, devices }: how many said yes to news by push, for who may `boards`. It reads every player, so ask it only before news goes out.
 * POST …/push/test { player, device?, group? } → PushTested, for who may `manage`. It rings at once. No line means that the player gave no yes or has no device. 429 slow_down after 20 in an hour. 409 part_off, player_restricted. 404 no_player.
 */
/** `on`: push is on in the setup. `names`: the bundle IDs or the project, and none for browsers. `wrong`: why Apple or Google refused the key last, until it works again. */
export type PushPage = PushCounts & { on: boolean; keys: { channel: DeviceLine["channel"]; names: string[]; wrong: string | null }[] };
/** What a player chose about push. `push` and `news` are null until the player was asked. `off`: what they turned off, of `kinds`. No device has its address here. */
export type PushChoices = { push: boolean | null; news: boolean | null; off: string[]; kinds: string[]; language: string | null; zone: string | null; devices: DeviceLine[] };
export type DeviceLine = { id: string; channel: "apns" | "fcm" | "web"; app: string; seen: string };
/** How often what rang, for each UTC day. `sent` and `failed` count devices, and `sent` also those that stayed quiet because the player saw the message in the open game. `dropped` counts messages that did not go out, because of a limit, a no or their end. */
export type PushCounts = { days: { day: string; kind: string; sent: number; failed: number; dropped: number; opened: number }[] };
/** One line for each device of the player. `status` is what Apple, Google or the browser's maker answered, or 0 without an answer. */
export type PushTested = { results: { id: string; channel: DeviceLine["channel"]; status: number; reason: string }[] };
/** What a news says of its push: when it rings as it was sent, and when the next players hear it. Null without one. */
export type NewsPushLine = { at: string | null; local: string | null; next: string | null };
/* Social. */
/**
 * GET /api/apps/:app/social → SocialCounts, for everybody in the studio. Only what is not 0 is there, and each count stops at 10,000.
 * `invites_today`: invites to play of this UTC day. `referrals`: new players of the last 30 days who were confirmed. `groups`: players in each kind that is on.
 * POST …/players/social { player } → PlayerSocial, or 404 no_player. No page says who invited whom.
 * POST …/players/links { player } → { ended }, how many links of the player end. POST …/players/groups { player } → { left }, how many groups the player leaves. Both for who may `clear`. The player can make a new link and choose a group again.
 */
/**
 * What GET …/setup says of this part. Each goes back under its own name, and null or false turns it off. `groups_ending`: values of a group that was turned off are still being removed, and that group can't come back before.
 * `invites` and `recent_players` need `friends`, now or in the same save: else 409 friends_off. `friends: null` turns both off.
 */
export type SocialSetup = {
  invites: { minutes: number } | null;
  invite_links: { days: number; open?: string; web?: string; referral?: { on: string | null; counts_as: string; most: number } } | null;
  groups: GroupLine[];
  groups_ending: boolean;
  player_cards: { level: string | null; goals: string[]; numbers: string[] } | null;
  /** `true` in a save keeps the numbers that are there. */
  recent_players: { players: number; days: number } | null;
};
/** `off` deletes who is in it. `open`: anybody can read the ranking of each value. `forget_days`: a value goes so many days after it was last chosen or sent. Missing when values stay. A save that leaves it out changes nothing, and null turns it off. */
export type GroupLine = { key: string; title: string; off: boolean; from: "server" | "player"; values?: string[]; least: number; open: boolean; forget_days?: number | null };
export type SocialCounts = { invites_today?: number; open_links?: number; referrals?: number; groups?: Record<string, number> };
export type PlayerSocial = { groups: Record<string, string>; open_links: number; referred: number; no_invites: boolean; no_groups: boolean; no_recent: boolean };
/* Items. */

/** Something that a player got or a batch gives. An achievement or a quest has no amount. */
export type GiftLine = { currency: string; amount: number } | { item: string; amount: number } | { goal: string };
/**
 * One item, as the developer reads it. A bundle has `holds`, and nobody owns it. The rest has `stack`, `most` and `slots`. The game reads the same without `secret` and `off`: GET /v1/public/:key/items.
 * Items are changed with POST /api/apps/:app/setup.
 */
export type ItemLine = ReturnType<typeof looksOf> & { key: string; title: string; kind: string | null; holds?: GiftLine[]; stack?: boolean; most?: number; slots?: string[]; price: { currency: string; amount: number } | null; starts: string | null; ends: string | null; secret?: boolean; off?: boolean };
/** Who can buy, use and wear items in the game, and whether others see what is worn. Null: only the server, and nobody sees it. */
export type ItemUse = { from: "server" | "signed_in" | "everyone"; show: boolean } | null;
/** GET /api/apps/:app/items → ItemsPage. `items_owned`: how many different things all players own together. 10,000 stands for that many or more. */
export type ItemsPage = { items: ItemLine[]; items_owned: number; item_use: ItemUse };
/** GET …/items/owners → ItemOwners, for the page of the items: how many players own each one. An item that nobody owns has no line. It reads all that players own, so ask once. */
export type ItemOwners = { owners: Record<string, number> };
/** What POST …/setup answers about items, beside SavedRewards. */
export type SavedItems = { items?: { key: string; reads: string; result: "created" | "changed" | "same" }[]; needs?: FeatureNeed[] };
/** POST /api/apps/:app/players/items { player } → PlayerItems. `ends_at`: when an item of a subscription goes. */
export type PlayerItems = { items: { item: string; title: string; icon: string | null; amount: number; worn: boolean; ends_at: string | null }[] };
/** POST …/players/items/log { player, limit?, from? } → ItemLog, newest first. `why`: `call:<reason>` for the server and our page, `buy:<item>`, `use`, `goal:<key>`, `rule:<key>`, `prize:<board>`, `code:<batch>`, `merge` or `ended`. `next` is the `from` of the page after it. */
export type ItemLog = { log: { item: string; amount: number; why: string; at: string }[]; next: number | null };
/* POST …/players/items/change { player, key, item, amount, to_zero?, reason? } → { duplicate, item, amount, changed, gave? }. A member may while only the server uses items. `key` is made by the browser. */

/** One batch of gift codes. Never a code. `shared`: one code for many players. `left`: how often codes of it can still be used. */
export type GiftBatch = { key: string; title: string; gives: GiftLine[]; shared: boolean; most: number | null; from: "server" | "signed_in" | "everyone"; starts: string | null; ends: string; used: number; made: number; left: number };
/**
 * GET /api/apps/:app/gift-codes → GiftCodes. PUT …/gift-codes/:batch { title, gives, code?, most?, from?, starts?, ends } → { result: "created" | "changed" | "same", batch }: a member may while `from` is `server`.
 * POST …/gift-codes/:batch/codes { count, key } → { codes }, once and never again. DELETE …/gift-codes/:batch → { deleted }. Both need an owner or an admin.
 */
export type GiftCodes = { batches: GiftBatch[] };
/** POST /api/apps/:app/players/gift-codes { player } → PlayerCodes: the batches that this player used a code of, and when. Never the code. */
export type PlayerCodes = { codes: { batch: string; title: string; used_at: string }[] };
/* Purchases. */
/** A purchase as the pages show it: the key of its product and never the store's id, a token or a price. `short`: what a refund could not take back, because it was used up. */
export type PurchaseShown = { product: string; store: "apple" | "google"; quantity: number; bought_at: string; test: boolean; refunded_at: string | null; ends_at: string | null; short: Gift[] };
/**
 * GET /api/apps/:app/purchases, for everyone who can read the app. The products and the settings are in GET …/setup, and the key goes in at POST /api/studios/:workspace/outside-keys.
 * `last`: the newest ones, and whose they are. `player` is null when the player was deleted. `today`: bought or renewed since midnight UTC, and refunded.
 * `google_key.wrong`: `refused`, `no_access`, `no_confirm` (it reads purchases and may not confirm them), `unreachable` or null. `apple_address`: what the developer types in at App Store Connect. Null without a live public key.
 */
export type PurchasesOfApp = { on: boolean; today: PurchaseCounts; last: (PurchaseShown & { player: string | null })[]; google_key: { package: string; wrong: string | null } | null; apple_address: string | null };
export type PurchaseCounts = { bought: number; refunded: number };
/** POST /api/apps/:app/players/purchases { player } → those of one player, the newest first. */
export type PurchasesOfPlayer = { purchases: PurchaseShown[] };
/* Rooms. */

/**
 * GET /api/apps/:app/rooms → Rooms, for who may read. `?state=waits` → RoomList: only those, without the numbers, and `&from=` is the `next` of the page before. The numbers count every room of 7 days, so ask at most once a minute. In a large app they can be up to an hour old.
 * GET /api/apps/:app/rooms/:room → RoomPage. `?from=` the `next` of the lines. `lines` is null for who may not manage the app: a record has the moves of players.
 * POST …/rooms/:room/result { result } or { void: true } → { duplicate, result, ratings? }, for who may manage. The first answer stands. Only a room in `waits` takes one, else 409 room_not_over.
 * POST …/rooms/:room/close {} → { closed: true }, for who may clear. The match counts for nobody, and its record goes at once.
 * POST …/players/ratings { player } → { ratings: RatingLine[] }, for who may read. 404 no_player.
 * POST …/players/rating { player, ladder } → { reset }, for who may manage: back to 1,000. False when the player has no rating there.
 * The kinds and the ladders are in the setup, as `rooms` and `ladders`: GET and POST /api/apps/:app/setup.
 */
export type RoomKindLine = RoomKindInput & { reads: string };
export type ModuleRoomKindLine = ModuleRoomKindInput & { reads: string };
export type LadderLine = LadderInput & { reads: string };
export type TournamentLine = TournamentInput & { reads: string };
export type RoomState = "open" | "running" | "waits" | "over";
type RoomCounts = { open: number; running: number; waits: number; ended_7d: number; disputed_7d: number; stopped_7d: number; too_long_7d: number; rules_failed_7d: number };
/** `ladders`: how many players have a rating from `from` up to 99 more. */
export type Rooms = RoomCounts & { kinds: Record<string, RoomCounts>; ladders: { ladder: string; steps: { from: number; players: number }[] }[] } & RoomList;
export type RoomList = { list: RoomLine[]; next: string | null };
export type RoomLine = { room: string; kind: string; state: RoomState; ref: string | null; made_at: string };
type RoomResult = { seat: number; place: number; score?: number }[];
export type RoomPage = RoomLine & {
  ranked: boolean;
  seats: { seat: number; player: string }[];
  /** The side that a player left behind for others, or `house`: the name of one of the developer's own. Both null: its owner took it back or is gone. */
  stand_in?: { seat: number; player: string | null; house: string | null };
  /** `counts` is "later" while the match waits for the server or for the next day. */
  outcome: { why: string; counts: boolean | "later"; result: RoomResult | null; ratings?: { seat: number; rating: number; change: number }[] } | null;
  settings: object | null;
  data: object | null;
  /** Each line has more by its `type`, such as `move` and `round`. `at` is in milliseconds. */
  lines: { n: number; at: number; type: string; seat?: number; only?: number; [more: string]: unknown }[] | null;
  next: number | null;
};
export type RatingLine = { ladder: string; rating: number; games: number; provisional: boolean; disputes: number };
/* Tournaments. */

/**
 * GET /api/apps/:app/tournaments → Cups, for who may read. Each tournament of the setup with what is open, runs, and the last 10 that ended.
 * GET /api/apps/:app/tournaments/:id → CupPage, for who may read. `?from=` the `next` of the players, `?round=` another round of `swiss`. Ask again at `next_at`, and at most every 15 seconds.
 * POST …/tournaments/:id/cancel {} → { state: "cancelled", given_back }, for who may clear: how many players get their fee back. The same again says the same. 409 tournament_over once it is done.
 * GET …/tournaments/:id/rooms?match= → CupRooms, for who may read: the live rooms of one match.
 * POST …/tournaments/:id/fix { match, winner, reason } → CupSaid, for who may manage. `winner` is the id of a player, and `reason` a key of FIX_REASONS. 409 too_late_to_fix after the break of the round.
 * POST …/tournaments/:id/remove { player } → { in: false, given_back }, for who may clear. After the start it is a loss of the open match, and the fee stays.
 * POST …/players/tournaments { player } → { tournaments: CupOfPlayer[] }, for who may read. 404 no_player.
 * The settings are in the setup, as `tournaments`: GET and POST /api/apps/:app/setup.
 */
export type CupState = "open" | "running" | "done" | "cancelled";
type CupKind = "score" | "knockout" | "swiss";
/** Why it was cancelled, or why it ended early. */
export type CupWhy = "too_few" | "stopped" | "too_late" | "day_full" | "restored";
type CupFacts = { tournament: string; title: string; description: string | null; icon: string | null; banner: string | null; kind: CupKind };
export type CupLine = { id: string; state: CupState; starts_at: string; ends_at: string | null; sign_up_from: string; players: number; most: number; why?: CupWhy };
export type Cups = { tournaments: (CupFacts & { off: boolean; editions: CupLine[] })[] };
type CupSide = { player?: string; handle: string; label: string; seed: number | null } | { deleted: true } | { hidden: true } | null;
/** `winner`: null while it is open. `how` says what decided it, such as `played`, `forfeit` or `fixed`. */
export type CupMatch = { match: string; round: number; a: CupSide; b: CupSide; wins: number[]; winner: "a" | "b" | "draw" | "nobody" | null; how: string | null; starts_at?: string; ends_at?: string };
export type CupEntrant = { place: number | null; player?: string; hidden?: true; handle: string; name?: string | null; tag?: number | null; label: string; seed?: number; score?: number | null; points?: number; out?: number };
export type CupPage = CupFacts &
  CupLine & {
    fee: { currency: string; amount: number } | null;
    prizes: { to: number; gives: object[] }[];
    least: number;
    best_of?: number;
    round?: number;
    rounds?: number | null;
    next_at: string | null;
    players_list?: CupEntrant[];
    next?: number | null;
    matches?: CupMatch[];
  };
/** `kind`: of the room, or null when the server sends the results. `game`: which game of the match it was. */
export type CupRooms = { kind: string | null; rooms: { room: string; state: RoomState; game: number; made_at: string }[] };
export type CupSaid = { duplicate: boolean; match: string; wins: number[]; winner: "a" | "b" | "draw" | "nobody" | null; how: string | null };
/** `fee`: what they paid. `paid`: the prize came, or the fee went back. */
export type CupOfPlayer = { id: string; tournament: string; title: string; starts_at: string; state: CupState; place: number | null; out: number | null; fee: number; paid: boolean; score?: number | null; points?: number };
/* Health. */
/** One crash. `count` is of the last 30 days, and with `about` an estimate. `title`: null when nothing says what it was. `message`: what the newest report says, the same as `title` when there is nothing else, and null once the text of that report is gone. `crash` is `other` for all that found no room. */
export type CrashLine = { crash: string; kind: string; title: string | null; message: string | null; state: "open" | "fixed" | "ignored"; fixed_in: string | null; again: number; first_at: string; last_day: string; count: number; about: boolean };
/** GET /api/apps/:app/crashes?state= `open` (the default), `fixed`, `ignored` or `all`. The newest day first, and all of them. */
export type Crashes = { crashes: CrashLine[] };
/**
 * GET /api/apps/:app/crashes/:crash, or 404 no_crash. The texts come from a game, and anybody can write one: show them as plain text, never as a link.
 * POST …/crashes/mark { crash, as: { state: "fixed", fixed_in } or { state: "open" | "ignored" } } → CrashLine, for who may change boards. POST …/crashes/delete { crash }, { all: true } or { once: true } → { removed }, for who may `clear`. `once`: those that came one time and that nobody marked.
 */
export type CrashInfo = CrashLine & {
  days: { day: string; version: string; platform: string; count: number }[];
  samples: { version: string; platform: string; engine: string | null; message: string | null; stack: string | null; at: string }[];
};
type TestValues = Record<string, unknown>;
/** GET /api/apps/:app/experiments: the running ones first, then the planned ones, then the ended ones. A save of the setup makes, changes or stops one. */
export type Experiments = {
  experiments: {
    experiment: string;
    title: string;
    state: "planned" | "running" | "ended";
    starts: string; // Days of UTC. `until` is the first day after it.
    until: string;
    ended_at: string | null;
    share: number; // Percent of the players.
    goal: { action: string } | { goal: string } | { back: number };
    variants: { variant: string; values: TestValues; seen: number; did: number }[]; // `seen` have played since the start, `did` have done what is counted.
    waiting?: number; // Only for `back`: new players whose day has not come.
    verdict: "too_early" | "no_clear_difference" | "better" | "uneven"; // Before the end always `too_early`.
    winner: string | null;
    applied: boolean; // The values of the winner are now live config for everybody.
    stopped: "person" | "restore" | null;
    by_game: boolean; // A game sent some of what was counted, or could have, so a stranger can bend the numbers.
    reads: string; // The result in words, for the page.
  }[];
};
/** POST /api/apps/:app/players/experiments { player } → PlayerExperiments, or 404 no_player. The tests that the player is in now, worked out at this moment. `did`: null where we store nothing of the kind. */
export type PlayerExperiments = { experiments: { experiment: string; title: string; variant: string; did: boolean | null }[] };
/* Creations. */

/**
 * GET /api/apps/:app/creations?state=waiting|held|reported|down|shown&limit&cursor → CreationList. GET …/creations/:code → CreationOpened, or 404 unknown_creation. For who may `messages`, else 403 not_allowed. 409 part_off while creations are off.
 * GET …/creations/counts → CreationCounts, for who may read. All zero while creations are off.
 * POST …/creations/decide { code, decision: "keep" | "take_down", version, changed_at, reason?, note? } → CreationFull, for who may `boards`. `version` and `changed_at` are those of the answer that the person saw, or it is 409 creation_changed. `take_down` needs a `reason`.
 * POST …/creations/delete { code } → { deleted }, for who may `clear`. For good, also while creations are off.
 * POST …/players/creations { player, stop } → { stopped }, or 404 no_player, for who may `manage`. It stops new creations and changes, and leaves those that are there.
 */
/** `by` is null for a maker who is hidden. `reports`: of known players, since a person last looked. `reasons`: of every report. `look`: what the AI check of the title said, null when none was asked. `open`: whether others can open it now. `stopped`: its maker publishes nothing more. */
export type CreationFull = {
  code: string; title: string; tags: string[]; version: number; plays: number; likes: number; made_at: string; changed_at: string; by: { handle: string; label: string; name?: string; tag?: number } | null;
  player: string; state: "waiting" | "shown" | "held" | "down"; hidden: boolean; open: boolean; stopped?: true; bytes: number; reports: number; reasons: Partial<Record<CreationReason, number>>; look: string | null; reason: CreationReason | null; note: string | null;
};
export type CreationList = { creations: CreationFull[]; next: string | null }; // `next` is the `cursor` of the page after.
/** What the setup says, or null while they are off. `creations_end_at`: when what is left goes, while they are off. */
export type CreationsSetup = { from: "server" | "signed_in" | "everyone"; show: "at_once" | "after_check" | "after_person"; contact: string; tags: { key: string; title: string }[]; reports: number; room_mb: number };
export type CreationOpened = CreationFull & { content: string };
/** `room_percent`: of `room_mb`, or of the half for guests when that is fuller. `oldest_waiting_at` is in milliseconds. */
export type CreationCounts = { shown: number; waiting: number; held: number; reported: number; oldest_waiting_at: number | null; room_percent: number };

/* ---- People: /api/people ---- */

/**
 * GET /api/people. `people` is null where the person may not see them.
 * PATCH /:workspace { name }. POST /:workspace/members { email, role } → Added. The person only signs in: there is nothing to accept.
 * PATCH /:workspace/members/:user { role } → { role }. DELETE /:workspace/members/:user { stop_keys? } → { removed: true }. The body can be left out. With `stop_keys`, the keys of LeftKeys stop too. POST /:workspace/leave → { left: true }.
 */
export type People = { workspaces: (WorkspaceLine & { people: Member[] | null })[] };
/** GET /api/people/:workspace/members/:user/keys: what this person made here and still works. `key`: a public key, or the first 12 characters of a secret one. */
export type LeftKeys = { keys: { kind: "secret" | "public"; app: string; app_name: string; name: string; key: string }[] };
/** Nobody can remove the owner or change their role. `waits`: they never signed in. */
export type Member = { user: string; email: string; role: Role; since: number; you: boolean; waits: boolean };
/** `sent`: a mail told them. Else whoever added them does. */
export type Added = { sent: boolean };

/* ---- The account: /api/account ---- */

/** GET /api/account */
export type Account = { email: string; created: number; studios: { id: string; name: string; role: Role; then?: StudioThen }[]; agents: number; sessions: { created: number; ends: number; here: boolean }[]; sign_ins: number[]; may_change_email: boolean; fresh: boolean }; // `sign_ins`: when somebody signed in to this account, the last 10, newest first. Sessions that ended are in it too.
/** What the deletion of the account does to a studio that the person owns. `stays`: it has an admin, who can take it within 30 days. `people` counts everybody in it. */
export type StudioThen = { stays: boolean; apps: number; people: number };
/* GET /api/account/copy is a file with all that we hold about the person.
   POST /api/account/sign-out-others → { ended }.
   DELETE /api/account { email } → { deleted: true }, or 403 sign_in_again when the sign-in is older than 10 minutes. `fresh` says so before. */

/* ---- Signing in, for everybody ---- */

/** Cloudflare's login of a copy. `team`: the host of its sign-out, such as acme.cloudflareaccess.com. Null while the settings are wrong, and then nobody comes in that way. */
export type CloudflareLogin = { team: string | null };
/** Who runs this copy, for the sign-in page, the account page and the mails. `contact`: an email address or an https page. `notice`: the address of their privacy notice. Each can be empty but the name. */
export type RunBy = { name: string; contact: string; notice: string };
/** GET /api/door. `run_by`: missing until the desk names somebody. `cloudflare`: people sign in with Cloudflare, and no code goes out. `ready`: we can send a code. `setup`: the setup password of a copy from the deploy button. */
export type Door = { ready: boolean; signed_in: boolean; run_by?: RunBy; cloudflare?: CloudflareLogin; setup?: "open" | "used" | "no_owner" };
/** GET /auth/puzzle. worker/puzzle.ts solves it, for one address. */
export type Puzzle = { puzzle: string; bits: number };
/** POST /auth/code { email, puzzle, guesses }. The same answer for every address. `throwaway`: its domain is on the list of temporary inboxes, so an account cannot move there: POST /api/account/email. */
export type CodeSent = { sent: true; throwaway?: boolean };
/* POST /auth/code/check { email, code, oauth_query? } → { url }. POST /auth/setup { password, oauth_query? } → { url }. */

/* ---- The owner's desk: /api/ops. 404 for everybody else. Every write goes to the audit. ---- */

/** GET /overview?days=30 */
export type OpsOverview = { needs: Need[]; today: OpsDay; days: OpsDay[]; apps: number; people: number; many_players: number | null };
/** What needs the owner first, the worst at the top. `to` is a page of the desk. `act` is what its fix acts on: the cause of an error, or the name of a job. */
export type Need = { kind: "error" | "job" | "backup" | "budget" | "size" | "jump" | "listing" | "alerts" | "agents" | "studio"; text: string; to: string; since: number; act?: string };
export type OpsDay = { day: string; sign_ups: number; apps: number; events: number; players: number; refused: number; rows: number; errors: number; cost: number };

/** GET /people?before= . POST /people { email } → Added: a login without a studio, or 409 has_login. One person: GET /people/:user . POST /people/:user/freeze { frozen } , POST /people/:user/sign-out → { ended }, DELETE /people/:user { email }. A freeze or a deletion of the owner's own login is 409 own_login. */
export type OpsPeople = { people: OpsPerson[]; next: number | null };
/** `workspace`: the first studio that they own, or empty. `frozen`: we stopped the person, with every studio that they own. `apps` counts all of those. */
export type OpsPerson = { user: string; email: string; waits: boolean; created: number; last_seen: number | null; workspace: string; frozen: boolean; apps: number; agents: number };
/** `studios`: every one that they are in, their own first. `you`: the login of the copy's owner, who reads it. */
export type OpsPersonInfo = OpsPerson & { you: boolean; studios: (Pick<OpsStudio, "id" | "name" | "state" | "frozen"> & { role: Role })[]; list: OpsApp[]; trail: AuditLine[] };

/** Why a studio waits for us: worker/waits.ts. */
export type Waits = "back" | "played" | "alone";
/** GET /studios?before=&needs=1 . `owner` is an address. `events`: today, of all its apps. */
export type OpsStudios = { studios: OpsStudio[]; next: number | null };
export type OpsStudio = { id: string; name: string; created: number; state: string; state_until: number | null; frozen: boolean; owner: string | null; apps: number; people: number; events: number; waits: Waits | null };
/**
 * GET /studios/:workspace. PUT /studios/:workspace/limits { apps, most }. PUT /studios/:workspace/player-mail { on } → { on }. POST /studios/:workspace/freeze { frozen } → { frozen }, which stays true under an owner who is frozen.
 * POST /studios/:workspace/offer { receiver }, and DELETE takes it back. POST /studios/:workspace/owner { user } or { email }. DELETE /studios/:workspace/pictures/:picture . DELETE /studios/:workspace { name }.
 */
export type OpsStudioInfo = OpsStudio & {
  stopped: "itself" | "owner" | null; // Stopped alone, or together with its owner.
  may_end: boolean; // Whether the desk may delete it now.
  warned: number | null; // The last warning, in days before the end.
  gives: { apps: number }; // What it has without the exceptions.
  player_mail: boolean; // The owner of the copy lets this studio send codes to players by email.
  player_mail_free: boolean; // It is a studio of the copy's owner, which needs no yes.
  player_mail_from: "own" | "shared" | "none"; // Whether the desk has a sender for them, or the address of all other mail sends these too, or the copy has none.
  own: { apps: number | null; most: Partial<Record<Product, number>> }; // The exceptions. `most`: the highest limits that this studio may use, for a day or a month as the plan counts now.
  plan: Plan; // Of the whole copy. It says whether a number is for a day or for a month.
  wait_days: number; // How long an owner can stop our offer.
  offer: { receiver: string; desk: boolean; from: number; until: number } | null;
  members: { user: string; email: string; role: Role; frozen: boolean; created: number }[];
  list: OpsApp[];
  pictures: { id: string; app: string | null; kind: "logo" | "icon" | "banner" | `screenshot_${Screenshot["shape"]}`; name: string; shown: boolean }[]; // `app`: whose picture it is, or null for the studio's own logo. `name` is of that one. `shown` of an icon or a banner is a day old at most.
  copy_keys: { live: number; last_used: number | null }; // `last_used`: of those that work.
  trail: AuditLine[];
};

/** GET /apps. One app: GET /apps/:app . PATCH /apps/:app { status }. POST /apps/:app/keys/revoke { name, prefix }. POST /apps/:app/restore { date }: the `date` of a backup, or a minute of the last 30 days as `minuteName` writes it. */
export type OpsApps = { apps: OpsApp[] };
export type OpsApp = { id: string; name: string; workspace: string; status: "live" | "suspended" | "restoring" | "deleting"; used: number | null; created: number; events: number; players: number; refused: number; rows: number; storage: number; month_players: number; cost: number };
export type OpsAppInfo = OpsApp & {
  user: string; // The id of the owner of the workspace, or empty when it has none.
  keys: KeyLine[];
  days: (DayLine & { rows: number; cost: number; reasons: Record<string, number> })[];
  live: { last_minute: number; last_hour: number; last_event_at: string | null; next_timer: number | null } | null; // Asked from the app itself, and null when it did not answer. From 100 on there may have been more.
  backups: { date: string; bytes: number }[]; // `date`: a day, a minute such as at-2026-12-26T10-32Z, or before-restore- and a moment.
  trail: AuditLine[];
};

/** GET /usage: this month, the most expensive app first. Prices are Cloudflare's, with the date when we read them. */
export type OpsUsage = { month: string; apps: (OpsApp & { events_month: number; requests_month: number; rows_month: number; cost_month: number; jump: boolean })[]; total: number; prices: { what: string; price: string }[]; read_on: string };

/** GET /usage/:day, such as 2026-12-22: each app of that day, the most expensive first. `name` is null for an app that is gone. */
export type OpsUsageDay = { day: string; errors: number; sign_ups: number; apps: { id: string; name: string | null; events: number; players: number; refused: number; rows: number; cost: number }[] };

/**
 * GET /errors. POST /errors/:cause/solve . POST /errors/:cause/mute { mute } → { muted }: no mail about this one for a day, a week, a month or until it is solved, and "off" ends that. POST /jobs/:job/run → { ok }.
 * `hours`: the errors of the last 48 hours in UTC, this one last. `usual`: in one hour of the 7 days before. `high`: the last full hour had far more.
 */
export type OpsErrors = { errors: OpsError[]; jobs: OpsJob[]; hours: { hour: string; times: number }[]; usual: number; high: boolean };
/** `says` and `next`: what it most likely means, and what to do. `app_name`: null when the app is gone, and then no link. `again`: how often it came back after it was solved. `version`: of the copy, as Cloudflare names the deploy. `short`: a short fault of Cloudflare, which is mailed only from the third in an hour. One that did not come for 7 days is solved by itself. */
export type OpsError = { cause: string; place: string; name: string; message: string; app: string | null; first: number; last: number; times: number; solved: number | null; says: string; next: string; short: boolean; app_name: string | null; again: number; muted: number | "solved" | null; version: string | null };
export type OpsJob = { job: string; late: boolean; runs: { started: number; ended: number | null; ok: boolean | null; note: string | null }[] };

/** GET /audit?before=&app=&workspace=&by= . What the owner did on the desk, and every change by developers and their agents, in one list. */
export type OpsAudit = { lines: AuditLine[]; next: number | null };
export type AuditLine = { time: number; by: "owner" | "scoreroost" | "developer" | "agent" | "key"; who: string | null; what: string; target: string | null; studio: 0 | 1; name: string | null; you: boolean; detail: string | null }; // `scoreroost`: what our daily job did. `studio`: whether the target is a studio that is there. `name`: of the app or studio that the target is, while it is there. `you`: the person who reads this did it in a studio, or their agent did.

/** Whether email works, from real sends only. `says` is what happened and `next` what to do, with the page of Cloudflare's dashboard for it. `codes`: a sentence when Cloudflare refuses mail to other people because of the plan. */
export type MailNow = { state: "no_sender" | "not_tested" | "works" | "fails"; since: number | null; code: string | null; says: string; next: string | null; link: { name: string; url: string } | null; codes: string | null };
export type MailWhy = { code: string; says: string; next: string; link: { name: string; url: string } };
/** The next step of "Set up this copy". PATCH /settings { first_setup } saves it, also when a step is skipped. After "done" it never goes back. `login` comes first, in a copy from the deploy button until Cloudflare asks who somebody is. `list` is there only while our mailing list is open (worker/website.ts). */
export type SetupStep = "login" | "plan" | "mail" | "who" | "list";
/** GET /mail. `from`: who sends the mails. `players_from`: who sends the codes to players, when that is another address. `alert_to`: where the alerts go when it is not `owner`, the sign-in address. `alert_to_fails`: why the last alert did not go there, so that the sign-in address got it. `first_setup`: the step to show, or null when there is nothing to set up. `steps`: those of this copy, in their order. DELETE /mail/alert-to is "Use my sign-in address" and answers the same. */
export type OpsMail = { mail: MailNow; from: string | null; players_from: string | null; owner: string; alert_to: string | null; alert_to_fails: MailWhy | null; alerts: "on" | "off"; first_setup: SetupStep | null; steps: SetupStep[]; tests_left: number };
/** POST /mail/test { to?, from?, players_from? } sends a mail with a code of 6 digits, without `to` to the sign-in address. A new sender is saved with it: `from` at once when there is none yet, else only after its mail went out, and `players_from` only after its mail went out, which has no code. DELETE /mail/players-from takes that one away. A mail that did not go out is `sent: false` with `why`. 409 no_mail_sender or same_sender, 429 too_many_test_mails. POST /mail/confirm { to?, code } answers OpsMail, and the alerts go there. 422 wrong_code, also after 5 tries. */
export type TestMail = { sent: boolean; why: MailWhy | null; now: OpsMail };

/** The kinds of alerts to the owner. `now`: a mail at once. `daily`: in one summary a day. `desk`: no mail. */
export type AlertKind = "limits" | "errors" | "jobs" | "apps" | "people";
export type AlertRules = { kinds: Record<AlertKind, "now" | "daily" | "desk">; hour: number; quiet_hours: 1 | 6 | 24; error_mails: number };
/**
 * GET /alerts. PUT /alerts takes all rules and answers the same. A field that is left out gets our default, so {} is "Back to the defaults".
 * `hour`: of the summary, in UTC. `quiet_hours`: how long the same error sends no second mail. `error_mails`: the most in an hour, for all errors together. `waiting`: how many alerts wait for the summary. Limits count only when they are in it. The choices are ALERTS in worker/numbers.ts.
 * The switch that stops all of these mails is `alerts` in the settings. Mails about the safety of an account are no alerts.
 */
export type OpsAlerts = { rules: AlertRules; defaults: AlertRules; alerts: "on" | "off"; waiting: number };

/** GET and PATCH /settings. `upload_wording`: what the check of uploads asks, as in CheckConfig. The PATCH takes the fields that are not ours, or null for ours. `check_pictures`: an AI model looks at each picture that is uploaded in this copy, and a clear nude or gore one is refused with 422 picture_refused. `ai`: whether this copy has a model. Without one, "on" is 409 no_ai_checks. `alone`: no login exists but the owner's. `run_by`, `run_by_contact` and `run_by_notice`: who runs the copy, an email address or an https page, and the https address of their notice. An empty text takes one away. */
export type OpsSettings = { intake: "on" | "off"; mcp: "on" | "off"; alerts: "on" | "off"; studio_moves: "on" | "off"; directory: "on" | "off"; check_pictures: "on" | "off"; upload_wording: WordingState<"uploads">; ai: boolean; quiet_login_months: string; run_by: string; run_by_contact: string; run_by_notice: string; first_setup: "" | SetupStep | "done"; last_day: string; email: boolean; cloudflare?: CloudflareLogin; alone: boolean }; // `email`: whether we can send one. `cloudflare`: its login decides who joins.

/**
 * GET /quiet: the logins that nobody used for `months` months, or will not have in 30 days. `months` is null when the setting `quiet_login_months` is "off", and then the list goes by 24.
 * PATCH /settings { quiet_login_months } takes "off" or a number from 6 to 120 as a text, and then everybody is told again before they go.
 * `deletes`: whether the daily job deletes them. Not when it is off, when no mail can go out, or once the service has a last day. DELETE /people/:user deletes one by hand.
 * `month`: of the last sign-in, such as "2026-12". `warned`: when our mail went out. `goes`: the day of the deletion, once it did. `more`: how many are left out.
 */
export type OpsQuiet = { months: number | null; mail: boolean; deletes: boolean; people: { user: string; email: string; month: string; warned: number | null; goes: number | null }[]; more: number };

/**
 * GET /ending. PUT /ending { from, last_day, word } sets the last day of the service, or moves it to a later one, and DELETE /ending { from } calls it off.
 * Both need a sign-in of the last 10 minutes. `from` is the day that the page showed, or null. Days are texts such as "2027-03-31", in UTC.
 */
export type OpsEnding = {
  last_day: string | null;
  over: boolean; // The last day is behind us.
  fetch_until: string | null; // The last day on which everybody can download for sure.
  may_delete: boolean; // That day is behind us too, so the desk may delete each studio.
  first: string; // The earliest last day that can be set now.
  word: string; // What the person types.
  mails: { sent: number; wait: number; a_day: number; held: boolean }; // People. `sent`: who had the newest mail. `held`: the daily job is off.
  left: { studios: number; apps: number };
};

/**
 * GET /license. PUT /license { key, sure? } saves one, and `sure` replaces one that is better: 409 without it. DELETE /license takes it away. Each answers the same.
 * `many_players`: how many played in the busier month, this one or the last, when that is many and the copy has no key. Else null. The desk shows it, and nobody else hears of it.
 * No answer ever holds the key. `name_until`: the last day in UTC on which it keeps our name away. `hides_name`: whether it does so now.
 */
export type OpsLicense = { state: "none" | "wrong" | "unknown_key" | "starts" | "valid" | "ending" | "ended"; license: { order: string; studio: string; from: string; until: string } | null; hides_name: boolean; name_until: string | null; many_players: number | null };

/* The profile of an app, and the directory that shows it. */
export type ProfileWords = z.output<typeof profile>;
export type Screenshot = { id: string; shape: keyof typeof SHOTS; alt: string };
export type Profile = ProfileWords & { screenshots: Screenshot[] };
/** With the pictures that the app itself has. `logo`: 'own:<n>', or the id of a picture, as `banner`. */
export type WholeProfile = Profile & { logo: string | null; banner: string | null };
/**
 * GET /apps/:app/profile → { profile }, null before the first save. PUT /apps/:app/profile takes all the words and answers the same.
 * POST /apps/:app/profile/screenshots/:shape with the file → { id }. PUT /apps/:app/profile/screenshots { screenshots: [{ id, alt }] } names it, and says the order.
 * It has to name every screenshot that is there. DELETE /apps/:app/profile/screenshots/:id takes one away. GET shows one to who may read the app, also before our yes.
 */
/** `left`: what players wrote and saved before the app was marked as made for children, when there is any. The Feedback page and the page of the game saves delete it. `proofs`: scores with a proof that still wait. They go when they are answered, or after 7 days. `creations`: what players built, and when it goes. */
export type ProfilePage = { profile: Profile | null; left?: { messages: number; saves: number; proofs: number; creations?: { count: number; ends_at: string | null } } };

export type ListingState = "draft" | "waiting" | "shown" | "refused" | "down";
/**
 * How far the public page of the profile is. GET /apps/:app/listing → ListingPage. POST /apps/:app/listing/prove and
 * POST /apps/:app/listing/ask { may_use_pictures? } answer the same. DELETE /apps/:app/listing → { removed }. All but GET are for whoever may `manage`.
 */
export type ListingInfo = {
  open: boolean; // False: the directory is not open yet, and nobody can ask.
  listing: {
    state: ListingState;
    reason: { code: string; says: string } | null; // Why the owner said no.
    proved_at: string | null;
    how: "dns" | "file" | null;
    misses: number; // Weekly checks in a row that did not find the code. 3 take the page down.
    confirmed: boolean; // They said that they may use the pictures.
    shown: WholeProfile | null; // What everybody sees now.
    address: string | null; // The public page, when there is one.
  } | null;
  missing: (keyof typeof NEEDED)[]; // What the profile needs before they can ask.
  proof: { host: string; value: string; record: string; file: string } | null; // A TXT record named `record`, or the file at `file`, holding `value`.
  use: { events: number; players: number; need_events: number; need_players: number }; // The last 30 days.
};

/** `sets`: the setup in the words of the public page. Empty while the directory is not open. */
export type ListingPage = ListingInfo & { sets: string };

/**
 * GET /directory: what waits for a yes and has its proof, the oldest first, and what is shown, the most reported first.
 * POST /directory/:app/yes { changed } , /no { changed, reason } and /down {} answer { state }.
 */
export type OpsDirectory = { on: boolean; queue: OpsListing[]; shown: OpsListing[] };
export type OpsListing = {
  app: string;
  name: string;
  workspace: string;
  state: ListingState;
  reason: string | null;
  proved: number | null;
  how: "dns" | "file" | null;
  misses: number;
  reports: Record<string, number>; // By reason: broken, misleading, harmful, copied.
  now: WholeProfile; // What a yes makes public.
  shown: WholeProfile | null; // What is public.
  created: number;
  changed: number; // Send it back with yes or no.
};
