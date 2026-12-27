import { egg } from "../../home/egg";
import { Rope, ride, stage, still } from "../../home/string";
import { DAYS, isGone } from "../days";
import { answerTo, refusal } from "../ids";

/* The map of an account, the door for ids, and the days. Nothing that is typed leaves the page. */

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

/* ---- The map ---- */

const roost = $("roost");
const reads = $("reads");
const pole = roost.querySelector<HTMLElement>(".pole")!;
const parts = [...roost.querySelectorAll<HTMLAnchorElement>("a")];
const games = [...roost.querySelectorAll<HTMLAnchorElement>(".game")].map((row, i) => ({
  row,
  rope: new Rope(),
  // `late`: how long an egg waits before it hops, so that a wave runs along the wire.
  birds: row.dataset.players!.split(" ").map((x, j) => ({ u: Number(x) / 100, y: 0, v: 0, late: -1, high: 1, me: !i && j === 8, which: i * 5 + j * 7, tilt: (((i * 5 + j * 37) % 11) - 5) * 0.012 })),
}));
let size = 26;

const { wake } = stage(roost, games.map(({ rope }) => rope), {
  layout(place, w) {
    const { x, w: thick } = place(pole);
    const narrow = w < 700;
    size = narrow ? 20 : 27;
    games.forEach(({ row, rope, birds }, i) => {
      const { y, h } = place(row);
      const at = y + h * 0.62;
      rope.set(narrow ? x + thick - 5 : x + thick / 2, w + 30, at, at - (narrow ? 8 : [26, 4, 18][i]!));
      rope.load(birds.map(({ u, me }) => [u, (me ? 5 : 2) * (narrow ? 0.5 : 1)] as const));
      rope.settle();
      for (const bird of birds) if (bird.v === 0) bird.y = rope.sag(bird.u);
    });
  },
  frame(dt) {
    let busy = false;
    for (const { rope, birds } of games)
      for (const bird of birds) {
        if (bird.late >= 0) {
          busy = true;
          if ((bird.late -= dt) < 0) Object.assign(bird, { v: -230 * bird.high, y: bird.y - 1 });
        }
        busy = ride(bird, rope, bird.u, dt, (speed) => rope.pluck(bird.u, speed / 80)) || busy;
      }
    return busy;
  },
  draw(ctx) {
    for (const { rope, birds } of games)
      for (const { u, y, me, which, tilt } of birds) egg(ctx, me ? size * 1.45 : size, rope.px(u), rope.y0 + (rope.y1 - rope.y0) * u + y, me ? -1 : which, { angle: rope.lean(u) + tilt });
  },
});
roost.classList.add("wired");

/** The players of a game hop one after the other, from where it was touched. */
function hop({ rope, birds }: (typeof games)[number], from: number) {
  if (still.matches) return;
  rope.pluck(from, 7);
  for (const bird of birds) Object.assign(bird, { late: Math.abs(bird.u - from) * 0.55, high: 1 + ((bird.which * 13) % 7) / 14 });
}
let chosen: HTMLElement | null = null;
function choose(part: HTMLAnchorElement, at?: number) {
  if (chosen === part) return;
  chosen = part;
  const id = part.hash.slice(1);
  for (const one of parts) one === part ? one.setAttribute("aria-current", "true") : one.removeAttribute("aria-current");
  reads.classList.add("asked");
  for (const text of reads.children) text.classList.toggle("on", text.id === id);
  const text = $(id);
  $("told").textContent = [...text.querySelectorAll("h2, p, dl div")].map((one) => [...(one.matches("div") ? one.children : [one])].map((word) => word.textContent).join(": ")).join(" ");
  if (still.matches) return;
  text.animate([{ transform: "translateY(0.6rem)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.16,1,.3,1)" });
  const game = games.find(({ row }) => row === part);
  if (game) hop(game, Math.min(0.97, Math.max(0.03, at === undefined ? 0.3 : game.rope.u(at))));
  // The Worker carries every wire.
  else if (part === pole) for (const one of games) one.rope.pluck(0.06, 16);
  else part.querySelector(".nest")!.animate([{ rotate: "0deg" }, { rotate: "-7deg" }, { rotate: "5deg" }, { rotate: "-3deg" }, { rotate: "1deg" }, { rotate: "0deg" }], { duration: 900, easing: "ease-in-out" });
  wake();
}
for (const part of parts) {
  part.onclick = (event) => {
    event.preventDefault();
    choose(part, event.detail ? event.clientX - roost.getBoundingClientRect().left : undefined);
    $(part.hash.slice(1)).firstElementChild!.scrollIntoView({ block: "nearest", behavior: still.matches ? "auto" : "smooth" }); // On a low screen the text can stand below it.
  };
  // Only with the keyboard: a press brings the focus first, and would not say where.
  part.onfocus = () => part.matches(":focus-visible") && choose(part);
}

/* ---- The door ---- */

const [id, shown, lands, verdict, answer] = [$<HTMLInputElement>("id"), $("shown"), $("lands"), $("verdict"), $("answer")];
const IN = [{ transform: "translateY(-90px)", opacity: 0, easing: "ease-in" }, { transform: "none", opacity: 1, offset: 0.4, easing: "ease-out" }, { transform: "translateY(-16px)", offset: 0.62, easing: "ease-in" }, { transform: "none" }];
const OUT = [
  { transform: "translateY(-90px)", opacity: 0, easing: "ease-in" },
  { transform: "none", opacity: 1, offset: 0.26, easing: "ease-out" },
  { transform: "translate(70px, -58px) rotate(60deg)", offset: 0.52, easing: "ease-in" },
  { transform: "translate(170px, 90px) rotate(210deg)", opacity: 1, offset: 0.9 },
  { transform: "translate(180px, 120px) rotate(230deg)", opacity: 0 },
];
let wait = 0;
function read() {
  const no = refusal(id.value);
  answer.textContent = JSON.stringify(answerTo(id.value), null, 2);
  clearTimeout(wait);
  // While somebody types, the egg waits for them.
  wait = window.setTimeout(() => {
    verdict.textContent = no ? "Rejected. The score doesn't count either." : "Accepted, and the score counts.";
    lands.style.opacity = no ? "0" : "1";
    if (!still.matches) lands.animate(no ? OUT : IN, { duration: no ? 1050 : 640 });
  }, 280);
}
id.oninput = read;
for (const button of $("tries").querySelectorAll<HTMLElement>("button"))
  button.onclick = () => {
    id.value = button.dataset.id!;
    read();
  };
id.value = id.defaultValue;
shown.hidden = true;
id.hidden = $("tries").hidden = false;

/* ---- The days ---- */

const [days, stays] = [$<HTMLInputElement>("days"), $("stays")];
const rows = [...stays.querySelectorAll<HTMLElement>("li")];
const line = document.createElement("i");
line.className = "now";
stays.append(line);
let told = 0;
function pass() {
  const day = DAYS[Number(days.value)]!;
  $("day").querySelector("b")!.textContent = `${day}`;
  days.setAttribute("aria-valuetext", `Day ${day}`);
  stays.style.setProperty("--at", `${(100 * Number(days.value)) / (DAYS.length - 1)}%`);
  for (const row of rows) row.classList.toggle("gone", isGone(Number(row.dataset.days), day));
  const gone = rows.filter((row) => row.matches(".gone")).map((row) => row.querySelector("span")!.textContent);
  if (gone.length !== told) $("passed").textContent = gone.length ? `Day ${day}. Deleted: ${gone.join(", ")}.` : `Day ${day}. Nothing is deleted yet.`;
  told = gone.length;
}
days.value = "0";
days.oninput = pass;
pass();
$("through").hidden = false;
