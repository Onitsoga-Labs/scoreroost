import { z } from "zod";
import { DAY } from "./app-object/day";
import { LICENSE_KEYS } from "./license-keys";
import { ENDING_DAYS, GRACE_DAYS } from "./license-words";

/*
 * The license of a copy: `srl1.<key id>.<base64url JSON>.<base64url signature>`, signed with Ed25519 over every character before the last dot.
 * We check it here with a public key from our own code, and call nobody. It is one row of `ops_setting`, and the desk writes it.
 * It never stops anything. Only the desk, and what shows our name to a player, ask for it: worker/embed.ts and worker/card.ts. test/license.test.ts holds that.
 */

const FORM = /^srl1\.([\w-]{1,32})\.([\w-]{1,1500})\.([\w-]{86})$/;
/** What a license says. No email address, person, price or address of the copy. A field that a later version adds is left out, and the license still counts. */
export const license = z
  .object({
    order: z.string().regex(/^[\w-]{1,40}$/, "Use 1 to 40 letters, numbers, _ or - for the order."),
    studio: z
      .string()
      .min(1)
      .max(100)
      .refine((name) => name === name.trim() && !/\p{C}/u.test(name) && !/\S@\S+\.\S/.test(name), "Use the plain name of the studio, and never an email address."),
    from: z.iso.date(),
    until: z.iso.date(),
  })
  .refine(({ from, until }) => from <= until, { path: ["until"], message: "A license cannot end before it starts." });
export type License = z.output<typeof license>;
export type LicenseRead = { state: "none" | "wrong" | "unknown_key" } | { state: "starts" | "valid" | "ending" | "ended"; license: License };

/** The moment when it ends: midnight UTC after its last day. */
const endOf = ({ until }: License) => Date.parse(until) + DAY;

/** What a saved or a pasted text is worth at a moment. It never throws: a text that cannot be read is `wrong`. */
export async function readLicense(text: string | null | undefined, keys: Record<string, string>, now: number): Promise<LicenseRead> {
  if (!text) return { state: "none" };
  try {
    const [, id, said, signature] = FORM.exec(text) ?? [];
    if (id === undefined) return { state: "wrong" };
    if (!Object.hasOwn(keys, id)) return { state: "unknown_key" };
    const key = await crypto.subtle.importKey("raw", Buffer.from(keys[id]!, "base64url"), { name: "Ed25519" }, false, ["verify"]);
    const signed = new TextEncoder().encode(text.slice(0, text.lastIndexOf(".")));
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, key, Buffer.from(signature!, "base64url"), signed))) return { state: "wrong" };
    const one = license.parse(JSON.parse(Buffer.from(said!, "base64url").toString()));
    const left = endOf(one) - now;
    return { state: now < Date.parse(one.from) ? "starts" : left <= 0 ? "ended" : left <= ENDING_DAYS * DAY ? "ending" : "valid", license: one };
  } catch {
    return { state: "wrong" };
  }
}

/** Whether a license keeps our name away at a moment: from its first day to the end of the time after it. */
export const hidesName = (one: License, now: number) => now >= Date.parse(one.from) && now < endOf(one) + GRACE_DAYS * DAY;
/** The last day of that, in UTC. */
export const nameUntil = (one: License) => new Date(endOf(one) + (GRACE_DAYS - 1) * DAY).toISOString().slice(0, 10);

/** The saved text, for a query that reads something else anyway. */
export const LICENSE = "(SELECT value FROM ops_setting WHERE name = 'license')";
export const savedLicense = (db: D1Database) => db.prepare(`SELECT ${LICENSE} AS license`).first<string>("license");

/* ---- What a player sees ---- */

/** The last text that this isolate checked, so that a page costs no signature check. What it is worth comes from the days each time. */
let checked: { text: string; license: License | null } | undefined;

/** The last text that this isolate read, and when. */
let seen: { text: string | null; at: number } | undefined;
const SEEN_FOR = 60_000;

/** Whether our name shows to a player, from the text that LICENSE read. */
export async function showsName(text: string | null | undefined, now = Date.now()) {
  seen = { text: text ?? null, at: Date.now() };
  return worth(seen.text, now);
}

async function worth(text: string | null, now: number) {
  if (!text) return true;
  let last = checked;
  if (last?.text !== text) {
    const read = await readLicense(text, LICENSE_KEYS, now);
    checked = last = { text, license: "license" in read ? read.license : null };
  }
  return !last.license || !hidesName(last.license, now);
}

/**
 * The same for an answer that found nothing in the database, or did not look. Anybody can ask for these without a limit, so they read at most once a minute.
 * When the license cannot be read, the last text counts, and without one our name shows.
 */
export async function showsNameNow(db: D1Database) {
  const now = Date.now();
  if (!seen || now - seen.at >= SEEN_FOR) {
    const last = seen?.text ?? null;
    seen = { text: await savedLicense(db).catch(() => last), at: now };
  }
  return worth(seen.text, now);
}
