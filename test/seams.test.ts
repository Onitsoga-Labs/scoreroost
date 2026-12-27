import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { creationPeriod, openCreation } from "../worker/app-object/creations";
import * as experiment from "../worker/app-object/experiment";
import * as inbox from "../worker/app-object/inbox";
import * as links from "../worker/app-object/links";
import { cardsOf } from "../worker/app-object/player-cards";
import { savePart } from "../worker/app-object/parts";
import { metTogether } from "../worker/app-object/recent";
import * as rooms from "../worker/app-object/rooms";
import { countEvent } from "../worker/app-object/score";
import { rulesOf, saveRule } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import * as cups from "../worker/app-object/tournament";
import { compareVersions } from "../worker/game-version";
import { TRIGGERS } from "../worker/messages";
import { gameVersion, setup } from "../worker/schemas";
import { runDue, setTimer } from "../worker/app-object/timer";
import { fill } from "./agent";
import { room } from "./room";

/* Where the new parts are called, and what they answer while they are off. The templates, tests and tournaments here are written by hand. */

const LOTS = room(1e9);
const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, { id: `seams ${name}`, jurisdiction: "eu" }), (object) => run(object.store, object));
let key = 0;
const event = (store: Store, more: object) => countEvent(store, { player: "ann", key: `${key++}`, at: store.now(), scores: [], ...more } as never, LOTS, store.now());
const template = (store: Store, on: string, more = {}) => saveRule(store, "templates", { key: on.replace(".", "_"), title: on, on, ...more } as never);
const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;

it("compares versions of a game by their numbers, then the suffix, then the build", () => {
  const order = ["1.4", "1.9", "1.10", "2.0.0-3", "2.0.0-alpha", "2.0.0-beta", "2.0.0-beta.2", "2.0.0-beta.10", "2.0.0", "2.0.0+4", "2.0.0+10", "v2.0.1"];
  for (const [i, a] of order.entries()) for (const [j, b] of order.entries()) expect(Math.sign(compareVersions(a, b)), `${a} and ${b}`).toBe(Math.sign(i - j));
  for (const [a, b] of [["1.4", "1.4.0"], ["v1.4", "1.4"], ["1", "1.0.0"]] as const) expect(compareVersions(a, b)).toBe(0);
  for (const good of ["1", "v1.4.0", "2.0.0-beta.2+4"]) expect(gameVersion.safeParse(good).success, good).toBe(true);
  for (const bad of ["", "1.2.3.4", "one", "1.", "1.2 ", `1-${"a".repeat(40)}`]) expect(gameVersion.safeParse(bad).success, bad).toBe(false);
});

it("answers as an app that has the parts off", () =>
  inside("off", (store) => {
    const now = store.now();
    store.change(now, () => {
      expect([metTogether(store, [1, 2], now), links.confirmReferral(store, 1, now), cardsOf(store, null, [1], now), openCreation(store, "x")]).toEqual([0, false, [], null]);
      expect(cups.roomOfMatch(store, "a:1", 1)).toEqual({ refused: "part_off", part: "cups" });
      expect(cups.matchResult(store, "a:1", { game: 1, winner: null }, now)).toEqual({ refused: "part_off", part: "cups" });
      expect(rooms.roomKindFor(rulesOf(store), "duel")).toEqual({ refused: "part_off", part: "rooms" });
    });
    expect(creationPeriod({ code: "K7Q", version: 2 })).toBe("K7Q.2");
    expect(TRIGGERS.filter((on) => inbox.hasTemplate(store, on))).toEqual([]);
  }));

it("knows from memory which texts there are, and tells nobody on trial", () =>
  inside("templates", (store) => {
    store.change(store.now(), () => {
      template(store, "goal.done", { of: "ten" });
      template(store, "level.up");
      template(store, "invite", { off: true });
    });
    expect(inbox.hasTemplate(store, "level.up", "xp")).toBe(false); // The part itself is off.
    store.change(store.now(), () => savePart(store, "messages", {}));
    rulesOf(store);
    const read = store.rowsRead;
    expect([inbox.hasTemplate(store, "goal.done"), inbox.hasTemplate(store, "goal.done", "ten"), inbox.hasTemplate(store, "goal.done", "other")]).toEqual([true, true, false]);
    expect([inbox.hasTemplate(store, "level.up", "xp"), inbox.hasTemplate(store, "invite"), inbox.hasTemplate(store, "server")]).toEqual([true, false, false]);
    expect(store.rowsRead).toBe(read);
    store.undone(() => expect(inbox.hasTemplate(store, "level.up", "xp")).toBe(false));
  }));

describe("one event", () => {
  const parts = setup.parse({
    boards: [{ key: "b", title: "B", mode: "best" }],
    currencies: [{ key: "xp", title: "XP", levels: { steps: [10] } }],
    goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 2 }], gives: [{ currency: "xp", amount: 20 }] }],
    counters: [{ key: "energy", title: "Energy", start: 5, least: 0, most: 5, refill: { amount: 1, every_seconds: 600 } }],
  }) as never;

  it("asks for a line at each trigger that has a text, with the key that a newer line replaces", async () => {
    const [tell, later, passed] = [vi.spyOn(inbox, "tell"), vi.spyOn(inbox, "later"), vi.spyOn(inbox, "tellPassed")];
    try {
      await inside("tells", async (store, object) => {
        expect(await object.saveSetup(parts, LOTS)).toMatchObject({ saved: true });
        event(store, { actions: [{ name: "tap", amount: 2 }], scores: [{ board: "b", score: 1 }] });
        expect(await object.counter("ann", { counter: "energy", add: -2 } as never, "k1", LOTS)).not.toHaveProperty("refused");
        expect([tell, later, passed].map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);

        store.change(store.now(), () => {
          savePart(store, "messages", {});
          for (const on of ["goal.done", "level.up", "counter.full", "friend.passed"]) template(store, on);
        });
        const now = store.now();
        event(store, { player: "bob", actions: [{ name: "tap", amount: 2 }], scores: [{ board: "b", score: 1 }] });
        const bob = numberOf(store, "bob");
        expect(tell.mock.calls.map(([, line]) => line)).toEqual(
          expect.arrayContaining([expect.objectContaining({ player: bob, kind: "goal.done", key: "goal ten" }), expect.objectContaining({ player: bob, kind: "level.up", key: "level xp" })]),
        );
        expect(tell).toHaveBeenCalledTimes(2);
        expect(passed).toHaveBeenCalledTimes(1);
        await object.counter("bob", { counter: "energy", add: -2 } as never, "k2", LOTS);
        const [, line, due] = later.mock.calls[0]!;
        expect(line).toMatchObject({ player: bob, kind: "counter.full", key: "counter energy" });
        expect(due).toBeGreaterThanOrEqual(now + 1_200_000);
        expect(due).toBeLessThan(now + 1_260_000);
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("goes to a tournament for each score that counts, then to who invited the player, then to the tests", async () => {
    const said: string[] = [];
    vi.spyOn(cups, "countForCups").mockImplementation((_, __, board, entry) => void said.push(`cup ${board.key} ${entry.score}`));
    vi.spyOn(links, "confirmReferral").mockImplementation(() => (said.push("referral"), true));
    vi.spyOn(experiment, "countIn").mockImplementation((_, player, ___, before, reached) => void said.push(`test ${player.id} ${before} ${reached}`));
    try {
      await inside("order", async (store, object) => {
        await object.saveSetup(parts, LOTS);
        store.change(store.now(), () => {
          savePart(store, "invite_links", { days: 14, referral: { on: "tap", counts_as: "joined", most: 10 } });
          saveRule(store, "tournaments", { key: "cup", title: "Cup" } as never);
          store.all("INSERT INTO extra (kind, key, title, settings_json) VALUES ('experiment', 'x', 'X', '{}')");
          store.all("INSERT INTO experiment (id, key, title, starts, until, settings_json) VALUES (1, 'x', 'X', '2026-01-01', '2027-01-01', '{}')");
          store.rules = undefined;
        });
        event(store, { actions: [{ name: "tap", amount: 2 }], scores: [{ board: "b", score: 5 }] });
        expect(said).toEqual(["cup b 5", "referral", "test ann null ten"]);
        said.length = 0;
        event(store, { scores: [{ board: "b", score: 3 }] }); // The board keeps the 5.
        event(store, { by_game: true, actions: [], scores: [] }); // A game cannot count itself in.
        expect(said).toEqual(["cup b 3", expect.stringMatching(/^test ann 20/), expect.stringMatching(/^test ann 20/)]);
        said.length = 0;
        event(store, { from: "sister", actions: [{ name: "tap", amount: 1 }] });
        store.undone(() => event(store, { scores: [{ board: "b", score: 9 }] }));
        expect(said.filter((one) => !one.startsWith("test"))).toEqual([]);
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("counts the entries of a board with a list for each creation on their own, and those of no other board", () =>
    inside("creations", async (store, object) => {
      await object.saveSetup({ ...(parts as object), ...setup.parse({ creations: { contact: "https://game.example/report", show: "at_once" } }) } as never, LOTS);
      const { code: creation } = (await object.publishCreation({ id: "zed" }, { title: "Ice cave", tags: [], content: "x" }, "made", LOTS)) as { code: string };
      const entries = () => store.all<{ n: number }>("SELECT creation_entries AS n FROM meta")[0]!.n;
      event(store, { scores: [{ board: "b", score: 1 }] });
      expect(entries()).toBe(0);
      store.change(store.now(), () => store.all("UPDATE board SET settings_json = json_set(settings_json, '$.creations', json('true'))"));
      event(store, { player: "bob", scores: [{ board: "b", creation, score: 1 }] });
      event(store, { player: "bob", scores: [{ board: "b", creation, score: 2 }] });
      expect(entries()).toBe(1);
      await object.erase("bob", store.now(), LOTS);
      expect(entries()).toBe(0);
    }));
});

describe("other moments", () => {
  const app = setup.parse({
    boards: [{ key: "week", title: "Week", mode: "best", period: "week" }],
    streaks: [{ key: "daily", title: "Daily", on: "play", every: "day", warn_before: 60 }],
    friends: "open",
  }) as never;
  const people = (store: Store, ...ids: string[]) => ids.forEach((id) => event(store, { player: id, actions: [{ name: "play", amount: 1 }], scores: [{ board: "week", score: 1 }] }));

  it("tells of a run that ends soon, a closed period and news of the app when their timers run", async () => {
    const [tell, closed, soon] = [vi.spyOn(inbox, "tell"), vi.spyOn(inbox, "tellClosed"), vi.spyOn(inbox, "tellSoon")];
    try {
      await inside("timers", async (store, object) => {
        await object.saveSetup(app, LOTS);
        people(store, "ann");
        store.change(store.now(), () => {
          savePart(store, "messages", {});
          for (const on of ["streak.ends", "period.closed"]) template(store, on);
          setTimer(store, "soon", "sale.ends hat", store.now());
        });
        const [{ due }] = store.all<{ due: number }>("SELECT due FROM timer WHERE kind = 'streak'") as [{ due: number }];
        store.change(due, () => runDue(store, due));
        expect(tell.mock.calls.map(([, line]) => line)).toEqual([expect.objectContaining({ player: numberOf(store, "ann"), kind: "streak.ends", key: "streak daily", data: { streak: "daily", days: 1 }, ends: due + 3_600_000 })]);
        expect(soon.mock.calls.map(([, ref]) => ref)).toEqual(["sale.ends hat"]);
        const later = due + 8 * 86_400_000;
        store.change(later, () => runDue(store, later));
        expect(closed.mock.calls.map(([, board, period]) => [board.key, typeof period])).toEqual([["week", "string"]]);
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("tells of a request, and takes the line back when it is answered, withdrawn or blocked", async () => {
    const [tell, untell] = [vi.spyOn(inbox, "tell"), vi.spyOn(inbox, "untell")];
    try {
      await inside("asks", async (store, object) => {
        await object.saveSetup(app, LOTS);
        people(store, "ann", "bob");
        const [ann, bob] = [numberOf(store, "ann"), numberOf(store, "bob")];
        await object.setSwitches({ id: "bob" }, { takes_requests: true }, LOTS);
        const ask = () => object.relate({ id: "ann" }, { id: "bob" }, { as: "friend" }, LOTS);
        await ask();
        await object.unrelate({ id: "ann" }, { id: "bob" }, LOTS);
        expect([tell.mock.calls.length, untell.mock.calls.length]).toEqual([0, 0]);

        store.change(store.now(), () => (savePart(store, "messages", {}), template(store, "friend.asked")));
        const taken = () => untell.mock.calls.splice(0).map(([, player, key]) => [player, key]);
        const both = expect.arrayContaining([[bob, `friend ${ann}`]]);
        await ask();
        expect(tell.mock.calls.map(([, line]) => line)).toEqual([expect.objectContaining({ player: bob, kind: "friend.asked", key: `friend ${ann}`, about: ann, loud: true })]);
        await object.unrelate({ id: "ann" }, { id: "bob" }, LOTS);
        expect(taken()).toEqual(both);
        await ask();
        expect(await object.relate({ id: "bob" }, { id: "ann" }, { as: "friend" }, LOTS)).toMatchObject({ is: "friend" });
        expect(taken()).toEqual(both);
        await object.relate({ id: "bob" }, { id: "ann" }, { as: "block" }, LOTS);
        expect(taken()).toEqual(both);
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("takes a player whom the developer only keeps out of rooms, tournaments and what waits to ring, and ends devices with the secrets", async () => {
    const [cut, left] = [vi.spyOn(rooms, "cutRooms"), vi.spyOn(cups, "restrictCups")];
    try {
      await inside("restricts", async (store, object) => {
        await object.saveSetup(app, LOTS);
        people(store, "ann", "bob");
        const count = (table: string) => store.all<{ player: number }>(`SELECT player FROM ${table} ORDER BY player`).map(({ player }) => player);
        const [ann, bob] = [numberOf(store, "ann"), numberOf(store, "bob")];
        store.change(store.now(), () => {
          store.all("UPDATE player SET device = 1 WHERE number = ?", bob); // Only a player with secrets of a game has some to end.
          saveRule(store, "rooms", { key: "duel", title: "Duel" } as never);
          saveRule(store, "tournaments", { key: "cup", title: "Cup" } as never);
          for (const player of [ann, bob]) (fill(store, "receiver", player), fill(store, "push", player, { about: null }));
        });
        await object.restrict("ann", true, LOTS);
        expect([cut.mock.calls.map(([, ...rest]) => rest), left.mock.calls.map(([, player]) => player)]).toEqual([[[ann, "gone"]], [ann]]);
        expect([count("push"), count("receiver")]).toEqual([[bob], [ann, bob]]);
        await object.endSecrets("bob");
        expect(cut.mock.calls.at(-1)!.slice(1)).toEqual([bob, "cut"]);
        expect([count("push"), count("receiver")]).toEqual([[], [ann]]);
      });
    } finally {
      vi.restoreAllMocks();
    }
  });
});
