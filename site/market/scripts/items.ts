import { egg } from "../../home/egg";
import { Rope, clamp, out, stage, still } from "../../home/string";
import { BEGIN, PACK, type Step, codeOf, saysOf } from "../loot";
import { write } from "../write";

/* The refund of /items: the egg stands at the gems that are left, and the refund takes it to zero and the crown away. The words and the code are in site/market/loot.ts. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [lane, input, button, crown, was, chosen, code] = [$("lane"), $<HTMLInputElement>("left"), $<HTMLButtonElement>("refund"), $("crown"), $("was"), $("chosen"), $("code")];
const RUN = 0.42; // Seconds that the egg takes to its new place.

const rope = new Rope();
let step: Step = "bought";
let [left, seen] = [BEGIN, BEGIN]; // What the player has, and where the egg is drawn.
let run: { from: number; to: number; t: number } | null = null;
let [wide, high] = [1, 72];
/** How far along the wire: the handle of the slider keeps half of its width from both ends. */
const along = (gems: number) => (high * 0.39 + (wide - high * 0.78) * (gems / PACK)) / wide;

const { wake } = stage(lane, [rope], {
  layout(at) {
    const { x, y, w } = at(lane.querySelector(".string")!);
    [wide, high] = [w, Number.parseFloat(getComputedStyle(lane).getPropertyValue("--tall"))];
    rope.set(x, x + w, y + 1);
    rope.load([[along(seen), 9]]);
  },
  frame(dt) {
    if (run) {
      run.t = still.matches ? 1 : Math.min(1, run.t + dt / RUN);
      seen = run.from + (run.to - run.from) * out(run.t);
      if (run.t === 1) run = null;
    }
    rope.load([[along(seen), 9]]);
    return !!run;
  },
  draw(ctx) {
    const u = along(seen);
    const [x, y] = [rope.px(u), rope.at(u)];
    egg(ctx, high, x, y, -1, { angle: rope.lean(u) * 0.6 });
    // After a refund the crown is where it was, and falls from there.
    if (step === "bought") crown.style.transform = `translate(${x.toFixed(1)}px, ${(y - high).toFixed(1)}px)`;
  },
});

let later = 0;
function show() {
  const { big, small } = saysOf(step, left);
  $("big").textContent = big;
  $("small").textContent = small;
  $("gems").textContent = `${left}`;
  input.setAttribute("aria-valuetext", `${left} gems`);
  button.textContent = step === "bought" ? "Refund the purchase" : "Start over";
  input.disabled = step === "refunded";
  chosen.classList.toggle("shut", input.disabled);
  const now = codeOf(step, left);
  code.querySelector("figcaption")!.textContent = now.what;
  write(code.querySelector("pre")!, now.code);
  was.hidden = step === "bought" || left === 0;
  was.style.setProperty("--at", `${left / PACK}`);
  was.querySelector("small")!.textContent = `${left} gems before`;
}
/** For a screen reader, once the visitor stops. */
function say() {
  clearTimeout(later);
  later = window.setTimeout(() => {
    const { big, small } = saysOf(step, left);
    $("said").textContent = `${big}. ${small}`;
  }, 500);
}
const go = (to: number) => void (run = { from: seen, to, t: 0 });

input.oninput = () => {
  run = null;
  left = seen = clamp(Number(input.value), 0, PACK);
  show();
  say();
  wake();
};

const drawing = crown.querySelector("svg")!;
let fall: Animation | undefined;
button.onclick = () => {
  fall?.cancel();
  if (step === "bought") {
    step = "refunded";
    if (still.matches) crown.hidden = true;
    else {
      rope.pluck(along(seen), 9, 0.08);
      fall = drawing.animate(
        [{ transform: "none", opacity: 1, easing: "ease-out" }, { transform: "translateY(-10px)", opacity: 1, offset: 0.3, easing: "ease-in" }, { transform: `translateY(${high * 1.5}px) rotate(14deg)`, opacity: 0 }],
        { duration: 380, fill: "forwards" },
      );
      fall.onfinish = () => void (crown.hidden = true);
    }
    go(0);
  } else {
    step = "bought";
    left = BEGIN;
    input.value = `${BEGIN}`;
    crown.hidden = false;
    go(BEGIN);
  }
  show();
  say();
  wake();
};

lane.classList.add("on");
input.hidden = $("drag").hidden = button.hidden = chosen.hidden = crown.hidden = false;
input.value = `${BEGIN}`; // A browser may keep the place of an earlier visit.
show();
wake();
