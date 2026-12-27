import { exec } from "node:child_process";
import { promisify } from "node:util";

/** Everything that must hold before a commit or a deploy. The parts do not depend on each other, so they run at the same time. */
const PARTS = [
  "tsc",
  "tsc -p src",
  "bun scripts/secret-scan.ts",
  // The docs are written first, because vite copies public/ as it is. A dead link fails here. Then the build is scanned for what is private.
  "bun scripts/site.tsx && bunx vite build && bun scripts/scan-build.ts",
  // Three runtimes of their own. Inside one runtime the files still go one by one (vitest.config.ts).
  "vitest run --shard=1/3",
  "vitest run --shard=2/3",
  "vitest run --shard=3/3",
];

const run = promisify(exec);
const failed = await Promise.all(
  PARTS.map(async (part) => {
    try {
      const { stdout } = await run(`bunx ${part}`, { maxBuffer: 1e8 });
      console.log(`ok ${part} ${stdout.match(/Tests .*/)?.[0] ?? ""}`);
    } catch (error) {
      const { stdout, stderr } = error as { stdout: string; stderr: string };
      console.error(`FAILED ${part}\n${stdout}${stderr}`);
      return part;
    }
  }),
);
process.exit(failed.some(Boolean) ? 1 : 0);
