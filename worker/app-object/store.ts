import { DAY, MOST, dateOf, iso } from "./day";
import { createTables } from "./schema";
import type { Room } from "../guard";
import { NOTHING_HERE, type Reason } from "../reasons";
import type { Ranked, Reads } from "./groups";
import type { PartLife } from "./parts";
import type { Rules } from "./setup";
import type { CupPages, OpenCup } from "./tournament";
import type { Usual } from "./unusual";

export { DAY, dateOf, iso };

/** A few small values that a developer adds to an entry or a player. We store them and give them back. */
export type Small = Record<string, string | number | boolean>;

/** What was done on a day: the action, how often it was sent, and its amounts together. A list and no object: an action can be called `constructor`. */
export type Did = [action: string, times: number, amount: number];
/** So many different actions of a day have a line of their own. The rest is one line, or a game that puts a number in each name would fill the day. */
export const MOST_ACTIONS = 100;

/** The counts of a day, each a column of `usage_day`. `open_calls`, `open_saves`, `open_social`, `open_friends`, `open_taken`, `saves` and `friends` are the rows that calls of this kind wrote, and `open_players` and `open_month_players` are people: made.ts. `NEW_COUNTS` are the rows of the parts in `PART_SHARES` there: `open_` for games, and without it for a server, an event and the alarm. A new count needs a column and its name here. */
export const NEW_COUNTS = ["messages", "open_invites", "invites", "open_items", "items", "open_rooms", "rooms", "open_cups", "cups", "open_creations", "creations", "open_crashes"] as const;
export const COUNTS = [
  ...["events", "requests", "players", "month_players", "new_players", "week_players", "open_calls", "open_players", "open_month_players", "open_saves", "open_social", "open_friends", "open_taken", "saves", "friends", "rows_read", "busy_ms"] as const,
  ...NEW_COUNTS,
] as const;
export type Count = (typeof COUNTS)[number];
/** One call in so many that writes nothing is counted, for all of them. To count each one would cost a row for each read. */
export const SAMPLE = 50;
/** A large read stands for fewer others, so that one count adds no more rows than this, unless the read alone has more. One of a whole large game, taken 50 times, would close the day for everybody. */
const MOST_COUNTED = 100_000;
/** An object is awake for about so long for one call, and one more millisecond for so many rows that it reads. Estimated: nothing tells us. */
const [CALL_MS, READS_IN_A_MS] = [5, 100];
/** What the object says to D1 in steps: worker/usage.ts. */
type Totals = { rows: number; requests: number; reads: number };
/** What an app used, before it is written down. */
type Used = Record<Count, number> & { refused: Record<string, number>; actions: Did[] };
/** Thrown when one change writes more than its call may. `capped` turns it into the refusal. */
const TOO_LARGE = new Error("This change writes too many rows.");
const none = (): Used => ({ ...(Object.fromEntries(COUNTS.map((count) => [count, 0])) as Record<Count, number>), refused: {}, actions: [] });

/** The list of a day with more in it. */
export function addActions(day: string, more: Did[]) {
  if (!more.length) return day;
  const all = new Map((JSON.parse(day) as Did[]).map(([action, ...sums]) => [action, sums]));
  for (const [action, times, amount] of more) {
    const name = all.has(action) || all.size - Number(all.has("")) < MOST_ACTIONS ? action : "";
    const [before, sum] = all.get(name) ?? [0, 0];
    all.set(name, [before + times, Math.min(MOST, sum + amount)]);
  }
  return JSON.stringify([...all].map(([action, sums]) => [action, ...sums]));
}

/** Thrown while the app stands at an earlier minute: worker/backup.ts. Whoever sends it again later is served: worker/app.ts. */
export const AWAY = "This app is being restored. Send the same again later.";

/** So many steps stay in memory, and a part counts as PART more, so that many small parts have an end too. */
const [MOST_STEPS, PART] = [100_000, 100];
/**
 * The steps of `tally` for the parts of boards that were read last, so that a place does not read them all again. A part is here whole or not at all.
 * `recount` in score.ts is the one place that writes that table, and it moves them here too. What writes it in another way calls `Store.forget`.
 */
class Steps {
  #parts = new Map<string, Map<number, number>>();
  #size = 0;
  #key = (board: number, period: string, segment: string) => JSON.stringify([board, period, segment]);
  /** The count of each step. Undefined when it must be read. */
  of(board: number, period: string, segment: string): ReadonlyMap<number, number> | undefined {
    return this.#parts.get(this.#key(board, period, segment));
  }
  /** Keeps a part that was just read. Not an empty one: anybody can ask for periods that never were. */
  keep(board: number, period: string, segment: string, steps: Map<number, number>) {
    const size = steps.size + PART;
    if (!steps.size || size > MOST_STEPS) return;
    if (this.#size + size > MOST_STEPS) this.clear();
    this.#parts.set(this.#key(board, period, segment), steps);
    this.#size += size;
  }
  move(board: number, period: string, segment: string, step: number, by: number) {
    const part = this.#parts.get(this.#key(board, period, segment));
    if (!part) return;
    const before = part.size;
    const count = (part.get(step) ?? 0) + by;
    if (count > 0) part.set(step, count);
    else part.delete(step);
    this.#size += part.size - before;
    if (this.#size > MOST_STEPS) this.clear();
  }
  clear() {
    this.#parts.clear();
    this.#size = 0;
  }
}

/** One message for a player who is in the game. */
export type Note = { handle: string; message: object };

/** The way to an app's tables, once createTables has made them. It counts what the app uses, and the rows written, because Cloudflare bills each one. */
export class Store {
  #storage: DurableObjectStorage;
  #rows = 0;
  #booked = 0; // Rows taken ahead: `book`.
  #used = none();
  #day = ""; // The day that these counts belong to.
  #once = Infinity; // The most rows of one change in the call that runs.
  #end = Infinity; // Where `#rows` stops in the change that runs.
  #trial = false; // `undone` runs.
  #apart = 0; // The rows of the change that runs which `under` gave to another count.
  #held?: { lines: number; rows: number }; // `together` runs: how many lines of the day it did not write, and where `#rows` stood at the last one.
  #opens?: { day: string; n: number };
  /** The rows that every query so far read. */
  rowsRead = 0;
  /** Whether this app is known to send nothing to Steam: app-object/steam.ts. Whatever connects it takes this away. */
  offSteam = false;
  #from = 0; // Where `rowsRead` stood when it was last written down.
  #writes = 0; // How often the line of the day was written.
  #grew?: { before: Totals & { opens: number }; after: Totals & { opens: number } }; // Since `passed` last looked.
  /** Whether this read is the one that counts for so many. A field, so that a test can say it. */
  static lucky = (times: number) => Math.random() * times < 1;
  /** The time that the object waited for somebody else, in milliseconds. It lands with the next change. */
  awake(ms: number) {
    this.#used.busy_ms += Math.max(0, Math.round(ms));
  }
  /** Whose connections a change closes, or all: online.ts. They close right after it, before anything else can run, and not at all when it is undone. */
  #left: string[] | "all" = [];
  leave(who: { handle: string }[] | "all") {
    if (who === "all") this.#left = "all";
    else if (this.#left !== "all") for (const { handle } of who) this.#left.push(handle);
  }
  /** Closes them. Set by the object, which holds the connections. */
  left?: (who: string[] | "all") => void;
  /** Whether a change would be lost, because the app is not the one of now, or is about to leave it. */
  away = () => false;
  #takeLeft() {
    const who = this.#left;
    this.#left = [];
    return who;
  }

  /** What a change says to players who are in the game now: inbox.ts. It goes out right after the change, and not at all when it is undone. */
  #notes: Note[] = [];
  note(handle: string, message: object) {
    this.#notes.push({ handle, message });
  }
  /** Sends them. Set by the object, as `left`. */
  say?: (notes: Note[]) => void;
  /** Whether this player has an open connection. Never for an answer: nobody may learn it but the player. Set by the object. */
  isHere = (_handle: string): boolean => false;
  /** Whether what runs is undone at its end: a replay, a simulation, a made-up player. Nobody hears of it. */
  get onTrial() {
    return this.#trial;
  }

  /** While a restore runs an old merge again: `queue` in outbox.ts and `send` in inbox.ts write nothing, because everybody heard of it then. */
  quiet = false;

  /** Whether this copy can run a module of the developer: rules-module.ts. Set by the object. */
  loader = false;

  /** Whether a change wrote a word for a room: rooms.ts. The object sends it beside the answer. */
  words = false;

  /** What the app may use, as the last call or alarm brought it. None right after the object woke, and then `hasShare` in made.ts is false. */
  room?: Room;
  /** The id of the app, for an alert. Set as `room` is. */
  app?: string;

  /** Called after a read was counted, because no change comes that would take it along. */
  sampled?: () => void;

  /** Where the clean-up of a day goes on, and the parts that are done: clean.ts. Forgotten when the object sleeps, and then it starts again. */
  cleaning?: { day: string; step: number; after: SqlStorageValue[]; parts: PartLife[] };

  /** The setup as it was parsed last: `rulesOf` in setup.ts. Every write to its tables ends it, and so does everything that is undone. */
  rules?: Rules;

  /**
   * Whether the app may have anything of `extra` but player segments: items, tournaments, texts, settings of the parts. Read once when the object wakes, and true from the first write on.
   * Whoever looks for one of these asks this first: an event with only scores, or an idle alarm, needs no setup at all, and must not read it to find nothing.
   */
  extras: boolean;

  /** Whether games may send scores or actions here: `takesScores` in made.ts. A write to a board or a rule forgets it. */
  takesScores?: boolean;

  /** What is usual on the boards that mark unusual scores: unusual.ts. Forgotten with what is undone, which was in it. */
  usual = new Map<string, { at: number; is: Usual }>();

  /** How many scores waited a moment ago, in all and of guests that the game made: waiting.ts. What adds one counts it here, and what takes one or opens a board forgets it all. */
  waiting?: { at: number; all: number; made: number };

  /** The counts behind the places: `counter` in view.ts. */
  readonly steps = new Steps();

  /** The slots of `event_log` with their numbers, the oldest first: `writeLine` in log.ts. Whoever deletes from that table takes this away. */
  logged?: { slot: number; number: number }[];

  /** How many rooms are open, and the running editions that take scores of a board: rooms.ts and tournament.ts. Undefined until they are read. */
  openRooms?: Record<"usual" | "days", Record<"guest" | "player" | "server", number>> & { at: number };
  cups?: OpenCup[];
  /** What games read about tournaments, for some seconds. */
  cupPages?: CupPages;

  /** The rankings of groups on boards that were worked out last: groups.ts. */
  ranked?: Map<string, Ranked>;
  /** What they read today, with what is not written down yet. It is no copy of a table, so `forget` leaves it. */
  groupReads?: Reads & { unsaved: number };

  /** Forgets what was read from the tables, because something was undone or everything was emptied. */
  forget() {
    this.rules = undefined;
    this.takesScores = undefined;
    this.usual.clear();
    this.waiting = undefined;
    this.steps.clear();
    this.logged = undefined;
    this.openRooms = undefined;
    this.cups = undefined;
    this.cupPages = undefined;
    this.ranked = undefined;
  }

  /** Small values that need no table. A write is part of the change that runs, and undone with it. */
  get kv() {
    return this.#storage.kv;
  }

  /** How far the app's clock is ahead of ours, in milliseconds. Only the clock of a test app moves: worker/app-object.ts. */
  offset: number;

  /** `hash` turns a player's id into what the deleted list keeps of it. `origin` is our address, for the pictures that a read names. `signingKey` works out the key of a version that a game signs with. */
  constructor(storage: DurableObjectStorage, readonly hash: (id: string) => string, readonly origin: string, readonly signingKey: (version: number) => string) {
    createTables(storage);
    this.#storage = storage;
    const [{ clock, extras }] = this.all<{ clock: number; extras: number }>("SELECT clock, EXISTS (SELECT 1 FROM extra WHERE kind <> 'segment') AS extras FROM meta") as [{ clock: number; extras: number }];
    this.offset = clock;
    this.extras = extras > 0;
  }

  /**
   * The app's time, which every rule goes by, and which every `now` here is. The day of the budget and of the usage counts stays ours,
   * or a moved clock would give a test app a new budget.
   */
  now() {
    return Date.now() + this.offset;
  }

  /** Runs one statement and returns its rows. Values go in as parameters, never in the text. Write only inside `change`. */
  all<Row extends Record<string, SqlStorageValue>>(query: string, ...values: SqlStorageValue[]) {
    const cursor = this.#storage.sql.exec<Row>(query, ...values);
    const rows = cursor.toArray(); // The count is final only after the last row.
    this.#rows += cursor.rowsWritten;
    this.rowsRead += cursor.rowsRead;
    if (this.#rows > this.#end) throw TOO_LARGE;
    return rows;
  }

  /**
   * Runs it, and then undoes all that it did: nothing stays, and what it used is not the app's use. Its rows did cost us money,
   * so the next change counts them. Never put a `change` inside: it would write down what was used, and lose it with the rest.
   * It stops where a change would: `capped`.
   */
  undone<Result>(run: () => Result): Result {
    const back: { result?: Result } = {}; // Ours alone: what is thrown to undo, with the answer in it.
    const [before, booked] = [structuredClone(this.#used), this.#booked];
    try {
      this.#storage.transactionSync(() => {
        this.#end = this.#rows + this.#once;
        this.#trial = true;
        back.result = run();
        throw back;
      });
    } catch (error) {
      this.#end = Infinity;
      this.#trial = false;
      this.#used = before;
      this.#booked = booked;
      this.forget();
      this.#takeLeft();
      this.#notes = [];
      if (error === back) return back.result!;
      this.#keepRows();
      throw error;
    }
    throw new Error("Nothing was undone."); // Never: `back` is always thrown.
  }

  /** Adds to what the app used today. It is written with the next change that writes anyway, so a read costs no row. */
  use(what: Count, times = 1) {
    this.#used[what] += times;
  }

  /**
   * One call to this object, with the rows that it reads. One that writes takes both along on the line of the day. Of the others only a sample is written down, and a large one is picked more often and stands for fewer:
   * what they are together is right, and what is in memory would be lost when the object sleeps.
   */
  call() {
    this.#turnTo(this.now()); // Or the first call of a day would count for the day before, and a backup would miss its change.
    this.use("requests");
    const writes = this.#writes;
    // After the call, which never waits before it is done.
    queueMicrotask(() => {
      if (this.#writes !== writes) return;
      this.use("requests", -1);
      const reads = Math.max(1, this.rowsRead - this.#from);
      this.#from = this.rowsRead;
      const times = Math.max(1, Math.min(SAMPLE, Math.floor(MOST_COUNTED / reads)));
      if (times > 1 && !Store.lucky(times)) return;
      try {
        this.change(this.now(), () => {
          this.use("requests", times);
          this.use("rows_read", times * reads);
        });
        this.sampled?.();
      } catch {} // A count must not break a read. The next one that is picked counts again.
    });
  }

  /** Whether the use of today went past one more step since the last look. */
  passed(step: Totals) {
    const grew = this.#grew;
    this.#grew = undefined;
    const steps = { ...step, opens: step.rows };
    return !!grew && (Object.keys(steps) as (keyof typeof steps)[]).some((count) => Math.floor(grew.before[count] / steps[count]) !== Math.floor(grew.after[count] / steps[count]));
  }
  #grow(before: Partial<Totals & { opens: number }>, after: Partial<Totals & { opens: number }>) {
    const none = { rows: 0, requests: 0, reads: 0, opens: 0 };
    this.#grew = { before: this.#grew?.before ?? { ...none, ...before }, after: { ...none, ...this.#grew?.after, ...after } };
  }

  /** One more action that a player did. It is written on the line of the day with the event, so it costs no row, and it names nobody. */
  did(action: string, amount: number) {
    this.#used.actions.push([action, 1, amount]);
  }

  /** Adds a billed row that no query reports: the one for each alarm. */
  bill(rows: number) {
    this.#rows += rows;
  }

  /**
   * Takes rows of today ahead for a part, such as for a match whose rows come later, or gives back what is left of them on the same day with a number below 0.
   * They are in the count and in the rows of the day once, also inside a call or `under` of the same part. They are no rows of this change: they do not count for what one change may write, and one that is undone books nothing. Without a part they are only in the rows of the day. Call it only inside `change`.
   */
  book(count: Count | null, rows: number) {
    if (count) this.#used[count] += rows;
    this.#booked += rows;
  }

  /** Forgets the rows since the last change. Those of a restore are ours, and must not use up the app's day. */
  waive() {
    this.#rows = 0;
    this.#from = this.rowsRead;
    this.#opens = undefined; // A restore writes these too.
  }

  /** Writes down refusals that no change has taken along. When every event is refused, no change comes. */
  settle(now: number) {
    this.#turnTo(now);
    if (Object.keys(this.#used.refused).length) this.#writeUse();
  }

  get size() {
    return this.#storage.sql.databaseSize;
  }

  /** Counts a refusal. An answer of "there is nothing here" is none. */
  refuse(reason: string) {
    if (NOTHING_HERE.has(reason as Reason)) return;
    this.#used.refused[reason] = (this.#used.refused[reason] ?? 0) + 1;
  }

  /** The rows of the opens of today. Each open is one that `open_day` counts itself, and a first visit one of `visitor_day`: stats.ts. Kept here, so that no call adds them up again. */
  opens(now: number, more = 0) {
    this.#turnTo(now);
    if (this.#opens?.day !== this.#day) this.#opens = { day: this.#day, n: this.all<{ n: number }>("SELECT (SELECT ifnull(sum(count), 0) FROM open_day WHERE day = ?1) + ifnull((SELECT visitors FROM visitor_day WHERE day = ?1), 0) AS n", this.#day)[0]!.n };
    if (more) this.#grow({ opens: this.#opens.n }, { opens: this.#opens.n + more });
    return (this.#opens.n += more);
  }

  /** What the app used today, with the rows that are not written down yet, those of its opens, and the counts that are only in memory. The rows of a change go to its own count at its end, and those of `under` at once. */
  today(now: number) {
    const rows = this.#rows + this.#booked + this.opens(now) + (this.#held?.lines ?? 0); // The lines that `together` saves count until its end, so that a batch stops where its events would stop one by one.
    const [line] = this.all<Record<Count, number | null> & { rows_written: number; refused_json: string }>(`SELECT ${COUNTS}, rows_written, refused_json FROM usage_day WHERE day = ?`, this.#day);
    const counts = Object.fromEntries(COUNTS.map((count) => [count, (line?.[count] ?? 0) + this.#used[count]])) as Record<Count, number>;
    return { ...counts, refused_json: line?.refused_json ?? "{}", rows_written: (line?.rows_written ?? 0) + rows };
  }

  /** The same for people, with the counts that are not written down yet. */
  told(now: number) {
    const rows = this.#rows + this.#booked + this.opens(now);
    const [line] = this.all<{ events: number; players: number; refused_json: string; rows_written: number }>("SELECT events, players, refused_json, rows_written FROM usage_day WHERE day = ?", this.#day);
    const refused: Record<string, number> = JSON.parse(line?.refused_json ?? "{}");
    for (const [reason, times] of Object.entries(this.#used.refused)) refused[reason] = (refused[reason] ?? 0) + times;
    return { events: line?.events ?? 0, players: line?.players ?? 0, refused, rows_written: (line?.rows_written ?? 0) + rows };
  }

  days(now: number, days: number) {
    this.#turnTo(now);
    return this.all<{ day: string; events: number; requests: number; players: number; month_players: number; refused_json: string; rows_written: number }>(
      "SELECT day, events, requests, players, month_players, refused_json, rows_written FROM usage_day WHERE day > ? ORDER BY day",
      dateOf(now - this.offset - days * DAY),
    );
  }

  /** At midnight the counts in memory still belong to the day before. */
  #turnTo(now: number) {
    const day = dateOf(now - this.offset);
    if (this.#day && this.#day !== day && JSON.stringify(this.#used) !== JSON.stringify(none())) this.#writeUse();
    this.#day = day;
  }

  /**
   * One change: all of it, or nothing. What it used and cost lands on the line of its day with it. Never put one inside another.
   * It takes no async function: what runs after an await is outside the transaction, and stays when the rest fails.
   * What a failed change wrote is undone, but it did run and is billed, so it is written down in a change of its own.
   * `kind`: the count that its rows belong to too, for a call that has only a part of the day.
   */
  change<Result>(now: number, run: () => Result extends PromiseLike<unknown> ? never : Result, kind?: Count) {
    if (this.away()) throw new Error(AWAY);
    this.#turnTo(now);
    const [before, booked] = [structuredClone(this.#used), this.#booked];
    const start = this.#rows;
    const share = () => {
      this.#end = Infinity; // The line of the day always fits.
      if (kind && this.#hasUse()) this.#used[kind] += this.#rows - start - this.#apart + 1; // One for the line of the day.
    };
    this.#apart = 0;
    try {
      const said = this.#storage.transactionSync(() => {
        this.#end = start + this.#once;
        const result = run();
        share();
        if (this.#hasUse()) this.#writeUse();
        return result;
      });
      const [who, notes] = [this.#takeLeft(), this.#notes];
      this.#notes = [];
      if (who.length) this.left?.(who);
      if (notes.length) this.say?.(notes);
      return said;
    } catch (error) {
      this.#takeLeft();
      this.#notes = [];
      this.#used = before;
      this.#booked = booked;
      this.#apart = 0; // Nothing of it stays, so all its rows are of the call.
      this.forget();
      share();
      if (error === TOO_LARGE) this.refuse("too_large");
      this.#keepRows();
      throw error;
    }
  }

  /** Runs a piece of a change whose rows belong to another count, such as a message that an event sets off. The rows of one inside another are only of the inner one. Call it only inside `change`. */
  under<Result>(count: Count, run: () => Result): Result {
    const [start, apart] = [this.#rows, this.#apart];
    const result = run();
    this.#used[count] += this.#rows - start - (this.#apart - apart);
    this.#apart = apart + this.#rows - start;
    return result;
  }

  /**
   * Several changes in one call, with one line of the day after the last one. It takes no async function, and every change in it needs the same `now`, or two days would share a line.
   * An error in `run` undoes only its own change, as it does alone. Those before it stay, with what they used.
   * No transaction around all of it: it makes each change slower, and what a call does without an await is kept or lost as a whole anyway. When the line fails, the changes stay, and the next one writes their counts.
   */
  together<Result>(now: number, run: () => Result extends PromiseLike<unknown> ? never : Result): Result {
    this.#turnTo(now);
    this.#held = { lines: 0, rows: 0 };
    try {
      return run();
    } finally {
      const { lines } = this.#held;
      this.#held = undefined;
      if (lines) this.#keepRows();
    }
  }

  /** Whether there is something to write down. A request alone costs no row. */
  #hasUse() {
    if (this.#held?.lines) return this.#rows > this.#held.rows; // What came before has its line already.
    return this.#rows > 0 || COUNTS.some((count) => count !== "requests" && this.#used[count]);
  }

  /** Runs a call in which no change may write more than `once` rows. One that would is undone, and its rows still count. A call that only takes away does not go through here. */
  capped<Result>(once: number, run: () => Result): Result | { refused: "too_large" } {
    this.#once = once;
    try {
      return run();
    } catch (error) {
      if (error === TOO_LARGE) return { refused: "too_large" };
      throw error;
    } finally {
      this.#once = Infinity;
    }
  }

  /** Runs a part of a change that only takes away: its rows count, but not for what one change may write. The one who asks cannot take away less. */
  taking(run: () => void) {
    if (this.#trial) return run(); // Nothing is taken away there, and its rows are billed all the same.
    const [end, start] = [this.#end, this.#rows];
    this.#end = Infinity;
    run();
    this.#end = end + this.#rows - start;
  }

  /** Writes down rows that no change took along: those of one that was undone, and those of `together`. When that fails too, they stay for the next change. */
  #keepRows() {
    if (!this.#rows) return;
    try {
      this.#storage.transactionSync(() => this.#writeUse());
    } catch {}
  }

  #writeUse() {
    if (this.#held) return void (this.#held = { lines: this.#held.lines + 1, rows: this.#rows });
    const day = this.#day;
    const { refused, actions } = this.#used;
    const [today] = this.all<{ refused_json: string; actions_json: string | null }>("SELECT refused_json, actions_json FROM usage_day WHERE day = ?", day);
    const reasons: Record<string, number> = JSON.parse(today?.refused_json ?? "{}");
    for (const [reason, times] of Object.entries(refused)) reasons[reason] = (reasons[reason] ?? 0) + times;
    this.#used.rows_read += this.rowsRead - this.#from;
    this.#from = this.rowsRead;
    this.#used.busy_ms += this.#used.requests * CALL_MS + Math.round(this.#used.rows_read / READS_IN_A_MS);
    const rows = this.#rows + this.#booked + 1; // This line is a billed row too.
    const [total] = this.all<Totals>(
      `INSERT INTO usage_day (day, ${COUNTS}, refused_json, actions_json, rows_written) VALUES (?, ${COUNTS.map(() => "?")}, ?, ?, ?)
       ON CONFLICT DO UPDATE SET ${COUNTS.map((count) => `${count} = ${count} + excluded.${count}`)},
         refused_json = excluded.refused_json, actions_json = iif(actions_json IS NULL, NULL, excluded.actions_json), rows_written = rows_written + excluded.rows_written
       RETURNING rows_written AS rows, requests, rows_read AS reads`,
      day,
      ...COUNTS.map((count) => this.#used[count]),
      JSON.stringify(reasons),
      addActions(today?.actions_json ?? "[]", actions), // A day of which we do not know the start stays without.
      rows,
    );
    const { requests, rows_read } = this.#used;
    this.#grow({ rows: total!.rows - rows, requests: total!.requests - requests, reads: total!.reads - rows_read }, total!);
    this.#writes++;
    this.#rows = 0;
    this.#booked = 0;
    this.#used = none();
  }
}

/** Our number of the player with this id of the developer. */
export const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]?.number;
/** Whether only they see themself: hidden.ts. */
export const hiddenFromAll = (store: Store, player: number) => store.all("SELECT 1 FROM player WHERE number = ? AND hidden = 2", player).length > 0;
