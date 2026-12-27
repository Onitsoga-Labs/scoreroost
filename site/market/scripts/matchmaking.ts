import { aside, egg } from "../../home/egg";
import { Rope, clamp, ride, stage, still } from "../../home/string";
import { BEGIN, type Language, type Match, OTHERS, PLAYED, RANGE, matchOf, ratedOf, reachOf, saysOf, searching } from "../waiting-line";

/* The waiting line of /matchmaking: the visitor's rating is a slider, and the lit part of the wire is how far the search has come. Further down, two ratings and a result. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const SPEED = 6; // Seconds of the search in one second here.

/** For a screen reader, once the visitor stops. */
function teller(id: string) {
  let later = 0;
  return (text: string) => {
    clearTimeout(later);
    later = window.setTimeout(() => ($(id).textContent = text), 500);
  };
}

/* ---- The line ---- */
const host = document.querySelector<HTMLElement>(".open")!;
const [lane, slider, languages, tag] = [$("lane"), $<HTMLInputElement>("rating"), $<HTMLFieldSetElement>("languages"), $("me")];
const names = [...lane.querySelectorAll("[data-rating]")];
const rope = new Rope();
const birds = OTHERS.map((one, i) => ({ ...one, which: i * 2 + 1, y: 0, v: 0 }));
const me = { y: 0, v: 0 };
const mine = { ...BEGIN };
let found = matchOf(mine);
let time = found.after; // How long the search has run. The first look is its end.
let done = true;

const along = (rating: number) => (rating - RANGE.least) / (RANGE.most - RANGE.least);
const load = () => rope.load([[along(mine.rating), 9 * clamp(rope.x1 / 900, 0.5)], ...birds.map(({ rating }) => [along(rating), 3] as const)]);
const tell = teller("said");

function write() {
  const { big, small } = done ? saysOf(mine, found) : searching(mine, Math.floor(time));
  if ($("big").textContent !== big) $("big").textContent = big;
  if ($("small").textContent !== small) $("small").textContent = small;
  for (const name of names) name.classList.toggle("met", done && name.getAttribute("data-rating") === `${found.rating}`);
  if (done) tell(`${big}. ${small}`);
}

const { wake } = stage(host, [rope], {
  layout(place) {
    const { x, y, w, h } = place(lane);
    rope.set(x, x + w, y + h);
    load();
    rope.settle();
    for (const one of birds) one.y = rope.sag(along(one.rating));
    me.y = rope.sag(along(mine.rating));
  },
  frame(dt) {
    let busy = false;
    if (!done) {
      busy = true;
      time = still.matches ? found.after : Math.min(found.after, time + dt * SPEED);
      if (time === found.after) {
        done = true;
        for (const rating of [found.rating, mine.rating]) rope.pluck(along(rating), -8, 0.04); // Both hop.
      }
      write();
    }
    for (const one of birds) busy = ride(one, rope, along(one.rating), dt) || busy;
    return ride(me, rope, along(mine.rating), dt) || busy;
  },
  draw(ctx, colors) {
    const [from, to] = [-1, 1].map((way) => along(mine.rating + way * reachOf(time))) as [number, number];
    ctx.strokeStyle = colors.shine;
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = 0; i <= 60; i++) {
      const u = clamp(from) + ((clamp(to) - clamp(from)) * i) / 60;
      ctx.lineTo(rope.px(u), rope.at(u));
    }
    ctx.stroke();
    // A post where the search ends, unless that is past the end of the wire.
    ctx.lineWidth = 2;
    for (const u of [from, to]) {
      if (u < 0 || u > 1) continue;
      ctx.beginPath();
      ctx.moveTo(rope.px(u), rope.at(u) - 12);
      ctx.lineTo(rope.px(u), rope.at(u) + 9);
      ctx.stroke();
    }
    const x = rope.px(along(mine.rating));
    for (const { rating, language, which, y } of birds) {
      const u = along(rating);
      // Who wants another language stands in the shade.
      egg(ctx, 30, rope.px(u) + aside((rope.px(u) - x) / 24, 44), rope.y0 + y, which, { angle: rope.lean(u), deep: language === mine.language ? 0 : 2 });
    }
    egg(ctx, 44, x, rope.y0 + me.y, -1, { angle: rope.lean(along(mine.rating)) * 0.6 });
  },
});

function search() {
  mine.rating = Number(slider.value);
  mine.language = languages.querySelector<HTMLInputElement>(":checked")!.value as Language;
  found = matchOf(mine);
  [time, done] = [0, false];
  tag.textContent = `You ${mine.rating}`;
  tag.setAttribute("x", `${100 * along(mine.rating)}%`);
  load();
  write();
  wake();
}
slider.oninput = languages.onchange = search;

/* ---- Two ratings ---- */
const [you, them, came] = [$<HTMLInputElement>("you"), $<HTMLInputElement>("them"), $<HTMLFieldSetElement>("came")];
const tellRated = teller("rated");
function rate() {
  const match: Match = { you: Number(you.value), them: Number(them.value), came: Number(came.querySelector<HTMLInputElement>(":checked")!.value) };
  const said = ratedOf(match);
  for (const who of ["you", "them"] as const) {
    document.querySelector(`output[for="${who}"]`)!.textContent = `${match[who]}`;
    $(`${who}-change`).textContent = said[who].change;
    $(`${who}-line`).textContent = said[who].line;
  }
  $("odds").textContent = said.odds;
  tellRated(`You: ${said.you.change}. They: ${said.them.change}.`);
}
you.oninput = them.oninput = came.onchange = rate;

// A browser may keep what an earlier visit chose.
slider.value = `${BEGIN.rating}`;
[you.value, them.value] = [`${PLAYED.you}`, `${PLAYED.them}`];
languages.querySelector<HTMLInputElement>(`[value="${BEGIN.language}"]`)!.checked = true;
came.querySelector<HTMLInputElement>(`[value="${PLAYED.came}"]`)!.checked = true;
for (const one of [slider, languages, $("how"), $("try"), came, ...document.querySelectorAll<HTMLElement>(".elo .peg")]) one.hidden = false;
$("case").hidden = true; // The controls say it now.
host.classList.add("on");
