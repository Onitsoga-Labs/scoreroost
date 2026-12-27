import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { isOwner } from "../worker/mail";
import { homeOf } from "../worker/limit";
import { cleanD1 } from "../worker/jobs";
import { Client, StreamableHTTPClientTransport, auth } from "@modelcontextprotocol/client";
import { Agent, MCP, Person, SITE, call, countingLimit, worker } from "./agent";

const everything = async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").all<{ name: string }>();
  return JSON.stringify(await Promise.all(results.map(async ({ name }) => [name, (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results])));
};
const count = async (table: string, client: string) => env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE clientId = ?`).bind(client).first<number>("n");

describe("a person signs in", () => {
  it("keeps only their address", async () => {
    const ann = new Person("ann@scoreroost.test");
    expect((await ann.signIn()).to!.href).toBe(`${SITE}/app`);
    expect(await (await ann.open("/api/me")).json()).toEqual({ email: "ann@scoreroost.test", mcp: MCP, ops: false });
    expect(await env.DB.prepare("SELECT name, image FROM user").all()).toMatchObject({ results: [{ name: "", image: null }] });
    expect(await env.DB.prepare("SELECT ipAddress, userAgent FROM session").all()).toMatchObject({ results: [{ ipAddress: null, userAgent: null }] });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM account").first("n")).toBe(0); // No account of another company.

    expect(await (await ann.open("/api/door")).json()).toMatchObject({ signed_in: true }); // So the sign-in page sends them on.
    // The second time it is the same person, with one studio. A session lasts 7 days, in a cookie that no script can read.
    const again = new Person("ann@scoreroost.test");
    await again.signIn();
    expect(await env.DB.prepare("SELECT (SELECT count(*) FROM user) AS users, (SELECT count(*) FROM workspace) AS workspaces, (SELECT count(*) FROM member WHERE role = 'owner') AS members").first()).toEqual({
      users: 1,
      workspaces: 1,
      members: 1,
    });
    expect([...again.cookies.keys()]).toEqual(["__Host-scoreroost.session_token"]);

    expect((await again.post("/auth/sign-out", {})).status).toBe(200);
    expect((await again.open("/api/me")).status).toBe(401);
    expect((await ann.open("/api/me")).status).toBe(200);
  });

  it("ends the old session when the same browser signs in again, and no other", async () => {
    const [ann, elsewhere] = [new Person("ann@scoreroost.test"), new Person("ann@scoreroost.test")];
    await ann.signIn();
    await elsewhere.signIn();
    const old = [...ann.cookies][0]!.join("=");
    const withOld = async () => (await worker(`${SITE}/api/me`, { headers: { Cookie: old } })).status;
    expect(await withOld()).toBe(200);
    await ann.signIn();
    expect(await withOld()).toBe(401);
    await ann.post("/auth/sign-out", {});
    expect([(await ann.open("/api/me")).status, (await elsewhere.open("/api/me")).status]).toEqual([401, 200]);
  });

  it("reads no large body, also when nobody is signed in", async () => {
    for (const path of ["/auth/code", "/auth/code/check", "/auth/sign-out", "/auth/oauth2/register", "/auth/oauth2/token", "/auth/oauth2/consent"]) expect((await new Person("eve@evil.test").post(path, { callbackURL: "x".repeat(100_000) })).status, path).toBe(413);
  });

  it("has no other way in", async () => {
    const paths = ["/sign-in/social", "/callback/github", "/callback/google", "/sign-up/email", "/sign-in/email", "/oauth2/create-client", "/oauth2/update-client", "/oauth2/delete-consent", "/oauth2/introspect", "/update-user", "/change-email", "/delete-user", "/link-social", "/get-session", "/list-sessions", "/get-access-token"];
    const ann = new Person("ann@scoreroost.test");
    await ann.signIn();
    for (const path of paths) for (const method of ["GET", "POST"]) expect((await ann.open(`/auth${path}`, { method, headers: { Origin: SITE } })).status, `${method} ${path}`).toBe(404);
    // Another site cannot start a sign-in, end a session or answer for the person.
    for (const path of ["/auth/code", "/auth/code/check", "/auth/sign-out", "/auth/oauth2/consent"]) for (const Origin of ["https://evil.test", "null"]) expect((await ann.post(path, {}, { Origin })).status, path).toBe(403);
  });
});

it("slows down one address that tries again and again, and nobody else", async () => {
  const start = (who: Person) => who.open("/auth/puzzle").then(({ status }) => status);
  const eve = new Person("eve@evil.test");
  const limit = countingLimit("LIMIT_OPEN");
  expect([await start(eve), await start(eve), await start(eve)]).toEqual([200, 200, 429]);
  expect(await start(new Person("ann@scoreroost.test"))).toBe(200);
  limit.mockRestore();
});

it("takes a form for a token, and writes nothing of another body to the log", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const path of ["token", "revoke"])
    for (const type of ["application/json", "text/jane@evil.test"])
      expect((await new Person("eve@evil.test").open(`/auth/oauth2/${path}`, { method: "POST", body: "{}", headers: { "Content-Type": type } })).status).toBe(400);
  expect(said).not.toHaveBeenCalled();
  said.mockRestore();
});

it("keeps nothing that a stranger adds to a call that needs no key", async () => {
  const eve = new Person("eve@evil.test");
  const register = (more: object) => eve.post("/auth/oauth2/register", { ...new Agent().clientMetadata, ...more });
  expect((await register({ client_name: "x".repeat(17_000) })).status).toBe(413);
  expect((await register({ redirect_uris: Array(11).fill("http://localhost:1/x") })).status).toBe(400);
  const { client_id } = await (await register({ client_name: "y".repeat(200), contacts: ["jane@evil.test"], software_id: "stuffing", client_uri: "https://evil.test" })).json<{ client_id: string }>();
  expect(await env.DB.prepare("SELECT name FROM oauthClient WHERE clientId = ?").bind(client_id).first("name")).toBe("y".repeat(80));
  expect(await everything()).not.toMatch(/stuffing|jane@|evil\.test/);
});

it("takes an agent also where no email can be sent, and only so many a day", async () => {
  const eve = new Person("eve@evil.test");
  const register = () => eve.post("/auth/oauth2/register", new Agent().clientMetadata).then(({ status }) => status);
  const from = env.MAIL_FROM;
  Object.assign(env, { MAIL_FROM: "" });
  const agents = () => env.DB.prepare("SELECT count(*) AS n FROM oauthClient").first("n");
  const before = await agents();
  expect(await register()).toBe(201); // People sign in there with a code that `bun run code` makes.
  Object.assign(env, { MAIL_FROM: from });
  expect(await register()).toBe(201);
  await env.DB.prepare("UPDATE verification SET value = '1000' WHERE id = 'agents registered'").run();
  expect(await register()).toBe(429);
  expect(await agents()).toBe(Number(before) + 2);
  await env.DB.prepare("UPDATE verification SET expiresAt = '2020-01-01T00:00:00.000Z' WHERE id = 'agents registered'").run(); // Midnight.
  expect(await register()).toBe(201);
});

it("counts an agent that registers apart from the person at the same address", async () => {
  const limit = vi.spyOn(env.LIMIT_OPEN, "limit").mockResolvedValue({ success: false });
  expect((await new Person("eve@evil.test").post("/auth/oauth2/register", new Agent().clientMetadata)).status).toBe(429);
  expect(limit.mock.calls.map(([{ key }]) => key)).toEqual([expect.stringMatching(/^agent /)]);
  limit.mockRestore();
});

it("takes no place for a wrong address, but one for what is refused later, and lets only one of two take the last", async () => {
  const eve = new Person("eve@evil.test");
  const register = (more: object = {}) => eve.post("/auth/oauth2/register", { ...new Agent().clientMetadata, ...more }).then(({ status }) => status);
  const taken = () => env.DB.prepare("SELECT value + 0 AS n FROM verification WHERE id = 'agents registered'").first<number>("n");
  expect(await register()).toBe(201);
  const before = await taken();
  for (const wrong of [{ redirect_uris: ["not a url"] }, { redirect_uris: ["javascript:alert(1)"] }]) expect(await register(wrong), JSON.stringify(wrong)).toBe(400);
  expect(await taken()).toBe(before);
  expect(await register({ token_endpoint_auth_method: "nope" })).toBe(400); // It cost its rows, so a flood of these ends too.
  expect(await taken()).toBe(before! + 1);
  await env.DB.prepare("UPDATE verification SET value = '999' WHERE id = 'agents registered'").run();
  expect((await Promise.all([register(), register()])).sort()).toEqual([201, 429]);
  expect(await taken()).toBe(1000);
  await env.DB.prepare("DELETE FROM verification WHERE id = 'agents registered'").run(); // The tests below register agents too.
});

it("sends nobody to the address of a stranger who asked for something wrong", async () => {
  const eve = new Person("eve@evil.test");
  const { client_id } = await (await eve.post("/auth/oauth2/register", { ...new Agent().clientMetadata, redirect_uris: ["https://evil.test/cb"] })).json<{ client_id: string }>();
  const right = { response_type: "code", client_id, redirect_uri: "https://evil.test/cb", scope: "read", state: "s", code_challenge: "a".repeat(43), code_challenge_method: "S256" };
  const ann = new Person("ann@scoreroost.test");
  const ask = async (change: object) => new URL((await ann.open(`/auth/oauth2/authorize?${new URLSearchParams({ ...right, ...change })}`)).headers.get("Location")!, SITE);
  expect((await ask({})).pathname).toBe("/signin");
  for (const signedIn of [false, true]) {
    if (signedIn) await ann.signIn();
    for (const wrong of [{ scope: "nope" }, { response_type: "token" }, { code_challenge: "" }, { resource: "https://evil.test/mcp" }]) expect((await ask(wrong)).origin, JSON.stringify(wrong)).toBe(SITE);
  }
  expect((await ask({ scope: "nope" })).href).toBe(`${SITE}/signin?error=wrong_question`);
});

it("opens the desk to nobody when the owner's address is missing", () => {
  const owner = env.OPS_ROOT_EMAIL;
  for (const none of ["", undefined]) {
    Object.assign(env, { OPS_ROOT_EMAIL: none });
    expect([isOwner(""), isOwner("eve@evil.test")]).toEqual([false, false]);
  }
  Object.assign(env, { OPS_ROOT_EMAIL: owner });
  expect(isOwner(owner.toUpperCase())).toBe(true);
});

it("counts one home as one address", () => {
  expect(homeOf("203.0.113.9")).toBe("203.0.113.9");
  for (const address of ["2001:db8:1:ab02:3:4:5:6", "2001:db8:1:ab02::", "2001:db8:1:abff::9", "2001:db8:1:ab00:ffff::1"]) expect(homeOf(address), address).toBe("2001:db8:1:ab");
  expect(homeOf("2001:db8:1:ac00::1")).toBe("2001:db8:1:ac"); // The next home.
  expect(homeOf("2001:db8::1")).toBe("2001:db8:0:0");
  expect(homeOf("::1")).toBe("0:0:0:0");
});

it("ends a session seven days after the sign-in, however often it is used", async () => {
  const ann = new Person("ann@scoreroost.test");
  await ann.signIn();
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  await env.DB.prepare("UPDATE session SET expiresAt = ?").bind(soon).run();
  expect((await ann.open("/api/me")).status).toBe(200);
  expect(await env.DB.prepare("SELECT DISTINCT expiresAt FROM session").all()).toMatchObject({ results: [{ expiresAt: soon }] });
});

it("logs why sign-in failed, without what it refused", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const ann = new Person("ann@scoreroost.test");
  // What any stranger can send is no fault of ours, and the owner gets no mail about it.
  for (const path of ["/auth/sign-out", "/auth/oauth2/token", "/auth/oauth2/revoke"]) await ann.post(path, { callbackURL: "https://game.example/?email=jane@example.com" });
  expect(await env.DB.prepare("SELECT count(*) AS n FROM ops_error").first("n")).toBe(0);
  await env.DB.exec("ALTER TABLE session RENAME TO away");
  await ann.signIn().catch(() => {});
  await env.DB.exec("ALTER TABLE away RENAME TO session");
  const lines = said.mock.calls.flat().join("\n");
  said.mockRestore();
  expect(lines).toContain('"event":"auth_error"');
  expect(lines).toContain("no such table: session");
  expect(lines).not.toMatch(/jane|game\.example|ann@/);
});

describe("an agent connects", () => {
  it("names one fixed address, on whatever host it is asked", async () => {
    const answer = await call(undefined);
    expect(answer.status).toBe(401);
    expect(answer.headers.get("WWW-Authenticate")).toBe('Bearer resource_metadata="https://mcp.scoreroost.test/.well-known/oauth-protected-resource/mcp", scope="read write"');
    for (const host of ["https://mcp.scoreroost.test", "https://evil.test"]) {
      for (const path of ["", "/mcp"]) {
        const about = await (await worker(`${host}/.well-known/oauth-protected-resource${path}`)).json();
        expect(about).toMatchObject({ resource: MCP, authorization_servers: [`${SITE}/auth`] });
      }
    }
    const server = await (await worker(`${SITE}/.well-known/oauth-authorization-server/auth`)).json<Record<string, unknown>>();
    expect(server).toMatchObject({ issuer: `${SITE}/auth`, authorization_endpoint: `${SITE}/auth/oauth2/authorize`, token_endpoint: `${SITE}/auth/oauth2/token`, code_challenge_methods_supported: ["S256"] });
    expect((await worker("https://evil.test/mcp", { method: "POST" })).status).toBe(404);
    const visit = await worker(MCP, { headers: { Accept: "text/html" } });
    expect(await visit.text()).toContain("for coding agents");
  });

  it("names only addresses that exist", async () => {
    const about = await (await worker(`${SITE}/.well-known/oauth-authorization-server/auth`)).json<Record<string, unknown>>();
    const named = Object.entries(about).filter(([name]) => name.endsWith("_endpoint"));
    expect(named.length).toBeGreaterThan(3);
    for (const [name, url] of named) expect((await worker(url as string, { method: name.startsWith("authorization") ? "GET" : "POST" })).status, name).not.toBe(404);
    expect(Object.keys(about).join()).not.toContain("introspection");
  });

  it("keeps no hidden sign of the name that an agent gives itself", async () => {
    const named = async (client_name: string) => {
      const { client_id } = await (await new Person("eve@evil.test").post("/auth/oauth2/register", { ...new Agent().clientMetadata, client_name })).json<{ client_id: string }>();
      return env.DB.prepare("SELECT name FROM oauthClient WHERE clientId = ?").bind(client_id).first<string | null>("name");
    };
    // Our pages show "nothing" for an agent without a name.
    for (const empty of ["\u200b \u202e", "\u3164", "\n\t"]) expect(await named(empty)).toBeNull();
    expect(await named(" Good\u202e\n agent\u200b ")).toBe("Good agent");
  });

  it("gives tokens for a code once, and a second try with it ends the first tokens", async () => {
    const agent = new Agent();
    await auth(agent, { serverUrl: MCP, fetchFn: agent.send });
    const { back } = await new Person("ann@scoreroost.test").answer(agent.url!);
    const body = { grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: agent.store.verifier, client_id: agent.store.client.client_id, redirect_uri: agent.redirectUrl, resource: MCP };
    const redeem = () => agent.send(`${SITE}/auth/oauth2/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    const first = await (await redeem()).json<{ access_token: string; refresh_token: string }>();
    expect((await call(first.access_token)).status).toBe(200);
    const second = await redeem();
    expect(second.status).toBe(400);
    expect(await second.text()).not.toMatch(/access_token|refresh_token/);
    // Somebody else may have used the code first, so nobody keeps what it gave.
    expect((await call(first.access_token)).status).toBe(401);
    expect((await agent.renew(first.refresh_token)).status).toBe(400);
  });

  it("speaks the version of 2026-07-28 with an agent that asks for it, and the older one with the others", async () => {
    const agent = new Agent();
    await agent.ask(new Person("ann@scoreroost.test"));
    const status = async (client: Client) => {
      await client.connect(new StreamableHTTPClientTransport(new URL(MCP), { authProvider: agent, fetch: agent.send }));
      const { content } = await client.callTool({ name: "get_status", arguments: {} });
      expect(JSON.parse((content as { text: string }[])[0]!.text)).toMatchObject({ access: "read and write" });
      return [client.getNegotiatedProtocolVersion(), client.getProtocolEra()];
    };
    expect(await status(new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } }))).toEqual(["2026-07-28", "modern"]);
    expect(await status(new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: "auto" } }))).toEqual(["2026-07-28", "modern"]);
    expect(await status(new Client({ name: "test", version: "1" }))).toEqual([expect.stringMatching(/^2025-/), "legacy"]);
  });

  it("holds no request open for an agent that waits for changes, because our tools never change", async () => {
    const agent = new Agent();
    await agent.ask(new Person("ann@scoreroost.test"));
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
    const res = await call(agent.store.tokens.access_token, "subscriptions/listen", { _meta, notifications: { toolsListChanged: true } }, { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "subscriptions/listen" });
    expect(res.status).toBe(200);
    const text = await Promise.race([res.text(), new Promise<string>((done) => setTimeout(done, 3000, "still open"))]);
    expect(text).toContain('"resultType":"complete"');
  });

  it("signs the person in on the way, asks once, and then works", async () => {
    const bob = new Person("bob@scoreroost.test");
    const agent = new Agent("Bob's agent");
    const { page, back } = await agent.ask(bob); // Bob was not signed in, so he signs in on the way.
    expect(page.searchParams.get("client_id")).toBe(agent.store.client.client_id);
    expect(await (await bob.open(`/api/agents/${agent.store.client.client_id}`)).json()).toMatchObject({ name: "Bob's agent", email: "bob@scoreroost.test", studios: [{ name: "My studio", role: "owner" }] });
    expect(back.origin).toBe("http://localhost:3118");
    expect((await agent.use("get_status")).body).toMatchObject({ access: "read and write", apps: [] });
    // No plain token in the database.
    const all = await everything();
    expect(all).not.toContain(agent.store.tokens.access_token);
    expect(all).not.toContain(agent.store.tokens.refresh_token);
    const { agents } = await (await bob.open("/api/agents")).json<{ agents: object[] }>();
    expect(agents).toEqual([{ client: agent.store.client.client_id, name: "Bob's agent", write: true, since: expect.any(String), seen: expect.any(String), studio: "My studio" }]);
  });

  it("asks again each time, also when the agent wants silence", async () => {
    const ann = new Person("ann@scoreroost.test");
    await ann.signIn();
    const agent = new Agent();
    await agent.ask(ann);
    const silent = new URL(agent.url!);
    silent.searchParams.set("prompt", "none");
    expect(new URL((await ann.open(silent)).headers.get("Location")!, SITE).pathname).toBe("/connect");
    expect((await ann.open(agent.url!, { method: "POST" })).status).toBe(404);
    // Only the approval page's own signed question can be answered.
    expect((await ann.post("/auth/oauth2/consent", { accept: true, oauth_query: silent.search.slice(1) })).status).toBe(400);
    // And a click on a page that is too old does not cut off the agent that works.
    expect((await call(agent.store.tokens.access_token)).status).toBe(200);
  });

  it("gives nothing when the person says no, and less when they leave out changes", async () => {
    const ann = new Person("ann@scoreroost.test");
    const refused = await new Agent().ask(ann, { accept: false });
    expect(refused.back.searchParams.get("error")).toBe("access_denied");
    expect(refused.back.searchParams.get("code")).toBe(null);

    const reader = new Agent();
    await reader.ask(ann, { write: false });
    expect((await reader.use("get_status")).body.access).toBe("read only");
    expect(await reader.use("create_app", { name: "No" })).toMatchObject({ isError: true, body: { error: "read_only" } });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM app WHERE name = 'No'").first("n")).toBe(0);
  });

  it("stops at the next call when the person stops it, and cannot renew", async () => {
    const [ann, cat] = [new Person("ann@scoreroost.test"), new Person("cat@scoreroost.test")];
    const [one, two, hers] = [new Agent("one"), new Agent("two"), new Agent("hers")];
    await one.ask(ann);
    await two.ask(ann);
    await hers.ask(cat);
    const works = async (agent: Agent) => (await call(agent.store.tokens.access_token)).status;
    const id = one.store.client.client_id;
    expect([await works(one), await works(two), await works(hers)]).toEqual([200, 200, 200]);

    // Somebody else cannot stop it.
    expect(await (await cat.open(`/api/agents/${id}`, { method: "DELETE", headers: { Origin: SITE } })).json()).toEqual({ stopped: 0 });
    expect(await works(one)).toBe(200);
    expect((await ann.open(`/api/agents/${id}`, { method: "DELETE", headers: { Origin: "https://evil.test" } })).status).toBe(403);

    expect(await (await ann.open(`/api/agents/${id}`, { method: "DELETE", headers: { Origin: SITE } })).json()).toEqual({ stopped: 1 });
    expect([await works(one), await works(two)]).toEqual([401, 200]);
    expect((await one.renew()).status).toBe(400);
    await ann.open("/api/agents", { method: "DELETE", headers: { Origin: SITE } });
    expect([await works(two), await works(hers)]).toEqual([401, 200]);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE what GLOB 'agent*' AND what GLOB '*stop*'").all();
    // One line for each agent, because each can reach another studio.
    for (const agent of [one, two]) expect(results.filter(({ what }) => what === `agent.stop ${agent.store.client.client_id}`)).toHaveLength(1);
  });

  it("ends the old tokens when the person approves again", async () => {
    const ann = new Person("ann@scoreroost.test");
    const agent = new Agent();
    await agent.ask(ann);
    const old = { ...agent.store.tokens };
    delete agent.store.tokens;
    await agent.ask(ann);
    expect((await call(old.access_token)).status).toBe(401);
    expect((await agent.renew(old.refresh_token)).status).toBe(400);
    expect((await call(agent.store.tokens.access_token)).status).toBe(200);
  });

  it("may do only what the last approval says, and a code from an earlier one opens nothing", async () => {
    const ann = new Person("ann@scoreroost.test");
    const agent = new Agent();
    await auth(agent, { serverUrl: MCP, fetchFn: worker as typeof fetch });
    const early = (await ann.answer(agent.url!)).back;
    const last = (await ann.answer(agent.url!, { write: false })).back;
    const redeem = (back: URL) => auth(agent, { serverUrl: MCP, fetchFn: worker as typeof fetch, authorizationCode: back.searchParams.get("code")!, iss: back.searchParams.get("iss")! });
    // The token was asked for with more than the person sees in their list.
    await redeem(early);
    expect(agent.store.tokens.scope).toContain("write");
    expect((await call(agent.store.tokens.access_token)).status).toBe(401);
    await redeem(last);
    expect((await agent.use("get_status")).body.access).toBe("read only");
    expect((await agent.use("create_app", { name: "No" })).body.error).toBe("read_only");
    const { agents } = await (await ann.open("/api/agents")).json<{ agents: { client: string; write: boolean }[] }>();
    expect(agents.find(({ client }) => client === agent.store.client.client_id)!.write).toBe(false);
  });

  it("works for an older agent that does not name the server", async () => {
    const agent = new Agent();
    await auth(agent, { serverUrl: MCP, fetchFn: worker as typeof fetch });
    const url = new URL(agent.url!);
    url.searchParams.delete("resource");
    const { back } = await new Person("ann@scoreroost.test").answer(url);
    const body = new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: agent.store.verifier, client_id: agent.store.client.client_id, redirect_uri: agent.redirectUrl });
    const res = await worker(`${SITE}/auth/oauth2/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    expect((await call((await res.json<{ access_token: string }>()).access_token)).status).toBe(200);
  });

  it("renews without the person, also in two windows at the same moment", async () => {
    const ann = new Person("ann@scoreroost.test");
    for (const windows of [2, 2, 2, 6]) {
      const agent = new Agent();
      await agent.ask(ann);
      const answers = await Promise.all(Array.from({ length: windows }, async () => (await agent.renew()).json<{ access_token: string; error?: string }>()));
      expect(answers.map(({ error }) => error)).toEqual(Array(windows).fill(undefined));
      expect(new Set(answers.map((answer) => answer.access_token)).size).toBe(1);
      expect((await call(answers[0]!.access_token)).status).toBe(200);
    }
    // The sealed copy of the new tokens is of use for 30 seconds only.
    const sealed = () => env.DB.prepare("SELECT count(rotationReplayResponse) AS n FROM oauthRefreshToken").first<number>("n");
    expect(await sealed()).toBeGreaterThan(0);
    await cleanD1(env.DB, Date.now() + 60_000);
    expect(await sealed()).toBe(0);
  });

  it("tells the person once when an old token comes back late, and at no other refusal", async () => {
    const eve = new Person("eve-old-token@scoreroost.test");
    await eve.signIn();
    const mails: { to: string; subject: string; text: string }[] = [];
    const before = { MAIL_FROM: env.MAIL_FROM, EMAIL: env.EMAIL };
    Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test", EMAIL: { send: async (mail: (typeof mails)[number]) => void mails.push(mail) } });
    try {
      const [agent, other] = [new Agent(), new Agent("other")];
      await agent.ask(eve);
      await other.ask(eve);
      await vi.waitFor(() => expect(mails).toHaveLength(2)); // The two approvals.
      mails.length = 0;
      const old = agent.store.tokens.refresh_token;
      const { access_token } = await (await agent.renew(old)).json<{ access_token: string }>();
      expect((await agent.renew(old)).status).toBe(200); // Within 30 seconds: another window.
      await env.DB.prepare("UPDATE oauthRefreshToken SET rotationReplayExpiresAt = '2026-01-01T00:00:00.000Z', rotationReplayResponse = NULL WHERE rotationReplayExpiresAt IS NOT NULL AND clientId = ?").bind(agent.store.client.client_id).run();
      expect((await other.renew(old)).status).toBe(400); // Another agent.
      expect((await agent.renew("A".repeat(32))).status).toBe(400); // No token of ours.
      await new Promise((done) => setTimeout(done, 100));
      expect(mails).toEqual([]);
      expect((await call(access_token)).status).toBe(200);

      expect((await agent.renew(old)).status).toBe(400);
      expect((await call(access_token)).status).toBe(401);
      await vi.waitFor(() => expect(mails.map(({ to, subject }) => [to, subject])).toEqual([[eve.email, "An agent lost its access"]]));
      expect(mails[0]!.text).not.toMatch(/https?:/);
      expect(mails[0]!.text).not.toContain(old);
      expect((await agent.renew(old)).status).toBe(400);
      await new Promise((done) => setTimeout(done, 100));
      expect(mails).toHaveLength(1);
    } finally {
      Object.assign(env, before);
    }
  });

  it("refuses a token of another kind, a web page, and a person who left", async () => {
    const dan = new Person("dan@scoreroost.test");
    const agent = new Agent();
    await agent.ask(dan);
    const token = agent.store.tokens.access_token;
    expect((await call(agent.store.tokens.refresh_token)).status).toBe(401);
    expect((await call(`sr_sk_${"a".repeat(43)}`)).status).toBe(401);
    expect((await call(token, undefined, undefined, { Origin: "https://evil.test" })).status).toBe(403);
    expect((await worker(`${SITE}/v1/boards`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
    // The cookie of the browser opens nothing here.
    expect((await dan.open(MCP, { method: "POST" })).status).toBe(401);
    await env.DB.prepare("DELETE FROM member WHERE user = (SELECT id FROM user WHERE email = 'dan@scoreroost.test')").run();
    expect((await call(token)).status).toBe(401);
  });

  it("goes away when nobody uses it: agents without an approval after 90 days, dead approvals after their tokens", async () => {
    const ann = new Person("ann@scoreroost.test");
    const agent = new Agent();
    await agent.ask(ann);
    const id = agent.store.client.client_id;
    const stray = await (await worker(`${SITE}/auth/oauth2/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(new Agent("stray").clientMetadata) })).json<{ client_id: string }>();
    const DAY = 86_400_000;
    await cleanD1(env.DB, Date.now());
    expect([await count("oauthClient", stray.client_id), await count("oauthConsent", id)]).toEqual([1, 1]);
    await cleanD1(env.DB, Date.now() + 2 * DAY);
    expect([await count("oauthClient", stray.client_id), await count("oauthConsent", id), await count("oauthRefreshToken", id)]).toEqual([1, 1, 1]);
    await cleanD1(env.DB, Date.now() + 91 * DAY);
    expect([await count("oauthClient", id), await count("oauthConsent", id), await count("oauthRefreshToken", id), await count("oauthAccessToken", id)]).toEqual([0, 0, 0, 0]);
    expect(await count("oauthClient", stray.client_id)).toBe(0);
    expect(await env.DB.prepare("SELECT (SELECT count(*) FROM session) + (SELECT count(*) FROM verification) AS n").first("n")).toBe(0);
  });
});
