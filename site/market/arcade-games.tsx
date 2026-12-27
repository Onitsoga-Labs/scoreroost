import { inWords } from "../../worker/app-object/board";
import { forAdults } from "../../worker/children";
import { settingsOf } from "../../worker/reference";
import type { Thing } from "../../src/signs";
import { nth } from "../demo";
import { Sign, T } from "../layout";
import { Egg, outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { BOARD, EXAMPLE, OF, calls, lines, placeOf, refused } from "./hop";

const n = (value: number) => value.toLocaleString("en-US");

/** What a cheater can send, and what the board makes of it. The reasons come from the rule, and a test asks the real board. */
export const TRIES: [says: string, score: number, seconds: number][] = [
  ["999,999 points", 999_999, 30],
  ["240 points, half a second after the start", 240, 0.5],
  ["3,000 points after six seconds", 3000, 6],
  ["2,900 points after fifteen seconds", 2900, 15],
];

/** A piece of the way with the egg over a gap, for whoever has no script. */
const WIRES: [from: number, to: number][] = [[-20, 190], [276, 520], [640, 905], [1040, 1300]];
const Still = () => (
  <svg className="still" viewBox="0 0 1280 330" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {WIRES.map(([from, to]) => (
      <g key={from}>
        <path className="post" d={`M${from} 214V330M${to} 214V330`} />
        <path className="line" d={`M${from} 220Q${(from + to) / 2} 228 ${to} 220`} />
      </g>
    ))}
    <path className="arc" d="M498 176Q580 40 662 176" />
    <g transform="translate(580 118)">
      <path d={outline(56)} fill="url(#egg-light)" />
    </g>
  </svg>
);

const Table = () => (
  <table className="high" id="high">
    <caption className="sr">High scores, with your best round among them</caption>
    <thead className="sr">
      <tr>
        <th scope="col">Rank</th>
        <th scope="col">Player</th>
        <th scope="col">Score</th>
      </tr>
    </thead>
    <tbody>
      {lines(EXAMPLE.score).map(({ place, who, score, me, gap }) => (
        <tr key={who} className={[me && "me", gap && "gap"].filter(Boolean).join(" ") || undefined}>
          <td>{place}</td>
          <td>
            <Egg blue={me} />
            <span>{who}</span>
          </td>
          <td>{n(score)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

const ENGINES: [path: string, sign: Thing, name: string, says: string][] = [
  ["/docs/web-game", "country", "A web page", "Two JavaScript files: a top 10, a daily board and a badge."],
  ["/docs/unity", "unity", "Unity", "Two C# files that use Unity's built-in UnityWebRequest."],
  ["/docs/godot", "godot", "Godot", "Two GDScript files that use HTTPRequest, with a fastest-times board."],
];

const [first, second, third] = calls(1, EXAMPLE.run, EXAMPLE.score);

export const arcadeGames: Show = {
  path: "/arcade-games",
  title: "Online leaderboards without a backend | ScoreRoost",
  description: "Add online high scores to your web, Unity or Godot game with three HTTP calls and no server of your own. Play a round and see each call.",
  sky: "deep",
  files: ["arcade-games.css", "arcade-games.js"],
  body: (
    <>
      <Opening
        title="An online leaderboard for your game, no backend needed"
        lead={
          <>
            Your <a href="/docs/web-game">web</a>, <a href="/docs/unity">Unity</a> or <a href="/docs/godot">Godot</a> game sends its own high scores to ScoreRoost, a leaderboard backend that runs in your Cloudflare account. It takes three HTTP calls, and there's no game server to write.
          </>
        }
        more={["/docs/no-server", "Read the setup guide"]}
        beside={
          <div className="hud">
            <p className="score" id="score">
              {n(EXAMPLE.score)}
            </p>
            <p className="state" id="state">
              {nth(placeOf(EXAMPLE.score))} of {OF}, counted
            </p>
            <p className="keys" id="keys" hidden>
              <button className="button" type="button" id="play">
                Play
              </button>
              <button className="button" type="button" id="hop" hidden>
                Hop
              </button>
              <button className="button" type="button" id="turns" aria-pressed="false">
                Play in turns
              </button>
            </p>
            <p className="how" id="how">
              One button. Press it to hop over a gap.
            </p>
          </div>
        }
      >
        <div className="game" id="game">
          <Still />
        </div>
        <p className="sr" id="said" role="status" />
      </Opening>

      <section className="part wrap table">
        <div>
          <h2>Game over? You're on the leaderboard</h2>
          <p>The board keeps each player's best score. Players see the top three, plus the people just above and below them, so they know who to beat next.</p>
          <p>You don't need a name entry screen. Every player gets a name like Early Crane 81 automatically.</p>
        </div>
        <div>
          <Table />
          <p className="unchecked">Not checked: the game sends these scores itself.</p>
        </div>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>The three calls your game makes</h2>
          <p>Here's what your game would send for the round above, with each response. This demo doesn't send anything.</p>
        </div>
        <ol className="stairs" id="calls">
          <li>
            <h3>Once, when a player joins the leaderboard</h3>
            <p>This creates a guest player, with no sign-up. Store the secret with your save data, because it's how your game proves who's playing.</p>
            <Sample what="Create a guest">{first}</Sample>
          </li>
          <li>
            <h3>Each time a round starts</h3>
            <p>Each run code works once, for this player and this board. You need a connection to get one, so a round that starts offline doesn't count.</p>
            <Sample what="Ask for a run code">{second}</Sample>
          </li>
          <li>
            <h3>Each time a round ends</h3>
            <p>Send the score with its code. If the request times out, retry with the same key, and it still only counts once.</p>
            <Sample what="Send the score">{third}</Sample>
          </li>
        </ol>
      </section>

      <section className="part wrap fake">
        <h2>Players can fake scores. Here's what you can block</h2>
        <div className="split">
          <div>
            <p className="plain">Anyone who digs through your game can find its public key. So these boards require limits, and they reject every score outside the ones you set. They're also marked as unchecked. {forAdults("guest")}</p>
            <Sample what="This game's board">{BOARD}</Sample>
          </div>
          <div>
            <dl className="tries">
              {TRIES.map(([says, score, seconds]) => {
                const reason = refused(score, seconds);
                return (
                  <div key={says}>
                    <dt>{says}</dt>
                    <dd className={reason ? undefined : "in"}>
                      <Sign of={reason ? "stop" : "warning"} />
                      <code>{reason ?? "counted"}</code>
                    </dd>
                  </div>
                );
              })}
            </dl>
            <p>
              The last one gets through even if a script sent it, because a person could have played that round. If you spot a cheater, one call hides them. See <a href="/fair-play">what each limit catches</a>.
            </p>
            <details>
              <summary>These settings in plain English</summary>
              <p>
                <T>{inWords(settingsOf(BOARD))}</T>
              </p>
            </details>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <h2>Copy the code for your engine</h2>
        <ul className="engines">
          {ENGINES.map(([path, sign, name, says]) => (
            <li key={path}>
              <a href={path}>
                <Sign of={sign} />
                <b>{name}</b>
                <span>{says}</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="other">Using another engine? If it can make HTTPS requests, it can make <a href="/docs/no-server#calls">these calls</a>. There's no package to install.</p>
      </section>

      <section className="part wrap">
        <h2>Add a small server for coins, leagues and prizes</h2>
        <div className="cases">
          <div>
            <h3>With only your game</h3>
            <p>You can have boards for the best score, the first try or the total, and they can reset every day, week or season. Guests can move their scores to a new device with an 8-character code. Your game can count <a href="/docs/no-server#streaks">streaks and achievements</a> too, and since players could fake those, they can't give rewards.</p>
            <p>
              If you turn them on, your game can also <a href="/docs/saves">keep game saves online</a>, let players <a href="/docs/names">pick a name</a>, <a href="/docs/friends">add friends</a>, <a href="/docs/feedback">send you bug reports</a>, read an <a href="/notifications">inbox</a> and <a href="/player-levels">share the levels they make</a>. It can read <a href="/docs/no-server#config">live config</a> when it starts, such as a double XP switch. It can also <a href="/live-ops">report crashes and find out if it's too old</a>.
            </p>
            <p>
              Two games can also play <a href="/multiplayer">a match</a> without a server of yours. The result counts when both games report the same one, and players could fake that.
            </p>
          </div>
          <div>
            <h3>With a server, or one cloud function</h3>
            <p>
              Your code can check each round before it sends the score. The same players can also have <a href="/currencies">coins and XP</a>, <a href="/achievements">achievements that pay them</a> and <a href="/leagues">weekly leagues</a>.
              And a board that only your server posts to can pay out coins or items as prizes. A <a href="/tournaments">tournament</a> needs your server too.
            </p>
          </div>
        </div>
      </section>

      <End title="Put online high scores in your game" says="You need one board, one public key and the code for your engine. The docs have it for web games, Unity and Godot." next={["/fair-play", "/leaderboards", "/embeds"]} />
    </>
  ),
};
