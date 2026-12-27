import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { AppObject } from "../worker/app-object";
import { countEvent } from "../worker/app-object/score";
import type { Store } from "../worker/app-object/store";
import { runCup, firstCup, tournamentLife } from "../worker/app-object/tournament";
import type { Room } from "../worker/guard";
import { type Setup, setup } from "../worker/schemas";
import { type Game, JUDGED, LADDERS, LOTS, inApp, newGame } from "./rooms";

/* For the tests of tournaments. All names and ids are made up. */

export const [MIN, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
/** The next full hour, two hours from now. */
export const START = Math.ceil(Date.now() / HOUR) * HOUR + 2 * HOUR;
export const iso = (time: number) => new Date(time).toISOString();
const GOLD = { currency: "gold", amount: 50 };
const PRIZES = [{ to: 1, gives: [{ currency: "gold", amount: 1000 }] }, { to: 2, gives: [{ currency: "gold", amount: 300 }] }];
export const BRACKET = { key: "cup", title: "Cup", kind: "knockout", starts: iso(START), sign_up_minutes: 240, from: "signed_in", fee: GOLD, prizes: PRIZES, public: true, ready_minutes: 5, round_minutes: 30, break_minutes: 2 };
export const SWISS = { ...BRACKET, key: "swiss", title: "Swiss", kind: "swiss" };
export const SCORE = { key: "race", title: "Race", kind: "score", starts: iso(START), sign_up_minutes: 240, from: "signed_in", fee: GOLD, prizes: PRIZES, public: true, board: "run", lasts_minutes: 60 };

const parsed = (tournaments: object[], more: object = {}) => setup.parse({ tournaments, ...more }) as Setup;
export const save = (object: AppObject, tournaments: object[], more: object = {}) => object.saveSetup(parsed(tournaments, more), LOTS) as Promise<Record<string, any>>;
/** A test app with a currency, a board and a tournament that is open now. */
export async function cupGame(tournaments: object[] = [BRACKET], more: Record<string, unknown> = {}): Promise<Game> {
  const boards = [...LADDERS.boards, { key: "run", title: "Run", mode: "best" }];
  const game = await newGame({ rooms: [JUDGED], currencies: [{ key: "gold", title: "Gold" }], items: [{ key: "hat", title: "Hat" }], goals: [{ key: "champion", title: "Champion", steps: [{ on: "never", count: 1 }] }], ...more, boards, tournaments });
  await env.DB.prepare("UPDATE app SET test_of = id WHERE id = ?").bind(game.app.id).run();
  await inApp(game, (store) => runAll(store));
  return game;
}
/** Runs what is due now as the alarm does, with this room for the day. */
export const wake = (store: Store, budget: Room = LOTS) => tournamentLife.work!(store, Date.now(), budget);
export function runAll(store: Store, budget?: Room) {
  for (let i = 0; i < 2000 && tournamentLife.due!(store, Date.now())! <= Date.now() && tournamentLife.due!(store, Date.now()) !== null; i++) wake(store, budget);
}
/** Moves the clock without running anything, as an alarm that sleeps. */
export const setClock = (store: Store, time: number) => void (store.offset = time - Date.now());
/** Moves the clock on, with every step at its own moment. */
export function to(store: Store, time: number) {
  let now = Math.min(store.now(), time);
  for (let next; (next = firstCup(store)) && next.due <= time; ) {
    now = Math.max(now, next.due); // Not the real clock, which goes on by some milliseconds in between.
    setClock(store, now);
    store.change(now, () => runCup(store, next!.ref, now, null));
  }
  setClock(store, time);
}

/** Players who signed in, each with some gold. */
export const enter = (store: Store, ids: string[], gold = 100) =>
  store.change(store.now(), () => {
    for (const id of ids) {
      const [{ number }] = store.all<{ number: number }>("INSERT INTO player (external_id, handle, created, device) VALUES (?, ?, ?, 2) RETURNING number", id, `h${id}`.padEnd(12, "0"), store.now()) as [{ number: number }];
      if (gold) store.all("INSERT INTO balance (player, rule, amount) SELECT ?, id, ? FROM rule WHERE kind = 'currency' AND key = 'gold'", number, gold);
    }
  });
export const names = (count: number) => Array.from({ length: count }, (_, i) => `p${String(i + 1).padStart(3, "0")}`);
/** Whoever holds the secret of a player. */
export const by = (id: string) => ({ holder: { id, handle: `h${id}`.padEnd(12, "0"), until: Number.MAX_SAFE_INTEGER } });
export const gold = (store: Store, id: string) => store.all<{ n: number | null }>("SELECT (SELECT amount FROM balance JOIN rule ON rule.id = rule WHERE player = number AND key = 'gold') AS n FROM player WHERE external_id = ?", id)[0]?.n ?? 0;
export type CupRow = { id: string; state: string; players: number; round: number; rest: number | null; why: string | null; told: number; ended: number | null; starts: number; booked: number; again: number; round_at: number | null };
export const cups = (store: Store) => store.all<CupRow>("SELECT * FROM cup ORDER BY starts, id");
export const cupNow = (store: Store) => cups(store)[0]!;
export const matches = (store: Store) =>
  store.all<{ round: number; slot: number; a: string | null; b: string | null; games: string; here: number; won: number | null; how: string | null }>(
    "SELECT round, slot, iif(a > 0, (SELECT external_id FROM player WHERE number = a), a) AS a, iif(b > 0, (SELECT external_id FROM player WHERE number = b), b) AS b, games, here, won, how FROM cup_match ORDER BY cup, round, slot",
  );
export const openMatches = (store: Store) => matches(store).filter(({ won }) => won === null).map((one) => ({ ...one, match: `${one.round}-${one.slot}`, a: one.a!, b: one.b! }));
export async function signUp(object: AppObject, ids: string[], id = cupNow(object.store).id) {
  for (const player of ids) expect(await object.joinCup({ id: player }, id, LOTS), player).toMatchObject({ in: true, already: false });
  return id;
}
/** An open bracket or another tournament with these players in it. */
export async function filled(one: object = BRACKET, count = 4, more?: Record<string, unknown>) {
  const game = await cupGame([one], more);
  const ids = names(count);
  const id = await inApp(game, async (store, object) => (enter(store, ids), signUp(object, ids)));
  return { game, ids, id };
}
let sent = 0;
export const score = (store: Store, player: string, value: number, at = store.now(), board = "run") => countEvent(store, { player, key: `k${++sent}`, at, scores: [{ board, score: value }] } as never, LOTS, store.now());
export const rowsToday = (store: Store) => store.today(store.now()).rows_written;
