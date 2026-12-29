import { type FormEvent, Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import type { BoardInput, BoardLine, Buckets, Found, LadderLine, Periods, PlaceLine, Rewards, Saved, Top } from "../worker/contract";
import { iconPath } from "../worker/looks";
import { BOARDS, KEEP_PERIODS, PROOFS, SEASON_DAYS, UNUSUAL } from "../worker/numbers";
import { DAY, MOST as FAR, dateOf, hasPeriods, isDay, windowOf } from "../worker/app-object/day";
import { formatScore, nth } from "../worker/app-object/format";
import { beginOf, endOf, startOf } from "../worker/app-object/period";
import { Sample, Words, useApp } from "./app";
import { type Problem, api, useAct, useCheck, useData } from "./api";
import { Token } from "./badge";
import "./boards.css";
import { Bars } from "./chart";
import { ExportButton } from "./copies";
import { type GiftDraft, OneGift, draftsOf, kindsIn } from "./gift-picker";
import { useLooks } from "./looks";
import { SECRET_REFUSED, isSecret } from "./find";
import { light, still, useRows } from "./motion";
import { changes, gapOf, holds, leftOut, merge, shares, spread, twoResults } from "./places";
import { windowWords } from "./player-place";
import { Need } from "./privacy";
import { Roost } from "./roost";
import { Gone, keyOf, usePaged } from "./shared";
import { BoardSteam, useSteam, wrongLeaderboard } from "./steam";
import { TeamsOfBoard } from "./teams";
import { SIGN } from "./signs";
import { SaveRow, useUnsaved } from "./unsaved";
import type { View } from "./views";
import { Ask, Button, Check, Empty, Field, Figure, Go, Icon, Loaded, Named, Num, Page, Part, Pick, Sign, Stage, State, Trouble, ViewLinks, Wrong, count, numberOr, takeOut, wrongNumber } from "./ui";
import { UnusualScores } from "./unusual";
import { WaitingScores } from "./waiting";

const KEEPS = { first: "the first try", best: "the best score", latest: "the latest result", total: "the total of all results" };
/** What a board keeps, in half a sentence. */
const keeps = ({ mode, period, one_period }: BoardLine) => (one_period ? `${KEEPS[mode]}, one entry in all` : `${KEEPS[mode]} ${EACH[period]}`);
const EACH = { all: "for all time", day: "for each day", week: "for each week", month: "for each month", season: "for each season", once: "between its two dates", last_24_hours: "of the last 24 hours", last_7_days: "of the last 7 days" };

const MANY = 40; // Eggs on a wire of the list.
/** The period of a read. On a board with one entry for each player, a person who played yesterday is still in the game today. */
const periodOf = (board: BoardLine, day: string) => (!hasPeriods(board) ? undefined : board.one_period && !isFirst(board, day) ? `${day},${move(board, day, -1)}` : day);
const isFirst = (board: BoardLine, day: string) => board.period === "once" || board.period === "season" && day <= board.season_start!; // No season comes before it.

export function Boards() {
  const { app } = useApp();
  const { may } = app;
  return (
    <Page
      title="Boards"
      about={app.boards.length > 0 && `Each board ranks your players by one rule, such as the best score of the week. You have ${count(app.boards.length)} of up to ${BOARDS}. The best player is on the right, and a picture shows the first ${MANY}.`}
      action={app.boards.length > 0 && may.boards && <Go to="+new" kind="main" icon="plus">New board</Go>}
    >
      {app.boards.length ? (
        <ul className="nests">
          {app.boards.map((board) => <Nest key={board.key} board={board} />)}
        </ul>
      ) : (
        <Empty sign="board" title="No board yet">
          <p className="quiet">A board is a leaderboard: it ranks your players by one rule, such as the best score of the week. An app can have up to {BOARDS}, and one event can update 10 of them at once.</p>
          {may.boards && <Go to="+new" kind="main" icon="plus">New board</Go>}
        </Empty>
      )}
    </Page>
  );
}

/** One board of the list. Its players are read once, when the line comes into view. */
function Nest({ board }: { board: BoardLine }) {
  const { app, at } = useApp();
  const line = useRef<HTMLLIElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (board.archived) return;
    const watch = new IntersectionObserver(([entry]) => entry!.isIntersecting && (setSeen(true), watch.disconnect()), { rootMargin: "160px" });
    watch.observe(line.current!);
    return () => watch.disconnect();
  }, [board.archived]);
  const [period] = useState(() => periodOf(board, periodAt(board, Date.now() + (app.ahead ?? 0))));
  const { data, problem, reload } = useData<Top>(seen && !board.archived && !board.creations ? `${at}/boards/${board.key}/top?${new URLSearchParams({ ...(period && { period }) })}` : null);
  const list = data?.list.slice(0, MANY) ?? [];
  const [leader] = list;
  const same = data?.list.filter(({ place }) => place === 1).length ?? 0;
  return (
    <li ref={line}>
      <div className="about">
        <h2 className="faced"><Token icon={iconPath(board.icon, "board")} levels={0} size={40} /><Link className="whole" to={board.key}>{board.title}</Link></h2>
        {board.description && <p className="small long">{board.description}</p>}
        <p className="quiet small">{first(keeps(board))}, {board.order === "high" ? "more" : "less"} is better</p>
        <div className="did">
          <code className="quiet">{board.key}</code>
          {board.archived ? <State is="none">archived</State> : !board.locked && <State is="none">no result yet</State>}
          {board.public && <State is="none" icon={SIGN.viewer}>public</State>}
          {board.teams && <State is="none" icon={SIGN.team}>teams</State>}
          {board.unchecked && <State is="warn">not checked</State>}
          {board.creations && <State is="none" icon={SIGN.creation}>a list for each creation</State>}
        </div>
      </div>
      {board.archived ? (
        <p className="quiet small shut">{windowOf(board) ? "It takes no new results, so its list becomes empty as time passes." : "It takes no new results. Its list can still be read."}</p>
      ) : board.creations ? (
        <p className="quiet small shut">Open the board, then choose a creation to see its list.</p>
      ) : (
        <>
          <Roost size={16} ready={!!data} birds={spread(list, board.order)} />
          <div className="leader">
            {leader ? (
              <>
                <b>{formatScore(leader.score, board.shown)}</b>
                <span className="mono" title={leader.player}>{leader.player}</span>
                <span className="quiet small">{same > 1 ? `and ${count(same - 1)}${data!.next && same === data!.list.length ? " or more" : ""} more, ` : ""}{data!.of === 1 ? "the only player" : `${same > 1 ? "of" : "first of"} ${count(data!.of)} players`}</span>
              </>
            ) : data ? (
              <span className="quiet">{windowWords(board) ? `Nobody in the ${windowWords(board)}` : board.period === "all" ? "Nobody yet" : board.period === "day" ? "Nobody yet today" : `Nobody yet this ${board.period}`}</span>
            ) : problem ? (
              <>
                <span className="small">{problem.message}</span>
                <Button icon="arrows-clockwise" onClick={reload}>Try again<span className="sr"> for {board.title}</span></Button>
              </>
            ) : (
              <span className="sr">Loading</span>
            )}
          </div>
        </>
      )}
    </li>
  );
}
const first = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/* ---- Make a board, or change one ---- */

/* What the person types in a field for a number or a date stays text until it is sent. */
type Typed = "steam" | "list_from" | "starts" | "ends" | "season_start" | "season_days" | "least" | "most" | "least_seconds" | "most_each_second";
type PrizeDraft = GiftDraft & { to: string };
const MOST_PRIZE = 1e6; // Of a currency too: worker/schemas.ts.
type Draft = Omit<BoardInput, Typed | "unusual" | "keep_periods" | "shown" | "prizes" | "description" | "icon" | "banner"> & Record<Typed, string> & { unusual: string | null; keep_periods: string | null; shown: BoardLine["shown"]; prizes: PrizeDraft[] };
const PLAIN: Draft = { key: "", title: "", mode: "best", order: "high", period: "all", starts: "", ends: "", season_start: "", season_days: "90", one_period: false, opens_before: 0, closes_after: 0, ties: "shared", tiebreak_order: "low", segment: false, list_from: "", public: false, archived: false, unchecked: false, teams: false, run_code: false, least: "", most: "", least_seconds: "", most_each_second: "", buckets: false, shown: { as: "number", decimals: 0, unit: null }, prizes: [], steam: "", unusual: null, keep_periods: null, signed: false, proof: false }; // `unusual`: null is off, and an empty text is on and not ready.
/* What most games need. Each one is only a start, and every rule below stays open. */
export const STARTS = {
  high: { label: "High score", about: "One list for all time. The best score of each player stays.", title: "High score", rules: { mode: "best" } },
  daily: { label: "Daily puzzle", about: "A new list each day. The first try counts, in every time zone.", title: "Daily puzzle", rules: { mode: "first", period: "day", opens_before: 840, closes_after: 3600 } },
  fast: { label: "Fastest time", about: "One list for all time, where less is better.", title: "Fastest time", rules: { mode: "best", order: "low" } },
  week: { label: "Weekly race", about: "A new list each Monday. The best score of the week stays.", title: "This week", rules: { mode: "best", period: "week" } },
  level: { label: "Rating or level", about: "The newest score counts, even if it's worse.", title: "Rating", rules: { mode: "latest" } },
} as const satisfies Record<string, { label: string; about: string; title: string; rules: Partial<Draft> }>;
type Start = keyof typeof STARTS;

/** A key from the title that none of these has. */
export function keyFrom(title: string, boards: { key: string }[]) {
  const key = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28);
  const taken = (one: string) => boards.some((board) => board.key === one);
  let n = 1;
  while (taken(n === 1 ? key : `${key}-${n}`)) n++;
  return n === 1 ? key : `${key}-${n}`;
}
/** Scores that the game sends itself always need a run code, or nobody knows how long a round took. */
const needsCode = ({ unchecked, run_code }: { unchecked?: boolean; run_code?: boolean }) => !!unchecked || !!run_code;
/** Only a board whose periods end can pay, and not one whose entries move from a period to the next, or whose scores can be faked. */
const pays = ({ period, one_period, mode, unchecked }: { period: string; one_period?: boolean; mode: string; unchecked?: boolean }) => !unchecked && hasPeriods({ period }) && !(one_period && mode !== "total");
/** What a board can keep whose old scores leave: "the first of the last 24 hours" would change by itself. */
const staysOnMoving = (mode: Draft["mode"]) => mode === "best" || mode === "total";
/** Whose board can have a list of teams. */
const takesTeams = ({ mode, one_period, period }: { mode: string; one_period?: boolean; period: string }) => !windowOf({ period }) && (mode === "total" || (mode === "best" && !one_period));
/** A leaderboard on Steam never starts again, and no score leaves it. */
const resets = ({ period }: { period: string }) => period !== "all" && period !== "once";
/** Whether the board has a list for each creation. It then has no other list and no prize: `listsOnly` in worker/app-object/board.ts. */
const byCreation = ({ creations, period }: { creations?: boolean; period: string }) => !!creations && period === "all";
/** Only a board that starts again has old lists, and not one with one entry for each player. */
const startsAgain = ({ period, one_period, mode }: { period: string; one_period?: boolean; mode: string }) => hasPeriods({ period }) && period !== "once" && !(one_period && mode !== "total");
const toSend = ({ steam, list_from, starts, ends, season_start, season_days, least, most, least_seconds, most_each_second, unusual, keep_periods, shown, prizes, ...draft }: Draft): BoardInput => {
  const timed = hasPeriods(draft);
  const season = draft.period === "season";
  const once = draft.period === "once";
  const coded = needsCode(draft);
  const lists = byCreation(draft);
  return {
    ...draft,
    ...(draft.creations !== undefined && { creations: lists }),
    ...(lists && { segment: false, page: false }),
    title: draft.title.trim(),
    season_start: season ? season_start.trim() : null,
    season_days: season ? Number(season_days) : null,
    starts: once ? momentOf(starts) : null,
    ends: once ? momentOf(ends) : null,
    one_period: timed && !once && draft.mode !== "total" && draft.one_period,
    opens_before: timed ? draft.opens_before : 0,
    closes_after: timed ? draft.closes_after : 0,
    shown: { ...shown, unit: shown.unit?.trim() || null },
    teams: !!draft.teams && takesTeams(draft) && !lists,
    // What the engine asks of a board whose scores the game sends itself.
    ...(draft.unchecked && { ties: "shared" as const }),
    run_code: coded,
    signed: !!draft.unchecked && !!draft.signed,
    proof: !!draft.unchecked && !!draft.proof && !lists,
    prizes: pays(draft) ? prizes.map(({ to, kind, key, amount }) => ({ to: Number(to), ...(kind === "item" ? { item: key } : { currency: key }), amount: Number(amount) })) : [],
    steam: resets(draft) || lists ? null : numberOr(steam),
    list_from: numberOr(list_from),
    least: numberOr(least),
    most: numberOr(most),
    // Without a run code the two have nothing to count from, and the server refuses them.
    least_seconds: coded ? numberOr(least_seconds) : null,
    most_each_second: coded ? numberOr(most_each_second) : null,
    unusual: unusual === null || lists ? null : Number(unusual),
    keep_periods: keep_periods === null || !startsAgain(draft) ? null : Number(keep_periods),
  };
};

export function EditBoard() {
  const { app } = useApp();
  const { board } = useParams();
  const old = app.boards.find(({ key }) => key === board);
  if (board && !old) return <NoBoard />;
  return <BoardForm key={board ?? ""} old={old} />;
}
const NoBoard = () => <Gone title="No board here" text="This app has no board with that key." to={`/app/${useApp().app.id}/boards`} label="See the boards" />;

function BoardForm({ old }: { old?: BoardLine }) {
  const { app, at, reload } = useApp();
  const go = useNavigate();
  const boards = `/app/${app.id}/boards`;
  const [start, setStart] = useState<Start>("high");
  const [draft, setDraft] = useState<Draft>(() => {
    if (!old) return { ...PLAIN, season_start: dateOf(Date.now()), title: STARTS.high.title, key: keyFrom(STARTS.high.title, app.boards), ...STARTS.high.rules };
    const { locked: _, reads: __, description: ___, icon: ____, banner: _____, steam, list_from, starts, ends, season_start, season_days, least, most, least_seconds, most_each_second, unusual, keep_periods, prizes, ...rest } = old;
    const text = (number: number | null | undefined) => (number === null || number === undefined ? "" : String(number));
    return { ...rest, prizes: prizes.map((prize) => ({ to: String(prize.to), ...draftsOf([prize])[0]! })), steam: text(steam), list_from: text(list_from), starts: written(starts), ends: written(ends), season_start: season_start ?? dateOf(Date.now()), season_days: String(season_days ?? PLAIN.season_days), least: text(least), most: text(most), least_seconds: text(least_seconds), most_each_second: text(most_each_second), unusual: unusual ? String(unusual) : null, keep_periods: keep_periods ? String(keep_periods) : null };
  });
  const [ownKey, setOwnKey] = useState(!!old);
  const [ownTitle, setOwnTitle] = useState(!!old);
  const looks = useLooks("board", old, { title: draft.title });
  const [before] = useState(JSON.stringify([draft, looks.settings]));
  const [chosen, setChosen] = useState(false); // A picture that goes out with the save is not in the settings yet.
  const dirty = chosen || JSON.stringify([draft, looks.settings]) !== before;
  const set = (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change }));
  const begin = (name: Start) => {
    const { title, rules } = STARTS[name];
    setStart(name);
    setDraft((now) => ({ ...PLAIN, season_start: now.season_start, season_days: now.season_days, starts: now.starts, ends: now.ends, public: now.public, page: now.page, shown: now.shown, prizes: now.prizes, steam: now.steam, title: ownTitle ? now.title : title, key: ownKey ? now.key : keyFrom(ownTitle ? now.title : title, app.boards), ...rules }));
  };

  const season = draft.period === "season";
  const wrongStart = season && !isDay(draft.season_start.trim());
  const wrongDays = season && !(/^\d+$/.test(draft.season_days.trim()) && Number(draft.season_days) >= SEASON_DAYS.least && Number(draft.season_days) <= SEASON_DAYS.most);

  const once = draft.period === "once";
  const [from1, until1] = [momentOf(draft.starts), momentOf(draft.ends)];
  const wrongOnce = once && !(from1 && until1 && from1 < until1 && Date.parse(until1) - Date.parse(from1) <= SEASON_DAYS.most * DAY);

  // The game sends the scores itself: the best score that can be and the shortest run are needed then, and stand beside that choice.
  const game = !!draft.unchecked;
  const lists = byCreation(draft);
  const best = draft.order === "high" ? "most" : "least";
  const wrongGame = game && (!!wrongNumber(draft[best], -FAR, FAR) || !!wrongNumber(draft.least_seconds, 1, 86_400));
  const wrongFair =
    (["least", "most"] as const).some((end) => !(game && end === best) && !!wrongNumber(draft[end], -FAR, FAR, true)) ||
    (!game && !!draft.run_code && !!wrongNumber(draft.least_seconds, 1, 86_400, true)) ||
    (needsCode(draft) && !!wrongNumber(draft.most_each_second, 1, FAR, true)) ||
    (draft.unusual !== null && !lists && !!wrongNumber(draft.unusual, UNUSUAL.least, UNUSUAL.most));

  const wrongKeep = startsAgain(draft) && draft.keep_periods !== null && !!wrongNumber(draft.keep_periods, KEEP_PERIODS.least, KEEP_PERIODS.most);
  const wrongPrizes = pays(draft) && draft.prizes.some((prize, i) => !!wrongPrize(draft.prizes, i) || !!wrongNumber(prize.amount, 1, MOST_PRIZE) || !prize.key);

  const steam = useSteam(!!old?.steam);
  const wrongSteam = resets(draft) || lists ? undefined : wrongLeaderboard(draft.steam, draft.key, app.boards);

  // The server explains the board, so that this page and the engine cannot disagree. A season or a number that cannot be right is not asked about.
  const { said, wrong } = useCheck<Saved>(`${at}/boards`, wrongStart || wrongDays || wrongOnce || wrongGame || wrongFair || wrongKeep || wrongPrizes || wrongSteam ? "" : JSON.stringify({ boards: [{ ...toSend(draft), ...looks.settings }], check: true }));

  const [asked, setAsked] = useState<"game" | "keep">();
  const taken = !old && app.boards.some(({ key }) => key === draft.key);
  const save = useAct(async () => {
    await api<Saved>(`${at}/boards`, { method: "POST", body: { boards: [await looks.withPictures({ ...toSend(draft), ...looks.settings })], check: false } });
    await reload(); // The board's page finds it in the app.
    go(`${boards}/${draft.key}`);
  }, () => (old ? `${draft.title.trim()} is saved, and its new settings count now.` : `${draft.title.trim()} is ready for scores.`));
  useUnsaved(!old && dirty);
  const from = draft.list_from.trim();
  const wrongFrom = from !== "" && !/^-?\d+$/.test(from);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (taken || wrongFrom || wrongStart || wrongDays || wrongOnce || wrongGame || wrongFair || wrongKeep || wrongPrizes || wrongSteam) return;
    const keep = toSend(draft).keep_periods;
    // A smaller number deletes, and so does opening a board that kept its old lists while it was closed.
    const fewer = !!old && !!keep && !draft.archived && (!old.keep_periods || keep < old.keep_periods || !!old.archived);
    if (game && !old?.unchecked) setAsked("game");
    else if (fewer) setAsked("keep");
    else save.act();
  };
  const timed = hasPeriods(draft);
  const moves = !!windowOf(draft);

  const open = !old?.locked;
  const mark = open && app.may.manage;
  // Anybody with the public key can write to such a board, so the server takes every change of it from an owner or an admin only.
  const barred = !!old?.unchecked && !app.may.manage;
  const stops = barred || taken || wrongFrom || wrongStart || wrongDays || wrongOnce || wrongGame || wrongFair || wrongKeep || wrongPrizes || !!wrongSteam || !!wrong;
  const names = { day: "day", week: "week", month: "month", season: "season" };
  const { period } = draft;

  return (
    <Page title={old ? `Change ${old.title}` : "New board"} action={<Go to={old ? `${boards}/${old.key}` : boards} icon="arrow-left">{old ? "Back to the board" : "All boards"}</Go>}>
      {!old && (
        <div className="starts">
          <Pick label="Start from" value={start} onChange={begin} options={Object.entries(STARTS).map(([value, { label, about }]) => ({ value: value as Start, label, about }))} />
        </div>
      )}
      <form className="sheet" onSubmit={submit}>
        <div className="stack wide">
          <Field label="Title" value={draft.title} maxLength={80} required autoComplete="off" onChange={(title) => (setOwnTitle(true), set({ title, ...(!ownKey && { key: keyFrom(title, app.boards) }) }))} />
          {!old && <Field label="Key" hint="Your code names the board with it. It cannot change later." className="mono" value={draft.key} maxLength={32} required autoComplete="off" spellCheck={false} wrong={taken ? "This app has a board with that key." : undefined} onChange={(key) => (setOwnKey(true), set({ key }))} />}
          {open ? (
            <>
              <Pick
                label="Which result of a player stays"
                value={draft.mode}
                onChange={(mode) => set({ mode })}
                options={([
                  { value: "best", label: "The best", about: moves ? "When it leaves, the next best one takes its place." : "A worse result changes nothing." },
                  { value: "first", label: "The first", about: "A later try changes nothing." },
                  { value: "latest", label: "The latest", about: game ? "Only for scores that your server sends." : "Each result carries a version number that rises.", disabled: game },
                  { value: "total", label: "All of them, added up", about: "Each result adds its score to the total of the player." },
                ] as const).filter(({ value }) => !moves || staysOnMoving(value))}
              />
              <Pick label="Which score is better" value={draft.order} onChange={(order) => set({ order })} options={[{ value: "high", label: "More" }, { value: "low", label: "Less" }]} />
              <Pick label="What time the list covers" hint={once ? "The board runs once, between two dates that you set. You can still read it after it ends." : timed ? "Each period starts at midnight UTC, and a week starts on Monday." : moves ? "Old scores leave as time passes. The board keeps the best score or the total." : undefined} value={draft.period} onChange={(period) => set({ period, ...(windowOf({ period }) && !staysOnMoving(draft.mode) && { mode: "best" }) })} options={[{ value: "all", label: "All time" }, { value: "day", label: "Each day" }, { value: "week", label: "Each week" }, { value: "month", label: "Each month" }, { value: "season", label: "Each season" }, { value: "once", label: "Fixed dates" }, { value: "last_24_hours", label: "Last 24 hours" }, { value: "last_7_days", label: "Last 7 days" }]} />
              {draft.period === "all" && mark && <Check label="A list for each creation" about="For levels that players build. Each one has a list of its own, and your code names it with each score. An app can have 3 such boards." checked={lists} onChange={(creations) => set({ creations })} />}
              {once && (
                <>
                  <Moment label="The board starts, in UTC" value={draft.starts} onChange={(starts) => set({ starts })} />
                  <Moment label="The board ends, in UTC" value={draft.ends} onChange={(ends) => set({ ends })} />
                  {from1 && until1 && wrongOnce && <Wrong>{from1 < until1 ? `A board with fixed dates runs for up to ${SEASON_DAYS.most} days.` : "The end must be after the start."}</Wrong>}
                </>
              )}
              {season && (
                <>
                  <Field label="First day of the first season" hint="Write it as year-month-day. No season comes before it." className="mono" placeholder="2027-01-01" value={draft.season_start} maxLength={10} required autoComplete="off" onChange={(season_start) => set({ season_start })} wrong={wrongStart ? "Write a date such as 2027-01-01." : undefined} />
                  <Field label="Days in a season" hint="When one season ends, the next one starts." className="mono" inputMode="numeric" value={draft.season_days} maxLength={3} required autoComplete="off" onChange={(season_days) => set({ season_days })} wrong={wrongDays ? `Use a whole number from ${SEASON_DAYS.least} to ${SEASON_DAYS.most}.` : undefined} />
                </>
              )}
            </>
          ) : (
            <p className="quiet">This board has results, so its rules stay as they are. For other rules, <Link to={`${boards}/+new`}>make a new board</Link>.</p>
          )}
          {(mark || game) && (
            <fieldset className="field">
              <legend>Who sends the scores</legend>
              {mark ? (
                <Check label="The game sends the scores itself" about="For a game without a server. Such scores can be faked, and the board says so." checked={game} onChange={(unchecked) => set({ unchecked, ...(unchecked && draft.mode === "latest" && { mode: "best" }) })} />
              ) : (
                <p className="quiet">The game sends the scores itself. They can be faked, and the board says so.</p>
              )}
              {game && (
                <div className="stack under apart">
                  <Num label={best === "most" ? "Highest possible score" : "Lowest possible score"} hint={`This board needs it. We refuse a score ${best === "most" ? "above" : "below"} it.`} least={-FAR} most={FAR} value={draft[best]} onChange={(end) => set({ [best]: end })} />
                  <Num label="Shortest possible round, in seconds" hint="This board needs it. The game asks for a run code when a round starts, and we refuse a score that comes sooner than this." least={1} most={86_400} value={draft.least_seconds} onChange={(least_seconds) => set({ least_seconds })} />
                  <Check label="Scores need a signature" about="Stops edited requests. Somebody who takes your game apart can still find the key." checked={!!draft.signed} onChange={(signed) => set({ signed })} />
                  {draft.signed && !old?.signed && <p className="quiet small">The signing key is under “Keys and webhooks”. If there is none yet, this save makes one. Release the build that signs first: a build that doesn't can't send scores here any more.</p>}
                  {!lists && <Check label="Scores wait for your server" about={`A score counts only after your server says yes. Without an answer it's deleted after ${PROOFS.days} days.`} checked={!!draft.proof} disabled={!!app.for_children && !draft.proof} onChange={(proof) => set({ proof })} />}
                  {app.for_children && !lists && <p className="quiet small">This app is made for children, so its scores can't wait with a recording of the round.</p>}
                  {draft.proof && !lists && <Need of="score_proofs" />}
                  {!draft.proof && old?.proof && <p className="quiet small">Scores that wait now still need an answer. You find them on the page of the board.</p>}
                </div>
              )}
            </fieldset>
          )}
          <fieldset className="field">
            <legend>Who can read it</legend>
            <Check label="Public" about="Anyone with a public key of this app can read its scores and the small values that you send with them. They see public or made-up names, and no player IDs." checked={!!draft.public} onChange={(open) => set({ public: open, page: open && !!draft.page })} />
            {draft.public && <Need of="boards" />}
            {draft.public && !lists && (app.may.manage || old?.page) && <Check label="A page with a link" about="The board gets a page with the name and logo of your app. Anyone with the link can open it. Only the owner and admins can turn it on." checked={!!draft.page} onChange={(page) => set({ page })} />}
          </fieldset>
          {old && (
            <fieldset className="field">
              <legend>New scores</legend>
              <Check label="Archived" about={moves ? "It takes no new results, so its list becomes empty as time passes. You can open it again." : "It takes no new results. Its list can still be read, and you can open it again."} checked={!!draft.archived} onChange={(archived) => set({ archived })} />
            </fieldset>
          )}
          <div>
            <More title="Description, icon and banner" start={false}>
              <div className="stack" onChange={(e) => (e.target as Partial<HTMLInputElement>).type === "file" && setChosen(true)}>{looks.fields}</div>
            </More>
            {open && (
              <More title={`${game ? "Groups" : timed ? "Ties, groups" : "Ties and groups"}${timed ? " and opening hours" : ""}`} start={!!old && (draft.ties !== "shared" || !!draft.segment || !!draft.buckets || !!draft.one_period || !!draft.teams || !!draft.opens_before || !!draft.closes_after)}>
                {!game && <Pick label="When two scores are equal" value={draft.ties} onChange={(ties) => set({ ties })} options={[{ value: "shared", label: "They share the place" }, { value: "tiebreak", label: "A second number decides" }]} />}
                {!game && draft.ties === "tiebreak" && <Pick label="Which second number is better" value={draft.tiebreak_order} onChange={(tiebreak_order) => set({ tiebreak_order })} options={[{ value: "low", label: "Less" }, { value: "high", label: "More" }]} />}
                {timed && (
                  <div className="pair">
                    <Hours label="Hours open before it starts" value={hours(draft.opens_before)} onChange={(text) => set({ opens_before: toMinutes(text, 10_080) })} />
                    <Hours label="Hours open after it ends" value={hours(draft.closes_after)} onChange={(text) => set({ closes_after: toMinutes(text, 10_080) })} />
                  </div>
                )}
                <fieldset className="field">
                  <legend>More</legend>
                  {timed && !once && draft.mode !== "total" && <Check label="One entry for each player on the whole board" about="A new entry replaces the last one, whatever its day. For days in a row." checked={draft.one_period} onChange={(one_period) => set({ one_period })} />}
                  {takesTeams(draft) && !lists && (!game || draft.teams) && <Check label="Rank teams too" about={`Teams get their own ranking. A team's score is ${draft.mode === "total" ? "the sum of what its members add" : "the best one of any member"}.`} checked={!!draft.teams} onChange={(teams) => set({ teams })} />}
                  {takesTeams(draft) && !lists && !!draft.teams && <p className="quiet small">Teams must be on in the <Link to={`/app/${app.id}/settings/players#teams`}>settings of the app</Link>.</p>}
                  {!lists && <Check label="Rank by country or another group too" about="Send the group with the score as “segment”, such as DE. Each group gets its own ranking beside the full one. These aren't the segments under Players, or the groups that players choose in the settings." checked={draft.segment} onChange={(segment) => set({ segment })} />}
                  <Check label="Show how many players have each score" about="For a small range of scores, such as 1 to 100. From 10,000 up, scores with the same first 3 digits count together." checked={draft.buckets} onChange={(buckets) => set({ buckets })} />
                </fieldset>
              </More>
            )}
            <ShownFields shown={draft.shown} onChange={(shown) => set({ shown })} />
            {pays(draft) && <PrizeFields wrong={wrongPrizes} prizes={draft.prizes} period={once ? "board" : (draft.period as "day" | "week" | "month" | "season")} onChange={(prizes) => set({ prizes })} />}
            {startsAgain(draft) && (
              <More title={`Old ${period}s`} wrong={wrongKeep} start={draft.keep_periods !== null}>
                <Check label={`Delete old ${period}s`} about={`Without this, every ${period} is kept. Deleted results are gone for good.${app.may.manage ? "" : " Only an owner or an admin can change it."}`} checked={draft.keep_periods !== null} disabled={!app.may.manage} onChange={(on) => set({ keep_periods: on ? String(KEEP_PERIODS.usual) : null })} />
                {draft.keep_periods !== null && (
                  <div className="stack under apart">
                    <Num label={`How many past ${period}s to keep`} hint={`From ${KEEP_PERIODS.least} to ${count(KEEP_PERIODS.most)}. The current ${period} always stays, and prizes are paid before a ${period} is deleted.`} least={KEEP_PERIODS.least} most={KEEP_PERIODS.most} value={draft.keep_periods} disabled={!app.may.manage} onChange={(keep_periods) => set({ keep_periods })} />
                  </div>
                )}
              </More>
            )}
            <More title="Limits and fair play" wrong={wrongFrom || wrongFair} start={!!old && !!(from || draft[best === "most" ? "least" : "most"] || draft.most_each_second || draft.unusual !== null || (!game && (draft[best] || draft.run_code)))}>
              <p className="hint">{game ? "These are off until you set them." : "All of it is off until you set it."} You can change it at any time.</p>
              <Field label={draft.order === "high" ? "Lowest score that gets a place" : "Highest score that gets a place"} hint="Other scores are kept, but get no rank. Leave it empty to rank everyone." className="mono" value={draft.list_from} wrong={wrongFrom ? "Write a whole number with digits only, such as 1500." : undefined} inputMode="numeric" autoComplete="off" onChange={(list_from) => set({ list_from })} />
              <div className="pair">
                {!(game && best === "least") && <Num label="Refuse scores below" optional least={-FAR} most={FAR} value={draft.least} onChange={(least) => set({ least })} />}
                {!(game && best === "most") && <Num label="Refuse scores above" optional least={-FAR} most={FAR} value={draft.most} onChange={(most) => set({ most })} />}
              </div>
              <p className="hint">A refused score doesn't count on this board. Use this for scores that can't happen in your game.</p>
              {!game && <Check label="Each score needs a run code" about="Your server asks for one with POST /v1/runs when a round starts, and sends it with the score as “run”. A code works once, for 24 hours." checked={!!draft.run_code} onChange={(run_code) => set({ run_code })} />}
              {needsCode(draft) && (
                <div className="pair">
                  {!game && <Num label="Shortest possible round, in seconds" optional least={1} most={86_400} value={draft.least_seconds} onChange={(least_seconds) => set({ least_seconds })} />}
                  <Num label="Highest possible score per second" hint="We refuse a score that rose faster than this." optional least={1} most={FAR} value={draft.most_each_second} onChange={(most_each_second) => set({ most_each_second })} />
                </div>
              )}
              {!lists && <Check label="Mark unusual scores" about="A score far better than usual gets a mark, and you decide what to do. It still counts, and we don't tell the player." checked={draft.unusual !== null} disabled={!!app.for_children && draft.unusual === null} onChange={(on) => set({ unusual: on ? String(UNUSUAL.usual) : null })} />}
              {app.for_children && !lists && <p className="quiet small">This app is made for children, so marks on unusual scores stay off.</p>}
              {draft.unusual !== null && !lists && (
                <div className="stack under apart">
                  <Num label="How many times further out than usual" hint="A lower number marks more scores." least={UNUSUAL.least} most={UNUSUAL.most} value={draft.unusual} onChange={(unusual) => set({ unusual })} />
                  <Need of="unusual_scores" />
                </div>
              )}
            </More>
            {(!moves || draft.steam) && !lists && <BoardSteam value={draft.steam} onChange={(steam) => set({ steam })} wrong={wrongSteam} resets={resets(draft)} game={game} has={steam} />}
          </div>
        </div>
        <aside className="does">
          {open && <Trial moves={moves} mode={draft.mode} order={draft.order} shown={draft.shown} next={timed && !once && !(draft.one_period && draft.mode !== "total") ? names[draft.period as keyof typeof names] : undefined} />}
          {barred && <p className="quiet small">Only an owner or an admin of {app.workspace.name} can change this board.</p>}
          {open && once && !(from1 && until1) && <p className="quiet small">A board with fixed dates needs a start and an end.</p>}
          {wrongGame && <p className="quiet small">Under “Who sends the scores”, two numbers are needed first.</p>}
          {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
          {old ? <SaveRow dirty={dirty} {...save.button} disabled={stops}>Save the board</SaveRow> : <div className="save-row"><Button type="submit" kind="main" {...save.button} disabled={stops}>Make the board</Button></div>}
          <div className="stack">
            <h2><Sign of="board" />What this board does</h2>
            <div aria-live="polite">{wrong ? <Wrong>{wrong}</Wrong> : <Rules reads={said?.boards[0]!.reads ?? old?.reads ?? ""} />}</div>
            {!old && <p className="quiet small">Its rules can change until the first result.</p>}
          </div>
        </aside>
      </form>
      {asked === "keep" && (
        <Ask title={`Delete old ${period}s for good?`} yes="Save and delete" busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(undefined), save.clear())}>
          <p>{Number(draft.keep_periods) === 1 ? `Only the last ${period} and the current one are kept.` : `Only the last ${draft.keep_periods} ${period}s and the current one are kept.`} All older results on this board are deleted, with their team scores. Players keep their points and prizes.</p>
          <p>That can start at the next daily clean-up, and you cannot undo it. To keep a file of them, download your data first.</p>
        </Ask>
      )}
      {asked === "game" && (
        <Ask title="Let the game send the scores?" yes={old ? "Save the board" : "Make the board"} calm busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(undefined), save.clear())}>
          <p>Anyone with a public key of this app can send scores here, and they can be faked. The app and our embed mark it “Not checked”. Not for games made for children.</p>
          <Need of="guest" />
        </Ask>
      )}
    </Page>
  );
}

/** Rules that few boards need. They open on request, and a closed one says when something in it stops the save. */
function More({ title, start, wrong, children }: { title: string; start: boolean; wrong?: boolean; children: ReactNode }) {
  // Only how it starts. Then the person opens and closes it.
  const [open] = useState(start);
  return (
    <details className="more" open={open}>
      <summary>{title}{wrong && <State is="warn">needs a change</State>}</summary>
      <div className="stack">{children}</div>
    </details>
  );
}

const OTHERS = [{ player: "Wren", score: 90 }, { player: "Finch", score: 55 }, { player: "Kite", score: 38 }];
/** The rules at work: two results of one made-up player arrive, and the board keeps what it would keep. The words are there at once, and only the picture takes its time. */
function Trial({ moves, mode, order, shown, next }: { moves: boolean; mode: BoardLine["mode"]; order: BoardLine["order"]; shown: BoardLine["shown"]; next?: string }) {
  const [turn, setTurn] = useState(0);
  const [second, setSecond] = useState(true);
  const before = useRef("");
  const [one, two] = twoResults(mode, order);
  const wanted = `${mode} ${order} ${turn}`;
  useEffect(() => {
    const was = before.current;
    before.current = wanted;
    if (!was || was === wanted || still()) return setSecond(true);
    setSecond(false);
    const timer = setTimeout(() => setSecond(true), 900);
    return () => clearTimeout(timer);
  }, [wanted]);
  const score = second ? holds(mode, order, one, two) : one;
  const write = (n: number) => formatScore(n, badUnit(shown.unit ?? "") ? { ...shown, unit: null } : shown);
  const all = [...OTHERS, { player: "Robin", score }].sort((a, b) => (order === "high" ? b.score - a.score : a.score - b.score));
  const did = {
    best: ["It stays.", moves ? `It is worse, so it waits behind the ${write(one)}.` : "It is worse, so it changes nothing."],
    first: ["It stays.", "It is better, but it comes later and changes nothing."],
    latest: ["It stands for now.", "It has a higher version, so it takes the place, although it is worse."],
    total: ["It counts.", `It is added, and the total is ${write(one + two)}.`],
  }[mode];
  return (
    <Stage className="trial" title="Two results arrive" side={<Button icon="arrows-clockwise" onClick={() => setTurn(turn + 1)}>Send again</Button>}>
      <Roost birds={spread(all, order).map((bird) => ({ ...bird, says: `${bird.player} ${write(bird.score)}` }))} me="Robin" hit={`${wanted} ${second}`} />
      <p className="now"><b>{write(score)}</b> <span>Robin is {nth(1 + all.findIndex(({ player }) => player === "Robin"))} of {all.length}</span></p>
      <ol aria-live="polite">
        {[one, two].map((sent, i) => (
          <li key={i} className={(i === 1) === second ? "here" : ""}>Robin sends <span className="mono">{write(sent)}</span>. {did[i]}</li>
        ))}
      </ol>
      {next && (
        <div className="next small">
          <span>The next {next}</span>
          <Roost birds={[]} />
          <span className="sr">starts with nobody on the list.</span>
        </div>
      )}
      <p className="quiet small">Made-up players. One egg is one player, and Robin is the blue one.</p>
    </Stage>
  );
}

const PARTS = ["second", "tenth", "hundredth", "millisecond"];
const SAMPLE = 83456;
const badUnit = (unit: string) => /[\x00-\x1f\x7f]/.test(unit);

/** How people read a score. The score itself stays the whole number that your server sends. */
function ShownFields({ shown, onChange }: { shown: BoardLine["shown"]; onChange: (shown: BoardLine["shown"]) => void }) {
  const { as, decimals, unit } = shown;
  return (
    <More title="How a score is shown" wrong={badUnit(unit ?? "")} start={as !== "number" || !!decimals || !!unit}>
        <Pick label="A score is" value={as} onChange={(as) => onChange({ ...shown, as })} options={[{ value: "number", label: "A number" }, { value: "time", label: "A time" }]} />
        <Pick
          label={as === "time" ? "One point of the score is" : "Digits after the point"}
          value={String(decimals)}
          onChange={(value) => onChange({ ...shown, decimals: Number(value) })}
          options={PARTS.map((part, i) => ({ value: String(i), label: as === "time" ? `1 ${part}` : String(i) }))}
        />
        <Field label="Unit" hint="Stands after the score, such as m or points. Empty is no unit." value={unit ?? ""} maxLength={12} autoComplete="off" wrong={unit && badUnit(unit) ? "Send a short plain text." : undefined} onChange={(unit) => onChange({ ...shown, unit: unit || null })} />
        <p aria-live="polite">
          A score of <code>{SAMPLE}</code> shows as <b className="mono">{formatScore(SAMPLE, shown)}</b>.
        </p>
    </More>
  );
}

/** What is wrong with the last place that a prize reaches, or nothing. */
function wrongPrize(prizes: PrizeDraft[], i: number) {
  const { to } = prizes[i]!;
  return wrongNumber(to, 1, 100) ?? (i && Number(to) <= Number(prizes[i - 1]!.to) ? "Use a higher place than the prize before." : undefined);
}

function PrizeFields({ prizes, period, wrong, onChange }: { wrong: boolean; prizes: PrizeDraft[]; period: "day" | "week" | "month" | "season" | "board"; onChange: (prizes: PrizeDraft[]) => void }) {
  const { at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const change = (at: number, part: Partial<PrizeDraft>) => onChange(prizes.map((one, i) => (i === at ? { ...one, ...part } : one)));
  return (
    <More title={`Prizes when ${period === "board" ? "the" : "a"} ${period} ends`} wrong={wrong} start={prizes.length > 0}>
        <Loaded from={setup} height="6rem">
          {(goods) => {
            const [first] = kindsIn(goods, ["currency", "item"], true);
            if (!first && !prizes.length) return <p className="quiet">A prize is points of a currency or an item, so make one of them first.</p>;
            const last = prizes.at(-1);
            return (
              <div className="stack">
                <p className="hint">The top places get points or an item, once, when the {period} {period === "board" ? "ends" : "is over"}.</p>
                {prizes.map((prize, i) => (
                  <div key={keyOf(prize)} className="stack group" role="group" aria-label={`Prize ${i + 1}`}>
                    <Num label="Up to place" hint={i ? `From place ${Number(prizes[i - 1]!.to) + 1 || "?"}.` : "From place 1."} least={1} most={100} value={prize.to} onChange={(to) => change(i, { to })} />
                    {prize.to.trim() && !wrongNumber(prize.to, 1, 100) && wrongPrize(prizes, i) && <Wrong>{wrongPrize(prizes, i)}</Wrong>}
                    <div className="gift">
                      <OneGift goods={goods} kinds={["currency", "item"]} bundles most={MOST_PRIZE} value={prize} onChange={(part) => change(i, part)} />
                    </div>
                    <div>
                      <Button kind="plain" icon="trash" aria-label={`Remove prize ${i + 1}`} onClick={(e) => takeOut(e.currentTarget, () => onChange(prizes.filter((_, at) => at !== i)))}>
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
                {prizes.length < 5 && first && (
                  <div>
                    <Button icon="plus" data-add="" onClick={() => onChange([...prizes, { to: String(Math.min(100, (Number(last?.to) || 0) + 1)), kind: last?.kind ?? first, key: last?.key ?? goods.currencies.find(({ off }) => !off)?.key ?? "", amount: (last?.kind ?? first) === "item" ? "1" : "10" }])}>
                      Add a prize
                    </Button>
                  </div>
                )}
              </div>
            );
          }}
        </Loaded>
    </More>
  );
}

/** What the server says about a board or a reward, a sentence on each line. */
export const Rules = ({ reads }: { reads: string }) => <ul className="rules">{reads.split(/(?<=\.) /).map((line) => <li key={line}><Words>{line}</Words></li>)}</ul>;

/** Minutes, typed as hours. */
export const toMinutes = (text: string, most: number) => Math.min(most, Math.max(0, Math.round(Number(text.replace(",", ".")) * 60) || 0));
export const hours = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);
/** Keeps what the person types until they leave the field or press Enter, which also saves the form, so that "1." and an empty field are fine on the way. */
export function Hours({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <Field label={label} className="mono" inputMode="decimal" autoComplete="off" value={text} onChange={setText} onKeyDown={(e) => e.key === "Enter" && onChange(text)} onBlur={() => (onChange(text), setText(value))} />;
}

/* A moment in UTC, as a person writes it: 2027-03-01 or 2027-03-01 18:00. */
const WRITTEN = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/;
export function momentOf(text: string) {
  const [, day, time = "00:00"] = WRITTEN.exec(text.trim()) ?? [];
  const at = day ? Date.parse(`${day}T${time}Z`) : Number.NaN;
  // A day that does not exist, such as 30 February, moves to another one.
  return Number.isNaN(at) || dateOf(at) !== day ? null : new Date(at).toISOString();
}
export const written = (iso: string | null | undefined) => (iso ? iso.replace("T", " ").replace(/(:00)?(\.\d+)?Z$/, "") : "");
export const Moment = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => (
  <Field label={label} className="mono" placeholder="2027-03-01 18:00" value={value} onChange={onChange} maxLength={19} autoComplete="off" spellCheck={false} wrong={value.trim() && !momentOf(value) ? "Write a date such as 2027-03-01, with a time if you like." : undefined} />
);

/* ---- Look at a board ---- */

/** The first day of the period that a moment is in. Before the first season it gives the first one. */
const periodAt = (board: BoardLine, at: number) => startOf(board, at) ?? board.season_start!;
/** The first day of the next period, or of the one before. */
const move = (board: BoardLine, day: string, by: 1 | -1) => (by > 0 ? dateOf(endOf(board, day)) : periodAt(board, Date.parse(day) - 1));
const dated = (day: string, how: Intl.DateTimeFormatOptions) => new Date(day).toLocaleDateString("en", { ...how, timeZone: "UTC" });
/** A period in words, from its first day. */
function named(board: BoardLine, day: string) {
  if (board.period === "once") return `${written(board.starts)} to ${written(board.ends)} UTC`;
  if (board.period === "month") return dated(day, { month: "long", year: "numeric" });
  if (board.period === "season") return [day, dateOf(endOf(board, day) - 1)].map((end) => dated(end, { day: "numeric", month: "short", year: "numeric" })).join(" to ");
  return dated(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

const VIEWS: View[] = [
  { at: "", label: "Ranking", sign: "board", also: "" },
  { at: "teams", label: "Teams", sign: "team", also: "" },
  { at: "spread", label: "Spread", sign: "limit", also: "" },
  { at: "past", label: "Past lists", sign: "dates", also: "" },
  { at: "waiting", label: "Waiting", sign: "waiting", also: "" },
  { at: "unusual", label: "Unusual", sign: "unusual", also: "" },
  { at: "rules", label: "Rules", sign: "docs", also: "" },
];

export function BoardPage() {
  const { app, at } = useApp();
  const { board: key } = useParams();
  const { hash } = useLocation();
  const [query] = useSearchParams();
  const [marked, setMarked] = useState(0);
  const [waits, setWaits] = useState({ of: 0, soon: false });
  const [turn, setTurn] = useState(0); // A yes can mark a score, and then the list of marks is read again.
  const { may } = app;
  const board = app.boards.find((one) => one.key === key);
  // Only such a board can show the ratings of a ladder. Undefined while that is not known.
  const setup = useData<Rewards>(board?.mode === "latest" ? `${at}/setup` : null);
  if (!board) return <NoBoard />;
  const ladder = board.mode !== "latest" ? null : setup.data && (setup.data.ladders.find((one) => one.board === board.key) ?? null);
  const change = may.boards && (!board.unchecked || may.manage);
  const waiting = board.unchecked && !board.archived; // Another board may open here, and the count of the last one stays in `waits`.
  const there: Record<string, boolean | undefined> = { "": true, rules: true, teams: board.teams, spread: board.buckets, past: hasPeriods(board) && board.period !== "once", waiting: waiting && (board.proof || waits.of > 0), unusual: !!board.unusual };
  const views = VIEWS.filter(({ at }) => there[at]);
  const view = views.find(({ at }) => at === query.get("view"))?.at ?? "";
  /** The creation and the player that somebody follows stay in the address. */
  const to = (at: string) => {
    const next = new URLSearchParams(query);
    if (at) next.set("view", at);
    else next.delete("view");
    return { search: next.size ? `?${next}` : "", hash };
  };
  return (
    <Page
      title={board.title}
      about={`Keeps ${keeps(board)}. ${board.order === "high" ? "More" : "Less"} is better.${board.public ? " Anyone with a public key of this app can read it." : ""}`}
      action={
        <div className="row">
          {board.public && !board.creations && <Go to="share" icon={SIGN.share}>Share</Go>}
          {change && <Go to="edit" icon={SIGN.change}>Change</Go>}
        </div>
      }
    >
      {board.archived && (
        <div className="note">
          <Icon name="minus-circle" />
          <p>This board is archived. It takes no new results, {windowOf(board) ? "so its list becomes empty as time passes" : "and its list can still be read"}.{board.proof && " Scores that wait for your server can't be answered while it's closed."}{change && <> <Link to="edit">Open it again</Link></>}</p>
        </div>
      )}
      {ladder && (
        <div className="note">
          <Icon name={SIGN.ladder} />
          <p>This board shows the ratings of the ladder {ladder.title}. Only results of matches change it. <Link to={`/app/${app.id}/rooms/+ladders#ladder-${ladder.key}`}>Open the ladder</Link></p>
        </div>
      )}
      {board.unchecked && (
        <div className="note">
          <Icon name="warning-circle" />
          <p><b>Not checked.</b> The game sends these scores itself, so they can be faked.{may.manage && <> <Link to={`/app/${app.id}/players?made`}>Remove players that the game made</Link></>}</p>
        </div>
      )}
      {waiting && waits.of > 0 && view !== "waiting" && (
        <div className={waits.soon ? "note warn" : "note"}>
          <Icon name={waits.soon ? SIGN.warning : SIGN.waiting} />
          <p>{waits.of === 1 ? "One score waits" : `${count(waits.of)} scores wait`} for your server.{waits.soon && <b> The oldest one is deleted within a day.</b>} <Link to={to("waiting")} state={{ view: true }}>Look at {waits.of === 1 ? "it" : "them"}</Link></p>
        </div>
      )}
      <div className="viewed">
        <ViewLinks label="About this board" views={views} now={view} to={to} of={{ waiting: waits.of || undefined, unusual: marked || undefined }} />
        <div className="view">
          {view !== "waiting" && view !== "unusual" && view !== "rules" && (board.creations ? <PlacesOfCreation key={board.key} board={board} view={view} back={to("")} /> : <Places key={board.key} board={board} view={view} back={to("")} ladder={ladder} />)}
          {/* These two are there from the start, because the numbers beside their links come from them. */}
          {waiting && <div hidden={view !== "waiting"}><div className="view"><WaitingScores key={`waiting ${board.key}`} board={board} named={(period) => named(board, period)} onCount={setWaits} onMark={() => setTurn((n) => n + 1)} /></div></div>}
          {!!board.unusual && <div hidden={view !== "unusual"}><div className="view"><UnusualScores key={`unusual ${board.key} ${turn}`} board={board} named={(period) => named(board, period)} onCount={setMarked} /></div></div>}
          {view === "rules" && (
            <div className="view">
              <Part sign="docs" title="The rules of this board">
                <Rules reads={board.reads} />
                {change && <div><Go to="edit" icon={SIGN.change}>Change them</Go></div>}
              </Part>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}

const idIn = (hash: string) => {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return ""; // Somebody cut the address in the middle of a letter.
  }
};

/**
 * The player id after the # of the address. A whole secret is none: it leaves the address at once, also when a link brought it.
 * A field asks `refuse` about each new text, and clears itself at a yes.
 */
export function useHashId() {
  const { hash } = useLocation();
  const go = useNavigate();
  const id = idIn(hash);
  const secret = isSecret(hash) || isSecret(id);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!secret) return void (id && setRefused(false)); // Another player was picked, so the words are old.
    setRefused(true);
    go({ hash: "" }, { replace: true });
  }, [secret, id]);
  const refuse = (text: string) => {
    const is = isSecret(text);
    setRefused(is);
    return is;
  };
  return { id: secret ? "" : id, refused, refuse };
}

/**
 * The place of a player who is not on the first page. It reads at once, and then half way between two answers of the list,
 * so that both together stay at one read every 5 seconds. A POST, so that no address holds the id.
 */
function useFound(path: string, body: string | null, beat: unknown) {
  const [state, setState] = useState<{ body: string; data?: Found; problem?: Problem }>();
  const [turn, setTurn] = useState(0);
  const known = useRef<string>(null);
  useEffect(() => {
    if (!body) return void (known.current = null);
    const stop = new AbortController();
    const read = () =>
      api<Found>(path, { method: "POST", body: JSON.parse(body), signal: stop.signal }).then(
        (data) => ((known.current = body), setState({ body, data })),
        (problem) => stop.signal.aborted || ((known.current = body), setState((old) => ({ body, data: old?.body === body ? old.data : undefined, problem }))),
      );
    const timer = setTimeout(read, known.current === body ? 5000 : 0);
    return () => (clearTimeout(timer), stop.abort());
  }, [path, body, beat, turn]);
  const now = state?.body === body ? state : undefined;
  return { data: now?.data, problem: now?.problem, reload: () => ((known.current = null), setTurn((n) => n + 1)) };
}

/** What the list shows: one answer, and the lines around a player who is further down. */
type Shown = { query: string; top: Top; id: string; far?: Found };

/** A board with a list for each creation shows one of them. Its code stands in the address, so that a link can name it. */
type InView = { board: BoardLine; view: string; back: { search: string; hash: string } };
function PlacesOfCreation({ board, view, back }: InView) {
  const { app } = useApp();
  const [query, setQuery] = useSearchParams();
  const creation = query.get("creation") ?? "";
  const [text, setText] = useState(creation);
  useEffect(() => setText(creation), [creation]);
  const code = text.toUpperCase().replace(/[\s-]/g, "");
  return (
    <>
      <form className="ask" onSubmit={(e) => (e.preventDefault(), code && setQuery({ creation: code }, { replace: true }))}>
        <Field label="Which creation" hint="The code of what was played, such as a level." className="mono" placeholder="8 letters and digits" autoComplete="off" spellCheck={false} maxLength={20} value={text} onChange={setText} />
        <Button type="submit" disabled={!code || code === creation}>Show its list</Button>
      </form>
      {creation ? (
        <Places key={creation} board={board} view={view} back={back} creation={creation} />
      ) : (
        <Empty sign="creation" title="A list for each creation">
          <p className="quiet">Every creation has places of its own here. Write its code above to see them. <Link to={`/app/${app.id}/creations`}>See the creations</Link></p>
        </Empty>
      )}
    </>
  );
}

function Places({ board, view, back, creation, ladder }: InView & { creation?: string; ladder?: LadderLine | null }) {
  const { app, at } = useApp();
  const now = Date.now() + (app.ahead ?? 0); // A test app has a clock of its own.
  const present = periodAt(board, now);
  const last = periodAt(board, now + board.opens_before * 60_000); // The newest one that can hold a result.
  const word = board.period;
  const passes = windowWords(board);
  const [picked, setDay] = useState<string>(); // Undefined is the present one, so an open page moves on with the clock.
  const day = picked ?? present;
  const open = (period: string) => setDay(period === present ? undefined : period);
  const picker = useRef<HTMLDivElement>(null);
  const opened = useRef(false); // A past list was opened from its view, so the keyboard goes on at the days.
  useEffect(() => {
    if (!view && opened.current) picker.current?.focus({ preventScroll: true });
    opened.current = false;
  }, [view]);
  const [typed, setTyped] = useState("");
  const [segment, setSegment] = useState("");
  const wrongSegment = typed !== "" && !/^[A-Za-z0-9_-]{1,32}$/.test(typed);
  const step = (by: 1 | -1) => {
    const next = move(board, day, by);
    open(next);
    if (by > 0 ? next >= last : isFirst(board, next)) picker.current?.focus({ preventScroll: true }); // The button is off now, and would drop the keyboard.
  };
  const period = periodOf(board, day);
  const query = new URLSearchParams({ ...(period && { period }), ...(segment && { segment }), ...(creation && { creation }) }).toString();
  const base = `${at}/boards/${board.key}`;

  // Who is followed stands after the # of the address, which a browser never sends.
  const go = useNavigate();
  const { id: follow, refused, refuse } = useHashId();
  const setFollow = (id: string) => go({ hash: id && `#${encodeURIComponent(id)}` }, { replace: true });

  const [apart, setApart] = useState(false); // The followed player is not on the first page, so two reads take turns.
  const closed = !!board.archived && !passes; // No result comes in and none leaves, so one read is enough.
  const top = useData<Top>(view ? null : `${base}/top?${query}`, closed ? undefined : apart ? 10_000 : 5000);
  const far = !!follow && !!top.data && !top.data.list.some(({ player }) => player === follow);
  if (far !== apart) setApart(far);
  const found = useFound(`${base}/find`, far ? JSON.stringify({ player: follow, period, segment: segment || undefined, creation }) : null, top.data);

  /* The list waits while somebody is on it, or while it has a further page. The field above always shows the newest. */
  const [more, setMore] = useState<{ query: string; list: PlaceLine[]; next: string | null; pages: number }>();
  const below = more?.query === query ? more : undefined;
  const [busy, setBusy] = useState(false);
  const on = useRef({ pointer: false, keys: false });
  const hold = (who: "pointer" | "keys", is: boolean) => ((on.current[who] = is), setBusy(on.current.pointer || on.current.keys));
  const live: Shown | undefined = top.data && { query, top: top.data, id: follow, far: found.data };
  const [kept, setKept] = useState<Shown>();
  if (live && (kept?.query !== query || (!busy && !below && (kept.top !== live.top || kept.id !== live.id || kept.far !== live.far)))) setKept(live);
  const shown = live && (kept?.query === query ? kept : live);
  const around = shown && (shown.id === follow && shown.far ? shown.far : live.far)?.list;
  const lines = shown ? merge(shown.top.list, below?.list ?? [], around ?? []) : [];
  const waits = shown ? changes(merge(shown.top.list, around ?? []), merge(live.top.list, live.far?.list ?? [])) : 0;

  const page = (from: string) => api<Top>(`${base}/top?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(query)), from })}`);
  const next = useAct(async (from: string) => {
    const { list, next } = await page(from);
    setMore({ query, list: [...(below?.list ?? []), ...list], next, pages: (below?.pages ?? 0) + 1 });
    setReached(list.find(({ player }) => !lines.some((line) => line.player === player)) ?? list[0]);
  }, null);
  const section = useRef<HTMLElement>(null);
  // "Show more" is gone after the last page, so the keyboard goes on at the first new line.
  const [reached, setReached] = useState<PlaceLine>(); // A line and not its id, so that each press counts.
  useLayoutEffect(() => void (reached && section.current?.querySelector<HTMLElement>(`tr[data-player="${CSS.escape(reached.player)}"] a`)?.focus({ preventScroll: true })), [reached]);
  const take = useAct(async () => {
    if (!live) return;
    section.current?.focus({ preventScroll: true }); // The button goes away.
    if (below) {
      // Who left the first page stands on a later one, so those are read again too.
      const all: PlaceLine[] = [];
      let from = live.top.next;
      for (let i = 0; i < below.pages && from; i++) {
        const { list, next } = await page(from);
        all.push(...list);
        from = next;
      }
      setMore({ query, list: all, next: from, pages: below.pages });
    }
    setKept(live);
  }, null);
  const from = below ? below.next : shown?.top.next;
  const empty = !!live && !live.top.list.length;

  const which =
    board.period === "once" ? (
      <p className="when">
        <b>{now < beginOf(board, day) ? "Not begun yet" : now < endOf(board, day) ? "On now" : "Over"}</b> <span className="quiet small">{named(board, day)}</span>
      </p>
    ) : passes ? (
      <p className="when">
        <b>{first(passes)}</b> <span className="quiet small">{top.data?.since ? `since ${dated(top.data.since, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} UTC` : "\u00a0"}</span>
      </p>
    ) : hasPeriods(board) && (
      <div className="days" role="group" aria-label={`Which ${word}`} ref={picker} tabIndex={-1}>
        <Button icon="arrow-left" aria-label="Earlier" disabled={isFirst(board, day)} onClick={() => step(-1)} />
        <p aria-live="polite">
          <b>{day !== present ? named(board, day) : day > dateOf(now) ? "The first season" : word === "day" ? "Today" : `This ${word}`}</b>
          <span className="quiet small">{day === present ? named(board, day) : day > present ? "Not begun yet" : "Over"}{board.one_period && !isFirst(board, day) ? ` and the ${word} before` : ""}</span>
        </p>
        <Button icon="arrow-right" aria-label="Later" disabled={day >= last} onClick={() => step(1)} />
      </div>
    );
  if (view)
    return (
      <div className="view" key={view}>
        {view !== "past" && which && <div className="row which">{which}{segment && view === "spread" && <span className="quiet small">Only the group <span className="mono">{segment}</span></span>}</div>}
        {view === "teams" && <TeamsOfBoard key={period} board={board} base={base} period={period} />}
        {view === "spread" && <Spread base={base} query={query} step={board.order === "high" ? -1 : 1} shown={board.shown} every={closed ? undefined : 30_000} />}
        {view === "past" && <Past board={board} base={base} before={present} open={day} onOpen={(period) => (open(period), (opened.current = true), go(back, { state: { view: true } }))} />}
      </div>
    );
  return (
    <div className="view">
      <Perch
        query={query}
        board={board}
        live={live}
        birds={live ? merge(live.top.list, live.far?.list ?? [], below?.list ?? []) : []}
        follow={follow}
        onFollow={setFollow}
        refused={refused}
        refuse={refuse}
        found={found}
        side={which}
        segment={
          board.segment && (
            <form className="segment" onSubmit={(e) => (e.preventDefault(), wrongSegment || setSegment(typed))}>
              <Field label="Only one group" hint={<>The <code>segment</code> sent with the scores, such as DE. Leave it empty to see everyone.</>} className="mono" autoComplete="off" spellCheck={false} value={typed} wrong={wrongSegment ? "Letters, numbers, _ and - only." : undefined} onChange={setTyped} onBlur={() => wrongSegment || setSegment(typed)} />
            </form>
          )
        }
      />
      <Loaded from={top} height="24rem">
        {() =>
          empty ? (
            <Empty sign="board" title={passes ? `Nobody${segment && ` in ${segment}`} in the ${passes}` : segment ? `Nobody in ${segment} yet` : board.period === "all" ? "Nobody yet" : "Nobody in this period"}>
              {board.archived ? (
                <p className="quiet">The board is archived, so no result can come in.</p>
              ) : creation ? (
                <p className="quiet">The list fills as scores come in with <code>creation</code> and this code. A new version of it starts with an empty list.</p>
              ) : board.proof ? (
                <p className="quiet">The list fills when your server says yes to a score that your game sent.</p>
              ) : board.unchecked ? (
                <p className="quiet">The list fills as your game sends scores with a <Link to={`/app/${app.id}/keys/public`}>public key</Link>.</p>
              ) : ladder ? (
                <p className="quiet">The list fills when a match of the ladder {ladder.title} ends with a result. Your server can't send scores here.</p>
              ) : (
                (ladder === null || board.mode !== "latest") && (
                  <>
                    <p className="quiet">The list fills as your server sends results. This call sends one, and it counts.</p>
                    <Sample board={board} />
                  </>
                )
              )}
            </Empty>
          ) : (
            <section
              className="places-list"
              aria-label="Places"
              ref={section}
              tabIndex={-1}
              onPointerEnter={(e) => e.pointerType === "mouse" && hold("pointer", true)}
              onPointerLeave={() => hold("pointer", false)}
              onFocus={(e) => e.target !== e.currentTarget && e.target.matches(":focus-visible") && hold("keys", true)}
              onBlur={(e) => e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== e.currentTarget || hold("keys", false)}
            >
              <div className="row waits">
                <p className="quiet small">
                  {waits > 0 && <><b>{count(waits)} {waits === 1 ? "change waits" : "changes wait"}.</b> </>}
                  {busy ? "The list stands still while you are on it." : below ? "The list stands still while it has more than one page." : !board.archived && "New results show by themselves. Press a line to follow its player."}
                </p>
                <span className="sr" role="status">{waits > 0 && "The list has changes that wait."}</span>
                {waits > 0 && <Button {...take.button} onClick={() => take.act()}>Show {waits === 1 ? "it" : "them"}</Button>}
              </div>
              {take.problem && <Trouble problem={take.problem} />}
              <Lines key={query} board={board} lines={lines} follow={follow} onFollow={setFollow} />
              {from && <div><Button {...next.button} onClick={() => next.act(from)}>Show more</Button></div>}
              {next.problem && <Trouble problem={next.problem} />}
              {app.may.clear && (
                <div className="row">
                  <ExportButton href={`${base}/csv?${query}`}>Save this list as CSV</ExportButton>
                  <p className="quiet small">Every player on it, with your player IDs, so keep it safe.</p>
                </div>
              )}
            </section>
          )
        }
      </Loaded>
    </div>
  );
}

/**
 * The field of a board: everybody in view on one wire, who stands at its two ends, and the player that somebody follows.
 * Another list starts the wire anew. All else stays, or the controls that chose the list would lose the keyboard.
 */
function Perch({ query, board, live, birds, follow, onFollow, refused, refuse, found, side, segment }: { query: string; board: BoardLine; live?: Shown; birds: PlaceLine[]; follow: string; onFollow: (id: string) => void; refused: boolean; refuse: (text: string) => boolean; found: ReturnType<typeof useFound>; side: ReactNode; segment: ReactNode }) {
  const { app } = useApp();
  const [id, setId] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(follow);
  useEffect(() => {
    // The form and the answer take the place of each other. What had the keyboard is gone then.
    if (was.current !== follow && document.activeElement === document.body) box.current?.querySelector<HTMLElement>(follow ? "button" : "input")?.focus({ preventScroll: true });
    was.current = follow;
    if (!follow) setId("");
  }, [follow]);
  const write = (score: number) => formatScore(score, board.shown);
  const player = (id: string) => <Link className="mono" to={`/app/${app.id}/players#${encodeURIComponent(id)}`} title={id}>{id}</Link>;
  const of = live?.top.of ?? 0;
  const [best] = birds;
  const end = birds.reduce<PlaceLine | undefined>((low, line) => (!low || line.place >= low.place ? line : low), undefined);
  const firsts = birds.filter(({ place }) => place === 1).length;

  const list = live?.far?.list ?? live?.top.list ?? [];
  const i = list.findIndex((line) => line.player === follow);
  const me = list[i];
  const place = live?.far?.place ?? me?.place;
  // The server says it for a player further down. On the first page it can be counted, once the players with the same place are all there.
  const better = live?.far?.better ?? (me && (list.at(-1)!.place > me.place || !live!.top.next) ? Math.floor((100 * (of - list.filter((line) => line.place <= me.place).length)) / of) : undefined);
  const gap = me ? gapOf(board, list, i, write) : "";

  return (
    <Stage className={`perch ${follow ? "following" : ""}`} title={live ? !of ? `Nobody has a place ${windowOf(board) ? "now" : "yet"}` : <><Figure n={of} /> {of === 1 ? "player has" : "players have"} a place</> : "Places"} side={side}>
      <Roost key={query} birds={spread(birds, board.order).map((line) => ({ ...line, says: `${nth(line.place)} ${line.player} ${write(line.score)}` }))} me={follow} ready={!!live} hit={best?.player} onPick={(id) => onFollow(id === follow ? "" : id)} />
      <div className="edges">
        {end && end !== best && (
          <p>
            <b><Figure n={end.score} text={write(end.score)} /></b>
            <span><span className="quiet small">{birds.length < of ? "last in view, " : "last, "}{nth(end.place)}</span> {player(end.player)}</span>
          </p>
        )}
        {best && (
          <p className="best">
            <b><Figure n={best.score} text={write(best.score)} /></b>
            <span><span className="quiet small">{firsts > 1 ? `first, with ${count(firsts - 1)} more` : "first"}</span> {player(best.player)}</span>
          </p>
        )}
      </div>
      {(best || follow || segment) && <div className="follow" ref={box}>
        {follow ? (
          <div className="mine">
            {place && <span className="big"><Figure n={place} text={nth(place)} /></span>}
            <div className="where">
              <p>{player(follow)}{me ? <> has <span className="mono">{write(me.score)}</span></> : live && (!far(live, follow) || live.far) && !found.problem ? " has no place on this list" : ""}</p>
              {me && <p className="quiet">{[shares(list, i) ? "Shares the place" : "", gap, better === undefined ? "" : `ahead of ${better}% of the players`].filter(Boolean).map((part, n) => (n ? part : first(part))).join(", ")}</p>}
              {!me && live && !live.far && !found.problem && <p className="quiet">Looking for the place.</p>}
              {found.problem && <Wrong>{found.problem.message}</Wrong>}
            </div>
            <div className="row">
              {found.problem && <Button icon="arrows-clockwise" onClick={found.reload}>Try again</Button>}
              <Button icon="x" onClick={() => onFollow("")}>Stop following</Button>
            </div>
            <span className="sr" role="status">{place ? `${follow} is ${nth(place)} of ${count(of)}` : ""}</span>
          </div>
        ) : best && (
          <form className="ask" onSubmit={(e) => (e.preventDefault(), id.trim() && onFollow(id.trim()))}>
            <Field label="Follow a player" hint="Their place stays in view while the others move." className="mono" placeholder="the id from your game" value={id} autoComplete="off" spellCheck={false} onChange={(text) => setId(refuse(text) ? "" : text)} />
            <Button type="submit" disabled={!id.trim()}>Follow</Button>
          </form>
        )}
        {segment}
      </div>}
      {refused && <Wrong>{SECRET_REFUSED}</Wrong>}
    </Stage>
  );
}
const far = ({ top }: Shown, id: string) => !top.list.some(({ player }) => player === id);

/** The periods that are over and hold entries, the newest first. Each one opens in the ranking. */
function Past({ board, base, before, open, onOpen }: { board: BoardLine; base: string; before: string; open: string; onOpen: (period: string) => void }) {
  const pages = usePaged((from) => `${base}/periods?limit=12${from ? `&from=${from}` : ""}`, ({ periods }: Periods) => periods, ({ period }) => period);
  return (
    <Part sign="dates" title={`Past ${board.period}s`}>
      <Loaded from={pages.first} height="8rem">
        {(data) => {
          const over = pages.list(data).filter(({ period }) => period < before);
          return (
            <>
              {over.length ? (
                <ul className="holds" ref={pages.rows}>
                  {over.map(({ period, of }) => (
                    <li key={period}>
                      <p>
                        <b>{named(board, period)}</b>{" "}
                        <span className="quiet small">
                          {count(of)} {of === 1 ? "player has" : "players have"} a place
                        </span>
                      </p>
                      {period === open ? (
                        <State is="good">open now</State>
                      ) : (
                        <Button onClick={() => onOpen(period)}>
                          Open<span className="sr"> {named(board, period)}</span>
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                !pages.from(data) && <p className="quiet">No {board.period} before this one has a result. When one ends, you find it here.</p>
              )}
              {pages.foot(data)}
            </>
          );
        }}
      </Loaded>
    </Part>
  );
}

/** The scores that nobody has are part of the picture, as long as the range is small. */
function withGaps(buckets: Buckets["buckets"], step: 1 | -1) {
  const [first, last] = [buckets[0]!.score, buckets.at(-1)!.score];
  const size = Math.abs(last - first) + 1;
  if (size > 100) return buckets;
  const known = new Map(buckets.map(({ score, count: n }) => [score, n]));
  return Array.from({ length: size }, (_, i) => ({ score: first + i * step, count: known.get(first + i * step) ?? 0 }));
}

function Spread({ base, query, step, shown, every }: { every?: number; base: string; query: string; step: 1 | -1; shown: BoardLine["shown"] }) {
  const buckets = useData<Buckets>(`${base}/buckets?${query}`, every);
  return (
    <Part sign="limit" title="How many players have each score">
      <Loaded from={buckets} height="14rem">
        {({ buckets }) =>
          buckets.length ? (
            <Bars what="How many players have each score" names={["Score", "Players"]} bars={withGaps(buckets, step).map(({ score, count: n }) => ({ name: formatScore(score, shown), value: n, about: <span>{count(n)} {n === 1 ? "player" : "players"}</span> }))} note="The best score is on the left." />
          ) : (
            <p className="quiet">No score yet.</p>
          )
        }
      </Loaded>
    </Part>
  );
}

/** The lines of the list. A line that moved slides to its place, and one with another score is lit for a moment. A press on a line follows its player. */
function Lines({ board, lines, follow, onFollow }: { board: BoardLine; lines: PlaceLine[]; follow: string; onFollow: (id: string) => void }) {
  const { app } = useApp();
  const body = useRows<HTMLTableSectionElement>();
  const before = useRef<Map<string, number>>(null);
  useLayoutEffect(() => {
    const old = before.current;
    before.current = new Map(lines.map(({ player, score }) => [player, score]));
    if (!old) return;
    const rows = new Map([...body.current!.rows].map((row) => [row.dataset.player, row]));
    // A further page brings many new lines. Only what changed among the old ones is news.
    for (const { player, score } of lines) if (old.has(player) && old.get(player) !== score) light(rows.get(player)!);
  }, [lines.map(({ player, score }) => `${player} ${score}`).join("\n")]);

  const second = board.ties === "tiebreak" || lines.some(({ tiebreak }) => tiebreak !== 0);
  const wide = 5 + Number(second) + Number(board.one_period);
  return (
    <table className="table places">
      <caption className="sr">{board.title}</caption>
      <thead>
        <tr>
          <th scope="col" className="n">Place</th>
          <th scope="col">Player</th>
          <th scope="col" className="n">To the one ahead</th>
          <th scope="col" className="n">Score</th>
          {second && <th scope="col" className="n">Second number</th>}
          {board.one_period && <th scope="col">Period</th>}
          <th scope="col"><span className="sr">Follow</span></th>
        </tr>
      </thead>
      <tbody ref={body}>
        {lines.map((line, i) => {
          const mine = line.player === follow;
          const out = leftOut(lines, i);
          const above = lines[i - 1];
          const gap = !above ? (lines[1]?.place === 1 ? "level" : "leads") : out ? "" : above.score === line.score ? (above.place === line.place ? "level" : "level, and the second number decides") : formatScore(Math.abs(above.score - line.score), board.shown);
          return (
            <Fragment key={line.player}>
              {out > 0 && <tr className="out"><td colSpan={wide}>{count(out)} {out === 1 ? "player" : "players"} with better results {out === 1 ? "stands" : "stand"} between</td></tr>}
              <tr data-player={line.player} className={mine ? "is-mine" : ""} onClick={(e) => (e.target as Element).closest("a, button") || getSelection()?.toString() || onFollow(mine ? "" : line.player)}>
                <td data-name="Place" className="n place"><Figure n={line.place} /></td>
                <td data-name="Player" className="who">
                  <span className="row">
                    <Link className="whole mono" to={`/app/${app.id}/players#${encodeURIComponent(line.player)}`}>{line.player}</Link>
                    {line.name && <Named name={line.name} tag={line.tag} label={line.label} />}
                    {line.hidden && <State is="none">hidden from {line.hidden}</State>}
                  </span>
                </td>
                <td data-name="To the one ahead" className="n gap">{/\d/.test(gap) ? gap : <span className="word">{gap}</span>}</td>
                <td data-name="Score" className="n score"><Figure n={line.score} text={formatScore(line.score, board.shown)} /></td>
                {second && <td data-name="Second number" className="n also">{count(line.tiebreak)}</td>}
                {board.one_period && <td data-name="Period" className="mono also">{line.period}</td>}
                <td className="end">
                  <Button kind="plain" aria-pressed={mine} onClick={() => onFollow(mine ? "" : line.player)}>{mine ? "Following" : "Follow"}<span className="sr"> {line.player}</span></Button>
                </td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
