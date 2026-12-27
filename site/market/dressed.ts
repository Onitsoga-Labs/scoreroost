import { formatScore } from "../../worker/app-object/format";
import { ACCENT_NEEDS, type Asked, TEXT_NEEDS, allColors, contrast, mix, pick, readable, rgb } from "../../worker/frame";
import { LOOKS } from "../../worker/looks";
import { nameOf } from "../home/people";

/*
 * The frame on /embeds: its colors, its lines and its address, from worker/frame.ts as in a real one.
 * test/market-embeds.test.ts compares what the page draws with a real frame.
 */

/* ---- Colors ---- */

export { ACCENT_NEEDS, type Asked, TEXT_NEEDS };
/** How well two colors read on each other, from 1 to 21. */
export const between = (a: string, b: string) => contrast(rgb(a), rgb(b));

/** The colors as they were asked for. No frame shows them when they cannot be read: the page does, for half a second. */
export const wished = ({ bg, text, accent }: Asked) => allColors(rgb(bg), rgb(text), mix(rgb(text), rgb(bg), 0.3), rgb(accent));
/** The colors that the frame shows. */
export const dress = (asked: Asked) => readable(asked, LOOKS.dark);

/** Rounded down, so that 4.49 never reads as enough. */
const times = (ratio: number) => `${Math.floor(ratio * 10) / 10} to 1`;
/** What the page says about it: whether something gave way, and why. */
export function mended(asked: Asked) {
  const shown = dress(asked);
  const [text, accent] = [between(asked.text, asked.bg), between(asked.accent, asked.bg)];
  const changed = [shown.ink !== asked.text.toLowerCase(), shown.egg !== asked.accent.toLowerCase()] as const;
  const says = [
    changed[0]
      ? `Your text only has a contrast of ${times(text)} on this background, and it needs ${TEXT_NEEDS}. The embed uses #${shown.ink} instead, at ${times(between(shown.ink, asked.bg))}.`
      : `Your text is readable, with a contrast of ${times(text)}.`,
    changed[1] ? `The accent has ${times(accent)} and needs ${ACCENT_NEEDS}, so it switches to the text color.` : `Your accent works${changed[0] ? "" : " too"}, at ${times(accent)}.`,
  ];
  return { changed: changed[0] || changed[1], says: says.join(" ") };
}

/* ---- Lines ---- */

/** A made-up crossword of one day. Its board counts seconds, and less is better. */
export const OF = 312;
export const MINE = 148;
export const secondsAt = (place: number) => Math.round(58 + 3.1 * (place - 1) ** 0.86);
export const timeAt = (place: number) => formatScore(secondsAt(place), { as: "time", decimals: 0, unit: null });
export const TITLE = "Daily crossword";

type Row = { place: number; handle: string; score: number; me?: true };
const row = (place: number): Row => ({ place, handle: `${place}`, score: secondsAt(place) });
/** What a read gives to a frame: the first lines, and the player with two neighbors on each side. */
const lists = (rows: number, signedIn: boolean) => ({
  list: Array.from({ length: rows }, (_, i) => row(i + 1)),
  near: signedIn ? Array.from({ length: 5 }, (_, i) => row(MINE - 2 + i)).map((one): Row => (one.place === MINE ? { ...one, me: true } : one)) : [],
});
/** Each line as the frame draws it. `at` is where its egg stands: further right is better, also where less is more. */
export function lines(rows: number, signedIn: boolean) {
  const { list, near } = lists(rows, signedIn);
  const shown = pick(list, near, rows);
  const scores = shown.map(({ line }) => line.score);
  const [low, high] = [Math.min(...scores), Math.max(...scores)];
  const cut = shown.findIndex(({ skips }) => skips);
  return shown.map(({ line: { place, score, me = false }, skips }, i) => {
    const top = i < 3 && (cut < 0 || i < cut);
    return { place, who: nameOf(place), score: timeAt(place), me, skips, large: me || top, look: [me && "me", top && "podium", top && !i && "leads"].filter(Boolean).join(" "), at: `${(3 + (94 * (high - score)) / (high - low)).toFixed(1)}%` };
  });
}

/* ---- The address ---- */

export const FONTS = { ours: "Default", system: "System", serif: "Serif", mono: "Mono" } as const;
export type Font = keyof typeof FONTS;
export type Frame = Asked & { radius: number; rows: number; font: Font; signedIn: boolean };
export const BEGIN: Frame = { bg: "eec96c", text: "150f0c", accent: "0c4649", radius: 6, rows: 5, font: "ours", signedIn: false };
/** The settings that stand in the address. What has its default stays out. */
export const settingsOf = ({ bg, text, accent, radius, rows, font }: Frame) =>
  [`rows=${rows}`, `bg=${bg}`, `text=${text}`, `accent=${accent}`, ...(radius === 6 ? [] : [`radius=${radius}`]), ...(font === "ours" ? [] : [`font=${font}`])];

/** Colors to begin with, by their names. A visitor can also mix their own. */
export const COLORS: Record<keyof Asked, [name: string, hex: string][]> = {
  bg: [["Yellow", "eec96c"], ["Paper", "f2eee7"], ["Night", "150f0c"], ["Violet", "2a1a4a"], ["Petrol", "0c4649"], ["Rose", "f3c4cf"]],
  text: [["Night", "150f0c"], ["Paper", "f2eee7"], ["Violet", "4b2a80"], ["Petrol", "0c4649"], ["Yellow", "eec96c"], ["Red", "b3261e"]],
  accent: [["Petrol", "0c4649"], ["Pink", "e24d8b"], ["Egg blue", "7adfda"], ["Orange", "e76624"], ["Blue", "2563c9"], ["Violet", "4b2a80"]],
};
/** What the button asks for, one after the other. Nobody could read any of them. */
export const BAD: Asked[] = [
  { bg: "f2eee7", text: "f3c4cf", accent: "eec96c" },
  { bg: "2a1a4a", text: "4b2a80", accent: "150f0c" },
  { bg: "0c4649", text: "2563c9", accent: "2a1a4a" },
  { bg: "eec96c", text: "f2eee7", accent: "7adfda" },
];
