import { nth } from "../../demo";
import { egg } from "../../home/egg";
import { Rope, clamp, stage, still, token } from "../../home/string";
import { CIRCLES, MOST, OTHERS, around, rowsOf } from "../around";

/* The wire of the opening: 120 eggs, and the visitor drags one. The others make room, and who is overtaken hops over. The list, the small wires and the flag follow. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [roost, input, flag, near] = [$("roost"), $<HTMLInputElement>("mine"), $("flag"), $<HTMLTableElement>("near")];
const rope = new Rope();
const along = (score: number) => 3 + (94 * score) / MOST;
const birds = OTHERS.map(({ i, score }) => ({ i, score, x: 0, row: 0, side: 0, v: 0, up: 0, hop: 0, lit: 0, right: 0, to: 0 }));
const back = birds.toSorted((a, b) => a.score - b.score);
let score = Number(input.value);
let now = around(score);
let [w, high, me, went] = [0, 24, 0, 0];

roost.querySelector("svg")!.remove();
input.hidden = flag.hidden = $("drag").hidden = false;

function weigh() {
  rope.load([...birds.map(({ x }) => [rope.u(x), 0.16] as const), [rope.u(me), 9]]);
}
/** Where everybody wants to stand now. */
function aim() {
  const reach = high * 4;
  const room = high * 1.45;
  for (const bird of birds) {
    const far = Math.abs(bird.x - me);
    const right = bird.score >= score ? 1 : -1;
    if (bird.right && right !== bird.right && !still.matches) bird.hop = -240 - (bird.i % 5) * 26;
    bird.right = right;
    bird.to = far < reach ? right * room * (1 - far / reach) : 0;
  }
}
const scene = stage(roost, [rope], {
  layout(_, wide, tall) {
    w = wide;
    high = clamp(w / 52, 13, 27);
    rope.set(-60, w + 60, tall * 0.74);
    const rows = rowsOf(birds.map((bird) => (bird.x = (w * along(bird.score)) / 100)), high * 0.72);
    birds.forEach((bird, i) => (bird.row = rows[i]!));
    me = (w * along(score)) / 100;
    aim();
    weigh();
    if (!went++) {
      for (const bird of birds) Object.assign(bird, { side: bird.to, lit: Number(now.list.some(({ i }) => i === bird.i)) });
      rope.settle();
    }
  },
  frame(dt) {
    let busy = false;
    const want = (w * along(score)) / 100;
    const all = still.matches || dt > 1;
    if (Math.abs(want - me) > 0.3) {
      me = all ? want : me + (want - me) * (1 - Math.exp(-dt * 26));
      busy = true;
      aim();
      weigh();
    } else me = want;
    for (const bird of birds) {
      const lit = Number(now.list.some(({ i }) => i === bird.i));
      if (all) {
        Object.assign(bird, { side: bird.to, v: 0, up: 0, hop: 0, lit });
        continue;
      }
      bird.v += ((bird.to - bird.side) * 420 - bird.v * 30) * dt;
      bird.side += bird.v * dt;
      bird.lit += (lit - bird.lit) * Math.min(1, dt * 14);
      if (bird.hop || bird.up < 0) {
        bird.hop += 1900 * dt;
        bird.up += bird.hop * dt;
        if (bird.up >= 0) {
          rope.pluck(rope.u(bird.x), 1.1);
          bird.up = bird.hop = 0;
        }
        busy = true;
      }
      busy = busy || Math.abs(bird.v) > 2 || Math.abs(lit - bird.lit) > 0.02;
    }
    return busy;
  },
  draw(ctx) {
    const ground = token("--deep");
    for (const { i, x, side, row, up, lit } of back.toSorted((a, b) => b.row - a.row)) {
      const at = x + side;
      const y = rope.at(rope.u(at)) + up - row * high * 0.36 * clamp((Math.abs(at - me) / high - 1.45) / 2.2); // Next to the visitor nobody stands in a back row.
      const lean = (((i * 37) % 11) - 5) * 0.014 + rope.lean(rope.u(at));
      if (lit < 0.99) egg(ctx, high * 1.3, at, y, i, { deep: row > 1 ? 2 : 1, angle: lean, scale: 1 / 1.3, alpha: 0.92 });
      if (lit > 0.01) egg(ctx, high * 1.3, at, y, i, { angle: lean, scale: (1 + 0.3 * lit) / 1.3, alpha: lit });
    }
    // The visitor stands in front, with a thin shade around the egg.
    const u = rope.u(me);
    const y = rope.at(u);
    ctx.fillStyle = ground;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.ellipse(me, y - high * 1.1, high * 1.02, high * 1.22, 0, 0, 7);
    ctx.fill();
    ctx.globalAlpha = 1;
    egg(ctx, high * 2.2, me, y, -1, { angle: rope.lean(u) });
    const half = flag.offsetWidth / 2;
    flag.style.transform = `translateX(${clamp(me - half, 8, w - 2 * half - 8).toFixed(1)}px)`;
  },
});

/* The list. A line that stays moves to its new row, and a new one fades in. */
const body = near.tBodies[0]!;
const rows = new Map([...body.rows].map((row) => [Number(row.dataset.who), row]));
const runs = new Map<HTMLElement, Animation>();
const move = (el: HTMLElement, from: Keyframe, time: number) => {
  runs.get(el)?.cancel();
  runs.set(el, el.animate([from, { transform: "none", opacity: 1 }], { duration: time, easing: "cubic-bezier(.16,1,.3,1)" }));
};
function list() {
  const was = new Map([...body.rows].map((row) => [row, row.getBoundingClientRect().top]));
  const lines = now.list.map(({ i, place, who, score: own, me: mine }, at) => {
    let row = rows.get(i);
    if (!row) {
      row = body.rows[0]!.cloneNode(true) as HTMLTableRowElement;
      row.dataset.who = `${i}`;
      rows.set(i, row);
    }
    [place, who, own].forEach((value, cell) => (row.cells[cell]!.textContent !== `${value}` ? (row.cells[cell]!.textContent = `${value}`) : 0));
    row.className = mine ? "me" : now.gap && at === now.gap ? "after" : "";
    return row;
  });
  if (lines.some((line, i) => body.rows[i] !== line) || lines.length !== body.rows.length) {
    body.replaceChildren(...lines);
    if (!still.matches)
      for (const line of lines) {
        const before = was.get(line);
        const by = before === undefined ? 0 : before - line.getBoundingClientRect().top;
        if (before === undefined) move(line, { opacity: 0 }, 260);
        else if (Math.abs(by) > 1) move(line, { transform: `translateY(${by}px)` }, 340);
      }
  }
  const [place, of, better] = ["b", "span", "small"].map((name) => near.caption!.querySelector(name)!);
  place!.textContent = nth(now.place);
  of!.textContent = `of ${now.of}`;
  better!.textContent = `Better than ${now.better}% of players`;
}
function circles() {
  for (const { key, who, all } of CIRCLES) {
    const line = document.querySelector(`[data-circle="${key}"]`)!;
    const { place, of } = around(score, all);
    line.querySelector("b")!.textContent = nth(place);
    line.querySelector("span")!.textContent = `of ${of} ${who}`;
    line.querySelector(".you")!.setAttribute("x", `${along(score)}%`);
  }
}
let later = 0;
function follow() {
  score = Number(input.value);
  now = around(score);
  flag.textContent = `${score} points`;
  input.setAttribute("aria-valuetext", `${score} points, ${nth(now.place)} of ${now.of}`);
  list();
  circles();
  scene.wake();
  clearTimeout(later);
  later = window.setTimeout(() => {
    const at = now.list.findIndex(({ me }) => me);
    const [above, below] = [now.list[at - 1], now.list[at + 1]];
    $("said").textContent = `You beat ${now.better} percent of players. ${above ? `Just ahead of you is ${above.who} with ${above.score}.` : "You're in first place."} ${below ? `Just behind you is ${below.who} with ${below.score}.` : ""}`;
  }, 500);
}
input.oninput = follow;
input.setAttribute("aria-valuetext", `${score} points, ${nth(now.place)} of ${now.of}`);
if (Number(input.value) !== Number(input.defaultValue)) follow();

/* The sentences of a board. Every answer stands in the page, from the function that the API uses. */
const form = $<HTMLFormElement>("ask");
form.hidden = false;
form.onchange = () => {
  const chosen = Object.fromEntries(new FormData(form)) as Record<string, string>;
  const said = $("reads");
  const before = new Set([...said.children].map((one) => one.textContent));
  said.replaceChildren(document.querySelector<HTMLTemplateElement>(`template[data-of="${Object.values(chosen).join()}"]`)!.content.cloneNode(true));
  $("settings").textContent = `{ ${Object.entries(chosen).map(([name, value]) => `"${name}": "${value}"`).join(", ")} }`;
  // What is new has the light for a moment.
  for (const one of said.children) if (!before.has(one.textContent)) one.animate([{ backgroundColor: token("--egg-soft"), color: token("--egg") }, { backgroundColor: token("--egg-soft"), color: token("--egg"), offset: 0.3 }, {}], { duration: 1400, easing: "ease-out" });
};
form.reset();
