import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { goalKind, ringOf } from "../worker/goal-words";
import { land } from "./motion";
import { signOfGoal } from "./signs";
import { Icon } from "./ui";
import "./badge.css";

/* A badge: a round token with a drawing or a picture, and a ring with one arc for each level. worker/embed.ts draws the same one. */

/** The drawings come in a file of their own, and only when one shows. Until then the token is there without its drawing, so nothing moves. */
type Art = typeof import("../worker/icon-art");
let art: Art | undefined;
export function useArt() {
  const [now, setNow] = useState(art);
  useEffect(() => {
    let here = true;
    // Without it the title still says all. The next one that shows asks again.
    if (!now) import("../worker/icon-art").then((file) => ((art = file), here && setNow(file)), () => {});
    return () => void (here = false);
  }, []);
  return now;
}

/** `icon` is a name of ours or the address of a picture. With `levels` 0 it has no ring, because only a badge has levels to reach. Without a level it is grey, and only its lines are drawn. The title stands beside it, so a screen reader hears nothing here. */
export function Token({ icon, level = 1, levels = 1, size = 64 }: { icon: string; level?: number; levels?: number; size?: 40 | 64 }) {
  const drawings = useArt();
  const [failed, setFailed] = useState<string>(); // The picture is gone, or this browser is offline. Then the default shows.
  const it = useRef<HTMLElement>(null);
  const was = useRef(level);
  useLayoutEffect(() => {
    if (level > was.current) land(it.current!);
    was.current = level;
  }, [level]);
  const { all, lit, from } = ringOf(levels, level);
  const picture = /^(\/picture\/|blob:)/.test(icon) && icon !== failed;
  const drawing = drawings && !picture ? (drawings.ICON_ART[icon] ?? drawings.ICON_ART.medal!) : "";
  const arc = { cx: 32, cy: 32, r: 29.5, pathLength: levels, strokeDashoffset: from, transform: "rotate(-90 32 32)" };
  return (
    <i ref={it} className={`token ${level ? "won" : ""}`} aria-hidden="true" style={{ "--size": `${size}px` } as React.CSSProperties}>
      <svg viewBox="0 0 64 64">
        <circle className="disc" cx="32" cy="32" r="25" />
        {levels > 0 && <circle className="arc" {...arc} strokeDasharray={all} />}
        {levels > 0 && lit && <circle className="arc lit" {...arc} strokeDasharray={lit} />}
      </svg>
      {picture ? <img src={icon} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(icon)} /> : <svg className="art" viewBox="0 0 256 256" fill="currentColor" dangerouslySetInnerHTML={{ __html: level ? drawing : (drawings?.linesOf(drawing) ?? "") }} />}
    </i>
  );
}

type Named = Parameters<typeof goalKind>[0];
/** The sign and the word for what a goal is. */
export const Kind = ({ goal }: { goal: Named }) => {
  const word = goalKind(goal);
  return (
    <span className="kind">
      <Icon name={signOfGoal(goal)} />
      {word}
    </span>
  );
};

/** One place on the wall: the badge, and all that it says as text. */
export const OnWall = ({ icon, level, levels, title, description, children }: { icon: string; level: number; levels: number; title: string; description: string | null; children?: ReactNode }) => (
  <li>
    <Token icon={icon} level={level} levels={levels} />
    <div>
      <h3 className="long">{title}</h3>
      {description && <p className="long">{description}</p>}
      {children}
    </div>
  </li>
);
