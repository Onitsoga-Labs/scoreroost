/* A string under tension: the wave equation on 80 points, in steps of 1/480 s. The eggs on it pull it down, and that is the whole reason why it sags. */

export const still = matchMedia("(prefers-reduced-motion: reduce)");
export const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
export const out = (t: number) => 1 - (1 - t) ** 4;
/** A color of the style sheet, for a canvas. */
export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const N = 80;
const DT = 1 / 480;
const SPEED = 3.6; // Lengths in a second, so it swings 1.8 times in a second.
const FADE = 4.2;
const STIFF = 0.004; // Short waves end first, as on a real string.

export class Rope {
  y = new Float64Array(N + 1);
  v = new Float64Array(N + 1);
  private pull = new Float64Array(N + 1);
  private ghosts = [new Float64Array(N + 1), new Float64Array(N + 1)];
  private late = 0;
  private hot = 0;
  x0 = 0;
  x1 = 1;
  y0 = 0;
  y1 = 0;

  /** Where its two ends are, in pixels. */
  set(x0: number, x1: number, y0: number, y1 = y0) {
    Object.assign(this, { x0, x1, y0, y1 });
  }
  px = (u: number) => this.x0 + (this.x1 - this.x0) * u;
  u = (px: number) => (px - this.x0) / (this.x1 - this.x0);
  /** Something that is known on the points, between two of them. */
  read(list: Float64Array, u: number) {
    const at = clamp(u) * N;
    const i = Math.min(N - 1, Math.floor(at));
    return list[i]! + (list[i + 1]! - list[i]!) * (at - i);
  }
  sag = (u: number) => this.read(this.y, u);
  at = (u: number) => this.y0 + (this.y1 - this.y0) * u + this.sag(u);
  lean = (u: number) => Math.atan2(this.at(u + 0.01) - this.at(u - 0.01), (this.x1 - this.x0) * 0.02);

  /** Loads as [where, how many pixels it alone would pull the middle down]. */
  load(list: (readonly [number, number])[]) {
    this.pull.fill(0);
    for (const [u, weight] of list) {
      const at = clamp(u) * N;
      const i = Math.min(N - 1, Math.floor(at));
      const force = weight * 4 * SPEED * SPEED * N;
      this.pull[i]! += force * (1 - (at - i));
      this.pull[i + 1]! += force * (at - i);
    }
  }
  /** A blow that sends a bump of `high` pixels both ways. */
  pluck(u: number, high: number, wide = 0.03) {
    if (still.matches) return;
    const push = (high * 2 * SPEED) / (wide * 2.507);
    for (let i = 1; i < N; i++) this.v[i]! += push * Math.exp(-0.5 * ((i / N - u) / wide) ** 2);
  }
  /** True while it still moves. */
  step(dt: number) {
    const { y, v, pull } = this;
    const steps = Math.min(16, Math.floor((this.late += dt) / DT));
    this.late = Math.min(DT, this.late - steps * DT);
    const tight = SPEED * SPEED * N * N;
    const rub = STIFF * N * N;
    for (let s = 0; s < steps; s++) {
      if (s === steps >> 2) this.ghosts[0]!.set(y);
      if (s === steps >> 1) this.ghosts[1]!.set(y);
      for (let i = 1; i < N; i++) v[i]! += DT * (tight * (y[i - 1]! - 2 * y[i]! + y[i + 1]!) + rub * (v[i - 1]! - 2 * v[i]! + v[i + 1]!) - FADE * v[i]! + pull[i]!);
      for (let i = 1; i < N; i++) y[i]! += DT * v[i]!;
    }
    this.hot = 0;
    for (let i = 1; i < N; i++) this.hot = Math.max(this.hot, Math.abs(v[i]!));
    return this.hot > 1.5;
  }
  /** The shape at rest, at once. */
  settle() {
    const c = new Float64Array(N + 1);
    const g = new Float64Array(N + 1);
    for (let i = 1; i < N; i++) {
      c[i] = 1 / (2 - c[i - 1]!);
      g[i] = (this.pull[i]! / (SPEED * SPEED * N * N) + g[i - 1]!) * c[i]!;
    }
    this.y[N] = 0;
    for (let i = N - 1; i > 0; i--) this.y[i] = g[i]! + c[i]! * this.y[i + 1]!;
    this.v.fill(0);
    this.hot = 0;
  }
  /** `part` is how much of it is there, from the left. */
  draw(ctx: CanvasRenderingContext2D, colors: Colors, part = 1) {
    const line = (list: Float64Array, down: number, wide: number, color: string, alpha = 1) => {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = wide;
      ctx.beginPath();
      for (let i = 0; i <= N * part; i++) ctx.lineTo(this.px(i / N), this.y0 + ((this.y1 - this.y0) * i) / N + list[i]! + down);
      ctx.stroke();
    };
    // What the eye keeps of a string that swings fast.
    if (this.hot > 90) for (const ghost of this.ghosts) line(ghost, 0, 1.5, colors.wire, 0.28);
    line(this.y, 2.2, 2.5, colors.dark, 0.5);
    line(this.y, 0, 2, colors.wire);
    line(this.y, -0.6, 0.7, colors.shine, 0.75);
    ctx.globalAlpha = 1;
  }
}

/** Something that stands on a string and leaves it when the string throws it up. `y` is its height against the resting line, `v` its speed. */
export function ride(egg: { y: number; v: number }, rope: Rope, u: number, dt: number, landed?: (speed: number) => void) {
  const floor = rope.sag(u);
  const lift = clamp(rope.read(rope.v, u) * 0.5, -270, 400);
  egg.v += 1900 * dt;
  egg.y += egg.v * dt;
  if (egg.y < floor - 0.5) return true;
  if (egg.v - lift > 170) landed?.(egg.v - lift);
  egg.y = floor;
  egg.v = lift;
  return false;
}

const colorsNow = () => ({ wire: token("--wire"), shine: token("--wire-lit"), dark: token("--well"), egg: token("--egg"), ink: token("--ink-3") });
export type Colors = ReturnType<typeof colorsNow>;
type Box = { x: number; y: number; w: number; h: number };
type Scene = {
  /** Puts the strings where the style sheet has their places. */
  layout: (place: (element: Element) => Box, w: number, h: number) => void;
  /** One step of what is not a string. True while something still moves. */
  frame?: (dt: number) => boolean;
  draw?: (ctx: CanvasRenderingContext2D, colors: Colors) => void;
  /** How much of a string is there. */
  part?: (rope: Rope) => number;
};

/** A canvas behind the content of `host`, with strings that a mouse can pluck. It draws only while something moves and somebody can see it. */
export function stage(host: HTMLElement, ropes: Rope[], { layout, frame, draw, part }: Scene) {
  const canvas = document.createElement("canvas");
  canvas.className = "strings";
  canvas.setAttribute("aria-hidden", "true");
  host.prepend(canvas);
  const ctx = canvas.getContext("2d")!;
  const colors = colorsNow();
  let [w, h, dpr, seen, id, last, quiet] = [0, 0, 1, false, 0, 0, 0];

  const paint = () => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    for (const rope of ropes) rope.draw(ctx, colors, part?.(rope));
    draw?.(ctx, colors);
  };
  const tick = (now: number) => {
    const dt = clamp((now - last) / 1000, 0, 0.033);
    last = now;
    let busy = frame?.(dt) ?? false;
    for (const rope of ropes) busy = rope.step(dt) || busy;
    quiet = busy ? 0 : quiet + 1;
    paint();
    id = seen && quiet < 14 ? requestAnimationFrame(tick) : 0;
  };
  /** With reduced motion everything is at its end at once. */
  const wake = () => {
    quiet = 0;
    if (still.matches) {
      for (let i = 0; i < 4; i++) {
        for (const rope of ropes) rope.settle();
        frame?.(9);
      }
      return paint();
    }
    if (id || !seen) return;
    last = performance.now();
    id = requestAnimationFrame(tick);
  };
  const size = () => {
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    [w, h, dpr] = [box.width, box.height, Math.min(2, devicePixelRatio || 1)];
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    layout(
      (element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return { x: left - box.left, y: top - box.top, w: width, h: height };
      },
      w,
      h,
    );
    paint();
    wake();
  };
  new ResizeObserver(size).observe(host);
  document.fonts.ready.then(size);
  still.addEventListener("change", wake);
  new IntersectionObserver(([entry]) => {
    seen = entry!.isIntersecting;
    if (seen) wake();
  }).observe(host);

  let from: [number, number] | null = null;
  host.addEventListener("pointermove", ({ pointerType, buttons, clientX, clientY }) => {
    if (pointerType !== "mouse" || buttons || still.matches) return void (from = null);
    const box = canvas.getBoundingClientRect();
    const to: [number, number] = [clientX - box.left, clientY - box.top];
    if (from)
      for (const rope of ropes) {
        const [before, now] = [from, to].map(([x, y]) => y - rope.at(rope.u(x))) as [number, number];
        const u = rope.u(to[0]);
        if (before * now >= 0 || u < 0.005 || u > 0.995) continue;
        rope.pluck(u, clamp((to[1] - from[1]) * 0.4, -9, 9));
        wake();
      }
    from = to;
  });
  host.addEventListener("pointerleave", () => (from = null));
  return { wake, canvas };
}

/** Where a hop from one place to another is at `t`, from 0 to 1. It clears the higher one by `over` pixels. */
export function leap(t: number, x0: number, y0: number, x1: number, y1: number, over: number): [number, number] {
  const top = Math.min(y0, y1) - over;
  const [a, b] = [Math.sqrt(y0 - top), Math.sqrt(y1 - top)];
  return [x0 + (x1 - x0) * t, top + (t * (a + b) - a) ** 2];
}
