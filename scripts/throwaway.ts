/**
 * Brings the list of throwaway email domains up to date: worker/throwaway-list.ts. Look at the diff before you commit it.
 *
 *   bun scripts/throwaway.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { THROWAWAY } from "../worker/throwaway-list";

const SOURCE = "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";
const FILE = "worker/throwaway-list.ts";

/** The text of the file with these domains in it. The words above the list stay, and they have backticks too. */
export const withDomains = (text: string, domains: string[]) => `${text.slice(0, text.indexOf("`", text.indexOf("export const THROWAWAY")))}\`\n${domains.join("\n")}\n\`;\n`;

if (import.meta.main) {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`The list did not load: ${res.status}`);
  const old = THROWAWAY.trim().split("\n");
  const found = (await res.text()).split("\n").map((line) => line.trim().toLowerCase());
  // A domain that is on our list stays there, so that a bad download cannot open the door.
  const all = [...new Set([...old, ...found])].filter((domain) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain)).sort();
  writeFileSync(FILE, withDomains(readFileSync(FILE, "utf8"), all));
  console.log(`${all.length} domains, ${all.length - old.length} new.`);
}
