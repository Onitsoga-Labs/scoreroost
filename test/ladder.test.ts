import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import { type Seated, changesOf, dispute, rate, ratingOf, resetRating } from "../worker/app-object/ladder";
import { countLook } from "../worker/app-object/score";
import { rulesOf, saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { setup } from "../worker/schemas";
import { room } from "./room";
import { LADDERS } from "./rooms";

/* Ratings: worker/app-object/ladder.ts. */

const LOTS = room(1e9);
const [HOUR, DAY] = [3_600_000, 86_400_000];
type Side = Parameters<typeof changesOf>[0][number];
const side = (seat: number, place: number, more: Partial<Side> = {}): Side => ({ seat, player: seat + 1, party: 0, place, rating: 1000, games: 20, ...more });
const changes = (sides: Side[]) => changesOf(sides, () => 1).map(({ change }) => change);

it("moves two players as far apart as their ratings say", () => {
  expect(changes([side(0, 1), side(1, 2)])).toEqual([10, -10]);
  expect(changes([side(0, 1), side(1, 1)])).toEqual([0, 0]);
  expect(changes([side(0, 2, { rating: 1400 }), side(1, 1)])).toEqual([-18, 18]);
  expect(changes([side(0, 1, { games: 3 }), side(1, 2, { games: 3 })])).toEqual([20, -20]);
  // Somebody new moves an old hand half as much.
  expect(changes([side(0, 1, { games: 3 }), side(1, 2)])).toEqual([20, -5]);
  expect(changesOf([side(0, 2, { rating: 105 }), side(1, 1, { rating: 105 })], () => 1)[0]).toEqual({ seat: 0, rating: 100, change: -5 });
});

it("moves many against each other, and never a party against itself", () => {
  const four = changes([side(0, 1), side(1, 2), side(2, 3), side(3, 4)]);
  expect(four).toEqual([10, 3, -3, -10]);
  expect(changes([side(0, 1, { party: 2 }), side(1, 2, { party: 2 })])).toEqual([0, 0]);
  expect(changes([side(0, 1, { party: 2 }), side(1, 1, { party: 2 }), side(2, 3), side(3, 3)]).reduce((sum, one) => sum + one, 0)).toBe(0);
});

const inside = (name: string, more: object, run: (store: Store) => void) =>
  runInDurableObject(appObject(env, { id: `ladder ${name}`, jurisdiction: "eu" }), ({ store }) => {
    const now = store.now();
    expect(saveSetup(store, setup.parse({ ...LADDERS, ...more }) as never, now)).toMatchObject({ saved: true });
    for (const id of ["ann", "bob"]) countLook(store, id, { avatar: 1 }, now, LOTS, now);
    run(store);
  });
const two = (more: object = {}): Seated[] => [{ seat: 0, player: 1, party: 0, writes: true }, { seat: 1, player: 2, party: 0, writes: true, ...more }];
const WON = [{ seat: 0, place: 1 }, { seat: 1, place: 2 }];
/** A room of the two that counted, as the app writes it. */
const match = (store: Store, id: string, now = store.now(), seated = two()) =>
  store.change(now, () => {
    store.all("INSERT INTO room (id, kind, state, payer, ranked, made, ends) VALUES (?, 1, 'over', 'player', 1, ?, ?)", id, Date.now(), Date.now() + DAY);
    for (const { seat, player } of seated) store.all("INSERT INTO room_seat (room, seat, player, at) VALUES (?, ?, ?, ?)", id, seat, player, Date.now());
    return rate(store, rulesOf(store).ladders[0]!, id, seated, WON, now).map(({ change }) => change);
  });

it("counts the same two again for half, then for nothing, and in full a day later", () =>
  inside("again", {}, (store) => {
    const said = Array.from({ length: 12 }, (_, i) => match(store, `r${i}`)[0]!);
    expect(said[0]).toBe(20);
    const half = said.findIndex((one, i) => i > 0 && one > 0 && one < said[i - 1]! * 0.7);
    const none = said.indexOf(0);
    expect(half).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(half);
    expect(said.slice(none).every((one) => one === 0)).toBe(true);
    store.all("UPDATE room_seat SET counted = counted - ?", DAY + HOUR);
    expect(match(store, "later")[0]).toBeGreaterThan(0);
  }));

it("goes halfway back to the start when the board begins a new period", () =>
  inside("period", { boards: [{ ...LADDERS.boards[0], period: "week" }, LADDERS.boards[1]] }, (store) => {
    const now = store.now();
    store.change(now, () => store.all("INSERT INTO rating (player, ladder, rating, games, period, at) VALUES (1, (SELECT min(id) FROM extra WHERE kind = 'ladder'), 1400, 30, '2020-01-06', 1)"));
    const id = rulesOf(store).ladders[0]!.id;
    expect(ratingOf(store, 1, id)).toBe(1400);
    const [change] = match(store, "new");
    expect(ratingOf(store, 1, id)).toBe(1200 + change!);
  }));

it("writes nothing about a player whom the developer only keeps, and counts a deleted one as new", () =>
  inside("kept", {}, (store) => {
    expect(match(store, "kept", store.now(), two({ writes: false }))).toEqual([20]);
    expect(store.all("SELECT player FROM rating")).toEqual([{ player: 1 }]);
    expect(match(store, "gone", store.now(), two().slice(0, 1))).toHaveLength(1);
    expect(store.all("SELECT player, version FROM entry JOIN player ON player = number")).toEqual([{ player: 1, version: 4 }]);
  }));

it("counts disputes, takes one off with each good match, and starts again at 1,000", () =>
  inside("dispute", {}, (store) => {
    const ladder = rulesOf(store).ladders[0]!;
    store.change(store.now(), () => (dispute(store, ladder, [1, 2], store.now()), dispute(store, ladder, [1], store.now())));
    expect(store.all("SELECT player, rating, games, disputes FROM rating ORDER BY player")).toEqual([{ player: 1, rating: 1000, games: 0, disputes: 2 }, { player: 2, rating: 1000, games: 0, disputes: 1 }]);
    match(store, "good");
    expect(store.all("SELECT rating, games, disputes FROM rating WHERE player = 1")).toEqual([{ rating: 1020, games: 1, disputes: 1 }]);
    expect(store.change(store.now(), () => [resetRating(store, 1, ladder, store.now()), resetRating(store, 9, ladder, store.now())])).toEqual([true, false]);
    expect(store.all("SELECT rating, games, disputes FROM rating WHERE player = 1")).toEqual([{ rating: 1000, games: 1, disputes: 0 }]);
    expect(store.all("SELECT score FROM entry WHERE player = 1")).toEqual([{ score: 1000 }]);
    match(store, "next");
    expect(store.all("SELECT score, rating FROM entry JOIN rating USING (player) WHERE player = 1")).toEqual([{ score: ratingOf(store, 1, ladder.id), rating: ratingOf(store, 1, ladder.id) }]);
  }));
