import { USUAL_PUSH } from "../../worker/messages";
import { INVITES } from "../../worker/numbers";
import { minutesOf } from "../../worker/zones";

/* The rules that /notifications shows. test/market-notifications.test.ts plays the same evening in the engine. Minutes count from midnight, so 10:00 on the next morning is 2040. */

const DAY = 1440;
/** `from` is when quiet hours start. They end at `TO`. */
export type Evening = { from: number; aDay: number; yes: boolean };
export const BEGIN: Evening = { from: minutesOf(USUAL_PUSH.quiet.from), aDay: USUAL_PUSH.a_day, yes: true };
export const TO = DAY + minutesOf(USUAL_PUSH.quiet.to);
export const WARN = 300; // `warn_before` of the streak, so its reminder is due at 19:00.
export const STARTS = { least: 1080, most: 1410, step: 30 };
export const LIMITS = [1, 2, 3];
/** The time that the picture shows: 17:30 to 12:00. */
export const AXIS = [1050, 2160] as const;
export const across = (at: number) => (100 * (at - AXIS[0])) / (AXIS[1] - AXIS[0]);

/** In the order of time. `rank` is the place in the list of templates, and 0 wins. `lasts`: after so many minutes the push is worth nothing. `awaited`: another player waits. */
export const MESSAGES = [
  { key: "passed", at: 1080, rank: 3, lasts: Infinity, awaited: false, title: "A friend beat your score" },
  { key: "streak_ends", at: DAY - WARN, rank: 0, lasts: WARN, awaited: false, title: "Your 12-day streak ends tonight" },
  { key: "your_turn", at: 1195, rank: 1, lasts: Infinity, awaited: true, title: "It's your turn" },
  { key: "energy", at: 1250, rank: 5, lasts: Infinity, awaited: false, title: "Your energy is full" },
  { key: "invite", at: 1350, rank: 2, lasts: INVITES.minutes.usual, awaited: true, title: "A friend invited you to a match" },
  { key: "closed", at: DAY + 5, rank: 4, lasts: Infinity, awaited: false, title: "You finished #4 this week" },
] as const;

export const clock = (at: number) => `${String(Math.floor(at / 60) % 24).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
/** The save is refused when the reminder of the streak could never ring. It goes out within 5 minutes. */
export const isRefused = ({ from }: Evening) => DAY - WARN > from - 5;

export function eveningOf(set: Evening) {
  const due = MESSAGES.map(({ at }) => (at >= set.from && at < TO ? TO : at));
  const sent = [new Map<number, number>(), new Map<number, number>()]; // By day: the usual ones, and the awaited ones.
  return MESSAGES.map((one, i) => {
    const when = due[i]!;
    const no = (says: string) => ({ ...one, rings: null, says });
    if (isRefused(set)) return no("Not saved, so nothing is sent.");
    if (!set.yes) return no("Inbox only. The player hasn't said yes to push.");
    if (when >= one.at + one.lasts) return no(`No push. The invite runs out at ${clock(one.at + one.lasts)}, during quiet hours.`);
    if (MESSAGES.some((other, j) => due[j] === when && when < other.at + other.lasts && other.rank < one.rank)) return no(`Inbox only. A message higher in your list is pushed at ${clock(when)}.`);
    const [day, count] = [Math.floor(when / DAY), sent[one.awaited ? 1 : 0]!];
    if ((count.get(day) ?? 0) >= (one.awaited ? USUAL_PUSH.awaited_a_day : set.aDay)) return no(`Inbox only. The player already got ${set.aDay} today.`);
    count.set(day, (count.get(day) ?? 0) + 1);
    const rings = `at ${clock(when)}.`;
    return { ...one, rings: when, says: when > one.at ? `Waits for the morning. Push ${rings}` : one.awaited ? `Push ${rings} It has its own limit, because a friend is waiting.` : `Push ${rings}` };
  });
}

export function saysOf(set: Evening) {
  if (isRefused(set)) return { big: "This can't be saved", small: `Quiet hours start at ${clock(set.from)}, so the streak reminder at ${clock(DAY - WARN)} could never be sent. Start them later, or send it earlier.` };
  if (!set.yes) return { big: "No push goes out", small: "The messages are in the inbox, for the next time the player opens the game." };
  return { big: `${eveningOf(set).filter(({ rings }) => rings !== null).length} of ${MESSAGES.length} send a push`, small: "All six are in the inbox either way." };
}
/** What a screen reader hears after a change. */
export const heardOf = (set: Evening) => {
  const { big, small } = saysOf(set);
  return [`${big}.`, small, ...eveningOf(set).flatMap(({ rings, title }) => (rings === null ? [] : [`${title} at ${clock(rings)}.`]))].join(" ");
};
