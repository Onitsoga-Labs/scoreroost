import { egg } from "./egg";
import { type Move, after, dateOf, fresh, levelOf, says, weekdays } from "./rules";
import { Rope, clamp, ride, stage, still } from "./string";

/* Six things that count the same action. Four have a wire with eggs, energy has bars, and the webhooks have a log.
   The words change at once. The eggs follow, one line after the other. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = $("counts");
const all = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)];
let now = fresh();

const LEVELS = 8; // The scale of the points has this many levels, each as wide as the next.
const places = (n: number) => Array.from({ length: n }, (_, i) => (i + 0.5) / n);
const DAYS = places(8);
const STEPS = [0.2, 0.5, 0.8];
const onScale = (xp: number) => {
  const { level, from, next } = levelOf(xp);
  return Math.min(0.985, (level - 1 + (xp - from) / (next - from)) / LEVELS);
};
const MOST = 26; // Puzzles at the right end of the league.
const seat = (wins: number) => clamp(wins / MOST, 0, 1) * 0.96 + 0.02;

const lines = all(".wired").map((row) => ({ lane: row.querySelector<HTMLElement>(".lane")!, rope: new Rope(), a: 0, b: 1 }));
type Line = (typeof lines)[number];
const [streak, points, goals, league] = lines as [Line, Line, Line, Line];
let size = 28;
/** An egg that is new falls onto its wire. `y` is its height against the wire. */
const fresher = new Map<string, { y: number; v: number; wait: number }>();
const falls = (key: string, wait: number) => !still.matches && fresher.set(key, { y: -70, v: 0, wait });
const point = { u: onScale(now.xp), y: 0, v: 0 };
const mine = { u: seat(now.wins!), y: 0, v: 0 };
let slide = 0; // The days move one place to the left.

const at = ({ a, b }: Line, u: number) => a + (b - a) * u;
function load() {
  streak.rope.load(DAYS.filter((_, i) => now.days[i] === "done").map((u) => [at(streak, u), 1.1]));
  points.rope.load([[at(points, point.u), 4]]);
  goals.rope.load(STEPS.slice(0, now.quest).map((u) => [at(goals, u), 2.6]));
  league.rope.load([...now.others.map((wins) => [at(league, seat(wins)), 0.25] as const), ...(now.wins === null ? [] : [[at(league, mine.u), 3] as const])]);
}

const follow = (value: number, goal: number, dt: number) => (Math.abs(goal - value) < 0.001 ? goal : value + (goal - value) * (1 - Math.exp(-9 * dt)));
function frame(dt: number) {
  let busy = false;
  for (const [key, one] of fresher) {
    busy = true;
    if ((one.wait -= dt) > 0) continue;
    const [line, u] = key === "day" ? [streak, DAYS[7]!] : key === "seat" ? [league, mine.u] : [goals, STEPS[Number(key)]!];
    if (!ride(one, line.rope, at(line, u), dt, (speed) => line.rope.pluck(at(line, u), speed / 90)) && Math.abs(one.v) < 30) fresher.delete(key);
  }
  slide = Math.max(0, slide - dt / 0.36);
  const goal = onScale(now.xp);
  const place = seat(now.wins ?? 0);
  if (point.u !== goal || mine.u !== place) {
    point.u = follow(point.u, goal, dt);
    mine.u = follow(mine.u, place, dt);
    load();
    busy = true;
  }
  return busy || slide > 0;
}

function draw(ctx: CanvasRenderingContext2D, colors: { wire: string; ink: string }) {
  const put = (line: Line, u: number, high: number, which: number, key = "", more = {}) => {
    const spot = at(line, u);
    const falling = fresher.get(key);
    if (falling && falling.wait > 0) return;
    const { rope } = line;
    egg(ctx, high, rope.px(spot), falling ? rope.y0 + falling.y : rope.at(spot), which, { angle: rope.lean(spot) * 1.4, ...more });
  };
  /** A place that is still open, or a border between two levels: a short line across the wire. */
  const tick = (line: Line, u: number, up: number, down: number) => {
    const [x, y] = [line.rope.px(at(line, u)), line.rope.at(at(line, u))];
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - up);
    ctx.lineTo(x, y + down);
    ctx.stroke();
  };
  now.days.forEach((kind, i) => {
    const u = DAYS[i]! + slide ** 3 / 8;
    if (kind === "done") put(streak, u, size, i === 7 ? -1 : (now.day + i) % 12, i === 7 ? "day" : ""); // A day keeps its shell when it moves.
    else tick(streak, u, kind === "frozen" ? 12 : 5, kind === "frozen" ? 0 : 5);
  });
  for (let level = 1; level < LEVELS; level++) tick(points, level / LEVELS, 5, 5);
  put(points, point.u, size * 1.15, -1);
  STEPS.forEach((u, i) => (i < now.quest ? put(goals, u, size, -1, `${i}`) : tick(goals, u, 5, 5)));
  const seen: Record<number, number> = {};
  now.others
    .map((wins, i) => ({ wins, i, deep: (seen[wins] = (seen[wins] ?? -1) + 1) }))
    .sort((a, b) => b.deep - a.deep)
    .forEach(({ wins, i, deep }) => {
      const spot = at(league, seat(wins));
      const high = size * 0.72;
      egg(ctx, high, league.rope.px(spot) + (deep ? high * (deep % 2 ? 0.28 : -0.28) : 0), league.rope.at(spot) - deep * high * 0.3, i * 5, { deep });
    });
  if (now.wins !== null) put(league, mine.u, size * 1.1, -1, "seat");
}

const scene = stage(host, lines.map(({ rope }) => rope), {
  frame,
  draw,
  layout(place, w) {
    size = w < 700 ? 24 : 28;
    for (const line of lines) {
      const { x, y, w, h } = place(line.lane);
      line.rope.set(x, x + w, y + h);
      [line.a, line.b] = [0.02, 0.98];
    }
    load();
  },
});

const [days, said, bars, log] = [all("[data-days] span"), all(".says"), all(".bars i"), host.querySelector<HTMLElement>(".log")!];
function show() {
  said.forEach((line, i) => [line.children[0]!.textContent, line.children[1]!.textContent] = says(now)[i]!);
  weekdays(now).forEach((name, i) => {
    days[i]!.textContent = name;
    // What is no egg says in words why.
    days[i]!.dataset.kind = { done: "", frozen: "freeze", missed: "missed", "": i === 7 ? "today" : "" }[now.days[i]!];
  });
  bars.forEach((bar, i) => bar.classList.toggle("off", i >= now.energy));
  for (const { at, kind } of now.told) {
    const line = log.lastElementChild!.cloneNode(true) as HTMLElement;
    line.className = "";
    [line.children[0]!.textContent, line.children[1]!.textContent] = [at, kind];
    if (log.querySelector(".none")) log.replaceChildren();
    log.append(line);
    while (log.children.length > 3) log.firstElementChild!.remove();
    if (!still.matches) line.animate([{ opacity: 0, transform: "translateY(0.5rem)" }, { opacity: 1, transform: "none" }], { duration: 240, delay: 320, fill: "backwards" });
  }
  $("date").textContent = dateOf(now);
  $("moved").textContent = `${said.map((line, i) => `${all("h3")[i]!.textContent}: ${line.textContent}`).join(". ")}.${now.told.length ? ` Webhooks: ${now.told.map(({ kind }) => kind).join(", ")}.` : ""}`;
  $<HTMLButtonElement>("hint").disabled = now.xp === 0;
  load();
  scene.wake();
}

function go(move: Move) {
  const old = now;
  now = after(now, move);
  if (move === "puzzle") {
    if (old.days.at(-1) !== "done") falls("day", 0);
    if (now.quest > old.quest) falls(`${old.quest}`, 0.12);
    if (old.wins === null) {
      mine.u = seat(1);
      falls("seat", 0.18);
    }
    points.rope.pluck(at(points, point.u), 3);
  }
  if (move === "day") {
    fresher.clear();
    slide = still.matches ? 0 : 1;
    if (now.wins === null) mine.u = 0.02;
  }
  show();
}
$("controls").hidden = false;
for (const move of ["puzzle", "hint", "day"] as const) $(move).onclick = () => go(move);
show();
