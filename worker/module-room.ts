import { DurableObject } from "cloudflare:workers";
import { PROTOCOL } from "./app-object";
import { arrived } from "./app-object/outbox";
import { appNow } from "./live-room";
import { type Answer, ENTER, type Enter, type Event, type Opened, type Opening, type RoomModule, type RoomReport, type RoomWords } from "./module-room-shapes";
import { MODULE_ROOMS } from "./numbers";
import { report } from "./report";
import { type Module, askRoom } from "./rules-module";
import type { Json } from "./schemas";
import { playerHash, post } from "./webhooks";

/**
 * A room that the developer's module runs alone. This is only its host: the lines, what is stored, the clock, and the way of its results. It tells no player anything by itself.
 *
 * The module is asked over a call, and other things happen while it thinks. This order makes a room behave as if each event was over at once. Keep it.
 *
 * On arrival, in one piece and before any wait:
 * 1. The event gets its moment, never an earlier one than the event before. A second try keeps it.
 * 2. A new line takes the place of the player's older one, which is cleared and closed. So only the newest line of a player can say something or break.
 * 3. The event goes to the end of the queue. `away`, `gone`, `timer` and `done` are written down too, so they outlive this object. `join`, `says` and `asks` are not.
 *
 * In turn, one event at a time:
 * 4. The module is asked, and the queue waits for its answer or for the end of its time. An answer after that is thrown away.
 * 5. One change: the state, the timer, the result, who is here, and the event is done. Whoever the module closes is not here any more, so what still waits from that line goes too, and no `away` follows.
 * 6. Then `send`, then `close`, and only to a line whose `join` was written down. A newer line that still waits for its `join` hears nothing and stays.
 *
 * Beside the queue, one at a time: a result on its way to the developer's server. `done` joins the queue when it was taken. Whoever leaves for good is told to the module after that, and no new try begins before the module has heard it.
 * All that waited can find another room than before: after each `await`, look if it is still the same one.
 */

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const BUSY = 5; // Milliseconds that we count for one event, as for a live room.
const MESSAGES = 20; // So many messages are one request at Cloudflare.
const REPORT = 200; // Rows or requests until the app hears of them.
const TRY = 10; // Seconds for one try of a result.
const AGAIN = 30; // The most seconds between two tries of an event that must arrive.
const RETRY = [5 * SECOND, MINUTE]; // Of a report. Then each hour.
const LATEST = 8.64e15; // The last moment that JavaScript knows.
/** Our own reasons to close a line that no kind words: the ticket counts no more, we could not take the line in, and there is no room for one more. */
const [REFUSED, FAILED, FULL] = [1008, 1011, 1013];

type Self = Omit<Opening, "module" | "data">;
/** Stored with the state. `here`: whom the module counts as here, each with the line of their last `join`. `last`: the moment of the newest event. `said`: when a player last came or said something.
 * `heard`: how many messages each player sent in their hour. It goes with the player. `alone`: `timer` and `done` in a row with nobody on the line. `results`: the number of the newest result. `dones`: results in a row that the module gave in its answer to `done`. `going`: since when a try is on its way. The rest is for the report: what was used since the last one, when that was, and what it said of a waiting result. */
type Desk = {
  here: Map<string, string>;
  heard: Map<string, Heard>;
  timer: number | null;
  last: number;
  said: number;
  opened: number;
  events: number;
  alone: number;
  results: number;
  dones: number;
  going: number | null;
  rows: number;
  requests: number;
  busy: number;
  fault: string | null;
  told: number;
  owes: number | null;
};
type Heard = { from: number; count: number };
type Owed = { n: number; result: string; since: number; tries: number; next: number };
type Asked = { reply: Json } | { none: true } | { silent: true };
/** An event in the queue. `n`: its row, when it must arrive. `line`: the one that it came from. `of`: the result that was taken. `end`: whoever waits for it. */
type Waits = { event: Event; at: number; n?: number; line?: string; of?: number; end?: (said: Asked) => void };
/** What a connection remembers. `at`: when its ticket was made. Null once it is no line any more, whenever the other side answers. */
type Held = { id: string; who: string; rules: string | null; at: number; joined: boolean };
type Line = Held & { socket: WebSocket };
/** `gone`: 1 while somebody leaves for good, and 2 once the module has heard it. `before`: older tickets count no more. */
type Refused = { gone: number; before: number };
/** `state`: as JSON, or null once it is over. Then only a result, a mark for old tickets and the last word to the app are left. */
type Room = { self: Self; module: Omit<RoomModule, "code">; state: string | null; desk: Desk; owed: Owed | null; refused: Map<string, Refused>; queue: Waits[]; lines: Map<string, Line>; saved: number };

const heldOf = (socket: WebSocket) => socket.deserializeAttachment() as Held | null;
function shut(socket: WebSocket, code = 1000) {
  try {
    socket.serializeAttachment(null);
    socket.close(code);
  } catch {}
}
/** Whether it was over within so many seconds. It goes on in any case. */
async function within(seconds: number, what: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((done) => void (timer = setTimeout(done, seconds * SECOND, false)));
  try {
    return await Promise.race([what.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}
export class ModuleRoom extends DurableObject<Env> implements RoomWords {
  /** Null: there is none. Undefined: not read yet. */
  #room: Room | null | undefined;
  #alarm: number | null = null;
  #opening: Promise<Opened> | null = null;
  #running = false;
  /** The first event of the queue must arrive and failed. While this is so, what may be dropped is dropped. */
  #retry: { at: number; tries: number } | null = null;
  #trying: Promise<void> | null = null;
  #leaving = new Map<string, Promise<void>>();
  #saying = false;
  #again = { at: 0, tries: 0 };
  #blamed = 0; // When the app last heard of a fault.
  /** Lost in sleep, which only comes after quiet seconds. */
  #heard = new Map<string, Heard>();
  #unsaved = 0; // Messages since the last `#save`.
  /** Runs while a short piece of work is under way. True once that takes long. */
  #slow: ReturnType<typeof setTimeout> | boolean = false;
  #timers = { from: 0, count: 0, until: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    void ctx.blockConcurrencyWhile(async () => void (this.#alarm = await ctx.storage.getAlarm()));
  }

  /* ---- What is stored. ---- */

  #sql<Row extends Record<string, SqlStorageValue>>(query: string, ...values: SqlStorageValue[]) {
    const cursor = this.ctx.storage.sql.exec<Row>(query, ...values);
    const rows = cursor.toArray();
    if (this.#room) this.#room.desk.rows += cursor.rowsWritten;
    return rows;
  }

  /** What is here, or null. A look at an empty object writes nothing, so none stays at Cloudflare because of an old ticket. */
  #load(): Room | null {
    if (this.#room !== undefined) return this.#room;
    if (!this.#sql("SELECT 1 FROM sqlite_master WHERE name = 'self'").length) return (this.#room = null);
    const [self] = this.#sql<{ self_json: string; hash: string; rules: string | null }>("SELECT self_json, hash, rules FROM self");
    const [game] = this.#sql<{ state_json: string | null; desk_json: string }>("SELECT state_json, desk_json FROM game");
    const [owed] = this.#sql<Owed>("SELECT n, result, since, tries, next FROM owed");
    const queue = this.#sql<{ n: number; at: number; event_json: string; line: string | null; of: number | null }>("SELECT n, at, event_json, line, of FROM event ORDER BY n").map(({ n, at, event_json, line, of }): Waits => ({ event: JSON.parse(event_json), at, n, line: line ?? undefined, of: of ?? undefined }));
    const stored = JSON.parse(game!.desk_json) as Omit<Desk, "here" | "heard"> & { here: [string, string][]; heard: [string, Heard][] };
    const desk: Desk = { ...stored, here: new Map(stored.here), heard: new Map(stored.heard), last: Math.max(stored.last, ...queue.map(({ at }) => at)) };
    if (queue.some(({ event }) => event.is === "timer")) desk.timer = null; // It has come already.
    const refused = new Map(this.#sql<{ who_hash: string } & Refused>("SELECT who_hash, gone, before FROM refused").map(({ who_hash, ...one }) => [who_hash, one]));
    const room: Room = (this.#room = { self: JSON.parse(self!.self_json), module: { hash: self!.hash, rules: self!.rules }, state: game!.state_json, desk, owed: owed ?? null, refused, queue, lines: new Map(), saved: Date.now() });
    // A new version of this program, or another machine, cuts lines without a word. And a `join` that still waited is lost.
    for (const socket of this.ctx.getWebSockets()) {
      const held = heldOf(socket);
      if (held?.joined && desk.here.get(held.who) === held.id) room.lines.set(held.who, { ...held, socket });
      else if (held) shut(socket, FAILED);
    }
    for (const [who, line] of desk.here) if (!room.lines.has(who)) this.#keep(room, { is: "away", who }, { line });
    return room;
  }

  #save(room: Room) {
    room.saved = Date.now();
    const heard = [...room.desk.heard].filter(([, { from }]) => room.saved <= from + HOUR);
    this.#unsaved = 0;
    // With the row of this write and that of the alarm after it. A room that sleeps between two moves would never tell them.
    this.#sql("UPDATE game SET state_json = ?, desk_json = ?", room.state, JSON.stringify({ ...room.desk, rows: room.desk.rows + 2, here: [...room.desk.here], heard }));
  }
  /** An event that must arrive. */
  #keep(room: Room, event: Event, { line, of }: Pick<Waits, "line" | "of"> = {}) {
    const at = this.#moment(room);
    const [row] = this.#sql<{ n: number }>("INSERT INTO event (at, event_json, line, of) VALUES (?, ?, ?, ?) RETURNING n", at, JSON.stringify(event), line ?? null, of ?? null);
    const waits: Waits = { event, at, n: row!.n, line, of };
    room.queue.push(waits);
    return waits;
  }
  /** One change of what is stored. When it breaks, the queue is as it was too, so `#stuck` finds everybody who lost something. */
  #change(room: Room, run: () => void) {
    const queue = [...room.queue];
    try {
      this.ctx.storage.transactionSync(run);
    } catch (error) {
      room.queue.splice(0, Infinity, ...queue);
      throw error;
    }
  }
  /** Takes an event out of the queue: it is done, or nobody has to hear it any more. */
  #take(room: Room, waits: Waits) {
    const i = room.queue.indexOf(waits);
    if (i < 0) return; // Somebody took it already.
    room.queue.splice(i, 1);
    if (waits.n !== undefined) this.#sql("DELETE FROM event WHERE n = ?", waits.n);
  }
  /** A newer result takes the place of one that waits. Null: none waits any more. `wait`: until its first try. */
  #owe(room: Room, result: Json, wait = 0) {
    if (result === null) {
      if (room.owed) this.#sql("DELETE FROM owed");
      room.owed = null;
      return;
    }
    const now = Date.now();
    room.owed = { n: ++room.desk.results, result: JSON.stringify(result), since: now, tries: 0, next: now + wait };
    this.#sql("INSERT OR REPLACE INTO owed (one, n, result, since, tries, next) VALUES (1, ?, ?, ?, 0, ?)", room.owed.n, room.owed.result, now, room.owed.next);
  }
  #hash = (room: Room, who: string) => playerHash(this.env, room.self.app.id, who);
  #refuse(room: Room, who: string, more: Partial<Refused>) {
    const id = this.#hash(room, who);
    const now = { gone: 0, before: 0, ...room.refused.get(id), ...more };
    room.refused.set(id, now);
    this.#sql("INSERT OR REPLACE INTO refused (who_hash, gone, before) VALUES (?, ?, ?)", id, now.gone, now.before);
  }
  #moment = ({ desk }: Room) => (desk.last = Math.max(Date.now(), desk.last));

  /* ---- What arrives. Nothing here waits. ---- */

  /** False when something of ours broke on the way. */
  #arrived(run: (room: Room) => void) {
    try {
      const room = this.#load();
      if (!room) return true;
      run(room);
      this.#go();
      return true;
    } catch (error) {
      this.#stuck(error);
      return false;
    }
  }

  override async fetch(request: Request) {
    const enter = JSON.parse(decodeURIComponent(request.headers.get(ENTER)!)) as Enter;
    if (this.#opening) await this.#opening;
    const { 0: page, 1: socket } = new WebSocketPair();
    this.ctx.acceptWebSocket(socket);
    // A refusal comes through the open socket: a page can't read why one never opened.
    let no: number | null = FAILED; // We broke on the way.
    this.#arrived((room) => {
      room.desk.requests++;
      const why = this.#no(room, enter);
      if (why === null) this.#enter(room, enter, socket);
      no = why;
    });
    if (this.#room === null) no = enter.over;
    if (no !== null) shut(socket, no);
    return new Response(null, { status: 101, webSocket: page, headers: { "Sec-WebSocket-Protocol": PROTOCOL } });
  }
  /** Why this ticket opens no line, or null. The rules come first, also in a room that is over: so an old page hears that it is old, and loads the new one. */
  #no({ self, module, state, desk, refused, lines }: Room, { who, rules, at }: Enter) {
    if (module.rules !== null && rules !== module.rules) return self.closes.old;
    if (state === null) return self.closes.over;
    const no = refused.get(this.#hash({ self } as Room, who));
    if (no?.gone) return self.closes.over;
    if (no && at < no.before) return REFUSED;
    const heard = desk.heard.get(who);
    if (heard && Date.now() <= heard.from + HOUR && heard.count > self.messages * MODULE_ROOMS.messages.hour) return self.closes.noisy;
    return !lines.has(who) && lines.size >= MODULE_ROOMS.lines ? FULL : null;
  }
  #enter(room: Room, { who, data, rules, at }: Enter, socket: WebSocket) {
    const older = room.lines.get(who);
    if (older) shut(older.socket, room.self.closes.moved);
    const held: Held = { id: crypto.randomUUID(), who, rules, at, joined: false };
    socket.serializeAttachment(held);
    room.lines.set(who, { ...held, socket });
    const waits: Waits = { event: { is: "join", who, data }, at: this.#moment(room), line: held.id };
    room.desk.said = waits.at;
    if (this.#retry) this.#unjoined(room, waits);
    else room.queue.push(waits);
  }

  /** The line of this connection, while it is the newest one of its player. */
  #lineOf(room: Room, socket: WebSocket) {
    const held = heldOf(socket);
    const line = held && room.lines.get(held.who);
    return line && line.id === held.id ? line : null;
  }
  override webSocketMessage(socket: WebSocket, text: string | ArrayBuffer) {
    const went = this.#arrived((room) => {
      const line = this.#lineOf(room, socket);
      if (!line) return;
      const { who, id } = line;
      const { self, desk, queue } = room;
      desk.requests += 1 / MESSAGES;
      const now = Date.now();
      // By player: a new line is no new count.
      const count = (all: Map<string, Heard>, ms: number) => {
        let heard = all.get(who);
        if (!heard || now > heard.from + ms) all.set(who, (heard = { from: now, count: 0 }));
        return ++heard.count;
      };
      const [soon, hour] = [count(this.#heard, MODULE_ROOMS.messages.seconds * SECOND), count(desk.heard, HOUR)];
      this.#unsaved++;
      if (soon > self.messages || hour > self.messages * MODULE_ROOMS.messages.hour || typeof text !== "string" || Buffer.byteLength(text) > self.message_bytes) return this.#lose(room, line, self.closes.noisy);
      let what: Json;
      try {
        what = JSON.parse(text) as Json;
      } catch {
        if (this.#forgets(room)) this.#save(room); // It is no event, so no turn does it.
        return;
      }
      const at = (desk.said = this.#moment(room));
      if (this.#retry) return this.#lose(room, line, FAILED); // As in `#unheard`.
      const waiting = queue.slice(1).filter(({ event }) => event.is === "says"); // The first one is under way.
      if (waiting.length >= MODULE_ROOMS.waiting.all || waiting.filter(({ event }) => "who" in event && event.who === who).length >= MODULE_ROOMS.waiting.each) return this.#lose(room, line, FAILED);
      queue.push({ event: { is: "says", who, what }, at, line: id });
    });
    if (!went) shut(socket, FAILED); // As in `#unheard`.
  }
  /** Whether a sleep would forget so many messages that somebody who pauses often never reaches their hour's end. */
  #forgets = ({ self }: Room) => this.#unsaved >= Math.ceil(self.messages / 10);
  override webSocketClose(socket: WebSocket) {
    this.#arrived((room) => {
      const line = this.#lineOf(room, socket);
      if (line) this.#lose(room, line);
    });
  }
  override webSocketError(socket: WebSocket) {
    this.webSocketClose(socket);
  }
  /** A line is no more, and the module hears `away`. */
  #lose(room: Room, { socket, who, id }: Line, code?: number) {
    shut(socket, code);
    room.lines.delete(who);
    this.#keep(room, { is: "away", who }, { line: id });
  }
  /** What this line said is lost, so the line closes: its player dials again and knows what got no answer. What they said after it goes too, or the module would hear it in another order. */
  #unheard(room: Room, { event, line: id }: Waits) {
    for (const one of room.queue.filter(({ event, line }) => event.is === "says" && line === id)) this.#take(room, one);
    const line = room.lines.get((event as Event & { who: string }).who);
    if (line && line.id === id) this.#lose(room, line, FAILED);
  }

  override alarm() {
    this.#alarm = null;
    this.#arrived((room) => {
      const { desk } = room;
      const now = Date.now();
      desk.requests++;
      if (now >= this.#forget(room)) return void this.ctx.waitUntil(this.#wipe());
      if (room.state !== null && now >= this.#ends(room)) this.#over(room);
      if (room.state !== null && desk.timer !== null && now >= Math.max(desk.timer, this.#timers.until)) {
        desk.timer = null; // Not written: whoever reads the row of this event knows it.
        this.#keep(room, { is: "timer" });
        // A timer that is always due.
        if (now >= this.#timers.from + 10 * SECOND) this.#timers = { from: now, count: 0, until: 0 };
        if (++this.#timers.count >= MODULE_ROOMS.timers) this.#timers.until = now + SECOND;
      }
      if (this.ctx.storage.kv.get("stuck") !== undefined) this.ctx.storage.kv.delete("stuck");
    });
  }
  #ends = ({ desk }: Room) => Math.min(desk.said + MODULE_ROOMS.quiet * DAY, desk.opened + MODULE_ROOMS.days * DAY);
  /** When nothing may be left, whatever the app says. */
  #forget = ({ desk }: Room) => desk.opened + (MODULE_ROOMS.days + MODULE_ROOMS.owed + 1) * DAY;

  /* ---- What the app says. ---- */

  /** Every word but `open`. When something of ours breaks on the way, the caller hears it and says it again, and the room is read anew. */
  async #told<Said>(run: (room: Room | null) => Promise<Said>) {
    if (this.#opening) await this.#opening;
    try {
      const room = this.#load();
      if (room) room.desk.requests++;
      return await run(room);
    } catch (error) {
      this.#stuck(error);
      throw error;
    }
  }

  async open(opening: Opening): Promise<Opened> {
    const room = this.#opening ? null : this.#load();
    if (room) return room.state === null ? "over" : "open";
    return (this.#opening ??= this.#begin(opening).finally(() => (this.#opening = null)));
  }
  async #begin({ module: { code, ...module }, data, ...self }: Opening): Promise<Opened> {
    const now = Date.now();
    const said = await askRoom(this.env, { app: self.app.id, hash: module.hash, code: () => code }, { event: { is: "open", kind: self.kind, data }, state: null, now });
    if ("because" in said) {
      const blame = async () => {
        const known = await appNow(this.env, self.app);
        if (typeof known !== "string") await known.app.moduleFailed(module.hash, said.because);
      };
      this.ctx.waitUntil(blame().catch(() => {}));
      return "failed";
    }
    const { state, timer, result = null } = said.answer;
    const desk: Desk = { here: new Map(), heard: new Map(), timer: null, last: now, said: now, opened: now, events: 1, alone: 0, results: 0, dones: 0, going: null, rows: 0, requests: 1, busy: BUSY + Date.now() - now, fault: null, told: now, owes: null };
    const room: Room = { self, module, state: JSON.stringify(state), desk, owed: null, refused: new Map(), queue: [], lines: new Map(), saved: now };
    this.#room = room;
    try {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(`
          -- The app, the place, the kind and the module that runs the room. code: '' once it is over.
          CREATE TABLE self (one INTEGER PRIMARY KEY CHECK (one = 1), self_json TEXT NOT NULL, hash TEXT NOT NULL, rules TEXT, code TEXT NOT NULL) STRICT;
          CREATE TABLE game (one INTEGER PRIMARY KEY CHECK (one = 1), state_json TEXT, desk_json TEXT NOT NULL) STRICT;
          -- Events that must arrive, until the module has heard them.
          CREATE TABLE event (n INTEGER PRIMARY KEY, at INTEGER NOT NULL, event_json TEXT NOT NULL, line TEXT, of INTEGER) STRICT;
          CREATE TABLE owed (one INTEGER PRIMARY KEY CHECK (one = 1), n INTEGER NOT NULL, result TEXT NOT NULL, since INTEGER NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL) STRICT;
          -- Whose tickets count no more. Never the id itself.
          CREATE TABLE refused (who_hash TEXT PRIMARY KEY, gone INTEGER NOT NULL, before INTEGER NOT NULL) STRICT, WITHOUT ROWID;
        `);
        this.#sql("INSERT INTO self (one, self_json, hash, rules, code) VALUES (1, ?, ?, ?, ?)", JSON.stringify(self), module.hash, module.rules, code);
        this.#sql("INSERT INTO game (one, desk_json) VALUES (1, '')");
        this.#owe(room, result);
        this.#time(room, timer);
        if (state === null) this.#end(room);
        else this.#save(room);
      });
    } catch (error) {
      this.#room = null;
      throw error;
    }
    this.#go();
    return state === null ? "over" : "open";
  }

  gone(who: string) {
    return this.#told(async (room) => {
      if (!room) return true;
      const id = this.#hash(room, who);
      if (room.refused.get(id)?.gone !== 2) {
        if (!room.refused.get(id)?.gone) this.#refuse(room, who, { gone: 1 });
        const line = room.lines.get(who);
        if (line) {
          shut(line.socket, room.self.closes.over);
          room.lines.delete(who); // No `away`: `gone` says more.
        }
        if (!this.#leaving.has(who)) this.#leaving.set(who, this.#safely(() => this.#leave(room, who, id)).finally(() => this.#leaving.delete(who)));
        this.ctx.waitUntil(this.#leaving.get(who)!);
        await within(MODULE_ROOMS.told, this.#leaving.get(who)!);
      }
      const now = this.#load();
      return !now || now.refused.get(id)?.gone === 2;
    });
  }
  /** First the result that is on its way, and its `done`. Then `gone`, which throws away what still waits: only the module can say it again without them. */
  async #leave(room: Room, who: string, id: string) {
    await this.#tried(room);
    if (this.#room !== room) return;
    if (room.state !== null) {
      const waits = room.queue.find(({ event }) => event.is === "gone" && event.who === who) ?? this.#keep(room, { is: "gone", who });
      const heard = new Promise<unknown>((end) => (waits.end = end));
      this.#go();
      await heard;
    }
    if (this.#room !== room || room.state !== null || room.refused.get(id)?.gone === 2) return;
    // It is over, and nobody can take them out of the result any more. So it goes, for the others too.
    this.#owe(room, null);
    this.#refuse(room, who, { gone: 2 });
    this.#go();
  }

  cut(who: string, now: number) {
    return this.#told(async (room) => {
      if (!room || room.state === null) return true;
      if (now > (room.refused.get(this.#hash(room, who))?.before ?? 0)) this.#refuse(room, who, { before: now });
      const line = room.lines.get(who);
      if (line && line.at < now) this.#lose(room, line, REFUSED);
      this.#go();
      return true;
    });
  }

  end() {
    return this.#told(async (room) => {
      if (!room) return true;
      if (room.state !== null) this.#over(room);
      this.#owe(room, null);
      const none = await within(MODULE_ROOMS.told, this.#tried(room));
      if (this.#room !== room) return !this.#load();
      if (none) await this.#wipe();
      return none;
    });
  }

  follow({ hash, code, rules }: RoomModule) {
    return this.#told(async (room) => {
      if (!room || room.module.hash === hash) return true;
      // A call that is under way still ends with the older version, and the next one asks this one.
      this.#sql("UPDATE self SET hash = ?, rules = ?, code = ?", hash, rules, room.state === null ? "" : code);
      room.module = { hash, rules };
      if (this.#retry) this.#retry.at = 0; // It may be better at what the older one could not do.
      if (rules !== null) for (const line of [...room.lines.values()]) if (line.rules !== rules) this.#lose(room, line, room.self.closes.old);
      this.#go();
      return true;
    });
  }

  ask(what: Json): Promise<Asked> {
    return this.#told<Asked>(async (room) => {
      if (!room || room.state === null) return { none: true };
      if (this.#retry) return { silent: true };
      const waits: Waits = { event: { is: "asks", what }, at: this.#moment(room) };
      const said = new Promise<Asked>((end) => (waits.end = end));
      room.queue.push(waits);
      this.#go();
      if (await within(MODULE_ROOMS.told, said)) return said;
      if (room.queue.indexOf(waits) > 0) this.#take(room, waits); // Not when it is under way.
      return { silent: true };
    });
  }

  /* ---- One event after the other. ---- */

  /** Looks at all that there is to do. Each part does nothing when it is at work already. */
  #go() {
    this.ctx.waitUntil(this.#safely(() => this.#run()));
    this.#beside();
  }
  #beside() {
    this.#deliver();
    this.ctx.waitUntil(this.#safely(() => this.#say()));
    this.#arm();
  }

  async #run() {
    if (this.#running) return;
    this.#running = true;
    try {
      for (let room; (room = this.#room)?.queue.length && !(this.#retry && Date.now() < this.#retry.at); this.#beside()) await this.#turn(room, room.queue[0]!);
    } finally {
      this.#running = false;
    }
    this.#beside(); // Once more, for the clock: while this ran, it was only on guard.
  }

  /** The version that the room runs with. The code is read before the call: it can be gone a moment later. */
  #module({ self, module: { hash } }: Room): Module {
    const [row] = this.#sql<{ code: string }>("SELECT code FROM self");
    return { app: self.app.id, hash, code: () => row!.code };
  }

  async #turn(room: Room, waits: Waits) {
    const { event, at } = waits;
    const { desk } = room;
    // Whoever is not here can't go away, and a newer result has taken the place of the one that arrived.
    if ((event.is === "away" && !desk.here.has(event.who)) || (event.is === "done" && waits.of !== desk.results)) return this.#take(room, waits);
    const from = Date.now();
    const said = await askRoom(this.env, this.#module(room), { event, state: JSON.parse(room.state!) as Json, now: at });
    if (room.queue[0] !== waits) return; // The room ended meanwhile.
    desk.events++; // The question itself is a request to the Worker of the module, and none to this object.
    desk.busy += BUSY + Date.now() - from;
    if ("because" in said) return this.#failed(room, waits, said);
    const { answer } = said;
    this.#retry = null;
    if (event.is === "asks") return this.#take(room, waits), waits.end!({ reply: answer.reply ?? null });

    const over = answer.state === null;
    const state = JSON.stringify(answer.state);
    const stands = () => JSON.stringify([desk.timer, desk.results, desk.dones, desk.heard.size, ...desk.here]);
    const before = stands();
    const rang = room.queue.some(({ event }) => event.is === "timer"); // Only its row says that the stored timer is used up.
    const closed: { who: string; code: number; id: string }[] = [];
    let left: Waits[] | null = null; // What still waited when the game ended.
    this.#change(room, () => {
      if (event.is === "join") desk.here.set(event.who, waits.line!);
      if (event.is === "away" || event.is === "gone") desk.here.delete(event.who);
      if (event.is === "gone") {
        desk.heard.delete(event.who);
        this.#refuse(room, event.who, { gone: 2 });
        this.#owe(room, null);
      }
      const { result = null } = answer;
      // A module that gives its result in every answer would get a `done` for each one without an end.
      if (event.is === "done") desk.dones = result === null ? 0 : desk.dones + 1;
      const above = event.is === "done" ? desk.dones - MODULE_ROOMS.dones : 0;
      if (result !== null) this.#owe(room, result, above > 0 ? Math.min(MINUTE, 2 ** (above - 1) * SECOND) : 0);
      for (const [who, code] of answer.close ?? []) {
        const id = desk.here.get(who);
        if (id === undefined) continue;
        desk.here.delete(who);
        closed.push({ who, code, id });
        for (const one of room.queue.filter((one) => one !== waits && one.line === id && (one.event.is === "says" || one.event.is === "away"))) this.#take(room, one);
      }
      this.#time(room, answer.timer);
      this.#take(room, waits);
      if (room.lines.size || event.is === "join" || event.is === "says") desk.alone = 0;
      else if (event.is === "timer" || event.is === "done") desk.alone++;
      // In the same change as the event: a game that ended must not come back without it.
      if (over || desk.events >= MODULE_ROOMS.events || desk.alone >= MODULE_ROOMS.alone) return void (left = this.#end(room));
      if (state === room.state && !rang && before === stands() && Date.now() < room.saved + MINUTE && !this.#forgets(room)) return;
      room.state = state;
      this.#save(room);
    });

    if (event.is === "join") {
      const line = room.lines.get(event.who);
      if (line && line.id === waits.line) {
        line.joined = true;
        const { socket, ...held } = line;
        socket.serializeAttachment(held satisfies Held);
      }
    }
    for (const [who, what] of answer.send ?? []) {
      const line = room.lines.get(who);
      if (line?.joined)
        try {
          line.socket.send(JSON.stringify(what));
        } catch {} // It is closing.
    }
    for (const { who, code, id } of closed) {
      const line = room.lines.get(who);
      if (line?.id !== id) continue; // A newer one has its place already.
      shut(line.socket, code);
      room.lines.delete(who);
    }
    if (left) this.#bye(room, left);
    waits.end?.({ none: true });
  }

  /** When the module wants to be asked again. Undefined: as it was. */
  #time(room: Room, timer: Answer["timer"]) {
    if (timer === undefined) return;
    const next = timer === null ? null : Math.min(Math.max(Math.ceil(timer), 0), LATEST);
    // One came while this event had its turn. It still counts when the new moment is not after it, and else it is as if it never came.
    const came = room.queue.find(({ event }, i) => i && event.is === "timer");
    if (came && next !== null && next <= came.at) return;
    if (came) this.#take(room, came);
    room.desk.timer = next;
  }

  #failed(room: Room, waits: Waits, { because, late }: { because: string; late?: true }) {
    const { at, n } = waits;
    room.desk.fault = because;
    const drop = (one: Waits) => {
      this.#take(room, one);
      if (one.event.is === "join") this.#unjoined(room, one);
      if (one.event.is === "says") this.#unheard(room, one);
      one.end?.({ silent: true });
    };
    if (n === undefined) drop(waits);
    // So that nobody who leaves for good stands behind 200 messages of 5 seconds each.
    if (late) for (const one of room.queue.filter(({ event }) => event.is === "says")) drop(one);
    if (n === undefined) return;
    if (Date.now() >= at + MODULE_ROOMS.keep * SECOND) return this.#over(room);
    const tries = this.#retry?.tries ?? 0;
    this.#retry = { at: Date.now() + Math.min(AGAIN, 2 ** tries) * SECOND, tries: tries + 1 };
    for (const one of room.queue.filter(({ n }) => n === undefined)) drop(one);
  }
  /** The module did not take somebody in. If it still counts them as here, from their older line, it hears that they are away. */
  #unjoined(room: Room, { event, line: id }: Waits) {
    const { who } = event as Event & { who: string };
    for (const one of room.queue.filter(({ event, line }) => event.is === "says" && line === id)) this.#take(room, one);
    const line = room.lines.get(who);
    if (line?.id !== id) return; // It broke by itself, or a newer one took its place: then more is on its way.
    shut(line!.socket, FAILED);
    room.lines.delete(who);
    if (room.desk.here.has(who) && !room.queue.some(({ event }) => event.is === "away" && event.who === who)) this.#keep(room, { is: "away", who }, { line: id });
  }

  /** The game is over, by the module or by a limit. A result that waits still goes out, and a mark stays for old tickets until the app has heard it. */
  #over(room: Room) {
    let left: Waits[] = [];
    this.#change(room, () => (left = this.#end(room)));
    this.#bye(room, left);
  }
  /** What is stored of that. Call it inside `#change`, and `#bye` after it with what still waited. */
  #end(room: Room) {
    const { desk, queue } = room;
    const left = queue.splice(0);
    if (left.some(({ n }) => n !== undefined)) this.#sql("DELETE FROM event");
    this.#sql("UPDATE self SET code = ''");
    room.state = null;
    desk.here.clear();
    desk.heard.clear();
    desk.timer = null;
    this.#save(room);
    return left;
  }
  #bye({ lines, self }: Room, left: Waits[]) {
    for (const { socket } of lines.values()) shut(socket, self.closes.over);
    lines.clear();
    this.#retry = null;
    for (const { end } of left) end?.({ none: true });
  }

  /* ---- The result. ---- */

  /** Null: none goes out now. While somebody leaves for good it could have them in it. */
  #nextTry({ owed, refused, desk }: Room) {
    if (!owed || [...refused.values()].some(({ gone }) => gone === 1)) return null;
    // After a restart nobody knows how the last try went, so it counts as open until its time is over.
    return Math.max(owed.next, desk.going === null ? 0 : desk.going + TRY * SECOND);
  }
  #deliver() {
    const next = this.#room && this.#nextTry(this.#room);
    if (this.#trying || typeof next !== "number" || Date.now() < next) return;
    const room = this.#room!;
    this.#trying = this.#safely(() => this.#try(room)).finally(() => {
      this.#trying = null;
      this.#go();
    });
    this.ctx.waitUntil(this.#trying);
  }
  /** Waits until no result is on its way. */
  async #tried(room: Room) {
    for (;;) {
      const { going } = room.desk;
      if (this.#trying) await this.#trying;
      else if (this.#room === room && going !== null && Date.now() < going + TRY * SECOND) await new Promise((done) => setTimeout(done, going + TRY * SECOND - Date.now()));
      else return void (room.desk.going = null);
    }
  }

  async #try(room: Room) {
    const { self, desk } = room;
    const from = Date.now();
    const known = await appNow(this.env, self.app);
    const said = typeof known === "string" ? known : await known.app.moduleRoomHook(self.place.id).catch(() => "later" as const);
    if (this.#room !== room) return;
    if (said === null || said === "closed") return this.#wipe();
    const { owed } = room;
    if (!owed || this.#nextTry(room) === null) return; // Somebody leaves.
    const hook = said === "later" ? null : said.hook;
    let status: number | null = null;
    if (hook) {
      desk.going = Date.now();
      this.#save(room);
      const res = await post(this.env, self.app.id, hook, JSON.stringify({ id: `${self.place.id}:${owed.n}`, type: "room.result", data: { room: self.key, kind: self.kind, n: owed.n, result: JSON.parse(owed.result) } }), TRY);
      await res?.body?.cancel().catch(() => {});
      if (this.#room !== room) return;
      status = res?.status ?? null;
    }
    const now = Date.now();
    desk.requests++;
    desk.busy += now - from;
    const newest = room.owed?.n === owed.n;
    this.ctx.storage.transactionSync(() => {
      desk.going = null;
      if (arrived(status)) {
        if (newest) {
          this.#owe(room, null);
          if (room.state !== null) this.#keep(room, { is: "done" }, { of: owed.n });
        }
      } else {
        if (said !== "later") desk.fault = !hook ? "no_webhook" : status === null ? "webhook_no_answer" : `webhook_${status}`;
        if (newest && now >= owed.since + MODULE_ROOMS.owed * DAY) {
          this.#owe(room, null);
          console.log(JSON.stringify({ event: "module_result_dropped", app: self.app.id, room: self.place.id }));
        } else if (newest) {
          owed.next = now + (now < owed.since + DAY ? Math.min(MINUTE, 2 ** owed.tries * SECOND) : 15 * MINUTE);
          owed.tries++;
          this.#sql("UPDATE owed SET tries = ?, next = ?", owed.tries, owed.next);
        }
      }
      this.#save(room);
    });
  }

  /* ---- What the app has to hear, beside the game. ---- */

  /** Since when a result waits that was not taken at once. */
  #owes = ({ owed }: Room) => (owed?.tries ? owed.since : null);
  #isEmpty = ({ state, owed, desk }: Room) => state === null && !owed && !this.#trying && desk.going === null;
  /** When there is something to say, or 0 for now. */
  #news(room: Room) {
    const { desk } = room;
    if (this.#isEmpty(room) || this.#owes(room) !== desk.owes || desk.rows >= REPORT || desk.requests >= REPORT) return this.#again.at;
    return Math.max(this.#again.at, desk.fault === null ? desk.told + DAY : this.#blamed + MINUTE); // Once a day in any case: so a room that missed a word finds out.
  }
  async #say() {
    const room = this.#room;
    if (this.#saying || !room || Date.now() < this.#news(room)) return;
    this.#saying = true;
    try {
      const { desk, self } = room;
      const said: RoomReport = { rows: desk.rows, requests: Math.floor(desk.requests), busy: Math.round(desk.busy), owes: this.#owes(room), fault: desk.fault, over: this.#isEmpty(room) };
      const known = await appNow(this.env, self.app);
      const heard = typeof known === "string" ? known : await known.app.moduleRoomReport(self.place.id, said).catch(() => "later" as const);
      if (this.#room !== room) return;
      if (heard === "later") return void (this.#again = { at: Date.now() + (RETRY[this.#again.tries] ?? HOUR), tries: this.#again.tries + 1 });
      if (heard === null || heard === "closed" || said.over) return await this.#wipe();
      this.#again = { at: 0, tries: 0 };
      if (said.fault !== null) this.#blamed = Date.now();
      if (desk.fault === said.fault) desk.fault = null;
      desk.rows -= said.rows;
      desk.requests -= said.requests;
      desk.busy -= said.busy;
      desk.told = Date.now();
      desk.owes = said.owes;
      this.#save(room);
    } finally {
      this.#saying = false;
      if (this.#room === room) this.#beside();
    }
  }

  /* ---- The clock and the end. ---- */

  /**
   * One alarm for the next thing of all. It may come up to a minute early: then it finds nothing due, and is set again.
   * Cloudflare books an alarm that moves forward before it stores the change, and holds back what the room says until then. So work under way gets its guard only when it takes longer than a second:
   * else each line that breaks would move the alarm twice, and the player who dials again would wait for it. When the object stops within that second, the next call or the alarm that stands finds the work, so until then no alarm moves back.
   * Nobody dials a room that is over, so its work has the guard from the start.
   */
  #arm() {
    const room = this.#room;
    if (!room) return;
    const now = Date.now();
    const { desk, state, queue } = room;
    const times = [this.#forget(room)];
    let busy = this.#saying; // Something is under way, and this object could stop in the middle of it.
    if (!busy) times.push(this.#news(room));
    if (state !== null) times.push(this.#ends(room));
    if (desk.timer !== null) times.push(Math.max(desk.timer, this.#timers.until));
    if (queue.some(({ n }) => n !== undefined)) {
      if (this.#running || !this.#retry) busy = true;
      else times.push(this.#retry.at);
    }
    const result = this.#nextTry(room);
    if (this.#trying) busy ||= result !== null;
    else if (result !== null) times.push(result);
    const first = this.#alarm === null;
    const guarded = this.#slow === true || first || state === null;
    if (busy && guarded) times.push(now + 30 * SECOND);
    if (busy && this.#slow === false)
      this.#slow = setTimeout(() => {
        this.#slow = true;
        this.#arm();
      }, SECOND);
    if (!busy) {
      if (typeof this.#slow !== "boolean") clearTimeout(this.#slow);
      this.#slow = false;
    }
    const next = Math.max(now, Math.min(...times));
    if (this.#alarm !== null && this.#alarm <= next && (next < this.#alarm + MINUTE || (busy && !guarded))) return;
    this.#alarm = next;
    desk.rows++;
    // What was stored before it is confirmed by itself. With no alarm left, the one that just rang may only count as done once the next one is stored.
    this.ctx.waitUntil(this.ctx.storage.setAlarm(next, { allowUnconfirmed: !first }));
  }

  async #safely(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      this.#stuck(error);
    }
  }
  /** Something of ours broke. The next event reads all from the database again. A room that can't be read tries a few times at once and then each hour, and goes after a day. */
  #stuck(error: unknown) {
    const now = Date.now();
    if (this.#room === null) return;
    const { kv } = this.ctx.storage;
    const app = this.#room?.self.app.id;
    const { lines } = this.#room ?? {};
    const queue = this.#room?.queue.splice(0) ?? [];
    this.#room = undefined;
    this.#retry = null;
    for (const { event, line: id, end } of queue) {
      const line = event.is === "says" ? lines?.get(event.who) : undefined;
      if (line && line.id === id) shut(line.socket, FAILED); // As in `#unheard`. The next load finds that they are away.
      end?.({ silent: true });
    }
    const since = kv.get<number>("stuck") ?? now;
    if (now >= since + DAY) return this.ctx.waitUntil(this.#wipe());
    kv.put("stuck", since);
    const { name, message } = error as Error;
    // What could not be read as JSON would stand in the message.
    report({ event: "room_stuck", app, room: this.ctx.id.name, name, message: error instanceof SyntaxError ? "" : message });
    this.#alarm = now + (now < since + MINUTE ? 5 * SECOND : HOUR);
    this.ctx.waitUntil(this.ctx.storage.setAlarm(this.#alarm));
  }

  /** Nothing is left: an object goes only when it is empty. */
  async #wipe() {
    const room = this.#room;
    this.#room = null;
    this.#retry = null;
    this.#alarm = null;
    for (const socket of this.ctx.getWebSockets()) if (heldOf(socket)) shut(socket, room?.self.closes.over ?? FAILED);
    for (const { end } of room?.queue.splice(0) ?? []) end?.({ none: true });
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
