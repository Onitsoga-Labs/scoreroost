import { MODULE, RULES } from "../worker/numbers";
import { count } from "./ui";
import { advice } from "./webhook-health";

/* What was wrong with an answer about a match, for the two that can give one: a webhook of the developer (webhooks.tsx) and their module in this copy (live-rooms.tsx). */

const KB = 1024;
const WORD = `a reason has 1 to ${RULES.word} small letters, numbers or _.`;
/** What was wrong with a field of an answer, by its name in worker/schemas.ts and in `misfit` of worker/live-room/rules.ts. The first that fits counts, and one inside a field goes by that field. */
const fieldsOf = (most: { state: number; view: number }): [name: string, says: string][] => [
  ["turn.n", "It has to be a whole number that never goes down. After the start of a match, and after a turn whose time ran out, it has to be higher than before."],
  ["turn.seats", "Give the seats of players who are still in the match, each one once. Computer players never get a turn: your rules make their moves by themselves."],
  ["turn.seconds", `Use a whole number from ${count(RULES.turn.least)} to ${count(RULES.turn.most)}, or leave it out.`],
  ["turn", "Unless the match is over, each answer needs the turn that comes next, with its number and its seats."],
  ["state", `It was missing or larger than ${most.state / KB} KB. Unless the match is over, send the whole state in each answer.`],
  ["views", `Send one for each player who is still in the match, up to ${most.view / KB} KB each. If your game has no secrets, you can send one view for all.`],
  ["view", `It was larger than ${most.view / KB} KB. Send only what a player needs to see.`],
  ["result", "Name every seat once, with a place from 1. Leave out seats that no one took."],
  ["no", `Only a move can be refused, and ${WORD}`],
  ["void", `To end a match that counts for no one, give a reason: ${WORD}`],
];
/** The last answer that failed, and what to do. `status`: what the server of a webhook answered, or "module". */
export function whatFailed({ because }: { because: string }, status: number | null | "module") {
  const mine = status === "module";
  if (because === "threw") return "Your module threw an error, or its answer can't be written as JSON.";
  if (because === "no_answer") return mine ? `It didn't load or gave no answer in time. It can compute for ${MODULE.cpu / 1000} second on each question, and we wait ${MODULE.seconds} seconds.` : `We got no whole answer in time. Your server has ${RULES.seconds.usual} seconds, or ${RULES.seconds.days} in a match over days.`;
  if (because === "status" && !mine) return advice(status).replace("a status from 200 to 299", "status 200"); // Here only 200 is a yes.
  if (because === "too_large") return mine ? `The answer was too large. The state can have ${MODULE.bytes.state / KB} KB, and everything else together ${MODULE.bytes.answer / KB} KB.` : `The answer was larger than ${RULES.bytes.answer / KB} KB. Keep less in the state and in the views.`;
  if (because === "not_json") return mine ? "Your module returned nothing, or no object." : "The answer wasn't a JSON object. Look for an error page or an empty answer.";
  const [, says] = fieldsOf(mine ? MODULE.bytes : RULES.bytes).find(([name]) => because === name || because.startsWith(`${name}.`)) ?? [];
  return <>The field <code>{because}</code> didn't fit. {says}</>;
}
