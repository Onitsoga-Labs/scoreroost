import { still } from "../../home/string";
import { MIXED, boards, rows } from "../order";

/* Shuffles the rounds, and writes what they come to in a plain table and on three boards. */

const queue = document.getElementById("queue")!;
const button = document.getElementById("mix") as HTMLButtonElement;
const eggs = [...queue.children] as HTMLElement[];
let came = MIXED;

function mixed() {
  const next = [...came];
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j]!, next[i]!];
  }
  // A mix that changes nothing in the table shows nothing.
  return rows(next).first === rows(came).first ? null : next;
}

function write(id: string, of: ReturnType<typeof rows>) {
  const values = [of.first, of.best, of.total];
  document.querySelectorAll(`#${id} dd`).forEach((dd, i) => {
    const changed = dd.textContent !== `${values[i]}`;
    dd.textContent = `${values[i]}`;
    if (changed && !still.matches) dd.animate([{ transform: "translateY(-0.35em)", opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 320, easing: "cubic-bezier(.2,.9,.3,1)" });
  });
}

button.hidden = false;
button.onclick = () => {
  let next = mixed();
  while (!next) next = mixed();
  came = next;
  const was = new Map(eggs.map((egg) => [egg, egg.getBoundingClientRect()]));
  queue.append(...came.map((i) => eggs.find((egg) => egg.dataset.round === `${i}`)!));
  if (!still.matches)
    eggs.forEach((egg, i) => {
      const [from, to] = [was.get(egg)!, egg.getBoundingClientRect()];
      const [x, y] = [from.left - to.left, from.top - to.top];
      if (!x && !y) return;
      // Each one hops over the others, higher the further it goes.
      egg.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: `translate(${x / 2}px, ${y / 2 - 18 - Math.abs(x) / 9}px)`, offset: 0.45 }, { transform: "none" }], { duration: 520 + i * 25, easing: "cubic-bezier(.3,.7,.3,1)" });
    });
  const [table, board] = [rows(came), boards(came)];
  write("rows", table);
  write("boards", board);
  document.getElementById("said")!.textContent = `Shuffled. Your table now says ${table.first} for the first try and ${table.total} in total. ScoreRoost still says ${board.first} and ${board.total}.`;
};
