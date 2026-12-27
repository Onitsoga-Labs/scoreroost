import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { hidePlayer } from "../worker/app-object/hidden";
import { countLeagues, readLeague, readPublicLeague } from "../worker/app-object/league";
import { moveOf } from "../worker/app-object/league-move";
import { mondayOf } from "../worker/app-object/day";
import { mergePlayers } from "../worker/app-object/merge";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf } from "../worker/app-object/person";
import { readProgress } from "../worker/app-object/progress";
import { type SentEvent, countEvent } from "../worker/app-object/score";
import { readSetup, rulesOf, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store, dateOf } from "../worker/app-object/store";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { addPublicKey } from "../worker/public-keys";
import { setup as setupSchema } from "../worker/schemas";
import { madeStudio, secretFor } from "./agent";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
const WEEK = 7 * DAY;
const LOTS = room(1e9);
/** A moment in one of the weeks of a test. Week 0 is that of NOW. */
const at = (week: number) => NOW + week * WEEK;

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

type SetupInput = z.input<typeof setupSchema>;
const save = (store: Store, sent: SetupInput, now = NOW) => saveSetup(store, setupSchema.parse(sent), now);
const league = (more: object = {}) => ({ key: "weekly", title: "Weekly", on: "go", tiers: ["Bronze", "Silver", "Gold"], public: true, ...more });
const saved = (store: Store, more: object = {}) => expect(save(store, { leagues: [league(more)] })).toMatchObject({ saved: true });

let keys = 0;
/** One event with the action `go`. */
const play = (store: Store, player: string, amount: number, week = 0, more: Partial<SentEvent> = {}) =>
  countEvent(store, { player, key: `k${keys++}`, at: at(week), actions: [{ name: "go", amount }], ...more }, LOTS, at(week)) as any;
const read = (store: Store, player: string, week = 0) => readLeague(store, "weekly", player, at(week)) as any;
const open = (store: Store, player: string, week = 0) => readPublicLeague(store, "weekly", player, at(week)) as any;
const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;
const hide = (store: Store, player: string, from: "nobody" | "public" | "everyone", week = 0) => hidePlayer(store, player, from, room(1e9), at(week));
const merge = (store: Store, player: string, guest: string, week = 0) => expect(mergePlayers(store, player, { guest, add: false }, `m${keys++}`, LOTS, at(week))).toMatchObject({ duplicate: false });
/** Every seat, by the ids of the players. */
const seats = (store: Store) =>
  store.all<{ player: string; week: number; grp: number; score: number }>("SELECT external_id AS player, week, grp, score FROM seat JOIN player ON player.number = seat.player ORDER BY week, grp, external_id");
/** Rows that point at nobody. */
const orphans = (store: Store) => store.all("SELECT player FROM seat UNION ALL SELECT player FROM rank EXCEPT SELECT number FROM player");

describe("who moves", () => {
  const rule = { tiers: ["a", "b", "c"], up: 5, down: 5 };
  const moves = (scores: number[], tier = 2, more: object = {}) => scores.map((score) => moveOf(scores, score, tier, { ...rule, ...more }));
  const count = (scores: number[], tier = 2, more: object = {}) => [moves(scores, tier, more).filter((m) => m === "up").length, moves(scores, tier, more).filter((m) => m === "down").length];
  const falling = (n: number) => Array.from({ length: n }, (_, i) => 100 - i);

  it("moves a third at most of a group of fewer than 15, and the numbers of the league from 15 on", () => {
    expect(count(falling(1))).toEqual([0, 0]);
    expect(count(falling(2))).toEqual([0, 0]);
    expect(count(falling(3))).toEqual([1, 1]);
    expect(count(falling(14))).toEqual([4, 4]);
    expect(count(falling(15))).toEqual([5, 5]);
    expect(count(falling(30), 2, { up: 10, down: 2 })).toEqual([10, 2]);
    expect(count(falling(14), 2, { up: 2 })).toEqual([2, 4]);
  });

  it("gives a shared place one fate, and takes nobody down who has the score of somebody who stays", () => {
    // Everybody has the same score: all share the first place, so all go up, and at the top nobody goes down.
    expect(count(Array(20).fill(7))).toEqual([20, 0]);
    expect(count(Array(20).fill(7), 3)).toEqual([0, 0]);
    expect(count(Array(2).fill(7))).toEqual([0, 0]);
    // The place of the fifth is shared by three.
    expect(count([...falling(4), 50, 50, 50, ...falling(20).map((n) => n - 80)])).toEqual([7, 5]);
    // Nine share the last score, and only five of them could go. None does.
    expect(count([...falling(11), ...Array(9).fill(1)])).toEqual([5, 0]);
  });

  it("takes nobody down from the first tier, nobody up from the last, and nobody both ways", () => {
    expect(count(falling(20), 1)).toEqual([5, 0]);
    expect(count(falling(20), 3)).toEqual([0, 5]);
    expect(count(falling(20), 1, { tiers: ["only"] })).toEqual([0, 0]);
    expect(count(falling(15), 2, { up: 10, down: 10 })).toEqual([10, 5]);
    expect(count(falling(30), 2, { down: 0 })).toEqual([5, 0]);
  });

  it("starts the week on Monday at 00:00 UTC", () => {
    expect(dateOf(mondayOf(Date.parse("2026-12-27T23:59:59.999Z")))).toBe("2026-12-21");
    expect(dateOf(mondayOf(Date.parse("2026-12-28T00:00:00Z")))).toBe("2026-12-28");
  });
});

describe("a week in a league", () => {
  it("gives a seat with the first action of the week, adds to it, and counts a late event in the week in which it arrives", () =>
    inside("seat", (store) => {
      saved(store);
      expect(play(store, "a", 3).leagues).toEqual([{ league: "weekly", tier: 1, name: "Bronze", moved: null }]);
      expect(play(store, "a", 4).leagues).toEqual([{ league: "weekly", tier: 1, name: "Bronze", moved: null }]);
      // It happened in the week before, and arrives now.
      play(store, "a", 10, 1, { at: at(1) - 6 * DAY });
      expect(seats(store).map(({ week, score }) => [dateOf(week), score])).toEqual([["2026-12-21", 7], ["2026-12-28", 10]]);
      // An event again with the same key counts once.
      const event = { key: "same" };
      play(store, "a", 1, 1, event);
      expect(play(store, "a", 1, 1, event)).toEqual({ duplicate: true });
      expect(read(store, "a", 1).list[0].score).toBe(11);
    }));

  it("says nothing of leagues without one, and nothing of one that is off", () =>
    inside("off", (store) => {
      expect(play(store, "a", 1)).not.toHaveProperty("leagues");
      expect(readProgress(store, "a", 0, NOW)).not.toHaveProperty("leagues");
      saved(store);
      play(store, "a", 1);
      expect((readProgress(store, "a", 0, NOW) as any).leagues).toHaveLength(1);
      // Another action is no business of the league.
      expect(countEvent(store, { player: "a", key: "other", at: NOW, actions: [{ name: "stop", amount: 1 }] }, LOTS, NOW)).toMatchObject({ leagues: [] });

      saved(store, { off: true });
      expect(play(store, "a", 5)).not.toHaveProperty("leagues");
      expect(play(store, "b", 5)).not.toHaveProperty("leagues");
      expect(seats(store).map(({ player, score }) => [player, score])).toEqual([["a", 1]]);
      expect(readProgress(store, "a", 0, NOW)).not.toHaveProperty("leagues");
      expect(read(store, "a")).toEqual({ refused: "unknown_league" });
      expect(open(store, "a")).toEqual({ refused: "unknown_league" });
    }));

  it("keeps one line and the move of the new seat when one event counts an action twice, as a rule that acts does", () =>
    inside("twice", (store) => {
      saved(store);
      for (const [player, amount] of [["a", 9], ["b", 5], ["c", 1]] as const) play(store, player, amount);
      const told = new Map();
      const who = { number: numberOf(store, "a"), id: "a" };
      store.change(at(1), () => {
        countLeagues(store, rulesOf(store).leagues, who, new Map([["go", 2]]), at(1), told);
        countLeagues(store, rulesOf(store).leagues, who, new Map([["go", 3]]), at(1), told);
      });
      expect([...told.values()]).toEqual([{ league: "weekly", tier: 2, name: "Silver", moved: "up" }]);
      expect(read(store, "a", 1).list).toMatchObject([{ player: "a", score: 5 }]);
    }));

  it("fills one group after the other, and says where a player stands in theirs", () =>
    inside("groups", (store) => {
      saved(store, { size: 10 });
      for (let i = 1; i <= 25; i++) play(store, `p${i}`, i);
      expect(read(store, "p3")).toMatchObject({ league: "weekly", title: "Weekly", week: "2026-12-21", tier: 1, name: "Bronze", place: 8, of: 10, ends_at: "2026-12-28T00:00:00.000Z", goes_up: 3, goes_down: 0 });
      expect(read(store, "p3").list.map(({ player }: any) => player)).toEqual(["p10", "p9", "p8", "p7", "p6", "p5", "p4", "p3", "p2", "p1"]);
      expect(read(store, "p21")).toMatchObject({ of: 5, place: 5, goes_up: 1 });
      // Progress has the same line without the list.
      const { list: _, ...line } = read(store, "p3");
      expect((readProgress(store, "p3", 0, NOW) as any).leagues).toEqual([line]);
      // A player of the next week has no place until they play.
      expect(read(store, "p3", 1)).toMatchObject({ week: "2026-12-28", tier: 1, place: null, of: 0, goes_up: 0, goes_down: 0, list: [] });
      expect(read(store, "nobody")).toEqual({ refused: "no_player" });
      expect(readLeague(store, "nope", "p3", NOW)).toEqual({ refused: "unknown_league" });
      expect(open(store, "nobody")).toMatchObject({ tier: 1, place: null, of: 0, list: [] });
    }));

  it("tells the developer's server of each move", () =>
    inside("webhook", (store) => {
      saved(store);
      saveEndpoint(store, { url: "https://game.example/hook", events: ["league.moved"], off: false });
      for (const [player, amount] of [["a", 9], ["b", 5], ["c", 1]] as const) play(store, player, amount);
      expect(store.all("SELECT 1 FROM outbox")).toHaveLength(0);
      for (const player of ["a", "b", "c"]) play(store, player, 1, 1);
      const sent = () => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body));
      // `c` was last, but nobody falls below the first tier.
      expect(sent()).toEqual([{ type: "league.moved", created_at: new Date(at(1)).toISOString(), data: { league: "weekly", title: "Weekly", player: "a", from: 1, to: 2 } }]);
      play(store, "a", 1, 1); // The same week says it once.
      expect(sent()).toHaveLength(1);
      // It is in the player's copy, and goes with them.
      expect((copyOf(store, "a") as any).messages).toHaveLength(1);
      erase(store, "a", at(1), LOTS, at(1));
      expect(sent()).toHaveLength(0);
    }));

  it("writes one row for a score on a seat, and three for a new seat", async () => {
    const rows = async (name: string, leagues: object[]) =>
      inside(name, (store) => {
        save(store, { leagues } as SetupInput);
        // The next week is another day, with a line of its own.
        const written = () => store.all<{ rows: number }>("SELECT ifnull(sum(rows_written), 0) AS rows FROM usage_day")[0]!.rows;
        const cost = (run: () => unknown) => {
          const before = written();
          run();
          return written() - before;
        };
        const send = (week: number) => () => play(store, "a", 1, week);
        send(0)(); // The player and the day.
        return [cost(send(0)), cost(send(1))];
      });
    const [without, withOne] = [await rows("rows-none", []), await rows("rows-one", [league()])];
    expect([withOne[0]! - without[0]!, withOne[1]! - without[1]!]).toEqual([1, 3]);
  });
});

describe("the next week", () => {
  /** Three players in one group: the first goes up and the last goes down. */
  const week = (store: Store, n: number, order: string[]) => Object.fromEntries(order.map((player, i) => [player, play(store, player, 10 - i, n).leagues[0]]));

  it("works out a move only from the last seat, and keeps the tier of somebody who skips weeks", () =>
    inside("skips", (store) => {
      saved(store);
      week(store, 0, ["a", "b", "c"]);
      expect(week(store, 1, ["a", "b", "c"])).toMatchObject({ a: { tier: 2, moved: "up" }, b: { tier: 1, moved: null }, c: { tier: 1, moved: null } });
      // Alone in the second tier in week 1, so `a` stays there, however long they are away.
      expect(play(store, "a", 1, 4).leagues).toEqual([{ league: "weekly", tier: 2, name: "Silver", moved: null }]);
    }));

  it("keeps the tier when the last seat is past its 35 days, and moves by it a day before", () =>
    inside("gone", (store) => {
      saved(store);
      week(store, 0, ["a", "b", "c", "d", "e", "f"]);
      // Five weeks after the end of week 0 the seat still counts.
      expect(play(store, "a", 1, 5).leagues).toMatchObject([{ tier: 2, moved: "up" }]);
      expect(play(store, "b", 1, 6).leagues).toMatchObject([{ tier: 1, moved: null }]);
      // The daily cleanup takes the same seats, and leaves the tiers.
      clean(store, at(6));
      expect(seats(store).map(({ week }) => dateOf(week))).not.toContain("2026-12-21");
      expect(store.all("SELECT 1 FROM rank")).toHaveLength(6);
      expect(play(store, "a", 1, 20).leagues).toMatchObject([{ tier: 2, moved: null }]);
    }));

  it("brings a player down to the top of a league that has fewer tiers now, and goes by `up` as it is now", () =>
    inside("fewer", (store) => {
      saved(store);
      for (let n = 0; n < 2; n++) week(store, n, ["a", "b", "c"]);
      expect(play(store, "a", 1, 2).leagues).toMatchObject([{ tier: 2 }]);
      for (const player of ["d", "e"]) play(store, player, 1, 2);
      saved(store, { tiers: ["Bronze"] });
      expect(read(store, "a", 2)).toMatchObject({ tier: 1, name: "Bronze", goes_up: 0 });
      expect((readProgress(store, "a", 0, at(2)) as any).leagues).toMatchObject([{ tier: 1 }]);
      expect(play(store, "a", 1, 3).leagues).toEqual([{ league: "weekly", tier: 1, name: "Bronze", moved: null }]);

      // Six in a group: two could go up with `up` 2, and one with `up` 1.
      saved(store, { tiers: ["Bronze", "Silver"], up: 2 });
      const six = ["f", "g", "h", "i", "j", "k"];
      for (const [i, player] of six.entries()) play(store, player, 10 - i, 5);
      saved(store, { tiers: ["Bronze", "Silver"], up: 1 });
      expect(play(store, "f", 1, 6).leagues).toMatchObject([{ moved: "up" }]);
      expect(play(store, "g", 1, 6).leagues).toMatchObject([{ moved: null }]);
    }));

  it("lets nothing change what players count by", () =>
    inside("in-use", (store) => {
      saved(store);
      expect(save(store, { leagues: [league({ on: "stop" })] })).toMatchObject({ saved: true });
      saved(store);
      play(store, "a", 1);
      expect(save(store, { leagues: [league({ on: "stop" })] })).toEqual({ refused: "setup_in_use", league: "weekly", fields: ["on"] });
      expect(save(store, { leagues: [league({ title: "New", tiers: ["One"], size: 10, up: 1, down: 0, off: true })] })).toMatchObject({ saved: true, leagues: [{ result: "changed" }] });
      expect(readSetup(store).leagues).toEqual([{ key: "weekly", title: "New", description: null, icon: null, banner: null, on: "go", tiers: ["One"], size: 10, up: 1, down: 0, off: true, public: true }]);
    }));

  it("has 3 leagues at most, and says what each does", () =>
    inside("three", (store) => {
      const three = ["a", "b", "c"].map((key) => league({ key }));
      expect(save(store, { leagues: three, check: true })).toMatchObject({ saved: false, leagues: [{ result: "created" }, {}, {}] });
      expect(readSetup(store).leagues).toEqual([]);
      expect(save(store, { leagues: three })).toMatchObject({ saved: true });
      expect(save(store, { leagues: [league({ key: "d" })] })).toEqual({ refused: "too_many_rules" });
      for (const wrong of [{ tiers: [] }, { tiers: Array(11).fill("x") }, { size: 9 }, { size: 51 }, { up: 0 }, { up: 11 }, { down: -1 }, { down: 11 }]) {
        expect([wrong, setupSchema.safeParse({ leagues: [league(wrong)] }).success]).toEqual([wrong, false]);
      }
      const said = save(store, { leagues: [league({ key: "a", down: 0 })], check: true }) as any;
      expect(said.leagues[0].reads).toContain("Bronze, Silver and Gold");
      expect(said.leagues[0].reads).toContain("nobody goes down");
    }));

  it("puts every one of 200 players in the same tier as a slow model does, over 12 weeks", { timeout: 120_000 }, () =>
    inside("model", (store) => {
      let seed = 41;
      const roll = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      let settings = { tiers: ["1", "2", "3", "4", "5"], size: 20, up: 4, down: 3 };
      saved(store, settings);

      // The model: every group of every week as a map from player to score, and for each player their tier and their last group.
      type Group = Map<string, number>;
      const groups = new Map<string, Group[]>();
      const players = new Map<string, { tier: number; week: number; group: Group }>();
      const model = (player: string, amount: number, week: number) => {
        const old = players.get(player);
        if (old?.week === week) {
          old.group.set(player, old.group.get(player)! + amount);
          return { tier: Math.min(old.tier, settings.tiers.length), moved: null };
        }
        let tier = Math.min(old?.tier ?? 1, settings.tiers.length);
        let moved: "up" | "down" | null = null;
        // A seat goes 35 days after its week, which is five weeks later.
        if (old && week - old.week <= 5) {
          const ranked = [...old.group.values()].sort((a, b) => b - a);
          const most = (n: number) => (ranked.length < 15 ? Math.min(n, Math.floor(ranked.length / 3)) : n);
          const score = old.group.get(player)!;
          if (tier < settings.tiers.length && ranked.slice(0, most(settings.up)).includes(score)) moved = "up";
          else if (tier > 1 && !ranked.slice(0, ranked.length - most(settings.down)).includes(score)) moved = "down";
          tier += moved === "up" ? 1 : moved === "down" ? -1 : 0;
        }
        const list = groups.get(`${week}:${tier}`) ?? [];
        groups.set(`${week}:${tier}`, list);
        if (!list.length || list.at(-1)!.size >= settings.size) list.push(new Map());
        list.at(-1)!.set(player, amount);
        players.set(player, { tier, week, group: list.at(-1)! });
        return { tier, moved };
      };

      const keen = Array.from({ length: 200 }, () => 0.15 + roll() * 0.85);
      const seen = { up: 0, down: 0, small: 0, tiers: new Set<number>() };
      for (let week = 0; week < 12; week++) {
        if (week === 6) settings = { ...settings, up: 6, down: 5 };
        if (week === 9) settings = { ...settings, tiers: ["1", "2", "3"] };
        if (week === 6 || week === 9) saved(store, settings);
        const who = keen.flatMap((often, i) => (roll() < often ? [i] : []));
        // Each plays one to three times, in any order, with scores so small that many are equal.
        const turns = who.flatMap((i) => Array.from({ length: 1 + Math.floor(roll() * 3) }, () => [roll(), i] as const)).sort((a, b) => a[0] - b[0]);
        for (const [, i] of turns) {
          const amount = 1 + Math.floor(roll() * 4);
          const expected = model(`p${i}`, amount, week);
          const { moved, tier } = play(store, `p${i}`, amount, week).leagues[0];
          if (tier !== expected.tier || moved !== expected.moved) expect([week, i, tier, moved]).toEqual([week, i, expected.tier, expected.moved]);
          if (moved) seen[moved as "up" | "down"]++;
          seen.tiers.add(tier);
        }
        for (const [name, list] of groups) if (name.startsWith(`${week}:`)) for (const group of list) seen.small += Number(group.size < 15);
      }
      // The run met what it is there for.
      expect([seen.up > 100, seen.down > 100, seen.small > 5, seen.tiers.size]).toEqual([true, true, true, 5]);
      const tiers = store.all<{ id: string; tier: number }>("SELECT external_id AS id, tier FROM rank JOIN player ON player.number = rank.player");
      expect(Object.fromEntries(tiers.map(({ id, tier }) => [id, tier]))).toEqual(Object.fromEntries([...players].map(([id, { tier }]) => [id, tier])));
      // And every score of every week that is still there.
      expect(seats(store).reduce((sum, { score }) => sum + score, 0)).toBe([...groups.values()].flat().reduce((sum, group) => sum + [...group.values()].reduce((a, b) => a + b, 0), 0));
    }));
});

describe("a player's life in a league", () => {
  it("takes the seat out with a deleted player, in every week, and the others move up", () =>
    inside("delete", (store) => {
      saved(store);
      for (const n of [0, 1]) for (const [player, amount] of [["a", 9], ["b", 5], ["c", 1]] as const) play(store, player, amount, n);
      const gone = numberOf(store, "a");
      erase(store, "a", at(1), LOTS, at(1));
      expect(store.all("SELECT 1 FROM seat WHERE player = ? UNION ALL SELECT 1 FROM rank WHERE player = ?", gone, gone)).toEqual([]);
      expect(orphans(store)).toEqual([]);
      expect(seats(store)).toHaveLength(4);
      expect(read(store, "c", 1)).toMatchObject({ of: 2, place: 2, list: [{ player: "b", place: 1 }, { player: "c", place: 2 }] });
    }));

  it("fills only the newest group, so a place that a player left in an older one stays empty", () =>
    inside("refill", (store) => {
      saved(store, { size: 10 });
      for (let i = 1; i <= 11; i++) play(store, `p${i}`, 1);
      erase(store, "p1", NOW, LOTS, NOW);
      play(store, "late", 1);
      expect([read(store, "p2").of, read(store, "late").of]).toEqual([9, 2]);
    }));

  it("takes a quiet player's tier with them", () =>
    inside("quiet", (store) => {
      saved(store);
      play(store, "a", 1);
      play(store, "b", 1, 110);
      clean(store, at(110));
      expect(store.all("SELECT player FROM rank")).toEqual([{ player: numberOf(store, "b") }]);
      expect(orphans(store)).toEqual([]);
    }));

  it("is left out of public lists when hidden from the public, and keeps their place", () =>
    inside("hidden", (store) => {
      saved(store);
      for (const [player, amount] of [["a", 9], ["b", 5], ["c", 3], ["d", 1]] as const) play(store, player, amount);
      // Left out of public lists only: they stay in the group, and everybody keeps their place.
      hide(store, "b", "public");
      expect(open(store, "c").list.map(({ place, score }: any) => [place, score])).toEqual([[1, 9], [3, 3], [4, 1]]);
      expect(open(store, "c")).toMatchObject({ of: 4, place: 3 });
      expect(open(store, "b").list.map(({ place }: any) => place)).toEqual([1, 2, 3, 4]);
      expect(read(store, "c").list.map(({ player }: any) => player)).toEqual(["a", "b", "c", "d"]);
    }));

  it("moves seats to a group of hidden players and back, and shows each of them only themselves", () =>
    inside("apart", (store) => {
      saved(store);
      for (const n of [0, 1]) for (const [player, amount] of [["a", 9], ["b", 5], ["c", 3], ["d", 1]] as const) play(store, player, amount, n);
      const tier = read(store, "a", 1).tier;
      expect(read(store, "d", 1).of).toBe(3); // `a` went up in week 1, so three are left in the first tier.

      hide(store, "b", "everyone", 1);
      hide(store, "c", "everyone", 1);
      expect(read(store, "d", 1)).toMatchObject({ of: 1, place: 1, list: [{ player: "d" }] });
      expect(read(store, "a", 0).list).toEqual([]);
      // Their own group, where the public list has no line of the other hidden one.
      expect(read(store, "b", 1)).toMatchObject({ of: 2, place: 1 });
      expect(open(store, "b", 1).list).toMatchObject([{ place: 1, me: true }]);
      expect(open(store, "c", 1).list).toMatchObject([{ place: 2, me: true }]);
      // The week before has moved too: nobody else counts them when they work out their move.
      expect(seats(store).filter(({ week }) => week === mondayOf(NOW)).map(({ player, grp }) => [player, Math.floor(grp / 1e9) % 2]).sort()).toEqual([["a", 0], ["b", 1], ["c", 1], ["d", 0]]);
      // A hidden player who plays first in a week sits with the hidden.
      play(store, "b", 1, 2);
      play(store, "d", 1, 2);
      expect(read(store, "b", 2).of).toBe(1);
      expect(read(store, "d", 2).of).toBe(1);
      expect(read(store, "a", 1).tier).toBe(tier);

      hide(store, "b", "nobody", 2);
      expect(read(store, "d", 2)).toMatchObject({ of: 2 });
      expect(store.all("SELECT 1 FROM rank JOIN seat USING (player, league, week, grp)")).toHaveLength(store.all("SELECT 1 FROM rank").length);
    }));

  it("gives a merge the higher tier and the better score of this week, and leaves one seat", () =>
    inside("merge-this-week", (store) => {
      saved(store);
      play(store, "account", 3);
      play(store, "guest", 8, 0, { guest: true });
      const guest = numberOf(store, "guest");
      merge(store, "account", "guest");
      expect(read(store, "account")).toMatchObject({ tier: 1, of: 1, list: [{ player: "account", score: 8 }] });
      expect(store.all("SELECT 1 FROM seat WHERE player = ? UNION ALL SELECT 1 FROM rank WHERE player = ?", guest, guest)).toEqual([]);
      expect(seats(store)).toHaveLength(1);
    }));

  it("does not lose a move that was due when the guest played this week and the player not yet", () =>
    inside("merge-due", (store) => {
      saved(store);
      saveEndpoint(store, { url: "https://game.example/hook", events: ["league.moved"], off: false });
      for (const [player, amount] of [["account", 9], ["b", 5], ["c", 1]] as const) play(store, player, amount);
      play(store, "guest", 4, 1, { guest: true });
      merge(store, "account", "guest", 1);
      expect(read(store, "account", 1)).toMatchObject({ tier: 2, of: 1, list: [{ player: "account", score: 4 }] });
      expect(store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body).data)).toEqual([{ league: "weekly", title: "Weekly", player: "account", from: 1, to: 2 }]);
    }));

  it("does not tell of a move down when the guest's tier was higher", () =>
    inside("merge-no-news", (store) => {
      saved(store);
      saveEndpoint(store, { url: "https://game.example/hook", events: ["league.moved"], off: false });
      // Three of nine go up. The guest wins again and goes to the third tier, and `low` is last and due to go down.
      for (const [i, player] of ["guest", "mid", "low", "d", "e", "f", "g", "h", "i"].entries()) play(store, player, 9 - i, 0, player === "guest" ? { guest: true } : {});
      for (const [i, player] of ["guest", "mid", "low"].entries()) play(store, player, 9 - i, 1);
      expect(play(store, "guest", 1, 2).leagues).toMatchObject([{ tier: 3 }]);
      merge(store, "low", "guest", 2);
      expect(read(store, "low", 2)).toMatchObject({ tier: 3, of: 1 });
      const told = store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body).data);
      expect(told.filter(({ player, to }) => player === "low" && to === 1)).toEqual([]);
    }));

  it("takes the guest's higher tier and their seat, played this week or not", () =>
    inside("merge-higher", (store) => {
      saved(store);
      // The guest wins a week, and is in the second tier in the next.
      for (const [player, amount] of [["g", 9], ["b", 5], ["c", 1]] as const) play(store, player, amount, 0, player === "g" ? { guest: true } : {});
      play(store, "g", 2, 1);
      play(store, "account", 7, 1);
      merge(store, "account", "g", 1);
      expect(read(store, "account", 1)).toMatchObject({ tier: 2, of: 1, list: [{ player: "account", score: 7 }] });
      expect(seats(store).filter(({ week }) => week === mondayOf(at(1)))).toHaveLength(1);

      // And a week later, when nobody has played yet, the tier and the last seat go over.
      for (const [player, amount] of [["h", 9], ["i", 5], ["j", 1]] as const) play(store, player, amount, 3, player === "h" ? { guest: true } : {});
      play(store, "h", 2, 4);
      play(store, "other", 1, 2);
      merge(store, "other", "h", 5);
      expect(read(store, "other", 5)).toMatchObject({ tier: 2, of: 0 });
      // The seat of week 4 is theirs now, and their next move is worked out from it.
      expect(seats(store).filter(({ week }) => week === mondayOf(at(4))).map(({ player }) => player)).toContain("other");
      expect(play(store, "other", 1, 6).leagues).toMatchObject([{ tier: 2, moved: null }]);
      expect(orphans(store)).toEqual([]);
    }));

  it("leaves one seat when both once sat in the same group, and the player has gone down since", () =>
    inside("merge-same-group", (store) => {
      saved(store);
      // The two best of six go up, and share the group of the second tier.
      for (const [i, player] of ["guest", "account", "c", "d", "e", "f"].entries()) play(store, player, 9 - i, 0, player === "guest" ? { guest: true } : {});
      play(store, "guest", 5, 1);
      play(store, "account", 1, 1);
      // A third one in that group, so that the last one goes down.
      store.all("INSERT INTO seat (league, week, grp, player, score) SELECT league, week, grp, ?, 3 FROM seat WHERE week = ? LIMIT 1", numberOf(store, "c"), mondayOf(at(1)));
      expect(play(store, "account", 1, 2).leagues).toMatchObject([{ tier: 1 }]);
      merge(store, "account", "guest", 3);
      expect(read(store, "account", 3)).toMatchObject({ tier: 2, of: 0 });
      expect(seats(store).filter(({ week, player }) => week === mondayOf(at(1)) && player === "account")).toMatchObject([{ score: 5 }]);
      expect(orphans(store)).toEqual([]);
    }));

  it("is in the player's copy, in the export and after a restore, and a deleted player stays out", async () => {
    const lines = await inside("copy", (store) => {
      saved(store);
      for (const n of [0, 1]) for (const [player, amount] of [["a", 9], ["b", 5], ["c", 1]] as const) play(store, player, amount, n);
      hide(store, "c", "everyone", 1);
      const copy = copyOf(store, "a") as any;
      expect(copy.ranks).toEqual([{ league: "weekly", tier: 2, week: "2026-12-28", group: expect.any(Number) }]);
      expect(copy.seats.map(({ league, week, score }: any) => [league, week, score])).toEqual([["weekly", "2026-12-21", 9], ["weekly", "2026-12-28", 9]]);
      // In pieces of one player each.
      const all: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next, { bytes: 1, players: 1, keys: 100, deleted: 100 });
        all.push(...piece.lines);
        next = piece.next;
        if (next === null) break;
      }
      expect(all.filter((line) => line.startsWith('{"league":'))).toHaveLength(1);
      return { all, seats: seats(store), a: read(store, "a", 1).list.map(({ handle: _, ...line }: any) => line) };
    });
    await inside("restored", (store) => {
      restorePart(store, lines.all, at(1));
      restorePart(store, lines.all, at(1)); // The same piece twice changes nothing.
      expect(seats(store)).toEqual(lines.seats);
      expect(read(store, "a", 1).list.map(({ handle: _, ...line }: any) => line)).toEqual(lines.a);
    });
    await inside("restored-late", (store) => {
      // Seven weeks later the seats are past their end date, and the tiers are not.
      restorePart(store, lines.all, at(7));
      expect(seats(store)).toEqual([]);
      expect(play(store, "a", 1, 7).leagues).toMatchObject([{ tier: 2, moved: null }]);
    });
    await inside("restored-deleted", (store) => {
      erase(store, "a", at(1), LOTS, at(1));
      restorePart(store, lines.all, at(1));
      expect(seats(store).map(({ player }) => player)).not.toContain("a");
      expect(orphans(store)).toEqual([]);
    });
  });
});

/* ---- The calls ---- */

const actor = (workspace: string): Actor => ({ user: `user of ${workspace}`, workspace, role: "owner" });
const ask = async (path: string, key: string | null, method = "GET", body?: object, headers: Record<string, string> = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test${path}`, {
    method,
    headers: { ...(key && { Authorization: `Bearer ${key}` }), ...headers },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};
async function withKey(workspace: string, app: App) {
  const secret = await secretFor(actor(workspace), app);
  return { app, secret };
}
async function newApp(workspace: string) {
  await madeStudio(workspace);
  const made = await withKey(workspace, (await createApp(env.DB, actor(workspace), "Game"))!);
  const { key } = (await addPublicKey(env.DB, actor(workspace), made.app, { name: "website", origins: [] })) as { key: string };
  return { ...made, key };
}
const send = (secret: string, player: string, amount: number) =>
  ask("/v1/events", secret, "POST", { player, occurred_at: new Date().toISOString(), look: { avatar: 1 }, actions: [{ name: "go", amount }] }, { "Idempotency-Key": `k${keys++}`, "Content-Type": "application/json" });

describe("the reads of a league", () => {
  it("shows a group to a page only when the developer made the league public, and says so", () =>
    inside("league-closed", (store) => {
      const { public: _, ...closed } = league();
      expect(save(store, { leagues: [closed] })).toMatchObject({ leagues: [{ reads: expect.stringContaining("Only your server can read a group.") }] });
      play(store, "a", 1);
      expect([read(store, "a").of, open(store, "a")]).toEqual([1, { refused: "unknown_league" }]);
      expect(save(store, { leagues: [league()] })).toMatchObject({ leagues: [{ result: "changed", reads: expect.stringContaining("It's public") }] });
      expect(open(store, "a").of).toBe(1);
    }));

  it("answer a server with ids and a page without, and nobody of another app", async () => {
    const [mine, theirs] = [await newApp("league-mine"), await newApp("league-theirs")];
    expect((await ask("/v1/setup", mine.secret, "POST", { leagues: [league()] })).body).toMatchObject({ saved: true });
    await send(mine.secret, "secret-ann", 5);
    await send(mine.secret, "secret-bob", 3);

    const server = await ask("/v1/players/secret-ann/leagues/weekly", mine.secret);
    expect(server.body).toMatchObject({ place: 1, of: 2, list: [{ player: "secret-ann", score: 5 }, { player: "secret-bob", score: 3 }] });
    const token = async (secret: string) => (await ask("/v1/player-tokens", secret, "POST", { player: "secret-ann" })).body.token as string;
    const page = await ask(`/v1/public/${mine.key}/leagues/weekly`, await token(mine.secret));
    expect([page.status, page.headers.get("Cache-Control")]).toEqual([200, "no-store"]);
    expect(page.body.list).toEqual([
      { place: 1, handle: server.body.list[0].handle, label: server.body.list[0].label, score: 5, look: { avatar: 1 }, me: true },
      { place: 2, handle: server.body.list[1].handle, label: server.body.list[1].label, score: 3, look: { avatar: 1 } },
    ]);
    expect(JSON.stringify(page.body)).not.toContain("secret-");

    // Another app has neither the league nor the player.
    expect(await ask("/v1/players/secret-ann/leagues/weekly", theirs.secret)).toMatchObject({ status: 404, body: { error: "unknown_league" } });
    expect((await ask("/v1/setup", theirs.secret, "POST", { leagues: [league()] })).status).toBe(200);
    expect(await ask("/v1/players/secret-ann/leagues/weekly", theirs.secret)).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect(await ask(`/v1/public/${theirs.key}/leagues/weekly`, await token(theirs.secret))).toMatchObject({ status: 200, body: { of: 0, list: [] } });
    // A token of one app opens nothing in another.
    expect(await ask(`/v1/public/${theirs.key}/leagues/weekly`, await token(mine.secret))).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    expect(await ask(`/v1/public/${mine.key}/leagues/weekly`, null)).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    expect((await ask(`/v1/public/${mine.key}/leagues/weekly`, mine.secret)).status).toBe(401);
    expect((await ask("/v1/players/secret-ann/leagues/weekly", mine.key)).status).toBe(401);
  });

  it("are empty again after a test app starts again, and its league stays", async () => {
    const live = await newApp("league-test");
    const test = await withKey("league-test", (await createTestApp(env, actor("league-test"), live.app)) as App);
    await ask("/v1/setup", test.secret, "POST", { leagues: [league()] });
    await send(test.secret, "ann", 5);
    const count = () => runInDurableObject(appObject(env, test.app), ({ store }) => ["seat", "rank"].map((table) => store.all(`SELECT 1 FROM ${table}`).length));
    expect(await count()).toEqual([1, 1]);
    expect((await ask("/v1/clock/reset", test.secret, "POST")).status).toBe(200);
    expect(await count()).toEqual([0, 0]);
    expect((await ask("/v1/setup", test.secret)).body.leagues).toHaveLength(1);
  });
});
