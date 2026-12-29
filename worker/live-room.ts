import { DurableObject } from "cloudflare:workers";
import { PROTOCOL, appObject } from "./app-object";
import type { Worn } from "./app-object/items";
import type { Beginning, Entry, Use } from "./app-object/rooms";
import type { App } from "./apps";
import { birdName } from "./bird-name";
import { guards, roomOf } from "./guard";
import { type Asked, type Wrong, askRules, isThere } from "./ask-rules";
import { type Ending, type Happening, type Line, type State, begin, nextDue, overDays, players, seenBy, staysSeated, step, toMove, turnBegan, turnEnds, wantsAgain, watched } from "./live-room/referee";
import { type Said, clockOf, misfit, questionOf } from "./live-room/rules";
import { isOver } from "./last-day";
import { MOST_BEFORE } from "./messages";
import { ROOMS, RULES } from "./numbers";
import { report } from "./report";
import { type Module, askModule, isModuleThere } from "./rules-module";
import { type RulesAnswer, roomMessage } from "./schemas";
import { LAST_DAY } from "./settings";

/**
 * One match: its seats, its connections and its moves. The rules are in live-room/referee.ts, and here is what they need: a database, an alarm and WebSockets.
 * The connections are Cloudflare's hibernating WebSockets, and there is no timer in memory, so a room sleeps between two moves and costs nothing then.
 * One happening is one row, and the newest row has the whole state. So waking up reads one row.
 * It opens through `liveRoom` in live.ts only, and `app-object/rooms.ts` said before who may come in.
 */

/** The header with who connects, as JSON in `encodeURIComponent`: a name in another script would put the whole header into a warning of the runtime. worker/calls/ writes the whole request, and nobody else reaches it. */
export const ENTER = "X-Room-Enter";
type Place = Pick<App, "id" | "jurisdiction">;
/** `key`: the public key that the connection came with. `from`: the last line that the game has. */
export type Enter = { entry: Entry; app: Place; room: string; key: string; from: number };

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const BUSY = 5; // Milliseconds that we count for one message, call or alarm, as for the object of an app.
const STANDS = 1; // The seat of what a player left behind: `makeFight` in app-object/rooms.ts.
const MESSAGES = 20; // So many messages are one request at Cloudflare.
const RETRY = [5 * SECOND, MINUTE];
const [MOST_TRIES, GIVE_UP] = [24, 48];
const inMatch = ({ phase }: State) => phase === "running" || phase === "over";

/** What the room has to do besides the match. Stored with the state. */
type Desk = {
  rows: number; // All that were written here.
  above: number; // Those above what the app counted ahead, and has heard of. Below 0: so many came back at the end.
  made: number;
  told: number; // `rows` at the last report, and when that was.
  told_at: number;
  requests: number; // Since the last report. `asked_before`: those that were reported.
  asked_before: number;
  busy: number;
  tries: number;
  retry: number | null;
  later: boolean; // The players have heard the end, and the app has not counted it yet.
  free: { seat: number; ban: boolean }[]; // Seats that the app has to hear of: free again, or given up in a match.
  turns: number[]; // Seats to tell that it is their turn.
  turned?: boolean; // Over days the list of a player says whose turn it is, and the app has not heard it yet.
  asked: boolean; // For a rematch.
  remind?: Remind; // Left out until the first look.
};
/** Who is still to be reminded of a turn in a match over days. `began`: which turn that is. Its end can move. `at`: when to look, or null when nothing is left to do. `done`: the seats that had it. */
type Remind = { began: number; at: number | null; done: number[] };
type Hurry = { began: number; ends: number; at: number; done: number[]; seats: number[] };
/** `made.module`: the version of the developer's module that judges this match to its end. Without it their webhook does. */
type Self = { app: Place; room: string; made: Beginning & { module?: string } };
/** Whoever knows the rules. `failed`: writes down for the developer what was wrong. */
type Judge = { ask: (question: object) => Promise<Asked>; there: () => Promise<boolean>; failed: (wrong: Wrong) => Promise<unknown> };
type Loaded = { self: Self; state: State; desk: Desk };
/** What a connection remembers. Null once we closed it. `at`: when it last said something. */
type Held = { seat: number; at: number } | null;
const heldOf = (socket: WebSocket) => socket.deserializeAttachment() as Held;
const bytes = (text: string) => new TextEncoder().encode(text).length;

/** The app as D1 has it, for a room and for the line. After the last day of the service every app is closed. Never its object first: that call would make a new one for an app that is gone. */
export async function appNow(env: Env, place: Place) {
  try {
    const row = await env.DB.prepare(`SELECT iif(w.frozen IS NULL, app.status, 'suspended') AS status, rewound_json IS NOT NULL AS away, ${LAST_DAY}, ${guards()} FROM app JOIN workspace w ON w.id = app.workspace WHERE app.id = ?`)
      .bind(place.id)
      .first<{ status: string; away: number; last_day: string | null; guards: string | null }>();
    if (row?.away) return "later" as const; // It stands at an earlier minute, and comes back.
    if (row?.status !== "live" || isOver(row.last_day)) return "closed" as const;
    return { app: appObject(env, place), budget: roomOf(row.guards) };
  } catch {
    return "later" as const;
  }
}

export class LiveRoom extends DurableObject<Env> {
  #loaded: Loaded | null | undefined;
  /** When the alarm goes off. Undefined: not read yet. */
  #alarm: number | null | undefined;
  #going: Promise<void> | null = null;
  #judging: Promise<void> | null = null;
  #hook: { judge: Judge; until: number } | null = null;
  #out: number | null = null; // When the open question went out.
  #told = 0; // When the app last heard of one that failed.
  #more = false;
  #swept = 0;
  /** Messages of each connection in the last seconds, and refused ones in a row. Lost in sleep, which only comes after quiet seconds. */
  #rate = new WeakMap<WebSocket, { from: number; count: number; refused: number }>();

  /* ---- The database. ---- */

  #sql(query: string, ...values: SqlStorageValue[]) {
    const cursor = this.ctx.storage.sql.exec(query, ...values);
    const rows = cursor.toArray();
    if (this.#loaded) this.#loaded.desk.rows += cursor.rowsWritten;
    return rows;
  }

  /** What is here, or null for a room that nobody began. A look at one writes nothing, so none stays at Cloudflare because of a wrong id. */
  #load(): Loaded | null {
    if (this.#loaded !== undefined) return this.#loaded;
    if (!this.ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'self'").toArray().length) return (this.#loaded = null);
    const [self] = this.ctx.storage.sql.exec<{ app_json: string; room: string; made_json: string }>("SELECT app_json, room, made_json FROM self").toArray();
    const [last] = this.ctx.storage.sql.exec<{ after_json: string }>("SELECT after_json FROM log ORDER BY n DESC LIMIT 1").toArray();
    const { state, desk } = JSON.parse(last!.after_json) as { state: State; desk: Desk };
    this.#loaded = { self: { app: JSON.parse(self!.app_json), room: self!.room, made: JSON.parse(self!.made_json) }, state, desk };
    this.#sweep(); // After a restart connections can be cut, and no close event comes for them.
    this.ctx.waitUntil(this.#go());
    this.ctx.waitUntil(this.#safely(() => this.#judge()));
    return this.#loaded;
  }

  #begin({ app, room, made }: Self) {
    const now = Date.now();
    // Who somebody is stands in their seat only.
    const { stand_in: stands, who = [] } = made;
    made = { ...made, who: undefined, ...(stands && { stand_in: { ...stands, player: null, name: null, look: null, worn: undefined, label: "" } }) };
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(`
        -- The app's id and place, and how the room began: its settings, its data, and its code while it is open.
        CREATE TABLE self (one INTEGER PRIMARY KEY CHECK (one = 1), app_json TEXT NOT NULL, room TEXT NOT NULL, made_json TEXT NOT NULL) STRICT;
        -- Who connected once. handle NULL: hidden, or forgotten. since: the line at which this player sat down. No id of the developer is here.
        CREATE TABLE seat (seat INTEGER PRIMARY KEY, handle TEXT, name TEXT, look_json TEXT, rating INTEGER, label TEXT, party INTEGER NOT NULL, since INTEGER NOT NULL, worn_json TEXT) STRICT;
        -- after_json: the whole state after this line, or '' when more lines came at once.
        CREATE TABLE log (n INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, seat INTEGER, only_seat INTEGER, body TEXT, after_json TEXT NOT NULL) STRICT;
      `);
      // What the developer's server said last: its state, which no player gets, and what each seat sees. A view for everybody has the seat -1.
      if (made.kind.referee === "rules") this.ctx.storage.sql.exec("CREATE TABLE rules (one INTEGER PRIMARY KEY CHECK (one = 1), state_json TEXT, views_json TEXT NOT NULL) STRICT; INSERT INTO rules VALUES (1, NULL, '{}')");
      this.#loaded = {
        self: { app, room, made },
        state: begin(made.mode, made.kind, made.seats, made.computers, now, { short: made.short, last: made.life }),
        desk: { made: now, rows: 0, above: 0, told: 0, told_at: now, requests: 0, asked_before: 0, busy: 0, tries: 0, retry: null, later: false, free: [], turns: [], asked: false },
      };
      this.#sql("INSERT INTO self (one, app_json, room, made_json) VALUES (1, ?, ?, ?)", JSON.stringify(app), room, JSON.stringify(made));
      for (const { seat, handle, name, look, worn, rating, label, party } of [...who, ...(stands ? [{ ...stands, seat: STANDS, handle: stands.player, party: 0 }] : [])])
        this.#sql("INSERT INTO seat (seat, handle, name, look_json, worn_json, rating, label, party, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)", seat, handle, name, look && JSON.stringify(look), worn ? JSON.stringify(worn) : null, rating, label, party);
      this.#sql("INSERT INTO log (n, at, kind, after_json) VALUES (0, ?, 'made', ?)", now, "");
      this.#keep();
    });
  }

  /** The state goes into the newest row. */
  #keep() {
    const { state, desk } = this.#loaded!;
    desk.rows++; // This one.
    this.ctx.storage.sql.exec("UPDATE log SET after_json = ? WHERE n = (SELECT max(n) FROM log)", JSON.stringify({ state, desk }));
  }

  /* ---- One happening. ---- */

  /** Asks the referee, writes the lines down and sends them. `except` hears them another way. Says why nothing happened. */
  #do(happening: Happening, except?: WebSocket): string | undefined {
    const loaded = this.#loaded!;
    const { made } = loaded.self;
    const before = JSON.stringify(loaded.state);
    const was = loaded.state;
    const said = step(loaded.state, made.kind, happening, Date.now(), () => crypto.randomUUID().replaceAll("-", ""));
    const same = !said.lines.length && !said.free.length && JSON.stringify(said.state) === before;
    if (same) return said.no;
    const { desk } = loaded;
    const { rules } = said.state;
    this.ctx.storage.transactionSync(() => {
      loaded.state = said.state;
      if ("judged" in happening && "answer" in happening.judged && rules!.step > was.rules!.step) this.#judged(happening.judged.answer);
      if (made.stand_in?.data !== undefined && rules!.step) {
        delete made.stand_in.data; // The developer's server has it by now, and keeps what it needs in its state.
        this.#sql("UPDATE self SET made_json = ?", JSON.stringify(made));
      }
      if (rules && was.phase === "running" && said.state.phase !== "running") {
        this.#sql("UPDATE rules SET state_json = NULL"); // Nobody needs it any more, and we can't take a player out of it.
      }
      // Also when the match ends in the step in which it starts.
      if (made.module && said.state.phase !== was.phase && !["starting", "running"].includes(said.state.phase)) this.#sql("DELETE FROM module");
      desk.free.push(...said.free);
      // In a match that goes on the seat stays, and only takes no place of its player any more.
      if (inMatch(said.state)) for (const { type, seat } of said.lines) if ((type === "gone" || type === "left") && said.state.seats[seat!]!.status === "gone") desk.free.push({ seat: seat!, ban: false });
      // Nothing stays of whoever leaves before the start: the app does not say it here when they are deleted later.
      for (const { seat } of said.free) {
        this.#sql("DELETE FROM seat WHERE seat = ?", seat);
        this.#sql("UPDATE log SET body = NULL WHERE (seat = ?1 OR only_seat = ?1) AND body IS NOT NULL", seat);
      }
      said.lines.forEach((line, i) => {
        if (line.type === "joined" && "enter" in happening) line.body = this.#shown(line.seat!);
        const last = i === said.lines.length - 1;
        this.#sql("INSERT INTO log (n, at, kind, seat, only_seat, body, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)", line.n, line.at, line.type, line.seat ?? null, line.only ?? null, line.body ? JSON.stringify(line.body) : null, last ? JSON.stringify({ state: said.state, desk: { ...desk, rows: desk.rows + 1 } }) : "");
      });
      if (!said.lines.length) this.#keep();
    });
    if (overDays(made.kind)) this.#turns(said.lines, was);
    for (const socket of this.ctx.getWebSockets()) if (socket !== except && heldOf(socket)) for (const line of said.lines) this.#say(socket, line);
    for (const { seat, ...no } of said.nos) for (const socket of this.#of(seat)) this.#send(socket, { type: "no", ...no });
    if (said.paused) for (const socket of this.ctx.getWebSockets()) if (heldOf(socket)) this.#send(socket, { type: "paused" });
    if (said.view) for (const socket of this.ctx.getWebSockets()) if (heldOf(socket)) this.#send(socket, { type: "view", ...this.#viewOf(heldOf(socket)!.seat) });
    // Whoever has no seat any more has heard it, and that was the last thing.
    for (const { type, seat } of said.lines) if (type === "gone" || type === "left") this.#of(seat!).forEach((socket) => this.#shut(socket));
    if (rules && rules.asked !== null && rules.asked !== was.rules!.asked) this.ctx.waitUntil(this.#safely(() => this.#judge()));
    return said.no;
  }

  /** Keeps what the rules said, in the change that it belongs to. */
  #judged(answer: RulesAnswer) {
    if ("no" in answer || "void" in answer) return;
    const views = answer.view !== undefined ? { "-1": answer.view } : Object.fromEntries(players(this.#loaded!.state).map((seat) => [seat, answer.views![seat]]));
    this.#sql("UPDATE rules SET state_json = ?, views_json = ?", "state" in answer ? JSON.stringify(answer.state) : null, JSON.stringify(views));
  }
  /** What a seat sees in a match that the developer's server judges, and who has to move until when. */
  #viewOf(seat: number) {
    const { state, self } = this.#loaded!;
    const [row] = this.ctx.storage.sql.exec<{ views_json: string }>("SELECT views_json FROM rules").toArray();
    const views = JSON.parse(row!.views_json) as Record<string, unknown>;
    return { step: state.rules!.step, view: views[seat] ?? views["-1"] ?? null, to_move: toMove(state, self.made.kind), turn_ends_at: state.turn_ends, clock: clockOf(state, Date.now()) };
  }

  /** Whoever is not connected hears of their turn by the app. `was`: the state before. */
  #turns(lines: Line[], { rules: was, turn_ends: ended }: State) {
    const { state, desk, self } = this.#loaded!;
    const { rules } = state;
    const next = !rules && lines.some(({ type, body }) => (self.made.kind.moves === "together" ? type === "round" : body && "turn" in body && type !== "ended"));
    const isNew = (seat: number) => (rules ? rules.turn !== was!.turn || !was!.seats.includes(seat) : next);
    const due = toMove(state, self.made.kind);
    if (rules ? rules.turn !== was!.turn || rules.seats.join() !== was!.seats.join() : next || lines.some(({ type }) => type === "move" || type === "done")) desk.turned = true;
    // The end moved while the clock stood still. A second more or less is no news for a list.
    if (state.turn_ends !== null && ended !== null && Math.abs(state.turn_ends - ended) >= MINUTE) desk.turned = true;
    // What waits for the app stays until it is not true any more: whoever moved can be gone a moment later.
    desk.turns = due.filter((seat) => state.seats[seat]!.status === "away" && (isNew(seat) || desk.turns.includes(seat)));
  }
  /** This connection broke, and we last heard of it at `heard`. When their turn began after that, nobody told them yet. */
  #lost(seat: number, heard: number) {
    const { state, desk, self } = this.#loaded!;
    const { kind } = self.made;
    if (overDays(kind) && heard < turnBegan(state, kind) && toMove(state, kind).includes(seat) && !desk.turns.includes(seat)) desk.turns.push(seat);
  }

  /** Who still has to move, and when to look at them. The app knows how early its text goes out, so the first look comes before that can be. A turn below 2 hours has no reminder. */
  #remind(): Hurry | null {
    const { state, desk, self } = this.#loaded!;
    const { kind } = self.made;
    // While the developer's server is asked no clock runs, and whoever has to move may have done it.
    const ends = overDays(kind) && !state.rules?.asks.length ? turnEnds(state, kind) : null;
    const began = turnBegan(state, kind);
    if (ends === null || ends - began < 2 * HOUR) return null;
    const { at, done }: Omit<Remind, "began"> = desk.remind?.began === began ? desk.remind : { at: ends - Math.min(MOST_BEFORE * HOUR, (ends - began) * 0.75), done: [] };
    const seats = toMove(state, kind).filter((seat) => !done.includes(seat));
    return at === null || !seats.length ? null : { began, ends, at, done, seats };
  }
  /** Asks the app to remind them. In the last hour nobody is reminded any more. */
  async #hurry(app: ReturnType<typeof appObject>, { began, ends, done, seats }: Hurry, now: number) {
    const { state, desk, self } = this.#loaded!;
    // Only a message hangs on it, so after a failure it is asked once more, and later.
    const said = await app.roomRemind(self.room, seats.map((seat) => ({ seat, here: state.seats[seat]!.status === "here" })), began, ends, now).catch(() => ({ done: [], at: now + (ends - now) / 2 }));
    desk.remind = { began, at: said.at !== null && said.at <= ends - HOUR ? said.at : null, done: [...done, ...said.done] };
  }

  #send(socket: WebSocket, message: object) {
    try {
      socket.send(JSON.stringify(message));
    } catch {}
  }
  #say(socket: WebSocket, line: Line) {
    const { state, self } = this.#loaded!;
    const { seat: me } = heldOf(socket)!;
    const seen = seenBy(line, me, state, self.made.kind);
    // Whoever is hidden shows no rating to the others, also not at the end.
    if (seen?.ratings) seen.ratings = (seen.ratings as { seat: number }[]).filter(({ seat }) => seat === me || this.#shown(seat).player);
    if (seen) this.#send(socket, line.type === "shown" ? { ...seen, moves: this.#movesOf(line.body!.round as number) } : seen);
  }
  /** All moves of one round, and null for a seat that made none. */
  #movesOf(round: number) {
    const moves = new Map(this.#lines("kind = 'move' AND json_extract(body, '$.round') = ?", round).map(({ seat, body }) => [seat!, body!.move]));
    return this.#loaded!.state.seats.flatMap(({ status }, seat) => (status === "free" ? [] : [{ seat, move: moves.get(seat) ?? null }]));
  }
  #lines(where: string, ...values: SqlStorageValue[]): Line[] {
    return this.ctx.storage.sql
      .exec<{ n: number; at: number; kind: string; seat: number | null; only_seat: number | null; body: string | null }>(`SELECT n, at, kind, seat, only_seat, body FROM log WHERE n > 0 AND ${where} ORDER BY n`, ...values)
      .toArray()
      .map(({ n, at, kind, seat, only_seat, body }) => ({ n, at, type: kind, ...(seat !== null && { seat }), ...(only_seat !== null && { only: only_seat }), ...(body && { body: JSON.parse(body) }) }));
  }

  /** What the others see of whoever has a seat. */
  #shown(seat: number): { player?: string | null; name?: string | null; look?: object | null; worn?: Worn; label?: string | null; rating?: number | null } {
    const [row] = this.ctx.storage.sql.exec<{ handle: string | null; name: string | null; look_json: string | null; worn_json: string | null; rating: number | null; label: string | null }>("SELECT handle, name, look_json, worn_json, rating, label FROM seat WHERE seat = ?", seat).toArray();
    return row ? { player: row.handle, name: row.name, look: row.look_json ? JSON.parse(row.look_json) : null, ...(row.worn_json && { worn: JSON.parse(row.worn_json) as Worn }), label: row.label, rating: row.rating } : {};
  }

  /** Takes away what this player shows no more, also from the line that said who sat down. Nothing new comes in its place: the others heard of nothing. */
  #cover(seat: number, now: Pick<Entry, "handle" | "name" | "look" | "worn" | "rating" | "label">) {
    const was = this.#shown(seat);
    if (!was.label) return; // Nobody, or forgotten.
    const other = (was.player && !now.handle) || (was.name && !now.name);
    const shown = { player: now.handle && was.player, name: now.name && was.name, look: now.look && was.look, ...(now.worn && was.worn && { worn: was.worn }), label: other ? now.label : was.label, rating: now.rating === null ? null : was.rating };
    if (JSON.stringify(shown) === JSON.stringify(was)) return;
    this.#sql("UPDATE seat SET handle = ?, name = ?, look_json = ?, worn_json = ?, rating = ?, label = ? WHERE seat = ?", shown.player!, shown.name!, shown.look ? JSON.stringify(shown.look) : null, shown.worn ? JSON.stringify(shown.worn) : null, shown.rating!, shown.label!, seat);
    this.#sql("UPDATE log SET body = ? WHERE kind = 'joined' AND seat = ? AND body IS NOT NULL", JSON.stringify(shown), seat);
  }

  /* ---- Connections. ---- */

  override async fetch(request: Request) {
    const { entry, app, room, key, from } = JSON.parse(decodeURIComponent(request.headers.get(ENTER)!)) as Enter;
    const no = (refused: string) => Response.json({ refused }, { status: 422 });
    if (!this.#load()) {
      if (!entry.made) return no("no_room");
      this.#begin({ app, room, made: entry.made });
    }
    const loaded = this.#loaded!;
    loaded.desk.requests++;
    loaded.desk.busy += BUSY;
    const { seat } = entry;
    if (!loaded.state.seats[seat]) return no("no_room");
    // Newer than what the referee knows: another player has the seat now, or this one for the first time.
    const fresh = ["free", "expected"].includes(loaded.state.seats[seat]!.status) || loaded.state.seats[seat]!.computer;
    if (fresh && loaded.state.phase === "open") {
      loaded.desk.free = loaded.desk.free.filter((one) => one.seat !== seat);
      // In a private room a seat can have had another player before, whose lines this one never gets.
      const since = loaded.self.made.mode === "private" ? loaded.state.n + 1 : 0;
      this.#sql("INSERT OR REPLACE INTO seat (seat, handle, name, look_json, worn_json, rating, label, party, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", seat, entry.handle, entry.name, entry.look && JSON.stringify(entry.look), entry.worn ? JSON.stringify(entry.worn) : null, entry.rating, entry.label, entry.party, since);
    } else if (!fresh) this.#cover(seat, entry);
    const older = this.#of(seat);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    const refused = this.#do({ enter: seat });
    if (refused) return this.ctx.waitUntil(this.#go()), no(refused); // A clock can have run out before.
    for (const socket of older) this.#shut(socket, 4001, "elsewhere"); // The newest device of a player has the seat.
    this.ctx.acceptWebSocket(server, [`s ${seat}`, `k ${key}`]);
    server.serializeAttachment({ seat, at: Date.now() } satisfies Held);
    this.#hello(server, seat);
    const [row] = this.ctx.storage.sql.exec<{ since: number }>("SELECT since FROM seat WHERE seat = ?", seat).toArray();
    for (const line of this.#lines("n > ? AND n >= ?", from, row?.since ?? 0)) this.#say(server, line);
    this.ctx.waitUntil(this.#go());
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": PROTOCOL } });
  }

  #hello(socket: WebSocket, seat: number) {
    const { state, self } = this.#loaded!;
    const { kind, data, code } = self.made;
    const { phase, round, seed, starts, round_ends, turn, turn_ends, rules } = state;
    const seats = state.seats.map(({ status, computer }, i) => ({ seat: i, status, computer, ...(!computer && this.#shown(i)), ...(computer && self.made.stand_in && { stand_in: true, card: self.made.stand_in.card, ...this.#shown(i) }) }));
    this.#send(socket, {
      type: "hello", now: Date.now(), seat, kind, data, ...(phase === "open" && code && { code }), seats,
      state: phase === "starting" ? "open" : phase === "ending" ? "over" : phase,
      ...(rules
        ? { ...this.#viewOf(seat), moved: state.seats[seat]!.id, paused: rules.paused }
        : round && { round, seed, starts_at: starts, ends_at: round_ends, ...(kind.moves === "turns" && { turn, turn_ends_at: turn_ends }) }),
      last: state.n, ping_every: ROOMS.ping, again_within: ROOMS.again_within,
    });
  }

  #of = (seat: number) => this.ctx.getWebSockets(`s ${seat}`).filter(heldOf);
  /** It is no connection for us from now on, whenever the other side answers. */
  #shut(socket: WebSocket, code = 1000, reason?: string) {
    try {
      socket.serializeAttachment(null);
      socket.close(code, reason);
    } catch {}
  }
  /** Closes a connection, and the seat is away. `broke`: nobody closed it. */
  #cut(socket: WebSocket, code?: number, reason?: string, broke = false) {
    const held = heldOf(socket);
    const heard = held ? this.#heardOf(socket) : 0;
    this.#shut(socket, code, reason);
    if (!held || this.#of(held.seat).length) return;
    this.#do({ drop: held.seat });
    if (broke) this.#lost(held.seat, heard);
  }
  #heardOf = (socket: WebSocket) => Math.max(heldOf(socket)!.at, this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0);
  /** When a seat last pinged or spoke. */
  #heard = (seat: number) => Math.max(0, ...this.#of(seat).map(this.#heardOf));
  /** A seat is here while its connection pinged or spoke a short while ago. */
  #sweep(now = Date.now()) {
    const { state } = this.#loaded!;
    this.#swept = now;
    for (const [seat, { status, computer }] of state.seats.entries()) {
      if (status !== "here" || computer) continue;
      const [lost, live] = [[] as WebSocket[], [] as WebSocket[]];
      const heard = this.#heard(seat);
      for (const socket of this.#of(seat)) (now < this.#heardOf(socket) + ROOMS.late * SECOND ? live : lost).push(socket);
      lost.forEach((socket) => this.#shut(socket));
      if (live.length) continue;
      this.#do({ drop: seat });
      this.#lost(seat, heard);
    }
  }

  override webSocketMessage(socket: WebSocket, text: string | ArrayBuffer) {
    return this.#safely(async () => {
      const held = heldOf(socket);
      if (!held || !this.#load()) return this.#shut(socket);
      const { desk } = this.#loaded!;
      const now = Date.now();
      desk.requests += 1 / MESSAGES;
      desk.busy += BUSY;
      if (now > this.#swept + 30 * SECOND) this.#sweep(now);
      if (now > held.at + 30 * SECOND) socket.serializeAttachment({ ...held, at: now } satisfies Held);
      const rate = this.#rate.get(socket) ?? { from: now, count: 0, refused: 0 };
      this.#rate.set(socket, rate);
      if (now >= rate.from + ROOMS.burst.seconds * SECOND) Object.assign(rate, { from: now, count: 0 });
      let sent: unknown;
      try {
        if (++rate.count > ROOMS.burst.messages || typeof text !== "string" || bytes(text) > ROOMS.bytes.message) throw new Error();
        sent = JSON.parse(text);
      } catch {
        this.#cut(socket, 1008);
        return this.#go();
      }
      const message = roomMessage.safeParse(sent);
      const { id } = (sent ?? {}) as { id?: unknown };
      const no = !message.success ? "bad_request" : "move" in message.data && bytes(JSON.stringify(message.data.move)) > ROOMS.bytes.move ? "too_large" : this.#do({ say: message.data, seat: held.seat });
      if (no) {
        this.#send(socket, { type: "no", reason: no, ...(typeof id === "number" && { id }) });
        // A move that is sent again after a lost connection is no mistake.
        if (no !== "already_moved" && ++rate.refused >= ROOMS.burst.refused) this.#cut(socket, 1008);
      } else rate.refused = 0;
      if (!no && message.success && "leave" in message.data) this.#shut(socket);
      return this.#go();
    });
  }
  override webSocketClose(socket: WebSocket, _code: number, _reason: string, clean: boolean) {
    return this.#safely(async () => {
      if (!heldOf(socket) || !this.#load()) return;
      this.#cut(socket, undefined, undefined, !clean);
      return this.#go();
    });
  }
  override webSocketError(socket: WebSocket) {
    return this.webSocketClose(socket, 1006, "", false);
  }

  /* ---- What the app says. ---- */

  /** One word: app-object/rooms.ts writes them down with their cause. A room that nobody began has nothing to do. */
  async word(word: string, about?: string, more: { app?: Place; room?: string; made?: Beginning; ending?: Ending } = {}) {
    if (!this.#load()) {
      if (word !== "begin" || !more.made) return;
      this.#begin({ app: more.app!, room: more.room!, made: more.made });
    }
    const { state, desk } = this.#loaded!;
    desk.requests++;
    desk.busy += BUSY;
    const seat = about !== undefined && /^\d{1,2}$/.test(about) ? Number(about) : null;
    if (word === "close") return this.#close();
    if (word === "begin") this.#do({ tick: true });
    if (word === "hide" && seat !== null) {
      const { player } = this.#shown(seat);
      if (player) this.#cover(seat, { handle: null, name: null, look: null, rating: null, label: birdName(player) });
    }
    if (word === "cut") for (const socket of seat === null ? this.ctx.getWebSockets(`k ${about}`) : this.#of(seat)) this.#cut(socket);
    if (word === "forget" && seat !== null && state.seats[seat]?.computer) {
      const { made } = this.#loaded!.self;
      if (made.stand_in) made.stand_in.card = {};
      this.#sql("UPDATE self SET made_json = ?", JSON.stringify(made));
      this.#sql("UPDATE seat SET handle = NULL, name = NULL, look_json = NULL, worn_json = NULL, label = NULL, rating = NULL WHERE seat = ?", seat);
    } else if ((word === "gone" || word === "forget") && seat !== null && state.seats[seat]) {
      this.#of(seat).forEach((socket) => this.#shut(socket));
      this.#do({ gone: seat, why: word === "forget" ? "deleted" : "chose" });
      if (word === "forget") {
        if (state.rules) {
          // Their view, and what they sent and nobody was asked about: older states have it too, and only the newest is ever read. Not with SQLite, which reads no JSON that is very deep.
          const [row] = this.ctx.storage.sql.exec<{ views_json: string }>("SELECT views_json FROM rules").toArray();
          this.#sql("UPDATE rules SET views_json = ?", JSON.stringify({ ...JSON.parse(row!.views_json), [seat]: undefined }));
          this.#sql("UPDATE log SET after_json = '' WHERE n < (SELECT max(n) FROM log) AND after_json <> ''");
        }
        this.#sql("UPDATE seat SET handle = NULL, name = NULL, look_json = NULL, worn_json = NULL, label = NULL, rating = NULL WHERE seat = ?", seat);
        this.#sql("UPDATE log SET body = NULL WHERE seat = ? OR only_seat = ?", seat, seat);
      }
      this.#do({ drop: seat });
    }
    if (word === "result" && more.ending) {
      desk.later = false;
      desk.retry = null;
      this.#do({ ending: more.ending, waits: false });
    }
    await this.#go();
  }

  /** A message of the developer's server for one player only, such as their cards. It can come before anybody connects: `begins` then begins the room. */
  async private(seat: number, data: object, begins: Self | null = null): Promise<{ n: number } | { refused: "no_room" }> {
    if (!this.#load() && begins) this.#begin(begins);
    if (!this.#load() || !this.#loaded!.state.seats[seat] || this.#do({ private: data, seat })) return { refused: "no_room" };
    const { n } = this.#loaded!.state;
    await this.#go();
    return { n };
  }

  /** The record, for the developer's server: how the room began, and its lines after `from`, those of what the games reported too. Null when there is none. */
  record(from: number) {
    if (!this.#load()) return null;
    const { made } = this.#loaded!.self;
    const lines = this.#lines("n > ? AND n <= ?", from, from + ROOMS.lines_page);
    return { settings: made.kind, data: made.data, lines: lines.map(({ body, ...line }) => ({ ...line, ...body })), next: from + ROOMS.lines_page < this.#loaded!.state.n ? from + ROOMS.lines_page : null };
  }
  /** The moves of one seat, for the copy of a player's data. */
  moves(seat: number): { round: number; at: string; move: unknown }[] {
    return this.#load() ? this.#lines("kind = 'move' AND seat = ? AND body IS NOT NULL", seat).map(({ at, body }) => ({ round: body!.round as number, at: new Date(at).toISOString(), move: body!.move })) : [];
  }

  /* ---- What the app has to hear. ---- */

  /** What there is to do outside the room, one after the other, and then the alarm. Only one runs at a time: whoever comes meanwhile is looked at in the same round. */
  #go(): Promise<void> {
    this.#more = true;
    this.#going ??= (async () => {
      while (this.#more) {
        this.#more = false;
        while (await this.#next());
        await this.#arm();
      }
    })().finally(() => (this.#going = null));
    return this.#going;
  }

  /** The question that can go out now, or null. */
  #due() {
    const rules = this.#loaded?.state.rules;
    return rules && rules.asked !== null && (rules.next === null || Date.now() >= rules.next) ? rules.asked : null;
  }
  /** Asks the developer's server or their module about what waits, one question after the other. On a lane of its own, so that a slow server holds up no report and no call of the app. */
  #judge(): Promise<void> {
    // Without a question the lane would end before `#judging` has it, and then stand there for ever.
    if (this.#judging || this.#due() === null) return this.#judging ?? Promise.resolve();
    this.#judging = (async () => {
      try {
        for (let asked = false; ; ) {
          const of = this.#due();
          if (of !== null) {
            await this.#ask(this.#loaded!, of);
            asked = true;
          } else if (asked) {
            asked = false;
            await this.#go();
          } else return;
        }
      } finally {
        this.#judging = this.#out = null;
      }
    })();
    return this.#judging;
  }
  async #ask(loaded: Loaded, of: number): Promise<void> {
    const { self, desk } = loaded;
    const from = (this.#out = Date.now());
    await this.#arm(); // An object that stops while it waits asks again.
    const judge = await this.#judgeNow();
    // Whoever sent the move can be deleted by now, and then nothing of it goes out.
    if (this.#loaded !== loaded || loaded.state.rules!.asked !== of) return;
    let said: Said = { failed: "server" };
    if (judge) {
      const [row] = this.ctx.storage.sql.exec<{ state_json: string | null }>("SELECT state_json FROM rules").toArray();
      const { made } = self;
      const question = { room: self.room, kind: made.kind.key, now: from, ...questionOf(loaded.state), ...(made.stand_in?.data !== undefined && { stand_in: { seat: STANDS, house: made.stand_in.house, card: made.stand_in.card, data: made.stand_in.data } }), data: made.data, state: row!.state_json ? JSON.parse(row!.state_json) : null };
      // A move that takes the whole server down would else be asked again and again, and end the match for nobody. So it is asked again only while the server is there, and then no answer is the fault of the move.
      const again = loaded.state.rules!.down > 0 && loaded.state.rules!.asks[0]!.is === "move";
      const down = again && !(await judge.there());
      let answer: Asked = down ? { because: "no_answer", status: null } : await judge.ask(question);
      const wrong = "answer" in answer && this.#loaded === loaded && loaded.state.rules!.asked === of ? misfit(loaded.state, answer.answer) : null;
      if (wrong) answer = { because: wrong, status: made.module ? null : 200 };
      if ("answer" in answer) said = answer;
      else {
        if (this.#loaded !== loaded || loaded.state.rules!.asked !== of) return; // It ended meanwhile, and its module is gone.
        said = { failed: !down && (again || (await judge.there())) ? "event" : "server" };
        this.#hook = null; // Another address can stand there by now.
        if (Date.now() > this.#told + MINUTE) {
          this.#told = Date.now();
          await judge.failed(answer).catch(() => {});
        }
      }
    }
    if (this.#loaded !== loaded) return;
    desk.requests++;
    desk.busy += Date.now() - from; // Whoever waits for an answer can't sleep.
    this.#out = null;
    this.#do({ judged: said, of });
  }
  /** Who judges now. Null: nobody, or the app is closed or away. */
  async #judgeNow(): Promise<Judge | null> {
    const { app, made } = this.#loaded!.self;
    return made.module ? this.#moduleNow(app, made.module) : this.#hookNow(app, RULES.seconds[overDays(made.kind) ? "days" : "usual"]);
  }
  /** The version that this match began with, whatever the app has by now. The app itself is asked for nothing. */
  #moduleNow(app: Place, hash: string): Judge {
    const module: Module = { app: app.id, hash, code: () => this.ctx.storage.sql.exec<{ code: string }>("SELECT code FROM module").one().code };
    return {
      ask: (question) => askModule(this.env, module, question),
      there: () => isModuleThere(this.env, module),
      failed: async ({ because }) => {
        const known = await appNow(this.env, app);
        if (typeof known !== "string") await known.app.moduleFailed(hash, because);
      },
    };
  }
  /** The webhook that judges, kept for a minute, or null when there is none that is on. */
  async #hookNow({ id }: Place, seconds: number): Promise<Judge | null> {
    if (this.#hook && Date.now() < this.#hook.until) return this.#hook.judge;
    const known = await appNow(this.env, this.#loaded!.self.app);
    if (typeof known === "string") return null;
    const hook = await known.app.rulesHook().catch(() => null);
    this.#hook = hook && {
      until: Date.now() + MINUTE,
      judge: {
        ask: (question) => askRules(this.env, id, hook, question, seconds),
        there: () => isThere(this.env, id, hook),
        failed: ({ status, because }) => known.app.rulesFailed(hook.id, { at: new Date().toISOString(), status, because }),
      },
    };
    return this.#hook?.judge ?? null;
  }

  /** One thing. True: look again. */
  async #next(): Promise<boolean> {
    const loaded = this.#loaded;
    if (!loaded) return false;
    const { self, state, desk } = loaded;
    const now = Date.now();
    const again = wantsAgain(state, self.made.kind) && !desk.asked && !desk.later;
    const reports = desk.rows >= desk.told + ROOMS.report || desk.requests >= ROOMS.report || (state.phase === "running" && now >= desk.told_at + DAY);
    const hurry = () => {
      const remind = this.#remind();
      return remind && now >= remind.at ? remind : null;
    };
    if (!desk.free.length && !desk.turns.length && !desk.turned && !hurry() && state.phase !== "starting" && state.phase !== "ending" && !desk.later && !again && !reports) return false;
    if (desk.retry !== null && now < desk.retry) return false;

    const known = await appNow(this.env, self.app);
    if (this.#loaded !== loaded) return false;
    if (known === "closed") return await this.#close(), false;
    if (known === "later") return await this.#fail(), false;
    const { app, budget } = known;
    const { rows } = desk;
    try {
      if (desk.free.length) {
        const free = [...desk.free];
        await app.unseat(self.room, free);
        desk.free = desk.free.filter((one) => !free.includes(one));
      } else if (desk.turns.length || desk.turned) {
        const turns = desk.turns;
        desk.turns = [];
        desk.turned = false;
        // Only a message and the list of a player hang on it, so it is not tried again.
        await app.roomTurn(self.room, { seats: toMove(state, self.made.kind), ends: turnEnds(state, self.made.kind) }, turns).catch(() => {});
      } else if (hurry()) {
        await this.#hurry(app, hurry()!, now);
      } else if (state.phase === "starting") {
        const met = state.seats.flatMap(({ status, computer }, seat) => (!computer && (status === "here" || status === "away" || (status === "expected" && staysSeated(state, self.made.kind))) ? [seat] : []));
        const said = await app.roomStarts(self.room, met);
        if (this.#loaded !== loaded) return false;
        if (!said) return await this.#close(), false;
        self.made.code = null;
        self.made.module = said.module?.hash;
        if (said.module) {
          // While the match runs, so that a new module, or none, changes nothing for it. In the same step as the start, or it could begin without its rules.
          this.#sql("CREATE TABLE IF NOT EXISTS module (one INTEGER PRIMARY KEY CHECK (one = 1), code TEXT NOT NULL) STRICT");
          this.#sql("INSERT OR REPLACE INTO module (one, code) VALUES (1, ?)", said.module.code);
        }
        this.#sql("UPDATE self SET made_json = ?", JSON.stringify(self.made));
        this.#do({ start: true });
      } else if (state.phase === "ending" || desk.later) {
        const verdict = state.verdict!;
        const away = loaded.state.seats.flatMap(({ status }, seat) => (status === "here" ? [] : [seat]));
        const used = this.#used(true);
        const said = await app.roomOver(self.room, verdict, away, used, budget);
        if (this.#loaded !== loaded) return false;
        if (said === null) return await this.#close(), false;
        if (said === "later") {
          // The day is full. The players hear the end now, and it counts after midnight.
          if (!desk.later) this.#do({ ending: { why: verdict.why, counts: verdict.result ? "later" : false, result: verdict.result }, waits: false });
          desk.later = true;
          // Soon after midnight, and always before the record goes.
          await this.#fail((Math.floor(now / DAY) + 1) * DAY + Math.floor(Math.random() * Math.min(10 * MINUTE, (now % DAY) / 2)));
          return false;
        }
        if ("refused" in said) throw new Error(said.refused);
        desk.later = false;
        this.#counted(rows, used);
        this.#do({ ending: said.ending, waits: said.waits });
      } else if (again) {
        desk.asked = true;
        const said = await app.rematch(self.room, players(state), budget);
        if (this.#loaded !== loaded) return false;
        const room = "room" in said ? said.room : null;
        this.#do({ next: room });
        if ("refused" in said) {
          desk.asked = false;
          for (const socket of this.ctx.getWebSockets()) if (heldOf(socket)) this.#send(socket, { type: "no", reason: said.refused });
        }
      } else {
        const used = this.#used(false);
        const said = await app.roomReport(self.room, used, budget);
        if (this.#loaded !== loaded) return false;
        if (said === null) return await this.#close(), false;
        this.#counted(rows, used);
        // A match over days waits for the next day. It is not what used up this one.
        // Nor does one with a module end: its limit only keeps new ones out. It has an end of its own in its lines, its turns and its hours.
        if (said === "limit" && !self.made.module && ["open", "running", "over"].includes(loaded.state.phase)) this.#do(overDays(self.made.kind) && inMatch(loaded.state) ? { rest: (Math.floor(now / DAY) + 1) * DAY } : { end: "limit" });
      }
    } catch (error) {
      if (this.#loaded === loaded) await this.#fail(undefined, error);
      return false;
    }
    if (this.#loaded !== loaded) return false;
    desk.tries = 0;
    desk.retry = null;
    this.#keep();
    return true;
  }

  /** Tries again after a while. */
  async #fail(at?: number, error?: unknown) {
    const { desk, self } = this.#loaded!;
    desk.retry = at ?? Date.now() + (RETRY[desk.tries] ?? HOUR);
    if (++desk.tries === MOST_TRIES) report({ event: "room_stuck", app: self.app.id, room: self.room, ...(error instanceof Error && { name: error.name, message: error.message }) });
    if (desk.tries > GIVE_UP) return this.#end();
    this.#keep();
  }

  /** What was used since the last report. At the end with what the deletion of the record writes, and what is left of the rows that the app counted ahead comes back on the same day. */
  #used(last: boolean): Use {
    const { desk, state, self } = this.#loaded!;
    const ended = last || state.phase === "waits" || state.phase === "ended";
    const over = desk.rows + (ended ? state.n + state.seats.length + 1 : 0) - self.made.booked;
    const sameDay = Math.floor(desk.made / DAY) === Math.floor(Date.now() / DAY);
    const least = last && self.made.mode !== "cup" && sameDay ? -Infinity : Math.min(0, desk.above);
    return { rows: Math.max(least, over) - desk.above, requests: Math.floor(desk.requests), busy: desk.busy, all: { rows: desk.rows, requests: desk.asked_before + Math.floor(desk.requests) } };
  }
  /** The app counted `used`, when so many `rows` were written. What came while it did waits for the next report. */
  #counted(rows: number, used: Use) {
    const { desk } = this.#loaded!;
    desk.above += used.rows;
    desk.told = rows;
    desk.told_at = Date.now();
    desk.requests -= used.requests;
    desk.asked_before += used.requests;
    desk.busy -= used.busy;
  }

  /* ---- The clock and the end. ---- */

  /** One alarm for the next thing of all. It is only set when it has to come earlier: a late one looks, finds nothing due and sets the next. */
  async #arm() {
    if (!this.#loaded) return;
    const { self, state, desk } = this.#loaded;
    // While a report waits for its next try, that time is the one that counts: the report itself stays due.
    const reports = state.phase === "running" && desk.retry === null ? desk.told_at + DAY : null;
    const remind = desk.retry === null ? (this.#remind()?.at ?? null) : null;
    const { kind } = self.made;
    // Over days it looks once after each turn began: for whoever has to move, and was not heard of since.
    const unheard = overDays(kind) ? toMove(state, kind).filter((seat) => state.seats[seat]!.status === "here" && this.#heard(seat) < turnBegan(state, kind)) : [];
    // A question that waits for its next try, or one that is open, for when this object stops before the answer.
    const asks = state.rules && state.rules.asked !== null ? (this.#out !== null ? this.#out + 30 * SECOND : state.rules.next) : null;
    const times = [nextDue(state), desk.retry, reports, remind, asks, ...[...watched(state, kind), ...unheard].map((seat) => this.#heard(seat) + ROOMS.late * SECOND)].filter((time) => time !== null);
    if (!times.length) return;
    const next = Math.max(Date.now(), Math.min(...times));
    if (this.#alarm === undefined) this.#alarm = await this.ctx.storage.getAlarm();
    if (!this.#loaded || (this.#alarm !== null && this.#alarm <= next)) return;
    this.#alarm = next;
    desk.rows++;
    await this.ctx.storage.setAlarm(next);
  }

  override async alarm() {
    this.#alarm = null;
    await this.#safely(async () => {
      if (!this.#load()) return;
      const { state, desk } = this.#loaded!;
      const now = Date.now();
      if (state.forget !== null && now >= state.forget) return this.#end();
      desk.requests++;
      desk.busy += BUSY;
      if (desk.retry !== null && desk.retry <= now) desk.retry = null;
      this.#sweep(now);
      this.#do({ tick: true });
      if (state.until !== null && now >= state.until) {
        this.ctx.getWebSockets().forEach((socket) => this.#shut(socket));
        this.#loaded!.state.until = null;
        this.#keep();
      }
      await Promise.all([this.#go(), this.#judge()]);
      if (this.ctx.storage.kv.get("stuck") !== undefined) this.ctx.storage.kv.delete("stuck");
    });
  }

  /** Nothing is thrown again: after six tries Cloudflare gives up, and then the room would stay for ever. A room that can't read its state tries each hour, and is deleted after a day. */
  async #safely(run: () => Promise<void> | void) {
    try {
      await run();
    } catch (error) {
      this.#loaded = undefined;
      const { kv } = this.ctx.storage;
      const since = kv.get<number>("stuck") ?? Date.now();
      if (Date.now() >= since + DAY) return this.#end();
      kv.put("stuck", since);
      const { name, message } = error as Error;
      report({ event: "room_stuck", app: this.ctx.id.name?.split(":")[0], room: this.ctx.id.name?.split(":")[1], name, message });
      this.#alarm = Date.now() + HOUR;
      await this.ctx.storage.setAlarm(this.#alarm);
    }
  }

  /** The app closed the room, or is gone. It counts for nobody. */
  async #close() {
    if (this.#loaded!.state.phase !== "ended") {
      this.#do({ end: "closed" });
      this.#do({ ending: { why: "closed", counts: false, result: null }, waits: false });
    }
    await this.#end();
  }
  /** Nothing is left: an object goes only when it is empty. */
  async #end() {
    this.ctx.getWebSockets().forEach((socket) => this.#shut(socket));
    this.#loaded = null;
    this.#alarm = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
