/* What a frame shows: its colors and which lines. It needs nothing from the Worker, so /embeds of the website uses it in the browser too. */

type Color = number[];
export type Asked = { bg: string; text: string; accent: string };
export const rgb = (color: string): Color => [0, 2, 4].map((i) => parseInt(color.slice(i, i + 2), 16));
const hexOf = (color: Color) => color.map((part) => part.toString(16).padStart(2, "0")).join("");
export const mix = (from: Color, to: Color, share: number) => from.map((part, i) => Math.round(part + (to[i]! - part) * share));
const light = (color: Color) => {
  const [r, g, b] = color.map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How well two colors read on each other, as WCAG counts it: 1 to 21. */
export const contrast = (a: Color, b: Color) => {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
};
/** A side of the egg, under the one light from above at the right. It goes as far toward white or black as still stands out. An egg that cannot be seen itself has none: only /embeds draws one. */
const side = (egg: Color, to: number, paper: Color) => [0.5, 0.3, 0.15, 0].map((share) => mix(egg, [to, to, to], share)).find((color) => contrast(color, paper) >= 2) ?? egg;

export const TEXT_NEEDS = 4.5;
export const ACCENT_NEEDS = 3;
/** Every color of a frame by its name in the style sheet, from the four that the others are mixed from. */
export function allColors(paper: Color, ink: Color, quiet: Color, egg: Color) {
  const tint = mix(paper, egg, 0.14);
  const colors = { bg: paper, ink, quiet, egg, line: mix(paper, ink, 0.14), wire: mix(paper, ink, 0.34), me: contrast(ink, tint) >= TEXT_NEEDS ? tint : paper, "egg-lit": side(egg, 255, paper), "egg-dim": side(egg, 0, paper) };
  return Object.fromEntries(Object.entries(colors).map(([name, color]) => [name, hexOf(color)])) as Record<keyof typeof colors, string>;
}
/**
 * The colors from the three that a developer may give, and those of the look for what is left out. It stays readable whatever they are:
 * a text or an accent that would vanish into the background gives way. Black or white reads on every color, so there is always an ink.
 */
export function readable({ bg, text, accent }: { [Name in keyof Asked]?: string | undefined }, own: Asked) {
  const paper = rgb(bg ?? own.bg);
  const ink = [text ?? own.text, own.text, own.bg, "ffffff", "000000"].map(rgb).find((color) => contrast(color, paper) >= TEXT_NEEDS)!;
  const quiet = [0.3, 0.2, 0.1, 0].map((share) => mix(ink, paper, share)).find((color) => contrast(color, paper) >= TEXT_NEEDS)!;
  const wished = rgb(accent ?? own.accent);
  return allColors(paper, ink, quiet, contrast(wished, paper) >= ACCENT_NEEDS ? wished : ink);
}

/**
 * How a line stands out: `podium` for places 1 to 3, and `leads` for somebody who is first alone. Who shares a place looks the same, so a place that would make
 * more than three of them stays plain. `places` are those of all known lines, also of the ones that a gap leaves out.
 */
export function standing(places: number[], place: number) {
  const before = places.filter((one) => one <= place).length;
  return before > 3 ? "" : before === 1 ? "podium leads" : "podium";
}

/** The first lines. A player below them takes the last ones, between their neighbours. `skips` marks where lines are left out, and nobody behind that stands out. */
export function pick<Row extends { place: number; handle: string; me?: boolean }>(list: Row[], near: Row[], rows: number) {
  // The line of `near` wins, because it says which one is the player's own. The team of a player comes alone, without neighbours.
  const all = [...new Map([...list, ...near].map((line) => [line.handle, line])).values()].sort((a, b) => a.place - b.place);
  const mine = all.findIndex((line) => line.me);
  const places = all.map(({ place }) => place);
  const top = all.slice(0, rows).map((line) => ({ line, skips: false, look: standing(places, line.place) }));
  if (mine < rows) return top;
  const size = Math.min(near.length === 1 ? 1 : 5, rows - 1);
  const start = Math.min(mine - Math.floor(size / 2), all.length - size);
  return [...top.slice(0, rows - size), ...all.slice(start, start + size).map((line, i) => ({ line, skips: i === 0, look: "" }))];
}
