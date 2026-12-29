import type { z } from "zod";
import { nth } from "../worker/app-object/format";
import { needLine, noticeOf } from "../worker/consent";
import { CANNOT } from "../worker/guide";
import { MOST_BEFORE, USUAL } from "../worker/messages";
import { LADDER, MATCHMAKING, ROOMS } from "../worker/numbers";
import { APP } from "../worker/reference";
import * as s from "../worker/schemas";
import { Check, Err, ForAdults, Ref, call, count, fields } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/* Live rooms. The connection is the code of the guide that agents read, and test/rooms-docs.test.ts plays the whole game of this page. */

/** Matches of guests in a day on the free plan: what games may use for them there, by the rows that a match books. The test works it out from the limits. */
export const FREE_MATCHES = 100;
/** What the example saves. */
export const ROOMS_SETUP = { rooms: [{ key: "duel", title: "Last stick", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 30, referee: "agree" }] } satisfies z.input<typeof s.setup>;
/** The texts of a match over days. */
export const TURN_TEXTS = {
  messages: {
    templates: [
      { key: "your-turn", on: "room", of: "your_turn", title: "It's your turn", text: "Make your move in {title}.", to: ["inbox", "push"] },
      { key: "turn-ends", on: "room", of: "turn_ends", hours_before: 6, title: "Your turn ends soon", text: "You still have a move to make in {title}.", to: ["inbox", "push"] },
    ],
  },
};
const RANKED_SETUP = {
  boards: [{ key: "ratings", title: "Ratings", mode: "latest" }],
  ladders: [{ key: "ranked", title: "Ranked", board: "ratings", referee: "agree" }],
  rooms: [{ ...ROOMS_SETUP.rooms[0]!, ladder: "ranked", matchmaking: { wait_seconds: 60 } }],
} satisfies z.input<typeof s.setup>;

export const ROOMS_PAGE = `<div id="lobby">
  <p>Your friend sees a made-up name and your moves. This game remembers you on this device until you press Forget me.</p>
  <button id="host">Play with a friend</button>
  <label>Code from a friend <input id="code" autocomplete="off"></label>
  <button id="enter">Join</button>
  <button id="forget">Forget me</button>
</div>
<p id="say" role="status"></p>
<button id="start">I'm ready</button>
<p id="sticks"></p>
<div id="moves">
  <button id="take1">Take 1</button>
  <button id="take2">Take 2</button>
  <button id="take3">Take 3</button>
</div>
<button id="again">Play again</button>
<button id="leave">Leave the match</button>
<script type="module" src="game.js"></script>
`;

/** The player: a guest of this device, and the calls. The connection of the guide uses `call`, `state` and `API`. */
export const ROOMS_PLAYER = `const API = "${APP}/v1/public/PUBLIC_KEY";

let state = {}; // This device's player: { player, secret }
try {
  state = JSON.parse(localStorage.getItem("last-stick") ?? "{}");
} catch {} // The browser stores nothing. The player lasts until the page closes.

function keep(next) {
  state = next;
  try {
    localStorage.setItem("last-stick", JSON.stringify(next));
  } catch {}
}

async function call(method, path, body, secret, key) {
  try {
    const res = await fetch(API + path, {
      method,
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(secret && { Authorization: "Bearer " + secret }),
        ...(key && { "Idempotency-Key": key }),
      },
      body: body && JSON.stringify(body),
    });
    const said = await res.json();
    if (said.error === "bad_player_secret") keep({}); // This player no longer exists.
    return said;
  } catch {
    return { error: "offline" };
  }
}

// Creates the player when they first press a button, not before.
async function join() {
  if (!state.secret) {
    const { player, secret } = await call("POST", "/players", {});
    if (secret) keep({ player, secret });
  }
  return Boolean(state.secret);
}
`;

export const ROOMS_GAME = `const at = (id) => document.getElementById(id);
const names = []; // The name in each seat.
let phase = "none"; // none, open, running or over
let me; // My seat.
let sticks = 0;
let turn; // The seat whose turn it is.
let begins = 0;

function draw(text) {
  if (text !== undefined) at("say").textContent = text; // Set it as text, never as HTML.
  const playing = phase === "running" && sticks > 0;
  at("lobby").hidden = phase === "open" || phase === "running";
  at("start").hidden = phase !== "open";
  at("moves").hidden = !playing;
  for (const take of [1, 2, 3]) at("take" + take).disabled = !playing || turn !== me || Date.now() < begins || take > sticks;
  at("sticks").textContent = playing ? sticks + " sticks left. " + (turn === me ? "It's your turn." : "Waiting for " + names[turn] + ".") : "";
  at("again").hidden = phase !== "over";
  at("leave").hidden = phase === "none";
}

// The rules: 21 sticks, take 1 to 3, and whoever takes the last one wins. Both games work them out from the same moves.
function moved(seat, move) {
  const take = move?.take;
  // The room doesn't know the rules. So a move that breaks them takes nothing here.
  if (![1, 2, 3].includes(take) || take > sticks) return;
  sticks -= take;
  if (sticks === 0) sendResult([{ seat, place: 1 }, { seat: 1 - seat, place: 2 }]);
}

function ending({ why, result }) {
  if (why === "disputed") return "The two games didn't agree, so this match doesn't count.";
  const mine = result?.find((one) => one.seat === me);
  if (!mine) return "The match ended without a winner.";
  if (why === "walkover") return mine.place === 1 ? "The other player left. You win." : "You were gone too long.";
  return mine.place === 1 ? "You win." : "You lose.";
}

// Every message of the room comes here, in the same order for both players.
function hear(message) {
  const { type, seat } = message;
  switch (type) {
    case "hello":
      me = seat;
      phase = message.state;
      for (const one of message.seats) names[one.seat] = one.name ?? one.label;
      return draw(message.code ? "The code for your friend is " + message.code + "." : phase === "open" ? "Press I'm ready to start." : "");
    case "joined":
      names[seat] = message.name ?? message.label;
      return draw(seat === me ? undefined : names[seat] + " is here. Press I'm ready to start.");
    case "ready":
      return draw(seat === me ? "You're ready." : names[seat] + " is ready.");
    case "round":
      [phase, sticks, turn] = ["running", 21, message.turn];
      begins = message.starts_at + match.late; // A few seconds ahead, by the clock of the server.
      setTimeout(draw, begins - Date.now() + 10);
      return draw("Get ready.");
    case "move":
      turn = message.turn;
      moved(seat, message.move);
      return draw("");
    case "turn":
      turn = message.turn;
      return draw();
    case "missed":
      return draw(seat === me ? "Your time ran out." : names[seat] + " ran out of time.");
    case "away":
      return draw(names[seat] + " lost the connection.");
    case "back":
      return draw(names[seat] + " is back.");
    case "left":
    case "gone":
      return draw(names[seat] + " left.");
    case "ended":
      phase = "over";
      return draw(ending(message));
    case "again":
      if (message.room) return enterRoom(message.room, hear); // Both want another match.
      return draw(seat === me ? "Waiting for the other player." : names[seat] + " wants to play again.");
    case "lost":
      phase = "none";
      return draw("The connection is gone. Reload the page to come back.");
  }
}

async function go(enter) {
  const said = (await join()) ? await enter() : { error: "offline" };
  if (said.error) draw(said.error === "wrong_room_code" ? "That code doesn't work." : "That didn't work. Try again in a minute.");
}

at("host").onclick = () => go(() => hostRoom(hear));
at("enter").onclick = () => go(() => joinRoom(at("code").value, hear));
at("start").onclick = sayReady;
for (const take of [1, 2, 3])
  at("take" + take).onclick = () => {
    at("take1").disabled = at("take2").disabled = at("take3").disabled = true; // Until the room has the move.
    sendMove({ take });
  };
at("again").onclick = () => say({ again: true });
at("leave").onclick = () => {
  giveUp();
  phase = "none";
  draw("");
};
at("forget").onclick = async () => {
  const { deleted } = state.secret ? await call("DELETE", "/player", undefined, state.secret) : {};
  if (deleted) keep({});
  draw(state.secret ? "That didn't work. Try again in a minute." : "This device no longer knows you.");
};

draw();
// After a reload, back into the match that is still open. The room sends all of its moves again.
if (state.secret) {
  const { rooms = [] } = await call("GET", "/rooms", undefined, state.secret);
  const mine = rooms.find((one) => one.state === "open" || one.state === "running");
  if (mine) enterRoom(mine.room, hear);
}
`;

export const rooms: Page = {
  path: "/docs/rooms",
  nav: "Multiplayer rooms",
  title: "Multiplayer rooms and matchmaking | ScoreRoost docs",
  description: "Add online matches to your game: rooms with a code, matchmaking, turns, a clock and ratings. With a whole browser game in plain JavaScript to copy.",
  body: (
    <>
      <h1>Let players play against each other</h1>
      <p>
        A room holds one match for {ROOMS.seats.least} to {ROOMS.seats.most} players. It works for turns, quizzes, cards, puzzle races and party games. Your game knows the rules, or <a href="/docs/match-rules">your own code judges each move</a>. The room passes on the moves in one order, keeps the clock, and holds a seat for someone who loses the connection.
      </p>
      <p>It isn't made for shooters or anything else that needs a response within a tenth of a second. If your own code should run the whole match, with its own messages and its own clock, see <a href="/docs/module-rooms">module rooms</a>.</p>
      <Json what="In the body of POST /v1/setup">{ROOMS_SETUP}</Json>
      <p>
        That's a room kind for two players who take turns of 30 seconds. An app without a room kind has no rooms, so there's nothing to turn off. We've never tried rooms on Cloudflare's real network or on real phones, so play a few matches yourself in a <a href="/docs/test-app">test app</a> before players do.
      </p>
      <ForAdults of="rooms" />

      <h2 id="game">A whole game to copy</h2>
      <p>
        Two friends share 21 sticks. Each takes one, two or three in turn, and whoever takes the last one wins. It has a code to join, a rematch, and a way back in after a reload. If you've never made a multiplayer game, <a href="/docs/multiplayer-web-game">the tutorial</a> goes slower and explains each part.
      </p>
      <ol className="steps">
        <li>
          <p>
            Open Rooms in your app and make a room kind, or send the setup above to <Ref id="save-setup">POST /v1/setup</Ref>. It takes an owner or an admin.
          </p>
        </li>
        <li>
          <p>
            Create a <a href="/docs/no-server">public key</a> under “Keys and webhooks” with the address of your website, plus <code>http://localhost</code> with your port for local testing.
          </p>
        </li>
        <li>
          <p>Save the page below, and put the three parts of the script in one file, game.js. Add your public key in its first line.</p>
        </li>
        <li>
          <p>Open the page in two different browsers, or in one normal and one private window. Two tabs of one browser are the same player.</p>
        </li>
      </ol>
      <Code what="Your page">{ROOMS_PAGE}</Code>
      <h3>The player</h3>
      <p>
        This makes a guest on the first press. The browser stores the player's id and a secret, so mention that in <a href="/docs/no-server#notice">your privacy notice</a>. If your players use a <a href="/docs/sign-in">Google, Apple or other account</a>, use the secret from that sign-in instead.
      </p>
      <Code what="Your game, game.js, part 1">{ROOMS_PLAYER}</Code>
      <h3>The connection</h3>
      <p>You can use this part in any game as it is:</p>
      <Code what="Your game, game.js, part 2">{`${sample("rooms", 0)}\n${sample("rooms", 1)}`}</Code>
      <h3>The game itself</h3>
      <p>This part has the rules and the buttons. Replace it with your own game:</p>
      <Code what="Your game, game.js, part 3">{ROOMS_GAME}</Code>

      <h2 id="works">How a match goes</h2>
      <ul className="points">
        <li>
          One player <Ref id="guest-make-room">makes a room</Ref> and gets a code. The other one <Ref id="guest-join-room">joins with it</Ref>. Both games <Ref id="connect-room">connect</Ref> over a WebSocket, and the match starts when both are ready.
        </li>
        <li>A move is JSON of your own, up to {count(ROOMS.bytes.move)} bytes. It counts once it comes back to your own game, so change the board then and not on the press.</li>
        <li>
          Every message with a number <code>n</code> is stored. After a lost connection, your game sends the last number it has and gets the rest. The code above does that, and sends a move again if it got no response. It counts once.
        </li>
        <li>
          <code>seed</code> in the <code>round</code> message is the same random value for everyone. Use it to shuffle cards or roll dice the same way in each game. Players can read it, so don't use it for something hidden.
        </li>
        <li>Never put text that a player typed into a move. Nobody checks it. Send the number of a ready-made phrase instead.</li>
        <li>
          At the end, each game sends the place of every seat, and that its round is done. What happens then is up to <a href="#result">the referee</a>.
        </li>
      </ul>
      <p>
        The guide <code>rooms</code> on the <a href="/docs/mcp">MCP server</a> has a table with every message, so your coding agent knows them all.
      </p>

      <h2 id="kinds">Choose who moves when</h2>
      <ul className="points">
        <li>
          <code>turns</code>: one after the other, as in chess. After a move it's the next seat's turn, or the one the move names in <code>next</code>.
        </li>
        <li>
          <code>together</code>: everyone in the same round, as in rock paper scissors. Nobody gets the others' moves before the round is over, not even by changing their game.
        </li>
        <li>
          <code>free</code>: any time, as in a race. Everyone gets each move right away.
        </li>
      </ul>
      <p>
        For a match over days, set <code>away_seconds</code> to <code>null</code> and give each turn up to {ROOMS.seconds.most / 86_400} days. Players can close the game between moves, and only a missed turn costs them their seat. With <code>missed</code>, you can allow up to {ROOMS.misses} in a row. When two of them are there, they can play as many turns as they like. A match like that ends {ROOMS.life.days / 24} days after the last move, or after {ROOMS.life.most / 24} days at the latest. Any other match ends after {ROOMS.life.usual} hours.
      </p>
      <p>
        Friends have {ROOMS.waits.days / 24} days to join a match over days, or {ROOMS.waits.usual} hours if a guest created by your game made the room. After the end, everyone has {ROOMS.record.hours} hours to ask for a rematch. <Ref id="guest-list-rooms">The player's list of rooms</Ref> says whose turn it is and until when, with the matches that wait for this player first.
      </p>
      <Check />
      <h3 id="days">Remind players of their turn</h3>
      <p>
        In a match over days, two <a href="/docs/messages#templates">texts of yours</a> bring players back: one when their turn begins, and one before it's over. Write them under Messages in your app, or send them in the setup:
      </p>
      <Json what="In the body of POST /v1/setup">{TURN_TEXTS}</Json>
      <ul className="points">
        <li>
          <code>your_turn</code> is sent when a turn begins and the player isn't connected. It goes away when they open the match.
        </li>
        <li>
          <code>turn_ends</code> is the reminder. It's sent <code>hours_before</code> the end of the turn, from 1 to {MOST_BEFORE}, or {USUAL.hours_before} if you leave it out. In a turn shorter than twice that, it's sent when half of the time is left. A turn of less than 2 hours has no reminder.
        </li>
        <li>
          Both stand in the player's inbox. With <code>push</code> they also ring for players who said yes to it, which needs <a href="/docs/push">push notifications</a>. If your quiet hours would hold the reminder back until it's too late, it's sent half an hour before they start.
        </li>
        <li>
          There's one message for each match, so the reminder takes the place of the first one. Its <code>data</code> has the <code>room</code> to open and <code>turn_ends_at</code>.
        </li>
        <li>
          You can turn each text off by itself with <code>"off": true</code>.
        </li>
      </ul>
      <h3>Settings of a room kind</h3>
      {fields(s.roomKind, "rooms")}
      <p>You can't delete a room kind, only turn it off. A match keeps the settings it started with.</p>

      <h2 id="strangers">Find strangers to play against</h2>
      <p>
        <T>{needLine("matchmaking")}</T>
      </p>
      <p>
        Add <code>matchmaking</code> to the room kind. This setup also has a <a href="#ladder">ladder</a>, so that players meet others of about the same strength:
      </p>
      <Json what="In the body of POST /v1/setup">{RANKED_SETUP}</Json>
      <p>
        Put this under the rest of game.js, and call <code>findMatch(hear)</code> from a button. Next to it, say what the other player will see: a public name, a look, a rating and the moves, and what they wear if your app <a href="/docs/items#who">shows that</a>. <code>hear</code> also gets messages without a <code>type</code> while the player waits: <code>waiting</code>, and <code>nobody</code> if nobody came.
      </p>
      <Code what="Your game, game.js, part 4">{sample("rooms", 2)}</Code>
      <ul className="points">
        <li>
          The longer someone waits, the further apart the ratings can be. After <code>wait_seconds</code>, up to {MATCHMAKING.wait.most}, the player hears that nobody came.
        </li>
        <li>
          With <code>match_on</code>, only players with the same values meet, such as the same <code>language</code>. Use it for your game's version too, if two versions can't play each other. The match has the values in <code>data.match_on</code>.
        </li>
        <li>
          Two <a href="/docs/friends">players who blocked each other</a> never meet.
        </li>
        <li>A match starts {ROOMS.start.line} seconds after the first player connected if enough are there. If not, it ends, and nobody's rating changes.</li>
      </ul>

      <h3 id="strangers-days">For a match over days</h3>
      <p>
        In a match over days, players can look for a stranger and close the game. This uses a second room kind with the key <code>slow_duel</code>. It has these settings and is otherwise like the first one, with <code>wait_days</code> from 1 to {MATCHMAKING.days}:
      </p>
      <Json what="In the room kind">{{ turn_seconds: 86_400, away_seconds: null, matchmaking: { wait_seconds: 60, wait_days: 3 } }}</Json>
      <Code what="Your game, for a match over days">{sample("rooms", 5)}</Code>
      <ul className="points">
        <li>
          If somebody who fits is waiting, <Ref id="guest-find-match">the response</Ref> has the <code>room</code>. If not, it has <code>waits_until</code>, and your copy keeps looking by itself, at least 10 minutes apart. Calling again looks again right away.
        </li>
        <li>
          Ratings can be {MATCHMAKING.near} apart at first, and {MATCHMAKING.wider} more for each hour of waiting.
        </li>
        <li>
          The match begins without anyone connected. Write a <a href="/docs/messages#templates">text</a> with <code>on</code> set to <code>room</code> and <code>of</code> set to <code>ready</code>, so that whoever waited hears of it.
        </li>
        <li>
          <Ref id="guest-list-rooms">The player's list of rooms</Ref> has the match, and <code>waiting</code> while they're still looking.
        </li>
        <li>
          With <code>rated</code> set to <code>false</code>, a ladder's ratings find opponents and no match moves them.
        </li>
      </ul>
      <p>
        If nobody is there at all, players can <a href="/docs/match-rules#stand-ins">play against a team that somebody left behind</a>.
      </p>

      <h2 id="result">Decide who won</h2>
      <p>
        <code>referee</code> says whose word counts:
      </p>
      <ul className="points">
        <li>
          <code>none</code>: nobody's. The match is for fun, and no result is stored.
        </li>
        <li>
          <code>agree</code>: the games of all players. If they say the same, it counts. If they don't, the match is <code>disputed</code> and counts for nobody. Two players can still agree on a lie, and one person can play against themselves, so never give anything of value for it.
        </li>
        <li>
          <code>server</code>: your server. It gets every move and works out the result. Use it when something depends on it.
        </li>
        <li>
          <code>rules</code>: your own code, move by move. Use it when players mustn't be able to read a secret or break a rule. It runs on your server or <a href="/docs/match-rules#module">inside your copy</a>, and <a href="/docs/match-rules">Judge each move on your server</a> has a whole example.
        </li>
      </ul>
      <p>
        With <code>counts_as</code>, a match counts as an action for each player, and another one for the winner. <a href="/docs/streaks">Streaks</a>, <a href="/docs/goals">achievements</a> and <a href="/docs/rules">rules</a> can listen to them. With <code>agree</code>, only streaks and achievements with <code>unchecked</code> do.
      </p>
      <h3 id="server">Let your server decide</h3>
      <p>
        Set <code>referee</code> to <code>server</code> and add a <a href="/docs/webhooks">webhook</a> for <code>room.finished</code>. Call this from your webhook handler. <code>winnerOf</code> is yours: it plays the moves again by your rules.
      </p>
      <Code what="Your server, in JavaScript">{sample("rooms", 3)}</Code>
      <Json what="The result that your server sends">{call("answer-room").example.body}</Json>
      <ul className="points">
        <li>
          The first result stays. If the webhook comes twice, the second one changes nothing.
        </li>
        <li>
          A match waits up to {ROOMS.record.days} days. If a webhook got lost, <Ref id="list-rooms">list the rooms</Ref> with <code>state=waits</code>. An owner or an admin can also give the result on the match's page in your copy.
        </li>
        <li>
          If you answer before the match is over, you get <Err of="room_not_over" />.
        </li>
      </ul>
      <h3 id="hidden">Deal hidden cards</h3>
      <p>
        Anyone can read what their own game receives. So cards that others mustn't see have to come from your server, to one player at a time. This makes a room for the players you name, and deals to each of them. If your server should also check each move, <a href="/docs/match-rules">let it judge them</a>.
      </p>
      <Code what="Your server, in JavaScript">{sample("rooms", 4)}</Code>

      <h2 id="ladder">Rank players with a ladder</h2>
      <p>
        A ladder gives each player a rating, as in chess. Everyone starts at {count(LADDER.start)}. You gain more for beating a stronger player, and a rating moves faster in a player's first {LADDER.first} matches. The ratings are the scores of a board of your app, so you can show them like any other <a href="/docs/boards">leaderboard</a>.
      </p>
      <ul className="points">
        <li>The board has to keep the <code>latest</code> score with the highest first, and no other score gets on it.</li>
        <li>Only matches with strangers and matches that your server makes move a rating. A match with a code never does.</li>
        <li>
          When the same two players meet again within 24 hours, their match counts half from the {nth(LADDER.half)} one on, and not at all from the {nth(LADDER.none)}.
        </li>
        <li>When the board starts a new period, each player's rating moves halfway back to {count(LADDER.start)}.</li>
        <li>
          With <code>agree</code>, the board can't give prizes. With <code>server</code>, a guest needs <a href="/docs/sign-in">an account</a> before they can look for a match.
        </li>
        <li>
          Read <Ref id="get-ratings">a player's ratings</Ref> from your server or <Ref id="guest-ratings">from the game</Ref>. An owner or an admin can set one back to the start on the player's page in your copy.
        </li>
      </ul>
      {fields(s.ladder, "ladders")}

      <h2 id="tell">What to tell your players</h2>
      <ul className="points">
        <li><T>{needLine("rooms")}</T></li>
        <li><T>{needLine("matchmaking")}</T></li>
      </ul>
      <p>Copy the lines that fit into your privacy notice:</p>
      <Code what="Your privacy notice" prose>{noticeOf(["rooms", "matchmaking"]).join("\n")}</Code>
      <p>
        <Ref id="get-player">The player's data</Ref> has their ratings and their own moves from matches whose record is still there, for up to {ROOMS.copied} matches. The others have <code>moves_left_out</code>. When a player is deleted, their seats, their moves and their ratings go too.
      </p>

      <h2 id="cost">Calls and limits</h2>
      <ul className="points">
        <li>
          A match costs database writes, and each move is one of them. We worked out about 150 writes for two players with 40 moves. That's from reading our code, and not a measurement on Cloudflare.
        </li>
        <li>
          Rooms have their own share of your <a href="/docs/limits#day">spending limits</a>. When it's used up, new matches get <Err of="share_used" /> and scores still count. When the app has used up its whole day, a live match ends and counts for nobody. A match over days goes on after midnight UTC, and players get that time back. A match that <a href="/docs/match-rules#module">a module</a> judges isn't ended or paused. On Cloudflare's free plan, that share is enough for about {count(FREE_MATCHES)} matches a day between guests. It opens over the day.
        </li>
        <li>
          An app can have {count(ROOMS.of_app.games)} open rooms from games and {count(ROOMS.of_app.server)} from your server. A player can be in {ROOMS.open.usual} at once, and a guest created by your game in {ROOMS.open.made}. Matches over days have their own places: {count(ROOMS.of_app_days.games)} from games, {count(ROOMS.of_app_days.server)} from your server, {ROOMS.open_days.usual} for a player and {ROOMS.open_days.made} for such a guest. A match has up to {count(ROOMS.lines)} messages and {ROOMS.rounds} rounds.
        </li>
        <li>
          The record of a match is deleted {ROOMS.record.hours} hours after it ends, or after {ROOMS.record.days} days at the latest while it waits for your server. Who played in it and how it ended stays for {ROOMS.record.days} days.
        </li>
        <li>Nightly backups and exports have the ratings, but no matches.</li>
      </ul>

      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {CANNOT.rooms.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>
    </>
  ),
};
