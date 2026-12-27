/* The last day of the service, when the desk has set one. The server and the pages read this. It stands apart from ending.ts, so that the browser gets no more than this. */

import { DAY } from "./app-object/day";

export const FETCH_DAYS = 30; // After the last day, everything can be downloaded for so long at least.

/** The moment when the service ends: midnight UTC after its last day. Null without a day, and for a text that is no day: then the games go on. */
export const endOf = (day: string | null | undefined) => {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day ?? "") ? Date.parse(day!) : NaN;
  return Number.isNaN(at) ? null : at + DAY;
};
export const isOver = (day: string | null | undefined, now = Date.now()) => {
  const end = endOf(day);
  return end !== null && now >= end;
};
/** The last day on which everything can be downloaded for sure. In milliseconds, for a text. */
export const fetchUntil = (day: string) => endOf(day)! + (FETCH_DAYS - 1) * DAY;
