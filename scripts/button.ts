/**
 * The deploy command of a copy that came from Cloudflare's deploy button. Cloudflare runs it in a build of its own: after the button, and after each new commit. Nobody can answer a question there.
 * A copy from a terminal is made by scripts/install.ts, and the page about both is site/own-copy.tsx.
 *
 *   bun scripts/button.ts               builds, brings the database up to date and deploys
 *   bun scripts/button.ts update <dir>  brings this version into the repo of a copy in that folder. The workflow of that repo runs it
 *
 * The form of Cloudflare asks for names, makes a database and buckets, and writes both into wrangler.jsonc. Nothing says that it makes them in the EU, and a place cannot be changed later. So this looks, and makes its own where one is elsewhere.
 * It makes the three keys of the copy when the Worker has none, and never replaces one. No line of the log holds a secret.
 */
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { REPO } from "../worker/website";
import { APPLICATIONS, API, CONFIG, GUARDED, type Hands, SECRETS, Stop, buildFor, guardOf, look, newSecret, plain, realHands, reply, shutOut, stop } from "./install";
import { readJsonc } from "./scan-build";

/** Cloudflare refuses "Retry build" for the first build of the button, and that is the one that meets a missing right or R2 turned off. */
const AGAIN = "commit a small change in your repo, such as a space in README.md, and Cloudflare builds it again";
const SETTINGS = "wrangler.jsonc";
/** What the person types in the form of Cloudflare. .dev.vars.example names both. */
const TYPED = ["OPS_ROOT_EMAIL", "SETUP_PASSWORD"] as const;
const KEYS = ["PLAYER_HASH_KEY", "PLAYER_SECRET_KEY", "BETTER_AUTH_SECRET"] as const;

const workerName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/);
const accountId = z.string().regex(/^[0-9a-f]{32}$/);
const thingName = z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);
const database = z.object({ uuid: z.uuid(), name: z.string(), jurisdiction: z.string().nullish() });
const bindings = z.object({ bindings: z.array(z.object({ name: z.string(), type: z.string(), id: z.string().optional(), database_id: z.string().optional(), bucket_name: z.string().optional() })) });
type Env = Record<string, string | undefined>;

/** Cloudflare's API with the token of the build. Undefined for a thing that is not there. */
function cloudflare(hands: Hands, account: string, token: string) {
  return async function call<T>(what: string, path: string, schema: z.ZodType<T>, { body, eu, none = [] }: { body?: object; eu?: boolean; none?: number[] } = {}): Promise<T | undefined> {
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(eu && { "cf-r2-jurisdiction": "eu" }) };
    const res = (await hands.fetch(`${API}/accounts/${account}/${path}`, { method: body ? "POST" : "GET", headers, ...(body && { body: JSON.stringify(body) }) })) ?? stop(`${what}: Cloudflare's API did not answer. To try once more, ${AGAIN}.`);
    const read = reply.safeParse(await res.json().catch(() => null));
    const errors = read.data?.errors ?? [];
    if (errors.some(({ code }) => none.includes(code!)) || (none.length && res.status === 409)) return undefined;
    const said = plain(errors.map(({ code, message }) => `${message} [${code}]`).join(" ")).replaceAll(token, "(token)").slice(0, 300) || `status ${res.status}`;
    if (errors.some(({ code }) => code === 10042)) return stop(`R2, the file storage of Cloudflare, is off in this account. Turn it on at https://dash.cloudflare.com/${account}/r2/overview, then ${AGAIN}.`);
    if (res.status === 401 || res.status === 403) return stop(`${what}: the token of the build may not do that. It needs D1, Workers R2 Storage and Workers Scripts, each with Edit. Under Settings > Build, this Worker names its token. Open https://dash.cloudflare.com/profile/api-tokens, give that token the rights, then ${AGAIN}. Cloudflare said: ${said}`);
    const answer = schema.safeParse(read.data?.result);
    return res.ok && read.data?.success && answer.success ? answer.data : stop(`${what}: Cloudflare said: ${said}. To try once more, ${AGAIN}.`);
  };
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
  const ours = readJsonc(hands.read(SETTINGS) ?? stop(`${SETTINGS} is gone. Put it back and commit it.`));
  const name = workerName.safeParse(env.WRANGLER_CI_OVERRIDE_NAME || ours.name).data ?? stop(`"name" in ${SETTINGS} is no name for a Worker.`);
  const account = await accountOf(hands, env, ours.account_id);
  const call = cloudflare(hands, account, env.CLOUDFLARE_API_TOKEN ?? stop("This build has no CLOUDFLARE_API_TOKEN. Choose an API token under Settings > Build of the Worker."));

  // Without this answer nothing goes on: new keys in place of the old ones would end every sign-in, and the deleted lists would no longer know a player.
  const secrets = ((await call("The secrets of the Worker", `workers/scripts/${name}/secrets`, z.array(z.object({ name: z.string() })), { none: [10007] })) ?? []).map((one) => one.name);
  const first = !secrets.includes("PLAYER_HASH_KEY");

  /* Whose stores are whose: each Worker names the ones that it uses. A name alone does not say it, because two copies can start with the same names, and an empty store looks free. */
  const storesOf = async (worker: string) => {
    const has = await call(`The settings of the Worker ${worker}`, `workers/scripts/${encodeURIComponent(worker)}/settings`, bindings, { none: [10007] });
    return new Map(has?.bindings.flatMap((one) => { const store = one.type === "d1" ? (one.database_id ?? one.id) : one.type === "r2_bucket" && one.bucket_name; return store ? [[one.name, store] as const] : []; }));
  };
  const live = first ? new Map<string, string>() : await storesOf(name);
  let others: Map<string, string> | undefined;
  /** Stops when another Worker of the account uses this store. Asked only about a store that this copy does not have yet. */
  const mustBeFree = async (what: string, store: string, setting: string) => {
    if (!others) {
      others = new Map();
      const workers = ((await call("The Workers of the account", "workers/scripts", z.array(z.object({ id: z.string() })))) ?? []).map(({ id }) => id).filter((id) => id !== name);
      // An account has 500 Workers at most, and its API takes 1,200 calls in five minutes.
      for (let i = 0; i < workers.length; i += 20) await Promise.all(workers.slice(i, i + 20).map(async (id) => { for (const used of (await storesOf(id)).values()) others!.set(used, id); }));
    }
    if (others.has(store)) stop(`${what} belongs to the Worker ${others.get(store)}. So it stays as it is. Write another ${setting} into ${SETTINGS} and commit it. A second copy needs a name of its own for the database and for each bucket.`);
  };
  const taken = (what: string, setting: string): never =>
    stop(`${what} is in use, and this copy is new. So it stays as it is. Write another ${setting} into ${SETTINGS} and commit it. If it belongs to an earlier copy of yours, add the PLAYER_HASH_KEY, the PLAYER_SECRET_KEY and the BETTER_AUTH_SECRET of that one to the secrets of this Worker instead.`);
  const gone = (what: string): never => stop(`${what} is gone, and this copy had one. Nothing was deployed, because an empty one in its place would hide that. Put the right name into ${SETTINGS}.`);

  /* The database. */
  const db = await (async () => {
    const { database_id, database_name } = ours.d1_databases[0] as { database_id?: string; database_name?: unknown };
    const wanted = thingName.safeParse(database_name).data ?? stop(`"database_name" in ${SETTINGS} is no name for a database.`);
    const find = (which: string) => call("The database", `d1/database/${which}`, database, { none: [7404] });
    const spare = `${wanted.slice(0, 60)}-eu`;
    // What a running copy has stays, until the person writes another name.
    const held = live.has("DB") ? await find(live.get("DB")!) : undefined;
    if (held && [wanted, spare].includes(held.name)) {
      if (held.jurisdiction !== "eu") stop(`The database ${held.name} of this copy is not in the EU, and it cannot be moved. Nothing was deployed, and the copy that runs stays as it was. Save what is in it first: the settings of each studio have "Export the studio". Then write another "database_name" into ${SETTINGS}. This copy starts empty in that one.`);
      return held;
    }
    // The form wrote both. A person who then chooses another one changes the name only, so the name decides.
    const byId = z.uuid().safeParse(database_id).success ? await find(database_id!) : undefined;
    const given = byId?.name === wanted ? byId : await find(wanted);
    const there = given?.jurisdiction === "eu" ? given : await find(spare);
    if (there && there.jurisdiction !== "eu") stop(`The database ${there.name} is not in the EU. Write another "database_name" into ${SETTINGS} and commit it.`);
    if (there) return mustBeFree(`The database ${there.name}`, there.uuid, '"database_name"').then(() => there);
    if (!first) return gone(`The database ${wanted}`);
    const made = given ? spare : wanted;
    hands.say(`Making the database ${made} in the EU.${given ? ` ${wanted} is elsewhere, so this copy leaves it empty. You can delete it.` : ""}`);
    return (await call("The new database", "d1/database", database, { body: { name: made, jurisdiction: "eu" } }))!;
  })();
  const ask = async (sql: string, none: number[] = []) => (await call("The database", `d1/database/${db.uuid}/query`, z.array(z.object({ results: z.array(z.record(z.string(), z.unknown())) })), { body: { sql }, none }))?.[0]?.results[0];
  if (first && (await ask("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'd1\\_%' ESCAPE '\\'"))?.n !== 0) {
    // A build that stopped half-way leaves some of our tables, and nobody in them. 7500: the table is not there.
    const [begun, people, studios] = [await ask("SELECT name FROM d1_migrations ORDER BY id LIMIT 1", [7500]), await ask('SELECT count(*) AS n FROM "user"', [7500]), await ask("SELECT count(*) AS n FROM workspace", [7500])];
    if (begun?.name !== "0001_start.sql" || people?.n || studios?.n) taken(`The database ${db.name}`, '"database_name"');
  }

  /* The buckets. */
  const buckets: { bucket_name: string }[] = [];
  for (const bucket of ours.r2_buckets as { binding: string; bucket_name: unknown }[]) {
    const wanted = thingName.safeParse(bucket.bucket_name).data ?? stop(`"bucket_name" of ${bucket.binding} in ${SETTINGS} is no name for a bucket.`);
    const spare = `${wanted.slice(0, 60)}-eu`;
    const find = async (which: string) => (await call("The bucket", `r2/buckets/${which}`, z.object({ name: z.string() }), { eu: true, none: [10006] }))?.name;
    const make = async (which: string) => (await call("The new bucket", "r2/buckets", z.object({ name: z.string() }), { eu: true, body: { name: which }, none: [10004] }))?.name;
    const held = live.get(bucket.binding);
    let there = held && [wanted, spare].includes(held) ? await find(held) : ((await find(wanted)) ?? (await find(spare)));
    if (there) {
      if (there !== held) await mustBeFree(`The bucket ${there}`, there, `"bucket_name" for ${bucket.binding}`);
      if (first && (await call("The bucket", `r2/buckets/${there}/objects?per_page=1`, z.array(z.unknown()), { eu: true }))!.length) taken(`The bucket ${there}`, `"bucket_name" for ${bucket.binding}`);
    } else {
      if (!first) gone(`The bucket ${held ?? wanted}`);
      // 10004: there is one of this name, and it is not in the EU.
      there = (await make(wanted)) ?? (await make(spare)) ?? stop(`The bucket ${wanted} was not made, because the name is taken. Write another "bucket_name" for ${bucket.binding} into ${SETTINGS} and commit it.`);
      hands.say(`Made the bucket ${there} in the EU.`);
    }
    buckets.push({ ...bucket, bucket_name: there });
  }

  /* The address. */
  // AUTO_UPDATE is for the workflow in the repo, and the Worker never reads it.
  const { AUTO_UPDATE = "off", ...vars } = { MAIL_FROM: "", PLAYER_MAIL_FROM: "", SIGN_IN: "codes", ...ours.vars } as Record<string, string>;
  const own = vars.AUTH_ORIGIN;
  if (own && !(URL.canParse(own) && new URL(own).origin === own && own.startsWith("https://"))) stop(`AUTH_ORIGIN in ${SETTINGS} must be the whole address of your copy and nothing after it, such as https://scores.example.com.`);
  const part = !own && (await call("The address", "workers/subdomain", z.object({ subdomain: z.string().regex(/^[a-z0-9-]+$/) }), { none: [10007] }))?.subdomain;
  const site = own ? own : part ? `https://${name}.${part}.workers.dev` : stop(`This account has no address on workers.dev yet. Open https://dash.cloudflare.com/${account}/workers/subdomain and choose one, then ${AGAIN}.`);

  /* Cloudflare's login. The team and the audience stand in its own redirect, so nobody has to copy them. */
  const access = { ACCESS_TEAM: "", ACCESS_AUD: "" };
  if (!["codes", "cloudflare"].includes(vars.SIGN_IN!)) stop(`SIGN_IN in ${SETTINGS} is "codes" or "cloudflare".`);
  if (vars.SIGN_IN === "cloudflare") {
    const { host } = new URL(site);
    const found = guardOf((await hands.fetch(site + GUARDED))?.headers.get("Location") ?? null, host);
    if (!found) return stop(`SIGN_IN is "cloudflare", and Cloudflare does not guard ${site}${GUARDED}. Nothing was deployed. First make the application under ${APPLICATIONS}: the address is ${host} and the path is ${GUARDED.slice(1)}. Then ${AGAIN}.`);
    Object.assign(access, { ACCESS_TEAM: found.team, ACCESS_AUD: found.aud });
  }

  /* The secrets that go along: a key that is missing, and what the form gave to the build instead of the Worker. */
  const added = Object.fromEntries([...KEYS.map((key) => [key, newSecret()]), ...TYPED.map((key) => [key, env[key]?.trim()])].filter(([key, value]) => value && !secrets.includes(key!)));
  const has = (key: string) => secrets.includes(key) || key in added;

  const settings = {
    ...ours,
    name,
    account_id: account,
    d1_databases: [{ ...ours.d1_databases[0], database_name: db.name, database_id: db.uuid, jurisdiction: "eu" }],
    r2_buckets: buckets.map((bucket) => ({ ...bucket, jurisdiction: "eu" })),
    vars: { ...vars, AUTH_ORIGIN: site, MCP_URL: `${site}/mcp`, ...access },
    // Wrangler refuses the deploy for a name that has no value yet. Without an owner the copy runs, and its sign-in page says what is missing.
    secrets: { required: (ours.secrets.required as string[]).filter(has) },
  };
  hands.write(CONFIG, `${JSON.stringify(settings, null, 2)}\n`);
  hands.say(`Building the copy for ${site}.`);
  const config = await buildFor(hands, site, { name, account }, AGAIN);

  const said = `Read what Wrangler says above, then ${AGAIN}.`;
  // Cloudflare keeps the way back. Nobody should have to work out the minute from a log.
  if (!first) hands.say(`If this version breaks the database ${db.name}, Cloudflare can take it back to ${new Date().toISOString()}: https://developers.cloudflare.com/d1/reference/time-travel/`);
  if (!(await hands.wrangler(["d1", "migrations", "apply", "DB", "--remote", "-c", CONFIG], { account, show: true })).ok) stop(`The database did not get its tables, and nothing was deployed. ${said}`);
  try {
    if (Object.keys(added).length) hands.write(SECRETS, JSON.stringify(added));
    if (!(await hands.wrangler(["deploy", ...(Object.keys(added).length ? ["--secrets-file", SECRETS] : []), "-c", config], { account, show: true })).ok) stop(`The deploy stopped. ${said}`);
  } finally {
    if (hands.read(SECRETS)) hands.write(SECRETS, ""); // The build may keep files for the next one.
  }

  const { shut } = await look(hands, site);
  if (shut) shutOut(hands, name, site, shut, AGAIN);
  hands.say(`\nYour copy runs at ${site}`);
  const missing = TYPED.filter((key) => !has(key) && (first || key === "OPS_ROOT_EMAIL"));
  if (missing.length) hands.say(`Nobody can sign in yet. Open Workers & Pages > ${name} > Settings > Variables and Secrets, and add ${missing.join(" and ")} as secrets. The page ${site}/docs/your-own-copy#button says what they are.`);
  else if (first) hands.say(`Sign in at ${site}/signin with the email address and the setup password that you gave Cloudflare. The password works once.`);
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
const FREE = [":!.github", ":!README.md"];

/**
 * What the person adds to their repo once. GitHub lets no workflow change a workflow, so this one stays as it is for years. It holds as little as it can: the steps are `update` in the newest version.
 * The wait stands here and not in `update`, because nothing of a version may run before it is over. GitHub sets the time of a release, and locks the tag of an immutable one. The date of a commit is whatever its author says.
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
          if [ "$GITHUB_EVENT_NAME" = schedule ] && ! grep -qiE '^ *"AUTO_UPDATE": *"(${YES})"' ${SETTINGS}; then echo "Automatic updates are off."; exit 0; fi
          tag=$(git ls-remote --tags --refs --sort=-v:refname ${repo}.git | grep -oE 'v[0-9]+\\.[0-9]+\\.[0-9]+$' | head -n 1)
          if [ "$GITHUB_EVENT_NAME" = schedule ]; then
            old=$(curl -fsS -H "Authorization: Bearer $GITHUB_TOKEN" "https://api.github.com/repos/${new URL(repo).pathname.slice(1)}/releases/tags/$tag" | jq '.immutable and (.draft or .prerelease | not) and (.published_at | fromdate) < now - ${WAITS_DAYS * 86_400}')
            if [ "$old" != true ]; then echo "Version $tag waits until its release is ${WAITS_DAYS} days old and locked."; exit 0; fi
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
  /** Puts the files of the new version in place of the old ones. The .github folder belongs to the person. */
  replace(): void;
  write(file: string, text: string): void;
  /** When the new version was made, in milliseconds, as its commit says. The workflow of version 0.1.1 and before has no other wait. */
  made: number;
};
const partsOf = (json: string) => z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }).parse(JSON.parse(json)).version.split(".").map(Number) as [number, number, number];

/** Brings the newest version into the repo of a copy, and waits until Cloudflare has built it. `env` is that of GitHub. */
export async function update(repo: Repo, env: Env) {
  const { git, say } = repo;
  const [now, was] = [partsOf(repo.fresh("package.json")), partsOf(git("show", "HEAD:package.json"))];
  const before = git("show", `HEAD:${SETTINGS}`);
  const version = now.join(".");
  const step = now.map((part, i) => part - was[i]!).find((part) => part !== 0) ?? 0;
  if (step < 0) return say(`This copy is newer than version ${version}. Nothing to do.`);
  if (env.GITHUB_EVENT_NAME === "schedule") {
    const byHand = 'Open Actions in this repo, choose "Update ScoreRoost" and press Run workflow. To stop the updates at night, set AUTO_UPDATE in wrangler.jsonc to "off".';
    if (step === 0) return say(`This copy has the newest version, ${version}.`);
    if (Date.now() < repo.made + WAITS_DAYS * 86_400_000) return say(`Version ${version} is newer. It is less than ${WAITS_DAYS} days old, so it waits.`);
    if (now[0] > was[0]) stop(`Version ${version} is a big one, and it can need something from you. Nothing was changed. Read what is new at ${REPO}, then start it yourself. ${byHand}`);
    // The first commit is that of Cloudflare's form.
    const since = git("log", "-1", "--format=%H", "--fixed-strings", `--author=<${BY}>`).trim() || git("rev-list", "--max-parents=0", "HEAD").trim().split("\n").at(-1)!;
    const changed = git("diff", "--name-only", since, "HEAD", "--", ".", ...FREE, `:!${SETTINGS}`).trim().split("\n").filter(Boolean);
    // Only what `kept` takes along survives.
    if (!isDeepStrictEqual(readJsonc(kept(git("show", `${since}:${SETTINGS}`), before)), readJsonc(before))) changed.push(SETTINGS);
    if (changed.length) stop(`You changed ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? ` and ${changed.length - 5} more` : ""}, and an update would overwrite that. So version ${version} was not put in. If you don't need the change, start the update yourself. ${byHand}`);
  }
  repo.replace();
  repo.write(SETTINGS, kept(repo.fresh(SETTINGS), before));
  git("add", "-A");
  if (!git("diff", "--cached", "--name-only").trim()) return say(`This copy has the newest version, ${version}.`);
  git("-c", "user.name=ScoreRoost update", "-c", `user.email=${BY}`, "commit", "-qm", `Update ScoreRoost to ${version}`);
  git("push", "-q");
  say(`Version ${version} is in your repo. Cloudflare builds it now.`);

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
  if (build!.conclusion !== "success") stop(`Cloudflare did not finish the build of version ${version}. When it stops before the deploy, your copy goes on with the version before. The log says why: ${build!.html_url ?? "open your Worker and then Deployments"}`);
  say(`Cloudflare has built version ${version}, and your copy runs it.`);
}

/** The repo of a copy in this folder, with this code as the new version. */
export async function repoIn(folder: string, hands: Hands): Promise<Repo> {
  const [{ execFileSync }, { cpSync, writeFileSync }] = await Promise.all([import("node:child_process"), import("node:fs")]);
  const root = join(import.meta.dirname, "..");
  const git = (cwd: string) => (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "inherit"] });
  const [own, ours] = [git(folder), git(root)];
  return {
    ...hands,
    git: own,
    fresh: (file) => hands.read(file) ?? stop(`${file} is not in the new version.`),
    replace() {
      own("rm", "-rq", "--", ".", ":!.github");
      for (const file of ours("ls-files", "-z", "--", ".", ":!.github").split("\0").filter(Boolean)) cpSync(join(root, file), join(folder, file));
    },
    write: (file, text) => writeFileSync(join(folder, file), text),
    made: Number(ours("log", "-1", "--format=%ct")) * 1000,
  };
}

/** The page of GitHub that adds this file. Nothing for a copy that has it, for a repo elsewhere, and as long as our own code has no public address. */
export function updateLink(hands: Pick<Hands, "read">, branch = "main", repo: string = REPO) {
  // The address of the clone can carry a token, and only the name of the repo goes on.
  const own = /^\s*url = (?:https:\/\/(?:[^@/\s]*@)?github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/m.exec(hands.read(".git/config") ?? "")?.[1];
  if (!repo || !own || repo.endsWith(`/${own}`) || hands.read(WORKFLOW) !== undefined) return undefined;
  return `https://github.com/${own}/new/${branch.split("/").map(encodeURIComponent).join("/")}?${new URLSearchParams({ filename: WORKFLOW, value: updateWorkflow(repo) })}`;
}

/** The new wrangler.jsonc with the values of this copy from the old one. Its notes stay, because only the values change. */
export function kept(fresh: string, before: string) {
  const old = readJsonc(before);
  let text = fresh;
  const put = (where: RegExp, value: unknown) => {
    if (typeof value === "string") text = text.replace(where, (_, front: string) => front + JSON.stringify(value));
  };
  put(/^(\s*"name": )"[^"]*"/m, old.name);
  // The public file never has this line. `accountOf` asks some people to add it, and without it their next build would stop.
  const own = accountId.safeParse(old.account_id);
  if (own.success && !readJsonc(fresh).account_id) text = text.replace(/^\s*"name": .*\n/m, (line) => `${line}  "account_id": "${own.data}",\n`);
  for (const key of ["database_name", "database_id"]) put(new RegExp(`("${key}": )"[^"]*"`), old.d1_databases?.[0]?.[key]);
  for (const { binding, bucket_name } of old.r2_buckets ?? []) if (/^\w+$/.test(binding)) put(new RegExp(`("binding": "${binding}", "bucket_name": )"[^"]*"`), bucket_name);
  // In the public copy these stand behind two slashes until somebody uses one.
  for (const key of ["AUTO_UPDATE", "AUTH_ORIGIN", "MAIL_FROM", "PLAYER_MAIL_FROM", "SIGN_IN"]) put(new RegExp(`(?:// )?("${key}": )"[^"]*"`), old.vars?.[key]);
  return text;
}

if (import.meta.main) {
  const hands = await realHands(join(import.meta.dirname, ".."));
  const [command, file] = process.argv.slice(2);
  try {
    if (command === undefined) await deploy(hands, process.env);
    else if (command === "update" && file) {
      await update(await repoIn(file, hands), process.env);
    } else if (command === "keep" && file) {
      // The workflow of version 0.1.0 brings the files in by itself and then calls this. It stays, because no update can change a workflow.
      const { readFileSync, writeFileSync } = await import("node:fs");
      writeFileSync(join(import.meta.dirname, "..", SETTINGS), kept(hands.read(SETTINGS) ?? stop(`${SETTINGS} is gone.`), readFileSync(file, "utf8")));
    } else stop("Use `bun scripts/button.ts`, or `bun scripts/button.ts update <folder>`.");
  } catch (error) {
    console.error(error instanceof Stop ? `\n${error.message}` : `\nThis stopped at something unexpected: ${(error as Error).message.split("\n")[0]}`);
    process.exit(1);
  }
}
