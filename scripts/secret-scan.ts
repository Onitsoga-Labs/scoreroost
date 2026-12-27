/**
 * Looks for keys and tokens in every file that git tracks or would add. A finding names the kind, the file and the line, never the value.
 * It reads the files on disk, not what is staged, so run it after the last edit.
 * A line that is a fake on purpose carries `secret-scan:allow`.
 *
 *   bun scripts/secret-scan.ts
 */
const RULES: [kind: string, match: RegExp][] = [
  // Base64url, so `-` and `_` belong to the value. sr_pk_ is a public key.
  ["ScoreRoost secret key", /sr_sk_[\w-]{16,}/],
  ["ScoreRoost copy key", /sr_ck_[\w-]{16,}/],
  ["ScoreRoost agent key", /sr_ak_[\w-]{16,}/],
  ["ScoreRoost token, webhook secret or move code", /sr_(?:pt|ps|wh|rc)_[\w-]{16,}/],
  // No secret of ours, but it names a customer, and anybody could use it.
  ["ScoreRoost license of a customer", /\bsrl1\.[\w-]+\.[\w-]{40,}\.[\w-]{86}/],
  ["Stripe key", /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}/],
  ["Stripe webhook secret", /\bwhsec_[0-9A-Za-z]{24,}/],
  ["Cloudflare token", /\bcf(?:k|ut|at|ast)_[0-9A-Za-z]{40,}/],
  ["AWS access key id", /\bAKIA[0-9A-Z]{16}\b/],
  // The docs of upstream skills write the first line and then `\n...`. That is not a key.
  ["private key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----(?!\\n\.\.\.)/],
  ["GitHub token", /\bgh[pousr]_[0-9A-Za-z]{36,}|\bgithub_pat_[0-9A-Za-z_]{50,}/],
  ["Google client secret", /\bGOCSPX-[0-9A-Za-z_-]{20,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["Slack token", /\bxox[baprs]-[0-9A-Za-z-]{10,}/],
  // With or without quotes, so NAME=value counts. An unquoted name has no digit, a real key does.
  ["long secret-looking value", /(?:secret|token|password|passwd|api_?key|private_?key|hash_?key)\w*["']?\s*[:=]\s*["'`]?(?=[^\s"'`]*\d)[0-9A-Za-z+/_=-]{32,}/i],
];

export function scanSecrets(file: string, text: string): string[] {
  return text.split("\n").flatMap((line, i) =>
    line.includes("secret-scan:allow") ? [] : RULES.filter(([, match]) => match.test(line)).map(([kind]) => `${file}:${i + 1}  ${kind}`),
  );
}

/** The paths of a folder that git does not ignore, and of those the ones that it has. Git still names a file that was only deleted, so each one is looked up. */
export async function pathsIn(root: string) {
  const { execFileSync } = await import("node:child_process");
  const { statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const listed = (...more: string[]) => execFileSync("git", ["ls-files", "-z", ...more], { cwd: root, encoding: "utf8" }).split("\0").filter((path) => path && statSync(join(root, path), { throwIfNoEntry: false })?.isFile());
  return { all: listed("-co", "--exclude-standard"), known: listed("-c") };
}

if (import.meta.main) {
  const { readFileSync } = await import("node:fs");
  const { all: files } = await pathsIn(".");
  const hits = files.flatMap((f) => scanSecrets(f, readFileSync(f, "utf8")));
  console.log(hits.length ? hits.join("\n") : `No secrets in ${files.length} files.`);
  if (hits.length || !files.length) process.exit(1);
}
