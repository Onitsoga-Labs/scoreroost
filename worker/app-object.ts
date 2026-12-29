/// <reference types="vite/types/importMeta.d.ts" />
import type { CreationReason } from "./numbers";
import type { KeyUses, ModuleLine, Platforms, ProfilePage, ProfileWords } from "./contract";
import type { KeyKind } from "./key-use";
import { DurableObject } from "cloudflare:workers";
import type { z } from "zod";
import { type Board, boardFor, listBoards, saveBoards } from "./app-object/board";
import { catalogOf } from "./app-object/catalog";
import { configFor, configOfPlayer, publicConfig } from "./app-object/config";
import { clean, holdsPeople, isClean } from "./app-object/clean";
import { type CounterChange, setByCall, setTotal, totals } from "./app-object/counter";
import { type WhichCrashes, addCrash, clearCrashes, listCrashes, markCrash, openCrashes, readCrash } from "./app-object/crash";
import { readTrials } from "./app-object/custom";
import { type PointsInput, addPoints } from "./app-object/currency";
import { HOUR, MINUTE, dateOf, windowOf } from "./app-object/day";
import { erase } from "./app-object/erase";
import { endedTests, listExperiments, testsOfPlayer } from "./app-object/experiment";
import { checkPart, exportPart, restorePart } from "./app-object/export";
import { type WhichFeedback, answerFeedback, clearFeedback, feedbackOn, feedbackPage, finishFeedback, firstUnread, guestFeedback, listFeedback, newFeedback, removeFeedback, serverFeedback, settleUnread, stopFeedback, takeUnread } from "./app-object/feedback";
import { type Asked as BondAsked, type FriendList, type FriendsOf, type Other, type Switches, endFriends, friendsEnding, friendsMode, listFriends, onlineOn, makeFriendCode, onBoardOf, relate, setSwitches, takeFriendCode, unrelate } from "./app-object/friends";
import { type InboxOf, readInbox, readUpTo, removeMessage, sendMessages, takeGift } from "./app-object/inbox";
import { type GroupAsked, type GroupsSent, groupCatalog, groupRanking, readGroups, setGroups } from "./app-object/groups";
import { confirmByServer, linkPage, listLinks, makeLink, removeLink, useLink } from "./app-object/links";
import { acceptInvite, invite, listInvites, removeInvite } from "./app-object/play-invites";
import { readCards } from "./app-object/player-cards";
import { playedTogether } from "./app-object/recent";
import { type HiddenFrom, hidePlayer, restrictPlayer } from "./app-object/hidden";
import { type Closed, countCodes, codesOf, deleteBatch, forgetMade, isGuess, listBatches, makeCodes, redeemCode, saveBatch } from "./app-object/gift-codes";
import { importEntries, importProgress } from "./app-object/import";
import { type Caller, buyItem, changeItem, consumeItem, countOwned, itemList, itemLog, itemsOf, ownersOf, wearItem, wearOutfit } from "./app-object/items";
import { readLeague, readPublicLeague } from "./app-object/league";
import { type PartLife, lives, partOf } from "./app-object/parts";
import * as made from "./app-object/creations";
import { type Opens, opensByCountry, platformsFor, platformsShown } from "./app-object/platforms";
import { guestMove, type SignIn, leave, signIn, whoLeaves } from "./app-object/signed-in";
import type { Proof } from "./app-object/sign-ins";
import { codeFits, forMail, mailText, setCode } from "./app-object/mail-code";
import { signInChanges, signInNow } from "./app-object/sign-in-setup";
import { link, linkCode, serverJoin, serverUnlink, unlink } from "./app-object/join";
import { type Holder, type Pass, callerNumber, endSecrets, endedOf, endedOfGuest, eraseGuest, guestCode, guestChoice, guestHides, guestName, guestRun, guestScores, hasGuest, readSteam, removeGuests, setGuestName, startGuest, stopSteam } from "./app-object/made";
import { type MergeInput, mergePlayers } from "./app-object/merge";
import { type CodeKind, makeCode, useCode } from "./app-object/move";
import { passkeyOptions, removePasskey, savePasskey, signInOptions, usePasskey } from "./app-object/passkey";
import { type AwayLine, type Endpoint, type Line, MORE_ROUNDS, awayNow, dueAway, dueLines, endpoint, endpoints, lastMessages, messageSent, newVersion, nextTry, queueTest, removeEndpoint, restAll, type RulesFault, rulesFailed, rulesFault, rulesHook, saveEndpoint, sendAgain, tried, triedAway } from "./app-object/outbox";
import { type NewsHow, endNews, listNews, publicNews, saveNews, setSoon, takeNews } from "./app-object/news";
import { type Connect, closeAll, closePlayers, connect, countOnline, isConnected, isOnline, keyTag, say } from "./app-object/online";
import { periodOf } from "./app-object/period";
import { AT_ONCE, SHARES, checkState, checksNames, checksOf, failedOf, firstName, letPass, noPauses, ownWording, pausesAfter, saveFailed, settleLook, startSweep, takeLooks } from "./app-object/name-check";
import { decideName, allRefused, keepName, keepNames, namesOn, putNamesBack, reportName, reportedNames } from "./app-object/player";
import { countUnusual, listUnusual, markFine } from "./app-object/unusual";
import { addSigningKey, answerProof, countProofs, endSigningKey, listProofs, proofsOn, readProof, signingKeyOf, signingKeys } from "./app-object/waiting";
import { copyOf, eventsForFile, lastEvent, lastEvents, newestPlayers, placesOf, findPlayers, removeEntry, segmentPlayers, findInSegment, withPlaces, playersOfToday } from "./app-object/person";
import { giveGoal, pointsLines, readPlayer, readProgress, readPublicProgress, removeGoal } from "./app-object/progress";
import { play } from "./app-object/play";
import { replay } from "./app-object/replay";
import { type GoalCounts, goalCounts, goalStats } from "./app-object/goal-stats";
import { retention } from "./app-object/retention";
import { startRun } from "./app-object/run";
import { type Count, chooseSegments, countOn, listSegments, segmentPage, startCount } from "./app-object/segment";
import { forgetAccounts, knownAccounts } from "./app-object/steam-deleted";
import { type Fact, type News, beforePurchase, countPurchase, purchaseCounts, purchaseNews, purchasePage, purchasesOf, refundsToAsk, sells } from "./app-object/purchases";
import { PUSH_KV, countOpened, newsReach, pushDue, pushLife, pushOf, pushStats, readPush, removeDevice, setDevice, setPush } from "./app-object/push";
import { appOfDevice, sendPush, testPush } from "./app-object/push-send";
import * as finds from "./app-object/find-match";
import { NO_SOURCES, noSources, setChildren } from "./app-object/sources";
import * as standIns from "./app-object/stand-ins";
import { countPlayers } from "./app-object/ways";
import type { ModuleCan } from "./contract";
import * as modules from "./app-object/module-rooms";
import * as rooms from "./app-object/rooms";
import { dropModule, moduleFailed, moduleHash, moduleNow, moduleOf, saveModule } from "./app-object/rules-module";
import * as cups from "./app-object/tournament";
import { socialCounts, socialOf } from "./app-object/social";
import { type KeptSteam, type SteamTask, connectSteam, disconnectSteam, hasLeft, keepSteam, leaveSteam, planSteam, putSteamBack, removalsDue, sendSteamAgain, settleSteam, steamAppOf, steamDue, steamLeaves, steamNews, steamNow, steamTold, stepSteam, valueOf, wakeSteam } from "./app-object/steam";
import { type StreakChange, changeStreak } from "./app-object/streak";
import { countCall, dayOfLog } from "./app-object/log";
import { AHEAD, type Refusal, countEvent, countLook, overBudget, type SentEvent, type Told } from "./app-object/score";
import { describeRules, dropPicture, endMarksNow, forgetRefills, noticeAt, picturesNamed, picturesSaved, readSetup, rulesOf, saveSetup } from "./app-object/setup";
import { type SaveOf, clearSaves, deleteSave, fullSaves, listSaves, putSave, readSave, saveToDelete, savesWait, toldFull } from "./app-object/saves";
import { simulate } from "./app-object/simulate";
import { actionDays, countOpen, stats } from "./app-object/stats";
import { AWAY, DAY, type Small, Store, numberOf } from "./app-object/store";
import { type Whose, decideTeamName, deleteTeam, joinTeam, leaveTeam, listTeams, readTeam, saveTeam, teamsTop } from "./app-object/team";
import { TIMERS_AT_ONCE, firstTimer, heldSince, runDue } from "./app-object/timer";
import { type FileSpot, type Part, type Spot, among, amongFriends, buckets, filePiece, periods, publicTop, publicView, top, view } from "./app-object/view";
import { sinceOf } from "./app-object/window";
import { type Actor, type App, US } from "./apps";
import { ANSWER_FIRST, featuresOn, onlyBlocked } from "./children";
import { hasModel, lookAtMessage, lookAtName, lookAtText } from "./clef";
import { testVerdict, wordsFor } from "./clef-words";
import { type Read, appsNamed, turnsOn } from "./consent";
import { looksOf, picturesOn } from "./looks";
import { playerMailOf } from "./player-mail";
import { madeForChildren, writeProfile } from "./profile";
import { connectSteamApp, letGoOfSteam, signInIdsOf, steamForAlarm, steamOff } from "./sign-in-ids";
import type { SteamAccount } from "./steam-deleted";
import { WAIT as STEAM_WAIT, isPaused, removeScore, setScore, unlock } from "./steam";
import { report } from "./report";
import { type BoardInput, type CodeBatchInput, type CrashMark, type CreationChange, type CreationDecision, type CreationQueue, type CreationsPart, type CupResult, type FeedbackInput, type FeedbackPart, type GameCrash, type ImportBatch, type ImportProgress, type MessageSend, type NameDecision, type NewsInput, type PlayerMessage, type PushChoice, type PushDevice, type NewCreation, type NewModuleRoom, type newPasskey, onlyNamesOff, type passkeyAnswer, type passkeySite, type RoomResult, type Play, type PointsPart, type SaveInput, type Setup, type Shown, type SignedInBy, type Simulate } from "./schemas";
import type { AppCalls, AppWords, RoomReport } from "./module-room-shapes";
import { MODULE_ROOMS, MOST_AHEAD_DAYS, ONLINE } from "./numbers";
import { settings } from "./settings";
import { type Away, gate, receive, setStudio, studioApps, picturesOf, studioFrom } from "./studio";
import { countReport } from "./meter";
import { copyUsage } from "./usage";
import { APP_TABLES } from "./end-dates";
import { endOf } from "./last-day";
import { type Hook, allowed, deliverAll, playerHash, secretOf, signingKey, tellFull, tellNotRemoved, tellOff, tellSteamRefused } from "./webhooks";
import { type Room, guards, percentOf, roomOf, strangersOut } from "./guard";
import { addOutsideKey, useOutsideKeys } from "./outside-keys";
import type { Reason } from "./reasons";

const SECOND = 1000;
/** The header with who connects. We write the request that has it, so none of a caller is ever in it. And the name of what a game speaks with us. */
export const CONNECT = "Connect";
export const PROTOCOL = "scoreroost";
/** In the place of the wakes in a row: the alarm sleeps because the day is full, and not because something failed. */
const FULL_DAY = -1;
/** What a reset of a test app keeps: the setup, the webhooks, and what the app used, or a reset would give a new budget. Of news and codes it keeps only what the developer made: `resetClock` puts their counts back. The module rooms stay until they heard that they end. */
const KEPT_AT_RESET = ["meta", "board", "rule", "mechanic", "extra", "config", "endpoint", "module", "usage_day", "source_day", "open_day", "visitor_day", "key_day", "news", "code_batch", "code_once", "module_room", "module_guest", "module_day"];

/** What somebody needs to post to a webhook: worker/webhooks.ts. */
const hookOf = (found: Endpoint | undefined): Hook | null => (found ? { id: found.id, url: found.url, version: found.version, changed: found.changed, oldest: found.oldest } : null);

/** The calls to the outside that one wake can still make. */
type Calls = { left: number };
const FREE_CALLS = 45; // Of 50 on the free plan. The rest is for what a sender needs before it starts, such as a token.
const ROUNDS = 20; // Of timers in one wake.
const STEAM_AT_ONCE = 6; // Calls to Steam that wait for an answer, each for another player.
const STEAM_STARTS = 10 * SECOND - STEAM_WAIT; // No call starts later than this after the first, so that Steam holds up a webhook for 10 seconds at most.
/** Where the SteamIDs wait during a restore. It starts as everything of a restore does, so its end takes them away. */
const STEAM_WAITS = "restore:steam:";
/** And the names of players and teams, which are in no copy either. */
const NAMES_WAIT = "restore:names:";

/** So that the pieces of a restore stand in the order of their numbers. */
const pieceNumber = (at: number) => String(at).padStart(5, "0");

export type { FileSpot };
export type Asked = { period?: string[]; segment?: string; creation?: string };
/** How a board shows its scores, and that they are not checked when the game sends them itself. A board without the mark says nothing of it. */
const shownOf = ({ settings }: Board, origin: string) => ({ ...looksOf(origin, "board", settings), shown: settings.shown, ...(settings.unchecked && { unchecked: true as const }) });

/** A line of the embed: a player, or a team. */
type EmbedLine = { place: number; handle: string; score: number; me?: boolean; name?: string; tag?: number; label: string };

/** One per app. It holds that app's boards, players and events, and nothing of any other app. Its name is the id of the app. */
export class AppObject extends DurableObject<Env> {
  // Fields, not methods: the Worker can call every method of this class.
  store = this.#open();
  #alarm: number | null | undefined; // Undefined until we have asked.
  #woke = 0; // When the alarm last went off.
  #wakes = 0; // How many wakes in a row got stuck. In `meta` too, because the object sleeps in between.
  #gone = false;
  #step: Room["step"] = { rows: 1000, requests: 1000, reads: 100_000 }; // Until a call brings that of the app.
  #telling = false; // A report to D1 is on its way.
  #owes = false; // One more has to go.
  #told = 0; // When the last one went.
  #copied = 0; // When the usage last went to D1. Forgotten when the object sleeps, and then the next wake copies it.
  #slowSources = new Map<string, { at: number; weeks: ReturnType<typeof retention> }>(); // The same for each source that somebody opened.
  #slow: { at: number; weeks: ReturnType<typeof retention>; goals: GoalCounts } | null = null; // Counts only, and an hour old at most.
  #platforms: { at: number; opens: Opens[] } | null = null; // The same, for a read that anybody can send.
  #summing: { done?: Promise<void> } | null = null; // The one that runs. After a reset or a wipe it is another one, or none, and the old one stops.
  #counting = 0; // When the last piece of a running count of the player segments came, by our clock. 0 when none runs.
  #turn: Promise<unknown> = Promise.resolve(); // The last of what goes one after the other: `#inTurn`.
  #pauses = noPauses(); // Until when no name is looked at: app-object/name-check.ts.
  #unread = noPauses(); // The same for messages, apart, so that one that the model cannot read shows no name unchecked.
  #titles = noPauses(); // The same for the titles of creations.
  #online: { at: number; count: number | null } | null = null; // How many players were online a moment ago.
  #toSteam = { busy: false, rest: { all: 0, scores: 0 } }; // Whether a wake sends now, and until when none does: Steam or D1 does not answer, or the app may not send.
  #mailing = new Set<string>(); // What a wake mails to the owners now. It is not written down yet, so another wake would send it again.
  #rests = new Map<PartLife, number>(); // Until when a part whose `work` failed is left alone, by our clock. The others go on.
  #wipes = 0; // Work that waited for something looks here: after a wipe there is nothing to go on with.
  /** The run for which the app stands at an earlier minute: worker/backup.ts. Whatever is written then is lost, so nothing is. Read once for each start. */
  #past = this.ctx.storage.kv.get<string>("past");
  #armed = false; // The next start of this object goes to another moment. Nothing is written then either.
  #sure = false; // Whether this start knows from D1 that it is the app of now: `#isPast`.

  #open() {
    const store = new Store(this.ctx.storage, (id) => playerHash(this.env, this.ctx.id.name!, id), this.env.AUTH_ORIGIN, (version) => signingKey(this.env, this.ctx.id.name!, version));
    store.loader = !!this.env.LOADER;
    store.sampled = () => this.ctx.waitUntil(this.#keep());
    store.left = (who) => closePlayers(this.ctx, who);
    store.isHere = (handle) => isConnected(this.ctx, handle);
    store.say = (notes) => say(this.ctx, notes);
    store.away = () => this.#past !== undefined || this.#armed;
    return store;
  }

  /** For `/health`: this object starts, and its database reads. It writes nothing, sets no alarm and counts no use. */
  ping() {
    this.ctx.storage.sql.exec("SELECT 1 FROM meta").one();
    return true;
  }

  /** With `places` the answer also says where the player stands now. It is read after the change, so the log and the rows written stay as they are. */
  async record(event: SentEvent, budget: Room, places = false) {
    return this.#spend(budget, () => {
      const said = countEvent(this.store, event, budget, this.store.now());
      return places && "scores" in said ? { ...said, scores: withPlaces(this.store, event.player, said.scores) } : said;
    });
  }

  /** Several events in one call. Each is its own change, so one that is refused stops no other. What they used is one row for all of them. */
  async recordAll(events: SentEvent[], budget: Room) {
    return this.#write(() => {
      const now = this.store.now();
      return this.store.together(now, () => events.map((event) => this.store.capped(budget.once, () => countEvent(this.store, event, budget, now))));
    }, budget);
  }

  /** A player's look, name or source, how they signed in, or that they opened the game, without a result. A `name` of null takes the name away. */
  async look(id: string, look: Small | undefined, at: number, budget: Room, name?: string | null, byPlayer = false, country?: string | null, told?: Told) {
    return this.#spend(budget, () => countLook(this.store, id, look, at, budget, this.store.now(), name, byPlayer, country, told));
  }

  /* Player names: app-object/player.ts. A name comes with an event or with `look`, or from the player in a game. */

  /** The developer's answer to one player's name. `name`: the text that they read. */
  async decideName(id: string, decision: NameDecision, budget: Room, name?: string) {
    return this.#give(decision === "keep" || decision === "allow", budget, () => decideName(this.store, id, decision, this.store.now(), name));
  }

  /** Keeps a name for one player, or lets everybody use it again. */
  async keepName(id: string, name: string, on: boolean, budget: Room) {
    return this.#give(on, budget, () => keepName(this.store, id, name, on, this.store.now()));
  }

  guestName(who: Holder) {
    this.store.call();
    return guestName(this.store, who);
  }

  async setGuestName(who: Holder, sent: { name: string | null; check: boolean }, budget: Room, country: string | null = null) {
    return this.#write(() => this.store.capped(budget.once, () => setGuestName(this.store, who, sent, budget, this.store.now(), country)), budget, sent.name === null && strangersOut(budget));
  }

  /** How far the AI check of names is. `ready`: whether it can run here. A copy without the ai binding has no model, and a test app needs none. */
  async nameChecks() {
    this.store.call();
    return { on: checksNames(this.store), ready: hasModel(this.env) || (await this.#isTest()), ...checkState(this.store) };
  }

  /** Looks at the names that are here, also at those from before the check was on. The alarm does it. */
  async checkNames(budget: Room) {
    const said = await this.#give(true, budget, () =>
      this.store.change(this.store.now(), () => {
        if (!namesOn(this.store)) return { refused: "names_off" as const };
        if (!checksNames(this.store)) return { refused: "name_check_off" as const };
        startSweep(this.store);
        return null;
      }),
    );
    return said ?? this.nameChecks();
  }

  /** The wording for texts and pictures of the developer's server, or null while it may not have any checked: worker/calls/check.ts. */
  checksCalls() {
    this.store.call();
    if (!checksOf(this.store).calls) return null;
    const own = ownWording(this.store);
    return { texts: wordsFor("texts", own.texts), pictures: wordsFor("pictures", own.pictures) };
  }

  /** From the frame of a public board, from a game that draws its own, or from the developer's server. It says nothing back. */
  async reportName(handle: string, name: string, budget: Room, server = false) {
    await this.#spend(budget, () => reportName(this.store, handle, name, budget, this.store.now(), server));
  }

  /* Teams: app-object/team.ts. */

  async saveTeam(id: string, name: string | null | undefined, budget: Room, country?: string | null) {
    return this.#spend(budget, () => saveTeam(this.store, id, name, budget, this.store.now(), country));
  }

  async joinTeam(id: string, player: string, role: "leader" | "member" | undefined, budget: Room) {
    return this.#spend(budget, () => joinTeam(this.store, id, player, role, budget, this.store.now()));
  }

  async leaveTeam(id: string, player: string) {
    return this.#write(() => leaveTeam(this.store, id, player, this.store.now()));
  }

  async deleteTeam(id: string) {
    return this.#write(() => deleteTeam(this.store, id, this.store.now()));
  }

  async decideTeamName(id: string, decision: NameDecision, budget: Room, name?: string) {
    return this.#give(decision === "keep" || decision === "allow", budget, () => decideTeamName(this.store, id, decision, this.store.now(), name));
  }

  team(id: string) {
    this.store.call();
    return readTeam(this.store, id);
  }

  teams(limit: number, from?: number) {
    this.store.call();
    return listTeams(this.store, limit, from);
  }

  reportedNames() {
    this.store.call();
    return reportedNames(this.store);
  }

  refusedNames() {
    this.store.call();
    return allRefused(this.store);
  }

  async import(batch: ImportBatch, budget: Room) {
    return this.#spend(budget, () => importEntries(this.store, batch, budget, this.store.now()));
  }

  async importProgress(batch: ImportProgress, budget: Room) {
    return this.#spend(budget, () => importProgress(this.store, batch, budget, this.store.now()));
  }

  /** `asked` is cut to the latest moment that an event can have now, by the app's clock. The answer says what it became, for the list in D1. */
  async erase(id: string, asked: number, budget: Room) {
    return this.#write(() => {
      const at = Math.min(asked, this.store.now() + AHEAD);
      const said = erase(this.store, id, at, budget, this.store.now());
      return "hash" in said ? { ...said, at } : said;
    });
  }
  /** After a deletion with `in_rooms`: whether every module room heard of it. It waits some seconds for them, and the alarm goes on after that. */
  async leftRooms(id: string) {
    await this.#heard(modules.leaving(this.store, id));
    return modules.leaving(this.store, id).length === 0;
  }
  /** Waits until these module rooms heard what waits for them, or as long as a call can. */
  async #heard(ids: string[]) {
    const wipes = this.#wipes;
    if (ids.length) await modules.within<unknown>(MODULE_ROOMS.told * SECOND, Promise.all(ids.map((id) => modules.tell(this.env, this.store, id, () => wipes !== this.#wipes))).catch(this.#notTold), null);
  }
  #notTold = (error: Error) => report({ event: "alarm_failed", job: "rooms", app: this.ctx.id.name, name: error.name, message: error.message });

  /** A guest's things go to another player: merge.ts. */
  async merge(id: string, sent: MergeInput, key: string, budget: Room) {
    return this.#spend(this.#moves(budget, budget.rows), () => mergePlayers(this.store, id, sent, key, budget, this.store.now()));
  }

  async moveCode(id: string, kind: CodeKind, budget: Room) {
    return this.#spend(budget, () => makeCode(this.store, id, kind, budget, this.store.now()));
  }

  async useMoveCode(code: string, budget: Room) {
    return this.#spend(budget, () => useCode(this.store, code, budget, this.store.now()));
  }

  /* Passkeys: app-object/passkey.ts. */

  async passkeyOptions(id: string, site: z.output<typeof passkeySite>, name: string, budget: Room) {
    return this.#spend(budget, () => passkeyOptions(this.store, id, site, name, budget, this.store.now()));
  }

  async savePasskey(id: string, sent: z.output<typeof newPasskey>["credential"], budget: Room) {
    return this.#give(true, budget, () => savePasskey(this.store, id, sent, this.store.now()));
  }

  /** Writes nothing: app-object/passkey.ts. */
  signInOptions(site: z.output<typeof passkeySite>) {
    this.store.call();
    return signInOptions(this.store, site, this.store.now());
  }

  async usePasskey(sent: z.output<typeof passkeyAnswer>["credential"], budget: Room) {
    return this.#give(true, budget, () => usePasskey(this.store, sent, this.store.now()));
  }

  async removePasskey(id: string, passkey: string) {
    return this.#write(() => removePasskey(this.store, id, passkey, this.store.now()));
  }

  async startRun(run: { player: string; board: string }, budget: Room) {
    return this.#spend(budget, () => startRun(this.store, run, budget, this.store.now()));
  }

  /* Guests that the game makes itself, for a game without a server: app-object/made.ts. */

  async startGuest(budget: Room) {
    return this.#spend(budget, () => startGuest(this.store, budget, this.store.now()));
  }

  /** On which platforms the game is opened, for its players: app-object/platforms.ts. */
  platforms(country: string): Platforms | { refused: "platforms_off" } {
    this.store.call();
    if (!platformsShown(this.store)) return { refused: "platforms_off" };
    const now = this.store.now();
    if (!this.#platforms || now < this.#platforms.at || now >= this.#platforms.at + HOUR) this.#platforms = { at: now, opens: opensByCountry(this.store, now) };
    return platformsFor(this.#platforms.opens, country);
  }
  /** A player whose proof of Google or Apple the edge has checked: app-object/signed-in.ts. */
  async signIn(sent: SignIn, budget: Room) {
    return this.#spend(this.#moves(budget, sent.server ? budget.rows : budget.strangers), () => signIn(this.store, sent, budget, this.store.now()));
  }

  /* The codes that players get by email: app-object/mail-code.ts. */

  /** Before anything is counted, so a wrong code uses up nothing. */
  codeFits(text: string, forDelete: boolean) {
    this.store.call();
    return codeFits(this.store, text, forDelete);
  }
  forMail(id: string) {
    this.store.call();
    return forMail(this.store, id);
  }
  async setMailCode(id: string, code: string, forDelete: boolean, waits: boolean) {
    return this.#write(() => setCode(this.store, mailText(id, code, forDelete), waits, this.store.now()));
  }
  /** Whether players can sign in by email. */
  takesMailCodes() {
    this.store.call();
    return !!signInNow(this.store).email;
  }

  /** The hash of the player whom this proof opens, for the list in D1, or why the proof is none. `hash` is missing when it opens nobody. */
  whoLeaves(proof: Proof, extra = false) {
    if (!extra) this.store.call();
    return whoLeaves(this.store, proof);
  }
  async leave(proof: Proof, budget: Room) {
    return this.#write(() => leave(this.store, proof, budget, this.store.now()), undefined, strangersOut(budget));
  }

  /* One account across sign-ins: app-object/join.ts. */

  async linkCode(proof: Proof, budget: Room) {
    return this.#spend(budget, () => linkCode(this.store, proof, budget, this.store.now()));
  }

  async link(proof: Proof, code: string, keep: "account" | "this" | undefined, budget: Room) {
    return this.#spend(this.#moves(budget, budget.strangers), () => link(this.store, proof, code, keep, budget, this.store.now()));
  }

  async serverJoin(id: string, proof: Proof, choice: Parameters<typeof serverJoin>[3], budget: Room) {
    return this.#spend(this.#moves(budget, budget.rows), () => serverJoin(this.store, id, proof, choice, budget, this.store.now()));
  }

  async unlink(proof: Proof, gone: string, extra = false) {
    return this.#write(() => unlink(this.store, proof, gone, this.store.now()), undefined, extra);
  }

  async serverUnlink(id: string, gone: string, newer = false) {
    return this.#write(() => serverUnlink(this.store, id, gone, newer, this.store.now()));
  }

  async guestRun(id: Holder, board: string, budget: Room) {
    return this.#spend(budget, () => guestRun(this.store, id, board, budget, this.store.now()));
  }

  async guestScores(id: Holder, sent: Parameters<typeof guestScores>[2], budget: Room) {
    return this.#spend(budget, () => guestScores(this.store, id, sent, budget, this.store.now()));
  }

  async guestCode(id: Holder, budget: Room, way?: Parameters<typeof guestCode>[4]) {
    return this.#spend(budget, () => guestCode(this.store, id, budget, this.store.now(), way));
  }

  async guestMove(sent: Parameters<typeof guestMove>[1], budget: Room) {
    return this.#spend(sent.guest === undefined ? budget : this.#moves(budget, budget.strangers), () => guestMove(this.store, sent, budget, this.store.now()));
  }

  /* `extra`: a guest takes something away while strangers are stopped (`strangersOut`). Such a call is not counted. */

  async eraseGuest(id: Holder, budget: Room) {
    return this.#write(() => eraseGuest(this.store, id, budget, this.store.now()), undefined, strangersOut(budget));
  }

  /** For a new player token: which older ones have ended. */
  endedOf(id: string) {
    this.store.call();
    return endedOf(this.store, id);
  }
  /** The same for the holder of a player secret, in one look, so that a secret that ends in between makes no token. */
  endedOfGuest(id: Holder) {
    this.store.call();
    return endedOfGuest(this.store, id);
  }
  /** Runs a read for a player token, unless the player was deleted or their secrets were ended after it was made. `ended` is missing where no token asks. */
  #asPlayer<Result>(player: string | undefined, ended: number | undefined, run: () => Result): Result | { refused: "bad_player_token" } {
    if (player === undefined || ended === undefined || endedOf(this.store, player) === ended) return run();
    this.store.call();
    return { refused: "bad_player_token" };
  }

  hasGuest(id: Holder, extra = false) {
    if (!extra) this.store.call();
    return hasGuest(this.store, id);
  }

  /* What players own and wear, and gift codes: app-object/items.ts and gift-codes.ts. `who` is a player of the developer's server or the holder of a secret. */

  async changeItem(id: string, sent: Parameters<typeof changeItem>[2], key: string, budget: Room) {
    return this.#spend(budget, () => changeItem(this.store, id, sent, key, budget, this.store.now()));
  }

  async buyItem(who: Caller, sent: Parameters<typeof buyItem>[2], key: string, budget: Room) {
    return this.#spend(budget, () => buyItem(this.store, who, sent, key, budget, this.store.now()));
  }

  async consumeItem(who: Caller, sent: Parameters<typeof consumeItem>[2], key: string, budget: Room) {
    return this.#spend(budget, () => consumeItem(this.store, who, sent, key, budget, this.store.now()));
  }

  /** To take something off waits for no budget. */
  async wearItem(who: Caller, slot: string, item: string | null, budget: Room) {
    const run = () => wearItem(this.store, who, slot, item, budget, this.store.now());
    return item === null ? this.#write(run) : this.#spend(budget, run);
  }

  async wearOutfit(who: Caller, worn: Record<string, string>, budget: Room) {
    const run = () => wearOutfit(this.store, who, worn, budget, this.store.now());
    return Object.keys(worn).length ? this.#spend(budget, run) : this.#write(run);
  }

  /** `ended`: for a player token. A page can hold one before the player's first event, and that player owns nothing. */
  itemsOf(who: Caller, ended?: number) {
    return this.#asPlayer("id" in who ? who.id : undefined, ended, () => {
      this.store.call();
      if (ended !== undefined && callerNumber(this.store, who) === undefined) return { items: [] };
      return itemsOf(this.store, who, this.store.now());
    });
  }

  /** For our page of the items. */
  itemsOwned() {
    this.store.call();
    return countOwned(this.store);
  }

  /** For an agent: numbers only. It reads every gift code that was not used. */
  itemCounts() {
    this.store.call();
    return { items_owned: countOwned(this.store), gift_codes: countCodes(this.store) };
  }

  /** For the page of the items only: it reads all that players own. */
  itemOwners() {
    this.store.call();
    return { owners: ownersOf(this.store) };
  }

  itemLog(id: string, part: Parameters<typeof itemLog>[2]) {
    this.store.call();
    return itemLog(this.store, id, part);
  }

  /** `open`: as anybody may read it. */
  itemList(open: boolean) {
    this.store.call();
    return itemList(this.store, open);
  }

  giftCodes() {
    this.store.call();
    return listBatches(this.store);
  }

  /** Which batches one player used a code of, for our page of the player. */
  codesOf(id: string) {
    this.store.call();
    return codesOf(this.store, id);
  }

  async saveGiftCodes(batch: string, sent: CodeBatchInput, budget: Room) {
    return this.#spend(budget, () => saveBatch(this.store, batch, sent, budget, this.store.now()));
  }

  async makeGiftCodes(batch: string, count: number, key: string, budget: Room) {
    return this.#spend(budget, () => makeCodes(this.store, batch, count, key, budget, this.store.now()));
  }

  async deleteGiftCodes(batch: string) {
    return this.#write(() => deleteBatch(this.store, batch, this.store.now()));
  }

  isGuess(who: Caller, code: string, key: string) {
    this.store.call();
    return isGuess(this.store, who, code, key, this.store.now());
  }

  /** Only worker/gift-code-tries.ts calls it, which counts the wrong codes. */
  async redeemCode(who: Caller, code: string, closed: Closed, key: string, budget: Room) {
    return this.#spend(budget, () => redeemCode(this.store, who, code, closed, key, budget, this.store.now()));
  }

  /* What players write to the developer: app-object/feedback.ts. */

  async feedback(id: string, { occurred_at, ...sent }: FeedbackInput & { occurred_at: number }, key: string, budget: Room) {
    return this.#spend(budget, () => serverFeedback(this.store, id, sent, occurred_at, key, budget, this.store.now()));
  }

  async guestFeedback(who: Holder, sent: FeedbackInput, key: string, budget: Room) {
    return this.#spend(budget, () => guestFeedback(this.store, who, sent, key, budget, this.store.now()));
  }

  listFeedback(who: { id: string } | { holder: Holder }) {
    this.store.call();
    return listFeedback(this.store, who, this.store.now());
  }

  async removeFeedback(who: { id: string } | { holder: Holder }, id: string, extra = false) {
    return this.#write(() => removeFeedback(this.store, who, id, this.store.now()), undefined, extra);
  }

  feedbackPage(part: FeedbackPart) {
    this.store.call();
    return feedbackPage(this.store, part, this.store.now());
  }

  /** To take it back gives the message its time again. */
  async finishFeedback(id: string, done: boolean, budget: Room) {
    return this.#give(!done, budget, () => finishFeedback(this.store, id, done, this.store.now()));
  }

  async clearFeedback(which: WhichFeedback) {
    return this.#write(() => clearFeedback(this.store, which, this.store.now()));
  }

  async stopFeedback(id: string, stop: boolean, budget: Room) {
    return this.#give(!stop, budget, () => stopFeedback(this.store, id, stop, this.store.now()));
  }

  /** The one answer of the developer to a message. */
  async answerFeedback(id: string, text: string, budget: Room) {
    return this.#spend(budget, () => answerFeedback(this.store, id, text, budget, this.store.now()));
  }

  /* Messages to players and news: app-object/inbox.ts and app-object/news.ts. */

  /** `language`: the one that the game shows now, or null. */
  readInbox(who: InboxOf, language: string | null) {
    this.store.call();
    return readInbox(this.store, who, language, this.store.now());
  }
  /** Without `to`, everything up to now. */
  async readUpTo(who: InboxOf, to: number | undefined, budget: Room) {
    return this.#spend(budget, () => readUpTo(this.store, who, to, budget, this.store.now()));
  }
  async removeMessage(who: InboxOf, id: number, extra = false) {
    return this.#write(() => removeMessage(this.store, who, id, this.store.now()), undefined, extra);
  }
  async takeGift(who: InboxOf, id: number, budget: Room) {
    return this.#spend(budget, () => takeGift(this.store, who, id, budget, this.store.now()));
  }
  async takeNews(who: InboxOf, id: number, budget: Room) {
    return this.#spend(budget, () => takeNews(this.store, who, id, budget, this.store.now()));
  }
  async sendMessages(sent: MessageSend, key: string, budget: Room) {
    const pictures = await this.#pictured(sent.message);
    return this.#spend(budget, () => sendMessages(this.store, sent, key, pictures, budget, this.store.now()));
  }

  listNews() {
    this.store.call();
    return listNews(this.store, this.store.now());
  }
  /** News for everybody, for a page that has a public key and knows no player. */
  publicNews(language: string | null) {
    this.store.call();
    return publicNews(this.store, language, this.store.now());
  }
  /** With `id` it changes one that is there. `key`: the same call again makes no second one. */
  async saveNews(sent: NewsInput, how: NewsHow, budget: Room) {
    const pictures = await this.#pictured(sent.message);
    return this.#spend(budget, () => saveNews(this.store, sent, how, pictures, budget, this.store.now()));
  }
  async endNews(id: number) {
    return this.#write(() => endNews(this.store, id, this.store.now()));
  }

  /* What rings on devices: app-object/push.ts. */

  readPush(who: InboxOf) {
    this.store.call();
    return readPush(this.store, who);
  }
  /** A no goes through in every case. `closed`: why the app takes nothing else now. */
  async setPush(who: InboxOf, sent: PushChoice, budget: Room, closed: Reason | null = null) {
    return this.#write(() => setPush(this.store, who, sent, budget, this.store.now(), closed), budget);
  }
  async setDevice(who: InboxOf, sent: PushDevice, budget: Room) {
    if (!pushOf(this.store)) return { refused: "part_off" as const, part: "push" as const };
    const found = await appOfDevice(this.env, this.ctx.id.name!, this.store, sent);
    return "refused" in found ? found : this.#spend(budget, () => setDevice(this.store, who, sent, found.app, budget, this.store.now()));
  }
  async removeDevice(who: InboxOf, id: string, extra = false) {
    return this.#write(() => removeDevice(this.store, who, id, this.store.now()), undefined, extra);
  }
  async countOpened(holder: Holder, sent: { news: number } | { kind: string }, budget: Room) {
    return this.#spend(budget, () => countOpened(this.store, holder, sent, budget, this.store.now()));
  }
  /** The public key that a page hands to the browser. */
  async pushKey() {
    this.store.call();
    const push = pushOf(this.store);
    if (!push) return { refused: "part_off" as const, part: "push" as const };
    const [key] = push.web ? await useOutsideKeys(this.env.DB, this.ctx.id.name!, "web_push") : [];
    // The save makes the key. When that failed, the next save makes it.
    return key ? { key: key.ids.public_key! } : { refused: "part_off" as const, part: "push" as const, message: "Push in browsers is off. Turn on `web` in `messages.push` of the setup, or save the setup again if it's on already." };
  }
  /** Rings now on the devices of one player. */
  async testPush(id: string, device: string | undefined, budget: Room, group: string | null = null) {
    this.store.call();
    const over = overBudget(this.store, budget, this.store.now());
    const wipes = this.#wipes;
    if (over) return over;
    const said = await testPush(this.env, this.ctx.id.name!, this.store, id, device, group, () => wipes !== this.#wipes);
    if (wipes === this.#wipes) await this.#keep(); // A key that works again brings what waited for it.
    return said;
  }
  pushStats(days: number) {
    this.store.call();
    return pushStats(this.store, days);
  }
  /** Before news goes out: how many it reaches. */
  newsReach() {
    this.store.call();
    return newsReach(this.store);
  }

  /** The uploaded pictures of a message that this app has: D1 knows them. */
  async #pictured(message?: PlayerMessage) {
    const named = message ? picturesOn({ icon: message.icon, banner: message.picture }) : [];
    return named.length ? picturesOf(this.env.DB, this.ctx.id.name!, named) : [];
  }

  /* What players build and share: app-object/creations.ts. A key or a secret decided before who asks. `extra`: a call that is not in the count, because one before it was. */

  /** `at`: when the developer's server took it. A game has no say in it. */
  async publishCreation(who: made.Who, sent: NewCreation, key: string, budget: Room, at?: number) {
    return this.#spend(budget, () => made.publish(this.store, who, key, sent, at ?? this.store.now(), budget, this.store.now()));
  }
  async changeCreation(who: made.Who, code: string, sent: CreationChange, budget: Room) {
    return this.#spend(budget, () => made.change(this.store, who, code, sent, budget, this.store.now()));
  }
  /** The line for the deleted list of D1. The caller writes it there first, and then calls `removeCreation`. */
  creationToDelete(who: made.Who, code: string, extra = false) {
    if (!extra) this.store.call();
    return made.creationToDelete(this.store, who, code, this.store.now());
  }
  /** For the developer, who deletes by code. */
  makerOfCreation(code: string) {
    this.store.call();
    return made.makerOf(this.store, code);
  }
  async removeCreation(who: made.Who, code: string, extra = false) {
    return this.#write(() => made.removeOne(this.store, who, code, this.store.now()), undefined, extra);
  }
  async hideCreation(who: made.Who, code: string, hidden: boolean, budget: Room, extra = false) {
    const run = () => made.setHiddenByMaker(this.store, who, code, hidden, budget, this.store.now());
    return hidden ? this.#write(run, undefined, extra) : this.#spend(budget, run);
  }
  async playCreation(who: made.Who, code: string, budget: Room) {
    return this.#spend(budget, () => made.play(this.store, who, code, budget, this.store.now()));
  }
  async likeCreation(who: made.Who, code: string, liked: boolean, budget: Room, extra = false) {
    const run = () => made.like(this.store, who, code, liked, budget, this.store.now());
    return liked ? this.#spend(budget, run) : this.#write(run, undefined, extra);
  }
  async reportCreation(who: made.Who, code: string, reason: CreationReason, budget: Room) {
    return this.#spend(budget, () => made.reportCreation(this.store, who, code, reason, budget, this.store.now()));
  }
  /** The list for everybody. No answer has an id of the developer's. */
  creations(part: CreationsPart) {
    this.store.call();
    return made.listOpen(this.store, part);
  }
  /** Lists of one player. `mine` and `marks` are a right, and also there while creations are off. */
  creationsOf(who: made.Who, of: "mine" | "friends" | "marks") {
    this.store.call();
    return of === "mine" ? made.listMine(this.store, who) : of === "friends" ? made.listFriendCreations(this.store, who) : made.listMarks(this.store, who);
  }
  /** One with its content, for everybody, or with `who` also for its maker. */
  openCreation(code: string, who?: made.Who) {
    this.store.call();
    return made.openOne(this.store, code, who);
  }
  /** For the developer: what a person has to look at, one with its content, and the decision. */
  creationQueue(part: CreationQueue) {
    this.store.call();
    return made.listQueue(this.store, part);
  }
  creation(code: string) {
    this.store.call();
    return made.readCreation(this.store, code);
  }
  async decideCreation(code: string, sent: CreationDecision, budget: Room) {
    return this.#give(sent.decision === "keep", budget, () => made.decideCreation(this.store, code, sent, budget, this.store.now()));
  }
  async stopCreations(id: string, stop: boolean, budget: Room) {
    return this.#give(!stop, budget, () => made.stopCreations(this.store, id, stop, this.store.now()));
  }
  /** Only the counts, for the pages and an agent. */
  creationCounts() {
    this.store.call();
    return made.creationCounts(this.store);
  }

  /** `from` and `to` are by the app's clock. One part of the guests in a call: the caller asks again while `more` is true. */
  async removeGuests(sent: Parameters<typeof removeGuests>[1]) {
    return this.#write(() => removeGuests(this.store, sent, this.store.now()));
  }

  /* Game saves: app-object/saves.ts. */

  /** `at`: when the developer's server took the save. A game has no say in it. */
  async putSave(who: SaveOf, slot: string, sent: SaveInput, budget: Room, at?: number) {
    return this.#spend(budget, () => putSave(this.store, who, slot, sent, at ?? this.store.now(), budget, this.store.now()));
  }

  saves(who: SaveOf) {
    this.store.call();
    return listSaves(this.store, who);
  }

  readSave(who: SaveOf, slot: string) {
    this.store.call();
    return readSave(this.store, who, slot);
  }

  saveToDelete(who: SaveOf, slot: string, extra = false) {
    if (!extra) this.store.call();
    return saveToDelete(this.store, who, slot, this.store.now());
  }

  async deleteSave(who: SaveOf, slot: string, upto: number, extra = false) {
    return this.#write(() => deleteSave(this.store, who, slot, upto, this.store.now()), undefined, extra);
  }

  async savesWait() {
    return savesWait(this.store, this.store.now());
  }

  async clearSaves() {
    return this.#write(() => clearSaves(this.store, this.store.now()));
  }

  /* Friends, followers and blocks: app-object/friends.ts. `last`: a game takes something away or blocks somebody after its part of the day is used up, as `extra` above. */

  friends(who: FriendsOf, list: FriendList, from: number) {
    this.store.call();
    return listFriends(this.store, who, list, from, this.store.now(), undefined, (handle) => isOnline(this.ctx, handle));
  }

  /* Online status: app-object/online.ts. */

  /** For this one call only: a connection cannot come over a method. worker/calls/online.ts writes the whole request, and nobody else reaches it. */
  override async fetch(request: Request) {
    if (this.#gone) throw new Error("This app was deleted.");
    this.store.call();
    const said = connect(this.ctx, this.store, JSON.parse(request.headers.get(CONNECT)!) as Connect);
    if ("refused" in said) return Response.json(said, { status: 422 });
    return new Response(null, { status: 101, webSocket: said.client, headers: { "Sec-WebSocket-Protocol": PROTOCOL } });
  }
  /** A ping is answered without us. Anything else is not for us, and would wake the object each time. */
  override webSocketMessage(socket: WebSocket) {
    socket.serializeAttachment(null);
    socket.close(1008);
  }
  // Nothing to do or to write down: who is online is who has a connection now.
  override webSocketClose() {}
  override webSocketError() {}

  /** Closes the connections that came with one public key, or all: what the Worker stopped in D1. The rooms of the app hear of it too. */
  async closeOnline(key?: string) {
    closeAll(this.ctx, key === undefined ? undefined : keyTag(key));
    // Only the developer's server lets somebody into a module room, so a public key says nothing about one.
    if (key === undefined && !this.#gone && !this.store.away() && modules.hasRooms(this.store)) {
      this.store.change(this.store.now(), () => modules.endThem(this.store));
      this.#sendWords();
      await this.#keep();
    }
    if (this.#gone || this.store.away() || !this.store.extras || !rulesOf(this.store).rooms.length) return;
    this.store.change(this.store.now(), () => rooms.closeRooms(this.store, key));
    this.#sendWords();
  }

  /* Rooms: app-object/rooms.ts. First what a game and the developer's server ask. */

  async makeRoom(who: Holder, sent: { kind: string; data?: object | null }, key: string | null, budget: Room) {
    return this.#spend(budget, () => rooms.makeRoom(this.store, who, sent, key, budget, this.store.now()));
  }

  async joinRoom(who: Holder, by: { code?: string; match?: string }, budget: Room) {
    return this.#spend(budget, () => rooms.joinRoom(this.store, who, by, budget, this.store.now()));
  }

  async leaveRoom(who: Holder, room: string) {
    return this.#write(() => rooms.leaveRoom(this.store, who, room, this.store.now()));
  }

  listRooms(who: Holder) {
    this.store.call();
    return rooms.listRooms(this.store, who);
  }

  async findMatch(who: Holder, sent: { kind: string; fields?: Record<string, string> }, key: string | null, budget: Room) {
    return this.#spend(budget, () => finds.findMatch(this.store, who, sent, key, budget, this.store.now()));
  }

  /* What players leave behind for others: app-object/stand-ins.ts. */

  /** Before the developer's rules are asked: whether this can be saved at all, and where to ask. `module`: which version of theirs judges in place of the webhook. */
  mayLeave(who: { holder: Holder }, kind: string) {
    this.store.call();
    const may = standIns.mayLeave(this.store, who, kind);
    return "refused" in may ? may : { module: moduleHash(this.store) ?? null, hook: this.rulesHook(), asked: Date.now() };
  }

  async leaveBehind(who: { id: string } | { holder: Holder }, kind: string, left: standIns.Left, budget: Room, asked?: number) {
    return this.#spend(budget, () => standIns.leaveBehind(this.store, who, kind, left, budget, this.store.now(), asked));
  }

  async takeBack(who: { id: string } | { holder: Holder }, kind: string) {
    return this.#write(() => standIns.takeBack(this.store, who, kind, this.store.now()));
  }

  offer(who: Holder, kind: string) {
    this.store.call();
    return standIns.offer(this.store, who, kind);
  }

  async against(who: Holder, sent: { kind: string; stand_in: string }, key: string | null, budget: Room) {
    return this.#spend(budget, () => standIns.against(this.store, who, sent, key, budget, this.store.now()));
  }

  async leaveHouse(kind: string, name: string, left: Parameters<typeof standIns.leaveHouse>[3], budget: Room) {
    return this.#spend(budget, () => standIns.leaveHouse(this.store, kind, name, left, budget, this.store.now()));
  }

  async dropHouse(kind: string, name: string) {
    return this.#write(() => standIns.dropHouse(this.store, kind, name, this.store.now()));
  }

  listHouse(kind: string) {
    this.store.call();
    return standIns.listHouse(this.store, kind);
  }

  async stopFinding(who: Holder, kind: string) {
    return this.#write(() => finds.stopFinding(this.store, who, kind, this.store.now()));
  }

  ratings(who: { id: string } | { holder: Holder }) {
    this.store.call();
    return rooms.ratingsOf(this.store, who);
  }

  async resetRating(id: string, ladder: string, budget: Room) {
    return this.#spend(budget, () => rooms.startAgain(this.store, id, ladder, budget, this.store.now()));
  }

  async serverRoom(sent: Parameters<typeof rooms.serverRoom>[1], budget: Room) {
    return this.#spend(budget, () => rooms.serverRoom(this.store, sent, budget, this.store.now()));
  }

  serverRooms(asked: Parameters<typeof rooms.serverRooms>[1]) {
    this.store.call();
    return rooms.serverRooms(this.store, asked);
  }

  roomFor(room: string) {
    this.store.call();
    return rooms.roomFor(this.store, room);
  }

  seatFor(room: string, player: string) {
    this.store.call();
    return rooms.seatFor(this.store, room, player);
  }

  async answerRoom(room: string, result: RoomResult | null, budget: Room) {
    return this.#spend(budget, () => rooms.answerRoom(this.store, room, result, budget, this.store.now()));
  }

  async closeRoom(room: string) {
    return this.#write(() => rooms.closeRoom(this.store, room, this.store.now()));
  }

  /** Before `wipe`: ends what the rooms still keep, some at a time: worker/live.ts. */
  async endRecords(after: string) {
    if (this.#gone || (await this.#isPast())) return null; // Nothing is left, or these are the rooms of an earlier day.
    const own = "module ";
    const next = after.startsWith(own) ? null : await rooms.endRecords(this.env, this.ctx.id.name!, this.store, after);
    if (next !== null || !modules.hasRooms(this.store)) return next;
    const last = await modules.endRooms(this.env, this.store, after.startsWith(own) ? after.slice(own.length) : "");
    return last === null ? null : own + last;
  }

  /* Rooms that the developer's module runs: app-object/module-rooms.ts. What the calls and the rooms ask stands in worker/module-room-shapes.ts. */

  async openModuleRoom(sent: NewModuleRoom, budget: Room): ReturnType<AppCalls["openModuleRoom"]> {
    const said = await this.#spend(budget, () => modules.makeRoom(this.store, sent, budget, this.store.now()));
    if ("refused" in said) return said;
    const { id, opened, ...made } = said;
    const no = opened ? null : await modules.openRoom(this.env, this.ctx.id.name!, this.store, id, sent, (run) => this.#write(run));
    return no ?? made;
  }

  async moduleRoomTicket(key: string, player: string, budget: Room): ReturnType<AppCalls["moduleRoomTicket"]> {
    const behind = modules.followsFirst(this.store, key);
    if (behind) await this.#heard([behind]); // Or a new page would meet a room with the older rules.
    return this.#spend(budget, () => modules.ticketFor(this.store, key, player, this.store.now()));
  }

  async cutModuleRoom(key: string, player: string, gone: boolean): ReturnType<AppCalls["cutModuleRoom"]> {
    const said = await this.#write(() => modules.cutRoom(this.store, key, player, gone, this.store.now()));
    if ("refused" in said) return said;
    if (said.room === null) return { told: true };
    await this.#heard([said.room]);
    return { told: !modules.waitsIn(this.store, said.room, player) };
  }

  async endModuleRoom(key: string): ReturnType<AppCalls["endModuleRoom"]> {
    const said = await this.#write(() => modules.endRoom(this.store, key, this.store.now()));
    if ("refused" in said) return said;
    await this.#heard([said.room]);
    return { told: !modules.hasRoom(this.store, said.room) };
  }

  async moduleRoomPlace(key: string): ReturnType<AppCalls["moduleRoomPlace"]> {
    this.store.call();
    return modules.roomPlace(this.store, key);
  }

  async moduleRooms(): ReturnType<AppCalls["moduleRooms"]> {
    this.store.call();
    return modules.roomCounts(this.store);
  }

  async followModule() {
    return this.#write(() => modules.followRooms(this.store, this.store.now()));
  }

  async moduleRoomReport(room: string, used: RoomReport): ReturnType<AppWords["moduleRoomReport"]> {
    return this.#write(() => modules.report(this.store, room, used, this.store.now()));
  }

  /** Null makes the room throw its result away, so an app that is not the one of now never says it. */
  async moduleRoomHook(room: string): ReturnType<AppWords["moduleRoomHook"]> {
    if (this.#gone || (await this.#isPast()) || this.store.away()) throw new Error(AWAY);
    this.store.call();
    const said = modules.hookFor(this.store, room);
    return said && said !== "later" ? { hook: hookOf(said.hook) } : said;
  }

  roomNumbers() {
    this.store.call();
    return { ...rooms.roomNumbers(this.store), ladders: rooms.ladderNumbers(this.store) };
  }

  /** Whether a player may connect to a room. The answer goes to the room in a request of our own, and nobody else reaches it. */
  enterRoom(pass: Pass, room: string, stop?: rooms.Full) {
    this.store.call();
    return rooms.enterRoom(this.store, pass, room, this.store.now(), stop);
  }

  /* And what a room and the line ask: worker/live-room.ts and worker/match-line.ts. */

  async enterLine(pass: Pass, kind: string, budget: Room) {
    return this.#spend(budget, () => rooms.enterLine(this.store, pass, kind, budget, this.store.now()));
  }

  async roomFromLine(kind: string, group: Parameters<typeof rooms.roomFromLine>[2], budget: Room, fields: Record<string, string> = {}) {
    return this.#spend(budget, () => rooms.roomFromLine(this.store, kind, group, budget, this.store.now(), fields));
  }

  async roomStarts(room: string, met: number[]) {
    return this.#write(() => rooms.roomStarts(this.store, room, met, this.store.now()));
  }

  async roomReport(room: string, used: rooms.Use, budget: Room) {
    return this.#spend(budget, () => rooms.roomReport(this.store, room, used, budget, this.store.now()));
  }

  async roomOver(room: string, verdict: Parameters<typeof rooms.roomOver>[2], away: number[], used: rooms.Use, budget: Room) {
    return this.#spend(budget, () => rooms.roomOver(this.store, room, verdict, away, used, budget, this.store.now()));
  }

  async unseat(room: string, seats: { seat: number; ban: boolean }[]) {
    return this.#write(() => rooms.unseat(this.store, room, seats, this.store.now()));
  }

  async roomTurn(room: string, turn: { seats: number[]; ends: number | null }, tell: number[]) {
    return this.#write(() => rooms.roomTurn(this.store, room, turn, tell, this.store.now()));
  }

  /** The webhook that judges the matches with `referee: "rules"`, for a room that asks it by itself: worker/ask-rules.ts. */
  rulesHook(): Hook | null {
    this.store.call();
    return hookOf(rulesHook(this.store));
  }

  async rulesFailed(id: string, fault: RulesFault) {
    return this.#write(() => this.store.change(this.store.now(), () => rulesFailed(this.store, id, fault)));
  }

  /* The module that judges in place of the webhook: app-object/rules-module.ts. Whether this copy can run it is asked before, in worker/calls/rules-module.ts. */

  rulesModule(): ModuleLine | null {
    this.store.call();
    return moduleOf(this.store);
  }

  /** Its code, for the Worker that runs it and for nobody else. Null when another one is there by now. */
  moduleCode(hash: string) {
    this.store.call();
    return moduleNow(this.store, hash)?.code ?? null;
  }

  async saveModule(code: string, can: ModuleCan, budget: Room) {
    return this.#give(true, budget, () => saveModule(this.store, code, can));
  }

  async dropModule() {
    return this.#write(() => dropModule(this.store));
  }

  async moduleFailed(hash: string, because: string) {
    return this.#write(() => moduleFailed(this.store, hash, because));
  }

  async roomRemind(room: string, seats: { seat: number; here: boolean }[], began: number, ends: number, now: number) {
    return this.#write(() => rooms.roomRemind(this.store, room, seats, began, ends, now));
  }

  async rematch(room: string, seats: number[], budget: Room) {
    return this.#spend(budget, () => rooms.rematch(this.store, room, seats, budget, this.store.now()));
  }

  /*
   * Tournaments: app-object/tournament.ts. `who`: the developer's server for a player, or whoever holds the secret of one. `reader`: the server, or a game with the public key and perhaps a player token.
   * Who leaves passes a full limit, and so does a stop.
   */

  listCups(reader: cups.CupReader) {
    this.store.call();
    return cups.listCups(this.store, reader);
  }

  readCup(id: string, asked: { from: number; round?: number }, reader: cups.CupReader) {
    this.store.call();
    return cups.readCupPage(this.store, id, asked, reader);
  }

  roomsOfCup(id: string, match: string) {
    this.store.call();
    return cups.roomsOfCup(this.store, id, match);
  }

  cupCounts() {
    this.store.call();
    return cups.cupCounts(this.store);
  }

  cupsOf(player: string) {
    this.store.call();
    return cups.cupsOf(this.store, player);
  }

  async joinCup(who: Caller, id: string, budget: Room) {
    return this.#spend(budget, () => cups.joinCup(this.store, who, id, budget, this.store.now()));
  }

  async leaveCup(who: Caller, id: string) {
    return this.#write(() => cups.leaveCup(this.store, who, id, this.store.now()));
  }

  async readyCup(who: Holder, id: string, match: string, budget: Room) {
    return this.#spend(budget, () => cups.readyCup(this.store, who, id, match, budget, this.store.now()));
  }

  async resultOfMatch(id: string, match: string, said: CupResult, budget: Room) {
    return this.#spend(budget, () => cups.resultOfMatch(this.store, id, match, said, budget, this.store.now()));
  }

  async stopCup(id: string) {
    return this.#write(() => cups.stopCup(this.store, id, this.store.now()));
  }

  /** How many players are online. Kept for a minute, so that nobody sees one player come or go by asking often. */
  onlineCount(): Refusal | { online: number | null } {
    this.store.call();
    if (!onlineOn(this.store)) return { refused: "online_off" };
    if (!this.#online || Date.now() - this.#online.at >= ONLINE.kept * SECOND) this.#online = { at: Date.now(), count: countOnline(this.ctx) };
    return { online: this.#online.count };
  }

  async relate(who: FriendsOf, other: Other, asked: BondAsked, budget: Room, last = false) {
    return this.#write(() => this.store.capped(budget.once, () => relate(this.store, who, other, asked, budget, this.store.now(), last)), budget, last);
  }

  async unrelate(who: FriendsOf, other: Other, budget: Room, last = false) {
    return this.#write(() => unrelate(this.store, who, other, budget, this.store.now(), last), budget, last);
  }

  async setSwitches(who: FriendsOf, sent: Switches, budget: Room, last = false) {
    return this.#write(() => this.store.capped(budget.once, () => setSwitches(this.store, who, sent, budget, this.store.now())), budget, last);
  }

  async friendCode(who: FriendsOf, budget: Room) {
    return this.#spend(budget, () => makeFriendCode(this.store, who, budget, this.store.now()));
  }

  async takeFriendCode(who: FriendsOf, code: string, budget: Room) {
    return this.#spend(budget, () => takeFriendCode(this.store, who, code, budget, this.store.now()));
  }

  /*
   * Invites to play, invite links, groups, player cards and recent players: app-object/play-invites.ts, links.ts, groups.ts, player-cards.ts and recent.ts.
   * `last` as above. The address of a link has the id of this app, and nothing else here comes from the caller but what the schemas let through.
   */

  playInvites(who: FriendsOf) {
    this.store.call();
    return listInvites(this.store, who, this.store.now());
  }

  async invite(who: FriendsOf, other: Other, data: object | null, budget: Room) {
    return this.#spend(budget, () => invite(this.store, who, other, data, budget, this.store.now()));
  }

  async acceptInvite(who: FriendsOf, other: Other, budget: Room) {
    return this.#spend(budget, () => acceptInvite(this.store, who, other, budget, this.store.now()));
  }

  async removeInvite(who: FriendsOf, other: Other, last = false) {
    return this.#write(() => removeInvite(this.store, who, other, this.store.now()), undefined, last);
  }

  inviteLinks(who: FriendsOf) {
    this.store.call();
    return listLinks(this.store, who, this.ctx.id.name!, this.store.now());
  }

  async makeInviteLink(who: FriendsOf, data: object | null, budget: Room) {
    return this.#spend(budget, () => makeLink(this.store, who, data, this.ctx.id.name!, budget, this.store.now()));
  }

  async removeInviteLink(who: FriendsOf, code: string, last = false) {
    return this.#write(() => removeLink(this.store, who, code, this.store.now()), undefined, last);
  }

  async useInviteLink(who: FriendsOf, code: string, budget: Room) {
    return this.#spend(budget, () => useLink(this.store, who, code, budget, this.store.now()));
  }

  /** What the page of a link shows: worker/link-page.ts. All of it is public. */
  linkPage(code: string) {
    this.store.call();
    const page = linkPage(this.store, code, this.store.now());
    return page ? { ...page, privacy_url: noticeAt(this.store) } : { refused: "wrong_invite_code" as const };
  }

  async confirmReferral(id: string, budget: Room) {
    return this.#spend(budget, () => confirmByServer(this.store, id, budget, this.store.now()));
  }

  groups(who: FriendsOf) {
    this.store.call();
    return readGroups(this.store, who);
  }

  async setGroups(who: FriendsOf, sent: GroupsSent, budget: Room, last = false) {
    return this.#write(() => this.store.capped(budget.once, () => setGroups(this.store, who, sent, budget, this.store.now())), budget, last);
  }

  /** How many invites, links, referrals and players in groups there are, for our pages and an agent: app-object/social.ts. */
  socialCounts() {
    this.store.call();
    return socialCounts(this.store, this.store.now());
  }
  socialOf(id: string) {
    this.store.call();
    return socialOf(this.store, id, this.store.now());
  }

  /** The kinds of groups that are on, for `groups` of the catalog. */
  groupCatalog() {
    this.store.call();
    return groupCatalog(this.store);
  }

  /** A board inside one group. A read with a player token has the player in `asked` and `ended` from the token, and `open` is true. `rows`: `groups` of the room. */
  groupRanking(key: string, period: string[] | undefined, asked: GroupAsked, rows: number, ended?: number) {
    return this.#asPlayer(asked.player, ended, () => this.#read(key, { period }, (board, part) => groupRanking(this.store, board, part, asked, rows, this.store.now()), asked.open));
  }

  /** The cards of players: by the developer's ids for a server, and by handles for the player of a token. */
  playerCards(names: string[], viewer: string | null, ended?: number) {
    return this.#asPlayer(viewer ?? undefined, ended, () => {
      this.store.call();
      return readCards(this.store, viewer, names, this.store.now());
    });
  }

  async playedTogether(ids: string[], budget: Room) {
    return this.#spend(budget, () => playedTogether(this.store, ids, budget, this.store.now()));
  }

  /** The board of one player and their friends, or those whom they follow, with places among them. It reads one entry for each of them. `open`: for the player's token, on a public board only. */
  friendsBoard(key: string, asked: Asked, player: string, of: "friends" | "following", open: boolean, ended?: number) {
    return this.#asPlayer(player, ended, () => this.#read(
      key,
      asked,
      (board, part) => {
        if (!friendsMode(this.store)) return { refused: "friends_off" as const };
        return { board: key, ...shownOf(board, this.store.origin), period: part.periods, ...amongFriends(this.store, board, part, player, onBoardOf(this.store, player, of), open) };
      },
      open,
    ));
  }

  /** `closed` says why the app is closed. Then nobody is shown to more people than before. */
  async hide(id: string, from: HiddenFrom, budget: Room, closed: Reason | null = null, byPlayer = false) {
    return this.#write(() => hidePlayer(this.store, id, from, budget, this.store.now(), closed, byPlayer));
  }

  /** The developer only keeps a player, or goes on: app-object/hidden.ts. */
  async restrict(id: string, on: boolean, budget: Room) {
    return this.#give(!on, budget, () => restrictPlayer(this.store, id, on, this.store.now()));
  }

  /* What each secret key did: worker/key-use.ts counts it. The days are those of our clock, as for the usage. */

  async countKey(day: string, key: string, kind: KeyKind, times: number) {
    return this.#write(() => this.store.change(this.store.now(), () => void this.store.all(`INSERT INTO key_day (day, key, ${kind}) VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET ${kind} = ${kind} + ?3`, day, key, times)));
  }

  keyUse() {
    this.store.call();
    return this.store.all<KeyUses["days"][number]>("SELECT day, key, reads, lists, writes, deletions, refused FROM key_day ORDER BY day DESC, key");
  }

  /** Ends all secrets of a player in a game: app-object/made.ts. */
  async endSecrets(id: string) {
    return this.#write(() => endSecrets(this.store, id, this.store.now()));
  }

  async removeEntry(id: string, board: string, period: string, creation?: string, version?: number) {
    return this.#write(() => removeEntry(this.store, id, board, period, this.store.now(), creation, version));
  }

  /* Unusual scores: app-object/unusual.ts. */

  unusual(key: string) {
    return this.#read(key, null, (board) => ({ board: key, ...shownOf(board, this.store.origin), list: listUnusual(this.store, board) }));
  }
  /** Only the counts, for an agent. */
  unusualCounts() {
    this.store.call();
    return countUnusual(this.store);
  }
  /** It takes a mark away, so it needs no room in the day. */
  async markFine(id: string, board: string, period: string) {
    return this.#write(() => markFine(this.store, id, board, period, this.store.now()));
  }

  /* Scores that wait for a yes: app-object/waiting.ts. Only `proof` answers a proof, and only the developer's server asks for it. */

  proofs(board?: string) {
    this.store.call();
    return listProofs(this.store, this.store.now(), board);
  }
  proof(id: string) {
    this.store.call();
    return readProof(this.store, id, this.store.now());
  }
  /** For the page of a board. */
  waiting(key: string) {
    return this.#read(key, null, (board) => proofsOn(this.store, board, this.store.now()));
  }
  /** Only the counts, for an agent. */
  proofCounts() {
    this.store.call();
    return countProofs(this.store, this.store.now());
  }
  async answerProof(id: string, ok: boolean, budget: Room) {
    return this.#spend(budget, () => answerProof(this.store, id, ok, budget, this.store.now()));
  }

  /** Gives a player a goal by hand, up to a level: app-object/progress.ts. */
  async giveGoal(id: string, goal: string, level: number, key: string, budget: Room) {
    return this.#spend(budget, () => giveGoal(this.store, id, goal, level, key, budget, this.store.now()));
  }

  /** Takes a goal back from a player: app-object/progress.ts. */
  async removeGoal(id: string, goal: string) {
    return this.#write(() => removeGoal(this.store, id, goal, this.store.now()));
  }

  async saveBoards(boards: BoardInput[], check: boolean, budget: Room) {
    return this.#forWhom({ boards }, async () => {
      const [, pictures] = await this.#named({ boards });
      return this.#give(true, budget, () => saveBoards(this.store, boards, check, this.store.now(), false, pictures));
    });
  }

  boards() {
    this.store.call();
    return listBoards(this.store);
  }

  /** Where players find the privacy notice of this app, for its public pages. */
  privacyUrl() {
    this.store.call();
    return noticeAt(this.store);
  }

  /** What the sign-in page of this app shows: worker/play-page.ts. All of it is public. */
  playPage() {
    this.store.call();
    return { privacy_url: noticeAt(this.store), buys: sells(this.store), ...signInNow(this.store) };
  }

  /** Everything that is set up, as `saveSetup` takes it. */
  setup() {
    this.store.call();
    return readSetup(this.store);
  }

  /** With `copied` the setup is a copy of another app's, and the apps that it names are not checked: worker/apps.ts. */
  async saveSetup(setup: Setup, budget: Room, copied = false) {
    return this.#forWhom(setup, async () => {
      const now = checksOf(this.store);
      const titles = setup.creations?.show === "after_check" && partOf(this.store, "creations")?.show !== "after_check";
      // `unseen` asks no model. A copy that lost its model can still let the names that wait show.
      if ((titles || Object.entries(setup.checks ?? {}).some(([name, is]) => name !== "unseen" && is && !now[name as keyof typeof now])) && !hasModel(this.env) && !(await this.#isTest())) return { refused: "no_ai_checks" as const };
      const no = copied ? null : await this.#signInMisses(setup.sign_in);
      if (no) return { refused: no };
      const [apps, pictures] = copied ? [null, null] : await this.#named(setup);
      if (setup.messages?.push?.web) await this.#webKey();
      return this.#give(!onlyNamesOff(setup), budget, () => saveSetup(this.store, setup, this.store.now(), apps, pictures));
    });
  }

  /** The pair of keys for push in browsers. One that is there stays, because every browser that registered is bound to it. */
  async #webKey() {
    const app = this.ctx.id.name!;
    const row = await this.env.DB.prepare("SELECT workspace FROM app WHERE id = ? AND NOT EXISTS (SELECT 1 FROM outside_key WHERE app = app.id AND kind = 'web_push')").bind(app).first<{ workspace: string }>();
    if (row) await addOutsideKey(this.env.DB, { user: US, workspace: row.workspace, role: "owner" }, { kind: "web_push", app });
  }

  /** What a save of `sign_in` needs outside this app: a way to send codes, and ids that are in the studio's list. Only for what the save changes. */
  async #signInMisses(sent: Setup["sign_in"]) {
    const now = signInNow(this.store);
    if (!sent || !signInChanges(now, sent)) return null;
    const app = await this.env.DB.prepare("SELECT workspace, test_of FROM app WHERE id = ?").bind(this.ctx.id.name!).first<{ workspace: string; test_of: string | null }>();
    if (!app) return null;
    // A test app sends nothing, so it can try the switch in every copy.
    if (sent.email && !now.email && !app.test_of && (await playerMailOf(this.env, app.workspace)) !== "ready") return "no_mail" as const;
    const { apple, google } = sent.page ?? {};
    if ((!apple || apple === now.page?.apple) && (!google || google === now.page?.google)) return null;
    const ids = await signInIdsOf(this.env.DB, app.workspace);
    return (apple && !ids.apple.includes(apple)) || (google && !ids.google.includes(google)) ? ("sign_in_page_id" as const) : null;
  }

  /**
   * Refuses a save that turns on what an app for children cannot have. It goes by the setup after the save: a board that is opened again keeps its mark `unchecked`, which the save does not send.
   * While the profile does not say for whom the app is, the answer asks.
   */
  #forWhom<Said extends object>(sent: Read, save: () => Promise<Said>): Promise<Said | (Said & { for_children: string }) | { refused: "not_for_children"; features: string[] }> {
    return this.#inTurn(async () => {
      const features = onlyBlocked(turnsOn(sent, readSetup(this.store)));
      const children = features.length > 0 ? await madeForChildren(this.env.DB, this.ctx.id.name!) : false;
      if (children) return { refused: "not_for_children" as const, features };
      const said = await save();
      return children === null && !("refused" in said) ? { ...said, for_children: ANSWER_FIRST } : said;
    });
  }

  /**
   * Saves a profile. One that says "made for children" names what has to go off first. The profile is in D1 and the setup is here, so no transaction has both.
   * This object is the one place that both ways go through: here D1 is written, and in `saveSetup` it is read, one after the other. So of two calls at once the second
   * sees what the first did. When D1 does not answer, neither of the two is saved.
   */
  async saveProfile(actor: Omit<Actor, "role"> | null, app: App, words: ProfileWords) {
    return this.#inTurn(async () => {
      this.store.call();
      const young = words.for_children === true;
      const on = featuresOn({ ...readSetup(this.store), steam_sync: steamAppOf(this.store) !== null });
      // What was turned off still goes on to its end.
      const goOn = [...(cups.cupsGoOn(this.store) ? ["tournaments" as const] : []), ...(modules.hasRooms(this.store) ? ["module_rooms" as const] : [])];
      const features = [...new Set([...on, ...goOn])];
      if (young && features.length) return { refused: "not_for_children" as const, features };
      const saved = await writeProfile(this.env.DB, actor, app, words);
      // Where players play isn't stored there: consent.ts. The test app goes by the same profile. It goes first, so that a call that failed half way is done again by the next one.
      if (saved && (young || noSources(this.store))) {
        const { results: tests } = await this.env.DB.prepare("SELECT id, jurisdiction FROM app WHERE test_of = ? AND status <> 'deleting'").bind(app.id).all<Pick<App, "id" | "jurisdiction">>();
        for (const test of tests) await appObject(this.env, test).setChildren(young, app.room.rows);
        await this.setChildren(young, app.room.rows);
      }
      return { saved, ...(young && { left: this.#ofChildren() }) };
    });
  }

  /** Whether the app is made for children, for what goes by that in here: app-object/sources.ts. Only `saveProfile` says it. */
  async setChildren(on: boolean, rows: number) {
    return this.#write(() => {
      this.#slowSources.clear();
      this.store.change(this.store.now(), () => setChildren(this.store, on, rows, this.store.now()));
    });
  }

  /* The scores that go to Steam: app-object/steam.ts. */

  steam() {
    this.store.call();
    return steamNow(this.store);
  }
  /**
   * Connects the app with an app of the studio at Steam. In turn with a profile that says "made for children", as above. The caller looked at the studio and at whether this is a test app.
   * The row in D1 comes first, because only one app can have it. When the second half fails, the same call again does it.
   */
  async connectSteam(actor: Actor, steamApp: number) {
    return this.#inTurn(async () => {
      this.store.call();
      if (await madeForChildren(this.env.DB, this.ctx.id.name!)) return { refused: "not_for_children" as const, features: ["steam_sync"] };
      if (steamLeaves(this.store) !== null) return { refused: "steam_leaving" as const };
      const no = await connectSteamApp(this.env.DB, actor, this.ctx.id.name!, steamApp);
      if (no) return { refused: no };
      return this.#write(() => {
        this.store.change(this.store.now(), () => connectSteam(this.store, steamApp));
        return steamNow(this.store);
      });
    });
  }
  /** The SteamIDs go first, also those that wait for a restore. It also ends a goodbye that runs. */
  async disconnectSteam(actor: Actor) {
    return this.#inTurn(async () => {
      await this.#write(() => {
        const { kv } = this.ctx.storage;
        for (const [key] of [...kv.list({ prefix: STEAM_WAITS })]) kv.delete(key);
        if (steamAppOf(this.store) !== null) this.store.change(this.store.now(), () => disconnectSteam(this.store));
      });
      await this.env.DB.batch([...letGoOfSteam(this.env.DB, this.ctx.id.name!), steamOff(this.env.DB, actor, this.ctx.id.name!)]);
      return steamNow(this.store);
    });
  }
  /**
   * The same, but we first ask Steam to remove the scores: the alarm does it, for 2 days at most. False when there was nothing to remove, and then it is done.
   * Without an actor the app itself is being deleted, which has a line of its own.
   */
  async leaveSteam(actor: Actor | null) {
    return this.#inTurn(async () => {
      const { store } = this;
      if (steamAppOf(store) === null) return false;
      const again = steamLeaves(store) !== null;
      const left = await this.#write(() =>
        store.change(store.now(), () => {
          leaveSteam(store, Date.now());
          stepSteam(store, Date.now(), false);
          return hasLeft(store, Date.now());
        }),
      );
      if (left) await this.#endSteam();
      if (actor && !again) await steamOff(this.env.DB, actor, this.ctx.id.name!).run();
      return !left;
    });
  }
  /** Whether scores still come off Steam before the app may go. After its time it may, also when the alarm did not get that far. */
  steamLeaves() {
    return (steamLeaves(this.store) ?? 0) > Date.now();
  }
  /** D1 first: without the row there the next alarm does the rest. Call it only in turn. */
  async #endSteam() {
    await this.env.DB.batch(letGoOfSteam(this.env.DB, this.ctx.id.name!));
    if (!this.#gone) this.store.change(this.store.now(), () => disconnectSteam(this.store));
  }
  /** Sends everything to Steam once more, piece by piece. */
  async sendSteamAgain(budget: Room) {
    return this.#give(true, budget, () => {
      if (steamAppOf(this.store) === null) return { refused: "steam_not_connected" as const };
      if (steamLeaves(this.store) !== null) return { refused: "steam_leaving" as const };
      this.#toSteam.rest = { all: 0, scores: 0 };
      this.store.change(this.store.now(), () => sendSteamAgain(this.store));
      return { sending: true as const };
    });
  }
  /** The studio replaced the key, so what waited for that goes at once. */
  async newSteamKey() {
    if (steamAppOf(this.store) === null) return;
    this.#toSteam.rest = { all: 0, scores: 0 };
    await this.#write(() => this.store.change(this.store.now(), () => wakeSteam(this.store)));
  }
  /** Whether the scores of the player with this secret go to Steam. */
  readSteam(id: Holder) {
    this.store.call();
    return readSteam(this.store, id);
  }
  /** The player's no to that. */
  async stopSteam(who: Parameters<typeof stopSteam>[1], extra = false) {
    return this.#write(() => stopSteam(this.store, who, this.store.now()), undefined, extra);
  }

  /* Accounts that were deleted at Steam: worker/steam-deleted.ts. Our job asks, so it is no call of the developer. */

  knownSteamAccounts(accounts: SteamAccount[]) {
    return knownAccounts(this.store, accounts);
  }
  async forgetSteamAccounts(accounts: SteamAccount[], at: number) {
    return this.#write(() => forgetAccounts(this.store, accounts, at, this.store.now()), undefined, true);
  }

  /** What players wrote and saved before these were turned off. It stays to its end date, or until the developer deletes it. */
  #ofChildren(): NonNullable<ProfilePage["left"]> {
    const count = (table: string, where = "true", ...values: number[]) => this.store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, ...values)[0]!.n;
    const creations = count("creation");
    return { messages: count("feedback", "ends > ?", this.store.now()), saves: count("save"), proofs: count("waiting_score", "ends > ?", this.store.now()), ...(creations && { creations: { count: creations, ends_at: made.creationsEnd(this.store) } }) };
  }
  /** The same for the page of the profile. */
  leftOfChildren() {
    this.store.call();
    return this.#ofChildren();
  }

  /** One after the other, also over a wait. Only for a change that must not meet another one: scores never wait here. */
  #inTurn<Result>(run: () => Promise<Result>): Promise<Result> {
    const mine = this.#turn.then(run);
    this.#turn = mine.catch(() => {}); // One that failed stops nobody after it.
    return mine;
  }

  /** A check of a draft that also tries it on the last events. Nothing is saved: app-object/replay.ts. */
  async replay(setup: Setup, budget: Room) {
    return this.#forWhom(setup, async () => {
      const [apps, pictures] = await this.#named(setup);
      return this.#try(budget, () => replay(this.store, setup, budget, this.store.now(), apps, pictures));
    });
  }

  /** One made-up player, step by step, for the page of the rewards. Nothing is saved: app-object/play.ts. */
  async play(sent: Play, budget: Room) {
    return this.#try(budget, () => play(this.store, sent, budget, this.store.now()));
  }

  /** Made-up players over some days, on a test app only. Nothing is saved: app-object/simulate.ts. */
  async simulate(sent: Simulate, budget: Room) {
    if (!(await this.#isTest())) return { refused: "not_a_test_app" as const };
    const [apps, pictures] = sent.setup ? await this.#named(sent.setup) : [];
    return this.#try(budget, () => simulate(this.store, sent, budget, this.store.now(), apps, pictures));
  }

  /** What a setup names outside this app: other apps of the workspace, with their names, and uploaded pictures. D1 is asked only when it names one. */
  async #named(setup: Partial<Setup>) {
    const [apps, pictures] = [appsNamed(setup), picturesNamed(setup)];
    return Promise.all([
      apps.length ? studioApps(this.env.DB, this.ctx.id.name!, apps) : new Map<string, string>(),
      pictures.length ? picturesOf(this.env.DB, this.ctx.id.name!, pictures) : [],
    ]);
  }

  /** The uploaded pictures that the setup names: worker/pictures.ts. */
  pictures() {
    this.store.call();
    return picturesSaved(this.store);
  }

  /** For the desk: nothing shows this picture any more. */
  async dropPicture(id: string) {
    return this.#write(() => dropPicture(this.store, id, this.store.now()));
  }

  /** The developer's server sends a player's yes or no to the games of its studio: worker/studio.ts. */
  async studio(id: string, on: boolean, budget: Room) {
    return this.#give(on, budget, () => setStudio(this.store, id, on, this.store.now()));
  }

  /** Which apps at the stores this one takes purchases of, or null while they are off. */
  purchaseSettings() {
    this.store.call();
    return partOf(this.store, "purchases");
  }

  /** Whether this player may send a purchase, before a store is asked. `google`: the product and the token at Google that they named. */
  beforePurchase(who: SaveOf, google?: { product: string; token: string }) {
    this.store.call();
    return beforePurchase(this.store, who, google);
  }

  /** A purchase that the store confirmed. `by`: whether this is a test app, and whether a game sent it. */
  async countPurchase(who: SaveOf, fact: Fact, by: { isTest: boolean; strangers: boolean }, budget: Room) {
    return this.#spend(budget, () => countPurchase(this.store, who, fact, by, budget, this.store.now()));
  }

  /** What a store tells by itself: a refund, one that came back, and the next period of a subscription. */
  async purchaseNews(news: News[], isTest: boolean, budget: Room) {
    return this.#spend(budget, () => purchaseNews(this.store, news, isTest, budget, this.store.now()));
  }

  /** Which refunds at Google are of a subscription here, so that Google has to be asked about it. */
  refundsToAsk(refunds: { id: string; at: number }[]) {
    this.store.call();
    return refundsToAsk(this.store, refunds);
  }

  /** For the page of the app: the newest purchases, and how many came today. */
  purchasePage() {
    this.store.call();
    return purchasePage(this.store, this.store.now());
  }

  /** The purchases of one player, the newest first. */
  purchases(id: string) {
    this.store.call();
    return purchasesOf(this.store, id);
  }

  /** An action that another app of the studio sends. Only that app's object calls this, after D1 said yes. False: send it again later. */
  async fromStudio(from: string, number: number, sent: Away, budget: Room) {
    return this.#spend(budget, () => receive(this.store, from, number, sent, budget, this.store.now()));
  }

  /** With `from` "app" a member did it on our page, and the ledger says so. */
  async points(id: string, sent: PointsInput, key: string, budget: Room, from?: "app") {
    return this.#spend(budget, () => addPoints(this.store, id, sent, key, budget, this.store.now(), from));
  }

  /** The developer gives a player freezes, or repairs their run: streak.ts. */
  async streak(id: string, sent: StreakChange, key: string, budget: Room) {
    return this.#spend(budget, () => changeStreak(this.store, id, sent, key, budget, this.store.now()));
  }

  /** The developer's own change of a counter. */
  async counter(id: string, sent: CounterChange, key: string, budget: Room) {
    return this.#spend(budget, () => setByCall(this.store, id, sent, key, budget, this.store.now()));
  }

  /** The counters for everyone. `open`: only what anybody may read. */
  totals(open: boolean) {
    this.store.call();
    return totals(this.store, this.store.now(), open);
  }

  async setTotal(sent: Parameters<typeof setTotal>[1], budget: Room) {
    return this.#spend(budget, () => setTotal(this.store, sent, budget, this.store.now()));
  }

  /** How often each rule on trial would have run. */
  trials() {
    this.store.call();
    return readTrials(this.store);
  }

  /** For our own pages: every rule in words, and one player's progress with the last ledger lines. */
  rules() {
    this.store.call();
    return describeRules(this.store);
  }

  playerProgress(id: string) {
    this.store.call();
    return readPlayer(this.store, id, this.store.now());
  }

  /** A player's streaks, currencies and goals. `offset` is how far their place is from UTC, in minutes. */
  progress(id: string, offset: number) {
    this.store.call();
    return readProgress(this.store, id, offset, this.store.now());
  }

  /** The same for a page: the handle in place of the id, and no secret goal before the player has it. */
  publicProgress(id: string, offset: number, ended?: number) {
    return this.#asPlayer(id, ended, () => {
      this.store.call();
      return readPublicProgress(this.store, id, offset, this.store.now());
    });
  }

  /** A league as a player sees it: their group of this week. */
  league(key: string, id: string) {
    this.store.call();
    return readLeague(this.store, key, id, this.store.now());
  }

  /** The same for a page: handles and looks, and no id. */
  publicLeague(key: string, id: string, ended?: number) {
    return this.#asPlayer(id, ended, () => {
      this.store.call();
      return readPublicLeague(this.store, key, id, this.store.now());
    });
  }

  /** What an agent or a page needs to say how the app is doing. */
  status(budget: Room) {
    this.store.call();
    const now = this.store.now();
    const { rows_written, ...today } = this.store.told(now);
    const [boards, last, hooks] = [listBoards(this.store), lastEvent(this.store, now), endpoints(this.store)];
    const feedback = { on: feedbackOn(this.store), new: newFeedback(this.store, now) };
    const creations = made.creationsToSee(this.store);
    return {
      boards,
      today: { ...today, used: percentOf(budget, rows_written), last_line: this.store.all<{ number: number }>("SELECT number FROM event_log ORDER BY number DESC LIMIT 1")[0]?.number ?? -1 },
      last,
      ahead: this.store.offset, // How far the clock of a test app is ahead of ours, in milliseconds. 0 for a live app.
      ...(hooks.length > 0 && { hooks: hooks.map(({ off, failing }) => ({ off: off !== null, failing_since: failing === null ? null : new Date(failing).toISOString() })) }),
      // How many are open. Never what one says.
      ...(partOf(this.store, "crashes") && { crashes: { open: openCrashes(this.store) } }),
      ended_tests: endedTests(this.store, now),
      ...((feedback.on || feedback.new > 0) && { feedback }), // How many messages of players wait. Never what one says.
      ...(partOf(this.store, "purchases") && { purchases: purchaseCounts(this.store, now) }),
      ...(sells(this.store) && { sells: true as const }),
      ...(creations > 0 && { creations }),
      // An app without an event and without a board may still have a reward that takes one.
      ...(!last && !boards.length && this.#listens() && { rewards: true as const }),
    };
  }

  /** Whether a reward that is on waits for an action. */
  #listens() {
    const { streaks, currencies, goals, leagues, rules } = rulesOf(this.store);
    return [...streaks, ...currencies.filter(({ earn }) => earn?.length), ...goals, ...leagues, ...rules].some(({ off }) => !off);
  }

  /** Somebody opened the game: app-object/stats.ts. It says nothing back, also when it was not counted. */
  async countOpen(open: Parameters<typeof countOpen>[1], budget: Room) {
    return this.#write(() => countOpen(this.store, open, budget, this.store.now()), budget);
  }

  /** The numbers of the last days for the developer: app-object/stats.ts. */
  async stats(days: number) {
    this.store.call();
    return { ...stats(this.store, this.store.now(), days), ...(await this.#slowStats()) };
  }

  /** The same for one source: app-object/sources.ts. The weeks read every player there, so they are kept for an hour too. */
  sourceStats(days: number, source: string) {
    this.store.call();
    const now = this.store.now();
    let slow = this.#slowSources.get(source);
    if (!slow || now < slow.at || now >= slow.at + HOUR) this.#slowSources.set(source, (slow = { at: now, weeks: retention(this.store, now, source) }));
    return { ...stats(this.store, now, days, source), weeks: slow.weeks };
  }

  /** The actions of each day, for a file: worker/csv.ts. */
  actionDays(days: number) {
    this.store.call();
    return actionDays(this.store, this.store.now(), days);
  }

  /** What reads every player: app-object/retention.ts and goal-stats.ts. A clock that a reset moved back also makes it count again. */
  async #slowStats() {
    const due = (now: number) => !this.#slow || now < this.#slow.at || now >= this.#slow.at + HOUR;
    while (due(this.store.now())) await (this.#summing ?? this.#sumUp()).done;
    const { goals, weeks } = this.#slow!;
    return { goals: goalStats(this.store, goals), weeks };
  }

  /** Counts a piece of the players at a time, and events get in between two of them. A small game is one piece. */
  #sumUp() {
    const mine: { done?: Promise<void> } = (this.#summing = {});
    const run = async () => {
      const { store } = this;
      const now = store.now();
      try {
        const counts = goalCounts(store, now);
        let piece = counts.next();
        for (; !piece.done; piece = counts.next()) {
          await scheduler.wait(0);
          if (this.#summing !== mine) return;
          store.call(); // Its reads count too.
        }
        this.#slow = { at: now, weeks: retention(store, now), goals: piece.value };
      } finally {
        if (this.#summing === mine) this.#summing = null;
      }
    };
    mine.done = run();
    return mine;
  }

  /** For the desk: how busy the app is now. The log keeps 100 events that counted, 100 with a refusal and 100 calls that are no event, so from 100 on there may have been more. This is not a request of the app. */
  async pulse() {
    const now = this.store.now();
    const count = (since: number) => this.store.all<{ n: number }>("SELECT count(*) AS n FROM event_log WHERE time > ?", since)[0]!.n;
    return { last_minute: count(now - MINUTE), last_hour: count(now - HOUR), last_event_at: lastEvent(this.store, now), next_timer: await this.ctx.storage.getAlarm() };
  }

  player(id: string) {
    this.store.call();
    return copyOf(this.store, id);
  }

  /** The same for the player of a secret. Looked up and read in one call, so that no older secret opens a player who came back. */
  guestCopy(who: Holder) {
    this.store.call();
    const copy = hasGuest(this.store, who) ? copyOf(this.store, typeof who === "string" ? who : who.id, true) : null;
    if (!copy) return null;
    // A game must not tell a player that a score of theirs is marked. The developer's server gets it, and the reference says so.
    const { unusual_scores: _, ...rest } = copy;
    return rest;
  }

  /** A player with the place of each entry. With `running`, only of the periods that run now. */
  places(id: string, running = false, creation?: string) {
    this.store.call();
    return placesOf(this.store, id, running ? this.store.now() : undefined, creation);
  }

  /** For the search on our pages: app-object/person.ts. */
  findPlayers(by: "name" | "player", text: string) {
    this.store.call();
    return findPlayers(this.store, by, text);
  }

  /** With `signedIn` it looks at 5,000 players at most, as `segmentPlayers`. */
  players(limit: number, from?: number, source?: string, signedIn?: SignedInBy) {
    this.store.call();
    return newestPlayers(this.store, limit, this.store.now(), from, source, signedIn);
  }

  playersOfToday(limit: number, from?: number) {
    this.store.call();
    return playersOfToday(this.store, limit, this.store.now(), from);
  }

  playerCounts() {
    this.store.call();
    return countPlayers(this.store, this.store.now());
  }

  /** A page of a player's ledger: app-object/progress.ts. */
  pointsLines(id: string, part: PointsPart) {
    this.store.call();
    return pointsLines(this.store, id, part, this.store.now());
  }

  events() {
    this.store.call();
    const now = this.store.now();
    const events = lastEvents(this.store, now);
    return { events, today: dayOfLog(this.store, events, now, this.ctx.storage.kv.get<string>("emptied")) };
  }

  /** The same with the scores, for a file: worker/csv.ts. */
  eventsForFile() {
    this.store.call();
    return eventsForFile(this.store, this.store.now());
  }

  /* Each read says once how the scores of the board are shown, as `shown`. */

  view(key: string, asked: Asked, player?: string) {
    return this.#read(key, asked, (board, part) => ({ board: key, ...shownOf(board, this.store.origin), period: part.periods, ...view(this.store, board, part, player) }));
  }

  top(key: string, asked: Asked, limit: number, from?: Spot) {
    return this.#read(key, asked, (board, part) => ({ board: key, ...shownOf(board, this.store.origin), period: part.periods, ...top(this.store, board, part, limit, from) }));
  }

  /** A piece of a board as a file: worker/csv.ts. */
  boardFile(key: string, asked: Asked, from: FileSpot) {
    return this.#read(key, asked, (board, part) => ({ period: part.periods, ...filePiece(this.store, board, part, from) }));
  }

  /** The periods of a board that hold entries. */
  periods(key: string, limit: number, from?: string) {
    return this.#read(key, null, (board) => ({ board: key, ...periods(this.store, board, limit, from) }));
  }

  /** The values of live config, for everybody. */
  liveConfig() {
    this.store.call();
    return publicConfig(this.store);
  }

  /** Which versions of the game may play, and the languages of its texts: worker/game-version.ts. */
  gameVersions() {
    this.store.call();
    return { game_versions: partOf(this.store, "game_versions"), languages: partOf(this.store, "languages") ?? [] };
  }

  /* Crash reports and A/B tests: app-object/crash.ts and app-object/experiment.ts. */

  /** One report of a game. The caller answers the game the same whatever this says, unless the part is off. */
  async addCrash(report: GameCrash, fresh: boolean, budget: Room) {
    return this.#spend(budget, () => addCrash(this.store, report, fresh, budget, this.store.now()));
  }
  crashes(state: Parameters<typeof listCrashes>[1]) {
    this.store.call();
    return listCrashes(this.store, state, this.store.now());
  }
  crash(id: string) {
    this.store.call();
    return readCrash(this.store, id, this.store.now());
  }
  async markCrash(id: string, sent: CrashMark, budget: Room) {
    return this.#spend(budget, () => markCrash(this.store, id, sent, budget, this.store.now()));
  }
  async clearCrashes(which: WhichCrashes) {
    return this.#write(() => clearCrashes(this.store, which, this.store.now()));
  }
  experiments() {
    this.store.call();
    return listExperiments(this.store, this.store.now());
  }
  /** The tests that one player is in now, for the developer's page. */
  playerExperiments(id: string) {
    this.store.call();
    const number = numberOf(this.store, id);
    return number === undefined ? { refused: "no_player" as const } : { experiments: testsOfPlayer(this.store, number, this.store.now()) };
  }

  /** The values for one player: app-object/config.ts. `open` is for the player, who does not hear whether we know them. */
  configFor(id: string, open: boolean, ended?: number) {
    return this.#asPlayer(id, ended, () => {
      this.store.call();
      return open ? configFor(this.store, id, this.store.now()) : configOfPlayer(this.store, id, this.store.now());
    });
  }

  /* Player segments: app-object/segment.ts. */

  segments() {
    this.store.call();
    return { segments: listSegments(this.store) };
  }

  /** Counts one piece of the players, or starts with the first one. The Worker sends `next` back until it is null, so that events get in between. A whole count is one event of the budget. */
  async countSegments(count: Count | null, budget: Room): Promise<Refusal | { next: Count | null }> {
    return this.#write(() => {
      const { store } = this;
      if (!count) {
        // Many at once would each read every player. One that broke off holds up the next for 10 seconds.
        if (Date.now() - this.#counting < 10_000) return { refused: "slow_down" as const };
        count = startCount(store, store.now());
        if (!count) return { next: null };
        const over = overBudget(store, budget, store.now());
        if (over) return over;
        store.change(store.now(), () => countCall(store, { call: "segments" }, store.now()));
      }
      const said = countOn(store, count, store.now());
      this.#counting = "next" in said && said.next ? Date.now() : 0;
      return said;
    });
  }

  /** The members among the next 5,000 players. Only the developer's server and a file for an owner or an admin read this. */
  segmentPage(key: string, from: number) {
    this.store.call();
    return segmentPage(this.store, key, from, this.store.now());
  }

  /** Who is in one, for our page. It looks at 5,000 players at most, and the Worker asks again, so that events get in between. */
  segmentPlayers(key: string, limit: number, from?: number, source?: string, signedIn?: SignedInBy) {
    this.store.call();
    return segmentPlayers(this.store, key, limit, this.store.now(), from, source, signedIn);
  }

  findInSegment(key: string, by: "name" | "player", text: string) {
    this.store.call();
    return findInSegment(this.store, key, by, text, this.store.now());
  }

  /** A player's yes or no to all of them. */
  async chooseSegments(id: string, on: boolean, budget: Room) {
    return this.#spend(budget, () => chooseSegments(this.store, id, on, budget, this.store.now()));
  }

  /** A player's own choice in a game: about player segments, or about public lists. */
  async guestChoice(id: Holder, about: "segments" | "hidden", on: boolean, budget: Room) {
    return this.#write(() => this.store.capped(budget.once, () => guestChoice(this.store, id, about, on, budget, this.store.now())), budget, strangersOut(budget));
  }

  guestHides(id: Holder) {
    this.store.call();
    return guestHides(this.store, id);
  }

  /** Everything that a game can draw a menu from: app-object/catalog.ts. */
  catalog(open: boolean) {
    this.store.call();
    return catalogOf(this.store, open);
  }

  /** The same for another app of the studio, and only while this app takes that app's actions. Null says no. */
  catalogFor(app: string) {
    return studioFrom(this.store).includes(app) ? catalogOf(this.store, true) : null;
  }

  buckets(key: string, asked: Asked) {
    return this.#read(key, asked, (board, part) => this.#buckets(board, part));
  }

  /** The entries of chosen players, with places among themselves. The caller sends 100 ids at most. */
  among(key: string, asked: Asked, players: string[]) {
    return this.#read(key, asked, (board, part) => ({ board: key, ...shownOf(board, this.store.origin), period: part.periods, ...among(this.store, board, part, players) }));
  }

  /** The three reads for everybody: only a board that is public, and no player id of the developer's in any line. In `next`, `player` is our own number. */
  publicTop(key: string, asked: Asked, limit: number, from?: Spot, cuts = false) {
    return this.#read(key, asked, (board, part) => ({ board: key, ...shownOf(board, this.store.origin), period: part.periods, ...publicTop(this.store, board, part, limit, from, undefined, cuts) }), true);
  }

  publicView(key: string, asked: Asked, player?: string, ended?: number) {
    return this.#asPlayer(player, ended, () => this.#read(key, asked, (board, part) => ({ board: key, ...shownOf(board, this.store.origin), period: part.periods, ...publicView(this.store, board, part, player) }), true));
  }

  /** The teams of a board. `open` is for everybody, and `whose` adds the line of one team. In `next` and in the `cuts` of an open list, `player` is our own number of a team. */
  boardTeams(key: string, asked: Asked, limit: number, from: Spot | undefined, open: boolean, whose?: Whose, ended?: number) {
    return this.#asPlayer(whose?.player, ended, () => this.#read(
      key,
      asked,
      (board, part) =>
        board.settings.teams ? { board: key, ...shownOf(board, this.store.origin), period: part.periods, ...teamsTop(this.store, board, part.periods, limit, from, open, whose) } : { refused: "no_teams" as const, board: key },
      open,
    ));
  }

  publicBuckets(key: string, asked: Asked) {
    return this.#read(key, asked, (board, part) => this.#buckets(board, part), true);
  }

  /**
   * What the embed draws: the title of a public board with its first lines, and with a player also the lines around them. No player id is in it.
   * With `page` it is for the board's own page. One that is off is the same as a board that does not exist.
   * With `teams` its lines are the teams of the board, and the player's own team is the one of theirs.
   */
  publicEmbed(key: string, asked: Asked, rows: number, player?: string, { page = false, teams = false, ended }: { page?: boolean; teams?: boolean; ended?: number } = {}) {
    return this.#asPlayer(player, ended, () => this.#read(
      key,
      asked,
      (board, part) => {
        const lines = (): { refused: "no_teams" | "no_player" | "no_team" } | { of: number; list: EmbedLine[]; near: EmbedLine[] } => {
          if (!teams) return { ...publicTop(this.store, board, part, rows, undefined, player), near: player === undefined ? [] : publicView(this.store, board, part, player).list };
          if (!board.settings.teams) return { refused: "no_teams" as const };
          const said = teamsTop(this.store, board, part.periods, rows, undefined, true, player === undefined ? undefined : { player });
          if (!("of" in said)) return said;
          const own = "own" in said ? said.own : null;
          // A team without a score has no place, and so no line.
          return { of: said.of, list: said.list, near: own && own.place !== null && own.score !== null ? [{ ...own, place: own.place, score: own.score, me: true }] : [] };
        };
        const said = lines();
        if ("refused" in said) return said;
        const { of, list, near } = said;
        const looks = shownOf(board, this.store.origin);
        // Only what the developer set: a frame on somebody's page stays as it was.
        return { title: board.title, order: board.settings.order, every: board.settings.period, period: part.periods, starts: board.settings.starts, ends: board.settings.ends, ...looks, icon: board.settings.icon && looks.icon, of, list, near, ...(page && { privacy_url: noticeAt(this.store) }) };
      },
      page ? "page" : true,
    ));
  }

  /** How one player stands now, for a score card. Also on a private board, because only the developer's server can ask. */
  card(key: string, asked: Asked, player: string) {
    return this.#read(key, asked, (board, part) => {
      // A card goes around by itself, and would not say that the score is not checked.
      if (board.settings.unchecked || rooms.isAgreed(this.store, key)) return { refused: "no_card" as const, board: key };
      // A card is a page that anybody can open, so a hidden player has none.
      if (this.store.all("SELECT 1 FROM player WHERE external_id = ? AND hidden > 0", player).length) return { refused: "no_entry" as const, board: key };
      const { of, list } = view(this.store, board, part, player);
      const mine = list.find((line) => line.player === player);
      // A card never changes, so one of the last 24 hours or 7 days says the day until which they were.
      return mine ? { title: board.title, every: board.settings.period, shown: board.settings.shown, of, ...mine, ...(windowOf(board.settings) && { period: dateOf(this.store.now()) }), hash: this.store.hash(player) } : { refused: "no_entry" as const, board: key };
    });
  }

  /** What the deleted list and a receipt keep of a player's id. */
  hashOf(id: string, extra = false) {
    if (!extra) this.store.call();
    return this.store.hash(id);
  }

  #buckets(board: Board, part: Part): Refusal | { board: string; shown: Shown; unchecked?: true; period: string[]; buckets: { score: number; count: number }[] } {
    return board.settings.buckets ? { board: board.key, ...shownOf(board, this.store.origin), period: part.periods, buckets: buckets(this.store, board, part) } : { refused: "no_buckets", board: board.key };
  }

  /** What the app used on each of the last days, oldest first. */
  usage(days: number) {
    return this.store.days(this.store.now(), days);
  }

  /** A piece of everything in the app, as lines of text. `next` is where the following piece starts. `noNames`: for our own copies, which are not the use of the app. */
  async exportPart(from: string | null, noNames = false, run?: string) {
    if (run === undefined ? await this.#isPast() : this.#past !== run) throw new Error(AWAY); // `run`: of a copy of an earlier minute, which must hold nothing of now, and the other way round.
    // An alarm that waits for more than a week can be lost while Cloudflare's own spending limit holds the account. Our copy asks each app once a week, so an app that nobody calls gets it back here.
    if (from === null && noNames && !this.#gone && holdsPeople(this.store) && (await this.ctx.storage.getAlarm()) === null) {
      this.#alarm = null;
      await this.#wakeBy(Date.now() + HOUR);
    }
    if (!noNames) this.store.call();
    return exportPart(this.store, from, undefined, noNames);
  }

  /*
   * To an earlier minute and back, for a copy of it: `copyOfMinute` in worker/backup.ts. Cloudflare keeps 30 days of this database, and a start of the object can put one moment of it back.
   * `left` is in the app of now from the moment it leaves, for good, and an earlier minute has at most an older one. So it says for certain which of the two this is.
   */

  /** What leads to that minute. It changes nothing, and throws where Cloudflare has no history. */
  async canRewind(time: number) {
    await this.ctx.storage.getCurrentBookmark();
    return this.ctx.storage.getBookmarkForTime(time);
  }

  /** Whether this is the app of now, and not an earlier minute, for whoever left it at `since`. */
  #isNow(since: number) {
    return (this.ctx.storage.kv.get<{ at: number }>("left")?.at ?? 0) >= since;
  }

  /**
   * Whether this is an earlier minute. An object that just started there does not know it, so D1 is asked once for each start, before the first write or copy: the mark is in it before the app leaves.
   * When D1 does not answer, this throws and nothing is written: it would be answered as done, and be lost.
   */
  async #isPast() {
    if (this.#past === undefined && !this.#sure) {
      const mark = await this.env.DB.prepare("SELECT rewound_json ->> '$.since' AS since FROM app WHERE id = ? AND rewound_json ->> '$.back' IS NOT NULL").bind(this.ctx.id.name!).first<{ since: number }>();
      this.#sure = !mark || this.#isNow(mark.since);
    }
    return !this.#sure;
  }

  /** Writes down that the app of now is left, and gives the way back to it. */
  async leaveNow(run: string, since: number) {
    if (this.#gone) throw new Error("This app was deleted.");
    if (this.store.away()) throw new Error(AWAY);
    this.store.settle(this.store.now());
    this.ctx.storage.kv.put("left", { run, at: since });
    await this.ctx.storage.sync();
    return this.ctx.storage.getCurrentBookmark();
  }

  /** From its next start on the app stands at that minute. Gives the better way back: the moment right before that start. */
  async rewind(run: string, to: string) {
    if (this.ctx.storage.kv.get<{ run?: string }>("left")?.run !== run) throw new Error("Another restore of this app began. This one stopped.");
    this.#armed = true; // Before the wait, so that `home` never lets go of an app that can still leave.
    return this.ctx.storage.onNextSessionRestoreBookmark(to);
  }

  /** Ends this object, so that the next call starts it again. The call breaks, and that is right. */
  restart() {
    this.ctx.abort("The app starts again, at another moment.");
  }

  /** The first call at the earlier minute. From here on nothing is written, and only this run may read a copy. Or it says why it is no use: it is `now` or another moment after `minute`, or the app was half loaded or at a still earlier minute. */
  async arrive(run: string, minute: number): Promise<"here" | "later" | "restored_then"> {
    // The app of now left after that minute. So did every other moment that is too late: an older trip that is still on its way back can have taken it to its own `back`.
    if (this.#isNow(minute + 1)) return "later";
    const { kv } = this.ctx.storage;
    if (this.#past === run) return "here";
    if (this.#past !== undefined || this.restoredAt() !== undefined || this.halfRestored()) return "restored_then";
    kv.put("past", run);
    this.#past = run;
    return "here";
  }

  /** Goes to `back`, unless this is the app of now already. The call breaks when it does. */
  async turnBack(since: number, back: string) {
    if (this.#gone) throw new Error("This app was deleted."); // Or all of it would come back.
    if (this.#isNow(since) && !this.#armed) return;
    let failed: { error: unknown } | undefined;
    // Nothing may be written between the look and the end, or it would be lost.
    await this.ctx.blockConcurrencyWhile(async () => {
      try {
        const { storage } = this.ctx;
        await storage.sync();
        // An app of now that would leave at its next start stays where it is, with all that came in since.
        this.#armed = true;
        const to = this.#isNow(since) ? await storage.getCurrentBookmark() : back;
        await storage.onNextSessionRestoreBookmark(to);
        this.restart();
      } catch (error) {
        failed = { error }; // Thrown in here it would end the object, and nobody would know why.
      }
    });
    if (failed) throw failed.error;
  }

  /** True when this is the app of now and it stays so. Then its alarm is set again: nobody knows what became of it. */
  async home(since: number) {
    if (this.#armed || !this.#isNow(since)) return false;
    this.ctx.storage.kv.put("left", { at: this.ctx.storage.kv.get<{ at: number }>("left")?.at ?? 0 });
    this.#alarm = undefined;
    this.#alarm = await this.ctx.storage.getAlarm();
    await this.#wakeBy(Date.now() + MINUTE);
    return true;
  }

  /** Whether a restore began and never ended. Then no timer runs, and a part of the data can be missing. */
  halfRestored() {
    return heldSince(this.store) !== undefined;
  }

  /** Whether these lines can be loaded. It changes nothing, and throws when one cannot. */
  checkPart(lines: string[]) {
    checkPart(lines);
  }

  /**
   * Loads pieces of an export into an app that has no players. With `run` only while that restore is the last one that emptied the app: two at once would mix their data, and the first to finish would open an app that is half full.
   * The last piece, with the sweep, ends the restore.
   */
  async restorePart(lines: string[], run?: string) {
    const { kv } = this.ctx.storage;
    return this.#write(() => {
      if (run && kv.get<{ run: string }>("restore")?.run !== run) throw new Error("Another restore of this app began. This one stopped.");
      // Before those who were deleted go again, so that their scores come off Steam too.
      const steam = lines.includes('{"sweep":true}') ? [...kv.list<KeptSteam>({ prefix: STEAM_WAITS })].map(([, part]) => part) : [];
      if (steam.length) this.store.change(this.store.now(), () => putSteamBack(this.store, steam));
      const said = restorePart(this.store, lines, this.store.now());
      if (!run) return said;
      if (!lines.includes('{"sweep":true}')) kv.put("restore", { run, at: Date.now() });
      else {
        for (const [key] of [...kv.list({ prefix: "restore" })]) kv.delete(key);
        kv.put("emptied", dateOf(this.store.now())); // The counts of the day came back, and its lines in the log did not.
      }
      return said;
    });
  }

  /**
   * Gives players and teams the names that they had right before the restore, one piece in each call. False after the last one.
   * The pieces stay until the restore ends, because a second try needs them.
   */
  async namesBack(run: string, at: number) {
    const { kv } = this.ctx.storage;
    return this.#write(() => {
      if (kv.get<{ run: string }>("restore")?.run !== run) throw new Error("Another restore of this app began. This one stopped.");
      const piece = kv.get<string[]>(NAMES_WAIT + pieceNumber(at));
      if (!piece) return false;
      this.store.change(this.store.now(), () => (putNamesBack(this.store, piece, this.store.now()), this.store.waive()));
      return true;
    });
  }

  /** When a restore that is not done last loaded something. */
  restoredAt() {
    return this.ctx.storage.kv.get<{ at: number }>("restore")?.at;
  }

  /** The messages of players that a restore put aside, while it is not done. */
  written() {
    return [...this.ctx.storage.kv.list<string[]>({ prefix: "restore:written:" })].flatMap(([, lines]) => lines);
  }

  /* Webhooks. A secret is worked out each time, and only an answer to the developer's own server or page holds it. */

  webhooks() {
    this.store.call();
    return { webhooks: endpoints(this.store).map((one) => this.#webhook(one)), messages: lastMessages(this.store) };
  }

  /** What one message says. The list leaves it out, and the page reads it when a person opens one. */
  webhookMessage(number: number) {
    this.store.call();
    const sent = messageSent(this.store, number);
    return sent ? { sent: JSON.stringify(sent) } : { refused: "no_webhook" as const };
  }

  async saveWebhook(asked: Parameters<typeof saveEndpoint>[1], budget: Room) {
    return this.#give(true, budget, () => {
      if (!allowed(this.env, asked.url)) return { refused: "bad_webhook_url" as const };
      const url = new URL(asked.url);
      url.hash = "";
      const said = this.store.change(this.store.now(), () => saveEndpoint(this.store, { ...asked, url: url.href }));
      return "refused" in said ? said : Object.assign(this.#webhook(endpoint(this.store, said.id)!), { moved: said.moved });
    });
  }

  async removeWebhook(id: string) {
    return this.#write(() => this.store.change(this.store.now(), () => (removeEndpoint(this.store, id) ? { removed: true } : { refused: "no_webhook" as const })));
  }

  async newSecret(id: string, budget: Room) {
    return this.#give(true, budget, () =>
      this.store.change(this.store.now(), () => {
        const saved = newVersion(this.store, id);
        if (!saved) return { refused: "no_webhook" as const };
        return { id, secret: secretOf(this.env, this.ctx.id.name!, id, saved.version), old_secret_until: new Date(saved.changed + DAY).toISOString() };
      }),
    );
  }

  /** It counts as one event, or a loop could make us call an address without end. */
  async sendAgain(number: number, budget: Room) {
    return this.#spend(budget, () => {
      const { store } = this;
      return (
        overBudget(store, budget, store.now()) ??
        store.change(store.now(), () => {
          const said = sendAgain(store, number);
          countCall(store, { call: "webhook_again" }, store.now(), said);
          return said;
        })
      );
    });
  }

  /** A made-up message to one webhook. It counts as one event, as `sendAgain` does, and only when it is queued. */
  async testWebhook(id: string, budget: Room) {
    return this.#spend(budget, () => {
      const { store } = this;
      return (
        overBudget(store, budget, store.now()) ??
        store.change(store.now(), () => {
          const said = queueTest(store, id, store.now());
          if ("queued" in said) countCall(store, { call: "webhook_test" }, store.now());
          return said;
        })
      );
    });
  }

  #webhook({ id, url, events_json, version, off, failing }: Endpoint) {
    return {
      id,
      url,
      events: JSON.parse(events_json) as string[],
      off: off !== null,
      failing_since: failing === null ? null : new Date(failing).toISOString(),
      secret: secretOf(this.env, this.ctx.id.name!, id, version),
      ...(events_json.includes('"room.move"') && { rules_fault: rulesFault(this.store, id) }),
    };
  }

  /* The keys that a game signs its scores with: app-object/waiting.ts. Only `signingKey` answers one, and only a page of a person asks for it. */

  signingKeys() {
    this.store.call();
    return signingKeys(this.store);
  }

  signingKey(version: number) {
    this.store.call();
    const key = signingKeyOf(this.store, version);
    return key === null ? { refused: "no_signing_key" as const } : { version, key };
  }

  async addSigningKey(budget: Room) {
    return this.#give(true, budget, () => this.store.change(this.store.now(), () => addSigningKey(this.store)));
  }

  async endSigningKey(version: number) {
    return this.#write(() => this.store.change(this.store.now(), () => endSigningKey(this.store, version)));
  }

  /* The clock of a test app. */

  /** Asked in D1 by the object itself, so that no caller can move the clock of a live app or empty it. */
  async #isTest() {
    return !!(await this.env.DB.prepare("SELECT 1 FROM app WHERE id = ? AND test_of IS NOT NULL").bind(this.ctx.id.name!).first());
  }

  /** Moves the clock ahead, and runs each timer that comes due on the way at its own moment, the earliest first. */
  async forward(minutes: number, budget: Room) {
    if (!(await this.#isTest())) return { refused: "not_a_test_app" as const };
    const said = await this.#write(() => {
      const { store } = this;
      const over = overBudget(store, budget, store.now());
      if (over) return over;
      const [real, before] = [Date.now(), store.offset];
      const ahead = before + minutes * MINUTE;
      if (ahead > MOST_AHEAD_DAYS * DAY) return { refused: "clock_too_far" as const };
      try {
        store.change(real + before, () => {
          for (;;) {
            // The steps of tournaments too, or a round would start when all of them are over.
            const [due, cup] = [firstTimer(store) ?? Infinity, heldSince(store) === undefined ? cups.firstCup(store) : undefined];
            const next = Math.min(due, cup?.due ?? Infinity);
            if (next > real + ahead) break;
            store.offset = Math.max(store.offset, next - real);
            if (due <= next) runDue(store, real + store.offset);
            else cups.runCup(store, cup!.ref, real + store.offset, null);
          }
          store.all("UPDATE meta SET clock = ?", ahead);
        });
      } catch (error) {
        store.offset = before;
        throw error;
      }
      store.offset = ahead;
      return { now: new Date(real + ahead).toISOString(), ahead_minutes: Math.round(ahead / MINUTE) };
    });
    // At once, so that the messages go out and what reached its end date on the way is cleaned up.
    if (!("refused" in said)) await this.#wakeBy(Date.now());
    return said;
  }

  /** Empties a test app of its players and sets its clock back. */
  async resetClock(budget: Room) {
    if (!(await this.#isTest())) return { refused: "not_a_test_app" as const };
    return this.#write(() => {
      const { store } = this;
      const over = overBudget(store, budget, store.now());
      if (over) return over;
      store.change(store.now(), () => {
        const held = rooms.heldRooms(store);
        for (const table of Object.keys(APP_TABLES)) if (!KEPT_AT_RESET.includes(table)) store.all(`DELETE FROM ${table}`);
        store.all("UPDATE meta SET clock = 0, cleaned = NULL, saves_bytes = 0, saves_guest_bytes = 0, saves_told = 0, saves_cleared = 0, friends_left = 0, groups_left = 0, creation_bytes = 0, creation_guest_bytes = 0, creation_marks = 0, creation_entries = 0, creation_told = 0, stuck_until = 0, wakes = 0, checked_player = NULL, checked_team = NULL");
        store.all("DELETE FROM extra WHERE kind = 'experiment'"); // It only says that the test runs, and the test itself is gone.
        // Nobody has used or read any of it now. A code that works once and was used is deleted, and does not come back.
        store.all("UPDATE code_batch SET used = 0 WHERE used <> 0");
        store.kv.delete("closing"); // Places that still wait for their message: app-object/inbox.ts.
        store.all("DELETE FROM news WHERE template IS NOT NULL"); // The app wrote it, and writes it again when the moment comes.
        store.all("UPDATE news SET sent = 0, failed = 0, opened = 0, taken = 0 WHERE sent + failed + opened + taken > 0");
        // What was written while the clock was ahead goes back with it, or nobody would see it for so long. By `created`: older news can start later on purpose.
        store.all("UPDATE news SET created = created - ?1, starts = starts - ?1, ends = ends - ?1 WHERE created > ?2", store.offset, store.now() - store.offset);
        store.all("UPDATE news SET waves_json = NULL, due = NULL WHERE due IS NOT NULL"); // The players who would hear it are gone.
        for (const name of PUSH_KV) store.kv.delete(name);
        forgetMade(store);
        store.forget();
        forgetRefills(store);
        endMarksNow(store);
        store.leave("all");
        rooms.closeHeld(store, held);
        modules.endThem(store);
      });
      store.offset = 0;
      if (partOf(store, "messages")) store.change(store.now(), () => setSoon(store)); // By the clock as it is now.
      if (rulesOf(store).tournaments.length) store.change(store.now(), () => cups.planCups(store, store.now()));
      store.kv.delete("group_reads");
      store.groupReads = undefined;
      this.#pauses = noPauses();
      this.#unread = noPauses();
      this.#titles = noPauses();
      this.#rests.clear();
      this.#slow = this.#summing = this.#platforms = null;
      this.#slowSources.clear();
      return { now: new Date(store.now()).toISOString(), ahead_minutes: 0 };
    });
  }

  /**
   * Removes everything in the app, for ever. After it the object is as new.
   * With `gone` the app itself is deleted. An event that passed the key check just before must not leave a player behind that nobody can find.
   * Neither may a restore that was already running.
   * With `restore` only that run may load anything after it, and the messages that it `written` stay in the app until it is done. So do the SteamIDs and the names, which are in no copy.
   */
  async wipe(gone = false, restore?: { run: string; written: string[] }) {
    if (this.#gone && !gone) throw new Error("This app was deleted.");
    if (!gone && (await this.#isPast())) throw new Error(AWAY);
    this.#gone = gone;
    this.#wipes++;
    closeAll(this.ctx); // The rooms heard of it when the app was closed, and before a restore by `endRecords`. A word written now would go with the tables.
    this.#slow = this.#summing = this.#platforms = this.#online = null;
    this.#slowSources.clear();
    this.#pauses = noPauses();
    this.#unread = noPauses();
    this.#titles = noPauses();
    this.#rests.clear();
    this.#alarm = null;
    // After a restore that stopped half way, what that one put aside counts: the tables are empty by then.
    const waits = restore ? [...this.ctx.storage.kv.list<KeptSteam>({ prefix: STEAM_WAITS })].map(([, part]) => part) : [];
    const steam = !restore || waits.length ? waits : keepSteam(this.store);
    const waiting = restore ? [...this.ctx.storage.kv.list<string[]>({ prefix: NAMES_WAIT })].map(([, piece]) => piece) : [];
    const names = !restore || waiting.length ? waiting : keepNames(this.store);
    const left = this.ctx.storage.kv.get("left");
    const young = this.ctx.storage.kv.get(NO_SOURCES) === "on";
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.store.forget();
    if (gone) return; // New tables would keep a deleted app at Cloudflare for ever: an object goes only when it is empty.
    this.store = this.#open();
    if (young) this.ctx.storage.kv.put(NO_SOURCES, "on"); // The profile still says so.
    if (!restore) return;
    const { kv } = this.ctx.storage;
    if (left) kv.put("left", left); // Or a run that comes late would take the empty app for an earlier minute.
    kv.put("restore", { run: restore.run, at: Date.now() });
    for (let at = 0; at < restore.written.length; at += 50) kv.put(`restore:written:${pieceNumber(at)}`, restore.written.slice(at, at + 50)); // A value has 2 MB at most.
    steam.forEach((part, at) => kv.put(STEAM_WAITS + pieceNumber(at), part));
    names.forEach((piece, at) => kv.put(NAMES_WAIT + pieceNumber(at), piece));
  }

  /**
   * Finds the board and the periods. A read that names no period gets the one of now. Before the first season there is none, and the answer is empty.
   * For everybody (`open`), a board that is not public is the same as one that does not exist.
   * A board with a list for each creation needs `creation` in the place of a period, and says it in the place of one. `null` asks about the board, and not for a list.
   * On a board for the last 24 hours or 7 days, `since` says from when scores can be on the list.
   */
  #read<Result extends object>(key: string, asked: Asked | null, run: (board: Board, part: Part) => Result, open: boolean | "page" = false): (Result & { since?: string; creation?: string; creation_version?: number }) | Refusal {
    const { period, segment, creation } = asked ?? {};
    this.store.call();
    const board = boardFor(this.store, key);
    if (!board || (open && !board.settings.public) || (open === "page" && !board.settings.page)) return { refused: "unknown_board", board: key };
    if (segment && !board.settings.segment) return { refused: "no_segments", board: key };
    if (board.settings.creations && asked) {
      if (period) return { refused: "bad_period", board: key };
      if (creation === undefined) return { refused: "creation_needed", board: key };
      const one = made.openCreation(this.store, creation);
      if (!one) return { refused: "unknown_creation", board: key };
      const said = run(board, { periods: [made.creationPeriod(one)], segment });
      if ("refused" in said) return said;
      const { period: _, ...rest } = said as Result & { period?: unknown };
      return { ...(rest as Result), creation, creation_version: one.version };
    }
    if (creation !== undefined) return { refused: "no_creation_here", board: key };
    const periods = period ? [...new Set(period)] : [undefined];
    if (periods.length > 1 && !board.settings.one_period) return { refused: "one_period_only", board: key };
    const names = periods.map((name) => periodOf(board.settings, name, this.store.now()));
    if (period && names.includes(null)) return { refused: "bad_period", board: key };
    const said = run(board, { periods: names.filter((name) => name !== null), segment });
    return windowOf(board.settings) && !("refused" in said) ? { ...said, since: sinceOf(this.store, board, this.store.now()) } : said;
  }

  /*
   * Each call that writes goes through one of the three below. The rule: a call that gives something or turns it on needs room in the day.
   * One that takes away needs none, and writes nothing when nothing is there. test/guard.test.ts has the list of all of them.
   */

  /** For a call that asks for room by itself, because it counts as an event or has a part of the day of its own. No change in it may write more than one may. */
  #spend<Result>(budget: Room, run: () => Result) {
    return this.#write(() => this.store.capped(budget.once, run), budget);
  }

  /** For a call that is no event. With `gives` it needs room. */
  #give<Result>(gives: boolean, budget: Room, run: () => Result) {
    this.store.room = budget;
    if (!gives) return this.#write(run);
    return this.#spend<Result | Refusal>(budget, () => overBudget(this.store, budget, this.store.now()) ?? run());
  }

  /**
   * For a trial that is undone again: a replay, a simulation, one made-up player. Its rows are billed all the same, and nobody knows before how many they are.
   * Each sum in it may write half of what the app has left, so it never takes the app past its room, and one that is too large leaves something for the day.
   */
  #try<Result>(budget: Room, run: () => Result) {
    return this.#write(() => this.store.capped(this.#half(budget.rows), run), budget);
  }

  /** Half of what is left today, up to `end`. */
  #half(end: number) {
    return Math.max(0, end - this.store.today(this.store.now()).rows_written) / 2;
  }

  /** The room of a call that moves all that a guest has. How much that is, the app decides and not the caller, who cannot send less. */
  #moves(budget: Room, end: number): Room {
    return { ...budget, once: Math.max(budget.once, this.#half(end)) };
  }

  /** After a change the alarm comes within the hour, to copy the usage to D1 and to clean up. A timer or a message that is due earlier brings it earlier. */
  async #write<Result>(run: () => Result, room?: Room, extra = false) {
    // Not awaited when it is known, so that a call still runs in one piece. What follows looks again at what a wait can change.
    if (!this.#gone && !this.#sure && (await this.#isPast())) throw new Error(AWAY);
    if (this.#gone) throw new Error("This app was deleted.");
    if (this.store.away()) throw new Error(AWAY);
    this.#step = room?.step ?? this.#step;
    if (room) this.store.room = room;
    if (!extra) this.store.call();
    const result = run();
    this.#sendWords();
    if (room) this.#reopen(room);
    await this.#keep();
    return result;
  }

  /** Beside the answer, so that a room hears at once, also while the alarm sleeps until midnight. A word that does not arrive stays, and the alarm sends it. */
  #sendWords() {
    if (!this.store.words) return;
    this.store.words = false;
    const wipes = this.#wipes;
    const gone = () => wipes !== this.#wipes;
    this.ctx.waitUntil(rooms.sendWords(this.env, this.ctx.id.name!, this.store, gone).catch(this.#notTold));
    this.ctx.waitUntil(modules.sendWords(this.env, this.store, gone).catch(this.#notTold));
  }

  /** Whether the app can do nothing more today: its rows or its running time are used up. Both are there again at midnight UTC. Room for stored data comes with a deletion, at any time. */
  #isFull({ rows, stops }: Room) {
    return stops.some(({ product, who }) => product === "busy" && who === "all") || (this.store.today(this.store.now()).rows_written >= rows && !stops.some(({ product }) => product === "stored"));
  }

  /** The alarm sleeps until midnight when the day is full. A higher limit gives room before that, and then messages and timers go on too. */
  #reopen(room: Room) {
    const [meta] = this.store.all<{ stuck_until: number; wakes: number }>("SELECT stuck_until, wakes FROM meta");
    if (meta!.wakes === FULL_DAY && meta!.stuck_until > Date.now() && !this.#isFull(room)) this.store.change(this.store.now(), () => this.store.all("UPDATE meta SET stuck_until = 0, wakes = 0"));
  }

  /** What was written goes to D1: after each step at once, and nobody waits for it, or else within the hour. */
  async #keep() {
    if (this.store.passed(this.#step) || (this.#owes && Date.now() > this.#told + 10 * SECOND)) this.ctx.waitUntil(this.#tell());
    if (this.#alarm === undefined) this.#alarm = await this.ctx.storage.getAlarm();
    // Not before the wait that the last alarm wrote down, or each call would wake an object that is stuck.
    const { removal, score } = this.#steamDue();
    const next = Math.max(this.store.all<{ stuck_until: number }>("SELECT stuck_until FROM meta")[0]!.stuck_until, Math.min(Date.now() + HOUR, score ?? Infinity, ...this.#due(new Set(["steam"]))));
    await this.#wakeBy(Math.min(next, removal ?? next, modules.wordsDue(this.store) ?? next)); // Nothing holds up a score that has to come off Steam, or a match that has to hear who is gone.
  }

  /** For the deletion of the app: its last counts, and the one thing of it that stays. */
  async tellAll() {
    if (this.#gone || (await this.#isPast())) return; // It told them before it was emptied, and an earlier minute knows less than D1.
    this.store.settle(this.store.now());
    await copyUsage(this.env.DB, this.ctx.id.name!, this.store);
  }

  /** One at a time. What is used while one is on its way goes with the next. When D1 does not answer, the counts stay here, and the next change tries again. */
  async #tell() {
    if (this.#telling) return void (this.#owes = true);
    this.#telling = true;
    try {
      do {
        this.#owes = false;
        this.#told = Date.now();
        if (await this.#isPast()) return; // D1 knows more.
        await countReport(this.env, ({ DB }) => copyUsage(DB, this.ctx.id.name!, this.store));
      } while (this.#owes && !this.#gone);
    } catch (error) {
      this.#owes = true;
      report({ event: "usage_failed", app: this.ctx.id.name, name: (error as Error).name, message: (error as Error).message });
    } finally {
      this.#telling = false;
    }
  }

  /** When the first timer, the first webhook, and the first name, message and title to look at are due, on our clock. */
  #due(skip = new Set<string>()) {
    const timer = skip.has("timers") ? null : firstTimer(this.store);
    const message = skip.has("webhooks") ? null : nextTry(this.store);
    const name = skip.has("names") ? null : firstName(this.store, this.#pauses, Date.now());
    const unread = skip.has("names") ? null : firstUnread(this.store, this.#unread);
    const title = skip.has("names") ? null : made.firstUnseen(this.store, this.#titles);
    const friends = !skip.has("friends") && friendsEnding(this.store) ? 0 : null; // What was turned off goes piece by piece.
    const steam = skip.has("steam") ? null : this.#steamDue();
    const push = this.#askDue(pushLife, pushDue);
    return [timer === null ? null : timer - this.store.offset, message, name, unread, title, friends, steam?.removal ?? null, steam?.score ?? null, push, ...this.#partsDue()].filter((time) => time !== null);
  }
  /** When each part has something to do. During a restore they wait, as the timers do, and one that failed waits by itself. */
  #partsDue() {
    const asked = lives().filter(({ due }) => due);
    if (!asked.length || heldSince(this.store) !== undefined) return [];
    return asked.map((life) => this.#askDue(life, life.due!));
  }
  /** When one part has something to do. It rests after a failure, and is looked at when that is over. One that cannot say it rests for an hour too: this runs after each call that writes, and that call did count. */
  #askDue(life: PartLife, due: (store: Store, now: number) => number | null) {
    const now = Date.now();
    const rest = this.#rests.get(life) ?? 0;
    if (rest > now) return rest;
    try {
      return due(this.store, now);
    } catch (error) {
      report({ event: "alarm_failed", job: "parts", app: this.ctx.id.name, name: (error as Error).name, message: (error as Error).message });
      this.#rests.set(life, now + HOUR);
      return now + HOUR;
    }
  }
  /** Nothing while a wake sends: it looks again at its end. */
  #steamDue() {
    return this.#toSteam.busy ? { removal: null, score: null } : steamDue(this.store, Date.now(), this.#toSteam.rest);
  }

  /** Sets the alarm, unless one comes earlier. Two that we set ourselves are a second apart at least. Each is a billed row. */
  async #wakeBy(time: number) {
    const next = Math.max(time, this.#woke + SECOND);
    if (this.#alarm != null && this.#alarm <= next) return;
    this.#alarm = next;
    this.store.bill(1);
    await this.ctx.storage.setAlarm(next);
  }

  /**
   * The one alarm. It runs the timers that are due, cleans up once a day, sends the messages and copies the usage, and then sleeps until
   * the earliest of all of them. A part that fails stops no other. Nothing is thrown again: after six tries Cloudflare gives up, and then
   * nothing would ever be cleaned.
   */
  override async alarm() {
    this.store.call();
    this.#alarm = null; // It has gone off. A change that arrives while we work sets the next one.
    this.#woke = Date.now();
    const wipes = this.#wipes;
    // Read only when there is something to clean, so about once a day. When D1 does not say, nobody is removed now, and we try again in an hour.
    const end = isClean(this.store, this.store.now()) ? null : await settings(this.env.DB).then(({ last_day }) => endOf(last_day), (error: Error) => error);
    if (wipes !== this.#wipes) return;
    // When D1 does not say what the app has, we go on, but only an object that knows since its start that it is the app of now. Else it could send once more what went out long ago.
    const ask = async () => this.env.DB.prepare(`SELECT ${guards()}, rewound_json IS NOT NULL AS away FROM app WHERE id = ?`).bind(this.ctx.id.name!).first<{ guards: string | null; away: number }>();
    const said = await ask().catch(() => undefined);
    if (wipes !== this.#wipes) return;
    // At an earlier minute, or on the way there or back. What is due waits: a copy is made, and nothing goes out or is lost.
    if (this.#past || said?.away) return this.#wakeBy(Date.now() + 10 * MINUTE);
    if (said === undefined && !this.#sure) return this.#wakeBy(Date.now() + MINUTE);
    this.#sure = true;
    this.store.app = this.ctx.id.name;
    const room = said?.guards ? roomOf(said.guards) : null;
    if (room) {
      this.#step = room.step;
      this.store.room = room;
    }
    // On the free plan Cloudflare lets one wake make 50 calls to the outside. Whoever makes some takes them from here first, and what finds none left stays due.
    const calls: Calls = { left: room?.plan === "paid" ? Infinity : FREE_CALLS };
    // To wait for the answer of a slow server is time that Cloudflare bills. With none left, messages keep their place in the row.
    const waits = !!room && room.stops.some(({ product, who }) => product === "busy" && who === "all");
    const { store } = this;
    const failed = new Set<string>();
    const fail = (job: string, error: unknown) => {
      failed.add(job);
      report({ event: "alarm_failed", job, app: this.ctx.id.name, name: (error as Error).name, message: (error as Error).message });
    };
    const part = <Result>(job: string, run: () => Result) => {
      try {
        return run();
      } catch (error) {
        fail(job, error);
      }
    };
    // Until midnight a wake would only cost more.
    const full = !!room && this.#isFull(room);
    // All that is due, before anything is sent: a slow server must not hold up a warning until the day is over. In rounds, so that requests come in between.
    let ran = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const did = part("timers", () => store.change(store.now(), () => runDue(store, store.now()))) ?? 0;
      ran += did;
      if (did < TIMERS_AT_ONCE || (room && this.#isFull(room))) break;
      await scheduler.wait(0);
      if (wipes !== this.#wipes) return;
    }
    // No await stands between these, so no wipe and no request comes between them.
    // Before the clean-up, which counts nothing that it takes.
    const stepped = part("steam", () => (this.#toSteam.busy || steamAppOf(store) === null ? 0 : store.change(store.now(), () => stepSteam(store, Date.now(), !full)))) ?? 0;
    const more =
      part("clean", () => {
        if (end instanceof Error) throw end;
        return clean(store, store.now(), end, room?.rows ?? 0);
      }) ?? false;
    const parted = part("friends", () => friendsEnding(store) && (endFriends(store, store.now()), true)) ?? false;
    // Each part by itself, so that one that fails stops no other. It is tried again in an hour, and meanwhile the rest of the app keeps its pace.
    const working = lives().filter((life) => life.work && (this.#rests.get(life) ?? 0) <= Date.now());
    let worked = 0;
    if (working.length && heldSince(store) === undefined)
      for (const life of working) {
        const did = part("parts", () => life.work!(store, Date.now(), room));
        if (did === undefined) this.#rests.set(life, Date.now() + HOUR);
        else worked += did;
      }
    // What has to come off Steam goes before anything else, so its calls are set aside until it is its turn.
    const takesOff = this.#steamDue().removal;
    const aside = takesOff !== null && takesOff <= Date.now() ? Math.min(calls.left, removalsDue(store, Date.now())) : 0;
    calls.left -= aside;
    const pushes = (this.#askDue(pushLife, pushDue) ?? Infinity) <= Date.now();
    const lines = waits ? [] : (part("webhooks", () => dueLines(store, Date.now(), pushes ? Math.floor(calls.left / 2) : calls.left)) ?? []);
    calls.left -= lines.length;
    const away = waits ? [] : (part("webhooks", () => dueAway(store, Date.now())) ?? []);
    let named = 0;
    const names = async () => {
      if (!full) named = await this.#lookAtNames(store);
    };
    await Promise.all([
      names().catch((error: unknown) => fail("names", error)),
      (async () => {
        if (lines.length) await this.#send(store, lines).catch((error: unknown) => fail("webhooks", error));
        if (away.length && wipes === this.#wipes) await this.#deliver(store, away).catch((error: unknown) => fail("webhooks", error));
        // More rounds, each with a new look at what may have changed: a wipe, a trip to an earlier minute, the plan and the day. A closed app rests in `#send`, and then nothing is due.
        for (let round = 1; room?.plan === "paid" && lines.length && round < MORE_ROUNDS.most && Date.now() < this.#woke + MORE_ROUNDS.ms; round++) {
          if (wipes !== this.#wipes || failed.has("webhooks")) return;
          const next = part("webhooks", () => dueLines(store, Date.now()));
          if (!next?.length) return;
          const said = await ask().catch(() => undefined);
          if (wipes !== this.#wipes || store.away() || !said?.guards || said.away) return;
          const now = roomOf(said.guards);
          if (now.plan !== "paid" || this.#isFull(now)) return;
          await this.#send(store, next).catch((error: unknown) => fail("webhooks", error));
        }
      })(),
    ]);
    if (wipes !== this.#wipes) return;
    const gone = () => wipes !== this.#wipes;
    this.store.words = false;
    // Only what failed rests, and the rest of the app keeps its pace.
    const rests = (job: string, life: PartLife) => (error: unknown) => (fail(job, error), this.#rests.set(life, Date.now() + rooms.AGAIN), 0);
    const worded = store.extras && rulesOf(store).rooms.length && heldSince(store) === undefined ? await rooms.sendWords(this.env, this.ctx.id.name!, store, gone).catch(rests("rooms", rooms.roomsLife)) : 0;
    if (gone()) return;
    const told = await modules.sendWords(this.env, store, gone).catch((error: unknown) => (fail("module rooms", error), 0)); // Also when the day is full, and whatever the setup says now.
    if (gone()) return;
    // After the webhooks, which left it half of the calls, and before the scores for Steam.
    const pushed = pushes && !waits && !full ? await sendPush(this.env, this.ctx.id.name!, store, calls, room, gone).catch(rests("push", pushLife)) : 0;
    if (gone()) return;
    calls.left += aside;
    // After the webhooks, so that a slow Steam holds up none that was due.
    const steamed = stepped + (await this.#sendToSteam(store, !full, calls).catch((error: unknown) => (fail("steam", error), (this.#toSteam.rest.all = Date.now() + HOUR), 0)));
    if (wipes !== this.#wipes) return;
    // Once, before the room for saves or for creations is full. When no mail can go out, the next alarm tries again.
    for (const [kind, look, told] of [["saves", fullSaves, toldFull], ["creations", made.fullCreations, made.toldCreations]] as const) {
      const percent = part(kind, () => look(store)) ?? null;
      if (percent === null || this.#mailing.has(kind)) continue;
      this.#mailing.add(kind);
      const sent = await tellFull(this.env, this.ctx.id.name!, percent, kind).catch((error: unknown) => fail(kind, error));
      this.#mailing.delete(kind);
      if (wipes !== this.#wipes) return;
      if (sent) told(store, store.now());
    }
    // The usage goes to D1 at each wake, but only once an hour when timers, the clean-up, messages and names wake us often. What is used after the last copy of a day goes after midnight, and copyUsage tells judge that it is late.
    const later = (steamed > 0 || (!full && (ran > 0 || more || parted || worked > 0 || worded > 0 || told > 0 || pushed > 0 || lines.length > 0 || away.length > 0 || named > 0))) && Date.now() < this.#copied + HOUR;
    if (!later) {
      try {
        store.settle(store.now());
        await countReport(this.env, ({ DB }) => copyUsage(DB, this.ctx.id.name!, store));
        this.#copied = Date.now();
      } catch (error) {
        fail("usage", error);
      }
    }
    if (wipes !== this.#wipes) return;
    const now = Date.now();
    const midnight = (Math.floor(now / DAY) + 1) * DAY;
    // What is still due wakes us again in a second. That is right while each wake gets something done, however long the row is: what is done is due no more. When this one did nothing, the next one would do no better.
    const [meta] = store.all<{ stuck_until: number; wakes: number }>("SELECT stuck_until, wakes FROM meta") as [{ stuck_until: number; wakes: number }];
    const still = Math.min(...this.#due()) <= now;
    const broken = ["timers", "webhooks", "names", "friends"].some((job) => failed.has(job));
    const stuck = still && (broken || !(ran + lines.length + away.length + named + steamed + worked + worded + pushed + Number(parted)));
    this.#wakes = stuck ? Math.max(this.#wakes, meta.wakes, 0) + 1 : 0;
    if (stuck && !broken) report({ event: "alarm_stuck", app: this.ctx.id.name, message: "The alarm finished nothing, and something is still due. The next try is in an hour." });
    const wait = stuck ? HOUR : SECOND;
    // Before this moment no change brings the alarm earlier. After a failure a change may do it sooner than we do: it can be over in a minute.
    const until = full ? midnight : stuck ? now + (broken ? Math.min(HOUR, MINUTE * 2 ** this.#wakes) : HOUR) : 0;
    const wakes = full ? FULL_DAY : until ? this.#wakes : 0;
    if (until !== meta.stuck_until || wakes !== meta.wakes) store.change(store.now(), () => store.all("UPDATE meta SET stuck_until = ?, wakes = ?", until, wakes));
    const holds = holdsPeople(store);
    const times = [
      // What failed is tried again in an hour. An empty app does not stay awake for a copy of its usage.
      failed.size && (holds || broken) ? now + HOUR : null,
      more ? now + SECOND : null,
      holds ? now + DAY : null,
      later ? this.#copied + HOUR : null,
      ...this.#due(failed).map((time) => (time <= now ? now + wait : time)),
    ].filter((time) => typeof time === "number");
    if (times.length) await this.#wakeBy(Math.max(full ? midnight : 0, Math.min(...times)));
    const { removal } = failed.has("steam") ? { removal: null } : this.#steamDue();
    if (removal !== null) await this.#wakeBy(removal); // Also when the day is full.
    const word = modules.wordsDue(store);
    if (word !== null) await this.#wakeBy(failed.has("module rooms") ? Math.max(word, now + HOUR) : word); // The same.
  }

  /** Looks at the names that are due, and at messages of players and titles of creations when there is room: app-object/name-check.ts, feedback.ts and creations.ts. Says how many moved on. A stopped app asks no model, and all stays as it is. */
  async #lookAtNames(store: Store) {
    if (Math.min(firstName(store, this.#pauses, Date.now()) ?? Infinity, firstUnread(store, this.#unread) ?? Infinity, made.firstUnseen(store, this.#titles) ?? Infinity) > Date.now()) return 0;
    const app = this.ctx.id.name!;
    const wipes = this.#wipes;
    const live = await this.env.DB.prepare("SELECT test_of FROM app JOIN workspace w ON w.id = app.workspace WHERE app.id = ? AND status = 'live' AND frozen IS NULL").bind(app).first<{ test_of: string | null }>();
    if (wipes !== this.#wipes) return 0;
    const now = Date.now();
    if (!live) {
      this.#pauses.stopped = this.#unread.stopped = this.#titles.stopped = now + HOUR;
      return 0;
    }
    this.#pauses.failed = failedOf(store);
    const { passed, looks, did, unread, titles } = store.change(store.now(), () => {
      const names = { passed: letPass(store, this.#pauses, now), ...takeLooks(store, this.#pauses, now) };
      const unread = takeUnread(store, this.#unread, AT_ONCE - names.looks.length, now);
      return { ...names, unread, titles: made.takeCreations(store, this.#titles, AT_ONCE - names.looks.length - unread.length, now) };
    });
    const test = live.test_of !== null;
    const own = test || !(looks.length || unread.length || titles.length) ? {} : ownWording(store);
    const [ofNames, ofMessages, ofTexts] = [wordsFor("names", own.names), wordsFor("messages", own.messages), wordsFor("texts", own.texts)];
    const lookAt = async ({ name, who, country, again }: (typeof looks)[number]) => {
      const said = test ? testVerdict(name, again) : await lookAtName(this.env, app, name, SHARES[who], ofNames, country, again);
      return typeof said === "string" ? { said, atHome: false } : { said: said.result, atHome: !!said.at_home };
    };
    const read = async (message: (typeof unread)[number]) => {
      const said = test ? testVerdict(message.text) : await lookAtMessage(this.env, app, message.text, ofMessages);
      return { message, said: typeof said === "string" ? said : said.result };
    };
    const see = async (one: made.Unseen) => {
      const said = test ? testVerdict(one.title) : await lookAtText(this.env, app, one.title, ofTexts);
      return { one, said: typeof said === "string" ? said : said.result };
    };
    const [said, marks, seen] = await Promise.all([
      Promise.all(looks.map(async (look) => ({ look, ...(await lookAt(look)) }))),
      Promise.all(unread.map(read)),
      Promise.all(titles.map(see)),
    ]);
    if (wipes !== this.#wipes) return 0;
    store.awake(Date.now() - now); // All at the same moment, so the slowest one counts.
    this.#pauses = pausesAfter(this.#pauses, said.map(({ look, said }) => ({ who: look.who, said })), now, true);
    this.#unread = pausesAfter(this.#unread, marks.map(({ said }) => ({ who: 2, said })), now);
    this.#titles = pausesAfter(this.#titles, seen.map(({ said }) => ({ who: 2, said })), now);
    const after = store.change(store.now(), () => {
      saveFailed(store, this.#pauses.failed);
      for (const one of said) settleLook(store, one.look, one.said, now, one.atHome);
      for (const one of marks) settleUnread(store, one.message, one.said, now);
      for (const { one, said } of seen) made.settleCreation(store, one, said, store.now());
      return letPass(store, this.#pauses, now);
    });
    return passed + looks.length + Number(did) + unread.length + titles.length + after;
  }

  /**
   * Takes actions to the other apps of the studio, one after the other. D1 says right before each one whether it may: worker/studio.ts.
   * This app hears nothing of what became of one over there.
   */
  async #deliver(store: Store, lines: AwayLine[]) {
    const app = this.ctx.id.name!;
    const wipes = this.#wipes;
    for (const line of lines) {
      let done = false;
      try {
        const to = await gate(this.env.DB, app, line.app);
        if (wipes !== this.#wipes) return;
        if (to !== "later") {
          // Looked at after the last wait: a no or a deletion takes a line with it, also one that was about to go.
          const sent = to && awayNow(store, line.number);
          done = !sent || (await appObject(this.env, to).fromStudio(app, line.number, sent, to.room)) === true;
        }
      } catch (error) {
        report({ event: "studio_failed", app, name: (error as Error).name, message: (error as Error).message });
      }
      if (wipes !== this.#wipes) return;
      store.change(store.now(), () => triedAway(store, line, done, Date.now()));
    }
  }

  /**
   * Sends to Steam what changed: app-object/steam.ts. Removals go also from a stopped app and over every limit, and scores only with `may`, from an app that may send webhooks.
   * Says how much it did. When Steam or D1 does not answer, all of it waits for a minute, and nothing is forgotten.
   */
  async #sendToSteam(store: Store, may: boolean, calls: Calls): Promise<number> {
    const state = this.#toSteam;
    const at = Date.now();
    const due = this.#steamDue();
    if (at < state.rest.all) return 0;
    const now = { removal: due.removal !== null && due.removal <= at, score: due.score !== null && due.score <= at };
    if (now.score && !may) state.rest.scores = at + HOUR;
    if (!now.removal && !(now.score && may)) return this.#tellSteamNews(store).then(() => 0);
    if (calls.left <= 0) return 0; // It stays due for the next wake.
    const app = this.ctx.id.name!;
    const wipes = this.#wipes;
    state.busy = true;
    try {
      const at_steam = await steamForAlarm(this.env.DB, app).catch((error: Error) => {
        report({ event: "steam_failed", app, name: error.name, message: error.message });
        return undefined;
      });
      if (wipes !== this.#wipes) return 0;
      if (at_steam === undefined) return void (state.rest.all = at + MINUTE), 0;
      // The key is gone, or the database is an older one. Asked once more in turn, because somebody can be connecting it right now.
      if (at_steam?.steamApp !== steamAppOf(store)) {
        await this.#inTurn(async () => {
          const again = await steamForAlarm(this.env.DB, app);
          if (wipes === this.#wipes && again?.steamApp !== steamAppOf(store) && steamAppOf(store) !== null) store.change(store.now(), () => disconnectSteam(store));
        });
        return 1;
      }
      if (steamLeaves(store) !== null && store.change(store.now(), () => hasLeft(store, Date.now()))) {
        await this.#tellSteamNews(store, true);
        await this.#inTurn(async () => {
          if (wipes === this.#wipes && steamLeaves(store) !== null) await this.#endSteam();
        });
        return 1;
      }
      const { steamApp, key, live } = at_steam!;
      if (now.score && !live) state.rest.scores = at + HOUR;
      // Somebody else in this copy found out a moment ago that Steam refuses it: a sign-in.
      if (key && isPaused(steamApp, key)) return void (state.rest.all = at + MINUTE), 0;
      const { groups, did } = store.change(store.now(), () => planSteam(store, at, now.score && may && live, calls.left));
      calls.left -= groups.reduce((sum, { tasks }) => sum + tasks.length, 0);
      let stop = (key ? null : "steam_refused") as "steam_refused" | "steam_slow" | "down" | null; // The loop below sets it, which TypeScript does not see.
      let arrived = false;
      const went = new Map<SteamTask, NonNullable<ReturnType<typeof valueOf>>>();
      const from = Date.now();
      const send = async (tasks: SteamTask[]) => {
        for (const task of tasks) {
          if (stop || wipes !== this.#wipes || Date.now() > from + STEAM_STARTS) return;
          // By what stands at this moment: the player can have said no a second ago.
          const value = valueOf(store, task);
          if (!value) {
            task.said = "none";
            continue;
          }
          went.set(task, value);
          const { steam } = task;
          const said = await ("remove" in value ? removeScore(steamApp, key!, steam, value.remove) : "names" in value ? unlock(steamApp, key!, steam, value.names) : setScore(steamApp, key!, steam, value.board, value.score));
          if (said === "refused") stop = "steam_refused";
          else if (said === "slow") stop = "steam_slow";
          else task.said = said;
          if (said === "ok") arrived = true;
          // As for webhooks: when nothing arrived yet, the rest would only wait too.
          if (said === "later" && !arrived) stop ??= "down";
        }
      };
      // The first call goes alone. A key that Steam refuses, or a Steam that is down, then costs one call and not six.
      const [first] = groups;
      if (first) await send(first.tasks.slice(0, 1));
      const left = groups.map(({ tasks }, i) => (i ? tasks : tasks.slice(1)));
      await Promise.all(Array.from({ length: STEAM_AT_ONCE }, async () => { for (let tasks; (tasks = left.shift()); ) await send(tasks); }));
      if (wipes !== this.#wipes) return 0;
      store.awake(Date.now() - from);
      if (stop === "down") state.rest.all = Date.now() + MINUTE;
      if (groups.length) store.change(store.now(), () => settleSteam(store, groups, went, stop, Date.now()));
      await this.#tellSteamNews(store);
      return did + groups.length;
    } finally {
      state.busy = false;
    }
  }

  /** What the owners have to hear of Steam. A mail that does not go out is tried again with the next one. */
  async #tellSteamNews(store: Store, last = false) {
    const news = this.#mailing.has("steam") ? null : steamNews(store, Date.now(), last);
    if (!news) return;
    const app = this.ctx.id.name!;
    const wipes = this.#wipes;
    this.#mailing.add("steam");
    const failed = (error: Error) => (report({ event: "steam_not_told", app, name: error.name, message: error.message }), false);
    const refused = news.refused && (await tellSteamRefused(this.env, app).catch(failed));
    const not_removed = news.not_removed > 0 && (await tellNotRemoved(this.env, app, news.not_removed).catch(failed));
    this.#mailing.delete("steam");
    if (wipes === this.#wipes) store.change(store.now(), () => steamTold(store, news, { refused, not_removed }, Date.now()));
  }

  /** Sends messages, and then writes down in one change how each try went. */
  async #send(store: Store, lines: Line[]) {
    const app = this.ctx.id.name!;
    const wipes = this.#wipes;
    const live = await this.env.DB.prepare("SELECT 1 FROM app JOIN workspace w ON w.id = app.workspace WHERE app.id = ? AND status = 'live' AND frozen IS NULL").bind(app).first();
    if (wipes !== this.#wipes) return;
    const from = Date.now();
    // A stopped app calls nobody, so nothing failed: no try counts, and no webhook goes off.
    if (!live) return store.change(store.now(), () => restAll(store, from + HOUR));
    const answers = await deliverAll(this.env, app, lines);
    if (wipes !== this.#wipes) return;
    store.awake(Date.now() - from);
    const off = store.change(store.now(), () => answers.map(({ line, status }) => tried(store, line, status, Date.now())).filter((url) => url !== null));
    // Each by itself, so that a failure of D1 does not keep the news of the next one.
    for (const url of off) await tellOff(this.env, app, url).catch((error: Error) => report({ event: "webhook_off_not_told", app, name: error.name, message: error.message }));
  }
}

/**
 * The only way to an app's object. No other code names one.
 * The app row comes from the key or the signed-in member, never from the request.
 * The place is part of the object's identity, so it can never change. The local runtime has no places, and a real build has no way around them.
 */
export const appObject = (env: Env, app: { id: string; jurisdiction: DurableObjectJurisdiction }) =>
  (import.meta.env.DEV ? env.APPS : env.APPS.jurisdiction(app.jurisdiction)).getByName(app.id);
