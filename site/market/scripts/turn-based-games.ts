import { egg } from "../../home/egg";
import { Rope, ride, stage, still } from "../../home/string";
import { type Match, NAME, type Pace, PLACES, type Who, begin, boardOf, clockOf, heardOf, miss, move, phoneOf, pick, saysOf } from "../by-turns";

/* Three in a row on /turn-based-games. Each row is a wire, and an egg on it is a move. Mia moves a little after the visitor, which is the next day or 9 seconds later. The rules and the words are in by-turns.ts. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [host, board, skip] = [$("match"), $("board"), $<HTMLButtonElement>("skip")];
const cells = [...board.querySelectorAll<HTMLButtonElement>("button")];
const paces = [...host.querySelectorAll<HTMLInputElement>('[name="pace"]')];
/** How many missed turns put a player out. The page took it from the referee. */
const mostOf = (pace: Pace) => Number(host.dataset[pace]);

let now: Match = begin("days");
let later = 0;

type Bird = { who: Who; cell: number; y: number; v: number };
const wires = [...board.querySelectorAll("[data-wire]")];
const ropes = wires.map(() => new Rope());
let birds: Bird[] = [];
let high = 40;
const ropeOf = (cell: number) => ropes[Math.floor(cell / 3)]!;
const spot = (cell: number) => ((cell % 3) + 0.5) / 3;
const load = () => ropes.forEach((rope, row) => rope.load(birds.filter(({ cell }) => Math.floor(cell / 3) === row).map(({ cell }) => [spot(cell), 3])));

const { wake } = stage(board, ropes, {
  layout(place) {
    high = Number.parseFloat(getComputedStyle(board).getPropertyValue("--egg-high"));
    wires.forEach((wire, i) => {
      const { x, y, w, h } = place(wire);
      ropes[i]!.set(x, x + w, y + h);
    });
    load();
    for (const rope of ropes) rope.settle();
  },
  frame(dt) {
    let busy = false;
    for (const bird of birds) busy = ride(bird, ropeOf(bird.cell), spot(bird.cell), dt, (speed) => ropeOf(bird.cell).pluck(spot(bird.cell), speed / 110)) || busy;
    return busy;
  },
  draw(ctx) {
    for (const { who, cell, y } of birds) {
      const rope = ropeOf(cell);
      egg(ctx, high, rope.px(spot(cell)), rope.y0 + y, who === "you" ? -1 : 4, { angle: rope.lean(spot(cell)) });
    }
  },
});

/** Shows the match. A move that is new falls onto its wire. */
function show() {
  const before = birds;
  birds = now.board.flatMap((who, cell) => (who ? [before.find((one) => one.cell === cell && one.who === who) ?? { who, cell, y: -high * 0.7, v: 0 }] : []));
  load();
  const mine = now.turn === "you";
  cells.forEach((button, cell) => {
    const who = now.board[cell];
    button.dataset.is = now.end?.row.includes(cell) ? "row" : who ? "taken" : mine ? "free" : "waits";
    button.setAttribute("aria-disabled", String(!mine || !!who));
    button.setAttribute("aria-label", `${PLACES[cell]}: ${who ? NAME[who] : "free"}`);
    button.querySelector("span")!.textContent = who ? NAME[who] : "";
  });
  skip.setAttribute("aria-disabled", String(!mine));
  const { big, small } = saysOf(now, mostOf(now.pace));
  $("big").textContent = big;
  $("small").textContent = small;
  $("clock").textContent = clockOf(now);
  $("places").textContent = boardOf(now);
  for (const who of ["you", "mia"] as const) {
    const phone = $(`${who}-phone`);
    const { rings, says } = phoneOf(now, who);
    const rang = rings && !("rings" in phone.dataset);
    phone.toggleAttribute("data-rings", rings);
    phone.querySelector("p")!.textContent = says;
    if (rang && !still.matches) phone.querySelector(".icon")!.animate({ rotate: ["0deg", "-16deg", "13deg", "-8deg", "4deg", "0deg"] }, { duration: 480, easing: "ease-out" });
  }
  wake();
}

function go(next: Match) {
  now = next;
  show();
  if (now.turn !== "mia") return void ($("said").textContent = heardOf(now, mostOf(now.pace)));
  later = window.setTimeout(() => go(move(now, pick(now))), now.pace === "days" ? 1500 : 800);
}
function restart() {
  clearTimeout(later);
  go(begin(paces.find(({ checked }) => checked)!.value as Pace));
}

// A button that is not for now keeps the focus, so the keyboard doesn't lose its place.
board.onclick = ({ target }) => {
  const cell = cells.indexOf((target as Element).closest("button")!);
  if (now.turn === "you" && now.board[cell] === null) go(move(now, cell));
};
skip.onclick = () => now.turn === "you" && go(miss(now, mostOf(now.pace)));
$("restart").onclick = restart;
for (const pace of paces) {
  pace.checked = pace.defaultChecked; // A browser that comes back to the page may have kept the other.
  pace.onchange = restart;
}

show();
for (const bird of birds) bird.y = 0; // The first look is still.
for (const part of host.querySelectorAll<HTMLElement>("[data-tool]")) part.hidden = false;
host.classList.add("on");
