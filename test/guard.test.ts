import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { saveBoards } from "../worker/app-object/board";
import { DAY } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { dueAway, dueLines, nextTry } from "../worker/app-object/outbox";
import { guestScores, startGuest } from "../worker/app-object/made";
import { guestMove } from "../worker/app-object/signed-in";
import { countEvent } from "../worker/app-object/score";
import type { Store } from "../worker/app-object/store";
import { runCup } from "../worker/app-object/tournament";
import { createApp } from "../worker/apps";
import { recordDeletion } from "../worker/players";
import { board, codeBatch, gameSave, importBatch, newsInput, playerMessage, setup } from "../worker/schemas";
import { madeStudio, studioOf } from "./agent";
import { room } from "./room";

const [source] = Object.values(import.meta.glob<string>("../worker/app-object.ts", { query: "?raw", import: "default", eager: true }));

/* What one app may write in a day, and that nobody gets past it. */

const LOTS = room(1e9);
const BUDGET = room(900); // 27,000 rows, of which strangers may use 21,000. One change may write 5,000.
const HOUR = 3_600_000;
const NOON = Date.parse("2042-03-04T12:00:00Z"); // Far ahead, so that no alarm goes off by itself.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOON }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = (name: string) => appObject(env, { id: name, jurisdiction: "eu" });
const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(open(name), (object) => run(object.store, object));
const today = (store: Store) => store.today(store.now());
const written = (store: Store) => today(store).rows_written;
const setRows = (store: Store, rows: number) => store.all("INSERT INTO usage_day (day, rows_written) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET rows_written = ?2", new Date().toISOString().slice(0, 10), rows);
const boards = (store: Store, n = 1, more: object = {}) =>
  saveBoards(store, Array.from({ length: n }, (_, i) => board.parse({ key: `b${i}`, title: "B", mode: "best", ...more })), false, Date.now());
const score = (store: Store, player: string, points: number, budget = LOTS, on = ["b0"]) =>
  countEvent(store, { player, key: randomBytes(8).toString("hex"), at: Date.now(), scores: on.map((board) => ({ board, score: points })) }, budget, Date.now()) as any;
const OPEN = { most: 1000, run_code: true, least_seconds: 5, unchecked: true };

/** An app where each of these calls would work: a player, two guests, a team, codes, a run and another app of the studio. */
async function whole(name: string) {
  const object = open(name);
  return runInDurableObject(object, async (app) => {
    const { store } = app;
    const said = await app.saveSetup(
      setup.parse({
        names: true, crashes: true, friends: "open", teams: { size: 5 }, feedback: true, messages: { push: {} }, saves: { from: "game" }, creations: { from: "server", show: "at_once", contact: "https://game.example/report" },
        invites: {}, invite_links: { referral: { on: null, counts_as: "tap" } }, recent_players: true, groups: [{ key: "city", title: "City" }],
        boards: [{ key: "b0", title: "B", mode: "best", public: true }, { key: "g", title: "G", mode: "best", ...OPEN }, { key: "ratings", title: "Ratings", mode: "latest" }],
        currencies: [{ key: "coins", title: "Coins" }],
        products: [{ key: "pack", title: "Pack", kind: "once", apple: "pack", gives: [{ currency: "coins", amount: 1 }] }], purchases: { apple: ["com.example.game"] },
        streaks: [{ key: "daily", title: "Daily", on: "play", every: "day" }],
        goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 10 }] }],
        counters: [{ key: "taps", title: "Taps" }, { key: "all", title: "All", for: "everyone" }],
        items: [{ key: "hat", title: "Hat", slots: ["head"] }, { key: "potion", title: "Potion", stack: true, price: { currency: "coins", amount: 1 } }],
        rooms: [
          { key: "chat", title: "Chat", seats: { least: 2, most: 4 }, moves: "free", matchmaking: { wait_seconds: 60 } },
          { key: "judged", title: "Judged", seats: { least: 2, most: 2 }, moves: "free", referee: "server" },
          { key: "days", title: "Days", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 86_400, away_seconds: null, referee: "rules", matchmaking: { wait_seconds: 60, wait_days: 3 }, stand_ins: { from: "everyone" } },
        ],
        ladders: [{ key: "ranked", title: "Ranked", board: "ratings", referee: "server" }],
        tournaments: ["opens", "runs"].map((key) => ({ key, title: key, kind: "knockout", starts: new Date(NOON + HOUR).toISOString(), sign_up_minutes: 120, from: "signed_in" })),
      }) as never,
      LOTS,
    );
    expect(said).toMatchObject({ saved: true });
    countEvent(store, { player: "p", key: "first", at: NOON, name: "Quillon", scores: [{ board: "b0", score: 5 }] } as never, LOTS, NOON);
    score(store, "guest", 1);
    store.change(NOON, () => store.all("UPDATE player SET guest = 1 WHERE external_id = 'guest'"));
    await app.saveTeam("t", "Finches", LOTS);
    for (const [one, other] of [["p", "mate"], ["p", "foe"]]) (score(store, other!, 1), await app.relate({ id: one! }, { id: other! }, { as: "friend", agreed: true }, LOTS));
    score(store, "new", 1);
    await app.setSwitches({ id: "p" }, { takes_followers: true }, LOTS);
    const { code: friendly } = (await app.friendCode({ id: "mate" }, LOTS)) as { code: string };
    score(store, "pal", 1);
    for (const id of ["mate", "p"]) await app.relate({ id: "pal" }, { id }, { as: "friend", agreed: true }, LOTS);
    await app.invite({ id: "mate" }, { id: "pal" }, null, LOTS);
    const { code: link } = (await app.makeInviteLink({ id: "guest" }, null, LOTS)) as { code: string };
    await app.useInviteLink({ id: "mate" }, link, LOTS);
    await app.setGroups({ id: "guest" }, { groups: { city: "lisbon" } }, LOTS);
    const { player } = startGuest(store, LOTS, NOON) as { player: string };
    for (const item of ["hat", "potion"]) await app.changeItem("p", { item, amount: 1, to_zero: false, reason: "start" }, `start-${item}`, LOTS);
    await app.points("p", { currency: "coins", amount: 5, to_zero: false, reason: "start" }, "start-coins", LOTS);
    await app.wearItem({ id: "p" }, "head", "hat", LOTS);
    await app.saveGiftCodes("launch", codeBatch.parse({ title: "Launch", gives: [{ item: "hat", amount: 1 }], ends: "2042-04-01T00:00:00Z" }), LOTS);
    const { code } = (await app.moveCode("p", "move", LOTS)) as { code: string };
    const { code: guestly } = (await app.guestCode(player, LOTS)) as { code: string };
    store.change(NOON, () => store.all("UPDATE meta SET studio_from = '[\"other\"]'"));
    const built = async (id: string) => ((await app.publishCreation({ id }, { title: "Ice cave", tags: [], content: "x" }, `built ${id}`, LOTS)) as { code: string }).code;
    const [own, theirs, away] = [await built("p"), await built("mate"), await built("foe")];
    await app.hideCreation({ id: "foe" }, away, true, LOTS);
    await app.likeCreation({ id: "p" }, theirs, true, LOTS);
    const { run } = (await app.guestRun(player, "g", LOTS)) as { run: string };
    await app.signIn({ ...proof("pl_one", "google", "n1"), server: false }, LOTS);
    const { code: first } = (await app.linkCode(proof("pl_one", "google", "n2"), LOTS)) as { code: string };
    await app.link(proof("pl_two", "apple", "n3"), first, undefined, LOTS);
    const { code: joins } = (await app.linkCode(proof("pl_one", "google", "n4"), LOTS)) as { code: string };
    store.change(NOON, () => (store.all("INSERT INTO steam_state (one, steam_app) VALUES (1, 480)"), store.all("INSERT INTO steam_player (player, steam, sign_in, yes, sent_json) SELECT number, external_id, 'pl_x', 1, '{\"boards\":{\"1\":2}}' FROM player WHERE external_id IN ('p', ?)", player)));
    store.change(NOON, () => store.all("INSERT INTO crash (id, kind, created, day) VALUES ('AAAAAAAAAAAAAAAA', 'error', ?, '2026-09-23')", NOON));
    const { handle } = store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = 'p'")[0]!;
    // Rooms: one with a code, one that is over, and one that waits for the server.
    const { player: other } = startGuest(store, LOTS, NOON) as { player: string };
    const { room: private_, code: door } = (await app.makeRoom(player, { kind: "chat" }, "mine", LOTS)) as { room: string; code: string };
    const { room: over } = (await app.makeRoom(other, { kind: "chat" }, "over", LOTS)) as { room: string };
    await app.roomOver(over, { why: "empty", result: null, gone: [], disputed: [] }, [], { rows: 0, requests: 0, busy: 0 }, LOTS);
    const { room: judged } = (await app.serverRoom({ key: "j", kind: "judged", players: ["guest", "new"] }, LOTS)) as { room: string };
    await app.roomStarts(judged, [0, 1]);
    await app.roomOver(judged, { why: "server", result: null, gone: [], disputed: [] }, [], { rows: 0, requests: 0, busy: 0 }, LOTS);
    // A match over days: somebody waits for strangers, one player left a team behind, and one is the developer's.
    expect(await app.saveWebhook({ url: "https://game.example/rules", events: ["room.move"], off: false } as never, LOTS)).toHaveProperty("secret");
    expect(await app.findMatch(player, { kind: "days" }, null, LOTS)).toMatchObject({ found: false });
    expect(await app.leaveBehind({ id: "p" }, "days", TEAM, LOTS)).toHaveProperty("until");
    expect(await app.leaveHouse("days", "robin", TEAM, LOTS)).toHaveProperty("saved_at");
    const { stand_ins } = app.offer(player, "days") as { stand_ins: { id: string; house: boolean }[] };
    await app.saveSetup(setup.parse({ names: { from: "everyone" } }) as never, LOTS); // Now, because an event sets no name after it.
    const hello = playerMessage.parse({ title: "Hello", text: "A gift for you", gift: [{ currency: "coins", amount: 5 }] });
    await app.sendMessages({ players: ["p"], message: hello }, "gift", LOTS);
    const { id: message } = store.all<{ id: number }>("SELECT id FROM inbox")[0]!;
    const { id: news } = (await app.saveNews(newsInput.parse({ message: hello, ends: new Date(Date.now() + DAY).toISOString() }), {}, LOTS)) as { id: number };
    for (const id of [{ id: "p" }, { holder: player }]) await app.setPush(id, { push: true, news: true }, LOTS);
    const { id: asked } = (await app.feedback("p", { ...text, occurred_at: Date.now() } as never, "asked", LOTS)) as { id: string };
    // Tournaments: one that is open, and one that runs.
    const cups = () => store.all<{ id: string; key: string }>("SELECT cup.id, key FROM cup JOIN extra ON extra.id = tournament ORDER BY key").map(({ id }) => id) as [string, string];
    for (const { ref } of store.all<{ ref: string }>("SELECT ref FROM timer WHERE kind = 'cup'")) store.change(NOON, () => runCup(store, ref, NOON, LOTS));
    const [cup, runs] = cups();
    for (const [id, tournament] of [["new", cup], ["pal", runs], ["guest", runs]] as const) expect(await app.joinCup({ id }, tournament, LOTS)).toMatchObject({ in: true });
    store.change(NOON, () => runCup(store, runs, NOON + HOUR, LOTS));
    store.change(NOON, () => store.all("UPDATE player SET device = 2 WHERE external_id = 'pal'"));
    const pal = { id: "pal", handle: store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = 'pal'")[0]!.handle, until: NOON + DAY };
    return { app: object, cup, runs, pal, own, theirs, away, message, news, asked, hello, player, code, guestly, friendly, link, joins, run, handle, other, room: private_, door, over, judged, stand_in: stand_ins.find(({ house }) => house)!.id };
  });
}

type Fixture = Awaited<ReturnType<typeof whole>>;
type Calls = Record<string, (made: Fixture) => unknown[]>;
const AT = new Date(NOON).toISOString();
const TEAM = { data: { team: ["owl"] }, card: { power: 1 } };
const text = { kind: "bug", text: "It stops here." };
const proof = (id: string, provider: "google" | "apple" | "steam", nonce: string) => ({ id, provider, nonce, ends: NOON + HOUR });

const BOUGHT = { store: "apple", id: "one", app: "com.example.game", product: "pack", kind: "once", quantity: 1, test: false, bought: NOON, ends: null, said: NOON, refunded: null };

/** These give or turn on, so they need room. Each has the arguments of a call that would work if there was some. The budget is `BUDGET`. */
const NEED_ROOM: Calls = {
  countOpened: ({ player }) => [player, { kind: "direct" }, BUDGET],
  record: () => [{ player: "p", key: "k", at: NOON, scores: [{ board: "b0", score: 9 }] }, BUDGET],
  look: () => ["p", { avatar: 1 }, NOON, BUDGET],
  decideName: () => ["p", "allow", BUDGET],
  reportName: ({ handle }) => [handle, "Quillon", BUDGET],
  checkNames: () => [BUDGET],
  saveTeam: () => ["u", "Wrens", BUDGET],
  joinTeam: () => ["t", "p", "member", BUDGET],
  decideTeamName: () => ["t", "allow", BUDGET],
  import: () => [importBatch.parse({ board: "b0", entries: [{ player: "q", occurred_at: AT, score: 1 }] }), BUDGET],
  importProgress: () => [{ players: [{ player: "q", occurred_at: NOON, points: [{ currency: "coins", balance: 1 }] }] }, BUDGET],
  merge: () => ["p", { guest: "guest", add: false }, "k", BUDGET],
  moveCode: () => ["p", "recovery", BUDGET],
  useMoveCode: ({ code }) => [code, BUDGET],
  passkeyOptions: () => ["p", { site: "game.example", name: "Game" }, "Player", BUDGET],
  savePasskey: () => ["p", {}, BUDGET],
  usePasskey: () => [{}, BUDGET],
  startRun: () => [{ player: "p", board: "b0" }, BUDGET],
  answerProof: () => ["AAAAAAAAAAAAAAAA", true, BUDGET],
  startGuest: () => [BUDGET],
  signIn: () => [{ id: "pl_a", nonce: "n", ends: NOON + HOUR, server: false }, BUDGET],
  linkCode: () => [proof("pl_one", "google", "n"), BUDGET],
  link: ({ joins }) => [proof("pl_new", "steam", "n"), joins, undefined, BUDGET],
  serverJoin: () => ["p", proof("pl_new", "steam", "n"), { add: false }, BUDGET],
  guestRun: ({ player }) => [player, "g", BUDGET],
  guestScores: ({ player, run }) => [player, { key: "k", scores: [{ board: "g", score: 1, run }] }, BUDGET],
  guestCode: ({ player }) => [player, BUDGET],
  guestMove: ({ guestly }) => [{ code: guestly }, BUDGET],
  feedback: () => ["p", { ...text, occurred_at: NOON }, "k", BUDGET],
  guestFeedback: ({ player }) => [player, text, "k", BUDGET],
  finishFeedback: () => ["AAAAAAAAAAAAAAAA", false, BUDGET],
  stopFeedback: () => ["p", false, BUDGET],
  putSave: () => [{ id: "p" }, "main", { base: 0, data: "x" }, BUDGET],
  publishCreation: () => [{ id: "p" }, { title: "Ice cave", tags: [], content: "x" }, "k", BUDGET],
  changeCreation: ({ own }) => [{ id: "p" }, own, { version: 1, content: "y" }, BUDGET],
  playCreation: ({ theirs }) => [{ id: "p" }, theirs, BUDGET],
  reportCreation: ({ theirs }) => [{ id: "p" }, theirs, "other", BUDGET],
  friendCode: () => [{ id: "p" }, BUDGET],
  takeFriendCode: ({ friendly }) => [{ id: "new" }, friendly, BUDGET],
  giveGoal: () => ["p", "ten", 1, "k", BUDGET],
  invite: () => [{ id: "p" }, { id: "pal" }, null, BUDGET],
  makeInviteLink: () => [{ id: "p" }, null, BUDGET],
  useInviteLink: ({ link }) => [{ id: "new" }, link, BUDGET],
  confirmReferral: () => ["mate", BUDGET],
  acceptInvite: () => [{ id: "pal" }, { id: "mate" }, BUDGET],
  playedTogether: () => [["mate", "pal"], BUDGET],
  saveBoards: () => [[board.parse({ key: "b9", title: "B", mode: "best" })], false, BUDGET],
  saveSetup: () => [setup.parse({ boards: [{ key: "b9", title: "B", mode: "best" }] }), BUDGET],
  studio: () => ["p", true, BUDGET],
  countPurchase: () => [{ id: "p" }, BOUGHT, { isTest: false, strangers: false }, BUDGET],
  purchaseNews: () => [[{ ...BOUGHT, id: "early", what: "refunded", at: NOON, refunded: NOON }], false, BUDGET],
  points: () => ["p", { currency: "coins", amount: 5 }, "k", BUDGET],
  streak: () => ["p", { streak: "daily", freezes: 1, utc_offset: 0 }, "k", BUDGET],
  counter: () => ["p", { counter: "taps", add: 1 }, "k", BUDGET],
  markCrash: () => ["AAAAAAAAAAAAAAAA", { state: "ignored" }, BUDGET],
  setTotal: () => [{ counter: "all", set: 1 }, BUDGET],
  fromStudio: () => ["other", 1, { player: "p", action: "go", amount: 1 }, BUDGET],
  saveWebhook: () => [{ url: "https://game.example/hook", events: ["level.up"] }, BUDGET],
  saveModule: () => ["export default () => 1", { judge: true, room: false, rules: null }, BUDGET],
  newSecret: () => ["AAAAAAAAAAAAAAAA", BUDGET],
  addSigningKey: () => [BUDGET],
  sendAgain: () => [1, BUDGET],
  sendSteamAgain: () => [BUDGET],
  readUpTo: () => [{ id: "p" }, undefined, BUDGET],
  takeGift: ({ message }) => [{ id: "p" }, message, BUDGET],
  takeNews: ({ news }) => [{ id: "p" }, news, BUDGET],
  sendMessages: ({ hello }) => [{ players: ["p"], message: hello }, "k", BUDGET],
  saveNews: ({ hello }) => [newsInput.parse({ message: hello, ends: new Date(Date.now() + DAY).toISOString() }), {}, BUDGET],
  answerFeedback: ({ asked }) => [asked, "It works now.", BUDGET],
  testWebhook: () => ["AAAAAAAAAAAAAAAA", BUDGET],
  changeItem: () => ["p", { item: "hat", amount: 1, to_zero: false, reason: "shop" }, "k", BUDGET],
  buyItem: () => [{ id: "p" }, { item: "potion", amount: 1, price: { currency: "coins", amount: 1 } }, "k", BUDGET],
  consumeItem: () => [{ id: "p" }, { item: "potion", amount: 1 }, "k", BUDGET],
  saveGiftCodes: () => ["more", codeBatch.parse({ title: "More", gives: [{ item: "hat", amount: 1 }], ends: "2042-04-01T00:00:00Z" }), BUDGET],
  makeGiftCodes: () => ["launch", 5, "k", BUDGET],
  redeemCode: () => [{ id: "p" }, "NONE", { player: false, guests: false }, "k", BUDGET],
  makeRoom: ({ player }) => [player, { kind: "chat" }, "new", BUDGET],
  joinRoom: ({ other, door }) => [other, { code: door }, BUDGET],
  findMatch: ({ other }) => [other, { kind: "days" }, null, BUDGET],
  leaveBehind: () => [{ id: "mate" }, "days", TEAM, BUDGET],
  against: ({ player, stand_in }) => [player, { kind: "days", stand_in }, null, BUDGET],
  leaveHouse: () => ["days", "wren", TEAM, BUDGET],
  serverRoom: () => [{ key: "k", kind: "judged", players: ["guest", "new"] }, BUDGET],
  answerRoom: ({ judged }) => [judged, null, BUDGET],
  enterLine: () => [{ player: "p", ended: 0 }, "chat", BUDGET],
  rematch: ({ over }) => [over, [0], BUDGET],
  resetRating: () => ["p", "ranked", BUDGET],
  joinCup: ({ cup }) => [{ id: "mate" }, cup, BUDGET],
  readyCup: ({ pal, runs }) => [pal, runs, "1-1", BUDGET],
  resultOfMatch: ({ runs }) => [runs, "1-1", { game: 1, winner: "guest" }, BUDGET],
};
/** These need room only for the half that gives. What takes away stands in the next list. */
const NEED_ROOM_FOR_A_YES: Calls = {
  hide: () => ["p", "nobody", BUDGET],
  keepName: () => ["p", "Wrenna", true, BUDGET],
  restrict: () => ["kept", false, BUDGET],
  chooseSegments: () => ["p", true, BUDGET],
  likeCreation: ({ theirs }) => [{ id: "new" }, theirs, true, BUDGET],
  hideCreation: ({ away }) => [{ id: "foe" }, away, false, BUDGET],
  decideCreation: ({ theirs }) => [theirs, { decision: "keep", version: 1, changed_at: NOON }, BUDGET],
  stopCreations: () => ["new", false, BUDGET],
  setSwitches: () => [{ id: "new" }, { takes_requests: true }, BUDGET],
  relate: () => [{ id: "p" }, { id: "new" }, { as: "friend", agreed: true }, BUDGET],
  setGroups: () => [{ id: "p" }, { groups: { city: "porto" } }, BUDGET],
  guestChoice: ({ player }) => [player, "segments", true, BUDGET],
  setGuestName: ({ player }) => [player, { name: "Wrenna", check: false }, BUDGET],
  wearItem: () => [{ id: "p" }, "head", "hat", BUDGET],
  wearOutfit: () => [{ id: "p" }, { head: "hat" }, BUDGET],
  setPush: () => [{ id: "guest" }, { push: true }, BUDGET],
};
/** These take away, so nothing stops them, and the same again writes nothing. */
const TAKE_AWAY: Record<string, [method: string, args: (made: Fixture) => unknown[]]> = {
  "a player's no to segments": ["chooseSegments", () => ["p", false, BUDGET]],
  "a player's no to push": ["setPush", () => [{ id: "p" }, { push: false }, BUDGET]],
  "a player's no to news by push": ["setPush", ({ player }) => [{ holder: player }, { news: false }, BUDGET]],
  "a guest's no to segments": ["guestChoice", ({ player }) => [player, "segments", false, BUDGET]],
  "a guest who hides": ["guestChoice", ({ player }) => [player, "hidden", true, BUDGET]],
  "a player who hides, by the server": ["hide", () => ["p", "public", BUDGET, null, true]],
  "a guest's name that goes": ["setGuestName", ({ player }) => [player, { name: null, check: false }, BUDGET]],
  "a player's no to the other apps": ["studio", () => ["p", false, BUDGET]],
  "a name that the server takes away": ["look", () => ["p", undefined, NOON + 1, BUDGET, null]],
  "a name that is refused": ["decideName", () => ["p", "refuse", BUDGET, "Quillon"]],
  "a team name that is refused": ["decideTeamName", () => ["t", "refuse", BUDGET, "Wrens"]],
  "a name that is stopped": ["decideName", () => ["p", "stop", BUDGET]],
  "a team name that is stopped": ["decideTeamName", () => ["t", "stop", BUDGET]],
  "a player's no to Steam": ["stopSteam", () => [{ id: "p" }]],
  "accounts deleted at Steam": ["forgetSteamAccounts", () => [[{ id: "pl_gone", steam: "76561197960287930" }], NOON]],
  "a guest's no to Steam": ["stopSteam", ({ player }) => [{ holder: player }, true]],
  disconnectSteam: ["disconnectSteam", () => [{ user: "owner of w", workspace: "w", role: "owner" }]],
  leaveSteam: ["leaveSteam", () => [{ user: "owner of w", workspace: "w", role: "owner" }]],
  "messages that are stopped": ["stopFeedback", () => ["p", true, BUDGET]],
  "a message that is done": ["finishFeedback", () => ["AAAAAAAAAAAAAAAA", true, BUDGET]],
  "an item that a player takes off": ["wearItem", () => [{ id: "p" }, "head", null, BUDGET]],
  "an outfit that a player takes off": ["wearOutfit", () => [{ id: "p" }, {}, BUDGET]],
  deleteGiftCodes: ["deleteGiftCodes", () => ["launch"]],
  "a like that is taken back": ["likeCreation", ({ theirs }) => [{ id: "p" }, theirs, false, BUDGET]],
  "a creation that its maker hides": ["hideCreation", ({ own }) => [{ id: "p" }, own, true, BUDGET]],
  "a creation that is taken down": ["decideCreation", ({ theirs }) => [theirs, { decision: "take_down", reason: "other", version: 1, changed_at: NOON }, BUDGET]],
  "a maker who is stopped": ["stopCreations", () => ["p", true, BUDGET]],
  removeCreation: ["removeCreation", ({ own }) => [{ id: "p" }, own]],
  hide: ["hide", () => ["p", "everyone", BUDGET]],
  "a player whom the developer only keeps": ["restrict", () => ["p", true, BUDGET]],
  "a player who is blocked": ["relate", () => [{ id: "p" }, { id: "foe" }, { as: "block" }, BUDGET]],
  "a friend who is removed": ["unrelate", () => [{ id: "p" }, { id: "mate" }, BUDGET]],
  "a player who takes no followers": ["setSwitches", () => [{ id: "p" }, { takes_followers: false }, BUDGET]],
  "an invite to play that is declined": ["removeInvite", () => [{ id: "pal" }, { id: "mate" }]],
  "a link that is taken back": ["removeInviteLink", ({ link }) => [{ id: "guest" }, link]],
  "a player who leaves a group": ["setGroups", () => [{ id: "guest" }, { groups: { city: null } }, BUDGET]],
  "a player's no to groups": ["setGroups", () => [{ id: "guest" }, { on: false }, BUDGET]],
  dropModule: ["dropModule", () => []],
  leaveTeam: ["leaveTeam", () => ["t", "p"]],
  deleteTeam: ["deleteTeam", () => ["t"]],
  "a sign-in that the player takes away": ["unlink", () => [proof("pl_one", "google", "n"), "pl_two"]],
  serverUnlink: ["serverUnlink", () => ["pl_one", "pl_two"]],
  "a player who leaves with a sign-in": ["leave", () => [proof("pl_two", "google", "n2"), BUDGET]],
  removePasskey: ["removePasskey", () => ["p", "AAAA"]],
  removeFeedback: ["removeFeedback", () => [{ id: "p" }, "AAAAAAAAAAAAAAAA"]],
  removeMessage: ["removeMessage", ({ message }) => [{ id: "p" }, message]],
  endNews: ["endNews", ({ news }) => [news]],
  clearFeedback: ["clearFeedback", () => [{ done: true }]],
  deleteSave: ["deleteSave", () => [{ id: "p" }, "main", NOON]],
  clearSaves: ["clearSaves", () => []],
  removeEntry: ["removeEntry", () => ["p", "b0", ""]],
  "a mark that a person calls fine": ["markFine", () => ["p", "b0", ""]],
  removeGoal: ["removeGoal", () => ["p", "ten"]],
  clearCrashes: ["clearCrashes", () => [{ all: true }]],
  dropPicture: ["dropPicture", () => ["AAAAAAAAAAAAAAAA"]],
  removeWebhook: ["removeWebhook", () => ["AAAAAAAAAAAAAAAA"]],
  endSigningKey: ["endSigningKey", () => [1]],
  leaveRoom: ["leaveRoom", ({ player, room }) => [player, room]],
  stopFinding: ["stopFinding", ({ player }) => [player, "days"]],
  "a team that a player takes back": ["takeBack", () => [{ id: "p" }, "days"]],
  dropHouse: ["dropHouse", () => ["days", "robin"]],
  closeRoom: ["closeRoom", ({ judged }) => [judged]],
  "a player who leaves a tournament": ["leaveCup", ({ cup }) => [{ id: "new" }, cup]],
  stopCup: ["stopCup", ({ cup }) => [cup]],
  removeGuests: ["removeGuests", () => [{ from: NOON - 1000, to: NOON + 1000, check: false }]],
  eraseGuest: ["eraseGuest", ({ player }) => [player, BUDGET]],
  erase: ["erase", () => ["p", NOON, BUDGET]],
};
/**
 * These ask for room by themselves, and their own tests say how, but for the restore, whose rows are not the app's.
 * `endSecrets` takes away and is never refused. The same again writes, because a player can have signed in again in between: test/player-sign-in.test.ts. `countKey` counts a call that was answered already: test/traces.test.ts.
 * `connectSteam` writes one row, for an owner who has the key of a Steam app: test/steam-sync.test.ts.
 * `newSteamKey` ends a pause, for an admin who gave Steam a key that it took: the same file.
 * `addCrash` has a cap of its own and never tells the game that the room is full: test/crashes.test.ts.
 * What a room asks of its app: a running match counts what it used also on a full day, and hears then that it has to end, and a result waits for the next day. A group from the line gets its refusal in a field of its own: test/rooms.test.ts.
 * `setDevice` needs a key in D1 before it writes, and `removeDevice` a device: test/push.test.ts.
 * `rulesFailed` writes over one row of a webhook, after a question that got no good answer: test/rules.test.ts.
 * `setChildren` takes away where players play when an app is made for children, and writes one mark: test/sources.test.ts.
 * `openModuleRoom` asks for room only for a new room, and `moduleRoomTicket` for none: a room that is open takes its players on a full day too. The others of a module room take away, or are what such a room and an upload say: test/module-room-deletion.test.ts.
 * `moduleFailed` does the same to the row of the module, once a minute: test/rules.test.ts.
 * `setMailCode` writes one row for each mail, and the number of mails is the limit: test/player-mail.test.ts.
 */
const BY_THEMSELVES = ["openModuleRoom", "moduleRoomTicket", "cutModuleRoom", "endModuleRoom", "followModule", "moduleRoomReport", "moduleFailed", "setChildren", "setMailCode", "endSecrets", "countKey", "recordAll", "replay", "play", "simulate", "countOpen", "countSegments", "restorePart", "namesBack", "forward", "resetClock", "connectSteam", "newSteamKey", "addCrash", "roomFromLine", "roomStarts", "roomReport", "roomOver", "unseat", "roomTurn", "roomRemind", "setDevice", "removeDevice", "rulesFailed"];

const callOf = (made: Fixture, method: string, args: unknown[]) => runInDurableObject(made.app, (app) => (app as unknown as Record<string, (...args: unknown[]) => Promise<any>>)[method]!(...args));

describe("every method that writes", () => {
  it("needs room or takes away: a new one must choose", () => {
    const methods = [...source!.matchAll(/^  (?:async )?(\w+)\([^\n]*\{\n([\s\S]*?)^  \}/gm)].filter(([, , body]) => /this\.#(write|spend|give|try)\b/.test(body!)).map(([, name]) => name!);
    expect(methods.length).toBeGreaterThan(50);
    const known = new Set([...Object.keys(NEED_ROOM), ...Object.keys(NEED_ROOM_FOR_A_YES), ...Object.values(TAKE_AWAY).map(([method]) => method), ...BY_THEMSELVES]);
    expect(new Set(methods)).toEqual(known);
  });

  it("refuses what gives when the rows are full, and a refusal writes nothing", async () => {
    const made = await whole("full");
    await callOf(made, "record", [{ player: "kept", key: "k-kept", at: NOON, actions: [{ name: "go", amount: 1 }], scores: [] }, LOTS]);
    for (const [method, args] of Object.entries(NEED_ROOM_FOR_A_YES)) {
      if (method === "setSwitches" || method === "relate" || method === "setGroups") continue; // The next list has their no.
      if (["likeCreation", "hideCreation", "decideCreation"].includes(method)) continue; // So has it theirs.
      if (method === "setGuestName") continue; // It says no to nothing: to take a name away stands in the next list.
      const no = method === "hide" ? ["p", "everyone", LOTS] : method === "keepName" ? ["p", "Wrenna", false, LOTS] : method === "guestChoice" ? [...args(made).slice(0, 2), false, LOTS] : method === "wearItem" ? [{ id: "p" }, "head", null, LOTS] : method === "wearOutfit" ? [{ id: "p" }, {}, LOTS] : [...args(made).slice(0, 1), method === "restrict", LOTS];
      expect(await callOf(made, method, no), method).not.toHaveProperty("refused");
    }
    await inside("full", (store) => setRows(store, BUDGET.rows));
    for (const [method, args] of Object.entries({ ...NEED_ROOM, ...NEED_ROOM_FOR_A_YES })) {
      const said = await callOf(made, method, args(made)); // The first refusal of the day is written down, for the desk.
      const before = await inside("full", written);
      await callOf(made, method, args(made));
      expect([method, await inside("full", written)]).toEqual([method, before]);
      // The visitor who reports a name hears nothing, and the studio only whether it arrived.
      if (method === "reportName") expect(said).toBe(undefined);
      else if (method === "fromStudio") expect(said).not.toBe(true);
      else expect([method, said.refused]).toEqual([method, "over_budget"]);
    }
  });

  it("lets everything through that takes away, and writes nothing the second time", async () => {
    const made = await whole("away");
    await inside("away", (store) => setRows(store, 1e12));
    for (const [what, [method, args]] of Object.entries(TAKE_AWAY)) {
      const said = await callOf(made, method, args(made));
      if (said && typeof said === "object") expect([what, said.refused]).not.toEqual([what, "over_budget"]);
      // A word to a room goes out beside the answer, and is written off when it is sent.
      await vi.waitFor(async () => expect(await inside("away", (store) => store.all("SELECT ref FROM timer WHERE kind = 'room'"))).toEqual([]));
      const before = await inside("away", written);
      await callOf(made, method, args(made));
      expect([what, await inside("away", written)]).toEqual([what, before]);
    }
    expect(await inside("away", (store) => store.all("SELECT external_id FROM player ORDER BY 1"))).toEqual(["foe", "guest", "mate", "new", "pal", "pl_one"].map((external_id) => ({ external_id })));
  });
});

describe("the rows of a change", () => {
  const many = (store: Store, n: number) => {
    for (let i = 0; i < n; i++) store.all("INSERT INTO deleted (hash, at, received) VALUES (?, 1, 1)", `${i}`);
  };
  it("count when it throws after a thousand", () =>
    inside("throws", (store) => {
      expect(() =>
        store.change(NOON, () => {
          many(store, 1000);
          throw new Error("late");
        }),
      ).toThrow("late");
      expect(store.all("SELECT 1 FROM deleted")).toEqual([]);
      expect(written(store)).toBeGreaterThanOrEqual(1000);
    }));

  it("are undone above what one change may write, and count, and the next change works", () =>
    inside("once", (store) => {
      const { once } = BUDGET;
      expect(once).toBe(5000);
      expect(store.capped(once, () => store.change(NOON, () => many(store, 6000)))).toEqual({ refused: "too_large" });
      expect(store.all("SELECT 1 FROM deleted")).toEqual([]);
      expect(written(store)).toBeGreaterThan(5000);
      expect(written(store)).toBeLessThan(5010);
      expect(JSON.parse(today(store).refused_json)).toEqual({ too_large: 1 });
      expect(store.capped(once, () => store.change(NOON, () => (many(store, 4000), "done")))).toBe("done");
      expect(store.all("SELECT 1 FROM deleted")).toHaveLength(4000);
      store.change(NOON, () => store.all("DELETE FROM deleted")); // What takes away has no such end.
      store.change(NOON, () => many(store, 6000));
      expect(store.all("SELECT 1 FROM deleted")).toHaveLength(6000);
    }));

  const NAMES = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5100)`;
  it("have no such end when all names go, but have one in a trial", () =>
    inside("names", async (store, object) => {
      await object.saveSetup(setup.parse({ names: true }) as never, LOTS);
      store.change(NOON, () => store.all(`${NAMES} INSERT INTO player (external_id, handle, created, name) SELECT 'p' || i, 'h' || i, 0, 'Wren' || i FROM n`));
      const left = () => store.all<{ n: number }>("SELECT count(*) AS n FROM player WHERE name IS NOT NULL")[0]!.n;
      const trial = () => store.undone(() => store.taking(() => void store.all("UPDATE player SET name = NULL")));
      expect([store.capped(BUDGET.once, trial), left()]).toEqual([{ refused: "too_large" }, 5100]);
      expect(await object.saveSetup(setup.parse({ names: false }) as never, BUDGET)).toMatchObject({ saved: true });
      expect(left()).toBe(0);
      expect(written(store)).toBeGreaterThan(5100); // They count for the day all the same.
      // The rest of such a change still has its end.
      expect(store.capped(BUDGET.once, () => store.change(NOON, () => (store.taking(() => void store.all("DELETE FROM player")), many(store, 6000))))).toEqual({ refused: "too_large" });
    }));

  it("may be more for what a guest has, up to half of what is left", async () => {
    const lines = (store: Store, guest: string) =>
      store.change(NOON, () => {
        const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", guest) as [{ number: number }];
        const [{ id }] = store.all<{ id: number }>("SELECT id FROM rule WHERE key = 'coins'") as [{ id: number }];
        store.all("UPDATE player SET last_day = '2042-03-03' WHERE number = ?", number);
        store.all(`${NAMES} INSERT INTO ledger (player, rule, number, amount, why, at) SELECT ?, ?, i, 1, 'on:go', ? FROM n`, number, id, NOON);
        store.all("INSERT INTO balance (player, rule, amount) VALUES (?, ?, 5100)", number, id);
      });
    const count = (store: Store, id: string) => store.all<{ n: number }>("SELECT count(*) AS n FROM ledger WHERE player = (SELECT number FROM player WHERE external_id = ?)", id)[0]!.n;
    await whole("moves");
    await inside("moves", (store) => lines(store, "guest"));
    await inside("moves", (store) => setRows(store, BUDGET.rows - 9000)); // Too little is left, and the day keeps some.
    expect(await inside("moves", (_, object) => object.merge("p", { guest: "guest", add: true }, "k", BUDGET))).toEqual({ refused: "too_large" });
    await inside("moves", (store) => setRows(store, 0));
    expect(await inside("moves", (_, object) => object.merge("p", { guest: "guest", add: true }, "k", BUDGET))).toMatchObject({ duplicate: false });
    expect(await inside("moves", (store) => count(store, "p"))).toBeGreaterThanOrEqual(5100);

    const { player } = await whole("enters");
    await inside("enters", (store) => lines(store, player));
    await inside("enters", (store) => setRows(store, 0));
    expect(await inside("enters", (_, object) => object.signIn({ id: "pl_a", provider: "google", nonce: "n", ends: NOON + HOUR, guest: player, server: false }, BUDGET))).not.toHaveProperty("refused");
    expect(await inside("enters", (store) => count(store, "pl_a"))).toBeGreaterThanOrEqual(5100);
  });
});

describe("the rows that a call reads", () => {
  const FILL = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)`;
  const reads = (store: Store, run: () => unknown) => {
    const before = store.rowsRead;
    run();
    return store.rowsRead - before;
  };

  it("are the log once for an event, also when it is full", () =>
    inside("reads log", (store) => {
      boards(store);
      for (let i = 0; i < 200; i++) store.all("INSERT INTO event_log VALUES (?, ?, '{}', '[]', NULL, ?)", i, i, NOON);
      score(store, "p", 1);
      expect(reads(store, () => score(store, "p", 2))).toBeLessThan(260);
    }));

  it("are few for the page of messages, however many guests there are", async () => {
    const { player } = await whole("reads feedback");
    await inside("reads feedback", async (store, object) => {
      await object.guestFeedback(player, text as never, "k", LOTS);
      store.all(`${FILL} INSERT INTO player (external_id, handle, created, guest, device) SELECT 'g' || i, 'g' || i, 0, 1, 1 FROM n`);
      let page: { empty_guests: number } | undefined;
      expect(reads(store, () => (page = object.feedbackPage({ state: "open" } as never)))).toBeLessThan(200);
      expect(page).toMatchObject({ empty_guests: 1 });
    });
  });

  it("are few for a guest's own copy, however many runs and messages of others there are", async () => {
    const { player } = await whole("reads copy");
    await inside("reads copy", (store, object) => {
      const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", player) as [{ number: number }];
      store.all(`${FILL} INSERT INTO run (hash, player, board, started) SELECT 'h' || i, ? + 1 + i, 1, 0 FROM n`, number);
      store.all(`${FILL} INSERT INTO outbox (number, endpoint, kind, body, state, due, ends) SELECT i, 'a', 'level.up', json_object('data', json_object('player', 'x' || i)), 'waiting', 0, 9e15 FROM n`);
      expect(reads(store, () => object.guestCopy(player))).toBeLessThan(400);
    });
  });

  it("are few for the alarm, whichever kind of message waits", () =>
    inside("reads outbox", (store) => {
      store.all("INSERT INTO endpoint (id, url, events_json, created) VALUES ('a', 'https://game.example/hook', '[]', 0)");
      for (const [kind, first] of [["level.up", 0], ["studio", 20_000]] as const) {
        store.all("DELETE FROM outbox");
        store.all(`${FILL} INSERT INTO outbox (number, endpoint, kind, body, state, due, ends) SELECT i + ?, 'a', ?, '{"data":{"player":"p"}}', 'waiting', 0, 9e15 FROM n`, first, kind);
        expect([kind, reads(store, () => [dueLines(store, NOON), dueAway(store, NOON), nextTry(store)])]).toEqual([kind, expect.toSatisfy((rows: number) => rows < 200)]);
      }
    }));
});

describe("strangers", () => {
  it("stop first, and the server goes on until its own end", () =>
    inside("strangers", (store) => {
      boards(store);
      saveBoards(store, [board.parse({ key: "g", title: "G", mode: "best", ...OPEN })], false, NOON);
      const { player } = startGuest(store, LOTS, NOON) as { player: string };
      const guestly = () => guestScores(store, player, { key: randomBytes(8).toString("hex"), scores: [] }, BUDGET, NOON) as any;
      setRows(store, 20_900);
      expect(guestly()).not.toHaveProperty("refused");
      setRows(store, 21_000);
      expect([guestly().refused, score(store, "p", 5, BUDGET).scores[0].result]).toEqual(["over_budget", "counted"]);
      setRows(store, 27_000);
      expect([guestly().refused, score(store, "p", 6, BUDGET).refused]).toEqual(["over_budget", "over_budget"]);
    }));

  it("write nothing with a thousand wrong move codes, and a guest can still play", async () => {
    const made = await whole("guesses");
    await inside("guesses", (store) => {
      const before = [written(store), today(store).open_calls];
      for (let i = 0; i < 1000; i++) expect(guestMove(store, { code: "NOPENOPE" }, BUDGET, NOON)).toEqual({ refused: "wrong_move_code" });
      expect([written(store), today(store).open_calls]).toEqual(before);
      expect(guestScores(store, made.player, { key: "k", scores: [{ board: "g", score: 1, run: made.run }] }, BUDGET, NOON + 10_000)).toMatchObject({ scores: [{ result: "counted" }] });
    });
  });

  it("use up rows with each opening of the game", () =>
    inside("opens", async (store, object) => {
      const before = written(store);
      for (let i = 0; i < 10; i++) await object.countOpen({ platform: "web", country: "PT" } as never, BUDGET);
      expect(written(store) - before).toBeGreaterThanOrEqual(10);
      setRows(store, 21_000);
      await object.countOpen({ platform: "web", country: "PT" } as never, BUDGET);
      expect(store.all("SELECT count FROM open_day")).toEqual([{ count: 10 }]);
    }));
});

describe("deletions", () => {
  it("of the same moment write one line, also in D1", async () => {
    await inside("again", (store) => {
      boards(store);
      score(store, "p", 1);
      expect(erase(store, "p", NOON, LOTS, NOON)).toMatchObject({ deleted: true });
      const before = written(store);
      for (let i = 0; i < 1000; i++) expect(erase(store, "p", NOON, LOTS, NOON + i)).toMatchObject({ deleted: false });
      expect(written(store)).toBe(before);
    });
    const studio = "guard-studio";
    await madeStudio(studio);
    const app = (await createApp(env.DB, await studioOf(env.DB, `owner of ${studio}`), "Guard")) as any;
    const changes = async (at: number) => (await recordDeletion(env, app, "hash", at)).meta.changes;
    expect([await changes(5), await changes(5), await changes(4), await changes(6)]).toEqual([1, 0, 0, 1]);
    expect(await env.DB.prepare("SELECT at FROM deleted_player WHERE app = ?").bind(app.id).first("at")).toBe(6);
  });
});

describe("a normal game", () => {
  it("sends 50 events, imports 500 lines, saves a large setup and goes on, with a small day too", async () => {
    const budget = 1000;
    await inside("normal", async (store, object) => {
      const large = setup.parse({
        boards: Array.from({ length: 20 }, (_, i) => ({ key: `b${i}`, title: `Board ${i}`, mode: "best", period: "day" })),
        currencies: [{ key: "coins", title: "Coins", earn: [{ on: "play", each: 1 }] }],
        streaks: [{ key: "daily", title: "Daily", on: "play", every: "day" }],
        counters: Array.from({ length: 20 }, (_, i) => ({ key: `c${i}`, title: "C" })),
        goals: Array.from({ length: 50 }, (_, i) => ({ key: `goal${i}`, title: "G", steps: [{ on: "tap", count: i + 1 }] })),
      });
      expect(await object.saveSetup(large as never, room(budget))).toMatchObject({ saved: true });
      const events = Array.from({ length: 50 }, (_, i) => ({ player: `p${i}`, key: `k${i}`, at: NOON, scores: ["b0", "b1", "b2"].map((board) => ({ board, score: i })), actions: [{ name: "play", amount: 1 }] }));
      const said = (await object.recordAll(events as never, room(budget))) as any[];
      expect(said.map(({ scores }) => scores?.[2].result)).toEqual(Array(50).fill("counted"));
      for (let batch = 0; batch < 5; batch++) {
        const entries = Array.from({ length: 100 }, (_, i) => ({ player: `old${batch}-${i}`, occurred_at: AT, score: i }));
        expect(await object.import(importBatch.parse({ board: "b3", entries }), room(budget))).toMatchObject({ counted: 100 });
      }
      expect(await object.putSave({ id: "p1" }, "main", gameSave.parse({ base: 0, data: "x" }) as never, room(budget))).toMatchObject({ refused: "saves_off" });
      expect(written(store)).toBeLessThan(room(budget).rows);
    });
  });
});

describe("a batch", () => {
  const line = (store: Store) => store.all<Record<string, number>>("SELECT events, players, new_players, refused_json, actions_json, rows_written FROM usage_day")[0]!;
  const event = (key: string, on: string[], more: object = {}) => ({ player: `p-${key}`, key, at: NOON, scores: on.map((board) => ({ board, score: 7 })), actions: [{ name: "play", amount: 2 }], ...more });
  const many = Array.from({ length: 20 }, (_, i) => `b${i}`);
  /** Twelve events: one is refused, one writes too much, one comes twice. */
  const EVENTS = Array.from({ length: 9 }, (_, i) => event(`e${i}`, ["b0"]));
  EVENTS.splice(4, 0, event("none", ["nowhere"]), event("large", many), event("e2", ["b0"]));
  const start = (store: Store) => (boards(store, 20), store.bill(1)); // As the alarm leaves one.
  const oneByOne = (store: Store, budget = LOTS) => EVENTS.map((one) => store.capped(budget.once, () => countEvent(store, one as never, budget, NOON)));
  const small = { ...LOTS, once: 40 };

  it("counts as its events do one by one, and writes the line of the day once", async () => {
    const alone = await inside("batch-alone", (store) => (start(store), { said: oneByOne(store, small), line: line(store) }));
    const batch = await inside("batch-one", async (store, object) => (start(store), { said: await object.recordAll(EVENTS as never, small), line: line(store) }));
    expect(alone.said.filter((said) => "refused" in said)).toMatchObject([{ refused: "unknown_board" }, { refused: "too_large" }]);
    expect(batch.said).toEqual(alone.said);
    const { rows_written, ...counts } = alone.line;
    expect(counts).toMatchObject({ events: 10, refused_json: '{"unknown_board":1,"too_large":1}', actions_json: '[["play",9,18]]' });
    expect(batch.line).toEqual({ ...counts, rows_written: rows_written! - 10 }); // 11 lines, because the repeat has none.
  });

  it("stops at the same event as one by one, wherever the day ends", async () => {
    const stops = (said: object[]) => said.map((one) => ("refused" in one ? one.refused : "ok"));
    const seen = new Set<string>();
    for (let rows = 25; rows < 160; rows += 3) {
      const budget = { ...small, rows };
      const alone = await inside(`stop-alone-${rows}`, (store) => (start(store), { said: stops(oneByOne(store, budget)), refused: line(store).refused_json }));
      const batch = await inside(`stop-batch-${rows}`, async (store, object) => (start(store), { said: stops(await object.recordAll(EVENTS as never, budget)), refused: store.told(NOON).refused }));
      expect(batch.said, `${rows}`).toEqual(alone.said);
      seen.add(batch.said.join());
      const over = batch.said.filter((one) => one === "over_budget").length;
      expect(batch.refused.over_budget ?? 0).toBe(over);
    }
    expect(seen.size).toBeGreaterThan(8);
  });

  const failing = (store: Store, when: (query: string, values: SqlStorageValue[]) => boolean, act = () => { throw new Error("broken"); }) => {
    const real = store.all.bind(store);
    return vi.spyOn(store, "all").mockImplementation(((query: string, ...values: SqlStorageValue[]) => (when(query, values) && act(), real(query, ...values))) as never);
  };
  const stored = (store: Store) => store.all<{ key: string }>("SELECT key FROM event_key ORDER BY key").map(({ key }) => key);

  it("keeps the events when their line could not be written, and the next change counts them", async () => {
    await inside("batch-line", async (store, object) => {
      start(store);
      const broken = failing(store, (query) => query.startsWith("INSERT INTO usage_day"));
      const said = (await object.recordAll(EVENTS as never, small)) as object[];
      broken.mockRestore();
      expect(said.filter((one) => "refused" in one)).toHaveLength(2);
      expect(stored(store)).toHaveLength(9);
      expect(line(store)).toMatchObject({ events: 0, players: 0 });
      const waits = store.today(NOON).rows_written;
      expect(waits).toBeGreaterThan(50); // The end of the day sees them already.
      await object.recordAll([event("next", ["b0"])] as never, small);
      expect(line(store)).toMatchObject({ events: 11, players: 10, refused_json: '{"unknown_board":1,"too_large":1}', actions_json: '[["play",10,20]]' });
      expect(line(store).rows_written).toBeGreaterThan(waits);
    });
  });

  it("keeps the events before one that breaks, with their count", async () => {
    await inside("batch-breaks", async (store, object) => {
      start(store);
      const broken = failing(store, (query, values) => query.startsWith("INSERT INTO event_key") && values[1] === "e2");
      await expect(object.recordAll(EVENTS as never, small)).rejects.toThrow("broken");
      broken.mockRestore();
      expect(stored(store)).toEqual(["e0", "e1"]);
      expect(line(store)).toMatchObject({ events: 2, players: 2, actions_json: '[["play",2,4]]' });
    });
  });
});

describe("the alarm", () => {
  const alarmAt = (name: string) => runInDurableObject(open(name), (_, { storage }) => storage.getAlarm());
  const ring = async (name: string) => {
    expect(await runDurableObjectAlarm(open(name))).toBe(true);
    return (await alarmAt(name))! - Date.now();
  };
  /** An app whose alarm has something due. `answer` stands in for the two questions about timers, as a broken version of us could answer them. */
  const broken = (name: string, answer: () => void) =>
    inside(name, async (store, object) => {
      boards(store);
      score(store, "p", 1);
      await object.leaveTeam("t", "p"); // Any call that writes sets the alarm.
      const real = store.all.bind(store);
      vi.spyOn(store, "all").mockImplementation(((query: string, ...values: SqlStorageValue[]) => {
        if (query.startsWith("SELECT min(due) AS due FROM timer")) return [{ due: Date.now() - 1000 }];
        if (query.startsWith("SELECT kind, ref, due FROM timer")) answer();
        return real(query, ...values);
      }) as never);
    });
  const change = (name: string) => inside(name, (_, object) => object.leaveTeam("t", "p"));

  it("wakes once an hour when it can finish nothing, says so, and no change wakes it sooner", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await broken("stuck", () => {});
    for (let hours = 0; hours < 5; hours++) {
      const wait = await ring("stuck");
      expect(wait).toBe(HOUR);
      await change("stuck");
      expect((await alarmAt("stuck"))! - Date.now()).toBe(wait);
      vi.setSystemTime(Date.now() + wait);
    }
    expect(said.mock.calls.filter(([line]) => String(line).includes("alarm_stuck"))).toHaveLength(5);
  });

  it("tries again after a change when a timer failed, each time later, and an hour at most", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await broken("fails", () => {
      throw new Error("broken");
    });
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      expect(await ring("fails")).toBe(HOUR);
      await change("fails");
      const wait = (await alarmAt("fails"))! - Date.now();
      waits.push(wait / 60_000);
      vi.setSystemTime(Date.now() + wait);
    }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60]);
  });

  it("sleeps until midnight when the rows are full, and wakes then", async () => {
    const studio = "guard-midnight";
    await madeStudio(studio);
    const app = (await createApp(env.DB, await studioOf(env.DB, `owner of ${studio}`), "Midnight")) as any;
    const object = appObject(env, app);
    await runInDurableObject(object, async (one) => {
      boards(one.store);
      score(one.store, "p", 1);
      await one.leaveTeam("t", "p");
      setRows(one.store, 1e12);
    });
    expect(await runDurableObjectAlarm(object)).toBe(true);
    const midnight = (Math.floor(NOON / DAY) + 1) * DAY;
    expect(await runInDurableObject(object, (_, { storage }) => storage.getAlarm())).toBeGreaterThanOrEqual(midnight);
    // The day after, scores and the alarm go on.
    vi.setSystemTime(midnight + 1000);
    await runInDurableObject(object, (one) => expect(score(one.store, "p", 9, BUDGET).scores[0].result).toBe("counted"));
  });
});
