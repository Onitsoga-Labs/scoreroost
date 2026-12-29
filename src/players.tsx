import { type ReactNode, type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { DAY, dateOf } from "../worker/app-object/day";
import { formatScore, nth } from "../worker/app-object/format";
import { birdName } from "../worker/bird-name";
import type { BoardLine, EventLine, Found, NameDecided, NameKept, PlayerInfo, PlayerLine, PlayerList, RefusedNames, RemovedMade, ReportedNames, Rewards, PlayersFound } from "../worker/contract";
import { EMPTY_MADE_DAYS } from "../worker/end-dates";
import { partsOf } from "../worker/listing-words";
import { MOST_PLAYERS, idForm } from "../worker/numbers";
import { Words, short, useApp, why } from "./app";
import { api, download, isProblem, useAct, useData } from "./api";
import { useHashId } from "./boards";
import { Did, FROM_SERVER, MOST_KEPT, codesOf, fixOf, kindsOf, sentByGame, sinceMidnight, testDay } from "./events";
import { NamesCheck } from "./checks";
import { StoppedCreations } from "./creations";
import { MessagesOf } from "./feedback";
import { PurchasesOf } from "./purchases";
import { SECRET_REFUSED } from "./find";
import { CodesOf } from "./gift-codes";
import { ItemsOf } from "./items";
import { gapOf, shares } from "./places";
import { type Entry, goesToo, lasting, listAt, momentIn, periodWords, splitEntries, teamAt, toMinute, windowWords } from "./player-place";
import { TestsOf } from "./player-tests";
import { EndSecrets, Hide, MoveCode, Progress, Restrict, useUndone } from "./progress";
import type { Provider, SignedInBy, Way } from "../worker/schemas";
import { SIGN, type Thing } from "./signs";
import { RatingsOf } from "./ratings";
import { TournamentsOf } from "./tournaments";
import { useApps } from "./shell";
import { OWN_LOGIN, SignedIn, SignedInPick, SourcePick, WAYS, sourceName, usePaged, usePost, useSources, useWays, wanted as peopleIn } from "./shared";
import { SocialOf } from "./social";
import { useOtherApps } from "./studio";
import { tell } from "./tell";
import { Ask, Button, Code, Empty, Field, Fold, Icon, Id, Loaded, Named, Page, Part, Pick, Signed, Stage, State, Switch, Trouble, ViewLinks, When, Wire, Wrong, count, inKb, focusIt, goTo } from "./ui";
import type { View } from "./views";
import "./player.css";

const WHO: View[] = [
  { at: "", label: "Players", sign: "players", also: "" },
  { at: "teams", label: "Teams", sign: "team", also: "" },
  { at: "segments", label: "Segments", sign: "limit", also: "" },
];
/** The three lists of people: all players, the teams and the segments. Teams are there only where a board counts for them. */
export function Beside({ now, children }: { now: "" | "teams" | "segments"; children: ReactNode }) {
  const { app } = useApp();
  const base = `/app/${app.id}/players`;
  return (
    <div className="viewed">
      <ViewLinks label="Players, teams and segments" views={WHO.filter(({ at }) => at !== "teams" || now === at || app.boards.some(({ teams }) => teams))} now={now} to={(at) => (at ? `${base}/${at}` : base)} />
      <div className="view">{children}</div>
    </div>
  );
}

const NAME = /^[^@.:/\r\n]{1,40}$/u; // As the server takes it.
const ID = idForm(128);
const NOBODY: PlayersFound = { players: [], more: false };
/** Looks for a text as a name and as an ID at once. Who has exactly this ID is the answer alone. */
export async function lookFor(path: string, text: string): Promise<PlayerInfo | PlayersFound> {
  const ask = (body: object) =>
    api<PlayerInfo | PlayersFound>(path, { method: "POST", body }).catch((problem) => {
      if (isProblem(problem) && problem.code === "no_player") return NOBODY;
      throw problem;
    });
  const [byId, byName] = await Promise.all([ID.test(text) ? ask({ player: text }) : NOBODY, NAME.test(text) ? ask({ name: text }) : NOBODY]);
  if (!("players" in byId) || byId.old_id) return byId;
  const { players, more } = byName as PlayersFound;
  return { players: [...players, ...byId.players.filter(({ player }) => !players.some((one) => one.player === player))], more: more || byId.more };
}
/** The one search for players. `doing`: what its button shows while it runs. */
export const Seek = ({ text, onType, onFind, doing, readOnly, ref }: { ref?: Ref<HTMLFormElement>; text: string; onType: (text: string) => void; onFind: (text: string) => void; doing?: object; readOnly?: boolean }) => (
  <form ref={ref} className="ask p-seek" onSubmit={(e) => (e.preventDefault(), text.trim() && onFind(text.trim()))}>
    <Field label="Find a player" hint="By name or player ID. The start is enough. In an ID, capital letters count." value={text} onChange={onType} readOnly={readOnly} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" />
    <Button type="submit" icon="magnifying-glass" {...doing} disabled={!text.trim()}>Find</Button>
  </form>
);

/** All players, or the one whose id stands after the # of the address, which a browser never sends. */
export function Players() {
  const { app, at } = useApp();
  const go = useNavigate();
  const { id: asked, refused, refuse } = useHashId();
  const [query] = useSearchParams();
  const played = query.has("played"); // From the number on the home page: the list is what the person came for.
  const moved = useLocation().state?.view; // From Teams or Segments, where the keyboard stays on the link.
  const [typed, setTyped] = useState(asked);
  const [turn, setTurn] = useState(0);
  const [named, setNamed] = useState<PlayersFound & { of: string }>(); // What the last search found. It stays under a player that was opened from it, so the way back leads to it.
  // A deleted player whom the other games can have too. It stays until the next search, because the developer has something left to do.
  const [also, setAlso] = useState<Gone>();
  const box = useRef<HTMLFormElement>(null);
  const focus = () => box.current!.querySelector("input")!.focus({ preventScroll: true });
  useEffect(() => setTyped(asked || (named?.of ?? "")), [asked]);
  useEffect(() => void (asked || also || named || played || moved || query.has("made") || focus()), [asked]);
  const open = (player: string) => {
    if (player === asked) setTurn(turn + 1); // The same address again, so nothing else would start the search.
    else go(`#${encodeURIComponent(player)}`);
  };
  const find = useAct(async (text: string) => {
    setAlso(undefined);
    setNamed(undefined);
    const said = await lookFor(`${at}/players/find`, text);
    if (!("players" in said)) return open(said.player);
    // Only the whole name opens its player. A beginning can be somebody else's, even if it fits only one.
    const [one] = said.players;
    if (said.players.length === 1 && [one!.name, `${one!.name}#${one!.tag}`].some((name) => name?.toLowerCase() === text.toLowerCase())) return open(one!.player);
    setNamed({ ...said, of: text });
    if (asked) go("#");
  }, null);
  const type = (next: string) => {
    find.clear();
    setTyped(refuse(next) ? "" : next);
    if (!asked) setNamed(undefined); // The answer was about another text.
  };
  const seek = <Seek ref={box} text={typed} onType={type} onFind={find.act} doing={find.button} readOnly={find.busy} />;
  const problems = (
    <>
      {find.problem && <Wrong>{find.problem.message}</Wrong>}
      {refused && <Wrong>{SECRET_REFUSED}</Wrong>}
    </>
  );
  if (asked)
    return (
      <Page title="Player" action={<Button icon="arrow-left" onClick={() => go("#")}>{named ? "What you found" : "All players"}</Button>}>
        {seek}
        {problems}
        {/* Each search is a new one, so that a late answer cannot show one player under the id of another. */}
        <Player key={`${turn} ${asked}`} id={asked} onAlso={setAlso} onGone={() => setNamed(undefined)} />
      </Page>
    );
  return (
    <Page title="Players" about="Everyone who plays your game. Open one to see their scores, or to help them.">
      <Beside now="">
        {!played && <Reported />}
        {!played && <Refused key={app.reported} />} {/* A name that was refused just above is in it at once. */}
        {also && (
          <div className="note warn" ref={focusIt} tabIndex={-1}>
            <Icon name="warning-circle" />
            <Elsewhere of={also} />
          </div>
        )}
        <div className="stack">
          {seek}
          {problems}
        </div>
        {named ? (
          <Part sign="players" title={`Players for “${named.of}”`}>
            <p className="quiet" role="status">{foundWords(named)}</p>
            <Lines list={named.players} />
            <div><Button onClick={() => (type(""), focus())}>Show everyone</Button></div>
          </Part>
        ) : (
          <>
            <Newest typed={typed.trim()} />
            <NamesCheck />
            {app.may.clear && <MadeByGame open={query.has("made")} />}
          </>
        )}
      </Beside>
    </Page>
  );
}

type Deleted = { studio?: true; sign_ins?: string[]; purchase_marks?: number; matches_pending?: true };
type Gone = Deleted & { player: string };
const COPIED = "The copy of this player's data is downloaded.";
const DELETED = "The player is deleted, with all their scores.";
const says = ({ studio, sign_ins, purchase_marks, matches_pending }: Deleted) => !!(studio || sign_ins || purchase_marks || matches_pending);
/** What is left to do after a deletion, and what stays. The ids of joined sign-ins are told only now, so they stay on the page. */
const Elsewhere = ({ of: { player, studio, sign_ins: ids, purchase_marks: marks, matches_pending } }: { of: Gone }) => (
  <div className="stack tight">
    <p className="long"><code>{player}</code> is deleted here.{studio && " This player also said yes to your other games. Delete them there too."}{matches_pending && " A match they were in hasn't heard it yet. This copy tells it by itself."}</p>
    {!!marks && <p>{marks === 1 ? "A code made from one purchase stays" : `Codes made from ${count(marks)} purchases stay`} for up to 180 days, or 400 days after a refund, so that no purchase counts twice. No player id is with them. Tell the player.</p>}
    {ids && (
      <>
        <p>Several sign-ins opened this account. In your other games, the same person can be a player under any of these ids, so delete each one there too. We show the ids only now.</p>
        <Code what="the ids" wrap>{ids.join("\n")}</Code>
      </>
    )}
  </div>
);

/** All that is left to do for a player while the studio is stopped: what they have a right to. The other pages of the app are closed. */
export function ClosedPlayers({ at, studio }: { at: string; studio: string }) {
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Pick<PlayerLine, "player" | "label">>();
  const here = useRef<HTMLDivElement>(null);
  const [several, setSeveral] = useState<PlayersFound>();
  const [asked, setAsked] = useState(false);
  const [also, setAlso] = useState<Gone>();
  const find = useAct(async (text: string) => {
    setFound(undefined);
    setSeveral(undefined);
    setAlso(undefined);
    const said = await lookFor(`${at}/players/find`, text);
    // The beginning of a name or an id can fit somebody else, even if it fits only one. So the person picks who it is, before they delete.
    if ("players" in said) setSeveral(said);
    else setFound(said);
  }, null);
  const type = (next: string) => (setTyped(next), setFound(undefined), setSeveral(undefined), find.clear());
  const copy = useAct(() => download(`${at}/players/copy`, { player: found!.player }, "player.json"), COPIED);
  const remove = useAct(async () => {
    const said = await api<Deleted>(`${at}/players/delete`, { method: "POST", body: { player: found!.player } });
    if (says(said)) setAlso({ player: found!.player, ...said });
    setAsked(false);
    type("");
  }, DELETED);
  const role = useApps().data?.workspaces.find((one) => one.id === studio)?.role;
  if (role !== "owner" && role !== "admin") return null; // `may` says no to everything in a stopped studio.
  return (
    <Part sign="export" title="If a player asks for their data">
      <p className="quiet long">You can still download what we keep about one player, or delete the player.</p>
      <Seek text={typed} onType={type} onFind={find.act} doing={find.button} readOnly={find.busy} />
      {also && <div className="note warn" ref={focusIt} tabIndex={-1}><Icon name="warning-circle" /><Elsewhere of={also} /></div>}
      {find.problem && <Wrong>{find.problem.message}</Wrong>}
      {several && (
        <>
          <p role="status">{foundWords(several)}</p>
          <ul className="holds">
            {several.players.map((one) => (
              <li key={one.player}>
                <div className="stack tight"><b className="long"><bdi>{one.label}</bdi></b><code className="long">{one.player}</code></div>
                <Button onClick={() => (setSeveral(undefined), setFound(one), keepKeys(here.current))}>Choose<span className="sr"> {one.label}</span></Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div role="status" ref={here} tabIndex={-1}>{found && <p>This is <b className="long"><bdi>{found.label}</bdi></b>, with the ID <code className="long">{found.player}</code>.</p>}</div>
      {found && (
        <div className="row">
          <Button icon="download-simple" {...copy.button} onClick={copy.act}>Download a copy</Button>
          <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Delete the player</Button>
        </div>
      )}
      {copy.problem && <Wrong>{copy.problem.message}</Wrong>}
      {asked && (
        <Ask title="Delete this player?" yes="Delete the player" busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={() => (setAsked(false), remove.clear())}>
          <p className="long">Every entry of <b><bdi>{found?.label}</bdi></b> (<code>{found?.player}</code>) goes, on all boards, and others move up. You cannot undo it.</p>
        </Ask>
      )}
    </Part>
  );
}

/** For a search that found nobody. */
export const MADE_UP = "A made-up name, such as Quiet Heron 42, can't be searched, so use the ID.";
/** What a search found. */
const foundWords = ({ players, more, old_id }: PlayersFound) => (!players.length ? `Nobody has a name or an ID that starts like this. ${MADE_UP}` : old_id ? (players[0]!.signs_in_with ? "This ID belongs to somebody who signed in since." : "This ID became one with this player.") : more ? `These are the first ${count(players.length)}. Type more to see fewer.` : players.length === 1 ? "One player fits. Is it the right one?" : `${count(players.length)} players fit. Pick one.`);

/** Players as links to their page: the name that others see and the id of the developer, where they play and how they signed in, and when they were last here. */
export function Lines({ list, rows }: { list: PlayerLine[]; rows?: Ref<HTMLUListElement> }) {
  const { app } = useApp();
  const now = Date.now() + (app.ahead ?? 0);
  const last = (day: string) => (day === dateOf(now) ? "today" : day === dateOf(now - DAY) ? "yesterday" : day);
  return (
    <ul className="p-seen" ref={rows}>
      {list.map(({ player, name, tag, label, first_event_at, last_day, signs_in_with: ways, sources }) => (
        <li key={player}>
          <Link to={`/app/${app.id}/players#${encodeURIComponent(player)}`}>
            <span>
              <b>{name ? <Named name={name} tag={tag} label={label} /> : label}</b>
              <span className="mono small">{player}</span>
            </span>
            <span className="p-from small">
              {sources?.map((one) => <Signed key={one.source} of="app">{sourceName(one)}</Signed>)}
              {ways && <SignedIn ways={ways} />}
            </span>
            <span className="p-last small">
              <span>{last_day ? `Active ${last(last_day)}` : "Not active yet"}</span>
              <span className="quiet">first seen <When time={first_event_at} ahead={app.ahead} /></span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The address of a list of players: of today only, for one platform or store, for who signed in or did not, and from one line on. */
export const playersAt = (path: string, asked: { played?: string; source?: string; signed_in?: string; from?: string }) => {
  const query = new URLSearchParams(Object.entries(asked).filter(([, value]) => value)).toString();
  return query ? `${path}?${query}` : path;
};

const SHOW = [{ value: "all", label: "Everyone" }, { value: "today", label: "Played today" }, { value: "events", label: "In the latest events" }] as const;
/** Everyone, only who played today, or who is in the log of events. Who came last is first. A player who only signed in or took a name is in no event, and is among everyone. */
function Newest({ typed }: { typed: string }) {
  const [query, setQuery] = useSearchParams();
  const which = SHOW.find(({ value }) => value === query.get("played"))?.value ?? "all";
  return (
    <Part sign="players" title={{ all: "Newest players", today: "Players of today", events: "In the latest events" }[which]} side={<Pick label="Which players" hideLabel value={which} onChange={(next) => setQuery(next === "all" ? {} : { played: next }, { replace: true })} options={[...SHOW]} />}>
      {which === "events" ? <Seen typed={typed} /> : <NewestList key={which} typed={typed} today={which === "today"} />}
    </Part>
  );
}
/** What the person types narrows what is on the screen. */
export function NewestList({ typed, today }: { typed: string; today: boolean }) {
  const { app, at } = useApp();
  const [source, setSource] = useState("");
  const [by, setBy] = useState<SignedInBy | "">("");
  const pages = usePaged((from) => playersAt(`${at}/players`, { played: today ? "today" : "", source, signed_in: by, from }), ({ players }: PlayerList) => players, ({ player }) => player);
  const sources = useSources(pages.first.data);
  const ways = useWays(pages.first.data);
  return (
    <>
      {/* Not for today: a source says where somebody ever played, and the two together would read as "today on iOS". */}
      {!today && (
        <div className="p-filters">
          <SignedInPick ways={ways} value={by} onChange={setBy} />
          <SourcePick sources={sources} least={2} value={source} onChange={setSource} />
        </div>
      )}
      <Loaded from={pages.first} height="18rem">
        {(data) => {
          const all = pages.list(data);
          if (!all.length && (by || source))
            return (
              <div className="stack">
                <p className="quiet" role="status">{pages.from(data) ? "Nobody yet among the newest players. Press Show more to look at older ones." : by ? `This app has no player ${peopleIn(by, source)}.` : `No player has played on ${sourceName(partsOf(source))}.`}</p>
                {pages.foot(data)}
              </div>
            );
          if (!all.length && !today) return <p className="quiet">No player yet. The first one shows up here when they sign in, choose a name or get a score.</p>;
          const wanted = typed.toLowerCase();
          const list = all.filter(({ player, name, tag, label }) => [player, label, ...(name ? [`${name}#${tag}`] : [])].some((text) => text.toLowerCase().includes(wanted)));
          return (
            <>
              {data.day && <PlayedToday {...data.day} here={all.length} more={pages.from(data) !== null} />}
              <p className="quiet" role="status">
                {!list.length && all.length ? "Nobody in this part of the list fits. Press Find to search every player."
                : data.counts && <>{data.counts.total < MOST_PLAYERS ? count(data.counts.total) : `${count(MOST_PLAYERS)} or more`} {data.counts.total === 1 ? "player" : "players"} {source ? `on ${sourceName(partsOf(source))}` : "in this app"}. {data.counts.total >= MOST_PLAYERS && "Of the newest, "}{count(data.counts.signed_in)} signed in and {count(data.counts.not_signed_in)} did not. {count(data.counts.new_today)} {source && "of them "}new today{app.ahead ? ", by the app's clock" : ""}.</>}
              </p>
              <Lines list={list} rows={pages.rows} />
              {pages.foot(data)}
              {all.some(({ signs_in_with }) => !signs_in_with) && <Fold title="Do your players sign in at your own server?"><p className="quiet small">{OWN_LOGIN}</p></Fold>}
            </>
          );
        }}
      </Loaded>
    </>
  );
}
/** The number that the person pressed on the home page, and where the others are. `here`: how many the list has, and `more` when it goes on. `players` is null on a test app. */
export function PlayedToday({ day, players, here, more }: { day: string; players: number | null; here: number; more: boolean }) {
  const gone = players === null || more ? 0 : players - here;
  return (
    <div className="stack tight">
      {players === null ? <p className="quiet">{testDay(day)}</p> : <p><b>{count(Math.max(players, here))} {Math.max(players, here) === 1 ? "player" : "players"}</b> played today, {sinceMidnight(day)}.</p>}
      {gone > 0 && <p className="quiet">{here ? `${count(gone)} of them ${gone === 1 ? "isn't" : "aren't"} in the list` : gone === 1 ? "That player isn't here any more" : "None of them is here any more"}, because {gone === 1 ? "the player was deleted or became" : "they were deleted or became"} one with another player since.</p>}
      {!here && more && <p className="quiet">Nobody found yet. Press “Show more” to look further back.</p>}
      {!here && !more && players === null && <p className="quiet">Nobody has played on this day yet.</p>}
    </div>
  );
}

/** The players of the last events, so that a refused result leads to who sent it. What the person types narrows it. */
function Seen({ typed }: { typed: string }) {
  const { app, at } = useApp();
  const events = useData<{ events: EventLine[] }>(`${at}/events`);
  return (
    <Loaded from={events} height="18rem">
      {({ events }) => {
        const seen = new Map<string, { event: EventLine; refused: boolean }>();
        for (const event of events) {
          if (event.player === null) continue;
          const old = seen.get(event.player);
          seen.set(event.player, { event: old?.event ?? event, refused: !!old?.refused || codesOf(event).length > 0 });
        }
        if (!seen.size) return <p className="quiet">No event from your server in the log names a player.{sentByGame(app.boards) && ` ${FROM_SERVER}`}</p>;
        const list = [...seen].filter(([player, { event }]) => [player, event.name ?? ""].some((text) => text.toLowerCase().includes(typed.toLowerCase())));
        return (
          <>
            <p className="quiet" role="status">
              {list.length ? <>Players from the last {events.length === 1 ? "event" : `${count(events.length)} events`} of your server, up to 7 days back.</> : <>None of the {count(events.length)} events in our list is from a player like this.</>}{sentByGame(app.boards) && ` ${FROM_SERVER}`}
            </p>
            <ul className="p-seen">
              {list.map(([player, { event, refused }]) => (
                <li key={player}>
                  <Link to={`#${encodeURIComponent(player)}`}>
                    <span>
                      <b className={event.name ? "" : "mono"}>{event.name ? <Named name={event.name} tag={event.tag} label={event.label!} /> : player}</b>
                      {event.name && <span className="mono small">{player}</span>}
                    </span>
                    <span className="p-from small">{refused && <State is="bad">a result was refused</State>}</span>
                    <span className="p-last small"><When time={event.received_at} ahead={app.ahead} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        );
      }}
    </Loaded>
  );
}

/** Where the answer for a name goes. */
const nameAt = (at: string, of: object) => `${at}/${"team" in of ? "teams" : "players"}/name`;

type Whose = { player: string } | { team: string };
const decide = (at: string, of: Whose, decision: "keep" | "refuse" | "stop" | "allow", name?: string) => api<NameDecided>(nameAt(at, of), { method: "POST", body: { ...of, decision, name } });
/** After a refusal. When the player was quicker, another name is there already. */
const refusedWords = (of: Whose, { name }: NameDecided) => (name ? "That name can't come back. There is another one already, so look at that too." : `The name is gone. The ${"team" in of ? "team" : "player"} can have another one.`);
/** After a refused name was allowed. */
const allowedWords = (of: Whose, said: NameDecided, name: string) =>
  said.name === name ? "The name is allowed, and it shows now." : `The name is allowed again. The ${"team" in of ? "team" : "player"} has another one now, or somebody else has this one, so it doesn't show by itself.`;
const AT_HOME = "It may be an ordinary word where the player lives.";
const NAME_CHANGED = "The name changed in the meantime. This is the one now.";
/** A button that took itself away had the keyboard. */
const keepKeys = (to?: HTMLElement | null) => setTimeout(() => document.activeElement === document.body && (to?.isConnected ? to : document.getElementById("work"))?.focus({ preventScroll: true }));

type NameInfo = Pick<PlayerInfo, "name" | "tag" | "label" | "no_name" | "waiting_name" | "refused_names" | "only_names" | "shares_name" | "name_reported" | "at_home"> & Partial<Pick<PlayerInfo, "can_change_name" | "next_name_change_at" | "restricted_since" | "guest">>;
/** The public name of one player or team, and all that can be decided about it. `after` reads them again. */
export function PublicName({ of, info, after }: { of: Whose; info: NameInfo; after: () => Promise<unknown> }) {
  const { app, at, reload } = useApp();
  const team = "team" in of;
  const who = team ? "team" : "player";
  const { name, tag, label, no_name, waiting_name, refused_names = [], only_names = [], shares_name, next_name_change_at: next } = info;
  const [on, setOn] = useState(""); // The button that is pressed, or that the last try was about.
  const [asked, setAsked] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const act = useAct(async (which: string, decision: "keep" | "refuse" | "stop" | "allow", text?: string) => {
    setOn(which);
    const said = await decide(at, of, decision, text).catch(async (problem) => {
      if (problem?.code !== "name_changed") throw problem;
    });
    await after();
    void reload(); // The app counts the names that need a look.
    setAsked(false);
    tell(
      !said ? NAME_CHANGED
      : decision === "refuse" ? refusedWords(of, said)
      : decision === "keep" ? "The name stays."
      : decision === "stop" ? `The name is gone, and this ${who} can't have another.`
      : text === undefined ? `This ${who} can have a name again.`
      : allowedWords(of, said, text),
    );
    keepKeys(box.current);
  }, null);
  const keep = useAct(async (text: string, on: boolean) => {
    await api<NameKept>(`${at}/players/keep-name`, { method: "POST", body: { ...of, name: text, on } });
    await after();
    keepKeys(box.current);
  }, (_, text, on) => (on ? `Nobody else can take the name ${text} now.` : `Everyone can use the name ${text} again.`));
  const older = only_names.filter((one) => one !== name);
  const button = (which: string) => ({ busy: act.busy && on === which, failed: !!act.problem && on === which, disabled: act.busy && on !== which });
  if (!name && !no_name && !waiting_name && !refused_names.length && !only_names.length) return null;
  const full = `${name}#${tag}`;
  return (
    <div ref={box} tabIndex={-1}>
      <Part sign={who} title="Public name">
        {name && (
          <p>
            Others see <Named name={name} tag={tag} label={label} />.{" "}
            {!team && label !== full && <span className="quiet">With its number it is <bdi className="long">{full}</bdi>, which finds only this {who}.</span>}
          </p>
        )}
        {name && !team && (
          <div className="stack tight">
            <Switch label={`Keep the name ${name} for this player`} checked={only_names.includes(name)} disabled={keep.busy || act.busy} onChange={(on) => keep.act(name, on)} />
            <p className="quiet small">Nobody else can take it then, also not in another spelling, and no team can. This counts whatever your settings for names say.</p>
          </div>
        )}
        {shares_name && (
          <div className="stack tight">
            <p>{shares_name.more ? `More than ${count(shares_name.players.length)} other players have` : shares_name.players.length === 1 ? "One other player has" : `${count(shares_name.players.length)} other players have`} this name too.{name && only_names.includes(name) && " They keep it until you refuse it on their page."}</p>
            <Lines list={shares_name.players} />
          </div>
        )}
        {older.map((one) => (
          <div key={one} className="row">
            <p>You also keep the name <b className="long"><bdi>{one}</bdi></b> for this player.</p>
            <Button disabled={keep.busy || act.busy} onClick={() => keep.act(one, false)}>Let others use it<span className="sr">, {one}</span></Button>
          </div>
        ))}
        {keep.problem && <Wrong>{keep.problem.code === "player_name_taken" ? "You keep this name for another player already." : keep.problem.message}</Wrong>}
        {!name && !no_name && <p className="quiet">This {who} shows under a made-up name.</p>}
        {no_name && <p className="quiet">You stopped names for this {who}, so there can be none until you allow it.</p>}
        {waiting_name && (
          <div className="stack tight">
            <p className="row"><b className="long"><bdi>{waiting_name}</bdi></b> <State is="wait">waits for the AI check</State></p>
            <p className="quiet small">Nobody else sees it yet.</p>
          </div>
        )}
        {next && <p className="quiet small">The player can change it again on {next.slice(0, 10)}, or remove it at any time.</p>}
        {name && info.can_change_name === false && !next && !info.restricted_since && <p className="quiet small">The player can't change it again, but can remove it at any time.</p>}
        {info.name_reported && (
          <div className="stack tight">
            <p><State is="warn">This name needs an answer</State></p>
            <p className="quiet small">A visitor reported it, or the AI check wasn't sure. It's public until you refuse it.{info.at_home && ` ${AT_HOME}`}</p>
          </div>
        )}
        <div className="row">
          {info.name_reported && <Button {...button("keep")} onClick={() => act.act("keep", "keep", name)}>Keep</Button>}
          {name && <Button kind="danger" {...button("refuse")} onClick={() => act.act("refuse", "refuse", name)}>Refuse this name</Button>}
          {no_name ? <Button {...button("allow")} onClick={() => act.act("allow", "allow")}>Allow a name</Button> : <Button kind="danger" icon="prohibit" disabled={act.busy} onClick={() => setAsked(true)}>Stop names for this {who}</Button>}
        </div>
        {refused_names.length > 0 && (
          <div className="stack tight">
            <h3>Refused names</h3>
            <ul className="holds">
              {refused_names.map((one) => (
                <li key={one.name}>
                  <div className="stack tight">
                    <b className="long"><bdi>{one.name}</bdi></b>
                    <p className="quiet small">Refused for this {who} until {one.until.slice(0, 10)}</p>
                  </div>
                  {!no_name && <Button {...button(`allow ${one.name}`)} onClick={() => act.act(`allow ${one.name}`, "allow", one.name)}>Allow<span className="sr"> {one.name}</span></Button>}
                </li>
              ))}
            </ul>
            <p className="quiet small">Others can still take such a name. To block a word for every player, add it to <Link to={`/app/${app.id}/settings/names`}>the words you refuse</Link>.</p>
          </div>
        )}
        {act.problem && !asked && <Wrong>{act.problem.message}</Wrong>}
        {asked && (
          <Ask sign="stop" title={`Stop names for this ${who}?`} yes="Stop names" busy={act.busy} problem={act.problem} onYes={() => act.act("stop", "stop")} onNo={() => (setAsked(false), act.clear())}>
            <p>{name ? "The name goes now, and the scores stay." : "The scores stay."} This {who} can have no name until you allow one. If only this one name is bad, refuse it instead.</p>
            {info.guest && <p>A guest can start again as a new player. To make that harder, let only signed-in players choose names.</p>}
          </Ask>
        )}
      </Part>
    </div>
  );
}

/** The names that visitors of a board reported, and those that the AI check was not sure about. Both stay public, so each one waits here for an answer. */
function Reported() {
  const { app, at, reload } = useApp();
  const answers = app.may.manage && app.status === "live";
  const names = useData<ReportedNames>(app.reported ? `${at}/players/reported` : null);
  const [on, setOn] = useState(""); // The button that is pressed, or that the last try was about.
  const next = async () => (await names.reload(), await reload());
  const act = useAct(async (which: string, of: Whose, decision: "keep" | "refuse", name: string) => {
    setOn(which);
    const said = await decide(at, of, decision, name).catch((problem) => {
      if (problem?.code !== "name_changed") throw problem;
    });
    await next();
    tell(!said ? "The player changed the name. Here is the new list." : decision === "keep" ? "The name stays." : refusedWords(of, said));
  }, null);
  const button = (which: string) => ({ busy: act.busy && on === which, failed: !!act.problem && on === which, disabled: act.busy && on !== which });
  // The line of a name with an answer goes, and its button had the keyboard.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (on && !act.busy && document.activeElement === document.body) (list.current?.querySelector("button") ?? document.getElementById("work"))?.focus();
  }, [on, act.busy]);
  if (!app.reported) return null;
  return (
    <Part sign="hidden" title="Names that need an answer" side={<State is="warn">{count(app.reported)} {app.reported === 1 ? "waits" : "wait"}</State>}>
      <p className="quiet">A visitor reported them, or the AI check wasn't sure. Each one stays public until you refuse it.{!app.may.manage && ` An owner or an admin of ${app.workspace.name} can decide.`}</p>
      <Loaded from={names} height="6rem">
        {(said) => (
          <>
            <ul className="holds" ref={list}>
              {[
                ...said.list.map(({ player, ...rest }) => ({ ...rest, of: { player }, id: player, to: `#${encodeURIComponent(player)}`, key: `player ${player}` })),
                ...(said.teams ?? []).map(({ team, ...rest }) => ({ ...rest, of: { team }, id: team, to: teamAt(app.id, team), key: `team ${team}` })),
              ].map((one) => (
                <li key={one.key}>
                  <div className="stack tight">
                    <span className="row"><Named name={one.name} tag={one.tag} label={one.label} />{"team" in one.of && <State is="none" icon={SIGN.team}>team</State>}</span>
                    <Link className="whole mono long" to={one.to}>{one.id}</Link>
                    {one.at_home && <p className="quiet small">{AT_HOME}</p>}
                  </div>
                  {answers && (
                    <div className="row">
                      <Button {...button(`keep ${one.key}`)} aria-label={`Keep ${one.name}`} onClick={() => act.act(`keep ${one.key}`, one.of, "keep", one.name)}>Keep</Button>
                      <Button kind="danger" {...button(`refuse ${one.key}`)} aria-label={`Refuse this name: ${one.name}`} onClick={() => act.act(`refuse ${one.key}`, one.of, "refuse", one.name)}>Refuse this name</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {said.of > said.list.length + (said.teams?.length ?? 0) && <p className="quiet small">These are {count(said.list.length + (said.teams?.length ?? 0))} of {count(said.of)}. The others follow when you decided on these.</p>}
          </>
        )}
      </Loaded>
      {act.problem && <Wrong>{act.problem.message}</Wrong>}
    </Part>
  );
}

/** The names that somebody or the AI check refused, of all players and teams, so that a mistake can be found. */
function Refused() {
  const { app, at } = useApp();
  const answers = app.may.manage && app.status === "live";
  const names = useData<RefusedNames>(`${at}/players/refused`);
  const [on, setOn] = useState("");
  const part = useRef<HTMLDivElement>(null);
  const act = useAct(async (which: string, of: Whose, name: string) => {
    setOn(which);
    const said = await decide(at, of, "allow", name).catch((problem) => {
      if (problem?.code !== "name_changed") throw problem;
    });
    await names.reload();
    tell(said ? allowedWords(of, said, name) : "This name isn't refused any more. Here is the new list.");
    keepKeys(part.current);
  }, null);
  if (!names.data?.list.length) return null;
  return (
    <div className="p-refused" ref={part} tabIndex={-1}>
      <Fold icon={SIGN.hidden} title={`${count(names.data.list.length)}${names.data.more ? " or more" : ""} refused ${names.data.list.length === 1 ? "name" : "names"} in the last 30 days`}>
        <p className="quiet">You or the AI check refused them. If one is fine, allow it.{!app.may.manage && ` An owner or an admin of ${app.workspace.name} can do that.`}</p>
        <ul className="holds">
          {names.data.list.map(({ player, team, name, until }) => {
            const [of, id, to] = team === undefined ? [{ player: player! }, player!, `#${encodeURIComponent(player!)}`] : [{ team }, team, teamAt(app.id, team)];
            const which = `${"team" in of ? "team" : "player"} ${id} ${name}`;
            return (
              <li key={which}>
                <div className="stack tight">
                  <span className="row"><b className="long"><bdi>{name}</bdi></b>{"team" in of && <State is="none" icon={SIGN.team}>team</State>}</span>
                  <Link className="whole mono long" to={to}>{id}</Link>
                  <p className="quiet small">Refused until {until.slice(0, 10)}</p>
                </div>
                {answers && <Button busy={act.busy && on === which} failed={!!act.problem && on === which} disabled={act.busy && on !== which} onClick={() => act.act(which, of, name)}>Allow<span className="sr"> {name}</span></Button>}
              </li>
            );
          })}
        </ul>
        {names.data.more && <p className="quiet small">These are the newest {count(names.data.list.length)}. Older ones are on the page of each player or team.</p>}
        {act.problem && <Wrong>{act.problem.message}</Wrong>}
      </Fold>
    </div>
  );
}

/** Only where the game can make players. A streak or an achievement can let it too, and only the setup says so. */
function MadeByGame({ open }: { open: boolean }) {
  const { app, at } = useApp();
  const board = app.boards.some(({ unchecked }) => unchecked);
  const { data } = useData<Rewards>(board ? null : `${at}/setup`);
  return (board || (data && [...data.streaks, ...data.goals].some(({ unchecked }) => unchecked))) && (
    <div ref={open ? focusIt : undefined} tabIndex={-1}><Fold icon={SIGN.delete} title="Remove players that the game made" open={open}><RemoveMade /></Fold></div>
  );
}

/** The clean-up after faked scores: the players that the game made in a stretch of time. First how many they are, then the question. */
function RemoveMade() {
  const { app, at } = useApp();
  const [from, setFrom] = useState(() => toMinute(Date.now() + (app.ahead ?? 0) - DAY));
  const [to, setTo] = useState(() => toMinute(Date.now() + (app.ahead ?? 0)));
  const [counted, setCounted] = useState<{ from: string; to: string; count: number }>();
  const found = counted?.from === from && counted.to === to ? counted.count : undefined; // Other times need a new count, or more would go than the page says.
  const [asked, setAsked] = useState(false);
  const [gone, setGone] = useState(0);
  const [start, end] = [momentIn(from), momentIn(to)];
  const wrong = (at?: number) => (at === undefined ? "Write a day and a time, such as 2027-01-31 14:00." : undefined);
  const early = start !== undefined && end !== undefined && end < start;
  const fits = start !== undefined && end !== undefined && !early;
  const call = <T,>(check: boolean) => api<T>(`${at}/players/remove-made`, { method: "POST", body: { from: new Date(start!).toISOString(), to: new Date(end! + 59_999).toISOString(), check } }); // The last minute counts whole.
  const look = useAct(async () => setCounted({ from, to, count: (await call<Extract<RemovedMade, { count: number }>>(true)).count }), null);
  const remove = useAct(async () => {
    // One part in each call. A second try after a failure goes on where the first one ended.
    let sum = gone;
    for (let more = true; more; ) {
      const said = await call<Extract<RemovedMade, { more: boolean }>>(false);
      more = said.more;
      setGone((sum += said.removed));
    }
    close();
    return sum;
  }, (sum) => `${count(sum)} ${sum === 1 ? "player is" : "players are"} removed.`);
  const close = () => (setAsked(false), setCounted(undefined), setGone(0), remove.clear());
  const field = { className: "mono", autoComplete: "off", spellCheck: false, maxLength: 16, placeholder: "2027-01-31 14:00" };
  return (
    <div className="stack">
      <p className="quiet">For after somebody faked many scores or actions. It removes the players that the game made in that time.</p>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), fits && look.act())}>
        <div className="p-span">
          <Field label="Made from" hint="Day and time in UTC." value={from} onChange={setFrom} wrong={wrong(start)} {...field} />
          <Field label="Made until" hint="Day and time in UTC." value={to} onChange={setTo} wrong={wrong(end) ?? (early ? "Use a time after the first one." : undefined)} {...field} />
        </div>
        <div><Button type="submit" {...look.button} disabled={!fits}>Count them</Button></div>
      </form>
      {look.problem && <Wrong>{look.problem.message}</Wrong>}
      <div role="status">
        {found !== undefined && (
          <div className="row">
            <p>{found ? <>The game made <b>{count(found)}</b> {found === 1 ? "player" : "players"} in this time.</> : "The game made no player in this time."}</p>
            {found > 0 && <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Remove {found === 1 ? "this player" : `${count(found)} players`}</Button>}
          </div>
        )}
      </div>
      {asked && (
        <Ask title={found === 1 ? "Remove this player?" : `Remove ${count(found ?? 0)} players?`} typed={app.name} yes="Remove the players" busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={close}>
          <p>They go with all their scores. Honest players of that time go too. You cannot undo it.</p>
          {(remove.busy || gone > 0) && <p className="quiet small">{count(gone)} removed so far.{remove.busy && " Keep the page open."}</p>}
        </Ask>
      )}
    </div>
  );
}

const OF_ONE: View[] = [
  { at: "", label: "Boards", sign: "board", also: "" },
  { at: "rewards", label: "Rewards", sign: "achievement", also: "" },
  { at: "items", label: "Items & purchases", sign: "item", also: "" },
  { at: "friends", label: "Sign-ins & friends", sign: "friends", also: "" },
  { at: "happened", label: "What happened", sign: "event", also: "" },
  { at: "access", label: "Name & access", sign: "key", also: "" },
  { at: "data", label: "Data", sign: "export", also: "" },
];
/** Parts that stay away when they have nothing. The sentence shows only when none of them came. */
const Maybe = ({ none, children }: { none: string; children: ReactNode }) => <div className="p-maybe">{children}<p className="quiet">{none}</p></div>;

function Player({ id, onAlso, onGone }: { id: string; onAlso: (gone: Gone) => void; onGone: () => void }) {
  const { app, at } = useApp();
  const { manage, clear } = app.may;
  const go = useNavigate();
  const { hash } = useLocation();
  const [query] = useSearchParams();
  const [gone, setGone] = useState<Entry | "player">();
  const boardOf = (key: string) => app.boards.find((board) => board.key === key);
  const shownOn = (key: string) => boardOf(key)?.shown;
  const { others: games } = useOtherApps();
  const find = usePost((): Promise<PlayerInfo | PlayersFound> => api(`${at}/players/find`, { method: "POST", body: { player: player?.player ?? id } })); // By the id from then on: a name can go.
  const several = find.data && "players" in find.data ? find.data : undefined;
  const player = find.data && "player" in find.data ? find.data : undefined;
  // A press on a player in a list takes what had the keyboard. It goes on at the title, once that is there.
  useEffect(() => {
    const title = document.activeElement === document.body && document.querySelector<HTMLElement>(".p-who h2");
    if (title) goTo(title);
  }, [!player]);
  useUndone(find.reload);
  const copy = useAct(() => download(`${at}/players/copy`, { player: player!.player }, "player.json"), COPIED);
  const remove = useAct(async (what: Entry | "player") => {
    if (what === "player") {
      const said = await api<Deleted>(`${at}/players/delete`, { method: "POST", body: { player: player!.player } });
      onGone();
      if (says(said)) onAlso({ player: player!.player, ...said });
      go("#", { replace: true });
    } else {
      await api(`${at}/players/remove-entry`, { method: "POST", body: { player: player!.player, board: what.board, period: what.period ?? undefined, creation: what.creation, creation_version: what.creation_version } });
      await find.reload();
    }
    setGone(undefined);
  }, (_, what) => (what === "player" ? DELETED : `The entry on ${what.title} is removed.`));
  const close = () => (setGone(undefined), remove.clear());

  if (find.problem?.code === "no_player")
    return (
      <Empty title="Nobody has this ID">
        <p className="quiet">Check the letters: capital letters count. A deleted player has nothing here either.</p>
        <p className="quiet">An event that was refused as a whole makes no player. <Link to={`/app/${app.id}/events?show=refused`}>See the refused events</Link></p>
      </Empty>
    );
  if (several)
    return (
      <Part sign="players" title={several.old_id ? "An older ID" : `IDs that start with “${id}”`}>
        <p role="status">{!several.old_id && "Nobody has exactly this ID. "}{foundWords(several)}</p>
        <Lines list={several.players} />
      </Part>
    );
  if (!player)
    return <Loaded from={find} height="26rem">{() => null}</Loaded>;

  const made = !!player.made_by_game;
  const ways: Way[] = [...new Set([...(player.sign_ins?.map(({ provider }) => provider) ?? (player.signed_in_with ? [player.signed_in_with] : [])), ...(player.said_sign_ins ?? []).map((one) => one.signed_in_with)])];
  const { current, others } = splitEntries(player.entries, app.boards, Date.now() + (app.ahead ?? 0));
  const inSegment = others.some((entry) => entry.segment);
  const views = OF_ONE.filter(({ at }) => (at === "access" ? manage || (clear && (made || !!player.signed_in)) : at === "data" ? clear || !!player.saves?.length : true));
  const view = views.find(({ at }) => at === query.get("view"))?.at ?? "";
  return (
    <>
      {find.problem && <Trouble problem={find.problem} retry={find.reload} />}
      <Stage
        className="p-who"
        title={player.name ? <Named name={player.name} tag={player.tag} label={player.label} /> : <span className="called">{player.label}</span>}
        side={
          <span className="row">
            <SignedIn ways={ways} />
            {made && <State is="none" icon="user-circle">Made by the game</State>}
            {player.no_name && <State is="none" icon="prohibit">names stopped</State>}
            {player.waiting_name && <State is="wait">a name waits for the check</State>}
            {player.no_feedback && <State is="none" icon="prohibit">messages stopped</State>}
            {player.no_creations && <State is="none" icon="prohibit">creations stopped</State>}
            {player.no_segments && <State is="none" icon="prohibit">said no to segments and tests</State>}
            {player.restricted_since && <State is="none" icon="lock-simple">only kept, since {player.restricted_since.slice(0, 10)}</State>}
            {player.guest && !made && <State is="none" icon="ghost">guest</State>}
            {player.hidden && <State is="none" icon="eye-slash">hidden by you from {player.hidden === "public" ? "the public" : "everyone"}</State>}
            {player.hidden_by_player && <State is="none" icon="eye-slash">hidden by the player</State>}
            {player.name_reported && <State is="warn">the name needs an answer</State>}
          </span>
        }
      >
        <p className="sr" role="status">The player is here.</p>
        {!player.name && <p className="quiet">This player has no name, so others see this made-up one.</p>}
        <dl className="facts small-facts">
          <div><dt>Player ID</dt><dd className="p-id"><Id what="player ID">{player.player}</Id></dd></div>
          <div><dt>First seen</dt><dd><When time={player.first_event_at} ahead={app.ahead} /></dd></div>
          <div><dt>Last day active</dt><dd className="mono">{player.last_day ?? "none yet"}</dd></div>
          {player.sources && <PlaysOn sources={player.sources} />}
          {player.team && <div><dt>Team</dt><dd><Link className="mono long" to={teamAt(app.id, player.team.team)}>{player.team.team}</Link>{player.team.role === "leader" && ", as a leader"}</dd></div>}
        </dl>
        <details>
          <summary>More about this player</summary>
          <div className="stack">
            <dl className="facts small-facts">
              {player.said_sign_ins && <SaidSignIns list={player.said_sign_ins} />}
              {player.without_sign_in_until && <div><dt>Before the sign-in</dt><dd>Played without signing in until {short(player.without_sign_in_until)}</dd></div>}
              {player.segments && <div><dt>In the player segments</dt><dd className="long">{player.segments.join(", ")}</dd></div>}
              {/* Only where there is something to say: the app has no other game beside it for most developers. */}
              {(player.studio || games.length > 0) && <div><dt>Yes to your other games</dt><dd>{player.studio ? "said yes" : "no yes from your server"}</dd></div>}
              {player.name && <div><dt>Name on score cards</dt><dd><b>{birdName(player.handle)}</b><p className="quiet small">ScoreRoost made it up. Shared score cards show it, and never the player's own name.</p></dd></div>}
              <div><dt>Public code</dt><dd><code>{player.handle}</code><p className="quiet small">Games and web pages get it, so your player IDs stay with you.</p></dd></div>
            </dl>
            {made && player.guest && <p className="small">The game made this player itself, so the scores can be faked. Without a score, points or other progress, the player goes after {EMPTY_MADE_DAYS} days.</p>}
            {player.guest && <p className="small">A guest is not signed in to your game yet. Without an event for the days that <Link to={`/app/${app.id}/settings/names`}>your settings</Link> name, a guest is deleted with all results.</p>}
          </div>
        </details>
      </Stage>
      <div className="viewed">
        <ViewLinks label="About this player" views={views} now={view} to={(at) => ({ search: at && `?view=${at}`, hash })} />
        <div className="view" key={view}>
          {view === "" && (
            <>
              <Part sign="board" title="On the boards now">
                {current.length ? (
                  <>
                    <ul className="p-stands">
                      {current.map((entry) => (
                        <Stands key={`${entry.board} ${entry.creation} ${entry.creation_version} ${entry.period} ${entry.score}`} entry={entry} player={player.player} onRemove={clear ? () => setGone(entry) : undefined} />
                      ))}
                    </ul>
                    <p className="small quiet">Each wire is a board, from the last place to the first. The egg is this player.</p>
                  </>
                ) : (
                  <p className="quiet">{others.length ? "This player is on no board that runs now." : "This player is on no board. A result puts them on one."}</p>
                )}
              </Part>
              {others.length > 0 && (
                <Part sign="board" title={current.length ? "Other entries" : "Older entries"}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Board</th>
                        <th scope="col">Period</th>
                        {inSegment && <th scope="col">Board segment</th>}
                        <th scope="col" className="n">Place</th>
                        <th scope="col" className="n">Score</th>
                        <th scope="col">When</th>
                        {clear && <th scope="col"><span className="sr">Remove</span></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {others.map((entry) => (
                        <tr key={`${entry.board} ${entry.creation} ${entry.creation_version} ${entry.period}`}>
                          <td data-name="Board"><Link className="whole" to={listAt(app.id, entry)}>{entry.title}</Link></td>
                          <td data-name="Period" className="mono">{periodWords(boardOf(entry.board), entry.period, entry.creation, entry.creation_version)}</td>
                          {inSegment && <td data-name="Board segment" className="mono">{entry.segment ?? <span className="quiet">none</span>}</td>}
                          <td data-name="Place" className="n">{entry.place === null ? <span className="quiet">none</span> : `${count(entry.place)} of ${count(entry.of)}`}</td>
                          <td data-name="Score" className="n">{formatScore(entry.score, shownOn(entry.board))}</td>
                          <td data-name="When"><When time={entry.occurred_at} ahead={app.ahead} /></td>
                          {clear && <td className="end"><Button kind="plain" aria-label={`Remove the entry on ${entry.title}, ${periodWords(boardOf(entry.board), entry.period, entry.creation, entry.creation_version)}`} onClick={() => setGone(entry)}>Remove</Button></td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {inSegment && <p className="quiet small">A board segment is a group that a result names, such as a country. <Link to={`/app/${app.id}/players/segments`}>Player segments</Link> are something else.</p>}
                </Part>
              )}
            </>
          )}
          {view === "rewards" && (
            <Maybe none="No streak, points or achievement yet, and no rating or tournament.">
              <Progress player={player.player} />
              <RatingsOf player={player.player} />
              <TournamentsOf player={player.player} />
            </Maybe>
          )}
          {view === "items" && (
            <Maybe none="Nothing here yet. Items, gift codes and purchases of this player show up here.">
              <ItemsOf player={player.player} />
              <PurchasesOf key={player.player} player={player.player} />
              <CodesOf player={player.player} />
            </Maybe>
          )}
          {view === "friends" && (
            <Maybe none="This player has no sign-in with us, no friends and no groups.">
              <SignInsOf player={player} />
              <FriendsOf player={player} />
              <SocialOf player={player.player} />
            </Maybe>
          )}
          {view === "happened" && (
            <>
              <Happened player={player.player} entries={player.entries} />
              <MessagesOf player={player} after={find.reload} />
              <StoppedCreations player={player} after={find.reload} />
              <TestsOf player={player.player} />
            </>
          )}
          {view === "access" && (
            <>
              {manage && app.status !== "live" && <p className="quiet">This app is {app.status}, so you can't change rewards or who sees this player now. You can still download a copy, remove an entry and delete the player.</p>}
              {manage && app.status === "live" && (
                <>
                  <PublicName of={{ player: player.player }} info={player} after={find.reload} />
                  <Hide info={player} onHidden={(from) => find.change((old) => ({ ...old, hidden: from === "nobody" ? undefined : from }))} />
                  <MoveCode player={player.player} />
                </>
              )}
              {clear && (made || player.signed_in) && <EndSecrets player={player.player} />}
            </>
          )}
          {view === "data" && (
            <>
              <SavesOf player={player} after={find.reload} />
              {clear && (
                <Part sign="export" title="If the player asks for their data">
                  <p className="quiet">The copy holds everything that we keep about this player, with whether they are hidden or only kept. Deleting removes it for good.</p>
                  <div className="row">
                    <Button icon="download-simple" {...copy.button} onClick={copy.act}>Download a copy</Button>
                    <Button kind="danger" icon="trash" onClick={() => setGone("player")}>Delete the player</Button>
                  </div>
                  {copy.problem && <Trouble problem={copy.problem} />}
                  <Fold title="What stays for a while after you delete">
                    <ul className="stack tight small quiet">
                      <li>A code made from the ID, for 60 days. A late result can't bring the player back then.</li>
                      <li>An empty line for each of their last events, for up to 7 days: when it came, and what was refused.</li>
                      {app.sells && <li>If they bought something that can be bought again, a code made from the purchase, without the player ID. It stays for up to 180 days, or 400 days after any refund.</li>}
                      <li>Older data in nightly backups and in Cloudflare's history of the database, for up to 30 days more. It can be longer while a backup or a restore is failing, or while the storage is full.</li>
                      <li>If you use the webhook <code>player.deleted</code>, its message holds the ID until 30 days after the last try to send it. Only the backups made while it still waits hold it too.</li>
                    </ul>
                  </Fold>
                </Part>
              )}
              {clear && <Restrict info={player} onChange={(restricted_since) => find.change((old) => ({ ...old, restricted_since }))} />}
            </>
          )}
        </div>
      </div>
      {gone && (
        <Ask
          title={gone === "player" ? "Delete this player?" : `Remove the entry on ${gone.title}?`}
          yes={gone === "player" ? "Delete the player" : "Remove the entry"}
          busy={remove.busy}
          problem={remove.problem}
          onYes={() => remove.act(gone)}
          onNo={close}
        >
          <p className="long">{gone === "player" ? <>Every entry of <b><bdi>{player.label}</bdi></b> (<code>{player.player}</code>) goes, on all boards, and others move up. You cannot undo it.</> : <>The score of {formatScore(gone.score, shownOn(gone.board))} goes, and others move up.{goesToo(boardOf(gone.board))} A new result can put the player back.</>}</p>
        </Ask>
      )}
    </>
  );
}


const PROVIDER: Record<Provider, [name: string, sign: Thing]> = { google: ["Google", "google"], apple: ["Apple", "apple"], game_center: ["Game Center", "apple"], play_games: ["Google Play Games", "google"], steam: ["Steam", "steam"], email: ["A code by email", "email"] };

/** How the player signed in, as the developer's server said it. */
export const SaidSignIns = ({ list }: { list: NonNullable<PlayerInfo["said_sign_ins"]> }) => (
  <div>
    <dt>Signed in at your server</dt>
    <dd>
      {list.map(({ signed_in_with: way, since }) => (
        <span key={way} className="row">
          <Signed of={WAYS[way][1]}>With {WAYS[way][0]}</Signed>
          <span className="quiet small">since <span className="mono">{since.slice(0, 10)}</span></span>
        </span>
      ))}
    </dd>
  </div>
);

/** Each platform and store where a player plays, the last one first. */
export const PlaysOn = ({ sources }: { sources: NonNullable<PlayerInfo["sources"]> }) => (
  <div>
    <dt>Plays on</dt>
    <dd>
      {sources.map((one) => (
        <span key={one.source} className="row">
          <Signed of="app">{sourceName(one)}</Signed>
          <span className="quiet small">{one.last_day ? <>last on <span className="mono">{one.last_day}</span></> : "no event there yet"}</span>
        </span>
      ))}
    </dd>
  </div>
);

/** With whom the player signs in. Nobody at a studio can prove whose a sign-in is, so there is no button to join or remove one. */
export function SignInsOf({ player: { player, signed_in, signed_in_with, sign_ins, first_event_at } }: { player: PlayerInfo }) {
  const { app } = useApp();
  const list = sign_ins ?? (signed_in_with ? [{ id: player, provider: signed_in_with, added_at: first_event_at }] : []); // The only one made the player.
  if (!list.length) return null;
  const canGo = !!sign_ins && (sign_ins.length > 1 || !signed_in); // The last way in stays, unless the player has an id of the developer.
  return (
    <Part sign="signIn" title="Sign-ins">
      <p className="quiet">{list.length === 1 ? "This sign-in opens the account in your game." : "Each of these opens this account in your game."}</p>
      <ul className="holds">
        {list.map(({ id, provider, added_at }) => (
          <li key={id}>
            <div className="stack tight">
              <h3><Signed of={PROVIDER[provider][1]}>{PROVIDER[provider][0]}</Signed></h3>
              <p className="quiet small">Since <span className="mono">{added_at.slice(0, 10)}</span>, <When time={added_at} ahead={app.ahead} /></p>
              {canGo && <Id what={`the id of the ${PROVIDER[provider][0]} sign-in`}>{id}</Id>}
            </div>
          </li>
        ))}
      </ul>
      {canGo && <p className="quiet small">{list.length === 1 ? "If it isn't" : "If one of them isn't"} the player's, your server can remove it by its id, with a full secret key. <a href="/docs/reference#server-remove-sign-in">The call that removes a sign-in</a></p>}
    </Part>
  );
}

/** How many friends the player has. Who they are is only in the copy of their data. */
export function FriendsOf({ player: { friends: has } }: { player: PlayerInfo }) {
  const { may } = useApp().app;
  if (!has) return null;
  return (
    <Part sign="friends" title="Friends">
      <p className="quiet">We only show how many.{may.clear && " Who they are is in the copy of the player's data, under “Data”."}</p>
      <dl className="facts">
        <div><dt>Friends</dt><dd>{count(has.friends)}</dd></div>
        <div><dt>Followers</dt><dd>{count(has.followers)}</dd></div>
        <div><dt>Follows</dt><dd>{count(has.following)}</dd></div>
        <div><dt>Blocked by this player</dt><dd>{count(has.blocked)}</dd></div>
      </dl>
    </Part>
  );
}

/** The game saves of the player. What is in one is only in the copy of their data. */
function SavesOf({ player: { player, saves }, after }: { player: PlayerInfo; after: () => Promise<unknown> }) {
  const { app, at } = useApp();
  const [gone, setGone] = useState<string>(); // A slot.
  const remove = useAct(async (slot: string) => {
    await api(`${at}/players/saves/delete`, { method: "POST", body: { player, slot } });
    await after();
    setGone(undefined);
  }, (_, slot) => `The save ${slot} is deleted.`);
  if (!saves?.length) return null;
  return (
    <Part title="Game saves">
      <p className="quiet">We do not show what is in a save.{app.may.clear && " It is in the copy of the player's data, below."}</p>
      <ul className="holds">
        {saves.map(({ slot, bytes, saved_at }) => (
          <li key={slot}>
            <div className="stack tight">
              <b className="mono long">{slot}</b>
              <p className="quiet small">{inKb(bytes)}, saved <When time={saved_at} ahead={app.ahead} /></p>
            </div>
            {app.may.clear && <Button kind="plain" icon="trash" onClick={() => setGone(slot)}>Delete<span className="sr"> the save {slot}</span></Button>}
          </li>
        ))}
      </ul>
      {gone !== undefined && (
        <Ask sign="delete" title={`Delete the save ${gone}?`} yes="Delete the save" busy={remove.busy} problem={remove.problem} onYes={() => remove.act(gone)} onNo={() => (setGone(undefined), remove.clear())}>
          <p>The player loses the progress in it, unless their device still has it. You cannot undo it.</p>
        </Ask>
      )}
    </Part>
  );
}

/** How far it is to the next place, or how far a first place is ahead. */
function gapTo(board: BoardLine, { list, of }: Found, player: string) {
  const at = list.findIndex((line) => line.player === player);
  if (at === -1) return "";
  if (of === 1) return "the only one here";
  return gapOf(board, list, at, (gap) => formatScore(gap, board.shown)) || (shares(list, at) ? "level with others" : "");
}

/** A player on one board: the egg on its wire, the place, and how far the next one is. The lines around the player are read once. */
function Stands({ entry, player, onRemove }: { entry: Entry; player: string; onRemove?: () => void }) {
  const { app, at } = useApp();
  const [found, setFound] = useState<Found>();
  useEffect(() => {
    if (entry.place === null) return;
    const stop = new AbortController();
    // Without an answer the line still says the place, so a failed read says nothing.
    api<Found>(`${at}/boards/${entry.board}/find`, { method: "POST", body: { player, period: entry.period ?? undefined, creation: entry.creation }, signal: stop.signal }).then(setFound, () => {});
    return () => stop.abort();
  }, []);
  // The later answer of the two, so that the place and the gap belong together.
  const { place, of } = found?.place ? { place: found.place, of: found.of } : entry;
  const board = app.boards.find(({ key }) => key === entry.board)!; // Only a board that is there runs now.
  return (
    <li>
      <div>
        <Link className="whole" to={listAt(app.id, entry)}>{entry.title}</Link>
        <p className="small quiet">
          <span className="mono">{periodWords(board, entry.period, entry.creation, entry.creation_version)}</span>
          {entry.segment && <>, board segment <span className="mono">{entry.segment}</span></>}, <When time={entry.occurred_at} ahead={app.ahead} />
        </p>
      </div>
      <b className="p-score mono">{formatScore(entry.score, board.shown)}</b>
      {place === null ? <p className="p-no-place small">No place: the score is outside what this list takes.</p> : <Wire at={of > 1 ? (of - place) / (of - 1) : 1} lit />}
      {place !== null && (
        <div className="p-place">
          <p><b className="mono">{nth(place)}</b> <span className="quiet">of {count(of)}</span></p>
          <p className="small quiet">{found ? gapTo(board, found, player) : "\u00a0"}</p> {/* The line keeps its height until the answer is there. */}
        </div>
      )}
      {onRemove && <Button kind="plain" icon="trash" aria-label={`Remove the entry on ${entry.title}`} title="Remove the entry" onClick={onRemove} />}
    </li>
  );
}

/* Why the older result stayed, in the words of the board. Most questions about a score end here. */
const KEPT = { first: "takes the first result only", best: "keeps the better result", latest: "keeps the latest result", total: "adds up results, and this one added nothing" };
const FEW = 6;

/**
 * What the last events of this player did, and why something did not count. The list has two parts, taken and refused, and each reaches back
 * as far as its oldest line. On a busy app that is minutes, so without an event here the page says what stands on the boards, and since when.
 */
function Happened({ player, entries }: { player: string; entries: Entry[] }) {
  const { app, at } = useApp();
  const events = useData<{ events: EventLine[] }>(`${at}/events`);
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button is gone after its press, so the keyboard goes on at the first new line.
  useLayoutEffect(() => void (all && (list.current?.children[FEW] as HTMLElement | undefined)?.focus({ preventScroll: true })), [all]);
  return (
    <Part sign="event" title="The last events">
      <Loaded from={events} height="12rem">
        {({ events }) => {
          const byGame = sentByGame(app.boards);
          const mine = events.filter((event) => event.player === player);
          const refused = kindsOf(mine).refused.length;
          const taken = kindsOf(mine).taken.length;
          const back = (part: EventLine[]) => part.length > 0 && lasting(Date.now() + (app.ahead ?? 0) - Date.parse(part.at(-1)!.received_at));
          const kinds = kindsOf(events);
          const [far, farRefused] = [back(kinds.taken), back(kinds.refused)];
          const newest = [...entries].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)).slice(0, FEW);
          // A refused event is kept without its player: score.ts says why.
          const nobodys = events.filter(({ player, refused, call }) => player === null && refused && !call);
          const reasons = new Map<string, EventLine[]>();
          for (const event of nobodys) {
            const key = `${event.refused} ${event.board ?? ""}`;
            reasons.set(key, [...(reasons.get(key) ?? []), event]);
          }
          return (
            <>
              {far && <p>{taken ? <><b>{count(taken)}</b> {taken === 1 ? "event" : "events"} of this player went through</> : `No event of this player${byGame ? " from your server" : ""} went through`} in the last {far}.</p>}
              {farRefused && refused > 0 && <p><State is="bad">{refused === 1 ? "One event" : `${refused} events`} had a refused result in the last {farRefused}</State></p>}
              <p className="quiet small">{events.length ? `We keep the last ${MOST_KEPT} events that went through, the last ${MOST_KEPT} with a refusal and the last ${MOST_KEPT} other calls, such as a new look, for up to 7 days.` : "The log has no event from your server."}{byGame && ` ${FROM_SERVER}`}</p>
              {!mine.some(({ call }) => !call) && newest.length > 0 && (
                <div className="stack tight">
                  <p>These results stand. If a later one was sent, it was refused, changed nothing or never arrived.</p>
                  <ul className="lines">
                    {newest.map((entry) => (
                      <li key={`${entry.board} ${entry.creation} ${entry.creation_version} ${entry.period}`}>
                        <b className="mono">{formatScore(entry.score, app.boards.find(({ key }) => key === entry.board)?.shown)}</b>
                        <p>{entry.title}{entry.period && <>, <span className="mono">{entry.period}</span></>}, <span className="quiet">last changed <When time={entry.occurred_at} ahead={app.ahead} /></span></p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {mine.length > 0 && (
                <ul className="p-happened events" ref={list}>
                  {(all ? mine : mine.slice(0, FEW)).map((event) => {
                    const kept = event.scores.filter(({ result }) => result === "kept").flatMap(({ board }) => app.boards.find(({ key }) => key === board) ?? []);
                    return (
                      <li key={event.id} tabIndex={-1}>
                        <span className="quiet small"><When time={event.received_at} ahead={app.ahead} /></span>
                        <div className="stack tight">
                          <Did event={event} />
                          {kept.length > 0 && <p className="quiet small">{kept.map((board) => `${board.title} ${KEPT[board.mode]}.${windowWords(board) && board.mode === "best" ? " This one can still move up when that one leaves." : ""}`).join(" ")}</p>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!all && mine.length > FEW && <div><Button onClick={() => setAll(true)}>Show all {mine.length}</Button></div>}
              {nobodys.length > 0 && (
                <details open={!mine.length}>
                  <summary>Is one missing? {nobodys.length === 1 ? "1 event was" : `${nobodys.length} events were`} refused{farRefused && ` in the last ${farRefused}`}, and the list does not say whose</summary>
                  <div className="stack">
                    <p className="quiet">We keep an event that was refused as a whole without its player, so one of these may be theirs.</p>
                    <ul className="lines">
                      {[...reasons].map(([key, [one, ...more]]) => (
                        <li key={key}>
                          <b className="mono">{more.length + 1}</b>
                          <div>
                            <p><code>{one!.refused}</code>{one!.board && <> on <code>{one!.board}</code></>}, <span className="quiet">the last <When time={one!.received_at} ahead={app.ahead} /></span></p>
                            <p className="quiet small"><Words>{fixOf(one!.refused!, one!.board, app.boards).say ?? why(one!.refused!)}</Words></p>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <p><Link to={`/app/${app.id}/events?show=refused`}>See the refused events</Link></p>
                  </div>
                </details>
              )}
              {!mine.length && !nobodys.length && <p><Link to={`/app/${app.id}/events?show=refused`}>See the refused events</Link></p>}
            </>
          );
        }}
      </Loaded>
    </Part>
  );
}
