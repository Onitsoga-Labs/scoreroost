import { createHash } from "node:crypto";
import { env, waitUntil } from "cloudflare:workers";
import { alert, isNews } from "./alerts";
import { HOUR, MINUTE } from "./app-object/day";
import { meaningOf } from "./faults";

/** Every failure on our side goes through here, so that no route forgets the rules: our ids and the route pattern, never a body, a URL, a player's id, an email address or a refused value. */
export type Failure = { event: string; name?: string; message?: string; [more: string]: unknown };

const MOST_CAUSES = 500;
/** What this isolate remembers of a cause: when it last wrote it, how often it came since, the last three times, and whether it wrote the third one at once. */
const written = new Map<string, { at: number; held: number; recent: number[]; third: boolean }>();

/** Causes in D1. The solved ones go first, then those that a browser reported, and then the oldest. */
export const MOST_ERRORS = 500;
/** An error that did not come for so long solves itself. */
export const SOLVED_AFTER_DAYS = 7;
/** `muted` of a cause that gets no mail until somebody solves it. */
export const UNTIL_SOLVED = Number.MAX_SAFE_INTEGER;
/** The key of an hour in ops_error_hour, such as 2026-12-25T13. */
export const hourOf = (time: number) => new Date(time).toISOString().slice(0, 13);
let added = 0;

/** Logs a failure, once a minute for one cause, counts it for the ops desk and tells the owner. It never throws and never makes the caller wait. `mails` is false for a mail to the owner that failed: a mail cannot say so. */
export function report(failure: Failure, mails = true) {
  try {
    // It catches its own failures. The runtime refuses waitUntil outside a request, and the work then runs without it.
    waitUntil(note(failure, mails));
  } catch {}
}

/** Our own keys, and the license of a copy. Not even the log holds one. */
const KEYS = /sr_(sk|ck|ak|pk|pt|ps|wh|rc|mt)_[\w-]+|srl1\.[\w.-]+/g;

/** What looks like a person or a key is taken out of everything that is written down: the log, D1 and the email. */
const clean = (text: string) =>
  text
    .replace(/[^\s@'"<>()]+@[^\s@'"<>()]+/g, "[email]")
    .replace(/(\d{1,3}\.){3}\d{1,3}|([0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}/gi, "[address]")
    .replace(KEYS, "[key]");
/** For D1 and the email, on one line. */
const safe = (text: string) => clean(text.replace(/\s+/g, " ")).slice(0, 300);

async function note(failure: Failure, mails: boolean) {
  try {
    const place = [failure.event, failure.method, failure.route ?? failure.tool ?? failure.job].filter(Boolean).join(" ");
    const name = String(failure.name ?? "");
    const message = safe(String(failure.message ?? failure.cause ?? ""));
    const app = typeof failure.app === "string" ? failure.app : null;
    // Anybody who is signed in can report a page. So its cause is the page and the kind of error, and the place in our file is only shown.
    const page = failure.event === "page_broke";
    // A word with a digit is a number or an id, and the same fault must give the same cause.
    const cause = createHash("sha256").update(JSON.stringify([place, name, page ? "" : message.replace(/[\w-]*\d[\w-]*/g, "#")])).digest("hex").slice(0, 16);
    const now = Date.now();

    // A loop of failures must not write a row for each one, and no line of the log: both are billed.
    // shortcut: what is counted after the last write is lost with the isolate. Count in an object if `times` must be exact.
    const { short, kind = "errors", says, next } = meaningOf({ place, message });
    const last = written.get(cause);
    const recent = [...(last?.recent ?? []), now].slice(-3);
    let third = recent.length === 3 && recent[0]! > now - HOUR;
    // The third short fault in an hour is news, so it does not wait for the minute.
    if (last && last.at > now - MINUTE && !(short && third && !last.third)) return void (last.held++, (last.recent = recent));
    if (written.size >= MOST_CAUSES) written.clear();
    written.set(cause, { at: now, held: 0, recent, third });
    console.error(JSON.stringify(failure, (_, value: unknown) => (typeof value === "string" ? clean(value) : value)));
    const times = 1 + (last?.held ?? 0);

    const version = env.CF_VERSION_METADATA?.id || null;
    const held = times > 1 ? recent.at(-2)! : 0; // The one before this that is written only now.

    let row: { times: number; first: number; again: number; muted: number | null } = { times, first: now, again: 0, muted: null };
    try {
      const [old, saved] = await env.DB.batch<Record<string, number | null>>([
        env.DB.prepare("SELECT last, before, solved FROM ops_error WHERE cause = ?").bind(cause),
        env.DB.prepare(
          `INSERT INTO ops_error (cause, place, name, message, app, first, last, before, times, version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, nullif(?9, 0), ?7, ?8)
           ON CONFLICT DO UPDATE SET before = max(last, ?9), last = excluded.last, times = times + excluded.times, app = excluded.app, message = excluded.message, version = excluded.version, again = again + (solved IS NOT NULL), solved = NULL
           RETURNING times, first, again, muted`,
        ).bind(cause, place, name, message, app, now, times, version, held),
        env.DB.prepare("INSERT INTO ops_error_hour (hour, times) VALUES (?, ?) ON CONFLICT DO UPDATE SET times = times + excluded.times").bind(hourOf(now), times),
      ]);
      row = saved!.results[0] as typeof row;
      const was = old!.results[0];
      // The two before this one can come from other isolates.
      third ||= [held, was?.last ?? 0, was?.before ?? 0].sort((a, b) => b - a)[1]! > now - HOUR;
      if (was && was.solved !== null) isNews(cause);
      // Not at each new cause, because it reads the whole table. In a flood the table is some rows over its limit.
      if (!was && added++ % 20 === 0)
        await env.DB.prepare(`DELETE FROM ops_error WHERE cause IN (SELECT cause FROM ops_error WHERE cause <> ? ORDER BY solved IS NULL, place NOT GLOB 'page_broke *', last LIMIT max(0, (SELECT count(*) FROM ops_error) - ${MOST_ERRORS}))`).bind(cause).run();
    } catch {} // D1 is down. The log has the line, and the email still goes out.
    if (!mails || (short && !third) || (row.muted ?? 0) > now) return;

    await alert(
      kind,
      cause,
      null,
      `${row.again ? "again, " : ""}${name || "a failure"} in ${place}`,
      [
        `What failed: ${[name, message].filter(Boolean).join(": ") || failure.event}`,
        `Where: ${place}`,
        ...(app ? [`App: ${app}`] : []),
        `How often: ${row.times} since ${new Date(row.first).toISOString()}${row.again ? ". It was solved, and came back" : ""}`,
        `Last time: ${new Date(now).toISOString()}`,
        ...(version ? [`Version of this copy: ${version}`] : []),
        `What it most likely means: ${says}`,
        `What to do: ${next}`,
        `On the desk: ${env.AUTH_ORIGIN}/ops/errors`,
      ].join("\n"),
      page,
    );
  } catch {} // Reporting a failure must never be one. The log line is there.
}
