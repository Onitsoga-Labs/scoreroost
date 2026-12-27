import { inWords } from "../../worker/app-object/board";
import { settingsOf } from "../../worker/reference";
import { T, Sign } from "../layout";
import { doorOf } from "./doors";
import { Egg } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { MIXED, ROUNDS, boards, rows } from "./order";

/** What happens to a table of scores, what you would build for it, and what ScoreRoost does. */
const NIGHT: [happens: string, yourself: string, here: string][] = [
  ["A request times out, so your server retries it.", "A unique key for each event, and a check before every insert.", "The same key only counts once."],
  ["A player's phone was offline at midnight.", "Logic to decide which day a late score belongs to, and when it's too late to count.", "Send the time the round was played. It counts for that day, up to 7 days later."],
  ["Two players both have 88 points.", "Tie handling, so both get 1st and the next player gets 3rd.", "1st, 1st, 3rd. Or send a second number that breaks the tie."],
  ["A player wants to know their rank.", "A COUNT of everyone above them, on every request.", "Rank, total players, percentage beaten and nearby players in one request."],
  ["The week ends.", "A job at midnight, and a copy of the old leaderboard.", "The board resets by itself, and you can still read last week's."],
  ["The top ten get coins.", "A payout job that pays once, even if it runs twice.", "Up to five prize tiers per board, paid out once when the period ends."],
  ["Someone sends 999,999 points.", "An endpoint that knows the highest score a round can produce.", "Set a maximum score and a minimum round time, and require a one-time code for each round."],
  ["You hide a cheater, then find out they were legit.", "A hidden flag that every query has to respect.", "Unhide them, and their scores are back."],
  ["Someone picks a rude name.", "A word list, a report button and a page to review names.", "A built-in word list, plus an AI check if you turn it on. Visitors can report a name in the embed, and you decide."],
  ["A player asks you to delete them.", "Deletes across every table, plus a check so a late score doesn't bring them back.", "One API call per game. For 60 days, events from before the deletion can't bring them back."],
  ["A script floods your API overnight.", "A counter for every service you pay for, and a way to stop.", "A limit for most Cloudflare products your copy uses. Calls from games stop first, then those from your server. A refused request still costs a request."],
  ["You want the leaderboard on your website too.", "A page, its styles and a public endpoint.", "One iframe, in your colors."],
];

const SAYS = inWords(settingsOf({ key: "daily", title: "Daily puzzle", mode: "first", order: "low", period: "day", shown: { as: "time" } }));

const DIFFERENT: [path: string, title: string, says: string][] = [
  ["/learning-apps", "One event updates everything", "A single call can update up to ten boards, plus streaks, points, achievements and leagues. The response tells you what counted."],
  ["/agents", "Your coding agent can set it up", "Your copy has its own MCP server, so Claude Code or Cursor can create the boards for you. Every docs page is also available as Markdown."],
  ["/simulator", "You can test your economy before launch", "Simulate 30 days with made-up players. See who levels up, who loses a streak and how many coins pile up."],
  ["/fair-play", "You know which scores could be faked", "A game with no server can send scores too. Those boards are marked as unchecked, so you know which ones to trust."],
  ["/your-cloud", "It runs in your Cloudflare account", "Your players, scores and API keys are there too. You can set spending limits, and old player data is deleted on schedule."],
];

const Results = ({ name, note, of, id }: { name: string; note: string; of: ReturnType<typeof rows>; id: string }) => (
  <div className="results" id={id}>
    <h3>{name}</h3>
    <p>{note}</p>
    <dl>
      {([["First try", of.first], ["Best", of.best], ["Total", of.total]] as const).map(([what, value]) => (
        <div key={what}>
          <dt>{what}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  </div>
);

export const why: Show = {
  path: "/why",
  title: "Build a leaderboard yourself, or deploy one | ScoreRoost",
  description: "A scores table works fine on day one. See what retries, ties, late scores and weekly resets add to it, and when one SQL query is enough.",
  sky: "ember",
  files: ["why.css", "why.js"],
  body: (
    <>
      <Opening
        title={<>Building a leaderboard? ORDER BY is the easy part</>}
        lead="A scores table works fine on day one. Then a request gets retried, two players tie, and someone's phone comes back online after midnight."
        more={["#night", "See what you'd have to build"]}
        beside={
          <Sample what="Day one">{`CREATE TABLE scores (\n  player TEXT,\n  score  INTEGER,\n  sent   TEXT\n);\n\nSELECT player, score\nFROM scores\n**ORDER BY score DESC**\nLIMIT 10;`}</Sample>
        }
      />

      <section className="part wrap mail">
        <div className="top">
          <h2>Shuffle the order scores arrive in</h2>
          <p>These are one player's rounds from one evening. Phones reconnect and servers retry, so scores show up out of order, and one shows up twice.</p>
        </div>
        <ol className="queue" id="queue" aria-label="One player's rounds, in the order they arrive">
          {MIXED.map((i) => (
            <li key={i} data-round={i} className={i === 3 ? "twice" : undefined}>
              <Egg blue={i === 0} />
              <b>{ROUNDS[i]!.score}</b>
              <span>{ROUNDS[i]!.at}</span>
              {i === 0 && <small>played first</small>}
              {i === 3 && <small>retry</small>}
            </li>
          ))}
        </ol>
        <p className="mix">
          <button className="button" type="button" id="mix" hidden>
            Shuffle again
          </button>
          <span>However you shuffle them, ScoreRoost ends up with the same numbers.</span>
        </p>
        <div className="both">
          <Results id="rows" name="Your table, one row per request" note="Counts the retry twice, and takes the first score to arrive as the first try." of={rows(MIXED)} />
          <Results id="boards" name="Three boards in ScoreRoost" note="Go by the time each round was played, and skip the retry because its key is the same." of={boards(MIXED)} />
        </div>
        <p className="sr" id="said" role="status" />
      </section>

      <section className="part wrap" id="night">
        <div className="head">
          <h2>Twelve things your leaderboard will have to handle</h2>
          <p>You could build all of this yourself. Players will only notice it when it breaks.</p>
        </div>
        <table className="nights">
          <thead>
            <tr>
              <th scope="col">What happens</th>
              <th scope="col">What you'd build</th>
              <th scope="col">What ScoreRoost does</th>
            </tr>
          </thead>
          <tbody>
            {NIGHT.map(([happens, yourself, here]) => (
              <tr key={happens}>
                <th scope="row">{happens}</th>
                <td>{yourself}</td>
                <td>{here}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="part wrap says-it">
        <h2>Check what a board will do before you save it</h2>
        <div className="split">
          <div>
            <Sample what="Send the settings as a dry run">{{ check: true, boards: [{ key: "daily", title: "Daily puzzle", mode: "first", order: "low", period: "day", shown: { as: "time" } }] }}</Sample>
          </div>
          <figure className="sample">
            <figcaption>The response, in plain English</figcaption>
            <blockquote>
              <T>{SAYS}</T>
            </blockquote>
          </figure>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What you get besides the leaderboard</h2>
          </div>
          <ul className="reasons">
            {DIFFERENT.map(([path, title, says]) => (
              <li key={path}>
                <a href={path}>
                  <Sign of={doorOf(path).sign} />
                  {title}
                </a>
                <p>{says}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="part wrap">
        <h2>When a scores table is all you need</h2>
        <div className="cases">
          <div>
            <h3>One query does it</h3>
            <p>If you only show an all-time top ten and nobody asks who's 4,312th, keep your table. ORDER BY and LIMIT are the right tools for that.</p>
          </div>
          <div>
            <h3>You need more than a top ten</h3>
            <p>You want daily or weekly resets. Players ask for their own rank and who's near them. The same round should also count toward a <a href="/streaks">streak</a>, a <a href="/achievements">quest</a> or a <a href="/leagues">weekly league</a>.</p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <h2>What switching to ScoreRoost involves</h2>
        <div className="cases">
          <div>
            <h3>You run it</h3>
            <p>
              ScoreRoost is self-hosted. You deploy a copy to your Cloudflare account, you install the updates, and Cloudflare may bill you for what it uses. You can <a href="/docs/cost">set spending limits</a> for most of the Cloudflare products it uses. In return, nothing of ours has to stay online for your game to keep working. <a href="/docs/your-own-copy">Running your own copy</a> covers all of it.
            </p>
          </div>
          <div>
            <h3>You can bring your old scores</h3>
            <p>
              <a href="/docs/reference#import">The import call</a> loads up to 100 past scores per request, however old they are. If a batch fails halfway through your script, send it again. Nothing gets counted twice.
            </p>
          </div>
          <div>
            <h3>You can leave</h3>
            <p>
              <a href="/docs/your-data">Export a whole studio as one file</a>, with its boards, players and scores. Each line is JSON, so you can load it back into a table of your own.
            </p>
          </div>
        </div>
      </section>

      <End title="Skip the scorekeeping and build your game" says="Once your copy is running, your first leaderboard takes one API call." next={["/leaderboards", "/your-cloud", "/features"]} />
    </>
  ),
};
