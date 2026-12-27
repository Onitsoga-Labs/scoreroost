import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DAY } from "../worker/app-object/day";
import { roomOf } from "../worker/guard";
import { GROUPS } from "../worker/numbers";
import { inside, saved } from "./social";

/* A day of a game where everybody looks at the list of their city: rankings of groups with the share of the paid plan. */

const MIDNIGHT = Date.parse("2027-01-01T00:00:00Z");
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: MIDNIGHT }));
afterEach(() => void vi.useRealTimers());

/** `players` a day, each looking 6 times at 4 boards. Assumed here: 2.5 times as many are in a city, and there are up to 3,000 cities, a few of them large. */
const day = (name: string, players: number, share: number) =>
  inside(`groups day ${name}`, (store, object) => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const LISTS = ["points", "daily", "row", "count"];
    saved(store, { boards: LISTS.map((key) => ({ key, title: key, mode: "best" })), groups: [{ key: "city", title: "City", least: 2 }] });
    const weight = Array.from({ length: 3000 }, (_, i) => (i + 1) ** -0.7);
    const sum = weight.reduce((a, b) => a + b);
    const cities = weight.flatMap((one, i) => Array<number>(Math.round((one / sum) * players * 2.5)).fill(i));
    const id = (table: string, key: string) => store.all<{ id: number }>(`SELECT id FROM ${table} WHERE key = ?`, key)[0]!.id;
    store.change(MIDNIGHT, () => {
      store.all("INSERT INTO player (external_id, handle, created) SELECT 'p' || key, 'h' || key, 0 FROM json_each(?)", JSON.stringify(cities));
      store.all("INSERT INTO grouped (player, kind, value) SELECT number, ?, 'c' || j.value FROM json_each(?) j JOIN player ON external_id = 'p' || j.key", id("extra", "city"), JSON.stringify(cities));
      for (const key of LISTS) store.all("INSERT INTO entry (board, period, player, score, tiebreak, occurred) SELECT ?, '', number, number % 50, 0, 0 FROM player", id("board", key));
    });
    const looks = Array.from({ length: players }, () => ({ who: random(cities.length), first: random(DAY - 3_600_000) }))
      .flatMap(({ who, first }) => [[0, 0], [300_000, 0], [500_000, 0], [600_000, 1], [605_000, 2], [610_000, 3]].map(([after, list]) => ({ at: first + after!, who, list: LISTS[list!]! })))
      .sort((a, b) => a.at - b.at);
    let [refused, oldest] = [0, 0];
    const writes = vi.spyOn(store, "bill");
    for (const { at, who, list } of looks) {
      vi.setSystemTime(MIDNIGHT + at);
      const said = object.groupRanking(list, undefined, { group: "city", player: `p${who}`, limit: 8, open: false }, share) as { refused?: string; as_of: string };
      if (said.refused) refused++;
      else oldest = Math.max(oldest, MIDNIGHT + at - Date.parse(said.as_of));
    }
    return { refused, oldest, largest: cities.filter((city) => city === 0).length, reads: store.groupReads!.rows, written: writes.mock.calls.length, looks: looks.length };
  });

/** The share, with what the row of an app says about its limits. January has 31 days. */
const shareOf = ({ plan = "free", copy = {}, apps = 1, studios = 1, own, test = false }: { plan?: string; copy?: object; apps?: number; studios?: number; own?: number; test?: boolean }) => {
  const mark = { day: "2027-01-01", begins: "2027-01-01", before: {}, stops: [], apps, studios };
  return roomOf(JSON.stringify([JSON.stringify({ plan, copy }), JSON.stringify(mark), null, null, null, own === undefined ? null : JSON.stringify({ rows_read: { n: own, per: "day" } }), null, test ? "live" : null]), MIDNIGHT).groups;
};
const PAID = shareOf({ plan: "paid" });

it("is a share of what the copy may read, which the limits of the copy and of the app move", () => {
  expect([1, 2, 5, 10].map((apps) => shareOf({ apps }))).toEqual([1_250_000, 625_000, 250_000, 250_000]);
  expect(PAID).toBe(Math.floor((25e9 / 31) * 0.25)); // An even day, not the three of a busy one.
  expect([shareOf({ apps: 2, studios: 2 }), shareOf({ test: true }), shareOf({ own: 1_000_000 }), shareOf({ copy: { rows_read: 40_000_000 } })]).toEqual([312_500, 250_000, 250_000, 10_000_000]);
  expect([shareOf({ copy: { rows_read: 0 } }), shareOf({ copy: { rows_read: null } })]).toEqual([0, Infinity]);
});

it("has room for every look on the paid plan, and no list is older than it may be", async () => {
  const said = await day("paid", 2500, PAID);
  expect(said).toMatchObject({ refused: 0, looks: 15_000 });
  expect(said.oldest).toBeLessThan(Math.max(GROUPS.soonest, (GROUPS.fresh * said.largest) / 1000) * 1000);
  expect(said.written).toBeLessThanOrEqual(Math.ceil(said.reads / 1000)); // Before, one for each ranking.
}, 60_000);

it("answers with older lists when the share is far too small, and stops within it", async () => {
  const share = 200_000;
  const said = await day("small", 2500, share);
  expect(said.refused).toBeGreaterThan(0);
  expect(said.reads).toBeLessThan(share + 2 * said.largest + 10);
}, 60_000);
