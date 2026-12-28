import { readFileSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { shown, versionHere } from "./scripts/version";

/** `vite dev` does not read public/_redirects. The pages of the app are its rules to "/". */
const appPages: Plugin = {
  name: "app-pages",
  configureServer({ middlewares }) {
    const pages = readFileSync("public/_redirects", "utf8").split("\n").flatMap((line) => (line.endsWith(" / 200") ? [new RegExp(`^${line.split(" ")[0]!.replace("*", "[^?]*")}(\\?|$)`)] : []));
    pages.push(/^\/kit(\?|$)/); // Every control side by side, src/kit-page.tsx. Only here: no build holds it, so _redirects does not name it.
    middlewares.use((req, _res, next) => {
      if (pages.some((page) => page.test(req.url!))) req.url = req.originalUrl = "/";
      next();
    });
  },
};

/** Only the owner gets assets/ops-* (worker/app.ts). A build that puts code of the desk into any other file stops here. */
const deskAlone: Plugin = {
  name: "desk-alone",
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) {
      const part = file.type === "chunk" && !/(^|\/)ops-[^/]*$/.test(file.fileName) && file.moduleIds.find((id) => /\/src\/ops[./]/.test(id));
      if (part) this.error(`${part} is code of the ops desk, and ${file.fileName} is public. Import it only from src/ops.tsx, and not with import().`);
    }
  },
};

/** Set by scripts/install.ts: the build is for a copy in somebody else's account, and takes the settings of that copy. */
const isCopy = !!process.env.COPY_SITE;

/** For this machine. Wrangler takes a value of .dev.vars only when wrangler.app.jsonc has its name, and the public copy has none of these there. */
const LOCAL = { AUTH_ORIGIN: "", MCP_URL: "", MAIL_FROM: "", PLAYER_MAIL_FROM: "", SIGN_IN: "codes", ACCESS_TEAM: "", ACCESS_AUD: "", SETUP_PASSWORD: "" };

// `remoteBindings: false`: the AI model has no local form, and `vite dev` must never ask the real one in our account.
export default defineConfig(async ({ command }) => ({
  define: { __APP_VERSION__: JSON.stringify(shown((await versionHere()) ?? "dev")) }, // At the end of the rail, src/shell.tsx.
  plugins: [appPages, deskAlone, react(), cloudflare(isCopy ? { configPath: "wrangler.install.json" } : { configPath: "wrangler.app.jsonc", ...(command === "serve" && { remoteBindings: false, config: ({ vars }) => ({ vars: { ...LOCAL, ...vars } }) }) })],
  build: { license: { fileName: "licenses.txt" } }, // What the app is made of. Each licence asks for its text in every copy.
  server: { host: "127.0.0.1", port: 45599, strictPort: true },
}));
