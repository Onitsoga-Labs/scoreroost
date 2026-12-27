import { type Said, type Size, card } from "./cards";

/** Draws a card of scorecard.tsx again: where the egg stands, and each word. */
export function redraw(shot: Element, said: Said) {
  const drawn = card(shot.getAttribute("data-size") as Size, said);
  shot.querySelector(".stands")!.setAttribute("transform", drawn.stands);
  shot.querySelectorAll("text").forEach((text, i) => {
    const { text: value, size } = drawn.words[i]!;
    if (text.textContent !== value) text.textContent = value;
    text.setAttribute("font-size", `${size}`);
  });
}
