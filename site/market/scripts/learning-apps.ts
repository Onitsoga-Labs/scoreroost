import { still } from "../../home/string";
import { BEFORE, LESSONS, STATES, facts, filled, parts, written } from "../lesson";
import { rowOf, spot } from "../path";
import { write } from "../write";

/* The app of /learning-apps. Each press finishes one lesson: the egg hops to it, and one event moves the four facts. site/market/lesson.ts counts. */

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const [me, full, finish, last, said] = [$<SVGGElement>("me"), $("full"), $<HTMLButtonElement>("finish"), $("last"), $("said")];
const lessons = [...document.querySelectorAll<SVGGElement>(".lesson")];
const lines = [...document.querySelectorAll<HTMLElement>(".fact")];
const answers = [...$("answer").children];
const LEFT = STATES.length - 1;

let n = 0;
let round = 0; // An old movement stops when a newer one begins.

/** Counts the first number of a text up from the one that stood there. */
function count(host: HTMLElement, text: string, mine: number) {
  const [from, to] = [host.textContent!, text].map((one) => Number(/\d+/.exec(one)?.[0]));
  const same = host.textContent!.replace(/\d+/, "") === text.replace(/\d+/, "");
  if (still.matches || !same || !(to! > from!) || to! - from! < 2) return void (host.textContent = text);
  const start = performance.now();
  const tick = (at: number) => {
    if (mine !== round) return;
    const part = Math.min(1, (at - start) / 500);
    host.textContent = text.replace(/\d+/, `${Math.round(from! + (to! - from!) * part)}`);
    if (part < 1) requestAnimationFrame(tick);
  };
  tick(start);
}

function show(fresh: boolean) {
  const mine = round;
  const now = STATES[n]!;
  facts(now).forEach(([large, small], i) => {
    const [b, span] = [lines[i]!.querySelector("b")!, lines[i]!.querySelector("span")!];
    const changed = b.textContent !== large || span.textContent !== small;
    count(b, large, mine);
    count(span, small, mine);
    lines[i]!.classList.toggle("hit", fresh && changed);
  });
  if (fresh) setTimeout(() => mine === round && lines.forEach((one) => one.classList.remove("hit")), 700);
  full.setAttribute("width", (100 * filled(now)).toFixed(1));
}
function stand() {
  lessons.forEach((one, i) => one.setAttribute("class", `lesson${i < BEFORE + n ? " did" : ""}${i === BEFORE + n - 1 ? " here" : ""}`));
}
function put(i: number) {
  me.setAttribute("transform", `translate(${spot(i).join(" ")})`);
}

/** The egg hops from one lesson to the next, or falls around the bend to the next row, and the wire gives way under it. */
function travel(from: number, to: number, landed: () => void) {
  const mine = round;
  const [[x0, y0], [x1, y1]] = [spot(from), spot(to)];
  const [falls, start] = [y1 > y0, performance.now()];
  const time = falls ? 620 : 460;
  const row = Math.floor(to / 3);
  let there = false;
  const tick = (at: number) => {
    if (mine !== round) return;
    const t = (at - start) / time;
    if (t < 1) {
      const side = x0 > 300 ? 1 : -1;
      const x = falls ? x0 + side * 62 * Math.sin(Math.PI * t) : x0 + (x1 - x0) * t;
      const y = falls ? y0 - 60 * 4 * t * (1 - t) * (1 - t) + (y1 - y0) * t * t : y0 - 72 * 4 * t * (1 - t);
      me.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(12 * Math.sin(2 * Math.PI * t) * (falls ? side : Math.sign(x1 - x0))).toFixed(1)})`);
    } else {
      if (!there) landed();
      there = true;
      const s = (at - start - time) / 1000;
      const low = s < 0.9 ? 11 * Math.exp(-5 * s) * Math.sin(20 * s) : 0;
      $(`row${row}`).setAttribute("d", rowOf(row, low));
      const near = 1 - ((x1 - 300) / 230) ** 2;
      me.setAttribute("transform", `translate(${x1} ${(y1 + low * near).toFixed(1)})`);
      if (!low) return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function rest() {
  for (const row of [0, 1, 2]) $(`row${row}`).setAttribute("d", rowOf(row));
}

finish.onclick = () => {
  round++;
  rest();
  if (n === LEFT) {
    n = 0;
    put(BEFORE - 1);
    stand();
    show(false);
    finish.textContent = "Finish a lesson";
    last.textContent = said.textContent = "Back to the start of the day, with six lessons to go.";
    return;
  }
  const from = BEFORE + n - 1;
  n++;
  const land = () => {
    stand();
    show(true);
  };
  if (still.matches) {
    put(from + 1);
    land();
  } else {
    // What an earlier press left half done, and the shell that stays behind.
    n--;
    stand();
    show(false);
    n++;
    lessons[from]!.classList.remove("here");
    travel(from, from + 1, land);
  }
  write($("request"), written(n));
  parts(n).forEach(([says, part], i) => {
    answers[i]!.querySelector("dt")!.textContent = says;
    write(answers[i]!.querySelector("pre")!, part);
  });
  const says = parts(n).map(([says]) => says);
  // The line under the path names what is worth a word. All of it is for whoever does not see the picture.
  last.textContent = n === LEFT ? "That's every lesson for today." : says[[0, 0, 1, 2, 3, 3][n]!]!;
  said.textContent = `${LESSONS[from + 1]} is done. ${says.join(" ")}`;
  finish.textContent = n === LEFT ? "Start over" : "Finish a lesson";
};

put(BEFORE - 1);
stand();
show(false);
document.querySelector<HTMLElement>(".press")!.hidden = false;
