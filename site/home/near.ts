import { BOARDS, after, along, cardX, nth } from "../demo";
import { embedded, nameOf, near } from "./people";
import { names, onRound, results } from "./round";

/* What the page further down says about the visitor's last score: the read of one player, the embedded boards and the score card. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const table = $<HTMLTableElement>("today");
const [plain, mine, hole] = ["tr:not(.me)", ".me", ".gap"].map((kind) => table.tBodies[0]!.querySelector<HTMLTableRowElement>(kind)!) as [HTMLTableRowElement, HTMLTableRowElement, HTMLTableRowElement];
function show() {
  const sent = results();
  const { list, gap, place, of, says } = near(sent);
  ["b", "span", "small"].forEach((name, i) => (table.querySelector(`caption ${name}`)!.textContent = [place, of, says][i]!));
  const lines = list.map(({ place, who, score, me }) => {
    const line = (me ? mine : plain).cloneNode(true) as HTMLTableRowElement;
    [place, who, null, score].forEach((value, i) => value !== null && (line.cells[i]!.textContent = `${value}`));
    line.querySelector("use")!.setAttribute("x", along(score));
    return line;
  });
  if (gap) lines.splice(gap, 0, hole);
  table.tBodies[0]!.replaceChildren(...lines);

  // The embedded boards and the score card show the same evening.
  for (const board of document.querySelectorAll<HTMLTableElement>(".embed table")) {
    const body = board.tBodies[0]!;
    const hole = body.querySelector<HTMLTableRowElement>(".hole");
    const lines = [...body.rows].filter((line) => line !== hole);
    const { list, cut } = embedded(sent, !!hole);
    list.forEach(({ place, who, score, me, look, at, large }, i) => {
      const line = lines[i]!;
      line.className = look;
      line.cells[0]!.textContent = `${place}`;
      line.querySelector("b")!.textContent = who;
      if (hole) line.querySelector<HTMLElement>(".you")!.hidden = !me;
      const egg = line.querySelector("ellipse")!;
      for (const [name, value] of Object.entries({ cx: at, cy: large ? 7.5 : 9, rx: large ? 6 : 4.8, ry: large ? 7.5 : 6 })) egg.setAttribute(name, `${value}`);
      line.cells[2]!.textContent = `${score}`;
    });
    if (hole) (hole.toggleAttribute("data-cut", cut < 5), body.insertBefore(hole, lines[cut] ?? null));
  }
  const now = after(BOARDS[0], sent);
  $("card-place").textContent = nth(now.place);
  $("card-score").textContent = `${now.score}`;
  $("card-egg").setAttribute("cx", `${cardX(now.place, now.of)}`);
  $("card").setAttribute("aria-label", `A share card: ${nth(now.place)} of ${now.of} on Today, score ${now.score}`);
}
names(nameOf);
onRound(show);
show();
