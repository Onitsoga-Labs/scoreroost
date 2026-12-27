import { nth } from "../../demo";
import { egg } from "../../home/egg";
import { Rope, clamp, stage, still, token } from "../../home/string";
import { CHEAT, CLEVER, type Level, type Sent, answer, secondsOf, seen, stopped, why } from "../gates";

/* A fake score jumps along the wire, through each hoop that lets it, and into the net of the one that does not. Then: one hidden player from two sides. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [hoops, form, score, seconds, verdict] = [$("hoops"), $<HTMLFormElement>("try"), $<HTMLInputElement>("score"), $<HTMLInputElement>("seconds"), document.querySelector<HTMLElement>(".verdict")!];
const labels = [...hoops.querySelectorAll("li")];
const rope = new Rope();
const AT = [10, 30, 50, 70]; // The hoops, in percent of the width. The eggs land in the middle between two.
const BOARD = 86;
const FAST = 41; // Percent in a second.
const hoop = AT.map(() => ({ lit: 0, net: 0, bang: 0 }));

hoops.querySelector("svg")!.remove();
form.hidden = $("hidden").hidden = false;

const read = (): Sent => ({ score: Number(score.value), seconds: Number(seconds.value), code: !!new FormData(form).get("code") });
form.reset(); // A browser can bring back what stood in the fields before a reload.
let sent = read();
let no = stopped(sent);
let [w, high, ring] = [1, 34, 44];
/** Beside the net, and never outside the window. */
const beside = (gate: number) => Math.max((55 * high) / w, AT[gate]! - (95 * high) / w);
/** Its place in percent, its height over the wire, and what it does: it waits, jumps, falls after a net, or stands. */
let one = { x: 0, up: 0, v: 0, is: "stands" as "waits" | "jumps" | "falls" | "stands", hops: 0 };
const mark = () =>
  labels.slice(0, 4).forEach((label, i) => {
    const is = no?.gate === i && hoop[i]!.net > 0.5 ? "shut" : hoop[i]!.lit > 0.5 ? "passed" : "";
    if (label.dataset.is !== is) label.dataset.is = is;
  });
const done = () => hoop.forEach((it, i) => Object.assign(it, { lit: Number(!no || i < no.gate), net: Number(no?.gate === i), bang: 0 }));

function tell() {
  const says = answer(sent);
  verdict.toggleAttribute("data-old", false);
  $("why").textContent = why(sent);
  const pre = $("answer");
  const last = no?.reason ?? "counted";
  const b = document.createElement("b");
  if (!no) b.className = "good";
  b.textContent = `"${last}"`;
  const [before, after] = `{ ${Object.entries(says).map(([name, value]) => `"${name}": "${value}"`).join(", ")} }`.split(`"${last}"`);
  pre.replaceChildren(before!, b, after!);
  for (const line of verdict.querySelectorAll<HTMLElement>("[data-reason]")) line.hidden = line.dataset.reason !== (no?.reason ?? "");
}
function stand() {
  one.is = "stands";
  one.up = one.v = 0;
  done();
  mark();
  tell();
}

const scene = stage(hoops, [rope], {
  layout(_, wide, tall) {
    w = wide;
    high = clamp(w / 26, 25, 40);
    ring = high * 1.35;
    rope.set(-40, w + 40, tall * 0.82);
    if (one.is === "stands") {
      one.x = no ? beside(no.gate) : BOARD;
      done();
      mark();
      rope.load([[rope.u((w * one.x) / 100), 6]]);
      rope.settle();
    }
  },
  frame(dt) {
    let busy = false;
    for (const it of hoop) if (it.bang > 0.01) (it.bang *= Math.exp(-dt * 5)), (busy = true);
    if (one.is === "waits" || one.is === "stands") return busy;
    if (still.matches || dt > 1) {
      one.x = no ? beside(no.gate) : BOARD;
      stand();
      return false;
    }
    const heavy = () => rope.load([[rope.u((w * one.x) / 100), 6]]);
    if (one.is === "jumps") {
      const wall = no ? AT[no.gate]! - (62 * high) / w : 999;
      one.x += FAST * dt;
      hoop.forEach((it, i) => {
        if (i !== no?.gate && one.x >= AT[i]! && it.lit < 1) Object.assign(it, { lit: 1, bang: 1 });
      });
      // The net closes as it comes near.
      if (no) hoop[no.gate]!.net = clamp((one.x - AT[no.gate]! + 9) / 6);
      const hop = Math.floor(one.x / 20);
      const [from, long, tall] = hop < 4 ? [hop * 20, 20, 0.95] : [80, BOARD - 80, 0.45];
      const part = clamp((one.x - from) / long);
      one.up = -4 * part * (1 - part) * high * tall;
      if (hop > one.hops) {
        one.hops = hop;
        rope.pluck(rope.u((w * hop * 20) / 100), 7);
      }
      if (one.x >= wall) {
        Object.assign(one, { is: "falls", x: wall, v: -90 });
        hoop[no!.gate]!.net = 1;
        hoop[no!.gate]!.bang = 1.6;
      } else if (!no && one.x >= BOARD) {
        one.x = BOARD;
        rope.pluck(rope.u((w * BOARD) / 100), 9);
        heavy();
        stand();
      }
      mark();
      return true;
    }
    // It falls back from the net and comes to rest.
    one.x += (beside(no!.gate) - one.x) * (1 - Math.exp(-dt * 6));
    one.v += 1500 * dt;
    one.up += one.v * dt;
    if (one.up > 0) {
      one.up = 0;
      if (one.v > 120) rope.pluck(rope.u((w * one.x) / 100), one.v / 45);
      one.v *= -0.35;
      if (Math.abs(one.v) < 60) {
        heavy();
        stand();
      }
    }
    return true;
  },
  draw(ctx, colors) {
    const [bad, blue] = [token("--bad"), colors.egg];
    const half = (i: number, front: boolean) => {
      const { lit, net, bang } = hoop[i]!;
      const x = (w * AT[i]!) / 100;
      const u = rope.u(x);
      ctx.save();
      ctx.translate(x, rope.at(u));
      ctx.rotate(rope.lean(u) + Math.sin(bang * 9) * bang * 0.09);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = net > 0.5 ? bad : lit ? blue : colors.wire;
      ctx.beginPath();
      ctx.ellipse(0, -ring, ring * 0.32, ring, 0, front ? -Math.PI / 2 : Math.PI / 2, front ? Math.PI / 2 : 1.5 * Math.PI);
      ctx.stroke();
      if (!front && net > 0) {
        // The net: threads from one side of the hoop to the other.
        ctx.beginPath();
        ctx.ellipse(0, -ring, ring * 0.32, ring, 0, 0, 7);
        ctx.clip();
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = -8; k <= 8; k++) {
          const y = -ring + (k * ring) / 5;
          const reach = ring * 0.4 * net;
          ctx.moveTo(-ring * 0.4, y);
          ctx.lineTo(-ring * 0.4 + 2 * reach, y + 1.2 * reach);
          ctx.moveTo(ring * 0.4, y);
          ctx.lineTo(ring * 0.4 - 2 * reach, y + 1.2 * reach);
        }
        ctx.stroke();
      }
      ctx.restore();
    };
    AT.forEach((_, i) => half(i, false));
    [91, 94.2, 97.4].forEach((x, i) => {
      const at = (w * x) / 100;
      egg(ctx, high * 0.8, at, rope.at(rope.u(at)), i + 3, { angle: rope.lean(rope.u(at)) });
    });
    const x = (w * one.x) / 100;
    egg(ctx, high, x, rope.at(rope.u(x)) + one.up, -1, { angle: rope.lean(rope.u(x)) + clamp(-one.v / 900, -0.2, 0.2) * Number(one.is === "falls") + Number(one.is === "jumps") * 0.12 });
    AT.forEach((_, i) => half(i, true));
  },
});

let inView = true;
/** Nobody sees the jump, so the answer does not wait for it. */
function skip() {
  if (inView || (one.is !== "jumps" && one.is !== "falls")) return;
  one.x = no ? beside(no.gate) : BOARD;
  rope.load([[rope.u((w * one.x) / 100), 6]]);
  stand();
}
new IntersectionObserver(([entry]) => {
  inView = entry!.isIntersecting;
  skip();
}).observe(hoops);

function send() {
  sent = read();
  no = stopped(sent);
  one = { x: 0, up: 0, v: 0, is: "jumps", hops: 0 };
  hoop.forEach((it) => Object.assign(it, { lit: 0, net: 0, bang: 0 }));
  verdict.toggleAttribute("data-old", true);
  rope.load([]);
  mark();
  scene.wake();
  skip();
}
function outputs() {
  $("score-says").textContent = `${score.value} points`;
  $("seconds-says").textContent = secondsOf(Number(seconds.value));
}
/** Another score is not sent yet: it waits at the start. */
form.oninput = () => {
  outputs();
  if (one.is === "waits") return;
  no = null;
  one = { x: 2.5, up: 0, v: 0, is: "waits", hops: 0 };
  hoop.forEach((it) => Object.assign(it, { lit: 0, net: 0, bang: 0 }));
  verdict.toggleAttribute("data-old", true);
  mark();
  scene.wake();
};
form.onsubmit = (event) => {
  event.preventDefault();
  send();
};
$("clever").onclick = () => {
  score.value = `${CLEVER.score}`;
  seconds.value = `${CLEVER.seconds}`;
  form.querySelector<HTMLInputElement>('[value="yes"]')!.checked = true;
  outputs();
  send();
};
outputs();

/* One hidden player. Who is left on the wire moves to the new place, and the others keep theirs. */
const hide = $<HTMLFormElement>("hidden");
const them = document.querySelector("#self h3")!.textContent!.replace(/^What | sees$/g, "");
const SAYS: Record<Level, [string, string]> = {
  nobody: [`${them} is 3rd of 8.`, "3rd of 8."],
  public: ["The board still says 8 players, and 3rd place is missing.", "3rd of 8, same as before."],
  everyone: ["The board says 7 players, and someone else is 3rd.", "3rd of 8, same as before."],
};
hide.onchange = () => {
  const from = new FormData(hide).get("from") as Level;
  const lines = [...document.querySelectorAll<HTMLElement>("#everybody li")];
  const was = lines.map((line) => line.getBoundingClientRect().left);
  const { list } = seen(from).everybody;
  for (const line of lines) {
    const found = list.find(({ i }) => i === Number(line.dataset.who));
    if (found) line.querySelector("b")!.textContent = nth(found.place);
    const cheat = Number(line.dataset.who) === CHEAT;
    line.className = cheat ? `them${from === "public" ? " hole" : from === "everyone" ? " gone" : ""}` : "";
    line.ariaHidden = cheat && from !== "nobody" ? "true" : null;
  }
  if (!still.matches)
    lines.forEach((line, i) => {
      const by = was[i]! - line.getBoundingClientRect().left;
      if (Math.abs(by) > 1) line.animate([{ transform: `translateX(${by}px)` }, { transform: `translate(${by / 2}px, -14px)`, offset: 0.45 }, { transform: "none" }], { duration: 380 + i * 45, easing: "cubic-bezier(.3,.7,.3,1)" });
    });
  const [all, own] = SAYS[from];
  document.querySelector("#everybody > p")!.textContent = all;
  document.querySelector("#self > p")!.textContent = own;
  $("said").textContent = `Everyone else: ${all} ${them}: ${own}`;
};
hide.reset();
