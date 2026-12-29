import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import type { Event } from "../worker/module-room-shapes";
import { MODULE, MODULE_ROOMS, RULES } from "../worker/numbers";
import { hashOfCode } from "../worker/app-object/rules-module";
import { type Module, askModule, askModuleToLeave, askRoom, isModuleThere, moduleId, whatItCan } from "../worker/rules-module";
import type { Json } from "../worker/schemas";

/* A module of the developer in a Worker of its own: worker/rules-module.ts. No test has a loop without an end: the runtime here does not stop one, and Cloudflare does. */

afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const TURN = { state: { a: 1 }, view: 1, turn: { n: 1, seats: [0] } };
const RESULT = { view: 1, result: [{ seat: 0, place: 1 }] };
const of = (code: string, app = "app"): Module => ({ app, hash: hashOfCode(code), code: () => code });
const says = (body: string) => of(`export default (question) => { ${body} }`);
const gives = (value: string) => askModule(env, says(`return ${value};`), { step: 1 });
const wrong = (because: string) => ({ because, status: null });

it("gets the question of a server, and gives its answers", async () => {
  for (const said of [TURN, { ...TURN, view: undefined, views: { 0: null, 1: [2] } }, RESULT, { no: "not_a_word" }, { void: "old_rules" }]) expect(await gives(JSON.stringify(said))).toEqual({ answer: JSON.parse(JSON.stringify(said)) });
  const asks = says("return { state: question, view: 1, turn: { n: 0, seats: [] } };");
  expect(await askModule(env, asks, { room: "one", state: { left: 7 } })).toMatchObject({ answer: { state: { type: "room.move", room: "one", state: { left: 7 } } } });
  expect(await askModule(env, of(`export default async () => { await 0; return ${JSON.stringify(RESULT)}; }`), {})).toEqual({ answer: RESULT });
  expect(await askModuleToLeave(env, says('return question.type === "room.stand_in" && question.data.ok ? { ok: true, card: { size: 3 } } : { no: "bad" };'), { data: { ok: 1 } })).toEqual({ answer: { ok: true, card: { size: 3 } } });
  expect(await askModuleToLeave(env, says("return { ok: 7 };"), {})).toEqual(wrong("ok"));
});

it("says what was wrong, and never what was in it", async () => {
  const log = (["log", "warn", "error", "info"] as const).map((level) => vi.spyOn(console, level));
  expect(await askModule(env, says('throw new Error("swordfish");'), {})).toEqual(wrong("threw"));
  expect(await askModule(env, of('export default () => Promise.reject("swordfish")'), {})).toEqual(wrong("threw"));
  expect(await gives("{ state: 1n }")).toEqual(wrong("threw"));
  expect(await gives("undefined")).toEqual(wrong("not_json"));
  expect(await gives("7")).toEqual(wrong("not_json"));
  expect(await gives("() => 'swordfish'")).toEqual(wrong("not_json"));
  expect(await gives("{ ...{ state: 1, view: 1 }, turn: { n: 1, seats: ['swordfish'] } }")).toEqual(wrong("turn.seats.0"));
  // Another text than the one of our own code, and something that is no text.
  expect(await askModule(env, of('JSON.stringify = () => "{"; export default () => 1'), {})).toEqual(wrong("not_json"));
  expect(await askModule(env, of('JSON.stringify = () => ({ view: 1 }); export default () => 1'), {})).toEqual(wrong("threw"));
  expect(log.flatMap(({ mock }) => mock.calls).join()).not.toContain("swordfish");
});

it("has a size for each part of an answer, and a larger state than a server", async () => {
  const text = (bytes: number) => `"x".repeat(${bytes - 2})`; // With its quotes it has this size.
  expect(MODULE.bytes.state).toBeGreaterThan(RULES.bytes.state);
  expect(await gives(`{ state: ${text(MODULE.bytes.state)}, view: ${text(MODULE.bytes.view)}, turn: { n: 1, seats: [] } }`)).toHaveProperty("answer");
  expect(await gives(`{ state: ${text(MODULE.bytes.state + 1)}, view: 1, turn: { n: 1, seats: [] } }`)).toEqual(wrong("state"));
  expect(await gives(`{ state: 1, view: ${text(MODULE.bytes.view + 1)}, turn: { n: 1, seats: [] } }`)).toEqual(wrong("view"));
  const views = (each: number) => `Object.fromEntries(Array.from({ length: 16 }, (_, seat) => [seat, ${text(each)}]))`;
  expect(await gives(`{ state: ${text(MODULE.bytes.state)}, views: ${views(4000)}, turn: { n: 1, seats: [] } }`)).toHaveProperty("answer");
  expect(await gives(`{ state: 1, views: ${views(MODULE.bytes.view)}, turn: { n: 1, seats: [] } }`)).toEqual(wrong("too_large"));
  expect(await gives(`{ state: ${text(1_000_000)}, view: 1, turn: { n: 1, seats: [] } }`)).toEqual(wrong("too_large"));
});

it("asks for the code again after it could not be read once", async () => {
  const good = of("export default () => ({ void: 'fine' });", "lost");
  const lost = { ...good, code: () => Promise.reject(new Error("Network connection lost.")) };
  expect([await isModuleThere(env, lost), await askModule(env, lost, {})]).toEqual([false, wrong("no_answer")]);
  expect(await askModule(env, good, {})).toEqual({ answer: { void: "fine" } });
  expect(await isModuleThere(env, lost)).toBe(true); // It is loaded by now.
});

it("does not wait for ever", async () => {
  expect(await askModule(env, says("return new Promise(() => {});"), {})).toEqual(wrong("no_answer")); // The runtime ends this one.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const slow = askModule(env, says("return new Promise((done) => setTimeout(done, 1500, { void: 'late' }));"), {});
  await vi.advanceTimersByTimeAsync(MODULE.seconds * 1000);
  expect(await slow).toEqual(wrong("no_answer"));
  expect(vi.getTimerCount()).toBe(0);
});

it("tells a module that runs from one that does not", async () => {
  expect(await isModuleThere(env, says("throw 1;"))).toBe(true);
  for (const code of ["", "export default 7", "export const judge = () => 1", "export default (", "throw new Error('swordfish')", 'import "./other.js"; export default () => 1']) {
    expect(await isModuleThere(env, of(code)), code).toBe(false);
    expect(await askModule(env, of(code), {}), code).toEqual(wrong(["", "export default 7", "export const judge = () => 1"].includes(code) ? "threw" : "no_answer"));
  }
  expect(await isModuleThere({ ...env, LOADER: undefined }, says("return 1;"))).toBe(false);
  expect(await askModule({ ...env, LOADER: undefined }, says("return 1;"), {})).toEqual(wrong("no_answer"));
  expect(await isModuleThere(env, { ...says("return 2;"), code: () => Promise.reject(new Error("gone")) })).toBe(false);
});

it("reaches nothing: no network, no cache, no binding and no secret", async () => {
  const seen = await askModule(env, of(`import { env } from "cloudflare:workers";
    import { connect } from "cloudflare:sockets";
    const tries = async (run) => { try { return String(await run()); } catch { return "refused"; } };
    export default async () => ({ no_: 1, state: { env: Object.keys(env), process: Object.keys(globalThis.process?.env ?? {}), caches: typeof caches,
      fetch: await tries(() => fetch("https://example.com")), socket: await tries(async () => (await connect("example.com:443").opened, "open")), code: await tries(() => new Function("return 1")()) }, view: 1, turn: { n: 1, seats: [] } })`), {});
  expect(seen).toMatchObject({ answer: { state: { env: [], process: [], caches: "undefined", fetch: "refused", socket: "refused", code: "refused" } } });
});

it("shares nothing between two apps with the same code, and a new code is a new module", async () => {
  const code = "let n = 0; export default () => ({ state: ++n, view: 1, turn: { n: 1, seats: [] } })";
  const [one, other] = [of(code, "one"), of(code, "other")];
  expect(moduleId("one", one.hash)).not.toBe(moduleId("other", one.hash));
  let loads = 0;
  const counted = { ...one, code: () => (loads++, code) };
  expect(await askModule(env, counted, {})).toMatchObject({ answer: { state: 1 } });
  expect(await askModule(env, counted, {})).toMatchObject({ answer: { state: 2 } });
  expect(loads).toBe(1);
  expect(await askModule(env, other, {})).toMatchObject({ answer: { state: 1 } });
  expect(await askModule(env, of(`${code} `, "one"), {})).toMatchObject({ answer: { state: 1 } });
});

/* ---- A room that the module runs: its export `room`. ---- */

const runs = (body: string) => of(`export function room(event, state, now) { ${body} }`);
const TIMER: Event = { is: "timer" };
const tells = (body: string, event: Event = TIMER, state: Json = { a: 1 }) => askRoom(env, runs(body), { event, state, now: 1234 });

it("runs a room: gets the event, the state and the moment, and gives its answer", async () => {
  expect(await tells("return { state: { event, state, now } };", { is: "says", who: "ann", what: { n: 1 } })).toEqual({ answer: { state: { event: { is: "says", who: "ann", what: { n: 1 } }, state: { a: 1 }, now: 1234 } } });
  const all = { state: null, send: [["ann", { x: 1 }], ["bob", null]], close: [["ann", 1000], ["bob", 3000], ["cat", 4999]], timer: 12.5, result: { won: "ann" } };
  expect(await tells(`return ${JSON.stringify(all)};`)).toEqual({ answer: all });
  // It passes as JSON: what JSON does not have becomes null or is left out. Whatever we do not know is left out too.
  expect(await tells("return { state: { a: Infinity, b: undefined }, timer: NaN, result: undefined, more: 1 };")).toEqual({ answer: { state: { a: null }, timer: null } });
  expect(await askRoom(env, of("export const room = async (event, state) => { await 0; return { state }; }"), { event: TIMER, state: 5, now: 0 })).toEqual({ answer: { state: 5 } });
  expect(await whatItCan(env, of('export const rules = "7"; export const room = () => ({ state: 1 });'))).toEqual({ judge: false, room: true, rules: "7" });
});

it("takes one wrong field of a room as a wrong answer, and names it", async () => {
  const wrong = async (value: string) => ((await tells(`return ${value};`)) as { because: string }).because;
  for (const [value, because] of [
    ["undefined", "not_json"], ["7", "not_json"], ["{}", "state"], ["{ state: undefined }", "state"], ["{ state: 1n }", "threw"],
    ['{ state: 1, send: "ann" }', "send"], ['{ state: 1, send: [["ann"]] }', "send.0"], ["{ state: 1, send: [[7, 1]] }", "send.0.0"], ['{ state: 1, send: [["ann", 1, 2]] }', "send.0"], ["{ state: 1, send: null }", "send"],
    ...[999, 1001, 1008, 2999, 5000, "'over'", 4000.5].map((code) => [`{ state: 1, close: [["ann", 1000], ["bob", ${code}]] }`, "close.1.1"]),
    ['{ state: 1, timer: "soon" }', "timer"], ["{ state: 1, timer: true }", "timer"],
  ] as const) expect([value, await wrong(value!)]).toEqual([value, expect.stringContaining(because!)]);
  expect(await tells("throw 1;")).toEqual({ because: "threw" });
  expect(await askRoom(env, says("return 1;"), { event: TIMER, state: null, now: 0 })).toEqual({ because: "threw" }); // It can only judge.
  expect(await askRoom(env, of("export const room = ("), { event: TIMER, state: null, now: 0 })).toEqual({ because: "no_answer" });
  expect(await askRoom({ ...env, LOADER: undefined }, runs("return { state: 1 };"), { event: TIMER, state: null, now: 0 })).toEqual({ because: "no_answer" });
  expect(await askRoom(env, of(`JSON.stringify = () => "[".repeat(150000); export const room = () => 1`), { event: TIMER, state: null, now: 0 })).toEqual({ because: "not_json" });
  expect(await askRoom(env, of(`JSON.stringify = () => '{"state":' + "[".repeat(60000) + "]".repeat(60000) + "}"; export const room = () => 1`), { event: TIMER, state: null, now: 0 })).toHaveProperty("answer"); // Deep, but whole.
});

it("has a size for the state of a room, for the rest of an answer and for a reply", async () => {
  const text = (bytes: number) => `"x".repeat(${bytes - 2})`;
  const rest = MODULE.bytes.answer - '{"result":}'.length;
  expect(await tells(`return { state: ${text(MODULE.bytes.state)}, result: ${text(rest - 100)} };`)).toHaveProperty("answer");
  expect(await tells(`return { state: ${text(MODULE.bytes.state + 1)} };`)).toEqual({ because: "state" });
  expect(await tells(`return { state: 1, result: ${text(rest)} };`)).toHaveProperty("answer");
  expect(await tells(`return { state: 1, result: ${text(rest + 1)} };`)).toEqual({ because: "too_large" });
  expect(await tells(`return { state: ${text(1_000_000)} };`)).toEqual({ because: "too_large" });
  const asks: Event = { is: "asks", what: 1 };
  expect(await tells(`return { reply: ${text(MODULE_ROOMS.reply)} };`, asks)).toHaveProperty("answer.reply");
  expect(await tells(`return { reply: ${text(MODULE_ROOMS.reply + 1)} };`, asks)).toEqual({ because: "reply" });
});

it("reads only the reply to a question", async () => {
  const asks: Event = { is: "asks", what: { left: true } };
  expect(await tells('return { state: 7, send: "junk", timer: "junk", reply: event.what };', asks)).toEqual({ answer: { state: null, reply: { left: true } } });
  expect(await tells("return {};", asks)).toEqual({ answer: { state: null, reply: null } });
  expect(await tells("return 7;", asks)).toEqual({ because: "not_json" });
});

it("says that a room waited too long, and throws the late answer away", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const slow = askRoom(env, of("export const room = () => new Promise((done) => setTimeout(done, 1500, { state: 1 }));"), { event: TIMER, state: null, now: 0 });
  await vi.advanceTimersByTimeAsync(MODULE.seconds * 1000);
  expect(await slow).toEqual({ because: "no_answer", late: true });
  expect(vi.getTimerCount()).toBe(0);
});
