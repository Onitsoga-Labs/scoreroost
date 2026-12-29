import { type ReactNode, createElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Routes, useLocation } from "react-router";

/* Movement that CSS cannot do alone. The lengths and curves are the tokens of style.css. State changes first, and the picture follows. */

type Time = "touch" | "turn" | "leave" | "move" | "trail" | "ring" | "fall";
const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
/** With less motion everything stands where it belongs, at once. */
export const still = () => token("far") === "0";
/** Moves a thing with a time from the tokens. With less motion it does nothing, so nobody may wait for its end. */
export function go(it: Element, frames: PropertyIndexedKeyframes, time: Time = "move", more: KeyframeAnimationOptions = {}) {
  if (still()) return;
  const [, size, unit, curve] = /^([\d.]+)(m?s)\s+(.*)$/s.exec(token(time))!;
  const easing = CSS.supports("transition-timing-function", curve!) ? curve! : "ease-out"; // An old browser has no linear().
  return it.animate(frames, { duration: Number(size) * (unit === "s" ? 1000 : 1), easing, fill: "backwards", ...more });
}
/** Runs `then` when a movement ends, or is stopped, or never began. */
const after = (run: Animation | undefined, then: () => void) => void (run ? run.finished.then(then, then) : then());

/** Lights a thing that changed. The light goes out by itself. */
export const light = (it: Element) => go(it, { backgroundColor: ["var(--egg-soft)", "var(--egg-soft)", "transparent"] }, "turn", { duration: 1400, easing: "ease-in", fill: "none" });
/** The wire was hit. It swings and comes to rest. */
export const ring = (wire: Element) => go(wire, { "--weight": ["9", "3"] }, "ring", { fill: "none" });
/** A new logo falls into its place. */
export const land = (it: Element) => go(it, { translate: ["0 -0.75rem", "0 0"], opacity: [0, 1] }, "fall");
/** One figure gives way to the next. `way` 1: the new one comes from below. */
export function roll(cell: Element, old: string, way: 1 | -1, delay: number) {
  cell.querySelector(".gone")?.remove();
  if (still()) return;
  const gone = Object.assign(document.createElement("span"), { className: "gone", textContent: old });
  go(cell.firstElementChild!, { translate: [`0 ${way * 100}%`, "0 0"], opacity: [0, 1] }, "move", { delay });
  cell.append(gone);
  after(go(gone, { translate: ["0 0", `0 ${way * -100}%`], opacity: [1, 0] }, "turn", { delay, fill: "both" }), () => gone.remove());
}

/**
 * The mark of what is chosen. It slides from the old place to the new one: its front edge goes first and its back edge follows (style.css).
 * `find` gives the chosen thing in the element around the mark. When only the size of things changes, the mark is in its place at once.
 */
export function useMark<T extends HTMLElement>(find: (group: HTMLElement) => HTMLElement | null) {
  const mark = useRef<T>(null);
  const last = useRef<HTMLElement>(null);
  const place = () => {
    const it = mark.current!;
    const chosen = find(it.parentElement!);
    const { offsetLeft: left = 0, offsetTop: top = 0, offsetWidth: width = 0, offsetHeight: height = 0 } = chosen ?? {};
    const jump = !last.current?.isConnected || last.current === chosen || !height;
    last.current = height ? chosen : null;
    if (jump) it.style.transition = "none";
    for (const [name, size] of Object.entries({ left, top, right: left + width, bottom: top + height })) it.style.setProperty(`--${name}`, `${size}px`);
    if (jump) (void it.offsetWidth, (it.style.transition = ""));
  };
  useLayoutEffect(place);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(place);
    watch.observe(mark.current!.parentElement!);
    return () => watch.disconnect(); // At the moment at which the mark goes. A later one would find none.
  }, []);
  return mark;
}

/** For the element around rows with keys, such as a `tbody`. A row that changed places slides there, and a new one fades in. The first look is still. */
export function useRows<T extends HTMLElement>() {
  const list = useRef<T>(null);
  const was = useRef<Map<HTMLElement, number>>(null);
  useLayoutEffect(() => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const old = was.current;
    const start = rows[0]?.offsetParent === list.current ? 0 : (list.current?.offsetTop ?? 0); // The list itself may have moved since.
    was.current = new Map(rows.map((row) => [row, row.offsetTop - start]));
    if (!old?.size) return;
    const stayed = [...old.keys()].filter((row) => was.current!.has(row));
    const same = rows.length === old.size && stayed.length === rows.length && rows.every((row, i) => row === stayed[i]);
    if (same) return; // The page around them moved, or a line grew.
    for (const row of rows) {
      if (!old.has(row)) go(row, { opacity: [0, 1] }, "turn");
      else {
        // A second change may come in the middle of the first one.
        const now = Number.parseFloat(getComputedStyle(row).translate.split(" ")[1] ?? "0") || 0;
        const from = old.get(row)! + now - was.current.get(row)!;
        for (const run of row.getAnimations()) if (run.id === "row") run.cancel();
        if (from) go(row, { translate: [`0 ${from}px`, "0 0"] }, "move", { id: "row" });
      }
    }
  });
  return list;
}

/* A dialog opens out of the button that asked for it, and goes back into it. The window grows, and the words keep their size. */
const WHOLE = "inset(-72px round 10px)"; // Its shadow is outside of it.
const between = (box: Element, from: HTMLElement | null) => {
  if (!from?.isConnected || from === document.body || from.id === "work") return;
  const [a, b] = [from.getBoundingClientRect(), box.getBoundingClientRect()];
  if (!a.width || !b.width) return;
  const inset = (own: number, small: number) => `${Math.max(0, (own - small) / 2)}px`;
  return { there: `${a.left + a.width / 2 - b.left - b.width / 2}px ${a.top + a.height / 2 - b.top - b.height / 2}px`, small: `inset(${inset(b.height, a.height)} ${inset(b.width, a.width)} round 6px)` };
};
export function openFrom(dialog: HTMLDialogElement, from: HTMLElement | null) {
  for (const run of dialog.getAnimations()) run.cancel(); // Its place is measured without them.
  const way = between(dialog, from);
  go(dialog, way ? { translate: [way.there, "0 0"], clipPath: [way.small, WHOLE] } : { translate: ["0 0.5rem", "0 0"], opacity: [0, 1] });
  if (way) go(dialog.firstElementChild!, { opacity: [0, 1] }, "turn", { delay: 90 });
}
/** Call it while the dialog still stands. The page goes on at once, and a picture of the dialog goes back into the button. */
export function closeTo(dialog: HTMLDialogElement, from: HTMLElement | null) {
  if (still() || !dialog.open) return;
  const { left, top, width, height } = dialog.getBoundingClientRect();
  const copy = dialog.cloneNode(true) as HTMLDialogElement;
  queueMicrotask(() => {
    if (dialog.isConnected) return; // React only tried it out.
    const shade = Object.assign(document.createElement("div"), { className: "shade", inert: true });
    for (const it of [copy, ...copy.querySelectorAll("[id], [name]")]) (it.removeAttribute("id"), it.removeAttribute("name"));
    Object.assign(copy.style, { position: "fixed", margin: "0", left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    shade.append(copy);
    document.body.append(shade);
    const way = between(copy, from);
    if (way) go(copy, { translate: ["0 0", way.there], clipPath: [WHOLE, way.small] }, "turn", { fill: "both" });
    after(go(shade, { opacity: [1, 0] }, "turn", { fill: "both" }), () => shade.remove());
    setTimeout(() => shade.remove(), 1000); // A page that draws nothing ends no movement, and "/" waits until no dialog is open.
  });
}

/** A new key goes to its line in the list, and only its first 12 characters arrive: that is all we keep of it to look at. `done` takes the key away. */
export function keyToList(box: HTMLElement, done: () => void) {
  const key = box.querySelector("pre");
  const start = key?.textContent?.slice(0, 12);
  const from = key?.getBoundingClientRect();
  flushSync(done);
  const there = start && [...document.querySelectorAll("td code")].find((it) => it.textContent === start);
  if (!there || !from || still()) return;
  const to = there.getBoundingClientRect();
  const flying = Object.assign(document.createElement("code"), { className: "flying", textContent: start, ariaHidden: "true" });
  Object.assign(flying.style, { left: `${to.left}px`, top: `${to.top}px` });
  document.body.append(flying);
  go(there, { opacity: [0, 0] }, "move");
  after(go(flying, { translate: [`${from.left + 16 - to.left}px ${from.top + 16 - to.top}px`, "0 0"] }), () => (flying.remove(), light(there.closest("tr")!)));
}

/* From page to page. The name that was pressed becomes the title of the next page. */
let pressed: HTMLElement | undefined;
const name = (it: HTMLElement | undefined, is: string) => it && (it.style.viewTransitionName = is);
/** The page changes at once in a browser without view transitions, and with less motion. A second change ends the first movement. */
function turnPage(show: () => void) {
  if (!document.startViewTransition || still()) return show();
  const link = pressed;
  name(link, "title");
  let begun = false;
  const turn = document.startViewTransition(() => {
    begun = true;
    name(link, "");
    flushSync(show);
    const title = link && document.querySelector<HTMLElement>(".title h1");
    if (!title) return;
    name(title, "title");
    void turn.finished.finally(() => name(title, ""));
  });
  setTimeout(() => begun || turn.skipTransition(), 100); // The browser takes a picture of the old page first. When that is slow, the page goes on without it.
  turn.ready.catch(() => {}); // It was skipped, for example in a tab that nobody sees. The page is there all the same.
}
/** Remembers which name was pressed, for as long as a page needs to change. */
function watchNames() {
  const press = (e: MouseEvent) => {
    const link = (pressed = (e.target as Element).closest?.<HTMLElement>("a.whole") ?? undefined);
    if (link) setTimeout(() => pressed === link && (pressed = undefined), 100);
  };
  document.addEventListener("click", press, true);
  return () => document.removeEventListener("click", press, true);
}
/** The routes. Another page comes with a movement, and never waits for one. The same page with another # or ? just changes. */
export function Pages({ children }: { children: ReactNode }) {
  const next = useLocation();
  const [here, setHere] = useState(next);
  const wanted = useRef(next);
  useLayoutEffect(() => {
    if (wanted.current === next) return;
    const other = wanted.current.pathname !== next.pathname && !next.state?.view; // From view to view only the view moves (views.css).
    wanted.current = next;
    const show = () => setHere(wanted.current); // The last address wins, also when two came fast.
    if (other) turnPage(show);
    else show();
  }, [next]);
  useEffect(watchNames, []);
  return createElement(Routes, { location: here }, children);
}
