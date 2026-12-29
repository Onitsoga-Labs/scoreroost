import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { AWAY } from "../worker/app-object/store";
import { bytesOf } from "../worker/agent-links";
import { addAgentKey } from "../worker/agent-keys";
import { hashOfKey } from "../worker/apps";
import { disconnect } from "../worker/connection";
import type { Role } from "../worker/gate";
import { Agent, MCP, Person, SITE, api, call, countingLimit, liveApp, studioOf, worker } from "./agent";
import { png } from "./picture-files";

/* One link for one file: worker/agent-links.ts. */

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const idOf = async (who: Person) => (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
const send = api("/api");
const [ann, bob] = [new Person("ann@links.test"), new Person("bob@links.test")];
const agent = new Agent("Linker");
let anns = "";
let studio = "";
let game = "";
let theirs = "";
let hook = "";
let p8 = "";
let account = "";

const pem = (key: ArrayBuffer) => `-----BEGIN ${"PRIVATE"} KEY-----\n${Buffer.from(key).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
beforeAll(async () => {
  await agent.ask(ann, { manage: true });
  await bob.signIn();
  anns = await idOf(ann);
  const actor = await studioOf(env.DB, anns);
  studio = actor.workspace;
  game = (await liveApp(actor, { name: "Linked" })).app.id;
  theirs = (await liveApp(await studioOf(env.DB, await idOf(bob)))).app.id;
  const saved = await send(ann, "POST", `/apps/${game}/webhooks`, { url: "https://hooks.example.com/in", events: ["level.up"] });
  hook = saved.body.id;
  expect(hook, JSON.stringify(saved.body)).toBeTruthy();
  const setup = await send(ann, "POST", `/apps/${game}/setup`, { currencies: [{ key: "coins", title: "Coins" }] });
  expect(setup.status, JSON.stringify(setup.body)).toBe(200);
  const batch = { title: "Press", gives: [{ currency: "coins", amount: 2 }], ends: new Date(Date.now() + 30 * 86_400_000).toISOString() };
  for (const [key, more] of [["press", {}], ["all", { code: "LAUNCH2027", most: 5 }]] as const) expect((await send(ann, "PUT", `/apps/${game}/gift-codes/${key}`, { ...batch, ...more })).body.error).toBeUndefined();
  expect((await send(ann, "POST", `/apps/${game}/signing-keys`, {})).body.version).toBe(1);
  const made = async (how: SubtleCryptoGenerateKeyAlgorithm, use: string[]) => pem((await crypto.subtle.exportKey("pkcs8", ((await crypto.subtle.generateKey(how, true, use)) as CryptoKeyPair).privateKey)) as ArrayBuffer);
  p8 = await made({ name: "ECDSA", namedCurve: "P-256" }, ["sign", "verify"]);
  const private_key = await made({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, ["sign", "verify"]);
  account = JSON.stringify({ type: "service_account", project_id: "made-up-game", private_key, client_email: "push@made-up-game.iam.gserviceaccount.com" });
});
let addresses = 0;
beforeEach(async () => {
  agent.address = `203.0.113.${++addresses}`;
  await env.DB.batch(["DELETE FROM verification", "DELETE FROM outside_key", "DELETE FROM frozen_person", "DELETE FROM ops_setting WHERE name = 'mcp'"].map((query) => env.DB.prepare(query)));
  await run("UPDATE workspace SET frozen = NULL, state = 'active'");
});
afterEach(() => vi.restoreAllMocks());

type Link = { address: string; header: string; command: string; method: string; until: string; file?: string; next: string };
const link = async (what: string, more: object = {}, by = agent) => {
  const { body, isError } = await by.use("make_link", { for: what, ...more });
  if (isError) throw new Error(JSON.stringify(body));
  return body as Link;
};
const YES = { person_agreed: true };
const refused = async (what: string, more: object = {}, by = agent) => (await by.use("make_link", { for: what, ...more })).body.error;
const use = ({ address, header, method }: Link, body?: BodyInit, more: Record<string, string> = {}) =>
  worker(address, { method, body, headers: { Authorization: header.slice("Authorization: ".length), "CF-Connecting-IP": agent.address, ...more } });
const said = async (res: Response) => {
  const body = await res.json<any>();
  return [res.status, body.error ?? body];
};
const file = () => png(256, 256);
const last = () => env.DB.prepare("SELECT what, via, who FROM trail WHERE workspace = ? ORDER BY id DESC LIMIT 1").bind(studio).first();
const by = () => ({ via: agent.store.client.client_id, who: anns });

it("takes each picture once, and says what to write in the setup", async () => {
  const icon = await link("icon", { app: game });
  expect(icon).toMatchObject({ address: `${MCP}/file`, method: "PUT", file: expect.stringContaining("256 by 256 pixels and up to 200 KB") });
  expect(icon.address).not.toContain("sr_ln_");
  // A file that is refused leaves the link.
  expect(await said(await use(icon, png(10, 10)))).toEqual([422, "picture_size"]);
  expect((await said(await use(icon, new Uint8Array(201 * 1024))))[1]).toBe("picture_too_large");
  const res = await use(icon, file());
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(await said(res)).toEqual([200, { saved: "icon", icon: expect.stringMatching(/^picture:[\w-]{16}$/), next: expect.any(String) }]);
  expect(await said(await use(icon, file()))).toEqual([404, "not_found"]);

  expect((await said(await use(await link("banner", { app: game }), png(1200, 400))))[1]).toMatchObject({ banner: expect.stringMatching(/^picture:/) });
  for (const [kind, width, height] of [["screenshot_wide", 1280, 720], ["screenshot_tall", 720, 1280]] as const)
    expect((await said(await use(await link(kind, { app: game }), png(width, height))))[1]).toMatchObject({ id: expect.stringMatching(/^[\w-]{16}$/) });
  expect((await said(await use(await link("logo", { app: game }), file())))[1]).toMatchObject({ saved: "logo" });
  expect(await last()).toEqual({ what: "app.logo", ...by() });
  expect((await said(await use(await link("studio_logo"), file())))[1]).toMatchObject({ saved: "studio_logo" });
  expect(await last()).toEqual({ what: "workspace.logo", ...by() });
});

it("takes keys after a yes, and never gives a part of one back", async () => {
  const push = { key_id: "ABC123DEFG", team: "TEAM123456", bundles: ["com.example.game"] };
  const first = await agent.use("make_link", { for: "apple_push_key", ...push });
  expect(first.body).toMatchObject({ error: "ask_first", ask: expect.stringContaining("ABC123DEFG") });
  const apple = await link("apple_push_key", { ...push, person_agreed: true });
  const wrong = await use(apple, "my-secret-text");
  const text = await wrong.text();
  expect(JSON.parse(text).error).toBe("bad_outside_key");
  expect(text).not.toContain("my-secret");
  expect((await said(await use(apple, p8)))[1]).toEqual({ saved: "apple_push_key", next: expect.any(String) });
  expect(await last()).toEqual({ what: "outside_key.add apns ABC123DEFG", ...by() });

  const saved = await use(await link("firebase_key", { person_agreed: true }), account);
  expect(await saved.text()).not.toContain("gserviceaccount");
  expect((await said(await use(await link("google_purchases_key", { app: game, package: "com.example.game", person_agreed: true }), account)))[0]).toBe(200);
  expect((await env.DB.prepare("SELECT kind, app FROM outside_key WHERE workspace = ? ORDER BY kind").bind(studio).all()).results).toEqual([{ kind: "apns", app: null }, { kind: "fcm", app: null }, { kind: "google_purchases", app: game }]);

  const client_id = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com";
  expect(await said(await use(await link("play_games_secret", { client_id, person_agreed: true }), "made-up-secret-of-a-game\n"))).toEqual([200, { saved: "play_games_secret", next: expect.any(String) }]);
  // A wrong form is refused before anybody asks Steam.
  const steam = await use(await link("steam_key", { steam_app: 480, person_agreed: true }), "not-a-steam-key");
  expect(await said(steam)).toEqual([400, "bad_request"]);
  expect((await use(await link("steam_key", { steam_app: 480, person_agreed: true }), "a".repeat(13 * 1024))).status).toBe(413);
});

it("takes the module that judges matches after a yes, and no answer of an agent has its code", async () => {
  expect(await refused("rules_module", { app: game })).toBe("ask_first");
  const module = await link("rules_module", { app: game, ...YES });
  expect(await said(await use(module, "swordfish"))).toEqual([422, "bad_module"]); // The link takes a better file.
  const res = await use(module, 'export default () => ({ void: "swordfish" });');
  expect(await said(res)).toEqual([200, { saved: "rules_module", next: expect.any(String) }]);
  expect(await last()).toEqual({ what: expect.stringMatching(/^rules_module\.save [0-9a-f]{8}$/), ...by() });
  const { body } = await agent.use("get_status", { app: game });
  expect(body.rules_module).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{64}$/), bytes: 45, uploaded_at: expect.any(String), can: { judge: true, room: false, rules: null }, fault: null });
  expect(JSON.stringify([body, (await agent.use("get_setup", { app: game })).body])).not.toContain("swordfish");
  expect((await use(await link("rules_module", { app: game, ...YES }), "x".repeat(1024 * 1024 + 1))).status).toBe(413);
});

it("asks what open module rooms do when it takes a new module", async () => {
  const file = 'export function room() { return { state: null }; }\nexport const rules = "1";';
  const asked = await agent.use("make_link", { for: "rules_module", app: game, older: "follow" });
  expect(asked.body).toMatchObject({ error: "ask_first", ask: expect.stringContaining("move to this version") });
  expect((await agent.use("make_link", { for: "rules_module", app: game })).body.ask).toContain("keep their version");
  expect(await said(await use(await link("rules_module", { app: game, older: "follow", ...YES }), file))).toEqual([200, { saved: "rules_module", next: expect.any(String) }]);
  expect(await refused("icon", { app: game, older: "keep" })).toBe("bad_request");
});

it("stores a module room near its players only for who manages everything, after their person said yes", async () => {
  const module_rooms = [{ key: "nest", title: "Nest", place: "near" }];
  const first = await agent.use("save_setup", { app: game, module_rooms });
  expect(first.body).toMatchObject({ error: "ask_first", message: expect.stringContaining("near_agreed: true") });
  expect(first.body.ask).toContain("`nest`: Matches of this kind are stored near your players, which can be outside the EU, until they are over. Cloudflare can keep a backup of them for up to 30 days. Say so in your privacy notice.");
  const some = new Agent("Some");
  await some.ask(ann);
  expect((await some.use("save_setup", { app: game, module_rooms })).body.error).toBe("not_managing");
  expect((await agent.use("save_setup", { app: game, module_rooms, near_agreed: true })).body).toMatchObject({ saved: true });
  expect((await agent.use("save_setup", { app: game, module_rooms })).body).toMatchObject({ saved: true }); // Stored near already: it asks once.
});

it("gives a secret once, as text and never in the chat", async () => {
  for (const [what, more] of [["webhook_secret", { id: hook }], ["signing_key", { version: 1 }]] as const) expect(await refused(what, { app: game, ...more })).toBe("ask_first");
  const secret = await link("webhook_secret", { app: game, id: hook, ...YES });
  const res = await use(secret);
  expect([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")]).toEqual([200, expect.stringContaining("text/plain"), "no-store"]);
  expect(await last()).toEqual({ what: "webhook.secret", ...by() }); // Whoever stops this agent later sees what to replace.
  const text = await res.text();
  expect(text).toBe(`${(await send(ann, "POST", `/apps/${game}/webhooks/secret`, { id: hook })).body.secret}\n`);
  expect(JSON.stringify(secret)).not.toContain(text.trim());
  expect(await said(await use(secret))).toEqual([404, "not_found"]);
  expect(secret.command).toContain("umask 077");

  expect(await (await use(await link("signing_key", { app: game, version: 1, ...YES }))).text()).toMatch(/^sr_gk_[\w-]{43}\n$/);
  expect(await last()).toEqual({ what: "signing_key.show 1", ...by() });

  expect(await refused("gift_codes", { app: game, batch: "press", count: 3 })).toBe("ask_first");
  const codes = await link("gift_codes", { app: game, batch: "press", count: 3, person_agreed: true });
  // Two at the same moment: one gets the codes, and no others are made.
  const both = await Promise.all([use(codes), use(codes)]);
  expect(both.map(({ status }) => status).sort()).toEqual([200, 404]);
  expect((await both.find(({ ok }) => ok)!.text()).trim().split("\n")).toHaveLength(3);
  expect((await send(ann, "GET", `/apps/${game}/gift-codes`)).body.batches.find(({ key }: { key: string }) => key === "press").made).toBe(3);
});

it("says what is missing, unknown or too much before it asks anybody", async () => {
  expect(await refused("icon")).toBe("bad_request");
  expect(await refused("studio_logo", { app: game })).toBe("bad_request");
  expect(await refused("icon", { app: game, count: 2 })).toBe("bad_request");
  expect((await agent.use("make_link", { for: "gift_codes", app: game, batch: "press" })).body.message).toContain("`app`, `count`, `batch`");
  expect(await refused("gift_codes", { app: game, batch: "nope", count: 1 })).toBe("unknown_gift_codes");
  expect(await refused("gift_codes", { app: game, batch: "all", count: 1 })).toBe("bad_request");
  expect(await refused("webhook_secret", { app: game, id: "A".repeat(hook.length) })).toBe("no_webhook");
  expect(await refused("signing_key", { app: game, version: 9 })).toBe("no_signing_key");
  expect(await refused("icon", { app: theirs })).toBe("no_app");
});

it("gives an agent without “manage”, an agent key and a member no more than they may have", async () => {
  const some = new Agent("Some");
  await some.ask(ann);
  expect((await said(await use(await link("icon", { app: game }, some), file())))[0]).toBe(200);
  for (const [what, more] of [["logo", { app: game }], ["studio_logo", {}], ["webhook_secret", { app: game, id: hook }], ["firebase_key", {}], ["rules_module", { app: game }]] as const) expect(await refused(what, more, some), what).toBe("not_managing");
  const reader = new Agent("Reader");
  await reader.ask(ann, { write: false });
  expect(await refused("icon", { app: game }, reader)).toBe("read_only");

  const key = `sr_ak_${"k".repeat(43)}`;
  expect(await addAgentKey(env.DB, { user: anns, workspace: studio, role: "owner" }, { name: "job", write: true, days: 1, prefix: key.slice(0, 12), hash: hashOfKey(key) })).toEqual({ fresh: true });
  const withKey = async (what: string) => JSON.parse(JSON.parse((await (await call(key, "tools/call", { name: "make_link", arguments: { for: what, app: game } })).text()).match(/\{.*\}/)![0]).result.content[0].text);
  expect((await withKey("logo")).error).toBe("not_managing");
  const [one, two] = [await withKey("icon"), await withKey("icon")];
  expect((await use(one, file())).status).toBe(200);
  await run("UPDATE agent_key SET ends = 1 WHERE prefix = ?", key.slice(0, 12));
  expect((await use(two, file())).status).toBe(404);

  await run("INSERT INTO member VALUES (?, ?, 'member', 1)", studio, await idOf(bob));
  const his = new Agent("His");
  await his.ask(bob, { studio, manage: true });
  expect((await said(await use(await link("icon", { app: game }, his), file())))[0]).toBe(200);
  for (const [what, more] of [["logo", {}], ["screenshot_wide", {}], ["signing_key", { version: 1 }]] as const) expect(await refused(what, { app: game, ...more }, his), what).toBe("not_allowed");
});

it("asks everything again when it is used", async () => {
  const icon = await link("icon", { app: game });
  const secret = await link("webhook_secret", { app: game, id: hook, ...YES });
  const now = async () => [(await said(await use(icon, file())))[1], (await said(await use(secret)))[1]];
  const role = (is: Role) => run("UPDATE member SET role = ? WHERE workspace = ? AND user = ?", is, studio, anns);
  await role("member");
  expect((await said(await use(secret)))[1]).toBe("not_allowed");
  await role("viewer");
  expect(await now()).toEqual(["not_allowed", "not_allowed"]);
  await role("owner");
  for (const [stop, back] of [
    ["UPDATE workspace SET frozen = 1", "UPDATE workspace SET frozen = NULL"],
    [`INSERT INTO frozen_person (user, created) VALUES ('${anns}', 1)`, "DELETE FROM frozen_person"],
    ["INSERT INTO ops_setting (name, value) VALUES ('mcp', 'off')", "DELETE FROM ops_setting WHERE name = 'mcp'"],
    ["UPDATE oauthClient SET disabled = 1", "UPDATE oauthClient SET disabled = 0"],
  ] as const) {
    await run(stop);
    expect(await now(), stop).toEqual(["not_found", "not_found"]);
    await run(back);
  }
  await run("UPDATE app SET status = 'suspended' WHERE id = ?", game);
  expect(await now()).toEqual(["suspended", "suspended"]);
  await run("UPDATE app SET status = 'live', workspace = (SELECT workspace FROM app WHERE id = ?2) WHERE id = ?1", game, theirs);
  expect(await now()).toEqual(["no_app", "no_app"]);
  await run("UPDATE app SET workspace = ? WHERE id = ?", studio, game);
  // The person took “manage” back, without a new approval.
  const scopes = (list: string[]) => run("UPDATE oauthConsent SET scopes = ? WHERE clientId = ?", JSON.stringify(list), agent.store.client.client_id);
  await scopes(["read", "write", "offline_access"]);
  expect((await said(await use(secret)))[1]).toBe("not_managing");
  await scopes(["read", "write", "manage", "offline_access"]);
  // None of all this used one up, and a renewal of the sign-in keeps them.
  expect((await agent.renew()).status).toBe(200);
  expect((await use(icon, file())).status).toBe(200);
  expect((await use(secret)).status).toBe(200);
});

it("ends after 10 minutes, with the agent, and with a new approval", async () => {
  const own = new Agent("Own");
  await own.ask(ann, { manage: true });
  const old = await link("icon", { app: game }, own);
  expect(Date.parse(old.until) - Date.now()).toBeLessThanOrEqual(600_000);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(old.until));
  expect((await use(old, file())).status).toBe(404);
  clock.mockRestore();
  await run("UPDATE oauthConsent SET updatedAt = ? WHERE clientId = ?", new Date(Date.now() + 60_000).toISOString(), own.store.client.client_id);
  expect((await use(old, file())).status).toBe(404);
  const still = new Agent("Still");
  await still.ask(ann);
  const gone = await link("icon", { app: game }, still);
  await disconnect(env.DB, anns, still.store.client.client_id);
  expect((await use(gone, file())).status).toBe(404);
});

it("opens nothing for a changed pass, a web page, another host or another method, and nothing else opens with it", async () => {
  const icon = await link("icon", { app: game });
  const pass = icon.header.split(" ").at(-1)!;
  const [text, seal] = pass.slice("sr_ln_".length).split(".") as [string, string];
  const other = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(text, "base64url").toString()), what: "logo" })).toString("base64url");
  for (const bad of ["", "Bearer x", `Bearer ${agent.store.tokens.access_token}`, `Bearer sr_ln_${other}.${seal}`, `Bearer sr_ln_${text}.${"A".repeat(43)}`]) expect((await use({ ...icon, header: `Authorization: ${bad}` }, file())).status, bad).toBe(404);
  for (const Origin of ["https://evil.test", SITE, "null"]) expect((await use(icon, file(), { Origin })).status).toBe(403);
  expect((await worker(icon.address, { method: "OPTIONS", headers: { Origin: "https://evil.test" } })).headers.has("Access-Control-Allow-Origin")).toBe(false);
  expect((await use({ ...icon, address: "https://evil.test/mcp/file" }, file())).status).toBe(404);
  expect(await said(await use({ ...icon, method: "POST" }, file()))).toEqual([400, "bad_request"]);
  expect((await call(pass)).status).toBe(401);
  expect((await worker(`${SITE}/v1/boards`, { headers: { Authorization: `Bearer ${pass}` } })).status).toBe(401);
  expect((await use(icon, file())).status).toBe(200);
});

it("says that an app is away, and keeps the link for later", async () => {
  const icon = await link("webhook_secret", { app: game, id: hook, ...YES });
  const away = vi.spyOn(AppObject.prototype, "webhooks").mockRejectedValueOnce(new Error(AWAY)).mockRejectedValueOnce(new Error("disk is on fire"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await said(await use(icon))).toEqual([503, "closed_for_now"]);
  expect(await said(await use(icon))).toEqual([500, "internal"]);
  expect(away).toHaveBeenCalledTimes(2);
  // The desk has the real cause, and not that a call inside answered 500.
  await vi.waitFor(async () => expect(JSON.stringify((await env.DB.prepare("SELECT * FROM ops_error").all()).results)).toContain("disk is on fire"));
  expect(await said(await use(icon))).toEqual([404, "not_found"]); // Nobody knows how far that one came.
});

it("counts by address and by person, and no line in the log has the pass or what went through", async () => {
  const lines: unknown[] = [];
  for (const level of ["log", "error", "warn"] as const) vi.spyOn(console, level).mockImplementation((...line) => void lines.push(line));
  const secret = await link("webhook_secret", { app: game, id: hook, ...YES });
  const text = (await (await use(secret)).text()).trim();
  expect((await use(secret)).status).toBe(404);
  const log = JSON.stringify(lines);
  expect(log).toContain("file_link");
  for (const part of [text, "sr_ln_", secret.header.slice(-40)]) expect(log).not.toContain(part);
  countingLimit("LIMIT_OPEN", 1);
  expect([(await use(secret)).status, (await use(secret)).status]).toEqual([404, 429]);
  vi.restoreAllMocks();
  countingLimit("LIMIT_MCP", 1);
  expect([(await use(secret)).status, (await use(secret)).status]).toEqual([404, 429]);
});

it("reads no body without an end", async () => {
  const from = (pull: (to: ReadableStreamDefaultController<Uint8Array>) => void | Promise<void>) => new Request(`${MCP}/file`, { method: "PUT", body: new ReadableStream({ pull }) });
  let sent = 0;
  expect(await bytesOf(from((to) => (sent++, to.enqueue(new Uint8Array(1024)))), 10 * 1024)).toBe("large");
  expect(sent).toBeLessThan(20);
  expect(await bytesOf(from(() => new Promise<void>(() => {})), 1024, 1)).toBe("late");
  expect(await bytesOf(new Request(MCP, { method: "PUT", body: "abc" }), 3)).toEqual(new Uint8Array([97, 98, 99]));
});
