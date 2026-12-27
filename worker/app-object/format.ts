import type { Shown } from "../schemas";

/** A score as people read it, from the `shown` of its board. The embed, the score card and our own pages all use this one. */
export function formatScore(score: number, shown?: Shown) {
  const { as = "number", decimals = 0, unit = null } = shown ?? {};
  const scale = 10 ** decimals;
  const text = as === "time" ? time(score, scale, decimals) : new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(score / scale);
  return unit ? `${text} ${unit}` : text;
}

/** A number of things, such as "1,204 players". */
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
/** A list in words: "a, b and c". */
export const listed = (items: string[], last = "and") => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`);
/** A place in words, such as "1st" or "1,002nd". */
export const nth = (n: number) => `${n.toLocaleString("en-US")}${n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

const two = (n: number) => String(n).padStart(2, "0");

/** The score counts seconds, or parts of a second: 1:23.456, or 1:02:03 from an hour on. */
function time(score: number, scale: number, decimals: number) {
  const size = Math.abs(score);
  const seconds = Math.floor(size / scale);
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  const clock = `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
  return `${score < 0 ? "-" : ""}${clock}${decimals ? `.${String(size % scale).padStart(decimals, "0")}` : ""}`;
}

/**
 * One value of a CSV file. A text that a spreadsheet could read as a formula gets a ' in front, which it shows as text. A number stays a number, also below 0.
 */
export function cell(value: string | number | null | undefined) {
  if (typeof value !== "string") return value == null ? "" : String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
