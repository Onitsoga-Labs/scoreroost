/**
 * The version of ScoreRoost is the count of our commits plus OFFSET, so it goes up with each change and nobody raises it by hand.
 * With 237 commits it is v1.237. It is a count and no promise: it does not say what a change breaks.
 */

/** Only ever raise it, because no version may be lower than an older one. For a jump to v2.000 with the next commit: 2000 - (commits now + 1). */
export const OFFSET = 1000;

/** As package.json wants it: 1.237.0, and 2.5.0 for v2.005. */
export const versionOf = (commits: number) => `${Math.floor((commits + OFFSET) / 1000)}.${(commits + OFFSET) % 1000}.0`;

/** As people read it, and as the tag says it. Always three digits at the end, so that each way to sort gives the same order. */
export const shown = (version: string) => version.replace(/^(\d+)\.(\d+)\.\d+$/, (_, thousands: string, rest: string) => `v${thousands}.${rest.padStart(3, "0")}`);

/** The version of the code in this folder. A published one has it in package.json, because the repo of a copy has commits of its own. Nothing where Git or a part of the history is missing. */
export async function versionHere() {
  const [{ execFileSync }, { readFileSync }] = await Promise.all([import("node:child_process"), import("node:fs")]);
  const root = `${import.meta.dirname}/..`;
  const { version } = JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as { version?: string };
  if (version) return version;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return git("rev-parse", "--is-shallow-repository") === "false" ? versionOf(Number(git("rev-list", "--count", "HEAD"))) : undefined;
  } catch {
    return undefined;
  }
}
