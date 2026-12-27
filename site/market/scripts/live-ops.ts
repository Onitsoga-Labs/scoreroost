import { egg } from "../../home/egg";
import { Rope, out, stage } from "../../home/string";
import { START, countInWords, countsOf, crowdOf, kindOf, resultOf, valueText } from "../trial";

/* The A/B test on /live-ops. Two sliders set how many players it had and how many of them finished a level with B. The result comes from worker/verdict.ts. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = $("trial");
const [players, share] = [$<HTMLInputElement>("players"), $<HTMLInputElement>("share")];

let trial = { ...START };
/** The eggs from `from` to `to` moved last, and `t` goes from 0 to 1. `drop`: they came in. */
const lanes = (["a", "b"] as const).map((key, at) => ({ key, at, rope: new Rope(), place: host.querySelector(`[data-lane="${key}"]`)!, box: { x: 0, y: 0, w: 1, h: 1 }, from: 0, to: 0, t: 1, drop: false }));
const load = () => {
  for (const { rope } of lanes) rope.load(Array.from({ length: 20 }, (_, i) => [(i + 0.5) / 20, (3 + trial.players / 110) / 20] as const));
};

const { wake } = stage(host, lanes.map(({ rope }) => rope), {
  layout(place) {
    for (const lane of lanes) {
      lane.box = place(lane.place);
      const { x, y, w, h } = lane.box;
      lane.rope.set(x, x + w, y + h);
    }
    load();
    for (const { rope } of lanes) rope.settle();
  },
  frame(dt) {
    for (const lane of lanes) lane.t = Math.min(1, lane.t + dt / 0.2);
    return lanes.some(({ t }) => t < 1);
  },
  draw(ctx) {
    const counts = countsOf(trial);
    for (const { at, rope, box, from, to, t, drop } of lanes) {
      const { seen, did } = counts[at]!;
      const crowd = crowdOf(seen, box.w, box.h);
      // From the back row to the front one.
      for (let row = crowd.rows - 1; row >= 0; row--)
        for (let i = row; i < seen; i += crowd.rows) {
          const [x, y] = crowd.at(i);
          const over = i < from || i >= to ? 0 : drop ? 20 * (1 - out(t)) : 6 * Math.sin(Math.PI * t);
          egg(ctx, crowd.high, box.x + x, rope.y0 + rope.sag(x / box.w) + y - over, i < did ? -1 : (i * 5) % 12);
        }
    }
  },
});

let later = 0;
let plucked = 0;
function write(delay: number) {
  const counts = countsOf(trial);
  const result = resultOf(trial);
  for (const { key, at } of lanes) $(`count-${key}`).textContent = countInWords(counts[at]!);
  $("result").textContent = result;
  host.querySelector('output[for="players"]')!.textContent = `${trial.players}`;
  host.querySelector('output[for="share"]')!.textContent = `${trial.share}%`;
  players.setAttribute("aria-valuetext", valueText.players(trial.players));
  share.setAttribute("aria-valuetext", valueText.share(trial.share));
  clearTimeout(later);
  later = window.setTimeout(() => ($("said").textContent = `A: ${counts[0].did} of ${counts[0].seen}. B: ${counts[1].did} of ${counts[1].seen}. ${result}`), delay);
}

players.oninput = share.oninput = () => {
  const [before, was] = [trial, countsOf(trial)];
  trial = { players: Number(players.value), share: Number(share.value) };
  const now = countsOf(trial);
  const drop = trial.players !== before.players;
  for (const lane of lanes) {
    const { seen, did } = now[lane.at]!;
    const [from, to] = drop ? [was[lane.at]!.seen, seen] : [Math.min(did, was[lane.at]!.did), Math.max(did, was[lane.at]!.did)];
    Object.assign(lane, { from, to: drop ? to : Math.min(to, from + 24), t: to > from ? 0 : 1, drop });
  }
  load();
  // Not again while the string still swings: somebody who drags to and fro would add one blow to the other, until the eggs cover the text.
  if (kindOf(trial) !== kindOf(before) && performance.now() - plucked > 700) {
    plucked = performance.now();
    lanes[1]!.rope.pluck(0.5, 9, 0.08);
  }
  write(500);
  wake();
};

for (const input of [players, share]) input.value = input.defaultValue; // A browser that comes back to the page may have kept others.
host.querySelector<HTMLElement>(".set")!.hidden = false;
host.classList.add("on");
