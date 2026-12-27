import { nth } from "../worker/app-object/format";
import type { BoardLine, PlaceLine, Rewards } from "../worker/contract";
import { isQuest } from "../worker/goal-words";

/* What the pages of a board work out from its lines. No looks and no reads, so that test/places.test.ts can hold it against the engine. */

export type Spot = Pick<PlaceLine, "place" | "player" | "score" | "tiebreak">;

/** Each player once. The first list that has them wins. */
export function merge<T extends { player: string }>(...lists: T[][]) {
  const known = new Set<string>();
  return lists.flat().filter(({ player }) => !known.has(player) && known.add(player));
}

/** How many players have another score than before, or are new, or are gone. */
export function changes(old: Spot[], now: Spot[]) {
  const had = new Map(old.map((line) => [line.player, `${line.score} ${line.tiebreak}`]));
  const other = now.filter((line) => had.get(line.player) !== `${line.score} ${line.tiebreak}`).length;
  // A new player pushes the last one off the page, and that is one change and not two.
  return other || merge(now, old).length - now.length;
}

/** How many players with a better result than line `i` are not in the lines above it. */
export const leftOut = (lines: Spot[], i: number) => {
  const better = (n: number) => lines[n]!.place - 1 - lines.filter(({ place }, at) => at < n && place < lines[n]!.place).length;
  return i < 1 ? 0 : Math.max(0, better(i) - Math.max(0, better(i - 1)));
};

/** The nearest better place above line `i`, and how far its score is. Nothing for the first place, and nothing when lines between are left out. */
export function ahead(lines: Spot[], i: number) {
  for (let at = i; at > 0 && !leftOut(lines, at); at--) {
    const above = lines[at - 1]!;
    if (above.place < lines[i]!.place) return { place: above.place, gap: Math.abs(above.score - lines[i]!.score) };
  }
}
export const shares = (lines: Spot[], i: number) => [lines[i - 1], lines[i + 1]].some((other) => other?.place === lines[i]!.place);

/** The way to the next place in words. `written` is the gap as the board shows a score. */
export function gapInWords({ mode, order, ties }: Pick<BoardLine, "mode" | "order" | "ties">, { place, gap }: { place: number; gap: number }, written: string) {
  if (!gap) return `level with ${nth(place)}, and the second number decides`;
  // A first try cannot grow, a total does not fall by itself, and with a second number the same score may not be enough.
  const reach = ties === "shared" && (mode === "best" || mode === "latest" || (mode === "total" && order === "high"));
  return reach ? `${written} ${order === "high" ? "more" : "less"} for ${nth(place)}` : `${written} behind ${nth(place)}`;
}

/** The words for line `i`: the way to the next place, or how far a first place is ahead. Nothing when neither can be said. */
export function gapOf(board: Parameters<typeof gapInWords>[0], lines: Spot[], i: number, written: (gap: number) => string) {
  const next = ahead(lines, i);
  if (next) return gapInWords(board, next, written(next.gap));
  const [me, after] = [lines[i]!, lines[i + 1]];
  return me.place === 1 && after && !shares(lines, i) ? `${written(Math.abs(me.score - after.score))} ahead of ${nth(after.place)}` : "";
}

/** Where each score stands on the wire: 0 is the worst in view, 1 the best. */
export function spread<T extends { score: number }>(lines: T[], order: "high" | "low") {
  const scores = lines.map(({ score }) => score);
  const [low, high] = [Math.min(...scores), Math.max(...scores)];
  return lines.map((line) => ({ ...line, at: high === low ? 1 : order === "high" ? (line.score - low) / (high - low) : (high - line.score) / (high - low) }));
}

/** Players whose eggs would lie on each other stand behind each other. `slots` is how many eggs fit side by side. The one that the page is about stands in front. */
export function seats<T extends { player: string; at: number }>(birds: T[], slots: number, me?: string) {
  const rows = new Map<number, number>();
  const front = birds.find(({ player }) => player === me);
  return (front ? [front, ...birds.filter((bird) => bird !== front)] : birds).map((bird) => {
    const slot = Math.round(bird.at * slots);
    const deep = rows.get(slot) ?? 0;
    rows.set(slot, deep + 1);
    return { ...bird, at: slot / slots, deep };
  });
}

/** Two results of one player for the picture beside the form. The second one is picked so that the rule can be seen at work. */
export function twoResults(mode: BoardLine["mode"], order: BoardLine["order"]): [number, number] {
  const [good, bad] = order === "high" ? [62, 44] : [44, 62];
  return mode === "first" ? [bad, good] : [good, bad];
}
/** What the board holds after a second result. */
export const holds = (mode: BoardLine["mode"], order: BoardLine["order"], had: number, sent: number) =>
  ({ first: had, latest: sent, total: had + sent, best: order === "high" ? Math.max(had, sent) : Math.min(had, sent) })[mode];

/* The heights of the two embeds, in pixels, as public/embed.css lays them out in a narrow frame. */

/** A row has 36.75, the first three have 33.25 more together, and 14 are kept for where places are left out. The rest is the heading and the foot. */
export const boardHeight = (rows: number, title: boolean, banner = false) => (title ? 112 : 79) + (title && banner ? 126 : 0) + Math.ceil(rows * 36.75 + 48);
/** The head with the logo, in both. */
export const LOGO_HEIGHT = 46;
/** Each kind that is on has a heading, and each of its lines the height of what it can show. */
export function progressHeight({ streaks, currencies, goals }: Pick<Rewards, "streaks" | "currencies" | "goals">) {
  const lines = [
    streaks.filter(({ off }) => !off).map(() => 82),
    currencies.filter(({ off, levels }) => !off && levels).map(() => 80),
    // A badge has its token, or a longer text beside it: a title of two lines, the description, the bar or the steps, and what stands under them.
    goals.filter(({ off }) => !off).map((goal) => 60 + Math.ceil((goal.description?.length ?? 0) / 28) * 20 + (goal.steps.length > 1 ? goal.steps.length * 21 : 10) + 36 + (isQuest(goal) || (goal.for ?? "player") !== "player" ? 36 : 0)),
  ].filter((kind) => kind.length);
  return Math.max(200, 90 + lines.reduce((sum, kind) => sum + 30 + kind.reduce((all, line) => all + line, 0), 0));
}
