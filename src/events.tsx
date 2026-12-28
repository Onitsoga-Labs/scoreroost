import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { callDid, callWanted } from "../worker/call-words";
import type { BoardLine, EventLine, EventList, Listed, LogDay, NotListed } from "../worker/contract";
import { Sample, SendAction, Words, useApp, useFirst, why } from "./app";
import { useData } from "./api";
import { lasts } from "./clock";
import { ExportButton } from "./copies";
import "./live.css";
import { useRows } from "./motion";
import { windowWords } from "./player-place";
import { Button, Code, Empty, Field, Go, Loaded, Named, Page, Pick, State, When, count } from "./ui";

/** Each reason why something of this event was refused. Its other boards may have counted it. */
export const codesOf = ({ refused, scores, name_refused }: EventLine) => (refused ? [refused] : [...scores.flatMap(({ result, reason }) => (result === "refused" ? [reason ?? ""] : [])), ...(name_refused ? [name_refused] : [])]);

/** The log keeps 100 events that every board took, apart from them 100 with a refusal, and 100 calls that are no event: worker/app-object/log.ts. */
export const MOST_KEPT = 100;
/** Whether scores can come from the game itself. They count as events and are in no log, so that a flood of them never pushes out the lines of the server: `guestScores` in worker/app-object/made.ts. */
export const sentByGame = (boards: BoardLine[]) => boards.some(({ unchecked }) => unchecked);
export const FROM_SERVER = "This list has events from your server only. Scores and actions that the game sends itself are not in it.";
/** The three kinds, newest first. Each reaches back as far as its oldest event. */
export const kindsOf = (events: EventLine[]) => ({ taken: events.filter((event) => !event.call && !codesOf(event).length), calls: events.filter((event) => event.call && !event.refused), refused: events.filter((event) => codesOf(event).length > 0) });
/** Only the time that all kinds cover, for a picture of all that came: before that, one of them would seem to be missing. */
export function covered(events: EventLine[]) {
  const from = Object.values(kindsOf(events)).map((kind) => (kind.length < MOST_KEPT ? "" : kind.at(-1)!.received_at)).sort().at(-1)!;
  return events.filter(({ received_at }) => received_at >= from);
}
/** How far back the list goes, for each kind that it has. */
function Reach({ events }: { events: EventLine[] }) {
  const { app } = useApp();
  const { taken, refused, calls } = kindsOf(events);
  const kinds = ([[taken, "events that counted"], [refused, "refused ones"], [calls, "other calls"]] as const).filter(([lines]) => lines.length);
  const came = (list: EventLine[]) => <When time={list.at(-1)!.received_at} ahead={app.ahead} />;
  if (kinds.length === 1) return <>The oldest line here came {came(events)}.</>;
  return <>The oldest lines here: {kinds.map(([lines, what], i) => <Fragment key={what}>{i > 0 && ", "}{what} {came(lines)}</Fragment>)}.</>;
}

/** The day of now in UTC, by the app's clock. */
export const dayNow = (ahead = 0) => new Date(Date.now() + ahead).toISOString().slice(0, 10);
/** When a day in UTC began, also by the clock of the person: for most of them it was no midnight. */
export function sinceMidnight(day: string) {
  const at = (timeZone?: string) => new Date(day).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", timeZone });
  return `since midnight UTC${at() === at("UTC") ? "" : `, which was ${at()} on your clock`}`;
}
/** On a test app, whose own clock can be ahead of the days that the home page counts. */
export const testDay = (day: string) => `This is ${day}, today by the clock of this test app. The numbers on its home page go by the real day, so they can differ.`;

/** Why something was counted and has no line. Each stays true when another one is true as well: the server knows what can be, and not which one it was. */
const NO_LINE: Record<NotListed, string> = {
  full: `We keep the last ${MOST_KEPT} events that counted, the last ${MOST_KEPT} refused ones and the last ${MOST_KEPT} other calls, so older lines are gone.`,
  game: "Scores and actions that the game sends itself count too, and never get a line.",
  limit: "A spending limit or a share of the day stopped these. We only count them and write no line, so that a flood of them costs less.",
  match: "What players did in matches that they started, and that your own rules judge move by move, counts too and never gets a line.",
  restored: "This app was restored today, and a restore empties this list. The counts stayed.",
  early: "Some calls are refused before they change anything, such as one from the game itself. We only count those.",
  unsure: "We can't tell why.",
};
const noLine = (why: NotListed[]) => why.map((one) => NO_LINE[one]).join(" ");
const without = ({ n, listed }: Listed) => Math.max(0, n - listed);

/** The number of today that the person pressed on the home page, and why the list has fewer. `lines`: those of today that the list shows. */
export function DayCount({ today, refused, text, lines }: { today: LogDay; refused: boolean; text: string; lines: EventLine[] }) {
  const since = sinceMidnight(today.day);
  if (!refused) {
    const { n, why } = today.events;
    const gone = without(today.events);
    return (
      <div className="stack tight">
        <p><b>{count(n)} {n === 1 ? "event" : "events"}</b> today, {since}.</p>
        {gone > 0 && <p className="quiet">{gone === n ? (n === 1 ? "It has" : "They have") : `${count(gone)} of them ${gone === 1 ? "has" : "have"}`} no line here. {noLine(why)}</p>}
        {lines.some(({ n = 1 }) => n > 1) && <p className="quiet">An import is one line, and each result or player in it counts as an event.</p>}
      </div>
    );
  }
  const asked = reasonsOf(today, text);
  // What is typed can also be a player, a board or a call. The day has no count for one of those.
  if (!asked.length && lines.length) return <p><b>{count(today.refused.reduce((sum, one) => sum + one.n, 0))} refused</b> today, {since}. Below are the ones that fit “{text.trim()}”.</p>;
  const n = asked.reduce((sum, one) => sum + one.n, 0);
  const missing = asked.filter((one) => without(one) > 0);
  const gone = missing.reduce((sum, one) => sum + without(one), 0);
  if (!n) return <p>Nothing {text.trim() ? "like this " : ""}was refused today, {since}.</p>;
  return (
    <div className="stack">
      <div className="stack tight">
        <p><b>{count(n)} refused</b> today, {since}.</p>
        {asked.reduce((sum, { listed }) => sum + listed, 0) > lines.length && <p className="quiet">One event can be refused for several reasons or on several boards, and each one counts.</p>}
      </div>
      {missing.length > 0 && (
        <div className="stack tight">
          <p className="quiet">{count(gone)} {gone === 1 ? "has" : "have"} no line here, only {gone === 1 ? "its" : "their"} reason:</p>
          <ul className="lines">
            {missing.map((one) => (
              <li key={one.reason}>
                <b className="mono">{count(without(one))}</b>
                <div className="stack tight">
                  <p><code>{one.reason}</code></p>
                  <p className="quiet"><Words>{why(one.reason)}</Words></p>
                  <p className="quiet small">{noLine(one.why)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
/** The reasons of today that fit what is typed. A whole code means that one only. */
export const reasonsOf = ({ refused }: LogDay, text: string) => {
  const typed = text.trim().toLowerCase();
  return refused.some(({ reason }) => reason === typed) ? refused.filter(({ reason }) => reason === typed) : refused.filter(({ reason }) => reason.includes(typed));
};

/** Who a line is about, where it has no player. */
export const nobodyOf = ({ gone, call, refused }: EventLine) => (gone ? "deleted player" : call && !refused ? "no player named" : "player not kept");

/** What one event did, one short part for each kind. For a line that is no link, a search and a screen reader. */
export function partsOf({ refused, board, scores, actions, call, n, gone, name_refused }: EventLine): { is: "good" | "none" | "bad"; text: string }[] {
  if (call) return refused ? [{ is: "bad", text: `refused to ${callWanted(call)}: ${refused}` }] : [{ is: "good", text: callDid(call, n) }];
  if (refused) return [{ is: "bad", text: `refused${board ? ` on ${board}` : ""}: ${refused}` }];
  const name = name_refused ? [{ is: "bad" as const, text: `refused the name: ${name_refused}` }] : [];
  const on = (result: string) => scores.filter((one) => one.result === result).map((one) => one.board).join(", ");
  return [
    ...scores.flatMap(({ board, result, reason }) => (result === "refused" ? [{ is: "bad" as const, text: `refused on ${board}: ${reason}` }] : [])),
    ...(on("counted") ? [{ is: "good" as const, text: `counted on ${on("counted")}` }] : []),
    ...(on("kept") ? [{ is: "none" as const, text: `kept the older result on ${on("kept")}` }] : []),
    ...(actions.length ? [{ is: "good" as const, text: `did ${actions.map(({ name, amount }) => (amount !== undefined && amount !== 1 ? `${name} (${count(amount)})` : name)).join(", ")}` }] : []),
    ...name,
    ...(gone && !on("refused") && !name_refused ? [{ is: "none" as const, text: "only the time is left" }] : []),
  ];
}
/** Whether an event has these letters in its player, a board, an action, a reason or the words of its call. */
export function fits(event: EventLine, text: string) {
  const typed = text.trim().toLowerCase();
  return [event.player ?? nobodyOf(event), event.label ?? "", ...(event.call ? [callDid(event.call, event.n), callWanted(event.call)] : []), event.board ?? "", ...event.scores.map(({ board }) => board), ...event.actions.map(({ name }) => name), ...codesOf(event)].some((one) => one.toLowerCase().includes(typed));
}

/** How many letters to change, add or take away until two words are the same. */
function apart(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j ? Math.min(up + 1, next[j - 1]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1])) : i], []);
  return row.at(-1)!;
}
/** `line`: a part of the call, and between its two ends what to add or to change. */
export type Fix = { say?: string; line?: [string, string, string]; go?: { to: string; label: string } };
/** The change that ends a refusal, as far as the reason, the board and its settings tell. Without a `say`, the words of the API are the best that we know. */
export function fixOf(code: string, board: string | null, boards: BoardLine[]): Fix {
  if (!board) return {};
  const its = boards.find(({ key }) => key === board);
  const add = (more: string): Fix => ({ line: [`{ "board": "${board}", "score": 27`, more, " }"] });
  if (code === "tiebreak_missing") return { say: `On \`${board}\` a second number decides between equal scores. Send it as \`tiebreak\`.`, ...add(', "tiebreak": 90') };
  if (code === "version_missing") return { say: `\`${board}\` keeps the latest result. Send a \`version\` that rises with each result of the player.`, ...add(', "version": 1') };
  if (code === "run_missing") return { say: `\`${board}\` counts only a score with a run code. Ask for one with POST /v1/runs when the player starts.`, ...add(', "run": "the code"') };
  if (code === "unknown_board" && !its) {
    const [near] = boards.map(({ key }) => ({ key, by: apart(key, board) })).sort((a, b) => a.by - b.by);
    if (near && near.by <= Math.max(1, Math.floor(board.length / 3))) return { say: `This app has no board \`${board}\`. The nearest key is \`${near.key}\`.`, line: ['"board": ', `"${near.key}"`, ""] };
    return { say: `This app has no board \`${board}\`. Make it with that key, or correct the call.`, go: { to: "boards/+new", label: "Make a board" } };
  }
  if (!its) return {};
  if (code === "archived") return { say: `\`${board}\` is closed for new scores. Open it again, or take it out of the call.`, go: { to: `boards/${board}/edit`, label: "Change the board" } };
  if (code === "out_of_range") {
    const [least, most] = [its.least ?? null, its.most ?? null];
    if (least !== null || most !== null) return { say: `\`${board}\` counts scores ${[least !== null && `from ${count(least)}`, most !== null && `up to ${count(most)}`].filter(Boolean).join(" ")}.` };
  }
  if (code === "not_recent" && windowWords(its)) return { say: `\`${board}\` counts the ${windowWords(its)} only, and this result is older.` };
  if (code === "closed" && its.period === "once") return { say: `The result came after the event was over. \`${board}\` ended at ${its.ends}${its.closes_after ? ` and stayed open for ${lasts(its.closes_after)} more` : ""}.` };
  if (code === "not_open_yet" && its.period === "once") return { say: `The result came before the event began. \`${board}\` starts at ${its.starts}${its.opens_before ? ` and opens ${lasts(its.opens_before)} early` : ""}.` };
  if (code === "closed") return { say: `The result came after its ${its.period} was over. \`${board}\` ${its.closes_after ? `stays open for ${lasts(its.closes_after)} more` : "closes at midnight UTC"}.` };
  if (code === "not_open_yet") return { say: `The result came before its ${its.period} began. \`${board}\` ${its.opens_before ? `opens ${lasts(its.opens_before)} early` : "opens at midnight UTC"}.` };
  return {};
}
/** The part of the call, with the change marked. */
export const Change = ({ line: [before, change, after] }: { line: [string, string, string] }) => (
  <code className="change">
    {before}
    <ins>{change}</ins>
    {after}
  </code>
);

/** The last events, as they come in, each with what it did. With `day=today` in the address only those of today, below the number that the home page has. */
export function Events() {
  const { app, at } = useApp();
  const first = useFirst();
  const [query, setQuery] = useSearchParams();
  const show = query.get("show") === "refused" ? "refused" : "all";
  const days = query.get("day") === "today" ? "today" : "all";
  const [text, setText] = useState(() => query.get("why") ?? ""); // What is typed may be a player's id, so it stays out of the address.
  const asked = query.get("why");
  useEffect(() => void (asked !== null && setText(asked)), [asked]); // The search can name another reason while this page is open.
  const [live, setLive] = useState(true);
  const read = useData<EventList>(`${at}/events`, live ? 4000 : undefined);
  const wanted = (event: EventLine) => (show === "all" || codesOf(event).length > 0) && (!text.trim() || fits(event, text));
  const look = (next: { show?: typeof show; days?: typeof days }) => {
    const { show: which, days: when } = { show, days, ...next };
    setQuery(new URLSearchParams([...(when === "today" ? [["day", "today"]] : []), ...(which === "refused" ? [["show", "refused"]] : [])]), { replace: true });
  };
  const type = (next: string) => {
    setText(next);
    if (query.has("why")) look({}); // The address no longer says what the field says.
  };
  const all = <Button onClick={() => (document.querySelector<HTMLElement>(".sift input[type=search]")?.focus(), type(""))}>Show them all</Button>;
  const none = (events: EventLine[], today: LogDay | null) => {
    if (days === "today") {
      if (today && show === "refused" && reasonsOf(today, text).length) return <Empty sign="event" title="No line for these"><p className="quiet">What we know about them is above.</p></Empty>;
      if (events.length && text.trim()) return <NoneFits events={events}>{all}</NoneFits>;
      if (!today && show === "refused") return <NoLine />;
      const without = show === "all" && !!today?.events.n;
      return (
        <Empty sign="event" title={without ? "No line for today's events" : show === "refused" ? "Nothing was refused today" : "No event yet today"}>
          {without && <p className="quiet">The reason is above.</p>}
          <Button onClick={() => look({ days: "all" })}>Show the last days</Button>
        </Empty>
      );
    }
    if (text.trim()) return <NoneFits events={events}>{all}</NoneFits>;
    if (!today) return <NoLine />;
    const n = today.refused.reduce((sum, one) => sum + one.n, 0);
    return (
      <Empty sign="event" title={n ? "No refused event has a line" : "Nothing was refused"}>
        <p className="quiet">{n ? `Refused today: ${count(n)}. We only have the count.` : "Everything in this list went through."}</p>
        {!!n && <Button onClick={() => look({ days: "today" })}>See why</Button>}
      </Empty>
    );
  };
  return (
    <Page title="Events" action={<Button icon={live ? "minus-circle" : "arrows-clockwise"} onClick={() => (setLive(!live), live || read.reload())}>{live ? "Hold still" : "Follow again"}</Button>}>
      <div className="sift">
        <Field label="Find in these events" hideLabel placeholder="Player, board, action or reason" type="search" autoComplete="off" spellCheck={false} value={text} onChange={type} />
        <Pick label="Which days" hideLabel value={days} onChange={(days) => look({ days })} options={[{ value: "today", label: "Today" }, { value: "all", label: "Last days" }]} />
        <Pick label="Which events" hideLabel value={show} onChange={(show) => look({ show })} options={[{ value: "all", label: "All" }, { value: "refused", label: "Refused", sign: "stop" }]} />
      </div>
      <Loaded from={read} height="24rem">
        {({ events: kept, today }) => {
          const day = today?.day ?? dayNow(app.ahead);
          const events = days === "today" ? kept.filter(({ received_at }) => received_at.startsWith(day)) : kept;
          return kept.length || (days === "today" && (app.last_event_at || today?.events.n || today?.refused.length)) ? (
            <>
              {days === "all" ? <p className="quiet small">Up to 7 days back. <Reach events={events} />{sentByGame(app.boards) && ` ${FROM_SERVER}`}</p>
              : today ? <DayCount today={today} refused={show === "refused"} text={text} lines={events.filter(wanted)} />
              : <p className="quiet">{testDay(day)}</p>}
              <List key={days} all={events} wanted={wanted} filter={show === "all" && !text.trim() ? "" : `${show} ${text.trim()}`} live={live}>
                {none(events, today)}
              </List>
            </>
          ) : (
            <Empty sign="event" title={app.last_event_at ? "No event from your server in the log" : "No event yet"}>
              {app.last_event_at && <p className="quiet">{FROM_SERVER}</p>}
              {first.board || first.action ? (
                <>
                  <p className="quiet">This call sends one, and it counts.</p>
                  <div className="whole">{first.board ? <Sample board={first.board} /> : <SendAction action={first.action!} />}</div>
                </>
              ) : first.wait ? (
                <Loaded from={first.wait} height="8rem">{() => null}</Loaded>
              ) : (
                <>
                  <p className="quiet">Your app needs a board that takes results, or a reward that counts an action.</p>
                  {app.may.boards ? <Go to={`/app/${app.id}`} kind="main">Go to the first event</Go> : <p className="quiet">Ask an owner or an admin of {app.workspace.name} to make one.</p>}
                </>
              )}
            </Empty>
          );
        }}
      </Loaded>
      {app.may.clear && !!read.data?.events.length && (
        <div className="stack tight">
          <div>
            <ExportButton href={`${at}/events/csv`}>Save the last events as CSV</ExportButton>
          </div>
          <p className="quiet small">This is no history. The file has every line that we still keep, for up to 7 days, also when you look at today only. It holds your player ids, so keep it safe.</p>
        </div>
      )}
      <details>
        <summary>What stands here, and for how long</summary>
        <p className="quiet">The last {MOST_KEPT} events that counted, the last {MOST_KEPT} refused ones and the last {MOST_KEPT} other calls, for up to 7 days. An event that only some of its boards refused is with the refused ones.</p>
        <p className="quiet">Other calls are what your server or a person on these pages did beside sending events, such as an import, a new look or a gift of points. Each counts as an event of the day, and an import counts once for each result or player in it.</p>
        <p className="quiet">Something that was refused as a whole has no player here. After you delete a player, their lines stay for the rest of the 7 days without them: only when each one came, and what was refused.</p>
        <p className="quiet">Not here: the same event sent twice, a question about a player or a team that isn't there, a request with a mistake in its form, and what a spending limit stopped. Scores and actions that the game sends itself aren't here either, so that many of them can't push out the events of your server.</p>
        <p className="quiet">New events show within a few seconds. If you don't touch this page for 10 minutes, it looks for them once a minute until you're back.</p>
      </details>
    </Page>
  );
}
/** On a test app: the counts go by the real day, so only the lines are known here. */
const NoLine = () => (
  <Empty sign="event" title="No refused event has a line">
    <p className="quiet">{NO_LINE.limit}</p>
  </Empty>
);
const NoneFits = ({ events, children }: { events: EventLine[]; children: ReactNode }) => (
  <Empty sign="event" title="None of these events fits">
    <p className="quiet">We looked at the player, the boards, the actions and the reasons of {events.length === 1 ? "one line" : `${events.length} lines`}.</p>
    {children}
  </Empty>
);

/** The lines. While the person reads, new ones wait behind a button, so that nothing moves away under the pointer, the keyboard or the eye. */
function List({ all, wanted, filter, live, children }: { all: EventLine[]; wanted: (event: EventLine) => boolean; filter: string; live: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(all);
  const list = useRows<HTMLUListElement>();
  const reads = () => {
    const it = list.current;
    return !!it && (it.matches(":hover") || (it !== document.activeElement && it.contains(document.activeElement)) || !!it.querySelector("details[open]") || it.getBoundingClientRect().top < 0);
  };
  useEffect(() => void (reads() || setShown(all)), [all]);
  const waits = all.filter((event) => event.id > (shown[0]?.id ?? -1) && wanted(event)).length;
  const lines = shown.filter(wanted);
  // A screen reader hears how many fit after the filter changed, and not again when an event comes in.
  const fit = useRef(0);
  fit.current = lines.length;
  const [heard, setHeard] = useState("");
  useEffect(() => {
    if (!filter) return setHeard("");
    const timer = setTimeout(() => setHeard(fit.current === 1 ? "1 line fits" : fit.current ? `${fit.current} lines fit` : "No line fits"), 400); // Not at every letter.
    return () => clearTimeout(timer);
  }, [filter]);
  const top = useRef<HTMLDivElement>(null);
  const showNew = () => {
    setShown(all);
    for (const open of list.current?.querySelectorAll("details[open]") ?? []) open.removeAttribute("open");
    if (top.current!.parentElement!.getBoundingClientRect().top < 0) top.current!.parentElement!.scrollIntoView();
    list.current?.focus({ preventScroll: true }); // The button is gone.
  };
  return (
    <div className="feed">
      <p className="sr" role="status">{heard}</p>
      <div className="feed-top" ref={top}>
        {waits ? (
          <Button className="new" icon="plus" onClick={showNew}>{waits} new {waits === 1 ? "line" : "lines"}</Button>
        ) : (
          <State is={live ? "good" : "none"} icon={live ? "pulse" : undefined}>{live ? "New events show by themselves" : "Standing still"}</State>
        )}
        {lines.length > 0 && <span className="quiet small">{lines.length === shown.length ? `${shown.length} ${shown.length === 1 ? "line" : "lines"}` : `${lines.length} of ${shown.length} lines`}</span>}
      </div>
      {lines.length ? (
        <ul ref={list} tabIndex={-1} aria-label="Events, the newest first">
          {lines.map((event) => <Line key={event.id} event={event} />)}
        </ul>
      ) : (
        children
      )}
    </div>
  );
}

function Line({ event }: { event: EventLine }) {
  const { app } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <li>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="quiet"><When time={event.received_at} ahead={app.ahead} /></span>
          {event.player === null ? <span className="quiet">{nobodyOf(event)}</span> : event.name ? <b className="long"><Named name={event.name} tag={event.tag} label={event.label!} /></b> : <b className="mono long">{event.player}</b>}
          <span className="did">{partsOf(event).map(({ is, text }) => <State key={text} is={is}><span>{text}</span></State>)}</span>
        </summary>
        {open && <Whole event={event} />}
      </details>
    </li>
  );
}

/** What the event had and what we answered, as far as the log keeps it. */
function Whole({ event }: { event: EventLine }) {
  const { app } = useApp();
  const { refused, board, scores, player, received_at, call, gone, name_refused } = event;
  const said = refused ? { error: refused, message: why(refused), ...(board && { board }) } : { duplicate: false, scores, ...(name_refused && { name: { result: "refused", reason: name_refused } }) };
  const kept = refused || !(call || gone); // Of the rest we keep no answer.
  // One line for each score, so that five boards still fit in one look.
  const answer = `{\n${Object.entries(said).map(([name, value]) => `  "${name}": ${Array.isArray(value) && value.length ? `[\n${value.map((one) => `    ${JSON.stringify(one)}`).join(",\n")}\n  ]` : JSON.stringify(value)}`).join(",\n")}\n}`;
  const wrong = refused ? [{ code: refused, on: board }] : scores.flatMap(({ result, reason, board }) => (result === "refused" ? [{ code: reason ?? "", on: board }] : []));
  const lines = wrong.flatMap(({ code, on }) => fixOf(code, on, app.boards).line ? [{ key: `${code} ${on}`, line: fixOf(code, on, app.boards).line! }] : []);
  return (
    <div className="event">
      <div className="stack">
        <h3>What it did</h3>
        <Did event={event} />
        {lines.map(({ key, line }) => <Change key={key} line={line} />)}
        <p className="quiet small">
          It came at <span className="mono">{received_at.slice(0, 19).replace("T", " ")}</span> UTC.{gone ? " The rest was deleted with the player." : call && !refused ? (event.n ?? 1) > 1 ? ` It is no event, and counts as ${count(event.n!)}: one for each result or player in it.` : " It is no event, and counts as one." : refused ? ` We keep ${call ? "a refused call without its player" : "a refused event without its player and its scores"}.` : ""}
        </p>
        {player !== null && <div><Link to={`/app/${app.id}/players#${encodeURIComponent(player)}`}>See all of <span className="mono long">{player}</span></Link></div>}
      </div>
      {kept && (
        <div className="stack">
          <h3>What we answered</h3>
          <Code what="the answer" wrap>{answer}</Code>
          {event.actions.length > 0 && <p className="quiet small">The answer also said what its actions moved. This list does not keep that part.</p>}
        </div>
      )}
    </div>
  );
}

/** What one event did, or why it was refused. */
export function Did({ event }: { event: EventLine }) {
  const { app } = useApp();
  if (event.refused) return <Refused code={event.refused} board={event.board} said={event.call ? `refused to ${callWanted(event.call)}` : "refused"} whole />;
  if (event.call) return <State is="good">{callDid(event.call, event.n)}</State>;
  return (
    <ul className="did">
      {event.gone && <li><State is="none">The player was deleted, and what they did went with them</State></li>}
      {event.scores.map(({ board, period, result, reason }) => (
        <li key={board}>
          {result === "refused" ? <Refused code={reason ?? ""} board={board} said={`refused on ${board}`} /> : <State is={result === "counted" ? "good" : "none"}>{result === "counted" ? "counted on" : "kept the older result on"} <Link to={`/app/${app.id}/boards/${board}`}>{board}</Link> <span className="mono quiet">{period}</span></State>}
        </li>
      ))}
      {event.actions.map(({ name, amount }, i) => (
        <li key={`${i} ${name}`}>
          did <code>{name}</code>
          {amount !== undefined && amount !== 1 && <>, amount <span className="mono">{count(amount)}</span></>}
        </li>
      ))}
      {event.name_refused && <li><Refused code={event.name_refused} board={null} said="counted, but we refused the name" /></li>}
    </ul>
  );
}

/** The code, for the search in a log. Then what to do. */
function Refused({ code, board, said, whole }: { code: string; board: string | null; said: string; whole?: boolean }) {
  const { app } = useApp();
  return (
    <div>
      <State is="bad">{said}: <code>{code}</code></State>
      <p className="quiet small"><Words>{fixOf(code, board, app.boards).say ?? `${whole && board ? `Board \`${board}\`. ` : ""}${why(code)}`}</Words></p>
    </div>
  );
}
