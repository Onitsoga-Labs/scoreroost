import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { setupSchema as fileSchema } from "../scripts/site";
import { appObject } from "../worker/app-object";
import { readLeague } from "../worker/app-object/league";
import { readProgress } from "../worker/app-object/progress";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { event, setup } from "../worker/schemas";
import { TEMPLATES, type Template } from "../worker/templates";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
const MINUTE = 60_000;
const LOTS = room(1e9);

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

const template = (key: string) => TEMPLATES.find((one) => one.key === key)!;
/** What `check` says of every thing of a template, as `list key result`. */
const results = (said: any) => Object.entries(said).flatMap(([list, items]) => (Array.isArray(items) ? items.map(({ key, result }) => `${list} ${key} ${result}`) : []));
const save = (store: Store, { setup: sent }: Template, check = false) => saveSetup(store, setup.parse({ ...sent, check }), NOW) as any;

let keys = 0;
/** An event as a template has it, sent at a moment. */
const send = (store: Store, sent: Template["try"][number], at = NOW) => {
  const { occurred_at, ...rest } = event.parse({ ...sent, occurred_at: new Date(at).toISOString() });
  return countEvent(store, { ...rest, key: `k${keys++}`, at: occurred_at }, LOTS, at) as any;
};
const act = (store: Store, player: string, name: string, at = NOW, amount = 1) => send(store, { player, actions: [{ name, amount }] }, at);
const progress = (store: Store, player: string, at = NOW) => readProgress(store, player, 0, at) as any;

/** An app with one template, saved as a developer saves it: checked first, on an app that has nothing. */
const used = <T>(name: string, key: string, run: (store: Store, one: Template) => T) =>
  inside(name, (store) => {
    const one = template(key);
    const checked = save(store, one, true);
    expect(checked.saved).toBe(false);
    expect(results(checked).length).toBeGreaterThan(0);
    for (const line of results(checked)) expect(line).toMatch(/ created$/);
    expect(save(store, one)).toMatchObject({ saved: true });
    for (const sent of one.try) {
      const said = send(store, sent);
      expect(said).toMatchObject({ duplicate: false });
      for (const score of said.scores) expect(score.result).toBe("counted");
    }
    return run(store, one);
  });

describe("the templates", () => {
  it("are six, with plain words of one or two sentences", () => {
    expect(TEMPLATES.map(({ key }) => key)).toEqual(["daily-puzzle", "login-calendar", "season-pass", "energy", "lucky-draw", "weekly-league"]);
    for (const { key, title, says, needs } of TEMPLATES) {
      expect(says.split(/(?<=\.) /).length, key).toBeLessThanOrEqual(2);
      expect(`${title} ${says} ${needs}`, key).not.toMatch(/[!\u2014]/);
    }
    // A game of chance says who draws, and what the law may say of it.
    expect(template("lucky-draw").says).toContain("Your own server does the draw");
    expect(template("lucky-draw").needs).toContain("gambling in some countries");
  });

  it("can all be in one app, and a key that the app has already is shown", () =>
    inside("all", (store) => {
      for (const one of TEMPLATES) expect(save(store, one)).toMatchObject({ saved: true });
      const energy = template("energy");
      expect(results(save(store, energy, true))).toEqual(["counters energy same", "rules spend-energy same"]);
      // The developer's own thing with the same key: the check says that the template would change it.
      saveSetup(store, setup.parse({ counters: [{ key: "energy", title: "Mine", most: 100 }] }), NOW);
      expect(results(save(store, energy, true))).toEqual(["counters energy changed", "rules spend-energy same"]);
    }));

  it("are files that the JSON schema takes, and it refuses what the API refuses", () => {
    const file = z.fromJSONSchema(JSON.parse(fileSchema()));
    for (const { key, setup: sent } of TEMPLATES) {
      expect(file.safeParse({ $schema: "https://scoreroost.test/scoreroost.schema.json", complete: true, ...sent }).error, key).toBeUndefined();
    }
    for (const wrong of [
      { nothing: true },
      { counters: [{ key: "a b", title: "A" }] },
      { counters: [{ key: "a" }] },
      { boards: [{ key: "a", title: "A", mode: "most" }] },
      { rules: [{ key: "a", title: "A", on: "go", when: ["counter.a", ">"], do: [{ tell: "a" }] }] },
      { guest_days: 1 },
      { leagues: [{ key: "a", title: "A", on: "go", tiers: ["One"], size: 5 }] },
    ]) {
      expect(file.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
      expect(setup.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  it("daily puzzle: one result a day on that day's list, a streak, and a freeze for a missed day", () =>
    used("daily", "daily-puzzle", (store) => {
      const solve = (day: number, score = 60) => send(store, { player: "u_1", scores: [{ board: "daily-puzzle", score }], actions: [{ name: "puzzle_done" }] }, NOW + day * DAY);
      // `u_1` has played today. A second, better try changes nothing.
      expect(solve(0, 1).scores).toEqual([{ board: "daily-puzzle", period: "2026-12-23", result: "kept" }]);
      const next = solve(1);
      expect(next.scores).toEqual([{ board: "daily-puzzle", period: "2026-12-24", result: "counted" }]);
      expect(next.streaks).toMatchObject([{ streak: "puzzle-days", run: 2, freezes: 1 }]);
      // One day missed: the freeze covers it.
      expect(solve(3).streaks).toMatchObject([{ run: 3, freezes: 0 }]);
      // And one more without a freeze left starts again.
      expect(solve(5).streaks).toMatchObject([{ run: 1 }]);
      // With the offset, half an hour before midnight UTC is already the next day where the player is.
      const late = Date.parse("2026-12-28T23:30:00Z");
      expect(send(store, { player: "u_1", actions: [{ name: "puzzle_done" }], utc_offset: 60 }, late).streaks).toMatchObject([{ run: 2, state: "done_today" }]);
    }));

  it("login calendar: seven rewards, one for each day on which the game was opened", () =>
    used("calendar", "login-calendar", (store) => {
      const coins = (at: number) => progress(store, "u_1", at).currencies.find(({ currency }: any) => currency === "coins").balance;
      expect(coins(NOW)).toBe(10);
      act(store, "u_1", "app_opened", NOW + MINUTE); // The same day again.
      expect(coins(NOW + MINUTE)).toBe(10);
      // Every other day: a skipped day keeps the place.
      const paid = [2, 4, 6, 8, 10, 12].map((day) => {
        act(store, "u_1", "app_opened", NOW + day * DAY);
        return coins(NOW + day * DAY);
      });
      expect(paid).toEqual([25, 45, 70, 100, 140, 240]);
      const done = progress(store, "u_1", NOW + 12 * DAY).goals;
      expect(done.map(({ goal, done }: any) => [goal, done])).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => [`day-${n}`, true]));
      // After the seventh there is no more.
      act(store, "u_1", "app_opened", NOW + 14 * DAY);
      expect(coins(NOW + 14 * DAY)).toBe(240);
    }));

  it("season pass: 10 steps of 100 points, 50 coins each, and then it is full", () =>
    used("pass", "season-pass", (store) => {
      // The try event had 250 points: two steps.
      expect(progress(store, "u_1")).toMatchObject({ currencies: [{ currency: "coins", balance: 100 }], goals: [{ goal: "season-1", level: 2, levels: 10 }] });
      const rest = act(store, "u_1", "pass_points", NOW, 750);
      expect(rest.goals.map(({ level }: any) => level)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
      expect(act(store, "u_1", "pass_points", NOW, 500)).toMatchObject({ goals: [], points: [] });
      expect(progress(store, "u_1")).toMatchObject({ currencies: [{ balance: 500 }], goals: [{ level: 10, done: true }] });
    }));

  it("energy: 5 to spend, one back every 30 minutes, and none below 0", () =>
    used("energy", "energy", (store) => {
      const energy = (at: number) => progress(store, "u_1", at).counters[0];
      expect(energy(NOW).value).toBe(4);
      for (let i = 0; i < 4; i++) expect(act(store, "u_1", "level_started").rules).toEqual(["spend-energy"]);
      // Empty: the answer does not have the rule, so the game does not start the level.
      expect(act(store, "u_1", "level_started")).toMatchObject({ rules: [], counters: [] });
      expect(energy(NOW)).toMatchObject({ value: 0, next_at: new Date(NOW + 30 * MINUTE).toISOString() });
      expect(energy(NOW + 29 * MINUTE).value).toBe(0);
      expect(energy(NOW + 30 * MINUTE).value).toBe(1);
      expect(energy(NOW + 150 * MINUTE)).toMatchObject({ value: 5, next_at: null });
      expect(energy(NOW + DAY).value).toBe(5);
    }));

  it("lucky draw: counts the losses in a row up to 9, and a win starts again", () =>
    used("draw", "lucky-draw", (store) => {
      const misses = () => progress(store, "u_1").counters[0].value;
      expect(progress(store, "new player")).toEqual({ refused: "no_player" });
      expect(misses()).toBe(0); // The try events: one loss, then a win.
      const seen = Array.from({ length: 10 }, () => (act(store, "u_1", "draw_lost"), misses()));
      expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 9]);
      act(store, "u_1", "draw_won");
      expect(misses()).toBe(0);
    }));

  it("weekly league: groups of 30, the best 5 go up and the last 5 go down", async () => {
    const players = Array.from({ length: 30 }, (_, i) => `p${i + 1}`);
    /** A week of 30 players, the higher number with more wins, and what their first win of the next week does to each. */
    const week = (name: string, tier: number) =>
      inside(name, (store) => {
        expect(save(store, template("weekly-league"))).toMatchObject({ saved: true });
        players.forEach((player, i) => act(store, player, "match_won", NOW, i + 1));
        store.change(NOW, () => void store.all("UPDATE rank SET tier = ?", tier));
        expect(readLeague(store, "weekly-league", "p30", NOW)).toMatchObject({ of: 30, place: 1, goes_up: 5, goes_down: tier > 1 ? 5 : 0 });
        const moved = players.map((player) => [player, act(store, player, "match_won", NOW + 7 * DAY).leagues[0].moved]);
        return Object.fromEntries(["up", "down"].map((way) => [way, moved.filter(([, how]) => how === way).map(([player]) => player)]));
      });
    const top = ["p26", "p27", "p28", "p29", "p30"];
    expect(await week("league-bronze", 1)).toEqual({ up: top, down: [] });
    expect(await week("league-silver", 2)).toEqual({ up: top, down: ["p1", "p2", "p3", "p4", "p5"] });
    // Fewer than 15 move a third of the group, as `needs` says. And the try events make a group.
    await used("league-small", "weekly-league", (store) => {
      expect(readLeague(store, "weekly-league", "u_1", NOW)).toMatchObject({ of: 2, place: 1, goes_up: 0 });
    });
  });
});
