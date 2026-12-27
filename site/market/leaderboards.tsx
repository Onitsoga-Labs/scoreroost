import { inWords } from "../../worker/app-object/board";
import { ALL_CALLS, APP, settingsOf } from "../../worker/reference";
import { nth } from "../demo";
import { T } from "../layout";
import { CIRCLES, MOST, OTHERS, PERIODS, PRIZES, RESULTS, SECONDS, START, WEEK, around, kept, paid, rowsOf, type Mode } from "./around";
import { Egg } from "./eggs";
import { End, Line, Opening, type Show } from "./frame";

const now = around(START);
/** Where a score stands on a wire, in percent. The script of the page draws the same. */
const along = (score: number) => +(3 + (94 * score) / MOST).toFixed(2);

const Near = () => (
  <table className="near" id="near">
    <caption>
      <b>{nth(now.place)}</b> <span>of {now.of}</span> <small>Better than {now.better}% of players</small>
    </caption>
    <thead className="sr">
      <tr>
        {["Rank", "Player", "Score"].map((name) => (
          <th key={name} scope="col">
            {name}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {now.list.map(({ i, place, who, score, me }, at) => (
        <tr key={i} data-who={i} className={me ? "me" : at === now.gap && at ? "after" : undefined}>
          <td>{place}</td>
          <th scope="row">{who}</th>
          <td>{score}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** The whole board. This picture stands there without the script. */
function Crowd() {
  const rows = rowsOf(OTHERS.map(({ score }) => along(score)), 1.5);
  return (
    <div className="roost" id="roost">
      <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
        <line x1="0" x2="100%" y1="78%" y2="78%" />
        {OTHERS.map(({ i, score }) => (
          <svg key={i} x={`${along(score)}%`} y="78%" overflow="visible">
            <use href="#shell" y={-9 * rows[i]!} opacity={now.list.some((one) => one.i === i) ? 1 : 0.4} />
          </svg>
        ))}
        <svg x={`${along(START)}%`} y="78%" overflow="visible">
          <use href="#blue" />
        </svg>
      </svg>
      <input type="range" id="mine" min={0} max={MOST} defaultValue={START} aria-label="Your score" hidden />
      <p className="flag" id="flag" hidden>
        {START} points
      </p>
    </div>
  );
}

const MODES: [mode: Mode, name: string, says: string, good: string][] = [
  ["first", "First", "The first try counts, and a replay changes nothing.", "Good for a daily puzzle"],
  ["best", "Best", "A better score replaces the old one.", "Good for high scores"],
  ["latest", "Latest", "The newest score counts, even if it's worse.", "Good for a rating"],
  ["total", "Total", "Every score is added up.", "Good for coins earned this week"],
];

/** One December. A list hangs between two poles, and the lit one takes a result of the 22nd. */
const Hung = ({ lists }: { lists: [number, number][] }) => (
  <svg viewBox="0 0 31 10" preserveAspectRatio="none" aria-hidden="true">
    {lists.map(([from, to]) => (
      <path key={from} className={from <= 21 && to > 21 ? "here" : undefined} d={`M${from} 2Q${(from + to) / 2} ${2 + Math.min(11, 3 + (to - from) * 0.5)} ${to} 2`} />
    ))}
    {[...new Set(lists.flat())].map((at) => (
      <path key={at} className="pole" d={`M${at} 0V10`} />
    ))}
  </svg>
);

const VIEW = ALL_CALLS.find(({ id }) => id === "view")!.example!;
const { list, ...rest } = VIEW.answer as { list: object[] };
const flat = (value: unknown): string =>
  Array.isArray(value) ? `[${value.map(flat).join(", ")}]` : value && typeof value === "object" ? `{ ${Object.entries(value).map(([name, one]) => `"${name}": ${flat(one)}`).join(", ")} }` : JSON.stringify(value);
const LIT = ["of", "place", "better"];

/** What a visitor can switch, and what the board says then. */
const ASK: { name: "mode" | "period" | "ties"; asks: string; ways: [value: string, says: string][] }[] = [
  { name: "mode", asks: "Which score counts?", ways: [["first", "First"], ["best", "Best"], ["latest", "Latest"], ["total", "Total"]] },
  { name: "period", asks: "When does it reset?", ways: [["day", "Every day"], ["week", "Every week"], ["all", "Never"]] },
  { name: "ties", asks: "What about ties?", ways: [["shared", "Share the rank"], ["tiebreak", "A second number decides"]] },
];
const CHOSEN = { mode: "best", period: "week", ties: "shared" };
const Sentences = ({ of }: { of: string }) =>
  of.split(/(?<=\.) (?=[A-Z])/).map((one) => (
    <span key={one}>
      <T>{one}</T>{" "}
    </span>
  ));
const reads = ([mode, period, ties]: string[]) => inWords(settingsOf({ key: "scores", title: "Scores", mode, period, ties } as Parameters<typeof settingsOf>[0]));
const ALL = ASK.reduce<string[][]>((all, { ways }) => all.flatMap((one) => ways.map(([value]) => [...one, value])), [[]]);

export const leaderboards: Show = {
  path: "/leaderboards",
  title: "Leaderboard API for games and apps | ScoreRoost",
  description: "Show every player their rank and who's just ahead. Daily, weekly and seasonal leaderboards, with ties, friends and countries handled for you.",
  sky: "deep",
  files: ["leaderboards.css", "leaderboards.js"],
  body: (
    <>
      <Opening title="Leaderboards that show players who to beat next" lead="Most players will never be #1. The leaderboard API gives each of them their own rank, the percentage of players they beat and the next few people to catch." beside={<Near />}>
        <Crowd />
        <div className="wrap under">
          <p>
            <span id="drag" hidden>Drag the blue egg to change your score.</span> The highlighted eggs are the players in the list.
          </p>
          <p className="sr" id="said" role="status" />
        </div>
      </Opening>

      <section className="part wrap">
        <div className="head">
          <h2>Rank players by country or among friends</h2>
          <p>It's easier to win a smaller leaderboard. To rank players within their country, turn on <code>segment</code> and send a country with each score. For friends, turn on <a href="/docs/friends">friends in your game</a>. One player reads out a code, the other types it in, and both get a leaderboard with only their friends on it. Do you have your own friends list? Then ask for up to 100 players by id. Players can also join a <a href="/invites">city, school or club</a> and compete inside it, if you turn groups on.</p>
        </div>
        <ul className="circles" id="circles">
          {CIRCLES.map(({ key, who, all }) => {
            const { place, of } = around(START, all);
            const rows = rowsOf(all.map(({ score }) => along(score)), 2.4);
            return (
              <li key={key} data-circle={key}>
                <p>
                  <b>{nth(place)}</b> <span>of {of} {who}</span>
                </p>
                <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
                  <line x1="0" x2="100%" y1="100%" y2="100%" />
                  {all.map(({ i, score }, at) => (
                    <use key={i} href="#shell" x={`${along(score)}%`} y="100%" transform={rows[at] ? `translate(0 ${-7 * rows[at]!})` : undefined} opacity={[1, 0.65][rows[at]!] ?? 0.4} />
                  ))}
                  <use className="you" href="#blue" x={`${along(START)}%`} y="100%" />
                </svg>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="part wrap read">
        <div>
          <h2>One request fills your leaderboard screen</h2>
          <p>
            Request a board for one player and you get the top three, the player, and the two people above and below them. On a board with 19 players or fewer, you get everyone. <code>better</code> is the percentage of players they beat.
          </p>
          <p>
            For the screen right after a game, add <code>places: true</code> to the event that sends the score. The response then has the player's <code>place</code>, and out of how many, for each board that accepted it. The docs show both ways to <a href="/docs/reading">get a player's rank and the top 10</a>.
          </p>
          <p>
            Each row has your own player id, so you can show names from your database. You can also <a href="/docs/names">turn on public nicknames</a>. Players without one get a made-up name, like the ones on this page.
          </p>
        </div>
        <figure className="sample">
          <figcaption>A board with three players, requested for the one in first</figcaption>
          <pre>
            <Line>
              <span className="call">GET {APP}/v1/boards/high-score/view?player=u_1001</span>
            </Line>
            <Line> </Line>
            <Line>{"{"}</Line>
            {Object.entries(rest).map(([name, value]) => (
              <Line key={name}>
                {`  "${name}": `}
                {LIT.includes(name) ? <b>{flat(value)}</b> : flat(value)},
              </Line>
            ))}
            <Line>{'  "list": ['}</Line>
            {list.map((one, i) => (
              <Line key={i}>{`    ${flat(one)}${i < list.length - 1 ? "," : ""}`}</Line>
            ))}
            <Line>{"  ]"}</Line>
            <Line>{"}"}</Line>
          </pre>
        </figure>
      </section>

      <section className="part wrap">
        <h2>Choose which score counts</h2>
        <table className="ways">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">Which scores count</span>
              </th>
              {RESULTS.map((score, i) => (
                <th key={i} scope="col">
                  {score}
                </th>
              ))}
              <th scope="col">On the board</th>
            </tr>
          </thead>
          <tbody>
            {MODES.map(([mode, name, says, good]) => {
              const { at, score } = kept(mode);
              return (
                <tr key={mode}>
                  <th scope="row">
                    <b>{name}</b> <span>{says}</span> <small>{good}</small>
                  </th>
                  {RESULTS.map((_, i) => (
                    <td key={i} className={at.includes(i) ? "on" : undefined}>
                      <Egg blue={at.includes(i)} />
                      <span className="sr">{at.includes(i) ? "counts" : "does not count"}</span>
                    </td>
                  ))}
                  <td>{score}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="note">These are one player's five scores, in the order they played. Blue means it counts. For a race, set <code>order</code> to <code>low</code> and the fastest time wins. If your game has a level editor, <a href="/player-levels">every level can have its own leaderboard</a>.</p>
      </section>

      <section className="part">
        <div className="wrap top">
          <h2>Daily, weekly and seasonal leaderboards</h2>
          <p>Boards reset on their own, and you can still read the old ones. For a “hot right now” list, a board can also cover <a href="/docs/boards#last-24-hours">the last 24 hours or 7 days</a>. One event can go to up to 10 boards, so the same score can count for today, this week and all time. Here's where a score from December 22 counts. The date on the right is the period you'd ask for in the API. If a player was offline, send the score with <code>occurred_at</code>. It counts for the day they played, up to 7 days later. Want sign-up, an entry fee and prizes? Run a <a href="/tournaments">score contest</a> on a board.</p>
        </div>
        <ul className="hung">
          {PERIODS.map(({ period, says, lists, name }) => (
            <li key={period}>
              <p className="wrap">
                <b>{period === "all" ? "All time" : period === "once" ? "Once" : `${period[0]!.toUpperCase()}${period.slice(1)}`}</b> <span>{says}</span> {name && <code>{name}</code>}
              </p>
              <Hung lists={lists} />
            </li>
          ))}
        </ul>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>Three players tie for first, and all three get the prize</h2>
          <p>Tied players share a rank, so the next player is 4th. When the week ends, the top players get their prize once: <a href="/currencies">coins, XP</a> or an <a href="/items">item</a>.</p>
        </div>
        <ol className="paid">
          {WEEK.map((score, i) => {
            const { place, amount } = paid(score);
            return (
              <li key={i} className={place === 1 ? "first" : undefined}>
                <Egg />
                <b>{nth(place)}</b>
                <span>{score}</span>
                <small>
                  {amount} <span>coins</span>
                </small>
              </li>
            );
          })}
        </ol>
        <div className="breaks">
          <p>
            Want a single winner? Set <code>ties</code> to <code>tiebreak</code> and send a second number, like the seconds it took. You can set up to five prize tiers. This board pays {PRIZES.map(({ amount }) => amount).join(", ").replace(/, (?=\d+$)/, " and ")} coins. The docs list <a href="/docs/boards">every leaderboard setting</a>.
          </p>
          <ol>
            {SECONDS.map((seconds, i) => (
              <li key={seconds}>
                <Egg />
                <b>{nth(i + 1)}</b>
                <span>
                  {WEEK[i]} in {seconds} s
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="part wrap">
        <h2>See what your settings do before you save</h2>
        <div className="asks">
          <form id="ask" hidden>
            {ASK.map(({ name, asks, ways }) => (
              <fieldset key={name}>
                <legend>{asks}</legend>
                <div>
                  {ways.map(([value, says]) => (
                    <label key={value}>
                      <input type="radio" name={name} value={value} defaultChecked={CHOSEN[name as keyof typeof CHOSEN] === value} />
                      <span>{says}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </form>
          <div className="spoken">
            <pre id="settings">{flat(CHOSEN)}</pre>
            <blockquote id="reads" aria-live="polite">
              <Sentences of={reads(Object.values(CHOSEN))} />
            </blockquote>
            <p>
              Send your settings with a key, a title and <code>check: true</code> for a dry run. The API replies with this explanation and doesn't save anything. A coding agent can do the same <a href="/agents">over MCP</a> and show you the text before it saves.
            </p>
          </div>
        </div>
        {ALL.map((one) => (
          <template key={one.join()} data-of={one.join()}>
            <Sentences of={reads(one)} />
          </template>
        ))}
      </section>

      <End title="Add your first leaderboard" says={<>One API call creates the board, and another sends a score. No game server? The game can <a href="/docs/no-server">send its own scores</a>, though those can be faked.</>} next={["/fair-play", "/embeds", "/leagues"]} />
    </>
  ),
};
