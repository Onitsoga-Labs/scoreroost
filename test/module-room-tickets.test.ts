import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { ModuleRoom } from "../worker/module-room";
import { type AppCalls, ENTER, type RoomPlace, type RoomWords, type Ticket } from "../worker/module-room-shapes";
import { sealTicket, ticketIn } from "../worker/module-ticket";
import { MODULE_ROOMS } from "../worker/numbers";
import { sealGuest, sealPlayer } from "../worker/public-keys";
import { Person, SITE, countingLimit, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";
import { turns } from "./wait";

/* The calls and the tickets of module rooms, through the whole Worker: worker/calls/module-rooms.ts. The app's object and the room are pretended here: they have tests of their own. All names are made up. */

const PAGE = "https://game.example";
const PLACE: RoomPlace = { id: "room-of-tests-1", near: null };
const actor = { user: "owner of tickets", workspace: "tickets", role: "owner" as const };
let game: Awaited<ReturnType<typeof liveApp>>;
beforeAll(async () => {
  await madeStudio(actor.workspace);
  game = await liveApp(actor);
});

/** Everything that was asked, as `[name, ...arguments]`. */
let asked: unknown[][] = [];
let undo: (() => void)[] = [];
/** Puts these in the place of what an object can be asked, until the test ends. */
function pretend(of: { prototype: object }, words: Record<string, (...given: any[]) => unknown>) {
  for (const [name, does] of Object.entries(words)) {
    const was = Object.getOwnPropertyDescriptor(of.prototype, name);
    undo.push(() => void (was ? Object.defineProperty(of.prototype, name, was) : Reflect.deleteProperty(of.prototype, name)));
    Object.defineProperty(of.prototype, name, { configurable: true, writable: true, value: async (...given: unknown[]) => (asked.push([name, ...given]), does(...given)) });
  }
}
const appSays = (words: { [Name in keyof AppCalls]?: (...given: Parameters<AppCalls[Name]>) => Awaited<ReturnType<AppCalls[Name]>> }) => pretend(AppObject, words as Record<string, () => unknown>);
const roomSays = (words: { [Name in keyof RoomWords]?: (...given: Parameters<RoomWords[Name]>) => Awaited<ReturnType<RoomWords[Name]>> }) => pretend(ModuleRoom, words as Record<string, () => unknown>);
let logged = "";
beforeEach(() => {
  [asked, undo, logged] = [[], [], ""];
  for (const kind of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, kind).mockImplementation((...lines) => void (logged += lines.map(String).join(" ")));
});
afterEach(() => {
  for (const back of undo) back();
  vi.restoreAllMocks();
  // No test here lets a player or a ticket into a log.
  expect(logged).not.toMatch(/u_(ann|bob|eve|old|was)|sr_mt_|swordfish/);
});

const call = async (method: string, path: string, body?: unknown, secret = game.secret) => {
  const res = await worker(`${SITE}/v1/module-rooms${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as any };
};
const ticketOf = (more: Partial<Ticket> = {}): Ticket => ({ app: game.app.id, place: PLACE, who: "u_ann", data: { level: 3 }, rules: "7", origins: [PAGE], over: 4002, at: 1000, ...more });
const inside = (ticket: string) => ticketIn(`scoreroost, ${ticket}`);

/** Connects as a page does. `null`: that header is not sent. */
async function connect(ticket: string | null, { origin = PAGE, ...more }: { origin?: string | null } & Record<string, string | null> = {}) {
  const headers = { Upgrade: "websocket", ...(ticket !== null && { "Sec-WebSocket-Protocol": `scoreroost, ${ticket}` }), ...(origin !== null && { Origin: origin }), ...more } as Record<string, string>;
  const res = await worker(`${SITE}/v1/module-rooms/connect`, { headers });
  const [heard, closes]: [any[], number[]] = [[], []];
  res.webSocket?.addEventListener("message", ({ data }) => void heard.push(JSON.parse(String(data))));
  res.webSocket?.addEventListener("close", ({ code }) => void closes.push(code));
  res.webSocket?.accept();
  for (let i = 0; i < 200 && res.webSocket && !heard.length && !closes.length; i++) await turns(5);
  return { status: res.status, protocol: res.headers.get("Sec-WebSocket-Protocol"), heard, closes, res };
}
/** A room that says to each line what it was told of it, by us and by whom it is asked. */
const openRoom = () =>
  pretend(ModuleRoom, {
    fetch: (request: Request) => {
      const { 0: page, 1: ours } = new WebSocketPair();
      ours.accept();
      ours.send(JSON.stringify({ enter: JSON.parse(decodeURIComponent(request.headers.get(ENTER)!)), headers: [...request.headers.keys()].sort(), url: request.url }));
      return new Response(null, { status: 101, webSocket: page, headers: { "Sec-WebSocket-Protocol": "scoreroost" } });
    },
  });

describe("a new room", () => {
  const sent = { key: "ABCDE", kind: "duel", data: { seats: 2 }, players: [{ player: "u_ann", data: { name: "Änn ☂" }, rules: "7", origins: [PAGE, "capacitor://localhost"] }, { player: "u_bob" }] };

  it("comes with a ticket for each player, sealed with what the app said", async () => {
    const before = Date.now();
    appSays({ openModuleRoom: () => ({ place: { id: "r1", near: "weur" }, over: 4102, who: { u_ann: "u_old", u_bob: "u_bob" }, duplicate: false }) });
    const { status, body, text } = await call("POST", "", sent);
    expect(status).toBe(200);
    expect(body).toEqual({ room: "ABCDE", duplicate: false, tickets: { u_ann: expect.stringMatching(/^sr_mt_[\w-]+$/), u_bob: expect.stringMatching(/^sr_mt_[\w-]+$/) }, connect: `${SITE.replace("https", "wss")}/v1/module-rooms/connect` });
    expect(inside(body.tickets.u_ann)).toEqual({ app: game.app.id, place: { id: "r1", near: "weur" }, who: "u_old", data: { name: "Änn ☂" }, rules: "7", origins: [PAGE, "capacitor://localhost"], over: 4102, at: expect.any(Number) });
    expect(inside(body.tickets.u_bob)).toMatchObject({ who: "u_bob", data: null, rules: null, origins: [] });
    expect(inside(body.tickets.u_ann)!.at).toBeGreaterThanOrEqual(before);
    expect(text.replace(/sr_mt_[\w-]+/g, "")).not.toMatch(/r1|weur|u_old/); // Where it is, and who somebody was, stay with us.
    expect(asked).toEqual([["openModuleRoom", { ...sent, players: [sent.players[0], { player: "u_bob", data: null, origins: [] }] }, expect.objectContaining({ stops: [] })]]);
  });

  it("passes on what the app said: a room that is there already, and each refusal without a ticket", async () => {
    appSays({ openModuleRoom: () => ({ place: PLACE, over: 4002, who: { u_ann: "u_ann", u_bob: "u_bob" }, duplicate: true }) });
    expect((await call("POST", "", sent)).body).toMatchObject({ duplicate: true, tickets: { u_ann: expect.any(String) } });
    for (const [refused, status] of [["module_room_key_taken", 409], ["module_failed", 503], ["near_needed", 422]] as const) {
      appSays({ openModuleRoom: () => ({ refused }) });
      const no = await call("POST", "", sent);
      expect([no.status, no.body.error, no.body.tickets]).toEqual([status, refused, undefined]);
    }
  });

  it.each([
    ["no key", { ...sent, key: undefined }],
    ["a place that nobody has", { ...sent, near: "moon" }],
    ["more players than fit in one call", { ...sent, players: Array.from({ length: MODULE_ROOMS.named + 1 }, (_, i) => ({ player: `swordfish${i}` })) }],
    ["a player twice", { ...sent, players: [{ player: "u_ann" }, { player: "u_ann" }] }],
    ["a website with a path", { ...sent, players: [{ player: "u_ann", origins: [`${PAGE}/swordfish`] }] }],
    ["too much for one player", { ...sent, players: [{ player: "u_ann", data: "swordfish".repeat(MODULE_ROOMS.ticket / 9) + "swordfish" }] }],
    ["an app", { ...sent, app: "swordfish" }],
    ["nothing", undefined],
  ])("refuses %s before the app is asked, and repeats no value", async (_, body) => {
    appSays({ openModuleRoom: () => { throw new Error("never"); } });
    const no = await call("POST", "", body);
    expect([no.status, no.body.error, asked]).toEqual([400, "bad_request", []]);
    expect(no.text).not.toContain("swordfish");
  });

  it("takes 100 players with all that each may have", async () => {
    const players = Array.from({ length: MODULE_ROOMS.named }, (_, i) => ({ player: `u_${i}`.padEnd(60, "x"), data: "x".repeat(MODULE_ROOMS.ticket - 2), rules: "r".repeat(MODULE_ROOMS.rules), origins: Array.from({ length: MODULE_ROOMS.origins }, (_, n) => `https://${"a".repeat(60)}.${"b".repeat(60)}.game${n}.example`) }));
    appSays({ openModuleRoom: ({ players }) => ({ place: PLACE, over: 4002, who: Object.fromEntries(players.map(({ player }) => [player, player])), duplicate: false }) });
    openRoom();
    const { status, body } = await call("POST", "", { ...sent, data: "x".repeat(MODULE_ROOMS.data - 2), players });
    expect([status, Object.keys(body.tickets).length]).toEqual([200, MODULE_ROOMS.named]);
    expect((await connect(body.tickets[players[99]!.player], { origin: players[0]!.origins[3]! })).heard).toMatchObject([{ enter: { who: players[99]!.player } }]);
  });

  it("is not for an app that is made for children, and what takes away still works there", async () => {
    const young = await liveApp(actor, { name: "Young" });
    await env.DB.prepare("INSERT INTO profile (app, words, created, changed) VALUES (?, ?, 0, 0)").bind(young.app.id, JSON.stringify({ for_children: true })).run();
    appSays({ openModuleRoom: () => ({ refused: "internal" }) as never, moduleRoomTicket: () => ({ refused: "internal" }) as never, cutModuleRoom: () => ({ told: true }), endModuleRoom: () => ({ told: true }) });
    for (const [path, body] of [["", sent], ["/ABCDE/tickets", { player: "u_ann" }]] as const) expect((await call("POST", path, body, young.secret)).body).toMatchObject({ error: "not_for_children", features: ["module_rooms"] });
    expect(asked).toEqual([]);
    expect((await call("POST", "/ABCDE/tickets/take-back", { player: "u_ann" }, young.secret)).body).toEqual({ told: true });
    expect((await call("DELETE", "/ABCDE", undefined, young.secret)).body).toEqual({ told: true });
  });
});

describe("the calls about one room", () => {
  it("make one more ticket, with the moment before the app was asked", async () => {
    let during = 0;
    appSays({ moduleRoomTicket: () => ((during = Date.now()), { place: PLACE, over: 4002, who: "u_was" }) });
    const { body } = await call("POST", "/ABCDE/tickets", { player: "u_ann", data: { level: 9 }, rules: "8", origins: [PAGE], key: "OTHER" });
    const ticket = inside(body.ticket)!;
    expect(ticket).toEqual(ticketOf({ who: "u_was", data: { level: 9 }, rules: "8", at: ticket.at }));
    // Else one that was taken back while the app answered would be newer than the word that ends it.
    expect(ticket.at).toBeLessThanOrEqual(during);
    expect(asked).toEqual([["moduleRoomTicket", "ABCDE", "u_ann", expect.anything()]]); // The name in the address wins.
    expect(Object.keys(body)).toEqual(["ticket"]);
    appSays({ moduleRoomTicket: () => ({ refused: "player_left_room" }) });
    expect((await call("POST", "/ABCDE/tickets", { player: "u_ann" })).body.error).toBe("player_left_room");
  });

  it("take a ticket back and end a room, and say when the room has not heard it yet", async () => {
    appSays({ cutModuleRoom: (_, __, gone) => ({ told: !gone }), endModuleRoom: () => ({ told: false }) });
    expect((await call("POST", "/ABCDE/tickets/take-back", { player: "u_ann" })).body).toEqual({ told: true });
    expect((await call("POST", "/ABCDE/tickets/take-back", { player: "u_ann", gone: true })).body).toEqual({ told: false });
    expect((await call("DELETE", "/ABCDE")).body).toEqual({ told: false });
    expect(asked).toEqual([["cutModuleRoom", "ABCDE", "u_ann", false], ["cutModuleRoom", "ABCDE", "u_ann", true], ["endModuleRoom", "ABCDE"]]);
    appSays({ endModuleRoom: () => ({ refused: "no_module_room" }) });
    expect((await call("DELETE", "/ABCDE")).status).toBe(404);
    for (const body of [{}, { player: "u_ann", app: "x" }, [], undefined]) expect((await call("POST", "/ABCDE/tickets/take-back", body)).status).toBe(400);
  });

  it("ask a room, and tell one that is gone from one that does not answer", async () => {
    const ask = async () => { const { status, body } = await call("POST", "/ABCDE/ask", { what: { counts: "u_ann" } }); return [status, body.error ?? body]; };
    appSays({ moduleRoomPlace: () => null });
    expect(await ask()).toEqual([404, "no_module_room"]);
    appSays({ moduleRoomPlace: () => "opening" });
    expect(await ask()).toEqual([503, "module_silent"]); // Or a game would end a match that is about to begin.
    appSays({ moduleRoomPlace: () => PLACE });
    roomSays({ ask: (what) => ({ reply: { heard: what } }) });
    expect(await ask()).toEqual([200, { reply: { heard: { counts: "u_ann" } } }]);
    roomSays({ ask: () => ({ reply: null }) });
    expect(await ask()).toEqual([200, { reply: null }]);
    roomSays({ ask: () => ({ none: true }) });
    expect(await ask()).toEqual([404, "no_module_room"]);
    roomSays({ ask: () => ({ silent: true }) });
    expect(await ask()).toEqual([503, "module_silent"]);
    expect(logged).toBe("");
    roomSays({ ask: () => { throw new Error("swordfish of u_ann"); } });
    expect(await ask()).toEqual([503, "module_silent"]);
    await vi.waitFor(() => expect(logged).toContain("/v1/module-rooms/:key/ask"));
  });

  it("ask the object of the app of the key, and no other", async () => {
    const other = await liveApp(actor, { name: "Other" });
    const names: string[] = [];
    const was = Object.getOwnPropertyDescriptor(AppObject.prototype, "moduleRoomPlace");
    undo.push(() => void (was ? Object.defineProperty(AppObject.prototype, "moduleRoomPlace", was) : Reflect.deleteProperty(AppObject.prototype, "moduleRoomPlace")));
    Object.defineProperty(AppObject.prototype, "moduleRoomPlace", { configurable: true, writable: true, async value(this: { ctx: DurableObjectState }) { return (names.push(this.ctx.id.name!), null); } });
    for (const { secret } of [game, other]) expect((await call("POST", "/ABCDE/ask", { what: 1 }, secret)).status).toBe(404);
    expect(names).toEqual([game.app.id, other.app.id]);
  });

  it("are for a secret key that may send, but for the question", async () => {
    appSays({ endModuleRoom: () => ({ told: true }), moduleRoomPlace: () => null });
    const [send, read] = [await secretFor(actor, game.app, "send"), await secretFor(actor, game.app, "read")];
    expect((await call("DELETE", "/ABCDE", undefined, send)).status).toBe(200);
    expect((await call("POST", "/ABCDE/ask", { what: 1 }, send)).body.error).toBe("key_only_sends");
    for (const path of ["", "/ABCDE/tickets", "/ABCDE/tickets/take-back", "/ABCDE/ask"]) expect((await call("POST", path, {}, read)).body.error).toBe("key_only_reads");
    for (const key of [game.key, sealTicket(ticketOf()), sealPlayer(game.app.id, "u_ann", 5).token]) expect((await call("DELETE", "/ABCDE", undefined, key)).status).toBe(401);
  });
});

describe("the connection", () => {
  it("goes to the room with what the ticket says and nothing of the caller's, and asks neither D1 nor the app", async () => {
    openRoom();
    const app = vi.spyOn(env.APPS, "getByName");
    const [prepare, batch] = [vi.spyOn(env.DB, "prepare"), vi.spyOn(env.DB, "batch")];
    const ticket = ticketOf({ data: { name: "Änn ☂ \ud800" } });
    const { status, protocol, heard, closes } = await connect(sealTicket(ticket), { [ENTER]: encodeURIComponent('{"who":"u_eve"}'), Cookie: "a=b", Authorization: "Bearer x" });
    expect([status, protocol, closes]).toEqual([101, "scoreroost", []]);
    expect(heard).toEqual([{ enter: { who: "u_ann", data: ticket.data, rules: "7", over: 4002, at: 1000 }, headers: ["upgrade", ENTER.toLowerCase()], url: "https://room.invalid/" }]);
    expect([app, prepare, batch].map(({ mock }) => mock.calls.length)).toEqual([0, 0, 0]);
    // The next call shows that they do count.
    appSays({ moduleRoomPlace: () => null });
    await call("POST", "/ABCDE/ask", { what: 1 });
    expect([app, prepare].every(({ mock }) => mock.calls.length > 0)).toBe(true);
  });

  it("takes the websites of the ticket, the app of a phone among them, and whoever names none", async () => {
    openRoom();
    const ticket = sealTicket(ticketOf({ origins: [PAGE, "capacitor://localhost"] }));
    for (const origin of [PAGE, "capacitor://localhost", null]) expect([origin, (await connect(ticket, { origin })).heard.length]).toEqual([origin, 1]);
    for (const origin of ["https://elsewhere.example", "null", "https://localhost", `${PAGE}.elsewhere.example`]) expect([origin, (await connect(ticket, { origin })).closes]).toEqual([origin, [1008]]);
    // Without websites only a game that is no web page connects.
    const none = sealTicket(ticketOf({ origins: [] }));
    expect([(await connect(none)).closes, (await connect(none, { origin: null })).heard.length]).toEqual([[1008], 1]);
  });

  it("closes with 1008 for whatever is no ticket of ours, and no room hears of it", async () => {
    openRoom();
    const good = sealTicket(ticketOf());
    const changed = `${good.slice(0, 40)}${good[40] === "A" ? "B" : "A"}${good.slice(41)}`;
    for (const ticket of [changed, good.slice(0, -4), "sr_mt_", "", good.slice(6), `${good}, ${good}`, sealPlayer(game.app.id, "u_ann", 5).token, sealGuest(game.app.id, "u_ann"), sealGuest(game.app.id, "u_ann").replace("sr_ps_", "sr_mt_")]) {
      const { status, protocol, closes } = await connect(ticket);
      expect([status, protocol, closes]).toEqual([101, "scoreroost", [1008]]);
    }
    // A browser drops an answer with a protocol that it never asked for.
    expect(await connect(null)).toMatchObject({ status: 101, protocol: null, closes: [1008] });
    expect(await connect(null, { "Sec-WebSocket-Protocol": `other, ${good}` })).toMatchObject({ protocol: null, closes: [1008] });
    expect(asked).toEqual([]);
  });

  it("closes with 1013 after too many tries, of one player or of the whole app, and never by address", async () => {
    openRoom();
    for (const name of ["LIMIT_OPEN", "LIMIT_PLAYERS"] as const) {
      const limit = countingLimit(name, 1);
      expect([(await connect(sealTicket(ticketOf()))).closes, (await connect(sealTicket(ticketOf()))).closes]).toEqual([[], [1013]]);
      limit.mockRestore();
    }
    countingLimit("LIMIT_VISITOR", 1); // All lines can come through one server of the developer.
    // One player does not use up the tries of another.
    countingLimit("LIMIT_OPEN", 1);
    expect([(await connect(sealTicket(ticketOf()))).closes, (await connect(sealTicket(ticketOf({ who: "u_bob" })))).closes]).toEqual([[], []]);
  });

  it("closes with 1011 when the room cannot be reached, and says so in the log without what went wrong in it", async () => {
    pretend(ModuleRoom, { fetch: () => { throw new Error("swordfish of u_ann"); } });
    expect(await connect(sealTicket(ticketOf()))).toMatchObject({ status: 101, closes: [1011] });
    await vi.waitFor(() => expect(logged).toContain("/v1/module-rooms/connect"));
  });

  it("needs a WebSocket", async () => {
    const { status, res } = await connect(sealTicket(ticketOf()), { Upgrade: "h2c" });
    expect([status, res.headers.get("Upgrade"), (await res.json<any>()).error]).toEqual([426, "websocket", "upgrade_needed"]);
  });
});

it("shows the counts to whoever may read the app, and to nobody else", async () => {
  const counts = { open: 3, results: { waiting: 1, since: "2026-12-28T10:00:00.000Z" }, fault: null };
  appSays({ moduleRooms: () => counts });
  const [ann, eve] = [new Person("ann-tickets@scoreroost.test"), new Person("eve-tickets@scoreroost.test")];
  for (const one of [ann, eve]) await one.signIn();
  const { id } = (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(ann.email).first<{ id: string }>())!;
  const path = `/api/apps/${(await liveApp(await studioOf(env.DB, id))).app.id}/module-rooms`;
  const seen = await ann.open(path);
  expect([seen.status, await seen.json()]).toEqual([200, counts]);
  expect((await eve.open(path)).status).toBe(404);
  expect(asked).toEqual([["moduleRooms"]]);
});
