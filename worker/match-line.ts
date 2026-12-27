import { DurableObject } from "cloudflare:workers";
import { PROTOCOL } from "./app-object";
import type { FromLine, LineKind, Waits } from "./app-object/rooms";
import type { App } from "./apps";
import { lettersOf } from "./letters";
import { appNow } from "./live-room";
import { type Waiting, groups } from "./match-line/match";
import { MATCHMAKING, ROOMS } from "./numbers";
import { report } from "./report";
import { lineMessage } from "./schemas";

/**
 * The players of one app who wait for others. Who waits is who has a connection: nothing is stored, and closing it leaves the line.
 * The rules are in match-line/match.ts. It opens through `matchLine` in live.ts only, and `app-object/rooms.ts` said before who may wait.
 * shortcut: one object for each app. Split it by kind when 1,000 waiting players are not enough.
 */

/** The header with who connects, as `ENTER` of a room. */
export const WAIT = "X-Line-Enter";
type Place = Pick<App, "id" | "jurisdiction">;
export type Enter = { kind: LineKind; who: Waits; app: Place; key: string };

const SECOND = 1000;
const ROUNDS = 20; // Of groups in one run. The alarm goes on with the rest.
/** What a connection remembers: at most 16 KB, so `blocks` has 400 at most. `since`: when they joined the line, or null before. `at`: when it opened. Null once we closed it. */
type Held = (Omit<Waiting, "since"> & { since: number | null; at: number; app: Place }) | null;
const heldOf = (socket: WebSocket) => socket.deserializeAttachment() as Held;

export class MatchLine extends DurableObject<Env> {
  #alarm: number | null | undefined;
  #going: Promise<void> | null = null;
  #more = false;

  #open = (tag?: string) => this.ctx.getWebSockets(tag).filter(heldOf);
  #shut(socket: WebSocket, code = 1000, reason?: string) {
    try {
      socket.serializeAttachment(null);
      socket.close(code, reason);
    } catch {}
  }
  /** The last thing that somebody in the line hears. */
  #tell(handle: string, message: object) {
    for (const socket of this.#open(`h ${handle}`)) {
      try {
        socket.send(JSON.stringify(message));
      } catch {}
      this.#shut(socket);
    }
  }
  /** Closes who has not pinged for a while, and who holds a place and never said what they wait for. */
  #sweep(now: number) {
    for (const socket of this.#open()) if ((heldOf(socket)!.since === null && now >= heldOf(socket)!.at + MATCHMAKING.join * SECOND) || now >= Math.max(heldOf(socket)!.at, this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0) + ROOMS.late * SECOND) this.#shut(socket);
  }

  override async fetch(request: Request) {
    const { kind, who, app, key } = JSON.parse(decodeURIComponent(request.headers.get(WAIT)!)) as Enter;
    const now = Date.now();
    // A player waits once in an app, on the newest device.
    for (const socket of this.#open(`h ${who.handle}`)) this.#shut(socket, 4001, "elsewhere");
    const isFull = () => this.#open().length >= MATCHMAKING.waiting || (who.made && this.#open("made").length >= MATCHMAKING.made);
    if (isFull()) this.#sweep(now);
    if (isFull()) return Response.json({ refused: "matchmaking_full", retry_after: 60 }, { status: 422 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.ctx.acceptWebSocket(server, [`h ${who.handle}`, `k ${key}`, ...(who.made ? ["made"] : [])]);
    server.serializeAttachment({ ...who, kind, app, at: now, since: null, fields: {}, party: null, party_of: 1 } satisfies Held);
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": PROTOCOL } });
  }

  override async webSocketMessage(socket: WebSocket, text: string | ArrayBuffer) {
    const held = heldOf(socket);
    if (!held) return this.#shut(socket);
    let sent: unknown;
    try {
      if (typeof text === "string" && text.length <= ROOMS.bytes.message) sent = JSON.parse(text);
    } catch {}
    const message = lineMessage.safeParse(sent);
    // There is one thing to say, and only once.
    if (!message.success || held.since !== null) return this.#shut(socket, 1008);
    const no = (reason: string) => this.#tell(held.handle, { type: "no", reason });
    const { join } = message.data;
    const joins = { since: Date.now(), fields: {} as Record<string, string>, party: null as string | null, party_of: 1 };
    if ("party" in join) {
      const others = this.#open().map((one) => heldOf(one)!).filter(({ party, kind }) => party === join.party && kind.key === held.kind.key);
      if (!others.length || others.length >= others[0]!.party_of || others.some((one) => one.blocks.includes(held.handle) || held.blocks.includes(one.handle))) return no("wrong_room_code");
      Object.assign(joins, { fields: others[0]!.fields, party: join.party, party_of: others[0]!.party_of });
    } else {
      const { fields = {}, party_of = 1 } = join;
      if (party_of > held.kind.seats.most || Object.keys(fields).some((name) => !held.kind.match_on.includes(name))) return no("bad_request");
      Object.assign(joins, { fields, ...(party_of > 1 && { party: lettersOf(8), party_of }) });
    }
    socket.serializeAttachment({ ...held, ...joins } satisfies Held);
    socket.send(JSON.stringify({ waiting: joins.party ? { party: joins.party } : {} }));
    await this.#go();
  }
  override webSocketClose(socket: WebSocket) {
    this.#shut(socket);
  }
  override webSocketError(socket: WebSocket) {
    this.#shut(socket);
  }

  /** One word of the app: app-object/rooms.ts. */
  word(word: string, about?: string) {
    for (const socket of this.#open(word === "close" ? undefined : `${word === "cut" ? "k" : "h"} ${about}`)) this.#shut(socket);
  }

  override async alarm() {
    this.#alarm = null;
    await this.#go();
  }

  /** Makes the rooms that can be made now. One run at a time, and whoever joins meanwhile is looked at in the next round. It never throws. */
  #go(): Promise<void> {
    this.#more = true;
    this.#going ??= (async () => {
      for (let round = 0; this.#more; round++) {
        if (round === ROUNDS) return this.#arm(Date.now() + SECOND);
        this.#more = false;
        const now = Date.now();
        this.#sweep(now);
        const all = this.#open().map((socket) => heldOf(socket)!).filter((one): one is Waiting & NonNullable<Held> => one.since !== null);
        const { go, nobody, next } = groups(all, now);
        for (const { handle } of nobody) this.#tell(handle, { nobody: true });
        if (go.length) {
          this.#more = await this.#rooms(go as (Waiting & NonNullable<Held>)[][]);
          if (!this.#more) await this.#arm(Date.now() + 5 * SECOND);
        } else if (next !== null) await this.#arm(next);
      }
    })()
      .catch((error: Error) => report({ event: "line_failed", app: this.ctx.id.name, name: error.name, message: error.message }))
      .finally(() => (this.#going = null));
    return this.#going;
  }

  /** False: the app did not answer, and all wait on for a moment. */
  async #rooms(go: (Waiting & NonNullable<Held>)[][]): Promise<boolean> {
    const known = await appNow(this.env, go[0]![0]!.app);
    if (known === "closed") return this.word("close"), true;
    if (known === "later") return false;
    const said = await Promise.all(
      go.map(async (group) => {
        const parties = [...new Set(group.map(({ party }) => party).filter((party) => party !== null))];
        const sent = group.map(({ handle, ended, party }) => ({ handle, ended, party: party === null ? 0 : parties.indexOf(party) + 1 }));
        try {
          return (await known.app.roomFromLine(group[0]!.kind.key, sent, known.budget, group[0]!.fields)) as FromLine | { refused: string };
        } catch (error) {
          const { name, message } = error as Error;
          report({ event: "line_failed", app: this.ctx.id.name, name, message });
          return null;
        }
      }),
    );
    go.forEach((group, i) => {
      const one = said[i];
      if (!one) return;
      if ("room" in one) for (const { handle } of group) this.#tell(handle, { room: one.room });
      else if ("no" in one) for (const { handle, refused } of one.no) this.#tell(handle, { type: "no", reason: refused });
      else if ("apart" in one) {
        // One blocked the other while they waited, or has more blocks than a connection can hold.
        const [handle, other] = one.apart;
        const [mine, theirs] = [handle, other].map((name) => group.find((each) => each.handle === name)?.party);
        // They would go together again at once, so their party is over. It says the same as to somebody blocked who comes with its code.
        if (mine && mine === theirs) {
          for (const each of group) if (each.party === mine) this.#tell(each.handle, { type: "no", reason: "wrong_room_code" });
          return;
        }
        for (const socket of this.#open(`h ${handle}`)) socket.serializeAttachment({ ...heldOf(socket)!, blocks: [other, ...heldOf(socket)!.blocks].slice(0, 400) } satisfies Held);
      } else {
        const { refused, ...more } = "full" in one ? one.full : one;
        for (const { handle } of group) this.#tell(handle, { type: "no", reason: refused, ...more });
      }
    });
    return said.some((one) => one !== null);
  }

  /** The alarm comes for the next change only. So one person who waits alone costs one or two. */
  async #arm(next: number) {
    if (this.#alarm === undefined) this.#alarm = await this.ctx.storage.getAlarm();
    if (this.#alarm !== null && this.#alarm <= next) return;
    this.#alarm = next;
    await this.ctx.storage.setAlarm(next);
  }
}
