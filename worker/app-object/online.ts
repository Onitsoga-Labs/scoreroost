import { ONLINE } from "../numbers";
import type { Reason } from "../reasons";
import { partOf } from "./parts";
import { onlineOn, onlineSide } from "./friends";
import { type Pass, endedOf } from "./made";
import type { Note, Store } from "./store";
import { MINUTE } from "./day";

/**
 * Who is online: whoever has an open connection that pinged a short while ago. That is all there is of it. No row, no log and no usage line says who was there or when.
 * The connections are Cloudflare's hibernating WebSockets. A ping is answered without waking the object, and the object sleeps while they are open: no timer and no alarm is set for one.
 * The same connection brings messages: inbox.ts. A player who does not show their status can have one for those alone. It is held with `shown: false`, and nothing says that they are here.
 * A connection is found by its tags: the player's handle, the public key that it came with, and whether the game made the guest.
 */
const [SECOND, MADE] = [1000, "made"];
const playerTag = (handle: string) => `p ${handle}`;
export const keyTag = (key: string) => `k ${key}`;

/** What a connection remembers. `counts`: whether the player is in the count, so that a count reads no row. Hiding a player closes their connections, so it stays true. `shown` is false for one that is only for messages. One from before that has none, and shows its player. Null once we closed it. */
type Held = { opened: number; counts: boolean; shown?: boolean } | null;
const heldOf = (socket: WebSocket) => socket.deserializeAttachment() as Held;
/** Open for us. One that we closed stays in the list until the other side has answered. */
const isOpen = (socket: WebSocket) => socket.readyState === WebSocket.OPEN && heldOf(socket) !== null;
/** By our clock, and not that of a test app: these are the times of a real connection. */
function isHere(ctx: DurableObjectState, socket: WebSocket, now: number) {
  const held = isOpen(socket) ? heldOf(socket) : null;
  return !!held && now < held.opened + ONLINE.minutes * MINUTE && now < Math.max(held.opened, ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0) + ONLINE.late * SECOND;
}

/** The reason is the same for every cause, so that nobody learns from it that they were hidden or restricted. It never throws: the change that asks for it is done. */
function close(socket: WebSocket) {
  try {
    socket.serializeAttachment(null); // Whoever counts next, in the same moment, does not see it.
    socket.close(1000);
  } catch {}
}
export const closeAll = (ctx: DurableObjectState, tag?: string) => ctx.getWebSockets(tag).forEach(close);
export const closePlayers = (ctx: DurableObjectState, who: string[] | "all") => (who === "all" ? closeAll(ctx) : who.forEach((handle) => closeAll(ctx, playerTag(handle))));

/** What the Worker says about a call that wants a connection. The player comes from the sealed token and the key from the gate, never from a header or an address of the caller. */
export type Connect = Pass & { key: string };

/** Opens a connection, or says why not. */
export function connect(ctx: DurableObjectState, store: Store, { player, ended, key }: Connect): { refused: Reason } | { client: WebSocket } {
  const refused = (reason: Reason) => (store.refuse(reason), { refused: reason });
  const told = partOf(store, "messages") !== null;
  if (!onlineOn(store) && !told) return refused("online_off");
  if (endedOf(store, player) !== ended) return refused("bad_player_token");
  const me = onlineSide(store, player);
  if (!me || (!me.shows && !told)) return refused("not_shown");
  if (me.restricted) return refused("player_restricted");
  if (!me.friend && !told) return refused("no_friends_yet");
  const shown = onlineOn(store) && !!me.shows; // Also without a friend: nobody sees it yet, and the first friend does at once.

  const now = Date.now();
  const oldest = (tag?: string) => ctx.getWebSockets(tag).filter(isOpen).sort((one, other) => heldOf(one)!.opened - heldOf(other)!.opened);
  const mine = oldest(playerTag(me.handle));
  const most = me.made ? 1 : ONLINE.devices;
  mine.slice(0, Math.max(0, mine.length - most + 1)).forEach(close);
  const madeFull = () => !!me.made && oldest(MADE).length >= ONLINE.made;
  const isFull = () => madeFull() || oldest().length >= ONLINE.connections;
  if (isFull()) {
    for (const socket of ctx.getWebSockets()) if (isOpen(socket) && !isHere(ctx, socket, now)) close(socket); // Too old, or without a ping for too long: whoever is not online takes no room.
    // Who shows their status takes the place of one that is only for messages. That game reads its inbox when it starts.
    if (shown && isFull()) oldest(madeFull() ? MADE : undefined).filter((socket) => heldOf(socket)!.shown === false).slice(0, 1).forEach(close);
    if (isFull()) return refused("online_full");
  }

  const { 0: client, 1: server } = new WebSocketPair();
  ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  ctx.acceptWebSocket(server, [playerTag(me.handle), keyTag(key), ...(me.made ? [MADE] : [])]);
  server.serializeAttachment({ opened: now, counts: shown && me.hidden === 0, shown } satisfies Held);
  server.send(JSON.stringify({ ping_every: ONLINE.ping, reconnect_after: ONLINE.again_minutes * 60 })); // In seconds.
  return { client };
}

/** For the list of friends: only the connections of this one player are looked at, and none that is only for messages. */
export const isOnline = (ctx: DurableObjectState, handle: string) => ctx.getWebSockets(playerTag(handle)).some((socket) => heldOf(socket)?.shown !== false && isHere(ctx, socket, Date.now()));
/** Whether a message reaches the player in the game, by any connection. Never for an answer: it also knows of players who show nobody that they are here. */
export const isConnected = (ctx: DurableObjectState, handle: string) => ctx.getWebSockets(playerTag(handle)).some((socket) => isHere(ctx, socket, Date.now()));

/** Hands messages to the games of their players. It never throws, as `close`: the change that they are about is done. */
export function say(ctx: DurableObjectState, notes: Note[]) {
  for (const { handle, message } of notes)
    for (const socket of ctx.getWebSockets(playerTag(handle)).filter(isOpen)) {
      try {
        socket.send(JSON.stringify({ type: "message", message }));
      } catch {}
    }
}

/** How many players are online, each once, rounded down to steps of `least`, or null below that: an exact number would show when one player leaves. Nobody who is not on public boards is in it. */
export function countOnline(ctx: DurableObjectState): number | null {
  const [here, now] = [new Set<string>(), Date.now()];
  for (const socket of ctx.getWebSockets()) if (heldOf(socket)?.counts && isHere(ctx, socket, now)) here.add(ctx.getTags(socket)[0]!);
  return here.size - (here.size % ONLINE.least) || null;
}
