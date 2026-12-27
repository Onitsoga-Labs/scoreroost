import { egg } from "../../home/egg";
import { Rope, clamp, ride, stage, still } from "../../home/string";
import { AXIS, BEGIN, type Evening, TO, across, clock, eveningOf, heardOf, isRefused, saysOf } from "../evening";

/* One evening on /notifications. The visitor moves the start of quiet hours, sets the daily limit and takes the yes away. The rules in evening.ts say what rings. */

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const host = $("evening");
const [quiet, yes] = [$<HTMLInputElement>("quiet"), $<HTMLInputElement>("yes")];
const days = [...host.querySelectorAll<HTMLInputElement>('[name="a-day"]')];

let set: Evening = BEGIN;
let now = eveningOf(set);
const [phone, inbox] = [new Rope(), new Rope()];
let [left, high] = [0, 52]; // Where the plot starts, and the egg.
const you = { y: 0, v: 0 };
const at = (minute: number) => phone.u(left + ((phone.x1 - left) * (minute - AXIS[0])) / (AXIS[1] - AXIS[0]));
const seat = () => phone.u(phone.x0 + high * 0.54);

const { wake } = stage($("wires"), [phone, inbox], {
  layout(place, w, h) {
    left = place(host.querySelector(".plot")!).x;
    high = left > 60 ? 52 : 32;
    phone.set(0, w, h * 0.5);
    inbox.set(0, w, h * 0.8);
    phone.load([[seat(), 9 * clamp(w / 1000, 0.3)]]);
    phone.settle();
    you.y = phone.sag(seat());
  },
  frame: (dt) => ride(you, phone, seat(), dt),
  draw: (ctx) => egg(ctx, high, phone.px(seat()), phone.y0 + you.y, -1, { angle: phone.lean(seat()) }),
});

let later = 0;
let plucked = 0;
function change(next: Evening, delay: number) {
  const before = now;
  set = next;
  now = eveningOf(set);
  $("night").setAttribute("x", `${across(set.from)}%`);
  $("night").setAttribute("width", `${across(TO) - across(set.from)}%`);
  $("from").textContent = host.querySelector("output")!.textContent = clock(set.from);
  quiet.setAttribute("aria-valuetext", clock(set.from));
  const { big, small } = saysOf(set);
  $("big").textContent = big;
  $("small").textContent = small;

  const came: number[] = [];
  now.forEach(({ key, rings, says }, i) => {
    const row = host.querySelector(`[data-message="${key}"]`)!;
    row.querySelector("p")!.textContent = says;
    const is = isRefused(set) ? "stop" : rings === null ? "inbox" : "push";
    for (const sign of row.querySelectorAll<HTMLElement>(".is")) sign.hidden = sign.dataset.is !== is;
    // What was not saved reaches no inbox.
    host.querySelector(`[data-inbox="${key}"]`)!.toggleAttribute("hidden", isRefused(set));
    const mark = host.querySelector(`[data-ring="${key}"]`)!;
    mark.toggleAttribute("hidden", rings === null);
    if (rings === null) return;
    mark.setAttribute("x", `${across(rings)}%`);
    mark.querySelector("text")!.textContent = clock(rings);
    if (before[i]!.rings === rings) return;
    came.push(rings);
    if (!still.matches) mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
  });
  // Not again while the wire still swings: somebody who drags to and fro would add one blow to the other.
  if (came.length && performance.now() - plucked > 700) {
    plucked = performance.now();
    for (const ring of came) phone.pluck(at(ring), 8 / came.length, 0.03);
  }
  clearTimeout(later);
  later = window.setTimeout(() => ($("said").textContent = heardOf(set)), delay);
  wake();
}

const read = (): Evening => ({ from: Number(quiet.value), aDay: Number(days.find(({ checked }) => checked)!.value), yes: yes.checked });
quiet.oninput = () => change(read(), 700);
for (const input of [...days, yes]) input.onchange = () => change(read(), 300);
function reset() {
  quiet.value = quiet.defaultValue;
  for (const input of [...days, yes]) input.checked = input.defaultChecked;
}
$("reset").onclick = () => {
  reset();
  change(read(), 300);
};

reset(); // A browser that comes back to the page may have kept others.
for (const part of host.querySelectorAll<HTMLElement>(".start, .set")) part.hidden = false;
host.classList.add("on");
