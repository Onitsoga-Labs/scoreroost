import { EXPERIMENTS } from "./numbers";

/** What the counts of an A/B test say, in one sentence that a person can act on. Each variant is held against `a`, which is what was there before. */

export type Counts = { seen: number; did: number };
export type Verdict = "too_early" | "no_clear_difference" | "better" | "uneven";
/** `winner` is the place in the list. `by`, `from` and `to` are points. `kept`: `a` did clearly better than each of the others. */
export type Said = { verdict: Verdict; winner: number | null; by?: number; from?: number; to?: number; kept?: true };

/** By the number of variants, from 2 on. A chance of 1 in 1,000 that equal parts differ so much, and one of 5 in 100 for all comparisons together. */
const UNEVEN = [10.83, 13.82, 16.27];
const SURE = [1.96, 2.241, 2.394];
const LETTERS = "ABCD";
/** The name of a variant in an answer. */
export const variantName = (at: number) => LETTERS[at]!.toLowerCase();

export function verdict(counts: Counts[]): Said {
  const all = counts.map(({ seen, did }) => ({ seen, did: Math.min(seen, did) }));
  const part = all.reduce((sum, { seen }) => sum + seen, 0) / all.length;
  if (part && all.reduce((sum, { seen }) => sum + (seen - part) ** 2 / part, 0) > UNEVEN[all.length - 2]!) return { verdict: "uneven", winner: null };
  if (all.some(({ seen, did }) => seen < EXPERIMENTS.least || did < EXPERIMENTS.did || seen - did < EXPERIMENTS.did)) return { verdict: "too_early", winner: null };
  const [a, ...others] = all as [Counts, ...Counts[]];
  const [sure, pa] = [SURE[all.length - 2]!, a.did / a.seen];
  const lines = others.map(({ seen, did }, i) => {
    const [p, both] = [did / seen, (did + a.did) / (seen + a.seen)];
    return { at: i + 1, p, by: p - pa, z: (p - pa) / Math.sqrt(both * (1 - both) * (1 / seen + 1 / a.seen)), around: sure * Math.sqrt((p * (1 - p)) / seen + (pa * (1 - pa)) / a.seen) };
  });
  const [best] = lines.filter(({ z }) => z >= sure).sort((one, other) => other.p - one.p);
  if (!best) return { verdict: "no_clear_difference", winner: null, ...(lines.every(({ z }) => z <= -sure) && { kept: true as const }) };
  const points = (share: number) => Math.round(share * 1000) / 10;
  return { verdict: "better", winner: best.at, by: points(best.by), from: points(best.by - best.around), to: points(best.by + best.around) };
}

/** `2027-01-25` as "25 January 2027". */
export const dayInWords = (day: string) => new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const percent = ({ seen, did }: Counts) => `${((did / seen) * 100).toFixed(1)}%`;

/** What became of the values of a winner. `by_game`: a game sent some of what was counted, or could have. `gone`: they do not fit live config any more. */
export type After = "applied" | "by_game" | "gone";
export function verdictInWords({ verdict, winner, by, from, to, kept }: Said, counts: Counts[], after: After): string {
  if (verdict === "uneven") return "The variants had unequal numbers of players, so something is wrong with one of them. Look for crashes.";
  if (verdict === "too_early") return `Too early to say. Each variant needs at least ${EXPERIMENTS.least} players, with ${EXPERIMENTS.did} who did it and ${EXPERIMENTS.did} who didn't.`;
  if (kept) return `Variant A, what you had, did better than ${counts.length > 2 ? "the others" : "B"}. Nothing changed.`;
  if (verdict === "no_clear_difference") return "No clear difference. A larger test may still find a small one.";
  const letter = LETTERS[winner!];
  const next = {
    applied: "Its values are now the ones for everyone.",
    by_game: `Games sent some of these numbers themselves, or could have, so nothing changed. Look at them, and then use ${letter}'s values if you trust them.`,
    gone: "Live config has changed since, so nothing was set.",
  }[after];
  return `Variant ${letter} is better: ${percent(counts[winner!]!)} did it, against ${percent(counts[0]!)} with A. That's about ${by} ${by === 1 ? "point" : "points"} more, and most likely between ${from} and ${to}. ${next}`;
}
