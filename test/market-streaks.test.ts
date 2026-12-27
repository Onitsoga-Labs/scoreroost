import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FROM, LATE, LONG, STEP, ZONES, countsFor, turnsAt } from "../site/market/clocks";
import { FREEZES, PLAYED, WEEKEND, dayOf, runOf, tell } from "../site/market/run";
import { RULE, WARNING } from "../site/market/streaks";
import { appObject } from "../worker/app-object";
import { saveEndpoint } from "../worker/app-object/outbox";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { playerUnit, standingOf } from "../worker/app-object/streak";
import { runDue } from "../worker/app-object/timer";
import { setup, streak } from "../worker/schemas";
import { room } from "./room";

/* /streaks counts in the browser. Here the engine gets the same days, the same moments and the same setting. */

const date = (i: number) => dayOf(i).toISOString().slice(0, 10);
const DAY = 86_400_000;

describe("the two weeks", () => {
  it.each([["without days off", []], ["with the weekend off", WEEKEND]])("count as the engine does, for every pattern, %s", (_, off) => {
    const rule = { ...streak.parse({ ...RULE, days_off: off }), id: 1 };
    expect(rule.freezes).toEqual(FREEZES);
    const now = dayOf(PLAYED.length - 1).getTime() + DAY / 2;
    for (let pattern = 0; pattern < 2 ** PLAYED.length; pattern++) {
      const played = PLAYED.map((_, i) => !!(pattern & (1 << i)));
      const { last, run, best, freezes, state } = runOf(played, off);
      const mine = { run, best, freezes, last: last < 0 ? null : date(last), state };
      const engine = standingOf(rule, { base: null, days: played.flatMap((yes, i) => (yes ? [date(i)] : [])) }, now, 0);
      // `expect` for each of 16,384 patterns is slow.
      if (JSON.stringify(mine) !== JSON.stringify(engine)) expect({ played, ...mine }).toEqual({ played, ...engine });
    }
  });

  it("go as the hint says: without Tuesday 15 the run breaks, and with the weekends off it holds", () => {
    expect(date(6)).toBe("2026-12-15");
    const without = PLAYED.map((yes, i) => yes && i !== 6);
    expect(runOf(PLAYED)).toMatchObject({ run: 12, freezes: 0 });
    expect(runOf(without).days[6]!.is).toBe("ended");
    expect(runOf(without).run).toBe(3);
    expect(runOf(without, WEEKEND).run).toBe(11);
    expect(tell(runOf(PLAYED))).toBe("12-day streak. Two missed days each used a freeze. No freezes left.");
  });
});

it("puts a round on the day that the engine gives it, at both places and with a late start", () => {
  for (const { offset } of ZONES)
    for (const starts of [0, LATE]) {
      const rule = { ...streak.parse({ ...RULE, day_starts: starts }), id: 1 };
      for (let minute = 0; minute <= LONG; minute += STEP) {
        const at = FROM + minute * 60_000;
        const day = countsFor(at, offset, starts);
        expect([minute, day]).toEqual([minute, new Date(playerUnit(rule, at, offset) * DAY).toISOString().slice(0, 10)]);
        expect(day === "2026-12-23").toBe((100 * minute) / LONG >= turnsAt(offset, starts));
      }
    }
});

it("has a reminder that can also go out as a push with the usual quiet hours", () =>
  runInDurableObject(appObject(env, { id: "market-streaks-push", jurisdiction: "eu" }), ({ store }) => {
    const save = (warn_before: number) =>
      saveSetup(store, setup.parse({ streaks: [{ ...RULE, warn_before }], messages: { push: {}, templates: [{ key: "ends", on: "streak.ends", of: RULE.key, to: ["inbox", "push"], title: "Your streak ends tonight", text: "Solve today's puzzle to keep it." }] } }), Date.parse("2026-12-20T12:00:00Z"));
    expect(save(120)).toMatchObject({ refused: "bad_request" });
    expect(save(RULE.warn_before)).toMatchObject({ saved: true });
  }));

it("shows the warning that the engine sends, and only to those who have not played", () =>
  runInDurableObject(appObject(env, { id: "market-streaks", jurisdiction: "eu" }), ({ store }) => {
    const send = (player: string, at: string) => {
      const now = Date.parse(at);
      expect(countEvent(store, { player, key: `${player} ${at}`, at: now, utc_offset: 0, actions: [{ name: RULE.on, amount: 1 }] }, room(1e9), now)).toMatchObject({ duplicate: false });
    };
    expect(saveSetup(store, setup.parse({ streaks: [RULE] }), Date.parse("2026-12-20T12:00:00Z"))).toMatchObject({ saved: true });
    expect(saveEndpoint(store, { url: "https://game.example/hook", events: ["streak.at_risk"], off: false })).toHaveProperty("id");
    for (const player of ["u_1001", "u_1007", "u_1008"]) send(player, "2026-12-21T20:00:00Z");
    send("u_1008", "2026-12-22T09:00:00Z");
    runDue(store, Date.parse(WARNING.created_at));
    expect(store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body))).toEqual([WARNING]);
  }));
