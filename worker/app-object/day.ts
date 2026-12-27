/* Days, for the engine and for our pages. It needs nothing from the Worker, so the browser can use it too. */

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;
/** A login that an admin added and nobody used goes after so many days: worker/quiet-logins.ts. */
export const UNUSED_DAYS = 30;
/** A moment as a text. No moment stays null. */
export function iso(time: number): string;
export function iso(time: number | null | undefined): string | null;
export function iso(time: number | null | undefined) {
  return time === null || time === undefined ? null : new Date(time).toISOString();
}
/** The name of a copy of one minute, in UTC: at-2026-12-26T10-32Z. A page asks for it by this name. */
export const minuteName = (time: number) => `at-${new Date(time).toISOString().slice(0, 16).replace(":", "-")}Z`;
/** And the minute of such a name, or NaN for every other text. */
export const minuteOf = (name: string) => {
  const [, hour, minute] = /^at-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)Z$/.exec(name) ?? [];
  const time = Date.parse(`${hour}:${minute}Z`);
  return Number.isNaN(time) || minuteName(time) !== name ? NaN : time;
};
/** So far back Cloudflare keeps the database of an app. */
export const HISTORY_DAYS = 30;
/** The UTC date of a moment. */
export const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10);
/** Whether a text is a real day. February 30 comes back as another one. */
export const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && dateOf(Date.parse(text)) === text;
/** The number of the week from Monday to Sunday, by UTC. Day 0 was a Thursday. */
export const weekOf = (day: number) => Math.floor((day + 3) / 7);
/** Monday, 00:00 UTC, of the week of a moment. */
export const mondayOf = (time: number) => (weekOf(Math.floor(time / DAY)) * 7 - 3) * DAY;
/** Boards whose list moves on: how long a slot is, and how many full slots count beside the running one. Slots start at midnight UTC. */
export const WINDOWS = { last_24_hours: { size: HOUR, back: 24 }, last_7_days: { size: 6 * HOUR, back: 28 } } as const;
export const windowOf = ({ period }: { period: string }) => WINDOWS[period as keyof typeof WINDOWS] as { size: number; back: number } | undefined;
/** Whether a board has lists that begin and end. */
export const hasPeriods = (board: { period: string }) => board.period !== "all" && !windowOf(board);
/** Where every sum stops, so that it stays a number that we can read exactly. It is also the most that a call may send: schemas.ts. */
export const MOST = 1e15;

/* The pace of what games without a server may use of a day: made.ts. The object and the edge both read it here. */

/** How much of a day's share is open at a moment: a quarter at midnight UTC, the rest evenly by the hour until 23:00. */
export const openBy = (share: number, now: number) => Math.floor((share * (23 + 3 * new Date(now).getUTCHours())) / 92);
/** The seconds until the next full hour, for `Retry-After`. */
export const toNextHour = (now: number) => Math.ceil((HOUR - (now % HOUR)) / 1000);
