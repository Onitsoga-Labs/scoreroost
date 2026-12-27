import { egg, outline } from "../../home/egg";
import { Rope, clamp, leap, ride, stage, still } from "../../home/string";
import { BEGIN, HIGH, IN, PEOPLE, type Result, SPOTS, YOU, press, saysOf, stateOf } from "../came-by-link";

/* Who counts on /invites. The visitor sends the action for one of four players. Whoever counts hops up to the visitor's wire, and the others stay where they are. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = $("came");
const lane = host.querySelector(".up")!;
const rows = PEOPLE.map(({ id }) => host.querySelector<HTMLElement>(`[data-who="${id}"]`)!);
const buttons = rows.map((row) => row.querySelector("button")!);

// Side by side the four stand on one wire, `lows[0]`. In rows each one has a piece.
const up = new Rope();
const lows = PEOPLE.map(() => new Rope());
let inRow = false;
let last: Result | undefined;
let done = [...BEGIN];

/** `y` is the height against the resting line of the wire. `who` is -1 for the visitor. */
type Bird = { who: number; on: Rope; x: number; y: number; v: number; fly?: { t: number; x0: number; y0: number } };
const birds: Bird[] = [...PEOPLE.map((_, who) => who), -1].map((who) => ({ who, on: up, x: 0, y: 0, v: 0 }));
const high = ({ who }: Bird) => (who < 0 ? HIGH.you : HIGH.them);

const lowOf = (who: number) => (inRow ? lows[0]! : lows[who]!);
const slotOf = (who: number) => (who < 0 ? -1 : done.indexOf(PEOPLE[who]!.id));
const upX = (slot: number) => up.x0 + ((up.x1 - up.x0) * (slot < 0 ? YOU : SPOTS[slot]!)) / 100;
let left: number[] = PEOPLE.map(() => 0); // Where each one's piece starts.
const lowX = (who: number) => left[who]! + IN;

const load = () => {
  for (const rope of [up, ...lows]) {
    const part = clamp((rope.x1 - rope.x0) / 1000, 0.12);
    rope.load(birds.filter((bird) => bird.on === rope && !bird.fly).map((bird) => [rope.u(bird.x), (bird.who < 0 ? 9 : 6) * part]));
  }
};
/** Puts everybody where they belong, at once. */
function seat() {
  for (const bird of birds) {
    const slot = slotOf(bird.who);
    bird.fly = undefined;
    bird.on = bird.who < 0 || slot >= 0 ? up : lowOf(bird.who);
    bird.x = bird.on === up ? upX(slot) : lowX(bird.who);
  }
  load();
}

const { wake } = stage(host, [up, ...lows], {
  part: (rope) => (inRow && rope !== up && rope !== lows[0] ? -1 : 1),
  layout(place) {
    const a = place(lane);
    const own = rows.map((row) => place(row.querySelector(".lane")!));
    inRow = own[0]!.y === own[1]!.y;
    left = own.map(({ x }) => x);
    up.set(a.x, a.x + a.w, a.y + a.h);
    own.forEach(({ x, y, w, h }, i) => lows[i]!.set(x, inRow ? own.at(-1)!.x + own.at(-1)!.w : x + w, y + h));
    seat();
  },
  frame(dt) {
    let busy = false;
    for (const bird of birds) {
      const { fly } = bird;
      if (fly) {
        busy = true;
        if ((fly.t += dt / 0.7) < 1) continue;
        Object.assign(bird, { fly: undefined, y: up.sag(up.u(bird.x)), v: 0 });
        up.pluck(up.u(bird.x), 7, 0.05);
        load();
        continue;
      }
      const u = bird.on.u(bird.x);
      busy = ride(bird, bird.on, u, dt, (speed) => bird.on.pluck(u, speed / 140, 0.06)) || busy;
    }
    return busy;
  },
  draw(ctx, colors) {
    // The places that are left, and a mark for whoever went up.
    ctx.setLineDash([4, 4]);
    SPOTS.forEach((_, slot) => {
      const x = upX(slot);
      if (!birds.some((bird) => bird.on === up && !bird.fly && bird.x === x)) outline(ctx, HIGH.them, x, up.at(up.u(x)), colors.ink);
    });
    ctx.setLineDash([]);
    ctx.fillStyle = colors.shine;
    birds.forEach(({ who, on }) => {
      if (who < 0 || on !== up) return;
      const rope = lowOf(who);
      ctx.fillRect(lowX(who) - 1, rope.at(rope.u(lowX(who))) - 5, 2, 10);
    });
    for (const bird of birds) {
      const u = bird.on.u(bird.x);
      let [x, y, angle] = [bird.x, bird.on.y0 + bird.y, bird.on.lean(u)];
      if (bird.fly) {
        const { t, x0, y0 } = bird.fly;
        [x, y] = leap(t, x0, y0, bird.x, up.at(u), 26);
        angle = Math.sin(t * Math.PI) * 0.3 * Math.sign(bird.x - x0);
      }
      egg(ctx, high(bird), x, y, bird.who < 0 ? -1 : bird.who * 3 + 1, { angle });
    }
  },
});

let later = 0;
function write() {
  const { big, small } = saysOf(done, last);
  if ($("big").textContent !== big && !still.matches) $("big").animate([{ transform: "translateY(0.25em)", opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "cubic-bezier(.16,1,.3,1)" });
  $("big").textContent = big;
  $("small").textContent = small;
  clearTimeout(later);
  $("said").textContent = ""; // The same words again are read again.
  later = window.setTimeout(() => ($("said").textContent = `${big}. ${small}`), 500);
}
function stand(who: number, sent: boolean, result?: Result) {
  const state = stateOf(done, PEOPLE[who]!, result);
  for (const line of rows[who]!.querySelectorAll<HTMLElement>(".is")) line.hidden = line.dataset.is !== state;
  const says = sent ? "Send it again" : "Send tutorial_done";
  buttons[who]!.textContent = says;
  buttons[who]!.setAttribute("aria-label", `${says} for: ${PEOPLE[who]!.name}`);
}

buttons.forEach((button, who) => {
  button.onclick = () => {
    const bird = birds[who]!;
    last = press(done, PEOPLE[who]!);
    if (last === "counted") {
      const from = bird.on;
      const [x0, y0] = [bird.x, from.y0 + bird.y];
      done = [...done, PEOPLE[who]!.id];
      Object.assign(bird, { on: up, x: upX(done.length - 1), v: 0 });
      if (still.matches) bird.y = 0;
      else if (inRow) {
        bird.fly = { t: 0, x0, y0 };
        from.pluck(from.u(x0), -6, 0.05);
      } else bird.y = -56; // It would fly over the other rows, so it comes from above.
      load();
    } else if (!still.matches && !bird.fly && bird.y >= bird.on.sag(bird.on.u(bird.x)) - 1) bird.v = -260;
    stand(who, true, last);
    write();
    wake();
  };
});
$("over").onclick = () => {
  done = [...BEGIN];
  last = undefined;
  const before = birds.map(({ on }) => on);
  seat();
  birds.forEach((bird, i) => {
    if (bird.on !== before[i] && !still.matches) Object.assign(bird, { y: -40, v: 0 });
    if (bird.who >= 0) stand(bird.who, slotOf(bird.who) >= 0);
  });
  write();
  wake();
};

for (const part of host.querySelectorAll<HTMLElement>(".note, .who .button, .over")) part.hidden = false;
host.classList.add("on");
