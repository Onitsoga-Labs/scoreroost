import { type FormEvent, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { ConfigLine, Experiments as List, Rewards, SavedRewards, Stats } from "../worker/contract";
import { DAY, isDay } from "../worker/app-object/day";
import { EXPERIMENTS } from "../worker/numbers";
import { variantName } from "../worker/verdict";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Rules } from "./boards";
import { ValueField } from "./config";
import "./health.css";
import { Need } from "./privacy";
import { useNames } from "./reward-kit";
import { type Draft, actionsOf, draftOf, kindOfValue, readDraft } from "./setup-form";
import { Gone, SaveRow, arrive, keyOf } from "./shared";
import { useUnsaved } from "./unsaved";
import { Ask, Button, Empty, Field, Go, Icon, Loaded, Meter, Num, Page, Pick, Picks, Sign, State, Suggest, Wrong, count, numberOr, takeOut, putIn, wrongNumber } from "./ui";

/* A/B tests on live config: some players get other values, and the page says which ones did more. worker/app-object/experiment.ts counts, and worker/verdict.ts says how sure a result is. */

type Test = List["experiments"][number];
type Goal = Test["goal"];
const letter = (variant: string) => variant.toUpperCase();
const daysOf = ({ starts, until }: Test) => (Date.parse(until) - Date.parse(starts)) / DAY;
/** As a save takes it. The first variant is what everybody has, so nobody sends it. */
const sentOf = (one: Test) => ({ key: one.experiment, title: one.title, variants: one.variants.slice(1).map(({ values }) => values), goal: one.goal, share: one.share, starts: one.starts, days: daysOf(one) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function Tests() {
  const { app, at } = useApp();
  const tests = useData<List>(`${at}/experiments`, 60_000);
  const setup = useData<Rewards>(`${at}/setup`);
  const change = app.may.manage && app.status === "live";
  const open = tests.data?.experiments.filter(({ state }) => state !== "ended") ?? [];
  const reload = async () => void (await Promise.all([tests.reload(), setup.reload()]));
  const why = app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can start one.`;
  return (
    <Page
      title="A/B tests"
      about="Give some players other values of live config, and count which ones do more of what you want."
      action={
        <div className="row">
          <Go to={`/app/${app.id}/config`} icon="arrow-left">Live config</Go>
          {change && !!tests.data?.experiments.length && open.length < EXPERIMENTS.open && !app.for_children && <Go to="+new" icon="plus">New test</Go>}
        </div>
      }
    >
      <Loaded from={setup} height="24rem">
        {({ config }) => (
          <Loaded from={tests} height="24rem">
            {({ experiments }) =>
              experiments.length ? (
                <div className="stack wide">
                  {open.length > 0 && <Need of="experiments" />}
                  <ul className="tests">{experiments.map((one) => <Line key={one.experiment} one={one} config={config} change={change} reload={reload} />)}</ul>
                  {open.length > 0 && <p className="quiet small">Players only see their variant if your game reads each player's own values. <a href="/docs/health#read">How to read them</a></p>}
                  <p className="quiet small">
                    {open.length} of {EXPERIMENTS.open} tests planned or running. Your copy keeps the last {EXPERIMENTS.ended} that ended, for up to a year.
                    {!change && ` ${why}`}
                  </p>
                </div>
              ) : (
                <Empty sign="test" title="No A/B test yet">
                  <p className="quiet">Try two enemy speeds at once, for example, and see with which one more players finish the level. Players get their variant by themselves, once your game reads its values for each player. <a href="/docs/health#tests">How to build it</a></p>
                  {app.for_children ? (
                    <p className="quiet">This app is made for children, so it can't test on its players. <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></p>
                  ) : (
                    <>
                      <Need of="experiments" />
                      {!change ? <p className="quiet">{why}</p> : config.length ? <div><Go to="+new" kind="main" icon="plus">New test</Go></div> : <><p className="quiet">A test changes values of live config, and this app has none yet.</p><div><Go to={`/app/${app.id}/config/+new`} kind="main" icon="plus">New value</Go></div></>}
                    </>
                  )}
                </Empty>
              )
            }
          </Loaded>
        )}
      </Loaded>
    </Page>
  );
}

const counted = (goal: Goal) => ("action" in goal ? <>Did <code>{goal.action}</code></> : "goal" in goal ? <>Reached <code>{goal.goal}</code></> : `Came back on day ${goal.back}`);
const percent = ({ seen, did }: { seen: number; did: number }) => (seen ? `${((did / seen) * 100).toFixed(1)}%` : "0%");

function Line({ one, config, change, reload }: { one: Test; config: ConfigLine[]; change: boolean; reload: () => Promise<void> }) {
  const { at } = useApp();
  const place = useLocation();
  const named = place.hash === `#test-${one.experiment}`;
  const [asked, setAsked] = useState<"stop" | Test["variants"][number]>();
  const planned = one.state === "planned";
  // The values that nobody set yet: those of the winner, or of each variant when the test was stopped without a result. Only on the lines of live config that are still there.
  const open = one.state !== "ended" || one.applied ? [] : one.variants.slice(1).filter(({ variant }) => one.stopped || variant === one.winner);
  const linesOf = ({ values }: Test["variants"][number]) => config.filter(({ key }) => Object.hasOwn(values, key));
  const offers = open.filter((to) => linesOf(to).length > 0);
  const isUsed = (to: Test["variants"][number]) => linesOf(to).every(({ key, value }) => same(value, to.values[key]));
  const pick = typeof asked === "object" ? asked : undefined;
  const stop = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { experiments: [{ ...sentOf(one), off: true }], check: false } });
    await reload();
    setAsked(undefined);
  }, () => (planned ? "The test is removed." : "The test is stopped."));
  const use = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { config: linesOf(pick!).map(({ key, for: by }) => ({ key, value: pick!.values[key], for: by })), check: false } });
    await reload();
    setAsked(undefined);
  }, () => `Everyone gets the values of ${letter(pick!.variant)} now.`);
  const act = pick ? use : stop;
  const back = "back" in one.goal;
  return (
    <li id={`test-${one.experiment}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
      <header>
        <div className="stack tight">
          <h2 className="long">{one.title}</h2>
          <p className="test-when">
            {one.state === "running" ? <State is="good" icon="pulse">running</State> : planned ? <State is="wait">planned</State> : <State is="none" icon="check">{one.stopped ? "stopped" : "ended"}</State>}
            <span className="quiet mono">{one.starts} until {one.until}</span>
            {one.share < 100 && <span className="quiet">{one.share}% of the players</span>}
          </p>
        </div>
        {change && one.state !== "ended" && (
          <div className="row">
            {planned && <Go to={one.experiment}>Change<span className="sr"> {one.title}</span></Go>}
            <Button kind="plain" icon={planned ? "trash" : "prohibit"} onClick={() => setAsked("stop")}>{planned ? "Remove" : "Stop"}<span className="sr"> {one.title}</span></Button>
          </div>
        )}
      </header>
      <p className={one.winner ? "test-says won" : "test-says"}>{one.reads}</p>
      {one.variants.length > 0 && (
        <table className="table test-variants">
          <caption className="sr">The variants of {one.title}</caption>
          <thead>
            <tr>
              <th scope="col">Variant</th>
              <th scope="col">Values</th>
              {!planned && <th scope="col" className="n">{back ? "New players" : "Players"}</th>}
              {!planned && <th scope="col">{counted(one.goal)}</th>}
            </tr>
          </thead>
          <tbody>
            {one.variants.map(({ variant, values, seen, did }) => (
              <tr key={variant}>
                <td data-name="Variant">
                  <span><b>{letter(variant)}</b>{variant === "a" && <span className="quiet small"> what everyone {one.state === "ended" ? "had" : "has"}</span>}{variant === one.winner && <> <State is="good">better</State></>}</span>
                </td>
                <td data-name="Values"><span className="test-values">{Object.entries(values).map(([key, value]) => <span key={key} className="long"><code>{key}</code> <code>{JSON.stringify(value)}</code></span>)}</span></td>
                {!planned && <td data-name={back ? "New players" : "Players"} className="n">{count(seen)}</td>}
                {!planned && <td data-name="Did it"><span className="test-did"><span className="mono">{percent({ seen, did })}</span> <span className="quiet small">{count(did)}</span><Meter at={seen ? did / seen : 0} /></span></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {planned && <p className="quiet small">Counts: {counted(one.goal)}.</p>}
      {!planned && <p className="quiet small">{back ? "New players are those who came while the test ran, and whose day to come back is over." : "Players are those who played while the test ran."} Each one counts once.{one.waiting ? ` For ${count(one.waiting)} more the day has not come yet.` : ""}</p>}
      {one.by_game && !one.winner && <p className="quiet small">Your game sent some of these numbers itself, or could have. A stranger can send made-up ones, so look at them before you trust them.</p>}
      {offers.filter(isUsed).map(({ variant }) => <p key={variant}><State is="good">Everyone has the values of {letter(variant)} now</State></p>)}
      {change && offers.some((to) => !isUsed(to)) && <div className="row">{offers.filter((to) => !isUsed(to)).map((to) => <Button key={to.variant} onClick={() => setAsked(to)}>Use the values of {letter(to.variant)}</Button>)}</div>}
      {asked && (
        <Ask
          sign={pick ? "config" : planned ? "delete" : "stop"}
          calm={!!pick}
          title={pick ? `Give everyone the values of ${letter(pick.variant)}?` : planned ? `Remove ${one.title}?` : `Stop ${one.title}?`}
          yes={pick ? "Use these values" : planned ? "Remove the test" : "Stop the test"}
          busy={act.busy}
          problem={act.problem}
          onYes={act.act}
          onNo={() => (setAsked(undefined), act.clear())}
        >
          {pick ? (
            <ul className="rules">{linesOf(pick).map(({ key, value }) => <li key={key} className="long"><code>{key}</code> changes from <code>{JSON.stringify(value)}</code> to <code>{JSON.stringify(pick.values[key])}</code>.</li>)}</ul>
          ) : planned ? (
            <p>It has not started, so nothing was counted.</p>
          ) : (
            <p>Every player gets the usual values again, and there is no result: a test that stops early can't say what is better. You can't start it again. This page keeps what it counted so far.</p>
          )}
        </Ask>
      )}
    </li>
  );
}

const None = ({ text }: { text: string }) => <Gone title="A/B tests" text={text} to={`/app/${useApp().app.id}/config/+tests`} label="See the tests" />;

export function EditTest() {
  const { key } = useParams();
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const tests = useData<List>(`${at}/experiments`);
  const month = useData<Stats>(`${at}/stats`).data?.active.month;
  if (!app.may.manage) return <None text={`Your role in ${app.workspace.name} does not allow you to change a test. Ask its owner or an admin.`} />;
  if (app.status !== "live") return <None text="This app takes no change now." />;
  return (
    <Loaded from={setup} height="60vh">
      {(setup) => (
        <Loaded from={tests} height="60vh">
          {({ experiments }) => {
            const old = experiments.find(({ experiment }) => experiment === key);
            if (key && !old) return <None text="This app has no test with that key. It may be removed." />;
            if (old && old.state !== "planned") return <None text="This test has started, so it can't change. You can stop it and make a new one." />;
            if (!old && experiments.filter(({ state }) => state !== "ended").length >= EXPERIMENTS.open) return <None text={`An app can have ${EXPERIMENTS.open} tests planned or running. Stop one, or wait for its end.`} />;
            // A value that segments change, or that another test changes, can't be in this one.
            const taken = new Set(experiments.filter((one) => one.state !== "ended" && one !== old).flatMap(({ variants }) => variants.flatMap(({ values }) => Object.keys(values))));
            const free = setup.config.filter(({ key, for: by }) => !by && !taken.has(key));
            if (!free.length) return <None text="There is no value left to test. A test needs a value of live config that is the same for everyone and that no other test changes." />;
            return <Form key={key ?? ""} old={old} all={experiments} free={free} setup={setup} month={month} />;
          }}
        </Loaded>
      )}
    </Loaded>
  );
}

const COUNTS = {
  action: ["Do an action", "Such as finishing a level. Your game or your server sends it."],
  goal: ["Reach an achievement or a quest", "One that each player reaches alone."],
  back: ["Come back", "New players who play again so many days after their first day."],
} as const;
type Drafts = { drafts: Record<string, Draft> };

function Form({ old, all, free, setup, month }: { old?: Test; all: Test[]; free: ConfigLine[]; setup: Rewards; month?: number }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const names = useNames(all.map(({ experiment }) => ({ key: experiment })), old && { key: old.experiment, title: old.title }, "For your studio. A player finds it only in the copy of their own data.");
  const [keys, setKeys] = useState<string[]>(() => (old ? Object.keys(old.variants[0]!.values).filter((key) => free.some((one) => one.key === key)) : free.length === 1 ? [free[0]!.key] : []));
  const now = (key: string) => free.find((one) => one.key === key)!.value;
  const [variants, setVariants] = useState<Drafts[]>(() => (old ? old.variants.slice(1) : [{ values: {} }]).map(({ values }) => ({ drafts: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, draftOf(value)])) })));
  const [counts, setCounts] = useState<keyof typeof COUNTS>(() => (old ? (Object.keys(old.goal)[0] as keyof typeof COUNTS) : "action"));
  const [what, setWhat] = useState(() => ({ action: "", goal: "", back: "7", ...(old && Object.fromEntries(Object.entries(old.goal).map(([name, value]) => [name, String(value)]))) }));
  const [share, setShare] = useState(String(old?.share ?? EXPERIMENTS.share.most));
  const [days, setDays] = useState(String(old ? daysOf(old) : EXPERIMENTS.days.usual));
  const tomorrow = new Date(Date.now() + (app.ahead ?? 0) + DAY).toISOString().slice(0, 10);
  const [starts, setStarts] = useState(old?.starts ?? tomorrow);

  const typed = JSON.stringify([names.key, names.title, keys, variants, counts, what, share, days, starts]);
  const [start] = useState(typed);
  useUnsaved(typed !== start);
  const wrongDay = starts && !isDay(starts) ? "Write a day such as 2027-01-31." : starts && starts < tomorrow ? WHY.starts_too_early : undefined;

  const draft = ({ drafts }: Drafts, key: string) => drafts[key] ?? draftOf(now(key));
  const read = variants.map((one) => keys.map((key) => [key, readDraft(kindOfValue(now(key)), draft(one, key))] as const));
  const written = read.every((one) => one.every(([, value]) => "value" in value));
  const least = counts === "back" ? Math.max(EXPERIMENTS.days.least, (numberOr(what.back) ?? 0) + EXPERIMENTS.days.least) : EXPERIMENTS.days.least;
  const goal = counts === "back" ? { back: Number(what.back) } : { [counts]: what[counts].trim() };
  const lacks = names.needs || (!keys.length ? "Choose a value to test." : !written ? "Write the value of each variant." : counts === "action" && !what.action.trim() ? "Say which action counts." : counts === "goal" && !what.goal.trim() ? "Choose what players have to reach." : !starts ? "Choose the first day." : "");
  const numbers = !wrongNumber(share, EXPERIMENTS.share.least, EXPERIMENTS.share.most) && !wrongNumber(days, least, EXPERIMENTS.days.most) && (counts !== "back" || !wrongNumber(what.back, 1, EXPERIMENTS.back));
  const item = !lacks && names.ok && !names.taken && numbers && !wrongDay ? { key: names.key, title: names.title, variants: read.map((one) => Object.fromEntries(one.map(([key, value]) => [key, (value as { value: unknown }).value]))), goal, share: Number(share), starts, days: Number(days) } : null;
  // The server says what the test does, so that this page and the engine cannot disagree.
  const { said, wrong, refused } = useCheck<SavedRewards>(`${at}/setup`, item ? JSON.stringify({ experiments: [item], check: true }) : "");
  const reads = said?.experiments?.[0]?.reads;
  const no = item && wrong !== undefined ? (WHY[String(refused?.why)] ?? wrong) : undefined;
  const nothing = item !== null && said?.experiments?.[0]?.result === "same";
  const each = month === undefined || counts === "back" || !item ? undefined : Math.floor((month * item.share) / 100 / (variants.length + 1));
  const goals = setup.goals.filter((one) => one.for === "player" && !one.off);
  const back = `/app/${app.id}/config/+tests`;
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { experiments: [item], check: false } });
    go(`${back}#test-${names.key}`);
  }, () => `The test starts on ${starts}.`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (item && no === undefined && !nothing) save.act();
  };
  const put = (i: number, key: string, to: Draft) => setVariants(variants.map((one, at) => (at === i ? { ...one, drafts: { ...one.drafts, [key]: to } } : one)));
  return (
    <Page logo={<Sign of="test" />} title={old ? `Change ${old.title}` : "New A/B test"}>
      <form className="sheet" onSubmit={submit}>
        <div className="stack wide">
          <Need of="experiments" />
          <div className="note">
            <Icon name="warning-circle" />
            <p>Before the test starts, your game has to read each player's own values. If it reads the values for everyone, all players see variant A and the test still counts them. <a href="/docs/health#read">How to read a player's own values</a></p>
          </div>
          {names.fields}
          <Picks label="Values to test" hint={`Up to ${EXPERIMENTS.values} values of live config. With one value you know what made the difference.`} options={free.map(({ key }) => ({ value: key, label: key, says: key }))} value={keys} onChange={setKeys} most={EXPERIMENTS.values} />
          {keys.length > 0 && (
            <fieldset className="field">
              <legend>What each variant gets</legend>
              <div className="said">
                <div className="stack tight">
                  <b>Variant A, what everyone has now</b>
                  <ul className="test-values">{keys.map((key) => <li key={key} className="long"><code>{key}</code> <code>{JSON.stringify(now(key))}</code></li>)}</ul>
                </div>
                {variants.map((one, i) => (
                  <div key={keyOf(one)} className="stack" role="group" aria-label={`Variant ${letter(variantName(i + 1))}`}>
                    <b>Variant {letter(variantName(i + 1))}</b>
                    {keys.map((key) => <ValueField key={key} label={key} hint={false} kind={kindOfValue(now(key))} draft={draft(one, key)} onChange={(to) => put(i, key, to)} />)}
                    {variants.length > 1 && <div><Button kind="plain" icon="trash" onClick={(e) => takeOut(e.currentTarget, () => setVariants(variants.filter((_, at) => at !== i)))}>Remove<span className="sr"> variant {letter(variantName(i + 1))}</span></Button></div>}
                  </div>
                ))}
              </div>
              {variants.length < EXPERIMENTS.variants && <div><Button icon="plus" data-add="" onClick={() => putIn(() => setVariants([...variants, { drafts: {} }]))}>Add a variant</Button></div>}
            </fieldset>
          )}
          <Pick label="What do you want more players to do?" value={counts} onChange={setCounts} options={(Object.keys(COUNTS) as (keyof typeof COUNTS)[]).map((value) => ({ value, label: COUNTS[value][0], about: COUNTS[value][1] }))} />
          {counts === "action" && <Suggest label="Action" hint="The name that your game or your server sends, such as level_done." className="mono" value={what.action} onChange={(action) => setWhat({ ...what, action })} choices={actionsOf(setup).map((value) => ({ value }))} maxLength={32} autoComplete="off" spellCheck={false} />}
          {counts === "goal" && (goals.length ? <Suggest label="Achievement or quest" hint="Its key." className="mono" value={what.goal} onChange={(goal) => setWhat({ ...what, goal })} choices={goals.map(({ key, title }) => ({ value: key, about: title }))} maxLength={32} autoComplete="off" spellCheck={false} /> : <p className="quiet">This app has none that a player reaches alone. <Link to={`/app/${app.id}/rewards/+new`}>Make one</Link>, or count an action.</p>)}
          {counts === "back" && <Num label="Days after the first day" hint="Only players who are new while the test runs count. 1 is the next day." least={1} most={EXPERIMENTS.back} value={what.back} onChange={(back) => setWhat({ ...what, back })} />}
          <Num label="Players in the test, in percent" hint="The others keep what everyone has, and are not counted." least={EXPERIMENTS.share.least} most={EXPERIMENTS.share.most} value={share} onChange={setShare} />
          <Field label="First day" hint={`Write it as year-month-day. It starts at midnight UTC, on ${tomorrow} at the earliest.`} className="mono" value={starts} onChange={setStarts} maxLength={10} autoComplete="off" wrong={wrongDay} />
          <Num label="Days" hint="Whole weeks are best, because players do other things at the weekend." least={least} most={EXPERIMENTS.days.most} value={days} onChange={setDays} />
        </div>
        <aside className="reads">
          <h2>What it does</h2>
          <div aria-live="polite">{no ? <Wrong>{no}</Wrong> : nothing ? <p className="quiet">Nothing changes yet.</p> : item && reads ? <Rules reads={reads} /> : <p className="quiet">{lacks || "One field is not right yet."}</p>}</div>
          {each !== undefined && (
            <p className="small">
              About {count(each)} {each === 1 ? "player" : "players"} in each variant, if as many play as since the 1st of this month.{" "}
              {each < EXPERIMENTS.least && <State is="warn">May be too few for a result</State>}
            </p>
          )}
          <h3>When it ends</h3>
          <ul className="rules">
            <li>If a variant is clearly better and all numbers came from your server, everyone gets its values automatically.</li>
            <li>If your game sent some of the numbers, or could have, nothing changes until you choose to use its values.</li>
            <li>In every other case, nothing changes.</li>
          </ul>
          <p className="quiet small">A result needs at least {EXPERIMENTS.least} players in each variant. Once the test has started, you can only stop it.</p>
          <SaveRow save={save} disabled={!item || no !== undefined || nothing} back={back}>{old ? "Save the test" : "Plan the test"}</SaveRow>
        </aside>
      </form>
    </Page>
  );
}

/** Why a test can't be, for a person. The words of the refusal are for a program. */
const WHY: Record<string, string> = {
  unknown_value: "One of these values is not in live config any more.",
  value_for_segments: "One of these values differs for a player segment, so a test can't change it.",
  other_kind: "A variant needs the same type of value as now.",
  same_value: "Two variants are the same. Give each one a value that differs from A and from the others.",
  unknown_goal: "Choose an achievement or a quest that is on and that a player reaches alone.",
  starts_too_early: "Choose a day from tomorrow on, in UTC.",
  value_taken: "Another test changes one of these values. Wait for its end, or stop it.",
};
