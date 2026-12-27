import { egg } from "../../home/egg";
import { Rope, clamp, ride, stage, still } from "../../home/string";
import { BADGES, LADDERS, START, arcsOf, standing } from "../ribbons";

const $ = <E extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as E;

/* ---- The badges hang on a wire, and swing ---- */

const hung = $<HTMLFieldSetElement>("hung");
const labels = [...hung.querySelectorAll("label")];
const top = new Rope();
/** `a` is the angle in radians, and `w` how fast it turns. */
const swings = labels.map((_, i) => ({ a: 0, w: still.matches ? 0 : (i % 2 ? 1 : -1) * (0.35 + 0.1 * (i % 3)), u: 0, long: 100 }));
const shelf = stage(hung, [top], {
  layout(_, w) {
    top.set(0, w, 14);
    labels.forEach((label, i) => {
      swings[i]!.long = label.offsetHeight;
      swings[i]!.u = top.u(label.offsetLeft + label.offsetWidth / 2);
    });
    top.load(swings.map(({ u }) => [u, 9] as const));
    top.settle();
  },
  frame(dt) {
    let busy = false;
    labels.forEach((label, i) => {
      const it = swings[i]!;
      if (still.matches) it.a = it.w = 0;
      else
        for (let s = 0; s < 4; s++) {
          it.w += (dt / 4) * (-(2600 / it.long) * Math.sin(it.a) - 1.1 * it.w);
          it.a += (dt / 4) * it.w;
        }
      label.style.transform = `translateY(${top.sag(it.u).toFixed(2)}px) rotate(${it.a.toFixed(4)}rad)`;
      busy ||= Math.abs(it.a) > 0.002 || Math.abs(it.w) > 0.01;
    });
    return busy;
  },
});
hung.classList.add("swings");
labels.forEach((label, i) =>
  label.addEventListener("pointermove", ({ pointerType, movementX }) => {
    if (pointerType !== "mouse" || still.matches) return;
    swings[i]!.w = clamp(swings[i]!.w - movementX * 0.035, -3, 3);
    shelf.wake();
  }),
);

/* ---- One egg for each time ---- */

const pegs = $("pegs");
const wire = new Rope();
type Bird = { y: number; v: number; here: boolean; blue: boolean; wait: number; alpha: number };
const birds: Bird[] = Array.from({ length: 12 }, () => ({ y: 0, v: 0, here: false, blue: false, wait: 0, alpha: 1 }));
let [levels, sent, wide] = [START.levels, START.count, 1];
let kind: (typeof BADGES)[number] = BADGES[0];
const spot = (i: number) => (i + 0.5) / LADDERS[levels]!.at(-1)!;
const load = () => wire.load(birds.flatMap(({ here, wait }, i) => (here && wait <= 0 ? [[spot(i), 1.6] as const] : [])));
const ground = stage(pegs, [wire], {
  layout(_, w, h) {
    wide = w;
    wire.set(0, w, h * 0.82);
    load();
    wire.settle();
    birds.forEach((bird, i) => (bird.y = wire.sag(spot(i))));
  },
  frame(dt) {
    let busy = false;
    birds.forEach((bird, i) => {
      if (!bird.here) return;
      if (still.matches) return void Object.assign(bird, { y: wire.sag(spot(i)), v: 0, wait: 0, alpha: 1 });
      if (bird.wait > 0) {
        bird.wait -= dt;
        if (bird.wait <= 0) (load(), wire.pluck(spot(i), 1));
        return void (busy = true);
      }
      busy = ride(bird, wire, spot(i), dt, (speed) => wire.pluck(spot(i), Math.min(9, speed * 0.02))) || busy;
    });
    return busy;
  },
  draw(ctx) {
    const high = clamp((wide / LADDERS[levels]!.at(-1)!) * 0.95, 26, 54);
    birds.forEach((bird, i) => {
      if (bird.here && bird.wait <= 0) egg(ctx, high, wire.px(spot(i)), wire.y0 + bird.y + 1, bird.blue ? -1 : i * 5 + 3);
    });
  },
});
pegs.classList.add("strung");

/* ---- What it comes to ---- */

const prize = $("prize").firstElementChild!;
const lit = [...prize.querySelectorAll(".lit-arc")];
const arcs = prize.querySelector(".arcs")!;
function ring(level: number) {
  const gap = levels < 2 ? 0 : levels * 0.024;
  arcs.setAttribute("pathLength", `${levels}`);
  arcs.setAttribute("stroke-dasharray", `${1 - gap} ${gap}`);
  arcs.setAttribute("stroke-dashoffset", `${-gap / 2}`);
  arcsOf(levels, level).forEach(({ pathLength, strokeDasharray, strokeDashoffset }, i) => {
    lit[i]!.setAttribute("pathLength", `${pathLength}`);
    lit[i]!.setAttribute("stroke-dashoffset", `${strokeDashoffset}`);
    lit[i]!.setAttribute("stroke-dasharray", strokeDasharray);
  });
}
function write() {
  const now = standing(levels, sent);
  $("count").textContent = `${now.count}`;
  $("of").textContent = `${now.of}`;
  $("many").textContent = kind.many;
  $("level").textContent = `${now.level}`;
  $("levels").textContent = `${levels}`;
  $("coins").textContent = `${now.coins}`;
  $("named").textContent = kind.title;
  $("act").textContent = now.done ? "Start again" : kind.press;
  prize.classList.toggle("won", now.level > 0);
  for (const svg of pegs.querySelectorAll<SVGElement>("svg[data-levels]")) {
    svg.toggleAttribute("hidden", svg.dataset.levels !== `${levels}`);
    svg.querySelectorAll(".post").forEach((post, i) => post.classList.toggle("reached", i < now.level));
  }
  for (const line of document.querySelectorAll<HTMLElement>("[data-reads]")) {
    line.hidden = line.dataset.reads !== `${levels}`;
    const codes = line.querySelectorAll("code");
    codes[0]!.textContent = kind.on;
    codes[codes.length - 1]!.textContent = kind.icon;
  }
  ring(now.level);
  return now;
}
/** Puts the eggs of the present count on the wire, without a fall. */
function seat() {
  const { count, level } = standing(levels, sent);
  const blue = level ? LADDERS[levels]![level - 1]! : 0;
  birds.forEach((bird, i) => Object.assign(bird, { here: i < count, blue: i < blue, wait: 0, v: 0 }));
  load();
  ground.wake();
}
const say = (text: string) => ($("said").textContent = text);

$("act").onclick = () => {
  const before = standing(levels, sent);
  if (before.done) {
    sent = 0;
    seat();
    wire.pluck(0.5, -8, 0.12);
    write();
    return void say(`${kind.title} is back at 0.`);
  }
  sent++;
  const now = write();
  const i = now.count - 1;
  Object.assign(birds[i]!, { here: true, blue: false, wait: 0, y: -wire.y0 - 10, v: 120 });
  const reached = now.level > before.level;
  if (reached) {
    const from = LADDERS[levels]![now.level - 2] ?? 0;
    for (let one = from; one <= i; one++) {
      birds[one]!.blue = true;
      if (one < i) birds[one]!.v = -330 - 24 * (one - from);
    }
    if (!still.matches) {
      prize.animate([{ transform: "none" }, { transform: "scale(1.09) rotate(-5deg)", offset: 0.22 }, { transform: "scale(0.98) rotate(3deg)", offset: 0.5 }, { transform: "scale(1.01) rotate(-1deg)", offset: 0.75 }, { transform: "none" }], { duration: 900, easing: "ease-out" });
      $("coins").animate([{ transform: "translateY(-0.5em)", opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 340, easing: "cubic-bezier(.2,.9,.3,1)" });
    }
  }
  load();
  ground.wake();
  say(`${now.count} of ${now.of} ${kind.many}. ${reached ? `You reached level ${now.level} of ${levels} and have ${now.coins} coins.${now.done ? " That was the last level." : ""}` : `The next level needs ${now.of}.`}`);
};

hung.addEventListener("change", ({ target }) => {
  const at = Number((target as HTMLInputElement).value);
  kind = BADGES[at]!;
  prize.querySelector(".art")!.innerHTML = labels[at]!.querySelector(".art")!.innerHTML;
  if (!still.matches) {
    prize.animate([{ transform: "translateY(-1.5rem) rotate(-8deg)", opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,1.3,.4,1)" });
    swings[at]!.w += 1.6;
    top.pluck(swings[at]!.u, 7);
    shelf.wake();
  }
  write();
  say(`${kind.title}. Press "${kind.press}" to add one.`);
});
document.querySelectorAll<HTMLInputElement>('input[name="levels"]').forEach((input) => {
  input.checked = Number(input.value) === levels; // A browser that comes back to the page may have kept another.
  input.onchange = () => {
    [levels, sent] = [Number(input.value), 0];
    seat();
    write();
    say(`${levels === 1 ? "One level" : `${levels} levels`}, starting from 0.`);
  };
});
hung.querySelector("input")!.checked = true;
hung.disabled = false;
$("press").hidden = false;
seat();
write();
