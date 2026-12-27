/* The words beside each tick of the mailing list. The form of a copy, the form of the website and the page of a person all show these. */

export const KINDS = ["updates", "news", "license"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Every version of these words. A yes keeps the number of the version that the person saw, so it is the proof of what they said yes to.
 * Never change a version that was online. Add the next one, and set `WORDS_NOW`.
 */
export const WORDS: Record<number, Record<Kind | "only", string>> = {
  1: {
    updates: "Important updates and security fixes",
    news: "News and offers",
    license: "Questions about my license, such as whether my studio needs a paid one",
    only: "We only write to you about what you tick.",
  },
};
export const WORDS_NOW = 1;
/** The same in a sentence. */
export const NAMES: Record<Kind, string> = { updates: "important updates and security fixes", news: "news and offers", license: "questions about your license" };
