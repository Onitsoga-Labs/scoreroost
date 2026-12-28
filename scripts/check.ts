import { exec } from "node:child_process";
import { availableParallelism } from "node:os";
import { promisify } from "node:util";

/**
 * Everything that must hold before a commit or a deploy. The parts do not depend on each other, so as many run at the same time as the machine has cores.
 * `bun run check 2/3` runs the second of three shares. GitHub gives each share a machine of its own (.github/workflows/check.yml), because one with two cores needed almost half an hour for all.
 */
const PARTS = [
  // The longest first. Six runtimes of their own. Inside one runtime the files still go one by one (vitest.config.ts).
  ...[1, 2, 3, 4, 5, 6].map((part) => `vitest run --shard=${part}/6`),
  "tsc",
  "tsc -p src",
  "bun scripts/secret-scan.ts",
  // The docs are written first, because vite copies public/ as it is. A dead link fails here. Then the build is scanned for what is private, and started as Cloudflare starts it before a deploy.
  "bun scripts/site.tsx && bunx vite build && bun scripts/scan-build.ts && bun scripts/starts.ts",
];

// A test that meets midnight counts on two days. GitHub's machine needs about 10 minutes, so it waits when a day (in UTC) ends sooner.
const left = 86_400_000 - (Date.now() % 86_400_000);
if (process.env.CI && left < 12 * 60_000) {
  console.log(`The day ends in ${Math.ceil(left / 60_000)} minutes. The check starts after that.`);
  await new Promise((done) => setTimeout(done, left + 5000));
}

const run = promisify(exec);
const [share = 1, of = 1] = (process.argv[2] ?? "1/1").split("/").map(Number);
const waiting = PARTS.filter((_, at) => at % of === share - 1); // Dealt out like cards.
if (!waiting.length) throw new Error(`There is no share ${process.argv[2]}`);
const failed: string[] = [];
async function worker() {
  for (let part = waiting.shift(); part; part = waiting.shift()) {
    try {
      const going = run(`bunx ${part}`, { maxBuffer: 1e8 });
      // GitHub stops a job that hangs. What was printed by then says how far each part came.
      if (process.env.CI) going.child.stdout!.on("data", (text) => process.stdout.write(text));
      const { stdout } = await going;
      console.log(`ok ${part} ${stdout.match(/Tests .*/)?.[0] ?? ""}`);
    } catch (error) {
      const { stdout, stderr } = error as { stdout: string; stderr: string };
      console.error(`FAILED ${part}\n${stdout}${stderr}`);
      failed.push(part);
    }
  }
}
// GitHub's machine for a private repo has two cores. All parts at once took as long there, and starved the tests that look at a clock.
await Promise.all(Array.from({ length: Math.max(2, availableParallelism()) }, worker));
process.exit(failed.length ? 1 : 0);
