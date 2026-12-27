import { nth } from "../../worker/app-object/format";
import { forAdults } from "../../worker/children";
import { LADDER, MATCHMAKING, ROOMS } from "../../worker/numbers";
import { ALL_CALLS, APP } from "../../worker/reference";
import { setup } from "../../worker/schemas";
import { outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { Untried } from "./untried";
import { BEGIN, LANGUAGES, OTHERS, PLAYED, RANGE, SEASON, matchOf, ratedOf, reachOf, saysOf } from "./waiting-line";

/** The setup of the page, with the values that matter between ** marks. */
export const SETUP = `{
  "boards": [{
    "key": "ranked", "title": "Ranked",
    "mode": "latest", **"period": "month"**
  }],
  "ladders": [{
    "key": "ranked", "title": "Ranked",
    "board": "ranked", "referee": "agree"
  }],
  "rooms": [{
    "key": "duel", "title": "Duel",
    "seats": { "least": 2, "most": 2 },
    "moves": "turns", "turn_seconds": 30,
    "referee": "agree", **"ladder": "ranked"**,
    **"matchmaking"**: {
      **"wait_seconds": 60**,
      **"match_on": ["language", "mode"]**
    }
  }]
}`;
const parsed = setup.parse(JSON.parse(SETUP.replaceAll("**", "")));
const duel = parsed.rooms![0]!;
const wait = duel.matchmaking!.wait_seconds;

/** What a game sends to join the line: alone, as the first of two friends, and as the second. */
export const JOINS = {
  alone: '{ "join": { "fields": { "language": "en", "mode": "blitz" } } }',
  first: '{ "join": { **"party_of": 2**, "fields": { "language": "en", "mode": "blitz" } } }',
  second: '{ "join": { **"party": "K7MPQXRT"** } }',
};

const found = matchOf(BEGIN);
const says = saysOf(BEGIN, found);
const rated = ratedOf(PLAYED);
const ratings = ALL_CALLS.find(({ id }) => id === "guest-ratings")!.example.answer;

const at = (rating: number) => `${((100 * Math.max(0, Math.min(RANGE.most - RANGE.least, rating - RANGE.least))) / (RANGE.most - RANGE.least)).toFixed(2)}%`;
const reach = [BEGIN.rating - reachOf(found.after), BEGIN.rating + reachOf(found.after)] as const;

const LATER = [0, 5, 15, 30];
const ALONE: [title: string, code: string | null, says: string][] = [
  ["Half the wait is over", null, "A match for 2 to 4 players stops holding out for four. It starts with two or three, if their ratings are close enough by then."],
  ["The whole wait is over", '{ "nobody": true }', "That's the message your game gets. It can offer another try or a solo game."],
  ["You allow computer players", '"computers": true', "Instead of ending the wait, ScoreRoost starts the match with enough computer players to reach your minimum. Your game makes their moves, and nobody's rating changes."],
  ["The other player never connects", null, `The match starts ${ROOMS.start.line} seconds after the first player gets there, with whoever has come. If that's too few, it ends and nobody loses points.`],
];
const RULES: [title: string, says: string][] = [
  [`The first ${LADDER.first} matches count double`, `A new player starts at ${LADDER.start} and gets to their real level sooner. When an experienced player meets someone that new, the experienced player's rating moves only half as far.`],
  ["Playing the same person all day doesn't pay", `When the same two meet again within 24 hours, a match counts half from the ${nth(LADDER.half)} one on, and nothing from the ${nth(LADDER.none)}.`],
  ["It works for more than two players", "Each player's place is compared with everyone else's, so coming second of four can still earn points. Friends who queued together don't take points from each other."],
  ["Room codes and rematches don't count", "Only matches from the queue, and matches your server sets up, move a rating. Friends can play each other as often as they like without touching their ratings."],
];
const LACKS = [
  "Matches are for turn-based games, quizzes and puzzle races. They aren't made for shooters or anything with shared physics.",
  "It doesn't build balanced teams. There's no two against two, and there are no team ratings.",
  "It doesn't measure ping. If distance matters in your game, send a region as one of your fields.",
  "Ratings are plain Elo, one number per player and ladder. They don't track how sure that number is, and you can't change the formula.",
  "ScoreRoost doesn't know the rules of your game. Only your server can refuse an illegal move, in matches where players take turns.",
  "Nobody can watch a match or join one that has started, and there's no chat.",
  `Up to ${MATCHMAKING.waiting.toLocaleString("en-US")} players of one app can wait at the same time, and up to ${MATCHMAKING.made} of them can be guests. After that, new ones can't join the queue until there's room.`,
  `A player can join the queue ${MATCHMAKING.a_day.usual} times a day, or ${MATCHMAKING.a_day.made} times as a guest.`,
];

export const matchmaking: Show = {
  path: "/matchmaking",
  title: "Matchmaking API with Elo ratings for games | ScoreRoost",
  description: "Matchmaking API that pairs players by Elo rating and widens the search as they wait. Match on language or mode, and show ratings on a ranked ladder.",
  sky: "deep",
  files: ["matchmaking.css", "matchmaking.js"],
  body: (
    <>
      <Opening
        title="Skill-based matchmaking with Elo ratings"
        lead="A player presses Play, and ScoreRoost finds someone close to their rating. If nobody's that close, it looks further with every second. After the match both ratings move, and you can show them on a ranked leaderboard."
        more={["/docs/rooms#strangers", "Matchmaking docs"]}
      >
        <div className="queue wrap">
          <div className="lane" id="lane">
            <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
              <g className="still">
                <line x1="0" x2="100%" y1="100%" y2="100%" />
                <line className="lit" x1={at(reach[0])} x2={at(reach[1])} y1="100%" y2="100%" />
                {[...OTHERS, BEGIN].map((one) => (
                  <svg key={one.rating} x={at(one.rating)} y="100%" overflow="visible">
                    <path d={outline(one === BEGIN ? 44 : 30)} fill={one === BEGIN ? "url(#egg-light)" : "url(#shell-light)"} />
                  </svg>
                ))}
              </g>
              {OTHERS.map(({ rating, language }) => (
                <g key={rating} data-rating={rating} className={rating === found.rating ? "met" : undefined}>
                  <text x={at(rating)} y="100%" dy="2.6em">
                    {rating}
                  </text>
                  <text className="speaks" x={at(rating)} y="100%" dy="4em">
                    {LANGUAGES[language]}
                  </text>
                </g>
              ))}
              <text className="me" id="me" x={at(BEGIN.rating)} y="100%" dy="-4.9em">
                You {BEGIN.rating}
              </text>
            </svg>
            <input className="perch" id="rating" type="range" min={RANGE.least} max={RANGE.most} step={RANGE.step} defaultValue={BEGIN.rating} aria-label="Your rating" hidden />
          </div>
          <p className="sr">Six players are waiting: {OTHERS.map(({ rating, language }) => `${rating}, ${LANGUAGES[language]}`).join("; ")}.</p>
          <p className="says">
            <b id="big">{says.big}</b> <span id="small">{says.small}</span>
          </p>
          <div className="aside">
            <fieldset className="pick" id="languages" hidden>
              <legend>Language you want to play in</legend>
              <div>
                {Object.entries(LANGUAGES).map(([key, name]) => (
                  <label key={key}>
                    <input type="radio" name="language" value={key} defaultChecked={key === BEGIN.language} />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p id="how" hidden>
              Drag the egg to change your rating. The search runs faster here than in a real match.
            </p>
            <Untried of="rooms" />
          </div>
          <p className="sr" id="said" role="status" />
        </div>
      </Opening>

      <section className="part wrap" id="search">
        <div className="split">
          <div>
            <h2>The longer players wait, the wider the search gets</h2>
            <p>
              Two players can meet right away if they're within {MATCHMAKING.near} points of each other. Every second that both have waited adds {MATCHMAKING.wider} more. So a busy game gets close matches, and players in a quiet one can still find someone.
            </p>
            <p>
              You decide when to give up, from {MATCHMAKING.wait.least} seconds to {MATCHMAKING.wait.most / 60} minutes. A match over days can <a href="#closed">look for days</a>.
            </p>
          </div>
          <div>
            <table className="team reach">
              <thead>
                <tr>
                  <th scope="col">Both have waited</th>
                  <th scope="col">Points apart</th>
                  <th scope="col">Someone with {LADDER.start} can meet</th>
                </tr>
              </thead>
              <tbody>
                {LATER.map((seconds) => (
                  <tr key={seconds}>
                    <th scope="row">{seconds ? `${seconds} seconds` : "Not at all"}</th>
                    <td>
                      <b>Points apart</b>up to {reachOf(seconds)}
                    </td>
                    <td>
                      <b>Someone with {LADDER.start} can meet</b>
                      {LADDER.start - reachOf(seconds)} to {LADDER.start + reachOf(seconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="after">
              You can also match on up to {MATCHMAKING.match_on} fields of your own, such as language, game mode or region. Only players who sent the same values meet, however long they wait. Add your game's version if two versions can't play each other.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="friends">
        <div className="head">
          <h2>Match strangers, and keep friends together</h2>
          <p>
            A match can have {ROOMS.seats.least} to {ROOMS.seats.most} players. Everyone in it has to be close enough in rating to everyone else.
          </p>
        </div>
        <div className="cases">
          <div>
            <h3>Strangers have to say yes first</h3>
            <p>Before a player's first match with strangers, your game has to ask. Say what the others will see: their public name, look, rating and moves, and whether they're connected. Only connect to the queue after they've pressed the button.</p>
            <Sample what="Your game joins the queue">{JOINS.alone}</Sample>
            <p>
              If one player <a href="/docs/friends">blocked</a> another, the queue never puts them in the same match.
            </p>
          </div>
          <div>
            <h3>Friends can queue as a group</h3>
            <p>This makes sense in matches for three or more. One friend says how many they are and gets a code for the others. Once they're all there, the search starts with their average rating, and they end up in the same match. The first friend's language and mode count for everyone.</p>
            <Sample what="The first friend, and the one with the code">{`${JOINS.first}\n${JOINS.second}`}</Sample>
            <p>
              Only want to play each other? Skip the queue and use a <a href="/party-games">room code</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="nobody">
        <div className="split">
          <div>
            <h2>What happens when nobody else is online</h2>
            <p>New games are quiet at 4 in the morning. You set how long players wait, and what they get when nobody turns up.</p>
          </div>
          <dl className="lines">
            {ALONE.map(([title, code, says]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>
                  {code && <code>{code}</code>} {says}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="part wrap" id="closed">
        <div className="split">
          <div>
            <h2>Find an opponent while the game is closed</h2>
            <p>
              For matches over days, nobody has to sit in the queue. Set <code>matchmaking.wait_days</code> from 1 to {MATCHMAKING.days}, and your game calls <code>POST /v1/public/PUBLIC_KEY/rooms/find</code> once. When somebody fits, the match begins, and whoever waited gets a message if you wrote the text for it.
            </p>
          </div>
          <dl className="lines">
            <div>
              <dt>The search widens by the hour</dt>
              <dd>
                It starts at {MATCHMAKING.near} points each way and adds {MATCHMAKING.wider} for every hour of waiting.
              </dd>
            </div>
            <div>
              <dt>Ratings that only pick opponents</dt>
              <dd>
                Turn off rated matches for a room kind, and a ladder still finds the opponent, but no match moves its ratings.
              </dd>
            </div>
            <div>
              <dt>No waiting at all</dt>
              <dd>
                Players can also <a href="/turn-based-games#strangers">play against a team that somebody left behind</a>, if your server judges the moves.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="part wrap" id="ratings">
        <div className="split">
          <div>
            <h2>Elo ratings that move after ranked matches</h2>
            <p>Beat someone stronger and you gain more than you would against someone weaker. Lose to them and it costs you less. It's the formula that chess made famous, and you don't have to write it.</p>
            <p id="try" hidden>
              Set two ratings and a result to see what each player gets.
            </p>
          </div>
          <div className="elo">
            <div className="peg" hidden>
              <label htmlFor="you">Your rating</label> <output htmlFor="you" aria-live="off">{PLAYED.you}</output>
              <input id="you" type="range" min={RANGE.least} max={RANGE.most} step={RANGE.step} defaultValue={PLAYED.you} />
            </div>
            <div className="peg" hidden>
              <label htmlFor="them">Their rating</label> <output htmlFor="them" aria-live="off">{PLAYED.them}</output>
              <input id="them" type="range" min={RANGE.least} max={RANGE.most} step={RANGE.step} defaultValue={PLAYED.them} />
            </div>
            <fieldset className="pick" id="came" hidden>
              <legend>Result</legend>
              <div>
                {([[1, "You win"], [0.5, "Draw"], [0, "You lose"]] as const).map(([came, name]) => (
                  <label key={came}>
                    <input type="radio" name="came" value={came} defaultChecked={came === PLAYED.came} />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="case" id="case">
              You have {PLAYED.you} points, they have {PLAYED.them}, and you win.
            </p>
            <dl className="moved">
              {(["you", "them"] as const).map((who) => (
                <div key={who}>
                  <dt>{who === "you" ? "You" : "They"}</dt>
                  <dd>
                    <b id={`${who}-change`}>{rated[who].change}</b> <span id={`${who}-line`}>{rated[who].line}</span>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="after">
              <span id="odds">{rated.odds}</span> Both have played at least {LADDER.first} rated matches here.
            </p>
            <p className="sr" id="rated" role="status" />
          </div>
        </div>
        <dl className="lines rules">
          {RULES.map(([title, says]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{says}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="part wrap" id="season">
        <div className="split">
          <div>
            <h2>Put ratings on a ranked ladder with seasons</h2>
            <p>
              The ratings are the scores of a normal <a href="/leaderboards">leaderboard</a>, so you get ranks and the players just ahead without extra work.
            </p>
            <p>
              If that leaderboard resets, every month for example, each player starts the new season halfway back to {LADDER.start}. Someone with {SEASON.before} plays their first ranked match of the month from {SEASON.after}, and their rating stays at {SEASON.before} until then.
            </p>
          </div>
          <div>
            <Sample what="A player's ratings, as your game reads them">{ratings}</Sample>
            <p className="after">
              <code>provisional</code> is <code>true</code> in a player's first {LADDER.first} rated matches. Your game can show a question mark next to those.
            </p>
          </div>
        </div>
        <div className="cases">
          <div>
            <h3>Without a server, the games agree on the result</h3>
            <p>Each player's game reports who won, and the ratings move if the reports agree. Two friends can still make up a result, so this ladder can't give prizes.</p>
          </div>
          <div>
            <h3>With a server, yours decides</h3>
            <p>
              You get a webhook when the match is over, check the moves and send the result. Use this if a rank is worth something. Guests need <a href="/docs/sign-in">an account</a> before they can join this queue. <a href="/multiplayer#winner">How a match gets its winner</a> has the details.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="setup">
        <div className="head">
          <h2>Set up ranked matchmaking with one request</h2>
          <p>
            This makes a duel, its queue and a monthly ladder. Your game joins over a WebSocket, so there's nothing to install in Godot, Unity or a browser game. We've only tried it from JavaScript so far.
          </p>
        </div>
        <div className="pair">
          <div>
            <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
          </div>
          <div>
            <Sample what="Your game, once the player has said yes and pressed Play">{`const line = new WebSocket(\n  "${APP.replace("http", "ws")}/v1/public/PUBLIC_KEY/matchmaking/${duel.key}/connect",\n  ["scoreroost", PLAYER_TOKEN]\n);\nline.onopen = () => line.send(JSON.stringify(\n  ${JOINS.alone}\n));\nline.onmessage = ({ data }) => {\n  const said = JSON.parse(data);\n  if (**said.room**) enterRoom(said.room);\n  if (**said.nobody**) offerAnotherTry();\n};`}</Sample>
            <p className="after">
              <code>said.room</code> is the match to connect to, and <code>nobody</code> comes after {wait} seconds here. If the player cancels, close the connection and they're out of the queue. If you let them wait longer than {Math.floor(ROOMS.late / 60)} minutes, send <code>ping</code> every {ROOMS.ping} seconds, or the connection can close. The <a href="/docs/rooms">rooms guide</a> has a whole game to copy, with <code>enterRoom</code> and the player token in it.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="lacks">
        <div className="split">
          <div>
            <h2>What this matchmaking can't do</h2>
            <p>
              For how the match itself runs, from turn timers to lost connections, see <a href="/multiplayer">multiplayer</a>.
            </p>
            <p>
              Your privacy notice has to say that a rating decides whom players meet. The docs have <a href="/docs/privacy#list">the sentences for it</a>.
            </p>
            <p>{forAdults("matchmaking")}</p>
          </div>
          <ul className="lacks">
            {LACKS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </section>

      <End title="Give your players a fair opponent" says="Deploy your copy, send the setup above and open your game in two browsers." next={["/turn-based-games", "/multiplayer", "/leaderboards"]} />
    </>
  ),
};
