import type { RulesAnswer } from "../schemas";
import { type State, players } from "./referee";

/**
 * A match with `referee: "rules"`: the developer's server knows the rules, and is asked about each thing that happens. Here is what is asked and which answers fit. What follows is in referee.ts, and the call itself in worker/ask-rules.ts.
 * Whatever happens waits in `asks`, and the first one is asked about. While one waits, no clock of the match runs. So a slow server costs nobody a turn.
 */

/** Why a seat is empty for good. `away`: they lost the connection for too long. */
export type LeftWhy = "chose" | "away" | "deleted";
/** `turn`: the one in which the move came, so that it never counts in a later one. `out`: the seat is lost already, and only the question is left. */
export type Ask = { is: "start" } | { is: "move"; seat: number; id: number; turn: number; move: unknown } | { is: "time_up"; seats: number[] } | { is: "left"; seat: number; why: LeftWhy; out?: true };
export type Judged = {
  step: number; // Answers that changed the match.
  turn: number; // The number that the last answer gave the turn, and when it began.
  began: number;
  seats: number[]; // Who may move.
  asks: Ask[];
  asked: number | null; // The number of the open question. An answer to another one comes too late.
  count: number;
  since: number | null; // Since when the clocks stand still.
  clock: number; // How long the match ran when its clock last stood still or went on, in milliseconds, and since when it runs. `ran` can lie ahead: a match that rests goes on then.
  ran: number | null;
  next: number | null; // The next try.
  bad: number; // Tries of this question that failed while the server was well, and those that failed with it.
  down: number;
  idle?: number; // Turns in a row that ended without a move.
  paused: boolean; // The players know that the match stands still.
};
/** `event`: the server is well, and did not answer this question. `server`: it answers nothing. */
export type Said = { answer: RulesAnswer } | { failed: "event" | "server" };

export const unasked = (): Judged => ({ step: 0, turn: 0, began: 0, seats: [], asks: [], asked: null, count: 0, since: null, clock: 0, ran: null, next: null, bad: 0, down: 0, paused: false });

/** How long the match has run, without the times in which it waited for the developer's server or for the next day. A server that counts time in its state counts with this one, so an outage costs nobody anything. */
export const clockOf = ({ rules }: State, at: number) => rules!.clock + (rules!.since === null && rules!.ran !== null ? Math.max(0, at - rules!.ran) : 0);

/** The part of the question that comes from the match. No id, name or look of a player is in it. */
export function questionOf(state: State) {
  const [first] = state.rules!.asks as [Ask];
  return {
    step: state.rules!.step + 1,
    clock: state.rules!.clock, // It stands still since this happened.
    seats: state.seats.flatMap(({ status, computer }, seat) => (status === "free" ? [] : [{ seat, in: isIn(state, seat), computer }])),
    event: first.is === "start" ? { is: first.is } : first.is === "time_up" ? { is: first.is, seats: first.seats } : first.is === "move" ? { is: first.is, seat: first.seat, move: first.move } : { is: first.is, seat: first.seat, why: first.why },
  };
}
const isIn = (state: State, seat: number) => !!state.seats[seat]?.computer || players(state).includes(seat);

/** Which field of an answer breaks a rule of this moment, or null. */
export function misfit(state: State, answer: RulesAnswer): string | null {
  const { asks, turn } = state.rules!;
  const [first] = asks as [Ask];
  if ("no" in answer) return first.is === "move" ? null : "no";
  if ("void" in answer) return null;
  if (answer.view === undefined && players(state).some((seat) => answer.views?.[seat] === undefined)) return "views";
  if ("result" in answer) return state.seats.some((_, seat) => isIn(state, seat) && !answer.result.some((one) => one.seat === seat)) || answer.result.some(({ seat }) => !state.seats[seat] || state.seats[seat]!.status === "free") ? "result" : null;
  if (answer.turn.n < turn || (answer.turn.n === turn && (first.is === "start" || first.is === "time_up"))) return "turn.n";
  return answer.turn.seats.some((seat) => !players(state).includes(seat)) ? "turn.seats" : null;
}
