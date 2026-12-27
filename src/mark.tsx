import { MARK } from "../worker/mark";

/** The logo: an egg in an egg cup, which is also a trophy. For a field of ours. The file public/mark.svg brings a dark tile along, for the tab of a browser. */
export const Mark = ({ size }: { size?: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
    <path fill="var(--egg)" d={MARK.egg} />
    <path fill="var(--ink)" d={MARK.cup} />
  </svg>
);
