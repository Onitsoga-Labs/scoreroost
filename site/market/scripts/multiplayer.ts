import { egg } from "../../home/egg";
import { Rope, clamp, ride, stage } from "../../home/string";
import { BEGIN, PICKS, ROBIN, type Who, saysOf, screensOf } from "../duel";

/* One round on /multiplayer. Both screens are wires, and an egg on one is a pick that this screen knows. Robin's pick lands on the visitor's wire with the visitor's own. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = document.querySelector<HTMLElement>(".open")!;
const SIDES: Who[] = ["you", "robin"];
const [picks, again] = [$<HTMLFieldSetElement>("picks"), $<HTMLButtonElement>("again")];

let round = { ...BEGIN };
let played = 0;
type Bird = { who: Who; x: number; y: number; v: number; alpha: number };
const screens = SIDES.map((of) => ({ of, lane: host.querySelector(`[data-lane="${of}"]`)!, rope: new Rope(), x: 0, w: 1, h: 0, birds: [] as Bird[] }));
type Screen = (typeof screens)[number];
let high = 38; // The height of an egg.

/** Where a pick stands. Two of the same number stand beside each other. */
const spot = ({ x, w }: Screen, who: Who) => x + (w * (round[who]! - 0.5)) / PICKS.length + (round.you === round.robin ? (who === "you" ? 0.3 : -0.3) * high : 0);
const load = ({ rope, birds, w }: Screen) => rope.load(birds.filter(({ alpha }) => alpha === 1).map(({ x }) => [rope.u(x), 7 * clamp(w / 600, 0.5)]));

/** Drops the picks that a screen has learned. */
function learn() {
  for (const screen of screens) {
    const seen = screensOf(round)[screen.of];
    // Robin first, so that the visitor's egg is in front.
    for (const who of ["robin", "you"] as const) {
      if (seen[who] === null) continue;
      const known = screen.birds.find((bird) => bird.who === who && bird.alpha === 1);
      if (known) known.x = spot(screen, who);
      else screen.birds.push({ who, x: spot(screen, who), y: -Math.min(70, screen.h - high), v: 0, alpha: 1 }); // On a phone it begins below the words over the wire.
    }
    load(screen);
  }
}

const { wake } = stage(host, screens.map(({ rope }) => rope), {
  layout(place) {
    for (const screen of screens) {
      const { x, y, w, h } = place(screen.lane);
      Object.assign(screen, { x, w, h });
      screen.rope.set(x, x + w, y + h);
      for (const bird of screen.birds) if (bird.alpha === 1) bird.x = spot(screen, bird.who);
      load(screen);
      screen.rope.settle();
    }
  },
  frame(dt) {
    let busy = false;
    for (const screen of screens) {
      const { rope } = screen;
      for (const bird of screen.birds) {
        if (bird.alpha < 1) bird.alpha -= dt / 0.16;
        const u = rope.u(bird.x);
        busy = ride(bird, rope, u, dt, (speed) => rope.pluck(u, speed / 90)) || bird.alpha < 1 || busy;
      }
      screen.birds = screen.birds.filter(({ alpha }) => alpha > 0);
    }
    return busy;
  },
  draw(ctx, colors) {
    for (const { rope, birds } of screens) {
      ctx.fillStyle = colors.shine;
      for (const x of [rope.x0, rope.x1]) {
        ctx.beginPath();
        ctx.arc(x, rope.y0, 3.5, 0, 7);
        ctx.fill();
      }
      for (const { who, x, y, alpha } of birds) egg(ctx, high, x, rope.y0 + y, who === "you" ? -1 : 4, { angle: rope.lean(rope.u(x)), alpha });
    }
  },
});

function write() {
  const { big, small, lines } = saysOf(round);
  $("big").textContent = big;
  $("small").textContent = small;
  $("said").textContent = `${big}. ${small}`;
  for (const of of SIDES)
    for (const who of SIDES) {
      const line = $(`${of}-${who}`);
      line.className = screensOf(round)[of][who] === null ? "none" : "";
      line.querySelector("span")!.textContent = lines[of][who];
    }
}

picks.onclick = ({ target }) => {
  const pick = (target as Element).closest("button");
  if (!pick || round.you !== null) return;
  round.you = Number(pick.value);
  again.hidden = false;
  again.focus();
  picks.hidden = true;
  learn();
  write();
  wake();
};
again.onclick = () => {
  round = { you: null, robin: ROBIN[++played % ROBIN.length]! };
  picks.hidden = false;
  picks.querySelector("button")!.focus();
  again.hidden = true;
  for (const { birds } of screens) for (const bird of birds) bird.alpha = 0.99; // It fades.
  learn();
  write();
  wake();
};

learn();
for (const { birds } of screens) for (const bird of birds) bird.y = 0; // The first look is still.
picks.hidden = false;
host.classList.add("on");
