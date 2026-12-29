/**
 * The deploy command of a copy that came from Cloudflare's deploy button. Cloudflare runs it in a build of its own: after the button, and after each new commit. Nobody can answer a question there.
 * A copy from a terminal is made by scripts/install.ts, and the page about both is site/own-copy.tsx.
 *
 *   bun scripts/button.ts               builds, brings the database up to date and deploys
 *   bun scripts/button.ts update <dir>  brings this version into the repo of a copy in that folder. The workflow of that repo runs it
 *
 * The form of Cloudflare reads wrangler.jsonc, and makes each database and bucket that stands there, anywhere in the world. So none stands there: the first build makes them in the EU, with the name of the project in front. The rest of the settings is in wrangler.app.jsonc.
 * It makes the three keys of the copy when the Worker has none, and never replaces one. No line of the log holds a secret.
 * Two more things nobody has to type: the owner is who the token of the build belongs to, and people sign in with Cloudflare as soon as it guards the one address for that.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { REPO } from "../worker/website";
import { APPLICATIONS, API, BASE, CONFIG, GUARDED, type Hands, MODULES, SECRETS, Stop, answering, buildFor, domainName, guardOf, near, newSecret, plain, realHands, reply, shutOut, stop } from "./install";
import { readJsonc } from "./scan-build";
import { shown } from "./version";

/** The stores have the name of the project, and that cannot change later. */
const ANOTHER = "If you do not need what is in it, delete it and start a new build. Otherwise delete this Worker and its repo, and press the button again with another project name.";
/** Cloudflare refuses "Retry build" for the first build of the button, and that is the one that meets a missing right or R2 turned off. */
const AGAIN = "commit a small change in your repo, such as a space in README.md, and Cloudflare builds it again";
/** The settings of the person. An update leaves this file alone. */
const SETTINGS = "wrangler.jsonc";
/** What the owner needs to get in. The form of Cloudflare asks for the password (.dev.vars.example), and the build finds the address. */
const TYPED = ["OPS_ROOT_EMAIL", "SETUP_PASSWORD"] as const;
const KEYS = ["PLAYER_HASH_KEY", "PLAYER_SECRET_KEY", "BETTER_AUTH_SECRET"] as const;

const workerName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/);
const accountId = z.string().regex(/^[0-9a-f]{32}$/);
const database = z.object({ uuid: z.uuid(), name: z.string(), jurisdiction: z.string().nullish() });
const bindings = z.object({ bindings: z.array(z.object({ name: z.string(), type: z.string(), text: z.string().optional(), id: z.string().optional(), database_id: z.string().optional(), bucket_name: z.string().optional() })) });
/** Where a domain would go: `added` is new, and the others are what this or another Worker or a DNS record of the person holds. */
const changes = z.object({ added: z.array(z.unknown()).default([]), updated: z.array(z.object({ id: z.string(), modified: z.boolean().optional() })), conflicting: z.array(z.unknown()) });
type Env = Record<string, string | undefined>;

/** Cloudflare's API with the token of the build. Undefined for a thing that is not there. */
function cloudflare(hands: Hands, account: string, token: string) {
  return async function call<T>(what: string, path: string, schema: z.ZodType<T>, { body, put, eu, none = [] }: { body?: object; put?: boolean; eu?: boolean; none?: number[] } = {}): Promise<T | undefined> {
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(eu && { "cf-r2-jurisdiction": "eu" }) };
    const res = (await hands.fetch(`${API}/accounts/${account}/${path}`, { method: put ? "PUT" : body ? "POST" : "GET", headers, ...(body && { body: JSON.stringify(body) }) })) ?? stop(`${what}: Cloudflare's API did not answer. To try once more, ${AGAIN}.`);
    const read = reply.safeParse(await res.json().catch(() => null));
    const errors = read.data?.errors ?? [];
    if (errors.some(({ code }) => none.includes(code!)) || (none.length && res.status === 409)) return undefined;
    const said = plain(errors.map(({ code, message }) => `${message} [${code}]`).join(" ")).replaceAll(token, "(token)").slice(0, 300) || `status ${res.status}`;
    if (errors.some(({ code }) => code === 10042)) return stop(`R2, the file storage of Cloudflare, is off in this account, and only its owner can turn it on. Cloudflare asks for a payment method there: https://dash.cloudflare.com/${account}/r2/overview. Then ${AGAIN}.`);
    if (res.status === 401 || res.status === 403) return stop(`${what}: the token of the build may not do that. It needs D1, Workers R2 Storage and Workers Scripts, each with Edit. Under Settings > Build, this Worker names its token. Open https://dash.cloudflare.com/profile/api-tokens, give that token the rights, then ${AGAIN}. Cloudflare said: ${said}`);
    const answer = schema.safeParse(read.data?.result);
    return res.ok && read.data?.success && answer.success ? answer.data : stop(`${what}: Cloudflare said: ${said}. To try once more, ${AGAIN}.`);
  };
}

/** The email address of whoever the token of the build belongs to. An account can keep one token for all its builds, so it can be a colleague's. Undefined when the token belongs to nobody or may not say it. */
async function builder(hands: Hands, token: string) {
  const said = await (await hands.fetch(`${API}/user`, { headers: { Authorization: `Bearer ${token}` } }))?.json().catch(() => null);
  return z.object({ success: z.literal(true), result: z.object({ email: z.email() }) }).safeParse(said).data?.result.email;
}

/** The account of the build. Its token can reach one only, unless somebody made another token. */
async function accountOf(hands: Hands, env: Env, own: unknown) {
  const said = accountId.safeParse(env.CLOUDFLARE_ACCOUNT_ID ?? own);
  if (said.success) return said.data;
  const ran = await hands.wrangler(["whoami", "--json"], {});
  const read = z.object({ accounts: z.array(z.object({ id: accountId })).length(1) }).safeParse(ran.ok ? JSON.parse(ran.out) : null);
  return read.data?.accounts[0]!.id ?? stop(`Cloudflare did not say which account this build is in. Add "account_id" to ${SETTINGS} and commit it.`);
}

/** Deploys the copy, and says how to get in. */
export async function deploy(hands: Hands, env: Env) {
  if (!env.WORKERS_CI) stop("This is the deploy command for the builds of Cloudflare. On your own computer, run `bun run setup`.");
  const [typed, ours] = [SETTINGS, BASE].map((file) => readJsonc(hands.read(file) ?? stop(`${file} is gone. Put it back and commit it.`)));
  const name = workerName.safeParse(env.WRANGLER_CI_OVERRIDE_NAME || typed.name).data ?? stop(`"name" in ${SETTINGS} is no name for a Worker.`);
  const account = await accountOf(hands, env, typed.account_id);
  const token = env.CLOUDFLARE_API_TOKEN ?? stop("This build has no CLOUDFLARE_API_TOKEN. Choose an API token under Settings > Build of the Worker.");
  const call = cloudflare(hands, account, token);

  // Without this answer nothing goes on: new keys in place of the old ones would end every sign-in, and the deleted lists would no longer know a player.
  const secrets = ((await call("The secrets of the Worker", `workers/scripts/${name}/secrets`, z.array(z.object({ name: z.string() })), { none: [10007] })) ?? []).map((one) => one.name);
  const first = !secrets.includes("PLAYER_HASH_KEY");

  /* The address. It comes before the stores, so that a wrong domain leaves nothing behind. */
  // AUTO_UPDATE is for the workflow in the repo, and the Worker never reads it.
  const { AUTO_UPDATE = "off", CUSTOM_DOMAIN = "", ...vars } = { MAIL_FROM: "", SIGN_IN: "", ...typed.vars } as Record<string, string>;
  const wish = CUSTOM_DOMAIN.trim().toLowerCase();
  const domain = ["", "none"].includes(wish) ? undefined : (domainName.safeParse(wish).data ?? stop(`CUSTOM_DOMAIN in ${SETTINGS} must be a domain and nothing else, such as scores.example.com. Without one, write "none".`));
  /** Nothing answers at a new address before the deploy, and a DNS server that is asked too early remembers that. */
  let fresh = false;
  if (domain) {
    // In a build Wrangler would take the domain from another Worker, or replace the DNS record of a website, without a question.
    const plan = await call(`The domain ${domain}`, `workers/scripts/${name}/domains/changeset?replace_state=true`, changes, { body: [{ hostname: domain }], none: [10007] });
    if (!plan) return stop(`Cloudflare does not know the Worker ${name} yet, so it cannot get the domain ${domain}. Set CUSTOM_DOMAIN in ${SETTINGS} to "none" and commit it. After that build, set it to the domain.`);
    if (plan.conflicting.length) stop(`${domain} has a DNS record already, so something else may use it. Nothing was changed. Write another CUSTOM_DOMAIN into ${SETTINGS} and commit it, or delete that record in Cloudflare first.`);
    fresh = plan.added.length > 0;
    for (const { id, modified } of plan.updated) {
      const service = modified && (await call(`The domain ${domain}`, `workers/domains/records/${encodeURIComponent(id)}`, z.object({ service: z.string() })))!.service;
      if (service && service !== name) stop(`${domain} belongs to the Worker ${service}. Nothing was changed. Write another CUSTOM_DOMAIN into ${SETTINGS} and commit it.`);
    }
  }
  const address = z.object({ subdomain: z.string().regex(/^[a-z0-9-]+$/) });
  let part = !domain && (await call("The address", "workers/subdomain", address, { none: [10007] }))?.subdomain;
  if (!domain && !part) {
    // A new account can have none. Each account has one, and the name is taken by nobody else in the world.
    part = (await call("The address on workers.dev", "workers/subdomain", address, { body: { subdomain: `${name.slice(0, 40)}-${randomBytes(4).toString("hex")}` }, put: true }))!.subdomain;
    hands.say(`This account had no address on workers.dev, so it gets ${part}.workers.dev. You can change that later at https://dash.cloudflare.com/${account}/workers/subdomain`);
    fresh = true;
  }
  const site = `https://${domain ?? `${name}.${part}.workers.dev`}`;

  /* Whose stores are whose: each Worker names the ones that it uses. A name alone does not say it, because an empty store looks free. */
  const settingsOf = async (worker: string) => (await call(`The settings of the Worker ${worker}`, `workers/scripts/${encodeURIComponent(worker)}/settings`, bindings, { none: [10007] }))?.bindings ?? [];
  const storesOf = (has: z.infer<typeof bindings>["bindings"]) =>
    new Map(has.flatMap((one) => { const store = one.type === "d1" ? (one.database_id ?? one.id) : one.type === "r2_bucket" && one.bucket_name; return store ? [[one.name, store] as const] : []; }));
  const now = first ? [] : await settingsOf(name);
  const live = storesOf(now);
  let others: Map<string, string> | undefined;
  /** Stops when another Worker of the account uses this store. Asked only about a store that this copy does not have yet. */
  const mustBeFree = async (what: string, store: string) => {
    if (!others) {
      others = new Map();
      const workers = ((await call("The Workers of the account", "workers/scripts", z.array(z.object({ id: z.string() })))) ?? []).map(({ id }) => id).filter((id) => id !== name);
      // An account has 500 Workers at most, and its API takes 1,200 calls in five minutes.
      for (let i = 0; i < workers.length; i += 20) await Promise.all(workers.slice(i, i + 20).map(async (id) => { for (const used of storesOf(await settingsOf(id)).values()) others!.set(used, id); }));
    }
    if (others.has(store)) stop(`${what} belongs to the Worker ${others.get(store)}. So it stays as it is. ${ANOTHER}`);
  };
  const taken = (what: string): never =>
    stop(`${what} is in use, and this copy is new. So it stays as it is. ${ANOTHER} If it belongs to an earlier copy of yours, add the PLAYER_HASH_KEY, the PLAYER_SECRET_KEY and the BETTER_AUTH_SECRET of that one to the secrets of this Worker instead, then ${AGAIN}.`);
  const gone = (what: string): never => stop(`${what} is gone, and this copy had one. Nothing was deployed, because an empty one in its place would hide that.`);
  const elsewhere = (what: string): never => stop(`${what} is not in the EU, and it cannot be moved. Nothing was deployed. ${ANOTHER}`);
  /** The name of a store: that of the project and what it is for. 63 letters is the most for a bucket. */
  const called = (what: string) => `${name.slice(0, 50)}-${what}`;

  /* The buckets. They come first, because R2 can be off in a new account, and then nothing is left behind. */
  const buckets: { bucket_name: string }[] = [];
  for (const bucket of ours.r2_buckets as { binding: string }[]) {
    const held = live.get(bucket.binding);
    const wanted = held ?? called(bucket.binding.toLowerCase());
    if (await call("The bucket", `r2/buckets/${wanted}`, z.object({ name: z.string() }), { eu: true, none: [10006] })) {
      if (!held) await mustBeFree(`The bucket ${wanted}`, wanted);
      if (first && (await call("The bucket", `r2/buckets/${wanted}/objects?per_page=1`, z.array(z.unknown()), { eu: true }))!.length) taken(`The bucket ${wanted}`);
    } else {
      if (!first) gone(`The bucket ${wanted}`);
      hands.say(`Making the bucket ${wanted} in the EU.`);
      // 10004: there is one of this name, and the call above did not see it in the EU.
      if (!(await call("The new bucket", "r2/buckets", z.object({ name: z.string() }), { eu: true, body: { name: wanted }, none: [10004] }))) elsewhere(`The bucket ${wanted}`);
    }
    buckets.push({ ...bucket, bucket_name: wanted });
  }

  /* The database. */
  const db = await (async () => {
    const [held, wanted] = [live.get("DB"), called("db")];
    // What a running copy has stays, also when somebody gave it another name.
    const there = await call("The database", `d1/database/${held ?? wanted}`, database, { none: [7404] });
    if (there) {
      if (there.jurisdiction !== "eu") elsewhere(`The database ${there.name}`);
      if (!held) await mustBeFree(`The database ${there.name}`, there.uuid);
      return there;
    }
    if (!first) return gone(`The database ${wanted}`);
    hands.say(`Making the database ${wanted} in the EU.`);
    return (await call("The new database", "d1/database", database, { body: { name: wanted, jurisdiction: "eu" } }))!;
  })();
  const ask = async (sql: string, none: number[] = []) => (await call("The database", `d1/database/${db.uuid}/query`, z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())) })), { body: { sql }, none }))?.[0]?.results[0];
  if (first && (await ask("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'd1\\_%' ESCAPE '\\'"))?.n !== 0) {
    // A build that stopped half-way leaves some of our tables, and nobody in them. 7500: the table is not there.
    const [begun, people, studios] = [await ask("SELECT name FROM d1_migrations ORDER BY id LIMIT 1", [7500]), await ask('SELECT count(*) AS n FROM "user"', [7500]), await ask("SELECT count(*) AS n FROM workspace", [7500])];
    if (begun?.name !== "0001_start.sql" || people?.n || studios?.n) taken(`The database ${db.name}`);
  }

  /* Cloudflare's login. The team and the audience stand in its own redirect, so nobody has to copy them, and nobody has to say that it is there. */
  if (!["", "codes", "cloudflare"].includes(vars.SIGN_IN!)) stop(`SIGN_IN in ${SETTINGS} is "codes" or "cloudflare". Without it, people sign in with Cloudflare as soon as it guards ${site}${GUARDED}.`);
  const { host } = new URL(site);
  const guard = async () => (vars.SIGN_IN === "codes" ? null : guardOf((await near(hands, site + GUARDED))?.headers.get("Location") ?? null, host));
  /** A copy that has this login never goes back to codes by itself, such as when the application is gone. */
  const must = vars.SIGN_IN === "cloudflare" || (!vars.SIGN_IN && now.some(({ name, text }) => name === "SIGN_IN" && text === "cloudflare"));
  const unguarded = (what: string): never => stop(`This copy signs people in with Cloudflare, and Cloudflare does not guard ${site}${GUARDED}. ${what} Make the application under ${APPLICATIONS}: the address is ${host} and the path is ${GUARDED.slice(1)}. Then ${AGAIN}. To sign in without it, set SIGN_IN in ${SETTINGS} to "codes".`);
  let login = fresh ? null : await guard();
  if (must && !login && !fresh) unguarded("Nothing was deployed.");
  // An application for more than this one address shuts games out, and its list of people is not the one for this copy. So it never becomes the login.
  const wide = login && (await answering(hands, site, 1)).shut;
  if (wide) shutOut(hands, name, site, wide, AGAIN);

  /* The secrets that go along: a key that is missing, what the form gave to the build instead of the Worker, and an owner when nobody named one. */
  const added = Object.fromEntries([...KEYS.map((key) => [key, newSecret()]), ...TYPED.map((key) => [key, env[key]?.trim()])].filter(([key, value]) => value && !secrets.includes(key!)));
  const has = (key: string) => secrets.includes(key) || key in added;
  const owner = has("OPS_ROOT_EMAIL") ? undefined : await builder(hands, token);
  if (owner) added.OPS_ROOT_EMAIL = owner;

  // Cloudflare keeps the way back. Nobody should have to work out the minute from a log.
  if (!first) hands.say(`If this version breaks the database ${db.name}, Cloudflare can take it back to ${new Date().toISOString()}: https://developers.cloudflare.com/d1/reference/time-travel/. Give SETUP_PASSWORD a new value before you do that, because a used one can work again.`);
  /** Builds the copy and puts it online. */
  const send = async () => {
    const settings = {
      ...ours,
      name,
      account_id: account,
      workers_dev: !domain,
      ...(typed.worker_loaders?.length && MODULES),
      ...(domain && { routes: [{ pattern: domain, custom_domain: true }] }),
      d1_databases: [{ ...ours.d1_databases[0], database_name: db.name, database_id: db.uuid, jurisdiction: "eu" }],
      r2_buckets: buckets.map((bucket) => ({ ...bucket, jurisdiction: "eu" })),
      vars: { ...vars, AUTH_ORIGIN: site, MCP_URL: `${site}/mcp`, SIGN_IN: login || must ? "cloudflare" : "codes", ACCESS_TEAM: login?.team ?? "", ACCESS_AUD: login?.aud ?? "" },
      // Wrangler refuses the deploy for a name that has no value yet. Without an owner the copy runs, and its sign-in page says what is missing.
      secrets: { required: (ours.secrets.required as string[]).filter(has) },
    };
    hands.write(CONFIG, `${JSON.stringify(settings, null, 2)}\n`);
    hands.say(`Building the copy for ${site}.`);
    const config = await buildFor(hands, site, { name, account }, AGAIN);

    const said = `Read what Wrangler says above, then ${AGAIN}.`;
    if (!(await hands.wrangler(["d1", "migrations", "apply", "DB", "--remote", "-c", CONFIG], { account, show: true })).ok) stop(`The database did not get its tables, and nothing was deployed. ${said}`);
    try {
      if (Object.keys(added).length) hands.write(SECRETS, JSON.stringify(added));
      if (!(await hands.wrangler(["deploy", ...(Object.keys(added).length ? ["--secrets-file", SECRETS] : []), "-c", config], { account, show: true })).ok) stop(`The deploy stopped. ${said}`);
    } finally {
      if (hands.read(SECRETS)) hands.write(SECRETS, ""); // The build may keep files for the next one.
    }
  };
  const well = async () => {
    const { shut, runs } = await answering(hands, site, domain || fresh ? 100 : 40); // A new address first gets its certificate.
    if (shut) shutOut(hands, name, site, shut, AGAIN);
    return runs;
  };
  await send();
  const at = `Workers & Pages > ${name} > Settings > Variables and Secrets`;
  // Said at once, because the next build finds the secret and no longer knows whose it is. The log can be open to others in the account, so it has no whole address.
  if (owner) hands.say(`The owner of this copy is ${owner[0]}...${owner.slice(owner.indexOf("@"))}: the token of this build belongs to that login of Cloudflare. If that is not you, change OPS_ROOT_EMAIL under ${at}.`);
  let runs = await well();
  // Only now does the new address say whether somebody made the application for it already.
  if (runs && fresh && (login = await guard())) {
    hands.say(`Cloudflare guards ${site}${GUARDED}, so people sign in with Cloudflare. This needs one more build.`);
    await send();
    runs = await well();
  }
  // The build is red then, and nobody takes a copy that answers with errors for a good one.
  if (!runs) stop(`The copy is deployed, and ${site}/health does not answer as it should. A new address can need some minutes, so open that page first. If it says "ok": true, your copy runs. If not, look for the error in Cloudflare, under Workers & Pages > ${name} > Observability.`);
  hands.say(`\nYour copy runs at ${site}`);
  if (must && !login) unguarded("So nobody can sign in that way yet.");
  const missing = TYPED.filter((key) => !has(key) && (key === "OPS_ROOT_EMAIL" || (first && !login)));
  if (missing.length) hands.say(`Nobody can sign in yet. Open ${at}, and add ${missing.join(" and ")} as secrets. The page ${site}/docs/your-own-copy#button says what they are.`);
  else if (login) hands.say(`Sign in with Cloudflare at ${site}/signin`);
  else if (first) hands.say(`Sign in at ${site}/signin with the setup password that you typed into Cloudflare's form. It works once.`);
  if (!login && vars.SIGN_IN !== "codes") hands.say(`Cloudflare's login is off, because Cloudflare does not guard ${site}${GUARDED}. How to turn it on: ${site}/docs/your-own-copy#button-login`);
  const link = updateLink(hands, env.WORKERS_CI_BRANCH);
  const auto = new RegExp(`^(?:${YES})$`, "i").test(AUTO_UPDATE);
  if (link) hands.say(`\nThis copy cannot get new versions yet. To add that, open this link and press Commit changes:\n${link}`);
  const change = `You can change that with AUTO_UPDATE in ${SETTINGS}: ${site}/docs/your-own-copy#auto-update`;
  hands.say(auto ? `Automatic updates are on${link ? ", and start once you did that" : ""}. A new version could break your copy while nobody watches. ${change}` : `Automatic updates are off, so you start each one yourself, under Actions in your repo. ${change}`);
}

/* ---- New versions. The button makes a repo with one commit and no .github folder, so GitHub offers no "Sync fork" there. ---- */

const WORKFLOW = ".github/workflows/update.yml";
/** The commits of an update, so that the next one can tell what the person changed since. */
const BY = "update@scoreroost.example";
/** A new version waits this long before it goes into a copy by itself. In that time we can take a bad one back. */
const WAITS_DAYS = 2;
/** What AUTO_UPDATE may say to turn updates on. Everything else is off. */
const YES = "on|yes|true";
/** What an update may overwrite without a word: we ask people to put a space into the README to start a build. */
const FREE = [":!.github", `:!${SETTINGS}`, ":!README.md"];

/**
 * What the person adds to their repo once. GitHub lets no workflow change a workflow, so this one stays as it is for years. It holds as little as it can: the steps are `update` in the newest version.
 * The wait stands here and not in `update`, because nothing of a version may run before it is over. At night it takes the newest version whose wait is over, or new ones that come each day would hold it back for ever. GitHub sets the time of a release, and locks the tag of an immutable one. The date of a commit is whatever its author says.
 * The tag is fetched by its full name: a branch can have the same one, and `git clone --branch` would take that.
 * By itself it does nothing until AUTO_UPDATE in wrangler.jsonc is on. The form of Cloudflare asks for that, and it is off by default (owner).
 */
export const updateWorkflow = (repo: string) => `name: Update ScoreRoost
on:
  workflow_dispatch:
  # Does nothing until AUTO_UPDATE in wrangler.jsonc is "on". Careful: a new version could break your copy while nobody watches.
  schedule:
    - cron: "23 4 * * *"
permissions:
  contents: write
  checks: read
concurrency: update
jobs:
  update:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
      - env:
          GITHUB_TOKEN: \${{ github.token }}
        run: |
          if [ "$GITHUB_EVENT_NAME" = schedule ] && ! grep -qiE '^[^/]*"AUTO_UPDATE"[[:space:]]*:[[:space:]]*"(${YES})"' ${SETTINGS}; then echo "Automatic updates are off."; exit 0; fi
          if [ "$GITHUB_EVENT_NAME" = schedule ]; then
            tag=$(curl -fsS -H "Authorization: Bearer $GITHUB_TOKEN" "https://api.github.com/repos/${new URL(repo).pathname.slice(1)}/releases?per_page=100" | jq -r '[.[] | select(.immutable and (.draft or .prerelease | not) and (.tag_name | test("^v[0-9]+[.][0-9]{3}$"))) | select((.published_at | fromdate) < now - ${WAITS_DAYS * 86_400}) | .tag_name] | max_by(.[1:] | split(".") | map(tonumber)) // empty')
            if [ -z "$tag" ]; then echo "No release is locked and ${WAITS_DAYS} days old."; exit 0; fi
          else
            tag=$(git ls-remote --tags --refs --sort=-v:refname ${repo}.git | grep -oE 'v[0-9]+\\.[0-9]{3}$' | head -n 1)
          fi
          git init -q "$RUNNER_TEMP/new"
          cd "$RUNNER_TEMP/new"
          git fetch -q --depth 1 ${repo}.git "refs/tags/$tag"
          git checkout -q FETCH_HEAD
          bun install --frozen-lockfile --ignore-scripts
          bun scripts/button.ts update "$GITHUB_WORKSPACE"
`;

/** The repo of the copy, as `update` sees it. `git` throws when Git fails. */
export type Repo = Pick<Hands, "fetch" | "say" | "wait"> & {
  git(...args: string[]): string;
  /** A file of the new version. */
  fresh(file: string): string;
  /** Puts the files of the new version in place of the old ones. The .github folder and the settings belong to the person. */
  replace(): void;
};
const partsOf = (json: string) => z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }).parse(JSON.parse(json)).version.split(".").map(Number) as [number, number, number];

/** Brings the newest version into the repo of a copy, and waits until Cloudflare has built it. `env` is that of GitHub. */
export async function update(repo: Repo, env: Env) {
  const { git, say } = repo;
  const [now, was] = [partsOf(repo.fresh("package.json")), partsOf(git("show", "HEAD:package.json"))];
  const version = shown(now.join("."));
  const step = now.map((part, i) => part - was[i]!).find((part) => part !== 0) ?? 0;
  if (step < 0) return say(`This copy is newer than ${version}. Nothing to do.`);
  if (env.GITHUB_EVENT_NAME === "schedule") {
    const byHand = 'Open Actions in this repo, choose "Update ScoreRoost" and press Run workflow. To stop the updates at night, set AUTO_UPDATE in wrangler.jsonc to "off".';
    if (step === 0) return say(`This copy has ${version} already. Newer ones wait first.`);
    if (now[0] > was[0]) stop(`${version} is a big one, and it can need something from you. Nothing was changed. Read what is new at ${REPO}, then start it yourself. ${byHand}`);
    // The first commit is that of Cloudflare's form.
    const since = git("log", "-1", "--format=%H", "--fixed-strings", `--author=<${BY}>`).trim() || git("rev-list", "--max-parents=0", "HEAD").trim().split("\n").at(-1)!;
    const changed = git("diff", "--name-only", since, "HEAD", "--", ".", ...FREE).trim().split("\n").filter(Boolean);
    if (changed.length) stop(`You changed ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? ` and ${changed.length - 5} more` : ""}, and an update would overwrite that. So ${version} was not put in. If you don't need the change, start the update yourself. ${byHand}`);
  }
  repo.replace();
  git("add", "-A");
  if (!git("diff", "--cached", "--name-only").trim()) return say(`This copy has the newest version, ${version}.`);
  git("-c", "user.name=ScoreRoost update", "-c", `user.email=${BY}`, "commit", "-qm", `Update ScoreRoost to ${version}`);
  git("push", "-q");
  say(`${version} is in your repo. Cloudflare builds it now.`);

  // Without this, a build that stops at night would tell nobody. A run that fails makes GitHub send a mail.
  const runs = z.object({ check_runs: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable(), html_url: z.string().nullish() })) });
  const url = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/commits/${git("rev-parse", "HEAD").trim()}/check-runs`;
  let build: z.infer<typeof runs>["check_runs"][number] | undefined;
  for (let i = 0; i < 80 && build?.status !== "completed"; i++) {
    await repo.wait(30_000);
    const res = await repo.fetch(url, { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "ScoreRoost-update" } });
    build = runs.safeParse(await res?.json().catch(() => null)).data?.check_runs.find(({ name }) => /cloudflare|workers builds/i.test(name)) ?? build;
    if (!build && i >= 30) break; // 15 minutes without a sign of it.
  }
  if (!build) stop("Cloudflare started no build that GitHub knows of. Look under Settings > Build of your Worker whether it is still connected to this repo.");
  if (build!.conclusion !== "success") stop(`Cloudflare did not finish the build of ${version}. When it stops before the deploy, your copy goes on with the version before. The log says why: ${build!.html_url ?? "open your Worker and then Deployments"}`);
  say(`Cloudflare has built ${version}, and your copy runs it.`);
}

/** The repo of a copy in this folder, with this code as the new version. */
export async function repoIn(folder: string, hands: Hands): Promise<Repo> {
  const [{ execFileSync }, { cpSync }] = await Promise.all([import("node:child_process"), import("node:fs")]);
  const root = join(import.meta.dirname, "..");
  const git = (cwd: string) => (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "inherit"] });
  const [own, ours] = [git(folder), git(root)];
  return {
    ...hands,
    git: own,
    fresh: (file) => hands.read(file) ?? stop(`${file} is not in the new version.`),
    replace() {
      own("rm", "-rq", "--", ".", ":!.github", `:!${SETTINGS}`);
      for (const file of ours("ls-files", "-z", "--", ".", ":!.github", `:!${SETTINGS}`).split("\0").filter(Boolean)) cpSync(join(root, file), join(folder, file));
    },
  };
}

/** The page of GitHub that adds this file. Nothing for a copy that has it, for a repo elsewhere, and as long as our own code has no public address. */
export function updateLink(hands: Pick<Hands, "read">, branch = "main", repo: string = REPO) {
  // The address of the clone can carry a token, and only the name of the repo goes on.
  const own = /^\s*url = (?:https:\/\/(?:[^@/\s]*@)?github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/m.exec(hands.read(".git/config") ?? "")?.[1];
  if (!repo || !own || repo.endsWith(`/${own}`) || hands.read(WORKFLOW) !== undefined) return undefined;
  return `https://github.com/${own}/new/${branch.split("/").map(encodeURIComponent).join("/")}?${new URLSearchParams({ filename: WORKFLOW, value: updateWorkflow(repo) })}`;
}

if (import.meta.main) {
  const hands = await realHands(join(import.meta.dirname, ".."));
  const [command, file] = process.argv.slice(2);
  try {
    if (command === undefined) await deploy(hands, process.env);
    else if (command === "update" && file) {
      await update(await repoIn(file, hands), process.env);
    } else stop("Use `bun scripts/button.ts`, or `bun scripts/button.ts update <folder>`.");
  } catch (error) {
    console.error(error instanceof Stop ? `\n${error.message}` : `\nThis stopped at something unexpected: ${(error as Error).message.split("\n")[0]}`);
    process.exit(1);
  }
}
