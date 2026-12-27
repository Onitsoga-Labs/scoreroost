import type { ReactNode } from "react";
import { forAdults } from "../../worker/children";
import { type Happening, type Kind, type Line, begin as beginMatch, seenBy, step } from "../../worker/live-room/referee";
import { MOST_BEFORE, USUAL, USUAL_PUSH } from "../../worker/messages";
import { MATCHMAKING, ROOMS } from "../../worker/numbers";
import { ALL_CALLS, APP } from "../../worker/reference";
import { setup } from "../../worker/schemas";
import { Sign, T } from "../layout";
import { FIRST, GAME, NAME, PACES, PLACES, type Who, begin, boardOf, clockOf, phoneOf, saysOf } from "./by-turns";
import { outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { Untried } from "./untried";

/** The setup of the page, with the values that matter between ** marks. */
export const SETUP = `{
  "rooms": [{
    "key": "daily", "title": "${GAME}",
    "seats": { "least": 2, "most": 2 },
    "moves": "turns", **"turn_seconds": 86400**,
    **"away_seconds": null**, "referee": "agree"
  }, {
    "key": "live", "title": "${GAME}, live",
    "seats": { "least": 2, "most": 2 },
    "moves": "turns", **"turn_seconds": 30**,
    **"away_seconds": 60**, "referee": "agree"
  }],
  "messages": {
    "push": { "web": true },
    "templates": [{
      "key": "your_turn", **"on": "room", "of": "your_turn"**,
      "to": ["inbox", "push"],
      "title": "Your turn in {title}",
      "text": "Your move is next."
    }]
  }
}`;
const [daily, live] = setup.parse(JSON.parse(SETUP.replaceAll("**", ""))).rooms as Kind[] as [Kind, Kind];

/** A private match of two in which both are there and the first turn has begun. */
export function matchOf(kind: Kind, at = 0) {
  let state = beginMatch("private", kind, [0, 1], 0, at);
  const lines: Line[] = [];
  const does = (happening: Happening, when: number) => {
    const said = step(state, kind, happening, when, () => "0".repeat(32));
    state = said.state;
    lines.push(...said.lines);
    return said.no;
  };
  for (const seat of [0, 1]) does({ enter: seat }, at);
  for (const seat of [0, 1]) does({ say: { ready: true }, seat }, at);
  does({ start: true }, at);
  return { does, lines, now: () => state };
}
/** How many turns in a row a player can miss before they're out, by the referee itself. The other one always moves. */
export function outAfter(kind: Kind) {
  const { does, now } = matchOf(kind);
  let missed = 0;
  for (let id = 1; now().phase === "running"; id++) {
    if (now().turn === 1) does({ say: { id, round: 1, move: {} }, seat: 1 }, now().turn_ends! - 1);
    else does({ tick: true }, (missed++, now().turn_ends!));
  }
  return missed;
}
const OUT = { days: outAfter(daily), live: outAfter(live) };

/** What a game gets when it comes back: the first two moves of the opening, a day apart. */
export function missedMove() {
  const { does, lines, now } = matchOf(daily, Date.parse("2027-01-11T19:09:00Z"));
  const [mine, hers] = ["2027-01-11T19:10:00Z", "2027-01-12T10:20:00Z"].map((at) => Date.parse(at)) as [number, number];
  does({ say: { id: 1, round: 1, move: { cell: FIRST.you } }, seat: 0 }, mine);
  const from = now().n;
  does({ drop: 0 }, mine + 1000);
  does({ say: { id: 1, round: 1, move: { cell: FIRST.mia } }, seat: 1 }, hers);
  return { from, line: seenBy(lines.at(-1)!, 0, now(), daily)! };
}
const back = missedMove();

const exampleOf = (id: string) => ALL_CALLS.find((call) => call.id === id)!.example as { body: any; answer: any };
const made = exampleOf("guest-make-room").answer as { room: string; code: string };

/* The opening. The script draws the wires and the eggs again. */
const START = begin("days");
const says = saysOf(START, OUT.days);
const Phone = ({ of }: { of: Who }) => {
  const { rings, says } = phoneOf(START, of);
  return (
    <div className="phone" id={`${of}-phone`} data-rings={rings ? "" : undefined} role="group" aria-labelledby={`${of}-whose`}>
      <span id={`${of}-whose`}>{of === "you" ? "Your phone" : "Mia's phone"}</span>
      <div>
        <Sign of="push" />
        <p>{says}</p>
      </div>
    </div>
  );
};
const Play = () => (
  <div className="match" id="match" data-days={OUT.days} data-live={OUT.live}>
    <div className="now">
      <p className="says">
        <b id="big">{says.big}</b> <span id="small">{says.small}</span>
      </p>
      <p className="clock" id="clock">
        {clockOf(START)}
      </p>
    </div>
    <p className="sr" id="places">
      {boardOf(START)}
    </p>
    <div className="board" id="board">
      {[0, 1, 2].map((row) => (
        <div className="tier" key={row}>
          <div className="lane" data-wire={row}>
            <svg className="still" width="100%" height="100%" overflow="visible" aria-hidden="true">
              <line x2="100%" y1="100%" y2="100%" />
              {START.board.slice(row * 3, row * 3 + 3).map((who, i) => who && (
                <svg key={i} x={`${((i + 0.5) / 0.03).toFixed(2)}%`} y="100%" overflow="visible">
                  <path d={outline(40)} fill={who === "you" ? "url(#egg-light)" : "url(#shell-light)"} />
                  <text y="1.35em">{NAME[who]}</text>
                </svg>
              ))}
            </svg>
          </div>
          <div className="cells" data-tool hidden>
            {PLACES.slice(row * 3, row * 3 + 3).map((place) => (
              <button key={place} type="button" aria-label={place}>
                <span />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
    <div className="phones">
      <Phone of="you" />
      <Phone of="mia" />
    </div>
    <div className="set" data-tool hidden>
      <fieldset>
        <legend className="sr">How fast you play</legend>
        <label>
          <input type="radio" name="pace" value="days" defaultChecked />
          <span>A day a turn</span>
        </label>
        <label>
          <input type="radio" name="pace" value="live" />
          <span>{PACES.live.turn} seconds a turn</span>
        </label>
      </fieldset>
      <button className="button" type="button" id="skip">
        Miss your turn
      </button>
      <button className="button" type="button" id="restart">
        Start over
      </button>
      <p className="hint">Get three in a row before Mia does. Pick a free place to move.</p>
    </div>
    <p className="sr" id="said" role="status" />
  </div>
);

const away = (most: number) => (most === 1 ? "They're out of the match" : `The next player is up. After ${most} missed turns in a row, they're out`);
const PACE: [what: string, live: ReactNode, days: ReactNode][] = [
  ["Settings", <code>"turn_seconds": {live.turn_seconds}, "away_seconds": {live.away_seconds}</code>, <code>"turn_seconds": {daily.turn_seconds}, "away_seconds": null</code>],
  ["Between turns", `Players stay connected. If someone drops, they have ${live.away_seconds} seconds to come back`, "Everyone can close the game. If two of them are there, they can play as many turns as they like"],
  ["Someone misses their turn", away(OUT.live), <>{away(OUT.days)}. <code>missed</code> lets you allow up to {ROOMS.misses} in a row</>],
  ["The whole match", `Up to ${ROOMS.life.usual} hours`, `It ends ${ROOMS.life.days / 24} days after the last move, and after ${ROOMS.life.most / 24} days at the latest`],
  ["It's over, but one player has closed the game", `After ${live.away_seconds} seconds, the result that the other game sent counts`, "The result that the other game sent counts, once their time for the turn runs out"],
];

const TELLS: [title: string, says: ReactNode][] = [
  ["What you do first", "You write the text and turn messages on. Until then, nothing is sent. A phone app also needs your push key from Apple or Firebase. A web game doesn't."],
  ["What the player does first", "They say yes to push. If they don't, the message still waits in the inbox, and they see it the next time your game shows it."],
  ["When it's late or no longer true", `If a phone lost its signal just before the turn, the push can come up to ${ROOMS.late / 60} minutes later. If the player opens the match first, a push that's still waiting is dropped.`],
  ["At night", <>Quiet hours are {USUAL_PUSH.quiet.from} to {USUAL_PUSH.quiet.to} on the player's own clock, unless you change them. The push waits until they're over. The turn's clock doesn't wait, so give people enough time.</>],
  ["With many matches", <>A player gets up to {USUAL_PUSH.awaited_a_day} pushes a day about matches and invites together. You can change that too. The rest are in the inbox, with one message for each match.</>],
  ["Before the time runs out", <>Write a second text and players who still haven't moved get a reminder. You pick how early, from 1 to {MOST_BEFORE} hours. If you don't, it's {USUAL.hours_before} hours, or half the turn if that's shorter. If quiet hours would hold it back until it's too late, it goes out before they start.</>],
  ["When it isn't sent", "The first message is only for players who aren't connected when their turn begins. If they see the move live and then close the game, they just get the reminder. A turn of less than 2 hours has no reminder."],
];

const LASTS: [what: string, says: string][] = [
  ["Waiting for a friend", `A room for a match over days stays open for ${ROOMS.waits.days / 24} days, or ${ROOMS.waits.usual} hours if a guest made it.`],
  ["One turn", `From ${ROOMS.seconds.least} seconds to ${ROOMS.seconds.most / 86_400} days. Every turn has the same limit, unless your server judges the moves and names another one.`],
  ["The whole match", `A match over days ends ${ROOMS.life.days / 24} days after the last move, and after ${ROOMS.life.most / 24} days at the latest. After that no more moves count, and the games can still send a result.`],
  ["Matches at the same time", `A player can be in ${ROOMS.open_days.usual} matches over days at once, or ${ROOMS.open_days.made} as a guest. Live matches are counted apart, and matches that your server sets up don't count.`],
  ["How many moves", `A match has room for ${ROOMS.lines.toLocaleString("en-US")} entries. A move is one, and so is each time a player connects or leaves.`],
  ["After the end", `The moves are deleted ${ROOMS.record.hours} hours later, or after up to ${ROOMS.record.days} days if your server decides the result. Cloudflare's own history of the storage can hold them for up to 30 days more. Who played and how it ended is kept for ${ROOMS.record.days} days.`],
];

const LACKS: ReactNode[] = [
  "ScoreRoost doesn't know the rules of your game, so only your server can refuse an illegal move. There's no way to take a move back.",
  <>In the live <a href="/matchmaking">matchmaking</a> queue, both players have to be online, and nobody waits longer than {MATCHMAKING.wait.most / 60} minutes. Looking with the game closed only works for matches over days.</>,
  "Nobody can pause a match or get more time for a turn.",
  "Nobody can watch a match or join one that has started.",
  "There's no chat. Don't put text that players type into a move, because nothing checks it.",
  "It isn't made for shooters or games with shared physics.",
  "At a spending limit, a match that's being played can end without a result.",
];

export const turnBasedGames: Show = {
  path: "/turn-based-games",
  title: "Turn-based game server, live or over days | ScoreRoost",
  description: "Async multiplayer for board, card and word games. Play live or over days, tell players when it's their turn, and bring them back to every move.",
  sky: "dusk",
  files: ["turn-based-games.css", "turn-based-games.js"],
  body: (
    <>
      <Opening
        title="Turn-based multiplayer, live or over days"
        lead={`For board, card and word games with ${ROOMS.seats.least} to ${ROOMS.seats.most} players. ScoreRoost keeps the moves in order and runs the clock for each turn. In a match over days, players can close the game between moves and get a push when it's their turn, if they said yes to it.`}
        more={["/docs/rooms", "Rooms docs"]}
        beside={<Play />}
      >
        <div className="wrap not-yet">
          <Untried of="rooms" />
        </div>
      </Opening>

      <section className="part wrap" id="pace">
        <div className="head">
          <h2>Live matches and matches over days use the same calls</h2>
          <p>Two settings make the difference. Your game sends the same moves and gets the same messages, so you can offer both and let players choose.</p>
        </div>
        <table className="team">
          <thead>
            <tr>
              <th scope="col">What happens</th>
              <th scope="col">Live</th>
              <th scope="col">Over days</th>
            </tr>
          </thead>
          <tbody>
            {PACE.map(([what, live, days]) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td>
                  <b>Live</b>
                  {live}
                </td>
                <td>
                  <b>Over days</b>
                  {days}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="after">
          When a player is out of a match of two, the other one wins. With more players, the rest play on. You can also have the match end without a result, and if your server picks winners, it decides this too.
        </p>
      </section>

      <section className="part wrap" id="tell">
        <div className="split">
          <div>
            <h2>Tell players it's their turn when the game is closed</h2>
            <p>You write one message, such as “Your turn in {GAME}”. When a turn begins and that player isn't connected, ScoreRoost puts it in their inbox and sends a push.</p>
            <p>
              This works in matches over days. The <a href="/docs/push">push docs</a> have the code for phones and browsers, and <a href="/notifications">push and inbox</a> shows what else you can send.
            </p>
          </div>
          <dl className="lines">
            {TELLS.map(([title, says]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{says}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="part wrap" id="back">
        <div className="split">
          <div>
            <h2>Come back to a match and get every move since</h2>
            <p>When your game starts, it asks for the player's matches and connects to the one they pick. It says which line it saw last and gets everything after that, in order. Without <code>from</code>, it gets the match from the beginning, so a player who signs in on a new phone can go on there.</p>
            <p>
              <b>A move counts once.</b> Each one has a number from your game. If the connection drops and your game sends the move again, ScoreRoost answers <code>already_moved</code> and nothing changes.
            </p>
          </div>
          <div>
            <Sample what="Your game finds the match and connects">{`GET ${APP}/v1/public/PUBLIC_KEY/rooms\nAuthorization: Bearer PLAYER_SECRET\n\nnew WebSocket(\n  "${APP.replace("http", "ws")}/v1/public/PUBLIC_KEY/rooms/ROOM/connect**?from=${back.from}**",\n  ["scoreroost", PLAYER_TOKEN]\n);`}</Sample>
            <Sample what="The move it missed">{back.line}</Sample>
          </div>
        </div>
      </section>

      <section className="part wrap" id="rules">
        <div className="head">
          <h2>ScoreRoost keeps the turns, and you keep the rules</h2>
          <p>A move is up to {ROOMS.bytes.move / 1024} KB of your own JSON, and ScoreRoost never reads it. It refuses a move out of turn or after the time is up, but on its own it lets through a knight that moves like a queen. You choose who checks that.</p>
        </div>
        <div className="cases">
          <div>
            <h3>Without a server, both games check</h3>
            <p>Each game gets every move and checks it against your rules. If one is illegal, your game stops there: it sends a win for its own player and says that it's done. If the other game says it's done too and names another winner, the match counts for nobody.</p>
          </div>
          <div>
            <h3>With a server, it judges every move</h3>
            <p>
              Set <code>"referee": "rules"</code> and your server gets each move through a webhook. It says if the move is allowed, what each player sees and whose turn is next. A player can have several moves in a row, or everyone can pick at once. <a href="/docs/match-rules">Judge each move on your server</a> has a whole small game.
            </p>
            <p>
              To check only at the end, set <code>"referee": "server"</code>. You get a <code>room.finished</code> webhook, play the moves again by your rules and send the result, within {ROOMS.record.days} days. Use one of the two if a win is worth something.
            </p>
          </div>
        </div>
        <p className="after">
          Two friends can still agree on a fake result if there's no server. <a href="/multiplayer#winner">How the winner is decided</a> has every case.
        </p>
      </section>

      <section className="part wrap" id="strangers">
        <div className="head">
          <h2>Find a stranger, or play against a team somebody left behind</h2>
          <p>Both are for matches over days, so the other player doesn't have to be there.</p>
        </div>
        <div className="cases">
          <div>
            <h3>Look for a match with the game closed</h3>
            <p>
              Give the room kind <code>matchmaking.wait_days</code>, from 1 to {MATCHMAKING.days}. Your game calls <code>POST /v1/public/PUBLIC_KEY/rooms/find</code>, and the player can close it. When somebody fits, the match begins, and whoever waited gets a message if you wrote the text for it. Ask players before their first match with strangers.
            </p>
          </div>
          <div>
            <h3>Play against someone who's away</h3>
            <p>
              With <code>stand_ins</code>, a player says yes and leaves a team, a deck, a base or the recording of a run. Others play against it, and its owner's rating doesn't move. Your server checks what's saved and plays that side, so this needs <code>"referee": "rules"</code> and two seats. It's off by default.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="hidden">
        <div className="split">
          <div>
            <h2>Give each player cards or letters that only they can see</h2>
          </div>
          <div>
            <p className="big">Your server draws the cards or letter tiles and sends each player their own. The others don't get them, even if they reconnect and ask for the whole match.</p>
            <p className="after">
              With <code>"referee": "rules"</code>, your server returns what each player sees after every move, so a word game can deal new letters right there. With another referee, your game asks your server for them, and your server sends them to that player. Without a server, a changed copy of your game could see every hand. <a href="/multiplayer#hand">Hidden cards</a> has the call.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="setup">
        <div className="head">
          <h2>Set up a daily match and a live one</h2>
          <p>
            Send this once, or set it up in the dashboard or over <a href="/agents">MCP</a>. In your game it's HTTP and a WebSocket, so there's no package to install, and any engine that has both can use it. We've only tried it from JavaScript so far.
          </p>
        </div>
        <div className="pair">
          <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
          <div>
            <h3>How two friends start a daily match</h3>
            <ol className="steps">
              <li>One player opens a room, connects and gets a code, such as {made.code}.</li>
              <li>They send the code to a friend and can close the game.</li>
              <li>The friend types it in and taps “Ready”. The match starts, even if the first player isn't there.</li>
              <li>The first player gets the message that it's their turn.</li>
              <li>When it's over, each game sends the result. Whoever didn't make the last move gets one more message, because their game has to confirm it.</li>
            </ol>
            <p className="after">
              The <a href="/docs/rooms">rooms guide</a> has a whole game to copy. For more than two friends on one code, see <a href="/party-games">party games</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="lasts">
        <div className="top">
          <h2>How long a match can last, and what's kept</h2>
          <dl className="lines">
            {LASTS.map(([what, says]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>{says}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="part wrap" id="lacks">
        <div className="split">
          <div>
            <h2>What turn-based matches can't do</h2>
            <p>
              Your privacy notice has to say what the others in a match see. The docs have <a href="/docs/privacy#list">the sentences for it</a>.
            </p>
            <p>
              <T>{forAdults("rooms")}</T>
            </p>
          </div>
          <ul className="lacks">
            {LACKS.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      </section>

      <End title="Make the first move in your own game" says="Deploy your copy, send the setup and play a match with a friend this week." next={["/matchmaking", "/party-games", "/notifications"]} />
    </>
  ),
};
