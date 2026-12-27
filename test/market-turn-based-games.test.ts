import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { FIRST, GAME, type Match, PACES, type Pace, RINGS, begin, clockOf, miss, move, phoneOf, pick, saysOf } from "../site/market/by-turns";
import { SETUP, matchOf, missedMove, outAfter } from "../site/market/turn-based-games";
import { AppObject } from "../worker/app-object";
import { linesOf } from "../worker/app-object/inbox";
import type { Kind } from "../worker/live-room/referee";
import { roomMessage, setup } from "../worker/schemas";
import { LOTS, connect, inApp, last, newGame, numberOf, players, roomIn, say, settle } from "./rooms";

/* /turn-based-games plays three in a row in the browser, and says what happens to who is away. Here the referee and a real room say the same. */

const SECOND = 1000;
const DAY = 86_400 * SECOND;
const text = SETUP.replaceAll("**", "");
const sent = setup.parse(JSON.parse(text));
const [daily, live] = sent.rooms as Kind[] as [Kind, Kind];
const KINDS: Record<Pace, Kind> = { days: daily, live };
const MOST = { days: outAfter(daily), live: outAfter(live) };
const html = build(undefined, true)["turn-based-games.html"]!;
const plain = html.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'");

/** The page's match beside the referee's. `does` takes what the visitor picks, or null for a missed turn. */
function both(pace: Pace) {
  const kind = KINDS[pace];
  let page = begin(pace);
  const real = matchOf(kind, (page.now - 20) * SECOND);
  let id = 0;
  const sendMove = (seat: number, cell: number, at: number) => expect(real.does({ say: { id: ++id, round: 1, move: { cell } }, seat }, at * SECOND)).toBeUndefined();
  sendMove(0, FIRST.you, page.now - 5);
  sendMove(1, FIRST.mia, page.now);
  const same = () => {
    const { phase, turn, turn_ends } = real.now();
    if (page.end && page.end.row.length + Number(page.end.won === null) === 0) return expect(real.now().verdict).toMatchObject({ why: "walkover", result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] });
    expect(phase).toBe("running");
    if (!page.end) expect([turn, turn_ends]).toEqual([page.turn === "you" ? 0 : 1, page.ends! * SECOND]);
  };
  same();
  const step = (cell: number | null) => {
    if (cell === null) {
      expect(real.now().turn_ends).toBe(page.ends! * SECOND);
      page = miss(page, MOST[pace]);
      real.does({ tick: true }, page.now * SECOND);
    } else {
      const seat = page.turn === "you" ? 0 : 1;
      page = move(page, cell);
      sendMove(seat, cell, page.now);
    }
    same();
  };
  return {
    page: () => page,
    does(cell: number | null) {
      step(cell);
      if (page.turn === "mia") step(pick(page));
    },
    real,
  };
}

it("has the clocks of its own setup", () => {
  for (const pace of ["days", "live"] as const) {
    expect(KINDS[pace].turn_seconds).toBe(PACES[pace].turn);
    expect(Math.max(PACES[pace].you, PACES[pace].mia)).toBeLessThan(PACES[pace].turn);
  }
  expect([daily.away_seconds, live.away_seconds]).toEqual([null, 60]);
  expect(clockOf(begin("days"))).toBe("Tuesday, 10:20");
});

it("plays every match to an end that the referee has too, and Mia can be beaten", () => {
  const ends = { you: 0, mia: 0, draw: 0 };
  const paths: number[][] = [];
  const walk = (match: Match, path: number[]) => {
    if (match.turn === "mia") return walk(move(match, pick(match)), path);
    if (match.end) {
      ends[match.end.won ?? "draw"]++;
      return void paths.push(path);
    }
    match.board.forEach((who, cell) => who === null && walk(move(match, cell), [...path, cell]));
  };
  walk(begin("days"), []);
  for (const many of Object.values(ends)) expect(many).toBeGreaterThan(0);
  for (const pace of ["days", "live"] as const)
    for (const path of paths) {
      const match = both(pace);
      for (const cell of path) match.does(cell);
      const { end } = match.page();
      expect(end).not.toBeNull();
      // Both games send what they saw, and it counts.
      const result = [0, 1].map((seat) => ({ seat, place: end!.won === null || end!.won === (seat ? "mia" : "you") ? 1 : 2 }));
      for (const seat of [0, 1]) match.real.does({ say: { result }, seat }, match.page().now * SECOND);
      expect(match.real.now().verdict).toMatchObject({ why: "result", result });
    }
});

it("puts whoever misses their turns out when the referee does, and a move starts the count again", () => {
  for (const pace of ["days", "live"] as const) {
    const match = both(pace);
    for (let i = 1; i < MOST[pace]; i++) {
      match.does(null);
      expect(match.page().end, `${pace} ${i}`).toBeNull();
    }
    match.does(null);
    expect(match.page().end).toEqual({ won: "mia", row: [] });
    expect(saysOf(match.page(), MOST[pace]).big).toBe("You're out, and Mia wins");
  }
  const back = both("live");
  back.does(null);
  expect(back.page().missed).toBe(1);
  back.does(back.page().board.indexOf(null));
  expect(back.page().missed).toBe(0);
  expect(back.real.now().seats[0]!.missed).toBe(0);
});

it("counts what one game reported when the other one never confirms the end, also a draw", () => {
  for (const kind of [daily, live])
    for (const place of [1, 2]) {
      const { does, now } = matchOf(kind);
      does({ say: { id: 1, round: 1, move: { cell: 4 } }, seat: 0 }, 5000);
      does({ drop: 1 }, 5000);
      does({ say: { result: [{ seat: 0, place: 1 }, { seat: 1, place }] }, seat: 0 }, 5000);
      does({ say: { done: 1 }, seat: 0 }, 5000);
      const until = 5000 + (kind.away_seconds ?? kind.turn_seconds!) * SECOND;
      does({ tick: true }, until - 1);
      expect(now().phase).toBe("running");
      does({ tick: true }, until);
      expect(now().verdict).toMatchObject({ why: place === 1 ? "result" : "walkover", result: [{ seat: 0, place: 1 }, { seat: 1, place }] });
    }
});

it("counts a move once, and refuses one out of turn or too late", () => {
  const { does, now } = matchOf(daily);
  const sends = (seat: number, id: number, at: number) => does({ say: { id, round: 1, move: {} }, seat }, at);
  expect(sends(1, 1, 5000)).toBe("not_your_turn");
  expect([sends(0, 1, 5000), sends(0, 1, 6000)]).toEqual([undefined, "already_moved"]);
  expect(sends(1, 1, now().turn_ends! + 1)).not.toBeUndefined();
});

it("gives nobody a win for an illegal move when the other game says so and is done", () => {
  for (const kind of [daily, live]) {
    const { does, now } = matchOf(kind);
    const win = (winner: number) => [0, 1].map((seat) => ({ seat, place: seat === winner ? 1 : 2 }));
    does({ say: { id: 1, round: 1, move: { cell: 4 } }, seat: 0 }, 5000);
    for (const [seat, winner] of [[1, 1], [0, 0]] as const) {
      does({ say: { result: win(winner) }, seat }, 6000);
      does({ say: { done: 1 }, seat }, 6000);
    }
    expect(now().verdict).toMatchObject({ why: "disputed", result: null });
  }
});

it("shows the move that a game missed, and the title of the message", () => {
  const { from, line } = missedMove();
  expect(line).toMatchObject({ type: "move", seat: 1, move: { cell: FIRST.mia }, turn: 0 });
  expect(line.n).toBeGreaterThan(from);
  expect(plain).toContain(`connect?from=${from}`);
  expect(roomMessage.safeParse({ id: 1, round: 1, move: line.move }).success).toBe(true);
  expect(phoneOf(begin("days"), "you")).toEqual({ rings: true, says: RINGS });
  expect(phoneOf(begin("live"), "you").rings).toBe(false);
  // Without the script no control shows.
  expect(html.match(/data-tool="[^"]*" hidden|hidden="" data-tool|data-tool="true" hidden=""/g)).toHaveLength(4);
  for (const words of ["haven't run on a real Cloudflare account", "can't use live rooms", "Tuesday, 10:20", RINGS]) expect(plain).toContain(words);
});

let start = 0;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + 1.5 * DAY) }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

it("starts with the friend alone, and tells a player who is away that it's their turn, but not one who was there", async () => {
  const { rooms, ...more } = JSON.parse(text);
  const game = await newGame({ rooms, ...more });
  await players(game, ["ann", "bob"]);
  const turn = vi.spyOn(AppObject.prototype, "roomTurn");
  // The app hears of every turn, and `told` are the seats that a message is for.
  const told = () => turn.mock.calls.flatMap(([, , seats]) => (seats.length ? [seats] : []));
  const titles = (id: string) => inApp(game, (store) => linesOf(store, numberOf(store, id), null, store.now()).map(({ title }) => title));

  const made = (await inApp(game, (_, object) => object.makeRoom("ann", { kind: "daily" }, "k", LOTS))) as { room: string; code: string };
  const ann = await connect(game, "ann", made.room);
  ann.socket!.close();
  await settle();
  await inApp(game, (_, object) => object.joinRoom("bob", { code: made.code }, LOTS));
  const bob = await connect(game, "bob", made.room);
  await say(bob, { ready: true });
  await settle(100);
  expect((await roomIn(game, made.room))!.state).toBe("running");
  expect(turn.mock.calls).toEqual([[made.room, { seats: [0], ends: expect.any(Number) }, [0]]]);
  expect(await titles("ann")).toEqual([RINGS]);
  expect(RINGS).toBe(`Your turn in ${GAME}`);

  // Bob sees the move live and closes the game: no message.
  vi.setSystemTime(start + 4 * SECOND);
  const back = await connect(game, "ann", made.room);
  await say(back, { id: 1, round: 1, move: { cell: 4 } });
  expect(last(bob)).toMatchObject({ type: "move", seat: 0, turn: 1 });
  bob.socket!.close();
  await settle(100);
  expect(told()).toEqual([[0]]);
  expect(await titles("bob")).toEqual([]);

  // He comes back and moves while Ann is away: one message for the match, not two.
  back.socket!.close();
  await settle();
  const again = await connect(game, "bob", made.room);
  await say(again, { id: 1, round: 1, move: { cell: 1 } });
  await settle(100);
  expect(told()).toEqual([[0], [0]]);
  expect(await titles("ann")).toEqual([RINGS]);

  // Ann's last move ends the match. Bob hears of it, because his game has to confirm the result, and the page shows the same.
  again.socket!.close();
  await settle();
  const end = await connect(game, "ann", made.room);
  await say(end, { id: 2, round: 1, move: { cell: 0 } });
  await say(end, { result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
  await say(end, { done: 1 });
  await settle(100);
  expect(told()).toEqual([[0], [0], [1]]);
  expect(await titles("bob")).toEqual([RINGS]);
  expect((await roomIn(game, made.room))!.state).toBe("running");
  const won: Match = { ...begin("days"), turn: null, ends: null, last: { who: "you", cell: 0 }, end: { won: "you", row: [0, 4, 8] } };
  expect([phoneOf(won, "mia"), phoneOf(won, "you").rings]).toEqual([{ rings: true, says: RINGS }, false]);
  expect(phoneOf({ ...won, last: null, end: { won: "mia", row: [] } }, "you").rings).toBe(false);
});
