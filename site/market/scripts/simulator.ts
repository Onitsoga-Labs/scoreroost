import { still, clamp } from "../../home/string";
import { DAYS, LEVELS, PLAYERS, POINTS, type Which } from "../month";
import { at, curve, height, since } from "../wires";

/* Three wires over a month. The day runs along them, and another setup sends a wave through each. */

const get = <E extends Element>(id: string) => document.getElementById(id) as unknown as E;
const [month, scrub, again, thread, dayNow, said] = [get<HTMLElement>("month"), get<HTMLInputElement>("scrub"), get<HTMLButtonElement>("again"), get<HTMLElement>("thread"), get<HTMLElement>("day"), get<HTMLElement>("said")];
const picks = [...get<HTMLElement>("pick").children] as HTMLButtonElement[];
const all = [...document.querySelectorAll<HTMLElement>(".kind")].map((row, i) => ({
  i,
  paths: [...row.querySelectorAll("path")],
  past: row.querySelector<SVGElement>(".past")!,
  plot: row.querySelector<SVGElement>(".plot")!,
  egg: row.querySelector("use")!,
  text: { level: row.querySelector("b")!, points: row.querySelector("span")!, since: row.querySelector("small")! },
  y: Float64Array.from(LEVELS.first[i]!, height),
  v: new Float64Array(DAYS),
  level: LEVELS.first[i]!.at(-1)!,
}));
let which: Which = "first";
let day = DAYS; // Where the slider stands.
let shown = DAYS; // Where the eggs are on the way there.
let wave = 99; // How many days of the wires know the new setup.
let playing = false;
let [id, last] = [0, 0];
let tell = 0;

function words() {
  const now = clamp(Math.round(shown), 1, DAYS);
  if (dayNow.textContent !== `${now}`) dayNow.textContent = `${now}`;
  for (const one of all) {
    const levels = LEVELS[which][one.i]!;
    const level = levels[now - 1]!;
    one.text.level.textContent = `Level ${level}`;
    one.text.points.textContent = `${POINTS[which][one.i]![now - 1]!.toLocaleString("en-US")} points`;
    one.text.since.textContent = since(levels, now, which === "first");
    if (level > one.level && !still.matches) {
      one.egg.animate([{ transform: "none" }, { transform: "translateY(-15px)", offset: 0.4, easing: "ease-in" }, { transform: "none" }], { duration: 340, easing: "cubic-bezier(.2,.8,.4,1)" });
      one.text.level.animate([{ transform: "translateY(-0.3em)", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.16,1,.3,1)" });
      one.v[now - 1]! += 90; // It lands, and the wire feels it.
    }
    one.level = level;
  }
}

function draw() {
  const x = at(shown);
  for (const { paths, past, egg, y } of all) {
    // The egg weighs something, so the wire is lowest under it.
    const down = Array.from(y, (one, i) => one + 2.6 * Math.exp(-(((i + 1 - shown) / 1.6) ** 2)));
    const path = curve(down);
    for (const one of paths) one.setAttribute("d", path);
    past.style.clipPath = `inset(-60px ${100 - x}% -60px -20px)`;
    const i = Math.min(DAYS - 2, Math.floor(shown - 1));
    const t = shown - 1 - i;
    egg.setAttribute("x", `${x}%`);
    egg.setAttribute("y", `${down[i]! + (down[i + 1]! - down[i]!) * t * t * (3 - 2 * t)}%`);
  }
  thread.style.setProperty("--x", `${x}%`);
}

function step(dt: number) {
  let busy = false;
  if (playing) {
    day = Math.min(DAYS, day + (dt * DAYS) / 4.2);
    scrub.value = `${Math.round(day)}`;
    if (day >= DAYS) stop();
    busy = true;
  }
  const way = day - shown;
  shown = Math.abs(way) < 0.01 ? day : shown + way * Math.min(1, dt * 16);
  busy ||= shown !== day;
  wave += dt * 75;
  for (const { i: kind, y, v } of all) {
    const goal = LEVELS[which][kind]!;
    for (let n = 0; n < 4; n++) {
      const h = dt / 4;
      for (let i = 0; i < DAYS; i++) {
        const off = (j: number) => (j < 0 || j >= DAYS || j > wave ? 0 : height(goal[j]!) - y[j]!);
        const pull = i > wave ? 0 : 190 * off(i) + 260 * ((off(i) - off(i - 1)) + (off(i) - off(i + 1)));
        v[i]! += h * (pull - 11 * v[i]!);
      }
      for (let i = 0; i < DAYS; i++) y[i]! += h * v[i]!;
    }
    for (let i = 0; i < DAYS; i++) busy ||= wave < DAYS || Math.abs(v[i]!) > 0.4 || Math.abs(height(goal[i]!) - y[i]!) > 0.05;
  }
  return busy;
}

function frame(now: number) {
  const busy = step(clamp((now - last) / 1000, 0, 0.033));
  last = now;
  words();
  draw();
  id = busy ? requestAnimationFrame(frame) : 0;
}
function wake() {
  clearTimeout(tell);
  if (!playing) tell = window.setTimeout(say, 450);
  if (still.matches) {
    shown = day;
    for (const { i, y, v } of all) (y.set(LEVELS[which][i]!.map(height)), v.fill(0));
    words();
    return draw();
  }
  if (id) return;
  last = performance.now();
  id = requestAnimationFrame(frame);
}
function say() {
  const now = Math.round(day);
  scrub.setAttribute("aria-valuetext", `Day ${now}`);
  said.textContent = `Day ${now}, ${which === "first" ? "first draft" : "with a daily cap and easier levels"}. ${PLAYERS.map(({ name }, i) => `${name}: level ${LEVELS[which][i]![now - 1]}`).join(", ")}.`;
}
function stop() {
  playing = false;
  clearTimeout(tell);
  tell = window.setTimeout(say, 450);
}
function play() {
  if (still.matches) day = DAYS;
  else [day, shown, playing] = [1, 1, true];
  for (const one of all) one.level = 99;
  words();
  wake();
}

function moved() {
  playing = false;
  day = scrub.valueAsNumber;
  scrub.setAttribute("aria-valuetext", `Day ${day}`);
  wake();
}
scrub.oninput = moved;
again.onclick = play;
for (const pick of picks)
  pick.onclick = () => {
    if (pick.dataset.setup === which) return;
    which = pick.dataset.setup as Which;
    wave = 0;
    for (const one of picks) one.setAttribute("aria-pressed", `${one === pick}`);
    for (const draft of month.querySelectorAll<HTMLElement>("[data-draft]")) draft.hidden = draft.dataset.draft !== which;
    for (const one of all) one.level = 99; // Another setup is no new level.
    wake();
  };

/* A mouse can take the day anywhere on the wires. */
const kinds = get<HTMLElement>("kinds");
const take = ({ clientX }: PointerEvent) => {
  const { left, width } = all[0]!.plot.getBoundingClientRect();
  scrub.value = `${Math.round(1 + clamp((clientX - left) / width) * (DAYS - 1))}`;
  moved();
};
kinds.onpointerdown = (event) => {
  if (event.pointerType !== "mouse" || event.button || !(event.target as Element).closest(".plot")) return;
  event.preventDefault();
  kinds.setPointerCapture(event.pointerId);
  take(event);
};
kinds.onpointermove = (event) => {
  if (kinds.hasPointerCapture(event.pointerId)) take(event);
};

scrub.value = `${DAYS}`; // A browser that comes back to the page may have kept another.
scrub.hidden = again.hidden = get<HTMLElement>("pick").hidden = false;
month.classList.add("works");
draw();
// The month plays once by itself, when it is first seen and nobody has touched it.
let touched = false;
month.addEventListener("pointerdown", () => (touched = true), { once: true });
month.addEventListener("keydown", () => (touched = true), { once: true });
if (!still.matches)
  new IntersectionObserver(
    ([entry], seen) => {
      if (!entry!.isIntersecting) return;
      seen.disconnect();
      if (!touched) play();
    },
    { threshold: 0.6 },
  ).observe(kinds);
