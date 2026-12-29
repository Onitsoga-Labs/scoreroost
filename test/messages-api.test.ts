import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { type App, createTestApp } from "../worker/apps";
import type { Role } from "../worker/gate";
import { guide } from "../worker/guide";
import { REASONS } from "../worker/reasons";
import { newsInput } from "../worker/schemas";
import { MOST_LANGUAGES, takesADay } from "../worker/messages";
import { Agent, Person, SITE, api, forgetKeys, liveApp, secretFor, studioOf, worker } from "./agent";
import { limitRows, room } from "./room";

/* Messages to players and news through the calls of a server, of a game, of the pages and of an agent. test/messages.test.ts has the engine, and test/reference.test.ts every refusal. All people and ids are made up. */

const SETUP = {
  boards: [{ key: "sprint", title: "Sprint", mode: "best", period: "week", public: true }],
  currencies: [{ key: "coins", title: "Coins" }],
  counters: [{ key: "energy", title: "Energy", start: 5, most: 5, refill: { amount: 1, every_seconds: 1800 } }],
  goals: [{ key: "first-win", title: "First win", steps: [{ on: "win", count: 1 }], gives: [{ currency: "coins", amount: 5 }] }],
  rules: [{ key: "lost-badly", title: "Bad day", on: "lose", once: "day", do: [{ message: "cheer-up" }] }],
  segments: [{ key: "rich", title: "Rich", when: ["balance.coins", ">=", 20] }],
  languages: ["en", "de"],
  feedback: true,
  privacy_url: "https://game.example/privacy",
  messages: {
    inbox_days: 14,
    templates: [
      { key: "won", on: "goal.done", of: "first-win", title: { en: "Well done", de: "Gut gemacht" }, text: { en: "You did it: {title}.", de: "Geschafft: {title}." }, icon: "trophy" },
      { key: "cheer-up", on: "rule", title: "Tomorrow is better", text: "Everybody loses some days." },
      { key: "welcome", on: "server", title: "Welcome", text: "Good to see you in {city}." },
    ],
  },
};
const HELLO = { title: "Hello", text: "Snow levels are here." };
const COINS = [{ currency: "coins", amount: 25 }];
const DAY = 86_400_000;
const soon = (days = 7) => new Date(Date.now() + days * DAY).toISOString();

const [ann, bob] = [new Person("ann@scoreroost.test"), new Person("bob@scoreroost.test")];
const page = api("/api/apps");
type Made = Awaited<ReturnType<typeof liveApp>>;
let keys = 0;
const ask = async (method: string, path: string, bearer?: string, body?: unknown, key = `k${++keys}`) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), "Content-Type": "application/json", "Idempotency-Key": key }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const owner = async () => studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(ann.email).first<string>("id"))!);
async function newApp(name: string, setup: object | null = SETUP) {
  await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'apps:%'").run(); // A full day of new apps.
  const made = await liveApp(await owner(), { name, origins: ["https://game.example"] });
  if (setup) expect((await ask("POST", "/setup", made.secret, setup)).body.saved).toBe(true);
  return made;
}
const play = async ({ secret }: Made, player: string, action = "win") => expect((await ask("POST", "/events", secret, { player, occurred_at: new Date().toISOString(), actions: [{ name: action }] })).status).toBe(200);
const inbox = async ({ secret }: Made, player: string, more = "") => (await ask("GET", `/players/${player}/messages${more}`, secret)).body;
const tell = async ({ secret }: Made, players: string[], more: object = {}) => (await ask("POST", "/messages", secret, { players, message: { ...HELLO, ...more } })).body;
const guestOf = async ({ key }: Made) => (await ask("POST", `/public/${key}/players`, undefined, {})).body as { player: string; secret: string };
/** A share or a limit of the day as it is when it is full. */
const full = (app: Made["app"], column: "messages" | "open_social", n = 1e9) =>
  runInDurableObject(appObject(env, app), ({ store }) => void store.all(`INSERT INTO usage_day (day, ${column}) VALUES (?1, ?2) ON CONFLICT DO UPDATE SET ${column} = ?2`, new Date().toISOString().slice(0, 10), n));
const role = async (name: Role) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, 0 FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind((await owner()).workspace, name, bob.email).run();

beforeAll(async () => {
  await ann.signIn();
  await bob.signIn();
});
afterEach(() => void vi.restoreAllMocks());

describe("a whole app from one setup file", () => {
  it("runs from the file to the last message", async () => {
    const made = await newApp("Whole");
    const { secret, key, app } = made;
    // The file comes back as it was sent, and sending it again changes nothing.
    const stands = (await ask("GET", "/setup", secret)).body;
    expect(stands).toMatchObject({ languages: SETUP.languages, messages: { inbox_days: 14, templates: SETUP.messages.templates } });
    const again = (await ask("POST", "/setup", secret, SETUP)).body;
    expect([again.messages.result, again.languages.result, again.templates.map(({ result }: any) => result)]).toEqual(["same", "same", ["same", "same", "same"]]);
    expect((await ask("POST", "/webhooks", secret, { url: "https://game.example/hook", events: ["message.gift_taken"] })).status).toBe(200);

    // What the app says by itself, in the language of the reader.
    await play(made, "u_ann");
    await play(made, "u_ann", "lose");
    expect((await inbox(made, "u_ann", "?language=de-AT")).messages).toMatchObject([
      { kind: "rule", title: "Tomorrow is better", data: { rule: "lost-badly" }, read: false },
      { kind: "goal.done", title: "Gut gemacht", text: "Geschafft: First win.", icon: `${SITE}/icons/trophy.svg` },
    ]);

    // What the server sends. The same call again sends nothing.
    const letter = { players: ["u_ann", "u_nobody"], template: "welcome", values: { city: "Porto" } };
    expect((await ask("POST", "/messages", secret, letter, "welcome-1")).body).toEqual({ sent: 1, ringing: 0, unknown: ["u_nobody"], full: [], restricted: [], off: [], duplicate: false });
    expect((await ask("POST", "/messages", secret, letter, "welcome-1")).body).toEqual({ duplicate: true });
    await tell(made, ["u_ann"], { gift: COINS });
    const seen = await inbox(made, "u_ann");
    expect(seen).toMatchObject({ unread: 4, messages: [{ kind: "direct", gift: COINS, taken: false }, { kind: "server", text: "Good to see you in Porto." }, {}, {}] });
    expect((await ask("POST", "/players/u_ann/messages/read", secret, { to: seen.messages[1].id })).body).toEqual({ unread: 1 });
    const gift = `/players/u_ann/messages/${seen.messages[0].id}/take`;
    expect([(await ask("POST", gift, secret)).body, (await ask("POST", gift, secret)).body]).toEqual([{ gift: COINS, again: false }, { gift: COINS, again: true }]);
    expect((await ask("GET", "/players/u_ann/progress", secret)).body.currencies).toMatchObject([{ currency: "coins", balance: 30 }]);

    // An agent writes news, a person publishes it, and only then somebody sees it.
    const agent = new Agent();
    await agent.ask(ann);
    const draft = (await agent.use("save_news", { app: app.id, message: { ...HELLO, title: { en: "Hello", de: "Hallo" } }, ends: soon() })).body;
    expect(draft).toMatchObject({ saved: true, draft: 1 });
    expect((await ask("GET", `/public/${key}/news`)).body).toEqual({ news: [] });
    const news = { message: { ...HELLO, title: { en: "Hello", de: "Hallo" }, gift: COINS }, from: "everyone", ends: soon() };
    expect(await page(ann, "POST", `/${app.id}/news`, { id: draft.draft, news })).toEqual({ status: 200, body: { id: 1 } });
    expect((await inbox(made, "u_ann", "?language=de")).news).toMatchObject([{ id: 1, title: "Hallo", gift: COINS, taken: false, read: false }]);
    expect((await agent.use("save_news", { app: app.id, news: 1, message: HELLO, ends: soon() })).body.error).toBe("news_is_live");
    expect((await ask("POST", "/players/u_ann/news/1/take", secret)).body).toEqual({ gift: COINS, again: false });
    // For one group only, which this player is in now, and a new one is not.
    await play(made, "u_new", "lose");
    expect((await ask("POST", "/news", secret, { message: { ...HELLO, title: "For few" }, segment: "rich", ends: soon() }, "few")).body).toEqual({ id: 2 });
    expect([(await inbox(made, "u_ann")).news.length, (await inbox(made, "u_new")).news.length]).toEqual([2, 1]);

    // A player writes, and gets one answer.
    const { id } = (await ask("POST", "/players/u_ann/feedback", secret, { kind: "bug", text: "The door stays shut.", occurred_at: new Date().toISOString() })).body;
    expect((await ask("POST", `/feedback/${id}/answer`, secret, { text: "Thanks. It opens again." })).status).toBe(200);
    expect((await page(ann, "POST", `/${app.id}/feedback/answer`, { id, text: "Again" })).body.error).toBe("already_answered");
    expect((await inbox(made, "u_ann")).messages[0]).toMatchObject({ kind: "answer", title: null, text: "Thanks. It opens again.", data: { feedback: id, kind: "bug" } });

    // The webhook says what was taken, and holds no text.
    const sent = await runInDurableObject(appObject(env, app), ({ store }) => store.all<{ body: string }>("SELECT body FROM outbox WHERE kind = 'message.gift_taken' ORDER BY number").map(({ body }) => JSON.parse(body)));
    expect(sent.map(({ data }) => data ?? {})).toEqual([{ player: "u_ann", message: seen.messages[0].id, gift: COINS }, { player: "u_ann", news: 1, gift: COINS }]);
    expect(JSON.stringify(sent)).not.toContain("Snow");

    // Off again: what is there can be read and deleted, and nothing else. A share or a limit stops neither.
    expect((await ask("POST", "/setup", secret, { messages: null })).body.saved).toBe(true);
    const [last] = (await inbox(made, "u_ann")).messages;
    for (const [method, path, body] of [["POST", "/messages", { players: ["u_ann"], message: HELLO }], ["POST", "/news", { message: HELLO, ends: soon() }], ["POST", "/players/u_ann/messages/read", {}], ["POST", gift.replace(/\d+/, String(last.id)), undefined]] as const)
      expect([path, (await ask(method, path, secret, body)).body.error]).toEqual([path, path === gift.replace(/\d+/, String(last.id)) ? "no_gift" : "part_off"]);
    await limitRows(app.id, 0);
    expect((await ask("DELETE", `/players/u_ann/messages/${last.id}`, secret)).body).toEqual({ removed: true });
    await limitRows(app.id, 1e9);
    // The copy of their data has the rest, and a deletion leaves nothing.
    expect((await ask("GET", "/players/u_ann", secret)).body).toMatchObject({ inbox: expect.any(Array), news_gifts: [1] });
    expect((await ask("DELETE", `/players/u_ann?occurred_at=${new Date().toISOString()}`, secret)).body.deleted).toBe(true);
    expect((await ask("GET", "/players/u_ann/messages", secret)).body.error).toBe("no_player");
  });
});

describe("whose inbox it is", () => {
  it("opens for the right key only", async () => {
    const [made, other] = [await newApp("Mine"), await newApp("Theirs")];
    for (const one of [made, other]) await play(one, "u_1");
    await tell(made, ["u_1"], { gift: COINS });
    const { messages } = await inbox(made, "u_1");
    const id = messages[0].id;
    // Another app has a player of the same id. Its key reaches theirs, and never this one.
    expect((await inbox(other, "u_1")).messages.some(({ id: one }: any) => one === id)).toBe(false);
    expect((await ask("POST", `/players/u_1/messages/${id}/take`, other.secret)).body.error).toBe("unknown_message");
    expect((await ask("DELETE", `/players/u_1/messages/${id}`, other.secret)).body).toEqual({ removed: false });
    // Nor does another player of the same app.
    await play(made, "u_2", "lose");
    expect((await ask("POST", `/players/u_2/messages/${id}/take`, made.secret)).body.error).toBe("unknown_message");
    expect((await ask("DELETE", `/players/u_2/messages/${id}`, made.secret)).body).toEqual({ removed: false });
    for (const wrong of [undefined, "sr_sk_nothing", made.key]) expect((await ask("GET", "/players/u_1/messages", wrong)).status).toBe(401);
    for (const kind of ["send", "read"] as const) expect((await ask("GET", "/players/u_1/messages", await secretFor(await owner(), made.app, kind))).body.error).toBe(kind === "send" ? "key_only_sends" : "key_only_reads");
    expect((await ask("GET", "/news", await secretFor(await owner(), made.app, "read"))).status).toBe(200);
    expect((await inbox(made, "u_1")).messages.map(({ id }: any) => id)).toContain(id);
  });

  it("opens in a game with the player's own secret only", async () => {
    const [made, other] = [await newApp("Game"), await newApp("Other game")];
    const [one, two, stranger] = [await guestOf(made), await guestOf(made), await guestOf(other)];
    expect((await tell(made, [one.player], { gift: COINS })).sent).toBe(1);
    const read = (secret?: string) => ask("GET", `/public/${made.key}/messages`, secret);
    const { messages } = (await read(one.secret)).body;
    const id = messages[0].id;
    expect((await read(two.secret)).body).toMatchObject({ unread: 0, messages: [] });
    const { token } = (await ask("POST", "/player-tokens", made.secret, { player: one.player })).body;
    for (const wrong of [undefined, stranger.secret, made.secret, token]) expect(await read(wrong)).toMatchObject({ status: 401, body: { error: "bad_player_secret" } });
    for (const wrong of [two.secret, stranger.secret]) {
      expect((await ask("POST", `/public/${made.key}/messages/${id}/take`, wrong)).body.error).toBe(wrong === two.secret ? "unknown_message" : "bad_player_secret");
      expect((await ask("DELETE", `/public/${made.key}/messages/${id}`, wrong)).body.removed).toBeFalsy();
    }
    // Nobody sends from a game, and the player is never read from the body.
    expect((await ask("POST", `/public/${made.key}/messages`, one.secret, { players: [two.player], message: HELLO })).status).toBe(404);
    expect((await ask("POST", `/public/${made.key}/messages/read`, two.secret, { player: one.player })).body.error).toBe("bad_request");
    expect((await read(one.secret)).body).toMatchObject({ unread: 1, messages: [{ taken: false }] });
  });

  it("goes on for reading and deleting in an app that is closed", async () => {
    const made = await newApp("Closed");
    const one = await guestOf(made);
    await tell(made, [one.player]);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(made.app.id).run();
    forgetKeys();
    const at = `/public/${made.key}/messages`;
    const { messages } = (await ask("GET", at, one.secret)).body;
    expect((await ask("POST", `${at}/read`, one.secret, {})).body.error).toBe("suspended");
    expect((await ask("DELETE", `${at}/${messages[0].id}`, one.secret)).body).toEqual({ removed: true });
  });
});

describe("a full share", () => {
  it("stops the messages of a server and says when to come back, and no score", async () => {
    const made = await newApp("Full");
    await play(made, "u_1");
    await full(made.app, "messages");
    const res = await worker(`${SITE}/v1/messages`, { method: "POST", headers: { Authorization: `Bearer ${made.secret}`, "Idempotency-Key": "a" }, body: JSON.stringify({ players: ["u_1"], message: HELLO }) });
    expect([res.status, await res.json()]).toEqual([429, { error: "share_used", message: REASONS.share_used, part: "messages" }]);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    await play(made, "u_1", "lose");
    await full(made.app, "messages", 0);
    expect((await ask("POST", "/messages", made.secret, { players: ["u_1"], message: HELLO }, "a")).body.sent).toBe(1); // The refused call did not use up its key.
  });

  it("stops what a game writes, and never a read or a deletion", async () => {
    const made = await newApp("Full game");
    const one = await guestOf(made);
    await tell(made, [one.player], { gift: COINS });
    const at = `/public/${made.key}/messages`;
    const { id } = (await ask("GET", at, one.secret)).body.messages[0];
    await full(made.app, "open_social");
    for (const path of ["/read", `/${id}/take`]) expect(await ask("POST", at + path, one.secret, {})).toMatchObject({ status: 429, body: { error: "games_share_used" } });
    expect((await ask("GET", at, one.secret)).body.unread).toBe(1);
    expect((await ask("DELETE", `${at}/${id}`, one.secret)).body).toEqual({ removed: true });
  });
});

describe("a test app", () => {
  it("copies ten texts in fifty languages, which no single save could hold", async () => {
    const languages = "en de fr es it pt nl sv da nb fi is pl cs sk sl hr sr bs mk bg ro hu el tr uk ru be lt lv et ga cy mt sq eu ca gl id ms vi th ja ko zh hi bn ar he fa".split(" ");
    expect(new Set(languages).size).toBe(MOST_LANGUAGES);
    const made = await newApp("Many words", { languages, messages: {} });
    const long = Object.fromEntries(languages.map((language) => [language, "x".repeat(140)]));
    const keys = Array.from({ length: 10 }, (_, i) => `text-${i}`);
    for (const key of keys) expect((await ask("POST", "/setup", made.secret, { messages: { templates: [{ key, on: "server", title: "Hi", text: long }] } })).body.saved).toBe(true);
    const { user, workspace } = await owner();
    const copy = (await createTestApp(env, { user, workspace, role: "owner" }, made.app)) as App;
    expect(copy).not.toHaveProperty("refused");
    const { messages } = (await appObject(env, copy).setup()) as unknown as { messages: { templates: { key: string; text: unknown }[] } };
    expect(messages.templates.map(({ key, text }) => [key, text])).toEqual(expect.arrayContaining(keys.map((key) => [key, long])));
  });

  it("writes the news before a board again after a reset, and keeps that of the developer", async () => {
    const made = await newApp("Reset", { boards: [{ key: "cup", title: "Cup", mode: "best", period: "once", starts: soon(5), ends: soon(9) }], messages: { templates: [{ key: "starts", on: "board.starts", title: "{title} starts", text: "Get ready." }] } });
    const { user, workspace } = await owner();
    const object = appObject(env, (await createTestApp(env, { user, workspace, role: "owner" }, made.app)) as App);
    const live = async () => (await object.listNews()).news.map(({ template, message }) => [template, message.title]);
    expect(await object.saveNews(newsInput.parse({ message: HELLO, ends: soon(20) }), {}, room(1e9))).toHaveProperty("id");
    for (let turn = 0; turn < 2; turn++) {
      expect(await live()).toEqual([[null, "Hello"]]);
      expect(await object.forward(4 * 1440 + 60, room(1e9))).not.toHaveProperty("refused");
      expect(await live()).toEqual([["starts", "Cup starts"], [null, "Hello"]]);
      expect(await object.resetClock(room(1e9))).toMatchObject({ ahead_minutes: 0 });
    }
  });

  it("is still seen when it was written while the clock was ahead, and news for later stays for later", async () => {
    const made = await newApp("Ahead", { messages: {} });
    const { user, workspace } = await owner();
    const object = appObject(env, (await createTestApp(env, { user, workspace, role: "owner" }, made.app)) as App);
    const write = (title: string, more: object) => object.saveNews(newsInput.parse({ message: { ...HELLO, title }, ...more }), {}, room(1e9));
    const later = soon(2);
    await write("Later", { starts: later, ends: soon(3) });
    await object.forward(10 * 1440, room(1e9));
    await write("Ahead", { ends: soon(12) });
    await object.resetClock(room(1e9));
    const [ahead, old] = (await object.listNews()).news;
    expect([ahead!.message.title, old!.message.title, old!.starts]).toEqual(["Ahead", "Later", later]);
    expect(Date.parse(ahead!.starts!)).toBeLessThanOrEqual(Date.now());
    expect(Math.abs(Date.parse(ahead!.ends!) - Date.parse(soon(2)))).toBeLessThan(60_000);
  });
});

describe("news on a page without a player", () => {
  it("is in the language that was asked for, also from the cache, and leaves out what is for few", async () => {
    const made = await newApp("Page");
    await ask("POST", "/news", made.secret, { message: { ...HELLO, title: { en: "Hello", de: "Hallo" } }, ends: soon() });
    await ask("POST", "/news", made.secret, { message: { ...HELLO, title: "For few" }, segment: "rich", ends: soon() });
    await ask("POST", "/news", made.secret, { message: { ...HELLO, title: "Later" }, starts: soon(1), ends: soon() });
    const titles = async (language: string) => (await ask("GET", `/public/${made.key}/news${language}`)).body.news.map(({ title }: any) => title);
    for (let turn = 0; turn < 2; turn++) expect([await titles(""), await titles("?language=de-AT"), await titles("?language=DE"), await titles("?language=fr"), await titles("?language=%2F%2F")]).toEqual([["Hello"], ["Hallo"], ["Hallo"], ["Hello"], ["Hello"]]);
    const [line] = (await ask("GET", `/public/${made.key}/news`)).body.news;
    expect(Object.keys(line).sort()).toEqual(["data", "ends", "gift", "icon", "id", "picture", "starts", "text", "title"]);
  });
});

describe("the pages", () => {
  it("let everybody read, a member write, and nobody from outside in", async () => {
    const made = await newApp("Roles");
    const at = `/${made.app.id}`;
    const news = { message: HELLO, ends: soon() };
    const said = async (who: Person, method: string, path: string, body?: unknown) => {
      const { status, body: answer } = await page(who, method, at + path, body);
      return answer.error ?? status;
    };
    const tries = async (who: Person) => [await said(who, "GET", "/messages"), await said(who, "POST", "/news/save", { news }), await said(who, "POST", "/news", { news }), await said(who, "POST", "/news/delete", { id: 1 }), await said(who, "POST", "/feedback/answer", { id: "a".repeat(16), text: "x" })];
    expect(new Set(await tries(bob))).toEqual(new Set(["no_app"]));
    await role("viewer");
    expect(await tries(bob)).toEqual([200, "not_allowed", "not_allowed", "not_allowed", "not_allowed"]);
    await role("member");
    expect(await tries(bob)).toEqual([200, 200, 200, 200, "no_feedback"]);
    // A gift is worth what points are. A member writes it in a draft, and publishes no news that has one.
    const rich = { ...news, message: { ...HELLO, gift: COINS } };
    expect([await said(bob, "POST", "/news", { news: rich }), await said(bob, "POST", "/news", { id: 2, news: rich }), await said(bob, "POST", "/news/save", { news: rich })]).toEqual(["not_allowed", "not_allowed", 200]);
    expect(await said(ann, "POST", "/news/delete", { id: 3 })).toBe(200);
    expect((await page(bob, "GET", `${at}/messages`)).body.gift_rows).toEqual({ signed_in: expect.any(Number), everyone: expect.any(Number) });
    // The list has each state, and a draft that was deleted is gone.
    expect((await page(ann, "GET", `${at}/messages`)).body.news).toMatchObject([{ id: 2, state: "live", message: HELLO }]);
    expect(await said(ann, "POST", "/news/save", { id: 2, news })).toBe("news_is_live");
    expect(await said(ann, "POST", "/news/delete", { id: 2 })).toBe(200);
    expect((await page(ann, "GET", `${at}/messages`)).body.news).toMatchObject([{ id: 2, state: "ended" }]);
    // The trail says who did it, and no text.
    const { results } = await env.DB.prepare("SELECT DISTINCT what FROM trail WHERE app = ? AND what LIKE 'news.%' ORDER BY what").bind(made.app.id).all();
    expect(results).toEqual([{ what: "news.end" }, { what: "news.publish" }, { what: "news.save" }]);
    await env.DB.prepare("DELETE FROM member WHERE user = (SELECT id FROM user WHERE email = ?) AND role = 'member'").bind(bob.email).run();
  });

  it("name about as many players as can take a gift on one day", async () => {
    const made = await newApp("Takes");
    await play(made, "u_1", "lose");
    await ask("POST", "/news", made.secret, { message: { ...HELLO, gift: COINS }, from: "everyone", ends: soon() });
    const { gift_rows } = (await page(ann, "GET", `/${made.app.id}/messages`)).body;
    expect(gift_rows.signed_in).toBe(2 * gift_rows.everyone);
    const written = () => runInDurableObject(appObject(env, made.app), ({ store }) => store.today(Date.now()).open_social);
    const one = await guestOf(made);
    await runInDurableObject(appObject(env, made.app), ({ store }) => void store.all("UPDATE player SET created = 0"));
    const before = await written();
    expect((await ask("POST", `/public/${made.key}/news/1/take`, one.secret)).status).toBe(200);
    expect(takesADay((await written()) - before, 1)).toBe(1);
    expect(takesADay(14_000, 1)).toBe(2333);
  });

  it("sends to a few players for an owner or an admin only, once for each key, and writes no name down", async () => {
    const made = await newApp("By hand");
    await play(made, "u_1", "lose");
    const at = `/${made.app.id}/messages`;
    const send = { players: ["u_1", "u_none"], message: { ...HELLO, gift: COINS } };
    await role("member");
    expect((await page(bob, "POST", at, { key: "one", send })).body.error).toBe("not_allowed");
    await env.DB.prepare("DELETE FROM member WHERE user = (SELECT id FROM user WHERE email = ?) AND role = 'member'").bind(bob.email).run();
    expect(await page(ann, "POST", at, { key: "one", send })).toEqual({ status: 200, body: { sent: 1, ringing: 0, unknown: ["u_none"], full: [], restricted: [], off: [], duplicate: false } });
    expect((await page(ann, "POST", at, { key: "one", send })).body.duplicate).toBe(true);
    expect((await inbox(made, "u_1")).messages.filter(({ kind }: { kind: string }) => kind === "direct")).toMatchObject([{ title: HELLO.title, gift: COINS }]);
    for (const wrong of [{ send }, { key: "two", send: { ...send, app: "x" } }, { key: "two", send: { players: [], message: HELLO } }]) expect((await page(ann, "POST", at, wrong)).status).toBe(400);
    const { results } = await env.DB.prepare("SELECT * FROM trail WHERE app = ? AND what LIKE 'player.message%'").bind(made.app.id).all();
    expect(results.length).toBeGreaterThan(0);
    expect(JSON.stringify(results)).not.toMatch(/u_1|Snow levels/);
  });

  it("gives the page the texts in their order, in words, and also while messages are off", async () => {
    const made = await newApp("Texts");
    const read = async () => (await page(ann, "GET", `/${made.app.id}/setup`)).body;
    const now = await read();
    expect(now).toMatchObject({ messages: { inbox_days: 14 }, languages: ["en", "de"], templates: [{ key: "won" }, { key: "cheer-up" }, { key: "welcome" }] });
    for (const { reads } of now.templates) expect(reads).toMatch(/\.$/);
    // What was read can be sent back, without the words about it.
    const templates = now.templates.map(({ reads: _, ...one }: { reads: string }) => one);
    expect((await page(ann, "POST", `/${made.app.id}/setup`, { messages: { inbox_days: 14, templates }, check: false })).status).toBe(200);
    expect(await read()).toEqual(now);
    // The form of one text shows this sentence before it saves.
    const checked = await page(ann, "POST", `/${made.app.id}/setup`, { messages: { inbox_days: 14, templates: [{ key: "new", on: "rule", title: "Hi", text: "There" }] }, check: true });
    expect(checked.body).toMatchObject({ saved: false, templates: [{ key: "new", reads: expect.stringMatching(/rule/) }] });
    expect((await page(ann, "POST", `/${made.app.id}/setup`, { messages: null, check: false })).status).toBe(200);
    expect(await read()).toMatchObject({ messages: null, templates: now.templates });
  });
});

describe("an agent", () => {
  it("sees settings and counts, and no message, id or answer of a player", async () => {
    const made = await newApp("Agent");
    await play(made, "u_secret_player");
    await tell(made, ["u_secret_player"], { text: "Only for one player." });
    await ask("POST", "/news", made.secret, { message: { ...HELLO, gift: COINS }, ends: soon() });
    await ask("POST", "/players/u_secret_player/news/1/take", made.secret);
    const agent = new Agent();
    await agent.ask(ann);
    const app = made.app.id;
    const listed = await agent.use("list_news", { app });
    expect(listed.body.news).toMatchObject([{ id: 1, state: "live", taken: 1 }]);
    const status = await agent.use("get_status", { app });
    expect(status.body.news).toEqual({ live: 1, drafts: 0 });
    for (const { text } of [listed, status, await agent.use("get_setup", { app })]) expect(text).not.toMatch(/u_secret_player|Only for one player/);
    // It reads the guide before it writes, and is told what is missing.
    expect((await agent.use("guide", { topic: "messages" })).text).toContain("save_news");
    expect((await agent.use("save_news", { app, message: HELLO, segment: "nope", ends: soon() })).body).toMatchObject({ error: "unknown_name", message: expect.stringContaining("player segment") });
    const other = await newApp("Agent off", null);
    expect((await agent.use("save_news", { app: other.app.id, message: HELLO, ends: soon() })).body).toMatchObject({ error: "part_off", part: "messages" });
  });

  it("never turns push on, and a text of its own that rings stays off", async () => {
    const made = await newApp("Agent push");
    const agent = new Agent();
    await agent.ask(ann);
    const save = (messages: object, more = {}) => agent.use("save_setup", { app: made.app.id, messages, ...more });
    for (const more of [{}, { person_agreed: ["push", "news_push"] }]) expect((await save({ push: {} }, more)).body).toMatchObject({ error: "not_allowed", message: expect.stringContaining("A person turns push on") });
    const setup = async () => (await ask("GET", "/setup", made.secret)).body.messages;
    expect(await setup()).not.toHaveProperty("push");
    expect((await save({ templates: [{ key: "rings", on: "goal.done", title: "Hi", text: "Done.", to: ["inbox", "push"] }] })).body).toMatchObject({ saved: true });
    expect((await setup()).templates.find(({ key }: { key: string }) => key === "rings")).toMatchObject({ off: true, to: ["inbox", "push"] });
  });
});

describe("the code of the guide", () => {
  const js = (topic: "messages" | "no_server") => [...guide(topic, SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
  /** Runs a sample as it stands. `give` is what the test reads from it. */
  const run = (code: string, made: Made, names: Record<string, unknown>, give: string) => {
    const fetch = (url: string, init?: RequestInit) => worker(url.replace("PUBLIC_KEY", made.key), { ...init, headers: { Origin: "https://game.example", ...(init?.headers as object) } });
    const given = { ...names, fetch, process: { env: { SCOREROOST_KEY: made.secret } } };
    return new Function(...Object.keys(given), `return (async () => {\n${code}\nreturn ${give};\n})();`)(...Object.values(given));
  };

  it("sets up, sends, publishes, answers and shows on a server", async () => {
    const setup = JSON.parse(/```json\n([\s\S]*?)```/.exec(guide("messages", SITE))![1]!);
    const made = await newApp("Guide", { ...setup, feedback: true, currencies: SETUP.currencies });
    await play(made, "u_1001");
    const [send, news, reply, own] = js("messages");
    expect(await run(send!, made, {}, "sent")).toMatchObject({ sent: 1 });
    expect(await run(news!, made, {}, "news")).toEqual({ id: 1 });
    const { id } = (await ask("POST", "/players/u_1001/feedback", made.secret, { kind: "idea", text: "More owls", occurred_at: new Date().toISOString() })).body;
    expect(await run(reply!, made, { feedbackId: id }, "said")).toEqual({ answered: expect.any(String) });
    const user = { id: "u_1001" };
    const [seen, left, taken, removed] = await run(own!, made, { user }, "[inbox, await readUpTo(inbox), await takeGift(inbox.messages[1].id), await deleteMessage(inbox.messages[1].id)]");
    expect([seen.unread, left, taken, removed]).toEqual([3, { unread: 0 }, { gift: COINS, again: false }, { removed: true }]);
  });

  it("shows the inbox in a game without a server", async () => {
    const made = await newApp("Guide in a game");
    const [keep, scores] = js("no_server");
    const code = `${keep}\n${scores}\n${js("messages")[4]}`;
    const names = { navigator: { language: "de-AT" }, give: (player: string) => tell(made, [player], { gift: COINS }) };
    const [none, player, seen, left, taken, removed, after] = await run(code, made, names, `await (async () => {
      const none = await myInbox();
      await join();
      await give(state.player);
      const seen = await myInbox();
      return [none, state.player, seen, await readInbox(seen), await takeInboxGift("messages", seen.messages[0].id), await deleteFromInbox(seen.messages[0].id), await myInbox()];
    })()`);
    expect(none).toEqual({ unread: 0, messages: [], news: [] });
    expect(player).toBeTruthy();
    expect(seen).toMatchObject({ unread: 1, messages: [{ title: "Hello", gift: COINS }] });
    expect([left, taken, removed, after.messages]).toEqual([{ unread: 0 }, { gift: COINS, again: false }, { removed: true }, []]);
  });
});
