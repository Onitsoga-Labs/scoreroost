import type * as s from "../schemas";
import { type Condition, type CounterInput, type CurrencyInput, type Effect, type GoalInput, type LeagueInput, type NameSettings, type RuleInput, type SegmentInput, type Setup, type Side, type StreakInput, PART_LISTS, PART_SETTINGS, type PartList, type PartSetting, sidesOf, type TournamentInput } from "../schemas";
import { foreign, listBoards, planBoards, read as readBoard, type Row as BoardRow, teamless, unpayable } from "./board";
import { type Clock, type Counter, counterValue } from "./counter";
import { describeConfig, planConfig, readConfig } from "./config";
import { type Currency, flowOf } from "./currency";
import { MOST_RUNS, type Rule, readTrials } from "./custom";
import type { Test } from "./experiment";
import { endFeedbackCheck, feedbackOn } from "./feedback";
import { groupsLeave } from "./groups";
import { type FriendsMode, endFriends, friendsEnding, friendsMode, mustWait, onlineOn, setFriends, setOnline } from "./friends";
import { listed, many } from "./format";
import { drawOf, drawSize, drawnOn } from "./draw";
import { type Goal, canBeFaked } from "./goal";
import type { League } from "./league";
import { MOST as FAR } from "./day";
import { type Item, itemList, keyIn, namesIn } from "./items";
import { type Template, describeTemplates, keptTemplate, languagesOf } from "./inbox";
import { newsLooks, setNewsLook } from "./news";
import { type Group, type Ladder, type Listed, type Parts, type ModuleRoomKind, type RoomKind, type Tournament, type Whole, checkParts, lives, partOf, savePart, settingOf } from "./parts";
import { creationsEnd } from "./creations";
import { platformsShown } from "./platforms";
import type { Product } from "./purchases";
import { metNumbers } from "./recent";
import { NOT_RESERVED, NO_NAME, nameSettings, namesOn } from "./player";
import type { Refusal } from "./score";
import { countsVisitors } from "./stats";
import { moduleRoomsForPage } from "./module-rooms";
import { roomsForPage } from "./rooms";
import { cupInWords } from "./tournament";
import { pageMisses, saveSignIn, signInAfter, signInChanges, signInInWords, signInNow } from "./sign-in-setup";
import type { Segment } from "./segment";
import { sweepSteam } from "./steam";
import { DAY, type Store, iso } from "./store";
import type { Streak } from "./streak";
import { checksOf, checksSent, endChecks, forgetCountries, ownWording, saveWording } from "./name-check";
import { endSaves, savesOf, setSaves } from "./saves";
import { teamSize } from "./team";
import { type Looks, PLAIN, looksInWords, pictureIn, picturesOn } from "../looks";
import { APP_PARTS, type AppPart, type OwnWords, ownAfter, wordingState, wordsFor } from "../clef-words";
import type { FeatureNeed, Rewards } from "../contract";
import { REFUSED_NAME_DAYS, SAVES_OFF_DAYS, TIMES as LONGEST, TIME_NAMES, type Time } from "../end-dates";
import { USUAL } from "../messages";
import { DAILY_DRAW, ITEMS, MODULE_ROOMS, ONLINE } from "../numbers";
import { appsNamed, needsOf, turnsOn } from "../consent";
import { studioFrom } from "../studio";

/** What an app is set up with besides boards, and the one save that changes all of it or nothing. */

export type Rules = {
  streaks: Streak[]; currencies: Currency[]; goals: Goal[]; counters: Counter[]; rules: Rule[]; leagues: League[]; segments: Segment[];
  items: Item[]; products: Product[]; groups: Group[]; rooms: RoomKind[]; ladders: Ladder[]; module_rooms: ModuleRoomKind[]; tournaments: Tournament[]; templates: Template[];
  /** The tests that are planned or run. Their part saves them, with a row of kind `experiment` in `extra` until they end. `starts` and `until` are UTC days. */
  experiments: Test[];
  parts: Partial<Parts>;
};
/** The lists that this file saves. */
type List = Exclude<keyof Rules, "parts" | "experiments">;
type CoreList = Exclude<List, PartList>;
const KIND = { streaks: "streak", currencies: "currency", goals: "goal", counters: "counter", rules: "rule", leagues: "league", segments: "segment", ...PART_LISTS } as const;
const LISTS = Object.keys(KIND) as List[];
const isPart = (list: List): list is PartList => list in PART_LISTS;
const MOST: Record<List, number> = { streaks: 5, currencies: 5, goals: 50, counters: 20, rules: 50, leagues: 3, segments: 20, items: ITEMS.items, products: 50, groups: 3, rooms: 10, ladders: 5, module_rooms: MODULE_ROOMS.kinds, tournaments: 10, templates: 30 };
/** What a save turns off only when it says so, also with `complete`: players paid for them. */
const STAYS: List[] = ["items", "products"];
const LOOKS = Object.keys(PLAIN);
/** What may change on a rule that players have something from. */
const LIVE: Record<HeldList, string[]> = {
  streaks: ["title", "off", ...LOOKS, "unchecked"], // Off again takes nothing new and keeps what is there: `was_unchecked`.
  currencies: ["title", "off", ...LOOKS, "earn", "boost", "most"],
  goals: ["title", "off", ...LOOKS, "unchecked", "daily_draw", "steam"],
  counters: ["title", "off", ...LOOKS, "secret", "public", "start", "least", "most", "refill"], // Not `for` and `resets`: they say what a stored number means.
  rules: ["title", "off", "on", "when", "once", "do", "trial"],
  leagues: ["title", "off", ...LOOKS, "tiers", "size", "up", "down", "public"],
  items: ["title", "off", ...LOOKS, "kind", "most", "slots", "price", "starts", "ends", "secret"],
  products: ["title", "off", ...LOOKS, "gives"],
  groups: ["title", "off", "values", "least", "open", "forget_days"], // Not `from`: what a server set about players would become their own choice, or public.
  ladders: ["title", "off"],
};
/** Where each list is kept. `rule` and `mechanic` each take only the kinds of their CHECK in schema.ts. */
const TABLE: Record<List, "rule" | "mechanic" | "extra"> = { streaks: "rule", currencies: "rule", goals: "rule", counters: "mechanic", rules: "mechanic", leagues: "mechanic", segments: "extra", items: "extra", products: "extra", groups: "extra", rooms: "extra", ladders: "extra", module_rooms: "extra", tournaments: "extra", templates: "extra" };

/** So that nobody can change what the store keeps. */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") Object.values(value).forEach(frozen);
  return Object.freeze(value);
}

/** Everything that is set up besides boards. The store keeps it, because each event needs it, and to read and parse it took half of an event's time. */
export const rulesOf = (store: Store) => (store.rules ??= frozen(readRules(store)));
function readRules(store: Store): Rules {
  const rules: Rules = { streaks: [], currencies: [], goals: [], counters: [], rules: [], leagues: [], segments: [], items: [], products: [], groups: [], rooms: [], ladders: [], module_rooms: [], tournaments: [], templates: [], experiments: [], parts: {} };
  const rows = store.all<{ id: number; kind: string; key: string; title: string; settings_json: string }>(
    // Ids are only unique in their own table.
    "SELECT id, kind, key, title, settings_json FROM rule UNION ALL SELECT id, kind, key, title, settings_json FROM mechanic UNION ALL SELECT id, kind, key, title, settings_json FROM extra ORDER BY id",
  );
  for (const { id, kind, key, title, settings_json } of rows) {
    // The row of a test in `extra` only says that it is planned or runs. Its own table is read then, and an app without a test pays no read for it.
    if (kind === "experiment") {
      rules.experiments.push(
        ...store
          .all<{ id: number; key: string; title: string; starts: string; until: string; settings_json: string }>("SELECT id, key, title, starts, until, settings_json FROM experiment WHERE key = ? AND ended IS NULL", key)
          .map(({ settings_json, ...one }) => ({ ...JSON.parse(settings_json), ...one })),
      );
      continue;
    }
    if (kind === "part") {
      Object.assign(rules.parts, { [key]: JSON.parse(settings_json) });
      continue;
    }
    const list = LISTS.find((name) => KIND[name] === kind)!;
    (rules[list] as object[]).push({ id, key, title, ...JSON.parse(settings_json) });
  }
  return rules;
}

/** Makes a rule, or puts new settings on the one with its key. The restore of a copy uses it too. */
export function saveRule(store: Store, list: List, { key, title, ...settings }: StreakInput | CurrencyInput | GoalInput | CounterInput | RuleInput | LeagueInput | SegmentInput | Omit<Listed, "id">) {
  store.all(
    `INSERT INTO ${TABLE[list]} (kind, key, title, settings_json) VALUES (?, ?, ?, ?) ON CONFLICT (kind, key) DO UPDATE SET title = excluded.title, settings_json = excluded.settings_json`,
    KIND[list],
    key,
    title,
    JSON.stringify(settings),
  );
  if (TABLE[list] === "extra" && list !== "segments") store.extras = true;
  store.takesScores = undefined;
  store.rules = undefined;
}

/** For players who all start from nothing: no value is from before a refill or from before a counter was off. */
export function forgetRefills(store: Store) {
  store.all("UPDATE mechanic SET settings_json = json_remove(settings_json, '$.refill_from', '$.off_at', '$.pauses') WHERE kind = 'counter'");
  store.rules = undefined;
}

/** A rule as `saveSetup` takes it: without our number, and with times as texts. */
export const sentStreak = ({ id: _, was_unchecked: __, ...streak }: Streak) => streak;
export const sentLeague = ({ id: _, ...league }: League) => league;
export const sentCounter = ({ id: _, refill_from: __, off_at: ___, pauses: ____, ...counter }: Counter) => counter;
export const sentRule = ({ id: _, ...rule }: Rule) => rule;
export const sentSegment = ({ id: _, ...segment }: Segment) => segment;
export const sentListed = <One extends Listed>({ id: _, forget_since: __, ...one }: One & { forget_since?: number }) => one;
export const sentCurrency = ({ id: _, boost, ...currency }: Currency) => ({
  ...currency,
  boost: boost && { times: boost.times, starts: iso(boost.starts), ends: iso(boost.ends) },
});
export const sentGoal = ({ id: _, was_unchecked: __, starts, ends, ...goal }: Goal) => ({ ...goal, starts: iso(starts), ends: iso(ends) });

export const guestDays = (store: Store) => store.all<{ guest_days: number }>("SELECT guest_days FROM meta")[0]!.guest_days;

/** Where the players of this app find its privacy notice, or null. */
export const noticeAt = (store: Store) => store.all<{ privacy_url: string | null }>("SELECT privacy_url FROM meta")[0]!.privacy_url;

/** The times that the developer may set lower. */
export const timesOf = (store: Store) => store.all<Record<Time, number>>(`SELECT ${TIME_NAMES.join(", ")} FROM meta`)[0]!;

/** Only those that the developer changed. */
export const shorterTimes = (store: Store): Partial<Record<Time, number>> => Object.fromEntries(Object.entries(timesOf(store)).filter(([name, days]) => days !== LONGEST[name as Time].most));

/** A test, with its days in the place of its end. One that ended is in no setup. */
const sentExperiment = ({ id: _, until, ...one }: Rules["experiments"][number]) => ({ ...one, days: (Date.parse(until) - Date.parse(one.starts)) / DAY, off: false });

/** The parts in that form: each list that has something, and each setting that is on. The templates are in `messages`, for whoever saves that. */
function partsSent(rules: Rules) {
  const lists = (Object.keys(PART_LISTS) as PartList[]).filter((list) => list !== "templates" && rules[list].length);
  const settings = PART_SETTINGS.filter((name) => rules.parts[name] !== undefined);
  return Object.fromEntries<unknown>([
    ...lists.map((list) => [list, (rules[list] as Listed[]).map(sentListed)] as const),
    ...(rules.experiments.length ? [["experiments", rules.experiments.map(sentExperiment)] as const] : []),
    ...settings.map((name) => [name, settingOf(name)?.sent?.(rules.parts[name], rules) ?? rules.parts[name]] as const),
  ]);
}

/** Everything that is set up, in the form that a save takes. */
export function readSetup(store: Store) {
  const setup = rulesOf(store);
  const { streaks, currencies, goals, counters, rules, leagues, segments } = setup;
  const studio = studioFrom(store);
  const config = readConfig(store);
  const saves = savesOf(store);
  const privacy_url = noticeAt(store);
  const checks = checksSent(store);
  const wording = ownWording(store);
  const friends = friendsMode(store);
  const sign_in = signInNow(store);
  return {
    boards: listBoards(store).map(({ locked: _, ...board }) => board),
    streaks: streaks.map(sentStreak),
    currencies: currencies.map(sentCurrency),
    goals: goals.map(sentGoal),
    counters: counters.map(sentCounter),
    rules: rules.map(sentRule),
    leagues: leagues.map(sentLeague),
    ...(segments.length && { segments: segments.map(sentSegment) }),
    ...(config.length && { config }),
    guest_days: guestDays(store),
    ...(drawSize(store) !== DAILY_DRAW.usual && { daily_draw_size: drawSize(store) }),
    ...shorterTimes(store),
    // Only when on, as `studio_from`: most apps have no names.
    ...(namesOn(store) && { names: nameSettings(store) }),
    ...(checks && { checks }),
    ...(Object.keys(wording).length && { check_config: wording }),
    ...(platformsShown(store) && { show_platforms: true }),
    ...(feedbackOn(store) && { feedback: true }),
    ...(friends && { friends }),
    ...(onlineOn(store) && { online: true }),
    ...(privacy_url && { privacy_url }),
    ...(countsVisitors(store) && { unique_visitors: true }),
    ...(Object.keys(sign_in).length && { sign_in }),
    ...(saves.from && { saves: { from: saves.from, room_mb: saves.room_mb } }),
    ...(teamSize(store) && { teams: { size: teamSize(store) } }),
    ...(studio.length && { studio_from: studio }),
    ...partsSent(setup),
  };
}

/** Where players have something from a thing of each list. They have nothing from a segment or a template, and a match or an edition that runs keeps the settings that it began with. */
type HeldList = Exclude<List, "segments" | "rooms" | "module_rooms" | "tournaments" | "templates">;
const HELD: Record<HeldList, string[]> = {
  streaks: ["rule AS id FROM streak"],
  currencies: ["rule AS id FROM balance"],
  goals: ["rule AS id FROM shared", "rule AS id FROM team_goal", "rule AS id FROM progress"],
  counters: ["counter AS id FROM counter"],
  rules: ["rule AS id FROM trial", "rule AS id FROM ran"],
  leagues: ["league AS id FROM rank"],
  items: ["item AS id FROM owned", "value ->> 1 AS id FROM purchase, json_each(gave_json) WHERE value ->> 0 = 'item'"], // A refund counts what a purchase gave, also when it is used up.
  products: ["product AS id FROM purchase WHERE product IS NOT NULL"],
  groups: ["kind AS id FROM grouped WHERE value IS NOT NULL"],
  ladders: ["ladder AS id FROM rating"],
};
/**
 * Which of these rules players have something from. The tables are sorted by player, so to find a rule that nobody has something from takes the whole table.
 * In most games the first lines show every rule, and it stops there.
 * shortcut: about 60 ms for each million rows when one is not among them. When that hurts, keep a mark on the rule.
 */
function heldIn(store: Store, list: keyof typeof HELD, ids: number[]) {
  const held = new Set<number>();
  for (const most of [5000, -1]) // -1 is no limit.
    for (const from of HELD[list]) {
      if (ids.every((id) => held.has(id))) return held;
      for (const { id } of store.all<{ id: number }>(`SELECT DISTINCT id FROM (SELECT ${from} LIMIT ?)`, most)) held.add(id);
    }
  return held;
}

/**
 * Every rule for the developer's page: in the words of a save, with whether players have something from it, and for a goal
 * how many of them have each level. Streaks and currencies keep no such count, and we do not read every row for one.
 */
export function describeRules(store: Store) {
  const setup = rulesOf(store);
  const { streaks, currencies, goals, counters, rules, leagues, segments, items } = setup;
  const tried = new Map(readTrials(store).map(({ rule, times, last_at }) => [rule, { times, last_at }]));
  const all = Object.fromEntries((["streaks", "currencies", "goals", "counters", "rules", "leagues"] as const).map((list) => [list, heldIn(store, list, setup[list].map(({ id }) => id))])) as Record<Exclude<CoreList, "segments">, Set<number>>;
  const held = (list: keyof typeof all, id: number) => all[list].has(id);
  const rare = store.all<{ rule: number; level: number; count: number }>("SELECT rule, level, count FROM rare ORDER BY rule, level");
  const drawn = drawnOn(store, goals, store.now());
  const wording = ownWording(store);
  return {
    streaks: streaks.map((one) => ({ ...sentStreak(one), reads: streakInWords(one), held: held("streaks", one.id) })),
    currencies: currencies.map((one) => ({ ...sentCurrency(one), reads: currencyInWords(one), held: held("currencies", one.id) })),
    goals: goals.map((one) => ({
      ...sentGoal(one),
      reads: goalInWords(one, streaks),
      held: held("goals", one.id),
      ...drawOf(one, drawn, store.now()),
      players: rare.filter(({ rule }) => rule === one.id).map(({ level, count }) => ({ level, count })),
    })),
    // A shared one with its number: one row each, and our page needs it to set the number.
    counters: counters.map((one) => ({ ...sentCounter(one), reads: counterInWords(one), held: held("counters", one.id), ...(one.for === "everyone" && { value: counterValue(store, one, 0, store.now()) }) })),
    rules: rules.map((one) => ({ ...sentRule(one), reads: ruleInWords(one, counters, undefined, currencies, segments, items), held: held("rules", one.id), tried: tried.get(one.key) ?? null })),
    leagues: leagues.map((one) => ({ ...sentLeague(one), reads: leagueInWords(one), held: held("leagues", one.id) })),
    segments: segments.map((one) => ({ ...sentSegment(one), reads: segmentInWords(one, counters) })),
    config: describeConfig(store),
    flow: flowOf(store, store.now()),
    guest_days: guestDays(store),
    daily_draw_size: drawSize(store),
    ...timesOf(store),
    names: namesOn(store) ? nameSettings(store) : null,
    checks: checksOf(store),
    check_config: Object.fromEntries(APP_PARTS.map((part) => [part, wordingState(part, wording[part], checksOf(store).country)])) as Rewards["check_config"],
    show_platforms: platformsShown(store),
    feedback: feedbackOn(store),
    friends: friendsMode(store),
    friends_ending: friendsEnding(store),
    online: onlineOn(store),
    privacy_url: noticeAt(store),
    unique_visitors: countsVisitors(store),
    sign_in: signInNow(store),
    saves: savesForPage(store),
    teams: teamSize(store) ? { size: teamSize(store) } : null,
    studio_from: studioFrom(store),
    // Items. From memory, for the forms that can give one.
    items: itemList(store, false).items,
    // Purchases.
    products: setup.products.map(sentListed),
    purchases: setup.parts.purchases ?? null,
    messages: setup.parts.messages ? { inbox_days: setup.parts.messages.inbox_days ?? USUAL.inbox_days, push: setup.parts.messages.push ?? null } : null,
    templates: describeTemplates(setup),
    languages: languagesOf(store),
    // Social.
    invites: setup.parts.invites ?? null,
    invite_links: setup.parts.invite_links ?? null,
    groups: setup.groups.map(sentListed),
    groups_ending: groupsLeave(store),
    player_cards: setup.parts.player_cards ?? null,
    recent_players: setup.parts.recent_players ? metNumbers(setup.parts.recent_players) : null,
    // Health.
    crashes: setup.parts.crashes ?? false,
    experiments: setup.experiments.map(({ key }) => ({ key })), // Those that are planned or run. Their counts have a read of their own.
    game_versions: setup.parts.game_versions ?? null,
    creations: partOf(store, "creations"),
    creations_end_at: creationsEnd(store),
    // Rooms.
    ...roomsForPage(setup),
    ...moduleRoomsForPage(setup),
    // Tournaments.
    tournaments: setup.tournaments.map((one) => ({ ...(sentListed(one) as TournamentInput), reads: cupInWords(one, setup) })),
  };
}


/** Every name that a rule reads or changes, as a condition writes it. An action needs no name in the setup. */
const namesOf = ({ when, do: effects }: RuleInput) => [
  ...(when ? sidesOf(when) : []).filter((side): side is string => typeof side === "string" && side !== "amount"),
  ...effects.flatMap(({ add, set, points, item, message }) => (add ?? set ? [`counter.${add ?? set}`] : points ? [`balance.${points}`] : item ? [`item.${item}`] : message ? [`template.${message}`] : [])),
];

/** The list that each kind of name is looked up in. */
const NAMED = { counter: "counters", balance: "currencies", level: "currencies", streak: "streaks", goal: "goals", tier: "leagues", rating: "ladders", segment: "segments", item: "items" } as const;

export function known(setup: Rules, name: string) {
  if (name.startsWith("player.")) return true; // Only a segment gets here with one: schemas.ts.
  const [kind, key] = name.split(".") as [keyof typeof NAMED, string];
  if (name.startsWith("template.")) return (setup.templates as Template[]).some((one) => one.key === key && one.on === "rule"); // Only the effect of a rule gets here with one.
  if (kind === "level") return setup.currencies.some((currency) => currency.key === key && currency.levels !== null);
  return setup[NAMED[kind]].some((one) => one.key === key);
}

/** What says nothing about one player, so that no segment can name it: the action of an event, another segment, and a number that players share. */
export const notOfPlayer = (setup: Rules, name: string) =>
  name === "amount" || name.startsWith("segment.") || setup.counters.some(({ key, for: whose }) => name === `counter.${key}` && whose !== "player") || setup.goals.some(({ key, for: whose }) => name === `goal.${key}` && whose !== "player");

/**
 * Where something of worth would come from a streak or an achievement that players can fake, or null. A game sends the actions of those itself, so they may
 * lead to nothing that is checked: no points, no freeze for a checked streak, no checked achievement that waits for it, no rule, no group of players and no place in a tournament.
 * It reads the whole setup after a save, so it holds from both sides. What is off gives nothing, and is looked at again when it is turned on.
 * One with `unchecked` is looked at also while it is off: else the mark that it leaves could keep an achievement with points closed, though no game ever sent to it.
 */
function paysFaked({ streaks, goals, rules, segments, ladders, tournaments }: Rules): { goal?: string; rule?: string; segment?: string; tournament?: string; name: string } | null {
  const faked = new Set([...streaks.filter(canBeFaked).map(({ key }) => `streak.${key}`), ...goals.filter(canBeFaked).map(({ key }) => `goal.${key}`), ...ladders.filter(({ referee }) => referee === "agree").map(({ key }) => `rating.${key}`)]);
  if (!faked.size) return null;
  for (const goal of goals) {
    if (goal.off && !goal.unchecked) continue;
    if (!canBeFaked(goal)) {
      const first = goal.after.find((key) => faked.has(`goal.${key}`));
      if (first !== undefined) return { goal: goal.key, name: `goal.${first}` };
    } else if (goal.gives.length) return { goal: goal.key, name: `${"item" in goal.gives[0]! ? "item" : "balance"}.${keyIn(goal.gives[0]!)}` };
    else if (goal.freeze !== null && !faked.has(`streak.${goal.freeze}`)) return { goal: goal.key, name: `streak.${goal.freeze}` };
  }
  const readBy = (when: Condition | null) => (when ? sidesOf(when) : []).find((side): side is string => typeof side === "string" && faked.has(side));
  for (const { key, off, when } of rules) {
    const name = off ? undefined : readBy(when);
    if (name !== undefined) return { rule: key, name };
  }
  for (const { key, off, when } of segments) {
    const name = off ? undefined : readBy(when);
    if (name !== undefined) return { segment: key, name };
  }
  for (const one of tournaments) {
    const name = one.off ? undefined : (readBy(one.when) ?? ("seed_by" in one && one.seed_by && faked.has(one.seed_by) ? one.seed_by : undefined));
    if (name !== undefined) return { tournament: one.key, name };
  }
  return null;
}

/**
 * Takes the mark `was_unchecked` off everything that no player has anything from any more, in `setup`, and gives the writes for it. One stays marked while something that can still be faked leads to it.
 * It costs a look at who has what, so only a refused save, the daily clean-up and a reset ask for it.
 */
export function endMarks(store: Store, setup: Pick<Rules, "streaks" | "goals">): (() => void)[] {
  const writes: (() => void)[] = [];
  for (const list of ["goals", "streaks"] as const) {
    const all: (Goal | Streak)[] = setup[list];
    const held = heldIn(store, list, all.filter((one) => one.was_unchecked).map(({ id }) => id));
    const fed = (one: Goal | Streak) =>
      "after" in one ? setup.goals.some((goal) => one.after.includes(goal.key) && canBeFaked(goal)) : setup.goals.some((goal) => goal.freeze === one.key && canBeFaked(goal));
    for (let at; (at = all.findIndex((one) => one.was_unchecked && !held.has(one.id) && !fed(one))) >= 0; ) {
      const { was_unchecked: _, ...one } = all[at]!;
      all[at] = one;
      const { id: __, ...settings } = one;
      writes.push(() => saveRule(store, list, settings));
    }
  }
  return writes;
}
/** The same for what is saved now. Call it only inside `store.change`. */
export function endMarksNow(store: Store) {
  const { streaks, goals } = rulesOf(store);
  for (const write of endMarks(store, { streaks: [...streaks], goals: [...goals] })) write();
}

/** The uploaded pictures that a setup names, boards included. */
export const picturesNamed = ({ messages, ...setup }: Partial<Record<List | "boards", object[]>> & Pick<Partial<Setup>, "messages">) => [
  ...new Set([...[...LISTS, "boards" as const].flatMap((list) => setup[list] ?? []), ...(messages?.templates ?? []).map(keptTemplate)].flatMap(picturesOn)),
];
/** The same of what is saved, with the news that has not ended. */
export const picturesSaved = (store: Store) => {
  const news = newsLooks(store, store.now()).map(({ look: { icon, picture } }) => ({ icon, banner: picture }));
  return picturesNamed({ ...rulesOf(store), boards: [...listBoards(store), ...news] });
};

/** Whether the goals wait for each other. */
function circle(goals: Goal[]) {
  const after = new Map(goals.map((goal) => [goal.key, goal.after]));
  const clear = new Set<string>();
  const walk = (key: string, path: Set<string>): boolean => {
    if (clear.has(key)) return false;
    if (path.has(key)) return true;
    path.add(key);
    if (after.get(key)!.some((other) => walk(other, path))) return true;
    path.delete(key);
    clear.add(key);
    return false;
  };
  return goals.some((goal) => walk(goal.key, new Set()));
}

/** Whether anybody can read a counter after a save. Left out, `public` stays, unless the counter became secret or one for each player. */
const isShown = (sent: CounterInput, before?: Counter) => sent.public ?? (!!before?.public && sent.for === "everyone" && !sent.secret);

/** The days of a group after a save. Left out, they stay, or a file that does not name them would keep the city of each player for good. A kind that had none counts from today for who is in it. */
const daysOf = (sent: { forget_days?: number | null }, before?: Group) => (sent.forget_days === undefined ? before?.forget_days : (sent.forget_days ?? undefined));

/** The marks of a streak or an achievement after a save. Left out, they stay, unless the achievement cannot have them any more. */
function marksOf(sent: StreakInput | GoalInput, before?: Partial<Goal>) {
  if (!("steps" in sent)) return { unchecked: sent.unchecked ?? !!before?.unchecked };
  const own = sent.for === "player";
  // Kept only where there are names, so that no other goal shows the field.
  const steam = sent.steam === undefined && own && (before?.steam?.length ?? 0) <= (sent.levels?.length ?? 1) ? before?.steam : sent.steam;
  return { steam: steam ?? undefined, unchecked: sent.unchecked ?? (own && !!before?.unchecked), daily_draw: sent.daily_draw ?? (own && sent.resets === "day" && !sent.secret && !!before?.daily_draw) };
}

const PAUSES = 50; // shortcut: of the times that a counter was off, the last 50 count. Raise it when a developer turns one off and on more often than that.
/** When the refill of a counter runs after a save. A refill that is new counts from this save, and not from the last change of each player's value. */
function clockOf({ refill, off }: CounterInput, before: Counter | undefined, now: number): Clock {
  const off_at = off ? (before?.off_at ?? now) : undefined;
  if (!before || !refill || !before.refill) return { refill_from: before && refill ? now : undefined, off_at };
  const pauses = before.off_at !== undefined && !off ? [...(before.pauses ?? []), [before.off_at, now] as [number, number]].slice(-PAUSES) : before.pauses;
  return { refill_from: before.refill_from, off_at, pauses };
}

export type Saved = { key: string; result: "created" | "changed" | "same"; reads: string };
const said = (is: boolean, reads: string) => ({ result: is ? ("changed" as const) : ("same" as const), reads });
type Said = ReturnType<typeof said>;
export type Refused = Refusal & { streak?: string; currency?: string; goal?: string; counter?: string; rule?: string; segment?: string; value?: string; name?: string; fields?: string[]; app?: string; experiment?: string; issues?: object[]; message?: string } & { [one in (typeof PART_LISTS)[PartList]]?: string };
/** What `complete` turns off, because the file leaves it out. */
export type TurnedOff = { kind: (typeof KIND)[List] | "board" | "value" | "experiment"; key: string; reads: string };
type Planned = { turned_off?: TurnedOff[]; saved: boolean; needs?: FeatureNeed[]; boards: Saved[]; segments?: Saved[]; config?: { key: string; result: Saved["result"] | "removed"; reads: string }[]; check_config?: { key: AppPart; result: "changed" | "same"; reads: string }[] } & Record<Exclude<CoreList, "segments">, Saved[]> & { [list in PartList | "experiments"]?: Saved[] } & { [name in PartSetting]?: Said } & {
  [one in Time | "guest_days" | "daily_draw_size" | "names" | "checks" | "show_platforms" | "feedback" | "friends" | "online" | "saves" | "teams" | "privacy_url" | "unique_visitors" | "sign_in" | "studio_from"]?: Said;
};
export type SetupAnswer = Refused | Planned;

const TURNED_OFF: Record<TurnedOff["kind"], string> = {
  module_room: "is turned off. No new room of this kind opens. The rooms that run go on until they end.",
  board: "is closed for new scores. You can still read its list.",
  streak: "is turned off. It counts nothing new and isn't shown in a player's progress. Players keep what they have.",
  currency: "is turned off. It counts nothing new and isn't shown in a player's progress. Players keep what they have.",
  goal: "is turned off. It counts nothing new and isn't shown in a player's progress. Players keep what they have.",
  counter: "is turned off. It keeps its last value, and nothing changes it.",
  rule: "is turned off. It doesn't run.",
  league: "is turned off. It counts nothing new and isn't shown in a player's progress.",
  segment: "is turned off. No player is in it.",
  item: "is turned off. Nobody can get it or wear it. Players keep what they have.",
  product: "is turned off. A purchase at the store still counts and gives, so take it out of the store too.",
  group: "is turned off. What players had chosen or were given in it is deleted.",
  room: "is turned off. Nobody can start a match with it. Matches that run go on.",
  ladder: "is turned off. Matches change no rating. Players keep what they have.",
  tournament: "is turned off. It opens no new edition. One that runs goes on.",
  template: "is turned off. Nothing new is sent with it.",
  experiment: "is stopped. Every player gets the usual value again. What it counted stays.",
  value: "is removed. A game that reads it uses its own default.",
};
export const turnedOff = (kind: TurnedOff["kind"], key: string): TurnedOff => ({ kind, key, reads: `The ${kind} \`${key}\` ${TURNED_OFF[kind]}` });

/**
 * Saves boards, streaks, currencies, goals, counters, rules and leagues: all of it, or none. Nothing is ever removed, except a value of live config. What is left out stays as it is,
 * or with `complete` is turned off. With `check` nothing is saved, and the answer says in plain words what each thing does.
 * `apps` are the other apps of the workspace that the setup names, with their names, and `pictures` the uploaded ones that it names and the app has: the caller asks D1.
 * Null is a copy of a setup, which is not checked.
 */
export function saveSetup(store: Store, sent: Setup, now: number, apps: Map<string, string> | null = new Map(), pictures: string[] | null = []): SetupAnswer {
  // Saves that are past their end go before saves can be on again, or they would be there for good.
  if (sent.saves && !sent.check) while (endSaves(store, now));
  const said = store.change(now, (): SetupAnswer => {
    const plan = planSetup(store, sent, apps, pictures);
    if ("refused" in plan) return plan;
    if (!sent.check) plan.write();
    return plan.answer;
  });
  endFriends(store, now); // The first piece of what was turned off, which is all of it in most apps. The alarm takes the rest.
  return said;
}

/** A group went off, so nobody keeps a city or a school for nothing: the alarm deletes the values piece by piece. */
const leaveGroups = (store: Store) => void store.all("UPDATE meta SET groups_left = 1");

/** What a save would do, and the writes that do it. It writes nothing itself. Call it only inside a transaction. */
export function planSetup(store: Store, sent: Setup, apps?: Map<string, string> | null, pictures: string[] | null = []): Refused | { answer: Planned; write: () => void } {
  const off: TurnedOff[] = [];
  let sentBoards = sent.boards ?? [];
  const named = new Set(sentBoards.map(({ key }) => key));
  if (sent.complete) {
    // The file says all of it, so a board in it is open unless it says otherwise, as `off` is false for the rest.
    sentBoards = sentBoards.map((board) => ({ ...board, archived: board.archived ?? false }));
    for (const { locked: _, ...board } of listBoards(store)) {
      if (named.has(board.key) || board.archived) continue;
      sentBoards.push({ ...board, archived: true });
      off.push(turnedOff("board", board.key));
    }
  }
  const boards = planBoards(store, sentBoards, pictures);
  if ("refused" in boards) return boards;
  const old = rulesOf(store);
  // Copies, because the store keeps the old ones.
  const after = { ...old, ...Object.fromEntries(LISTS.map((list) => [list, [...old[list]]])), parts: { ...old.parts }, boards: boards.after } as Whole;
  const results = Object.fromEntries(LISTS.map((list) => [list, []])) as unknown as Record<List, Saved[]>;
  const sentList = (list: List) => (list === "templates" ? sent.messages?.templates?.map(keptTemplate) : (sent as Record<string, unknown>)[list]) as (Record<string, unknown> & { key: string })[] | undefined;
  const writes: (() => void)[] = [];
  for (const list of LISTS) {
    const rules = after[list] as unknown as (Record<string, unknown> & { id: number; key: string })[];
    const items = sentList(list) ?? [];
    // A file that names no segments or no parts must not turn them off.
    if (sent.complete && !STAYS.includes(list) && ((list !== "segments" && !isPart(list)) || sentList(list))) {
      for (const [at, one] of rules.entries()) {
        if (one.off || items.some(({ key }) => key === one.key)) continue;
        const { id: _, ...settings } = one;
        const stopped = { off: true, ...(list === "counters" && { off_at: store.now() }) };
        rules[at] = { ...one, ...stopped };
        writes.push(() => saveRule(store, list, { ...settings, ...stopped } as unknown as StreakInput));
        if (list === "segments") writes.push(() => forgetSize(store, one.id));
        if (list === "groups") writes.push(() => leaveGroups(store));
        off.push(turnedOff(KIND[list], one.key));
      }
    }
    for (let item of items) {
      const at = rules.findIndex((one) => one.key === item.key);
      const before = rules[at];
      if (list === "counters") item = { ...item, public: isShown(item as unknown as CounterInput, before as unknown as Counter | undefined) };
      if (list === "streaks" || list === "goals") item = { ...item, ...marksOf(item as unknown as StreakInput | GoalInput, before as unknown as Goal | undefined) };
      if (list === "groups") item = { ...item, forget_days: daysOf(item as { forget_days?: number | null }, before as unknown as Group | undefined) };
      const fields = before ? Object.keys(item).filter((name) => JSON.stringify(item[name]) !== JSON.stringify(before[name])) : [];
      const fixed = list in HELD ? fields.filter((name) => !LIVE[list as HeldList].includes(name)) : [];
      if (foreign(item as Partial<Looks>, before as Partial<Looks> | undefined, pictures)) return { refused: "unknown_picture", [KIND[list]]: item.key };
      if (before && fixed.length && heldIn(store, list as HeldList, [before.id]).has(before.id)) return { refused: "setup_in_use", [KIND[list]]: item.key, fields: fixed };
      if (list === "counters") item = { ...item, ...clockOf(item as unknown as CounterInput, before as unknown as Counter | undefined, store.now()) };
      if (list === "groups" && item.forget_days && before) item = { ...item, forget_since: before.forget_days ? before.forget_since : Math.floor(store.now() / DAY) };
      // The game could send its action until now, so players may have made up what they have of it. The mark goes with the last of them.
      const was = before as Partial<Goal> | undefined;
      const faked = (list === "streaks" || list === "goals") && !item.unchecked && !!(was?.unchecked || was?.was_unchecked) && heldIn(store, list, [before!.id]).has(before!.id);
      if (faked) item = { ...item, was_unchecked: true };
      const marked = faked !== !!was?.was_unchecked;
      rules[before ? at : rules.length] = { ...item, id: before?.id ?? 0 };
      results[list].push({ key: item.key, result: !before ? "created" : fields.length ? "changed" : "same", reads: "" });
      if (!before || fields.length || marked) writes.push(() => saveRule(store, list, item as StreakInput));
      if (list === "goals" && item.steam && fields.includes("steam")) writes.push(() => sweepSteam(store)); // Who has it already gets it there too.
      if (before && fields.length && list === "segments") writes.push(() => forgetSize(store, before.id));
      if (before && !before.off && item.off && list === "groups") writes.push(() => leaveGroups(store));
    }
    if (rules.length > MOST[list]) return { refused: "too_many_rules" };
  }

  const settings: { name: PartSetting; changed: boolean }[] = [];
  for (const name of PART_SETTINGS) {
    const asked = (sent as Record<string, unknown>)[name];
    if (asked === undefined) continue;
    const before = old.parts[name] ?? null;
    // `false` is how a switch says off.
    const value = asked === null || asked === false ? null : ((settingOf(name)?.stored?.(asked, before, store.now()) ?? asked) as Parts[PartSetting]);
    const changed = JSON.stringify(value) !== JSON.stringify(before);
    if (value === null) delete after.parts[name];
    else Object.assign(after.parts, { [name]: value });
    if (changed) writes.push(() => savePart(store, name, value));
    settings.push({ name, changed });
  }

  const config = sent.config && planConfig(store, sent.config, !!sent.complete);
  if (config && "refused" in config) return config;
  if (config) {
    writes.push(...config.writes);
    off.push(...config.removed.map((key) => turnedOff("value", key)));
  }

  const has = (list: List, key: string) => after[list].some((one) => one.key === key);
  for (const goal of after.goals) {
    const { currencies, items } = namesIn(goal.gives);
    if (!currencies.every((key) => has("currencies", key))) return { refused: "unknown_currency", goal: goal.key };
    if (!items.every((key) => has("items", key))) return { refused: "unknown_item", goal: goal.key };
    if (!goal.after.every((key) => has("goals", key))) return { refused: "unknown_goal", goal: goal.key };
    // A goal that starts again is never done for good.
    if (goal.after.some((key) => after.goals.find((one) => one.key === key)!.resets !== "never")) return { refused: "after_resets", goal: goal.key };
    if (goal.freeze !== null && !has("streaks", goal.freeze)) return { refused: "unknown_streak", goal: goal.key };
  }
  const twice = (sent.goals ?? []).map(({ key }) => after.goals.find((one) => one.key === key)!).find(({ key, steam }) => steam?.some((name) => after.goals.some((other) => other.key !== key && other.steam?.includes(name))));
  if (twice) return { refused: "bad_request", goal: twice.key, issues: [{ field: "goals.steam", message: "Something else already unlocks this Steam achievement. Each one can be unlocked by one achievement or quest only." }] };
  if (circle(after.goals)) return { refused: "goals_in_a_circle" };
  let pays = paysFaked(after);
  if (pays) {
    // Perhaps only a mark that nobody needs any more is in the way.
    writes.push(...endMarks(store, after));
    pays = paysFaked(after);
  }
  if (pays) return { refused: "unchecked_pays", ...pays };
  // A copy of a setup was checked when it was saved, and may keep prizes of a currency that is off since.
  const unpaid = apps !== null && unpayable(boards.pays, after);
  if (unpaid) return unpaid;
  // The same save may turn teams on. What was made before they went off can still be saved.
  const size = sent.teams === undefined ? teamSize(store) : (sent.teams?.size ?? 0);
  const forTeam = (sent.goals ?? []).find((goal) => goal.for === "team" && old.goals.find(({ key }) => key === goal.key)?.for !== "team");
  const alone = apps !== null && teamless(size, boards.teams.length ? { board: boards.teams[0] } : forTeam && { goal: forTeam.key });
  if (alone) return alone;
  // As the setup will be after the save: a rule may name what the same save makes.
  for (const rule of after.rules) {
    const name = namesOf(rule).find((name) => !known(after, name));
    if (name !== undefined) return { refused: "unknown_name", rule: rule.key, name };
  }
  // Every segment, because a counter that it names can become one for everyone in the same save.
  for (const segment of after.segments) {
    const names = sidesOf(segment.when).filter((side) => typeof side === "string");
    const other = names.find((name) => notOfPlayer(after, name));
    if (other !== undefined) return { refused: "not_for_segments", segment: segment.key, name: other };
    const name = names.find((name) => !known(after, name));
    if (name !== undefined) return { refused: "unknown_name", segment: segment.key, name };
  }
  for (const { key, for: by } of (config && config.after) || []) {
    const lost = by?.find(({ segment }) => !has("segments", segment));
    if (lost) return { refused: "unknown_name", value: key, name: `segment.${lost.segment}` };
  }
  const listening = after.rules.filter(({ off }) => !off).map(({ on }) => on);
  if (listening.some((action) => listening.filter((on) => on === action).length > MOST_RUNS)) return { refused: "too_many_rules" };
  // Only apps of this workspace: worker/studio.ts. One that was named before was checked then, and each delivery asks again. So an app that is deleted stops no save.
  const studio = studioFrom(store);
  if (apps) {
    const before = appsNamed({ rules: old.rules, studio_from: studio });
    const unknown = (app: string) => !apps.has(app) && !before.includes(app);
    for (const rule of sent.rules ?? []) {
      const app = appsNamed({ rules: [rule] }).find(unknown);
      if (app !== undefined) return { refused: "unknown_app", rule: rule.key, app };
    }
    const app = (sent.studio_from ?? []).find(unknown);
    if (app !== undefined) return { refused: "unknown_app", app };
  }

  const parts = checkParts(store, sent, after, store.now(), apps === null);
  if ("refused" in parts) return parts;
  writes.push(...parts.writes);
  off.push(...parts.turned_off);

  // The words come last: those of a goal name its streak.
  for (const one of results.streaks) one.reads = streakInWords(after.streaks.find(({ key }) => key === one.key)!);
  for (const one of results.currencies) one.reads = currencyInWords(after.currencies.find(({ key }) => key === one.key)!);
  for (const one of results.goals) one.reads = goalInWords(after.goals.find(({ key }) => key === one.key)!, after.streaks);
  for (const one of results.counters) one.reads = counterInWords(after.counters.find(({ key }) => key === one.key)!);
  for (const one of results.rules) one.reads = ruleInWords(after.rules.find(({ key }) => key === one.key)!, after.counters, apps, after.currencies, after.segments, after.items);
  for (const one of results.segments) one.reads = segmentInWords(after.segments.find(({ key }) => key === one.key)!, after.counters);
  for (const one of results.leagues) one.reads = leagueInWords(after.leagues.find(({ key }) => key === one.key)!);
  for (const list of Object.keys(PART_LISTS) as PartList[]) {
    const words = results[list].length ? (lives().find(({ words }) => words?.[list])?.words![list] as ((one: Listed, after: Whole) => string) | undefined) : undefined;
    for (const one of results[list]) one.reads = words?.(after[list].find(({ key }) => key === one.key)!, after) ?? "";
  }

  const days = sent.guest_days;
  const changed = days !== undefined && days !== guestDays(store);
  if (changed) writes.push(() => store.all("UPDATE meta SET guest_days = ?", days));
  const drawn = sent.daily_draw_size;
  const redrawn = drawn !== undefined && drawn !== drawSize(store);
  if (redrawn) writes.push(() => store.all("UPDATE meta SET daily_draw_size = ?", drawn));
  const old_times = timesOf(store);
  const times = TIME_NAMES.flatMap((name) => (sent[name] === undefined ? [] : [{ name, days: sent[name], is: sent[name] !== old_times[name] }]));
  for (const { name, days, is } of times) if (is) writes.push(() => store.all(`UPDATE meta SET ${name} = ?`, days));
  // A message has its end from the day it was sent. Fewer days count for those that are there too. More days do not: their players read the old number.
  if (sent.feedback_days !== undefined) writes.push(() => store.all("UPDATE feedback SET ends = sent + ?1 WHERE ends > sent + ?1", sent.feedback_days! * DAY));
  // Left out, the switch stays, also with `complete`: a file without it must not delete every name.
  const names = sent.names === undefined ? undefined : !!sent.names;
  const old_names = nameSettings(store);
  const new_names = typeof sent.names === "object" ? { ...old_names, ...sent.names } : old_names; // What is left out stays, also while names are off.
  const renamed = JSON.stringify(new_names) !== JSON.stringify(old_names);
  const turned = renamed || (names !== undefined && names !== namesOn(store));
  if (renamed) writes.push(() => store.all("UPDATE meta SET names_json = ?", JSON.stringify(new_names)));
  if (turned) {
    writes.push(() => store.all("UPDATE meta SET names = ?", Number(names)));
    // Off means that no name is kept. A stop stays. However many there are, they go in this one change: a game with 100,000 names writes as many rows, which is the day of a free copy.
    if (!names)
      writes.push(() =>
        store.taking(() => {
          store.all(`UPDATE player SET ${NO_NAME}, ${NOT_RESERVED}, name_changed = NULL, name_free = 0, name_day = NULL, name_tries = 0
            WHERE name IS NOT NULL OR name_was IS NOT NULL OR name_changed IS NOT NULL OR name_free <> 0 OR name_day IS NOT NULL OR name_reported <> 0`);
          store.all(`UPDATE team SET ${NO_NAME} WHERE name IS NOT NULL`);
          store.all("DELETE FROM name_check");
          store.all("UPDATE meta SET checked_player = NULL, checked_team = NULL");
        }),
      );
  }
  const old_checks = checksOf(store);
  const checks = { ...old_checks, ...sent.checks };
  const checked = JSON.stringify(checks) !== JSON.stringify(old_checks);
  if (checked) {
    writes.push(() => store.all("UPDATE meta SET check_names = ?, check_feedback = ?, check_calls = ?, check_country = ?, check_unseen = ?", Number(checks.names), Number(checks.feedback), Number(checks.calls), Number(checks.country), Number(checks.unseen)));
    if (old_checks.names && !checks.names) writes.push(() => endChecks(store)); // After the names went off, if they did in this save.
    if (!checks.names || !checks.country) writes.push(() => forgetCountries(store));
    if (old_checks.feedback && !checks.feedback) writes.push(() => endFeedbackCheck(store));
  }
  const old_words = ownWording(store);
  const words = ownAfter(old_words, sent.check_config);
  const reworded = APP_PARTS.filter((part) => sent.check_config?.[part] !== undefined).map((part) => ({ key: part, ...said(JSON.stringify(words[part]) !== JSON.stringify(old_words[part]), wordingInWords(part, words, checks)) }));
  if (reworded.some(({ result }) => result === "changed")) writes.push(() => saveWording(store, words));
  const shows = sent.show_platforms;
  const shown = shows !== undefined && shows !== platformsShown(store);
  if (shown) writes.push(() => store.all("UPDATE meta SET show_platforms = ?", Number(shows)));
  // Off takes no new message. Those that are there stay to their end date, and the player can still list and delete them.
  const listens = sent.feedback;
  const opened = listens !== undefined && listens !== feedbackOn(store);
  if (opened) writes.push(() => store.all("UPDATE meta SET feedback = ?", Number(listens)));
  const mode = sent.friends;
  if (mode !== undefined && mustWait(store, mode)) return { refused: "friends_ending" };
  const befriended = mode !== undefined && mode !== friendsMode(store);
  if (befriended) writes.push(() => setFriends(store, mode));
  // Only among friends, so it cannot be on without them, and goes off with them.
  const befriends = mode === undefined ? friendsMode(store) : mode;
  if (sent.online && !befriends) return { refused: "friends_off" };
  const seen = sent.online ?? (befriends ? undefined : onlineOn(store) ? false : undefined);
  const sees = seen !== undefined && seen !== onlineOn(store);
  if (sees) writes.push(() => setOnline(store, seen));
  // A page that asks for a yes has to say who asks, so unique visitors need the address of the notice, and it cannot go while they are on.
  const notice = sent.privacy_url === undefined ? noticeAt(store) : sent.privacy_url;
  const visitors = sent.unique_visitors ?? countsVisitors(store);
  // The same for a code by email and the sign-in page: a player types an address there.
  const signs = signInAfter(signInNow(store), sent.sign_in);
  if ((visitors || signs.email || signs.page) && !notice) return { refused: "privacy_link_missing" };
  const missing = pageMisses(signs);
  if (missing.length) return { refused: "sign_in_page_incomplete", fields: missing };
  const signed = signInChanges(signInNow(store), sent.sign_in);
  if (signed) writes.push(() => saveSignIn(store, signs));
  const readdressed = notice !== noticeAt(store);
  const recounted = visitors !== countsVisitors(store);
  if (readdressed) writes.push(() => store.all("UPDATE meta SET privacy_url = ?", notice));
  if (recounted) writes.push(() => store.all("UPDATE meta SET unique_visitors = ?", Number(visitors)));
  const needs = needsOf(turnsOn(sent, readSetup(store)), store.origin);
  // Off takes no new save. Those that are there go 30 days later, and until then the player can still read and delete them.
  const saves = sent.saves;
  const stored = savesOf(store);
  const kept = saves === undefined || (saves ? saves.from === stored.from && saves.room_mb === stored.room_mb : !stored.from);
  if (!kept) writes.push(() => setSaves(store, saves!, store.now()));
  const resized = size !== teamSize(store);
  if (resized) writes.push(() => store.all("UPDATE meta SET team_size = ?", size));
  // With `complete`, a file that names no app takes actions from none.
  const { streaks, currencies, goals, counters, rules, leagues, segments, ...news } = results;
  const lists = { streaks, currencies, goals, counters, rules, leagues };
  const from = sent.studio_from ?? (sent.complete ? [] : undefined);
  const moved = from !== undefined && JSON.stringify(from) !== JSON.stringify(studio);
  if (moved) writes.push(() => store.all("UPDATE meta SET studio_from = ?", JSON.stringify(from)));
  return {
    answer: {
      ...(sent.complete && { turned_off: off }), // First, so that it is read first.
      saved: !sent.check,
      ...(needs.length && { needs }), // What the features need that this save turns on: worker/consent.ts.
      boards: sent.complete ? boards.boards.filter(({ key }) => named.has(key)) : boards.boards,
      ...lists,
      ...(sent.segments && { segments }),
      ...Object.fromEntries(Object.entries(news).filter(([list]) => sentList(list as PartList))),
      ...(parts.experiments && { experiments: parts.experiments }),
      ...Object.fromEntries(settings.map(({ name, changed }) => [name, said(changed, settingOf(name)?.words(after.parts[name] ?? null, after) ?? "")])),
      ...(config && { config: config.config }),
      ...(days !== undefined && { guest_days: said(changed, guestInWords(days)) }),
      ...(drawn !== undefined && { daily_draw_size: said(redrawn, drawInWords(drawn)) }),
      ...Object.fromEntries(times.map(({ name, days, is }) => [name, said(is, TIME_WORDS[name](days))])),
      ...(names !== undefined && { names: said(turned, namesInWords(names ? new_names : null)) }),
      ...(Object.values(sent.checks ?? {}).some((is) => is !== undefined) && { checks: said(checked, checksInWords(sent.checks!)) }),
      ...(reworded.length && { check_config: reworded }),
      ...(shows !== undefined && { show_platforms: said(shown, shows ? "Players can see on which platforms the game is opened, in percent." : "Players cannot see on which platforms the game is opened.") }),
      ...(listens !== undefined && { feedback: said(opened, feedbackInWords(listens)) }),
      ...(mode !== undefined && { friends: said(befriended, friendsInWords(mode)) }),
      ...(seen !== undefined && { online: said(sees, onlineInWords(seen)) }),
      ...(saves !== undefined && { saves: said(!kept, savesInWords(saves, stored.ends ?? (stored.bytes ? store.now() + SAVES_OFF_DAYS * DAY : null))) }),
      ...(sent.teams !== undefined && { teams: said(resized, teamsInWords(size)) }),
      ...(sent.privacy_url !== undefined && { privacy_url: said(readdressed, notice ? `The page of a board and a score card link to your privacy notice at ${notice}.` : "No page links to a privacy notice of this app.") }),
      ...(sent.unique_visitors !== undefined && { unique_visitors: said(recounted, visitorsInWords(visitors)) }),
      ...(sent.sign_in !== undefined && { sign_in: said(signed, signInInWords(signs)) }),
      ...((sent.studio_from !== undefined || moved) && { studio_from: said(moved, studioInWords(from!, apps)) }),
    },
    write: () => {
      boards.write();
      for (const write of writes) write();
    },
  };
}

/* ---- In plain sentences, so that a person can tell whether it is what they wanted ---- */

const span = (minutes: number) => (minutes % 60 ? many(minutes, "minute") : many(minutes / 60, "hour"));
const visitorsInWords = (on: boolean) =>
  on ? "Your web game can count unique visitors. Nothing is counted until the game asks its players and one says yes. In a frame, as on a game portal, it counts nobody." : "Unique visitors aren't counted. Set `UNIQUE` to `false` in your game too, so that browsers forget the day.";
/** For what resets by UTC. */
const EACH = { day: "every day", week: "every Monday", month: "on the first day of every month" };
const OFF = "It's off: it counts nothing new and isn't shown in a player's progress.";

export function leagueInWords(one: LeagueInput) {
  const { on: action, tiers, size, up, down, off, public: open } = one;
  const moves =
    tiers.length < 2
      ? "It has one tier, so nobody moves up or down."
      : `The tiers, from lowest to highest, are ${listed(tiers)}. A player's place in their group decides their tier for the next week they play: the top ${up} go up${
          down ? ` and the bottom ${down} go down` : ", and nobody goes down"
        }. In a group of fewer than 15, up to a third of the players move each way. Players with the same score share a place. A player who skips a week keeps their tier. You get a \`league.moved\` webhook.`;
  return [
    `A week starts on Monday at 00:00 UTC. A player's first \`${action}\` of the week puts them in a group of up to ${size} players from their tier.`,
    `Their score is how many times they do \`${action}\` that week. An action with an \`amount\` counts that many times.`,
    moves,
    open ? "It's public: on a web page, a player with a player token sees the handles, `look` and scores in their group. Your own player ids are left out." : "Only your server can read a group.",
    ...looksInWords(one),
    off ? OFF : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function counterInWords(one: CounterInput) {
  const { for: whose, start, least, most, refill, resets, secret, public: open, off } = one;
  const n = (value: number) => value.toLocaleString("en-US");
  const every = refill && (refill.every_seconds % 3600 ? (refill.every_seconds % 60 ? many(refill.every_seconds, "second") : many(refill.every_seconds / 60, "minute")) : many(refill.every_seconds / 3600, "hour"));
  return [
    `A whole number ${whose === "everyone" ? "that all players share" : "for each player"}. It starts at ${n(start)} and ${
      most === FAR ? `never goes below ${n(least)}` : `can go from ${n(least)} to ${n(most)}`
    }.`,
    !refill
      ? ""
      : refill.amount > 0
        ? `It gains ${n(refill.amount)} every ${every} until it's full. The clock starts ${start === most ? "when something is taken from a full counter" : "at its first change, and until then it keeps its starting value"}.`
        : `It loses ${n(-refill.amount)} every ${every} until it reaches ${n(least)}. The clock starts ${start === least ? `when it goes above ${n(least)}` : "at its first change, and until then it keeps its starting value"}.`,
    resets === "never" ? "" : `It resets to ${n(start)} ${EACH[resets]} at 00:00 UTC.`,
    "Only a rule or your server can change it.",
    secret ? "It isn't shown on a player's own page." : "",
    open ? "It's public: anyone with a public key of the app can read it." : "",
    ...looksInWords(one),
    off ? "It's off: it keeps its last value, nothing changes it, and it isn't shown in a player's progress." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const COMPARED = { "=": "is", "!=": "is not", "<": "is less than", "<=": "is at most", ">": "is more than", ">=": "is at least" };
const TIMES = { always: "", day: "It does this no more than once a day for each player, and a day starts at 00:00 UTC.", week: "It does this no more than once a week for each player, and a week starts on Monday at 00:00 UTC.", ever: "It does this only once for each player, ever." };

/** Another app, by its name when the caller knows it. */
const appInWords = (id: string, apps?: Map<string, string> | null) => `the app \`${apps?.get(id) ?? id}\``;

export const teamsInWords = (size: number) =>
  size
    ? `Your server can make teams of up to ${size} players, and a player is in one team at a time. A team that is already larger keeps its members. A board counts for teams with \`teams: true\`, and so does an achievement or a quest with \`for: "team"\`.`
    : "Teams are off: nothing counts for a team, and no team can be created or joined. Existing teams and their scores are kept until your server deletes them.";

export const studioInWords = (from: string[], apps?: Map<string, string> | null) =>
  from.length
    ? `It takes actions from ${listed(from.map((id) => appInWords(id, apps)))}, but only for players who said yes in both apps.`
    : "It doesn't take actions from any other app.";

type Off = { key: string; off: boolean };
const n = (value: number) => value.toLocaleString("en-US");

/** A condition as a part of a sentence. */
function conditionInWords(when: Condition, counters: CounterInput[], segments: Off[] = []) {
  const offCounter = (key: string) => counters.some((one) => one.key === key && one.off);
  const side = (value: Side) => {
    if (typeof value === "number") return n(value);
    if (value === "amount") return "the action's `amount`";
    if (value in OF_PLAYER) return OF_PLAYER[value]!;
    const [kind, key] = value.split(".") as [string, string];
    if (kind === "counter") {
      const shared = counters.some((one) => one.key === key && one.for === "everyone");
      return `the counter \`${key}\`${offCounter(key) ? " (it's off and keeps its last value)" : shared ? " (shared by all players)" : ""}`;
    }
    const names = { balance: "the balance of", level: "the level in", streak: "the current length of the streak", goal: "the level of the achievement or quest", tier: "the tier in the league", rating: "the rating on the ladder", segment: "whether the player is in (1 or 0) the segment" };
    return `${names[kind as keyof typeof names]} \`${key}\``;
  };
  // Brackets around a part that has parts of its own, so that "and" and "or" cannot be read two ways.
  const words = (one: Condition, inner: boolean): string => {
    if (Array.isArray(one)) return yesOrNo(one, segments) ?? `${side(one[0])} ${COMPARED[one[1]]} ${side(one[2])}`;
    if ("not" in one) return `it's not true that ${words(one.not, true)}`;
    const [parts, and] = "all" in one ? [one.all, " and "] : [one.any, " or "];
    const said = parts.map((part) => words(part, parts.length > 1)).join(and);
    return inner && parts.length > 1 ? `(${said})` : said;
  };
  return words(when, false);
}

/** The names that only a segment has. */
const OF_PLAYER: Record<string, string> = {
  "player.days_away": "the number of days since the player's last event",
  "player.days_known": "the number of days since the player's first event",
  "player.guest": "whether the player is a guest (1 or 0)",
};
/** A name that is 1 or 0, compared with one of them, reads as yes or no. */
function yesOrNo([left, how, right]: [Side, keyof typeof COMPARED, Side], segments: Off[]) {
  const segment = typeof left === "string" && left.startsWith("segment.") ? left.slice("segment.".length) : null;
  if ((segment === null && left !== "player.guest") || (how !== "=" && how !== "!=") || (right !== 0 && right !== 1)) return null;
  const is = (how === "=") === (right === 1) ? "is" : "is not";
  if (segment === null) return `the player ${is} a guest`;
  return `the player ${is} in the segment \`${segment}\`${segments.some((one) => one.key === segment && one.off) ? " (it's off, so nobody is in it)" : ""}`;
}

export const segmentInWords = ({ when, off }: SegmentInput, counters: CounterInput[] = []) =>
  `A player is in this segment if ${conditionInWords(when, counters)}.${off ? " It's off, so nobody is in it." : ""}`;

export function ruleInWords({ on: action, when, once, do: effects, trial, off }: RuleInput, counters: CounterInput[] = [], apps?: Map<string, string> | null, currencies: CurrencyInput[] = [], segments: Off[] = [], items: Off[] = []) {
  const offCounter = (key: string) => counters.some((one) => one.key === key && one.off);
  const amount = (value: Effect["amount"]) => (value === "amount" ? "the action's `amount`" : n(value!));
  const does = ({ add, set, to, act, tell, points, item, message, app, amount: by }: Effect) => {
    const off = offCounter((add ?? set)!) || currencies.some((one) => one.key === points && one.off) || items.some((one) => one.key === item && one.off);
    const nothing = off ? " (it's off, so nothing changes)" : "";
    if (add !== undefined) return (typeof by === "number" && by < 0 ? `takes ${n(-by)} from` : `adds ${amount(by)} to`) + ` the counter \`${add}\`${nothing}`;
    if (set !== undefined) return `sets the counter \`${set}\` to ${n(to!)}${nothing}`;
    if (app !== undefined) return `counts \`${act}\` with an amount of ${amount(by)} in ${appInWords(app, apps)}`;
    if (act !== undefined) return `counts \`${act}\` with an amount of ${amount(by)}`;
    if (points !== undefined) {
      return ((by as number) < 0 ? `takes ${many(-(by as number), "point")} of \`${points}\` (or what's left, if that's less)` : `gives ${many(by as number, "point")} of \`${points}\``) + nothing;
    }
    if (item !== undefined) return `gives ${n(by as number)} \`${item}\`${nothing}`;
    if (message !== undefined) return `sends the player the text \`${message}\``;
    return `sends your server \`${tell}\` in a \`rule.tell\` webhook`;
  };
  return [
    // One sentence with all of it: what starts the rule, when it runs and what it does.
    `On each \`${action}\`${when ? `, if ${conditionInWords(when, counters, segments)}` : ""}, it ${listed(effects.map(does))}.`,
    TIMES[once],
    effects.some((one) => one.act !== undefined && one.app === undefined) ? "An action that it counts doesn't trigger other rules." : "",
    effects.some((one) => one.app !== undefined) ? "The other app counts it only for players who said yes in both apps, and only if that app takes actions from this one." : "",
    trial ? "It's on trial: it does none of this yet, and `GET /v1/trials` counts how often it would have." : "",
    off ? "It's off, so it doesn't run." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const drawInWords = (size: number) => `Each day at 00:00 UTC, every player gets the same ${size === 1 ? "quest" : `${size} quests`} from those with \`daily_draw\`. With fewer in the list, all of them are on.`;
/** For a streak or an achievement that a game without a server may move. */
const gameInWords = (one: { unchecked?: boolean; was_unchecked?: true }) =>
  one.unchecked
    ? "The game itself can send this action, so players can fake it. It says `unchecked` in every response, and it can't give points or start anything that is checked."
    : one.was_unchecked
      ? "The game can't send this action anymore, but some of what players have here came from the game. So it still says `unchecked`."
      : "";
export const guestInWords = (days: number) => `A guest is deleted after ${many(days, "day")} without an event or a change of look.`;
export const TIME_WORDS: Record<Time, (days: number) => string> = {
  quiet_days: (days) => `An inactive player is deleted with all their data after ${many(days, "day")}. A guest is never kept longer than that.`,
  feedback_days: (days) => `A message from a player is deleted ${many(days, "day")} after it was sent. Fewer days also apply to the messages you already have.`,
  ledger_days: (days) => `A line in the history of a player's points and items is deleted after ${many(days, "day")}, and so are the daily totals of each currency. Balances and items stay.`,
  log_days: (days) => `An event leaves the log after ${many(days, "day")}. What it counted stays.`,
};
const SAME_NAME: Record<NameSettings["number"], string> = {
  shared: "When several players have the same name, the first one shows without a number and the others with one, such as Ann#7310.",
  always: "Every name shows with a number, such as Ann#7310.",
  never: "Two players cannot have the same name. The second one is refused.",
};
const WHO_NAMES: Record<NameSettings["from"], string> = {
  server: "Your server can send a public `name` for a player.",
  signed_in: "Players who signed in choose their public name in the game. A guest has to sign in first. Your server can set one too, but not with an event.",
  everyone: "Every player chooses their public name in the game, also a guest. Your server can set one too, but not with an event.",
};
const NAME_CHARACTERS: Record<NameSettings["characters"], string> = {
  plain: "It can have letters of any language, digits and `_`.",
  marks: "It can have letters of any language, digits, `_`, `-` and `'`.",
  english: "It can have only the letters A to Z, digits and `_`, so a name such as Zoë is refused.",
};
const changeInWords = (days: number | null) =>
  days === null ? "A player can change it once, and then never again." : days === 0 ? "A player can change it at any time." : `The first change is free. After that a player waits ${many(days, "day")} for each change.`;
export const namesInWords = (settings: NameSettings | null) =>
  settings
    ? `${WHO_NAMES[settings.from]} Anyone who can see a public board can read it. ${SAME_NAME[settings.number]} A name has up to ${settings.longest} characters and ${settings.spaces ? "can" : "cannot"} have spaces. ${NAME_CHARACTERS[settings.characters]}${settings.from === "server" ? "" : ` ${changeInWords(settings.change_days)}`}${settings.unblock.length ? ` ${many(new Set(settings.unblock).size, "word")} of the default blocked names ${new Set(settings.unblock).size === 1 ? "is" : "are"} taken out, so names can have ${new Set(settings.unblock).size === 1 ? "it" : "them"}.` : ""} Don't use names in games made for children.`
    : "Players have no names here. Turning names off deletes every stored name. Don't use names in games made for children.";
const CHECK_WORDS = {
  names: (on: boolean) => on
    ? "A new name of a player or a team waits until an AI model at Cloudflare has looked at it. Until then everybody sees the old name. Cloudflare gets the text of the name and no player ID, and it can do that outside the EU. Names that are already here are not checked by this. Not for games made for children."
    : "No AI model looks at names. Names that were waiting are shown, and refused names stay refused for up to 30 days.",
  feedback: (on: boolean) => on
    ? "An AI model at Cloudflare looks at each new message from a player and marks it when it looks rude or like spam. It deletes nothing, and you can still read every message. Cloudflare gets the text and no player ID, and it can do that outside the EU. Not for games made for children."
    : "No AI model looks at messages from players, and marks that were there are gone.",
  calls: (on: boolean) => on
    ? "Your server can send a text or a picture to `POST /v1/check`, and an AI model at Cloudflare looks at it. ScoreRoost doesn't store it. Cloudflare can do that outside the EU. The answer can be wrong, so a person decides. Not for games made for children."
    : "`POST /v1/check` is off.",
  country: (on: boolean) => on
    ? "The check of names also asks what a name says to people in the player's country. Cloudflare gets the name of the country beside the name, and it's deleted after the check. It works only while the check of names is on. In our own test it caught only a few more local swear words, for about twice the cost. Not for games made for children."
    : "The check of names doesn't use the player's country, and no country is stored beside a name.",
  unseen: (on: boolean) => on
    ? "When the model can't answer, a new name shows after the word check alone and is checked later. So a bad name can be public until then. It works only while the check of names is on."
    : `While the check of names is on, a new name stays hidden until the model has looked at it. If that takes longer than ${REFUSED_NAME_DAYS} days, the name is dropped, and the player can send it again.`,
};
/** One sentence or a few for each switch that a save names. */
export const checksInWords = (sent: NonNullable<s.Setup["checks"]>) => (Object.keys(CHECK_WORDS) as (keyof typeof CHECK_WORDS)[]).flatMap((name) => (sent[name] === undefined ? [] : [CHECK_WORDS[name](sent[name])])).join(" ");
const WORDED = {
  names: ["The AI check of names", "names"],
  messages: ["The AI check of feedback", "feedback"],
  texts: ["The AI check of texts from your server", "calls"],
  pictures: ["The AI check of pictures from your server", "calls"],
} as const satisfies Record<AppPart, [string, keyof ReturnType<typeof checksOf>]>;
/** With the numbers and never with the words: whoever sent them knows them. */
function wordingInWords(part: AppPart, own: OwnWords, checks: ReturnType<typeof checksOf>) {
  const [name, on] = WORDED[part];
  const fields = Object.keys(own[part] ?? {});
  const now = wordsFor(part, own[part]);
  const from = "mark_from" in now ? `It marks a message from ${now.mark_from}.` : `\`unsure\` starts at ${now.unsure_from}, and \`refuse\` at ${now.refuse_from}.`;
  return [
    fields.length ? `${name} uses your own ${listed(fields.map((field) => `\`${field}\``), "and")}, and our wording for the rest. ${from} Nobody tested yours, so try it before you rely on it. A person still decides.` : `${name} uses our wording.`,
    ...(checks[on] ? ["It counts for what is checked from now on."] : ["This check is off, so the wording does nothing until it is on."]),
  ].join(" ");
}
export const feedbackInWords = (on: boolean) =>
  on
    ? "Players can send you short messages from the game. You read them on the app's Feedback page. Show players what happens to a message before they send it. Not for games made for children."
    : "Players can't send you new messages. Messages you already have stay until their end date, and players can still see and delete their own.";

export const friendsInWords = (mode: FriendsMode) =>
  mode === null
    ? "Players can't have friends or followers. Every friend, follower, request and block is removed, and turning friends on again brings none of them back."
    : `${
        mode === "codes"
          ? "Players can become friends with a code: one gives it to the other, who types it in. Nobody can send a request or follow anyone, and open requests and followers are removed."
          : "Players can become friends with a code, or by a request that the other accepts. They can also follow each other. Requests and followers are off for each player until that player turns them on."
      } The game can show a leaderboard of a player's friends. Players can remove or block anyone. Not for games made for children.`;

export const onlineInWords = (on: boolean) =>
  on
    ? `Friends can see who of them is online. It's off for each player until that player turns it on, and both friends have to. It can lag by up to ${ONLINE.late} seconds, and nobody keeps a record of when somebody was online. Not for games made for children.`
    : "Nobody can see who is online. Open connections are closed. If you turn it on again, each player has to turn it on again too.";

/** `ends`: when the saves that are left go, while they are off. */
export const savesInWords = (saves: { from: "server" | "game"; room_mb: number } | null, ends: number | null) =>
  saves
    ? `${saves.from === "game" ? "The game itself and your server" : "Only your server"} can save a player's progress, in up to 5 slots of 64 KB. All saves together can take up ${saves.room_mb} MB. ScoreRoost cannot see what is in a save, so never put personal data in one. Not for games made for children.`
    : `Nobody can save. Players and your server can still read and delete the saves that are left.${ends === null ? " There are none now." : ` The rest are deleted from ${iso(ends).slice(0, 10)} on, unless you turn saves on again before that day.`}`;

/** For the page of the setup. While saves are off, only when some are left. */
function savesForPage(store: Store): Rewards["saves"] {
  const { from, room_mb, bytes, guest_bytes, ends } = savesOf(store);
  return from || bytes ? { from, room_mb, bytes, guest_bytes, ends_at: iso(ends) } : null;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function streakInWords(streak: StreakInput) {
  const { every, freezes, days_off } = streak;
  const most = Math.max(freezes.start, freezes.max);
  return [
    `A ${every} counts when the player does \`${streak.on}\` in it. The streak is the number of counted ${every}s in a row.`,
    `A ${every} starts ${every === "week" ? "on Monday " : ""}${streak.day_starts ? `${span(streak.day_starts)} after midnight` : "at midnight"} in the player's time zone.`,
    most
      ? `A player starts with ${many(freezes.start, "freeze")} and can hold up to ${most}. A missed ${every} uses one automatically. With no freeze left, the streak resets and starts from 1 again.`
      : `After a missed ${every}, the streak resets and starts from 1 again.`,
    days_off.length ? `${listed(days_off.map((day) => `${WEEKDAYS[day - 1]}s`))} are days off: missing one doesn't use a freeze or end the streak, and playing on one still counts.` : "",
    freezes.earn_every && most ? `A player earns one freeze for every ${many(freezes.earn_every, every)} in a streak.` : "",
    streak.warn_before ? `If the player still hasn't done it ${span(streak.warn_before)} before the next ${every}${days_off.length ? " that isn't a day off" : ""} ends, you get a \`streak.at_risk\` webhook.` : "",
    gameInWords(streak),
    ...looksInWords(streak),
    streak.off ? OFF : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function currencyInWords(one: CurrencyInput) {
  const { levels, earn, off, boost, most } = one;
  const steps = levels && "steps" in levels ? levels.steps.map((step) => step.toLocaleString("en-US")) : null;
  return [
    ...earn.map((one) =>
      [
        `Each \`${one.on}\` ${one.each < 0 ? "takes" : "gives"} ${many(Math.abs(one.each), "point")} times its \`amount\``,
        one.day_cap === null ? "" : `, up to ${one.day_cap.toLocaleString("en-US")} per UTC day`,
        one.wait_seconds ? `, at most once every ${many(one.wait_seconds, "second")}` : "",
        ".",
      ].join(""),
    ),
    earn.length ? "" : "Players don't earn this currency from actions. It comes from elsewhere, such as your server, an achievement, a rule or a gift code.",
    boost
      ? `From ${new Date(boost.starts).toISOString()} until ${new Date(boost.ends).toISOString()}, actions give ${boost.times} times as much, going by \`occurred_at\`. Any \`day_cap\` still applies to the boosted amount. Penalties aren't boosted, and neither is what achievements, quests, rules and your server give.`
      : "",
    most === null ? "" : `Gains stop at ${most.toLocaleString("en-US")}. A balance that's already higher is kept, but it can't grow.`,
    !levels
      ? "Your server can add points or spend them with `POST /v1/players/:id/points`. A balance never goes below 0."
      : [
          "Its points are XP. Your server can add them or take them away with `POST /v1/players/:id/points`, and the level follows.",
          "A balance never goes below 0. Reaching a level a second time doesn't send another `level.up`.",
          "steps" in levels
            ? `${steps!.length > 1 ? `Levels 2 to ${steps!.length + 1} start` : "Level 2 starts"} at ${listed(steps!)} points.`
            : `Level 2 needs ${many(levels.first, "point")}, and each level after that needs ${levels.growth ? `${levels.growth}% more than the one before` : `another ${levels.first.toLocaleString("en-US")}`}.`,
        ].join(" "),
    ...looksInWords(one),
    off ? OFF : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function goalInWords(goal: GoalInput, streaks: StreakInput[] = []) {
  const everyone = goal.for === "everyone";
  const who = { everyone: "All players together", team: "A team together", player: "A player" }[goal.for];
  const does = goal.levels
    ? `${who} ${everyone ? "level" : "levels"} up after doing \`${goal.steps[0]!.on}\` ${listed(goal.levels.map((level) => level.toLocaleString("en-US")))} times.`
    : `${who} ${everyone ? "complete" : "completes"} it by doing ${listed(goal.steps.map((step) => `\`${step.on}\` ${step.count === 1 ? "once" : `${step.count.toLocaleString("en-US")} times`}`))}.`;
  const streak = streaks.find(({ key }) => key === goal.freeze);
  const each = goal.levels ? "Each level" : "It";
  return [
    does,
    "An action with an `amount` counts that many times.",
    goal.resets === "never"
      ? ""
      : `It resets ${EACH[goal.resets]} at 00:00 UTC: the first action of a new ${goal.resets} counts from 0, and it can be completed again. Once a player has started a new ${goal.resets}, late actions from an earlier ${goal.resets} no longer count.`,
    goal.daily_draw ? "It's in the daily draw: it only counts on the days when it's drawn, and those are the same for every player." : "",
    goal.after.length ? `It only counts after ${listed(goal.after.map((key) => `\`${key}\``))}.` : "",
    goal.starts === null ? "" : `It counts from ${new Date(goal.starts).toISOString()}.`,
    goal.ends === null ? "" : `It stops counting at ${new Date(goal.ends).toISOString()}.`,
    goal.gives.length ? `${each} gives ${listed(goal.gives.map((give) => `${give.amount.toLocaleString("en-US")} \`${keyIn(give)}\``))}.` : "",
    goal.freeze === null ? "" : `${each} gives one freeze for the streak \`${goal.freeze}\`${streak && !Math.max(streak.freezes.start, streak.freezes.max) ? ", but that streak can't hold freezes" : ""}.`,
    everyone ? "Everyone who took part gets the achievement, and any reward, with their next event that has actions." : "",
    goal.for === "team" ? "Each member who has taken part since joining gets the achievement, and any reward, with their next event that has actions. A player without a team adds nothing." : "",
    goal.secret ? "Players don't see it until they have it." : "",
    gameInWords(goal),
    goal.steam ? `When the app is connected with Steam, a player who agreed also unlocks ${listed(goal.steam.map((name) => `\`${name}\``))} there. It stays unlocked on Steam.` : "",
    ...looksInWords(goal),
    goal.off ? OFF : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What was counted before a change says nothing about the segment as it is now. */
const forgetSize = (store: Store, segment: number) => void store.all("DELETE FROM segment_size WHERE segment = ?", segment);

/** Takes an uploaded picture off everything that shows it. The things stay as they are, with the default drawing or without a banner. */
export const dropPicture = (store: Store, id: string, now: number) =>
  store.change(now, () => {
    const without = <One extends Partial<Looks>>(one: One) => ({ ...one, ...(pictureIn(one.icon ?? null) === id && { icon: null }), ...(pictureIn(one.banner ?? null) === id && { banner: null }) });
    const shows = (one: Partial<Looks>) => picturesOn(one).some((named) => named.endsWith(` ${id}`));
    const rules = rulesOf(store);
    for (const list of LISTS) for (const { id: _, ...one } of rules[list]) if (shows(one as Partial<Looks>)) saveRule(store, list, without(one as Partial<Looks>) as typeof one);
    for (const { id: news, look } of newsLooks(store, now)) if (shows({ icon: look.icon, banner: look.picture })) setNewsLook(store, news, { ...look, icon: pictureIn(look.icon) === id ? null : look.icon, picture: pictureIn(look.picture) === id ? null : look.picture });
    for (const { settings, ...board } of store.all<BoardRow>("SELECT id, key, title, settings_json FROM board").map(readBoard))
      if (shows(settings)) store.all("UPDATE board SET settings_json = ? WHERE id = ?", JSON.stringify(without(settings)), board.id);
  });
