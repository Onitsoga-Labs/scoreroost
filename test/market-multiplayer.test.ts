import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build } from "../scripts/site";
import { BEGIN, MATCHED, PICKS, ROBIN, type Round, WAITING, screensOf } from "../site/market/duel";
import { MESSAGES, SETUP, changeOf } from "../site/market/multiplayer";
import { appObject } from "../worker/app-object";
import { rate } from "../worker/app-object/ladder";
import { countLook } from "../worker/app-object/score";
import { rulesOf, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { type Happening, type Kind, type Line, type State, begin, seenBy, step } from "../worker/live-room/referee";
import { type Waiting, groups } from "../worker/match-line/match";
import { roomKind, roomMessage, roomPrivate, setup } from "../worker/schemas";
import { room } from "./room";

/* /multiplayer shows one round on two screens, a search and what follows a lost connection. Here the real rules say the same. */

const [LOTS, NOW, SECOND] = [room(1e9), 1_800_000_000_000, 1000];
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), ({ store }) => run(store));
const text = SETUP.replaceAll("**", "");
const parsed = setup.parse(JSON.parse(text));
const DUEL = parsed.rooms![0]! as Kind;

/** A match of two that runs. `does` takes the seconds since both came. */
function match(kind: Kind) {
  let state: State = begin("line", kind, [0, 1], 0, NOW);
  const lines: Line[] = [];
  const does = (happening: Happening, seconds: number) => {
    const said = step(state, kind, happening, NOW + seconds * SECOND, () => "seed");
    state = said.state;
    lines.push(...said.lines);
    return said;
  };
  does({ enter: 0 }, 0);
  does({ enter: 1 }, 0);
  does({ start: true }, 0);
  expect(state.phase).toBe("running");
  return { does, lines, now: () => state, seen: (seat: number) => lines.map((line) => seenBy(line, seat, state, kind)).filter((line) => line !== null) };
}

it("shows on each screen what a seat gets, before and after the last pick", () => {
  const kind = roomKind.parse({ key: "quiz", title: "Quiz", seats: { least: 2, most: 2 }, moves: "together", round_seconds: 60, rounds: 2 }) as Kind;
  expect(BEGIN).toEqual({ you: null, robin: ROBIN[0] });
  expect([...ROBIN].sort()).toEqual(PICKS);
  for (const robin of ROBIN)
    for (const you of PICKS) {
      const one = match(kind);
      const [me, other] = [0, 1];
      const picked = (seat: number) => {
        const moves = one.seen(seat).filter(({ type }) => type === "move");
        const of = (who: number) => (moves.find((line) => line.seat === who)?.move as { pick: number } | undefined)?.pick ?? null;
        return { you: of(me), robin: of(other) };
      };
      const round: Round = { you: null, robin };
      one.does({ say: { id: 1, round: 1, move: { pick: robin } }, seat: other }, 5);
      expect({ you: picked(me), robin: picked(other) }).toEqual(screensOf(round));
      expect(one.seen(me).at(-1)).toMatchObject({ type: "moved", seat: other });
      expect(JSON.stringify(one.seen(me))).not.toContain("pick");
      one.does({ say: { id: 1, round: 1, move: { pick: you } }, seat: me }, 6);
      expect({ you: picked(me), robin: picked(other) }).toEqual(screensOf({ ...round, you }));
      for (const seat of [me, other]) expect(one.seen(seat)).toContainEqual(expect.objectContaining({ type: "shown", round: 1 }));
    }
});

it("matches the visitor after as many seconds as the picture says, and not before", () => {
  const kind = { key: "duel", seats: { least: 2, most: 2 }, computers: false, wait_seconds: 60, match_on: ["language"] };
  const all = WAITING.map(({ rating, language, since }): Waiting => ({ handle: `h${rating}`, ended: 0, made: false, hidden: false, rating, blocks: [], kind, since: NOW - since * SECOND, fields: { language }, party: null, party_of: 1 }));
  for (let after = 0; after < MATCHED.after; after++) expect(groups(all, NOW + after * SECOND)).toMatchObject({ go: [], nobody: [] });
  expect(groups(all, NOW + MATCHED.after * SECOND).go.map((group) => group.map(({ rating }) => rating).sort())).toEqual([[WAITING.find(({ you }) => you)!.rating, MATCHED.rating]]);
});

it("brings a player back, passes a missed turn on, and ends the match for who stays away", () => {
  const types = (one: ReturnType<typeof match>) => one.lines.map(({ type }) => type);
  // A round starts 3 seconds after the match, and seat 0 has the first turn.
  const away = () => {
    const one = match(DUEL);
    expect(one.now().turn).toBe(0);
    one.does({ drop: 0 }, 3);
    return one;
  };
  const back = away();
  back.does({ enter: 0 }, 3 + 5);
  expect([back.now().seats[0]!.status, back.now().turn]).toEqual(["here", 0]);
  const late = away();
  late.does({ tick: true }, 3 + 29);
  expect(types(late)).not.toContain("missed");
  late.does({ tick: true }, 3 + 30);
  expect([types(late).includes("missed"), late.now().turn]).toEqual([true, 1]);
  late.does({ tick: true }, 3 + 59);
  expect(late.now().phase).toBe("running");
  late.does({ tick: true }, 3 + 60);
  expect(late.now().verdict).toMatchObject({ why: "walkover", result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] });
  // The connection still looks open, so nothing says that the player is away. Three missed turns end it.
  const silent = match(DUEL);
  for (let turn = 0; turn < 3; turn++) {
    const at = 3 + 30 * (turn + 1);
    expect(silent.now().phase).toBe("running");
    silent.does({ tick: true }, at + turn * 1);
    if (turn < 2) silent.does({ say: { id: turn + 1, round: 1, move: {} }, seat: 1 }, at + turn + 1);
  }
  expect(silent.now().verdict).toMatchObject({ why: "walkover" });
  // The same move twice.
  const twice = match(DUEL);
  const move = { say: { id: 1, round: 1, move: {} }, seat: 0 };
  expect([twice.does(move, 4).no, twice.does(move, 5).no]).toEqual([undefined, "already_moved"]);
  const stop = match({ ...DUEL, when_left: "stop" });
  stop.does({ gone: 0 }, 4);
  expect(stop.now().verdict).toMatchObject({ why: "stopped", result: null });
});

it("counts what the games say, as the table has it", () => {
  const won = (winner: number) => [{ seat: 0, place: winner === 0 ? 1 : 2 }, { seat: 1, place: winner === 1 ? 1 : 2 }];
  const over = (...said: (number | null)[]) => {
    const one = match(DUEL);
    said.forEach((winner, seat) => {
      if (winner !== null) one.does({ say: { result: won(winner) }, seat }, 5);
      one.does({ say: { done: 1 }, seat }, 5);
    });
    return one;
  };
  expect(over(0, 0).now().verdict).toMatchObject({ why: "result", result: won(0) });
  expect(over(0, 1).now().verdict).toMatchObject({ why: "disputed", result: null });
  const silent = over(0, null);
  silent.does({ tick: true }, 5 + 29);
  expect(silent.now().phase).toBe("over");
  silent.does({ tick: true }, 5 + 30);
  expect(silent.now().verdict).toMatchObject({ why: "result", result: won(0) });
});

it("moves the ratings as the table says, and not at all for the sixth match of the same two", () =>
  inside("market-ladder", (store) => {
    expect([changeOf(1000, 1000), changeOf(1000, 1200), changeOf(1200, 1000)]).toEqual([[10, -10], [15, -15], [5, -5]]);
    const now = store.now();
    expect(saveSetup(store, parsed, now)).toMatchObject({ saved: true });
    for (const id of ["ann", "bob"]) countLook(store, id, { avatar: 1 }, now, LOTS, now);
    const seated = [0, 1].map((seat) => ({ seat, player: seat + 1, party: 0, writes: true }));
    const said = Array.from({ length: 6 }, (_, i) =>
      store.change(now, () => {
        store.all("INSERT INTO room (id, kind, state, payer, ranked, made, ends) VALUES (?, 1, 'over', 'player', 1, ?, ?)", `r${i}`, Date.now(), Date.now() + DAY);
        for (const { seat, player } of seated) store.all("INSERT INTO room_seat (room, seat, player, at) VALUES (?, ?, ?, ?)", `r${i}`, seat, player, Date.now());
        return rate(store, rulesOf(store).ladders[0]!, `r${i}`, seated, [{ seat: 0, place: 1 }, { seat: 1, place: 2 }], now).map(({ change }) => change);
      }),
    );
    expect(said[0]).toEqual([20, -20]); // Both are new, so it is twice as much.
    expect(said[4]![0]).toBeGreaterThan(0);
    expect(said[5]).toEqual([0, 0]);
    expect(changeOf(1000, 1000, 0)).toEqual([0, 0]);
  }));

it("shows a setup that can be saved, also when the server decides, and messages that a room takes", () =>
  inside("market-rooms", (store) => {
    expect(saveSetup(store, setup.parse(JSON.parse(text.replaceAll('"agree"', '"server"'))), NOW)).toMatchObject({ saved: true });
    for (const line of MESSAGES.replaceAll("**", "").split("\n")) expect(roomMessage.safeParse(JSON.parse(line)).error, line).toBeUndefined();
    const html = build(undefined, true)["multiplayer.html"]!;
    const plain = html.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'");
    const dealt = /-d '(\{ "player".*?\})'/.exec(plain)![1]!;
    expect(roomPrivate.safeParse(JSON.parse(dealt)).error).toBeUndefined();
    // Without the script no control shows, and the words are those before the pick.
    expect(html).toMatch(/<button[^>]*id="again"[^>]*hidden/);
    expect(html).toMatch(/<fieldset[^>]*id="picks"[^>]*hidden/);
    for (const words of ["Robin: picked, number hidden", "Robin: 4", "haven't run on a real Cloudflare account", "can't use live rooms"]) expect(plain).toContain(words);
  }));
