import { egg, outline } from "../../home/egg";
import { Rope, clamp, leap, ride, stage } from "../../home/string";
import { ARRIVE, BEGIN, type Happening, ORDER, QUESTIONS, SEATS, YOU, saysOf, seenBy, stateOf, step } from "../sofa";

/* The evening on /party-games. Friends drop onto the upper wire. The visitor's pick hops down at once, and the picks of the others only when all five are in. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = document.querySelector<HTMLElement>(".open")!;
const [room, answers] = [$("room"), $("answers")];
const [button, picks] = [$<HTMLButtonElement>("do"), $<HTMLFieldSetElement>("picks")];
const options = [...picks.querySelectorAll("button")];
const people = [...host.querySelectorAll("#people li")];

let party = BEGIN;
const [upper, lower] = [new Rope(), new Rope()];
let [high, drop] = [44, 80];

/** `y` is the height against the resting line of the wire. */
type Bird = { on: Rope; x: number; y: number; v: number; fly?: { t: number; x0: number; y0: number } };
const birds = new Map<number, Bird>();

/** Where a player stands: on their seat, or over a pick that this phone knows. The visitor is in the middle of those who picked the same. */
function spot(i: number): { on: Rope; x: number } {
  const seen = seenBy(party);
  const pick = seen[i]!;
  if (pick === null) return { on: upper, x: upper.px((i + 0.5) / SEATS.length) };
  const others = seen.flatMap((one, seat) => (one === pick && seat !== YOU ? [seat] : []));
  const at = others.indexOf(i);
  const side = i === YOU ? 0 : seen[YOU] === pick ? (at % 2 ? 1 : -1) * (1 + (at >> 1)) : at - (others.length - 1) / 2;
  return { on: lower, x: lower.px((pick + 0.5) / options.length) + side * high * 0.8 };
}
function where({ on, x, y, fly }: Bird): [number, number] {
  return fly ? leap(fly.t, fly.x0, fly.y0, x, on.at(on.u(x)), 24) : [x, on.y0 + y];
}
function load() {
  for (const rope of [upper, lower]) {
    const weight = 7 * clamp((rope.x1 - rope.x0) / 700, 0.4);
    rope.load([...birds.values()].filter(({ on, fly }) => on === rope && !fly).map(({ x }) => [rope.u(x), weight]));
  }
}
/** Sends everybody to where they belong now. */
function move() {
  party.seats.forEach(({ here }, i) => {
    if (!here) return void birds.delete(i);
    const to = spot(i);
    const bird = birds.get(i);
    if (!bird) birds.set(i, { ...to, y: -drop, v: 0 });
    else if (bird.on !== to.on) {
      const [x0, y0] = where(bird);
      Object.assign(bird, to, { fly: { t: 0, x0, y0 } });
    }
  });
  load();
}

const { wake } = stage(host, [upper, lower], {
  layout(place) {
    const [a, b] = [place(room), place(answers)];
    high = Math.min(44, a.w / 8);
    drop = a.h - high;
    upper.set(a.x, a.x + a.w, a.y + a.h);
    lower.set(b.x, b.x + b.w, b.y + b.h);
    for (const [i, bird] of birds) Object.assign(bird, spot(i));
    load();
    for (const rope of [upper, lower]) rope.settle();
    for (const bird of birds.values()) if (!bird.fly) Object.assign(bird, { y: bird.on.sag(bird.on.u(bird.x)), v: 0 });
  },
  frame(dt) {
    let busy = false;
    for (const bird of birds.values()) {
      const { on, x, fly } = bird;
      const u = on.u(x);
      if (!fly) busy = ride(bird, on, u, dt, (speed) => on.pluck(u, speed / 110)) || busy;
      else if ((busy = true) && (fly.t += dt / 0.6) >= 1) {
        Object.assign(bird, { fly: undefined, y: on.sag(u), v: 0 });
        on.pluck(u, 6, 0.05);
        load();
      }
    }
    return busy;
  },
  draw(ctx, colors) {
    ctx.fillStyle = colors.shine;
    for (const { x0, x1, y0 } of [upper, lower])
      for (const x of [x0, x1]) {
        ctx.beginPath();
        ctx.arc(x, y0, 3.5, 0, 7);
        ctx.fill();
      }
    ctx.setLineDash([4, 4]);
    party.seats.forEach(({ here }, i) => {
      const x = upper.px((i + 0.5) / SEATS.length);
      if (!here) outline(ctx, high, x, upper.at(upper.u(x)), colors.ink);
    });
    ctx.setLineDash([]);
    // The visitor last, so that the blue egg is in front.
    for (const i of [...birds.keys()].sort((a, b) => b - a)) {
      const bird = birds.get(i)!;
      const angle = bird.fly ? Math.sin(bird.fly.t * Math.PI) * 0.3 * Math.sign(bird.x - bird.fly.x0) : bird.on.lean(bird.on.u(bird.x));
      egg(ctx, high, ...where(bird), i === YOU ? -1 : i * 3, { angle });
    }
  },
});

let coming: Happening[] = []; // What the friends do next, one after the other.
let timer = 0;
let told = "";
function write() {
  const { big, small, ask, button: does } = saysOf(party);
  $("big").textContent = big;
  $("small").textContent = small;
  $("ask").textContent = ask;
  if (told !== big) $("said").textContent = `${ask}. ${big}. ${small}`;
  told = big;
  people.forEach((one, i) => (one.querySelector("span")!.textContent = stateOf(party, party.seats[i]!)));
  if (does) button.textContent = does;
  button.hidden = !does;
  button.setAttribute("aria-disabled", String(party.phase === "open" && coming.length > 0));
  picks.hidden = party.phase === "open";
  const mine = party.seats[YOU]!.pick;
  options.forEach((option, i) => {
    option.textContent = QUESTIONS[party.round - 1]!.picks[i]!;
    option.setAttribute("aria-pressed", String(mine === i));
    option.setAttribute("aria-disabled", String(mine !== null));
  });
}
function happen(happening: Happening) {
  party = step(party, happening);
  move();
  write();
  wake();
}
/** The next friend. The last one to pick waits for the visitor. */
function soon() {
  clearTimeout(timer);
  if (!coming.length || (party.phase === "running" && coming.length === 1 && party.seats[YOU]!.pick === null)) return;
  timer = setTimeout(() => {
    const next = coming.shift()!;
    happen(next);
    soon();
  }, 650);
}
/** The visitor went on to a question. */
function ask() {
  const { friends } = QUESTIONS[party.round - 1]!;
  coming = ORDER.map((seat) => ({ seat, pick: friends[seat - 1]! }));
  options[0]!.focus({ preventScroll: true });
  soon();
}

button.onclick = () => {
  if (coming.length) return;
  if (party.phase === "shown" && party.round === QUESTIONS.length) {
    party = BEGIN;
    move();
    write();
    wake();
  } else if (party.phase === "shown") {
    happen({ next: true });
    ask();
  } else if (party.seats.every(({ here }) => here)) {
    happen({ ready: YOU });
    ask();
  } else {
    coming = [...ARRIVE];
    write();
    soon();
  }
};
picks.onclick = ({ target }) => {
  const pick = options.indexOf((target as Element).closest("button")!);
  if (pick < 0 || party.seats[YOU]!.pick !== null) return;
  happen({ seat: YOU, pick });
  soon();
};

move();
write();
$("said").textContent = ""; // Nobody has done anything yet.
host.classList.add("on");
wake();
