import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build } from "../scripts/site";
import { JOINS, SETUP, matchmaking } from "../site/market/matchmaking";
import { BEGIN, LANGUAGES, type Language, OTHERS, PLAYED, RANGE, SEASON, matchOf, movesOf, ratedOf, reachOf, saysOf, searching } from "../site/market/waiting-line";
import { appObject } from "../worker/app-object";
import { changesOf, rate, ratingOf } from "../worker/app-object/ladder";
import { countLook } from "../worker/app-object/score";
import { rulesOf, saveSetup } from "../worker/app-object/setup";
import { DAY } from "../worker/app-object/store";
import { type Waiting, groups } from "../worker/match-line/match";
import { LADDER } from "../worker/numbers";
import { lineMessage, setup } from "../worker/schemas";
import { room } from "./room";

/* /matchmaking shows a search that widens and two ratings that move. Here the real rules say the same. */

const [NOW, SECOND] = [1_800_000_000_000, 1000];
const ratings = Array.from({ length: (RANGE.most - RANGE.least) / RANGE.step + 1 }, (_, i) => RANGE.least + i * RANGE.step);
const KIND = { key: "duel", seats: { least: 2, most: 2 }, computers: false, wait_seconds: 60, match_on: [] as string[] };
let made = 0;
const one = (more: Partial<Waiting>): Waiting => ({ handle: `h${++made}`, ended: 0, made: false, hidden: false, rating: 1000, blocks: [], kind: KIND, since: NOW, fields: {}, party: null, party_of: 1, ...more });
const sizes = (all: Waiting[], seconds: number) => groups(all, NOW + seconds * SECOND).go.map((group) => group.length);

it("matches the visitor with the closest player of their language, on the second at which the search gets there", () => {
  for (const language of Object.keys(LANGUAGES) as Language[])
    for (const rating of ratings) {
      const found = matchOf({ rating, language });
      const kind = { ...KIND, match_on: ["language"] };
      const me = one({ rating, kind, fields: { language } });
      let all = [me, ...OTHERS.map((other) => one({ rating: other.rating, kind, fields: { language: other.language }, since: NOW - other.since * SECOND }))];
      // The clock of the line goes from one change to the next, and whoever is matched is gone.
      for (let now: number | null = NOW; all.includes(me); ) {
        const { go, next } = groups(all, now!);
        const mine = go.find((group) => group.includes(me));
        if (mine) expect({ after: (now! - NOW) / SECOND, met: mine.map((each) => each.rating) }, `${rating} ${language}`).toEqual({ after: found.after, met: expect.arrayContaining([rating, found.rating]) });
        all = all.filter((each) => !go.flat().includes(each));
        now = next;
      }
      expect(Number.isInteger(found.after)).toBe(true);
    }
  // Those who wait are not matched with each other before the visitor comes.
  const before = OTHERS.map(({ rating, language, since }) => one({ rating, fields: { language }, kind: { ...KIND, match_on: ["language"] }, since: NOW - since * SECOND }));
  expect(groups(before, NOW)).toMatchObject({ go: [], nobody: [] });
  expect(saysOf(BEGIN, matchOf(BEGIN))).toEqual({ big: "Matched after 6 seconds", small: "You have 1000 points, and they have 1220. The player with 980 was closer, but picked German." });
  expect(saysOf({ rating: 740, language: "en" }, matchOf({ rating: 740, language: "en" }))).toEqual({ big: "Matched right away", small: "You have 740 points, and they have 740." });
  expect(searching(BEGIN, 1)).toEqual({ big: "Searching for 1 second", small: "Anyone who picked English and has 880 to 1120 points fits." });
});

it("widens as the table says", () => {
  for (const seconds of [0, 5, 15, 30]) {
    const pair = (far: number) => [one({}), one({ rating: 1000 + far })];
    expect(sizes(pair(reachOf(seconds)), seconds)).toEqual([2]);
    expect(sizes(pair(reachOf(seconds) + 1), seconds)).toEqual([]);
  }
});

it("does what the page says about more players, friends and an empty line", () => {
  const four = { ...KIND, seats: { least: 2, most: 4 } };
  const three = [one({ kind: four }), one({ kind: four }), one({ kind: four })];
  expect([sizes(three, 29), sizes(three, 30)]).toEqual([[], [3]]);
  // Everyone has to be close to everyone: the outer two are too far apart.
  const row = [1000, 1100, 1200].map((rating) => one({ rating, kind: { ...KIND, seats: { least: 3, most: 3 } } }));
  expect([sizes(row, 4), sizes(row, 5)]).toEqual([[], [3]]);
  // Friends have their average, 1200, so somebody with 1200 fits at once.
  const party = { kind: { ...KIND, seats: { least: 3, most: 3 } }, party: "K7MPQXRT", party_of: 2 };
  expect(sizes([one({ ...party, rating: 800 }), one({ ...party, rating: 1600 }), one({ kind: party.kind, rating: 1200 })], 0)).toEqual([3]);
  const alone = one({});
  expect(groups([alone], NOW + 60 * SECOND).nobody).toEqual([alone]);
  expect(sizes([one({ kind: { ...KIND, computers: true } })], 60)).toEqual([1]);
  expect(sizes([one({ blocks: ["foe"] }), one({ handle: "foe" })], 59)).toEqual([]);
});

const side = (seat: number, place: number, rating: number, more = {}) => ({ seat, player: seat + 1, party: 0, place, rating, games: LADDER.first, ...more });
const changes = (sides: Parameters<typeof changesOf>[0]) => changesOf(sides, () => 1).map(({ change }) => change);

it("moves two ratings by the engine's formula, for each pair that the sliders can make", () => {
  for (const you of ratings)
    for (const them of ratings)
      for (const came of [1, 0.5, 0]) {
        const moves = movesOf({ you, them, came });
        const places = came === 1 ? [1, 2] : came === 0 ? [2, 1] : [1, 1];
        if (`${[moves.you, moves.them]}` !== `${changes([side(0, places[0]!, you), side(1, places[1]!, them)])}`) expect.fail(`${you} ${them} ${came}`);
      }
  expect(ratedOf(PLAYED)).toEqual({ odds: "By the formula, you'd win about 24 of 100 matches against them, if none were draws.", you: { change: "+15", line: "1000 becomes 1015" }, them: { change: "−15", line: "1200 becomes 1185" } });
  // The lines under it.
  expect(LADDER.fast).toBe(2 * LADDER.slow);
  expect(changes([side(0, 1, 1000, { games: 0 }), side(1, 2, 1000)])).toEqual([20, -5]);
  expect(changes([side(0, 1, 1000), side(1, 2, 1000), side(2, 3, 1000), side(3, 4, 1000)])[1]).toBeGreaterThan(0);
  expect(changes([side(0, 1, 1000, { party: 2 }), side(1, 2, 1000, { party: 2 })])).toEqual([0, 0]);
});

it("saves the setup of the page, counts repeats less, and starts a new season halfway back", () =>
  runInDurableObject(appObject(env, { id: "market-matchmaking", jurisdiction: "eu" }), ({ store }) => {
    const now = store.now();
    expect(saveSetup(store, setup.parse(JSON.parse(SETUP.replaceAll("**", ""))), now)).toMatchObject({ saved: true });
    for (const id of ["ann", "bob"]) countLook(store, id, { avatar: 1 }, now, room(1e9), now);
    const ladder = rulesOf(store).ladders[0]!;
    const seated = [0, 1].map((seat) => ({ seat, player: seat + 1, party: 0, writes: true }));
    // Both are past their first matches, and played last in an older month.
    store.change(now, () => {
      for (const player of [1, 2]) store.all("INSERT INTO rating (player, ladder, rating, games, period, at) VALUES (?, ?, ?, 30, '2020-01', 1)", player, ladder.id, SEASON.before);
    });
    const said = Array.from({ length: LADDER.none }, (_, i) =>
      store.change(now, () => {
        store.all("INSERT INTO room (id, kind, state, payer, ranked, made, ends) VALUES (?, 1, 'over', 'player', 1, ?, ?)", `r${i}`, Date.now(), Date.now() + DAY);
        for (const { seat, player } of seated) store.all("INSERT INTO room_seat (room, seat, player, at) VALUES (?, ?, ?, ?)", `r${i}`, seat, player, Date.now());
        return rate(store, ladder, `r${i}`, seated, [{ seat: 0, place: 1 }, { seat: 1, place: 2 }], now).map(({ rating, change }) => ({ before: rating - change, change }));
      }),
    );
    expect(said[0]).toEqual([{ before: SEASON.after, change: 10 }, { before: SEASON.after, change: -10 }]);
    expect(said[LADDER.half - 2]![0]!.change).toBeGreaterThan(7);
    expect(said[LADDER.half - 1]![0]!.change).toBeLessThanOrEqual(5);
    expect(said[LADDER.none - 2]![0]!.change).toBeGreaterThan(0);
    expect(said[LADDER.none - 1]![0]!.change).toBe(0);
    expect(ratingOf(store, 1, ladder.id)).toBeGreaterThan(SEASON.after);
  }));

it("sends messages that the line takes, and is complete without its script", () => {
  for (const text of Object.values(JOINS)) expect(lineMessage.safeParse(JSON.parse(text.replaceAll("**", ""))).error, text).toBeUndefined();
  const html = build(undefined, true)["matchmaking.html"]!;
  for (const id of ["rating", "languages", "how", "try", "came"]) expect(html, id).toMatch(new RegExp(`<(input|fieldset|p)[^>]*id="${id}"[^>]*hidden`));
  const plain = html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
  for (const words of ["Matched after 6 seconds", "You have 1000 points, they have 1200, and you win.", "+15", "haven't run on a real Cloudflare account", "can't use matches with strangers"]) expect(plain).toContain(words);
  expect(matchmaking.title.length).toBeLessThanOrEqual(60);
  expect(matchmaking.description.length).toBeLessThanOrEqual(155);
});
