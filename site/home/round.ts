import { BOARDS, type Board, START, STEPS, after, flock, nth, played, stepOf, words } from "../demo";
import { type Seat, aside, egg, outline, seats } from "./egg";
import { Rope, clamp, out, ride, stage, still } from "./string";

/* The first screen: three boards on three strings, and a fourth string that holds the visitor's next score.
   What each board does with a score is what the egg does. The better one stays and the other one falls, a total rolls on, a first try stands. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const score = $<HTMLInputElement>("score");
const reset = $<HTMLButtonElement>("reset");
const play = $<HTMLFormElement>("play");
const host = $("instrument");
const tip = $("tip");
const FLY = 0.46;

let sent = [START];
/** What the visitor sent so far, for the parts further down that show it too. */
export const results = () => sent;
const watchers: (() => void)[] = [];
export const onRound = (tell: () => void) => void watchers.push(tell);

let aim = false;
const part = (board: Board, score: number) => stepOf(board, score) / STEPS;

type Now = ReturnType<typeof after>;
const boards = BOARDS.map((board) => {
  const row = host.querySelector<HTMLElement>(`[data-board="${board.key}"]`)!;
  const [lane, flag, first] = [".lane", ".flag", ".leader"].map((name) => row.querySelector<HTMLElement>(name)!) as [HTMLElement, HTMLElement, HTMLElement];
  const now = after(board, sent);
  return {
    board, row, lane, flag, first, now,
    rope: new Rope(),
    others: seats(flock(board), STEPS),
    you: { u: part(board, now.score), y: 0, v: 0 },
    roll: null as { from: number; to: number; t: number } | null,
    // Set by the layout.
    from: 0, to: 1, pull: 1, left: 0, top: 0, wide: 0, high: 0,
  };
});
type One = (typeof boards)[number];
const own = { rope: new Rope(), at: 0.5, y: 0, v: 0, away: 0, big: 46 };
let size = 20; // The height of the other players' eggs.
let wide = 0;
let flying: { t: number; one: One; now: Now; kept: boolean; x0: number; y0: number; u: number }[] = [];
let falling: { x: number; y: number; vx: number; vy: number; angle: number; turn: number; left: number }[] = [];

const ropeU = (one: One, u: number) => one.from + (one.to - one.from) * u;
const loads = (one: One) => one.rope.load([...one.others.map(({ u }) => [ropeU(one, u), (16 * one.pull) / one.others.length] as const), [ropeU(one, one.you.u), 8 * one.pull]]);

function say(one: One, now: Now) {
  one.now = now;
  one.flag.querySelector("b")!.textContent = nth(now.place);
  one.flag.querySelector("span")!.textContent = `of ${now.of}`;
  one.flag.querySelector("small")!.textContent = words(one.board, now, sent);
  one.first.classList.toggle("passed", now.score >= one.others.reduce((most, { score }) => Math.max(most, score), 0));
  one.wide = 0;
  if (still.matches) one.flag.animate([{ opacity: 0.2 }, { opacity: 1 }], 240);
}

const drop = (one: One, u: number, side: number) => falling.push({ x: one.rope.px(ropeU(one, u)), y: one.rope.at(ropeU(one, u)), vx: side * 70, vy: -210, angle: 0, turn: side * 5, left: 0.62 });

/** An egg touches down on a board. */
function land({ one, u, now, kept }: (typeof flying)[number]) {
  one.rope.pluck(ropeU(one, u), 9 * one.pull);
  say(one, now);
  if (kept) return void drop(one, u, u < one.you.u ? -1 : 1);
  const goal = part(one.board, now.score);
  if (one.board.mode === "total") one.roll = { from: one.you.u, to: goal, t: 0 };
  else {
    drop(one, one.you.u, -1);
    Object.assign(one.you, { u: goal, y: one.rope.sag(ropeU(one, goal)), v: 0 });
  }
  loads(one);
}

function frame(dt: number) {
  for (const flight of flying) flight.t += dt;
  const down = flying.filter(({ t }) => t >= FLY);
  flying = flying.filter(({ t }) => t < FLY);
  down.forEach(land);
  for (const one of falling) {
    one.vy += 1900 * dt;
    one.x += one.vx * dt;
    one.y += one.vy * dt;
    one.angle += one.turn * dt;
    one.left -= dt;
  }
  falling = falling.filter(({ left }) => left > 0);
  let busy = flying.length + falling.length > 0;
  for (const one of boards) {
    if (one.roll) {
      const t = Math.min(1, (one.roll.t += dt / 0.6));
      one.you.u = one.roll.from + (one.roll.to - one.roll.from) * out(t);
      if (t === 1) one.roll = null;
      loads(one);
      busy = true;
    }
    const at = ropeU(one, one.you.u);
    busy = ride(one.you, one.rope, at, dt, (speed) => one.rope.pluck(at, speed / 90)) || busy;
  }
  // After a score has left, the next egg drops onto the visitor's string.
  if (own.away > 0 && (own.away -= dt) <= 0) {
    Object.assign(own, { y: -60, v: 0 });
    own.rope.load([[own.at, 12]]);
  }
  return own.away > 0 || ride(own, own.rope, own.at, dt, (speed) => own.rope.pluck(own.at, speed / 70)) || busy;
}

/** Where an egg of the others stands: the ones beside the visitor's make room for it. */
function spotOf(one: One, { u, side, deep }: Seat) {
  const at = ropeU(one, u);
  const x = one.rope.px(at) + side * size;
  const far = (x - one.rope.px(ropeU(one, one.you.u))) / (size * 1.3);
  return { at, x: x + (deep ? 0 : aside(far, size)), y: one.rope.at(at) - deep * size * 0.3 };
}

function draw(ctx: CanvasRenderingContext2D, colors: { egg: string; wire: string }) {
  for (const one of boards) {
    const { rope, you, board } = one;
    const mine = ropeU(one, you.u);
    const middle = rope.px(mine);
    for (const seat of one.others) {
      const { at, x, y } = spotOf(one, seat);
      egg(ctx, size, x, y, seat.which, { deep: seat.deep, angle: rope.lean(at) + seat.tilt });
    }
    if (aim) {
      const value = Number(score.value);
      const at = ropeU(one, part(board, board.mode === "total" ? after(board, sent).score + value : value));
      outline(ctx, size * 1.7, rope.px(at), rope.at(at), colors.egg);
    }
    egg(ctx, size * 1.7, middle, rope.y0 + (rope.y1 - rope.y0) * mine + you.y, -1, { angle: rope.lean(mine) * 1.4 });
    // The words hang below the egg and stay inside the window.
    one.wide ||= one.flag.offsetWidth;
    const x = clamp(middle - one.wide / 2, 16, wide - 16 - one.wide);
    one.flag.style.transform = `translate(${(x - one.left).toFixed(1)}px, ${(Math.max(rope.at(mine), rope.at(rope.u(x))) - one.top + 6).toFixed(1)}px)`;
  }
  if (own.away <= 0) egg(ctx, own.big, own.rope.px(own.at), own.rope.y0 + own.y, -1, { angle: own.rope.lean(own.at) });
  ctx.fillStyle = colors.wire;
  for (const end of [own.rope.x0, own.rope.x1]) {
    ctx.beginPath();
    ctx.arc(end, own.rope.y0, 3.5, 0, 7);
    ctx.fill();
  }
  for (const { t, x0, y0, one, u } of flying) {
    if (t < 0) {
      egg(ctx, own.big, x0, y0);
      continue;
    }
    // Thrown up, over the string, and down on it.
    const x1 = one.rope.px(ropeU(one, u));
    const y1 = one.rope.at(ropeU(one, u));
    const over = 46;
    const root = Math.sqrt((y0 - y1 + over) / over);
    const top = root / (1 + root);
    const way = t / FLY;
    const y = y1 - over + (over / (1 - top) ** 2) * (way - top) ** 2;
    egg(ctx, own.big, x0 + (x1 - x0) * way, y, -1, { scale: 1 + ((size * 1.7) / own.big - 1) * way, angle: (x1 - x0) * 0.0007 * Math.sin(way * 3.14) });
  }
  for (const { x, y, angle, left } of falling) egg(ctx, size * 1.7, x, y, -1, { angle, alpha: clamp(left / 0.3) });
}

const scene = stage(host, [...boards.map(({ rope }) => rope), own.rope], {
  frame,
  draw,
  layout(place, w) {
    wide = w;
    // Not higher than the room between two wires allows, or a stack would reach the words above it.
    size = w < 700 ? 14 : Math.min(clamp(w * 0.0155, 18, 26), place(boards[0]!.row).h * 0.2);
    own.big = w < 700 ? 42 : 46;
    for (const one of boards) {
      const [lane, row] = [place(one.lane), place(one.row)];
      // The style sheet says where a string passes at both ends of its lane.
      const style = getComputedStyle(one.row);
      const [a, b] = ["--a", "--b"].map((name) => lane.y + (lane.h * parseFloat(style.getPropertyValue(name))) / 100) as [number, number];
      const slope = (b - a) / lane.w;
      one.rope.set(-10, w + 10, a - slope * (lane.x + 10), b + slope * (w + 10 - lane.x - lane.w));
      Object.assign(one, { from: one.rope.u(lane.x), to: one.rope.u(lane.x + lane.w), pull: clamp(lane.h / 80, 0.7, 1.6), left: row.x, top: row.y, wide: 0 });
      loads(one);
      const best = one.others.find(({ place, deep }) => place === 1 && !deep)!;
      if (w >= 700) one.first.style.transform = `translate(${(one.rope.px(ropeU(one, best.u)) + size - row.x).toFixed(1)}px, ${(one.rope.y0 + (one.rope.y1 - one.rope.y0) * ropeU(one, best.u) - row.y - one.first.offsetHeight - 3).toFixed(1)}px)`;
      else one.first.style.transform = "";
    }
    const track = place(score);
    own.rope.set(track.x, track.x + track.w, track.y + track.h - 18);
    hold();
  },
});

/** The thumb of the input is 44 pixels wide and cannot be seen. The egg stands where it is. */
function hold() {
  const { x0, x1 } = own.rope;
  own.at = (22 + (Number(score.value) / 100) * (x1 - x0 - 44)) / (x1 - x0);
  if (own.away <= 0) own.rope.load([[own.at, 12]]);
}

/* ---- An egg says who it is ---- */

/** The names come with site/home/near.ts, a moment after the first picture. */
let nameOf: ((i: number) => string) | undefined;
export const names = (of: typeof nameOf) => void (nameOf = of);

function name(clientX: number, clientY: number) {
  const box = scene.canvas.getBoundingClientRect();
  const [x, y] = [clientX - box.left, clientY - box.top];
  let found: { far: number; x: number; y: number; text: string } | undefined;
  const look = (at: { x: number; y: number }, high: number, text: () => string) => {
    const far = Math.hypot((x - at.x) * 1.2, y - at.y + high / 2) / high;
    if (far < 0.75 && far < (found?.far ?? 1)) found = { far, x: at.x, y: at.y - high, text: text() };
  };
  for (const one of boards) {
    const { rope, you, now } = one;
    const mine = ropeU(one, you.u);
    look({ x: rope.px(mine), y: rope.at(mine) }, size * 1.7, () => `You, ${nth(now.place)}, ${now.score} points`);
    for (const seat of one.others) look(spotOf(one, seat), size, () => `${nameOf ? `${nameOf(seat.i)}, ` : ""}${nth(seat.place + Number(now.score > seat.score))}, ${seat.score} points`);
  }
  tip.hidden = !found;
  if (!found) return;
  tip.textContent = found.text;
  const half = tip.offsetWidth / 2;
  const top = scene.canvas.offsetTop;
  tip.style.transform = `translate(${clamp(found.x - half, 8, wide - 8 - 2 * half).toFixed(1)}px, ${(found.y + top - tip.offsetHeight - 6).toFixed(1)}px)`;
}
host.addEventListener("pointermove", ({ pointerType, buttons, clientX, clientY }) => pointerType === "mouse" && !buttons && name(clientX, clientY));
host.addEventListener("pointerup", ({ pointerType, target, clientX, clientY }) => pointerType !== "mouse" && target !== score && name(clientX, clientY));
host.addEventListener("pointerleave", ({ pointerType }) => pointerType === "mouse" && (tip.hidden = true));

/* ---- What the request and its answer say about the last score ---- */

let times = 1;
function show(all: Now[]) {
  const last = sent.at(-1)!;
  for (const b of document.querySelectorAll("#sent b, #poster b")) b.textContent = `${last}`;
  $("round").textContent = `round-${sent.length}`;
  $("when").textContent = played(sent.length);
  $("got").querySelectorAll("b").forEach((b, i) => (b.textContent = `"${all[i]!.result}"`));
  $("said").textContent = `Sent ${last}. ${BOARDS.map((board, i) => `${board.title}: ${nth(all[i]!.place)} of ${all[i]!.of}, ${words(board, all[i]!, sent)}`).join(". ")}.`;
  times = 1;
  $("times").textContent = "";
  answer(false);
  for (const tell of watchers) tell();
  reset.disabled = sent.length < 2;
}
function answer(again: boolean) {
  $("got").classList.toggle("gone", again);
  $("again").classList.toggle("gone", !again);
}
const resend = $("resend");
resend.hidden = false;
resend.onclick = () => {
  answer(true);
  $("times").textContent = `Sent ${++times} times, counted once`;
  for (const lit of [$("round"), $("again")]) lit.animate({ backgroundColor: [getComputedStyle(resend).getPropertyValue("--egg-soft"), "transparent"] }, 700);
};

function send() {
  flying.forEach(land); // A quick second score ends the flight of the first.
  flying = [];
  for (const one of boards) {
    if (one.roll) one.you.u = one.roll.to;
    one.roll = null;
  }
  const value = Number(score.value);
  sent = [...sent, value];
  aim = false;
  tip.hidden = true;
  const all = BOARDS.map((board) => after(board, sent));
  show(all);
  const [x0, y0] = [own.rope.px(own.at), own.rope.at(own.at)];
  boards.forEach((one, i) => {
    const now = all[i]!;
    flying.push({ t: i * -0.07, one, now, kept: now.result === "kept", x0, y0, u: one.board.mode === "total" ? one.you.u : part(one.board, value) });
  });
  own.away = 0.7;
  own.rope.load([]);
  own.rope.pluck(own.at, -7);
  scene.wake();
}

play.hidden = false;
$("next").textContent = score.value; // A browser may keep the last value of the input over a reload.
score.oninput = () => {
  $("next").textContent = score.value;
  aim = true;
  hold();
  scene.wake();
};
score.onblur = () => {
  aim = false;
  scene.wake();
};
play.onsubmit = (event) => {
  event.preventDefault();
  send();
};
// Letting go of the egg sends the score. Only a pointer does that: an arrow key moves the egg by one, and Send or Enter is there for the keyboard.
let held = false;
score.onpointerdown = ({ button }) => (held = button === 0);
addEventListener("pointercancel", () => (held = false));
addEventListener("pointerup", () => {
  if (held) setTimeout(() => play.requestSubmit()); // The input takes its last value after this event.
  held = false;
});
reset.onclick = () => {
  [sent, flying, falling] = [[START], [], []];
  const all = BOARDS.map((board) => after(board, sent));
  show(all);
  boards.forEach((one, i) => {
    say(one, all[i]!);
    one.roll = { from: one.you.u, to: part(one.board, all[i]!.score), t: 0 };
  });
  scene.wake();
  score.focus({ preventScroll: true });
};

/** All four strings, one after the other. */
export function strum() {
  if (still.matches) return;
  [own, ...boards.toReversed()].forEach(({ rope }, i) =>
    setTimeout(() => {
      rope.pluck(0.12, -7);
      scene.wake();
    }, i * 80),
  );
}
