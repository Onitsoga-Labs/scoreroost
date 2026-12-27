import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { restrictPlayer } from "../worker/app-object/hidden";
import { addPoints, flowOf } from "../worker/app-object/currency";
import { levelOf } from "../worker/app-object/level";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { importProgress } from "../worker/app-object/import";
import { mergePlayers } from "../worker/app-object/merge";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf } from "../worker/app-object/person";
import { giveGoal, pointsLines, readPlayer, readProgress, readPublicProgress, removeGoal } from "../worker/app-object/progress";
import { type SentEvent, countEvent } from "../worker/app-object/score";
import { replay } from "../worker/app-object/replay";
import { describeRules, readSetup, rulesOf, saveRule, saveSetup } from "../worker/app-object/setup";
import { changeStreak } from "../worker/app-object/streak";
import { simulate } from "../worker/app-object/simulate";
import { DAY, type Store } from "../worker/app-object/store";
import { firstTimer, runDue } from "../worker/app-object/timer";
import { type Actor } from "../worker/apps";
import { QUIET_PLAYER_DAYS } from "../worker/end-dates";
import { event as eventSchema, importProgress as importSchema, pointsPart, setup as setupSchema, simulate as simulateSchema } from "../worker/schemas";
import { liveApp, madeStudio } from "./agent";
import { room } from "./room";
import { fakedAt } from "../src/setup-form";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
// The objects read the real clock too, so it stands at that day for the whole file.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
const HOUR = 3_600_000;
const LOTS = room(1e9);

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

type SetupInput = z.input<typeof setupSchema>;
const save = (store: Store, sent: SetupInput, now = NOW) => saveSetup(store, setupSchema.parse(sent), now);
const saved = (store: Store, sent: SetupInput) => expect(save(store, sent)).toMatchObject({ saved: true });

let keys = 0;
/** One event with actions: a name, or a name and an amount. */
const act = (store: Store, player: string, actions: (string | [string, number])[], more: Partial<SentEvent> & { now?: number } = {}) => {
  const { now = NOW, ...event } = more;
  const sent = actions.map((one) => (typeof one === "string" ? { name: one, amount: 1 } : { name: one[0], amount: one[1] }));
  return countEvent(store, { player, key: `k${keys++}`, at: now, actions: sent, ...event }, LOTS, now) as any;
};
const progress = (store: Store, player: string, now = NOW, offset = 0) => readProgress(store, player, offset, now) as any;
const balance = (store: Store, player: string, currency: string, now = NOW) => progress(store, player, now).currencies.find((one: any) => one.currency === currency).balance;
const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;

/** The ledger must always add up to the balance. */
function checkLedger(store: Store) {
  const sums = store.all("SELECT player, rule, sum(amount) AS amount FROM ledger GROUP BY player, rule ORDER BY player, rule");
  expect(sums).toEqual(store.all("SELECT player, rule, amount FROM balance ORDER BY player, rule"));
}

/** The counts of who has each level must always equal a fresh count. */
function checkRare(store: Store) {
  const fresh = new Map<string, number>();
  for (const { rule, level } of store.all<{ rule: number; level: number }>("SELECT rule, ifnull(best, level) AS level FROM progress")) {
    for (let one = 1; one <= level; one++) fresh.set(`${rule}:${one}`, (fresh.get(`${rule}:${one}`) ?? 0) + 1);
  }
  const kept = store.all<{ rule: number; level: number; count: number }>("SELECT rule, level, count FROM rare").map((r) => [`${r.rule}:${r.level}`, r.count] as const);
  expect(Object.fromEntries(kept)).toEqual(Object.fromEntries(fresh));
}

/** Rows read and rows written by one call. */
const costOf = (store: Store, run: () => unknown, now: number) => {
  const written = store.today(now).rows_written;
  const read = store.rowsRead;
  run();
  return [store.rowsRead - read, store.today(now).rows_written - written];
};

const goal = (key: string, on: string, count: number, more: object = {}) => ({ key, title: key, steps: [{ on, count }], ...more });
const EVERYTHING = {
  streaks: [{ key: "days", title: "Days", on: "go", freezes: { start: 1, max: 2 }, warn_before: 60 }],
  currencies: [
    { key: "xp", title: "XP", levels: { first: 20 }, earn: [{ on: "go", each: 10 }] },
    { key: "coins", title: "Coins" },
  ],
  goals: [
    goal("one", "go", 1, { gives: [{ currency: "coins", amount: 5 }] }),
    goal("ten", "go", 10),
    goal("all", "go", 100, { for: "everyone" }),
  ],
  guest_days: 30,
} satisfies SetupInput;

describe("a streak", () => {
  /** A number from a seed, so that a failure can be run again. */
  const dice = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

  it("is the same in whatever order the events arrive, with the freezes that were used and earned", { timeout: 120_000 }, () =>
    inside("streak-random", (store) => {
      const rules = [
        { key: "days", title: "Days", on: "go", every: "day" as const, day_starts: 0, freezes: { start: 1, max: 2, earn_every: 4 } },
        { key: "weeks", title: "Weeks", on: "go", every: "week" as const, day_starts: 180, freezes: { start: 0, max: 1, earn_every: 2 } },
      ];
      saved(store, { streaks: rules });
      const roll = dice(7);
      const start = Date.parse("2026-09-28T00:00:00Z");
      let [broken, usedOrEarned] = [0, 0];
      for (let history = 0; history < 300; history++) {
        const player = `h${history}`;
        const often = 0.25 + roll() * 0.7;
        const events: { at: number; offset: number; arrives: number }[] = [];
        for (let day = 0; day < 45; day++) {
          // Some histories have a long gap.
          if (roll() > often || (history % 5 === 0 && day > 10 && day < 30)) continue;
          for (let n = roll() < 0.2 ? 2 : 1; n; n--) {
            const at = start + day * DAY + Math.floor(roll() * DAY);
            const offset = [-600, 0, 330, 840][Math.floor(roll() * 4)]!;
            events.push({ at, offset, arrives: at + Math.floor(roll() * roll() * 6.9 * DAY) });
          }
        }
        if (!events.length) continue;
        events.sort((a, b) => a.arrives - b.arrives);
        for (const { at, offset, arrives } of events) act(store, player, ["go"], { at, utc_offset: offset, now: arrives });

        const now = events.at(-1)!.arrives + Math.floor(roll() * roll() * 12 * DAY);
        const offset = [-600, 0, 840][Math.floor(roll() * 3)]!;
        const got = progress(store, player, now, offset).streaks;
        for (const [i, rule] of rules.entries()) {
          // The slow count: every day, or week, from the first one to today.
          const unit = (at: number, off: number) => {
            const day = Math.floor((at + (off - rule.day_starts) * 60_000) / DAY);
            return rule.every === "day" ? day : Math.floor((day + 3) / 7);
          };
          const active = new Set(events.map((e) => unit(e.at, e.offset)));
          const today = unit(now, offset);
          let [run, best, freezes, last] = [0, 0, rule.freezes.start, null as number | null];
          for (let u = Math.min(...active); u <= Math.max(today, ...active); u++) {
            if (active.has(u)) {
              run++;
              if (run % rule.freezes.earn_every === 0) freezes = Math.min(2 - i, freezes + 1);
              best = Math.max(best, run);
              last = u;
            } else if (u < today && run) {
              if (freezes) freezes--;
              else run = 0;
            }
          }
          const want = {
            run,
            best,
            freezes,
            last: new Date((rule.every === "day" ? last! : last! * 7 - 3) * DAY).toISOString().slice(0, 10),
            state: last! >= today ? "done_today" : run ? "open" : "broken",
          };
          const { run: r, best: b, freezes: f, last: l, state: s } = got[i];
          expect({ history, rule: rule.key, run: r, best: b, freezes: f, last: l, state: s }).toEqual({ history, rule: rule.key, ...want });
          if (best > run) broken++;
          if (freezes !== rule.freezes.start) usedOrEarned++;
        }
      }
      // The histories reach the hard cases: runs that broke, and freezes that moved.
      expect(broken).toBeGreaterThan(100);
      expect(usedOrEarned).toBeGreaterThan(100);
    }),
  );

  it("starts a day late, counts a day once, and takes a freeze for a missed one", () =>
    inside("streak-usual", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", day_starts: 120, freezes: { start: 1 } }] });
      // 01:30 by the player's clock still belongs to the day before.
      const first = act(store, "p", ["go"], { at: Date.parse("2026-12-23T01:30:00Z") });
      expect(first.streaks).toEqual([{ streak: "days", run: 1, best: 1, freezes: 1, state: "open" }]);
      // Our page hears when the day starts, to count the days between. The API's answer stays as it is.
      expect(readPlayer(store, "p", NOW)!.streaks[0]).toMatchObject({ last: "2026-12-22", day_starts: 120 });
      expect(progress(store, "p").streaks[0]).not.toHaveProperty("day_starts");
      expect(progress(store, "p").streaks[0].last).toBe("2026-12-22");
      expect(act(store, "p", ["go"]).streaks[0]).toMatchObject({ run: 2, state: "done_today" });
      const row = store.all("SELECT * FROM streak");
      act(store, "p", ["go"]);
      expect(store.all("SELECT * FROM streak")).toEqual(row);
      expect(progress(store, "p", NOW + 2 * DAY).streaks[0]).toMatchObject({ run: 2, freezes: 0, state: "open" });
      expect(progress(store, "p", NOW + 3 * DAY).streaks[0]).toMatchObject({ run: 0, best: 2, freezes: 0, state: "broken" });
    }));

  it("sets a timer only with warn_before, and names who has a day that ends", () =>
    inside("streak-warn", (store) => {
      saved(store, { streaks: [{ key: "quiet", title: "Quiet", on: "go" }] });
      act(store, "p", ["go"]);
      expect(store.all("SELECT * FROM timer")).toEqual([]);
      saved(store, { streaks: [{ key: "warned", title: "Warned", on: "go", warn_before: 60 }] });
      expect(saveEndpoint(store, { url: "https://example.com/hook", events: ["streak.at_risk"], off: false })).toHaveProperty("id");
      // Two hours ahead of UTC, so the next day ends at 22:00 UTC, and the warning is due an hour before.
      for (const player of ["idle", "busy", "kept"]) act(store, player, ["go"], { utc_offset: 120 });
      const due = Date.parse("2026-12-24T21:00:00Z");
      expect(store.all("SELECT kind, due FROM timer ORDER BY ref")).toEqual(Array(3).fill({ kind: "streak", due }));
      act(store, "busy", ["go"], { utc_offset: 120, now: NOW + DAY });
      restrictPlayer(store, "kept", true, NOW + DAY); // They could not play, so nobody warns them.
      runDue(store, due);
      const sent = store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body));
      expect(sent).toHaveLength(1);
      expect(sent[0].data).toEqual({ streak: "warned", title: "Warned", ends_at: "2026-12-24T22:00:00.000Z", players: ["idle"] });
    }));

  /** An action at noon of a day of December 2026, and where the run stands then. The 7th and every seventh day after it is a Monday. */
  const on = (store: Store, player: string, day: number) => act(store, player, ["go"], { now: Date.parse(`2026-12-${String(day).padStart(2, "0")}T12:00:00Z`) }).streaks[0];
  const warnings = (store: Store) => store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body).data);
  const listen = (store: Store) => expect(saveEndpoint(store, { url: "https://example.com/hook", events: ["streak.at_risk"], off: false })).toHaveProperty("id");

  it("takes no freeze for a day off, counts play on one, and warns before the next day that is on", () =>
    inside("streak-off", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", days_off: [7, 6], freezes: { start: 1 }, warn_before: 60 }] });
      // Friday, then Monday: the weekend asks nothing.
      expect(on(store, "p", 11)).toMatchObject({ run: 1, freezes: 1 });
      expect(on(store, "p", 14)).toMatchObject({ run: 2, freezes: 1 });
      // Tuesday is missed and takes the freeze. Thursday is missed too, and ends the run.
      expect(on(store, "p", 16)).toMatchObject({ run: 3, freezes: 0 });
      expect(on(store, "p", 18)).toMatchObject({ run: 1, best: 3 });
      expect(on(store, "p", 19)).toMatchObject({ run: 2, state: "done_today" });
      // Sunday is off and Monday is missed.
      expect(on(store, "p", 22)).toMatchObject({ run: 1 });

      listen(store);
      on(store, "q", 18);
      const due = Date.parse("2026-12-21T23:00:00Z");
      expect(store.all("SELECT due FROM timer WHERE ref LIKE ?", `%:${numberOf(store, "q")}`)).toEqual([{ due }]);
      runDue(store, due);
      expect(warnings(store)).toEqual([{ streak: "days", title: "Days", ends_at: "2026-12-22T00:00:00.000Z", players: ["q"] }]);
    }));

  /** Runs every timer until none is left, as the alarm would. With `stop` only those before a day of December. */
  const runAll = (store: Store, stop = Infinity, from = 0) => {
    for (let due, i = 0; (due = firstTimer(store)) !== null && due < stop; i++) {
      if (i > 40) throw new Error("A timer goes on for ever.");
      runDue(store, Math.max(due, from));
    }
  };
  const december = (day: number) => Date.parse(`2026-12-${String(day).padStart(2, "0")}T00:00:00Z`);
  const ends = (store: Store) => warnings(store).map(({ ends_at }) => ends_at.slice(0, 16));
  const timers = (store: Store) => store.all("SELECT * FROM timer WHERE kind = 'streak'").length;

  it("warns on each day that needs an action, until the run ends, and never after it", () =>
    inside("streak-chain", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", freezes: { start: 2, max: 2 }, warn_before: 60 }] });
      listen(store);
      // One day of play 5 hours behind UTC, then nothing. Two freezes cover two days, and the third ends the run.
      act(store, "p", ["go"], { now: Date.parse("2026-12-10T18:00:00Z"), utc_offset: -300 });
      runAll(store);
      expect(ends(store)).toEqual(["2026-12-12T05:00", "2026-12-13T05:00", "2026-12-14T05:00"]);
      expect(timers(store)).toBe(0);
      expect(progress(store, "p", Date.parse("2026-12-14T12:00:00Z"), -300).streaks[0]).toMatchObject({ run: 0, best: 1 });
    }));

  it("goes on after a freeze when the player comes back, and leaves out the days off", () =>
    inside("streak-chain-off", (store) => {
      // The 12th and the 13th are a weekend.
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", days_off: [6, 7], freezes: { start: 1, max: 1 }, warn_before: 60 }] });
      listen(store);
      on(store, "p", 10);
      runAll(store, december(15));
      expect(ends(store)).toEqual(["2026-12-12T00:00", "2026-12-15T00:00"]);
      on(store, "q", 10);
      runAll(store, december(12));
      expect(on(store, "q", 14)).toMatchObject({ run: 2, freezes: 0 });
      runAll(store);
      // q played on Monday, so Tuesday is the last day of that run.
      expect(warnings(store).filter(({ players }) => players.includes("q")).map(({ ends_at }) => ends_at.slice(0, 10))).toEqual(["2026-12-12", "2026-12-16"]);
      expect(timers(store)).toBe(0);
    }));

  it("does the same for weeks", () =>
    inside("streak-chain-week", (store) => {
      saved(store, { streaks: [{ key: "weeks", title: "Weeks", on: "go", every: "week", freezes: { start: 1 }, warn_before: 720 }] });
      listen(store);
      on(store, "p", 9);
      runAll(store);
      expect(ends(store)).toEqual(["2026-12-21T00:00", "2026-12-28T00:00"]);
      expect(timers(store)).toBe(0);
    }));

  it("sends nothing while the player is restricted or the streak is off, and is right again after it", () =>
    inside("streak-chain-pause", (store) => {
      const days = { key: "days", title: "Days", on: "go", freezes: { start: 2, max: 2 }, warn_before: 60 };
      saved(store, { streaks: [days] });
      listen(store);
      on(store, "p", 10);
      restrictPlayer(store, "p", true, december(10));
      runAll(store, december(12));
      expect(ends(store)).toEqual([]);
      restrictPlayer(store, "p", false, december(12));
      saved(store, { streaks: [{ ...days, off: true }] });
      runAll(store, december(13));
      expect(ends(store)).toEqual([]);
      saved(store, { streaks: [days] });
      runAll(store);
      expect(ends(store)).toEqual(["2026-12-14T00:00"]);
      // Off until the run is over: no timer is left.
      on(store, "p", 15);
      saved(store, { streaks: [{ ...days, off: true }] });
      runAll(store);
      expect([ends(store).length, timers(store)]).toEqual([1, 0]);
    }));

  it("warns after a freeze that came on the last day, and after a late event", () =>
    inside("streak-chain-gift", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", freezes: { max: 2 }, warn_before: 60 }] });
      listen(store);
      on(store, "p", 10);
      runAll(store, december(12));
      const give = (day: number, key: string) => changeStreak(store, "p", { streak: "days", freezes: 1, utc_offset: 0 }, key, LOTS, day);
      expect(ends(store)).toEqual(["2026-12-12T00:00"]);
      // In the last hour of the 11th, after its warning.
      expect(give(december(12) - 60_000, "gift")).toMatchObject({ run: 1, freezes: 1 });
      runAll(store);
      expect(ends(store)).toEqual(["2026-12-12T00:00", "2026-12-13T00:00"]);
      expect(timers(store)).toBe(0);
      // The run is over. An event of the 11th that comes late, on the 12th, brings it back to life for one more day.
      on(store, "q", 10);
      runAll(store, december(12));
      act(store, "q", ["go"], { at: december(12) - HOUR * 2, now: december(12) + HOUR });
      runAll(store);
      expect(ends(store).slice(-2)).toEqual(["2026-12-12T00:00", "2026-12-13T00:00"]);
      expect(timers(store)).toBe(0);
    }));

  it("keeps the right warning through a merge, an import and a copy of the app", async () => {
    const days = { streaks: [{ key: "days", title: "Days", on: "go", freezes: { start: 1, max: 2 }, warn_before: 60 }] };
    const lines = await inside("streak-chain-moves", (store) => {
      saved(store, days);
      listen(store);
      // The guest was there last, 9 hours ahead of UTC, so their day decides.
      act(store, "own", ["go"], { now: december(9) + 12 * HOUR });
      act(store, "guest", ["go"], { now: december(10) + 3 * HOUR, utc_offset: 540, guest: true });
      expect(mergePlayers(store, "own", { guest: "guest", add: true }, "sum", LOTS, december(10) + 4 * HOUR)).not.toHaveProperty("refused");
      expect(store.all("SELECT day, due FROM timer")).toEqual([{ day: "2026-12-11", due: Date.parse("2026-12-11T14:00:00Z") }]);
      importProgress(store, importSchema.parse({ players: [{ player: "old", occurred_at: "2026-12-10T00:00:00Z", streaks: [{ streak: "days", run: 4, last: "2026-12-09" }] }] }), LOTS, december(10) + 4 * HOUR);
      expect(store.all("SELECT day FROM timer ORDER BY due")).toEqual([{ day: "2026-12-10" }, { day: "2026-12-11" }]);
      return exportPart(store, null).lines;
    });
    await inside("streak-chain-moved", (store) => {
      restorePart(store, lines, december(12));
      listen(store);
      runAll(store, Infinity, december(12));
      const said = warnings(store).flatMap(({ ends_at, players }) => players.map((player: string) => `${player} ${ends_at.slice(0, 16)}`));
      // The first two ended before the copy came back. The day after each is still right, at each player's own place.
      expect(said).not.toContain("old 2026-12-11T00:00");
      expect(said.filter((one: string) => one.startsWith("own")).at(-1)).toMatch(/T15:00$/);
      expect(timers(store)).toBe(0);
    });
  });

  it("costs an event no more rows than one timer did", () =>
    inside("streak-chain-cost", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", freezes: { start: 2, max: 2 }, warn_before: 60 }], goals: [{ key: "a", title: "a", steps: [{ on: "go", count: 50 }] }, { key: "q", title: "q", steps: [{ on: "go", count: 5 }], resets: "day" }] });
      expect([NOW, NOW + 1, NOW + DAY].map((now) => costOf(store, () => act(store, "p", ["go"], { now }), now))).toEqual([[14, 12], [10, 5], [9, 9]]);
    }));

  it("counts the days off inside a long gap", () =>
    inside("streak-gap", (store) => {
      // Only Sundays count here, so two of the twenty days between the 6th and the 27th were missed.
      saved(store, { streaks: [{ key: "sundays", title: "Sundays", on: "go", days_off: [1, 2, 3, 4, 5, 6], freezes: { start: 2 } }] });
      on(store, "p", 6);
      expect(progress(store, "p", Date.parse("2026-12-27T12:00:00Z")).streaks[0]).toMatchObject({ run: 1, freezes: 0, state: "open" });
      expect(progress(store, "p", Date.parse("2027-01-04T12:00:00Z")).streaks[0]).toMatchObject({ run: 0, state: "broken" });
      expect(progress(store, "p", Date.parse("2040-01-01T12:00:00Z")).streaks[0]).toMatchObject({ run: 0, best: 1 });
    }));

  it("has days off only for days, and none in a streak that names none", () =>
    inside("streak-before", (store) => {
      const days = { key: "days", title: "Days", on: "go" };
      expect(setupSchema.safeParse({ streaks: [{ ...days, every: "week", days_off: [1] }] }).success).toBe(false);
      for (const wrong of [[0], [8], [1, 1], [1, 2, 3, 4, 5, 6, 7]]) expect(setupSchema.safeParse({ streaks: [{ ...days, days_off: wrong }] }).success).toBe(false);
      saved(store, { streaks: [days] });
      act(store, "p", ["go"]);
      expect(readSetup(store).streaks[0]).toMatchObject({ days_off: [] });
      expect(save(store, { streaks: [days] })).toMatchObject({ saved: true, streaks: [{ result: "same" }] });
      expect(save(store, { streaks: [{ ...days, days_off: [7] }] })).toMatchObject({ refused: "setup_in_use" });
    }));

  it("is repaired and given freezes by a call, once for a key, and warns again after a repair", () =>
    inside("streak-repair", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", freezes: { max: 2 }, warn_before: 60 }] });
      listen(store);
      on(store, "p", 20);
      const call = (sent: { run?: number; freezes?: number; streak?: string }, key: string, player = "p") => changeStreak(store, player, { streak: "days", utc_offset: 0, ...sent }, key, LOTS, NOW);
      // Two days were missed, and the developer says that the run was 7 yesterday.
      expect(call({ run: 7 }, "a")).toEqual({ duplicate: false, streak: "days", run: 7, best: 7, freezes: 0, last: "2026-12-22", state: "open" });
      expect(call({ run: 7 }, "a")).toEqual({ duplicate: true });
      const due = Date.parse("2026-12-23T23:00:00Z");
      expect(store.all("SELECT kind, due FROM timer")).toEqual([{ kind: "streak", due }]);
      // A late event of a day before the repair changes nothing, and today's counts on.
      expect(act(store, "p", ["go"], { at: NOW - 2 * DAY }).streaks[0]).toMatchObject({ run: 7, state: "open" });
      runDue(store, due);
      expect(warnings(store)).toMatchObject([{ players: ["p"] }]);
      expect(act(store, "p", ["go"]).streaks[0]).toMatchObject({ run: 8, state: "done_today" });
      // What counted today stays, and the best run never goes down.
      expect(call({ run: 3 }, "b")).toMatchObject({ run: 4, best: 8, state: "done_today" });
      expect(call({ freezes: 5 }, "c")).toMatchObject({ run: 4, freezes: 2 });
      expect(call({ freezes: 1 }, "d")).toMatchObject({ run: 4, freezes: 2 });
      expect(progress(store, "p", NOW + 3 * DAY).streaks[0]).toMatchObject({ run: 4, freezes: 0, state: "open" });
      expect(call({ run: 1, streak: "nope" }, "e")).toEqual({ refused: "unknown_streak", streak: "nope" });
      expect(call({ run: 1 }, "f", "nobody")).toEqual({ refused: "no_player" });
      expect(store.all("SELECT 1 FROM player WHERE external_id = 'nobody'")).toEqual([]);
      // A refused call keeps no key, so it can be sent again.
      expect(store.all("SELECT key FROM event_key WHERE key IN ('e', 'f')")).toEqual([]);
    }));

  it("takes freezes and a repair on the day that an import named as the last one", () =>
    inside("streak-import-today", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", freezes: { max: 3 } }], goals: [goal("find", "find", 1, { freeze: "days" })] });
      const streaks = [{ streak: "days", run: 10, last: "2026-12-23" }];
      importProgress(store, importSchema.parse({ players: ["p", "q"].map((player) => ({ player, occurred_at: "2026-12-01T10:00:00Z", streaks })) }), LOTS, NOW);
      const call = (sent: { run?: number; freezes?: number }, key: string, player = "p") => changeStreak(store, player, { streak: "days", utc_offset: 0, ...sent }, key, LOTS, NOW);
      expect(call({ freezes: 1 }, "a")).toMatchObject({ duplicate: false, run: 10, freezes: 1, state: "done_today" });
      expect(act(store, "p", ["find"]).streaks[0]).toMatchObject({ run: 10, freezes: 2 });
      expect(call({ freezes: 5 }, "b")).toMatchObject({ freezes: 3 });
      // Today stays and adds to the repaired run. An event of today does not add it again.
      expect(call({ run: 30 }, "c")).toMatchObject({ run: 31, best: 31, freezes: 3, last: "2026-12-23", state: "done_today" });
      expect(act(store, "p", ["go"]).streaks[0]).toMatchObject({ run: 31, state: "done_today" });
      expect(act(store, "p", ["go"], { at: NOW + DAY, now: NOW + DAY }).streaks[0]).toMatchObject({ run: 32 });
      // For a player further west it is still the day before, and that is their today.
      expect(changeStreak(store, "q", { streak: "days", utc_offset: -720, run: 5 }, "d", LOTS, NOW - 6 * HOUR)).toMatchObject({ run: 6, last: "2026-12-22", state: "done_today" });
    }));

  it("keeps a freeze of a late event, and brings back no run with it that ended after a repair", () =>
    inside("streak-late-freeze", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go", freezes: { max: 3 } }], goals: [goal("find", "find", 1, { freeze: "days" })] });
      act(store, "p", ["go"]);
      expect(changeStreak(store, "p", { streak: "days", utc_offset: 0, run: 30 }, "a", LOTS, NOW)).toMatchObject({ run: 31, freezes: 0 });
      // The next day is missed, so the run starts again on the day after it.
      expect(act(store, "p", ["go"], { at: NOW + 2 * DAY, now: NOW + 2 * DAY }).streaks[0]).toMatchObject({ run: 1, freezes: 0 });
      expect(act(store, "p", ["find"], { at: NOW - DAY, now: NOW + 2 * DAY }).streaks[0]).toMatchObject({ run: 1, freezes: 1, best: 31 });
      // It saves the next day that is missed.
      expect(act(store, "p", ["go"], { at: NOW + 4 * DAY, now: NOW + 4 * DAY }).streaks[0]).toMatchObject({ run: 2, freezes: 0 });
    }));
});

describe("a currency", () => {
  it("writes a line for every change, with a cap a day by our clock and a wait between two", () =>
    inside("ledger", (store) => {
      saved(store, {
        currencies: [
          { key: "capped", title: "Capped", earn: [{ on: "go", each: 10, day_cap: 25 }] },
          { key: "slow", title: "Slow", earn: [{ on: "go", each: 1, wait_seconds: 60 }] },
        ],
      });
      expect(act(store, "p", [["go", 2]]).points).toEqual([
        { currency: "capped", amount: 20, balance: 20, level: null },
        { currency: "slow", amount: 2, balance: 2, level: null },
      ]);
      expect(act(store, "p", ["go"], { now: NOW + 59_000 }).points).toEqual([{ currency: "capped", amount: 5, balance: 25, level: null }]);
      expect(act(store, "p", ["go"], { now: NOW + 61_000 }).points).toEqual([{ currency: "slow", amount: 1, balance: 3, level: null }]);
      // The next day by UTC starts again.
      expect(act(store, "p", ["go"], { now: NOW + 12 * HOUR }).points[0]).toMatchObject({ currency: "capped", amount: 10, balance: 35 });
      checkLedger(store);
    }));

  it("keeps one line for what an action earns on a UTC day, and one for every other change", () =>
    inside("folded", (store) => {
      saved(store, {
        currencies: [
          { key: "xp", title: "XP", earn: [{ on: "go", each: 2 }, { on: "win", each: 3 }] },
          { key: "capped", title: "Capped", earn: [{ on: "go", each: 1, day_cap: 60 }] },
          { key: "slow", title: "Slow", earn: [{ on: "go", each: 1, wait_seconds: 3600 }] },
        ],
      });
      const ledger = (key: string) => store.all("SELECT number, amount, why, at FROM ledger JOIN rule ON rule.id = rule WHERE key = ? ORDER BY number", key);
      for (let i = 0; i < 50; i++) act(store, "p", ["go"], { now: NOW + i * 1000 });
      expect(ledger("xp")).toEqual([{ number: 1, amount: 100, why: "on:go", at: NOW + 49_000 }]);
      // Another action between them, and a call that spends: each has its own line, and `go` goes on in its first one.
      act(store, "p", ["win"], { now: NOW + 50_000 });
      for (const key of ["s1", "s2"]) addPoints(store, "p", { currency: "xp", amount: -10, to_zero: false, reason: "shop" }, key, LOTS, NOW + 51_000);
      act(store, "p", ["go"], { now: NOW + 52_000 });
      expect(ledger("xp").map(({ amount, why }: any) => [why, amount])).toEqual([["on:go", 102], ["on:win", 3], ["call:shop", -10], ["call:shop", -10]]);

      // The cap and the wait hold up to midnight. The cap starts again there, in a line of its own, and the wait goes on over it.
      const midnight = NOW + 12 * HOUR;
      act(store, "p", [["go", 100]], { now: midnight - 1000 });
      expect(act(store, "p", ["go"], { now: midnight - 500 }).points.map(({ currency }: any) => currency)).toEqual(["xp"]);
      expect(act(store, "p", [["go", 7]], { now: midnight }).points.map(({ currency }: any) => currency)).toEqual(["xp", "capped"]);
      expect(ledger("capped").map(({ amount }: any) => amount)).toEqual([60, 7]);
      expect(ledger("slow").map(({ amount }: any) => amount)).toEqual([101]);
      checkLedger(store);
    }));

  it("keeps a gift and a penalty of one action apart, and a sum that would not be exact any more", () =>
    inside("folded-signs", (store) => {
      saved(store, { currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: 5, day_cap: 10 }] }] });
      act(store, "p", ["go"]);
      saved(store, { currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: -2, day_cap: 3 }] }] });
      act(store, "p", ["go"]);
      act(store, "p", ["go"]);
      const amounts = () => store.all<{ amount: number }>("SELECT amount FROM ledger ORDER BY number").map(({ amount }) => amount);
      expect(amounts()).toEqual([5, -3]);
      saved(store, { currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: 5, day_cap: 10 }] }] });
      act(store, "p", [["go", 9]]);
      expect(amounts()).toEqual([10, -3]);
      checkLedger(store);
      saved(store, { currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: 5 }] }] });
      store.all("UPDATE ledger SET amount = 1e15 WHERE amount = 10");
      act(store, "p", ["go"]);
      expect(amounts()).toEqual([1e15, -3, 5]);
    }));

  it("has the same balance and the same lines after a merge, a copy and a restore, and a cap still counts both sides", async () => {
    const setup: SetupInput = { currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: 1, day_cap: 10 }] }] };
    const all = (store: Store) => [store.all("SELECT rule, number, amount, why, at FROM ledger ORDER BY number"), store.all("SELECT rule, amount FROM balance")];
    const object = (id: string) => appObject(env, { id, jurisdiction: "eu" });
    const before = await inside("folded-from", (store) => {
      saved(store, setup);
      for (let i = 0; i < 4; i++) for (const [player, guest] of [["a", false], ["old", true]] as const) act(store, player, ["go"], { now: NOW + i, guest });
      expect(store.all("SELECT amount FROM ledger")).toEqual([{ amount: 4 }, { amount: 4 }]);
      mergePlayers(store, "a", { guest: "old", add: true }, "m", LOTS, NOW + 10);
      checkLedger(store);
      expect(act(store, "a", [["go", 9]], { now: NOW + 11 }).points).toMatchObject([{ amount: 2, balance: 10 }]);
      expect(act(store, "a", ["go"], { now: NOW + 12 }).points).toEqual([]);
      checkLedger(store);
      expect((copyOf(store, "a") as any).ledger.map(({ amount }: any) => amount).sort()).toEqual([0, 4, 6]);
      return all(store);
    });
    const lines: string[] = [];
    for (let next: string | null = null, first = true; first || next; first = false) {
      const part: { lines: string[]; next: string | null } = await object("folded-from").exportPart(next);
      lines.push(...part.lines);
      next = part.next;
    }
    await object("folded-to").restorePart(lines);
    await inside("folded-to", (store) => {
      expect(all(store)).toEqual(before);
      expect(act(store, "a", ["go"], { now: NOW + 13 }).points).toEqual([]);
    });
  });

  it("adds and spends by a call, once for a key, and never below 0 or above 1e15", () =>
    inside("points", (store) => {
      saved(store, { currencies: [{ key: "coins", title: "Coins" }, { key: "xp", title: "XP", levels: { steps: [10, 50] } }, { key: "old", title: "Old", off: true }] });
      const add = (currency: string, amount: number, key: string, player = "p", budget = LOTS) => addPoints(store, player, { currency, amount, to_zero: false, reason: "shop" }, key, budget, NOW) as any;
      expect(add("coins", 5, "a")).toEqual({ refused: "no_player" });
      expect(store.all("SELECT * FROM player")).toEqual([]);
      act(store, "p", ["nothing"]);
      expect(add("coins", 100, "a")).toEqual({ duplicate: false, currency: "coins", amount: 100, balance: 100, level: null });
      expect(add("coins", -100, "b")).toMatchObject({ amount: -100, balance: 0 });
      // Sent again, the spend is a duplicate, although the player could not pay it twice.
      expect(add("coins", -100, "b")).toEqual({ duplicate: true });
      expect(add("coins", -1, "c")).toEqual({ refused: "not_enough" });
      expect(add("nope", 1, "c")).toEqual({ refused: "unknown_currency" });
      expect(add("old", 1, "c")).toEqual({ refused: "unknown_currency" });
      expect(add("xp", 60, "d")).toMatchObject({ balance: 60, level: 3 });
      expect(add("xp", -1, "e")).toMatchObject({ amount: -1, balance: 59, level: 3 });
      expect(add("coins", 1, "f", "p", room(0))).toMatchObject({ refused: "over_budget" });
      checkLedger(store);

      store.all("UPDATE balance SET amount = 1e15 - 5 WHERE rule = 1");
      expect(add("coins", 100, "g")).toMatchObject({ amount: 5, balance: 1e15 });
      expect(store.all("SELECT amount FROM ledger WHERE rule = 1 ORDER BY number DESC LIMIT 1")).toEqual([{ amount: 5 }]);
      const lines = store.all("SELECT * FROM ledger").length;
      expect(add("coins", 1, "h")).toMatchObject({ amount: 0, balance: 1e15 });
      expect(store.all("SELECT * FROM ledger")).toHaveLength(lines);
    }));

  it("takes experience away, the level follows, and a level is news once", () =>
    inside("xp-down", (store) => {
      saved(store, { currencies: [{ key: "xp", title: "XP", levels: { steps: [10, 50, 100] } }] });
      saveEndpoint(store, { url: "https://example.com/hook", events: ["level.up"], off: false });
      act(store, "p", ["nothing"]);
      const add = (amount: number, key: string, to_zero = false) => addPoints(store, "p", { currency: "xp", amount, to_zero, reason: "test" }, key, LOTS, NOW) as any;
      const told = () => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body).data.level);
      expect(add(60, "a")).toMatchObject({ balance: 60, level: 3 });
      expect(add(-55, "b")).toEqual({ duplicate: false, currency: "xp", amount: -55, balance: 5, level: 1 });
      expect(add(-55, "b")).toEqual({ duplicate: true });
      expect(add(-6, "c")).toEqual({ refused: "not_enough" });
      expect(add(55, "d")).toMatchObject({ balance: 60, level: 3 });
      expect(told()).toEqual([3]);
      // A new level is news, also after a fall.
      add(-60, "e");
      expect(add(100, "f")).toMatchObject({ level: 4 });
      expect(told()).toEqual([3, 4]);
      // More than there is: it takes what is there. With nothing there the call still counts, and writes no line.
      expect(add(-500, "g", true)).toEqual({ duplicate: false, currency: "xp", amount: -100, balance: 0, level: 1 });
      const lines = store.all("SELECT * FROM ledger").length;
      expect(add(-500, "h", true)).toEqual({ duplicate: false, currency: "xp", amount: 0, balance: 0, level: 1 });
      expect(add(-500, "h", true)).toEqual({ duplicate: true });
      expect(store.all("SELECT * FROM ledger")).toHaveLength(lines);
      // `to_zero` changes nothing when points are added.
      expect(add(7, "i", true)).toMatchObject({ amount: 7, balance: 7 });
      checkLedger(store);

      // A copy of the app and of the player keeps the most that they had, so a restored player hears nothing again.
      expect((copyOf(store, "p") as any).balances).toEqual([{ currency: "xp", balance: 7, top: 100 }]);
    }));

  it("takes points by a rule, never below 0, with a cap a day and a wait between two", () =>
    inside("penalty", (store) => {
      saved(store, {
        currencies: [
          { key: "capped", title: "Capped", earn: [{ on: "win", each: 100 }, { on: "fail", each: -10, day_cap: 25 }] },
          { key: "slow", title: "Slow", earn: [{ on: "win", each: 5 }, { on: "fail", each: -1, wait_seconds: 60 }] },
        ],
      });
      // Nothing to take: no line, and the wait does not start.
      expect(act(store, "p", ["fail"]).points).toEqual([]);
      expect(store.all("SELECT * FROM ledger")).toEqual([]);
      act(store, "p", ["win"]);
      expect(act(store, "p", [["fail", 2]]).points).toEqual([
        { currency: "capped", amount: -20, balance: 80, level: null },
        { currency: "slow", amount: -2, balance: 3, level: null },
      ]);
      expect(act(store, "p", ["fail"], { now: NOW + 59_000 }).points).toEqual([{ currency: "capped", amount: -5, balance: 75, level: null }]);
      expect(act(store, "p", ["fail"], { now: NOW + 61_000 }).points).toEqual([{ currency: "slow", amount: -1, balance: 2, level: null }]);
      expect(act(store, "p", [["fail", 9]], { now: NOW + 12 * HOUR }).points).toEqual([
        { currency: "capped", amount: -25, balance: 50, level: null },
        { currency: "slow", amount: -2, balance: 0, level: null },
      ]);
      checkLedger(store);
      expect(readSetup(store).currencies[0]!.earn[1]).toMatchObject({ each: -10, day_cap: 25 });
    }));

  it("shows points that a rule takes in the simulator and in a replay", () =>
    inside("penalty-tried", (store) => {
      const currencies = [{ key: "xp", title: "XP", levels: { steps: [10] }, earn: [{ on: "win", each: 10 }, { on: "fail", each: -4 }] }];
      saved(store, { currencies });
      const tried = simulate(store, simulateSchema.parse({ days: 2, players: [{ name: "unlucky", plays: 100, actions: [{ name: "win" }, { name: "fail" }] }] }), LOTS, NOW) as any;
      expect(tried.players[0].days.map((day: any) => [day.balances.xp, day.levels.xp])).toEqual([[6, 1], [12, 2]]);
      expect(tried.warnings).not.toContain("`xp` has no daily cap for `fail`.");
      act(store, "p", [["win", 3]]);
      act(store, "p", ["fail"]);
      const harder = [{ ...currencies[0]!, earn: [{ on: "win", each: 10 }, { on: "fail", each: -40 }] }];
      const { now, then } = (replay(store, setupSchema.parse({ currencies: harder }), LOTS, NOW) as any).replay;
      expect([now.points, then.points]).toEqual([[{ currency: "xp", amount: 26, players: 1 }], [{ currency: "xp", amount: 0, players: 1 }]]);
    }));

  it("has levels that start where they say", () => {
    const growing = { first: 100, growth: 50 };
    expect([0, 99, 100, 249, 250].map((points) => levelOf(growing, points).level)).toEqual([1, 1, 2, 2, 3]);
    expect(levelOf(growing, 100).next_at).toBe(250);
    expect(levelOf({ first: 1, growth: 0 }, 1e15)).toEqual({ level: 1e15 + 1, next_at: 1e15 + 1 });
    expect(levelOf({ steps: [10, 50] }, 50)).toEqual({ level: 3, next_at: null });
    expect(levelOf(null, 50)).toEqual({ level: null, next_at: null });
  });
});

describe("a goal", () => {
  it("counts only after the goals before it, and only in its time", () =>
    inside("goal-after", (store) => {
      saved(store, {
        goals: [
          goal("first", "go", 2),
          goal("second", "go", 1, { after: ["first"] }),
          goal("window", "go", 5, { starts: "2026-12-23T12:00:00Z", ends: "2026-12-24T12:00:00Z" }),
        ],
      });
      // The event that finishes `first` does not count for `second`.
      expect(act(store, "p", [["go", 2]], { at: NOW - 1, now: NOW }).goals).toMatchObject([{ goal: "first", level: 1 }]);
      expect(act(store, "p", ["go"]).goals).toMatchObject([{ goal: "second", level: 1 }]);
      act(store, "p", ["go"], { at: NOW + DAY, now: NOW + DAY });
      expect(progress(store, "p").goals.map((one: any) => one.steps[0].count)).toEqual([2, 1, 1]);
      const rows = store.all("SELECT * FROM progress ORDER BY rule");
      act(store, "p", ["go"], { at: NOW + DAY, now: NOW + DAY });
      expect(store.all("SELECT * FROM progress ORDER BY rule")).toEqual(rows);
    }));

  it("pays each level, also two at once, and tells the developer's server", () =>
    inside("goal-levels", (store) => {
      saved(store, {
        currencies: [{ key: "xp", title: "XP", levels: { first: 100 } }],
        goals: [goal("solver", "go", 100, { levels: [2, 4, 100], gives: [{ currency: "xp", amount: 60 }] })],
      });
      act(store, "quiet", [["go", 5]]);
      expect(store.all("SELECT * FROM outbox")).toEqual([]);
      saveEndpoint(store, { url: "https://example.com/hook", events: ["goal.done", "level.up"], off: false });
      const answer = act(store, "p", [["go", 5]]);
      expect(answer.goals).toMatchObject([{ goal: "solver", level: 1 }, { goal: "solver", level: 2 }]);
      expect(answer.points).toEqual([{ currency: "xp", amount: 120, balance: 120, level: 2 }]);
      expect(progress(store, "p").goals[0]).toMatchObject({ level: 2, levels: 3, done: false, steps: [{ on: "go", count: 5, of: 100 }], rare: 2 });
      const sent = store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body));
      expect(sent.map((one) => [one.type, one.data.player, one.data.level])).toEqual([["goal.done", "p", 1], ["goal.done", "p", 2], ["level.up", "p", 2]]);
      checkLedger(store);
      checkRare(store);
    }));

  it("for everyone adds up, and pays each who took part at their next event", () =>
    inside("goal-everyone", (store) => {
      saved(store, { currencies: [{ key: "coins", title: "Coins" }], goals: [goal("together", "go", 5, { for: "everyone", gives: [{ currency: "coins", amount: 10 }] })] });
      saveEndpoint(store, { url: "https://example.com/hook", events: ["goal.done"], off: false });
      expect(act(store, "a", [["go", 3]]).goals).toEqual([]);
      expect(act(store, "b", [["go", 9]]).goals).toMatchObject([{ goal: "together", level: 1 }]);
      expect(balance(store, "b", "coins")).toBe(10);
      expect(balance(store, "a", "coins")).toBe(0);
      expect(progress(store, "a").goals[0]).toMatchObject({ level: 1, done: true, steps: [{ count: 5, of: 5 }] });
      expect(act(store, "a", ["other"]).goals).toMatchObject([{ goal: "together", level: 1 }]);
      expect(act(store, "a", ["go"]).goals).toEqual([]);
      expect(balance(store, "a", "coins")).toBe(10);
      const sent = store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body).data);
      expect(sent).toMatchObject([{ goal: "together", player: null, level: 1 }]);
      checkLedger(store);
      checkRare(store);
    }));

  it("gives a freeze, and hides a secret one from the player until they have it", () =>
    inside("goal-secret", (store) => {
      saved(store, {
        streaks: [{ key: "days", title: "Days", on: "go", freezes: { start: 0, max: 1 } }],
        goals: [goal("hidden", "find", 1, { secret: true, freeze: "days" }), goal("off", "find", 1, { off: true })],
      });
      act(store, "p", ["go"]);
      const names = () => (readPublicProgress(store, "p", 0, NOW) as any).goals.map((one: any) => one.goal);
      expect(names()).toEqual([]);
      expect(progress(store, "p").goals.map((one: any) => one.goal)).toEqual(["hidden"]);
      expect(act(store, "p", ["find"])).toMatchObject({ goals: [{ goal: "hidden", level: 1 }], streaks: [{ streak: "days", run: 1, freezes: 1 }] });
      expect(names()).toEqual(["hidden"]);
      // The freeze covers the next day.
      expect(progress(store, "p", NOW + 2 * DAY).streaks[0]).toMatchObject({ run: 1, freezes: 0, state: "open" });
    }));
});

describe("the setup", () => {
  it("is saved as a whole or not at all, and a check saves nothing", () =>
    inside("setup-whole", (store) => {
      const empty = readSetup(store);
      const boards = [{ key: "b", title: "B", mode: "best" as const }];
      const wrong: [SetupInput, string][] = [
        [{ goals: [goal("g", "go", 1, { gives: [{ currency: "nope", amount: 1 }] })] }, "unknown_currency"],
        [{ goals: [goal("g", "go", 1, { after: ["nope"] })] }, "unknown_goal"],
        [{ goals: [goal("g", "go", 1, { freeze: "nope" })] }, "unknown_streak"],
        [{ goals: [goal("g", "go", 1, { after: ["h"] }), goal("h", "go", 1, { after: ["g"] })] }, "goals_in_a_circle"],
      ];
      for (const [broken, refused] of wrong) {
        expect(save(store, { boards, ...EVERYTHING, ...broken })).toMatchObject({ refused });
        expect(readSetup(store)).toEqual(empty);
      }
      expect(save(store, { boards, ...EVERYTHING, check: true })).toMatchObject({ saved: false, streaks: [{ key: "days", result: "created", reads: expect.stringContaining("freeze") }] });
      expect(readSetup(store)).toEqual(empty);
      saved(store, { boards, ...EVERYTHING });

      // What is read can be saved again, and changes nothing.
      const read = readSetup(store);
      const again = save(store, read as SetupInput) as any;
      for (const list of ["boards", "streaks", "currencies", "goals"]) expect(again[list].map((one: any) => one.result)).toEqual(again[list].map(() => "same"));
      expect(again.guest_days.result).toBe("same");
      expect(readSetup(store)).toEqual(read);
    }));

  it("changes a rule freely until a player has something from it", () =>
    inside("setup-in-use", (store) => {
      saved(store, EVERYTHING);
      saved(store, { streaks: [{ key: "days", title: "Days", on: "run" }] });
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go" }] });
      act(store, "p", ["go"]);
      expect(save(store, { streaks: [{ key: "days", title: "Days", on: "run" }] })).toEqual({ refused: "setup_in_use", streak: "days", fields: ["on"] });
      expect(save(store, { goals: [goal("ten", "go", 11)] })).toEqual({ refused: "setup_in_use", goal: "ten", fields: ["steps"] });
      // The title, `off` and what a currency earns can still change.
      saved(store, {
        streaks: [{ key: "days", title: "New", on: "go", off: true }],
        currencies: [{ key: "xp", title: "XP", levels: { first: 20 }, earn: [{ on: "go", each: 99 }] }],
      });
      expect(save(store, { currencies: Array.from({ length: 5 }, (_, i) => ({ key: `c${i}`, title: "C" })) })).toEqual({ refused: "too_many_rules" });
      expect(progress(store, "p").streaks).toEqual([]);
    }));
});

describe("an event", () => {
  const rows = (store: Store, send: () => unknown, now = NOW) => {
    const before = store.today(now).rows_written;
    send();
    return store.today(now).rows_written - before;
  };
  const scored = (store: Store, key: string) => countEvent(store, { player: "p", key, at: NOW, scores: [{ board: "b", score: 1 }] }, LOTS, NOW);
  const board = { boards: [{ key: "b", title: "B", mode: "first" as const }] };

  it("without actions answers and costs as before, whatever is set up", async () => {
    const run = (name: string, sent: SetupInput) =>
      inside(name, (store) => {
        saved(store, sent);
        let answer;
        const cost = [rows(store, () => (answer = scored(store, "a"))), rows(store, () => scored(store, "b"))];
        return { answer, cost };
      });
    const plain = await run("rows-plain", board);
    expect(await run("rows-set-up", { ...board, ...EVERYTHING })).toEqual(plain);
    expect(plain.answer).toEqual({ duplicate: false, scores: [{ board: "b", period: "", result: "counted" }] });
  });

  it("writes few rows with one streak, one currency and one goal", () =>
    inside("rows-actions", (store) => {
      saved(store, { streaks: [{ key: "days", title: "Days", on: "go" }], currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: 1 }] }], goals: [goal("ten", "go", 10)] });
      const cost = (actions: string[], now = NOW) => rows(store, () => act(store, "p", actions, { at: now, now }), now);
      // A new player, the same day again, the next day, and for comparison an action that nothing listens to.
      expect([cost(["go"]), cost(["go"]), cost(["go"], NOW + DAY), cost(["nothing"])]).toEqual([12, 7, 9, 4]); // One of each is the day's sum of the currency: currency.ts.
    }));

  it("counts actions once, keeps them in the log without the offset, and does nothing with unknown ones", () =>
    inside("resend", (store) => {
      saved(store, EVERYTHING);
      const sent = { key: "same", utc_offset: -300 };
      act(store, "p", ["go"], sent);
      const before = [store.all("SELECT * FROM streak"), store.all("SELECT * FROM ledger"), store.all("SELECT * FROM progress")];
      expect(act(store, "p", ["go"], sent)).toEqual({ duplicate: true });
      expect([store.all("SELECT * FROM streak"), store.all("SELECT * FROM ledger"), store.all("SELECT * FROM progress")]).toEqual(before);
      expect(act(store, "p", ["nothing"])).toEqual({ duplicate: false, scores: [], streaks: [], points: [], goals: [] });
      const [log] = store.all<{ event_json: string }>("SELECT event_json FROM event_log ORDER BY number");
      expect(JSON.parse(log!.event_json)).toHaveProperty("actions");
      expect(log!.event_json).not.toContain("utc_offset");
    }));

  it("needs scores or actions, within their limits", () => {
    const fits = (more: object) => eventSchema.safeParse({ player: "p", occurred_at: "2026-12-23T12:00:00Z", ...more }).success;
    const go = { name: "go" };
    expect(fits({ actions: [go], utc_offset: 840 })).toBe(true);
    expect([fits({}), fits({ actions: [] }), fits({ actions: Array(11).fill(go) }), fits({ actions: [go], utc_offset: 841 })]).toEqual([false, false, false, false]);
    expect(fits({ actions: [{ name: "go", note: "x" }] })).toBe(false);
  });
});

describe("the data of a player", () => {
  const TABLES = ["streak", "balance", "ledger", "progress"];
  const of = (store: Store, table: string, number: number) => store.all(`SELECT * FROM ${table} WHERE player = ?`, number);
  const timers = (store: Store, number: number) => store.all("SELECT * FROM timer WHERE kind = 'streak' AND ref LIKE ?", `%:${number}`);

  function seeded(store: Store) {
    saved(store, EVERYTHING);
    for (const player of ["gone", "stays"]) {
      for (let day = 2; day >= 0; day--) act(store, player, ["go"], { at: NOW - day * DAY });
    }
    return [numberOf(store, "gone"), numberOf(store, "stays")] as const;
  }

  it("is in their copy, and goes when they are deleted", () =>
    inside("delete", (store) => {
      const [gone, stays] = seeded(store);
      for (const table of TABLES) expect(of(store, table, gone).length).toBeGreaterThan(0);
      expect(timers(store, gone)).toHaveLength(1);
      expect(copyOf(store, "gone")).toMatchObject({
        streaks: [{ streak: "days" }],
        balances: [{ currency: "xp", balance: 30 }, { currency: "coins", balance: 5 }],
        goals: [{ goal: "one", level: 1 }, { goal: "ten", counts: [3] }, { goal: "all" }],
        ledger: expect.arrayContaining([expect.objectContaining({ currency: "coins", amount: 5, why: "goal:one" })]),
      });
      const kept = TABLES.map((table) => of(store, table, stays));
      expect(erase(store, "gone", NOW + 1, LOTS, NOW)).toMatchObject({ deleted: true });
      for (const table of TABLES) expect(of(store, table, gone)).toEqual([]);
      expect(timers(store, gone)).toEqual([]);
      expect(TABLES.map((table) => of(store, table, stays))).toEqual(kept);
      expect(timers(store, stays)).toHaveLength(1);
      // The count of all stays: it names nobody.
      expect(store.all("SELECT * FROM shared")).toHaveLength(1);
      checkRare(store);
    }));

  it("goes when the player is quiet, and a ledger line goes after 400 days", () =>
    inside("quiet", (store) => {
      seeded(store);
      const later = NOW + 401 * DAY;
      act(store, "stays", ["other"], { now: later });
      clean(store, later);
      const stays = numberOf(store, "stays");
      expect(of(store, "ledger", stays)).toEqual([]);
      expect(balance(store, "stays", "xp", later)).toBe(30);
      clean(store, later + (QUIET_PLAYER_DAYS + 1) * DAY);
      for (const table of [...TABLES, "rare"]) expect(store.all(`SELECT * FROM ${table}`)).toEqual([]);
      expect(store.all("SELECT * FROM timer WHERE kind = 'streak'")).toEqual([]);
    }));

  it("comes back from a copy with the most that a balance was, so no level is news again", async () => {
    const lines = await inside("top-from", (store) => {
      saved(store, { currencies: [{ key: "xp", title: "XP", levels: { steps: [10] } }] });
      act(store, "p", ["nothing"]);
      for (const [amount, key] of [[20, "a"], [-20, "b"]] as const) addPoints(store, "p", { currency: "xp", amount, to_zero: false, reason: "test" }, key, LOTS, NOW);
      return exportPart(store, null, { players: 10, keys: 100, bytes: 100_000, deleted: 10 }).lines;
    });
    await inside("top-to", (store) => {
      restorePart(store, lines, NOW);
      saveEndpoint(store, { url: "https://example.com/hook", events: ["level.up"], off: false });
      expect(addPoints(store, "p", { currency: "xp", amount: 20, to_zero: false, reason: "test" }, "c", LOTS, NOW)).toMatchObject({ balance: 20, level: 2 });
      expect(store.all("SELECT * FROM outbox")).toEqual([]);
    });
  });

  it("comes back from a copy of the app, and the same piece twice changes nothing", async () => {
    /** Everything, by keys and ids: our own numbers may differ. */
    const picture = (store: Store) => [
      readSetup(store),
      ...["gone", "stays"].map((player) => {
        const { handle: _, ...copy } = copyOf(store, player) as any;
        return { streaks: copy.streaks, balances: copy.balances, goals: copy.goals, ledger: copy.ledger };
      }),
      store.all("SELECT key, level, count FROM rare JOIN rule ON rule.id = rare.rule ORDER BY key, level"),
      store.all("SELECT key, counts_json, level, done FROM shared JOIN rule ON rule.id = shared.rule ORDER BY key"),
    ];
    const { lines, was } = await inside("copy-from", (store) => {
      seeded(store);
      // Small pieces, so that the event keys and the ledger of one player take more than one.
      const lines: string[] = [];
      let next: string | null = null;
      do {
        const part = exportPart(store, next, { players: 1, keys: 1, bytes: 100, deleted: 10 });
        lines.push(...part.lines);
        next = part.next;
      } while (next !== null);
      return { lines, was: picture(store) };
    });
    expect(lines.filter((line) => line.startsWith('{"ledger_of"')).length).toBeGreaterThan(2);
    await inside("copy-to", (store) => {
      restorePart(store, lines, NOW);
      expect(picture(store)).toEqual(was);
      restorePart(store, lines, NOW);
      expect(picture(store)).toEqual(was);
      checkLedger(store);
      checkRare(store);
    });
  });
});

const coins = { key: "coins", title: "Coins" };
const DURING = { times: 3, starts: "2026-12-23T00:00:00Z", ends: "2026-12-24T00:00:00Z" };

describe("points by a rule, a boost and a highest balance", () => {
  const shop = {
    currencies: [coins, { key: "old", title: "Old", off: true }],
    counters: [{ key: "swords", title: "Swords" }],
    rules: [
      { key: "buy-sword", title: "Buy a sword", on: "buy_sword", when: ["balance.coins", ">=", 100], do: [{ points: "coins", amount: -100 }, { add: "swords", amount: 1 }] },
      { key: "fine", title: "Fine", on: "cheat", do: [{ points: "coins", amount: -1000 }, { points: "old", amount: 5 }] },
      { key: "gift", title: "Gift", on: "gift", do: [{ points: "coins", amount: 60 }] },
    ],
  } satisfies SetupInput;

  it("gives and takes, stops at 0, skips a currency that is off, and buys only with enough", () =>
    inside("rule-points", (store) => {
      saved(store, shop);
      expect(act(store, "p", ["gift"]).points).toEqual([{ currency: "coins", amount: 60, balance: 60, level: null }]);
      expect(act(store, "p", ["buy_sword"]).rules).toEqual([]);
      expect(balance(store, "p", "coins")).toBe(60);
      act(store, "p", ["gift"]);
      const bought = act(store, "p", ["buy_sword"]);
      expect(bought).toMatchObject({ rules: ["buy-sword"], points: [{ currency: "coins", amount: -100, balance: 20, level: null }] });
      expect(progress(store, "p").counters).toMatchObject([{ counter: "swords", value: 1 }]);
      expect(act(store, "p", ["cheat"]).points).toEqual([{ currency: "coins", amount: -20, balance: 0, level: null }]);
      expect(store.all("SELECT why, amount FROM ledger ORDER BY number")).toEqual([
        { why: "rule:gift", amount: 60 },
        { why: "rule:gift", amount: 60 },
        { why: "rule:buy-sword", amount: -100 },
        { why: "rule:fine", amount: -20 },
      ]);
      checkLedger(store);
    }));

  it("says it in words, tries it in the simulator, and refuses a currency that it does not have", () =>
    inside("rule-points-words", (store) => {
      const reads = (save(store, shop) as any).rules.map((one: any) => one.reads);
      expect(reads[0]).toContain("takes 100 points of `coins` (or what's left, if that's less)");
      expect(reads[2]).toContain("gives 60 points of `coins`");
      expect(reads[1]).toContain("`old` (it's off, so nothing changes)");
      const tried = simulate(store, simulateSchema.parse({ days: 2, players: [{ name: "rich", plays: 100, actions: [{ name: "gift" }, { name: "buy_sword" }] }] }), LOTS, NOW) as any;
      // 60 coins buy nothing on day 1. On day 2 the sword is bought.
      expect(tried.players[0].days.map((day: any) => day.balances.coins)).toEqual([60, 20]);
      const nope = [{ key: "a", title: "a", on: "go", do: [{ points: "gems", amount: 1 }] }];
      expect(save(store, { rules: nope })).toEqual({ refused: "unknown_name", rule: "a", name: "balance.gems" });
      for (const amount of [0, 1_000_001, -1_000_001, "amount"]) expect(setupSchema.safeParse({ rules: [{ ...nope[0]!, do: [{ points: "coins", amount }] }] }).success).toBe(false);
      expect(setupSchema.safeParse({ rules: [{ ...nope[0]!, do: [{ points: "coins", add: "swords", amount: 1 }] }] }).success).toBe(false);
    }));

  it("multiplies what actions give while the event is inside the boost, not a penalty, and the daily cap holds", () =>
    inside("boost", (store) => {
      const earn = [{ on: "win", each: 10, day_cap: 45 }, { on: "fail", each: -4 }];
      saved(store, { currencies: [{ ...coins, earn }] });
      act(store, "p", ["win"]);
      // It may change on a currency that players have.
      const reads = (save(store, { currencies: [{ ...coins, earn, boost: DURING }] }) as any).currencies[0].reads;
      expect(reads).toContain("actions give 3 times as much");
      expect(act(store, "p", ["win"]).points).toMatchObject([{ amount: 30 }]);
      expect(act(store, "p", ["fail"]).points).toMatchObject([{ amount: -4, balance: 36 }]);
      // The day had 40 of 45.
      expect(act(store, "p", ["win"]).points).toMatchObject([{ amount: 5 }]);
      // The event's own moment counts: one before the start gets no boost, and a late one from inside does.
      expect(act(store, "q", ["win"], { at: Date.parse(DURING.starts) - 1 }).points).toMatchObject([{ amount: 10 }]);
      expect(act(store, "r", ["win"], { at: NOW, now: NOW + DAY }).points).toMatchObject([{ amount: 30 }]);
      expect(act(store, "s", ["win"], { at: Date.parse(DURING.ends), now: NOW + DAY }).points).toMatchObject([{ amount: 10 }]);
      // Day 1 of the simulator is the next Monday, so this boost covers it.
      const monday = { times: 2, starts: "2026-12-28T00:00:00Z", ends: "2026-12-29T00:00:00Z" };
      const tried = simulate(store, simulateSchema.parse({ days: 2, setup: { currencies: [{ ...coins, earn, boost: monday }] }, players: [{ name: "a", plays: 100, actions: [{ name: "win" }] }] }), LOTS, NOW) as any;
      expect(tried.players[0].days.map((day: any) => day.balances.coins)).toEqual([20, 30]);
      expect(setupSchema.safeParse({ currencies: [{ ...coins, boost: { ...DURING, ends: DURING.starts } }] }).success).toBe(false);
      expect(setupSchema.safeParse({ currencies: [{ ...coins, boost: { ...DURING, times: 11 } }] }).success).toBe(false);
      checkLedger(store);
    }));

  it("stops gains at `most`, and leaves a balance that is higher", () =>
    inside("most", (store) => {
      const earn = [{ on: "win", each: 10 }, { on: "fail", each: -5 }];
      saved(store, { currencies: [{ ...coins, earn }] });
      act(store, "p", [["win", 3]]);
      saved(store, { currencies: [{ ...coins, earn, most: 25 }] });
      expect(act(store, "p", ["win"]).points).toEqual([]);
      expect(balance(store, "p", "coins")).toBe(30);
      expect(act(store, "p", ["fail"]).points).toMatchObject([{ amount: -5, balance: 25 }]);
      act(store, "p", ["fail"]);
      expect(act(store, "p", ["win"]).points).toMatchObject([{ amount: 5, balance: 25 }]);
      expect(addPoints(store, "p", { currency: "coins", amount: 100, to_zero: false, reason: "shop" }, "a", LOTS, NOW)).toMatchObject({ amount: 0, balance: 25 });
      expect(act(store, "new", [["win", 9]]).points).toMatchObject([{ amount: 25, balance: 25 }]);
      checkLedger(store);
    }));

  it("saves a currency and a goal without these settings again as the same", () =>
    inside("rules-from-before", (store) => {
      const sent = { currencies: [{ ...coins, earn: [{ on: "go", each: 1 }] }], goals: [goal("one", "go", 1)] };
      saved(store, sent);
      act(store, "p", ["go"]);
      expect(readSetup(store).currencies[0]).toMatchObject({ boost: null, most: null });
      expect(readSetup(store).goals[0]).toMatchObject({ resets: "never" });
      expect(save(store, sent)).toMatchObject({ saved: true, currencies: [{ result: "same" }], goals: [{ result: "same" }] });
      // The same boost, written with another zone, is the same too.
      saved(store, { currencies: [{ ...sent.currencies[0]!, boost: DURING }] });
      expect(save(store, { currencies: [{ ...sent.currencies[0]!, boost: { ...DURING, starts: "2026-12-23T01:00:00+01:00" } }] })).toMatchObject({ currencies: [{ result: "same" }] });
    }));
});

describe("a goal that starts again", () => {
  const daily = { currencies: [coins], goals: [goal("daily", "go", 2, { resets: "day", gives: [{ currency: "coins", amount: 5 }] })] } satisfies SetupInput;
  const one = (store: Store, player: string, now = NOW) => progress(store, player, now).goals[0];

  it("counts from 0 each day, pays and tells again, and counts a player once in `rare`", () =>
    inside("resets-day", (store) => {
      expect((save(store, daily) as any).goals[0].reads).toContain("It resets every day at 00:00 UTC");
      saveEndpoint(store, { url: "https://example.com/hook", events: ["goal.done"], off: false });
      expect(act(store, "p", [["go", 2]]).goals).toMatchObject([{ goal: "daily", level: 1 }]);
      expect(act(store, "p", ["go"]).goals).toEqual([]);
      expect(one(store, "p")).toMatchObject({ level: 1, done: true, steps: [{ count: 2, of: 2 }], rare: 1 });
      // The next day a read shows 0, with no timer and no write.
      expect(one(store, "p", NOW + DAY)).toMatchObject({ level: 0, done: false, steps: [{ count: 0, of: 2 }] });
      const next = { at: NOW + DAY, now: NOW + DAY };
      expect(act(store, "p", ["go"], next).goals).toEqual([]);
      // A late event of the day before counts for nothing.
      expect(act(store, "p", [["go", 9]], { at: NOW, now: NOW + DAY }).goals).toEqual([]);
      expect(one(store, "p", NOW + DAY).steps).toMatchObject([{ count: 1 }]);
      expect(act(store, "p", ["go"], next).goals).toMatchObject([{ goal: "daily", level: 1 }]);
      expect(balance(store, "p", "coins", NOW + DAY)).toBe(10);
      expect(one(store, "p", NOW + DAY)).toMatchObject({ level: 1, rare: 1 });
      expect(store.all("SELECT * FROM outbox")).toHaveLength(2);
      expect(store.all("SELECT * FROM timer WHERE kind = 'goal'")).toEqual([]);
      checkRare(store);
      checkLedger(store);
      const tried = simulate(store, simulateSchema.parse({ days: 3, players: [{ name: "a", plays: 100, actions: [{ name: "go", times: 2 }] }] }), LOTS, NOW) as any;
      expect(tried.players[0].days.map((day: any) => [day.goals, day.balances.coins])).toEqual([[1, 5], [2, 10], [3, 15]]);
    }));

  it("keeps the highest level for `rare`, by week and by month", () =>
    inside("resets-levels", (store) => {
      saved(store, { goals: [goal("week", "go", 3, { resets: "week", levels: [1, 3] }), goal("month", "go", 5, { resets: "month" })] });
      act(store, "p", [["go", 3]]);
      // Sunday is still this week, and Monday is the next one.
      const at = (days: number) => ({ at: NOW + days * DAY, now: NOW + days * DAY });
      act(store, "p", ["go"], at(4));
      expect(progress(store, "p", NOW + 4 * DAY).goals).toMatchObject([{ level: 2, steps: [{ count: 3 }] }, { level: 0, steps: [{ count: 4 }] }]);
      expect(act(store, "p", ["go"], at(5)).goals).toMatchObject([{ goal: "week", level: 1 }, { goal: "month", level: 1 }]);
      expect(progress(store, "p", NOW + 5 * DAY).goals).toMatchObject([{ level: 1, rare: 1 }, { level: 1 }]);
      // 1 January is a new month, and still the week of 28 December.
      expect(progress(store, "p", NOW + 9 * DAY).goals).toMatchObject([{ level: 1 }, { level: 0, steps: [{ count: 0 }] }]);
      expect(progress(store, "p", NOW + 12 * DAY).goals).toMatchObject([{ level: 0 }, { level: 0 }]);
      expect(store.all("SELECT key, level, count FROM rare JOIN rule ON rule.id = rare.rule ORDER BY key, level")).toEqual([
        { key: "month", level: 1, count: 1 },
        { key: "week", level: 1, count: 1 },
        { key: "week", level: 2, count: 1 },
      ]);
      checkRare(store);
    }));

  it("cannot be waited for, and cannot be for everyone", () =>
    inside("resets-refused", (store) => {
      const goals = [goal("daily", "go", 1, { resets: "day" }), goal("later", "go", 1, { after: ["daily"] })];
      expect(save(store, { goals })).toEqual({ refused: "after_resets", goal: "later" });
      expect(store.all("SELECT * FROM rule")).toEqual([]);
      // It may wait for another one itself.
      saved(store, { goals: [goal("first", "go", 1), goal("daily", "go", 1, { resets: "day", after: ["first"] })] });
      expect(setupSchema.safeParse({ goals: [goal("a", "go", 1, { resets: "day", for: "everyone" })] }).success).toBe(false);
    }));

  it("comes back from a copy with its period and its highest level", async () => {
    const goals = [goal("week", "go", 3, { resets: "week", levels: [1, 3] })];
    const picture = (store: Store) => [store.all("SELECT counts_json, level, period, best FROM progress"), store.all("SELECT level, count FROM rare ORDER BY level")];
    const { lines, was } = await inside("resets-from", (store) => {
      saved(store, { goals });
      act(store, "p", [["go", 3]]);
      act(store, "p", ["go"], { at: NOW + 7 * DAY, now: NOW + 7 * DAY });
      return { lines: exportPart(store, null, { players: 10, keys: 100, bytes: 100_000, deleted: 10 }).lines, was: picture(store) };
    });
    expect(was[0]).toEqual([{ counts_json: "[1]", level: 1, period: "2026-12-28", best: 2 }]);
    await inside("resets-to", (store) => {
      restorePart(store, lines, NOW);
      expect(picture(store)).toEqual(was);
      checkRare(store);
    });
  });

  it("merges counts of the same period, and else keeps the later period", () =>
    inside("resets-merge", (store) => {
      saved(store, { goals: [goal("daily", "go", 5, { resets: "day", levels: [2, 5] })] });
      const merge = (player: string, guest: string, add = false) => mergePlayers(store, player, { guest, add }, `merge ${player}`, LOTS, NOW + DAY) as any;
      const rows = (player: string) => store.all("SELECT counts_json, level, period, best FROM progress WHERE player = ?", numberOf(store, player));
      const next = { at: NOW + DAY, now: NOW + DAY };
      act(store, "old", [["go", 5]]);
      act(store, "new", ["go"], { ...next, guest: true });
      expect(merge("old", "new")).toMatchObject({ duplicate: false });
      expect(rows("old")).toEqual([{ counts_json: "[1]", level: 0, period: "2026-12-24", best: 2 }]);
      act(store, "a", ["go"], next);
      act(store, "b", ["go"], { ...next, guest: true });
      expect(merge("a", "b")).toEqual({ refused: "both_have_totals" });
      expect(merge("a", "b", true)).toMatchObject({ duplicate: false });
      expect(rows("a")).toEqual([{ counts_json: "[2]", level: 1, period: "2026-12-24", best: null }]);
      checkRare(store);
    }));

  it("is taken back from a player: counts, level and `rare` go, what it gave stays, and it pays again", () =>
    inside("goal-back", (store) => {
      saved(store, { currencies: [coins], goals: [goal("two", "go", 2, { levels: [1, 2], gives: [{ currency: "coins", amount: 5 }] }), goal("all", "go", 100, { for: "everyone" }), goal("off", "go", 1, { off: true })] });
      expect(removeGoal(store, "p", "two", NOW)).toEqual({ refused: "no_player" });
      act(store, "p", [["go", 2]]);
      act(store, "q", ["go"]);
      expect(removeGoal(store, "p", "nope", NOW)).toEqual({ refused: "unknown_goal", goal: "nope" });
      expect(removeGoal(store, "p", "all", NOW)).toEqual({ refused: "goal_for_everyone", goal: "all" });
      expect(removeGoal(store, "p", "off", NOW)).toEqual({ removed: false });
      expect(removeGoal(store, "p", "two", NOW)).toEqual({ removed: true });
      expect(removeGoal(store, "p", "two", NOW)).toEqual({ removed: false });
      expect(one(store, "p")).toMatchObject({ goal: "two", level: 0, steps: [{ count: 0 }] });
      expect(balance(store, "p", "coins")).toBe(10);
      expect(store.all("SELECT level, count FROM rare ORDER BY level")).toEqual([{ level: 1, count: 1 }]);
      expect(store.all("SELECT * FROM shared")).toHaveLength(1);
      checkRare(store);
      expect(act(store, "p", [["go", 2]]).goals).toMatchObject([{ goal: "two", level: 1 }, { goal: "two", level: 2 }]);
      expect(balance(store, "p", "coins")).toBe(20);
      checkRare(store);
      checkLedger(store);
    }));
});

describe("a goal given by hand", () => {
  const give = (store: Store, player: string, key: string, level = 1, sent = `gift${keys++}`, now = NOW) => giveGoal(store, player, key, level, sent, LOTS, now) as any;
  const coins = { key: "coins", title: "Coins" };
  const pays = { gives: [{ currency: "coins", amount: 5 }] };
  const told = (store: Store) => store.all<{ kind: string; body: string }>("SELECT kind, body FROM outbox ORDER BY number").map(({ kind, body }) => [kind, JSON.parse(body).data]);

  it("gives each level that is missing with what it pays, tells the webhook, and gives nothing twice", () =>
    inside("gift", (store) => {
      saved(store, { currencies: [coins], streaks: [{ key: "days", title: "Days", on: "play", freezes: { start: 0, max: 2 } }], goals: [goal("many", "go", 10, { levels: [2, 5, 10], freeze: "days", ...pays }), goal("next", "win", 1, { after: ["many"], ...pays })] });
      expect(give(store, "p", "many")).toEqual({ refused: "no_player" });
      act(store, "p", [["go", 3]]);
      const events = () => store.today(NOW).events;
      const before = events();
      store.change(NOW, () => saveEndpoint(store, { url: "https://hooks.game.example/in", events: ["goal.done"], off: false }));
      expect(give(store, "p", "many", 3, "same")).toEqual({ duplicate: false, goal: "many", level: 3, given: true });
      expect(give(store, "p", "many", 3, "same")).toEqual({ duplicate: true });
      expect(give(store, "p", "many", 3)).toEqual({ duplicate: false, goal: "many", level: 3, given: false });
      expect(give(store, "p", "many", 1)).toMatchObject({ level: 3, given: false });
      expect(events() - before).toBe(3);
      expect(balance(store, "p", "coins")).toBe(15); // One level by the event, two by hand.
      expect(progress(store, "p").streaks[0].freezes).toBe(2);
      expect(told(store).filter(([type]) => type === "goal.done").map(([, { goal, level, player }]) => [goal, level, player])).toEqual([["many", 2, "p"], ["many", 3, "p"]]);
      // What waited for it can start, and an event adds nothing to what is done.
      expect(act(store, "p", ["win", ["go", 50]]).goals).toMatchObject([{ goal: "next", level: 1 }]);
      checkRare(store);
      checkLedger(store);
    }));

  it("keeps the count beyond a level, and does not wait for dates or for `after`", () =>
    inside("gift-free", (store) => {
      saved(store, { currencies: [coins], goals: [goal("over", "go", 1, { starts: "2026-01-01T00:00:00Z", ends: "2026-02-01T00:00:00Z", secret: true }), goal("waits", "go", 4, { levels: [2, 4], after: ["over"] })] });
      act(store, "p", ["other"]);
      expect(readPublicProgress(store, "p", 0, NOW).goals.map(({ goal }) => goal)).toEqual(["waits"]);
      expect(give(store, "p", "waits")).toMatchObject({ given: true });
      expect(give(store, "p", "over")).toMatchObject({ given: true });
      expect(readPublicProgress(store, "p", 0, NOW).goals).toMatchObject([{ goal: "over", done: true }, { goal: "waits", level: 1, steps: [{ count: 2, of: 4 }] }]);
      act(store, "p", ["go"]);
      expect(give(store, "p", "waits", 1)).toMatchObject({ level: 1, given: false });
      expect(progress(store, "p").goals[1].steps).toMatchObject([{ count: 3 }]);
      checkRare(store);
    }));

  it("counts for the period of now with `resets`, and refuses one that is off, shared or has fewer levels", () =>
    inside("gift-resets", (store) => {
      saved(store, { currencies: [coins], goals: [goal("daily", "go", 3, { resets: "day", ...pays }), goal("off", "go", 1, { off: true }), goal("all", "go", 9, { for: "everyone" })] });
      act(store, "p", ["go"]);
      expect(give(store, "p", "daily")).toMatchObject({ given: true });
      expect(progress(store, "p", NOW + DAY).goals[0]).toMatchObject({ level: 0, steps: [{ count: 0 }] });
      expect(give(store, "p", "daily", 1, "tomorrow", NOW + DAY)).toMatchObject({ given: true });
      expect(balance(store, "p", "coins")).toBe(10);
      expect(give(store, "p", "off")).toEqual({ refused: "unknown_goal", goal: "off" });
      expect(give(store, "p", "all")).toEqual({ refused: "goal_for_everyone", goal: "all" });
      expect(give(store, "p", "daily", 2)).toEqual({ refused: "unknown_level", goal: "daily" });
      checkRare(store);
      checkLedger(store);
    }));
});

describe("progress from before", () => {
  const load = (store: Store, players: object[], now = NOW) => importProgress(store, importSchema.parse({ players }), LOTS, now) as any;
  const had = (player: string, more: object, occurred_at = "2026-12-01T10:00:00Z") => ({ player, occurred_at, ...more });
  const ALL_OF_IT = {
    points: [{ currency: "xp", balance: 90 }, { currency: "coins", balance: 7 }],
    streaks: [{ streak: "days", run: 12, best: 30, last: "2026-12-22" }],
    goals: [{ goal: "ten", counts: [99] }],
  };

  it("loads once, pays nothing and tells no webhook, and the player goes on from there", () =>
    inside("load", (store) => {
      saved(store, { ...EVERYTHING, counters: [{ key: "lives", title: "Lives", start: 3, least: 0, most: 5 }] });
      saveEndpoint(store, { url: "https://game.example/hook", events: ["goal.done", "level.up", "streak.at_risk"], off: false });
      const line = had("a", { ...ALL_OF_IT, counters: [{ counter: "lives", value: 99 }] });
      expect(load(store, [line])).toEqual({ counted: 1, kept: 0, deleted: 0, results: ["counted"] });
      const loaded = progress(store, "a");
      expect(loaded.streaks[0]).toMatchObject({ run: 12, best: 30, freezes: 1 });
      // A balance gives its level, and a count stops at the target.
      expect(loaded.currencies).toMatchObject([{ balance: 90, level: levelOf(rulesOf(store).currencies[0]!.levels!, 90).level }, { balance: 7 }]);
      expect(loaded.goals[1]).toMatchObject({ level: 1, done: true, rare: 1, steps: [{ count: 10 }] });
      expect(loaded.counters[0]).toMatchObject({ value: 5 });
      expect(store.all("SELECT why, amount FROM ledger ORDER BY rule")).toEqual([{ why: "import", amount: 90 }, { why: "import", amount: 7 }]);
      expect(store.all("SELECT * FROM outbox")).toEqual([]);
      // Today can still end the run, by UTC because nobody said where the player is.
      expect(store.all("SELECT due FROM timer WHERE kind = 'streak'")).toEqual([{ due: Date.parse("2026-12-23T23:00:00Z") }]);
      // The same batch again, and one that says something else: what is there stays.
      const before = [store.all("SELECT * FROM ledger"), progress(store, "a")];
      expect(load(store, [line, had("a", { points: [{ currency: "xp", balance: 1 }] })])).toEqual({ counted: 0, kept: 2, deleted: 0, results: ["kept", "kept"] });
      expect([store.all("SELECT * FROM ledger"), progress(store, "a")]).toEqual(before);
      // The next day counts on from the run that was loaded, and a level up says so now.
      act(store, "a", ["go"], { at: NOW });
      expect(progress(store, "a").streaks[0]).toMatchObject({ run: 13, best: 30 });
      expect(progress(store, "a").currencies[0]).toMatchObject({ balance: 100 });
      // Goal "one" was not loaded, so this event does it and pays its 5 coins.
      expect(copyOf(store, "a")).toMatchObject({ balances: [{ balance: 100 }, { balance: 12 }] });
      checkLedger(store);
      checkRare(store);
    }));

  it("is refused as a whole, with the line, and changes nothing", () =>
    inside("load-refused", (store) => {
      saved(store, { ...EVERYTHING, counters: [{ key: "shared", title: "Shared", for: "everyone" }] });
      const good = had("a", ALL_OF_IT);
      const bad = (more: object, at?: string) => load(store, [good, had("b", more, at)]);
      const said: [object, object, string?][] = [
        [{ points: [{ currency: "nope", balance: 1 }] }, { refused: "unknown_currency" }],
        [{ streaks: [{ streak: "nope", run: 1, last: "2026-12-01" }] }, { refused: "unknown_streak" }],
        [{ streaks: [{ streak: "days", run: 1, last: "2026-12-25" }] }, { refused: "bad_request", issues: [{ field: "players.1.streaks.0.last" }] }],
        [{ goals: [{ goal: "nope", counts: [1] }] }, { refused: "unknown_goal" }],
        [{ goals: [{ goal: "all", counts: [1] }] }, { refused: "goal_for_everyone" }],
        [{ goals: [{ goal: "ten", counts: [1, 2] }] }, { refused: "bad_request", issues: [{ field: "players.1.goals.0.counts" }] }],
        [{ counters: [{ counter: "nope", value: 1 }] }, { refused: "unknown_counter" }],
        [{ counters: [{ counter: "shared", value: 1 }] }, { refused: "counter_for_everyone" }],
        [{ points: [{ currency: "xp", balance: 1 }] }, { refused: "in_the_future" }, "2027-01-01T00:00:00Z"],
      ];
      for (const [more, answer, at] of said) expect(bad(more, at)).toMatchObject({ ...answer, line: 1 });
      expect(store.all("SELECT * FROM player")).toEqual([]);
      expect(importProgress(store, importSchema.parse({ players: [good] }), room(0), NOW)).toMatchObject({ refused: "over_budget" });
    }));

  it("does not bring back a deleted player", () =>
    inside("load-deleted", (store) => {
      saved(store, EVERYTHING);
      erase(store, "gone", NOW, LOTS, NOW);
      expect(load(store, [had("gone", ALL_OF_IT), had("new", ALL_OF_IT)])).toEqual({ counted: 1, kept: 0, deleted: 1, results: ["deleted", "counted"] });
      expect(store.all("SELECT external_id FROM player")).toEqual([{ external_id: "new" }]);
    }));
});

describe("the points history", () => {
  it("shows the latest lines on a player's page by time, also after a merge", () =>
    inside("page-lines", (store) => {
      saved(store, EVERYTHING);
      const currency = readSetup(store).currencies[0]!.key;
      /** Calls, because what an action earns on one day is one line. */
      const add = (player: string, n: number, now: number) => {
        for (let i = 0; i < n; i++) addPoints(store, player, { currency, amount: 1, to_zero: false, reason: "gift" }, `${player}${i}`, LOTS, now);
      };
      act(store, "old", ["nothing"], { at: NOW - 2 * DAY, now: NOW - 2 * DAY, guest: true });
      add("old", 10, NOW - 2 * DAY);
      act(store, "a", ["nothing"], { at: NOW - HOUR, now: NOW - HOUR });
      add("a", 3, NOW - HOUR);
      mergePlayers(store, "a", { guest: "old", add: true }, "m", LOTS, NOW);
      const lines = readPlayer(store, "a", NOW)!.currencies[0]!.lines;
      const [merged, recent, before] = [NOW, NOW - HOUR, NOW - 2 * DAY].map((at) => new Date(at).toISOString());
      expect(lines.map(({ at }) => at)).toEqual([merged, recent, recent, recent, ...Array(6).fill(before)]);
      const numbers = lines.slice(1, 4).map(({ number }) => number);
      expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    }));

  const lines = (store: Store, player: string, asked: object = {}, now = NOW) => pointsLines(store, player, pointsPart.parse(asked), now) as any;

  it("lists the ledger newest first, a page at a time, also after a merge, and nothing past 400 days", () =>
    inside("history", (store) => {
      saved(store, EVERYTHING);
      act(store, "old", ["go"], { at: NOW - 3 * DAY, now: NOW - 3 * DAY, guest: true });
      act(store, "a", ["go"], { at: NOW - 2 * DAY, now: NOW - 2 * DAY });
      act(store, "a", ["go"], { at: NOW });
      // The lines of the one who is merged away get the highest numbers, and keep their times.
      mergePlayers(store, "a", { guest: "old", add: true }, "m", LOTS, NOW);
      const all = lines(store, "a", { currency: "xp" });
      expect(all.lines.map((line: any) => [line.reason, line.amount, line.at])).toEqual([
        ["merge", 0, new Date(NOW).toISOString()],
        ["on:go", 10, new Date(NOW).toISOString()],
        ["on:go", 10, new Date(NOW - 2 * DAY).toISOString()],
        ["on:go", 10, new Date(NOW - 3 * DAY).toISOString()],
      ]);
      expect(all.next).toBeNull();
      const paged: unknown[] = [];
      for (let from: string | undefined; ; ) {
        const page: any = lines(store, "a", { limit: 2, ...(from && { from }) });
        paged.push(...page.lines);
        if (!(from = page.next ?? undefined)) break;
      }
      expect(paged).toEqual(lines(store, "a").lines);
      expect(paged.length).toBeGreaterThan(all.lines.length);
      expect(lines(store, "a", {}, NOW + 401 * DAY).lines).toEqual([]);
      expect(lines(store, "nobody")).toEqual({ refused: "no_player" });
      expect(lines(store, "a", { currency: "nope" })).toEqual({ refused: "unknown_currency" });
      expect(pointsPart.safeParse({ from: "x" }).success).toBe(false);
    }));
});

describe("over the API", () => {
  const actor = (workspace: string): Actor => ({ user: `user of ${workspace}`, workspace, role: "owner" });
  async function newApp(workspace: string) {
    await madeStudio(workspace);
    return liveApp(actor(workspace), { origins: ["https://game.example"] });
  }
  const ask = async (path: string, bearer: string, method = "GET", body?: object, headers: Record<string, string> = {}) => {
    const res = await exports.default.fetch(`https://scoreroost.test${path}`, { method, headers: { Authorization: `Bearer ${bearer}`, ...headers }, body: body && JSON.stringify(body) });
    return { status: res.status, cache: res.headers.get("Cache-Control"), body: (await res.json()) as any };
  };

  it("sets up, counts, spends and reads, and another app gets none of it", async () => {
    const [mine, other] = [await newApp("progress-mine"), await newApp("progress-other")];
    expect((await ask("/v1/setup", mine.secret, "POST", EVERYTHING)).body).toMatchObject({ saved: true });
    const occurred_at = new Date().toISOString();
    const event = await ask("/v1/events", mine.secret, "POST", { player: "u_private", occurred_at, actions: [{ name: "go" }], utc_offset: 60 }, { "Idempotency-Key": "e1" });
    expect(event.body).toMatchObject({ duplicate: false, scores: [], streaks: [{ streak: "days", run: 1 }], goals: [{ goal: "one", level: 1 }] });

    const points = (app: typeof mine, key: string) => ask("/v1/players/u_private/points", app.secret, "POST", { currency: "coins", amount: -5, reason: "shop" }, { "Idempotency-Key": key });
    expect((await points(mine, "p1")).body).toMatchObject({ duplicate: false, balance: 0 });
    expect((await points(mine, "p1")).body).toEqual({ duplicate: true });
    expect((await ask("/v1/players/u_private/progress?utc_offset=60", mine.secret)).body).toMatchObject({ player: "u_private", goals: [{ goal: "one", done: true }, {}, {}] });

    expect(await ask("/v1/players/u_private/progress", other.secret)).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect(await points(other, "p2")).toMatchObject({ status: 404, body: { error: "no_player" } });
    const repair = (app: typeof mine, key: string, body: object = { streak: "days", run: 9 }) => ask("/v1/players/u_private/streaks", app.secret, "POST", body, { "Idempotency-Key": key });
    expect(await repair(mine, "r1")).toMatchObject({ status: 200, cache: "no-store", body: { duplicate: false, streak: "days", run: 10 } });
    expect(await repair(mine, "r1")).toMatchObject({ body: { duplicate: true } });
    expect(await repair(other, "r2")).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect((await ask("/v1/players/u_private/streaks", mine.key, "POST", { streak: "days", run: 9 }, { "Idempotency-Key": "r3" })).status).toBe(401);
    for (const wrong of [{ streak: "days" }, { streak: "days", run: 1, freezes: 1 }, { streak: "days", run: 0 }, { streak: "days", run: 1, name: "Ann" }]) {
      expect((await repair(mine, "r4", wrong)).body.error).toBe("bad_request");
    }
    expect((await ask("/v1/players/u_private/streaks", mine.secret, "POST", { streak: "days", run: 1 })).body.error).toBe("bad_request");
    expect((await ask("/v1/setup", other.secret)).body).toMatchObject({ streaks: [], currencies: [], goals: [], guest_days: 90 });

    // A goal is taken back only by the app that has the player, also when another app has a goal of the same key.
    const takeBack = (app: typeof mine) => ask("/v1/players/u_private/goals/one", app.secret, "DELETE");
    expect((await ask("/v1/setup", other.secret, "POST", { goals: [goal("one", "go", 1)] })).body).toMatchObject({ saved: true });
    expect(await takeBack(other)).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect((await ask("/v1/players/u_private/goals/one", mine.key, "DELETE")).status).toBe(401);
    expect(await takeBack(mine)).toMatchObject({ status: 200, cache: "no-store", body: { removed: true } });
    expect((await ask("/v1/players/u_private/progress", mine.secret)).body.goals[0]).toMatchObject({ goal: "one", level: 0 });

    const { token } = (await ask("/v1/player-tokens", mine.secret, "POST", { player: "u_private" })).body;
    const open = await ask(`/v1/public/${mine.key}/progress`, token);
    expect(open).toMatchObject({ status: 200, cache: "no-store", body: { handle: expect.any(String), streaks: [{ run: 10 }] } });
    expect(JSON.stringify(open.body)).not.toContain("u_private");
    expect(await ask(`/v1/public/${other.key}/progress`, token)).toMatchObject({ status: 401, body: { error: "bad_player_token" } });
    // A player that we have nothing about.
    const { token: fresh } = (await ask("/v1/player-tokens", mine.secret, "POST", { player: "u_new" })).body;
    expect((await ask(`/v1/public/${mine.key}/progress`, fresh)).body).toMatchObject({ handle: null, streaks: [{ run: 0, freezes: 1, state: "open" }] });
    // A public key opens nothing of this.
    expect((await ask(`/v1/setup`, mine.key)).status).toBe(401);

    // The history of the points, and a load of old progress: each app its own.
    const history = (app: typeof mine) => ask("/v1/players/u_private/points?currency=coins", app.secret);
    expect(await history(mine)).toMatchObject({ status: 200, cache: "no-store", body: { player: "u_private", lines: [{ reason: "call:shop", amount: -5 }, { reason: "goal:one", amount: 5 }] } });
    expect(await history(other)).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect((await ask("/v1/players/u_private/points", mine.key)).status).toBe(401);
    const old = { players: [{ player: "u_old", occurred_at, points: [{ currency: "coins", balance: 3 }] }] };
    expect((await ask("/v1/import/progress", mine.secret, "POST", old)).body).toEqual({ counted: 1, kept: 0, deleted: 0, results: ["counted"] });
    expect((await ask("/v1/import/progress", mine.key, "POST", old)).status).toBe(401);
    expect(await ask("/v1/players/u_old/points", other.secret)).toMatchObject({ status: 404, body: { error: "no_player" } });
    // The other app has no currency of this key, so it loads nothing.
    expect(await ask("/v1/import/progress", other.secret, "POST", old)).toMatchObject({ status: 422, body: { error: "unknown_currency", line: 0 } });
  });
});

describe("where points come from and where they go", () => {
  it("sums each day by source, with no reason of a call and no player, and goes with a copy until its end date", () =>
    inside("flow", (store) => {
      saved(store, {
        currencies: [{ key: "coins", title: "Coins", earn: [{ on: "go", each: 10 }] }],
        goals: [goal("one", "go", 1, { gives: [{ currency: "coins", amount: 5 }] })],
      });
      act(store, "a", ["go"]);
      act(store, "b", ["go"]);
      addPoints(store, "a", { currency: "coins", amount: -4, to_zero: false, reason: "order:1001" }, "s1", LOTS, NOW);
      addPoints(store, "b", { currency: "coins", amount: -3, to_zero: false, reason: "ann@game.example" }, "s2", LOTS, NOW);
      // Sent again, and more than the player has: neither counts.
      addPoints(store, "a", { currency: "coins", amount: -4, to_zero: false, reason: "order:1001" }, "s1", LOTS, NOW);
      addPoints(store, "a", { currency: "coins", amount: -999, to_zero: false, reason: "x" }, "s3", LOTS, NOW);
      addPoints(store, "a", { currency: "coins", amount: 2, to_zero: false, reason: "sorry" }, "m1", LOTS, NOW, "app");
      const sums = [
        { currency: "coins", source: "on:go", given: 20, taken: 0 },
        { currency: "coins", source: "goal:one", given: 10, taken: 0 },
        { currency: "coins", source: "app", given: 2, taken: 0 },
        { currency: "coins", source: "call", given: 0, taken: 7 },
      ];
      expect(describeRules(store).flow).toEqual(sums);
      // 30 days, today among them.
      expect(flowOf(store, NOW + 29 * DAY)).toEqual(sums);
      expect(flowOf(store, NOW + 30 * DAY)).toEqual([]);

      // A try keeps nothing.
      simulate(store, simulateSchema.parse({ days: 3, players: [{ name: "often", plays: 100, actions: [{ name: "go" }] }] }), LOTS, NOW);
      expect(flowOf(store, NOW + 20 * DAY)).toEqual(sums);

      const lines: string[] = [];
      for (let part = exportPart(store, null, { bytes: 1, players: 1, keys: 1, deleted: 1 }); ; part = exportPart(store, part.next, { bytes: 1, players: 1, keys: 1, deleted: 1 })) {
        lines.push(...part.lines);
        if (part.next === null) break;
      }
      expect(lines.filter((line) => line.startsWith('{"flow"'))).toHaveLength(4);
      store.change(NOW, () => store.all("DELETE FROM flow"));
      restorePart(store, lines, NOW);
      restorePart(store, lines, NOW);
      expect(flowOf(store, NOW)).toEqual(sums);

      // A player who goes takes nothing with them, and the sums stay until their end date.
      erase(store, "a", NOW, LOTS, NOW);
      expect(flowOf(store, NOW)).toEqual(sums);
      clean(store, NOW + 400 * DAY);
      expect(store.all("SELECT * FROM flow")).toHaveLength(4);
      clean(store, NOW + 401 * DAY);
      expect(store.all("SELECT * FROM flow")).toEqual([]);
    }));
});

describe("the setup that the store keeps", () => {
  const titles = (store: Store) => rulesOf(store).goals.map(({ title }) => title);
  const named = (title: string): SetupInput => ({ goals: [{ ...goal("one", "go", 1), title }] });

  it("is read once, and again after each save", () =>
    inside("kept-setup", (store) => {
      saved(store, named("First"));
      const kept = rulesOf(store);
      const before = store.rowsRead;
      expect(rulesOf(store)).toBe(kept);
      expect(store.rowsRead).toBe(before);
      saved(store, named("Second"));
      expect(titles(store)).toEqual(["Second"]);
    }));

  it("is not that of a draft, a check or a save that failed", () =>
    inside("kept-undone", (store) => {
      saved(store, named("Saved"));
      const draft = () => {
        saveRule(store, "goals", setupSchema.parse(named("Draft")).goals![0]!);
        expect(titles(store)).toEqual(["Draft"]);
      };
      store.undone(draft);
      expect(titles(store)).toEqual(["Saved"]);
      for (const run of [() => store.undone(() => (draft(), fail())), () => store.change(NOW, () => (draft(), fail()))]) {
        expect(run).toThrow("no");
        expect(titles(store)).toEqual(["Saved"]);
      }
      expect(save(store, { ...named("Draft"), check: true })).toMatchObject({ saved: false });
      expect(titles(store)).toEqual(["Saved"]);
    }));
  const fail = () => {
    throw new Error("no");
  };

  it("can be changed by nobody who reads it", () =>
    inside("kept-frozen", (store) => {
      saved(store, EVERYTHING);
      const { goals, streaks } = rulesOf(store);
      expect(() => goals.push(goals[0]!)).toThrow(TypeError);
      expect(() => void (goals[0]!.steps[0]!.count = 9)).toThrow(TypeError);
      expect(() => streaks[0]!.days_off.push(1)).toThrow(TypeError);
    }));

  it("goes with a wipe", async () => {
    const object = appObject(env, { id: "kept-wipe", jurisdiction: "eu" });
    await runInDurableObject(object, async (app) => {
      saved(app.store, named("Old"));
      expect(titles(app.store)).toEqual(["Old"]);
      await app.wipe();
      expect(titles(app.store)).toEqual([]);
    });
  });
});

describe("whether players have something from a rule", () => {
  it("is known from the first lines in a large game, and from all of them for a rule that few have", () =>
    inside("held", (store) => {
      saved(store, { goals: [goal("all", "go", 5), goal("few", "go", 5), goal("none", "go", 5)] });
      const [all, few] = rulesOf(store).goals.map(({ id }) => id);
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000) INSERT INTO progress (player, rule, counts_json, level) SELECT i, ?, '[1]', 0 FROM n", all!);
      store.all("INSERT INTO progress (player, rule, counts_json, level) VALUES (20000, ?, '[1]', 0)", few!);
      expect(describeRules(store).goals.map(({ held }) => held)).toEqual([true, true, false]);
      // A fixed setting of one that everybody has.
      const before = store.rowsRead;
      expect(save(store, { goals: [goal("all", "go", 6)] })).toMatchObject({ refused: "setup_in_use", goal: "all" });
      expect(store.rowsRead - before).toBeLessThan(10_100);
      expect(save(store, { goals: [goal("few", "go", 6)] })).toMatchObject({ refused: "setup_in_use", goal: "few" });
      saved(store, { goals: [goal("none", "go", 6)] });
    }));
});

const allLines = (store: Store) => {
  const lines: string[] = [];
  for (let from: string | null = null; ; ) {
    const part = exportPart(store, from);
    lines.push(...part.lines);
    if (part.next === null) return lines;
    from = part.next;
  }
};

describe("a streak and an achievement that a game may send to", () => {
  const coins = { key: "coins", title: "Coins" };
  const faked = goal("faked", "go", 2, { unchecked: true });
  const run = { key: "run", title: "Run", on: "go", unchecked: true };
  const plain = { key: "plain", title: "Plain", on: "other", freezes: { max: 2 } };
  const rule = (name: string, more: object = {}) => ({ key: "r", title: "R", on: "win", when: [name, ">", 0] as any, do: [{ tell: "a" }], ...more });
  const segment = (name: string) => ({ key: "s", title: "S", when: [name, ">", 0] as any });

  it("can never lead to anything of value, whichever half is saved first", () =>
    inside("faked-pays", (store) => {
      const pairs: [string, SetupInput, SetupInput, object][] = [
        ["points", { goals: [faked] }, { goals: [{ ...faked, gives: [{ currency: "coins", amount: 1 }] }] }, { goal: "faked", name: "balance.coins" }],
        ["a freeze of a checked streak", { goals: [faked] }, { goals: [{ ...faked, freeze: "plain" }] }, { goal: "faked", name: "streak.plain" }],
        ["a checked goal that waits", { goals: [faked] }, { goals: [goal("next", "win", 1, { after: ["faked"] })] }, { goal: "next", name: "goal.faked" }],
        ["a rule on a goal", { goals: [faked] }, { rules: [rule("goal.faked")] }, { rule: "r", name: "goal.faked" }],
        ["a rule on a streak", { streaks: [run] }, { rules: [rule("streak.run")] }, { rule: "r", name: "streak.run" }],
        ["a rule on trial", { streaks: [run] }, { rules: [rule("streak.run", { trial: true })] }, { rule: "r", name: "streak.run" }],
        ["a segment", { streaks: [run] }, { segments: [segment("streak.run")] }, { segment: "s", name: "streak.run" }],
      ];
      const base: SetupInput = { currencies: [coins], streaks: [plain] };
      const without = (sent: SetupInput): SetupInput => ({ ...sent, ...(sent.goals && { goals: sent.goals.map((one) => ({ ...one, unchecked: false })) }), ...(sent.streaks && { streaks: sent.streaks.map((one) => ({ ...one, unchecked: false })) }) });
      const both = (a: SetupInput, b: SetupInput): SetupInput => ({ ...base, ...a, ...b, streaks: [plain, ...(a.streaks ?? [])], goals: [...(a.goals ?? []).filter(({ key }) => !b.goals?.some((one) => one.key === key)), ...(b.goals ?? [])] });
      for (const [what, marked, pays, names] of pairs) {
        // `undone` puts everything back, so that each pair starts from nothing.
        store.undone(() => {
          expect(save(store, both(marked, pays)), what).toMatchObject({ refused: "unchecked_pays", ...names });
          saved(store, both(marked, {}));
          expect(save(store, pays), `${what}, the gift second`).toMatchObject({ refused: "unchecked_pays", ...names });
        });
        store.undone(() => {
          saved(store, both(without(marked), without(pays)));
          const turnsOn = marked.goals && pays.goals?.[0]!.key === "faked" ? pays : marked;
          expect(save(store, turnsOn), `${what}, the mark second`).toMatchObject({ refused: "unchecked_pays", ...names });
          expect(save(store, { ...turnsOn, check: true })).toMatchObject({ refused: "unchecked_pays" });
        });
      }
      // What is off gives nothing, and another unchecked one may wait for it or get its freeze.
      saved(store, { ...base, goals: [{ ...faked, freeze: "run" }, goal("next", "win", 1, { unchecked: true, after: ["faked"] })], streaks: [plain, { ...run, freezes: { max: 1 } }], rules: [rule("goal.faked", { off: true })] });
      expect(save(store, { rules: [rule("goal.faked")] })).toMatchObject({ refused: "unchecked_pays" });
    }));

  it("keeps its mark after the switch went off, until nobody has anything from it, also through a copy", async () => {
    const off = { ...faked, unchecked: false };
    const lines = await inside("faked-mark", (store) => {
      saved(store, { goals: [faked], currencies: [coins] });
      act(store, "p", ["go", "go"]);
      saved(store, { goals: [off] });
      expect(progress(store, "p").goals[0]).toMatchObject({ level: 1, unchecked: true });
      expect((readSetup(store) as any).goals[0]).not.toHaveProperty("was_unchecked");
      expect(save(store, { rules: [rule("goal.faked")] })).toMatchObject({ refused: "unchecked_pays" });
      expect(save(store, { goals: [goal("next", "win", 1, { after: ["faked"] })] })).toMatchObject({ refused: "unchecked_pays" });
      // The same save again keeps the mark.
      saved(store, { goals: [off] });
      expect(save(store, { rules: [rule("goal.faked")] })).toMatchObject({ refused: "unchecked_pays" });
      return allLines(store);
    });
    await inside("faked-mark-back", (store) => {
      restorePart(store, lines, NOW);
      expect(progress(store, "p").goals[0]).toMatchObject({ level: 1, unchecked: true });
      expect(save(store, { rules: [rule("goal.faked")] })).toMatchObject({ refused: "unchecked_pays" });
      erase(store, "p", NOW, LOTS, NOW);
      saved(store, { goals: [off], rules: [rule("goal.faked")] });
      expect(describeRules(store).goals[0]).not.toHaveProperty("was_unchecked");
    });
  });

  it("loses its mark with the last player who had something, for a save of something else, the daily clean-up and a freeze", () =>
    inside("faked-mark-ends", (store) => {
      const off = { ...faked, unchecked: false };
      const begin = () => {
        saved(store, { goals: [faked], currencies: [coins] });
        act(store, "p", ["go", "go"]);
        saved(store, { goals: [off] });
      };
      store.undone(() => {
        begin();
        // Only looking changes nothing, and a player who has it keeps the mark.
        clean(store, NOW);
        expect(rulesOf(store).goals[0]).toMatchObject({ was_unchecked: true });
        erase(store, "p", NOW, LOTS, NOW);
        expect(save(store, { rules: [rule("goal.faked")], check: true })).toMatchObject({ saved: false });
        expect(rulesOf(store).goals[0]).toMatchObject({ was_unchecked: true });
        saved(store, { rules: [rule("goal.faked")] });
        expect(rulesOf(store).goals[0]).not.toHaveProperty("was_unchecked");
        act(store, "q", ["go", "go"]);
        expect(progress(store, "q").goals[0]).not.toHaveProperty("unchecked");
      });
      store.cleaning = undefined;
      store.undone(() => {
        begin();
        erase(store, "p", NOW, LOTS, NOW);
        while (clean(store, NOW));
        expect(rulesOf(store).goals[0]).not.toHaveProperty("was_unchecked");
      });
      store.cleaning = undefined;
      // A streak keeps it while a faked achievement still gives it a freeze, or each later save would be refused.
      store.undone(() => {
        const mine = { ...run, freezes: { max: 1 } };
        saved(store, { streaks: [mine], goals: [{ ...faked, freeze: "run" }] });
        act(store, "p", ["go"]);
        saved(store, { streaks: [{ ...mine, unchecked: false }] });
        erase(store, "p", NOW, LOTS, NOW);
        while (clean(store, NOW));
        expect(rulesOf(store).streaks[0]).toMatchObject({ was_unchecked: true });
        saved(store, { currencies: [coins] });
      });
      store.cleaning = undefined;
    }));

  it("cannot close an achievement with points by a mark that it got while it was off", () =>
    inside("faked-off", (store) => {
      const paid = goal("paid", "go", 1, { gives: [{ currency: "coins", amount: 7 }] });
      saved(store, { currencies: [coins], goals: [paid] });
      act(store, "p", ["go"]);
      expect(save(store, { goals: [{ ...paid, off: true, unchecked: true }] })).toMatchObject({ refused: "unchecked_pays", goal: "paid", name: "balance.coins" });
      saved(store, { goals: [{ ...paid, off: true }] });
      saved(store, { goals: [paid] });
    }));

  it("stays as it is when a save leaves the marks out, also with `complete`", () =>
    inside("faked-left-out", (store) => {
      const quest = goal("quest", "go", 2, { resets: "day" });
      const streak = { key: "run", title: "Run", on: "go" };
      const marks = () => [readSetup(store).streaks[0]!.unchecked, readSetup(store).goals[0]!.unchecked, readSetup(store).goals[0]!.daily_draw];
      saved(store, { streaks: [streak], goals: [quest] });
      expect(marks()).toEqual([false, false, false]);
      saved(store, { streaks: [{ ...streak, unchecked: true }], goals: [{ ...quest, unchecked: true, daily_draw: true }] });
      for (const complete of [false, true]) {
        saved(store, { complete, streaks: [{ ...streak, title: "New" }], goals: [quest] });
        expect(marks()).toEqual([true, true, true]);
      }
      // A quest that no longer fits leaves the draw, and one for everybody is not for the game.
      store.undone(() => {
        saved(store, { goals: [{ ...quest, secret: true }] });
        expect(marks()).toEqual([true, true, false]);
        saved(store, { goals: [{ ...quest, resets: "never", for: "everyone" }] });
        expect(marks()).toEqual([true, false, false]);
      });
      saved(store, { streaks: [{ ...streak, unchecked: false }], goals: [{ ...quest, unchecked: false, daily_draw: false }] });
      expect(marks()).toEqual([false, false, false]);
    }));

  it("stays unchecked when the player becomes another one", () =>
    inside("faked-merge", (store) => {
      saved(store, { goals: [faked, goal("sure", "go", 2, { gives: [{ currency: "coins", amount: 3 }] })], currencies: [coins] });
      act(store, "guest", ["go", "go"]);
      act(store, "real", ["go"]);
      expect(mergePlayers(store, "real", { guest: "guest", add: true, keep: true, any: true } as any, "m", LOTS, NOW)).not.toHaveProperty("refused");
      expect(progress(store, "real").goals.map(({ goal, unchecked }: any) => [goal, unchecked])).toEqual([["faked", true], ["sure", undefined]]);
    }));

  it("says so in the webhook", () =>
    inside("faked-hook", (store) => {
      saveEndpoint(store, { url: "https://game.example/hook", events: ["goal.done"], off: false });
      saved(store, { goals: [faked, goal("sure", "go", 1)] });
      act(store, "p", ["go", "go"]);
      const said = store.all<{ body: string }>("SELECT * FROM outbox").map((row) => JSON.stringify(row));
      expect(said.filter((one) => one.includes("faked") && one.includes("unchecked"))).toHaveLength(1);
      expect(said.filter((one) => one.includes("sure") && one.includes("unchecked"))).toHaveLength(0);
    }));
});

describe("the forms", () => {
  it("say beside the right field why players may not fake something", () =>
    inside("faked-form", (store) => {
      const streak = (key: string, more: object = {}) => ({ key, title: key.toUpperCase(), on: "go", ...more });
      saved(store, { currencies: [{ key: "coins", title: "Coins" }], streaks: [streak("sure"), streak("loose", { unchecked: true })], goals: [goal("open", "go", 1, { title: "Open", unchecked: true }), goal("first", "go", 1, { title: "First" }), goal("then", "go", 1, { title: "Then", after: ["first"] }), goal("cold", "go", 1, { title: "Cold", unchecked: true, freeze: "loose" })], segments: [{ key: "keen", title: "Keen", when: ["streak.sure", ">", 3] }] } as SetupInput);
      const said = (list: "streaks" | "goals", item: any, held = false) => {
        const refused = saveSetup(store, setupSchema.parse({ [list]: [item], check: true }), NOW) as any;
        expect(refused.refused).toBe("unchecked_pays");
        return fakedAt({ ...refused, code: refused.refused }, { list, key: item.key, held }, describeRules(store) as any);
      };
      const mine = (more: object) => goal("mine", "go", 1, more);
      expect(said("goals", mine({ unchecked: true, gives: [{ currency: "coins", amount: 1 }] }))).toMatchObject({ at: "gives" });
      expect(said("goals", mine({ unchecked: true, gives: [{ currency: "coins", amount: 1 }] }), true)).toMatchObject({ at: "sends" });
      expect(said("goals", mine({ unchecked: true, freeze: "sure" }))).toMatchObject({ at: "freeze", text: expect.stringContaining("“SURE”") });
      expect(said("goals", mine({ after: ["open"] }))).toMatchObject({ at: "after", text: expect.stringContaining("“Open”") });
      expect(said("goals", goal("first", "go", 1, { unchecked: true }))).toMatchObject({ at: "sends", text: expect.stringContaining("“Then” waits") });
      expect(said("streaks", streak("sure", { unchecked: true }))).toMatchObject({ at: "sends", text: expect.stringContaining("segment “Keen”") });
      expect(said("streaks", streak("loose", { unchecked: false }))).toMatchObject({ at: "sends", text: expect.stringContaining("“Cold”") });
      expect(fakedAt({ code: "setup_in_use" }, { list: "goals", key: "mine" }, describeRules(store) as any)).toBeUndefined();
    }));
});

describe("quests that change each day", () => {
  const quest = (n: number, more: object = {}) => goal(`q${n}`, "go", 2, { resets: "day", daily_draw: true, ...more });
  const quests = Array.from({ length: 8 }, (_, i) => quest(i));
  const drawn = (store: Store, player = "p", now = NOW): string[] => progress(store, player, now).goals.filter((one: any) => one.drawn).map(({ goal }: any) => goal);
  const days = Array.from({ length: 30 }, (_, i) => NOW + i * DAY);

  it("are the same few for every player, others on another day, and one more or less changes one place", () =>
    inside("draw-stable", (store) => {
      saved(store, { goals: quests });
      act(store, "p", ["none"]);
      act(store, "q", ["none"]);
      const before = days.map((day) => drawn(store, "p", day));
      expect(before.every((day) => day.length === 3)).toBe(true);
      expect(before).toEqual(days.map((day) => drawn(store, "q", day)));
      expect(new Set(before.map(String)).size).toBeGreaterThan(15);
      expect(drawn(store, "p", Date.parse("2026-12-23T00:00:00Z"))).toEqual(drawn(store, "p", Date.parse("2026-12-23T23:59:59Z")));
      const atMostOne = (after: string[][]) => {
        for (const [i, day] of after.entries()) expect(day.filter((one) => !before[i]!.includes(one)).length).toBeLessThanOrEqual(1);
      };
      saved(store, { goals: [quest(8)] });
      atMostOne(days.map((day) => drawn(store, "p", day)));
      saved(store, { goals: [quest(8, { off: true })] });
      expect(days.map((day) => drawn(store, "p", day))).toEqual(before);
      saved(store, { goals: [quest(0, { off: true })] });
      atMostOne(days.map((day) => drawn(store, "p", day)));
      expect(progress(store, "p").goals[1].next_draw_at).toBe("2026-12-24T00:00:00.000Z");
    }));

  it("are marked in what our page reads, by the clock of the app", () =>
    inside("draw-page", (store) => {
      saved(store, { goals: [...quests, goal("plain", "go", 1)] });
      act(store, "p", ["none"]);
      const { goals, daily_draw_size } = describeRules(store);
      expect(daily_draw_size).toBe(3);
      expect(goals.filter((one) => one.drawn).map(({ key }) => key)).toEqual(progress(store, "p", store.now()).goals.filter((one: any) => one.drawn).map((one: any) => one.goal));
      expect(goals.filter((one) => one.drawn === false)).toHaveLength(5);
      expect(goals.find(({ key }) => key === "q0")!.next_draw_at).toBe(new Date((Math.floor(store.now() / DAY) + 1) * DAY).toISOString());
      expect(goals.find(({ key }) => key === "plain")).not.toHaveProperty("drawn");
    }));

  it("take a size from 1 to 10, all of a short list, and only quests of one player that start again each day", () =>
    inside("draw-size", (store) => {
      saved(store, { goals: quests, daily_draw_size: 1 });
      act(store, "p", ["none"]);
      expect(drawn(store)).toHaveLength(1);
      saved(store, { daily_draw_size: 10 });
      expect(drawn(store)).toHaveLength(8);
      saved(store, { goals: [quest(0, { title: "New" })], complete: true } as SetupInput); // Left out, the size stays.
      expect((readSetup(store) as any).daily_draw_size).toBe(10);
      expect(drawn(store)).toEqual(["q0"]);
      for (const size of [0, 11, 1.5]) expect(setupSchema.safeParse({ daily_draw_size: size }).success).toBe(false);
      for (const more of [{ resets: "week" }, { resets: "never" }, { for: "everyone", resets: "never" }, { secret: true }]) expect(setupSchema.safeParse({ goals: [quest(1, more)] }).success, JSON.stringify(more)).toBe(false);
    }));

  it("count only on their day, and the day of a late event decides", () =>
    inside("draw-count", (store) => {
      saved(store, { goals: quests });
      act(store, "p", ["none"]);
      const [yesterday, today] = [drawn(store, "p", NOW - DAY), drawn(store)];
      expect(act(store, "late", ["go", "go"], { at: NOW - DAY }).goals.map(({ goal }: any) => goal).sort()).toEqual([...yesterday].sort());
      expect(act(store, "p", ["go", "go"]).goals.map(({ goal }: any) => goal).sort()).toEqual([...today].sort());
      const counts = progress(store, "p").goals.map(({ goal, steps }: any) => [goal, steps[0].count]);
      expect(counts).toEqual(quests.map(({ key }) => [key, today.includes(key!) ? 2 : 0]));
      // Its place goes to another one, and what was reached stays.
      saved(store, { goals: [quest(99)], daily_draw_size: 1 });
      expect(progress(store, "p").goals.filter(({ done }: any) => done).map(({ goal }: any) => goal)).toEqual(counts.filter(([, n]: any) => n).map(([key]: any) => key));
    }));

  it("agree in the simulator and in a replay, and come back with a copy", async () => {
    const [lines, today] = await inside("draw-tools", (store) => {
      saved(store, { goals: quests, daily_draw_size: 2 });
      const tried = simulate(store, simulateSchema.parse({ days: 1, players: [{ name: "a", plays: 100, actions: [{ name: "go", times: 2 }] }] }), LOTS, NOW) as any;
      expect(tried.players[0].days).toMatchObject([{ goals: 2 }]); // Of 8 that count the same action.
      act(store, "p", ["go", "go"]);
      const { now, then } = (replay(store, setupSchema.parse({ daily_draw_size: 1 }), LOTS, NOW) as any).replay;
      expect([now.goals.length, then.goals.length]).toEqual([2, 1]);
      return [allLines(store), drawn(store)] as const;
    });
    expect(today).toHaveLength(2);
    await inside("draw-tools-back", (store) => {
      restorePart(store, lines, NOW);
      expect(drawn(store)).toEqual(today);
      expect((readSetup(store) as any).daily_draw_size).toBe(2);
    });
  });

  it("cost an event nothing for an action that none of them counts, and one row read for one that they count", async () => {
    // The same events in three apps, because an event reads a little more as the day goes on.
    const costs = (name: string, goals: object[], action = "go") =>
      inside(name, (store) => {
        saved(store, { goals: goals as SetupInput["goals"] });
        return Array.from({ length: 4 }, () => {
          const [read, written] = [store.rowsRead, store.today(NOW).rows_written];
          act(store, "p", [action]);
          return [store.rowsRead - read, store.today(NOW).rows_written - written];
        });
      });
    const [a, b] = [goal("a", "go", 50, { resets: "day" }), goal("b", "never", 50, { resets: "day" })];
    const without = await costs("draw-cost-off", [a, b]);
    expect(await costs("draw-cost-other", [a, { ...b, daily_draw: true }])).toEqual(without);
    expect(await costs("draw-cost-on", [{ ...a, daily_draw: true }, b])).toEqual(without.map(([read, written]) => [read! + 1, written]));
    expect(await costs("draw-cost-marked", [{ ...a, unchecked: true }, b])).toEqual(without);
  });
});
