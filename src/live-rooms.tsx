import { type FormEvent, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { listed, nth } from "../worker/app-object/format";
import type { LadderLine, Rewards, RoomKindLine, RoomLine, RoomList, RoomPage, RoomState, Rooms, RulesModule } from "../worker/contract";
import { USUAL, needsOwn } from "../worker/messages";
import { LADDER, MODULE, ROOMS } from "../worker/numbers";
import { Words, useApp } from "./app";
import { type Problem, api, isProblem, useAct, useData } from "./api";
import { CheckFirst, Need } from "./privacy";
import { SIGN } from "./signs";
import { arrive, usePaged } from "./shared";
import "./settings.css";
import "./live-rooms.css";
import { Ask, Button, Empty, Figure, Go, Id, Loaded, Meter, Num, Page, Part, Pick, State, Switch, When, Wrong, count, useTell, useWayTo, wrongNumber } from "./ui";
import { whatFailed } from "./what-failed";

/* Live rooms: the kinds of match, the ladders, what runs now and one match. The ratings of a player are in ratings.tsx. worker/app-object/rooms.ts keeps them. */

/** Whether this person may change kinds and ladders now, and the reason when not. A game can use them, so it needs an owner or an admin. */
export const mayRooms = ({ status, may, for_children }: ReturnType<typeof useApp>["app"]) => status === "live" && may.manage && !for_children;
export const whyNoRooms = ({ status, for_children, workspace }: ReturnType<typeof useApp>["app"]) =>
  status !== "live" ? "This app takes no change now." : for_children ? "This app is made for children, so rooms stay off." : `An owner or an admin of ${workspace.name} can change this.`;

const people = (n: number) => `${count(n)} ${n === 1 ? "player" : "players"}`;
const MINUTE = 60_000; // The server counts every room of 7 days for this.

export function RoomsPage() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const numbers = useData<Rooms>(`${at}/rooms`, MINUTE);
  const may = mayRooms(app);
  const has = !!setup.data && (setup.data.rooms.length > 0 || setup.data.ladders.length > 0);
  return (
    <Page
      title="Rooms"
      about={<>Players meet in a room and play a match, live or over days. Your game or your server knows the rules, and the room keeps the seats, the turns and the clock. <a href="/docs/rooms">How rooms work</a></>}
      action={may && has && setup.data!.rooms.length < ROOMS.kinds && <Go to="+new" icon="plus">New room kind</Go>}
    >
      <Loaded from={setup} height="24rem">
        {({ rooms, ladders }) =>
          has ? (
            <>
              <Loaded from={numbers} height="8rem">{(now) => <Now now={now} />}</Loaded>
              <Kinds list={rooms} now={numbers.data} reload={setup.reload} />
              {rooms.some((one) => isLong(one) || leavesTeams(one)) && <TurnMessages setup={setup.data!} />}
              <OwnRules used={rooms.some(({ referee, off }) => referee === "rules" && !off)} />
              <Ladders list={ladders} now={numbers.data} reload={setup.reload} />
              <Matches titles={Object.fromEntries(rooms.map(({ key, title }) => [key, title]))} waits={numbers.data?.waits} />
            </>
          ) : (
            <Empty sign="room" title="No room kinds yet">
              <p className="quiet">Players can meet in a match here: with a code for friends, or with strangers of about the same strength. A room kind says how many play, who moves when and how a result counts. Rooms are off until you make one.</p>
              <Need of="rooms" />
              <CheckFirst of="rooms" />
              {may ? <div><Go to="+new" kind="main" icon="plus">New room kind</Go></div> : <p className="quiet">{whyNoRooms(app)}{app.for_children && app.may.manage && <> <Link to={`/app/${app.id}/settings#children`}>Change the answer</Link></>}</p>}
            </Empty>
          )
        }
      </Loaded>
    </Page>
  );
}

/** What runs now, and how the matches of 7 days ended. No player is in it. */
function Now({ now }: { now: Rooms }) {
  const part = (n: number) => <>{count(n)}{now.ended_7d > 0 && <span className="quiet small"> {Math.round((n / now.ended_7d) * 100)}%</span>}</>;
  return (
    <>
      <Part sign="online" title="Now">
        <dl className="facts">
          <div><dt>Waiting for players</dt><dd><Figure n={now.open} /></dd></div>
          <div><dt>Being played</dt><dd><Figure n={now.running} /></dd></div>
          <div><dt>Waiting for a result</dt><dd><Figure n={now.waits} /></dd></div>
        </dl>
      </Part>
      <Part sign="stats" title="The last 7 days">
        {now.ended_7d ? (
          <>
            <dl className="facts">
              <div><dt>Matches ended</dt><dd>{count(now.ended_7d)}</dd></div>
              <div><dt>Games disagreed</dt><dd>{part(now.disputed_7d)}</dd></div>
              <div><dt>Stopped when a player left</dt><dd>{part(now.stopped_7d)}</dd></div>
              <div><dt>Took too long</dt><dd>{part(now.too_long_7d)}</dd></div>
              {!!now.rules_failed_7d && <div><dt>No good answer from your rules</dt><dd>{part(now.rules_failed_7d)}</dd></div>}
            </dl>
            {now.disputed_7d > 0 && <p className="quiet small">Games that disagree can mean cheating, or a mistake in your game. If it happens a lot, play a match yourself and compare what both games send.</p>}
            {!!now.rules_failed_7d && <p className="quiet small">Your own rules judge each move of some matches, and these ended because no answer came or it didn't fit. They don't count. <WhatFailed /></p>}
          </>
        ) : (
          <p className="quiet">No match has ended yet.</p>
        )}
      </Part>
    </>
  );
}

/** Whoever judges the moves shows the last bad answer: the module on the page of the rooms, or the webhook. */
function WhatFailed() {
  const { app, at } = useApp();
  const { data } = useData<RulesModule>(`${at}/rules-module`);
  return <Link to={`/app/${app.id}/${data?.module ? "rooms#rules" : "keys#webhooks"}`}>See the last answer that failed</Link>;
}

/** The developer's module that judges the moves in place of their server. `used`: a room kind needs somebody who does. */
function OwnRules({ used }: { used: boolean }) {
  const { app, at } = useApp();
  const data = useData<RulesModule>(`${at}/rules-module`);
  const tell = useTell();
  const input = useRef<HTMLInputElement>(null);
  const [asked, setAsked] = useState(false);
  useWayTo("rules");
  const send = useAct(async (file: File) => {
    if (file.size > MODULE.bytes.code) throw { code: "too_large", message: "This file is larger than 1 MB. Leave out what the rules don't need." } satisfies Problem;
    const { result } = await api<{ result: "same" | "saved" }>(`${at}/rules-module`, { method: "PUT", body: file });
    await data.reload();
    tell(result === "same" ? "This version is here already." : "The module is uploaded. It judges each match that starts from now on.");
  });
  const remove = useAct(async () => {
    await api(`${at}/rules-module`, { method: "DELETE" });
    await data.reload();
    setAsked(false);
    tell("The module is removed.");
  });
  if (!used && !data.data?.module) return null;
  return (
    <Part sign="rulesModule" title="Rules in this copy" id="rules" side={<a href="/docs/match-rules#module">How to write a module</a>}>
      <p className="quiet">Your own rules can run here as one JavaScript file, so your game needs no server for them. It gets the same questions as a webhook and takes its place. So far this has only run in our own tests.</p>
      <Loaded from={data} height="6rem">
        {({ possible, module }) => (
          <>
            {!possible && <p><State is={module ? "warn" : "none"} icon={module ? undefined : "minus-circle"}>{module ? "This copy can't run your module" : "Not turned on"}</State> It needs Cloudflare's Workers Paid plan and a line in the settings of this copy. <a href="/docs/match-rules#module">How to turn it on</a>{module && " Until then, no new match of these room kinds can start."}</p>}
            {module && (
              <dl className="facts small-facts">
                <div><dt>Version</dt><dd className="mono">{module.hash.slice(0, 8)}</dd></div>
                <div><dt>Uploaded</dt><dd><When time={module.uploaded_at} /></dd></div>
                <div><dt>Size</dt><dd>{count(Math.ceil(module.bytes / 1024))} KB</dd></div>
              </dl>
            )}
            {module?.fault && (
              <div className="stack tight">
                <State is="warn">An answer in a match failed</State>
                <p className="small">{whatFailed(module.fault, "module")}</p>
                <p className="quiet small">That was <When time={module.fault.at} />. We don't keep what was in an answer. Play the match on your computer to find it.</p>
              </div>
            )}
            {mayRooms(app) ? (
              <div className="row">
                {possible && <Button icon="upload-simple" {...send.button} onClick={() => input.current!.click()}>{module ? "Upload a new version" : "Upload a module"}</Button>}
                <input ref={input} type="file" accept=".js,.mjs,text/javascript" hidden onChange={(e) => (e.target.files?.[0] && void send.act(e.target.files[0]), (e.target.value = ""))} />
                {module && app.may.clear && <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Remove</Button>}
              </div>
            ) : (
              <p className="quiet small">{whyNoRooms(app)}</p>
            )}
            {send.problem && <Wrong>{send.problem.message}</Wrong>}
            {module && <p className="quiet small">Matches that are being played keep the version they started with. The code can't be shown here again, so keep your own copy.</p>}
          </>
        )}
      </Loaded>
      {asked && (
        <Ask sign="delete" title="Remove the module?" yes="Remove the module" busy={remove.busy} problem={remove.problem} onYes={() => remove.act()} onNo={() => (setAsked(false), remove.clear())}>
          <p>New matches ask your webhook again. Without one that judges the moves, no match of these room kinds can start. Matches that are being played keep the module until they end.</p>
        </Ask>
      )}
    </Part>
  );
}

type List = "rooms" | "ladders" | "tournaments";
/** On and off for one line. The line is read again first, because a save writes all of it and the page's copy can be old. Also for tournaments.tsx. */
export function useOnOff(list: List, reload: () => Promise<void>) {
  const { at } = useApp();
  const tell = useTell();
  const [turning, setTurning] = useState<{ key: string; off: boolean }>();
  const act = useAct(async ({ key, title }: { key: string; title: string }, off: boolean, back?: boolean) => {
    setTurning({ key, off });
    const fresh = (await api<Rewards>(`${at}/setup`))[list].find((one) => one.key === key);
    if (!fresh) throw { code: "gone", message: "It isn't there any more. Load the page again." } satisfies Problem;
    const { reads: _, ...line } = fresh;
    await api(`${at}/setup`, { method: "POST", body: { [list]: [{ ...line, off }], check: false } });
    await reload();
    tell(`${title} is ${off ? "off" : "on"}.`, back ? undefined : { label: "Undo", run: () => void act.act({ key, title }, !off, true) });
  });
  /** What stands beside a line: the switch, and what went wrong with it. */
  return (one: { key: string; title: string; off?: boolean }) => {
    const mine = turning?.key === one.key;
    const on = act.busy && mine ? !turning.off : !one.off;
    return {
      turn: <Switch label={on ? "On" : "Off"} checked={on} disabled={act.busy && !mine} onChange={(on) => void act.act(one, !on)} />,
      wrong: act.problem && mine && <Wrong>{act.problem.message}</Wrong>,
    };
  };
}

/** A link to it lands on its line, and lights it. */
export function useNamed(id: string) {
  const place = useLocation();
  const named = place.hash === `#${id}`;
  return { id, ref: named ? (row: HTMLElement | null) => arrive(row, place.key) : undefined, tabIndex: named ? -1 : undefined };
}

function Kinds({ list, now, reload }: { list: RoomKindLine[]; now?: Rooms; reload: () => Promise<void> }) {
  const { app } = useApp();
  const may = mayRooms(app);
  const beside = useOnOff("rooms", reload);
  return (
    <Part sign="room" title="Room kinds" id="kinds">
      {list.length ? (
        <>
          <ul className="holds">{list.map((one) => <Kind key={one.key} one={one} now={now?.kinds[one.key]} beside={may ? beside(one) : undefined} />)}</ul>
          <Need of="rooms" />
          <CheckFirst of="rooms" />
          <p className="quiet small">{list.length} of {ROOMS.kinds} room kinds. A room kind can't be deleted, only turned off. {!may && whyNoRooms(app)}</p>
        </>
      ) : (
        <>
          <p className="quiet">No room kind yet, so no one can play. {!may && whyNoRooms(app)}</p>
          {may && <div><Go to="+new" kind="main" icon="plus">New room kind</Go></div>}
        </>
      )}
    </Part>
  );
}

type Beside = ReturnType<ReturnType<typeof useOnOff>>;
function Kind({ one, now, beside }: { one: RoomKindLine; now?: Rooms["kinds"][string]; beside?: Beside }) {
  return (
    <li {...useNamed(`room-${one.key}`)}>
      <div className="stack tight">
        <h3 className="long">{one.title} <code className="quiet">{one.key}</code></h3>
        <p className="quiet small long"><Words>{one.reads}</Words></p>
        {!beside && one.off && <State is="none" icon="minus-circle">off</State>}
        {!one.off && now && <p className="small">{count(now.running)} being played, {count(now.open)} waiting for players, {count(now.ended_7d)} ended in 7 days</p>}
        {beside?.wrong}
      </div>
      {beside && <div className="row">{beside.turn}<Go to={one.key}>Change<span className="sr"> {one.title}</span></Go></div>}
    </li>
  );
}

/** Whether a turn lasts so long that nobody waits in the game for it, and somebody can be reminded. */
const isLong = ({ away_seconds, moves, turn_seconds, round_seconds, off }: RoomKindLine) => !off && away_seconds === null && ((moves === "together" ? round_seconds : turn_seconds) ?? 0) >= 7200;

/** Whether players leave something behind here that others play against. */
const leavesTeams = ({ stand_ins, off }: RoomKindLine) => !off && !!stand_ins;

/** What players hear of a match over days while the game is closed. The texts are on the page for messages, and here is what is there. */
function TurnMessages({ setup: { messages, templates, rooms } }: { setup: Rewards }) {
  const { app } = useApp();
  const may = app.may.manage && app.status === "live";
  const at = `/app/${app.id}/messages`;
  const text = (of: string) => templates.find((one) => one.on === "room" && one.of === of && !one.off) ?? templates.find((one) => one.on === "room" && one.of === of) ?? (needsOwn("room", of) ? undefined : templates.find((one) => one.on === "room" && one.of === null));
  const line = (of: string, title: string, says: string) => {
    const one = text(of);
    return (
      <li key={of}>
        <div className="stack tight">
          <h3>{title}</h3>
          <p className="quiet small">{says}</p>
          {messages && <State is={one && !one.off ? "good" : "none"} icon={one && !one.off ? undefined : "minus-circle"}>{!one ? "no text yet" : one.off ? "off" : "on"}</State>}
        </div>
        {messages && may && <div className="row"><Go to={one ? `${at}/text/${one.key}` : `${at}/text/+new?on=room&of=${of}`} icon={one ? undefined : "plus"}>{one ? "Change" : "Write the text"}<span className="sr"> {title}</span></Go></div>}
      </li>
    );
  };
  const soon = text("turn_ends");
  const [turns, teams] = [rooms.some(isLong), rooms.some(leavesTeams)];
  return (
    <Part sign="message" title={turns ? "Messages about turns" : "Messages about matches"} id="turns">
      <p className="quiet">In a match over days, players close the game between turns. {turns ? "These texts bring them back." : "This text tells them what happened since."} Messages wait in the inbox, and also ring on a phone if you choose push and the player said yes.</p>
      {!messages && <p>Messages to players are off, so players hear nothing while the game is closed. {may && <Link to={at}>Turn messages on</Link>}</p>}
      <ul className="holds">
        {turns && line("your_turn", "It's their turn", "When a turn begins and the player isn't in the match.")}
        {turns && line("turn_ends", "Their turn ends soon", `${soon ? `${soon.hours_before ?? USUAL.hours_before} hours` : "Some hours"} before the time is over, if they still have to move. You choose how many.`)}
        {teams && line("stand_in", "Someone played against what they left behind", "After such a match. The newest one takes the place of the one before, so there's never a pile of them.")}
      </ul>
    </Part>
  );
}

function Ladders({ list, now, reload }: { list: LadderLine[]; now?: Rooms; reload: () => Promise<void> }) {
  const { app } = useApp();
  const may = mayRooms(app);
  const beside = useOnOff("ladders", reload);
  return (
    <Part sign="ladder" title="Ladders" id="ladders">
      <p className="quiet">A ladder gives each player a rating from their matches. It starts at {count(LADDER.start)}, and beating a stronger player moves it more. A board of your app shows the ratings.</p>
      {list.length > 0 && <ul className="holds">{list.map((one) => <Ladder key={one.key} one={one} steps={now?.ladders.find(({ ladder }) => ladder === one.key)?.steps} beside={may ? beside(one) : undefined} />)}</ul>}
      {may && list.length < ROOMS.ladders && <div><Go to="ladders/+new" icon="plus">New ladder</Go></div>}
      {!may && !list.length && <p className="quiet">No ladder yet.</p>}
    </Part>
  );
}

function Ladder({ one, steps, beside }: { one: LadderLine; steps?: Rooms["ladders"][number]["steps"]; beside?: Beside }) {
  const { app } = useApp();
  const sum = steps?.reduce((all, { players }) => all + players, 0) ?? 0;
  const top = Math.max(1, ...(steps ?? []).map(({ players }) => players));
  return (
    <li {...useNamed(`ladder-${one.key}`)}>
      <div className="stack tight">
        <h3 className="long">{one.title} <code className="quiet">{one.key}</code></h3>
        <p className="quiet small long"><Words>{one.reads}</Words> <Link to={`/app/${app.id}/boards/${one.board}`}>Open the board</Link></p>
        {!beside && one.off && <State is="none" icon="minus-circle">off</State>}
        {beside?.wrong}
        {steps &&
          (sum ? (
            <details className="spread">
              <summary>Ratings of {people(sum)}</summary>
              <table className="table shares">
                <caption className="sr">How many players have which rating on {one.title}</caption>
                <thead>
                  <tr>
                    <th scope="col">Rating</th>
                    <th scope="col"><span className="sr">As a bar</span></th>
                    <th scope="col" className="n">Players</th>
                  </tr>
                </thead>
                <tbody>
                  {steps.map(({ from, players }) => (
                    <tr key={from}>
                      <td data-name="Rating" className="mono">{count(from)} to {count(from + 99)}</td>
                      <td aria-hidden="true"><Meter at={players / top} /></td>
                      <td data-name="Players" className="n">{count(players)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : (
            <p className="small quiet">No one has a rating yet.</p>
          ))}
      </div>
      {beside && <div className="row">{beside.turn}<Go to={`ladders/${one.key}`}>Change<span className="sr"> {one.title}</span></Go></div>}
    </li>
  );
}

/* ---- The matches ---- */

const STATE: Record<RoomState, { label: string; none: string; is: "good" | "wait" | "none" }> = {
  waits: { label: "Need a result", none: "Nothing is waiting for a result.", is: "wait" },
  running: { label: "Being played", none: "No match is being played now.", is: "good" },
  open: { label: "Waiting for players", none: "No room waits for players now.", is: "none" },
  over: { label: "Ended", none: "No match ended in the last 7 days.", is: "none" },
};
const isState = (text: string | null): text is RoomState => !!text && text in STATE;

function Matches({ titles, waits }: { titles: Record<string, string>; waits?: number }) {
  const [query, setQuery] = useSearchParams();
  const asked = query.get("state");
  const state = isState(asked) ? asked : "waits";
  return (
    <Part sign="event" title="Matches" id="matches">
      <Pick label="Which matches" hideLabel value={state} onChange={(to) => setQuery(to === "waits" ? {} : { state: to }, { replace: true, preventScrollReset: true })} options={(Object.keys(STATE) as RoomState[]).map((value) => ({ value, label: STATE[value].label }))} />
      {state === "waits" && <p className="quiet small">{waits ? `Your server should answer these with the result. If it's down, an owner or an admin can do it here. After ${ROOMS.record.days} days without an answer, a match doesn't count.` : "Only matches where your server gives the result at the end wait here."}</p>}
      <MatchList key={state} state={state} titles={titles} />
    </Part>
  );
}

function MatchList({ state, titles }: { state: RoomState; titles: Record<string, string> }) {
  const { at } = useApp();
  const pages = usePaged<RoomList, RoomLine>((from) => `${at}/rooms?${new URLSearchParams({ state, ...(from && { from }) })}`, ({ list }) => list, ({ room }) => room);
  return (
    <Loaded from={pages.first} height="8rem">
      {(data) => {
        const list = pages.list(data);
        if (!list.length) return <p className="quiet">{STATE[state].none}</p>;
        return (
          <>
            <ul className="holds" ref={pages.rows}>
              {list.map(({ room, kind, ref, made_at }) => (
                <li key={room}>
                  <div className="stack tight">
                    <b className="long">{titles[kind] ?? "A kind that is gone"}</b>
                    <p className="quiet small">Made <When time={made_at} />{ref && <>, your reference <code className="long">{ref}</code></>}</p>
                  </div>
                  <Go to={`match/${room}`}>Open<span className="sr"> the match of {titles[kind]}, made {made_at.slice(0, 16).replace("T", " ")}</span></Go>
                </li>
              ))}
            </ul>
            {list.length > 1 && <p className="quiet small">These aren't sorted by time.</p>}
            {pages.foot(data)}
          </>
        );
      }}
    </Loaded>
  );
}

/* ---- One match ---- */

/** Why it ended, for a person. The names are those of worker/live-room/referee.ts. */
const WHY: Record<string, string> = {
  result: "The match was played to the end.",
  walkover: "The others left, so whoever stayed won.",
  disputed: "The games didn't agree on a result.",
  stopped: "A player left, and this room kind ends a match then.",
  empty: "Everyone left.",
  too_long: "It took too long, so we ended it.",
  closed: "It was closed, by a person, by your server or together with the app.",
  limit: "A spending limit was reached.",
  server: "The match is over. Your server decides the result.",
  void: "Your server or a person in your studio said that it doesn't count.",
  rules_failed: "Your own rules judge the moves here. No answer came or it didn't fit, so we ended the match.",
};
type Read = Omit<RoomPage, "next"> & { next: string | null }; // The number of a line. It goes into the next address as it is.
type Line = NonNullable<RoomPage["lines"]>[number];

export function MatchPage() {
  const { room } = useParams();
  const { app, at } = useApp();
  const tell = useTell();
  const kinds = useData<Rewards>(`${at}/setup`).data?.rooms; // For the title of its kind. Without it the key stands there.
  const pages = usePaged<Read, Line, HTMLTableSectionElement>((from) => `${at}/rooms/${encodeURIComponent(room!)}${from ? `?from=${from}` : ""}`, ({ lines }) => lines ?? [], ({ n }) => n);
  const [asked, setAsked] = useState(false);
  const close = useAct(async () => {
    await api(`${at}/rooms/${encodeURIComponent(room!)}/close`, { method: "POST", body: {} });
    await pages.first.reload();
    setAsked(false);
    tell("The match is closed, and its record is deleted.");
  });
  const back = <Go to={`/app/${app.id}/rooms`} icon="arrow-left">Rooms</Go>;
  if (pages.first.problem?.code === "no_room" || pages.first.problem?.code === "bad_request")
    return (
      <Page title="No match here" action={back}>
        <p className="quiet">A match leaves this list {ROOMS.record.days} days after it ended.</p>
      </Page>
    );
  return (
    <Page title="Match" action={back}>
      <Loaded from={pages.first} height="24rem">
        {(data) => {
          const { kind, state, ref, ranked, made_at, seats, outcome } = data;
          const over = state === "over";
          const lines = pages.list(data);
          return (
            <>
              <Part sign="room" title="About this match" side={<State is={STATE[state].is}>{over ? "ended" : STATE[state].label.toLowerCase()}</State>}>
                <dl className="facts small-facts">
                  <div><dt>Room kind</dt>{kinds?.some(({ key }) => key === kind) ? <dd>{kinds.find(({ key }) => key === kind)!.title}</dd> : <dd className="mono">{kind || "gone"}</dd>}</div>
                  <div><dt>Made</dt><dd><When time={made_at} /></dd></div>
                  <div><dt>Moves ratings</dt><dd>{ranked ? "yes" : "no"}</dd></div>
                  {ref && <div><dt>Your reference</dt><dd className="mono long">{ref}</dd></div>}
                </dl>
                <Id what="room id">{data.room}</Id>
                {!over && <div><Button icon="arrows-clockwise" onClick={() => void pages.first.reload()}>Read it again</Button></div>}
              </Part>
              <Part sign="players" title={outcome ? "Result" : "Players"}>
                {outcome && <p>{WHY[outcome.why] ?? "It ended."} {over && (outcome.counts ? "The result counts." : "It doesn't count.")}{outcome.why === "rules_failed" && <> <WhatFailed /></>}</p>}
                {seats.length ? <Seats page={data} /> : <p className="quiet">No one has a seat.</p>}
              </Part>
              {state === "waits" && (app.may.manage && app.status === "live" ? <Decide key={seats.length} page={data} room={room!} reload={pages.first.reload} /> : <p className="quiet">{app.status === "live" ? `An owner or an admin of ${app.workspace.name} can give the result.` : "This app takes no change now."}</p>)}
              {data.lines ? (
                <Part sign="audit" title="Record">
                  <p className="quiet">Everything that happened, in order. An ended match keeps it for {ROOMS.record.hours} hours, and one that waits for a result for up to {ROOMS.record.days} days. A move is as the game sent it, so don't trust it blindly.</p>
                  {lines.length ? <Record lines={lines} rows={pages.rows} /> : <p className="quiet">There's no record. No one has connected yet, or it's deleted.</p>}
                  {pages.foot(data)}
                </Part>
              ) : (
                <p className="quiet">Only an owner or an admin can read the moves of a match.</p>
              )}
              {app.may.clear && (!over || lines.length > 0) && <div><Button kind="danger" icon={SIGN.stop} onClick={() => setAsked(true)}>{over ? "Delete the record" : "Close the match"}</Button></div>}
              {asked && (
                <Ask title={over ? "Delete the record?" : "Close this match?"} yes={over ? "Delete the record" : "Close the match"} busy={close.busy} problem={close.problem} onYes={close.act} onNo={() => (setAsked(false), close.clear())}>
                  <p>{over ? "This keeps the result and the ratings. The moves are deleted now, and you can't get them back." : "It ends for everyone in it, doesn't count, and its moves are deleted. You can't undo it."}</p>
                </Ask>
              )}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

function Seats({ page: { seats, stand_in: left, outcome } }: { page: Pick<RoomPage, "seats" | "stand_in" | "outcome"> }) {
  const { app } = useApp();
  const scored = !!outcome?.result?.some(({ score }) => score !== undefined);
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col" className="n">Seat</th>
          <th scope="col">Player</th>
          {outcome?.result && <th scope="col">Place</th>}
          {scored && <th scope="col" className="n">Score</th>}
          {outcome?.ratings && <th scope="col" className="n">Rating</th>}
        </tr>
      </thead>
      <tbody>
        {[...seats, ...(left ? [left] : [])].map(({ seat, player }) => {
          const line = outcome?.result?.find((one) => one.seat === seat);
          const rating = outcome?.ratings?.find((one) => one.seat === seat);
          return (
            <tr key={seat}>
              <td data-name="Seat" className="n">{seat}</td>
              <td data-name="Player">
                {player !== null && <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(player)}`}>{player}</Link>}
                {left?.seat === seat && <span className="quiet small">{player !== null ? " left this behind" : left.house !== null ? `Your opponent ${left.house}` : "What a player left behind, and took back since"}</span>}
              </td>
              {outcome?.result && <td data-name="Place">{line ? nth(line.place) : <span className="quiet">none</span>}</td>}
              {scored && <td data-name="Score" className="n">{line?.score === undefined ? "" : count(line.score)}</td>}
              {outcome?.ratings && <td data-name="Rating" className="n">{rating ? <span>{count(rating.rating)} <span className="quiet">({rating.change > 0 ? "+" : ""}{count(rating.change)})</span></span> : <span className="quiet">same</span>}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** A person answers in the place of the server. The first answer stands, so it asks before it sends one. */
function Decide({ page: { seats, outcome, ranked }, room, reload }: { page: Pick<RoomPage, "seats" | "outcome" | "ranked">; room: string; reload: () => Promise<void> }) {
  const { at } = useApp();
  const tell = useTell();
  const said = outcome?.result ?? [];
  // The seat of a player who was deleted since has to be in it too, and only the refusal of the server knows that.
  const [named, setNamed] = useState(() => seats.map(({ seat }) => seat));
  const [places, setPlaces] = useState<Record<number, string>>(() => Object.fromEntries(said.map(({ seat, place }) => [seat, String(place)])));
  const [asked, setAsked] = useState<"result" | "void">();
  const wrong = named.some((seat) => wrongNumber(places[seat] ?? "", 1, named.length));
  const save = useAct(async (what: "result" | "void") => {
    const result = named.map((seat) => {
      const score = said.find((one) => one.seat === seat)?.score;
      return { seat, place: Number(places[seat]), ...(score !== undefined && { score }) };
    });
    try {
      const answer = await api<{ duplicate: boolean }>(`${at}/rooms/${encodeURIComponent(room)}/result`, { method: "POST", body: what === "void" ? { void: true } : { result } });
      await reload();
      tell(answer.duplicate ? "Someone gave a result before you, and that one counts." : what === "void" ? "The match doesn't count." : "The result counts.");
    } catch (problem) {
      if (isProblem(problem) && problem.code === "result_missing_seat" && Array.isArray(problem.seats)) setNamed(problem.seats as number[]);
      throw problem;
    } finally {
      setAsked(undefined); // What went wrong is about a field, so it stands beside the form.
    }
  });
  const submit = (e: FormEvent) => (e.preventDefault(), !wrong && setAsked("result"));
  const playerOf = (seat: number) => seats.find((one) => one.seat === seat)?.player ?? "a deleted player";
  return (
    <Part sign="waiting" title="Give the result">
      <form className="stack" onSubmit={submit}>
        <p className="quiet">Write each player's place. Two players with the same place are a tie.{said.length > 0 && " The places are filled in as the games reported them, and a changed game can report anything."}</p>
        {named.map((seat) => <Num key={seat} label={`Place of ${playerOf(seat)}, seat ${seat}`} least={1} most={named.length} value={places[seat] ?? ""} onChange={(to) => (save.clear(), setPlaces((old) => ({ ...old, [seat]: to })))} />)}
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <div className="row">
          <Button type="submit" kind="main" disabled={wrong}>Save the result</Button>
          <Button onClick={() => setAsked("void")}>It doesn't count</Button>
        </div>
      </form>
      {asked && (
        <Ask title={asked === "void" ? "Leave this match uncounted?" : "Save this result?"} yes={asked === "void" ? "It doesn't count" : "Save the result"} calm busy={save.busy} onYes={() => save.act(asked)} onNo={() => setAsked(undefined)}>
          <p className="long">{asked === "void" ? "No place, rating or action comes from it." : `${listed(named.map((seat) => `${playerOf(seat)} in ${nth(Number(places[seat]))} place`))}.${ranked ? " It moves their ratings." : ""}`} You can't change it later.</p>
        </Ask>
      )}
    </Part>
  );
}

const DID: Record<string, string> = {
  joined: "connected", back: "came back", away: "lost the connection", left: "left", gone: "is out", ready: "said if they're ready", round: "a round begins", turn: "the turn changed", move: "a move", missed: "missed the clock",
  shown: "the moves are shown", done: "finished the round", reported: "their game reported", over: "all rounds are played", ended: "the match ended", again: "wants to play again", private: "a private message of your server", computers: "computers take seats",
};
/** Lines of the room as it kept them. What a game or the server put in one is shown as it is. */
const Record = ({ lines, rows }: { lines: Line[]; rows: React.RefObject<HTMLTableSectionElement | null> }) => (
  <table className="table record">
    <thead>
      <tr>
        <th scope="col">Time</th>
        <th scope="col">Seat</th>
        <th scope="col">What</th>
        <th scope="col">Data</th>
      </tr>
    </thead>
    <tbody ref={rows}>
      {lines.map(({ n, at, type, seat, only, ...more }) => (
        <tr key={n}>
          <td data-name="Time" className="mono small">{new Date(at).toISOString().slice(11, 23)}</td>
          <td data-name="Seat" className="mono">{seat ?? only ?? <span className="quiet">all</span>}</td>
          <td data-name="What">{DID[type] ?? type}</td>
          <td data-name="Data">{Object.keys(more).length > 0 && <code className="long">{JSON.stringify(more)}</code>}</td>
        </tr>
      ))}
    </tbody>
  </table>
);
