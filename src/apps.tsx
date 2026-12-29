import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { AppLine, May } from "../worker/contract";
import { api, useAct } from "./api";
import "./rooms.css";
import { paired, useApps, useStudio } from "./shell";
import { atStudio } from "./studios";
import { far } from "./test-app";
import { Button, Empty, Field, Figure, Go, LastCame, Loaded, Logo, Page, Part, Sign, Stage, State, Tag, Wrong, count } from "./ui";
import { useUnsaved } from "./unsaved";

/** Every app of the open studio: first those that run, with what came in today, then those that wait for something, with the next step. */
export function AppList() {
  const apps = useApps();
  const [making, setMaking] = useState(false);
  const { where, ...open } = useStudio();
  const { id, name, may, room, most, frozen, state } = open.studio!;
  const full = !may.manage || !room;
  const some = !!apps.data?.apps.some(({ workspace }) => workspace === id);
  return (
    <Page title="Apps" about={[where, !some && "An app holds the boards of one game."].filter(Boolean).join(" ")} action={some && !full && !making && <Button kind="main" icon="plus" onClick={() => setMaking(true)}>New app</Button>}>
      {making && !full && <NewApp onStop={() => setMaking(false)} />}
      <Loaded from={apps} height="16rem">
        {({ apps }) => {
          const all = paired(apps.filter(({ workspace }) => workspace === id));
          const runs = ({ app }: Pair) => app.status === "live" && !!app.last_event_at;
          const live = all.filter(runs);
          const rest = all.filter((pair) => !runs(pair));
          return all.length ? (
            <>
              {live.length > 0 && (
                <Stage sign="event" title="Today" side={<span className="quiet small">Since midnight UTC</span>}>
                  <ul className={`apps ${live.length < 4 ? "few" : ""}`}>
                    {live.map((pair) => <Live key={pair.app.id} {...pair} />)}
                  </ul>
                </Stage>
              )}
              {rest.length > 0 && (
                <Part sign="clock" title="Not running">
                  <ul className="holds">
                    {rest.map((pair) => <Waits key={pair.app.id} {...pair} may={may} />)}
                  </ul>
                </Part>
              )}
              {full && may.manage && <p className="quiet small">{name} can have {most} apps. A test app does not count.</p>}
            </>
          ) : !full ? (
            <FirstApp />
          ) : (
            <Empty sign="app" title="No app yet">
              <p className="quiet">{frozen || state === "closing" ? "Nothing new can be made in this studio now." : "An owner or an admin of the studio can make one."}</p>
            </Empty>
          );
        }}
      </Loaded>
    </Page>
  );
}

type Pair = { app: AppLine; test?: AppLine };

function Live({ app, test }: Pair) {
  const at = `/app/${app.id}`;
  return (
    <li>
      <Logo of={app} size={40} />
      <div className="who">
        <h3><Link className="whole" to={at}>{app.name}</Link>{app.test && <Tag>TEST</Tag>}</h3>
        <p className="row small">
          {(app.used ?? 0) >= 100 ? <State is="bad">at a spending limit</State> : (app.used ?? 0) >= 80 ? <State is="warn">{app.used}% of its limit for today used</State> : <State is="good">live</State>}
          <span className="quiet">last event <LastCame time={app.last_event_at} ahead={app.ahead} /></span>
        </p>
        <TestLine test={test} />
      </div>
      <dl>
        <div className="most"><dt>{app.events === 1 ? "event" : "events"}</dt><dd><Link to={`${at}/events`}><Figure n={app.events} /></Link></dd></div>
        <div><dt>{app.players === 1 ? "player" : "players"}</dt><dd><Link to={`${at}/players`}><Figure n={app.players} /></Link></dd></div>
        <div><dt>refused</dt><dd>{app.refused ? <Link to={`${at}/events?show=refused`}><Figure n={app.refused} /></Link> : 0}</dd></div>
      </dl>
    </li>
  );
}

function Waits({ app, test, may }: Pair & { may: May }) {
  const at = `/app/${app.id}`;
  const [is, says, step] =
    app.status === "suspended" ? (["bad", "Suspended. It takes no events, and its data is still here."] as const)
    : app.status === "restoring" ? (["wait", "Loading a backup. It takes events again when that is done."] as const)
    : !app.boards && !app.rewards ? (["wait", "Has no board and no reward yet", may.boards && { to: `${at}/boards/+new`, label: "Make a board" }] as const)
    : !app.keys ? (["wait", "Needs a secret key for your server", may.manage && { to: `${at}/keys`, label: "Make a key" }] as const)
    : (["wait", "Waits for its first event", { to: at, label: "Send the first event" }] as const);
  return (
    <li>
      <Logo of={app} size={40} />
      <div className="stack tight">
        <h3 className="row"><Link className="whole" to={at}>{app.name}</Link>{app.test && <Tag>TEST</Tag>}</h3>
        <p className="row small"><State is={is}>{says}</State></p>
        <TestLine test={test} />
      </div>
      {step && <Go to={step.to}>{step.label}</Go>}
    </li>
  );
}

/** A test app belongs to its live app, so it is one line under it. */
const TestLine = ({ test }: { test?: AppLine }) =>
  test && (
    <p className="small test-line">
      <Link to={`/app/${test.id}`} aria-label={`${test.name}, the test app`}><Tag>TEST</Tag></Link>
      <span className="quiet">{test.ahead ? `Its clock is ${far(test.ahead)} ahead. ` : ""}{test.events ? `${count(test.events)} ${test.events === 1 ? "event" : "events"} today` : "No event today"}</span>
    </p>
  );

function FirstApp() {
  const { studio } = useStudio();
  return (
    <div className="two">
      <section className="stack">
        <h2><Sign of="app" />Make your first app</h2>
        <NewApp />
      </section>
      <section className="stack">
        <h2><Sign of="agent" />Or let your coding agent do it</h2>
        <p className="quiet">It reads your game's code, makes the app and its boards, and writes the calls. You approve what each board does.</p>
        <div>
          <Link className="button" to={`${atStudio(studio!.id)}/agents`}>Let an agent in</Link>
        </div>
      </section>
    </div>
  );
}

function NewApp({ onStop }: { onStop?: () => void }) {
  const [name, setName] = useState("");
  const { reload } = useApps();
  const studio = useStudio().studio!;
  const go = useNavigate();
  useUnsaved(!!name.trim());
  const make = useAct(async () => {
    const { id } = await api<{ id: string }>("/api/apps", { method: "POST", body: { name: name.trim(), workspace: studio.id } });
    reload();
    go(`/app/${id}`);
  }, () => `${name.trim()} is made. Next comes its first event.`);
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), name.trim() && make.act())}>
      <Field label="Name of the game" hint="Players can see this name, such as on a board's public page or in a sign-in email. For test scores, make a test app later, in the settings of this one." value={name} onChange={setName} maxLength={60} autoComplete="off" autoFocus={!!onStop} required />
      {studio.role !== "owner" && <p className="quiet">The app goes into {studio.name}, and everybody in it can see it.</p>}
      {make.problem && <Wrong>{make.problem.message}</Wrong>}
      <div className="row">
        <Button type="submit" kind="main" {...make.button} disabled={!name.trim()}>Make the app</Button>
        {onStop && <Button kind="plain" onClick={onStop}>Cancel</Button>}
      </div>
    </form>
  );
}
