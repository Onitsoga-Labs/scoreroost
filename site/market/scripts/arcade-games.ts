import { nth } from "../../demo";
import { egg, outline } from "../../home/egg";
import { Rope, clamp, stage, still } from "../../home/string";
import { type Gap, GAPS, HOLE_GAPS, LENGTH, OF, OTHERS, PLACE, TURNS, begin, beginTurns, calls, lines, placeOf, press, refused, scoreOf, step, turn } from "../hop";
import { write } from "../write";

/* The game of /arcade-games. site/market/hop.ts has its rules, and this file its picture, its keys, the table and the three calls. */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const [game, score, state, how, play, hop, turns] = [$("game"), $("score"), $("state"), $("how"), $<HTMLButtonElement>("play"), $<HTMLButtonElement>("hop"), $<HTMLButtonElement>("turns")];
const n = (value: number) => value.toLocaleString("en-US");
const STEP = 1 / 120;

let byTurns = still.matches;
let run = begin();
let now = beginTurns();
let phase: "waits" | "runs" | "stopped" | "done" = "waits";
let round = 0;
let began = 0;
let code = "";
let best = 0;
let rest = 0; // Time that is not yet a whole step.
let place = 0; // Where the egg of the turns is drawn, in places. It follows `now.place`.
let left = 0; // The place that it comes from.
let drop = 0;

/* ---- The picture ---- */

const both = [GAPS, HOLE_GAPS].map((gaps): { from: number; to: number; rope: Rope }[] => {
  const cuts = gaps.flatMap(([from, wide]: Gap) => [from, from + wide]);
  const ends = [-700, ...cuts, LENGTH + 700];
  return ends.filter((_, i) => i % 2 === 0).map((from, i) => ({ from, to: ends[2 * i + 1]!, rope: new Rope() }));
});
const pieces = () => both[Number(byTurns)]!;
let [scale, ground, start, size] = [3, 200, 200, 50];
const here = () => (byTurns ? place * PLACE : run.x);
function hang() {
  const x = here();
  for (const { from, to, rope } of pieces()) rope.set(start + (from - x) * scale, start + (to - x) * scale, ground);
}
const under = (x: number) => pieces().find(({ from, to }) => x >= from && x <= to);
function load(stands: boolean) {
  const x = here();
  const on = under(x);
  for (const piece of pieces()) piece.rope.load(stands && piece === on ? [[(x - piece.from) / (piece.to - piece.from), size * 0.16]] : []);
}

function frame(dt: number) {
  let busy = false;
  if (byTurns) {
    const gone = now.place - place;
    if (gone) {
      place = still.matches || gone < 0.01 ? now.place : place + Math.min(gone, dt * 4.5);
      busy = true;
      if (place === now.place) {
        const on = under(here());
        if (on && !still.matches) on.rope.pluck((here() - on.from) / (on.to - on.from), 7);
        if (now.state === "over") end(scoreOf(now));
      }
    } else if (now.fell && drop < 1) {
      drop = still.matches ? 1 : Math.min(1, drop + dt / 0.5);
      busy = true;
    }
  } else if (phase === "runs" || run.state === "falls") {
    busy = true;
    for (rest += dt; rest >= STEP; rest -= STEP) {
      const was = run.state;
      if (step(run, STEP)) {
        const on = under(run.x)!;
        on.rope.pluck((run.x - on.from) / (on.to - on.from), 9);
      }
      if (was === "runs" && run.state !== "runs") end(run.score);
    }
    if (phase === "runs") score.textContent = n(Math.min(LENGTH, Math.floor(run.x)));
  }
  hang();
  load(byTurns ? place === now.place && !now.fell : run.y === 0 && run.state === "runs");
  return busy;
}

function draw(ctx: CanvasRenderingContext2D, colors: { wire: string; dark: string; ink: string }) {
  const { width, height } = ctx.canvas.getBoundingClientRect();
  for (const { rope } of pieces())
    for (const x of [rope.x0, rope.x1]) {
      if (x < -20 || x > width + 20) continue;
      ctx.fillStyle = colors.wire;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(x - 1.5, ground, 3, height - ground);
      ctx.globalAlpha = 1;
      ctx.fillRect(x - 5, ground - 3, 10, 6);
    }
  const x = here();
  const on = under(x);
  // Where the round ended, the place of the egg stays.
  if (phase === "done" && !under(x)) outline(ctx, size, start + (byTurns ? 0 : (run.score - run.x) * scale), ground, colors.ink);
  const u = on ? (x - on.from) / (on.to - on.from) : 0;
  if (byTurns) {
    // The places ahead, so that a person can count them.
    ctx.fillStyle = colors.ink;
    for (let i = 0; i < 28; i++) {
      const at = start + (i * PLACE - x) * scale;
      if (at > -9 && at < width + 9 && !HOLE_GAPS.some(([from]) => from === i * PLACE - PLACE / 2)) ctx.fillRect(at - 1, ground + 8, 2, 7);
    }
    const up = place === now.place ? 0 : Math.sin((Math.PI * (place - left)) / (now.place - left)) * (now.place - left > 1 ? 34 : 9) * scale;
    egg(ctx, size, start, now.fell && place === now.place ? ground + drop ** 2 * (height - ground + size) : (on && !up ? on.rope.at(u) : ground) - up);
  } else egg(ctx, size, start, run.y === 0 && on ? on.rope.at(u) : ground - run.y * scale, -1, { angle: run.y > 0 ? clamp(-run.v / 900, -0.22, 0.22) : run.state === "falls" ? 0.35 : on ? on.rope.lean(u) : 0 });
}

const scene = stage(game, both.flat().map(({ rope }) => rope), {
  frame,
  draw,
  part: (rope) => (pieces().some((piece) => piece.rope === rope) && rope.x1 > -10 && rope.x0 < innerWidth + 10 ? 1 : 0),
  layout(_, w, h) {
    scale = clamp(w / 430, 1.35, 3.1);
    size = w < 700 ? 34 : 54;
    start = w * (w < 700 ? 0.2 : 0.24);
    ground = h * 0.7;
    hang();
    load(true);
  },
});

/* ---- The table and the calls ---- */

const body = $<HTMLTableElement>("high").tBodies[0]!;
const [plain, gone] = [body.rows[0]!.cloneNode(true) as HTMLTableRowElement, body.querySelector(".me")!.cloneNode(true) as HTMLTableRowElement];
function table(fresh: boolean) {
  body.replaceChildren(
    ...lines(best).map(({ place, who, score, me, gap }) => {
      const row = (me ? gone : plain).cloneNode(true) as HTMLTableRowElement;
      row.className = [me && "me", gap && "gap"].filter(Boolean).join(" ");
      row.cells[0]!.textContent = `${place}`;
      row.cells[1]!.querySelector("span")!.textContent = who;
      row.cells[2]!.textContent = n(score);
      if (me && fresh && !still.matches) {
        row.querySelector(".egg")!.animate([{ transform: "translateY(-9em)" }, { transform: "none", offset: 0.55, easing: "ease-out" }, { transform: "translateY(-0.35em)", offset: 0.72, easing: "ease-in" }, { transform: "none" }], { duration: 760, easing: "cubic-bezier(.55,0,1,.45)" });
      }
      return row;
    }),
  );
}
const list = [...$("calls").children] as HTMLElement[];
function tell(score: number | null, reason: string | null = null, result?: string) {
  calls(round, code, score, reason, result).forEach((text, i) => write(list[i]!.querySelector("pre")!, text));
  list.forEach((one, i) => one.classList.toggle("sent", i < 2 || score !== null));
}
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const madeUp = () => Array.from({ length: 24 }, () => LETTERS[Math.floor(Math.random() * 64)]).join("");

/* ---- A round ---- */

const say = (text: string) => ($("said").textContent = text);
function buttons() {
  const on = phase === "runs";
  play.textContent = byTurns && on ? "Step" : on ? "Hop" : phase === "stopped" ? "Resume" : round ? "Play again" : "Play";
  hop.hidden = !byTurns || !on;
  hop.disabled = !now.rested;
  turns.hidden = still.matches || on;
  turns.setAttribute("aria-pressed", `${byTurns}`);
  game.classList.toggle("on", on && !byTurns);
}
const rules = () => (byTurns ? `You have ${TURNS} turns. A step moves one place, and a hop moves two. After a hop, you have to step.` : "Press the button or the space bar, or tap the game, to hop over a gap.");
function open() {
  run = begin();
  now = beginTurns();
  place = left = drop = rest = 0;
  round++;
  code = madeUp();
  began = performance.now();
  phase = "runs";
  score.textContent = "0";
  state.textContent = byTurns ? `${TURNS} turns left` : "Got a round code";
  how.textContent = rules();
  tell(null);
  say(`Round ${round} starts. ${rules()} ${byTurns ? ahead() : ""}`);
  buttons();
  // On a telephone the wire can be under the edge of the window.
  if (game.getBoundingClientRect().bottom > innerHeight) game.scrollIntoView({ block: "end", behavior: still.matches ? "instant" : "smooth" });
  scene.wake();
}
function end(points: number) {
  const seconds = (performance.now() - began) / 1000;
  const reason = refused(points, seconds);
  const counts = !reason && points > best;
  if (counts) best = points;
  phase = "done";
  score.textContent = n(points);
  const result = counts ? "counted" : "kept";
  state.textContent = reason ? `Refused: ${reason}` : counts ? `${nth(placeOf(best))} of ${OF}, counted` : `Your best is still ${n(best)}`;
  const next = [...OTHERS].reverse().find((other) => other > best);
  how.textContent = reason ? "That was too fast for this board, so the score doesn't count." : next ? `Score ${n(next - best)} more to move up.` : "You're in first place.";
  tell(points, reason, result);
  if (best) table(counts);
  say(`${n(points)} points. ${state.textContent}. ${how.textContent}`);
  buttons();
}
/** What the next three places are, for whoever does not see them. */
const ahead = () => `Ahead: ${[1, 2, 3].map((i) => (HOLE_GAPS.some(([from]) => from === (now.place + i) * PLACE - PLACE / 2) ? "a gap" : "safe")).join(", ")}.`;
function go(move: "step" | "hop") {
  if (phase !== "runs" || now.state === "over") return;
  left = place = now.place;
  now = turn(now, move);
  score.textContent = n(scoreOf(now));
  state.textContent = now.fell ? "You fell" : `${now.left} turns left`;
  buttons();
  if (move === "hop") play.focus({ preventScroll: true }); // The next one has to be a step.
  if (now.state === "runs") say(`${n(scoreOf(now))} points, ${state.textContent}. ${ahead()}`);
  scene.wake();
}
function push() {
  if (phase === "stopped") {
    began += performance.now() - stopped;
    phase = "runs";
    state.textContent = "";
    buttons();
    game.scrollIntoView({ block: "nearest", behavior: "instant" });
    return scene.wake();
  }
  if (phase !== "runs") {
    if (run.state === "falls") return; // Still on the way down, and the press was meant for a hop.
    return open();
  }
  if (byTurns) go("step");
  else press(run);
}

/* A press counts when it goes down, not when it comes up. A click without one is from a screen reader. */
let done = false;
play.addEventListener("pointerdown", (event) => {
  if (event.button) return;
  done = true;
  push();
});
play.addEventListener("keydown", (event) => {
  if (![" ", "Enter", "ArrowUp"].includes(event.key)) return;
  event.preventDefault();
  if (!event.repeat) push();
});
play.addEventListener("keyup", (event) => event.key === " " && event.preventDefault());
play.addEventListener("click", () => {
  if (!done) push();
  done = false;
});
game.addEventListener("pointerdown", (event) => {
  if (phase !== "runs" || byTurns || event.button) return;
  press(run);
});
// A click on the wire takes the focus off the button, and the space bar still has to hop.
addEventListener("keydown", (event) => {
  if (event.key !== " " || event.target !== document.body || phase !== "runs" || byTurns) return;
  event.preventDefault();
  if (!event.repeat) push();
});
hop.onclick = () => go("hop");
turns.onclick = () => {
  byTurns = !byTurns;
  phase = "waits";
  run = begin();
  now = beginTurns();
  place = left = drop = 0;
  state.textContent = "";
  how.textContent = rules();
  score.textContent = "0";
  buttons();
  scene.wake();
};
still.addEventListener("change", () => {
  if (still.matches && !byTurns) turns.click();
  buttons();
});
/** Out of the window, or in another tab, the round stands still and waits for a press. */
let stopped = 0;
function halt() {
  if (phase !== "runs" || byTurns) return;
  phase = "stopped";
  stopped = performance.now();
  state.textContent = "Paused";
  buttons();
}
new IntersectionObserver(([entry]) => entry!.intersectionRatio < 0.4 && halt(), { threshold: 0.4 }).observe(game);
document.addEventListener("visibilitychange", () => document.hidden && halt());

$("keys").hidden = false;
score.textContent = "0";
state.textContent = "";
how.textContent = rules();
buttons();
scene.wake();
