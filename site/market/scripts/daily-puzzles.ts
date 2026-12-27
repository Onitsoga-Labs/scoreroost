import { nth } from "../../demo";
import { type Seat, egg, outline, seats } from "../../home/egg";
import { Rope, clamp, out, ride, stage, still } from "../../home/string";
import { inWords } from "../../streak";
import { redraw } from "../redraw";
import { MIXED, STARS, TIMES, after, along, answerIn, cardSays, clock, requestIn, streakOf } from "../puzzle";
import { write } from "../write";

/* The puzzle of /daily-puzzles. A visitor joins eight stars, the line between them comes down as the wire of today's board, and their time lands on it. */

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const host = document.querySelector<HTMLElement>(".open")!;
const [sky, stars, solved, start, time, hint, mine] = [$("sky"), $("stars"), $("solved"), $<HTMLButtonElement>("start"), $("time"), $("hint"), $("mine")];
const buttons = [...stars.querySelectorAll<HTMLButtonElement>(".star")];
const starOf = (i: number) => buttons.find((one) => one.dataset.star === `${i}`)!;

/** "ready", then "asks" while the clock runs, "folds" while the line comes down, and "solved". */
let phase: "ready" | "asks" | "folds" | "solved" = "ready";
let found = 0;
let began = 0;
let tries: number[] = [];

const [board, days] = [new Rope(), new Rope()];
let size = 40;
let spots: [x: number, y: number][] = [];
let flock: Seat[] = [];
let fold = 0;
/** The egg of the visitor, and one of a later try, which cannot stay. */
const me = { u: 0, y: -400, v: 0, there: false };
const late = { u: 0, y: 0, v: 0, rest: 0, there: false };
const today = { y: -120, v: 0, there: false };

const STEPS = 60;
function perch() {
  const seen: Record<number, number> = {};
  flock = seats(
    TIMES.map((tenths) => {
      const step = Math.round(along(tenths) * STEPS);
      return { score: -tenths, step, deep: (seen[step] = (seen[step] ?? -1) + 1) };
    }),
    STEPS,
  );
}
perch();
// The wire goes on past both ends of the window.
let [left, wide] = [0, 1];
const on = (u: number) => (left + wide * u - board.x0) / (board.x1 - board.x0);
const dayAt = (i: number) => (i + 0.5) / 8;
function load() {
  board.load([...flock.map(({ u }) => [on(u), 0.35] as const), ...(me.there ? [[on(me.u), 5] as const] : [])]);
  days.load(streakOf(false).days.slice(0, 7).flatMap(({ is }, i) => (is === "freeze" ? [] : [[dayAt(i), 1.1] as [number, number]])).concat(today.there ? [[dayAt(7), 2.6]] : []));
}

function frame(dt: number) {
  let busy = false;
  if (phase === "folds") {
    busy = true;
    fold = Math.min(1, fold + dt / 0.75);
    if (fold === 1) land();
  }
  for (const [one, rope, u] of [[me, board, on(me.u)], [today, days, dayAt(7)]] as const)
    if (one.there && ride(one, rope, u, dt, (speed) => rope.pluck(u, speed / 60))) busy = true;
  if (late.there) {
    busy = true;
    const flies = ride(late, board, on(late.u), dt, (speed) => board.pluck(on(late.u), speed / 110));
    if (!flies && (late.rest += dt) > 1.4) late.there = false;
  }
  return busy;
}

function draw(ctx: CanvasRenderingContext2D, { wire, shine, ink }: { wire: string; shine: string; ink: string }) {
  for (const { u, side, deep, which, tilt } of flock) egg(ctx, size * 0.72, board.px(on(u)) + side * size * 0.6, board.at(on(u)) - deep * size * 0.16, which, { deep, angle: board.lean(on(u)) + tilt });
  if (late.there) {
    const [x, y] = [board.px(on(late.u)), board.y0 + late.y];
    ctx.globalAlpha = clamp((1.4 - late.rest) * 3);
    outline(ctx, size, x, y, shine);
    ctx.globalAlpha = 1;
  }
  if (me.there) egg(ctx, size * 1.35, board.px(on(me.u)), board.y0 + me.y, -1, { angle: board.lean(on(me.u)) });

  // The line between the stars that are found. In the end it comes down and is the wire.
  const joined = spots.slice(0, found).concat(found === STARS.length ? [spots[0]!] : []);
  if (phase === "asks" || phase === "folds") {
    const t = out(fold);
    const order = spots.map(([x], i) => [x, i] as const).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
    ctx.strokeStyle = fold ? wire : shine;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 1 - Math.max(0, fold - 0.8) * 4;
    ctx.beginPath();
    joined.forEach(([x, y], n) => {
      const place = order.indexOf(n % STARS.length) / (STARS.length - 1);
      ctx.lineTo(x + (board.px(on(place)) - x) * t, y + (board.at(on(place)) - y) * t);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (phase === "solved") {
    streakOf(true).days.forEach(({ is }, i) => {
      const [x, y] = [days.px(dayAt(i)), days.at(dayAt(i))];
      if (is === "freeze") {
        ctx.fillStyle = ink;
        ctx.fillRect(x - 1, y - 14, 2, 14);
      } else if (i < 7) egg(ctx, size * 0.72, x, y, i * 5);
      else if (today.there) egg(ctx, size * 0.95, x, days.y0 + today.y, -1);
    });
  }
}

const scene = stage(host, [board, days], {
  frame,
  draw,
  part: (rope) => (rope === days && phase !== "solved" ? 0 : 1),
  layout(place, w) {
    size = w < 700 ? 30 : 40;
    const lane = place($("wire"));
    [left, wide] = [lane.x + size / 2, lane.w - size];
    board.set(-40, w + 40, lane.y + lane.h, lane.y + lane.h);
    const row = place($("days"));
    if (row.w) days.set(row.x, row.x + row.w, row.y + row.h);
    const box = place(stars);
    if (box.w) spots = STARS.map(([, x, y]) => [box.x + (box.w * x) / 100, box.y + (box.h * y) / 100]);
    load();
  },
});

/* ---- The puzzle ---- */

const say = (text: string) => ($("said").textContent = text);
function show(next: typeof phase) {
  phase = next;
  sky.classList.toggle("asks", next === "asks" || next === "folds");
  stars.hidden = next === "solved";
  solved.hidden = next !== "solved";
  start.hidden = next === "asks" || next === "folds";
}
let [ticking, near] = [0, true];
function tick() {
  cancelAnimationFrame(ticking);
  if (phase !== "asks" || !near) return;
  time.textContent = clock(Math.floor((performance.now() - began) / 100));
  ticking = requestAnimationFrame(tick);
}
// Out of the window nobody reads the clock, so it draws nothing.
new IntersectionObserver(([entry]) => {
  near = entry!.isIntersecting;
  tick();
}).observe(time);
start.onclick = () => {
  [found, fold] = [0, 0];
  for (const button of buttons) {
    button.disabled = false;
    button.classList.remove("lit");
  }
  show("asks");
  measure();
  hint.textContent = tries.length ? "Same stars, and now you know where they are." : "Tap them from the lowest number to the highest.";
  say(`The clock is running. ${hint.textContent}`);
  began = performance.now();
  tick();
  buttons[0]!.focus({ preventScroll: true });
  scene.wake();
};
/** The stars have a place only while they are shown. */
function measure() {
  const [box, all] = [stars.getBoundingClientRect(), scene.canvas.getBoundingClientRect()];
  spots = STARS.map(([, x, y]) => [box.left - all.left + (box.width * x) / 100, box.top - all.top + (box.height * y) / 100]);
}
for (const button of buttons)
  button.onclick = () => {
    if (phase !== "asks") return;
    const i = Number(button.dataset.star);
    if (i < found) return;
    if (i > found) {
      hint.textContent = "There's a lower number left.";
      say(hint.textContent);
      if (!still.matches) button.animate([{ transform: "none" }, { transform: "translateX(-5px)" }, { transform: "translateX(5px)" }, { transform: "none" }], { duration: 220 });
      return;
    }
    found++;
    button.classList.add("lit");
    hint.textContent = `${found} of ${STARS.length}`;
    say(`${STARS[i]![0]} is right. ${hint.textContent}.`);
    if (found === STARS.length) finish();
    scene.wake();
  };

function finish() {
  const tenths = Math.max(20, Math.floor((performance.now() - began) / 100));
  tries = [...tries, tenths];
  time.textContent = clock(tenths);
  hint.textContent = "Solved. It's a swallow.";
  show("folds");
  if (still.matches) land();
}

/** The line is down. The time falls onto the board, and the day onto the streak. */
function land() {
  fold = 1;
  const now = after(tries);
  const last = tries.at(-1)!;
  const [again, faster] = [tries.length > 1, last < now.time];
  board.pluck(0.5, 9, 0.12);
  if (!again) {
    Object.assign(me, { u: along(now.time), y: -board.y0 * 0.55, v: 0, there: true });
    Object.assign(today, { y: -90, v: 0, there: true });
  } else Object.assign(late, { u: along(last), y: -200, v: 0, rest: 0, there: !still.matches });
  $("place").textContent = nth(now.place);
  $("of").textContent = `of ${now.of} today`;
  $("run").textContent = inWords(streakOf(true));
  mine.hidden = false;
  mine.lastElementChild!.textContent = again ? `${clock(now.time)} counts, ${clock(last)} doesn't` : `${clock(now.time)}, counted`;
  // Over the egg, and all of it inside the window.
  const [wide, half] = [mine.parentElement!.clientWidth, mine.offsetWidth / 2];
  mine.style.left = `${clamp(along(now.time) * wide, half + 8, wide - half - 8)}px`;
  $("first").textContent = `${clock(TIMES[0]!)}, ${now.time < TIMES[0]! ? "2nd" : "1st"}`;
  hint.textContent = again ? `${faster ? "Faster, but only" : "Only"} your first try counts.` : "Counted. Try it again and see if you can beat your time.";
  start.textContent = "Try it again";
  write($("sent"), requestIn(tries));
  write($("read"), answerIn(tries));
  redraw($("card"), cardSays(now));
  $("card").setAttribute("aria-label", `A score card: ${nth(now.place)} of ${now.of} on Today's puzzle, ${clock(now.time)}`);
  show("solved");
  const row = $("days").getBoundingClientRect();
  const all = scene.canvas.getBoundingClientRect();
  days.set(row.left - all.left, row.right - all.left, row.bottom - all.top);
  load();
  say(`${hint.textContent} ${nth(now.place)} of ${now.of} today with ${clock(now.time)}. ${$("run").textContent}`);
  start.focus({ preventScroll: true });
  if (!still.matches) $("place").animate([{ transform: "translateY(0.2em)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.9,.3,1)" });
  scene.wake();
}

/* ---- Before the first try ---- */

host.classList.add("live");
stars.append(...MIXED.map((i) => starOf(i)));
time.textContent = clock(0);
mine.hidden = true;
show("ready");
load();
scene.wake();
