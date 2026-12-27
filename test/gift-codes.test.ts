import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { exportPart } from "../worker/app-object/export";
import { giftCodesLife } from "../worker/app-object/gift-codes";
import type { Caller } from "../worker/app-object/items";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import { DAY, type Store } from "../worker/app-object/store";
import { redeemGift } from "../worker/gift-code-tries";
import { GIFT_CODE_TRIES as TRIES } from "../worker/numbers";
import { codeBatch, redeem, setup } from "../worker/schemas";
import { room } from "./room";

/* Gift codes: what a batch may be, that a code works as often as it says, and that nobody can try many. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const ANN: Caller = { id: "ann" };
const NONE = { player: false, guests: false };
const HAT = [{ item: "hat", amount: 1 }];
const SETUP = {
  item_use: { from: "everyone" }, // So that a guest can start.
  currencies: [{ key: "coins", title: "Coins" }],
  goals: [{ key: "early", title: "Early bird", steps: [{ on: "never", count: 1 }], gives: [{ currency: "coins", amount: 3 }] }, { key: "all", title: "All", for: "everyone", steps: [{ on: "x", count: 1 }] }],
  items: [{ key: "hat", title: "Hat" }, { key: "potion", title: "Potion", stack: true, most: 10 }, { key: "old", title: "Old", off: true }],
};
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

let apps = 0;
const open = () => appObject(env, { id: `codes ${++apps}`, jurisdiction: "eu" });
const fill = async (object: AppObject) => {
  expect(await object.saveSetup(setup.parse(SETUP) as never, LOTS)).toMatchObject({ saved: true });
  for (const player of ["ann", "bob", "cat"]) await object.record({ player, key: "start", at: NOW, scores: [] } as never, LOTS);
};
const inside = (run: (store: Store, object: AppObject) => Promise<void> | void) => runInDurableObject(open(), async (object) => (await fill(object), run(object.store, object)));
const save = (object: AppObject, key: string, sent: object = {}) => object.saveGiftCodes(key, codeBatch.parse({ title: "Launch", gives: HAT, ends: "2027-01-23T12:00:00Z", ...sent }), LOTS) as Promise<any>;
let keys = 0;
const use = (object: AppObject, who: Caller, code: string, key = `k${++keys}`) => object.redeemCode(who, redeem.parse({ code }).code, NONE, key, LOTS) as Promise<any>;
const make = (object: AppObject, key: string, count: number, call = `m${++keys}`) => object.makeGiftCodes(key, count, call, LOTS) as Promise<any>;

it("lets each player use one shared code once, until it is used up", () =>
  inside(async (store, object) => {
    const gives = [...HAT, { goal: "early" }, { currency: "coins", amount: 5 }];
    expect(await save(object, "launch", { code: "launch-2027", most: 2, gives })).toEqual({
      result: "created",
      batch: { key: "launch", title: "Launch", gives, shared: true, most: 2, from: expect.any(String), starts: null, ends: "2027-01-23T12:00:00.000Z", used: 0, made: 0, left: 2 },
    });
    const said = await use(object, ANN, " LAUNCH 2027 ", "one");
    expect(said).toEqual({ duplicate: false, batch: "launch", title: "Launch", gave: [...HAT, { goal: "early" }, { currency: "coins", amount: 5 }] });
    expect(await use(object, ANN, "LAUNCH2027", "one")).toEqual({ duplicate: true });
    expect(await use(object, ANN, "LAUNCH2027")).toEqual({ refused: "gift_code_had" });
    expect(await use(object, { id: "bob" }, "launch2027")).toMatchObject({ duplicate: false });
    expect(await use(object, { id: "cat" }, "launch2027")).toEqual({ refused: "wrong_gift_code" }); // The same words as for one that never was.
    expect(await use(object, { id: "nobody" }, "launch2027")).toEqual({ refused: "no_player" });
    expect((object.giftCodes() as any).batches).toMatchObject([{ key: "launch", used: 2, left: 0 }]);
    expect(store.all("SELECT why FROM owned_log WHERE player = 1")).toEqual([{ why: "code:launch" }]);
    // More can use it after the limit went up.
    expect(await save(object, "launch", { most: 3, gives })).toMatchObject({ result: "changed", batch: { shared: true, left: 1 } });
    expect(await save(object, "launch", { most: 3, gives })).toMatchObject({ result: "same" });
    expect(await use(object, { id: "cat" }, "launch2027")).toMatchObject({ duplicate: false });
    // What players used stays what it was.
    for (const more of [{ code: "other2027" }, { gives: HAT }, { from: "everyone" }, { starts: "2026-12-24T00:00:00Z" }]) expect(await save(object, "launch", { most: 3, gives, ...more }), JSON.stringify(more)).toEqual({ refused: "gift_code_started" });
  }));

it("makes codes that work once, shows them once, and stores none", () =>
  inside(async (store, object) => {
    expect(await make(object, "friends", 1)).toEqual({ refused: "unknown_gift_codes" });
    await save(object, "friends");
    const { codes } = await make(object, "friends", 3, "call");
    expect(new Set(codes).size).toBe(3);
    for (const code of codes) expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(await make(object, "friends", 3, "call")).toEqual({ refused: "codes_shown" });
    const kept = JSON.stringify([...store.all("SELECT * FROM code_once"), ...store.all("SELECT * FROM code_batch"), ...store.all("SELECT * FROM event_key"), ...store.all("SELECT * FROM event_log")]);
    for (const code of codes) expect(kept).not.toContain(code.replace(/-/g, ""));
    expect(await use(object, ANN, codes[0].toLowerCase())).toMatchObject({ batch: "friends", gave: HAT });
    expect(await use(object, { id: "bob" }, codes[0])).toEqual({ refused: "wrong_gift_code" });
    expect(await use(object, ANN, codes[1])).toEqual({ refused: "gift_code_had" }); // One of each batch for a player.
    expect((object.giftCodes() as any).batches[0]).toMatchObject({ shared: false, most: null, used: 1, made: 3, left: 2 });
    // Nothing would come, so the code is not used up.
    await object.changeItem("bob", { item: "hat", amount: 1, to_zero: false, reason: "shop" }, "hat", LOTS);
    expect(await use(object, { id: "bob" }, codes[1])).toEqual({ refused: "item_full" });
    expect(await use(object, { id: "cat" }, codes[1])).toMatchObject({ duplicate: false });
    await object.restrict("bob", true, LOTS);
    expect(await use(object, { id: "bob" }, codes[2])).toEqual({ refused: "player_restricted" });
    expect(object.deleteGiftCodes("friends")).toBeInstanceOf(Promise);
    await object.restrict("bob", false, LOTS);
    expect(await use(object, { id: "bob" }, codes[2])).toEqual({ refused: "wrong_gift_code" });
  }));

it("gives one code to one of two calls at the same moment", async () => {
  const stub = open();
  await runInDurableObject(stub, async (object) => {
    await fill(object);
    await save(object, "one");
  });
  const { codes } = (await stub.makeGiftCodes("one", 1, "m", LOTS)) as { codes: string[] };
  const code = redeem.parse({ code: codes[0] }).code;
  const said = (await Promise.all(["ann", "bob"].map((id) => stub.redeemCode({ id }, code, NONE, "k", LOTS)))) as any[];
  expect(said.map((one) => one.refused ?? "used").sort()).toEqual(["used", "wrong_gift_code"]);
});

it("refuses a batch that can't work", () =>
  inside(async (store, object) => {
    const wrong = async (sent: object, key = "a") => {
      const said = await save(object, key, sent);
      return said.refused === "bad_request" ? said.issues[0].field : said.refused;
    };
    expect(await wrong({ gives: [{ item: "none", amount: 1 }] })).toBe("unknown_item");
    expect(await wrong({ gives: [{ item: "old", amount: 1 }] })).toBe("unknown_item");
    expect(await wrong({ gives: [{ currency: "none", amount: 1 }] })).toBe("unknown_currency");
    expect(await wrong({ gives: [{ goal: "none" }] })).toBe("unknown_goal");
    expect(await wrong({ gives: [{ goal: "all" }] })).toBe("gives");
    expect(await wrong({ most: 5 })).toBe("most");
    expect(await wrong({ code: "launch2027" })).toBe("most");
    expect(await wrong({ ends: "2026-12-23T11:00:00Z" })).toBe("ends");
    expect(await wrong({ ends: "2028-01-01T00:00:00Z" })).toBe("ends");
    await save(object, "a", { code: "launch2027", most: 5 });
    expect(await wrong({ code: "LAUNCH-2027", most: 5 }, "b")).toBe("code");
    await save(object, "c");
    expect(await wrong({ code: "another2027", most: 5 }, "c")).toBe("code");
    expect(await make(object, "a", 1)).toMatchObject({ refused: "bad_request" });
    for (let i = 0; i < 48; i++) await save(object, `more-${i}`);
    expect(await wrong({}, "last")).toBe("gift_codes_full");
    expect(await save(object, "c", { title: "Other" })).toMatchObject({ result: "changed" });
    await object.deleteGiftCodes("a");
    expect(await save(object, "last")).toMatchObject({ result: "created" });
    // 10,000 codes that nobody used, and as many a day.
    for (let i = 0; i < 10; i++) expect((await make(object, "c", 1000)).codes).toHaveLength(1000);
    expect(await make(object, "c", 1)).toEqual({ refused: "gift_codes_full" });
    store.change(NOW, () => store.all("DELETE FROM code_once"));
    expect(await make(object, "c", 1)).toEqual({ refused: "gift_codes_full" });
    vi.setSystemTime(NOW + DAY);
    expect((await make(object, "c", 1)).codes).toHaveLength(1);
  }));

it("goes by our clock, stops when it is told to, and is gone after its end", () =>
  inside(async (store, object) => {
    await save(object, "later", { code: "later2027", most: 5, starts: "2026-12-25T00:00:00Z" });
    expect(await use(object, ANN, "later2027")).toEqual({ refused: "wrong_gift_code" });
    store.offset = 10 * DAY; // The clock of a test app is ahead. Codes do not go by it.
    vi.setSystemTime(NOW + 2 * DAY);
    expect(await use(object, ANN, "later2027")).toMatchObject({ duplicate: false });
    // An end in the past stops it now.
    expect(await save(object, "later", { most: 5, starts: "2026-12-25T00:00:00Z", ends: "2026-12-25T01:00:00Z" })).toMatchObject({ batch: { ends: new Date(NOW + 2 * DAY).toISOString() } });
    expect(await use(object, { id: "bob" }, "later2027")).toEqual({ refused: "wrong_gift_code" });
    await save(object, "one");
    await make(object, "one", 5);
    await object.deleteGiftCodes("one");
    expect(store.all("SELECT count(*) AS n FROM code_once")).toEqual([{ n: 5 }]);
    const clean = (now: number) => store.change(now, () => giftCodesLife.clean!(store, now));
    clean(store.now());
    expect(store.all("SELECT count(*) AS n FROM code_once")).toEqual([{ n: 0 }]);
    expect(store.all("SELECT key FROM code_batch")).toEqual([{ key: "later" }]);
    clean(store.now() + 400 * DAY);
    for (const table of ["code_batch", "code_used"]) expect(store.all(`SELECT * FROM ${table}`), table).toEqual([]);
  }));

it("stops a batch that has not begun, or whose start is after the end that stops it", () =>
  inside(async (store, object) => {
    const starts = "2026-12-23T10:00:00Z";
    await save(object, "leaked", { code: "leaked2027", most: 5, starts });
    await use(object, ANN, "leaked2027");
    expect(await save(object, "leaked", { most: 5, starts, ends: "2026-12-22T00:00:00Z" })).toMatchObject({ result: "changed", batch: { ends: new Date(NOW).toISOString() } });
    expect(await use(object, { id: "bob" }, "leaked2027")).toEqual({ refused: "wrong_gift_code" });
    const later = { code: "later2027", most: 5, starts: "2026-12-25T00:00:00Z" };
    await save(object, "later", later);
    expect(await save(object, "later", { ...later, ends: "2026-12-22T00:00:00Z" })).toMatchObject({ result: "changed" });
    vi.setSystemTime(NOW + 3 * DAY);
    expect(await use(object, { id: "bob" }, "later2027")).toEqual({ refused: "wrong_gift_code" });
    // An end that is still to come has to be after the start.
    for (const key of ["later", "new"]) expect(await save(object, key, { ...later, code: `${key}2028`, starts: "2027-01-20T00:00:00Z", ends: "2027-01-10T00:00:00Z" }), key).toMatchObject({ refused: "bad_request", issues: [{ field: "ends" }] });
    expect(store.all("SELECT key FROM code_batch ORDER BY key")).toEqual([{ key: "later" }, { key: "leaked" }]);
  }));

it("exports every batch after one that is deleted while the export runs", () =>
  inside(async (_, object) => {
    const { store } = object;
    for (const key of ["a", "b", "c"]) await save(object, key);
    await make(object, "b", 2);
    const first = giftCodesLife.appLines!(store, null, false);
    await object.deleteGiftCodes("a");
    const lines = [...first.lines];
    for (let from = first.next; from; ) {
      const part = giftCodesLife.appLines!(store, from, false);
      lines.push(...part.lines);
      from = part.next;
    }
    expect(lines.map((line: any) => line.code_batch?.key ?? `codes of ${line.codes_of}`)).toEqual(["a", "b", "c", "codes of b"]);
  }));

it("reads each code and each use once for an export, however many batches there are", () =>
  inside(async (store, object) => {
    for (let i = 0; i < 20; i++) await save(object, `b${i}`);
    for (const key of ["b0", "b7", "b19"]) await make(object, key, 400);
    const before = store.rowsRead;
    const lines: any[] = [];
    for (let from: string | null = null; ; ) {
      const part = giftCodesLife.appLines!(store, from, false);
      lines.push(...part.lines);
      if (!(from = part.next)) break;
    }
    const read = store.rowsRead - before;
    expect(lines.flatMap(({ code_hashes = [] }) => code_hashes)).toHaveLength(1200);
    expect(lines.filter(({ codes_of }) => codes_of).every(({ code_hashes }) => code_hashes.length <= 500)).toBe(true);
    expect(read).toBeGreaterThan(1200);
    expect(read).toBeLessThan(2000);
  }));

it("tells the developer's webhook which batch, and never the code", () =>
  inside(async (store, object) => {
    store.change(NOW, () => store.all("INSERT INTO endpoint (id, url, events_json, created) VALUES ('w', 'https://hooks.example.test', '[\"gift_code.redeemed\"]', 0)"));
    await save(object, "launch", { code: "launch2027", most: 5 });
    await use(object, ANN, "launch2027");
    const [{ body }] = store.all<{ body: string }>("SELECT body FROM outbox") as [{ body: string }];
    expect(JSON.parse(body).data).toMatchObject({ player: "ann", batch: "launch", gave: HAT });
    expect(body.toLowerCase()).not.toContain("launch2027");
  }));

it("is in the copy of the player, joins with them, and comes back from an export", async () => {
  const lines: string[] = [];
  const tables = (store: Store) => ["code_batch", "code_once", "code_used"].map((table) => store.all(`SELECT * FROM ${table} ORDER BY 1, 2`));
  let kept: object[][] = [];
  await inside(async (store, object) => {
    await save(object, "launch", { code: "launch2027", most: 5, from: "everyone" });
    await save(object, "single");
    await make(object, "single", 600); // More than one line holds.
    await use(object, ANN, "launch2027");
    const { player } = (await object.startGuest(LOTS)) as { player: string };
    expect(await use(object, { holder: player }, "launch2027")).toMatchObject({ duplicate: false });
    expect(copyOf(store, "ann")).toMatchObject({ gift_codes: [{ title: "Launch", used_at: new Date(NOW).toISOString() }] });
    expect([object.codesOf("ann"), object.codesOf("bob")]).toEqual([{ codes: [{ batch: "launch", title: "Launch", used_at: new Date(NOW).toISOString() }] }, { codes: [] }]);
    for (let from: string | null = null; ; ) {
      const part = exportPart(store, from);
      lines.push(...part.lines);
      if (!(from = part.next)) break;
    }
    kept = tables(store);
    expect(lines.join().toLowerCase()).not.toContain("launch2027");
    expect(mergePlayers(store, "ann", { guest: player, add: true } as never, "m", LOTS, NOW)).not.toHaveProperty("refused");
    expect(store.all("SELECT player FROM code_used")).toEqual([{ player: 1 }]);
    await object.erase("ann", NOW, LOTS);
    expect(store.all("SELECT * FROM code_used")).toEqual([]);
  });
  await runInDurableObject(open(), async (other) => {
    await other.restorePart(lines);
    await other.restorePart(lines.filter((line) => line.startsWith('{"code')));
    expect(tables(other.store)).toEqual(kept);
  });
});

it("closes the door for a player after 20 wrong codes, and lets nobody use it up with right ones", async () => {
  const stub = open();
  await runInDurableObject(stub, async (object) => {
    await fill(object);
    await save(object, "launch", { code: "launch2027", most: 5, from: "everyone" });
    await save(object, "single");
  });
  const { codes } = (await stub.makeGiftCodes("single", 1, "m", LOTS)) as { codes: string[] };
  const app = `app ${apps}`;
  const send = (who: Caller, code: string) => redeemGift(stub, app, who, redeem.parse({ code }).code, `k${++keys}`, LOTS) as Promise<any>;
  expect(await send(ANN, "launch2027")).toMatchObject({ duplicate: false });
  for (let i = 0; i < 25; i++) expect(await send(ANN, "launch2027")).toEqual({ refused: "gift_code_had" });
  // Many at the same moment try no more than one after the other.
  const said = await Promise.all(Array.from({ length: TRIES.player + 10 }, (_, i) => send({ id: "bob" }, `wrong${1000 + i}`)));
  expect(said.filter(({ refused }) => refused === "wrong_gift_code")).toHaveLength(TRIES.player);
  expect(await send({ id: "bob" }, "launch2027")).toEqual({ refused: "gift_code_tries" });
  expect(await send({ id: "bob" }, codes[0]!)).toMatchObject({ batch: "single" }); // Nobody can guess one of these.
  expect(await send({ id: "cat" }, "launch2027")).toMatchObject({ duplicate: false });
  // The database has no id of a player in the names of these counts.
  const { results } = await env.DB.prepare("SELECT id FROM verification WHERE id LIKE 'gift code tries%'").all<{ id: string }>();
  expect(results).toHaveLength(3);
  for (const { id } of results) expect(id).not.toMatch(/\b(ann|bob|cat)\b/);
  // Wrong codes of guests that the game made count together. Then a guest is stopped, and a player of the server is not.
  const { player } = (await stub.startGuest(LOTS)) as { player: string };
  expect(await send({ holder: player }, "wrong2000")).toEqual({ refused: "wrong_gift_code" });
  await runInDurableObject(stub, async (object) => {
    const closed = { player: false, guests: true };
    expect(await object.redeemCode({ holder: player }, "LAUNCH2027", closed, "x", LOTS)).toEqual({ refused: "gift_code_tries" });
    expect(await object.redeemCode({ id: "ann" }, "NONE2027", closed, "x", LOTS)).toEqual({ refused: "wrong_gift_code" });
  });
});

it("writes nothing in the database for what is no guess, and gives back only so many tries of a right code", async () => {
  const stub = open();
  await runInDurableObject(stub, (object) => fill(object));
  const app = `quiet ${apps}`;
  const send = (who: Caller, code: string, key = `k${++keys}`) => redeemGift(stub, app, who, redeem.parse({ code }).code, key, LOTS) as Promise<any>;
  const counts = async () => (await env.DB.prepare("SELECT id, value, updatedAt FROM verification WHERE id LIKE 'gift code%' ORDER BY id").all()).results;
  const start = await counts();
  const { player } = (await stub.startGuest(LOTS)) as { player: string };
  // An app without a shared code has nothing to guess.
  for (let i = 0; i < 3; i++) expect(await send({ holder: player }, `wrong${1000 + i}`)).toEqual({ refused: "wrong_gift_code" });
  await runInDurableObject(stub, async (object) => {
    await save(object, "launch", { code: "launch2027", most: 5 });
    await save(object, "single");
  });
  const { codes } = (await stub.makeGiftCodes("single", 1, "m", LOTS)) as { codes: string[] };
  expect(await send(ANN, codes[0]!)).toMatchObject({ batch: "single" });
  expect(await send({ id: "nobody" }, "launch2027")).toEqual({ refused: "no_player" });
  expect(await send({ holder: "nobody" }, "launch2027")).toEqual({ refused: "bad_player_secret" });
  expect(await counts()).toEqual(start);
  await stub.changeItem("bob", { item: "hat", amount: 1, to_zero: false, reason: "x" }, "hat", LOTS);
  // A code that was used, and the same call again.
  expect(await send({ id: "cat" }, "launch2027", "once")).toMatchObject({ duplicate: false });
  const used = await counts();
  for (let i = 0; i < 5; i++) expect([await send({ id: "cat" }, "launch2027", "once"), await send({ id: "cat" }, "launch2027")]).toEqual([{ duplicate: true }, { refused: "gift_code_had" }]);
  expect(await counts()).toEqual(used);
  // A right code that gives nothing takes a try, and gives it back so many times.
  for (let i = 0; i < TRIES.back + TRIES.player; i++) expect(await send({ id: "bob" }, "launch2027")).toEqual({ refused: "item_full" });
  const full = await counts();
  expect(await send({ id: "bob" }, "launch2027")).toEqual({ refused: "gift_code_tries" });
  expect(await counts()).toEqual(full);
});
