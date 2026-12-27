import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import type { App } from "../worker/apps";
import { SITE, liveApp, madeStudio, worker } from "./agent";
import { LADDERS, LOTS } from "./rooms";

/* The calls about what players leave behind, through the whole Worker: worker/calls/stand-ins.ts and `askToLeave` in worker/ask-rules.ts. */

const HOOK = "https://rules.example/hook";
const RAID = { key: "raid", title: "Raid", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 86_400, away_seconds: null, referee: "rules", stand_ins: { from: "everyone" } };
let game: { app: App; key: string; secret: string };
let made = 0;
let said: (asked: any) => Response | object;
const heard: { asked: any; init: RequestInit }[] = [];
beforeEach(async () => {
  heard.length = 0;
  said = () => ({ ok: true });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (!String(input).startsWith("https://rules.example/")) return real(input as RequestInfo, init);
    const asked = JSON.parse(String(init!.body));
    if (asked.type === "room.check") return new Response(null, { status: 204 });
    heard.push({ asked, init: init! });
    const answer = said(asked);
    return answer instanceof Response ? answer : Response.json(answer);
  });
  const workspace = `stand-ins-api-${++made}`;
  await madeStudio(workspace);
  game = await liveApp({ user: `owner of ${workspace}`, workspace, role: "owner" }, { name: "Raiders" });
  expect((await server("POST", "/setup", { ...LADDERS, rooms: [RAID] })).body).toMatchObject({ saved: true });
  await runInDurableObject(appObject(env, game.app), (object) => object.saveWebhook({ url: HOOK, events: ["room.move"], off: false }, LOTS));
});
afterEach(() => vi.restoreAllMocks());
const call = async (path: string, method: string, secret: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const server = (method: string, path: string, body?: unknown) => call(path, method, game.secret, body);
const guest = async () => (await call(`/public/${game.key}/players`, "POST", "", {})).body as { player: string; secret: string };
const inGame = ({ secret }: { secret: string }, method: string, path: string, body?: unknown, headers?: Record<string, string>) => call(`/public/${game.key}${path}`, method, secret, body, headers);
const AT = "/stand-ins/raid";

it("asks the developer's server before it saves, and takes what that answers", async () => {
  const ann = await guest();
  expect(await inGame(ann, "PUT", AT, { data: { units: [1] }, card: { level: 2 } })).toMatchObject({ status: 400, body: { error: "bad_request" } }); // Without a yes.
  expect(heard).toEqual([]);
  expect(await inGame(ann, "PUT", AT, { yes: true, data: { units: [1] }, card: { level: 2 } })).toMatchObject({ status: 200, body: { played: 0, won: 0, rating: 1000 } });
  expect(heard[0]!.asked).toEqual({ type: "room.stand_in", kind: "raid", now: expect.any(Number), data: { units: [1] }, card: { level: 2 } });
  expect(new Headers(heard[0]!.init.headers).get("ScoreRoost-Signature")).toBeTruthy();
  expect(JSON.stringify(heard[0]!.asked)).not.toContain(ann.player);
  said = () => ({ ok: true, data: { units: [1], checked: true }, card: { level: 3, title: "Knights" } });
  expect((await inGame(ann, "PUT", AT, { yes: true, data: { units: [9] } })).status).toBe(200);
  const bob = await guest();
  const list = (await inGame(bob, "GET", AT)).body;
  expect(list.stand_ins).toMatchObject([{ house: false, card: { level: 3, title: "Knights" } }]);
  expect(JSON.stringify(list)).not.toContain("checked");
  expect(JSON.stringify(list)).not.toContain(ann.player);
});

it("saves nothing after a no or a bad answer, and says which", async () => {
  const ann = await guest();
  const put = () => inGame(ann, "PUT", AT, { yes: true, data: { units: [1] } });
  said = () => ({ no: "too_strong" });
  expect(await put()).toMatchObject({ status: 409, body: { error: "stand_in_refused", because: "too_strong" } });
  for (const answer of [{}, { ok: true, data: "x" }, new Response("no", { status: 500 }), new Response("<p>"), { ok: true, data: { x: "y".repeat(9000) } }]) {
    said = () => (answer instanceof Response ? answer.clone() : answer);
    expect(await put()).toMatchObject({ status: 503, body: { error: "rules_silent" } });
  }
  expect((await inGame(ann, "GET", AT)).body.mine).toBeNull();
});

it("begins one match for one key, gives no list to somebody without a secret, and is taken back", async () => {
  const [ann, bob] = [await guest(), await guest()];
  await inGame(ann, "PUT", AT, { yes: true, data: { units: [1] } });
  const [{ id }] = (await inGame(bob, "GET", AT)).body.stand_ins;
  const begin = () => inGame(bob, "POST", "/rooms/against", { kind: "raid", stand_in: id }, { "Idempotency-Key": "one" });
  const first = await begin();
  expect(first).toMatchObject({ status: 200, body: { room: expect.stringMatching(/^[0-9a-f]{32}$/), kind: "raid", seat: 0 } });
  expect((await begin()).body).toEqual({ ...first.body, duplicate: true });
  expect((await inGame({ secret: "x" }, "GET", AT)).status).toBe(401);
  expect((await inGame(ann, "DELETE", AT)).body).toEqual({ removed: true });
  expect((await inGame(bob, "GET", AT)).body.stand_ins).toEqual([]);
});

it("takes one from the developer's server without a question, and keeps their own ones", async () => {
  expect((await server("PUT", "/players/cid/stand-ins/raid", { yes: true, data: { units: [5] }, card: { title: "Archers" } })).status).toBe(404);
  await runInDurableObject(appObject(env, game.app), ({ store }) => store.all("INSERT INTO player (external_id, handle, created) VALUES ('cid', 'hcid00000000', 1)"));
  expect((await server("PUT", "/players/cid/stand-ins/raid", { yes: true, data: { units: [5] }, card: { title: "Archers" } })).status).toBe(200);
  expect((await server("DELETE", "/players/cid/stand-ins/raid")).body).toEqual({ removed: true });
  expect(await server("PUT", "/stand-ins/raid/golem", { data: { units: [3] }, card: { title: "Golem" }, rating: 900 })).toMatchObject({ status: 200, body: { rating: 900 } });
  expect((await server("GET", "/stand-ins/raid")).body.house).toMatchObject([{ name: "golem", data: { units: [3] } }]);
  expect(await server("PUT", "/stand-ins/raid/not%20a%20name", { data: {} })).toMatchObject({ status: 400 });
  expect((await server("DELETE", "/stand-ins/raid/golem")).body).toEqual({ removed: true });
  expect(heard).toEqual([]);
});
