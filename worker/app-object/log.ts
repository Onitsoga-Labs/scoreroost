import { type Call } from "../call-words";
import type { EventLine, LogDay, NotListed } from "../contract";
import { NOTHING_HERE, type Reason } from "../reasons";
import { takesScores } from "./made";
import { rulesOf } from "./setup";
import { type Store, dateOf } from "./store";

/**
 * The log of events: a line for everything that counts as an event, so that each number on our pages opens a list that explains it.
 * It has three circles of 100 slots, so that no kind pushes out another: what every board took, what we refused in part or as a whole, and calls that are no event.
 * What a game sends by itself has no line, nor has a match that players started: a flood of strangers must not push out the lines of the developer's server.
 */

/** Of each circle. */
export const LOG_SLOTS = 100;
export const [TAKEN, REFUSED, CALLED] = [0, 1, 2];

/** Writes one line, in place of the oldest one when its circle is full. Only here. */
export function writeLine(store: Store, circle: number, event: object, result: string, reason: string | null, now: number) {
  const from = circle * LOG_SLOTS;
  const lines = (store.logged ??= store.all<{ slot: number; number: number }>("SELECT slot, number FROM event_log").sort((a, b) => a.number - b.number)); // Sorted here: SQL would read each line twice.
  const taken = lines.map(({ slot }) => slot).filter((slot) => slot >= from && slot < from + LOG_SLOTS);
  // The clean-up leaves gaps. They fill first, so that the oldest line goes only when the circle is full.
  const free = taken.length < LOG_SLOTS ? Array.from({ length: LOG_SLOTS }, (_, i) => from + i).find((slot) => !taken.includes(slot)) : undefined;
  const [slot, number] = [free ?? taken[0]!, (lines.at(-1)?.number ?? -1) + 1];
  store.all("INSERT OR REPLACE INTO event_log (slot, number, event_json, result, reason, time) VALUES (?, ?, ?, ?, ?, ?)", slot, number, JSON.stringify(event), result, reason, now);
  store.logged = [...lines.filter((line) => line.slot !== slot), { slot, number }];
}

/** What a call was: `player` whom it was about, and `n` how many events it counts as. */
export type Called = { call: Call; player?: string; n?: number };
/**
 * Counts a call that is no event, and writes its line. A refused one counts as one, and its line has no player, as with an event: that player may be a deleted one.
 * Not one that asked for something that is not here: NOTHING_HERE in worker/reasons.ts. Call it only inside `store.change`.
 */
export function countCall(store: Store, { call, player, n = 1 }: Called, now: number, answer: object = {}) {
  const reason = "refused" in answer ? (answer.refused as Reason) : "reason" in answer && "result" in answer && answer.result === "refused" ? (answer.reason as Reason) : null;
  if (reason && NOTHING_HERE.has(reason)) return;
  if (reason) store.refuse(reason);
  store.use("events", reason ? 1 : n);
  if (reason) writeLine(store, REFUSED, { call }, "refused", reason, now);
  else writeLine(store, CALLED, { call, player, ...(n !== 1 && { n }) }, "[]", null, now);
}

/** A player is gone. Their lines stay without them, so that the numbers of the day still have one line each: only when it came, which call it was if it was no event, and what was refused of it. */
export const emptyLines = (store: Store, id: string) =>
  void store.all(
    `UPDATE event_log SET
       result = (SELECT json_group_array(json_object('board', value ->> '$.board', 'period', '', 'result', 'refused', 'reason', value ->> '$.reason')) FROM json_each(event_log.result) WHERE value ->> '$.result' = 'refused'),
       event_json = json_patch('{"gone":true}', json_object('call', event_json ->> '$.call', 'n', event_json ->> '$.n', 'name_refused', event_json ->> '$.name_refused')) -- It leaves out what is null.
     WHERE json_extract(event_json, '$.player') = ?`,
    id,
  );
/** A guest became another player, and what they did is that player's now. */
export const moveLines = (store: Store, from: string, to: string) => void store.all("UPDATE event_log SET event_json = json_set(event_json, '$.player', ?) WHERE json_extract(event_json, '$.player') = ?", to, from);

/** What a spending limit or a share of the day refuses costs no row, or a loop of refused calls would go on costing money. */
const LIMITS = new Set<string>(["over_budget", "share_used", "games_share_used", "saves_share_used", "friends_share_used", "no_new_players"] satisfies Reason[]);

/** Each reason why something of this line was refused. A line with one is in the circle of what was refused. */
export const codesOf = ({ refused, scores, name_refused }: Pick<EventLine, "refused" | "scores" | "name_refused">) =>
  refused ? [refused] : [...scores.flatMap(({ result, reason }) => (result === "refused" && reason ? [reason] : [])), ...(name_refused ? [name_refused] : [])];

/** What the day counted, beside what the list has of it, and why the rest has no line. `emptied`: the day on which a restore last emptied the list. The counts stayed. */
export function dayOfLog(store: Store, lines: EventLine[], now: number, emptied?: string): LogDay {
  const day = dateOf(now);
  const { events, players, refused } = store.told(now);
  const listed = lines.filter(({ received_at }) => received_at.startsWith(day));
  const codes = listed.map(codesOf);
  /** A circle that is full of lines of today may have had more of them. */
  const isFull = (at: (line: EventLine, i: number) => boolean) => listed.filter(at).length >= LOG_SLOTS;
  const fullOfRefused = isFull((_, i) => codes[i]!.length > 0);
  const some = fullOfRefused || isFull(({ call }, i) => !call && !codes[i]!.length) || isFull(({ call }, i) => !!call && !codes[i]!.length);
  const had = (n: number, there: number, why: NotListed[]) => ({ n, listed: there, why: there < n ? why : [] });
  const lost = emptied === day ? ["restored" as const] : [];
  const judged = rulesOf(store).rooms.some(({ counts_as, referee }) => counts_as && referee === "rules");
  const why = [...lost, ...(some ? ["full" as const] : []), ...(takesScores(store) ? ["game" as const] : []), ...(judged ? ["match" as const] : [])];
  return {
    day,
    players,
    events: had(events, listed.reduce((sum, { n = 1 }) => sum + n, 0), why.length ? why : ["unsure"]),
    refused: Object.entries(refused)
      .map(([reason, n]) => ({ reason, ...had(n, codes.flat().filter((code) => code === reason).length, LIMITS.has(reason) ? ["limit"] : [...lost, ...(fullOfRefused ? ["full" as const] : []), "early"]) }))
      .sort((a, b) => b.n - a.n || (a.reason < b.reason ? -1 : 1)),
  };
}
