import { token } from "./string";

/* The eggs of the canvas. Each one is a solid of revolution under the one light of the page, from above at the right.
   A sheet of twelve shells and the blue egg is painted once for each size, so that a hundred eggs are a hundred copies. */

const WIDE = 0.78; // Width of an egg for a height of 1.
const A = 0.76;
const K = 0.17; // How much lower than the middle an egg is widest.
const SHELLS = 12;
const TONES = [1, 0.66, 0.42]; // Eggs behind the front row stand in its shade.

/** A color of the style sheet, which is oklch, as linear light. */
export function light(name: string) {
  const [l, c, h] = token(name).match(/[\d.]+/g)!.map(Number) as [number, number, number];
  const [a, b] = [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  const [x, y, z] = [l + 0.3963 * a + 0.2158 * b, l - 0.1056 * a - 0.0639 * b, l - 0.0895 * a - 1.2915 * b].map((one) => one ** 3) as [number, number, number];
  return [4.0767 * x - 3.3077 * y + 0.231 * z, -1.2684 * x + 2.6098 * y - 0.3413 * z, -0.0042 * x - 0.7034 * y + 1.7076 * z].map((one) => Math.max(0, one)) as [number, number, number];
}

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** How far an egg of the others steps aside for one that is `far` from it, so that both can be seen. */
export const aside = (far: number, size: number) => Math.sign(far || 1) * Math.exp(-far * far) * size * 0.34;

type Look = { shell: number[]; egg: number[]; dawn: boolean };
/** Paints one egg of `h` pixels into `data`, a picture that is `wide` pixels wide, with its box at `left`, `top`. */
function paint(data: Uint8ClampedArray, wide: number, left: number, top: number, w: number, h: number, seed: number, me: boolean, tone: number, { shell, egg, dawn }: Look) {
  const next = random(seed * 977 + 5);
  const bright = me ? 1 : 0.8 + next() * 0.42;
  const warm = me ? 0 : (next() - 0.5) * 0.2;
  const base = me ? egg : [shell[0]! * bright * (1 + warm * 0.3), shell[1]! * bright, shell[2]! * bright * (1 - warm)];
  // At first light the sun stands low behind the eggs, so only an edge of them is lit.
  const [lx, ly, lz, wrap] = dawn ? [0.86, 0.36, -0.36, 0.3] : [0.46, -0.68, 0.57, 0.22];
  const half = h / 2 - 1;
  const spots = Array.from({ length: me ? 22 : 16 + Math.floor(next() * 38) }, () => {
    const y = Math.sin((next() - 0.42) * 2.6);
    const r = A * Math.sqrt(1 - y * y) * (1 + K * y);
    const turn = (next() - 0.5) * Math.PI;
    return [r * Math.sin(turn), y, r * Math.cos(turn), (0.018 + next() ** 3 * 0.07) * (me ? 0.7 : 1), me ? 0.62 : 0.3 + next() * 0.3] as const;
  });
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5 - w / 2) / half;
      const y = (j + 0.5 - h / 2) / half;
      const long = 1 + K * y;
      const room = A * A * (1 - y * y) * long * long;
      const slope = A * A * (K * (1 - y * y) * long - y * long * long);
      const inside = room - x * x;
      const cover = Math.min(1, Math.max(0, (inside / (2 * Math.hypot(x, slope) + 1e-4)) * half + 0.5));
      if (!cover) continue;
      const z = Math.sqrt(Math.max(0, inside));
      const size = Math.hypot(x, slope, z) || 1;
      const [nx, ny, nz] = [x / size, -slope / size, z / size];
      const lit = Math.max(0, (nx * lx + ny * ly + nz * lz + wrap) / (1 + wrap));
      const shine = dawn ? 0 : Math.max(0, nx * 0.27 - ny * 0.4 + nz * 0.88) ** 26 * 0.16;
      const below = Math.max(0, ny * 0.9 - nx * 0.3) * 0.1 + (1 - nz) ** 3 * 0.07;
      let skin = 1;
      for (const [sx, sy, sz, wide, dark] of spots) {
        const far = Math.hypot(x - sx, y - sy, z - sz);
        if (far < wide) skin *= dark + (1 - dark) * Math.max(0, (far / wide - 0.7) / 0.3);
      }
      const day = (me ? 0.2 : 0.07) + lit ** 1.25 * (me ? 0.98 : 1.06);
      const at = 4 * ((top + j) * wide + left + i);
      for (let c = 0; c < 3; c++) {
        const value = (base[c]! * day * skin + shine + below * [0.35, 0.8, 1][c]! * 0.5) * tone;
        data[at + c] = 255 * Math.min(1, value) ** 0.4545;
      }
      data[at + 3] = 255 * cover;
    }
}

const sheets = new Map<string, { img: HTMLCanvasElement; w: number; h: number }>();
function sheet(high: number, dawn: boolean) {
  const h = Math.max(6, Math.round(high));
  const name = `${h} ${dawn}`;
  const known = sheets.get(name);
  if (known) return known;
  const w = Math.ceil(h * WIDE) + 2;
  const img = document.createElement("canvas");
  img.width = w * (SHELLS + 1);
  img.height = h * TONES.length;
  const ctx = img.getContext("2d")!;
  const all = ctx.createImageData(img.width, img.height);
  const look = { shell: light("--shell"), egg: light("--egg"), dawn };
  TONES.forEach((tone, row) => {
    for (let i = 0; i <= SHELLS; i++) if (i < SHELLS || !row) paint(all.data, img.width, i * w, row * h, w, h, i + 1, i === SHELLS, tone, look);
  });
  ctx.putImageData(all, 0, 0);
  const made = { img, w, h };
  sheets.set(name, made);
  return made;
}

type Options = { deep?: number; angle?: number; scale?: number; alpha?: number; dawn?: boolean };
/** Draws an egg of `high` CSS pixels that stands on x, y. `which` picks one of the shells, or -1 for the blue one. `deep` is how many stand in front of it. */
export function egg(ctx: CanvasRenderingContext2D, high: number, x: number, y: number, which = -1, { deep = 0, angle = 0, scale = 1, alpha = 1, dawn = false }: Options = {}) {
  ctx.save();
  const dpr = ctx.getTransform().a;
  const { img, w, h } = sheet(high * dpr, dawn);
  const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  ctx.setTransform(cos, sin, -sin, cos, x * dpr, y * dpr);
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, (which < 0 ? SHELLS : which % SHELLS) * w, Math.min(2, deep) * h, w, h, -w / 2, 1 - h, w, h);
  ctx.restore();
}

/** The place that the egg would take. */
export function outline(ctx: CanvasRenderingContext2D, high: number, x: number, y: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(x, y - high * 0.48, high * WIDE * 0.47, high * 0.47, 0, 0, 7);
  ctx.stroke();
}

/** Players that stand on a string, from the back row to the front. */
type Bird = { score: number; step: number; deep: number };
/** Where each of them is drawn: `side` is how far beside its place, in heights of an egg. */
export const seats = (flock: Bird[], steps: number) =>
  flock
    .map((one, i) => ({ ...one, i, place: 1 + flock.filter(({ score }) => score > one.score).length, u: one.step / steps, side: one.deep && (one.deep % 2 ? 1 : -1) * (0.26 + (i % 3) * 0.05), which: (i * 5 + one.deep * 7) % SHELLS, tilt: (((i * 37) % 11) - 5) * 0.012 }))
    .sort((a, b) => b.deep - a.deep);
export type Seat = ReturnType<typeof seats>[number];
