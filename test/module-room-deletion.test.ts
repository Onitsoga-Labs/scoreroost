import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { startGuest } from "../worker/app-object/made";
import { copyOf } from "../worker/app-object/person";
import type { Store } from "../worker/app-object/store";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { deleteApp } from "../worker/deletion";
import { ModuleRoom } from "../worker/module-room";
import type { Opened, Opening, RoomModule, RoomReport } from "../worker/module-room-shapes";
import { MODULE_ROOMS } from "../worker/numbers";
import { NEAR_WARNING } from "../worker/consent";
import { closeOnline } from "../worker/online";
import { eraseByProof } from "../worker/players";
import { newModuleRoom, setup } from "../worker/schemas";
import { SITE, liveApp, madeStudio, worker } from "./agent";
import { appNow, limitRows, room as roomOf } from "./room";
import { turns, until } from "./wait";

/* What the app knows of the rooms that a module runs, and that a match hears of everybody who leaves: worker/app-object/module-rooms.ts. The rooms are pretended here. All names and ids are made up. */

const LOTS = roomOf(1e9);
const [MINUTE, DAY] = [60_000, 86_400_000];
const NOON = Date.parse("2042-03-04T12:00:00Z"); // Far ahead, so that no alarm goes off by itself.

/** The pretended rooms: what each one heard, and how it answers. */
let heard: [room: string, word: string, about?: unknown][] = [];
let openings: Opening[] = [];
let opens: () => Promise<Opened>;
let says: (word: string, room: string) => boolean | Promise<boolean>;
const WORDS = ["open", "gone", "cut", "end", "follow"] as const;
const real = WORDS.map((word) => Object.getOwnPropertyDescriptor(ModuleRoom.prototype, word));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  [heard, openings, opens, says] = [[], [], async () => "open", () => true];
  const answers = Object.fromEntries(WORDS.map((word) => [word, async function (this: { ctx: DurableObjectState }, about?: Opening | RoomModule | string) {
    const room = this.ctx.id.name!;
    heard.push([room, word, ...(about === undefined ? [] : [typeof about === "string" ? about : "key" in about ? about.key : (about as RoomModule).hash])] as never);
    if (word === "open") return openings.push(about as Opening), opens();
    return says(word, room);
  }]));
  for (const word of WORDS) Object.defineProperty(ModuleRoom.prototype, word, { value: answers[word], configurable: true, writable: true });
});
afterEach(() => {
  WORDS.forEach((word, i) => (real[i] ? Object.defineProperty(ModuleRoom.prototype, word, real[i]) : delete (ModuleRoom.prototype as unknown as Record<string, unknown>)[word]));
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const words = () => heard.filter(([, word]) => word !== "open").map(([, ...said]) => said);

const KIND = { key: "guess", title: "Guess" };
const HOOK = { url: "https://game.example/results", events: ["room.result"], off: false };
const code = (n: number) => `export const rules = "${n}"; export function room() { return { state: ${n} }; }`;
/** Without a board that takes scores of a game, there are no guests. */
const FROM_GAMES = { boards: [{ key: "wins", title: "Wins", mode: "best", public: true, most: 100, run_code: true, least_seconds: 1, unchecked: true }] };
const CAN = { judge: false, room: true, rules: "1" };
type Game = { app: App; key: string; secret: string; actor: Actor };
let games = 0;
async function newGame(more: object = {}): Promise<Game> {
  const workspace = `module-rooms-${++games}`;
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  await madeStudio(workspace);
  const game = { ...(await liveApp(actor, { name: `Guess ${games}` })), actor };
  await inApp(game, (object) => prepare(object, more));
  return game;
}
async function prepare(object: AppObject, more: object = {}) {
  expect(await object.saveSetup(setup.parse({ module_rooms: [KIND, { key: "close", title: "Close", place: "near" }], boards: [{ key: "wins", title: "Wins", mode: "best" }], ...more }) as never, LOTS)).toMatchObject({ saved: true });
  expect(await object.saveModule(code(1), CAN, LOTS)).toMatchObject({ result: "saved" });
  expect(await object.saveWebhook(HOOK as never, LOTS)).toHaveProperty("secret");
}
const inApp = <T>({ app }: Pick<Game, "app">, run: (object: AppObject, store: Store) => T) => runInDurableObject(appObject(env, app), (object) => run(object, object.store));
const asked = (key: string, players: string[], more: object = {}) => newModuleRoom.parse({ key, kind: "guess", players: players.map((player) => ({ player, origins: [] })), ...more });
const open = (game: Game, key: string, players: string[], more: object = {}, budget = LOTS) => inApp(game, (object) => object.openModuleRoom(asked(key, players, more), budget)) as Promise<any>;
const ticket = (game: Game, key: string, player: string, budget = LOTS) => inApp(game, (object) => object.moduleRoomTicket(key, player, budget)) as Promise<any>;
const rows = (game: Pick<Game, "app">) => inApp(game, (_, store) => store.all<Record<string, any>>("SELECT * FROM module_room ORDER BY key"));
const guests = (game: Pick<Game, "app">) => inApp(game, (_, store) => store.all<Record<string, any>>("SELECT * FROM module_guest ORDER BY who"));
const plays = (game: Game, player: string, more: object = {}) =>
  inApp(game, async (object) => expect(await object.record({ player, key: `first ${player}`, at: Date.now(), scores: [{ board: "wins", score: 1 }], ...more } as never, LOTS)).not.toHaveProperty("refused"));
const erases = async ({ secret }: Game, player: string, at = Date.now()) => {
  const res = await worker(`${SITE}/v1/players/${player}?occurred_at=${new Date(at).toISOString()}`, { method: "DELETE", headers: { Authorization: `Bearer ${secret}` } });
  return { status: res.status, retry: res.headers.get("Retry-After"), body: (await res.json()) as any };
};
const alarm = (game: Pick<Game, "app">) => runDurableObjectAlarm(appObject(env, game.app));
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Words go out beside an answer. It waits until the rows say what the test expects, and the test then says what is missing. */
async function settled(game: Game, so: (all: { rows: any[]; guests: any[] }) => boolean) {
  for (let i = 0; i < 400 && !so({ rows: await rows(game), guests: await guests(game) }); i++) await turns(10);
}
const REPORT: RoomReport = { rows: 0, requests: 0, busy: 0, owes: null, fault: null, over: false };

describe("a room", () => {
  it("opens once, and the same call finds it again", async () => {
    const game = await newGame();
    await plays(game, "ann");
    const said = await open(game, "one", ["ann", "bob"], { data: { most: 9 } });
    expect(said).toEqual({ place: { id: expect.any(String), near: null }, over: 4002, who: { ann: "ann", bob: "bob" }, duplicate: false });
    expect(said.place.id).not.toMatch(/\bone\b/);
    expect(openings).toMatchObject([{ app: { id: game.app.id, jurisdiction: "eu" }, place: said.place, key: "one", kind: "guess", closes: { moved: 4003, over: 4002, noisy: 4004, old: 4005 }, messages: 100, module: { code: code(1), rules: "1" }, data: { most: 9 } }]);
    expect(await open(game, "one", ["ann", "bob"], { data: { most: 9 } })).toEqual({ ...said, duplicate: true });
    expect(openings).toHaveLength(1);
    for (const other of [{ data: { most: 8 } }, {}]) expect(await open(game, "one", ["ann", "bob"], other)).toEqual({ refused: "module_room_key_taken" });
    expect(await open(game, "one", ["ann"], { data: { most: 9 } })).toEqual({ refused: "module_room_key_taken" });
    expect(await inApp(game, (object) => object.moduleRoomPlace("one"))).toEqual(said.place);
    expect(await inApp(game, (object) => object.moduleRoomPlace("two"))).toBeNull();
    // Somebody who plays gives a sign, and whom we don't know stays unknown.
    expect(await inApp(game, (_, store) => store.all("SELECT external_id, played_day FROM player"))).toEqual([{ external_id: "ann", played_day: "2042-03-04" }]);
  });

  it("does not open without what it needs", async () => {
    const game = await newGame();
    expect(await open(game, "a", [], { kind: "other" })).toEqual({ refused: "unknown_module_room_kind" });
    expect(await open(game, "a", [], { near: "weur" })).toEqual({ refused: "near_needed" });
    expect(await open(game, "a", [], { kind: "close" })).toEqual({ refused: "near_needed" });
    expect(await open(game, "near", ["ann"], { kind: "close", near: "apac" })).toMatchObject({ place: { near: "apac" } });
    await inApp(game, (object) => object.saveWebhook({ ...HOOK, off: true } as never, LOTS));
    expect(await open(game, "a", [])).toEqual({ refused: "no_result_webhook" });
    expect(await inApp(game, (object) => object.saveModule("export default () => ({ void: 'x' });", { judge: true, room: false, rules: null }, LOTS))).toMatchObject({ result: "saved" });
    expect(await open(game, "a", [])).toEqual({ refused: "module_no_room" });
    await inApp(game, (_, store) => void (store.loader = false));
    expect(await open(game, "a", [])).toEqual({ refused: "module_off" });
    expect((await rows(game)).map(({ key }) => key)).toEqual(["near"]);
  });

  it("has one webhook for its results", async () => {
    const game = await newGame();
    expect(await inApp(game, (object) => object.saveWebhook({ ...HOOK, url: "https://game.example/other" } as never, LOTS))).toEqual({ refused: "one_result_webhook" });
    const { place } = await open(game, "one", ["ann"]);
    const hook = () => inApp(game, (object) => object.moduleRoomHook(place.id));
    expect(await hook()).toMatchObject({ hook: { url: HOOK.url } });
    // Nothing goes out while somebody who left is still in it.
    says = () => false;
    await inApp(game, (object) => object.erase("ann", Infinity, LOTS));
    expect(await hook()).toBe("later");
    says = () => true;
    await inApp(game, (object) => object.erase("ann", Infinity, LOTS));
    await inApp(game, (object) => object.saveWebhook({ ...HOOK, off: true } as never, LOTS));
    expect(await hook()).toEqual({ hook: null });
    expect(await inApp(game, (object) => object.moduleRoomHook("nobody's"))).toBeNull();
  });

  it("that the module refuses is not there, and one without an answer opens with the same call or ends", async () => {
    const game = await newGame();
    opens = async () => "failed";
    expect(await open(game, "one", ["ann"])).toEqual({ refused: "module_failed" });
    expect([await rows(game), await guests(game)]).toEqual([[], []]);

    opens = () => Promise.reject(new Error("lost"));
    expect(await open(game, "one", ["ann"])).toEqual({ refused: "module_silent" });
    expect(await rows(game)).toMatchObject([{ key: "one", opened: 0 }]);
    expect(await ticket(game, "one", "ann")).toEqual({ refused: "module_silent" });
    expect(await inApp(game, (object) => object.moduleRoomPlace("one"))).toBe("opening");
    opens = async () => "open";
    expect(await open(game, "one", ["ann"])).toMatchObject({ duplicate: true, who: { ann: "ann" } });
    expect(new Set(openings.slice(1).map(({ place }) => place.id)).size).toBe(1);
    expect(await rows(game)).toMatchObject([{ opened: 1, due: null }]);

    // Nobody knows which version came through. So a word to follow goes to it in any case, and the same one changes nothing there.
    const { module } = (await inApp(game, async (object) => (await object.followModule(), object.saveModule(code(1), CAN, LOTS)))) as { module: { hash: string } };
    await settled(game, ({ rows }) => rows[0].version === module.hash);
    expect(words()).toEqual([["follow", module.hash]]);
    heard = [];

    opens = () => Promise.reject(new Error("lost"));
    await open(game, "two", ["ann"]);
    later(MINUTE);
    await alarm(game);
    expect(words()).toEqual([]);
    later(MINUTE + 1000);
    await alarm(game);
    expect(words()).toEqual([["end"]]);
    expect((await rows(game)).map(({ key }) => key)).toEqual(["one"]);
  });

  it("takes only so many players, and an app only so many rooms", async () => {
    const game = await newGame();
    await open(game, "one", Array.from({ length: MODULE_ROOMS.named }, (_, i) => `p${i}`));
    await inApp(game, (_, store) => store.change(NOON, () => store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO module_guest (room, who, external_id, since) SELECT (SELECT id FROM module_room), 'g' || i, 'g' || i, 1 FROM n", MODULE_ROOMS.players - MODULE_ROOMS.named - 1)));
    expect(await ticket(game, "one", "ann")).toMatchObject({ who: "ann" });
    expect(await ticket(game, "one", "bob")).toEqual({ refused: "module_room_full" });
    expect(await ticket(game, "one", "p1")).toMatchObject({ who: "p1" });
    await inApp(game, (_, store) => store.change(NOON, () => store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO module_room (id, key, asked, kind, over, version, opened, made, ends) SELECT 'm' || i, 'm' || i, '', 'guess', 4002, '', 1, 1, 9e15 FROM n", MODULE_ROOMS.rooms.open - 1)));
    later(2 * 3_600_000); // The count in memory is looked at again.
    expect(await open(game, "two", [])).toEqual({ refused: "too_many_module_rooms" });
    // One that only waits for its result takes no place.
    await inApp(game, (object) => object.moduleRoomReport("m1", { ...REPORT, owes: NOON }));
    later(2 * MINUTE);
    expect(await open(game, "two", [])).toMatchObject({ duplicate: false });
  });

  it("opens none on a full day, and one that runs goes on", async () => {
    const game = await newGame();
    const { place } = await open(game, "one", ["ann"]);
    const none = roomOf(0);
    expect(await open(game, "two", [], {}, none)).toMatchObject({ refused: "over_budget" });
    for (const player of ["new", "ann"]) expect(await ticket(game, "one", player, none)).toMatchObject({ who: player });
    expect(await inApp(game, (object) => object.moduleRoomReport(place.id, REPORT))).toEqual({ ok: true });
  });

  it("has a share of the day of its own, by rows and by requests, which grows with the limits and leaves that of live rooms alone", async () => {
    const game = await newGame();
    const { place } = await open(game, "one", ["ann"]);
    const rooms = () => inApp(game, (_, store) => store.today(store.now()).rooms);
    const before = await rooms();
    const small = { ...roomOf(1000), requests: 2000 };
    const full = { refused: "share_used", part: "module_rooms" };
    expect(await open(game, "two", [], {}, small)).toMatchObject({ duplicate: false });
    await inApp(game, (object) => object.moduleRoomReport(place.id, { ...REPORT, requests: 1000 }));
    expect(await open(game, "three", [], {}, small)).toEqual(full);
    expect(await open(game, "three", [], {}, { ...small, requests: 4000 })).toMatchObject({ duplicate: false });
    await inApp(game, (object) => object.moduleRoomReport(place.id, { ...REPORT, rows: 15_000 }));
    const more = { ...roomOf(1000), requests: Infinity };
    expect(await open(game, "four", [], {}, more)).toEqual(full);
    // The same call again, and somebody new in a room that is open.
    expect(await open(game, "one", ["ann"], {}, more)).toMatchObject({ duplicate: true });
    expect(await ticket(game, "one", "new", more)).toMatchObject({ who: "new" });
    expect(await rooms()).toBe(before);
    vi.setSystemTime(NOON + DAY);
    expect(await open(game, "four", [], {}, more)).toMatchObject({ duplicate: false });
  });

  it("opens without any limit too, also where games send scores", async () => {
    const game = await newGame();
    expect(await inApp(game, (object) => object.saveSetup(setup.parse({ streaks: [{ key: "days", title: "Days", on: "go", unchecked: true }] }) as never, LOTS))).not.toHaveProperty("refused");
    expect(await open(game, "one", ["ann"], {}, { ...LOTS, rows: Infinity, strangers: Infinity, requests: Infinity })).toMatchObject({ duplicate: false });
  });

  it("says who can't play when it makes a room", async () => {
    const game = await newGame();
    await plays(game, "bob");
    await inApp(game, (object) => object.restrict("bob", true, LOTS));
    expect(await open(game, "one", ["ann", "bob"])).toEqual({ refused: "player_restricted", player: "bob" });
    expect(await rows(game)).toEqual([]);
    expect(await open(game, "one", ["ann"])).toMatchObject({ duplicate: false });
    expect(await inApp(game, (_, store) => JSON.stringify(store.all("SELECT * FROM event_log WHERE result LIKE '%player_restricted%'")))).not.toMatch(/\bbob\b/);
  });

  it("says what waits and what went wrong, and goes when it is over", async () => {
    const game = await newGame();
    const counts = () => inApp(game, (object) => object.moduleRooms());
    const [one, two] = [(await open(game, "one", ["ann"])).place.id, (await open(game, "two", ["ann"])).place.id];
    expect(await counts()).toEqual({ open: 2, results: { waiting: 0, since: null }, fault: null });
    const before = await inApp(game, (_, store) => store.today(store.now()));
    await inApp(game, (object) => object.moduleRoomReport(one, { rows: 7, requests: 3, busy: 5, owes: NOON - 1000, fault: "status 500", over: false }));
    const after = await inApp(game, (_, store) => store.today(store.now()));
    expect([after.rows_written - before.rows_written >= 7, after.requests - before.requests >= 3, after.busy_ms - before.busy_ms >= 5]).toEqual([true, true, true]);
    later(MINUTE);
    await inApp(game, (object) => object.moduleRoomReport(one, { ...REPORT, owes: NOON - 1000, fault: "status 500" }));
    expect(await counts()).toEqual({ open: 1, results: { waiting: 1, since: "2042-03-04T11:59:59.000Z" }, fault: { at: "2042-03-04T12:00:00.000Z", because: "status 500" } });
    expect(await inApp(game, (object) => object.moduleRoomReport(one, { ...REPORT, over: true }))).toEqual({ ok: true });
    expect(await inApp(game, (object) => object.moduleRoomReport(one, REPORT))).toBeNull(); // It throws all away.
    expect((await guests(game)).map(({ room }) => room)).toEqual([two]);
    expect(await counts()).toEqual({ open: 1, results: { waiting: 0, since: null }, fault: null });
  });

  it("ends when the developer says so, and then there is none", async () => {
    const game = await newGame();
    await open(game, "one", ["ann"]);
    const end = () => inApp(game, (object) => object.endModuleRoom("one"));
    says = () => false;
    expect(await end()).toEqual({ told: false });
    expect([await ticket(game, "one", "ann"), await open(game, "one", ["ann"])]).toEqual([{ refused: "no_module_room" }, { refused: "module_room_key_taken" }]);
    const [{ id }] = (await rows(game)) as [{ id: string }];
    expect(await inApp(game, async (object) => [await object.moduleRoomHook(id), await object.moduleRoomReport(id, REPORT)])).toEqual([null, null]);
    says = () => true;
    expect(await end()).toEqual({ told: true });
    expect([await end(), await rows(game), await guests(game)]).toEqual([{ refused: "no_module_room" }, [], []]);
  });

  it("goes after its last day when it never says that it is over", async () => {
    const game = await newGame();
    await open(game, "one", ["ann"]);
    const cleaned = (days: number) => inApp(game, (_, store) => { while (clean(store, NOON + days * DAY)); return store.all("SELECT 1 FROM module_room").length; });
    expect([await cleaned(37), await cleaned(39), (await guests(game)).length]).toEqual([1, 0, 0]);
  });

  it("goes on with a new version only where the upload says so", async () => {
    const game = await newGame();
    for (const key of ["one", "two"]) await open(game, key, ["ann"]);
    const upload = (n: number, follow: boolean) => inApp(game, async (object) => {
      const { module } = (await object.saveModule(code(n), { ...CAN, rules: `${n}` }, LOTS)) as { module: { hash: string } };
      if (follow) await object.followModule();
      return module.hash;
    });
    await upload(2, false);
    expect(words()).toEqual([]);
    says = () => false;
    const third = await upload(3, true);
    await settled(game, ({ rows }) => rows.every(({ due }) => due > Date.now()));
    expect(words()).toEqual([["follow", third], ["follow", third]]);
    expect(await ticket(game, "one", "ann")).toEqual({ refused: "module_silent" }); // Or a new page would meet the older rules.
    says = () => true;
    later(MINUTE);
    expect(await ticket(game, "one", "ann")).toMatchObject({ who: "ann" });
    expect(await rows(game)).toMatchObject([{ key: "one", version: third, word: null }, { key: "two", word: `follow ${third}` }]);
    // An upload that keeps the older ones comes first: there is nothing left to follow.
    heard = [];
    await upload(4, false);
    await alarm(game);
    expect([words(), (await rows(game)).map(({ word }) => word)]).toEqual([[], [null, null]]);
    // A module that only runs rooms can be taken away, and the same one is not saved twice.
    expect(await inApp(game, (object) => object.saveModule(code(4), CAN, LOTS))).toMatchObject({ result: "same" });
    expect(await inApp(game, (object) => object.dropModule())).toEqual({ removed: true });
    await inApp(game, (object) => object.followModule());
    expect(words()).toEqual([]);
  });

  it("is said in plain sentences", async () => {
    const game = await newGame();
    // A save with a key has no page and no agent that shows this first.
    const near = (await inApp(game, (object) => object.saveSetup(setup.parse({ module_rooms: [{ key: "far", title: "Far", place: "near" }] }) as never, LOTS))) as any;
    expect(near.module_rooms[0].reads).toContain(NEAR_WARNING);
    const said = (await inApp(game, (object) => object.saveSetup(setup.parse({ module_rooms: [KIND, { key: "close", title: "Close", off: true }] }) as never, LOTS))) as any;
    expect(said.module_rooms.map(({ reads }: { reads: string }) => reads)).toEqual([
      "Your module runs the match and decides everything in it, and we tell the players nothing by ourselves. The match is stored in the EU until it's over. A player can send 100 messages in 10 seconds and 10,000 in an hour, of up to 1,536 bytes each. A connection closes with 4003 when the player opens a newer one, 4002 when the room is over, 4004 after too many messages, and 4005 when the page has older rules.",
      "Off: no new room of this kind. Rooms that are open go on.",
    ]);
  });
});

describe("a player who is deleted", () => {
  it("is gone from every match before the server hears yes", async () => {
    const game = await newGame();
    await plays(game, "ann");
    for (const key of ["one", "two"]) await open(game, key, ["ann", "bob"]);
    await inApp(game, (object) => object.studio("ann", true, LOTS));
    const [, two] = (await rows(game)).map(({ id }) => id) as [string, string];
    says = (_, room) => room !== two;
    const first = await erases(game, "ann");
    expect([first.status, first.retry, first.body]).toEqual([503, "30", expect.objectContaining({ deleted: true, studio: true })]);
    expect(JSON.stringify(first.body)).toContain("match_not_told");
    expect(first.body).not.toHaveProperty("receipt");
    expect(await inApp(game, (_, store) => store.all("SELECT 1 FROM player"))).toEqual([]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM deleted_player WHERE app = ?").bind(game.app.id).first("n")).toBe(1);
    expect((await guests(game)).map(({ room, who, word }) => [room === two, who, word]).filter(([, who]) => who === "ann")).toEqual([[true, "ann", "gone"]]);
    // The same call says it again, and waits for nothing else.
    heard = [];
    expect((await erases(game, "ann")).status).toBe(503);
    expect(heard).toEqual([[two, "gone", "ann"]]);
    // Also when it names a later moment.
    later(1000);
    expect((await erases(game, "ann")).status).toBe(503);
    says = () => true;
    expect(await erases(game, "ann", NOON)).toMatchObject({ status: 200, body: { deleted: true, receipt: expect.any(String) } });
    expect((await guests(game)).map(({ who }) => who)).toEqual(["bob", "bob"]);
    expect(await erases(game, "ann", NOON)).toMatchObject({ status: 200, body: { deleted: false } });
    // No ticket for somebody who is gone.
    await inApp(game, (object) => object.erase("ann", Infinity, LOTS));
    expect(await ticket(game, "one", "ann")).toEqual({ refused: "player_left_room", player: "ann" });
    expect(await open(game, "three", ["ann"])).toEqual({ refused: "player_left_room", player: "ann" });
  });

  it("waits 5 seconds for a room that says nothing, and the alarm goes on", async () => {
    const game = await newGame();
    await plays(game, "ann");
    await open(game, "one", ["ann"]);
    let answer = false;
    says = async () => (await until(() => answer), false);
    const began = performance.now();
    expect((await erases(game, "ann")).status).toBe(503);
    expect(performance.now() - began).toBeLessThan(15_000);
    answer = true;
    await settled(game, ({ guests }) => guests[0]?.due > NOON);
    says = () => true;
    later(MINUTE + 1000);
    await alarm(game);
    expect(await guests(game)).toEqual([]);
  });

  it("is told also without a row of their own, and on a full day", async () => {
    const game = await newGame();
    for (const key of ["one", "two"]) await open(game, key, ["ann", "bob"]);
    await limitRows(game.app.id, 0);
    says = () => false;
    expect(await erases(game, "ann")).toMatchObject({ status: 503, body: { deleted: true } });
    expect(await erases(game, "ann")).toMatchObject({ status: 503, body: { deleted: true } });
    // The alarm says it on a full day too, and also when no kind is left in the setup.
    await inApp(game, (_, store) => store.change(store.now(), () => (store.all("DELETE FROM extra"), (store.rules = undefined), (store.extras = false))));
    later(MINUTE + 1000);
    await alarm(game);
    // Everything else of the app sleeps until midnight.
    const [wakes, sleeps] = await runInDurableObject(appObject(env, game.app), async ({ store }, state) => [(await state.storage.getAlarm())! - Date.now(), store.all<{ stuck_until: number }>("SELECT stuck_until FROM meta")[0]!.stuck_until - Date.now()] as const);
    expect([wakes <= MINUTE, sleeps > 60 * MINUTE]).toEqual([true, true]);
    says = () => true;
    later(MINUTE + 1000);
    await alarm(game);
    expect((await guests(game)).map(({ who }) => who)).toEqual(["bob", "bob"]);
    expect(await erases(game, "nobody")).toMatchObject({ body: { error: "over_budget" } });
  });

  it("stays when they came back after the deletion", async () => {
    const game = await newGame();
    later(MINUTE);
    await plays(game, "ann");
    await open(game, "one", ["ann", "bob"]);
    for (const player of ["ann", "bob", "ann", "bob"]) expect(JSON.stringify((await erases(game, player, NOON)).body)).toContain("newer_player");
    expect([words(), (await guests(game)).map(({ word }) => word)]).toEqual([[], [null, null]]);
  });

  it("leaves a room that opens at this moment as soon as it is open, or with it", async () => {
    const game = await newGame();
    await plays(game, "ann");
    for (const [key, how, players] of [["one", "open", ["ann", "bob"]], ["two", "failed", ["cat", "dan"]]] as const) {
      heard = [];
      let answer: Opened | undefined;
      opens = async () => (await until(() => answer), answer!);
      const opening = open(game, key, [...players]);
      await until(() => heard.length);
      const erased = erases(game, players[0]);
      await settled(game, ({ guests }) => guests.some(({ word }) => word === "gone"));
      expect(words()).toEqual([]);
      answer = how;
      expect(await opening).toMatchObject(how === "open" ? { duplicate: false } : { refused: "module_failed" });
      expect(await erased).toMatchObject({ status: 200, body: { deleted: true } });
      expect(words()).toEqual(how === "open" ? [["gone", "ann"]] : []);
    }
    expect((await rows(game)).map(({ key }) => key)).toEqual(["one"]);
  });

  it("hears with their own secret that a match goes on for a moment", async () => {
    const game = await newGame(FROM_GAMES);
    const made = async () => {
      const res = await worker(`${SITE}/v1/public/${game.key}/players`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" }, body: "{}" });
      return (await res.json()) as { player: string; secret: string };
    };
    const leaves = async (secret: string) => {
      const res = await worker(`${SITE}/v1/public/${game.key}/player`, { method: "DELETE", headers: { Authorization: `Bearer ${secret}` } });
      return { status: res.status, body: (await res.json()) as any };
    };
    const [one, two] = [await made(), await made()];
    await open(game, "one", [one.player, two.player]);
    expect(await leaves(one.secret)).toEqual({ status: 200, body: { deleted: true } });
    says = () => false;
    expect(await leaves(two.secret)).toEqual({ status: 200, body: { deleted: true, matches_pending: true } });
    expect((await leaves(two.secret)).status).not.toBe(200);
    says = () => true;
    later(MINUTE + 1000);
    await alarm(game);
    expect(await guests(game)).toEqual([]);
  });

  it("gets the usual answer for a proof of a sign-in, and the match hears it beside that", async () => {
    const game = await newGame();
    const proof = (nonce: string) => ({ id: "pl_one", provider: "google" as const, nonce, ends: NOON + DAY });
    await inApp(game, async (object) => expect(await object.signIn({ ...proof("n1"), server: false } as never, LOTS)).not.toHaveProperty("refused"));
    await open(game, "one", ["pl_one"]);
    says = () => false;
    const app = await appNow(game.app.id);
    expect(await eraseByProof(env, app, proof("n2"))).toEqual({ deleted: true });
    expect(await eraseByProof(env, app, proof("n3"))).toEqual({ deleted: true });
    says = () => true;
    later(MINUTE + 1000);
    await alarm(game);
    expect([words().at(-1), await guests(game)]).toEqual([["gone", "pl_one"], []]);
  });
});

describe("somebody who stays", () => {
  it("can be taken out of one room for good, or only lose their older tickets", async () => {
    const game = await newGame();
    await plays(game, "ann");
    const { place } = await open(game, "one", ["ann", "bob"]);
    const cut = (player: string, gone: boolean) => inApp(game, (object) => object.cutModuleRoom("one", player, gone));
    says = () => false;
    expect(await cut("bob", false)).toEqual({ told: false });
    says = () => true;
    expect(await cut("bob", false)).toEqual({ told: true });
    expect(await ticket(game, "one", "bob")).toMatchObject({ who: "bob" });
    expect(await cut("ann", true)).toEqual({ told: true });
    expect(words()).toEqual([["cut", "bob"], ["cut", "bob"], ["gone", "ann"]]);
    expect(await cut("ann", true)).toEqual({ told: true });
    expect(await cut("nobody", true)).toEqual({ told: true });
    expect(words()).toHaveLength(3);
    expect(await ticket(game, "one", "ann")).toEqual({ refused: "player_left_room", player: "ann" });
    expect(await inApp(game, (_, store) => copyOf(store, "ann"))).not.toBeNull();
    expect(await inApp(game, (object) => object.cutModuleRoom("two", "ann", true))).toEqual({ refused: "no_module_room" });
    // Their row goes with them all the same.
    expect(await erases(game, "ann")).toMatchObject({ status: 200, body: { deleted: true } });
    expect((await guests(game)).map(({ room, who }) => [room, who])).toEqual([[place.id, "bob"]]);
  });

  it("goes when the developer only keeps them, and their tickets end with their secrets", async () => {
    const game = await newGame();
    for (const player of ["ann", "bob"]) await plays(game, player);
    await open(game, "one", ["ann", "bob", "new"]);
    expect(await inApp(game, (object) => object.restrict("ann", true, LOTS))).toEqual({ restricted: true });
    await settled(game, ({ guests }) => guests.length === 2);
    expect(words()).toEqual([["gone", "ann"]]);
    expect(await ticket(game, "one", "ann")).toEqual({ refused: "player_restricted", player: "ann" });
    for (const player of ["bob", "new"]) expect(await inApp(game, (object) => object.endSecrets(player))).toEqual({ ended: true });
    await settled(game, ({ guests }) => guests.every(({ word }) => word === null));
    expect(words().slice(1).sort()).toEqual([["cut", "bob"], ["cut", "new"]]);
    expect(await inApp(game, (object) => object.endSecrets("nobody"))).toEqual({ refused: "no_player" });
  });

  it("keeps their name in the match when a guest becomes them", async () => {
    const game = await newGame();
    await plays(game, "ann");
    await plays(game, "gus", { guest: true });
    await open(game, "one", ["gus"]);
    await open(game, "both", ["gus", "ann"]);
    expect(await inApp(game, (object) => object.merge("ann", { guest: "gus", add: true } as never, "merge", LOTS))).not.toHaveProperty("refused");
    await settled(game, ({ guests }) => guests.length === 2);
    expect(words()).toEqual([["gone", "gus"]]);
    expect((await guests(game)).map(({ who, external_id }) => [who, external_id])).toEqual([["ann", "ann"], ["gus", "ann"]]);
    expect(await ticket(game, "one", "ann")).toMatchObject({ who: "gus" });
    expect(await ticket(game, "one", "gus")).toEqual({ refused: "player_left_room", player: "gus" });
    expect(await erases(game, "ann")).toMatchObject({ status: 200 });
    expect(words().slice(1).sort()).toEqual([["gone", "ann"], ["gone", "gus"]]);
    expect(await guests(game)).toEqual([]);
  });

  it("has the match in the copy of the developer, and not in one that a game asks for", async () => {
    const game = await newGame();
    await plays(game, "ann");
    await open(game, "one", ["ann", "bob"]);
    const copy = (byGame: boolean) => inApp(game, (_, store) => copyOf(store, "ann", byGame) as any);
    expect((await copy(false)).module_rooms).toEqual([{ room: "one", kind: "guess", made_at: "2042-03-04T12:00:00.000Z" }]);
    expect(await copy(true)).not.toHaveProperty("module_rooms");
  });

  it("is not cleaned up in the middle of a match, though a guest has nothing else", async () => {
    const game = await newGame(FROM_GAMES);
    const [plays, idle] = await inApp(game, (_, store) => [startGuest(store, LOTS, NOON), startGuest(store, LOTS, NOON)].map((one) => (one as { player: string }).player)) as [string, string];
    await open(game, "one", [plays]);
    const left = (days: number) => inApp(game, (_, store) => { while (clean(store, NOON + days * DAY)); return store.all<{ id: string }>("SELECT external_id AS id FROM player").map(({ id }) => id); });
    expect(await left(4)).toEqual([plays]);
    expect(idle).not.toBe(plays);
    const [{ id }] = (await rows(game)) as [{ id: string }];
    await inApp(game, (object) => object.moduleRoomReport(id, { ...REPORT, over: true }));
    expect(await left(5)).toEqual([]);
  });
});

describe("an app", () => {
  it("that is closed ends all its rooms, and a public key that is stopped ends none", async () => {
    const game = await newGame();
    for (const key of ["one", "two"]) await open(game, key, ["ann"]);
    await closeOnline(env, [game.app], game.key);
    expect([words(), (await rows(game)).length]).toEqual([[], 2]);
    const [{ id: first }] = (await rows(game)) as [{ id: string }];
    says = (_, room) => room === first;
    await closeOnline(env, [game.app]);
    await settled(game, ({ rows }) => rows.length === 1 && rows[0].due > Date.now());
    expect(words()).toEqual([["end"], ["end"]]);
    says = () => true;
    later(MINUTE + 1000);
    await alarm(game);
    expect([await rows(game), await guests(game)]).toEqual([[], []]);
  });

  it("that is deleted ends them too, though none is in its setup", async () => {
    const game = await newGame({});
    await open(game, "one", ["ann"]);
    await inApp(game, (_, store) => store.change(store.now(), () => (store.all("DELETE FROM extra"), (store.rules = undefined), (store.extras = false))));
    says = () => false;
    expect(await deleteApp(env, game.app)).toBe(true);
    expect(words().length).toBeGreaterThanOrEqual(1);
    expect(words().every(([word]) => word === "end")).toBe(true);
  });

  it("for tests keeps the rows of its rooms when it is emptied, until they heard it", async () => {
    const game = await newGame();
    const app = (await createTestApp(env, game.actor, game.app)) as App;
    const test = { ...game, app };
    await inApp(test, (object) => prepare(object));
    await open(test, "one", ["ann"]);
    says = () => false;
    await inApp(test, async (object) => expect(await object.resetClock(LOTS)).not.toHaveProperty("refused"));
    await settled(test, ({ rows }) => rows[0]?.due > Date.now());
    expect(await rows(test)).toMatchObject([{ key: "one", word: "end" }]);
    says = () => true;
    later(MINUTE + 1000);
    await alarm(test);
    expect([await rows(test), await guests(test)]).toEqual([[], []]);
  });
});
