import { THROWAWAY } from "./throwaway-list";

/* What the text of an email address says about its inbox. Both Workers use it, so it reads no setting and no database. */

/** An inbox that anybody can open, or that is gone tomorrow. A subdomain counts too. */
export function isThrowaway(email: string) {
  const parts = email.toLowerCase().split("@").at(-1)!.split(".");
  return parts.some((_, i) => i < parts.length - 1 && THROWAWAY.includes(`\n${parts.slice(i).join(".")}\n`));
}

/** What stands after a "+" goes to the same person. */
export const withoutTag = (email: string) => email.toLowerCase().replace(/\+[^@]*(?=@)/, "");
/** One inbox has one name here: without a tag, and for Gmail without its dots. */
export const inboxOf = (email: string) => {
  const [name, host] = withoutTag(email).split("@") as [string, string];
  return host === "gmail.com" || host === "googlemail.com" ? `${name.replaceAll(".", "")}@gmail.com` : `${name}@${host}`;
};
