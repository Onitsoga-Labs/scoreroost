import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { MODULE, RULES } from "../worker/numbers";
import { hashOfCode } from "../worker/app-object/rules-module";
import { type Module, askModule, askModuleToLeave, isModuleThere, moduleId } from "../worker/rules-module";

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
    expect(await askModule(env, of(code), {}), code).toEqual(wrong(code === "export default 7" ? "threw" : "no_answer"));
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
