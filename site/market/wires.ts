import { DAYS } from "./month";

/* How a month looks as a wire. The page draws it once when it is built, and its script draws it again. */

/** Where a day stands, in percent of the width. */
export const at = (day: number) => +((100 * (day - 1)) / (DAYS - 1)).toFixed(3);
const TOP = 11; // The highest level that anybody reaches here.
/** How far down a level is, in percent of the height. The egg needs room above the highest one. */
export const height = (level: number) => +(96 - (71 * (level - 1)) / (TOP - 1)).toFixed(3);

/** The path through all days. Each step leaves and arrives level, as a wire does at a post. */
export const line = (levels: number[]) => curve(levels.map(height));
export const curve = (down: ArrayLike<number>) => {
  let path = `M0 ${down[0]!.toFixed(2)}`;
  for (let i = 1; i < down.length; i++) {
    const [x, to] = [at(i + 1), down[i]!.toFixed(2)];
    const half = ((at(i) + x) / 2).toFixed(2);
    path += `C${half} ${down[i - 1]!.toFixed(2)} ${half} ${to} ${x} ${to}`;
  }
  return path;
};

/** What the levels came to by a day. `ends`: the list of levels has an end, which is 5. */
export function since(levels: number[], day: number, ends: boolean) {
  const now = levels[day - 1]!;
  if (now === 1) return "No level-up yet";
  const from = levels.indexOf(now) + 1;
  return ends && now === 5 ? `Maxed out on day ${from}` : `Since day ${from}`;
}
