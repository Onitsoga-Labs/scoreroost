import { nameOf } from "../../home/people";
import { still } from "../../home/string";
import { PERIOD } from "../cards";
import { type Asked, BAD, BEGIN, type Font, type Frame, MINE, OF, TITLE, dress, lines, mended, settingsOf, timeAt, wished } from "../dressed";
import { redraw } from "../redraw";

/* Dresses the frame of the page, and moves the player on the three score cards. Nothing leaves the page. */

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const [frame, body, tools, says, phase] = [$("dressed"), $("lines"), $<HTMLFormElement>("tools"), $("says"), $("phase")];
const look = frame.parentElement!;
let now: Frame = { ...BEGIN };

/* ---- The lines ---- */

const LAND = [{ transform: "translateY(-1.6rem)", opacity: 0 }, { transform: "none", opacity: 1, offset: 0.45, easing: "ease-out" }, { transform: "translateY(-0.35rem) rotate(-7deg)", offset: 0.66 }, { transform: "none" }];
const hop = (egg: Element, delay = 0) => still.matches || egg.animate([{ transform: "none", easing: "ease-out" }, { transform: "translateY(-0.55rem) rotate(9deg)", offset: 0.4, easing: "ease-in" }, { transform: "scaleY(0.9)", offset: 0.75 }, { transform: "none" }], { duration: 460, delay });

const SVG = "http://www.w3.org/2000/svg";
function make(tag: string, ...inside: (Node | string)[]) {
  const element = document.createElement(tag);
  element.append(...inside);
  return element;
}
function shape(tag: string, values: Record<string, string>) {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(values)) element.setAttribute(name, value);
  return element;
}
type OneLine = ReturnType<typeof lines>[number];
function rowOf({ place, who, score }: OneLine) {
  const wire = shape("svg", { width: "100%", height: "16", "aria-hidden": "true" });
  wire.append(shape("line", { x1: "0", x2: "100%", y1: "15", y2: "15" }), shape("ellipse", { fill: "url(#dressed-egg)" }));
  const [bird, cell] = [make("span", make("b", who)), document.createElement("span")];
  bird.className = "bird";
  cell.className = "cell";
  cell.append(bird, wire);
  const head = make("th", cell);
  head.setAttribute("scope", "row");
  const row = make("tr", make("td", `${place}`), head, make("td", score));
  row.dataset.place = `${place}`;
  return row;
}
function write() {
  const had = new Map([...body.querySelectorAll<HTMLElement>("[data-place]")].map((row) => [row.dataset.place!, row]));
  const next: HTMLElement[] = [];
  let fresh = 0;
  for (const line of lines(now.rows, now.signedIn)) {
    if (line.skips) {
      const cut = document.createElement("td");
      cut.colSpan = 3;
      const row = make("tr", cut);
      row.className = "cut";
      row.setAttribute("aria-hidden", "true");
      next.push(row);
    }
    const known = had.get(`${line.place}`);
    const row = known ?? rowOf(line);
    row.className = line.look;
    const egg = row.querySelector("ellipse")!;
    for (const [name, value] of [["cx", line.at], ["cy", line.large ? "7.5" : "9"], ["rx", line.large ? "6" : "4.8"], ["ry", line.large ? "7.5" : "6"]] as const) egg.setAttribute(name, value);
    const you = row.querySelector(".you");
    if (line.me && !you) {
      const tag = make("span", "You");
      tag.className = "you";
      row.querySelector(".bird")!.append(tag);
    } else if (!line.me) you?.remove();
    if (!known && !still.matches) egg.animate(LAND, { duration: 520, delay: 45 * fresh++, fill: "backwards", easing: "ease-in" });
    next.push(row);
  }
  // A line that stays is not moved in the page, or its egg would jump and not glide.
  for (const row of [...body.children]) if (!next.includes(row as HTMLElement)) row.remove();
  next.forEach((row, i) => body.children[i] === row || body.insertBefore(row, body.children[i] ?? null));
}

/* ---- The colors ---- */

const NAMES = { bg: "bg", ink: "ink", quiet: "quiet", egg: "egg", line: "line", wire: "wire", me: "me", "egg-lit": "lit", "egg-dim": "dim" } as const;
const paint = (colors: ReturnType<typeof dress>) => Object.entries(NAMES).forEach(([from, to]) => frame.style.setProperty(`--f-${to}`, `#${colors[from as keyof typeof NAMES]}`));

let [wait, telling] = [0, 0];
/** What was asked for stands there for a moment. Then the frame does what a real one does at once. */
function color() {
  clearTimeout(wait);
  const { changed, says: text } = mended(now);
  const done = (mending: boolean) => {
    paint(dress(now));
    look.classList.remove("trying");
    // Once the visitor stops, or a screen reader hears each step of a drag.
    clearTimeout(telling);
    telling = window.setTimeout(() => says.textContent !== text && (says.textContent = text), 400);
    if (mending)
      [...body.querySelectorAll("tr:not(.cut)")].forEach((row, i) => {
        hop(row.querySelector("ellipse")!, 60 + i * 45);
        still.matches || row.querySelector(".bird")!.animate([{ transform: "translateY(0.3rem)", opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 300, delay: i * 35, fill: "backwards", easing: "cubic-bezier(.16,1,.3,1)" });
      });
  };
  if (!changed || still.matches) return done(false);
  paint(wished(now));
  phase.textContent = "You asked for this.";
  look.classList.add("trying");
  wait = window.setTimeout(() => done(true), 750);
}
function marks() {
  for (const set of tools.querySelectorAll<HTMLElement>("[data-part]")) {
    const hex = now[set.dataset.part as keyof Asked];
    for (const swatch of set.querySelectorAll<HTMLElement>(".paint")) swatch.setAttribute("aria-pressed", `${swatch.dataset.hex === hex}`);
    set.querySelector("input")!.value = `#${hex}`;
  }
}
const at = $("address").firstElementChild!.textContent!.trim();
function tell() {
  const parts = [at, ...settingsOf(now).map((one, i) => `${i ? "&" : "?"}${one}`), ...(now.signedIn ? ["#sr_pt_..."] : [])];
  $("address").replaceChildren(...parts.map((text, i) => {
    const line = make("span", i ? make("b", text) : text, "\n");
    line.className = "line";
    return line;
  }));
}
function wear(change: Partial<Frame>) {
  now = { ...now, ...change };
  marks();
  color();
  tell();
}

for (const set of tools.querySelectorAll<HTMLElement>("[data-part]")) {
  const part = set.dataset.part as keyof Asked;
  for (const swatch of set.querySelectorAll<HTMLElement>(".paint")) {
    swatch.style.setProperty("--is", `#${swatch.dataset.hex}`);
    swatch.onclick = () => wear({ [part]: swatch.dataset.hex! });
  }
  const own = set.querySelector("input")!;
  own.oninput = () => wear({ [part]: own.value.slice(1) });
}
let bad = 0;
$("bad").onclick = () => wear(BAD[bad++ % BAD.length]!);

const [radius, rows, signed] = [$<HTMLInputElement>("radius"), $<HTMLInputElement>("rows"), $<HTMLInputElement>("signed")];
radius.oninput = () => {
  now.radius = Number(radius.value);
  $("radius-is").textContent = radius.value;
  frame.style.setProperty("--f-round", `${now.radius}px`);
  tell();
};
rows.oninput = () => {
  now.rows = Number(rows.value);
  $("rows-is").textContent = rows.value;
  write();
  tell();
};
signed.onchange = () => {
  clearTimeout(telling);
  now.signedIn = signed.checked;
  write();
  tell();
  says.textContent = now.signedIn ? `The embed now shows the player in ${MINE}th place, with the players around them.` : "Nobody is signed in, so the embed shows the top of the board.";
  if (now.signedIn) hop(body.querySelector(".me ellipse")!, 120);
};
for (const choice of tools.querySelectorAll<HTMLInputElement>("[name=font]"))
  choice.onchange = () => {
    now.font = choice.value as Font;
    frame.className = `dressed ${now.font}`;
    tell();
  };
tools.onsubmit = (event) => event.preventDefault();
tools.reset(); // A browser can bring back what stood in the fields before a reload.
paint(dress(now));
tools.hidden = $("acts").hidden = $("here").hidden = false;
signed.checked = false;

/* ---- The cards ---- */

const slide = $<HTMLInputElement>("place");
const shots = [...document.querySelectorAll<SVGElement>("[data-size]")];

const placeNow = () => OF + 1 - Number(slide.value);
const words = () => `Rank ${placeNow()} of ${OF}`;
function deal() {
  const place = placeNow();
  slide.setAttribute("aria-valuetext", words());
  for (const shot of shots) {
    redraw(shot, { title: TITLE, period: PERIOD, place, of: OF, score: timeAt(place), name: nameOf(place) });
  }
}
slide.oninput = deal;
slide.onchange = () => {
  $("carded").textContent = `${words()}, with a time of ${timeAt(placeNow())}.`;
  if (still.matches) return;
  // It lands on all three at once, and the pictures feel it.
  for (const shot of shots) {
    const egg = shot.querySelector("g:has(.stands)")!;
    egg.animate([{ transform: "translateY(-44px)", easing: "ease-in" }, { transform: "none", offset: 0.4, easing: "ease-out" }, { transform: "translateY(-14px)", offset: 0.65, easing: "ease-in" }, { transform: "none" }], { duration: 520 });
  }
};
slide.value = slide.defaultValue;
deal();
$("slide").hidden = false;
