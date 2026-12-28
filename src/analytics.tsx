import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import type { PublicKeyLine, Rewards, Stats } from "../worker/contract";
import { PLATFORMS } from "../worker/listing-words";
import { ONLINE } from "../worker/numbers";
import { askFirst, openLines } from "../worker/open-lines";
import { useData } from "./api";
import { short, useApp } from "./app";
import { Need } from "./privacy";
import { type Bar, Bars, Lines } from "./chart";
import { Code, Empty, Figure, Go, Icon, Loaded, Meter, Page, Part, Pick, Signed, State, count, useWayTo } from "./ui";

const SPANS = { 7: "7 days", 30: "30 days", 90: "90 days", 364: "12 months" };
type Span = keyof typeof SPANS;
const NOT_YET = "not counted yet";
const told = (n: number | null) => (n === null ? NOT_YET : count(n));
const COUNTRIES = new Intl.DisplayNames("en", { type: "region" });

/** Counts of the game, of the days that the person picks. Nothing here names a player. */
export function Analytics() {
  const { app, at } = useApp();
  const [span, setSpan] = useState<`${Span}`>("30");
  const days = Number(span) as Span;
  const stats = useData<Stats>(`${at}/stats?days=${span}`);
  const setup = useData<Rewards>(`${at}/setup`);
  return (
    <Page title="Analytics" about="Who plays and comes back, what players do, where they stop, and how often your game is opened.">
      <Pick label="Which days" hideLabel value={span} onChange={setSpan} options={Object.entries(SPANS).map(([value, label]) => ({ value: value as `${Span}`, label }))} />
      <Loaded from={stats} height="60vh">
        {(data) => (
          <>
            <Tallies data={data} days={days} />
            {setup.data?.online && app.status === "live" && <OnlineNow />}
            <PlayersByDay data={data} days={days} />
            <OpensOf data={data} days={days} />
            <VisitorsByDay data={data} days={days} />
            <ComeBack weeks={data.weeks} />
            <Stops goals={data.goals} />
            <Does data={data} days={days} />
            <Part sign="docs" title="What is counted">
              <p className="quiet">Players are counted from the events you send. A player is new on the day of their first event. Imported players and merged guests are left out of the new ones.</p>
              <p className="quiet">Actions are totals for each day, by the day on which the event came in. No player is stored with them. What a rule did, and what came from another app of your studio, is left out.</p>
              <p className="quiet">An open is a count: the day, the country, the platform and how many. We follow no person, and store no player, IP address or browser with it.</p>
              {data.visitors_month !== null && <p className="quiet">Unique visitors are only the people who said yes in your web game, so the real number is higher. Another browser counts as another visitor. Days cannot be added up, because the same person can come on each of them.</p>}
              <p className="quiet">Anybody with your public key can send opens, so read them as a trend. Too many from one visitor, or over their part of the day, are left out.</p>
              <p className="quiet">A day here is a day in UTC{app.test_of ? ", by the real clock and not by the clock of this test app" : ""}.</p>
            </Part>
          </>
        )}
      </Loaded>
    </Page>
  );
}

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
    <dd>{children}</dd>
  </div>
);

function Tallies({ data: { active, span, before, new_from, opens_from, visitors_month, days: list }, days }: { data: Stats; days: Span }) {
  const { app } = useApp();
  const then = `in the ${days} days before`;
  const from = (day: string | null) => day !== null && day > list[0]!.day && <span className="quiet small">Counted from {short(day)}</span>;
  return (
    <Part sign="players" title="At a glance">
      <dl className="tallies">
        <Tally name="Active today, so far" now={active.today}><span className="quiet small">{count(active.yesterday)} on all of yesterday</span></Tally>
        <Tally name="Active this week" now={active.week}><Against now={active.week} was={active.week_before} when="by this day last week" /></Tally>
        <Tally name="Active this month" now={active.month}><Against now={active.month} was={active.month_before} when="by this day last month" /></Tally>
        <Tally name={`New in ${days} days`} now={span.new}>{(span.new !== null && from(new_from)) || <Against now={span.new} was={before.new} when={then} />}</Tally>
        <Tally name={`Returning in ${days} days`} now={span.returning}>
          {(span.returning !== null && from(new_from)) || <Against now={span.returning} was={before.returning} when={then} />}
        </Tally>
        <Tally name={`Opens in ${days} days`} now={span.opens}>{from(opens_from) || <Against now={span.opens} was={before.opens} when={then} />}</Tally>
        {visitors_month !== null && <Tally name="Unique visitors this month" now={visitors_month}><span className="quiet small">Only those who said yes</span></Tally>}
      </dl>
      <p className="quiet small">Active means that the player sent an event or played a match on that day. Someone who only signed in, chose a name or was imported isn't counted here, but is on the <Link to={`/app/${app.id}/players`}>Players page</Link>. A returning player counts once for each day they played.</p>
    </Part>
  );
}

/** The number that everybody can read with the public key, and no more than that: who is online is on no page of ours. */
export function OnlineNow() {
  const { app, at } = useApp();
  useWayTo("online"); // From the switch.
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  const key = keys.data?.keys.find(({ revoked }) => revoked === null)?.key;
  const now = useData<{ online: number | null }>(key ? `/v1/public/${key}/online` : null, 60_000);
  return (
    <Part sign="online" title="Online now" id="online">
      {keys.data && !key ? (
        <p className="quiet">Your game needs a public key before anyone can be online. <Link to={`/app/${app.id}/keys`}>{app.may.manage ? "Make a public key" : "See the keys"}</Link></p>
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

type Day = Stats["days"][number];
/** A year has a bar for each 7 days, or a phone could not show one. A number that was not counted on one of them is not known for all. */
function barsOf(days: Day[]) {
  if (days.length <= 90) return days;
  const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  return Array.from({ length: Math.ceil(days.length / 7) }, (_, i) =>
    days.slice(i * 7, i * 7 + 7).reduce((all, day) => ({ day: all.day, active: all.active + day.active, new: add(all.new, day.new), returning: add(all.returning, day.returning), opens: add(all.opens, day.opens), visitors: null })),
  );
}
const nameOf = (day: string, days: Span) => (days === 364 ? new Date(day).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : short(day));
const EACH_WEEK = "Each bar is 7 days added up, from the day it names.";

function PlayersByDay({ data, days }: { data: Stats; days: Span }) {
  const year = days === 364;
  const bars = barsOf(data.days).map((line): Bar => ({
    name: nameOf(line.day, days),
    value: line.active,
    part: line.returning,
    cells: [told(line.new), told(line.returning), count(line.active)],
    about: line.new === null ? <span>{count(line.active)} active, new players {NOT_YET}</span> : <><span>{count(line.new)} new</span><span>{told(line.returning)} returning</span></>,
  }));
  return (
    <Part sign="player" title="New and returning players">
      <Bars what={`New and returning players, ${year ? "by 7 days" : "by day"}, in UTC`} names={[year ? "7 days from" : "Day", "New", "Returning", year ? "Both" : "Active"]} parts={["Returning", "New"]} bars={bars} note={year ? `${EACH_WEEK} A player counts once for each day they played.` : undefined} />
    </Part>
  );
}

/** Only of those who said yes. A year shows bars of 7 days, and visitors cannot be added up. */
function VisitorsByDay({ data, days }: { data: Stats; days: Span }) {
  if (data.visitors_month === null) return null;
  const bars = data.days.map(({ day, visitors }): Bar => ({ name: nameOf(day, days), value: visitors ?? 0, cells: [told(visitors)], about: <span>{visitors === null ? `Unique visitors ${NOT_YET}` : `${count(visitors)} unique ${visitors === 1 ? "visitor" : "visitors"}`}</span> }));
  return (
    <Part sign="viewer" title="Unique visitors of your web game">
      {days === 364 ? <p className="quiet">Choose 90 days or fewer to see them. They cannot be added up over more than one day.</p> : <Bars what="Unique visitors, by day, in UTC" names={["Day", "Unique visitors"]} bars={bars} />}
    </Part>
  );
}

function OpensOf({ data, days }: { data: Stats; days: Span }) {
  const [code, setCode] = useState(false); // Whether the code was opened. It reads more, so not before.
  useWayTo("code"); // From the switch for unique visitors.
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
  const countries = [
    ...data.countries.map(({ country, opens }) => ({ name: country === "unknown" ? "Unknown" : (COUNTRIES.of(country) ?? country), n: opens })),
    ...(data.other_countries ? [{ name: "Other countries", n: data.other_countries }] : []),
  ];
  return (
    <>
      <Part sign="stats" title="Opens" id="code">
        <Bars what={`Opens, ${year ? "by 7 days" : "by day"}, in UTC`} names={[year ? "7 days from" : "Day", "Opens"]} bars={bars} note={year ? EACH_WEEK : undefined} />
        <details onToggle={() => setCode(true)}>
          <summary>Show the code for your game</summary>
          {code && <OpenLine />}
        </details>
      </Part>
      {sum > 0 && (
        <>
          <Part sign="country" title="Countries">
            <Shares what="Country" of="Opens" lines={countries} sum={sum} />
            {data.other_countries > 0 && <p className="quiet small">A country with fewer than 5 opens in these days is under “Other countries”. When only one is that small, the next smallest is there too.</p>}
          </Part>
          <Part sign="app" title="Platforms">
            <Shares what="Platform" of="Opens" lines={data.platforms.map(({ platform, opens }) => ({ name: (PLATFORMS as Record<string, string>)[platform] ?? "Other", n: opens }))} sum={sum} />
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
                <p className="quiet small">Platforms: {[...Object.keys(PLATFORMS), "other"].join(", ")}.</p>
              ) : (
                <div className="row">
                  <Go to={`/app/${app.id}/keys`}>{app.may.manage ? "Make a public key first" : "See the public keys"}</Go>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

/** Of those who joined in each week, how many had an event later. */
function ComeBack({ weeks }: { weeks: Stats["weeks"] }) {
  const later = (n: number | null, joined: number) => (!joined ? <span className="quiet">nobody</span> : n === null ? <span className="quiet">not yet</span> : `${count(n)} (${Math.round((n / joined) * 100)}%)`);
  return (
    <Part sign="players" title="Do players come back?">
      {weeks.some(({ joined }) => joined) ? (
        <div className="stack">
          <p className="quiet small">
            Each line is the players whose first event came in that week, by UTC. “7 days or more later” means that their last event came that long after their first. These counts can still grow.
          </p>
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
              {weeks.map((week) => (
                <tr key={week.week}>
                  <td data-name="Week from">{short(week.week)}</td>
                  <td data-name="Joined" className="n">{count(week.joined)}</td>
                  <td data-name="Seen 7 days or more later" className="n">{later(week.after_7, week.joined)}</td>
                  <td data-name="Seen 30 days or more later" className="n">{later(week.after_30, week.joined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="quiet small">This table has only the players who are still here. The counts by day above stay as they were, so after you delete players those are higher. A deletion can take an hour to show here. Imported players count from their oldest result, so an import can make these counts wrong.</p>
        </div>
      ) : (
        <Empty title="No player joined in the last 8 weeks">
          <p className="quiet">Players show here after their first event.</p>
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
          <p className="quiet small">Stopped: they started, haven't finished, and had no event for 14 days. Anyone else who hasn't finished is still playing.</p>
          {table(tried.slice(0, FIRST))}
          {tried.length > FIRST && (
            <details>
              <summary>Show {tried.length - FIRST} more</summary>
              {table(tried.slice(FIRST))}
            </details>
          )}
          {parted.map(({ goal, title, started, steps }, i) => (
            <details key={goal} open={!i}>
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
function Does({ data: { actions, other_actions, actions_from, days: list }, days }: { data: Stats; days: Span }) {
  const { at } = useApp();
  const year = days === 364;
  // Each line begins at the first day on which they were counted. In a year a point is 7 days, as a bar is.
  const from = actions_from === null ? 0 : list.findIndex(({ day }) => day >= actions_from);
  const size = year ? 7 : 1;
  const points = from < 0 ? [] : Array.from({ length: Math.ceil((list.length - from) / size) }, (_, i) => from + i * size);
  const sum = actions.reduce((n, { times }) => n + times, other_actions);
  return (
    <Part sign="event" title="What do players do?">
      {sum > 0 ? (
        <div className="stack">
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
          <div className="stack tight">
            <div>
              <a className="button" href={`${at}/stats/csv?days=${days}`} download>
                <Icon name="download-simple" />
                Save the daily counts as CSV
              </a>
            </div>
            <p className="quiet small">For a spreadsheet: how often each action was done on each of these {days} days. Counts only, without players.</p>
          </div>
        </div>
      ) : (
        <Empty title={points.length ? "No action in these days" : "Actions are not counted yet"}>
          <p className="quiet">{points.length ? "Send actions with your events, such as shop_opened. Each one is counted here, even if no reward uses it." : `They are counted from ${short(actions_from!)}.`}</p>
        </Empty>
      )}
    </Part>
  );
}
