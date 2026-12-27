import { LIST } from "../worker/website";

/**
 * Who runs the website, for its privacy notice at /privacy (site/notice.tsx). Nobody guesses one that is empty.
 * `bun run website:deploy` runs this file first and stops while one is empty. The code for a public repo gets them empty.
 * All of it is public once the website is. `contact` must not be the inbox of the forms: that one is a secret, `LICENSE_TO`, and stands in no file.
 */
export const COMPANY = {
  name: "",
  address: "",
  country: "",
  contact: "",
  inbox: "",
  mails: "",
};
export type Fact = keyof typeof COMPANY;

/** What each fact is, for the notice and for the message that stops a deploy. */
export const FACTS: Record<Fact, string> = {
  name: "the legal name of the company",
  address: "its postal address",
  country: "the country it's in",
  contact: "the page or the email address for questions about privacy",
  inbox: "the company that hosts the inbox of the forms",
  mails: "how long emails from the forms are kept, such as “12 months”",
};

/** What the mailing list needs as well before it opens. */
export const FOR_LIST = {
  representative: "",
  lawyer: "",
};
const LIST_FACTS: Record<keyof typeof FOR_LIST, string> = {
  representative: "who represents the company in the EU and the UK, or “none needed, says the lawyer”",
  lawyer: "the date on which a lawyer read the notice and the words of the list",
};
/** Whether this contact is an email address and no page. The mails of the list say that a reply reaches us. */
export const isAddress = (contact: string) => /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(contact);

export const missing = (company: Record<Fact, string> = COMPANY) => (Object.keys(FACTS) as Fact[]).filter((fact) => !company[fact].trim());
/** The same for the mailing list, as sentences. Empty as long as it is closed. */
export const missingForList = ({ contact }: { contact: string } = COMPANY, facts: typeof FOR_LIST = FOR_LIST, open = LIST.open) =>
  open
    ? [...(Object.keys(LIST_FACTS) as (keyof typeof FOR_LIST)[]).filter((fact) => !facts[fact].trim()).map((fact) => `${fact}: ${LIST_FACTS[fact]}`), ...(isAddress(contact) ? [] : ["contact: an email address and no page, because people can reply to the mails of the list"])]
    : [];

// The Worker of the website has this file in it, and there `import.meta.main` is true as well. So it also asks for Bun.
if (import.meta.main && "Bun" in globalThis) {
  const open = [...missing().map((fact) => `${fact}: ${FACTS[fact]}`), ...missingForList()];
  if (open.length) {
    console.error(`The website was not deployed. Its privacy notice needs these facts, and only the owner can give them. Fill them in in site/company.ts:\n${open.map((fact) => `  ${fact}`).join("\n")}`);
    process.exit(1);
  }
}
