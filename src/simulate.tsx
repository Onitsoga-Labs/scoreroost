import { useState } from "react";
import type { Rewards, Simulated } from "../worker/contract";
import { SIMULATED } from "../worker/numbers";
import { Words, useApp } from "./app";
import { api, useAct, useData } from "./api";
import { Lines } from "./chart";
import { wrongName } from "./reward-kit";
import { NAME, actionsOf } from "./setup-form";
import { keyOf } from "./shared";
import { Button, type Choice, Empty, Field, Go, Icon, Loaded, Num, Page, Part, Sign, State, Suggest, Wrong, count, focusIt, putIn, takeOut, wrongNumber } from "./ui";

import "./rewards.css";

/* Made-up kinds of players, day by day, on the rewards of a test app. worker/app-object/simulate.ts counts them. */


type Act = { name: string; amount: string; times: string };
type Kind = { name: string; plays: string; actions: Act[] };

const fitsAct = ({ name, amount, times }: Act) => NAME.test(name) && !wrongNumber(amount, 1, 1e9) && !wrongNumber(times, 1, SIMULATED.day);
const timesIn = ({ actions }: Kind) => actions.reduce((sum, { times }) => sum + Number(times || 0), 0);

export function Simulator() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const may = app.may.boards && app.status === "live";
  return (
    <Page
      title="Simulate players"
      about="Say who plays and how much. You see what they have after some days, with the rewards of the test app. Nothing is saved, and no player is made. A run counts against today's limit of the test app."
      action={<Go to={`/app/${app.id}/rewards`}>See the rewards</Go>}
    >
      {!app.test_of ? (
        <>
          <p className="quiet">Only a test app simulates players.</p>
          <div>{app.test_app ? <Go to={`/app/${app.test_app}/rewards/+simulate`}>Open it in the test app</Go> : app.may.manage && <Go to={`/app/${app.id}/settings`}>Make a test app</Go>}</div>
        </>
      ) : !may ? (
        <p className="quiet">{app.may.boards ? "This app takes no change now." : `An owner, an admin or a member of ${app.workspace.name} can run it.`}</p>
      ) : (
        <Loaded from={setup} height="40rem">
          {(data) =>
            actionsOf(data).length ? (
              <Players data={data} />
            ) : (
              <Empty sign="simulate" title="Nothing to simulate yet">
                <p className="quiet">Make a streak, a currency or an achievement first. Then say which actions your players do.</p>
                <Go to={`/app/${app.id}/rewards`} kind="main">
                  Make a reward
                </Go>
              </Empty>
            )
          }
        </Loaded>
      )}
    </Page>
  );
}

function Players({ data }: { data: Rewards }) {
  const { at } = useApp();
  const choices: Choice[] = actionsOf(data).map((value) => ({ value }));
  const act = (times = "1"): Act => ({ name: choices[0]!.value, amount: "1", times });
  const [days, setDays] = useState("30");
  const [kinds, setKinds] = useState<Kind[]>(() => [
    { name: "casual", plays: "40", actions: [act()] },
    { name: "hardcore", plays: "100", actions: [act("5")] },
  ]);
  const change = (i: number, part: Partial<Kind>) => setKinds((all) => all.map((one, at) => (at === i ? { ...one, ...part } : one)));

  const twice = (i: number) => kinds.some((other, at) => at !== i && other.name === kinds[i]!.name);
  const fits =
    !wrongNumber(days, 1, SIMULATED.days) &&
    kinds.every((kind, i) => NAME.test(kind.name) && !twice(i) && !wrongNumber(kind.plays, 1, 100) && kind.actions.every(fitsAct) && timesIn(kind) <= SIMULATED.day);
  const body = {
    days: Number(days),
    players: kinds.map(({ name, plays, actions }) => ({ name, plays: Number(plays), actions: actions.map(({ name, amount, times }) => ({ name, amount: Number(amount), times: Number(times) })) })),
  };
  // `turn` puts the keyboard at each new answer. `asked` says which players the numbers are for.
  const [said, setSaid] = useState<{ said: Simulated; asked: string; turn: number }>();
  const run = useAct(async () => {
    const answer = await api<Simulated>(`${at}/simulate`, { method: "POST", body });
    setSaid((old) => ({ said: answer, asked: JSON.stringify(body), turn: (old?.turn ?? 0) + 1 }));
  }, null); // It only reads: the numbers show below.

  return (
    <>
      <form className="stack wide" onSubmit={(e) => (e.preventDefault(), fits && run.act())}>
        <Num label="Days" hint={`1 to ${SIMULATED.days}.`} least={1} most={SIMULATED.days} value={days} onChange={setDays} />
        {kinds.map((kind, i) => (
          <fieldset key={keyOf(kind)} className="field">
            <legend>Kind of player {i + 1}</legend>
            <div className="stack group">
              <div className="pair top">
                <Field label="Name" hint="Such as casual." className="mono" value={kind.name} onChange={(name) => change(i, { name })} maxLength={32} autoComplete="off" spellCheck={false} wrong={wrongName(kind.name) ?? (twice(i) ? "Give each kind a name of its own." : undefined)} />
                <Num label="Plays on this percent of days" hint="100 is each day." least={1} most={100} value={kind.plays} onChange={(plays) => change(i, { plays })} />
              </div>
              {kind.actions.map((one, n) => {
                const put = (part: Partial<Act>) => change(i, { actions: kind.actions.map((old, at) => (at === n ? { ...old, ...part } : old)) });
                return (
                  <div key={keyOf(one)} className="stack tight" role="group" aria-label={`Action ${n + 1} of kind ${i + 1}`}>
                    <Suggest label="On such a day they do" className="mono" value={one.name} onChange={(name) => put({ name })} choices={choices} maxLength={32} wrong={wrongName(one.name)} />
                    <div className="pair top">
                      <Num label="How many times" least={1} most={SIMULATED.day} value={one.times} onChange={(times) => put({ times })} />
                      <Num label="With an amount of" least={1} most={1e9} value={one.amount} onChange={(amount) => put({ amount })} />
                    </div>
                    {kind.actions.length > 1 && (
                      <div>
                        <Button kind="plain" icon="trash" aria-label={`Remove action ${n + 1} of kind ${i + 1}`} onClick={(e) => takeOut(e.currentTarget, () => change(i, { actions: kind.actions.filter((_, at) => at !== n) }))}>
                          Remove
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
              {timesIn(kind) > SIMULATED.day && <Wrong>One kind of player does {SIMULATED.day} actions in a day at most.</Wrong>}
              <div className="row">
                {kind.actions.length < SIMULATED.actions && (
                  <Button icon="plus" data-add="" aria-label={`Add an action to kind ${i + 1}`} onClick={() => putIn(() => change(i, { actions: [...kind.actions, act()] }))}>
                    Add an action
                  </Button>
                )}
                {kinds.length > 1 && (
                  <Button kind="plain" icon="trash" aria-label={`Remove kind ${i + 1}`} onClick={(e) => takeOut(e.currentTarget, () => setKinds((all) => all.filter((_, at) => at !== i)), '[data-add="kind"]')}>
                    Remove this kind
                  </Button>
                )}
              </div>
            </div>
          </fieldset>
        ))}
        {run.problem && <Wrong>{run.problem.message}</Wrong>}
        <div className="row">
          <Button type="submit" kind="main" {...run.button} disabled={!fits}>
            Run the days
          </Button>
          {kinds.length < SIMULATED.kinds && (
            <Button icon="plus" data-add="kind" onClick={() => putIn(() => setKinds((all) => [...all, { name: "", plays: "50", actions: [act()] }]))}>
              Add a kind of player
            </Button>
          )}
        </div>
      </form>
      {said && (
        <section key={said.turn} ref={focusIt} tabIndex={-1} className="stack wide answer" aria-label="What the players have">
          {said.asked !== JSON.stringify(body) && <State is="warn">These numbers are for the players as you had them.</State>}
          <Answer said={said.said} data={data} />
        </section>
      )}
    </>
  );
}

function Answer({ said: { players, warnings }, data }: { said: Simulated; data: Rewards }) {
  const days = players[0]!.days.map(({ day }) => day);
  const end = players.map((player) => ({ name: player.name, ...player.days.at(-1)! }));
  const currencies = data.currencies.filter(({ key }) => key in end[0]!.balances);
  const streaks = data.streaks.filter(({ key }) => key in end[0]!.streak);
  const linesOf = (read: (day: Simulated["players"][number]["days"][number]) => number) => players.map((player) => ({ name: player.name, values: player.days.map(read) }));
  // One line for each number and one column for each kind, so that what is compared stands side by side.
  const rows = [
    ...currencies.flatMap(({ key, title }) => [{ what: title, of: end.map(({ balances }) => balances[key]!) }, ...(key in end[0]!.levels ? [{ what: `Level in ${title}`, of: end.map(({ levels }) => levels[key]!) }] : [])]),
    { what: "Achievements reached", of: end.map(({ goals }) => goals) },
    ...streaks.map(({ key, title }) => ({ what: `Run of ${title}`, of: end.map(({ streak }) => streak[key]!) })),
  ];
  return (
    <>
      <Part sign="dates" title={`On day ${days.at(-1)}`}>
        <table className="table totals">
          <thead>
            <tr>
              <th scope="col">What they have</th>
              {end.map(({ name }) => <th key={name} scope="col" className="n mono">{name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ what, of }) => (
              <tr key={what}>
                <td data-name="What" className="long">{what}</td>
                {of.map((n, i) => <td key={i} data-name={end[i]!.name} className="n">{count(n)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Part>
      <Part sign="viewer" title="What to look at">
        {warnings.length ? (
          <ul className="stack tight">
            {warnings.map((warning) => (
              <li key={warning} className="note warn">
                <Icon name="warning-circle" />
                <p>
                  <Words>{warning}</Words>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            <State is="good">No warning from this run.</State>
          </p>
        )}
      </Part>
      {currencies.map((currency) => (
        <Part key={currency.key} sign="currency" title={currency.title}>
          <Lines what={`Balance of ${currency.title} by day, for each kind of player`} days={days} lines={linesOf((day) => day.balances[currency.key]!)} />
          {currency.key in end[0]!.levels && (
            <>
              <h3><Sign of="level" />Level in {currency.title}</h3>
              <Lines what={`Level in ${currency.title} by day, for each kind of player`} days={days} lines={linesOf((day) => day.levels[currency.key]!)} />
            </>
          )}
        </Part>
      ))}
    </>
  );
}
