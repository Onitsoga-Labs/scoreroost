import { needLine } from "../worker/consent";
import { AWAY_ANSWER, AWAY_QUESTION, AWAY_SETUP, AWAY_START, AWAY_TEXT, CANNOT, MODULE_EXPORT, RULES_ANSWERS, RULES_FAIL, RULES_QUESTION, RULES_SETUP } from "../worker/guide";
import { LADDER, MODULE, ROOMS, RULES, STAND_INS } from "../worker/numbers";
import { APP } from "../worker/reference";
import { Ending, Err, ForAdults, Ref, count } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/* Matches that the developer's server judges, or their module inside the copy. The code is that of the guide that agents read, and test/rules-docs.test.ts plays it. */

const kb = (bytes: number) => `${bytes / 1024} KB`;
const mb = (bytes: number) => `${bytes / 1_048_576} MB`;
const days = (seconds: number) => `${seconds / 86_400} days`;

export const matchRules: Page = {
  path: "/docs/match-rules",
  nav: "Judge moves on your server",
  title: "Judge each move on your own server | ScoreRoost docs",
  description: "Keep the rules and hidden cards of an online match on your server, or in a module inside your copy. With a whole small game to copy.",
  body: (
    <>
      <h1>Judge each move on your server</h1>
      <p>
        With <code>referee</code> set to <code>rules</code>, a <a href="/docs/rooms">room</a> sends each move to your server, and your server says if it's allowed, what each player sees and whose turn is next. The room keeps the seats, the clock and the connections. You write one function.
      </p>
      <p>
        No server? The same function can <a href="#module">run inside your copy</a>.
      </p>
      <Json what="In the body of POST /v1/setup">{RULES_SETUP}</Json>
      <p>It works for live matches and for matches over days. We've only run it in our own tests, never on Cloudflare's real network or with a real game, so play it in a <a href="/docs/test-app">test app</a> first.</p>
      <ForAdults of="rooms" />

      <h2 id="when">When you need it</h2>
      <p>Anyone can take your game apart. Use this when the game must not hold a secret or have the last word on a rule:</p>
      <ul className="points">
        <li>
          <b>Word games.</b> Your server has the word list and the letters that are still in the bag.
        </li>
        <li>
          <b>Card games.</b> Each player's phone only gets that player's hand.
        </li>
        <li>
          <b>Auto battlers.</b> Your server works out the fight, and the phones play it back.
        </li>
      </ul>
      <p>
        Other games are easier with another <a href="/docs/rooms#result">referee</a>. For a match among friends, <code>agree</code> needs no server at all. If nothing is hidden and it's enough to check the moves at the end, take <code>server</code>. It calls your server once for each match instead of once for each move.
      </p>
      <p>
        If your code should also send the messages and keep the clocks by itself, without a room kind of ours, that's a <a href="/docs/module-rooms">module room</a>.
      </p>

      <h2 id="fit">Fit it to your game</h2>
      <p>ScoreRoost keeps the seats, the clocks and the connections. What a move means is up to your server, and so is who moves next:</p>
      <ul className="points">
        <li>
          <b>Several moves in one turn.</b> Name the same player again. With the same <code>turn.n</code> the clock runs on, and with a higher one it starts again.
        </li>
        <li>
          <b>Everyone picks at once.</b> Name all players, and leave out whoever has picked. Put the picks in the views once the last one is in.
        </li>
        <li>
          <b>Quick and slow turns.</b> Give each turn its own <code>turn.seconds</code>, from {RULES.turn.least} second to {RULES.turn.most / 86_400} days.
        </li>
        <li>
          <b>A chess clock.</b> <code>clock</code> says how long the match has run. Take the time each player used from their own, and send what's left as <code>turn.seconds</code>.
        </li>
        <li>
          <b>A pause to show something.</b> Name nobody, and your server hears when the time is over.
        </li>
      </ul>
      <p>Fast action doesn't fit. Each move waits for your server, so a shooter or a race with live steering needs something else.</p>

      <h2 id="set-up">Set it up</h2>
      <ol className="steps">
        <li>
          <p>
            Save a room kind like the one above. <code>rules</code> needs <code>moves</code> set to <code>turns</code>, one round and no <code>round_seconds</code>, because your server says when a turn or a round is over. If the kind has a <a href="/docs/rooms#ladder">ladder</a>, set that ladder's <code>referee</code> to <code>server</code>.
          </p>
        </li>
        <li>
          <p>
            Write your rules and deploy them. There's <a href="#game">a whole game</a> below.
          </p>
        </li>
        <li>
          <p>
            Add a <a href="/docs/webhooks#add">webhook</a> with only the event <code>room.move</code>, at an address of its own. One webhook per app can have it, or you get <Err of="one_rules_webhook" />.
          </p>
        </li>
      </ol>
      <p>
        Until that webhook is there and turned on, or you've uploaded a <a href="#module">module</a>, nobody could judge a match. So a new room of this kind is refused with <Err of="rules_missing" />. A test app needs its own.
      </p>

      <h2 id="question">What your server gets</h2>
      <p>Each question is a signed POST request, like every webhook. Here a player guessed 25 in the game below:</p>
      <Json what="The question">{RULES_QUESTION}</Json>
      <p>
        <code>event</code> says what happened:
      </p>
      <table>
        <thead>
          <tr>
            <th>event.is</th>
            <th>Also has</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <code>start</code>
            </td>
            <td />
            <td>
              The match begins. <code>state</code> is <code>null</code>.
            </td>
          </tr>
          <tr>
            <td>
              <code>move</code>
            </td>
            <td>
              <code>seat</code>, <code>move</code>
            </td>
            <td>A player whose turn it is made a move. The room has checked the turn, but not the move itself.</td>
          </tr>
          <tr>
            <td>
              <code>time_up</code>
            </td>
            <td>
              <code>seats</code>
            </td>
            <td>
              The turn ran out, and these players didn't move. If one of them missed too many turns, their <code>in</code> is already <code>false</code>.
            </td>
          </tr>
          <tr>
            <td>
              <code>left</code>
            </td>
            <td>
              <code>seat</code>, <code>why</code>
            </td>
            <td>
              A player is out for good, and at least two are still in. <code>why</code> is <code>chose</code>, <code>away</code> or <code>deleted</code>.
            </td>
          </tr>
        </tbody>
      </table>
      <ul className="points">
        <li>
          <code>data</code> is what the room was made with. In a match from matchmaking it's <code>{'{ "match_on": { … } }'}</code> with the values that both players asked for, or <code>null</code>.
        </li>
        <li>
          <code>step</code> counts the responses that changed the match. After a refused move, the next question has the same number.
        </li>
        <li>
          <code>clock</code> is how long the match has run, in milliseconds, up to the moment this happened. It stands still while the room waits for your server. If you keep a deadline in your state, count with <code>clock</code> and not with <code>now</code>. Otherwise a few seconds without your server cost the players time.
        </li>
        <li>There's no player ID, name, country or platform in it. A move can still contain what a player typed, if your game sends that.</li>
        <li>
          A seat with <code>computer</code> never gets a turn. Your rules play for it as part of a response.
        </li>
        <li>
          You also get <code>{'{ "type": "room.check" }'}</code> when a question failed, and <code>test</code> when you test the webhook. Return any 2xx for both.
        </li>
        <li>When only one player is left and there's no computer, they win. Your server isn't asked.</li>
      </ul>

      <h2 id="response">What your server returns</h2>
      <p>
        Return status 200 with JSON of up to {kb(RULES.bytes.answer)}, within {RULES.seconds.usual} seconds, or {RULES.seconds.days} in a match over days. There are four forms.
      </p>
      <h3>The match goes on</h3>
      <Json what="Your response">{RULES_ANSWERS.turn}</Json>
      <h3>It's over</h3>
      <Json what="Your response">{RULES_ANSWERS.result}</Json>
      <h3>The move isn't allowed</h3>
      <Json what="Your response">{RULES_ANSWERS.no}</Json>
      <p>Only for a move. Nothing changes, and only that player gets the word.</p>
      <h3>The match can't go on</h3>
      <Json what="Your response">{RULES_ANSWERS.void}</Json>
      <p>It ends and counts for nobody.</p>
      <h3 id="fields">The fields and their limits</h3>
      <dl className="fields">
        <div>
          <dt>
            <code>state</code>
          </dt>
          <dd>
            Everything your rules have to remember, up to {kb(RULES.bytes.state)}. You get it back with the next question. No player ever gets it. It can't be <code>null</code>, and you can leave it out when the match is over.
          </dd>
        </div>
        <div>
          <dt>
            <code>views</code>
          </dt>
          <dd>
            What each player sees, by seat, up to {kb(RULES.bytes.view)} each. Every player who's still in needs one. If your game has no secrets, send one <code>view</code> for everyone instead. Send one or the other, never both.
          </dd>
        </div>
        <div>
          <dt>
            <code>turn.n</code>
          </dt>
          <dd>
            A whole number up to {count(RULES.turns)} that never goes down. A higher one starts a new clock, and the same one keeps the clock running. After <code>start</code> and <code>time_up</code> it has to be higher.
          </dd>
        </div>
        <div>
          <dt>
            <code>turn.seats</code>
          </dt>
          <dd>
            Who may move now: one player, several or nobody. Only players who are still in. With an empty list, such as while cards are shown, you get <code>time_up</code> when the time is over.
          </dd>
        </div>
        <div>
          <dt>
            <code>turn.seconds</code>
          </dt>
          <dd>
            How long this turn takes, from {RULES.turn.least} second to {days(RULES.turn.most)}. Without it, <code>turn_seconds</code> of the room kind counts.
          </dd>
        </div>
        <div>
          <dt>
            <code>result</code>
          </dt>
          <dd>
            The <code>place</code> of every seat that's still in, and a <code>score</code> if you want. Equal places are a tie. Players who left are placed behind the others.
          </dd>
        </div>
        <div>
          <dt>
            <code>no</code> and <code>void</code>
          </dt>
          <dd>
            A word of your own with up to {RULES.word} characters: a to z, 0 to 9 and <code>_</code>. Players only get the one in <code>no</code>.
          </dd>
        </div>
      </dl>
      <p>A response that breaks one of these limits counts as none.</p>

      <h2 id="game">A whole small game</h2>
      <p>
        Two players each get a secret number from 1 to 50. They take turns to guess the other one's, and learn if it's higher or lower. The first right guess wins. It needs no package.
      </p>
      <h3>The rules</h3>
      <Code what="Your server, rules.js">{sample("match_rules", 0)}</Code>
      <h3>The handler</h3>
      <p>
        This is a Cloudflare Worker, and it checks the signature like the one on <a href="/docs/webhooks#check">the webhooks page</a>. For Node, take the check from there. Store the webhook's secret as <code>SCOREROOST_RULES_SECRET</code>.
      </p>
      <Code what="Your server, worker.js">{sample("match_rules", 1)}</Code>
      <h3 id="test">Play it a thousand times first</h3>
      <p>
        A mistake in the rules decides real matches. This plays the function on your computer, without ScoreRoost. Run it with <code>node play.js</code> on Node 20 or newer, with <code>"type": "module"</code> in your package.json.
      </p>
      <Code what="Your test script, play.js">{sample("match_rules", 2)}</Code>

      <h2 id="phone">What the game on the phone does</h2>
      <p>
        The connection from <a href="/docs/rooms#game">the rooms page</a> works as it is. Your game draws the view, and sends moves:
      </p>
      <Code what="Your game, in JavaScript">{sample("match_rules", 3)}</Code>
      <dl className="fields">
        <div>
          <dt>
            <code>hello</code>
          </dt>
          <dd>
            Comes after each connect, with <code>view</code>, <code>to_move</code>, <code>turn_ends_at</code>, <code>step</code>, <code>clock</code> and <code>paused</code>. <code>moved</code> is the last <code>id</code> this player used. That's all a game needs after a restart.
          </dd>
        </div>
        <div>
          <dt>
            <code>view</code>
          </dt>
          <dd>
            Comes to everyone after each response that changed the match. It has the player's own view, <code>to_move</code>, <code>turn_ends_at</code>, <code>step</code> and <code>clock</code>. If a view has a deadline of your own, the time left is that deadline minus <code>clock</code>.
          </dd>
        </div>
        <div>
          <dt>
            <code>moved</code>
          </dt>
          <dd>
            Another player made a move. What it was isn't in it, so put what they may know into their view. The player's own move comes back as <code>move</code>.
          </dd>
        </div>
        <div>
          <dt>
            <code>no</code>
          </dt>
          <dd>
            The move was refused. With the reason <code>rules</code>, <code>said</code> has your word. With <code>rules_failed</code>, your server couldn't judge this move. With <code>too_early</code>, the move before it is still being judged. After {RULES.noes} refused moves in one turn it's <code>slow_down</code> until the next turn.
          </dd>
        </div>
        <div>
          <dt>
            <code>paused</code>
          </dt>
          <dd>
            Your server isn't responding, so the match waits. The next <code>view</code> means that it goes on.
          </dd>
        </div>
      </dl>
      <p>
        A refused move uses up its <code>id</code>, so the next try needs a higher one. <code>sendMove</code> does that for you. There's no <code>round</code> message and no <code>seed</code>, and the game sends no result.
      </p>

      <h2 id="stand-ins">Play against a team that somebody left behind</h2>
      <p>
        <T>{needLine("stand_ins")}</T>
      </p>
      <p>
        A player can leave a team, a deck, a base or the recording of a run behind. Others play against it while they're away, and your server plays its side. The API calls it a stand-in. In this example, players leave a number that others guess:
      </p>
      <Json what="In the body of POST /v1/setup">{AWAY_SETUP}</Json>
      <p>
        <code>stand_ins</code> needs the referee <code>rules</code>, two seats and <code>away_seconds</code> set to <code>null</code>. <code>from</code> says who can save one: <code>server</code> by default, <code>signed_in</code> or <code>everyone</code>. We've only run this in our own tests.
      </p>
      <h3>Ask, then save it</h3>
      <p>
        Ask the player first, and send <code>yes</code> only after a yes. Show a switch that takes it back, which always works. <code>data</code> is any JSON object up to {kb(STAND_INS.bytes.data)}, and only your server gets it. <code>card</code> is what other players see: up to 8 codes and numbers. It's deleted {STAND_INS.keep_days.usual} days after the last save, unless you set <code>keep_days</code>.
      </p>
      <Code what="Your game, in JavaScript">{sample("match_rules", 6)}</Code>
      <p>
        A game can send anything, so your copy asks your server before it saves. The question goes to the webhook that has <code>room.move</code>, or to your <a href="#module">module</a>:
      </p>
      <Json what="The question">{AWAY_QUESTION}</Json>
      <Json what="Your response">{AWAY_ANSWER}</Json>
      <p>
        <code>data</code> and <code>card</code> in your response replace what the game sent. You can leave them out. To refuse, return <code>no</code> with a word, and the game gets <Err of="stand_in_refused" /> with your word in <code>because</code>. If your server doesn't respond, it gets <Err of="rules_silent" /> and nothing is saved.
      </p>
      <h3>Choose an opponent and play</h3>
      <p>
        <code>opponents</code> <Ref id="guest-list-stand-ins">gets</Ref> up to {STAND_INS.offer.usual} with the nearest ratings, or as many as you set in <code>offer</code>. They stay the same for {STAND_INS.minutes} minutes. Each has an <code>id</code>, the owner's public name and look, a <code>rating</code> and the <code>card</code>. If your app shows <a href="/docs/items#who">what players wear</a>, <code>worn</code> is there too. <code>playAgainst</code> <Ref id="guest-play-stand-in">makes the match</Ref>, and the player connects as always. Seat 1 is a computer, and <code>hello</code> has its name and card.
      </p>
      <p>
        Your server gets what was left behind once, with <code>start</code>. Keep what you need in <code>state</code>:
      </p>
      <Json what="The question">{AWAY_START}</Json>
      <p>Seat 1 never gets a turn. Your rules play it as part of a response, and the result names both seats:</p>
      <Code what="Your server, away.js">{sample("match_rules", 4)}</Code>
      <p>
        In worker.js, import <code>mayLeave</code> and <code>judgeAway</code> from <code>./away.js</code>. Then put this in place of the last two lines of <code>fetch</code>:
      </p>
      <Code what="Your server, in worker.js">{sample("match_rules", 5)}</Code>
      <h3>What comes of it</h3>
      <ul className="points">
        <li>A player who leaves, or loses the seat after a missed turn, loses the match. There's no rematch.</li>
        <li>
          With a <a href="/docs/rooms#ladder">ladder</a>, the player's rating moves. What was left behind has a rating of its own, and its owner loses nothing. The same two again within 24 hours count half from match {LADDER.half}, and not at all from match {LADDER.none}. Guests created by your game need to sign in first.
        </li>
        <li>
          A player can play {STAND_INS.a_day.usual} of these matches a day, and a guest created by your game {STAND_INS.a_day.made}.
        </li>
        <li>
          The <a href="/docs/webhooks">webhook</a> <code>room.finished</code> has <code>stand_in</code> with your ID of the owner, so your server can give loot. The ID is <code>null</code> once the owner took it back.
        </li>
        <li>Nightly backups don't have what players left behind. After a restore, your game has to save it again.</li>
      </ul>
      <h3>Add opponents of your own</h3>
      <p>
        With few players, the list would be empty. Send <code>data</code>, a <code>card</code> and a <code>rating</code> from your server to <Ref id="save-house-stand-in">PUT /v1/stand-ins/:kind/:name</Ref>, up to {STAND_INS.house} for each room kind. They fill the places that are free, move no rating and stay until you delete them.
      </p>
      <h3>Tell the owner</h3>
      <p>
        With <a href="/docs/messages#templates">messages</a> on, this text tells the owner that somebody played against theirs. Without it, nothing is sent. You can use <code>{"{place}"}</code>: 1 if theirs won, 2 if it lost. A newer match replaces the message before it.
      </p>
      <Json what="In the body of POST /v1/setup">{AWAY_TEXT}</Json>

      <h2 id="module">Run your rules inside your copy, without a server</h2>
      <p>
        Your function can also run inside your copy, as one JavaScript file that you upload. We call that file a module, and Cloudflare calls the place where it runs a Dynamic Worker. It gets the same questions as your server and returns the same responses. We've only run this in our own tests, never on Cloudflare's real network or with a real game.
      </p>
      <h3 id="module-when">A module or your own server</h3>
      <p>
        Take a module when your game has no server, or you don't want to run one for the rules. Everything the rules need has to fit into the file, such as a small word list.
      </p>
      <p>
        Stay with your server when the rules need a secret key, a database or another service, or more than the <a href="#module-limits">limits</a> below. It's also the way if your Cloudflare account is on the Free plan.
      </p>
      <h3>The module</h3>
      <p>
        The game above is nearly one. Add this line at the end of <code>rules.js</code>:
      </p>
      <Code what="Your module, at the end of rules.js">{MODULE_EXPORT}</Code>
      <p>That file is all you need. There's no handler, no webhook and no signature to check, and your test script still runs.</p>
      <ul className="points">
        <li>
          The default export is a function. It gets the question and returns the response, or a promise of it.
        </li>
        <li>
          The file is UTF-8, up to {mb(MODULE.bytes.code)}. It can't import another file of yours, so put several into one with a bundler.
        </li>
        <li>
          It gets <code>room.move</code>, and <code>room.stand_in</code> when a player <a href="#stand-ins">leaves something behind</a>. With both, look at <code>question.type</code>. In a match it never gets <code>room.check</code>.
        </li>
        <li>It has no network, no secret, no storage and no cache, so it can't call your database or another service.</li>
        <li>
          It can start anew at any time, and several matches can share it. Keep everything in <code>state</code>, and nothing in a variable outside the function.
        </li>
        <li>The question has no ID, name or look of a player. A move can still hold what a player typed.</li>
      </ul>
      <h3 id="module-on">Turn it on</h3>
      <p>
        It's off until the owner of the copy turns it on. It needs Cloudflare's Workers Paid plan and a line in the settings of the copy:
      </p>
      <ul className="points">
        <li>
          <b>A copy from the deploy button:</b> open <code>wrangler.jsonc</code> in your repo, take away the two slashes in front of <code>worker_loaders</code> and commit. If your file doesn't have the line, add it, because an update never changes that file:
        </li>
        <li>
          <b>A copy from the terminal:</b> add <code>"modules": true</code> to <code>install.json</code>, then run <code>bun run update</code>.
        </li>
      </ul>
      <Code what="wrangler.jsonc, for a copy from the button">{'"worker_loaders": [{ "binding": "LOADER" }],'}</Code>
      <p>
        Until then an upload gets <Err of="module_off" />, and your matches work as before.
      </p>
      <h3>Upload it</h3>
      <p>
        In your copy, open the app's Rooms page and find <b>Rules in this copy</b>. It shows once a room kind that's on has <code>referee</code> set to <code>rules</code>, and an owner or an admin of the studio can upload there. Or <Ref id="save-rules-module">send the file</Ref> from your computer:
      </p>
      <Code what="Your terminal">{`curl -X PUT ${APP}/v1/rules-module \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  --data-binary @rules.js`}</Code>
      <p>
        A coding agent can upload it too, if you connected it with “Manage everything”. It asks you first. Each app has one module, which judges every room kind with the referee <code>rules</code>, so a <a href="/docs/test-app">test app</a> needs its own.
      </p>
      <p>
        Keep the file in your repo. No page, call or agent gives the code back. The nightly backup and the <a href="/docs/your-data">file of your whole studio</a> do contain it.
      </p>
      <h3>New versions</h3>
      <ul className="points">
        <li>A match keeps the version it started with until it ends. A new upload, or removing the module, only changes matches that start later.</li>
        <li>While your app has a module, your webhook isn't asked about new matches. A match that started with the webhook keeps using it.</li>
        <li>
          After you <Ref id="remove-rules-module">remove the module</Ref>, new matches ask your webhook again. Without one, you get <Err of="rules_missing" />.
        </li>
      </ul>
      <h3 id="module-limits">The limits of a module</h3>
      <table>
        <thead>
          <tr>
            <th>For each question</th>
            <th>Module</th>
            <th>Your server</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <code>state</code>
            </td>
            <td>{kb(MODULE.bytes.state)}</td>
            <td>{kb(RULES.bytes.state)}</td>
          </tr>
          <tr>
            <td>What one player sees</td>
            <td>{kb(MODULE.bytes.view)}</td>
            <td>{kb(RULES.bytes.view)}</td>
          </tr>
          <tr>
            <td>The whole response</td>
            <td>
              {kb(MODULE.bytes.answer)}, not counting <code>state</code>
            </td>
            <td>
              {kb(RULES.bytes.answer)}, with <code>state</code>
            </td>
          </tr>
          <tr>
            <td>Time until we stop waiting</td>
            <td>{MODULE.seconds} seconds</td>
            <td>
              {RULES.seconds.usual} seconds, or {RULES.seconds.days} over days
            </td>
          </tr>
          <tr>
            <td>Computing time</td>
            <td>{MODULE.cpu / 1000} second</td>
            <td>Up to your host</td>
          </tr>
        </tbody>
      </table>
      <p>
        An app can upload {MODULE.a_day} new files a day. Sending the same file again doesn't count.
      </p>
      <h3>When a module fails</h3>
      <p>
        No clock of the match runs while a question is open, and the <a href="#fails">table below</a> works for a module too, with these differences:
      </p>
      <ul className="points">
        <li>We wait {MODULE.seconds} seconds, also in a match over days.</li>
        <li>An error that your function throws counts like a response with the wrong status.</li>
        <li>
          Instead of sending <code>room.check</code>, your copy checks that the module still loads. So a move that makes it throw is refused after {RULES.tries.move} tries, and the match goes on.
        </li>
        <li>
          If your copy can't run modules any more, because the setting is gone, new matches get <Err of="rules_missing" />. They don't switch to your webhook, which could have other rules.
        </li>
      </ul>
      <p>
        The Rooms page shows the last failure, and so does <Ref id="read-rules-module">GET /v1/rules-module</Ref> in <code>fault</code>: the time, and the field that was wrong or <code>threw</code>, <code>no_answer</code>, <code>too_large</code> or <code>not_json</code>. It never has the content, and a new version clears it.
      </p>
      <h3>What it costs</h3>
      <p>
        A module needs the Workers Paid plan, and Cloudflare bills what it uses. No spending limit of your copy counts that. <a href="/docs/cost#matches">What a match uses</a> has the prices from <a href="https://developers.cloudflare.com/dynamic-workers/pricing/">Cloudflare's price page for Dynamic Workers</a>, which we read on 28 December 2026.
      </p>

      <h2 id="fails">When your server is slow or down</h2>
      <p>
        No clock of the match runs while the room waits for your server, and the turn gets that time back. A slow server never costs a player their turn.
      </p>
      <table>
        <thead>
          <tr>
            <th>What happens</th>
            <th>What the room does</th>
          </tr>
        </thead>
        <tbody>
          {RULES_FAIL.map(([what, follows]) => (
            <tr key={what}>
              <td>
                <T>{what}</T>
              </td>
              <td>
                <T>{follows}</T>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        So a player can't save a lost match with a move that breaks your code, as long as your server still responds to <code>room.check</code>. If a move takes the whole server down and it stays down, the match waits and then ends for nobody. Catch errors in your handler, and return <code>no</code> for that move.
      </p>
      <p>
        To see what went wrong, <Ref id="list-webhooks">read your webhooks</Ref>: <code>rules_fault</code> has the time, the status and the field that was wrong. It never has the content.
      </p>

      <h2 id="mind">What to keep in mind</h2>
      <ul className="points">
        <li>
          <b>The same step can come twice,</b> after a timeout or a restart. Change nothing else while you judge one, and give prizes when you get <code>room.finished</code>.
        </li>
        <li>
          <b>Keep player IDs and names out of the state.</b> When a player is deleted, their moves and their view are deleted at once. We can't look into your state, so it stays until the match's record is deleted.
        </li>
        <li>
          <b>Keep the version of your rules in the state.</b> A match over days can still be running when you deploy new ones.
        </li>
        <li>
          <b>Shuffle and roll on your server.</b> Use a random generator made for secrets, as the example does.
        </li>
        <li>
          <b>With your own server, every move goes to it, wherever that is.</b> Think of that for your privacy notice if it's outside the EU.
        </li>
        <li>
          <b>A new address can take a minute</b> to reach the matches that are already running.
        </li>
      </ul>

      <Ending
        cost={[
          <>
            Each move is one call to your server, or to your <a href="#module">module</a>. No limit of your copy counts what your host or Cloudflare bills for it.
          </>,
          <>
            The time your copy waits for a response counts as running time on Cloudflare. <a href="/docs/cost#matches">What a match uses</a>
          </>,
          <>
            A match has up to {count(ROOMS.lines)} messages. A live one takes up to {ROOMS.life.usual} hours. One over days ends {ROOMS.life.days / 24} days after the last move, or after {ROOMS.life.most / 24} days at the latest.
          </>,
        ]}
        cannot={CANNOT.match_rules.map((line) => (
          <T key={line}>{line}</T>
        ))}
      />
    </>
  ),
};
