/**
 * Starts the built app the way Cloudflare does before it takes a deploy: with the settings and the secrets, and without a database, a bucket or any other store.
 * A program that touches one of them while it loads stops the deploy there, and no other test of ours sees that, because each of them has its stores. Run it after the build.
 *
 *   bun scripts/starts.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

// The build names its folder after the Worker, and leaves the way to it here.
const folder = join(".wrangler/deploy", JSON.parse(readFileSync(".wrangler/deploy/config.json", "utf8")).configPath, "..");
const { main, vars, secrets, compatibility_date, compatibility_flags } = JSON.parse(readFileSync(`${folder}/wrangler.json`, "utf8"));
// The one that starts comes first.
const files = [main, ...readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => /\.(js|txt)$/.test(file) && file !== main)];
const app = new Miniflare(convertV4MiniflareOptions({
  modulesRoot: folder,
  modules: files.map((file) => ({ type: file.endsWith(".js") ? ("ESModule" as const) : ("Text" as const), path: `${folder}/${file}` })),
  compatibilityDate: compatibility_date,
  compatibilityFlags: compatibility_flags,
  bindings: { ...vars, AUTH_ORIGIN: "https://scores.example.com", MCP_URL: "https://scores.example.com/mcp", ...Object.fromEntries(secrets.required.map((name: string) => [name, "made-up-".repeat(5)])) },
}));
try {
  await app.ready;
  console.log("The app starts without its stores.");
} catch (error) {
  console.error(`The app does not start without its stores, so Cloudflare would refuse the deploy: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await app.dispose().catch(() => {});
}
