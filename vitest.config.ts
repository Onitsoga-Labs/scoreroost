import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { Response, fetch } from "miniflare";
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __APP_VERSION__: '"dev"' }, // In a build it is the real one: vite.config.ts.
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.app.jsonc" },
      remoteBindings: false,
      miniflare: {
        // No test reaches outside. Only the program beside the tests answers, on this machine: test/node.ts. Every other address gets an error.
        outboundService: (request) => (new URL(request.url).hostname === "127.0.0.1" ? fetch(request) : new Response("No test reaches outside.", { status: 502 })),
        workerLoaders: { LOADER: {} }, // wrangler.app.jsonc has none: it is off until the owner of a copy turns it on.
        bindings: {
          MIGRATIONS: await readD1Migrations("./migrations"),
          PLAYER_HASH_KEY: "only-for-tests-and-long-enough-for-it",
          PLAYER_SECRET_KEY: "another-one-for-tests-and-long-enough",
          BETTER_AUTH_SECRET: "only-for-tests-and-long-enough-for-it",
          OPS_ROOT_EMAIL: "owner@scoreroost.test",
          AUTH_ORIGIN: "https://scoreroost.test",
          MCP_URL: "https://mcp.scoreroost.test/mcp", // Another host, as it will be with the domain.
          MAIL_FROM: "sign-in@scoreroost.test",
          SIGN_IN: "codes",
          ACCESS_TEAM: "",
          ACCESS_AUD: "",
        },
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    // The tests run in workerd, which starts no program. This one answers from Node beside it: test/copies.test.ts and test/license.test.ts.
    globalSetup: ["./test/node.ts"],
    // The files share one runtime. In parallel, another project of ours lost files in the middle of a run and still read "passed".
    fileParallelism: false,
    // With this cache, each file after the first gets all code of the files before in one message, and the runtime stops at 32 MB. Every file then fails with "Worker exited unexpectedly".
    fsModuleCache: false,
    // Without this line, a late log from a Durable Object can keep the run open for ever.
    disableConsoleIntercept: true,
    // GitHub's machine is much slower than ours. The usual 5 seconds stopped sound tests there, and 30 did too. A test that was stopped goes on beside the next one and breaks it.
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // Without this line, a test that reads our style files gets empty texts.
    css: true,
  },
});
