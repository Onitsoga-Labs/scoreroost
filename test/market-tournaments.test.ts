import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { build, fileOf } from "../scripts/site";
import { type Choice, GAMES, HANDLES, HERE, MATCHES, ME, PLAYERS, SEEDS, SETUP, TIMES, codeOf, endOf } from "../site/market/bracket";
import { COUNTED, GAME, JOINED, POOL } from "../site/market/tournaments";
import type { AppObject } from "../worker/app-object";
import { award, balanceOf } from "../worker/app-object/currency";
import { rulesOf } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { CUP_DAYS } from "../worker/end-dates";
import { board, cupResult, setup } from "../worker/schemas";
import { MIN, cupNow, cups, enter, iso, matches, score, signUp, to } from "./cups";
import { LOTS, inApp, newGame, numberOf } from "./rooms";

/* /tournaments shows a bracket of seven and one match that the visitor changes. Here the engine plays both, with the setup of the page. */

const read = (code: string) => JSON.parse(code.replaceAll("**", ""));
const CUP = read(SETUP).tournaments[0];
const START = Date.parse(CUP.starts);
/** What the page says the setup already has. */
const REST = {
  currencies: [{ key: "coins", title: "Coins" }, { key: "xp", title: "XP", levels: { first: 100 } }],
  goals: [{ key: "champion", title: "Champion", steps: [{ on: "never", count: 1 }] }],
};

// The page names one Friday, so the clock stands on the evening before it.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START - 1440 * MIN + 1000);
});
afterAll(() => void vi.useRealTimers());

const idOf = (seed: number) => (seed === ME ? "u_1001" : seed === 4 ? "u_1002" : `u_200${seed}`);
const ALL = Object.keys(PLAYERS).map(Number);
const currency = (store: Store, key: string) => rulesOf(store).currencies.find((one) => one.key === key)!;
const has = (store: Store, id: string, key = "coins") => balanceOf(store, numberOf(store, id), currency(store, key).id);
/** The players with 120 coins each, and XP by their seed. `you` is the seed of the visitor in match 1-2, and the other one has the other. */
async function open(run: (store: Store, object: AppObject, id: string) => Promise<unknown>, you: number = ME, tournament: object = {}) {
  const game = await newGame({ rooms: [], ...REST, tournaments: [{ ...CUP, ...tournament }] });
  await inApp(game, async (store, object) => {
    to(store, START - 1439 * MIN);
    enter(store, ALL.map(idOf), 0);
    store.change(store.now(), () => {
      for (const seed of ALL) {
        const id = idOf(seed);
        const real = seed === ME ? you : seed === 4 ? 9 - you : seed;
        for (const [key, amount] of [["coins", 120], ["xp", 1000 - real * 10]] as const) award(store, { number: numberOf(store, id), id }, currency(store, key), amount, "test", store.now());
        store.all("UPDATE player SET name = ?, name_key = ?, name_tag = 11 WHERE external_id = ?", PLAYERS[seed]!, PLAYERS[seed]!.toLowerCase(), id);
      }
      for (const [seed, handle] of [[ME, HANDLES.you], [4, HANDLES.them]] as const) store.all("UPDATE player SET handle = ? WHERE external_id = ?", handle, idOf(seed));
    });
    await run(store, object, cupNow(store).id);
  });
}
const clock = (time: number) => iso(Math.round(time / MIN) * MIN).slice(11, 16);

it("says for every choice when the match ends, who goes through and what a game reads", async () => {
  for (const seed of SEEDS)
    for (const here of Object.keys(HERE) as Choice["here"][])
      for (const games of here === "both" ? GAMES.keys() : [0]) {
        const choice = { here, games, seed };
        const said = endOf(choice);
        await open(async (store, object, id) => {
          await signUp(object, ALL.map(idOf), id);
          to(store, START);
          const there = [idOf(ME), idOf(4)].filter((_, i) => here === "both" || here === (i ? "them" : "you"));
          if (there.length) await object.resultOfMatch(id, "1-2", { here: there }, LOTS);
          // Another match stays open, so that the round goes on.
          await object.resultOfMatch(id, "1-4", { here: [idOf(3), idOf(6)] }, LOTS);
          const mine = () => matches(store).find(({ round, slot }) => round === 1 && slot === 2)!;
          const [won, lost] = here === "both" ? GAMES[games]! : [0, 0];
          to(store, START + 12 * MIN);
          let game = 0;
          for (const [who, count] of [[4, lost], [ME, won]] as const) for (let i = 0; i < count; i++) expect(await object.resultOfMatch(id, "1-2", { game: ++game, winner: idOf(who) }, LOTS)).toMatchObject({ duplicate: false });

          // One second before the time it is open, and at the time it is decided.
          const at = Date.parse(`${CUP.starts.slice(0, 11)}${said.time}:00Z`);
          if (said.how === "time") {
            to(store, at - 1000);
            expect(mine().won).toBeNull();
          }
          // What the server decided is in the page that a game reads, while the round is on.
          const page = async () => ((await object.readCup(id, { from: 1 }, { server: false, me: null })) as any).matches.find(({ match }: any) => match === "1-2");
          if (said.how !== "time") expect(await page(), JSON.stringify(choice)).toEqual(read(codeOf(choice)));
          to(store, at);
          const { a, b, won: side, how } = mine();
          expect([side === 1 ? a : side === 2 ? b : null, how], JSON.stringify(choice)).toEqual([said.goes && idOf(said.goes === "you" ? ME : 4), said.how]);
          if (said.how === "time") expect(await page(), JSON.stringify(choice)).toEqual(read(codeOf(choice)));
        }, seed);
      }
});

it("decides a missing player after five minutes and not sooner", () =>
  open(async (store, object, id) => {
    await signUp(object, ALL.map(idOf), id);
    to(store, START + 5 * MIN - 1000);
    expect(matches(store).filter(({ how }) => how === "no_show")).toEqual([]);
    to(store, START + 5 * MIN);
    expect(matches(store).filter(({ how }) => how === "no_show")).toHaveLength(3);
  }));

it("plays the bracket of the opening, at its times and with its coins", () =>
  open(async (store, object, id) => {
    for (const seed of ALL.slice(0, -1)) await object.joinCup({ id: idOf(seed) }, id, LOTS);
    const last = { id: idOf(7) };
    expect(await object.joinCup(last, id, LOTS)).toEqual(read(JOINED));
    expect(await object.joinCup(last, id, LOTS)).toEqual({ ...read(JOINED), already: true });

    to(store, START);
    for (let round = 1; round <= 3; round++) {
      expect(clock(cupNow(store).round_at!)).toBe(TIMES[round - 1]);
      const of = MATCHES.filter(({ match }) => match.startsWith(`${round}-`));
      const real = matches(store).filter((one) => one.round === round);
      expect(real.map(({ slot, a, b }) => [`${round}-${slot}`, a, b])).toEqual(of.map(({ match, a, b }) => [match, idOf(a), b && idOf(b)]));
      for (const { match, a, b, how } of of) if (how === "played") await object.resultOfMatch(id, match, { here: [idOf(a), idOf(b!)] }, LOTS);
        else if (how === "no_show") await object.resultOfMatch(id, match, { here: [idOf(a)] }, LOTS);
      // The last game of the round comes one second before its time is up.
      to(store, cupNow(store).round_at! + CUP.round_minutes * MIN - 1000);
      for (const { match, a, b, wins, how } of of) {
        if (how !== "played") continue;
        // The winner takes the last game.
        const loser = wins[0] < wins[1] ? 0 : 1;
        const order = [...Array(wins[loser]).fill(loser), 1 - loser, 1 - loser];
        for (const [i, side] of order.entries()) await object.resultOfMatch(id, match, { game: i + 1, winner: idOf([a, b!][side]!) }, LOTS);
      }
      const done = matches(store).filter((one) => one.round === round);
      expect(done.map(({ slot, a, b, won, how }) => [`${round}-${slot}`, won === 1 ? a : b, how])).toEqual(of.map(({ match, goes, how }) => [match, idOf(goes), how]));
      to(store, cupNow(store).rest!);
    }
    const [cup] = cups(store).filter((one) => one.id === id);
    expect([cup!.state, clock(cup!.ended!)]).toEqual(["done", TIMES[3]]);
    to(store, store.now() + MIN);
    const list = ((await object.readCup(id, { from: 1 }, { server: true })) as any).players_list as { player: string; place: number }[];
    expect(list.map(({ player, place }) => [place, player])).toEqual([[1, idOf(5)], [2, idOf(2)], [3, idOf(1)], [3, idOf(6)], [5, idOf(3)], [5, idOf(4)], [5, idOf(7)]]);
    const change = (seed: number) => has(store, idOf(seed)) - 120;
    expect([5, 2, 1, 6, 3, 4, 7].map(change)).toEqual([950, 150, 150, 150, -50, -50, -50]);
    expect([ALL.length, POOL]).toEqual([7, { paid: 350, given: 1600 }]); // The page says "seven" in words.
    expect(ALL.reduce((sum, seed) => sum + change(seed), 0)).toBe(POOL.given - POOL.paid);
    expect(CUP_DAYS).toBe(90);
  }));

it("counts one game as the page shows it, and lets the server correct the winner until the break is over", () =>
  open(async (store, object, id) => {
    await signUp(object, ALL.map(idOf), id);
    to(store, START);
    const said = await object.resultOfMatch(id, "1-2", cupResult.parse(read(GAME)), LOTS);
    expect(said).toEqual(read(COUNTED));
    expect(await object.resultOfMatch(id, "1-2", { game: 1, winner: idOf(ME) }, LOTS)).toEqual({ ...read(COUNTED), duplicate: true });
    await object.resultOfMatch(id, "1-2", { game: 2, winner: idOf(ME) }, LOTS);
    expect(await object.resultOfMatch(id, "1-2", { fix: idOf(4) }, LOTS)).toMatchObject({ winner: "a", how: "fixed" });
    to(store, START + 5 * MIN);
    to(store, cupNow(store).rest!);
    expect(cupNow(store).round).toBe(2);
    expect(await object.resultOfMatch(id, "1-2", { fix: idOf(ME) }, LOTS)).toMatchObject({ refused: "too_late_to_fix" });
  }));

it("gives the fee back before the start and when too few come", async () => {
  await open(async (store, object, id) => {
    await signUp(object, [idOf(1), idOf(2), idOf(3)], id);
    expect(await object.leaveCup({ id: idOf(3) }, id)).toEqual({ in: false, given_back: 50 });
    expect([has(store, idOf(3)), has(store, idOf(1))]).toEqual([120, 70]);
    to(store, START + MIN);
    expect(cups(store).find((one) => one.id === id)).toMatchObject({ state: "cancelled", why: "too_few" });
    expect(has(store, idOf(1))).toBe(120);
  });
});

it("refuses a fee that players can buy, and a contest on a board that takes unchecked scores", async () => {
  await open(async (_store, object) => {
    const products = [{ key: "pack", title: "Pack", kind: "once", apple: "com.example.pack", gives: [{ currency: "coins", amount: 10 }] }];
    expect(await object.saveSetup(setup.parse({ products }) as never, LOTS)).toMatchObject({ refused: "setup_in_use", currency: "coins", tournament: "friday-cup", fields: ["fee"] });
    const contest = { key: "race", title: "Race", kind: "score", board: "race", starts: CUP.starts, sign_up_minutes: 60, lasts_minutes: 60 };
    const boards = [{ key: "race", title: "Race", mode: "best", unchecked: true, most: 1000, run_code: true, least_seconds: 5 }];
    expect(await object.saveSetup(setup.parse({ boards, tournaments: [contest] }) as never, LOTS)).toMatchObject({ refused: "wrong_board", because: "unchecked" });
  });
  // What the page names in place of a tournament for teams.
  board.parse({ key: "clans", title: "Clans", mode: "total", teams: true, period: "once", starts: "2027-01-08T18:00:00Z", ends: "2027-01-08T20:00:00Z" });
});

it("counts a late score of a contest until five minutes after its end", async () => {
  const contest = { key: "race", title: "Race", kind: "score", board: "run", starts: CUP.starts, sign_up_minutes: 1440, lasts_minutes: 60 };
  const game = await newGame({ rooms: [], tournaments: [contest], boards: [{ key: "ratings", title: "Ratings", mode: "latest" }, { key: "fair", title: "Fair", mode: "latest" }, { key: "run", title: "Run", mode: "best" }] });
  await inApp(game, async (store, object) => {
    to(store, START - 1439 * MIN);
    enter(store, ["a", "b"], 0);
    const id = await signUp(object, ["a", "b"]);
    to(store, START + 63 * MIN);
    score(store, "a", 10, START + 59 * MIN);
    score(store, "b", 99, START + 61 * MIN);
    expect(cupNow(store).state).toBe("running");
    to(store, START + 65 * MIN);
    expect(cupNow(store).state).toBe("done");
    expect(((await object.readCup(id, { from: 1 }, { server: true })) as any).players_list.map(({ player, score }: any) => [player, score])).toEqual([["a", 10], ["b", null]]);
  });
});

it("is complete without the script, and says what nobody has tried", () => {
  const html = build(undefined, true)[fileOf("/tournaments")]!;
  const said = endOf({ here: "you", games: 0, seed: 5 });
  for (const text of [said.time, said.big, said.small.replaceAll("'", "&#x27;"), "no real players have entered one", "Nobody goes through, and the next opponent gets a free win."]) expect(html).toContain(text);
  expect(html).toMatch(/<div class="picks" id="picks" hidden/);
  expect(html.match(/<fieldset/g)).toHaveLength(3);
});
