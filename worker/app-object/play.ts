import type { Played } from "../contract";
import type { Play } from "../schemas";
import { type Who, earn } from "./currency";
import { DAY, dateOf } from "./day";
import { seen } from "./player";
import { applyActions, readPlayer } from "./progress";
import { fromNothing, halfUsed, madeUp } from "./replay";
import { rulesOf } from "./setup";
import type { Store } from "./store";
import type { Room } from "../guard";

/**
 * One made-up player, step by step, on the rewards as they are now: an action, or midnight. The steps run through the functions that count
 * a real event, inside a transaction that is always undone. So nothing is saved, no webhook goes out, and it may run on a live app.
 */

type Progress = NonNullable<ReturnType<typeof readPlayer>>;
type Said = ReturnType<typeof applyActions>;
type Day = Played["days"][string][number];
const SHOWN = 7;

/** What became of the day that ends now, for each streak of days. */
const dayOf = (before: Progress["streaks"][number], after: Progress["streaks"][number]): Day =>
  before.state === "done_today" ? "done" : !before.run ? "none" : !after.run ? "missed" : after.freezes < before.freezes ? "frozen" : "off";

function run(store: Store, { steps }: Play, start: number): Played {
  fromNothing(store);
  const who = madeUp(store, 1, start);
  const read = (now: number) => readPlayer(store, who.id, now)!;
  const past = new Map<string, Day[]>();
  let now = start;
  let after = read(now);
  let before = after;
  let said: Said | null = null;
  for (const [i, step] of steps.entries()) {
    before = after;
    if ("day" in step) {
      now += DAY;
      said = null;
    } else said = applyActions(store, who, { actions: [{ name: step.do, amount: step.amount }], at: now, before: seen(store, who.number, now) }, now);
    // A read takes longer than a step, and the answer needs only those around a midnight and at the end.
    if ("day" in step || i >= steps.length - 2 || "day" in steps[i + 1]!) after = read(now);
    if (!said) for (const [i, one] of after.streaks.entries()) past.set(one.streak, [...(past.get(one.streak) ?? []), dayOf(before.streaks[i]!, one)]);
  }
  const last = steps.at(-1)!;
  const days = Object.fromEntries(
    after.streaks
      .filter(({ every }) => every === "day")
      .map(({ streak, state }): [string, Day[]] => [streak, [...(past.get(streak) ?? []), state === "done_today" ? ("done" as const) : ("open" as const)].slice(-SHOWN)]),
  );
  const moved = movedBy(before, after, said);
  // Last, because it tries what the limits held back.
  return { day: dateOf(now), progress: after, days, moved, refused: "do" in last ? refusedBy(store, who, last, moved, after, now) : [] };
}

/** What is not as it was before the last step. `said` is what an action answered, and null for a new day. */
function movedBy(before: Progress, after: Progress, said: Said | null): Played["moved"] {
  const reached = said?.goals ?? [];
  return {
    points: said?.points ?? [],
    levels: after.currencies.flatMap(({ currency, level }, i) => (level !== null && level !== before.currencies[i]!.level ? [{ currency, level, was: before.currencies[i]!.level! }] : [])),
    goals: after.goals
      .filter((goal, i) => goal.level !== before.goals[i]!.level || goal.steps.some((step, n) => step.count !== before.goals[i]!.steps[n]!.count))
      .map(({ goal, level }) => ({ goal, level, reached: reached.some((one) => one.goal === goal) })),
    streaks: after.streaks.flatMap(({ streak, run, freezes }, i) => {
      const { run: was, freezes: had } = before.streaks[i]!;
      return run !== was || freezes !== had ? [{ streak, run, was, freezes, had }] : [];
    }),
    counters: (after.counters ?? []).flatMap(({ counter, value }, i) => (value !== before.counters![i]!.value ? [{ counter, value, was: before.counters![i]!.value }] : [])),
    leagues: said?.leagues?.map(({ league }) => league) ?? [],
    rules: said?.rules ?? [],
    trials: said?.trials ?? [],
    acts: said?.acts?.filter((one) => !("app" in one)).map(({ action, amount }) => ({ action, amount })) ?? [],
  };
}

/** What listens to the action and did not move, each with the reason. */
function refusedBy(store: Store, who: Who, { do: name, amount }: { do: string; amount: number }, moved: Played["moved"], after: Progress, now: number): Played["refused"] {
  const setup = rulesOf(store);
  const on = <Item extends { off: boolean }>(list: Item[]) => list.filter(({ off }) => !off);
  const streaks = on(setup.streaks).filter((one) => one.on === name);
  const goals = on(setup.goals).filter((one) => one.steps.some((step) => step.on === name));
  const rules = on(setup.rules).filter((one) => one.on === name);
  const pays = on(setup.currencies).flatMap((currency) => currency.earn.filter((one) => one.on === name).map((rule) => ({ currency, rule })));
  if (![streaks, goals, rules, pays, on(setup.leagues).filter((one) => one.on === name)].some((list) => list.length)) return [{ list: null, key: name, why: "unheard" }];
  return [
    ...streaks.filter(({ key }) => !moved.streaks.some(({ streak }) => streak === key)).map(({ key }) => ({ list: "streaks" as const, key, why: "counted" as const })),
    ...pays
      .filter(({ currency }) => !moved.points.some((one) => one.currency === currency.key))
      .map(({ currency, rule }) => {
        // The limit that held it is the one without which it moves now.
        const moves = (change: Partial<typeof rule>) => !!earn(store, who, currency, { ...rule, ...change }, amount, now, now)?.added;
        const why = rule.wait_seconds && moves({ wait_seconds: 0 }) ? "wait" : rule.day_cap !== null && moves({ wait_seconds: 0, day_cap: null }) ? "day_cap" : rule.each < 0 ? "empty" : "most";
        return { list: "currencies" as const, key: currency.key, why: why as "wait" | "day_cap" | "empty" | "most" };
      }),
    ...goals
      .filter(({ key }) => !moved.goals.some(({ goal }) => goal === key))
      .map(({ key, for: whose, steps, after: first, daily_draw }) => {
        const mine = after.goals.find(({ goal }) => goal === key)!;
        const full = mine.done || mine.steps.some((step, i) => step.on === name && step.count >= steps[i]!.count);
        return { list: "goals" as const, key, why: whose === "team" ? ("team" as const) : daily_draw && !mine.drawn ? ("not_drawn" as const) : full ? ("done" as const) : first.some((one) => !after.goals.find(({ goal }) => goal === one)?.done) ? ("after" as const) : ("not_open" as const) };
      }),
    ...rules
      .filter(({ key }) => !moved.rules.includes(key) && !moved.trials.includes(key))
      .map(({ key, when, once }) => ({ list: "rules" as const, key, why: !when ? ("once" as const) : once === "always" ? ("condition" as const) : ("condition_or_once" as const) })),
  ];
}

/** Each try writes rows that count against the day. It is no event, so a try that is stopped is no refusal of the app either. */
export function play(store: Store, sent: Play, budget: Room, now: number) {
  if (halfUsed(store, budget, now)) return { refused: "half_used" as const };
  const said = store.undone(() => run(store, sent, now));
  store.change(now, () => {}); // The rows that were written, and then undone, count against today.
  return said;
}
