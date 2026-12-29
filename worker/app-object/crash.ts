import { type CleanCrash, cleanCrash, sameness, titleOf } from "../crash-text";
import { compareVersions } from "../game-version";
import type { Room } from "../guard";
import { PLATFORMS } from "../listing-words";
import { CRASHES } from "../numbers";
import type { CRASH_STATES, CrashMark, GameCrash, GameVersions } from "../schemas";
import { HOUR, toNextHour } from "./day";
import { no, partCall } from "./made";
import { queue } from "./outbox";
import { type PartLife, partOf } from "./parts";
import { type Refusal, overBudget } from "./score";
import { DAY, Store, dateOf, iso } from "./store";

/**
 * Crash reports. The same crash is one line with counts by day, version and platform. No player is in these tables, and nothing here may ask for one.
 * The texts are masked before they come here (worker/crash-text.ts). They can still hold what a mask did not see, so they are in no log, webhook, copy of ours or answer to an agent.
 */

type State = (typeof CRASH_STATES)[number];
/** The crash for what found no room. It has counts only, so nobody can fill it with texts. */
const OTHER = "other";
/** How long the counts of a crash are shown. */
const SHOWN_DAYS = 30;

/** The reports of this hour, by our clock, and how many of them were a new crash. */
type Hour = { hour: number; calls: number; fresh: number };
/** Kept while the object is awake. `kv` has it at each tenth of the most, so that a sleep forgets less than that and a report that writes nothing costs nothing. */
const hours = new WeakMap<Store, Hour>();

/** How many reports of one hour the app takes. `step` is 5% of its requests of a day, so a flood never takes more than that part of the day. */
export const reportsAnHour = ({ step }: Room) => Math.min(CRASHES.hour.most, Math.max(CRASHES.hour.least, Math.floor(step.requests / 24)));

/**
 * One report. `fresh` false: this visitor made enough new crashes today, so another one goes to `other`. `made`: it was a new crash.
 * `rest`: the object wants no report for so many seconds, and whoever asks answers without it. The game never hears of it.
 */
export function addCrash(store: Store, report: GameCrash, fresh: boolean, budget: Room, now: number): Refusal | { rest: number } | { made: boolean } {
  if (!partOf(store, "crashes")) return no(store, { refused: "part_off", part: "crashes" });
  const real = now - store.offset;
  const hour = Math.floor(real / HOUR);
  const rest = { rest: toNextHour(real) };
  const most = reportsAnHour(budget);
  const kept = hours.get(store) ?? store.kv.get<Hour>("crash_hour");
  const is = kept?.hour === hour ? { ...kept } : { hour, calls: 0, fresh: 0 };
  if (is.calls >= most) return rest;
  is.calls++;
  hours.set(store, is); // Before the change: one that fails counts too.

  const crash = cleanCrash(report);
  const id = store.hash(`crash ${sameness(crash)}`).slice(0, 16);
  const said = partCall(store, budget, "crashes", "guest", now, () => {
    const made = count(store, id, crash, fresh && is.fresh < CRASHES.fresh, now);
    if (made) is.fresh++;
    if (made || is.calls % Math.ceil(most / 10) === 0) {
      store.kv.put("crash_hour", is);
      store.bill(1);
    }
    return { made };
  });
  return "refused" in said ? rest : said;
}

type Row = { id: string; kind: string; title: string | null; created: number; day: string; days: number; state: State; fixed_in: string | null; again: number };
const find = (store: Store, id: string) => store.all<Row>("SELECT id, kind, title, created, day, days, state, fixed_in, again FROM crash WHERE id = ?", id)[0];

/** Writes one report down. True when it is a new crash. */
function count(store: Store, asked: string, crash: CleanCrash, fresh: boolean, now: number): boolean {
  const today = dateOf(now);
  let id = asked;
  let found = find(store, id);
  const made = !found && fresh && hasRoom(store);
  if (!found && !made) found = find(store, (id = OTHER));
  if (found?.state === "ignored") {
    // Its day moves on, so that it stays ignored for as long as it comes.
    if (found.day !== today) store.all("UPDATE crash SET day = ?, days = days + 1 WHERE id = ?", today, id);
    return false;
  }

  if (!found) {
    store.all("INSERT INTO crash (id, kind, title, created, day) VALUES (?, ?, ?, ?, ?)", id, id === OTHER ? "error" : crash.kind, id === OTHER ? null : titleOf(crash), now, today);
    if (made) opened(store, id, crash, 0, now);
  } else {
    // An older version still has it. That says nothing about the fix.
    const back = found.fixed_in !== null && compareVersions(crash.version, found.fixed_in) >= 0;
    if (back) {
      store.all("UPDATE crash SET day = ?1, days = days + (day <> ?1), state = 'open', fixed_in = NULL, again = again + 1 WHERE id = ?2", today, id);
      opened(store, id, crash, found.again + 1, now);
    } else if (found.day !== today) store.all("UPDATE crash SET day = ?, days = days + 1 WHERE id = ?", today, id);
  }

  let [version, platform]: [string, string] = [crash.version, crash.platform];
  const lineOf = () => store.all<{ count: number }>("SELECT count FROM crash_day WHERE crash = ? AND day = ? AND version = ? AND platform = ?", id, today, version, platform)[0]?.count;
  let before = lineOf();
  if (before === undefined && store.all<{ n: number }>("SELECT count(*) AS n FROM crash_day WHERE crash = ? AND day = ? AND version <> ?", id, today, OTHER)[0]!.n >= CRASHES.kinds) {
    [version, platform] = [OTHER, OTHER];
    before = lineOf();
  }
  // From 100 on, one report in so many is written and stands for all of them. So the count is right on average, and a flood of one crash costs few rows.
  const times = before === undefined || before < 100 ? 1 : before < 1000 ? 10 : before < 10_000 ? 100 : 1000;
  if (times === 1 || Store.lucky(times))
    store.all("INSERT INTO crash_day (crash, day, version, platform, count) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET count = count + excluded.count", id, today, version, platform, times);

  if (id !== OTHER && version !== OTHER && !store.all("SELECT 1 FROM crash_sample WHERE crash = ? AND version = ?", id, version).length) {
    store.all("INSERT INTO crash_sample (crash, version, at, platform, engine, message, stack) VALUES (?, ?, ?, ?, ?, ?, ?)", id, version, now, crash.platform, crash.engine, crash.message, crash.stack);
    store.all("DELETE FROM crash_sample WHERE crash = ?1 AND version IN (SELECT version FROM crash_sample WHERE crash = ?1 AND version <> ?2 ORDER BY at DESC, version LIMIT -1 OFFSET ?3)", id, version, CRASHES.samples - 1);
  }
  return made;
}

/** Without a title and a text: a stranger wrote them. */
const opened = (store: Store, crash: string, { kind, version, platform }: CleanCrash, again: number, now: number) => queue(store, "crash.opened", { crash, kind, version, platform, again }, now);

/** Whether there is a place for one more crash. When there is none, the one that matters least goes: nobody marked it, it never came back after a fix, and it came on the fewest days. */
function hasRoom(store: Store) {
  if (store.all<{ n: number }>("SELECT count(*) AS n FROM crash WHERE id <> ?", OTHER)[0]!.n < CRASHES.groups) return true;
  // The days come first, because they are in the row. The counts are added up only for those that are equal.
  const [least] = store.all<{ id: string }>(
    `SELECT id FROM crash WHERE state = 'open' AND again = 0 AND id <> ?1 AND days = (SELECT min(days) FROM crash WHERE state = 'open' AND again = 0 AND id <> ?1)
     ORDER BY (SELECT ifnull(sum(count), 0) FROM crash_day WHERE crash = crash.id), day, id LIMIT 1`,
    OTHER,
  );
  if (least) drop(store, [least.id]);
  return !!least;
}

function drop(store: Store, ids: string[]) {
  const list = JSON.stringify(ids);
  for (const [table, key] of [["crash_day", "crash"], ["crash_sample", "crash"], ["crash", "id"]] as const) store.all(`DELETE FROM ${table} WHERE ${key} IN (SELECT value FROM json_each(?))`, list);
}

/* ---- What a person or the developer's server does ---- */

/** One crash in the list. `about`: from 100 a day on the count is an estimate. `message`: read from the newest report each time, never stored in the title, and gone with that report. */
export type CrashLine = { crash: string; kind: string; title: string | null; message: string | null; state: State; fixed_in: string | null; again: number; first_at: string; last_day: string; count: number; about: boolean };
const from = (now: number) => dateOf(now - (SHOWN_DAYS - 1) * DAY);
function lines(store: Store, now: number, where: string, value: string): CrashLine[] {
  return store
    .all<Omit<Row, "days"> & { message: string | null; count: number; most: number }>(
      // Joined, so that each count is read once.
      `SELECT c.id, kind, title, created, c.day, state, fixed_in, again,
         (SELECT message FROM crash_sample WHERE crash = c.id ORDER BY at DESC, version DESC LIMIT 1) AS message,
         ifnull(sum(d.count), 0) AS count, ifnull(max(d.count), 0) AS most
       FROM crash c LEFT JOIN crash_day d ON d.crash = c.id AND d.day >= ?1 WHERE ${where} GROUP BY c.id ORDER BY c.day DESC, count DESC, c.id`,
      from(now),
      value,
    )
    // Without a title there was only a message.
    .map(({ id, title, message, created, day, count, most, ...one }) => ({ crash: id, ...one, title: title ?? message, message, first_at: iso(created), last_day: day, count, about: most >= 100 }));
}

/** All of them, the newest day first: there are few. */
export const listCrashes = (store: Store, state: State | "all", now: number) => ({ crashes: lines(store, now, "?2 IN ('all', state)", state) });
/** How many are open. */
export const openCrashes = (store: Store) => store.all<{ n: number }>("SELECT count(*) AS n FROM crash WHERE state = 'open'")[0]!.n;

export function readCrash(store: Store, id: string, now: number) {
  const [line] = lines(store, now, "id = ?2", id);
  if (!line) return { refused: "no_crash" as const };
  return {
    ...line,
    days: store.all<{ day: string; version: string; platform: string; count: number }>("SELECT day, version, platform, count FROM crash_day WHERE crash = ? AND day >= ? ORDER BY day DESC, count DESC, version, platform", id, from(now)),
    samples: store
      .all<{ version: string; platform: string; engine: string | null; message: string | null; stack: string | null; at: number }>("SELECT version, platform, engine, message, stack, at FROM crash_sample WHERE crash = ? ORDER BY at DESC, version DESC", id)
      .map(({ at, ...one }) => ({ ...one, at: iso(at) })),
  };
}

/** Says that a crash is fixed in a version, is of no interest, or is open again. The same again writes nothing. */
export function markCrash(store: Store, id: string, sent: CrashMark, budget: Room, now: number): Refusal | CrashLine {
  const found = find(store, id);
  if (!found) return { refused: "no_crash" };
  if (id === OTHER && sent.state === "fixed") return { refused: "bad_request" }; // It is many crashes.
  const fixed_in = sent.fixed_in ?? null;
  if (found.state !== sent.state || found.fixed_in !== fixed_in) {
    const over = overBudget(store, budget, now);
    if (over) return over;
    store.change(now, () => void store.all("UPDATE crash SET state = ?, fixed_in = ? WHERE id = ?", sent.state, fixed_in, id));
  }
  return lines(store, now, "id = ?2", id)[0]!;
}

/** Deletes one, all, or those that came once and that nobody marked. It takes away, so no limit stops it. */
export type WhichCrashes = { crash: string } | { all: true } | { once: true };
export function clearCrashes(store: Store, which: WhichCrashes, now: number) {
  return store.change(now, () => {
    const [where, value] = "crash" in which ? ["id = ?", which.crash] : "all" in which ? ["?1 = ?1", ""] : ["id <> ? AND state = 'open' AND again = 0 AND days = 1 AND (SELECT ifnull(sum(count), 0) FROM crash_day WHERE crash = crash.id) <= 1", OTHER];
    const ids = store.all<{ id: string }>(`SELECT id FROM crash WHERE ${where}`, value).map(({ id }) => id);
    if (ids.length) drop(store, ids);
    return { removed: ids.length };
  });
}

/** What the rule for versions does, for each platform. */
function versionsInWords(rules: GameVersions | null) {
  if (!rules) return "Every version of your game can play.";
  const lines = Object.entries(rules.platforms).map(([name, { oldest, newest }]) => {
    const on = PLATFORMS[name as keyof typeof PLATFORMS];
    return `${on}: ${[oldest !== undefined && `players below ${oldest} can't go on until they update`, newest !== undefined && `players below ${newest} hear that there is a new version`].filter(Boolean).join(", and ")}.`;
  });
  return `${lines.join(" ")} Your game has to ask at its start, and to show it. ${rules.refuse ? "A call that saves something is refused from a version that is too old, if the game sends its version. A changed game can send another one." : "No call is refused."}`;
}

/** Crash reports. No player is in their tables, and each table has a date after which its rows go: worker/end-dates.ts. No export and no copy of ours has a report. */
export const crashLife: PartLife = {
  settings: {
    crashes: {
      words: (on) =>
        on
          ? "Your game can report its crashes and errors. Ask players first: nothing is sent until your game does it. A report names no player. The text of one stays for 30 days, and the counts for 90 days after the last one."
          : "Your game can't report crashes. Reports that are there stay until their end date, and you can still read and delete them.",
    },
    game_versions: { words: versionsInWords },
  },
};
