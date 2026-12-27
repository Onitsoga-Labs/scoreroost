import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppObject } from "../worker/app-object";
import { listFriends } from "../worker/app-object/friends";
import { hidePlayer } from "../worker/app-object/hidden";
import type { Store } from "../worker/app-object/store";
import { playerMessage } from "../worker/schemas";
import { DUEL, JUDGED, LADDERS, LOTS, WIN, connect, inApp, newGame, pair, players, say } from "./rooms";

/* What happens where several parts of an app meet: one thing that a player does, and all that comes of it. Each part has its own tests. One player with something in every table is in test/full-restore.test.ts, and one alarm with work for all in test/steam-sync.test.ts. */

const NOW = Date.parse("2042-03-05T12:00:00Z"); // Far ahead, so that no alarm goes off by itself.
const DAY = 86_400_000;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const later = (ms = 1000) => void vi.setSystemTime(Date.now() + ms);

let keys = 0;
const THINGS = { currencies: [{ key: "coins", title: "Coins" }], items: [{ key: "hat", title: "Hat" }, { key: "potion", title: "Potion", stack: true }] };
const text = (key: string, on: string, more: object = {}) => ({ key, on, title: "{title}", text: "Have a look.", ...more });
const inside = async (setup: Record<string, unknown>, run: (at: { store: Store; object: AppObject; send: (player: string, more: object, key?: string) => Promise<any> }) => Promise<void>) => {
  const game = await newGame({ ...THINGS, boards: [...LADDERS.boards], ...setup });
  await inApp(game, (store, object) => run({ store, object, send: (player, more, key = `e${++keys}`) => object.record({ player, key, at: Date.now(), ...more } as never, LOTS) }));
};
const act = (name: string, amount = 1) => ({ actions: [{ name, amount }] });
/** What a player has: coins, and how many of each item. */
const has = (store: Store, id: string) => ({
  coins: store.all<{ amount: number }>("SELECT amount FROM balance JOIN player ON number = player WHERE external_id = ?", id)[0]?.amount ?? 0,
  ...Object.fromEntries(store.all<{ key: string; amount: number }>("SELECT key, amount FROM owned JOIN extra ON id = item JOIN player ON number = player WHERE external_id = ? ORDER BY key", id).map(({ key, amount }) => [key, amount])),
});
const inbox = (object: AppObject, id: string) => (object.readInbox({ id }, null) as any).messages as { id: number; kind: string; title: string; data: any; gift: unknown; taken: boolean }[];
const listens = (object: AppObject, ...events: string[]) => object.saveWebhook({ url: "https://game.example/hook", events, off: false } as never, LOTS);
const told = (store: Store) => store.all<{ kind: string; body: string }>("SELECT kind, body FROM outbox ORDER BY number").map(({ kind, body }) => ({ kind, ...JSON.parse(body).data }));

it("a goal gives a currency and an item and tells the player, and the server's message adds a gift that is taken once", () =>
  inside({
    goals: [{ key: "ten", title: "Ten taps", steps: [{ on: "tap", count: 10 }], gives: [{ currency: "coins", amount: 5 }, { item: "potion", amount: 2 }] }],
    messages: { templates: [text("done", "goal.done")] },
  }, async ({ store, object, send }) => {
    await listens(object, "goal.done", "message.gift_taken");
    await send("ann", act("tap", 9));
    expect([has(store, "ann"), inbox(object, "ann")]).toEqual([{ coins: 0 }, []]);
    for (let i = 0; i < 2; i++) await send("ann", act("tap"), "tenth"); // The same event again.
    expect(has(store, "ann")).toEqual({ coins: 5, potion: 2 });
    expect(inbox(object, "ann")).toMatchObject([{ kind: "goal.done", title: "Ten taps", data: { goal: "ten" } }]);

    later();
    const message = playerMessage.parse({ title: "Well done", text: "Something more.", gift: [{ item: "hat", amount: 1 }, { currency: "coins", amount: 1 }] });
    for (let i = 0; i < 2; i++) await object.sendMessages({ players: ["ann"], message, key: "bonus" } as never, "bonus", LOTS);
    const [gift, ...others] = inbox(object, "ann");
    expect([others.length, gift!.taken, has(store, "ann")]).toEqual([1, false, { coins: 5, potion: 2 }]); // Nothing comes before the player takes it.
    for (let i = 0; i < 2; i++) await object.takeGift({ id: "ann" }, gift!.id, LOTS);
    expect(has(store, "ann")).toEqual({ coins: 6, hat: 1, potion: 2 });
    expect(told(store).map(({ kind }) => kind)).toEqual(["goal.done", "message.gift_taken"]);
  }));

it("a prize of a board brings its item once, with a line for the place", () =>
  inside({
    boards: [...LADDERS.boards, { key: "daily", title: "Daily", mode: "best", period: "day", prizes: [{ to: 1, item: "hat", amount: 1 }, { to: 2, item: "potion", amount: 3 }] }],
    messages: { templates: [text("closed", "period.closed", { top: 2 })] },
  }, async ({ store, object, send }) => {
    for (const [player, score] of [["ann", 9], ["bob", 5], ["cat", 1]] as const) await send(player, { scores: [{ board: "daily", score }] });
    expect(has(store, "ann")).toEqual({ coins: 0 });
    later(2 * DAY);
    for (let i = 0; i < 3; i++) (await object.alarm(), later()); // Another alarm gives nothing more.
    expect(["ann", "bob", "cat"].map((id) => has(store, id))).toEqual([{ coins: 0, hat: 1 }, { coins: 0, potion: 3 }, { coins: 0 }]);
    expect(["ann", "bob", "cat"].map((id) => inbox(object, id).map(({ kind, data }) => [kind, data.place]))).toEqual([[["period.closed", 1]], [["period.closed", 2]], []]);
    expect(store.all("SELECT count(*) AS n FROM owned_log WHERE why LIKE 'prize%'")).toEqual([{ n: 2 }]);
  }));

it("a rule tells a message, gives an item, and does both once for an event that comes twice", () =>
  inside({
    messages: { templates: [text("found", "rule")] },
    rules: [{ key: "chest", title: "A chest", on: "open", when: ["amount", ">=", 3], do: [{ message: "found" }, { item: "potion", amount: 1 }] }],
  }, async ({ store, object, send }) => {
    await send("ann", act("open", 2));
    expect([inbox(object, "ann"), has(store, "ann")]).toEqual([[], { coins: 0 }]);
    for (let i = 0; i < 2; i++) await send("ann", act("open", 3), "chest");
    expect(inbox(object, "ann")).toMatchObject([{ kind: "rule", title: "A chest", data: { rule: "chest" } }]);
    expect(has(store, "ann")).toEqual({ coins: 0, potion: 1 });
  }));

it("a purchase gives its currency once, a refund takes what is left and says what is missing", () =>
  inside({
    products: [{ key: "pack", title: "Pack", kind: "once", apple: "com.example.pack", gives: [{ currency: "coins", amount: 100 }] }],
    purchases: { apple: ["com.example.game"] },
  }, async ({ store, object, send }) => {
    await listens(object, "purchase.counted", "purchase.refunded");
    await send("ann", act("tap"));
    const bought = { store: "apple" as const, id: "one", app: "com.example.game", product: "com.example.pack", kind: "once" as const, quantity: 1, test: false, bought: NOW, ends: null, said: NOW, refunded: null };
    for (let i = 0; i < 2; i++) await object.countPurchase({ id: "ann" }, bought, { isTest: false, strangers: false }, LOTS);
    expect(has(store, "ann")).toEqual({ coins: 100 });
    await object.points("ann", { currency: "coins", amount: -30, to_zero: false, reason: "shop" }, "spent", LOTS);
    later();
    for (let i = 0; i < 2; i++) await object.purchaseNews([{ ...bought, what: "refunded", refunded: Date.now(), said: Date.now(), at: Date.now() }], false, LOTS);
    expect(has(store, "ann")).toEqual({ coins: 0 });
    expect(told(store)).toMatchObject([{ kind: "purchase.counted", player: "ann", product: "pack" }, { kind: "purchase.refunded", player: "ann", short: [{ currency: "coins", amount: 30 }] }]);
  }));

it("an A/B test on a value that the game sends on to a rule counts the goal that the rule fills", () =>
  inside({
    config: [{ key: "bonus", value: 1 }],
    experiments: [{ key: "more", title: "More", variants: [{ bonus: 3 }], goal: { goal: "winner" }, starts: "2042-03-06" }],
    goals: [{ key: "winner", title: "Winner", steps: [{ on: "won", count: 2 }] }],
    rules: [{ key: "big", title: "Big", on: "open", when: ["amount", ">=", 3], do: [{ act: "won", amount: 1 }, { points: "coins", amount: 10 }] }],
  }, async ({ store, object, send }) => {
    later(DAY);
    const people = Array.from({ length: 24 }, (_, i) => `u${i}`);
    const valued = Object.fromEntries(people.map((id) => [id, (object.configFor(id, true) as any).values.bonus as number]));
    const winners = people.filter((id) => valued[id] === 3);
    expect(winners.length).toBeGreaterThan(0);
    expect(winners.length).toBeLessThan(people.length);
    for (const id of people) for (let i = 0; i < 2; i++) await send(id, act("open", valued[id]!));
    // The players with the higher value set the rule off, each counts once, and the rule paid each time.
    expect(store.all("SELECT variant, seen, did FROM experiment_day ORDER BY variant")).toEqual([{ variant: 0, seen: people.length - winners.length, did: 0 }, { variant: 1, seen: winners.length, did: winners.length }]);
    for (const id of people) expect(has(store, id)).toEqual({ coins: valued[id] === 3 ? 20 : 0 });
  }));

it("a match on something that a player built puts its scores on the board of that one", () =>
  inside({
    friends: "codes", recent_players: true,
    boards: [...LADDERS.boards, { key: "levels", title: "Levels", mode: "best", public: true, creations: true }],
    creations: { from: "everyone", show: "at_once", contact: "https://game.example/report" },
  }, async ({ store, object, send }) => {
    for (const id of ["ann", "bob", "cat"]) await send(id, act("tap"));
    const build = async (title: string) => ((await object.publishCreation({ id: "cat" }, { title, tags: [], content: "walls" }, title, LOTS)) as { code: string }).code;
    const [cave, tower] = [await build("Cave"), await build("Tower")];
    const { room } = (await object.serverRoom({ key: "one", kind: "judged", players: ["ann", "bob"], data: { creation: cave } } as never, LOTS)) as { room: string };
    await object.roomStarts(room, [0, 1]);
    for (const id of ["ann", "bob"]) await object.playCreation({ id }, cave, LOTS);
    await object.roomOver(room, { why: "server", result: WIN.result, gone: [], disputed: [] }, [], { rows: 0, requests: 0, busy: 0 }, LOTS);
    await object.answerRoom(room, WIN.result, LOTS);
    for (const [player, score] of [["ann", 20], ["bob", 10]] as const) await send(player, { scores: [{ board: "levels", creation: cave, score }] });
    const lists = store.all<{ period: string; n: number }>("SELECT period, count(*) AS n FROM entry JOIN board ON board.id = abs(entry.board) WHERE key = 'levels' GROUP BY period");
    expect(lists).toEqual([{ period: `${cave}.1`, n: 2 }]);
    expect([cave, tower].map((code) => (object.creation(code) as any).plays)).toEqual([2, 0]);
    // Whoever built it did not play, so nobody met them.
    const met = (id: string) => (listFriends(store, { id }, "recent", 0, store.now()) as any).people.map(({ player }: any) => player);
    expect(["ann", "bob", "cat"].map(met)).toEqual([["bob"], ["ann"], []]);
  }));

it("a match over connections moves the ladder, fills recent players, counts its actions and sends one webhook", async () => {
  const game = await newGame({ friends: "codes", recent_players: true, rooms: [{ ...DUEL, counts_as: { played: "played", won: "won" } }, JUDGED], goals: [{ key: "first", title: "First win", steps: [{ on: "won", count: 1 }], unchecked: true }] });
  await players(game, ["ann", "bob"]);
  await inApp(game, (_, object) => listens(object, "room.finished"));
  const recent = () => inApp(game, (store) => ["ann", "bob"].map((id) => (listFriends(store, { id }, "recent", 0, store.now()) as any).people.map(({ player }: any) => player)));
  const { room, one, other } = await pair(game);
  expect(await recent()).toEqual([[], []]);
  later(5000); // No match ends in its first seconds.
  for (const side of [one, other]) await say(side, WIN);
  await vi.waitFor(async () => expect((await inApp(game, (_, object) => object.roomFor(room))) as any).toMatchObject({ state: "over" }));
  expect(await recent()).toEqual([["bob"], ["ann"]]);
  await inApp(game, async (store, object) => {
    const rating = (id: string) => (object.ratings({ id }) as any).ratings[0];
    expect([rating("ann").rating, rating("bob").rating]).toEqual([1020, 980]);
    expect(store.all("SELECT external_id AS id, score FROM entry JOIN player ON number = player JOIN board ON board.id = entry.board WHERE key = 'ratings' ORDER BY score DESC")).toEqual([{ id: "ann", score: 1020 }, { id: "bob", score: 980 }]);
    expect(told(store)).toEqual([{ kind: "room.finished", room, ref: null, why: "result", ranked: true, players: ["ann", "bob"], result: WIN.result, referee: "agree" }].map((one) => ({ ...one, kind: "duel" })));
  });
  expect(await inApp(game, (store) => store.all("SELECT external_id AS id, level FROM progress JOIN player ON number = player WHERE level > 0"))).toEqual([{ id: "ann", level: 1 }]);
  // Whoever connects again sees the end, and nothing counts twice.
  await connect(game, "ann", room);
  expect(await inApp(game, (store) => told(store).length)).toBe(1);
});

it("a player who hides after the match is in no list of recent players, and keeps the rating", async () => {
  const game = await newGame({ friends: "codes", recent_players: true });
  await players(game, ["ann", "bob"]);
  await inApp(game, async (store, object) => {
    const { room } = (await object.roomFromLine("duel", ["ann", "bob"].map((id) => ({ handle: `h${id}`.padEnd(12, "0"), ended: 0, party: 0 })), LOTS)) as { room: string };
    await object.roomStarts(room, [0, 1]);
    await object.roomOver(room, { why: "result", result: WIN.result, gone: [], disputed: [] }, [], { rows: 0, requests: 0, busy: 0 }, LOTS);
    hidePlayer(store, "bob", "public", LOTS, store.now());
    expect((listFriends(store, { id: "ann" }, "recent", 0, store.now()) as any).people).toEqual([]);
    expect((object.ratings({ id: "bob" }) as any).ratings).toMatchObject([{ rating: 980 }]);
  });
});
