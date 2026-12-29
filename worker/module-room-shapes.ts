import type { Refusal } from "./app-object/score";
import type { ModuleRooms } from "./contract";
import type { Room } from "./guard";
import type { NEAR } from "./numbers";
import type { Json, NewModuleRoom } from "./schemas";
import type { Hook } from "./webhooks";

/*
 * What the parts of a module room say to each other. The room is worker/module-room.ts, the app's rows are app-object/module-rooms.ts, the ticket is module-ticket.ts, and the calls are calls/module-rooms.ts.
 * In such a room the developer's module decides everything, and we tell nobody anything by ourselves.
 */

/** A Cloudflare region where a room can stand near its players. */
export type Near = (typeof NEAR)[number];
/** Where the object of a room is. Its place is part of its identity, so this stands in the row, in the ticket and in the room. `near` null: in the EU. Never the `jurisdiction` of the app, which stays as it is. */
export type RoomPlace = { id: string; near: Near | null };

/** Our own reasons to close a line, as the kind words them. */
export type Closes = { moved: number; over: number; noisy: number; old: number };
/** One version of the module, with all that a room needs to run it without asking anybody. */
export type RoomModule = { hash: string; code: string; rules: string | null };

export type Event =
  | { is: "open"; kind: string; data: Json }
  | { is: "join"; who: string; data: Json }
  | { is: "says"; who: string; what: Json }
  | { is: "away" | "gone"; who: string }
  | { is: "timer" | "done" }
  | { is: "asks"; what: Json };
/** `state` null: the room is over. `timer`: null for none, left out: as it was. */
export type Answer = { state: Json; send?: [who: string, what: Json][]; close?: [who: string, code: number][]; timer?: number | null; result?: Json; reply?: Json };

/** The first word to a room. The same one again changes nothing. */
export type Opening = {
  app: { id: string; jurisdiction: "eu" };
  place: RoomPlace;
  key: string; // The developer's own, for the results.
  kind: string;
  closes: Closes;
  messages: number; // Of one player in 10 seconds.
  message_bytes: number;
  module: RoomModule;
  data: Json;
};
/** `failed`: the module gave no good answer, and nothing is left of the room. `over`: its first answer ended it already. */
export type Opened = "open" | "failed" | "over";

/** What an object of a room can be asked. Each word can come twice, and the second one does nothing. `true`: done. `false`: not yet, say it again later. An empty object says true and writes nothing. */
export type RoomWords = {
  open(opening: Opening): Promise<Opened>;
  /** The player is deleted. True only when the module has heard it, no result with them waits or is on its way, and none of their tickets works any more. */
  gone(who: string): Promise<boolean>;
  /** Tickets of this player from before `now` stop, and their line closes. The module hears `away`. */
  cut(who: string, now: number): Promise<boolean>;
  /** Ends it without a result and throws a waiting one away. */
  end(): Promise<boolean>;
  /** The room goes on with this version, and lines with other rules close with `old`. */
  follow(module: RoomModule): Promise<boolean>;
  /** `none`: there is no such room any more. `silent`: the module gave no answer. */
  ask(what: Json): Promise<{ reply: Json } | { none: true } | { silent: true }>;
};

/** What a room tells its app, beside the game. `rows`, `requests` and `busy`: used since the last report. `owes`: since when a result waits, or null. `over`: the room has nothing left, and its row can go. */
export type RoomReport = { rows: number; requests: number; busy: number; owes: number | null; fault: string | null; over: boolean };
/** What the app answers. Null: it has no such room, so the room throws everything away, a waiting result too. */
export type AppWords = {
  moduleRoomReport(room: string, report: RoomReport): Promise<{ ok: true } | null>;
  /** The webhook that takes results. `hook` null: none is on now, so the room tries again later. "later": nothing is wrong, and somebody who leaves has to be told first. */
  moduleRoomHook(room: string): Promise<{ hook: Hook | null } | "later" | null>;
};

/** What is sealed into a ticket. `over`: the close code for a room that is gone, because then nothing else knows it. `at`: when it was made. */
export type Ticket = { app: string; place: RoomPlace; who: string; data: Json; rules: string | null; origins: string[]; over: number; at: number };
/** The header with who connects, as JSON in `encodeURIComponent`. Only calls/module-rooms.ts writes it, on a request of its own. */
export const ENTER = "X-Module-Room-Enter";
export type Enter = Pick<Ticket, "who" | "data" | "rules" | "over" | "at">;

/** What the calls ask the object of the app. `who`: how the module knows a player, which after a merge can be another id than theirs. */
export type AppCalls = {
  /** Writes the rows, opens the room and says yes only when it is open. The same call again opens the same room, or finds it open. */
  openModuleRoom(room: NewModuleRoom, budget: Room): Promise<{ place: RoomPlace; over: number; who: { [player: string]: string }; duplicate: boolean } | Refusal>;
  /** A row for the player, before their ticket is sealed. */
  moduleRoomTicket(key: string, player: string, budget: Room): Promise<{ place: RoomPlace; over: number; who: string } | Refusal>;
  /** `told` false: the room did not answer yet, and the alarm says it again. */
  cutModuleRoom(key: string, player: string, gone: boolean): Promise<{ told: boolean } | Refusal>;
  endModuleRoom(key: string): Promise<{ told: boolean } | Refusal>;
  /** "opening": it is there, and can be asked in a moment. */
  moduleRoomPlace(key: string): Promise<RoomPlace | "opening" | null>;
  moduleRooms(): Promise<ModuleRooms>;
  /** Marks all rooms with an older version. The alarm and the next ticket of each one say it. */
  followModule(): Promise<void>;
};
