import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { DAY, MOST } from "../worker/app-object/day";
import type { Played, Rewards } from "../worker/contract";
import { PLAY_STEPS } from "../worker/numbers";
import { Words, useApp } from "./app";
import { BROKEN, type Problem, api, isProblem } from "./api";
import { go } from "./motion";
import { type Kind, type Line, toRule, wrongName } from "./reward-kit";
import { NAME, type Now, WHY, actionsOf, movesOf, startOf } from "./setup-form";
import { Button, Figure, Go, Num, Pick, Stage, State, Steps, Suggest, Trouble, Wire, count, wrongNumber } from "./ui";

/*
 * One made-up player on the page of the rewards. Each press is one more step, and the engine runs all of them again:
 * worker/app-object/play.ts. The page keeps only the list of steps.
 */

type Step = { do: string; amount: number } | { day: true };

/** What the page shows of the player, and the way to press. */
export type Try = ReturnType<typeof useTry>;
export function useTry(data: Rewards) {
  const { at } = useApp();
  const [steps, setSteps] = useState<Step[]>([]);
  const [shown, setShown] = useState<{ said: Played; steps: number; lit: Set<string>; turn: number }>();
  const [problem, setProblem] = useState<Problem>();
  const list = useRef(steps); // The newest list, for an answer that comes later.
  const [going, waits] = [useRef(false), useRef(false)];

  /** One call at a time. What is pressed meanwhile goes with the next one, so no answer can come out of order, and a fast hand costs few calls. */
  const ask = async () => {
    waits.current = true;
    if (going.current) return;
    going.current = true;
    for (let more = false; waits.current; more = true) {
      if (more) await new Promise((then) => setTimeout(then, 120)); // The first press is asked at once. The ones after it gather.
      waits.current = false;
      const mine = list.current;
      if (!mine.length) continue;
      const answer = await api<Played>(`${at}/play`, { method: "POST", body: { steps: mine } }).catch((fault): Problem => (isProblem(fault) ? fault : BROKEN));
      if (list.current[0] !== mine[0]) continue; // The player started over.
      if (isProblem(answer)) setProblem(answer);
      else {
        setProblem(undefined);
        // Several steps may have come together, so all that is not as it was lights up.
        setShown((old) => ({ said: answer, steps: mine.length, lit: changed(old?.said.progress ?? startOf(data), answer), turn: (old?.turn ?? 0) + 1 }));
      }
    }
    going.current = false;
  };
  const put = (next: Step[]) => ((list.current = next), setSteps(next), void ask());

  // A reward that was turned off, or changed by somebody else: the same steps, on the rewards as they are now.
  const rules = JSON.stringify([data.streaks, data.currencies, data.goals, data.counters, data.rules, data.leagues].map((lines) => (lines as Line[]).map(toRule)));
  const before = useRef(rules);
  useEffect(() => {
    if (before.current !== rules && list.current.length) void ask();
    before.current = rules;
  }, [rules]);

  return {
    steps,
    shown,
    problem,
    now: shown?.said.progress ?? startOf(data),
    press: (step: Step) => list.current.length < PLAY_STEPS && put([...list.current, step]),
    again: () => void ask(),
    startOver: () => (put([]), setShown(undefined), setProblem(undefined)),
  };
}

/** The rows that are not as they were. */
function changed(before: Now, { progress, moved }: Played) {
  const lit = new Set([...moved.rules, ...moved.trials].map((key) => `rules-${key}`));
  for (const key of moved.leagues) lit.add(`leagues-${key}`);
  const look = <Item,>(kind: Kind, old: Item[] = [], now: Item[] = [], name: (one: Item) => string) => {
    const was = new Map(old.map((one) => [name(one), JSON.stringify(one)]));
    for (const one of now) if (was.has(name(one)) && was.get(name(one)) !== JSON.stringify(one)) lit.add(`${kind}-${name(one)}`);
  };
  look("streaks", before.streaks.map(({ last: _, ...one }) => one), progress.streaks.map(({ last: _, ...one }) => one), (one) => one.streak);
  look("currencies", before.currencies.map(({ lines: _, ...one }) => one), progress.currencies.map(({ lines: _, ...one }) => one), (one) => one.currency);
  look("goals", before.goals.map(({ goal, steps, level }) => ({ goal, steps, level })), progress.goals.map(({ goal, steps, level }) => ({ goal, steps, level })), (one) => one.goal);
  look("counters", before.counters?.map(({ counter, value }) => ({ counter, value })), progress.counters?.map(({ counter, value }) => ({ counter, value })), (one) => one.counter);
  return lit;
}

/** For the element around the rows. What moved lights up, one after the other from the top, so that the eye can follow. */
export function useLights<T extends HTMLElement>({ shown }: Try) {
  const list = useRef<T>(null);
  useLayoutEffect(() => {
    if (!shown) return;
    [...list.current!.querySelectorAll<HTMLElement>(".reward")]
      .filter(({ id }) => shown.lit.has(id))
      .forEach((row, i) => go(row, { backgroundColor: ["var(--egg-soft)", "var(--egg-soft)", "transparent"] }, "turn", { duration: 1000, delay: i * 70, easing: "ease-in", fill: "none" }));
  }, [shown?.turn]);
  return list;
}

const dayName = (time: number, weekday: "short" | "long" = "short") => new Date(time).toLocaleDateString("en", { weekday, timeZone: "UTC" });

/** The field where the player plays. */
export function Playing({ data, play }: { data: Rewards; play: Try }) {
  const actions = actionsOf(data);
  const { steps, shown, problem, press } = play;
  const [chosen, setChosen] = useState<string>();
  const [amount, setAmount] = useState("1");
  if (!actions.length)
    return (
      <Stage sign="testApp" title="Try your rewards">
        <p>No reward that is on listens to an action. Turn one on, or make a streak, an achievement or a rule. Then a made-up player tries it here.</p>
        <div>
          <Go to="+new" kind="main" icon="plus">New reward</Go>
        </div>
      </Stage>
    );
  const many = actions.length > 6;
  const action = chosen !== undefined && (many || actions.includes(chosen)) ? chosen : actions[0]!;
  const fits = NAME.test(action) && !wrongNumber(amount, 1, 1e9);
  const days = steps.filter((step) => "day" in step).length;
  return (
    <Stage sign="testApp" title="Try your rewards" side={<span className="quiet small">A made-up player{shown && `, day ${days + 1}, ${dayName(Date.parse(shown.said.day), "long")}`}</span>} className="playing">
      <div className="does">
        {many ? (
          <Suggest label="What the player does" className="mono" value={action} onChange={setChosen} choices={actions.map((value) => ({ value }))} maxLength={32} wrong={wrongName(action)} />
        ) : (
          <Pick label="What the player does" value={action} onChange={setChosen} options={actions.map((value) => ({ value, label: value }))} />
        )}
        <Num label="Amount" least={1} most={1e9} value={amount} onChange={setAmount} />
        <div className="row presses">
          <Button kind="main" disabled={!fits} onClick={() => press({ do: action, amount: Number(amount) })}>
            <span className="long">Do <code>{action}</code></span>
          </Button>
          <Button icon="calendar-blank" onClick={() => press({ day: true })}>Next day</Button>
          <Button kind="plain" disabled={!steps.length} onClick={(e) => (e.currentTarget.parentElement!.querySelector("button")!.focus(), play.startOver())}>Start over</Button>
        </div>
      </div>
      {problem ? <Trouble problem={problem} retry={problem.code === "half_used" ? undefined : play.again} /> : <div role="status" className="outcome"><Outcome key={shown?.turn} shown={shown} data={data} /></div>}
      {steps.length > 0 && <Trail steps={steps} counted={shown?.steps ?? 0} />}
      <p className="quiet small">Your real rewards count each step, and nothing is saved or sent. Tries use today's limit and stop at half of it, so real events go on.</p>
    </Stage>
  );
}

const FEW = 8;
/** What the last step moved, the values first. */
function Outcome({ shown, data }: { shown: Try["shown"]; data: Rewards }) {
  const { app } = useApp();
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => [...(list.current?.children ?? [])].forEach((one, i) => go(one, { opacity: [0, 1], translate: ["0 0.5rem", "0 0"] }, "move", { delay: i * 40 })), []);
  if (!shown) return <p className="quiet">Press the first button. What it moves shows here.</p>;
  const { said } = shown;
  const moves = movesOf(said, data);
  const still = said.refused.map(({ list, key, why }) => ({ id: list && `${list}-${key}`, title: (list && data[list].find((one) => one.key === key)?.title) ?? key, why }));
  // A row is in the view of its kind, and the start of its name says which one.
  const to = (id: string, title: string) => <Link className="long" to={`/app/${app.id}/rewards/${id.slice(0, id.indexOf("-"))}#${id}`} state={{ view: true }}>{title}</Link>;
  return (
    <>
      {moves.length ? (
        <ul ref={list}>
          {moves.slice(0, FEW).map(({ id, value, name }, i) => (
            <li key={i}>
              <b>{value}</b>
              {id ? to(id, name) : <span className="long"><Words>{name}</Words></span>}
            </li>
          ))}
          {moves.length > FEW && <li><b>+{moves.length - FEW}</b><span>more</span></li>}
        </ul>
      ) : (
        <p className="nothing">{said.refused[0]?.why === "unheard" ? <>Nothing listens to <code>{said.refused[0].key}</code>.</> : "Nothing moved."}</p>
      )}
      {still.length > 0 && still[0]!.id && (
        <details>
          <summary>{still.length} stood still</summary>
          <ul className="stack tight small">
            {still.map(({ id, title, why }) => <li key={id}>{to(id!, title)}. {WHY[why]}</li>)}
          </ul>
        </details>
      )}
    </>
  );
}

/** The steps so far. Equal ones stand together. A step that the engine has not counted yet is paler. */
function Trail({ steps, counted }: { steps: Step[]; counted: number }) {
  const groups: { step: Step; times: number; upto: number }[] = [];
  steps.forEach((step, i) => {
    const last = groups.at(-1);
    if (last && JSON.stringify(last.step) === JSON.stringify(step)) (last.times++, (last.upto = i + 1));
    else groups.push({ step, times: 1, upto: i + 1 });
  });
  return (
    <div className="trail small">
      <ol aria-label="The steps so far">
        {groups.map(({ step, times, upto }, i) => (
          <li key={i} className={upto > counted ? "waits" : undefined}>
            {"day" in step ? "next day" : <><code className="long">{step.do}</code>{step.amount !== 1 && <> of {count(step.amount)}</>}</>}
            {times > 1 && <b className="mono"> ×{times}</b>}
          </li>
        ))}
      </ol>
      {steps.length >= PLAY_STEPS - 10 && <p>{steps.length >= PLAY_STEPS ? `A try has ${PLAY_STEPS} steps at most. Start over to go on.` : `${PLAY_STEPS - steps.length} more steps fit.`}</p>}
    </div>
  );
}

/* ---- What each kind of reward shows of the player ---- */

const READS = { done: "done", frozen: "a freeze saved the run", missed: "missed", off: "a day off", none: "not done", open: "still open" };
/** One egg is one day that counted, and the blue one is today. The page says so beside it. */
export function Days({ days, today }: { days: Played["days"][string]; today?: string }) {
  const all = [...Array.from({ length: 7 - days.length }, () => null), ...days];
  const name = (i: number) => (i === 6 ? "today" : today ? dayName(Date.parse(today) - (6 - i) * DAY) : "");
  const notes = all.flatMap((day, i) => (day === "frozen" || day === "missed" || day === "off" ? [`${name(i)}: ${READS[day]}`] : []));
  return (
    <>
      <ol className="week">
        {all.map((day, i) => (
          <li key={i} data-is={day ?? undefined} aria-hidden={!day || undefined}>
            <i className={day === "done" && i === 6 ? "lit" : ""} />
            <span aria-hidden="true">{day && name(i)}</span>
            {day && <span className="sr">{name(i)}: {READS[day]}</span>}
          </li>
        ))}
      </ol>
      {notes.length > 0 && <p className="small quiet" aria-hidden="true">{notes.join(", ")}.</p>}
    </>
  );
}

const Value = ({ n, children }: { n: number; children: ReactNode }) => <p className="value"><b><Figure n={n} /></b> <span>{children}</span></p>;

/** How the player stands in one reward. */
export function Standing({ kind, line, play }: { kind: Kind; line: Line; play: Try }) {
  const { now, shown } = play;
  const { key } = line;
  if (kind === "streaks") {
    const one = now.streaks.find(({ streak }) => streak === key);
    if (!one) return null;
    return (
      <>
        <Value n={one.run}>{one.every}{one.run === 1 ? "" : "s"} in a row</Value>
        {one.every === "day" && <Days days={shown?.said.days[key] ?? ["open"]} today={shown?.said.day} />}
        <p className="row small">
          <State is={one.state === "done_today" ? "good" : one.state === "broken" ? "bad" : "wait"}>{one.state === "done_today" ? "done" : one.state === "broken" ? "ended, open again" : "still open"} {one.every === "day" ? "today" : "this week"}</State>
          <span className="quiet">{count(one.freezes)} {one.freezes === 1 ? "freeze" : "freezes"} left</span>
        </p>
      </>
    );
  }
  if (kind === "currencies") {
    const one = now.currencies.find(({ currency }) => currency === key);
    if (!one) return null;
    const most = (line as Rewards["currencies"][number]).most;
    const added = shown?.said.moved.points.find(({ currency }) => currency === key)?.amount;
    return (
      <>
        <Value n={one.balance}>points{!!most && <>, {count(most)} at most</>}{one.level !== null && <>, level <Figure n={one.level} /></>}{!!added && <em>{added > 0 ? `${count(added)} came` : `${count(-added)} went`}</em>}</Value>
        {/* Without a next level there is nothing that the player is on the way to, so there is no wire. */}
        {one.next_at !== null ? (
          <div className="way">
            <Wire at={one.balance / one.next_at} lit={!!one.balance} />
            <p className="small quiet"><span aria-hidden="true">0</span><span>level {count(one.level! + 1)} at {count(one.next_at)}</span></p>
          </div>
        ) : (
          one.level !== null && <p className="small quiet">This is the last level.</p>
        )}
      </>
    );
  }
  if (kind === "goals") {
    const one = now.goals.find(({ goal }) => goal === key);
    if (!one) return null;
    return (
      <>
        {one.steps.map((step) => (
          <div key={step.on} className="stride">
            <Value n={step.count}>of {count(step.of)}{one.steps.length > 1 && <> <code className="long">{step.on}</code></>}</Value>
            <Steps done={step.count} of={step.of} />
          </div>
        ))}
        {shown && one.drawn === false && <p className="small quiet">Not drawn on this day, so nothing counts for it.</p>}
        {(one.done || one.levels > 1) && <p className="row small">{one.done ? <State is="good">done</State> : <span className="quiet">level {one.level} of {one.levels}</span>}</p>}
      </>
    );
  }
  if (kind === "counters") {
    const one = now.counters?.find(({ counter }) => counter === key);
    return one ? <Value n={one.value}>{one.most === MOST ? "now" : `of ${count(one.most)}`}</Value> : null;
  }
  if (kind === "leagues") {
    const one = now.leagues?.find(({ league }) => league === key);
    if (!one) return null;
    return one.place === null ? <p className="quiet">Not in a group this week. The first action finds one.</p> : <Value n={one.place}>place of {count(one.of)}, in {one.name}</Value>;
  }
  if (!shown) return null;
  const why = shown.said.refused.find((one) => one.list === "rules" && one.key === key)?.why;
  const { rules, trials } = shown.said.moved;
  return <p>{rules.includes(key) ? <State is="good">ran</State> : trials.includes(key) ? <State is="wait">would have run</State> : why && <span className="quiet">Did not run. {WHY[why]}</span>}</p>;
}
