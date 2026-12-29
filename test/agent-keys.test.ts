import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type FunctionComponent, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addAgentKey } from "../worker/agent-keys";
import { createApp, createTestApp } from "../worker/apps";
import type { ChangeLine, MyAgents, StudioAgents } from "../worker/contract";
import { deletePerson, deleteStudio } from "../worker/deletion";
import type { Role } from "../worker/gate";
import { GUIDE, guide } from "../worker/guide";
import { AGENT_KEY_DAYS, MOST_AGENT_KEYS } from "../worker/plans";
import { notify } from "../worker/mail";
import { REASONS } from "../worker/reasons";
import { CALLS } from "../worker/wire";
import { Agent, MCP, Person, SITE, api, call as mcp, countingLimit, saidBy, worker } from "./agent";
import { turns } from "./wait";

/* An agent key: the way to /mcp for an agent without a browser. */

const DAY = 86_400_000;
type Mail = { to: string; subject: string; text: string };
let mails: Mail[] = [];
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const all = async <T>(query: string, ...values: unknown[]) => (await env.DB.prepare(query).bind(...values).all<T>()).results;

beforeEach(async () => {
  await run("DELETE FROM verification");
  mails = [];
  Object.assign(env, { EMAIL: { send: async (sent: Mail) => void mails.push(sent) } });
});
afterEach(() => vi.restoreAllMocks());

const send = api("/api");
const said = saidBy("/api");

let n = 0;
const person = async (name: string) => {
  const who = new Person(`${name}-of-keys-${++n}@example.test`, false);
  await who.signIn();
  return Object.assign(who, { id: (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", who.email))!.id });
};
type Known = Awaited<ReturnType<typeof person>>;
const studio = async (owner: Person, name = "Acme") => (await send(owner, "POST", "/studios", { name })).body.id as string;
const put = (ws: string, who: Known, role: Role) => run("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", ws, who.id, role, Date.now());
/** Ann owns a studio, and Bob is in it. */
const pair = async (role: Role = "admin") => {
  const [ann, bob] = [await person("ann"), await person("bob")];
  const ws = await studio(ann);
  await put(ws, bob, role);
  return { ann, bob, ws };
};

/** What the browser makes. */
const makeKey = (more: object = {}) => {
  const key = `sr_ak_${randomBytes(32).toString("base64url")}`;
  return { key, sent: { name: "nightly job", write: true, days: 30, prefix: key.slice(0, 12), hash: createHash("sha256").update(key).digest("hex"), ...more } };
};
const agentKey = async (ws: string, who: Person, more?: object) => {
  const { key, sent } = makeKey(more);
  expect(await said(who, "POST", `/people/${ws}/agents`, sent)).toEqual([200]);
  return key;
};
const works = async (key: string) => (await mcp(key)).status;
/** What the server answers, which the older handshake sends as an event. */
const answer = async (...asked: Parameters<typeof mcp>) => {
  const text = await (await mcp(...asked)).text();
  return JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text).result;
};
/** One tool, with a key and without a sign-in. */
const use = async (key: string, tool: string, input: object = {}) => JSON.parse((await answer(key, "tools/call", { name: tool, arguments: input })).content[0].text) as any;
const listed = async (who: Person, ws: string) => (await send(who, "GET", `/people/${ws}/agents`)).body.agents as StudioAgents["agents"];
const mine = async (who: Person) => (await send(who, "GET", "/agents")).body.agents as MyAgents["agents"];

it("is made after a fresh sign-in, and leaves its prefix, a hash, a line and a mail", async () => {
  const { ann, bob, ws } = await pair();
  const { key, sent } = makeKey();
  const at = `/people/${ws}/agents`;
  const age = (minutes: number) => run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date(Date.now() - minutes * 60_000).toISOString(), bob.id);
  await age(11);
  expect(await said(bob, "POST", at, sent)).toEqual([403, "sign_in_again"]);
  await age(0);
  for (const bad of [{ ...sent, prefix: key }, { ...sent, name: key }]) expect(await said(bob, "POST", at, bad)).toEqual([422, "whole_key"]);
  const names = ["", "x".repeat(61), "bob@example.test", "for bob@example.test", "job on 192.0.2.7", "ip=192.0.2.7", "job-192.0.2.7", "192.0.2.7.", "“192.0.2.7”", "ip=2001:db8::1", "192.0.2.7:8080", "[2001:db8::1]", "a\u202Eb"];
  for (const bad of [{ ...sent, days: 31 }, { ...sent, write: undefined }, { ...sent, prefix: "sr_sk_AAAAAA" }, { ...sent, hash: "x" }, { ...sent, user: ann.id }, ...names.map((name) => ({ ...sent, name }))])
    expect(await said(bob, "POST", at, bad), JSON.stringify(bad)).toEqual([400, "bad_request"]);
  expect(await all("SELECT 1 FROM agent_key WHERE workspace = ?", ws)).toEqual([]);

  mails = [];
  const before = Date.now();
  expect((await send(bob, "POST", at, sent)).body).toEqual({ client: sent.prefix });
  await vi.waitFor(() => expect(mails).toHaveLength(1));
  expect(mails[0]).toMatchObject({ to: bob.email, subject: "A new agent key for your studio", text: expect.stringContaining('"Acme"') });
  // The same call again changes nothing and mails nobody.
  expect(await said(bob, "POST", at, sent)).toEqual([200]);
  const [row, ...more] = await all<{ created: number; ends: number }>("SELECT * FROM agent_key WHERE workspace = ?", ws);
  expect([row, more]).toEqual([{ hash: sent.hash, workspace: ws, user: bob.id, prefix: sent.prefix, name: "nightly job", write: 1, created: expect.any(Number), last_used: null, ends: row!.created + 30 * DAY }, []]);
  expect(row!.created).toBeGreaterThanOrEqual(before);
  expect(await all("SELECT who, what FROM trail WHERE workspace = ? AND what LIKE 'agent.%'", ws)).toEqual([{ who: bob.id, what: `agent.key ${sent.prefix}` }]);
  expect(mails).toHaveLength(1);

  // A hash that is taken, also by somebody else, and a prefix that another key of the studio has.
  expect(await said(ann, "POST", at, sent)).toEqual([422, "used_before"]);
  expect(await said(ann, "POST", at, { ...makeKey().sent, prefix: sent.prefix })).toEqual([422, "used_before"]);
  expect(await said(ann, "POST", `/people/${await studio(ann, "Other")}/agents`, sent)).toEqual([422, "used_before"]);
  await send(bob, "DELETE", `${at}/${bob.id}/${sent.prefix}`);
  expect(await said(bob, "POST", at, sent)).toEqual([422, "used_before"]);
  expect(AGENT_KEY_DAYS).toEqual([30, 90, 365]);
});

it("opens /mcp for one studio, and reads or sets up as it was made", async () => {
  const { ann, bob, ws } = await pair();
  const own = await studio(bob, "Bob's own");
  const other = (await createApp(env.DB, { user: bob.id, workspace: own, role: "owner" }, "Elsewhere"))!;
  const [read, write] = [await agentKey(ws, bob, { write: false, name: "reader" }), await agentKey(ws, bob)];
  expect(await use(read, "get_status")).toMatchObject({ access: "read only", studio: { name: "Acme", role: "admin" }, apps: [] });
  expect((await use(read, "create_app", { name: "Game" })).error).toBe("read_only");
  const { app } = await use(write, "create_app", { name: "Game" });
  expect(await first("SELECT workspace FROM app WHERE id = ?", app)).toEqual({ workspace: ws });
  // Bob owns the other studio, and the key still does not reach it.
  expect((await use(write, "get_status", { app: other.id })).error).toBe("no_app");

  // The role is the one of now.
  await put(ws, bob, "member");
  expect((await use(write, "create_app", { name: "Second" })).error).toBe("not_allowed");
  expect((await use(write, "save_boards", { app, boards: [{ key: "b", title: "B", mode: "best" }] })).saved).toBe(true);

  // What it changed says that an agent did it, and which one.
  const { lines } = (await send(ann, "GET", `/people/${ws}/changes`)).body as { lines: ChangeLine[] };
  expect(lines.find(({ what }) => what === "app.create")).toMatchObject({ by: "agent", who: bob.email, agent: "nightly job" });
  expect(lines.filter(({ what }) => what === "agent.key").map(({ by, on }) => [by, on])).toEqual([["person", "nightly job"], ["person", "reader"]]);

  await vi.waitFor(async () => expect((await listed(ann, ws)).map(({ seen }) => seen)).toEqual([expect.any(String), expect.any(String)]));
  // Once an hour at most.
  await run("UPDATE agent_key SET last_used = ? WHERE workspace = ?", Date.now() - 50 * 60_000, ws);
  const used = await first("SELECT max(last_used) AS at FROM agent_key WHERE workspace = ?", ws);
  expect(await works(write)).toBe(200);
  await turns(100);
  expect(await first("SELECT max(last_used) AS at FROM agent_key WHERE workspace = ?", ws)).toEqual(used);
});

it("gives out nothing that lives on after it, and may stop keys", async () => {
  const { bob, ws } = await pair();
  const key = await agentKey(ws, bob);
  const actor = { user: bob.id, workspace: ws, role: "admin" as const };
  const app = (await createApp(env.DB, actor, "Game"))!;
  const names = async (token: string) => ((await answer(token)).tools as { name: string }[]).map(({ name }) => name);
  const agent = new Agent();
  await agent.ask(bob, { studio: ws });
  const barred = ["add_key", "rotate_key", "add_public_key", "save_webhook", "change_public_key", "signing_keys"];
  const managing = ["save_studio", "save_app", "set_counter", "delete_news"];
  const without = [...barred, ...managing];
  const every = await names(agent.store.tokens.access_token);
  expect(every).toEqual(expect.arrayContaining(without));
  expect(await names(key)).toEqual(every.filter((name) => !without.includes(name)));

  // The same for a client that is made for it, which only gets the address and the header.
  const client = new Client({ name: "job", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { Authorization: `Bearer ${key}` } }, fetch: worker as typeof fetch }));
  expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(await names(key));
  expect(client.getInstructions()).toContain("cannot make a secret key");
  await client.close();

  const secret = { prefix: "sr_sk_AAAAAA", hash: "a".repeat(64) };
  const inputs: Record<string, object> = {
    add_key: { app: app.id, name: "server", ...secret },
    rotate_key: { app: app.id, name: "server", prefix: "sr_sk_AAAAAA", new_prefix: "sr_sk_BBBBBB", hash: "b".repeat(64), overlap: false },
    add_public_key: { app: app.id, name: "website", origins: [] },
    save_webhook: { app: app.id, url: "https://hooks.example.com/in", events: ["period.closed"] },
  };
  for (const tool of Object.keys(inputs)) expect(await use(key, tool, inputs[tool]), tool).toEqual({ error: "not_with_a_key", message: REASONS.not_with_a_key });
  // The reason comes before a missing field. And what needs "Manage everything" says so: an agent key never has that.
  for (const tool of barred) expect((await use(key, tool)).error, tool).toBe("not_with_a_key");
  for (const tool of managing) expect((await use(key, tool)).error, tool).toBe("not_managing");
  // No topic of the guide sends it to a tool that it does not have, and the person hears where to make the key.
  for (const topic of Object.keys(GUIDE) as (keyof typeof GUIDE)[]) {
    const text = guide(topic, SITE, true);
    for (const tool of without) expect(text, topic).not.toMatch(new RegExp(`(?<![a-z_])${tool}\\b`)); // Not `too_many_signing_keys`, which is an error.
    expect(text + guide(topic, SITE), topic).not.toMatch(/[⟦⟧]/);
  }
  const { text } = (await answer(key, "tools/call", { name: "guide", arguments: { topic: "key" } })).content[0];
  expect(text).toContain(`Ask the person to make a secret key on ${SITE}/app/APP_ID/keys`);
  expect(text).not.toContain("make-key.mjs");
  expect((await agent.use("guide", { topic: "key" })).text).toContain("make-key.mjs");
  expect(await all("SELECT 1 FROM api_key WHERE app = ?1 UNION ALL SELECT 1 FROM public_key WHERE app = ?1", app.id)).toEqual([]);
  // The next step that it reads is one that it can do.
  await use(key, "save_boards", { app: app.id, boards: [{ key: "b", title: "B", mode: "best" }] });
  expect((await use(key, "get_status", { app: app.id })).next).toContain(`Ask the person to make a secret key on ${SITE}/app/${app.id}/keys. “Sending only”`);
  const test = await use(key, "create_test_app", { app: app.id });
  expect(test.next).not.toMatch(/add_key|save_webhook/);
  expect(test.next).toContain(`${SITE}/app/${test.app}/keys`);
  expect((await createTestApp(env, actor, app)) as object).toMatchObject({ test_of: app.id });

  expect((await agent.use("add_key", inputs.add_key)).body.added).toBe(true);
  expect((await use(key, "revoke_key", { app: app.id, name: "server", prefix: secret.prefix })).revoked).toBe(true);
});

it("stops at the next call, in each way in which an agent stops", async () => {
  const { ann, bob, ws } = await pair("member");
  const one = `/people/${ws}/agents`;
  const start = async () => {
    await put(ws, bob, "member");
    const key = await agentKey(ws, bob);
    expect(await works(key)).toBe(200);
    return key;
  };
  /** It stops, and stays so when the person is in the studio again. */
  const ends = async (how: string, act: (key: string) => Promise<unknown>) => {
    const key = await start();
    await act(key);
    expect(await works(key), how).toBe(401);
    await put(ws, bob, "admin");
    expect(await works(key), `${how}, and back`).toBe(401);
  };
  await ends("its person", (key) => send(bob, "DELETE", `${one}/${bob.id}/${key.slice(0, 12)}`));
  await ends("an owner", (key) => send(ann, "DELETE", `${one}/${bob.id}/${key.slice(0, 12)}`));
  await ends("under Account", (key) => send(bob, "DELETE", `/agents/${key.slice(0, 12)}`));
  await ends("stop all", () => send(bob, "DELETE", "/agents"));
  await ends("a viewer", () => send(ann, "PATCH", `/people/${ws}/members/${bob.id}`, { role: "viewer" }));
  await ends("left", () => send(bob, "POST", `/people/${ws}/leave`));
  await ends("removed", () => send(ann, "DELETE", `/people/${ws}/members/${bob.id}`));
  await ends("its end", (key) => run("UPDATE agent_key SET ends = ? WHERE prefix = ?", Date.now(), key.slice(0, 12)));
  const stops = await all<{ who: string }>("SELECT who FROM trail WHERE workspace = ? AND what LIKE 'agent.stop sr_ak_%' ORDER BY id", ws);
  expect(stops.map(({ who }) => who)).toEqual([bob.id, ann.id, bob.id, bob.id]);

  // The role alone is asked for too, whatever happened to the row.
  const viewer = await start();
  await put(ws, bob, "viewer");
  expect(await works(viewer)).toBe(401);

  // While something is frozen, or the desk lets no agent in, it rests.
  const key = await start();
  const rests: [string, string][] = [
    [`UPDATE workspace SET frozen = 1 WHERE id = '${ws}'`, `UPDATE workspace SET frozen = NULL WHERE id = '${ws}'`],
    [`INSERT INTO frozen_person VALUES ('${bob.id}', 1)`, `DELETE FROM frozen_person WHERE user = '${bob.id}'`],
    ["INSERT OR REPLACE INTO ops_setting VALUES ('mcp', 'off')", "DELETE FROM ops_setting WHERE name = 'mcp'"],
  ];
  for (const [stop, go] of rests) {
    await run(stop);
    expect(await works(key), stop).toBe(401);
    await run(go);
    expect(await works(key), go).toBe(200);
  }

  // It goes in the first step of a deletion, before the studios do.
  const batch = env.DB.batch.bind(env.DB);
  let steps = 0;
  const spy = vi.spyOn(env.DB, "batch").mockImplementation(async (statements) => {
    if (++steps > 1) throw new Error("Stopped half way");
    return batch(statements) as never;
  });
  await expect(deletePerson(env, bob.id)).rejects.toThrow("half way");
  spy.mockRestore();
  expect(await works(key)).toBe(401);
  const anns = await agentKey(ws, ann);
  await deleteStudio(env, ws);
  expect(await works(anns)).toBe(401);
  expect(await all("SELECT 1 FROM agent_key WHERE workspace = ?", ws)).toEqual([]);
});

it("is made by nobody who may let no agent in, and is one of five at most", async () => {
  const { ann, bob, ws } = await pair("viewer");
  const at = `/people/${ws}/agents`;
  expect(await said(bob, "POST", at, makeKey().sent)).toEqual([403, "not_allowed"]);
  expect(await said(await person("eve"), "POST", at, makeKey().sent)).toEqual([404, "no_workspace"]);
  await run("UPDATE workspace SET state = 'closing' WHERE id = ?", ws);
  expect(await said(ann, "POST", at, makeKey().sent)).toEqual([403, "studio_closing"]);
  // The studio can close or be frozen after the page let the call in, so the statement asks too.
  const anns = () => addAgentKey(env.DB, { user: ann.id, workspace: ws, role: "owner" }, makeKey().sent);
  expect(await anns()).toBe("studio_closing");
  await run("UPDATE workspace SET state = 'active', frozen = 1 WHERE id = ?", ws);
  expect(await anns()).toBe("studio_closing");
  await run("UPDATE workspace SET frozen = NULL WHERE id = ?", ws);
  expect(await all("SELECT 1 FROM agent_key WHERE workspace = ?", ws)).toEqual([]);

  // The account can be on its way out, or the role can change, after the page let the call in.
  await run("DELETE FROM session WHERE userId = ?", bob.id);
  await put(ws, bob, "member");
  const late = () => addAgentKey(env.DB, { user: bob.id, workspace: ws, role: "member" }, makeKey().sent);
  expect(await late()).toBe("not_allowed");
  await bob.signIn();
  await put(ws, bob, "viewer");
  expect(await late()).toBe("not_allowed");

  // Also when two ask at once for the last place.
  expect(MOST_AGENT_KEYS).toBe(5);
  for (let i = 0; i < 4; i++) await agentKey(ws, ann);
  const two = await Promise.all([1, 2].map(() => said(ann, "POST", at, makeKey().sent)));
  expect(two.sort()).toEqual([[200], [422, "too_many_agent_keys"]]);
  expect(REASONS.too_many_agent_keys).toContain(`${MOST_AGENT_KEYS} agent keys`);
  // The places are for each person and each studio, and one that ended leaves its place.
  await put(ws, bob, "member");
  await agentKey(ws, bob);
  await agentKey(await studio(ann, "Second"), ann);
  await run("UPDATE agent_key SET ends = 1 WHERE hash = (SELECT hash FROM agent_key WHERE workspace = ? AND user = ? LIMIT 1)", ws, ann.id);
  await agentKey(ws, ann);
});

it("shows to its person and to an owner or an admin, and to nobody else", async () => {
  const { ann, bob, ws } = await pair("member");
  const [cat, eve] = [await person("cat"), await person("eve")];
  await put(ws, cat, "member");
  const hers = await studio(eve, "Hers");
  const key = await agentKey(ws, bob, { write: false });
  const client = key.slice(0, 12);
  const line = { client, name: "nightly job", write: false, manage: false, since: expect.any(String), seen: null, ends: expect.any(Number) };
  expect(await listed(ann, ws)).toEqual([{ ...line, user: bob.id, email: bob.email, you: false }]);
  expect(await listed(bob, ws)).toEqual([{ ...line, user: bob.id, email: bob.email, you: true }]);
  expect([await listed(cat, ws), await listed(eve, hers)]).toEqual([[], []]);
  expect(await mine(bob)).toEqual([{ ...line, studio: "Acme" }]);
  expect(await mine(ann)).toEqual([]);
  expect((await send(bob, "GET", "/account")).body.agents).toBe(1);

  expect(await said(cat, "DELETE", `/people/${ws}/agents/${bob.id}/${client}`)).toEqual([403, "not_allowed"]);
  expect(await said(eve, "DELETE", `/people/${ws}/agents/${bob.id}/${client}`)).toEqual([404, "no_workspace"]);
  expect(await said(eve, "DELETE", `/people/${hers}/agents/${bob.id}/${client}`)).toEqual([404, "no_agent"]);
  expect((await send(eve, "DELETE", `/agents/${client}`)).body).toEqual({ stopped: 0 });
  expect(await works(key)).toBe(200);

  // The copy of the account has it without the hash, and the copy of the owner says that it is not hers.
  const hash = createHash("sha256").update(key).digest("hex");
  for (const [who, made_by_you] of [[bob, 1], [ann, 0]] as const) {
    const { body } = await send(who, "GET", "/account/copy");
    expect(body.agent_keys).toEqual([{ workspace: ws, prefix: client, name: "nightly job", write: 0, created: expect.any(Number), last_used: expect.toSatisfy((time) => time === null || time > 0), ends: expect.any(Number), made_by_you }]);
    expect(body.agents).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(hash);
    if (who === ann) expect(JSON.stringify(body)).not.toContain(bob.id);
  }

  expect(await said(ann, "DELETE", `/people/${ws}/agents/${bob.id}/${client}`)).toEqual([200]);
  expect(await said(ann, "DELETE", `/people/${ws}/agents/${bob.id}/${client}`)).toEqual([404, "no_agent"]);
  expect(await said(bob, "DELETE", `/people/${ws}/agents/${bob.id}/${client}`)).toEqual([404, "no_agent"]);
  expect([await listed(ann, ws), await mine(bob)]).toEqual([[], []]);
  expect((await send(bob, "GET", "/account/copy")).body.changes_about_you.map(({ what }: { what: string }) => what)).toContain(`agent.stop ${client} ${bob.id}`);
});

it("opens nothing but /mcp, counts there as one agent, and is in no log", async () => {
  const { bob, ws } = await pair();
  const key = await agentKey(ws, bob);
  const lines: unknown[] = [];
  for (const level of ["log", "error", "warn", "info", "debug"] as const) vi.spyOn(console, level).mockImplementation((...line) => void lines.push(line));
  for (const one of Object.keys(CALLS)) {
    const [method, path] = one.split(" ") as [string, string];
    const res = await worker(`${SITE}${path.replace(/:\w+/g, "x")}`, { method, headers: { Authorization: `Bearer ${key}`, "CF-Connecting-IP": "198.51.100.8" }, ...(["POST", "PUT"].includes(method) && { body: "{}" }) });
    // Only a ticket opens this one, and it asks for a WebSocket first.
    expect([one, res.status]).toEqual([one, path === "/v1/module-rooms/connect" ? 426 : 401]);
  }
  for (const path of ["/api/me", "/api/agents", `/api/people/${ws}/agents`]) expect((await worker(`${SITE}${path}`, { headers: { Authorization: `Bearer ${key}` } })).status, path).toBe(401);

  // An unknown key, one of another length and one of another kind get the answer of a wrong token.
  const wrong = await mcp("A".repeat(32));
  const same = [wrong.status, wrong.headers.get("WWW-Authenticate"), await wrong.text()];
  for (const bad of [makeKey().key, key.slice(0, -1), `${key}A`, key.replace("_ak_", "_ck_"), key.replace("_ak_", "_sk_")]) {
    const res = await mcp(bad);
    expect([res.status, res.headers.get("WWW-Authenticate"), await res.text()]).toEqual(same);
  }
  expect((await use(key, "create_app", { name: key })).error).toBe("key_in_chat");
  // A failure writes a line, and the key is not in it.
  const broken = vi.spyOn(env.DB, "prepare").mockImplementation(() => {
    throw new Error("No database");
  });
  expect((await mcp(key)).status).toBe(500);
  broken.mockRestore();
  expect(JSON.stringify(lines)).toContain("request_failed");
  expect(JSON.stringify(lines)).not.toContain(key.slice(12));

  const other = await agentKey(ws, bob);
  countingLimit("LIMIT_MCP", 1);
  expect([await works(key), await works(key), await works(other)]).toEqual([200, 429, 200]);
});

it("counts on the desk as an agent of its person", async () => {
  const { bob, ws } = await pair();
  await agentKey(ws, bob);
  await run("UPDATE agent_key SET last_used = 9e12 WHERE workspace = ?", ws);
  const boss = new Person(env.OPS_ROOT_EMAIL, false);
  await boss.signIn();
  const { body } = await send(boss, "GET", `/ops/people/${bob.id}`);
  expect(body.person ?? body).toMatchObject({ agents: 1, last_seen: 9e12 });
});

it("keeps its first characters in the changes after its person is gone, and each studio reads its own names", async () => {
  const { ann, bob, ws } = await pair();
  const key = await agentKey(ws, bob);
  const prefix = key.slice(0, 12);
  const theirs = await pair();
  await agentKey(theirs.ws, theirs.bob, { prefix, name: "another job" });
  const { app } = await use(key, "create_app", { name: "Game" });
  await send(bob, "DELETE", `/people/${ws}/agents/${bob.id}/${prefix}`);
  const about = async (who: Person, studio: string) => ((await send(who, "GET", `/people/${studio}/changes`)).body.lines as ChangeLine[]).filter(({ what }) => /^(app\.create|agent\.)/.test(what)).map(({ what, agent, on }) => [what, agent, on]);
  expect(app).toEqual(expect.any(String));
  expect(await about(ann, ws)).toEqual([["agent.stop", null, "nightly job"], ["app.create", "nightly job", null], ["agent.key", null, "nightly job"]]);
  expect(await about(theirs.ann, theirs.ws)).toEqual([["agent.key", null, "another job"]]);
  await send(ann, "DELETE", `/people/${ws}/members/${bob.id}`);
  expect(await about(ann, ws)).toEqual([["agent.stop", null, prefix], ["app.create", prefix, null], ["agent.key", null, prefix]]);
});

it("is not stopped by an admin who lost the role a moment before", async () => {
  const { ann, bob, ws } = await pair();
  const key = await agentKey(ws, ann);
  const batch = env.DB.batch.bind(env.DB);
  // The gate saw an admin. The role changes before the statement runs.
  const spy = vi.spyOn(env.DB, "batch").mockImplementation(async (statements) => {
    await put(ws, bob, "member");
    return batch(statements) as never;
  });
  const answer = await said(bob, "DELETE", `/people/${ws}/agents/${ann.id}/${key.slice(0, 12)}`);
  spy.mockRestore();
  expect(answer).toEqual([403, "not_allowed"]);
  expect(await works(key)).toBe(200);
});

it("is told by mail, also when the other notices of the hour are used up", async () => {
  const { bob, ws } = await pair();
  await vi.waitFor(async () => expect(await notify(env, bob.id, "key")).toBe(false));
  mails = [];
  await agentKey(ws, bob);
  await vi.waitFor(() => expect(mails.map(({ subject }) => subject)).toEqual(["A new agent key for your studio"]));
});

it("is made in the browser as the person chose it, and shows with its address and its header", async () => {
  const { newAgentKey, MadeKey } = await Object.values(import.meta.glob<{ newAgentKey: (at: string, form: object) => Promise<{ name: string; key: string }>; MadeKey: FunctionComponent<any> }>("../src/agents.tsx"))[0]!();
  const { bob, ws } = await pair();
  // The page's own call, with the cookie of Bob.
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => bob.open(path, { ...init, headers: { ...init.headers, Origin: SITE, "Sec-Fetch-Mode": "cors" } }));
  try {
    for (const [may, days] of [["read", "30"], ["write", "365"]] as const) {
      const made = await newAgentKey(`/api/people/${ws}/agents`, { name: `may ${may}`, may, days });
      expect(made).toEqual({ name: `may ${may}`, key: expect.stringMatching(/^sr_ak_[A-Za-z0-9_-]{43}$/) });
      expect(await works(made.key)).toBe(200);
      expect(await first("SELECT name, write, (ends - created) / ?2 AS days FROM agent_key WHERE prefix = ?1", made.key.slice(0, 12), DAY)).toEqual({ name: `may ${may}`, write: may === "write" ? 1 : 0, days: Number(days) });
      const box = renderToStaticMarkup(createElement(MadeKey, { made, mcp: MCP, onDone: () => {} }));
      for (const text of [`Copy “may ${may}” now`, `>${made.key}<`, `>${MCP}<`, `>Authorization: Bearer ${made.key}<`]) expect(box).toContain(text);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows its end in the list of agents, and says how it stops", async () => {
  const { AgentTable, StopAgent } = await Object.values(import.meta.glob<Record<"AgentTable" | "StopAgent", FunctionComponent<any>>>("../src/agents.tsx"))[0]!();
  const line = { client: "sr_ak_AAAAAA", name: "nightly job", write: true, manage: false, since: "2026-12-01T00:00:00.000Z", seen: null, studio: "Acme", ends: Date.UTC(2027, 0, 2) };
  const table = (agents: MyAgents["agents"]) => renderToStaticMarkup(createElement(AgentTable, { agents, third: "Studio", says: () => "Acme", onStop: () => {} }));
  expect(table([line])).toMatch(/Agent key <code>sr_ak_AAAAAA<\/code>, ends /);
  const signedIn = { ...line, ends: undefined };
  expect(table([signedIn])).not.toContain("Agent key");
  // Of an agent that signed in we know its own word for its name, and when it renewed, not when it called.
  const seen = line.since;
  expect(table([{ ...signedIn, seen }])).toMatch(/It calls itself this.*data-name="Last renewed"><div>renewed <time/);
  expect(table([{ ...line, seen }])).toMatch(/data-name="Last used"><div>used <time/);
  expect(table([{ ...line, seen }])).not.toContain("It calls itself");
  vi.stubGlobal("document", { activeElement: null });
  const ask = (agent: object) => renderToStaticMarkup(createElement(StopAgent, { agent, busy: false, onYes: () => {}, onNo: () => {} }));
  expect(ask(line)).toContain("A stopped key cannot start again");
  expect(ask(line)).toContain("What it changed stays too.");
  expect(ask({ ...line, write: false })).not.toContain("What it changed"); // It could only read.
  expect(ask({ ...line, ends: undefined })).toContain("must ask you again");
  vi.unstubAllGlobals();
});
