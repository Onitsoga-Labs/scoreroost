/** Which day a round counts for, at the clock of the player. A test holds it against the engine. */

const MINUTE = 60_000;
/** The picture on /streaks goes from here, for a day. */
export const FROM = Date.parse("2026-12-22T06:00:00Z");
export const LONG = 1440; // Minutes.
export const STEP = 15;
export const BEGIN = 1050; // 23:30 UTC.
export const LATE = 120; // The day starts at 02:00.
export const ZONES = [
  { city: "Lisbon", offset: 0 },
  { city: "Tokyo", offset: 540 },
] as const;

const say = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(at);
/** The clock on the wall there. */
export const clock = (at: number, offset = 0) => say(at + offset * MINUTE, { hour: "2-digit", minute: "2-digit" });
/** The date that the round counts for. */
export const countsFor = (at: number, offset: number, starts: number) => new Date(at + (offset - starts) * MINUTE).toISOString().slice(0, 10);
export const weekday = (date: string) => say(Date.parse(date), { weekday: "long" });
/** Where the player's 23rd starts in the picture, in percent. */
export const turnsAt = (offset: number, starts: number) => (100 * (Date.parse("2026-12-23") - (offset - starts) * MINUTE - FROM)) / (LONG * MINUTE);

export const heard = (minute: number, starts: number) => {
  const at = FROM + minute * MINUTE;
  return `${clock(at)} UTC. ${ZONES.map(({ city, offset }) => `In ${city} it's ${clock(at, offset)}, and the puzzle counts for ${weekday(countsFor(at, offset, starts))}.`).join(" ")}`;
};
