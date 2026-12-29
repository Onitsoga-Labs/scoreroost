import type { App } from "./apps";
import type { RoomPlace } from "./module-room-shapes";
import { ROOMS } from "./numbers";

type Place = Pick<App, "id" | "jurisdiction">;

/**
 * The only ways to a room and to the line of an app, with the rules of `appObject`: the app row comes from the key or the signed-in member,
 * and the place is part of the object's identity. The local runtime has no places, and a real build has no way around them.
 */
export const liveRoom = (env: Env, app: Place, room: string) => (import.meta.env.DEV ? env.ROOMS : env.ROOMS.jurisdiction(app.jurisdiction)).getByName(`${app.id}:${room}`);
export const matchLine = (env: Env, app: Place) => (import.meta.env.DEV ? env.MATCHMAKING : env.MATCHMAKING.jurisdiction(app.jurisdiction)).getByName(app.id);
/** The only way to a module room. Its place comes from the app's row or from a ticket that we sealed, never from a call. With `near` it stands outside the EU, and the hint counts only for the very first call. */
export const moduleRoom = (env: Env, { id, near }: RoomPlace) =>
  import.meta.env.DEV ? env.MODULE_ROOMS.getByName(id) : near === null ? env.MODULE_ROOMS.jurisdiction("eu").getByName(id) : env.MODULE_ROOMS.getByName(id, { locationHint: near });

/** Before an app is emptied: its rooms end what they still keep of its matches. */
export async function endRecords(app: { endRecords: (after: string) => Promise<string | null> }) {
  for (let after: string | null = ""; after !== null; ) after = await app.endRecords(after);
}

/** What the app knows of a room, with its record. Without one `settings` is null: nobody has connected yet, or it was deleted a day after the end. */
export async function withRecord<Known extends { room: string }>(env: Env, app: Place, known: Known, from: number) {
  const record = await liveRoom(env, app, known.room).record(from);
  return { ...known, ...(record ?? { settings: null, data: null, lines: [], next: null }) };
}
/** The copy of a player, with what they did in their matches. Only the room itself has that, so each is asked: `ROOMS.copied` at most, and those that run come first. The others say that their moves are left out. */
export async function withMoves<Copy extends object>(env: Env, app: Place, copy: Copy): Promise<Copy> {
  const { rooms } = copy as { rooms?: { room: string; seat: number }[] };
  if (!rooms) return copy;
  // `unknown` in an answer of an object becomes `never` for TypeScript, so its type is said here.
  const moves: unknown[][] = await Promise.all(rooms.slice(0, ROOMS.copied).map(({ room, seat }) => liveRoom(env, app, room).moves(seat)));
  return { ...copy, rooms: rooms.map((one, i) => ({ ...one, ...(moves[i]?.length && { moves: moves[i] }), ...(i >= ROOMS.copied && { moves_left_out: true }) })) };
}
