import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyOf } from "../worker/app-object/person";
import { rulesOf } from "../worker/app-object/setup";
import { standInsLife } from "../worker/app-object/stand-ins";
import { liveRoom } from "../worker/live";
import { STAND_INS } from "../worker/numbers";
import { setup } from "../worker/schemas";
import { room as budgetOf } from "./room";
import { type Game, LADDERS, LOTS, type Opened, connect, inApp, inRoom, last, newGame, numberOf, players, roomIn, say, settle } from "./rooms";

/* A match against what a player left behind: worker/app-object/stand-ins.ts, with a made-up server that knows a small game: whoever has the larger number wins. */

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const HOOK = "https://rules.example/hook";
let start = 0;
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + DAY + 12 * HOUR) }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const at = (ms: number) => vi.setSystemTime(start + ms);

const RAID = { key: "raid", title: "Raid", seats: { least: 2, most: 2 }, moves: "turns" as const, turn_seconds: 86_400, away_seconds: null, referee: "rules" as const, ladder: "fair", stand_ins: { from: "signed_in" as const } };
const TEXT = { messages: { templates: [{ key: "raided", on: "room", of: "stand_in", title: "Somebody played your team", text: "Place {place} in {title}." }], push: null } };

/** Stands in for the developer's server. The number of the one who was left behind comes with the start, and it keeps it in its state. */
function server() {
  const heard: any[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (!String(input).startsWith("https://rules.example/")) throw new Error(`No call to ${String(input)}.`);
    const asked = JSON.parse(String(init!.body));
    if (asked.type === "room.check") return new Response(null, { status: 204 });
    heard.push(asked);
    if (asked.event.is === "start") return Response.json({ state: { theirs: asked.stand_in.data.power }, view: { wait: true }, turn: { n: 1, seats: [0] } });
    const won = asked.event.move.power > asked.state.theirs;
    return Response.json({ view: { theirs: asked.state.theirs }, result: [{ seat: 0, place: won ? 1 : 2 }, { seat: 1, place: won ? 2 : 1 }] });
  });
  return heard;
}
const game = async (kind: object = {}, more: object = {}, ids = ["ann", "bob", "cid", "dee"]) => {
  const one = await newGame({ rooms: [{ ...RAID, ...kind }], ...more });
  await players(one, ids);
  expect(await inApp(one, (_, object) => object.saveWebhook({ url: HOOK, events: ["room.move", "room.finished"], off: false }, LOTS))).toHaveProperty("secret");
  return one;
};
const leave = (one: Game, id: string, power = 5, budget = LOTS) => inApp(one, (_, object) => object.leaveBehind({ id }, "raid", { data: { power }, card: { level: power } }, budget)) as Promise<any>;
const offer = (one: Game, id: string) => inApp(one, (_, object) => object.offer(id, "raid")) as Promise<any>;
const fight = (one: Game, id: string, stand_in: string, key: string | null = null) => inApp(one, (_, object) => object.against(id, { kind: "raid", stand_in }, key, LOTS)) as Promise<any>;
const back = (one: Game, id: string) => inApp(one, (_, object) => object.takeBack({ id }, "raid")) as Promise<any>;
const rate = (one: Game, id: string, rating: number) => inApp(one, (store) => store.change(store.now(), () => store.all("INSERT OR REPLACE INTO rating (player, ladder, rating, games, period, at) VALUES (?, ?, ?, 20, 'all', 1)", numberOf(store, id), rulesOf(store).ladders[0]!.id, rating)));
const ratingIn = (one: Game, id: string) => inApp(one, (store) => store.all<{ rating: number }>("SELECT rating FROM rating WHERE player = ?", numberOf(store, id))[0]?.rating ?? null);
const rows = (one: Game) => inApp(one, (store) => store.all<Record<string, any>>("SELECT * FROM stand_in ORDER BY number"));
/** Everything that the room's object holds, as text. */
const all = (one: Game, room: string) => inRoom(one, room, (_, state) => JSON.stringify(["self", "seat", "log", "rules"].map((table) => state.storage.sql.exec(`SELECT * FROM ${table}`).toArray())));
/** `me` plays against the only one that they are offered. */
async function raid(one: Game, me: string): Promise<{ room: string; socket: Opened }> {
  const { stand_ins } = await offer(one, me);
  const said = await fight(one, me, stand_ins[0].id);
  expect(said).toMatchObject({ seat: 0, kind: "raid" });
  await settle(80);
  return { room: said.room, socket: await connect(one, me, said.room) };
}
let id = 0;
const hit = async (socket: Opened, power: number) => (await say(socket, { id: ++id, move: { power } }), await settle(80));

describe("a match against what somebody left behind", () => {
  it("gives its data to the server once, shows only the card, and moves the player's rating and its own, and never the owner's", async () => {
    const heard = server();
    const one = await game({}, TEXT);
    expect(await leave(one, "ann", 5)).toEqual({ saved_at: new Date(start).toISOString(), until: new Date(start + 30 * DAY).toISOString(), rating: 1000, played: 0, won: 0 });
    const { stand_ins } = await offer(one, "bob");
    expect(stand_ins).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{32}$/), house: false, player: "hann00000000", name: null, look: null, label: expect.any(String), rating: 1000, card: { level: 5 } }]);
    const { room, socket } = await raid(one, "bob");
    expect(heard[0]).toMatchObject({ type: "room.move", event: { is: "start" }, seats: [{ seat: 0, computer: false }, { seat: 1, computer: true }], stand_in: { seat: 1, house: null, card: { level: 5 }, data: { power: 5 } }, state: null });
    const hello = socket.heard[0];
    expect(hello).toMatchObject({ type: "hello", seat: 0, seats: [{ seat: 0, computer: false }, { seat: 1, computer: true, stand_in: true, card: { level: 5 } }], to_move: [0] });
    expect(JSON.stringify(socket.heard)).not.toContain("power");
    // Neither the app nor the room keeps the data once the server has it.
    expect((await roomIn(one, room))!.against_json).not.toContain("power");
    expect(await inRoom(one, room, (_, state) => state.storage.sql.exec<{ j: string }>("SELECT made_json AS j FROM self").one().j)).not.toContain("power");
    await hit(socket, 9);
    expect(heard[1]).not.toHaveProperty("stand_in");
    expect(last(socket, "ended")).toMatchObject({ why: "result", counts: true, result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
    expect(await ratingIn(one, "bob")).toBeGreaterThan(1000);
    expect(await ratingIn(one, "ann")).toBeNull();
    expect(await rows(one)).toMatchObject([{ games: 1, won: 0, rating: expect.any(Number) }]);
    expect((await rows(one))[0]!.rating).toBeLessThan(1000);
    expect((await offer(one, "ann")).mine).toMatchObject({ played: 1, won: 0 });
    const finished = await inApp(one, (store) => store.all<{ body: string }>("SELECT body FROM outbox WHERE kind = 'room.finished'").map(({ body }) => JSON.parse(body).data));
    expect(finished).toMatchObject([{ players: ["bob"], stand_in: { seat: 1, player: "ann", house: null } }]);
    expect(await inApp(one, (_, object) => object.roomFor(room))).toMatchObject({ stand_in: { seat: 1, player: "ann", house: null } });
    expect(await inApp(one, (store) => store.all("SELECT player, kind, template, values_json FROM inbox"))).toMatchObject([{ player: await inApp(one, (store) => numberOf(store, "ann")), kind: "room", template: "raided", values_json: expect.stringContaining("2") }]);
  });

  it("shows what its owner wears while the app shows that, and not after they took it back", async () => {
    server();
    const one = await game({}, { items: [{ key: "hat", title: "Hat", slots: ["head"] }], item_use: { from: "everyone", show: true } });
    await leave(one, "ann");
    await inApp(one, (store) => store.all("UPDATE player SET worn_json = '{\"head\":\"hat\"}' WHERE external_id = 'ann'"));
    expect((await offer(one, "bob")).stand_ins).toMatchObject([{ player: "hann00000000", worn: { head: "hat" } }]);
    const { room, socket } = await raid(one, "bob");
    expect(socket.heard[0].seats[1]).toMatchObject({ player: "hann00000000", worn: { head: "hat" } });
    await back(one, "ann");
    await settle(80);
    expect(await all(one, room)).not.toContain("hat\\");
    expect((await connect(one, "bob", room)).heard[0].seats[1]).not.toHaveProperty("worn");
  });

  it("is lost by leaving, also before the first move", async () => {
    server();
    const one = await game();
    await leave(one, "ann");
    const { room, socket } = await raid(one, "bob");
    await say(socket, { leave: true });
    await settle(80);
    expect(await roomIn(one, room)).toMatchObject({ state: "over" });
    expect(JSON.parse((await roomIn(one, room))!.outcome_json)).toMatchObject({ why: "walkover", result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] });
    expect(await ratingIn(one, "bob")).toBeLessThan(1000);
    expect(await rows(one)).toMatchObject([{ games: 1, won: 1 }]);
  });

  it("is lost when the time of the move runs out", async () => {
    server();
    const one = await game();
    await leave(one, "ann");
    const { room, socket } = await raid(one, "bob");
    socket.socket!.close();
    await settle();
    at(DAY + MINUTE);
    await runDurableObjectAlarm(liveRoom(env, one.app, room));
    await settle(80);
    expect(await roomIn(one, room)).toMatchObject({ state: "over" });
    expect(await ratingIn(one, "bob")).toBeLessThan(1000);
  });

  it("counts less for the same two within a day, so that nobody lifts themself with a weak one", async () => {
    server();
    const one = await game();
    await leave(one, "ann", 1);
    const gains: number[] = [];
    for (let n = 0; n < 6; n++) {
      const before = (await ratingIn(one, "bob")) ?? 1000;
      const { socket } = await raid(one, "bob");
      await hit(socket, 9);
      gains.push((await ratingIn(one, "bob"))! - before);
    }
    expect(gains[2]).toBeLessThan(gains[1]!);
    expect(gains[2]).toBeGreaterThan(0);
    expect(gains[5]).toBe(0);
  });

  it("has no second one, and no more than its share of a day", async () => {
    server();
    const one = await game();
    await leave(one, "ann");
    const { stand_ins } = await offer(one, "bob");
    const first = await fight(one, "bob", stand_ins[0].id, "k1");
    expect(await fight(one, "bob", stand_ins[0].id, "k1")).toEqual({ duplicate: true, room: first.room, kind: "raid", seat: 0 });
    await settle(80);
    expect(await inApp(one, (_, object) => object.rematch("bob", first.room, LOTS))).toMatchObject({ refused: expect.any(String) });
    await inApp(one, (store) => {
      store.all("UPDATE room SET state = 'over'");
      for (let n = 0; n < STAND_INS.a_day.usual; n++) {
        store.all(`INSERT INTO room (id, kind, state, payer, made, ends, against, against_of) SELECT 'copy' || ${n}, kind, 'over', payer, made, ends, against, against_of FROM room WHERE id = ?`, first.room);
        store.all("INSERT INTO room_seat (room, seat, player, at) VALUES (?, 0, ?, 1)", `copy${n}`, numberOf(store, "bob"));
      }
    });
    expect(await fight(one, "bob", stand_ins[0].id)).toMatchObject({ refused: "too_many_rooms" });
  });
});

describe("the list", () => {
  it("has the nearest ratings, never one's own, and nobody who is blocked, hidden or restricted", async () => {
    server();
    const one = await game({ stand_ins: { from: "server", offer: 2 } });
    for (const [who, rating] of [["ann", 1000], ["bob", 1010], ["cid", 1400], ["dee", 1020]] as const) await rate(one, who, rating), await leave(one, who);
    const names = async (who: string) => (await offer(one, who)).stand_ins.map(({ player }: { player: string }) => player.slice(1, 4)).sort();
    expect((await names("ann"))).toHaveLength(2);
    expect(await names("ann")).not.toContain("ann");
    await inApp(one, (store) => store.change(store.now(), () => {
      store.all("INSERT INTO bond VALUES (?, ?, 'block', NULL)", numberOf(store, "bob"), numberOf(store, "ann"));
      store.all("UPDATE player SET hidden_self = 1 WHERE external_id = 'dee'");
    }));
    expect(await names("ann")).toEqual(["cid"]);
    await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET restricted = 1 WHERE external_id = 'cid'")));
    expect(await names("ann")).toEqual([]);
  });

  it("stays the same for a quarter of an hour, and gives an id to nobody else", async () => {
    server();
    const one = await game();
    await leave(one, "ann");
    const { stand_ins: [first], until } = await offer(one, "bob");
    at(5 * MINUTE);
    expect((await offer(one, "bob")).stand_ins[0].id).toBe(first.id);
    expect(new Date(until).getTime()).toBeLessThanOrEqual(start + 15 * MINUTE);
    expect(await fight(one, "cid", first.id)).toMatchObject({ refused: "stand_in_gone" });
    expect(await fight(one, "bob", `${first.id.slice(0, 12)}${"0".repeat(20)}`)).toMatchObject({ refused: "stand_in_gone" });
    expect(await fight(one, "ann", (await offer(one, "bob")).stand_ins[0].id)).toMatchObject({ refused: "stand_in_gone" });
    // The one after the list changed still opens it, and later it is too old.
    at(16 * MINUTE);
    expect(await fight(one, "bob", first.id)).toHaveProperty("room");
    at(31 * MINUTE);
    expect(await fight(one, "bob", first.id)).toMatchObject({ refused: "stand_in_gone" });
  });

  it("puts those that somebody met last, and fills up with the developer's own, which move no rating", async () => {
    server();
    const one = await game({ stand_ins: { from: "server", offer: 1 } });
    await leave(one, "ann"), await leave(one, "cid");
    expect(await inApp(one, (_, object) => object.leaveHouse("raid", "golem", { data: { power: 3 }, card: { level: 3 }, rating: 900 }, LOTS))).toMatchObject({ rating: 900 });
    const [{ player: first }] = (await offer(one, "bob")).stand_ins;
    const { socket } = await raid(one, "bob");
    await hit(socket, 9);
    expect((await offer(one, "bob")).stand_ins[0].player).not.toBe(first);
    await back(one, "ann"), await back(one, "cid");
    const [golem] = (await offer(one, "bob")).stand_ins;
    expect(golem).toMatchObject({ house: true, player: null, name: null, label: "golem", card: { level: 3 }, rating: 900 });
    const before = await ratingIn(one, "bob");
    const { room, socket: against } = await raid(one, "bob");
    await hit(against, 9);
    expect(last(against, "ended")).toMatchObject({ why: "result", counts: true, result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] });
    expect(last(against, "ended")).not.toHaveProperty("ratings.0");
    expect(await ratingIn(one, "bob")).toBe(before);
    expect(await inApp(one, (_, object) => object.roomFor(room))).toMatchObject({ stand_in: { seat: 1, player: null, house: "golem" } });
    expect(await inApp(one, (_, object) => object.listHouse("raid"))).toMatchObject({ house: [{ name: "golem", data: { power: 3 }, rating: 900 }], players: 0 });
    expect(await inApp(one, (_, object) => object.dropHouse("raid", "golem"))).toEqual({ removed: true });
    expect((await offer(one, "bob")).stand_ins).toEqual([]);
  });
});

describe("what was left behind", () => {
  it("keeps its rating when it is saved again, and ends by itself", async () => {
    server();
    const one = await game();
    await leave(one, "ann", 1);
    const { socket } = await raid(one, "bob");
    await hit(socket, 9);
    const [{ rating }] = (await rows(one)) as [{ rating: number }];
    at(DAY);
    expect(await leave(one, "ann", 7)).toMatchObject({ rating, played: 1, until: new Date(start + 31 * DAY).toISOString() });
    at(32 * DAY);
    expect((await offer(one, "bob")).stand_ins).toEqual([]);
    expect((await offer(one, "ann")).mine).toBeNull();
    await inApp(one, (store) => store.change(store.now(), () => void rulesOf(store)));
    expect(await leave(one, "ann", 8)).toMatchObject({ rating: 1000, played: 0 });
  });

  it("is taken back at once: nobody meets it, and in a match that runs its owner has no name", async () => {
    server();
    const one = await game();
    await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET name = 'Annika' WHERE external_id = 'ann'")));
    await leave(one, "ann");
    const { room, socket } = await raid(one, "bob");
    expect(JSON.stringify(socket.heard)).toContain("Annika");
    expect(await back(one, "ann")).toEqual({ removed: true });
    expect(await back(one, "ann")).toEqual({ removed: false });
    await settle(80);
    expect(await all(one, room)).not.toContain("Annika");
    expect(JSON.stringify(await roomIn(one, room))).not.toContain("Annika");
    await hit(socket, 9);
    expect(last(socket, "ended")).toMatchObject({ why: "result" });
    expect(await inApp(one, (_, object) => object.roomFor(room))).toMatchObject({ stand_in: { seat: 1, player: null, house: null } });
    expect(await rows(one)).toEqual([]);
  });

  it("goes with its player, and a match against it ends for nobody", async () => {
    server();
    const one = await game();
    await leave(one, "ann"), await leave(one, "bob");
    const { room } = await raid(one, "bob");
    await inApp(one, (_, object) => object.erase("ann", object.store.now(), LOTS));
    await settle(80);
    expect((await rows(one))).toHaveLength(1);
    expect(await roomIn(one, room)).toMatchObject({ state: "over", against: "", against_of: null, against_json: null });
    expect(await ratingIn(one, "bob")).toBeNull();
    // The room's own object is empty.
    expect(await inRoom(one, room, (_, state) => state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name IN ('self', 'seat', 'log')").toArray())).toEqual([]);
  });

  it("moves with a guest who becomes a player, and is in the player's copy", async () => {
    server();
    const one = await game();
    await players(one, ["guest"], true);
    await leave(one, "guest", 4);
    expect(await inApp(one, (_, object) => object.merge("ann", { guest: "guest", add: false } as never, "m", LOTS))).not.toHaveProperty("refused");
    expect(await rows(one)).toMatchObject([{ player: await inApp(one, (store) => numberOf(store, "ann")) }]);
    expect(await inApp(one, (store) => copyOf(store, "ann"))).toMatchObject({ stand_ins: [{ kind: "raid", card: { level: 4 }, data: { power: 4 } }] });
  });

  it("is refused where the kind has none, for guests that the game made, and for a restricted player", async () => {
    server();
    const one = await game({ stand_ins: { from: "everyone" } });
    await players(one, ["gus"], true);
    await leave(one, "ann");
    expect(await inApp(one, (_, object) => object.mayLeave({ holder: "gus" }, "raid"))).toMatchObject({ refused: "sign_in_first" });
    expect(await fight(one, "gus", (await offer(one, "gus")).stand_ins[0].id)).toMatchObject({ refused: "sign_in_first" });
    await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET restricted = 1 WHERE external_id = 'cid'")));
    expect(await leave(one, "cid")).toMatchObject({ refused: "player_restricted" });
    const none = await game({ stand_ins: null });
    expect(await leave(none, "ann")).toMatchObject({ refused: "no_stand_ins" });
    expect(await offer(none, "ann")).toMatchObject({ refused: "no_stand_ins" });
  });

  it("has a kind that fits: the server judges it, two seats, and nobody has to be there", () => {
    const of = (kind: object) => setup.safeParse({ ...LADDERS, rooms: [{ ...RAID, ...kind }] }).success;
    expect(of({})).toBe(true);
    expect(of({ referee: "agree", ladder: null })).toBe(false);
    expect(of({ away_seconds: 60 })).toBe(false);
    expect(of({ seats: { least: 2, most: 4 } })).toBe(false);
  });

  it("goes when the setup has no room for it any more", async () => {
    server();
    const one = await game();
    await leave(one, "ann");
    await inApp(one, (_, object) => object.saveSetup(setup.parse({ ...LADDERS, rooms: [{ ...RAID, stand_ins: null }] }) as never, budgetOf(1e6)));
    await inApp(one, (store) => store.change(store.now(), () => void standInsLife.clean!(store, store.now())));
    expect(await rows(one)).toEqual([]);
  });
});

const clean = (one: Game) => inApp(one, (store) => store.change(store.now(), () => standInsLife.clean!(store, store.now())));

describe("what a review found", () => {
  it("offers others to each player and in each quarter of an hour, where many have the same rating", async () => {
    server();
    const many = Array.from({ length: 60 }, (_, n) => `p${n}x`);
    const one = await game({ ladder: null, stand_ins: { from: "server" } }, {}, ["ann", ...many]);
    for (const id of many) await leave(one, id);
    const met = new Set<string>();
    for (let n = 0; n < 40; n++) {
      at(n * 15 * MINUTE);
      const { stand_ins } = await offer(one, "ann");
      expect(new Set(stand_ins.map(({ player }: { player: string }) => player)).size).toBe(3);
      for (const { player } of stand_ins) met.add(player);
    }
    expect(met.size).toBeGreaterThan(40);
    // And also from far away, where all of them are on one side.
    const ladder = await game({ stand_ins: { from: "server" } }, {}, ["ann", ...many]);
    for (const id of many) await leave(ladder, id);
    await rate(ladder, "ann", 1300);
    const far = new Set<string>();
    for (let n = 0; n < 20; n++) at(n * 15 * MINUTE), (await offer(ladder, "ann")).stand_ins.forEach(({ player }: { player: string }) => far.add(player));
    expect(far.size).toBeGreaterThan(25);
  });

  it("is no new opponent after it was taken back and saved again, and the old match says nothing of the new one", async () => {
    server();
    const one = await game();
    const gains: number[] = [];
    for (let n = 0; n < 6; n++) {
      await back(one, "ann"), await leave(one, "ann", 1);
      const before = (await ratingIn(one, "bob")) ?? 1000;
      const { socket } = await raid(one, "bob");
      await hit(socket, 9);
      gains.push((await ratingIn(one, "bob"))! - before);
    }
    expect(gains[5]).toBe(0);
    const { room, socket } = await raid(one, "bob");
    await back(one, "ann"), await leave(one, "ann", 1);
    await hit(socket, 9);
    expect(await rows(one)).toMatchObject([{ games: 0, rating: 1000 }]);
    expect(await inApp(one, (_, object) => object.roomFor(room))).toMatchObject({ stand_in: { player: null } });
  });

  it("shows no name in a match that begins after the owner took it back", async () => {
    server();
    const one = await game();
    await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET name = 'Annika' WHERE external_id = 'ann'")));
    await leave(one, "ann");
    const { stand_ins } = await offer(one, "bob");
    // The word that begins the room is late.
    const { room } = await inApp(one, async (store, object) => {
      const said = (await object.against("bob", { kind: "raid", stand_in: stand_ins[0].id }, null, LOTS)) as { room: string };
      await object.takeBack({ id: "ann" }, "raid");
      return said;
    });
    await settle(80);
    const socket = await connect(one, "bob", room);
    expect(JSON.stringify(socket.heard)).not.toContain("Annika");
    expect(await all(one, room)).not.toContain("Annika");
  });

  it("still says whose it was when it ended during the match, and its owner hears of it", async () => {
    server();
    const one = await game({ stand_ins: { from: "server", keep_days: 1 }, turn_seconds: 7 * 86_400 }, TEXT);
    await leave(one, "ann");
    const { room, socket } = await raid(one, "bob");
    at(2 * DAY);
    await clean(one);
    expect(await rows(one)).toEqual([]);
    await hit(socket, 9);
    expect(await inApp(one, (_, object) => object.roomFor(room))).toMatchObject({ state: "over", stand_in: { player: "ann" } });
    expect(await inApp(one, (store) => store.all("SELECT 1 FROM inbox"))).toHaveLength(1);
  });

  it("finds the matches of one owner without reading all rooms, and cleans up in pieces", async () => {
    server();
    const one = await game();
    const plan = (sql: string) => inApp(one, (store) => JSON.stringify(store.all(`EXPLAIN QUERY PLAN ${sql}`)));
    expect(await plan("SELECT * FROM room WHERE against_of = 1")).toContain("room_against");
    expect(await plan("UPDATE room SET against = '' WHERE against_of = 1 AND against = 'x'")).toContain("room_against");
    await inApp(one, (store) => {
      for (let n = 0; n < 700; n++) store.all("INSERT INTO stand_in (player, kind, name, tag, data_json, card_json, rating, at, ends) VALUES (?, 1, '', ?, '{}', '{}', 1000, 1, 1)", 1000 + n, `t${n}`);
    });
    expect(await clean(one)).toBe(true);
    expect(await rows(one)).toHaveLength(200);
    expect(await clean(one)).toBe(false);
    expect(await rows(one)).toEqual([]);
  });

  it("takes the name of a guest out of a match when both had one", async () => {
    server();
    const one = await game();
    await players(one, ["guest"], true);
    await inApp(one, (store) => store.change(store.now(), () => store.all("UPDATE player SET name = 'Gustav' WHERE external_id = 'guest'")));
    await leave(one, "guest", 4);
    const { room, socket } = await raid(one, "bob");
    expect(JSON.stringify(socket.heard)).toContain("Gustav");
    await leave(one, "ann", 6);
    expect(await inApp(one, (_, object) => object.merge("ann", { guest: "guest", add: false } as never, "m", LOTS))).not.toHaveProperty("refused");
    await settle(80);
    expect(await all(one, room)).not.toContain("Gustav");
    expect(await rows(one)).toMatchObject([{ card_json: '{"level":6}' }]);
  });

  it("is not saved when the player took it back while the server was asked", async () => {
    server();
    const one = await game({ stand_ins: { from: "everyone" } });
    const { asked } = (await inApp(one, (_, object) => object.mayLeave({ holder: "ann" }, "raid"))) as { asked: number };
    at(1000);
    expect(await back(one, "ann")).toEqual({ removed: false });
    const save = (since: number) => inApp(one, (_, object) => object.leaveBehind({ holder: "ann" }, "raid", { data: {}, card: {} }, LOTS, since));
    expect(await save(asked)).toMatchObject({ refused: "taken_back" });
    expect(await save(start + 2000)).toHaveProperty("saved_at");
  });
});
