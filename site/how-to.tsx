import { inWords } from "../worker/app-object/board";
import { OWN_LOGIN } from "../worker/guide";
import { APP, EXAMPLE_BOARDS, EXAMPLE_SETUP, ON_WEBSITE, settingsOf } from "../worker/reference";
import { Check, Ref, Rule } from "./features";
import { AGENTS } from "./guides";
import { Code, Json, type Page, T, sample } from "./layout";

/*
 * Guides that start from a job: a coding agent, streaks across time zones, and an app that already has Firebase or Supabase.
 * scripts/site.tsx adds them beside those of guides.tsx. test/how-to.test.ts runs the SQL against the engine, and both functions against the API.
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

export const howTo: Page[] = [agent, time, backends];
