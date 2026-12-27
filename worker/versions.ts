import type { GameVersions } from "./schemas";

/** Versions of a game, such as `1.4.0`, `2.0.0-beta.2` and `1.4+12`. Four numbers with dots can be an IP address, so they stand nowhere in one. The page of the settings reads this file too, so it imports no Zod. */
export const VERSION = /^(?!.*\d(?:\.\d+){3})v?\d{1,9}(\.\d{1,9}){0,2}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

const NUMBER = /^\d+$/;
/** Numbers as numbers, and below words. A part that is missing is below every other. */
function comparePart(a: string | undefined, b: string | undefined) {
  if (a === undefined || b === undefined) return Number(a !== undefined) - Number(b !== undefined);
  const [one, other] = [NUMBER.test(a), NUMBER.test(b)];
  if (one !== other) return one ? -1 : 1;
  return one ? Number(a) - Number(b) : Number(a > b) - Number(a < b);
}
/** The first difference of two lists of parts. `missing` stands where the shorter one has ended. */
function compareParts(a: string[], b: string[], missing?: string) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const by = comparePart(a[i] ?? missing, b[i] ?? missing);
    if (by) return by;
  }
  return 0;
}
const read = (version: string) => {
  const [, numbers, suffix, build] = /^([^-+]*)(?:-([^+]*))?(?:\+(.*))?$/.exec(version)!;
  return { numbers: numbers!.replace(/^v/, "").split("."), suffix: suffix?.split("."), build: build?.split(".") ?? [] };
};

/** Below 0 when `a` is the older one, 0 when they are the same, above 0 when it is the newer one. */
export function compareVersions(a: string, b: string): number {
  const [one, other] = [read(a), read(b)];
  const before = Number(!one.suffix) - Number(!other.suffix); // `2.0.0-beta` comes before `2.0.0`.
  return compareParts(one.numbers, other.numbers, "0") || before || compareParts(one.suffix ?? [], other.suffix ?? []) || compareParts(one.build, other.build, "0");
}

/** Whether a version is too old (`must`), can be newer (`offer`) or neither. */
export function stateOf(rules: GameVersions | null, platform: string, version: string): "fine" | "offer" | "must" {
  const { oldest, newest } = (rules?.platforms as Record<string, { oldest?: string; newest?: string } | undefined> | undefined)?.[platform] ?? {};
  return oldest !== undefined && compareVersions(version, oldest) < 0 ? "must" : newest !== undefined && compareVersions(version, newest) < 0 ? "offer" : "fine";
}
