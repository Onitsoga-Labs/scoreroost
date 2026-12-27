import { egg, outline } from "../../home/egg";
import { clamp, out, stage, still } from "../../home/string";
import { FROM, LATE, LONG, clock, countsFor, heard, turnsAt, weekday } from "../clocks";
import { PLAYED, SAYS, WEEKEND, left, runOf, tell } from "../run";

/* ---- Two weeks on one wire ---- */

const $ = <E extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as E;
const host = $<HTMLFieldSetElement>("fortnight");
const labels = [...host.querySelectorAll("label")];
const boxes = labels.map((label) => label.querySelector("input")!);
const weekend = $<HTMLInputElement>("weekend");
const TODAY = boxes.length - 1;

/** The wire of one line of days. In a small window each week has its own. `y` moves, and `to` is where it rests. */
const K = 120;
type Wire = { y: Float64Array; v: Float64Array; to: Float64Array; days: number[]; top: number; high: number };
type Bird = { on: boolean; here: boolean; y: number; v: number; alpha: number };
const birds: Bird[] = PLAYED.map((on) => ({ on, here: on, y: 0, v: 0, alpha: 1 }));
let wires: Wire[] = [];
let [xs, wide, tall, late] = [[] as number[], 1, 44, 0];
let now = runOf(PLAYED);

const read = (list: Float64Array, x: number) => {
  const at = clamp(x / wide) * K;
  const i = Math.min(K - 1, Math.floor(at));
  return list[i]! + (list[i + 1]! - list[i]!) * (at - i);
};
const wireOf = (day: number) => wires.find(({ days }) => days.includes(day))!;
const level = ({ top, high }: Wire, run: number) => top + high * (0.94 - 0.049 * run);

/** Where each wire rests: through the height of each day, without a bump between two of them. */
function aim() {
  for (const wire of wires) {
    const first = wire.days[0]!;
    const last = wire.days.at(-1)!;
    const px = [0, ...wire.days.map((day) => xs[day]!), wide];
    const py = [now.days[first - 1]?.run ?? 0, ...wire.days.map((day) => now.days[day]!.run), now.days[last]!.run].map((run) => level(wire, run));
    const slope = px.slice(1).map((x, i) => (py[i + 1]! - py[i]!) / Math.max(1, x - px[i]!));
    const turn = px.map((_, i) => {
      const [a, b] = [slope[i - 1] ?? 0, slope[i] ?? 0];
      return a * b > 0 ? (2 * a * b) / (a + b) : 0;
    });
    for (let j = 0, i = 0; j <= K; j++) {
      const x = (j / K) * wide;
      while (i < slope.length - 1 && x > px[i + 1]!) i++;
      const long = Math.max(1, px[i + 1]! - px[i]!);
      const t = clamp((x - px[i]!) / long);
      let y = (1 + 2 * t) * (1 - t) ** 2 * py[i]! + t * (1 - t) ** 2 * long * turn[i]! + t * t * (3 - 2 * t) * py[i + 1]! - t * t * (1 - t) * long * turn[i + 1]!;
      // An egg has weight.
      for (const day of wire.days) if (birds[day]!.on) y += 5 * Math.exp(-(((x - xs[day]!) / (tall * 0.7)) ** 2));
      wire.to[j] = y;
    }
  }
}

function pluck(wire: Wire, x: number, push: number) {
  const at = (x / wide) * K;
  for (let i = 0; i <= K; i++) wire.v[i]! += push * Math.exp(-0.5 * ((i - at) / 2.6) ** 2);
}

function rest() {
  for (const { y, v, to } of wires) (y.set(to), v.fill(0));
  birds.forEach((bird, day) => Object.assign(bird, { here: bird.on, y: read(wireOf(day).y, xs[day]!), v: 0, alpha: 1 }));
}

const DT = 1 / 480;
function frame(dt: number) {
  if (still.matches) return (rest(), false);
  const steps = Math.min(16, Math.floor((late += dt) / DT));
  late = Math.min(DT, late - steps * DT);
  let busy = false;
  for (const { y, v, to } of wires) {
    const off = (i: number) => y[clamp(i, 0, K)]! - to[clamp(i, 0, K)]!;
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i <= K; i++) v[i]! += DT * (52_000 * (off(i - 1) - 2 * off(i) + off(i + 1)) + 60 * (v[Math.max(0, i - 1)]! - 2 * v[i]! + v[Math.min(K, i + 1)]!) - 4.6 * v[i]! - 110 * off(i));
      for (let i = 0; i <= K; i++) y[i]! += DT * v[i]!;
    }
    for (let i = 0; i <= K; i += 3) busy ||= Math.abs(v[i]!) > 1.5 || Math.abs(off(i)) > 0.4;
  }
  birds.forEach((bird, day) => {
    if (!bird.here) return;
    const wire = wireOf(day);
    bird.v += 1900 * dt;
    bird.y += bird.v * dt;
    if (!bird.on) {
      bird.alpha -= dt * 2.6;
      bird.here = bird.alpha > 0;
      busy = true;
      return;
    }
    const [floor, lift] = [read(wire.y, xs[day]!), clamp(read(wire.v, xs[day]!) * 0.6, -300, 400)];
    if (bird.y < floor - 0.5) return void (busy = true);
    if (bird.v - lift > 170) {
      pluck(wire, xs[day]!, Math.min(520, (bird.v - lift) * 0.8));
      busy = true;
    }
    Object.assign(bird, { y: floor, v: lift });
  });
  return busy;
}

const { wake, canvas } = stage(host, [], {
  layout(place, w) {
    wide = w;
    const spots = labels.map((label) => ({ ...place(label), high: place(label.querySelector(".piece")!).h }));
    xs = spots.map(({ x, w }) => x + w / 2);
    tall = clamp(spots[0]!.w * 0.72, 26, 58);
    const tops = [...new Set(spots.map(({ y }) => Math.round(y)))];
    wires = tops.map((top) => {
      const days = spots.flatMap(({ y }, day) => (Math.round(y) === top ? [day] : []));
      return { y: new Float64Array(K + 1), v: new Float64Array(K + 1), to: new Float64Array(K + 1), days, top, high: spots[days[0]!]!.high };
    });
    aim();
    rest();
  },
  frame,
  draw(ctx, colors) {
    for (const { y, days } of wires) {
      const line = (down: number, thick: number, color: string, alpha: number) => {
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        ctx.beginPath();
        for (let i = 0; i <= K; i++) ctx.lineTo((i / K) * wide, y[i]! + down);
        ctx.stroke();
      };
      line(2.2, 2.5, colors.dark, 0.5);
      line(0, 2, colors.wire, 1);
      line(-0.6, 0.7, colors.shine, 0.75);
      ctx.globalAlpha = 1;
      for (const day of days) {
        const x = xs[day]!;
        const { here, on, y: at, alpha } = birds[day]!;
        const size = day === TODAY ? tall * 1.22 : tall;
        const lean = Math.atan2(read(y, x + 8) - read(y, x - 8), 16) * 0.45;
        if (here) egg(ctx, size, x, at + 1, day === TODAY ? -1 : day * 5 + 2, { alpha: Math.max(0, alpha), angle: on ? lean : lean + (1 - alpha) * 0.9 });
        if (on) continue;
        // A day without an egg is a mark on the wire. Today keeps its place free.
        if (day === TODAY) outline(ctx, size, x, read(y, x), colors.egg);
        else {
          ctx.fillStyle = colors.shine;
          ctx.fillRect(x - 1, read(y, x) - 6, 2, 12);
        }
      }
    }
  },
});
host.classList.add("strung");

const figure = $("run");
let shown = now.run;
let counting = 0;
function count(to: number) {
  cancelAnimationFrame(counting);
  const [from, start] = [shown, performance.now()];
  if (still.matches || from === to) return void (figure.textContent = `${(shown = to)}`);
  if (!to) figure.animate([{ transform: "translateY(-0.12em)" }, { transform: "translateY(0.06em)", offset: 0.4 }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.5,0,.3,1)" });
  const tick = (time: number) => {
    const t = clamp((time - start) / 420);
    figure.textContent = `${(shown = Math.round(from + (to - from) * out(t)))}`;
    if (t < 1) counting = requestAnimationFrame(tick);
  };
  counting = requestAnimationFrame(tick);
}

function change() {
  const played = boxes.map(({ checked }) => checked);
  now = runOf(played, weekend.checked ? WEEKEND : []);
  let fresh = 0;
  played.forEach((on, day) => {
    const bird = birds[day]!;
    if (on === bird.on) return;
    if (on) Object.assign(bird, { here: true, alpha: 1, v: 0, y: read(wireOf(day).y, xs[day]!) - 110 - 26 * fresh++ });
    else {
      bird.v = -160;
      pluck(wireOf(day), xs[day]!, -260);
    }
    bird.on = on;
  });
  labels.forEach((label, day) => {
    label.dataset.is = now.days[day]!.is;
    label.querySelector(".what span")!.textContent = SAYS[now.days[day]!.is];
  });
  count(now.run);
  $("unit").textContent = now.run === 1 ? "day in a row" : "days in a row";
  $("ice").dataset.left = `${now.freezes}`;
  $("ice").querySelector("span")!.textContent = left(now.freezes);
  $("told").textContent = tell(now);
  aim();
  wake();
}
host.disabled = false;
$("switches").hidden = $("hint").hidden = false;
boxes.forEach((box, day) => (box.checked = PLAYED[day]!)); // A browser that comes back to the page may have kept others.
weekend.checked = false;
host.addEventListener("change", change);
weekend.addEventListener("change", change);
$("back").onclick = () => {
  boxes.forEach((box, day) => (box.checked = PLAYED[day]!));
  weekend.checked = false;
  change();
};

let from: [number, number] | null = null;
host.addEventListener("pointermove", ({ pointerType, buttons, clientX, clientY }) => {
  if (pointerType !== "mouse" || buttons || still.matches) return void (from = null);
  const box = canvas.getBoundingClientRect();
  const to: [number, number] = [clientX - box.left, clientY - box.top];
  for (const wire of wires)
    if (from && (from[1] - read(wire.y, from[0])) * (to[1] - read(wire.y, to[0])) < 0) {
      pluck(wire, to[0], clamp((to[1] - from[1]) * 22, -330, 330));
      wake();
    }
  from = to;
});
host.addEventListener("pointerleave", () => (from = null));

/* ---- One moment on two clocks ---- */

const when = $<HTMLInputElement>("when");
const owls = $<HTMLInputElement>("owls");
const zones = [...document.querySelectorAll<HTMLElement>(".zone")];
function move() {
  const [minute, starts] = [Number(when.value), owls.checked ? LATE : 0];
  const at = FROM + minute * 60_000;
  when.ariaValueText = `${clock(at)} UTC`;
  for (const zone of zones) {
    const offset = Number(zone.dataset.offset);
    const day = weekday(countsFor(at, offset, starts));
    zone.querySelector(".turn")!.setAttribute("x", `${turnsAt(offset, starts)}%`);
    const round = zone.querySelector(".round")!;
    round.setAttribute("x", `${(100 * minute) / LONG}%`);
    zone.querySelector("b")!.textContent = clock(at, offset);
    const said = zone.querySelector("p span")!;
    if (said.textContent === `counts for ${day}`) continue;
    said.textContent = `counts for ${day}`;
    if (!still.matches) round.querySelector("use")!.animate([{ translate: "0 0" }, { translate: "0 -16px", offset: 0.4 }, { translate: "0 0" }], { duration: 340, easing: "cubic-bezier(.3,.6,.4,1)" });
  }
}
const speak = () => ($("heard").textContent = heard(Number(when.value), owls.checked ? LATE : 0));
$("moment").hidden = false;
move();
when.oninput = move;
when.onchange = speak;
owls.onchange = () => (move(), speak());
