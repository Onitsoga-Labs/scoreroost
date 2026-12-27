import type { SVGProps } from "react";
import { MARK } from "../../worker/mark";
import { type Said, type Size, card } from "./cards";

/* A score card on a page: the shapes of cards.ts. The sheet of the page gives them their colors, and site/market/redraw.ts draws them again. */
export const ScoreCard = ({ size, said, ...svg }: { size: Size; said: Said } & SVGProps<SVGSVGElement>) => {
  const { w, h, wire, egg, stands, mark, words } = card(size, said);
  return (
    <svg data-size={size} viewBox={`0 0 ${w} ${h}`} {...svg}>
      <defs>
        <linearGradient id={`${size}-sky`} x2="0" y2="1">
          <stop className="k1" offset="0" />
          <stop className="k2" offset="1" />
        </linearGradient>
        <linearGradient id={`${size}-wire`}>
          <stop className="k3" offset="0" />
          <stop className="k4" offset="1" />
        </linearGradient>
      </defs>
      <rect width={w} height={h} fill={`url(#${size}-sky)`} />
      <path className="string" d={wire} stroke={`url(#${size}-wire)`} />
      <g>
        <path className="stands" d={egg} transform={stands} fill="url(#egg-light)" />
      </g>
      <path d={MARK.egg} transform={mark} fill="var(--egg)" />
      <path d={MARK.cup} transform={mark} fill="var(--ink)" />
      {words.map(({ kind, x, y, text, size, anchor }, i) => (
        <text key={i} className={kind || undefined} x={x} y={y} fontSize={size} textAnchor={anchor as "start"}>
          {text}
        </text>
      ))}
    </svg>
  );
};
