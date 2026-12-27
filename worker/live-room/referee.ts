import { ROOMS, RULES } from "../numbers";
import type { RoomKindInput, RoomMessage, RoomResult } from "../schemas";
import { type Ask, type Judged, type LeftWhy, type Said, clockOf, unasked } from "./rules";

/**
 * All rules of a match, without a connection and without a database: one happening goes in, the next state and the lines that it makes come out.
 * A room stores the state as JSON.
 */

const [SECOND, HOUR, DAY] = [1000, 3_600_000, 86_400_000];
/** Lines above `ROOMS.lines` for what follows the last move: the results, lost connections and the wish for a rematch. */
const TAIL = 200;

/** How a room came to be. `private`: by a code, or a rematch. `cup`: a match of a tournament. */
export type Mode = "private" | "line" | "found" | "against" | "server" | "cup"; // `against`: against what a player left behind, which is the computer in it.
export type Kind = Pick<RoomKindInput, "seats" | "moves" | "turn_seconds" | "round_seconds" | "rounds" | "away_seconds" | "when_left" | "rematch" | "computers" | "referee" | "missed">;
type Seat = {
  /** `free`: nobody. `expected`: somebody has the seat, and never connected. `gone`: out of this match for good. */
  status: "free" | "expected" | "here" | "away" | "gone";
  computer: boolean;
  ready: boolean;
  id: number; // Of the last move that this player's game sent, also for a computer.
  done: number; // The last round that this seat finished.
  moved: number; // And the last one in which it moved.
  missed: number; // Clocks in a row.
  gone_by: number | null;
  order: number; // Who went first has 1. 0: still in it.
  answer_by: number | null;
  late?: boolean; // The time to answer ran out, so this seat accepts what the others say.
  result: RoomResult | null;
  again: boolean;
  comes?: number; // How often this player came back in the match.
  noes?: number; // Moves in this turn that the developer's server refused.
  readied?: number; // How often this seat said that it is ready or not, and gave another result than before. Up to `ROOMS.changes` each.
  resulted?: number;
};
export type Why = "result" | "walkover" | "disputed" | "stopped" | "empty" | "too_long" | "closed" | "limit" | "server" | "void" | "rules_failed";
/** What the referee says, before the app has heard it. `disputed`: the seats whose results differ. `rules`: the developer's server judged each move, so the result is its own. */
export type Verdict = { why: Why; result: RoomResult | null; gone: number[]; disputed: number[]; rules?: true };
/** And with the answer of the app. */
export type Ending = { why: Why; counts: boolean | "later"; result: RoomResult | null; ratings?: { seat: number; rating: number; change: number }[] };
export type State = {
  /** `starting`: the app has to agree first. `over`: the games have to send the result. `ending`: the app has to hear the verdict. `waits`: for the developer's server. */
  phase: "open" | "starting" | "running" | "over" | "ending" | "waits" | "ended";
  mode: Mode;
  seats: Seat[];
  round: number;
  seed: string;
  starts: number;
  round_ends: number | null;
  turn: number | null;
  turn_ends: number | null;
  life: number; // The end of a room that never starts, and then the end of the match.
  start_by: number | null; // Set when the first player comes to a room of the line or of the server.
  n: number; // The last line.
  order: number;
  cut: boolean; // The match was longer than one can be.
  verdict: Verdict | null;
  until: number | null; // When the connections close after the end.
  forget: number | null; // When nothing is left of it.
  over_at?: number; // The first end. A result that comes later never lets the record stay longer than its time from here.
  last: number | null; // The end that the match has from outside, such as that of a match of a tournament.
  from?: number; // When a match over days began. Each move moves its end, up to a year from here.
  rests?: number; // The app used up its day. A match over days goes on then, and no clock of it ran meanwhile.
  rules?: Judged; // Only with `referee: "rules"`.
};
export type Line = { n: number; at: number; type: string; seat?: number; only?: number; body?: Record<string, unknown> };
export type Happening =
  | { enter: number }
  | { drop: number }
  | { gone: number; why?: LeftWhy }
  | { say: RoomMessage; seat: number }
  | { private: unknown; seat: number }
  | { start: true }
  | { end: "closed" | "limit" }
  | { ending: Ending; waits: boolean }
  | { next: string | null } // The room of the rematch, or that there can be none now.
  | { judged: Said; of: number } // What the developer's server said to the question with this number.
  | { rest: number } // Until then.
  | { tick: true };
/**
 * `no`: why this message did nothing. `free`: seats that the app has to take back, and `ban` when the player cannot come again.
 * `nos`: moves that got no answer at once and are refused now, with what the rules said. `view`: everybody gets their view again. `paused`: the match stands still, and nobody heard it yet.
 */
export type Step = { state: State; lines: Line[]; no?: string; free: { seat: number; ban: boolean }[]; nos: { seat: number; id: number; reason: string; said?: string }[]; view?: true; paused?: true };

const seat = (status: Seat["status"], computer = false): Seat => ({ status, computer, ready: false, id: 0, done: 0, moved: 0, missed: 0, gone_by: null, order: 0, answer_by: null, result: null, again: false });
/** A match over days: only a missed clock ends a seat. */
export const overDays = (kind: Kind) => kind.away_seconds === null;
/** Clocks in a row that a player can miss before the seat is lost. */
export const missesOf = (kind: Kind) => kind.missed ?? (overDays(kind) ? 1 : ROOMS.missed);
/** `taken`: the seats of the players. `short`: a guest made it, so it waits no whole day for others. */
export const begin = (mode: Mode, kind: Kind, taken: number[], computers: number, now: number, { short = false, last = null }: { short?: boolean; last?: number | null } = {}): State => {
  const seats = Array.from({ length: kind.seats.most }, (_, i) => seat(taken.includes(i) ? "expected" : "free"));
  put(seats, computers);
  return {
    phase: "open", mode, seats, round: 0, seed: "", starts: 0, round_ends: null, turn: null, turn_ends: null,
    life: last ?? now + (overDays(kind) && !short ? ROOMS.waits.days : ROOMS.waits.usual) * HOUR,
    start_by: null,
    n: 0, order: 0, cut: false, verdict: null, until: null, forget: null, last,
    ...(kind.referee === "rules" && { rules: unasked() }),
  };
};
/** Computers take the last free seats, so that the next player who joins finds the first ones. False: they don't fit. */
function put(seats: Seat[], computers: number) {
  const free = seats.flatMap((one, i) => (one.status === "free" || one.computer ? [i] : []));
  if (computers > free.length) return false;
  free.forEach((i, at) => (seats[i] = at >= free.length - computers ? seat("here", true) : seat("free")));
  return true;
}

/** Players who are in the match, here or away for a moment. */
export const players = ({ seats }: State) => seats.flatMap(({ status, computer }, i) => (!computer && (status === "here" || status === "away") ? [i] : []));
const here = ({ seats }: State) => seats.flatMap(({ status, computer }, i) => (!computer && status === "here" ? [i] : []));
const computers = ({ seats }: State) => seats.filter(({ computer }) => computer).length;
const host = (state: State) => players(state)[0];
/** The seats that are here while a lost signal keeps somebody waiting: a room has to look for one itself, because nobody tells it. */
export const watched = (state: State, kind: Kind) => (state.phase === "running" && !overDays(kind) && here(state).length > 1 ? here(state) : []);

/** Players whose move the match waits for. */
export const toMove = (state: State, { moves }: Kind) =>
  state.phase !== "running" ? [] : state.rules ? players(state).filter((i) => state.rules!.seats.includes(i)) : moves === "together" ? players(state).filter((i) => state.seats[i]!.moved < state.round && state.seats[i]!.done < state.round) : players(state).filter((i) => i === state.turn);
/** When this turn began, or this round. */
export const turnBegan = ({ starts, turn_ends, rules }: State, { moves, turn_seconds }: Kind) => rules ? rules.began : (moves === "turns" && turn_ends !== null && turn_seconds !== null ? turn_ends - turn_seconds * SECOND : starts);
/** When this turn is over, or this round. */
export const turnEnds = ({ turn_ends, round_ends }: State, { moves }: Kind) => (moves === "together" ? round_ends : turn_ends);
/** Whoever was never connected keeps the seat when the match begins: a server named them, they looked for a match over days, they chose one against what somebody left behind, or they joined one with the code. */
export const staysSeated = ({ mode }: State, kind: Kind) => mode === "server" || mode === "found" || mode === "against" || (mode === "private" && overDays(kind));

/** Whether the match can begin now. The room then asks the app. */
export function wantsStart(state: State, kind: Kind, now: number) {
  if (state.phase !== "open") return false;
  const there = here(state);
  if (state.mode === "private") {
    const ready = (i: number) => state.seats[i]!.ready;
    if (!there.length || !there.every(ready)) return false;
    // Nobody has to be there for a match over days. So it begins when no seat is free any more, or when the first player is ready as well.
    if (overDays(kind)) return players(state).length + computers(state) >= kind.seats.least && (state.seats.every(({ status }) => status !== "free") || ready(host(state)!));
    // Everybody with a seat is waited for, until they are back or their time to come back is over.
    return there.length + computers(state) >= kind.seats.least && state.seats.every(({ status, computer }, i) => status === "free" || computer || ready(i));
  }
  // Whoever is only in the app, and not here, is still expected.
  if (state.mode === "found" || state.mode === "against" || (state.mode === "server" && overDays(kind))) return true;
  const all = state.seats.every(({ status }) => status === "free" || status === "here");
  return (all || (state.start_by !== null && now >= state.start_by)) && there.length > 0 && there.length + computers(state) >= kind.seats.least;
}
/** Whether there is another match: everybody who is here asked for it, and enough are. Over days everybody who is still in it has to ask, because they are seldom here together. */
export function wantsAgain(state: State, kind: Kind) {
  const asked = overDays(kind) ? players(state) : here(state);
  return state.phase === "ended" && canAgain(state, kind) && here(state).length > 0 && asked.length + computers(state) >= kind.seats.least && asked.every((i) => state.seats[i]!.again);
}
const canAgain = (state: State, kind: Kind) => kind.rematch && (state.mode === "private" || state.mode === "line" || state.mode === "found") && state.until !== null;

/** When the next clock runs out, or null. */
export function nextDue(state: State): number | null {
  const all: (number | null)[] = [state.until, state.forget];
  if (state.phase === "open") all.push(state.life, state.start_by);
  // While the developer's server is asked, no clock of the match runs.
  const stands = state.phase === "running" && !!state.rules && state.rules.since !== null;
  if (state.phase === "running") all.push(state.life, ...(stands ? [] : [state.round_ends, state.turn_ends]));
  if (state.phase === "open" || (state.phase === "running" && !stands) || state.phase === "over") all.push(...state.seats.map(({ gone_by }) => gone_by));
  if (state.phase === "over") all.push(...state.seats.flatMap(({ answer_by, result }) => (result ? [] : [answer_by])));
  return all.reduce<number | null>((least, one) => (one !== null && (least === null || one < least) ? one : least), null);
}

/** Places without those who went: they stand behind everybody else, the last to go first. Two games that say the same give the same text. */
function settled(state: State, result: RoomResult): RoomResult {
  const left = result.filter(({ seat }) => !state.seats[seat]!.order);
  const gone = state.seats.flatMap(({ order }, seat) => (order ? [{ seat, order }] : []));
  return [
    ...left.map(({ place, ...one }) => ({ seat: one.seat, place: 1 + left.filter((other) => other.place < place).length, ...(one.score !== undefined && { score: one.score }) })),
    ...gone.map(({ seat, order }) => ({ seat, place: left.length + 1 + gone.filter((other) => other.order > order).length })),
  ].sort((one, other) => one.seat - other.seat);
}

/** One happening. Clocks that ran out before it come first, each at the moment when it was due. So the time of the server decides, and not whether the alarm or the message came first. */
export function step(before: State, kind: Kind, happening: Happening, now: number, seed: () => string): Step {
  const state = structuredClone(before);
  const step: Step = { state, lines: [], free: [], nos: [] };
  const { rules } = state;
  let at = now;
  const say = (type: string, more: Pick<Line, "seat" | "only" | "body"> = {}) => void step.lines.push({ n: ++state.n, at, type, ...more });
  const isIn = (i: number) => state.seats[i]!.computer || players(state).includes(i);
  const open = () => state.phase === "open" || state.phase === "starting";
  const inMatch = () => state.phase === "running" || state.phase === "over";

  const finish = (why: Why, result: RoomResult | null = null, disputed: number[] = []) => {
    state.phase = "ending";
    state.verdict = { why, result, gone: state.seats.flatMap(({ order }, i) => (order ? [i] : [])), disputed, ...(rules && { rules: true as const }) };
    state.turn = state.turn_ends = state.round_ends = state.start_by = null;
    if (rules) Object.assign(rules, { clock: clockOf(state, at), ran: null, asks: [], asked: null, since: null, next: null, seats: [], paused: false });
    for (const one of state.seats) one.gone_by = one.answer_by = null;
  };

  /** Whoever comes and goes all the time in a match writes no more lines, or a player who is losing could use up all that a match has. */
  const quiet = ({ comes = 0 }: Seat) => inMatch() && comes > ROOMS.lines / 8 / state.seats.length;
  /** In an open private room the time to come back runs only while somebody else is there. So the one who made it can leave the game to send the code. Whoever joined and never connected has as long. */
  const awaited = () => {
    if (!open() || state.mode !== "private" || kind.away_seconds === null) return;
    const waits = here(state).length > 0;
    state.seats.forEach((one, i) => {
      if (one.status !== "away" && one.status !== "expected") return;
      if (!waits) one.gone_by = null;
      else if (one.gone_by === null) {
        one.gone_by = now + kind.away_seconds! * SECOND;
        if (one.status === "away") say("away", { seat: i, body: { gone_at: one.gone_by } });
      }
    });
  };

  const canPlay = (i: number) => isIn(i) && state.seats[i]!.done < state.round;
  const turnTo = (from: number) => {
    const seats = state.seats.length;
    const next = Array.from({ length: seats }, (_, i) => (from + i) % seats).find(canPlay);
    state.turn = next ?? null;
    state.turn_ends = next === undefined ? null : Math.max(at, state.starts, state.rests ?? 0) + kind.turn_seconds! * SECOND;
  };
  const nextRound = () => {
    if (state.round >= kind.rounds) return over();
    state.round++;
    state.seed = seed();
    state.starts = at + ROOMS.ahead * SECOND;
    state.round_ends = kind.round_seconds === null ? null : state.starts + kind.round_seconds * SECOND;
    if (kind.moves === "turns") turnTo((state.round - 1) % state.seats.length);
    say("round", { body: { round: state.round, seed: state.seed, starts_at: state.starts, ends_at: state.round_ends, ...(kind.moves === "turns" && { turn: state.turn, turn_ends_at: state.turn_ends }) } });
  };
  const endRound = () => {
    if (kind.moves === "together") say("shown", { body: { round: state.round } });
    nextRound();
  };
  function over() {
    state.phase = "over";
    state.turn = state.turn_ends = state.round_ends = null;
    if (kind.referee === "none") return decide();
    for (const i of players(state)) wait(i);
    say("over");
    decide();
  }
  /** The time to answer. For somebody who is away it begins when they are back, unless it is a match over days. */
  const wait = (i: number) => {
    const one = state.seats[i]!;
    if (!one.late) one.answer_by = overDays(kind) ? (one.answer_by ?? at + ROOMS.answer.days * SECOND) : one.status === "here" ? at + ROOMS.answer.usual * SECOND : null;
  };
  /** What the games say, once all have, or their time is up. Whoever stays silent accepts what the others said, and whoever closed the game after the last round as well. */
  function decide() {
    const all = state.phase === "over" ? state.seats.flatMap(({ status, computer, order }, i) => (computer || status === "free" || order ? [] : [i])) : players(state);
    const said = all.flatMap((i) => (state.seats[i]!.result ? [{ i, text: JSON.stringify(settled(state, state.seats[i]!.result!)) }] : []));
    const same = said.length > 0 && said.every(({ text }) => text === said[0]!.text);
    const result = same ? (JSON.parse(said[0]!.text) as RoomResult) : null;
    if (state.phase === "running") {
      // Before the last round only when everybody says the same.
      if (!result || said.length < all.length) return;
    } else if (kind.referee !== "none" && all.some((i) => !state.seats[i]!.result && !state.seats[i]!.late)) return;
    if (kind.referee === "server") return finish("server", result);
    if (result || kind.referee === "none") return finish(state.cut && !result ? "too_long" : "result", result);
    if (!said.length) return finish(state.cut ? "too_long" : players(state).length ? "disputed" : "empty");
    finish("disputed", null, said.map(({ i }) => i));
  }
  /** Looks at what is left after a change of who is in it, or of what somebody did. */
  const look = (left: boolean) => {
    // Nobody holds a seat any more, so nobody comes.
    if (state.phase === "open" && left && state.seats.every(({ status, computer }) => computer || status === "free")) return finish("empty");
    if (state.phase === "over") return decide(); // Everything was played, so nobody can lose any more.
    if (!inMatch()) return;
    const all = players(state);
    if (left) {
      // Leaving never saves anybody from a loss against what somebody left behind.
      if (!all.length) return state.mode === "against" ? finish("walkover", settled(state, [{ seat: state.seats.findIndex(({ computer }) => computer), place: 1 }])) : finish("empty");
      // In a tournament the server decides: with `stop` whoever loses could leave, and play the same game again.
      if (kind.when_left === "stop" && state.mode !== "cup") return finish("stopped");
      if (all.length === 1 && !computers(state)) {
        if (kind.referee === "server") return finish("server");
        // Their own game can have said before that they lost, or that nobody won. A better place than the first is none, so that is no trick.
        const { result } = state.seats[all[0]!]!;
        const lost = !!result && result.some(({ seat, place }) => seat !== all[0] && place <= result.find((one) => one.seat === all[0])!.place);
        return lost ? finish("result", result) : finish("walkover", settled(state, [{ seat: all[0]!, place: 1 }]));
      }
    }
    if (rules) return; // What follows is up to the developer's server.
    decide();
    if (state.phase !== "running") return;
    const ends = all.every((i) => state.seats[i]!.done >= state.round) || (kind.moves === "together" && state.seats.every(({ moved, done }, i) => !isIn(i) || moved >= state.round || done >= state.round));
    if (ends) return endRound();
    if (state.turn !== null && !canPlay(state.turn)) {
      turnTo(state.turn);
      if (state.turn !== null) say("turn", { body: { turn: state.turn, turn_ends_at: state.turn_ends } });
    }
  };
  const lose = (i: number, type: "gone" | "left") => {
    const one = state.seats[i]!;
    if (state.phase === "open") {
      // Nobody has lost anything yet: another player can have the seat.
      state.seats[i] = seat("free");
      step.free.push({ seat: i, ban: false });
    } else if (state.phase === "over") Object.assign(one, { status: "gone", late: true, gone_by: null, answer_by: null });
    else Object.assign(one, { status: "gone", order: ++state.order, gone_by: null, answer_by: null });
    say(type, { seat: i });
  };
  const miss = (i: number) => {
    const one = state.seats[i]!;
    one.missed++;
    say("missed", { seat: i, body: { round: state.round } });
    if (one.computer || one.missed < missesOf(kind)) return false;
    lose(i, "gone");
    return true;
  };

  /* ---- A match that the developer's server judges: rules.ts. ---- */

  const ask = (one: Ask) => {
    if (rules!.since === null) Object.assign(rules!, { clock: clockOf(state, at), since: at });
    rules!.asks.push(one);
  };
  /** The clocks stood still since the first question. So they get that time back. */
  const stood = () => {
    if (rules!.since === null) return;
    if (state.turn_ends !== null) state.turn_ends += at - rules!.since;
    for (const one of state.seats) if (one.gone_by !== null) one.gone_by += at - Math.max(rules!.since, one.gone_by - kind.away_seconds! * SECOND);
    rules!.since = rules!.asks.length ? at : null;
    rules!.ran = Math.max(at, state.rests ?? 0);
  };
  const answered = () => {
    rules!.asks.shift();
    Object.assign(rules!, { asked: null, next: null, bad: 0, down: 0 });
    // Whoever heard of the pause has to hear that it is over.
    if (rules!.paused) step.view = true;
    rules!.paused = false;
    stood();
  };
  /** Takes the first one that waits, until there is one to ask about. */
  const proceed = () => {
    while (state.phase === "running" && rules!.asked === null && rules!.asks.length) {
      const first = rules!.asks[0]!;
      if (first.is === "move" && (rules!.turn !== first.turn || !rules!.seats.includes(first.seat) || !isIn(first.seat))) {
        step.nos.push({ seat: first.seat, id: first.id, reason: "round_over" });
        answered();
      } else if (first.is === "left" && !first.out) {
        first.out = true;
        lose(first.seat, first.why === "chose" ? "left" : "gone");
        look(true);
      } else rules!.asked = ++rules!.count;
    }
  };
  /** A seat is empty for good. While a question is open that waits behind it: a move that came first can have won. */
  const goes = (i: number, type: "gone" | "left", why: LeftWhy) => {
    if (!rules || state.phase !== "running") return lose(i, type), look(true);
    // Nothing of somebody who is deleted goes out any more.
    if (why === "deleted") {
      const [open] = rules.asks;
      if (rules.asked !== null && open!.is === "move" && open!.seat === i) answered();
      rules.asks = rules.asks.filter((one) => one.is !== "move" || one.seat !== i);
    }
    if (rules.asks.some((one) => one.is === "left" && one.seat === i)) return proceed();
    ask({ is: "left", seat: i, why });
    proceed();
  };
  const judge = (said: Said) => {
    const [first] = rules!.asks as [Ask];
    if ("failed" in said) {
      const wait = RULES.waits[overDays(kind) ? "days" : "usual"];
      if (said.failed === "event" && ++rules!.bad >= RULES.tries[first.is === "move" ? "move" : "usual"]) {
        // The server is well, and nothing helps with this one.
        if (first.is !== "move") return finish("rules_failed");
        const me = state.seats[first.seat]!;
        me.noes = (me.noes ?? 0) + 1;
        step.nos.push({ seat: first.seat, id: first.id, reason: "rules_failed" });
        return answered();
      }
      if (at >= rules!.since! + RULES.silent[overDays(kind) ? "days" : "usual"] * SECOND) return finish("rules_failed");
      if (said.failed === "server" && !rules!.paused) rules!.paused = step.paused = true;
      rules!.next = at + (said.failed === "server" ? wait[Math.min(rules!.down++, wait.length - 1)]! : 1) * SECOND;
      return;
    }
    const { answer } = said;
    answered();
    if ("no" in answer) {
      const { seat, id } = first as Extract<Ask, { is: "move" }>;
      state.seats[seat]!.noes = (state.seats[seat]!.noes ?? 0) + 1;
      return void step.nos.push({ seat, id, reason: "rules", said: answer.no });
    }
    if ("void" in answer) return finish("void");
    rules!.step++;
    step.view = true;
    if (first.is === "move") {
      state.seats[first.seat]!.missed = 0;
      rules!.idle = 0;
      say("move", { seat: first.seat, body: { round: 1, move: first.move, id: first.id } });
      goesOn();
    }
    if ("result" in answer) return finish("result", settled(state, answer.result));
    const { n, seats, seconds } = answer.turn;
    rules!.seats = seats;
    if (n === rules!.turn) return;
    Object.assign(rules!, { turn: n, began: at });
    state.turn_ends = Math.max(at, state.rests ?? 0) + (seconds ?? kind.turn_seconds!) * SECOND; // Nobody can move before the rest is over.
    for (const one of state.seats) one.noes = 0;
  };

  /** Each move over days, and each turn that somebody missed, gives the match more time, up to a year. */
  function goesOn() {
    if (overDays(kind) && state.from !== undefined && state.last === null) state.life = Math.min(state.from + ROOMS.life.most * HOUR, at + ROOMS.life.days * HOUR);
  }

  /** One clock that ran out. */
  const clock = () => {
    const late = state.seats.flatMap(({ gone_by }, i) => (gone_by !== null && gone_by <= now ? [i] : []));
    if ((open() || inMatch()) && late.some((i) => state.seats[i]!.gone_by === at)) {
      // All of them before anything follows: when all went, nobody has won.
      late.sort((one, other) => state.seats[one]!.gone_by! - state.seats[other]!.gone_by!).forEach((i) => lose(i, "gone"));
      look(true);
      if (!rules || state.phase !== "running") return;
      for (const seat of late) ask({ is: "left", seat, why: "away", out: true });
      return proceed();
    }
    if (state.phase === "open") {
      if (state.life === at) return finish("empty");
      state.start_by = null;
      // Enough are here: the room asks the app, as soon as it sees this.
      return wantsStart({ ...state, start_by: at }, kind, at) ? void (state.phase = "starting") : finish("empty");
    }
    if (state.phase === "running") {
      if (state.life === at) return cut();
      if (rules) {
        const slow = toMove(state, kind);
        rules.seats = [];
        state.turn_ends = null;
        rules.idle = (rules.idle ?? 0) + 1;
        if (rules.idle > RULES.idle) return finish("rules_failed");
        goesOn(); // Or whoever is losing could wait until the match is too old, where more than one turn can be missed. The same below.
        if (slow.map(miss).some(Boolean)) look(true);
        if (state.phase !== "running") return;
        ask({ is: "time_up", seats: slow });
        return proceed();
      }
      if (state.round_ends === at) {
        const out = kind.moves === "together" ? state.seats.flatMap(({ moved, done }, i) => (isIn(i) && moved < state.round && done < state.round ? [i] : [])) : [];
        if (out.length) goesOn();
        if (out.map(miss).some(Boolean)) {
          const round = state.round;
          look(true);
          if (state.phase !== "running" || state.round !== round) return;
        }
        return endRound();
      }
      const turn = state.turn!;
      const left = miss(turn);
      goesOn();
      turnTo(turn + 1);
      if (left) look(true);
      if (state.phase === "running" && state.turn !== null) say("turn", { body: { turn: state.turn, turn_ends_at: state.turn_ends } });
      return;
    }
    if (state.phase === "over") {
      // A clock that ran out has to change something, or it would be due for ever.
      for (const one of state.seats) if (one.answer_by !== null && one.answer_by <= at) Object.assign(one, { late: true, answer_by: null });
      return decide();
    }
  };
  const cut = () => {
    state.cut = true;
    if (rules) return finish("too_long");
    over();
  };
  /** No room writes without an end, whatever its players do in it: each line is a row with the whole state. */
  const most = () => {
    if (state.n < ROOMS.lines) return;
    if (state.phase === "open") return finish("empty");
    if (state.phase === "running") cut();
    if (state.phase !== "over" || state.n < ROOMS.lines + TAIL) return;
    for (const i of players(state)) Object.assign(state.seats[i]!, { late: true, answer_by: null });
    decide();
  };
  const clocks = () => {
    for (let due = nextDue(state); due !== null && due <= now && !["ending", "waits", "ended"].includes(state.phase); due = nextDue(state)) {
      at = due;
      clock();
      if (state.phase === "starting") break; // It goes on with the answer of the app.
      most();
    }
    at = now;
  };

  const refuse = (reason: string) => void (step.no = reason);
  const hear = (i: number, message: RoomMessage) => {
    const me = state.seats[i]!;
    if ("leave" in message) return isIn(i) && state.phase !== "ending" && state.phase !== "waits" ? goes(i, "left", "chose") : undefined;
    if (!isIn(i)) return refuse("not_allowed");
    if (state.rests !== undefined && now < state.rests && inMatch()) return refuse("over_budget");
    if ("ready" in message) {
      if (state.phase !== "open") return refuse("not_allowed");
      // Whoever used up the changes can still get ready, or the match would never start.
      if (me.ready === message.ready || ((me.readied ?? 0) >= ROOMS.changes && !message.ready)) return refuse("not_allowed");
      me.readied = (me.readied ?? 0) + 1;
      me.ready = message.ready;
      return say("ready", { seat: i, body: { ready: me.ready } });
    }
    if ("remove" in message || "fill" in message) {
      if (state.phase !== "open" || state.mode !== "private" || host(state) !== i) return refuse("not_allowed");
      if ("fill" in message) {
        if (!kind.computers || !put(state.seats, message.fill)) return refuse("not_allowed");
        return say("computers", { body: { seats: state.seats.flatMap(({ computer }, at) => (computer ? [at] : [])) } });
      }
      const other = state.seats[message.remove];
      if (!other || other.computer || other.status === "free" || message.remove === i) return refuse("not_allowed");
      state.seats[message.remove] = seat("free");
      step.free.push({ seat: message.remove, ban: true });
      return say("left", { seat: message.remove });
    }
    if ("again" in message) {
      if (state.phase !== "ended" || !canAgain(state, kind)) return refuse("not_allowed");
      if (me.again) return;
      me.again = true;
      return say("again", { seat: i });
    }
    if (rules) {
      if (!("move" in message)) return refuse("not_allowed");
      if (message.id <= me.id) return refuse("already_moved");
      if (state.phase !== "running") return refuse(open() ? "too_early" : "round_over");
      if (message.as !== undefined || message.next !== undefined || message.round !== 1) return refuse("not_allowed");
      if (rules.asks.some((one) => (one.is === "move" || one.is === "left") && one.seat === i)) return refuse("too_early"); // The one before has no answer yet, or they left.
      if (!rules.seats.includes(i)) return refuse("not_your_turn");
      if ((me.noes ?? 0) >= RULES.noes) return refuse("slow_down");
      me.id = message.id;
      ask({ is: "move", seat: i, id: message.id, turn: rules.turn, move: message.move });
      return proceed();
    }
    if ("result" in message) {
      if (!inMatch() || (state.round === 1 && now < state.starts)) return refuse(state.phase === "running" || open() ? "too_early" : "round_over");
      const named = new Set(message.result.map(({ seat }) => seat));
      // A seat that is gone may be left out: its place is known.
      if (message.result.some(({ seat }) => !state.seats[seat] || state.seats[seat]!.status === "free") || state.seats.some((_, seat) => isIn(seat) && !named.has(seat))) return refuse("result_missing_seat");
      const same = JSON.stringify(me.result) === JSON.stringify(message.result);
      // Each other one is a line with the whole state, so one player could end a match with them.
      if (!same && (me.resulted ?? 0) >= ROOMS.changes) return refuse("not_allowed");
      if (!same) me.resulted = (me.resulted ?? 0) + 1;
      me.result = message.result;
      if (!same) say("reported", { seat: i, body: { result: message.result } });
      return look(false);
    }
    const round = "done" in message ? message.done : message.round;
    if ("move" in message && message.id <= me.id) return refuse("already_moved");
    if (open() || (state.phase === "running" && (round > state.round || now < state.starts))) return refuse("too_early");
    if (state.phase !== "running" || round < state.round) return refuse("round_over");
    if ("done" in message) {
      if (me.done >= round) return;
      me.done = round;
      say("done", { seat: i, body: { round } });
      return look(false);
    }
    // The first player who is connected plays for the computers.
    const as = message.as ?? i;
    if (as !== i && (!state.seats[as]?.computer || here(state)[0] !== i)) return refuse("not_allowed");
    const one = state.seats[as]!;
    if (one.done >= round) return refuse("round_over");
    if (kind.moves === "turns" && state.turn !== as) return refuse("not_your_turn");
    if (kind.moves === "together" && one.moved >= round) return refuse("already_moved");
    me.id = message.id;
    one.moved = round;
    one.missed = 0;
    if (kind.moves === "turns") turnTo(message.next !== undefined && message.next < state.seats.length ? message.next : as + 1);
    goesOn();
    say("move", { seat: as, body: { round, move: message.move, id: message.id, ...(kind.moves === "turns" && { turn: state.turn, turn_ends_at: state.turn_ends }) } });
    look(false);
  };

  if ("ending" in happening) {
    const { ending, waits } = happening;
    say("ended", { body: { ...ending } });
    const judged = waits || state.phase === "waits";
    state.phase = waits ? "waits" : "ended";
    // Over days nobody is there at the same moment, so a rematch can be asked for as long as the record stays.
    state.until = now + (overDays(kind) ? ROOMS.record.hours * HOUR : ROOMS.rematch * SECOND);
    state.over_at ??= now;
    // 24 hours after the end, and after the answer of the server, but never more than 7 days after the end.
    state.forget = judged ? Math.min(waits ? Infinity : now + ROOMS.record.hours * HOUR, state.over_at + ROOMS.record.days * DAY) : state.over_at + ROOMS.record.hours * HOUR;
    return step;
  }
  if ("next" in happening) {
    if (happening.next) say("again", { body: { room: happening.next } });
    else for (const one of state.seats) one.again = false;
    return step;
  }
  if ("start" in happening) {
    if (state.phase !== "starting") return step;
    state.phase = "running";
    state.start_by = null;
    state.life = Math.min(state.last ?? Infinity, now + (overDays(kind) ? ROOMS.life.days : ROOMS.life.usual) * HOUR);
    state.seats.forEach((one, i) => {
      if (one.status !== "expected") return;
      if (!staysSeated(state, kind)) state.seats[i] = seat("free");
      else if (overDays(kind)) one.status = "away";
      else lose(i, "gone");
    });
    for (const i of players(state)) if (state.seats[i]!.status === "away" && kind.away_seconds !== null) state.seats[i]!.gone_by = now + kind.away_seconds * SECOND;
    if (overDays(kind)) state.from = now;
    if (rules) Object.assign(state, { round: 1, starts: now }), (rules.ran = now);
    else nextRound();
    if (state.order) look(true);
    if (rules && state.phase === "running") ask({ is: "start" }), proceed();
    return step;
  }
  clocks();
  if ("end" in happening) {
    if (state.phase !== "ended") finish(happening.end);
  } else if ("say" in happening) hear(happening.seat, happening.say);
  else if ("private" in happening) {
    if (!open() && !inMatch()) refuse("no_room");
    else say("private", { only: happening.seat, body: { data: happening.private } });
  } else if ("judged" in happening) {
    if (rules && state.phase === "running" && rules.asked === happening.of) judge(happening.judged), proceed();
  } else if ("rest" in happening) {
    if (inMatch() && (state.rests ?? 0) < happening.rest) {
      if (rules) Object.assign(rules, { clock: clockOf(state, now), ran: happening.rest });
      state.rests = happening.rest;
      for (const clock of ["round_ends", "turn_ends"] as const) if (state[clock] !== null) state[clock]! += happening.rest - now;
    }
  } else if ("gone" in happening) {
    if ((open() || inMatch() || state.phase === "ended") && !state.seats[happening.gone]!.computer && !["free", "gone"].includes(state.seats[happening.gone]!.status)) goes(happening.gone, "gone", happening.why ?? "chose");
  } else if ("enter" in happening) {
    const i = happening.enter;
    const one = state.seats[i]!;
    if (state.n >= ROOMS.lines + TAIL) refuse("no_room"); // Each time somebody comes back is two lines.
    else if (one.status === "gone") refuse(inMatch() ? "room_started" : "no_room");
    else if ((one.status === "free" || one.computer || one.status === "expected") && state.phase !== "open") refuse("room_started");
    else if (one.status === "away") {
      Object.assign(one, { status: "here", gone_by: null });
      if (inMatch()) one.comes = (one.comes ?? 0) + 1;
      if (!quiet(one)) say("back", { seat: i });
      if (state.phase === "over") wait(i);
    } else if (one.status !== "here" || one.computer) {
      state.seats[i] = seat("here");
      say("joined", { seat: i });
      if (state.mode === "line" || state.mode === "server") state.start_by ??= now + ROOMS.start[state.mode] * SECOND;
    }
  } else if ("drop" in happening) {
    const i = happening.drop;
    const one = state.seats[i]!;
    if (one.status === "here" && !one.computer) {
      one.status = "away";
      if ((inMatch() || (open() && state.mode === "private" && here(state).length > 0)) && kind.away_seconds !== null) one.gone_by = now + kind.away_seconds * SECOND;
      if (state.phase === "over" && !overDays(kind)) one.answer_by = null;
      if (!quiet(one)) say("away", { seat: i, ...(one.gone_by !== null && { body: { gone_at: one.gone_by } }) });
    }
  }
  awaited();
  most();
  if (wantsStart(state, kind, now)) state.phase = "starting";
  return step;
}

/**
 * What one seat may read of a line, or null for nothing. Live lines and those that come again go through it.
 * While a round goes on in which all move together, the others learn that a seat moved, and nothing of the move.
 */
export function seenBy({ only, body, ...line }: Line, seat: number, state: State, kind: Kind): Record<string, unknown> | null {
  if (only !== undefined && only !== seat) return null;
  if (line.type === "reported") return line;
  // What the others may know of a move is in their view.
  if (line.type === "move" && kind.referee === "rules" && line.seat !== seat) return { ...line, type: "moved" };
  if (line.type === "move" && kind.moves === "together" && line.seat !== seat && state.phase === "running" && body?.round === state.round) return { ...line, type: "moved", round: body.round };
  return { ...line, ...body };
}
