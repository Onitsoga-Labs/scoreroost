import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";
import { realHands } from "../scripts/install";
import { pathsIn } from "../scripts/secret-scan";
import { LOADER } from "../site/load-copy";

declare module "vitest" {
  interface ProvidedContext {
    loader: string;
  }
}
/** What the program did: its words when it failed, and every table of the database. */
export type Loaded = { failed: string | null; tables: Record<string, Record<string, unknown>[]> };

const run = promisify(execFile);

/** Runs the program of the docs on a file, as a reader would: in Node, into a database that is not there yet. */
async function load(text: string): Promise<Loaded> {
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  try {
    await Promise.all([writeFile(join(folder, "load.mjs"), LOADER), writeFile(join(folder, "export.ndjson"), text)]);
    const failed = await run("node", ["load.mjs", "export.ndjson", "players.db"], { cwd: folder }).then(() => null, ({ stderr }) => String(stderr));
    const db = new DatabaseSync(join(folder, "players.db"));
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name as string);
    const tables = Object.fromEntries(names.map((name) => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
    db.close();
    return { failed, tables };
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** What the script of the seller printed for each try, and the throwaway key that it must never print. */
export type Sold = { key: string; mode: number; said: Record<string, { code: number; out: string }> };

/** The script of the seller on its command line: scripts/license.ts. */
async function sell(): Promise<Sold> {
  const repo = join(import.meta.dirname, "..");
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  const [file, inside] = [join(folder, "k.pem"), "..only-for-a-test.pem"];
  const said: Sold["said"] = {};
  const attempt = async (name: string, args: string[], input = "") => {
    const going = run("bun", [join(repo, "scripts/license.ts"), ...args]);
    going.child.stdin!.on("error", () => {}).end(input); // A run that refuses its arguments never reads it.
    said[name] = await going.then(({ stdout, stderr }) => ({ code: 0, out: stdout + stderr }), ({ code, stdout, stderr }) => ({ code, out: stdout + stderr }));
  };
  try {
    await symlink(repo, join(folder, "link"));
    await attempt("new key", ["new-key", "r1", file]);
    const pem = await readFile(file, "utf8");
    const key = pem.split("\n")[1]!;
    await attempt("same file", ["new-key", "r1", file]);
    await attempt("two dots", ["new-key", "r1", join(repo, inside)]);
    await attempt("link", ["new-key", "r1", join(folder, "link", inside)]);
    await attempt("key as argument", ["make", "--key", "r1", pem], pem);
    await attempt("line as argument", ["make", "--key", "r1", key], pem);
    await attempt("key as option", ["make", "--order", pem], pem);
    await attempt("key as file", ["new-key", "r1", join(folder, key, "x")]);
    return { key, mode: (await stat(file)).mode & 0o777, said };
  } finally {
    await Promise.all([rm(folder, { recursive: true }), rm(join(repo, inside), { force: true })]);
  }
}

/** What the installed Wrangler says about each of these settings files, or null when it takes one. It only reads the file, and needs no network. */
async function settingsRead(texts: string[]) {
  const { unstable_readConfig } = await import("wrangler");
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  const config = join(folder, "wrangler.install.json");
  try {
    const said: (string | null)[] = [];
    for (const text of texts) {
      await writeFile(config, text);
      try {
        unstable_readConfig({ config }, { hideWarnings: true });
        said.push(null);
      } catch (error) {
        said.push((error as Error).message);
      }
    }
    return said;
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** What the script of the guide printed in each of its ways, and the key that it stored. `none`: what it said where there is no repository. */
export type Made = Record<"file" | "run", { said: string; key: string }> & { none: string };

/** The script of the guide that makes a key, run as a reader would: by Node, in a new folder where git ignores .env. */
async function makeKey(script: string): Promise<Made> {
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  const node = async (...args: string[]) => {
    const { stdout, stderr } = await run("node", ["make-key.mjs", ...args], { cwd: folder });
    return stdout + stderr;
  };
  try {
    await Promise.all([writeFile(join(folder, "make-key.mjs"), script), writeFile(join(folder, ".gitignore"), ".env\n")]);
    const none = await node("file", ".env", "SCOREROOST_KEY").then(() => "It stored a key.", ({ stderr }: { stderr: string }) => stderr);
    await run("git", ["init", "-q"], { cwd: folder });
    const file = await node("file", ".env", "SCOREROOST_KEY");
    // The command of a secret store reads the key from its input. This one writes it into a file.
    const piped = await node("run", "node", "-e", "process.stdin.pipe(require('node:fs').createWriteStream('stored'))");
    const stored = /^SCOREROOST_KEY=(.*)$/m.exec(await readFile(join(folder, ".env"), "utf8"))![1]!;
    return { none, file: { said: file, key: stored }, run: { said: piped, key: await readFile(join(folder, "stored"), "utf8") } };
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** The paths of a small repo with one file that git has, one that git does not know, one that it ignores, and one that was deleted without a word to git. */
async function smallRepo() {
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  try {
    await mkdir(join(folder, "test"));
    await Promise.all([[".gitignore", "test/hidden.ts"], ["test/known.ts", "1"], ["test/gone.ts", "2"]].map(([file, text]) => writeFile(join(folder, file!), text!)));
    await run("git", ["init", "-q"], { cwd: folder });
    await run("git", ["add", "."], { cwd: folder });
    await rm(join(folder, "test/gone.ts"));
    await Promise.all(["test/export.json", "test/hidden.ts", "notes.md"].map((file) => writeFile(join(folder, file), "3")));
    return await pathsIn(folder);
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** A line that must not show, typed at the real hands in a terminal of its own: what the script got, and all that the screen had. */
async function hiddenLine() {
  const typist = `
let screen = "", sent = false;
const child = Bun.spawn(["bun", "-e", 'import { realHands } from "./scripts/install.ts"; await Bun.write(process.env.GOT, (await realHands(".")).hidden("Paste:") ?? "nothing");'], { terminal: { data(terminal, data) {
  screen += Buffer.from(data).toString();
  if (sent || !screen.includes("Paste:")) return;
  sent = true;
  terminal.write("made-up-tokex\\x7fn\\r");
} } });
await child.exited;
console.log(JSON.stringify({ got: await Bun.file(process.env.GOT).text(), screen }));`;
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  try {
    return JSON.parse((await run("bun", ["-e", typist], { cwd: join(import.meta.dirname, ".."), env: { ...process.env, GOT: join(folder, "got") }, timeout: 20_000 })).stdout) as { got: string; screen: string };
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** What the real hands of scripts/install.ts do with files, with a redirect and with a program, in a folder that has a Wrangler of its own. That one knows nothing of Cloudflare. */
async function handsAtWork(away: string) {
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  try {
    const wrangler = join(folder, "node_modules/.bin/wrangler");
    await mkdir(join(folder, "node_modules/.bin"), { recursive: true });
    await writeFile(wrangler, `#!/usr/bin/env node
const { CLOUDFLARE_ACCOUNT_ID: account, PLAYER_HASH_KEY: key = "none", PLAYER_SECRET_KEY: later = "none", WRANGLER_OUTPUT_FILE_PATH: file } = process.env;
require("node:fs").writeFileSync(file, '{"type":"wrangler-session"}\\n{"type":"deploy","targets":["https://x.y.workers.dev"]}\\n');
console.log(JSON.stringify({ account, args: process.argv.slice(2), key, later }));`);
    await chmod(wrangler, 0o755);
    const hands = await realHands(folder);
    await writeFile(join(folder, "install.json.new"), "left by a run that was cut off", { mode: 0o644 });
    hands.write("secrets.env", "first", true);
    for (const file of ["install.json", "wrangler.install.json"]) for (const text of ["one", "two"]) hands.write(file, text);
    let again = "";
    try {
      hands.write("secrets.env", "second", true);
    } catch (error) {
      again = (error as { code: string }).code;
    }
    const modes = Object.fromEntries(await Promise.all(["secrets.env", "install.json", "wrangler.install.json"].map(async (file) => [file, ((await stat(join(folder, file))).mode & 0o777).toString(8)])));
    const answers = [await hands.fetch(away), await hands.fetch("http://127.0.0.1:1/")].map((res) => res && [res.status, res.headers.get("Location")]);
    const shell: NodeJS.Dict<string> = process.env;
    shell.PLAYER_HASH_KEY = shell.PLAYER_SECRET_KEY = "from the shell";
    const { ok, out, targets } = await hands.wrangler(["pretend", "two words", "$HOME;`id`"], { account: "1".repeat(32) });
    delete shell.PLAYER_HASH_KEY;
    delete shell.PLAYER_SECRET_KEY;
    return { modes, answers, twice: [again, await readFile(join(folder, "secrets.env"), "utf8")], seen: { ok, targets, ...JSON.parse(out) }, line: await hiddenLine() };
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** What the shell of the update workflow did in each case: its words, and which files it ran. */
export type Nights = Record<string, { code: number; out: string; ran: string }>;

/**
 * The shell part of the workflow, run by a real bash with real Git. The public repo is a folder that has the tags v9.998 and v9.999, and a branch of the same name with other files.
 * `curl` and `bun` are pretended: one gives the releases that GitHub would, and the other says from which files it was started.
 */
async function updateNights({ script, repo }: { script: string; repo: string }): Promise<Nights> {
  const folder = await mkdtemp(join(tmpdir(), "scoreroost-"));
  const git = (cwd: string, ...args: string[]) => run("git", ["-c", "user.name=t", "-c", "user.email=t@t.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd });
  try {
    const [source, copy, bin] = [join(folder, "source.git"), join(folder, "copy"), join(folder, "bin")];
    await Promise.all([source, copy, bin].map((one) => mkdir(one)));
    await git(source, "init", "-q", "-b", "main");
    for (const [kind, name, version] of [["tag", "before", "v9.998"], ["tag", "good", "v9.999"], ["branch", "evil", "v9.999"]] as const) {
      await writeFile(join(source, "which"), name);
      await git(source, "add", ".");
      await git(source, "commit", "-qm", name);
      await git(source, kind, version);
    }
    const usual = '{\n  "vars": {\n    "AUTO_UPDATE": "on"\n  }\n}\n';
    await writeFile(join(bin, "curl"), '#!/bin/sh\n[ -n "$RELEASE" ] || exit 22\nprintf %s "$RELEASE"\n');
    await writeFile(join(bin, "bun"), '#!/bin/sh\necho "$1 $(cat which)" >> "$RAN"\n');
    await Promise.all(["curl", "bun"].map((name) => chmod(join(bin, name), 0o755)));
    const release = (days: number, more = {}) => JSON.stringify({ tag_name: "v9.999", immutable: true, draft: false, prerelease: false, published_at: `${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19)}Z`, ...more });
    const before = release(3, { tag_name: "v9.998" });
    const nights: Nights = {};
    // GitHub's list. Old releases stand in it too, and what is no version of ours.
    for (const [name, event, given, settings = usual] of [
      ["old enough", "schedule", `[${before}, ${release(3)}, ${release(9, { tag_name: "v10.0" })}, ${release(9, { tag_name: "v2.500" })}]`],
      ["too new", "schedule", `[${release(1)}]`],
      ["one too new", "schedule", `[${release(1)}, ${before}]`],
      ["can still move", "schedule", `[${release(3, { immutable: false })}]`],
      ["a try", "schedule", `[${release(3, { prerelease: true })}]`],
      ["a draft", "schedule", `[${release(3, { draft: true, published_at: null })}]`],
      ["no release", "schedule", ""],
      ["by hand", "workflow_dispatch", ""],
      ["with tabs", "schedule", `[${release(3)}]`, '{\n\t"vars": {\n\t\t"AUTO_UPDATE" :\t"on"\n\t}\n}\n'],
      ["in one line", "schedule", `[${release(3)}]`, '{\n  "vars": { "MAIL_FROM": "", "AUTO_UPDATE": "on" }\n}\n'],
      ["commented out", "schedule", `[${release(3)}]`, '{\n  "vars": {\n    // "AUTO_UPDATE": "on"\n    "AUTO_UPDATE": "off" // "on": a new version comes by itself\n  }\n}\n'],
    ] as const) {
      const temp = join(folder, `temp ${name}`);
      await mkdir(temp);
      await writeFile(join(copy, "wrangler.jsonc"), settings);
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: folder, GITHUB_EVENT_NAME: event, GITHUB_WORKSPACE: copy, GITHUB_TOKEN: "made-up", RUNNER_TEMP: temp, RELEASE: given, RAN: join(temp, "ran") };
      const { code, out } = await run("bash", ["-e", "-c", script.replaceAll(`${repo}.git`, source)], { cwd: copy, env }).then(({ stdout, stderr }) => ({ code: 0, out: stdout + stderr }), ({ code, stdout, stderr }) => ({ code, out: stdout + stderr }));
      nights[name] = { code, out, ran: await readFile(env.RAN, "utf8").catch(() => "") };
    }
    return nights;
  } finally {
    await rm(folder, { recursive: true });
  }
}

export default async function setup({ provide }: TestProject) {
  const server = createServer(async (request, answer) => {
    if (request.url === "/hands") return void answer.end(JSON.stringify(await handsAtWork(`http://${request.headers.host}/away`).catch((error) => ({ failed: String(error) }))));
    if (request.url === "/repo") return void answer.end(JSON.stringify(await smallRepo().catch((error) => ({ failed: String(error) }))));
    if (request.url === "/away") return void answer.writeHead(302, { Location: "/login" }).end();
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    const text = Buffer.concat(parts).toString();
    if (request.url === "/make-key") return void answer.end(JSON.stringify(await makeKey(text).catch((error) => ({ failed: String(error) }))));
    if (request.url === "/seller") return void answer.end(JSON.stringify(await sell().catch((error) => ({ failed: String(error) }))));
    if (request.url === "/settings") return void answer.end(JSON.stringify(await settingsRead(JSON.parse(text)).catch((error) => [String(error)])));
    if (request.url === "/update") return void answer.end(JSON.stringify(await updateNights(JSON.parse(text)).catch((error) => ({ failed: String(error) }))));
    answer.end(JSON.stringify(await load(text).catch((error) => ({ failed: String(error), tables: {} }))));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  provide("loader", `http://127.0.0.1:${(server.address() as { port: number }).port}/`);
  return () => new Promise((done) => server.close(done));
}
