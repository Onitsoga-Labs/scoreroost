import { Fragment, Suspense, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useMatch, useParams } from "react-router";
import { DAY } from "../worker/app-object/day";
import type { AppInfo, BoardLine, DayLine, EventLine, Rewards } from "../worker/contract";
import { REASONS, type Reason } from "../worker/reasons";
import { useData } from "./api";
import { Bars } from "./chart";
import { Change, MOST_KEPT, codesOf, covered, fixOf, kindsOf } from "./events";
import { OF_EVENTS } from "./find";
import { Live } from "./live";
import { go } from "./motion";
import { page } from "./page";
import { actionsOf } from "./setup-form";
import { useApps } from "./shell";
import { TestBar } from "./test-app";
import { Button, Code, Figure, Go, Icon, Loaded, Logo, Page, Part, Pick, Sign, Trouble, When, count } from "./ui";

// Both bring many other pages with them, and few openings of an app show one.
const FirstSteps = page(() => import("./first").then((file) => file.FirstSteps));
const ClosedPlayers = page(() => import("./players").then((file) => file.ClosedPlayers));

const AppContext = createContext<{ app: AppInfo; at: string; reload: () => Promise<void> }>(null!);
/** The open app. `at` is where its calls start. */
export const useApp = () => useContext(AppContext);

/** Loads the app of the address for all its pages. Until its first event it asks more often, so that the event shows up by itself. */
export function AppPages() {
  const id = useParams().app!;
  const at = `/api/apps/${encodeURIComponent(id)}`;
  const [fast, setFast] = useState(false);
  const [moved, setMoved] = useState(0); // A test app's clock moved, so each page reads its data anew.
  const app = useData<AppInfo>(at, fast ? 4000 : 30_000);
  const line = useApps().data?.apps.find((one) => one.id === id);
  const waiting = !!app.data && !app.data.last_event_at;
  if (waiting !== fast) setFast(waiting);
  // Nothing on these two pages goes by that clock, and a new key that shows only once must not go away with it.
  const onKeys = !!useMatch("/app/:app/keys");
  const onStart = !!useMatch("/app/:app");
  const holds = onKeys || (onStart && waiting);
  const { reload } = app;
  useEffect(() => {
    if (!waiting) return;
    // The person comes back from the terminal, and the first event may be there.
    const back = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [waiting, reload]);
  if (app.problem?.code === "no_app")
    return (
      <Page title="No app here">
        <Trouble problem={app.problem} />
        <div><Go to="/app">Go to your apps</Go></div>
      </Page>
    );
  // The strip under the title says why.
  if (app.problem?.code === "studio_frozen" && line)
    return (
      <Page title={line.name} logo={<Logo of={line} size={40} />}>
        <p className="quiet">This app stays closed for as long as its studio is stopped.</p>
        <Suspense><ClosedPlayers at={at} studio={line.workspace} /></Suspense>
      </Page>
    );
  return (
    <Loaded from={app} height="60vh">
      {(data) => (
        <AppContext value={{ app: data, at, reload: app.reload }}>
          {data.test_of && <TestBar key={data.id} onMoved={() => !holds && setMoved((times) => times + 1)} />}
          <Fragment key={moved}>
            <Outlet />
          </Fragment>
        </AppContext>
      )}
    </Loaded>
  );
}

/** Why something was refused, in the words that the API uses too. */
export const why = (code: string) => REASONS[code as Reason] ?? code;
/** Marks what stands between backticks, and writes a time of the API as the fields do: "2027-03-01 18:00 UTC". */
export const Words = ({ children }: { children: string }) => <>{children.replace(/(\d{4}-\d\d-\d\d)T(\d\d:\d\d):00\.000Z/g, "$1 $2 UTC").split("`").map((text, i) => (i % 2 ? <code key={i}>{text}</code> : text))}</>;

/**
 * What a first event can be for: a board that takes results, or an action that a reward listens to.
 * The rewards are read only when there is no such board. `wait` is that read, while we do not know.
 */
export function useFirst() {
  const { app, at } = useApp();
  const board = app.boards.find(({ archived, creations }) => !archived && !creations);
  const setup = useData<Rewards>(board ? null : `${at}/setup`, 30_000);
  const action = setup.data && actionsOf(setup.data)[0];
  return { board, action, wait: !board && !setup.data ? setup : undefined };
}

/**
 * The numbers of today with the events that came after the app was read. The list is read more often than the app, and this adds no read.
 * Whether a player is new today, only the app knows.
 */
export function todayOf({ today, last_event_at }: Pick<AppInfo, "today" | "last_event_at">, events: EventLine[] = []) {
  const since = last_event_at ? events.filter(({ received_at }) => received_at > last_event_at) : [];
  const refused = { ...today.refused };
  for (const code of since.flatMap(codesOf)) refused[code] = (refused[code] ?? 0) + 1;
  return { events: today.events + since.length, players: today.players, refused };
}

export function Overview() {
  const { app, at } = useApp();
  const first = useFirst();
  const [held, setHeld] = useState(false);
  const [pick, setPick] = useState<EventLine>();
  const came = !!app.last_event_at;
  const read = useData<{ events: EventLine[] }>(came ? `${at}/events` : null, held ? undefined : 4000);
  const events = read.data?.events;
  const wire = useMemo(() => events && covered(events), [events]);
  const live = app.keys.some(({ works }) => works);
  // Nobody has played yet, and all that came was refused. The way to the first event goes on.
  const none = !came || (!!events?.length && events.every(({ refused }) => refused) && !app.days.some(({ players }) => players));
  const steps = !first.wait && (none || !live || !(first.board || first.action));
  const stage = useRef<HTMLDivElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  const was = useRef(none);
  useLayoutEffect(() => {
    if (was.current && !none) {
      // The first event is here. The person sees it land, also when they read a step further down.
      stage.current!.scrollIntoView({ block: "nearest" });
      if (rest.current) go(rest.current, { opacity: [0, 1] }, "turn", { delay: 480 });
      if (document.activeElement === document.body) stage.current!.focus({ preventScroll: true }); // The step that had the keyboard is gone.
    }
    was.current = none;
  }, [none]);
  const show = (event: EventLine) => {
    setPick(event);
    stage.current!.scrollIntoView({ block: "nearest" });
    stage.current!.querySelector<HTMLElement>(".reader")?.focus({ preventScroll: true });
  };
  return (
    <Page title={app.name} logo={<Logo of={app} size={40} />} about={`In the studio ${app.workspace.name}.`}>
      <Notes />
      <div ref={stage} tabIndex={-1} className="hold">
        <Live events={wire} held={held} onHold={(next) => (setHeld(next), next || read.reload())} pick={pick} onPick={setPick} waiting={!came} ready={live && !!(first.board || first.action)}>
          {read.problem && <Trouble problem={read.problem} retry={read.reload} />}
        </Live>
      </div>
      {first.wait && <Loaded from={first.wait}>{() => null}</Loaded>}
      {steps && <Suspense><FirstSteps none={none} board={first.board} action={first.action} /></Suspense>}
      {came && (
        <div ref={rest} className="page">
          <Today events={events} wire={wire} onShow={show} />
          <LastDays days={app.days} />
        </div>
      )}
    </Page>
  );
}

/** What does not arrive, and since when. `stopped`: we turned it off. */
export function troubleOf(hooks: AppInfo["hooks"] = []) {
  const down = hooks.filter(({ failing_since }) => failing_since !== null);
  return { failing: down.filter(({ off }) => !off), stopped: down.filter(({ off }) => off) };
}

/** What stops the app, or is about to. It stands before everything else. */
function Notes() {
  const { app } = useApp();
  const { used } = app.today;
  const { failing, stopped } = troubleOf(app.hooks);
  const since = failing.map((hook) => hook.failing_since!).sort()[0];
  return (
    <>
      {app.status === "suspended" && (
        <div className="note bad">
          <Icon name="prohibit" />
          <p>We suspended this app. It takes no events and answers no reads. Its data is still here, and you can export it.</p>
        </div>
      )}
      {app.status === "live" && used !== null && used >= 80 && (
        <div className={`note ${used >= 100 ? "bad" : "warn"}`}>
          <Icon name="warning-circle" />
          <div className="stack tight">
            <p>
              <b>{used >= 100 ? "This app reached a spending limit." : `This app used ${used}% of its own limit for today.`}</b>{" "}
              {used >= 100 ? `It refuses new events until ${app.full?.product === "stored" ? "something is deleted or the limit is higher" : "midnight UTC"}.` : "At 100% it refuses new events until midnight UTC."}
            </p>
            <p>
              {used >= 100 ? "Send the refused events again after that, with the same keys. Each one counts once." : "Look at the events first: a loop in your code can send the same result many times."}{" "}
              {app.full?.level === "copy" ? "The limit is one of the whole copy." : app.may.manage ? "If your game is simply busy, raise the limit." : `If your game is simply busy, ask an owner or an admin of ${app.workspace.name} to raise the limit.`}
            </p>
            <div className="row">
              <Go to="events">See the events</Go>
              <Go to="settings#limits">See the limits</Go>
            </div>
          </div>
        </div>
      )}
      {app.status === "live" && failing.length + stopped.length > 0 && (
        <div className={`note ${stopped.length ? "bad" : "warn"}`}>
          <Icon name="warning-circle" />
          <p>
            {since && <><b>{failing.length === 1 ? "A webhook does not arrive." : `${failing.length} webhooks do not arrive.`}</b> The first failure was <When time={since} />. </>}
            {stopped.length > 0 && <><b>We turned off {stopped.length === 1 ? "a webhook" : `${stopped.length} webhooks`}.</b> Nothing arrived for 3 days. </>}
            <Link to="keys#webhooks">See what to do</Link>
          </p>
        </div>
      )}
      {!!app.reported && (
        <div className="note">
          <Sign of="player" />
          <p>
            <b>{app.reported === 1 ? "A name needs a look." : `${count(app.reported)} names need a look.`}</b> {app.reported === 1 ? "It stays" : "They stay"} on your boards until you decide. <Link to="players">Look at {app.reported === 1 ? "it" : "them"}</Link>
          </p>
        </div>
      )}
      {!!app.crashes && (
        <div className="note">
          <Sign of="crash" />
          <p>
            <b>{app.crashes === 1 ? "A crash is open." : `${count(app.crashes)} crashes are open.`}</b> <Link to="crashes">Look at {app.crashes === 1 ? "it" : "them"}</Link>
          </p>
        </div>
      )}
      {app.ended_tests?.map(({ experiment, title }) => (
        <div className="note" key={experiment}>
          <Sign of="test" />
          <p className="long">
            <b>An A/B test ended.</b> <Link to={`config/+tests#test-${experiment}`}>See what {title} came to</Link>
          </p>
        </div>
      ))}
    </>
  );
}

/** One sentence for today, and what was refused with the change that ends it. */
function Today({ events, wire, onShow }: { events?: EventLine[]; wire?: EventLine[]; onShow: (event: EventLine) => void }) {
  const { app } = useApp();
  const today = todayOf(app, events);
  const refused = Object.entries(today.refused).sort(([, a], [, b]) => b - a);
  const total = refused.reduce((sum, [, n]) => sum + n, 0);
  const kept = events && kindsOf(events).refused; // Undefined while we do not know them. Then a link stays a link.
  const full = !!kept && kept.length >= MOST_KEPT;
  const gone = !!kept && refused.some(([code]) => !kept.some((one) => codesOf(one).includes(code)));
  return (
    <>
      <div className="today">
        <p>
          {today.events || total ? (
            <>
              <Link to="events"><Figure n={today.events} /> {today.events === 1 ? "event" : "events"}</Link> from <Link to="players"><Figure n={today.players} /> {today.players === 1 ? "player" : "players"}</Link> today
              {total ? <>, and {kept?.length === 0 ? <b><Figure n={total} /> refused</b> : <Link to="events?show=refused"><Figure n={total} /> refused</Link>}.</> : ". Nothing was refused."}
            </>
          ) : (
            "No event yet today."
          )}
        </p>
        <p className="quiet small"><Link to="players">{count(app.month_players)} {app.month_players === 1 ? "player" : "players"}</Link> this month. A day here is a day in UTC{app.test_of ? ", by the real clock and not by the clock of this test app" : ""}.</p>
      </div>
      {total > 0 && (
        <Part sign="stop" title="Refused today">
          <ul className="refusals">
            {refused.map(([code, n]) => {
              const event = kept?.find((one) => codesOf(one).includes(code));
              const board = event?.board ?? event?.scores.find(({ reason }) => reason === code)?.board ?? null;
              const fix = fixOf(code, board, app.boards);
              const list = `events?show=refused&why=${encodeURIComponent(code)}`;
              return (
                <li key={code}>
                  {kept && !event ? <span className="n"><Figure n={n} /></span> : <Link className="n" to={list} aria-label={`${count(n)} refused with ${code}`}><Figure n={n} /></Link>}
                  <div className="stack tight">
                    <code>{code}</code>
                    <p className="quiet"><Words>{fix.say ?? why(code)}</Words></p>
                    {fix.line && <Change line={fix.line} />}
                  </div>
                  <div className="row">
                    {fix.go && app.may.boards && <Go to={fix.go.to}>{fix.go.label}</Go>}
                    {event ? wire?.includes(event) ? <Button aria-label={`Show the last event with ${code}`} onClick={() => onShow(event)}>Show it</Button> : <Go to={list}>See the last</Go> : kept && <span className="quiet small">{full && OF_EVENTS.has(code) ? "Older than the list" : "Not in the list"}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          {gone && <p className="quiet small">The list keeps the last {MOST_KEPT} refused events{kept?.length ? <>, and the oldest came <When time={kept.at(-1)!.received_at} ahead={app.ahead} /></> : ""}. A refused import, a refused spend and an event over a spending limit are never in it.</p>}
          <details>
            <summary>Can I send a refused event again?</summary>
            <p className="quiet">Yes, when the whole event was refused. Correct the call and send it with the same key, and it counts once. When only one board refused, the others have counted the event, so the same key counts nothing more.</p>
          </details>
        </Part>
      )}
    </>
  );
}

const LOOK_SIGNS = { events: "event", players: "players", refused: "stop" } as const;
const LOOKS = { events: "Events", players: "Players", refused: "Refused" };
export const short = (day: string) => new Date(day).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
function LastDays({ days }: { days: DayLine[] }) {
  const [look, setLook] = useState<keyof typeof LOOKS>("events");
  const known = new Map(days.map((line) => [line.day, line]));
  const all = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(Date.now() - (29 - i) * DAY).toISOString().slice(0, 10);
    return known.get(day) ?? { day, events: 0, players: 0, refused: 0 };
  });
  return (
    <Part sign="dates" title="The last 30 days" side={<Pick label="What to show" hideLabel value={look} onChange={setLook} options={(Object.keys(LOOKS) as (keyof typeof LOOKS)[]).map((value) => ({ value, label: LOOKS[value], sign: LOOK_SIGNS[value] }))} />}>
      <Bars
        what={`${LOOKS[look]} on each of the last 30 days, in UTC`}
        names={["Day", LOOKS[look]]}
        bars={all.map((line) => ({ name: short(line.day), value: line[look], about: <span>{count(line.events)} events, {count(line.players)} players, {count(line.refused)} refused</span> }))}
      />
      <div><Go to="analytics">See new and returning players</Go></div>
    </Part>
  );
}

/** One key for as long as the page is open, so that running the call twice counts once. */
function useTry() {
  const { ahead = 0 } = useApp().app; // A test app takes the time of its own clock.
  return useState(() => ({ key: `try-${Math.random().toString(36).slice(2, 8)}`, time: new Date(Date.now() + ahead).toISOString() }))[0];
}

/** A call that works as it is, for an action. */
export function SendAction({ action, windows }: { action: string; windows?: boolean }) {
  const { key, time } = useTry();
  return <Call idem={key} windows={windows} body={{ player: "player-1", occurred_at: time, actions: [{ name: action }] }} />;
}

/** `windows`: for PowerShell, which reads the other call wrong. */
const Call = ({ idem, body, windows }: { idem: string; body: object; windows?: boolean }) => (
  <Code what="the call">
    {windows
      ? `Invoke-RestMethod -Method Post ${location.origin}/v1/events \`
  -Headers @{ Authorization = "Bearer $env:SCOREROOST_KEY"; "Idempotency-Key" = "${idem}" } \`
  -ContentType "application/json" \`
  -Body '${JSON.stringify(body)}'`
      : `curl ${location.origin}/v1/events \\
  -H "Authorization: Bearer $SCOREROOST_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: ${idem}" \\
  -d '${JSON.stringify(body)}'`}
  </Code>
);

/** A call that works as it is, for one board. */
export function Sample({ board, windows }: { board: BoardLine; windows?: boolean }) {
  const { key, time } = useTry();
  const score = { board: board.key, score: 27, ...(board.ties === "tiebreak" && { tiebreak: 90 }), ...(board.mode === "latest" && { version: 1 }) };
  return <Call idem={key} windows={windows} body={{ player: "player-1", occurred_at: time, scores: [score] }} />;
}
