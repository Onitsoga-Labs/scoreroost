import { type PointerEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { DAY, HOUR, MINUTE } from "../worker/app-object/day";
import type { EventLine } from "../worker/contract";
import { useApp } from "./app";
import { Did, codesOf, nobodyOf, partsOf, sentByGame } from "./events";
import "./live.css";
import { still } from "./motion";
import { Button, Go, Named, Stage, State, When, lastCame, since } from "./ui";

/*
 * The last events of an app on one wire of time. One egg is one event, and right is now. What was refused hangs under the wire as an outline.
 * A canvas: a hundred eggs are one draw here. It draws each frame only while something falls or swings, and else just often enough for the time to pass.
 */

/** How long the wire can be, and into how many parts its scale is cut. */
const SPANS = [
  { ms: MINUTE, says: "minute", parts: 4, each: (n: number) => `${n * 15} s` },
  { ms: 5 * MINUTE, says: "5 minutes", parts: 5, each: (n: number) => `${n} min` },
  { ms: 15 * MINUTE, says: "15 minutes", parts: 3, each: (n: number) => `${n * 5} min` },
  { ms: HOUR, says: "hour", parts: 4, each: (n: number) => `${n * 15} min` },
  { ms: 6 * HOUR, says: "6 hours", parts: 6, each: (n: number) => `${n} h` },
  { ms: DAY, says: "24 hours", parts: 4, each: (n: number) => `${n * 6} h` },
  { ms: 3 * DAY, says: "3 days", parts: 3, each: (n: number) => `${n} d` },
  { ms: 7 * DAY, says: "7 days", parts: 7, each: (n: number) => `${n} d` },
] as const;
/**
 * Which span fits these times, the newest first: most of them are on the wire, and a quiet app shows all that it has.
 * `before` is the span of now. The wire gets shorter only when there is room to spare, so that it does not go to and fro.
 */
export function spanOf(times: number[], now: number, before?: number) {
  const age = now - (times.slice(0, Math.max(8, Math.ceil(times.length * 0.6))).at(-1) ?? now);
  const least = times.length < 60 ? 1 : 0; // One minute is only for an app that would fill it.
  const at = SPANS.findIndex(({ ms }) => age <= ms);
  const fit = Math.max(least, at < 0 ? SPANS.length - 1 : at);
  return before !== undefined && fit < before && age > SPANS[fit]!.ms * 0.7 ? fit + 1 : fit;
}
/** When each new event is let onto the wire: as far apart as they came, but all of them before the next read. The oldest is first. */
export function spread(times: number[], room: number) {
  const range = times.at(-1)! - times[0]!;
  return times.map((time) => (time - times[0]!) * Math.min(1, room / Math.max(range, 1)));
}

/** The events that are on the wire. The first ones are just there. Later ones come one after another, and `fell` keeps the moment of each. */
function useStream(all: EventLine[] | undefined, held: boolean, waited: boolean) {
  const [top, setTop] = useState(waited ? -1 : undefined); // The newest one on the wire.
  const newest = all?.[0]?.id ?? -1;
  if (all && (top === undefined || newest < top)) setTop(newest); // Lower: a test app began again.
  const reached = useRef(-1);
  if (top !== undefined) reached.current = top;
  const fell = useRef(new Map<number, number>());
  useEffect(() => {
    if (held || !all) return;
    const fresh = all.filter(({ id }) => id > reached.current).reverse();
    if (!fresh.length) return;
    if (still()) return setTop(fresh.at(-1)!.id);
    const waits = spread(fresh.map(({ received_at }) => Date.parse(received_at)), 3400);
    const timers = fresh.map(({ id }, i) => setTimeout(() => (fell.current.set(id, performance.now()), setTop(id)), waits[i]));
    return () => timers.forEach(clearTimeout);
  }, [all, held]);
  return { on: all?.filter(({ id }) => id <= (top ?? newest)) ?? [], fell: fell.current };
}

type Scene = { waiting: boolean; on: EventLine[]; fell: Map<number, number>; look?: EventLine; span: number; first?: number; now: () => number; held: boolean };
/** The first event of an app stands large in the middle for a while. Then it goes to its place in time. */
const GRAND = { fall: 480, stay: 3400, go: 800 };
const FALL = 320;
const SWING = 1700;

/** One egg on a small canvas of its own, so that its light is drawn once. The shape and the light are --egg-shape and --egg-round. */
function sprite(w: number, h: number, dpr: number, colors: string[]) {
  const it = document.createElement("canvas");
  [it.width, it.height] = [Math.ceil((w + 4) * dpr), Math.ceil((h + 4) * dpr)];
  const pen = it.getContext("2d")!;
  pen.scale(dpr, dpr);
  pen.translate(2, 2);
  egg(pen, w, h);
  if (colors.length === 1) {
    pen.strokeStyle = colors[0]!;
    pen.lineWidth = 1.5;
    pen.stroke();
  } else {
    const light = pen.createRadialGradient(w * 0.64, h * 0.2, 0, w * 0.64, h * 0.2, h * 0.95);
    [0, 0.46, 1].forEach((at, i) => light.addColorStop(at, colors[i]!));
    pen.fillStyle = light;
    pen.fill();
  }
  return it;
}
function egg(pen: CanvasRenderingContext2D, w: number, h: number) {
  pen.beginPath();
  pen.ellipse(w / 2, h * 0.58, w / 2, h * 0.58, 0, Math.PI, 2 * Math.PI);
  pen.ellipse(w / 2, h * 0.58, w / 2, h * 0.42, 0, 0, Math.PI);
  pen.closePath();
}

const PAD = { left: 14, right: 30 };
function paint(canvas: HTMLCanvasElement, scene: RefObject<Scene>) {
  const pen = canvas.getContext("2d")!;
  const look = getComputedStyle(canvas);
  const color = (name: string) => look.getPropertyValue(`--${name}`).trim();
  const [wire, hair, blue, ink] = ["wire", "hair", "egg", "ink"].map(color) as [string, string, string, string];
  let [W, H, dpr, w, tall] = [0, 0, 1, 0, 0];
  let eggs: Record<"shell" | "blue" | "out", HTMLCanvasElement>;
  let spots: { event: EventLine; x: number; y: number }[] = [];
  let dips: { x: number; from: number; deep: number; wide: number }[] = [];
  const landed = new Set<number>();
  let shown = 0; // The span as it is drawn. It goes to a new one.
  let [seen, frame, timer] = [false, 0, 0 as unknown as ReturnType<typeof setTimeout>];

  const measure = () => {
    ({ width: W, height: H } = canvas.getBoundingClientRect());
    if (!W) return;
    dpr = Math.min(3, devicePixelRatio || 1);
    [canvas.width, canvas.height] = [Math.round(W * dpr), Math.round(H * dpr)];
    [w, tall] = W < 560 ? [10.5, 13.5] : [15, 19];
    eggs = {
      shell: sprite(w, tall, dpr, [color("shell-lit"), color("shell"), color("shell-dim")]),
      blue: sprite(w * 3, tall * 3, dpr, [color("egg-lit"), blue, color("egg-dim")]), // The first one is drawn large.
      out: sprite(w, tall, dpr, [color("bad")]),
    };
    draw();
  };

  /** Draws the wire as it is now. True while something still moves by itself. */
  function draw() {
    if (!W) return false;
    const { waiting, on, fell, look, span, first, now } = scene.current;
    const ms = performance.now();
    const quiet = still();
    let moves = false;
    if (!shown || quiet) shown = span;
    else if (Math.abs(shown / span - 1) > 0.004) (shown *= (span / shown) ** 0.14, (moves = true));
    else shown = span;
    const inner = W - PAD.left - PAD.right;
    const base = Math.round(H * 0.68);
    dips = dips.filter(({ from }) => ms - from < SWING);
    if (dips.length) moves = true;
    const y = (x: number) => {
      const u = x / W;
      return dips.reduce((sum, { x: at, from, deep, wide }) => sum + deep * Math.exp(-(ms - from) / 330) * Math.sin((ms - from) / 72) * Math.exp(-(((x - at) / wide) ** 2)), base + 26 * u * (1 - u));
    };
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, W, H);
    const large = !quiet && first !== undefined && on.some((event) => event.id === first && !codesOf(event).length) && ms - (fell.get(first) ?? -Infinity) < GRAND.stay;
    const { parts } = SPANS.find(({ ms }) => ms === span)!;
    pen.strokeStyle = hair;
    pen.lineWidth = 1;
    pen.beginPath();
    for (let part = 0; part <= parts && !waiting; part++) {
      const x = Math.round(W - PAD.right - (part / parts) * inner) + 0.5;
      (pen.moveTo(x, y(x) + 5), pen.lineTo(x, H));
    }
    pen.globalAlpha = large ? 0 : 1; // The first egg is not in its place in time yet.
    pen.stroke();
    pen.globalAlpha = 1;
    pen.strokeStyle = wire;
    pen.lineWidth = 1.75;
    pen.beginPath();
    for (let x = 0; x <= W + 6; x += 6) pen.lineTo(x, y(x));
    pen.stroke();

    // Eggs that came at nearly the same time stand on each other, so that none is behind another. The steps of time stay where they are while time goes on.
    const slot = (shown * (w + 1.5)) / inner;
    const end = now();
    const places = on.map((event) => ({ event, under: codesOf(event).length > 0, at: Math.floor(Date.parse(event.received_at) / slot) }));
    const many = new Map<number, number>();
    const keyOf = ({ under, at }: { under: boolean; at: number }) => (under ? -at : at);
    for (const place of places) many.set(keyOf(place), (many.get(keyOf(place)) ?? 0) + 1);
    const before = new Map<number, number>();
    spots = [];
    for (const place of places.reverse()) {
      const { event, under, at } = place;
      const time = W - PAD.right - Math.max(0, (end - (at + 0.5) * slot) / shown) * inner;
      if (time < -w) continue;
      const n = before.get(keyOf(place)) ?? 0;
      before.set(keyOf(place), n + 1);
      const born = fell.get(event.id);
      const age = born === undefined || quiet ? Infinity : ms - born;
      const grand = event.id === first && !under && age < GRAND.stay + GRAND.go ? 1 - Math.max(0, (age - GRAND.stay) / GRAND.go) ** 2 * (3 - 2 * Math.max(0, (age - GRAND.stay) / GRAND.go)) : 0;
      const x = time + (W / 2 - time) * grand;
      const chosen = event.id === look?.id;
      const size = (chosen && !under ? 1.25 : 1) + 1.75 * grand;
      const [ew, eh] = [w * size, tall * size];
      const room = under ? H - base - 14 : base - tall - 6;
      const step = Math.min(tall * 0.92, room / Math.max(1, many.get(keyOf(place))!));
      const rest = under ? y(x) + 4 + n * step : y(x) + 1 - eh - n * step;
      const fall = grand ? GRAND.fall : FALL;
      let top = rest;
      if (age < fall) (top = -eh + (rest + eh) * (age / fall) ** 2);
      else if (age < Infinity && !landed.has(event.id)) {
        landed.add(event.id);
        dips.push({ x, from: ms, deep: grand ? 26 : 9, wide: grand ? 240 : 100 });
      }
      if (age < fall || grand) moves = true;
      if (dips.length) moves = true;
      if (chosen) {
        pen.strokeStyle = blue;
        pen.lineWidth = 1;
        pen.beginPath();
        pen.moveTo(x, under ? top + eh + 3 : y(x) + 4);
        pen.lineTo(x, H);
        pen.stroke();
      }
      pen.globalAlpha = Math.min(1, Math.max(0, (x + w) / 36));
      const image = under ? eggs.out : chosen ? eggs.blue : eggs.shell;
      const edge = under || !chosen ? 2 : 2 * (ew / (w * 3)); // The empty edge of the small canvas.
      pen.drawImage(image, x - ew / 2 - edge, top - edge, ew + 2 * edge, eh + 2 * edge);
      if (chosen && under) {
        pen.save();
        pen.translate(x - ew / 2 - 3, top - 3);
        egg(pen, ew + 6, eh + 6);
        pen.strokeStyle = ink;
        pen.lineWidth = 1.5;
        pen.stroke();
        pen.restore();
      }
      pen.globalAlpha = 1;
      spots.push({ event, x, y: top + eh / 2 });
    }
    return moves;
  }

  const wake = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    if (!seen || document.hidden || !W) return;
    if (draw()) frame = requestAnimationFrame(wake);
    // Half a pixel of time. A wire of 7 days needs a new picture every few minutes, and one that is held needs none.
    else if (!scene.current.held) timer = setTimeout(wake, Math.min(MINUTE, Math.max(still() ? 1000 : 60, scene.current.span / W / 2)));
  };
  const size = new ResizeObserver(() => (measure(), wake()));
  const view = new IntersectionObserver(([entry]) => ((seen = entry!.isIntersecting), wake()));
  size.observe(canvas);
  view.observe(canvas);
  document.addEventListener("visibilitychange", wake);
  return {
    wake,
    /** The event under the pointer. A finger is wider than an egg. */
    near(e: PointerEvent<HTMLElement>) {
      const box = canvas.getBoundingClientRect();
      const far = ({ x, y }: { x: number; y: number }) => Math.hypot(x - (e.clientX - box.left), y - (e.clientY - box.top));
      const best = spots.reduce<(typeof spots)[number] | undefined>((best, spot) => (!best || far(spot) < far(best) ? spot : best), undefined);
      return best && far(best) < 26 ? best.event : undefined;
    },
    stop() {
      seen = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      size.disconnect();
      view.disconnect();
      document.removeEventListener("visibilitychange", wake);
    },
  };
}

/** One event in a line of words. */
const inWords = (event: EventLine, ahead?: number) => `${event.label ?? event.player ?? nobodyOf(event)}, ${since(event.received_at, ahead)}: ${partsOf(event).map(({ text }) => text).join(", ")}`;

type LiveProps = {
  events?: EventLine[]; // Undefined while we do not know them yet.
  held: boolean;
  onHold: (held: boolean) => void;
  /** The event that the person chose. Without one, the newest is blue. */
  pick?: EventLine;
  onPick: (event?: EventLine) => void;
  waiting: boolean; // No event came yet.
  ready: boolean; // The next call can count.
  children?: ReactNode; // A trouble with the read.
};
export function Live({ events, held, onHold, pick, onPick, waiting, ready, children }: LiveProps) {
  const { app } = useApp();
  const { ahead = 0 } = app;
  const [waited] = useState(waiting); // The person was here before the first event, and sees it come.
  const { on, fell } = useStream(waiting ? undefined : events, held, waited);
  const [over, setOver] = useState<EventLine>(); // Under the pointer.
  const [kept, setKept] = useState<EventLine>(); // It stays while the person reads it.
  const look = over ?? pick ?? kept ?? on[0];

  const stop = useRef(0);
  if (held && !stop.current) stop.current = Date.now();
  if (!held) stop.current = 0;
  // The clock of this computer may be behind ours. No event is from later than now.
  const now = () => Math.max((stop.current || Date.now()) + ahead, on[0] ? Date.parse(on[0].received_at) : 0);
  const [span, setSpan] = useState<number>();
  const fit = spanOf(on.map(({ received_at }) => Date.parse(received_at)), now(), span);
  if (on.length > 0 && fit !== span) setSpan(fit);
  const { ms, says, parts, each } = SPANS[events && !events.length ? SPANS.length - 1 : (span ?? fit)]!; // An empty list says that nothing came in 7 days.

  const sent = on.filter(({ call }) => !call); // Without the calls that only count as events.
  const first = waited ? sent.at(-1) : undefined;
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene>(null!);
  scene.current = { waiting, on, fell, look, span: ms, first: first?.id, now, held };
  const picture = useRef<ReturnType<typeof paint>>(null);
  useEffect(() => {
    const it = (picture.current = paint(canvas.current!, scene));
    return () => it.stop();
  }, []);
  useEffect(() => picture.current?.wake());

  // The words under the wire keep the height of the longest so far, so that the page below does not go up and down with each event.
  const words = useRef<HTMLDivElement>(null);
  const most = useRef({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const it = words.current;
    if (!it) return;
    if (most.current.width !== it.offsetWidth) (it.style.minHeight = ""), (most.current = { width: it.offsetWidth, height: 0 });
    most.current.height = Math.max(most.current.height, it.offsetHeight);
    it.style.minHeight = `${most.current.height}px`;
  }, [look, on.length]);

  const last = on.length - 1;
  const at = look ? last - on.findIndex(({ id }) => id === look.id) : last; // From the left, so the oldest is 0.
  const reader = useRef<HTMLInputElement>(null);
  // What is kept goes along, or the newest one could not be reached.
  const go = (to: number) => (setOver(undefined), onPick(to >= last ? undefined : on[last - to]), setKept((old) => old && on[last - to]));
  const gone = on[0] ? now() - Date.parse(on[0].received_at) : 0;
  const long = !waiting && app.last_event_at && (events && !events.length ? app.last_event_at : gone > 10 * MINUTE ? [app.last_event_at, sent[0]?.received_at ?? ""].sort()[1] : undefined); // A game that sends by itself is not on the wire.
  const alone = !!first && sent.length === 1;
  const title = waiting ? (ready ? "Waiting for the first event" : "Your first event lands here") : alone ? (codesOf(first).length ? "Your first event came, and we refused it" : "Your first event is here") : long ? `The last event came ${lastCame(long, ahead)}` : `The last ${says}`;
  return (
    <Stage
      className={`live ${waiting ? "unplayed" : ""}`}
      title={<span role={waited ? "status" : undefined}>{title}</span>}
      side={!waiting && <Button kind="plain" icon={held ? "arrows-clockwise" : "minus-circle"} onClick={() => onHold(!held)}>{held ? "Go on" : "Hold still"}</Button>}
    >
      <p className="small quiet">One egg is one event{sent.length < on.length && ", or another call that counts, such as an import or a new look"}. An outline under the wire was refused{long ? `. The wire goes back ${says === "24 hours" ? "24 hours" : `${says === "hour" || says === "minute" ? "one " : ""}${says}`}` : ""}.{!waiting && sentByGame(app.boards) && " The wire has events from your server only. Scores and actions that the game sends itself are not on it."}</p>
      {children}
      <div className="scene">
        <canvas
          ref={canvas}
          aria-hidden="true"
          data-over={over ? "" : undefined}
          onPointerMove={(e) => e.pointerType === "mouse" && setOver(picture.current?.near(e))}
          onPointerLeave={() => setOver(undefined)}
          onClick={(e) => {
            const event = picture.current?.near(e as unknown as PointerEvent<HTMLElement>);
            if (event) onPick(event);
          }}
        />
        {on.length > 0 && <input ref={reader} type="range" className="reader" aria-label="The events on the wire, from the oldest to the newest" min={0} max={last} value={Math.max(0, at)} aria-valuetext={look && inWords(look, ahead)} onChange={(e) => go(Number(e.target.value))} onKeyDown={(e) => e.key === "Escape" && go(last)} onFocus={() => setKept(look)} onBlur={(e) => words.current?.contains(e.relatedTarget) || setKept(undefined)} />}
        <div className={`scale ${waiting ? "off" : alone && !codesOf(first).length ? "late" : ""}`} aria-hidden="true">
          {!waiting && Array.from({ length: parts + 1 }, (_, part) => <span key={`${says} ${part}`} style={{ "--x": part / parts } as React.CSSProperties}>{part ? each(part) : "now"}</span>)}
        </div>
      </div>
      {waiting && (
        <div className="one">
          <State is="wait">{ready ? "It shows by itself, with its player and what it did" : "The player and what they did show here"}</State>
        </div>
      )}
      {look && (
        <div className="one" ref={words} onPointerEnter={() => setKept(look)} onPointerLeave={(e) => e.currentTarget.contains(document.activeElement) || document.activeElement === reader.current || setKept(undefined)} onFocus={() => setKept(look)} onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || e.relatedTarget === reader.current || setKept(undefined)}>
          <div className="who">
            {look.player === null ? <b>{nobodyOf(look).replace(/^./, (letter) => letter.toUpperCase())}</b> : <Link className={`whole long ${look.name ? "" : "mono"} ${(look.name ?? look.player).length > 20 ? "many" : ""}`} to={`/app/${app.id}/players#${encodeURIComponent(look.player)}`}>{look.name ? <Named name={look.name} tag={look.tag} label={look.label!} /> : look.player}</Link>}
            <span className="small quiet"><When time={look.received_at} ahead={ahead} /></span>
          </div>
          <Did event={look} />
          <div className="row">
            {pick && (
              <Button
                kind="plain"
                onClick={(e) => {
                  const keys = !e.detail; // Pressed with the keyboard: it goes to the wire, which then stands on the newest. A pointer leaves the wire running.
                  if (keys) reader.current?.focus();
                  onPick(undefined);
                  setKept(keys ? on[0] : undefined);
                }}
              >
                Newest
              </Button>
            )}
            {alone && look.scores[0] && <Go kind="main" to={`boards/${look.scores[0].board}`}>See the board</Go>}
            {alone && look.player !== null && <Go kind={look.scores[0] ? undefined : "main"} to={`players#${encodeURIComponent(look.player)}`}>See what {look.player.length > 20 ? "this player" : look.player} has</Go>}
            {on.length > 1 && (
              <>
                <Button kind="plain" icon="arrow-left" aria-label="The event before this one" disabled={at <= 0} onClick={() => go(at - 1)} />
                <Button kind="plain" icon="arrow-right" aria-label="The event after this one" disabled={at >= last} onClick={() => go(at + 1)} />
              </>
            )}
          </div>
        </div>
      )}
    </Stage>
  );
}
