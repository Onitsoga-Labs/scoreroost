import { DAY, dateOf } from "./app-object/store";
import { FETCH_DAYS } from "./last-day";

/* Which studios wait for a person at our side. The daily job, the desk and the deletion from the desk ask the same. */

export const QUIET_DAYS = 30; // A game with an event in this time is played.
export const LOST_DAYS = 7; // On so many days in a row our mail did not go out. Then our desk gets a mail.

/** Whether an app of a studio had an event since `day`. Both are a column or a parameter. */
export const playedIn = (workspace: string, day: string) => `EXISTS (SELECT 1 FROM usage_day u JOIN app a ON a.id = u.app WHERE a.workspace = ${workspace} AND u.events > 0 AND u.day >= ${day})`;
export const quietSince = (now: number) => dateOf(now - QUIET_DAYS * DAY);
/** On how many of the days before today we waited, because no warning went out. The trail has a line for each. */
export const waitedDays = (workspace: string, now: number) => {
  const today = Math.floor(now / DAY);
  return `(SELECT count(DISTINCT time / ${DAY}) FROM trail WHERE workspace = ${workspace} AND what = 'studio.wait' AND time >= ${(today - LOST_DAYS + 1) * DAY} AND time < ${today * DAY})`;
};

const has = (role: string) => `EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = '${role}')`;
/**
 * Why a studio `workspace w` waits for us, or NULL. Our own numbers stand in the text, so it fits into any query.
 * back: an older D1 brought it back without its owner. played: its time is over, and people play. alone: it has no owner and no admin.
 * One with an owner never waits.
 */
export const waitsNow = (now: number) => `CASE WHEN w.state = 'deleting' OR ${has("owner")} THEN NULL
  WHEN w.state = 'closing' AND w.state_until IS NULL THEN 'back'
  WHEN w.state = 'closing' AND w.state_until <= ${now} AND ${playedIn("w.id", `'${quietSince(now)}'`)} THEN 'played'
  WHEN NOT ${has("admin")} THEN 'alone' END`;
/** The service ended, and the time to download is over too. Nothing goes by itself then: our desk deletes each studio. The words of the row are compared as days, and a text that is no day comes after them all. */
const ALL_FETCHED = (now: number) => `EXISTS (SELECT 1 FROM ops_setting WHERE name = 'last_day' AND value BETWEEN '2' AND '${dateOf(now - (FETCH_DAYS + 1) * DAY)}')`;
/** Whether our desk may delete it: it waits for us. Or the service is over. */
export const mayEnd = (now: number) => `(${ALL_FETCHED(now)} OR ifnull(${waitsNow(now)}, 'no') <> 'no')`;
