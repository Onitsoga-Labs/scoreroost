import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { nth } from "../worker/app-object/format";
import type { CupEntrant, CupLine, CupMatch, CupOfPlayer, CupPage, CupRooms, CupSaid, CupState, CupWhy, Cups, PublicKeyLine, Rewards, TournamentLine } from "../worker/contract";
import { CUP_DAYS } from "../worker/end-dates";
import { FIX_REASONS, TOURNAMENTS } from "../worker/numbers";
import { tournamentLines } from "../worker/tournament-lines";
import { Words, useApp } from "./app";
import { api, useAct, useData } from "./api";
import { type Goods, giftWords } from "./gift-picker";
import { useNamed, useOnOff } from "./live-rooms";
import { CheckFirst, Need } from "./privacy";
import { usePaged, usePost } from "./shared";
import { SIGN } from "./signs";
import "./settings.css";
import "./tournaments.css";
import { Ask, Button, Code, Empty, Fold, Go, Icon, Id, Loaded, Page, Part, Pick, State, Trouble, When, Wrong, count } from "./ui";

/* Tournaments: what is set up, one time that a tournament runs (an edition) with its bracket or rounds, and one match. The form is tournament-form.tsx. worker/app-object/tournament.ts runs them. */

type App = ReturnType<typeof useApp>["app"];
/** Whether this person may change a tournament now, and the reason when not. Players and prizes depend on it, so it needs an owner or an admin. */
export const mayCups = ({ status, may, for_children }: App) => status === "live" && may.manage && !for_children;
export const whyNoCups = ({ status, for_children, workspace }: App) =>
  status !== "live" ? "This app takes no change now." : for_children ? "This app is made for children, so tournaments stay off." : `An owner or an admin of ${workspace.name} can change this.`;

const SOON = 15_000; // The shortest pause between two reads of an edition that runs.
const STATE: Record<CupState, { label: string; is: "good" | "wait" | "none" | "bad" }> = {
  open: { label: "sign-up open", is: "wait" },
  running: { label: "running", is: "good" },
  done: { label: "done", is: "none" },
  cancelled: { label: "cancelled", is: "bad" },
};
const WHY: Record<CupWhy, string> = {
  too_few: "Too few players were in it.",
  stopped: "A person or your server stopped it.",
  too_late: `It couldn't start within ${TOURNAMENTS.too_late} minutes of its time.`,
  day_full: "The app had no room left that day for what it would write.",
  restored: "The app was restored from a backup while it was open or running.",
};
const KIND = { score: "By score", knockout: "Knockout", swiss: "Swiss rounds" } as const;

/** A time as the person's own clock says it, and in UTC, because a tournament goes by UTC. The day stands twice only where it is another one there. */
export function clockWords(iso: string, zone?: string) {
  const day = (timeZone?: string) => new Date(iso).toLocaleDateString("en", { weekday: "short", day: "numeric", month: "short", timeZone });
  const time = (timeZone?: string) => new Date(iso).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
  const [here, there] = [`${day(zone)}, ${time(zone)}`, `${day("UTC")}, ${time("UTC")}`];
  return here === there ? `${there} UTC` : `${here} your time (${day(zone) === day("UTC") ? time("UTC") : there} UTC)`;
}
const Clock = ({ time }: { time: string }) => <time dateTime={time}>{clockWords(time)}</time>;
const StateOf = ({ state }: { state: CupState }) => <State is={STATE[state].is}>{STATE[state].label}</State>;

/* ---- The page of all ---- */

type Listed = Cups["tournaments"][number];

export function TournamentsPage() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const cups = useData<Cups>(`${at}/tournaments`, 60_000);
  const may = mayCups(app);
  const list = setup.data?.tournaments ?? [];
  return (
    <Page
      title="Tournaments"
      about={<>Players sign up, play at a set time and win prizes from your game. A tournament can run once, every day or every week. <a href="/docs/tournaments">How tournaments work</a></>}
      action={may && list.length > 0 && list.length < TOURNAMENTS.set_up && <Go to="+new" icon="plus">New tournament</Go>}
    >
      <Loaded from={setup} height="24rem">
        {({ tournaments }) =>
          tournaments.length ? (
            <>
              <Loaded from={cups} height="8rem">{({ tournaments: all }) => <Editions all={all} />}</Loaded>
              <Lines list={tournaments} all={cups.data?.tournaments} reload={async () => void (await Promise.all([setup.reload(), cups.reload()]))} />
              {tournaments.some((one) => one.public) && <OnYourPage list={tournaments.filter((one) => one.public)} />}
            </>
          ) : (
            <Empty sign="tournament" title="No tournaments yet">
              <p className="quiet">Set one up, and players can sign up for it. They can play for the best score, in a bracket, or in rounds where nobody is out. ScoreRoost pairs them, runs the rounds and pays the prizes. Tournaments are off until you make one.</p>
              <Need of="tournaments" />
              <CheckFirst of="tournaments" />
              {may ? <div><Go to="+new" kind="main" icon="plus">New tournament</Go></div> : <p className="quiet">{whyNoCups(app)}{app.for_children && app.may.manage && <> <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></>}</p>}
            </Empty>
          )
        }
      </Loaded>
    </Page>
  );
}

/** What is open or runs, and what ended, over all tournaments. */
function Editions({ all }: { all: Listed[] }) {
  const every = all.flatMap(({ title, kind, editions }) => editions.map((one) => ({ ...one, title, kind })));
  const now = every.filter(({ state }) => state === "running" || state === "open").sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = every.filter(({ state }) => state === "done" || state === "cancelled").sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  return (
    <>
      <Part sign="dates" title="Now and next">
        {now.length ? <ul className="holds">{now.map((one) => <Edition key={one.id} one={one} />)}</ul> : <p className="quiet">Nothing is open or running. Each tournament below says when its next sign-up opens.</p>}
      </Part>
      {past.length > 0 && (
        <Part sign="audit" title="Ended">
          <ul className="holds">{past.map((one) => <Edition key={one.id} one={one} />)}</ul>
          <Fold title="How long they are kept">
            <p className="quiet small">The last {TOURNAMENTS.past} of each tournament show here. Everything about one is deleted {CUP_DAYS} days after its end.</p>
          </Fold>
        </Part>
      )}
    </>
  );
}

function Edition({ one }: { one: CupLine & { title: string; kind: Listed["kind"] } }) {
  const { app } = useApp();
  const open = one.state === "open";
  return (
    <li>
      <div className="stack tight">
        <h3 className="long"><Link className="whole" to={`run/${one.id}`}>{one.title}<span className="sr">, {one.starts_at.slice(0, 16).replace("T", " ")} UTC</span></Link></h3>
        <p className="small"><Clock time={one.starts_at} /> <span className="quiet">(<When time={one.starts_at} ahead={app.ahead} />)</span></p>
        <p className="quiet small">
          {KIND[one.kind]}, {open && !one.players ? "nobody has signed up yet" : `${count(one.players)} of ${count(one.most)} places taken`}
          {one.why && `. ${WHY[one.why]}`}
        </p>
      </div>
      <StateOf state={one.state} />
    </li>
  );
}

/**
 * When the next sign-up opens: "open" while one is, "full" while as many run as there can be, null when no start is left. The server plans it the same way (`nextStart` in worker/app-object/tournament.ts), and the list
 * only has what is open already.
 */
export function nextSignUp({ starts, repeats, sign_up_minutes }: TournamentLine, editions: CupLine[], now: number): number | "open" | "full" | null {
  if (editions.some(({ state }) => state === "open")) return "open";
  if (editions.filter(({ state }) => state === "running").length >= TOURNAMENTS.open) return "full";
  const first = Date.parse(starts);
  const every = { never: 0, day: 1440, week: 10_080 }[repeats] * 60_000;
  // A start that had a run gets no second one, also when that run was cancelled before it.
  const had = new Set(editions.map(({ starts_at }) => Date.parse(starts_at)));
  let start = first > now || !every ? first : first + (Math.floor((now - first) / every) + 1) * every;
  if (!every && had.has(start)) return null;
  while (every && had.has(start)) start += every;
  return start > now ? start - sign_up_minutes * 60_000 : null;
}

function Lines({ list, all, reload }: { list: TournamentLine[]; all?: Listed[]; reload: () => Promise<void> }) {
  const { app } = useApp();
  const may = mayCups(app);
  const beside = useOnOff("tournaments", reload);
  return (
    <Part sign="appSettings" title="Your tournaments">
      <p className="quiet">Each one opens its own sign-up at the times you set. Its runs are listed above.</p>
      <ul className="holds">{list.map((one) => <Line key={one.key} one={one} editions={all?.find(({ tournament }) => tournament === one.key)?.editions} beside={may ? beside(one) : undefined} />)}</ul>
      <Need of="tournaments" />
      <CheckFirst of="tournaments" />
      <p className="quiet small">{list.length} of {TOURNAMENTS.set_up} tournaments. One can't be deleted, only turned off. What is open or running then goes on to its end. {!may && whyNoCups(app)}</p>
    </Part>
  );
}

function Line({ one, editions, beside }: { one: TournamentLine; editions?: CupLine[]; beside?: { turn: ReactNode; wrong: ReactNode } }) {
  const { app } = useApp();
  const now = Date.now() + (app.ahead ?? 0);
  const next = one.off || !editions ? "open" : nextSignUp(one, editions, now);
  return (
    <li {...useNamed(`tournament-${one.key}`)}>
      <div className="stack tight">
        <h3 className="long">{one.title} <code className="quiet">{one.key}</code></h3>
        <p className="quiet small long"><Words>{one.reads}</Words></p>
        {next === "full" && <p className="small">{TOURNAMENTS.open} are running. The next sign-up opens when one of them ends, and a start that has passed by then is left out.</p>}
        {next === null && <p className="small">It has no other start. Change the date to run it again.</p>}
        {typeof next === "number" && <p className="small">{next > now ? <>Sign-up opens {clockWords(new Date(next).toISOString())}.</> : "Sign-up opens in a moment."}</p>}
        {!beside && one.off && <State is="none" icon="minus-circle">off</State>}
        {beside?.wrong}
      </div>
      {beside && <div className="row">{beside.turn}<Go to={one.key}>Change<span className="sr"> {one.title}</span></Go></div>}
    </li>
  );
}

/** The code for a page of the developer, with a public key of this app in it. */
function OnYourPage({ list }: { list: TournamentLine[] }) {
  const { app, at } = useApp();
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  const [chosen, setChosen] = useState(list[0]!.key);
  const key = list.some((one) => one.key === chosen) ? chosen : list[0]!.key;
  return (
    <Part sign="share" title="Show it on your page">
      <p className="quiet">This shows the matches and the players of a public tournament. Players whom you hid are left out.</p>
      <Fold title="The code for your page">
        {list.length > 1 && <Pick label="Tournament" value={key} onChange={setChosen} options={list.map((one) => ({ value: one.key, label: one.title }))} />}
        <Loaded from={keys} height="8rem">
          {({ keys }) => {
            const open = keys.find(({ revoked }) => revoked === null)?.key;
            return (
              <>
                {!open && <p>Make a public key first, and write it where the code says <code>PUBLIC_KEY</code>. <Link to={`/app/${app.id}/keys/public`}>Make a public key</Link></p>}
                <div className="short"><Code what="the code" wrap>{tournamentLines(location.origin, open ?? "PUBLIC_KEY", key)}</Code></div>
              </>
            );
          }}
        </Loaded>
        <p className="quiet small">It reads them again every minute.</p>
      </Fold>
    </Part>
  );
}

/* ---- One edition ---- */

type Read = Omit<CupPage, "next"> & { next: string | null }; // The number of a line. It goes into the next address as it is.
const NOTHING = ["unknown_tournament", "bad_request"];
const Back = () => <Go to={`/app/${useApp().app.id}/tournaments`} icon="arrow-left">Tournaments</Go>;
const NoCup = () => (
  <Page title="No tournament here" action={<Back />}>
    <p className="quiet">Everything about a tournament is deleted {CUP_DAYS} days after its end.</p>
  </Page>
);

export function EditionPage() {
  const { id } = useParams();
  const { app, at } = useApp();
  const path = `${at}/tournaments/${encodeURIComponent(id!)}`;
  const [every, setEvery] = useState<number>();
  const pages = usePaged<Read, CupEntrant, HTMLTableSectionElement>((from) => `${path}${from ? `?from=${from}` : ""}`, ({ players_list }) => players_list ?? [], (one) => one.player ?? one.handle, every);
  const state = pages.first.data?.state;
  useEffect(() => setEvery(state === "running" ? SOON : state === "open" ? 60_000 : undefined), [state]);
  const goods = useData<Rewards>(`${at}/setup`); // For the names of the fee and the prizes, and whether the tournament repeats.
  const [stopping, setStopping] = useState(false);
  const [leaving, setLeaving] = useState<CupEntrant>();
  const stop = useAct(async () => {
    const { given_back } = await api<{ given_back: number }>(`${path}/cancel`, { method: "POST", body: {} });
    await pages.again();
    setStopping(false);
    return given_back;
  }, (given_back) => (given_back ? `This run is cancelled. ${count(given_back)} ${given_back === 1 ? "player gets" : "players get"} the fee back.` : "This run is cancelled."));
  const remove = useAct(async ({ player, label }: CupEntrant) => {
    await api(`${path}/remove`, { method: "POST", body: { player } });
    await pages.again();
    setLeaving(undefined);
  }, (_, { label }) => `${label} is out of the tournament.`);
  if (pages.first.problem && NOTHING.includes(pages.first.problem.code)) return <NoCup />;
  return (
    <Page title={pages.first.data?.title ?? "Tournament"} action={<Back />}>
      <Loaded from={pages.first} height="32rem">
        {(cup) => {
          const goes = cup.state === "open" || cup.state === "running";
          const later = goods.data?.tournaments.some(({ key, repeats, off }) => key === cup.tournament && repeats !== "never" && !off);
          return (
            <>
              <About cup={cup} goods={goods} />
              {cup.kind === "knockout" && <Bracket cup={cup} />}
              {cup.kind === "swiss" && <Rounds cup={cup} path={path} />}
              <Entrants cup={cup} list={pages.list(cup as Read)} rows={pages.rows} onRemove={goes && app.may.clear ? setLeaving : undefined} />
              {pages.foot(cup as Read)}
              {cup.prizes.length > 0 && <Prizes cup={cup} goods={goods} />}
              {goes && app.may.clear && <div><Button kind="danger" icon={SIGN.stop} onClick={() => setStopping(true)}>Cancel this run</Button></div>}
              {stopping && (
                <Ask title={`Cancel the run of ${clockWords(cup.starts_at)}?`} yes="Cancel this run" busy={stop.busy} problem={stop.problem} onYes={stop.act} onNo={() => (setStopping(false), stop.clear())}>
                  <p>{cup.players ? `It ends now for ${cup.players === 1 ? "its 1 player" : `all ${count(cup.players)} players`}, and nobody gets a prize. ` : "It ends now. Nobody has signed up. "}{cup.fee && cup.players ? "The fees go back. " : ""}You can't undo it.</p>
                  {later && <p>Later runs still go ahead. To stop those too, turn the tournament off on the Tournaments page.</p>}
                </Ask>
              )}
              {leaving && (
                <Ask title={`Take ${leaving.label} out?`} yes="Take them out" busy={remove.busy} problem={remove.problem} onYes={() => remove.act(leaving)} onNo={() => (setLeaving(undefined), remove.clear())}>
                  <p>{cup.state === "open" ? `Their place is free again.${cup.fee ? " They get their fee back." : ""} They can't sign up for this one again by themselves.` : `${cup.kind === "score" ? "They lose their score and their place, and can't sign up again by themselves." : `They lose the match they are in, and play no other.${cup.prizes.length ? " They still get the prize for the place they reached. To stop it, hide the player, or correct the result before the break is over." : ""}`}${cup.fee ? " They don't get their fee back." : ""} You can't undo it.`}</p>
                </Ask>
              )}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

type HasGoods = ReturnType<typeof useData<Goods>>;
function About({ cup, goods }: { cup: Read; goods: HasGoods }) {
  const { app } = useApp();
  const { state, kind, starts_at, ends_at, next_at, round, rounds, fee, players, most, least, why } = cup;
  const late = kind === "score" && state === "running" && ends_at !== null && Date.parse(ends_at) <= Date.now() + (app.ahead ?? 0); // Only a score from before the end still counts.
  return (
    <Part sign="dates" title={KIND[kind]} side={<StateOf state={state} />}>
      {why && <p>{WHY[why]}{fee && state === "cancelled" && " Everyone gets their fee back."}</p>}
      <dl className="facts small-facts">
        <div><dt>{state === "open" ? "Starts" : "Start"}</dt><dd><Clock time={starts_at} /></dd></div>
        <div><dt>Players</dt><dd>{count(players)} of {count(most)}</dd></div>
        {state === "running" && kind !== "score" && <div><dt>Round</dt><dd>{round} of {rounds}</dd></div>}
        {state === "running" && kind !== "score" && next_at && <div><dt>Next step</dt><dd><When time={next_at} ahead={app.ahead} /></dd></div>}
        {ends_at && state !== "open" && <div><dt>{state !== "running" || late ? "Ended" : kind === "score" ? "Ends" : "Ends by"}</dt><dd><Clock time={ends_at} /></dd></div>}
        <div><dt>Fee</dt><dd>{fee ? (goods.data ? giftWords(goods.data, [fee]) : `${count(fee.amount)} ${fee.currency}`) : "none"}</dd></div>
      </dl>
      {state === "open" && players < least && <p>It needs {count(least - players)} more {least - players === 1 ? "player" : "players"}, or it is cancelled at its start.</p>}
      {late && next_at && <p>Only scores from before the end still count. It's decided <When time={next_at} ahead={app.ahead} />.</p>}
      <Id what="tournament id">{cup.id}</Id>
    </Part>
  );
}

/** "Place 1", "Places 2 to 4": each prize begins after the one before. */
export const prizePlaces = (prizes: { to: number }[]) => prizes.map(({ to }, i) => [i ? prizes[i - 1]!.to + 1 : 1, to] as const).map(([from, to]) => (from === to ? `Place ${to}` : `Places ${from} to ${to}`));
function Prizes({ cup: { prizes, state }, goods }: { cup: Read; goods: HasGoods }) {
  const places = prizePlaces(prizes);
  return (
    <Part sign="gives" title="Prizes">
      <Loaded from={goods} height="6rem">
        {(goods) => (
          <dl className="cup-prizes">
            {prizes.map(({ to, gives }, i) => <div key={to}><dt>{places[i]}</dt><dd className="long">{giftWords(goods, gives as Parameters<typeof giftWords>[1])}</dd></div>)}
          </dl>
        )}
      </Loaded>
      <p className="quiet small">{state === "cancelled" ? "Nobody got a prize." : "Everyone who shares a place gets its prize."}</p>
    </Part>
  );
}

/* ---- Matches ---- */

type Side = CupMatch["a"];
export const nameOf = (side: Side) => (!side ? "nobody" : "deleted" in side ? "a deleted player" : "hidden" in side ? "a hidden player" : side.label);
const HOW: Record<string, string> = {
  played: "Played",
  bye: "No opponent",
  no_show: "Someone didn't come",
  forfeit: "Someone gave up",
  time: "Decided by the clock",
  gone: "A player left",
  fixed: "Corrected by a person",
};
/** One sentence for a screen reader, in place of the two lines of the drawing. */
export const matchWords = ({ a, b, wins, winner }: CupMatch) => !a !== !b ? `${nameOf(a ?? b)} has no opponent` : `${nameOf(a)} against ${nameOf(b)}, ${winner === null ? `${wins.join(" to ")}, still open` : winner === "draw" ? "a draw" : winner === "nobody" ? "nobody won" : `${nameOf(winner === "a" ? a : b)} won ${(winner === "a" ? wins : [...wins].reverse()).join(" to ")}`}`;

/** `wins`: null where there was nobody to play. */
const Row = ({ side, wins, won }: { side: Side; wins: number | null; won: boolean }) => (
  <span className={won ? "won" : side ? "" : "quiet"}>
    <span className="mono quiet">{side && "seed" in side ? side.seed : ""}</span>
    <bdi>{nameOf(side)}</bdi>
    {won && <Icon name="check" />}
    <span className="mono">{side && wins}</span>
  </span>
);
function Tie({ one }: { one: CupMatch }) {
  const { app } = useApp();
  const { match, a, b, wins, winner, how, ends_at } = one;
  const inner = (
    <>
      <span className="sr">Match {match}: {matchWords(one)}</span>
      <span className="tie-rows" aria-hidden="true">
        <Row side={a} wins={b && (wins[0] ?? 0)} won={winner === "a"} />
        <Row side={b} wins={a && (wins[1] ?? 0)} won={winner === "b"} />
      </span>
      <span className="quiet small">{winner === null ? ends_at ? <>Ends <When time={ends_at} ahead={app.ahead} /></> : "Open" : winner === "draw" ? "A draw" : (how && HOW[how]) ?? "Decided"}</span>
    </>
  );
  return <li>{a && b ? <Link className="tie" to={match}>{inner}</Link> : <div className="tie">{inner}</div>}</li>;
}

/** "Final", "Semifinals", "Quarterfinals", and a number before those. */
export const roundName = (round: number, rounds: number) => ["Final", "Semifinals", "Quarterfinals"][rounds - round] ?? `Round ${round}`;
const WIDE = 8; // A round with more matches is too tall beside the others, so rounds show one at a time.

/** Every round as a column. On a small screen, and in a large tournament, one round at a time. */
function Bracket({ cup }: { cup: Read }) {
  const rounds = cup.rounds ?? 0;
  const now = cup.round || 1;
  const [chosen, setChosen] = useState<number>();
  const shown = chosen ?? now;
  const matches = cup.matches ?? [];
  if (!matches.length) return <Part sign="tournament" title="Bracket"><p className="quiet">{cup.state === "cancelled" ? "It was cancelled before a match was paired." : "The bracket is drawn when it starts."}</p></Part>;
  const all = Array.from({ length: rounds }, (_, i) => i + 1);
  return (
    <Part sign="tournament" title="Bracket">
      <div className={`bracket ${matches.filter(({ round }) => round === 1).length > WIDE ? "one" : ""}`}>
        {rounds > 1 && <Pick label="Round" value={String(shown)} onChange={(to) => setChosen(Number(to))} options={all.map((round) => ({ value: String(round), label: roundName(round, rounds) }))} />}
        <div className="scroll" tabIndex={0} role="group" aria-label="All rounds of the bracket">
          <ol className="rounds">
            {all.map((round) => {
              const list = matches.filter((one) => one.round === round);
              return (
                <li key={round} className={round === shown ? "shown" : ""}>
                  <h3>{roundName(round, rounds)}{round === now && cup.state === "running" && <span className="quiet small"> now</span>}</h3>
                  {list.length ? <ol className="ties">{list.map((one) => <Tie key={one.match} one={one} />)}</ol> : <p className="quiet small">{cup.state === "running" ? "Paired after the round before." : "Not played."}</p>}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </Part>
  );
}

/** Swiss: one round at a time. The one that is on comes with the page, and another is read when it is chosen. */
function Rounds({ cup, path }: { cup: Read; path: string }) {
  const now = cup.round || 0;
  const [chosen, setChosen] = useState<number>();
  const shown = chosen ?? now;
  const other = useData<CupPage>(now && shown !== now ? `${path}?round=${shown}` : null);
  const from = shown === now ? { data: cup as Pick<CupPage, "matches">, reload: () => {} } : other;
  if (!now) return <Part sign="tournament" title="Rounds"><p className="quiet">{cup.state === "cancelled" ? "It was cancelled before a match was paired." : "The first round is paired when it starts."}</p></Part>;
  return (
    <Part sign="tournament" title="Rounds">
      {now > 1 && <Pick label="Round" value={String(shown)} onChange={(to) => setChosen(Number(to) === now ? undefined : Number(to))} options={Array.from({ length: now }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />}
      <Loaded from={from} height="12rem">{({ matches = [] }) => <ol className="ties side" aria-label={`Matches of round ${shown}`}>{matches.map((one) => <Tie key={one.match} one={one} />)}</ol>}</Loaded>
      <p className="quiet small">Nobody is out after a loss. A win gives 2 points and a draw 1. With equal points, whoever met the stronger players is first.</p>
    </Part>
  );
}

function Entrants({ cup, list, rows, onRemove }: { cup: Read; list: CupEntrant[]; rows: React.RefObject<HTMLTableSectionElement | null>; onRemove?: (one: CupEntrant) => void }) {
  const { app } = useApp();
  if (!list.length) return <Part sign="players" title="Players"><p className="quiet">{cup.state === "open" ? "Nobody has signed up yet." : "Nobody was in it."}</p></Part>;
  const [score, points, seeds] = [cup.kind === "score", cup.kind === "swiss" && cup.state !== "open", list.some(({ seed }) => seed !== undefined)];
  return (
    <Part sign="players" title="Players">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Player</th>
            {seeds && <th scope="col" className="n">Seed</th>}
            {score && <th scope="col" className="n">Score</th>}
            {points && <th scope="col" className="n">Points</th>}
            {onRemove && <th scope="col"><span className="sr">Take out</span></th>}
          </tr>
        </thead>
        <tbody ref={rows}>
          {list.map((one) => (
            <tr key={one.player}>
              <td data-name="Place">{one.place ? nth(one.place) : <span className="quiet">none yet</span>}</td>
              <td data-name="Player">
                <Link className="whole long" to={`/app/${app.id}/players#${encodeURIComponent(one.player!)}`}><bdi>{one.label}</bdi></Link>
                {one.out !== undefined && <> <State is="none" icon="minus-circle">{score ? "left" : `left in round ${one.out}`}</State></>}
                {one.hidden && <> <State is="none" icon={SIGN.secret}>hidden</State></>}
              </td>
              {seeds && <td data-name="Seed" className="n">{one.seed}</td>}
              {score && <td data-name="Score" className="n">{one.score === null || one.score === undefined ? <span className="quiet">none</span> : count(one.score)}</td>}
              {points && <td data-name="Points" className="n">{one.points}</td>}
              {onRemove && <td className="end">{(one.out === undefined || (score && typeof one.score === "number")) && <Button kind="danger" onClick={() => onRemove(one)}>Take out<span className="sr"> {one.label}</span></Button>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {score && onRemove && <p className="quiet small">A score that you take off its board still counts here. Take the player out, and the others move up.</p>}
    </Part>
  );
}

/* ---- One match ---- */

const ROOM = { open: "waiting for players", running: "being played", waits: "needs a result", over: "ended" } as const;

export function CupMatchPage() {
  const { id, match } = useParams();
  const { app, at } = useApp();
  const path = `${at}/tournaments/${encodeURIComponent(id!)}`;
  const round = Number(match!.split("-")[0]) || 1;
  const [every, setEvery] = useState<number>();
  const read = useData<CupPage>(`${path}?round=${round}`, every);
  const state = read.data?.state;
  useEffect(() => setEvery(state === "running" ? SOON : state === "open" ? 60_000 : undefined), [state]); // Nothing changes one that ended.
  const one = read.data?.matches?.find((one) => one.match === match);
  const back = <Go to={`/app/${app.id}/tournaments/run/${id}`} icon="arrow-left">{read.data?.title ?? "The tournament"}</Go>;
  if (read.problem && NOTHING.includes(read.problem.code)) return <NoCup />;
  if (read.data && !one)
    return (
      <Page title="No match here" action={back}>
        <p className="quiet">This tournament has no match {match}, or it isn't paired yet.</p>
      </Page>
    );
  return (
    <Page title={`Match ${match}`} action={back}>
      <Loaded from={read} height="24rem">
        {(cup) => {
          const { a, b, wins, winner, how, ends_at } = one!;
          const live = cup.state === "running" && cup.round === round;
          return (
            <>
              <Part sign="tournament" title={cup.kind === "knockout" ? roundName(round, cup.rounds ?? round) : `Round ${round}`} side={<State is={winner === null ? "wait" : "good"}>{winner === null ? "open" : "decided"}</State>}>
                <table className="table">
                  <caption className="sr">{matchWords(one!)}</caption>
                  <thead><tr><th scope="col">Player</th><th scope="col" className="n">Seed</th><th scope="col" className="n">Games won</th><th scope="col">Result</th></tr></thead>
                  <tbody>
                    {([["a", a, wins[0]], ["b", b, wins[1]]] as const).map(([of, side, won]) => (
                      <tr key={of}>
                        <td data-name="Player">{side && "player" in side && side.player ? <Link className="whole long" to={`/app/${app.id}/players#${encodeURIComponent(side.player)}`}><bdi>{side.label}</bdi></Link> : <span className="quiet">{nameOf(side)}</span>}</td>
                        <td data-name="Seed" className="n">{side && "seed" in side ? side.seed : ""}</td>
                        <td data-name="Games won" className="n">{won ?? 0}</td>
                        <td data-name="Result">{winner === of ? <State is="good">won</State> : winner === null ? "open" : winner === "draw" ? "a draw" : "lost"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="quiet small">
                  Best of {cup.best_of}. {winner === null ? ends_at && <>The clock decides it <When time={ends_at} ahead={app.ahead} />.</> : how && `${HOW[how] ?? "Decided"}.`}
                </p>
              </Part>
              {a && b && <RoomsOf path={path} match={match!} goes={cup.state === "running"} />}
              {live && a && b && <Fix cup={cup} one={one!} path={path} reload={read.reload} />}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** The live rooms of a match, or a sentence that the server sends the results. */
function RoomsOf({ path, match, goes }: { path: string; match: string; goes: boolean }) {
  const { app } = useApp();
  const rooms = useData<CupRooms>(`${path}/rooms?match=${match}`, goes ? 60_000 : undefined);
  return (
    <Part sign="room" title="Rooms">
      <Loaded from={rooms} height="5rem">
        {({ kind, rooms }) =>
          !kind ? (
            <p className="quiet">Your server sends the result of each game, so this match has no room.</p>
          ) : rooms.length ? (
            <ul className="holds">
              {rooms.map(({ room, state, game, made_at }) => (
                <li key={room}>
                  <div className="stack tight">
                    <b>Game {game}</b>
                    <p className="quiet small">Made <When time={made_at} />, {ROOM[state]}</p>
                  </div>
                  <Go to={`/app/${app.id}/rooms/match/${room}`}>Open<span className="sr"> the room of game {game}</span></Go>
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet">There's no room now. One opens when a player joins, and it is deleted 7 days after it ended.</p>
          )
        }
      </Loaded>
    </Part>
  );
}

type Reason = keyof typeof FIX_REASONS;
/** A person says who won, with a reason from a list. It asks before it sends, because the next round is paired from it. */
function Fix({ cup, one: { match, a, b, winner }, path, reload }: { cup: CupPage; one: CupMatch; path: string; reload: () => Promise<void> }) {
  const { app } = useApp();
  const sides = ([["a", a], ["b", b]] as const).flatMap(([of, side]) => (side && "player" in side && side.player && of !== winner ? [{ value: side.player, label: side.label }] : []));
  const [chosen, setWho] = useState<string>("");
  const [why, setWhy] = useState<Reason>("result");
  const [asked, setAsked] = useState(false);
  const to = sides.find(({ value }) => value === chosen) ?? (sides.length === 1 ? sides[0] : undefined);
  const save = useAct(async (player: string) => {
    try {
      const { duplicate } = await api<CupSaid>(`${path}/fix`, { method: "POST", body: { match, winner: player, reason: why } });
      await reload();
      return duplicate;
    } finally {
      setAsked(false); // What went wrong stands beside the form.
    }
  }, (duplicate) => (duplicate ? "They had won already, so nothing changed." : "The result is changed."));
  if (!app.may.manage || app.status !== "live") return <p className="quiet">{app.status === "live" ? `An owner or an admin of ${app.workspace.name} can correct who won.` : "This app takes no change now."}</p>;
  const submit = (e: FormEvent) => (e.preventDefault(), to && setAsked(true));
  return (
    <Part sign="waiting" title="Correct who won">
      <form className="stack" onSubmit={submit}>
        <p className="quiet">You can do this until the break after round {cup.round} is over. Then the next round is paired, and the result stays.</p>
        {sides.length ? (
          <>
            <Pick label="Who won" value={to?.value ?? ""} onChange={setWho} options={sides} />
            <Pick label="Why" hint="Your studio sees the reason under Changes, without the players." value={why} onChange={setWhy} options={(Object.keys(FIX_REASONS) as Reason[]).map((value) => ({ value, label: FIX_REASONS[value] }))} />
            {save.problem && <Wrong>{save.problem.message}</Wrong>}
            <div><Button type="submit" disabled={!to}>Change the result</Button></div>
          </>
        ) : (
          <p>The other player isn't here any more, so nobody else can win.</p>
        )}
      </form>
      {asked && to && (
        <Ask title={`Let ${to.label} win?`} yes="Change the result" calm busy={save.busy} onYes={() => save.act(to.value)} onNo={() => setAsked(false)}>
          <p>{FIX_REASONS[why]}. {cup.kind === "knockout" ? "They go on to the next round, and the other player is out." : "They get the 2 points of this match."} You can correct it again until the break is over.</p>
        </Ask>
      )}
    </Part>
  );
}

/* ---- One player ---- */

/** The tournaments of one player, on their page. */
export function TournamentsOf({ player }: { player: string }) {
  const { app, at } = useApp();
  const read = usePost(() => api<{ tournaments: CupOfPlayer[] }>(`${at}/players/tournaments`, { method: "POST", body: { player } }));
  if (read.problem) return <Part sign="tournament" title="Tournaments"><Trouble problem={read.problem} retry={read.reload} /></Part>;
  if (!read.data?.tournaments.length) return null; // Most apps have none, so this stays quiet while it reads too.
  return (
    <Part sign="tournament" title="Tournaments">
      <ul className="holds">
        {read.data.tournaments.map(({ id, title, starts_at, state, place, out, fee, paid, score, points }) => (
          <li key={id}>
            <div className="stack tight">
              <h3 className="long"><Link className="whole" to={`/app/${app.id}/tournaments/run/${id}`}>{title}</Link></h3>
              <p className="quiet small"><Clock time={starts_at} /></p>
              <p className="small">
                {[
                  out !== null ? "Left" : place ? `${nth(place)} place` : "No place yet",
                  ...(score !== undefined && score !== null ? [`score ${count(score)}`] : []),
                  ...(points !== undefined ? [`${points} ${points === 1 ? "point" : "points"}`] : []),
                  ...(fee ? [`paid a fee of ${count(fee)}`] : []),
                  ...(paid ? [state === "cancelled" ? "got the fee back" : "got a prize"] : []),
                ].join(", ")}
              </p>
            </div>
            <StateOf state={state} />
          </li>
        ))}
      </ul>
    </Part>
  );
}
