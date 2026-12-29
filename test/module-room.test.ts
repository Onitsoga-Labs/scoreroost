import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { hashOfCode } from "../worker/app-object/rules-module";
import type { ModuleRoom } from "../worker/module-room";
import { type Answer, type AppWords, ENTER, type Enter, type Event, type Opening, type RoomReport } from "../worker/module-room-shapes";
import { MODULE, MODULE_ROOMS } from "../worker/numbers";
import type { Json } from "../worker/schemas";
import type { Hook } from "../worker/webhooks";
import { liveApp, madeStudio } from "./agent";
import { turns } from "./wait";

/* A room that a module runs alone: worker/module-room.ts, with real connections and a real module. The app beside it is a pretended one, and so is the developer's server. */

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const CLOSES = { moved: 4401, over: 4402, noisy: 4403, old: 4404 };

/** As `until` in wait.ts, for something that has to be asked. */
const until = async (so: () => unknown) => {
  for (let i = 0; i < 1000 && !(await so()); i++) await turns(5);
};

/* ---- The modules. ---- */

/**
 * Does what it is told, and writes down what it heard. `does` in what a player says or in the `data` of a line: what this event does. `plan` in the same place: what later events do, by their name.
 * `wait`: milliseconds. `fails`: so many times. `answer`: what goes into the answer. Any question gives back all of its state.
 */
const PUPPET = (rules = "1") => `
export const rules = ${JSON.stringify(rules)};
const failed = {};
export async function room(event, state, now) {
  const s = state ?? { id: event.data.id, log: [], plan: event.data.plan ?? {} };
  const said = event.what ?? event.data ?? {};
  const does = { ...s.plan[event.is], ...said.does };
  const key = [s.id, event.is, event.who, said.tag].join();
  if (does.wait) await new Promise((done) => setTimeout(done, does.wait));
  if (does.throws || (does.fails && (failed[key] = (failed[key] ?? 0) + 1) <= does.fails)) throw new Error("swordfish");
  if (event.is === "asks") return { state: null, reply: said.does ? does.reply : s };
  s.log.push([event.is, event.who ?? null, said.tag ?? null, now]);
  Object.assign(s.plan, said.plan);
  return { state: s, ...does.answer };
}`;

/** A small game as a developer would write one: two players guess a number, in turns with a clock, and can play again. */
const GUESS = (rules = "7") => `
export const rules = ${JSON.stringify(rules)};
const TURN = 30_000;
const tell = (s) => s.here.map((who) => [who, { turn: s.turn, tries: s.tries, won: s.won }]);
export function room(event, s, now) {
  if (event.is === "open") return { state: { rules, players: event.data.players, number: event.data.number, here: [], turn: null, tries: [], won: null, again: [], ends: null } };
  // A match that began with other rules can't go on. One that waits, or is over, can.
  if (s.rules !== rules && s.turn) return { state: null };
  s.rules = rules;
  if (event.is === "asks") return { state: s, reply: { playing: !!s.turn } };
  const other = (who) => s.players.find((one) => one !== who);
  const begin = () => Object.assign(s, { turn: s.players[0], tries: [], won: null, again: [], ends: now + TURN });
  const win = (who) => { Object.assign(s, { won: who, turn: null, ends: null }); return { state: s, send: tell(s), timer: null, result: { won: who, at: now } }; };
  if (event.is === "join") {
    if (!s.players.includes(event.who)) return { state: s, close: [[event.who, 4001]] };
    if (!s.here.includes(event.who)) s.here.push(event.who);
    if (s.here.length === 2 && !s.turn && !s.won) begin();
  } else if (event.is === "away") s.here = s.here.filter((who) => who !== event.who);
  else if (event.is === "gone") {
    s.here = s.here.filter((who) => who !== event.who);
    return { state: null, send: [[other(event.who), { left: true }]] };
  } else if (event.is === "timer") {
    if (s.turn && now >= s.ends) return win(other(s.turn));
  } else if (event.is === "says") {
    const { guess, again, leave } = event.what ?? {};
    if (leave) { s.here = s.here.filter((who) => who !== event.who); return { state: s, send: tell(s), close: [[event.who, 1000]] }; }
    if (again && s.won) { if (!s.again.includes(event.who)) s.again.push(event.who); if (s.again.length === 2) begin(); }
    if (guess !== undefined && s.turn === event.who && now < s.ends) {
      s.tries.push(guess);
      if (guess === s.number) return win(event.who);
      Object.assign(s, { turn: other(event.who), ends: now + TURN });
    }
  }
  return { state: s, send: tell(s), timer: s.ends };
}`;

/* ---- What is around the room. ---- */

type Said = { reports: RoomReport[]; asked: number; known: boolean; hook: Hook | null };
const HOOK: Hook = { id: "hook", url: "https://game.example/results", version: 1, changed: null, oldest: null };
/** What the pretended app knows of each room. */
const apps = new Map<string, Said>();
const appOf = (room: string) => apps.get(room) ?? apps.set(room, { reports: [], asked: 0, known: true, hook: HOOK }).get(room)!;
let app: Opening["app"];
beforeAll(async () => {
  await madeStudio("module-rooms");
  app = { id: (await liveApp({ user: "owner of module-rooms", workspace: "module-rooms", role: "owner" })).app.id, jurisdiction: "eu" };
  Object.assign(AppObject.prototype, {
    async moduleRoomReport(room, report) {
      const one = appOf(room);
      one.reports.push(report);
      await news;
      return one.known ? { ok: true } : null;
    },
    async moduleRoomHook(room) {
      const one = appOf(room);
      one.asked++;
      return one.known ? { hook: one.hook } : null;
    },
  } satisfies AppWords);
});

/** Each result that reached the developer's server, and how it answers. */
type Post = { id: string; type: string; data: { room: string; kind: string; n: number; result: any } };
let posts: Post[] = [];
let server: (post: Post) => Promise<number> | number = () => 200;
/** The app answers a report of a room after this. */
let news: Promise<void> | undefined;
let start = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: (start = Math.floor(Date.now() / DAY) * DAY + DAY + 12 * HOUR) }); // The noon of tomorrow, so that no alarm goes off by itself.
  posts = [];
  server = () => 200;
  news = undefined;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input) !== HOOK.url) return real(input, init);
    const post = JSON.parse(init!.body as string) as Post;
    posts.push(post);
    return new Response(null, { status: await server(post) });
  });
});
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const at = (ms: number) => vi.setSystemTime(start + ms);
/** Holds the developer's server until it is let go. */
const held = () => {
  let go!: (status: number) => void;
  const status = new Promise<number>((done) => (go = done));
  server = () => status;
  return go;
};

let made = 0;
const newId = () => `${++made}`.padStart(32, "0");
const stubOf = (id: string) => env.MODULE_ROOMS.getByName(id);
const opening = (id: string, code: string, data: Json, more: Partial<Opening> = {}): Opening => ({
  app, place: { id, near: null }, key: `KEY-${Number(id)}`, kind: "guess", closes: CLOSES, messages: 100, message_bytes: 1536,
  module: { hash: hashOfCode(code), code, rules: /rules = "(.*?)"/.exec(code)?.[1] ?? null }, data, ...more,
});
async function puppet(plan: object = {}, more: Partial<Opening> = {}, code = PUPPET()) {
  const id = newId();
  expect(await stubOf(id).open(opening(id, code, { id, plan }, more))).toBe("open");
  return id;
}
type Line = { socket: WebSocket; heard: any[]; closed: number[] };
async function connect(id: string, who: string, { does, plan, tag, ...more }: Partial<Enter> & { does?: Does; plan?: object; tag?: unknown } = {}): Promise<Line> {
  const enter: Enter = { who, data: { does, plan, tag }, rules: "1", over: 4499, at: Date.now(), ...more };
  const res = await stubOf(id).fetch("https://room.invalid/", { headers: { Upgrade: "websocket", [ENTER]: encodeURIComponent(JSON.stringify(enter)) } });
  expect([res.status, res.headers.get("Sec-WebSocket-Protocol")]).toEqual([101, "scoreroost"]);
  const line: Line = { socket: res.webSocket!, heard: [], closed: [] };
  line.socket.addEventListener("message", ({ data }) => void line.heard.push(data === "pong" ? data : JSON.parse(String(data))));
  line.socket.addEventListener("close", ({ code }) => void line.closed.push(code));
  line.socket.accept();
  return line;
}
type Does = { wait?: number; fails?: number; throws?: boolean; answer?: Partial<Answer>; reply?: Json };
/** `tag`: what the log of the module shows of it. */
const say = ({ socket }: Line, tag: unknown, does?: Does, plan?: object) => socket.send(JSON.stringify({ tag, does, plan }));
/** What the module heard, without the moments. A question goes through the queue, so it waits for all that came before. */
async function stateOf(id: string) {
  let said: { reply?: Json } = {};
  await until(async () => (said = (await stubOf(id).ask({})) as { reply?: Json }).reply);
  return said.reply as { log: [Event["is"], string | null, unknown, number][] };
}
const log = async (id: string) => (await stateOf(id)).log.map(([is, who, tag]) => [is, who, tag].filter((one) => one !== null).join(" "));
/** Waits until the module has heard so much, and says that it was this and no more. What goes over a line and what is asked beside it can pass each other. */
async function hears(id: string, all: string[]) {
  await until(async () => (await log(id)).length >= all.length);
  await turns(15);
  expect(await log(id)).toEqual(all);
}
const moments = async (id: string) => (await stateOf(id)).log.map(([is, , tag, now]) => [tag ?? is, now - start]);
const inside = <T>(id: string, run: (state: DurableObjectState, object: ModuleRoom) => T) => runInDurableObject(stubOf(id), (object, state) => run(state, object));
const rows = (id: string, query: string) => inside(id, (state) => state.storage.sql.exec(query).toArray());
const isEmpty = async (id: string) => !(await rows(id, "SELECT name FROM sqlite_master WHERE name = 'self'")).length;
const ring = async (id: string) => (await runDurableObjectAlarm(stubOf(id)), await turns(25));
const alarmOf = async (id: string) => (await inside(id, (state) => state.storage.getAlarm()))! - start;
/** Changes what the room has stored, as if so much had happened. */
async function age(id: string, change: object) {
  await stateOf(id);
  await evictDurableObject(stubOf(id));
  await inside(id, (state) => state.storage.sql.exec("UPDATE game SET desk_json = json_patch(desk_json, ?)", JSON.stringify(change)).toArray());
}

/* ---- One event after the other. ---- */

describe("the queue", () => {
  it("holds the next event while an answer is slow, and each keeps the moment of its arrival, also at a second try", async () => {
    const id = await puppet({ away: { fails: 1 } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    at(SECOND);
    say(ann, "slow", { wait: 300, answer: { send: [["ann", 1], ["bob", 1]] } });
    await turns(50);
    at(2 * SECOND);
    say(bob, "in time", { answer: { send: [["ann", 2]] } });
    await turns(50);
    at(9 * SECOND);
    expect([ann.heard, bob.heard]).toEqual([[], []]);
    await until(() => ann.heard.length === 2);
    expect([ann.heard, bob.heard]).toEqual([[1, 2], [1]]);
    bob.socket.close();
    await until(async () => (await alarmOf(id)) === 10 * SECOND);
    at(11 * SECOND);
    await ring(id);
    expect(await moments(id)).toEqual([["open", 0], ["join", 0], ["join", 0], ["slow", SECOND], ["in time", 2 * SECOND], ["away", 9 * SECOND]]);
  });

  it("never gives an earlier moment than the one before, whatever the clock says", async () => {
    const id = await puppet();
    at(5 * SECOND);
    const ann = await connect(id, "ann");
    await log(id);
    at(3 * SECOND);
    say(ann, "back");
    await turns(25);
    at(6 * SECOND);
    say(ann, "on");
    await turns(25);
    expect(await moments(id)).toEqual([["open", 0], ["join", 5 * SECOND], ["back", 5 * SECOND], ["on", 6 * SECOND]]);
  });

  it("gives a line only what the module sends, and nothing before its join", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann", { does: { answer: { send: [["ann", { hello: 1 }], ["bob", "nobody"]] } } });
    await until(() => ann.heard.length);
    say(ann, "slow", { wait: 200, answer: { send: [["bob", "too early"], ["ann", "early"]], close: [["bob", 4000]] } });
    await turns(25);
    const bob = await connect(id, "bob", { does: { answer: { send: [["bob", "welcome"]] } } });
    await until(() => bob.heard.length);
    say(bob, "x");
    say(bob, "y", { answer: { send: [["ann", null]] } });
    await until(() => ann.heard.length === 3);
    expect([ann.heard, bob.heard, bob.closed]).toEqual([[{ hello: 1 }, "early", null], ["welcome"], []]);
  });

  it("answers ping by itself, and the module hears nothing of it", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    ann.socket.send("ping");
    await until(() => ann.heard.length);
    expect([ann.heard, await log(id)]).toEqual([["pong"], ["open", "join ann"]]);
  });

  it("lets a question go that waits too long, and the room goes on", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    for (const what of ["slow", "slower"]) say(ann, what, { wait: 3000 });
    await turns(25);
    expect(await stubOf(id).ask({ does: { reply: "too late" } })).toEqual({ silent: true });
    await hears(id, ["open", "join ann", "says ann slow", "says ann slower"]);
  });

  it("asks a question in its turn, and stores nothing of it", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    await log(id);
    say(ann, "slow", { wait: 150 });
    await turns(25);
    await hears(id, ["open", "join ann", "says ann slow"]);
    const ask = (does: Does) => stubOf(id).ask({ does });
    expect(await ask({ reply: { left: 3 } })).toEqual({ reply: { left: 3 } });
    expect(await ask({})).toEqual({ reply: null });
    expect(await ask({ throws: true })).toEqual({ silent: true });
    expect(await ask({ reply: "x".repeat(MODULE_ROOMS.reply) })).toEqual({ silent: true });
    await hears(id, ["open", "join ann", "says ann slow"]);
    expect(await stubOf(newId()).ask({})).toEqual({ none: true });
  });
});

/* ---- Lines. ---- */

describe("a line", () => {
  it("is replaced by a newer one of the same player, without an away in between", async () => {
    const id = await puppet();
    const older = await connect(id, "ann");
    await log(id);
    say(older, "slow", { wait: 200, answer: { send: [["ann", "early"]] } });
    say(older, "before");
    await turns(25);
    const newer = await connect(id, "ann", { does: { answer: { send: [["ann", "new"]] } } });
    await until(() => older.closed.length);
    older.socket.close();
    await until(() => newer.heard.length);
    say(newer, "after", { answer: { send: [["ann", "still"]] } });
    await until(() => newer.heard.length === 2);
    expect([older.closed, older.heard, newer.closed]).toEqual([[CLOSES.moved], [], []]);
    await hears(id, ["open", "join ann", "says ann slow", "says ann before", "join ann", "says ann after"]);
  });

  it("that breaks before its join had its turn: first the join, then away", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    await log(id);
    say(ann, "slow", { wait: 200 });
    await turns(25);
    (await connect(id, "bob")).socket.close();
    await turns(25);
    await hears(id, ["open", "join ann", "says ann slow", "join bob", "away bob"]);
  });

  it("whose join fails closes. The module hears away when it still counts the older one, and there is no third try", async () => {
    const id = await puppet();
    const older = await connect(id, "ann");
    await log(id);
    say(older, "slow", { wait: 150 });
    await turns(25);
    const newer = await connect(id, "ann", { does: { throws: true } });
    say(newer, "never heard");
    await until(() => newer.closed.length);
    expect([older.closed, newer.closed]).toEqual([[CLOSES.moved], [1011]]);
    await hears(id, ["open", "join ann", "says ann slow", "away ann"]);
    // Somebody whom the module never counted has nothing to leave, also when they went before their turn.
    const bob = await connect(id, "bob", { does: { throws: true } });
    await until(() => bob.closed.length);
    expect(bob.closed).toEqual([1011]);
    (await connect(id, "cat", { does: { wait: 100, throws: true } })).socket.close();
    await turns(50);
    await hears(id, ["open", "join ann", "says ann slow", "away ann"]);
  });

  it("whose join fails while a third one waits: no away, because that one is here", async () => {
    const id = await puppet();
    await connect(id, "ann");
    await log(id);
    const second = await connect(id, "ann", { does: { wait: 150, throws: true } });
    await turns(25);
    const third = await connect(id, "ann", { tag: "third" });
    await hears(id, ["open", "join ann", "join ann third"]);
    expect([second.closed, third.closed]).toEqual([[CLOSES.moved], []]);
  });

  it("that the module closes is gone at once: what waits from it is not heard, and no away follows", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    await log(id);
    say(ann, "leave", { wait: 150, answer: { send: [["ann", "bye"]], close: [["ann", 1000]] } });
    say(ann, "behind it");
    await turns(25);
    ann.socket.close();
    await turns(25);
    expect(await rows(id, "SELECT event_json FROM event")).toEqual([{ event_json: '{"is":"away","who":"ann"}' }]);
    await hears(id, ["open", "join ann", "says ann leave"]);
    const again = await connect(id, "ann");
    await log(id);
    say(again, "leave", { answer: { send: [["ann", "bye"]], close: [["ann", 4321], ["nobody", 4321]] } });
    await until(() => again.closed.length);
    expect([again.heard, again.closed]).toEqual([["bye"], [4321]]);
    await hears(id, ["open", "join ann", "says ann leave", "join ann", "says ann leave"]);
  });

  it("that the module closes while a newer one waits: the newer one stays, and what the older one still said is not heard", async () => {
    const id = await puppet();
    const older = await connect(id, "ann");
    await log(id);
    say(older, "leave", { wait: 150, answer: { close: [["ann", 1000]] } });
    say(older, "behind it");
    await turns(25);
    const newer = await connect(id, "ann");
    await hears(id, ["open", "join ann", "says ann leave", "join ann"]);
    expect(newer.closed).toEqual([]);
  });

  it("can be refused by the module at its join", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann", { does: { answer: { close: [["ann", 4001]] } } });
    await until(() => ann.closed.length);
    expect([ann.closed, await log(id)]).toEqual([[4001], ["open", "join ann"]]);
  });

  it("closes after too many messages, one that is too large and one that is no text. Whatever is no JSON only counts", async () => {
    const id = await puppet({}, { messages: 5, message_bytes: 60 });
    const [ann, bob, cat] = [await connect(id, "ann"), await connect(id, "bob"), await connect(id, "cat")];
    for (const text of ["{", "", "1", "2"]) ann.socket.send(text);
    await turns(25);
    const again = await connect(id, "ann"); // The count goes by player, not by line.
    say(again, 5);
    say(again, 6);
    await until(() => again.closed.length);
    bob.socket.send(JSON.stringify("é".repeat(30)));
    cat.socket.send(new Uint8Array([49]));
    await until(() => bob.closed.length && cat.closed.length);
    expect([ann.closed, again.closed, bob.closed, cat.closed]).toEqual([[CLOSES.moved], [CLOSES.noisy], [CLOSES.noisy], [CLOSES.noisy]]);
    await hears(id, ["open", "join ann", "join bob", "join cat", "says ann", "says ann", "join ann", "says ann 5", "away ann", "away bob", "away cat"]);
    at(11 * SECOND);
    say(await connect(id, "ann"), 7);
    await turns(25);
    expect((await log(id)).slice(-2)).toEqual(["join ann", "says ann 7"]);
  });

  it("closes who sent too much in an hour, junk too, also after a sleep, and forgets it with the player", async () => {
    const id = await puppet({}, { messages: 5 });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    const most = 5 * MODULE_ROOMS.messages.hour;
    await log(id);
    await age(id, { heard: [["ann", { from: start, count: most - 1 }]] });
    at(MINUTE + SECOND);
    ann.socket.send("{"); // The last one that fits. It is stored by itself.
    await until(async () => JSON.parse((await rows(id, "SELECT desk_json FROM game"))[0]!.desk_json as string).heard[0]?.[1].count === most);
    await evictDurableObject(stubOf(id));
    say(ann, "too much");
    await until(() => ann.closed.length);
    const again = await connect(id, "ann");
    await until(() => again.closed.length);
    say(bob, "goes on");
    await hears(id, ["open", "join ann", "join bob", "away ann", "says bob goes on"]);
    expect([ann.closed, again.closed, bob.closed]).toEqual([[CLOSES.noisy], [CLOSES.noisy], []]);
    at(HOUR + SECOND);
    say(await connect(id, "ann"), "a new hour");
    await hears(id, ["open", "join ann", "join bob", "away ann", "says bob goes on", "join ann", "says ann a new hour"]);
    expect(await stubOf(id).gone("ann")).toBe(true);
    expect((await rows(id, "SELECT desk_json FROM game"))[0]!.desk_json).not.toContain('"ann"');
  });

  it("does not forget the hour of somebody who pauses for a sleep, and what a sleeping room wrote", async () => {
    const id = await puppet({}, { messages: 100 }, "export const room = (event, state) => ({ state: state ?? 1 });");
    const ann = await connect(id, "ann", { rules: null });
    await stubOf(id).ask(1);
    const heard = async () => (JSON.parse((await rows(id, "SELECT desk_json FROM game"))[0]!.desk_json as string).heard as [string, { count: number }][])[0]?.[1].count ?? 0;
    // Junk and what changes nothing are both no reason to store the state.
    for (const what of ["{", "1", "{"]) {
      const before = await heard();
      for (let i = 0; i < 95; i++) ann.socket.send(what);
      await until(async () => (await heard()) >= before + 86);
      await evictDurableObject(stubOf(id));
    }
    expect(ann.closed).toEqual([]);
  });

  it("finds a place while there are fewer than the most, and a player who is here always does", async () => {
    const id = await puppet();
    const all = [];
    for (let i = 0; i < MODULE_ROOMS.lines; i++) all.push(await connect(id, `p${i}`));
    const [more, newer] = [await connect(id, "one more"), await connect(id, "p0")];
    await until(() => more.closed.length);
    expect([more.closed, newer.closed, all[0]!.closed]).toEqual([[1013], [], [CLOSES.moved]]);
    expect(await log(id)).toHaveLength(1 + MODULE_ROOMS.lines + 1);
  });
});

/* ---- What fails. ---- */

describe("a module that fails", () => {
  it("makes no room, and nothing is left of it", async () => {
    const failed = vi.spyOn(AppObject.prototype, "moduleFailed");
    for (const [data, because] of [[{ plan: { open: { throws: true } } }, "threw"], [{ plan: { open: { answer: { timer: "soon" } } } }, "timer"]] as const) {
      const id = newId();
      expect(await stubOf(id).open(opening(id, PUPPET(), data))).toBe("failed");
      expect(await isEmpty(id)).toBe(true);
      await until(() => failed.mock.calls.some(([, why]) => why === because));
      expect(failed.mock.lastCall).toEqual([hashOfCode(PUPPET()), because]);
    }
  });

  it("loses what a player says, and tries again whatever must arrive, in its order", async () => {
    const id = await puppet();
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    // Whoever lost a message hears it by the end of their line. What they said after it goes too, so nothing is heard in another order.
    say(ann, "lost", { throws: true });
    say(ann, "after it");
    await until(() => ann.closed.length);
    expect([ann.closed, bob.closed]).toEqual([[1011], []]);
    const next = await connect(id, "ann");
    say(next, "kept", undefined, { away: { fails: 3 } });
    const all = ["open", "join ann", "join bob", "away ann", "join ann", "says ann kept"];
    await hears(id, all);
    bob.socket.close();
    await until(async () => (await alarmOf(id)) === SECOND);
    // While it fails: nothing that may be lost is heard, and a new line closes, and so does one that says something.
    const again = await connect(id, "bob");
    await until(() => again.closed.length);
    expect(again.closed).toEqual([1011]);
    expect(await stubOf(id).ask({})).toEqual({ silent: true });
    at(500);
    expect(next.closed).toEqual([]);
    say(next, "too early");
    await until(() => next.closed.length);
    expect(next.closed).toEqual([1011]);
    for (const [now, next] of [[1000, 3000], [3000, 7000]] as const) {
      at(now);
      await ring(id);
      expect(await alarmOf(id)).toBe(next);
    }
    expect(await rows(id, "SELECT at, event_json FROM event ORDER BY n")).toEqual([{ at: start, event_json: '{"is":"away","who":"bob"}' }, { at: start + 500, event_json: '{"is":"away","who":"ann"}' }]);
    at(7000);
    await ring(id); // Bob's works now, and that of Ann fails for the first time.
    at(8000);
    await ring(id);
    at(10_000);
    await ring(id);
    at(14_000);
    await ring(id);
    await hears(id, [...all, "away bob", "away ann"]);
    expect((await moments(id)).slice(-2)).toEqual([["away", 0], ["away", 500]]);
    expect(appOf(id).reports.map(({ fault }) => fault)).toContain("threw");
  });

  it("takes along the lines and the messages that waited behind an event that must arrive", async () => {
    const id = await puppet({ away: { wait: 150, fails: 1 } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    bob.socket.close();
    await turns(50);
    say(ann, "behind it");
    const [cat, again] = [await connect(id, "cat"), await connect(id, "ann")];
    await until(() => cat.closed.length && again.closed.length);
    expect([cat.closed, again.closed]).toEqual([[1011], [1011]]);
    at(SECOND);
    await ring(id); // Bob's works now, and that of Ann fails for the first time.
    await until(async () => (await alarmOf(id)) === 2 * SECOND);
    at(2 * SECOND);
    await ring(id);
    await hears(id, ["open", "join ann", "join bob", "away bob", "away ann"]);
  });

  it("takes along nothing that must arrive, also when somebody dialed and said something at once", async () => {
    const go = held();
    const id = await puppet({ away: { wait: 300, fails: 1 } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    say(ann, "end", { answer: { result: 1 } });
    await until(() => posts.length);
    bob.socket.close();
    await turns(50);
    const cat = await connect(id, "cat");
    say(cat, "at once");
    await turns(25);
    go(200);
    await until(async () => (await rows(id, "SELECT event_json FROM event")).length === 2);
    await until(() => cat.closed.length);
    at(SECOND);
    await ring(id);
    await hears(id, ["open", "join ann", "join bob", "says ann end", "away bob", "done"]);
    expect(await rows(id, "SELECT event_json FROM event")).toEqual([]);
  });

  it("hears a timer and a done again too, each at its first moment", async () => {
    const id = await puppet({ timer: { fails: 1 }, done: { fails: 1 } });
    const ann = await connect(id, "ann");
    say(ann, "end", { answer: { result: 1, timer: start + 10 } });
    await until(async () => posts.length && (await alarmOf(id)) === SECOND);
    at(500);
    await ring(id); // The timer stands behind it.
    at(SECOND);
    await ring(id);
    await until(async () => (await alarmOf(id)) === 2 * SECOND);
    at(2 * SECOND);
    await ring(id);
    await until(async () => (await log(id)).length === 5);
    expect((await moments(id)).slice(2)).toEqual([["end", 0], ["done", 0], ["timer", 500]]);
  });

  it("ends the room when an event that must arrive fails for 5 minutes. A result that waits still goes out", async () => {
    server = () => 503;
    const id = await puppet({ away: { throws: true } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    say(ann, "result", { answer: { result: { won: "ann" } } });
    await until(() => posts.length);
    at(10 * SECOND);
    bob.socket.close();
    await turns(25);
    at((10 + MODULE_ROOMS.keep) * SECOND - 1);
    await ring(id);
    expect(ann.closed).toEqual([]);
    server = () => 200;
    at((10 + MODULE_ROOMS.keep) * SECOND + 30 * SECOND);
    await ring(id);
    await until(() => ann.closed.length);
    expect(ann.closed).toEqual([CLOSES.over]);
    await until(async () => await isEmpty(id));
    expect(posts.at(-1)!.data).toMatchObject({ n: 1, result: { won: "ann" } });
    expect(appOf(id).reports.at(-1)).toMatchObject({ over: true, owes: null });
  });

  it("answers too late: what it says is thrown away, and so are all messages that wait", async () => {
    const id = await puppet();
    const [ann, bob, cat] = [await connect(id, "ann"), await connect(id, "bob"), await connect(id, "cat")];
    await log(id);
    say(ann, "too slow", { wait: MODULE.seconds * SECOND + 500, answer: { send: [["bob", "late"]], close: [["bob", 4000]] } });
    for (let i = 0; i < 5; i++) say(bob, i);
    say(cat, "waits");
    await turns(100);
    bob.socket.close();
    await until(() => cat.closed.length);
    await turns(700);
    await hears(id, ["open", "join ann", "join bob", "join cat", "away bob", "away ann", "away cat"]);
    expect([ann.closed, cat.closed]).toEqual([[1011], [1011]]);
    expect(bob.heard).toEqual([]);
  });

  it("writes nothing of a player and nothing of its error into a log", async () => {
    const levels = (["log", "warn", "error", "info"] as const).map((level) => vi.spyOn(console, level));
    const id = await puppet({ away: { throws: true } });
    const ann = await connect(id, "secretann", { does: { throws: true } });
    await until(() => ann.closed.length);
    const again = await connect(id, "secretann");
    say(again, "secretword", { throws: true });
    await log(id);
    again.socket.close();
    await turns(25);
    await stubOf(id).gone("secretbob").catch(() => {});
    expect(levels.flatMap(({ mock }) => mock.calls).join()).not.toMatch(/secret|swordfish/);
  });
});

/* ---- The clock. ---- */

describe("a timer", () => {
  it("comes at the next whole millisecond, once, and a later event can move it, keep it or end it", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    const set = async (timer: number | null | undefined) => (say(ann, "set", { answer: { timer } }), await log(id));
    const heard = async () => (await moments(id)).filter(([is]) => is === "timer").map(([, now]) => now);
    await set(start + 100.25);
    expect(await alarmOf(id)).toBe(101);
    await set(undefined);
    at(100);
    await ring(id);
    expect([await heard(), await alarmOf(id)]).toEqual([[], 101]);
    at(105);
    await ring(id);
    await ring(id); // Used up.
    expect(await heard()).toEqual([105]);
    for (const timer of [0, start - DAY, -1e300]) {
      await set(timer);
      expect(await alarmOf(id)).toBe(105);
      await ring(id);
    }
    expect(await heard()).toEqual([105, 105, 105, 105]);
    await set(start + 200);
    await set(null);
    at(300);
    await ring(id);
    await set(1e300);
    await ring(id);
    expect(await heard()).toHaveLength(4);
  });

  it("that came while an earlier event had its turn counts only when that event did not move it on", async () => {
    for (const [timer, left, next] of [[undefined, 1, null], [start + 50, 1, null], [start + 900, 0, 900], [null, 0, null]] as const) {
      at(0);
      const id = await puppet();
      const ann = await connect(id, "ann", { does: { answer: { timer: start + 100 } } });
      await log(id);
      say(ann, "slow", { wait: 150, answer: { timer } });
      await turns(25);
      at(100);
      await runDurableObjectAlarm(stubOf(id));
      expect((await log(id)).filter((is) => is === "timer")).toHaveLength(left);
      if (next) expect(await alarmOf(id)).toBe(next);
      at(DAY);
      await ring(id);
      expect((await log(id)).filter((is) => is === "timer")).toHaveLength(left + (next ? 1 : 0));
    }
  });

  it("is used up also when nothing changes by it and the room sleeps", async () => {
    // The state stays 1. A message with `wait` ends the timer that came meanwhile.
    const code = (answer: string) => `export async function room({ is, what }, state, now) {
      if (what?.wait) await new Promise((done) => setTimeout(done, what.wait));
      const timer = is === "join" ? now + 1000 : is === "timer" ? ${answer} : what?.wait ? null : undefined;
      return { state: 1, timer, send: is === "timer" ? [["ann", "ding"]] : [] };
    }`;
    for (const [answer, wait, dings] of [["undefined", 0, ["ding"]], ["null", 0, ["ding"]], ["null", 200, []]] as const) {
      at(0);
      const id = await puppet({}, {}, code(answer));
      const ann = await connect(id, "ann", { rules: null });
      await stubOf(id).ask(1);
      if (wait) ann.socket.send(JSON.stringify({ wait }));
      await turns(25);
      at(SECOND);
      await ring(id);
      for (let i = 1; i <= 2; i++) {
        await stubOf(id).ask(1);
        await evictDurableObject(stubOf(id));
        at(i * MINUTE);
        ann.socket.send("1");
        await turns(25);
        await ring(id);
      }
      await stubOf(id).ask(1);
      expect([answer, wait, ann.heard]).toEqual([answer, wait, dings]);
    }
  });

  it("that is always due waits a second after a hundred", async () => {
    const id = await puppet({ timer: { answer: { timer: 0 } } });
    const ann = await connect(id, "ann", { does: { answer: { timer: 0 } } });
    await log(id);
    for (let i = 0; i < MODULE_ROOMS.timers + 5; i++) await runDurableObjectAlarm(stubOf(id)).then(() => log(id));
    expect((await log(id)).filter((is) => is === "timer")).toHaveLength(MODULE_ROOMS.timers);
    expect(await alarmOf(id)).toBe(SECOND);
    say(ann, "still heard");
    expect((await log(id)).at(-1)).toBe("says ann still heard");
    at(SECOND);
    await ring(id);
    expect((await log(id)).filter((is) => is === "timer")).toHaveLength(MODULE_ROOMS.timers + 1);
  });
});

/* ---- When the object stops. ---- */

describe("after the object stopped", () => {
  it("goes on with the lines that are still there, and whoever has none is away", async () => {
    const id = await puppet();
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    await evictDurableObject(stubOf(id));
    say(ann, "awake", { answer: { send: [["ann", 1], ["bob", 1]] } });
    await until(() => ann.heard.length && bob.heard.length);
    await hears(id, ["open", "join ann", "join bob", "says ann awake"]);
    await evictDurableObject(stubOf(id), { webSockets: "close" });
    await hears(id, ["open", "join ann", "join bob", "says ann awake", "away ann", "away bob"]);
    expect(await rows(id, "SELECT * FROM event")).toEqual([]);
  });

  it("tells the module what was written down and not heard yet, at its first moment", async () => {
    const id = await puppet({ away: { fails: 1 } });
    const ann = await connect(id, "ann");
    await log(id);
    at(SECOND);
    ann.socket.close();
    await until(async () => (await alarmOf(id)) === 2 * SECOND);
    await evictDurableObject(stubOf(id));
    at(MINUTE);
    expect(await moments(id)).toEqual([["open", 0], ["join", 0], ["away", SECOND]]);
  });
});

describe("a room that can't be written", () => {
  it("closes each line that lost something, and the match goes on from what was stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await puppet();
    const [ann, bob, cat] = [await connect(id, "ann"), await connect(id, "bob"), await connect(id, "cat")];
    await log(id);
    await inside(id, ({ storage }) => storage.sql.exec("CREATE TRIGGER broken BEFORE UPDATE ON game BEGIN SELECT RAISE(ABORT, 'broken'); END").toArray());
    say(ann, "lost", { wait: 100 });
    say(bob, "waits");
    await until(() => ann.closed.length && bob.closed.length);
    expect([ann.closed, bob.closed, cat.closed]).toEqual([[1011], [1011], []]);
    await inside(id, ({ storage }) => storage.sql.exec("DROP TRIGGER broken").toArray());
    say(cat, "goes on");
    await until(async () => (await log(id)).length === 7);
    expect((await log(id)).slice().sort()).toEqual(["away ann", "away bob", "join ann", "join bob", "join cat", "open", "says cat goes on"]);
  });

  const breaks = (id: string, table: string, when: string) => inside(id, ({ storage }) => storage.sql.exec(`CREATE TRIGGER broken BEFORE ${when} ON ${table} BEGIN SELECT RAISE(ABORT, 'broken'); END`).toArray());
  const mends = (id: string) => inside(id, ({ storage }) => storage.sql.exec("DROP TRIGGER broken").toArray());

  it("never ends by halves: neither the result nor the one who leaves is done without the end", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await puppet({ gone: { answer: { state: null } } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    await breaks(id, "game", "UPDATE");
    say(ann, "last", { answer: { state: null, result: "won" } });
    await until(() => ann.closed.length);
    expect([ann.closed, bob.closed, posts, await rows(id, "SELECT * FROM owed")]).toEqual([[1011], [], [], []]);
    expect(await stubOf(id).gone("bob")).toBe(false); // So the app says it again.
    await mends(id);
    expect(await stubOf(id).gone("bob")).toBe(true);
    await until(() => isEmpty(id)); // It is over, and once the app has heard that, nothing is left.
    expect(await isEmpty(id)).toBe(true);
  });

  it("moves its alarm for a line that breaks only when the module takes long", async () => {
    const id = await puppet({ away: { wait: 4000 } });
    const [ann] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    const before = await alarmOf(id);
    ann.socket.close();
    await until(async () => (await rows(id, "SELECT n FROM event")).length);
    expect(await alarmOf(id)).toBe(before); // Whoever dials again at once waits for nothing.
    let guard = 0;
    await until(async () => (guard = await alarmOf(id)) !== before);
    expect(guard).toBe(30 * SECOND); // So a stop in the middle loses nobody.
    await hears(id, ["open", "join ann", "join bob", "away ann"]);
    await until(async () => (await alarmOf(id)) === before);
    expect(await alarmOf(id)).toBe(before);
  });

  it("never moves its alarm back while it is in the middle of something", async () => {
    const id = await puppet();
    await log(id);
    const before = await alarmOf(id);
    const slowly = () => {
      let go!: () => void;
      news = new Promise((done) => (go = done));
      return go;
    };
    const told = () => appOf(id).reports.length;
    // A room that goes on, and has much to report.
    await inside(id, ({ storage }) => storage.sql.exec("UPDATE game SET desk_json = json_set(desk_json, '$.rows', 500)").toArray());
    await evictDurableObject(stubOf(id));
    let go = slowly();
    const ann = await connect(id, "ann");
    await until(told);
    expect([told(), await alarmOf(id)]).toEqual([1, before]);
    go();
    await until(async () => (await rows(id, "SELECT 1 FROM game WHERE desk_json ->> '$.rows' < 500")).length);
    // The alarm rang, so none is left.
    go = slowly();
    at(DAY);
    await ring(id);
    await until(() => told() === 2);
    expect([told(), await alarmOf(id)]).toEqual([2, DAY + 30 * SECOND]);
    go();
    await until(async () => (await alarmOf(id)) === 2 * DAY);
    expect(await alarmOf(id)).toBe(2 * DAY);
    // The room is over. Nobody dials it any more, so its alarm has to come soon: first for the result, then for the last report.
    const answer = held();
    go = slowly();
    say(ann, "over", { answer: { state: null, result: 1 } });
    await until(() => posts.length);
    expect([posts.length, await alarmOf(id)]).toEqual([1, DAY + 30 * SECOND]);
    answer(200);
    await until(() => told() === 3);
    expect([told(), await alarmOf(id)]).toEqual([3, DAY + 30 * SECOND]);
    go();
    await until(() => isEmpty(id));
    expect(await isEmpty(id)).toBe(true);
  });

  it("does not take a word for done that it could not write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await puppet();
    await log(id);
    at(SECOND);
    await breaks(id, "refused", "INSERT");
    const cut = () => inside(id, (_, room) => room.cut("ann", start + SECOND).then(String, () => "broke"));
    expect([await cut(), await cut()]).toEqual(["broke", "broke"]);
    await mends(id);
    expect(await cut()).toBe("true");
    await evictDurableObject(stubOf(id));
    const old = await connect(id, "ann", { at: start });
    await until(() => old.closed.length);
    expect(old.closed).toEqual([1008]);
  });
});

describe("a room that can't be read", () => {
  it("tries again, and nothing of it stays after a day", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await puppet();
    const ann = await connect(id, "secretann");
    await log(id);
    await evictDurableObject(stubOf(id));
    await inside(id, ({ storage }) => storage.sql.exec("UPDATE game SET desk_json = '{secretann'").toArray());
    say(ann, "secretword");
    await until(() => ann.closed.length); // What she said is lost, so she hears it.
    expect(ann.closed).toEqual([1011]);
    await until(async () => (await alarmOf(id)) === 5 * SECOND);
    const other = await connect(id, "ann");
    await until(() => other.closed.length);
    expect(other.closed).toEqual([1011]);
    at(HOUR);
    await ring(id);
    expect(await alarmOf(id)).toBe(2 * HOUR);
    at(DAY);
    await ring(id);
    await until(async () => await isEmpty(id));
    await until(() => said.mock.calls.length);
    expect(said.mock.calls.join()).toContain("room_stuck");
    expect(said.mock.calls.join()).not.toMatch(/secret/);
  });
});

/* ---- Results. ---- */

describe("a result", () => {
  it("goes out until it is taken, always with the same id, and then the module hears done", async () => {
    server = () => 503;
    const id = await puppet({}, { key: "KEY" });
    const ann = await connect(id, "ann");
    say(ann, "end", { answer: { result: { won: "ann" } } });
    await until(async () => posts.length === 1 && (await alarmOf(id)) === SECOND);
    expect(posts[0]).toEqual({ id: `${id}:1`, type: "room.result", data: { room: "KEY", kind: "guess", n: 1, result: { won: "ann" } } });
    await until(() => appOf(id).reports.at(-1)?.owes === start);
    expect(appOf(id).reports.at(-1)).toMatchObject({ owes: start, fault: "webhook_503", over: false });
    let now = 0;
    const next = async () => ((await rows(id, "SELECT next FROM owed"))[0]!.next as number) - start;
    for (const wait of [1, 2, 4, 8, 16, 32, 60, 60]) {
      expect(await next()).toBe(now + wait * SECOND);
      expect(await alarmOf(id)).toBeLessThanOrEqual(now + wait * SECOND);
      at((now += wait * SECOND) - 1);
      const before = posts.length;
      await ring(id);
      expect(posts).toHaveLength(before);
      at(now);
      await ring(id);
      await until(async () => posts.length > before && (await next()) > now);
    }
    expect(await log(id)).not.toContain("done");
    // No webhook is on for a while: it stays.
    appOf(id).hook = null;
    at((now += MINUTE));
    await ring(id);
    expect(posts).toHaveLength(9);
    appOf(id).hook = HOOK;
    server = () => 204;
    at((now += MINUTE));
    await ring(id);
    await until(async () => (await log(id)).includes("done"));
    expect(posts).toHaveLength(10);
    expect(new Set(posts.map((post) => post.id))).toEqual(new Set([`${id}:1`]));
    await until(() => appOf(id).reports.at(-1)!.owes === null);
    await hears(id, ["open", "join ann", "says ann end", "done"]);
  });

  it("comes every 15 minutes after the first day, and is dropped after a week with a line that names no player", async () => {
    server = () => 500;
    const lines = vi.spyOn(console, "log").mockImplementation(() => {});
    const id = await puppet();
    say(await connect(id, "secretann"), "end", { answer: { result: { won: "secretann" } } });
    await until(() => appOf(id).reports.some(({ owes }) => owes));
    at(DAY + MINUTE);
    await ring(id);
    await until(async () => (await alarmOf(id)) > DAY + MINUTE);
    expect((await rows(id, "SELECT next FROM owed"))[0]!.next).toBe(start + DAY + 16 * MINUTE);
    at(MODULE_ROOMS.owed * DAY - HOUR);
    await ring(id);
    say(await connect(id, "ann"), "still here");
    at(MODULE_ROOMS.owed * DAY);
    await ring(id);
    await until(async () => !(await rows(id, "SELECT 1 FROM owed")).length);
    expect(lines.mock.calls.flat().filter((line) => String(line).includes("module_result"))).toEqual([JSON.stringify({ event: "module_result_dropped", app: app.id, room: id })]);
    expect(await log(id)).not.toContain("done");
  });

  it("of a rematch waits while the first one is on its way, and done comes for the newest only", async () => {
    const go = held();
    const id = await puppet();
    const ann = await connect(id, "ann");
    say(ann, "first", { answer: { result: 1 } });
    await until(() => posts.length);
    say(ann, "second", { answer: { result: 2 } });
    say(ann, "third", { answer: { result: 3 } });
    await hears(id, ["open", "join ann", "says ann first", "says ann second", "says ann third"]);
    expect(posts.map(({ data }) => data.result)).toEqual([1]);
    server = () => 200;
    go(200);
    await until(async () => (await log(id)).includes("done"));
    expect(posts.map(({ id: of, data }) => [of, data.n, data.result])).toEqual([[`${id}:1`, 1, 1], [`${id}:3`, 3, 3]]);
    await hears(id, ["open", "join ann", "says ann first", "says ann second", "says ann third", "done"]);
  });

  it("that was taken behind an event that made a newer one: only the newer one is done", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    const go = held();
    say(ann, "first", { answer: { result: 1 } });
    await until(() => posts.length);
    say(ann, "second", { wait: 150, answer: { result: 2 } });
    await turns(25);
    server = () => 200;
    go(200);
    await until(() => posts.length === 2);
    await turns(50);
    await hears(id, ["open", "join ann", "says ann first", "says ann second", "done"]);
    expect(posts.map(({ data }) => data.result)).toEqual([1, 2]);
  });

  it("that comes again in each answer to done goes out ever slower, and one of another event at once", async () => {
    const id = await puppet({ done: { answer: { result: "again" } } });
    const ann = await connect(id, "ann");
    say(ann, "win", { answer: { result: "won" } });
    await until(() => posts.length > MODULE_ROOMS.dones);
    await turns(100);
    expect(posts).toHaveLength(1 + MODULE_ROOMS.dones);
    let now = 0;
    const next = async () => ((await rows(id, "SELECT next FROM owed"))[0]!.next as number) - start - now;
    const another = async () => {
      const [before, was] = [posts.length, await next()];
      await ring(id);
      await until(async () => posts.length > before && (await next()) !== was);
      expect(posts).toHaveLength(before + 1);
    };
    for (const wait of [1, 2, 4, 8, 16, 32, 60, 60]) {
      expect(await next()).toBe(wait * SECOND);
      await ring(id);
      at((now += wait * SECOND));
      await another();
    }
    // What a player does is no part of that.
    say(ann, "win again", { answer: { result: "new" } });
    await until(() => posts.at(-1)!.data.result === "new");
    await until(async () => (await next()) === MINUTE);
    // Nor is what comes after an answer to `done` without one.
    say(ann, "enough", undefined, { done: {} });
    await log(id);
    at((now += MINUTE));
    await ring(id);
    await until(async () => !(await rows(id, "SELECT 1 FROM owed")).length);
    const before = posts.length;
    say(ann, "on", undefined, { done: { answer: { result: "again" } } });
    say(ann, "win", { answer: { result: "won" } });
    await until(() => posts.length > before + MODULE_ROOMS.dones);
  });

  it("that comes again in each answer to done ends the room in the end when nobody is there, also when it sleeps", async () => {
    const id = await puppet({ done: { answer: { result: "again" } } });
    const ann = await connect(id, "ann");
    say(ann, "win", { answer: { result: "won" } });
    await until(() => posts.length > MODULE_ROOMS.dones);
    ann.socket.close();
    await until(async () => (await log(id)).includes("away ann"));
    await age(id, { alone: MODULE_ROOMS.alone - 2 });
    for (const now of [HOUR, 2 * HOUR]) {
      const before = posts.length;
      at(now);
      await ring(id);
      await until(() => posts.length > before);
      await turns(50);
      await evictDurableObject(stubOf(id));
    }
    expect(await stubOf(id).ask({})).toEqual({ none: true });
  });

  it("outlives the room, and is then all that is left of it", async () => {
    server = () => 503;
    const id = await puppet();
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    say(ann, "end", { answer: { state: null, result: { won: "ann" }, send: [["bob", "over"]], close: [["ann", 1000]] } });
    await until(() => ann.closed.length && bob.closed.length && posts.length);
    expect([ann.closed, bob.heard, bob.closed]).toEqual([[1000], ["over"], [CLOSES.over]]);
    await until(() => appOf(id).reports.at(-1)?.owes);
    const stored = await inside(id, ({ storage: { sql } }) => ["self", "game", "event", "refused"].map((table) => JSON.stringify(sql.exec(`SELECT * FROM ${table}`).toArray())).join());
    expect(stored).not.toMatch(/\b(ann|bob)\b|says|export/);
    // An old page hears that it is old, and every other one that it is over.
    const [old, late] = [await connect(id, "ann", { rules: "0" }), await connect(id, "ann")];
    await until(() => old.closed.length && late.closed.length);
    expect([old.closed, late.closed]).toEqual([[CLOSES.old], [CLOSES.over]]);
    expect([await stubOf(id).ask({}), await stubOf(id).open(opening(id, PUPPET(), {}))]).toEqual([{ none: true }, "over"]);
    server = () => 200;
    at(SECOND);
    await ring(id);
    await until(async () => await isEmpty(id));
    expect(posts).toHaveLength(2);
    expect(appOf(id).reports.at(-1)).toMatchObject({ owes: null, over: true });
    // Nothing is left, so only the ticket knows what to say. And that writes nothing.
    const last = await connect(id, "ann");
    await until(() => last.closed.length);
    expect([last.closed, await isEmpty(id), await inside(id, ({ storage }) => storage.getAlarm())]).toEqual([[4499], true, null]);
  });

  it("goes nowhere when the app has no such room any more: all of it is thrown away", async () => {
    server = () => 503;
    const id = await puppet();
    const ann = await connect(id, "ann");
    say(ann, "end", { answer: { result: 1 } });
    await until(() => appOf(id).reports.length);
    appOf(id).known = false;
    at(SECOND);
    await ring(id);
    await until(() => ann.closed.length);
    expect([ann.closed, posts.length]).toEqual([[CLOSES.over], 1]);
    await until(async () => await isEmpty(id));
  });

  it("whose way was cut by a stop counts as open until its time is over", async () => {
    const go = held();
    const id = await puppet();
    say(await connect(id, "ann"), "end", { answer: { result: 1 } });
    await until(() => posts.length);
    // As it is stored while a try is on its way, in a room that stopped there.
    const [stored] = await rows(id, "SELECT desk_json FROM game");
    expect(JSON.parse(stored!.desk_json as string)).toMatchObject({ going: start });
    go(200);
    await until(async () => (await log(id)).includes("done"));
    server = () => 200;
    await age(id, { going: start });
    await inside(id, ({ storage }) => storage.sql.exec("INSERT INTO owed VALUES (1, 1, '1', ?, 0, ?)", start, start).toArray());
    await log(id);
    await turns(25);
    expect(posts).toHaveLength(1);
    at(10 * SECOND);
    await ring(id);
    await until(() => posts.length === 2);
    expect(posts[1]!.id).toBe(posts[0]!.id);
  });

  it("whose way was cut in a room that is over goes when a player leaves for good, and then nothing is left", async () => {
    server = () => 503;
    const id = await puppet();
    say(await connect(id, "ann"), "end", { answer: { state: null, result: 1 } });
    await until(() => appOf(id).reports.at(-1)?.owes);
    await evictDurableObject(stubOf(id));
    await inside(id, ({ storage }) => storage.sql.exec("UPDATE game SET desk_json = json_patch(desk_json, ?)", JSON.stringify({ going: start })).toArray());
    at(10 * SECOND);
    expect(await stubOf(id).gone("ann")).toBe(true);
    await until(async () => await isEmpty(id));
    expect(posts).toHaveLength(1);
    expect(appOf(id).reports.at(-1)).toMatchObject({ over: true, owes: null });
  });
});

/* ---- Whoever leaves for good. ---- */

describe("a player who is deleted", () => {
  it("is told to the module, and none of their tickets works any more", async () => {
    const id = await puppet();
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    expect(await stubOf(id).gone("ann")).toBe(true);
    await until(() => ann.closed.length);
    expect([ann.closed, bob.closed, await log(id)]).toEqual([[CLOSES.over], [], ["open", "join ann", "join bob", "gone ann"]]);
    const again = await connect(id, "ann", { at: start + HOUR });
    await until(() => again.closed.length);
    expect(again.closed).toEqual([CLOSES.over]);
    expect(await stubOf(id).gone("ann")).toBe(true);
    // Somebody who never came: their ticket stops too, and the module may know them from its start.
    expect(await stubOf(id).gone("cat")).toBe(true);
    await hears(id, ["open", "join ann", "join bob", "gone ann", "gone cat"]);
    const hashes = await rows(id, "SELECT who_hash, gone FROM refused");
    expect(hashes).toHaveLength(2);
    expect(JSON.stringify(hashes)).not.toMatch(/ann|cat/);
  });

  it("while a result is on its way: first its done, then gone, and no other try", async () => {
    const go = held();
    const id = await puppet({ gone: { answer: { result: "without ann" } } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    say(ann, "end", { answer: { result: "with ann" } });
    await until(() => posts.length);
    const gone = stubOf(id).gone("ann");
    await turns(25);
    say(bob, "plays on");
    await turns(25);
    await hears(id, ["open", "join ann", "join bob", "says ann end", "says bob plays on"]);
    server = () => 200;
    go(200);
    expect(await gone).toBe(true);
    await until(() => posts.length === 2);
    expect(posts.map(({ data }) => [data.n, data.result])).toEqual([[1, "with ann"], [2, "without ann"]]);
    await until(async () => (await log(id)).length === 8);
    expect((await log(id)).slice(5)).toEqual(["done", "gone ann", "done"]);
  });

  it("while a result waits, or was made before the module heard it: that one is thrown away", async () => {
    const go = held();
    const id = await puppet({ gone: { wait: 150 } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    say(ann, "end", { answer: { result: 1 } });
    await until(() => posts.length);
    const gone = stubOf(id).gone("ann");
    await turns(25);
    say(bob, "end again", { answer: { result: 2 } });
    await log(id);
    server = () => 200;
    go(503);
    expect(await gone).toBe(true);
    at(MINUTE);
    await ring(id);
    expect([posts.length, await rows(id, "SELECT * FROM owed")]).toEqual([1, []]);
    await hears(id, ["open", "join ann", "join bob", "says ann end", "says bob end again", "gone ann"]);
  });

  it("gets no yes before the module has heard it", async () => {
    const id = await puppet({ gone: { fails: 1 } });
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    say(bob, "end", { answer: { result: null } });
    await log(id);
    expect(await stubOf(id).gone("ann")).toBe(false);
    await until(() => ann.closed.length);
    const again = await connect(id, "ann");
    await until(() => again.closed.length);
    expect(again.closed).toEqual([CLOSES.over]);
    at(SECOND);
    await ring(id);
    await hears(id, ["open", "join ann", "join bob", "says bob end", "gone ann"]);
    expect(await stubOf(id).gone("ann")).toBe(true);
    expect((await log(id)).filter((is) => is === "gone ann")).toHaveLength(1);
  });

  it("after the end drops the whole result that waits, and an empty object says yes without writing", async () => {
    server = () => 503;
    const id = await puppet();
    say(await connect(id, "ann"), "end", { answer: { state: null, result: 1 } });
    await until(() => appOf(id).reports.at(-1)?.owes);
    expect(await stubOf(id).gone("ann")).toBe(true);
    at(MINUTE);
    await ring(id);
    await until(async () => await isEmpty(id));
    expect(posts).toHaveLength(1);
    const none = newId();
    expect([await stubOf(none).gone("ann"), await stubOf(none).cut("ann", start), await stubOf(none).end(), await stubOf(none).follow({ hash: "x", code: "x", rules: null })]).toEqual([true, true, true, true]);
    expect(await isEmpty(none)).toBe(true);
  });

  it("whom the module can never hear of: the room ends, and its result goes with it", async () => {
    server = () => 503;
    const id = await puppet({ gone: { throws: true } });
    const bob = await connect(id, "bob");
    say(bob, "end", { answer: { result: 1 } });
    await until(() => appOf(id).reports.at(-1)?.owes);
    const gone = stubOf(id).gone("ann");
    await turns(50);
    at(MODULE_ROOMS.keep * SECOND);
    await ring(id);
    expect(await gone).toBe(true);
    await until(() => bob.closed.length);
    expect([bob.closed, posts.length]).toEqual([[CLOSES.over], 1]);
    await until(async () => await isEmpty(id));
  });

  it("whose tickets are only taken back: the older ones stop, and a new one works", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    await log(id);
    at(SECOND);
    expect(await stubOf(id).cut("ann", start + SECOND)).toBe(true);
    await until(() => ann.closed.length);
    const [older, newer] = [await connect(id, "ann", { at: start }), await connect(id, "ann", { at: start + SECOND })];
    await until(() => older.closed.length);
    expect(await stubOf(id).cut("ann", start + SECOND)).toBe(true); // The same word again.
    expect([ann.closed, older.closed, newer.closed]).toEqual([[1008], [1008], []]);
    await hears(id, ["open", "join ann", "away ann", "join ann"]);
  });
});

/* ---- The end, the version and the limits. ---- */

describe("a room", () => {
  it("opens once: the same word again changes nothing", async () => {
    const id = newId();
    const word = opening(id, PUPPET(), { id });
    expect(await Promise.all([stubOf(id).open(word), stubOf(id).open(word)])).toEqual(["open", "open"]);
    const ann = await connect(id, "ann");
    await log(id);
    expect(await stubOf(id).open(word)).toBe("open");
    expect([await log(id), ann.closed]).toEqual([["open", "join ann"], []]);
    const over = newId();
    expect(await stubOf(over).open(opening(over, PUPPET(), { plan: { open: { answer: { state: null } } } }))).toBe("over");
    await until(() => appOf(over).reports.length);
    expect(appOf(over).reports[0]).toMatchObject({ over: true });
    await until(async () => await isEmpty(over));
  });

  it("ends on a word of the app without a result, also in the middle of an event", async () => {
    server = () => 503;
    const id = await puppet();
    const ann = await connect(id, "ann");
    say(ann, "end", { answer: { result: 1 } });
    await until(() => appOf(id).reports.at(-1)?.owes);
    say(ann, "slow", { wait: 200, answer: { result: 2, send: [["ann", "never"]] } });
    const asked = stubOf(id).ask({});
    await turns(25);
    expect(await stubOf(id).end()).toBe(true);
    expect(await asked).toEqual({ none: true });
    await until(() => ann.closed.length);
    await turns(250);
    expect([ann.closed, ann.heard, posts.length, await isEmpty(id)]).toEqual([[CLOSES.over], [], 1, true]);
    expect(await stubOf(id).end()).toBe(true);
  });

  it("ends when the app is stopped", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    await log(id);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    at(DAY);
    await ring(id);
    await until(() => ann.closed.length);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(app.id).run();
    expect(ann.closed).toEqual([CLOSES.over]);
    await until(async () => await isEmpty(id));
  });

  it("keeps the module that it began with, whatever the app has by now", async () => {
    const id = await puppet();
    const other = await puppet({}, {}, PUPPET("2"));
    const ann = await connect(id, "ann");
    await evictDurableObject(stubOf(id));
    say(ann, "on");
    await hears(id, ["open", "join ann", "says ann on"]);
    const [old, page] = [await connect(other, "ann"), await connect(other, "ann", { rules: "2" })];
    await until(() => old.closed.length);
    expect([old.closed, page.closed]).toEqual([[CLOSES.old], []]);
  });

  it("goes on with a newer module when it is told to, and older pages close", async () => {
    const id = await puppet();
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob", { rules: "1" })];
    await log(id);
    const next = PUPPET("2");
    const module = { hash: hashOfCode(next), code: next, rules: "2" };
    expect([await stubOf(id).follow(module), await stubOf(id).follow(module)]).toEqual([true, true]);
    await until(() => ann.closed.length && bob.closed.length);
    expect([ann.closed, bob.closed]).toEqual([[CLOSES.old], [CLOSES.old]]);
    const [old, page] = [await connect(id, "ann"), await connect(id, "ann", { rules: "2" })];
    await until(() => old.closed.length);
    expect([old.closed, page.closed, await log(id)]).toEqual([[CLOSES.old], [], ["open", "join ann", "join bob", "away ann", "away bob", "join ann"]]);
    expect((await rows(id, "SELECT hash, rules FROM self"))[0]).toEqual({ hash: module.hash, rules: "2" });
    // The same rules in a newer file close nothing.
    const same = `${next}\n`;
    await stubOf(id).follow({ hash: hashOfCode(same), code: same, rules: "2" });
    say(page, "on");
    expect((await log(id)).at(-1)).toBe("says ann on");
  });

  it("hears each player when one of them sends more than the module can take", async () => {
    const id = await puppet();
    const [ann, bob] = [await connect(id, "ann"), await connect(id, "bob")];
    await log(id);
    say(ann, "slow", { wait: 300 });
    await turns(25);
    for (let i = 0; i < 60; i++) say(ann, i);
    say(bob, "mine");
    await until(() => ann.closed.length);
    expect([ann.closed, bob.closed]).toEqual([[1011], []]); // The first one too many closes it.
    const heard = await log(id);
    expect(heard.filter((one) => one.startsWith("says ann")).slice(1)).toEqual(Array.from({ length: MODULE_ROOMS.waiting.each }, (_, i) => `says ann ${i}`));
    expect(heard).toContain("says bob mine");
  });

  it("holds so many messages of all players, and no more", async () => {
    const id = await puppet();
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => connect(id, `p${i}`)));
    await log(id);
    say(all[0]!, "slow", { wait: 500 });
    await turns(25);
    for (const one of all) for (let i = 0; i < MODULE_ROOMS.waiting.each; i++) say(one, i);
    await until(() => all.some(({ closed }) => closed.length));
    await turns(100);
    expect((await log(id)).filter((one) => one.startsWith("says"))).toHaveLength(1 + MODULE_ROOMS.waiting.all);
    expect(all.flatMap(({ closed }) => closed).every((code) => code === 1011)).toBe(true);
  });

  it("has an end by its events, by its timers with nobody there, by quiet days and by its age", async () => {
    const ends = async (change: object, last: (id: string, line: Line) => Promise<unknown>, alone = false) => {
      at(0);
      const id = await puppet({ timer: { answer: { timer: 0 } } });
      const ann = await connect(id, "ann", { does: { answer: { timer: 0 } } });
      await log(id);
      if (alone) ann.socket.close(), await until(async () => (await log(id)).includes("away ann"));
      await age(id, change);
      await last(id, ann);
      await until(async () => await isEmpty(id));
      if (!alone) expect(ann.closed).toEqual([CLOSES.over]);
      expect(appOf(id).reports.at(-1)).toMatchObject({ over: true });
    };
    await ends({ events: MODULE_ROOMS.events - 1 }, async (_, ann) => say(ann, "last"));
    await ends({ alone: MODULE_ROOMS.alone - 1 }, ring, true);
    await ends({ timer: null }, async (id) => (at(MODULE_ROOMS.quiet * DAY), await ring(id)));
    await ends({ timer: null, said: start + 29 * DAY }, async (id) => (at(MODULE_ROOMS.days * DAY), await ring(id)));
  });

  it("does not count timers as alone while somebody is there", async () => {
    const id = await puppet({ timer: { answer: { timer: 0 } } });
    const ann = await connect(id, "ann", { does: { answer: { timer: 0 } } });
    await age(id, { alone: MODULE_ROOMS.alone - 1 });
    await ring(id);
    expect([(await log(id)).at(-1), ann.closed]).toEqual(["timer", []]);
  });

  it("tells the app what it used, and writes no state that did not change", async () => {
    const id = await puppet({}, {}, 'export const room = (event, state) => ({ state: state ?? 1 });');
    const line = await connect(id, "ann", { rules: null });
    await stubOf(id).ask(1);
    const written = async () => (JSON.parse((await rows(id, "SELECT desk_json FROM game"))[0]!.desk_json as string) as { events: number }).events;
    const before = await written();
    for (let i = 0; i < 9; i++) line.socket.send("1"); // The tenth would store how many there were.
    await turns(50);
    await stubOf(id).ask(1);
    expect(await written()).toBe(before);
    at(DAY);
    await ring(id);
    await until(() => appOf(id).reports.length);
    expect(appOf(id).reports[0]).toMatchObject({ owes: null, fault: null, over: false, rows: expect.any(Number), requests: expect.any(Number), busy: expect.any(Number) });
    expect(appOf(id).reports[0]!.requests).toBeLessThan(6); // 20 messages are one, and a question to the module is none.
    expect(line.closed).toEqual([]);
  });
});

describe("a room that sleeps after each move", () => {
  it("still tells what it wrote", async () => {
    const id = await puppet();
    const ann = await connect(id, "ann");
    await log(id);
    const used = async () => JSON.parse((await rows(id, "SELECT desk_json FROM game"))[0]!.desk_json as string).rows as number;
    const before = await used();
    for (let i = 0; i < 5; i++) {
      say(ann, i);
      await until(async () => (await log(id)).length === 3 + i);
      await evictDurableObject(stubOf(id));
    }
    expect((await used()) - before).toBeGreaterThanOrEqual(5);
  });
});

/* ---- A whole game. ---- */

describe("a small game", () => {
  const PLAYERS = ["ann", "bob"];
  const table = async () => {
    const id = newId();
    expect(await stubOf(id).open(opening(id, GUESS(), { players: PLAYERS, number: 4 }))).toBe("open");
    return id;
  };
  const sit = (id: string, who: string) => connect(id, who, { rules: "7" });
  const send = (line: Line, what: object) => line.socket.send(JSON.stringify(what));
  const seen = (line: Line) => line.heard.at(-1);

  it("goes from the first guess to a result, and a rematch that ends by the clock", async () => {
    const id = await table();
    const [ann, bob] = [await sit(id, "ann"), await sit(id, "bob")];
    await until(() => seen(bob)?.turn === "ann");
    const guest = await sit(id, "cat");
    await until(() => guest.closed.length);
    expect([guest.closed, guest.heard]).toEqual([[4001], []]);
    send(ann, { guess: 1 });
    await until(() => seen(bob).turn === "bob");
    send(bob, { guess: 4 });
    await until(() => seen(ann).won === "bob" && posts.length);
    expect(posts[0]!.data).toMatchObject({ n: 1, result: { won: "bob" } });
    send(ann, { again: true });
    send(bob, { again: true });
    await until(() => seen(ann).turn === "ann");
    // Bob loses his line and comes back. Ann runs out of time, a moment after his line did.
    bob.socket.close();
    await turns(25);
    const back = await sit(id, "bob");
    await until(() => seen(back)?.turn === "ann");
    at(30 * SECOND);
    await ring(id);
    await until(() => seen(back).won === "bob" && posts.length === 2);
    expect(posts[1]!.data).toMatchObject({ n: 2, result: { won: "bob", at: start + 30 * SECOND } });
  });

  it("counts a guess in the last millisecond, and none after it", async () => {
    const id = await table();
    const [ann, bob] = [await sit(id, "ann"), await sit(id, "bob")];
    await until(() => seen(bob)?.turn === "ann");
    at(30 * SECOND - 1);
    send(ann, { guess: 1 });
    await until(() => seen(bob).turn === "bob");
    at(60 * SECOND - 1);
    send(bob, { guess: 4 });
    await turns(25);
    await ring(id);
    await until(() => seen(bob).won);
    expect([seen(bob).won, seen(bob).tries]).toEqual(["ann", [1]]);
  });

  it("with a newer module: a room that waits goes on, and a match in play ends without a result", async () => {
    const [waiting, playing] = [await table(), await table()];
    const alone = await sit(waiting, "ann");
    const [ann, bob] = [await sit(playing, "ann"), await sit(playing, "bob")];
    await until(() => seen(bob)?.turn && seen(alone));
    const code = GUESS("8");
    for (const id of [waiting, playing]) expect(await stubOf(id).follow({ hash: hashOfCode(code), code, rules: "8" })).toBe(true);
    await until(() => [alone, ann, bob].every(({ closed }) => closed.length));
    expect([alone, ann, bob].map(({ closed }) => closed[0])).toEqual([CLOSES.old, CLOSES.old, CLOSES.old]);
    await until(async () => await isEmpty(playing));
    expect(posts).toEqual([]);
    const [one, other] = [await connect(waiting, "ann", { rules: "8" }), await connect(waiting, "bob", { rules: "8" })];
    await until(() => seen(other)?.turn === "ann");
    send(one, { guess: 4 });
    await until(() => posts.length);
    expect(posts[0]!.data.result).toMatchObject({ won: "ann" });
  });

  it("lets a player leave, and tells the other when one is deleted", async () => {
    const id = await table();
    const [ann, bob] = [await sit(id, "ann"), await sit(id, "bob")];
    await until(() => seen(bob)?.turn);
    send(ann, { leave: true });
    await until(() => ann.closed.length);
    expect(ann.closed).toEqual([1000]);
    expect(await stubOf(id).gone("ann")).toBe(true);
    await until(() => bob.closed.length);
    expect([seen(bob), bob.closed]).toEqual([{ left: true }, [CLOSES.over]]);
    await until(async () => await isEmpty(id));
  });
});
