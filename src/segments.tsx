import { type FormEvent, Fragment, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { PlayerList, PlayersFound, Rewards, SavedRewards, SegmentLine, Segments } from "../worker/contract";
import { partsOf } from "../worker/listing-words";
import type { SignedInBy } from "../worker/schemas";
import { MOST_SEGMENTS } from "../worker/numbers";
import { Words, useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { ExportButton } from "./copies";
import { Rules } from "./boards";
import { Beside, Lines, MADE_UP, Seek, lookFor, playersAt } from "./players";
import { Need } from "./privacy";
import { useNames } from "./reward-kit";
import { Conditions, complete, unwritten } from "./rule-form";
import { Gone, SaveRow as MakeRow, SignedInPick, SourcePick, arrive, sourceName, usePaged, useSources, useWays, wanted } from "./shared";
import { type When as Condition, fromCondition, namesOfPlayer, toCondition } from "./setup-form";
import { SaveRow, useUnsaved } from "./unsaved";
import { Button, Empty, Fold, Go, Loaded, Page, Sign, State, When, Wrong, count } from "./ui";

/* Player segments: groups of players by a condition. Everybody in the studio sees how many are in one. Who they are is for whoever may take data out. */


export function SegmentList() {
  const { app, at } = useApp();
  const live = app.status === "live";
  const makes = app.may.boards && live;
  const list = useData<Segments>(`${at}/segments`);
  const setup = useData<Rewards>(`${at}/setup`).data;
  const recount = useAct(async () => {
    await api(`${at}/segments/count`, { method: "POST", body: {} });
    await list.reload();
  }, () => "The sizes are up to date.");
  const made = list.data?.segments ?? [];
  return (
    <Page
      title="Player segments"
      about="Named groups of players, such as everyone who was away for 14 days. A rule, a value of live config or a news post can then be for that group only. Boards can't be ranked by one."
      action={makes && made.length > 0 && made.length < MOST_SEGMENTS && <Go to="+new" kind="main" icon="plus">New segment</Go>}
    >
      <Beside now="segments">
        <Loaded from={list} height="18rem">
          {({ segments }) =>
            segments.length ? (
              <div className="stack wide">
                <ul className="holds">{segments.map((one) => <Line key={one.segment} one={one} change={makes} setup={setup} />)}</ul>
                {makes && segments.some(({ off }) => !off) && (
                  <div className="stack tight">
                    <div><Button icon="arrows-clockwise" {...recount.button} onClick={recount.act}>Update the sizes</Button></div>
                    {recount.problem && <Wrong>{recount.problem.message}</Wrong>}
                    <p className="quiet small">Only the sizes wait for this button. Rules and live config always check each player as they are now. Counting reads every player, which uses some of your Cloudflare plan, so a size from the last hour stays.</p>
                  </div>
                )}
                <Need of="segments" />
                <p className="quiet small">
                  {segments.length} of {MOST_SEGMENTS} segments.
                  {segments.length >= MOST_SEGMENTS && makes && " A segment cannot be removed. Turn one off, or change one that you no longer need."}
                  {!makes && ` ${app.may.boards ? "This app takes no change now." : `A member, an admin or an owner of ${app.workspace.name} can change and count them.`}`}
                </p>
              </div>
            ) : (
              <Empty sign="players" title="No segment yet">
                <p className="quiet">A segment is a named group, such as everyone with more than 100 coins who was away for 14 days. A rule can then give them a welcome back.</p>
                <Need of="segments" />
                {makes ? <div><Go to="+new" kind="main" icon="plus">New segment</Go></div> : <p className="quiet">{app.may.boards ? "This app takes no change now." : `A member, an admin or an owner of ${app.workspace.name} can make one.`}</p>}
              </Empty>
            )
          }
        </Loaded>
      </Beside>
    </Page>
  );
}

function Size({ of: { size, players, counted_at } }: { of: Pick<Segments["segments"][number], "size" | "players" | "counted_at"> }) {
  const { app } = useApp();
  if (size === null) return <p className="quiet">Size not counted yet</p>;
  return (
    <p>
      <b className="mono">{count(size)}</b> of {count(players ?? size)} {players === 1 ? "player" : "players"}, <span className="quiet">counted <When time={counted_at} ahead={app.ahead} /></span>
    </p>
  );
}

/** The rules and the values of live config that name a segment. News and tournaments can name one too, and `setup` has neither. */
function UsedBy({ segment, setup }: { segment: string; setup: Rewards }) {
  const { app } = useApp();
  const rules = setup.rules.filter(({ off, when }) => !off && JSON.stringify(when).includes(`"segment.${segment}"`)); // A side of a condition is the only place for that text.
  const values = setup.config.filter((one) => one.for?.some((other) => other.segment === segment));
  const uses = [
    ...rules.map(({ key, title }) => ({ kind: "rule", name: title, to: `/app/${app.id}/rewards/rules#rules-${key}` })),
    ...values.map(({ key }) => ({ kind: "value", name: key, to: `/app/${app.id}/config#config-${key}` })),
  ];
  if (!uses.length) return <p className="quiet small">No rule or live config value uses it yet.</p>;
  return (
    <p className="quiet small long">
      Used by {uses.map(({ kind, name, to }, i) => <Fragment key={to}>{i > 0 && (i === uses.length - 1 ? " and " : ", ")}the {kind} <Link to={to}>{name}</Link></Fragment>)}.
    </p>
  );
}

function Line({ one: { segment, title, reads, off, size, players, counted_at }, change, setup }: { one: Segments["segments"][number]; change: boolean; setup?: Rewards }) {
  const { app, at } = useApp();
  const place = useLocation();
  const named = place.hash === `#segment-${segment}`;
  return (
    <li id={`segment-${segment}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
      <div className="stack tight">
        <h3 className="long">{title}</h3>
        <p className="quiet small long"><Words>{reads}</Words></p>
        {off ? (
          <State is="none" icon="minus-circle">off</State>
        ) : <Size of={{ size, players, counted_at }} />}
        {setup && <UsedBy segment={segment} setup={setup} />}
      </div>
      <div className="row">
        {app.may.clear && !off && <Go to={`${segment}/players`} icon="users">Players<span className="sr"> in {title}</span></Go>}
        {change && <Go to={segment}>Change<span className="sr"> {title}</span></Go>}
        {app.may.clear && !off && (
          <ExportButton href={`${at}/segments/${segment}/csv`}>
            Player ids<span className="sr"> in {title}, as a CSV file</span>
          </ExportButton>
        )}
      </div>
    </li>
  );
}

const None = ({ text }: { text: string }) => <Gone title="Player segments" text={text} to={`/app/${useApp().app.id}/players/segments`} label="See the segments" />;

/** Who is in one now: the lines of the Players page, and its search. */
export function SegmentPlayers() {
  const { key } = useParams();
  const { app, at } = useApp();
  const list = useData<Segments>(app.may.clear ? `${at}/segments` : null);
  if (!app.may.clear) return <None text={`Only an owner or an admin of ${app.workspace.name} can see who is in a segment.`} />;
  return (
    <Loaded from={list} height="60vh">
      {({ segments }) => {
        const one = segments.find(({ segment }) => segment === key);
        if (!one) return <None text="This app has no segment with that key." />;
        if (one.off) return <None text="This segment is off, so nobody is in it." />;
        return <Members key={key} one={one} />;
      }}
    </Loaded>
  );
}

function Members({ one }: { one: Segments["segments"][number] }) {
  const { app, at } = useApp();
  const path = `${at}/segments/${one.segment}`;
  const [source, setSource] = useState("");
  const [by, setBy] = useState<SignedInBy | "">("");
  const pages = usePaged((from) => playersAt(`${path}/players`, { source, signed_in: by, from }), ({ players }: PlayerList) => players, ({ player }) => player);
  const sources = useSources(pages.first.data);
  const ways = useWays(pages.first.data);
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<PlayersFound>();
  const box = useRef<HTMLFormElement>(null);
  const find = useAct(async (text: string) => setFound((await lookFor(`${path}/find`, text)) as PlayersFound), null); // This search has no answer for one player alone.
  const type = (next: string) => (setTyped(next), setFound(undefined), find.clear()); // Once the person types on, the answer is about another text.
  return (
    <Page
      logo={<Sign of="players" />}
      title={one.title}
      about={<Words>{one.reads}</Words>}
      action={<Go to={`/app/${app.id}/players/segments#segment-${one.segment}`} icon="arrow-left">Player segments</Go>}
    >
      <div className="stack wide">
        <Size of={one} />
        <Seek ref={box} text={typed} onType={type} onFind={find.act} doing={find.button} readOnly={find.busy} />
        {find.problem && <Wrong>{find.problem.message}</Wrong>}
        {found ? (
          <div className="stack">
            <p className="quiet" role="status">
              {found.more ? "More than 50 players of this app fit, so this list can miss some. Type more letters."
              : !found.players.length ? `Nobody in this segment has a name or an ID that starts like this. ${MADE_UP}`
              : found.players.length === 1 ? "One player in this segment fits."
              : `${count(found.players.length)} players in this segment fit.`}
            </p>
            <Lines list={found.players} />
            <div><Button onClick={() => (type(""), box.current!.querySelector("input")!.focus())}>Show everyone</Button></div>
          </div>
        ) : (
          <>
            <div className="p-filters">
              <SignedInPick ways={ways} value={by} onChange={setBy} />
              <SourcePick sources={sources} least={2} value={source} onChange={setSource} />
            </div>
            <Loaded from={pages.first} height="18rem">
              {(data) => {
                const players = pages.list(data);
                return (
                  <div className="stack">
                    {!players.length && <p className="quiet" role="status">{pages.from(data) ? "Nobody yet among the newest players. Press Show more to look at older ones." : by ? `This segment has no player ${wanted(by, source)}.` : source ? `Nobody in this segment has played on ${sourceName(partsOf(source))}.` : "Nobody is in this segment now."}</p>}
                    <Lines list={players} rows={pages.rows} />
                    {pages.foot(data)}
                    <Fold title="Who is in this list"><p className="quiet small">The newest players come first. This list is worked out when you open it, so it can differ from the last count. Players who said no to segments aren't in it.</p></Fold>
                  </div>
                );
              }}
            </Loaded>
          </>
        )}
      </div>
    </Page>
  );
}

export function EditSegment() {
  const { key } = useParams();
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  if (!app.may.boards) return <None text={`Your role in ${app.workspace.name} does not allow you to change a segment. Ask its owner or an admin.`} />;
  if (app.status !== "live") return <None text="This app takes no change now." />;
  return (
    <Loaded from={setup} height="60vh">
      {(data) => {
        const old = data.segments.find((one) => one.key === key);
        if (key && !old) return <None text="This app has no segment with that key." />;
        if (!key && data.segments.length >= MOST_SEGMENTS) return <None text={`An app can have ${MOST_SEGMENTS} segments. Change one that you no longer need.`} />;
        return <Form key={key ?? ""} old={old} data={data} />;
      }}
    </Loaded>
  );
}

function Form({ old, data }: { old?: SegmentLine; data: Rewards }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const names = useNames(data.segments, old, "Only your studio sees it.", "Nobody is in it then. A rule sees 0 for every player, and live config gives them the usual value.");
  // Null: a condition that came over the API, deeper than this form shows.
  const [shape] = useState(() => fromCondition(old?.when ?? null));
  const [when, setWhen] = useState<Condition>(old && shape ? shape : { any: false, rows: [{ left: "", op: ">=", right: "" }] });
  const sides = namesOfPlayer(data);
  const says = shape ? (when.rows.length && when.rows.every((row) => complete(row, sides)) ? toCondition(when) : null) : old!.when;
  const item = names.ok && !names.taken && says ? { key: names.key, title: names.title, off: names.off, when: says } : null;
  const same = !!old && !!item && item.title === old.title && item.off === !!old.off && JSON.stringify(item.when) === JSON.stringify(shape ? toCondition(shape) : old.when);
  const lacks = item ? "" : names.taken ? "Write another key." : names.needs || (!when.rows.length ? "Add a condition." : when.rows.some(unwritten) ? "Write both sides of the condition." : "One field is not right yet.");
  // The server explains it, so that this page and the engine cannot disagree.
  const { said, wrong } = useCheck<SavedRewards>(`${at}/setup`, item && !same ? JSON.stringify({ segments: [item], check: true }) : "");
  const refused = item && !same ? wrong : undefined;
  const reads = (item && !same ? said?.segments?.[0]?.reads : undefined) ?? old?.reads;
  const back = `/app/${app.id}/players/segments`;
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { segments: [item], check: false } });
    go(`${back}#segment-${item!.key}`);
  }, () => (old ? `The changes to ${item!.title} are saved.` : `${item!.title} is ready and works from now on. Update the sizes to see how many players are in it.`));
  useUnsaved(!old && (!!names.title || when.rows.some((row) => !unwritten(row))));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (item && !same && !refused) save.act();
  };
  return (
    <Page logo={<Sign of="players" />} title={old ? `Change ${old.title}` : "New segment"} action={old && <Go to={back} icon="arrow-left">Player segments</Go>}>
      <form className="sheet under-form" onSubmit={submit}>
        <div className="stack wide">
          <Need of="segments" />
          {names.fields}
          {shape ? (
            <fieldset className="field">
              <legend>Who is in it</legend>
              <Conditions when={when} onChange={setWhen} names={sides} hint="A side of a condition is a whole number or a name, such as player.days_away or streak.daily. A number that a team or all players share cannot be used." />
            </fieldset>
          ) : (
            <p className="quiet">The condition of this segment came over the API, and goes deeper than this form. You can change its title here, and turn it off and on. To change the condition, save it again over the API.</p>
          )}
          <p className="quiet small">Do not make a segment that stands for a player's health, religion, politics, sex life or age.</p>
          {names.onOff}
        </div>
        <aside className="reads">
          <h2>Who is in this segment</h2>
          <div aria-live="polite">{refused ? <Wrong>{refused}</Wrong> : reads ? <Rules reads={reads} /> : <p className="quiet">{lacks} Then you read here who is in it.</p>}</div>
          {reads && !refused && lacks && <p role="status">{lacks}</p>}
          {old && item && !same && <p className="quiet small">A change forgets the size, so update the sizes after it.</p>}
          {old && save.problem && <Wrong>{save.problem.message}</Wrong>}
          {old ? <SaveRow dirty={!same} {...save.button} disabled={!item || !!refused}>Save the segment</SaveRow> : <MakeRow save={save} disabled={!item || !!refused} back={back}>Make the segment</MakeRow>}
        </aside>
      </form>
    </Page>
  );
}
