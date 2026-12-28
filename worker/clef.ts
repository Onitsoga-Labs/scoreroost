import { type Asked, type Checked, type Model, MODELS, OURS, PICTURE, SECOND_LOOK, type Seen, type Tried, type TryPart, type Wording, aboutMessage, aboutName, aboutPicture, aboutText, isBadUpload, kindsOf, markLimits, numbersOf, ownWords, seenIn, triedMessage, weigh, weighBoth, wordsFor } from "./clef-words";
import { countryName, countryOf } from "./countries";
import { report } from "./report";
import { type Payer, reserveNeurons, settleNeurons } from "./guard";

/**
 * The AI checks: the one place that asks a model on Workers AI. It answers fixed questions with numbers, and writes no text.
 * It is asked only while a developer, or for uploads the owner of the copy, has a check on, and never for a test app. What to ask and what an answer means is in worker/clef-words.ts.
 * A text goes in as a field of the state and never inside a question, so what somebody writes there cannot change what is asked. No id and no name of an app goes with it. Nothing is stored here.
 */

/**
 * Why there is no verdict. `full`: our own limit of neurons. `spent`: the free part of the account's day. `busy`: too many calls at this moment.
 * `odd`: the model answered this one, and not with numbers. `broken`: it did not answer, or this copy has none.
 */
export type NoVerdict = "full" | "spent" | "busy" | "odd" | "broken";

/** A copy has no model when its owner took the binding `ai` out of wrangler.app.jsonc. */
export const hasModel = (env: Env) => !!env.AI;

/** What is asked, how much it can cost at most, and how to read the answer. */
type Question<Answer> = { input: object; most: (model: Model) => number; read: (said: unknown) => Answer | null };

/** Asks one model once. The neurons are taken before the call, so two calls at once cannot pass a limit. */
async function ask<Answer>(env: Env, payer: Payer, model: Model, { input, most, read }: Question<Answer>, share: number): Promise<{ answer: Answer } | NoVerdict> {
  if (!env.AI) return "broken";
  const taken = await reserveNeurons(env.DB, payer, most(model), Date.now(), share);
  if (!taken) return "full";
  let used = taken.most; // When the call fails half-way, it may have cost all of it.
  try {
    const run = env.AI.run.bind(env.AI) as unknown as (model: string, input: object, options: object) => Promise<{ usage?: Record<string, number> }>;
    const said = await run(`@cf/cloudflare/${model}`, { model, ...input }, { rejectIfBusy: true, signal: AbortSignal.timeout(5000) });
    const tokens = said?.usage?.prompt_tokens ?? said?.usage?.input_tokens ?? said?.usage?.total_tokens;
    if (typeof tokens === "number" && tokens >= 0) used = (tokens / 1e6) * MODELS[model].each;
    const answer = read(said);
    return answer === null ? "odd" : { answer };
  } catch (error) {
    const { name: kind, message = "" } = error as Error;
    const code = /^(\d{4}):/.exec(message)?.[1];
    if (code === "3036" || code === "3040") {
      used = 0;
      return code === "3036" ? "spent" : "busy";
    }
    // Not the message: it can repeat what was sent. On a developer's own machine there is no model, and that is no failure.
    const whose = typeof payer === "string" ? { app: payer } : { workspace: payer.studio };
    if (!/needs to be run remotely/i.test(message)) report({ event: "ai_check_failed", ...whose, model, name: kind, message: code ? `Workers AI said ${code}` : "Workers AI did not answer" });
    return "broken";
  } finally {
    await settleNeurons(env.DB, payer, taken, used).catch(() => {}); // Then all that was taken stays counted.
  }
}

/** The small model first, and the large one only when that is unsure. */
async function look<Answer, Said>(env: Env, payer: Payer, question: Question<Answer>, share: number, mean: (answer: Answer, large: boolean) => Said | null): Promise<Said | NoVerdict> {
  const small = await ask(env, payer, "clef-flash", question, share);
  if (typeof small === "string") return small;
  const sure = mean(small.answer, false);
  if (sure !== null) return sure;
  const large = await ask(env, payer, "clef-2", question, share);
  return typeof large === "string" ? large : mean(large.answer, true)!;
}

/** A token has a byte at least, so the bytes are the most that a text can cost. */
const costs = (asked: object, picture = 0) => (model: Model) => Math.ceil(((Buffer.byteLength(JSON.stringify(asked)) + picture) / 1e6) * MODELS[model].each);
/** Our own words were measured, so what a name costs with them is known. Not with a country: that asks twice. */
const isMeasured = (words: Wording["names"], country: string | null) => country === null && !Object.keys(ownWords("names", words) ?? {}).some((field) => typeof OURS.names[field as keyof Wording["names"]] === "string");

/**
 * `share`: at how many percent of the day's neurons it stops. `code`: the player's country, or null. An answer to only one of the two questions is none.
 * `again`: our own list refuses a word in it, so it shows only with a sure yes. The large model is asked first, with our own wording. What the developer changed is asked after that and can only refuse more.
 * shortcut: when only the second question finds no model free, both are asked again a minute later. The share of the day stops that. Keep the first answer when it shows in the numbers.
 */
export async function lookAtName(env: Env, app: string, name: string, share: number, words = OURS.names, code: string | null = null, again = false): Promise<Seen | NoVerdict> {
  const known = countryOf(code);
  const country = known && countryName(known);
  if (again) {
    const said = await ask(env, app, "clef-2", { input: aboutName(name), most: (model) => MODELS[model].most, read: (said) => kindsOf(said) }, share);
    if (typeof said === "string") return said;
    const [kind, n] = Object.entries(said.answer).sort(([, a], [, b]) => b - a)[0]!;
    if (n >= SECOND_LOOK) return { result: "refuse", kind };
    if (country === null && !ownWords("names", words)) return { result: "ok", kind: null };
  }
  const asked = aboutName(name, words, country);
  const read = (said: unknown) => {
    const [world, there] = [kindsOf(said), country === null ? null : kindsOf(said, "kind_there")];
    return world && (there || country === null) ? { world, there } : null;
  };
  const seen = await look(env, app, { input: asked, most: isMeasured(words, country) ? (model) => MODELS[model].most : costs(asked), read }, share, ({ world, there }, large) => weighBoth(world, there, large, words));
  return again && typeof seen !== "string" && seen.result === "unsure" ? { ...seen, result: "refuse" } : seen;
}

const question = (asked: Asked, picture?: object): Question<Record<string, number>> => ({
  input: { ...asked, ...(picture && { images: [picture] }) },
  most: costs(asked, picture ? PICTURE : 0),
  read: (said) => numbersOf(asked, said),
});
const PIECE = (file: Uint8Array, type: string) => ({ content_type: type, base64: Buffer.from(file.buffer, file.byteOffset, file.byteLength).toString("base64") });
const by = (limits: { unsure_from: number; refuse_from: number }) => (numbers: Record<string, number>, large: boolean) => weigh(numbers, large, limits);

/** Messages have the share of guests, so they never hold back a name of a player who signed in. */
const MESSAGES = 50;
/** What the developer's server sends, and what a person tries on the page, stops before the names that the server sets. */
const CALLS = 70;
const UPLOADS = 90;
export const lookAtMessage = (env: Env, app: string, text: string, words = OURS.messages, share = MESSAGES) => look(env, app, question(aboutMessage(text, words)), share, by(markLimits(words)));
export const lookAtText = (env: Env, app: string, text: string, words = OURS.texts): Promise<Checked | NoVerdict> => look(env, app, question(aboutText(text, words)), CALLS, by(words));
export const lookAtPicture = (env: Env, app: string, file: Uint8Array, type: string, words = OURS.pictures): Promise<Checked | NoVerdict> => look(env, app, question(aboutPicture(words), PIECE(file, type)), CALLS, by(words));
/** A picture that somebody uploads on our pages. Its studio pays, because a logo of a studio belongs to no app. True only when the model is sure of nudity or gore: without an answer an upload goes on. */
export const isIndecent = async (env: Env, studio: string, file: Uint8Array, type: string, words = OURS.uploads) =>
  (await look(env, { studio }, question(aboutPicture(words), PIECE(file, type)), UPLOADS, (numbers, large) => isBadUpload(numbers, large, words))) === true;

/** What the model says to a text that a person typed on the page, with one wording. It is asked as the check itself does it. `country`: for a name. */
export async function tryWords(env: Env, app: string, part: TryPart, text: string, own?: object | null, country: string | null = null): Promise<Tried | NoVerdict> {
  if (part === "names") return lookAtName(env, app, text, CALLS, wordsFor(part, own), country);
  const said = await (part === "texts" ? lookAtText(env, app, text, wordsFor(part, own)) : lookAtMessage(env, app, text, wordsFor(part, own), CALLS));
  if (typeof said === "string") return said;
  return part === "messages" ? triedMessage(seenIn(said)) : seenIn(said);
}
