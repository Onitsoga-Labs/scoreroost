import { env, exports } from "cloudflare:workers";
import { randomBytes, randomUUID } from "node:crypto";
import { Client, type OAuthClientProvider, StreamableHTTPClientTransport, auth } from "@modelcontextprotocol/client";
import { onTestFinished, vi } from "vitest";
import type { Store } from "../worker/app-object/store";
import { type Actor, type App, PREFIX, addKey, createApp, hashOfKey } from "../worker/apps";
import { auth as ours } from "../worker/auth";
import { ownedBy } from "../worker/gate";
import { addPublicKey } from "../worker/public-keys";
import type { SecretKind } from "../worker/which-key";

export const SITE = env.AUTH_ORIGIN;
export const MCP = env.MCP_URL;

/** Every request goes to our Worker, whatever its host, as on the real addresses. */
export const worker = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => exports.default.fetch(new Request(input as RequestInfo, init), { redirect: "manual" });

/** A limiter that lets each key through `most` times. The real one starts again each minute, and a test that waits for it fails when a minute ends in between. */
export function countingLimit(name: "LIMIT_OPEN" | "LIMIT_MCP" | "LIMIT_PLAYER" | "LIMIT_PLAYERS" | "LIMIT_PUBLIC" | "LIMIT_STEAM" | "LIMIT_VISITOR", most = 2) {
  const seen = new Map<string, number>();
  return vi.spyOn(env[name], "limit").mockImplementation(async ({ key }) => (seen.set(key, (seen.get(key) ?? 0) + 1), { success: seen.get(key)! <= most }));
}

/** The studio that a person owns, as the actor of a call. A person who has none gets one, without the page. */
export async function studioOf(db: D1Database, user: string): Promise<Actor> {
  const owned = () => db.prepare(ownedBy("?")).bind(user).first<string>("workspace");
  if (!(await owned())) await madeStudio(user, user);
  return { user, workspace: (await owned())!, role: "owner" };
}
/** The owner of a studio that is there. */
export const ownerOf = async (workspace: string): Promise<Actor> => ({ user: (await env.DB.prepare("SELECT user FROM member WHERE workspace = ? AND role = 'owner'").bind(workspace).first<string>("user"))!, workspace, role: "owner" });
/** A studio with an id of the test's own, and its owner. An owner that is not there is made too. */
export async function madeStudio(id: string, user = `owner of ${id}`) {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, \'\', ?2, 1, 0, 0) ON CONFLICT DO NOTHING').bind(user, `${user.replaceAll(/\W/g, "-")}@made.test`),
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES (?1, ?1, 0) ON CONFLICT DO NOTHING").bind(id),
    env.DB.prepare("INSERT INTO member VALUES (?, ?, 'owner', 0) ON CONFLICT DO NOTHING").bind(id, user),
  ]);
}
/** A new secret key of an app. */
export async function secretFor(actor: Actor, app: App, kind?: SecretKind) {
  const secret = `sr_sk_${randomBytes(32).toString("base64url")}`;
  await addKey(env.DB, actor, app, { name: kind ?? "server", prefix: secret.slice(0, PREFIX), hash: hashOfKey(secret), kind });
  return secret;
}
/** A live app with a secret and a public key, in a studio that is there. */
export async function liveApp(actor: Actor, { name = "Game", origins = [] }: { name?: string; origins?: string[] } = {}) {
  const app = (await createApp(env.DB, actor, name))!;
  const secret = await secretFor(actor, app);
  const { key } = (await addPublicKey(env.DB, actor, app, { name: "website", origins })) as { key: string };
  return { app, secret, key };
}

let people = 0;
/** A person with a browser, at an address of their own. */
export class Person {
  cookies = new Map<string, string>();
  address = `192.0.2.${++people}`;
  fetch = worker;
  /** `studio`: whether they make a studio when they first sign in. Most people of a test need one. */
  constructor(readonly email: string, readonly studio = true) {}

  async open(url: string | URL, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const Cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const res = await this.fetch(new URL(url, SITE), { ...init, headers: { Cookie, "Sec-Fetch-Mode": "navigate", "CF-Connecting-IP": this.address, ...init.headers } });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (/Max-Age=0/i.test(line)) this.cookies.delete(name!);
      else this.cookies.set(name!, value!);
    }
    return res;
  }
  post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    this.open(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: SITE, "Sec-Fetch-Mode": "cors", ...headers } });

  /** Signs in with a real code, and says where the browser goes next. How a code is asked for and sent is in code.test.ts. Somebody added them before, as worker/add-login.ts does, unless a test says otherwise. */
  async signIn({ query, added = true }: { query?: string; added?: boolean } = {}) {
    if (added)
      await env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, '', ?2, 0, ?3, ?3) ON CONFLICT DO NOTHING`)
        .bind(randomUUID().replaceAll("-", ""), this.email.toLowerCase(), new Date().toISOString())
        .run();
    const code = await (await ours()).api.createVerificationOTP({ body: { email: this.email, type: "sign-in" } });
    // Nobody signs in on a service that cannot send mail. A test that turns the mails off still needs its people.
    const from = env.MAIL_FROM;
    Object.assign(env, { MAIL_FROM: from || "sign-in@scoreroost.test" });
    const res = await this.post("/auth/code/check", { email: this.email, code, ...(query && { oauth_query: query }) });
    Object.assign(env, { MAIL_FROM: from });
    const { url, error } = await res.json<{ url?: string; error?: string }>();
    // Signing in again must not make a second one.
    const owns = () => env.DB.prepare("SELECT 1 FROM member JOIN user ON user.id = member.user WHERE email = ? AND role = 'owner'").bind(this.email).first();
    if (url && this.studio && !(await owns())) await (await this.post("/api/studios", { name: "My studio" })).body?.cancel();
    return { to: url ? new URL(url, SITE) : undefined, error };
  }

  /** Opens an agent's address, signs in when asked, and answers on our page. */
  async answer(url: URL, { accept = true, write = true, manage = false, studio }: { accept?: boolean; write?: boolean; manage?: boolean; studio?: string } = {}) {
    let to = new URL((await this.open(url)).headers.get("Location")!, SITE);
    if (to.pathname === "/signin") to = (await this.signIn({ query: to.search.slice(1) })).to as URL;
    if (to.pathname !== "/connect") throw new Error(`Not our page: ${to}`);
    const scope = to.searchParams.get("scope")!.split(" ").filter((name) => (write || name !== "write") && (manage || name !== "manage")).join(" ");
    const res = await this.post("/auth/oauth2/consent", { accept, oauth_query: to.search.slice(1), ...(accept && { scope, studio }) });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return { page: to, back: new URL((await res.json<{ url: string }>()).url) };
  }
}

/** Calls the API of our pages as a person, as a page does. `at` is what each path of a file starts with. */
export const api = (at = "") => async (who: Person, method: string, path: string, body?: unknown) => {
  const res = await who.open(`${at}${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
/** The status and the code of an error, or only the status when it went well. */
export const saidBy = (at = "") => async (...asked: Parameters<ReturnType<typeof api>>) => {
  const { status, body } = await api(at)(...asked);
  return body.error ? [status, body.error] : [status];
};

let agents = 0;
/** What a coding agent keeps on disk. */
export class Agent implements OAuthClientProvider {
  store: Record<string, any> = {};
  url?: URL;
  client?: Client;
  /** From an address of its own, as a person: agents have a count for each address. */
  address = `198.51.100.${++agents}`;
  send = ((url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("CF-Connecting-IP", this.address);
    return worker(url as string, { ...init, headers } as RequestInit);
  }) as typeof fetch;
  constructor(readonly name = "Test agent", readonly redirectUrl = "http://localhost:3118/callback") {}
  get clientMetadata() {
    return { client_name: this.name, redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }
  state = () => "state-1";
  clientInformation = () => this.store.client;
  saveClientInformation = (value: unknown) => void (this.store.client = value);
  tokens = () => this.store.tokens;
  saveTokens = (value: unknown) => void (this.store.tokens = value);
  saveCodeVerifier = (value: string) => void (this.store.verifier = value);
  codeVerifier = () => this.store.verifier;
  redirectToAuthorization = (url: URL) => void (this.url = url);
  discoveryState = () => this.store.discovery;
  saveDiscoveryState = (value: unknown) => void (this.store.discovery = value);

  /** Asks for access, as an agent does after its first 401. */
  async ask(person: Person, answer?: Parameters<Person["answer"]>[1]) {
    const options = { serverUrl: MCP, fetchFn: this.send };
    const first = await auth(this, options);
    if (first !== "REDIRECT") throw new Error(first);
    const { page, back } = await person.answer(this.url!, answer);
    const code = back.searchParams.get("code");
    if (code) await auth(this, { ...options, authorizationCode: code, iss: back.searchParams.get("iss") ?? undefined });
    return { page, back };
  }
  async connect() {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(MCP), { authProvider: this, fetch: this.send }));
    return client;
  }
  /** One tool, and its answer as data. */
  async use(tool: string, input: object = {}) {
    this.client ??= await this.connect();
    const { content, isError } = await this.client.callTool({ name: tool, arguments: input as Record<string, unknown> });
    const { text } = (content as { text: string }[])[0]!;
    return { isError: !!isError, text, body: text.startsWith("{") ? JSON.parse(text) : undefined };
  }
  renew = (token = this.store.tokens.refresh_token) =>
    this.send(`${SITE}/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token, client_id: this.store.client.client_id, resource: MCP }),
    });
}

/** A plain call with a token as it is, and no renewal. */
export const call = (token: string | undefined, method = "tools/list", params: object = {}, headers: Record<string, string> = {}) =>
  worker(MCP, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

/** One made-up row of a player in any table of an app, for a test that must know every table. */
export function fill(store: Store, table: string, player: number, more: Record<string, SqlStorageValue> = {}) {
  const known: Record<string, SqlStorageValue> = { player, kind: "move", segment: null, ends: Number.MAX_SAFE_INTEGER, ...more };
  const columns = store.all<{ name: string; type: string; needed: number }>('SELECT name, type, ("notnull" OR pk) AS needed FROM pragma_table_info(?)', table).filter(({ name, needed }) => needed || name === "player" || name in more);
  const value = ({ name, type }: { name: string; type: string }) => (name in known && !(name === "kind" && type === "INTEGER") ? known[name]! : type === "TEXT" ? (name.endsWith("_json") ? "[0]" : `${table}-${player}`) : 1);
  store.all(`INSERT INTO ${table} (${columns.map(({ name }) => `"${name}"`)}) VALUES (${columns.map(() => "?")})`, ...columns.map(value));
}

let ahead = 0;
/** Lets the 5 seconds go by in which the Worker remembers a public key. The clock goes on, and is right again after the test. */
export function forgetKeys() {
  ahead += 5000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => new Date().getTime() + ahead);
  onTestFinished(() => void clock.mockRestore());
}
