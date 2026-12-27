import { clamp, still } from "../../home/string";
import { CHANGES, type Change } from "../talk";

/* The developer changes their mind, and the sentences of the check change with it. Then the first round lands on the new board. */

const get = <E extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as E;
const [play, replies, yes, yesSaid, round, over, told, up, rope, egg] = [get("play"), get("replies"), get<HTMLButtonElement>("yes"), get("yes-said"), get<HTMLButtonElement>("round"), get<HTMLButtonElement>("over"), get("told"), get<SVGElement>("line-up"), get<SVGPathElement>("rope"), get<SVGElement>("egg")];
const which = document.querySelector<HTMLElement>(".which")!;
const [later, final] = [play.querySelector<HTMLElement>("[data-later]")!, play.querySelector<HTMLElement>("[data-last]")!];
const buttons = [...replies.querySelectorAll<HTMLButtonElement>("[data-change]")];
const mixes = [...play.querySelectorAll<HTMLElement>("[data-thing]")];
const asked = new Set<Change>();

const enter = (element: Element) => {
  if (!still.matches) element.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 380, easing: "cubic-bezier(.16,1,.3,1)" });
};

/** What comes next is often below the window. */
const show = (element: Element) => element.scrollIntoView({ block: "center", behavior: still.matches ? "auto" : "smooth" });

/** Shows the mix that was asked for, and lights the sentences that were not there before. */
function mix() {
  for (const group of new Set(mixes.map((one) => one.parentElement!))) {
    const all = [...group.querySelectorAll<HTMLElement>("[data-thing]")];
    const before = all.find((one) => !one.hidden)!;
    const now = all.find((one) => {
      const has = one.dataset.asked!.split(" ").filter(Boolean);
      const known = new Set(all.flatMap((other) => other.dataset.asked!.split(" ")));
      return has.length === [...asked].filter((id) => known.has(id)).length && has.every((id) => asked.has(id as Change));
    })!;
    if (now === before) continue;
    before.hidden = true;
    now.hidden = false;
    const old = [...before.querySelectorAll(".said")].map((one) => one.textContent);
    for (const one of now.querySelectorAll<HTMLElement>(".said")) {
      one.classList.remove("new");
      if (old.includes(one.textContent)) continue;
      void one.offsetWidth; // So that the light starts again.
      one.classList.add("new");
    }
  }
}

/* ---- The wire of the board. It is at `rest` when nothing is on it, and lower in the middle with an egg. ---- */

const REST = 70;
let [dip, speed, load, high, fall, id, last] = [0, 0, 0, -160, 0, 0, 0];
let flying = false;
function draw() {
  rope.setAttribute("d", `M0 ${REST}Q50 ${(REST + 2 * dip).toFixed(2)} 100 ${REST}`);
  egg.setAttribute("y", `${(REST + (flying ? high : dip)).toFixed(2)}%`);
}
function frame(now: number) {
  const dt = clamp((now - last) / 1000, 0, 0.033);
  last = now;
  for (let i = 0; i < 4; i++) {
    const h = dt / 4;
    if (flying) {
      fall += 900 * h;
      high += fall * h;
      if (high >= dip) {
        flying = false;
        load = 6;
        speed += fall * 0.42;
      }
    }
    speed += h * (230 * (load - dip) - 5.5 * speed);
    dip += h * speed;
  }
  draw();
  id = flying || Math.abs(speed) > 0.3 || Math.abs(load - dip) > 0.05 ? requestAnimationFrame(frame) : 0;
}
function move() {
  if (still.matches) {
    [flying, dip, speed] = [false, load = egg.classList.contains("off") ? 0 : 6, 0];
    return draw();
  }
  if (id) return;
  last = performance.now();
  id = requestAnimationFrame(frame);
}

function start() {
  asked.clear();
  for (const button of buttons) button.setAttribute("aria-pressed", "false");
  mix();
  later.hidden = final.hidden = over.hidden = which.hidden = yesSaid.hidden = true;
  replies.hidden = round.hidden = false;
  up.classList.add("empty");
  egg.classList.add("off");
  [dip, speed, load, flying] = [0, 0, 0, false];
  draw();
}

for (const button of buttons)
  button.onclick = () => {
    const change = CHANGES.find(({ id }) => id === button.dataset.change)!;
    const on = !asked.delete(change.id);
    if (on) asked.add(change.id);
    button.setAttribute("aria-pressed", `${on}`);
    mix();
    told.textContent = on ? change.did : change.undone;
  };
yes.onclick = () => {
  replies.hidden = true;
  yesSaid.hidden = later.hidden = false;
  enter(yesSaid);
  enter(later);
  // The board is there, and nobody is on it.
  up.classList.remove("empty");
  speed = 160;
  move();
  told.textContent = "Both are saved. Your new board has no scores yet.";
  round.focus({ preventScroll: true });
  show(later);
};
round.onclick = () => {
  round.hidden = true;
  final.hidden = over.hidden = which.hidden = false;
  enter(final);
  egg.classList.remove("off");
  // It falls when the page has come to the wire.
  [flying, high, fall] = [true, -260, 0];
  draw();
  setTimeout(move, still.matches ? 0 : 420);
  told.textContent = "Your round counted. You're first out of one.";
  over.focus({ preventScroll: true });
  show(final);
};
over.onclick = () => {
  start();
  told.textContent = "The example is back at the start.";
  buttons[0]!.focus();
};
get("mind").hidden = false;
start();
