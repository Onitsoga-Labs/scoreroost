/*
 * The slider of /your-cloud: how many days nobody has played, and what is gone by then.
 * test/market-your-cloud.test.ts lets the real clean-up run on each of these days and compares.
 */

/** Where the slider can stand. The days on which something goes are all in it. */
export const DAYS = [0, 1, 2, 3, 5, 7, 8, 9, 14, 15, 21, 30, 31, 37, 38, 45, 60, 90, 91, 120, 180, 270, 365, 400, 401, 500, 600, 730, 731];
/** Something that stays for `days` is there on that day, and gone on the next. */
export const isGone = (days: number, day: number) => day > days;
/** Where a day stands along the slider, in percent. */
export const along = (day: number) => +((100 * DAYS.findIndex((one) => one >= day)) / (DAYS.length - 1)).toFixed(2);
