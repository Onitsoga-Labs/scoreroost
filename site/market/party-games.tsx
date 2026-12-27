import { birdName } from "../../worker/bird-name";
import { forAdults } from "../../worker/children";
import { INVITES, ROOMS } from "../../worker/numbers";
import { ALL_CALLS, APP } from "../../worker/reference";
import { setup } from "../../worker/schemas";
import { T } from "../layout";
import { outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { BEGIN, QUESTIONS, SEATS, YOU, saysOf, stateOf } from "./sofa";
import { Untried } from "./untried";

/** The setup of the page, with the values that matter between ** marks. */
export const SETUP = `{
  "rooms": [{
    "key": "party", "title": "Party",
    "seats": { "least": 3, "most": 8 },
    **"moves": "together"**,
    "round_seconds": 20, "rounds": 10,
    "away_seconds": 60, "when_left": "last",
    **"rematch": true**, "computers": true,
    "referee": "none"
  }]
}`;
const party = setup.parse(JSON.parse(SETUP.replaceAll("**", ""))).rooms![0]!;
/** What a phone sends in an evening, one message on each line. */
export const MESSAGES = `{ "ready": true }
{ "id": 1, "round": 1, **"move": { "pick": 2 }** }
{ "again": true }`;
/** The handle of the player without a name. The test sits down with it. */
export const HANDLE = "k7wq2mzt4hd9";
/** What the others in the lobby get. The room sends a few more fields. */
export const LOBBY = `{ "type": "joined", "seat": 3, **"name": "Ada"**, "look": { "avatar": 4 } }
{ "type": "joined", "seat": 4, "name": null, **"label": "${birdName(HANDLE)}"** }
{ "type": "ready", "seat": 3, "ready": true }
{ "type": "left", "seat": 4 }`;

const made = (ALL_CALLS.find(({ id }) => id === "guest-make-room")!.example as { answer: { room: string; code: string; seat: number; expires_at: string } }).answer;
const again = ROOMS.rematch / 60;

/** The upper wire has the players on their seats, and the lower one is empty until the picks open. The script draws both again. */
const Wire = ({ seats = false }: { seats?: boolean }) => (
  <svg className="still" width="100%" height="100%" overflow="visible" aria-hidden="true">
    <line x1="0" x2="100%" y1="100%" y2="100%" />
    {seats &&
      BEGIN.seats.map(({ here }, i) => (
        <svg key={i} x={`${(100 * (i + 0.5)) / SEATS.length}%`} y="100%" overflow="visible">
          <path className={here ? undefined : "ring"} d={outline(36)} fill={i === YOU ? "url(#egg-light)" : "url(#shell-light)"} />
        </svg>
      ))}
  </svg>
);

const says = saysOf(BEGIN);
const Evening = () => (
  <div className="evening" role="group" aria-label="A round to try">
    <p className="code">
      Room code <b>{made.code}</b>
    </p>
    <div className="lane" id="room">
      <Wire seats />
    </div>
    <ol id="people">
      {SEATS.map((name, i) => (
        <li key={name}>
          <b>{name}</b> <span>{stateOf(BEGIN, BEGIN.seats[i]!)}</span>
        </li>
      ))}
    </ol>
    <p id="ask">{says.ask}</p>
    <div className="lane" id="answers">
      <Wire />
    </div>
    <div className="options">
      <fieldset id="picks" aria-labelledby="ask" hidden>
        {QUESTIONS[0]!.picks.map((pick) => (
          <button key={pick} className="button" type="button">
            {pick}
          </button>
        ))}
      </fieldset>
    </div>
    <div className="now">
      <p>
        <b id="big">{says.big}</b> <span id="small">{says.small}</span>
      </p>
      <button className="button main" type="button" id="do" hidden>
        {says.button}
      </button>
    </div>
    <p className="sr" id="said" role="status" />
  </div>
);

const GAMES: [title: string, says: string][] = [
  ["Quizzes", "Send the number of the answer. Your game knows which one is right and gives the points."],
  ["Votes, bluffs and “who would”", "Send the seat or the option that a player picks. Everyone's vote opens in the same message."],
  [
    "Draw and guess",
    `Use \`"moves": "free"\` here, so that lines show up while someone draws. A move is up to ${ROOMS.bytes.move / 1024} KB, so send a few strokes at a time. In this mode guesses aren't hidden, and the secret word has to come from your own server. Let people pick their guess from a list, because nothing checks text that they type.`,
  ],
  [
    "Phones as controllers for one big screen",
    `The big screen takes a seat too, because nobody can watch without one. Let it press ready, send \`done\` in each round and ask for the rematch, so nobody waits for it. That leaves ${ROOMS.seats.most - 1} seats for people.`,
  ],
];

const DROPS: [happens: string, then: string][] = [
  ["A phone locks during a round", `The player has ${party.away_seconds} seconds to come back to the same seat. The game gets everything it missed, in order.`],
  ["They don't answer in time", `The round ends without their pick. After ${ROOMS.missed} missed rounds in a row, they're out.`],
  ["They don't come back", `The others play on. If only one person is left and no computer player, the match ends.`],
  ["Someone leaves before the start", "Their seat is free again. They can come back with the same code."],
  ["A friend shows up late", "Nobody can join a match that has started. They can join the rematch with its new code."],
];

const LACKS = [
  "It isn't made for shooters, racing or anything with shared physics.",
  "ScoreRoost doesn't know the rules of your game, so it can't say which answer is right. Your game counts the points.",
  "Nobody can watch a match without a seat.",
  "There's no chat or voice. Don't put text that players type into a move, because nothing checks it. That rules out games where people write their own answers, unless you check that text yourself. Nothing checks drawings either.",
  `A match has up to ${ROOMS.rounds} rounds, takes up to ${ROOMS.life.usual} hours and holds up to ${ROOMS.lines.toLocaleString("en-US")} messages. Every stroke that you send in a drawing game is one of them.`,
  "Private rooms never change a rating.",
  "Rooms can use only part of your app's daily limit for database writes. When it's used up, new rooms are refused, and scores still count. At a spending limit, a match that's being played can end early.",
];

export const partyGames: Show = {
  path: "/party-games",
  title: "Multiplayer party games with room codes | ScoreRoost",
  description: "Build a multiplayer party game with room codes: a lobby, hidden answers that open together, rematches and reconnects, without a server of your own.",
  sky: "night",
  files: ["party-games.css", "party-games.js"],
  body: (
    <>
      <Opening
        title="Multiplayer party games that friends join with a room code"
        lead={`For quizzes, votes and guessing games with ${ROOMS.seats.least} to ${ROOMS.seats.most} players, each on their own phone. Everyone answers at once, and the answers stay secret until all of them are in or the time is up.`}
        more={["/docs/rooms", "Rooms docs"]}
        beside={<Evening />}
      >
        <div className="wrap not-yet">
          <Untried of="rooms" />
        </div>
      </Opening>

      <section className="part wrap" id="code">
        <div className="head">
          <h2>One player opens a room, and friends type the code</h2>
          <p>
            The code has {made.code.length} letters and numbers, without the ones that people mix up, such as 0 and O. Small letters and spaces are fine.
          </p>
        </div>
        <div className="cases">
          <div>
            <h3>Who can use it, and for how long</h3>
            <p>
              Anyone who has the code can join, until the match starts or the room is full. If nobody starts within {ROOMS.waits.usual} hours, the room is gone. A player who was blocked by the one who opened the room can't get in.
            </p>
          </div>
          <div>
            <h3>Send a link or an invite instead</h3>
            <p>
              A web game can put the code in its own address, so a tap on the link is enough. With <a href="/invites">invites and invite links</a>, a player can also ask a friend from inside your game. An invite to play lasts {INVITES.minutes.usual} minutes unless you set another time, and it can carry the room code.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="lobby">
        <div className="split">
          <div>
            <h2>A multiplayer lobby that shows who's here and who's ready</h2>
            <p>The match starts by itself when everyone who joined is ready and there are enough players. You set how many that is. If someone's phone loses its connection first, the others wait up to {party.away_seconds} seconds for it.</p>
            <p>The player who opened the room can remove someone, and that person can't come back with the code.</p>
          </div>
          <div>
            <Sample what="What the phones in the lobby get">{LOBBY}</Sample>
            <h3>Names and pictures</h3>
            <p className="after">
              Players without a name show up as something like {birdName(HANDLE)}. Turn on <a href="/docs/names">player names</a> and they can choose one in your game. The picture is yours to draw: your server can send a small value such as an avatar number, and everyone in the room gets it.
            </p>
            <h3>Too few friends tonight</h3>
            <p className="after">
              With <code>"computers": true</code>, the player who opened the room can fill empty seats with computer players. Your game decides what they pick, and the phone of the first connected player sends it.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="games">
        <div className="head">
          <h2>Quizzes and votes where nobody can peek</h2>
          <p>
            With <code>"moves": "together"</code>, the other phones only learn that someone has picked. The picks themselves are sent when everyone's in or the time is up, so even a changed copy of your game can't show them early.
          </p>
        </div>
        <dl className="lines">
          {GAMES.map(([title, says]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>
                <T>{says}</T>
              </dd>
            </div>
          ))}
        </dl>
        <p className="after">
          If players should go one after the other, look at <a href="/turn-based-games">turn-based games</a>.
        </p>
      </section>

      <section className="part wrap" id="rounds">
        <div className="split">
          <div>
            <h2>Play {party.rounds} rounds, then a rematch with the same friends</h2>
            <p>You choose the number of rounds, up to {ROOMS.rounds}, and how long each one takes.</p>
          </div>
          <ol className="steps">
            <li>
              <p>
                <b>The round opens on every phone.</b> Each one gets the same random seed and the same start time, {ROOMS.ahead} seconds ahead. Pick the question from the seed, and everyone sees the same one.
              </p>
            </li>
            <li>
              <p>
                <b>Everyone picks.</b> The round ends with the last pick, or after {party.round_seconds} seconds in the setup below.
              </p>
            </li>
            <li>
              <p>
                <b>All picks open together.</b> The next round starts {ROOMS.ahead} seconds later. If your reveal takes longer, let it run into the next round and make <code>round_seconds</code> that much longer.
              </p>
            </li>
            <li>
              <p>
                <b>After the last round, they press “Play again”.</b> Once everyone who's still there has, within {again} minutes, they get a new room with their old seats. It has a new code, so another friend can join. If someone goes home, send <code>leave</code> for them. If they only close the game, the new room waits up to {party.away_seconds} seconds for them.
              </p>
            </li>
          </ol>
        </div>
      </section>

      <section className="part wrap" id="drops">
        <div className="head">
          <h2>A locked phone doesn't end the game for everyone</h2>
          <p>People at a party put their phone down, get a call or walk out of the Wi-Fi. This is what happens with the setup below.</p>
        </div>
        <table className="team">
          <thead>
            <tr>
              <th scope="col">What happens</th>
              <th scope="col">What the room does</th>
            </tr>
          </thead>
          <tbody>
            {DROPS.map(([happens, then]) => (
              <tr key={happens}>
                <th scope="row">{happens}</th>
                <td>
                  <b>What the room does</b>
                  {then}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="after">
          The {party.away_seconds} seconds start when ScoreRoost notices that the connection is gone. That's at once when the game closes, and can take a few minutes when a phone only loses its signal. The round's clock keeps going, so the others don't wait longer than that.
        </p>
      </section>

      <section className="part wrap" id="setup">
        <div className="head">
          <h2>Add room codes to your game without a server</h2>
          <p>
            Your game uses the app's public key, which is safe to ship, and each player gets a secret of their own on their device. Describe the room once, in the dashboard, over <a href="/agents">MCP</a> or with one API call.
          </p>
        </div>
        <div className="pair">
          <div>
            <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
            <h3>What that means for cheating</h3>
            <p className="after">
              Someone who changes the game on their phone can't read the picks early or pick for a friend. They can look up the right answer in the game's own files, and they can show themselves any score. That's fine on a sofa. If points are worth something, <a href="/docs/rooms#server">let your server read the picks</a> and count them.
            </p>
          </div>
          <div>
            <Sample what="Your game opens a room">{`curl -X POST ${APP}/v1/public/PUBLIC_KEY/rooms \\\n  -H "Authorization: Bearer $PLAYER_SECRET" \\\n  -H "Content-Type: application/json" \\\n  -d '{ "kind": "${party.key}" }'\n\n{\n  "room": "${made.room}",\n  **"code": "${made.code}"**, "seat": ${made.seat},\n  "expires_at": "${made.expires_at}"\n}`}</Sample>
            <p className="after">
              Friends send the code to <code>POST /v1/public/PUBLIC_KEY/rooms/join</code>. Then every phone connects to the room, including the one that opened it.
            </p>
            <Sample what="What a phone sends once it's connected">{MESSAGES}</Sample>
            <h3>Godot, Unity or the browser</h3>
            <p className="after">
              A room is one WebSocket with JSON in it, so any engine that has WebSockets can use it. The <a href="/docs/rooms#game">rooms guide</a> has a whole browser game to copy, from the code to the rematch. There's no Godot or Unity sample for rooms yet.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="lacks">
        <div className="split">
          <div>
            <h2>What party rooms can't do</h2>
            <p>
              For strangers of about the same level, there's <a href="/matchmaking">matchmaking with ratings</a>. Everything else that rooms can do is on the page about <a href="/multiplayer">multiplayer</a>.
            </p>
            <p>
              Your privacy notice has to say what the others in a room see and how long you keep it. Copy <a href="/docs/privacy#list">the sentences for your notice</a>.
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

      <End title="Get your friends into one room" says="Deploy your copy, set up a party room and read the code out loud." next={["/multiplayer", "/invites", "/turn-based-games"]} />
    </>
  ),
};
