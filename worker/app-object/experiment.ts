import { z } from "zod";
import { CONFIG_LIMITS, EXPERIMENTS } from "../numbers";
import { type ExperimentInput, type Json, experiment as sentTest } from "../schemas";
import { type After, type Counts, type Verdict, dayInWords, variantName, verdict, verdictInWords } from "../verdict";
import { configBytes, configOf, type For, kindOf, planConfig, short } from "./config";
import { listed } from "./format";
import { canBeFaked } from "./goal";
import { takesScores } from "./made";
import { queue } from "./outbox";
import type { Checked, PartLife, Whole } from "./parts";
import type { SentEvent } from "./score";
import { type Refused, type Saved, type TurnedOff, rulesOf, turnedOff } from "./setup";
import { DAY, type Store, dateOf, iso } from "./store";
import { dropTimer, setTimer } from "./timer";

/**
 * A/B tests on live config. Some players get other values, and what each group does is counted.
 * Which variant a player has is worked out from a keyed hash whenever somebody asks. It is stored nowhere, and no log, webhook or export says it.
 * What is stored are counts for each day, and one mark that a player did what the test counts, so that it counts once.
 */

/** Why a test cannot work as it was sent. */
export type ExperimentWhy = "unknown_value" | "value_for_segments" | "other_kind" | "same_value" | "unknown_goal" | "starts_too_early" | "value_taken";

type Values = Record<string, Json>;
type Goal = ExperimentInput["goal"];
/** What stands in `settings_json`. `variants` has b, c and d. */
type Settings = { variants: Values[]; goal: Goal; share: number };
/** One that is planned or runs. `starts` and `until` are UTC days, and `until` is the first one after it. */
export type Test = { id: number; key: string; title: string; starts: string; until: string } & Settings;
type Player = { number: number; id: string };

/** Settings that cannot be read take part in nothing, and end as too early: one damaged row must not stop the timers of the app. */
const isWhole = ({ variants, goal, share }: Partial<Settings>) => Array.isArray(variants) && variants.length > 0 && !!goal && typeof share === "number";
const runs = (test: Test, today: string) => test.starts <= today && today < test.until && isWhole(test);
/** Those that run now. An app without one reads nothing. */
const running = (store: Store, now: number) => (store.extras ? rulesOf(store).experiments.filter((test) => runs(test, dateOf(now))) : []);
const plus = (day: string, days: number) => dateOf(Date.parse(day) + days * DAY);

/** The variant of a player as a number, where 0 is `a`, or null for one who is not in the test. The key and the start are in the hash, so two tests do not follow each other. */
export function variantOf(store: Store, { key, starts, share, variants }: Pick<Test, "key" | "starts" | "share" | "variants">, id: string): number | null {
  const hash = store.hash(`experiment ${key} ${starts} ${id}`);
  return parseInt(hash.slice(0, 8), 16) % 100 < share ? parseInt(hash.slice(8, 16), 16) % (variants.length + 1) : null;
}

/** Whether they said no to player segments, which is also the no to tests, or are only kept. */
const saysNo = (store: Store, id: string) => store.all("SELECT 1 FROM player WHERE external_id = ? AND (no_segments = 1 OR restricted IS NOT NULL)", id).length > 0;

/** The values that take the place of those in live config for this player. */
export function valuesInTests(store: Store, id: string, now: number): Map<string, Json> {
  const tests = running(store, now);
  if (!tests.length || saysNo(store, id)) return new Map();
  return new Map(tests.flatMap((test) => Object.entries(test.variants[(variantOf(store, test, id) ?? 0) - 1] ?? {})));
}

/* ---- Counting ---- */

const add = (store: Store, test: number, day: string, variant: number, seen: number, did: number) =>
  store.all("INSERT INTO experiment_day (experiment, day, variant, seen, did) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET seen = seen + excluded.seen, did = did + excluded.did", test, day, variant, seen, did);
const readPlayer = (store: Store, number: number) => store.all<{ no: number; created: number }>("SELECT no_segments = 1 OR restricted IS NOT NULL AS no, created FROM player WHERE number = ?", number)[0]!;
const byGame = (store: Store, test: number) => void store.all("UPDATE experiment SET by_game = 1 WHERE id = ? AND by_game = 0", test);

/*
 * Nobody has a mark for having been seen. Who has a last day in the test, and has not said no, is counted as seen: every way to such a day counts them, and a no takes them out again.
 * So `did` is never counted for somebody who is not in `seen`, and a no and a yes in turns count nobody twice.
 */

/** The first moment of the tests that run, or Infinity. An import gives a new player a day before it, and they count as seen when they play. */
export const testsBegan = (store: Store, now: number) => Math.min(...running(store, now).map(({ starts }) => Date.parse(starts)));

/**
 * One event of a player, for the tests that run: `before` is the last day of the player before it, and `reached` the goals that it reached.
 * `decide` in score.ts calls it last, and only while there is a test. An action from another app says that the player was here, and never that they did it.
 */
export function countIn(store: Store, player: Player, event: SentEvent, before: string | null, reached: string[], now: number): void {
  const today = dateOf(now);
  const tests = running(store, now);
  if (!tests.length) return;
  const { no, created } = readPlayer(store, player.number);
  if (no) return;
  const born = dateOf(created);
  for (const test of tests) {
    const { id, goal, starts, until } = test;
    const back = "back" in goal;
    if (back && born < starts) continue;
    const seen = Number(before === null || before < starts);
    // What was done before the start does not count, also when it arrives late.
    const does = back
      ? !seen && before !== today && plus(born, goal.back) === today
      : dateOf(event.at) >= starts && ("action" in goal ? !!event.actions?.some(({ name }) => name === goal.action) : reached.includes(goal.goal));
    let did = Number(does && event.from === undefined);
    if (!seen && !did) continue;
    const variant = variantOf(store, test, player.id);
    if (variant === null) continue;
    if (did && !back && !store.all("INSERT INTO experiment_done (player, experiment, ends) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING 1", player.number, id, Date.parse(until)).length) did = 0;
    if (!seen && !did) continue;
    // Each player counts for `back` on the line of their first day, so that a read can leave out those whose day has not come.
    add(store, id, back ? born : today, variant, seen, did);
    // A game can have filled the goal itself, also when the last step came from the server.
    const filled = did && "goal" in goal && rulesOf(store).goals.some((one) => one.key === goal.goal && canBeFaked(one));
    if (event.by_game || filled) byGame(store, id);
  }
}

/** Whether a last day puts a player in a test. For `back` only a new player, and only until their day is over: what was counted by then stays, and nothing can come to it. */
function isIn({ starts, goal }: Test, born: string, last: string | null, today: string) {
  if (last === null || last < starts) return false;
  if (!("back" in goal)) return true;
  const day = plus(born, goal.back);
  return born >= starts && (today < day || (today === day && last < today));
}

/**
 * Counts a player as seen who came to a day in a test without an event: they said yes again, or take over a guest. `before` is their own last day until now, and `last` the one that they get.
 * `device`: how the player who had that day was made. A game can have sent it, when games may send anything here.
 */
export function countSeen(store: Store, player: Player, before: string | null, now: number, last = dateOf(now), device = 0): void {
  const { no, created } = readPlayer(store, player.number);
  if (no) return;
  const born = dateOf(created);
  for (const test of running(store, now)) {
    if ((before !== null && before >= test.starts) || !isIn(test, born, last, dateOf(now))) continue;
    const variant = variantOf(store, test, player.id);
    if (variant === null) continue;
    add(store, test.id, "back" in test.goal ? born : dateOf(now), variant, 1, 0);
    if (device && takesScores(store)) byGame(store, test.id);
  }
}

/** A no takes a player out of the counts of the tests that run, and their marks away. Call it only when they had not said it before. */
export function countOut(store: Store, player: Player, last: string | null, now: number): void {
  const born = dateOf(readPlayer(store, player.number).created);
  const today = dateOf(now);
  for (const test of running(store, now)) {
    if (!isIn(test, born, last, today)) continue;
    const variant = variantOf(store, test, player.id);
    if (variant === null) continue;
    const back = "back" in test.goal;
    // On which day they were counted is stored nowhere, so the last one that has somebody gives one back. A result only has the sum.
    const less = (what: "seen" | "did") =>
      store.all(`UPDATE experiment_day SET ${what} = ${what} - 1 WHERE experiment = ?1 AND variant = ?2 AND day = (SELECT max(day) FROM experiment_day WHERE experiment = ?1 AND variant = ?2 AND ${what} > 0 AND day <= ?3)`, test.id, variant, back ? born : today);
    less("seen");
    if (store.all("SELECT 1 FROM experiment_done WHERE player = ? AND experiment = ?", player.number, test.id).length) less("did");
  }
  store.all("DELETE FROM experiment_done WHERE player = ?", player.number);
}

/** What was counted in each variant, up to today. For `back`, only the players whose day is over, and `waiting` is how many are left. */
function countsOf(store: Store, { id, starts, until, goal, variants }: Test, today: string): { counts: Counts[]; waiting?: number } {
  const back = "back" in goal ? goal.back : null;
  // The day of a player came if it lies before today and before the end.
  const last = back === null ? "9999" : plus(today < until ? today : until, -back);
  const rows = store.all<{ variant: number; over: number; seen: number; did: number }>("SELECT variant, day < ?3 AS over, sum(seen) AS seen, sum(did) AS did FROM experiment_day WHERE experiment = ?1 AND day >= ?2 GROUP BY 1, 2", id, starts, last);
  const counts = [0, ...variants].map((_, at) => {
    const row = rows.find(({ variant, over }) => variant === at && over);
    return { seen: row?.seen ?? 0, did: row?.did ?? 0 };
  });
  return { counts, ...(back !== null && { waiting: rows.reduce((sum, { over, seen }) => sum + (over ? 0 : seen), 0) }) };
}

/* ---- The end ---- */

type Stopped = null | "person" | "restore";
/** What a test came to, as it is stored. The values of `a` are in it, because live config can change later. */
const result = z.strictObject({
  verdict: z.enum(["too_early", "no_clear_difference", "better", "uneven"]),
  winner: z.string().nullable(),
  applied: z.boolean(),
  stopped: z.enum(["person", "restore"]).nullable(),
  reads: z.string(),
  variants: z.array(z.strictObject({ variant: z.string(), values: z.record(z.string(), z.unknown() as unknown as z.ZodType<Json>), seen: z.int().min(0), did: z.int().min(0) })),
});
type Result = z.output<typeof result>;

type Row = { id: number; key: string; title: string; starts: string; until: string; settings_json: string; ended: number | null; by_game: number; result_json: string | null };
const COLUMNS = "id, key, title, starts, until, settings_json, ended, by_game, result_json";
/** What stands in a column, or nothing when it cannot be read. */
function parsed(json: string | null): object {
  try {
    return Object(JSON.parse(json ?? "{}"));
  } catch {
    return {};
  }
}
const testOf = ({ settings_json, ended: _, by_game: __, result_json: ___, ...row }: Row) => ({ ...parsed(settings_json), ...row }) as Test;
/** What everybody has now of the values that a test changes. */
function usual(values: { key: string; value: Json }[], { variants }: Test): Values {
  const named = new Set(variants.flatMap((one) => Object.keys(one)));
  return Object.fromEntries(values.filter(({ key }) => named.has(key)).map(({ key, value }) => [key, value]));
}
const withValues = (a: Values, { variants }: Test, counts: Counts[]) => [a, ...variants].map((values, at) => ({ variant: variantName(at), values, ...counts[at]! }));
const STOPPED = { person: "Too early to say, because the test was stopped before its end.", restore: "Too early to say, because the app was restored from a backup while the test ran." };

/** Ends a test. It may not throw, because it runs in the one change of all timers: settings that cannot be read end as too early. `a`: what everybody had while it ran, when the save that stops it changes that. Call it only inside `store.change`. */
export function endExperiment(store: Store, id: number, why: "done" | "person", now: number, a?: Values): void {
  const [row] = store.all<Row>(`SELECT ${COLUMNS} FROM experiment WHERE id = ? AND ended IS NULL`, id);
  if (!row) return;
  const test = testOf(row);
  const whole = isWhole(test);
  const { counts } = whole ? countsOf(store, test, dateOf(now)) : { counts: [] };
  const all = whole ? configOf(store) : [];
  const said = why === "done" && whole ? verdict(counts) : { verdict: "too_early" as const, winner: null };
  const won = said.winner === null ? null : Object.entries(test.variants[said.winner - 1]!);
  // A stranger can make guests, read what each one gets, and send the goal for one variant only. So numbers of a game change nothing by themselves.
  const fits = won?.every(([key, value]) => all.some((one) => one.key === key && !one.for && kindOf(one.value) === kindOf(value)));
  const after: After = row.by_game ? "by_game" : fits ? "applied" : "gone";
  const applied = won !== null && after === "applied";
  if (applied) for (const [key, value] of won) store.all("UPDATE config SET value_json = ?1, changed = ?2 WHERE key = ?3 AND value_json <> ?1", JSON.stringify(value), now, key);
  const stopped: Stopped = why === "done" ? null : why;
  close(store, row, { ...said, winner: said.winner === null ? null : variantName(said.winner), applied, stopped, reads: stopped ? STOPPED[stopped] : whole ? verdictInWords(said, counts, after) : "Too early to say.", variants: whole ? withValues(a ?? usual(all, test), test, counts) : [] }, now);
  store.all("DELETE FROM extra WHERE kind = 'experiment' AND key = ?", row.key);
  dropTimer(store, "experiment", String(id));
  store.rules = undefined;
}

/** Writes the result down, and tells the developer's server. Which player had which variant is not in it. */
function close(store: Store, { id, key, title }: Pick<Row, "id" | "key" | "title">, { verdict, winner, applied, stopped, reads, variants }: Result, now: number) {
  store.all("UPDATE experiment SET ended = ?, result_json = ? WHERE id = ?", now, JSON.stringify({ verdict, winner, applied, stopped, reads, variants } satisfies Result), id);
  queue(store, "experiment.ended", { experiment: key, title, verdict, winner, applied, stopped, variants: variants.map(({ values: _, ...one }) => one) }, now);
  // The oldest ones make room.
  for (const { id } of store.all<{ id: number }>("SELECT id FROM experiment WHERE ended IS NOT NULL ORDER BY ended DESC, id DESC LIMIT -1 OFFSET ?", EXPERIMENTS.ended)) forget(store, id);
}
function forget(store: Store, id: number) {
  store.all("DELETE FROM experiment_day WHERE experiment = ?", id);
  store.all("DELETE FROM experiment_done WHERE experiment = ?", id);
  store.all("DELETE FROM experiment WHERE id = ?", id);
}

/* ---- A save ---- */

const settingsOf = ({ variants, goal, share }: Settings): Settings => ({ variants: variants.map((one) => Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))), goal, share });
const goalInWords = (goal: Goal) => ("action" in goal ? `do \`${goal.action}\`` : "goal" in goal ? `reach \`${goal.goal}\`` : `come back on day ${goal.back} after their first day`);
function testInWords(test: Test) {
  const { starts, until, share, variants, goal } = test;
  const others = variants.map((values, at) => `Variant ${variantName(at + 1).toUpperCase()} gets ${listed(Object.entries(values).map(([key, value]) => `\`${key}\` ${short(value)}`))}.`);
  return `From ${dayInWords(starts)} until ${dayInWords(until)}, ${share === 100 ? "all players are" : `${share}% of the players are`} split into ${variants.length + 1} equal parts. Variant A keeps the values of now. ${others.join(" ")} It counts how many ${"back" in goal ? "new players" : "players"} ${goalInWords(goal)}. Players can say no.`;
}

/** Why a new or changed test cannot work, against the setup as it will be. */
function wrong(test: Test, others: Test[], after: Whole, config: { key: string; value: Json; for: For }[], today: string): Partial<Refused> | null {
  const why = (why: ExperimentWhy, more: object = {}) => ({ why, ...more });
  if (test.starts <= today) return why("starts_too_early");
  for (const values of test.variants)
    for (const [key, value] of Object.entries(values)) {
      const now = config.find((one) => one.key === key);
      if (!now) return why("unknown_value", { value: key });
      if (now.for) return why("value_for_segments", { value: key });
      if (kindOf(now.value) !== kindOf(value)) return why("other_kind", { value: key });
      if (others.some((one) => one.variants?.some((values) => Object.hasOwn(values, key)))) return why("value_taken", { value: key });
    }
  const a = usual(config, test);
  const each = [a, ...test.variants].map((values) => JSON.stringify(Object.keys(a).map((key) => (Object.hasOwn(values, key) ? values[key] : a[key]))));
  if (new Set(each).size < each.length) return why("same_value");
  return canCount(test, after) ? null : why("unknown_goal", { goal: (test.goal as { goal: string }).goal });
}
/** An action can have any name. An achievement or a quest has to be there, be on, and be of each player. */
const canCount = ({ goal }: Test, after: Whole) => !goal || !("goal" in goal) || after.goals.some((one) => one.key === goal.goal && one.for === "player" && !one.off);

function check(store: Store, sent: Parameters<NonNullable<PartLife["check"]>>[1], after: Whole, now: number): Refused | Checked | null {
  const old = after.experiments;
  if (!sent.experiments && !old.length) return null;
  const today = dateOf(now);
  const asked = sent.experiments ?? [];
  const writes: (() => void)[] = [];
  const experiments: Saved[] = [];
  const turned_off: TurnedOff[] = [];
  const live = configOf(store);
  const stop = (test: Test) => writes.push(() => (test.starts > today ? remove(store, test) : endExperiment(store, test.id, "person", now, isWhole(test) ? usual(live, test) : undefined)));

  const left = sent.complete && sent.experiments ? old.filter(({ key }) => !asked.some((one) => one.key === key)) : [];
  for (const test of left) {
    stop(test);
    turned_off.push(turnedOff("experiment", test.key));
  }
  // What stands after the save. Those that stop make room for the new ones, and let go of their values.
  const stays = old.filter((test) => !left.includes(test) && !asked.some(({ key, off }) => off && key === test.key));
  const fresh = new Set<string>();
  for (const { key, title, starts, days, off, ...rest } of asked) {
    const at = stays.findIndex((one) => one.key === key);
    const before = old.find((one) => one.key === key);
    const settings = settingsOf(rest);
    if (before && off) {
      stop(before);
      experiments.push({ key, result: "changed", reads: before.starts > today ? "It had not started, and is removed." : "It stops now, without a result. Every player gets the usual value again. What it counted stays." });
      continue;
    }
    if (!before) {
      const [ended] = store.all<Row>(`SELECT ${COLUMNS} FROM experiment WHERE key = ?`, key);
      // The file of a repo can still have one that is over.
      const same = ended && title === ended.title && (starts ?? ended.starts) === ended.starts && plus(ended.starts, days) === ended.until && JSON.stringify(settings) === JSON.stringify(settingsOf({ ...testOf(ended), variants: testOf(ended).variants ?? [] }));
      if (off || same) {
        experiments.push({ key, result: "same", reads: ended ? "It has ended. What it counted stays for a year." : `There is no A/B test \`${key}\`, so nothing changes.` });
        continue;
      }
      if (ended) return { refused: "experiment_ended", experiment: key };
    }
    const first = starts ?? before?.starts ?? plus(today, 1);
    const test: Test = { id: before?.id ?? 0, key, title, ...settings, starts: first, until: plus(first, days) };
    const changed = !before || test.starts !== before.starts || test.until !== before.until || !isWhole(before) || JSON.stringify(settings) !== JSON.stringify(settingsOf(before));
    if (before && changed && before.starts <= today) return { refused: "experiment_running", experiment: key };
    if (changed) fresh.add(key);
    if (at < 0) stays.push(test);
    else stays[at] = test;
    if (changed || title !== before.title) writes.push(() => save(store, test));
    experiments.push({ key, result: !before ? "created" : changed || title !== before.title ? "changed" : "same", reads: testInWords(test) });
  }
  if (stays.length > EXPERIMENTS.open) return { refused: "too_many_experiments" };

  const config = planConfig(store, sent.config ?? [], !!sent.config && !!sent.complete);
  if ("refused" in config) return config;
  const values = new Map(live.map((one) => [one.key, one]));
  for (const test of stays) {
    const { key } = test;
    if (fresh.has(key)) {
      const no = wrong(test, stays.filter((one) => one !== test), after, config.after, today);
      if (no) return { refused: "bad_experiment", experiment: key, ...no };
      continue;
    }
    // One that stands goes by what was there when it was saved.
    for (const name of new Set(test.variants?.flatMap((one) => Object.keys(one)))) {
      const [was, is] = [values.get(name), config.after.find((one) => one.key === name)];
      if (was && (!is || is.for || JSON.stringify(is.value) !== JSON.stringify(was.value))) return { refused: "value_in_experiment", experiment: key, value: name };
    }
    if (!canCount(test, after)) return { refused: "value_in_experiment", experiment: key, goal: (test.goal as { goal: string }).goal };
  }
  const bytes = configBytes([...config.after, ...stays.flatMap(({ variants }) => (variants ?? []).flatMap((one) => Object.values(one).map((value) => ({ value, for: null }))))]);
  if (bytes > CONFIG_LIMITS.together) return { refused: "config_too_large" };
  return { writes, ...(sent.experiments && { experiments }), turned_off };
}

/** Makes one, or changes one. The row in `extra` only says that it is planned or runs: `readRules` in setup.ts. */
function save(store: Store, { id, key, title, starts, until, variants, goal, share }: Test) {
  const json = JSON.stringify({ variants, goal, share } satisfies Settings);
  let number = id;
  if (id) store.all("UPDATE experiment SET title = ?, settings_json = ?, starts = ?, until = ? WHERE id = ?", title, json, starts, until, id);
  else {
    number = store.all<{ id: number }>("INSERT INTO experiment (key, title, settings_json, starts, until) VALUES (?, ?, ?, ?, ?) RETURNING id", key, title, json, starts, until)[0]!.id;
    store.all("DELETE FROM experiment_day WHERE experiment = ?", number); // The number can be that of a test whose counts have a later end than it had.
    store.all("INSERT INTO extra (kind, key, title, settings_json) VALUES ('experiment', ?, ?, '{}')", key, title);
  }
  setTimer(store, "experiment", String(number), Date.parse(until));
  store.extras = true;
  store.rules = undefined;
}
/** One that did not start has counted nothing. */
function remove(store: Store, { id, key }: Test) {
  store.all("DELETE FROM experiment WHERE id = ?", id);
  store.all("DELETE FROM extra WHERE kind = 'experiment' AND key = ?", key);
  dropTimer(store, "experiment", String(id));
  store.rules = undefined;
}

/* ---- Reading ---- */

export type ExperimentLine = {
  experiment: string; title: string; state: "planned" | "running" | "ended"; starts: string; until: string; ended_at: string | null; share: number; goal: Goal;
  variants: { variant: string; values: Values; seen: number; did: number }[];
  waiting?: number; // For `back`: new players whose day has not come.
  verdict: Verdict; winner: string | null; applied: boolean; stopped: Stopped;
  by_game: boolean; // A game sent some of what was counted, or could have, so a stranger can bend the numbers.
  reads: string;
};
/** All of them: those that run, those that are planned, and the ended ones with the newest first. */
export function listExperiments(store: Store, now: number): { experiments: ExperimentLine[] } {
  const today = dateOf(now);
  const rows = store.all<Row>(`SELECT ${COLUMNS} FROM experiment ORDER BY ended IS NOT NULL, starts > ?, ifnull(-ended, starts), id`, today);
  const config = rows.some(({ ended }) => ended === null) ? configOf(store) : [];
  return {
    experiments: rows.map((row) => {
      const test = testOf(row);
      const about = { experiment: row.key, title: row.title, starts: row.starts, until: row.until, ended_at: iso(row.ended), share: test.share, goal: test.goal, by_game: row.by_game === 1 };
      if (row.ended !== null) return { ...about, state: "ended", ...(parsed(row.result_json) as Result) };
      const { counts, waiting } = isWhole(test) ? countsOf(store, test, today) : { counts: [] };
      const planned = test.starts > today;
      return {
        ...about,
        state: planned ? "planned" : "running",
        variants: isWhole(test) ? withValues(usual(config, test), test, counts) : [],
        ...(waiting !== undefined && { waiting }),
        // Never sooner: whoever looks each day and stops at a good moment finds differences that are not there.
        verdict: "too_early",
        winner: null,
        applied: false,
        stopped: null,
        reads: planned ? `This test starts on ${dayInWords(test.starts)} and runs until ${dayInWords(test.until)}.` : `Too early to say. This test runs until ${dayInWords(test.until)}.`,
      };
    }),
  };
}

/** Those that came to their planned end in the last 7 days, for the first page of the app: a result can wait for a person. */
export const endedTests = (store: Store, now: number) =>
  store.all<{ experiment: string; title: string }>("SELECT key AS experiment, title FROM experiment WHERE ended > ? AND json_extract(result_json, '$.stopped') IS NULL ORDER BY ended DESC, id DESC", now - 7 * DAY);

/** The tests that a player is in now, worked out at this moment. `did` is null where nothing of the kind is stored. One that was stopped early is here for as long as its mark. */
export function testsOfPlayer(store: Store, number: number, now: number): { experiment: string; title: string; variant: string; did: boolean | null }[] {
  if (!store.extras) return [];
  const [player] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ? AND no_segments = 0 AND restricted IS NULL", number);
  const today = dateOf(now);
  return store
    .all<Row & { did: number }>(`SELECT ${COLUMNS}, EXISTS (SELECT 1 FROM experiment_done WHERE player = ?1 AND experiment = experiment.id) AS did FROM experiment WHERE did OR (ended IS NULL AND starts <= ?2 AND until > ?2) ORDER BY id`, number, today)
    .flatMap(({ did, ...row }) => {
      const test = testOf(row);
      const variant = isWhole(test) && player ? variantOf(store, test, player.id) : null;
      if (variant === null && !did) return [];
      return [{ experiment: row.key, title: row.title, variant: variantName(variant ?? 0), did: test.goal && "back" in test.goal ? null : did === 1 }];
    });
}

/* ---- Its place in the life of the app ---- */

const day = z.iso.date();
const { off: _off, ...sentShape } = sentTest.shape;
/** One test in an export. `days` has counts only, and no line says who was in which variant. */
const line = z.strictObject({
  experiment: z.strictObject({
    ...sentShape,
    days: z.array(z.strictObject({ day, variant: z.int().min(0).max(EXPERIMENTS.variants), seen: z.int().min(0), did: z.int().min(0) })),
    starts: day,
    until: day,
    ended: z.iso.datetime().nullable(),
    by_game: z.boolean(),
    result: result.nullable(),
  }),
});

// In a merge the marks of the guest go with the guest: the account is in a variant of its own.
export const experimentLife: PartLife = {
  check,
  remove(store, player) {
    store.all("DELETE FROM experiment_done WHERE player = ?", player);
  },
  // `last_day` moves after this, and the account could then reach a goal without ever being seen.
  merge(store, guest, stays, now) {
    if (!running(store, now).length) return;
    const dayOf = (number: number) => store.all<{ id: string; last_day: string | null; device: number }>("SELECT external_id AS id, last_day, device FROM player WHERE number = ?", number)[0]!;
    const [from, own] = [dayOf(guest), dayOf(stays)];
    if ((from.last_day ?? "") > (own.last_day ?? "")) countSeen(store, { number: stays, id: own.id }, own.last_day, now, from.last_day!, from.device);
  },
  copy(store, player) {
    const tests = testsOfPlayer(store, player, store.now()).map(({ experiment: _, ...one }) => one);
    return tests.length ? { experiments: tests } : {};
  },
  appLines(store, after) {
    const [row] = store.all<Row>(`SELECT ${COLUMNS} FROM experiment WHERE id > ? ORDER BY id LIMIT 1`, Number(after ?? 0));
    if (!row) return { lines: [], next: null };
    const { id, key, title, starts, until, ...settings } = testOf(row);
    if (!isWhole(settings)) return { lines: [], next: String(id) };
    const days = store.all("SELECT day, variant, seen, did FROM experiment_day WHERE experiment = ? AND day >= ? ORDER BY day, variant", id, starts);
    return { lines: [{ experiment: { key, title, ...settings, starts, until, ended: iso(row.ended), by_game: row.by_game === 1, result: result.safeParse(parsed(row.result_json)).data ?? null, days } }], next: String(id) };
  },
  shapes: [line],
  // One that was planned or ran when the copy was made is over: nobody can say which events would count twice, or whether players still get its values.
  restore(store, sent, now) {
    const read = line.safeParse(sent);
    if (!read.success) return false;
    const { key, title, variants, goal, share, starts, until, ended, by_game, result, days } = read.data.experiment;
    const settings = settingsOf({ variants, goal, share });
    const [made] = store.all<{ id: number }>(
      "INSERT INTO experiment (key, title, settings_json, starts, until, ended, by_game, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
      key, title, JSON.stringify(settings), starts, until, ended === null ? now : Date.parse(ended), Number(by_game), result && JSON.stringify(result),
    );
    if (!made) return true;
    for (const { day, variant, seen, did } of days) add(store, made.id, day, variant, seen, did);
    if (ended !== null) return true;
    const test: Test = { id: made.id, key, title, ...settings, starts, until };
    const { counts } = countsOf(store, test, dateOf(now));
    close(store, test, { verdict: "too_early", winner: null, applied: false, stopped: "restore", reads: STOPPED.restore, variants: withValues(usual(configOf(store), test), test, counts) }, now);
    return true;
  },
};
