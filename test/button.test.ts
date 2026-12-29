import { env } from "cloudflare:workers";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, inject, it } from "vitest";
import { type Repo, deploy, update, updateLink, updateWorkflow } from "../scripts/button";
import { BASE, BUILT, CONFIG, GUARDED, type Hands, OPEN, SECRETS, Stop } from "../scripts/install";
import { readJsonc } from "../scripts/scan-build";
import { ownCopy, ownCopyBody } from "../site/own-copy";
import { BUTTON } from "../worker/website";
import type { Nights } from "./node";

/* A copy from Cloudflare's deploy button: scripts/button.ts. Cloudflare is pretended, and nothing here reaches it. The SQL runs in a real D1 with our tables. */

const raw = Object.values(import.meta.glob<string>("../wrangler.app.jsonc", { query: "?raw", import: "default", eager: true }))[0]!;
const { routes: _routes, ...rest } = readJsonc(raw); // Our domain. A copy never gets it.
const ours = { ...rest, account_id: undefined, workers_dev: true, vars: {} } as any;
const ACCOUNT = "1".repeat(32);
const TOKEN = "a-made-up-build-token";
const SITE = "https://scoreroost.someone.workers.dev";
const TEAM = "acme.cloudflareaccess.com";
const json = (result: unknown) => Response.json({ success: true, result, errors: [] });
const no = (status: number, code: number, message = "no") => Response.json({ success: false, result: null, errors: [{ code, message }] }, { status });
type Database = { uuid: string; name: string; jurisdiction?: string; tables: "none" | "begun" | "ours" | "others" }; // begun: only our first migration ran.

class Cloud {
  secrets: string[] | undefined = ["SETUP_PASSWORD"]; // The form gave it to the Worker. Undefined: there is no Worker.
  /** Whom the token of the build belongs to. Undefined: it may not say it. */
  user: string | undefined = "ann@studio.example";
  databases: Database[] = [];
  /** The name, where it is, and what it holds. */
  buckets: { name: string; eu: boolean; files: number }[] = [];
  /** The other Workers of the account, and the databases and buckets of each. */
  others: Record<string, object[]> = {};
  subdomain: string | undefined = "someone";
  guard?: string;
  shut = false;
  /** The Worker or "dns" that holds a domain. */
  domains: Record<string, string> = {};
  /** Lets a call of the API or a command fail. */
  fails?: (what: string) => Response | true | undefined;
  files = new Map<string, string>();
  said: string[] = [];
  did: string[] = [];
  /** How many times the copy answers with an error before it is well. */
  sick = 0;
  /** A server of Cloudflare. Null: the network of the build does not say it. */
  edge: string | null = "104.16.0.1";
  asked: string[] = [];
  /** The secrets that went along with the last deploy, and its settings. */
  sent?: Record<string, string>;
  live?: any;
  env: Record<string, string | undefined> = { WORKERS_CI: "1", WORKERS_CI_BRANCH: "main", CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: TOKEN };

  constructor() {
    this.settings({});
  }
  get worker() { return this.env.WRANGLER_CI_OVERRIDE_NAME ?? "scoreroost"; }
  /** What stands in the repo of the person after the form wrote into it. */
  settings(vars: Record<string, string>) {
    this.files.set(BASE, JSON.stringify(ours)).set("wrangler.jsonc", JSON.stringify({ name: "scoreroost", vars: { AUTO_UPDATE: "off", CUSTOM_DOMAIN: "none", ...vars } }));
  }
  database(more: Partial<Database> = {}) {
    const one: Database = { uuid: crypto.randomUUID(), name: "scoreroost-db", jurisdiction: "eu", tables: "none", ...more };
    this.databases.push(one);
    return one;
  }
  /** What the settings of the live copy name, as Cloudflare lists it. */
  get uses(): object[] {
    return [...(this.live?.d1_databases ?? []).map((one: any) => ({ type: "d1", name: one.binding, id: one.database_id })), ...(this.live?.r2_buckets ?? []).map((one: any) => ({ type: "r2_bucket", name: one.binding, bucket_name: one.bucket_name })), { type: "secret_text", name: "PLAYER_HASH_KEY" }, ...Object.entries(this.live?.vars ?? {}).map(([name, text]) => ({ type: "plain_text", name, text }))];
  }
  private async api(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    if (headers.get("Authorization") !== `Bearer ${TOKEN}`) return no(401, 10000);
    const failed = this.fails?.(`${init.method} ${path}`);
    if (failed instanceof Response) return failed;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const eu = headers.get("cf-r2-jurisdiction") === "eu";
    if (body) this.did.push(path);
    if (path === "/client/v4/user") return this.user ? json({ id: "1", email: this.user }) : no(403, 9109);
    if (path === "workers/subdomain" && init.method === "PUT") this.subdomain = body.subdomain;
    if (path === "workers/subdomain") return this.subdomain ? json({ subdomain: this.subdomain }) : no(404, 10007);
    if (path === `workers/scripts/${this.worker}/secrets`) return this.secrets ? json(this.secrets.map((name) => ({ name, type: "secret_text" }))) : no(404, 10007);
    if (path === "workers/scripts") return json(["scoreroost", ...Object.keys(this.others)].map((id) => ({ id })));
    const [, worker] = /^workers\/scripts\/([\w-]+)\/settings$/.exec(path) ?? [];
    if (worker) return json({ bindings: worker === "scoreroost" ? this.uses : this.others[worker] });
    if (path.endsWith("/domains/changeset?replace_state=true")) {
      if (!this.secrets) return no(404, 10007);
      const [{ hostname }] = body;
      const by = this.domains[hostname];
      return json({ added: by ? [] : [{ hostname }], removed: [], updated: by && by !== "dns" ? [{ id: hostname, hostname, modified: by !== "scoreroost" }] : [], conflicting: by === "dns" ? [{ hostname }] : [] });
    }
    if (path.startsWith("workers/domains/records/")) return json({ service: this.domains[path.split("/").at(-1)!] });
    if (path === "d1/database") return json(this.database(body));
    const [, which, query] = /^d1\/database\/([^/]+)(\/query)?$/.exec(path) ?? [];
    if (which) {
      const db = this.databases.find(({ uuid, name }) => which === uuid || which === name);
      if (!db) return no(404, 7404);
      if (!query) return json(db);
      if (body.sql.includes("sqlite_master") && db.tables !== "ours") return json([{ results: [{ n: db.tables === "none" ? 0 : 3 }] }]);
      if (db.tables === "begun" && body.sql.includes('"user"')) return no(400, 7500, "no such table: user: SQLITE_ERROR");
      if (db.tables === "none" || db.tables === "others") return no(400, 7500, "no such table: user: SQLITE_ERROR");
      return json([{ results: (await env.DB.prepare(body.sql).all()).results }]);
    }
    if (path === "r2/buckets") return this.buckets.some(({ name }) => name === body.name) ? no(409, 10004) : (this.buckets.push({ name: body.name, eu, files: 0 }), json({ name: body.name }));
    const [, name, objects] = /^r2\/buckets\/([^/]+)(\/objects\?per_page=1)?$/.exec(path) ?? [];
    const bucket = this.buckets.find((one) => one.name === name && one.eu === eu);
    if (!bucket) return no(404, 10006);
    return json(objects ? Array.from({ length: Math.min(bucket.files, 1) }, () => ({ key: "a" })) : { name });
  }
  hands: Hands = {
    wrangler: async (args) => {
      this.did.push(args.slice(0, 2).join(" "));
      const ok = !this.fails?.(args[0]!);
      const settings = JSON.parse(this.files.get(args.at(-1)!)!);
      const db = this.databases.find(({ uuid }) => uuid === settings.d1_databases[0].database_id)!;
      if (args[0] === "d1" && ok) db.tables = "ours";
      if (args[0] === "deploy" && ok) {
        this.sent = args.includes("--secrets-file") ? JSON.parse(this.files.get(SECRETS)!) : {};
        this.secrets = [...(this.secrets ?? []), ...Object.keys(this.sent!)];
        if (settings.secrets.required.some((key: string) => !this.secrets!.includes(key))) throw new Error("Wrangler refuses a missing secret");
        this.live = settings;
      }
      return { ok, out: "", err: "", targets: [] };
    },
    run: async (command, more) => {
      this.did.push(`${more?.COPY_SITE} ${command.at(-1)}`);
      if (command.includes("vite")) this.files.set(BUILT, JSON.stringify({ configPath: "../../dist/worker/wrangler.json" })).set("dist/worker/wrangler.json", this.files.get(CONFIG)!);
      return !this.fails?.(command.at(-1)!);
    },
    read: (file) => this.files.get(file),
    write: (file, text) => void this.files.set(file, text),
    say: (line) => void this.said.push(line),
    fetch: async (address, init = {}) => {
      const { host, pathname, search } = new URL(address);
      if (host === "api.cloudflare.com") return this.api(`${pathname}${search}`.replace(`/client/v4/accounts/${ACCOUNT}/`, ""), init);
      const name = new Headers(init.headers).get("Host");
      this.asked.push(name ? `${host} as ${name}` : host);
      if (pathname === "/auth/cloudflare" && this.guard) return new Response(null, { status: 302, headers: { Location: `https://${TEAM}/cdn-cgi/access/login/${name ?? host}?kid=${this.guard}` } });
      if (this.shut && OPEN.includes(pathname)) return new Response(null, { status: 302 });
      return pathname === "/health" && this.sick-- > 0 ? new Response("error code: 1101", { status: 500 }) : Response.json({ ok: true });
    },
    ask: () => { throw new Error("Nobody is there to answer"); },
    hidden: () => { throw new Error("Nobody is there to answer"); },
    edge: async () => this.edge,
    wait: async () => {},
    terminal: false,
  };
  /** Runs it, and says how it stopped. */
  async run() {
    this.did = [];
    this.said = [];
    const stopped = await deploy(this.hands, this.env).then(() => undefined, (error: Error) => (error instanceof Stop ? error.message : Promise.reject(error)));
    // Whatever happens: no secret is in the log or stays in a file.
    const log = [...this.said, stopped].join("\n");
    for (const secret of [TOKEN, ...Object.values(this.sent ?? {}).filter((value) => value.length > 30), this.user ?? TOKEN]) expect(log).not.toContain(secret);
    expect(this.files.get(SECRETS) ?? "").toBe("");
    return stopped;
  }
}

let cloud: Cloud;
beforeEach(async () => {
  cloud = new Cloud();
  for (const table of ["member", "workspace", '"user"']) await env.DB.prepare(`DELETE FROM ${table}`).run();
});
const things = () => [cloud.live.d1_databases[0].database_name, ...cloud.live.r2_buckets.map((one: any) => one.bucket_name)];
const deployed = () => cloud.did.some((what) => what.startsWith("deploy"));

describe("the first build after the button", () => {
  it("makes the stores in the EU and the three keys, and says how to sign in", async () => {
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.databases).toMatchObject([{ name: "scoreroost-db", jurisdiction: "eu" }]);
    expect(cloud.buckets.map(({ name, eu }) => [name, eu])).toEqual([["scoreroost-backups", true], ["scoreroost-files", true]]);
    expect(Object.keys(cloud.sent!)).toEqual(["PLAYER_HASH_KEY", "PLAYER_SECRET_KEY", "BETTER_AUTH_SECRET", "OPS_ROOT_EMAIL"]);
    for (const key of Object.values(cloud.sent!).slice(0, 3)) expect(key).toMatch(/^[\w-]{43}$/);
    expect(cloud.live).toMatchObject({ name: "scoreroost", account_id: ACCOUNT, workers_dev: true, vars: { AUTH_ORIGIN: SITE, MCP_URL: `${SITE}/mcp`, SIGN_IN: "codes" }, d1_databases: [{ database_id: cloud.databases[0]!.uuid }], secrets: { required: ["PLAYER_HASH_KEY", "PLAYER_SECRET_KEY", "BETTER_AUTH_SECRET", "OPS_ROOT_EMAIL"] } });
    expect(cloud.did.slice(-4)).toEqual([`${SITE} scripts/site.tsx`, `${SITE} build`, "d1 migrations", "deploy --secrets-file"]);
    expect(cloud.said.join("\n")).toContain(`Sign in at ${SITE}/signin with the setup password`);
  });

  it("runs the modules of a developer only when the person's settings say so", async () => {
    // The settings file of each copy has this line with two slashes in front.
    const deployedWith = async (start: string) => {
      cloud.files.set("wrangler.jsonc", `{\n  "name": "scoreroost",\n  ${start}"worker_loaders": [{ "binding": "LOADER" }],\n  "vars": { "AUTO_UPDATE": "off", "CUSTOM_DOMAIN": "none" }\n}`);
      expect(await cloud.run()).toBeUndefined();
      return cloud.live.worker_loaders;
    };
    expect(await deployedWith("// ")).toBeUndefined();
    expect(await deployedWith("")).toEqual([{ binding: "LOADER" }]);
  });

  it("names everything after the project, and never uses a store outside the EU", async () => {
    cloud.env.WRANGLER_CI_OVERRIDE_NAME = "my-scores";
    expect(await cloud.run()).toBeUndefined();
    expect(things()).toEqual(["my-scores-db", "my-scores-backups", "my-scores-files"]);

    cloud = new Cloud();
    cloud.env.WRANGLER_CI_OVERRIDE_NAME = "a".repeat(63);
    expect(await cloud.run()).toBeUndefined();
    for (const name of things()) expect(name.length).toBeLessThanOrEqual(63);

    cloud = new Cloud();
    const db = cloud.database({ jurisdiction: undefined });
    expect(await cloud.run()).toContain("The database scoreroost-db is not in the EU");
    db.jurisdiction = "eu";
    cloud.buckets = [{ name: "scoreroost-files", eu: false, files: 0 }];
    expect(await cloud.run()).toContain("The bucket scoreroost-files is not in the EU");
    expect(deployed()).toBe(false);
  });

  it("changes nothing when the database of the copy that runs is not in the EU", async () => {
    expect(await cloud.run()).toBeUndefined();
    cloud.databases[0]!.jurisdiction = undefined;
    cloud.did = [];
    expect(await cloud.run()).toMatch(/^The database scoreroost-db is not in the EU, and it cannot be moved\. Nothing was deployed/);
    expect(cloud.did).toEqual([]);
    expect(cloud.databases).toHaveLength(1);
  });

  it("goes on after a build that stopped half-way", async () => {
    cloud.fails = (what) => (what === "deploy" ? true : undefined);
    expect(await cloud.run()).toContain("The deploy stopped.");
    expect(cloud.databases[0]!.tables).toBe("ours");
    cloud.fails = undefined;
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.databases).toHaveLength(1);
  });

  it("goes on after a build that stopped between the first tables", async () => {
    cloud.database({ tables: "begun" });
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.databases).toHaveLength(1);
  });

  it("takes no store of another Worker, also when nothing is in it yet", async () => {
    const theirs = cloud.database({ tables: "ours" });
    cloud.buckets = ["scoreroost-backups", "scoreroost-files"].map((name) => ({ name, eu: true, files: 0 }));
    cloud.others = { "scoreroost-one": [{ type: "d1", name: "DB", database_id: theirs.uuid }, ...cloud.buckets.map(({ name }) => ({ type: "r2_bucket", name, bucket_name: name }))] };
    const refused = async (what: string) => {
      expect(await cloud.run()).toContain(`${what} belongs to the Worker scoreroost-one.`);
      expect(deployed()).toBe(false);
    };
    await refused("The bucket scoreroost-backups");
    cloud.buckets.shift();
    await refused("The bucket scoreroost-files");
    cloud.buckets = [];
    await refused("The database scoreroost-db");
    cloud.databases = [];
    cloud.buckets = [];
    expect(await cloud.run()).toBeUndefined();
  });

  it("leaves alone what is in use: a database with people, one of something else, and a bucket with files", async () => {
    const db = cloud.database({ tables: "others" });
    const refused = async (what: string) => {
      expect(await cloud.run()).toContain(`${what} is in use, and this copy is new.`);
      expect([deployed(), cloud.did.includes("d1 migrations")]).toEqual([false, false]);
    };
    await refused("The database scoreroost-db");
    db.tables = "ours";
    await env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u', '', 'a@b.test', 1, 0, 0)`).run();
    await refused("The database scoreroost-db");
    await env.DB.prepare('DELETE FROM "user"').run();
    cloud.buckets = [{ name: "scoreroost-files", eu: true, files: 2 }];
    await refused("The bucket scoreroost-files");
    cloud.buckets = [];
    expect(await cloud.run()).toBeUndefined();
  });

  it("makes whoever pressed the button the owner, and never takes the place of an owner who is there", async () => {
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.sent!.OPS_ROOT_EMAIL).toBe("ann@studio.example");
    expect(cloud.said.join("\n")).toContain("The owner of this copy is a...@studio.example");
    // The token of an account can become a colleague's.
    cloud.user = "ben@studio.example";
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.sent).toEqual({});
    cloud = new Cloud();
    cloud.secrets!.push("OPS_ROOT_EMAIL");
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.sent).not.toHaveProperty("OPS_ROOT_EMAIL");
    expect(cloud.said.join("\n")).not.toContain("The owner of this copy is");
  });

  it("deploys without an owner and says what is missing, and takes what the form gave to the build", async () => {
    cloud.secrets = cloud.user = undefined;
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.live.secrets.required).toEqual(["PLAYER_HASH_KEY", "PLAYER_SECRET_KEY", "BETTER_AUTH_SECRET"]);
    expect(cloud.said.join("\n")).toContain("add OPS_ROOT_EMAIL and SETUP_PASSWORD as secrets");

    cloud = new Cloud();
    cloud.secrets = [];
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.said.join("\n")).toContain("add SETUP_PASSWORD as secrets");

    cloud = new Cloud();
    cloud.secrets = [];
    Object.assign(cloud.env, { OPS_ROOT_EMAIL: " me@example.com ", SETUP_PASSWORD: "made up by the person for this test" });
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.sent).toMatchObject({ OPS_ROOT_EMAIL: "me@example.com", SETUP_PASSWORD: "made up by the person for this test" });
    expect(cloud.said.join("\n")).toContain("Sign in at");
  });
});

describe("each later build", () => {
  beforeEach(async () => {
    expect(await cloud.run()).toBeUndefined();
  });

  it("changes no key, and asks no longer for the password", async () => {
    cloud.secrets = cloud.secrets!.filter((name) => name !== "SETUP_PASSWORD");
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.sent).toEqual({});
    expect(cloud.did.at(-1)).toBe("deploy -c");
    expect(cloud.said.join("\n")).not.toMatch(/Nobody can sign in|setup password/);
  });

  it("stops when Cloudflare does not say which secrets there are", async () => {
    for (const answer of [no(500, 10001), no(403, 10000), new Response("<html>")]) {
      cloud.fails = (what) => (what.endsWith("/secrets") ? answer : undefined);
      expect(await cloud.run()).toContain("The secrets of the Worker");
      expect(cloud.did).toEqual([]);
    }
  });

  it("keeps the stores that it has, also under another name", async () => {
    cloud.databases[0]!.name = "renamed";
    cloud.database({ tables: "ours" }); // Somebody made another one with the usual name.
    expect(await cloud.run()).toBeUndefined();
    expect(things()).toEqual(["renamed", "scoreroost-backups", "scoreroost-files"]);
  });

  it("never puts an empty database or bucket in the place of one that is gone", async () => {
    const [db] = cloud.databases.splice(0);
    expect(await cloud.run()).toContain("The database scoreroost-db is gone");
    cloud.databases = [db!];
    cloud.buckets.pop();
    expect(await cloud.run()).toContain("The bucket scoreroost-files is gone");
    expect(cloud.did).toEqual([]);
  });

  it("deploys nothing when the build or the tables fail", async () => {
    for (const part of ["build", "d1"]) {
      cloud.fails = (what) => (what === part ? true : undefined);
      expect(await cloud.run()).toContain("nothing was deployed");
      expect(deployed()).toBe(false);
    }
  });
});

describe("the settings of the person", () => {
  it("give the copy a domain of its own, and the address on workers.dev without one", async () => {
    cloud.settings({ CUSTOM_DOMAIN: " Scores.example.com ", MAIL_FROM: "codes@example.com" });
    cloud.subdomain = undefined;
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.live).toMatchObject({ workers_dev: false, routes: [{ pattern: "scores.example.com", custom_domain: true }], vars: { AUTH_ORIGIN: "https://scores.example.com", MCP_URL: "https://scores.example.com/mcp", MAIL_FROM: "codes@example.com" } });
    expect(cloud.live.vars).not.toHaveProperty("CUSTOM_DOMAIN");
    // The next build finds it with this copy.
    cloud.domains = { "scores.example.com": "scoreroost" };
    expect(await cloud.run()).toBeUndefined();
    for (const none of ["none", "None", ""]) {
      cloud = new Cloud();
      cloud.settings({ CUSTOM_DOMAIN: none });
      expect(await cloud.run()).toBeUndefined();
      expect(cloud.live).toMatchObject({ workers_dev: true, vars: { AUTH_ORIGIN: SITE } });
      expect(cloud.live).not.toHaveProperty("routes");
    }
  });

  it("reach a new domain through a server of Cloudflare, and never ask DNS for it, because that remembers that it was not there", async () => {
    cloud.settings({ CUSTOM_DOMAIN: "scores.example.com" });
    cloud.sick = 2; // The first answers come before the domain is ready.
    expect(await cloud.run()).toBeUndefined();
    expect(new Set(cloud.asked)).toEqual(new Set(["104.16.0.1 as scores.example.com"]));
    // A network that does not say where Cloudflare is.
    Object.assign(cloud, { edge: null, asked: [], domains: { "scores.example.com": "scoreroost" } });
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.asked).toContain("scores.example.com");
    // A domain that never comes is a failed build.
    cloud.sick = Infinity;
    expect(await cloud.run()).toContain("does not answer as it should");
  });

  it("never take a domain from something else, and leave nothing behind when it is wrong", async () => {
    const said = async (domain: string) => {
      cloud.settings({ CUSTOM_DOMAIN: domain });
      const stopped = await cloud.run();
      expect([deployed(), cloud.databases, cloud.buckets]).toEqual([false, [], []]);
      return stopped;
    };
    for (const wrong of ["https://scores.example.com", "scores", "scores.example.com/", "x.workers.dev"]) expect(await said(wrong), wrong).toContain("CUSTOM_DOMAIN");
    cloud.domains = { "shop.example.com": "shop", "www.example.com": "dns" };
    expect(await said("shop.example.com")).toContain("shop.example.com belongs to the Worker shop.");
    expect(await said("www.example.com")).toContain("has a DNS record already");
    cloud.secrets = undefined;
    expect(await said("scores.example.com")).toContain("does not know the Worker scoreroost yet");
  });

  const AUD = "a".repeat(64);
  const guarded = { SIGN_IN: "cloudflare", ACCESS_TEAM: TEAM, ACCESS_AUD: AUD };

  it("turn on Cloudflare's login with what its own redirect says, as soon as it is there", async () => {
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.live.vars).toMatchObject({ SIGN_IN: "codes", ACCESS_TEAM: "", ACCESS_AUD: "" });
    expect(cloud.said.join("\n")).toMatch(/setup password that you typed[^]*Cloudflare's login is off/);
    cloud.guard = AUD;
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.live.vars).toMatchObject(guarded);
    // The first build finds it too, and then nobody needs the password.
    cloud = new Cloud();
    Object.assign(cloud, { guard: AUD, secrets: [] });
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.live.vars).toMatchObject(guarded);
    expect(cloud.said.join("\n")).toContain(`Sign in with Cloudflare at ${SITE}/signin`);
    expect(cloud.said.join("\n")).not.toMatch(/setup password|Nobody can sign in/);
    // An application for the whole address is not the login of this copy, and never becomes it.
    cloud = new Cloud();
    Object.assign(cloud, { guard: AUD, shut: true });
    expect(await cloud.run()).toContain("Games and agents cannot reach this copy.");
    expect(deployed()).toBe(false);
    // Somebody who wants the codes.
    cloud = new Cloud();
    cloud.guard = AUD;
    cloud.settings({ SIGN_IN: "codes" });
    expect(await cloud.run()).toBeUndefined();
    expect(cloud.live.vars).toMatchObject({ SIGN_IN: "codes", ACCESS_AUD: "" });
    cloud.settings({ SIGN_IN: "Cloudflare" });
    expect(await cloud.run()).toContain('SIGN_IN in wrangler.jsonc is "codes" or "cloudflare"');
  });

  it("never go from Cloudflare's login back to codes by themselves", async () => {
    cloud.settings({ SIGN_IN: "cloudflare" });
    expect(await cloud.run()).toContain(`Cloudflare does not guard ${SITE}/auth/cloudflare. Nothing was deployed.`);
    expect(deployed()).toBe(false);
    cloud.settings({});
    cloud.guard = AUD;
    expect(await cloud.run()).toBeUndefined();
    cloud.guard = undefined;
    expect(await cloud.run()).toContain("Nothing was deployed.");
    expect(deployed()).toBe(false);
  });

  it("find the login of a new domain after the deploy, and ask nothing there before", async () => {
    const fresh = (more: object, vars = {}) => {
      cloud = new Cloud();
      cloud.settings({ CUSTOM_DOMAIN: "scores.example.com", ...vars });
      // Whoever asks before the deploy finds nothing.
      Object.assign(cloud, more);
      const { fetch, wrangler } = cloud.hands;
      let there = false;
      cloud.hands.fetch = async (address, init) => (expect(there || new URL(address).host === "api.cloudflare.com", address).toBe(true), fetch(address, init));
      cloud.hands.wrangler = async (args, how) => ((there ||= args[0] === "deploy"), wrangler(args, how));
      return cloud.run();
    };
    expect(await fresh({ guard: AUD })).toBeUndefined();
    expect(cloud.did.filter((what) => what.startsWith("deploy"))).toHaveLength(2);
    expect(cloud.live.vars).toMatchObject(guarded);
    expect(cloud.said.join("\n")).toContain("Sign in with Cloudflare at https://scores.example.com/signin");
    expect(await fresh({})).toBeUndefined();
    expect(cloud.did.filter((what) => what.startsWith("deploy"))).toHaveLength(1);
    expect(cloud.live.vars).toMatchObject({ SIGN_IN: "codes" });
    // Who asked for it gets no codes in its place, and hears what is missing.
    expect(await fresh({}, { SIGN_IN: "cloudflare" })).toContain("does not guard https://scores.example.com/auth/cloudflare. So nobody can sign in that way yet.");
    expect(cloud.live.vars).toMatchObject({ SIGN_IN: "cloudflare", ACCESS_AUD: "" });
  });
});

it("says what to do about an account that is not ready", async () => {
  // An address on workers.dev it takes by itself, and never another one in the place of one that is there.
  cloud.subdomain = undefined;
  expect(await cloud.run()).toBeUndefined();
  const { subdomain } = cloud;
  expect(subdomain).toMatch(/^scoreroost-[0-9a-f]{8}$/);
  expect(cloud.live.vars.AUTH_ORIGIN).toBe(`https://scoreroost.${subdomain}.workers.dev`);
  expect(await cloud.run()).toBeUndefined();
  expect([cloud.subdomain, cloud.did]).toEqual([subdomain, expect.not.arrayContaining(["workers/subdomain"])]);
  cloud = new Cloud();
  cloud.fails = (what) => (what.includes("r2/") ? no(403, 10042, "Please enable R2") : undefined);
  expect(await cloud.run()).toContain(`https://dash.cloudflare.com/${ACCOUNT}/r2/overview`);
  expect(cloud.databases).toEqual([]); // Nothing is left behind.
  cloud.fails = (what) => (what.includes("d1/") ? no(403, 10000, `no right for ${TOKEN}`) : undefined);
  expect(await cloud.run()).toContain("It needs D1");
  cloud = new Cloud();
  cloud.shut = true;
  expect(await cloud.run()).toContain("Games and agents cannot reach this copy.");
});

it("waits for a new address, and never calls a copy with an error a good one", async () => {
  cloud.sick = 5;
  expect(await cloud.run()).toBeUndefined();
  expect(cloud.said.join("\n")).toContain(`Your copy runs at ${SITE}`);
  cloud.sick = 1000;
  expect(await cloud.run()).toContain(`${SITE}/health does not answer as it should`);
  expect(cloud.said.join("\n")).not.toContain("Your copy runs");
  // The next build finds an owner and no longer knows who it is, so a red one says it too.
  expect(cloud.said.join("\n")).not.toContain("The owner of this copy is");
  cloud = new Cloud();
  cloud.sick = 1000;
  expect(await cloud.run()).toContain("does not answer as it should");
  expect(cloud.said.join("\n")).toContain("The owner of this copy is a...@studio.example");
});

it("does nothing outside a build of Cloudflare", async () => {
  cloud.env = {};
  expect(await cloud.run()).toContain("bun run setup");
  expect(cloud.did).toEqual([]);
});

it("has its own part in the docs, with every value that a person writes", () => {
  const page = renderToStaticMarkup(ownCopyBody("https://deploy.example.com"));
  const part = page.slice(page.indexOf('id="button"'), page.indexOf('id="people"'));
  for (const word of ["OPS_ROOT_EMAIL", "SETUP_PASSWORD", "SIGN_IN", "CUSTOM_DOMAIN", "AUTO_UPDATE", GUARDED.slice(1), "Update ScoreRoost"]) expect(part).toContain(word);
  expect(updateWorkflow("https://github.com/example/scoreroost")).toContain("name: Update ScoreRoost");
  // What Cloudflare's Free plan has room for: 5 in an account.
  expect(part).toContain(`Your copy uses ${ours.triggers.crons.length}, so other Workers in the account can use ${5 - ours.triggers.crons.length} at most`);
  // Without a public repo there is no button, so nobody reads about one.
  if (!BUTTON) expect(renderToStaticMarkup(ownCopy.body)).not.toMatch(/button|SETUP_PASSWORD/i);
});

describe("new versions", () => {
  const REPO = "https://github.com/example/scoreroost";
  const at = (url: string, workflow?: string) => ({ read: (file: string) => (file === ".git/config" ? `[remote "origin"]\n\turl = ${url}\n\tfetch = x\n` : workflow) });

  it("come through a file that the person adds once, and the link to it holds no token", () => {
    const link = new URL(updateLink(at(`https://x-access-token:${TOKEN}@github.com/me/my-scores.git`), "main", REPO)!);
    expect(link.origin + link.pathname).toBe("https://github.com/me/my-scores/new/main");
    expect(link.searchParams.get("filename")).toBe(".github/workflows/update.yml");
    expect(link.searchParams.get("value")).toBe(updateWorkflow(REPO));
    expect(link.href).not.toContain(TOKEN);
    expect(link.href.length).toBeLessThan(8000); // GitHub refuses a longer one.
    expect(updateLink(at("git@github.com:me/my-scores.git"), "main", REPO)).toBeTruthy();
    for (const hands of [at("https://gitlab.com/me/my-scores.git"), at(`${REPO}.git`), at("https://github.com/me/my-scores.git", "name: x")]) expect(updateLink(hands, "main", REPO)).toBeUndefined();
    expect(updateLink(at("https://github.com/me/my-scores.git"), "main", "")).toBeUndefined();
  });

  it("come by themselves only after the person turned that on, and only to a version with a tag", () => {
    const file = updateWorkflow(REPO);
    expect(file).toContain(`= schedule ] && ! grep -qiE '^[^/]*"AUTO_UPDATE"[[:space:]]*:[[:space:]]*"(on|yes|true)"' wrangler.jsonc; then`);
    expect(file.indexOf("exit 0")).toBeLessThan(file.indexOf("git ls-remote"));
    expect(file).toContain(`git ls-remote --tags --refs --sort=-v:refname ${REPO}.git | grep -oE 'v[0-9]+\\.[0-9]{3}$'`);
    expect(file).toContain("could break your copy"); // A warning stands beside the switch.
    const docs = renderToStaticMarkup(ownCopyBody("https://deploy.example.com"));
    expect(docs).toContain('id="auto-update">Automatic updates (off by default)');
    expect(docs.split('id="auto-update"')[1]!.split("AUTO_UPDATE")[0]).toContain("an automatic update can break your copy");
    expect(file).not.toMatch(/secrets\.|pull_request/);
  });

  it("wait 2 days before a line of them runs, by a time and a tag that nobody can change, and never come from a branch with the name of a version", async () => {
    const script = updateWorkflow(REPO).split("run: |\n")[1]!.replace(/^ {10}/gm, "");
    const nights = await (await fetch(`${inject("loader")}update`, { method: "POST", body: JSON.stringify({ script, repo: REPO }) })).json<Nights>();
    const [good, before] = ["good", "before"].map((name) => `install ${name}\nscripts/button.ts ${name}\n`);
    expect(Object.fromEntries(Object.entries(nights).map(([name, { code, ran }]) => [name, [code, ran]]))).toEqual({ "old enough": [0, good], "too new": [0, ""], "one too new": [0, before], "can still move": [0, ""], "a try": [0, ""], "a draft": [0, ""], "no release": [0, ""], "by hand": [0, good], "with tabs": [0, good], "in one line": [0, good], "commented out": [0, ""] });
    expect(nights["too new"]!.out).toContain("No release is locked and 2 days old.");
    expect(nights["commented out"]!.out).toContain("Automatic updates are off.");
  });

  /** Runs an update against a pretended repo. */
  async function night({ was = "1.237.0", now = "1.240.0", event = "schedule", changed = "", build = ["success"] as (string | undefined)[] } = {}) {
    const [did, said]: [string[], string[]] = [[], []];
    const repo: Repo = {
      git(...args) {
        const line = args.join(" ");
        if (args.includes("commit") || args[0] === "push" || args[0] === "add") did.push(args.includes("commit") ? args.at(-1)! : args[0]!);
        if (line === "show HEAD:package.json") return JSON.stringify({ version: was });
        if (args[0] === "rev-list") return "first\n";
        if (line.startsWith("diff --name-only first HEAD")) return line.includes(":!wrangler.jsonc") ? changed : `wrangler.jsonc\n${changed}`;
        return line.startsWith("diff --cached") ? (now === was ? "" : "package.json\n") : "";
      },
      fresh: () => JSON.stringify({ version: now }),
      replace: () => void did.push("replace"),
      say: (line) => void said.push(line),
      wait: async () => {},
      fetch: async () => {
        const conclusion = build.length > 1 ? build.shift() : build[0];
        return Response.json({ check_runs: conclusion === undefined ? [] : [{ name: "check", status: "completed", conclusion: "success" }, { name: "Workers Builds: my-scores", status: conclusion === "" ? "in_progress" : "completed", conclusion: conclusion || null, html_url: "https://dash.example/build" }] });
      },
    };
    await update(repo, { GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: "me/my-scores", GITHUB_TOKEN: TOKEN }).catch((error) => {
      if (!(error instanceof Stop)) throw error;
      said.push(`STOP ${error.message}`);
    });
    return { did, said: said.join("\n") };
  }

  it("go in at night with the settings of the copy, and wait for the build", async () => {
    const { did, said } = await night({ build: [undefined, "", "success"] });
    expect(did).toEqual(["replace", "add", "Update ScoreRoost to v1.240", "push"]);
    expect(said).toContain("your copy runs it");
    expect(said).not.toContain(TOKEN);
  });

  it("leave a copy alone at night that has the newest one, or whose person has to look first", async () => {
    for (const [how, why] of [
      [{ now: "1.237.0" }, "has v1.237 already"],
      [{ was: "2.10.0", now: "2.9.0" }, "This copy is newer"],
      [{ now: "2.0.0" }, "STOP v2.000 is a big one"],
      [{ changed: "src/app.tsx\nworker/api.ts\n" }, "STOP You changed src/app.tsx, worker/api.ts, and"],
    ] as const) {
      const { did, said } = await night(how);
      expect([did, said]).toEqual([[], expect.stringContaining(why)]);
    }
  });

  it("go in when the person starts them, whatever they changed", async () => {
    const { did } = await night({ event: "workflow_dispatch", changed: "src/app.tsx\n", now: "2.0.0" });
    expect(did).toContain("push");
    expect((await night({ event: "workflow_dispatch", now: "1.237.0" })).did).not.toContain("push");
    expect((await night({ event: "workflow_dispatch", now: "1.236.0" })).did).toEqual([]);
  });

  it("end with an error when Cloudflare does not build them, because GitHub then sends a mail", async () => {
    expect((await night({ build: ["failure"] })).said).toMatch(/STOP Cloudflare did not finish the build of v1\.240.*https:\/\/dash\.example\/build/);
    expect((await night({ build: [undefined] })).said).toContain("STOP Cloudflare started no build");
  });
});
