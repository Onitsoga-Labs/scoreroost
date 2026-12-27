/**
 * For the seller: makes a signing key, and signs a license. It needs no network. The private key comes in through standard input only.
 * It is never an argument, never on the screen, and never in this repo.
 *
 *   bun scripts/license.ts new-key <id> <file>
 *   bun scripts/license.ts make --key <id> --order <order> --studio <name> --from <day> --until <day> [--public <public key>] < <file>
 *
 * `new-key` prints the line for worker/license-keys.ts. `make` prints the license. Without --public it takes the public key from that file.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { DAY } from "../worker/app-object/day";
import { license, readLicense } from "../worker/license";
import { LICENSE_KEYS } from "../worker/license-keys";

const MOST_DAYS = 366;
const USE = "Use: new-key <id> <file>, or make --key <id> --order <order> --studio <name> --from <day> --until <day> [--public <public key>] < <file>";
const ID = /^[\w-]{1,32}$/;
const publicOf = (key: ReturnType<typeof createPrivateKey>) => createPublicKey(key).export({ format: "jwk" }).x!;

/** A new pair: the private key as PKCS8, for a file, and the line with the public one. */
export function newKey(id: string) {
  if (!ID.test(id)) throw new Error("Use 1 to 32 letters, numbers, _ or - for the id.");
  const { privateKey } = generateKeyPairSync("ed25519");
  return { pem: privateKey.export({ type: "pkcs8", format: "pem" }) as string, line: `  "${id}": "${publicOf(privateKey)}",` };
}

/** A signed license. It says what is wrong with an order, and nothing of the private key. */
export async function make(asked: Record<string, unknown>, id: string, pem: string, keys: Record<string, string> = LICENSE_KEYS) {
  const said = license.safeParse(asked);
  if (!said.success) throw new Error(said.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join("\n"));
  // Nobody can take a license back, so a slip in a date must not sign one for decades.
  if (Date.parse(said.data.until) - Date.parse(said.data.from) > MOST_DAYS * DAY) throw new Error("until: A license is for one year at most.");
  if (!ID.test(id) || !Object.hasOwn(keys, id)) throw new Error("There is no public key with this id. Name one of worker/license-keys.ts, or give --public.");
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new Error("Standard input holds no private key."); // The error of Node could say more about it.
  }
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The private key is not an Ed25519 key.");
  const text = `srl1.${id}.${Buffer.from(JSON.stringify(said.data)).toString("base64url")}`;
  const made = `${text}.${sign(null, Buffer.from(text), key).toString("base64url")}`;
  // As the Worker reads it. A license that has ended, or that no copy could read, never goes out.
  const { state } = await readLicense(made, keys, Date.now());
  if (state === "ended") throw new Error("until: This day is over.");
  if (state !== "valid" && state !== "ending" && state !== "starts") throw new Error("The license does not fit the public key. Is this the right private key for this id?");
  return made;
}

if (import.meta.main) {
  const { readFileSync, realpathSync, writeFileSync } = await import("node:fs");
  const { dirname, join, relative, resolve, sep } = await import("node:path");
  const { parseArgs } = await import("node:util");
  try {
    const [what, ...rest] = process.argv.slice(2);
    if (what === "new-key" && rest.length === 2) {
      const [id, file] = [rest[0]!, resolve(rest[1]!)];
      // By the real folders: a link can lead into the repo, and a name can start with two dots.
      const way = relative(realpathSync(join(import.meta.dirname, "..")), realpathSync(dirname(file)));
      if (way.split(sep)[0] !== "..") throw new Error("Choose a file outside this repo.");
      const { pem, line } = newKey(id);
      writeFileSync(file, pem, { mode: 0o600, flag: "wx" }); // `x`: it never replaces a file.
      console.log(line);
    } else if (what === "make") {
      const text = { type: "string" } as const;
      const { values } = parseArgs({ args: rest, options: { key: text, order: text, studio: text, from: text, until: text, public: text } });
      const { key = "", public: given, ...asked } = values;
      if (process.stdin.isTTY) throw new Error("Send the private key through standard input: < file");
      console.log(await make(asked, key, readFileSync(0, "utf8"), given === undefined ? LICENSE_KEYS : { [key]: given }));
    } else throw new Error(USE);
  } catch (error) {
    const { code, message } = error as Error & { code?: string };
    // An error with a code is not ours, and its message can repeat an argument. Somebody may have put the private key there.
    console.error(!code ? message : code === "EEXIST" ? "This file is there already. Choose another name." : code.startsWith("ERR_PARSE_ARGS") ? USE : `The file cannot be used: ${code}`);
    process.exit(1);
  }
}
