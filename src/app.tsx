import { Fragment, Suspense, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useMatch, useParams } from "react-router";
import { DAY } from "../worker/app-object/day";
import { callWanted } from "../worker/call-words";
import type { AppInfo, BoardLine, DayLine, EventLine, EventList, Rewards } from "../worker/contract";
import { REASONS, type Reason } from "../worker/reasons";
import { useData } from "./api";
import { Bars } from "./chart";
import { Change, codesOf, covered, fixOf, isExpected, kindsOf, sentByGame, titleOf } from "./events";
import { Live } from "./live";
import { go } from "./motion";
import { page } from "./page";
import { actionsOf } from "./setup-form";
import { useApps, useMe } from "./shell";
import { TestBar } from "./test-app";
import type { Thing } from "./signs";
import { Button, Code, Figure, Fold, Go, Icon, LastCame, Loaded, Logo, Page, Part, Pick, Sign, State, Trouble, When, count } from "./ui";

// Both bring many other pages with them, and few openings of an app show one.
const FirstSteps = page(() => import("./first").then((file) => file.FirstSteps));
const ClosedPlayers = page(() => import("./players").then((file) => file.ClosedPlayers));

export const AppContext = createContext<{ app: AppInfo; at: string; reload: () => Promise<void> }>(null!);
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
  const onKeys = !!useMatch("/app/:app/keys/*");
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
 * The numbers of today with the lines that came after the app was read. A call can count as many events, such as an import. The list is read more often than the app, and this adds no read.
 * Whether a player is new today, only the app knows.
 */
export function todayOf({ today }: Pick<AppInfo, "today">, events: EventLine[] = []) {
  const since = events.filter(({ id }) => id > today.last_line);
  const refused = { ...today.refused };
  for (const code of since.flatMap(codesOf)) refused[code] = (refused[code] ?? 0) + 1;
  return { events: since.reduce((sum, { n = 1 }) => sum + n, today.events), players: today.players, refused };
}

export function Overview() {
  const { app, at } = useApp();
  const first = useFirst();
  const [held, setHeld] = useState(false);
  const [pick, setPick] = useState<EventLine>();
  const came = !!app.last_event_at;
  const read = useData<EventList>(came ? `${at}/events` : null, held ? undefined : 4000);
  const events = read.data?.events;
  const wire = useMemo(() => events && covered(events), [events]);
  const live = app.keys.some(({ works }) => works);
  // Nobody has played yet, and all that came was refused. The way to the first event goes on.
  const none = !came || (!!events?.length && events.every(({ refused, call }) => refused || call) && !app.days.some(({ players }) => players));
  const steps = !first.wait && (none || !live || !(first.board || first.action));
  const stage = useRef<HTMLDivElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  const was = useRef(none);
  const [waited] = useState(none); // Then the wire stays on top, where the first event lands.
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
  const head = came && <Head events={events} />;
  return (
    <Page title={app.name} logo={<Logo of={app} size={40} />} about={`In the studio ${app.workspace.name}.`}>
      <Notes />
      {!came && <Waiting refused={0} />}
      {!waited && head}
      <div ref={stage} tabIndex={-1} className="hold">
        <Live events={wire} held={held} onHold={(next) => (setHeld(next), next || read.reload())} pick={pick} onPick={setPick} waiting={!came} ready={live && !!(first.board || first.action)}>
          {read.problem && <Trouble problem={read.problem} retry={read.reload} />}
        </Live>
      </div>
      {first.wait && <Loaded from={first.wait}>{() => null}</Loaded>}
      {steps && <Suspense><FirstSteps none={none} board={first.board} action={first.action} /></Suspense>}
      {came && (
        <div ref={rest} className="page">
          {waited && head}
          <Refusals events={events} day={read.data?.today?.day} wire={wire} onShow={show} />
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
  const { ops } = useMe();
  const { used } = app.today;
  const { failing, stopped } = troubleOf(app.hooks);
  const since = failing.map((hook) => hook.failing_since!).sort()[0];
  return (
    <>
      {app.status === "suspended" && (
        <div className="note bad">
          <Icon name="prohibit" />
          <p>This app is suspended. It takes no events and answers no reads. Its data is still here, and you can export it.{ops && <> <Link to={`/ops/apps/${app.id}`}>Resume it on the desk</Link></>}</p>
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
              <Go to="settings/limits">See the limits</Go>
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
            <Link to="keys/webhooks">See what to do</Link>
          </p>
        </div>
      )}
    </>
  );
}

/** What waits for a person. Each line says it in words and leads to its place. */
function Waiting({ refused }: { refused: number }) {
  const { app } = useApp();
  const { reported = 0, crashes = 0, feedback = 0, creations = 0 } = app;
  const lines: { sign: Thing; says: string; to: string; label: string }[] = [
    ...(refused ? [{ sign: "stop" as const, says: `${count(refused)} of today's refusals ${refused === 1 ? "needs" : "need"} a change in your game`, to: "#refused", label: "See the change" }] : []),
    ...(crashes ? [{ sign: "crash" as const, says: crashes === 1 ? "A crash is open" : `${count(crashes)} crashes are open`, to: "crashes", label: "See the crashes" }] : []),
    ...(reported ? [{ sign: "player" as const, says: `${reported === 1 ? "A name was reported, and it stays" : `${count(reported)} names were reported, and they stay`} on your boards until you decide`, to: "players", label: "See the names" }] : []),
    ...(creations ? [{ sign: "creation" as const, says: `${count(creations)} ${creations === 1 ? "creation of a player waits" : "creations of players wait"} for you`, to: "creations", label: "See the creations" }] : []),
    ...(feedback ? [{ sign: "feedback" as const, says: `${count(feedback)} new ${feedback === 1 ? "message" : "messages"} from players`, to: "feedback", label: feedback === 1 ? "See the message" : "See the messages" }] : []),
    ...(app.ended_tests ?? []).map(({ experiment, title }) => ({ sign: "test" as const, says: `The A/B test “${title}” ended`, to: `config/+tests#test-${experiment}`, label: "See the result" })),
  ];
  if (!lines.length) return null;
  return (
    <ul className="waits" aria-label="What waits for you">
      {lines.map(({ sign, says, to, label }) => (
        <li key={to}>
          <Sign of={sign} />
          <span className="long">{says}</span>
          {to.startsWith("#") ? <a href={to}>{label}</a> : <Link to={to}>{label}</Link>}
        </li>
      ))}
    </ul>
  );
}

/** The refusals of today by reason, the most frequent first: those that need a change, and those that a rule of the app wanted. */
const refusedOf = (refused: Record<string, number>) => {
  const all = Object.entries(refused).sort(([, a], [, b]) => b - a);
  const sum = (part: typeof all) => part.reduce((total, [, n]) => total + n, 0);
  const [needs, expected] = [all.filter(([code]) => !isExpected(code)), all.filter(([code]) => isExpected(code))];
  return { needs, expected, needed: sum(needs), total: sum(all), usual: sum(expected) };
};

/** Whether the game works, the numbers of today with a list behind each, and what waits for a person. */
export function Head({ events }: { events?: EventLine[] }) {
  const { app } = useApp();
  const today = todayOf(app, events);
  const { needed, usual, total } = refusedOf(today.refused);
  const last = events?.find(({ call }) => !call)?.received_at;
  const time = [app.last_event_at ?? "", last ?? ""].sort()[1]!;
  const quiet = time !== "" && Date.now() + (app.ahead ?? 0) - Date.parse(time) > 2 * DAY;
  return (
    <div className="stack">
      <div className="today">
        {app.status === "live" && time && (
          <p>{quiet ? <State is="wait">Quiet: the last event came <LastCame time={time} ahead={app.ahead} /></State> : <State is="good">Events arrive. The last one came <LastCame time={time} ahead={app.ahead} /></State>}</p>
        )}
        <p className="sum">
          {today.events || today.players || total ? (
            <>
              <Link to="events?day=today"><Figure n={today.events} /> {today.events === 1 ? "event" : "events"}</Link> and <Link to="players?played=today"><Figure n={today.players} /> {today.players === 1 ? "player" : "players"}</Link> today
            </>
          ) : (
            "No event yet today"
          )}
        </p>
        <p className="quiet">
          <Link to="players">{count(app.month_players)} {app.month_players === 1 ? "player" : "players"}</Link> this month.{" "}
          {total ? <><Link to="events?day=today&show=refused">{count(total)} refused</Link> today{!needed ? ", all by your own rules" : usual ? `, ${count(usual)} of them by your own rules` : ""}.</> : "Nothing was refused today."}
        </p>
      </div>
      <Waiting refused={needed} />
      <Fold title="How these numbers count">
        <p className="quiet">A day here is a day in UTC{app.test_of ? ", by the real clock and not by the clock of this test app" : ""}. An import or a new look counts as an event too.</p>
        {sentByGame(app.boards) && <p className="quiet">The wire has events from your server only. Scores and actions that the game sends itself count, and are not on it.</p>}
      </Fold>
    </div>
  );
}

/** What was refused today: first what needs a change, with the change. `day`: today in UTC, and nothing on a test app, whose lines go by a clock of its own. */
export function Refusals({ events, day, wire, onShow }: { events?: EventLine[]; day?: string; wire?: EventLine[]; onShow: (event: EventLine) => void }) {
  const { app } = useApp();
  const { needs, expected, total, usual } = refusedOf(todayOf(app, events).refused);
  const kept = events && kindsOf(events).refused.filter(({ received_at }) => !day || received_at.startsWith(day)); // Undefined while we do not know them.
  if (!total) return null;
  const list = (part: typeof needs) => (
    <ul className="refusals">
      {part.map(([code, n]) => {
        const event = kept?.find((one) => codesOf(one).includes(code));
        const board = event?.board ?? event?.scores.find(({ reason }) => reason === code)?.board ?? null;
        const fix = fixOf(code, board, app.boards);
        const to = `events?day=today&show=refused&why=${encodeURIComponent(code)}`;
        return (
          <li key={code}>
            <Link className="n" to={to} aria-label={`${count(n)} refused with ${code}`}><Figure n={n} /></Link>
            <div className="stack tight">
              <h3><span className="cap">{titleOf(code) ?? "refused"}</span> <code className="quiet small">{code}</code></h3>
              {event?.call && <p>The last one was a call to {callWanted(event.call)}.</p>}
              <p className="quiet"><Words>{fix.say ?? why(code)}</Words></p>
              {fix.line && <Change line={fix.line} />}
            </div>
            <div className="row">
              {fix.go && app.may.boards && <Go to={fix.go.to}>{fix.go.label}</Go>}
              {event && wire?.includes(event) ? <Button aria-label={`Show the last event with ${code}`} onClick={() => onShow(event)}>Show it</Button> : kept && <Go to={to}>{event ? "See the last" : "See why"}</Go>}
            </div>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Part id="refused" sign="stop" title={needs.length ? "Refused today, and needs a change" : "Refused today"}>
      {needs.length > 0 && list(needs)}
      {expected.length > 0 && (
        <Fold title={`${count(usual)} ${usual === 1 ? "was" : "were"} refused by your own rules. Nothing is broken.`}>{list(expected)}</Fold>
      )}
      <Fold title="Can I send a refused event again?">
        <p className="quiet">Yes, when the whole event was refused. Correct the call and send it with the same key, and it counts once. When only one board refused, the others have counted the event, so the same key counts nothing more.</p>
      </Fold>
    </Part>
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
  const sum = all.reduce((n, line) => n + line[look], 0);
  const best = all.reduce((most, line) => (line[look] > most[look] ? line : most));
  // Players can't be added up over days: the same one can play on each of them.
  const says = !best[look] ? `${LOOKS[look] === "Refused" ? "Nothing was refused" : `No ${look}`} in these 30 days.` : best[look] === sum ? `${look === "refused" ? `${count(sum)} refused` : `${count(sum)} ${sum === 1 ? look.slice(0, -1) : look}`}, all on ${short(best.day)}.` : `${look === "players" ? "" : `${count(sum)} ${look === "events" ? (sum === 1 ? "event" : "events") : "refused"} in all. `}The most came on ${short(best.day)}: ${count(best[look])}.`;
  return (
    <Part sign="dates" title="The last 30 days" side={<Pick label="What to show" hideLabel value={look} onChange={setLook} options={(Object.keys(LOOKS) as (keyof typeof LOOKS)[]).map((value) => ({ value, label: LOOKS[value], sign: LOOK_SIGNS[value] }))} />}>
      <p>{says}</p>
      <Bars
        what={`${LOOKS[look]} on each of the last 30 days, in UTC`}
        names={["Day", LOOKS[look]]}
        bars={all.map((line) => ({ name: short(line.day), value: line[look], about: <span>{count(line.events)} events, {count(line.players)} players, {count(line.refused)} refused</span> }))}
      />
      <div><Go to="analytics" icon="chart-line-up">See who comes back</Go></div>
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
