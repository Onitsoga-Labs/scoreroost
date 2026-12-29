import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { MOST as FAR } from "../worker/app-object/day";
import type { GoalGiven, LeagueGroup, PlayerInfo, PlayerProgress, PointsHistory, StreakChanged } from "../worker/contract";
import { isQuest } from "../worker/goal-words";
import { Words, useApp } from "./app";
import { api, useAct } from "./api";
import { light } from "./motion";
import { type Changed, backOf, covered } from "./player-place";
import { signed } from "./setup-form";
import { usePost } from "./shared";
import { SIGN } from "./signs";
import { tell, tellProblem } from "./tell";
import { Ask, Button, Field, Figure, Fold, Fresh, Icon, Loaded, Meter, Named, Num, Part, Pick, State, Trouble, When, Wire, Wrong, addTo, count, wrongNumber } from "./ui";
import { iconIn } from "../worker/looks";
import { Kind, OnWall } from "./badge";
import "./player.css";

/* What a player has besides entries, and what the developer can do for them: streaks, balances, achievements, hiding and move codes. */

const DID = { done_today: ["good", "done"], open: ["wait", "still open"], broken: ["bad", "broken"] } as const;

/** Why a balance changed, from the code in its ledger line. */
const why = (code: string) => {
  const [kind, ...rest] = code.split(":");
  const name = rest.join(":");
  return kind === "on" ? `by \`${name}\` that day` : kind === "goal" ? `from the achievement \`${name}\`` : kind === "rule" ? `by the rule \`${name}\`` : kind === "call" ? `your server, \`${name}\`` : kind === "app" ? `changed here by a member, \`${name}\`` : kind === "merge" ? "from a merge" : kind === "import" ? "loaded from before" : kind === "buy" ? `bought \`${name}\`` : kind === "code" ? `with the gift code \`${name}\`` : kind === "prize" ? `a prize on the board \`${name}\`` : kind === "message" ? "a gift in a message" : kind === "news" ? "a gift in news" : kind === "purchase" ? `bought at a store, \`${name}\`` : kind === "refund" ? `taken back after a store refund, \`${name}\`` : kind === "tournament" ? `the tournament \`${rest[0]}\`, a fee or a prize` : code;
};

/* An Undo comes from a message, and another player may be open by then. The page then reads again. */
const undone = new EventTarget();
export const useUndone = (read: () => unknown) =>
  useEffect(() => {
    undone.addEventListener("undone", read);
    return () => undone.removeEventListener("undone", read);
  }, []);
/** Undo asks the server by itself, and says how it ended. */
export const undoing = <T,>(call: () => Promise<T>, words: (said: T) => string) => ({
  label: "Undo",
  run: () => void call().then((said) => (undone.dispatchEvent(new Event("undone")), tell(words(said))), tellProblem),
});

type Streak = PlayerProgress["streaks"][number];
type Currency = PlayerProgress["currencies"][number];
type Goal = PlayerProgress["goals"][number];
type League = NonNullable<PlayerProgress["leagues"]>[number];

/** Lights what a change just reached or lost. */
function Lit({ by, children }: { by: string | number; children: ReactNode }) {
  const it = useRef<HTMLSpanElement>(null);
  const was = useRef(by);
  useLayoutEffect(() => {
    if (was.current !== by) light(it.current!);
    was.current = by;
  }, [by]);
  return <span className="p-can-light" ref={it}>{children}</span>;
}

export function Progress({ player }: { player: string }) {
  const { app, at } = useApp();
  const find = usePost(() => api<PlayerProgress>(`${at}/players/progress`, { method: "POST", body: { player } }));
  const progress = find.data;
  useUndone(find.reload);
  const may = app.may.manage && app.status === "live";
  const [taking, setTaking] = useState<Goal>();
  const take = useAct(async (goal: Goal) => {
    const said = await api<{ removed: boolean }>(`${at}/players/remove-goal`, { method: "POST", body: { player, goal: goal.goal } });
    await find.reload();
    setTaking(undefined);
    return said.removed;
  }, (removed, goal) => (removed ? `${goal.title} is taken back.` : "The player had nothing from that."));
  // `key`: one for one gift, so a second press after a lost answer counts once.
  const [giving, setGiving] = useState<{ goal: Goal; key: string }>();
  const give = useAct(async ({ goal, key }: { goal: Goal; key: string }) => {
    const said = await api<GoalGiven>(`${at}/players/give-goal`, { method: "POST", body: { player, key, goal: goal.goal, level: goal.level + 1 } });
    await find.reload();
    setGiving(undefined);
    return said.duplicate || said.given;
  }, (given, { goal }) => (given ? `The player has ${nameOf(goal)}.` : "The player had it already."));
  if (!progress) return <Loaded from={find} height="24rem">{() => null}</Loaded>;
  const { streaks, currencies, goals, counters = [], leagues = [] } = progress;
  // What the player has comes first.
  const begun = goals.filter((goal) => goal.shared || goal.level > 0 || goal.steps.some((step) => step.count > 0)).sort((a, b) => Number(b.level > 0) - Number(a.level > 0));
  const rest = goals.filter((goal) => !begun.includes(goal));
  const have = goals.filter((goal) => goal.level > 0);
  const fold = rest.length > 3; // A few stand open. A calendar of 30 days does not.
  const list = (goals: Goal[]) => (
    <ul className="wall">
      {goals.map((goal) => (
        <OneGoal key={goal.goal} goal={goal} onTake={may ? () => setTaking(goal) : undefined} onGive={may ? () => setGiving({ goal, key: crypto.randomUUID() }) : undefined} />
      ))}
    </ul>
  );
  return (
    <>
      {/* A change that worked, and then a read that did not: the old numbers stay, and this says so. */}
      {find.problem && <Trouble problem={find.problem} retry={find.reload} />}
      {streaks.length > 0 && (
        <Part sign="streak" title="Streaks" side={<p className="quiet small">Days are counted here as if the player were in UTC.</p>}>
          <ul className="p-has">
            {streaks.map((streak) => (
              <li key={streak.streak}>
                <Run streak={streak} />
                {may && <Mend player={player} streak={streak} onChanged={find.reload} />}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {currencies.length > 0 && (
        <Part sign="currency" title="Balances">
          <ul className="p-has">
            {currencies.map((currency) => (
              <Balance key={currency.currency} currency={currency}>
                {currency.lines.length > 0 && <History player={player} currency={currency.currency} title={currency.title} latest={currency.lines[0]!.number} />}
                {may && <Change player={player} what={{ currency: currency.currency }} title={currency.title} has={currency.balance} level={currency.level} least={0} onChanged={find.reload} />}
              </Balance>
            ))}
          </ul>
        </Part>
      )}
      {goals.length > 0 && (
        <Part sign="achievement" title="Achievements & quests" side={<p className="quiet small">{count(have.length)} of {count(goals.length)} reached</p>}>
          {(begun.length > 0 || !fold) && list(fold ? begun : [...begun, ...rest])}
          {fold && (
            <details>
              <summary>{count(rest.length)} not begun</summary>
              {list(rest)}
            </details>
          )}
        </Part>
      )}
      {counters.length > 0 && (
        <Part sign="counter" title="Counters">
          <ul className="p-has">
            {counters.map((counter) => (
              <li key={counter.counter}>
                <header>
                  <h3 className="long">{counter.title}</h3>
                  {counter.shared && <span className="quiet small">one for everyone</span>}
                </header>
                <p className="p-much">
                  <b><Figure n={counter.value} /></b>
                  {counter.most < FAR && <span className="quiet">of {count(counter.most)}</span>}
                </p>
                {counter.most < FAR && counter.most > counter.least && <Meter at={(counter.value - counter.least) / (counter.most - counter.least)} />}
                {counter.next_at && <p className="quiet small">Changes by itself <When time={counter.next_at} ahead={app.ahead} /></p>}
                {may && <Change player={player} what={{ counter: counter.counter }} title={counter.title} has={counter.value} least={counter.least} most={counter.most} shared={counter.shared} onChanged={find.reload} />}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {leagues.length > 0 && (
        <Part sign="league" title="Leagues">
          <ul className="p-has">
            {leagues.map((league) => (
              <InLeague key={league.league} player={player} league={league} />
            ))}
          </ul>
        </Part>
      )}
      {giving && (
        <Ask title={`Give ${nameOf(giving.goal)}?`} yes="Give it" calm busy={give.busy} problem={give.problem} onYes={() => give.act(giving)} onNo={() => (setGiving(undefined), give.clear())}>
          <p>The player gets all that reaching it gives, and your webhook for it hears so. You can take it back, but what it gave stays with the player.</p>
        </Ask>
      )}
      {taking && (
        <Ask title={`Take back ${taking.title}?`} yes="Take it back" busy={take.busy} problem={take.problem} onYes={() => take.act(taking)} onNo={() => (setTaking(undefined), take.clear())}>
          <p>Its count starts from 0. What it gave stays with the player, and doing it again gives it again. You cannot undo it.</p>
        </Ask>
      )}
    </>
  );
}

const FIT = 14; // Eggs in one row, also on a small phone.
/** A run as its days. Which days it had is not in the answer, only how many, the last one, and what stands between that one and today. */
function Run({ streak }: { streak: Streak }) {
  const { app } = useApp();
  const { run, best, freezes, last, state, every } = streak;
  const week = every === "week";
  const [unit, now] = week ? ["week", "this week"] : ["day", "today"];
  const units = (n: number) => `${count(n)} ${unit}${n === 1 ? "" : "s"}`;
  const missed = covered(streak, Date.now() + (app.ahead ?? 0));
  const days = Math.min(run, FIT);
  const done = state === "done_today";
  return (
    <>
      <header>
        <h3 className="long">{streak.title}</h3>
        <span className="row">
          {streak.unchecked && <State is="warn">not checked</State>}
          {last === null && !run ? <State is="none">not begun</State> : <State is={DID[state][0]}>{DID[state][1]}{state !== "broken" && ` ${now}`}</State>}
        </span>
      </header>
      <p className="p-much"><b><Figure n={run} /></b> <span className="quiet">{unit}{run === 1 ? "" : "s"} in a row</span></p>
      {run > 0 && (
        <>
          <span className="eggs p-run" aria-hidden="true">
            {Array.from({ length: days }, (_, i) => <i key={i - days} className={`did ${done && i === days - 1 ? "now" : ""}`} />)}
            {Array.from({ length: Math.min(missed, 7) }, (_, i) => <i key={`x${i}`} className="froze" />)}
            {!done && <i key="now" className="open" />}
          </span>
          <p className="quiet small">
            One egg is one {unit}{run > FIT && `, and these are the last ${FIT}`}. {done ? `The blue one is ${now}.` : `The empty place is ${now}.`}
            {missed > 0 && ` The flat marks are ${units(missed)} without it. A freeze or a day off covered ${missed === 1 ? "it" : "each"}.`}
          </p>
        </>
      )}
      <dl className="facts small-facts">
        <div><dt><Icon name="snowflake" /> Freezes left</dt><dd><Figure n={freezes} /></dd></div>
        <div><dt>Best run</dt><dd className="mono">{count(best)}</dd></div>
        <div><dt>Last counted</dt><dd className="mono">{last ? `${week ? "week of " : ""}${last}` : "never"}</dd></div>
      </dl>
    </>
  );
}

function Balance({ currency, children }: { currency: Currency; children: ReactNode }) {
  const { app } = useApp();
  const { title, balance, level, next_at, lines: [last] } = currency;
  return (
    <li>
      <header>
        <h3 className="long">{title}</h3>
        {level !== null && <Lit by={level}><b><Icon name="stairs" /> Level {count(level)}</b></Lit>}
      </header>
      <p className="p-much"><b><Figure n={balance} /></b></p>
      {level !== null && (
        <>
          <Wire at={next_at ? balance / next_at : 1} lit />
          <p className="quiet small">{next_at !== null ? <><span className="mono">{count(next_at - balance)}</span> to level {count(level + 1)}, at <span className="mono">{count(next_at)}</span></> : "the highest level"}</p>
        </>
      )}
      <p className="quiet small">
        {last ? <>Last change: <span className="mono">{signed(last.amount)}</span>, <Words>{why(last.why)}</Words>, <When time={last.at} ahead={app.ahead} /></> : "No change in the last year."}
      </p>
      {children}
    </li>
  );
}

/** How many have it. A shared one is reached together. */
const rarity = ({ rare, levels, shared }: Goal) => (shared ? "All players reached it together." : `${rare < 2 ? "Nobody else has" : `${count(rare)} players have`} ${levels > 1 ? "this level" : "it"}.`);
const day = (time: string) => time.slice(0, 10);

/** A goal with levels is given a level at a time. */
const nameOf = ({ title, level, levels }: Goal) => (levels > 1 ? `level ${level + 1} of ${title}` : title);

function OneGoal({ goal, onTake, onGive }: { goal: Goal; onTake?: () => void; onGive?: () => void }) {
  const { level, levels, done, done_at, steps, starts, ends, resets, secret, shared, unchecked, drawn } = goal;
  const some = level > 0 || steps.some((step) => step.count > 0);
  const [only] = steps;
  const when = [resets !== "never" && `new each ${resets}`, starts && `from ${day(starts)}`, ends && `until ${day(ends)}`].filter(Boolean).join(", ");
  return (
    <OnWall {...goal} icon={iconIn(goal.icon)}>
      {(isQuest(goal) || shared || secret || unchecked) && (
        <p className="signs quiet small">
          {(isQuest(goal) || shared) && <span><Kind goal={goal} />{when && `, ${when}`}</span>}
          {secret && <span className="kind"><Icon name="eye-slash" />secret{level ? "" : ", so the player does not see it yet"}</span>}
          {drawn !== undefined && <State is={drawn ? "good" : "none"} icon={SIGN.dates}>{drawn ? "drawn today" : "not drawn today"}</State>}
          {unchecked && <State is="warn">not checked</State>}
        </p>
      )}
      {level > 0 && (
        <p className="small">
          <Lit by={`${done} ${level}`}>
            <State is="good">{levels > 1 ? `Level ${level} of ${levels}` : "Reached"}{done_at && <>&nbsp;on <time dateTime={done_at}>{day(done_at)}</time></>}</State>
          </Lit>
          <span className="quiet"> · {rarity(goal)}</span>
        </p>
      )}
      {!done && steps.length === 1 && (
        <>
          <p className="far"><Icon name="lock-simple" /><span><span className="mono"><Figure n={only!.count} /> of {count(only!.of)}</span>{level > 0 && ` for level ${level + 1}`}</span></p>
          <Meter at={only!.count / only!.of} />
        </>
      )}
      {!done && steps.length > 1 && (
        <ul className="step-list small">
          {steps.map((step) => (
            <li key={step.on}>
              <Icon name={step.count >= step.of ? "check" : "lock-simple"} />
              <code className="long">{step.on}</code>
              <span className="mono"><Figure n={step.count} /> of {count(step.of)}</span>
            </li>
          ))}
        </ul>
      )}
      {!shared && ((onGive && !done) || (onTake && some)) && (
        <div className="row p-quiet-act">
          {onGive && !done && (
            <Button kind="plain" icon={SIGN.gives} aria-label={`Give ${nameOf(goal)}`} onClick={onGive}>
              {levels > 1 ? `Give level ${level + 1}` : "Give"}
            </Button>
          )}
          {onTake && some && (
            <Button kind="plain" aria-label={`Take back ${goal.title}`} onClick={onTake}>
              Take back
            </Button>
          )}
        </div>
      )}
    </OnWall>
  );
}

function InLeague({ player, league }: { player: string; league: League }) {
  const { app } = useApp();
  const { place, of, goes_up: up, goes_down: down } = league;
  return (
    <li>
      <header>
        <h3 className="long">{league.title}</h3>
        <b>{league.name}</b>
      </header>
      {place === null ? (
        <p className="quiet">In no group this week.</p>
      ) : (
        <>
          <p className="p-much"><b className="mono">{count(place)}</b> <span className="quiet">of {count(of)} in the group</span></p>
          <Wire at={of > 1 ? (of - place) / (of - 1) : 1} lit />
          <p className="quiet small">The egg is this player, on the way from the last place to the first. If the week ended now, {count(up)} would go up a tier and {count(down)} down.</p>
        </>
      )}
      <p className="quiet small">The week ends <When time={league.ends_at} ahead={app.ahead} />.</p>
      {place !== null && <Group player={player} league={league.league} title={league.title} />}
    </li>
  );
}

/** A player's ledger of one currency, newest first. Read when it is first opened, and again after a change. */
export function History({ player, currency, title, latest }: { player: string; currency: string; title: string; latest: number }) {
  const { app, at } = useApp();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<PointsHistory>();
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<string>(undefined); // Where the last read began, so that another try reads the same lines.
  const read = useAct(async (from?: string) => {
    last.current = from;
    const page = await api<PointsHistory>(`${at}/players/history`, { method: "POST", body: { player, currency, limit: 20, from } });
    const put = () => setHistory((old) => ({ ...page, lines: [...(from && old ? old.lines : []), ...page.lines] }));
    if (from) addTo(list.current, put);
    else put();
  }, null);
  // A change that comes while a page is on its way is read after it, or the list would stay without it.
  const seen = useRef<number>(undefined);
  useEffect(() => {
    if (!open) return void (seen.current = undefined);
    if (read.busy || seen.current === latest) return;
    seen.current = latest;
    void read.act();
  }, [open, latest, read.busy]);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>History of {title}</summary>
      {!history ? (
        read.problem ? (
          <Trouble problem={read.problem} retry={() => read.act()} />
        ) : (
          <div role="status" className="loading" style={{ height: "10rem" }}>
            <span className="sr">Loading</span>
          </div>
        )
      ) : (
        <div className="stack tight">
          {history.lines.length ? (
            <ul className="lines amounts" ref={list}>
              {history.lines.map((line, i) => (
                <li key={i}>
                  <b className="mono">{signed(line.amount)}</b>
                  <p className="quiet">
                    <Words>{why(line.reason)}</Words>, <When time={line.at} ahead={app.ahead} />
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet small">No change in the last year.</p>
          )}
          {history.next && (
            <div>
              <Button {...read.button} onClick={() => read.act(history.next!)}>
                Show more
              </Button>
            </div>
          )}
          {read.problem && <Trouble problem={read.problem} retry={() => read.act(last.current)} />}
        </div>
      )}
    </details>
  );
}

/** Gives a player freezes, or sets their run again after something that was not their fault. */
function Mend({ player, streak, onChanged }: { player: string; streak: Streak; onChanged: () => Promise<unknown> }) {
  const { at } = useApp();
  // A run that broke is why most people come here.
  const [what, setWhat] = useState<"freezes" | "run">(streak.state === "broken" ? "run" : "freezes");
  const [number, setNumber] = useState(what === "freezes" ? "1" : "");
  // As for points: one key for one change.
  const key = useRef<string>(undefined);
  const most = what === "freezes" ? 100 : 100_000;
  const save = useAct(async () => {
    const said = await api<StreakChanged>(`${at}/players/streaks`, { method: "POST", body: { player, key: (key.current ??= crypto.randomUUID()), streak: streak.streak, [what]: Number(number) } });
    key.current = undefined;
    setNumber("");
    await onChanged();
    const holds = (n: number) => `${count(n)} ${n === 1 ? "freeze" : "freezes"}`;
    tell(
      said.duplicate ? "That change was made already."
        : what === "run" ? `${streak.title} now has a run of ${count(said.run)}.`
        : said.freezes === streak.freezes ? `${streak.title} holds ${holds(said.freezes)}, and that is the most it allows.`
        : `${streak.title} now holds ${holds(said.freezes)}.`,
    );
  }, null);
  const changed = () => ((key.current = undefined), save.clear());
  const ready = !wrongNumber(number, 1, most);
  const [before, now] = streak.every === "week" ? ["last week", "this week"] : ["yesterday", "today"];
  return (
    <details>
      <summary>Repair the run or give freezes<span className="sr">, {streak.title}</span></summary>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), ready && !save.busy && save.act())}>
        <Pick label="What to do" hideLabel value={what} onChange={(what) => (changed(), setWhat(what), setNumber(what === "freezes" ? "1" : ""))} options={[{ value: "freezes", label: "Give freezes" }, { value: "run", label: "Repair the run" }]} />
        <Num
          label={what === "freezes" ? "Freezes to give" : `The run at the end of ${before}`}
          hint={what === "freezes" ? "The player never holds more than the streak allows." : `It takes the place of the run up to then. What counted ${now} adds to it.`}
          least={1}
          most={most}
          value={number}
          onChange={(value) => (changed(), setNumber(value))}
        />
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <div>
          <Button type="submit" {...save.button} disabled={!ready}>
            {what === "run" ? (ready ? `Set the run to ${count(Number(number))}` : "Set the run") : ready ? `Give ${count(Number(number))} ${Number(number) === 1 ? "freeze" : "freezes"}` : "Give freezes"}
          </Button>
        </div>
      </form>
    </details>
  );
}

type What = { currency: string } | { counter: string };
const MOST = 1_000_000_000; // As the API takes it.

/**
 * Gives or takes points, or changes a counter. Both ways are equally near, and it says where the number ends before the press.
 * A balance ends at 0, and a counter at its own two ends. Only points keep a reason.
 */
function Change({ player, what, title, has, level, least, most = Infinity, shared, onChanged }: { player: string; what: What; title: string; has: number; level?: number | null; least: number; most?: number; shared?: true; onChanged: () => Promise<unknown> }) {
  const { at } = useApp();
  const points = "currency" in what;
  const [way, setWay] = useState<"give" | "take">("give");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("support");
  // One key for one change: a second press after a lost answer counts once. Other words make it another change.
  const key = useRef<string>(undefined);
  const fits = !wrongNumber(amount, 1, MOST);
  const wanted = has + (way === "give" ? 1 : -1) * (fits ? Number(amount) : 0);
  const ends = Math.min(most, Math.max(least, wanted));
  const all = points && way === "take" && wanted < 0; // More than there is, so all of it goes.
  const save = useAct(async () => {
    const by = way === "give" ? Number(amount) : -Number(amount);
    const said = await api<Changed>(`${at}/players/${points ? "points" : "counters"}`, {
      method: "POST",
      body: { player, key: (key.current ??= crypto.randomUUID()), ...what, ...(points ? { amount: by, reason, to_zero: all } : { add: by }) },
    }).catch(async (problem) => {
      if (problem.code === "not_enough") await onChanged(); // So that the page says what is there now.
      throw problem;
    });
    key.current = undefined;
    setAmount("");
    await onChanged();
    if (said.duplicate) return tell("That change was made already.");
    if (!points) return tell(`${title} is now ${count(said.value!)}.`);
    const words = ({ amount, balance }: Changed) => `${amount! < 0 ? "Took" : "Gave"} ${count(Math.abs(amount!))}. ${title} is now ${count(balance!)}.`;
    const moved = said.level === undefined || said.level === null || level === undefined || level === null || said.level === level ? "" : said.level > level ? ` Level ${said.level} is reached.` : ` The player is back on level ${said.level}.`;
    const back = backOf(said, level);
    const body = { player, key: crypto.randomUUID(), ...what, amount: back, reason: "undo" };
    tell(`${words(said)}${moved}`, back ? undoing(() => api<Changed>(`${at}/players/points`, { method: "POST", body }), (said) => (said.duplicate ? "That change was made already." : words(said))) : undefined);
  }, null);
  const typed = <T extends string>(set: (value: T) => void) => (value: T) => ((key.current = undefined), save.clear(), set(value));
  const badReason = !!reason && !/^[A-Za-z0-9_-]{1,32}$/.test(reason);
  const none = fits && ends === has;
  const ready = fits && !none && (!points || (!!reason && !badReason));
  const words = points ? { give: "Give", take: "Take" } : { give: "Add", take: "Take away" };
  return (
    <details>
      <summary>{points ? "Give or take" : "Change"} {title}</summary>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), ready && !save.busy && save.act())}>
        {shared && <p className="small">This counter is one for everyone, so a change shows for all players.</p>}
        <Pick label="Which way" hideLabel value={way} onChange={typed((way: "give" | "take") => setWay(way))} options={[{ value: "give", label: words.give }, { value: "take", label: words.take }]} />
        <Num label="How many" least={1} most={MOST} value={amount} onChange={typed(setAmount)} />
        {points && (
          <Field
            label="Reason"
            hint="A short code that stays in the history. Keep it free of anything about the person."
            className="mono"
            value={reason}
            onChange={typed(setReason)}
            maxLength={32}
            autoComplete="off"
            spellCheck={false}
            wrong={badReason ? "Use letters, numbers, _ or -." : undefined}
          />
        )}
        <p className="small quiet" aria-live="polite">
          {!fits ? (way === "take" ? `It has ${count(has)} now and stops at ${count(least)}.` : most < FAR ? `It has ${count(has)} now and stops at ${count(most)}.` : `It has ${count(has)} now.`)
            : none ? `It is ${count(has)} already, and goes no further.`
            : <>From <span className="mono">{count(has)}</span> to <b className="mono">{count(ends)}</b>{wanted !== ends && ", where it stops"}.</>}
        </p>
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <div>
          <Button type="submit" {...save.button} disabled={!ready}>
            {words[way]}{all && has > 0 ? ` all ${count(has)}` : fits && ` ${count(Number(amount))}`}
          </Button>
        </div>
      </form>
    </details>
  );
}

/** The group in which the player is this week. Read when it is first opened. */
function Group({ player, league, title }: { player: string; league: string; title: string }) {
  const { at } = useApp();
  const [group, setGroup] = useState<LeagueGroup>();
  const find = useAct(async () => setGroup(await api<LeagueGroup>(`${at}/players/league`, { method: "POST", body: { player, league } })), null);
  return (
    <details onToggle={(e) => e.currentTarget.open && !group && find.act()}>
      <summary>The group in {title}</summary>
      <Loaded from={{ data: group, problem: find.problem, reload: () => void find.act() }} height="10rem">
        {(group) => (
        <div className="stack">
          <table className="table board">
            <thead>
              <tr>
                <th scope="col" className="n">Place</th>
                <th scope="col">Player</th>
                <th scope="col">Name in public answers</th>
                <th scope="col" className="n">Score</th>
              </tr>
            </thead>
            <tbody>
              {group.list.map((member) => (
                <tr key={member.player} className={member.player === player ? "lit" : ""}>
                  <td data-name="Place" className="n">{count(member.place)}</td>
                  <td data-name="Player" className="mono long">
                    {member.player === player ? (
                      <b>{member.player} (this player)</b>
                    ) : (
                      // The id stands after the #, which a browser never sends.
                      <Link className="whole" to={`#${encodeURIComponent(member.player)}`}>
                        {member.player}
                      </Link>
                    )}
                    {member.name && <> <Named name={member.name} tag={member.tag} label={member.label} /></>}
                  </td>
                  <td data-name="Public name" className="mono long alias">{member.handle}</td>
                  <td data-name="Score" className="n">{count(member.score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </Loaded>
    </details>
  );
}

const FROM = {
  nobody: "Everyone sees them.",
  public: "Public lists, the embed and new score cards leave them out. Everyone else keeps their place. You still see them, and so do they.",
  everyone: "Only they see themselves, in the place that they would have. Every other read counts the board without them, also your lists.",
};
export type From = keyof typeof FROM;
export const HIDE = [
  { value: "nobody", label: "Not hidden", about: FROM.nobody },
  { value: "public", label: "Hidden from the public", about: FROM.public },
  { value: "everyone", label: "Hidden from everyone", about: FROM.everyone },
] as const;

export const HIDDEN = { nobody: "You don't hide this player any more.", public: "The player is hidden from the public.", everyone: "The player is hidden from everyone." };

/** Saves with one press, because Undo is one press too. */
export function Hide({ info, onHidden }: { info: PlayerInfo; onHidden: (from: From) => void }) {
  const { app, at } = useApp();
  const now: From = info.hidden ?? "nobody";
  // What the person chose last. The arrow keys go through the choices, so one can come while the one before is still on its way.
  const [wanted, setWanted] = useState<From>();
  const save = useAct(async (from: From, before: From) => {
    const put = (from: From) => api(`${at}/players/hidden`, { method: "POST", body: { player: info.player, from } });
    await put(from);
    onHidden(from);
    tell(HIDDEN[from], undoing(() => put(before), () => HIDDEN[before]));
  }, null);
  const choose = (from: From) => (save.clear(), setWanted(from));
  useEffect(() => {
    if (!wanted || save.busy) return;
    if (save.problem || wanted === now) setWanted(undefined);
    else void save.act(wanted, now);
  }, [wanted, save.busy]);
  return (
    <Part sign="hidden" title="Who sees this player">
      <p className="quiet">Hide a player who cheats. Their results stay.</p>
      {info.hidden_by_player && (
        <div className="stack tight">
          <p><State is="none" icon="eye-slash">Hidden by the player</State></p>
          <p className="small">They took themself off the public boards, and only they can undo that. What you choose here counts on top of it.</p>
        </div>
      )}
      <Pick label="Who sees this player" hideLabel value={wanted ?? now} onChange={choose} options={info.hidden_by_player ? HIDE.map((one) => (one.value === "nobody" ? { ...one, label: "Not hidden by you", about: "Only the player's own choice counts." } : one)) : [...HIDE]} />
      {!app.test_of && app.boards.some(({ steam }) => steam) && <p className="quiet small">When you hide a player whose scores go to Steam, we ask Steam to remove them there too. The player can notice that.</p>}
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </Part>
  );
}

/** A pause while a question about the player is open: what is there is kept until its own end date, and nothing new is taken. Undo is one press, so it does not ask. */
export function Restrict({ info, onChange }: { info: PlayerInfo; onChange: (since: string | undefined) => void }) {
  const { app, at } = useApp();
  const on = !!info.restricted_since;
  const put = (on: boolean) => api(`${at}/players/restricted`, { method: "POST", body: { player: info.player, on } });
  const said = (on: boolean) => (on ? "This player is only kept now." : "New results of this player count again.");
  const save = useAct(async (next: boolean) => {
    await put(next);
    onChange(next ? new Date(Date.now() + (app.ahead ?? 0)).toISOString() : undefined);
    tell(said(next), undoing(() => put(!next), () => said(!next)));
  }, null);
  return (
    <Part sign="locked" title="Only keep this player">
      <p className="quiet">{on ? "Nothing new about this player is saved. What is here stays until its own end date, even on your boards." : "Stop saving anything new while you look into a question from the player. What is here stays until its own end date, even on your boards, so hide them too if you have to."}</p>
      <div><Button {...save.button} onClick={() => save.act(!on)}>{on ? "Save new results again" : "Only keep this player"}</Button></div>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </Part>
  );
}

/** For a player whose secret somebody else has. */
export function EndSecrets({ player }: { player: string }) {
  const { at } = useApp();
  const [asked, setAsked] = useState(false);
  const end = useAct(async () => {
    const { ended } = await api<{ ended: boolean }>(`${at}/players/end-secrets`, { method: "POST", body: { player } });
    setAsked(false);
    return ended;
  }, (ended) => (ended ? "The player is signed out everywhere." : "This player had no secret to end."));
  return (
    <Part sign="leave" title="Sign out everywhere">
      <p className="quiet">Use it when somebody else got into this player's game. The game on every device loses its secret.</p>
      <div><Button kind="danger" onClick={() => setAsked(true)}>Sign this player out</Button></div>
      {asked && (
        <Ask sign="leave" title="Sign this player out everywhere?" yes="Sign the player out" busy={end.busy} problem={end.problem} onYes={end.act} onNo={() => (setAsked(false), end.clear())}>
          <p>The player comes back with a passkey, a recovery code or a new sign-in. A guest without one of these cannot, so make a recovery code first. You cannot undo it.</p>
        </Ask>
      )}
    </Part>
  );
}

export function MoveCode({ player }: { player: string }) {
  const { at } = useApp();
  const [code, setCode] = useState<{ kind: "move" | "recovery"; code: string }>();
  const [asked, setAsked] = useState(false);
  const make = useAct(async (kind: "move" | "recovery") => {
    const said = await api<{ code: string }>(`${at}/players/move-code`, { method: "POST", body: { player, kind } });
    setCode({ kind, code: said.code });
    setAsked(false);
  }, (_, kind) => `The ${kind} code is made. It shows once.`);
  return (
    <Part title="Move to a new device">
      <p className="quiet">The player types a code on the new device. A new code ends the last one of its kind.</p>
      <Fold title="How a code works"><p className="quiet small">Your server sends us the code that the player typed, and we answer with their ID. A move code works for 10 minutes, and a recovery code until it is used.</p></Fold>
      {code ? (
        <Fresh title={code.kind === "move" ? "A move code, for 10 minutes" : "A recovery code, with no end"} onDone={() => setCode(undefined)}>
          <p>Give it to this player only. We keep its hash, so nobody can show it again.</p>
          <p className="code-shown mono">{code.code}</p>
        </Fresh>
      ) : (
        <div className="row">
          <Button {...make.button} onClick={() => make.act("move")}>
            Make a move code
          </Button>
          <Button onClick={() => setAsked(true)}>Make a recovery code</Button>
        </div>
      )}
      {make.problem && !asked && <Wrong>{make.problem.message}</Wrong>}
      {asked && (
        <Ask title="Make a recovery code?" calm yes="Make the code" busy={make.busy} problem={make.problem} onYes={() => make.act("recovery")} onNo={() => (setAsked(false), make.clear())}>
          <p>It works until it is used. A recovery code that the player has already stops working.</p>
        </Ask>
      )}
    </Part>
  );
}
