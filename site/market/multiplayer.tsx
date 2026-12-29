import { nth } from "../../worker/app-object/format";
import { changesOf } from "../../worker/app-object/ladder";
import { forAdults } from "../../worker/children";
import { LADDER, MATCHMAKING, ROOMS } from "../../worker/numbers";
import { ALL_CALLS, APP } from "../../worker/reference";
import { setup } from "../../worker/schemas";
import { T } from "../layout";
import { BEGIN, MATCHED, PICKS, WAITING, type Who, saysOf, screensOf } from "./duel";
import { Egg, outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { Untried } from "./untried";

/** The setup of the page, with the values that matter between ** marks. */
export const SETUP = `{
  "boards": [{
    "key": "ranked", "title": "Ranked",
    "mode": "latest"
  }],
  "ladders": [{
    "key": "ranked", "title": "Ranked",
    "board": "ranked", "referee": "agree"
  }],
  "rooms": [{
    "key": "duel", "title": "Duel",
    "seats": { "least": 2, "most": 2 },
    **"moves": "turns"**, **"turn_seconds": 30**,
    **"away_seconds": 60**, "when_left": "last",
    "referee": "agree", "ladder": "ranked",
    "matchmaking": {
      "wait_seconds": 60, "match_on": ["language"]
    }
  }]
}`;
const duel = setup.parse(JSON.parse(SETUP.replaceAll("**", ""))).rooms![0]!;
/** What a game sends in a match, one message on each line. */
export const MESSAGES = `{ "ready": true }
{ "id": 1, "round": 1, **"move": { "card": 7 }** }
{ "result": [{ "seat": 0, "place": 1 }, { "seat": 1, "place": 2 }] }
{ "done": 1 }`;

const exampleOf = (id: string) => ALL_CALLS.find((call) => call.id === id)!.example as { body: any; answer: any };
const made = exampleOf("guest-make-room").answer as { room: string; code: string; seat: number; expires_at: string };
const dealt = exampleOf("private-room").body as { player: string; data: { cards: string[] } };
const cards = dealt.data.cards.map((card) => `"${card}"`).join(", ");

/** What a match of two moves, by the engine's own rule. `counts`: how much of it, when the same two met before. */
export const changeOf = (winner: number, loser: number, counts = 1) => {
  const side = { player: null, party: 0, games: LADDER.first };
  return changesOf([{ ...side, seat: 0, place: 1, rating: winner }, { ...side, seat: 1, place: 2, rating: loser }], () => counts).map(({ change }) => change) as [number, number];
};
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const RATED: [match: string, change: [number, number]][] = [
  ...[[1000, 1000], [1000, 1200], [1200, 1000]].map(([winner, loser]): [string, [number, number]] => [`${winner} beats ${loser}`, changeOf(winner!, loser!)]),
  [`The same two, for the ${nth(LADDER.none)} time in 24 hours`, changeOf(1000, 1000, 0)],
];

const FIRST = saysOf(BEGIN);
const spot = (pick: number) => `${(100 * (pick - 0.5)) / PICKS.length}%`;

/** One phone: what it says of both players, its wire, and the numbers under it. The script draws the wire again. */
const Screen = ({ of }: { of: Who }) => {
  const seen = screensOf(BEGIN)[of];
  return (
    <div className="screen" role="group" aria-labelledby={`${of}-screen`}>
      <div className="whose">
        <p id={`${of}-screen`}>{of === "you" ? "Your screen" : "Robin's screen"}</p>
        {of === "you" && (
          <button className="button" type="button" id="again" hidden>
            Play another round
          </button>
        )}
      </div>
      <div className="seen">
        {(["you", "robin"] as const).map((who) => (
          <p key={who} id={`${of}-${who}`} className={seen[who] === null ? "none" : undefined}>
            <Egg blue={who === "you"} />
            <span>{FIRST.lines[of][who]}</span>
          </p>
        ))}
      </div>
      <div className="lane" data-lane={of}>
        <svg className="still" width="100%" height="100%" overflow="visible" aria-hidden="true">
          <line x1="0" x2="100%" y1="100%" y2="100%" />
          {seen.robin !== null && (
            <svg x={spot(seen.robin)} y="100%" overflow="visible">
              <path d={outline(38)} fill="url(#shell-light)" />
            </svg>
          )}
        </svg>
      </div>
      <div className="under">
        <ol className="scale" aria-hidden="true">
          {PICKS.map((pick) => (
            <li key={pick}>
              <span>{pick}</span>
            </li>
          ))}
        </ol>
        {of === "you" && (
          <fieldset id="picks" hidden>
            <legend>Pick a number</legend>
            {PICKS.map((pick) => (
              <button key={pick} className="button" type="button" value={pick}>
                {pick}
              </button>
            ))}
          </fieldset>
        )}
      </div>
    </div>
  );
};

/** The wire of ratings, from 600 to 1800. */
const at = (rating: number) => `${((rating - 600) / 12).toFixed(2)}%`;
const me = WAITING.find(({ you }) => you)!;
const reach = MATCHMAKING.near + MATCHED.after * MATCHMAKING.wider;
const closer = WAITING.find(({ rating, language }) => language !== me.language && Math.abs(rating - me.rating) < reach)!;
const LANGUAGE: Record<string, string> = { EN: "English", DE: "German" };

const LINES: [title: string, code: string, says: string][] = [
  ["One after the other", '"moves": "turns"', `For board and card games. Each turn has a clock, from ${ROOMS.seconds.least} seconds to ${ROOMS.seconds.most / 86_400} days. A move out of turn is refused.`],
  ["All at once", '"moves": "together"', "For quizzes and guessing games. Moves stay hidden until everyone has moved or the time's up, then everyone gets them together."],
  ["Whenever they like", '"moves": "free"', "For puzzle races. Everyone gets the same random seed, so your game can build the same puzzle for all of them."],
];

const AWAY: [seconds: number, title: string, says: string][] = [
  [5, "They come back to the same seat", "Their game says which update it saw last and gets everything after that, in order."],
  [duel.turn_seconds!, "They miss their turn", `The clock runs out and the other player is next. After ${ROOMS.missed} missed turns in a row, they're out.`],
  [duel.away_seconds!, "They're out, and the other player wins", "With more than two players, the rest play on. You can also have the match end without a result. If your server picks winners, it decides this one too."],
];

const AGREED: [happens: string, result: string][] = [
  ["Both games report the same winner", "It counts"],
  ["The match is over, and one game reports nothing", "The other report counts, once the time of the quiet game is up"],
  ["The games disagree", "It counts for nobody"],
];

const LACKS = [
  "Rooms aren't made for shooters, racing games or anything with shared physics.",
  "ScoreRoost doesn't know the rules of your game. It checks whose turn it is, and only your server can refuse an illegal move.",
  "Nobody can watch a match or join one that has started.",
  "There are no ratings for teams, such as two against two.",
  "There's no chat or voice. Don't put text that players type into a move, because nothing checks it.",
  `Finished matches aren't kept to watch again. The moves are deleted ${ROOMS.record.hours} hours after the end, or after up to ${ROOMS.record.days} days if your server decides the result. Cloudflare's own history of the storage can hold them for up to 30 days more. Who played and how it ended is kept for ${ROOMS.record.days} days.`,
  "Matches can use only part of your app's daily limit for database writes. Once they've used it, no new match starts that day, but scores still count. At a spending limit, a match that's being played can end without a result.",
];

export const multiplayer: Show = {
  path: "/multiplayer",
  title: "Multiplayer backend for card and board games | ScoreRoost",
  description: "Multiplayer backend for card, board and quiz games: private rooms, matchmaking, turn clocks and reconnects, all in your own Cloudflare account.",
  sky: "night",
  files: ["multiplayer.css", "multiplayer.js"],
  body: (
    <>
      <Opening
        title="Add online multiplayer to your game"
        lead={`For card games, board games, quizzes and puzzle races with ${ROOMS.seats.least} to ${ROOMS.seats.most} players. They join with a room code or get matched by rating. ScoreRoost keeps the order of moves and the clock, and it can hide each move until everyone has made theirs.`}
        more={["/docs/rooms", "Rooms docs"]}
      >
        <div className="screens wrap">
          <p className="says">
            <b id="big">{FIRST.big}</b> <span id="small">{FIRST.small}</span>
          </p>
          <Screen of="you" />
          <Screen of="robin" />
          <div className="note">
            <p>Here you see both screens at once. In a match, each player only sees their own.</p>
            <Untried of="rooms" />
          </div>
          <p className="sr" id="said" role="status" />
        </div>
      </Opening>

      <section className="part wrap" id="line">
        <div className="head">
          <h2>Match players by rating, and widen the search as they wait</h2>
          <p>
            A player joins the matchmaking queue, and ScoreRoost looks for someone close to their rating. It starts at {MATCHMAKING.near} points each way and adds {MATCHMAKING.wider} for every second that both have waited. You can also match on up to {MATCHMAKING.match_on} fields of your own, such as language or game mode. The page about <a href="/matchmaking">matchmaking</a> shows how a search goes.
          </p>
        </div>
        <figure className="search">
          <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
            <line x1="0" x2="100%" y1="100%" y2="100%" />
            <line className="lit" x1={at(me.rating - reach)} x2={at(me.rating + reach)} y1="100%" y2="100%" />
            {[600, 900, 1200, 1500, 1800].map((rating) => (
              <text key={rating} className={rating % 600 ? "mark half" : "mark"} x={at(rating)} y="100%" dy="2em">
                {rating}
              </text>
            ))}
            {WAITING.map(({ rating, language, you }, i) => (
              <g key={rating}>
                <svg x={at(rating)} y="100%" overflow="visible">
                  <path d={outline(you ? 38 : 28)} fill={you ? "url(#egg-light)" : "url(#shell-light)"} />
                </svg>
                <text className={`${i % 2 ? "high" : "low"}${you ? " me" : ""}`} x={at(rating)} y="100%">
                  {you && "You "}
                  {rating} {language}
                </text>
              </g>
            ))}
          </svg>
          <figcaption>
            <span className="sr">Four players are waiting: {WAITING.filter(({ you }) => !you).map(({ rating, language }) => `${rating}, ${LANGUAGE[language]}.`).join(" ")}</span>
            <b>Matched after {MATCHED.after} seconds</b>
            <span>
              You have {me.rating} points, and they have {MATCHED.rating}. The search reached that far after {MATCHED.after} seconds. The player with {closer.rating} was closer, but plays in {LANGUAGE[closer.language]}.
            </span>
          </figcaption>
        </figure>
        <div className="cases">
          <div>
            <h3>Play with friends</h3>
            <p>One player opens a room and gets a code of {made.code.length} characters. Friends type it in, and the match starts when everyone's ready. Private matches never change a rating. That's how <a href="/party-games">party games</a> work.</p>
          </div>
          <div>
            <h3>Play with strangers</h3>
            <p>Before a player's first match with strangers, your game has to ask. Tell them what the others will see: their public name, look, rating and moves, and whether they're connected. Until they say yes, they aren't in the queue and nobody sees them.</p>
          </div>
        </div>
        <p className="after">If nobody else is waiting, your game can fill the empty seats with computer players, if you allow it. Those matches don't change ratings.</p>
      </section>

      <section className="part wrap" id="moves">
        <div className="split">
          <div>
            <h2>Choose how players make their moves</h2>
            <p>You set this once for each kind of match. ScoreRoost puts every move in one order, with the server's time on it, so all the games in a room see the same match.</p>
          </div>
          <div>
            <dl className="lines">
              {LINES.map(([title, code, says]) => (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>
                    <code>{code}</code> {says}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="after">
              <a href="/turn-based-games">Matches can also take days</a>, with a day or more for each turn. Set <code>"away_seconds": null</code> and nobody has to stay connected, and a missed turn puts a player out unless you allow more. If you <a href="/docs/messages">write a message for it</a>, players who are away find it in your game's inbox when it's their turn. Players can also <a href="/turn-based-games#strangers">find a stranger with the game closed, or play against a team that somebody left behind</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="hand">
        <div className="head">
          <h2>Deal cards that only one player can see</h2>
          <p>Your server shuffles the deck and sends each player their own hand. The others don't get it, not even when they reconnect and ask for everything they missed.</p>
        </div>
        <div className="pair">
          <Sample what="Your server deals to one player">{`curl -X POST ${APP}/v1/rooms/ROOM/private \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{ **"player": "${dealt.player}"**, "data": { "cards": [${cards}] } }'`}</Sample>
          <figure className="sample">
            <figcaption>What each screen gets</figcaption>
            <table className="team">
              <thead>
                <tr>
                  <th scope="col">Player</th>
                  <th scope="col">Gets</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">
                    <code>{dealt.player}</code>
                  </th>
                  <td>
                    <b>Gets</b>
                    <code>{dealt.data.cards.join(", ")}</code>
                  </td>
                </tr>
                <tr>
                  <th scope="row">
                    <code>u_1002</code>
                  </th>
                  <td>
                    <b>Gets</b>Nothing
                  </td>
                </tr>
              </tbody>
            </table>
          </figure>
        </div>
        <p className="after">
          This needs a server. Without one, every game in the room gets the same seed, so a changed copy of the game could work out the whole deck.
        </p>
      </section>

      <section className="part wrap" id="signal">
        <div className="head">
          <h2>Losing signal doesn't have to end the match</h2>
          <p>
            Say a player's connection drops at the start of their turn. This is a match of two with a {duel.turn_seconds}-second turn clock and {duel.away_seconds} seconds to come back. You can change both.
          </p>
        </div>
        <ol className="gone">
          {AWAY.map(([seconds, title, says]) => (
            <li key={seconds}>
              <span className="time">
                {seconds} <abbr title="seconds">s</abbr>
              </span>
              <div>
                <h3>{title}</h3>
                <p>{says}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="after">
          The {duel.away_seconds} seconds start when ScoreRoost notices that the connection is gone. If a phone loses signal without closing it, that can take a few minutes, and {ROOMS.missed} missed turns usually come first. If your game sends the same move twice after a dropped connection, it counts once.
        </p>
      </section>

      <section className="part wrap" id="winner">
        <div className="split">
          <div>
            <h2>Let your server pick the winner, or let the games agree</h2>
            <p>
              <b>With a server:</b> when the match ends, you get a <code>room.finished</code> webhook. Read the moves, check them against your rules and send the result back. You have up to {ROOMS.record.days} days.
            </p>
            <p>
              <b>Without one:</b> each game reports who won, and the result counts if they say the same.
            </p>
            <p>
              Your server can also <a href="/docs/match-rules">judge every move</a> in a match where players take turns. It says what each player sees and whose turn is next.
            </p>
            <p>
              <b>With your code in the copy:</b> upload one JavaScript file, and it judges the moves there or <a href="/docs/module-rooms">runs the whole match</a> with your own messages and clock. That needs Cloudflare's Workers Paid plan, and it has run in our own tests only.
            </p>
          </div>
          <div>
            <figure className="sample">
              <figcaption>Without a server, when two players finish a match</figcaption>
              <table className="team">
                <thead>
                  <tr>
                    <th scope="col">What happens</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {AGREED.map(([happens, result]) => (
                    <tr key={happens}>
                      <th scope="row">{happens}</th>
                      <td>
                        <b>Result</b>
                        {result}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </figure>
            <p className="after">Two friends can still report a fake result, and so can one person with two accounts. That's why results without a server can't pay out points. If a rank is worth something in your game, use a server.</p>
          </div>
        </div>
        <div className="ratings">
          <h3>Ratings that go on a leaderboard</h3>
          <p>
            Everyone starts at {LADDER.start}. Beating a stronger player is worth more than beating a weaker one, and the ratings show on a normal <a href="/leaderboards">leaderboard</a>.
          </p>
          <figure className="sample">
            <figcaption>Rating changes for two players with at least {LADDER.first} rated matches each</figcaption>
            <table className="team rated">
              <thead>
                <tr>
                  <th scope="col">Match</th>
                  <th scope="col">Winner</th>
                  <th scope="col">Loser</th>
                </tr>
              </thead>
              <tbody>
                {RATED.map(([match, [winner, loser]]) => (
                  <tr key={match}>
                    <th scope="row">{match}</th>
                    <td>
                      <b>Winner</b>
                      {signed(winner)}
                    </td>
                    <td>
                      <b>Loser</b>
                      {signed(loser)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </figure>
          <p className="after">In a player's first {LADDER.first} rated matches, their rating moves about twice as fast.</p>
        </div>
      </section>

      <section className="part wrap" id="setup">
        <div className="head">
          <h2>Set up a match for two players</h2>
          <p>
            Describe the match once, in the dashboard, over <a href="/agents">MCP</a> or with one API call. Your game talks to the room over a WebSocket, so it works in any engine that has them.
          </p>
        </div>
        <div className="pair even">
          <div>
            <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
            <p className="after">
              <T>The board needs `"mode": "latest"`, because it shows each player's current rating.</T>
            </p>
          </div>
          <div>
            <Sample what="Your game opens a private room">{`curl -X POST ${APP}/v1/public/PUBLIC_KEY/rooms \\\n  -H "Authorization: Bearer $PLAYER_SECRET" \\\n  -H "Content-Type: application/json" \\\n  -d '{ "kind": "${duel.key}" }'\n\n{\n  "room": "${made.room}",\n  **"code": "${made.code}"**, "seat": ${made.seat},\n  "expires_at": "${made.expires_at}"\n}`}</Sample>
            <Sample what="Then it connects and sends these messages">{`new WebSocket(\n  "${APP.replace("http", "ws")}/v1/public/PUBLIC_KEY/rooms/ROOM/connect",\n  ["scoreroost", PLAYER_TOKEN]\n);\n\n${MESSAGES}`}</Sample>
            <p className="after">
              The <a href="/docs/rooms">rooms guide</a> has a whole game to copy, from the code to the result. New to this? The <a href="/docs/multiplayer-web-game">tutorial</a> builds one in a single HTML file.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="lacks">
        <div className="split">
          <div>
            <h2>What rooms can't do</h2>
            <p>If your game needs one of these, pick something else for its matches.</p>
            <p>
              Your privacy notice has to say what the others in a match see and how long you keep it. The docs have <a href="/docs/privacy#list">the sentences for your notice</a>.
            </p>
            <p>{forAdults("rooms")}</p>
          </div>
          <ul className="lacks">
            {LACKS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </section>

      <End title="Put two players in the same match" says="Deploy your copy, set up a kind of match and send a friend the code." next={["/matchmaking", "/turn-based-games", "/party-games"]} />
    </>
  ),
};
