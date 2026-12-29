import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { CrashInfo, CrashLine, Crashes as List, Rewards } from "../worker/contract";
import { DAY } from "../worker/app-object/day";
import { CRASHES, CRASH_DAYS } from "../worker/numbers";
import { VERSION } from "../worker/versions";
import { short, useApp } from "./app";
import { api, useAct, useData } from "./api";
import { Bars } from "./chart";
import { MOST, forAgent } from "./crash-share";
import "./health.css";
import { PublicCall } from "./keys";
import { Turn } from "./player-settings";
import { Gone, platformName } from "./shared";
import { tell } from "./tell";
import { Ask, Button, Code, Empty, Field, Fold, Go, Icon, Id, Loaded, Meter, Page, Part, Pick, State, When, Wrong, count } from "./ui";

/*
 * Crashes and errors that a game reports. Every text in here is by a stranger: it shows as plain text, with no HTML, no Markdown and no link made out of it.
 */

const STATES = { open: "Open", fixed: "Fixed", ignored: "Ignored", all: "All" };
type Shown = keyof typeof STATES;
const NONE: Record<Shown, string> = { open: "No open crash", fixed: "No crash is marked as fixed", ignored: "No crash is ignored", all: "No crash yet" };
const KIND: Record<string, string> = { crash: "Crash", error: "Error" };
const DAYS = 30;

/** Those that found no place. They are many different ones, and only counted. */
const isRest = ({ crash }: CrashLine) => crash === "other";
const titleOf = (one: CrashLine) => (isRest(one) ? "Everything else" : (one.title ?? "No name and no message"));
/** What the newest report says, where the title does not say it already. */
const Says = ({ one }: { one: CrashLine }) => (one.message && one.message !== one.title ? <p className="quiet crash-says" dir="auto">{one.message}</p> : null);
const times = ({ count: n, about }: CrashLine) => `${about ? "about " : ""}${count(n)} ${n === 1 ? "time" : "times"}`;

const Is = ({ one: { state, fixed_in, again } }: { one: CrashLine }) =>
  state === "fixed" ? <State is="good">fixed in {fixed_in}</State> : state === "ignored" ? <State is="none">ignored</State> : again ? <State is="warn">came back after a fix</State> : <State is="wait" icon="bug">open</State>;

/** Copies crashes for a coding agent. The browser hears of the copy at the click, because Safari allows none after a wait. */
function useForAgent() {
  const { app, at } = useApp();
  return useAct(async (which: string[] | CrashInfo) => {
    const text = (async () => {
      const all = Array.isArray(which) ? await Promise.all(which.map((id) => api<CrashInfo>(`${at}/crashes/${id}`))) : [which];
      return forAgent(app, `${location.origin}/app/${app.id}/crashes`, all.sort((a, b) => b.count - a.count));
    })();
    const copied = navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((said) => new Blob([said], { type: "text/plain" })) })]).then(() => true, () => false);
    await text; // When a crash is gone, this says so.
    if (!(await copied)) throw { code: "no_clipboard", message: "Your browser did not let us copy. Allow it for this page, then try again." };
  }, (_, which) => (Array.isArray(which) && which.length > 1 ? `${which.length} crashes are copied. Paste them to your agent.` : "The crash is copied. Paste it to your agent."));
}

/** The switch of the part. It stands on this page only, so that it is beside what it brings. */
function OnOff({ on, reload }: { on: boolean; reload: () => Promise<void> }) {
  const { app, at, reload: again } = useApp();
  const save = useAct(async (crashes: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { crashes, check: false } });
    await reload();
    void again();
    tell(crashes ? "Crash reports are on." : "Crash reports are off.", { label: "Undo", run: () => void save.act(!crashes) });
  }, null);
  return (
    <div className="turns">
      <Turn id="reports" name="Crash reports" about="Your game can report its crashes and errors, and you see what went wrong, in which version and how often. A report names no player." on={on} needs="crashes" disabled={!app.may.manage || app.status !== "live" || save.busy} onChange={save.act}>
        {!on && app.for_children && <p className="quiet">This app is made for children, so crash reports stay off. <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></p>}
        {!app.may.manage && <p className="quiet small">An owner or an admin of {app.workspace.name} can turn them on or off.</p>}
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
      </Turn>
    </div>
  );
}

/** The guide for agents has the whole code, in worker/guide.ts. */
const sample = (url: string) => `fetch("${url}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ kind: "error", name: "TypeError", message: "It broke", version: "1.4.0", platform: "web" }),
});`;

export function Crashes() {
  const { at } = useApp();
  const [query, setQuery] = useSearchParams();
  const asked = query.get("state");
  const state: Shown = asked === "fixed" || asked === "ignored" || asked === "all" ? asked : "open";
  const setup = useData<Rewards>(`${at}/setup`);
  const list = useData<List>(`${at}/crashes?state=${state}`);
  const off = !!setup.data && !setup.data.crashes;
  const before = useData<List>(off && !asked ? `${at}/crashes?state=all` : null); // Fixed and ignored ones are also a reason to show the lists.
  return (
    <Page title="Crashes" about="What went wrong in your game on the devices of your players. The same crash is one line, however often it comes.">
      <Loaded from={setup} height="24rem">
        {({ crashes: on }) => (
          <Loaded from={!on && !asked ? before : list} height="24rem">
            {({ crashes: any }) => {
              const crashes = list.data?.crashes ?? [];
              return !on && !asked && !any.length ? (
                <>
                  <Empty sign="crash" title="Crash reports are off">
                    <p className="quiet">Turn them on, ask your players in the game, then send the first report. <a href="/docs/health">How to build it</a></p>
                  </Empty>
                  <OnOff on={false} reload={setup.reload} />
                </>
              ) : (
                <div className="stack wide">
                  {!on && (
                    <div className="note">
                      <Icon name="prohibit" />
                      <p>Crash reports are off, so no new ones arrive. Each of these is deleted {CRASH_DAYS.counts} days after its last report.</p>
                    </div>
                  )}
                  <div><Pick label="Which crashes" hideLabel value={state} onChange={(to) => setQuery(to === "open" ? {} : { state: to }, { replace: true })} options={(Object.keys(STATES) as Shown[]).map((value) => ({ value, label: STATES[value] }))} /></div>
                  {crashes.length ? <Lines key={state} list={crashes} /> : <None state={state} />}
                  <OnOff on={on} reload={setup.reload} />
                  {crashes.length > 0 && <Clear after={list.reload} />}
                </div>
              );
            }}
          </Loaded>
        )}
      </Loaded>
    </Page>
  );
}

const None = ({ state }: { state: Shown }) => (
  <Empty sign="crash" title={NONE[state]}>
    {state === "open" ? (
      <>
        <p className="quiet">A crash shows here a moment after your game reported it.</p>
        <Fold title="Try it with one call"><PublicCall end="crashes" lines={sample} /></Fold>
        <p><a href="/docs/health">The whole code for your game</a></p>
      </>
    ) : (
      <p className="quiet">{state === "fixed" ? "Open a crash and say in which version you fixed it. If that version or a later one reports it again, it opens again." : state === "ignored" ? "Ignore a crash that you can do nothing about. Its reports are no longer counted." : "Your game sends a report when something goes wrong, after the player said yes."}</p>
    )}
  </Empty>
);

function Lines({ list }: { list: CrashLine[] }) {
  const { app } = useApp();
  const [ticks, setTicks] = useState<string[]>([]);
  const copy = useForAgent();
  const can = list.filter((one) => !isRest(one)).map(({ crash }) => crash);
  const ticked = can.filter((id) => ticks.includes(id));
  const which = ticked.length ? ticked : can.slice(0, MOST);
  const says = ticked.length ? `Copy ${ticked.length} for your agent` : can.length === 1 ? "Copy it for your agent" : can.length > MOST ? `Copy the first ${MOST} for your agent` : `Copy all ${can.length} for your agent`;
  return (
    <>
      {can.length > 0 && (
        <div className="stack">
          <div><Button icon="copy" {...copy.button} onClick={() => copy.act(which)}>{says}</Button></div>
          <p className="quiet small">Paste it to your coding agent, and it can look for the cause. It has the ID and the newest report of each crash.{can.length > 1 && ` Tick up to ${MOST} to copy only those.`}</p>
          {copy.problem && <Wrong>{copy.problem.message}</Wrong>}
        </div>
      )}
      <p className="quiet small" role="status">{count(list.length)} {list.length === 1 ? "crash" : "crashes"}, the newest day first. The counts are of the last {DAYS} days.</p>
      <table className="table crashes">
        <caption className="sr">Crashes and errors of your game</caption>
        <thead>
          <tr>
            <th scope="col">What went wrong</th>
            <th scope="col" className="n">Reports</th>
            <th scope="col">Last day</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {list.map((one) => (
            <tr key={one.crash}>
              <td>
                <div className="crash-line">
                  {can.length > 1 && (isRest(one) ? <span /> : (
                    <label className="crash-tick">
                      <input type="checkbox" aria-label={`Choose ${titleOf(one)}`} checked={ticked.includes(one.crash)} disabled={!ticked.includes(one.crash) && ticked.length >= MOST} onChange={(e) => setTicks(e.target.checked ? [...ticked, one.crash] : ticked.filter((id) => id !== one.crash))} />
                    </label>
                  ))}
                  <div>
                    <Link className="whole crash-title" dir="auto" to={`/app/${app.id}/crashes/${one.crash}`}>{titleOf(one)}</Link>
                    <Says one={one} />
                    <p className="quiet small">{isRest(one) ? "Reports that found no place in the list" : (KIND[one.kind] ?? one.kind)}</p>
                  </div>
                </div>
              </td>
              <td data-name="Reports" className="n"><span>{one.about && <span className="quiet">about </span>}{count(one.count)}</span></td>
              <td data-name="Last day" className="mono">{one.last_day}</td>
              <td data-name="State"><Is one={one} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Many at once: those that came once, which is what a flood of made-up ones looks like, or all of them. */
function Clear({ after }: { after: () => Promise<void> }) {
  const { app, at, reload } = useApp();
  const [asked, setAsked] = useState<"all" | "once">();
  const remove = useAct(async (which: "all" | "once") => {
    const { removed } = await api<{ removed: number }>(`${at}/crashes/delete`, { method: "POST", body: { [which]: true } });
    await after();
    void reload();
    setAsked(undefined);
    return removed;
  }, (removed) => (removed ? `${count(removed)} ${removed === 1 ? "crash is" : "crashes are"} deleted.` : "No crash fits, so nothing is deleted."));
  if (!app.may.clear) return null;
  return (
    <Fold title="Delete many at once" icon="trash">
      <p className="quiet">Anyone with your public key can send a made-up report. Many crashes that came once can look like that.</p>
      <div className="row">
        <Button kind="danger" onClick={() => setAsked("once")}>Delete those seen once</Button>
        <Button kind="danger" onClick={() => setAsked("all")}>Delete all crashes</Button>
      </div>
      {asked && (
        <Ask
          sign="delete"
          title={asked === "all" ? "Delete all crashes?" : "Delete the crashes seen once?"}
          typed={asked === "all" ? app.name : undefined}
          yes={asked === "all" ? "Delete all crashes" : "Delete those seen once"}
          busy={remove.busy}
          problem={remove.problem}
          onYes={() => remove.act(asked)}
          onNo={() => (setAsked(undefined), remove.clear())}
        >
          <p>{asked === "all" ? "This deletes open, fixed and ignored crashes with their counts, not only those shown here. An ignored crash that comes again is new." : "This deletes crashes that came once and that no one marked."} You cannot undo it.</p>
        </Ask>
      )}
    </Fold>
  );
}

export function Crash() {
  const { crash } = useParams();
  const { app, at } = useApp();
  const one = useData<CrashInfo>(`${at}/crashes/${encodeURIComponent(crash!)}`, 30_000);
  const back = `/app/${app.id}/crashes`;
  if (one.problem?.code === "no_crash" || one.problem?.code === "bad_request") return <Gone title="No crash here" text="It may have reached its last day, or someone deleted it." to={back} label="See the crashes" />;
  return (
    <Page title="Crash" action={<Go to={back} icon="arrow-left">All crashes</Go>}>
      <Loaded from={one} height="60vh">{(data) => <About one={data} reload={one.reload} />}</Loaded>
    </Page>
  );
}

function About({ one, reload }: { one: CrashInfo; reload: () => Promise<void> }) {
  const { app } = useApp();
  const now = Date.now() + (app.ahead ?? 0);
  const total = (lines: CrashInfo["days"]) => lines.reduce((sum, { count }) => sum + count, 0);
  const bars = Array.from({ length: DAYS }, (_, i) => {
    const day = new Date(now - (DAYS - 1 - i) * DAY).toISOString().slice(0, 10);
    const value = total(one.days.filter((line) => line.day === day));
    return { name: short(day), value, about: `${count(value)} ${value === 1 ? "report" : "reports"}` };
  });
  const ways = [...new Set(one.days.map(({ version, platform }) => `${version} ${platform}`))];
  const places = ways.map((way) => one.days.filter(({ version, platform }) => `${version} ${platform}` === way)).map((lines) => ({ ...lines[0]!, count: total(lines) })).sort((a, b) => b.count - a.count);
  const most = places[0]?.count ?? 1;
  return (
    <div className="stack wide">
      <div className="stack">
        <p className="crash-name" dir="auto">{titleOf(one)}</p>
        <Says one={one} />
        <Is one={one} />
        {isRest(one) && <p className="quiet">These are many different crashes that found no place in the list, so only their number is kept. A new crash gets no place when the app already took {CRASHES.fresh} new ones in that hour, when {CRASHES.visitor.fresh} new ones came from the same address that day, such as one phone or one home, or when the list is full. If it comes again later, it can still get one.</p>}
        {one.state === "ignored" && <p className="quiet">Its reports aren't counted while it is ignored.</p>}
        <dl className="facts small-facts">
          <div><dt>Kind</dt><dd>{KIND[one.kind] ?? one.kind}</dd></div>
          {!isRest(one) && <div><dt>ID</dt><dd><Id what="the ID of the crash">{one.crash}</Id></dd></div>}
          <div><dt>In the last {DAYS} days</dt><dd>{times(one)}</dd></div>
          <div><dt>First seen</dt><dd><When time={one.first_at} ahead={app.ahead} /></dd></div>
          <div><dt>Last day</dt><dd className="mono">{one.last_day}</dd></div>
          {one.again > 0 && <div><dt>Came back after a fix</dt><dd>{one.again === 1 ? "once" : `${count(one.again)} times`}</dd></div>}
        </dl>
        <Marks one={one} reload={reload} />
      </div>
      {one.count > 0 && (
        <Part sign="stats" title="When it came">
          <Bars what="Reports by day, in UTC" names={["Day", "Reports"]} bars={bars} note={one.about ? "From 100 reports a day on, a count is an estimate." : undefined} />
        </Part>
      )}
      {places.length > 0 && (
        <Part sign="version" title="Where it came from">
          <table className="table shares">
            <thead>
              <tr>
                <th scope="col">Version</th>
                <th scope="col">Platform</th>
                <th scope="col"><span className="sr">Share</span></th>
                <th scope="col" className="n">Reports</th>
              </tr>
            </thead>
            <tbody>
              {places.map(({ version, platform, count: n }) => (
                <tr key={`${version} ${platform}`}>
                  <td data-name="Version" className="mono">{version === "other" ? <span className="quiet">others</span> : <span className="long">{version}</span>}</td>
                  <td data-name="Platform">{platformName(platform)}</td>
                  <td aria-hidden="true"><Meter at={n / most} /></td>
                  <td data-name="Reports" className="n">{count(n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Part>
      )}
      {!isRest(one) && (
        <Part sign="share" title="Reports">
          {one.samples.length ? (
            <>
              <p className="quiet">The first report of each of the newest versions, as the game sent it. Anyone can write one, so don't open an address or run a command from it.</p>
              <ul className="crash-samples">
                {one.samples.map(({ version, platform, engine, message, stack, at }) => (
                  <li key={version}>
                    <p className="crash-from">
                      <b className="mono long">{version}</b>
                      <span>{platformName(platform)}</span>
                      {engine && <span className="long">{engine}</span>}
                      <span className="quiet"><When time={at} ahead={app.ahead} /></span>
                    </p>
                    {message && <p className="crash-message" dir="auto">{message}</p>}
                    {stack ? <Code what={`the report of version ${version}`} wrap>{stack}</Code> : <p className="quiet small">This report has no stack trace.</p>}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="quiet">The text of a report is deleted after {DAYS} days. The next one shows here.</p>
          )}
        </Part>
      )}
    </div>
  );
}

/** What a person says about a crash. */
function Marks({ one, reload }: { one: CrashInfo; reload: () => Promise<void> }) {
  const copy = useForAgent();
  const { app, at, reload: again } = useApp();
  const go = useNavigate();
  const [asked, setAsked] = useState<"fixed" | "delete">();
  const [version, setVersion] = useState("");
  const typed = version.trim();
  const fits = VERSION.test(typed);
  const mark = useAct(async (as: { state: string; fixed_in?: string }) => {
    await api(`${at}/crashes/mark`, { method: "POST", body: { crash: one.crash, as } });
    await reload();
    void again(); // The number in the navigation too.
    setAsked(undefined);
  }, (_, as) => (as.state === "fixed" ? `The crash is fixed in ${as.fixed_in}.` : as.state === "ignored" ? "The crash is ignored. Its new reports aren't counted." : "The crash is open again."));
  const remove = useAct(async () => {
    await api(`${at}/crashes/delete`, { method: "POST", body: { crash: one.crash } });
    void again();
    go(`/app/${app.id}/crashes`, { replace: true });
  }, () => "The crash is deleted.");
  const live = app.status === "live";
  const close = () => (setAsked(undefined), mark.clear(), remove.clear());
  return (
    <>
      <div className="row">
        {app.may.boards && live && (
          <>
            {one.state === "open" && !isRest(one) && <Button kind="main" icon="check-circle" onClick={() => setAsked("fixed")}>Mark as fixed</Button>}
          </>
        )}
        {!isRest(one) && <Button icon="copy" {...copy.button} onClick={() => copy.act(one)}>Copy for your agent</Button>}
        {app.may.boards && live && (
          <>
            {one.state === "open" && <Button icon="eye-slash" {...(asked ? {} : mark.button)} onClick={() => mark.act({ state: "ignored" })}>Ignore</Button>}
            {one.state !== "open" && <Button {...mark.button} onClick={() => mark.act({ state: "open" })}>Open it again</Button>}
          </>
        )}
        {app.may.clear && <Button kind="plain" icon="trash" onClick={() => setAsked("delete")}>Delete</Button>}
      </div>
      {copy.problem && <Wrong>{copy.problem.message}</Wrong>}
      {!isRest(one) && <p className="quiet small">Paste the copy to your coding agent, and it can look for the cause. It has the ID and the reports below.</p>}
      {app.may.boards && live && one.state === "open" && <p className="quiet small">Ignoring a crash takes it off the open list. Its reports aren't counted until you open it again.</p>}
      {!app.may.boards && <p className="quiet small">A member, an admin or an owner of {app.workspace.name} can mark it.</p>}
      {mark.problem && !asked && <Wrong>{mark.problem.message}</Wrong>}
      {asked === "fixed" && (
        <Ask calm title="In which version is it fixed?" yes="Mark as fixed" disabled={!fits} busy={mark.busy} problem={mark.problem} onYes={() => fits && mark.act({ state: "fixed", fixed_in: typed })} onNo={close}>
          <Field label="First version with the fix" hint="Such as 1.4.1. If it or a later version reports the crash again, it opens again. Older versions don't." className="mono" value={version} onChange={setVersion} autoComplete="off" spellCheck={false} maxLength={32} autoFocus wrong={typed && !fits ? "Write one to three numbers, such as 1.4.1. It can end with -beta.2 or +123." : undefined} />
        </Ask>
      )}
      {asked === "delete" && (
        <Ask sign="delete" title="Delete this crash?" yes="Delete the crash" busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={close}>
          <p>This deletes its reports and counts. If it comes again, it is a new one. You cannot undo it.</p>
        </Ask>
      )}
    </>
  );
}
