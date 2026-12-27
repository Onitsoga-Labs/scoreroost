import type { Opens, Stats } from "../contract";
import { APP_TABLES } from "../end-dates";
import { mondayOf, openBy } from "./day";
import { DAY, type Did, type Store, dateOf } from "./store";
import type { Room } from "../guard";

/** The numbers of an app for its developer. Counts only. Every day is by our clock, as the usage counts are. */

const OPENS_SHARE = 5; // In percent of the rows that strangers may write on a day: score.ts. An open writes one row, and a first visit one more.
const LEAST = 5; // A country with fewer opens in the span has no line of its own.

/** Whether this app counts unique visitors: worker/consent.ts says what that needs. */
export const countsVisitors = (store: Store) => !!store.all<{ on: number }>("SELECT unique_visitors AS \"on\" FROM meta")[0]!.on;

/** `first`: a web game says, after a yes, that this browser was not here before on this day, or in this month, which is also a first day. */
type Open = { platform: string; country: string; first?: "day" | "month" };
/**
 * One more open. Nobody hears whether it was counted, and nothing about who opened is here to be kept.
 * One statement and no `change`: that would write the line of the day too. The table counts these rows itself, so they are not counted in memory as well.
 * They are rows of the app as all others: `today` in store.ts and usage.ts add them.
 */
export function countOpen(store: Store, { platform, country, first }: Open, budget: Room, now: number) {
  const ours = now - store.offset;
  const day = dateOf(ours);
  const rows = budget.strangers;
  if (store.opens(now) >= openBy((rows * OPENS_SHARE) / 100, ours) || store.today(now).rows_written >= rows) return;
  store.all("INSERT INTO open_day (day, country, platform, count) VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET count = count + 1", day, country, platform);
  const visitor = first !== undefined && countsVisitors(store);
  if (visitor) store.all("INSERT INTO visitor_day (day, visitors, month_visitors) VALUES (?1, 1, ?2) ON CONFLICT DO UPDATE SET visitors = visitors + 1, month_visitors = month_visitors + ?2", day, Number(first === "month"));
  const rows_written = visitor ? 2 : 1;
  store.bill(-rows_written);
  store.opens(now, rows_written);
}

/**
 * The countries with a line of their own, and how many opens the rest has together. When only one country is too small, the next one goes with it:
 * the total less the others would tell its number.
 */
export function fold(all: Opens<"country">[]) {
  const countries = all.filter(({ opens }) => opens >= LEAST).sort((a, b) => b.opens - a.opens);
  if (all.length - countries.length === 1) countries.pop();
  const sum = (list: { opens: number }[]) => list.reduce((n, { opens }) => n + opens, 0);
  return { countries, other_countries: sum(all) - sum(countries) };
}

const ACTIONS = 30; // With a line of their own in an answer. The rest is one number.

/** The list of each day from `days` ago to today, oldest first, as JSON: the caller reads it, so that this object is free again. A day that was not counted is left out. */
export const actionDays = (store: Store, now: number, days: number) =>
  store.all<{ day: string; did: string }>("SELECT day, actions_json AS did FROM usage_day WHERE day > ? AND actions_json IS NOT NULL ORDER BY day", dateOf(now - store.offset - days * DAY));

/** What players did in the days from `start` to today, the most frequent first. Null is a day on which nobody counted it. */
function actionsOf(store: Store, days: string[]): Pick<Stats, "actions" | "other_actions" | "actions_from"> {
  const rows = store.all<{ day: string; did: string | null }>("SELECT day, ifnull(actions_json, iif(events, NULL, '[]')) AS did FROM usage_day WHERE day >= ? ORDER BY day", days[0]!);
  const gap = rows.findLast(({ did }) => did === null)?.day;
  const blank = days.map((day) => (rows.some((row) => row.day === day && row.did === null) ? null : 0));
  const all = new Map<string, Stats["actions"][number]>();
  for (const { day, did } of rows) {
    const at = days.indexOf(day);
    if (at < 0) continue;
    for (const [action, times, amount] of JSON.parse(did ?? "[]") as Did[]) {
      const line = all.get(action) ?? { action, times: 0, amount: 0, by_day: [...blank] };
      line.times += times;
      line.amount += amount;
      line.by_day[at] = times;
      all.set(action, line);
    }
  }
  const { times: over = 0 } = all.get("") ?? {};
  all.delete("");
  const lines = [...all.values()].sort((a, b) => b.times - a.times || (a.action < b.action ? -1 : 1));
  return {
    actions: lines.slice(0, ACTIONS),
    other_actions: lines.slice(ACTIONS).reduce((n, { times }) => n + times, over),
    actions_from: gap === undefined ? null : dateOf(Date.parse(gap) + DAY),
  };
}

/** A day, with null for a number that we do not know: usage_day in schema.ts. */
type Line = { day: string; active: number; new: number | null; week: number | null; month: number };

export function stats(store: Store, now: number, days: number): Omit<Stats, "weeks" | "goals"> {
  const today = Math.floor((now - store.offset) / DAY);
  const ago = (n: number) => dateOf((today - n) * DAY);
  const [last, start, end, before] = [ago(0), ago(days - 1), ago(days), ago(2 * days - 1)];
  const from = ago(Math.max(2 * days, 62)); // The month before this one is in it.
  const lines = store.all<Line>(
    // Nobody played on a day without players, so nobody was new either, whether we counted that or not.
    `SELECT day, players AS active, ifnull(new_players, iif(players, NULL, 0)) AS new, ifnull(week_players, iif(players, NULL, 0)) AS week, month_players AS month
     FROM usage_day WHERE day >= ? ORDER BY day`,
    from,
  );
  const opened = store.all<{ day: string; opens: number }>("SELECT day, sum(count) AS opens FROM open_day WHERE day >= ? GROUP BY day", from);
  const [{ opens_from }] = store.all<{ opens_from: string | null }>("SELECT min(day) AS opens_from FROM open_day") as [{ opens_from: string | null }];
  const [{ visitors_from }] = store.all<{ visitors_from: string | null }>("SELECT min(day) AS visitors_from FROM visitor_day") as [{ visitors_from: string | null }];
  const visits = visitors_from === null ? [] : store.all<{ day: string; visitors: number; month_visitors: number }>("SELECT day, visitors, month_visitors FROM visitor_day WHERE day >= ?", from);

  /** The sum of the days from `first` to `end`. Null when one of them was not counted. */
  const sum = <Key extends string>(list: ({ day: string } & Record<Key, number | null>)[], what: Key, first: string, end: string) =>
    list.filter(({ day }) => day >= first && day <= end).reduce<number | null>((all, line) => (all === null || line[what] === null ? null : all + line[what]), 0);
  const totals = (first: string, end: string) => {
    const [active, fresh] = [sum(lines, "active", first, end), sum(lines, "new", first, end)];
    return { new: fresh, returning: fresh === null ? null : active! - fresh };
  };

  const gap = lines.findLast((line) => line.new === null)?.day;
  const new_from = gap === undefined ? null : dateOf(Date.parse(gap) + DAY);
  const kept = 2 * days <= (APP_TABLES.usage_day as { days: number }).days;
  const none = { new: null, returning: null };
  const monday = mondayOf(today * DAY);
  const month = last.slice(0, 7);
  const monthBefore = dateOf(Date.parse(`${month}-01`) - DAY).slice(0, 7);
  const [byDay, opensOf] = [new Map(lines.map((line) => [line.day, line])), new Map(opened.map(({ day, opens }) => [day, opens]))];
  return {
    days: Array.from({ length: days }, (_, i) => {
      const day = ago(days - 1 - i);
      const { active, new: fresh } = byDay.get(day) ?? { active: 0, new: 0 };
      return { day, active, new: fresh, returning: fresh === null ? null : active - fresh, opens: opens_from !== null && day >= opens_from ? (opensOf.get(day) ?? 0) : null, visitors: visitors_from !== null && day >= visitors_from ? (visits.find((line) => line.day === day)?.visitors ?? 0) : null };
    }),
// The visitors of several days cannot be added up: one browser is new on each of them.
    visitors_month: visitors_from === null ? null : visits.reduce((n, line) => (line.day.startsWith(month) ? n + line.month_visitors : n), 0),
    active: {
      today: byDay.get(last)?.active ?? 0,
      yesterday: byDay.get(ago(1))?.active ?? 0,
      week: sum(lines, "week", dateOf(monday), last),
      // Up to the same day of the week and of the month, so that a week that has begun is not held against a whole one.
      week_before: sum(lines, "week", dateOf(monday - 7 * DAY), ago(7)),
      month: sum(lines, "month", `${month}-01`, last)!,
      month_before: sum(lines, "month", `${monthBefore}-01`, `${monthBefore}-${last.slice(8)}`)!,
    },
    span: {
      ...(gap === last ? none : totals(new_from !== null && new_from > start ? new_from : start, last)),
      opens: opens_from === null ? null : sum(opened, "opens", start, last),
    },
    before: { ...(kept ? totals(before, end) : none), opens: kept && opens_from !== null && opens_from <= before ? sum(opened, "opens", before, end) : null },
    new_from,
    opens_from,
    ...fold(store.all<Opens<"country">>("SELECT country, sum(count) AS opens FROM open_day WHERE day >= ? GROUP BY country ORDER BY country", start)),
    platforms: store.all<Opens<"platform">>("SELECT platform, sum(count) AS opens FROM open_day WHERE day >= ? GROUP BY platform ORDER BY opens DESC, platform", start),
    ...actionsOf(store, Array.from({ length: days }, (_, i) => ago(days - 1 - i))),
  };
}
