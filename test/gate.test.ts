import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { addKey, createApp, hashOfKey } from "../worker/apps";
import { letIn } from "../worker/connection";
import { addPublicKey } from "../worker/public-keys";
import { may, mayOf, takesNew, TAKES_NEW } from "../worker/gate";
import type { AgentAsks } from "../worker/contract";
import { Agent, Person, SITE, madeStudio, studioOf, call, worker } from "./agent";

const set = (name: string, value: string) => env.DB.prepare("INSERT INTO ops_setting VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(name, value).run();

it("stops a frozen studio everywhere at once, and lets it go on after", async () => {
  const ann = new Person("ann@scoreroost.test");
  const agent = new Agent();
  await agent.ask(ann);
  const user = (await env.DB.prepare("SELECT id FROM user").first<string>("id"))!;
  const actor = await studioOf(env.DB, user);
  const key = `sr_sk_${"k".repeat(43)}`;
  const app = (await createApp(env.DB, actor, "Game"))!;
  await addKey(env.DB, actor, app, { name: "k", prefix: key.slice(0, 12), hash: hashOfKey(key) });
  const v1 = (method: string) => worker(`${SITE}/v1/boards`, { method, headers: { Authorization: `Bearer ${key}` }, body: method === "GET" ? undefined : "{}" });
  const all = async () => [(await ann.open(`/api/apps/${app.id}`)).status, (await call(agent.store.tokens.access_token)).status, (await v1("GET")).status];
  expect(await all()).toEqual([200, 200, 200]);
  await env.DB.prepare("UPDATE workspace SET frozen = 1").run();
  expect(await all()).toEqual([403, 401, 403]);
  await env.DB.prepare("UPDATE workspace SET frozen = NULL").run();
  expect(await all()).toEqual([200, 200, 200]);

  // The owner's two switches.
  await set("mcp", "off");
  expect(await all()).toEqual([200, 401, 200]);
  await set("mcp", "on");
  await set("intake", "off");
  expect([(await v1("GET")).status, (await v1("POST")).status]).toEqual([200, 503]);
  await set("intake", "on");
  expect([(await v1("GET")).status, (await v1("POST")).status]).toEqual([200, 400]);
});

it("closes a frozen studio for everybody in it, and nobody else's", async () => {
  const [bob, cat] = [new Person("bob@scoreroost.test"), new Person("cat@scoreroost.test")];
  const own: Record<string, Awaited<ReturnType<typeof studioOf>>> = {};
  for (const person of [bob, cat]) {
    await person.signIn();
    own[person.email] = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(person.email).first<string>("id"))!);
  }
  const [bobs, cats] = [own[bob.email]!, own[cat.email]!];
  const theirs = (await createApp(env.DB, bobs, "Bob's"))!.id;
  const hers = (await createApp(env.DB, cats, "Cat's"))!.id;
  await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'admin', ?)").bind(bobs.workspace, cats.user, Date.now()).run();
  const freeze = (workspace: string, frozen: number | null) => env.DB.prepare("UPDATE workspace SET frozen = ? WHERE id = ?").bind(frozen, workspace).run();
  const send = async (path: string, method: string, body?: object) => {
    const res = await cat.open(path, { method, headers: { Origin: SITE, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return [res.status, ((await res.json()) as { error?: string }).error];
  };
  const status = async (path: string) => (await cat.open(path)).status;
  expect([await status(`/api/apps/${theirs}`), await status(`/api/apps/${hers}`)]).toEqual([200, 200]);

  await freeze(bobs.workspace, 1);
  for (const path of ["", "/events", "/export"]) expect(await send(`/api/apps/${theirs}${path}`, "GET")).toEqual([403, "studio_frozen"]);
  expect(await send("/api/apps", "POST", { name: "New", workspace: bobs.workspace })).toEqual([403, "studio_frozen"]);
  expect(await send(`/api/people/${bobs.workspace}`, "PATCH", { name: "Mine" })).toEqual([403, "studio_frozen"]);
  expect(await status(`/api/apps/${hers}`)).toBe(200);
  const nothing = { boards: false, manage: false, clear: false, messages: false, own: false };
  expect(await (await cat.open("/api/apps")).json()).toMatchObject({ apps: [{ id: hers, status: "live" }, { id: theirs, status: "suspended" }], workspaces: [{ id: cats.workspace, room: 99 }, { id: bobs.workspace, frozen: true, may: nothing, room: 0 }] });
  expect(await (await cat.open("/api/people")).json()).toMatchObject({ workspaces: [{ people: [{ you: true }] }, { people: null }] });
  expect(await send(`/api/people/${bobs.workspace}/leave`, "POST")).toEqual([200, undefined]);
  await freeze(bobs.workspace, null);

  // Her own studio is stopped, and she is not: the one that she works in goes on.
  await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'admin', ?)").bind(bobs.workspace, cats.user, Date.now()).run();
  await freeze(cats.workspace, 1);
  expect([await status(`/api/apps/${theirs}`), await status(`/api/apps/${hers}`)]).toEqual([200, 403]);
  await freeze(cats.workspace, null);
});

it("leaves a frozen person only their account and the way out of a studio, wherever they are", async () => {
  const [fay, gil] = [new Person("fay@scoreroost.test"), new Person("gil@scoreroost.test")];
  const agent = new Agent();
  await agent.ask(fay);
  await gil.signIn();
  const id = (email: string) => env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<string>("id") as Promise<string>;
  const [fays, gils] = [await studioOf(env.DB, await id(fay.email)), await studioOf(env.DB, await id(gil.email))];
  const app = (await createApp(env.DB, gils, "Gil's"))!.id;
  await env.DB.prepare("INSERT INTO member VALUES (?, ?, 'admin', 1)").bind(gils.workspace, fays.user).run();
  await env.DB.prepare("INSERT INTO frozen_person VALUES (?, 1)").bind(fays.user).run();
  const json = { headers: { Origin: SITE, "Content-Type": "application/json" } };
  const error = async (path: string, init: RequestInit = {}) => (await (await fay.open(path, { ...json, ...init, headers: json.headers })).json<{ error?: string }>()).error;
  for (const path of ["/api/apps", `/api/apps/${app}`, "/api/people", "/api/agents", "/api/agents/x"]) expect(await error(path), path).toBe("frozen");
  for (const path of ["/api/studios", `/api/people/${gils.workspace}/members`]) expect(await error(path, { method: "POST", body: "{}" }), path).toBe("frozen");
  expect((await call(agent.store.tokens.access_token)).status).toBe(401);
  await expect(new Agent("Another").ask(fay)).rejects.toThrow("frozen");
  for (const path of ["/api/me", "/api/account", "/api/account/copy"]) expect((await fay.open(path)).status, path).toBe(200);
  expect((await gil.open(`/api/apps/${app}`)).status).toBe(200);
  expect(await error(`/api/people/${gils.workspace}/leave`, { method: "POST" })).toBeUndefined();
  expect((await fay.open("/api/account", { method: "DELETE", ...json, body: JSON.stringify({ email: fay.email }) })).status).toBe(200);
  // For a year: no admin adds the address again, and a code opens nothing.
  expect(await (await gil.post(`/api/people/${gils.workspace}/members`, { email: fay.email, role: "viewer" })).json()).toMatchObject({ error: "barred_address" });
  expect((await fay.signIn({ added: false })).error).toBe("sign_up_closed");
});

it("gives each role what the two lists say, in each state, and closes a state that nobody knows", async () => {
  const all = { boards: true, manage: true, clear: true, messages: true, own: true };
  const none = { boards: false, manage: false, clear: false, messages: false, own: false };
  const roles = { owner: all, admin: { ...all, own: false }, member: { ...none, boards: true, messages: true }, viewer: none };
  const left = { active: all, closing: { ...none, clear: true, messages: true, own: true }, nonsense: none, constructor: none };
  for (const [state, has] of Object.entries(left))
    for (const [role, can] of Object.entries(roles) as [keyof typeof roles, typeof all][]) {
      expect(may(role, "read", state), `${role} ${state}`).toBe(true);
      expect(mayOf(role, state, { viewer_messages: 0 }), `${role} ${state}`).toEqual(Object.fromEntries(Object.keys(all).map((right) => [right, can[right as keyof typeof all] && has[right as keyof typeof all]])));
      const sql = await env.DB.prepare(`SELECT ${TAKES_NEW} AS yes FROM (SELECT ? AS state, NULL AS frozen) w`).bind(state).first<number>("yes");
      expect([takesNew(state), !!sql], state).toEqual([has.manage, has.manage]);
    }
});

it("lets an agent into one studio, with the role that its person has there now, and into nothing without a choice", async () => {
  const [dan, eli] = [new Person("dan@scoreroost.test"), new Person("eli@scoreroost.test")];
  await dan.signIn();
  const id = (email: string) => env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(email).first<string>("id") as Promise<string>;
  const dans = await studioOf(env.DB, await id(dan.email));
  const secret = (await createApp(env.DB, dans, "Dan's"))!;
  const agent = new Agent();
  await agent.ask(eli);
  const user = await id(eli.email);
  const elis = await studioOf(env.DB, user);
  const join = (role: string) => env.DB.prepare("INSERT INTO member VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET role = excluded.role").bind(dans.workspace, user, role).run();
  await join("admin");
  // He can, and the agent that he let into his own studio cannot.
  expect((await agent.use("get_status")).body.apps).toEqual([]);
  expect((await agent.use("get_status", { app: secret.id })).body.error).toBe("no_app");
  expect((await agent.use("add_key", { app: secret.id, name: "k", prefix: "sr_sk_AAAAAA", hash: "a".repeat(64) })).body.error).toBe("no_app");
  expect((await eli.open(`/api/apps/${secret.id}`)).status).toBe(200);
  const { app } = (await agent.use("create_app", { name: "Eli's" })).body;
  expect(await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first("workspace")).toBe(elis.workspace);
  // With two studios he has to pick one, and the agent that works goes on.
  await expect(new Agent("Second").ask(eli)).rejects.toThrow("pick_a_studio");
  const refused = async (who: Person) => (await (await who.open(`/api/agents/${agent.store.client.client_id}`)).json<AgentAsks>()).refused;
  expect([await refused(eli), await refused(dan)]).toEqual([null, null]);

  // One that is in Dan's.
  const move = () => env.DB.prepare("UPDATE agent_studio SET workspace = ? WHERE user = ?").bind(dans.workspace, user).run();
  await move();
  expect((await agent.use("get_status")).body.apps).toMatchObject([{ app: secret.id }]);
  await join("viewer");
  expect((await agent.use("save_boards", { app: secret.id, boards: [{ key: "b", title: "B", mode: "best" }] })).body.error).toBe("not_allowed");
  await join("admin");
  // While the studio closes, it reads, and stops a key that leaked.
  const leaked = { app: secret.id, name: "leaked", prefix: "sr_sk_AAAAAA" };
  await addKey(env.DB, dans, secret, { name: leaked.name, prefix: leaked.prefix, hash: "a".repeat(64) });
  const { key: open } = (await addPublicKey(env.DB, dans, secret, { name: "website", origins: [] })) as { key: string };
  await env.DB.prepare("UPDATE workspace SET state = 'closing' WHERE id = ?").bind(dans.workspace).run();
  expect((await agent.use("get_status", { app: secret.id })).isError).toBe(false);
  expect((await agent.use("add_key", { app: secret.id, name: "k", prefix: "sr_sk_AAAAAA", hash: "b".repeat(64) })).body.error).toBe("studio_closing");
  expect((await agent.use("revoke_key", leaked)).body.revoked).toBe(true);
  expect((await agent.use("revoke_public_key", { app: secret.id, key: open })).body.revoked).toBe(true);
  await env.DB.prepare("UPDATE workspace SET state = 'active'").run();

  // Each way out of the studio takes the choice with it, and no choice is no access.
  const token = agent.store.tokens.access_token;
  const approved = await env.DB.prepare("SELECT code FROM agent_studio WHERE user = ?").bind(user).first("code");
  const send = (who: Person, method: string, path: string, body?: object) => who.open(`/api/people/${dans.workspace}${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const ways = [() => send(eli, "POST", "/leave"), () => send(dan, "DELETE", `/members/${user}`), () => send(dan, "PATCH", `/members/${user}`, { role: "viewer" })];
  for (const out of ways) {
    await join("admin");
    await env.DB.prepare("INSERT INTO agent_studio VALUES (?, ?, ?, 1, ?) ON CONFLICT DO UPDATE SET workspace = excluded.workspace").bind(user, agent.store.client.client_id, dans.workspace, approved).run();
    expect((await call(token)).status).toBe(200);
    expect((await out()).status).toBe(200);
    expect((await call(token)).status).toBe(401);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM agent_studio WHERE user = ?").bind(user).first("n")).toBe(0);
  }
});

it("puts the old studio of an agent back when an approval fails, and never over a newer choice", async () => {
  const jo = new Person("jo@scoreroost.test");
  await jo.signIn();
  const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(jo.email).first<string>("id"))!;
  const a = (await studioOf(env.DB, user)).workspace;
  await madeStudio("b", user);
  const now = () => env.DB.prepare("SELECT workspace FROM agent_studio WHERE user = ? AND client = 'x'").bind(user).first("workspace");
  const allow = (workspace: string, approve = async () => Response.json({ url: "http://localhost/?code=c" })) => letIn(env.DB, user, "x", workspace, approve);
  const refused = async () => new Response(null, { status: 400 });
  await allow(a);
  await allow("b", refused);
  expect(await now()).toBe(a);
  await expect(allow("b", () => Promise.reject(new Error("broken")))).rejects.toThrow("broken");
  expect(await now()).toBe(a);
  // A second page says yes to B while an old one waits for its refusal.
  await allow(a, async () => (await allow("b"), refused()));
  expect(await now()).toBe("b");
});

it("lets no agent in for a person without a studio, or for a viewer", async () => {
  const hal = new Person("hal@scoreroost.test", false);
  await expect(new Agent().ask(hal)).rejects.toThrow("no_studio");
  const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(hal.email).first<string>("id"))!;
  await env.DB.prepare("INSERT INTO member SELECT id, ?, 'viewer', 1 FROM workspace LIMIT 1").bind(user).run();
  await expect(new Agent().ask(hal)).rejects.toThrow("not_allowed");
  expect(await env.DB.prepare("SELECT count(*) AS n FROM oauthConsent WHERE userId = ?").bind(user).first("n")).toBe(0);
});
