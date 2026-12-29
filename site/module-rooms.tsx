import { NEAR_WARNING, needLine } from "../worker/consent";
import { CANNOT, MODULE_ROOMS_SETUP, MODULE_ROOM_CLOSES, MODULE_ROOM_EVENTS, MODULE_ROOM_FAILS, MODULE_ROOM_FIELDS } from "../worker/guide";
import { MODULE, MODULE_ROOMS, NEAR } from "../worker/numbers";
import { Ending, Err, ForAdults, Ref, count } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/* Rooms that the developer's module runs alone. The code and the tables are those of the guide that agents read. */

/** A table whose first column is what the row is about. */
const Table = ({ head, rows }: { head: string[]; rows: string[][] }) => (
  <table>
    <thead>
      <tr>
        {head.map((name) => (
          <th key={name}>
            <T>{name}</T>
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {rows.map((cells) => (
        <tr key={cells[0]}>
          {cells.map((text, i) => (
            <td key={i}>
              <T>{text}</T>
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);

export const moduleRooms: Page = {
  path: "/docs/module-rooms",
  nav: "Module rooms",
  title: "Rooms that your own code runs | ScoreRoost docs",
  description: "One JavaScript function runs the whole match, with your messages, your turns and your clock. With a small game for two that you can copy.",
  body: (
    <>
      <h1>Let your own code run the match</h1>
      <p>
        In a module room, one function of yours decides everything that happens. A player's message goes to it, and it says what to remember, who gets which message and when the clock rings. ScoreRoost sends the players nothing by itself.
      </p>
      <p>
        Use it when a match needs its own messages or its own order of turns. If <a href="/docs/rooms">live rooms</a> can run your game and your server only has to <a href="/docs/match-rules">check each move</a>, that's less to write. One real game runs its live matches in module rooms, since December 2026.
      </p>
      <ForAdults of="module_rooms" />

      <h2 id="set-up">Set it up</h2>
      <ol className="steps">
        <li>
          <p>
            Your copy has to be able to run a module, as for <a href="/docs/match-rules">match rules</a>: Cloudflare's Workers Paid plan and <code>worker_loaders</code>. <Ref id="read-rules-module">GET /v1/rules-module</Ref> says so in <code>possible</code>.
          </p>
        </li>
        <li>
          <p>
            Upload one JavaScript file that exports a function <code>room</code>, with <Ref id="save-rules-module">PUT /v1/rules-module</Ref> and a full key.
          </p>
        </li>
        <li>
          <p>
            Give one <a href="/docs/webhooks#add">webhook</a> the event <code>room.result</code> and turn it on. Without one, no room opens (<Err of="no_result_webhook" />).
          </p>
        </li>
        <li>
          <p>Add a kind of room:</p>
        </li>
      </ol>
      <Json what="In the body of POST /v1/setup">{MODULE_ROOMS_SETUP}</Json>
      <p>
        A kind also takes <code>off</code>, <code>place</code>, <code>close</code> with your own close codes, <code>messages</code> and <code>message_bytes</code>. An app has one module and up to {MODULE_ROOMS.kinds} kinds. The same file runs all of them, and <code>open</code> tells it the <code>kind</code>.
      </p>

      <h2 id="function">The function</h2>
      <p>
        <code>export function room(event, state, now)</code> gets one event at a time, and it can be <code>async</code>. <code>state</code> is what it returned last, <code>now</code> is in milliseconds, and <code>who</code> is your own player ID.
      </p>
      <Table head={["`event.is`", "Also has", "When"]} rows={MODULE_ROOM_EVENTS.map(([is, has, when]) => [`\`${is}\``, has, when])} />
      <p>
        It returns <code>{"{ state, send?, close?, timer?, result?, reply? }"}</code>:
      </p>
      <dl className="fields">
        {MODULE_ROOM_FIELDS.map(([name, about]) => (
          <div key={name}>
            <dt>
              <code>{name}</code>
            </dt>
            <dd>
              <T>{about}</T>
            </dd>
          </div>
        ))}
      </dl>
      <p>
        The answer and the state pass as JSON, so <code>Infinity</code> and <code>NaN</code> become <code>null</code>, and <code>undefined</code> is left out. A wrong field fails the whole answer, and so does returning nothing.
      </p>
      <Table head={[`What fails or takes over ${MODULE.seconds} seconds`, "What follows"]} rows={MODULE_ROOM_FAILS} />
      <p>
        The page of your app shows what was wrong. A file can also say <code>export const rules = "7"</code>, up to {MODULE_ROOMS.rules} characters, so that an older version of your page can't join.
      </p>

      <h2 id="game">A whole small game</h2>
      <p>Two players take turns to guess a number. Each turn has its own clock, and after a right guess they can play again. It needs no package.</p>
      <Code what="Your game's rules, room.js">{sample("module_rooms", 0)}</Code>

      <h2 id="make">Make a room</h2>
      <p>
        Your server pairs the players and <Ref id="make-module-room">makes the room</Ref>. <code>data</code> goes to your module with <code>open</code>, and <code>players</code> has to name everyone whom <code>data</code> names, because a deletion finds the rooms by it.
      </p>
      <Code what="Your server, match.js">{sample("module_rooms", 1)}</Code>
      <p>
        The same call again finds the same room, with <code>duplicate: true</code>. Other values with the same <code>key</code> get <Err of="module_room_key_taken" />. Use a new key for every match, because the numbers of its results start at 1 again. A kind with <code>place: "near"</code> also needs <code>near</code>: {NEAR.map((one, i) => (
          <span key={one}>
            {i ? ", " : ""}
            <code>{one}</code>
          </span>
        ))}.
      </p>

      <h2 id="tickets">Tickets</h2>
      <p>
        A player dials with a ticket. You get one for each player when you make the room, and <Ref id="module-room-ticket">a fresh one</Ref> at any time:
      </p>
      <Code what="Your server, ticket.js">{sample("module_rooms", 2)}</Code>
      <p>
        A ticket is good as long as the room lives, so whoever has it can take the player's place. Hand it to that player only, and <Ref id="module-room-take-back">take it back</Ref> if it got out. The page keeps it and dials with the same one when a line breaks, so coming back needs no call to your server. Ask for a fresh one only when its <code>data</code> or <code>rules</code> change, or after 1008:
      </p>
      <Code what="Your game, in JavaScript">{sample("module_rooms", 3)}</Code>
      <p>
        Each player you ask a ticket for takes one of the room's {count(MODULE_ROOMS.players)} places for good, even if they never dial. So decide on your server who may come in, especially when a short code is enough to ask.
      </p>
      <p>
        The <code>origins</code> of a ticket are the pages that can dial with it, up to {MODULE_ROOMS.origins}. Besides your <code>https</code> address that can be <code>http://localhost</code> with your port, <code>capacitor://localhost</code> for an iPhone app of a web game and <code>https://localhost</code> for an Android one. A client that sends no origin, such as a native app, passes.
      </p>
      <p>
        <code>data</code> of a ticket is up to {MODULE_ROOMS.ticket} bytes of JSON, such as a name or a skin, and your module gets it with <code>join</code>.
      </p>
      <h3>Why a line closes</h3>
      <Table head={["Close code", "Name", "Why"]} rows={MODULE_ROOM_CLOSES} />
      <p>
        A line can close with 1011 because a message was lost. Keep each message in the page until your module has answered it, and send it again on the next line. Number them, so your module knows one it already had. Stop after a few tries: a message your module fails on closes every line that sends it.
      </p>
      <p>
        If a player can't play, <Err of="player_restricted" /> and <Err of="player_left_room" /> name the <code>player</code>. If it was a new room, there is none now, so make it without them. The same <code>key</code> still works.
      </p>

      <h2 id="results">Results</h2>
      <p>
        When an answer has a <code>result</code>, the room posts it to your <a href="/docs/webhooks">webhook</a> as <code>room.result</code>, signed like every other one: <code>{"{ id, type, data: { room, kind, n, result } }"}</code>. It keeps trying for {MODULE_ROOMS.owed} days until you return 2xx. A newer result replaces one that still waits, so give the whole score so far.
      </p>
      <p>
        A copy that runs on your own computer can also post to <code>http://localhost</code> with a port, so you can try a whole match there first.
      </p>
      <p>
        A try that ran out of time can still arrive later. Keep the highest <code>n</code> of each room, write it so that a second time changes nothing, and check your own list of deleted players in the same statement:
      </p>
      <Code what="Your server, results.js">{sample("module_rooms", 4)}</Code>
      <p>
        <Ref id="ask-module-room">Ask a room</Ref> when your server wants to know something now. Your module gets <code>asks</code> with your <code>what</code> and returns <code>reply</code>. <Ref id="end-module-room">End a room</Ref> without a result when you don't need it any more.
      </p>

      <h2 id="delete">Deleting players</h2>
      <p>
        <a href="/docs/players#delete">Deleting a player</a> also tells every room that knows them, and your module gets <code>gone</code>. A result of theirs that you took is confirmed with <code>done</code> first. One that still waits is thrown away, also for the other players. A new result in the answer to <code>gone</code> still goes out, and every ticket of the player for that room closes with <code>over</code>, also a new one.
      </p>
      <ul className="points">
        <li>
          With your key, the call waits up to {MODULE_ROOMS.told} seconds. If a room hasn't confirmed by then, you get 503 <Err of="match_not_told" /> with <code>Retry-After</code>: the player is deleted, and the match hasn't heard it yet. Send the same call again until it returns 200.
        </li>
        <li>
          A guest who deletes themself gets <code>matches_pending: true</code>, and your copy goes on by itself. After a deletion with a fresh sign-in, a match can take some minutes more.
        </li>
        <li>A restricted player is treated as deleted by the rooms. After you merge two players, your module still knows them by the old ID.</li>
        <li>A copy of a player that your server asks for lists their module rooms, with the kind and when each began. A copy that the game asks for doesn't.</li>
        <li>
          A guest who signs in and goes on under another ID: <Ref id="module-room-take-back">take the tickets back</Ref> with <code>gone: true</code>, and then give the new ID a ticket.
        </li>
      </ul>

      <h2 id="versions">A new version of your module</h2>
      <p>
        A running room keeps the version it began with. Upload with <code>?older=follow</code>, and the running rooms take the new file from their next event. Lines whose <code>rules</code> differ close with <code>old</code>, your module gets <code>away</code> for each, and the new file reads the old state. If it can't go on with it, return <code>state: null</code>.
      </p>

      <h2 id="near">Store a match near its players</h2>
      <p>
        With <code>place: "near"</code> your server says with each room where it is stored, which makes the way to it shorter. An owner or an admin can turn it on, and so can a full key. Read this first: {NEAR_WARNING}
      </p>

      <h2 id="privacy">What your players need to know</h2>
      <p>
        <T>{needLine("module_rooms")}</T> <a href="/docs/privacy">Privacy</a> has a text for your notice.
      </p>
      <p>
        An app can't be marked as made for children while a module room is open. Turn the kinds off, and <Ref id="end-module-room">end</Ref> the rooms that are left.
      </p>

      <Ending
        cost={[
          <>Every message, join, leave and timer asks your module once. A state that didn't change is written again only now and then, with the count of the messages.</>,
          <>
            The module has {MODULE.cpu / 1000} second of computing for each event, and no network, secret or storage. <a href="/docs/cost#module-rooms">What a room uses at Cloudflare</a>
          </>,
          <>
            A room has up to {count(MODULE_ROOMS.players)} different players and {MODULE_ROOMS.lines} lines at once. You name up to {MODULE_ROOMS.named} when you make it, and the others come with their ticket. {MODULE_ROOMS.waiting.each} messages of one player and {MODULE_ROOMS.waiting.all} in a room can wait. One more closes the sender's line with 1011.
          </>,
          <>
            In {MODULE_ROOMS.messages.seconds} seconds a player can send as many messages as the kind's <code>messages</code>, and {MODULE_ROOMS.messages.hour} times as many in an hour. After that their lines close with <code>noisy</code> until the hour is over, and the match goes on.
          </>,
          <>
            Module rooms can use {MODULE_ROOMS.share}% of the rows and {MODULE_ROOMS.share}% of the requests your app may use in a day. After that, or once the whole app has used most of its rows, a new room gets <Err of="share_used" /> until midnight UTC. Open rooms go on, and new players still get in. Raise your <a href="/docs/limits#day">spending limits</a> for rows and requests to give the rooms more.
          </>,
          <>
            It ends after {MODULE_ROOMS.quiet} days without a word of a player, after {MODULE_ROOMS.days} days at the latest, or after {count(MODULE_ROOMS.events)} events. With nobody there, it ends after {count(MODULE_ROOMS.alone)} <code>timer</code> and <code>done</code> events in a row. More than {MODULE_ROOMS.timers} timer events in 10 seconds, and the next one waits a second. After {MODULE_ROOMS.dones} results in a row in the answer to <code>done</code>, the next one waits, up to a minute.
          </>,
          <>
            An app has up to {count(MODULE_ROOMS.rooms.open)} open rooms, and {count(MODULE_ROOMS.rooms.owing)} that only wait for your server to take a result. A suspended or deleted app and a restore end its rooms, and results that still wait are lost.
          </>,
        ]}
        cannot={CANNOT.module_rooms.map((line) => (
          <T key={line}>{line}</T>
        ))}
      />
    </>
  ),
};
