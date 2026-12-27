/* Where everything of a score card stands. It needs nothing from the Worker, so the pages of the website draw the same card in the browser. */

export const round = (n: number) => Math.round(n * 10) / 10;

/** How wide a letter is, as a share of the size. Rough, and on the wide side: East Asian letters and emoji take the whole of it. */
const widthOf = (letter: string) =>
  letter.codePointAt(0)! > 0x2e7f ? 1.05 : /[MWmw@%]/.test(letter) ? 0.92 : /[A-Z]/.test(letter) ? 0.72 : /[ .,:;'’!|ilj]/.test(letter) ? 0.34 : 0.62;
export const wideOf = (text: string) => [...text].reduce((sum, letter) => sum + widthOf(letter), 0);

/**
 * The three sizes of the picture: a link or a chat, a post and a story. Heights are baselines. `wire` is the height of the wire at
 * its left end, its bend and its right end, and `under` how far below an end its name stands. The egg fits between the words and
 * the wire wherever it stands.
 */
export const SIZES = {
  wide: {
    w: 1200, h: 630, pad: 72, egg: 72, wire: [550, 570, 512], small: 28, under: 46,
    brand: [1128, 100, "end"], title: { one: 100, many: 82, step: 46, size: 48, gap: 44, most: 2 }, period: 30,
    place: [352, 220, 560], of: [404, 40], name: { x: 1128, y: 250, size: 40, room: 440, end: true },
    score: { x: 1128, y: 352, size: 96, room: 440, end: true }, label: { x: 1128, y: 404, size: 30, end: true },
  },
  square: {
    w: 1080, h: 1080, pad: 76, egg: 100, wire: [940, 968, 892], small: 32, under: 60,
    brand: [540, 1044, "middle"], title: { one: 132, many: 116, step: 60, size: 60, gap: 52, most: 3 }, period: 36,
    place: [540, 320, 928], of: [620, 48], name: { x: 76, y: 716, size: 48, room: 480, end: false },
    score: { x: 1004, y: 716, size: 84, room: 400, end: true }, label: { x: 1004, y: 620, size: 34, end: true },
  },
  tall: {
    w: 1080, h: 1920, pad: 84, egg: 150, wire: [1560, 1590, 1500], small: 40, under: 76,
    brand: [540, 1730, "middle"], title: { one: 320, many: 264, step: 76, size: 72, gap: 72, most: 3 }, period: 44,
    place: [850, 440, 912], of: [950, 58], name: { x: 84, y: 1090, size: 64, room: 912, end: false },
    score: { x: 84, y: 1240, size: 136, room: 860, end: false }, label: { x: 84, y: 1304, size: 40, end: false },
  },
} as const;
export type Size = keyof typeof SIZES;

/**
 * Our mark and name. The mark stands left of the name, and the two together stand where the name alone would: at the right of the
 * wide card, in the middle of the others. `x` is for the name, `mark` moves the shapes of worker/mark.ts, and `room` is what both take from a title.
 */
export function brandOf({ brand: [x, y, anchor], small }: (typeof SIZES)[Size]) {
  const scale = (small * 1.5) / 32;
  const [name, gap, ink] = [small * 5.27, small * 0.35, scale * 21]; // "ScoreRoost" in Atkinson Next at 700 is 5.27 times as wide as its size.
  const at = anchor === "middle" ? x + (ink + gap) / 2 : x;
  const starts = at - name / (anchor === "middle" ? 2 : 1);
  return { x: round(at), mark: `translate(${round(starts - gap - scale * 26.5)} ${round(y - small * 0.335 - scale * 16)}) scale(${round(scale)})`, room: round(ink + gap + name + 32) };
}

/** An egg that stands on 0,0, so wide and 1.3 times as high. */
export const eggAt = (w: number) => {
  const [a, h] = [w / 2, w * 1.3];
  const widest = round(-0.42 * h);
  return `M${-a} ${widest}A${a} ${round(0.58 * h)} 0 0 1 ${a} ${widest}A${a} ${round(0.42 * h)} 0 0 1 ${-a} ${widest}Z`;
};

/** The wire, from the last place at the left to the first at the right. */
export const wireOf = ({ w, pad, wire: [low, bend, high] }: (typeof SIZES)[Size]) => `M${pad} ${low}Q${w / 2} ${bend} ${w - pad} ${high}`;
/** Where the egg of a place stands on the wire, and how far it leans. */
export function standsAt({ w, pad, wire: [low, bend, high] }: (typeof SIZES)[Size], place: number, of: number) {
  // The bend is halfway, so x runs evenly along the wire.
  const t = of > 1 ? Math.min(1, Math.max(0, (of - place) / (of - 1))) : 1;
  const y = round((1 - t) ** 2 * low + 2 * t * (1 - t) * bend + t * t * high);
  const lean = round((Math.atan2(2 * (1 - t) * (bend - low) + 2 * t * (high - bend), w - 2 * pad) * 180) / Math.PI);
  return `translate(${round(pad + (w - 2 * pad) * t)} ${y}) rotate(${lean})`;
}
