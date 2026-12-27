import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { BUILT, CONFIG, type Hands, INSTALL, type Install, NOT_KNOWN, OPEN, type Ran, SECRETS, SENDING, Stop, address, code, copyName, domainName, guardOf, guests, merged, press, setup, update } from "../scripts/install";
import { readJsonc } from "../scripts/scan-build";
import { withDomains } from "../scripts/throwaway";
import { ownCopy } from "../site/own-copy";
import { APP } from "../worker/reference";
import { renderToStaticMarkup } from "react-dom/server";
import { Person, SITE, worker } from "./agent";

/* A copy in somebody's own account: scripts/install.ts. Wrangler is pretended, so nothing here reaches Cloudflare. What it answers has the form of Wrangler 4.176.0. */

const ours = Object.values(import.meta.glob<string>("../wrangler.jsonc", { query: "?raw", import: "default", eager: true }))[0]!;
const [ONE, TWO] = ["1".repeat(32), "2".repeat(32)];
const OWNER = "me@example.com";

const TOKEN = "a-made-up-token-for-tests";
const TEAM = "acme.cloudflareaccess.com";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const no = (status: number, code: number, message: string) => json({ success: false, result: null, errors: [{ code, message }], messages: [] }, status);
const toLogin = (host: string, aud: string) => new Response(null, { status: 302, headers: { Location: `https://${TEAM}/cdn-cgi/access/login/${host}?kid=${aud}&meta=x.y&redirect_url=%2Fauth%2Fcloudflare` } });

/** An account at Cloudflare, a folder and a person at the keyboard. */
class World {
  accounts = [{ id: ONE, name: "Mine" }];
  signedIn = true;
  r2 = true;
  workers = new Map<string, { config: any; secrets: Record<string, string> }>();
  /** What a shell or a .env file of the folder has. Wrangler lets it replace a value of a file with lines, and none of a JSON file. */
  shell: Record<string, string> = {};
  databases = new Map<string, { uuid: string; tables: boolean; elsewhere?: boolean }>();
  buckets = new Set<string>();
  rows: string[] = [];
  files = new Map<string, string>([["wrangler.jsonc", ours]]);
  /** Every settings file that it wrote. */
  settings = new Set<string>();
  said: string[] = [];
  asked: string[] = [];
  /** Asked without showing what the person types. */
  hidden: string[] = [];
  calls: { args: string[]; account?: string; show?: boolean }[] = [];
  ran: string[] = [];
  answers: Record<string, string[]> = { "A domain": [""], "that sends": [""], "A name": [""], "email address. It": [OWNER], "Which one": ["1"], "1 or 2": ["2"], "Who else": [""], "Is that domain yours?": ["y"], "Paste the token": [TOKEN], "one-time PIN?": [""], "when it is on": [""], "application is there": [""] };
  email: string | null = OWNER;
  /** The domains of the account, and whether each is set up for Email Sending. */
  sending: Record<string, boolean> = {};
  /** Zero Trust: undefined while it is off. */
  zeroTrust: { auth_domain: string } | undefined = { auth_domain: TEAM };
  applications: Record<string, any>[] = [];
  methods: { id: string; type: string; name: string }[] = [{ id: "idp-cloudflare", type: "cloudflare", name: "Cloudflare" }];
  /** Every request, and the answer of a test in place of ours. */
  asks: { address: string; init?: RequestInit }[] = [];
  replies?: (address: string, init?: RequestInit) => Response | null | undefined;
  /** Ends the run like a closed lid: at this step, before or after it did its work. */
  steps = 0;
  cut?: { at: number; after: boolean };
  /** Lets one command fail. */
  fails?: (args: string[]) => string | undefined;
  terminal = true;
  sleepy = 0;

  private step<T>(work: () => T): T {
    const here = ++this.steps === this.cut?.at;
    if (here && !this.cut!.after) throw new Error("cut");
    const done = work();
    if (here) throw new Error("cut");
    return done;
  }
  private answer(args: string[], account?: string): Omit<Ran, "targets"> & { targets?: string[] } {
    const fine = (out = "") => ({ ok: true, out, err: "" });
    const wrong = (err: string) => ({ ok: false, out: "", err: `\u001b[31mX \u001b[41;31m[\u001b[41;97mERROR\u001b[41;31m]\u001b[0m ${err}\n\n🪵  Logs were written to "/home/me/x.log"` });
    const why = this.fails?.(args);
    if (why) return wrong(why);
    const [a, b, c, d] = args;
    if (a === "whoami") return this.signedIn ? fine(JSON.stringify({ loggedIn: true, email: this.email, accounts: this.accounts })) : { ok: false, out: '{\n  "loggedIn": false\n}', err: "" };
    if (!this.accounts.some(({ id }) => id === account)) throw new Error(`${args} without the right account`);
    if (args.includes("-c")) {
      const config = JSON.parse(this.files.get(args.at(-1)!)!);
      if (config.account_id !== account) throw new Error("Two accounts in one command");
      // Wrangler reads the whole file before each command.
      for (const { bucket_name } of config.r2_buckets) if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket_name)) return wrong(`"bucket_name": "${bucket_name}" is invalid.`);
      if (config.name === "") return wrong('Expected "name" to be of type string, alphanumeric and lowercase with dashes only but got "".');
    }
    if (a === "r2" && !this.r2) return wrong("A request to the Cloudflare API failed. Please enable R2 through the Cloudflare Dashboard. [code: 10042]");
    const does = `${a} ${b} ${c}`;
    if (does === "r2 bucket list") return fine("Listing buckets...");
    if (does === "r2 bucket info") return this.buckets.has(d!) ? fine("{}") : wrong("The specified bucket does not exist. [code: 10006]");
    if (does === "r2 bucket create") return this.buckets.has(d!) ? wrong("The bucket you tried to create already exists, and you own it. [code: 10004]") : (this.buckets.add(d!), fine());
    if (does === "d1 list --json") return fine(JSON.stringify([...this.databases].map(([name, { uuid }]) => ({ uuid, name }))));
    if (a === "d1" && b === "info") return this.databases.has(c!) ? fine(JSON.stringify({ name: c, uuid: this.databases.get(c!)!.uuid, jurisdiction: this.databases.get(c!)!.elsewhere ? null : "eu" })) : wrong("Couldn't find DB");
    if (a === "d1" && b === "create") return this.databases.has(c!) ? wrong("A database with that name already exists") : (this.databases.set(c!, { uuid: crypto.randomUUID(), tables: false }), fine());
    if (a === "d1" && b === "migrations") return this.databases.has(d!) ? ((this.databases.get(d!)!.tables = true), fine()) : wrong("Couldn't find it");
    if (a === "d1" && b === "execute") return this.rows.push(args[args.indexOf("--command") + 1]!), fine();
    if (does === "email sending settings") return this.sending[d!] === undefined ? wrong("No zone found for this domain.") : fine(`Email Sending for ${d}:\n  Enabled:            ${this.sending[d!]}`);
    if (a === "deployments") return this.workers.has(d!) ? fine("[]") : wrong("This Worker does not exist on your account. [code: 10007]");
    if (a === "deploy") {
      const config = JSON.parse(this.files.get(args.at(-1)!)!);
      if (![...this.databases.values()].some(({ uuid, tables }) => tables && uuid === config.d1_databases[0].database_id)) return wrong("no such database");
      if (config.r2_buckets.some((bucket: any) => !this.buckets.has(bucket.bucket_name))) return wrong("no such bucket");
      const file = args.includes("--secrets-file") ? this.files.get(args[args.indexOf("--secrets-file") + 1]!)! : "{}";
      const sent: Record<string, string> = file.startsWith("{") ? JSON.parse(file) : Object.fromEntries([...file.matchAll(/^(\w+)="?([^"\r\n]*)/gm)].map(([, name, value]) => [name, this.shell[name!] ?? value]));
      // What is not named stays as it is.
      const secrets = { ...this.workers.get(config.name)?.secrets, ...sent };
      if (config.secrets.required.some((name: string) => !secrets[name])) return wrong("The following required secrets have not been set");
      this.workers.set(config.name, { config, secrets });
      return { ...fine(), targets: [...(config.routes ?? []).map((route: any) => `${route.pattern} (custom domain)`), ...(config.workers_dev ? [`https://${config.name}.someone.workers.dev`] : []), "schedule: 7 * * * *"] };
    }
    throw new Error(`Wrangler does not know ${args}`);
  }
  /** Cloudflare on the web: its API, and what a stranger gets from the copy. */
  private web(address: string, init?: RequestInit): Response | null {
    const reply = this.replies?.(address, init);
    if (reply !== undefined) return reply;
    const { host, pathname, searchParams } = new URL(address);
    if (host !== "api.cloudflare.com") {
      if (![...this.workers.values()].some(({ config }) => (config.routes ? config.routes[0].pattern : `${config.name}.someone.workers.dev`) === host)) return null;
      if (pathname === "/health") return --this.sleepy < 0 ? json({ ok: true }) : null;
      const app = this.applications.find(({ destinations }) => destinations.some((one: any) => one.uri === host + pathname));
      return app ? toLogin(host, app.aud) : new Response("", { status: pathname === "/v1" || pathname === "/mcp" ? 401 : 200 });
    }
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${TOKEN}`) return no(401, 1000, "Invalid API Token");
    const path = pathname.replace(`/client/v4/accounts/${ONE}/access/`, "");
    if (!this.zeroTrust) return no(403, 9999, "access.api.error.not_enabled: Access is not enabled.");
    if (path === "organizations") return json({ success: true, result: this.zeroTrust, errors: [] });
    const all: Record<string, any>[] | undefined = { apps: this.applications, identity_providers: this.methods }[path];
    if (!all) throw new Error(`The API does not know ${address}`);
    if (init?.method !== "POST") {
      const page = Number(searchParams.get("page"));
      return json({ success: true, result: all.slice((page - 1) * 2, page * 2), errors: [], result_info: { total_pages: Math.ceil(all.length / 2) } }); // Two on a page, whatever was asked.
    }
    const made = { ...JSON.parse(String(init.body)), id: crypto.randomUUID(), ...(path === "apps" && { aud: crypto.randomUUID().replaceAll("-", "").repeat(2) }) };
    all.push(made);
    return json({ success: true, result: made, errors: [] }, 201);
  }
  private typed(question: string) {
    if (this.asked.length + this.hidden.length > 50) throw new Error(`It asks again and again: ${question}`);
    const kind = Object.keys(this.answers).find((word) => question.includes(word));
    if (!kind) throw new Error(`Nobody knows what to say to: ${question}`);
    return this.answers[kind]!.length > 1 ? this.answers[kind]!.shift()! : (this.answers[kind]![0] ?? null);
  }
  hands: Hands = {
    wrangler: async (args, { account, show }) => this.step(() => (this.calls.push({ args, account, show }), { targets: [], ...this.answer(args, account) })),
    run: async (command, more) => {
      if (command.includes("scripts/install.ts")) return setup(this.hands, command[3] as "update").then(() => true);
      return this.step(() => {
        this.ran.push([...(more ? [`COPY_SITE=${more.COPY_SITE}`] : []), ...command].join(" "));
        if (command.includes("vite")) {
          const config = JSON.parse(this.files.get(CONFIG)!);
          this.files.set(BUILT, JSON.stringify({ configPath: "../../dist/worker/wrangler.json" })).set("dist/worker/wrangler.json", JSON.stringify(config));
        }
        return !this.fails?.(command);
      });
    },
    read: (file) => this.files.get(file),
    write: (file, text, once) => this.step(() => {
      if (once && this.files.has(file)) throw new Error("EEXIST");
      this.files.set(file, text);
      if (file === CONFIG) this.settings.add(text);
    }),
    ask: (question) => (this.asked.push(question), this.typed(question)),
    hidden: (question) => (this.hidden.push(question), this.typed(question)),
    say: (line) => void this.said.push(line),
    fetch: async (address, init) => this.step(() => (this.asks.push({ address, init }), this.web(address, init))),
    wait: async () => {},
    terminal: true,
  };

  get install() {
    return JSON.parse(this.files.get(INSTALL)!) as Install;
  }
  get secrets() {
    return Object.fromEntries([...this.files.get(SECRETS)!.matchAll(/^(\w+)="(.*)"$/gm)].map(([, name, value]) => [name, value])) as Record<string, string>;
  }
  /** Everything that left the script: arguments, words on the screen, and an error. */
  shown(error = "") {
    return JSON.stringify([this.calls, this.ran, this.said, this.asked, this.hidden, error]);
  }
  made() {
    return { workers: [...this.workers.keys()], databases: [...this.databases.keys()], buckets: [...this.buckets].sort() };
  }
}
const whyOf = (work: Promise<unknown>) => work.then(() => expect.fail("It did not stop"), (error: Error) => (expect(error, error.stack).toBeInstanceOf(Stop), error.message));
const WHOLE = { workers: ["scoreroost"], databases: ["scoreroost-db"], buckets: ["scoreroost-backups", "scoreroost-pictures"] };
const HOME = "https://scoreroost.someone.workers.dev";

let world: World;
beforeEach(() => void (world = new World()));

describe("bun run setup", () => {
  it("makes a whole copy, and gives the owner a code", async () => {
    await setup(world.hands);
    expect(world.made()).toEqual(WHOLE);
    const made = world.calls.map(({ args }) => args.join(" "));
    expect(made).toContain("d1 create scoreroost-db --jurisdiction eu -c wrangler.install.json");
    for (const name of ["backups", "pictures"]) expect(made).toContain(`r2 bucket create scoreroost-${name} -J eu -c wrangler.install.json`);
    // R2 is asked before anything is made, and the tables are there before the Worker.
    const first = (text: string) => made.findIndex((line) => line.startsWith(text));
    expect([first("r2 bucket list") < first("d1 create"), first("d1 migrations") < first("deploy ")]).toEqual([true, true]);
    // Twice: the first deploy tells the address.
    expect(world.ran).toEqual([NOT_KNOWN, HOME].flatMap((site) => [`COPY_SITE=${site} bun scripts/site.tsx`, `COPY_SITE=${site} bunx --no-install vite build`]));
    const { config, secrets } = world.workers.get("scoreroost")!;
    expect(config.vars).toEqual({ AUTH_ORIGIN: HOME, MCP_URL: `${HOME}/mcp`, MAIL_FROM: "", PLAYER_MAIL_FROM: "", SIGN_IN: "codes", ACCESS_TEAM: "", ACCESS_AUD: "" });
    expect([config.workers_dev, "routes" in config]).toEqual([true, false]);
    expect(secrets).toEqual(world.secrets);
    expect(world.files.get(SENDING)).toBe(""); // Nothing stays in it.
    expect(world.secrets).toEqual({ PLAYER_HASH_KEY: expect.stringMatching(/^[\w-]{43}$/), PLAYER_SECRET_KEY: expect.stringMatching(/^[\w-]{43}$/), BETTER_AUTH_SECRET: expect.stringMatching(/^[\w-]{43}$/), OPS_ROOT_EMAIL: OWNER });
    expect(world.secrets.PLAYER_HASH_KEY).not.toBe(world.secrets.BETTER_AUTH_SECRET);
    expect(world.said.join("\n")).toMatch(/The code for me@example\.com: [A-HJ-NP-Z2-9]{8}\nIt works once, for 10 minutes\. Type it at https:\/\/scoreroost\.someone\.workers\.dev\/signin$/);
    // Only the deploy talks to the person itself. Everything goes to one account.
    expect(world.calls.filter(({ show }) => show).map(({ args }) => args[0])).toEqual(["deploy", "deploy"]);
    expect(new Set(world.calls.slice(1).map(({ account }) => account))).toEqual(new Set([ONE]));
  });

  it("asks nothing, makes nothing and deploys once when it runs again", async () => {
    await setup(world.hands);
    const [before, secrets, install] = [world.made(), world.files.get(SECRETS), world.files.get(INSTALL)];
    world.calls = [];
    world.asked = [];
    await setup(world.hands);
    expect([world.asked, world.made(), world.files.get(SECRETS), world.files.get(INSTALL)]).toEqual([[], before, secrets, install]);
    expect(world.calls.filter(({ args }) => args.includes("create"))).toEqual([]);
    expect(world.calls.filter(({ args }) => args[0] === "deploy").length).toBe(1);
  });

  it("goes on from every step at which it can be cut off, before and after the step did its work", async () => {
    await setup(world.hands);
    const all = world.steps;
    expect(all).toBeGreaterThan(40);
    for (const after of [false, true])
      for (let at = 1; at <= all; at++) {
        const cut = new World();
        cut.cut = { at, after };
        const where = `${after ? "after" : "before"} step ${at}`;
        await expect(setup(cut.hands), where).rejects.toThrow("cut");
        const secrets = cut.files.get(SECRETS);
        cut.cut = undefined;
        await setup(cut.hands).catch((error) => expect.fail(`${where}: ${error.message}`));
        expect(cut.made(), where).toEqual(WHOLE);
        if (secrets) expect(cut.files.get(SECRETS), where).toBe(secrets);
        expect(cut.workers.get("scoreroost")!.config.vars.AUTH_ORIGIN, where).toBe(HOME);
      }
  });

  it("says in one line what to do when a step fails, and goes on after it", async () => {
    const steps: [part: string, says: RegExp][] = [
      ["whoami", /^Cloudflare did not say who you are\. Wrangler said: out of order Then run `bun run setup` again/],
      ["r2 bucket list", /Turn it on at https:\/\/dash\.cloudflare\.com\/1{32}\/r2\/overview\. .*Then run `bun run setup` again\.$/],
      ["deployments list", /^Cloudflare did not say whether there is a Worker scoreroost\./],
      ["d1 list", /^Cloudflare did not list your databases\./],
      ["r2 bucket info", /^Cloudflare did not say whether there is a bucket scoreroost-backups\./],
      ["d1 create", /^The database scoreroost-db was not made\./],
      ["r2 bucket create", /^The bucket scoreroost-backups was not made\./],
      ["d1 migrations", /^The database did not get its tables\./],
      ["bun scripts/site.tsx", /^The build stopped, and nothing was deployed\./],
      ["bunx --no-install vite", /^The build stopped, and nothing was deployed\./],
      ["deploy --secrets-file", /^The deploy stopped\. Read what Wrangler says above/],
      ["d1 execute", /^The code was not saved\. .*run `bun run code`/],
    ];
    for (const [part, says] of steps) {
      world = new World();
      world.fails = (args) => (args.join(" ").startsWith(part) ? "out of order" : undefined);
      const why = await whyOf(setup(world.hands));
      expect(why, part).toMatch(says);
      expect(why, part).not.toMatch(/\n|\u001b|Logs were/);
      world.fails = undefined;
      await setup(world.hands);
      expect(world.made(), part).toEqual(WHOLE);
    }
  });

  it("asks for a login, and lets the person choose between several accounts", async () => {
    world.signedIn = false;
    expect(await whyOf(setup(world.hands))).toBe("You are not signed in to Cloudflare. Run `bunx wrangler login`, then `bun run setup`.");
    world.signedIn = true;
    world.accounts = [{ id: ONE, name: "Mine" }, { id: TWO, name: "Theirs\u001b[2J" }];
    world.answers["Which one"] = ["0", "3", "two", "", "1; rm", "2"];
    await setup(world.hands);
    expect(world.install.account).toBe(TWO);
    expect(world.asked.filter((question) => question.includes("Which one")).length).toBe(6);
    expect(world.said.join()).not.toContain("\u001b");
    // The next login is another person's.
    world.accounts = [{ id: ONE, name: "Mine" }];
    expect(await whyOf(setup(world.hands))).toMatch(/^This copy is in a Cloudflare account that your sign-in does not reach\./);
  });

  it("makes nothing while R2 is off", async () => {
    world.r2 = false;
    const why = await whyOf(setup(world.hands));
    expect(why).toMatch(/^R2, the file storage of Cloudflare, does not answer\. Turn it on at .* Please enable R2/);
    expect([world.made(), world.asked, world.files.has(SECRETS)]).toEqual([{ workers: [], databases: [], buckets: [] }, [], false]);
  });

  it("never takes a Worker, a database or a bucket that it did not make", async () => {
    const theirs = { config: "theirs", secrets: {} };
    for (const take of [(w: World) => w.workers.set("scoreroost", theirs), (w: World) => w.databases.set("scoreroost-db", { uuid: crypto.randomUUID(), tables: false }), (w: World) => w.buckets.add("scoreroost-backups"), (w: World) => w.buckets.add("scoreroost-pictures")]) {
      world = new World();
      take(world);
      const before = structuredClone(world.made());
      world.answers["A name"] = ["", "Other"];
      await setup(world.hands);
      expect(world.said.filter((line) => line.includes("already has a")).length).toBe(1);
      const { workers, databases, buckets } = world.made();
      expect([workers.length, databases.length, buckets.length]).toEqual([before.workers.length + 1, before.databases.length + 1, before.buckets.length + 2]);
      expect(Object.keys(world.install.made).every((name) => name.includes(" other"))).toBe(true);
      expect([...world.databases.values()].filter(({ tables }) => tables).length).toBe(1);
      if (before.workers.length) expect(world.workers.get("scoreroost")).toBe(theirs);
    }
  });

  it("does not take one that somebody else made in the meantime either, now or in the next run", async () => {
    // Between the question and the making.
    world.fails = (args) => (args[1] === "create" ? (world.databases.set("scoreroost-db", { uuid: crypto.randomUUID(), tables: false }), undefined) : undefined);
    expect(await whyOf(setup(world.hands))).toMatch(/^The database scoreroost-db was not made\. Wrangler said: A database with that name already exists/);
    world.fails = undefined;
    for (let i = 0; i < 2; i++) expect(await whyOf(setup(world.hands))).toMatch(/^Your account has a database scoreroost-db that this copy did not make, so it stays as it is\. Take the line "name" out/);
    expect(world.databases.get("scoreroost-db")!.tables).toBe(false);
    // The Worker too, right before the deploy.
    world = new World();
    world.fails = (args) => (args[1] === "migrations" ? (world.workers.set("scoreroost", { config: "theirs", secrets: {} }), undefined) : undefined);
    expect(await whyOf(setup(world.hands))).toMatch(/^Your account has a worker scoreroost that this copy did not make/);
    expect(world.workers.get("scoreroost")!.config).toBe("theirs");
    // What the line says works.
    const { name: _, ...rest } = world.install;
    world.files.set(INSTALL, JSON.stringify(rest));
    world.answers["A name"] = ["other"];
    world.fails = undefined;
    await setup(world.hands);
    expect(world.workers.get("other")!.config.d1_databases[0]).toMatchObject({ database_name: "other-db", database_id: world.databases.get("other-db")!.uuid });
  });

  it("deploys once to a domain, with a sender, and only where Wrangler can ask about it", async () => {
    world.answers["A domain"] = ["https://scores.example.com", "scores.example.com/x", "x.workers.dev", "-x.example.com", "Scores.Example.com"];
    world.answers["that sends"] = ["sign-in", "Sign-In@example.com"];
    world.hands.terminal = false;
    expect(await whyOf(setup(world.hands))).toBe("Run this in a terminal: Wrangler may have to ask you about the domain.");
    world.hands.terminal = true;
    await setup(world.hands);
    const { config } = world.workers.get("scoreroost")!;
    expect(config).toMatchObject({ workers_dev: false, routes: [{ pattern: "scores.example.com", custom_domain: true }], vars: { AUTH_ORIGIN: "https://scores.example.com", MCP_URL: "https://scores.example.com/mcp", MAIL_FROM: "sign-in@example.com" } });
    expect(world.calls.filter(({ args }) => args[0] === "deploy").length).toBe(1);
    expect(world.said.at(-1)).toContain("https://scores.example.com/signin");
  });

  it("says where to correct a domain that the deploy refuses, and goes on with the right one", async () => {
    world.answers["A domain"] = ["scores.exmaple.com"];
    world.fails = (args) => (args[0] === "deploy" ? "no such zone" : undefined);
    expect(await whyOf(setup(world.hands))).toBe('The deploy stopped. Read what Wrangler says above. If scores.exmaple.com is not the right domain, correct "domain" in install.json. Then run `bun run setup` again. It goes on from here.');
    world.fails = undefined;
    world.files.set(INSTALL, JSON.stringify({ ...world.install, domain: "scores.example.com" }));
    await setup(world.hands);
    expect(world.workers.get("scoreroost")!.config.vars.AUTH_ORIGIN).toBe("https://scores.example.com");
  });

  it("never replaces or loses the keys", async () => {
    world.answers["email address. It"] = ["me", 'me"@example.com', "$HOME@example.com", "me@example.com\nX=1", "Me@Example.com"];
    await setup(world.hands);
    expect(world.secrets.OPS_ROOT_EMAIL).toBe(OWNER);
    const file = world.files.get(SECRETS)!;
    // Without them a copy that runs must not get new ones.
    world.files.delete(SECRETS);
    expect(await whyOf(setup(world.hands))).toMatch(/^secrets\.env is gone, and this copy was made with it\./);
    expect(world.files.has(SECRETS)).toBe(false);
    for (const [broken, name] of [[file.replace(/^PLAYER_HASH_KEY=.*\n/, ""), "PLAYER_HASH_KEY"], [file.replace(/(BETTER_AUTH_SECRET=").*"/, '$1short"'), "BETTER_AUTH_SECRET"], ["", "PLAYER_HASH_KEY"]] as const) {
      world.files.set(SECRETS, broken);
      expect(await whyOf(setup(world.hands))).toBe(`secrets.env has no usable ${name}. Put your copy of the file back, then run the command again. It is never replaced by itself.`);
      expect(world.files.get(SECRETS)).toBe(broken);
    }
    world.files.set(SECRETS, file.replaceAll('"', "").replaceAll("\n", "\r\n")); // As another editor saves it.
    await setup(world.hands);
  });

  it("stops at a file without the key for players' secrets, and at one that is no key", async () => {
    await setup(world.hands);
    const without = world.files.get(SECRETS)!.replace(/^PLAYER_SECRET_KEY=.*\n/m, "");
    for (const line of ["", 'PLAYER_SECRET_KEY=""', "PLAYER_SECRET_KEY=short", "PLAYER_SECRET_KEY = x"]) {
      world.files.set(SECRETS, `${without}${line}\n`);
      expect(await whyOf(setup(world.hands)), line).toMatch(/^secrets\.env has no usable PLAYER_SECRET_KEY\./);
    }
  });

  it("stops before the tables and the deploy when the database is not in the EU, also for a copy that runs", async () => {
    await setup(world.hands);
    [...world.databases.values()][0]!.elsewhere = true;
    const before = world.workers.get("scoreroost");
    const ran: string[] = [];
    world.fails = (args) => void ran.push(args.slice(0, 2).join(" "));
    for (const how of [undefined, "update"] as const) expect(await whyOf(setup(world.hands, how))).toMatch(/^The database scoreroost-db is not in the EU, and it cannot be moved\. Nothing was deployed\./);
    expect(ran).toContain("d1 info");
    expect(ran.filter((one) => one === "d1 migrations" || one.startsWith("deploy "))).toEqual([]);
    expect(world.workers.get("scoreroost")).toBe(before);
  });

  it("shows no secret: not in an argument, on the screen or in an error", async () => {
    await setup(world.hands);
    const { PLAYER_HASH_KEY, BETTER_AUTH_SECRET } = world.secrets;
    for (const secret of [PLAYER_HASH_KEY!, BETTER_AUTH_SECRET!]) expect(world.shown()).not.toContain(secret);
    for (const file of [INSTALL, CONFIG]) expect(world.files.get(file)).not.toMatch(new RegExp(`${PLAYER_HASH_KEY}|${BETTER_AUTH_SECRET}|${OWNER}`));
    // Even if Wrangler said one.
    world.fails = (args) => (args[1] === "migrations" ? `bad value ${BETTER_AUTH_SECRET} and ${PLAYER_HASH_KEY}` : undefined);
    const why = await whyOf(setup(world.hands));
    expect(why).toContain("bad value (BETTER_AUTH_SECRET) and (PLAYER_HASH_KEY)");
    // The code itself is not in the command, only its hash.
    const shown = /The code for \S+: (\w{8})/.exec(world.said.join("\n"))![1]!;
    expect(world.rows.join()).not.toContain(shown);
    expect(world.rows.join()).not.toContain("example.com");
  });

  it("checks what stands in install.json as if somebody typed it", async () => {
    await setup(world.hands);
    const good = world.install;
    for (const [field, value] of [["account", "x"], ["domain", "a b"], ["from", "--x"], ["name", "--remote"], ["address", "javascript:x"], ["sign_in", "none"], ["team", "acme.example.com"], ["aud", "x"]]) {
      world.files.set(INSTALL, JSON.stringify({ ...good, [field!]: value }));
      expect(await whyOf(setup(world.hands))).toBe(`install.json has a wrong value for "${field}". Correct it, then run the command again.`);
    }
    world.files.set(INSTALL, "{");
    expect(await whyOf(setup(world.hands))).toMatch(/^install\.json is no longer JSON\./);
  });

  it("takes only a name, a domain and an address that cannot be read as anything else", () => {
    const fits = (schema: { safeParse(text: string): { success: boolean } }, texts: string[]) => texts.map((text) => schema.safeParse(text).success);
    expect(fits(copyName, ["a", "my-copy", "A1", "x".repeat(40)])).toEqual([true, true, true, true]);
    expect(fits(copyName, ["", "-c", "a-", "1a", "a b", "a_b", "a;b", "a/b", "x".repeat(41)])).toEqual(Array(9).fill(false));
    expect(fits(domainName, ["a.example", "x.y.example.com"])).toEqual([true, true]);
    expect(fits(domainName, ["", "example", "a..b", "*.example.com", "a.example/x", "a.example:1", "a_b.example", "-a.example"])).toEqual(Array(8).fill(false));
    expect(fits(address, ["a@b.example", "a+b@c.example"])).toEqual([true, true]);
    expect(fits(address, ["", "a", "a@b", "a b@c.example", "a`b@c.example", '"a"@c.example', "$a@c.example"])).toEqual(Array(7).fill(false));
  });

  it("waits for a new address, and stops with the way on when it stays silent", async () => {
    world.sleepy = 5;
    await setup(world.hands);
    world.sleepy = 1000;
    expect(await whyOf(setup(world.hands))).toMatch(/^The copy is deployed, and https:\S+\/health does not answer yet\..* run `bun run code me@example\.com` to sign in\.$/);
  });

  it("stops when nobody answers", async () => {
    world.hands.ask = () => null;
    expect(await whyOf(setup(world.hands))).toBe("This needs your answer. Run it in a terminal.");
  });
});

describe("Cloudflare's login", () => {
  const HOST = "scoreroost.someone.workers.dev";
  const URI = `${HOST}/auth/cloudflare`;
  const vars = () => world.workers.get("scoreroost")!.config.vars;
  const deploys = () => world.calls.filter(({ args }) => args[0] === "deploy").length;
  const posts = () => world.asks.filter(({ init }) => init?.method === "POST");
  const end = () => world.said.slice(world.said.findIndex((line) => line.startsWith("Your copy runs at"))).join("\n");
  const hasCode = () => /The code for me@example\.com: \w{8}/.test(world.said.join("\n"));
  const again = async (how?: "login" | "update") => {
    world.calls = [];
    world.asked = [];
    world.hidden = [];
    world.asks = [];
    world.said = [];
    await setup(world.hands, how);
  };
  const guarded = (aud: string) => ({ SIGN_IN: "cloudflare", ACCESS_TEAM: TEAM, ACCESS_AUD: aud });
  const CODES = { SIGN_IN: "codes", ACCESS_TEAM: "", ACCESS_AUD: "" };
  beforeEach(() => void (world.answers["1 or 2"] = [""]));

  it("is what Enter takes, and guards one address for the owner alone", async () => {
    world.answers["email address. It"] = [""]; // The address of the Cloudflare login.
    await setup(world.hands);
    expect(world.secrets.OPS_ROOT_EMAIL).toBe(OWNER);
    const [app] = world.applications;
    expect(posts().map(({ init }) => JSON.parse(String(init!.body)))).toEqual([
      {
        type: "self_hosted",
        name: "ScoreRoost sign-in (scoreroost)",
        domain: URI,
        destinations: [{ type: "public", uri: URI }],
        policies: [{ name: "ScoreRoost sign-in (scoreroost)", decision: "allow", precedence: 1, include: [{ email: { email: OWNER } }] }],
        allowed_idps: ["idp-cloudflare"],
        session_duration: "24h",
        http_only_cookie_attribute: true,
        path_cookie_attribute: true,
        same_site_cookie_attribute: "lax",
        app_launcher_visible: false,
      },
    ]);
    expect(vars()).toMatchObject({ AUTH_ORIGIN: HOME, MAIL_FROM: "", ...guarded(app!.aud) });
    // Two deploys, as without it. The first one has the codes, and the open addresses are asked before the application is made.
    expect(deploys()).toBe(2);
    expect([...world.settings].map((text) => JSON.parse(text).vars.SIGN_IN).filter((way, i, all) => way !== all[i - 1])).toEqual(["codes", "cloudflare"]);
    const first = (part: string) => world.asks.findIndex(({ address }) => address.includes(part));
    for (const path of OPEN) expect(first(HOST + path)).toBeLessThan(first("/access/"));
    expect(world.install).toMatchObject({ sign_in: "cloudflare", team: TEAM, aud: app!.aud, made: { [`application ${HOST}`]: app!.id } });
    expect(Object.keys(world.install)).not.toContain("people");
    expect(world.asked.join()).not.toMatch(/one-time PIN|token/);
    expect(world.asked.filter((question) => question.includes("that sends"))).toHaveLength(1); // For the warnings, also without codes by email.
    expect(world.hidden).toEqual([expect.stringContaining("Paste the token")]);
    expect(hasCode()).toBe(false);
    expect(end()).toContain(`Open ${HOME}/signin and continue with Cloudflare.`);
    expect(end()).toMatch(new RegExp(`\nDelete the token now, at https://dash\\.cloudflare\\.com/${ONE}/api-tokens\\.`));
    // The link is the one of Cloudflare's docs, with both rights.
    expect(world.said.join("\n")).not.toMatch(/Name everybody else|application was already there|up to 7 days/); // Only for a copy that has people.
    expect(world.said.join("\n")).toContain("https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22access%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22access_acct%22%2C%22type%22%3A%22edit%22%7D%5D&name=Access%20Management%20Token");
  });

  it("makes nothing twice in a second run, and asks nothing", async () => {
    world.answers["Who else"] = ["sam@example.org"];
    await setup(world.hands);
    const before = structuredClone([world.applications, world.methods, world.install]);
    expect(before[1]).toHaveLength(2);
    for (const how of [undefined, "update"] as const) {
      await again(how);
      expect([world.applications, world.methods, world.install]).toEqual(before);
      expect([world.asked, world.hidden, deploys(), posts(), vars().SIGN_IN]).toEqual([[], [], 1, [], "cloudflare"]);
    }
    await again("login");
    expect([world.asked.length + world.hidden.length, deploys(), posts(), world.install]).toEqual([1, 1, [], before[2]]);
  });

  it("goes on from every step at which it can be cut off, and makes each thing once", async () => {
    const fresh = () => {
      const one = new World();
      one.answers["1 or 2"] = [""];
      one.answers["Who else"] = ["sam@example.org @example.org"];
      return one;
    };
    const whole = fresh();
    await setup(whole.hands);
    expect(whole.steps).toBeGreaterThan(60);
    for (const after of [false, true])
      for (let at = 1; at <= whole.steps; at++) {
        const cut = fresh();
        cut.cut = { at, after };
        const where = `${after ? "after" : "before"} step ${at}`;
        await expect(setup(cut.hands), where).rejects.toThrow("cut");
        cut.cut = undefined;
        await setup(cut.hands).catch((error) => expect.fail(`${where}: ${error.message}`));
        expect([cut.made(), cut.applications.length, cut.methods.length], where).toEqual([WHOLE, 1, 2]);
        expect(cut.applications[0]!.policies[0].include, where).toHaveLength(3);
        expect(cut.workers.get("scoreroost")!.config.vars, where).toMatchObject({ AUTH_ORIGIN: HOME, SIGN_IN: "cloudflare", ACCESS_AUD: cut.applications[0]!.aud });
      }
  });

  it("lets in exactly the people that the person names, with the owner first", async () => {
    world.answers["Who else"] = ["everybody", "@gmail.com", "sam@", "@example", " Sam@example.org, @Example.org;me@example.com  sam@example.org"];
    await setup(world.hands);
    expect(world.applications[0]!.policies).toEqual([expect.objectContaining({ decision: "allow", include: [{ email: { email: OWNER } }, { email: { email: "sam@example.org" } }, { email_domain: { domain: "example.org" } }] })]);
    expect(guests.safeParse("").data).toEqual([]);
    expect(world.asked.filter((question) => question.includes("Who else"))).toHaveLength(5);
  });

  it("adds the one-time PIN for people without a login in the account, and asks first", async () => {
    // Yes by default while no other application would take it.
    world.applications = [{ id: "a1", name: "Wiki", destinations: [], allowed_idps: ["idp-cloudflare"] }];
    world.answers["Who else"] = ["sam@example.org"];
    await setup(world.hands);
    const pin = world.methods.find(({ type }) => type === "onetimepin")!;
    expect(world.applications.at(-1)!.allowed_idps).toEqual(["idp-cloudflare", pin.id]);
    expect(world.install.made["login method one-time PIN"]).toBe(pin.id);

    // No by default when some would, and they are named. The third one is on the second page.
    for (const [answer, added] of [["", 0], ["y", 1]] as const) {
      world = new World();
      Object.assign(world.answers, { "1 or 2": [""], "Who else": ["sam@example.org"], "one-time PIN?": ["maybe", answer] });
      world.applications = [{ id: "a1", name: "Wiki", destinations: [], allowed_idps: ["idp-cloudflare"] }, { id: "a2", name: "Pay\u001broll", destinations: [], allowed_idps: [] }, { id: "a3", name: "Mail", destinations: [] }];
      await setup(world.hands);
      expect(world.said.join("\n")).toContain("These applications would offer it too: Payroll, Mail.");
      expect(world.methods.filter(({ type }) => type === "onetimepin")).toHaveLength(added);
      expect(end().includes("Without the one-time PIN")).toBe(!added);
      expect(vars().SIGN_IN).toBe("cloudflare");
    }

    // The owner has another address than the login at Cloudflare, also when Cloudflare names none.
    for (const email of ["other@example.net", null]) {
      world = new World();
      world.answers["1 or 2"] = [""];
      world.email = email;
      await setup(world.hands);
      expect(world.said.join("\n")).toContain(`So Cloudflare must mail a code to ${OWNER} when you sign in.`);
      expect(world.methods.map(({ type }) => type)).toEqual(["cloudflare", "onetimepin"]);
    }

    // Without any login method an empty list would mean all of them.
    world = new World();
    Object.assign(world.answers, { "1 or 2": [""], "one-time PIN?": ["n"] });
    world.methods = [];
    await setup(world.hands);
    expect([world.applications, vars().SIGN_IN]).toEqual([[], "codes"]);
    expect(end()).toContain("Your account has no login method, so nobody could sign in.");
  });

  it("asks whether a domain is theirs, and leaves it out unless they say yes", async () => {
    world.answers["Who else"] = ["@hotmail.co.uk sam@example.org @example.org"];
    world.answers["Is that domain yours?"] = ["", "perhaps", "Y"];
    await setup(world.hands);
    expect(world.asked.filter((question) => question.includes("Is that domain yours?")).map((question) => /address at (\S+)/.exec(question)![1])).toEqual(["hotmail.co.uk", "example.org", "example.org"]);
    expect(world.said).toContain("@hotmail.co.uk is left out.");
    expect(world.applications[0]!.policies[0].include).toEqual([{ email: { email: OWNER } }, { email: { email: "sam@example.org" } }, { email_domain: { domain: "example.org" } }]);
    expect(guests.safeParse("@mailinator.com").success).toBe(false);
  });

  it("offers the one-time PIN when the account has no login of Cloudflare, with a token and by hand", async () => {
    world.methods = [{ id: "idp-okta", type: "okta", name: "Okta" }];
    await setup(world.hands);
    expect(world.asked.filter((question) => question.includes("one-time PIN?"))).toHaveLength(1);
    expect(world.said.join("\n")).toContain("Zero Trust does not offer the login of your Cloudflare account here.");
    expect(world.applications[0]!.allowed_idps).toEqual(["idp-okta", world.methods[1]!.id]);
    for (const [email, says] of [[OWNER, "if neither Cloudflare nor One-time PIN is there"], ["other@example.net", "if it is not there"]] as const) {
      world = new World();
      Object.assign(world.answers, { "1 or 2": [""], "Paste the token": [""], "application is there": ["later"] });
      world.email = email;
      await setup(world.hands);
      expect(world.said.join("\n")).toContain(says);
    }
  });

  it("does not speak of a missing one-time PIN when a second token brought it", async () => {
    Object.assign(world.answers, { "Who else": ["sam@example.org"], "one-time PIN?": ["n", "y"] });
    let refused = 0;
    world.replies = (address, init) => (init?.method === "POST" && address.endsWith("/apps") && !refused++ ? no(403, 10000, "Authentication error") : undefined);
    await setup(world.hands);
    expect([world.methods.length, vars().SIGN_IN]).toEqual([2, "cloudflare"]);
    expect(end()).not.toContain("Without the one-time PIN");
  });

  it("does not take an application made by hand that shuts games out, and says how to correct it", async () => {
    world.answers["Paste the token"] = [""];
    const aud = "a".repeat(64);
    const { ask } = world.hands;
    let enters = 0;
    world.hands.ask = (question) => {
      if (question.includes("application is there") && ++enters === 1) world.replies = (address) => (address.startsWith(HOME) ? toLogin(HOST, aud) : undefined); // Without a path.
      if (enters === 2) {
        expect(world.said.at(-1)).toMatch(/^The application guards more than its one address, .* Set its path to auth\/cloudflare/);
        expect([vars().SIGN_IN, world.install.aud]).toEqual(["codes", undefined]);
        world.replies = undefined;
        world.applications = [{ id: "by-hand", aud, destinations: [{ uri: URI }] }];
      }
      return ask(question);
    };
    await setup(world.hands);
    expect([enters, vars()]).toEqual([2, expect.objectContaining(guarded(aud))]);
  });

  it("has a copy that works with a code before it sends the person away, and says so while it has none", async () => {
    for (const question of ["when it is on", "application is there", "Paste the token"]) {
      world = new World();
      Object.assign(world.answers, { "1 or 2": [""], "Paste the token": [question === "application is there" ? "" : TOKEN] });
      if (question === "when it is on") world.zeroTrust = undefined;
      const { ask, hidden } = world.hands;
      const closed = (real: typeof ask) => (asked: string) => {
        if (asked.includes(question)) throw new Error("closed");
        return real(asked);
      };
      Object.assign(world.hands, { ask: closed(ask), hidden: closed(hidden) });
      await expect(setup(world.hands)).rejects.toThrow("closed");
      expect(world.said.some((line) => line.startsWith("Keep this window open until the end."))).toBe(true);
      if (question === "Paste the token") {
        expect(vars().AUTH_ORIGIN).toBe(NOT_KNOWN);
        expect(await whyOf(code(world.hands, OWNER))).toBe("The setup of this copy is not finished, so no code works yet. Run `bun run setup` first.");
      } else {
        expect([vars(), deploys()]).toEqual([expect.objectContaining({ AUTH_ORIGIN: HOME, ...CODES }), 2]);
        await code(world.hands, OWNER);
        expect(hasCode()).toBe(true);
      }
      Object.assign(world.hands, { ask, hidden });
      world.zeroTrust = { auth_domain: TEAM };
      world.answers["Paste the token"] = [TOKEN];
      await again();
      expect([vars().SIGN_IN, world.said.some((line) => line.startsWith("Keep this window"))]).toEqual(["cloudflare", false]);
    }
  });

  it("knows a refused token and an account without Zero Trust by each sign of Cloudflare", async () => {
    for (const number of [1000, 6003, 9109]) {
      world = new World();
      world.answers["1 or 2"] = [""];
      let calls = 0;
      world.replies = (address) => (address.includes("api.cloudflare.com") && !calls++ ? no(400, number, "x") : undefined);
      await setup(world.hands);
      expect(world.said.join("\n"), String(number)).toContain("Cloudflare does not take this token.");
      expect(vars().SIGN_IN).toBe("cloudflare");
    }
    world = new World();
    Object.assign(world.answers, { "1 or 2": [""], "when it is on": ["later"] });
    world.replies = (address) => (address.endsWith("/organizations") ? no(404, 1, "x") : undefined);
    await setup(world.hands);
    expect(world.said.join("\n")).toContain("Zero Trust is not on in this account yet.");
  });

  it("looks again after the last deploy: at the open addresses, and at its own address", async () => {
    world.replies = (address) => (address === `${HOME}/v1` && deploys() === 2 ? toLogin(HOST, "e".repeat(64)) : undefined);
    expect(await whyOf(setup(world.hands))).toMatch(/^Games and agents cannot reach this copy\./);
    world = new World();
    const { wrangler } = world.hands;
    world.hands.wrangler = async (args, how) => {
      const ran = await wrangler(args, how);
      return args[0] === "deploy" && deploys() === 2 ? { ...ran, targets: ["https://scoreroost.another.workers.dev"] } : ran;
    };
    expect(await whyOf(setup(world.hands))).toBe("Cloudflare gave the copy another address during the setup. Run `bun run setup` again.");
  });

  it("gives a guard that it knows some time in an update", async () => {
    await setup(world.hands);
    let silent = 3;
    world.replies = (address) => (address === `https://${URI}` && silent-- > 0 ? null : undefined);
    await again("update");
    expect(end()).not.toContain("does not guard");
    expect(vars().SIGN_IN).toBe("cloudflare");
  });

  it("does not take an application with another id than the one that it made", async () => {
    await setup(world.hands);
    const { aud } = world.install;
    world.applications = [{ id: "theirs", aud: "b".repeat(64), destinations: [{ uri: URI }] }];
    world.replies = (address) => (address === `https://${URI}` ? new Response("") : undefined); // Not at work yet, so only the API knows it.
    await again("login");
    expect(end()).toContain("this setup did not make that");
    expect([world.applications.length, world.install.aud]).toEqual([1, aud]);
  });

  it("waits until Zero Trust is on", async () => {
    world.zeroTrust = undefined;
    const ask = world.hands.ask;
    world.hands.ask = (question) => {
      if (question.includes("when it is on") && world.asked.filter((one) => one.includes("when it is on")).length === 1) world.zeroTrust = { auth_domain: TEAM };
      return ask(question);
    };
    await setup(world.hands);
    expect(world.asked.filter((question) => question.includes("when it is on"))).toHaveLength(2);
    expect(world.said.join("\n")).toMatch(/Zero Trust is not on in this account yet\..*a team name, a plan and a payment method, also for the free plan/);
    expect(vars().SIGN_IN).toBe("cloudflare");
  });

  it("can be made by hand, with the exact values on the screen", async () => {
    world.answers["Paste the token"] = [""];
    world.answers["Who else"] = ["sam@example.org @example.org"];
    const ask = world.hands.ask;
    let enters = 0;
    world.hands.ask = (question) => {
      // The first Enter comes too early.
      if (question.includes("application is there") && ++enters === 2) {
        expect(world.install.made).toHaveProperty([`application ${HOST}`], "");
        world.applications.push({ id: "by-hand", aud: "a".repeat(64), destinations: [{ uri: URI }] });
      }
      return ask(question);
    };
    await setup(world.hands);
    expect(enters).toBe(2);
    const said = world.said.join("\n");
    for (const part of [`The address is ${HOST} and the path is auth/cloudflare.`, `Emails: ${OWNER}, sam@example.org.`, "Emails ending in: @example.org.", "Never choose Everyone", "One-time PIN", "HTTP Only", "24 hours"]) expect(said).toContain(part);
    expect(said).toContain("add One-time PIN, if it is not there");
    expect(vars()).toMatchObject(guarded("a".repeat(64)));
    expect(world.asks.filter(({ address }) => address.includes("api.cloudflare.com"))).toEqual([]);
    expect(said).not.toContain("Delete the token");
  });

  it("leaves a copy that works with a code when the person stops, and goes on later", async () => {
    const stops: [string, string | null][] = [["Paste the token", "later"], ["Paste the token", null], ["application is there", "Later"], ["when it is on", "later"]];
    for (const [question, answer] of stops) {
      world = new World();
      Object.assign(world.answers, { "1 or 2": [""], "Who else": ["wrong@example.org"], "Paste the token": [question === "application is there" ? "" : TOKEN], [question]: [answer] });
      if (question === "when it is on") world.zeroTrust = undefined;
      await setup(world.hands);
      expect([deploys(), vars(), hasCode()]).toEqual([2, expect.objectContaining({ AUTH_ORIGIN: HOME, ...CODES }), true]);
      expect(world.said.at(-1)).toBe("Until then people sign in with a code. To go on with Cloudflare's login, run `bun run setup login`.");
      expect(end()).toContain("You stopped before Cloudflare's login was ready.");
      // An update asks nothing and says the same.
      await again("update");
      expect([world.asked, vars().SIGN_IN]).toEqual([[], "codes"]);
      expect(end()).toContain("Cloudflare's login is not set up yet.");
      world.zeroTrust = { auth_domain: TEAM };
      Object.assign(world.answers, { "Paste the token": [TOKEN], "Who else": ["right@example.org"] });
      await again("login");
      expect([vars().SIGN_IN, world.applications.length]).toEqual(["cloudflare", 1]);
      expect(world.applications[0]!.policies[0].include).toEqual([{ email: { email: OWNER } }, { email: { email: "right@example.org" } }]); // Not the first answer.
    }
  });

  it("finds in an update what somebody made by hand after the setup", async () => {
    Object.assign(world.answers, { "Paste the token": [""], "application is there": ["later"] });
    await setup(world.hands);
    expect(vars().SIGN_IN).toBe("codes");
    world.applications.push({ id: "by-hand", aud: "a".repeat(64), destinations: [{ uri: URI }] });
    await again("update");
    expect([vars(), world.asked, deploys()]).toEqual([expect.objectContaining(guarded("a".repeat(64))), [], 2]);
  });

  it("asks for another token when one is refused, and shows none of them anywhere", async () => {
    const [unknown, weak] = ["unknown-token-0123456789abcdef", "weak-token-0123456789abcdef"];
    world.answers["Paste the token"] = ["short", "with a space in the middle of it", unknown, weak, ` ${TOKEN} `];
    world.replies = (address, init) => {
      const sent = new Headers(init?.headers).get("Authorization") ?? "";
      if (sent) expect(address.startsWith("https://api.cloudflare.com/client/v4/accounts/")).toBe(true);
      return sent.includes(weak) ? no(403, 10000, `Authentication error ${weak}`) : undefined;
    };
    await setup(world.hands);
    const said = world.said.join("\n");
    expect(said.match(/That is not a whole token\./g)).toHaveLength(2);
    expect(said).toContain("Cloudflare does not take this token. Copy the whole token again, or make a new one with the link above, for the account Mine.");
    expect(said).toContain("This token may not do that. It needs these rights for the account Mine: Access: Apps and Policies, and Access: Organizations, Identity Providers, and Groups, each with Edit.");
    expect(vars().SIGN_IN).toBe("cloudflare");
    for (const token of [TOKEN, unknown, weak]) for (const place of [world.shown(), JSON.stringify([...world.files]), JSON.stringify([...world.settings]), JSON.stringify(world.asks.map(({ address, init }) => [address, init?.body]))]) expect(place).not.toContain(token);
  });

  it("ends with a sentence that helps when the API is silent, full or strange", async () => {
    const answers: [part: string, reply: () => Response | null, says: string][] = [
      ["/organizations", () => null, "Cloudflare's API did not answer."],
      ["/organizations", () => new Response("<html>"), "Cloudflare's API gave an answer that this setup does not know."],
      ["/apps?", () => json({ success: true, result: { a: 1 }, errors: [] }), "Cloudflare's API gave an answer that this setup does not know."],
      ["/identity_providers?", () => no(500, 1, `Oops\n${TOKEN}`), "does not know. It said: Oops(token)"],
      ["POST", () => json({ success: true, result: { id: "x" }, errors: [] }), "Cloudflare's API gave an answer that this setup does not know."],
    ];
    for (const [part, reply, says] of answers) {
      world = new World();
      world.answers["1 or 2"] = [""];
      world.replies = (address, init) => (address.includes("api.cloudflare.com") && `${init?.method}${address}`.includes(part) ? reply() : undefined);
      await setup(world.hands);
      expect(end(), says).toContain(says);
      expect([vars().SIGN_IN, hasCode()], says).toEqual(["codes", true]);
      // Without a clear no it can be there all the same.
      if (part === "POST") expect(world.install.made).toHaveProperty([`application ${HOST}`]);
      expect(world.shown() + JSON.stringify([...world.files])).not.toContain(TOKEN);
    }
  });

  it("offers the way by hand after Cloudflare refused the application", async () => {
    world.replies = (_address, init) => (init?.method === "POST" ? no(400, 11, "too many applications") : undefined);
    world.answers["Paste the token"] = [TOKEN, ""];
    const { ask } = world.hands;
    world.hands.ask = (question) => {
      if (question.includes("application is there")) world.applications = [{ id: "by-hand", aud: "a".repeat(64), destinations: [{ uri: URI }] }];
      return ask(question);
    };
    await setup(world.hands);
    expect(world.said).toContain("Cloudflare did not do it. It said: too many applications");
    expect([world.hidden.length, vars()]).toEqual([2, expect.objectContaining(guarded("a".repeat(64)))]);
    // Later is an answer too. After a clear no we know that nothing was made.
    world = new World();
    Object.assign(world.answers, { "1 or 2": [""], "Paste the token": [TOKEN, "later"] });
    world.replies = (_address, init) => (init?.method === "POST" ? no(400, 11, "too many applications") : undefined);
    await setup(world.hands);
    expect([vars().SIGN_IN, hasCode(), `application ${HOST}` in world.install.made]).toEqual(["codes", true, false]);
  });

  it("says whom to name, and who stays signed in, when a copy with codes changes to Cloudflare's login", async () => {
    world.answers["1 or 2"] = ["2", "1"];
    await setup(world.hands);
    let before = "";
    const { ask } = world.hands;
    world.hands.ask = (question) => {
      if (question.includes("Who else")) before = world.said.at(-1)!;
      return ask(question);
    };
    await again("login");
    expect(before).toMatch(/^Name everybody else who signs in to this copy, also people who have an account\. Whoever is not on this list cannot/);
    expect(vars().SIGN_IN).toBe("cloudflare");
    expect(end()).toMatch(/Whoever signed in with a code before stays signed in for up to 7 days.*Sign out everywhere/);
    // Again on a finished copy: nobody is asked for, so it says where the list is.
    await again("login");
    expect(world.asked.join()).not.toContain("Who else");
    expect(end()).toContain("The application was already there, and its policy says who may come in. To add somebody, open Zero Trust > Access controls > Applications and edit that policy.");
    expect(end()).not.toContain("up to 7 days");
  });

  it("never takes an application that it did not make", async () => {
    // Seen from outside, before anybody makes a token.
    const theirs = { id: "theirs", aud: "b".repeat(64), destinations: [{ uri: URI }] };
    world.applications = [theirs];
    await setup(world.hands);
    expect([vars().SIGN_IN, world.applications, world.hidden]).toEqual(["codes", [theirs], []]);
    expect(end()).toContain(`Cloudflare already guards https://${URI}, and this setup did not make that. So it stays as it is.`);
    // It does not work yet, and only the API knows it.
    for (const at of [{ domain: URI }, { self_hosted_domains: [`${URI}/`] }]) {
      world = new World();
      world.answers["1 or 2"] = [""];
      world.applications = [{ destinations: [], ...at, id: "theirs", aud: "b".repeat(64) }];
      await setup(world.hands);
      expect([vars().SIGN_IN, world.applications.length]).toEqual(["codes", 1]);
      expect(end()).toContain("this setup did not make that");
    }
  });

  it("takes the audience of its own application only", async () => {
    world.replies = (address) => (address === `https://${URI}` && world.applications.length ? toLogin(HOST, "c".repeat(64)) : undefined);
    await setup(world.hands);
    expect(vars()).toMatchObject(CODES);
    expect(end()).toContain(`Another application of your account guards https://${URI}`);
  });

  it("reads the team and the audience from the redirect of Cloudflare, and from nothing else", () => {
    const aud = "d".repeat(64);
    const good = `https://${TEAM}/cdn-cgi/access/login/${HOST}?kid=${aud}&meta=x`;
    expect(guardOf(good, HOST)).toEqual({ team: TEAM, aud });
    for (const bad of [null, "", "/signin", good.replace("https:", "http:"), good.replace(TEAM, "acme.example.com"), good.replace(TEAM, `x.${TEAM}`), good.replace(TEAM, `${TEAM}:444`), good.replace(TEAM, `${TEAM}.example.com`), good.replace(HOST, "other.example.com"), good.replace(HOST, `${HOST}/x`), good.replace(aud, "d".repeat(63)), good.replace(aud, "D".repeat(64)), good.replace("kid", "aud")]) expect(guardOf(bad, HOST), String(bad)).toBeNull();
  });

  it("stops while the account sends games to a login, for both ways to sign in", async () => {
    for (const way of ["", "2"])
      for (const path of OPEN)
        for (const shut of [() => toLogin(HOST, "e".repeat(64)), () => new Response("error code: 1050", { status: 403 })]) {
          world = new World();
          world.answers["1 or 2"] = [way];
          world.replies = (address) => (address === HOME + path ? shut() : undefined);
          const why = await whyOf(setup(world.hands));
          expect(why).toBe("Games and agents cannot reach this copy. Change what is named above, then run `bun run setup` again.");
          expect(world.said.slice(-4)).toEqual([
            `Cloudflare lets nobody through to ${HOME}${path} without a login. One of these does that:`,
            expect.stringMatching(/^  An application for all of scoreroost\.someone\.workers\.dev, or for a wildcard .* Zero Trust > Access controls > Applications\./),
            expect.stringMatching(/^  "Protect all Workers"\. .*Workers & Pages > scoreroost > Access/),
            expect.stringMatching(/^  "Block traffic to all domains in this account"\. /),
          ]);
          expect([world.applications, vars().SIGN_IN, deploys()]).toEqual([[], "codes", 1]);
        }
    world.replies = undefined;
    await again();
    expect(vars().AUTH_ORIGIN).toBe(HOME);
  });

  it("does not take a login page for a healthy copy", async () => {
    // It answers 200, as it does for somebody who follows the redirect.
    world.replies = (address) => (address.endsWith("/health") ? new Response("<title>Sign in</title>") : undefined);
    expect(await whyOf(setup(world.hands))).toMatch(/\/health does not answer yet\..* run `bun run setup` again\. It goes on from here\.$/);
  });

  it("finds the open addresses open on the real Worker", async () => {
    for (const path of OPEN) {
      const res = await worker(SITE + path);
      expect([path, res.status < 300 || res.status === 401 || res.status === 404], String(res.status)).toEqual([path, true]);
    }
    expect(await (await worker(`${SITE}/health`)).json()).toEqual({ ok: true });
  });

  it("saves a new audience at the next update, and deploys again", async () => {
    await setup(world.hands);
    world.applications = [{ id: "again", aud: "f".repeat(64), destinations: [{ uri: URI }] }];
    await again("update");
    expect([vars(), world.install.aud, deploys(), world.asked]).toEqual([expect.objectContaining(guarded("f".repeat(64))), "f".repeat(64), 2, []]);
  });

  it("keeps the mailed codes closed when the guard is gone, and says what to do", async () => {
    await setup(world.hands);
    const { aud } = world.install;
    world.applications = [];
    for (const how of [undefined, "update"] as const) {
      await again(how);
      expect([vars(), world.asked, posts()]).toEqual([expect.objectContaining(guarded(aud!)), [], []]);
      expect(end()).toContain(`Cloudflare does not guard https://${URI} any more, so nobody can sign in there. Run \`bun run setup login\`.`);
      expect(end()).toContain("Until then `bun run code <address>` makes a code");
    }
    await again("login");
    expect(vars()).toMatchObject(guarded(world.applications[0]!.aud));
    expect(world.asked.some((question) => question.includes("Who else"))).toBe(true);
    expect(world.said.some((line) => line.startsWith("Name everybody else"))).toBe(true);
  });

  it("gets an application of its own for a new address", async () => {
    await setup(world.hands);
    const { aud } = world.install;
    world.files.set(INSTALL, JSON.stringify({ ...world.install, domain: "scores.example.com" }));
    await again();
    expect(vars()).toMatchObject({ AUTH_ORIGIN: "https://scores.example.com", ...guarded(aud!) });
    await again("login");
    expect(world.applications.map(({ destinations }) => destinations[0].uri)).toEqual([URI, "scores.example.com/auth/cloudflare"]);
    expect(vars()).toMatchObject(guarded(world.applications[1]!.aud));
  });

  it("can be left for codes, and taken up again", async () => {
    await setup(world.hands);
    world.answers["1 or 2"] = ["3", "2"];
    await again("login");
    expect(vars()).toMatchObject(CODES);
    expect(world.install).not.toHaveProperty("aud");
    expect(hasCode()).toBe(true);
    expect(end()).toMatch(/Cloudflare's login is off\. You can delete its application/);
    expect(end()).toContain("Everybody who has an account can sign in with a code now");
    expect(world.asked.join()).not.toContain("that sends"); // The first setup asked.
    world.answers["1 or 2"] = ["1"];
    await again("login");
    expect([vars().SIGN_IN, world.applications.length]).toEqual(["cloudflare", 1]);
  });

  it("asks nothing in an update, also of a copy that is not finished", async () => {
    world.files.set(INSTALL, JSON.stringify({ name: "scoreroost", account: ONE, made: {} }));
    expect(await whyOf(setup(world.hands, "update"))).toBe("This copy is not finished yet. Run `bun run setup`.");
    expect(world.asked).toEqual([]);
  });

  it("knows Enter, Backspace, Ctrl C and Ctrl D in a line that does not show", () => {
    expect(press("ab", "c\u007fd")).toEqual({ line: "abd" });
    expect(press("", "\u007fx\by\rz")).toEqual({ line: "y", end: "enter" });
    for (const key of ["\u0003", "\u0004"]) expect(press("secret", `x${key}`)).toEqual({ line: "", end: "stop" });
  });
});

describe("the settings of a copy", () => {
  it("have nothing of our own account", async () => {
    await setup(world.hands);
    const { routes: _routes, ...base } = readJsonc(ours); // Our domain.
    const text = world.files.get(CONFIG)!;
    const [database] = base.d1_databases;
    for (const own of [base.account_id, database.database_id, new URL(APP).hostname].filter(Boolean)) {
      expect(own.length).toBeGreaterThan(8);
      expect(text).not.toContain(own);
    }
    const copy = JSON.parse(text);
    // Any other value that differs from account to account would show here: a UUID, a long id or an address that is not the copy's.
    const known = [copy.account_id, copy.d1_databases[0].database_id];
    expect(text.match(/[0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)!.every((id) => known.includes(id))).toBe(true);
    expect(text.match(/https?:\/\/[^"]+/g)!.every((address) => address.startsWith(HOME))).toBe(true);
    // Everything else is as it came.
    const { name: _, account_id: __, workers_dev: ___, d1_databases, r2_buckets, vars, ...rest } = copy;
    expect(base).toMatchObject(rest);
    expect(Object.keys(copy).sort()).toEqual([...new Set([...Object.keys(base), "account_id"])].sort()); // The public copy names no account.
    expect([d1_databases[0].binding, d1_databases[0].migrations_dir, Object.keys(vars)]).toEqual(["DB", "migrations", ["AUTH_ORIGIN", "MCP_URL", "MAIL_FROM", "PLAYER_MAIL_FROM", "SIGN_IN", "ACCESS_TEAM", "ACCESS_AUD"]]);
    expect(r2_buckets).toEqual(base.r2_buckets.map((bucket: any) => ({ ...bucket, jurisdiction: "eu", bucket_name: `scoreroost-${bucket.binding.toLowerCase()}` })));
  });

  it("are read by the installed Wrangler at every step, also before the copy has a name", async () => {
    world.workers.set("scoreroost", { config: "theirs", secrets: {} });
    world.answers["A name"] = ["", "x".repeat(40)];
    await setup(world.hands);
    world.files.set(INSTALL, JSON.stringify({ ...world.install, domain: "scores.example.com", from: "sign-in@example.com" }));
    await setup(world.hands);
    const texts = [...world.settings];
    expect(texts.some((text) => !JSON.parse(text).name)).toBe(true);
    const said = async (all: string[]) => (await fetch(`${inject("loader")}settings`, { method: "POST", body: JSON.stringify(all) })).json();
    expect(await said(texts)).toEqual(texts.map(() => null));
    // It does look: this one is wrong.
    expect(await said([JSON.stringify({ ...JSON.parse(texts[0]!), r2_buckets: [{ binding: "BACKUPS", bucket_name: "-backups" }] })])).toEqual([expect.stringContaining("-backups")]);
  });

  it("keep another sender for the codes of players through a setup and an update", async () => {
    await setup(world.hands);
    world.files.set(INSTALL, JSON.stringify({ ...world.install, from: "sign-in@example.com", player_from: "code@play.example" }));
    for (const again of [setup, update]) {
      await again(world.hands);
      expect(world.workers.get("scoreroost")!.config.vars).toMatchObject({ MAIL_FROM: "sign-in@example.com", PLAYER_MAIL_FROM: "code@play.example" });
      expect(world.install.player_from).toBe("code@play.example");
    }
    world.files.set(INSTALL, JSON.stringify({ ...world.install, player_from: "nobody" }));
    await expect(setup(world.hands)).rejects.toThrow();
  });

  it("have a database only once it is made", () => {
    expect(merged(ours, { account: ONE, name: "x", made: { "database x-db": "" } }).d1_databases[0]!.database_id).toBeUndefined();
  });

  it("have numbers for the rate limits that no other Worker of the account is likely to use", () => {
    const numbers = readJsonc(ours).ratelimits.map((limit: { namespace_id: string }) => Number(limit.namespace_id));
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(Math.min(...numbers)).toBeGreaterThan(1_000_000);
  });

  it("are what vite builds with", () => {
    const [vite, ignored] = ["../vite.config.ts", "../.gitignore"].map((path) => Object.entries(import.meta.glob<string>(["../vite.config.ts", "../.gitignore"], { query: "?raw", import: "default", eager: true })).find(([file]) => file === path)![1]);
    expect(vite).toContain(`configPath: "${CONFIG}"`);
    for (const file of [INSTALL, SECRETS, CONFIG]) expect(ignored).toContain(`/${file}*\n`);
  });
});

describe("bun run update", () => {
  it("gets the code and the packages, and then does what the setup does", async () => {
    expect(await whyOf(update(world.hands))).toBe("There is no copy to update yet. Run `bun run setup` first.");
    await setup(world.hands);
    const secrets = world.files.get(SECRETS);
    world.ran = [];
    await update(world.hands);
    expect(world.ran).toEqual(["git pull --ff-only", "bun install --frozen-lockfile", `COPY_SITE=${HOME} bun scripts/site.tsx`, `COPY_SITE=${HOME} bunx --no-install vite build`]);
    expect([world.made(), world.files.get(SECRETS)]).toEqual([WHOLE, secrets]);
    expect(world.said.filter((line) => line.startsWith("The code for")).length).toBe(1); // Of the setup. An update makes none.
    world.fails = (args) => (args.includes("vite") ? "x" : undefined);
    world.hands.run = ((run) => async (command, more) => (command.includes("scripts/install.ts") ? setup(world.hands, "update").then(() => true, () => false) : run(command, more)))(world.hands.run);
    expect(await whyOf(update(world.hands))).toBe("The new code is here, and the update did not finish. Do what the lines above say.");
    world.fails = (args) => (args[0] === "git" ? "x" : undefined);
    expect(await whyOf(update(world.hands))).toMatch(/^Git did not get the new code\. .*run `bun run update` again\.$/);
  });
});

describe("the sender of the emails", () => {
  const asks = () => world.asked.filter((question) => question.includes("that sends")).length;
  const from = () => world.workers.get("scoreroost")!.config.vars.MAIL_FROM;
  const forget = () => {
    const { from: _, ...old } = world.install;
    world.files.set(INSTALL, JSON.stringify(old));
    world.asked = [];
    world.said = [];
  };

  it.each(["1", "2"])("is asked once with sign-in %s, and says what email is for and what it needs", async (way) => {
    world.answers["1 or 2"] = [way];
    world.answers["that sends"] = ["alerts@example.com"];
    world.sending["example.com"] = true;
    await setup(world.hands);
    expect([asks(), from()]).toEqual([1, "alerts@example.com"]);
    const said = world.said.join("\n");
    for (const part of ["warnings about spending limits", "set up for Email Sending", "On the Free plan, mail reaches only addresses that you verified", "Without a domain no email is possible", "example.com is set up for Email Sending.", `send yourself the test mail at ${HOME}/ops/settings`]) expect(said, part).toContain(part);
    await setup(world.hands);
    await update(world.hands);
    expect(asks()).toBe(1);
  });

  it("says what Wrangler knows about the domain, and calls the rest not tested", async () => {
    world.answers["that sends"] = ["alerts@example.com"];
    world.sending["example.com"] = false;
    await setup(world.hands);
    expect(world.said.join("\n")).toContain(`example.com is not set up for Email Sending yet, so no email goes out. Open https://dash.cloudflare.com/${ONE}/email-service/sending`);
    world.said = [];
    world.sending = {}; // A domain of another account, or a Wrangler that does not know the command.
    await setup(world.hands);
    expect(world.said.join("\n")).toContain("Email from example.com is not tested");
    expect(world.said.join("\n")).not.toContain("example.com is set up");
  });

  it("takes Enter for none, and asks for no test then", async () => {
    await setup(world.hands);
    expect([world.install.from, from()]).toEqual(["", ""]);
    expect(world.calls.some(({ args }) => args[0] === "email")).toBe(false);
    expect(world.said.join()).not.toContain("test mail");
  });

  it("is asked once by an update of a copy that has no answer yet, and only in a terminal", async () => {
    await setup(world.hands);
    forget();
    world.hands.terminal = false;
    await update(world.hands);
    expect(world.asked).toEqual([]);
    expect(world.install).not.toHaveProperty("from");
    expect(world.said.join()).toContain("This copy has no sender address yet");
    world.hands.terminal = true;
    world.answers["that sends"] = ["alerts@example.com"];
    await update(world.hands);
    await update(world.hands);
    expect([world.asked.length, from()]).toEqual([1, "alerts@example.com"]);
  });

  it("stops no setup that runs without a terminal", async () => {
    world.hands.terminal = false;
    await setup(world.hands);
    expect([asks(), world.made()]).toEqual([0, WHOLE]);
    expect(world.install).not.toHaveProperty("from");
  });
});

describe("a key that was replaced", () => {
  const [NEW, NEWER] = ["n".repeat(43), "m".repeat(43)];
  const KEYS = ["BETTER_AUTH_SECRET", "PLAYER_SECRET_KEY", "PLAYER_HASH_KEY"] as const;
  const write = (name: string, value: string) => world.files.set(SECRETS, world.files.get(SECRETS)!.replace(new RegExp(`^${name}=.*$`, "m"), `${name}="${value}"`));
  const live = () => world.workers.get("scoreroost")!.secrets;
  beforeEach(() => setup(world.hands));

  it("stays when somebody changed it at Cloudflare, in an update, a setup and a change of the sign-in", async () => {
    for (const name of KEYS) live()[name] = NEW; // With Wrangler, or in the dashboard.
    await update(world.hands);
    await setup(world.hands);
    await setup(world.hands, "login");
    expect(live()).toEqual({ ...world.secrets, ...Object.fromEntries(KEYS.map((name) => [name, NEW])) });
    // Another line of the file goes along alone.
    write("OPS_ROOT_EMAIL", "new@example.com");
    await setup(world.hands);
    expect(live()).toEqual({ ...Object.fromEntries(KEYS.map((name) => [name, NEW])), OPS_ROOT_EMAIL: "new@example.com" });
    write("OPS_ROOT_EMAIL", OWNER);
    await update(world.hands);
    expect(live().OPS_ROOT_EMAIL).toBe(OWNER);
  });

  it("goes to the copy from the file, once, and wins over what stands at Cloudflare", async () => {
    for (const name of KEYS) write(name, NEW);
    // A code from the new key opens nothing before the copy has it.
    expect(await whyOf(code(world.hands, OWNER))).toBe("secrets.env has a new BETTER_AUTH_SECRET, and the copy does not have it yet. Run `bun run setup` first.");
    world.fails = (args) => (args[0] === "deploy" ? "no" : undefined);
    await whyOf(setup(world.hands));
    expect([live().BETTER_AUTH_SECRET === NEW, world.files.get(SENDING)]).toEqual([false, ""]);
    world.fails = undefined;
    await setup(world.hands);
    expect(live()).toEqual(world.secrets);
    await code(world.hands, OWNER);
    expect(world.said.at(-1)).toMatch(/^If the page refuses it, BETTER_AUTH_SECRET was changed at Cloudflare/);
    live().BETTER_AUTH_SECRET = NEWER;
    await update(world.hands);
    expect(live().BETTER_AUTH_SECRET).toBe(NEWER);
    expect(world.shown() + world.files.get(INSTALL)).not.toMatch(new RegExp(`${NEW}|${NEWER}`));
  });

  it("does not come back with an old copy of the file", async () => {
    for (const name of KEYS) {
      world = new World();
      await setup(world.hands);
      const old = world.files.get(SECRETS)!;
      write(name, NEW);
      await setup(world.hands);
      world.files.set(SECRETS, old);
      const calls = world.calls.length;
      for (const run of [() => setup(world.hands), () => update(world.hands), () => code(world.hands, OWNER)]) expect(await whyOf(run()), name).toMatch(new RegExp(`^secrets\\.env has an old ${name}, which was replaced\\.`));
      expect([live()[name], world.calls.slice(calls).filter(({ args }) => args[0] === "deploy" || args[1] === "execute")]).toEqual([NEW, []]);
    }
  });

  it("is the last line of its name, and goes along whole to a Worker that has none", async () => {
    world.files.set(SECRETS, `${world.files.get(SECRETS)}BETTER_AUTH_SECRET=${NEW} \n`);
    await setup(world.hands);
    expect(live().BETTER_AUTH_SECRET).toBe(NEW);
    const before = { ...live() };
    world.workers.clear(); // Deleted in the dashboard.
    await setup(world.hands);
    expect(live()).toEqual(before);
  });

  it("comes from the file and not from a shell or a .env file", async () => {
    world = new World();
    world.shell = Object.fromEntries(KEYS.map((name) => [name, NEW]));
    await setup(world.hands);
    expect(live()).toEqual(world.secrets);
  });
});

describe("bun run code", () => {
  /** A copy whose database is the one of this test, with the keys that this Worker has. */
  async function copyHere() {
    await setup(world.hands);
    world.files.set(SECRETS, `PLAYER_HASH_KEY="${env.PLAYER_HASH_KEY}"\nPLAYER_SECRET_KEY="${env.PLAYER_SECRET_KEY}"\nBETTER_AUTH_SECRET="${env.BETTER_AUTH_SECRET}"\nOPS_ROOT_EMAIL="${env.OPS_ROOT_EMAIL}"\n`);
    await setup(world.hands);
    return async (email: string) => {
      world.said = [];
      await code(world.hands, email);
      await env.DB.batch(world.rows.at(-1)!.split(";").filter((sql) => sql.trim()).map((sql) => env.DB.prepare(sql)));
      return /: (\w{8})$/m.exec(world.said[0]!)![1]!;
    };
  }
  const check = async (who: Person, code: string) => {
    const res = await who.post("/auth/code/check", { email: who.email, code });
    return [res.status, (await res.json<{ error?: string }>()).error];
  };
  const people = () => env.DB.prepare('SELECT count(*) AS n FROM "user"').first<number>("n");

  it("signs the owner in through the real route, once, on a copy that sends no email", async () => {
    const codeFor = await copyHere();
    Object.assign(env, { MAIL_FROM: "" });
    await env.DB.prepare("DELETE FROM ops_setting").run(); // As a new copy is.
    const owner = new Person(env.OPS_ROOT_EMAIL);
    const old = await codeFor("Owner@ScoreRoost.test");
    const right = await codeFor(owner.email);
    // It is the row that Better Auth writes: the same names, the same form, for the same time.
    const row = await env.DB.prepare("SELECT * FROM verification WHERE value GLOB '*:0'").first<Record<string, string>>();
    expect(Date.parse(row!.expiresAt!) - Date.parse(row!.createdAt!)).toBe(600_000);
    expect(row!.expiresAt).toMatch(/^\d{4}-.*Z$/);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM verification WHERE value GLOB '*:0'").first("n")).toBe(1);

    expect(await check(owner, old)).toEqual([400, "wrong_code"]);
    expect(await check(owner, right)).toEqual([200, undefined]);
    expect(await (await owner.open("/api/me")).json()).toMatchObject({ email: owner.email, ops: true });
    expect(await check(new Person(owner.email), right)).toEqual([400, "wrong_code"]);
    // An old one is over.
    const late = await codeFor(owner.email);
    vi.useFakeTimers({ now: Date.now() + 601_000, toFake: ["Date"] });
    const answer = await check(new Person(owner.email), late);
    vi.useRealTimers();
    expect(answer).toEqual([400, "wrong_code"]);
  });

  it("opens nothing for an address without a right to join, and tells a stranger nothing", async () => {
    const codeFor = await copyHere();
    Object.assign(env, { MAIL_FROM: "" });
    await env.DB.prepare("DELETE FROM ops_setting").run();
    const before = await people();
    const eve = new Person("eve@else.test");
    expect(await check(eve, await codeFor(eve.email))).toEqual([403, "sign_up_closed"]);
    expect([await people(), (await eve.open("/api/me")).status]).toEqual([before, 401]);
    // A guess gets one answer, whoever the address belongs to. Nobody can ask for a code by email.
    for (const email of [env.OPS_ROOT_EMAIL, "nobody@else.test"]) {
      expect(await check(new Person(email), "AAAAAAAA")).toEqual([400, "wrong_code"]);
      expect((await eve.post("/auth/code", { email, puzzle: "x", guesses: [0, 1, 2, 3, 4, 5, 6, 7] })).status).toBe(404);
    }
    expect(await (await worker(`${SITE}/api/door`)).json()).toEqual({ ready: false, open: false, again: null, invites: true, signed_in: false });
  });

  it("needs a copy, its keys and one address", async () => {
    expect(await whyOf(code(world.hands, OWNER))).toBe("There is no copy to sign in to yet. Run `bun run setup` first.");
    await setup(world.hands);
    for (const wrong of [undefined, "", "me", "x' OR 1=1 --@a.example"]) expect(await whyOf(code(world.hands, wrong))).toBe("Name one email address, such as `bun run code you@example.com`.");
    world.files.delete(SECRETS);
    expect(await whyOf(code(world.hands, OWNER))).toMatch(/^secrets\.env is gone\./);
  });
});

it("keeps its files for their owner, follows no redirect, and hands Wrangler no key from the shell", async () => {
  // In Node beside the tests, because workerd has no real files: test/node.ts.
  const { modes, answers, twice, seen, line } = (await (await fetch(`${inject("loader")}hands`, { method: "POST" })).json()) as any;
  expect(modes).toEqual({ [SECRETS]: "600", [INSTALL]: "600", [CONFIG]: "600" });
  expect(answers).toEqual([[302, "/login"], null]);
  expect(twice).toEqual(["EEXIST", "first"]);
  expect(seen).toEqual({ ok: true, targets: ["https://x.y.workers.dev"], account: ONE, args: ["pretend", "two words", "$HOME;`id`"], key: "none", later: "none" });
  // A token in a real terminal: Backspace works, and nothing of it shows.
  expect(line.got).toBe("made-up-token");
  expect(line.screen).toContain("Paste:");
  expect(line.screen).not.toMatch(/made|token/);
});

it("writes the list of throwaway domains anew under its own words, which have backticks", () => {
  const file = Object.values(import.meta.glob<string>("../worker/throwaway-list.ts", { query: "?raw", import: "default", eager: true }))[0]!;
  const text = withDomains(file, ["a.example", "b.example"]);
  expect(text).toBe(`${file.slice(0, file.indexOf("export const THROWAWAY"))}export const THROWAWAY = \`\na.example\nb.example\n\`;\n`);
  expect(text).toContain("*/");
});

describe("the docs of a copy", () => {
  it("have its address and no home page", async () => {
    vi.stubEnv("COPY_SITE", "https://night.example.com");
    vi.resetModules();
    const { build } = await import("../scripts/site");
    const files = build();
    vi.unstubAllEnvs();
    vi.resetModules();
    const all = Object.values(files).join("\n");
    expect(all).not.toContain(new URL(APP).hostname);
    expect(files["docs/mcp.html"]).toContain("https://night.example.com/mcp");
    expect(files["openapi.json"]).toContain('"url": "https://night.example.com"');
    expect(files["sitemap.xml"]).not.toContain("<loc>https://night.example.com/</loc>");
    expect([files["index.html"], !!files["docs.html"]]).toEqual([undefined, true]);
  });

  it("come from the build only: what the Worker says takes the address from its settings", () => {
    const code = import.meta.glob<string>("../worker/**/*.ts", { query: "?raw", import: "default", eager: true });
    const own = new URL(APP).hostname;
    for (const [file, text] of Object.entries(code)) if (!file.endsWith("/reference.ts")) expect([file, text.includes(own), /from "\.+\/reference"/.test(text)]).toEqual([file, false, false]);
  });

  it("name the commands, the files and the things of the script", async () => {
    await setup(world.hands);
    const page = renderToStaticMarkup(ownCopy.body);
    const scripts = Object.values(import.meta.glob<string>("../package.json", { query: "?raw", import: "default", eager: true }))[0]!;
    for (const name of ["setup", "update", "code"]) {
      expect(page).toContain(`bun run ${name}`);
      expect(JSON.parse(scripts).scripts[name]).toBe(`bun scripts/install.ts ${name}`);
    }
    expect(page).toContain("bun run setup login");
    // To take a person out needs more than the policy: their agents and an old sign-in go on without it.
    for (const word of ["press Freeze", "Sign out everywhere", "up to 7 days", "one-time PIN and nothing else uses it", "Cloudflare keeps its own record"]) expect(page).toContain(word);
    for (const word of [INSTALL, SECRETS, CONFIG, ...world.made().workers, ...world.made().databases, ...world.made().buckets]) expect(page).toContain(word);
  });
});
