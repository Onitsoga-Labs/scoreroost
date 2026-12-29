/**
 * Puts a copy of ScoreRoost into the Cloudflare account of the person who runs it, and keeps it up to date. The page about it is site/own-copy.tsx.
 *
 *   bun run setup            makes the copy, or goes on where it stopped
 *   bun run setup login      asks again how people sign in, and sets that up
 *   bun run update           gets the new code and deploys it. It asks nothing
 *   bun run code <address>   a code to sign in, for a copy that cannot send email, and for the day on which Cloudflare's login fails
 *
 * Three files of its own, which git leaves alone and only their owner can read:
 *   install.json            what it knows about this copy, and what it made. No secret
 *   secrets.env             the keys and the address of the owner. Made once, and never replaced by itself. To change one, change its line and run the setup
 *   wrangler.install.json   wrangler.app.jsonc with install.json on top. Written again before each command
 *
 * It never uses a Worker, a database, a bucket or an application of Cloudflare Access that it did not make. Its name goes into install.json right before it is made, so that a run that was cut off knows it again.
 */
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { lettersOf } from "../worker/letters";
import { THROWAWAY } from "../worker/throwaway-list";
import { readJsonc } from "./scan-build";

export const INSTALL = "install.json";
export const SECRETS = "secrets.env";
export const CONFIG = "wrangler.install.json"; // vite.config.ts knows the name too.
/** The settings of the Worker, without what belongs to one account. */
export const BASE = "wrangler.app.jsonc";
/** What goes along with one deploy, and empty after it. As JSON, because Wrangler lets the shell and a .env file replace the values of any other form. */
export const SENDING = ".wrangler/secrets.json";
/** Where the Cloudflare plugin of Vite says which settings belong to the build. */
export const BUILT = ".wrangler/deploy/config.json";

/** What Wrangler did. `targets`: where the Worker can be reached after a deploy. */
export type Ran = { ok: boolean; out: string; err: string; targets: string[] };
/** Everything that this script does outside itself. A test has hands of its own, so no test reaches Cloudflare. */
export type Hands = {
  /** The one way to Wrangler. `show`: Wrangler talks to the person itself, and can ask them. */
  wrangler(args: string[], how: { account?: string; show?: boolean }): Promise<Ran>;
  /** Any other program, on the screen. Says whether it went well. */
  run(command: string[], env?: Record<string, string>): Promise<boolean>;
  read(file: string): string | undefined;
  /** For the eyes of its owner only. `once`: never over a file that is there. */
  write(file: string, text: string, once?: boolean): void;
  ask(question: string): string | null;
  /** The same for a token: nothing of it shows. Null too when the person presses Ctrl C. */
  hidden(question: string): string | null;
  say(line: string): void;
  /** One request that follows no redirect, because a login page answers 200. Null when no answer came. */
  fetch(address: string, init?: RequestInit): Promise<Response | null>;
  /** The number of one of Cloudflare's servers, by a name that has always been there. Null when this network does not say it. */
  edge(): Promise<string | null>;
  wait(ms: number): Promise<void>;
  terminal: boolean;
};

/** An end that the person can do something about. Its message is one line and says what. */
export class Stop extends Error {}
export const stop = (line: string): never => {
  throw new Stop(line);
};

/* ---- What a person types. Each value is checked before it reaches a file or a command, also when it comes back from install.json. ---- */

const typed = z.string().trim().toLowerCase();
export const address = typed.pipe(z.email().max(254));
/** The buckets and the database get longer names from it. */
export const copyName = typed.pipe(z.string().regex(/^[a-z]([a-z0-9-]{0,38}[a-z0-9])?$/));
export const domainName = typed.pipe(z.string().max(253).regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/).refine((name) => !name.endsWith(".workers.dev")));

/** Everybody has an address there, and each stranger would take one of the 50 places. This list is never whole, so the setup also asks about each domain: askPeople. */
const ANYBODY = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "aol.com", "gmx.de", "gmx.net", "web.de", "proton.me", "protonmail.com"];
const guest = z.union([address, z.string().startsWith("@").refine((text) => domainName.safeParse(text.slice(1)).success && !ANYBODY.includes(text.slice(1)) && !THROWAWAY.includes(`\n${text.slice(1)}\n`))]);
/** What somebody types for the people who may come in: addresses, and @example.com for a whole domain. */
export const guests = z.string().transform((text) => [...new Set(text.toLowerCase().split(/[\s,;]+/).filter(Boolean))]).pipe(z.array(guest));

const team = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/);
const audience = z.string().regex(/^[0-9a-f]{64}$/);

const known = z.object({
  account: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  domain: domainName.or(z.literal("")).optional(), // Empty: there is none.
  from: address.or(z.literal("")).optional(), // The first sender of the emails, for the codes to sign in. The desk can save another. Empty: this copy sends none until then.
  name: copyName.optional(),
  address: z.url({ protocol: /^https$/ }).optional(), // On workers.dev, once a deploy has said it.
  unready: z.literal(true).optional(), // The deploy that knows this address is still to come. Until then nobody can sign in.
  sign_in: z.enum(["codes", "cloudflare"]).optional(), // What the person chose.
  /** Of the application that guards /auth/cloudflare, read from Cloudflare's own redirect. Missing until it was there once: so long people sign in with a code. */
  team: team.optional(),
  aud: audience.optional(),
  people: z.array(guest).optional(), // Who comes in besides the owner. Only until the application is made: from then on its policy is the list.
  modules: z.boolean().optional(), // Whether the module of a developer can judge matches here. The person writes it, because it needs Workers Paid.
  /** What it made, or was about to make when the text is empty. The database has its id here. */
  made: z.record(z.string(), z.string()).default({}),
  /** A mark of each value of secrets.env that a deploy took along, the newest last. A key has 32 characters or more, so nobody finds it from its mark. */
  sent: z.record(z.string(), z.array(z.string().regex(/^[0-9a-f]{16}$/))).optional(),
});
export type Install = z.infer<typeof known>;

const siteOf = (install: Install) => (install.domain ? `https://${install.domain}` : install.address);
/** The first deploy to workers.dev happens before anybody knows the address. Nobody can own this one. */
export const NOT_KNOWN = "https://not-known-yet.invalid";

/** What runs the module of a developer that judges matches. Without Workers Paid Cloudflare refuses a deploy with it, so it is only there when the person says so. */
export const MODULES = { worker_loaders: [{ binding: "LOADER" }] };

/** The settings of the copy: ours, with everything that belongs to one account from install.json. Before it has a name they name no Worker, database or bucket, because Wrangler refuses the whole file for one wrong name. */
export function merged(jsonc: string, install: Install) {
  const { routes: _, ...ours } = readJsonc(jsonc); // The domain in our settings is ours.
  const { name, domain, aud } = install;
  const guarded = install.sign_in === "cloudflare" && !!aud;
  const site = siteOf(install) ?? NOT_KNOWN;
  return {
    ...ours,
    name,
    account_id: install.account,
    workers_dev: !domain,
    ...(install.modules && MODULES),
    ...(domain && { routes: [{ pattern: domain, custom_domain: true }] }),
    d1_databases: name ? [{ ...ours.d1_databases[0], database_name: `${name}-db`, database_id: install.made[`database ${name}-db`] || undefined }] : [],
    r2_buckets: name ? ours.r2_buckets.map((bucket: { binding: string }) => ({ ...bucket, bucket_name: `${name}-${bucket.binding.toLowerCase()}` })) : [],
    vars: { AUTH_ORIGIN: site, MCP_URL: `${site}/mcp`, MAIL_FROM: install.from ?? "", SIGN_IN: guarded ? "cloudflare" : "codes", ACCESS_TEAM: (guarded && install.team) || "", ACCESS_AUD: guarded ? aud : "" },
  };
}

/* ---- A code without email ---- */

const CODE_MINUTES = 10;
/** The row that Better Auth writes for a code (worker/better-auth.ts): keyed hashes of the address and of the code, and no try so far. The newest code takes the place of the one before. */
export function codeRow(secret: string, email: string, code: string, now = Date.now()) {
  const sealed = (text: string) => createHmac("sha256", secret).update(text).digest("base64url");
  const [name, at] = [sealed(`sign-in-otp-${email}`), new Date(now).toISOString()];
  // Nothing in it comes from the person as it is: hashes, an id and two dates.
  return `DELETE FROM verification WHERE identifier = '${name}'; INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('${randomUUID()}', '${name}', '${sealed(code)}:0', '${new Date(now + CODE_MINUTES * 60_000).toISOString()}', '${at}', '${at}');`;
}

/* ---- Cloudflare's login ---- */

export const GUARDED = "/auth/cloudflare";
/** One of each kind that games, frames and agents call. None of them ever redirects by itself. */
export const OPEN = ["/health", "/v1", "/embed/theme.css", "/mcp", "/.well-known/oauth-protected-resource"];
export const APPLICATIONS = "Zero Trust > Access controls > Applications";
export const API = "https://api.cloudflare.com/client/v4";
const PIN = "onetimepin";

/** The team and the audience in the redirect that Access sends for a guarded address of `host`. Null for any other answer. */
export function guardOf(location: string | null, host: string) {
  if (!location || !URL.canParse(location)) return null;
  const to = new URL(location);
  const read = z.object({ team, aud: audience }).safeParse({ team: to.host, aud: to.searchParams.get("kid") });
  return to.protocol === "https:" && to.pathname === `/cdn-cgi/access/login/${host}` && read.success ? read.data : null;
}

/** What the keys do to a line that does not show. `end`: Enter, or Ctrl C and Ctrl D. */
export function press(line: string, keys: string): { line: string; end?: "enter" | "stop" } {
  for (const key of keys) {
    if (key === "\r" || key === "\n") return { line, end: "enter" };
    if (key === "\u0003" || key === "\u0004") return { line: "", end: "stop" };
    line = key === "\u007f" || key === "\b" ? line.slice(0, -1) : line + key;
  }
  return { line };
}

/** As Cloudflare's own list calls them. */
const RIGHTS = "Access: Apps and Policies, and Access: Organizations, Identity Providers, and Groups, each with Edit";

/** Cloudflare's API said no, so nothing was made. */
class Refused extends Stop {}

export const reply = z.object({
  success: z.boolean(),
  result: z.unknown(),
  errors: z.array(z.object({ code: z.number().optional(), message: z.string() })).nullish(),
  result_info: z.object({ total_pages: z.number().optional() }).nullish(),
});
const loginMethod = z.object({ id: z.string().min(1).max(100), type: z.string() });
const application = z.object({
  id: z.string().min(1).max(100),
  name: z.string().nullish(),
  aud: audience.nullish(),
  domain: z.string().nullish(),
  self_hosted_domains: z.array(z.string()).nullish(),
  destinations: z.array(z.object({ uri: z.string().nullish() })).nullish(),
  allowed_idps: z.array(z.string()).nullish(),
});
export const plain = (text: string) => text.replace(/\p{C}/gu, "");

/* ---- What scripts/button.ts does too. `again`: how the person starts it once more. ---- */

/** Builds the copy for one address, with the settings that stand in CONFIG. Returns the file with the settings of the build. */
export async function buildFor(hands: Hands, site: string, { name, account }: { name: string; account?: string }, again: string) {
  for (const command of [["bun", "scripts/site.tsx"], ["bunx", "--no-install", "vite", "build"]])
    if (!(await hands.run(command, { COPY_SITE: site }))) stop(`The build stopped, and nothing was deployed. Read the lines above, then ${again}.`);
  const { configPath } = JSON.parse(hands.read(BUILT) ?? stop(`The build left no settings. Run \`bun install\`, then ${again}.`)) as { configPath: string };
  const config = join(BUILT, "..", configPath);
  const built = JSON.parse(hands.read(config) ?? "{}") as { name?: string; account_id?: string };
  if (built.name !== name || built.account_id !== account) stop(`The build has the settings of another copy, so nothing was deployed. To try once more, ${again}.`);
  return config;
}

/** Reaches an address that may be a second old. Nobody asks DNS for it: a server that hears the question too early remembers "not found" for half an hour, Cloudflare's own too. Every server of Cloudflare knows each address on its network, so the request goes to one of those. */
export async function near(hands: Hands, address: string) {
  const { host, pathname } = new URL(address);
  const ip = await hands.edge();
  return ip ? hands.fetch(`https://${ip}${pathname}`, { headers: { Host: host }, tls: { serverName: host } } as RequestInit) : hands.fetch(address);
}

/** What games and agents call: the answers, and the first address with a login in front of it. */
async function look(hands: Hands, site: string) {
  const answers = await Promise.all(OPEN.map((path) => near(hands, site + path)));
  let shut: string | undefined;
  for (const [i, res] of answers.entries()) if (res && ((res.status >= 300 && res.status < 400) || (res.status === 403 && /\b1050\b/.test(await res.text())))) shut ??= OPEN[i];
  return { answers, shut };
}
/** Waits, 2 minutes if nobody says otherwise, until the copy answers that it is well, or a login stands in front of it. A new address needs a moment. */
export async function answering(hands: Hands, site: string, tries = 40) {
  for (; ; await hands.wait(3000)) {
    const { answers, shut } = await look(hands, site);
    const runs = !shut && answers.every(Boolean) && z.object({ ok: z.literal(true) }).safeParse(await answers[0]!.json().catch(() => null)).success;
    if (shut || runs || !--tries) return { shut, runs };
  }
}
export function shutOut(hands: Hands, name: string, site: string, shut: string, again: string): never {
  const { host } = new URL(site);
  hands.say(`Cloudflare lets nobody through to ${site}${shut} without a login. One of these does that:`);
  hands.say(`  An application for all of ${host}, or for a wildcard that covers it. Look under ${APPLICATIONS}. The one of this copy has the path ${GUARDED.slice(1)}.`);
  hands.say(`  "Protect all Workers". Open Workers & Pages > ${name} > Access, and make this Worker public.`);
  hands.say(`  "Block traffic to all domains in this account". Exempt ${host} in the Access settings of Zero Trust.`);
  return stop(`Games and agents cannot reach this copy. Change what is named above, then ${again}.`);
}

/* ---- The steps ---- */

const AGAIN = "run `bun run setup` again";
const SECRET_NAMES = ["PLAYER_HASH_KEY", "PLAYER_SECRET_KEY", "BETTER_AUTH_SECRET", "OPS_ROOT_EMAIL"] as const;
type Secrets = Record<(typeof SECRET_NAMES)[number], string>;
const markOf = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16);
export const newSecret = () => randomBytes(32).toString("base64url");

/** `login`: ask again how people sign in. `update`: ask nothing at all. */
type How = "login" | "update";

/** One copy, in one folder. */
class Copy {
  /** The address of the login at Cloudflare, and the name of the account. */
  login?: string;
  accountName = "";
  /** The settings that the last deploy had. */
  live = "";
  /** What the person reads at the very end. */
  last = new Set<string>();
  constructor(
    readonly hands: Hands,
    readonly install: Install,
    readonly how?: How,
  ) {}
  static open(hands: Hands, how?: How) {
    const text = hands.read(INSTALL);
    let found: unknown;
    try {
      found = JSON.parse(text ?? "{}");
    } catch {
      return stop(`${INSTALL} is no longer JSON. Repair it or put your copy of it back, then run the command again.`);
    }
    const read = known.safeParse(found);
    if (!read.success) return stop(`${INSTALL} has a wrong value for "${read.error.issues[0]!.path.join(".")}". Correct it, then run the command again.`);
    return new Copy(hands, read.data, how);
  }
  save = (more: Partial<Install> = {}) => this.hands.write(INSTALL, `${JSON.stringify(Object.assign(this.install, more), null, 2)}\n`);

  /** Null when there is no such file yet. */
  secrets(): Secrets | null {
    const text = this.hands.read(SECRETS);
    if (text === undefined) return null;
    // The last line of a name counts, as in every file of this kind.
    const valueOf = (name: string) => [...text.matchAll(new RegExp(`^${name}="?([^"\\r\\n]*)"?\\r?$`, "gm"))].at(-1)?.[1]!.trim() ?? "";
    const found = Object.fromEntries(SECRET_NAMES.map((name) => [name, valueOf(name)])) as Secrets;
    const wrong = SECRET_NAMES.find((name) => (name === "OPS_ROOT_EMAIL" ? !address.safeParse(found[name]).success : !/^[\w-]{32,}$/.test(found[name])));
    return wrong ? stop(`${SECRETS} has no usable ${wrong}. Put your copy of the file back, then run the command again. It is never replaced by itself.`) : found;
  }

  /**
   * What stands in secrets.env and never went to the Worker. Only that goes along with a deploy: a value that somebody changed in Cloudflare after a leak stays, and the file does not bring the old one back.
   * An old copy of the file would do the same, so a key that was replaced stops everything. The address of the owner may go back.
   */
  unsent() {
    const { sent = {} } = this.install;
    return Object.entries(this.secrets()!).filter(([name, value]) => {
      const [marks, mark] = [sent[name] ?? [], markOf(value)];
      if (name !== "OPS_ROOT_EMAIL" && marks.slice(0, -1).includes(mark)) stop(`${SECRETS} has an old ${name}, which was replaced. Put your newest copy of the file back, or write a new ${name} into it. Then run the command again.`);
      return marks.at(-1) !== mark;
    });
  }

  /** What Wrangler said, for one line of ours: without colours, and without a secret should one ever stand in it. */
  words({ out, err }: Ran) {
    const all = `${err}\n${out}`.replace(/\u001b\[[\d;]*m/g, "");
    let said = all.slice(Math.max(0, all.indexOf("[ERROR]"))).replace("[ERROR]", "").split("🪵")[0]!.replace(/\s+/g, " ").trim().slice(0, 300);
    for (const [name, value] of Object.entries(this.secrets() ?? {})) said = said.replaceAll(value, `(${name})`);
    return said || "nothing";
  }
  failed = (what: string, ran: Ran, then = "Then run `bun run setup` again. It goes on from here.") => stop(`${what} Wrangler said: ${this.words(ran)} ${then}`);

  settings = () => `${JSON.stringify(merged(this.hands.read(BASE) ?? stop(`${BASE} is gone. Get the code again, then run \`bun run setup\`.`), this.install), null, 2)}\n`;

  /** Wrangler with the settings of this copy. The account goes along, so that no command can land in another one. */
  wrangler(args: string[], show = false, config = CONFIG) {
    this.hands.write(CONFIG, this.settings());
    return this.hands.wrangler([...args, "-c", config], { account: this.install.account, show });
  }

  ask<T>(question: string, schema: z.ZodType<T>, wrong: string): T {
    if (this.how === "update") stop("This copy is not finished yet. Run `bun run setup`.");
    for (;;) {
      const answer = this.hands.ask(question) ?? stop("This needs your answer. Run it in a terminal.");
      const read = schema.safeParse(answer);
      if (read.success) return read.data;
      this.hands.say(wrong);
    }
  }

  yes(question: string, enter: boolean) {
    const answer = this.ask(`${question} y or n, press Enter for ${enter ? "yes" : "no"}:`, typed.pipe(z.enum(["", "y", "yes", "n", "no"])), "Type y or n.");
    return answer ? answer.startsWith("y") : enter;
  }

  async pickAccount() {
    const ran = await this.hands.wrangler(["whoami", "--json"], {});
    if (!ran.ok) return /"loggedIn":\s*false/.test(ran.out) ? stop("You are not signed in to Cloudflare. Run `bunx wrangler login`, then `bun run setup`.") : this.failed("Cloudflare did not say who you are.", ran);
    const { accounts, email } = z.object({ email: z.string().nullish(), accounts: z.array(z.object({ id: z.string(), name: z.string() })) }).parse(JSON.parse(ran.out));
    this.login = address.safeParse(email).data;
    const { account } = this.install;
    const ours = accounts.find(({ id }) => id === account);
    this.accountName = plain(ours?.name ?? "");
    if (account) return ours ? undefined : stop("This copy is in a Cloudflare account that your sign-in does not reach. Run `bunx wrangler login` with the right one, then `bun run setup`.");
    if (!accounts.length) return stop("Your sign-in reaches no Cloudflare account. Run `bunx wrangler login` again, then `bun run setup`.");
    let at = 1;
    if (accounts.length > 1) {
      this.hands.say("Your Cloudflare accounts:");
      accounts.forEach(({ id, name }, i) => this.hands.say(`  ${i + 1}  ${plain(name)}  ${id}`));
      at = this.ask(`Which one gets the copy? 1 to ${accounts.length}:`, z.string().trim().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(accounts.length)), "Type the number in front of the account.");
    }
    this.save({ account: accounts[at - 1]!.id });
    this.accountName = plain(accounts[at - 1]!.name);
  }

  /** Who sends the mails, once for each copy. Without a terminal nobody can answer, and a copy works without email, so then it goes on and the next setup asks. An update asks nothing. */
  async askSender() {
    const asked = this.install.from === undefined;
    if (asked && (!this.hands.terminal || this.how === "update")) return this.hands.say("This setup has no sender address. If the owner of the copy did not set one on their page, under Settings, this copy sends no email.");
    if (asked) {
      this.hands.say(`Email is for warnings about spending limits and errors, for people you add${this.install.sign_in === "codes" ? ", and for sign-in codes" : ""}. It needs a domain in this Cloudflare account that is set up for Email Sending.`);
      this.hands.say("On the Free plan, mail reaches only addresses that you verified at Cloudflare. Without a domain no email is possible: then look at the owner's page from time to time.");
      this.save({ from: this.ask("The address that sends the emails, such as hello@example.com. Press Enter to send no email:", typed.pipe(address.or(z.literal(""))), "Type a whole email address, or nothing.") });
    }
    const { from } = this.install;
    if (!from || this.how === "update") return;
    // Wrangler knows whether the domain is set up. What it does not say is "not tested", and never stops the setup.
    const domain = from.split("@")[1]!;
    const ran = await this.wrangler(["email", "sending", "settings", domain]);
    const enabled = ran.ok && /Enabled:\s*(true|false)/.exec(ran.out)?.[1];
    this.hands.say(
      enabled === "true"
        ? `${domain} is set up for Email Sending.`
        : enabled === "false"
          ? `${domain} is not set up for Email Sending yet, so no email from ${from} goes out. Open https://dash.cloudflare.com/${this.install.account}/email-service/sending and choose Onboard Domain.`
          : `Email from ${domain} is not tested: Wrangler did not say whether the domain is set up for Email Sending.`,
    );
  }

  /** Only a new copy is asked, and whoever wants to change it. */
  askWay() {
    const { sign_in, aud } = this.install;
    if (sign_in && this.how !== "login") return;
    this.hands.say("How do people sign in to your copy? Players never do.");
    this.hands.say("  1  With Cloudflare's login. It needs Zero Trust in your account: a team name, a plan and a payment method, also for the free plan. That is free for 50 people. You set up no email.");
    this.hands.say("  2  With a code from ScoreRoost. Codes by email need a domain with Email Sending and the paid Workers plan. Without them you make each code with `bun run code <address>`.");
    const way = this.ask("1 or 2? Press Enter for 1:", typed.pipe(z.enum(["", "1", "2"])), "Type 1 or 2.");
    if (way !== "2") return this.save({ sign_in: "cloudflare", people: undefined }); // Asked again, because the first answer can hold a mistake.
    this.save({ sign_in: "codes", team: undefined, aud: undefined, people: undefined });
    if (!aud) return;
    this.last.add(`Cloudflare's login is off. You can delete its application in the dashboard, under ${APPLICATIONS}.`);
    this.last.add("Everybody who has an account can sign in with a code now, also somebody whom you took out of a studio or at Cloudflare. The owner's page can stop a person.");
  }
  askPeople = () => {
    if (this.install.people) return;
    // A copy that is already there has people. A list that is made anew leaves them out, unless they are named again.
    if (Object.keys(this.install.made).length) this.hands.say("Name everybody else who signs in to this copy, also people who have an account. Whoever is not on this list cannot sign in with Cloudflare.");
    const people = this.ask("Who else may sign in? Type addresses, or @example.com for everybody at a domain, with spaces between them. Press Enter for nobody:", guests, "Type whole email addresses, or domains of your own with an @ in front. A mail service such as @gmail.com would let in everybody.");
    const sure = (one: string) => {
      if (!one.startsWith("@") || this.yes(`Everybody with an address at ${one.slice(1)} can then sign in. Is that domain yours?`, false)) return true;
      this.hands.say(`${one} is left out.`);
    };
    this.save({ people: people.filter(sure) });
  };

  /** Before anything is made. A deploy hides that R2 is off: Wrangler goes on without a word. */
  async askR2() {
    const ran = await this.wrangler(["r2", "bucket", "list", "-J", "eu"]);
    if (!ran.ok) this.failed(`R2, the file storage of Cloudflare, does not answer. Turn it on at https://dash.cloudflare.com/${this.install.account}/r2/overview.`, ran, "Then run `bun run setup` again.");
  }

  /** Whether the account has a thing of this name, whoever made it. */
  has = {
    worker: async (name: string) => {
      const ran = await this.wrangler(["deployments", "list", "--name", name, "--json"]);
      return ran.ok || (/\[code: 10007\]/.test(ran.err + ran.out) ? false : this.failed(`Cloudflare did not say whether there is a Worker ${name}.`, ran));
    },
    database: async (name: string) => !!(await this.databaseId(name)),
    bucket: async (name: string) => {
      const ran = await this.wrangler(["r2", "bucket", "info", name, "-J", "eu", "--json"]);
      return ran.ok || (/\[code: 10006\]/.test(ran.err + ran.out) ? false : this.failed(`Cloudflare did not say whether there is a bucket ${name}.`, ran));
    },
  };
  async databaseId(name: string) {
    const ran = await this.wrangler(["d1", "list", "--json"]);
    if (!ran.ok) return this.failed("Cloudflare did not list your databases.", ran);
    return z.array(z.object({ name: z.string(), uuid: z.uuid() })).parse(JSON.parse(ran.out)).find((one) => one.name === name)?.uuid;
  }
  things = (name: string): [kind: keyof Copy["has"], name: string][] => [["worker", name], ["database", `${name}-db`], ["bucket", `${name}-backups`], ["bucket", `${name}-files`]];

  async pickName() {
    while (!this.install.name) {
      const name = this.ask("A name for the copy. Press Enter for scoreroost:", z.string().transform((text) => text.trim() || "scoreroost").pipe(copyName), "Use small letters, digits and hyphens, 40 at most. Start with a letter.");
      let taken: string | undefined;
      for (const [kind, thing] of this.things(name)) if (!taken && !(`${kind} ${thing}` in this.install.made) && (await this.has[kind](thing))) taken = `${kind} ${thing}`;
      if (taken) this.hands.say(`Your account already has a ${taken}, and this copy did not make it. Take another name.`);
      else this.save({ name });
    }
  }

  pickSecrets() {
    if (this.secrets()) return void this.unsent(); // It stops at an old file before anything is touched.
    // New keys for a copy that already runs would end every sign-in, and its deleted lists would no longer know a player.
    if (Object.keys(this.install.made).length) stop(`${SECRETS} is gone, and this copy was made with it. Put your copy of the file back, then run \`bun run setup\` again.`);
    const { login } = this;
    const owner = this.ask(`Your email address. It becomes the owner of the copy${login ? `. Press Enter for ${login}, the address of your Cloudflare login` : ""}:`, z.string().transform((text) => text.trim() || login || "").pipe(address), "Type a whole email address.");
    if (this.install.sign_in === "cloudflare" && owner !== login) this.hands.say(`Your Cloudflare login has another address. So Cloudflare must mail a code to ${owner} when you sign in. That needs its one-time PIN, and the setup comes to it later.`);
    this.hands.write(SECRETS, `PLAYER_HASH_KEY="${newSecret()}"\nPLAYER_SECRET_KEY="${newSecret()}"\nBETTER_AUTH_SECRET="${newSecret()}"\nOPS_ROOT_EMAIL="${owner}"\n`, true);
    this.hands.say(`Made ${SECRETS}. Keep a copy of it and of ${INSTALL} in a safe place: without them nobody can update this copy.`);
  }

  /** Whether a thing is ours to use. When it is new, its name is written down before it is made. */
  async begin(kind: keyof Copy["has"], name: string) {
    const key = `${kind} ${name}`;
    const [there, ours] = [await this.has[kind](name), key in this.install.made];
    if (there && !ours) stop(`Your account has a ${key} that this copy did not make, so it stays as it is. Take the line "name" out of ${INSTALL} and run \`bun run setup\` again to choose another name.`);
    if (!ours) this.save({ made: { ...this.install.made, [key]: "" } });
    return there;
  }
  async make(kind: "database" | "bucket", name: string) {
    const key = `${kind} ${name}`;
    if (this.install.made[key]) return;
    if (!(await this.begin(kind, name))) {
      this.hands.say(`Making the ${key} in the EU.`);
      const ran = await this.wrangler(kind === "database" ? ["d1", "create", name, "--jurisdiction", "eu"] : ["r2", "bucket", "create", name, "-J", "eu"]);
      if (!ran.ok) {
        // Somebody else made one at this moment. So it is not ours, also not in the next run.
        if (/already exists/i.test(ran.err + ran.out)) {
          delete this.install.made[key];
          this.save();
        }
        this.failed(`The ${key} was not made.`, ran);
      }
    }
    const id = kind === "database" ? await this.databaseId(name) : "yes";
    if (!id) return stop(`Cloudflare does not show the ${key} yet. Wait a minute, then run \`bun run setup\` again.`);
    this.save({ made: { ...this.install.made, [key]: id } });
  }

  /** Where the database is. Asked each time, also for a copy that runs: a database cannot move, and the settings that we deploy say "EU" whatever is true. */
  async inTheEu() {
    const name = `${this.install.name}-db`;
    const ran = await this.wrangler(["d1", "info", name, "--json"]);
    if (!ran.ok) this.failed(`Cloudflare did not say where the database ${name} is.`, ran);
    if (z.object({ jurisdiction: z.string().nullish() }).parse(JSON.parse(ran.out)).jurisdiction !== "eu")
      stop(`The database ${name} is not in the EU, and it cannot be moved. Nothing was deployed. Save what is in it first: the settings of each studio have "Export the studio". Then make a new copy in another folder.`);
  }

  async migrate() {
    const ran = await this.wrangler(["d1", "migrations", "apply", `${this.install.name}-db`, "--remote"]);
    if (!ran.ok) this.failed("The database did not get its tables.", ran);
  }

  /** Builds with the address that we know, and deploys. Returns the address that Wrangler says. */
  async deploy() {
    const { name, domain } = this.install as Install & { name: string };
    // Wrangler takes a domain from another Worker or another DNS record without a question when nobody can answer one.
    if (domain && !this.hands.terminal) stop("Run this in a terminal: Wrangler may have to ask you about the domain.");
    const there = await this.begin("worker", name); // This writes the settings for the build too.
    const site = siteOf(this.install) ?? NOT_KNOWN;
    this.hands.say(site === NOT_KNOWN ? "Building the copy. It is built twice, because Cloudflare tells its address after the first deploy." : `Building the copy for ${site}.`);
    this.hands.say("A warning about missing secrets can come now. They go along with the deploy, or the copy has them already.");
    const config = await buildFor(this.hands, site, { name, account: this.install.account }, AGAIN);
    // A Worker that somebody deleted has none left, so it gets all.
    const added = there ? this.unsent() : Object.entries(this.secrets()!);
    let ran: Ran;
    try {
      if (added.length) this.hands.write(SENDING, JSON.stringify(Object.fromEntries(added)));
      ran = await this.wrangler(["deploy", ...(added.length ? ["--secrets-file", SENDING] : [])], true, config);
    } finally {
      if (this.hands.read(SENDING)) this.hands.write(SENDING, "");
    }
    if (!ran.ok) stop(`The deploy stopped. Read what Wrangler says above. ${domain ? `If ${domain} is not the right domain, correct "domain" in ${INSTALL}. ` : ""}Then run \`bun run setup\` again. It goes on from here.`);
    const { sent = {} } = this.install;
    if (added.length) this.save({ sent: { ...sent, ...Object.fromEntries(added.map(([secret, value]) => [secret, [...(sent[secret] ?? []).filter((mark) => mark !== markOf(value)), markOf(value)]])) } });
    this.live = this.settings();
    if (this.install.unready && site !== NOT_KNOWN) this.save({ unready: undefined });
    if (domain) return site;
    return ran.targets.find((target) => target.startsWith(`https://${name}.`) && target.endsWith(".workers.dev")) ?? stop("Wrangler did not say the address of the copy. Run `bun run setup` again.");
  }

  /** Once more, only when the settings are no longer those of the last deploy: an address that nobody knew before, or Cloudflare's login. */
  async deployAgain(site: string) {
    if (this.settings() === this.live) return;
    if ((await this.deploy()) !== site) stop("Cloudflare gave the copy another address during the setup. Run `bun run setup` again.");
    await this.openly(site);
  }

  /** Waits until the copy answers, and stops when a login stands in front of what games and agents call. */
  async openly(site: string) {
    const { shut, runs } = await answering(this.hands, site);
    if (shut) shutOut(this.hands, this.install.name!, site, shut, AGAIN);
    if (!runs) stop(`The copy is deployed, and ${site}/health does not answer yet. A new address can need some minutes. Then run ${this.settings() === this.live ? `\`bun run code ${this.secrets()!.OPS_ROOT_EMAIL}\` to sign in.` : "`bun run setup` again. It goes on from here."}`);
  }

  /** Who guards the one address now. Access needs some seconds to start. With `aud` only that application counts. */
  async shown(host: string, tries: number, aud?: string | null) {
    for (let other = false; ; await this.hands.wait(3000)) {
      const found = guardOf((await this.hands.fetch(`https://${host}${GUARDED}`))?.headers.get("Location") ?? null, host);
      if (found && (!aud || found.aud === aud)) return found;
      other ||= !!found;
      if (!--tries) return other ? stop(`Another application of your account guards https://${host}${GUARDED}, and not the one of this copy. Look for it in the dashboard, under ${APPLICATIONS}.`) : null;
    }
  }

  /** Puts Cloudflare's login in front of the one address, or looks whether it is still there. Only after openly(): else a rule for the whole account could pass for our application. */
  async guard(site: string) {
    const { host } = new URL(site);
    const { made, aud } = this.install;
    const key = `application ${host}`;
    const notOurs = () => stop(`Cloudflare already guards https://${host}${GUARDED}, and this setup did not make that. So it stays as it is. Delete that application in the dashboard, under ${APPLICATIONS}.`);
    let found = await this.shown(host, aud || key in made ? 5 : 1);
    if (found && !(key in made) && found.aud !== aud) notOurs();
    if (found && this.how === "login") this.last.add(`The application was already there, and its policy says who may come in. To add somebody, open ${APPLICATIONS} and edit that policy.`);
    if (!found) {
      if (this.how !== "login" && aud) stop(`Cloudflare does not guard https://${host}${GUARDED} any more, so nobody can sign in there. Run \`bun run setup login\`.`);
      if (this.how === "update") stop("Cloudflare's login is not set up yet.");
      this.askPeople();
      const audience = await this.makeGuard(host, key, notOurs);
      found = (await this.shown(host, 20, audience)) ?? stop(`The application is made, and Cloudflare does not guard https://${host}${GUARDED} yet. Wait some minutes.`);
    }
    if (!aud && this.how === "login") this.last.add("Whoever signed in with a code before stays signed in for up to 7 days, also without being in the policy. To end that at once, open the person on the owner's page, /ops, and press Sign out everywhere.");
    this.save({ ...found, people: undefined });
  }

  /** Enter goes on. */
  next(question: string) {
    if (this.ask(`${question}, or type later:`, typed.pipe(z.enum(["", "later"])), "Press Enter, or type later.")) this.later();
  }
  later = () => stop("You stopped before Cloudflare's login was ready.");

  /** The application, with a token or by hand. Returns its audience when Cloudflare said it. */
  async makeGuard(host: string, key: string, notOurs: () => never) {
    const rights = encodeURIComponent(JSON.stringify([{ key: "access", type: "edit" }, { key: "access_acct", type: "edit" }]));
    this.hands.say("Now Cloudflare's login. The setup makes it for you with a token that you can delete right after it:");
    this.hands.say(`  1  Open https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=${rights}&name=Access%20Management%20Token`);
    this.hands.say(`  2  Choose the account ${this.accountName}. Your role there must be Super Administrator or API Token Provisioning. The link fills in both rights: ${RIGHTS}. Let the token end after one day.`);
    this.hands.say("  3  Create the token and copy it. It goes to Cloudflare only, and the setup saves it nowhere.");
    if (this.install.unready) this.hands.say("Keep this window open until the end. To stop, type later: then you can sign in with a code.");
    for (;;) {
      const token = (this.hands.hidden("Paste the token. It does not show. Press Enter without one to do it by hand in the dashboard, or type later:") ?? this.later()).trim();
      if (token.toLowerCase() === "later") this.later();
      if (!token) return this.byHand(host, key);
      if (!/^[\w.-]{20,300}$/.test(token)) {
        this.hands.say("That is not a whole token. Copy it again.");
        continue;
      }
      this.last.add(`Delete the token now, at https://dash.cloudflare.com/${this.install.account}/api-tokens. Nothing needs it any more.`);
      try {
        return await this.withToken(host, key, token, notOurs);
      } catch (error) {
        if (!(error instanceof Refused)) throw error; // Another token can help, or the way by hand. The question offers both.
        this.hands.say(error.message);
      }
    }
  }

  /** Who may come in. The owner is always the first. */
  allowed() {
    const owner = this.secrets()!.OPS_ROOT_EMAIL.toLowerCase();
    return { owner, all: [owner, ...this.install.people!.filter((one) => one !== owner)] };
  }

  /** One call to the API of Cloudflare. Undefined when Zero Trust is off. */
  async api(token: string, path: string, body?: object) {
    const res = await this.hands.fetch(`${API}/accounts/${this.install.account}/access/${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    if (!res) return stop("Cloudflare's API did not answer.");
    const read = reply.safeParse(await res.json().catch(() => null));
    const errors = read.data?.errors ?? [];
    const said = plain(errors.map(({ message }) => message).join(" ")).replaceAll(token, "(token)").slice(0, 300) || "nothing";
    if (/not[_ ]enabled/i.test(said) || (path === "organizations" && res.status === 404)) return undefined;
    if (res.status === 401 || errors.some(({ code }) => [1000, 6003, 9109].includes(code!))) throw new Refused(`Cloudflare does not take this token. Copy the whole token again, or make a new one with the link above, for the account ${this.accountName}.`);
    if (res.status === 403) throw new Refused(`This token may not do that. It needs these rights for the account ${this.accountName}: ${RIGHTS}. Make a new one with the link above.`);
    if (res.status >= 400 && res.status < 500) throw new Refused(`Cloudflare did not do it. It said: ${said}`);
    return res.ok && read.data?.success ? read.data : stop(`Cloudflare's API gave an answer that this setup does not know. It said: ${said}`);
  }
  read<T>(schema: z.ZodType<T>, result: unknown): T {
    const read = schema.safeParse(result);
    return read.success ? read.data : stop("Cloudflare's API gave an answer that this setup does not know.");
  }
  async list<T>(token: string, path: string, schema: z.ZodType<T>) {
    const all: T[] = [];
    for (let page = 1; ; page++) {
      const answer = (await this.api(token, `${path}?per_page=100&page=${page}`)) ?? stop("Zero Trust is not on in this account.");
      all.push(...this.read(z.array(schema), answer.result));
      if (page >= Math.min(answer.result_info?.total_pages ?? 1, 100)) return all;
    }
  }
  /** Makes one thing with the API. Its name is written down before it is made, and goes away when Cloudflare says no. */
  async create<T extends { id: string }>(token: string, key: string, path: string, schema: z.ZodType<T>, body: object) {
    const { made } = this.install;
    if (!(key in made)) this.save({ made: { ...made, [key]: "" } });
    try {
      const thing = this.read(schema, (await this.api(token, path, body))?.result);
      this.save({ made: { ...this.install.made, [key]: thing.id } });
      return thing;
    } catch (error) {
      if (error instanceof Refused) this.save({ made });
      throw error;
    }
  }

  async withToken(host: string, key: string, token: string, notOurs: () => never) {
    while (!z.object({ auth_domain: z.string().min(1) }).safeParse((await this.api(token, "organizations"))?.result).success) {
      await this.deployAgain(`https://${host}`); // Turning it on takes a while, and a person who closes the window now still has a copy that works with a code.
      this.hands.say("Zero Trust is not on in this account yet. Open https://dash.cloudflare.com and choose Zero Trust. Cloudflare asks for a team name, a plan and a payment method, also for the free plan.");
      this.next("Press Enter when it is on");
    }
    const uri = host + GUARDED;
    const apps = await this.list(token, "apps", application);
    const there = apps.find(({ domain, self_hosted_domains, destinations }) => [domain, ...(self_hosted_domains ?? []), ...(destinations ?? []).map((one) => one.uri)].some((one) => one?.toLowerCase().replace(/^https:\/\/|\/?\*?$/g, "") === uri));
    if (there) {
      if (!["", there.id].includes(this.install.made[key] ?? "none")) notOurs();
      this.save({ made: { ...this.install.made, [key]: there.id } });
      this.hands.say("The application is already there, so the setup uses it. Its policy says who may come in.");
      return there.aud;
    }
    const methods = await this.list(token, "identity_providers", loginMethod);
    const { owner, all } = this.allowed();
    const has = (kind: string) => methods.some(({ type }) => type === kind);
    let without = false;
    // An older account can lack Cloudflare's own login, and then the address of that login proves nothing here.
    if (!has(PIN) && (all.length > 1 || owner !== this.login || !has("cloudflare"))) {
      const others = apps.filter(({ allowed_idps }) => !allowed_idps?.length).map(({ id, name }) => plain(name || id));
      this.hands.say(`${has("cloudflare") ? "People without a login in your Cloudflare account need" : "Zero Trust does not offer the login of your Cloudflare account here. So whoever has none of its other logins needs"} the one-time PIN: Cloudflare mails them a code. That is a login method of the whole account.${others.length ? ` These applications would offer it too: ${others.join(", ")}.` : ""}`);
      if (this.yes("Add the one-time PIN?", !others.length)) methods.push(await this.create(token, "login method one-time PIN", "identity_providers", loginMethod, { name: "One-time PIN login", type: PIN, config: {} }));
      else if (!methods.length) stop("Your account has no login method, so nobody could sign in.");
      else without = true;
    }
    this.hands.say(`Making the application for https://${uri}.`);
    const made = await this.create(token, key, "apps", application.extend({ aud: audience }), {
      type: "self_hosted",
      name: `ScoreRoost sign-in (${this.install.name})`,
      domain: uri, // Cloudflare's reference asks for it, and its examples have only the line below.
      destinations: [{ type: "public", uri }],
      policies: [{ name: `ScoreRoost sign-in (${this.install.name})`, decision: "allow", precedence: 1, include: all.map((one) => (one.startsWith("@") ? { email_domain: { domain: one.slice(1) } } : { email: { email: one } })) }],
      allowed_idps: methods.map(({ id }) => id), // Without a list each later login method of the account would count here too.
      session_duration: "24h",
      http_only_cookie_attribute: true,
      path_cookie_attribute: true,
      same_site_cookie_attribute: "lax",
      app_launcher_visible: false,
    });
    if (without) this.last.add("Without the one-time PIN, only the login methods that you have at Cloudflare let people in.");
    return made.aud;
  }

  async byHand(host: string, key: string) {
    const site = `https://${host}`;
    await this.deployAgain(site); // As in withToken().
    // Before the person makes it, so that the next run knows it as ours.
    if (!(key in this.install.made)) this.save({ made: { ...this.install.made, [key]: "" } });
    const { owner, all } = this.allowed();
    const [addresses, domains] = [all.filter((one) => !one.startsWith("@")), all.filter((one) => one.startsWith("@"))];
    const steps = [
      `Open https://dash.cloudflare.com, the account ${this.accountName}, and choose Zero Trust. The first time, Cloudflare asks for a team name, a plan and a payment method, also for the free plan.`,
      `Go to Integrations > Identity providers and add One-time PIN, if ${all.length > 1 || owner !== this.login ? "it is not" : "neither Cloudflare nor One-time PIN is"} there. Every application that does not choose its login methods offers it too.`,
      "Go to Access controls > Applications > Create new application > Self-hosted and private > Add public hostname.",
      `The address is ${host} and the path is ${GUARDED.slice(1)}. If the domain is not in the list, choose "Switch to custom input".`,
      `Add a policy with the action Allow. Include > Emails: ${addresses.join(", ")}${domains.length ? `. Include > Emails ending in: ${domains.join(", ")}` : ""}. Never choose Everyone.`,
      "Choose the login methods that you have now. The session duration is 24 hours.",
      "Under Additional settings, turn on HTTP Only and the cookie path, set SameSite to Lax, and hide it in the App Launcher. Then choose Create.",
    ];
    steps.forEach((step, i) => this.hands.say(`  ${i + 1}  ${step}`));
    for (;;) {
      this.next("Press Enter when the application is there");
      const found = await this.shown(host, 10);
      // One without a path guards the one address too, and shuts games out.
      if (found && !(await look(this.hands, site)).shut) return found.aud;
      this.hands.say(found ? `The application guards more than its one address, so games and agents cannot reach this copy. Set its path to ${GUARDED.slice(1)}, and wait half a minute.` : `Cloudflare does not guard ${site}${GUARDED} yet. Compare the address and the path in the application.`);
    }
  }

  async code(email: string, secret: string) {
    const code = lettersOf(8);
    const ran = await this.wrangler(["d1", "execute", `${this.install.name}-db`, "--remote", "--yes", "--command", codeRow(secret, email, code)]);
    if (!ran.ok) this.failed("The code was not saved.", ran, "Then run `bun run code` with the address again.");
    this.hands.say(`The code for ${email}: ${code}`);
    this.hands.say(`It works once, for ${CODE_MINUTES} minutes. Type it at ${siteOf(this.install)}/signin`);
  }
}

export async function setup(hands: Hands, how?: How) {
  const copy = Copy.open(hands, how);
  await copy.pickAccount();
  await copy.askR2();
  const { install } = copy;
  if (install.domain === undefined) copy.save({ domain: copy.ask("A domain for the copy, such as scores.example.com. It must be on Cloudflare in this account. Press Enter for an address on workers.dev:", typed.pipe(domainName.or(z.literal(""))), "Type only the domain, without https:// and without a path.") });
  copy.askWay();
  await copy.pickName();
  copy.pickSecrets();
  await copy.askSender();
  if (install.sign_in === "cloudflare" && !Object.keys(install.made).length) copy.askPeople();
  try {
    for (const [kind, name] of copy.things(install.name!)) if (kind !== "worker") await copy.make(kind, name);
    await copy.inTheEu();
    await copy.migrate();
    const site = await copy.deploy();
    if (!install.domain && site !== install.address) copy.save({ address: site, unready: true });
    await copy.openly(site);
    let guarded = false;
    if (install.sign_in === "cloudflare")
      try {
        await copy.guard(site);
        guarded = true;
      } catch (error) {
        // The copy works without it, so the rest goes on. Whoever was let in by Cloudflare alone stays out: SIGN_IN keeps its value.
        if (!(error instanceof Stop)) throw error;
        copy.last.add(error.message);
        copy.last.add(install.aud ? "Until then `bun run code <address>` makes a code for you, and for everybody who has an account." : "Until then people sign in with a code. To go on with Cloudflare's login, run `bun run setup login`.");
      }
    await copy.deployAgain(site);
    const { BETTER_AUTH_SECRET, OPS_ROOT_EMAIL } = copy.secrets()!;
    hands.say(`Your copy runs at ${site}`);
    // Words only: the setup never sets it, because it stops everything else in the account too.
    hands.say("On the paid Workers plan you can also set Cloudflare's own spending limit, in the dashboard under Billing > Spend Management. It stops every Worker of the account, not only this copy, and a flood of requests can trigger it. It is no exact maximum, and it does not cover D1, R2 or email.");
    hands.say("With only this copy in the account, about $5 each for Workers and Durable Objects is a good start. With other products in it, use Cloudflare's email alerts. More about it: /docs/cost in your copy.");
    if (install.from) hands.say(`To see whether email arrives, sign in and send yourself the test mail at ${site}/ops/settings`);
    if (guarded) hands.say(`Open ${site}/signin and continue with Cloudflare. If that fails one day, \`bun run code ${OPS_ROOT_EMAIL}\` lets you in.`);
    else if (how !== "update") await copy.code(OPS_ROOT_EMAIL, BETTER_AUTH_SECRET);
  } finally {
    for (const line of copy.last) hands.say(line);
  }
}

export async function update(hands: Hands) {
  if (!Copy.open(hands).install.name) stop("There is no copy to update yet. Run `bun run setup` first.");
  if (!(await hands.run(["git", "pull", "--ff-only"]))) stop("Git did not get the new code. Read its lines above, then run `bun run update` again.");
  if (!(await hands.run(["bun", "install", "--frozen-lockfile"]))) stop("The packages were not installed. Read the lines above, then run `bun run update` again.");
  // In a new process, because this file may be new too. It says itself what is wrong when it stops.
  if (!(await hands.run(["bun", "scripts/install.ts", "setup", "update"]))) stop("The new code is here, and the update did not finish. Do what the lines above say.");
}

export async function code(hands: Hands, email: string | undefined) {
  const read = address.safeParse(email);
  if (!read.success) return stop("Name one email address, such as `bun run code you@example.com`.");
  const copy = Copy.open(hands);
  const { name = "", made, unready } = copy.install;
  if (!made[`database ${name}-db`] || !siteOf(copy.install)) return stop("There is no copy to sign in to yet. Run `bun run setup` first.");
  if (unready) return stop("The setup of this copy is not finished, so no code works yet. Run `bun run setup` first.");
  const secrets = copy.secrets() ?? stop(`${SECRETS} is gone. Put your copy of the file back, then run the command again.`);
  if (copy.unsent().some(([name]) => name === "BETTER_AUTH_SECRET")) stop(`${SECRETS} has a new BETTER_AUTH_SECRET, and the copy does not have it yet. Run \`bun run setup\` first.`);
  await copy.code(read.data, secrets.BETTER_AUTH_SECRET);
  hands.say("It lets in the owner, and everybody who was added in the copy. Nobody else.");
  hands.say(`If the page refuses it, BETTER_AUTH_SECRET was changed at Cloudflare and not in ${SECRETS}. Write a new one into that file and run \`bun run setup\`.`);
}

/** The real ones, for the folder `root`. */
export async function realHands(root: string): Promise<Hands> {
  const { spawnSync } = await import("node:child_process");
  const { lookup } = await import("node:dns/promises");
  const { chmodSync, mkdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } = await import("node:fs");
  const at = (file: string) => join(root, file);
  const read = (file: string) => {
    try {
      return readFileSync(at(file), "utf8");
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return undefined;
      throw error;
    }
  };
  const { prompt } = globalThis as unknown as { prompt: (question: string) => string | null }; // Bun has it.
  const [screen, keyboard] = [process.stdout.isTTY, process.stdin.isTTY];
  return {
    async wrangler(args, { account, show }) {
      const said = ".wrangler/said.ndjson";
      mkdirSync(at(".wrangler"), { recursive: true });
      rmSync(at(said), { force: true });
      const env: NodeJS.ProcessEnv = { ...process.env, WRANGLER_OUTPUT_FILE_PATH: at(said), ...(account && { CLOUDFLARE_ACCOUNT_ID: account }) };
      for (const name of SECRET_NAMES) delete env[name]; // Those of a shell can belong to another copy.
      const { status, stdout, stderr } = spawnSync("bunx", ["--no-install", "wrangler", ...args], { cwd: root, env, encoding: "utf8", maxBuffer: 1e8, stdio: show ? "inherit" : ["ignore", "pipe", "pipe"] });
      const lines = (read(said) ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { type: string; targets?: string[] });
      return { ok: status === 0, out: stdout ?? "", err: stderr ?? "", targets: lines.findLast(({ type }) => type === "deploy")?.targets ?? [] };
    },
    run: async ([program, ...args], env) => spawnSync(program!, args, { cwd: root, env: { ...process.env, ...env }, stdio: "inherit" }).status === 0,
    read,
    write(file, text, once) {
      if (once) return writeFileSync(at(file), text, { mode: 0o600, flag: "wx" });
      // First beside it, so that a run that is cut off never leaves half a file.
      writeFileSync(at(`${file}.new`), text, { mode: 0o600 });
      chmodSync(at(`${file}.new`), 0o600); // A file that was left there keeps its old mode.
      renameSync(at(`${file}.new`), at(file));
    },
    ask: (question) => prompt(question) ?? (keyboard ? "" : null), // Null is Enter alone, and also the end of a file.
    say: (line) => console.log(line),
    hidden(question) {
      const { stdin, stdout } = process;
      if (!keyboard || !screen) return null;
      stdin.setRawMode(true); // The terminal shows nothing by itself, and hands over Ctrl C and Backspace as they are.
      stdout.write(`${question} `);
      try {
        const keys = Buffer.alloc(4096);
        for (let line = ""; ; ) {
          const now = press(line, keys.toString("utf8", 0, readSync(0, keys)) || "\u0004"); // Nothing: the terminal is gone.
          if (now.end) return now.end === "enter" ? now.line : null;
          line = now.line;
        }
      } finally {
        stdin.setRawMode(false);
        stdout.write("\n");
      }
    },
    fetch: (address, init) => fetch(address, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000) }).catch(() => null),
    edge: () => lookup("workers.dev", 4).then(({ address }) => address, () => null),
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
    terminal: !!keyboard && !!screen && !process.env.CI, // With CI set, Wrangler answers its own questions with yes.
  };
}

if (import.meta.main) {
  const hands = await realHands(join(import.meta.dirname, ".."));
  const [command, email, ...more] = process.argv.slice(2);
  try {
    if (command === "setup" && !more.length && (email === undefined || email === "login" || email === "update")) await setup(hands, email);
    else if (command === "update") await update(hands);
    else if (command === "code") await code(hands, more.length ? undefined : email);
    else stop("Use `bun run setup`, `bun run setup login`, `bun run update` or `bun run code <address>`.");
  } catch (error) {
    console.error(error instanceof Stop ? error.message : `This stopped at something unexpected: ${(error as Error).message.split("\n")[0]} Run the command again. It goes on where it stopped.`);
    process.exit(1);
  }
}
