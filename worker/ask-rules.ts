import { RULES } from "./numbers";
import { type LeaveAnswer, type RulesAnswer, leaveAnswers, rulesAnswers } from "./schemas";
import { type Hook, post } from "./webhooks";

/**
 * Asks the developer's server about a match with `referee: "rules"`: what is asked is in live-room/rules.ts. This is the one place where we read the answer of an address that a developer chose.
 * So it is read up to a size, only as JSON, and only the fields that we know. What was in it stands in no log and in no answer to a developer: they hear which field was wrong.
 * A module of the developer gets the same questions, and its answers are read here too: rules-module.ts.
 */

/** `because`: a field, or one of `no_answer`, `status`, `threw`, `too_large` and `not_json`. */
export type Wrong = { because: string; status: number | null };
export type Asked = { answer: RulesAnswer } | Wrong;
export type Left = { answer: LeaveAnswer } | Wrong;
type Read<Answer> = { answer: Answer } | { because: string };

/** The answer about a match, or the name of what is wrong with it. `most`: of a server or of a module. */
export const readRules = (text: string, most: { state: number; view: number }): Read<RulesAnswer> =>
  parsed(text, (said) => {
    const form = (["no", "void", "result"] as const).find((name) => name in said) ?? "turn";
    const read = rulesAnswers[form].safeParse(said);
    if (!read.success) return read.error.issues[0]!.path.join(".") || form;
    const answer = read.data as RulesAnswer;
    if ("state" in answer && size(answer.state) > most.state) return "state";
    if ("turn" in answer || "result" in answer) if ([answer.view, ...Object.values(answer.views ?? {})].some((view) => size(view) > most.view)) return answer.view === undefined ? "views" : "view";
    return { answer };
  });
/** The same about what a player leaves behind for others to play against, before it is saved: a game can send anything. */
export const readLeave = (text: string): Read<LeaveAnswer> =>
  parsed(text, (said) => {
    const form = "no" in said ? "no" : "ok";
    const read = leaveAnswers[form].safeParse(said);
    return read.success ? { answer: read.data } : String(read.error.issues[0]!.path[0] ?? form);
  });
/** `read` gives the answer, or the name of the field that is wrong. */
function parsed<Answer>(text: string, read: (said: object) => { answer: Answer } | string): Read<Answer> {
  try {
    const said: unknown = JSON.parse(text);
    const answer = typeof said === "object" && said !== null ? read(said) : "not_json";
    return typeof answer === "string" ? { because: answer } : answer;
  } catch {
    return { because: "not_json" }; // Also one that is too deep to read.
  }
}

export const askRules = (env: Env, app: string, hook: Hook, question: object, seconds: number): Promise<Asked> => ask(env, app, hook, { type: "room.move", ...question }, seconds, (text) => readRules(text, RULES.bytes));
export const askToLeave = (env: Env, app: string, hook: Hook, question: object): Promise<Left> => ask(env, app, hook, { type: "room.stand_in", ...question }, RULES.seconds.usual, readLeave);

async function ask<Answer>(env: Env, app: string, hook: Hook, question: object, seconds: number, read: (text: string) => Read<Answer>): Promise<{ answer: Answer } | Wrong> {
  const res = await post(env, app, hook, JSON.stringify(question), seconds);
  if (!res) return { because: "no_answer", status: null };
  const { status } = res;
  if (status !== 200) return await res.body?.cancel().catch(() => {}), { because: "status", status };
  const text = await textOf(res);
  const said = typeof text === "string" ? read(text) : text;
  return "because" in said ? { ...said, status } : said;
}

/** Whether the server is there at all: a question without a match. So a move that breaks it is told from a server that is down. */
export async function isThere(env: Env, app: string, hook: Hook): Promise<boolean> {
  const res = await post(env, app, hook, JSON.stringify({ type: "room.check" }), RULES.seconds.usual);
  await res?.body?.cancel().catch(() => {});
  return !!res?.ok;
}

/** The size of a value as JSON, in bytes. */
export const size = (value: unknown) => (value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).length);

/** The body, up to the size that an answer can have. The time of the call counts for it too. */
async function textOf(res: Response): Promise<string | { because: string }> {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for await (const part of res.body ?? []) {
      bytes += part.length;
      if (bytes > RULES.bytes.answer) return { because: "too_large" }; // Leaving the loop cancels the rest.
      parts.push(part);
    }
  } catch {
    return { because: "no_answer" };
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}
