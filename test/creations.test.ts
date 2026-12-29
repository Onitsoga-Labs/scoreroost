import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { type Who, creationsLife, firstUnseen, fullCreations, openCreation, settleCreation, takeCreations, toldCreations } from "../worker/app-object/creations";
import { copyOf } from "../worker/app-object/person";
import { noPauses } from "../worker/app-object/name-check";
import { addSigningKey, signedText } from "../worker/app-object/waiting";
import { DAY, dateOf, openBy } from "../worker/app-object/day";
import { PART_SHARES } from "../worker/app-object/made";
import type { Store } from "../worker/app-object/store";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { CREATIONS } from "../worker/numbers";
import * as s from "../worker/schemas";
import { madeStudio } from "./agent";
import { room } from "./room";

/* What players build and share: worker/app-object/creations.ts. The calls of the API come later, so each test asks the object, with what the schemas make of a body. */

const NOW = Date.parse("2042-03-05T12:00:00Z"); // Far ahead, so that no alarm goes off by itself.
const LOTS = room(1e9);
const HOUR = 3_600_000;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

type On = Record<string, unknown>;
const OPEN: On = { from: "everyone", show: "at_once", contact: "https://game.example/report", tags: [{ key: "hard", title: "Hard" }, { key: "short", title: "Short" }] };
const LEVELS = { key: "levels", title: "Levels", mode: "best", public: true, creations: true };
const save = (object: AppObject, sent: object) => object.saveSetup(s.setup.parse(sent) as never, LOTS) as Promise<any>;
type Case = { store: Store; object: AppObject; make: (who: Who, more?: object, key?: string) => Promise<any>; score: (player: string, creation: string | undefined, score: number, more?: object) => Promise<any> };
let key = 0;
/** A new app with creations on, unless `on` is null. */
const inside = (name: string, run: (at: Case) => unknown, on: On | null = {}, more: object = {}) =>
  runInDurableObject(appObject(env, { id: `creations ${name}`, jurisdiction: "eu" }), async (object) => {
    expect(await save(object, { boards: [LEVELS, { key: "plain", title: "Plain", mode: "best" }], ...(on && { creations: { ...OPEN, ...on } }), ...more })).toMatchObject({ saved: true });
    await run({
      store: object.store,
      object,
      make: (who, body = {}, id = `k${key++}`) => object.publishCreation(who, s.newCreation.parse({ title: "Ice cave", content: "walls", ...body }), id, LOTS) as Promise<any>,
      score: (player, creation, score, sent = {}) => object.record({ player, key: `e${key++}`, at: object.store.now(), scores: [{ board: "levels", creation, score, ...sent }] } as never, LOTS) as Promise<any>,
    });
  });
const id = (id: string): Who => ({ id });
const guest = async (object: AppObject): Promise<Who> => ({ holder: ((await object.startGuest(LOTS)) as { player: string }).player });
/** Players that the developer's server knows. */
const people = async (object: AppObject, ...ids: string[]) => {
  for (const player of ids) expect(await object.record({ player, key: `e${key++}`, at: object.store.now(), scores: [{ board: "plain", score: 1 }] } as never, LOTS)).not.toHaveProperty("refused");
};
/** Whoever holds the secret of a player who signed in. */
const holder = (store: Store, id: string): Who => {
  const [{ handle }] = store.all<{ handle: string }>("UPDATE player SET device = 2 WHERE external_id = ? RETURNING handle", id) as [{ handle: string }];
  return { holder: { id, handle, until: NOW + 30 * DAY } };
};
const list = (object: AppObject, sent: object = {}) => object.creations(s.creationsPart.parse(sent)) as any;
const codes = (said: { creations: { code: string }[] }) => said.creations.map(({ code }) => code);
const full = (object: AppObject, code: string) => object.creation(code) as any;
/** The decision of a person about what stands there now. */
const decide = (object: AppObject, code: string, sent: object, budget = LOTS) => {
  const { version, changed_at } = full(object, code);
  return object.decideCreation(code, s.creationDecision.parse({ version, changed_at, ...sent }), budget) as Promise<any>;
};
const hooks = (store: Store) => store.all<{ kind: string; body: string }>("SELECT kind, body FROM outbox WHERE kind LIKE 'creation.%' ORDER BY number").map(({ kind, body }) => ({ kind, ...JSON.parse(body).data }));
const listen = (object: AppObject) => object.saveWebhook({ url: "https://game.example/hook", events: ["creation.waiting", "creation.reported", "creation.decided"], off: false } as never, LOTS);
/** The four counts of the app, and what stands in the tables. They must be the same. */
const counts = (store: Store) => ({
  said: store.all("SELECT creation_bytes, creation_guest_bytes, creation_marks, creation_entries FROM meta")[0],
  are: store.all(
    `SELECT (SELECT ifnull(sum(max(bytes, 5000)), 0) FROM creation) AS creation_bytes, (SELECT ifnull(sum(max(bytes, 5000)), 0) FROM creation WHERE guest = 1) AS creation_guest_bytes,
       (SELECT count(*) FROM creation_mark) AS creation_marks, (SELECT count(*) FROM entry JOIN board ON board.id = abs(entry.board) WHERE settings_json ->> '$.creations' = 1) AS creation_entries`,
  )[0],
});
const same = (store: Store) => {
  const { said, are } = counts(store);
  expect(said).toEqual(are);
};
/** Runs the work of the part until nothing is left. */
const sweep = (store: Store) => {
  for (let i = 0; i < 50 && creationsLife.due!(store, Date.now()) !== null; i++) creationsLife.work!(store, Date.now(), LOTS);
  expect(store.all("SELECT * FROM creation_left")).toEqual([]);
};

it("keeps half of a game's share for publishing, however often one player likes or hides", () =>
  inside("repeated", async ({ store, object, make }) => {
    const [ann, eve] = [await guest(object), await guest(object)];
    const { code } = await make(ann);
    const small = room(1000);
    const like = (who: Who, on = true) => object.likeCreation(who, code, on, small) as Promise<any>;
    const hide = (who: Who, hidden: boolean) => object.hideCreation(who, code, hidden, small) as Promise<any>;
    expect(await like(eve)).toEqual({ likes: 1, liked: true });
    await hide(ann, true);
    expect(await hide(ann, false)).toMatchObject({ code });
    store.change(NOW, () => store.all("UPDATE usage_day SET open_creations = ?", Math.ceil(openBy((small.strangers * PART_SHARES.creations.guest) / 100, NOW) / 2)));
    expect(await like(eve, false)).toEqual({ likes: 0, liked: false });
    expect(await like(eve)).toMatchObject({ refused: "share_used", part: "creations" });
    expect(await hide(ann, true)).toMatchObject({ code });
    expect(await hide(ann, false)).toMatchObject({ refused: "share_used", part: "creations" });
    expect(await object.publishCreation(ann, s.newCreation.parse({ title: "Sea cave", content: "water" }), "sea", small)).not.toHaveProperty("refused");
  }));

describe("while they are off", () => {
  it("refuses each call, and the setup and a board stay as before", () =>
    inside("off", async ({ store, object, make, score }) => {
      await people(object, "ann");
      const off = { refused: "part_off", part: "creations" };
      expect(await make(id("ann"))).toEqual(off);
      expect([list(object), object.openCreation("AAAAAAAA"), object.creation("AAAAAAAA"), object.creationQueue(s.creationQueue.parse({})), object.creationsOf(id("ann"), "friends")]).toEqual(Array(5).fill(off));
      for (const said of [object.playCreation(id("ann"), "AAAAAAAA", LOTS), object.likeCreation(id("ann"), "AAAAAAAA", true, LOTS), object.likeCreation(id("ann"), "AAAAAAAA", false, LOTS), object.reportCreation(id("ann"), "AAAAAAAA", "other", LOTS), object.hideCreation(id("ann"), "AAAAAAAA", true, LOTS)])
        expect(await said).toEqual(off);
      expect(object.creationCounts()).toMatchObject({ shown: 0, waiting: 0 });
      expect(await score("ann", "AAAAAAAA", 5)).toMatchObject({ scores: [{ result: "refused", reason: "unknown_creation" }] });
      expect(JSON.parse(store.all<{ settings_json: string }>("SELECT settings_json FROM board WHERE key = 'plain'")[0]!.settings_json)).not.toHaveProperty("creations");
      expect(copyOf(store, "ann")).not.toHaveProperty("creations");
    }, null));

  it("keeps them for 30 days, lets the maker read and delete, and brings all back when they are on again", () =>
    inside("off again", async ({ store, object, make }) => {
      await people(object, "ann");
      const [one, two] = [await make(id("ann")), await make(id("ann"))];
      await save(object, { creations: null });
      expect(list(object)).toHaveProperty("refused");
      expect(codes(object.creationsOf(id("ann"), "mine") as any)).toEqual([two.code, one.code]);
      expect(object.openCreation(one.code, id("ann"))).toMatchObject({ content: "walls" });
      expect(await object.removeCreation(id("ann"), one.code)).toEqual({ deleted: true });
      later(29 * DAY);
      await save(object, { creations: OPEN });
      expect(codes(list(object))).toEqual([two.code]);
      expect(store.all("SELECT creations_off AS off FROM meta")).toEqual([{ off: null }]);
      await save(object, { creations: null });
      later(32 * DAY);
      for (let i = 0; i < 5; i++) clean(store, store.now());
      expect(store.all("SELECT 1 FROM creation")).toEqual([]);
      sweep(store);
      same(store);
    }));
});

describe("to publish", () => {
  it("takes it from whom the setting says", async () => {
    for (const [from, no] of [["server", ["server_only", "server_only"]], ["signed_in", ["sign_in_first", undefined]], ["everyone", [undefined, undefined]]] as const)
      await inside(`from ${from}`, async ({ store, object, make }) => {
        await people(object, "ann");
        expect([(await make(await guest(object))).refused, (await make(holder(store, "ann"))).refused]).toEqual(no);
        expect((await make(id("bob"))).state).toBe("shown"); // The server's player can be new.
      }, { from }, { feedback: true }); // So that a game can make guests at all.
  });

  it("shows it at once, or after a person or the check of the title", async () => {
    for (const [show, state, look, words] of [["at_once", "shown", null, []], ["after_person", "waiting", null, ["person"]], ["after_check", "waiting", "due", []]] as const)
      await inside(`show ${show}`, async ({ object, store, make }) => {
        await listen(object);
        const mine = await make(id("ann"), { tags: ["hard"] });
        expect(mine).toMatchObject({ title: "Ice cave", tags: ["hard"], version: 1, plays: 0, likes: 0, state, hidden: false, bytes: 5 });
        expect(mine.code).toMatch(/^[A-Z0-9]{8}$/);
        expect(mine).not.toHaveProperty("by");
        expect(mine.check).toBe(state === "waiting" ? "waiting" : undefined);
        expect(full(object, mine.code)).toMatchObject({ look, player: "ann", content: "walls" });
        expect(codes(list(object))).toEqual(state === "shown" ? [mine.code] : []);
        expect((object.openCreation(mine.code) as any).refused).toBe(state === "shown" ? undefined : "unknown_creation");
        expect(object.openCreation(mine.code, id("ann"))).toMatchObject({ content: "walls" });
        expect(hooks(store).map(({ why }) => why)).toEqual(words);
        expect(JSON.stringify(hooks(store))).not.toMatch(/\bIce\b/);
      }, { show });
  });

  it("makes one for each key, and a game takes up no key of the server", () =>
    inside("key", async ({ store, object, make }) => {
      await people(object, "ann");
      const game = holder(store, "ann");
      await make(game, {}, "same");
      const { rows_written } = store.today(store.now());
      expect(await make(game, {}, "same")).toEqual({ duplicate: true });
      expect(store.today(store.now()).rows_written).toBe(rows_written);
      expect((await make(id("ann"), {}, "same")).code).toBeDefined();
      expect(store.all("SELECT 1 FROM creation")).toHaveLength(2);
      same(store);
    }));

  it("reads the title as a name", async () => {
    const titles = async ({ object, make }: Case) => {
      const said = [];
      for (const title of ["a@game.example", "x", "Shit", "Fine one", "  Two   words "]) said.push(await make(id("ann"), { title }));
      expect(said.map(({ refused, title }) => refused ?? title)).toEqual(["bad_title", "bad_title", "bad_title", "Fine one", "Two words"]);
      expect(codes(object.creationsOf(id("ann"), "mine") as any)).toHaveLength(2);
    };
    await inside("titles", titles);
    await inside("titles person", titles, { show: "after_person" });
  });

  it("counts bytes and not letters, and holds the limits", () =>
    inside("limits", async ({ store, object, make }) => {
      expect(await make(id("ann"), { content: "€".repeat(21_845) })).toMatchObject({ bytes: 65_535 });
      const big = { title: "Big", tags: [], content: "€".repeat(21_846) };
      expect(await object.publishCreation(id("ann"), big, "big", LOTS)).toEqual({ refused: "creation_too_large" });
      expect(await make(id("ann"), { tags: ["odd"] })).toEqual({ refused: "unknown_tag", tag: "odd" });
      const { creation_bytes } = counts(store).said as any;
      expect(creation_bytes).toBe(65_535);
      for (let i = 1; i < CREATIONS.day; i++) expect(await make(id("ann"))).toHaveProperty("code");
      expect(await make(id("ann"))).toMatchObject({ refused: "creation_too_often" });
      later(DAY);
      expect(await make(id("ann"))).toHaveProperty("code");
      const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'ann'") as [{ number: number }];
      for (let i = 21; i < CREATIONS.each; i++) store.all("INSERT INTO creation (code, player, title, tags_json, version, state, guest, made, changed, bytes, content) VALUES (?, ?, 'T', '[]', 1, 'shown', 0, 0, 0, 1, 'x')", `X${i}`, number);
      expect(await make(id("ann"))).toEqual({ refused: "too_many_creations" });
      expect(await object.removeCreation(id("ann"), "X50")).toEqual({ deleted: true });
      expect(await make(id("ann"))).toHaveProperty("code");
    }));

  it("gives guests of a game 5 each, and half of the room", () =>
    inside("guests", async ({ store, object, make }) => {
      const wren = await guest(object);
      for (let i = 0; i < CREATIONS.guest; i++) expect(await make(wren)).toHaveProperty("code");
      expect(await make(wren)).toEqual({ refused: "too_many_creations" });
      same(store);
      store.all("UPDATE meta SET creation_guest_bytes = 5242880, creation_bytes = 5242880");
      expect([(await make(await guest(object))).refused, (await make(id("ann"))).refused]).toEqual(["creations_full", undefined]);
      store.all("UPDATE meta SET creation_bytes = 10485760");
      expect((await make(id("ann"))).refused).toBe("creations_full");
    }, { room_mb: 10 }));

  it("tells the owners once when 80 percent of the room is used, and again after they gave it more", () =>
    inside("told", async ({ store, object }) => {
      expect(fullCreations(store)).toBe(null);
      store.all("UPDATE meta SET creation_guest_bytes = 4000000, creation_bytes = 4000000");
      expect(fullCreations(store)).toBe(80);
      toldCreations(store, store.now());
      await save(object, { creations: { ...OPEN, room_mb: 10, reports: 5 } });
      expect(fullCreations(store)).toBe(null);
      await save(object, { creations: { ...OPEN, room_mb: 20 } });
      expect(fullCreations(store)).toBe(null);
      store.all("UPDATE meta SET creation_bytes = 20000000");
      expect(fullCreations(store)).toBe(100);
      await save(object, { creations: null });
      expect(fullCreations(store)).toBe(null);
    }, { room_mb: 10 }));

  it("refuses a stopped player and one who is only kept, and a late line of a deleted one", () =>
    inside("stopped", async ({ store, object, make }) => {
      const mine = await make(id("ann"));
      expect(await object.stopCreations("ann", true, LOTS)).toEqual({ stopped: true });
      expect(await make(id("ann"))).toEqual({ refused: "cannot_publish" });
      expect(await object.changeCreation(id("ann"), mine.code, { version: 1, title: "Other" }, LOTS)).toEqual({ refused: "cannot_publish" });
      expect(codes(list(object))).toEqual([mine.code]);
      await object.stopCreations("ann", false, LOTS);
      await object.restrict("ann", true, LOTS);
      expect((await make(id("ann"))).refused).toBe("player_restricted");
      expect([codes(list(object)).length, (object.openCreation(mine.code) as any).refused]).toEqual([0, "unknown_creation"]);
      expect(await object.removeCreation(id("ann"), mine.code)).toEqual({ deleted: true });
      expect(await object.stopCreations("nobody", true, LOTS)).toEqual({ refused: "no_player" });
      await object.erase("ann", store.now(), LOTS);
      expect(await object.publishCreation(id("ann"), s.newCreation.parse({ title: "Late", content: "x" }), "late", LOTS, store.now() - HOUR)).toHaveProperty("refused");
      expect(store.all("SELECT 1 FROM player WHERE external_id = 'ann'")).toEqual([]);
    }));

  it("stops at the share of its part, and deleting does not", () =>
    inside("share", async ({ store, object, make }) => {
      const mine = await make(id("ann"));
      const small = room(900);
      store.all("UPDATE usage_day SET creations = 1000000");
      expect(await object.publishCreation(id("ann"), s.newCreation.parse({ title: "More", content: "x" }), "more", small)).toMatchObject({ refused: "share_used", part: "creations" });
      expect(await object.record({ player: "ann", key: "score", at: store.now(), scores: [{ board: "plain", score: 2 }] } as never, small)).not.toHaveProperty("refused");
      expect(await object.hideCreation(id("ann"), mine.code, true, small)).toMatchObject({ hidden: true });
      expect(await decide(object, mine.code, { decision: "take_down", reason: "other" }, small)).toMatchObject({ state: "down" });
      expect(await object.removeCreation(id("ann"), mine.code)).toEqual({ deleted: true });
    }));
});

describe("to change", () => {
  it("needs the version that stands there, and new content starts a new one", () =>
    inside("version", async ({ store, object, make, score }) => {
      const { code } = await make(id("ann"));
      await people(object, "bob");
      await object.playCreation(id("bob"), code, LOTS);
      await object.likeCreation(id("bob"), code, true, LOTS);
      await score("bob", code, 7);
      const change = (sent: object) => object.changeCreation(id("ann"), code, s.creationChange.parse(sent), LOTS) as Promise<any>;
      expect(await change({ version: 1, tags: ["hard"] })).toMatchObject({ version: 1, tags: ["hard"], state: "shown" });
      expect(await change({ version: 1, content: "other walls" })).toMatchObject({ version: 2, plays: 1, likes: 1, bytes: 11 });
      expect(await change({ version: 1, content: "late" })).toEqual({ refused: "creation_changed", version: 2 });
      expect(store.all("SELECT * FROM creation_left")).toEqual([{ period: `${code}.1`, marks: 0 }]);
      sweep(store);
      expect(store.all("SELECT 1 FROM entry WHERE period LIKE '%.1'")).toEqual([]);
      expect(store.all("SELECT 1 FROM creation_mark")).toHaveLength(1);
      same(store);
      // What is the same writes nothing.
      const { rows_written } = store.today(store.now());
      await change({ version: 2, content: "other walls", title: "Ice cave", tags: ["hard"] });
      expect(store.today(store.now()).rows_written).toBe(rows_written);
      expect(await object.changeCreation(id("bob"), code, { version: 2, title: "Mine now" }, LOTS)).toEqual({ refused: "unknown_creation" });
      expect(await change({ version: 2, title: "b@game.example" })).toMatchObject({ refused: "bad_title" });
    }));

  it("puts a new title before a person again, and leaves one that is held", () =>
    inside("again", async ({ object, make }) => {
      const { code } = await make(id("ann"));
      expect(await decide(object, code, { decision: "keep" })).toMatchObject({ state: "shown" });
      later(1000);
      const read = full(object, code);
      expect(await object.changeCreation(id("ann"), code, { version: 1, title: "Fire cave" }, LOTS)).toMatchObject({ state: "waiting", check: "waiting" });
      expect(await object.decideCreation(code, { decision: "keep", version: 1, changed_at: Date.parse(read.changed_at) } as never, LOTS)).toMatchObject({ refused: "creation_changed" });
      await decide(object, code, { decision: "keep" });
      expect(await object.changeCreation(id("ann"), code, { version: 1, tags: ["short"] }, LOTS)).toMatchObject({ state: "shown" });
    }, { show: "after_person" }));
});

describe("a play and a like", () => {
  it("count once for each player, and never for the maker", () =>
    inside("once", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      await people(object, "bob", "cat");
      expect(await object.playCreation(id("bob"), code, LOTS)).toEqual({ plays: 1, counted: true });
      const { rows_written } = store.today(store.now());
      expect(await object.playCreation(id("bob"), code, LOTS)).toEqual({ plays: 1, counted: false });
      expect(store.today(store.now()).rows_written).toBe(rows_written);
      expect(await object.playCreation(id("ann"), code, LOTS)).toEqual({ plays: 1, counted: false });
      expect(await object.likeCreation(id("ann"), code, true, LOTS)).toEqual({ refused: "own_creation" });
      expect(await object.likeCreation(id("cat"), code, true, LOTS)).toEqual({ likes: 1, liked: true });
      expect(await object.likeCreation(id("bob"), code, true, LOTS)).toEqual({ likes: 2, liked: true });
      expect(await object.likeCreation(id("cat"), code, false, LOTS)).toEqual({ likes: 1, liked: false });
      expect(await object.likeCreation(id("cat"), code, false, LOTS)).toEqual({ likes: 1, liked: false });
      expect(object.creationsOf(id("cat"), "marks")).toEqual({ marks: [] }); // The row is gone with the like.
      expect(object.creationsOf(id("bob"), "marks")).toEqual({ marks: [{ code, played: true, liked: true }] });
      expect(await object.playCreation(id("nobody"), code, LOTS)).toEqual({ refused: "no_player" });
      expect(await object.playCreation({ holder: "g_nobody" }, code, LOTS)).toEqual({ refused: "bad_player_secret" });
      same(store);
    }));

  it("stop at the limits, and a report still goes through", () =>
    inside("marks", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      await people(object, "bob");
      const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'bob'") as [{ number: number }];
      store.all(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${CREATIONS.marks}) INSERT INTO creation_mark (player, code, played, liked) SELECT ?, 'M' || i, 1, 0 FROM n`, number);
      store.all("UPDATE meta SET creation_marks = ?", CREATIONS.marks);
      expect(await object.playCreation(id("bob"), code, LOTS)).toEqual({ plays: 0, counted: false });
      expect(await object.likeCreation(id("bob"), code, true, LOTS)).toEqual({ refused: "creations_full" });
      expect(await object.reportCreation(id("bob"), code, "broken", LOTS)).toMatchObject({ reported: true });
      same(store);
      expect(store.all("SELECT 1 FROM creation_mark")).toHaveLength(CREATIONS.marks);
    }));
});

describe("reports", () => {
  it("of 3 signed-in players hold it, once for each, and a person decides", () =>
    inside("held", async ({ store, object, make }) => {
      await listen(object);
      const { code } = await make(id("ann"));
      await people(object, "bob", "cat", "dan", "eve");
      const at = new Date(store.now()).toISOString();
      expect(await object.reportCreation(id("ann"), code, "other", LOTS)).toEqual({ refused: "own_creation" });
      for (const who of ["bob", "bob", "cat"]) expect(await object.reportCreation(id(who), code, "hate", LOTS)).toEqual({ reported: true, at, contact: OPEN.contact });
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 2, reasons: { hate: 2 } });
      expect((object.creationQueue(s.creationQueue.parse({ state: "reported" })) as any).creations).toHaveLength(1);
      await object.reportCreation(id("dan"), code, "stolen", LOTS);
      expect(full(object, code)).toMatchObject({ state: "held", reasons: { hate: 2, stolen: 1 } });
      expect((object.openCreation(code) as any).refused).toBe("unknown_creation");
      expect(await object.reportCreation(id("dan"), code, "stolen", LOTS)).toMatchObject({ reported: true, at }); // Also once it is out of sight.
      expect((object.creationsOf(id("ann"), "mine") as any).creations[0]).toMatchObject({ state: "held", sentence: "Players reported this. Somebody will look at it." });
      expect(await object.changeCreation(id("ann"), code, { version: 1, title: "Kind cave" }, LOTS)).toMatchObject({ state: "held" });
      expect(hooks(store).map(({ kind, held }) => [kind, held])).toEqual([["creation.reported", false], ["creation.reported", true]]);
      expect(JSON.stringify(hooks(store))).not.toMatch(/Ice|bob|cat|dan/);

      expect(await decide(object, code, { decision: "keep" })).toMatchObject({ state: "shown", reports: 0, reasons: {} });
      expect((object.creationsOf(id("bob"), "marks") as any).marks[0].report).toEqual({ reason: "hate", at, decision: "kept" });
      expect(await object.reportCreation(id("eve"), code, "hate", LOTS)).toMatchObject({ reported: true });
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 1 });
      expect(hooks(store).at(-1)).toMatchObject({ kind: "creation.reported", held: false });
    }));

  it("of 30 guests that games made never hold it, and still stand before a person", () =>
    inside("crowd", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      for (let i = 0; i < 30; i++) expect(await object.reportCreation(await guest(object), code, "broken", LOTS)).toMatchObject({ reported: true });
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 0, reasons: { broken: 30 } });
      expect(object.creationCounts()).toMatchObject({ reported: 1, held: 0 });
      same(store);
    }));

  it("of one account that is deleted and made again count once, also in a merge", () =>
    inside("again and again", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      const other = (await make(id("ann"))).code;
      for (let i = 0; i < 4; i++) {
        await people(object, "bob");
        expect(await object.reportCreation(id("bob"), code, "hate", LOTS)).toMatchObject({ reported: true });
        expect(full(object, code)).toMatchObject({ state: "shown", reports: 1, reasons: { hate: i + 1 } });
        await object.erase("bob", store.now(), LOTS);
        later(1000);
      }
      expect(full(object, code)).toMatchObject({ reports: 0, reasons: { hate: 4 } });
      // A report from before the last decision takes nothing off the new count.
      await people(object, "bob", "cat");
      await object.reportCreation(id("bob"), code, "hate", LOTS);
      await decide(object, code, { decision: "keep" });
      await object.reportCreation(id("cat"), code, "hate", LOTS);
      await object.erase("bob", store.now(), LOTS);
      expect(full(object, code)).toMatchObject({ reports: 1 });
      // A guest of the game never counted, and who they become counts once.
      const wren = (await guest(object)) as { holder: string };
      for (const who of [wren, id("cat")]) await object.reportCreation(who, other, "stolen", LOTS);
      expect(await object.merge("cat", { guest: wren.holder, add: false } as never, "merge", LOTS)).not.toHaveProperty("refused");
      expect(full(object, other)).toMatchObject({ reports: 1 });
      await object.erase("cat", store.now(), LOTS);
      expect(full(object, other)).toMatchObject({ reports: 0 });
      same(store);
    }));

  it("of a kept version do not help to hold the next one, and open ones go on to count after a change", () =>
    inside("next", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      await people(object, "bob", "cat", "dan", "eve", "fay", "gus");
      const report = (who: string) => object.reportCreation(id(who), code, "broken", LOTS);
      const change = (version: number) => (later(1000), object.changeCreation(id("ann"), code, { version, content: `walls ${version}` }, LOTS));
      await decide(object, code, { decision: "keep" });
      for (const who of ["bob", "cat", "dan"]) await report(who);
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 3 });
      expect(await change(1)).toMatchObject({ version: 2 });
      expect(full(object, code)).toMatchObject({ reports: 0, reasons: { broken: 3 } });
      await object.erase("bob", store.now(), LOTS); // Theirs is not in the count any more.
      for (const who of ["eve", "fay"]) await report(who);
      expect(await change(2)).toMatchObject({ version: 3 });
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 2 });
      expect(await report("dan")).toMatchObject({ reported: true, at: new Date(NOW).toISOString() }); // Once for good: the answer has the time of the first.
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 2 });
      // A guest that the game made does not hold it, also when there are enough others.
      await save(object, { creations: { ...OPEN, reports: 2 } });
      await object.reportCreation(await guest(object), code, "broken", LOTS);
      expect(full(object, code)).toMatchObject({ state: "shown", reports: 2 });
      await report("gus");
      expect(full(object, code)).toMatchObject({ state: "held", reports: 3 });
    }));

  it("stop at 20 a day for one player", () =>
    inside("pace", async ({ store, object, make }) => {
      await people(object, "bob");
      const all = [];
      for (let i = 0; i <= CREATIONS.reports; i++) all.push((await make(id(`maker${i}`))).code);
      const said = [];
      for (const code of all) said.push(((await object.reportCreation(id("bob"), code, "other", LOTS)) as any).refused);
      expect(said).toEqual([...Array(CREATIONS.reports).fill(undefined), "creation_too_often"]);
      same(store);
    }));

  it("take one down for 90 days, with the reason for the maker, and nobody else sees it", () =>
    inside("down", async ({ store, object, make, score }) => {
      await listen(object);
      const { code } = await make(id("ann"));
      await people(object, "bob");
      await score("bob", code, 5);
      expect(await decide(object, code, { decision: "take_down", reason: "stolen", note: "It is Ben's." })).toMatchObject({ state: "down", reason: "stolen" });
      const [mine] = (object.creationsOf(id("ann"), "mine") as any).creations;
      expect(mine.taken_down).toEqual({ reason: "stolen", sentence: expect.any(String), note: "It is Ben's.", at: new Date(NOW).toISOString(), ends_at: new Date(NOW + 90 * DAY).toISOString(), contact: OPEN.contact });
      expect(await object.changeCreation(id("ann"), code, { version: 1, title: "Back" }, LOTS)).toMatchObject({ refused: "creation_taken_down" });
      for (const said of [object.openCreation(code), await object.playCreation(id("bob"), code, LOTS), object.top("levels", { creation: code }, 10)]) expect(said).toMatchObject({ refused: "unknown_creation" });
      expect(hooks(store).at(-1)).toEqual({ kind: "creation.decided", code, version: 1, occurred_at: new Date(NOW).toISOString(), player: "ann", state: "down", by: "person", reason: "stolen" });
      later(89 * DAY);
      clean(store, store.now());
      expect(await decide(object, code, { decision: "keep" })).toMatchObject({ state: "shown", reason: null });
      expect((object.top("levels", { creation: code }, 10) as any).list).toHaveLength(1);
      await decide(object, code, { decision: "take_down", reason: "other" });
      later(91 * DAY);
      for (let i = 0; i < 5; i++) clean(store, store.now());
      expect(store.all("SELECT 1 FROM creation")).toEqual([]);
      sweep(store);
      same(store);
    }));
});

describe("the check of a title", () => {
  const due = (store: Store) => store.change(store.now(), () => takeCreations(store, noPauses(), 6, Date.now()));
  it("lets a fine one show, and leaves the others for a person", () =>
    inside("check", async ({ store, object, make }) => {
      await listen(object);
      for (const [said, state, words] of [["ok", "shown", ["creation.decided", "check"]], ["unsure", "waiting", ["creation.waiting", "check"]], ["refuse", "waiting", ["creation.waiting", "check"]]] as const) {
        const { code } = await make(id("ann"));
        const [one] = due(store);
        store.change(store.now(), () => settleCreation(store, one!, said, store.now()));
        expect(full(object, code)).toMatchObject({ state, look: said });
        const { kind, by, why } = hooks(store).at(-1)!;
        expect([kind, by ?? why]).toEqual(words);
        expect(firstUnseen(store, noPauses())).toBe(null);
      }
      expect(JSON.stringify(hooks(store))).not.toMatch(/\bIce\b/);
    }, { show: "after_check" }));

  it("ends with the setting: what waits is for a person, and a late answer shows nothing", () =>
    inside("check ends", async ({ store, object, make }) => {
      await listen(object);
      const { code } = await make(id("ann"));
      const [one] = due(store);
      await save(object, { creations: null });
      store.change(store.now(), () => settleCreation(store, one!, "ok", store.now()));
      await save(object, { creations: { ...OPEN, show: "after_check" } });
      expect(full(object, code)).toMatchObject({ state: "waiting", look: "due" });
      expect(hooks(store)).toEqual([]);
      await save(object, { creations: { ...OPEN, show: "after_person" } });
      store.change(store.now(), () => settleCreation(store, one!, "ok", store.now()));
      expect(full(object, code)).toMatchObject({ state: "waiting", look: null });
      expect(hooks(store)).toMatchObject([{ kind: "creation.waiting", code, why: "person" }]);
      await save(object, { creations: { ...OPEN, show: "after_check" } });
      expect(firstUnseen(store, noPauses())).toBe(null);
    }, { show: "after_check" }));

  it("gives up after 5 tries, counts none at a limit, and never answers for a newer title", () =>
    inside("tries", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      const settle = (said: "broken" | "full" | "ok") => {
        const [one] = due(store);
        store.change(store.now(), () => settleCreation(store, one!, said, store.now()));
      };
      for (let i = 0; i < 9; i++) settle("full");
      for (let i = 0; i < 4; i++) settle("broken");
      expect(full(object, code).look).toBe("due");
      settle("broken");
      expect(full(object, code)).toMatchObject({ look: null, state: "waiting" });
      later(1000);
      await object.changeCreation(id("ann"), code, { version: 1, title: "Second" }, LOTS);
      const [old] = due(store);
      later(1000);
      await object.changeCreation(id("ann"), code, { version: 1, title: "Third" }, LOTS);
      store.change(store.now(), () => settleCreation(store, old!, "ok", store.now()));
      expect(full(object, code)).toMatchObject({ state: "waiting", look: "due" });
      await object.restrict("ann", true, LOTS);
      expect(due(store)).toEqual([]);
    }, { show: "after_check" }));
});

describe("the alarm", () => {
  const theirs = (env as { AI?: unknown }).AI;
  const model = (value: unknown) => void Object.defineProperty(env, "AI", { configurable: true, enumerable: true, writable: true, value });
  afterEach(() => model(theirs));
  const answers = (hate: number) => ({ answers: { kind: { probabilities: { ok: 1 - hate, sexual: 0, hate, insult: 0, advert: 0, gore: 0, staff: 0 } }, orders: { noul: 0 } }, usage: { input_tokens: 400, output_tokens: 4 } });
  let studios = 0;
  const live = async () => {
    const studio = `creations${++studios}`;
    await madeStudio(studio);
    const actor: Actor = { user: `owner of ${studio}`, workspace: studio, role: "owner" };
    return { actor, app: (await createApp(env.DB, actor, "Levels"))! };
  };
  const setUp = (app: App) => runInDurableObject(appObject(env, app), (object) => save(object, { creations: { ...OPEN, show: "after_check" }, boards: [LEVELS] }));
  const publish = (app: App, title: string) => runInDurableObject(appObject(env, app), async (object) => ((await object.publishCreation(id("ann"), s.newCreation.parse({ title, content: "secret walls" }), title, LOTS)) as { code: string }).code);
  const states = (app: App, codes: string[]) => runInDurableObject(appObject(env, app), (object) => codes.map((code) => full(object, code)).map(({ state, look }) => [state, look]));

  it("asks a model about the title alone, and lets a fine one show", async () => {
    const run = vi.fn(async (_model: string, sent: unknown) => answers(JSON.stringify(sent).includes("Hateful") ? 0.99 : 0));
    model({ run });
    const { app } = await live();
    expect(await setUp(app)).toMatchObject({ saved: true });
    const made = [await publish(app, "Fine cave"), await publish(app, "Hateful cave")];
    later(2000);
    await runDurableObjectAlarm(appObject(env, app));
    expect(await states(app, made)).toEqual([["shown", "ok"], ["waiting", "refuse"]]);
    const sent = JSON.stringify(run.mock.calls);
    expect(sent).toContain("Fine cave");
    expect(sent).not.toMatch(/secret walls|"ann"/);
  });

  it("asks no model for a test app, and a copy without one cannot turn the check on", async () => {
    model(undefined);
    const { app, actor } = await live();
    expect(await setUp(app)).toEqual({ refused: "no_ai_checks" });
    const test = (await createTestApp(env, actor, app)) as App;
    expect(await setUp(test)).toMatchObject({ saved: true });
    const made = [await publish(test, "Fine cave"), await publish(test, "test_unsure cave"), await publish(test, "test_refuse")];
    later(2000);
    await runDurableObjectAlarm(appObject(env, test));
    expect(await states(test, made)).toEqual([["shown", "ok"], ["waiting", "unsure"], ["waiting", "refuse"]]);
  });

  it("sends the mail about the room when it is due", async () => {
    const { app } = await live();
    await runInDurableObject(appObject(env, app), async (object) => {
      await save(object, { creations: OPEN, boards: [LEVELS] });
      object.store.all("UPDATE meta SET creation_bytes = 90000000");
    });
    later(2000);
    const mails: { subject: string; text: string }[] = [];
    const { EMAIL, MAIL_FROM } = env;
    Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (mail: any) => void mails.push(mail) } });
    for (let i = 0; i < 2; i++) (await runDurableObjectAlarm(appObject(env, app)), later(2 * HOUR));
    Object.assign(env, { EMAIL, MAIL_FROM });
    expect(mails.map(({ subject }) => subject)).toEqual(["The room for what players share in your app is nearly full"]);
    expect(mails[0]!.text).toContain("90% of the room");
  });

  it("takes away the scores of what is gone, and waits for tomorrow when the share is used", async () => {
    const { app } = await live();
    await runInDurableObject(appObject(env, app), async (object) => {
      await save(object, { creations: OPEN, boards: [LEVELS] });
      const { store } = object;
      const { code } = (await object.publishCreation(id("ann"), s.newCreation.parse({ title: "Cave", content: "x" }), "one", LOTS)) as { code: string };
      await object.record({ player: "bob", key: "s", at: store.now(), scores: [{ board: "levels", creation: code, score: 1 }] } as never, LOTS);
      await object.removeCreation(id("ann"), code);
      store.room = LOTS;
      const [{ creations }] = store.all<{ creations: number }>("SELECT creations FROM usage_day") as [{ creations: number }];
      store.all("UPDATE usage_day SET creations = 1e12");
      store.forget();
      expect(creationsLife.due!(store, Date.now())).toBe(Math.ceil(Date.now() / DAY) * DAY);
      expect(creationsLife.work!(store, Date.now(), LOTS)).toBe(0);
      store.all("UPDATE usage_day SET creations = ?", creations);
      store.forget();
    });
    later(2000);
    await runDurableObjectAlarm(appObject(env, app));
    await runInDurableObject(appObject(env, app), ({ store }) => (expect(store.all("SELECT 1 FROM entry")).toEqual([]), same(store)));
  });

  it("takes them away also while stored data stops the app, and no other stop", () =>
    live().then(({ app }) => runInDurableObject(appObject(env, app), async (object) => {
      await save(object, { creations: OPEN, boards: [LEVELS] });
      const { store } = object;
      const { code } = (await object.publishCreation(id("ann"), s.newCreation.parse({ title: "Cave", content: "x" }), "one", LOTS)) as { code: string };
      await object.record({ player: "bob", key: "s", at: store.now(), scores: [{ board: "levels", creation: code, score: 1 }] } as never, LOTS);
      await object.removeCreation(id("ann"), code);
      const stopped = (...products: string[]) => (store.room = { ...LOTS, rows: 0, strangers: 0, stops: products.map((product) => ({ product, level: "app", who: "all" })) } as typeof LOTS);
      expect(creationsLife.work!(store, Date.now(), stopped("stored", "rows_written"))).toBe(0);
      expect(creationsLife.due!(store, Date.now())).toBeGreaterThan(Date.now());
      const room = stopped("stored");
      const used = store.today(store.now()).rows_written;
      expect(creationsLife.due!(store, Date.now())).toBeLessThanOrEqual(Date.now());
      for (let i = 0; i < 5; i++) creationsLife.work!(store, Date.now(), room);
      expect([store.all("SELECT 1 FROM entry"), store.all("SELECT 1 FROM creation_left"), creationsLife.due!(store, Date.now())]).toEqual([[], [], null]);
      expect(store.today(store.now()).rows_written).toBeLessThanOrEqual(used);
      same(store);
    })));
});

describe("lists", () => {
  it("have each order, a tag, a maker, friends and pages, and no id of the developer", () =>
    inside("lists", async ({ store, object, make }) => {
      const made: string[] = [];
      for (let i = 0; i < 7; i++) made.push((await make(id(i % 2 ? "ann" : "zed"), { title: `Level ${i}`, tags: i % 3 ? [] : ["hard"] })).code);
      await people(object, "bob", "cat");
      for (const [who, i] of [["bob", 2], ["cat", 2], ["bob", 5]] as const) await object.playCreation(id(who), made[i]!, LOTS);
      await object.likeCreation(id("bob"), made[1]!, true, LOTS);
      const newest = made.toReversed();
      expect(codes(list(object))).toEqual(newest);
      expect(codes(list(object, { sort: "played" })).slice(0, 2)).toEqual([made[2], made[5]]);
      expect(codes(list(object, { sort: "liked" }))[0]).toBe(made[1]);
      expect(codes(list(object, { tag: "hard" }))).toEqual([made[6], made[3], made[0]]);
      expect(list(object, { tag: "odd" })).toEqual({ refused: "unknown_tag", tag: "odd" });
      for (const sort of ["new", "played", "liked"]) {
        const seen: string[] = [];
        for (let cursor: string | undefined, i = 0; i === 0 || cursor; i++) {
          const said: any = list(object, { sort, limit: 3, ...(cursor && { cursor }) });
          seen.push(...codes(said));
          cursor = said.cursor;
        }
        expect(seen).toEqual(codes(list(object, { sort })));
      }
      const [card] = list(object).creations;
      expect(card.by).toEqual({ handle: expect.any(String), label: expect.any(String) });
      expect(codes(list(object, { by: card.by.handle }))).toEqual(newest.filter((_, i) => i % 2 === 0));
      expect(list(object, { by: "nobody12" }).creations ?? []).toEqual([]);
      expect(JSON.stringify([list(object), object.openCreation(made[0]!)])).not.toMatch(/"(zed|ann)"/); // As a whole value: a made-up name can have these letters in it.

      expect(codes(object.creationsOf(id("bob"), "friends") as any)).toEqual([]);
      await object.relate(id("bob") as never, { id: "ann" }, { as: "friend", agreed: true } as never, LOTS);
      expect(codes(object.creationsOf(id("bob"), "friends") as any)).toEqual([made[5], made[3], made[1]]);
      expect(object.creationCounts()).toMatchObject({ shown: 7, waiting: 0, oldest_waiting_at: null, room_percent: 0 });
      expect(store.all("SELECT 1 FROM creation WHERE listed = 1")).toHaveLength(7);
    }, {}, { friends: "codes" }));

  it("of a person find what waits behind many others, page by page", () =>
    inside("queue", async ({ store, object, make }) => {
      await make(id("ann"));
      const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'ann'") as [{ number: number }];
      const put = (letter: string, many: number, state: string, reasons: string | null) =>
        store.all(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) INSERT INTO creation (code, player, title, tags_json, version, state, reasons_json, guest, made, changed, bytes, content) SELECT ?2 || i, ?3, 'T', '[]', 1, ?4, ?5, 0, 0, i, 1, 'x' FROM n`, many, letter, number, state, reasons);
      put("R", 250, "shown", '{"hate":1}');
      put("W", 3, "waiting", null);
      put("H", 2, "held", '{"hate":3}');
      store.all("UPDATE creation SET changed = 1000 WHERE code GLOB '[WH]*'");
      const queue = (state: string, cursor?: string) => object.creationQueue(s.creationQueue.parse({ state, limit: 2, ...(cursor && { cursor }) })) as any;
      const first = queue("waiting");
      expect(codes(first)).toEqual(["W1", "W2"]);
      const next = queue("waiting", first.cursor);
      expect([codes(next), next.cursor]).toEqual([["W3"], undefined]);
      expect(codes(queue("held"))).toEqual(["H1", "H2"]);
      expect(codes(queue("reported"))).toEqual(["R1", "R2"]);
      put("Z", 250, "waiting", null);
      expect(codes(queue("shown"))).toEqual(["R250", "R249"]);
    }));

  it("say when nobody else can open one that is shown, and that its maker is stopped", () =>
    inside("open", async ({ object, make }) => {
      const { code } = await make(id("ann"));
      expect(full(object, code)).toMatchObject({ state: "shown", open: true });
      expect(full(object, code)).not.toHaveProperty("stopped");
      await object.restrict("ann", true, LOTS);
      expect(full(object, code)).toMatchObject({ state: "shown", hidden: false, open: false });
      await object.restrict("ann", false, LOTS);
      await object.hide("ann", "everyone", LOTS);
      expect(full(object, code).open).toBe(false);
      await object.stopCreations("ann", true, LOTS);
      expect(full(object, code).stopped).toBe(true);
    }));

  it("leave out a maker who hides, whose level opens by its code only while they hide from public boards alone", () =>
    inside("hidden", async ({ object, make }) => {
      const { code } = await make(id("ann"));
      await object.hide("ann", "public", LOTS);
      expect(codes(list(object))).toEqual([]);
      expect((object.openCreation(code) as any).by).toBe(null);
      await object.hide("ann", "everyone", LOTS);
      expect([codes(list(object)), (object.openCreation(code) as any).refused]).toEqual([[], "unknown_creation"]);
      expect(object.openCreation(code, id("ann"))).toMatchObject({ code });
      await object.hide("ann", "nobody", LOTS);
      expect(await object.hideCreation(id("ann"), code, true, LOTS)).toMatchObject({ hidden: true, state: "shown" });
      expect(codes(list(object))).toEqual([]);
      await object.hideCreation(id("ann"), code, false, LOTS);
      expect(codes(list(object))).toEqual([code]);
    }));
});

describe("a board with a list for each creation", () => {
  it("ranks each one alone, and names it in place of a period", () =>
    inside("board", async ({ store, object, make, score }) => {
      const [one, two] = [(await make(id("ann"))).code, (await make(id("ann"))).code];
      expect(await score("bob", one, 5)).toMatchObject({ scores: [{ result: "counted" }] });
      await score("cat", one, 8);
      await score("bob", two, 99);
      const said = object.top("levels", { creation: one }, 10) as any;
      expect(said).toMatchObject({ creation: one, creation_version: 1 });
      expect(said).not.toHaveProperty("period");
      expect(said.list.map(({ player, score, place }: any) => [player, score, place])).toEqual([["cat", 8, 1], ["bob", 5, 2]]);
      expect(object.places("bob")!.entries.filter(({ board }) => board === "levels").map(({ period, creation, creation_version, place }) => [period, creation, creation_version, place])).toEqual(expect.arrayContaining([[null, one, 1, 2], [null, two, 1, 1]]));
      expect(object.places("bob", true, two)!.entries.map(({ board, creation }) => [board, creation])).toEqual([["levels", two]]);
      // What is wrong with a call stops all of it, and what is wrong with the creation only its line.
      const { version } = (await object.changeCreation(id("ann"), two, { version: 1, content: "new" }, LOTS)) as any;
      expect(version).toBe(2);
      expect(await score("bob", undefined, 1)).toMatchObject({ refused: "creation_needed", board: "levels" });
      expect(await object.record({ player: "bob", key: "odd", at: store.now(), scores: [{ board: "plain", creation: one, score: 3 }] } as never, LOTS)).toMatchObject({ refused: "no_creation_here", board: "plain" });
      const mixed = (await object.record({ player: "bob", key: "mixed", at: store.now(), scores: [{ board: "plain", score: 3 }, { board: "levels", creation: "AAAAAAAA", score: 3 }] } as never, LOTS)) as any;
      expect(mixed.scores.map(({ result, reason }: any) => [result, reason])).toEqual([["counted", undefined], ["refused", "unknown_creation"]]);
      expect(await score("bob", two, 1, { creation_version: 1 })).toMatchObject({ scores: [{ reason: "creation_changed" }] });
      expect((object.top("levels", { creation: two }, 10) as any).list).toEqual([]);
      for (const [asked, refused] of [[{}, "creation_needed"], [{ creation: "AAAAAAAA" }, "unknown_creation"], [{ creation: one, period: ["2042-03-05"] }, "bad_period"]] as const) expect(object.publicTop("levels", asked as never, 10)).toMatchObject({ refused });
      expect(object.top("plain", { creation: one }, 10)).toMatchObject({ refused: "no_creation_here" });
      expect(await object.import(s.importBatch.parse({ board: "levels", entries: [{ player: "q", occurred_at: new Date(NOW).toISOString(), score: 1 }] }), LOTS)).toMatchObject({ refused: "creation_needed" });
      expect(await object.removeEntry("cat", "levels", "")).toMatchObject({ refused: "creation_needed" });
      expect(await object.removeEntry("cat", "levels", "", one)).toEqual({ removed: 1 });
      same(store);
    }));

  it("removes the entry of the version that is named, and else that of the current one", () =>
    inside("old entry", async ({ store, object, make, score }) => {
      const { code } = await make(id("ann"));
      await score("bob", code, 5);
      await object.changeCreation(id("ann"), code, { version: 1, content: "new" }, LOTS);
      await score("bob", code, 7);
      const left = () => object.places("bob")!.entries.map(({ creation_version, score }) => [creation_version, score]).sort();
      expect(left()).toEqual([[1, 5], [2, 7]]);
      expect(await object.removeEntry("bob", "plain", "", undefined, 1)).toMatchObject({ refused: "no_creation_here" });
      expect(await object.removeEntry("bob", "levels", "", code, 1)).toEqual({ removed: 1 });
      expect(left()).toEqual([[2, 7]]);
      expect(await object.removeEntry("bob", "levels", "", code)).toEqual({ removed: 1 });
      same(store);
    }));

  it("stops new entries at the limits, and one that is there can still get better", () =>
    inside("entries", async ({ store, object, make, score }) => {
      const [one, two] = [(await make(id("ann"))).code, (await make(id("ann"))).code];
      await score("bob", one, 5);
      store.all("UPDATE meta SET creation_entries = ?", CREATIONS.entries);
      expect(await score("bob", two, 5)).toMatchObject({ scores: [{ reason: "creations_full" }] });
      expect(await score("bob", one, 6)).toMatchObject({ scores: [{ result: "counted" }] });
      expect(object.creationCounts().shown).toBe(2);
    }));

  it("refuses settings that need one list for all, more than 3 such boards, and a change on a board in use", () =>
    inside("settings", async ({ object, make, score }) => {
      const save = (board: object) => object.saveSetup(s.setup.parse({ boards: [{ ...LEVELS, key: "odd", ...board }] }) as never, LOTS) as Promise<any>;
      const wrong = [{ period: "day" }, { segment: true }, { page: true }, { unusual: 4 }, { teams: true }];
      for (const board of wrong) expect((await save(board)).refused, JSON.stringify(board)).toBeDefined();
      for (const key of ["two", "three"]) expect(await save({ key })).toMatchObject({ saved: true });
      expect(await save({ key: "four" })).toMatchObject({ refused: "bad_request" });
      const { code } = await make(id("ann"));
      await score("bob", code, 1);
      expect(await save({ key: "levels", creations: false })).toHaveProperty("refused");
      expect(await save({ key: "plain", title: "Plain" })).toHaveProperty("refused");
    }, {}, { teams: { size: 5 } }));

  it("takes a signed score of a game for its own creation only, and a refused line leaves the run code", () =>
    inside("signed", async ({ store, object, make }) => {
      await save(object, { boards: [{ ...LEVELS, key: "arcade", unchecked: true, run_code: true, least_seconds: 5, most: 100, signed: true }] });
      store.change(store.now(), () => addSigningKey(store));
      const [one, two] = [(await make(id("ann"))).code, (await make(id("ann"))).code];
      const wren = (await guest(object)) as { holder: string };
      const { run } = (await object.guestRun(wren.holder, "arcade", LOTS)) as { run: string };
      later(10_000);
      const sign = (creation: string) => createHmac("sha256", store.signingKey(1)).update(signedText("arcade", { score: 9, run, creation })).digest("hex");
      const send = (creation: string, signature: string) => object.guestScores(wren.holder, { key: `g${key++}`, scores: [{ board: "arcade", score: 9, run, creation, signature }] }, LOTS) as Promise<any>;
      expect(await send(two, sign(one))).toMatchObject({ refused: "signature_wrong" });
      expect(await send("AAAAAAAA", sign("AAAAAAAA"))).toMatchObject({ scores: [{ result: "refused", reason: "unknown_creation" }] });
      expect(await send(one, sign(one))).toMatchObject({ scores: [{ result: "counted" }] });
      expect((object.publicTop("arcade", { creation: one }, 10) as any).list).toHaveLength(1);
      same(store);
    }));

  it("has the code in the text that a game signs, and other boards sign as before", () => {
    expect(signedText("levels", { score: 5, run: "r", creation: "ABCD2345" })).toBe("1\nr\nlevels\nABCD2345\n5\n");
    expect(signedText("levels", { score: 5, run: "r" })).toBe("1\nr\nlevels\n5\n");
  });
});

describe("the end of one", () => {
  it("takes 1,200 scores and marks piece by piece, and stands on the deleted list", () =>
    inside("large", async ({ store, object, make, score }) => {
      const { code } = await make(id("ann"));
      await score("first", code, 1);
      const [{ board }] = store.all<{ board: number }>("SELECT id AS board FROM board WHERE key = 'levels'") as [{ board: number }];
      for (let i = 0; i < 1199; i++) await object.record({ player: `p${i}`, key: `large${i}`, at: store.now(), scores: [{ board: "levels", creation: code, score: i }] } as never, LOTS);
      store.all("INSERT INTO creation_mark (player, code, played, liked) SELECT number, ?, 1, 0 FROM player WHERE external_id <> 'ann'", code);
      store.all("UPDATE meta SET creation_marks = (SELECT count(*) FROM creation_mark)");
      const { line } = object.creationToDelete(id("ann"), code) as any;
      expect(line.hash).toBe(store.hash(`creation ${code}`));
      expect(object.creationToDelete(id("first"), code)).toEqual({ line: null });
      expect(await object.removeCreation(id("first"), code)).toEqual({ deleted: false });
      expect(await object.removeCreation(id("ann"), code)).toEqual({ deleted: true });
      expect(await object.removeCreation(id("ann"), code)).toEqual({ deleted: false });
      expect(store.all("SELECT 1 FROM deleted WHERE hash = ?", line.hash)).toHaveLength(1);
      expect(creationsLife.due!(store, Date.now())).toBe(Date.now());
      const before = store.all("SELECT 1 FROM entry WHERE board = ?", board).length;
      creationsLife.work!(store, Date.now(), LOTS);
      expect(before - store.all("SELECT 1 FROM entry WHERE board = ?", board).length).toBe(500);
      sweep(store);
      expect(store.all("SELECT 1 FROM entry WHERE board = ?", board)).toEqual([]);
      expect(store.all("SELECT 1 FROM tally WHERE board = ?", board)).toEqual([]);
      expect(store.all("SELECT 1 FROM creation_mark")).toEqual([]);
      same(store);
    }));

  it("has a copy for its maker with all that is kept, and is left for the page of an app for children", () =>
    inside("copy", async ({ store, object, make }) => {
      const { code } = await make(id("ann"));
      store.all("UPDATE creation SET look = 'refuse', plays = 4, reports = 1");
      expect((copyOf(store, "ann") as any).creations[0]).toMatchObject({ code, look: "refuse", plays: 4, likes: 0, reports: 1 });
      await decide(object, code, { decision: "take_down", reason: "other" });
      expect((copyOf(store, "ann") as any).creations[0]).toMatchObject({ ends_at: new Date(NOW + 90 * DAY).toISOString() });
      await save(object, { creations: null });
      expect(object.leftOfChildren()).toEqual({ messages: 0, saves: 0, proofs: 0, creations: { count: 1, ends_at: new Date(Date.parse("2042-03-05T00:00:00Z") + 30 * DAY).toISOString() } });
      await object.removeCreation(id("ann"), code);
      expect(object.leftOfChildren()).toEqual({ messages: 0, saves: 0, proofs: 0 });
    }));

  it("goes with the player, whose likes no longer count", () =>
    inside("erased", async ({ store, object, make }) => {
      const [one, two] = [(await make(id("ann"))).code, (await make(id("bob"))).code];
      await object.likeCreation(id("ann"), two, true, LOTS);
      await object.likeCreation(id("bob"), one, true, LOTS);
      const said = copyOf(store, "ann") as any;
      expect([said.creations[0].content, said.creation_marks]).toEqual(["walls", [{ code: two, played: false, liked: true }]]);
      await object.erase("ann", store.now(), LOTS);
      expect(full(object, two)).toMatchObject({ likes: 0 });
      expect(object.creationsOf(id("bob"), "marks")).toEqual({ marks: [{ code: one, played: false, liked: true }] });
      sweep(store);
      expect(object.creationsOf(id("bob"), "marks")).toEqual({ marks: [] });
      same(store);
    }));

  it("moves to the account in a merge, where nobody counts twice", () =>
    inside("merge", async ({ store, object, make }) => {
      const wren = await guest(object);
      const guestId = (wren as { holder: string }).holder;
      const mine = (await make(wren)).code;
      const theirs = (await make(id("zed"))).code;
      await people(object, "ann");
      for (const who of [wren, id("ann")]) await object.likeCreation(who, theirs, true, LOTS);
      await object.likeCreation(id("ann"), mine, true, LOTS);
      expect(await object.merge("ann", { guest: guestId, add: false } as never, "merge", LOTS)).not.toHaveProperty("refused");
      expect(full(object, theirs).likes).toBe(1);
      expect(full(object, mine)).toMatchObject({ player: "ann", likes: 0 });
      expect(store.all("SELECT guest FROM creation WHERE code = ?", mine)).toEqual([{ guest: 0 }]);
      same(store);
    }));

  it("needs a sign of life of the maker: to build is one", () =>
    inside("quiet", async ({ store, make }) => {
      await make(id("ann"));
      later(20 * DAY);
      clean(store, store.now());
      expect(store.all("SELECT 1 FROM creation")).toHaveLength(1);
      later(20 * DAY);
      for (let i = 0; i < 5; i++) clean(store, store.now());
      expect([store.all("SELECT 1 FROM player"), store.all("SELECT 1 FROM creation")]).toEqual([[], []]);
      sweep(store);
      same(store);
    }, {}, { quiet_days: 30 }));
});

describe("a copy of the app", () => {
  it("has lines that bring everything back, and the same piece twice changes nothing", async () => {
    let lines: object[] = [];
    let first: unknown;
    const tables = (store: Store) => ({
      made: store.all("SELECT code, title, tags_json, version, state, hidden, listed, guest, plays, likes, reports, reasons_json, kept, reason, note, ends, bytes, content FROM creation ORDER BY code"),
      marks: store.all("SELECT external_id, code, played, liked, reason, reported, counted FROM creation_mark JOIN player ON number = player ORDER BY 1, 2"),
      ...counts(store),
    });
    await inside("copied", async ({ store, object, make }) => {
      await people(object, "bob");
      const one = (await make(id("ann"), { tags: ["hard"] })).code;
      const two = (await make(id("ann"), { title: "Second" })).code;
      for (const player of ["bob"]) (await object.playCreation(id(player), one, LOTS), await object.likeCreation(id(player), one, true, LOTS), await object.reportCreation(id(player), one, "hate", LOTS));
      await decide(object, two, { decision: "take_down", reason: "other" });
      for (let after: string | null = null, i = 0; i === 0 || after; i++) {
        const said: { lines: object[]; next: string | null } = creationsLife.appLines!(store, after, false);
        lines.push(...said.lines);
        after = said.next;
      }
      for (const { number } of store.all<{ number: number }>("SELECT number FROM player")) lines.push(...creationsLife.playerLines!(store, number, false));
      expect(JSON.stringify(lines[0])).toMatch(/^\{"creation":\{"code":"[A-Z0-9]{8}"/);
      first = tables(store);
    });
    await inside("restored", async ({ store, object }) => {
      await people(object, "ann", "bob");
      const load = () => store.change(store.now(), () => {
        for (const line of lines) expect(creationsLife.restore!(store, JSON.parse(JSON.stringify(line)), store.now())).toBe(true);
        creationsLife.sweep!(store, store.now());
      });
      load();
      expect(tables(store)).toEqual(first);
      load();
      expect(tables(store)).toEqual(first);
      // One that was deleted since stays away, and its marks go.
      const [code] = codes(list(object));
      await object.removeCreation(id("ann"), code!);
      load();
      expect(codes(list(object))).toEqual([]);
      sweep(store);
      expect(store.all("SELECT 1 FROM creation_mark")).toEqual([]);
      same(store);
    });
  });
});

it("names the day by the app's clock in what it says, and counts the day by ours", () =>
  inside("clock", async ({ store, object, make }) => {
    store.offset = 40 * DAY;
    const mine = await make(id("ann"));
    expect(mine.made_at).toBe(new Date(NOW + 40 * DAY).toISOString());
    expect(store.all("SELECT creation_day AS day FROM player")).toEqual([{ day: dateOf(NOW) }]);
    for (let i = 1; i < CREATIONS.day; i++) await make(id("ann"));
    store.offset = 80 * DAY; // To move the clock opens no more.
    expect(await make(id("ann"))).toMatchObject({ refused: "creation_too_often" });
    expect(openCreation(store, mine.code)).toMatchObject({ version: 1 });
    expect(object.creationCounts().shown).toBe(20);
  }));
