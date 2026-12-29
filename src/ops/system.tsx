import { type ReactNode, useContext, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import type { OpsAlerts, OpsAudit, OpsEnding, OpsError, OpsErrors, OpsJob, OpsQuiet, OpsSettings, OpsUsage, OpsUsageDay } from "../../worker/contract";
import { QUIET_MONTHS } from "../../worker/numbers";
import { api, saveFile, useAct, useData } from "../api";
import { Words } from "../app";
import { Bars } from "../chart";
import { WORDS } from "../limit-words";
import { wrongNotice } from "../notice";
import { Need } from "../privacy";
import { SaveRow, useUnsaved } from "../unsaved";
import { WordingOf } from "../wording";
import { Ask, Button, Empty, Field, Fold, Id, Loaded, Num, Page, Part, Pick, State, Switch, Views, When, Wrong, count, goTo, wrongNumber } from "../ui";
import { DESK_VIEWS } from "../views";
import "../settings.css";
import "./desk.css";
import { Kinds } from "./alerts";
import { AlertMail, MailState, useMail } from "./mail";
import { Alone, AuditTable, Behind, JOBS, Risk, Scroll, about, bytes, jobName, num, useFix } from "./kit";
import { jobState, wrongLastDay } from "./normal";

const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });

export function Usage() {
  const usage = useData<OpsUsage>("/api/ops/usage");
  return (
    <Page title="Usage and cost" about="What the apps cost at Cloudflare's list prices, the most expensive app first.">
      <Loaded from={usage}>
        {({ month, apps, total, prices, read_on }) => (
          <>
            <div className="stack tight desk-cost">
              <p><b>{about(total)}</b> for all apps in {monthName(month)}.</p>
              <p className="quiet small">An estimate, so your Cloudflare bill has the real number. We don't subtract what your Cloudflare plan includes. Not counted: the plan's own fee, CPU time, the main database, stored files, emails and taxes.</p>
              <Behind />
            </div>
            {apps.length ? (
              <Scroll label="Usage of each app">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">App</th>
                      <th scope="col" className="n">Cost</th>
                      <th scope="col" className="n">Events</th>
                      <th scope="col" className="n">{WORDS.requests.name}</th>
                      <th scope="col" className="n">{WORDS.rows_written.name}</th>
                      <th scope="col" className="n">{WORDS.stored.name}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apps.map((app) => (
                      <tr key={app.id}>
                        <td data-name="App">
                          {/* One block, so that the mark stays beside the name also on a phone. */}
                          <div>
                            <Link className="whole long" to={`/ops/apps/${encodeURIComponent(app.id)}`}>{app.name}</Link>
                            {app.jump && <> <State is="warn">far more rows today</State></>}
                          </div>
                        </td>
                        <td className="n" data-name="Cost">{about(app.cost_month)}</td>
                        {num("Events", app.events_month)}
                        {num(WORDS.requests.name, app.requests_month)}
                        {num(WORDS.rows_written.name, app.rows_month)}
                        <td className="n" data-name={WORDS.stored.name}>{bytes(app.storage)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ) : (
              <Empty sign="app" title="No app used anything this month">
                <p className="quiet">An app shows here after its first event.</p>
              </Empty>
            )}
            {apps.length > 0 && <p className="quiet small">Scores and changes are counted in rows, as Cloudflare bills them.</p>}
            <Fold title="The prices we count with" side={<span className="quiet small">read from Cloudflare on {read_on}</span>}>
              <dl className="asks">
                {prices.map(({ what, price }) => (
                  <div key={what}>
                    <dt>{what}</dt>
                    <dd>{price}</dd>
                  </div>
                ))}
              </dl>
            </Fold>
          </>
        )}
      </Loaded>
    </Page>
  );
}

/** One day, each app. The day table of the overview leads here. */
export function UsageDay() {
  const { day = "" } = useParams();
  const alone = useContext(Alone).is;
  const usage = useData<OpsUsageDay>(`/api/ops/usage/${encodeURIComponent(day)}`);
  return (
    <Page title={day} about="What each app used on this day, in UTC, the most expensive first.">
      <Loaded from={usage}>
        {({ apps, errors, sign_ups }) => (
          <>
            <dl className="facts">
              <div>
                <dt>Errors</dt>
                <dd><Link to="/ops/errors">{count(errors)}</Link></dd>
              </div>
              {!alone && (
                <div>
                  <dt>New people</dt>
                  <dd><Link to="/ops/developers">{count(sign_ups)}</Link></dd>
                </div>
              )}
            </dl>
            {apps.length ? (
              <Scroll label="Usage of each app on this day">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">App</th>
                      <th scope="col" className="n">Cost</th>
                      <th scope="col" className="n">Events</th>
                      <th scope="col" className="n">Refused</th>
                      <th scope="col" className="n">Players</th>
                      <th scope="col" className="n">{WORDS.rows_written.name}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apps.map((app) => (
                      <tr key={app.id}>
                        <td data-name="App">{app.name === null ? <span className="quiet">an app that is gone</span> : <Link className="whole long" to={`/ops/apps/${encodeURIComponent(app.id)}`}>{app.name}</Link>}</td>
                        <td className="n" data-name="Cost">{about(app.cost)}</td>
                        {num("Events", app.events)}
                        {num("Refused", app.refused)}
                        {num("Players", app.players)}
                        {num(WORDS.rows_written.name, app.rows)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ) : (
              <Empty sign="app" title="No app used anything on this day">
                <p className="quiet"><Link to="/ops">Back to the overview</Link></p>
              </Empty>
            )}
          </>
        )}
      </Loaded>
    </Page>
  );
}

const OPEN_SHOWN = 20;
const MOST_ERRORS = 200; // The server gives no more, the open ones first.
/** An hour of the server, such as 2026-12-25T13. */
const hourName = (hour: string) => `${hour.slice(5, 10)} ${hour.slice(11)}:00`;

/** A job that is late or whose last run failed. */
const fault = (job: OpsJob) => job.late || job.runs[0]?.ok === false;

export function Errors() {
  const found = useData<OpsErrors>("/api/ops/errors", 60_000);
  const open = found.data?.errors.filter((error) => error.solved === null).length;
  return (
    <Page title="Errors and jobs">
      <Views
        label="Errors and jobs"
        base="/ops/errors"
        views={DESK_VIEWS.errors}
        of={{ "": open || undefined, jobs: found.data?.jobs.filter(fault).length || undefined }}
        show={{
          "": () => <Loaded from={found} height="30rem">{(it) => <Causes it={it} reload={found.reload} />}</Loaded>,
          jobs: () => <Loaded from={found} height="30rem">{(it) => <Jobs jobs={it.jobs} reload={found.reload} />}</Loaded>,
        }}
      />
    </Page>
  );
}

function Causes({ it: { errors, hours, usual, high }, reload }: { it: OpsErrors; reload: () => Promise<void> }) {
  const open = errors.filter((error) => error.solved === null);
  const solved = errors.filter((error) => error.solved !== null);
  const list = (some: OpsError[]) => <ul className="holds">{some.map((error) => <ErrorLine key={error.cause} error={error} reload={reload} />)}</ul>;
  return (
    <>
      <Part id="errors" sign="errors" title="Errors, by cause" side={open.length ? <State is="bad">{errors.length === MOST_ERRORS && !solved.length ? `${MOST_ERRORS} or more open` : `${open.length} open`}</State> : <State is="good">none open</State>}>
        {open.length ? (
          <>
            {list(open.slice(0, OPEN_SHOWN))}
            {open.length > OPEN_SHOWN && (
              <details>
                <summary>{open.length - OPEN_SHOWN} more open</summary>
                {list(open.slice(OPEN_SHOWN))}
              </details>
            )}
          </>
        ) : (
          <p className="quiet">{solved.length ? "Nothing is open." : "No error is on record. When something breaks, it shows here with what to do about it."}</p>
        )}
        {solved.length > 0 && (
          <details>
            <summary>{solved.length} solved</summary>
            <div className="stack">
              <p className="quiet small">An error that doesn't come back for 7 days is solved by itself.</p>
              {list(solved)}
            </div>
          </details>
        )}
      </Part>
      {hours.some(({ times }) => times) && (
        <Part sign="stats" title="Errors by the hour" side={high && <State is="bad">far more than usual</State>}>
          <Bars
            what="Errors of each hour"
            names={["Hour", "Errors"]}
            note={`The last 48 hours, in UTC. ${usual < 0.5 ? "In a usual hour of the last 7 days there is hardly any." : `A usual hour of the last 7 days has about ${count(Math.round(usual))}.`}`}
            bars={hours.map(({ hour, times }) => ({ name: hourName(hour), value: times, about: <span>{times === 1 ? "1 error" : `${count(times)} errors`}</span> }))}
          />
        </Part>
      )}
    </>
  );
}

function Jobs({ jobs, reload }: { jobs: OpsJob[]; reload: () => Promise<void> }) {
  const faults = jobs.filter(fault).length;
  return (
    <Part
      sign="clock"
      title="Jobs"
      alone
      side={faults ? <State is="bad">{faults === 1 ? "1 needs a look" : `${faults} need a look`}</State> : jobs.some((job) => job.runs.length) ? <State is="good">all on time</State> : <State is="none">none has run yet</State>}
    >
      <p className="quiet">These run by themselves, and running one twice does no harm. On a new copy the hourly ones start within the hour, and the others the first night.</p>
      <ul className="holds desk-jobs">
        {[...jobs].sort((a, b) => Number(fault(b)) - Number(fault(a))).map((job) => (
          <Job key={job.job} job={job} reload={reload} />
        ))}
      </ul>
    </Part>
  );
}

type Mute = "day" | "week" | "month" | "solved" | "off";
/** With "off" only while it is muted, so that one button does both and the keyboard stays on it. */
const MUTES: { value: Mute; label: string; said: string }[] = [
  { value: "day", label: "A day", said: "for a day" },
  { value: "week", label: "A week", said: "for a week" },
  { value: "month", label: "A month", said: "for a month" },
  { value: "solved", label: "Until it's solved", said: "until it's solved" },
  { value: "off", label: "No longer", said: "" },
];

/** One cause: what broke, what that means and what to do, and then where to look. */
function ErrorLine({ error, reload }: { error: OpsError; reload: () => Promise<void> }) {
  const { cause, name, place, message, says, next, app, app_name, times, first, last, solved, again, muted, version, short } = error;
  // A solved line leaves with its button. The keyboard goes to the head of the list.
  const fix = useFix(() => void reload().then(() => document.activeElement === document.body && goTo(document.querySelector<HTMLElement>("#errors h2")!)));
  const [long, setLong] = useState<Mute>("day");
  const quiet = muted !== null;
  const what = `${name || "A failure"} in ${place}`;
  return (
    <li>
      <div className="stack tight">
        <h3 className="long">{says}</h3>
        {(again > 0 || quiet || solved !== null) && (
          <p className="did">
            {solved !== null && <State is="good"><span>solved <When time={solved} /></span></State>}
            {again > 0 && <State is="warn" icon="arrows-clockwise">{again === 1 ? "came back after it was solved" : `came back ${count(again)} times after it was solved`}</State>}
            {quiet && <State is="none">{muted === "solved" ? "no mails until it's solved" : `no mails until ${new Date(muted).toISOString().slice(0, 16).replace("T", " ")} UTC`}</State>}
          </p>
        )}
        <p><b>What to do:</b> <Words>{next}</Words></p>
        <p className="quiet small">
          {app && <>{app_name === null ? "An app that is gone" : <Link to={`/ops/apps/${encodeURIComponent(app)}`}>{app_name}</Link>}, </>}
          {times === 1 ? <>once, <When time={last} /></> : <>{count(times)} times, last <When time={last} /></>}
        </p>
        <Fold title="Details" side={<code className="quiet long">{name || "A failure"}</code>}>
          <dl className="desk-means">
            {message && <div><dt>Error</dt><dd><code>{message}</code></dd></div>}
            <div><dt>Where</dt><dd><code>{place}</code></dd></div>
            {times > 1 && <div><dt>First</dt><dd><When time={first} /></dd></div>}
            {version && <div><dt>Version</dt><dd><code title={version}>{version.slice(0, 8)}</code></dd></div>}
          </dl>
        </Fold>
        {short && <p className="quiet small">Cloudflare has short faults like this one, so it sends a mail only from the third within an hour.</p>}
      </div>
      {solved === null && (
        <div className="row">
          <Button icon="check" {...fix.button} aria-label={`Mark solved: ${what}`} onClick={() => fix.solve(cause)}>Mark solved</Button>
          <Risk
            label={quiet ? "Change the mute" : "Mute"}
            of={what}
            says={() => (long === "off" ? "It sends mails again." : `No mails about it ${MUTES.find(({ value }) => value === long)!.said}.`)}
            calm
            title={quiet ? "Keep these mails muted?" : "Mute the mails about this error?"}
            yes={quiet ? "Save" : "Mute it"}
            run={async () => {
              await api(`/api/ops/errors/${encodeURIComponent(cause)}/mute`, { method: "POST", body: { mute: long } });
              await reload();
              setLong("day");
            }}
          >
            <p>The desk still shows it and counts it. All other errors send mails as before.</p>
            <Pick label="No mails for" value={long} onChange={setLong} options={MUTES.filter(({ value }) => quiet || value !== "off")} />
          </Risk>
        </div>
      )}
    </li>
  );
}

const Ran = ({ run }: { run: OpsJob["runs"][number] }) => (
  <>
    {run.ok ? <State is="good">ran</State> : run.ok === false ? <State is="bad">failed</State> : run.ended === null ? <State is="warn">did not finish</State> : <State is="none">no result</State>} <When time={run.started} />
    {run.note && <div className="long quiet small">{run.note}</div>}
  </>
);

/** One job: what it is, how often it runs, and how its last run went. */
function Job({ job, reload }: { job: OpsJob; reload: () => void }) {
  const fix = useFix(reload);
  const [is, words] = jobState(job);
  const name = jobName(job.job);
  const [last, ...earlier] = job.runs;
  return (
    <li>
      <div className="stack tight">
        <p><b>{name}</b> <span className="quiet small">{JOBS[job.job]?.[1]} <code>{job.job}</code></span></p>
        <p className="quiet small">{JOBS[job.job]?.[2]}</p>
        <div className="row">
          <State is={is} icon={is === "warn" ? "clock" : undefined}>{words}</State>
          {last && last.ok !== null && <span className="small quiet">last run <When time={last.started} /></span>}
        </div>
        {last && (last.ok === null ? <div className="small"><Ran run={last} /></div> : last.note && <div className="long quiet small">{last.note}</div>)}
        {earlier.length > 0 && (
          <details>
            <summary>{earlier.length} earlier</summary>
            <ul>{earlier.map((run, i) => <li key={i}><Ran run={run} /></li>)}</ul>
          </details>
        )}
      </div>
      <Button icon="arrows-clockwise" {...fix.button} aria-label={`Run now: ${name}`} onClick={() => fix.run(job.job)}>Run now</Button>
    </li>
  );
}

/** The lines on screen as a file, one JSON line each. */
const download = (lines: OpsAudit["lines"]) => saveFile(lines.map((line) => `${JSON.stringify(line)}\n`), "application/x-ndjson", `audit-${new Date().toISOString().slice(0, 10)}.jsonl`);

export function Audit() {
  const [query, setQuery] = useSearchParams();
  const asked = query.toString();
  const audit = useData<OpsAudit>(`/api/ops/audit${asked ? `?${asked}` : ""}`);
  const person = query.get("person") ?? ""; // From the page of a person.
  const filtered = ["app", "workspace", "person", "by"].some((name) => query.has(name));
  const older = (next: number) => {
    const to = new URLSearchParams(query);
    to.set("before", String(next));
    return `?${to}`;
  };
  const newest = new URLSearchParams(query);
  newest.delete("before");
  return (
    <Page title="Changes" about="Who changed what in this copy in the last 12 months: you, people, agents, keys and ScoreRoost by itself. Each studio has its own list under Changes." action={!!audit.data?.lines.length && <Button icon="download-simple" onClick={() => download(audit.data!.lines)}>Download these lines</Button>}>
      {/* The key fills the fields again when a link or the back button changes the address. */}
      <Filter key={`${query.get("app")} ${query.get("workspace")}`} app={query.get("app") ?? ""} workspace={query.get("workspace") ?? ""} person={person} by={query.get("by") ?? ""} apply={setQuery} />
      <Loaded from={audit}>
        {({ lines, next }) => (
          <>
            {lines.length ? (
              <AuditTable lines={lines} />
            ) : (
              <Empty sign="audit" title={filtered ? "No change matches" : "No change yet"}>
                <p className="quiet">{filtered ? "Check the id, or show all changes." : "When somebody changes an account, an app or a key, a line says so here."}</p>
              </Empty>
            )}
            <div className="row">
              {query.has("before") && <Link to={`?${newest}`}>Back to the newest</Link>}
              {next !== null && <Link to={older(next)}>Older</Link>}
            </div>
          </>
        )}
      </Loaded>
    </Page>
  );
}

const WHO = [
  { value: "", label: "Everybody" },
  { value: "owner", label: "You, on this desk" },
  { value: "scoreroost", label: "ScoreRoost" },
  { value: "developer", label: "People, in their studios" },
  { value: "agent", label: "Agents" },
  { value: "key", label: "Keys" },
];

function Filter({ app: firstApp, workspace: firstWorkspace, person, by, apply }: { app: string; workspace: string; person: string; by: string; apply: (to: Record<string, string>) => void }) {
  const [app, setApp] = useState(firstApp);
  const [workspace, setWorkspace] = useState(firstWorkspace);
  const send = (who: string) => apply({ ...(app.trim() && { app: app.trim() }), ...(workspace.trim() && { workspace: workspace.trim() }), ...(person && { person }), ...(who && { by: who }) });
  return (
    <div className="stack">
      {person && <p>This shows only the account <Id>{person}</Id> and the studios that this person owns.</p>}
      <Pick label="Changes by" value={by} onChange={send} options={WHO} />
      <Fold title="Only one app or studio" open={!!(firstApp || firstWorkspace)}>
        <form className="row bottom" onSubmit={(e) => (e.preventDefault(), send(by))}>
          <Field label="App id" value={app} onChange={setApp} autoComplete="off" spellCheck={false} />
          <Field label="Studio id" value={workspace} onChange={setWorkspace} autoComplete="off" spellCheck={false} />
          <Button type="submit" icon="magnifying-glass">Filter</Button>
        </form>
        <p className="quiet small">The id is under each name in the list, and on the page of the app or studio.</p>
      </Fold>
      {(firstApp || firstWorkspace || person || by) && <div><Button kind="plain" onClick={() => apply({})}>Show all</Button></div>}
    </div>
  );
}

type Change = Partial<Omit<OpsSettings, "email" | "cloudflare" | "last_day" | "upload_wording" | "alone">> & { upload_wording?: object | null };
type Changes = (to: Change) => Promise<void>;
type Its = { settings: OpsSettings; change: Changes };

export function Settings() {
  const settings = useData<OpsSettings>("/api/ops/settings");
  const change: Changes = async (to) => {
    await api("/api/ops/settings", { method: "PATCH", body: to });
    await settings.reload();
  };
  return (
    <Page title="Settings" about="Each change counts at once, without a deploy.">
      <Loaded from={settings} height="30rem">
        {(it) => (
          <Views
            label="Settings"
            base="/ops/settings"
            views={DESK_VIEWS.settings}
            show={{
              "": () => <ThisCopy settings={it} change={change} />,
              mail: () => <Mails settings={it} change={change} />,
              switches: () => <Switches settings={it} change={change} />,
              end: () => <End settings={it} />,
            }}
          />
        )}
      </Loaded>
    </Page>
  );
}

/** A switch of the service. Closing something asks first. Opening it again is done at once. `says`: the message once it is on, and once it is off. */
function Toggle({ label, on, change, says, title, yes, children }: { label: string; on: boolean; change: (on: boolean) => Promise<void>; says: [on: string, off: string]; title: string; yes: string; children: ReactNode }) {
  const [asked, setAsked] = useState(false);
  const act = useAct(
    async (next: boolean) => {
      await change(next);
      setAsked(false);
    },
    (_, next) => says[next ? 0 : 1],
  );
  return (
    <div className="stack tight">
      <Switch label={label} checked={on} disabled={act.busy} onChange={(next) => (next ? act.act(true) : setAsked(true))} />
      {act.problem && !asked && <Wrong>{act.problem.message}</Wrong>}
      {asked && (
        <Ask title={title} yes={yes} busy={act.busy} problem={act.problem} onYes={() => act.act(false)} onNo={() => (setAsked(false), act.clear())}>
          {children}
        </Ask>
      )}
    </div>
  );
}

/** What matters only once other people have a login here, while the owner is alone. */
const forOthers = ({ alone, last_day }: OpsSettings, part: ReactNode) => (alone && !last_day ? <ForOthers>{part}</ForOthers> : part);

const End = ({ settings }: { settings: OpsSettings }) =>
  settings.alone && !settings.last_day ? (
    <div className="stack">
      <p className="quiet">Ending the service tells every studio by mail and gives it time to download its players. While only you sign in here, you don't need it.</p>
      <ForOthers><Ending /></ForOthers>
    </div>
  ) : (
    <Ending />
  );

/** Who this copy is run by, who gets in, and which logins stay. */
function ThisCopy({ settings, change }: Its) {
  const { cloudflare, last_day } = settings;
  return (
    <div className="settings">
      <RunBy now={settings} change={change} />
      <Part sign="players" title="Who gets in" side={last_day ? <State is="none">nobody new, because the service ends</State> : cloudflare ? cloudflare.team ? <State is="good">by Cloudflare's list</State> : <State is="warn">not set up right</State> : <State is="good">who you add</State>}>
        {cloudflare && !cloudflare.team ? (
          <p>People sign in with Cloudflare, but its settings here are wrong, so nobody comes in that way. Run <code>bun run setup login</code>, or follow <a href="/docs/your-own-copy#button">the steps for a copy from the button</a>. Until then a code from <code>bun run code</code> works, or a new setup password.</p>
        ) : cloudflare ? (
          <p className="quiet">People sign in with Cloudflare, and its policy decides who may. Whoever it lets in has a login here, and nobody has to add them. To change the list, open the <a href="https://dash.cloudflare.com/">Cloudflare dashboard</a>, then Zero Trust, Access controls, Applications.</p>
        ) : (
          <p className="quiet">Nobody can register. You add people under <Link to="/ops/developers">People</Link>. The owner and the admins of a studio can add people to it too, under People in that studio.</p>
        )}
      </Part>
      {forOthers(settings, <QuietLogins now={settings.quiet_login_months} change={change} />)}
    </div>
  );
}

/** Where the mails of the copy come from and go to, and which alerts it sends. */
function Mails({ settings, change }: Its) {
  const mail = useMail();
  const kinds = useData<OpsAlerts>("/api/ops/alerts");
  return (
    <div className="settings">
      <Part sign="email" title="Alerts by email" side={settings.alerts === "off" ? <State is="warn">off</State> : mail.data && <MailState of={mail.data.mail.state} />}>
        <p className="quiet">This copy emails you when something needs you. The desk shows everything, whatever you choose here.</p>
        <Toggle
          label="Send alerts by email"
          on={settings.alerts === "on"}
          change={(on) => change({ alerts: on ? "on" : "off" })}
          says={["Alerts are on.", "Alerts are off."]}
          title="Turn alerts off?"
          yes="Turn them off"
        >
          <p>No email tells you when something breaks. You see it only when you open the desk.</p>
        </Toggle>
        <Loaded from={mail} height="14rem">
          {(it) => <AlertMail it={it} reload={mail.reload} />}
        </Loaded>
      </Part>
      <Part sign="appSettings" title="Which alerts, and when">
        <Loaded from={kinds} height="30rem">
          {(it) => <Kinds it={{ ...it, alerts: settings.alerts }} reload={kinds.reload} />}
        </Loaded>
        <p className="quiet small">You can also leave out single limits under <Link to="/ops/limits/plan">Spending limits</Link>. Mails about the safety of an account always go out.</p>
      </Part>
    </div>
  );
}

/** What the whole copy does or refuses. Each one saves at once. */
function Switches({ settings, change }: Its) {
  return (
    <div className="settings">
      <Part sign="event" title="Writes" side={settings.intake === "on" ? <State is="good">on</State> : <State is="bad">stopped</State>}>
        <p className="quiet">Whether games can save anything on this copy.</p>
        <p className="small"><Link to="/ops/limits/stop">Stop or start all writes</Link></p>
      </Part>
      <Part sign="agent" title="Agents" side={settings.mcp === "on" ? <State is="good">let in</State> : <State is="bad">closed</State>}>
        <p className="quiet">When closed, <code>/mcp</code> refuses every agent. The games keep sending scores.</p>
        <Toggle
          label="Let agents in"
          on={settings.mcp === "on"}
          change={(on) => change({ mcp: on ? "on" : "off" })}
          says={["Agents can connect again.", "Agents are closed out."]}
          title="Close to all agents?"
          yes="Close it"
        >
          <p>Every connected agent is refused until you open it again. Their approvals stay.</p>
        </Toggle>
      </Part>
      <GameList on={settings.directory === "on"} />
      <Uploads now={settings} change={change} />
      {forOthers(
        settings,
        <Part sign="studio" title="Studios without an owner" side={settings.studio_moves === "on" ? <State is="good">on</State> : <State is="warn">off</State>}>
          <p className="quiet">When a studio loses its owner, its admins get mails 30, 7 and 1 days before it is deleted. One of them can take it over. One that is still played isn't deleted. When this is off, no studio is warned or deleted. No mail about the end of the service goes out either.</p>
          <Toggle
            label="Warn and delete studios without an owner"
            on={settings.studio_moves === "on"}
            change={(on) => change({ studio_moves: on ? "on" : "off" })}
            says={["Studios without an owner are warned and deleted again.", "Studios without an owner stay as they are."]}
            title="Stop warning and deleting?"
            yes="Turn it off"
          >
            <p>Each studio keeps its state until you start this again. Do this before D1 goes back to an older state.</p>
          </Toggle>
        </Part>,
      )}
    </div>
  );
}

/** The menu leaves this page out while the owner is alone and it is off, so the way to it stands here. */
const GameList = ({ on }: { on: boolean }) => (
  <Part sign="directory" title="Public game list" side={on ? <State is="good">public</State> : <State is="none">off</State>}>
    <p className="quiet">A public page at <code>/apps</code> that lists the games of this copy that you said yes to.</p>
    <p className="small"><Link to="/ops/directory">Open the public game list</Link></p>
  </Part>
);

/** Closed while the owner is the only one with a login. Nothing in it is drawn or read before it is opened. */
function ForOthers({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="desk-others" onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary>For when other people have a login here</summary>
      {opened && <div className="stack wide">{children}</div>}
    </details>
  );
}

/** Who runs this copy. The sign-in page, the account pages and the mails show it. An owner who is alone tells nobody, so nothing is missing then. */
const RunBy = ({ now, change }: { now: OpsSettings; change: Changes }) => (
  <Part sign="owner" title="Your name and contact" side={now.run_by && now.run_by_contact && now.run_by_notice ? <State is="good">complete</State> : <State is={now.alone ? "none" : "warn"}>{now.run_by ? "not complete" : "no name yet"}</State>}>
    <RunByForm key={JSON.stringify([now.run_by, now.run_by_contact, now.run_by_notice])} now={now} change={change} />
  </Part>
);

/** `yes` and `skip`: in the first setup, where the press also leads on, and `change` says how it ended. */
export function RunByForm({ now, change, yes, skip }: { now: OpsSettings; change: Changes; yes?: string; skip?: ReactNode }) {
  const [name, setName] = useState(now.run_by);
  const [contact, setContact] = useState(now.run_by_contact);
  const [notice, setNotice] = useState(now.run_by_notice);
  const to = { run_by: name.trim(), run_by_contact: contact.trim(), run_by_notice: notice.trim() };
  const wrong = {
    contact: !to.run_by_contact || /^https:\/\/[^\s/]+\.[^\s/]+/i.test(to.run_by_contact) || /^[^@\s:]+@[^@\s]+\.[^@\s]+$/.test(to.run_by_contact) ? undefined : "Write an email address, or a page that starts with https://.",
    notice: wrongNotice(to.run_by_notice),
  };
  const same = (Object.keys(to) as (keyof typeof to)[]).every((key) => to[key] === now[key]);
  const stray = !to.run_by && !!(to.run_by_contact || to.run_by_notice);
  const bad = stray || !!wrong.contact || !!wrong.notice;
  const save = useAct(() => change(to), yes ? null : () => (to.run_by ? "The sign-in page shows your name now." : "The sign-in page shows no name now."));
  useUnsaved(!!yes && !same); // Without `yes`, the row below says it.
  return (
    <>
      <p className="quiet">People who sign in see this name, and so do the mails from this copy. It's one name for all your studios, and it never shows in your games.</p>
      <p className="quiet">{now.alone ? "Only you sign in here, so you can leave it empty until you add someone." : "Other people sign in here, so link a privacy notice that says what you keep about them. If they run games of their own here, you also need a data processing agreement with them, because you store their players' data."}</p>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), (yes ? !!to.run_by : !same) && !bad && save.act())}>
        <Field label="Name" hint="Your own name or your company's." value={name} onChange={setName} maxLength={120} autoComplete="organization" wrong={stray ? "Write a name too, or nobody sees the rest." : undefined} />
        <Field label="Contact (optional)" hint="An email address, or a page that starts with https://. Anyone who opens the sign-in page sees it." value={contact} onChange={setContact} maxLength={254} autoComplete="off" spellCheck={false} wrong={wrong.contact} />
        <Field label="Link to your privacy notice (optional)" inputMode="url" value={notice} onChange={setNotice} maxLength={300} autoComplete="off" spellCheck={false} placeholder="https://studio.example/privacy" wrong={wrong.notice} />
        {yes ? (
          <div className="row">
            <Button type="submit" kind="main" {...save.button} disabled={!to.run_by || bad}>{yes}</Button>
            {skip}
          </div>
        ) : (
          <SaveRow dirty={!same} {...save.button} disabled={bad} onUndo={() => (setName(now.run_by), setContact(now.run_by_contact), setNotice(now.run_by_notice))}>Save your details</SaveRow>
        )}
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
      </form>
    </>
  );
}

/** The AI check of what people upload here. It closes nothing, so neither way asks. */
function Uploads({ now, change }: { now: OpsSettings; change: Changes }) {
  const on = now.check_pictures === "on";
  const save = useAct(
    (next: boolean) => change({ check_pictures: next ? "on" : "off" }),
    (_, next) => (next ? "New pictures are checked from now on." : "New pictures are no longer checked."),
  );
  return (
    <Part sign="logo" title="Uploaded pictures" side={on ? <State is="good">checked</State> : <State is="none">not checked</State>}>
      <p className="quiet">An AI model on Cloudflare can look at each new logo, icon, banner and screenshot in this copy. {now.upload_wording.changed.length ? "Nobody has tested your wording but you. A picture is refused when it clearly counts as sexual or as gore in your words." : "Only a picture that clearly shows nudity or gore is refused."} Pictures you already have aren't checked.</p>
      <Switch label="Check new pictures with AI" checked={on} disabled={save.busy || (!on && !now.ai)} onChange={save.act} />
      {!now.ai && <p><State is="warn">This copy has no AI model</State> <span className="small">Update it, and you can turn this on.</span></p>}
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <Need of="upload_checks" />
      <p className="quiet small">It uses the 10,000 neurons a day that Cloudflare gives each account for free. When your limit for them is reached, or the model doesn't answer, pictures go through without a check.</p>
      <WordingOf
        part="uploads"
        what="uploads"
        now={now.upload_wording}
        open
        off={on ? undefined : "This check is off, so the wording does nothing yet."}
        send={(upload_wording) => change({ upload_wording })}
      />
      <p className="small row"><Link to="/ops/limits">See the limits</Link><a href="/docs/checks#uploads">How the check works</a></p>
    </Part>
  );
}

/** Logins that nobody uses. An address stays only as long as somebody needs it. */
function QuietLogins({ now, change }: { now: string; change: Changes }) {
  const from = useData<OpsQuiet>("/api/ops/quiet");
  const on = now !== "off";
  const usual = String(QUIET_MONTHS.usual);
  const [months, setMonths] = useState(on ? now : usual);
  const fits = !wrongNumber(months, QUIET_MONTHS.least, QUIET_MONTHS.most);
  const save = useAct(
    async (to: string) => {
      await change({ quiet_login_months: to });
      await from.reload();
    },
    (_, to) => (to === "off" ? "Logins stay until somebody deletes them." : `The number is saved: ${to} months without a sign-in.`),
  );
  return (
    <Part sign="account" title="Logins that nobody uses" side={from.data && (from.data.deletes ? <State is="good">cleaned up</State> : <State is="warn">stay</State>)}>
      <p className="quiet">A login that nobody uses is deleted, after a mail 30 days before. The owner of a studio and the owner of this copy always stay.</p>
      <Switch label="Delete unused logins" checked={on} disabled={save.busy} onChange={(next) => (next && setMonths(usual), save.act(next ? usual : "off"))} />
      {on && (
        <form className="stack" onSubmit={(e) => (e.preventDefault(), fits && months.trim() !== now && save.act(months.trim()))}>
          <Num label="Months without a sign-in" hint={`From ${QUIET_MONTHS.least} to ${QUIET_MONTHS.most}. A new number tells everybody again before they go.`} least={QUIET_MONTHS.least} most={QUIET_MONTHS.most} value={months} onChange={setMonths} />
          <SaveRow dirty={months.trim() !== now} {...save.button} disabled={!fits} onUndo={() => setMonths(now)}>Save the months</SaveRow>
        </form>
      )}
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <Loaded from={from} height="4rem">
        {({ months, mail, deletes, people, more }) => (
          <>
            {!mail && on && <p><State is="warn">This copy cannot send email</State> <span className="quiet">So nobody can be told, and no login goes by itself. Delete one on its page.</span></p>}
            {mail && on && !deletes && <p className="quiet">The service has a last day, so every login stays until then.</p>}
            {people.length ? (
              <details>
                <summary>{people.length + more === 1 ? "1 login" : `${count(people.length + more)} logins`} without a sign-in for {months ?? QUIET_MONTHS.usual} months, or soon</summary>
                <ul className="holds">
                  {people.map((one) => (
                    <li key={one.user}>
                      <div className="stack tight">
                        <Link className="whole long" to={`/ops/developers/${encodeURIComponent(one.user)}`}>{one.email}</Link>
                        <p className="quiet small">Last sign-in in {one.month}. {one.goes ? `Told, and goes on ${new Date(one.goes).toISOString().slice(0, 10)}.` : one.warned ? "Told." : "Not told yet."}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                {more > 0 && <p className="quiet small">And {count(more)} more.</p>}
              </details>
            ) : (
              <p className="quiet small">No login is unused for that long, or will be in the next 30 days.</p>
            )}
          </>
        )}
      </Loaded>
    </Part>
  );
}

/** The end of the service. Each press names the day that this page showed, so that an old page changes nothing. */
function Ending() {
  const from = useData<OpsEnding>("/api/ops/ending", 60_000);
  const { last_day, over } = from.data ?? {};
  return (
    <Part sign="clock" title="End of the service" alone side={from.data && (over ? <State is="bad">ended</State> : last_day ? <State is="warn">ends {last_day}</State> : <State is="good">goes on</State>)}>
      <Loaded from={from} height="8rem">
        {(it) => <LastDay ending={it} reload={from.reload} />}
      </Loaded>
    </Part>
  );
}

function LastDay({ ending, reload }: { ending: OpsEnding; reload: () => Promise<void> }) {
  const { last_day, over, fetch_until, may_delete, first, word, mails, left } = ending;
  const [day, setDay] = useState("");
  const wrong = wrongLastDay(day, first, last_day);
  const set = async () => {
    await api("/api/ops/ending", { method: "PUT", body: { from: last_day, last_day: day.trim(), word } });
    await reload();
    setDay("");
  };
  const callOff = async () => {
    await api("/api/ops/ending", { method: "DELETE", body: { from: last_day } });
    await reload();
  };
  const field = <Field className="mono" label="Last day" hint={last_day ? `A day after ${last_day}, in UTC. The games stop at midnight UTC, when that day is over.` : `Such as ${first}, which is the first one you can pick. The games stop at midnight UTC, when that day is over.`} value={day} onChange={setDay} wrong={wrong} autoComplete="off" />;
  return (
    <>
      {last_day ? (
        <p>
          The last day {over ? "was" : "is"} <b>{last_day}</b>, until midnight UTC. Everybody can download their data until <b>{fetch_until}</b>, and after that for as long as it is here.
        </p>
      ) : (
        <p className="quiet">For the end of the company. Every studio is told by mail and gets time to download its players. No data is deleted by itself.</p>
      )}
      {!may_delete && (last_day !== null || mails.wait > 0 || mails.sent > 0) && (
        <p>
          {last_day ? "The newest mail about the end:" : "The mail that the service goes on:"} {count(mails.sent)} sent, {count(mails.wait)} waiting.{" "}
          <span className="quiet">The job <code>studios</code> sends them at 03:15 UTC, {count(mails.a_day)} a day at most.</span>
        </p>
      )}
      {mails.held && (last_day !== null || mails.wait > 0) && <p><State is="warn">held</State> No mail goes out while “Warn and delete studios without an owner” is off.</p>}
      {may_delete && left.studios > 0 && <p><State is="warn">Studios are still here.</State> Their time to download is over, and no job deletes the data of their players. Delete each studio.</p>}
      {over && (
        <p>
          Left here: {left.studios === 1 ? "1 studio" : `${count(left.studios)} studios`} with {left.apps === 1 ? "1 app" : `${count(left.apps)} apps`}.{" "}
          {may_delete ? <>You can delete each one on its page. <Link to="/ops/studios">Open the studios</Link></> : `You can delete them after ${fetch_until}.`}
        </p>
      )}
      {!over && (
        <div className="row">
          <Risk says={() => `The last day is ${day.trim()}.`} label={last_day ? "Move to a later day" : "Set the last day"} sign="clock" title={last_day ? "Move the last day?" : "End the service?"} yes={last_day ? "Move it" : "Set the last day"} typed={word} disabled={!day.trim() || !!wrong} run={set}>
            {field}
            {last_day ? (
              <p>Everybody who heard of the end gets a mail with the new day.</p>
            ) : (
              <ul>
                <li>From now on nobody new can be added, and no studio or app can be made.</li>
                <li>Each owner gets a mail, and again 30, 7 and 1 days before. You can call it off until the end. If you do that before 03:15 UTC, no mail went out.</li>
                <li>After the last day every game is refused. This cannot be undone here.</li>
              </ul>
            )}
          </Risk>
          {last_day && (
            <Risk says="The service goes on." label="Call it off" title="Call off the end?" yes="Call it off" calm run={callOff}>
              <p>New people, studios and apps are possible again. Everybody who heard of the end gets a mail.</p>
            </Risk>
          )}
        </div>
      )}
    </>
  );
}
