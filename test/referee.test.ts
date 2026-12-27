import { describe, expect, it } from "vitest";
import { type Happening, type Kind, type Line, type Mode, type State, type Step, begin, nextDue, seenBy, step, wantsAgain } from "../worker/live-room/referee";
import { clockOf, misfit, questionOf } from "../worker/live-room/rules";
import { ROOMS, RULES } from "../worker/numbers";
import type { RoomMessage, RulesAnswer } from "../worker/schemas";

/* All rules of a match: worker/live-room/referee.ts. No object and no connection. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const S = 1000;
const HOUR = 3600 * S;
const KIND: Kind = { seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30, round_seconds: null, rounds: 1, away_seconds: 60, when_left: "last", rematch: true, computers: false, referee: "agree", missed: null };
const DAYS: Partial<Kind> = { away_seconds: null, turn_seconds: 86_400 };

/** A match that a test plays. `say` and the others take the seconds since the start. */
function match(more: Partial<Kind> = {}, mode: Mode = "line", taken = [0, 1], computers = 0) {
  const kind = { ...KIND, ...more };
  let state: State = begin(mode, kind, taken, computers, NOW);
  const lines: Line[] = [];
  const free: { seat: number; ban: boolean }[] = [];
  let no: string | undefined;
  let said: Step;
  const does = (happening: Happening, seconds = 0) => {
    said = step(state, kind, happening, NOW + seconds * S, () => "seed");
    state = said.state;
    lines.push(...said.lines);
    free.push(...said.free);
    no = said.no;
    return said.lines;
  };
  const say = (seat: number, message: RoomMessage, seconds = 4) => (does({ say: message, seat }, seconds), no);
  let id = 0;
  return {
    kind, lines, free, does, say,
    get state() { return state; },
    get no() { return no; },
    /** All of the last step. */
    get said() { return said; },
    enter: (...seats: number[]) => seats.forEach((seat) => does({ enter: seat })),
    /** Everybody is here, and the app agreed. */
    go(...seats: number[]) {
      (seats.length ? seats : taken).forEach((seat) => does({ enter: seat }));
      expect(state.phase).toBe("starting");
      does({ start: true });
      expect(state.phase).toBe("running");
    },
    move: (seat: number, seconds = 4, more: object = {}) => say(seat, { id: ++id, round: state.round, move: { x: id }, ...more }, seconds),
    result: (seat: number, places: number[], seconds = 5) => say(seat, { result: places.map((place, i) => ({ seat: i, place })) }, seconds),
    types: () => lines.map(({ type }) => type),
    last: () => lines.at(-1)!,
  };
}

describe("before the start", () => {
  it("begins a private match when all who are connected are ready and enough are there", () => {
    const one = match({ seats: { least: 2, most: 4 } }, "private", [0, 1]);
    one.enter(0);
    expect(one.say(0, { ready: true }, 0)).toBeUndefined();
    expect(one.state.phase).toBe("open");
    one.enter(1);
    one.say(1, { ready: true }, 1);
    expect(one.state.phase).toBe("starting");
    one.does({ enter: 2 });
    expect(one.no).toBe("room_started");
    one.does({ start: true }, 1);
    expect(one.state.seats.map(({ status }) => status)).toEqual(["here", "here", "free", "free"]);
    expect(one.last()).toMatchObject({ type: "round", at: NOW + S, body: { round: 1, seed: "seed", starts_at: NOW + 4 * S, ends_at: null, turn: 0, turn_ends_at: NOW + 34 * S } });
  });

  it("waits for everybody with a seat, as long as each of them has to come back", () => {
    const three = { seats: { least: 2, most: 4 } };
    // One joined with the code and never came, and one left the game before they were ready.
    const one = match(three, "private", [0, 1, 2]);
    one.enter(0, 1);
    one.say(0, { ready: true }, 1);
    one.say(1, { ready: true }, 2);
    expect(one.state.phase).toBe("open");
    one.does({ enter: 2 }, 30);
    one.does({ drop: 2 }, 40);
    one.does({ tick: true }, 99);
    expect(one.state.phase).toBe("open");
    one.does({ tick: true }, 100);
    expect([one.state.phase, one.free]).toEqual(["starting", [{ seat: 2, ban: false }]]);
    const never = match(three, "private", [0, 1, 2]);
    never.enter(0, 1);
    never.say(0, { ready: true }, 1);
    never.say(1, { ready: true }, 2);
    never.does({ tick: true }, 60);
    expect([never.state.phase, never.free]).toEqual(["starting", [{ seat: 2, ban: false }]]);
    // Whoever said that they are ready can be away for a moment.
    const away = match(three, "private", [0, 1, 2]);
    away.enter(0, 1, 2);
    for (const seat of [2, 1]) away.say(seat, { ready: true }, 1);
    away.does({ drop: 2 }, 2);
    away.say(0, { ready: true }, 3);
    expect(away.state.phase).toBe("starting");
  });

  it("begins a match over days among friends when the first of them says so, or when it is full", () => {
    const many = { ...DAYS, seats: { least: 2, most: 3 } };
    const one = match(many, "private", [0]);
    one.enter(0);
    one.does({ drop: 0 }, 5); // They send the code.
    one.does({ enter: 1 }, 600);
    one.say(1, { ready: true }, 601);
    expect(one.state.phase).toBe("open"); // A third one can still come.
    one.does({ enter: 0 }, 700);
    one.say(0, { ready: true }, 701);
    expect(one.state.phase).toBe("starting");
    const full = match(many, "private", [0]);
    full.enter(0);
    full.does({ drop: 0 }, 5);
    for (const seat of [1, 2]) (full.does({ enter: seat }, 600), full.say(seat, { ready: true }, 601));
    expect(full.state.phase).toBe("starting");
    // Whoever joined keeps the seat, also when their game never connected.
    const joined = match(many, "private", [0, 1, 2]);
    joined.enter(0, 1);
    for (const seat of [1, 0]) joined.say(seat, { ready: true }, 1);
    joined.does({ start: true }, 2);
    expect(joined.state.seats.map(({ status }) => status)).toEqual(["here", "here", "away"]);
  });

  it("lets only the first seat remove players and set computers, and the next one takes over", () => {
    const one = match({ seats: { least: 2, most: 4 }, computers: true }, "private", [0, 1, 2]);
    one.enter(0, 1, 2);
    expect([one.say(1, { remove: 2 }, 0), one.say(1, { fill: 1 }, 0), one.say(0, { fill: 2 }, 0), one.say(0, { remove: 0 }, 0)]).toEqual(Array(4).fill("not_allowed"));
    expect(one.say(0, { fill: 1 }, 0)).toBeUndefined();
    expect(one.state.seats.map(({ computer }) => computer)).toEqual([false, false, false, true]);
    expect(one.say(0, { remove: 2 }, 0)).toBeUndefined();
    one.say(0, { leave: true }, 0);
    expect(one.free).toEqual([{ seat: 2, ban: true }, { seat: 0, ban: false }]);
    expect(one.say(1, { fill: 0 }, 0)).toBeUndefined();
    one.say(1, { leave: true }, 0);
    expect(one.state.verdict).toMatchObject({ why: "empty", result: null });
  });

  it("gives a seat back when its player stays away, and never while a match over days waits", () => {
    const one = match({}, "private", [0, 1]);
    one.enter(0, 1);
    one.does({ drop: 1 }, 1);
    one.does({ tick: true }, 61);
    expect(one.free).toEqual([{ seat: 1, ban: false }]);
    one.does({ enter: 1 }, 62);
    expect(one.last()).toMatchObject({ type: "joined", seat: 1 });
    one.does({ tick: true }, 2 * 3600);
    expect(one.state.verdict!.why).toBe("empty");
    const slow = match(DAYS, "private", [0, 1]);
    slow.enter(0);
    slow.say(0, { ready: true }, 1);
    slow.does({ drop: 0 }, 2);
    expect(nextDue(slow.state)).toBe(NOW + 7 * 24 * HOUR);
    slow.does({ enter: 1 }, 3600);
    slow.say(1, { ready: true }, 3601);
    expect(slow.state.phase).toBe("starting");
  });

  it("keeps a private room whose first player left the game to send the code, and starts their clock when another one comes", () => {
    const one = match({}, "private", [0]);
    one.enter(0);
    one.does({ drop: 0 }, 5);
    expect([one.last().body, nextDue(one.state)]).toEqual([undefined, NOW + 2 * HOUR]);
    one.does({ enter: 1 }, 600);
    expect(one.last()).toMatchObject({ type: "away", seat: 0, body: { gone_at: NOW + 660 * S } });
    one.does({ drop: 1 }, 610); // Nobody waits any more.
    one.does({ tick: true }, 700);
    expect([one.free, one.state.phase]).toEqual([[], "open"]);
    one.does({ enter: 1 }, 700);
    one.does({ tick: true }, 760);
    expect(one.free).toEqual([{ seat: 0, ban: false }]);
    one.does({ drop: 1 }, 800);
    one.does({ tick: true }, 7200);
    expect(one.state.verdict!.why).toBe("empty");
  });

  it("starts from the line with all, or after 20 seconds with enough, and otherwise ends without a loser", () => {
    const three = { seats: { least: 2, most: 3 } };
    const some = match(three, "line", [0, 1, 2]);
    some.enter(0, 1);
    some.does({ tick: true }, 19);
    expect(some.state.phase).toBe("open");
    some.does({ tick: true }, 21);
    expect(some.state.phase).toBe("starting");
    const few = match(three, "line", [0, 1, 2]);
    few.enter(1);
    few.does({ tick: true }, 30);
    expect(few.state.verdict).toEqual({ why: "empty", result: null, gone: [], disputed: [] });
    const left = match({}, "line");
    left.enter(0);
    left.does({ gone: 1 }, 1);
    expect(left.state.phase).toBe("open");
    const server = match(three, "server", [0, 1, 2]);
    server.enter(0, 2);
    server.does({ tick: true }, 60);
    server.does({ start: true }, 60);
    expect([server.state.seats[1]!.status, server.state.phase]).toEqual(["gone", "running"]);
    const days = match(DAYS, "server");
    days.does({ tick: true }, 1);
    days.does({ start: true }, 1);
    expect(days.state.seats.map(({ status, gone_by }) => [status, gone_by])).toEqual([["away", null], ["away", null]]);
    const cup = match({}, "cup");
    cup.enter(0);
    cup.does({ tick: true }, 3600);
    expect(cup.state.phase).toBe("open");
  });
});

describe("moves", () => {
  it("goes round by round, with a new seat first, and passes over whoever is done", () => {
    const one = match({ rounds: 2, seats: { least: 2, most: 3 } }, "line", [0, 1, 2]);
    one.go();
    expect(one.move(0, 1)).toBe("too_early");
    expect([one.move(1), one.move(0)]).toEqual(["not_your_turn", undefined]);
    expect(one.last()).toMatchObject({ type: "move", seat: 0, body: { turn: 1, turn_ends_at: NOW + 34 * S } });
    one.say(1, { done: 1 });
    expect(one.last()).toMatchObject({ type: "turn", body: { turn: 2 } });
    expect([one.move(2), one.move(1), one.move(0)]).toEqual([undefined, "round_over", undefined]);
    expect(one.state.turn).toBe(2);
    expect(one.say(2, { done: 2 })).toBe("too_early");
    one.say(2, { done: 1 });
    one.say(0, { done: 1 });
    expect(one.last()).toMatchObject({ type: "round", body: { round: 2, turn: 1 } });
    expect(one.say(0, { id: 99, round: 1, move: 1 }, 8)).toBe("round_over");
  });

  it("takes `next`, and gives the turn to the next who can play when that seat is out", () => {
    const one = match({ seats: { least: 2, most: 4 } }, "line", [0, 1, 2, 3]);
    one.go();
    one.move(0, 4, { next: 2 });
    expect(one.state.turn).toBe(2);
    one.say(3, { leave: true });
    one.move(2, 5, { next: 3 });
    expect(one.state.turn).toBe(0);
    one.move(0, 5, { next: 15 });
    expect(one.state.turn).toBe(1);
  });

  it("counts a move that is sent again once", () => {
    const one = match({ moves: "free", turn_seconds: null });
    one.go();
    expect(one.say(0, { id: 5, round: 1, move: "a" })).toBeUndefined();
    expect([one.say(0, { id: 5, round: 1, move: "a" }), one.say(0, { id: 4, round: 1, move: "b" }), one.say(1, { id: 5, round: 1, move: "c" })]).toEqual(["already_moved", "already_moved", undefined]);
  });

  it("applies a clock before a move that comes after it, and gives up on a seat after three in a row", () => {
    const one = match({ seats: { least: 2, most: 3 } }, "line", [0, 1, 2]);
    one.go();
    expect(one.move(0, 33.5)).toBe("not_your_turn");
    expect(one.lines.filter(({ type }) => type === "missed" || type === "turn")).toMatchObject([{ at: NOW + 33 * S, seat: 0 }, { at: NOW + 33 * S, body: { turn: 1, turn_ends_at: NOW + 63 * S } }]);
    let at = 33.5;
    while (one.state.seats[0]!.status !== "gone" && at < 400) (one.move(1, at), one.move(2, at), one.does({ tick: true }, (at += 30)));
    expect(one.lines.filter(({ type, seat }) => type === "missed" && seat === 0)).toHaveLength(3);
    expect(one.state.phase).toBe("running");
    const days = match(DAYS);
    days.go();
    days.does({ tick: true }, 86_404);
    expect(days.state.verdict).toMatchObject({ why: "walkover", result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] });
  });

  it("holds a move back while all move together, also for whoever comes back", () => {
    const one = match({ moves: "together", turn_seconds: null, round_seconds: 20, rounds: 2 });
    one.go();
    one.move(0);
    const move = one.last();
    expect(seenBy(move, 1, one.state, one.kind)).toEqual({ n: move.n, at: move.at, type: "moved", seat: 0, round: 1 });
    expect(seenBy(move, 0, one.state, one.kind)).toMatchObject({ type: "move", move: { x: 1 } });
    expect(one.move(0)).toBe("already_moved");
    one.move(1);
    expect(one.types().slice(-3)).toEqual(["move", "shown", "round"]);
    expect(seenBy(move, 1, one.state, one.kind)).toMatchObject({ type: "move", move: { x: 1 } });
    one.does({ tick: true }, 27.5);
    expect(one.lines.slice(-4).map(({ type, seat }) => [type, seat])).toEqual([["missed", 0], ["missed", 1], ["shown", undefined], ["over", undefined]]);
  });

  it("gives a private message to one seat, and never shows what a game reported", () => {
    const one = match();
    one.go();
    one.does({ private: { cards: [1] }, seat: 1 });
    expect([seenBy(one.last(), 0, one.state, one.kind), seenBy(one.last(), 1, one.state, one.kind)]).toEqual([null, expect.objectContaining({ type: "private", data: { cards: [1] } })]);
    one.result(0, [1, 2]);
    expect(seenBy(one.last(), 1, one.state, one.kind)).toEqual({ n: one.last().n, at: one.last().at, type: "reported", seat: 0 });
  });

  it("lets the first connected player move for a computer, which is never gone", () => {
    const one = match({ seats: { least: 2, most: 3 }, computers: true, moves: "together", turn_seconds: null, round_seconds: 10, rounds: 9 }, "private", [0, 1]);
    one.enter(0, 1);
    one.say(0, { fill: 1 }, 0);
    one.say(0, { ready: true }, 0);
    one.say(1, { ready: true }, 0);
    one.does({ start: true });
    expect([one.move(1, 4, { as: 2 }), one.move(0, 4, { as: 1 }), one.move(0, 4, { as: 2 })]).toEqual(["not_allowed", "not_allowed", undefined]);
    expect(seenBy(one.last(), 1, one.state, one.kind)).toMatchObject({ type: "moved", seat: 2 });
    one.say(1, { leave: true });
    // One player and a computer: the match goes on.
    expect([one.state.phase, one.state.seats[2]!.status]).toEqual(["running", "here"]);
    one.say(0, { leave: true });
    expect(one.state.verdict!.why).toBe("empty");
  });

  it("ends a match that is too long, by time and by lines", () => {
    const one = match({ turn_seconds: 604_800 });
    one.go();
    one.does({ tick: true }, 3 * 3600);
    expect(one.state.phase).toBe("over");
    one.does({ tick: true }, 3 * 3600 + 30);
    expect(one.state.verdict).toMatchObject({ why: "too_long", disputed: [] });
    const many = match({ moves: "free", turn_seconds: null });
    many.go();
    while (many.state.phase === "running") many.move(0);
    expect(many.lines.at(-2)!.n).toBe(ROOMS.lines);
    many.result(0, [1, 2]);
    many.result(1, [1, 2]);
    expect(many.state.verdict!.why).toBe("result");
  });
});

describe("who leaves", () => {
  it("waits for somebody who lost the connection, and gives the win to the last", () => {
    const one = match();
    one.go();
    one.does({ drop: 1 }, 10);
    expect(one.last()).toMatchObject({ type: "away", seat: 1, body: { gone_at: NOW + 70 * S } });
    one.does({ enter: 1 }, 60);
    expect(one.last()).toMatchObject({ type: "back", seat: 1 });
    one.does({ drop: 1 }, 61);
    one.move(0, 62);
    one.move(0, 95); // The clock of seat 1 ran out before.
    one.does({ tick: true }, 121);
    expect(one.state.verdict).toMatchObject({ why: "walkover", gone: [1], result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
    one.does({ enter: 1 }, 122);
    expect(one.no).toBe("no_room");
  });

  it("has no winner when all go in the same alarm, when the kind says stop, or when nobody is left", () => {
    const all = match();
    all.go();
    all.does({ drop: 0 }, 5);
    all.does({ drop: 1 }, 6);
    all.does({ tick: true }, 66);
    expect(all.state.verdict).toMatchObject({ why: "empty", result: null, gone: [0, 1] });
    const stop = match({ when_left: "stop", seats: { least: 2, most: 3 } }, "line", [0, 1, 2]);
    stop.go();
    stop.say(1, { leave: true });
    expect(stop.state.verdict!.why).toBe("stopped");
    const server = match({ referee: "server" });
    server.go();
    server.say(1, { leave: true });
    expect(server.state.verdict).toMatchObject({ why: "server", result: null, gone: [1] });
  });

  it("leaves a match of a tournament to the server, also when the kind says stop", () => {
    const cup = match({ when_left: "stop", referee: "server" }, "cup");
    cup.go();
    cup.say(1, { leave: true });
    expect(cup.state.verdict).toMatchObject({ why: "server", gone: [1] });
  });

  it("puts whoever went behind all others, the last to go first, whatever the games say of them", () => {
    const one = match({ seats: { least: 2, most: 4 } }, "line", [0, 1, 2, 3]);
    one.go();
    one.does({ gone: 0 }, 4);
    one.say(1, { leave: true });
    one.result(2, [1, 2, 3, 3]);
    one.result(3, [4, 1, 2, 2]);
    expect(one.state.verdict).toEqual({ why: "result", gone: [0, 1], disputed: [], result: [{ seat: 0, place: 4 }, { seat: 1, place: 3 }, { seat: 2, place: 1 }, { seat: 3, place: 1 }] });
  });
});

describe("results", () => {
  const over = (more: Partial<Kind> = {}) => {
    const one = match({ moves: "free", turn_seconds: null, ...more });
    one.go();
    one.say(0, { done: 1 });
    one.say(1, { done: 1 });
    return one;
  };

  it("ends at once when all say the same, also before the last round, and the last word of each counts", () => {
    const one = match();
    one.go();
    expect(one.result(0, [2, 1], 1)).toBe("too_early");
    one.result(0, [2, 1]);
    one.result(1, [1, 2]);
    expect(one.state.phase).toBe("running");
    one.result(0, [1, 2]);
    expect(one.state.verdict).toMatchObject({ why: "result", result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
  });

  it("takes silence for a yes, and two answers for a dispute", () => {
    const quiet = over();
    quiet.result(0, [1, 2]);
    quiet.does({ tick: true }, 33);
    expect(quiet.state.phase).toBe("over");
    quiet.does({ tick: true }, 34);
    expect(quiet.state.verdict).toMatchObject({ why: "result", disputed: [] });
    const two = over();
    two.result(0, [1, 2]);
    two.result(1, [2, 1]);
    expect(two.state.verdict).toEqual({ why: "disputed", result: null, gone: [], disputed: [0, 1] });
    const none = over();
    none.does({ tick: true }, 60);
    expect(none.state.verdict).toMatchObject({ why: "disputed", disputed: [] });
    expect(two.result(0, [1, 2])).toBe("round_over");
  });

  it("asks somebody who is away when they are back, and ends when they don't come", () => {
    const one = over();
    one.does({ drop: 1 }, 5);
    one.result(0, [1, 2]);
    one.does({ tick: true }, 60);
    expect(one.state.phase).toBe("over");
    one.does({ enter: 1 }, 61);
    one.does({ tick: true }, 90);
    expect(one.state.phase).toBe("over");
    one.does({ tick: true }, 91);
    expect(one.state.verdict!.why).toBe("result");
    const days = over({ away_seconds: null, moves: "together", round_seconds: 600 });
    days.does({ drop: 1 }, 5);
    days.result(0, [1, 2]);
    days.does({ tick: true }, 3 * 86_400);
    expect(days.state.phase).toBe("over");
    days.does({ tick: true }, 3 * 86_400 + 4);
    expect(days.state.verdict!.why).toBe("result");
  });

  it("wants every seat in a result, and none that nobody has", () => {
    const one = match({ seats: { least: 2, most: 3 } }, "line", [0, 1]);
    one.go();
    expect([one.result(0, [1]), one.result(0, [1, 2, 3]), one.say(0, { result: [{ seat: 9, place: 1 }, { seat: 0, place: 2 }, { seat: 1, place: 1 }] }), one.result(0, [1, 1])]).toEqual(["result_missing_seat", "result_missing_seat", "result_missing_seat", undefined]);
  });

  it("asks nobody without a referee, and leaves the answer to a server with what the games said", () => {
    expect(over({ referee: "none" }).state.verdict).toMatchObject({ why: "result", result: null });
    const one = over({ referee: "server" });
    one.result(0, [1, 2]);
    one.result(1, [1, 2]);
    expect(one.state.verdict).toMatchObject({ why: "server", result: [{ place: 1 }, { place: 2 }] });
    one.does({ ending: { why: "server", counts: "later", result: null }, waits: true }, 10);
    expect([one.state.phase, one.state.forget]).toEqual(["waits", NOW + 10 * S + 7 * 24 * HOUR]);
    one.does({ ending: { why: "result", counts: true, result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] }, waits: false }, 20);
    expect([one.state.phase, one.state.forget, one.types().filter((type) => type === "ended").length]).toEqual(["ended", NOW + 20 * S + 24 * HOUR, 2]);
  });

  it("plays again when all who are still in it ask, and somebody who is away has not", () => {
    const one = over();
    one.result(0, [1, 2]);
    one.result(1, [1, 2]);
    expect(one.say(0, { again: true })).toBe("not_allowed");
    one.does({ ending: { why: "result", counts: true, result: null }, waits: false }, 6);
    one.say(0, { again: true }, 7);
    one.does({ drop: 1 }, 8);
    expect(wantsAgain(one.state, one.kind)).toBe(false);
    one.does({ enter: 1 }, 9);
    one.say(1, { again: true }, 10);
    expect([wantsAgain(one.state, one.kind), wantsAgain(one.state, { ...one.kind, rematch: false })]).toEqual([true, false]);
    one.say(1, { leave: true }, 11);
    expect(wantsAgain(one.state, one.kind)).toBe(false);
  });
});

describe("a match that nobody ends", () => {
  it("goes on when one game is silent and another player is away, with two and with three", () => {
    for (const seats of [2, 3]) {
      const one = match({ moves: "free", turn_seconds: null, seats: { least: 2, most: seats } }, "line", [0, 1, 2].slice(0, seats));
      one.go();
      for (let seat = 0; seat < seats; seat++) one.say(seat, { done: 1 });
      expect(one.state.phase).toBe("over");
      one.does({ drop: 0 }, 5);
      if (seats === 3) one.result(2, [3, 2, 1], 6);
      one.does({ tick: true }, 34);
      expect([one.state.phase, nextDue(one.state)]).toEqual(["over", NOW + 65 * S]);
      // Whoever was silent gets no new time with a new connection.
      one.does({ drop: 1 }, 35);
      one.does({ enter: 1 }, 36);
      expect(one.state.seats[1]!.answer_by).toBeNull();
      one.does({ tick: true }, 65);
      expect(one.state.verdict).toMatchObject(seats === 2 ? { why: "disputed", result: null } : { why: "result", result: [{ place: 3 }, { place: 2 }, { place: 1 }] });
    }
  });

  it("takes nothing from whoever closes the game or leaves after the last round", () => {
    const free = { moves: "free" as const, turn_seconds: null, seats: { least: 2, most: 3 } };
    for (const away of [{ drop: 0 }, { say: { leave: true as const }, seat: 0 }])
      for (const when_left of ["last", "stop"] as const) {
        const one = match({ ...free, when_left }, "line", [0, 1, 2]);
        one.go();
        for (const seat of [0, 1, 2]) one.say(seat, { done: 1 });
        one.does(away, 5); // The winner is the first who goes.
        one.result(1, [1, 2, 3], 6);
        one.result(2, [1, 2, 3], 6);
        one.does({ tick: true }, 66);
        expect(one.state.verdict).toEqual({ why: "result", gone: [], disputed: [], result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }, { seat: 2, place: 3 }] });
      }
    // One says it and goes, and the other one goes without a word.
    const both = match({ moves: "free", turn_seconds: null });
    both.go();
    for (const seat of [0, 1]) both.say(seat, { done: 1 });
    both.result(0, [2, 1]);
    both.say(0, { leave: true }, 6);
    both.say(1, { leave: true }, 7);
    expect(both.state.verdict).toMatchObject({ why: "result", gone: [], result: [{ place: 2 }, { place: 1 }] });
  });

  it("believes the last player who says that they lost, and gives nobody more than a win", () => {
    for (const [places, why, result] of [[[2, 1], "result", [2, 1]], [[1, 1], "result", [1, 1]], [[1, 2], "walkover", [1, 2]]] as const) {
      const one = match({ moves: "free", turn_seconds: null });
      one.go();
      one.result(0, [...places]);
      one.does({ drop: 1 }, 6);
      one.does({ tick: true }, 66);
      expect(one.state.verdict).toMatchObject({ why, result: result.map((place, seat) => ({ seat, place })) });
    }
  });

  it("takes a result between two rounds, and none before the first", () => {
    const one = match({ moves: "together", turn_seconds: null, round_seconds: 20, rounds: 5 });
    one.go();
    expect(one.result(0, [1, 2], 1)).toBe("too_early");
    for (const seat of [0, 1]) one.move(seat);
    expect(one.state).toMatchObject({ round: 2, starts: NOW + 7 * S });
    for (const seat of [0, 1]) expect(one.result(seat, [1, 2], 5)).toBeUndefined();
    expect(one.state.verdict).toMatchObject({ why: "result", result: [{ place: 1 }, { place: 2 }] });
  });

  it("writes no more lines than a room can have, whatever its players repeat", () => {
    const open = match({ computers: true }, "private", [0]);
    open.enter(0);
    for (let i = 0; i < 3000; i++) open.say(0, { fill: i % 2 }, 0);
    expect(open.state).toMatchObject({ phase: "ending", n: ROOMS.lines, verdict: { why: "empty" } });
    const running = match({ moves: "free", turn_seconds: null });
    running.go();
    for (let i = 0; i < 2100; i++) running.move(0);
    for (let i = 0; i < 150; i++) running.does({ drop: 0 }, 5), running.does({ enter: 0 }, 5);
    expect(running.state.phase).toBe("ending");
    expect(running.state.n).toBeLessThanOrEqual(ROOMS.lines + 200);
    running.does({ ending: { why: "result", counts: true, result: null }, waits: false }, 5);
    for (let i = 0; i < 500; i++) running.does({ drop: 0 }, 6), running.does({ enter: 0 }, 6);
    expect(running.no).toBe("no_room");
    expect(running.state.n).toBeLessThanOrEqual(ROOMS.lines + 202);
  });

  it("takes only a few changes of a result or of being ready from one player", () => {
    const one = match({ turn_seconds: 604_800 });
    one.go();
    const said = Array.from({ length: 30 }, (_, i) => one.say(0, { result: [{ seat: 0, place: i % 2 ? 1 : 2, score: i }, { seat: 1, place: i % 2 ? 2 : 1 }] }));
    expect(said).toEqual([...Array(ROOMS.changes).fill(undefined), ...Array(30 - ROOMS.changes).fill("not_allowed")]);
    expect(one.state.phase).toBe("running");
    one.say(1, { result: [{ seat: 0, place: 1, score: ROOMS.changes - 1 }, { seat: 1, place: 2 }] }); // The last one that was taken stands.
    expect(one.state.verdict).toMatchObject({ why: "result", result: [{ place: 1 }, { place: 2 }] });
    const open = match({}, "private", [0]);
    open.enter(0);
    expect([open.say(0, { ready: true }, 0), open.say(0, { ready: true }, 0)]).toEqual([undefined, "not_allowed"]);
    for (let i = 0; i < 30; i++) open.say(0, { ready: i % 2 === 1 }, 0);
    expect(open.lines.filter(({ type }) => type === "ready").length).toBeLessThanOrEqual(ROOMS.changes + 1);
    expect(open.state.seats[0]!.ready).toBe(true); // Never stuck.
  });

  it("is deleted a day after its end, or 7 days after it at most when the server decides", () => {
    const end = (waits: boolean, counts: boolean | "later" = true) => ({ ending: { why: "result" as const, counts, result: null }, waits });
    const DAY = 24 * 3600;
    const forget = (steps: [ReturnType<typeof end>, number][]) => {
      const one = match();
      one.go();
      for (const [happening, seconds] of steps) one.does(happening, seconds);
      return (one.state.forget! - NOW) / S / DAY;
    };
    expect(forget([[end(false), 0]])).toBe(1);
    expect(forget([[end(false, "later"), 0], [end(false), DAY / 2]])).toBe(1);
    expect(forget([[end(true), 0]])).toBe(7);
    expect(forget([[end(true), 0], [end(false), 2 * DAY]])).toBe(3);
    expect(forget([[end(true), 0], [end(false), 6.9 * DAY]])).toBe(7);
  });
});

describe("a match that the developer's server judges", () => {
  const THREE = { seats: { least: 2, most: 3 } };
  const LONG = { ...DAYS, missed: null };
  /** An answer that goes on, with one view for all. */
  const turn = (n: number, seats: number[], seconds?: number): RulesAnswer => ({ state: { n }, view: { n }, turn: { n, seats, ...(seconds && { seconds }) } });
  const wins = (...places: number[]): RulesAnswer => ({ view: {}, result: places.map((place, seat) => ({ seat, place })) });
  /** A match that began, with the first answer. `first` null: the question about the start is still open. */
  function play(first: RulesAnswer | null = turn(1, [0]), more: Partial<Kind> = {}, taken = [0, 1], computers = 0, mode: Mode = "line") {
    const one = match({ referee: "rules", ...more }, mode, taken, computers);
    const rules = () => one.state.rules!;
    const since = (time: number | null) => (time === null ? null : (time - NOW) / S);
    const answer = (said: RulesAnswer, seconds: number) => {
      expect(misfit(one.state, said)).toBeNull();
      return one.does({ judged: { answer: said }, of: rules().asked! }, seconds);
    };
    one.go();
    if (first) answer(first, 0);
    return Object.assign(one, {
      answer, rules,
      fails: (failed: "event" | "server", seconds: number) => one.does({ judged: { failed }, of: rules().asked! }, seconds),
      event: () => questionOf(one.state).event,
      leave: (seat: number, seconds: number) => one.say(seat, { leave: true }, seconds),
      ends: () => since(one.state.turn_ends),
      due: () => since(nextDue(one.state)),
      verdict: () => one.state.verdict && [one.state.verdict.why, one.state.verdict.result],
      status: () => one.state.seats.map(({ status }) => status),
    });
  }

  it("is lost the same way without such a server", () => {
    const DAY = 86_400;
    const one = match({ ...DAYS, turn_seconds: 14 * DAY, missed: 3 });
    one.go();
    // Bob moves each time, and ann never does.
    for (let day = 14; day < 90 && one.state.phase === "running"; day += 14) {
      if (one.state.turn === 1) one.move(1, day * DAY - 5);
      one.does({ tick: true }, day * DAY);
    }
    expect(one.lines.filter(({ type, seat }) => type === "missed" && seat === 0)).toHaveLength(3);
    expect(one.lines).toContainEqual(expect.objectContaining({ type: "gone", seat: 0 }));
  });

  it("does not end for nobody because somebody comes and goes all the time", () => {
    const one = play(turn(1, [0]), LONG);
    for (let n = 0; n < 2500; n++) one.does({ drop: 0 }, 1), one.does({ enter: 0 }, 1);
    expect([one.verdict(), one.state.phase, one.status()]).toEqual([null, "running", ["here", "here"]]);
    expect(one.state.n).toBeLessThan(ROOMS.lines / 2);
    // Nobody else is quiet because of that.
    one.does({ drop: 1 }, 2);
    expect(one.last()).toMatchObject({ type: "away", seat: 1 });
  });

  it("is lost by whoever stops playing, also when the turns that can be missed are longer than the match", () => {
    const DAY = 86_400;
    const one = play(turn(1, [0], 14 * DAY), { ...DAYS, turn_seconds: 14 * DAY, missed: 3 });
    for (const n of [1, 2, 3]) {
      one.does({ tick: true }, n * 14 * DAY);
      if (n < 3) one.answer(turn(n + 1, [0], 14 * DAY), n * 14 * DAY);
    }
    if (one.rules().asked !== null && !one.verdict()) one.answer(wins(2, 1), 42 * DAY);
    expect(one.verdict()).toMatchObject([expect.stringMatching(/^(walkover|result)$/), [{ seat: 0, place: 2 }, { seat: 1, place: 1 }]]);
  });

  it("ends when the server gives one turn after the other to nobody", () => {
    const one = play(turn(1, [], 1), LONG);
    let n = 1;
    for (; n < 5000 && !one.verdict(); n++) {
      one.does({ tick: true }, n + 0.5);
      if (!one.verdict()) one.answer(turn(n + 1, [], 1), n + 0.5);
    }
    expect(one.verdict()).toEqual(["rules_failed", null]);
    expect(n).toBeGreaterThan(RULES.idle - 5);
  });

  it("stops the clock while a question is open, and gives exactly that time back", () => {
    let one = play(null);
    expect(one.event()).toEqual({ is: "start" });
    one.answer(turn(1, [0]), 7);
    expect(one.ends()).toBe(37);
    one.move(0, 10);
    one.does({ tick: true }, 500); // Long after the turn would be over.
    expect([one.types(), one.due()]).toEqual([["joined", "joined"], 3 * 3600]);
    one.answer({ no: "not_a_word" }, 510);
    expect([one.said.nos, one.ends(), one.due()]).toEqual([[{ seat: 0, id: 1, reason: "rules", said: "not_a_word" }], 537, 537]);
    // Several in a row: each waits for the one before, and all of it comes back.
    one = play(turn(1, [0, 1]));
    one.move(0, 10);
    one.move(1, 12);
    one.answer(turn(1, [0, 1]), 20);
    expect([one.event(), one.ends()]).toEqual([{ is: "move", seat: 1, move: { x: 2 } }, 40]);
    one.does({ tick: true }, 100);
    one.answer(turn(1, [0, 1]), 125);
    expect(one.ends()).toBe(145);
    one.does({ tick: true }, 144);
    expect(one.rules().asked).toBeNull();
    one.does({ tick: true }, 145);
    expect(one.event()).toEqual({ is: "time_up", seats: [0, 1] });
  });

  it("counts the time of the match without its pauses, for a server that keeps deadlines of its own", () => {
    const one = play(null);
    const clock = (seconds: number) => clockOf(one.state, NOW + seconds * S) / S;
    const asked = () => questionOf(one.state).clock / S;
    expect([asked(), clock(5)]).toEqual([0, 0]);
    one.answer(turn(1, [0, 1]), 7); // The server took 7 seconds for the start.
    expect(clock(9)).toBe(2);
    one.move(0, 17);
    one.fails("server", 22);
    one.move(1, 30);
    expect([asked(), clock(40)]).toEqual([10, 10]); // An outage adds nothing, and each try says the same.
    one.answer(turn(1, [0, 1]), 47);
    expect([asked(), clock(50)]).toEqual([10, 10]); // The move that waited behind it came in the same moment of the match.
    one.answer({ no: "bad" }, 50);
    expect(clock(53)).toBe(13);
    one.move(0, 55);
    one.answer(wins(1, 2), 56);
    expect(clock(500)).toBe(15); // It is over.
  });

  it("does not count the time in which a match rests", () => {
    const midnight = 12 * 3600;
    const open = play(turn(1, [0], 3600), LONG);
    const clock = (seconds: number) => clockOf(open.state, NOW + seconds * S) / S;
    open.does({ rest: NOW + midnight * S }, 600);
    open.does({ rest: NOW + midnight * S }, 1200);
    expect([clock(1300), clock(midnight), clock(midnight + 5)]).toEqual([600, 600, 605]);
    const asked = play(turn(1, [0], 3600), LONG);
    asked.move(0, 600);
    asked.does({ rest: NOW + midnight * S }, 601);
    asked.answer(turn(2, [1], 3600), 602);
    expect([700, midnight + 5].map((seconds) => clockOf(asked.state, NOW + seconds * S) / S)).toEqual([600, 605]);
  });

  it("gives whoever is away the same time, and all of it to who went during the pause", () => {
    const one = play(turn(1, [0, 1], 1000));
    one.does({ drop: 1 }, 5);
    one.move(0, 10);
    one.does({ drop: 0 }, 14);
    one.does({ tick: true }, 100);
    expect(one.status()).toEqual(["away", "away"]);
    one.answer(turn(1, [0, 1]), 110);
    // Seat 1 had used 5 of its 60 seconds, and seat 0 none.
    expect(one.state.seats.map(({ gone_by }) => (gone_by! - NOW) / S)).toEqual([170, 165]);
    one.does({ enter: 0 }, 120);
    one.move(0, 121);
    one.answer(turn(1, [0, 1]), 131);
    expect(one.state.seats.map(({ gone_by }) => gone_by && (gone_by - NOW) / S)).toEqual([null, 175]);
    one.does({ tick: true }, 175);
    expect(one.verdict()).toEqual(["walkover", [{ seat: 0, place: 1 }, { seat: 1, place: 2 }]]);
  });

  it("lets a move that came first win, and whoever left is out after it", () => {
    const won = play();
    won.move(0, 5);
    won.leave(0, 6);
    won.leave(1, 7);
    expect(won.status()).toEqual(["here", "here"]);
    won.answer(wins(1, 2), 8);
    expect([won.verdict(), won.types().slice(2)]).toEqual([["result", [{ seat: 0, place: 1 }, { seat: 1, place: 2 }]], ["move"]]);
    const on = play();
    on.move(0, 5);
    on.leave(0, 6);
    on.answer(turn(2, [1]), 7);
    expect([on.verdict(), on.types().slice(2)]).toEqual([["walkover", [{ seat: 0, place: 2 }, { seat: 1, place: 1 }]], ["move", "left"]]);
    // Whoever has left can't add a move to the list any more.
    const gone = play(turn(1, [0, 1, 2]), THREE, [0, 1, 2]);
    gone.move(0, 5);
    gone.leave(1, 6);
    expect(gone.move(1, 6)).toBe("too_early");
    gone.answer(turn(1, [0, 1, 2]), 7);
    expect([gone.event(), questionOf(gone.state).seats]).toEqual([{ is: "left", seat: 1, why: "chose" }, [0, 1, 2].map((seat) => ({ seat, in: seat !== 1, computer: false }))]);
  });

  it("takes one move of a seat at a time, and a move only counts in its own turn", () => {
    const one = play(turn(1, [0, 1]));
    one.move(0, 5);
    expect(one.move(0, 5)).toBe("too_early");
    expect(one.move(1, 6)).toBeUndefined();
    one.answer(turn(2, [0, 1]), 7);
    expect([one.said.nos, one.rules().asked, one.types().slice(2)]).toEqual([[{ seat: 1, id: 3, reason: "round_over" }], null, ["move"]]);
    // The same number again: the second one is still good.
    one.move(0, 8);
    one.move(1, 8);
    one.answer(turn(2, [1]), 9);
    expect(one.event()).toMatchObject({ is: "move", seat: 1 });
    // And not when the first answer took them out of the turn.
    const out = play(turn(1, [0, 1]));
    out.move(0, 5);
    out.move(1, 5);
    out.answer(turn(1, []), 6);
    expect([out.said.nos[0]?.reason, out.rules().asked]).toEqual(["round_over", null]);
  });

  it("refuses what no question is about, and an answer to another question", () => {
    const one = play(null);
    expect([one.move(0, 1), one.move(1, 1)]).toEqual(["not_your_turn", "not_your_turn"]); // Nobody's turn before the first answer.
    const { asked } = one.rules();
    one.answer(turn(1, [0]), 2);
    expect(one.move(1, 3)).toBe("not_your_turn");
    expect(one.say(0, { id: 90, round: 2, move: 1 })).toBe("not_allowed");
    expect(one.say(0, { id: 90, round: 1, move: 1, next: 0 })).toBe("not_allowed");
    expect(one.result(0, [1, 2])).toBe("not_allowed");
    one.move(0, 5);
    const before = structuredClone(one.state);
    one.does({ judged: { answer: wins(1, 2) }, of: asked! }, 6);
    expect(one.state).toEqual(before);
    one.answer({ no: "x" }, 7);
    expect(one.say(0, { id: 1, round: 1, move: 1 }, 8)).toBe("already_moved"); // A refused one used up its id.
  });

  it("keeps the clock of a turn with the same number, and starts one for a higher number", () => {
    const one = play();
    one.move(0, 10);
    one.answer({ ...turn(1, [1]), turn: { n: 1, seats: [1], seconds: 900 } }, 10);
    expect([one.ends(), one.rules().began - NOW]).toEqual([30, 0]);
    one.move(1, 20);
    one.answer(turn(5, [0], 90), 20);
    expect([one.ends(), one.rules().began - NOW]).toEqual([110, 20 * S]);
  });

  it("says when a turn is over that was for nobody", () => {
    const one = play(turn(1, [], 5));
    one.does({ tick: true }, 5);
    expect([one.event(), one.types()]).toEqual([{ is: "time_up", seats: [] }, ["joined", "joined"]]);
    expect(misfit(one.state, turn(1, [0]))).toBe("turn.n");
    one.answer(turn(2, [0]), 6);
    expect(one.ends()).toBe(36);
  });

  it("ends a seat after so many missed turns in a row as the kind says", () => {
    /** Seat 0 misses until it is out. Says how many it took. */
    const until = (kind: Partial<Kind>, between?: (one: ReturnType<typeof play>, n: number) => void) => {
      const one = play(turn(1, [0]), { ...THREE, ...kind }, [0, 1, 2]);
      for (let n = 1; n <= 12; n++) {
        const over = one.ends()!;
        one.does({ tick: true }, over);
        expect(one.event()).toEqual({ is: "time_up", seats: [0] });
        if (one.status()[0] === "gone") return expect(questionOf(one.state).seats[0]).toMatchObject({ in: false }), n;
        one.answer(turn(n * 2, [0]), over);
        between?.(one, n);
      }
    };
    expect([until({}), until({ missed: 1 }), until({ missed: 10 })]).toEqual([3, 1, 10]);
    expect([until(DAYS), until({ ...DAYS, missed: 3 }), until({ ...DAYS, missed: 10 })]).toEqual([1, 3, 10]);
    // A move that counts starts again, and a refused one does not.
    const move = (answer: (n: number) => RulesAnswer) => (one: ReturnType<typeof play>, n: number) => n === 2 && (one.move(0, one.ends()! - 1), one.answer(answer(n * 2), one.ends()! - 1));
    expect(until({}, move((n) => turn(n, [0])))).toBe(5);
    expect(until({}, move(() => ({ no: "bad" })))).toBe(3);
    // Of two the other one wins, without a question.
    const two = play(turn(1, [1]), { missed: 1 });
    two.does({ tick: true }, 30);
    expect([two.verdict(), two.rules().asked]).toEqual([["walkover", [{ seat: 0, place: 1 }, { seat: 1, place: 2 }]], null]);
    const both = play(turn(1, [0, 1]), { missed: 1 });
    both.does({ tick: true }, 30);
    expect(both.verdict()).toEqual(["empty", null]);
  });

  it("needs no server when one is left, and asks it when two are", () => {
    const last = play();
    last.leave(1, 3);
    expect([last.verdict(), last.rules().count, last.state.verdict!.rules]).toEqual([["walkover", [{ seat: 0, place: 1 }, { seat: 1, place: 2 }]], 1, true]);
    const stop = play(turn(1, [0]), { ...THREE, when_left: "stop" }, [0, 1, 2]);
    stop.move(0, 2);
    stop.leave(2, 3);
    expect(stop.verdict()).toBeNull();
    stop.answer(turn(2, [1]), 4);
    expect(stop.verdict()).toEqual(["stopped", null]);
    const three = play(turn(1, [0]), THREE, [0, 1, 2]);
    three.leave(0, 3);
    expect([three.event(), three.types().at(-1)]).toEqual([{ is: "left", seat: 0, why: "chose" }, "left"]);
    three.answer(turn(2, [1], 900), 4);
    three.does({ drop: 2 }, 5);
    three.does({ tick: true }, 65);
    expect(three.verdict()).toEqual(["walkover", [{ seat: 0, place: 3 }, { seat: 1, place: 1 }, { seat: 2, place: 2 }]]);
    // Two who lost the connection at once: both are out before the first question.
    const four = play(turn(1, [0], 900), { seats: { least: 2, most: 4 } }, [0, 1, 2, 3]);
    for (const seat of [1, 2]) four.does({ drop: seat }, seat);
    four.does({ tick: true }, 70);
    expect([four.event(), questionOf(four.state).seats.map((one) => one.in)]).toEqual([{ is: "left", seat: 1, why: "away" }, [true, false, false, true]]);
    four.answer(turn(1, [0]), 71);
    expect(four.event()).toEqual({ is: "left", seat: 2, why: "away" });
  });

  it("goes on against a computer, which never has a turn", () => {
    const one = play(turn(1, [0]), { ...THREE, computers: true }, [0, 1], 1);
    expect(misfit(one.state, turn(2, [2]))).toBe("turn.seats");
    expect(one.say(0, { id: 9, round: 1, move: 1, as: 2 })).toBe("not_allowed");
    one.leave(1, 3);
    expect([one.verdict(), one.event(), questionOf(one.state).seats[2]]).toEqual([null, { is: "left", seat: 1, why: "chose" }, { seat: 2, in: true, computer: true }]);
    expect(misfit(one.state, { view: {}, result: [{ seat: 0, place: 1 }] })).toBe("result"); // The computer has a place too.
    one.answer(turn(2, [0]), 4);
    one.leave(0, 5);
    expect(one.verdict()).toEqual(["empty", null]);
  });

  it("wins by the others' leaving in a tournament too, also when the kind says stop", () => {
    const one = play(turn(1, [0]), { when_left: "stop" }, [0, 1], 0, "cup");
    one.leave(0, 3);
    expect([one.verdict(), one.state.verdict!.rules]).toEqual([["walkover", [{ seat: 0, place: 2 }, { seat: 1, place: 1 }]], true]);
  });

  it("asks a player to slow down after 30 refused moves in one turn", () => {
    const one = play();
    for (let i = 0; i < RULES.noes; i++) (expect(one.move(0, 5)).toBeUndefined(), one.answer({ no: "bad" }, 5));
    expect([one.move(0, 5), one.rules().asked]).toEqual(["slow_down", null]);
    one.does({ tick: true }, 30);
    one.answer(turn(2, [0]), 30);
    expect(one.move(0, 31)).toBeUndefined();
  });

  it("ends for nobody when the server says so, after 3 hours and after too many lines", () => {
    const one = play();
    one.move(0, 5);
    one.leave(1, 6);
    one.answer({ void: "old_rules" }, 7);
    expect([one.verdict(), one.rules().asks, one.due()]).toEqual([["void", null], [], null]);
    const long = play(turn(1, [0], 86_400));
    long.move(0, 5);
    long.does({ tick: true }, 3 * 3600); // Also while a question is open.
    expect(long.verdict()).toEqual(["too_long", null]);
    const lines = play();
    for (let n = 2; !lines.verdict() && n < 3000; n++) (lines.move(0, 5), lines.answer(turn(n, [0]), 5));
    expect([lines.verdict(), lines.state.n]).toEqual([["too_long", null], ROOMS.lines]);
  });

  it("gives a match over days 30 more days with each move, up to a year", () => {
    const DAY = 86_400;
    const one = play(turn(1, [0], 14 * DAY), LONG);
    expect(one.due()).toBe(14 * DAY);
    const life = () => (one.state.life - NOW) / S / DAY;
    expect(life()).toBe(30);
    let day = 0;
    for (let n = 2; day + 13 < 365; n++) {
      day += 13;
      one.move(0, day * DAY);
      one.answer(turn(n, [0], 14 * DAY), day * DAY);
      expect(life()).toBe(Math.min(365, day + 30));
    }
    one.does({ tick: true }, 365 * DAY);
    expect(one.verdict()).toEqual(["too_long", null]);
    // Only a move that counts does it.
    const no = play(turn(1, [0], 14 * DAY), LONG);
    no.move(0, 9 * DAY);
    no.answer({ no: "bad" }, 9 * DAY);
    expect((no.state.life - NOW) / S / DAY).toBe(30);
  });

  it("rests until midnight when the day is full, also when it is told twice", () => {
    const midnight = 12 * 3600;
    const one = play(turn(1, [0], 3600), LONG);
    one.does({ rest: NOW + midnight * S }, 600);
    one.does({ rest: NOW + midnight * S }, 1200);
    expect(one.ends()).toBe(midnight + 3000);
    expect(one.move(0, 1300)).toBe("over_budget");
    one.does({ tick: true }, midnight);
    expect(one.move(0, midnight)).toBeUndefined();
    // A move that was asked about before: the next turn begins when somebody can move again.
    const late = play(turn(1, [0], 3600), LONG);
    late.move(0, 600);
    late.does({ rest: NOW + midnight * S }, 601);
    late.answer(turn(2, [1], 3600), 602);
    expect([late.move(1, 700), late.ends()]).toEqual(["over_budget", midnight + 3600]);
  });

  it("refuses a move that breaks a server that is well, twice, and the match goes on", () => {
    const one = play();
    one.move(0, 10);
    one.fails("event", 12);
    expect([one.said.nos, one.said.paused, one.due()]).toEqual([[], undefined, 3 * 3600]);
    expect(one.rules()).toMatchObject({ next: NOW + 13 * S, bad: 1, paused: false });
    one.fails("event", 14);
    expect([one.said.nos, one.verdict(), one.ends(), one.rules().asked]).toEqual([[{ seat: 0, id: 1, reason: "rules_failed" }], null, 34, null]);
    // It saves nobody: the clock of that player runs on, and it counts as a refused one.
    expect(one.state.seats[0]!.noes).toBe(1);
    one.does({ tick: true }, 34);
    expect(one.event()).toEqual({ is: "time_up", seats: [0] });
    // Another event has 5 tries. The tries of the move before don't count for it.
    for (const at of [35, 36, 37, 38]) one.fails("event", at);
    expect(one.verdict()).toBeNull();
    one.fails("event", 39);
    expect(one.verdict()).toEqual(["rules_failed", null]);
  });

  it("stands still while the server is down, says so once, and tries again later and later", () => {
    const tries = (kind: Partial<Kind>, most: number) => {
      const one = play(turn(1, [0], 14 * 86_400), kind);
      one.move(0, 10);
      const waits: number[] = [];
      let paused = 0;
      for (let at = 10; ; ) {
        one.fails("server", at);
        paused += Number(!!one.said.paused);
        if (one.verdict()) return expect([one.verdict(), paused, at]).toEqual([["rules_failed", null], 1, 10 + most]), waits;
        const next = (one.rules().next! - NOW) / S;
        waits.push(next - at);
        at = Math.min(next, 10 + most);
      }
    };
    const live = tries({}, 60);
    expect([live.slice(0, 5), new Set(live.slice(3))]).toEqual([[1, 2, 4, 5, 5], new Set([5])]);
    const days = tries(LONG, 3 * 86_400);
    expect([days.slice(0, 4), new Set(days.slice(2))]).toEqual([[60, 300, 900, 900], new Set([900])]);
    // It is back: everybody gets their view, also when the answer changes nothing, and the turn all of its time.
    const one = play();
    one.move(0, 10);
    one.fails("server", 11);
    one.fails("server", 40);
    expect(one.rules().paused).toBe(true);
    one.answer({ no: "bad" }, 50);
    expect([one.said.view, one.rules(), one.ends()]).toEqual([true, expect.objectContaining({ paused: false, next: null, down: 0, bad: 0, since: null }), 70]);
    one.move(0, 51);
    one.fails("server", 52);
    expect([one.said.paused, one.rules().next]).toEqual([true, NOW + 53 * S]);
  });

  it("forgets the move of a player who is deleted at once, and asks about their seat", () => {
    const one = play(turn(1, [0, 1]), THREE, [0, 1, 2]);
    one.say(0, { id: 1, round: 1, move: "swordfish" }, 5);
    one.say(1, { id: 1, round: 1, move: "mackerel" }, 5);
    const { asked } = one.rules();
    one.does({ gone: 0, why: "deleted" }, 6);
    expect(JSON.stringify(one.state)).not.toContain("swordfish");
    expect(one.rules().asked).not.toBe(asked);
    expect(one.event()).toMatchObject({ is: "move", seat: 1 });
    one.answer(turn(1, [1]), 7);
    expect([one.event(), one.ends()]).toEqual([{ is: "left", seat: 0, why: "deleted" }, 32]);
    // One that waits behind another goes too, and whoever left before.
    const two = play(turn(1, [0, 1]), THREE, [0, 1, 2]);
    two.say(0, { id: 1, round: 1, move: "swordfish" }, 5);
    two.say(1, { id: 1, round: 1, move: "mackerel" }, 5);
    two.leave(1, 6);
    two.does({ gone: 1, why: "deleted" }, 7);
    expect(JSON.stringify(two.state)).not.toContain("mackerel");
    expect(two.rules().asks.map(({ is }) => is)).toEqual(["move", "left"]);
  });

  it("knows which answers fit", () => {
    const one = play(turn(3, [0]), THREE, [0, 1, 2]);
    one.leave(2, 3);
    one.answer(turn(3, [0]), 4);
    one.move(0, 5);
    const fits = (answer: object) => misfit(one.state, answer as RulesAnswer);
    const next = { state: 1, view: 1, turn: { n: 3, seats: [1] } };
    expect(fits(next)).toBeNull();
    expect(fits({ ...next, view: undefined, views: { 0: 1 } })).toBe("views"); // Seat 1 is still in.
    expect(fits({ ...next, view: undefined, views: { 0: 1, 1: null } })).toBeNull();
    expect(fits({ ...next, turn: { n: 2, seats: [1] } })).toBe("turn.n");
    for (const seats of [[2], [3], [0, 15]]) expect(fits({ ...next, turn: { n: 4, seats } })).toBe("turn.seats"); // Out, unknown, and one of each.
    const result = (...seats: number[]) => fits({ view: 1, result: seats.map((seat) => ({ seat, place: 1 })) });
    expect([result(0, 1), result(0, 1, 2), result(0), result(0, 1, 3), result(0, 1, 15)]).toEqual([null, null, "result", "result", "result"]);
    expect(fits({ result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] })).toBe("views");
    expect([fits({ no: "x" }), fits({ void: "x" })]).toEqual([null, null]);
    const start = play(null);
    expect([misfit(start.state, turn(0, [0])), misfit(start.state, { no: "x" }), misfit(start.state, turn(1, [0]))]).toEqual(["turn.n", "no", null]);
  });
});
