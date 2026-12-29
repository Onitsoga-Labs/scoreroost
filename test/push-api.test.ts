import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import type { Role } from "../worker/gate";
import { guide } from "../worker/guide";
import { addOutsideKey } from "../worker/outside-keys";
import { REASONS } from "../worker/reasons";
import { Agent, Person, SITE, api, forgetKeys, liveApp, secretFor, studioOf, worker } from "./agent";
import { accountFile } from "./google";
import { browserAt, outside } from "./push-tools";
import { limitRows } from "./room";

/* Push through the calls of a server, of a game, of the pages and of an agent. test/push.test.ts and test/push-senders.test.ts have the engine, and test/reference.test.ts every refusal. Apple, Google and the browsers are a stand-in. All people, ids and tokens are made up. */

const SETUP = {
  currencies: [{ key: "coins", title: "Coins" }],
  goals: [{ key: "first-win", title: "First win", steps: [{ on: "win", count: 1 }], gives: [{ currency: "coins", amount: 5 }] }],
  languages: ["en", "de"],
  privacy_url: "https://game.example/privacy",
  messages: {
    inbox_days: 14,
    templates: [
      { key: "won", on: "goal.done", title: { en: "Well done", de: "Gut gemacht" }, text: { en: "{title}", de: "Geschafft: {title}" }, to: ["inbox", "push"], every_hours: 0 },
      { key: "your-turn", on: "server", title: "Your turn", text: "{rival} made a move.", to: ["inbox", "push"] },
    ],
    push: { quiet: null, a_day: 5, awaited_a_day: 10, news_a_day: 1, web: true, web_open: "https://game.example/" },
  },
};
const HELLO = { title: "Hello", text: "Snow levels are here." };
const DAY = 86_400_000;
const PROJECT = "made-up-game";
const phone = (n: number) => ({ yes: true, channel: "fcm", app: PROJECT, address: `made-up-phone-token-${n}`, language: "de", zone: "Europe/Berlin" });

const [ann, bob] = [new Person("ann@scoreroost.test"), new Person("bob@scoreroost.test")];
const page = api("/api/apps");
type Made = Awaited<ReturnType<typeof liveApp>>;
let keys = 0;
const ask = async (method: string, path: string, bearer?: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), "Content-Type": "application/json", "Idempotency-Key": `k${++keys}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const owner = async () => studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(ann.email).first<string>("id"))!);
async function newApp(name: string, setup: object | null = SETUP) {
  await env.DB.prepare("DELETE FROM verification WHERE identifier LIKE 'apps:%'").run(); // A full day of new apps.
  const made = await liveApp(await owner(), { name, origins: ["https://game.example"] });
  if (setup) expect((await ask("POST", "/setup", made.secret, setup)).body.saved).toBe(true);
  return made;
}
const play = async ({ secret }: Made, player: string) => expect((await ask("POST", "/events", secret, { player, occurred_at: new Date().toISOString(), actions: [{ name: "win" }] })).status).toBe(200);
const guestOf = async ({ key }: Made) => (await ask("POST", `/public/${key}/players`, undefined, {})).body as { player: string; secret: string };
const mine = ({ key }: Made, method: string, path: string, secret?: string, body?: unknown, headers?: Record<string, string>) => ask(method, `/public/${key}/push${path}`, secret, body, headers);
const role = async (name: Role) => env.DB.prepare("INSERT INTO member SELECT ?, id, ?, 0 FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind((await owner()).workspace, name, bob.email).run();
/** Lets the alarm run while the outside is the stand-in. Calls that nobody waits for go out in steps, so each is made due first. */
async function ring({ app }: Made) {
  await runInDurableObject(appObject(env, app), ({ store }) => void store.all("UPDATE push SET due = 0"));
  await runDurableObjectAlarm(appObject(env, app));
}
/** What Google was asked to show, without the calls that only sign in. */
const shown = (asked: ReturnType<typeof outside>) => asked.filter(({ url }) => url.includes("fcm.googleapis.com/v1")).map(({ body }) => JSON.parse(body.toString()).message);
const google = () => outside(({ url }) => (url.includes("oauth2") ? Response.json({ access_token: "made-up", expires_in: 3599, token_type: "Bearer" }) : url.includes("fcm.googleapis.com/v1") ? Response.json({ name: "x" }) : new Response(null, { status: 201 })));

beforeAll(async () => {
  await ann.signIn();
  await bob.signIn();
  await liveApp(await owner(), { name: "First" });
  expect(await addOutsideKey(env.DB, await owner(), { kind: "fcm", file: await accountFile() })).toHaveProperty("id");
});
afterEach(() => void vi.restoreAllMocks());

describe("a whole app from one setup file", () => {
  it("runs from the file to the last push", async () => {
    const asked = google();
    const made = await newApp("Whole push");
    const { secret, key, app } = made;
    // The file comes back as it was sent, and sending it again changes nothing.
    expect((await ask("GET", "/setup", secret)).body.messages).toMatchObject({ push: SETUP.messages.push, templates: SETUP.messages.templates });
    expect((await ask("POST", "/setup", secret, SETUP)).body.messages.result).toBe("same");

    // Nobody said anything yet. A player without a device hears nothing.
    await play(made, "u_ann");
    const at = "/players/u_ann/push";
    expect((await ask("GET", at, secret)).body).toEqual({ push: null, news: null, off: [], kinds: ["won", "your-turn", "direct", "news"], language: null, zone: null, devices: [] });
    expect((await ask("PUT", `${at}/devices`, secret, { ...phone(1), yes: undefined })).body).toEqual({ error: "push_needs_yes", message: REASONS.push_needs_yes });

    // The yes with the first phone, and the second question.
    const { id } = (await ask("PUT", `${at}/devices`, secret, phone(1))).body;
    expect((await ask("PUT", `${at}/devices`, secret, phone(1))).body).toEqual({ id }); // As at each start.
    expect((await ask("PUT", at, secret, { news: true })).body).toMatchObject({ push: true, news: true, language: "de", zone: "Europe/Berlin", devices: [{ id, channel: "fcm", app: PROJECT }] });
    expect(JSON.stringify((await ask("GET", at, secret)).body)).not.toContain("made-up-phone-token");
    expect((await ask("POST", "/push/test", secret, { player: "u_ann" })).body).toEqual({ results: [{ id, channel: "fcm", status: 200, reason: "sent" }] });
    // With a group it rings in that channel of the game, and without one in the default channel.
    expect((await ask("POST", "/push/test", secret, { player: "u_ann", group: "turns" })).body.results).toMatchObject([{ reason: "sent" }]);
    expect(shown(asked).slice(-2).map(({ android }) => android.notification.channel_id)).toEqual([undefined, "turns"]);
    expect((await ask("POST", "/push/test", secret, { player: "u_ann", group: "no spaces" })).body.error).toBe("bad_request");

    // A guest of the game in a browser, with the key of the copy.
    const guest = await guestOf(made);
    const open = (await ask("GET", `/public/${key}/push-key`)).body.key;
    expect(open).toMatch(/^[\w-]{87}$/);
    expect((await ask("GET", `/public/${key}/push-key`)).body.key).toBe(open); // From the cache.
    const web = (await mine(made, "PUT", "/devices", guest.secret, { yes: true, ...browserAt("whole"), language: "en", zone: "UTC" })).body;
    expect((await mine(made, "GET", "", guest.secret)).body).toMatchObject({ push: true, news: null, devices: [{ id: web.id, channel: "web" }] });

    // What the server sends rings in the language of each player, and the text of the app too.
    asked.length = 0;
    const turn = { players: ["u_ann", guest.player], template: "your-turn", values: { rival: "Your rival" }, key: "game-41", awaited: true };
    expect((await ask("POST", "/messages", secret, turn)).body.sent).toBe(2);
    await ring(made);
    expect(shown(asked)).toMatchObject([{ token: phone(1).address, notification: { title: "Your turn", body: "Your rival made a move." }, data: { kind: "server" } }]);
    expect(asked.filter(({ url }) => url.includes("mozilla"))).toHaveLength(1);
    asked.length = 0;
    await play(made, "u_bea");
    await ask("PUT", "/players/u_bea/push/devices", secret, phone(2));
    await ask("POST", "/messages", secret, { players: ["u_bea"], message: { title: "Hi", text: "One for you." }, push: true });
    await ring(made);
    expect(shown(asked)).toMatchObject([{ token: phone(2).address, notification: { title: "Hi" }, data: { kind: "direct" } }]);

    // News rings for the one who said yes twice, and one a day.
    asked.length = 0;
    const news = { message: HELLO, ends: new Date(Date.now() + 5 * DAY).toISOString(), push: {} };
    expect(await page(ann, "GET", `/${app.id}/push/reach`)).toEqual({ status: 200, body: { players: 1, devices: 1 } });
    expect((await ask("POST", "/news", secret, news)).body).toEqual({ id: 1 });
    expect((await ask("POST", "/news", secret, news)).body.error).toBe("too_many_news_pushes");
    await runDurableObjectAlarm(appObject(env, app));
    expect(shown(asked)).toMatchObject([{ token: phone(1).address, notification: { title: "Hello" }, data: { kind: "news", news: "1" } }]);

    // What was opened, without who. A signal of the browser is a no.
    expect((await mine(made, "POST", "/opened", guest.secret, { kind: "server" })).body).toEqual({ counted: true });
    expect((await mine(made, "POST", "/opened", guest.secret, { news: 1 })).body).toEqual({ counted: true });
    for (const no of ["DNT", "Sec-GPC"]) expect((await mine(made, "POST", "/opened", guest.secret, { news: 1 }, { [no]: "1" })).body).toEqual({ counted: false });
    const { days } = (await ask("GET", "/push/stats?days=1", secret)).body;
    expect(Object.fromEntries(days.map(({ kind, sent, opened }: any) => [kind, [sent, opened]]))).toEqual({ direct: [1, 0], news: [1, 1], server: [2, 1], test: [2, 0] });
    expect(await page(ann, "GET", `/${app.id}/push`)).toEqual({ status: 200, body: { on: true, days, keys: expect.arrayContaining([{ channel: "web", names: [], wrong: null }, { channel: "fcm", names: [PROJECT], wrong: null }]) } });

    // One text off, the news off, and then all of it. The copy of the player has no trace of the phone any more.
    expect((await ask("PUT", at, secret, { off: ["your-turn"] })).body.off).toEqual(["your-turn"]);
    asked.length = 0;
    expect((await ask("POST", "/messages", secret, turn)).body).toMatchObject({ sent: 1, off: ["u_ann"] });
    await ring(made);
    expect(shown(asked)).toEqual([]);
    expect((await ask("PUT", at, secret, { news: false })).body).toMatchObject({ push: true, news: false });
    expect((await ask("PUT", at, secret, { push: false })).body).toMatchObject({ push: false, news: false, language: null, zone: null, devices: [] });
    expect((await ask("GET", "/players/u_ann", secret)).body).not.toHaveProperty("push_devices");
    expect((await ask("POST", "/push/test", secret, { player: "u_ann" })).body).toEqual({ results: [] });
    expect((await mine(made, "DELETE", `/devices/${web.id}`, guest.secret)).body).toEqual({ removed: true });
    expect((await mine(made, "DELETE", `/devices/${web.id}`, guest.secret)).body).toEqual({ removed: false });
  });
});

describe("whose devices they are", () => {
  it("opens for the right key only", async () => {
    google();
    const [made, other] = [await newApp("Mine"), await newApp("Theirs")];
    for (const one of [made, other]) await play(one, "u_1");
    const { id } = (await ask("PUT", "/players/u_1/push/devices", made.secret, phone(3))).body;
    // Another app has a player of the same id, and another player of this app has no device.
    expect((await ask("GET", "/players/u_1/push", other.secret)).body.devices).toEqual([]);
    expect((await ask("DELETE", `/players/u_1/push/devices/${id}`, other.secret)).body).toEqual({ removed: false });
    expect((await ask("POST", "/push/test", other.secret, { player: "u_1", device: id })).body).toEqual({ results: [] });
    await play(made, "u_2");
    expect((await ask("DELETE", `/players/u_2/push/devices/${id}`, made.secret)).body).toEqual({ removed: false });
    for (const wrong of [undefined, "sr_sk_nothing", made.key]) expect((await ask("GET", "/players/u_1/push", wrong)).status).toBe(401);
    for (const kind of ["send", "read"] as const) {
      const key = await secretFor(await owner(), made.app, kind);
      for (const [method, path] of [["GET", "/players/u_1/push"], ["PUT", "/players/u_1/push"], ["PUT", "/players/u_1/push/devices"], ["DELETE", `/players/u_1/push/devices/${id}`], ["POST", "/push/test"]] as const)
        expect((await ask(method, path, key, method === "GET" || method === "DELETE" ? undefined : {})).body.error).toBe(kind === "send" ? "key_only_sends" : "key_only_reads");
      expect((await ask("GET", "/push/stats", key)).status).toBe(kind === "read" ? 200 : 403);
      // The copy of a player names no device to a key that only reads.
      if (kind === "read") expect((await ask("GET", "/players/u_1", key)).body).not.toHaveProperty("push_devices");
    }
    expect((await ask("GET", "/players/u_1/push", made.secret)).body.devices).toMatchObject([{ id }]);
  });

  it("opens in a game with the player's own secret only", async () => {
    const [made, other] = [await newApp("Game"), await newApp("Other game")];
    const [one, two, stranger] = [await guestOf(made), await guestOf(made), await guestOf(other)];
    const { id } = (await mine(made, "PUT", "/devices", one.secret, { yes: true, ...browserAt("own"), zone: "UTC" })).body;
    const { token } = (await ask("POST", "/player-tokens", made.secret, { player: one.player })).body;
    for (const wrong of [undefined, stranger.secret, made.secret, token])
      for (const [method, path, body] of [["GET", "", undefined], ["PUT", "", { push: false }], ["PUT", "/devices", { yes: true, ...browserAt("x"), zone: "UTC" }], ["DELETE", `/devices/${id}`, undefined], ["POST", "/opened", { kind: "direct" }]] as const)
        expect(await mine(made, method, path, wrong, body)).toMatchObject({ status: 401, body: { error: "bad_player_secret" } });
    expect((await mine(made, "DELETE", `/devices/${id}`, two.secret)).body).toEqual({ removed: false });
    // Nobody tests from a game or reads the counts, and the player is never read from the body.
    expect((await mine(made, "POST", "/test", one.secret, { player: two.player })).status).toBe(404);
    expect((await mine(made, "GET", "/stats", one.secret)).status).toBe(404);
    expect((await mine(made, "PUT", "", two.secret, { push: false, player: one.player })).body.error).toBe("bad_request");
    expect((await mine(made, "GET", "", one.secret)).body.devices).toMatchObject([{ id }]);
    // Who signs in on the same browser takes it over.
    expect((await mine(made, "PUT", "/devices", two.secret, { yes: true, ...browserAt("own"), zone: "UTC" })).body).toEqual({ id });
    expect((await mine(made, "GET", "", one.secret)).body.devices).toEqual([]);
  });

  it("says what to do about a device that can't ring", async () => {
    const [made, plain] = [await newApp("Wrong"), await newApp("No browsers", { messages: { push: {} } })];
    await play(made, "u_1");
    await play(plain, "u_1");
    const add = async (one: Made, more: object) => (await ask("PUT", "/players/u_1/push/devices", one.secret, { ...phone(9), ...more })).body;
    expect(await add(made, { app: "someone-elses" })).toEqual({ error: "unknown_push_app", message: REASONS.unknown_push_app });
    expect(await add(made, { ...browserAt("x", "evil.example"), app: undefined })).toEqual({ error: "bad_push_address", message: REASONS.bad_push_address });
    expect(await add(plain, { ...browserAt("x"), app: undefined })).toMatchObject({ error: "unknown_push_app", message: expect.stringContaining("turn on `web`") });
    expect((await ask("GET", `/public/${plain.key}/push-key`)).body).toEqual({ error: "part_off", part: "push", message: expect.stringContaining("Turn on `web` in `messages.push`") });
    expect((await ask("GET", `/public/${(await newApp("Nothing", null)).key}/push-key`)).body).toEqual({ error: "part_off", part: "push", message: REASONS.part_off });
  });
});

describe("a no", () => {
  const no = { push: false };
  it("goes through in an app that is closed, and a yes does not", async () => {
    const made = await newApp("Closed");
    await play(made, "u_1");
    const guest = await guestOf(made);
    const { id } = (await ask("PUT", "/players/u_1/push/devices", made.secret, phone(4))).body;
    const web = (await mine(made, "PUT", "/devices", guest.secret, { yes: true, ...browserAt("closed"), zone: "UTC" })).body.id;
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(made.app.id).run();
    forgetKeys();
    for (const [body, path] of [[{ push: true }, ""], [{ language: "fr" }, ""], [phone(5), "/devices"]] as const) {
      expect((await ask("PUT", `/players/u_1/push${path}`, made.secret, body)).body.error).toBe("suspended");
      expect((await mine(made, "PUT", path, guest.secret, body)).body.error).toBe("suspended");
    }
    expect((await ask("GET", "/players/u_1/push", made.secret)).body.devices).toHaveLength(1);
    expect((await ask("PUT", "/players/u_1/push", made.secret, { off: ["won"] })).body.off).toEqual(["won"]);
    expect((await ask("DELETE", `/players/u_1/push/devices/${id}`, made.secret)).body).toEqual({ removed: true });
    expect((await mine(made, "DELETE", `/devices/${web}`, guest.secret)).body).toEqual({ removed: true });
    expect((await ask("PUT", "/players/u_1/push", made.secret, no)).body.push).toBe(false);
    expect((await mine(made, "PUT", "", guest.secret, no)).body.push).toBe(false);
  });

  it("goes through where push is off, a share is used up or a limit is full", async () => {
    const made = await newApp("Full push");
    await play(made, "u_1");
    const guest = await guestOf(made);
    const start = async () => {
      expect((await ask("PUT", "/players/u_1/push", made.secret, { push: true, news: true })).body.push).toBe(true);
      expect((await mine(made, "PUT", "", guest.secret, { push: true, news: true })).body.push).toBe(true);
    };
    const stop = async () => {
      expect((await ask("PUT", "/players/u_1/push", made.secret, no)).body).toMatchObject({ push: false });
      expect((await mine(made, "PUT", "", guest.secret, no)).body).toMatchObject({ push: false });
    };
    await start();
    const used = (n: number) => runInDurableObject(appObject(env, made.app), ({ store }) => void store.all("INSERT INTO usage_day (day, messages, open_social) VALUES (?1, ?2, ?2) ON CONFLICT DO UPDATE SET messages = ?2, open_social = ?2", new Date().toISOString().slice(0, 10), n));
    await used(1e9);
    const late = await worker(`${SITE}/v1/players/u_1/push/devices`, { method: "PUT", headers: { Authorization: `Bearer ${made.secret}` }, body: JSON.stringify(phone(6)) });
    expect([late.status, await late.json()]).toEqual([429, { error: "share_used", part: "messages", message: REASONS.share_used }]);
    expect(Number(late.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await mine(made, "PUT", "/devices", guest.secret, { yes: true, ...browserAt("late"), zone: "UTC" })).body.error).toBe("games_share_used");
    await stop();
    await used(0);
    await start();
    await limitRows(made.app.id, 0);
    expect((await ask("PUT", "/players/u_1/push", made.secret, { push: true })).body.error).toBe("over_budget");
    await stop();
    await limitRows(made.app.id, 1e9);
    await start();
    expect((await ask("POST", "/setup", made.secret, { messages: { push: null } })).body.saved).toBe(true);
    expect((await ask("PUT", "/players/u_1/push", made.secret, { push: true })).body).toMatchObject({ error: "part_off", part: "push" });
    expect((await ask("PUT", "/players/u_1/push/devices", made.secret, phone(7))).body).toMatchObject({ error: "part_off", part: "push" });
    await stop();
  });
});

describe("the pages", () => {
  it("let everybody read the counts, a member ask how many news reaches, and an admin ring", async () => {
    google();
    const made = await newApp("Roles");
    await play(made, "u_secret_player");
    await ask("PUT", "/players/u_secret_player/push/devices", made.secret, phone(8));
    const at = `/${made.app.id}/push`;
    const tries = async (who: Person) => {
      const said = [await page(who, "GET", at), await page(who, "GET", `${at}/reach`), await page(who, "POST", `${at}/test`, { player: "u_secret_player" })];
      return said.map(({ status, body }) => body.error ?? status);
    };
    expect(await tries(bob)).toEqual(["no_app", "no_app", "no_app"]);
    await role("viewer");
    expect(await tries(bob)).toEqual([200, "not_allowed", "not_allowed"]);
    await role("member");
    expect(await tries(bob)).toEqual([200, 200, "not_allowed"]);
    await env.DB.prepare("DELETE FROM member WHERE user = (SELECT id FROM user WHERE email = ?) AND role = 'member'").bind(bob.email).run();
    expect(await tries(ann)).toEqual([200, 200, 200]);
    expect((await page(ann, "POST", `${at}/test`, { player: "u_secret_player", app: "x" })).status).toBe(400);
    expect((await page(ann, "POST", `${at}/test`, { player: "nobody" })).body.error).toBe("no_player");
    // The trail says that somebody rang, and not on whose phone.
    const { results } = await env.DB.prepare("SELECT * FROM trail WHERE app = ? AND what LIKE 'push.%'").bind(made.app.id).all();
    expect(results.length).toBeGreaterThan(0);
    expect(JSON.stringify(results)).not.toMatch(/u_secret|made-up-phone/);
    expect(JSON.stringify((await page(ann, "GET", at)).body)).not.toMatch(/u_secret|made-up-phone|PRIVATE|gserviceaccount/);
  });
});

describe("news that rings", () => {
  it("is published by an owner or an admin, and a member keeps it as a draft", async () => {
    const made = await newApp("Ringing news");
    const at = `/${made.app.id}/news`;
    const news = { message: HELLO, ends: new Date(Date.now() + DAY).toISOString() };
    await role("member");
    const tries = async (who: Person, path: string, more: object, id?: number) => { const { status, body } = await page(who, "POST", `${at}${path}`, { ...(id && { id }), news: { ...news, ...more } }); return body.error ?? status; };
    expect([await tries(bob, "", { push: {} }), await tries(bob, "", {}), await tries(bob, "/save", { push: {} })]).toEqual(["not_allowed", 200, 200]);
    expect(await tries(bob, "", { push: {} }, 2)).toBe("not_allowed");
    expect(await tries(ann, "", { push: {} }, 2)).toBe(200);
    await env.DB.prepare("DELETE FROM member WHERE user = (SELECT id FROM user WHERE email = ?) AND role = 'member'").bind(bob.email).run();
  });
});

describe("an agent", () => {
  it("changes nothing of push once it is on, and may send what is saved", async () => {
    const made = await newApp("Agent push settings");
    const agent = new Agent();
    await agent.ask(ann);
    const { push } = SETUP.messages;
    const save = async (push: object | null) => (await agent.use("save_setup", { app: made.app.id, messages: { push } })).body;
    for (const more of [{ quiet: { from: "01:00", to: "02:00" } }, { a_day: 10 }, { news_a_day: 3 }, { web: false }, { web_open: "https://elsewhere.example/" }]) expect(await save({ ...push, ...more })).toMatchObject({ error: "not_allowed", message: expect.stringContaining("on the Push page") });
    expect(await save(push)).toMatchObject({ saved: true });
    // Off would delete the devices of all players.
    const off = { error: "not_allowed", message: expect.stringContaining("on the Push page") };
    expect(await save(null)).toMatchObject(off);
    expect((await agent.use("save_setup", { app: made.app.id, messages: null })).body).toMatchObject(off);
    expect((await ask("GET", "/setup", made.secret)).body.messages.push).toEqual(push);
    expect((await ask("POST", "/setup", made.secret, { messages: { push: null } })).body.saved).toBe(true);
    expect(await save(null)).toMatchObject({ saved: true }); // Nothing is on, so nothing goes.
    expect((await agent.use("save_setup", { app: made.app.id, messages: null })).body).toMatchObject({ saved: true });
  });

  it("sees whether push is on, its keys and counts, and no player, device or key", async () => {
    google();
    const made = await newApp("Agent push stats");
    await play(made, "u_secret_player");
    const { id } = (await ask("PUT", "/players/u_secret_player/push/devices", made.secret, phone(10))).body;
    await ask("POST", "/push/test", made.secret, { player: "u_secret_player" });
    const agent = new Agent();
    await agent.ask(ann);
    const said = await agent.use("push_stats", { app: made.app.id });
    expect(said.body).toMatchObject({ on: true, keys: expect.arrayContaining([{ channel: "fcm", names: [PROJECT], wrong: null }]), days: [{ kind: "test", sent: 1 }] });
    for (const { text } of [said, await agent.use("get_status", { app: made.app.id }), await agent.use("get_setup", { app: made.app.id })]) for (const secret of ["u_secret_player", id, "made-up-phone", "PRIVATE", "gserviceaccount"]) expect(text).not.toContain(secret);
    const off = await newApp("Agent push off", null);
    expect((await agent.use("push_stats", { app: off.app.id })).body).toMatchObject({ on: false, days: [], next: expect.stringContaining("Ask the person to turn it on") });
    expect((await agent.use("guide", { topic: "push" })).text).toContain("Steam has no push");
  });
});

describe("the code of the guide", () => {
  const blocks = (topic: "push" | "no_server", language: string) => [...guide(topic, SITE).matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, "g"))].map(([, code]) => code!);
  /** Runs a sample as it stands. `give` is what the test reads from it. */
  const run = (code: string, made: Made, names: Record<string, unknown>, give: string) => {
    const fetch = (url: string, init?: RequestInit) => worker(url.replace("PUBLIC_KEY", made.key), { ...init, headers: { Origin: "https://game.example", ...(init?.headers as object) } });
    const given = { ...names, fetch, process: { env: { SCOREROOST_KEY: made.secret } } };
    return new Function(...Object.keys(given), `return (async () => {\n${code}\nreturn ${give};\n})();`)(...Object.values(given));
  };
  const guideApp = async (name: string) => newApp(name, { ...SETUP, ...JSON.parse(blocks("push", "json")[0]!) });

  it("sets up, keeps a device, rings and tests on a server", async () => {
    const asked = google();
    const made = await guideApp("Guide push");
    await play(made, "u_1001");
    const [, server, rings, tests] = blocks("push", "js") as [string, string, string, string];
    const [added, chosen, removed] = await run(server, made, { user: { id: "u_1001" } }, `[await addDevice(${JSON.stringify(phone(11))}), await choosePush({ news: true }), await removeDevice("${"A".repeat(32)}")]`);
    expect(chosen).toMatchObject({ push: true, news: true, devices: [{ id: added.id }] });
    expect(removed).toEqual({ removed: false });
    expect(await run(rings, made, {}, "sent")).toMatchObject({ sent: 1 });
    expect(await run(tests, made, {}, "test")).toEqual({ results: [{ id: added.id, channel: "fcm", status: 200, reason: "sent" }] });
    expect(shown(asked)).toHaveLength(1);
    expect((await run(server, made, { user: { id: "u_1001" } }, "await choosePush({ push: false }).then(pushOf)")).devices).toEqual([]);
  });

  it("asks, registers and stops in a web game", async () => {
    const made = await guideApp("Guide web push");
    const web = browserAt("guide");
    const subscribed: any[] = [];
    let says = "granted";
    const page = { PushManager: class {}, Notification: { get permission() { return says; }, requestPermission: async () => says } };
    const registration = { pushManager: { subscribe: async (how: object) => (subscribed.push(how), { toJSON: () => ({ endpoint: web.address, expirationTime: null, keys: web.keys }) }) } };
    const files: string[] = [];
    let disk: unknown;
    const names = {
      window: page, Notification: page.Notification,
      navigator: { language: "en", serviceWorker: { register: async (file: string) => void files.push(file), ready: Promise.resolve(registration) } },
      load: async () => disk, save: async (value: unknown) => void (disk = structuredClone(value)),
      refuse: () => void (says = "denied"), allow: () => void (says = "granted"),
    };
    // Without the browser's yes nothing is stored, and without a player nobody is asked.
    const [early, refused, before, on, after, off] = await run(`${blocks("no_server", "js")[1]}\n${blocks("push", "js")[0]}`, made, names, `await (async () => {
      const early = await turnPushOn("en");
      await join();
      refuse();
      const refused = await turnPushOn("en");
      const before = await myPush();
      allow();
      const on = await turnPushOn("de", true);
      await keepPush("de");
      const after = await myPush();
      return [early, refused, before, on, after, await choosePush({ push: false })];
    })()`);
    expect([early, refused, on]).toEqual([false, false, true]);
    expect(before).toMatchObject({ push: null, devices: [] });
    expect(after).toMatchObject({ push: true, news: true, language: "de", devices: [{ channel: "web" }] });
    expect(off).toMatchObject({ push: false, news: false, devices: [] });
    expect([files, subscribed]).toEqual([["/push-worker.js", "/push-worker.js"], Array(2).fill({ userVisibleOnly: true, applicationServerKey: (await ask("GET", `/public/${made.key}/push-key`)).body.key })]);
  });
});
