import { describe, expect, it } from "vitest";
import { type Happening, type Kind, type Line, type Mode, type State, begin, nextDue, seenBy, step, wantsAgain } from "../worker/live-room/referee";
import { ROOMS } from "../worker/numbers";
import type { RoomMessage } from "../worker/schemas";

/* All rules of a match: worker/live-room/referee.ts. No object and no connection. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const S = 1000;
const HOUR = 3600 * S;
const KIND: Kind = { seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30, round_seconds: null, rounds: 1, away_seconds: 60, when_left: "last", rematch: true, computers: false, referee: "agree" };
const DAYS: Partial<Kind> = { away_seconds: null, turn_seconds: 86_400 };

/** A match that a test plays. `say` and the others take the seconds since the start. */
function match(more: Partial<Kind> = {}, mode: Mode = "line", taken = [0, 1], computers = 0) {
  const kind = { ...KIND, ...more };
  let state: State = begin(mode, kind, taken, computers, NOW);
  const lines: Line[] = [];
  const free: { seat: number; ban: boolean }[] = [];
  let no: string | undefined;
  const does = (happening: Happening, seconds = 0) => {
    const said = step(state, kind, happening, NOW + seconds * S, () => "seed");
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
    expect(nextDue(slow.state)).toBe(NOW + 24 * HOUR);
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
