import { type ReactNode, useState } from "react";
import { Link, useLocation } from "react-router";
import type { PublicKeyLine, Rewards, SourceLine, SourceStats, Stats } from "../worker/contract";
import { PLATFORMS, STORES, partsOf } from "../worker/listing-words";
import { ONLINE } from "../worker/numbers";
import { askFirst, openLines } from "../worker/open-lines";
import { useData } from "./api";
import { short, useApp } from "./app";
import { Need } from "./privacy";
import { type Bar, Bars, Lines } from "./chart";
import { SourcePick, platformName, sourceName, useSources } from "./shared";
import { Code, Empty, Figure, Fold, Go, Icon, Loaded, Meter, Page, Part, Pick, Signed, State, Views, count, useWayTo } from "./ui";
import { APP_VIEWS } from "./views";

const SPANS = { 7: "7 days", 30: "30 days", 90: "90 days", 364: "12 months" };
type Span = keyof typeof SPANS;
const NOT_YET = "not counted yet";
const told = (n: number | null) => (n === null ? NOT_YET : count(n));
const COUNTRIES = new Intl.DisplayNames("en", { type: "region" });

/** Counts of the game, of the days that the person picks, and of one platform or store if they pick one. Nothing here names a player. */
export function Analytics() {
  const { app, at } = useApp();
  const [span, setSpan] = useState<`${Span}`>("30");
  const days = Number(span) as Span;
  const [source, setSource] = useState("");
  const base = `/app/${app.id}/analytics`;
  const here = useLocation().pathname === `${base}/online`; // Then its place is there while we read whether it is on, and it needs none of the counts.
  const stats = useData<Stats | SourceStats>(here ? null : `${at}/stats?${new URLSearchParams({ days: span, ...(source && { source }) })}`);
  const sources = useSources(stats.data);
  const setup = useData<Rewards>(`${at}/setup`);
  /** One view of the counts, with what can be picked for it above them. */
  const view = (show: (data: Stats | SourceStats, whole?: Stats) => ReactNode, { spans = true, about }: { spans?: boolean; about?: ReactNode }) => (
    <>
      <div className="row">
        {spans && <Pick label="Which days" value={span} onChange={setSpan} options={Object.entries(SPANS).map(([value, label]) => ({ value: value as `${Span}`, label }))} />}
        <SourcePick sources={sources} least={1} value={source} onChange={setSource} />
      </div>
      {source && (
        <div className="stack tight">
          <p className="quiet">These are the numbers for {sourceName(partsOf(source))} alone.</p>
          <Fold title="What is different for one platform">
            <p className="quiet">Days before your game first named a platform show 0. New players are those whose first event ever came from there. On that day they aren't returning on any other platform, so new and returning can add up to less than active. Countries, unique visitors and where players stop aren't shown by platform.</p>
          </Fold>
        </div>
      )}
      <Loaded from={stats} height="60vh">{(data) => show(data, "goals" in data ? data : undefined)}</Loaded>
      {about && (
        <Fold title="How this is counted">
          {about}
          {!app.for_children && <p className="quiet">An event counts for a platform and a store only when your game names them. Where a player plays is stored with the player. <a href="/docs/stats#sources">How to send them</a></p>}
          <p className="quiet">A day here is a day in UTC{app.test_of ? ", by the real clock and not by the clock of this test app" : ""}.</p>
        </Fold>
      )}
    </>
  );
  return (
    <Page title="Analytics" about="Who plays, who comes back, and what players do.">
      <Views
        label="Analytics"
        base={base}
        views={APP_VIEWS.analytics}
        show={{
          "": () =>
            view(
              (data, whole) => (
                <>
                  <Tallies data={data} days={days} />
                  <PlayersByDay data={data} days={days} />
                  {whole && <BySource sources={whole.sources} days={days} />}
                </>
              ),
              {
                about: (
                  <>
                    <p className="quiet">Players are counted from the events you send. Active means that the player sent an event or played a match on that day. A week starts on Monday and a month on the 1st. Someone who only signed in, chose a name or was imported isn't counted here, but is on the <Link to={`/app/${app.id}/players`}>Players page</Link>.</p>
                    <p className="quiet">A player is new on the day their first event arrives. The Players page and “Coming back” use the time in the event, so they can differ when you send old results. Imported players and merged guests are left out of the new ones. Return visits count a player once for each day they came back, so there can be more of them than players.</p>
                    {(sources?.length ?? 0) > 0 && <p className="quiet">On their first day in your game, players are new on the platform where they started, and neither new nor returning on the others. In the list by source, new players, return visits and opens are of the days that you picked. A platform without a store is for what your game sent without one.</p>}
                  </>
                ),
              },
            ),
          "coming-back": () => view((data, whole) => <ComeBack weeks={data.weeks} there={whole ? "" : " there"} />, { spans: false }),
          actions: () =>
            view(
              (data, whole) => (
                <>
                  <Does data={data} days={days} />
                  {whole && <Stops goals={whole.goals} />}
                </>
              ),
              { about: <p className="quiet">Actions are totals for each day, by the day on which the event came in. No player is stored with them. What a rule did, and what came from another app of your studio, is left out.</p> },
            ),
          opens: () =>
            view(
              (data, whole) => (
                <>
                  <OpensOf data={data} days={days} />
                  {whole && <VisitorsByDay data={whole} days={days} />}
                  {app.may.manage && app.status === "live" && !app.for_children && setup.data && !setup.data.unique_visitors && (
                    <p className="quiet small">To count different people in a web game, <Link to={`/app/${app.id}/settings/players#visitors`}>turn on unique visitors</Link>.</p>
                  )}
                </>
              ),
              {
                about: (
                  <>
                    <p className="quiet">An open is a count: the day, the country, the platform, the store and how many. An open without a platform counts as Other. We follow no person, and store no player, IP address or browser with it.</p>
                    {stats.data && "goals" in stats.data && stats.data.visitors_month !== null && <p className="quiet">Unique visitors are only the people who said yes in your web game, so the real number is higher. Another browser counts as another visitor. Days cannot be added up, because the same person can come on each of them.</p>}
                    <p className="quiet">Anybody with your public key can send opens, so read them as a trend. Too many from one visitor, or over their part of the day, are left out.</p>
                  </>
                ),
              },
            ),
          online: app.status === "live" && (setup.data ? setup.data.online : here) && (() => <OnlineNow />),
        }}
      />
    </Page>
  );
}

/** The answer of a chart in words, worked out from its own numbers. */
const Says = ({ children }: { children: ReactNode }) => <p className="says">{children}</p>;
const players = (n: number) => `${count(n)} ${n === 1 ? "player" : "players"}`;
/** ", 3 more than last week". Nothing when the time before was not counted. */
const than = (now: number, was: number | null, when: string) => (was === null ? "" : now === was ? `, as many as ${when}` : `, ${count(Math.abs(now - was))} ${now > was ? "more" : "fewer"} than ${when}`);

/** What it was before, and how much it moved. Nothing when that was not counted. */
const Against = ({ now, was, when }: { now: number | null; was: number | null; when: string }) => {
  if (now === null || was === null) return null;
  const moved = was ? Math.round(((now - was) / was) * 100) : 0;
  return <span className="quiet small">{count(was)} {when}{was > 0 && `, ${moved > 0 ? "+" : ""}${moved}%`}</span>;
};

const Tally = ({ name, now, children }: { name: string; now: number | null; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd className="now">{now === null ? <span className="quiet small">{NOT_YET}</span> : <Figure n={now} />}</dd>
    <dd className="stack tight">{children}</dd>
  </div>
);

function Tallies({ data, days }: { data: Stats | SourceStats; days: Span }) {
  const { app } = useApp();
  const { active, span, before, new_from, opens_from, days: list } = data;
  const visitors_month = "visitors_month" in data ? data.visitors_month : null;
  const then = `in the ${days} days before`;
  const from = (day: string | null) => day !== null && day > list[0]!.day && <span className="quiet small">Counted from {short(day)}</span>;
  return (
    <Part sign="players" title="At a glance" alone>
      <Says>{!active.week && !active.today ? "Nobody has played this week yet." : active.week === null ? `${players(active.today)} played today so far.` : `${players(active.week)} played this week${than(active.week, active.week_before, "by this day last week")}.`}</Says>
      <dl className="tallies">
        <Tally name="Active today, so far" now={active.today}><span className="quiet small">{count(active.yesterday)} on all of yesterday</span></Tally>
        <Tally name="Active since Monday" now={active.week}><Against now={active.week} was={active.week_before} when="by this day last week" /></Tally>
        <Tally name="Active since the 1st" now={active.month}><Against now={active.month} was={active.month_before} when="by this day last month" /></Tally>
        <Tally name={`New in ${days} days`} now={span.new}>{(span.new !== null && from(new_from)) || <Against now={span.new} was={before.new} when={then} />}</Tally>
        <Tally name={`Return visits in ${days} days`} now={span.returning}>
          {(span.returning !== null && from(new_from)) || <Against now={span.returning} was={before.returning} when={then} />}
          <span className="quiet small">One a day for each player</span>
        </Tally>
        <Tally name={`Opens in ${days} days`} now={span.opens}>
          {opens_from === null && "goals" in data ? <Link className="small" to={`/app/${app.id}/analytics/opens`}>Add the code that counts them</Link> : from(opens_from) || <Against now={span.opens} was={before.opens} when={then} />}
        </Tally>
        {visitors_month !== null && <Tally name="Unique visitors this month" now={visitors_month}><span className="quiet small">Only those who said yes</span></Tally>}
      </dl>
    </Part>
  );
}

/** Each platform and store beside the others. Only those with a player or an open in these days. */
function BySource({ sources, days }: { sources: SourceLine[]; days: Span }) {
  if (!sources.length) return null;
  const columns: [name: string, of: (line: SourceLine) => number][] = [
    ["Active today", ({ active }) => active.today],
    ["This week", ({ active }) => active.week],
    ["This month", ({ active }) => active.month],
    ["New", (line) => line.new],
    ["Return visits", ({ returning }) => returning],
    ...(sources.some(({ opens }) => opens !== null) ? [["Opens", ({ opens }: SourceLine) => opens ?? 0] as [string, (line: SourceLine) => number]] : []),
  ];
  return (
    <Part sign="app" title="By source">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Source</th>
            {columns.map(([name]) => <th key={name} scope="col" className="n">{name}</th>)}
          </tr>
        </thead>
        <tbody>
          {sources.map((line) => (
            <tr key={line.source}>
              <td data-name="Source">{sourceName(line)}</td>
              {columns.map(([name, of]) => <td key={name} data-name={name} className="n">{count(of(line))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="quiet small">Someone who plays on two of these counts in both, and once in the total. Return visits count each player once a day.</p>
    </Part>
  );
}

/** The number that everybody can read with the public key, and no more than that: who is online is on no page of ours. */
export function OnlineNow() {
  const { app, at } = useApp();
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  const key = keys.data?.keys.find(({ revoked }) => revoked === null)?.key;
  const now = useData<{ online: number | null }>(key ? `/v1/public/${key}/online` : null, 60_000);
  return (
    <Part sign="online" title="Online now" alone>
      {keys.data && !key ? (
        <p className="quiet">Your game needs a public key before anyone can be online. <Link to={`/app/${app.id}/keys/public`}>{app.may.manage ? "Make a public key" : "See the keys"}</Link></p>
      ) : (
        <Loaded from={key ? now : { ...keys, data: undefined }} height="5rem">
          {({ online }) => (
            <>
              <p className="online-now">{online === null ? `Fewer than ${ONLINE.least} players` : <><Figure n={online} /> players</>}</p>
              <p className="quiet small">Only players who turned on their online status count, so more can be playing. The number is rounded down to tens. It can be a few minutes late.{online === null && ` Below ${ONLINE.least} we give no number, so a small game doesn't show who is there.`}</p>
            </>
          )}
        </Loaded>
      )}
    </Part>
  );
}

type Day = SourceStats["days"][number];
/** A year has a bar for each 7 days, or a phone could not show one. A number that was not counted on one of them is not known for all. */
function barsOf(days: Day[]) {
  if (days.length <= 90) return days;
  const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  return Array.from({ length: Math.ceil(days.length / 7) }, (_, i) =>
    days.slice(i * 7, i * 7 + 7).reduce((all, day) => ({ day: all.day, active: all.active + day.active, new: add(all.new, day.new), returning: add(all.returning, day.returning), opens: add(all.opens, day.opens) })),
  );
}
const nameOf = (day: string, days: Span) => (days === 364 ? new Date(day).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : short(day));
const EACH_WEEK = "Each bar is 7 days added up, from the day it names.";

function PlayersByDay({ data, days }: { data: Stats | SourceStats; days: Span }) {
  const whole = "goals" in data; // On one source, somebody can have their first day without being new there.
  const year = days === 364;
  const best = data.days.reduce((most, line) => (line.active > most.active ? line : most));
  const bars = barsOf(data.days).map((line): Bar => ({
    name: nameOf(line.day, days),
    value: line.active,
    part: line.returning,
    cells: [told(line.new), told(line.returning), count(line.active)],
    about: line.new === null ? <span>{count(line.active)} active, new players {NOT_YET}</span> : <><span>{count(line.new)} new</span><span>{told(line.returning)} returning</span>{!whole && <span>{count(line.active)} active</span>}</>,
  }));
  return (
    <Part sign="player" title="New and returning players">
      <Says>{!best.active ? "Nobody played in these days." : `${data.span.new === null ? "" : `${players(data.span.new)} ${data.span.new === 1 ? "was" : "were"} new${whole ? "" : " there"}${data.new_from !== null && data.new_from > data.days[0]!.day ? ` since ${short(data.new_from)}` : ` in these ${SPANS[days]}`}. `}The busiest day was ${nameOf(best.day, days)}, with ${players(best.active)}.`}</Says>
      {best.active > 0 && <Bars what={`New and returning players, ${year ? "by 7 days" : "by day"}, in UTC`} names={[year ? "7 days from" : "Day", "New", "Returning", year && whole ? "Both" : "Active"]} parts={["Returning", whole ? "New" : "First day in the game"]} bars={bars} note={year ? `${EACH_WEEK} A player counts once for each day they played.` : undefined} />}
    </Part>
  );
}

/** Only of those who said yes. A year shows bars of 7 days, and visitors cannot be added up. */
function VisitorsByDay({ data, days }: { data: Stats; days: Span }) {
  if (data.visitors_month === null) return null;
  const bars = data.days.map(({ day, visitors }): Bar => ({ name: nameOf(day, days), value: visitors ?? 0, cells: [told(visitors)], about: <span>{visitors === null ? `Unique visitors ${NOT_YET}` : `${count(visitors)} unique ${visitors === 1 ? "visitor" : "visitors"}`}</span> }));
  return (
    <Part sign="viewer" title="Unique visitors of your web game">
      <Says>{count(data.visitors_month)} unique {data.visitors_month === 1 ? "visitor" : "visitors"} this month, of those who said yes.</Says>
      {days === 364 ? <p className="quiet">Choose 90 days or fewer to see them. They cannot be added up over more than one day.</p> : <Bars what="Unique visitors, by day, in UTC" names={["Day", "Unique visitors"]} bars={bars} />}
    </Part>
  );
}

function OpensOf({ data, days }: { data: Stats | SourceStats; days: Span }) {
  const [code, setCode] = useState(false); // Whether the code was opened. It reads more, so not before.
  useWayTo("code"); // From the switch for unique visitors.
  const whole = "goals" in data ? data : undefined;
  if (!whole && !data.span.opens) return <Empty title="No opens from there in these days"><p className="quiet">An open counts here when your game names its platform.</p></Empty>;
  if (data.opens_from === null)
    return (
      <Part sign="stats" title="Count how often your game is opened" id="code">
        <p className="quiet">Add some code where your game starts. From then on you see opens by day, country and platform here.</p>
        <OpenLine />
      </Part>
    );
  const year = days === 364;
  const sum = data.span.opens ?? 0;
  const bars = barsOf(data.days).map(({ day, opens }): Bar => ({ name: nameOf(day, days), value: opens ?? 0, cells: [told(opens)], about: <span>{opens === null ? `Opens ${NOT_YET}` : `${count(opens)} ${opens === 1 ? "open" : "opens"}`}</span> }));
  const countries = whole && [
    ...whole.countries.map(({ country, opens }) => ({ name: country === "unknown" ? "Unknown" : (COUNTRIES.of(country) ?? country), n: opens })),
    ...(whole.other_countries ? [{ name: "Other countries", n: whole.other_countries }] : []),
  ];
  const platforms = whole?.platforms.map(({ platform, opens }) => ({ name: platformName(platform), n: opens })) ?? [];
  return (
    <>
      <Part sign="stats" title="Opens" id="code" alone>
        <Says>{sum ? `Your game was opened ${count(sum)} ${sum === 1 ? "time" : "times"} ${data.opens_from > data.days[0]!.day ? `since ${short(data.opens_from)}` : `in these ${SPANS[days]}${than(sum, data.before.opens, `in the ${SPANS[days]} before`)}`}.` : "Nobody opened your game in these days."}</Says>
        <Bars what={`Opens, ${year ? "by 7 days" : "by day"}, in UTC`} names={[year ? "7 days from" : "Day", "Opens"]} bars={bars} note={year ? EACH_WEEK : undefined} />
        {whole && (
          <details onToggle={() => setCode(true)}>
            <summary>Show the code for your game</summary>
            {code && <OpenLine />}
          </details>
        )}
      </Part>
      {whole && countries && sum > 0 && (
        <>
          <Part sign="country" title="Countries">
            <Most lines={countries} sum={sum} />
            <Shares what="Country" of="Opens" lines={countries} sum={sum} />
            {whole.other_countries > 0 && <p className="quiet small">A country with fewer than 5 opens in these days is under “Other countries”. When only one is that small, the next smallest is there too.</p>}
          </Part>
          <Part sign="app" title="Platforms">
            <Most lines={platforms} sum={sum} />
            <Shares what="Platform" of="Opens" lines={platforms} sum={sum} />
          </Part>
        </>
      )}
    </>
  );
}

const FIRST = 10;
/** Never 0% for somebody, and never 100% while one is missing. */
const percent = (n: number, of: number) => (!n || !of ? "0%" : n === of ? "100%" : n / of < 0.01 ? "<1%" : `${Math.min(99, Math.round((n / of) * 100))}%`);
type Share = { name: string; n: number; more?: string };
/** Where most opens come from. Not what nobody named. */
const Most = ({ lines, sum }: { lines: Share[]; sum: number }) => {
  const top = lines.filter(({ name }) => !["Unknown", "Other", "Other countries"].includes(name)).reduce<Share | undefined>((most, line) => (line.n > (most?.n ?? 0) ? line : most), undefined);
  return top && lines.filter(({ n }) => n === top.n).length === 1 ? <Says>Most opens that we can place are from {top.name}: {percent(top.n, sum)} of all.</Says> : null;
};
function Shares({ what, of, lines, sum }: { what: string; of: "Opens" | "Players" | "Times"; lines: Share[]; sum: number }) {
  const table = (part: typeof lines) => (
    <table className="table shares">
      <thead>
        <tr>
          <th scope="col">{what}</th>
          <th scope="col"><span className="sr">Share as a bar</span></th>
          <th scope="col" className="n">{of}</th>
          <th scope="col" className="n">Share</th>
        </tr>
      </thead>
      <tbody>
        {part.map(({ name, n, more }) => (
          <tr key={`${name} ${more}`}>
            <td data-name={what} className="long">{name}{more && <span className="quiet small"> {more}</span>}</td>
            <td aria-hidden="true"><Meter at={sum && n / sum} /></td>
            <td data-name={of} className="n">{count(n)}</td>
            <td data-name="Share" className="n">{percent(n, sum)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      {table(lines.slice(0, FIRST))}
      {lines.length > FIRST && (
        <details>
          <summary>Show {lines.length - FIRST} more</summary>
          {table(lines.slice(FIRST))}
        </details>
      )}
    </>
  );
}

const GAMES = { web: "Web", unity: "Unity", godot: "Godot", server: "Server" };
type Game = keyof typeof GAMES;
const ABOUT: Record<Game, string> = {
  web: "Put it in the script of your game. The key must list the address of your website.",
  unity: "Call HasToAsk() when the game starts, and Answered() with the player's answer. Name the platform of the build.",
  godot: "Call has_to_ask() when the game starts, and answered() with the player's answer. Name the platform of the export.",
  server: "For a game with a server. Name the player's country and platform, or leave out what you do not know.",
};

/** The code that a game needs, with a public key of this app in it. */
function OpenLine() {
  const { app, at } = useApp();
  const closed = !!app.for_children; // Then an open from the game is not counted.
  const [chosen, setGame] = useState<Game>("web");
  const game = closed ? "server" : chosen;
  const setup = useData<Rewards>(`${at}/setup`);
  const unique = !!setup.data?.unique_visitors;
  const question = askFirst(unique);
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  return (
    <div className="stack">
      {closed ? <p>This app is made for children, so opens from the game are not counted. Your server can count them.</p> : <Pick label="Your game" hideLabel value={game} onChange={setGame} options={(Object.keys(GAMES) as Game[]).map((value) => ({ value, label: GAMES[value] }))} />}
      <Need of={game === "server" ? "server_opens" : unique && game === "web" ? "unique_visitors" : "opens"} />
      <Loaded from={setup.data ? keys : { ...keys, data: undefined, problem: setup.problem ?? keys.problem }} height="8rem">
        {({ keys }) => {
          const key = keys.find(({ revoked }) => revoked === null)?.key;
          return (
            <>
              <p className="quiet">{ABOUT[game]}</p>
              <div className="short"><Code what="the code" wrap>{openLines(location.origin, key ?? "PUBLIC_KEY", unique)[game]}</Code></div>
              {game === "web" && (
                <details>
                  <summary>The question for your players</summary>
                  <div className="stack">
                    <p className="quiet">Put this where a new player sees it. If your game has a consent tool already, leave it out and call <code>countOpen</code> with its answer.</p>
                    <Code what="the question" wrap>{question.html}</Code>
                    <p className="quiet">This goes after the code above. It keeps the answer for half a year.</p>
                    <div className="short"><Code what="the code of the question" wrap>{question.js}</Code></div>
                  </div>
                </details>
              )}
              {game === "server" ? (
                <p className="quiet small">It uses the secret key of your server.</p>
              ) : key ? (
                <p className="quiet small">Platforms: {[...Object.keys(PLATFORMS), "other"].join(", ")}. You can add a store, such as <code>&store=steam</code>: {Object.keys(STORES).join(", ")}.</p>
              ) : (
                <div className="row">
                  <Go to={`/app/${app.id}/keys/public`}>{app.may.manage ? "Make a public key first" : "See the public keys"}</Go>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

/** Of those who joined in each week, how many had an event later. `there`: a word more when it is about one platform or store. */
function ComeBack({ weeks, there }: { weeks: Stats["weeks"]; there: string }) {
  const later = (n: number | null, joined: number) => (!joined ? <span className="quiet">nobody</span> : n === null ? <span className="quiet">not yet</span> : `${count(n)} (${Math.round((n / joined) * 100)}%)`);
  const told = weeks.filter(({ joined, after_7 }) => joined && after_7 !== null); // The others have to wait.
  const [joined, back] = [told.reduce((n, week) => n + week.joined, 0), told.reduce((n, { after_7 }) => n + after_7!, 0)];
  return (
    <Part sign="players" title="Do players come back?" alone>
      {weeks.some(({ joined }) => joined) ? (
        <div className="stack">
          <Says>{joined ? `${count(back)} of ${players(joined)} came back 7 days or more after their first event${there}. That is ${percent(back, joined)}.` : "It is too early to tell. The first answer comes 7 days after a week of new players."}</Says>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Week from</th>
                <th scope="col" className="n">Joined</th>
                <th scope="col" className="n">Seen 7 days or more later</th>
                <th scope="col" className="n">Seen 30 days or more later</th>
              </tr>
            </thead>
            <tbody>
              {weeks.slice(0, weeks.findLastIndex(({ joined }) => joined) + 1).map((week) => (
                <tr key={week.week}>
                  <td data-name="Week from">{short(week.week)}</td>
                  <td data-name="Joined" className="n">{count(week.joined)}</td>
                  <td data-name="Seen 7 days or more later" className="n">{later(week.after_7, week.joined)}</td>
                  <td data-name="Seen 30 days or more later" className="n">{later(week.after_30, week.joined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Fold title="How to read this table">
            <p className="quiet">Each line is the players whose first event{there} came in that week, by UTC. “7 days or more later” means that their last event{there} came that long after their first. These counts can still grow. Weeks before your first new players aren't shown.</p>
            <p className="quiet">This table has only the players who are still here. The counts by day under “At a glance” stay as they were, so after you delete players those are higher. A deletion can take an hour to show here.{!there && " Imported players count from their oldest result, so an import can make these counts wrong."}</p>
          </Fold>
        </div>
      ) : (
        <Empty title={`No player joined${there} in the last 8 weeks`}>
          <p className="quiet">Players show here after their first event{there}.</p>
        </Empty>
      )}
    </Part>
  );
}

/** Of each goal: who started, who finished, and who left on the way. The one that loses the most players stands first. */
function Stops({ goals }: { goals: Stats["goals"] }) {
  const { app } = useApp();
  const tried = goals.filter(({ started }) => started).sort((a, b) => b.stopped - a.stopped);
  const never = goals.length - tried.length;
  const table = (part: typeof tried) => (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">Achievement or quest</th>
          <th scope="col" className="n">Started</th>
          <th scope="col" className="n">Finished</th>
          <th scope="col" className="n">Stopped</th>
        </tr>
      </thead>
      <tbody>
        {part.map(({ goal, title, started, finished, stopped, unchecked, daily_draw }) => (
          <tr key={goal}>
            <td data-name="Achievement or quest"><Link to={`/app/${app.id}/rewards/goals/${goal}`} className="long">{title}</Link>{(unchecked || daily_draw) && <p className="row small quiet">{unchecked && <State is="warn">not checked</State>}{daily_draw && <Signed of="dates">in the daily draw</Signed>}</p>}</td>
            <td data-name="Started" className="n">{count(started)}</td>
            <td data-name="Finished" className="n">{count(finished)} ({percent(finished, started)})</td>
            <td data-name="Stopped" className="n">{count(stopped)} ({percent(stopped, started)})</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const parted = tried.filter(({ steps }) => steps && steps.length > 1);
  return (
    <Part sign="achievement" title="Where do players stop?">
      {tried.length ? (
        <div className="stack">
          <Says>{tried[0]!.stopped ? <>Most players stop at “{tried[0]!.title}”: {count(tried[0]!.stopped)} of the {count(tried[0]!.started)} who started.</> : "Nobody stopped on the way so far."}</Says>
          <p className="quiet small">Stopped: they started, haven't finished, and had no event for 14 days. Anyone else who hasn't finished is still playing.</p>
          {table(tried.slice(0, FIRST))}
          {tried.length > FIRST && (
            <details>
              <summary>Show {tried.length - FIRST} more</summary>
              {table(tried.slice(FIRST))}
            </details>
          )}
          {parted.map(({ goal, title, started, steps }) => (
            <details key={goal}>
              <summary className="long">How far players got in “{title}”</summary>
              <Shares what="Step" of="Players" sum={started} lines={[{ name: "Started", n: started }, ...steps!.map(({ on, count: times, players }) => ({ name: on, more: `${count(times)} ${times === 1 ? "time" : "times"}`, n: players }))]} />
            </details>
          ))}
          {never > 0 && <p className="quiet small">{never === 1 ? "One more achievement or quest was not started by anybody yet." : `${count(never)} more achievements and quests were not started by anybody yet.`}</p>}
          <p className="quiet small">The counts can be an hour old. Deleted players and guests who have left are gone from them. What all players or a team do together is not here.</p>
        </div>
      ) : (
        <Empty title={goals.length ? "Nobody has started an achievement or quest" : "No achievement or quest for single players"}>
          <p className="quiet">{goals.length ? "Players show here after their first action that counts for one. The counts can be an hour old." : "Make one, and this shows how many players start it, finish it or stop on the way."}</p>
          {!goals.length && <div className="row"><Go to={`/app/${app.id}/rewards`}>See the rewards</Go></div>}
        </Empty>
      )}
    </Part>
  );
}

const TRENDS = 5; // The chart has 5 lines at most.
/** How often each action was done. */
function Does({ data, days }: { data: Stats | SourceStats; days: Span }) {
  const { actions, other_actions, actions_from, days: list } = data;
  const whole = "goals" in data;
  const { at } = useApp();
  const year = days === 364;
  // Each line begins at the first day on which they were counted. In a year a point is 7 days, as a bar is.
  const from = actions_from === null ? 0 : list.findIndex(({ day }) => day >= actions_from);
  const size = year ? 7 : 1;
  const points = from < 0 ? [] : Array.from({ length: Math.ceil((list.length - from) / size) }, (_, i) => from + i * size);
  const sum = actions.reduce((n, { times }) => n + times, other_actions);
  const top = actions.reduce<(typeof actions)[number] | undefined>((most, one) => (one.times > (most?.times ?? 0) ? one : most), undefined);
  return (
    <Part sign="event" title="What do players do?">
      {sum > 0 ? (
        <div className="stack">
          {top && <Says>“{top.action}” was done most: {count(top.times)} {top.times === 1 ? "time" : "times"}, {percent(top.times, sum)} of all actions.</Says>}
          {actions_from !== null && <p className="quiet small">Counted from {short(actions_from)}.</p>}
          {points.length > 1 && (
            <Lines
              what={`How often the most frequent actions were done, ${year ? "by 7 days" : "by day"}, in UTC`}
              days={points}
              called={(i) => nameOf(list[i]!.day, days)}
              first={year ? "7 days from" : "Day"}
              note={year ? "Each point is 7 days added up, from the day it names." : undefined}
              lines={actions.slice(0, TRENDS).map(({ action, by_day }) => ({ name: action, values: points.map((i) => by_day.slice(i, i + size).reduce<number>((n, times) => n + (times ?? 0), 0)) }))}
            />
          )}
          <Shares
            what="Action"
            of="Times"
            sum={sum}
            lines={[
              ...actions.map(({ action, times, amount }) => ({ name: action, n: times, more: amount === times ? undefined : `amount ${count(amount)}` })),
              ...(other_actions ? [{ name: "Other actions", n: other_actions }] : []),
            ]}
          />
          {whole && (
            <div className="stack tight">
              <div>
                <a className="button" href={`${at}/stats/csv?days=${days}`} download>
                  <Icon name="download-simple" />
                  Save the daily counts as CSV
                </a>
              </div>
              <p className="quiet small">For a spreadsheet: how often each action was done on each of these {days} days. Counts only, without players.</p>
            </div>
          )}
        </div>
      ) : (
        <Empty title={points.length ? "No action in these days" : "Actions are not counted yet"}>
          <p className="quiet">{points.length ? `${whole ? "Send actions with your events, such as shop_opened." : "Send actions from your server, with the platform in the same event."} Each one is counted here, even if no reward uses it.` : `They are counted from ${short(actions_from!)}.`}</p>
        </Empty>
      )}
    </Part>
  );
}
