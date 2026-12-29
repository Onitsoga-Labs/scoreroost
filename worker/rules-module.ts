import { createHash } from "node:crypto";
import { z } from "zod";
import { type Asked, type Left, type Wrong, readLeave, readRules, size } from "./ask-rules";
import type { ModuleCan } from "./contract";
import type { Answer, Event } from "./module-room-shapes";
import { MODULE, MODULE_ROOMS } from "./numbers";
import type { Json } from "./schemas";

/**
 * A small module of the developer that judges the matches with `referee: "rules"` inside this copy, in place of their server. It runs in a Worker of its own (Cloudflare calls it a Dynamic Worker), which has no network, no binding, no secret and no cache of ours.
 * It can also run a whole room by itself, with its export `room`: module-room.ts.
 * As a judge it gets the same questions as the server (live-room/rules.ts) and its answers are read by the same code (ask-rules.ts). Only text crosses over, in both directions.
 * The module is private to its developer: no answer, no log and no agent ever gets its code or the text of an error in it.
 */

/** What runs around it. A call that throws gives null, and one without an answer an empty text. */
const HOST = {
  "host.js": `import { WorkerEntrypoint } from "cloudflare:workers";
import "./shut.js";
import * as game from "./rules.js";
const rules = game.default;
export default class extends WorkerEntrypoint {
  can() { return JSON.stringify({ judge: typeof rules === "function", room: typeof game.room === "function", rules: game.rules ?? null }); }
  async ask(text) {
    try { return JSON.stringify(await rules(JSON.parse(text))) ?? ""; } catch { return null; }
  }
  async room(text) {
    try { const { event, state, now } = JSON.parse(text); return JSON.stringify(await game.room(event, state, now)) ?? ""; } catch { return null; }
  }
}`,
  "shut.js": "delete globalThis.caches;", // Before the module loads. Two matches must not leave anything for each other there.
};
type Host = Record<"ask" | "room", (text: string) => Promise<unknown>> & { can(): Promise<unknown> };
const RUNS = { compatibilityDate: "2026-12-15", limits: { cpuMs: MODULE.cpu, subRequests: 0 }, env: {}, globalOutbound: null };

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const AROUND = hash(JSON.stringify([HOST, RUNS])).slice(0, 16);
/** Cloudflare keeps what it loaded under this name, also when the code is another one. So the code, all that is around it and the app are in it: two apps with the same module share nothing. */
export const moduleId = (app: string, version: string) => `${app}:${version}:${AROUND}`;

/** How often the code of a name could not be read. The runtime keeps a load that failed and never asks again, so the next try needs another name. Only in memory: a new process has loaded nothing yet. */
const failed = new Map<string, number>();

/** One version of the module of one app. `code` is only called when Cloudflare does not have it any more. */
export type Module = { app: string; hash: string; code: () => string | Promise<string> };

/** Asks it, and waits only so long. Null: it does not load, or was stopped. "late": it did not answer in time. Why stands nowhere, because it can quote the module. */
async function call<Said>(env: Env, { app, hash, code }: Module, run: (host: Host) => Promise<Said>): Promise<{ said: Said } | "late" | null> {
  if (!env.LOADER) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((done) => void (timer = setTimeout(done, MODULE.seconds * 1000, "late")));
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

const can = z.object({ judge: z.boolean(), room: z.boolean(), rules: z.string().min(1).max(MODULE_ROOMS.rules).nullable() }).refine(({ judge, room }) => judge || room);
/** What it can do. Null when it does not load, has no function to ask, or names its rules in another way than we take. */
export async function whatItCan(env: Env, module: Module): Promise<ModuleCan | null> {
  const answered = await call(env, module, (host) => host.can());
  try {
    return typeof answered === "object" && typeof answered?.said === "string" ? (can.safeParse(JSON.parse(answered.said)).data ?? null) : null;
  } catch {
    return null;
  }
}
/** Whether it loads and can judge. So a move that breaks it is told from a module that does not run at all. */
export const isModuleThere = async (env: Env, module: Module) => !!(await whatItCan(env, module))?.judge;

async function ask<Answer>(env: Env, module: Module, question: object, most: number, read: (text: string) => { answer: Answer } | { because: string }): Promise<{ answer: Answer } | Wrong> {
  const text = JSON.stringify(question);
  const answered = await call(env, module, (host) => host.ask(text));
  const wrong = (because: string) => ({ because, status: null });
  if (!answered || answered === "late") return wrong("no_answer");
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

/* ---- A room that the module runs alone: module-room.ts ---- */

const there = z.custom<Json>((value) => value !== undefined); // Whatever came out of `JSON.parse` is JSON.
const roomAnswer = z.object({
  state: there,
  send: z.array(z.tuple([z.string(), there])).optional(),
  // Browsers give a page these numbers only, and the others are for the browser itself.
  close: z.array(z.tuple([z.string(), z.union([z.literal(1000), z.int().min(3000).max(4999)])])).optional(),
  timer: z.number().nullable().optional(),
  result: there.optional(),
});

/** The answer to one event, or the name of what is wrong with it. One wrong field makes all of it wrong. To `asks` only `reply` counts. */
function readRoom(text: string, asks: boolean): { answer: Answer } | { because: string } {
  if (Buffer.byteLength(text) > MODULE.bytes.state + MODULE.bytes.answer) return { because: "too_large" };
  try {
    const said: unknown = JSON.parse(text);
    if (typeof said !== "object" || said === null) return { because: "not_json" };
    if (asks) {
      const { reply = null } = said as { reply?: Json };
      return size(reply) > MODULE_ROOMS.reply ? { because: "reply" } : { answer: { state: null, reply } };
    }
    const read = roomAnswer.safeParse(said);
    if (!read.success) return { because: read.error.issues[0]!.path.join(".") || "not_json" };
    const { state, ...rest } = read.data;
    if (size(state) > MODULE.bytes.state) return { because: "state" };
    return size(rest) > MODULE.bytes.answer ? { because: "too_large" } : { answer: { state, ...rest } };
  } catch {
    return { because: "not_json" }; // Also one that is too deep to read.
  }
}
/** Tells the module what happened in a room. `late`: it took too long, and what it says after that is thrown away. */
export async function askRoom(env: Env, module: Module, happened: { event: Event; state: Json; now: number }): Promise<{ answer: Answer } | { because: string; late?: true }> {
  const text = JSON.stringify(happened);
  const answered = await call(env, module, (host) => host.room(text));
  if (answered === "late") return { because: "no_answer", late: true };
  if (!answered) return { because: "no_answer" };
  return typeof answered.said === "string" ? readRoom(answered.said, happened.event.is === "asks") : { because: "threw" };
}
