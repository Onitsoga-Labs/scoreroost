import { DAY, MINUTE } from "./app-object/day";

/** The clock of a player, from the name of their time zone. It knows summer time. */

const MOST_CLOCKS = 50; // In memory. Each takes a while to make.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(zone: string) {
  let clock = clocks.get(zone);
  if (!clock) {
    if (clocks.size >= MOST_CLOCKS) clocks.clear();
    clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    clocks.set(zone, clock);
  }
  return clock;
}

/** The one name of a zone. An offset such as `+01:23`, and what nobody knows, is UTC: each of them would be a zone of its own. */
export function zoneOf(text: string) {
  try {
    return /^[+-]/.test(text) ? "UTC" : new Intl.DateTimeFormat("en", { timeZone: text }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

/** What the clock in this zone shows at a moment, in whole minutes, written as the moment at which a clock in UTC shows the same. */
export function localOf(zone: string, at: number) {
  const { year, month, day, hour, minute } = Object.fromEntries(clockOf(zone).formatToParts(at).map(({ type, value }) => [type, Number(value)])) as Record<string, number>;
  return Date.UTC(year!, month! - 1, day, hour, minute);
}

/** The other way. A time that summer time skips is the next minute that exists, and one that comes twice is the first of the two. */
export function momentOf(zone: string, local: number) {
  const [before, after] = [local - DAY, local + DAY].map((at) => localOf(zone, at) - at) as [number, number];
  let [low, high] = [local - Math.max(before, after), local - Math.min(before, after)];
  if (localOf(zone, low) >= local) return low;
  while (high - low > MINUTE) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (localOf(zone, middle) >= local) high = middle;
    else low = middle;
  }
  return high;
}

export type Quiet = { from: string; to: string };
/** Minutes after midnight of a time such as 21:30. */
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const isQuietAt = ({ from, to }: Quiet, minute: number) => {
  const [start, end] = [minutesOf(from), minutesOf(to)];
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
};
/** When the quiet hours end that a player with this clock has now, or null outside of them. */
export function quietEnd(quiet: Quiet | null, zone: string, at: number): number | null {
  if (!quiet) return null;
  const local = localOf(zone, at);
  const midnight = Math.floor(local / DAY) * DAY;
  const minute = (local - midnight) / MINUTE;
  if (!isQuietAt(quiet, minute)) return null;
  const tomorrow = minutesOf(quiet.from) > minutesOf(quiet.to) && minute >= minutesOf(quiet.from);
  const end = momentOf(zone, midnight + (tomorrow ? DAY : 0) + minutesOf(quiet.to) * MINUTE);
  return end > at ? end : null; // Of an hour that comes twice only the first one is quiet.
}
