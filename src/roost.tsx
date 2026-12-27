import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ring } from "./motion";
import { seats } from "./places";

export type Bird = { player: string; at: number; says?: string };

const REACH = 24; // Pixels around an egg that still mean it.

/**
 * A whole board on one wire: each egg is one player, and `me` is the blue one. Players with nearly the same score stand behind each other.
 * It is a picture of numbers that the page also has in words, so a screen reader and the keyboard pass it by.
 * While it is not `ready`, nobody knows who stands there. Later a new player falls onto it. When `hit` changes, the wire swings.
 */
export function Roost({ birds, me, ready = true, hit, size = 20, onPick }: { birds: Bird[]; me?: string; ready?: boolean; hit?: string | number; size?: number; onPick?: (player: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ wide, high }, setRoom] = useState({ wide: 0, high: 0 });
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState<string>();
  const last = useRef(hit);
  useLayoutEffect(() => {
    const measure = () => setRoom({ wide: box.current!.clientWidth, high: box.current!.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    void box.current!.offsetWidth; // The browser sees those who are there already first, so that they do not fall. The first look is still.
    setOpen(ready && wide > 0);
  }, [ready, wide > 0]);
  useLayoutEffect(() => {
    if (last.current !== undefined && hit !== undefined && last.current !== hit) ring(box.current!);
    last.current = hit;
  }, [hit]);

  const placed = wide ? seats(birds, Math.max(1, Math.floor(wide / (size * 0.85))), me) : [];
  const deepest = Math.max(1, ...placed.map(({ deep }) => deep));
  const step = Math.min(size * 0.32, Math.max(1, (high - 26 - size * 1.6) / deepest));
  const eggs = placed.map((bird, i) => {
    const side = bird.deep ? (bird.deep % 2 ? 1 : -1) * size * (0.16 + (i % 3) * 0.05) : 0;
    return { ...bird, side, x: size / 2 + bird.at * (wide - size) + side, up: bird.deep * step };
  });
  const near = (e: PointerEvent) => {
    const { left, bottom } = box.current!.getBoundingClientRect();
    const far = ({ x, up, deep }: (typeof eggs)[number]) => Math.hypot(x - (e.clientX - left), bottom - e.clientY - 22 - up - size / 2) + deep / 100;
    const best = eggs.length ? eggs.reduce((one, other) => (far(other) < far(one) ? other : one)) : undefined;
    return best && far(best) < REACH ? best.player : undefined;
  };
  eggs.sort((a, b) => (a.player < b.player ? -1 : 1)); // Always in the same order on the page: an egg that is put elsewhere would fall again.
  const tip = eggs.find(({ player }) => player === over);
  return (
    <div
      className={`roost ${open ? "open" : ""} ${over && onPick ? "press" : ""}`}
      ref={box}
      aria-hidden="true"
      style={{ "--size": `${size}px` } as React.CSSProperties}
      onPointerMove={(e) => e.pointerType === "mouse" && setOver(near(e))}
      onPointerLeave={() => setOver(undefined)}
      onPointerUp={(e) => {
        const player = near(e);
        if (player && e.button === 0) onPick?.(player);
      }}
    >
      <svg viewBox="0 0 100 10" preserveAspectRatio="none">
        <path d="M0 0Q50 20 100 0" />
      </svg>
      {eggs.map(({ player, at, side, up, deep }) => (
        <i key={player} className={player === me ? "me" : player === over ? "over" : undefined} data-deep={Math.min(deep, 2)} style={{ "--at": at, "--side": `${side}px`, "--up": `${up}px`, zIndex: player === me ? 200 : Math.max(1, 100 - deep) } as React.CSSProperties} />
      ))}
      {tip?.says && (
        <span className="says" style={{ left: `clamp(6rem, ${tip.x}px, 100% - 6rem)`, bottom: `${22 + tip.up + size + 14}px` }}>
          {tip.says}
        </span>
      )}
    </div>
  );
}
