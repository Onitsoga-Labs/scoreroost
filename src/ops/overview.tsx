import { useContext } from "react";
import { Link, useNavigate } from "react-router";
import type { Need, OpsDay, OpsEnding, OpsOverview } from "../../worker/contract";
import { useData } from "../api";
import { Bars } from "../chart";
import { WORDS } from "../limit-words";
import { SIGN } from "../signs";
import { Button, Figure, Fold, Go, Icon, Loaded, Page, Part, Stage, State, When, count } from "../ui";
import "./desk.css";
import { Alone, Behind, Scroll, about, jobName, num, useFix } from "./kit";
import { useMail } from "./mail";
import { dayLines, normal } from "./normal";
import { Setup } from "./setup";

const ICONS: Record<Need["kind"], string> = { error: SIGN.errors, job: SIGN.clock, backup: SIGN.backup, budget: SIGN.limit, size: SIGN.warning, jump: SIGN.stats, listing: SIGN.directory, alerts: SIGN.email, agents: SIGN.agent, studio: SIGN.studio };
/** The fix of a need that is a page. An error, a job and a backup are fixed on their line. */
const FIX: Record<Need["kind"], string> = { error: "Open the errors", job: "Open the jobs", backup: "Open the jobs", budget: "Open the limits", size: "Look at the app", jump: "Look at the app", listing: "Answer", alerts: "Set up email", agents: "Open the switches", studio: "Open the studio" };

/** Today's numbers, each with the page that holds its records. */
const TODAY: [Exclude<keyof OpsDay, "day">, string, string][] = [
  ["sign_ups", "New people", "developers"],
  ["apps", "Active apps", "apps"],
  ["events", "Events", "usage"],
  ["players", "Players", "usage"],
  ["refused", "Refused", "apps?sort=refused"],
  ["rows", WORDS.rows_written.name, "usage"],
  ["errors", "Errors", "errors"],
];

/** The first page of the desk. A new copy opens with its setup. When we cannot read how far that is, the overview comes all the same. */
export function Home() {
  const mail = useMail();
  if (!mail.data && !mail.problem) return <Loaded from={mail} height="60vh">{() => null}</Loaded>;
  const step = mail.data?.first_setup;
  return step ? <Setup it={mail.data!} step={step} reload={mail.reload} /> : <Overview />;
}

export function Overview() {
  const overview = useData<OpsOverview>("/api/ops/overview?days=30", 60_000);
  const { may_delete, left } = useData<OpsEnding>("/api/ops/ending").data ?? {};
  const go = useNavigate();
  const alone = useContext(Alone).is;
  return (
    <Page title="Overview">
      {may_delete && !!left?.studios && (
        <div className="note warn">
          <Icon name="warning-circle" />
          <p><b>{left.studios === 1 ? "1 studio is" : `${count(left.studios)} studios are`} still here after the last day.</b> Their time to download is over, and no job deletes the data of their players. <Link to="/ops/studios">Delete each studio</Link></p>
        </div>
      )}
      <Loaded from={overview} height="40rem">
        {({ needs, today, days, apps, people, many_players }) => {
          const before = days.filter((day) => day.day !== today.day);
          const month = days.reduce((sum, day) => sum + day.cost, 0);
          return (
            <>
              <Stage
                title={needs.length ? "Needs you" : "All is well"}
                side={needs.length > 0 ? <span className="small quiet">{needs.length === 1 ? "1 thing" : `${needs.length} things`}, the worst first</span> : <State is="good">healthy</State>}
              >
                {needs.length ? (
                  <ul className="desk-needs">
                    {needs.map((need) => (
                      <NeedLine key={`${need.kind} ${need.act ?? need.text}`} need={need} reload={overview.reload} />
                    ))}
                  </ul>
                ) : (
                  <p className="desk-calm">{may_delete && left?.studios ? "Only the studios above." : "Nothing needs you now."}</p>
                )}
              </Stage>
              <Part sign="cost" title="Estimated cost of the apps">
                <div className="stack tight desk-cost">
                  <p>
                    <b>{about(month)}</b> in the last 30 days, {about(today.cost)} of it today.
                  </p>
                  <p className="quiet small">At Cloudflare's list prices, without subtracting what your plan includes. Your Cloudflare bill has the real number. <Link to="/ops/usage">See the cost of each app</Link></p>
                </div>
              </Part>
              <Part title="Today so far" side={<span className="small quiet">in UTC</span>}>
                <dl className="desk-today">
                  {TODAY.filter(([key]) => !(alone && key === "sign_ups")).map(([key, name, to]) => {
                    const usual = normal(before, (day) => day[key]);
                    return (
                      <div key={key}>
                        <dt>{name}</dt>
                        <dd>
                          <Link to={`/ops/${to}`}><Figure n={today[key]} /></Link>
                        </dd>
                        {usual !== undefined && <dd className="usual">normal day: {count(Math.round(usual))}</dd>}
                      </div>
                    );
                  })}
                </dl>
                <p className="quiet small">Refused counts what apps turned down, such as a score that breaks a rule of its board. Open an app to see the reasons.</p>
                <p className="quiet">
                  In all: {!alone && <><Link to="/ops/developers">{count(people)} {people === 1 ? "person" : "people"}</Link> and </>}<Link to="/ops/apps">{count(apps)} {apps === 1 ? "app" : "apps"}</Link>.
                </p>
                {many_players !== null && (
                  <p className="quiet">
                    Your games reached {count(many_players)} players in one month. <Link to="/ops/license">See if you need a license</Link>.
                  </p>
                )}
                <Behind />
              </Part>
              <Part sign="dates" title="Last 30 days">
                <div className="desk-chart">
                  <Bars
                    bare
                    what="Events of each day"
                    names={["Day", "Events"]}
                    note="Events of each day. Press a bar to open that day."
                    bars={days.map((day) => ({ name: day.day, value: day.events, about: <span>{count(day.events)} events, {count(day.refused)} refused</span> }))}
                    onPick={(at) => go(`/ops/usage/${days[at]!.day}`)}
                  />
                </div>
                <Fold title="Every day as a table">
                <Scroll label="Numbers of each day">
                  <table className="table by-day">
                    <thead>
                      <tr>
                        <th scope="col">Day</th>
                        <th scope="col" className="n">Events</th>
                        <th scope="col" className="n">Refused</th>
                        <th scope="col" className="n">Errors</th>
                        {!alone && <th scope="col" className="n">New people</th>}
                        <th scope="col" className="n">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dayLines(days).map((line) =>
                        "day" in line ? (
                          <tr key={line.day.day}>
                            <th scope="row"><Link className="whole" to={`/ops/usage/${line.day.day}`}>{line.day.day}</Link></th>
                            {num("Events", line.day.events)}
                            {num("Refused", line.day.refused)}
                            {num("Errors", line.day.errors)}
                            {!alone && num("New people", line.day.sign_ups)}
                            <td className="n" data-name="Cost">{about(line.day.cost)}</td>
                          </tr>
                        ) : (
                          <tr key={line.to} className="quiet-days">
                            <th scope="row" colSpan={alone ? 5 : 6}>
                              <Link to={`/ops/usage/${line.to}`}>{line.from === line.to ? line.to : `${line.from} to ${line.to}`}</Link>: no traffic
                            </th>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </Scroll>
                </Fold>
              </Part>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** One thing that needs the owner, with its fix. */
function NeedLine({ need, reload }: { need: Need; reload: () => void }) {
  const fix = useFix(reload);
  const { act } = need;
  // The server names a job as the code does.
  const text = need.kind === "job" && act ? need.text.replace(`job ${act}`, `job “${jobName(act)}”`) : need.text;
  return (
    <li>
      <Icon name={ICONS[need.kind]} />
      <div>
        <Link to={need.to}>{text}</Link>
        <p>
          <When time={need.since} />
        </p>
      </div>
      {need.kind === "error" && act ? (
        <Button icon="check" {...fix.button} aria-label={`Mark solved: ${text}`} onClick={() => fix.solve(act)}>
          Mark solved
        </Button>
      ) : (need.kind === "job" || need.kind === "backup") && act ? (
        <Button
          icon="arrows-clockwise"
          {...fix.button}
          aria-label={`Run the job “${jobName(act)}” now`}
          onClick={() => fix.run(act)}
        >
          Run now
        </Button>
      ) : (
        <Go to={need.to}>{FIX[need.kind]}</Go>
      )}
    </li>
  );
}
