import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { BoardLine, EventLine } from "../worker/contract";
import { Sample, SendAction, Words, useApp, useFirst, why } from "./app";
import { useData } from "./api";
import { lasts } from "./clock";
import { ExportButton } from "./copies";
import "./live.css";
import { useRows } from "./motion";
import { windowWords } from "./player-place";
import { Button, Code, Empty, Field, Go, Loaded, Page, Pick, State, When, count } from "./ui";

/** Each reason why something of this event was refused. Its other boards may have counted it. */
export const codesOf = ({ refused, scores }: EventLine) => (refused ? [refused] : scores.flatMap(({ result, reason }) => (result === "refused" ? [reason ?? ""] : [])));

/** The log keeps 100 events that every board took, and apart from them 100 with a refusal: log() in worker/app-object/score.ts. */
export const MOST_KEPT = 100;
/** Whether scores can come from the game itself. They count as events and are in no log, so that a flood of them never pushes out the lines of the server: `guestScores` in worker/app-object/made.ts. */
export const sentByGame = (boards: BoardLine[]) => boards.some(({ unchecked }) => unchecked);
export const FROM_SERVER = "This list has events from your server only. Scores and actions that the game sends itself are not in it.";
/** Both kinds, newest first. Each reaches back as far as its oldest event. */
export const kindsOf = (events: EventLine[]) => ({ taken: events.filter((event) => !codesOf(event).length), refused: events.filter((event) => codesOf(event).length > 0) });
/** Only the time that both kinds cover, for a picture of all that came: before that, one of them would seem to be missing. */
export function covered(events: EventLine[]) {
  const from = Object.values(kindsOf(events)).map((kind) => (kind.length < MOST_KEPT ? "" : kind.at(-1)!.received_at)).sort().at(-1)!;
  return events.filter(({ received_at }) => received_at >= from);
}
/** How far back the list goes, for each kind. */
function Reach({ events }: { events: EventLine[] }) {
  const { app } = useApp();
  const { taken, refused } = kindsOf(events);
  const came = (list: EventLine[]) => <When time={list.at(-1)!.received_at} ahead={app.ahead} />;
  if (!taken.length || !refused.length) return <>The oldest event here came {came(events)}.</>;
  return <>The oldest event that we took came {came(taken)}, and the oldest refused one {came(refused)}.</>;
}

/** What one event did, one short part for each kind. For a line that is no link, a search and a screen reader. */
export function partsOf({ refused, board, scores, actions }: EventLine): { is: "good" | "none" | "bad"; text: string }[] {
  if (refused) return [{ is: "bad", text: `refused${board ? ` on ${board}` : ""}: ${refused}` }];
  const on = (result: string) => scores.filter((one) => one.result === result).map((one) => one.board).join(", ");
  return [
    ...scores.flatMap(({ board, result, reason }) => (result === "refused" ? [{ is: "bad" as const, text: `refused on ${board}: ${reason}` }] : [])),
    ...(on("counted") ? [{ is: "good" as const, text: `counted on ${on("counted")}` }] : []),
    ...(on("kept") ? [{ is: "none" as const, text: `kept the older result on ${on("kept")}` }] : []),
    ...(actions.length ? [{ is: "good" as const, text: `did ${actions.map(({ name, amount }) => (amount !== undefined && amount !== 1 ? `${name} (${count(amount)})` : name)).join(", ")}` }] : []),
  ];
}
/** Whether an event has these letters in its player, a board, an action or a reason. */
export function fits(event: EventLine, text: string) {
  const typed = text.trim().toLowerCase();
  return [event.player ?? "", event.board ?? "", ...event.scores.map(({ board }) => board), ...event.actions.map(({ name }) => name), ...codesOf(event)].some((one) => one.toLowerCase().includes(typed));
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

/** The last events, as they come in, each with what it did. */
export function Events() {
  const { app, at } = useApp();
  const first = useFirst();
  const [query, setQuery] = useSearchParams();
  const show = query.get("show") === "refused" ? "refused" : "all";
  const [text, setText] = useState(() => query.get("why") ?? ""); // What is typed may be a player's id, so it stays out of the address.
  const asked = query.get("why");
  useEffect(() => void (asked !== null && setText(asked)), [asked]); // The search can name another reason while this page is open.
  const [live, setLive] = useState(true);
  const events = useData<{ events: EventLine[] }>(`${at}/events`, live ? 4000 : undefined);
  const today = Object.entries(app.today.refused).reduce((sum, [code, n]) => sum + (!text.trim() || code === text.trim() ? n : 0), 0);
  const wanted = (event: EventLine) => (show === "all" || codesOf(event).length > 0) && (!text.trim() || fits(event, text));
  const look = (next: "all" | "refused") => setQuery(next === "all" ? {} : { show: next }, { replace: true });
  const type = (next: string) => {
    setText(next);
    if (query.has("why")) look(show); // The address no longer says what the field says.
  };
  return (
    <Page title="Events" action={<Button icon={live ? "minus-circle" : "arrows-clockwise"} onClick={() => (setLive(!live), live || events.reload())}>{live ? "Hold still" : "Follow again"}</Button>}>
      <div className="sift">
        <Field label="Find in these events" hideLabel placeholder="Player, board, action or reason" type="search" autoComplete="off" spellCheck={false} value={text} onChange={type} />
        <Pick label="Which events" hideLabel value={show} onChange={look} options={[{ value: "all", label: "All" }, { value: "refused", label: "Refused", sign: "stop" }]} />
      </div>
      <Loaded from={events} height="24rem">
        {({ events }) =>
          events.length ? (
            <>
              <p className="quiet small"><Reach events={events} />{sentByGame(app.boards) && ` ${FROM_SERVER}`}</p>
              <List all={events} wanted={wanted} filter={show === "all" && !text.trim() ? "" : `${show} ${text.trim()}`} live={live}>
                {show === "refused" && today ? (
                  <Empty sign="event" title="Not in this list">
                    <p className="quiet">Refused today: {count(today)}. The list keeps the last {MOST_KEPT} refused events, so older ones are gone. A refused import, a refused spend and an event over a spending limit count too, and are never here.</p>
                  </Empty>
                ) : text.trim() ? (
                  <Empty sign="event" title="None of these events fits">
                    <p className="quiet">We looked at the player, the boards, the actions and the reasons of {events.length === 1 ? "one event" : `${events.length} events`}.</p>
                    <Button onClick={() => (document.querySelector<HTMLElement>(".sift input[type=search]")?.focus(), type(""))}>Show them all</Button>
                  </Empty>
                ) : (
                  <Empty sign="event" title="Nothing was refused">
                    <p className="quiet">{events.length === 1 ? "The one event here" : `Each of these ${events.length} events`} was taken by every board that it named.</p>
                  </Empty>
                )}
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
          )
        }
      </Loaded>
      {app.may.clear && !!events.data?.events.length && (
        <div className="stack tight">
          <div>
            <ExportButton href={`${at}/events/csv`}>Save the last events as CSV</ExportButton>
          </div>
          <p className="quiet small">This is no history. The file has only the events that we still keep: the last {MOST_KEPT} that we took and the last {MOST_KEPT} refused ones, for up to 7 days. Scores that a game sends without a server are not in it. It holds your player ids, so keep it safe.</p>
        </div>
      )}
      <details>
        <summary>What stands here, and for how long</summary>
        <p className="quiet">The last {MOST_KEPT} events that we took and the last {MOST_KEPT} refused ones, for 7 days at most. An event that only some of its boards refused stands with the refused ones. A request that we answered with 400 or 429 is not here. An event that was refused as a whole stands here without its player. Scores and actions that a game sends itself are not here, so that many of them can't push out the events of your server.</p>
        <p className="quiet">New events show within a few seconds. If you don't touch this page for 10 minutes, it looks for them once a minute until you're back.</p>
      </details>
    </Page>
  );
}

/** The lines. While the person reads, new ones wait behind a button, so that nothing moves away under the pointer, the keyboard or the eye. */
function List({ all, wanted, filter, live, children }: { all: EventLine[]; wanted: (event: EventLine) => boolean; filter: string; live: boolean; children: React.ReactNode }) {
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
    const timer = setTimeout(() => setHeard(fit.current === 1 ? "1 event fits" : fit.current ? `${fit.current} events fit` : "No event fits"), 400); // Not at every letter.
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
          <Button className="new" icon="plus" onClick={showNew}>{waits} new {waits === 1 ? "event" : "events"}</Button>
        ) : (
          <State is={live ? "good" : "none"} icon={live ? "pulse" : undefined}>{live ? "New events show by themselves" : "Standing still"}</State>
        )}
        {lines.length > 0 && <span className="quiet small">{lines.length === shown.length ? `${shown.length} ${shown.length === 1 ? "event" : "events"}` : `${lines.length} of ${shown.length} events`}</span>}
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
          {event.player === null ? <span className="quiet">player not kept</span> : <b className="mono long">{event.player}</b>}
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
  const { refused, board, scores, player, received_at } = event;
  const said = refused ? { error: refused, message: why(refused), ...(board && { board }) } : { duplicate: false, scores };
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
          It came at <span className="mono">{received_at.slice(0, 19).replace("T", " ")}</span> UTC{player === null ? ". We keep a refused event without its player and its scores." : "."}
        </p>
        {player !== null && <div><Link to={`/app/${app.id}/players#${encodeURIComponent(player)}`}>See all of <span className="mono long">{player}</span></Link></div>}
      </div>
      <div className="stack">
        <h3>What we answered</h3>
        <Code what="the answer" wrap>{answer}</Code>
        {event.actions.length > 0 && <p className="quiet small">The answer also said what its actions moved. This list does not keep that part.</p>}
      </div>
    </div>
  );
}

/** What one event did, or why it was refused. */
export function Did({ event }: { event: EventLine }) {
  const { app } = useApp();
  if (event.refused) return <Refused code={event.refused} board={event.board} whole />;
  return (
    <ul className="did">
      {event.scores.map(({ board, period, result, reason }) => (
        <li key={board}>
          {result === "refused" ? <Refused code={reason ?? ""} board={board} /> : <State is={result === "counted" ? "good" : "none"}>{result === "counted" ? "counted on" : "kept the older result on"} <Link to={`/app/${app.id}/boards/${board}`}>{board}</Link> <span className="mono quiet">{period}</span></State>}
        </li>
      ))}
      {event.actions.map(({ name, amount }, i) => (
        <li key={`${i} ${name}`}>
          did <code>{name}</code>
          {amount !== undefined && amount !== 1 && <>, amount <span className="mono">{count(amount)}</span></>}
        </li>
      ))}
    </ul>
  );
}

/** The code, for the search in a log. Then what to do. */
function Refused({ code, board, whole }: { code: string; board: string | null; whole?: boolean }) {
  const { app } = useApp();
  return (
    <div>
      <State is="bad">{whole ? "refused" : `refused on ${board}`}: <code>{code}</code></State>
      <p className="quiet small"><Words>{fixOf(code, board, app.boards).say ?? `${whole && board ? `Board \`${board}\`. ` : ""}${why(code)}`}</Words></p>
    </div>
  );
}
