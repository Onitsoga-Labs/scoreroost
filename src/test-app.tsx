import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { DAY, dateOf } from "../worker/app-object/day";
import { many } from "../worker/app-object/format";
import { closed, ended, lateWords, movedOn, until, weeksFrom } from "./clock";
import type { Rewards } from "../worker/contract";
import { MOST_AHEAD_DAYS } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct } from "./api";
import "./rooms.css";
import { useApps } from "./shell";
import { toMinute } from "./player-place";
import { Ask, Button, Field, Figure, Go, Icon, Part, Sign, Tag, Wrong } from "./ui";

const HOUR = 60;
const STEPS = [
  { minutes: HOUR, label: "1 hour" },
  { minutes: 24 * HOUR, label: "1 day" },
  { minutes: 7 * 24 * HOUR, label: "1 week" },
];

const words = (time: number, how: Intl.DateTimeFormatOptions) => new Date(time).toLocaleString("en-GB", { ...how, timeZone: "UTC" });
/** Always as long as before, so that only the figures that changed roll. */
const dayOf = (time: number) => words(time, { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
const hourOf = (time: number) => words(time, { hour: "2-digit", minute: "2-digit" });

/** How far ahead, in the two largest words that fit. */
export function far(ahead: number) {
  const hours = Math.round(ahead / 3_600_000);
  const days = Math.floor(hours / 24);
  return [days && many(days, "day"), hours % 24 && many(hours % 24, "hour")].filter(Boolean).join(" and ") || "less than an hour";
}

/** What the clock passed on its way: what the boards and rewards of the app say, by the engine's own rules. No player is read. */
type Passed = { from: number; to: number; boards: ReturnType<typeof closed>; moved: ReturnType<typeof movedOn>; days: number; weeks: number; streaks: Rewards["streaks"]; leagues: Rewards["leagues"]; unread: boolean };

/** On every page of a test app: that it is one, what time it is there, and the ways to move that time. `onMoved` reads the page anew. */
export function TestBar({ onMoved }: { onMoved: () => void }) {
  const { app, at, reload } = useApp();
  const { may } = app;
  const live = app.status === "live";
  const { hash } = useLocation();
  const [asked, setAsked] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [passed, setPassed] = useState<Passed>();
  const [pressed, setPressed] = useState(0);
  const [, tick] = useState(0);
  const bar = useRef<HTMLElement>(null);
  const ahead = app.ahead ?? 0;
  const now = Date.now() + ahead;
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 10_000); // The clock of the app goes on by itself.
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (hash !== "#clock") return; // The search leads here.
    bar.current!.scrollIntoView({ block: "nearest" });
    bar.current!.querySelector<HTMLElement>(".steps-on button")?.focus();
  }, [hash]);
  const forward = useAct(async (minutes: number) => {
    setPressed(minutes);
    const from = Date.now() + ahead;
    const said = await api<{ now: string }>(`${at}/clock`, { method: "POST", body: { forward_minutes: minutes } });
    const to = Date.parse(said.now);
    const setup = await api<Rewards>(`${at}/setup`).catch(() => null); // The clock has moved, also when this read fails.
    const on = <T extends { off: boolean }>(list: T[] = []) => list.filter(({ off }) => !off);
    setPassed({ from, to, boards: closed(app.boards, from, to), moved: movedOn(app.boards, from, to), ...ended(from, to), streaks: on(setup?.streaks), leagues: on(setup?.leagues), unread: !setup });
    await reload();
    onMoved();
  }, (_, minutes) => `The clock moved on by ${far(minutes * 60_000)}.`);
  const reset = useAct(async () => {
    await api(`${at}/clock/reset`, { method: "POST", body: { reset: true } });
    await reload();
    onMoved();
    setAsked(false);
    setPassed(undefined);
  }, "The test app starts again, without players.");
  const moves = live && may.boards;
  return (
    <section className="testbar" aria-label="Test app" ref={bar}>
      <div className="clock">
        <p className="now">
          <Icon name="clock" />
          <span><Figure n={now} text={dayOf(now)} /></span> <span className="hour"><Figure n={now} text={hourOf(now)} /> <small>UTC</small></span>
        </p>
        <p className="small">
          <Tag>TEST</Tag> The time in this test app{ahead >= 60_000 ? <>, <b>{far(ahead)} ahead</b></> : ", the same as ours"}. A copy of {app.test_of?.name ? <Link to={`/app/${app.test_of.id}`}>{app.test_of.name}</Link> : "your app"}.
        </p>
      </div>
      {live && (may.boards || may.manage) && (
        <div className="row steps-on" role="group" aria-label="Move the clock forward">
          {may.boards && STEPS.map(({ minutes, label }) => <Button key={minutes} busy={forward.busy && pressed === minutes} failed={!!forward.problem && pressed === minutes} onClick={() => forward.act(minutes)}>+ {label}</Button>)}
          {may.boards && <Button icon="calendar-blank" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>To a day</Button>}
          {may.manage && <Button kind="plain" icon="arrows-clockwise" onClick={() => setAsked(true)}>Start again</Button>}
        </div>
      )}
      {forward.problem && <Wrong>{forward.problem.message}</Wrong>}
      <div role="status">{passed && <Went {...passed} onClose={() => (setPassed(undefined), document.getElementById("work")?.focus())} />}</div>
      {moves && choosing && <Days now={now} busy={forward.busy} boards={app.boards} onTake={(minutes) => (bar.current!.querySelector<HTMLElement>(".steps-on [aria-expanded]")!.focus(), forward.act(minutes))} />}
      {asked && (
        <Ask sign="again" title="Start the test app again?" yes="Remove the players" busy={reset.busy} problem={reset.problem} onYes={reset.act} onNo={() => (setAsked(false), reset.clear())}>
          <p>Every player of this test app goes, with all their results, and its clock goes back to now. Boards, rewards, keys and webhooks stay.</p>
        </Ask>
      )}
    </section>
  );
}

const WEEKS = 4;
const HEADS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** The next weeks. A press on a day moves the clock to its start, and that day is no button any more, so `onTake` finds another place for the keyboard. A mark says that a board closes a period on that day. */
function Days({ now, busy, boards, onTake }: { now: number; busy: boolean; boards: ReturnType<typeof useApp>["app"]["boards"]; onTake: (minutes: number) => void }) {
  const [typed, setTyped] = useState("");
  const day = typed.trim();
  const found = until(day, now, Date.now());
  const wrong = day.length >= 10 && "wrong" in found ? found.wrong : undefined;
  const last = Math.max(now, Date.now() + MOST_AHEAD_DAYS * DAY);
  return (
    <div className="to-day">
      <div>
        <div className="heads small quiet" aria-hidden="true">{HEADS.map((head) => <span key={head}>{head}</span>)}</div>
        <div className="calendar" role="group" aria-label="Move the clock to the start of a day">
          {weeksFrom(now, WEEKS).map((start) => {
            const today = dateOf(start) === dateOf(now);
            if (start <= now || start > last) return <span key={start} className={today ? "today" : ""}>{words(start, { day: "numeric" })}{today && <span className="sr">, today in this app</span>}</span>;
            const ends = closed(boards, start - 1, start + DAY - 1).filter(({ period }) => period !== "day").map(({ title }) => title);
            const name = words(start, { weekday: "long", day: "numeric", month: "long" });
            return (
              <button key={start} type="button" title={ends.length ? `Closes: ${ends.join(", ")}` : undefined} aria-label={`${name}${ends.length ? `. Closes a period of ${ends.join(", ")}` : ""}`} onClick={() => onTake(Math.ceil((start - now) / 60_000))}>
                {words(start, { day: "numeric" })}
                {ends.length > 0 && <i />}
              </button>
            );
          })}
        </div>
      </div>
      <div className="stack">
        <p className="small quiet">The clock goes to 00:00 UTC of the day, and never back. A bar under a day: a board closes a week, a month or a season then.</p>
        <form className="ask" onSubmit={(e) => (e.preventDefault(), "minutes" in found && (onTake(found.minutes), setTyped("")))}>
          <Field label="A later day" hint={`${MOST_AHEAD_DAYS} days ahead of today at most.`} className="mono" placeholder="2027-01-31" inputMode="numeric" autoComplete="off" maxLength={10} value={typed} onChange={setTyped} wrong={wrong} />
          <Button type="submit" busy={busy} disabled={!("minutes" in found)}>Go there</Button>
        </form>
      </div>
    </div>
  );
}

/** What happened by itself. For streaks and leagues only the rule: which players it met is on their own pages. */
function Went({ from, to, boards, moved, days, weeks, streaks, leagues, unread, onClose }: Passed & { onClose: () => void }) {
  const { id } = useApp().app;
  const missed = streaks.filter(({ every }) => (every === "day" ? days : weeks));
  const nothing = !boards.length && !moved.length && !missed.length && !(weeks && leagues.length);
  return (
    <div className="went">
      <div className="row apart">
        <h3>{far(to - from)} later</h3>
        <Button kind="plain" icon="x" aria-label="Close what happened" onClick={onClose} />
      </div>
      <dl>
        {boards.length + moved.length > 0 && (
          <div>
            <dt><Sign of="board" />Boards</dt>
            <dd>
              {boards.map(({ key, title, period, times, last, late }) => (
                <p key={key}><Link to={`/app/${id}/boards/${encodeURIComponent(key)}`}>{title}</Link>: {times === 1 ? <>the {period} from <span className="mono">{last}</span> closed</> : <>{many(times, period)} closed, the last from <span className="mono">{last}</span></>}. {lateWords(period, late)}</p>
              ))}
              {boards.length > 0 && <p className="quiet small">Prizes and webhooks follow for each one that had results.</p>}
              {moved.map(({ key, title, since }) => <p key={key}><Link to={`/app/${id}/boards/${encodeURIComponent(key)}`}>{title}</Link>: older scores left, and the list goes back to <span className="mono">{toMinute(since)}</span> UTC</p>)}
            </dd>
          </div>
        )}
        {missed.length > 0 && (
          <div>
            <dt><Sign of="streak" />Streaks</dt>
            <dd>
              {missed.map(({ key, title, every }) => <p key={key}><Link to={`/app/${id}/rewards/streaks/${encodeURIComponent(key)}`}>{title}</Link>: {many(every === "day" ? days : weeks, every)} ended</p>)}
              <p className="quiet small">A player who missed one lost the run, unless a freeze or a day off covered it. A player's own day can end some hours before or after midnight UTC.</p>
            </dd>
          </div>
        )}
        {weeks > 0 && leagues.length > 0 && (
          <div>
            <dt><Sign of="league" />Leagues</dt>
            <dd>
              {leagues.map(({ key, title }) => <p key={key}><Link to={`/app/${id}/rewards/leagues/${encodeURIComponent(key)}`}>{title}</Link>: {many(weeks, "week")} ended</p>)}
              <p className="quiet small">A player moves up or down with their next result.</p>
            </dd>
          </div>
        )}
      </dl>
      {nothing && <p>No period of a board closed{unread ? "" : ", and no day or week of a streak ended"}.</p>}
      {unread && <p>We could not read the rewards, so streaks and leagues are missing here. The clock did move.</p>}
    </div>
  );
}

/** In the settings of a live app: make its test app, or go to it. */
export function TestPart() {
  const { app, at, reload } = useApp();
  const apps = useApps();
  const go = useNavigate();
  const make = useAct(async () => {
    const { id } = await api<{ id: string }>(`${at}/test`, { method: "POST", body: { test: true } });
    await reload();
    apps.reload();
    go(`/app/${id}`);
  }, "The test app is made. Make a key for it.");
  if (app.test_of) return null;
  return (
    <Part sign="testApp" title="Test app">
      <p className="quiet">A copy of this app with the same boards and rewards, and no players. Move its clock forward to see a streak break or a week close, and simulate players on its rewards. Each app can have one. It has its own keys, and can use only a part of what your copy of ScoreRoost may use in a day.</p>
      <div>
        {app.test_app ? (
          <Go to={`/app/${app.test_app}`}>Open the test app</Go>
        ) : (
          <Button {...make.button} disabled={app.status !== "live"} onClick={make.act}>
            Make a test app
          </Button>
        )}
      </div>
      {make.problem && <Wrong>{make.problem.code === "too_many_apps" ? "The owner of this studio has made enough new test apps today. Try again after midnight UTC." : make.problem.message}</Wrong>}
    </Part>
  );
}
