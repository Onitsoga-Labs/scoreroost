import { createHash, randomBytes } from "node:crypto";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { addAgentKey } from "../worker/agent-keys";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { addCopyKey } from "../worker/copies";
import type { Role } from "../worker/gate";
import { addOutsideKey } from "../worker/outside-keys";
import { sealSteamKey } from "../worker/public-keys";
import { savePlayClient } from "../worker/sign-in-ids";
import { Agent, Person, SITE, call, studioOf } from "./agent";
import { png } from "./picture-files";

/* What an agent does with the settings of a studio and of its apps: worker/agent-settings.ts. */

const STEAM_KEY = "0123456789abcdef0123456789ABCDEF"; // Made up.
const PLAY_SECRET = "made-up-secret-of-a-game";
const GOOGLE = "123456789-abcdefghij1234567890.apps.googleusercontent.com";
const EMAIL = "push@made-up-game.iam.gserviceaccount.com";

const pem = (bytes: ArrayBuffer) => `-----BEGIN ${"PRIVATE"} KEY-----\n${Buffer.from(bytes).toString("base64").replace(/.{64}/g, "$&\n")}\n-----END ${"PRIVATE"} KEY-----\n`;
let p8: string, rsa: string;
beforeAll(async () => {
  await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('sign_ups_per_day', '100')").run();
  const [ec, other] = (await Promise.all([
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]),
    crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]),
  ])) as [CryptoKeyPair, CryptoKeyPair];
  [p8, rsa] = (await Promise.all([ec, other].map(async ({ privateKey }) => pem((await crypto.subtle.exportKey("pkcs8", privateKey)) as ArrayBuffer)))) as [string, string];
});

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const all = async <T = Record<string, unknown>>(query: string, ...values: unknown[]) => (await env.DB.prepare(query).bind(...values).all<T>()).results;
const idOf = async (who: Person) => (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
/** The lines of the change log, without those about agents themselves. */
const lines = (workspace: string) => all<{ what: string; via: string | null }>("SELECT what, via FROM trail WHERE workspace = ? AND what NOT GLOB 'agent.*' ORDER BY id", workspace);

let n = 0;
type Made = { who: Person; actor: Actor; agent: Agent; client: string };
/** A person who owns a studio, with an agent that may manage it. */
async function owner(): Promise<Made> {
  const who = new Person(`settings-${++n}@scoreroost.test`);
  await who.signIn();
  const actor = await studioOf(env.DB, await idOf(who));
  const agent = new Agent("Settings agent");
  await agent.ask(who, { manage: true });
  return { who, actor, agent, client: agent.store.client.client_id };
}
/** Somebody else in that studio, with their agent. */
async function joined(workspace: string, role: Role, manage = true) {
  const who = new Person(`settings-${++n}@scoreroost.test`, false);
  await who.signIn();
  await run("INSERT INTO member VALUES (?, ?, ?, 0)", workspace, await idOf(who), role);
  const agent = new Agent("Another agent");
  await agent.ask(who, { manage });
  return { who, agent };
}
/** An agent key of the owner, and what a tool says to it. */
async function withKey(actor: Actor) {
  const key = `sr_ak_${randomBytes(32).toString("base64url")}`;
  await addAgentKey(env.DB, actor, { name: "nightly job", write: true, days: 30, prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex") });
  return async (tool: string, input: object) => {
    const text = await (await call(key, "tools/call", { name: tool, arguments: input })).text();
    return JSON.parse(JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text).result.content[0].text) as { error?: string };
  };
}
/** A studio with one of each thing that can be taken away. */
async function full() {
  const made = await owner();
  const { workspace } = made.actor;
  const app = (await createApp(env.DB, made.actor, "Puzzle"))!;
  const add = async (sent: Parameters<typeof addOutsideKey>[2]) => ((await addOutsideKey(env.DB, made.actor, sent)) as { id: string }).id;
  const apple = await add({ kind: "apns", key_id: "ABC123DEFG", team: "TEAM123456", bundles: ["com.example.game"], key: p8 });
  const file = JSON.stringify({ type: "service_account", project_id: "made-up-game", private_key: rsa, client_email: EMAIL });
  const firebase = await add({ kind: "fcm", file });
  const browser = await add({ kind: "web_push", app: app.id });
  await run("INSERT INTO steam_app (workspace, steam_app, sealed, created) VALUES (?, 480, ?, 0)", workspace, sealSteamKey(workspace, 480, STEAM_KEY));
  await savePlayClient(env.DB, made.actor, GOOGLE, PLAY_SECRET);
  return { ...made, app, apple, firebase, browser };
}
const keysLeft = async (workspace: string) => (await all<{ kind: string }>("SELECT kind FROM outside_key WHERE workspace = ? ORDER BY kind", workspace)).map(({ kind }) => kind);

describe("get_studio", () => {
  it("shows an owner what is set, without a person, an address or a secret", async () => {
    const { actor, agent, app, apple, firebase, browser, who } = await full();
    const member = await joined(actor.workspace, "member");
    await run("INSERT INTO invite (hash, workspace, email, role, created_by, created, expires) VALUES (?, ?, 'invited@scoreroost.test', 'member', ?, 0, ?)", "h".repeat(64), actor.workspace, actor.user, Date.now() + 60_000);
    await addCopyKey(env, actor, { prefix: "sr_ck_AAAAAA", hash: "c".repeat(64) }, () => {});
    await run("UPDATE workspace SET google_clients = ? WHERE id = ?", JSON.stringify([GOOGLE]), actor.workspace);

    const { body, text } = await agent.use("get_studio");
    expect(body).toEqual({
      name: "My studio", role: "owner", apps: 1, in_the_app: expect.stringContaining("Studio settings"),
      logo: null, viewer_messages: false, sign_in: { google: [GOOGLE], apple: [] }, play_games: [GOOGLE], steam: [{ app_id: 480, app: null }],
      store_keys: expect.any(Array), people: 2, open_invites: 1, agents: 2, copy_keys: 1,
    });
    expect(body.store_keys.sort((a: { kind: string }, b: { kind: string }) => a.kind.localeCompare(b.kind))).toEqual([
      { id: apple, kind: "apns", app: null, key_id: "ABC123DEFG", team: "TEAM123456", bundles: ["com.example.game"], wrong: null },
      { id: firebase, kind: "fcm", app: null, project: "made-up-game", wrong: null },
      { id: browser, kind: "web_push", app: app.id, wrong: null },
    ]);
    for (const secret of [EMAIL, "@scoreroost.test", STEAM_KEY, PLAY_SECRET, "PRIVATE", who.email, actor.user, "sr_ck_"]) expect(text, secret).not.toContain(secret);

    // Who may only read and set up boards gets the name, their role and a number.
    expect((await member.agent.use("get_studio")).body).toEqual({ name: "My studio", role: "member", apps: 1, in_the_app: expect.any(String) });
  });
});

describe("save_studio", () => {
  it("asks before what reaches players or limits, saves then, and the change log names the agent", async () => {
    const { actor, agent, client } = await owner();
    const before = (await lines(actor.workspace)).length;
    const change = { name: "Moon Games", viewer_messages: true, limits: { rows_written: 5000 }, sign_in: { google: [GOOGLE], was: { google: [], apple: [] } } };
    const first = await agent.use("save_studio", change);
    expect(first.body).toMatchObject({ error: "ask_first" });
    for (const said of ["Every viewer of the studio My studio", "rows_written 5000 a day (it has no own number)", `google:${GOOGLE}`]) expect(first.body.ask).toContain(said);
    expect(await env.DB.prepare("SELECT name, viewer_messages, google_clients, own_limits FROM workspace WHERE id = ?").bind(actor.workspace).first()).toEqual({ name: "My studio", viewer_messages: 0, google_clients: "[]", own_limits: null });

    const saved = await agent.use("save_studio", { ...change, person_agreed: true });
    expect(saved.body).toMatchObject({ saved: ["name", "viewer_messages", "limits", "sign_in"], name: "Moon Games", viewer_messages: true, sign_in: { google: [GOOGLE], apple: [] }, limits: { rows_written: "5000 a day" } });
    expect((await lines(actor.workspace)).slice(before)).toEqual([
      { what: "workspace.rename", via: client },
      { what: "studio.viewers_on", via: client },
      { what: "studio.limits", via: client },
      { what: `studio.sign_in +google:${GOOGLE}`, via: client },
    ]);

    // Nothing to ask: a new name, the messages closed again, and the same limits once more.
    expect((await agent.use("save_studio", { viewer_messages: false, limits: { rows_written: 5000 } })).body).toMatchObject({ saved: ["viewer_messages"], viewer_messages: false });
    // Only what changes is sent: the other number stays.
    expect((await agent.use("save_studio", { limits: { rows_read: 9000 }, person_agreed: true })).body.limits).toEqual({ rows_written: "5000 a day", rows_read: "9000 a day" });
    expect((await agent.use("save_studio", { limits: { rows_read: null } })).body.ask).toContain("rows_read loses its own number (9000 a day)");
    expect((await agent.use("save_studio", { limits: { rows_read: null }, person_agreed: true })).body.limits).toEqual({ rows_written: "5000 a day" });
    expect((await agent.use("save_studio", { limits: null, person_agreed: true })).body.limits).toEqual({});
    // A list takes the place of the old one, so what leaves it is named.
    const was = { google: [GOOGLE], apple: [] };
    expect((await agent.use("save_studio", { sign_in: { google: [], was } })).body.ask).toContain(`stop at once: google:${GOOGLE}`);
    // The person added an id after the agent had read the list. A yes to the old question doesn't take it away.
    await run("UPDATE workspace SET apple_clients = '[\"com.example.game\"]' WHERE id = ?", actor.workspace);
    expect((await agent.use("save_studio", { sign_in: { google: [], was }, person_agreed: true })).body.error).toBe("sign_in_ids_changed");
    // A drawing as the logo, and none again.
    expect((await agent.use("save_studio", { logo: "leaf" })).body).toMatchObject({ saved: ["logo"], logo: "leaf" });
    expect((await agent.use("save_studio", { logo: null })).body).toMatchObject({ saved: ["logo"], logo: null });
  });

  it("takes keys away after one question that says what stops", async () => {
    const { actor, agent, client, apple, firebase, browser } = await full();
    const remove = [
      ...[apple, firebase, browser].map((id) => ({ kind: "store_key", id })),
      { kind: "steam", id: 480 },
      { kind: "play_games", id: GOOGLE },
    ];
    const { body } = await agent.use("save_studio", { remove });
    expect(body.error).toBe("ask_first");
    for (const said of ["Apple push key ABC123DEFG", "Firebase key of made-up-game", "push in browsers of the app Puzzle", "Steam App ID 480", GOOGLE]) expect(body.ask).toContain(said);
    expect(await keysLeft(actor.workspace)).toEqual(["apns", "fcm", "web_push"]);
    const before = (await lines(actor.workspace)).length;

    const saved = (await agent.use("save_studio", { remove, person_agreed: true })).body;
    expect(saved).toMatchObject({ saved: [`remove store_key ${apple}`, `remove store_key ${firebase}`, `remove store_key ${browser}`, "remove steam 480", `remove play_games ${GOOGLE}`], store_keys: [], steam: [], play_games: [] });
    expect(await keysLeft(actor.workspace)).toEqual([]);
    const after = (await lines(actor.workspace)).slice(before);
    expect(after).toHaveLength(5);
    expect(after.every(({ via }) => via === client)).toBe(true);
  });

  it("refuses without the permission, the right, or a thing that is there", async () => {
    const { actor, agent, who, apple } = await full();
    const other = await full();
    const unmanaged = new Agent();
    await unmanaged.ask(who);
    expect((await unmanaged.use("save_studio", { name: "No" })).body.error).toBe("not_managing");
    expect((await (await joined(actor.workspace, "member")).agent.use("save_studio", { name: "No" })).body.error).toBe("not_allowed");
    expect((await (await withKey(actor))("save_studio", { name: "No" })).error).toBe("not_managing");
    expect((await agent.use("save_studio", {})).body.error).toBe("bad_request");
    // A key of another studio is as unknown as one that is not there, and nothing is asked about it.
    for (const remove of [{ kind: "store_key", id: other.apple }, { kind: "steam", id: 481 }, { kind: "play_games", id: "nope" }]) {
      expect((await agent.use("save_studio", { remove: [remove], person_agreed: true })).body, remove.kind).toMatchObject({ error: "bad_request", message: expect.stringContaining("get_studio") });
    }
    await run("UPDATE workspace SET state = 'closing' WHERE id = ?", actor.workspace);
    expect((await agent.use("save_studio", { remove: [{ kind: "store_key", id: apple }], person_agreed: true })).body.error).toBe("studio_closing");
    expect(await keysLeft(actor.workspace)).toEqual(["apns", "fcm", "web_push"]);
    expect(await keysLeft(other.actor.workspace)).toEqual(["apns", "fcm", "web_push"]);
  });
});

describe("save_app", () => {
  const appRow = (app: App) => env.DB.prepare("SELECT name, logo, banner, limits_json FROM app WHERE id = ?").bind(app.id).first();

  it("sets the name, the logo, the banner, the limits and the keys for browsers, and says what is saved", async () => {
    const { who, actor, agent, client } = await owner();
    const app = (await createApp(env.DB, actor, "Puzzle"))!;
    const upload = await who.open(`${SITE}/api/apps/${app.id}/pictures/banner`, { method: "POST", body: png(1200, 400), headers: { Origin: SITE, "Sec-Fetch-Mode": "cors" } });
    const { banner } = await upload.json<{ banner: string }>();
    const before = (await lines(actor.workspace)).length;

    const change = { app: app.id, name: "Puzzle Two", logo: "leaf", banner, limits: { rows_written: 9000 }, browser_push: true };
    const first = await agent.use("save_app", change);
    expect(first.body).toMatchObject({ error: "ask_first", ask: expect.stringContaining("Change the spending limits of the app Puzzle: rows_written 9000 a day") });
    expect(await appRow(app)).toMatchObject({ name: "Puzzle", logo: null, banner: null, limits_json: null });

    const saved = await agent.use("save_app", { ...change, person_agreed: true });
    expect(saved.body).toEqual({ saved: ["limits", "name", "logo", "banner", "browser_push"], name: "Puzzle Two", logo: "leaf", banner, steam: { app_id: null, state: "off", until: null, players_said_yes: 0 }, browser_push_keys: true, limits: { rows_written: "9000 a day" } });
    const added = (await lines(actor.workspace)).slice(before);
    expect(added.map(({ what }) => what.split(" ")[0])).toEqual(["app.limits", "app.change", "app.logo", "app.banner", "outside_key.add"]);
    expect(added.every(({ via }) => via === client)).toBe(true);

    // The keys that are there stay, and both pictures can go again.
    const again = await agent.use("save_app", { app: app.id, logo: null, banner: null, browser_push: true });
    expect(again.body).toMatchObject({ saved: ["logo", "banner"], logo: null, banner: null, browser_push_keys: true });
    expect(await keysLeft(actor.workspace)).toEqual(["web_push"]);
  });

  it("asks before it connects or disconnects Steam", async () => {
    const { actor, agent, client, app } = await full();
    const connect = { app: app.id, steam: { connect: 480 } };
    expect((await agent.use("save_app", connect)).body).toMatchObject({ error: "ask_first", ask: expect.stringContaining("Puzzle with Steam App ID 480") });
    expect((await agent.use("save_app", { ...connect, person_agreed: true })).body).toMatchObject({ saved: ["steam"], steam: { app_id: 480, state: "on" } });
    expect((await agent.use("get_studio")).body.steam).toEqual([{ app_id: 480, app: app.id }]);
    // Again is no change, and nothing to ask. To send all again asks nothing either.
    expect((await agent.use("save_app", connect)).body).toMatchObject({ saved: [] });
    expect((await agent.use("save_app", { app: app.id, steam: { send_again: true } })).body).toMatchObject({ saved: ["steam"] });
    // The key of an app that sends goes: the question names the app.
    expect((await agent.use("save_studio", { remove: [{ kind: "steam", id: 480 }] })).body.ask).toContain("The app Puzzle stops sending scores to Steam");

    const off = { app: app.id, steam: { disconnect: true, take_off: true } };
    expect((await agent.use("save_app", off)).body).toMatchObject({ error: "ask_first", ask: expect.stringContaining("remove their scores") });
    expect((await agent.use("save_app", { ...off, person_agreed: true })).body).toMatchObject({ saved: ["steam"], steam: { app_id: null, state: "off" } });
    expect((await agent.use("save_app", { app: app.id, steam: { disconnect: true } })).body.error).toBe("steam_not_connected");
    const steam = (await lines(actor.workspace)).filter(({ what }) => what.startsWith("app.steam"));
    expect(steam.map(({ what }) => what)).toEqual(["app.steam 480", "app.steam_off"]);
    expect(steam.every(({ via }) => via === client)).toBe(true);
  });

  it("refuses what it must, and asks nothing about what it refuses", async () => {
    const { who, actor, agent, app } = await full();
    const other = await full();
    const test = await createTestApp(env, actor, app);
    const name = { app: app.id, name: "No" };
    expect((await agent.use("save_app", { ...name, app: other.app.id })).body.error).toBe("no_app");
    const unmanaged = new Agent();
    await unmanaged.ask(who);
    expect((await unmanaged.use("save_app", name)).body.error).toBe("not_managing");
    expect((await (await joined(actor.workspace, "member")).agent.use("save_app", name)).body.error).toBe("not_allowed");
    expect((await (await withKey(actor))("save_app", name)).error).toBe("not_managing");
    expect((await agent.use("save_app", { app: app.id })).body.error).toBe("bad_request");
    expect((await agent.use("save_app", { app: app.id, steam: { connect: 481 } })).body.error).toBe("unknown_steam_app");
    expect((await agent.use("save_app", { app: (test as App).id, steam: { connect: 480 } })).body.error).toBe("steam_live_only");
    expect(await appRow(app)).toMatchObject({ name: "Puzzle" });

    // The limits come first, so that a higher one opens a full app for the rest. After a part that failed nothing else is saved.
    expect((await agent.use("save_studio", { limits: { rows_written: 1000 }, person_agreed: true })).isError).toBe(false);
    const half = await agent.use("save_app", { app: app.id, name: "Half", limits: { rows_written: 5000 }, person_agreed: true });
    expect(half.body).toMatchObject({ error: "limit_too_high", most: 1000 });
    expect(half.body.saved ?? []).toEqual([]);
    expect(await appRow(app)).toMatchObject({ name: "Puzzle", limits_json: null });
    // What was saved before stays, and the answer says so.
    const banner = await agent.use("save_app", { app: app.id, name: "Half", banner: `picture:${"x".repeat(16)}` });
    expect(banner.body).toMatchObject({ saved: ["name"] });
    expect(banner.isError).toBe(true);

    // A closed app takes nothing new.
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", app.id);
    expect((await agent.use("save_app", { app: app.id, name: "No" })).isError).toBe(true);
    expect((await agent.use("save_app", { app: app.id, browser_push: true })).isError).toBe(true);
    expect(await appRow(app)).toMatchObject({ name: "Half" });
  });
});
