import { inWords } from "../worker/app-object/board";
import type { z } from "zod";
import { needLine } from "../worker/consent";
import { CANNOT, OWN_LOGIN } from "../worker/guide";
import { MATCHMAKING, ROOMS } from "../worker/numbers";
import { APP, EXAMPLE_BOARDS, EXAMPLE_SETUP, ON_WEBSITE, settingsOf } from "../worker/reference";
import type * as schemas from "../worker/schemas";
import { Check, Err, ForAdults, Ref, Rule, count } from "./features";
import { AGENTS } from "./guides";
import { Code, Json, type Page, T, sample } from "./layout";
import { Untried } from "./market/untried";
import { FREE_MATCHES, ROOMS_PLAYER } from "./rooms";

/*
 * Guides that start from a job: a coding agent, streaks across time zones, an app that already has Firebase or Supabase, and a multiplayer game for the web.
 * scripts/site.tsx adds them beside those of guides.tsx. test/how-to.test.ts runs the SQL against the engine, and both functions against the API.
 * test/how-to-multiplayer.test.ts plays the whole game of the last one.
 */

/* ---- A coding agent ---- */

/** The commands have the address of a copy. On the website there is none, so they stand in the docs of a copy only. */
const Connect = () =>
  ON_WEBSITE ? (
    <p>
      The commands have your copy's address in them, so they're in your copy. Open <code>/docs/mcp</code> there and pick Claude Code or Cursor.
    </p>
  ) : (
    <>
      {AGENTS.filter(({ id }) => id === "claude-code" || id === "cursor").map(({ id, name, steps }) => (
        <section key={id} aria-labelledby={id}>
          <h3 id={id}>{name}</h3>
          {steps.map(([about, text]) => (
            <div className="step" key={about}>
              <p>
                <T>{about}</T>
              </p>
              <Code what={name}>{text}</Code>
            </div>
          ))}
        </section>
      ))}
    </>
  );

const agent: Page = {
  path: "/docs/claude-code-cursor",
  nav: "Claude Code and Cursor",
  title: "Leaderboard with Claude Code or Cursor | ScoreRoost docs",
  description: "Ask Claude Code or Cursor for a leaderboard. It connects to your own copy over MCP, shows each board in plain words and writes the server code.",
  body: (
    <>
      <h1>Add a leaderboard with Claude Code or Cursor</h1>
      <p>Your copy of ScoreRoost has its own MCP server. Connect Claude Code or Cursor to it and ask for a leaderboard. The agent sets up the board and writes the code in your game.</p>

      <h2 id="need">What you need</h2>
      <ul className="points">
        <li>
          <a href="/docs/your-own-copy">Your own copy</a> of ScoreRoost, in your Cloudflare account.
        </li>
        <li>Your game's code, open in Claude Code or Cursor.</li>
        <li>
          A server or one cloud function that sends the scores. No server? Read <a href="#no-server">the last part</a> first.
        </li>
      </ul>

      <h2 id="connect">Connect your agent</h2>
      <Connect />
      <p>Your browser opens. Sign in to your copy, pick the studio your game belongs to and choose “Set up and read”. With “Only read” the agent can't create anything. <a href="/docs/mcp#permissions">“Manage everything”</a> adds settings and spending limits, and you don't need it here.</p>

      <h2 id="ask">Ask for the leaderboard</h2>
      <Code what="Your agent">{"Add a leaderboard to my game with\nScoreRoost. Show me each board\nbefore you save it."}</Code>
      <p>The MCP server tells the agent to look at what your copy already has and to read its guide. The guide takes it through these steps:</p>
      <ol className="steps">
        <li>
          <p>It reads your code to find where your server knows a result is final, and asks what the game should have.</p>
        </li>
        <li>
          <p>It creates the app and does a dry run of each board. Nothing is saved yet, and you get the board's rules in plain words:</p>
          <Rule>{inWords(settingsOf(EXAMPLE_BOARDS[0]!))}</Rule>
          <p>Read that before you say yes. The first score on a board locks its rules.</p>
        </li>
        <li>
          <p>It saves the board and creates a test app, so that your tries don't touch the real one.</p>
        </li>
        <li>
          <p>It makes a secret key for the test app on your machine. Your copy gets only the first 12 characters and a hash of it.</p>
        </li>
        <li>
          <p>It writes the server code that sends each result.</p>
        </li>
        <li>
          <p>After a round against the test app, it reads the events to see what counted.</p>
        </li>
        <li>
          <p>It makes a second key, for the real app. Put that one on your live server, or your players' scores stay in the test app.</p>
        </li>
      </ol>
      <p>The call that it writes into your server looks like this one, for a daily board.</p>
      <Code what="Your server, in JavaScript">{sample("events", 0)}</Code>

      <h2 id="check">Check what it built</h2>
      <p>
        Play a round yourself, then open the Events page of your app. It shows what counted, and why something was refused. You can also ask the agent:
      </p>
      <ul className="points">
        <li>“Why was my last score refused?”</li>
        <li>“Show me the top of the board.”</li>
        <li>“Add an all-time board next to it.”</li>
        <li>
          “Add a streak for players who finish a puzzle each day.” <a href="/docs/streaks">Streaks</a> explains the settings it will show you.
        </li>
      </ul>

      <h2 id="cant">What the agent can't do</h2>
      <ul className="points">
        <li>No tool sends a score, runs an import, or deletes a player, an app or an account.</li>
        <li>The tools never show it a player's id or name, or a secret key.</li>
        <li>With “Set up and read” it can read your spending limits but not change them.</li>
        <li>Whatever it reads also goes to the AI service behind it.</li>
        <li>An agent that runs commands on your machine could open the file with your key. The key script only keeps the key out of the chat.</li>
      </ul>
      <p>
        <a href="/docs/mcp#tools">Every MCP tool</a> is listed with what it does.
      </p>

      <h2 id="no-server">A game without a server</h2>
      <p>
        The agent can create a public key for your game and turn on <code>unchecked</code> for a board. Anyone who takes that key out of your game can send fake scores, so the guide tells the agent to ask you first. See{" "}
        <a href="/docs/no-server">scores without a server</a>.
      </p>
    </>
  ),
};

/* ---- Streaks in SQL ---- */

export const PLAYS_TABLE = `CREATE TABLE plays (
  player     TEXT NOT NULL,
  played_at  TEXT NOT NULL,    -- UTC, such as 2027-03-26T22:30:00Z
  utc_offset INTEGER NOT NULL  -- the player's, in minutes, at that time
);
CREATE INDEX plays_of ON plays (player, played_at);`;

export const STREAK_QUERY = `WITH days AS (
  SELECT DISTINCT date(played_at, utc_offset || ' minutes') AS day
  FROM plays
  WHERE player = ?1
),
runs AS (
  SELECT day, julianday(day) - ROW_NUMBER() OVER (ORDER BY day) AS run
  FROM days
)
SELECT COUNT(*) AS streak, MAX(day) AS last_day
FROM runs
GROUP BY run
HAVING MAX(day) >= date(?2, ?3 || ' minutes', '-1 day')
ORDER BY last_day DESC
LIMIT 1;`;

const time: Page = {
  path: "/docs/streaks-time-zones",
  nav: "Streaks and time zones",
  title: "Streaks and time zones, with the SQL | ScoreRoost docs",
  description: "Count daily streaks across time zones and clock changes: a table, one SQLite query, and the cases that the query gets wrong.",
  body: (
    <>
      <h1>Streaks and time zones, with the SQL</h1>
      <p>A streak counts days in a row on the player's own calendar. So you need the date where they were, each time they played. Here's a query that does that, the cases it misses, and the same streak in ScoreRoost.</p>

      <h2 id="table">Save the offset with each play</h2>
      <p>
        Store the time in UTC, and beside it the player's offset from UTC at that time, in minutes. A browser gives it as <code>-new Date().getTimezoneOffset()</code>, with the minus. Berlin is <code>60</code> in winter and <code>120</code> in summer.
      </p>
      <Code what="The table, in SQL">{PLAYS_TABLE}</Code>

      <h2 id="query">Count the streak in SQL</h2>
      <p>This is SQLite, which Cloudflare D1 runs. Other databases write the date functions differently.</p>
      <Code what="The query, in SQL">{STREAK_QUERY}</Code>
      <p>
        <code>?1</code> is the player, <code>?2</code> is the time now in UTC and <code>?3</code> is their offset now.
      </p>
      <ul className="points">
        <li>
          <code>days</code> turns each play into a date and keeps each date once. A retry, or a second game that day, changes nothing.
        </li>
        <li>
          <code>runs</code> numbers the dates. For dates in a row, the date minus its number is the same, so each streak becomes one group.
        </li>
        <li>
          <code>HAVING</code> keeps a streak that reached yesterday or today. No row means the streak is 0.
        </li>
      </ul>

      <h2 id="one-zone">One time zone per player isn't enough</h2>
      <p>It's tempting to keep one offset on the player and use it for every old row. Take a player in Berlin who plays at 23:30 on the four nights around 28 March 2027, when the clocks go forward:</p>
      <ul className="points">
        <li>Friday the 26th and Saturday the 27th, at offset 60.</li>
        <li>Sunday the 28th and Monday the 29th, at offset 120.</li>
      </ul>
      <p>
        With the offset of each row, that's a streak of 4. With today's 120 on every row, Friday's play moves to Saturday and Saturday's moves to Sunday. Sunday now has two plays, Friday has none, and the query says 3.
      </p>

      <h2 id="misses">What the query misses</h2>
      <ul className="points">
        <li>A flight that skips a date. Fly overnight from Honolulu to Auckland and one date never happens for you, so the streak ends.</li>
        <li>Freezes and days off. One missed day ends the streak here. With freezes you have to go through the dates one by one.</li>
        <li>
          Night owls. To count a puzzle finished at 1 a.m. for the day before, use <code>(utc_offset - 120)</code> in <code>days</code> and <code>(?3 - 120)</code> in <code>HAVING</code>. Keep the parentheses. Without them SQLite runs{" "}
          <code>||</code> before the minus, and the query finds no date.
        </li>
        <li>A changed clock. The offset comes from the player's device, so they can change it and move a play to another day.</li>
        <li>Old rows. A row dated last month counts as soon as you insert it, and can join two streaks into one.</li>
        <li>Reminders. The query runs when you ask it. To warn a player before midnight, you need a job on a timer.</li>
        <li>Long histories. Each read goes through every date the player has played.</li>
      </ul>

      <h2 id="scoreroost">The same streak in ScoreRoost</h2>
      <p>In your copy you set up a streak once, then send an action each time the player does the thing that counts.</p>
      <Json what="In the body of POST /v1/setup">{{ streaks: EXAMPLE_SETUP.streaks }}</Json>
      <Check />
      <Code what="Your server, in JavaScript">{sample("streaks", 0)}</Code>
      <p>
        ScoreRoost works out the player's date from <code>utc_offset</code>, as the query does, and returns the streak in the response. Freezes, <code>days_off</code> and <code>day_starts</code> are settings. An event older than 7 days, or more than 5 minutes ahead,
        is refused. You get a <code>streak.at_risk</code> webhook before a streak ends if you set <code>warn_before</code>. <a href="/docs/streaks">Streaks</a> has every setting.
      </p>

      <h2 id="also-missed">What ScoreRoost misses too</h2>
      <ul className="points">
        <li>
          A skipped date is a missed day here too. A freeze covers it if the player has one. Otherwise your server can <a href="/docs/streaks#repair">restore the streak</a> with one call.
        </li>
        <li>The offset is whatever your server or your game sends.</li>
        <li>
          It doesn't remember a player's time zone from one call to the next. An event or a read without <code>utc_offset</code> counts days in UTC.
        </li>
        <li>
          The warning is timed by the offset of the last day that counted, so after a clock change or a flight it can come early or late. With <code>warn_before</code>, your copy stores when the player's day ends, until the streak ends.
        </li>
      </ul>
    </>
  ),
};

/* ---- Firebase and Supabase ---- */

/** What the page sets up: one action for a streak, XP, an achievement and a league. */
export const LESSONS = {
  streaks: [{ key: "lesson-days", title: "Days in a row", on: "lesson_done", freezes: { start: 1, max: 2, earn_every: 7 } }],
  currencies: [{ key: "xp", title: "XP", levels: { first: 100 }, earn: [{ on: "lesson_done", each: 10 }] }],
  goals: [{ key: "ten-lessons", title: "10 lessons", steps: [{ on: "lesson_done", count: 10 }] }],
  leagues: [{ key: "weekly", title: "Weekly league", on: "lesson_done", tiers: ["Bronze", "Silver", "Gold"] }],
};

/** The finish time comes from the developer's own data. As it stands it finds nothing, so a function that was only pasted counts nothing. */
const FINISHED_AT = (where: string) => `/** Write this: when this user finished this attempt, from your own ${where}. Null if they didn't. */
async function finishedAt(user, attempt) {
  return null;
}`;

/** The request that both functions send. `key` and `player` are the code that each platform has for them. */
const send = (key: string, player: string) => `const res = await fetch("${APP}/v1/events", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + ${key},
        "Content-Type": "application/json",
        "Idempotency-Key": "lesson:" + attempt, // The same attempt counts once.
      },
      body: JSON.stringify({
        player: ${player},
        occurred_at: new Date(finished).toISOString(),
        utc_offset, // Minutes from UTC where the user is.
        actions: [{ name: "lesson_done" }],
      }),
    });`;

export const SUPABASE = `import { withSupabase } from "npm:@supabase/server@^1";

${FINISHED_AT("tables")}

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    const { attempt, utc_offset } = await req.json();
    const finished = attempt && (await finishedAt(ctx.userClaims.id, attempt));
    if (!finished) return Response.json({ error: "no_attempt" }, { status: 400 });
    ${send('Deno.env.get("SCOREROOST_KEY")', "ctx.userClaims.id")}
    return Response.json(await res.json(), { status: res.status });
  }),
};`;

export const FIREBASE = `import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";

const key = defineSecret("SCOREROOST_KEY");

${FINISHED_AT("data")}

export const lessonDone = onCall({ secrets: [key] }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const { attempt, utc_offset } = request.data;
  const finished = attempt && (await finishedAt(request.auth.uid, attempt));
  if (!finished) throw new HttpsError("invalid-argument", "No finished attempt.");
  ${send("key.value()", "request.auth.uid").replaceAll("\n    ", "\n  ")}
  if (!res.ok) throw new HttpsError("internal", "The lesson was not counted.");
  return res.json();
});`;

/** For the place where the app deletes an account. */
export const DELETE_PLAYER = `const when = encodeURIComponent(new Date().toISOString());
const res = await fetch("${APP}/v1/players/" + encodeURIComponent(user.id) + "?occurred_at=" + when, {
  method: "DELETE",
  headers: { Authorization: \`Bearer \${process.env.SCOREROOST_FULL_KEY}\` },
});
// Stop here and try again later, so that the account never goes while the player stays.
if (!res.ok) throw new Error("The player was not deleted: " + res.status);`;

const backends: Page = {
  path: "/docs/firebase-supabase",
  nav: "Firebase and Supabase",
  title: "Add gamification with Firebase or Supabase | ScoreRoost docs",
  description: "Add streaks, XP, achievements and weekly leagues to a Firebase or Supabase app. One function sends one event, and you keep your sign-in.",
  body: (
    <>
      <h1>Add gamification to your Firebase or Supabase app</h1>
      <p>Keep your sign-in and your database where they are. ScoreRoost runs in your own Cloudflare account and counts streaks, XP, achievements and leagues. One function of yours tells it what a user did.</p>

      <h2 id="need">What you need</h2>
      <ul className="points">
        <li>
          <a href="/docs/your-own-copy">Your own copy</a> of ScoreRoost.
        </li>
        <li>
          A Supabase Edge Function or a Cloud Function for Firebase. Firebase deploys functions only on its Blaze plan (<a href="https://firebase.google.com/docs/functions/get-started">their docs</a>, read in December 2026).
        </li>
        <li>
          A <a href="/docs#keys">secret key for sending</a>, saved as a secret of your function under the name <code>SCOREROOST_KEY</code>. Never put it in your app.
        </li>
      </ul>

      <h2 id="set-up">Decide what your app counts</h2>
      <p>Say a user finishes a lesson. This setup lets that one action keep a streak, earn XP, count toward an achievement and place the user in a weekly league. Name the action after what your app does.</p>
      <Json what="In the body of POST /v1/setup">{LESSONS}</Json>
      <Check />

      <h2 id="send">Send the event from your function</h2>
      <p>Your function knows who is signed in. Take the user's ID from there, never from what the app sends.</p>
      <h3 id="supabase">Supabase</h3>
      <p>
        <code>withSupabase</code> checks the sign-in and gives your function the user. Save the key with <code>supabase secrets set</code>.
      </p>
      <Code what="Your server, in a Supabase Edge Function">{SUPABASE}</Code>
      <h3 id="firebase">Firebase</h3>
      <p>
        <code>request.auth</code> is the signed-in user. Save the key with <code>firebase functions:secrets:set SCOREROOST_KEY</code>.
      </p>
      <Code what="Your server, in a Cloud Function for Firebase">{FIREBASE}</Code>
      <p>
        Write <code>finishedAt</code> first. It looks up the attempt and returns its finish time, as a date or an ISO 8601 string. Then call the function when a lesson ends. <code>attempt</code> is the id of that one finished attempt in your own data, so a second go at
        the same lesson needs a new one. A retry counts once. A call for an attempt that finished more than 7 days ago is refused.
      </p>
      <Code what="Your web page, with Supabase">{`const { data, error } = await supabase.functions.invoke("lesson-done", {
  body: { attempt: finished.id, utc_offset: -new Date().getTimezoneOffset() },
});
// With an error, the lesson may not have counted. Try again later with the same id.`}</Code>
      <Code what="Your web page, with Firebase">{`const lessonDone = httpsCallable(getFunctions(), "lessonDone");
const { data } = await lessonDone({ attempt: finished.id, utc_offset: -new Date().getTimezoneOffset() });`}</Code>

      <h2 id="show">Show the progress in your app</h2>
      <p>
        The response shows the new streak, the XP, the league and any achievement that this lesson completed, so your app can show them right away. A retry of the same attempt returns only <code>{'{ "duplicate": true }'}</code>.
      </p>
      <p>
        To show it later, <Ref id="get-progress">read the player's progress</Ref> from your server with a key for reading, give your app a <a href="/docs/player-tokens">player token</a>, or <a href="/docs/embed#progress">embed the progress page</a>.
      </p>

      <h2 id="ids">Send the right ID</h2>
      <p>
        Send the Supabase user ID or the Firebase <code>uid</code>. A player ID is up to 128 letters, numbers and <code>_ . : | -</code>, so a UID that you made yourself has to fit too.
      </p>
      <ul className="points">
        {OWN_LOGIN.never.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>

      <h2 id="delete">Delete the player with the account</h2>
      <p>
        When a user deletes their account, delete the player too, and do that first. This call needs a full key. Save it as <code>SCOREROOST_FULL_KEY</code>, only where your app deletes accounts.
      </p>
      <Code what="Your server, in JavaScript">{DELETE_PLAYER}</Code>
      <p>
        Your privacy notice should say that your app sends a user ID and what the user did to your copy on Cloudflare. <a href="/docs/privacy">Privacy</a> lists what each feature needs from players.
      </p>

      <h2 id="not">What it doesn't do</h2>
      <ul className="points">
        <li>It doesn't read your Firestore or your Postgres tables. It knows what your function sends.</li>
        <li>It doesn't check a Firebase or Supabase sign-in. Your function does that.</li>
        <li>
          It sends no emails about progress. You get <a href="/docs/webhooks">webhooks</a> for a level or an achievement, and you send the email. The app can also put a text into <a href="/docs/messages">an inbox in your game</a>, or send it as a <a href="/docs/push">push</a> to players who agreed. Push can use the Firebase project that you have. For a streak at risk, set <code>warn_before</code> on the <a href="/docs/streaks">streak</a> first.
        </li>
        <li>
          Progress that your users already have doesn't appear by itself. <Ref id="import-progress">Import it</Ref> once.
        </li>
        <li>ScoreRoost isn't made by or affiliated with Google or Supabase.</li>
      </ul>
      <p>
        Want one leaderboard for all your users beside the league? <a href="/docs/boards">Create a board</a> and send a score with the same event.
      </p>
    </>
  ),
};

/* ---- A multiplayer web game ---- */

const HANDS_KIND = { key: "duel", title: "Rock paper scissors", seats: { least: 2, most: 2 }, moves: "together", round_seconds: 30, rounds: 5, away_seconds: 60, referee: "agree" } satisfies z.input<typeof schemas.roomKind>;
export const HANDS_SETUP = { rooms: [HANDS_KIND] } satisfies z.input<typeof schemas.setup>;
/** The same game with strangers, and with a round a day. */
export const HANDS_STRANGERS = { rooms: [{ ...HANDS_KIND, matchmaking: { wait_seconds: 60 } }] } satisfies z.input<typeof schemas.setup>;
export const HANDS_DAYS = { rooms: [{ ...HANDS_KIND, round_seconds: 86_400, away_seconds: null }] } satisfies z.input<typeof schemas.setup>;

const HANDS_RULES = `const at = (id) => document.getElementById(id);
const BEATS = { rock: "scissors", paper: "rock", scissors: "paper" };
const HANDS = Object.keys(BEATS);
const names = []; // The name in each seat.
let phase = "none"; // none, open, running, over or ended
let me; // My seat, 0 or 1.
let round = 0;
let rounds = 0;
let begins = 0; // When this round takes moves, by this device's clock.
let picked = false; // Whether I moved in this round.
let points = [0, 0];

// The seat that gets the point, or undefined. No hand loses to any hand.
function winner([first, second]) {
  if (first === second) return;
  return second === "nothing" || BEATS[first] === second ? 0 : 1;
}

const canPick = () => phase === "running" && round > 0 && !picked && Date.now() >= begins;

function pick(hand) {
  if (!canPick()) return;
  picked = true;
  sendMove({ hand });
  draw("You picked " + hand + ".");
}

function roundLine() {
  if (!round || phase === "none" || phase === "open") return "";
  const score = "You " + points[me] + ", " + names[1 - me] + " " + points[1 - me] + ".";
  if (phase !== "running") return score;
  return "Round " + round + " of " + rounds + ". " + score + " " + (picked ? "Waiting for " + names[1 - me] + "." : canPick() ? "Pick one." : "Get ready.");
}

function draw(text) {
  if (text !== undefined) at("say").textContent = text; // Set it as text, never as HTML.
  at("round").textContent = roundLine();
  at("lobby").hidden = phase !== "none" && phase !== "ended";
  at("start").hidden = phase !== "open";
  at("hands").hidden = phase !== "running";
  for (const hand of HANDS) at(hand).disabled = !canPick();
  at("again").hidden = phase !== "ended";
  at("leave").hidden = phase === "none";
}

function report() {
  sendResult([0, 1].map((seat) => ({ seat, place: points[seat] >= points[1 - seat] ? 1 : 2, score: points[seat] })));
}

function ending({ why, result }) {
  if (why === "disputed") return "The two games didn't agree, so this match doesn't count.";
  const place = (seat) => result?.find((one) => one.seat === seat)?.place;
  if (!place(me)) return "The match ended without a winner.";
  if (why === "walkover") return place(me) === 1 ? "The other player left. You win." : "You were gone too long.";
  if (place(0) === place(1)) return "It's a tie.";
  return place(me) === 1 ? "You win." : "You lose.";
}

// Every message of the room comes here, in the same order for both players.
function hear(message) {
  const { type, seat } = message;
  switch (type) {
    case "hello":
      me = seat;
      phase = message.state;
      rounds = message.kind.rounds;
      for (const one of message.seats) names[one.seat] = one.name ?? one.label;
      if (phase !== "open") return draw();
      if (message.code && message.seats[1 - me].status === "free") return draw("The code for your friend is " + message.code + ".");
      return draw("Press I'm ready to start.");
    case "joined":
      names[seat] = message.name ?? message.label;
      return draw(seat === me ? undefined : names[seat] + " is here. Press I'm ready to start.");
    case "ready":
      return draw(seat === me ? "You're ready." : names[seat] + " is ready.");
    case "round":
      phase = "running";
      round = message.round;
      picked = false;
      begins = message.starts_at + match.late; // A few seconds ahead, by the clock of the server.
      if (round === 1) points = [0, 0];
      setTimeout(draw, begins - Date.now() + 10);
      return draw(round === 1 ? "The match starts." : undefined);
    case "move":
      if (seat === me) picked = true;
      return draw();
    case "moved": // The other player's hand stays secret until \`shown\`.
      return draw(names[seat] + " has picked.");
    case "shown": {
      const hands = [0, 1].map((one) => {
        const hand = message.moves.find((made) => made.seat === one)?.move?.hand;
        return HANDS.includes(hand) ? hand : "nothing"; // The room doesn't know the rules, so check every move.
      });
      const won = winner(hands);
      if (won !== undefined) points[won]++;
      const point = won === undefined ? "Nobody gets the point." : won === me ? "You get the point." : names[won] + " gets the point.";
      return draw("You: " + hands[me] + ". " + names[1 - me] + ": " + hands[1 - me] + ". " + point);
    }
    case "over":
      phase = "over";
      report();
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
      phase = "ended";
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
  if (said?.error) draw(said.error === "wrong_room_code" ? "That code doesn't work." : "That didn't work. Try again in a minute.");
}

at("host").onclick = () => go(() => hostRoom(hear));
at("enter").onclick = () => go(() => joinRoom(at("code").value, hear));
at("start").onclick = sayReady;
for (const hand of HANDS) at(hand).onclick = () => pick(hand);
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
// After a reload, back into the match that is still open. The room sends all of its messages again.
if (state.secret) {
  const { rooms = [] } = await call("GET", "/rooms", undefined, state.secret);
  const mine = rooms.find((one) => one.state === "open" || one.state === "running");
  if (mine) enterRoom(mine.room, hear);
}`;

/** The whole file. The player and the connection are those of the page about rooms and of the guide that agents read. */
export const HANDS_FILE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Rock paper scissors</title>
<style>
  body { font: 1.2rem/1.5 system-ui; max-width: 30rem; margin: 2rem auto; padding: 0 1rem; }
  button, input { font: inherit; padding: 0.5rem 1rem; margin: 0.25rem 0; }
</style>
<h1>Rock paper scissors</h1>
<div id="lobby">
  <p>Your friend sees a made-up name, your moves and whether you're connected. This game remembers you on this device until you press Forget me.</p>
  <button id="host">Play with a friend</button>
  <p><label>Code from a friend <input id="code" autocomplete="off"></label> <button id="enter">Join</button></p>
  <button id="forget">Forget me</button>
</div>
<p id="say" role="status"></p>
<p id="round"></p>
<button id="start">I'm ready</button>
<div id="hands">
  <button id="rock">Rock</button>
  <button id="paper">Paper</button>
  <button id="scissors">Scissors</button>
</div>
<button id="again">Play again</button>
<button id="leave">Leave the match</button>

<script type="module">
/* 1. The player: a guest of this device */

${ROOMS_PLAYER.replaceAll("last-stick", "rock-paper-scissors")}
/* 2. The connection: the same in every game */

${sample("rooms", 0)}
${sample("rooms", 1)}
/* 3. The game: its rules and its buttons */

${HANDS_RULES}
</script>
`;

/** A piece of that file, from one text up to the next, so that what the page explains is what runs. */
const piece = (from: string, to: string) => {
  const start = HANDS_FILE.indexOf(from);
  const end = HANDS_FILE.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`The game has no piece from ${from} to ${to}.`);
  return HANDS_FILE.slice(start, end).trimEnd();
};

export const HANDS_PHASER = `class Table extends Phaser.Scene {
  create() {
    this.line = this.add.text(20, 20, "");
    this.hands = HANDS.map((hand, i) => {
      const button = this.add.text(20 + i * 140, 80, hand).setInteractive();
      button.on("pointerdown", () => pick(hand));
      return button;
    });
  }
  update() {
    this.line.setText(roundLine());
    for (const button of this.hands) button.setAlpha(canPick() ? 1 : 0.4);
  }
}
new Phaser.Game({ width: 480, height: 160, scene: Table });`;

export const HANDS_FIND = `/* In the lobby:
<p>If you look for an opponent, someone you don't know sees your name, look, rating and moves.</p>
<button id="find">Find an opponent</button>
*/
at("find").onclick = () =>
  go(() =>
    findMatch((message) => {
      at("find").disabled = Boolean(message.waiting); // One search at a time.
      if (message.waiting) draw("Looking for an opponent.");
      else if (message.type === "no" && phase === "none") draw("That didn't work. Try again in a minute.");
      else if (message.nobody) draw("Nobody is here right now. Try again later.");
      else hear(message);
    }),
  );`;

const multiplayer: Page = {
  path: "/docs/multiplayer-web-game",
  nav: "A multiplayer web game",
  title: "JavaScript multiplayer game tutorial | ScoreRoost docs",
  description: "Make a two-player browser game in one HTML file: a room code, hidden moves over a WebSocket, a reconnect and a rematch. You write no server code.",
  body: (
    <>
      <h1>Make a multiplayer web game in plain JavaScript</h1>
      <p>You'll have rock paper scissors running in two browser windows: one player makes a room, the other types its code. It's one HTML file without a framework, and you write no code for a server.</p>
      <p>
        Two browsers still need something between them. Here that's a room in <a href="/docs/your-own-copy">your own copy of ScoreRoost</a>, which runs in your Cloudflare account. It passes on the moves, keeps the clock and holds a seat for someone who loses the connection. Your game has the rules.
      </p>
      <Untried of="rooms" />
      <ForAdults of="rooms" />

      <h2 id="set-up">Set up the match</h2>
      <ol className="steps">
        <li>
          <p>
            <a href="/docs/your-own-copy">Deploy your own copy</a> if you don't have one yet, and create an app in it. A <a href="/docs/test-app">test app</a> is fine for this.
          </p>
        </li>
        <li>
          <p>
            Open Rooms in the app and make a room kind with the settings below, or send them to <Ref id="save-setup">POST /v1/setup</Ref>. It takes an owner or an admin.
          </p>
        </li>
        <li>
          <p>
            Create a public key under “Keys and webhooks” with the origin <code>http://localhost:8000</code>. Add your website, such as <code>https://game.example</code>, when you have one.
          </p>
        </li>
      </ol>
      <Json what="In the body of POST /v1/setup">{HANDS_SETUP}</Json>
      <p>
        <code>together</code> means that both players move in the same round, and nobody gets the other's move before the round is over. There are {HANDS_KIND.rounds} rounds of up to {HANDS_KIND.round_seconds} seconds. With <code>agree</code>, the result counts if both games say the same.
      </p>

      <h2 id="file">Copy the game and play it in two windows</h2>
      <p>
        Save this as index.html. Replace <code>PUBLIC_KEY</code> with your public key{ON_WEBSITE && <>, and <code>{APP}</code> with your copy's address</>}.
      </p>
      <Code what="Your game, index.html">{HANDS_FILE}</Code>
      <p>Start a small web server in that folder. A file that you open with a double click has no origin, so the key refuses it.</p>
      <Code what="Your terminal">python3 -m http.server 8000</Code>
      <p>
        That needs Python, and on Windows the command often starts with <code>py</code> instead of <code>python3</code>. Any other static web server works too, as long as the origin on the key has its port.
      </p>
      <p>
        Open <code>http://localhost:8000</code> in a normal window and in a private one. Two tabs of one window are the same player. Press “Play with a friend” in the first, type the code in the second, and press “I'm ready” in both.
      </p>
      <p>
        If the game says that something didn't work, look at the browser's console and network tab. The usual reason is <Err of="origin_not_allowed" />: the origin on the key has to match the address bar, with the port. Plain http only works for localhost, so to play on a phone, put the file on a website with https.
      </p>

      <h2 id="meet">How two browsers get into the same room</h2>
      <h3>Each player is a guest</h3>
      <p>
        Nobody signs in. The first press of a button <Ref id="start-guest">creates a guest</Ref>, and the browser keeps the player's id and secret. That secret is what brings them back after a reload.
      </p>
      <Code what="Your game, the player">{piece("// Creates the player when", "/* 2.")}</Code>
      <h3>One makes the room, the other types the code</h3>
      <p>
        The first player <Ref id="guest-make-room">makes a room</Ref> of the kind <code>duel</code> and gets a code to pass on. The second <Ref id="guest-join-room">joins with it</Ref>. The code works until the match starts, for up to {ROOMS.waits.usual} hours.
      </p>
      <Code what="Your game, the room code">{sample("rooms", 1)}</Code>
      <h3>Both open a WebSocket</h3>
      <p>
        A browser can't set headers on a WebSocket, so the player's token goes in as a second protocol. Never put it in the address, where it could end up in a log. <Ref id="connect-room">The first message</Ref> is <code>hello</code>, with your seat, the names and the state of the match.
      </p>
      <Code what="Your game, the socket">{piece("  // The token goes here", "  socket.onmessage")}</Code>

      <h2 id="moves">Send a move, and find out who won</h2>
      <p>
        When both have said that they're ready, a <code>round</code> message comes with <code>starts_at</code>, {ROOMS.ahead} seconds ahead. A move is JSON of your own, up to {count(ROOMS.bytes.move)} bytes:
      </p>
      <Code what="Your game, a move">{piece("function pick(hand)", "function roundLine")}</Code>
      <p>
        The other game only gets <code>moved</code>, without the hand. When both have picked, or the time is up, <code>shown</code> brings both hands to both games. Each game works out the point by itself. They got the same messages in the same order, so they come to the same score.
      </p>
      <Code what="Your game, the end of a round">{piece('    case "shown": {', '    case "over":')}</Code>
      <p>
        After the last round the room says <code>over</code>, and each game reports the place of both seats. If they match, <code>ended</code> brings the result.
      </p>
      <Code what="Your game, the result">{piece("function report()", "function ending")}</Code>
      <p>
        For a rematch, each game sends <code>{'{ "again": true }'}</code> within {ROOMS.rematch / 60} minutes. Once both have, the room sends the id of a new room, and the games go there without a new code.
      </p>

      <h2 id="reconnect">Come back after a lost connection</h2>
      <p>
        Every message that the room stores has a number <code>n</code>, and the game remembers the last one. When the socket closes, it connects again with that number in <code>from</code> and gets what it missed. A move that got no response is sent again with the same <code>id</code>, so it counts once.
      </p>
      <Code what="Your game, the way back">{piece("// At random within", "const say =")}</Code>
      <p>
        A reload works too. The last lines of the file ask for <Ref id="guest-list-rooms">the player's open rooms</Ref> and go back into the match, which the room then sends from the start. To try it, reload one window in the middle of a round. The seat is kept for {HANDS_KIND.away_seconds} seconds, as <code>away_seconds</code> says. After that the other player wins.
      </p>

      <h2 id="phaser">Use it in Phaser or another engine</h2>
      <p>
        Parts 1 and 2 of the script don't touch the page, so they work in any engine that runs in a browser. In part 3, <code>hear</code> changes the state of the game, and your drawing code only reads it. In Phaser, that's a scene like this one, under the rest of the script:
      </p>
      <Code what="Your game, with Phaser">{HANDS_PHASER}</Code>
      <p>
        Load Phaser before the script, and keep the lobby as HTML above the canvas. Don't change the state in <code>update()</code>: a browser stops drawing a hidden tab, and messages still come in. ScoreRoost isn't made by or affiliated with Phaser.
      </p>
      <p>
        For your own game, change <code>winner</code>, the buttons and what <code>sendMove</code> sends. If players take turns, as in chess, set <code>moves</code> to <code>turns</code>. <a href="/docs/rooms#game">The rooms page</a> has a whole game with turns.
      </p>

      <h2 id="more">Play with strangers, or over several days</h2>
      <h3 id="strangers">Find an opponent</h3>
      <p>
        Give the room kind <code>matchmaking</code>, and players without a friend at hand can meet. <T>{needLine("matchmaking")}</T>
      </p>
      <Json what="In the body of POST /v1/setup">{HANDS_STRANGERS}</Json>
      <p>
        Add the button and both blocks to the end of the script. If nobody suitable comes within <code>wait_seconds</code>, the game says so. You can set it to up to {MATCHMAKING.wait.most}. A match with a stranger starts by itself when both are connected, so nobody has to press “I'm ready” there.
      </p>
      <Code what="Your game, the line for strangers">{sample("rooms", 2)}</Code>
      <Code what="Your game, its button">{HANDS_FIND}</Code>
      <p>
        <a href="/docs/rooms#ladder">A ladder</a> gives players a rating, so that they meet others of about their level.
        {ON_WEBSITE && (
          <>
            {" "}
            <a href="/matchmaking">Matchmaking and ratings</a> shows who meets whom.
          </>
        )}
      </p>
      <h3 id="days">One round a day</h3>
      <p>
        With <code>away_seconds</code> set to <code>null</code>, nobody has to stay connected. This gives each round a day, and a player who misses one loses the seat, unless you allow more with <code>missed</code>. The file stays as it is: whoever opens it again is back in the match.
      </p>
      <Json what="In the body of POST /v1/setup">{HANDS_DAYS}</Json>
      <p>
        A match like that ends {ROOMS.life.days / 24} days after the last move, or after {ROOMS.life.most / 24} days at the latest. The file opens one match, so if players can have several, show them the list instead.
        {ON_WEBSITE && (
          <>
            {" "}
            There's more about <a href="/turn-based-games">matches that take days</a>.
          </>
        )}
      </p>

      <h2 id="cheating">What players can cheat with</h2>
      <p>Anyone can open the browser's tools and change this game. A changed game can do some things and not others:</p>
      <ul className="points">
        <li>They can't see your hand early. The room doesn't send it before the round is over.</li>
        <li>
          They can't win by reporting a false score. The two games then disagree, the match ends as <code>disputed</code> and it counts for nobody. They can spoil a match that they're losing this way.
        </li>
        <li>They can send a move that your rules don't have. The room passes it on, so your game has to check it, as this one does.</li>
        <li>
          Two friends can agree on a false result, and one person can play both sides. Give nothing of value for a match like this, or <a href="/docs/rooms#server">let your server decide</a>: it gets every move and works out the result. If a rule or a secret has to stay out of the game, it can <a href="/docs/match-rules">judge each move</a>.
        </li>
      </ul>
      <p>Rooms also have limits that no setting changes:</p>
      <ul className="points">
        {CANNOT.rooms.slice(0, 4).map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>
      <p>
        On Cloudflare's free plan, there's room for about {count(FREE_MATCHES)} matches a day between guests, by our own count of the database writes. <a href="/docs/rooms#cost">Calls and limits</a> has the details. Before real players come, put <a href="/docs/rooms#tell">the sentences about matches</a> into your privacy notice.
      </p>
    </>
  ),
};

export const howTo: Page[] = [agent, time, backends, multiplayer];
