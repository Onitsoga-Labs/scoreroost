import { LESSONS } from "./lesson";

/* The wire of /learning-apps: three rows that wind down the picture of the app. */

export const WIDE = 600;
export const ROWS = [165, 335, 505];
const [LEFT, RIGHT] = [96, 504];
/** Where lesson `i` stands. The second row runs back. */
export const spot = (i: number): [x: number, y: number] => {
  const row = Math.floor(i / (LESSONS.length / ROWS.length));
  const at = i % 3;
  return [130 + 170 * (row % 2 ? 2 - at : at), ROWS[row]!];
};
/** One row, whose middle hangs `low` too deep. */
export const rowOf = (row: number, low = 0) => {
  const [from, to, y] = [row ? LEFT : 0, row === 2 ? WIDE : RIGHT, ROWS[row]!];
  return `M${from} ${y}Q${(from + to) / 2} ${y + 2 * low} ${to} ${y}`;
};
/** Row, bend, row, bend, row. */
export const wires = () => [rowOf(0), `M${RIGHT} ${ROWS[0]}A85 85 0 0 1 ${RIGHT} ${ROWS[1]}`, rowOf(1), `M${LEFT} ${ROWS[1]}A85 85 0 0 0 ${LEFT} ${ROWS[2]}`, rowOf(2)];
