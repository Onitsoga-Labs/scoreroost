import { nearest } from "./find";

/* Puts the pages first whose address comes near the one that was asked for. It looks at the address and at the list on the page, and asks nobody. */

let asked = location.pathname;
try {
  asked = decodeURIComponent(asked);
} catch {} // A broken address is shown as it came.

const pages = new Map([...document.querySelectorAll<HTMLAnchorElement>("nav a")].map((link) => [link.getAttribute("href")!, link.textContent!]));
const near = nearest(asked, [...pages.keys()]);
const address = Object.assign(document.createElement("code"), { textContent: asked.length > 120 ? `${asked.slice(0, 119)}…` : asked });
document.getElementById("lost-words")!.replaceChildren("There is no page at ", address, near.length ? `. ${near.length === 1 ? "This one comes" : "These come"} nearest.` : ", and none of ours comes near it. Every page is in this list.");

const list = document.getElementById("lost-near")!;
list.hidden = !near.length;
list.append(
  ...near.map((path) => {
    const link = Object.assign(document.createElement("a"), { href: path });
    link.append(Object.assign(document.createElement("b"), { textContent: pages.get(path)! }), Object.assign(document.createElement("code"), { textContent: path }));
    const item = document.createElement("li");
    item.append(link);
    return item;
  }),
);
