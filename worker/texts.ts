import { z } from "zod";
import { MOST_LANGUAGES, textIn } from "./messages";

/* Texts that a developer writes for players, in one language or in several. worker/schemas.ts reads this file, so this one never imports from there. */

export type Texts = string | Record<string, string>;
export { MOST_LANGUAGES, textIn }; // They are in a file without Zod, for the pages.

/** A language as in `en` or `pt-br`. */
export const language = z.string().regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/, "Write a language in small letters, such as `en` or `pt-br`.");

/** One text for everybody, or one for each language, of at most so many characters. */
export const texts = (most: number): z.ZodType<Texts> => {
  const text = z.string().trim().min(1).max(most).regex(/^[^\x00-\x09\x0b-\x1f\x7f]*$/, "Send a plain text. It can have line breaks.");
  return z.union([
    text,
    z
      .record(language, text)
      .refine((all) => Object.keys(all).length > 0, "Send at least one language.")
      .refine((all) => Object.keys(all).length <= MOST_LANGUAGES, `Use ${MOST_LANGUAGES} languages at most.`),
  ]);
};
