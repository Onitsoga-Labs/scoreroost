import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TURN_TEXTS } from "../site/rooms";
import { type AppObject, appObject } from "../worker/app-object";
import { counterValue } from "../worker/app-object/counter";
import { type Tell, inboxLife, later, readInbox, tell, tellSoon, untell } from "../worker/app-object/inbox";
import { newsLife } from "../worker/app-object/news";
import { setHidden } from "../worker/app-object/hidden";
import { mergePlayers } from "../worker/app-object/merge";
import { PART_SHARES, USUAL_MESSAGES, startGuest } from "../worker/app-object/made";
import { boardFor } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { countEvent, enter } from "../worker/app-object/score";
import { picturesSaved, rulesOf } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { runDue } from "../worker/app-object/timer";
import type { InboxMessage, InboxNews } from "../worker/contract";
import { namesInTexts } from "../worker/messages";
import { restoreRules } from "../worker/restore-rules";
import { feedbackAnswer, messageSend, newsInput, setup } from "../worker/schemas";
import { room } from "./room";

/* The inbox, news for everybody, the texts that the app sends by itself, and gifts. All people and ids are made up. */

const NOW = Date.parse("2038-01-06T12:00:00Z"); // A Wednesday, far ahead. The clock stands still, so no alarm runs in between.
const HOUR = 3_600_000;
const LOTS = room(1e9);
const iso = (ms: number) => new Date(ms).toISOString();
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const open = (name: string) => appObject(env, { id: `messages ${name}`, jurisdiction: "eu" });
type Inside = { store: Store; app: AppObject; save: (more: object) => Promise<any>; score: (player: string, points: number, more?: object) => any; inbox: (player: string, language?: string | null, now?: number) => { unread: number; messages: InboxMessage[]; news: InboxNews[] }; send: (more: object, key?: string) => Promise<any>; news: (more: object, how?: object) => Promise<any> };
let key = 0;
const inside = <T>(name: string, run: (at: Inside) => T, messages: object | null = {}) =>
  runInDurableObject(open(name), async (app) => {
    const { store } = app;
    const save = (more: object) => app.saveSetup(setup.parse(more) as never, LOTS);
    const said = await save({
      boards: [{ key: "b", title: "Sprint", mode: "best", period: "week" }, { key: "cup", title: "Cup", mode: "best", period: "once", starts: iso(NOW + 3 * DAY), ends: iso(NOW + 9 * DAY) }],
      currencies: [{ key: "coins", title: "Coins", levels: { steps: [10] } }, { key: "gems", title: "Gems" }],
      goals: [{ key: "ten", title: "Ten taps", steps: [{ on: "tap", count: 10 }] }],
      counters: [{ key: "energy", title: "Energy", start: 5, least: 0, most: 5, refill: { amount: 1, every_seconds: 600 } }],
      friends: "open",
      ...(messages && { messages }),
    });
    expect(said).toMatchObject({ saved: true });
    return run({
      store, app, save,
      score: (player, points, more = {}) => countEvent(store, { player, key: `${key++}`, at: store.now(), scores: [{ board: "b", score: points }], ...more } as never, LOTS, store.now()),
      inbox: (id, language = null, now = store.now()) => readInbox(store, { id }, language, now) as never,
      // Two lines of one millisecond get numbers one after another, so the second shows a moment later. The clock goes on by one.
      send: async (more, own = `${key++}`) => {
        const said = await app.sendMessages(messageSend.parse({ players: ["ann"], ...more }), own, LOTS);
        vi.setSystemTime(Date.now() + 1);
        return said;
      },
      news: (more, how = {}) => app.saveNews(newsInput.parse({ message: HELLO, ends: iso(NOW + 5 * DAY), ...more }), how, LOTS),
    });
  });
const HELLO = { title: "Hello", text: "Welcome back." };
const gift = (amount = 5, currency = "coins") => ({ ...HELLO, gift: [{ currency, amount }] });
const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;
const balance = (store: Store, id: string, currency = "coins") => store.all<{ n: number }>("SELECT amount AS n FROM balance WHERE player = ? AND rule = (SELECT id FROM rule WHERE kind = 'currency' AND key = ?)", numberOf(store, id), currency)[0]?.n ?? 0;
const line = (store: Store, more: Partial<Tell> = {}): Tell => ({ player: numberOf(store, "ann"), kind: "goal.done", of: "ten", key: "goal ten", data: { goal: "ten" }, ends: Infinity, loud: true, ...more });
const text = (on: string, more = {}) => ({ key: on.replace(".", "_"), on, title: "About {title}", text: "Read this.", ...more });
const befriend = (store: Store, ...pairs: [string, string][]) => store.change(NOW, () => pairs.forEach(([a, b]) => [[a, b], [b, a]].forEach(([one, other]) => store.all("INSERT INTO bond (player, other, kind) VALUES (?, ?, 'friend')", numberOf(store, one!), numberOf(store, other!)))));
const work = (store: Store) => { let did = 0; while (inboxLife.due!(store, Date.now()) !== null) { const more = inboxLife.work!(store, Date.now(), LOTS) as number; if (!more) break; did += more; } return did; };

describe("a message", () => {
  it("is one line in the inbox, and the server's key counts once", () =>
    inside("direct", async ({ store, app, score, inbox, send }) => {
      score("ann", 1);
      const sent = { message: { title: { en: "Hi", de: "Hallo" }, text: { en: "Good day", de: "Guten Tag" }, data: { open: "shop" }, icon: "flame" }, players: ["ann", "nobody"] };
      expect(await send(sent, "one")).toMatchObject({ sent: 1, ringing: 0, unknown: ["nobody"], full: [], restricted: [], off: [] });
      expect(await send(sent, "one")).toMatchObject({ duplicate: true });
      expect(store.all("SELECT count(*) AS n FROM player")).toEqual([{ n: 1 }]);
      const { unread, messages } = inbox("ann");
      expect([unread, messages.length]).toEqual([1, 1]);
      expect(messages[0]).toMatchObject({ id: NOW, kind: "direct", title: "Hi", text: "Good day", data: { open: "shop" }, icon: expect.stringMatching(/\/icons\/flame\.svg$/), gift: null, taken: false, read: false, about: null, ends: iso(NOW + 30 * DAY) });
      const usage = store.all<{ messages: number }>("SELECT sum(messages) AS messages FROM usage_day")[0]!.messages;
      expect(usage).toBeGreaterThan(0);
      // Read, and then nothing more to write.
      expect(await app.readUpTo({ id: "ann" }, undefined, LOTS)).toMatchObject({ unread: 0 });
      const all = () => store.all("SELECT * FROM told, usage_day");
      const before = all();
      expect(await app.readUpTo({ id: "ann" }, undefined, LOTS)).toMatchObject({ unread: 0 });
      expect(all()).toEqual(before);
      expect(inbox("ann").messages[0]!.read).toBe(true);
      expect(await app.removeMessage({ id: "ann" }, NOW)).toEqual({ removed: true });
      expect(await app.removeMessage({ id: "ann" }, NOW)).toEqual({ removed: false });
      expect(await app.readInbox({ id: "nobody" }, null)).toMatchObject({ refused: "no_player" });
      expect(await app.readInbox({ holder: "gst_nobody" }, null)).toMatchObject({ refused: "bad_player_secret" });
    }));

  it("is shown in the player's language, or the first of the app", () =>
    inside("languages", async ({ save, score, inbox, send }) => {
      score("ann", 1);
      await save({ languages: ["de", "en", "pt-br"] });
      await send({ message: { title: { en: "Hi", de: "Hallo", "pt-br": "Oi" }, text: { en: "Hi", de: "Hallo", "pt-br": "Oi" } } });
      expect(["de-AT", "pt-BR", "en", "fr", null].map((language) => inbox("ann", language).messages[0]!.title)).toEqual(["Hallo", "Oi", "Hi", "Hallo", "Hallo"]);
    }));

  it("takes the place of the one with its key", () =>
    inside("key", async ({ score, inbox, send }) => {
      score("ann", 1);
      for (const title of ["one", "two"]) await send({ key: "news", message: { title, text: "x" } });
      await send({ message: { title: "three", text: "x" } });
      expect(inbox("ann").messages.map(({ title }) => title)).toEqual(["three", "two"]);
    }));

  it("is refused for what is not there, and for an end that is too far", () =>
    inside("refused", async ({ score, send }) => {
      score("ann", 1);
      expect(await send({ message: gift(5, "gold") })).toMatchObject({ refused: "unknown_currency" });
      expect(await send({ message: { ...HELLO, gift: [{ item: "hat", amount: 1 }] } })).toMatchObject({ refused: "unknown_item" });
      expect(await send({ message: { ...HELLO, picture: "u:AAAAAAAAAAAAAAAA" } }).catch(() => ({ refused: "unknown_picture" }))).toMatchObject({ refused: "unknown_picture" });
      expect(await send({ template: "x" })).toMatchObject({ refused: "unknown_name", name: "x" });
      for (const ends of [NOW - 1, NOW + 91 * DAY]) expect(await send({ message: HELLO, ends: iso(ends) })).toMatchObject({ refused: "bad_request" });
    }));

  it("has no contact, at most 8 KB, and a message or a template", () => {
    const no = (sent: object) => expect(messageSend.safeParse({ players: ["a"], ...sent }).success, JSON.stringify(sent).slice(0, 80)).toBe(false);
    no({});
    no({ message: HELLO, template: "x" });
    no({ message: { ...HELLO, text: "Write to ann@example.test" } });
    no({ message: { ...HELLO, text: { en: "ok", de: "von 192.0.2.7" } } });
    no({ message: { ...HELLO, gift: [{ goal: "ten" }] } });
    no({ message: HELLO, players: Array.from({ length: 101 }, (_, i) => `p${i}`) });
    no({ message: HELLO, players: ["a", "a"] });
    no({ template: "x", values: { a: "ann@example.test" } });
    no({ message: HELLO, data: { code: "BCDFG" } });
    for (const code of ["ann@example.test", "192.0.2.7", "fe80::1", "x".repeat(1024), `sr_sk_${"x".repeat(32)}`]) no({ template: "x", data: { deep: { code } } });
    expect(messageSend.safeParse({ players: ["a"], template: "x", data: { code: "BCDFG", at: "2038-01-06T12:00:00Z", n: [1, { a: 2 }] } }).success).toBe(true);
    expect(newsInput.safeParse({ message: gift(), segment: "new", ends: iso(NOW) }).success).toBe(false);
  });

  it("fills an inbox to 100 lines: old ones go, gifts that nobody took stay", () =>
    inside("full", ({ store, score, inbox, send }) => {
      score("ann", 1);
      score("bob", 1);
      return (async () => {
        await send({ message: gift(), players: ["ann"] });
        for (let i = 0; i < 101; i++) await send({ message: { title: `${i}`, text: "x" } });
        const { messages } = inbox("ann");
        expect([messages.length, messages[0]!.title, messages.at(-1)!.title, messages.at(-2)!.title]).toEqual([100, "100", "Hello", "2"]);
        for (let i = 0; i < 100; i++) await send({ message: gift(), players: ["bob"], key: `${i}` });
        expect(await send({ message: HELLO, players: ["bob"] })).toMatchObject({ sent: 0, full: ["bob"] });
        expect(await send({ message: gift(7), players: ["bob"], key: "4" })).toMatchObject({ sent: 1, full: [] }); // In the place of an older one.
        expect(store.all("SELECT count(*) AS n FROM inbox WHERE player = ?", numberOf(store, "bob"))).toEqual([{ n: 100 }]);
      })();
    }));

  it("goes by the clock of a test app", () =>
    inside("clock", async ({ store, score, inbox, send, news }) => {
      score("ann", 1);
      await send({ message: HELLO, ends: iso(NOW + DAY) });
      await news({ starts: iso(NOW + 2 * DAY) });
      store.change(NOW, () => { store.all("UPDATE meta SET clock = ?", 2 * DAY + HOUR); store.offset = 2 * DAY + HOUR; });
      expect(inbox("ann")).toMatchObject({ messages: [], news: [{ title: "Hello" }] });
      await send({ message: HELLO });
      expect(inbox("ann").messages).toMatchObject([{ id: expect.any(Number), ends: iso(Date.now() - 1 + 32 * DAY + HOUR) }]);
    }));

  it("goes by its end, first for the player and then from the table", () =>
    inside("ends", async ({ store, score, inbox, send }) => {
      score("ann", 1);
      await send({ message: HELLO, ends: iso(NOW + HOUR) });
      expect(inbox("ann", null, NOW + HOUR - 1).messages).toHaveLength(1);
      expect(inbox("ann", null, NOW + HOUR).messages).toHaveLength(0);
      for (let i = 0; i < 20 && store.all("SELECT 1 FROM inbox").length; i++) store.change(NOW, () => inboxLife.clean!(store, NOW + (8 + i) * DAY));
      expect(store.all("SELECT 1 FROM inbox")).toEqual([]);
    }));

  it("reaches nobody whom the developer only keeps, and nobody while messages are off", () =>
    inside("restricted", async ({ store, app, save, score, inbox, send }) => {
      score("ann", 1);
      await send({ message: gift() });
      await app.restrict("ann", true, LOTS);
      expect(await send({ message: HELLO })).toMatchObject({ sent: 0, restricted: ["ann"] });
      expect(await app.takeGift({ id: "ann" }, NOW, LOTS)).toMatchObject({ refused: "player_restricted" });
      await app.restrict("ann", false, LOTS);
      await save({ messages: null });
      expect(await send({ message: HELLO })).toMatchObject({ refused: "part_off" });
      expect(await app.takeGift({ id: "ann" }, NOW, LOTS)).toMatchObject({ refused: "part_off" });
      expect(inbox("ann").messages).toHaveLength(1); // What is left can be read and deleted.
      expect(await app.removeMessage({ id: "ann" }, NOW)).toEqual({ removed: true });
      expect(store.all("SELECT 1 FROM inbox")).toEqual([]);
    }));
});

describe("a gift", () => {
  it("is taken once, with a line in the history and one webhook", () =>
    inside("gift", async ({ store, app, score, inbox, send }) => {
      score("ann", 1);
      await app.saveWebhook({ url: "https://game.example/hook", events: ["message.gift_taken"], off: false }, LOTS);
      await send({ message: gift() });
      const both = await Promise.all([app.takeGift({ id: "ann" }, NOW, LOTS), app.takeGift({ id: "ann" }, NOW, LOTS)]);
      expect(both).toMatchObject([{ gift: [{ currency: "coins", amount: 5 }], again: false }, { again: true }]);
      expect(balance(store, "ann")).toBe(5);
      expect(store.all("SELECT why FROM ledger")).toEqual([{ why: `message:${NOW}` }]);
      expect(store.all<{ data_json: string }>("SELECT * FROM outbox WHERE kind = 'message.gift_taken'")).toHaveLength(1);
      expect(inbox("ann").messages[0]).toMatchObject({ taken: true });
      await send({ message: HELLO, key: "x" });
      expect(await app.takeGift({ id: "ann" }, NOW + 1, LOTS)).toMatchObject({ refused: "no_gift" });
      expect(await app.takeGift({ id: "ann" }, 7, LOTS)).toMatchObject({ refused: "unknown_message" });
    }));

  it("comes from a merge as it was: taken once, whoever had it", () =>
    inside("merge", async ({ store, app, score, inbox, send }) => {
      score("ann", 1);
      const guest = await guestIn(store, app);
      await send({ message: gift(), players: [guest] });
      vi.setSystemTime(NOW); // The same number for both.
      await send({ message: gift(3), players: ["ann"] });
      await app.takeGift({ id: guest }, NOW, LOTS);
      const said = mergePlayers(store, "ann", { guest, add: true }, "m", LOTS, NOW) as any;
      expect(said.refused).toBeUndefined();
      const { messages } = inbox("ann");
      expect(messages.map(({ gift, taken }) => [gift![0]!.amount, taken]).sort()).toEqual([[3, false], [5, true]]);
      store.change(NOW, () => inboxLife.sweep!(store, NOW)); // As after a restore: what was paid stays taken.
      for (const { id } of messages) await app.takeGift({ id: "ann" }, id, LOTS);
      expect(balance(store, "ann")).toBe(8);
    }));
});

/** A guest that the game made. */
async function guestIn(store: Store, app: AppObject) {
  await app.saveBoards(setup.shape.boards.parse([{ key: "arcade", title: "Arcade", mode: "best", unchecked: true, most: 100 }]) as never, false, LOTS);
  const said = startGuest(store, LOTS, store.now()) as { player: string };
  return said.player;
}

describe("what is easy to get wrong", () => {
  it("says at a second try what came at the first, also for news and without a history", () =>
    inside("again", async ({ store, app, save, score, send, news }) => {
      await save({ currencies: [{ key: "coins", title: "Coins", most: 100 }] });
      score("ann", 1);
      await app.points("ann", { currency: "coins", amount: 99 } as never, "p", LOTS);
      await send({ message: gift(50) });
      const take = () => app.takeGift({ id: "ann" }, NOW, LOTS);
      expect([await take(), await take()]).toMatchObject([{ gift: [{ currency: "coins", amount: 1 }], again: false }, { gift: [{ currency: "coins", amount: 1 }], again: true }]);
      await app.points("ann", { currency: "coins", amount: -3 } as never, "q", LOTS);
      const { id } = await news({ message: gift(50) });
      const both = [await app.takeNews({ id: "ann" }, id, LOTS), await app.takeNews({ id: "ann" }, id, LOTS)];
      expect(both).toMatchObject([{ gift: [{ amount: 3 }], again: false }, { gift: [{ amount: 3 }], again: true }]);
      expect(store.all("SELECT source, given FROM flow WHERE source IN ('message', 'news') ORDER BY source")).toEqual([{ source: "message", given: 1 }, { source: "news", given: 3 }]);
      store.change(NOW, () => store.all("DELETE FROM ledger"));
      expect(await take()).toMatchObject({ gift: [{ amount: 50 }], again: true });
    }));

  it("keeps a message new that comes in the millisecond of a read", () =>
    inside("same moment", async ({ app, score, inbox, send, news }) => {
      score("ann", 1);
      await send({ message: HELLO });
      vi.setSystemTime(NOW + HOUR);
      expect(await app.readUpTo({ id: "ann" }, undefined, LOTS)).toEqual({ unread: 0 });
      await send({ message: gift() });
      expect(inbox("ann")).toMatchObject({ unread: 1, messages: [{ id: NOW + HOUR, read: false }, { read: true }] });
      // The start of news is a moment as the id of a message is.
      vi.setSystemTime(NOW + 2 * HOUR);
      await news({});
      const [{ starts }] = inbox("ann").news as [InboxNews];
      expect(await app.readUpTo({ id: "ann" }, NOW + HOUR, LOTS)).toEqual({ unread: 1 });
      expect(await app.readUpTo({ id: "ann" }, Date.parse(starts), LOTS)).toEqual({ unread: 0 });
    }));

  it("keeps a guest who has a gift that nobody took, and not one with a text only", () =>
    inside("empty guests", async ({ store, app, send, inbox }) => {
      const [rich, poor] = [await guestIn(store, app), await guestIn(store, app)];
      await send({ message: gift(), players: [rich] });
      await send({ message: HELLO, players: [poor] });
      for (let i = 0; i < 50 && clean(store, NOW + 5 * DAY); i++);
      expect(store.all("SELECT external_id AS id FROM player")).toEqual([{ id: rich }]);
      expect(inbox(rich).messages).toHaveLength(1);
    }));

  it("lets go of the gifts of the side that a merge with \"keep\" gives up", () =>
    inside("keep", async ({ store, app, score, inbox, send }) => {
      for (const [keep, left] of [["player", ["Hello", 3]], ["guest", ["Hello", 5]]] as const) {
        score(keep, 1);
        const guest = await guestIn(store, app);
        await send({ message: gift(5), players: [guest] });
        await send({ message: HELLO, players: [guest] });
        await send({ message: gift(3), players: [keep] });
        expect(mergePlayers(store, keep, { guest, add: false, keep }, `m ${keep}`, LOTS, Date.now())).not.toHaveProperty("refused");
        const { messages } = inbox(keep, null, Date.now() + 1000);
        expect(messages).toHaveLength(2);
        expect(messages.flatMap(({ gift }) => gift ?? [])).toMatchObject([{ amount: left[1] }]);
      }
    }));

  it("does not count news of the app as the developer's, and gives it an end of its own", () =>
    inside("own places", async ({ store, news }) => {
      const own = (n: number) => store.change(NOW, () => { for (let i = 0; i < n; i++) store.all("INSERT INTO news (state, template, texts_json, starts, ends, created) VALUES ('live', 'x', '{}', ?1, ?2, ?1)", NOW, NOW + 4 * DAY); });
      own(49);
      for (let i = 0; i < 50; i++) expect(await news({}, { draft: true })).toHaveProperty("id");
      expect(await news({})).toMatchObject({ refused: "too_many_news" });
      const made = () => store.all<{ n: number }>("SELECT count(*) AS n FROM news WHERE template IS NOT NULL")[0]!.n;
      for (const n of [50, 50]) {
        store.change(NOW, () => tellSoon(store, "board.starts cup", NOW + 2 * DAY, NOW + 2 * DAY));
        expect(made()).toBe(n);
      }
    }, { templates: [text("board.starts")] }));

  it("lets a draft whose end is over get a new one", () =>
    inside("late draft", async ({ store, app, score, inbox, news }) => {
      score("ann", 1);
      const { id } = await news({ message: { ...HELLO, picture: null } }, { draft: true });
      const { id: live } = await news({});
      vi.setSystemTime(NOW + 6 * DAY);
      const more = { ends: iso(NOW + 9 * DAY) };
      expect(await news({}, { id })).toMatchObject({ refused: "bad_request" });
      expect(await news(more, { id, draft: true })).toEqual({ id });
      expect(await news(more, { id })).toEqual({ id });
      expect(inbox("ann").news).toMatchObject([{ id, starts: iso(NOW + 6 * DAY) }]);
      expect(await news(more, { id: live })).toMatchObject({ refused: "unknown_news" });
      // It still has its place, so its picture is still in use.
      store.change(NOW, () => store.all("UPDATE news SET state = 'draft', ends = ?, texts_json = json_set(texts_json, '$.picture', 'picture:AAAAAAAAAAAAAAAA') WHERE id = ?", NOW, id));
      expect(picturesSaved(store)).toEqual(["banner AAAAAAAAAAAAAAAA"]);
      expect(app.listNews().news.find((one) => one.id === id)).toMatchObject({ state: "draft" });
    }));
});

describe("news", () => {
  it("reaches everybody without a row for each, and ends", () =>
    inside("news", async ({ store, app, score, inbox, news }) => {
      score("ann", 1);
      const { id } = await news({ starts: iso(NOW + HOUR) });
      expect([inbox("ann").news, app.publicNews(null).news]).toEqual([[], []]);
      vi.setSystemTime(NOW + 2 * HOUR);
      expect(inbox("ann")).toMatchObject({ unread: 1, news: [{ id, title: "Hello", taken: false, read: false, starts: iso(NOW + HOUR) }] });
      expect(app.publicNews(null).news[0]).not.toHaveProperty("taken");
      expect(await app.readUpTo({ id: "ann" }, undefined, LOTS)).toMatchObject({ unread: 0 });
      expect(store.all("SELECT 1 FROM inbox")).toEqual([]);
      expect(await app.endNews(id)).toEqual({ removed: true });
      expect(await app.endNews(id)).toEqual({ removed: false });
      expect(inbox("ann").news).toEqual([]);
      expect(app.listNews().news).toMatchObject([{ id, state: "ended", message: { title: "Hello" } }]);
      expect(await news({}, { id })).toMatchObject({ refused: "unknown_news" });
      store.change(NOW, () => newsLife.clean(store, NOW + 400 * DAY, 100));
      expect(app.listNews().news).toEqual([]);
    }));

  it("can be a draft first, keeps its start, and is made once for one key", () =>
    inside("draft", async ({ store, app, score, inbox, news }) => {
      score("ann", 1);
      const { id } = await news({}, { draft: true, key: "k" });
      expect(await news({}, { draft: true, key: "k" })).toMatchObject({ duplicate: true });
      expect(inbox("ann").news).toEqual([]);
      await news({}, { id });
      expect(inbox("ann").news).toMatchObject([{ id }]);
      vi.setSystemTime(NOW + HOUR);
      await news({ message: { title: "New", text: "x" }, starts: iso(NOW + DAY) }, { id });
      expect(inbox("ann").news).toMatchObject([{ id, title: "New", starts: iso(NOW) }]);
      const { id: other } = await news({}, { draft: true });
      expect(await app.endNews(other)).toEqual({ removed: true });
      expect(app.listNews().news).toHaveLength(1);
      expect(await news({ ends: iso(NOW) })).toMatchObject({ refused: "bad_request" });
      expect(await news({ ends: iso(NOW + 100 * DAY) })).toMatchObject({ refused: "bad_request" });
      for (let i = 1; i < 50; i++) await news({}, { draft: true });
      expect(await news({})).toMatchObject({ refused: "too_many_news" });
      expect(store.all("SELECT count(*) AS n FROM news")).toEqual([{ n: 50 }]);
    }));

  it("for a segment is seen by who is in it now, and by no page", () =>
    inside("segment", async ({ store, app, save, score, inbox, news }) => {
      await save({ segments: [{ key: "rich", title: "Rich", when: ["balance.coins", ">", 9] }] });
      for (const id of ["ann", "bob"]) score(id, 1);
      expect(await news({ segment: "gone" })).toMatchObject({ refused: "unknown_name", name: "segment.gone" });
      await news({ segment: "rich" });
      await app.points("ann", { currency: "coins", amount: 10 } as never, "p", LOTS);
      expect([inbox("ann").news.length, inbox("bob").news.length, app.publicNews(null).news.length]).toEqual([1, 0, 0]);
      await app.chooseSegments("ann", false, LOTS);
      expect(inbox("ann").news).toEqual([]);
      expect(store.all("SELECT 1 FROM news_taken")).toEqual([]);
    }));

  it("gives once to each, and a new guest gets nothing by the game itself", () =>
    inside("news gift", async ({ store, app, score, news }) => {
      score("ann", 1);
      const old = await guestIn(store, app);
      vi.setSystemTime(NOW + HOUR);
      const { id } = await news({ message: gift(), from: "everyone" });
      const { id: strict } = await news({ message: gift() });
      expect(await app.takeNews({ id: "ann" }, id, LOTS)).toMatchObject({ again: false });
      expect(await app.takeNews({ id: "ann" }, id, LOTS)).toMatchObject({ again: true });
      expect(balance(store, "ann")).toBe(5);
      expect(await app.takeNews({ holder: old }, id, LOTS)).toMatchObject({ gift: [{ amount: 5 }], again: false });
      expect(await app.takeNews({ holder: old }, strict, LOTS)).toMatchObject({ refused: "sign_in_first" });
      const { player: fresh } = startGuest(store, LOTS, Date.now()) as { player: string };
      expect(await app.takeNews({ holder: fresh }, id, LOTS)).toMatchObject({ refused: "gift_too_new" });
      expect(await app.takeNews({ id: fresh }, id, LOTS)).toMatchObject({ again: false }); // The server can.
      expect(app.listNews().news.find((one) => one.id === id)).toMatchObject({ taken: 3 });
      expect(await app.takeNews({ id: "ann" }, 99, LOTS)).toMatchObject({ refused: "unknown_news" });
    }));
});

describe("a text that the app sends", () => {
  const all = { messages: { templates: [text("goal.done", { of: "ten", key: "own", title: "You did it" }), text("goal.done", { key: "any" }), text("level.up", { text: "Level {level}" }), text("counter.full"), text("friend.passed", { text: "{friend} is at {place}" }), text("period.closed", { text: "Place {place}", top: 2 }), text("rule"), text("server", { title: "Hi", text: "Hello {name}" }), text("friend.asked", { title: "Hi", text: "{friend} asks" })] } };

  it("comes when something happens, with the first text that fits", () =>
    inside("events", ({ score, inbox }) => {
      score("ann", 1, { actions: [{ name: "tap", amount: 10 }] });
      expect(inbox("ann").messages).toMatchObject([{ kind: "goal.done", title: "You did it", data: { goal: "ten" } }]);
    }, all.messages));

  it("comes from the server with values, and all of them", () =>
    inside("values", async ({ score, inbox, send }) => {
      score("ann", 1);
      expect(await send({ template: "server" })).toMatchObject({ refused: "unknown_name", name: "name" });
      await send({ template: "server", values: { name: "{title}" } });
      expect(inbox("ann").messages).toMatchObject([{ kind: "server", text: "Hello {title}" }]); // A value is never read as a name again.
    }, all.messages));

  it("takes data with it, over that of the text, also to who is in the game", () =>
    inside("data", async ({ save, store, score, inbox, send }) => {
      score("ann", 1);
      await save({ messages: { templates: [text("server", { key: "dare", data: { page: "room", code: "none" } })] } });
      const heard = vi.spyOn(store, "note").mockImplementation(() => {});
      vi.spyOn(store, "isHere").mockReturnValue(true);
      expect(await send({ template: "dare", values: { title: "x" }, data: { code: "BCDFG" } }, "dare 1")).toMatchObject({ sent: 1 });
      expect(await send({ template: "dare", values: { title: "x" }, data: { code: "OTHER" } }, "dare 1")).toMatchObject({ duplicate: true });
      await send({ template: "dare", values: { title: "x" } });
      expect(inbox("ann").messages.map(({ data }) => data)).toEqual([{ page: "room", code: "none" }, { page: "room", code: "BCDFG" }]);
      expect(heard.mock.calls[0]).toEqual([expect.any(String), expect.objectContaining({ data: { page: "room", code: "BCDFG" } })]);
    }, { templates: [] }));

  it("comes from a rule, which must name one for rules", () =>
    inside("rule", async ({ save, score, inbox }) => {
      const rule = (message: string) => ({ rules: [{ key: "r", title: "Bonus", on: "tap", do: [{ message }] }] });
      expect(await save(rule("own"))).toMatchObject({ refused: "unknown_name", name: "template.own" });
      expect(await save(rule("rule"))).toMatchObject({ saved: true });
      score("ann", 1, { actions: [{ name: "tap" }] });
      expect(inbox("ann").messages).toMatchObject([{ kind: "rule", title: "About Bonus", data: { rule: "r" } }]);
    }, all.messages));

  it("shows nothing before its time, and one line for a key", () =>
    inside("later", ({ store, score, inbox }) => {
      score("ann", 1);
      const own = (at: number) => inbox("ann", null, at).messages.map(({ id }) => id);
      store.change(NOW, () => tell(store, line(store), NOW));
      store.change(NOW, () => later(store, line(store), NOW + HOUR, NOW));
      expect([own(NOW), own(NOW + HOUR)]).toEqual([[NOW], [NOW + HOUR]]);
      store.change(NOW, () => later(store, line(store), NOW + 2 * HOUR, NOW)); // In the place of the one that nobody saw.
      expect(store.all("SELECT id FROM inbox")).toEqual([{ id: NOW }, { id: NOW + 2 * HOUR }]);
      store.change(NOW, () => untell(store, numberOf(store, "ann"), "goal ten"));
      expect(store.all("SELECT id FROM inbox")).toEqual([]);
      store.change(NOW, () => tell(store, line(store, { ends: NOW }), NOW));
      expect(store.all("SELECT id FROM inbox")).toEqual([]);
    }, all.messages));

  it("keeps no line that a newer one hides, so that those push nothing out", () =>
    inside("covered", ({ store, score, inbox }) => {
      score("ann", 1);
      store.change(NOW, () => tell(store, line(store, { key: "first" }), NOW));
      const of = () => store.all<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE key = 'goal ten'")[0]!.n;
      for (let i = 0; i < 100; i++) {
        const now = NOW + i * 6 * HOUR;
        vi.setSystemTime(now);
        // What a player sees stays until the next one shows.
        const seen = inbox("ann", null, now).messages.length;
        store.change(now, () => later(store, line(store), now + 6 * HOUR, now));
        expect([inbox("ann", null, now).messages.length, of()]).toEqual([seen, Math.min(2, i + 1)]);
      }
      expect(store.all("SELECT id FROM inbox WHERE key = 'first'")).toEqual([{ id: NOW }]);
    }, all.messages));

  it("reaches nobody who is restricted or gone, or who turned it off", () =>
    inside("no", async ({ store, app, score, inbox }) => {
      for (const id of ["ann", "bob"]) score(id, 1);
      const [ann, bob] = [numberOf(store, "ann"), numberOf(store, "bob")];
      store.change(NOW, () => store.all("INSERT INTO told (player, off_json) VALUES (?, '[\"own\"]')", ann));
      await app.restrict("bob", true, LOTS);
      store.change(NOW, () => [ann, bob, 999].forEach((player) => tell(store, line(store, { player }), NOW)));
      expect(store.all("SELECT 1 FROM inbox")).toEqual([]);
      await app.restrict("bob", false, LOTS);
      store.change(NOW, () => tell(store, line(store, { player: bob }), NOW));
      expect(inbox("bob").messages).toHaveLength(1);
      await app.erase("bob", NOW, LOTS);
      expect(store.all("SELECT 1 FROM inbox")).toEqual([]);
    }, all.messages));

  it("leaves the last part of the day's share to what somebody waits for", () =>
    inside("share", ({ store, score }) => {
      score("ann", 1);
      const small = (store.room = room(400)); // 12,000 rows a day, of which messages have 3,000.
      const kinds = () => store.all<{ kind: string }>("SELECT kind FROM inbox ORDER BY id").map(({ kind }) => kind);
      const say = (percent: number) => {
        store.all("UPDATE usage_day SET messages = ?", (small.rows * PART_SHARES.messages.server * percent) / 10_000);
        store.change(NOW, () => (tell(store, line(store, { key: `goal ${percent}` }), NOW), tell(store, line(store, { kind: "invite", of: undefined, key: `invite ${percent}`, data: null }), NOW)));
      };
      say(USUAL_MESSAGES - 1);
      expect(kinds()).toEqual(["goal.done", "invite"]);
      say(USUAL_MESSAGES);
      expect(kinds()).toEqual(["goal.done", "invite", "invite"]);
      say(100);
      expect(kinds()).toHaveLength(3);
    }, { templates: [text("goal.done", { title: "Done" }), text("invite", { title: "A game" })] }));

  it("is heard at once by who is in the game", () =>
    inside("live", ({ store, score }) => {
      score("ann", 1);
      const heard = vi.spyOn(store, "note").mockImplementation(() => {});
      const here = vi.spyOn(store, "isHere").mockReturnValue(true);
      store.change(NOW, () => (tell(store, line(store), NOW), later(store, line(store, { key: "x" }), NOW + HOUR, NOW)));
      expect(heard.mock.calls).toEqual([[expect.any(String), expect.objectContaining({ id: NOW, title: "You did it" })]]);
      here.mockReturnValue(false);
      store.change(NOW, () => tell(store, line(store), NOW));
      expect(heard).toHaveBeenCalledTimes(1);
    }, all.messages));

  it("about a full counter is gone when something was taken from it", () =>
    inside("counter", async ({ store, app, score, inbox }) => {
      score("ann", 1);
      const take = (n: number) => app.counter("ann", { counter: "energy", add: -n } as never, `${key++}`, LOTS);
      await take(2);
      expect(inbox("ann").messages).toEqual([]);
      vi.setSystemTime(NOW + HOUR);
      expect(inbox("ann").messages).toMatchObject([{ kind: "counter.full", title: "About Energy" }]);
      await take(1);
      expect(counterValue(store, rulesOf(store).counters[0]!, numberOf(store, "ann"), Date.now())).toBe(4);
      expect(inbox("ann").messages).toEqual([]);
    }, all.messages));

  it("about a friend's score comes hours later, to the 3 nearest, and names a friend only", () =>
    inside("passed", async ({ store, app, score, inbox }) => {
      for (const [id, points] of [["ann", 1], ["bob", 10], ["cat", 20], ["dan", 30], ["eve", 40], ["fay", 60], ["foe", 45]] as const) score(id, points);
      befriend(store, ...["bob", "cat", "dan", "eve", "fay"].map((id): [string, string] => ["ann", id]));
      score("ann", 50);
      const who = () => store.all<{ id: string; due: number }>("SELECT external_id AS id, inbox.id AS due FROM inbox JOIN player ON number = player ORDER BY 1");
      expect(who()).toEqual(["cat", "dan", "eve"].map((id) => ({ id, due: NOW + 6 * HOUR })));
      expect(inbox("eve").messages).toEqual([]);
      const then = NOW + 6 * HOUR;
      expect(inbox("eve", null, then).messages).toMatchObject([{ kind: "friend.passed", title: "About Sprint", text: expect.stringMatching(/ is at 2$/), data: { board: "b", place: 2 }, about: expect.any(String) }]);
      expect(JSON.stringify(inbox("eve", null, then))).not.toContain('"ann"');
      await app.unrelate({ id: "eve" }, { id: "ann" }, LOTS);
      expect(inbox("eve", null, then).messages).toEqual([]);
      expect(inbox("dan", null, then).messages).toHaveLength(1);
      await app.erase("ann", NOW, LOTS);
      expect(who()).toEqual([]); // The line would still say that somebody was there.
    }, all.messages));

  it("says nothing of a player who is hidden", () =>
    inside("hidden", ({ store, score }) => {
      score("ann", 1);
      score("bob", 10);
      befriend(store, ["ann", "bob"]);
      store.change(NOW, () => setHidden(store, numberOf(store, "ann"), 1));
      score("ann", 50);
      expect(store.all("SELECT 1 FROM inbox")).toEqual([]);
    }, all.messages));

  it("goes to each place of a period that closed, and to no more than it says", () =>
    inside("closed", ({ store, score, inbox }) => {
      for (const [id, points] of [["ann", 30], ["bob", 20], ["cat", 10]] as const) score(id, points);
      vi.setSystemTime(NOW + 8 * DAY);
      while (store.change(Date.now(), () => runDue(store, Date.now())));
      expect(inboxLife.due!(store, Date.now())).not.toBeNull();
      store.room = LOTS;
      expect(work(store)).toBeGreaterThan(0);
      expect(["ann", "bob", "cat"].map((id) => inbox(id).messages.map(({ text }) => text))).toEqual([["Place 1"], ["Place 2"], []]);
      expect(inboxLife.due!(store, Date.now())).toBeNull();
    }, all.messages));

  it("waits for the next day with the places that the share has no room for", () =>
    inside("closed share", ({ store, inbox }) => {
      store.change(NOW, () => {
        for (let i = 0; i < 90; i++) {
          store.all("INSERT INTO player (number, external_id, handle, created) VALUES (?, ?, ?, 0)", i + 1, `p${i + 1}`, `h${i + 1}`);
          enter(store, i + 1, boardFor(store, "b")!, { period: "2038-01-04", segment: null, score: 1000 - i, tiebreak: 0, version: null, show_json: null, occurred: NOW } as never, true);
        }
        store.kv.put("closing", [{ board: "b", period: "2038-01-04" }]);
      });
      store.change(NOW, () => store.all("DELETE FROM usage_day"));
      store.room = { ...LOTS, rows: 200 }; // A quarter of it is for messages.
      work(store);
      const lines = () => store.all<{ n: number }>("SELECT count(*) AS n FROM inbox")[0]!.n;
      expect(lines()).toBeGreaterThan(10);
      expect(lines()).toBeLessThan(80);
      expect(inboxLife.due!(store, Date.now())).toBe(Math.ceil(NOW / DAY) * DAY);
      store.room = LOTS;
      vi.setSystemTime(NOW + DAY);
      work(store);
      expect(lines()).toBe(90); // Each once.
      expect(["p1", "p50", "p90"].map((id) => inbox(id).messages.map(({ text }) => text))).toEqual([["Place 1"], ["Place 50"], ["Place 90"]]);
    }, { templates: [text("period.closed", { text: "Place {place}" })] }));

  it("before a board starts and ends is news for everybody, once each", () =>
    inside("soon", async ({ store, save, score, inbox }) => {
      score("ann", 1);
      const refs = () => store.all<{ ref: string; due: number }>("SELECT ref, due FROM timer WHERE kind = 'soon' ORDER BY ref");
      expect(refs()).toMatchObject([{ ref: "board.ends cup" }, { ref: "board.starts cup" }]);
      vi.setSystemTime(NOW + 2 * DAY + HOUR);
      while (store.change(Date.now(), () => runDue(store, Date.now())));
      expect(inbox("ann").news).toMatchObject([{ title: "About Cup", data: { board: "cup" }, ends: iso(NOW + 3 * DAY) }]);
      expect(refs()).toMatchObject([{ ref: "board.ends cup" }]);
      await save({ messages: null });
      expect(refs()).toEqual([]);
    }, { templates: [text("board.starts"), text("board.ends")] }));

  it("before an end says nothing when it comes after it, and waits for the next one", () =>
    inside("late", async ({ store, save, score, inbox }) => {
      await save({ items: [{ key: "hat", title: "Hat", price: { currency: "coins", amount: 1 }, ends: iso(NOW + 2 * DAY) }] });
      score("ann", 1);
      const seasons = () => store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'soon' AND ref = 'board.ends s'").map(({ due }) => due);
      await save({ boards: [{ key: "s", title: "Season", mode: "best", period: "season", season_start: "2038-01-01", season_days: 7 }] });
      const [first] = seasons();
      const end = first! + 24 * HOUR;
      // The alarm slept until both were over.
      vi.setSystemTime(Math.max(end, NOW + 2 * DAY) + 1000);
      while (store.change(Date.now(), () => runDue(store, Date.now())));
      expect(inbox("ann").news).toEqual([]);
      expect(seasons()).toEqual([first! + 7 * DAY]);
      vi.setSystemTime(first! + 7 * DAY + HOUR); // Late, but not too late.
      while (store.change(Date.now(), () => runDue(store, Date.now())));
      expect(inbox("ann").news).toMatchObject([{ title: "About Season", ends: iso(end + 7 * DAY) }]);
    }, { templates: [text("board.ends", { hours_before: 24 }), text("sale.ends", { hours_before: 24 })] }));
});

describe("the setting", () => {
  it("answers as it was sent, keeps texts that are left out, and is one change", () =>
    inside("setting", async ({ app, save }) => {
      const sent = { inbox_days: 7, templates: [text("level.up", { icon: "flame" }), text("goal.done", { of: "ten" })] };
      expect(await save({ messages: sent, check: true })).toMatchObject({ saved: false });
      expect(await save({ messages: sent })).toMatchObject({ saved: true });
      const now = (await app.setup()) as any;
      expect(now.messages).toEqual(setup.parse({ messages: sent }).messages);
      expect(await save({ messages: now.messages })).toMatchObject({ messages: { result: "same" }, templates: [{ result: "same" }, { result: "same" }] });
      await save({ messages: { templates: [text("rule")] } });
      expect(((await app.setup()) as any).messages.templates.map((one: any) => one.key)).toEqual(["rule", "level_up", "goal_done"]);
      await save({ messages: null });
      expect(await app.setup()).not.toHaveProperty("messages"); // As every part that is off.
    }));

  it("refuses a text that could never come", () =>
    inside("wrong", async ({ save }) => {
      const no = async (one: object, said: object) => expect(await save({ messages: { templates: [one] } }), JSON.stringify(one)).toMatchObject(said);
      await no(text("goal.done", { of: "gone" }), { refused: "unknown_name", name: "gone", template: "goal_done" });
      await no(text("goal.done", { text: "Hi {friend}" }), { refused: "unknown_name", name: "{friend}" });
      await no(text("level.up", { of: "gems" }), { refused: "bad_request" });
      await no(text("period.closed", { of: "nope" }), { refused: "wrong_board" });
      await no(text("board.ends", { of: "b" }), { refused: "bad_request" });
      await no(text("server", { title: "Hi", text: "{a} {b} {c} {d} {e} {f} {g} {h} {i}" }), { refused: "bad_request" });
      const parsed = (one: object) => setup.safeParse({ messages: { templates: [one] } }).success;
      expect([parsed(text("come_back")), parsed(text("rule", { of: "x" })), parsed(text("goal.done", { top: 3 })), parsed(text("room", { of: "nope" })), parsed(text("room", { of: "ready" }))]).toEqual([false, false, false, false, true]);
      expect(namesInTexts({ en: "{a} {b}", de: "{a} { c }" })).toEqual(["a", "b"]);
    }));

  it("takes hours before the end of a turn for that reminder only, and says when it goes out", () =>
    inside("reminder", async ({ save }) => {
      const reads = async (more: object) => {
        const said = await save({ messages: { templates: [text("room", more)] } });
        return (said as unknown as { templates: { reads: string }[] }).templates[0]!.reads;
      };
      await expect(async () => save({ messages: { templates: [text("room", { of: "your_turn", hours_before: 6 })] } })).rejects.toThrow("hours_before");
      await expect(async () => save({ messages: { templates: [text("room", { hours_before: 6 })] } })).rejects.toThrow("hours_before");
      await expect(async () => save({ messages: { templates: [text("room", { of: "turn_ends", hours_before: 73 })] } })).rejects.toThrow();
      expect(await reads({ of: "turn_ends", hours_before: 6 })).toContain("6 hours before the time for their turn is over");
      expect(await reads({ of: "turn_ends" })).toContain("24 hours before");
      expect(await reads({ of: "your_turn" })).not.toContain("hours before");
      expect(() => setup.parse(TURN_TEXTS)).not.toThrow(); // What the docs show.
    }));

  it("refuses another moment for a text that is there, and an email address in one, also while it is off", () =>
    inside("moments", async ({ save }) => {
      const no = async (one: object, field: string) => expect(await save({ messages: { templates: [one] } })).toMatchObject({ refused: "bad_request", issues: [{ field }], template: "x" });
      expect(await save({ messages: { templates: [text("rule", { key: "x" })] } })).toMatchObject({ saved: true });
      await no(text("server", { key: "x" }), "messages.templates.on");
      for (const off of [true, false]) await no(text("rule", { key: "x", text: { en: "Hi", de: "Schreib an eva@example.com" }, off }), "messages.templates.text");
      expect(await save({ messages: { templates: [text("rule", { key: "x", text: "New" })] } })).toMatchObject({ saved: true });
    }));

  it("changes one text while another one does not fit any more", () =>
    inside("beside", async ({ save }) => {
      const streak = (warn_before?: number) => ({ streaks: [{ key: "daily", title: "Daily", on: "tap", ...(warn_before && { warn_before }) }] });
      await save(streak(60));
      const [x, y] = [text("streak.ends", { key: "x", of: "daily" }), text("streak.ends", { key: "y" })];
      expect(await save({ messages: { templates: [x, y] } })).toMatchObject({ saved: true });
      expect(await save({ streaks: [{ key: "daily", title: "Daily", on: "tap", warn_before: 0 }] })).toMatchObject({ saved: true });
      expect(await save({ messages: { templates: [x, { ...y, off: true }] } })).toMatchObject({ saved: true });
      expect(await save({ messages: { templates: [{ ...x, text: "Other" }, y] } })).toMatchObject({ refused: "bad_request", template: "x" });
    }));

  it("lets go of a picture everywhere", () =>
    inside("pictures", async ({ store, app, news }) => {
      const { id } = await news({});
      const picture = "AAAAAAAAAAAAAAAA";
      store.change(NOW, () => store.all("UPDATE news SET texts_json = json_set(texts_json, '$.picture', ?)", `picture:${picture}`));
      expect(picturesSaved(store)).toEqual([`banner ${picture}`]);
      await app.dropPicture(picture);
      expect(picturesSaved(store)).toEqual([]);
      expect(app.listNews().news[0]!.id).toBe(id);
    }));
});

describe("the answer to a message of a player", () => {
  it("is one, comes into the inbox, and goes with the message", () =>
    inside("answer", async ({ store, app, save, score, inbox }) => {
      await save({ feedback: true });
      score("ann", 1);
      const ask = async () => ((await app.feedback("ann", { kind: "bug", text: "It stops here.", occurred_at: Date.now() } as never, `${key++}`, LOTS)) as { id: string }).id;
      const id = await ask();
      expect(await app.answerFeedback(id, "It works now.", LOTS)).toEqual({ answered: iso(NOW) });
      expect(await app.answerFeedback(id, "Again", LOTS)).toMatchObject({ refused: "already_answered" });
      expect(await app.answerFeedback("AAAAAAAAAAAAAAAA", "x", LOTS)).toMatchObject({ refused: "no_feedback" });
      expect(inbox("ann").messages).toMatchObject([{ kind: "answer", title: null, text: "It works now.", data: { feedback: id, kind: "bug" } }]);
      await app.removeFeedback({ id: "ann" }, id);
      expect(inbox("ann").messages).toEqual([]);
      const other = await ask();
      await app.restrict("ann", true, LOTS);
      expect(await app.answerFeedback(other, "x", LOTS)).toMatchObject({ refused: "player_restricted" });
      await app.restrict("ann", false, LOTS);
      await save({ messages: null });
      expect(await app.answerFeedback(other, "x", LOTS)).toMatchObject({ refused: "part_off" });
      for (const text of ["", "a@example.test", "x".repeat(501)]) expect(feedbackAnswer.safeParse({ text }).success).toBe(false);
    }));
});

describe("a copy", () => {
  it("has what the player has, and a restore brings it back without paying twice", async () => {
    const lines = await inside("copy from", async ({ store, app, save, score, send, news }) => {
      await save({ feedback: true });
      score("ann", 1);
      for (let i = 0; i < 25; i++) await send({ message: gift(i + 1) });
      const { id } = await news({ message: gift() });
      await app.takeNews({ id: "ann" }, id, LOTS);
      await app.takeGift({ id: "ann" }, NOW, LOTS);
      await app.readUpTo({ id: "ann" }, NOW + 3, LOTS);
      const { id: asked } = (await app.feedback("ann", { kind: "bug", text: "Help", occurred_at: NOW } as never, "f", LOTS)) as { id: string };
      await app.answerFeedback(asked, "Not in the file", LOTS);
      const copy = inboxLife.copy!(store, numberOf(store, "ann"), false) as any;
      expect([copy.inbox.length, copy.news_gifts, copy.message_choices.read_to]).toEqual([26, [id], iso(NOW + 3)]);
      const own = inboxLife.playerLines!(store, numberOf(store, "ann"), new Set() as never) as any[];
      expect(own.map((one) => one.lines.length)).toEqual([20, 5]);
      expect(JSON.stringify(own)).not.toContain("Not in the file");
      return JSON.parse(JSON.stringify([...own, ...inboxLife.appLines!(store, null, new Set() as never).lines]));
    });
    await inside("copy to", ({ store, score, inbox }) => {
      score("ann", 1);
      store.change(NOW, () => {
        for (const one of lines) {
          const shape = inboxLife.shapes!.map((each) => each.safeParse(one)).find(({ success }) => success);
          expect(shape?.success).toBe(true);
          expect(inboxLife.restore!(store, shape!.data as never, NOW)).toBe(true);
        }
        expect(inboxLife.restore!(store, { other: 1 } as never, NOW)).toBe(false);
        expect(inbox("ann").messages.filter(({ taken }) => taken)).toHaveLength(1); // Until all of the copy is there.
        inboxLife.sweep!(store, NOW);
      });
      const { messages, news } = inbox("ann");
      // The history here has no line of the gift, so it was not paid here.
      expect([messages.length, messages.some(({ taken }) => taken), news[0]!.taken]).toEqual([25, false, true]);
    });
  });

  it("brings back nothing into an app that is there, but which gifts of news were taken", () => {
    const [news, line] = [JSON.stringify({ news: { id: 1 } }), JSON.stringify({ inbox_of: "ann", news_taken: [1], lines: [{ id: 1 }] })];
    const lost = restoreRules();
    expect([lost.load(news), lost.load(line), lost.again(line)]).toEqual([[news], [line], []]);
    const there = restoreRules();
    for (const one of ['{"feedback":true}', news, line]) there.see(one);
    expect([there.standing, there.load(news), there.load(line), there.again(line)]).toEqual([expect.arrayContaining([news]), [], [JSON.stringify({ inbox_of: "ann", news_taken: [1], lines: [] })], [JSON.stringify({ inbox_of: "ann", lines: [{ id: 1 }] })]]);
  });
});
