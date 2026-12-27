import { onRound, results, strum } from "./home/round";
import { clamp, still } from "./home/string";

/* The home page in the browser: the round that a visitor plays, and the clock of the page.
   Without this script every word and every example is still there. What stands further down loads when the reader gets near. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = document.documentElement;
root.classList.add("live");

/* ---- What comes later ---- */

const soon = (id: string, load: () => Promise<unknown>) =>
  new IntersectionObserver(
    ([entry], watch) => {
      if (!entry!.isIntersecting) return;
      watch.disconnect();
      load().catch(() => $(id).classList.add("still")); // Offline, for example: the words stay, and nothing waits for the rest.
    },
    { rootMargin: "120% 0px" },
  ).observe($(id));
addEventListener("load", () => import("./home/near").catch(() => {})); // Without it, the parts further down keep the first score.
soon("crowd", () => import("./home/crowd"));
soon("counts", () => import("./home/rest"));
// The two play their cards when most of the table is in view. Without this line they lie there face up.
new IntersectionObserver(([entry], watch) => entry!.isIntersecting && ($("match").classList.add("in"), watch.disconnect()), { threshold: 0.6 }).observe(document.querySelector(".table")!);
let turn: typeof import("./home/midnight").turn | undefined;
soon("midnight", async () => {
  ({ turn } = await import("./home/midnight"));
  tell();
});
let ring: (() => void) | undefined;
soon("last", async () => {
  ring = (await import("./home/dawn")).dawn(results, onRound);
});

/* ---- The page is one night, and the scroll is its clock ---- */

const midnight = $("midnight");
const clock = $("clock");
/** Minutes after 21:00. */
const minuteOf = (time: string) => {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return ((hour + 3) % 24) * 60 + minute;
};
const timeOf = (minute: number) => {
  const now = (Math.floor(minute) + 21 * 60) % 1440;
  return `${`${Math.floor(now / 60)}`.padStart(2, "0")}:${`${now % 60}`.padStart(2, "0")}`;
};
/** While the midnight scene stands still: how far through it, and the time. */
const SCENE = [[0, "23:52"], [0.22, "23:59"], [0.3, "00:00"], [0.55, "00:08"], [0.63, "00:20"], [1, "00:26"]] as const;
const LAST = "06:12";
let marks: [y: number, minute: number][] = [];
let pinned = false;
function measure() {
  pinned = !still.matches && innerHeight >= 600;
  midnight.classList.toggle("pin", pinned);
  const top = (element: Element) => element.getBoundingClientRect().top + scrollY;
  marks = [...document.querySelectorAll<HTMLElement>("[data-at]")].map((one) => [top(one) - innerHeight * 0.45, minuteOf(one.dataset.at!)]);
  if (pinned) marks.push(...SCENE.map(([part, time]): [number, number] => [top(midnight) + part * (midnight.offsetHeight - innerHeight), minuteOf(time)]));
  else marks.push([top(midnight) - innerHeight * 0.45, minuteOf("00:20")]);
  marks.push([root.scrollHeight - innerHeight, minuteOf(LAST)]);
  marks = marks.sort((a, b) => a[1] - b[1]).filter(([y], i, all) => i === 0 || y > all[i - 1]![0]);
  marks[0]![0] = 0;
  tell();
}
function tell() {
  if (!marks.length) return; // Scrolled before the first measuring, which calls this too.
  const next = marks.findIndex(([y]) => y > scrollY);
  const [a, b] = next < 0 ? [marks.at(-1)!, marks.at(-1)!] : [marks[Math.max(0, next - 1)]!, marks[next]!];
  const minute = a[1] + (b[1] - a[1]) * clamp((scrollY - a[0]) / (b[0] - a[0] || 1));
  const time = timeOf(minute);
  if (clock.textContent !== time) clock.textContent = time;
  // Where nothing stands still, the scene is complete from the start.
  if (pinned) turn?.(minute, time);
  else turn?.(minuteOf("00:20"), "00:00");
}
let waits = false;
addEventListener(
  "scroll",
  () => {
    if (waits) return;
    waits = true;
    requestAnimationFrame(() => {
      waits = false;
      tell();
    });
  },
  { passive: true },
);
clock.parentElement!.hidden = false;
new ResizeObserver(measure).observe(document.body);
addEventListener("resize", measure);
still.addEventListener("change", measure);

/* ---- The wires in view answer the button ---- */

for (const button of document.querySelectorAll("main .deploy")) button.addEventListener("pointerenter", () => (button.closest(".first") ? strum() : ring?.()));
