import { SECRET, isAddress } from "./schemas";

/**
 * Whether a message that a player wrote to the developer has contact details, a web address or a key in it. It is refused then, and never changed: a mask would alter what they wrote.
 * It cannot tell a real name or a street, and not "ann at mail dot com". The docs say so. Rude words pass: an angry message is honest feedback.
 */
export type FeedbackWhy = "email" | "link" | "phone" | "ip_address" | "key";

const EMAIL = /[\p{L}\p{N}._%+-]@[\p{L}\p{N}.-]+\.\p{L}{2,}/u;
/** With a scheme, with www, with a path, or with one of the oldest endings. Not each word, dot, word: people leave out the space after a full stop. */
const LINK = /[a-z][a-z\d+.-]*:\/\/|(?<![\p{L}\p{N}])www\.|[\p{L}\p{N}-]\.\p{L}{2,}(:\d+)?\/[\p{L}\p{N}]|[\p{L}\p{N}-]\.(com|net|org)(?![\p{L}\p{N}])/iu;
/** Taken out before the look for a phone number: dates, times, and numbers such as 0.123456789. */
const NO_PHONE = /(?<![\d./-])(\d{4}([./-])\d{1,2}\2\d{1,2}|\d{1,2}([./-])\d{1,2}\3(\d{4}|\d{2}))(?![./-]?\d)|\b\d{1,2}:\d{2}(:\d{2})?\b|(?<![\w+.,])0[.,]\d+(?![.,]?\d)/g;
/** With a plus or 0 in front and 9 digits or more, or in three groups as in 555-123-4567. A score has neither. */
const PHONE = /(?<![\w.,])(\+\d|0)([ ().\/-]{0,3}\d){8,}|(?<!\d)\d{3}[ ).-]{1,2}\d{3}[.-]\d{4}(?!\d)/;

const hasAddress = (text: string) =>
  text
    .split(/[\s,;=()[\]<>{}"'`|/]+/)
    .map((word) => word.replace(/^[a-z]{2,4}\d?:(?=\d)|[.:!?]+$/gi, "")) // As in `ip:192.0.2.7.`
    .some((word) => /\d/.test(word) && isAddress(word));

export function whyNoFeedback(message: string): FeedbackWhy | null {
  // Full-width letters read as plain ones, and invisible signs hide nothing.
  const text = message.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  if (SECRET.test(text)) return "key";
  if (EMAIL.test(text)) return "email";
  if (hasAddress(text)) return "ip_address";
  if (LINK.test(text)) return "link";
  return PHONE.test(text.replace(NO_PHONE, " x ")) ? "phone" : null;
}
