import { createHash } from "node:crypto";
import { type Asked, type Left, type Wrong, readLeave, readRules, size } from "./ask-rules";
import { MODULE } from "./numbers";

/**
 * A small module of the developer that judges the matches with `referee: "rules"` inside this copy, in place of their server. It runs in a Worker of its own (Cloudflare calls it a Dynamic Worker), which has no network, no binding, no secret and no cache of ours.
 * It gets the same questions as the server (live-room/rules.ts) and its answers are read by the same code (ask-rules.ts). Only text crosses over, in both directions.
 * The module is private to its developer: no answer, no log and no agent ever gets its code or the text of an error in it.
 */

/** What runs around it. A call that throws gives null, and one without an answer an empty text. */
const HOST = {
  "host.js": `import { WorkerEntrypoint } from "cloudflare:workers";
import "./shut.js";
import rules from "./rules.js";
export default class extends WorkerEntrypoint {
  there() { return typeof rules === "function"; }
  async ask(text) {
    try { return JSON.stringify(await rules(JSON.parse(text))) ?? ""; } catch { return null; }
  }
}`,
  "shut.js": "delete globalThis.caches;", // Before the module loads. Two matches must not leave anything for each other there.
};
type Host = { there(): Promise<unknown>; ask(text: string): Promise<unknown> };
const RUNS = { compatibilityDate: "2026-12-15", limits: { cpuMs: MODULE.cpu, subRequests: 0 }, env: {}, globalOutbound: null };

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const AROUND = hash(JSON.stringify([HOST, RUNS])).slice(0, 16);
/** Cloudflare keeps what it loaded under this name, also when the code is another one. So the code, all that is around it and the app are in it: two apps with the same module share nothing. */
export const moduleId = (app: string, version: string) => `${app}:${version}:${AROUND}`;

/** How often the code of a name could not be read. The runtime keeps a load that failed and never asks again, so the next try needs another name. Only in memory: a new process has loaded nothing yet. */
const failed = new Map<string, number>();

/** One version of the module of one app. `code` is only called when Cloudflare does not have it any more. */
export type Module = { app: string; hash: string; code: () => string | Promise<string> };

/** Asks it, and waits only so long. Null: it threw, does not load or did not answer in time. Why stands nowhere, because it can quote the module. */
async function call<Said>(env: Env, { app, hash, code }: Module, run: (host: Host) => Promise<Said>): Promise<{ said: Said } | null> {
  if (!env.LOADER) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => void (timer = setTimeout(done, MODULE.seconds * 1000, null)));
  try {
    const id = moduleId(app, hash);
    const tries = failed.get(id) ?? 0;
    const read = async () => {
      try {
        return await code();
      } catch (error) {
        failed.set(id, tries + 1);
        throw error;
      }
    };
    const worker = env.LOADER.get(tries ? `${id}:${tries}` : id, async () => ({ ...RUNS, mainModule: "host.js", modules: { ...HOST, "rules.js": await read() } }));
    return await Promise.race([run(worker.getEntrypoint() as unknown as Host).then((said) => ({ said })), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether it loads and has a function to ask. So a move that breaks it is told from a module that does not run at all. */
export const isModuleThere = async (env: Env, module: Module) => (await call(env, module, (host) => host.there()))?.said === true;

async function ask<Answer>(env: Env, module: Module, question: object, most: number, read: (text: string) => { answer: Answer } | { because: string }): Promise<{ answer: Answer } | Wrong> {
  const text = JSON.stringify(question);
  const answered = await call(env, module, (host) => host.ask(text));
  const wrong = (because: string) => ({ because, status: null });
  if (!answered) return wrong("no_answer");
  const { said } = answered;
  if (typeof said !== "string") return wrong("threw");
  if (Buffer.byteLength(said) > most) return wrong("too_large");
  const answer = read(said);
  return "because" in answer ? wrong(answer.because) : answer;
}

export const askModule = (env: Env, module: Module, question: object): Promise<Asked> =>
  ask(env, module, { type: "room.move", ...question }, MODULE.bytes.state + MODULE.bytes.answer, (text) => {
    const read = readRules(text, MODULE.bytes);
    // The state is counted apart from the rest.
    return "answer" in read && Buffer.byteLength(text) - ("state" in read.answer ? size(read.answer.state) : 0) > MODULE.bytes.answer ? { because: "too_large" } : read;
  });
export const askModuleToLeave = (env: Env, module: Module, question: object): Promise<Left> => ask(env, module, { type: "room.stand_in", ...question }, MODULE.bytes.answer, readLeave);
