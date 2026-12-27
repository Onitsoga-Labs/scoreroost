import type { SecretKind } from "../worker/which-key";
import { api } from "./api";
import { State } from "./ui";

/* What the pages of a studio need of keys. The page of the keys brings nearly every page of an app with it, so it is not in the first file. */

/** The browser makes the key. Only its first characters and its hash leave this page. */
export async function makeKey(kind: "sk" | "ck" | "ak" = "sk") {
  const key = `sr_${kind}_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`;
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return { key, prefix: key.slice(0, START), hash };
}
export const START = 12;
/** Makes a key and registers it. The key itself goes to the person who asked, and nowhere else. */
export async function newKey(at: string, name: string, kind: SecretKind = "full") {
  const { key, prefix, hash } = await makeKey();
  await api(`${at}/keys`, { method: "POST", body: { name, prefix, hash, kind } });
  return { key, prefix };
}

/** A key that is worth a look. We never stop one by ourselves. */
export const KeyHint = ({ of: { hint } }: { of: { hint?: "old" | "unused" } }) =>
  hint ? <p className="small"><State is="warn">{hint === "old" ? "Older than a year." : "Not used for 90 days."}</State> <span className="quiet">{hint === "old" ? "Replace it with a new one." : "Stop it if nothing needs it."}</span></p> : null;
