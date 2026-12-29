import { MOST as FAR } from "../worker/app-object/day";
import { listed } from "../worker/app-object/format";
import type { Played, PlayerProgress, Rewards } from "../worker/contract";
import { type Looks, type Thing, looksOf } from "../worker/looks";
import { ITEMS } from "../worker/numbers";
import type { Condition, Effect, Side } from "../worker/schemas";
import type { Template } from "../worker/templates";
import { windowWords } from "./player-place";

/*
 * What the forms of the setup hold, and what a save sends. No screen here, so a test reads it too.
 * Only types come from worker/schemas.ts: its values would bring Zod into the page.
 */

export const OPS = { "=": "is", "!=": "is not", "<": "less than", "<=": "at most", ">": "more than", ">=": "at least" } as const;
/** The same as signs, so that a comparison fits on one line. */
export const SIGNS: Record<Op, string> = { "=": "=", "!=": "≠", "<": "<", "<=": "≤", ">": ">", ">=": "≥" };
export type Op = keyof typeof OPS;
export type Compare = { left: string; op: Op; right: string };
export type Group = { any: boolean; rows: Compare[] };
export type Row = Compare | Group;
export type When = { any: boolean; rows: Row[] };
export const isGroup = (row: Row): row is Group => "rows" in row;

const WHOLE = /^-?\d+$/;
export const isWhole = (text: string, least = -FAR, most = FAR) => WHOLE.test(text.trim()) && Number(text) >= least && Number(text) <= most;

const compareOf = ([left, op, right]: [Side, Op, Side]): Compare => ({ left: String(left), op, right: String(right) });

/** What the form can show of a condition: comparisons, and one level of groups inside "all of" or "any of". Null: deeper, or with `not`. */
export function fromCondition(when: Condition | null): When | null {
  if (!when) return { any: false, rows: [] };
  if (Array.isArray(when)) return { any: false, rows: [compareOf(when)] };
  if ("not" in when) return null;
  const rows = ("all" in when ? when.all : when.any).map((one): Row | null => {
    if (Array.isArray(one)) return compareOf(one);
    if ("not" in one) return null;
    const inner = "all" in one ? one.all : one.any;
    return inner.every((node) => Array.isArray(node)) ? { any: "any" in one, rows: inner.map((node) => compareOf(node as [Side, Op, Side])) } : null;
  });
  return rows.every((row) => row !== null) ? { any: "any" in when, rows } : null;
}

const sideOf = (text: string): Side => (WHOLE.test(text.trim()) ? Number(text) : text.trim());
const joined = (any: boolean, all: Condition[]): Condition => (any ? { any: all } : { all });
const nodeOf = (row: Row): Condition => (isGroup(row) ? joined(row.any, row.rows.map(nodeOf)) : [sideOf(row.left), row.op, sideOf(row.right)]);
/** One comparison goes alone, without "all of" around it. */
export const toCondition = ({ any, rows }: When): Condition | null => (!rows.length ? null : rows.length === 1 && !isGroup(rows[0]!) ? nodeOf(rows[0]!) : joined(any, rows.map(nodeOf)));

/** Every name that a condition of this app can use. */
export function namesIn({ counters, currencies, streaks, goals, leagues, segments, ladders = [] }: Rewards) {
  return [
    { value: "amount", about: "the amount of the action" },
    ...keyed("counter", "counter", counters),
    ...keyed("balance", "balance of", currencies),
    ...keyed("level", "level in", currencies.filter(({ levels }) => levels)),
    ...keyed("streak", "run of", streaks),
    ...keyed("goal", "level of", goals),
    ...keyed("tier", "tier in", leagues),
    ...keyed("rating", "rating on", ladders),
    ...keyed("segment", "1 for a player in", segments),
  ];
}
const keyed = (kind: string, what: string, list: { key: string; title: string }[]) => list.map(({ key, title }) => ({ value: `${kind}.${key}`, about: `${what} ${title}` }));

/** The same for a player segment: only what is about one player. `notOfPlayer` in worker/app-object/setup.ts refuses the rest. */
export const namesOfPlayer = (data: Rewards) => [
  { value: "player.days_away", about: "days since the last event" },
  { value: "player.days_known", about: "days since the first event" },
  { value: "player.guest", about: "1 for a guest, else 0" },
  ...namesIn({ ...data, segments: [], counters: data.counters.filter((one) => one.for === "player"), goals: data.goals.filter((one) => one.for === "player") }).filter(({ value }) => value !== "amount"),
];

/** The same for who may enter a tournament: a sign-up has no amount. */
export const namesToEnter = (data: Rewards) => namesIn(data).filter(({ value }) => value !== "amount");
/** The numbers of one player that can put a bracket in order. */
export const namesToSeed = (data: Rewards) => namesOfPlayer(data).filter(({ value }) => !/^(player|segment)\./.test(value));

/** What is wrong with a side of a comparison, or nothing. An empty one is not wrong yet. */
export function wrongSide(text: string, names: { value: string }[]) {
  const side = text.trim();
  if (!side || isWhole(side) || names.some(({ value }) => value === side)) return undefined;
  if (!names.some(({ value }) => value === "amount") && !names.some(({ value }) => value.startsWith("player."))) return /^([a-z]+\.|amount$)/.test(side) ? `You can't use ${side} here.` : "Write a whole number, or a name such as level.xp.";
  if (!names.some(({ value }) => value === "amount")) return /^([a-z]+\.|amount$)/.test(side) ? `A segment cannot use ${side} here.` : "Write a whole number, or a name such as player.days_away.";
  return /^[a-z]+\./.test(side) ? `This app has no ${side}.` : "Write a whole number, amount, or a name such as counter.energy.";
}

export type Then = { kind: "add" | "set" | "act" | "tell" | "points" | "item" | "message"; counter: string; by: string; action: string; tell: string; app?: string; currency?: string; item?: string; message?: string };
export const fromEffect = ({ add, set, to, act, tell, points, item, amount, app, message }: Effect): Then => ({
  kind: add !== undefined ? "add" : set !== undefined ? "set" : act !== undefined ? "act" : points !== undefined ? "points" : item !== undefined ? "item" : message !== undefined ? "message" : "tell",
  ...(message !== undefined && { message }),
  ...(points !== undefined && { currency: points }),
  ...(item !== undefined && { item }),
  counter: add ?? set ?? "",
  by: String(amount ?? to ?? ""),
  action: act ?? "",
  tell: tell ?? "",
  ...(app !== undefined && { app }), // The form has no field for it, and keeps it.
});

const amountOf = (text: string) => (text.trim() === "amount" ? ("amount" as const) : Number(text));
export const toEffect = ({ kind, counter, by, action, tell, app, currency, item, message }: Then): Effect =>
  kind === "add" ? { add: counter, amount: amountOf(by) } : kind === "set" ? { set: counter, to: Number(by) } : kind === "act" ? { act: action, amount: amountOf(by), ...(app !== undefined && { app }) } : kind === "points" ? { points: currency!, amount: Number(by) } : kind === "item" ? { item: item!, amount: Number(by) } : kind === "message" ? { message: message! } : { tell };

export const NAME = /^[A-Za-z0-9_-]{1,32}$/;
export function fitsThen({ kind, counter, by, action, tell, currency, item, message }: Then, counters: { key: string }[]) {
  const named = counters.some(({ key }) => key === counter);
  if (kind === "tell") return NAME.test(tell);
  if (kind === "message") return NAME.test(message ?? "");
  if (kind === "act") return NAME.test(action) && (by.trim() === "amount" || isWhole(by, 1, 1e9));
  if (kind === "points") return NAME.test(currency ?? "") && isWhole(by, -1e6, 1e6) && Number(by) !== 0;
  if (kind === "item") return NAME.test(item ?? "") && isWhole(by, 1, ITEMS.a_rule);
  return named && (kind === "add" ? by.trim() === "amount" || isWhole(by) : isWhole(by));
}

/* ---- A value of live config ---- */

export type ValueKind = "flag" | "number" | "text" | "json";
export const kindOfValue = (value: unknown): ValueKind => (typeof value === "boolean" ? "flag" : typeof value === "number" ? "number" : typeof value === "string" ? "text" : "json");
/** As a person changes it. */
export const writtenValue = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));
/** What was typed as a value, or what is wrong with it. An empty field is not wrong yet. An empty text is a value. Its size and what it must not hold are the server's to check. */
export function readValue(kind: Exclude<ValueKind, "flag">, text: string): { value: string | number | boolean | object } | { wrong?: string } {
  if (kind === "text") return { value: text };
  const typed = text.trim();
  if (!typed) return {};
  if (kind === "number") {
    if (!/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(typed)) return { wrong: "Write a number, with a point before the decimals." };
    const value = Number(typed);
    if (!Number.isFinite(value) || (/^-?\d+$/.test(typed) && BigInt(typed) !== BigInt(value))) return { wrong: "This number is too large to stay exact. Save it as text." };
    return { value };
  }
  try {
    const value = JSON.parse(typed);
    return value === null ? { wrong: "A value cannot be null. To remove it, use the list." } : { value };
  } catch {
    return { wrong: "This is not JSON. Keys and texts need double quotes, and there is no comma after the last item." };
  }
}

/** A value of the form: each type keeps its own text, so that a look at another type loses nothing. */
export type Draft = { on: boolean } & Record<Exclude<ValueKind, "flag">, string>;
export const draftOf = (value?: unknown, kind = kindOfValue(value)): Draft => ({
  on: value === true,
  number: "",
  text: "",
  json: "",
  ...(value !== undefined && kind !== "flag" && { [kind]: kind === "json" ? JSON.stringify(value, null, 2) : writtenValue(value) }),
});
export const readDraft = (kind: ValueKind, draft: Draft): ReturnType<typeof readValue> => (kind === "flag" ? { value: draft.on } : readValue(kind, draft[kind]));

/** Every action that something in the setup listens to, or that a rule counts. Those that are off do not count. */
export function actionsOf({ streaks, currencies, goals, rules, leagues }: Rewards) {
  const on = <Item extends { off?: boolean }>(list: Item[]) => list.filter(({ off }) => !off);
  return [
    ...new Set([
      ...on(streaks).map((one) => one.on),
      ...on(currencies).flatMap((one) => (one.earn ?? []).map((earn) => earn.on)),
      ...on(goals).flatMap((one) => one.steps.map((step) => step.on)),
      ...on(leagues).map((one) => one.on),
      ...on(rules).flatMap((one) => [one.on, ...one.do.flatMap(({ act, app }) => (act && !app ? [act] : []))]),
    ]),
  ];
}

/* ---- What players can fake ---- */

/** The parts of a form where a refusal of `unchecked_pays` can stand, by their headings. */
export const FAKED = { sends: "Who sends the action", gives: "What it gives", freeze: "A freeze for a streak", after: "Only after these achievements" };
export type Faked = { at: keyof typeof FAKED; text: string };

/** Which part of the form of `own` the server refused because players can fake something, and why. One that players have something from shows only the first part. */
export function fakedAt({ code, goal, rule, segment, name }: Record<string, unknown>, own: { list: "streaks" | "goals"; key: string; held?: boolean }, data: Rewards): Faked | undefined {
  if (code !== "unchecked_pays") return undefined;
  const title = (list: "streaks" | "goals" | "rules" | "segments", key: unknown) => `“${data[list].find((one) => one.key === key)?.title ?? key}”`;
  const [kind, key] = String(name).split(".") as [string, string];
  if (own.list === "goals" && goal === own.key) {
    const at = own.held ? "sends" : ["balance", "item"].includes(kind) ? "gives" : kind === "streak" ? "freeze" : "after";
    if (["balance", "item"].includes(kind)) return { at, text: "Players can fake this, so it can't give points or items." };
    if (kind === "streak") return { at, text: `Players can fake this, so it can't give a freeze for ${title("streaks", key)}, which only your server counts.` };
    return { at, text: `Players can fake ${title("goals", key)}, so this can't wait for it.` };
  }
  if (goal !== undefined) return { at: "sends", text: kind === "streak" ? `Players can fake ${title("goals", goal)}, and it gives a freeze for this streak. Change that one first.` : `${title("goals", goal)} waits for this one, and only your server counts that. Change that one first.` };
  return { at: "sends", text: `${rule !== undefined ? `The rule ${title("rules", rule)}` : `The player segment ${title("segments", segment)}`} uses this, and it can't use what players can fake. Change it first.` };
}

/* ---- Another app, by its name ---- */

/** The server's words name another app by its id. A person reads its name. `nameOf` gives none for an app that is not in the workspace any more. */
export const named = (reads: string, ids: string[], nameOf: (id: string) => string | undefined) =>
  ids.reduce((text, id) => {
    const name = nameOf(id);
    return text.replaceAll(`the app \`${id}\``, name === undefined ? "an app that is gone" : `the app \`${name.replaceAll("`", "'")}\``);
  }, reads);

/* ---- A template, saved into an app that may have some of its keys ---- */

export const LISTS = { boards: "board", streaks: "streak", currencies: "currency", goals: "achievement", counters: "counter", rules: "rule", leagues: "league" } as const;
export type List = keyof typeof LISTS;
type Keyed = Partial<Record<List, { key: string }[]>>;
export type Clash = { list: List; key: string };

/** The keys of a template that the app has already. A save would change what has that key, and a template never does. */
export const clashesOf = (setup: Keyed, has: Keyed): Clash[] =>
  (Object.keys(LISTS) as List[]).flatMap((list) => (setup[list] ?? []).filter(({ key }) => has[list]?.some((one) => one.key === key)).map(({ key }) => ({ list, key })));

/**
 * The setup with other keys, and with every place that names one following. `to` holds the new key under "list key".
 * A currency in `use` is left out: the app has one with that key, and the template pays into it.
 */
export function withKeys<Sent extends Template["setup"]>(setup: Sent, to: Record<string, string>, use: string[] = []): Sent {
  const of = (list: List, key: string) => (list === "currencies" && use.includes(key) ? key : (to[`${list} ${key}`] ?? key));
  const rekey = <Item extends { key: string }>(list: List, items: Item[] | undefined) => items?.map((item) => ({ ...item, key: of(list, item.key) }));
  const SIDES: Record<string, List> = { counter: "counters", balance: "currencies", level: "currencies", streak: "streaks", goal: "goals", tier: "leagues" };
  const side = (value: Side): Side => {
    if (typeof value === "number" || value === "amount") return value;
    const [kind, key] = value.split(".") as [string, string];
    return `${kind}.${of(SIDES[kind]!, key)}`;
  };
  const when = (one: Condition): Condition =>
    Array.isArray(one) ? [side(one[0]), one[1], side(one[2])] : "not" in one ? { not: when(one.not) } : "all" in one ? { all: one.all.map(when) } : { any: one.any.map(when) };
  const lists: Keyed = {
    boards: rekey("boards", setup.boards),
    streaks: rekey("streaks", setup.streaks),
    currencies: rekey("currencies", setup.currencies?.filter(({ key }) => !use.includes(key))),
    goals: rekey("goals", setup.goals)?.map((goal) => ({
      ...goal,
      ...(goal.gives && { gives: goal.gives.map((give) => ("currency" in give ? { ...give, currency: of("currencies", give.currency) } : give)) }),
      ...(goal.after && { after: goal.after.map((key) => of("goals", key)) }),
      ...(goal.freeze && { freeze: of("streaks", goal.freeze) }),
    })),
    counters: rekey("counters", setup.counters),
    rules: rekey("rules", setup.rules)?.map((rule) => ({
      ...rule,
      ...(rule.when && { when: when(rule.when) }),
      do: rule.do.map((effect) => ({ ...effect, ...(effect.add && { add: of("counters", effect.add) }), ...(effect.set && { set: of("counters", effect.set) }), ...(effect.points && { points: of("currencies", effect.points) }) })),
    })),
    leagues: rekey("leagues", setup.leagues),
  };
  // Only the lists that the template has.
  return Object.fromEntries(Object.entries(setup).map(([name, value]) => [name, lists[name as List] ?? value])) as Sent;
}

/* ---- A reward in one line. All its rules are the server's words, one press away. ---- */

const n = (value: number) => value.toLocaleString("en");
const times = (value: number) => (value === 1 ? "once" : `${n(value)} times`);
const LONG: [string, number][] = [["day", 86_400], ["hour", 3600], ["minute", 60], ["second", 1]];
const span = (seconds: number) => {
  const [unit, size] = LONG.find(([, size]) => seconds % size === 0)!;
  return seconds === size ? unit : `${n(seconds / size)} ${unit}s`;
};
type Lists = Template["setup"];
type One<Name extends "boards" | "streaks" | "currencies" | "goals" | "counters" | "leagues"> = NonNullable<Lists[Name]>[number];

/** Also for a template, which leaves out what is as usual. A rule has the first sentence of the server: it says all of it. */
export const SHORT = {
  boards: ({ mode = "best", order = "high", period = "all" }: Partial<One<"boards">>) =>
    `${period === "all" ? "One list for all time" : period === "once" ? "One list with a start and an end" : windowWords({ period }) ? `Only the ${windowWords({ period })}` : `A new list each ${period}`}. ${{ best: "The best result counts", first: "The first result counts", latest: "The latest result counts", total: "All results add up" }[mode]}, ${order === "low" ? "and less is better" : "and more is better"}.`,
  streaks: ({ on, every = "day", freezes }: One<"streaks">) =>
    `One \`${on}\` a ${every} keeps it. ${Math.max(freezes?.start ?? 0, freezes?.max ?? 0) ? `A missed ${every} takes a freeze, or ends it without one.` : `A missed ${every} ends it.`}`,
  currencies: ({ earn = [] }: { earn?: One<"currencies">["earn"] }) =>
    !earn.length
      ? "No action gives it. It comes from elsewhere, such as your server, an achievement or a gift code."
      : `${listed([
          ...earn.slice(0, 2).map(({ on, each, day_cap }, i) => {
            const verb = i && each < 0 === earn[0]!.each < 0 ? "" : each < 0 ? "takes " : "gives "; // Said once for two of a kind.
            return `${verb}${n(Math.abs(each))} for each \`${on}\`${day_cap ? `, ${n(day_cap)} a day at most` : ""}`;
          }),
          ...(earn.length > 2 ? [`has ${earn.length - 2} more ${earn.length === 3 ? "action" : "actions"}`] : []),
        ])
          .replace(/(at most) and /, "$1, and ")
          .replace(/^./, (first) => first.toUpperCase())}.`,
  goals: ({ steps, levels, gives = [], for: who, resets = "never" }: Pick<One<"goals">, "steps" | "levels" | "gives" | "for" | "resets">) =>
    [
      `${who === "everyone" ? "All players together: " : who === "team" ? "Each team together: " : ""}${levels ? `\`${steps[0]!.on}\`, with ${levels.length} levels from ${n(levels[0]!)} to ${n(levels.at(-1)!)}` : listed(steps.map(({ on, count }) => `\`${on}\` ${times(count)}`))}${resets === "never" ? "" : `, new each ${resets}`}.`,
      gives.length ? `${levels ? "Each level gives" : "It gives"} ${listed(gives.map((give) => `${n(give.amount)} \`${"currency" in give ? give.currency : give.item}\``))}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  counters: ({ least = 0, most = FAR, refill, resets = "never", for: who }: Pick<One<"counters">, "least" | "most" | "refill" | "resets" | "for">) =>
    [
      `${most === FAR ? `${n(least)} or more` : `From ${n(least)} to ${n(most)}`}${who === "everyone" ? ", one for all players" : ""}.`,
      refill ? `${refill.amount < 0 ? "It loses" : "It gains"} ${n(Math.abs(refill.amount))} every ${span(refill.every_seconds)}.` : "",
      resets === "never" ? "" : `It starts again each ${resets}.`,
    ]
      .filter(Boolean)
      .join(" "),
  leagues: ({ on, tiers, size = 30 }: One<"leagues">) => `Counts \`${on}\` for a week, in groups of ${size}. ${tiers.length < 2 ? "It has one tier." : `${tiers.length} tiers, from ${tiers[0]} to ${tiers.at(-1)}.`}`,
  rules: ({ reads }: { reads: string }) => reads.split(/(?<=\.) /)[0]!,
};

/* ---- The made-up player on the page of the rewards: worker/app-object/play.ts ---- */

export type Now = Omit<PlayerProgress, "leagues"> & { leagues?: Pick<NonNullable<PlayerProgress["leagues"]>[number], "league" | "title" | "name" | "place" | "of">[] };

/** A player who did nothing yet. The page draws it without a call, and test/play.test.ts holds it to what the engine says. */
export function startOf(data: Rewards, origin = ""): Now {
  const on = <Item extends { off: boolean }>(list: Item[]) => list.filter(({ off }) => !off);
  const looks = (kind: Thing, one: Looks) => looksOf(origin, kind, one);
  return {
    streaks: on(data.streaks).map(({ key, title, every, freezes, ...one }) => ({ streak: key, title, ...(one.unchecked && { unchecked: true as const }), ...looks("streak", one), every, run: 0, best: 0, freezes: freezes.start, last: null, state: "open" })),
    currencies: on(data.currencies).map(({ key, title, levels, ...one }) => ({ currency: key, title, ...looks("currency", one), balance: 0, level: levels && 1, next_at: !levels ? null : "steps" in levels ? levels.steps[0]! : levels.first, lines: [] })),
    goals: on(data.goals).map(({ key, title, steps, levels, secret, starts, ends, resets, for: who, drawn, next_draw_at, ...one }) => ({
      goal: key,
      title,
      ...(one.unchecked && { unchecked: true as const }),
      ...(one.daily_draw && { drawn, next_draw_at }),
      ...looks("goal", one),
      steps: steps.map(({ on, count }) => ({ on, count: 0, of: levels?.[0] ?? count })),
      level: 0,
      levels: levels?.length ?? 1,
      done: false,
      done_at: null,
      rare: 0,
      secret,
      starts,
      ends,
      resets,
      for: who,
    })),
    counters: on(data.counters).map(({ key, title, start, least, most, ...one }) => ({ counter: key, title, ...looks("counter", one), value: start, least, most, next_at: null })),
    leagues: on(data.leagues).map(({ key, title, tiers }) => ({ league: key, title, name: tiers[0]!, place: null, of: 0 })),
  };
}

export const signed = (value: number) => `${value < 0 ? "−" : value > 0 ? "+" : ""}${n(Math.abs(value))}`;
/** What the last step moved: a value, and what it is. `id` is the row that shows it. */
export function movesOf({ moved, progress }: Played, data: Rewards): { id?: string; value: string; name: string }[] {
  const title = (list: Exclude<keyof typeof LISTS, "boards">, key: string) => data[list].find((one) => one.key === key)?.title ?? key;
  return [
    ...moved.points.map(({ currency, amount }) => ({ id: `currencies-${currency}`, value: signed(amount), name: title("currencies", currency) })),
    ...moved.levels.map(({ currency, level }) => ({ id: `currencies-${currency}`, value: `Level ${n(level)}`, name: title("currencies", currency) })),
    ...moved.streaks.flatMap(({ streak, run, was, freezes, had }) => {
      const [id, name] = [`streaks-${streak}`, title("streaks", streak)];
      const { every } = progress.streaks.find((one) => one.streak === streak)!;
      const kept = run === was && freezes < had;
      return [
        ...(run > was ? [{ id, value: `${n(run)} ${every}${run === 1 ? "" : "s"}`, name }] : run < was ? [{ id, value: `${n(run)} ${every}s`, name: `${name}: a missed ${every} ended it` }] : []),
        ...(kept || (run >= was && freezes > had) ? [{ id, value: `${signed(freezes - had)} freeze${Math.abs(freezes - had) === 1 ? "" : "s"}`, name: kept ? `${name}: the run goes on` : name }] : []),
      ];
    }),
    ...moved.goals.map(({ goal, level, reached }) => {
      const now = progress.goals.find((one) => one.goal === goal)!;
      const sum = (of: "count" | "of") => now.steps.reduce((all, step) => all + step[of], 0);
      return { id: `goals-${goal}`, value: reached ? (now.levels > 1 ? `Level ${level}` : "Done") : `${n(sum("count"))} of ${n(sum("of"))}`, name: title("goals", goal) };
    }),
    ...moved.counters.map(({ counter, value, was }) => ({ id: `counters-${counter}`, value: n(value), name: `${title("counters", counter)}, was ${n(was)}` })),
    ...moved.leagues.flatMap((league) => {
      const now = progress.leagues?.find((one) => one.league === league);
      return now?.place ? [{ id: `leagues-${league}`, value: `Place ${now.place}`, name: `${now.title}, of ${n(now.of)}` }] : [];
    }),
    ...moved.rules.map((rule) => ({ id: `rules-${rule}`, value: "Ran", name: title("rules", rule) })),
    ...moved.trials.map((rule) => ({ id: `rules-${rule}`, value: "On trial", name: `${title("rules", rule)}, it would have run` })),
    ...moved.acts.map(({ action, amount }) => ({ value: signed(amount), name: `\`${action}\`, counted by a rule` })),
  ];
}

/** Why something that listens to the action stood still. */
export const WHY: Record<Played["refused"][number]["why"], string> = {
  unheard: "Nothing listens to it.",
  team: "It counts for a team, and this made-up player is in none.",
  counted: "This day or week counted already.",
  wait: "Its wait between two awards is not over. In this try, all actions of a day come at the same moment.",
  day_cap: "Its most for one day is reached.",
  most: "Its highest balance is reached.",
  empty: "There is nothing left to take.",
  done: "This step is done already.",
  after: "It waits for another achievement.",
  not_drawn: "It is not one of today's quests.",
  not_open: "Its dates do not include this day.",
  condition: "Its condition does not hold.",
  once: "It ran already, as often as it may.",
  condition_or_once: "Its condition does not hold, or it ran already.",
};
