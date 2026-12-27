import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { askRules, isThere } from "../worker/ask-rules";
import { RULES } from "../worker/numbers";
import { secretOf, signature } from "../worker/webhooks";

/* The signed question to the developer's server, and what we take as an answer: worker/ask-rules.ts. */

afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const HOOK = { id: "judge", url: "https://rules.example/hook", version: 3, changed: null, oldest: null };
const fetched = (answer: () => Response | Promise<Response>) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer());
const ask = async (answer: unknown) => {
  fetched(() => (answer instanceof Response ? answer : Response.json(answer)));
  return askRules(env, "app", HOOK, { step: 1 }, 5);
};
const TURN = { state: { a: 1 }, view: 1, turn: { n: 1, seats: [0] } };
const RESULT = { view: 1, result: [{ seat: 0, place: 1 }] };
const text = (bytes: number) => "x".repeat(bytes - 2); // With its quotes it has this size.
const deep = (levels: number) => `${"[".repeat(levels)}${"]".repeat(levels)}`;

it("signs the question, follows no redirect and waits only so long", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
  const limit = vi.spyOn(AbortSignal, "timeout");
  const call = fetched(() => Response.json(TURN));
  expect(await askRules(env, "app", HOOK, { step: 4 }, 7)).toEqual({ answer: TURN });
  const [url, init] = call.mock.calls[0]!;
  const body = '{"type":"room.move","step":4}';
  expect([url, init]).toEqual([HOOK.url, { method: "POST", redirect: "manual", body, signal: limit.mock.results[0]!.value, headers: { "Content-Type": "application/json", "User-Agent": "ScoreRoost-Webhooks", "ScoreRoost-Signature": signature([secretOf(env, "app", "judge", 3)], body, Date.now()) } }]);
  expect(limit).toHaveBeenCalledExactlyOnceWith(7000);
  // An address that no webhook can have is never called.
  call.mockClear();
  expect(await askRules(env, "app", { ...HOOK, url: "http://127.0.0.1/" }, {}, 5)).toEqual({ because: "no_answer", status: null });
  expect(call).not.toHaveBeenCalled();
});

it("takes the four answers, and only the fields that it knows", async () => {
  for (const said of [TURN, { ...TURN, view: undefined, views: { 0: null, 1: [2] }, turn: { n: 0, seats: [], seconds: RULES.turn.most } }, RESULT, { no: "not_a_word" }, { void: "old_rules" }]) expect(await ask(said)).toEqual({ answer: JSON.parse(JSON.stringify(said)) });
  expect(await ask({ no: "x", more: 1 })).toEqual({ answer: { no: "x" } });
  // Up to the last byte, and a sign can have more than one.
  expect(await ask({ ...TURN, state: text(RULES.bytes.state), view: text(RULES.bytes.view) })).toHaveProperty("answer");
  expect(await ask({ ...TURN, state: "é".repeat(RULES.bytes.state / 2) })).toEqual({ because: "state", status: 200 });
});

it("says which field was wrong, and never what was in it", async () => {
  const wrong: [string, unknown][] = [
    ["state", { ...TURN, state: undefined }], ["state", { ...TURN, state: null }], ["state", { ...TURN, state: text(RULES.bytes.state + 1) }],
    ["view", { ...TURN, view: text(RULES.bytes.view + 1) }], ["views", { ...TURN, view: undefined, views: { 0: 1, 1: text(RULES.bytes.view + 1) } }], ["view", { ...RESULT, view: text(RULES.bytes.view + 1) }],
    ["turn", { ...TURN, turn: undefined }], ["state", {}], ["turn", []], ["turn.n", { ...TURN, turn: { n: 1.5, seats: [] } }], ["turn.n", { ...TURN, turn: { n: -1, seats: [] } }],
    ["turn.seats", { ...TURN, turn: { n: 1, seats: [0, 0] } }], ["turn.seats.0", { ...TURN, turn: { n: 1, seats: ["swordfish"] } }],
    ["turn.seconds", { ...TURN, turn: { n: 1, seats: [], seconds: 0 } }], ["turn.seconds", { ...TURN, turn: { n: 1, seats: [], seconds: RULES.turn.most + 1 } }],
    ["result", { ...RESULT, result: [] }], ["result", { ...RESULT, result: [{ seat: 0, place: 1 }, { seat: 0, place: 2 }] }], ["result.0.place", { ...RESULT, result: [{ seat: 0 }] }],
    ["no", { no: "Not a word" }], ["no", { no: "x".repeat(33) }], ["void", { void: 7 }], ["views", { ...TURN, view: undefined, views: "swordfish" }],
  ];
  for (const [because, said] of wrong) expect(await ask(said), JSON.stringify(said).slice(0, 80)).toEqual({ because, status: 200 });
});

it("reads no more than an answer can have, and only JSON", async () => {
  const like = (body: BodyInit | null, status = 200) => new Response(body, { status });
  for (const body of ["", "no", "7", "null", '"text"', "{"]) expect(await ask(like(body)), body.slice(0, 20)).toEqual({ because: "not_json", status: 200 });
  // Too deep to be read again is not a crash, whichever of the two it is called.
  expect(await ask(like(`{"state":${deep(60_000)},"view":1,"turn":{"n":1,"seats":[]}}`))).toMatchObject({ because: expect.stringMatching(/^(state|not_json)$/) });
  for (const status of [201, 302, 404, 500]) expect(await ask(like(JSON.stringify(TURN), status))).toEqual({ because: "status", status });
  expect(await ask(like(null, 204))).toEqual({ because: "status", status: 204 });
  // A body without an end: it is left as soon as it is too large.
  let [sent, left] = [0, false];
  const endless = new ReadableStream<Uint8Array>({ pull: (to) => (sent++, to.enqueue(new Uint8Array(65_536))), cancel: () => void (left = true) });
  expect(await ask(like(endless))).toEqual({ because: "too_large", status: 200 });
  expect([sent < 6, left]).toEqual([true, true]);
  // One that stops half way, as it does when the time is over.
  expect(await ask(like(new ReadableStream({ start: (to) => to.enqueue(new Uint8Array(3)), pull: (to) => to.error(new Error("time")) })))).toEqual({ because: "no_answer", status: 200 });
  fetched(() => Promise.reject(new Error("time")));
  expect(await askRules(env, "app", HOOK, {}, 5)).toEqual({ because: "no_answer", status: null });
});

it("tells a server that is there from one that is not", async () => {
  const call = fetched(() => new Response("anything", { status: 202 }));
  expect(await isThere(env, "app", HOOK)).toBe(true);
  expect(call.mock.calls[0]![1]!.body).toBe('{"type":"room.check"}');
  for (const status of [302, 404, 500]) {
    fetched(() => new Response(null, { status }));
    expect(await isThere(env, "app", HOOK)).toBe(false);
  }
  fetched(() => Promise.reject(new Error("down")));
  expect(await isThere(env, "app", HOOK)).toBe(false);
});
