import { egg } from "../../home/egg";
import { Rope, clamp, leap, ride, stage, still } from "../../home/string";
import { CURVE, SHOWN, levelIn, saysOf, startsOf } from "../levels";

/* The stair of /currencies: one wire for each level. The egg walks along a wire as its points grow, and hops onto the next one. */

const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;
const [FLOOR, ROOF] = [0.82, 0.2];
const START = 180;
const HOP = 0.46;
const host = $<HTMLElement>("climb");
const lane = host.querySelector(".lane")!;
const labels = [...host.querySelectorAll<SVGSVGElement>(".level")];
const [first, growth] = [$<HTMLInputElement>("first"), $<HTMLInputElement>("growth")];
const tag = document.createElementNS("http://www.w3.org/2000/svg", "text");
tag.setAttribute("class", "hop");
$<SVGSVGElement>("stairs").append(tag);

const ropes = labels.map(() => new Rope());
let starts = startsOf(CURVE);
let has = START; // What the player has, and `seen` is how far the egg got.
let seen = START;
let level = levelIn(starts, START); // The wire on which the egg stands.
let fly: { t: number; from: number; u: number } | null = null;
const you = { y: 0, v: 0 };
const goal = () => starts.slice(0, SHOWN).map((start) => start / starts[SHOWN - 1]!);
let tops = goal();
let box = { x: 0, y: 0, w: 1, h: 1 };

const last = () => starts[SHOWN]! - 1; // The right end of the picture.
const on = (points: number) => Math.min(SHOWN, levelIn(starts, points));
/** How far along its wire the egg stands. */
const along = (points: number, at: number) => 0.1 + 0.8 * clamp((points - starts[at - 1]!) / (starts[at]! - starts[at - 1]!));
const load = () => ropes.forEach((rope, i) => rope.load(i === level - 1 && !fly ? [[along(seen, level), 5]] : []));

function place() {
  ropes.forEach((rope, i) => {
    const y = box.y + box.h * (FLOOR - (FLOOR - ROOF) * tops[i]!);
    rope.set(box.x + (box.w * i) / SHOWN, box.x + (box.w * (i + 1)) / SHOWN, y);
    labels[i]!.setAttribute("y", `${(100 * (y - box.y)) / box.h}%`);
  });
}

let shown = "";
function write() {
  const { big, small } = saysOf({ first: Number(first.value), growth: Number(growth.value) }, Math.round(seen));
  if (big + small === shown) return;
  const up = shown && !shown.startsWith(big);
  shown = big + small;
  $("big").textContent = big;
  $("small").textContent = small;
  if (up && !still.matches) $("big").animate([{ transform: "translateY(0.25em)", opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "cubic-bezier(.16,1,.3,1)" });
  labels.forEach((label, i) => label.classList.toggle("got", i < on(seen)));
}

function walk(dt: number) {
  if (still.matches) {
    [seen, level, fly] = [has, on(has), null];
    return false;
  }
  if (fly) {
    if ((fly.t += dt / HOP) < 1) return true;
    fly = null;
    const rope = ropes[level - 1]!;
    you.y = rope.sag(along(seen, level));
    you.v = 0;
    rope.pluck(along(seen, level), 8, 0.1);
    load();
    return true;
  }
  if (seen !== has) {
    const pace = (starts[level]! - starts[level - 1]!) * 1.9 * dt;
    seen = seen < has ? Math.min(has, seen + pace) : Math.max(has, seen - pace);
  }
  const next = on(seen);
  if (next !== level) {
    const was = along(next > level ? starts[level]! : seen, level);
    ropes[level - 1]!.pluck(was, -5, 0.1);
    fly = { t: 0, from: level, u: was };
    // One wire at a time on the way up.
    if (next > level) seen = Math.max(starts[level]!, Math.min(seen, has));
    level = next;
    load();
    return true;
  }
  load();
  return seen !== has;
}

const { wake } = stage(host, ropes, {
  layout(at) {
    box = at(lane);
    place();
    load();
  },
  frame(dt) {
    const to = goal();
    const part = 1 - Math.exp(-dt * 11);
    let busy = false;
    tops = tops.map((top, i) => {
      if (Math.abs(to[i]! - top) < 0.0005) return to[i]!;
      busy = true;
      return top + (to[i]! - top) * part;
    });
    if (busy) place();
    busy = walk(dt) || busy;
    write();
    if (fly) return true;
    const u = along(seen, level);
    return ride(you, ropes[level - 1]!, u, dt, (speed) => ropes[level - 1]!.pluck(u, speed / 90, 0.1)) || busy;
  },
  draw(ctx, colors) {
    ctx.strokeStyle = colors.wire;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.5;
    for (let i = 1; i < SHOWN; i++) {
      ctx.beginPath();
      ctx.moveTo(ropes[i]!.x0, ropes[i - 1]!.y0);
      ctx.lineTo(ropes[i]!.x0, ropes[i]!.y0);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const rope = ropes[level - 1]!;
    const u = along(seen, level);
    const high = box.w < 700 ? 34 : 50;
    let [x, y, angle] = [rope.px(u), rope.y0 + you.y, rope.lean(u) * 0.6];
    if (fly) {
      // Up from the end of one wire, over the edge and down on the other.
      const from = ropes[fly.from - 1]!;
      const [x0, y0] = [from.px(fly.u), from.at(fly.u)];
      y = rope.at(u);
      angle = Math.sin(fly.t * Math.PI) * 0.22 * Math.sign(x - x0);
      [x, y] = leap(fly.t, x0, y0, x, y, 34);
    }
    egg(ctx, high, x, y, -1, { angle });
    tag.setAttribute("x", `${clamp(x - box.x, 14, box.w - 14)}`);
    tag.setAttribute("y", `${y - box.y - high - 9}`);
    tag.textContent = Math.round(seen).toLocaleString("en-US");
  },
});

/** For a screen reader, once the visitor stops. */
let later = 0;
function said() {
  clearTimeout(later);
  later = window.setTimeout(() => {
    const { big, small } = saysOf({ first: Number(first.value), growth: Number(growth.value) }, has);
    $("said").textContent = `${big}. ${small}`;
  }, 500);
}
const buttons = [$<HTMLButtonElement>("day"), $<HTMLButtonElement>("week")];
function change() {
  // Beyond the picture the levels go on, and the egg waits at its end.
  for (const button of buttons) button.setAttribute("aria-disabled", `${has >= last()}`);
  said();
  const { top, bottom } = host.getBoundingClientRect();
  if (bottom <= 0 || top >= innerHeight) {
    // Nobody sees the egg walk, so the words do not wait for it.
    [seen, level, fly] = [has, on(has), null];
    load();
    write();
  }
  wake();
}
const earn = (points: number) => {
  has = Math.min(Math.max(has, last()), has + points);
  change();
};
buttons[0]!.onclick = () => earn(50);
buttons[1]!.onclick = () => earn(350);
$<HTMLButtonElement>("over").onclick = () => {
  has = START;
  [first.value, growth.value] = [`${CURVE.first}`, `${CURVE.growth}`];
  curve();
};
function curve() {
  starts = startsOf({ first: Number(first.value), growth: Number(growth.value) });
  document.querySelector('output[for="first"]')!.textContent = first.value;
  document.querySelector('output[for="growth"]')!.textContent = `${growth.value}%`;
  labels.forEach((label, i) => (label.querySelector(".from")!.textContent = starts[i]!.toLocaleString("en-US")));
  growth.setAttribute("aria-valuetext", `${growth.value} percent`);
  change();
}
first.oninput = growth.oninput = curve;
for (const part of document.querySelectorAll<HTMLElement>("#tune [hidden]")) part.hidden = false;
host.classList.add("on");
curve();
clearTimeout(later); // Nobody has touched anything yet, so nothing is said.
