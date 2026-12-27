import { Fragment, type ReactNode } from "react";
import { ABOUT } from "../worker/consent";
import { CARD_DAYS } from "../worker/end-dates";
import { ALL_CALLS, SITE } from "../worker/reference";
import { FREE_UNDER } from "../worker/license-words";
import { ROOMS } from "../worker/numbers";
import { BUTTON, REPO } from "../worker/website";
import { ACTION, BOARDS, type Board, LATE_DAYS, NIGHT, PLAYER, START, STEPS, after, along, cardX, flock, nth, placeOf, played, stepOf } from "./demo";
import { embedded, nameOf, near } from "./home/people";
import type { Thing } from "../src/signs";
import { fresh, says, weekdays } from "./home/rules";
import { Data, Head, Sign } from "./layout";
import { doorOf } from "./market/doors";
import { Quota, NAMES, Untested, Verdicts } from "./market/control";
import { Egg, Eggs } from "./market/eggs";
import { Bar, Foot, Line, Marked, Start } from "./market/frame";
import { Untried } from "./market/untried";

/* The home page, plain HTML like the docs, and complete without a script. site/play.ts brings it to life. */

export const HOME = {
  title: "Leaderboard & multiplayer API for games | ScoreRoost",
  description: "Leaderboards, streaks, quests and live matches for your game, from one API. It runs in your own Cloudflare account, and your coding agent can set it up.",
};

/** A wire passes here at both ends of its lane, in percent of the height of its row. site/home.css has the same two numbers. */
const [A, B] = [80, 62];
/** One board of the first screen. The picture is what stands there without the script, which draws the same players as eggs that have weight. */
function Wire({ board }: { board: Board }) {
  const now = after(board, [START]);
  const [mine, others] = [stepOf(board, now.score), flock(board)];
  const spot = (step: number) => ({ x: `${((100 * step) / STEPS).toFixed(1)}%`, y: `${(A + ((B - A) * step) / STEPS).toFixed(2)}%` });
  const first = others[0]!;
  return (
    <div className="wire" data-board={board.key}>
      <div className="lane">
        <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
          <line x1="-40%" x2="140%" y1={`${A - 0.4 * (B - A)}%`} y2={`${B + 0.4 * (B - A)}%`} />
          {others.toSorted((a, b) => b.deep - a.deep).map(({ step, deep }) => (
            <svg key={`${step} ${deep}`} {...spot(step)} overflow="visible">
              <use href="#shell" x={deep && (deep % 2 ? 6 : -6)} y={-6 * deep} opacity={[1, 0.7][deep] ?? 0.45} />
            </svg>
          ))}
          <svg {...spot(mine)} overflow="visible">
            <use href="#blue" />
          </svg>
        </svg>
      </div>
      <p className="who">
        <b>{board.title}</b> <span>{board.rule}</span>
      </p>
      <p className={`leader x${first.step}`}>
        <b>{nameOf(0)}</b> <span>1st, {first.score}</span>
      </p>
      <p className={`flag x${mine}`}>
        <b>{nth(now.place)}</b> <span>of {now.of}</span> <small>counted</small>
      </p>
    </div>
  );
}

const REQUEST = `  "scores": [
${BOARDS.map(({ key }) => `    { "board": "${key}", "score": **${START}** }`).join(",\n")}
  ]
}`;
const line = (board: string, period: string, result: string) => `{ "board": "${board}", "period": "${period}", "result": **"${result}"** }`;
const ANSWER = `{
  "duplicate": false,
  "scores": [
${BOARDS.map(({ key, period }) => `    ${line(key, period, "counted")}`).join(",\n")}
  ]
}`;

const EMAIL = (
  <>
    <Line>
      {'{ "error": '}
      <b className="no">"{NIGHT.wrong.error}"</b>,
    </Line>
    <Marked>{`  "issues": [{ "field": "",\n    "message": ${JSON.stringify(NIGHT.wrong.issues[0].message)} }] }`}</Marked>
  </>
);

const begin = fresh();
const [streak, points, goals, league, energy] = says(begin);
const Says = ({ of: [big, small] }: { of: [string, string] }) => (
  <p className="says">
    <b>{big}</b> <small>{small}</small>
  </p>
);
/** What else one event moves, each with the page that shows it. */
const REST: [page: string, sign: Thing, name: string, says: string, shows: ReactNode][] = [
  [
    "/streaks",
    doorOf("/streaks").sign,
    "Streaks",
    "Daily or weekly streaks that follow each player's time zone. If they miss a day, a freeze can save the streak.",
    <>
      <div className="wired">
        <div className="lane" />
      </div>
      <p className="scale" data-days="" aria-hidden="true">
        {weekdays(begin).map((day, i) => (
          <span key={i}>{day}</span>
        ))}
      </p>
      <Says of={streak!} />
    </>,
  ],
  [
    "/currencies",
    doorOf("/currencies").sign,
    "Currencies & XP",
    "Coins that players can spend, and XP that takes them up a level. You can cap how much they earn in a day.",
    <>
      <div className="wired">
        <div className="lane" />
      </div>
      <p className="scale" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i}>{i + 1}</span>
        ))}
      </p>
      <Says of={points!} />
    </>,
  ],
  [
    "/achievements",
    doorOf("/achievements").sign,
    "Achievements & quests",
    "Badges that players earn once or level by level, and quests that start again every day. A shared achievement counts what everyone does together.",
    <>
      <div className="wired">
        <div className="lane" />
      </div>
      <Says of={goals!} />
    </>,
  ],
  [
    "/leagues",
    doorOf("/leagues").sign,
    "Leagues",
    "Each week, players compete in a new group. The top few move up a tier, and the bottom few move down.",
    <>
      <div className="wired">
        <div className="lane" />
      </div>
      <Says of={league!} />
    </>,
  ],
  [
    "/docs/rules",
    "rule",
    "Energy & custom rules",
    "Energy that refills over time, or a pity timer that tells your server when a player is due a win.",
    <>
      <div className="bars" aria-hidden="true">
        {Array.from({ length: 5 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <Says of={energy!} />
    </>,
  ],
  [
    "/docs/webhooks",
    "webhook",
    "Webhooks",
    "Your server gets a webhook when a player earns an achievement, reaches a new level or is about to lose a streak.",
    <ol className="log">
      <li className="none">
        <span>Log</span> <b>no webhooks sent yet</b>
      </li>
    </ol>,
  ],
];

/** The code that a room answers with, as the docs show it. */
const { code: CODE } = ALL_CALLS.find(({ id }) => id === "guest-make-room")!.example!.answer as { code: string };
/** The ways into a match, each with the page that shows it. */
const PLAY: [page: string, name: string, says: ReactNode][] = [
  ["/party-games", "Friends join with a code", <>Your game shows eight characters, and up to {ROOMS.seats.most} players type them in. In a quiz, their answers stay hidden until everyone has picked one.</>],
  ["/matchmaking", "Strangers meet by rating", "Matchmaking looks for somebody of about the same level who's waiting now. Ranked matches move both ratings, and the ratings make a leaderboard."],
  ["/turn-based-games", "Or take a day for a turn", <>A turn can last from {ROOMS.seconds.least} seconds to {ROOMS.seconds.most / 86_400} days. In a long match nobody has to stay online, and a push can say whose turn it is. If both are there, they just play on.</>],
];
/** The two cards of the picture: a face for each, and who plays it. */
const HAND = [["9", "you"], ["6", "robin"]] as const;

/** The parts that a game adds later. /features has the others. */
const MORE = ["/tournaments", "/items", "/notifications", "/features"];
/** What a player can ask for, each one call. */
const RIGHTS: [id: string, says: string][] = [
  ["get-player", "Returns what the game stores about a player."],
  ["delete-player", "Deletes the player from the game."],
  ["hide-player", "Takes the player off public leaderboards."],
];
/** What a developer worries about before the first player comes. */
const KEPT: [page: string, sign: Thing, name: string, says: ReactNode, shows: ReactNode][] = [
  [
    "/your-cloud#limits",
    "limit",
    "Spending limits",
    <>
      Set a limit for most Cloudflare products your copy uses. It emails you when a limit is close and when one is reached, once you have set up email. One studio or one app can also have its own limits for its database and AI checks. A limit <a href="/docs/cost">can't stop every cost</a>, because a refused request still costs a request.
    </>,
    <Quota />,
  ],
  [
    "/fair-play#names",
    "check",
    "AI checks for names and messages",
    <>
      Turn a check on, and an AI model on Cloudflare looks at new player names, messages, profile texts, avatars or the titles of levels that players make. It catches most names that are bad everywhere. It misses many local swear words and it makes mistakes, so you have the last word. We've only measured the check for names. It never bans a player. Here's <a href="/docs/checks">what it can check</a>.
    </>,
    <Verdicts of={NAMES.slice(0, 3)} />,
  ],
  [
    "/docs/privacy",
    "locked",
    "Player privacy",
    <>Inactive players and old logs are deleted on schedule. You also get a list of the features that need a yes from your players, with the question and the text for your privacy notice.</>,
    <dl className="lines rights">
      {RIGHTS.map(([id, says]) => {
        const { method, path } = ALL_CALLS.find((call) => call.id === id)!;
        return (
          <div key={id}>
            <dt>
              <code>
                {method} {path}
              </code>
            </dt>
            <dd>{says}</dd>
          </div>
        );
      })}
    </dl>,
  ],
];

/** Today's board, as one read gives it. site/home/near.ts fills it again after each score. */
function Today() {
  const { list, gap, place, of, says } = near([START]);
  return (
    <table className="board" id="today">
      <caption>
        <b>{place}</b> <span>{of}</span> <small>{says}</small>
      </caption>
      <thead className="sr">
        <tr>
          {["Rank", "Player", "Chart", "Score"].map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {list.map(({ place, who, score, me }, i) => (
          <Fragment key={who}>
            {gap > 0 && i === gap && (
              <tr className="gap">
                <td colSpan={4} />
              </tr>
            )}
            <tr className={me ? "me" : undefined}>
              <td>{place}</td>
              <td>{who}</td>
              <td>
                <svg width="100%" height="42" overflow="visible" aria-hidden="true">
                  <line x1="0" x2="100%" y1="39" y2="39" />
                  <use href={me ? "#blue" : "#shell"} x={along(score)} y="38.5" />
                </svg>
              </td>
              <td>{score}</td>
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** A public board as worker/embed.ts and public/embed.css draw it, in the page of a made-up game. With `player`, a player who is signed in to the game looks at it. */
function Embed({ kind, game, more, colors, player = false }: { kind: string; game: string; more: string; colors: string; player?: boolean }) {
  const { list, cut } = embedded([START], player);
  // Where places are left out. With the player among the first, the same room stands empty at the end.
  const hole = player && (
    <tr className="hole" data-cut={cut < 5 || undefined} aria-hidden="true">
      <td colSpan={3} />
    </tr>
  );
  return (
    <figure className={`site ${kind}`}>
      <div className="page">
        <p className="game">
          <b>{game}</b> <span>{more}</span>
        </p>
        <div className="embed">
          <svg className="defs" width="0" height="0" aria-hidden="true">
            <radialGradient id={`${kind}-egg`} cx="0.64" cy="0.2" r="1">
              <stop className="lit" offset="0" />
              <stop className="mid" offset="0.46" />
              <stop className="dim" offset="1" />
            </radialGradient>
          </svg>
          <table>
            <caption>
              <b>Today</b> <span>{BOARDS[0].others.length + 1} players</span>
            </caption>
            <thead>
              <tr>
                <th scope="col">
                  <span aria-hidden="true">#</span>
                  <span className="sr">Place</span>
                </th>
                <th scope="col">Player</th>
                <th scope="col">Score</th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ place, who, score, me, look, at, large }, i) => (
                <Fragment key={who}>
                  {i === cut && hole}
                  <tr className={look || undefined}>
                    <td>{place}</td>
                    <th scope="row">
                      <span className="bird">
                        <b>{who}</b>
                        {player && <span className="you" hidden={!me}>You</span>}
                      </span>
                      <svg width="100%" height="16" aria-hidden="true">
                        <line x1="0" x2="100%" y1="15" y2="15" />
                        <ellipse cx={at} cy={large ? 7.5 : 9} rx={large ? 6 : 4.8} ry={large ? 7.5 : 6} fill={`url(#${kind}-egg)`} />
                      </svg>
                    </th>
                    <td>{score}</td>
                  </tr>
                </Fragment>
              ))}
              {cut === 5 && hole}
            </tbody>
          </table>
          <p className="by">ScoreRoost</p>
        </div>
      </div>
      <figcaption>
        <code>
          ?rows=5
          {colors.split(/(?=&)/).map((part) => (
            <Fragment key={part}>
              <wbr />
              {part}
            </Fragment>
          ))}
        </code>
      </figcaption>
    </figure>
  );
}

/** A score card of the visitor, with the parts that worker/card.ts puts on one. */
function Card() {
  const { place, of, score } = after(BOARDS[0], [START]);
  return (
    <svg id="card" viewBox="0 0 1200 630" role="img" aria-label={`A share card: ${nth(place)} of ${of} on Today, score ${score}`}>
      <rect className="field" width="1200" height="630" rx="24" />
      <text className="ink" x="72" y="112" fontSize="54" fontWeight="700">
        Today
      </text>
      <text x="72" y="164" fontSize="34">
        22 December 2026
      </text>
      <text className="ink value" id="card-place" x="60" y="398" fontSize="250" fontWeight="780">
        {nth(place)}
      </text>
      <text x="72" y="462" fontSize="42">
        of {of}
      </text>
      <text className="ink" x="1128" y="112" fontSize="46" fontWeight="600" textAnchor="end">
        You
      </text>
      <text className="ink value" id="card-score" x="1128" y="234" fontSize="110" fontWeight="700" textAnchor="end">
        {score}
      </text>
      <text x="1128" y="282" fontSize="34" textAnchor="end">
        Score
      </text>
      <path className="line" d="M72 556H1128" />
      <ellipse id="card-egg" cx={cardX(place, of)} cy="522" rx="26" ry="34" fill="url(#egg-light)" />
      <text x="72" y="604" fontSize="28" fontWeight="650">
        ScoreRoost
      </text>
    </svg>
  );
}

const Beat = ({ at, title, children, answer }: { at: string; title: string; children: ReactNode; answer?: ReactNode }) => (
  <li>
    <h3>
      <time>{at}</time> {title}
    </h3>
    <p>{children}</p>
    {answer && <pre>{answer}</pre>}
  </li>
);

export const Home = () => (
  <html lang="en">
    <Head title={HOME.title} description={HOME.description} path="/" css="/site.css">
      <link rel="stylesheet" href="/home.css" />
      <script type="module" src="/play.js" />
      <Data of={{ "@type": "WebSite", name: "ScoreRoost", url: `${SITE}/` }} />
      <Data of={{ "@type": "Organization", name: "ScoreRoost", url: `${SITE}/`, logo: `${SITE}/logo.png`, ...(REPO && { sameAs: [REPO] }) }} />
    </Head>
    <body>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <Eggs />
      <Bar at="/" clock />
      <main id="content">
        <div className="sky first" data-at="21:14">
          <div className="opening wrap">
            <h1>
              <span>Leaderboards, streaks</span> <span>and multiplayer</span> <span>for your game</span>
            </h1>
            <p className="lead">
              When a round ends, your server sends one event, and the player's rank, streak, achievements, coins and XP all move. When they want an opponent, a room code or matchmaking finds one. It's for games and apps, and it runs in your own Cloudflare account.
            </p>
            <p className="go">
              <Start />
              <a className="button" href="/why">
                Why not just a database table?
              </a>
            </p>
          </div>
          <div className="instrument" id="instrument">
            <div className="wires">
              {BOARDS.map((board) => (
                <Wire key={board.key} board={board} />
              ))}
            </div>
            <form className="play wrap" id="play" hidden>
              <div className="next">
                <label htmlFor="score">Your next score</label>
                <p aria-hidden="true">Drag the blue egg to pick a score, then let go to send it</p>
              </div>
              <input id="score" type="range" min="0" max="100" defaultValue="82" />
              <button className="button" type="submit">
                Send{" "}
                <span className="mono" id="next">
                  82
                </span>
              </button>
              <button className="button" type="button" id="reset" disabled>
                Start over
              </button>
              <p className="note">Made-up players, real rules</p>
              <p className="sr" id="said" role="status" />
            </form>
            <p className="tip" id="tip" aria-hidden="true" hidden />
          </div>
        </div>

        <section className="part wrap" data-at="21:24">
          <pre className="poster" id="poster" aria-hidden="true">
            "score": <b>{START}</b>
          </pre>
          <div className="split">
            <div>
              <h2>Send a score once, and three leaderboards update</h2>
              <p>This is the request behind the score you see above. It names a daily, a weekly and a first-try board. Each one applies its own rule, and the response tells you what happened there.</p>
              <p>
                It's plain HTTP and JSON, so there's no package to install. The <a href="/docs">quick start</a> takes you to your first score.
              </p>
            </div>
            <div className="talk">
              <h3>The request</h3>
              <pre id="sent">
                <Line>POST /v1/events</Line>
                <Line>
                  Idempotency-Key: <span id="round">round-1</span>
                </Line>
                <Marked>{`\n{\n  "player": "${PLAYER}",`}</Marked>
                <Line>
                  {'  "occurred_at": '}
                  <span className="one">
                    "<span id="when">{played(1)}</span>",
                  </span>
                </Line>
                <Marked>{REQUEST}</Marked>
              </pre>
              <h3>The response</h3>
              <div className="answers">
                <pre id="got">
                  <Marked>{ANSWER}</Marked>
                </pre>
                <pre id="again" className="gone">
                  <Marked>{'{ "duplicate": **true** }'}</Marked>
                </pre>
              </div>
              <p className="again">
                <button className="button" type="button" id="resend" hidden>
                  Send it again
                </button>{" "}
                <b id="times" role="status" />
              </p>
              <p className="quiet">Did a request time out? Retry with the same <code>Idempotency-Key</code>, and the score still counts once.</p>
            </div>
          </div>
          <div className="cases">
            <div>
              <h3>The player scores lower next time</h3>
              <p>Today keeps their best score and First try keeps their first. This week still adds the new one to the total.</p>
              <pre>
                <Marked>{BOARDS.map(({ key, period }) => line(key, period, NIGHT.worse.answer[key])).join(",\n")}</Marked>
              </pre>
            </div>
            <div>
              <h3>You send a field that doesn't exist</h3>
              <p>The API rejects the whole event and names the field it doesn't know, so you catch a typo right away. This event has an email address in it. Take that out and send the event again with the same key.</p>
              <pre>{EMAIL}</pre>
            </div>
          </div>
        </section>

        <section className="part wrap match" id="match" data-at="21:36">
          <pre className="poster" aria-hidden="true">
            "code": <b>"{CODE}"</b>
          </pre>
          <div className="split">
            <div>
              <h2>Let your players play each other</h2>
              <p>Add live rooms for 2 to {ROOMS.seats.most} players to your game. ScoreRoost keeps the seats, the turns and the clocks, and a player whose phone lost its signal can come back to the same seat.</p>
              <p>It's made for cards, boards, quizzes and puzzle races. A shooter needs something faster.</p>
              <p>
                <a className="to" href="/multiplayer"><Sign of="room" />Play a round of multiplayer against Robin</a>
              </p>
              <Untried of="rooms" />
            </div>
            <figure className="table">
              <div aria-hidden="true">
                <svg className="line" viewBox="0 0 100 10" preserveAspectRatio="none">
                  <path d="M0 0Q50 14 100 0" vectorEffect="non-scaling-stroke" />
                </svg>
                {HAND.map(([value, who]) => (
                  <Fragment key={who}>
                    <span className={`one ${who}`}>
                      {who === "you" && <Sign of="owner" />}
                      <Egg blue={who === "you"} />
                    </span>
                    <span className={`card ${who}`}>
                      <i>
                        <Egg />
                      </i>
                      <b>{value}</b>
                    </span>
                  </Fragment>
                ))}
              </div>
              <figcaption>Both cards stay face down until you and Robin have played one.</figcaption>
            </figure>
          </div>
          <div className="cases three">
            {PLAY.map(([page, name, says]) => (
              <div key={page}>
                <h3>
                  <a href={page}>{name}</a>
                </h3>
                <p>{says}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="part wrap" data-at="21:48">
          <div className="head">
            <h2>Spending limits, name checks and player privacy are built in</h2>
          </div>
          <ul className="counts kept">
            {KEPT.map(([page, sign, name, says, shows]) => (
              <li key={page}>
                <div>
                  <h3>
                    <Sign of={sign} />
                    <a href={page}>{name}</a>
                  </h3>
                  <p>{says}</p>
                </div>
                <div>{shows}</div>
              </li>
            ))}
          </ul>
          <p className="quiet">{ABOUT.eu}</p>
        </section>

        <section className="crowd" id="crowd" data-at="22:10">
          <div className="view">
            <canvas aria-hidden="true" />
            <div className="over wrap">
              <div>
                <h2>Show every player their rank, even among 30,000</h2>
                <p>Most players will never be first, so show them where they are and who to beat next. <span className="seen">Keep scrolling until you see all 30,000 made-up players, then drag your score and watch your rank change.</span></p>
              </div>
              <p className="count" aria-hidden="true" hidden>
                <b id="place">1</b> <span id="place-of">player, and it's you</span>
              </p>
            </div>
            <p className="tag" aria-hidden="true" hidden>
              You
            </p>
            <label className="sr" htmlFor="mine" hidden>
              Your score among 30,000 made-up players
            </label>
            <input id="mine" type="range" min="0" max="10000" step="10" defaultValue="7340" hidden />
            <p className="ends" aria-hidden="true" hidden>
              <span>0 points</span>
              <span className="drag">Drag to change your score</span>
              <span>10,000 points</span>
            </p>
          </div>
        </section>

        <section className="midnight" id="midnight" data-beat="2">
          <div className="hold">
            <i className="moon" aria-hidden="true" />
            <div className="wrap head">
              <h2>A late score still counts for the day it was played</h2>
              <div className="turn">
                <p className="big" id="big" aria-hidden="true">
                  <span>
                    <b>0</b>
                  </span>
                  <span>
                    <b>0</b>
                  </span>
                  <em>:</em>
                  <span>
                    <b>0</b>
                  </span>
                  <span>
                    <b>0</b>
                  </span>
                </p>
                <ol className="beats">
                  <Beat at="23:52" title="A round ends in a tunnel, with no signal">
                    Your game holds on to the score until the phone is back online.
                  </Beat>
                  <Beat at="00:00" title="The daily board resets">
                    Boards reset at midnight UTC, at the same time for everyone. You can still read yesterday's.
                  </Beat>
                  <Beat at="00:20" title="The score from 23:52 arrives" answer={<Marked>{line(NIGHT.late.answer.board, NIGHT.late.answer.period, NIGHT.late.answer.result)}</Marked>}>
                    Your server sends it with the time it was played, so it counts for yesterday. A score can arrive up to {LATE_DAYS} days late.
                  </Beat>
                </ol>
              </div>
            </div>
            <div className="days" id="days" aria-hidden="true">
              <div className="lane" />
              <p className="day" id="new-day">
                <b>Today</b> <span className="mono">2026-12-23</span> <span>no scores yet</span>
              </p>
              <p className="day" id="old-day">
                <b>
                  <span className="is">Today</span>
                  <span className="was">Yesterday</span>
                </b>{" "}
                <span className="mono">2026-12-22</span>
              </p>
              <p className="late" id="late">
                <b>{nth(placeOf(BOARDS[0].others, NIGHT.late.score))}</b> <span>with {NIGHT.late.score} points</span>
              </p>
            </div>
          </div>
        </section>

        <section className="rest" id="rest" data-at="01:30">
          <div className="wrap top">
            <h2>The same event updates streaks, XP and achievements</h2>
            <div>
              <p>Add what the player did, like finishing a puzzle. Every streak, currency, quest and league that you set up for that action picks it up.</p>
              <pre>{ACTION}</pre>
            </div>
          </div>
          <div className="controls" id="controls" hidden>
            <div className="wrap">
              <button className="button main" type="button" id="puzzle">
                Finish a puzzle
              </button>
              <button className="button" type="button" id="hint">
                <Sign of="currency" />
                Take a hint for 15 XP
              </button>
              <button className="button" type="button" id="day">
                <Sign of="dates" />
                Skip to the next day
              </button>
              <p>
                <b id="date">Tue 22 Dec</b> <span>A made-up player. In a test app, you can move the clock like this too.</span>
              </p>
              <p className="sr" id="moved" role="status" />
            </div>
          </div>
          <ul className="counts wrap" id="counts">
            {REST.map(([page, sign, name, text, shows]) => (
              <li key={page}>
                <div>
                  <h3>
                    <Sign of={sign} />
                    <a href={page}>{name}</a>
                  </h3>
                  <p>{text}</p>
                </div>
                <div className="shows">{shows}</div>
              </li>
            ))}
          </ul>
        </section>

        <section className="part wrap" data-at="02:45">
          <div className="ask">
            <h2>One request gets everything your leaderboard screen needs</h2>
            <div>
              <p>You get the player's rank, how many players there are, the percentage they beat, the top three and the players just above and below them. Here it is for the score at the top of this page.</p>
              <p className="quiet">
                No server? That works too. Your game can read public boards with a public key, and <a href="/docs/no-server">send scores without a backend</a> if you turn that on for a board. Players can fake those scores, so the board says they aren't checked. There are guides for <a href="/docs/unity">Unity</a>, <a href="/docs/godot">Godot</a> and <a href="/docs/web-game">HTML5 games</a>.
              </p>
              <p>
                <a className="to" href="/leaderboards"><Sign of="board" />Daily, weekly and all-time leaderboards</a>
              </p>
            </div>
          </div>
          <Today />
        </section>

        <section className="part wrap" data-at="03:50">
          <div className="ask">
            <h2>Embed a leaderboard, or give players a card to share</h2>
            <div>
              <p>Put a public board on your website with an iframe, in your own colors. One more API call makes a card with the player's rank. They can post the link anywhere, and it works for up to {CARD_DAYS} days.</p>
              <p>
                <a className="to" href="/embeds"><Sign of="share" />Try an embed in your game's colors</a>
              </p>
            </div>
          </div>
          <div className="places">
            <Embed kind="paper" game="Lantern Words" more="A word a day" colors="&bg=f2eee7&text=150f0c&accent=0c4649" />
            <Embed kind="neon" game="Night Lap" more="One lap, one try" colors="&bg=00090c&text=f2eee7&accent=e24d8b" player />
            <figure className="held">
              <Card />
              <figcaption>Your own rank as a share card. A real card shows a made-up name, two words and a number, and keeps the rank from the time it was made.</figcaption>
            </figure>
          </div>
          <p className="quiet made">Both games and their players are made up. In the second one the player is signed in, so their own row is highlighted.</p>
        </section>

        <section className="part wrap games" data-at="04:20">
          <h2>Add tournaments, items and messages when you need them</h2>
          <p>Each one is off until you turn it on.</p>
          <Untested />
          <ul>
            {MORE.map(doorOf).map(({ path, nav, says, sign }) => (
              <li key={path}>
                <a href={path}>
                  <Sign of={sign} />
                  <b>{nav}</b> <span>{says}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="part wrap games" data-at="04:40">
          <h2>Gamification for games and apps</h2>
          <ul>
            {["/daily-puzzles", "/arcade-games", "/learning-apps"].map(doorOf).map(({ path, nav, says, sign }) => (
              <li key={path}>
                <a href={path}>
                  <Sign of={sign} />
                  <b>{nav}</b> <span>{says}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="part wrap" data-at="05:00">
          <div className="ask">
            <h2>Let your coding agent set it up over MCP</h2>
            <div>
              <p>ScoreRoost comes with its own MCP server. Connect Claude Code, Cursor or another MCP client, describe your game, and the agent creates your leaderboards, achievements, streaks and currencies.</p>
              <p>It can do a dry run first, which saves nothing and tells you in plain words what each part will do. None of its tools can send a score or a push. Scores come from your game or its server.</p>
              <p>
                <a className="to" href="/agents"><Sign of="agent" />See an agent set up a leaderboard over MCP</a>
              </p>
            </div>
          </div>
        </section>

        <section className="close" data-at="05:20">
          <div className="wrap">
            <h2>It all runs in your own Cloudflare account</h2>
            <div className="split">
              <div>
                <p className="lead">
                  ScoreRoost is self-hosted. Your leaderboards, players and API keys are in your account, and nothing of ours has to stay online for your game to keep working. One copy runs all your games. Cloudflare may bill you for what it uses.
                  {!BUTTON && " The code isn't public yet, so you can't deploy it today. The button opens a page with what you'll need and every step."}
                </p>
                {BUTTON && (
                  <p>
                    ScoreRoost is source available. It's free if your whole studio earned less than {FREE_UNDER} in the last 12 months. If it earned {FREE_UNDER} or more, you need a <a href="/docs/license">commercial license</a> to use it in production.
                  </p>
                )}
                <p className="go">
                  <Start />
                  <a className="button" href="/your-cloud">
                    What runs in your account
                  </a>
                </p>
              </div>
              <div className="talk">
                <h3>Your first steps after a deploy</h3>
                <ol className="steps">
                  <li>Open your copy. It has the API, a dashboard for you and your team, and the docs.</li>
                  <li>Sign in as the owner and add your game.</li>
                  <li>Create your first leaderboard on the dashboard, or ask your coding agent to do it.</li>
                  <li>
                    <span>
                      Make a secret key and send your first score. The response says <code>"counted"</code>.
                    </span>
                  </li>
                </ol>
              </div>
            </div>
          </div>
          <div className="last" id="last" aria-hidden="true">
            <i className="sun" />
          </div>
        </section>
      </main>
      <Foot />
    </body>
  </html>
);
