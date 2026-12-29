/**
 * Starts the built app the way Cloudflare does before it takes a deploy: with the settings and the secrets, and without a database, a bucket or any other store.
 * A program that touches one of them while it loads stops the deploy there, and no other test of ours sees that, because each of them has its stores. Run it after the build.
 * It also stops when the start loads what only a sign-in or an agent needs: a machine that was asleep would answer each game later.
 * Then somebody signs in first, and leaves while the database is still silent. The next person must get as far as the database.
 *
 *   bun scripts/starts.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

// The build names its folder after the Worker, and leaves the way to it here.
const folder = join(".wrangler/deploy", JSON.parse(readFileSync(".wrangler/deploy/config.json", "utf8")).configPath, "..");
const { main, vars, secrets, compatibility_date, compatibility_flags } = JSON.parse(readFileSync(`${folder}/wrangler.json`, "utf8"));
// The one that starts comes first.
const files = [main, ...readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => /\.(js|txt)$/.test(file) && file !== main)];
/** What the first file imports by itself, and what those import. */
const atStart = new Set<string>();
const follow = (file: string) => {
  if (atStart.has(file)) return;
  atStart.add(file);
  for (const [, next] of readFileSync(join(folder, file), "utf8").matchAll(/^(?:import|export)\b[^;]*?["'](\.[^"']+\.js)["'];/gm)) if (files.includes(join(dirname(file), next!))) follow(join(dirname(file), next!));
};
follow(main);
for (const file of atStart)
  if (/^var betterAuth = |^var McpServer = |^class McpServer\b/m.test(readFileSync(join(folder, file), "utf8"))) throw new Error(`${file} loads with the start. Only "auth" in worker/auth.ts and the routes of /mcp may load the sign-in and the MCP server, with import().`);
const program = {
  name: "app",
  modulesRoot: folder,
  modules: files.map((file) => ({ type: file.endsWith(".js") ? ("ESModule" as const) : ("Text" as const), path: `${folder}/${file}` })),
  compatibilityDate: compatibility_date,
  compatibilityFlags: compatibility_flags,
  bindings: { ...vars, AUTH_ORIGIN: "https://scores.example.com", MCP_URL: "https://scores.example.com/mcp", ...Object.fromEntries(secrets.required.map((name: string) => [name, "made-up-".repeat(5)])) },
};
/** A database that never answers until it is told to, and counts how often the sign-in asked it. Our own log of errors (`ops_`) asks too, also after a failure. */
const silent = {
  name: "db",
  modules: true,
  compatibilityDate: compatibility_date,
  script: `
    import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers";
    let asked = 0, answers = false;
    class Statement extends RpcTarget {
      constructor(query) { super(); this.ours = query.includes("ops_"); }
      bind() { return this; }
      async all() { if (!this.ours) asked++; if (!answers) await new Promise((done) => setTimeout(done, 60_000)); return { success: true, results: [], meta: {} }; }
      run() { return this.all(); }
      async first() { await this.all(); return null; }
    }
    export class Db extends WorkerEntrypoint { prepare(query) { return new Statement(query); } }
    export default { fetch(request) { answers ||= new URL(request.url).pathname === "/answer"; return new Response(String(asked)); } };`,
};
async function starts() {
  const app = new Miniflare(convertV4MiniflareOptions(program));
  try {
    await app.ready;
  } catch (error) {
    throw new Error(`The app does not start without its stores, so Cloudflare would refuse the deploy: ${(error as Error).message}`);
  } finally {
    await app.dispose().catch(() => {});
  }
}
async function signsInAfterSomebodyLeft() {
  const app = new Miniflare(convertV4MiniflareOptions({ workers: [{ ...program, serviceBindings: { DB: { name: "db", entrypoint: "Db" } } }, silent], handleStructuredLogs: () => {} }));
  try {
    const url = await app.ready;
    const db = await app.getWorker("db");
    const asked = async (path = "") => Number(await (await db.fetch(`http://db.invalid/${path}`)).text());
    const until = async (so: () => Promise<boolean>) => {
      for (let i = 0; i < 400 && !(await so()); i++) await new Promise((done) => setTimeout(done, 25));
      return so();
    };
    // About one request in 60 fails inside Miniflare on a busy machine, before our program gets it. The answer then names a file of Miniflare, and the request goes out again.
    const me = async (signal?: AbortSignal) => {
      for (let i = 0; i < 20; i++) {
        const said = await fetch(new URL("/api/me", url), { signal, headers: { Host: "scores.example.com" } }).then((answer) => answer.text()).catch(() => "");
        if (!said.includes("/miniflare/dist/")) return;
      }
    };
    const leaves = new AbortController();
    const first = me(leaves.signal);
    if (!(await until(async () => (await asked()) > 0))) throw new Error("A page never asked the database, so this check says nothing: scripts/starts.ts.");
    leaves.abort();
    await first;
    const before = await asked("answer");
    await me();
    if (!(await until(async () => (await asked()) > before))) throw new Error("Somebody left while the sign-in was loading, and now nobody can sign in: worker/better-auth.ts must not wait for a store while it loads.");
  } finally {
    await app.dispose().catch(() => {});
  }
}
try {
  await starts();
  await signsInAfterSomebodyLeft();
  console.log("The app starts without its stores, and a sign-in that breaks off stops nobody else.");
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
