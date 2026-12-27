import { egg } from "../../home/egg";
import { Rope, clamp, leap, ride, stage, still } from "../../home/string";
import { BEGIN, TIERS, counts, group, saysOf } from "../league-night";

/* The end of a week on /leagues. Everybody stands on the middle wire by their wins. When the week ends, the first ones hop up to the next tier and the last ones drop to the one below. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = document.querySelector<HTMLElement>(".open")!;
const [upper, middle, lower] = ["up", "mid", "down"].map((name) => host.querySelector(`[data-lane="${name}"]`)!) as [Element, Element, Element];
const [wins, size, end] = [$<HTMLInputElement>("wins"), $<HTMLInputElement>("size"), $<HTMLButtonElement>("end")];

const [up, mid, down] = [new Rope(), new Rope(), new Rope()];
let night = { ...BEGIN };
let ended = false;
let all = group(night);
let high = 28; // The height of an egg of the others.
let lanes = { up: { x: 0, w: 1 }, mid: { x: 0, w: 1 }, down: { x: 0, w: 1 } };

/** One player as an egg: `x` in pixels, and `y` against the resting line of the wire that they stand on. */
type Bird = { who: number; move: number; to: number; x: number; y: number; v: number; on: Rope; fly?: { t: number; x0: number; y0: number; x1: number; rope: Rope; over: number; long: number } };
let birds: Bird[] = [];

const spot = (i: number) => lanes.mid.x + (lanes.mid.w * (i + 0.5)) / all.length;
const there = (rope: Rope) => (rope === up ? night.tier < TIERS.length : rope === down ? night.tier > 1 : true);
/** Where those who move come down: next to each other, about below or above where they stood. */
function landing(move: number, i: number, of: number) {
  const lane = move > 0 ? lanes.up : lanes.down;
  return lane.x + lane.w * (of < 2 ? 0.5 : 0.12 + (0.76 * i) / (of - 1));
}
const heavy = (bird: Bird) => (bird.who < 0 ? 7 : 20 / all.length) * clamp(lanes.mid.w / 1000, 0.35);
const load = () => {
  for (const rope of [up, mid, down]) rope.load(birds.filter((bird) => bird.on === rope && !bird.fly).map((bird) => [rope.u(bird.x), heavy(bird)]));
};

/** The birds follow the list. Somebody who is new drops in. */
function flock(drop: boolean) {
  const old = new Map(birds.map((bird) => [bird.who, bird]));
  birds = all.map(({ who, move }, i) => {
    const known = drop ? undefined : old.get(who);
    if (known) return Object.assign(known, { move, to: spot(i) });
    return { who, move, to: spot(i), x: spot(i), y: still.matches ? 0 : -34 - ((i * 37) % 45), v: 0, on: mid };
  });
  // The visitor stands in front.
  birds.sort((a, b) => b.who - a.who);
  load();
}

function frame(dt: number) {
  let busy = false;
  for (const bird of birds) {
    const { fly } = bird;
    if (fly) {
      busy = true;
      const before = fly.t;
      fly.t += dt / fly.long;
      if (before < 0 && fly.t >= 0) mid.pluck(mid.u(bird.x), bird.who < 0 ? -7 : -4);
      if (fly.t < 1) continue;
      Object.assign(bird, { on: fly.rope, x: fly.x1, to: fly.x1, y: fly.rope.sag(fly.rope.u(fly.x1)), v: 0, fly: undefined });
      bird.on.pluck(bird.on.u(bird.x), bird.who < 0 ? 9 : 5, 0.05);
      load();
      continue;
    }
    if (Math.abs(bird.to - bird.x) > 0.4) {
      bird.x += (bird.to - bird.x) * (1 - Math.exp(-dt * 13));
      if (bird.who < 0 || dt > 1) load();
      busy = true;
    } else bird.x = bird.to;
    const u = bird.on.u(bird.x);
    busy = ride(bird, bird.on, u, dt, (speed) => bird.on.pluck(u, speed / (bird.who < 0 ? 90 : 260))) || busy;
  }
  return busy;
}

const { wake } = stage(host, [up, mid, down], {
  part: (rope) => (there(rope) ? 1 : -1),
  layout(place, w) {
    const [a, b, c] = [place(upper), place(middle), place(lower)];
    lanes = { up: a, mid: b, down: c };
    // The wire above begins at a peg and leaves the window at the right. The one below comes in from the left.
    up.set(a.x, w + 10, a.y + a.h);
    mid.set(-10, w + 10, b.y + b.h);
    down.set(-10, c.x + c.w, c.y + c.h);
    high = clamp((b.w / 30) * 1.12, 13, 40);
    if (!birds.length) {
      flock(true);
      for (const bird of birds) bird.y = 0;
    }
    const seated = [0, 0];
    const order = [...birds].sort((p, q) => all.findIndex(({ who }) => who === p.who) - all.findIndex(({ who }) => who === q.who));
    const [ups, downs] = [order.filter(({ move }) => move > 0), order.filter(({ move }) => move < 0)];
    order.forEach((bird, i) => {
      if (ended && bird.move) {
        bird.fly = undefined;
        bird.on = bird.move > 0 ? up : down;
        bird.x = bird.to = bird.move > 0 ? landing(1, seated[0]!++, ups.length) : landing(-1, seated[1]!++, downs.length);
      } else bird.x = bird.to = spot(i);
    });
    load();
  },
  frame,
  draw(ctx, colors) {
    const dot = (x: number, y: number) => {
      ctx.fillStyle = colors.shine;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, 7);
      ctx.fill();
    };
    if (there(up)) dot(up.x0, up.y0);
    if (there(down)) dot(down.x1, down.y0);
    if (!ended) {
      // A line under the ones who would move.
      const { up: ups, down: downs } = counts(all);
      const step = lanes.mid.w / all.length;
      const line = (from: number, to: number) => {
        ctx.fillStyle = colors.shine;
        ctx.fillRect(from, mid.y0 + 20, to - from, 2);
      };
      if (ups) line(lanes.mid.x + lanes.mid.w - ups * step + 3, lanes.mid.x + lanes.mid.w);
      if (downs) line(lanes.mid.x, lanes.mid.x + downs * step - 3);
    }
    for (const bird of birds) {
      const { fly } = bird;
      const tall = bird.who < 0 ? Math.max(high * 1.5, 27) : high;
      const u = bird.on.u(bird.x);
      let [x, y, angle] = [bird.x, bird.on.y0 + bird.y, bird.on.lean(u)];
      if (fly && fly.t >= 0) {
        const y1 = fly.rope.at(fly.rope.u(fly.x1));
        [x, y] = leap(fly.t, fly.x0, fly.y0, fly.x1, y1, fly.over);
        angle = Math.sin(fly.t * Math.PI) * 0.35 * (bird.move > 0 ? -1 : 1);
      }
      egg(ctx, tall, x, y, bird.who < 0 ? -1 : (bird.who * 5) % 12, { angle });
    }
  },
});

const swap = (id: string, words: string) => {
  const element = $(id);
  if (element.textContent === words) return;
  element.textContent = words;
  if (!still.matches) element.animate([{ transform: "translateY(0.25em)", opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "cubic-bezier(.16,1,.3,1)" });
};
const go = (n: number, way: string) => (n ? `${n} ${n === 1 ? "goes" : "go"} ${way}` : `Nobody goes ${way}`);
let later = 0;
function write(delay = 500) {
  const { up: ups, down: downs } = counts(all);
  const { big, small } = saysOf(night, ended);
  swap("big", big);
  $("small").textContent = small;
  $("goes-up").textContent = ended ? "" : go(ups, "up");
  $("goes-down").textContent = ended ? "" : go(downs, "down");
  swap("tier-up", TIERS[night.tier] ?? "");
  swap("tier-mid", TIERS[night.tier - 1]!);
  swap("tier-down", TIERS[night.tier - 2] ?? "");
  document.querySelector('output[for="wins"]')!.textContent = wins.value;
  document.querySelector('output[for="size"]')!.textContent = size.value;
  end.textContent = ended ? "Play another week" : "End the week";
  wins.disabled = size.disabled = ended;
  clearTimeout(later);
  later = window.setTimeout(() => ($("said").textContent = `${big}. ${small}${ended ? "" : ` ${go(ups, "up")}, ${go(downs, "down").toLowerCase()}.`}`), delay);
}

wins.oninput = size.oninput = () => {
  night = { ...night, score: Number(wins.value), size: Number(size.value) };
  all = group(night);
  flock(false);
  write();
  wake();
};
end.onclick = () => {
  if (ended) {
    const mine = all.find(({ who }) => who < 0)!;
    night = { ...night, tier: night.tier + mine.move };
    all = group(night);
    ended = false;
    flock(true);
  } else {
    ended = true;
    const order = all.map(({ who }) => birds.find((bird) => bird.who === who)!);
    for (const way of [1, -1]) {
      const moving = order.filter(({ move }) => move === way);
      moving.forEach((bird, i) => {
        // The first and the last leave before the others.
        const turn = way > 0 ? moving.length - 1 - i : i;
        const x1 = landing(way, i, moving.length);
        bird.fly = { t: way > 0 ? -turn * 0.18 : -0.9 - turn * 0.16, x0: bird.x, y0: mid.at(mid.u(bird.x)), x1, rope: way > 0 ? up : down, over: way > 0 ? 44 + ((i * 17) % 30) : 26, long: way > 0 ? 0.68 : 0.56 };
      });
    }
    load();
  }
  write(ended && !still.matches ? 1600 : 200);
  wake();
};

for (const input of [wins, size]) Object.assign(input, { value: input.defaultValue, disabled: false }); // A browser that comes back to the page may have kept others.
host.querySelector<HTMLElement>(".set")!.hidden = false;
host.classList.add("on");
