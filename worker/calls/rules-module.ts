import type { Context } from "hono";
import { hashOfCode } from "../app-object/rules-module";
import { noteChange } from "../changes";
import type { ModuleLine, RulesModule } from "../contract";
import { midnight, takeOne } from "../limit";
import { MODULE } from "../numbers";
import type { Reason } from "../reasons";
import { type Module, whatItCan } from "../rules-module";
import { rulesModuleSent } from "../schemas";
import { type Api, issuesOf, object, upTo } from "../wire";

/*
 * The module of the developer that judges matches in place of their server: worker/rules-module.ts. worker/v1.ts and worker/pages.ts share these, each behind its own gate.
 * No call gives the code back.
 */
type In = Pick<Context<Api>, "env"> & { var: { app: Api["Variables"]["app"] } };

/** One version of it, for a call that asks it something. The app gives its code only when Cloudflare has it no more. */
export const moduleIn = (c: In, hash: string): Module => ({
  app: c.var.app.id,
  hash,
  code: async () => {
    const code = await object(c).moduleCode(hash);
    if (code === null) throw new Error("This version of the module is gone.");
    return code;
  },
});

export const oneModule = upTo(MODULE.bytes.code);

export const readModule = async (c: In) => ({ possible: !!c.env.LOADER, module: await object(c).rulesModule() }) satisfies RulesModule;

/**
 * Saves a module that loads, with a line in the list of changes. The same one again changes nothing. It is only asked again what it can do while it runs no room, because this copy can have learned more since it came.
 * With `older=follow` in the address, module rooms with an older version go on with this one. The word is also said when the module is there already, because an answer can be lost between the two steps.
 */
export async function putModule(c: In & Pick<Context, "req">, who: Parameters<typeof noteChange>[1], file: ArrayBuffer): Promise<{ result: "same" | "saved"; module: ModuleLine } | { refused: Reason; issues?: ReturnType<typeof issuesOf> }> {
  const sent = rulesModuleSent.safeParse(c.req.query());
  if (!sent.success) return { refused: "bad_request", issues: issuesOf(sent.error) };
  const follows = sent.data.older === "follow";
  if (!c.env.LOADER) return { refused: "module_off" };
  let code: string;
  try {
    code = new TextDecoder("utf-8", { fatal: true }).decode(file);
  } catch {
    return { refused: "bad_module" };
  }
  const { id: app, room } = c.var.app;
  const hash = hashOfCode(code);
  const version = { app, hash, code: () => code };
  let now: ModuleLine | null = await object(c).rulesModule();
  if (now?.hash === hash) {
    const can = now.can.room ? null : await whatItCan(c.env, version);
    if (can?.room) {
      const said = await object(c).saveModule(code, can, room);
      if ("refused" in said) return said;
      now = said.module;
    }
    if (follows && !now.can.room) return { refused: "module_no_room" };
    if (follows) await object(c).followModule();
    return { result: "same", module: now };
  }
  if (!(await takeOne(`rules module ${app}`, MODULE.a_day, midnight()))) return { refused: "too_many_modules" };
  const can = await whatItCan(c.env, version);
  if (!can) return { refused: "bad_module" };
  if (follows && !can.room) return { refused: "module_no_room" };
  const said = await noteChange(c.env.DB, who, c.var.app, await object(c).saveModule(code, can, room), `rules_module.save ${hash.slice(0, 8)}`);
  if (follows && !("refused" in said)) await object(c).followModule();
  return said;
}

export const removeModule = async (c: In, who: Parameters<typeof noteChange>[1]) => {
  const said = await object(c).dropModule();
  return noteChange(c.env.DB, who, c.var.app, said, said.removed ? "rules_module.remove" : null);
};
