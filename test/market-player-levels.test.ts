import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER, BOARD, LIST, PUBLISH, REPORTS, SCORE, SETUP, TIMES } from "../site/market/player-levels";
import { BEGIN, CODE, type Level, approve, contentOf, isChanged, looksOf, press, publish, saysOf } from "../site/market/shared";
import { type AppObject, appObject } from "../worker/app-object";
import type { Who } from "../worker/app-object/creations";
import { DAY } from "../worker/app-object/day";
import { CREATIONS } from "../worker/numbers";
import * as s from "../worker/schemas";
import { room } from "./room";

/* /player-levels lets a visitor change, publish and approve a level, and shows a table of reports. Its rules are a copy, and here the engine gets the same presses, rows and samples. */

const LOTS = room(1e9);
const NOW = Date.parse("2042-03-05T12:00:00Z"); // Far ahead, so that no alarm goes off by itself.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const plain = (sample: string) => JSON.parse(sample.replaceAll("**", ""));
const [setup, board, body, score] = [SETUP, BOARD, PUBLISH, SCORE].map(plain);
const id = (id: string): Who => ({ id });
let key = 0;
type Case = { object: AppObject; opens: (who?: Who) => any; decide: (sent: object) => Promise<any>; edit: (version: number, sent: object) => Promise<any>; code: string; made: any };
/** An app with the setup of the page, and the level of the page in it, which the maker published. */
const inside = (name: string, run: (at: Case) => unknown, creations: object = {}) =>
  runInDurableObject(appObject(env, { id: `market levels ${name}`, jurisdiction: "eu" }), async (object) => {
    expect(await object.saveSetup(s.setup.parse({ boards: [...board.boards, { key: "plain", title: "Plain", mode: "best" }], creations: { ...setup.creations, ...creations }, feedback: true }) as never, LOTS)).toMatchObject({ saved: true });
    const made: any = await object.publishCreation(id("maker"), s.newCreation.parse(body), `k${key++}`, LOTS);
    const { code } = made;
    await run({
      object, code, made,
      opens: (who) => object.openCreation(code, who),
      decide: async (sent) => {
        const { version, changed_at } = object.creation(code) as any;
        return object.decideCreation(code, s.creationDecision.parse({ version, changed_at, ...sent }), LOTS);
      },
      edit: async (version, sent) => object.changeCreation(id("maker"), code, s.creationChange.parse({ version, ...sent }), LOTS),
    });
  });
const send = (object: AppObject, player: string, scores: object[]) => object.record({ player, key: `e${key++}`, at: Date.now(), scores } as never, LOTS) as Promise<any>;
const known = (object: AppObject, player: string) => send(object, player, [{ board: "plain", score: 1 }]);
const isOpen = (said: object) => !("refused" in said);

it("does with each press what the engine does, and says who can open the level", () =>
  inside("presses", async ({ object, opens, decide, edit }) => {
    await decide({ decision: "keep" });
    for (const player of ["a", "b", "c"]) {
      await known(object, player);
      expect(await object.playCreation(id(player), (object.creations(s.creationsPart.parse({})) as any).creations[0].code, LOTS)).toMatchObject({ counted: true });
    }
    let level: Level = BEGIN;
    const same = () => {
      const [said, others, mine] = [saysOf(level), opens(), opens(id("maker"))];
      expect(isOpen(others)).toBe(level.state === "shown");
      expect(mine).toMatchObject({ version: level.version, content: contentOf(level.sent), plays: 3 });
      if (!isChanged(level)) expect(said.big).toBe(isOpen(others) ? "Players can open it" : "Waiting for your yes");
    };
    same();
    for (const piece of [2, 2, 6, 0, 7, 5]) {
      level = press(level, piece);
      expect(saysOf(level)).toMatchObject({ big: "Changed, but not sent yet", does: "publish" });
      same(); // Nothing was sent, so players still get the old one.
      const { version } = level;
      level = publish(level);
      expect(await edit(version, { content: contentOf(level.wire) })).toMatchObject({ version: level.version, state: level.state });
      expect(saysOf(level).does).toBe("approve");
      same();
      if (piece === 6) continue; // Changed again while it waits.
      level = approve(level);
      await decide({ decision: "keep" });
      expect(saysOf(level).does).toBeNull();
      same();
    }
    expect(level.version).toBe(7);
    // Somebody who played an older version does not count again.
    expect(await object.playCreation(id("a"), (object.creations(s.creationsPart.parse({})) as any).creations[0].code, LOTS)).toEqual({ plays: 3, counted: false });
    // What is the same as before is no change, in the engine too.
    expect(publish(level)).toBe(level);
    expect(await edit(level.version, { content: contentOf(level.wire) })).toMatchObject({ version: level.version, state: "shown" });
  }));

it("moves a piece through all heights, with no gap at the ends, and back to what was sent", () => {
  const way = (piece: number) => [1, 2, 3, 4].map((times) => Array.from({ length: times }).reduce<Level>((level) => press(level, piece), BEGIN).wire[piece]);
  expect([way(0), way(7), way(3)]).toEqual([[3, 1, 2, 3], [3, 1, 2, 3], [2, 3, 0, 1]]);
  const waits = publish(press(BEGIN, 3));
  const round = [1, 2, 3, 4].reduce((level) => press(level, 3), waits);
  expect([saysOf(round), new TextEncoder().encode(contentOf(round.wire)).length]).toEqual([saysOf(waits), 26]);
  expect(BEGIN.wire.map((_, i) => looksOf(BEGIN.wire, i))).toEqual(["place h2", "place h2 right", "place h0", "place h1 left", "place h1", "place h3 left right", "place h0", "place h2 left"]);
});

it("plays the table of reports row by row", () =>
  inside("reports", async ({ object, code, opens, decide, edit }) => {
    await decide({ decision: "keep" });
    // Reports never hold a version that a person kept, so the table begins with one that nobody looked at.
    expect(await object.saveSetup(s.setup.parse({ creations: { ...setup.creations, show: "at_once", from: "everyone" } }) as never, LOTS)).toMatchObject({ saved: true });
    expect(await edit(1, { content: "a second one" })).toMatchObject({ state: "shown" });
    const report = async (who: Who) => expect(await object.reportCreation(who, code, "broken", LOTS)).toMatchObject({ reported: true });
    const players = async (...names: string[]) => {
      for (const name of names) {
        await known(object, name);
        await report(id(name));
      }
    };
    const guests = async (many: number) => {
      for (let i = 0; i < many; i++) await report({ holder: ((await object.startGuest(LOTS)) as { player: string }).player } as never);
    };
    const full = () => object.creation(code) as any;
    const does: (() => Promise<unknown>)[] = [
      async () => (await players("r1", "r2"), expect(full().reasons).toEqual({ broken: 2 })),
      async () => (await guests(10), expect([full().reports, full().reasons]).toEqual([2, { broken: 12 }])),
      () => players("r3"),
      () => edit(2, { content: "a third one" }),
      async () => (await decide({ decision: "keep" }), await players("r4", "r5", "r6")),
      () => decide({ decision: "take_down", reason: "broken", note: "The end is missing." }),
    ];
    expect(does).toHaveLength(REPORTS.length);
    for (const [i, [happens, open]] of REPORTS.entries()) {
      await does[i]!();
      expect([happens, isOpen(opens())]).toEqual([happens, open]);
      expect((object.creations(s.creationsPart.parse({})) as any).creations).toHaveLength(Number(open));
      expect(isOpen(opens(id("maker")))).toBe(true);
    }
    // The maker reads why, and a player who reported it reads the decision.
    const [mine] = (object.creationsOf(id("maker"), "mine") as any).creations;
    expect(mine.taken_down).toMatchObject({ reason: "broken", note: "The end is missing.", ends_at: new Date(NOW + CREATIONS.down * DAY).toISOString() });
    expect((object.creationsOf(id("r1"), "marks") as any).marks[0].report.decision).toBe("taken_down");
    await decide({ decision: "keep" });
    expect(isOpen(opens())).toBe(true);
  }));

it("hides nothing that a person approved, and what only the model let through as in the table", async () => {
  for (const show of ["after_person", "after_check"] as const)
    await inside(`reports ${show}`, async ({ object, code, opens, decide }) => {
      if (show === "after_person") await decide({ decision: "keep" });
      else object.store.all("UPDATE creation SET state = 'shown', look = 'ok'"); // As `settleCreation` leaves it.
      for (const name of ["r1", "r2", "r3"]) {
        await known(object, name);
        expect(await object.reportCreation(id(name), code, "stolen", LOTS)).toMatchObject({ reported: true });
      }
      expect([show, isOpen(opens())]).toEqual([show, show === "after_person"]);
      expect((object.creationQueue(s.creationQueue.parse({ state: "reported" })) as any).creations).toHaveLength(1);
    }, { show });
});

it("gets the answers of the page for its samples, and an empty list for a new version only", () =>
  inside("samples", async ({ object, code, made, decide, edit }) => {
    const { made_at, changed_at, ...facts } = ANSWER as any;
    expect(Object.keys(made).sort()).toEqual(Object.keys(ANSWER).sort());
    expect(made).toMatchObject({ ...facts, code });
    expect(s.creationCode.parse(CODE)).toBe(CODE);
    expect(s.creationCode.parse("k7mp-q2 xr")).toBe(CODE);
    await decide({ decision: "keep" });
    expect((object.creations(s.creationsPart.parse(Object.fromEntries(new URLSearchParams(LIST)))) as any).creations.map((one: any) => one.code)).toEqual([code]);
    const { scores } = s.event.parse(score);
    const time = (player: string, score: number) => send(object, player, [{ ...scores![0], creation: code, score }]);
    for (const [i, one] of TIMES.entries()) expect((await time(`p${i}`, one)).scores[0]).toMatchObject({ result: "counted" });
    const listed = () => object.store.all<{ score: number }>("SELECT abs(e.score) AS score FROM entry e JOIN board b ON b.id = e.board WHERE key = 'level_time' AND period = (SELECT code || '.' || version FROM creation) ORDER BY 1").map((one) => one.score);
    expect(listed()).toEqual(TIMES);
    await edit(1, { title: "Late run" });
    expect(listed()).toEqual(TIMES);
    await edit(1, { content: contentOf(press(BEGIN, 1).wire) });
    await decide({ decision: "keep" });
    expect(listed()).toEqual([]);
    expect((await time("p0", 4000)).scores[0]).toMatchObject({ result: "refused", reason: "creation_changed" });
    for (const more of [{ period: "week" }, { teams: true }, { prizes: [{ to: 1, currency: "coins", amount: 1 }] }])
      expect(await object.saveSetup(s.setup.parse({ boards: [{ ...board.boards[0], key: "other", ...more }] }) as never, LOTS)).toMatchObject({ refused: "bad_request", issues: [{ message: expect.stringContaining("`creations`") }] });
    const more = (many: number) => s.setup.parse({ boards: Array.from({ length: many }, (_, i) => ({ ...board.boards[0], key: `more-${i}` })) }) as never;
    expect(await object.saveSetup(more(CREATIONS.boards), LOTS)).toHaveProperty("refused");
    expect(await object.saveSetup(more(CREATIONS.boards - 1), LOTS)).toMatchObject({ saved: true });
  }));
