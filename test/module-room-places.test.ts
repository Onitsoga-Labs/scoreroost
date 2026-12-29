import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { MODULE_ROOM_GAME } from "../worker/guide";
import { moduleRoom } from "../worker/live";
import type { RoomPlace } from "../worker/module-room-shapes";
import { ticketIn } from "../worker/module-ticket";
import { SITE, liveApp, madeStudio, worker } from "./agent";
import { until } from "./wait";

/* Where a module room stands: worker/live.ts. The runtime of the tests has no places, so this looks at how each room is asked for, in the way of a real build. The app, the room, the module and the calls are the real ones. All names are made up. */

/** Each time an object was asked for: in which jurisdiction, by which name, with which hint. */
let ways: [string | null, string, object | undefined][] = [];
beforeEach(() => {
  ways = [];
  const all = Object.getPrototypeOf(env.MODULE_ROOMS) as DurableObjectNamespace;
  const real = all.getByName;
  const asked = (jurisdiction: string | null) =>
    function (this: DurableObjectNamespace, id: string, more?: object) {
      ways.push([jurisdiction, id, more]);
      return real.call(this, id);
    };
  vi.spyOn(all, "getByName").mockImplementation(asked(null) as never);
  vi.spyOn(all, "jurisdiction").mockImplementation(function (this: DurableObjectNamespace, place: string) {
    return { getByName: asked(place).bind(this) } as unknown as DurableObjectNamespace;
  } as never);
  vi.stubEnv("DEV", false); // As in a real build.
});
afterEach(() => (vi.unstubAllEnvs(), vi.restoreAllMocks()));

it("opens a room in the EU, or near the players with the hint, and never in a third way", () => {
  for (const near of [null, "apac", "weur"] as const) void moduleRoom(env, { id: "r1", near });
  expect(ways).toEqual([["eu", "r1", undefined], [null, "r1", { locationHint: "apac" }], [null, "r1", { locationHint: "weur" }]]);
});

const PAGE = "https://game.example";
const actor = { user: "owner of places", workspace: "places", role: "owner" as const };
async function call(secret: string, method: string, path: string, body?: unknown) {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: body === undefined || typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}

it("finds the same room by its row, by a ticket and with each word, wherever it stands", async () => {
  await madeStudio(actor.workspace);
  const { app, secret } = await liveApp(actor);
  expect((await call(secret, "PUT", "/rules-module", MODULE_ROOM_GAME)).status).toBe(200);
  const kinds = [{ key: "home", title: "Home", place: "eu" }, { key: "close", title: "Close", place: "near" }];
  expect((await call(secret, "POST", "/webhooks", { url: `${PAGE}/results`, events: ["room.result"] })).status).toBe(200);
  expect((await call(secret, "POST", "/setup", { module_rooms: kinds })).status).toBe(200);

  // A kind says where its rooms stand. A call can't move one, and has to say it where the players decide.
  for (const [kind, near] of [["home", "apac"], ["close", undefined]] as const) expect((await call(secret, "POST", "/module-rooms", { key: "no", kind, near, players: [] })).body.error).toBe("near_needed");
  for (const [kind, near] of [["home", null], ["close", "apac"]] as const) {
    ways = [];
    const made = await call(secret, "POST", "/module-rooms", { key: kind, kind, ...(near && { near }), data: { players: ["ann", "bob"] }, players: ["ann", "bob"].map((player) => ({ player, rules: "1", origins: [PAGE] })) });
    expect([kind, made.status]).toEqual([kind, 200]);
    const { place } = ticketIn(`scoreroost, ${made.body.tickets.ann}`)!;
    const [row] = await runInDurableObject(appObject(env, app), ({ store }) => store.all<RoomPlace>("SELECT id, near FROM module_room WHERE key = ?", kind));
    expect([place, { ...row }]).toEqual([{ id: place.id, near }, { id: place.id, near }]);

    const heard: string[] = [];
    const res = await worker(`${SITE}/v1/module-rooms/connect`, { headers: { Upgrade: "websocket", Origin: PAGE, "Sec-WebSocket-Protocol": `scoreroost, ${made.body.tickets.ann}` } });
    res.webSocket!.addEventListener("message", ({ data }) => void heard.push(String(data)));
    res.webSocket!.addEventListener("close", ({ code }) => void heard.push(`closed ${code}`));
    res.webSocket!.accept();
    await until(() => heard.length);
    expect((await call(secret, "POST", `/module-rooms/${kind}/ask`, { what: {} })).status).toBe(200);
    expect((await call(secret, "POST", `/module-rooms/${kind}/tickets/take-back`, { player: "bob" })).body).toMatchObject({ told: true });
    expect((await call(secret, "DELETE", `/module-rooms/${kind}`)).body).toMatchObject({ told: true });
    await until(() => heard.at(-1)!.startsWith("closed"));
    expect(heard.at(-1)).toBe("closed 4002"); // So each of them reached the room that the ticket opened.

    // The opening, the line, the question and both words. The app itself stays in the EU.
    const rooms = ways.filter(([, id]) => id === place.id);
    expect(rooms.length).toBeGreaterThanOrEqual(5);
    expect(rooms).toEqual(rooms.map(() => (near ? [null, place.id, { locationHint: near }] : ["eu", place.id, undefined])));
    expect([...new Set(ways.filter(([, id]) => id === app.id).map(([jurisdiction]) => jurisdiction))]).toEqual(["eu"]);
  }
});
