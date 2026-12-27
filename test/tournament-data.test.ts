import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { exportPart, restorePart } from "../worker/app-object/export";
import { restoreWebhook } from "../worker/app-object/outbox";
import { copyOf } from "../worker/app-object/person";
import type { Store } from "../worker/app-object/store";
import { tournamentLife } from "../worker/app-object/tournament";
import { BRACKET, DAY, HOUR, MIN, SCORE, START, by, cupGame, cupNow, cups, enter, filled, gold, matches, openMatches, runAll, save, score, setClock, signUp, to, wake, rowsToday } from "./cups";
import { room } from "./room";
import { LOTS, inApp, numberOf } from "./rooms";

/* What a tournament keeps of a player: the copy, a deletion, two that become one, the export, a restore and the end date. */

/** The whole app as lines. */
function all(store: Store) {
  const lines: string[] = [];
  for (let from: string | null = null; ; ) {
    const part = exportPart(store, from);
    lines.push(...part.lines);
    if (!(from = part.next)) return lines;
  }
}
let made = 0;
/** Loads the lines in an empty app, as a restore does: a stop of the timers, the lines, and the end of it. */
const into = <T>(lines: string[], run: (store: Store, object: AppObject) => T) =>
  runInDurableObject(appObject(env, { id: `cups restored ${++made}`, jurisdiction: "eu" }), (object) => {
    const { store } = object;
    store.offset = START - Date.now(); // A test app keeps its clock.
    restorePart(store, lines, store.now());
    restorePart(store, ['{"sweep":true}'], store.now());
    return run(store, object);
  });
const merge = (object: AppObject, player: string, guest: string) => {
  object.store.change(object.store.now(), () => object.store.all("UPDATE player SET guest = 1 WHERE external_id = ?", guest));
  return object.merge(player, { guest, add: true } as never, `${player} ${guest}`, LOTS);
};
const seats = (store: Store) => store.all<{ id: string; fee: number; out: number | null; score: number | null }>("SELECT external_id AS id, fee, out, score FROM cup_player JOIN player ON number = player ORDER BY id");

it("gives a player a copy of what they did, without the id of anybody else", async () => {
  const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
  await inApp(game, async (store, object) => {
    to(store, START);
    const [{ match, a, b }] = openMatches(store) as [any];
    await object.resultOfMatch(id, match, { game: 1, winner: b }, LOTS);
    const [mine] = (copyOf(store, a) as any).tournaments;
    expect(mine).toMatchObject({ tournament: "cup", title: "Cup", state: "running", out: null, fee: 50, paid: false, seed: expect.any(Number), matches: [{ match, opponent: `h${b}`.padEnd(12, "0"), wins: [0, 1], winner: "opponent", how: "played" }] });
    expect(JSON.stringify(mine)).not.toContain(`"${b}"`);
    enter(store, ["else"]);
    expect(copyOf(store, "else")).not.toHaveProperty("tournaments");
  });
});

it("keeps the webhooks of a tournament through a merge and a restore", async () => {
  const { game } = await filled({ ...BRACKET, ready_minutes: 0 }, 2);
  await inApp(game, async (store, object) => {
    restoreWebhook(store, { id: "hook", url: "https://cards.example/hook", events: ["tournament.round", "tournament.ended"], version: 1, changed: null, oldest: null, off: null, created: 0 } as never);
    to(store, START + 2 * HOUR);
    const kinds = () => store.all<{ kind: string; body: string }>("SELECT kind, body FROM outbox WHERE endpoint = 'hook' ORDER BY number");
    expect(kinds().map(({ kind }) => kind)).toEqual(["tournament.round", "tournament.ended"]);
    expect(JSON.parse(kinds()[1]!.body).data).toMatchObject({ players: 2, top: [{}, {}] });
    enter(store, ["ann"]);
    expect(await merge(object, "ann", "p001")).not.toHaveProperty("refused");
    expect(kinds().map(({ body }) => [body.includes('"ann"'), body.includes('"p001"')])).toEqual([[true, false], [true, false]]);
    await into(all(store), (back) => expect(back.all("SELECT kind FROM outbox ORDER BY number")).toEqual([{ kind: "tournament.round" }, { kind: "tournament.ended" }]));
  });
});

it("keeps the other matches of a round in its webhook when a player is deleted, also through a restore", async () => {
  const { game } = await filled({ ...BRACKET, ready_minutes: 0 }, 8);
  await inApp(game, async (store, object) => {
    restoreWebhook(store, { id: "hook", url: "https://cards.example/hook", events: ["tournament.round"], version: 1, changed: null, oldest: null, off: null, created: 0 } as never);
    to(store, START);
    const waits = (of: Store) => of.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body).data.matches.map(({ match }: any) => match));
    const open = openMatches(store) as any[];
    const lines = all(store);
    await object.erase(open[0].a, store.now(), LOTS);
    expect(waits(store)).toEqual([open.slice(1).map(({ match }) => match)]);
    expect(store.all<{ body: string }>("SELECT body FROM outbox")[0]!.body).not.toContain(`"${open[0].a}"`);
    await into(lines.filter((line) => !line.startsWith(`{"player":"${open[1].b}"`)), (back) => expect(waits(back)).toEqual([[0, 2, 3].map((at) => open[at].match)]));
    for (const { b } of open.slice(1)) await object.erase(b, store.now(), LOTS);
    expect(waits(store)).toEqual([]);
  });
});

it("takes the webhook of a round with a player whom a version before this one deletes, and reads no message for anybody else", async () => {
  const { game } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
  await runInDurableObject(appObject(env, game.app), ({ store }, { storage: { sql } }) => {
    restoreWebhook(store, { id: "hook", url: "https://cards.example/hook", events: ["tournament.round"], version: 1, changed: null, oldest: null, off: null, created: 0 } as never);
    to(store, START);
    const waits = () => store.all("SELECT 1 FROM outbox WHERE kind = 'tournament.round'").length;
    enter(store, ["else", "other"]);
    const reads = (id: string) => {
      const gone = sql.exec("DELETE FROM player WHERE external_id = ?", id);
      gone.toArray();
      return gone.rowsRead;
    };
    const few = reads("else");
    store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO outbox (number, endpoint, kind, body, state, ends) SELECT i, 'hook', kind, json_remove(body, '$.data.matches'), 'sent', ends FROM outbox, n");
    expect(waits()).toBe(501);
    expect(reads("other")).toBeLessThan(few + 50);
    // Other messages are never read, also for somebody who was in many tournaments.
    store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO outbox (number, endpoint, kind, body, state, ends) SELECT 1000 + i, 'hook', 'goal.done', '{}', 'sent', 9e12 FROM n");
    const [{ a }] = openMatches(store) as [any];
    expect(reads(a)).toBeLessThan(2000);
    expect(waits()).toBe(500);
    expect(store.all("SELECT 1 FROM outbox WHERE instr(body, ?)", `"${a}"`)).toEqual([]);
  });
});

it("leaves nothing of a deleted player, before, during and after", async () => {
  const { game } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
  await inApp(game, async (store, object) => {
    to(store, START);
    const [{ a }] = openMatches(store) as [any];
    const number = numberOf(store, a);
    await object.erase(a, store.now(), LOTS);
    expect(store.all("SELECT 1 FROM cup_player WHERE player = ?", number)).toEqual([]);
    expect(store.all("SELECT 1 FROM cup_match WHERE a = ?1 OR b = ?1", number)).toEqual([]);
    to(store, START + 3 * HOUR);
    expect(cupNow(store).state).toBe("done");
    expect(JSON.stringify(all(store).filter((line) => line.startsWith('{"cup"')))).not.toContain(`"${a}"`);
  });
});

it("goes 90 days after its end, and not while it still pays", async () => {
  const { game, id } = await filled(SCORE, 2);
  await inApp(game, async (store, object) => {
    await object.stopCup(id);
    const { ended } = cupNow(store);
    const clean = (at: number) => store.change(store.now(), () => tournamentLife.clean!(store, at));
    clean(ended! + 91 * DAY);
    expect(cups(store)).toHaveLength(1);
    runAll(store);
    clean(ended! + 89 * DAY);
    expect(cups(store)).toHaveLength(1);
    clean(ended! + 91 * DAY);
    for (const table of ["cup", "cup_player", "cup_match"]) expect(store.all(`SELECT 1 FROM ${table}`), table).toEqual([]);
  });
});

it("shows a player how often they signed up, and that they were taken out", async () => {
  const { game, id } = await filled(BRACKET, 2);
  await inApp(game, async (store, object) => {
    await object.leaveCup(by("p001"), id);
    await object.joinCup(by("p001"), id, LOTS);
    const mine = () => (copyOf(store, "p001") as any).tournaments[0];
    expect(mine()).toMatchObject({ sign_ups: 2 });
    expect(mine()).not.toHaveProperty("taken_out");
    await object.leaveCup({ id: "p001" }, id);
    expect(mine()).toMatchObject({ sign_ups: 2, taken_out: true });
  });
});

describe("two players who become one", () => {
  it("get the fee of the second sign-up back, and one place", async () => {
    const { game } = await filled({ ...BRACKET, least: 2 }, 3);
    await inApp(game, async (store, object) => {
      expect(await merge(object, "p001", "p002")).not.toHaveProperty("refused");
      expect(cupNow(store).players).toBe(2);
      expect(seats(store).map(({ id }) => id)).toEqual(["p001", "p003"]);
      expect(gold(store, "p001")).toBe(150); // 50 of each, and the fee of one.
    });
  });

  it("move a guest who was alone in it", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 2);
    await inApp(game, async (store, object) => {
      enter(store, ["ann"], 0);
      to(store, START);
      await merge(object, "ann", "p001");
      const [{ match, a, b }] = openMatches(store) as [any];
      expect([a, b].sort()).toEqual(["ann", "p002"]);
      expect(await object.readyCup(by("ann").holder, id, match, LOTS)).toMatchObject({ here: true });
    });
  });

  it("keep the better score, and the one who is still in", async () => {
    const { game, id } = await filled(SCORE, 4);
    await inApp(game, async (store, object) => {
      to(store, START + MIN);
      score(store, "p001", 10);
      score(store, "p002", 30);
      await object.leaveCup(by("p003"), id);
      await merge(object, "p001", "p002");
      await merge(object, "p003", "p004");
      expect(seats(store)).toMatchObject([{ id: "p001", score: 30, out: null }, { id: "p003", out: null }]);
      expect(cupNow(store).players).toBe(2); // Nobody is counted twice, also after the start.
    });
  });

  it("who play each other: the one who goes loses, and the round is over", async () => {
    const { game } = await filled({ ...BRACKET, ready_minutes: 0 }, 2);
    await inApp(game, async (store, object) => {
      to(store, START);
      await merge(object, "p001", "p002");
      expect(matches(store)).toMatchObject([{ how: "gone" }]);
      expect(matches(store).map(({ a, b, won }) => (won === 1 ? a : b))).toEqual(["p001"]);
      expect(cupNow(store).rest).not.toBe(null);
    });
  });

  it("keep the place of the one who came further in a bracket", async () => {
    const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 4);
    await inApp(game, async (store, object) => {
      to(store, START);
      const [one, two] = openMatches(store) as [any, any];
      for (const { match, a } of [one, two]) await object.resultOfMatch(id, match, { game: 1, winner: a }, LOTS);
      to(store, cupNow(store).rest!);
      await merge(object, one.b, two.a); // The one who stays lost the first round, and the guest is in the final.
      expect(openMatches(store).map(({ a, b }) => [a, b].sort())).toEqual([[one.a, one.b].sort()]);
    });
  });

  it("stay out when the server took one of them out", async () => {
    for (const [stays, guest] of [["p001", "p002"], ["p002", "p001"]] as const) {
      const { game, id } = await filled(SCORE, 3);
      await inApp(game, async (store, object) => {
        to(store, START + MIN);
        score(store, "p002", 90);
        await object.leaveCup({ id: "p001" }, id);
        expect(await merge(object, stays, guest)).not.toHaveProperty("refused");
        expect(store.all("SELECT cup_player.joins, out, score FROM cup_player JOIN player ON number = player WHERE external_id = ?", stays)).toEqual([{ joins: -1, out: 1, score: null }]);
        expect(await object.joinCup(by(stays), id, LOTS)).toHaveProperty("refused");
      });
    }
  });

  it("get both fees back when it is cancelled later", async () => {
    const { game, id } = await filled(SCORE, 4);
    await inApp(game, async (store, object) => {
      to(store, START + MIN);
      score(store, "p004", 5);
      await merge(object, "p001", "p002");
      await merge(object, "p003", "p004"); // Here the row of the guest stays.
      await object.stopCup(id);
      runAll(store);
      expect([gold(store, "p001"), gold(store, "p003")]).toEqual([200, 200]);
    });
  });

  it("get what was still due to the guest", async () => {
    const { game } = await filled(SCORE, 2);
    await inApp(game, async (store, object) => {
      enter(store, ["ann"], 0);
      to(store, START + MIN);
      score(store, "p001", 10);
      score(store, "p002", 5);
      score(store, "ann", 1);
      await merge(object, "ann", "p001"); // Alone in it, so the row moves.
      to(store, START + 64 * MIN);
      setClock(store, START + 65 * MIN);
      wake(store); // Only its end: the prizes are the next step.
      expect(cupNow(store).state).toBe("done");
      await merge(object, "ann", "p002"); // Both are in it, and nothing was paid.
      runAll(store);
      // 50 of p001, 50 of p002, and both prizes: the second one at the merge.
      expect(gold(store, "ann")).toBe(1400);
    });
  });
});

describe("a restore", () => {
  it("brings back what ended, and cancels what was open or ran with the fees back", async () => {
    const game = await cupGame([BRACKET, { ...SCORE, starts: new Date(START - HOUR).toISOString() }]);
    const lines = await inApp(game, async (store, object) => {
      enter(store, ["p001", "p002", "p003", "p004"], 200);
      const [race, cup] = cups(store) as [any, any];
      await signUp(object, ["p001", "p002"], race.id);
      await signUp(object, ["p001", "p002", "p003", "p004"], cup.id);
      to(store, START - HOUR + MIN);
      score(store, "p001", 9);
      score(store, "p002", 7);
      to(store, START + 2 * MIN); // The bracket runs, and so does the race until its last late scores are in.
      expect(cups(store).map(({ state }) => state)).toEqual(["running", "running"]);
      return all(store);
    });
    // One entrant was deleted after the copy.
    const left = lines.filter((line) => !line.startsWith('{"player":"p002"'));
    await into(left, (store) => {
      expect(cups(store).map(({ state, why }) => [state, why])).toEqual([["cancelled", "restored"], ["cancelled", "restored"]]);
      expect(matches(store).filter(({ a, b }) => (a as unknown) === 0 || (b as unknown) === 0)).toHaveLength(1);
      expect(store.all("SELECT 1 FROM player WHERE external_id = 'p002'")).toEqual([]);
      runAll(store);
      expect(["p001", "p003", "p004"].map((one) => gold(store, one))).toEqual([200, 200, 200]);
      // The same start never opens again.
      expect(cups(store)).toHaveLength(2);
    });
  });

  it("pays what was not paid in the copy, and nothing twice", async () => {
    const { game, id } = await filled(SCORE, 3);
    const parts = await inApp(game, (store) => {
      to(store, START + MIN);
      ["p001", "p002", "p003"].forEach((one, i) => score(store, one, 9 - i));
      to(store, START + 65 * MIN - 1);
      const before = all(store);
      to(store, START + 66 * MIN);
      runAll(store);
      return { before, after: all(store) };
    });
    const edition = (lines: string[]) => lines.find((line) => line.startsWith('{"cup"'))!;
    expect(edition(parts.after)).toContain('"pays":true');
    expect(edition(parts.after)).toContain('"score":9');
    // The balances are from after the payment, and the edition says that it was paid.
    await into(parts.after, (store) => {
      runAll(store);
      expect(["p001", "p002", "p003"].map((one) => gold(store, one))).toEqual([1050, 350, 50]);
      expect(cupNow(store)).toMatchObject({ id, state: "done" });
      expect(store.all("SELECT 1 FROM timer WHERE kind = 'cup'")).toEqual([]);
    });
    // The balances are from before it.
    await into([...parts.before.filter((line) => !line.startsWith('{"cup"')), edition(parts.after)], (store) => {
      runAll(store);
      expect(["p001", "p002", "p003"].map((one) => gold(store, one))).toEqual([1050, 350, 50]);
    });
  });

  it("pays a prize that is a bundle once", async () => {
    const chest = { key: "chest", title: "Chest", holds: [{ currency: "gold", amount: 20 }] };
    const { game } = await filled({ ...SCORE, prizes: [{ to: 1, gives: [{ item: "chest", amount: 1 }] }] }, 2, { items: [chest] });
    const lines = await inApp(game, (store) => {
      to(store, START + MIN);
      score(store, "p001", 9);
      to(store, START + 66 * MIN);
      expect(gold(store, "p001")).toBe(70);
      return all(store);
    });
    await into(lines, (store) => {
      runAll(store);
      expect(gold(store, "p001")).toBe(70);
    });
  });

  it("gives back the fee that the balance of the copy has paid, also when somebody came or left while it was made", async () => {
    const { game, id } = await filled(SCORE, 1);
    const [without, joined, left] = await inApp(game, async (store, object) => {
      enter(store, ["ann"]);
      const copies = [all(store)];
      await signUp(object, ["ann"], id);
      copies.push(all(store));
      await object.leaveCup(by("ann"), id);
      return [...copies, all(store)] as [string[], string[], string[]];
    });
    const isCup = (line: string) => line.startsWith('{"cup"');
    for (const [balances, editions] of [[without, joined], [joined, left], [joined, joined]] as const)
      await into([...balances.filter((line) => !isCup(line)), ...editions.filter(isCup)], (store) => {
        runAll(store);
        expect(["ann", "p001"].map((one) => gold(store, one))).toEqual([100, 100]);
      });
  });

  it("pays a prize although the fee of the next edition came back meanwhile", async () => {
    const { game } = await filled({ ...SCORE, repeats: "day", sign_up_minutes: 1440, fee: { currency: "gold", amount: 10 } }, 2);
    const lines = await inApp(game, async (store, object) => {
      to(store, START + MIN);
      score(store, "p001", 9);
      score(store, "p002", 7);
      to(store, START + 65 * MIN - 1);
      setClock(store, START + 65 * MIN);
      wake(store); // Only the end. The prizes are the next step.
      const next = cups(store).find(({ state }) => state === "open")!;
      await signUp(object, ["p001"], next.id);
      expect(await object.leaveCup(by("p001"), next.id)).toEqual({ in: false, given_back: 10 });
      const copy = all(store);
      runAll(store);
      expect(["p001", "p002"].map((one) => gold(store, one))).toEqual([1090, 390]);
      expect(store.all("SELECT DISTINCT source FROM flow")).toEqual([{ source: "tournament:race" }]); // The sums don't get a row for each edition.
      return copy;
    });
    await into(lines, (store) => {
      runAll(store);
      expect(["p001", "p002"].map((one) => gold(store, one))).toEqual([1090, 390]);
    });
  });

  it("keeps scores of a board where less is better", async () => {
    const low = { key: "time", title: "Time", mode: "best", order: "low" };
    const game = await cupGame([]);
    const lines = await inApp(game, async (store, object) => {
      expect(await save(object, [{ ...SCORE, board: "time", fee: null }], { boards: [low] })).toMatchObject({ saved: true });
      runAll(store);
      enter(store, ["ann", "bob"]);
      const id = await signUp(object, ["ann", "bob"]);
      to(store, START + MIN);
      for (const [who, value] of [["ann", 50], ["ann", 60], ["bob", 40]] as const) score(store, who, value, store.now(), "time");
      to(store, START + 66 * MIN);
      expect((object.readCup(id, { from: 1 }, { server: true }) as any).players_list.map(({ player, score }: any) => [player, score])).toEqual([["bob", 40], ["ann", 50]]);
      return all(store);
    });
    await into(lines, (store, object) => expect((object.readCup(cupNow(store).id, { from: 1 }, { server: true }) as any).players_list.map(({ player, score }: any) => [player, score])).toEqual([["bob", 40], ["ann", 50]]));
  });
});

it("ends twenty at once with a thousand fees each: the day keeps a part for scores, and all are paid later", { timeout: 60_000 }, async () => {
  const game = await cupGame([{ ...SCORE, most: 1000 }]);
  await inApp(game, async (store, object) => {
    const ids = Array.from({ length: 1000 }, (_, i) => `q${i + 1000}`);
    enter(store, ids);
    const first = cupNow(store);
    store.change(store.now(), () => {
      for (let i = 1; i < 20; i++) store.all("INSERT INTO cup (id, tournament, starts, state, settings_json, told) SELECT ?, tournament, starts + ?, state, settings_json, told FROM cup WHERE id = ?", `copy-${i + 100}`.padEnd(12, "0"), i, first.id);
      store.all("INSERT INTO cup_player (cup, player, joined, fee) SELECT id, number, 0, 5 FROM cup, player");
      store.all("UPDATE cup SET players = 1000");
    });
    for (const { id } of cups(store)) await object.stopCup(id);
    const budget = room(rowsToday(store) / 27 + 300); // About 8,000 rows are left of what it may use.
    const before = rowsToday(store);
    for (let i = 0; i < 20; i++) wake(store, budget);
    expect(rowsToday(store)).toBeGreaterThan(before);
    expect(rowsToday(store)).toBeLessThanOrEqual(budget.rows * 0.9 + 4 * 20); // Each that has to wait writes down until when.
    const nobody = () => store.all<{ n: number }>("SELECT count(*) AS n FROM cup_player WHERE paid = 0")[0]!.n;
    expect(nobody()).toBeGreaterThan(0);
    vi.useFakeTimers({ now: Date.now() + DAY, toFake: ["Date"] });
    try {
      for (let i = 0; i < 200 && nobody(); i++) wake(store, room(1e6));
      expect([nobody(), gold(store, "q1000"), gold(store, "q1999")]).toEqual([0, 200, 200]);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("counts a sign-up as a sign of the player, or somebody who only plays tournaments would go as inactive", async () => {
  const { game, id } = await filled({ ...BRACKET, ready_minutes: 0 }, 2);
  await inApp(game, (store) => {
    expect(store.all("SELECT DISTINCT played_day AS day FROM player WHERE number IN (SELECT player FROM cup_player WHERE cup = ?)", id)).toEqual([{ day: new Date().toISOString().slice(0, 10) }]);
  });
});

it("frees the place of a player whom a version before this one deletes: by score also while it runs", async () => {
  const { game, id } = await filled({ ...SCORE, late: true }, 3);
  await inApp(game, (store) => {
    const players = () => store.all("SELECT state, players FROM cup WHERE id = ?", id)[0];
    const [one, two] = store.all<{ player: number }>("SELECT player FROM cup_player WHERE cup = ? ORDER BY player", id);
    store.all("DELETE FROM player WHERE number = ?", one!.player); // As it does, without a word to the tournament.
    expect(players()).toEqual({ state: "open", players: 2 });
    to(store, START);
    store.all("DELETE FROM player WHERE number = ?", two!.player);
    expect(players()).toEqual({ state: "running", players: 1 });
  });
});
