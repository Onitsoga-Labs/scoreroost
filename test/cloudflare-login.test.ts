import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auth, barredHash } from "../worker/auth";
import type { Door, OpsSettings, People } from "../worker/contract";
import { ownPage } from "../worker/own-page";
import { forgetKeys } from "../worker/provider-token";
import { Agent, MCP, Person, SITE, countingLimit, worker } from "./agent";

/* Cloudflare's login in a copy. The keys of the team are made here, and its address is answered here. */

const TEAM = "acme.cloudflareaccess.com";
const AUD = "a1".repeat(32);
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const HEADER = "Cf-Access-Jwt-Assertion";
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const DAY = 86_400;
const CODES = { SIGN_IN: "codes", ACCESS_TEAM: "", ACCESS_AUD: "" };
const RIGHT = { SIGN_IN: "cloudflare", ACCESS_TEAM: TEAM, ACCESS_AUD: AUD };
const b64 = (value: string | object) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);

let pairs: { team: CryptoKeyPair; stranger: CryptoKeyPair };
let served: () => Promise<Response>;
let asked: string[] = [];
let logged: string[] = [];

beforeAll(async () => {
  const pair = () => crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
  pairs = { team: await pair(), stranger: await pair() };
});
beforeEach(() => {
  forgetKeys();
  Object.assign(env, RIGHT);
  [asked, logged] = [[], []];
  served = async () => {
    const { kty, n, e } = (await crypto.subtle.exportKey("jwk", pairs.team.publicKey)) as JsonWebKey;
    return Response.json({ keys: [{ kty, n, e, kid: "team", alg: "RS256", use: "sig" }], public_cert: { kid: "team", cert: "x" } });
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    asked.push(String(input instanceof Request ? input.url : input));
    if (asked.at(-1) !== CERTS) throw new Error("No other address is asked.");
    return served();
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.assign(env, CODES);
  await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'last_day'").run();
});

type Changes = { claims?: object; head?: object; by?: keyof typeof pairs };
async function token(email: string, { claims = {}, head = {}, by = "team" }: Changes = {}) {
  const body = `${b64({ alg: "RS256", kid: "team", ...head })}.${b64({ aud: [AUD], email, exp: now() + DAY, iat: now(), nbf: now(), iss: `https://${TEAM}`, type: "app", identity_nonce: "n", sub: "someone", country: "NL", ...claims })}`;
  return `${body}.${Buffer.from(await crypto.subtle.sign(RSA, pairs[by].privateKey, new TextEncoder().encode(body))).toString("base64url")}`;
}
/** Where the browser goes after the guarded address, and what it hears there. */
async function arrive(who: Person, jwt?: string, query = "") {
  const res = await who.open(`/auth/cloudflare${query}`, { headers: jwt ? { [HEADER]: jwt } : {} });
  expect([res.status, res.headers.get("Cache-Control")]).toEqual([302, "no-store"]);
  const to = new URL(res.headers.get("Location")!);
  expect(to.origin).toBe(SITE);
  return { to, page: to.pathname + to.search, error: to.searchParams.get("error") };
}
const enter = async (who: Person, changes?: Changes, query?: string) => arrive(who, await token(who.email, changes), query);
const me = async (who: Person) => (await who.open("/api/me")).json<{ email?: string }>();
const rows = (table: "user" | "session" | "verification") => env.DB.prepare(`SELECT count(*) AS n FROM "${table}"`).first<number>("n");
const door = async () => (await worker(`${SITE}/api/door`)).json<Door>();
const status = async (path: string, init?: RequestInit) => (await worker(`${SITE}${path}`, init)).status;
const post = { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json" }, body: "{}" };

describe("a person whom Cloudflare let in", () => {
  it("gets an account and a session without being added, and leaves only the address here", async () => {
    const ann = new Person("ann@example.com", false);
    const before = await rows("verification");
    const jwt = await token("Ann@Example.com"); // With capitals, as Cloudflare may send it.
    expect(await arrive(ann, jwt)).toMatchObject({ page: "/app", error: null });
    expect(await me(ann)).toMatchObject({ email: "ann@example.com", ops: false });
    expect(await env.DB.prepare("SELECT name, image, emailVerified FROM user WHERE email = 'ann@example.com'").all()).toMatchObject({ results: [{ name: "", image: null, emailVerified: 1 }] });
    expect(await rows("verification")).toBe(before); // No code, and no count.
    expect([...ann.cookies.keys()]).toEqual(["__Host-scoreroost.session_token"]);
    // The same person again, and not a second account.
    await enter(ann);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM user WHERE email LIKE 'ann@%'").first("n")).toBe(1);
    expect(asked).toEqual([CERTS]);
    expect(logged.join()).toBe("");
  });

  it("stays signed in until the token ends, and 7 days at most", async () => {
    const ends = async (email: string) => {
      const row = await env.DB.prepare("SELECT s.expiresAt, s.createdAt FROM session s JOIN user u ON u.id = s.userId WHERE u.email = ? ORDER BY s.createdAt DESC").bind(email).first<{ expiresAt: string; createdAt: string }>();
      return [Date.parse(row!.expiresAt), Date.parse(row!.createdAt)] as const;
    };
    const exp = now() + 3600;
    const bob = new Person("bob@example.com", false);
    await enter(bob, { claims: { exp, iat: now() - 7200, nbf: now() - 7200 } }); // An older token: the session is new all the same.
    const [end, start] = await ends(bob.email);
    expect(end).toBe(exp * 1000);
    expect(Math.abs(start - Date.now())).toBeLessThan(10_000);
    expect((await bob.open("/api/me")).status).toBe(200);
    vi.useFakeTimers({ now: exp * 1000 + 1000, toFake: ["Date"] });
    expect((await bob.open("/api/me")).status).toBe(401);
    vi.useRealTimers();
    const cas = new Person("cas@example.com", false);
    await enter(cas, { claims: { exp: now() + 30 * DAY } });
    const [late, began] = await ends(cas.email);
    expect(Math.abs(late - began - 7 * DAY * 1000)).toBeLessThan(5000);
  });

  it("is the owner of the copy with the one address, always", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('last_day', '2099-01-01')").run();
    const owner = new Person(env.OPS_ROOT_EMAIL, false);
    expect((await enter(owner)).page).toBe("/app");
    expect(await me(owner)).toMatchObject({ ops: true });
    expect(await (await owner.open("/api/ops/settings")).json<OpsSettings>()).toMatchObject({ cloudflare: { team: TEAM } });
  });

  it("stays out when we barred them, or when they are new and the service ends", async () => {
    const [bad, late, known] = [new Person("bad@example.com"), new Person("late@example.com"), new Person("known@example.com", false)];
    await enter(known);
    const before = [await rows("user"), await rows("session")];
    await env.DB.prepare("INSERT INTO barred (hash, until) VALUES (?, ?)").bind(barredHash(bad.email), Date.now() + 1e6).run();
    expect((await enter(bad)).page).toBe("/signin?error=sign_up_closed");
    await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('last_day', '2099-01-01')").run();
    expect((await enter(late)).page).toBe("/signin?error=sign_up_closed");
    expect([await rows("user"), await rows("session")]).toEqual(before);
    expect((await enter(known)).page).toBe("/app");
  });

  it("takes the place of whoever was signed in here before", async () => {
    const browser = new Person("dan@example.com", false);
    await enter(browser);
    const old = [...browser.cookies][0]!.join("=");
    await arrive(browser, await token("eve@example.com"));
    expect(await me(browser)).toMatchObject({ email: "eve@example.com" });
    expect(await status("/api/me", { headers: { Cookie: old } })).toBe(401);
  });

  it("can come in twice at the same moment, also as somebody new", async () => {
    const tabs = [new Person("fay@example.com", false), new Person("fay@example.com", false), new Person("fay@example.com", false)];
    expect((await Promise.all(tabs.map((tab) => enter(tab)))).map(({ page }) => page)).toEqual(["/app", "/app", "/app"]);
    for (const tab of tabs) expect(await me(tab)).toMatchObject({ email: "fay@example.com" });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM user WHERE email = 'fay@example.com'").first("n")).toBe(1);
  });

  it("goes to a page of ours only", async () => {
    const ann = new Person("ann@example.com", false);
    const go = async (next: string) => (await enter(ann, {}, `?next=${encodeURIComponent(next)}`)).page;
    for (const page of ["/app/s/one/people?x=1", "/ops", "/connect"]) expect(await go(page)).toBe(page);
    for (const bad of ["//evil.test", "/\\evil.test", "https://evil.test/app", "/apple", "/auth/cloudflare", "/app/../auth/cloudflare?next=/app", "/app/%2e%2e//evil.test", "javascript:alert(1)", "/app\r\nX: 1/../../signin", ""]) expect(await go(bad), bad).toBe("/app");
    expect(ownPage(null)).toBe("/app");
  });
});

describe("a token that is not right", () => {
  const nobody = async (come: (who: Person) => ReturnType<typeof arrive>, error: string, what: string) => {
    const before = [await rows("user"), await rows("session")];
    const eve = new Person("eve@example.org", false);
    expect((await come(eve)).page, what).toBe(`/signin?next=%2Fconnect&error=${error}`);
    expect([...eve.cookies], what).toEqual([]);
    expect([await rows("user"), await rows("session")], what).toEqual(before);
  };
  const NEXT = "?next=/connect";

  it("opens nothing", async () => {
    const wrong: Record<string, Changes> = {
      "another key": { by: "stranger" },
      "an unknown key": { head: { kid: "other" } },
      "another team": { claims: { iss: "https://evil.cloudflareaccess.com" } },
      "the team without https": { claims: { iss: TEAM } },
      "another application": { claims: { aud: ["b2".repeat(32)] } },
      "an audience that is no list": { claims: { aud: AUD } },
      "an end that passed": { claims: { exp: now() - 5 } },
      "a start that waits": { claims: { nbf: now() + 600 } },
      "a time from later": { claims: { iat: now() + 600 } },
      "a service": { claims: { email: undefined, common_name: "ci.access", sub: "" } },
      "no real address": { claims: { email: "eve" } },
      // The Kelvin sign turns into a plain k in lower case, and that would be somebody else.
      "a letter that only looks like ours": { claims: { email: "\u212Aim@example.org" } },
      "a domain that only looks like ours": { claims: { email: "eve@boo\u212A.example" } },
      "the whole team": { claims: { type: "org" } },
      "no type": { claims: { type: undefined } },
    };
    for (const [what, changes] of Object.entries(wrong)) await nobody((eve) => enter(eve, changes, NEXT), "wrong_cloudflare_token", what);
  });

  it("opens nothing without a signature of the team, whatever its head says", async () => {
    const [, body] = (await token("eve@example.org")).split(".");
    const { n } = (await crypto.subtle.exportKey("jwk", pairs.team.publicKey)) as JsonWebKey;
    const hmac = await crypto.subtle.importKey("raw", Buffer.from(n!, "base64url"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const head = b64({ alg: "HS256", kid: "team" });
    const signed = `${head}.${body}.${Buffer.from(await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(`${head}.${body}`))).toString("base64url")}`;
    for (const jwt of [`${b64({ alg: "none", kid: "team" })}.${body}.`, signed, `${b64({ alg: "RS256", kid: "team" })}.${body}.`, "x", "a.b.c"]) await nobody((eve) => arrive(eve, jwt, NEXT), "wrong_cloudflare_token", jwt.slice(0, 30));
  });

  it("is not looked for outside the header", async () => {
    await nobody((eve) => arrive(eve, undefined, NEXT), "not_guarded", "no header");
    const eve = new Person("eve@example.org", false);
    eve.cookies.set("CF_Authorization", await token(eve.email));
    expect((await arrive(eve)).error).toBe("not_guarded");
    expect(asked).toEqual([]);
  });

  it("waits when Cloudflare does not answer, and leaves nothing of the person in the log", async () => {
    served = async () => new Response("down", { status: 503 });
    await nobody((eve) => enter(eve, {}, NEXT), "cloudflare_unavailable", "keys");
    expect(logged.length).toBe(1);
    const jwt = await token("eve@example.org");
    for (const secret of ["eve@", "example.org", ...jwt.split(".")]) expect(logged.join()).not.toContain(secret);
  });

  it("takes no key from a list that is over its time when Cloudflare does not answer, because it can be taken back since", async () => {
    const ann = new Person("ann@example.com", false);
    expect((await enter(ann)).error).toBe(null);
    vi.useFakeTimers({ now: Date.now() + 3600_000 + 1000, toFake: ["Date"] }); // The list counts for an hour.
    served = async () => new Response("down", { status: 500 });
    expect((await enter(ann)).error).toBe("cloudflare_unavailable");
    expect(asked).toHaveLength(2);
  });

  it("says nothing of a failure of ours but its name", async () => {
    vi.spyOn((await auth()).api, "signInWithCloudflare").mockRejectedValue(new Error("eve@example.org"));
    await nobody((eve) => enter(eve, {}, NEXT), "internal", "failure");
    expect(logged).toEqual([JSON.stringify({ event: "cloudflare_sign_in_failed", name: "Error" })]);
  });
});

describe("the settings", () => {
  const codesClosed = async () => expect([await status("/auth/puzzle"), await status("/auth/code", post)]).toEqual([404, 404]);

  it("open Cloudflare's way with the right three only, and never the mailed codes", async () => {
    const wrong = [
      { ACCESS_TEAM: "", ACCESS_AUD: "" }, { ACCESS_TEAM: "" }, { ACCESS_AUD: "" }, { ACCESS_TEAM: undefined, ACCESS_AUD: undefined },
      { ACCESS_TEAM: "acme" }, { ACCESS_TEAM: `https://${TEAM}` }, { ACCESS_TEAM: "evil.test/.cloudflareaccess.com" }, { ACCESS_TEAM: `${TEAM}.evil.test` }, { ACCESS_TEAM: `${TEAM}\n` },
      { ACCESS_AUD: AUD.slice(1) }, { ACCESS_AUD: AUD.toUpperCase() },
    ];
    for (const change of wrong) {
      Object.assign(env, RIGHT, change);
      expect((await enter(new Person("ann@example.com"))).page, JSON.stringify(change)).toBe("/signin?error=login_not_set_up");
      expect(await door()).toMatchObject({ ready: false, cloudflare: { team: null } });
      await codesClosed();
    }
    expect(asked).toEqual([]);
    Object.assign(env, RIGHT);
    expect(await door()).toMatchObject({ ready: false, cloudflare: { team: TEAM } });
    await codesClosed();
  });

  it("take every word but `codes` as Cloudflare's login", async () => {
    for (const SIGN_IN of ["", "code", "Codes", "codes ", "off", undefined]) {
      Object.assign(env, { SIGN_IN });
      await codesClosed();
      expect((await enter(new Person("ann@example.com"))).page, SIGN_IN).toBe("/app");
    }
  });

  it("leave no such address where the codes are on", async () => {
    Object.assign(env, { SIGN_IN: "codes" });
    const res = await new Person("ann@example.com").open("/auth/cloudflare", { headers: { [HEADER]: await token("ann@example.com") } });
    expect([res.status, res.headers.getSetCookie()]).toEqual([404, []]);
    expect(await door()).not.toHaveProperty("cloudflare");
    expect(await status("/auth/puzzle")).toBe(200);
  });

  it("leave the spare code open", async () => {
    const owner = new Person(env.OPS_ROOT_EMAIL, false);
    Object.assign(env, { ACCESS_TEAM: "" });
    expect((await owner.signIn()).to!.pathname).toBe("/app");
    expect(await me(owner)).toMatchObject({ ops: true });
    expect(await (await owner.open("/api/ops/settings")).json<OpsSettings>()).toMatchObject({ cloudflare: { team: null } }); // The desk says what is wrong.
    // Its own rules stay: a code opens no new account for an address that nobody added.
    expect((await new Person("new@example.org").signIn({ added: false })).error).toBe("sign_up_closed");
  });
});

it("ends the setup password of the copy, used or not, and a new one works", async () => {
  const type = async (password: string) => (await new Person(env.OPS_ROOT_EMAIL, false).open("/auth/setup", { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify({ password }) })).status;
  try {
    env.SETUP_PASSWORD = "never used";
    // Somebody whom Cloudflare did not let in ends nothing.
    expect((await arrive(new Person("eve@example.org", false), await token("eve@example.org", { by: "stranger" }))).error).toBeTruthy();
    expect(await door()).toMatchObject({ setup: "open" });
    for (let i = 0; i < 2; i++) expect((await enter(new Person("ann@example.com", false))).page).toBe("/app");
    expect(await door()).toMatchObject({ setup: "used" });
    expect(await type("never used")).toBe(400);
    env.SETUP_PASSWORD = "for the day on which the login fails";
    expect(await type(env.SETUP_PASSWORD)).toBe(200);
  } finally {
    delete env.SETUP_PASSWORD;
  }
});

it("lets the person in when the setup password could not be ended, and ends it the next time", async () => {
  env.SETUP_PASSWORD = "not ended yet";
  await env.DB.prepare("CREATE TRIGGER no_end BEFORE INSERT ON verification WHEN NEW.id LIKE 'setup used %' BEGIN SELECT RAISE(ABORT, 'made up'); END").run();
  try {
    const ann = new Person("ann@example.com", false);
    expect((await enter(ann)).page).toBe("/app");
    expect(await me(ann)).toMatchObject({ email: "ann@example.com" });
    expect(await door()).toMatchObject({ setup: "open" });
    await env.DB.prepare("DROP TRIGGER no_end").run();
    await enter(ann);
    expect(await door()).toMatchObject({ setup: "used" });
  } finally {
    await env.DB.prepare("DROP TRIGGER IF EXISTS no_end").run();
    delete env.SETUP_PASSWORD;
  }
});

it("is no longer waited for once they came in, when an admin had added them", async () => {
  const owner = new Person(env.OPS_ROOT_EMAIL, false);
  await enter(owner);
  const { id } = await (await owner.post("/api/studios", { name: "Guarded" })).json<{ id: string }>();
  expect((await owner.post(`/api/people/${id}/members`, { email: "hal@example.com", role: "member" })).status).toBe(200);
  const hal = async () => (await (await owner.open("/api/people")).json<People>()).workspaces.find((one) => one.id === id)!.people!.find(({ email }) => email === "hal@example.com")!.waits;
  expect(await hal()).toBe(true);
  expect((await enter(new Person("hal@example.com", false))).page).toBe("/app");
  expect(await hal()).toBe(false);
});

it("cannot be reached past the guarded address", async () => {
  const eve = new Person("eve@example.org", false);
  const body = { email: env.OPS_ROOT_EMAIL, until: Date.now() + 1e9 };
  for (const path of ["/auth/sign-in/cloudflare", "/auth/cloudflare", "/auth/cloudflare/x", "/auth//sign-in/cloudflare"]) expect((await eve.post(path, body)).status, path).toBe(404);
  // Better Auth itself does not know it either.
  const own = await (await auth()).handler(new Request(`${SITE}/auth/sign-in/cloudflare`, { method: "POST", headers: post.headers, body: JSON.stringify(body) }));
  expect(own.status).toBe(404);
  expect([...eve.cookies]).toEqual([]);
});

it("counts the tries of one visitor", async () => {
  countingLimit("LIMIT_OPEN", 1);
  const eve = new Person("eve@example.org", false);
  expect([(await arrive(eve)).error, (await enter(eve)).error]).toEqual(["not_guarded", "slow_down"]);
});

describe("the question of an agent", () => {
  /** Where the sign-in page stands with the question of a new agent. */
  async function question(who: Person, prompt?: string) {
    const { client_id } = await (await who.post("/auth/oauth2/register", new Agent().clientMetadata)).json<{ client_id: string }>();
    const asks = new URLSearchParams({ response_type: "code", client_id, redirect_uri: "http://localhost:3118/callback", scope: "read write", state: "s", code_challenge: "a".repeat(43), code_challenge_method: "S256", resource: MCP, ...(prompt && { prompt }) });
    const page = new URL((await who.open(`/auth/oauth2/authorize?${asks}`)).headers.get("Location")!, SITE);
    expect(page.pathname).toBe("/signin");
    return page.search;
  }

  it("goes on to our page, also when it wants a new sign-in", async () => {
    const ann = new Person("ann@example.com");
    expect((await enter(ann, {}, await question(ann))).to.pathname).toBe("/connect");
    // She is signed in now. The question asks for a new sign-in, and gets it: no circle.
    const again = await enter(ann, {}, await question(ann, "login"));
    expect(again.to.pathname).toBe("/connect");
    expect(again.to.searchParams.has("client_id")).toBe(true);
    expect(await me(ann)).toMatchObject({ email: ann.email });
  });

  it("lets the agent in at its end", async () => {
    const ann = new Person("gus@example.com");
    ann.signIn = async ({ query } = {}) => {
      const { to } = await enter(ann, {}, `?${query}`);
      await ann.post("/api/studios", { name: "My studio" });
      return { to, error: undefined };
    };
    const agent = new Agent();
    await agent.ask(ann);
    expect((await agent.use("get_status")).isError).toBe(false);
  });

  it("that is over or was changed opens no session, and stays in the address", async () => {
    const ann = new Person("ann@example.com", false);
    const asks = await question(ann);
    const before = await rows("session");
    const changed = asks.replace("scope=read", "scope=write");
    expect(changed).not.toBe(asks);
    for (const [query, late] of [[changed, 0], [asks, 601_000]] as const) {
      const jwt = await token(ann.email);
      if (late) vi.useFakeTimers({ now: Date.now() + late, toFake: ["Date"] });
      const { to, error } = await arrive(ann, jwt, query);
      expect([to.pathname, error]).toEqual(["/signin", "sign_in_expired"]);
      to.searchParams.delete("error");
      expect(to.search).toBe(`?${new URLSearchParams(query)}`);
      expect([[...ann.cookies], await rows("session")]).toEqual([[], before]);
    }
  });

  it("that asks for more than its agent may have stays on our site, and the session keeps its cookie", async () => {
    const ann = new Person("ann@example.com", false);
    const asks = await question(ann);
    await env.DB.prepare(`UPDATE oauthClient SET scopes = '["read"]' WHERE clientId = ?`).bind(new URLSearchParams(asks).get("client_id")).run();
    const { to, error } = await enter(ann, {}, asks);
    expect([to.pathname, error]).toEqual(["/signin", "wrong_question"]);
    expect(await me(ann)).toMatchObject({ email: ann.email });
  });

  it("works on after a refusal, without the word of it", async () => {
    const ann = new Person("ann@example.com", false);
    const { to } = await arrive(ann, undefined, await question(ann));
    to.searchParams.delete("error"); // As src/door.tsx does.
    expect((await enter(ann, {}, to.search)).to.pathname).toBe("/connect");
  });
});
