import { egg, outline } from "../../home/egg";
import { Rope, leap, out, stage, still } from "../../home/string";
import { type Choice, codeOf, endOf, labelOf, sidesOf, winsOf } from "../bracket";
import { write } from "../write";

/* One match on /tournaments: two wires that end at a pole, and the wire of the next round. Whoever goes through hops onto it. The rules and the words are in site/market/bracket.ts. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [duel, picks, games, time, through] = [$("duel"), $("picks"), $<HTMLFieldSetElement>("pick-games"), $("time"), $("through")];
const picked = (name: string) => picks.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)!.value;
const read = (): Choice => ({ here: picked("here") as Choice["here"], games: Number(picked("games")), seed: Number(picked("seed")) as Choice["seed"] });
let now = read(); // A browser may keep the choice of an earlier visit.

/* ---- The eggs ---- */

const NEXT = 2; // The third wire. The first two are those of `a` and `b`.
const HOP = 0.46; // Seconds.
const wires = [...duel.querySelectorAll("[data-wire]")];
const ropes = wires.map(() => new Rope());
const isHere = (who: "you" | "them") => now.here === "both" || now.here === who;
const goalOf = (who: "you" | "them") => (endOf(now).goes === who ? NEXT : sidesOf(now).indexOf(who));
type Bird = { who: "you" | "them"; on: number; x: number; y: number; fly: { to: number; x: number; y: number; t: number; wait: number } | null };
const birds: Bird[] = (["them", "you"] as const).map((who) => ({ who, on: goalOf(who), x: 0, y: 0, fly: null }));
let high = 44;

/** Where an egg stands on a wire. */
const spot = (on: number) => ropes[on]!.x0 + (high < 40 ? (on === NEXT ? 24 : 20) : on === NEXT ? 36 : 28);
const load = () => ropes.forEach((rope, i) => rope.load(birds.filter(({ who, on, fly }) => on === i && !fly && isHere(who)).map(() => [rope.u(spot(i)), 7])));

function stand(bird: Bird) {
  const rope = ropes[bird.on]!;
  bird.x = spot(bird.on);
  bird.y = rope.at(rope.u(bird.x));
}

const { wake } = stage(duel, ropes, {
  layout(place) {
    high = Number.parseFloat(getComputedStyle(duel).getPropertyValue("--tall"));
    wires.forEach((wire, i) => {
      const { x, y, w } = place(wire);
      ropes[i]!.set(x, x + w, y + 1);
    });
    load();
    for (const rope of ropes) rope.settle();
    for (const bird of birds) if (!bird.fly) stand(bird);
  },
  frame(dt) {
    let busy = false;
    for (const bird of birds) {
      const { fly } = bird;
      if (fly) {
        busy = true;
        if ((fly.wait -= dt) > 0) continue;
        fly.t = Math.min(1, fly.t + dt / HOP);
        const rope = ropes[fly.to]!;
        const x = spot(fly.to);
        [bird.x, bird.y] = leap(fly.t, fly.x, fly.y, x, rope.at(rope.u(x)), 26);
        if (fly.t < 1) continue;
        bird.on = fly.to;
        bird.fly = null;
        load();
        if (isHere(bird.who)) rope.pluck(rope.u(x), 7);
      }
      stand(bird);
    }
    return busy;
  },
  draw(ctx, colors) {
    for (const { who, on, x, y, fly } of birds) {
      if (!isHere(who)) outline(ctx, high, x, y, colors.ink);
      else egg(ctx, high, x, y, who === "you" ? -1 : 4, { angle: fly ? 0 : ropes[on]!.lean(ropes[on]!.u(x)) * 0.6 });
    }
  },
});

/** Sends each egg to where it belongs now. Whoever goes through waits until the other one is on the way back. */
function move() {
  const goals = birds.map(({ who }) => goalOf(who));
  birds.forEach((bird, i) => {
    const to = goals[i]!;
    if ((bird.fly?.to ?? bird.on) === to) return;
    const other = birds[1 - i]!;
    const leaves = goals[1 - i] !== NEXT && (other.fly?.to === NEXT || other.on === NEXT);
    bird.fly = { to, x: bird.x, y: bird.y, t: 0, wait: to === NEXT && leaves ? 0.22 : 0 };
  });
  load();
  wake();
}

/* ---- The words ---- */

const minutesOf = (text: string) => Number(text.slice(3));
let [shown, frame] = [minutesOf(endOf(now).time), 0];
/** The clock rolls from the old time to the new one. */
function roll(to: number) {
  cancelAnimationFrame(frame);
  const [from, start] = [shown, performance.now()];
  const step = (at: number) => {
    const t = still.matches ? 1 : Math.min(1, Math.max(0, at - start) / 320);
    shown = Math.round(from + (to - from) * out(t));
    time.textContent = `18:${`${shown}`.padStart(2, "0")}`;
    if (t < 1) frame = requestAnimationFrame(step);
  };
  step(start);
}
const sides = [...duel.querySelectorAll<HTMLElement>("[data-side]")];
function show() {
  const { time: at, goes, big, small } = endOf(now);
  roll(minutesOf(at));
  $("big").textContent = big;
  $("small").textContent = small;
  games.disabled = now.here !== "both";
  sidesOf(now).forEach((who, i) => {
    const side = sides[i]!;
    side.querySelector("b")!.textContent = labelOf(who);
    side.querySelector("small")!.hidden = isHere(who);
    const wins = side.querySelector<HTMLElement>(".wins")!;
    wins.hidden = now.here !== "both";
    wins.textContent = `${winsOf(now)[i]}`;
  });
  through.textContent = goes ? labelOf(goes) : "Free win for the next opponent";
  through.classList.toggle("free", !goes);
  write($("code").querySelector("pre")!, codeOf(now));
}
let later = 0;
picks.onchange = () => {
  now = read();
  show();
  move();
  // For a screen reader, once the visitor stops.
  clearTimeout(later);
  later = window.setTimeout(() => {
    const { time, big, small } = endOf(now);
    $("said").textContent = `${time}. ${big}. ${small}`;
  }, 500);
};

show();
picks.hidden = $("try").hidden = false;
duel.classList.add("on");
