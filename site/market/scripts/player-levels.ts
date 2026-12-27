import { type Level, BEGIN, approve, inWords, looksOf, nameOfPiece, press, publish, saysOf } from "../shared";

/* The level on /player-levels: a press changes one piece, and the one button publishes the change and then approves it. The style sheet moves what changed. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [lane, button] = [$("lane"), $<HTMLButtonElement>("do")];
const pieces = [...$("pieces").children];
const places = [...lane.querySelectorAll(".place")];
const numbers = [...$("sent").querySelectorAll("span")];
let level: Level = BEGIN;

function write(next: Level) {
  // They come back when a version is approved, and fall onto the wire.
  lane.classList.toggle("back", next.state === "shown" && (level.state === "waiting" || lane.classList.contains("back")));
  level = next;
  const { wire, state } = level;
  const { big, small, button: name, does } = saysOf(level);
  lane.dataset.open = state === "shown" ? "yes" : "no";
  wire.forEach((height, i) => {
    places[i]!.className = looksOf(wire, i);
    pieces[i]!.setAttribute("aria-label", nameOfPiece(wire, i));
    numbers[i]!.textContent = `${height}`;
  });
  $("reads").textContent = inWords(wire);
  $("big").textContent = big;
  $("small").textContent = small;
  button.textContent = name;
  button.setAttribute("aria-disabled", `${!does}`);
}

let later = 0;
/** For a screen reader, once the visitor stops. */
function say(first = "") {
  const { big, small } = saysOf(level);
  clearTimeout(later);
  later = window.setTimeout(() => ($("said").textContent = `${first}${big}. ${small}`), 500);
}
pieces.forEach((piece, i) =>
  piece.addEventListener("click", () => {
    numbers.forEach((number, n) => number.classList.toggle("hit", n === i));
    write(press(level, i));
    say(`${nameOfPiece(level.wire, i)}. `);
  }),
);
button.addEventListener("click", () => {
  const { does } = saysOf(level);
  if (!does) return;
  numbers.forEach((number) => number.classList.remove("hit"));
  write(does === "publish" ? publish(level) : approve(level));
  say();
});

$("pieces").hidden = $("act").hidden = false;
