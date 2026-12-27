import type { z } from "zod";
import { needLine, noticeOf } from "../worker/consent";
import { CUP_DAYS } from "../worker/end-dates";
import { CANNOT } from "../worker/guide";
import { ROOMS, TOURNAMENTS } from "../worker/numbers";
import { APP } from "../worker/reference";
import * as s from "../worker/schemas";
import { tournamentLines } from "../worker/tournament-lines";
import { Check, Err, ForAdults, Ref, Stores, count, fields } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/* Tournaments. test/tournaments-docs.test.ts plays the example of this page, from the setup to the prize. */

/** What the example saves. */
export const CUP_SETUP = {
  currencies: [{ key: "gold", title: "Gold" }],
  tournaments: [
    {
      key: "friday-cup",
      title: "Friday cup",
      kind: "knockout",
      starts: "2027-01-01T19:00:00Z",
      repeats: "week",
      sign_up_minutes: 1440,
      public: true,
      prizes: [
        { to: 1, gives: [{ currency: "gold", amount: 500 }] },
        { to: 2, gives: [{ currency: "gold", amount: 200 }] },
      ],
    },
  ],
} satisfies z.input<typeof s.setup>;
const SPRINT_SETUP = {
  boards: [{ key: "race", title: "Race", mode: "best" }],
  tournaments: [{ key: "sprint", title: "Weekend sprint", kind: "score", board: "race", starts: "2027-01-02T00:00:00Z", repeats: "week", sign_up_minutes: 1440, lasts_minutes: 2880, late: true }],
} satisfies z.input<typeof s.setup>;

export const OPEN_CUP = `const headers = { Authorization: \`Bearer \${process.env.SCOREROOST_KEY}\` };

// The id of the one that takes sign-ups, or undefined while none does.
async function openCup(key) {
  const res = await fetch("${APP}/v1/tournaments", { headers });
  const { tournaments, message } = await res.json();
  if (!res.ok) throw new Error(message);
  const found = tournaments.find((one) => one.tournament === key);
  return found?.editions.find((one) => one.state === "open")?.id;
}
`;

const [SCORE, KNOCKOUT, SWISS] = s.tournament.options;

export const tournaments: Page = {
  path: "/docs/tournaments",
  nav: "Tournaments",
  title: "Tournaments with brackets and prizes | ScoreRoost docs",
  description: "Add tournaments to your game: sign-up, a knockout bracket, Swiss rounds or a score contest, and prizes in your own currency. With code to copy.",
  body: (
    <>
      <h1>Run tournaments in your game</h1>
      <p>
        Players sign up, play at a set time, and the best ones win prizes from your game. You say when it starts and who may enter. ScoreRoost opens the sign-up, pairs the players, runs the rounds and pays the prizes, once or every day or week.
      </p>
      <Json what="In the body of POST /v1/setup">{CUP_SETUP}</Json>
      <p>
        That's a bracket every Friday at 19:00 UTC, with sign-up from the day before. An app without a tournament has none of this, so there's nothing to turn off. We've never tried tournaments on Cloudflare's real network, so play a whole one in a <a href="#test">test app</a> before your players do.
      </p>
      <ForAdults of="tournaments" />

      <h2 id="money">Never for money</h2>
      <p>
        Don't use this for contests where players pay to enter, or can win money or something worth money. That can be gambling, or a prize contest with its own rules, and it depends on the country.
      </p>
      <p>
        ScoreRoost refuses an entry fee in a currency that players can buy with <a href="/docs/purchases">purchases</a>. It can't know what you sell somewhere else, so don't sell this currency there either. Prizes are fixed amounts, and never made up of the fees.
      </p>
      <Stores of="tournaments" />

      <h2 id="kinds">Choose how it's played</h2>
      <ul className="points">
        <li>
          <code>knockout</code>: a bracket. Whoever loses a match is out. If the number of players doesn't fill the bracket, the best ones have no opponent in round 1.
        </li>
        <li>
          <code>swiss</code>: everyone plays every round, against someone with about as many points. A win gives 2 points and a draw 1.
        </li>
        <li>
          <code>score</code>: everyone plays at the same time, and the best score on one of your <a href="/docs/boards">boards</a> wins, or all scores together.
        </li>
      </ul>
      <p>A weekend contest by score looks like this, and needs no matches:</p>
      <Json what="In the body of POST /v1/setup">{SPRINT_SETUP}</Json>
      <p>
        The board can't take scores from a game that nobody checks, because the scores lead to prizes. If your game has no server, read <a href="/docs/fair-play">how to keep scores fair</a> first.
      </p>
      <Check />

      <h2 id="example">A whole example</h2>
      <p>This runs the bracket from the top of this page, with your server for the sign-up and the results, and a web page that shows it.</p>
      <ol className="steps">
        <li>
          <p>
            Open Tournaments in your app and make one, or send the setup to <Ref id="save-setup">POST /v1/setup</Ref>. It takes an owner or an admin of the studio.
          </p>
        </li>
        <li>
          <p>
            Find the one that takes sign-ups. It shows up when its sign-up opens. Each time a tournament runs has an <code>id</code> of its own, and <Ref id="list-tournaments">the list</Ref> has them all.
          </p>
        </li>
      </ol>
      <Code what="Your server, in JavaScript">{OPEN_CUP}</Code>
      <p>
        Then sign players up with <code>enterFor</code>. When a round starts, your server gets the <a href="/docs/webhooks">webhook</a> <code>tournament.round</code> with its matches. Call <code>startMatches</code> from your webhook handler, and <code>sendGame</code> after each game. <code>startGame</code> is yours: it lets the two players play.
      </p>
      <Code what="Your server, in JavaScript, for sign-up and results">{sample("tournaments", 2)}</Code>
      <p>
        Now show it. Create a <a href="/docs/no-server">public key</a> with the address of your website, and put this in your page. It reads the tournament once a minute. It only works for one with <code>public</code>, and players whom you hid are left out:
      </p>
      <Code what="Your page">{tournamentLines(APP, "PUBLIC_KEY", "friday-cup")}</Code>
      <p>When the final is over and the break after it has passed, both prizes are in the players' balances. Nobody has to press anything.</p>

      <h2 id="enter">Let players sign up in the game</h2>
      <p>
        <T>{needLine("tournaments")}</T>
      </p>
      <p>
        Set <code>from</code> to <code>signed_in</code>. Players who <a href="/docs/sign-in">signed in</a> can then enter without your server. A guest can't, because a new guest costs nothing. Put these lines under the code of <a href="/docs/no-server">a game without a server</a>. They use its <code>call</code> and <code>state</code>:
      </p>
      <Code what="Your game, in JavaScript">{sample("tournaments", 0)}</Code>
      <ul className="points">
        <li>
          <Ref id="guest-join-tournament">Signing up</Ref> twice is fine and costs the fee once. When it fails, you get a reason such as <Err of="tournament_full" />, <Err of="cannot_join" /> or <Err of="not_enough" />.
        </li>
        <li>
          Before the start, a player can <Ref id="guest-leave-tournament">leave</Ref> and gets the fee back. A player can sign up {TOURNAMENTS.joins} times for the same one. After the start, leaving loses their match, and the fee is gone.
        </li>
        <li>
          <code>me.match</code> is the player's open match, with the opponent and the time it ends. With <code>ready_minutes</code>, call <code>sayHere</code> <Ref id="guest-ready">in time</Ref>, or the player loses.
        </li>
        <li>
          <a href="/docs/messages">Messages in the game</a> can tell players when it starts, who they meet and what they won. Without a text of yours, nothing is sent.
        </li>
      </ul>

      <h2 id="results">Get the results in</h2>
      <p>
        Only your server says who won. What a game says never counts. There are two ways:
      </p>
      <ul className="points">
        <li>
          Your server <Ref id="tournament-result">sends each game</Ref>, as in the example above. It can also say that a player gives up with <code>forfeit</code>, or that players came with <code>here</code>.
        </li>
        <li>
          Players meet in a <a href="/docs/rooms">live room</a>. Set <code>room</code> to a room kind for 2 players with <code>referee</code> set to <code>server</code> or <code>rules</code>. Your server decides each room, at the end or <a href="/docs/match-rules">move by move</a>, and the result reaches the bracket by itself.
        </li>
      </ul>
      <p>For rooms, the game joins with the match, and nobody has to make the room:</p>
      <Code what="Your game, in JavaScript, with rooms">{sample("tournaments", 1)}</Code>
      <h3 id="late">When a round runs out of time</h3>
      <p>
        More games won decide. If that's equal, the player who was there wins. If both were, the match is a draw in Swiss rounds, and in a bracket the player with the better seed goes on. If no game was played and nobody said they were there, both are out of a bracket, and in Swiss rounds neither gets points. So send <code>here</code> or a result for each match, also when a game breaks.
      </p>
      <p>
        With <code>room</code>, a game starts once both players are in the room. If only one of them is there at the end, that player counts as the one who was there, whatever the other one said before.
      </p>
      <h3 id="fix">Correct a result</h3>
      <p>
        Send <code>fix</code> with the winner before the break after the round is over, or let an owner or an admin do it on the match's page in your copy, where they pick a reason. With <code>break_minutes</code> set to 0, a round that ended can't be corrected. Later you get <Err of="too_late_to_fix" />.
      </p>

      <h2 id="settings">Settings</h2>
      <p>
        These are for a bracket and for Swiss rounds. A tournament by score has them too, except <code>seed_by</code>, <code>best_of</code>, <code>ready_minutes</code>, <code>round_minutes</code>, <code>break_minutes</code> and <code>room</code>.
      </p>
      {fields(KNOCKOUT, "tournaments")}
      <h3>Only for a tournament by score</h3>
      {fields(SCORE.pick({ board: true, counts: true, lasts_minutes: true, late: true }), "tournaments")}
      <h3>Only for Swiss rounds</h3>
      {fields(SWISS.pick({ rounds: true }), "tournaments")}
      <ul className="points">
        <li>The start goes by UTC. Where the clocks change in summer, a weekly tournament starts an hour earlier or later for your players.</li>
        <li>Once someone has signed up, that one keeps its settings. A change counts from the next one on.</li>
        <li>Everyone who shares a place gets its prize. Both players who lose in the semifinals are in place 3.</li>
        <li>With fewer players than <code>least</code> at the start, it's cancelled, and the fees go back.</li>
        <li>You can't delete a tournament, only turn it off. One that is open or running still goes on to its end.</li>
      </ul>

      <h2 id="stop">Cancel one, or take a player out</h2>
      <p>
        <Ref id="cancel-tournament">Cancel it</Ref> from your server or on its page in your copy. Nobody gets a prize, and everyone gets the fee back, up to the <code>most</code> that the currency lets a player hold. <Ref id="remove-tournament-player">Taking a player out</Ref> before the start gives the fee back. After the start they lose their match, and it doesn't.
      </p>
      <p>
        In a bracket or in Swiss rounds, a player you take out after the start keeps the place they reached and its prize, also right after the final. To stop the prize, hide the player, or <Ref id="tournament-result">correct the result</Ref> with <code>fix</code> before the break is over.
      </p>
      <p>
        In a tournament by score they also lose their score and the prize, and the others move up. <Ref id="remove-entry">Taking a score off its board</Ref> doesn't do that. Hiding the player stops the prize, but they keep their place. A player you took out can't sign up for the same one again. Only your server can bring them back, while the sign-up is open.
      </p>
      <p>
        An app can't be marked as made for children while a tournament is open or running. Turn the tournament off, and cancel what is left.
      </p>

      <h2 id="test">Try it in a test app</h2>
      <p>
        A <a href="/docs/test-app">test app</a> has a clock that you can move. Sign up a few made-up players, then move it to the start and past each round. The rounds, the prizes and the webhooks follow it. <a href="/docs/rooms">Rooms</a> go by the real clock even there.
      </p>

      <h2 id="tell">What to tell your players</h2>
      <p>Next to the button that signs a player up, show the fee and say who sees their name. Then copy this into your privacy notice:</p>
      <Code what="Your privacy notice" prose>{noticeOf(["tournaments"]).join("\n")}</Code>
      <p>
        <Ref id="get-player">The player's data</Ref> has the tournaments they were in. When a player is deleted, they leave each one, and an opponent who was waiting for them wins.
      </p>

      <h2 id="cost">Calls and limits</h2>
      <ul className="points">
        <li>
          A bracket with 64 players, a fee and prizes for 4 places writes about 750 rows to the database. With rooms, each game adds about {ROOMS.booked_cup}. That's from reading our code, and not a measurement on Cloudflare.
        </li>
        <li>
          Reading costs more. When 64 players ask every 15 seconds for an hour, that's 15,360 calls. <code>watchCup</code> above asks less often, so use it and stop it when the player leaves the screen.
        </li>
        <li>
          Sign-ups have their own share of your <a href="/docs/limits#day">spending limits</a>. When it's used up, players get <Err of="share_used" /> and scores still count. If the app's limit for the day is reached, a round waits. A tournament that can't start within {TOURNAMENTS.too_late} minutes is cancelled.
        </li>
        <li>
          An app can have {TOURNAMENTS.set_up} tournaments. One can hold {count(TOURNAMENTS.players.score)} players by score, and {TOURNAMENTS.players.matches} in a bracket or in Swiss rounds.
        </li>
        <li>Everything about one is deleted {CUP_DAYS} days after its end.</li>
      </ul>

      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {CANNOT.tournaments.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>
    </>
  ),
};
