import { EMPTY_MADE_DAYS, LATE_DAYS } from "../end-dates";
import { type Looks, looksInWords, picturesOn } from "../looks";
import { needsOf, turnsOn } from "../consent";
import type { FeatureNeed } from "../contract";
import { PROOFS } from "../numbers";
import type { BoardInput, BoardSettings, Gift } from "../schemas";
import { hasPeriods, windowOf } from "./day";
import { formatScore } from "./format";
import { keyIn } from "./items";
import { type Whole, checkParts } from "./parts";
import type { Refusal } from "./score";
import { type Rules, rulesOf } from "./setup";
import { sweepSteam } from "./steam";
import type { Store } from "./store";
import { teamSize } from "./team";
import { keepSigningKey } from "./waiting";

export type Board = { id: number; key: string; title: string; settings: BoardSettings };

const MOST = 20; // Each board adds to the cost of an event.

/** What may change on a board in use. Left out of a save, each stays as it is: a new title must not make a board public or open it again. */
export const LIVE = ["list_from", "public", "page", "archived", "least", "most", "run_code", "least_seconds", "most_each_second", "shown", "prizes", "description", "icon", "banner", "steam", "unusual", "signed", "proof", "keep_periods"];

/** What a new board has where the save says nothing. */
const NEW_BOARD = {
  list_from: null, public: false, page: false, archived: false, least: null, most: null, run_code: false, least_seconds: null, most_each_second: null, unchecked: false, teams: false,
  shown: { as: "number", decimals: 0, unit: null }, prizes: [], description: null, icon: null, banner: null, steam: null, unusual: null, signed: false, proof: false, keep_periods: null,
} satisfies Partial<BoardSettings>;
/**
 * A board with every setting, as we keep it. What is left out stays as it is, or is that of a new board. Null takes a number or a picture away.
 * `unchecked`, `teams` and `creations` are not in LIVE, and left out they stay too: or a setup that does not name them could not be saved on a board with them.
 */
export const settled = (given: Omit<BoardInput, "key" | "title">, old?: BoardSettings): BoardSettings => {
  const { creations, ...all }: BoardSettings = { ...given, ...NEW_BOARD, ...old, ...JSON.parse(JSON.stringify(given)) }; // JSON leaves out what is undefined.
  return { ...all, ...(creations && { creations }) }; // Off is not written: most boards have no list for each creation.
};

export type Row = { id: number; key: string; title: string; settings_json: string };
export const read = (row: Row): Board => ({ id: row.id, key: row.key, title: row.title, settings: JSON.parse(row.settings_json) });

export function boardFor(store: Store, key: string): Board | null {
  const [row] = store.all<Row>("SELECT id, key, title, settings_json FROM board WHERE key = ?", key);
  return row ? read(row) : null;
}

/** Also when only hidden players are on it: their entries are in the pool below 0. And while a slot is left: window.ts. And while a score waits, which was sent under these rules: waiting.ts. */
const inUse = (store: Store, { id, settings }: Pick<Board, "id" | "settings">) =>
  store.all("SELECT 1 FROM entry WHERE board IN (?, ?) LIMIT 1", id, -id).length > 0 ||
  store.all("SELECT 1 FROM recent WHERE board = ? LIMIT 1", id).length > 0 ||
  (!!settings.unchecked && store.all("SELECT 1 FROM waiting_score WHERE board = ? AND ends > ? LIMIT 1", id, store.now()).length > 0);

/** Every board with all its settings, as `saveBoards` takes them. `locked` is ours: the board has entries. */
export const listBoards = (store: Store) =>
  store
    .all<Row>("SELECT id, key, title, settings_json FROM board ORDER BY id")
    .map(read)
    .map(({ id, key, title, settings }) => ({ key, title, ...settings, locked: inUse(store, { id, settings }) }));

/**
 * Creates boards, and changes the ones that exist. All of them, or none. The same boards twice change nothing.
 * A board with entries keeps its rules: other rules would have given other places. With `check` nothing is saved.
 * A setting that is left out gets its default, or stays as it is when it is one of LIVE. `pictures` are the uploaded ones that the boards name and the app has.
 */
export function saveBoards(store: Store, boards: BoardInput[], check: boolean, now: number, copied = false, pictures: string[] | null = copied ? null : []) {
  return store.change(now, (): (Refusal & { fields?: string[]; issues?: object[] }) | { saved: boolean; needs?: FeatureNeed[]; boards: Saved[] } => {
    const plan = planBoards(store, boards, pictures);
    if ("refused" in plan) return plan;
    // The boards of a copy come before its currencies, and were checked when they were saved.
    const unpaid = !copied && unpayable(plan.pays, rulesOf(store));
    if (unpaid) return unpaid;
    const alone = !copied && teamless(teamSize(store), plan.teams.length ? { board: plan.teams[0] } : undefined);
    if (alone) return alone;
    const parts = checkParts(store, { boards }, { ...rulesOf(store), boards: plan.after }, now, copied);
    if ("refused" in parts) return parts;
    const needs = needsOf(turnsOn({ boards }, { boards: listBoards(store) }), store.origin);
    if (!check) {
      plan.write();
      for (const write of parts.writes) write();
    }
    return { saved: !check, ...(needs.length && { needs }), boards: plan.boards };
  });
}

export type Saved = { key: string; result: "created" | "changed" | "same"; reads: string };
/** A currency or an item that a board's new prizes ask for. */
type Pays = { board: string; gift: Gift };

/** The refusal for the first board whose prizes ask for a currency or an item that is not there, or is off. False when all can be paid. */
export function unpayable(pays: Pays[], { currencies, items }: Pick<Rules, "currencies" | "items">) {
  const found = pays.find(({ gift }) => !("item" in gift ? items : currencies).some((one) => one.key === keyIn(gift) && !one.off));
  return !!found && { refused: "item" in found.gift ? ("unknown_item" as const) : ("unknown_currency" as const), board: found.board };
}

/** Whether a thing names an uploaded picture that is not this app's. One that it had before was checked then, also when its file is gone since. Null is a copy of a setup, which is not checked. */
export const foreign = (one: Partial<Looks>, old: Partial<Looks> | undefined, pictures: string[] | null) => !!pictures && picturesOn(one).some((named) => !pictures.includes(named) && !picturesOn(old ?? {}).includes(named));

/** What a save of these boards would do, and the writes that do it. It writes nothing itself. Call it only inside `store.change`. */
export function planBoards(store: Store, boards: BoardInput[], pictures: string[] | null): (Refusal & { fields?: string[]; issues?: object[] }) | { boards: Saved[]; after: Whole["boards"]; pays: Pays[]; teams: string[]; write: () => void } {
  const results: Saved[] = [];
  const pays: Pays[] = []; // Only of prizes that are new. A board that keeps its prizes saves again, also when their currency is off now.
  const teams: string[] = []; // The boards that have teams from now on. The caller knows whether the app has them.
  const writes: (() => void)[] = [];
  const saved = new Map<string, Whole["boards"][number]>();
  const added = new Set(boards.map(({ key }) => key));
  const total = store.all<{ key: string }>("SELECT key FROM board").reduce((all, { key }) => all.add(key), added).size;
  if (total > MOST) return { refused: "too_many_boards" };
  for (const { key, title, ...given } of boards) {
    const old = boardFor(store, key);
    const settings = settled(given, old?.settings);
    if (foreign(settings, old?.settings, pictures)) return { refused: "unknown_picture", board: key };
    saved.set(key, { key, title, ...settings });
    const wrong = limits(settings);
    if (wrong) return { refused: "bad_request", board: key, issues: [{ field: `boards.${wrong.field}`, message: wrong.message }] };
    // By value: a list or an object is another one after each read.
    const fields = old ? (Object.keys({ ...old.settings, ...settings }) as (keyof BoardSettings)[]).filter((name) => JSON.stringify(settings[name]) !== JSON.stringify(old.settings[name])) : [];
    const fixed = fields.filter((name) => !LIVE.includes(name));
    if (old && fixed.length && inUse(store, old)) return { refused: "board_in_use", board: key, fields: fixed };
    results.push({ key, result: !old ? "created" : fields.length || old.title !== title ? "changed" : "same", reads: inWords(settings) });
    if (results.at(-1)!.result === "same") continue;
    if (!old || fields.includes("prizes")) pays.push(...settings.prizes.map((gift) => ({ board: key, gift })));
    if (settings.teams && !old?.settings.teams) teams.push(key);
    if (old && settings.steam && settings.steam !== old.settings.steam) writes.push(() => sweepSteam(store)); // What stands on it already goes there too.
    if (old?.settings.unusual && !settings.unusual) writes.push(() => void store.all("DELETE FROM unusual WHERE board = ?", old.id)); // The marks go with the setting.
    writes.push(() => void (store.takesScores = undefined));
    writes.push(() => store.usual.clear()); // Other rules, other numbers.
    writes.push(() => void (store.waiting = undefined)); // Scores on a closed board take no place: waiting.ts.
    writes.push(() =>
      store.all(
        "INSERT INTO board (key, title, settings_json) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET title = excluded.title, settings_json = excluded.settings_json",
        key,
        title,
        JSON.stringify(settings),
      ),
    );
  }
  // As the boards will be after the save, so that two of them can change places.
  const all = new Map(store.all<Row>("SELECT id, key, title, settings_json FROM board ORDER BY id").map(read).map(({ key, title, settings }) => [key, { key, title, ...settings }]));
  const atSteam = new Map([...all.values()].map(({ key, steam }) => [key, steam]));
  for (const { key, steam } of boards) if (steam !== undefined) atSteam.set(key, steam);
  const same = boards.find(({ key }) => atSteam.get(key) && [...atSteam].some(([other, id]) => other !== key && id === atSteam.get(key)));
  if (same) return { refused: "bad_request", board: same.key, issues: [{ field: "boards.steam", message: "Another board already sends its scores to this leaderboard at Steam. Each leaderboard takes one board." }] };
  for (const [key, one] of saved) all.set(key, one);
  return { boards: results, after: [...all.values()], pays, teams, write: () => (writes.forEach((write) => write()), keepSigningKey(store)) };
}

/** Why another part cannot use this board, or null: it is not there, is archived, holds a list for each creation, or belongs to a ladder. */
export function plainBoard({ boards, ladders }: Pick<Whole, "boards" | "ladders">, key: string): Refusal | null {
  const board = boards.find((one) => one.key === key);
  const because = !board ? "missing" : board.archived ? "archived" : board.creations ? "creations" : ladders.some((ladder) => ladder.board === key) ? "ladder" : null;
  return because && { refused: "wrong_board", board: key, because };
}

/** The refusal for the first board or goal that needs teams in an app without them. */
export const teamless = (size: number, needs: Partial<Record<"board" | "goal", string>> | undefined) => (needs && !size ? { refused: "teams_off" as const, ...needs } : null);

/** What a board with a list for each creation cannot have: each of these needs one list for all, or a period. */
const listsOnly = ["one_period", "segment", "prizes", "teams", "steam", "page", "keep_periods", "unusual", "proof"] as const;

/** What settings may not say together. Checked here, because a save may name only one of them. */
function limits(board: BoardSettings) {
  const { least, most, run_code, least_seconds, most_each_second, prizes, period, one_period, teams, mode } = board;
  const moves = !!windowOf(board);
  if (board.creations) {
    const wrong = listsOnly.find((name) => (Array.isArray(board[name]) ? board[name].length : board[name]));
    if (period !== "all" || wrong) return { field: wrong ?? "period", message: wrong ? `\`${wrong}\` does not work on a board with \`creations\`.` : "`creations` needs a board with `period` `all`." };
  }
  if (moves && mode !== "best" && mode !== "total") return { field: "mode", message: "A board for the last 24 hours or 7 days takes `mode` `best` or `total`." };
  if (moves && teams) return { field: "teams", message: "`teams` do not work with a board for the last 24 hours or 7 days." };
  if (teams && mode !== "best" && mode !== "total") return { field: "teams", message: "`teams` need a board with `mode` `best` or `total`." };
  // A player's entry moves to another period there, and the part of a team would stay behind.
  if (teams && one_period) return { field: "teams", message: "`teams` do not work with `one_period`." };
  if (board.steam && period !== "all" && period !== "once") return { field: "steam", message: "`steam` needs a board with `period` `all` or `once`: a leaderboard at Steam never starts again." };
  // With one entry for each player the board does not grow, and who was away would lose their only one.
  if (board.keep_periods && (!hasPeriods(board) || period === "once" || one_period)) return { field: "keep_periods", message: "`keep_periods` needs a board that starts again: `period` day, week, month or season, without `one_period`." };
  if (prizes.length && !hasPeriods(board)) return { field: "prizes", message: "`prizes` need a board with a period that ends: day, week, month, season or once." };
  // By the time a period ends, those who played again have their entry in the next one, and would get nothing.
  if (prizes.length && one_period) return { field: "prizes", message: "`prizes` do not work with `one_period`, where a new entry leaves its old period." };
  if (least != null && most != null && least > most) return { field: "least", message: "`least` cannot be more than `most`, or no score would count." };
  // Without a run code there is no start to count from, and the limit would do nothing.
  if (!run_code && (least_seconds != null || most_each_second != null)) return { field: "run_code", message: "`least_seconds` and `most_each_second` need `run_code: true`." };
  if (board.signed && !board.unchecked) return { field: "signed", message: "`signed` needs `unchecked: true`: only a game signs its scores." };
  if (board.proof && !board.unchecked) return { field: "proof", message: "`proof` needs `unchecked: true`: only scores that a game sends wait for your server." };
  return board.unchecked ? uncheckedLimits(board) : null;
}

/** What a board needs when the game itself sends its scores, so that a faked one stays within limits. */
function uncheckedLimits({ order, mode, ties, least, most, run_code, least_seconds, prizes }: BoardSettings) {
  const best = order === "high" ? "most" : "least";
  if ((order === "high" ? most : least) == null) return { field: best, message: `A board with \`unchecked\` needs \`${best}\`, the best score that can be.` };
  if (!run_code || least_seconds == null) return { field: run_code ? "least_seconds" : "run_code", message: "A board with `unchecked` needs `run_code: true` and `least_seconds`." };
  // With `latest` the sender picks a version that no later result can pass.
  if (mode === "latest") return { field: "mode", message: "A board with `unchecked` takes `mode` `best`, `first` or `total`." };
  if (ties !== "shared") return { field: "ties", message: "A board with `unchecked` needs `ties: \"shared\"`." };
  if (prizes.length) return { field: "prizes", message: "A board with `unchecked` takes no `prizes`: its scores can be faked." };
  return null;
}

const HOUR = 60;
const time = (minutes: number) => (minutes % HOUR ? `${minutes} minutes` : minutes === HOUR ? "1 hour" : `${minutes / HOUR} hours`);

/** What the settings mean, in plain sentences, so that a person can tell whether it is the board they wanted. */
export function inWords(board: BoardSettings) {
  const every = !hasPeriods(board) || board.period === "once" ? "" : ` per ${board.period}`;
  return [
    board.creations ? "Each creation of a player has a list of its own, and each player has one entry on it. When its content changes, a new list starts." : board.one_period ? `Each player has one entry on the whole board, and it belongs to a single ${wordOf(board)}.` : `Each player has one entry${every}.`,
    {
      first: "Only their first score counts.",
      best: `Their best score counts, and ${board.order === "high" ? "higher" : "lower"} is better.`,
      latest: "The score with the highest `version` counts, even if it's worse than an earlier one.",
      total: "Each new score is added to the player's total.",
    }[board.mode],
    board.mode === "best" ? "" : `${board.order === "high" ? "Higher" : "Lower"} ${board.mode === "total" ? "totals" : "scores"} rank first.`,
    board.ties === "tiebreak"
      ? `When two ${board.mode === "total" ? "totals" : "scores"} tie, the one with the ${board.tiebreak_order === "low" ? "lower" : "higher"} ${board.mode === "total" ? "sum of `tiebreak` values" : "`tiebreak`"} ranks higher.`
      : "Players with the same score share a place.",
    board.period === "once" ? `It runs once, from ${board.starts!.replace(".000Z", "Z")} until ${board.ends!.replace(".000Z", "Z")}. Scores from before or after don't count.` : "",
    windowInWords(board),
    // With one entry on the whole board, yesterday's players are still on it, so it does not reset.
    !hasPeriods(board) || board.period === "once" ? "" : {
      day: board.one_period ? "Each day starts at midnight UTC." : "It resets every day at midnight UTC.",
      week: board.one_period ? "Each week starts on Monday at midnight UTC." : "It resets every Monday at midnight UTC.",
      month: board.one_period ? "Each month starts at midnight UTC on its first day." : "It resets at midnight UTC on the first day of each month.",
      season: `Each season starts at midnight UTC and lasts ${board.season_days} days. The first one starts on ${board.season_start}, and the next one follows right away.`,
    }[board.period as "day" | "week" | "month" | "season"],
    keepsInWords(board),
    board.opens_before ? `Scores count from ${time(board.opens_before)} before the ${wordOf(board)} starts.` : "",
    board.closes_after ? `Scores count until ${time(board.closes_after)} after the ${wordOf(board)} ends.` : "",
    board.segment ? "It also ranks the players within each segment, such as a country." : "",
    board.list_from === null ? "" : `Only ${board.mode === "total" ? "totals" : "scores"} ${board.order === "high" ? "of" : "up to"} ${board.list_from}${board.order === "high" ? " or more" : ""} get a rank.`,
    fairInWords(board),
    board.unchecked ? `The game itself sends these scores with the app's public key, so they can be faked. A guest that the game creates is deleted after ${EMPTY_MADE_DAYS} days if it has no score, points or other progress. Don't use this in games made for children.` : "",
    board.signed ? "Each score needs a signature from your game. Somebody who takes the game apart can still find the key." : "",
    board.proof ? `Each score from the game waits until your server says yes, for ${PROOFS.days} days at most.` : "",
    board.teams
      ? `Teams are ranked too: a team's score is ${board.mode === "total" ? "the sum of what its members added" : "the best score of any member"}, counted from when they joined. What a member scored for the team still counts after they leave.`
      : "",
    shownInWords(board),
    prizesInWords(board),
    board.buckets ? `It can tell you how many players have each score, so keep the ${board.mode === "total" ? "totals" : "scores"} in a small range.` : "",
    board.public ? "Anyone with the public key can read this board: ranks, scores, each player's random public id (`handle`), and the `show` and `look` values you sent. Your own player ids are left out." : "",
    board.page ? (board.public ? "Anyone with the link can open it on its own page." : "Its own page is closed while the board isn't public.") : "",
    board.steam ? `When the app is connected with Steam, the scores of players who agreed go to the leaderboard ${board.steam} there. Everyone can see them on Steam.` : "",
    ...looksInWords(board),
    board.archived ? (windowOf(board) ? "It's closed for new scores, so its list becomes empty as time passes." : "It's closed for new scores. You can still read its list.") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What goes for good. Empty for a board that keeps all. */
function keepsInWords({ period, keep_periods: n, closes_after, archived }: BoardSettings) {
  if (!n) return "";
  const late = LATE_DAYS + Math.ceil(closes_after / 1440);
  return `It keeps the current ${period} and ${n === 1 ? "the one" : `the ${n} ${period}s`} before it. Older results are deleted for good.${period === "day" && n < late ? ` Each day stays for at least ${late} days, because late scores can still count.` : ""}${archived ? " While the board is closed, nothing is deleted." : ""}`;
}

/** How the list of a board for the last 24 hours or 7 days moves on. Empty for every other board. */
function windowInWords({ period, mode }: BoardSettings) {
  if (!windowOf({ period })) return "";
  const moves = period === "last_24_hours"
    ? "Only the last 24 hours count. The list moves on every full hour, so a score leaves it 24 to 25 hours after it happened."
    : "Only the last 7 days count. The list moves on every 6 hours, from midnight UTC, so a score leaves it 7 days to 7 days and 6 hours after it happened.";
  return `${moves} ${mode === "total" ? "A total loses what leaves." : "The player's next best score from that time then takes its place."}`;
}

/** How a score is shown, with a score as an example. Empty for a plain number. */
function shownInWords({ shown }: BoardSettings) {
  const { as, decimals, unit } = shown;
  if (as === "number") return decimals || unit ? `A score of 1234 is shown as ${formatScore(1234, shown)}.` : "";
  const [counts, score] = ([["seconds", 754], ["tenths of a second", 7546], ["hundredths of a second", 8345], ["milliseconds", 83456]] as const)[decimals]!;
  return `Scores are in ${counts}, so ${score} is shown as ${formatScore(score, shown)}.`;
}

/** What people call one period of a board. */
export const wordOf = ({ period }: Pick<BoardSettings, "period">) => (period === "once" ? "event" : period);

function prizesInWords(board: BoardSettings) {
  const { prizes } = board;
  const period = wordOf(board);
  if (!prizes.length) return "";
  const lines = prizes.map(({ to, ...gift }, i) => {
    const from = (prizes[i - 1]?.to ?? 0) + 1;
    return `${from === to ? `place ${to} gets` : `places ${from} to ${to} get`} ${gift.amount.toLocaleString("en-US")} \`${keyIn(gift)}\``;
  });
  return `When ${period === "event" ? "the" : "a"} ${period} ends, ${lines.join(", ")}. Prizes are paid once, 5 minutes after the board stops taking scores for that ${period}. Players who share a place all get its prize, up to 1,000 players in all. Hidden players get nothing.`;
}

/** The sentences of the fair-play settings. Empty when all are off. */
function fairInWords({ least, most, run_code, least_seconds, most_each_second, unusual }: BoardSettings) {
  return [
    least != null && most != null ? `Only scores from ${least} to ${most} count.` : "",
    least != null && most == null ? `Only scores of ${least} or more count.` : "",
    least == null && most != null ? `Only scores up to ${most} count.` : "",
    run_code ? "Each score needs a run code, requested when the player starts. A code works once, for that player on this board, and expires after 24 hours." : "",
    run_code && least_seconds != null ? `Rounds shorter than ${least_seconds} seconds don't count.` : "",
    run_code && most_each_second != null ? `A score that rose by more than ${most_each_second} per second doesn't count.` : "",
    unusual ? `A score at least ${unusual} times further out than usual is marked for you to look at. It still counts.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
