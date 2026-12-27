import { BOARDS, NIGHT, STEPS, flock, stepOf } from "../demo";
import { aside, egg, seats } from "./egg";
import { Rope, clamp, ride, stage, still } from "./string";

/* Midnight UTC. The list of the day goes down, an empty one takes its place, and a round from before midnight goes past the new list to the old one.
   The scroll moves the clock, and the clock says which of the three moments it is: 0 before midnight, 1 after it, 2 when the late round is in. */

const section = document.getElementById("midnight")!;
const host = document.getElementById("days")!;
const [fresh, old] = ["new-day", "old-day"].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement];
const label = document.getElementById("late")!;
const digits = [...document.querySelectorAll<HTMLElement>("#big b")];

const [board] = BOARDS;
const others = seats(flock(board), STEPS);
const [newRope, oldRope] = [new Rope(), new Rope()];
const late = { u: stepOf(board, NIGHT.late.score) / STEPS, y: 0, v: 0, on: false, passed: false };
let beat = -1;
let size = 20;
let [from, to] = [0, 1];
let [high, slope, wide] = [0, 0, 0];
/** Where the old list hangs, from 0 in the middle to 1 further down, and how much of the new one is there. */
const now = { down: 0, there: 0 };
const ropeU = (u: number) => from + (to - from) * u;
const loads = () => oldRope.load([...others.map(({ u }) => [ropeU(u), 18 / others.length] as const), ...(late.on && late.y >= 0 ? [[ropeU(late.u), 8] as const] : [])]);

function hang() {
  const [middle, up, low] = [0.62, 0.36, 0.84].map((part) => part * high) as [number, number, number];
  const y = middle + (low - middle) * now.down;
  oldRope.set(-10, wide + 10, y + slope, y - slope);
  newRope.set(-10, wide + 10, up + slope, up - slope);
  // The wire rises to the right, so the end of the words is what comes near it.
  const stand = (element: HTMLElement, rope: Rope) => {
    const y = Math.min(...[0, element.offsetWidth].map((x) => rope.at(rope.u(element.offsetLeft + x))));
    // In a narrow window the eggs stand under the words.
    const over = rope === oldRope && element.offsetLeft + element.offsetWidth > oldRope.px(from) ? size * 2.4 : 0;
    element.style.transform = `translateY(${(y - element.offsetHeight - 6 - over).toFixed(1)}px)`;
  };
  stand(old, oldRope);
  stand(fresh, newRope);
}

const goal = () => Math.min(1, beat);
const near = (value: number, end: number, dt: number) => (Math.abs(end - value) < 0.002 ? end : value + (end - value) * (1 - Math.exp(-6 * dt)));

const scene = stage(host, [newRope, oldRope], {
  part: (rope) => (rope === newRope ? now.there : 1),
  layout(_, w, h) {
    [wide, high, slope] = [w, h, Math.min(w * 0.018, h * 0.05)];
    size = w < 700 ? 14 : clamp(w * 0.0155, 18, 26);
    const box = host.getBoundingClientRect();
    const lane = host.querySelector(".lane")!.getBoundingClientRect();
    [from, to] = [lane.left - box.left, lane.right - box.left].map((x) => (x + 10) / (w + 20)) as [number, number];
    hang();
    loads();
  },
  frame(dt) {
    now.down = near(now.down, goal(), dt);
    now.there = near(now.there, goal(), dt);
    hang();
    let busy = now.down !== goal() || now.there !== goal();
    if (late.on) {
      const at = ropeU(late.u);
      const line = oldRope.y0 + (oldRope.y1 - oldRope.y0) * at;
      if (!late.passed && line + late.y >= newRope.at(at)) {
        late.passed = true;
        newRope.pluck(at, 5);
      }
      busy = ride(late, oldRope, at, dt, (speed) => {
        oldRope.pluck(at, speed / 70);
        loads();
        label.classList.add("in");
      }) || busy;
      if (still.matches) label.classList.add("in");
    }
    return busy;
  },
  draw(ctx) {
    for (const { u, side, deep, which, tilt } of others) {
      const at = ropeU(u);
      const x = oldRope.px(at) + side * size;
      const far = late.on ? (x - oldRope.px(ropeU(late.u))) / (size * 1.3) : 9;
      egg(ctx, size, x + (deep ? 0 : aside(far, size)), oldRope.at(at) - deep * size * 0.3, which, { deep, angle: oldRope.lean(at) + tilt });
    }
    if (!late.on) return;
    const at = ropeU(late.u);
    const x = oldRope.px(at);
    egg(ctx, size * 1.7, x, oldRope.y0 + (oldRope.y1 - oldRope.y0) * at + late.y, -1, { angle: oldRope.lean(at) });
    const half = label.offsetWidth / 2;
    label.style.transform = `translate(${(clamp(x, 16 + half, wide - 16 - half) - half).toFixed(1)}px, ${(oldRope.at(at) + 9).toFixed(1)}px)`;
  },
});

/** The digits roll over at midnight. In between they only change. */
function show(time: string, roll: boolean, way: number) {
  digits.forEach((digit, i) => {
    const was = digit.textContent!;
    digit.textContent = time.replace(":", "")[i]!;
    if (!roll) return;
    const gone = digit.cloneNode() as HTMLElement;
    gone.textContent = was;
    digit.after(gone);
    const timing = { duration: 560, delay: i * 45, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" as const };
    digit.animate([{ transform: `translateY(${way * 105}%)` }, { transform: "none" }], timing);
    gone.animate([{ transform: "none" }, { transform: `translateY(${way * -105}%)` }], timing).onfinish = () => gone.remove();
  });
}

/** The time of the page, in minutes after 21:00 and in words. */
export function turn(minute: number, time: string) {
  const next = minute < 180 ? 0 : minute < 200 ? 1 : 2;
  const before = beat;
  if (next === before) return show(time, false, 1);
  beat = next;
  show(time, before >= 0 && (next === 0) !== (before === 0) && !still.matches, next > before ? 1 : -1);
  section.dataset.beat = `${next}`;
  if (before < 0) Object.assign(now, { down: goal(), there: goal() });
  if (next < 2) {
    late.on = false;
    label.classList.remove("in");
  } else if (!late.on) Object.assign(late, { on: true, passed: before < 0, y: before < 0 ? 0 : -high * 0.95, v: 0 });
  loads();
  scene.wake();
}
