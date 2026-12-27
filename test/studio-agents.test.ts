import { env } from "cloudflare:workers";
import { auth } from "@modelcontextprotocol/client";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { disconnect, letIn } from "../worker/connection";
import type { AgentAsks, StudioAgents } from "../worker/contract";
import type { Role } from "../worker/gate";
import { REASONS } from "../worker/reasons";
import { Agent, MCP, Person, SITE, call, madeStudio, studioOf, worker } from "./agent";

/* An agent reaches the one studio that its person picked, and the studio can stop it. */

const [ann, bob, cat] = ["ann", "bob", "cat"].map((name) => new Person(`${name}@scoreroost.test`)) as [Person, Person, Person];
const id: Record<string, string> = {};
let [anns, bobs, cats] = ["", "", ""];
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
/** Puts somebody in Ann's studio. */
const put = (who: Person, role: Role) => run("INSERT INTO member VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET role = excluded.role", anns, id[who.email], role);
const rows = async (agent: Agent) => (await env.DB.prepare("SELECT workspace FROM agent_studio WHERE client = ?").bind(agent.store.client.client_id).all<{ workspace: string }>()).results.map(({ workspace }) => workspace);
const works = async (agent: Agent, token = agent.store.tokens.access_token) => (await call(token)).status;
const send = async (who: Person, method: string, path: string) => {
  const res = await who.open(`/api/people/${path}`, { method, headers: { Origin: SITE } });
  return [res.status, await res.json<{ error?: string; stopped?: boolean }>()] as const;
};
const listed = async (who: Person, studio: string) => (await (await who.open(`/api/people/${studio}/agents`)).json<StudioAgents>()).agents;

beforeAll(async () => {
  await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('sign_ups_per_day', '20')");
  for (const who of [ann, bob, cat]) {
    await who.signIn();
    id[who.email] = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
  }
  [anns, bobs, cats] = (await Promise.all([ann, bob, cat].map(async (who) => (await studioOf(env.DB, id[who.email]!)).workspace))) as [string, string, string];
  for (const [name, studio] of [["Annex", anns], ["Bobbin", bobs], ["Catnip", cats]]) await run("UPDATE workspace SET name = ? WHERE id = ?", name, studio);
});
let addresses = 0;
// Each test from addresses of its own: one address may approve and renew only so often in a minute, and all these tests together do it more often.
beforeEach(() => {
  for (const who of [ann, bob, cat]) who.address = `203.0.113.${++addresses}`;
});
beforeEach(async () => {
  await env.DB.batch(["DELETE FROM member WHERE role <> 'owner'", "DELETE FROM agent_studio", "DELETE FROM verification", "UPDATE workspace SET state = 'active', state_until = NULL, frozen = NULL"].map((query) => env.DB.prepare(query)));
});

it("lets an agent into the studio that the person picked, and refuses each one that it cannot be", async () => {
  await put(bob, "admin");
  const agent = new Agent();
  const refused = (studio?: string) => expect(agent.ask(bob, { studio }), studio).rejects;
  await refused().toThrow("409 {\"error\":\"pick_a_studio\"");
  for (const studio of [cats, "nope", ""]) await refused(studio).toThrow(`404 ${JSON.stringify({ error: "no_workspace", message: REASONS.no_workspace })}`);
  await put(bob, "viewer");
  await refused(anns).toThrow("403 {\"error\":\"not_allowed\"");
  await put(bob, "admin");
  await run("UPDATE workspace SET frozen = 1 WHERE id = ?", anns);
  await refused(anns).toThrow("403 {\"error\":\"studio_frozen\"");
  await run("UPDATE workspace SET frozen = NULL");
  // Nothing of all this left an approval or a choice behind.
  expect(await rows(agent)).toEqual([]);
  expect(await env.DB.prepare("SELECT count(*) AS n FROM oauthConsent WHERE clientId = ?").bind(agent.store.client.client_id).first("n")).toBe(0);

  await agent.ask(bob, { studio: anns });
  expect(await rows(agent)).toEqual([anns]);
  expect((await agent.use("get_status")).body.studio).toEqual({ name: "Annex", role: "admin" });
  const { app, studio } = (await agent.use("create_app", { name: "Picked" })).body;
  expect(studio).toEqual({ name: "Annex", role: "admin" });
  expect(await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first("workspace")).toBe(anns);
  expect((await agent.use("get_status", { app })).body.studio.name).toBe("Annex");

  // With one studio the choice may be left out, and a wrong one is still refused.
  await expect(new Agent().ask(cat, { studio: anns })).rejects.toThrow("no_workspace");
  const hers = new Agent();
  await hers.ask(cat);
  expect(await rows(hers)).toEqual([cats]);
});

it("tells the page which studios cannot take an agent, and why", async () => {
  await put(bob, "viewer");
  const agent = new Agent();
  await agent.ask(cat);
  const asks = async () => {
    const { studios, refused } = await (await bob.open(`/api/agents/${agent.store.client.client_id}`)).json<AgentAsks>();
    return [Object.fromEntries(studios.map((studio) => [studio.id, studio.refused])), refused];
  };
  expect(await asks()).toEqual([{ [bobs]: null, [anns]: REASONS.not_allowed }, null]);
  await run("UPDATE workspace SET frozen = 1 WHERE id = ?", bobs);
  expect(await asks()).toEqual([{ [bobs]: REASONS.studio_frozen, [anns]: REASONS.not_allowed }, REASONS.no_studio_fits]);
  await run("DELETE FROM member WHERE role = 'viewer'");
  expect(await asks()).toEqual([{ [bobs]: REASONS.studio_frozen }, REASONS.studio_frozen]);
});

it("lets an agent into a studio that closes, only to read and to stop keys, and says until when", async () => {
  await put(bob, "admin");
  await run("UPDATE workspace SET state = 'closing', state_until = ? WHERE id = ?", Date.UTC(2027, 1, 3), anns);
  const agent = new Agent();
  await agent.ask(bob, { studio: anns });
  await run("UPDATE member SET role = 'admin' WHERE workspace = ? AND role = 'owner'", anns);
  const { body } = await agent.use("get_status");
  await run("UPDATE member SET role = 'owner' WHERE workspace = ? AND user = ?", anns, id[ann.email]);
  expect(body).toMatchObject({ access: "read only", studio: { name: "Annex", closing: "This studio is closing, on 2027-02-03. You can only read here, and stop or remove things, such as keys and webhooks." } });
  expect(body.next).not.toContain("create_app");
  expect((await agent.use("create_app", { name: "Late" })).body.error).toBe("studio_closing");
  await run("UPDATE workspace SET state = 'active'");
  const now = (await agent.use("get_status")).body;
  expect([now.access, now.studio.closing]).toEqual(["read and write", undefined]);
});

it("moves an agent to another studio with a new approval, and the old tokens open nothing", async () => {
  await put(bob, "admin");
  const agent = new Agent();
  await agent.ask(bob, { studio: anns });
  const old = { ...agent.store.tokens };
  delete agent.store.tokens;
  // A choice that is refused leaves the agent where it was.
  await expect(agent.ask(bob, { studio: cats })).rejects.toThrow("no_workspace");
  expect(await works(agent, old.access_token)).toBe(200);
  await agent.ask(bob, { studio: bobs });
  expect(await rows(agent)).toEqual([bobs]);
  expect(await works(agent, old.access_token)).toBe(401);
  expect((await agent.renew(old.refresh_token)).status).toBe(400);
  expect((await agent.use("get_status")).body.studio.name).toBe("Bobbin");
  // A renewed token comes from the same approval, or each agent would stop after an hour.
  expect(await works(agent, (await (await agent.renew()).json<{ access_token: string }>()).access_token)).toBe(200);
  expect([await listed(ann, anns), (await listed(bob, bobs)).length]).toEqual([[], 1]);
});

it("keeps one studio of two approvals at once, and never opens one that nobody picked", async () => {
  await put(bob, "admin");
  await madeStudio("third", id[bob.email]);
  const agent = new Agent();
  await agent.ask(bob, { studio: "third" });
  const old = agent.store.tokens.access_token;
  await Promise.all([anns, bobs].map((studio) => bob.answer(agent.url!, { studio })));
  expect(await rows(agent)).toHaveLength(1);
  expect([anns, bobs]).toContain((await rows(agent))[0]);
  expect(await works(agent, old)).toBe(401);

  // The same with both of them open at one moment: until one is through, the agent reaches nothing.
  await run("UPDATE agent_studio SET workspace = 'third'");
  let [open, go] = [0, () => {}];
  const both = new Promise<void>((resolve) => (go = resolve));
  const seen: string[][] = [];
  const approve = async () => {
    if (++open === 2) go();
    await both;
    seen.push(await rows(agent));
    return Response.json({ url: `http://localhost/?code=${open}` }, { status: open++ === 2 ? 400 : 200 }); // One of the two is refused.
  };
  await Promise.all([anns, bobs].map((studio) => letIn(env.DB, id[bob.email]!, agent.store.client.client_id, studio, approve)));
  expect(seen[0]).toEqual([]);
  expect(await rows(agent)).toHaveLength(1);
  expect([anns, bobs]).toContain((await rows(agent))[0]);
  await run("DELETE FROM workspace WHERE id = 'third'");
});

it("lets an admin see and stop every agent of the studio, and a member only their own", async () => {
  await put(bob, "member");
  await put(cat, "member");
  const [his, hers, own] = [new Agent("Bob's"), new Agent("Cat's"), new Agent("Ann's")];
  await his.ask(bob, { studio: anns });
  await hers.ask(cat, { studio: anns });
  await own.ask(ann);
  const path = (who: Person, agent: Agent, studio = anns) => `${studio}/agents/${id[who.email]}/${agent.store.client.client_id}`;

  expect((await listed(ann, anns)).map(({ name, email, you }) => [name, email, you]).sort()).toEqual([["Ann's", ann.email, true], ["Bob's", bob.email, false], ["Cat's", cat.email, false]]);
  expect(await listed(bob, anns)).toEqual([{ client: his.store.client.client_id, name: "Bob's", write: true, manage: false, since: expect.any(String), seen: expect.any(String), user: id[bob.email], email: bob.email, you: true }]);
  expect(await listed(bob, bobs)).toEqual([]);

  // A member gets the same answer for an agent that is there and for one that is not. The way through another studio finds nothing.
  for (const agent of [hers, new Agent()]) {
    agent.store.client ??= { client_id: "nope" };
    expect(await send(bob, "DELETE", path(cat, agent))).toMatchObject([403, { error: "not_allowed" }]);
  }
  expect(await send(bob, "DELETE", path(cat, hers, bobs))).toMatchObject([404, { error: "no_agent" }]);
  expect(await send(bob, "DELETE", path(bob, his, bobs))).toMatchObject([404, { error: "no_agent" }]);
  expect([await works(his), await works(hers)]).toEqual([200, 200]);

  // Also while the studio closes.
  await run("UPDATE workspace SET state = 'closing' WHERE id = ?", anns);
  expect(await send(ann, "DELETE", path(cat, hers))).toEqual([200, { stopped: true }]);
  expect(await send(ann, "DELETE", path(cat, hers))).toMatchObject([404, { error: "no_agent" }]);
  expect([await works(his), await works(hers)]).toEqual([200, 401]);
  const { access_token } = await (await hers.renew()).json<{ access_token: string }>(); // It can still renew, and a new token opens nothing either.
  expect(access_token).toBeTruthy();
  expect(await works(hers, access_token)).toBe(401);
  // The approval is still hers, and she sees that the agent reaches nothing.
  const { agents } = await (await cat.open("/api/agents")).json<{ agents: { client: string; studio: string | null }[] }>();
  expect(agents.find(({ client }) => client === hers.store.client.client_id)).toMatchObject({ studio: null });

  // The copy of her data says that somebody stopped it, and does not name them.
  const said = ((await (await cat.open("/api/account/copy")).json()) as { changes_about_you: { what: string }[] }).changes_about_you;
  expect(said.map(({ what }) => what)).toContain(`agent.stop ${hers.store.client.client_id} ${id[cat.email]}`);
  expect(JSON.stringify(said)).not.toContain(id[ann.email]);

  // One's own goes with its approval.
  expect(await send(bob, "DELETE", path(bob, his))).toEqual([200, { stopped: true }]);
  expect(await works(his)).toBe(401);
  expect(await env.DB.prepare("SELECT count(*) AS n FROM oauthConsent WHERE clientId = ?").bind(his.store.client.client_id).first("n")).toBe(0);
  const { results } = await env.DB.prepare("SELECT who, what FROM trail WHERE workspace = ? AND what LIKE 'agent.stop%' ORDER BY id").bind(anns).all();
  expect(results).toEqual([
    { who: id[ann.email], what: `agent.stop ${hers.store.client.client_id} ${id[cat.email]}` },
    { who: id[bob.email], what: `agent.stop ${his.store.client.client_id}` },
  ]);
  expect(await listed(ann, anns)).toHaveLength(1);
});

it("opens a studio only to the tokens of the approval that picked it, whatever the order", async () => {
  await put(bob, "admin");
  const user = id[bob.email]!;
  const redeem = (agent: Agent, back: URL, verifier: string) =>
    worker(`${SITE}/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, client_id: agent.store.client.client_id, redirect_uri: agent.redirectUrl, resource: MCP }),
    }).then((res) => res.json<{ access_token: string }>());
  const agent = new Agent();
  await agent.ask(bob, { studio: anns, write: false }); // Registers it.
  const asks = async () => {
    delete agent.store.tokens;
    await auth(agent, { serverUrl: MCP, fetchFn: agent.send });
    return [agent.url!, agent.store.verifier as string] as const;
  };
  const status = async (token: string) => {
    agent.store.tokens = { access_token: token, token_type: "Bearer" };
    agent.client = undefined;
    const { studio, access } = (await agent.use("get_status")).body;
    return [studio.name, access];
  };

  // The first program keeps its code until a second one with the same id was let into another studio.
  const [one, first] = await asks();
  const { back: early } = await bob.answer(one, { studio: anns, write: false });
  const [two, second] = await asks();
  const { back: later } = await bob.answer(two, { studio: bobs });
  expect((await call((await redeem(agent, early, first)).access_token)).status).toBe(401);
  expect(await status((await redeem(agent, later, second)).access_token)).toEqual(["Bobbin", "read and write"]);

  // A code that nobody used opens nothing after a stop and a new approval either.
  const [three, third] = await asks();
  const { back: stopped } = await bob.answer(three, { studio: anns });
  await disconnect(env.DB, user, agent.store.client.client_id);
  const [four, fourth] = await asks();
  const { back: again } = await bob.answer(four, { studio: bobs, write: false });
  expect((await call((await redeem(agent, stopped, third)).access_token)).status).toBe(401);
  expect(await status((await redeem(agent, again, fourth)).access_token)).toEqual(["Bobbin", "read only"]);

  // Two approvals cross: the one for reading is stored first and picks its studio last.
  const [five, fifth] = await asks();
  const [six, sixth] = await asks();
  let wide: URL;
  const batch = env.DB.batch.bind(env.DB);
  const spy = vi.spyOn(env.DB, "batch").mockImplementation(async (statements) => {
    spy.mockRestore();
    wide = (await bob.answer(six, { studio: bobs })).back;
    return batch(statements) as never;
  });
  const { back: narrow } = await bob.answer(five, { studio: anns, write: false });
  expect((await call((await redeem(agent, wide!, sixth)).access_token)).status).toBe(401);
  expect(await status((await redeem(agent, narrow, fifth)).access_token)).toEqual(["Annex", "read only"]);
});
