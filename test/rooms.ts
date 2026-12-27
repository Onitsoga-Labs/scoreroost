import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { z } from "zod";
import { type AppObject, appObject } from "../worker/app-object";
import type { Refusal } from "../worker/app-object/score";
import type { Store } from "../worker/app-object/store";
import type { Actor, App } from "../worker/apps";
import { ENTER, type Enter, type LiveRoom } from "../worker/live-room";
import { liveRoom, matchLine } from "../worker/live";
import { type Enter as Enters, type MatchLine, WAIT } from "../worker/match-line";
import { type Setup, type roomKind, setup } from "../worker/schemas";
import { liveApp, madeStudio } from "./agent";
import { room as budgetOf } from "./room";
import { turns } from "./wait";

/* For the tests of live rooms: an app with kinds of rooms, players in it, and connections as the Worker makes them. All names and ids are made up. */

export const LOTS = budgetOf(1e9);
export const DUEL = { key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "free" as const, referee: "agree" as const, ladder: "ranked", matchmaking: { wait_seconds: 60, match_on: [] as string[] } };
export const JUDGED = { key: "judged", title: "Judged", seats: { least: 2, most: 2 }, moves: "free" as const, referee: "server" as const, ladder: "fair" };
/** Both ladders with their boards. */
export const LADDERS = {
  boards: [{ key: "ratings", title: "Ratings", mode: "latest" }, { key: "fair", title: "Fair", mode: "latest" }],
  ladders: [{ key: "ranked", title: "Ranked", board: "ratings", referee: "agree" }, { key: "fair", title: "Fair", board: "fair", referee: "server" }],
};
let made = 0;
export async function newGame({ rooms = [DUEL, JUDGED], ...more }: { rooms?: Partial<z.input<typeof roomKind>>[] } & Record<string, unknown> = {}) {
  const workspace = `rooms-${++made}`;
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  await madeStudio(workspace);
  const { app, key, secret } = await liveApp(actor, { name: `Rooms ${made}` });
  const game = { app: app as App, key, secret, actor };
  expect(await inApp(game, (store, object) => object.saveSetup(setup.parse({ ...LADDERS, rooms, ...more }) as Setup, LOTS))).toMatchObject({ saved: true });
  return game;
}
export type Game = Awaited<ReturnType<typeof newGame>>;
export const inApp = <T>({ app }: Pick<Game, "app">, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, app), (object) => run(object.store, object));
export const inRoom = <T>({ app }: Pick<Game, "app">, room: string, run: (object: LiveRoom, state: DurableObjectState) => T) => runInDurableObject(liveRoom(env, app, room), (object, state) => run(object, state));
export const inLine = <T>({ app }: Pick<Game, "app">, run: (object: MatchLine, state: DurableObjectState) => T) => runInDurableObject(matchLine(env, app), (object, state) => run(object, state));

/** Players who signed in, with the id as their holder. `made`: guests that the game made. */
export const players = (game: Game, ids: string[], guest = false) =>
  inApp(game, (store) =>
    store.change(store.now(), () => ids.map((id) => {
      store.all("INSERT INTO player (external_id, handle, created, device, guest) VALUES (?, ?, ?, 1, ?)", id, `h${id}`.padEnd(12, "0"), store.now(), Number(guest));
      return id;
    })));
export const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;

export type Opened = { status: number; socket: WebSocket | null; body: any; heard: any[]; closed: { code: number; reason: string }[] };
async function opened(res: Response): Promise<Opened> {
  const [heard, closed]: [any[], Opened["closed"]] = [[], []];
  const socket = res.webSocket;
  socket?.addEventListener("message", ({ data }) => void heard.push(data === "pong" ? data : JSON.parse(String(data))));
  socket?.addEventListener("close", ({ code, reason }) => void closed.push({ code, reason }));
  socket?.accept();
  if (socket) await settle();
  return { status: res.status, socket, body: socket ? null : await res.json(), heard, closed };
}
export const settle = (ms = 25) => turns(ms);
/** As the Worker does: the app says who it is, and the room hears it. */
export async function connect(game: Game, player: string, room: string, from = 0): Promise<Opened> {
  const entry = await inApp(game, (store, object) => object.enterRoom({ player, ended: store.all<{ n: number }>("SELECT secrets_ended AS n FROM player WHERE external_id = ?", player)[0]?.n ?? 0 }, room));
  if ("refused" in entry) return { status: 422, socket: null, body: entry, heard: [], closed: [] };
  const enter: Enter = { entry, app: { id: game.app.id, jurisdiction: game.app.jurisdiction }, room, key: game.key, from };
  return opened(await liveRoom(env, game.app, room).fetch("https://room.invalid/", { headers: { Upgrade: "websocket", [ENTER]: encodeURIComponent(JSON.stringify(enter)) } }));
}
export async function wait(game: Game, player: string, kind = "duel", join: object | null = {}): Promise<Opened> {
  const said = await inApp(game, (_, object) => object.enterLine({ player, ended: 0 }, kind, LOTS));
  if ("refused" in said) return { status: 422, socket: null, body: said, heard: [], closed: [] };
  const enter: Enters = { ...said, app: { id: game.app.id, jurisdiction: game.app.jurisdiction }, key: game.key };
  const one = await opened(await matchLine(env, game.app).fetch("https://line.invalid/", { headers: { Upgrade: "websocket", [WAIT]: encodeURIComponent(JSON.stringify(enter)) } }));
  if (one.socket && join) await say(one, { join });
  return one;
}
export const say = async ({ socket }: Opened, message: unknown) => (socket!.send(typeof message === "string" ? message : JSON.stringify(message)), await settle());
export const types = ({ heard }: Opened) => heard.map(({ type }) => type);
export const last = ({ heard }: Opened, type?: string) => heard.filter((one) => !type || one.type === type).at(-1);
export const roomIn = (game: Game, room: string) => inApp(game, (store) => store.all<Record<string, any>>("SELECT * FROM room WHERE id = ?", room)[0]);

/** A room of two that the server or a line made, with both connected. `ranked` for one from the line. */
export async function pair(game: Game, [one, other]: [string, string] = ["ann", "bob"], kind = "duel") {
  const room = await inApp(game, async (store, object) => {
    const handles = [one, other].map((id) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", id)[0]!.handle);
    const said = (await object.roomFromLine(kind, handles.map((handle) => ({ handle, ended: 0, party: 0 })), LOTS)) as { room: string } & Refusal;
    expect(said).toHaveProperty("room");
    return said.room;
  });
  const [first, second] = [await connect(game, one, room), await connect(game, other, room)];
  await settle();
  return { room, one: first, other: second };
}
export const WIN = { result: [{ seat: 0, place: 1 }, { seat: 1, place: 2 }] };
export const LOSS = { result: [{ seat: 0, place: 2 }, { seat: 1, place: 1 }] };
