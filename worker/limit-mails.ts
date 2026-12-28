import { env as ours } from "cloudflare:workers";
import { DAY, MINUTE } from "./app-object/day";
import type { LimitLine, Stop } from "./contract";
import { type Near, type Rank, copyOf, limitsOfLevel } from "./guard";
import { type CopyLimits, FULL, type Month, type Per, type Product, dayOf, monthOf, productsOf } from "./guard-words";
import { giveBack, midnight, takeOne } from "./limit";
import { canMail, dateInWords, isOwner, plainName, sendAlert, sendMail } from "./mail";
import { report } from "./report";
import { alertRules, takeWaiting, told } from "./alerts";

/*
 * The mails about spending limits: one is near, or one is reached and something stopped.
 * `judge` in worker/guard.ts calls `tellStops` when it notices a new stop, and the hourly job calls `tellLimits`, which is the second try. Everything that is new at one moment is one mail.
 * What was said is claimed before the mail goes, in one statement, so two at once never say it twice. When the mail does not go out, the claim goes back.
 */

const NAMES: Record<Product, string> = {
  rows_written: "scores and changes",
  requests: "calls",
  stored: "stored data",
  rows_read: "reads",
  busy: "running time",
  neurons: "AI checks",
  r2_b: "reads of files",
  r2_a: "writes of files",
  r2_stored: "stored files",
  d1_read: "reads of the database",
  d1_written: "writes to the database",
  d1_stored: "the size of the database",
  mails: "mail",
  worker_requests: "requests to the Worker",
};
const OF: Record<Per, string> = { day: "today's limit", month: "this month's limit", stored: "the limit" };
/** One limit in words, for a mail and for the desk. */
export const nearLimit = ({ product, per, percent }: Near) => `${percent}% of ${OF[per]} for ${NAMES[product]} is used`;
const figure = (product: Product, n: number) => (product === "stored" || product.endsWith("_stored") ? `${(n / 1e9).toFixed(2)} GB` : n.toLocaleString("en-US"));

const GAMES = "Calls straight from your games are refused";
const SAVES = { strangers: `${GAMES} {until} when they save something. Boards still show, and your own server still gets through.`, all: "Nothing new is saved {until}: no scores, no players and no changes. Boards still show, and players can still be deleted." };
const CALLS = { strangers: `${GAMES} {until}, and so are visitors who only look. Your own server still gets through.`, reads: "Boards, ranks and progress cannot be loaded {until}, not even by your own server. It can still send scores, and load game saves and the data of a player.", all: "All calls are refused {until}, also those that only read. Players can still be deleted." };
/** What stops at each limit: for strangers first, then for calls that only read, and then for all. One that is missing stops nothing. */
const STOPS: Record<Product, Partial<Record<Stop["who"], string>>> = {
  rows_written: SAVES,
  stored: SAVES,
  requests: CALLS,
  rows_read: CALLS,
  busy: CALLS,
  neurons: { all: "The AI checks that are on stop {until}. New names wait, also from your server unless you let them show, and messages and uploads go through unchecked." },
  r2_b: { strangers: "Games and pages show the default pictures {until}. Everything else goes on." },
  r2_a: { all: "New pictures are refused {until}. Backups go on." },
  r2_stored: { all: "New pictures are refused {until}. {backups}" },
  d1_read: { all: "The export of a whole studio is refused {until}. Everything else goes on." },
  d1_written: { strangers: "New agents cannot register {until}. Everything else goes on.", all: "Studios and their agents cannot change settings {until}. Scores still count." },
  d1_stored: { strangers: "New agents cannot register {until}. Everything else goes on.", all: "Studios and their agents cannot change settings {until}. Scores still count." },
  mails: { strangers: "People who were added and never signed in get no code {until}. Mails to you still go out.", all: "Only people who signed in before still get a code, one an hour, {until}. Mails to you still go out." },
  worker_requests: {},
};

/** What the nights do when the files reach the limit itself: worker/backup.ts. From 30 on no backup goes early, because it lives no longer anyway. */
const backupWords = (keep: number | null) =>
  keep === null || keep >= 30
    ? "When the limit itself is reached, large apps can get no new backup at night. Everything else goes on."
    : `When the limit itself is reached, the largest apps lose their oldest backups at night and can get no new one. The newest ${keep === 1 ? "one" : keep} of each app ${keep === 1 ? "stays" : "stay"}. Everything else goes on.`;
const inWords = (stops: string, until: string, { backups }: CopyLimits) => stops.replace("{until}", until).replace("{backups}", backupWords(backups));

const stopsCalls = (product: Product) => STOPS[product] === SAVES || STOPS[product] === CALLS;

/** One thing to tell. `who`: for whom something stopped, and missing for a warning. `what`: its name, which holds the number, so a limit that was raised and is reached again is news again. `also`: names that this one covers too. `own`: the level has this number from itself, and can change it. */
type News = { who?: Stop["who"]; what: string; also: string[]; until: number; stored: boolean; subject: string; line: string; then: string; level: Stop["level"]; whose: string; own: boolean };

/** Until when it stays stopped: the next day may have a part of a month's limit, or none before the month renews. Null: until there is room. */
function untilOf({ per, limit, used }: { per: Per; limit: number; used: number }, month: Month): number | null {
  if (per === "stored") return null;
  const next = Date.parse(month.day) + DAY;
  if (per === "day" || !month.after) return next;
  return dayOf(limit, per, limit - used, { days: month.days, after: month.after - 1 }).today > 0 ? next : Date.parse(month.ends);
}
const untilWords = (until: number | null, month: Month) => (until === null ? "until something is deleted or the limit is higher" : until === Date.parse(month.day) + DAY ? "until midnight UTC" : `until ${dateInWords(until)}, when the month of the limits starts again`);

const nearNames = ({ level, id, product, per, limit }: Pick<Near, "level" | "id" | "product" | "per" | "limit">, month: Month, step: number) => `limit ${level} ${id} ${product} ${per === "day" ? month.day : month.begins} ${limit} ${step}`;
/** What will stop, and at how much. Strangers stop first. A studio does not hear at how many percent, because that is a setting of the copy. */
function willStop({ product, per, level }: Near, set: CopyLimits) {
  const { strangers, reads, all } = STOPS[product];
  if (!strangers && !all) return "This one only warns, because Cloudflare counts a call before we can refuse it.";
  const day = per === "stored" ? "of it" : "of what one day may use";
  const first = strangers && (set.strangers < FULL || !all) && `${level === "copy" ? `At ${set.strangers}% ${per === "month" ? "of an even day" : day}` : "Some time before the limit"}, this stops${reads && set.reads < set.strangers ? "" : " first"}: ${inWords(strangers, "then", set)}`;
  const next = reads && set.reads < FULL && `${level === "copy" ? `At ${set.reads}% ${day}` : "Also before the limit"}, reads stop so that scores can go on: ${inWords(reads, "then", set)}`;
  const then = all && `At ${FULL}% ${day} it counts as full. ${inWords(all, "then", set)}`;
  return [first, next, then].filter(Boolean).join(" ");
}
const nearNews = (one: Near, month: Month, set: CopyLimits): News => ({
  what: nearNames(one, month, one.step),
  also: [],
  until: one.per === "day" ? Date.parse(month.day) + DAY : Date.parse(month.ends),
  stored: false,
  subject: nearLimit(one),
  line: `${nearLimit(one)}: ${figure(one.product, one.used)} of ${figure(one.product, one.limit)}.`,
  then: willStop(one, set),
  level: one.level,
  whose: one.name,
  own: true,
});

/** What a full line of a level says. Undefined: nothing stops there, or the number is 0, which is a wish. The news of a stop covers the warnings that are passed, when `numbers` is on. */
function stopNews(level: Stop["level"], id: string, name: string, { product, per, used, limit: own, most, full }: LimitLine, month: Month, set: CopyLimits, numbers = true): News | undefined {
  // The desk can allow a studio less than the number that it set itself. Then that one stops it.
  const byDesk = level === "studio" && most !== undefined && (own === null || most < own);
  const limit = byDesk ? most : (own ?? most);
  if (!full || !limit) return;
  const { [full.who]: stops = full.who === "all" ? STOPS[product].strangers : undefined } = STOPS[product];
  if (!stops) return;
  const until = untilOf({ per, limit, used: used ?? 0 }, month);
  const nameOf = (who: Stop["who"]) => `limit reached ${level} ${id} ${product} ${who} ${limit} ${until === null ? "stored" : until === Date.parse(month.day) + DAY ? month.day : month.begins}`;
  const calls = stopsCalls(product);
  const reached = full.who === "all" ? `The limit for ${NAMES[product]} is reached` : full.who === "reads" ? `Calls that only read have used their part of the limit for ${NAMES[product]}` : calls ? `Games and visitors have used their part of the limit for ${NAMES[product]}` : `What strangers may use of the limit for ${NAMES[product]} is used up`;
  const inWhat = { day: " today", month: " this month. One day may use only a part of that", stored: "" }[per];
  return {
    who: full.who,
    what: nameOf(full.who),
    // Use that goes down again from "everything" to "reads" or "strangers" is no news.
    also: [...(full.who === "all" && calls ? [nameOf("reads")] : []), ...(full.who === "all" || (full.who === "reads" && set.strangers <= set.reads) ? [nameOf("strangers")] : []), ...(own !== null && !byDesk && numbers ? set.warn.filter((step) => (used ?? 0) * 100 >= limit * step).map((step) => nearNames({ level, id, product, per, limit }, month, step)) : [])],
    until: until ?? Date.now() + DAY,
    stored: until === null,
    subject: full.who === "all" ? `the limit for ${NAMES[product]} is reached` : full.who === "reads" ? `boards cannot be loaded, by the limit for ${NAMES[product]}` : calls ? `calls from games and visitors stopped, by the limit for ${NAMES[product]}` : `a part of the limit for ${NAMES[product]} is used up`,
    line: `${reached}${numbers && used !== null ? `: ${figure(product, used)} of ${figure(product, limit)}${inWhat}` : ""}.`,
    then: inWords(stops, untilWords(until, month), set),
    level,
    whose: name,
    own: own !== null && !byDesk,
  };
}

/** Stops first, and no second line about a product that stopped. */
const together = (stops: News[], warnings: News[]) => {
  const covered = new Set(stops.flatMap(({ also }) => also));
  return [...stops, ...warnings.filter(({ what }) => !covered.has(what))];
};

/* The copy, to its owner. */

/** Mails about limits a day, for the copy. Limits that open and close all day send no more than these. What is left out goes into the next one. */
const COPY_MAILS = 10;
const COUNT = "mails about limits";
const LINES = 20;
const AGO = "Reached before, and not mailed until now:";

/** Claims what was not said yet, all in one statement, with its words. A name of a day or a month is said once. One for stored data has none, so it rests for a day after it was last full: use that goes back and forth is one mail. */
async function claim(db: D1Database, all: News[], now: number): Promise<News[]> {
  if (!all.length) return [];
  const names = JSON.stringify(all.map(({ what, stored, line, then }) => ({ what, before: stored ? now - DAY : 0, waits: `${line} ${then}` })));
  const [taken] = await db.batch<{ cause: string }>([
    db
      .prepare(
        `INSERT INTO ops_alert (cause, sent, kind, waits, waiting) SELECT value ->> 'what', ?2, 'limits', value ->> 'waits', ?2 FROM json_each(?1) WHERE true
         ON CONFLICT DO UPDATE SET sent = excluded.sent, kind = excluded.kind, waits = excluded.waits, waiting = ifnull(waiting, excluded.waiting) WHERE sent <= (SELECT value ->> 'before' FROM json_each(?1) WHERE value ->> 'what' = cause) RETURNING cause`,
      )
      .bind(names, now),
    // What this covers, and what is still full.
    db.prepare("INSERT INTO ops_alert (cause, sent) SELECT value, ?2 FROM json_each(?1) WHERE true ON CONFLICT DO UPDATE SET sent = excluded.sent").bind(JSON.stringify([...all.filter(({ stored }) => stored).map(({ what }) => what), ...all.flatMap(({ also }) => also)]), now),
  ]);
  const fresh = new Set(taken!.results.map(({ cause }) => cause));
  return all.filter(({ what }) => fresh.has(what));
}

/** What waits for less than this can be in a mail that is on its way. */
const ON_ITS_WAY = 5 * MINUTE;
/** What is claimed waits with its words until its mail went out. So a run that is cut off loses nothing: the next one, or the summary of the day, has it. */
async function tellCopy(env: Env, all: News[], daily: boolean, now: number) {
  const db = env.DB;
  const due = await claim(db, all, now);
  if (daily) return; // The summary of the day has them.
  const old = now - ON_ITS_WAY;
  if (!due.length && !(await db.prepare("SELECT 1 FROM ops_alert WHERE kind = 'limits' AND waits IS NOT NULL AND waiting <= ? LIMIT 1").bind(old).first())) return;
  let took = false;
  // It is news again for the next run. When D1 refuses this too, it still waits.
  const undo = async () => {
    if (took) await giveBack(COUNT).catch(() => {});
    await db.prepare("DELETE FROM ops_alert WHERE cause IN (SELECT value FROM json_each(?))").bind(JSON.stringify(due.flatMap(({ what, also }) => [what, ...also]))).run().catch(() => {});
  };
  try {
    took = await takeOne(COUNT, COPY_MAILS, midnight(now));
    if (!took) return; // It waits for the next mail.
    const before = (await takeWaiting(db, "limits", old, now)).filter(({ cause }) => !due.some(({ what }) => what === cause));
    const parts = due.slice(0, LINES).map(({ line, then }) => `${line}\n${then}`);
    const sent =
      !!(due.length + before.length) &&
      (await sendAlert(
        env,
        `ScoreRoost: ${due.length === 1 ? due[0]!.subject : due.length ? `${due.length} limits are near or reached` : "limits that were reached before"}`,
        [...parts, ...(due.length > LINES ? [`And ${due.length - LINES} more.`] : []), ...(before.length ? [[AGO, ...before.slice(-LINES).map(({ sent, text }) => `${dateInWords(sent)}: ${text}`)].join("\n")] : [])].join("\n\n") + `\nChange it on the desk: ${env.AUTH_ORIGIN}/ops/limits`,
      ));
    if (sent) await told(db, [...due.map(({ what }) => what), ...before.map(({ cause }) => cause)]).catch(() => {});
    else await undo();
  } catch (error) {
    await undo();
    throw error;
  }
}

/* A studio, to its owner. */

/** The owners of these studios, but not of one that we stopped or that goes away. */
export const ownersOf = async (env: Env, workspaces: string[]) =>
  (await env.DB.prepare(`SELECT w.id AS workspace, u.id, u.email FROM workspace w JOIN member m ON m.workspace = w.id AND m.role = 'owner' JOIN user u ON u.id = m.user WHERE w.id IN (SELECT value FROM json_each(?)) AND w.frozen IS NULL AND w.state <> 'deleting' ORDER BY w.id`)
    .bind(JSON.stringify(workspaces))
    .all<{ workspace: string; id: string; email: string }>()).results;
export const forget = (env: Env, names: string[]) => env.DB.prepare("DELETE FROM verification WHERE identifier IN (SELECT value FROM json_each(?))").bind(JSON.stringify(names)).run();

/** A studio chooses its own limits, and a hundred apps can have six each. So all that is new goes into one mail, and an owner gets few of those in a day, or they would use up the mails of everybody else. */
const LIMIT_MAILS = 3;
/** Tries that failed, for one owner and day. An address that Cloudflare refuses would else take a place in the limit for mail each hour. */
const FAILED_TRIES = 3;
/**
 * How many owners one run writes to. Each mail costs about 5 queries, and Cloudflare allows 50 in one invocation on its Free plan and 1,000 on the paid one. The hourly job goes on with the rest, which nothing has claimed.
 * shortcut: `stopsNow` asks 7 more for each studio or app that has reached a number of its own. With many of those at once on the Free plan, read them together.
 */
const OWNERS_A_RUN = { free: 3, paid: 100 };

/** The limits of studios and their apps, to their owners. `own`: what one studio hears, with its own numbers only. `ofCopy`: what stopped for everybody, without a number. */
async function tellStudios(env: Env, own: Map<string, News[]>, ofCopy: News[], studios: string[], most: number, now: number) {
  const db = env.DB;
  const asked = [...new Set([...own.keys(), ...(ofCopy.length ? studios : [])])];
  if (!asked.length) return;
  type Told = { one: News; names: string[] };
  const count = (id: string) => `limit mails ${id}`; // This name and the ones below have the person in them, so they go with the account.
  const tries = (id: string) => `limit mails failed ${id}`;
  // The owner of the copy has a mail about it, with the numbers.
  const all = (await ownersOf(env, asked)).map(({ workspace, id, email }) => ({ id, email, news: [...(own.get(workspace) ?? []), ...(isOwner(email, env) ? [] : ofCopy)].map((one): Told => ({ one, names: [one.what, ...one.also].map((name) => `${name} ${id}`) })) }));
  const time = new Date().toISOString();
  const { results } = await db.prepare("SELECT id, value + 0 AS n FROM verification WHERE id IN (SELECT value FROM json_each(?)) AND expiresAt > ?").bind(JSON.stringify(all.flatMap(({ id, news }) => [count(id), tries(id), ...news.map(({ names }) => names[0]!)])), time).all<{ id: string; n: number }>();
  const stands = new Map(results.map(({ id, n }) => [id, n]));
  // As long as stored data is full, its day of rest starts again, for each name of it.
  const full = all.flatMap(({ news }) => news.filter(({ one, names }) => one.stored && stands.has(names[0]!)).flatMap(({ one, names }) => names.map((name) => ({ name, until: new Date(one.until).toISOString() }))));
  if (full.length) await db.prepare("UPDATE verification SET expiresAt = max(expiresAt, one.value ->> 'until') FROM json_each(?1) AS one WHERE verification.id = one.value ->> 'name' AND expiresAt > ?2").bind(JSON.stringify(full), time).run();
  const next = all.map((owner) => ({ ...owner, news: owner.news.filter(({ names }) => !stands.has(names[0]!)) })).filter(({ id, news }) => news.length && (stands.get(count(id)) ?? 0) < LIMIT_MAILS && (stands.get(tries(id)) ?? 0) < FAILED_TRIES).slice(0, most);
  if (!next.length) return;
  // One statement claims for all of them, so two runs at once never say the same.
  const names = next.flatMap(({ news }) => news.flatMap(({ one, names }) => names.map((name) => ({ name, until: new Date(one.until).toISOString() }))));
  const claimed = await db
    .prepare(
      `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) SELECT value ->> 'name', value ->> 'name', '1', value ->> 'until', ?2, ?2 FROM json_each(?1) WHERE true
       ON CONFLICT (id) DO UPDATE SET expiresAt = excluded.expiresAt, updatedAt = ?2 WHERE expiresAt <= ?2 RETURNING id`,
    )
    .bind(JSON.stringify(names), time)
    .all<{ id: string }>();
  const fresh = new Set(claimed.results.map(({ id }) => id));
  let failed: unknown;
  for (const { id, email, news } of next) {
    // A person with two studios hears of the copy once: the first one takes the name.
    const due = news.filter(({ names }) => fresh.delete(names[0]!));
    if (!due.length) continue;
    // Each step by itself: the others still get theirs.
    const sure = <T>(step: Promise<T>) => step.catch((error: unknown) => void (failed = error));
    const took = await sure(takeOne(count(id), LIMIT_MAILS, midnight(now)));
    if (took && (await sure(sendMail(env, { to: email, ...studioMail(due.map(({ one }) => one)) })))) continue;
    await sure(forget(env, due.flatMap(({ names }) => names)));
    if (took) await sure(giveBack(count(id)));
    if (took) await sure(takeOne(tries(id), FAILED_TRIES, midnight(now)));
  }
  if (failed) throw failed;
}

/** The mail to the owner of a studio. */
function studioMail(due: News[]): { subject: string; text: string; rank: Rank } {
  const one = due[0]!;
  const lines = due.slice(0, LINES).map((one) => (one.level === "copy" ? one.line : `In your ${one.level} ${plainName(one.whose)}, ${one.line[0]!.toLowerCase()}${one.line.slice(1)}`));
  const theirs = due.filter((one) => one.own && one.level !== "copy");
  const text = [
    lines.join("\n") + (due.length > LINES ? `\nAnd ${due.length - LINES} more.` : ""),
    [...new Set(due.map(({ then }) => then))].join("\n"),
    theirs.length
      ? `You set ${theirs.length > 1 ? "these limits" : "this limit"} yourself, and an owner or an admin can change ${theirs.length > 1 ? "them" : "it"}. Sign in the way you always do and open the settings of the ${theirs[0]!.level}.\n`
      : "Only the person who runs ScoreRoost for you can change this limit.\n",
  ].join("\n\n");
  const subject = due.length > 1 ? `${due.length} limits in your studio are ${due.some(({ who }) => who) ? "near or reached" : "nearly used"}` : one.level === "copy" ? "A limit of your studio is reached" : one.who ? (one.who === "strangers" ? `A limit stops games and visitors in your ${one.level}` : one.who === "reads" ? `A limit stops boards and other reads in your ${one.level}` : `A limit of your ${one.level} is reached`) : `A limit of your ${one.level} is ${one.what.split(" ").at(-1)}% used`;
  return { subject, text, rank: theirs.length ? "usual" : "last" };
}

/** Looks at the marks that `judge` saved, and at the numbers of each level that has a stop. */
async function stopsNow(db: D1Database, now: number) {
  const [setting, studios, apps] = await db.batch([
    db.prepare("SELECT (SELECT value FROM ops_setting WHERE name = 'limits') AS limits, (SELECT value FROM ops_setting WHERE name = 'guard') AS guard"),
    db.prepare("SELECT id, id AS workspace, name, guard FROM workspace WHERE frozen IS NULL AND state <> 'deleting' AND EXISTS (SELECT 1 FROM app WHERE workspace = workspace.id AND status <> 'deleting')"),
    db.prepare("SELECT id, workspace, name, guard FROM app WHERE status <> 'deleting' AND guard IS NOT NULL"),
  ]);
  const { limits, guard: ofCopy } = (setting!.results as { limits: string | null; guard: string | null }[])[0]!;
  const set = copyOf(limits);
  const month = monthOf(now, set.renews);
  const said = <T>(all: (T | undefined)[]) => all.filter((one) => one !== undefined);
  const { lines } = await limitsOfLevel(db, null, now);
  // A line shows one stop. Where games go on for longer than reads, that they stopped too is a second thing to tell.
  const gamesLast = set.reads < set.strangers;
  const marked = ofCopy ? (JSON.parse(ofCopy) as { stops: Stop[] }).stops : [];
  const both = (line: LimitLine) => (gamesLast && line.full?.who === "reads" && marked.some(({ product, who }) => product === line.product && who === "strangers") ? [line, { ...line, full: { ...line.full, who: "strangers" as const } }] : [line]);
  const heard = lines.filter(({ product }) => !set.quiet.includes(product));
  const copy = said(heard.flatMap(both).map((line) => stopNews("copy", "", "", line, month, set)));
  // Without the numbers of the copy: a studio learns only that it is full.
  const bare = said(lines.filter(({ product }) => productsOf("studio").includes(product)).flatMap(both).map((line) => stopNews("copy", "", "", line, month, set, false))).map((one) => ({ ...one, line: `The whole ScoreRoost that your studio is in has reached a limit. ${one.line}` }));
  const own = new Map<string, News[]>();
  type Row = { id: string; workspace: string; name: string; guard: string | null };
  const all = studios!.results as Row[];
  for (const [level, rows] of [["studio", all], ["app", apps!.results as Row[]]] as const)
    for (const { id, workspace, name, guard } of rows) {
      const mark = guard ? (JSON.parse(guard) as { day: string; stops: Stop[] }) : null;
      // A part of the copy's day stands as "copy". For a test app that is its share, which nobody has to hear.
      const stopped = mark?.day === month.day ? mark.stops.filter((stop) => stop.level === level || (level === "studio" && !lines.some(({ product, full }) => full && product === stop.product))) : [];
      if (!stopped.length) continue;
      // Reads that stopped cover the strangers when those stop before: one line for each product.
      const newest = stopped.filter(({ product, who }) => who !== "strangers" || gamesLast || !stopped.some((one) => one.who === "reads" && one.product === product));
      const { lines: theirs } = await limitsOfLevel(db, level === "app" ? { app: id } : { studio: id }, now);
      const news = newest.flatMap(({ product, level: whose, who }) => {
        const line = theirs.find((one) => one.product === product);
        if (!line) return [];
        if (whose !== "copy") return said([stopNews(level, id, name, { ...line, full: { who, level: whose } }, month, set)]);
        // The part of one studio of what the copy may use.
        const { limit, per } = lines.find((one) => one.product === product)!;
        return said([stopNews("copy", id, name, { ...line, per, used: null, limit, full: { who, level: whose } }, month, set, false)]).map((one) => ({ ...one, line: `The part of the limit for ${NAMES[product]} that one studio may use is used up.`, what: `limit part ${id} ${product} ${who} ${per === "stored" ? "stored" : month.day}`, also: [] }));
      });
      own.set(workspace, [...(own.get(workspace) ?? []), ...news]);
    }
  return { month, set, copy, bare, own, studios: all.map(({ id }) => id) };
}

/** Tells everybody what is news about the limits. `limits`: what passed a step of the warnings, which only the hourly job looks up. */
export async function tellLimits(env: Env, limits: Near[], now: number) {
  if (!(await canMail(env))) return; // Nothing is claimed, so the first mail after the sender is set tells what is full then.
  const { month, set, copy, bare, own, studios } = await stopsNow(env.DB, now);
  const { on, rules } = await alertRules(env.DB);
  if (on && rules.kinds.limits !== "desk")
    await tellCopy(env, together(copy, limits.filter(({ level, product }) => level === "copy" && !set.quiet.includes(product)).map((one) => nearNews(one, month, set))), rules.kinds.limits === "daily", now);
  const warnings = Map.groupBy(limits.filter(({ level }) => level !== "copy"), ({ workspace }) => workspace);
  const theirs = new Map([...new Set([...own.keys(), ...warnings.keys()])].map((studio) => [studio, together(own.get(studio) ?? [], (warnings.get(studio) ?? []).map((one) => nearNews(one, month, set)))]));
  await tellStudios(env, theirs, bare, studios, OWNERS_A_RUN[set.plan], now);
}

/** What `judge` calls when it saved a new stop. It never throws, and the call that caused it does not wait. */
export async function tellStops(now: number) {
  try {
    await tellLimits(ours, [], now);
  } catch (error) {
    report({ event: "limit_mail_failed", name: (error as Error).name, message: (error as Error).message });
  }
}
