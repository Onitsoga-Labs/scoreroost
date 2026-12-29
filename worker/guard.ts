import { z } from "zod";
import { DAY, dateOf, openBy } from "./app-object/day";
import type { LimitLine, Stop } from "./contract";
import type { Place } from "./limit";
import { GROUPS } from "./numbers";
import { ALL, COPY, type CopyLimits, FULL, type Month, PRODUCTS, type Per, type Plan, type Product, dayOf, dollars, monthOf, productsOf, usualOf } from "./guard-words";

/**
 * The spending limits: a number for each Cloudflare product, for the whole copy, for a studio and for an app. The lowest one wins.
 *
 * An app's object counts its own use and tells D1 after each `step` (worker/usage.ts). `judge` then adds up the app, its studio and the copy, and writes what is full
 * into a mark on each of the three rows. The query that finds the app of a call reads the marks and the numbers with it, so a call asks D1 nothing more.
 * Between two reports the marks are a little late, so the last ones stop at 90% of a day, and all steps together are 5% of it.
 */

/** A number, and whether it is for a day, for a month or for what is stored. It keeps that when the plan of the copy changes, or "a day" would become "a month". */
type Limit = { n: number; per: Per };
export type Limits = Partial<Record<Product, Limit>>;
type Uses = Partial<Record<Product, number>>;
/** What `judge` found out at one level. `before`: what the month used before `day`. `apps` and `studios` are on that of the copy only. */
type Mark = { day: string; begins: string; before: Uses; stops: Stop[]; apps?: number; studios?: number };

/** What one app may still do now. It goes to the app's object with each call that can write. */
export type Room = {
  /** The rows that the app may write today, by its own count, and those that calls may write that do not come from the developer's server. */
  rows: number;
  strangers: number;
  /** The most that one change may write. Never under 5,000, or an app with a small day could not save a large setup. */
  once: number;
  /** The object tells D1 after so many more. */
  step: { rows: number; requests: number; reads: number };
  /** The requests that the app's objects may get today, for the share of the module rooms. Infinity when no limit is on. */
  requests: number;
  /** The rows that rankings of groups may read today: app-object/groups.ts. Of an even day and never the three of a busy one, so it stays the same all month. Infinity when the limit is off. */
  groups: number;
  /** The app's own number for rows today, less what stays for deletions, or null when it has none. */
  own: number | null;
  /** The plan of the copy at Cloudflare: how many calls to other servers one wake may make. */
  plan: Plan;
  /** Whose number is the lowest for rows. */
  level: Stop["level"];
  /** What is full. */
  stops: Stop[];
};

const whole = z.number().min(0).max(1e15);
const oneLimit = z.object({ n: whole, per: z.enum(["day", "month", "stored"]) });
const limitsShape = z.partialRecord(z.enum(ALL), oneLimit);
const percent = (least: number, most: number) => z.int().min(least).max(most);
/** What the owner of the copy may write. A product that is left out has the default, and null turns its limit off. */
export const copyShape = z.strictObject({
  plan: z.enum(["free", "paid"]).default(COPY.plan),
  renews: percent(1, 31).nullable().default(COPY.renews),
  strangers: percent(10, FULL).default(COPY.strangers),
  reads: percent(10, FULL).default(COPY.reads),
  studio_share: percent(10, 100).default(COPY.studio_share),
  test_share: percent(1, 100).default(COPY.test_share),
  warn: z.array(percent(1, 100)).max(5).transform((all) => [...new Set(all)].sort((a, b) => a - b)).default(COPY.warn),
  backups: percent(1, 30).nullable().default(COPY.backups),
  quiet: z.array(z.enum(ALL)).max(ALL.length).transform((all) => [...new Set(all)]).default(COPY.quiet),
  copy: z.partialRecord(z.enum(ALL), z.int().min(0).max(1e15).nullable()).default({}),
});

/** A slip in a stored text must not close a studio, and must not open one either: what cannot be read is as if nobody wrote it. */
const read = <Shape extends z.ZodType, Otherwise>(shape: Shape, text: unknown, otherwise: Otherwise) => {
  if (typeof text !== "string") return otherwise;
  try {
    return shape.safeParse(JSON.parse(text)).data ?? otherwise;
  } catch {
    return otherwise;
  }
};
export const copyOf = (text: string | null | undefined): CopyLimits => read(copyShape, text, copyShape.parse({}));
export const limitsIn = (text: string | null | undefined): Limits => read(limitsShape, text, {}) as Limits;
/** The most that the desk allows a studio. It stands beside the number of apps: worker/plans.ts. */
export const mostIn = (text: string | null | undefined): Limits => (read(z.object({ most: limitsShape }), text, { most: {} }).most ?? {}) as Limits;
const markIn = (text: unknown) => read(z.custom<Mark>((mark) => typeof (mark as Mark)?.day === "string" && Array.isArray((mark as Mark).stops)), text, null);

const SETTING = (name: string) => `(SELECT value FROM ops_setting WHERE name = '${name}')`;
/** What lies outside the apps, in bytes, as worker/backup.ts last found it. It is the row `stores` of ops_setting. */
const storesIn = (text: string | null | undefined) => read(z.object({ r2_stored: whole.optional(), d1_stored: whole.optional() }), text, {});
const isStored = (product: Product) => PRODUCTS[product].per.free === "stored";
/** One column for each query that finds an app: the numbers and the marks of all three levels. `app` is the name of the app's row there. */
export const guards = (app = "app") =>
  `(SELECT json_array(${SETTING("limits")}, ${SETTING("guard")}, gw.limits_json, gw.own_limits, gw.guard, ${app}.limits_json, ${app}.guard, ${app}.test_of) FROM workspace gw WHERE gw.id = ${app}.workspace) AS guards`;

/** The number of the copy for a product, or undefined when its limit is off. */
export function limitOfCopy({ plan, copy }: CopyLimits, product: Product): Limit | undefined {
  const own = copy[product];
  return own === null ? undefined : { n: own ?? usualOf(product, plan), per: PRODUCTS[product].per[plan] };
}

/** What a level has today of one limit. A mark from an earlier day is no reason to ask D1: that day then counts as used up, which still leaves half an even share for today. */
function today({ n, per }: Limit, product: Product, mark: Mark | null, month: Month, renews: number | null) {
  let before = 0;
  if (mark && mark.begins === month.begins) {
    before = mark.before[product] ?? 0;
    if (mark.day < month.day) before += dayOf(n, per, n - before, monthOf(Date.parse(mark.day), renews)).today;
  }
  return dayOf(n, per, n - before, month);
}

type Part = { level: Stop["level"]; today: number; base: number };
type Read = { copy: CopyLimits; month: Month; marks: { copy: Mark | null; studio: Mark | null; app: Mark | null }; own: { most: Limits; studio: Limits; app: Limits }; test: boolean };

const ofCopy = (read: Read, product: Product): Part[] => {
  const limit = limitOfCopy(read.copy, product);
  return limit ? [{ level: "copy", ...today(limit, product, read.marks.copy, read.month, read.copy.renews) }] : [];
};
const share = (parts: Part[], percent: number) => parts.map((part) => ({ ...part, today: (part.today * percent) / 100, base: (part.base * percent) / 100 }));
/**
 * The numbers of a studio: its own, and the most that the desk allows. Without a number of the desk it has a part of the copy's, once there are two studios. Its own number never takes the place of that part, or a studio could lift itself.
 * The part says "copy": the studio learns of no other one. For stored data `judge` says whether it counts.
 */
const ofStudio = (read: Read, product: Product): Part[] => {
  const own = [read.own.studio[product], read.own.most[product]].filter((one) => one !== undefined);
  return [
    ...own.map((limit) => ({ level: "studio" as const, ...today(limit, product, read.marks.studio, read.month, read.copy.renews) })),
    ...(!read.own.most[product] && (read.marks.copy?.studios ?? 1) > 1 ? share(ofCopy(read, product), read.copy.studio_share) : []),
  ];
};
const ofApp = (read: Read, product: Product): Part[] => {
  const own = read.own.app[product];
  return [
    ...(own ? [{ level: "app" as const, ...today(own, product, read.marks.app, read.month, read.copy.renews) }] : []),
    ...(read.test && PRODUCTS[product].per[read.copy.plan] !== "stored" ? share(ofCopy(read, product), read.copy.test_share) : []),
  ];
};
/** Where a part stops everything, where it stops calls that only read, and where it stops strangers. A busy day has more than an even share for the first two, or a server could not read for most of it. */
const ends = ({ today, base }: Part, { strangers, reads }: CopyLimits) => ({ all: (today * FULL) / 100, reads: (today * reads) / 100, strangers: (Math.min(today, base) * strangers) / 100 });

/** What the large model takes for one name before it runs: MODELS in worker/clef-words.ts. */
const ONE_LOOK = 12;
/** Mails and AI checks are refused before the count passes the end, so it stays just below. They are full when the next one does not fit. With a small limit one look would be most of it, so there it is a part of the end. */
const isFull = (product: Product, n: number, end: number) => (product === "mails" ? n + 1 > end : n >= end - (product === "neurons" ? Math.min(ONE_LOOK, end / 20) : 0));

/** What a call may not do when a product is full. With no rows or no space left, reads go on. */
const STOPS_WRITES: Product[] = ["rows_written", "stored"];
/** With these full everything stops, and calls that only read a little sooner: a list that is an hour old is better than a result that waits. */
const STOPS_ALL: Product[] = ["requests", "rows_read", "busy"];
const GATED = [...STOPS_WRITES, ...STOPS_ALL];

const readGuards = (text: string | null, now: number): Read => {
  const [limits, guard, most, studio, studioMark, app, appMark, test] = read(z.array(z.string().nullable()), text, []);
  const copy = copyOf(limits);
  return {
    copy,
    month: monthOf(now, copy.renews),
    marks: { copy: markIn(guard), studio: markIn(studioMark), app: markIn(appMark) },
    own: { most: mostIn(most), studio: limitsIn(studio), app: limitsIn(app) },
    test: typeof test === "string",
  };
};

/** What is full now, at every level. A stop of yesterday is over, but not one for stored data. */
function stopsOf(from: Read): Stop[] {
  const stops = Object.values(from.marks).flatMap((mark) => (mark?.stops ?? []).filter(({ product }) => mark!.day === from.month.day || isStored(product)));
  // A number of 0, or one that the month has used up, needs no mark.
  for (const product of ALL) if (product !== "worker_requests") for (const { level, today } of partsOf(from, product)) if (today <= 0) stops.push({ product, level, who: "all" });
  return stops;
}
const partsOf = (from: Read, product: Product) => [...ofApp(from, product), ...ofStudio(from, product), ...ofCopy(from, product)];

/** The same column for a studio `w`, for what no object counts: files, the database, mails. */
export const studioGuards = `json_array(${SETTING("limits")}, ${SETTING("guard")}, w.limits_json, w.own_limits, w.guard) AS guards`;
/** The first of these products that is full for everybody, or for a `stranger`. From the guards of a studio or an app. */
export function fullOf(text: string | null, products: Product[], stranger = false, now = Date.now()): Omit<Stop, "who"> | null {
  const stop = stopsOf(readGuards(text, now)).find(({ product, who }) => products.includes(product) && (who === "all" || (stranger && who === "strangers")));
  return stop ? { product: stop.product, level: stop.level } : null;
}
/** The same for the whole copy. */
export const copyFull = async (db: D1Database, products: Product[], stranger = false) =>
  fullOf(await db.prepare(`SELECT json_array(${SETTING("limits")}, ${SETTING("guard")}) AS guards`).first<string>("guards"), products, stranger);
/** What stops a change by a member or an agent. Scores are in the app's object and go on. */
export const D1_FULL: Product[] = ["d1_written", "d1_stored"];

/** The room of an app, from the `guards` of its row. */
export function roomOf(text: string | null, now = Date.now()): Room {
  const from = readGuards(text, now);
  const { marks, copy, test } = from;
  const stops = stopsOf(from).filter(({ product }) => GATED.includes(product));
  const parts = partsOf(from, "rows_written");
  const lowest = (of: "all" | "strangers") => Math.min(...parts.map((part) => ends(part, copy)[of]));
  const strangers = lowest("strangers");
  const rows = test ? strangers : lowest("all");
  const least = Math.min(...parts.map(({ today }) => today));
  const own = parts.find(({ level }) => level === "app");
  const step = (product: Product) => Math.max(20, Math.floor((0.05 * Math.min(...partsOf(from, product).map(({ today }) => today))) / (marks.copy?.apps ?? 1)));
  const none = (who: Stop["who"][]) => stops.some((stop) => STOPS_WRITES.includes(stop.product) && who.includes(stop.who));
  return {
    rows: none(test ? ["all", "strangers"] : ["all"]) ? 0 : rows,
    strangers: none(["all", "strangers"]) ? 0 : strangers,
    once: Math.min(50_000, Math.max(5000, least / 20)),
    step: { rows: step("rows_written"), requests: step("requests"), reads: step("rows_read") },
    requests: Math.min(...partsOf(from, "requests").map((part) => ends(part, copy).all)),
    groups: Math.floor((Math.min(...partsOf(from, "rows_read").map(({ today, base }) => Math.min(today, base))) * Math.max(GROUPS.reads.least, GROUPS.reads.most / (marks.copy?.apps ?? 1))) / 100),
    own: own ? ends(own, copy).all : null,
    plan: copy.plan,
    level: parts.reduce<Part | null>((low, part) => (low && low.today <= part.today ? low : part), null)?.level ?? "copy",
    stops,
  };
}

/** How much of the app's own number for rows is gone today, in percent. 100 when the app is full, by whatever limit. Null without a number of its own: a studio never hears how full the whole copy is. */
export const percentOf = ({ rows, own, stops }: Room, written: number) =>
  written >= rows || stops.some(({ who }) => who === "all") ? 100 : own === null ? null : Math.min(100, Math.floor((written / own) * 100));

/** Why a call is refused before its app's object is asked, or null. `stranger`: it came with a public key or a player's secret. In a test app every call counts as one. `reads`: it is one of `READS` in worker/which-key.ts. Our own pages and agents never say that, so that a person can look at an app that is nearly full. */
export function full({ room, test_of }: { room: Room; test_of: string | null }, { writes, stranger, reads = false }: { writes: boolean; stranger: boolean; reads?: boolean }): Stop | null {
  return room.stops.find(({ product, who }) => (who === "reads" ? reads : who === "all" || stranger || test_of !== null) && (STOPS_ALL.includes(product) || (writes && STOPS_WRITES.includes(product)))) ?? null;
}

/** Whether calls of strangers are stopped, reads too. Not when only reads are. A guest can then still take something of their own away, a few times a day (worker/calls/guests.ts). Those calls are not in the count of the app, or enough of them would shut out the developer's server. */
export const strangersOut = ({ stops }: Room) => stops.some(({ product, who }) => who !== "reads" && STOPS_ALL.includes(product));

/* What was used. */

/** The use of an app or of the copy itself, from the columns that both tables have. */
export const SUMS = ["requests", "rows_read", "rows_written", "busy_ms", "neurons"] as const;
/** What only `spend_day` has. */
export const OUTSIDE = ["worker_requests", "d1_read", "d1_written", "r2_a", "r2_b", "mails"] as const;
type Row = Partial<Record<(typeof SUMS)[number] | (typeof OUTSIDE)[number], number | null>> & { stored?: number | null };
const add = (to: Uses, { busy_ms, ...row }: Row) => {
  for (const [product, n] of Object.entries(row)) if (product in PRODUCTS) to[product as Product] = (to[product as Product] ?? 0) + (n ?? 0);
  // An object has 128 MB, and Cloudflare counts that for each second that it is awake.
  if (busy_ms !== undefined) to.busy = (to.busy ?? 0) + ((busy_ms ?? 0) / 1000) * 0.128;
  return to;
};
const sums = (columns: readonly string[], of: string) => columns.map((column) => `ifnull(sum(${of}.${column}), 0) AS ${column}`).join(", ");
const STORED = "(SELECT storage FROM usage_day WHERE app = app.id ORDER BY day DESC LIMIT 1)";

type AppRow = Row & { id: string; workspace: string; test_of: string | null; limits_json: string | null; guard: string | null; live: number };
type StudioRow = { id: string; limits_json: string | null; own_limits: string | null; guard: string | null };

/** Everything that was used, today and in the month before today. Before today is asked only when somebody needs it: it reads a row for each app and day. */
const todays = (db: D1Database, day: string) => [
  db.prepare(`SELECT app.id, app.workspace, app.test_of, app.limits_json, app.guard, app.status <> 'deleting' AS live, ${SUMS.map((column) => `u.${column}`)}, ${STORED} AS stored FROM app LEFT JOIN usage_day u ON u.app = app.id AND u.day = ?`).bind(day),
  db.prepare("SELECT id, limits_json, own_limits, guard FROM workspace"),
  db.prepare("SELECT * FROM spend_day WHERE day = ?").bind(day),
  db.prepare(`SELECT ${SETTING("limits")} AS limits, ${SETTING("guard")} AS guard, ${SETTING("stores")} AS stores`),
];
// In all of these the apps come first, which is what CROSS JOIN says. `usage_day` is sorted by the app, so the other way round SQLite reads every line of 760 days.
const befores = (db: D1Database, { begins, day }: Month) => [
  db.prepare(`SELECT app.id, app.workspace, ${sums(SUMS, "u")} FROM app CROSS JOIN usage_day u ON u.app = app.id AND u.day >= ? AND u.day < ? GROUP BY app.id`).bind(begins, day),
  db.prepare(`SELECT workspace, ${sums([...SUMS, ...OUTSIDE], "s")} FROM spend_day s WHERE day >= ? AND day < ? GROUP BY workspace`).bind(begins, day),
];

/** The use of each level: of the copy, of each studio and of each app. */
function addUp(apps: (Row & { id: string; workspace: string })[], spent: (Row & { workspace: string })[]) {
  const all = { copy: {} as Uses, studios: new Map<string, Uses>(), apps: new Map<string, Uses>() };
  const of = (map: Map<string, Uses>, id: string) => map.get(id) ?? map.set(id, {}).get(id)!;
  for (const app of apps) for (const to of [all.copy, of(all.studios, app.workspace), of(all.apps, app.id)]) add(to, app);
  for (const row of spent) for (const to of [all.copy, ...(row.workspace ? [of(all.studios, row.workspace)] : [])]) add(to, row);
  return all;
}

/**
 * Adds up what everybody used today, and writes a mark where something changed: what is full, for whom. It runs after each report of an app, after each change of a limit or of the list of apps, and once an hour.
 * Two at the same moment: each writes only over the mark that it read, and the one that comes second looks again.
 * `late`: an app told us more about an earlier day, so what was used before today is added up again.
 * A stop that a saved mark has and the old one had not is news, and a mail about it goes out beside the call. `tell`: false for the hourly job, which tells by itself.
 * shortcut: it reads about 3 rows for each app of the copy. From about 1,000 apps, let one object of its own add up the reports.
 */
export async function judge(db: D1Database, now = Date.now(), late = false, again = true, tell = true): Promise<void> {
  const day = dateOf(now);
  const [appRows, studioRows, spent, settings] = (await db.batch(todays(db, day))).map(({ results }) => results) as [AppRow[], StudioRow[], (Row & { workspace: string })[], { limits: string | null; guard: string | null; stores: string | null }[]];
  const { limits, guard, stores } = settings[0]!;
  const copy = copyOf(limits);
  const month = monthOf(now, copy.renews);
  const live = appRows.filter((app) => app.live);
  const [apps, studios] = [Math.max(1, live.length), Math.max(1, new Set(live.map(({ workspace }) => workspace)).size)];
  const used = addUp(appRows, spent);
  Object.assign(used.copy, storesIn(stores));

  // Who needs a mark: a level with a number, or with a part of the copy's day.
  const marked = {
    studios: studioRows.filter((one) => studios > 1 || Object.keys({ ...limitsIn(one.own_limits), ...mostIn(one.limits_json) }).length),
    apps: appRows.filter((one) => one.test_of !== null || Object.keys(limitsIn(one.limits_json)).length),
  };
  const isNew = (text: string | null) => {
    const mark = markIn(text);
    return mark?.day !== month.day || mark.begins !== month.begins;
  };
  let before: ReturnType<typeof addUp> | undefined;
  if (late || [guard, ...marked.studios.map((one) => one.guard), ...marked.apps.map((one) => one.guard)].some(isNew)) {
    const [apps, spent] = (await db.batch(befores(db, month))).map(({ results }) => results) as [(Row & { id: string; workspace: string })[], (Row & { workspace: string })[]];
    before = addUp(apps, spent);
  }
  // Zeros are left out, and the order is always the same, or a mark would look changed when it is not.
  const kept = (old: string | null, uses: Uses | undefined) => (before ? Object.fromEntries(ALL.filter((product) => uses?.[product]).map((product) => [product, Math.round(uses![product]!)])) : (markIn(old)?.before ?? {}));
  const mark = (old: string | null, uses: Uses | undefined): Mark => ({ day: month.day, begins: month.begins, before: kept(old, uses), stops: [] });
  // Stored data does not come back at midnight. So the part of a studio holds it only once the copy is so full that strangers stop, or a second studio with nothing in it would stop the first one.
  const pressed = ofCopy({ copy, month, marks: { copy: null, studio: null, app: null }, own: { most: {}, studio: {}, app: {} }, test: false }, "stored").some((part) => (used.copy.stored ?? 0) >= ends(part, copy).strangers);
  // Strangers have a part of the copy's own mails only: takeMail.
  const ownMails = spent.reduce((sum, row) => sum + (row.workspace ? 0 : (row.mails ?? 0)), 0);
  const judged = (from: Read, partsOf: (read: Read, product: Product) => Part[], uses: Uses = {}) =>
    ALL.filter((product) => product !== "worker_requests").flatMap((product): Stop[] => {
      const n = uses[product];
      if (n === undefined) return [];
      const hits = partsOf(from, product).flatMap((part): Stop[] => {
        if (product === "stored" && partsOf === ofStudio && part.level === "copy" && !pressed) return [];
        const end = ends(part, copy);
        const stop = (who: Stop["who"], full: boolean): Stop[] => (full ? [{ product, level: part.level, who }] : []);
        if (isFull(product, n, end.all)) return stop("all", true);
        return [...stop("strangers", isFull(product, product === "mails" && partsOf === ofCopy ? ownMails : n, end.strangers)), ...stop("reads", STOPS_ALL.includes(product) && isFull(product, n, end.reads))];
      });
      // The two stand side by side: the owner may let strangers go on for longer than reads.
      const first = (who: Stop["who"]) => hits.filter((hit) => hit.who === who).slice(0, 1);
      return first("all").length ? first("all") : [...first("strangers"), ...first("reads")];
    });

  const from: Read = { copy, month, marks: { copy: { ...mark(guard, before?.copy), apps, studios }, studio: null, app: null }, own: { most: {}, studio: {}, app: {} }, test: false };
  from.marks.copy!.stops = judged(from, ofCopy, used.copy);
  const writes: D1PreparedStatement[] = [];
  /** For each of the writes: whether it saves a new stop. */
  const news: boolean[] = [];
  const save = (old: string | null, next: Mark | null, write: (text: string | null) => D1PreparedStatement) => {
    const text = next && JSON.stringify(next);
    if (text === old) return;
    writes.push(write(text));
    const was = markIn(old);
    const stood = (was?.stops ?? []).filter(({ product }) => was!.day === month.day || isStored(product));
    news.push(!!next?.stops.some((stop) => !stood.some((one) => one.product === stop.product && one.level === stop.level && (one.who === stop.who || one.who === "all"))));
  };
  // Each one asks for the limits too that it was made with. Without that, a report on its way could close again what a higher number just opened.
  const same = `${SETTING("limits")} IS ?`;
  save(guard, from.marks.copy, (text) => db.prepare(`INSERT INTO ops_setting (name, value) SELECT 'guard', ?1 WHERE ${same}3 ON CONFLICT DO UPDATE SET value = excluded.value WHERE value IS ?2`).bind(text, guard, limits));
  for (const one of studioRows) {
    let next: Mark | null = null;
    if (marked.studios.includes(one)) {
      next = mark(one.guard, before?.studios.get(one.id));
      next.stops = judged({ ...from, marks: { ...from.marks, studio: next }, own: { most: mostIn(one.limits_json), studio: limitsIn(one.own_limits), app: {} } }, ofStudio, used.studios.get(one.id));
    }
    save(one.guard, next, (text) => db.prepare(`UPDATE workspace SET guard = ?1 WHERE id = ?2 AND guard IS ?3 AND ${same}4 AND limits_json IS ?5 AND own_limits IS ?6`).bind(text, one.id, one.guard, limits, one.limits_json, one.own_limits));
  }
  for (const one of appRows) {
    let next: Mark | null = null;
    if (marked.apps.includes(one)) {
      next = mark(one.guard, before?.apps.get(one.id));
      next.stops = judged({ ...from, marks: { ...from.marks, app: next }, own: { most: {}, studio: {}, app: limitsIn(one.limits_json) }, test: one.test_of !== null }, ofApp, used.apps.get(one.id));
    }
    save(one.guard, next, (text) => db.prepare(`UPDATE app SET guard = ?1 WHERE id = ?2 AND guard IS ?3 AND ${same}4 AND limits_json IS ?5`).bind(text, one.id, one.guard, limits, one.limits_json));
  }
  if (!writes.length) return;
  const done = await db.batch(writes);
  if (tell && done.some(({ meta }, i) => meta.changes && news[i]))
    try {
      // Loaded here: the docs are built from files that lead to this one, and that build has no runtime of Workers.
      const [{ waitUntil }, { tellStops }] = await Promise.all([import("cloudflare:workers"), import("./limit-mails")]);
      waitUntil(tellStops(now));
    } catch {} // Outside a request the runtime refuses it, and the work runs without it.
  if (again && done.some(({ meta }) => !meta.changes)) await judge(db, now, late, false, tell);
}

/* For the pages, the mails and an agent. */

/** What each product has at one level, for a page or an agent: the copy without `of`, a studio, or an app. Only the numbers of that level, and never how much of the copy's is used. */
export async function limitsOfLevel(db: D1Database, of: { studio: string } | { app: string } | null, now = Date.now()) {
  const level = !of ? "copy" : "app" in of ? "app" : "studio";
  const id = Object.values(of ?? {});
  const text = await db
    .prepare(
      of === null
        ? `SELECT json_array(${SETTING("limits")}, ${SETTING("guard")}) AS guards`
        : "app" in of
          ? `SELECT ${guards()} FROM app WHERE id = ?`
          : `SELECT json_array(${SETTING("limits")}, ${SETTING("guard")}, limits_json, own_limits, guard) AS guards FROM workspace WHERE id = ?`,
    )
    .bind(...id)
    .first<string>("guards");
  const from = readGuards(text, now);
  const { month, copy, own } = from;
  const where = level === "copy" ? "" : level === "app" ? "WHERE app.id = ?" : "WHERE app.workspace = ?";
  const spent = level === "copy" ? "" : level === "app" ? "AND 0" : "AND workspace = ?";
  const during = (first: string) => [
    db.prepare(`SELECT ${sums(SUMS, "u")} FROM app CROSS JOIN usage_day u ON u.app = app.id AND u.day BETWEEN ? AND ? ${where}`).bind(first, month.day, ...id),
    db.prepare(`SELECT ${sums([...SUMS, ...OUTSIDE], "s")} FROM spend_day s WHERE day BETWEEN ? AND ? ${spent}`).bind(first, month.day, ...(level === "app" ? [] : id)),
  ];
  const results = await db.batch<Row & { events?: number | null }>([
    ...during(month.day),
    ...during(month.begins),
    db.prepare(`SELECT ifnull(sum(${STORED}), 0) AS stored FROM app ${where}`).bind(...id),
    db.prepare(`SELECT sum(u.events) AS events, sum(u.rows_written) AS rows_written FROM app CROSS JOIN usage_day u ON u.app = app.id AND u.day BETWEEN ? AND ? ${where}`).bind(month.begins, month.day, ...id),
  ]);
  const [a, b, c, d, { stored = 0 }, measured] = results.map(({ results }) => results[0]!) as [Row, Row, Row, Row, Row, Row & { events: number | null }];
  const stores = level === "copy" ? storesIn(await db.prepare(`SELECT ${SETTING("stores")} AS stores`).first<string>("stores")) : {};
  const [day, period] = [add(add({ stored: stored! }, a), b), { ...add(add({ stored: stored! }, c), d), ...stores }];
  const stops = stopsOf(from);
  const numbers = level === "app" ? own.app : level === "studio" ? own.studio : {};
  const above = level === "app" ? lowest(own.studio, own.most) : own.most;
  const lines = (level === "copy" ? ALL : productsOf(level)).map((product): LimitLine => {
    const limit = level === "copy" ? limitOfCopy(copy, product) : numbers[product];
    const per = limit?.per ?? PRODUCTS[product].per[copy.plan];
    const used = (per === "day" ? day : period)[product];
    const hits = stops.filter((stop) => stop.product === product);
    const hit = (["all", "reads", "strangers"] as const).map((who) => hits.find((one) => one.who === who)).find(Boolean); // The one that stops the most.
    const most = level === "copy" ? undefined : above[product];
    return {
      product,
      known: PRODUCTS[product].known,
      per,
      used_today: per === "stored" ? null : (day[product] ?? null),
      used_month: per === "stored" ? null : (period[product] ?? null),
      used: used === undefined ? null : Math.round(used),
      limit: limit?.n ?? null,
      ...(most && { most: inThe(most, per) }),
      ...(level === "copy" && { usual: usualOf(product, copy.plan), ...(limit && { dollars: dollars(product, copy.plan, limit.n) }) }),
      full: hit ? { who: hit.who, level: hit.level } : null,
      reaches: limit?.per === "month" && used !== undefined ? reaches(used, limit.n, month) : null,
    };
  });
  const { events, rows_written } = measured;
  return {
    begins: month.begins,
    ends: month.ends,
    lines,
    rows_per_score: events && events >= 100 ? Math.round((10 * rows_written!) / events) / 10 : null,
    settings: copy,
    own: Object.keys(numbers).length > 0,
  };
}

/** The day on which a limit for a month is used up at the pace so far, or null when it lasts. */
export function reaches(used: number, limit: number, { begins, days, after }: Month) {
  const gone = days - after;
  if (!used || used >= limit) return null;
  const day = Math.ceil((limit / used) * gone);
  return day > days ? null : dateOf(Date.parse(begins) + (day - 1) * DAY);
}

/** For the numbers that somebody typed for a studio or an app: each gets the time that the plan counts it by now. One that had a number keeps its time, because the page still says "a day" beside it. */
export const asLimits = (numbers: Partial<Record<Product, number>>, plan: Plan, old: Limits = {}): Limits =>
  Object.fromEntries((Object.entries(numbers) as [Product, number][]).map(([product, n]) => [product, { n, per: old[product]?.per ?? PRODUCTS[product].per[plan] }]));
/** What one call may send for a studio or an app. */
export const numbersFor = (level: "studio" | "app") => z.partialRecord(z.enum(productsOf(level) as [Product, ...Product[]]), z.int().min(0).max(1e15));
/** A number for a month as one for a day, so that two can be compared, and the other way round. */
const aDay = ({ n, per }: Limit) => (per === "month" ? n / 30 : n);
export const inThe = (limit: Limit, per: Per) => (limit.per === per ? limit.n : Math.floor(aDay(limit) * (per === "month" ? 30 : 1)));
/** The lower one of two for each product. */
export const lowest = (one: Limits, other: Limits): Limits =>
  Object.fromEntries(ALL.flatMap((product) => {
    const both = [one[product], other[product]].filter((limit) => limit !== undefined).sort((a, b) => aDay(a) - aDay(b));
    return both.length ? [[product, both[0]]] : [];
  }));
/** The first number that is above what the level above allows, with the highest one that fits. */
export function tooHigh(limits: Limits, above: Limits): { product: Product; most: number } | null {
  for (const [product, limit] of Object.entries(limits) as [Product, Limit][]) {
    const most = above[product];
    if (most && limit.n > inThe(most, limit.per)) return { product, most: inThe(most, limit.per) };
  }
  return null;
}

/** A limit that is used so far that somebody wants to know. `step`: the highest one that it passed. */
export type Near = { level: "copy" | "studio" | "app"; id: string; name: string; workspace: string; product: Product; per: Per; used: number; limit: number; percent: number; step: number };
/** Every limit that passed a step of the warnings, the fullest first. It reads a row for each app and day of the month, so once an hour is enough. */
export async function near(db: D1Database, now = Date.now()): Promise<Near[]> {
  const day = dateOf(now);
  const [appRows, studioRows, spent, settings, names] = (await db.batch([...todays(db, day), db.prepare("SELECT id, name FROM app UNION ALL SELECT id, name FROM workspace")])).map(({ results }) => results) as [AppRow[], StudioRow[], (Row & { workspace: string })[], { limits: string | null; stores: string | null }[], { id: string; name: string }[]];
  const copy = copyOf(settings[0]!.limits);
  const month = monthOf(now, copy.renews);
  const [apps, before] = (await db.batch(befores(db, month))).map(({ results }) => results) as [(Row & { id: string; workspace: string })[], (Row & { workspace: string })[]];
  const [today, earlier] = [addUp(appRows, spent), addUp(apps, before)];
  Object.assign(today.copy, storesIn(settings[0]!.stores));
  const nameOf = new Map(names.map(({ id, name }) => [id, name]));
  const steps = [...copy.warn].reverse();
  const said = (level: Near["level"], id: string, workspace: string, product: Product, limit: Limit | undefined, uses: Uses = {}, old: Uses = {}): Near[] => {
    if (!limit) return [];
    const used = (uses[product] ?? 0) + (limit.per === "month" ? (old[product] ?? 0) : 0);
    // A number of 0 is a wish of theirs, and no news.
    const percent = limit.n ? Math.floor((used / limit.n) * 100) : 0;
    const step = steps.find((one) => percent >= one);
    return step === undefined ? [] : [{ level, id, name: nameOf.get(id) ?? "", workspace, product, per: limit.per, used: Math.round(used), limit: limit.n, percent, step }];
  };
  // A studio's own number above what the desk allows counts for nothing, so it is never near.
  return [
    ...ALL.flatMap((product) => said("copy", "", "", product, limitOfCopy(copy, product), today.copy, earlier.copy)),
    ...studioRows.flatMap((one) => (Object.entries(limitsIn(one.own_limits)) as [Product, Limit][]).filter(([product, limit]) => !tooHigh({ [product]: limit }, mostIn(one.limits_json))).flatMap(([product, limit]) => said("studio", one.id, one.id, product, limit, today.studios.get(one.id), earlier.studios.get(one.id)))),
    ...appRows.filter(({ live }) => live).flatMap((one) => (Object.entries(limitsIn(one.limits_json)) as [Product, Limit][]).flatMap(([product, limit]) => said("app", one.id, one.workspace, product, limit, today.apps.get(one.id), earlier.apps.get(one.id)))),
  ].sort((a, b) => b.percent - a.percent);
}

/* Changes. Each one looks again at once, so that a higher number opens and a lower one closes with the next call. */

/** The numbers of a studio or an app, or null for those of the level above. `line` is written in the same batch, only when something changed. */
export async function saveLimits(db: D1Database, of: { studio: string } | { app: string }, limits: Limits | null, line: D1PreparedStatement) {
  const text = limits && Object.keys(limits).length ? JSON.stringify(limits) : null;
  const [table, column, id] = "app" in of ? ["app", "limits_json", of.app] : ["workspace", "own_limits", of.studio];
  await db.batch([db.prepare(`UPDATE ${table} SET ${column} = ?1 WHERE id = ?2 AND ${column} IS NOT ?1`).bind(text, id), line]);
  await judge(db);
}
/** Those of the copy. Always whole: what is left out has its default. */
export async function saveCopyLimits(db: D1Database, limits: CopyLimits, now = Date.now()) {
  const text = JSON.stringify(limits);
  await db.batch([
    db.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'setting.limits', NULL, 'limits ' || ifnull(${SETTING("limits")}, 'none') || ' to ' || ?1, ?2 WHERE ${SETTING("limits")} IS NOT ?1`).bind(text, now),
    db.prepare("INSERT INTO ops_setting (name, value) VALUES ('limits', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(text),
  ]);
  await judge(db, now);
}

/* What the copy uses outside the apps: worker/meter.ts counts it, and worker/backup.ts what is stored. */

export type Spent = Partial<Record<(typeof OUTSIDE)[number], number>>;
/** The marks are not made again for each request that is counted, because that reads some rows for each app: once in so many milliseconds in one isolate. A report of an app and the hourly job make them too. A field, so that a test can say it. */
export const pace = { judge: 10_000 };
let last = 0;
/** Adds to the counts of today. A studio that is gone, or none, is the copy itself. */
export async function spend(db: D1Database, by: Map<string, Spent>, now = Date.now()) {
  const rows = [...by].filter(([, spent]) => Object.values(spent).some(Boolean));
  if (!rows.length) return;
  await db.batch(
    rows.map(([studio, spent]) =>
      db
        .prepare(`INSERT INTO spend_day (day, workspace, ${OUTSIDE}) SELECT ?, ifnull((SELECT id FROM workspace WHERE id = ?), ''), ${OUTSIDE.map(() => "?")} WHERE true ON CONFLICT DO UPDATE SET ${OUTSIDE.map((one) => `${one} = ${one} + excluded.${one}`)}`)
        .bind(dateOf(now), studio, ...OUTSIDE.map((one) => Math.round(spent[one] ?? 0))),
    ),
  );
  if (now >= last && now < last + pace.judge) return;
  last = now;
  await judge(db, now);
}

export async function saveStores(db: D1Database, stores: { r2_stored: number; d1_stored?: number }, now = Date.now()) {
  await db.prepare("INSERT INTO ops_setting (name, value) VALUES ('stores', ?) ON CONFLICT DO UPDATE SET value = excluded.value WHERE value <> excluded.value").bind(JSON.stringify(stores)).run();
  await judge(db, now, false, true, false); // Only jobs measure, and the hourly one tells right after it.
}

/** How much a mail matters. `last`: a stranger can cause it, or nobody waits for it. It stops first, with the other strangers. `usual` stops with everything else. */
export type Rank = "usual" | "last";
/** `studio`: a mail to one of its players. It stands in the row of the studio, and all others in that of the copy. So a flood of players never uses up what people need to sign in: `last` counts the copy's own mails only. */
/** Takes the place of one mail, or says that there is none. One statement, so that two at once cannot both have the last one. A mail that then fails stays counted. */
export async function takeMail(db: D1Database, rank: Rank, now = Date.now(), studio = "") {
  const from = readGuards(await db.prepare(`SELECT json_array(${SETTING("limits")}, ${SETTING("guard")}) AS guards`).first<string>("guards"), now);
  const most = (who: "all" | "strangers") => Math.min(9e15, ...ofCopy(from, "mails").map((part) => ends(part, from.copy)[who]));
  const { meta } = await db
    .prepare(
      `INSERT INTO spend_day (day, workspace, mails) SELECT ?1, ?2, 1
         WHERE (SELECT ifnull(sum(mails), 0) FROM spend_day WHERE day = ?1) + 1 <= ?3 AND (?2 <> '' OR (SELECT ifnull(sum(mails), 0) FROM spend_day WHERE day = ?1 AND workspace = '') + 1 <= ?4)
         ON CONFLICT DO UPDATE SET mails = mails + 1`,
    )
    .bind(dateOf(now), studio, most("all"), most(rank === "last" ? "strangers" : "all"))
    .run();
  return meta.changes > 0;
}

/**
 * What players may use of the mails, for their codes: half of the month at most, and half of that is kept for addresses that have a player already.
 * A day may use a fifth of what its half still has, so a quiet week saves up for a launch and nobody empties the month in a day. It is also never more than a quarter of the copy's day,
 * so both halves together leave the other half of the day for everybody else. An hour may use a quarter of the day.
 */
const TO_PLAYERS = { month: 0.25, left: 5, day: 4, hour: 4, least_an_hour: 20 };
export type MailPlace = Place & { used: number };
/** The counts that one mail to a player of this app takes a place in, for each half. With more than one live app in the copy, one app gets half of each. */
export async function playerMails(db: D1Database, app: string, now = Date.now()): Promise<{ open: MailPlace[]; kept: MailPlace[]; a_month: number; a_day: number }> {
  const halves = ["open", "kept"] as const;
  const names = halves.flatMap((half) => ["", ` of ${app}`].flatMap((of) => ["month", "day", "hour"].map((span) => `player mails ${half} ${span}${of}`)));
  const [setting, counts] = await db.batch([
    db.prepare(`SELECT json_array(${SETTING("limits")}, ${SETTING("guard")}) AS guards, EXISTS (SELECT 1 FROM app WHERE id <> ? AND test_of IS NULL AND status IN ('live', 'restoring')) AS others`).bind(app),
    db.prepare("SELECT id, value + 0 AS n FROM verification WHERE id IN (SELECT value FROM json_each(?)) AND expiresAt > ?").bind(JSON.stringify(names), new Date(now).toISOString()),
  ]);
  const { guards, others } = setting!.results[0] as { guards: string; others: number };
  const from = readGuards(guards, now);
  const { n, per } = limitOfCopy(from.copy, "mails") ?? { n: PRODUCTS.mails[from.copy.plan], per: PRODUCTS.mails.per[from.copy.plan] }; // Without a limit players still have one: a stranger can ask for these mails.
  const { days, after, ends: renews } = from.month;
  const today = ofCopy(from, "mails")[0]?.today ?? dayOf(n, per, n, { days, after }).today;
  const used = new Map((counts!.results as { id: string; n: number }[]).map((row) => [row.id, row.n]));
  const month = Math.floor((per === "month" ? n : n * days) * TO_PLAYERS.month);
  const midnight = new Date(now).setUTCHours(24, 0, 0, 0);
  const places = (half: (typeof halves)[number], of: string, share: number): MailPlace[] => {
    const place = (span: string, most: number, until: number) => ({ name: `player mails ${half} ${span}${of}`, most: Math.ceil(most * share), until, used: used.get(`player mails ${half} ${span}${of}`) ?? 0 });
    const whole = place("month", month, Date.parse(renews));
    const before = whole.used - (used.get(`player mails ${half} day${of}`) ?? 0);
    const day = Math.floor(Math.max(0, Math.min((month - before / share) / TO_PLAYERS.left, today / TO_PLAYERS.day)));
    return [whole, place("day", day, midnight), place("hour", Math.min(day, Math.max(TO_PLAYERS.least_an_hour, Math.floor(day / TO_PLAYERS.hour))), new Date(now).setUTCMinutes(60, 0, 0))];
  };
  const [open, kept] = halves.map((half) => [...places(half, "", 1), ...(others ? places(half, ` of ${app}`, 0.5) : [])]);
  return { open: open!, kept: kept!, a_month: month * 2, a_day: Math.floor(today / TO_PLAYERS.day) * 2 };
}

/* Neurons: an AI check asks before it calls the model, because the price is known only after. */

/** Whose limits a check counts in: an app, by its id, or a studio for what belongs to none of its apps. */
export type Payer = string | { studio: string };

/**
 * Takes `most` neurons of today for one call, or says false. It is one statement, so two calls at the same moment cannot both take the last ones.
 * After the call `settleNeurons` writes what it really used. When that never comes, the reserved ones stay counted: a lost answer may have cost them.
 * `share`: for a check that stops earlier than the rest, at so many percent of the day, and that opens by the hour. All of them compare with the same total, so whoever has a small share never uses up the day of the others.
 */
export async function reserveNeurons(db: D1Database, payer: Payer, most: number, now = Date.now(), share?: number): Promise<{ day: string; most: number } | false> {
  const day = dateOf(now);
  const app = typeof payer === "string" ? payer : null;
  const row = await (app === null ? db.prepare(`SELECT ${studioGuards} FROM workspace w WHERE id = ? AND frozen IS NULL`).bind((payer as { studio: string }).studio) : db.prepare(`SELECT ${guards()} FROM app WHERE id = ? AND status = 'live'`).bind(app)).first<string>("guards");
  if (!row) return false;
  const from = readGuards(row, now);
  const least = (parts: Part[]) => Math.min(9e15, ...parts.map((part) => (share === undefined ? ends(part, from.copy).all : openBy((part.today * share) / 100, now)))); // 9e15 stands for no limit: SQLite takes no endless number.
  const sum = (where: string) => `(SELECT ifnull(sum(u.neurons), 0) FROM app a CROSS JOIN usage_day u ON u.app = a.id AND u.day = ?2 ${where})`;
  if (app === null) {
    const { meta } = await db
      .prepare(
        `INSERT INTO spend_day (day, workspace, neurons)
         SELECT ?2, ?1, ?3 WHERE ${sum("")} + (SELECT ifnull(sum(neurons), 0) FROM spend_day WHERE day = ?2) + ?3 <= ?4
           AND ${sum("WHERE a.workspace = ?1")} + (SELECT ifnull(sum(neurons), 0) FROM spend_day WHERE day = ?2 AND workspace = ?1) + ?3 <= ?5
         ON CONFLICT DO UPDATE SET neurons = neurons + excluded.neurons`,
      )
      .bind((payer as { studio: string }).studio, day, most, least(ofCopy(from, "neurons")), least(ofStudio(from, "neurons")))
      .run();
    return meta.changes > 0 && { day, most };
  }
  const { meta } = await db
    .prepare(
      `INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage, neurons)
       SELECT app.id, ?2, 0, 0, 0, 0, '{}', 0, ifnull(${STORED}, 0), ?3 FROM app WHERE app.id = ?1 AND app.status = 'live'
         AND ${sum("")} + (SELECT ifnull(sum(neurons), 0) FROM spend_day WHERE day = ?2) + ?3 <= ?4
         AND ${sum("WHERE a.workspace = app.workspace")} + (SELECT ifnull(sum(neurons), 0) FROM spend_day WHERE day = ?2 AND workspace = app.workspace) + ?3 <= ?5
         AND ${sum("WHERE a.id = app.id")} + ?3 <= ?6
       ON CONFLICT DO UPDATE SET neurons = neurons + excluded.neurons`,
    )
    .bind(app, day, most, least(ofCopy(from, "neurons")), least(ofStudio(from, "neurons")), least(ofApp(from, "neurons")))
    .run();
  return meta.changes > 0 && { day, most };
}
export const settleNeurons = (db: D1Database, payer: Payer, { day, most }: { day: string; most: number }, used: number) =>
  db.prepare(`UPDATE ${typeof payer === "string" ? "usage_day SET neurons = max(0, neurons + ?) WHERE app" : "spend_day SET neurons = max(0, neurons + ?) WHERE workspace"} = ? AND day = ?`).bind(Math.ceil(used) - most, typeof payer === "string" ? payer : payer.studio, day).run();
