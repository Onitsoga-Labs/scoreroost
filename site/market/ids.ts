import { idForm } from "../../worker/numbers";

/*
 * What may stand as a player's id: `playerId` in worker/schemas.ts, without its library, so that a page can ask while somebody types.
 * test/market-your-cloud.test.ts sends the same ids to the real API and compares the answers word for word.
 */

const V4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)$/;
/** An IPv6 address, as the browser's own reader of addresses sees it. */
const isV6 = (text: string) => {
  if (!text.includes(":") || !/^[0-9a-fA-F:.]+$/.test(text)) return false;
  try {
    return !!new URL(`http://[${text}]`);
  } catch {
    return false;
  }
};
const isAddress = (text: string) => [text, text.replace(/:\d+$/, "")].some((part) => V4.test(part) || isV6(part));

/** Why the API refuses this id, in its own words, or null when it takes it. */
export const refusal = (id: string) =>
  !idForm(128).test(id) ? "Use 1 to 128 letters, numbers or _ . : | - and never an email address." : isAddress(id) ? "An IP address is not allowed here." : null;

/** The answer to an event of this player, as the API gives it. */
export const answerTo = (id: string) => {
  const message = refusal(id);
  return message ? { error: "bad_request", message: "The request is not valid. `issues` says which fields are wrong.", issues: [{ field: "player", message }] } : { duplicate: false, scores: [{ board: "daily", period: "2026-12-22", result: "counted" }] };
};

/** What the buttons type: the first one gets in. */
export const IDS: [what: string, id: string][] = [
  ["Your own id", "u_1001"],
  ["An email address", "player@example.com"],
  ["An IP address", "203.0.113.7"],
  ["A phone number", "+351 555 0100"],
];
