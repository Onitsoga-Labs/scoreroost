import { Fragment, type ReactNode } from "react";
import type { z } from "zod";
import { inWords } from "../worker/app-object/board";
import { MOST_WEBHOOKS } from "../worker/app-object/outbox";
import { CARD_DAYS, CREATIONS_OFF_DAYS, DELETE_AT_SOURCE, EMPTY_MADE_DAYS, FEEDBACK_DAYS, INBOX_DAYS, LATE_DAYS, ONLY_SAVES_DAYS, REFUSED_NAME_DAYS, SAVES_OFF_DAYS } from "../worker/end-dates";
import { CANNOT, FEEDBACK_NOTICE, OWN_LOGIN, SIGNED_EXAMPLES } from "../worker/guide";
import { PLATFORMS, STORES } from "../worker/listing-words";
import { MESSAGE_LIMITS, USUAL } from "../worker/messages";
import { REASONS, type Reason, statusOf } from "../worker/reasons";
import { AGENT_KEY_DAYS, MOST_AGENT_KEYS } from "../worker/plan-words";
import { BLOCKED_KINDS, DEFAULTS_COUNT } from "../worker/player-name";
import { ALL_CALLS, ALWAYS, EXAMPLE_BOARDS, LIMITS, APP, MCP, ON_WEBSITE, settingsOf } from "../worker/reference";
import { CONFIG_LIMITS, CREATIONS, CRASHES, EXPERIMENTS, FRIENDS, GIFT_CODES, ITEMS, GROUPS, INVITES, INVITE_LINKS, MOST_JOINS, MOST_SIGN_INS, ONLINE, PROOFS, ROOMS, SIGNING_KEYS, TOURNAMENTS, WORDING } from "../worker/numbers";
import * as s from "../worker/schemas";
import { SIGNED_IN_DAYS } from "../worker/sign-in-words";
import { BUTTON } from "../worker/website";
import { EXAMPLE_GUEST_DAYS, Err, ForAdults, Ref, call, count, features, inside } from "./features";
import { Code, Json, type Page, T, pretty, sample } from "./layout";
import { TIME_OF_NOW } from "./pages";
import { lineOf, needLine } from "../worker/consent";
import { callsFor } from "../worker/which-key";
import { mechanics } from "./mechanics";
import { messages } from "./messages";
import { push } from "./push";
import { privacy } from "./privacy";
import { license } from "./license";
import { playerAccounts } from "./player-accounts";
import { items } from "./items";
import { purchases } from "./purchases";
import { creations } from "./creations";
import { matchRules } from "./match-rules";
import { moduleRooms } from "./module-rooms";
import { rooms } from "./rooms";
import { tournaments } from "./tournaments";
import { steam } from "./steam";
import { social } from "./social";
import { health } from "./health";
import { cost } from "./cost";
import { ownCopy } from "./own-copy";
import { recipes } from "./recipes";
import { yourData } from "./your-data";
import { jsonOf, typeOf } from "./reference";

/* The pages that teach. Every number comes from LIMITS or from a schema, and every board sentence from the code that writes them in the app. */

/* ---- Start ---- */

/** The first board and the first result of a new developer. The test runs both against the API. */
export const START = {
  boards: { boards: [{ key: "high-score", title: "High score", mode: "best" }] },
  event: { player: "u_1001", occurred_at: "NOW", scores: [{ board: "high-score", score: 1500 }] },
  answer: { duplicate: false, scores: [{ board: "high-score", period: "", result: "counted" }] },
};
const post = (path: string, more: string, body: string) =>
  `curl ${APP}/v1${path} \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  -H "Content-Type: application/json" \\\n${more}  -d '${body}'`;
// The shell puts the present moment in place of NOW, because a result older than 7 days is refused.
export const startEvent = () => post("/events", '  -H "Idempotency-Key: first-try" \\\n', JSON.stringify(START.event).replace("NOW", `'"${TIME_OF_NOW}"'`));

const start: Page = {
  path: "/docs",
  nav: "Get started",
  title: "Quick start: your first leaderboard | ScoreRoost docs",
  description: "Add a leaderboard to your game: send your first score, then read the player's rank. Do it with your coding agent over MCP, or by hand with curl.",
  body: (
    <>
      <h1>Add your first leaderboard</h1>
      <p>ScoreRoost is a leaderboard API for games and apps that you self-host in your own Cloudflare account. When a player gets a score, your server sends an event. When you want to show the rankings, it reads the board.</p>
      {ON_WEBSITE ? (
        <p>
          You need <a href="/docs/your-own-copy">your own copy</a> first. {BUTTON ? "" : "The code isn't public yet, so you can't deploy one today, but that page shows what it takes. "}Once it runs, sign in to it as its owner and follow the steps below.
        </p>
      ) : (
        <p>Sign in to your copy with Cloudflare's login or with a code, then follow the steps below.</p>
      )}
      <p>
        ScoreRoost also handles <a href="/docs/streaks">streaks</a>, <a href="/docs/points">in-game currencies, XP and levels</a>, <a href="/docs/goals">achievements and quests</a>, <a href="/docs/rules">counters and custom rules</a> and <a href="/docs/leagues">weekly leagues</a>. Those run on
        actions: your server says what a player did, such as <code>puzzle_done</code>, and ScoreRoost does the counting.
      </p>
      <p>
        No server? Your game can <a href="/docs/no-server">send scores itself</a> to boards that you set up for it. Players can fake those scores.
      </p>

      <h2>With your coding agent</h2>
      <ol className="steps">
        <li>
          {ON_WEBSITE ? (
            <p>
              Connect your agent to your copy's MCP server. The page <code>/docs/mcp</code> in your copy has the commands for Claude Code, Codex, Cursor, VS Code and Gemini CLI. This site lists <a href="/docs/mcp">what an agent can do with it</a>.
            </p>
          ) : (
            <>
              <p>Connect your agent to your copy's MCP server. This is the command for Claude Code:</p>
              <Code what="Terminal">{`claude mcp add --transport http scoreroost ${MCP}`}</Code>
              <p>
                There are also <a href="/docs/mcp">commands for Codex, Cursor, VS Code and Gemini CLI</a>.
              </p>
            </>
          )}
        </li>
        <li>
          <p>When your browser opens, sign in to your copy and approve the agent.</p>
        </li>
        <li>
          <p>In your game's folder, ask it:</p>
          <Code what="Your agent">Add a leaderboard to my game with ScoreRoost.</Code>
          <p>It reads the guide in your copy, which tells it to describe each board to you in plain words before saving it. Then it creates a secret key on your machine and writes the server code.</p>
        </li>
        <li>
          <p>Play a round. The Events page of your app shows what counted.</p>
        </li>
      </ol>

      <h2>By hand</h2>
      <ol className="steps">
        <li>
          <h3>Create an app</h3>
          <p>
            Open <code>/signin</code> in your copy, sign in, and create an app named after your game.
          </p>
        </li>
        <li>
          <h3>Create a secret key</h3>
          <p>
            In your app, open “Keys and webhooks”, name the key and press “Make a secret key”. For the steps below it has to be a full key. The key is shown only once. Store it with your server's other secrets, never in your code.
          </p>
          <p>To use it in this terminal, run this line, paste the key and press Enter:</p>
          <Code what="Terminal">read -rs SCOREROOST_KEY &amp;&amp; export SCOREROOST_KEY</Code>
        </li>
        <li>
          <h3>Create a board</h3>
          <p>
            Press “New board” under Boards, or send this request. The board keeps each player's best score. For daily or weekly boards, see the <a href="/docs/boards">leaderboard settings</a>.
          </p>
          <Code what="Terminal">{post("/boards", "", JSON.stringify(START.boards))}</Code>
        </li>
        <li>
          <h3>Send a score</h3>
          <Code what="Terminal">{startEvent()}</Code>
          <Json what="Response">{START.answer}</Json>
        </li>
        <li>
          <h3>Get the player's rank</h3>
          <Code what="Terminal">{`curl "${APP}/v1/boards/high-score/view?player=${START.event.player}" \\\n  -H "Authorization: Bearer $SCOREROOST_KEY"`}</Code>
          <p>
            The response has the player's rank as <code>place</code>, the number of players as <code>of</code>, and the rows to show in <code>list</code>.
          </p>
        </li>
      </ol>
      <p>
        Next, add both calls to your server: <a href="/docs/results">send scores</a> and <a href="/docs/reading">read the board</a>.
      </p>
      <p>
        If your server only sends scores and a web page shows the board, the server needs just a <a href="#keys">key for sending</a>. The page reads the board <a href="/docs/reading#web">with a public key</a>.
      </p>

      <h2 id="keys">Give each secret key only the rights it needs</h2>
      <p>You choose what a secret key can do when you create it. If a key with fewer rights leaks, it does less harm.</p>
      <dl className="fields">
        <div>
          <dt>Full</dt>
          <dd>Every call that takes a secret key. Use it for the setup, to change points or teams, to store game saves, for friends, and to delete a player.</dd>
        </div>
        <div>
          <dt>For sending</dt>
          <dd>
            For a game server that sends what players do: <T>{callsFor("send")}</T>. It can't list players, and it can't delete a player, a score or a game save. For a player whose id it knows, it can change or remove the look and the public name with an event, and the answer shows that player's places, streaks and points. It can also create a player token or a score card for them, and the token reads their progress.
          </dd>
        </div>
        <div>
          <dt>For reading</dt>
          <dd>
            For a dashboard or a script that only looks. It makes the calls that change nothing, but none that creates a token, a card or a code, and it can't read <Ref id="list-webhooks">the list of webhooks</Ref>, because their secrets are in it. It also can't read who is <a href="/docs/friends">friends</a> with whom.
          </dd>
        </div>
      </dl>
      <p>A key for reading can still see your players' data, including the messages they sent you and their game saves. Keep it secret like any other key.</p>
      <p>
        You can't change what a key can do, and rotating it changes only the secret. If you need other rights, create a new key and stop the old one. Every call in the <a href="/docs/reference">API reference</a> says which key it needs, and any other key gets <Err of="key_only_sends" /> or <Err of="key_only_reads" />.
      </p>
    </>
  ),
};

/* ---- Boards ---- */

const BASE = { key: "b", title: "B", mode: "best" } as const;
const sentences = (more: Partial<z.input<typeof s.board>>) => inWords(settingsOf({ ...BASE, ...more })).split(/(?<=\.) /);
/** The sentences that a setting adds to what a board says about itself, in the words of the app and of `check`. */
const says = (more: Partial<z.input<typeof s.board>>, without: Partial<z.input<typeof s.board>> = {}) => {
  const before = sentences(without);
  return sentences(more).filter((sentence) => !before.includes(sentence));
};
const Says = ({ of }: { of: string[] }) => (
  <p className="says">
    <T>{of.join(" ")}</T>
  </p>
);
const settings = () => (jsonOf(s.board).properties ?? {}) as Record<string, z.core.JSONSchema.BaseSchema>;

/** One setting: its values and its default from the schema, then what it does. */
function Setting({ name, children }: { name: string; children: ReactNode }) {
  const schema = settings()[name]!;
  return (
    <section aria-labelledby={name}>
      <h2 id={name}>
        <code>{name}</code>
      </h2>
      <p className="quiet">
        <T>{typeOf(schema)}</T>
        {schema.default !== undefined && schema.default !== null && (
          <>
            , default <code>{String(schema.default)}</code>
          </>
        )}
      </p>
      {children}
    </section>
  );
}

const mode = (value: "first" | "best" | "latest" | "total") => sentences({ mode: value })[1]!;
const DAILY = { period: "day" } as const;
const SEASON = { period: "season", season_start: "2027-01-04", season_days: 28 } as const;
const ONCE = { period: "once", starts: "2027-01-30T18:00:00.000Z", ends: "2027-01-30T21:30:00.000Z" } as const;

/** What a public board needs, wherever a page says how to make one. */
const Seen = () => (
  <p>
    Say in your <a href="/docs/privacy#notice">privacy notice</a> that everyone can see the board, and give players <a href="/docs/fair-play#hide-myself">a switch that hides them</a>.
  </p>
);

const boards: Page = {
  path: "/docs/boards",
  nav: "Boards",
  title: "Daily, weekly and all-time leaderboards | ScoreRoost docs",
  description: "Choose which score counts, when a leaderboard resets and how ties are broken. Every setting, with its default and an example.",
  body: (
    <>
      <h1>Set up daily, weekly and all-time leaderboards</h1>
      <p>
        Choose which score counts, when a leaderboard resets and what happens on a tie. A board only needs a <code>key</code>, a <code>title</code> and a <code>mode</code>. Everything else has a default.
      </p>
      <Json what="A daily puzzle, as one board of POST /v1/boards">{EXAMPLE_BOARDS[0]}</Json>
      <p>
        Send it with <code>"check": true</code> first for a dry run. Nothing is saved, and <code>reads</code> in the response describes what each board will do:
      </p>
      <Says of={[inWords(settingsOf(EXAMPLE_BOARDS[0]!))]} />
      <p>
        You can also create boards in your copy, or ask your coding agent. The reference has <Ref id="save-boards">the call that saves boards</Ref>.
      </p>

      <h2 id="common">Settings for common leaderboards</h2>
      <dl className="fields">
        {[
          ["All-time high score", '`"mode": "best"`'],
          ["Fastest time", '`"mode": "best", "order": "low"`'],
          ["Daily puzzle, first try only", '`"mode": "first", "period": "day"`'],
          ["Most points this week", '`"mode": "total", "period": "week"`'],
          ["Hot right now", '`"mode": "best", "period": "last_24_hours"`'],
          ["Four-week season", '`"mode": "best", "period": "season", "season_start": "2027-01-04", "season_days": 28`'],
        ].map(([what, how]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>
              <T>{how!}</T>
            </dd>
          </div>
        ))}
      </dl>
      <p>
        These settings are explained on other pages: <code>unchecked</code>, <code>signed</code> and <code>proof</code> for <a href="/docs/no-server">a game without a server</a>, <code>unusual</code> for <a href="/docs/fair-play#unusual">scores that look too good</a>, <code>teams</code> for <a href="/docs/teams">teams and guilds</a>, <code>creations</code> for <a href="/docs/creations#scores">levels that players build</a>, <code>steam</code> for <a href="/docs/steam">Steam leaderboards</a>, and <code>description</code>, <code>icon</code> and <code>banner</code> for <a href="/docs/looks">icons and banners</a>.
      </p>

      <Setting name="mode">
        <dl className="fields">
          {(["first", "best", "latest", "total"] as const).map((value) => (
            <div key={value}>
              <dt>
                <code>{value}</code>
              </dt>
              <dd><T>{mode(value)}</T></dd>
            </div>
          ))}
        </dl>
        <p>
          On a <code>first</code> board, the score with the earliest <code>occurred_at</code> counts, whichever arrives first. If an earlier score arrives late, it replaces the one on the board.
        </p>
        <p>
          A <code>latest</code> board needs a <code>version</code> with each score, such as the number of games played. If an older score arrives late, its version is lower and nothing changes.
        </p>
        <p>
          On a <code>total</code> board, scores can be negative and it doesn't matter what order they arrive in.
        </p>
      </Setting>
      <Setting name="order">
        <p>
          Use <code>low</code> when the lowest score wins, such as a fastest time. Scores are whole numbers, so send 1234 for 12.34 seconds and use <a href="#shown">shown</a> to display it properly.
        </p>
      </Setting>
      <Setting name="period">
        <p>
          An <code>all</code> board never resets, and a board for <a href="#last-24-hours">the last 24 hours or 7 days</a> moves on by itself. These reset:
        </p>
        {(["day", "week", "month"] as const).map((period) => (
          <Says key={period} of={says({ period })} />
        ))}
        <Says of={says(SEASON)} />
        <p>
          A period is named by its first day in UTC: the day itself, the Monday, the first of the month or the first day of the season.
        </p>
        <p>
          A <code>once</code> board is for a single event with a start and an end. See <a href="#starts">starts</a>.
        </p>
        <h3 id="last-24-hours">The last 24 hours, or 7 days</h3>
        <p>
          Use <code>last_24_hours</code> or <code>last_7_days</code> for a “hot right now” list. It never resets. Old scores drop off as time passes:
        </p>
        <Says of={says({ period: "last_24_hours" })} />
        <Says of={says({ period: "last_7_days" })} />
        <ul className="points">
          <li>
            It takes the mode <code>best</code> or <code>total</code>. A <code>total</code> goes down when an old score drops off.
          </li>
          <li>
            When you read the board, <code>since</code> says how far back the list goes. If your app reaches a spending limit for the day, old scores can stay until midnight UTC, and <code>since</code> shows that too.
          </li>
          <li>
            A score that's too old for the board is refused with <Err of="not_recent" />. Other boards in the same event still count it.
          </li>
          <li>
            <code>kept</code> means that a better score is on the list. The new one can still move up when that one drops off.
          </li>
          <li>
            It has no periods, so there are no prizes, no teams and no <code>period.closed</code> webhook. For those, send the same score to a <code>day</code> or <code>week</code> board too.
          </li>
          <li>If you archive the board, time goes on and its list becomes empty.</li>
          <li>
            ScoreRoost stores each player's best score or sum for every hour, or for every 6 hours with <code>last_7_days</code>. Each one is deleted when it drops off the list, and backups can hold it for up to 30 days more.
          </li>
        </ul>
      </Setting>
      <Setting name="starts">
        <p>When a one-time event starts. A <code>once</code> board needs both <code>starts</code> and <code>ends</code>:</p>
        <Json what="An event on one evening, as one board of POST /v1/boards">{{ key: "cup", title: "Winter cup", mode: "best", ...ONCE }}</Json>
        <Says of={says(ONCE)} />
        <p>
          ScoreRoost goes by <code>occurred_at</code>. A score from before the start is refused with <Err of="not_open_yet" />, and one from after the end with <Err of="closed" />. Use <code>opens_before</code> and <code>closes_after</code> to allow some extra time on either side.
        </p>
        <p>
          The period is named by the day it starts. You get one <code>period.closed</code> webhook, and <a href="#prizes">prizes</a> are paid once. The final rankings can still be read afterwards. For the next event, create a new board.
        </p>
      </Setting>
      <Setting name="ends">
        <p>When a one-time event ends, up to 366 days after it starts.</p>
      </Setting>
      <Setting name="season_start">
        <p>
          The first day of the first season. A <code>season</code> board needs both <code>season_start</code> and <code>season_days</code>.
        </p>
        <p>
          The board refuses scores from before the first season with <Err of="not_open_yet" />. Other boards in the same event still count theirs.
        </p>
      </Setting>
      <Setting name="season_days">
        <p>How many days each season lasts. The next season starts as soon as one ends.</p>
      </Setting>
      <Setting name="opens_before">
        <p>
          How many minutes early a score may be. Use it for a daily puzzle in time zones ahead of UTC, where the new day starts first. With 60:
        </p>
        <Says of={says({ ...DAILY, opens_before: 60 }, DAILY)} />
        <p>
          The board refuses anything earlier with <Err of="not_open_yet" />.
        </p>
      </Setting>
      <Setting name="closes_after">
        <p>How many minutes after the end a score may still happen. Use it for time zones where the day ends later than in UTC. With 60:</p>
        <Says of={says({ ...DAILY, closes_after: 60 }, DAILY)} />
        <p>
          The board refuses a score with a later <code>occurred_at</code> with <Err of="closed" />.
        </p>
      </Setting>
      <Setting name="one_period">
        <Says of={says({ ...DAILY, one_period: true }, DAILY)} />
        <p>
          Each player keeps one entry, whichever day it's from. With <code>latest</code>, a new score always replaces it. With <code>best</code>, only a better one does. For a “days in a row” board that shows each player's current streak, use <code>latest</code>. It needs a <code>period</code>, and doesn't work with <code>total</code>.
        </p>
      </Setting>
      <Setting name="ties">
        <p>
          With <code>shared</code>:
        </p>
        <Says of={[sentences({}).find((sentence) => sentence.includes("share a place"))!]} />
        <p>
          With <code>tiebreak</code>, you send a second number called <code>tiebreak</code> with each score:
        </p>
        <Says of={says({ ties: "tiebreak" })} />
      </Setting>
      <Setting name="tiebreak_order">
        <p>
          Whether a high or a low second number wins. Use <code>low</code> for seconds. It also decides the order in which players with a shared place are listed.
        </p>
        <p>For a time of day, send the seconds since the period started. Unix timestamps make reads slow on a large board.</p>
      </Setting>
      <Setting name="segment">
        <Says of={says({ segment: true })} />
        <p>
          Use it for a leaderboard per country. Add <code>{'"segment": "PT"'}</code> to the event, next to <code>player</code>, and pass <code>segment=PT</code> when you read the board.
        </p>
      </Setting>
      <Setting name="list_from">
        <p>
          The score a player needs to be ranked. With 10, on a board where the highest score wins:
        </p>
        <Says of={says({ list_from: 10 })} />
        <p>You can change it at any time, even on a board with entries.</p>
      </Setting>
      <Setting name="buckets">
        <Says of={says({ buckets: true })} />
        <p>
          Use it to draw a histogram of scores from 1 to 100, for example. You read the counts with <Ref id="buckets">the buckets call</Ref>. From 10,000 up, a line stands for all scores with the same first 3 digits.
        </p>
      </Setting>
      <Setting name="public">
        <Says of={says({ public: true })} />
        <p>
          Boards are private by default, and you can switch this at any time. See <a href="/docs/reading#web">reading a board from a web page</a>.
        </p>
        <Seen />
      </Setting>
      <Setting name="page">
        <Says of={says({ public: true, page: true }, { public: true })} />
        <p>
          You find the link under Share on the board's page in your copy. It only works while the board is public. See <a href="/docs/embed#page">sharing a board with a link</a>.
        </p>
      </Setting>
      <Setting name="archived">
        <Says of={says({ archived: true })} />
        <p>You can reopen it later, and you can still remove entries while it's archived.</p>
      </Setting>
      <Setting name="least">
        <Says of={says({ least: 1 })} />
        <p>
          Use <code>least</code> and <code>most</code> to block scores that nobody could get. The board refuses anything outside them with <Err of="out_of_range" />. Send <code>null</code> to remove a limit.
        </p>
      </Setting>
      <Setting name="most">
        <Says of={says({ most: 1000 })} />
      </Setting>
      <Setting name="run_code">
        <Says of={says({ run_code: true })} />
        <p>
          <Ref id="start-run">Request a run code</Ref> when the player starts a round, and send it with the score as <code>run</code>. A score without a code is refused with <Err of="run_missing" />, and one with a used or expired code with{" "}
          <Err of="run_used" />.
        </p>
        <p>Run codes make cheating harder, but they can't stop a player who modifies the game itself.</p>
      </Setting>
      <Setting name="least_seconds">
        <Says of={says({ run_code: true, least_seconds: 30 }, { run_code: true })} />
        <p>
          The time runs from your request for the code to the <code>occurred_at</code> of the score. A shorter round is refused with <Err of="too_fast" />. This setting needs <code>run_code</code>.
        </p>
      </Setting>
      <Setting name="most_each_second">
        <Says of={says({ run_code: true, most_each_second: 100 }, { run_code: true })} />
        <p>
          This one needs <code>run_code</code> too, and refuses with the same <Err of="too_fast" />.
        </p>
      </Setting>

      <Setting name="shown">
        <p>
          How a score is displayed. In events and responses it's always a whole number. <code>as</code> is <code>number</code> or <code>time</code>, <code>decimals</code> is 0 to 3, and <code>unit</code> is a text of up to 12
          characters, or <code>null</code>. With <code>time</code>, <code>decimals</code> says what the score counts: seconds (0), tenths, hundredths or milliseconds (3).
        </p>
        <Says of={says({ shown: { as: "number", decimals: 2, unit: "m" } })} />
        <Says of={says({ shown: { as: "time", decimals: 3 } })} />
        <p>
          The embed and score cards use this format. When you read a board, the response includes <code>shown</code>, so your own page can format scores the same way. You can change it at any time, even on a board with entries.
        </p>
      </Setting>
      <Setting name="prizes">
        <p>
          What the top players win when a period ends, in one of your <a href="/docs/points">in-game currencies</a>. You can set up to 5 lines. In each line, <code>to</code> is the last place that gets the prize, up to 100, and each line needs a higher <code>to</code> than the one before. For example:
        </p>
        <Says of={says({ ...DAILY, prizes: [{ to: 1, currency: "coins", amount: 100 }, { to: 10, currency: "coins", amount: 20 }] }, DAILY)} />
        <p>
          Prizes go by the whole board, never by segment, and the player's <a href="/docs/points">points history</a> names the board that paid. A score that arrives after the payment doesn't change any balance. All-time boards, boards for the last 24 hours or 7 days and boards with <code>one_period</code> can't
          have prizes, and the <a href="/docs/simulator">simulator</a> doesn't pay them. The currency has to exist already, or be in the same setup request. Leave it turned on, because a currency that is off pays nothing.
        </p>
      </Setting>

      <Setting name="keep_periods">
        <Says of={says({ ...DAILY, keep_periods: 30 }, DAILY)} />
        <p>
          By default, every past period is kept until its players are deleted. If your game has a daily board and lots of players, that adds up, so you can set how many past periods to keep. <b>Older results are deleted for good.</b> <a href="/docs/your-data">Export your app</a> first if you want them in a file.
        </p>
        <p>
          The first cleanup runs within a day. It can take a few days if there's a lot to delete, because it uses up to half of what your app may write in a day. A period is kept for at least {LATE_DAYS} days after it stops taking scores, and longer while a prize, a <code>period.closed</code> webhook or a score that waits for your server is still open. Team scores are deleted with their period. Points and prizes that players already have aren't touched, and nothing is deleted while the board is archived.
        </p>
        <p>
          Only an owner or an admin can change it. A <a href="/docs/your-own-copy">restore</a> uses the number that's set today, so to undo a mistake, set it to <code>null</code> before you restore a backup.
        </p>
      </Setting>

      <h2 id="change">Change a board</h2>
      <p>
        Once a board has entries, or scores that <a href="/docs/no-server#proofs">wait for your server</a>, its rules are fixed. You can still change <code>title</code>, <code>description</code>, <code>icon</code>, <code>banner</code>, <code>list_from</code>, <code>public</code>, <code>page</code>, <code>archived</code>, <code>least</code>, <code>most</code>, <code>run_code</code>,{" "}
        <code>least_seconds</code>, <code>most_each_second</code>, <code>unusual</code>, <code>signed</code>, <code>proof</code>, <code>shown</code>, <code>prizes</code>, <code>steam</code> and <code>keep_periods</code>. For different rules, create a board with a new key. A new limit applies to new scores only, and existing entries aren't touched.
      </p>
      <p>
        On a board without either, saving replaces all settings, and any setting you leave out goes back to its default. The exceptions are <code>description</code>, <code>icon</code>, <code>banner</code>, <code>list_from</code>, <code>public</code>, <code>page</code>, <code>archived</code>, <code>unchecked</code>, <code>teams</code>, <code>shown</code>, <code>prizes</code>, <code>steam</code>, <code>keep_periods</code> and the anti-cheat
        settings (<code>least</code>, <code>most</code>, <code>run_code</code>, <code>least_seconds</code>, <code>most_each_second</code>, <code>unusual</code>, <code>signed</code> and <code>proof</code>), which keep their value when you leave them out.
      </p>
    </>
  ),
};

/* ---- Results ---- */

const results: Page = {
  path: "/docs/results",
  nav: "Send scores",
  title: "Send scores to a leaderboard | ScoreRoost docs",
  description: "Send a score from your server with one API call. Retries are safe, late scores count for the right day, and one event can update up to 10 boards.",
  body: (
    <>
      <h1>Send scores to a leaderboard</h1>
      <p>When a player finishes a round, your server checks the score, saves it and sends it to ScoreRoost as an event. One event can update several boards at once.</p>
      <Code what="Your server, in JavaScript">{sample("events", 0)}</Code>
      <Json what="Response, for a score on two boards">{call("send-event").example.answer}</Json>
      <p>
        Make this call from your server only. With your secret key in a web page or an app, anyone could send scores. If your game has no server, use <a href="/docs/no-server">a leaderboard without a backend</a>.
      </p>

      <h2 id="your-login">Use your own login</h2>
      <p>
        <T>{OWN_LOGIN.send}</T>
      </p>
      <ul className="points">
        {OWN_LOGIN.ids.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
        <li>
          If your players only have an account at Google, Apple, Steam or another store or platform, <a href="/docs/sign-in">ScoreRoost can sign them in</a> and make the id itself.
        </li>
        {OWN_LOGIN.never.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>

      <h2 id="once">Retries are safe</h2>
      <p>
        <code>Idempotency-Key</code> is your own id for the score, such as its row id in your database. If you send the same key again for the same player, nothing is counted twice and the response is <code>{'{ "duplicate": true }'}</code>.
      </p>
      <p>
        So when a call times out or fails with 429, 500 or 503, send the same event again later with the same key. You have 7 days before the event is too old.
      </p>
      <p>
        Send events in the background, so the player doesn't wait for the response. Wait for it only when you show something from it, such as <a href="#place-after">the player's rank</a>.
      </p>

      <h2 id="place-after">Show the player's rank right after the game</h2>
      <p>
        Add <code>"places": true</code> to an event, and each board in the response also has the player's rank as <code>place</code>, and the number of players as <code>of</code>:
      </p>
      <Json what="Response">{{ duplicate: false, scores: [{ board: "high-score", period: "", result: "counted", place: 3, of: 120 }] }}</Json>
      <p>
        If the player's earlier score still counts, you get the rank of that one. You get no rank for a refused score, for a duplicate, or when you send several events in one request. To show the players around them, <a href="/docs/reading">read the board</a>.
      </p>

      <h2 id="boards">Update several boards with one event</h2>
      <p>
        An event can carry scores for up to {inside(s.event, "scores").maxItems} boards. For each board, the response says one of these:
      </p>
      <dl className="fields">
        <div>
          <dt>
            <code>counted</code>
          </dt>
          <dd>The score is on the board.</dd>
        </div>
        <div>
          <dt>
            <code>kept</code>
          </dt>
          <dd>The player's existing entry still counts, because of the board's <code>mode</code>. On a <code>best</code> board, for example, the old score was better.</dd>
        </div>
        <div>
          <dt>
            <code>refused</code>
          </dt>
          <dd>
            This board didn't accept the score, and <code>reason</code> says why. The other boards aren't affected.
          </dd>
        </div>
      </dl>
      <p>
        A mistake in the request, such as an unknown board or a missing <code>tiebreak</code>, fails the whole event. Nothing is saved, so you can fix it and send it again with the same key.
      </p>
      <p>
        When a board is closed, archived or not open yet, only that board refuses the score. So does a board for the last 24 hours or 7 days when the score is older than that. The same goes for a score outside its <a href="/docs/boards#least">limits</a> or without a valid <a href="/docs/boards#run_code">run code</a>. The event itself is saved, so its key is used.
      </p>

      <h2 id="actions">Send actions for streaks, points and achievements</h2>
      <p>
        An event can also say what the player did, such as <code>{'"actions": [{ "name": "puzzle_done" }]'}</code>, with up to {inside(s.event, "actions").maxItems} actions. An event with actions doesn't need <code>scores</code>. If the player did something several times, add an <code>amount</code> to the action, such as 3 for three wins. Without it, the action counts once. In <Ref id="save-setup">your app's setup</Ref> you choose which <a href="/docs/streaks">streak</a>, <a href="/docs/points">currency</a>, <a href="/docs/goals">achievement or quest</a>, <a href="/docs/leagues">league</a> or <a href="/docs/rules">rule</a> counts each action. An action that nothing counts is ignored.
      </p>
      <p>
        If your game is on more than one platform, add <code>platform</code> and <code>store</code> to the event, and you can <a href="/docs/stats#sources">compare iOS, Android, Steam and the web</a>.
      </p>
      <p>
        Add <code>utc_offset</code>, the player's time zone in minutes from UTC, so that a streak follows the player's own day. It isn't stored, except for a streak with a warning: there your copy stores when the player's day ends, until the streak ends.
      </p>
      <p>
        The response then has <code>streaks</code> with the current state of each streak, <code>points</code> with what was added and the new balance, and <code>goals</code> with the achievement and quest levels that this event completed. Streaks come out the same whatever order the events arrive in. Points, achievements and quests are counted in order of arrival.
      </p>

      <h2 id="time">Time and periods</h2>
      <p>
        <code>occurred_at</code> is when your server accepted the score. It can be up to 7 days old, and up to 5 minutes ahead in case your server's clock is off.
      </p>
      <p>
        If you leave out <code>period</code>, the score counts for the day, week or month of <code>occurred_at</code> in UTC. For a daily puzzle, send the date of the puzzle as <code>period</code>, so a score still counts for the right puzzle after midnight.
      </p>

      <h2 id="batch">Send several scores at once</h2>
      <p>
        If your server puts scores in a queue, send up to {inside(s.eventBatch, "events").maxItems} waiting events in <Ref id="send-events">one request</Ref>. Each event has its own <code>key</code>, is saved separately and counts as one event.
      </p>
      <Code what="Your server, in JavaScript">{sample("events", 3)}</Code>
      <p>
        If you reach a spending limit partway through, the remaining events come back with <Err of="over_budget" />. Send those again after midnight UTC, with the same keys.
      </p>

      <h2 id="peak">Send scores at a peak</h2>
      <p>A launch or the last hour of a contest brings far more scores than a usual day. Put them in a queue and send them from there:</p>
      <ul className="points">
        <li>
          <b>Send batches.</b> A batch of {inside(s.eventBatch, "events").maxItems} events is one request to your app's database and one look-up of your key, and it writes the same rows as single events.
        </li>
        <li>
          <b>Wait as long as <code>Retry-After</code> says.</b> You get it with <Err of="busy" /> and with <Err of="over_budget" />. If only a read got <Err of="over_budget" />, keep sending events: <a href="/docs/limits#day">reads can stop first</a>.
        </li>
        <li>
          <b>Send the same keys again.</b> After a timeout or a 503, send the whole batch again. An event that already counted comes back as a duplicate.
        </li>
      </ul>
      <p>
        An event can be up to 7 days old, so a queue has time to empty. If you reach a spending limit, you can raise it. <a href="/docs/cost#a-day">What a day allows</a> has the numbers for each plan.
      </p>

      <h2 id="places">Get a player's rank on every board</h2>
      <p>
        <Ref id="get-places">One call</Ref> returns a player's rank on each board where they have an entry in the current period.
      </p>

      <h2 id="import">Import old scores</h2>
      <p>
        If you're moving from another system, import your old scores. The import accepts scores of any age, up to {inside(s.importBatch, "entries").maxItems} per request. Only a board for <a href="/docs/boards#last-24-hours">the last 24 hours or 7 days</a> needs scores from that time, and one that's too old refuses the whole batch. You can safely send the same batch twice.
      </p>
      <p>
        On a <code>total</code> board, each line sets a player's starting total. Import totals before the player's first event, because after that the import leaves the existing total alone. On a total for the last 24 hours or 7 days, send one line for each player and hour, or for each 6 hours.
      </p>
      <Code what="Request">{`curl ${APP}/v1/import \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${pretty(call("import").example.body)}'`}</Code>
      <p>
        See <Ref id="import">all fields of the import</Ref>.
      </p>
      <p>
        You can also <Ref id="import-progress">import points, streaks, achievement counts and counters</Ref>. Save your setup first. Whatever a player already has in your copy is left alone, so sending a batch twice is safe here too. This import pays no rewards and sends no webhooks.
      </p>

      <h2 id="fix">Fix a wrong score</h2>
      <p>
        <Ref id="remove-entry">Remove the entry</Ref>, then import the right one. If the board is archived, reopen it first. On a board for the last 24 hours or 7 days, removing the entry also removes the player's other scores from that time.
      </p>
    </>
  ),
};

/* ---- Reading ---- */

/** The samples of the guide read the board of a daily puzzle. The example responses are those of the reference, for its high score. */
const onHighScore = (code: string) => code.replace("/boards/daily/", "/boards/high-score/").replace("period=2026-12-22&", "");

const reading: Page = {
  path: "/docs/reading",
  nav: "Read boards",
  title: "Get a player's rank and the top 10 | ScoreRoost docs",
  description: "Show the top 10, a player's own rank or a list of friends. Read a leaderboard from your server, or from a web page with a public key.",
  body: (
    <>
      <h1>Get a player's rank and the top 10</h1>
      <p>Show a leaderboard in your game or on your site: the top scores, one player's rank, or a list of friends. Your server reads any board with the secret key, and a web page reads public boards with a public key.</p>
      <h2 id="server">From your server</h2>
      <h3>One player's rank</h3>
      <Code what="Your server, in JavaScript">{onHighScore(sample("events", 1))}</Code>
      <Json what="Response, for the board “high-score”">{call("view").example.answer}</Json>
      <dl className="fields">
        {[
          ["place", "The player's rank: 1 plus the number of players with a better score. `null` when the player isn't ranked."],
          ["of", "How many players are ranked."],
          ["better", "The percentage of players ranked below this one, rounded down."],
          ["list", `Everyone when there are ${LIMITS.viewEveryone} players or fewer. Otherwise the top 3, plus this player with the two above and the two below. If the player isn't ranked, only the top 3.`],
          ["period", "The periods that the response covers. For an all-time board, or one for the last 24 hours or 7 days, it's one empty string."],
          ["since", "Only on a board for the last 24 hours or 7 days: no score on the list is from before this time."],
          ["shown", "How to display the scores, as set on the board."],
          ["handle", "A random public id for the player. It's the same on every board of your app."],
          ["player", "Your own id. Look up the name in your own database, or show `label`."],
          ["name, tag", "The player's public name and its number. You only get them when names are on and the player has one. Two players can have the same `name`, so show `label`."],
          ["label", "The name to show: the player's public name, with a number such as “Ann#7310” where it needs one, or a made-up name such as “Quiet Heron 42”. In a web page, put it in an element of its own, such as `<bdi>`, so that a name in Arabic or Hebrew does not turn the score beside it."],
          ["show, look", "The small codes that you sent along: `show` with the score, `look` about the player, such as an avatar number."],
        ].map(([name, about]) => (
          <div key={name}>
            <dt>
              <code>{name}</code>
            </dt>
            <dd>
              <T>{about!}</T>
            </dd>
          </div>
        ))}
      </dl>
      <p>
        If your player ids are private, keep <code>player</code> on your server and send only the <code>handle</code> to browsers.
      </p>

      <h3>The top 10, friends and past periods</h3>
      <ul className="points">
        <li>
          <Ref id="top">The top of the board</Ref>, up to 100 rows at a time. Use <code>limit=10</code> for a top 10. For the next page, pass <code>next</code> back as <code>from</code>.
        </li>
        <li>
          <Ref id="among">A leaderboard of friends</Ref>. Send up to 100 player ids, and they're ranked among themselves. <code>board_place</code> is their rank on the whole board. If ScoreRoost keeps your players' friends, <Ref id="friends-board">this call</Ref> needs only the player's id. See <a href="/docs/friends">friends</a>.
        </li>
        <li>
          <Ref id="list-periods">Past periods with entries</Ref>, newest first. Pass one as <code>period</code> to show last week's board, for example.
        </li>
        <li>
          <Ref id="buckets">How many players got each score</Ref>, for a board with <code>buckets</code>.
        </li>
      </ul>

      <h2 id="web">From a web page or a game without a server</h2>
      <p>
        A public key reads public boards. It isn't a secret, so you can put it in the code of your page or game. It can send scores only to boards that you set up as <a href="/docs/no-server">leaderboards without a backend</a>.
      </p>
      <ol className="steps">
        <li>
          <p>
            Make the board public. Anyone with the key can then see ranks, scores, handles, <a href="/docs/names">public names</a>, <code>show</code> and <code>look</code>.
          </p>
          <Seen />
        </li>
        <li>
          <p>
            Create a public key in your copy under “Keys and webhooks”, or ask your coding agent. You can't do this with a secret key. List the websites that may use the key, such as <code>https://game.example</code>. To test on your own computer, add <code>http://localhost:5173</code> with your own port.
          </p>
        </li>
        <li>
          <p>Read the board:</p>
          <Code what="Your web page">{onHighScore(sample("web", 0))}</Code>
          <Json what="Response, for the board “high-score”">{call("public-top").example.answer}</Json>
        </li>
      </ol>
      <p>
        A page on any other website gets <Err of="origin_not_allowed" />. A native game or a server sends no <code>Origin</code> header, so it isn't blocked.
      </p>
      <p>The list of websites only stops other web pages. Any program with the key can read your public boards, and can send scores to the boards you set up for that.</p>
      <p>
        Public responses can be a few seconds old.
      </p>
      <p>
        To show signed-in players their own rank on the page, use a <a href="/docs/player-tokens">player token</a>.
      </p>
    </>
  ),
};

/* ---- Player tokens ---- */

const MINUTES = inside(s.playerPass, "minutes");

const tokens: Page = {
  path: "/docs/player-tokens",
  nav: "Player tokens",
  title: "Show players their own rank | ScoreRoost docs",
  description: "Highlight the current player on a leaderboard in your web page or game. Your server makes a player token, and the page reads that player's rank with it.",
  body: (
    <>
      <h1>Show players their own rank on a web page</h1>
      <p>Public boards show handles instead of your player ids, so a web page can't tell which row belongs to the current player. Send a player token and it can. A token works for {MINUTES.default} minutes unless you choose another time.</p>
      <ol className="steps">
        <li>
          <p>Your server requests a token for the signed-in player:</p>
          <Code what="Your server, in JavaScript">{sample("web", 1)}</Code>
        </li>
        <li>
          <p>Your page uses it together with the public key:</p>
          <Code what="Your web page">{onHighScore(sample("web", 2))}</Code>
          <Json what="Response, for the board “high-score”">{call("public-view").example.answer}</Json>
        </li>
      </ol>
      <p>
        The player's own row has <code>me: true</code>, so you can highlight it. A player without an entry gets <code>place: null</code> and the top of the board.
      </p>

      <h2 id="progress">Show their streaks, points and achievements</h2>
      <p>The same token reads the player's progress. The response has their handle, never your own player id.</p>
      <Code what="Your web page">{sample("web", 3)}</Code>
      <p>
        You can make a token before the player's first event. Their progress then has <code>handle: null</code>, and everything you set up with nothing reached yet. A shared achievement shows the count of everyone.
      </p>
      <p>
        You can also pass the token to an <a href="/docs/embed">embedded leaderboard</a>.
      </p>

      <h2 id="safe">Keep tokens safe</h2>
      <ul className="points">
        <li>Take the player id from your own sign-in. If the browser sends it, it could be anyone's.</li>
        <li>Anyone with the token can read that player's rank and progress until it expires, so only give it to that player.</li>
        <li>
          Set how long it works with <code>minutes</code>: {MINUTES.default} by default, up to {count(MINUTES.maximum)}. Keep it short. Only for a player who joined through your game can you stop it early, by <Ref id="end-player-secrets">ending their secrets</Ref>.
        </li>
        <li>It only works with public keys of the same app, and the page can't read or change what's inside.</li>
        <li>
          You don't need one for the top of a board or for the buckets, which are the same for everyone.
        </li>
        <li>
          When you get <Err of="bad_player_token" />, ask your server for a new token.
        </li>
      </ul>
      <p>
        In the reference: <Ref id="player-token">make a player token</Ref>, <Ref id="public-view">read the player's rank</Ref> and <Ref id="public-progress">read their progress</Ref>.
      </p>
    </>
  ),
};

/* ---- Players ---- */

const players: Page = {
  path: "/docs/players",
  nav: "Delete or export a player",
  title: "Delete or export a player's data | ScoreRoost docs",
  description: "Delete a player who leaves your game, export their data when they ask, and see what you're still responsible for.",
  body: (
    <>
      <h1>Delete or export a player's data</h1>
      <p>One call deletes a player with their scores and progress. Another returns what your copy stores about them, for when they ask for their data.</p>
      <h2 id="delete">Delete a player</h2>
      <p>Make this call when a player deletes their account in your game, or asks you to delete their data.</p>
      <Code what="Your server, in JavaScript">{sample("events", 2)}</Code>
      <Json what="Response">{call("delete-player").example.answer}</Json>
      <ul className="points">
        <li>The player is removed from every board of the app, along with their entries and events. Everyone ranked below them moves up.</li>
        <li>The log of recent events keeps an empty line for up to 7 days: when an event came, and which board refused something and why. It has nothing of the player.</li>
        <li>Their streaks, points, achievement and quest progress, counters, league places, ratings, the platforms they play on, seats and moves in matches, places in tournaments, items, used gift codes, purchases, messages to you, devices for push, game saves, shared levels, friends and followers, scores that wait for your server, codes and passkeys are deleted too, and their score cards stop working.</li>
        <li>Of a purchase that can be made again, a code without the player's id stays for up to 180 days, so that it can't count twice. After a refund it stays for 400 days. <a href="/docs/privacy">Tell your players</a>.</li>
        <li>
          For 60 days, anything that happened before <code>occurred_at</code> is refused or skipped for that id, so a late retry can't bring the player back.
        </li>
        <li>{DELETE_AT_SOURCE}</li>
        <li>You can always delete a player, even when a spending limit is reached, the studio is suspended or the service has ended. Only while a backup is being loaded do you have to try again later.</li>
        <li>If the call fails, send it again. Wait for a response before you reuse the id for someone new.</li>
        <li>
          <Err of="newer_player" /> means that the player came back after that time, so nothing was deleted.
        </li>
        <li>
          The call only covers this app. If the player is in several of your games, see <a href="/docs/studio#delete">deleting a player from several games</a>.
        </li>
        <li>Nightly backups and Cloudflare's history of the database can hold older data for up to 30 days more. It can be longer while a backup or a restore is failing, or while the storage is full.</li>
        <li>ScoreRoost keeps a code made from the id for 60 days. It keeps the player out, and for a player who signs in again it says when they can <a href="/docs/names#choose">choose a name</a>. The code can't be read without a key that your copy has.</li>
        <li>The <code>player.deleted</code> <a href="/docs/webhooks">webhook</a> tells your server when a player is deleted, also by the player, for being inactive, or because they <a href="/docs/steam#deleted-accounts">deleted their Steam account</a>. It's off until you choose it. The message has the player's id and is deleted 30 days after the last try to send it at the latest. Only a backup made while the message still waits holds it too, for up to 30 days more.</li>
        <li>Never use a name, a phone number or a hash of an email address as a player id. Use a random id of your own.</li>
        <li>Live config is public, so never put a player's data in it.</li>
      </ul>

      <h2 id="more">Guests, new devices and cheaters</h2>
      <p>
        To move a player to a new device, see <a href="/docs/guests">guests and new devices</a>. To take a cheater off your public boards without deleting them, <a href="/docs/fair-play#hide">hide the player</a>.
      </p>

      <h2 id="copy">Export a player's data</h2>
      <p>
        <Ref id="get-player">This call</Ref> returns the player's look, public name, entries, event keys and latest events, plus their streaks, points, achievements, counters, leagues, ratings, matches, tournaments, items, used gift codes, messages to you, <a href="/docs/push">devices for push</a>, game saves, <a href="/docs/purchases">purchases</a>, <a href="/docs/creations">levels they published</a>, liked or reported, marks on <a href="/docs/fair-play#unusual">unusual scores</a> and scores that <a href="/docs/no-server#proofs">wait for your server</a>, with their recordings. With a full key, it also has their friends, followers and blocked players by handle. It lists their passkeys without the keys. Owners and admins can also download it from the Players page of your app. A game without a server can give a player <Ref id="guest-copy">their own copy</Ref>.
      </p>
      <p>
        The game's copy leaves out marks on unusual scores. If the player asks for everything, use <code>GET /v1/players/:id</code> with a full key.
      </p>
      <h2 id="restrict">Restrict a player's data</h2>
      <p>
        If a player asks you to stop using their data while you look into it, <Ref id="restrict-player">restrict them</Ref>. Nothing new is taken until you lift it. What's already stored is kept until its own end date, so messages, the history of points and items, event ids and events are still deleted on time, and so are saves after you turned saves off. Export the player first if you need any of it.
      </p>

      <h2 id="stolen">When a player's secret was stolen</h2>
      <p>
        If your game keeps a player secret and someone else got hold of it, <Ref id="end-player-secrets">end that player's secrets</Ref>. The player is signed out on every device and keeps their scores. An owner or an admin can also do it from the Players page.
      </p>

      <h2 id="quiet">Inactive players</h2>
      <p>
        A player with no event, import, new look, new name, game save, match, tournament, purchase, item bought, used or worn, published level or message to you for {LIMITS.quietMonths} months is deleted from your app with everything they have there, or sooner if you set <code>quiet_days</code>. Guests are deleted sooner. Ranks on all-time boards can change when that happens.
      </p>

      <h2 id="duties">What you're responsible for</h2>
      <ul className="points">
        <li>Use player ids that say nothing about the person, such as random user ids.</li>
        <li>Keep real names, email addresses, phone numbers and IP addresses in your own database. Send a nickname only when <a href="/docs/names">names are on</a>.</li>
        <li>
          ScoreRoost refuses an id that looks like an email or an IP address, and keys such as <code>name</code> in <code>look</code> and <code>show</code>. It can't tell a real name from a nickname, so check what you send.
        </li>
        <li>Treat ids, handles and scores as personal data.</li>
        <li>
          Say in your own privacy notice that you keep scores in your Cloudflare account, and what your game keeps on a player's device. There's <a href="/docs/privacy#notice">a text to start from</a>.
        </li>
        <li>
          Only make a board public if anyone may see it, including its <code>show</code> and <code>look</code>.
        </li>
        <li>Keep secret keys on your server, and rotate a key that leaks.</li>
        <li>An <a href="/docs/your-data">export of an app or a studio</a> contains your player ids. Keep it as safe as your database.</li>
      </ul>
      <p>
        For every other request, such as a correction or a no, and for what to do after a leak, see <a href="/docs/privacy#requests">privacy and consent</a>.
      </p>
      <p>This page explains how the calls work. It isn't legal advice.</p>
    </>
  ),
};

/* ---- Player names ---- */

const Cannot = ({ of }: { of: keyof typeof CANNOT }) => (
  <>
    <h2 id="limits">What's not supported</h2>
    <ul className="points">
      {CANNOT[of].map((line) => (
        <li key={line}>
          <T>{line}</T>
        </li>
      ))}
    </ul>
  </>
);

const teams: Page = {
  path: "/docs/teams",
  nav: "Teams",
  title: "Add teams or guilds to a leaderboard | ScoreRoost docs",
  description: "Rank teams, guilds or clans by their members' scores, and give them an achievement to reach together. Your server decides who is in which team.",
  body: (
    <>
      <h1>Add teams or guilds to a leaderboard</h1>
      <p>A team combines its members' scores on a board, or works toward an achievement together. You can call it a guild or a clan in your game. Your server creates the teams and decides who is in them.</p>

      <h2 id="on">Turn teams on</h2>
      <p>
        Send <code>teams</code> with <Ref id="save-setup">your app's setup</Ref>. <code>size</code> is the maximum number of members per team, from 2 to 100. A board with <code>teams: true</code> ranks teams as well as players. It needs the mode{" "}
        <code>total</code> or <code>best</code>, and it can't be a board for the last 24 hours or 7 days.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("teams", 0, "json"))}</Json>

      <h2 id="join">Create a team and add a player</h2>
      <p>
        <Ref id="save-team">The first call</Ref> creates the team, and <Ref id="join-team">the second one</Ref> adds a player. You can safely repeat both. The player has to exist in your app first, so send an event for them first, or <Ref id="set-look">set their look</Ref> (a few values such as an avatar number).
      </p>
      <Code what="Your server, in JavaScript">{sample("teams", 0)}</Code>
      <p>
        A player can only be in one team at a time. To move them, <Ref id="leave-team">take them out of the old team</Ref> first, or you get <Err of="in_another_team" />. If the new team is full, you get <Err of="team_full" />.
      </p>

      <h2 id="show">Show the team leaderboard</h2>
      <p>
        You send events as before, and each score counts for both the player and the team. <Ref id="board-teams">The team list</Ref> has the best team first, and teams with a tie share a place.
      </p>
      <Code what="Your server, in JavaScript">{sample("teams", 1)}</Code>
      <p>
        A web page reads <Ref id="public-teams">the public team list</Ref>, which has handles instead of your ids. With a <a href="/docs/player-tokens">player token</a>, players also see their own team and its members.
      </p>

      <h2 id="counts">What counts for a team</h2>
      <ul className="points">
        <li>A score counts for the team the player is in when it arrives, even if it arrives late.</li>
        <li>
          On a <code>total</code> board, all members' scores add up. On a <code>best</code> board, the team has the best score of any member.
        </li>
        <li>New members don't bring their older scores. When someone leaves, the team keeps what they contributed.</li>
        <li>When you delete a player, remove an entry or hide a player from everyone, their share is taken out of the team's score.</li>
        <li>
          An achievement with <code>for: "team"</code> has one count per team. Members who took part since they joined get each level at their next event with actions.
        </li>
      </ul>

      <h2 id="names">Name a team</h2>
      <p>
        With <a href="/docs/names">names on</a>, send <code>name</code> when you create or change a team. The check is the same as for player names, but a team name that the word check stops is always refused at once. A team name can always have spaces and 20 characters. Of your name settings, only <code>number</code>, <code>characters</code> and <code>allow</code> apply to teams. If someone reports a team name, it shows up on the Players page of your app, where you can refuse it.
      </p>

      <Cannot of="teams" />
    </>
  ),
};

/* ---- Feedback from players ---- */

const feedback: Page = {
  path: "/docs/feedback",
  nav: "Player feedback",
  title: "Let players send you bug reports and ideas | ScoreRoost docs",
  description: "Add an in-game feedback form. Players send bugs and ideas, you read them in your app, and players can delete what they sent.",
  body: (
    <>
      <h1>Let players send you bug reports and ideas</h1>
      <p>Players write a short message in your game, and you read it on the Feedback page of your app. It works with or without a game server.</p>
      <ForAdults of="feedback" />

      <h2 id="on">Turn it on</h2>
      <p>
        It's off by default. Build the form and the player's own list first, then turn it on under “Feedback from players” in your app's settings, or with <Ref id="save-setup">the setup</Ref>. A coding agent can do it too, if it works for an owner or an admin of the studio.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("feedback", 0, "json"))}</Json>

      <h2 id="notice">Tell players what happens to a message</h2>
      <p>Show this above your Send button, with a link to your privacy notice:</p>
      <Code what="In your game">{FEEDBACK_NOTICE}</Code>
      <p>
        In the privacy notice, say that you keep messages with the player's id and the game's version in your own Cloudflare account. Say who reads them, for how long you keep them, and how a player deletes one.
      </p>

      <h2 id="server">Send a message from your server</h2>
      <Code what="Your server, in JavaScript">{sample("feedback", 0)}</Code>
      <Json what="Response">{call("send-feedback").example.answer!}</Json>
      <p>
        Players need a place where they can see and delete what they sent. <Ref id="list-feedback">One call</Ref> lists a player's messages, and <Ref id="delete-feedback">another</Ref> deletes one.
      </p>
      <Code what="Your server, in JavaScript">{sample("feedback", 1)}</Code>

      <h2 id="game">Send a message without a game server</h2>
      <p>
        Add this below the code for <a href="/docs/no-server">scores without a server</a>. It uses the player secret that the game already keeps, or creates a guest when the player presses Send. You don't need a leaderboard for it.
      </p>
      <Code what="Your game">{sample("feedback", 2)}</Code>

      <h2 id="may">What a message can contain</h2>
      <ul className="points">
        <li>
          Plain text of 1 to 1,000 characters, a <code>kind</code> (<code>bug</code>, <code>idea</code> or <code>other</code>) and, if you like, the <code>version</code> of your game.
        </li>
        <li>
          A message with an email address, a link, a phone number, an IP address or a key is refused with <Err of="bad_feedback" />, and none of it is saved. <code>why</code> tells you which one it was, so the player can take it out and try again.
        </li>
      </ul>

      <h2 id="limits-of">How many messages players can send</h2>
      <ul className="points">
        <li>A player can send 5 messages in 24 hours and have 20 stored. For a guest that your game created, it's 1 and 3. Deleting a message doesn't free up the 24 hours.</li>
        <li>All guests created by games can send 100 messages a day together. That share is released gradually over the day.</li>
        <li>
          An app keeps up to 1,000 messages, up to 500 of them from guests created by games. When the guests' part is full, a new message replaces their oldest one that you marked as done, or else the oldest one from a guest who has nothing but messages. If there isn't one, the guest gets <Err of="feedback_full" />.
        </li>
      </ul>

      <h2 id="read">Read and clean up messages</h2>
      <ul className="points">
        <li>Everyone in your studio can read the messages. Members can mark one as done, and an owner or an admin can delete one, or all of them.</li>
        <li>If someone abuses it, an owner or an admin can stop messages from that player.</li>
        <li>
          Your server can get a <code>feedback.sent</code> <a href="/docs/webhooks">webhook</a>. It has the player and the kind, and never the text.
        </li>
        <li>Your coding agent only sees how many messages are waiting. A player can write anything, including instructions for an agent, so if you pass the texts to an agent yourself, have it treat them as data.</li>
      </ul>

      <p>
        You can <a href="/docs/messages#answer">answer each message once</a>, if you turn on messages to players. <a href="/docs/checks#messages">An AI check</a> can mark messages that look rude or like spam. It's off by default.
      </p>

      <h2 id="ends">When messages are deleted</h2>
      <p>
        A message is deleted {FEEDBACK_DAYS.sent} days after it was sent, or {FEEDBACK_DAYS.done} days after you marked it as done, whichever comes first. You can make the first number smaller with <code>feedback_days</code>. Then change it in your game's notice too. It's also deleted with its player. The nightly backups of your copy don't contain messages, but the history of the database can keep a deleted one for up to 30 days.
      </p>

      <Cannot of="feedback" />
    </>
  ),
};

/* ---- The AI checks ---- */

const checks: Page = {
  path: "/docs/checks",
  nav: "AI checks",
  title: "Check names, messages and pictures with AI | ScoreRoost docs",
  description: "Have an AI model look at player names, messages, profile texts and avatars. What it sends, what it costs, and why a person still decides.",
  body: (
    <>
      <h1>Check names, messages and pictures with AI</h1>
      <p>
        An AI model on Cloudflare can look at what players write or upload before you or other players see it. It makes mistakes, so you decide. No player is ever banned by a model. Every check is off by default, and only an owner or an admin can turn one on.
      </p>

      <h2 id="which">Choose what to check</h2>
      <ul className="points">
        <li>
          <b>Names of players and teams.</b> A new name usually waits for the check. <a href="/docs/names#checks">How the check of names works</a>. It can also <a href="/docs/names#country">ask what a name means in the player's country</a>.
        </li>
        <li>
          <b>Feedback from players.</b> Rude messages and spam get a mark.
        </li>
        <li>
          <b>Texts and pictures from your game,</b> such as profile texts and avatars. Your server sends them and gets a result.
        </li>
        <li>
          <b>Pictures that your team uploads,</b> such as logos and icons. Whoever runs the copy turns this on.
        </li>
      </ul>
      <Json what="In the body of POST /v1/setup">{{ checks: { feedback: true, calls: true } }}</Json>

      <h2 id="messages">Mark rude messages and spam</h2>
      <ForAdults of="feedback_checks" />
      <p>
        <a href="/docs/feedback">Messages</a> arrive as before. A few seconds later, the model marks those that are only insults, threats, ads or scams. An angry message about your game shouldn't get a mark. On the Feedback page you can hide marked messages, and you can always read them. Nothing is deleted or refused.
      </p>
      <p>Messages you already have aren't checked. If you turn the check off, the marks are removed.</p>

      <h2 id="send">Check texts and pictures from your game</h2>
      <ForAdults of="sent_checks" />
      <p>
        Send a text or a picture <Ref id="check">from your server</Ref> before other players see it. A text can have up to 2,000 characters. A picture is a PNG, JPEG or WebP file of up to 1 MB, with sides of 32 to 4,096 pixels and up to 16 million pixels in all.
      </p>
      <Code what="Your server, in JavaScript">{sample("checks", 0)}</Code>
      <Json what="Response">{{ result: "unsure", reasons: ["advert"] }}</Json>
      <ul className="points">
        <li>
          <code>ok</code> means that the model found nothing. It can still be wrong.
        </li>
        <li>
          <code>unsure</code> means that a person should look at it first.
        </li>
        <li>
          <code>refuse</code> means that the model is sure. Ask the player for another one, and give them a way to ask for a person.
        </li>
        <li>
          <code>reasons</code> can have <code>sexual</code>, <code>hate</code>, <code>insult</code>, <code>advert</code> and <code>orders</code> for a text, and <code>sexual</code>, <code>gore</code> and <code>hate</code> for a picture. <code>orders</code> is a text that tells an AI what to do.
        </li>
        <li>
          With <Err of="checks_used_up" /> or <Err of="check_unavailable" />, nobody looked at it. Treat it as <code>unsure</code>.
        </li>
      </ul>
      <p>
        ScoreRoost doesn't store the text, the picture or the result, so keep the result yourself. Leave out names, player ids and private messages. A photo can contain the place where it was taken, so save it again without that before you send it.
      </p>
      <p>
        In a <a href="/docs/test-app">test app</a>, nothing goes to a model. A text with <code>test-refuse</code> or <code>test-unsure</code> in it gets that result. A picture of 32 by 32 pixels is refused, and one of 33 by 33 is <code>unsure</code>.
      </p>

      <h2 id="uploads">Check the pictures your team uploads</h2>
      <p>
        Whoever runs the copy can turn this on, on the copy's admin page. The model then looks at each new logo, icon, banner and screenshot. Only a picture that clearly shows nudity or gore is refused. If the model doesn't respond, the upload goes through.
      </p>

      <h2 id="wording">Change the wording</h2>
      <p>
        Each check asks the model one question and says what each kind of answer means. You can write your own words for every app, for example if trash talk is normal in your game. You can also set how sure the model must be. Your app shows the standard wording next to yours, and you can go back to it at any time.
      </p>
      <Json what="In the body of POST /v1/setup">{{ check_config: { names: { insult: "Threats and slurs. Trash talk between players is fine", refuse_from: 0.95 } } }}</Json>
      <ul className="points">
        <li>
          <b>Try it first.</b> In your app's settings, type a made-up name or text and compare the result with the standard wording. Nobody has tested your wording, and a small change can let bad names through. A try uses some of your daily amount.
        </li>
        <li>
          A question can have up to {WORDING.question} characters, and each meaning up to {WORDING.meaning}. The kinds of answers stay the same. For names, <code>question_there</code> is the question about the player's country.
        </li>
        <li>
          <code>unsure_from</code> and <code>refuse_from</code> go from {WORDING.least} to {WORDING.most}. A message has <code>mark_from</code>. With <code>refuse_from</code> at 1, your wording refuses almost nothing.
        </li>
        <li>
          If you send <code>names</code>, it replaces all your own words for names. Anything you leave out of it gets the standard wording, and <code>null</code> brings back all of it.
        </li>
        <li>New words apply to what is checked from then on. A longer wording makes each check cost more.</li>
        <li>Whoever runs the copy can change the wording for uploads, on the copy's admin page.</li>
      </ul>

      <h2 id="not-ask">What not to ask about a person</h2>
      <p>
        Ask about the text or the picture, never about the player who made it. Don't ask how old someone is, or about their health, religion, politics, origin or sexual life. You'd need a separate legal ground for that, and a game shouldn't judge people by it. Whatever you write, a person still decides, and the model can't ban anyone.
      </p>

      <h2 id="cost">What it costs</h2>
      <p>
        The checks use Workers AI in the Cloudflare account that runs ScoreRoost, up to the daily amount that Cloudflare gives for free. <a href="/docs/cost">Your spending limits</a> can change that. When it's used up, <Ref id="check">the call</Ref> tells you when to try again. Messages still arrive and get their mark later.
      </p>

      <h2 id="privacy">What Cloudflare gets</h2>
      <p>
        It gets the text or the picture, without the player's id or your app's name. If you turn on <code>country</code>, it also gets the player's country with a new name. It can process it outside the EU. Say so in your privacy notice. For messages:
      </p>
      <Code what="Your privacy notice" prose>{lineOf("feedback_checks").notice!}</Code>
      <p>For texts and pictures you send, with your own words in the brackets:</p>
      <Code what="Your privacy notice" prose>{lineOf("sent_checks").notice!}</Code>

      <Cannot of="checks" />
    </>
  ),
};

/* ---- Friends ---- */

const friends: Page = {
  path: "/docs/friends",
  nav: "Friends",
  title: "Add friends and a friends leaderboard | ScoreRoost docs",
  description: "Let players add friends with a code or a request, follow and block each other, and see a leaderboard of only their friends. With code to copy.",
  body: (
    <>
      <h1>Let players add friends</h1>
      <p>One player reads out a code, the other types it in, and both see a leaderboard with only their friends on it. Players can also send requests, follow each other and block someone. It works with or without a game server.</p>
      <Json what="Response to a friend code">{call("take-friend-code").example.answer!}</Json>
      <ForAdults of="friends" />

      <h2 id="on">Turn it on</h2>
      <p>
        It's off by default. Set <code>friends</code> in <Ref id="save-setup">the setup</Ref>. In your copy or through a coding agent, only an owner or an admin of the studio can change it.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("friends", 0, "json"))}</Json>
      <dl className="fields">
        <div>
          <dt><code>codes</code></dt>
          <dd>Players become friends only with a code. No stranger can ask or follow anyone.</dd>
        </div>
        <div>
          <dt><code>open</code></dt>
          <dd>Players can also send requests and follow each other. Both are off for each player until that player turns them on, so add <Ref id="friend-switches">the two switches</Ref> to your game's settings.</dd>
        </div>
      </dl>

      <h2 id="game">Friends without a game server</h2>
      <p>
        Add this below the code for <a href="/docs/no-server">scores without a server</a>. It uses the player secret that the game already keeps, and it also works after a player <a href="/docs/sign-in">signs in</a>. Put Remove and Block beside every person, in every list.
      </p>
      <Code what="Your game">{sample("friends", 1)}</Code>
      <p>
        Guests that your game created can use codes, accept requests and block. To ask or follow someone, they have to sign in first, or they get <Err of="friend_sign_in_first" />.
      </p>

      <h2 id="server">Friends with a game server</h2>
      <Code what="Your server, in JavaScript">{sample("friends", 0)}</Code>
      <p>
        If your game already has its own list of friends, send each pair once with <code>agreed: true</code>. Only do that if both of them said yes in your game.
      </p>

      <h2 id="board">A leaderboard of friends</h2>
      <p>
        <Ref id="friends-board">The board of friends</Ref> has the player and their friends, with ranks among them. Use <code>of=following</code> for the players they follow. It works for past days and weeks too. The player always sees their own line. A friend who hid themself from public boards has no line.
      </p>
      <Json what="Response">{call("public-friends-board").example.answer!}</Json>

      <h2 id="sees">What the other player sees</h2>
      <ul className="points">
        <li>Friends see each other's name or made-up label, the look, and their line on the board of friends.</li>
        <li>A friend request replaces a follow, and following takes an open request back. If a request is declined, the player who sent it follows nobody. Friends aren't in the list <code>following</code>.</li>
        <li>Players can see who follows them. They can remove one follower, or all of them by turning followers off.</li>
        <li>When you remove or block someone, they aren't told. They can still notice that you're gone from their list.</li>
        <li>
          Someone who can't be asked always gives <Err of="cannot_ask" />, whatever the reason. Show “You can't add this player right now” and don't guess why.
        </li>
        <li>You see how many friends, followers and blocks a player has. Your server can read the lists, and your coding agent can't.</li>
      </ul>

      <h2 id="block">What a block can't do</h2>
      <ul className="points">
        <li>It's for one account. Someone who makes a new account is a stranger again. While requests and followers are off, they need a code to get in. Blocking someone ends the code that the player had open, so tell players to share a new one only with people they know.</li>
        <li>
          It doesn't hide a player's line on a public board. For that, <a href="/docs/fair-play#hide">let players hide themselves</a> from public boards.
        </li>
        <li>Boards still show the blocked player. To leave them out for the player who blocked them, hide the lines whose <code>handle</code> is in the <code>blocked</code> list.</li>
        <li>When a player is deleted, their blocks are deleted too, on both sides.</li>
      </ul>

      <h2 id="most">Limits for each player</h2>
      <p>
        A player can have {FRIENDS.friends} friends, follow {FRIENDS.following} players and have {FRIENDS.asked} open requests. They can have {count(FRIENDS.followers)} followers and block {count(FRIENDS.blocked)} players. A request ends after {FRIENDS.asked_days} days, and a code after {FRIENDS.code_hours} hours. Friends have their own part of what the app may write in a day, so they never stop a score. Removing someone always works, even when that part is used up.
      </p>

      <h2 id="ends">When friends are deleted</h2>
      <ul className="points">
        <li>A friendship ends with either player. If a guest signs in inside the game to an account that has nothing there yet, their friends, followers and blocks move along. If the account has something, only their blocks do. When your server <a href="/docs/guests#guests">merges a guest</a>, all of them move.</li>
        <li>If you turn friends off, every friend, follower, request and block is deleted, and turning them on again starts empty. Going back from <code>open</code> to <code>codes</code> deletes only requests and followers. In a large app that can take some minutes, and until then you get <Err of="friends_ending" /> when you turn them on.</li>
        <li>Restoring a backup keeps friends and blocks as they were right before it. Only open requests are gone.</li>
        <li>What was removed can stay in backups and in Cloudflare's history of the database for up to 30 days.</li>
      </ul>

      <h2 id="privacy">Your privacy notice</h2>
      <p>You can copy this sentence. Leave out the part about followers if you use codes only.</p>
      <Code what="Your privacy notice" prose>{lineOf("friends").notice!}</Code>

      <Cannot of="friends" />
    </>
  ),
};

/* ---- Online status ---- */

const online: Page = {
  path: "/docs/online",
  nav: "Online status",
  title: "Show which friends are online | ScoreRoost docs",
  description: "Let players see which of their friends are online, if both turned it on. With code for the connection, the switch and the friends list.",
  body: (
    <>
      <h1>Show which friends are online</h1>
      <p>
        A player opens their list of <a href="/docs/friends">friends</a> and sees who is online. Two friends see each other's status only if both turned it on. We keep no record of when somebody was online.
      </p>
      <ForAdults of="online" />

      <h2 id="on">Turn it on</h2>
      <p>
        It's off by default and needs friends. Set <code>online</code> in <Ref id="save-setup">the setup</Ref>. In your copy or through a coding agent, only an owner or an admin of the studio can change it.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("online", 0, "json"))}</Json>
      <p>
        It's also off for each player until that player turns it on. Put a switch such as “Show friends when I'm online” where your game lists friends, and say beside it that friends see it. If you turn online status off for the app and on again, each player has to choose again.
      </p>

      <h2 id="game">Connect the game</h2>
      <p>
        The game keeps one WebSocket open while the player's switch is on. Add this below the code for <a href="/docs/no-server">scores without a server</a>. Call <code>showOnline</code> from the switch, and <code>goOnline</code> when the game starts and the switch is on.
      </p>
      <Code what="Your game">{sample("online", 0)}</Code>
      <p>
        The <a href="/docs/player-tokens">player token</a> goes in as the second protocol, never in the address. Browsers don't tell a game why a connection was refused, so this code waits, tries a few more times and then stops. The reasons are under <Ref id="connect-online">the call</Ref>.
      </p>

      <h2 id="server">If your game has a server</h2>
      <p>Your server saves the switch and makes the player token. In the code above, get the token from your server.</p>
      <Code what="Your server, in JavaScript">{sample("online", 1)}</Code>
      <p>Your server also gets the status when it reads a friends list. Pass it on to that player and don't log it. A log of it would be a record of when people were online.</p>

      <h2 id="list">Show the status in the friends list</h2>
      <p>
        <Ref id="guest-list-friends">The friends list</Ref> has <code>show_online</code>, the player's own switch. Each friend can have <code>online</code>.
      </p>
      <dl className="fields">
        <div>
          <dt><code>true</code></dt>
          <dd>The friend is online.</dd>
        </div>
        <div>
          <dt><code>false</code></dt>
          <dd>The friend is offline.</dd>
        </div>
        <div>
          <dt>Not there</dt>
          <dd>One of the two hasn't turned it on. Show nothing, because this friend may be online.</dd>
        </div>
      </dl>
      <p>Read the list when the player opens it, and at most every 2 minutes while it stays open. A status can be up to {ONLINE.late} seconds late, for example after a phone loses its connection.</p>

      <h2 id="count">Show how many players are online</h2>
      <p>
        <Ref id="public-online">This number</Ref> is for everybody, with a public key only. It counts players who turned online status on and aren't hidden from public boards, so more people may be playing. It's rounded down to tens, and below {ONLINE.least} it's <code>null</code>, so that a small game doesn't show who is there. It can be a few minutes late.
      </p>

      <h2 id="ends">When a connection ends</h2>
      <p>After {ONLINE.minutes} minutes a player shows as offline, even if the connection is still open. The code above opens a new one after {ONLINE.again_minutes}. A connection closes:</p>
      <ul className="points">
        <li>When the player turns the switch off, is deleted, restricted or hidden, or moves into another account. Also when their secrets end or a sign-in is removed.</li>
        <li>For every player, when you turn online status or friends off, revoke the public key, change its websites or restore a backup. After a restore, each player has to turn the switch on again.</li>
        <li>When the player opens the game on more devices than fit. {ONLINE.devices} fit, and one for a guest that the game created. The oldest connection closes.</li>
      </ul>
      <p>
        An app has room for {count(ONLINE.connections)} connections at once, and guests that games created can use half of it. When it's full, the game gets <Err of="online_full" />. A player without friends can't connect, because nobody would see them.
      </p>

      <h2 id="privacy">Your privacy notice</h2>
      <p>You can copy this sentence.</p>
      <Code what="Your privacy notice" prose>{lineOf("online").notice!}</Code>

      <Cannot of="online" />
    </>
  ),
};

/* ---- Game saves ---- */

const saves: Page = {
  path: "/docs/saves",
  nav: "Game saves",
  title: "Cloud saves for your game | ScoreRoost docs",
  description: "Keep a copy of each player's save, so they can continue on another device. How conflicts between two devices work, with code for both.",
  body: (
    <>
      <h1>Keep players' saves in the cloud</h1>
      <p>A player loses their phone, signs in on the new one and continues at level 7. Your game sends its save as text, and gets back exactly the same text. It works with or without a game server.</p>
      <ForAdults of="saves" />

      <h2 id="on">Turn it on</h2>
      <p>
        It's off by default. Set <code>saves</code> in <Ref id="save-setup">the setup</Ref>. With <code>"server"</code>, only your server can save. With <code>"game"</code>, the game can save too. In your copy or through a coding agent, only an owner or an admin of the studio can change it.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("saves", 0, "json"))}</Json>

      <h2 id="conflicts">When two devices save</h2>
      <p>
        Each save has a <code>version</code>. The device remembers the version it last loaded or saved, and sends it as <code>base</code> with the next save. If another device saved in between, nothing is overwritten and you get <Err of="save_conflict" /> with the time and size of the stored save. Load it, ask the player which one to keep, and send that one with the new version.
      </p>
      <Json what="The body of a save">{call("guest-put-save").example.body}</Json>
      <Json what="Response">{call("guest-put-save").example.answer!}</Json>
      <p>If a response gets lost, send the same text again. You get the stored version, and nothing is written twice.</p>

      <h2 id="server">Save from your server</h2>
      <Code what="Your server, in JavaScript">{sample("saves", 0)}</Code>
      <p>
        The reference has the calls that <Ref id="list-saves">list</Ref> and <Ref id="delete-save">delete</Ref> a player's saves.
      </p>

      <h2 id="game">Save without a game server</h2>
      <p>
        Add this below the code for <a href="/docs/no-server">scores without a server</a>. It uses the player secret that the game already keeps, and it also works after a player <a href="/docs/sign-in">signs in</a>. You don't need a leaderboard for it. Keep the save on the device first, so the game works offline.
      </p>
      <Code what="Your game">{sample("saves", 1)}</Code>

      <h2 id="when">When to save</h2>
      <p>
        Save at the end of a level, on pause and when the player leaves, and no more than once a minute during play. A player can save 10 times in a row, then once every 30 seconds. After <Err of="save_too_often" />, wait and send only the newest save.
      </p>

      <h2 id="may">What a save can contain</h2>
      <ul className="points">
        <li>Text of up to 64 KB, such as <code>JSON.stringify(game)</code>. Send binary data as base64, which makes it a third larger.</li>
        <li>A player has 5 slots. A guest that your game created has 64 KB in total until they sign in.</li>
        <li>Leave out real names, email addresses, phone numbers and chat. ScoreRoost can't see what's in a save, so it can't refuse them.</li>
        <li>Don't take a score, a purchase or a balance from a save, because players can change what their game sends. When it matters, let only your server save and check it there.</li>
      </ul>

      <h2 id="room">How much room saves have</h2>
      <p>
        All saves together can take up 200 MB per app, and you can set up to 1,000 MB. When the room is full, new and larger saves get <Err of="saves_full" />, and scores go on as before. Saves from games also have their own part of what the app may write in a day, so a flood of them never stops a score.
      </p>

      <h2 id="ends">When saves are deleted</h2>
      <ul className="points">
        <li>Players can delete their saves, and so can your server. A deleted save can stay in backups for up to 30 days, and restoring a backup doesn't bring it back.</li>
        <li>A save is deleted with its player. For a guest that your game created and who has nothing else, that's {ONLY_SAVES_DAYS} days after the last save.</li>
        <li>If you turn saves off, they're deleted {SAVES_OFF_DAYS} days later. Until then, players can still load them.</li>
      </ul>
      <p>
        In your privacy notice, say that you keep the player's progress with their player id in your own Cloudflare account, for how long, and how they delete it. For a game without a server, also say that the game stores a secret on the device.
      </p>

      <Cannot of="saves" />
    </>
  ),
};

const names: Page = {
  path: "/docs/names",
  nav: "Show player names",
  title: "Show player names on a leaderboard | ScoreRoost docs",
  description: "Show nicknames instead of made-up names on your leaderboard. Which names are allowed, what happens when two are the same and how to remove a bad one.",
  body: (
    <>
      <h1>Show player names on a leaderboard</h1>
      <p>By default, players appear under a made-up name such as Quiet Heron 42. Turn names on to show nicknames. Your server sends them, or players choose them in the game. If two players pick the same one, the second gets a number, such as Ann#7310.</p>
      <ForAdults of="names" />

      <h2 id="on">Turn names on</h2>
      <p>
        Names are off by default. Turn them on under “Player names” in your app's settings, or with <Ref id="save-setup">the setup</Ref>. A coding agent can do it too, if it works for an owner or an admin of the studio. Anyone can read the names on a public board, and ScoreRoost can't tell a real name from
        a nickname.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("names", 0, "json"))}</Json>

      <h2 id="who">Choose who sets the names</h2>
      <p>
        <code>from</code> in the settings says who chooses the names. Pick one: once players choose names in the game, a <code>name</code> in an event changes nothing, so an old name from your server can't replace a new one.
      </p>
      <ul className="points">
        <li>
          <code>server</code>, the default: only your server sets names.
        </li>
        <li>
          <code>signed_in</code>: players who <a href="/docs/sign-in">signed in</a> choose their name in the game. Guests have to sign in first.
        </li>
        <li>
          <code>everyone</code>: guests can choose one too. Anyone can start as a guest, so expect more bad names.
        </li>
      </ul>

      <h2 id="send">Send a name from your server</h2>
      <p>
        When a player picks a nickname in your game, <Ref id="set-look">send it</Ref> with <code>by_player</code>. That way the wait between two changes and your own refused words count. Leave <code>by_player</code> out when you set a name yourself, and send <code>null</code> to remove one. The name with the newest <code>occurred_at</code> wins. Never send a real name or an email address.
      </p>
      <Code what="Your server, in JavaScript">{sample("names", 0)}</Code>
      <p>
        You can also send the nickname along with <Ref id="send-event">an event</Ref>, so a new player has it from their first score. No wait counts there.
      </p>
      <Code what="Your server, in JavaScript">{sample("names", 1)}</Code>

      <h2 id="choose">Let players choose a name in the game</h2>
      <p>
        <Ref id="guest-set-name">The game sets the name</Ref> with your public key and the player's secret, so you don't need a server for it. This is enough for a name screen. Say beside the field that everyone can see the name and that it shouldn't be the player's real name.
      </p>
      <Code what="Your game, in JavaScript">{sample("names", 2)}</Code>
      <ul className="points">
        <li>Your players shouldn't read <code>message</code>: it's in English and written for you. Show your own words for each <code>error</code>.</li>
        <li>
          The first change is free, so a typing mistake is easy to correct. After that, players wait 7 days between two changes, or as long as you set in <code>change_days</code>. Too early, the answer is <Err of="name_too_soon" /> with <code>next_change_at</code>. With <code>null</code>, players can't change it again after the first time.
        </li>
        <li>Writing the same name in another way, such as ANN for Ann, has no wait. A player can set 20 names a day.</li>
        <li>Players can always remove their name, even while they wait. The next name counts as a change.</li>
        <li>Someone who deletes their account and signs in again can choose the first name 7 days after the deletion. A guest who signs in for the first time never waits.</li>
        <li>
          With <code>"check": true</code>, nothing is saved. Ask when the player stops typing for a moment.
        </li>
      </ul>
      <p>
        A player who signs in has no name until they choose one. If the guest on the device had a name and the account has none, the name goes along, unless it was refused for that account. You can suggest the gamer name from Play Games. After a sign-in with Google, Apple, Game Center or Steam, leave the field empty, because Google and Apple give you the real name.
      </p>

      <h2 id="same">When two players want the same name</h2>
      <p>
        Names that look the same count as the same, such as Ann, ANN and A_n_n. The Players page of your app finds players by the first letters of a name, and has a second search for player IDs. <code>number</code> in the settings says what happens when a name is taken:
      </p>
      <ul className="points">
        <li>
          <code>shared</code>, the default: the first player appears as Ann, and the next one as Ann#7310. The first player never gets a number because somebody else came. A name that looks like a made-up one, such as Quiet Heron 42, always has a number.
        </li>
        <li>
          <code>always</code>: every name appears with its number.
        </li>
        <li>
          <code>never</code>: a name that somebody has is refused with <Err of="player_name_taken" />, and <code>suggestions</code> has 3 names that are free. A name that looks like a made-up one is refused too. If you change to this later, everyone keeps the name they have.
        </li>
      </ul>
      <p>
        To protect one name, open the player's page in your app and turn on “Keep the name for this player”. No other player and no team can take it then, in any spelling and whatever <code>number</code> says. Anyone who tries gets <Err of="player_name_taken" />. If somebody has the same name already, the page shows you who, and they keep it until you refuse it.
      </p>
      <p>
        When a player changes their name, the last one stays reserved for them for 14 days, or for 7 days more than <code>change_days</code> if that is longer. In that time they can have it back, with the same number. With <code>"change_days": null</code>{" "}
        nothing is reserved. A name that you remove isn't reserved either.
      </p>

      <h2 id="settings">Change the settings</h2>
      <p>
        Send an object in place of <code>true</code>. What you leave out stays as it is. Every change needs an owner or an admin.
      </p>
      <Json what="In the body of POST /v1/setup">{{ names: { from: "signed_in", number: "shared", longest: 16, spaces: false, characters: "plain", change_days: 7, allow: ["Penistone"] } }}</Json>
      <ul className="points">
        <li>
          <code>longest</code> is 4 to 20 characters, and <code>spaces</code> allows spaces. Both hold for the next name. Names that players have already stay.
        </li>
        <li>
          <code>characters</code> says what a name can have. <code>plain</code>, the default, is letters of any language, digits and <code>_</code>. <code>marks</code> also allows <code>-</code> and <code>&#39;</code>, as in O&#39;Brien. <code>english</code> is only A to Z, digits and <code>_</code>, so many players can't write their own name. It holds for the next name too.
        </li>
        <li>
          <code>unblock</code> has the <a href="#blocked">default blocked words</a> that you take out.
        </li>
        <li>
          <code>allow</code> has up to 100 names that the word check lets pass, exactly as you write them.
        </li>
        <li>
          <code>refuse</code> has up to 100 words of your own. It holds for names that players choose, and not for a name that you set yourself.
        </li>
        <li>
          <code>change_days</code> is how long a player waits between two changes, from 0 to 365 days.
        </li>
      </ul>

      <h2 id="may">Which names are allowed</h2>
      <ul className="points">
        <li>1 to 20 characters, with at least one letter and no space, unless your settings say otherwise.</li>
        <li>
          Letters of one script, up to 5 digits and <code>_</code>. Your setting <code>characters</code> can change that. Japanese and Korean names may use Han characters too.
        </li>
        <li>
          No <a href="#blocked">blocked word</a>.
        </li>
      </ul>
      <p>
        If an event has a name that isn't allowed, its scores still count and the player keeps the old name. The response says <code>refused</code> with <Err of="names_off" />, <Err of="name_stopped" />, <Err of="bad_name" /> or <Err of="player_name_taken" />. With <code>bad_name</code>,{" "}
        <code>why</code> is <code>length</code>, <code>characters</code>, <code>digits</code> or <code>word</code>. With <code>characters</code>, you also get your settings <code>characters</code> and <code>spaces</code>, so you can tell the player what a name can have. When you send a name on its own, the whole call fails. If you or the AI check refuse a name, the same player can't have it again for 30 days.
      </p>

      <h2 id="blocked">Change the list of blocked names</h2>
      <p>
        ScoreRoost comes with {DEFAULTS_COUNT} blocked words in nine languages, in these groups: {BLOCKED_KINDS}. You see all of them in your app's settings, under “Blocked names”, once player names are on. There you can search the list, take out a word that is fine in your game, put it back, and add words of your own.
      </p>
      <Json what="In the body of POST /v1/setup">{{ names: { unblock: ["support"], refuse: ["Night Owl Games"] } }}</Json>
      <ul className="points">
        <li>
          <code>unblock</code> takes only words that are on the default list. A word in it isn't blocked anymore, however a player writes it. The other defaults still count. Send the whole list each time: an empty one puts all defaults back.
        </li>
        <li>
          <code>refuse</code> adds your own words. One with 4 letters or more counts anywhere in a name, and a shorter one only as a whole word.
        </li>
        <li>
          <code>allow</code> is for a single good name, such as Penistone. The word in it stays blocked in every other name.
        </li>
        <li>Names of teams and titles of <a href="/docs/creations">creations</a> go by the default list too, without the words you took out.</li>
        <li>Codes of hate groups, such as 1488, are always blocked.</li>
        <li>A change counts for new names. Names that players already have stay.</li>
      </ul>

      <h2 id="checks">Check names with AI</h2>
      <p>
        ScoreRoost always checks a name against its list of words. You can also have an AI model on Cloudflare look at each new name. With the standard wording it catches most names that are bad everywhere. It misses many swear words that only one country knows, and it makes mistakes, so you have the last word. It's off by default. If your game has its own moderation, leave it off.
      </p>
      <Json what="In the body of POST /v1/setup">{{ names: true, checks: { names: true } }}</Json>
      <ul className="points">
        <li>A new name isn't public until the check is done, usually a few seconds later. Until then everyone sees the old name, or the made-up one. The score never waits.</li>
        <li>
          Your server gets <code>"check": "waiting"</code> next to <code>result</code>. In the game, the name is in <code>waiting_name</code>, so you can tell the player that it's being checked.
        </li>
        <li>A refused name is on your Players page, where you can allow it. The player can choose another one right away.</li>
        <li>If the model isn't sure, the name is public, and you find it with the names that visitors reported. A name that the word check stopped is refused instead.</li>
        <li>
          Names in <code>allow</code> are never sent to the model.
        </li>
        <li>The check looks at up to 5 names a day for each player. After that, a new name waits until midnight UTC.</li>
        <li>
          A few of the words that the word check stops can also be harmless, and sometimes two harmless words make a bad one where they meet. If the word check stops a player's name only for that, the model looks at it again, and the name appears only if the model is sure that it's fine. This only works while few of the player's names were checked that day. After that, such a name is refused until midnight UTC. All other names that the word check stops are refused at once, and so are names of teams.
        </li>
        <li>If the model doesn't respond, the name keeps waiting. ScoreRoost asks again after a minute, then less often, up to once an hour. Meanwhile the player can choose another name. If there's no answer for {REFUSED_NAME_DAYS} days, the name is dropped, and the player can send it again.</li>
        <li>Names that players had before are only checked when you press “Check the names that are here”. A name on your list that may be ordinary where the player lives isn't checked again.</li>
        <li>
          In a <a href="/docs/test-app">test app</a>, nothing goes to a model. A name with <code>test_refuse</code> in it is refused, one with <code>test_unsure</code> goes on your list, and all others pass. A name that would get a second look needs <code>test_ok</code> in it to pass.
        </li>
      </ul>
      <p>
        The check uses Workers AI in the Cloudflare account that runs ScoreRoost, up to the daily amount that Cloudflare gives for free. When that's used up, new names wait until there's room again, even those from your server. At the latest, that's at midnight UTC. <a href="/docs/cost">Your spending limits</a> can lower that amount.
      </p>
      <p>
        Cloudflare gets the text of the name, without the player's id or your app's name. It can process it outside the EU. Say so in your privacy notice:
      </p>
      <Code what="Your privacy notice" prose>{lineOf("name_checks").notice!}</Code>

      <h2 id="unseen">Show names when the model can't answer</h2>
      <p>
        If a hidden name is worse for your game than a bad one, turn on <code>unseen</code>. A new name then appears after the word check alone when the model doesn't respond, and is checked later. A name from your server also appears when the daily amount is used up. Any of them can still be refused, but a bad name can be public until the model answers again. A name that the word check stopped is refused instead. It's off by default, and it only works while the check of names is on.
      </p>
      <Json what="In the body of POST /v1/setup">{{ checks: { names: true, unseen: true } }}</Json>
      <p>Turn it off again, and names that are already public stay public. They're still checked later.</p>

      <h2 id="country">Judge a name by the player's country too</h2>
      <ForAdults of="name_country" />
      <p>
        A name can be ordinary in one country and sound bad in another. Turn on <code>country</code>, and the model looks at each new name twice: for the whole world, and for people where the player lives. It's off by default, and it only works while the check of names is on. In our own test with made-up names it caught only a few more local swear words, for about twice the cost, and it was no fairer to ordinary names. Try it on names from your players' countries before you rely on it.
      </p>
      <Json what="In the body of POST /v1/setup">{{ checks: { names: true, country: true } }}</Json>
      <ul className="points">
        <li>If a name is bad for both, it's refused.</li>
        <li>If it's bad for the world and ordinary in the player's country, it's public. You find it on your list, with a note that it may be an ordinary word where the player lives.</li>
        <li>If it's fine for the world and clearly bad in the player's country, it's refused, because people there know what it says.</li>
        <li>If the model isn't sure, it's public and on your list.</li>
        <li>A name that the word check stopped appears only if it's fine for both.</li>
        <li>A name that pretends to be your team, or advertises something, is judged the same everywhere.</li>
      </ul>
      <p>
        When players set their name in the game, the country is where the call comes from, and we don't store the IP address. If your server sends the name, you can add <code>country</code>, such as <code>PT</code>. Without one, the name is judged for the whole world only. That never counts against the player.
      </p>
      <p>
        The country is stored only until the name is checked. You don't see it on the list, and no webhook has it. Each check costs more with it, because the model answers two questions. Say in your privacy notice that Cloudflare gets it:
      </p>
      <Code what="Your privacy notice" prose>{lineOf("name_country").notice!}</Code>

      <h2 id="shows">Where names appear</h2>
      <p>
        The rows of a board or a league group, and a player's places and progress, have <code>label</code>, the text to show: Ann, Ann#7310, or the made-up name of a player without one. The embed shows the same. Players with a name also have{" "}
        <code>name</code> and <code>tag</code>, its number. Show <code>label</code> and never <code>name</code> alone, because two players can have the same <code>name</code>.
      </p>

      <h2 id="notice">What to say in your privacy notice</h2>
      <p>Copy this and fill in the brackets:</p>
      <Code what="Your privacy notice" prose>{lineOf("names").notice!}</Code>
      <p>Also say that you store it in your own Cloudflare account.</p>

      <h2 id="clean">Remove a bad name</h2>
      <ul className="points">
        <li>Visitors can report a name in an embed. If your game draws its own board, give it a report button that <Ref id="report-name">sends the name to you</Ref>, or <Ref id="report-player-name">through your server</Ref>. A report doesn't hide the name. Reported names wait for you on the Players page of your app.</li>
        <li>There, or on the player's page, “Refuse this name” removes the name, and the player can choose another one. “Keep” closes the report and leaves the name. On the player's page, “Stop names for this player” also blocks every other name until you allow one. All of them need an owner or an admin.</li>
        <li>
          From your server, <Ref id="set-look">change the player</Ref> with <code>"name": null</code>. If your server sends the names, remove it from your own game first, or the next event with it sets it again.
        </li>
        <li>
          To delete every stored name at once, send <code>"names": false</code> in the setup. If you turn names on again later, they come back as your server sends them or players choose them, with new numbers.
        </li>
        <li>Deleting a player deletes their name too.</li>
        <li>A removed name can stay in the history of the database for up to 30 days. The nightly backups of your copy hold no names.</li>
      </ul>

      <Cannot of="names" />
    </>
  ),
};

/* ---- A game without a server ---- */

const noServer: Page = {
  path: "/docs/no-server",
  nav: "Scores without a server",
  title: "Add a leaderboard without a backend | ScoreRoost docs",
  description: "Send scores straight from a web, Unity or Godot game, with a public key and no server. Limits on the board block impossible scores.",
  body: (
    <>
      <h1>Add a leaderboard without a backend</h1>
      <p>
        Your game can have an online leaderboard without a server. It sends scores straight to ScoreRoost with your app's public key, to a board that has <code>unchecked</code> turned on. Anyone can pull that key out of a game, so players can fake scores within the limits you set on the board. You can make that harder with <a href="#signed">signed scores</a>, or <a href="#proofs">have your server check each one</a>. Responses for the board say <code>unchecked: true</code>.
      </p>
      <p>
        For complete code, start with <a href="/docs/web-game">a web game</a>, <a href="/docs/unity">Unity</a> or <a href="/docs/godot">Godot</a>. This page explains how it works in any engine.
      </p>
      <p>
        The game sends scores, and each one is dated when it arrives. It can also send you <a href="/docs/feedback">messages from players</a> and keep their <a href="/docs/saves">game saves</a> and <a href="/docs/friends">friends</a>. It can let players <a href="/docs/creations">share levels they built</a>. Players can <a href="/docs/names#choose">choose a public name</a> in the game too. <a href="#streaks">Streaks and achievements</a> work without a server too, as long as they give no rewards. For points, rules and leagues you need a server, but <a href="#function">one small cloud function</a> is enough.
      </p>
      <ForAdults of="guest" />

      <h2 id="on">Set up the board and the key</h2>
      <p>
        Set <code>unchecked</code> when you <Ref id="save-boards">save the board</Ref>, or in your copy under “Who sends the scores”. The board also needs <code>run_code</code>, <code>least_seconds</code> and <code>most</code> (<code>least</code> if a low score wins). Its <code>mode</code> has to be{" "}
        <code>best</code>, <code>first</code> or <code>total</code>, with shared ties and no prizes. You can't change <code>unchecked</code> while the board has entries. In your copy and through a coding agent, only an owner or an admin can set it or change such a board.
      </p>
      <Json what="In the body of POST /v1/boards">{JSON.parse(sample("no_server", 0, "json"))}</Json>
      <p>
        Then create a public key in your copy under “Keys and webhooks”, or ask your coding agent. You can't do this with a secret key. For a web game, add its website to the key, such as <code>https://game.example</code>. Without it, every call from a browser gets <Err of="origin_not_allowed" /> and an embed stays empty.
      </p>
      <p>
        To test on your own computer, add <code>http://localhost:5173</code> with your own port. A native phone or desktop game sends no <code>Origin</code> header, so it doesn't need a website on the key. A Unity or Godot web build counts as a web game.
      </p>

      <h2 id="code">Code for a web game</h2>
      <p>
        Fill in the two places where your game loads and stores its save. Call <code>join()</code> from a button such as “Join the leaderboard”. No player is created before that.
      </p>
      <Code what="Your game">{sample("no_server", 0)}</Code>
      <p>
        Add the rest to the same script, which has to be of type <code>module</code>, and put your public key in the address.
      </p>
      <Code what="Your game">{sample("no_server", 1)}</Code>

      <h2 id="calls">API calls for any engine</h2>
      <p>
        Any engine that can send HTTPS requests can make the same calls. They all start with <code>{APP}/v1/public/PUBLIC_KEY</code>. The player's secret goes in <code>Authorization: Bearer sr_ps_...</code>.{" "}
        <a href="/docs/reference#start-guest">The reference has every call and field</a>.
      </p>
      <ol className="steps">
        <li>
          <p>
            <code>POST /players</code> with <code>{"{}"}</code> creates a guest. Store <code>player</code> and <code>secret</code>.
          </p>
        </li>
        <li>
          <p>
            <code>POST /runs</code> with <code>{'{ "board": "arcade" }'}</code> and the secret, when a round starts. You need a run code for each board.
          </p>
        </li>
        <li>
          <p>
            <code>POST /events</code> with the secret and an <code>Idempotency-Key</code>, when the round ends. Send up to 3 boards in one request, each with its own <code>run</code>.
          </p>
        </li>
        <li>
          <p>
            <code>GET /boards/arcade/top?limit=10</code> returns the top 10. It doesn't need the secret.
          </p>
        </li>
        <li>
          <p>
            <code>POST /player-tokens</code> with <code>{"{}"}</code> and the secret, then <code>GET /boards/arcade/view</code> with the token returns the player's own rank.
          </p>
        </li>
        <li>
          <p>
            <code>POST /move-code</code> with <code>{"{}"}</code> and the secret on the old device, then <code>POST /moves</code> with <code>{'{ "code": "..." }'}</code> on the new one, moves the player to a new device. With <code>back</code> and <code>challenge</code>, the code <a href="/docs/sign-in#browser">takes the player from the browser back into the game</a>.
          </p>
        </li>
        <li>
          <p>
            <code>DELETE /player</code> with the secret deletes the player and their scores.
          </p>
        </li>
      </ol>
      <Json what="The body of POST /events">{call("guest-scores").example.body}</Json>
      <ul className="points">
        <li>Scores are whole numbers. For 12.34 seconds, send 1234.</li>
        <li>Store the request before you send it. After a timeout or a dropped connection, send exactly the same text again.</li>
        <li>
          Only one score per board can wait to be sent, and its run code works for 24 hours. Starting a new run cancels the old code, so don't start one while a score is waiting.
        </li>
        <li>A score counts for the day it arrives. If the UTC day has changed since the round, leave the daily board out.</li>
        <li>
          When a player moves to this device with a code, they replace the guest who is already on it. Ask the player first and send that guest's waiting score. Then delete the guest, or keep their secret so that you can go back to them.
        </li>
        <li>
          After status 429 or 503, wait as long as <code>Retry-After</code> says, then send the same score with the same key.
        </li>
        <li>
          After <Err of="bad_player_secret" />, a guest has to start over, so drop the secret and offer to join again. A player who signed in <a href="/docs/sign-in#together">signs in again</a>.
        </li>
        <li>
          Don't retry a score that a board refused, for example with <Err of="too_fast" /> or <Err of="run_used" />. It will be refused again.
        </li>
      </ul>

      <h2 id="signed">Sign your scores</h2>
      <p>
        Turn on <code>signed</code> for a board, and each score from the game needs a signature. Your game makes it with a signing key that you build in. That stops people who change a request before it's sent, and people who only have your public key.
      </p>
      <p>
        <b>It doesn't stop someone who takes your game apart.</b> The key is in the game, so they can find it and sign any score they like. Keep the limits on the board, and <a href="#proofs">let your server check each score</a> if you need more than that.
      </p>
      <ol className="steps">
        <li>
          <p>
            In your copy, an owner or an admin opens “Keys and webhooks”, makes a signing key and puts it into the game. The page shows this part once your app has a board with <code>unchecked</code>. No API call returns this key, and no MCP tool shows it to a coding agent.
          </p>
        </li>
        <li>
          <p>Release the build that signs. A board without <code>signed</code> ignores the signature, so nothing breaks.</p>
        </li>
        <li>
          <p>
            Save the board with <code>"signed": true</code>. From then on, older builds can't send scores to that board.
          </p>
        </li>
      </ol>
      <p>The signature is an HMAC-SHA256 in hex. The key is the whole signing key, with its <code>sr_gk_</code>. The text to sign has five lines in UTF-8, with one line break between them and none at the end:</p>
      <Code what="The text to sign">{sample("no_server", 0, "text")}</Code>
      <p>
        The first line is always <code>1</code>. Write the score as the whole number that you send, without a plus or a decimal point. The last line is the <a href="#proofs">proof</a>. If you don't send one, it's empty, and the text ends with the line break after the score.
      </p>
      <Code what="Your game, in JavaScript">{sample("no_server", 4)}</Code>
      <Code what="The signature, in C#">{sample("no_server", 0, "csharp")}</Code>
      <Code what="The signature, in GDScript">{sample("no_server", 0, "gdscript")}</Code>
      <p>
        Send the result as <code>signature</code>, next to <code>run</code>. An empty <code>signature</code> or <code>proof</code> counts as none, such as a text that isn't set in Unity.
      </p>
      <Json what="The body of POST /events">{{ scores: [{ board: SIGNED_EXAMPLES.board, score: SIGNED_EXAMPLES.lines[0]!.score, run: SIGNED_EXAMPLES.run, signature: SIGNED_EXAMPLES.lines[0]!.signature }] }}</Json>
      <h3>Test values for your own code</h3>
      <p>
        Our tests run the JavaScript, but not the C# and Godot code. Check yours with these values before you release it. The signing key is <code>{SIGNED_EXAMPLES.key}</code>, the run code is <code>{SIGNED_EXAMPLES.run}</code> and the board is <code>{SIGNED_EXAMPLES.board}</code>. The proofs are written as JSON strings.
      </p>
      <dl className="fields">
        {SIGNED_EXAMPLES.lines.map(({ score, proof, signature }) => (
          <div key={signature}>
            <dt>
              <code>{score}</code> {proof ? <span>with the proof <code>{JSON.stringify(proof)}</code></span> : <span>without a proof</span>}
            </dt>
            <dd>
              <code>{signature}</code>
            </dd>
          </div>
        ))}
      </dl>
      <ul className="points">
        <li>
          Without a signature, the whole request gets <Err of="signature_missing" />, and with a wrong one <Err of="signature_wrong" />. Nothing in it counts. The run code still works, so you can fix the signature and send the score again.
        </li>
        <li>The signature covers the run code, the board, the score and the proof. It doesn't cover actions.</li>
        <li>A new signing key doesn't end the old one, and up to {SIGNING_KEYS} work at once. End the old one when few players still use the old build. After that it never works again.</li>
        <li>A test app has its own signing keys. So does a copy in another Cloudflare account.</li>
        <li>Scores from your own server and imported scores don't need a signature.</li>
      </ul>

      <h2 id="proofs">Let your server check each score</h2>
      <p>
        Turn on <code>proof</code> for a board, and a score from the game waits until your server says yes. The game sends a recording of the round with it, such as the seed and the moves. Your server plays the round again and compares the score.
      </p>
      <p>
        <b>The check is as good as the one you write.</b> ScoreRoost stores the recording and hands it to your server, but doesn't read it and can't say if it's right. You need a server or a cloud function that can replay a round.
      </p>
      <ForAdults of="score_proofs" />
      <ol className="steps">
        <li>
          <p>
            Release a build that sends <code>proof</code> with each score. It's a text in any format you like, up to {PROOFS.bytes / 1024} KB for all the scores in one request.
          </p>
        </li>
        <li>
          <p>
            Save the board with <code>"proof": true</code>. A score without a proof now gets <Err of="proof_missing" />. The others get the result <code>waiting</code>, so the game can say “We're checking this score”. If the player already has a better one, the result is usually <code>kept</code> and nothing waits.
          </p>
        </li>
        <li>
          <p>
            Your server <Ref id="list-proofs">reads the list</Ref>, <Ref id="get-proof">gets each proof</Ref> and <Ref id="answer-proof">answers yes or no</Ref>. Run this every few minutes, or when the <code>score.waiting</code> <a href="/docs/webhooks">webhook</a> arrives.
          </p>
        </li>
      </ol>
      <Code what="Your server, in JavaScript">{sample("no_server", 5)}</Code>
      <ul className="points">
        <li>A recording comes from a stranger. Check its size and format, and never run it as code.</li>
        <li>A yes counts from the time when the score was sent, so it's for the right day or week.</li>
        <li>Without an answer, a score is deleted after {PROOFS.days} days and never counts. If your server is down, an owner or an admin can answer on the page of the board.</li>
        <li>Answer every score in the list. It shows the oldest 100, and the next ones follow once those are answered.</li>
        <li>
          Up to {PROOFS.each} scores can wait for one player, {PROOFS.guest} for a guest, and {count(PROOFS.app)} for the whole app. Guests can use {PROOFS.guests} of those. After that you get <Err of="player_proofs_full" /> or <Err of="proofs_full" />, and the game can send the score again later. Turn on <a href="#signed">signed</a> too, so that someone with only your public key can't fill the list.
        </li>
        <li>
          The <code>period.closed</code> webhook is sent once. Answer within 5 minutes after the board stops taking scores, or the message can miss a score. If no score had a yes by then, you don't get one.
        </li>
        <li>If a player joined a team after the round, the score doesn't count for that team.</li>
        <li>If you turn <code>proof</code> off, new scores count right away. The ones that are already waiting still need an answer.</li>
        <li>Backups don't have waiting scores, so they're gone after a restore. Cloudflare's history of the database can hold a deleted recording for up to 30 days.</li>
        <li>
          The embed still says “Not checked” on such a board. Tell players about the recording in <a href="/docs/privacy#notice">your privacy notice</a>, and keep names, chat and device details out of it.
        </li>
      </ul>

      <h2 id="streaks">Streaks and achievements without a server</h2>
      <p>
        Set <code>unchecked</code> on a streak or an achievement, and your game can send its action itself. Players can fake it, so every response says <code>unchecked: true</code>, just as it does for a board. In your copy and through a coding agent, only an owner or an admin can set it.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("no_server", 1, "json"))}</Json>
      <p>Add this below the code for your game, and call it when the player has done something that counts.</p>
      <Code what="Your game">{sample("no_server", 3)}</Code>
      <p>
        These can't give anything of value: no points, no freeze for a streak that's checked, no rule and no player segment. A save that would do that gets <Err of="unchecked_pays" />. A streak or achievement without <code>unchecked</code> never moves from what the game sends, even if it counts the same action. An action that nothing with <code>unchecked</code> counts gets <Err of="unknown_action" />.
      </p>
      <p>
        If you turn <code>unchecked</code> off later, players keep what they have, and your game can't add to it anymore. The progress says <code>unchecked: true</code> for as long as some of it is from that time.
      </p>

      <h2 id="badges">Badges without a server</h2>
      <p>Your game can also work out simple badges from its boards. They don't appear in the progress embed or in webhooks.</p>
      <ul className="points">
        <li>
          Reached 1,000 points: read the player's own row on a <code>best</code> board.
        </li>
        <li>
          Played 10 rounds: add a board with the mode <code>total</code>, and send 1 with each round.
        </li>
        <li>
          Days in a row: read <code>view?period=2026-12-21</code> on a daily board with the player token, one day at a time. <code>place</code> is <code>null</code> on a day without a score. Don't set <code>list_from</code> on that board.
        </li>
      </ul>

      <h2 id="function">Add names and rewards with one cloud function</h2>
      <p>
        Players can <a href="/docs/names#choose">choose a name in the game</a> without a function. If you want to check names yourself first, a cloud function that holds your secret key can give a guest a name. It can also send actions for them. Your game sends it the player's id, a player token and the name, and the function checks that the id and the token belong to the same player.
      </p>
      <Code what="Your server, in JavaScript">{sample("no_server", 2)}</Code>
      <p>
        Turn on <a href="/docs/names">player names</a> first. For points, or a streak or an achievement that gives them, do the same check and send <a href="/docs/streaks#send">an event with <code>actions</code></a>. The game still reports what the player did, so players can fake that too.
      </p>
      <p>Send the function a player token, never the player's secret.</p>

      <h2 id="config">Change your game without a new build</h2>
      <p>
        Live config is a list of named values that your game reads when it starts, such as <code>double_xp</code> or <code>enemy_speed</code>. An owner or an admin sets them on the app's “Live config” page or with <Ref id="save-setup">the setup</Ref>, and the game gets them with <Ref id="public-config">one call with the public key</Ref>.
      </p>
      <Code what="Your game">{sample("config", 0)}</Code>
      <p>
        Everyone gets the same values, and anyone with your public key can read them. Never put a secret, or a player's id or name, in one. Build the defaults into the game, because a player can be offline when it starts.
      </p>
      <p>
        To give some players another value, add <code>for</code> to it with a <a href="/docs/rules#segments">player segment</a>. The game then reads its own player's values with <Ref id="public-player-config">a player token</Ref>. The call above keeps returning the values that everyone gets.
      </p>

      <h2 id="ends">Daily limits and inactive guests</h2>
      <ul className="points">
        <li>Scores sent by games can use part of what the app may write in a day, and new players a smaller part. Both are released gradually over the day. The rest is reserved for your own server.</li>
        <li>
          A guest who has no score, points or other progress is deleted after {EMPTY_MADE_DAYS} days. If all they have is a <a href="/docs/saves">game save</a>, it's {ONLY_SAVES_DAYS} days after the last one. Other guests are deleted after <code>guest_days</code> without a score or a save, {EXAMPLE_GUEST_DAYS} by default. A guest in a <a href="/docs/rooms">match</a> that isn't over stays longer than {EMPTY_MADE_DAYS} days.
        </li>
      </ul>

      <h2 id="notice">What to say in your privacy notice</h2>
      <p>
        The game keeps the player's id and a secret on their device to recognize them, and keeps a score there until it's sent. Say what your game keeps and why. Say that you keep the scores in your own Cloudflare account, and
        how a player removes them. Players need that id to ask you for their data, so show it somewhere in your game.
      </p>

      <h2 id="clean">Clean up fake scores</h2>
      <ul className="points">
        <li>
          To stop new scores, save the board with <code>archived: true</code>. It can still be read.
        </li>
        <li>To stop everything, stop the public key under “Keys and webhooks” or with your coding agent. That blocks reads with the key too.</li>
        <li>
          To undo an attack, use “Remove players that the game made” on the Players page of your app. It counts the guests created between two times, then deletes them, including any real players from that time. It needs an owner or an admin.
        </li>
        <li>
          To remove a single player, find them on the board in your copy, or read the board with your secret key. Guests created by a game have an id that starts with <code>open-</code>. Then <Ref id="delete-player">delete the player</Ref>, <Ref id="remove-entry">remove their entry</Ref> or <a href="/docs/fair-play#hide">hide them</a>.
        </li>
      </ul>

      <Cannot of="no_server" />
    </>
  ),
};

/* ---- The numbers of the game ---- */

const keysOf = (words: object) => Object.keys(words).map((word) => `\`${word}\``).join(", ");

const stats: Page = {
  path: "/docs/stats",
  nav: "Player analytics",
  title: "Player analytics for your game | ScoreRoost docs",
  description: "See who comes back, what players do and where they stop, from the events you already send. Ask players, and compare iOS, Android, Steam and the web.",
  body: (
    <>
      <h1>See active, new and returning players</h1>
      <p>ScoreRoost counts active, new and returning players from the events you already send. See the numbers on the Analytics page of your app, or read them with your secret key.</p>
      <Code what="Your server, in JavaScript">{sample("stats", 4)}</Code>
      <Json what="Response">{call("get-stats").example.answer!}</Json>
      <ul className="points">
        <li>A player is new on the day of their first event. Imported players and merged guests don't count as new.</li>
        <li>In <code>span</code>, a returning player counts once for each day they played.</li>
        <li>
          <code>week_before</code> and <code>month_before</code> stop at the same day of the week or month as today, so the comparison is fair.
        </li>
        <li>
          <code>weeks</code> shows retention for the last 8 weeks: how many players joined in each week, and how many of them had an event at least 7 and at least 30 days later.
        </li>
      </ul>

      <h2 id="sources">Compare platforms and stores</h2>
      <p>
        Add <code>platform</code> to the events you send, and <code>store</code> if you know it. You then see active, new and returning players, opens and actions for each one, such as iOS, Android or Windows from Steam. The lists of players on the Players page show it too, and you can filter them by it.
      </p>
      <Json what="POST /v1/events">{{ player: "u_1001", occurred_at: "2026-12-22T18:05:00Z", scores: [{ board: "daily", score: 27 }], platform: "windows", store: "steam" }}</Json>
      <ul className="points">
        <li>Every event takes both, and so do <Ref id="set-look">a player's look</Ref>, the scores and actions that <a href="/docs/no-server">a game sends itself</a>, and opens. Set them in each build, such as the one you upload to Steam. ScoreRoost doesn't guess them.</li>
        <li><code>platform</code> is one of <T>{keysOf({ ...PLATFORMS, other: "" })}</T>. <code>store</code> is one of <T>{keysOf(STORES)}</T>. A store needs a platform.</li>
        <li><code>sources</code> in the response lists them side by side. Pass one as <code>source=windows/steam</code> to get its days, actions and retention. <code>windows</code> alone is what you sent without a store.</li>
        <li>Someone who plays on two of them counts in both, and once in the totals. Events without a platform are only in the totals, and an open without one counts as <code>other</code>.</li>
        <li>With <code>source</code>, a new player is one whose first event ever came from there. On that day they're not returning on any other platform, so <code>new</code> and <code>returning</code> can add up to less than <code>active</code>. Countries, unique visitors, achievements and quests aren't shown by platform.</li>
        <li><T>{needLine("sources")}</T> In an app made for children, neither is stored with a player.</li>
      </ul>

      <h2 id="actions">See what players do</h2>
      <p>
        <code>actions</code> adds up every action in your events, even one that no achievement or streak uses. So if you want to know how often players open the shop, send <code>shop_opened</code> and read the total. <code>times</code> is how often you sent it, and <code>amount</code> is the sum of its amounts.
      </p>
      <p>
        These are totals per day, kept for 25 months, with no player attached. Up to 100 different actions a day are counted by name, and the rest are added up. Name the kind of action, and never put a player's id or name in it. If your game sends an action only to count it, and no reward uses it, ask players first.
      </p>

      <h2 id="goals">Find out where players stop</h2>
      <p>
        <code>goals</code> shows how many players started each achievement or quest and how many finished it. <code>stopped</code> counts players who started, haven't finished and had no event for 14 days. If many players reach step 2 and few reach step 3, step 3 is the one to look at.
      </p>
      <ul className="points">
        <li>A quest with several steps that resets has no <code>steps</code>, because only a player's latest round is kept.</li>
        <li>Shared achievements and quests are left out, since no single player stops in them.</li>
        <li>Deleted players and guests who have expired are no longer counted. The numbers can be an hour old.</li>
      </ul>

      <h2 id="opens">Count how often your game is opened</h2>
      <p>
        An open is one start of your game. <T>{needLine("opens")}</T> Add this code where the game starts, with your public key and the platform of the build. You can add the store, such as <code>&store=steam</code>. For a web game, add its website to the key. The reference has <Ref id="public-open">the list of platforms</Ref>.
      </p>
      <Code what="Your web page">{sample("stats", 0)}</Code>
      <p>
        This code alone sends nothing. The <a href="/docs/privacy#ask">question for your players</a> and its code go with it, or the consent tool that your game has already. In Unity and Godot, show your own question, and put the same choice into the settings of the game.
      </p>
      <Code what="Unity, in C#">{sample("stats", 0, "text")}</Code>
      <Code what="Godot 4, in GDScript">{sample("stats", 1, "text")}</Code>
      <p>
        If your game has a server, it can <Ref id="send-open">send the open</Ref> with the secret key and include the player's country. Do it at a request that the game makes anyway, and say it in your privacy notice. An extra call from the game, only to count, needs the question again.
      </p>
      <Code what="Your server, in JavaScript">{sample("stats", 2)}</Code>

      <h2 id="unique-visitors">Count unique visitors</h2>
      <p>
        A web game can also count how many different browsers open it each day and each month, only of those who say yes. It's off until an owner or an admin turns it on, and it needs the address of your privacy notice. <a href="/docs/privacy#unique-visitors">The question and the code</a> are on their own page. Then <code>visitors</code> and <code>visitors_month</code> are in the statistics.
      </p>

      <h2 id="platforms">Show players which platforms others play on</h2>
      <p>
        If your game runs on more than one platform, you can let players see that: “62% of plays in Portugal are on iOS”, even to someone on Android. An owner or an admin turns it on in the app's settings, under “Friends, teams and saves”, with the switch “Players see the platforms”. These counts are only from players who said yes, so name the shares in your question too. <Ref id="public-platforms">One call with the public key</Ref> returns the shares, everywhere and in the player's own country:
      </p>
      <Code what="Your game">{sample("stats", 3)}</Code>
      <p>
        They are shares of the opens in the last 30 days, not of players, so someone who opens your game ten times counts ten times. You get <code>null</code> until there are 100 opens, and platforms under 5% are added up as <code>other</code>. These shares never come from what one player played on, and all stores of a platform count together. No country is stored with a player for them. A country that you send as a score's segment is stored with that score.
      </p>

      <h2 id="total">Show everyone one number</h2>
      <p>
        A <a href="/docs/rules#counters">counter</a> with <code>for: "everyone"</code> adds up what all players do, such as the puzzles solved today. With <code>public</code> on, <Ref id="public-totals">one call with the public key</Ref> returns the number for your website or your game. It's off by default, and only an owner or an admin can turn it on. Your server can also <Ref id="set-total">set the number</Ref>.
      </p>

      <h2 id="files">Save the numbers as CSV</h2>
      <p>
        In your copy, the “Analytics” page saves the daily counts as a CSV file. The “Events” page saves the last events, for an owner or an admin. A leaderboard's own page saves it as a CSV file too.
      </p>

      <h2 id="kept">What is stored about an open</h2>
      <p>
        Your copy stores a count per day, country, platform and store. It stores no player, IP address or browser with it, and sets no cookie. The country is the one Cloudflare reports for the connection. Counts are kept for 25 months.
      </p>
      <p>
        Countries with fewer than 5 opens in the days you ask for are added up in <code>other_countries</code>. If there's only one, the next smallest is added to it, so nobody can work out its number.
      </p>

      <Cannot of="stats" />
    </>
  ),
};

/* ---- Google and Apple ---- */

const signIn: Page = {
  path: "/docs/sign-in",
  nav: "Google and Apple sign-in",
  title: "Google and Apple sign-in for your game | ScoreRoost docs",
  description: "Let players sign in to your game with Google, Apple, Game Center, Play Games, Steam or a code by email, and keep their scores on a new device.",
  body: (
    <>
      <h1>Add Google and Apple sign-in to your game</h1>
      <p>
        A player presses a button in your game and signs in with Google or Apple. Your game sends the ID token it gets to ScoreRoost, which returns a player. With the same button, that person is the same player in every game of your studio. Players who are already signed in to <a href="#game-center">Game Center</a>, <a href="#play-games">Google Play Games</a> or <a href="#steam">Steam</a> don't need a button at all.
      </p>
      <Json what="POST /v1/public/PUBLIC_KEY/sign-in">{{ provider: "google", nonce: "the nonce of /sign-in/start", token: "the ID token" }}</Json>
      <Json what="Response">{{ player: "pl_...", secret: "sr_ps_...", expires_at: "2027-03-22T18:31:00.000Z" }}</Json>
      <p>
        The game still sends the scores of a signed-in player itself, so it needs a <a href="/docs/no-server">leaderboard without a backend</a>. If you have a server, it can send events for the player too.
      </p>
      <ForAdults of="sign_in" />

      <h2 id="ids">Get your client IDs from Google and Apple</h2>
      <p>
        You use your own Google project and Apple developer account. In your copy, an owner or an admin adds the IDs in the studio's settings, under “Players sign in with”. The IDs are public. Play Games also needs a client secret and Steam a publisher key, and each has its own field. Never enter a private key there.
      </p>
      <ul className="points">
        <li>
          <b>Google, for the web and Android:</b> the client ID of type “Web application” from <a href="https://console.developers.google.com/auth/clients">Clients in the Google Cloud console</a>. For a web game, add its origin there. To <a href="https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid">try it on your own machine</a>, add both <code>http://localhost</code> and <code>http://localhost</code> with your port. An Android game also needs a client of type “Android” in the same project.
        </li>
        <li>
          <b>Google, for iOS:</b> the client ID of type “iOS”. When your game also sets <code>GIDServerClientID</code>, add that web client ID as well.
        </li>
        <li>
          <b>Apple, for iOS:</b> the bundle ID, with <a href="https://developer.apple.com/help/account/identifiers/enable-app-capabilities/">“Sign in with Apple” turned on</a> for its App ID.
        </li>
        <li>
          <b>Apple, for the web:</b> a <a href="https://developer.apple.com/help/account/identifiers/register-a-services-id/">Services ID</a>, with the domain and the return address of your game. Apple doesn't accept <code>localhost</code> there.
        </li>
        <li>
          <b>Game Center:</b> the bundle ID, in the same list as for Apple. If it's already there, you're done.
        </li>
        <li>
          <b>Google Play Games:</b> a client ID and its client secret. In the Play Console, <a href="https://developer.android.com/games/pgs/android/server-access">add a credential of type “Game server”</a> to your game. Google only says who the player is to someone who has the secret, so your copy stores it encrypted and never shows it again. Never put it in your game.
        </li>
        <li>
          <b>Steam:</b> the App ID and a publisher key. <a href="#steam">The steps are below</a>.
        </li>
      </ul>
      <p>Then create a public key in your copy under “Keys and webhooks”. For a web game, add its websites to the key.</p>

      <h2 id="calls">Sign a player in, in three steps</h2>
      <ol className="steps">
        <li>
          <p>
            <Ref id="start-sign-in">Request a nonce</Ref>, a one-time code that ties this sign-in to your game. It works once, for 10 minutes. Request it from the player's device, never from your server. The call allows 300 a minute for each address, and all your players would share them. If your server signs players in, pass it the nonce.
          </p>
        </li>
        <li>
          <p>Pass it to Google or Apple when you open their sign-in. They put it in the ID token. Game Center and Play Games don't take a nonce, so just keep it for step 3. Steam takes the <code>identity</code> that comes with the nonce.</p>
        </li>
        <li>
          <p>
            <Ref id="sign-in">Send the token and the nonce</Ref> to ScoreRoost, and store the player's secret with your game's save.
          </p>
        </li>
      </ol>
      <p>
        Here is the code for a web game. Put your public key in the address. If you have a server, you can also do step 3 <Ref id="server-sign-in">from your server</Ref>. Step 1 should still run on the player's device, because that call has a limit per visitor.
      </p>
      <Code what="Your game">{sample("sign_in", 0)}</Code>
      <p>
        If a guest has a score waiting, send it before you call <code>enter</code>, because it belongs to the guest. If you can't send it yet, keep the score and let the player sign in later.
      </p>
      <p>
        With the secret, the game can make <a href="/docs/no-server#calls">the same calls as for a guest</a>: start runs, send scores, get a player token or a move code, and delete the player. The secret works for {SIGNED_IN_DAYS} days. When you get <Err of="bad_player_secret" />, show the sign-in buttons again.
      </p>

      <h2 id="join">One account on every phone</h2>
      <p>
        A player who signs in with Google on one phone and Apple on another has two players. They can join them, and then both sign-ins open one account in that game. The player signs in again on both devices and types a code, because a player secret alone is never enough.
      </p>
      <ol className="steps">
        <li>
          <p>On the device with the account, the player signs in again and your game <Ref id="code-to-join-sign-in">gets a code</Ref>. It works once, for 10 minutes.</p>
        </li>
        <li>
          <p>On the other device, the player signs in and types the code. Your game <Ref id="join-sign-in">sends both</Ref> and gets a secret for the account.</p>
        </li>
        <li>
          <p>If both have progress, you get <Err of="both_have_progress" /> with a name and a last day for each. Show both, let the player choose, and send <code>keep</code> with a new sign-in and the same code. Totals are never added together, and the ones they don't choose are lost for good.</p>
        </li>
      </ol>
      <Code what="Your game">{sample("sign_in", 4)}</Code>
      <p>Put this next to the code: “Type this code on your other device. Never give it to anyone. Whoever has it can get into your account.”</p>
      <p>Put this next to the field where the player types a code, before they sign in: “Only type a code from your own device. Your progress moves into the account that the code came from. If someone sent you this code, stop.” The owner of that account could remove the player and keep the progress.</p>
      <ul className="points">
        <li>
          Show the player's <code>sign_ins</code> in your settings, with a button to <Ref id="remove-sign-in">remove</Ref> each one, and one that removes all others at once. Someone who got in may have added a second sign-in. An older sign-in can remove a newer one right away. A newer one can never remove an older one, so someone who got in with the player's code can't lock them out.
        </li>
        <li>
          Removing one ends every secret, player token and code the player had, and removes the passkeys added since. The device that did it gets a new secret, and the others sign in again.
        </li>
        <li>
          A player can also take out the sign-in they just used, if the account has another one. They leave the account, and its progress stays there.
        </li>
        <li>
          If you hid either player or stopped their name, that stays on the account after a join, even when the sign-in is removed later. Check it after you help a player remove a stranger.
        </li>
        <li>
          The <Ref id="public-progress">player's progress</Ref> lists the sign-ins too, with <code>new: true</code> for 30 days after a join. Tell the player about it on every device: “Apple was added to your account on 25 December. Not you? Remove it.”
        </li>
        <li>A game can bring progress into one account {MOST_JOINS} times, and a player can have {MOST_SIGN_INS} sign-ins.</li>
        <li>Game Center can't be joined at the moment. The others can.</li>
        <li>
          If your game has accounts of its own, <Ref id="server-join-sign-in">your server joins the sign-in</Ref> to your player id without a code, and it can <Ref id="server-remove-sign-in">remove any of them</Ref>.
        </li>
        <li>
          When you <Ref id="delete-player">delete a player</Ref>, the response lists the ids of their joined sign-ins. In your other games, the same person can be a player under any of those ids, so delete each one there.
        </li>
      </ul>

      <h2 id="together">Combine it with the code for guests</h2>
      <p>
        If you also use the code for <a href="/docs/no-server#code">a leaderboard without a backend</a>, put both in one script. Leave out the lines <code>const API</code> and <code>let state</code> of this page. Write <code>await keep(state);</code> where it says “Save it here”.
      </p>
      <p>
        Then change three parts of the other code. When a signed-in player's secret expires, they sign in again. Their account and scores are still there, unless they deleted them on another device. A waiting score is sent after they sign in. If someone else signs in instead, that score is lost. Actions that were still waiting are lost in both cases.
      </p>
      <p>
        In <code>call()</code>, replace the line with <code>bad_player_secret</code>:
      </p>
      <Code what="Your game">{sample("sign_in", 1)}</Code>
      <p>
        In <code>join()</code>, replace <code>{"if (!state.secret) {"}</code>, so that a new guest never replaces the account:
      </p>
      <Code what="Your game">{sample("sign_in", 2)}</Code>
      <p>
        Replace <code>leave()</code>:
      </p>
      <Code what="Your game">{sample("sign_in", 3)}</Code>
      <p>
        If the player already deleted the account on another device, <code>leave()</code> returns false too. They can sign in once more and delete the account, which is empty by then. Your game can also just clear its save, but an account that wasn't deleted then remains in your copy.
      </p>

      <h2 id="web">Sign-in buttons on the web</h2>
      <Code what="Your page">{sample("sign_in", 0, "html")}</Code>
      <Code what="Your game">{sample("sign_in", 5)}</Code>
      <p>
        The page loads the scripts of Google and Apple only after a press on “Sign in”, so other visitors don't contact them. Both companies have rules for how their button looks. Google draws its own button, and <a href="https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple">Apple's guidelines</a> show what theirs should look like.
      </p>

      <h2 id="android">Google sign-in on Android</h2>
      <p>
        On Android, Google sign-in uses <a href="https://developer.android.com/identity/sign-in/credential-manager-siwg">Credential Manager</a>. Add <code>androidx.credentials:credentials</code>, <code>androidx.credentials:credentials-play-services-auth</code> and{" "}
        <code>com.google.android.libraries.identity.googleid:googleid</code>. <code>WEB_CLIENT_ID</code> is the client ID of type “Web application”, because the ID token is made for that one.
      </p>
      <Code what="Kotlin">{sample("sign_in", 0, "kotlin")}</Code>

      <h2 id="ios">Google and Apple sign-in on iOS</h2>
      <p>
        For Google, add the package <code>https://github.com/google/GoogleSignIn-iOS</code>. Use version 10.1.0 or later, because older versions can't pass a nonce, or lose it. Set <code>GIDClientID</code> and the reversed client ID as a URL scheme in <code>Info.plist</code>, as <a href="https://developers.google.com/identity/sign-in/ios/start-integrating">its guide</a> says.
      </p>
      <Code what="Google, in Swift">{sample("sign_in", 0, "swift")}</Code>
      <p>
        Sign in with Apple is built into iOS. Turn on the capability “Sign in with Apple” in Xcode, and import <code>AuthenticationServices</code>.
      </p>
      <Code what="Apple, in Swift">{sample("sign_in", 1, "swift")}</Code>

      <h2 id="game-center">Game Center sign-in on iOS</h2>
      <p>
        If the player is signed in to Game Center on their device, your game can use that account. Turn on the capability “Game Center” in Xcode and import <code>GameKit</code>. <a href="https://developer.apple.com/documentation/gamekit/gklocalplayer/fetchitems(foridentityverificationsignature:)">GameKit gives your game a signature</a>, and your copy checks that it really comes from Apple.
      </p>
      <p>
        <T>{needLine("game_center")}</T> Keep a “Not now” too, and don't ask at the next start. If a player turns it off later, ask if their saved scores should be deleted as well.
      </p>
      <p>
        Attachment 3 of <a href="https://developer.apple.com/support/downloads/terms/apple-developer-program/Apple-Developer-Program-License-Agreement-English.pdf">Apple's developer program agreement</a> limits what you can do with a Game Center ID. Read it before your game sends one to your copy.
      </p>
      <Code what="Game Center, in Swift">{sample("sign_in", 2, "swift")}</Code>
      <p>
        <code>enter("game_center", nonce, token)</code> from the web code above shows what to send. A signature works once per app, for 10 minutes. After <Err of="wrong_sign_in" />, call <code>fetchItems</code> again to get a new one.
      </p>

      <h2 id="play-games">Google Play Games sign-in on Android</h2>
      <p>
        Play Games signs players in when your game starts, also without ScoreRoost. Ask the same question as for Game Center before your game sends anything to your copy. Add <code>com.google.android.gms:play-services-games-v2</code>, then ask it for a server auth code. <code>GAME_SERVER_CLIENT_ID</code> is the client ID you added in the studio's settings.
      </p>
      <Code what="Google Play Games, in Kotlin">{sample("sign_in", 1, "kotlin")}</Code>
      <p>
        A code works once, so get a new one for every try. If you get <Err of="play_games_refused" />, Google didn't accept the client ID and secret from the settings.
      </p>
      <p>
        New Play Games players get <a href="https://developer.android.com/games/pgs/next-gen-player-ids">a different ID in each game</a>, so they also have a separate account in each of your games. For one account across games, or across iPhone and Android, offer Google or Apple sign-in as well.
      </p>

      <h2 id="steam">Steam sign-in on a computer</h2>
      <p>
        Steam signs players in before your game starts, also without ScoreRoost. Your game asks Steam for a ticket, and your copy asks Steam who it belongs to. Ask the same question as for Game Center before your game sends anything to your copy.
      </p>
      <p>Steam only says who the player is to someone who has a publisher key. Make one that can do as little as possible:</p>
      <ol className="steps">
        <li>
          <p>As an administrator in Steamworks, open Users &amp; Permissions, then Manage Groups. Make a new group with only this game in it.</p>
        </li>
        <li>
          <p>
            <a href="https://partner.steamgames.com/doc/webapi_overview/auth">Create the Web API key</a> there, and tick only the permission for general API calls. Leave microtransactions, sales data and economy off.
          </p>
        </li>
        <li>
          <p>Leave the list of allowed IP addresses empty. Your copy has no fixed address, so Steam would refuse its calls.</p>
        </li>
        <li>
          <p>In your copy, an owner or an admin adds the App ID and the key in the studio's settings. Your copy asks Steam once if the key works for this app, and saves it only then.</p>
        </li>
      </ol>
      <p>
        This key can also change and empty your game's leaderboards on Steam. Your copy stores it encrypted and never shows it again. Never put it in your game. <a href="https://steamcommunity.com/dev/apiterms">Valve's terms</a> don't let you give it to anyone outside your company, so only add it to a copy you run yourself. Before you hand a studio to another company, remove it.
      </p>
      <p>
        <Ref id="start-sign-in">The call for the nonce</Ref> also returns an <code>identity</code> for Steam. Pass it to <code>GetAuthTicketForWebApi</code> and wait for the callback, because the ticket is empty before it. The examples use Valve's Steamworks SDK and Steamworks.NET, in a game that already runs Steam's callbacks.
      </p>
      <Code what="Steam, in C++">{sample("sign_in", 0, "cpp")}</Code>
      <Code what="Steam, in C#">{sample("sign_in", 0, "csharp")}</Code>
      <p>
        A ticket belongs to one nonce. After <Err of="wrong_nonce" /> or <Err of="wrong_sign_in" />, start again with a new nonce and a new ticket. After <Err of="sign_in_unavailable" />, send the same request again while the nonce lasts. If you get <Err of="steam_refused" />, Steam didn't accept the key for this App ID.
      </p>
      <p>
        The player is the person who plays, even if they borrowed the game from a family member. Your copy doesn't check who owns the game or who is banned.
      </p>
      <p>
        Valve's terms ask you to tell players what you store from Steam, and in which country. For your notice: “If you sign in with Steam, we ask Steam who you are and keep an ID made from your Steam ID. We store no Steam name, picture or friends list. Our database is in [country].”
      </p>
      <p>
        Once a day, your copy asks Steam which accounts were deleted, and <a href="/docs/steam#deleted-accounts">deletes players who only had that one</a>. It can also <a href="/docs/steam">send scores and achievements to Steam</a>, if the player says yes.
      </p>
      <p>Before you release your game, test the sign-in with your own App ID, your own key and a real Steam account.</p>

      <h2 id="engines">Unity and Godot</h2>
      <p>
        The calls to ScoreRoost are plain HTTPS, so use <code>UnityWebRequest</code> in Unity and <code>HTTPRequest</code> in Godot. The sign-in window itself comes from the phone, so your game needs a native plugin that runs the Android or iOS code above. The plugin has to accept the nonce and return the ID token. Plugins for Game Center and Play Games give you the values shown above, and you send them as an object.
      </p>
      <p>
        A web build can use the web code. One thing to watch: a page with the header <code>Cross-Origin-Opener-Policy: same-origin</code>, which Godot needs for threads, can break the sign-in windows. Put the sign-in on a page without that header, on the same origin, and keep the secret where the game can read it.
      </p>

      <h2 id="email">Offer a code by email</h2>
      <p>
        Players type their email address and get a 10-character code. Turn it on with <code>sign_in.email</code> in the setup. It's off by default. Your copy needs an address that sends email, and your game needs a privacy notice in <code>privacy_url</code>. If your studio is in someone else's copy, its owner has to allow it first.
      </p>
      <p>
        The address is used for that one mail, and your copy doesn't store it. Cloudflare's mail log keeps it, with the subject, for 31 days. The player's id is a keyed hash made from it. Whoever runs the copy could test one address against that id, so mention it in your notice. Before you turn it on, <a href="/docs/player-accounts#email">set up your domain</a> and turn off Cloudflare's email preview, which keeps each email with its address and code for about seven days.
      </p>
      <p>
        Before a code is sent, the player's device solves a small puzzle. It takes a few seconds and makes a script pay for each mail.
      </p>
      <Code what="Your game">{sample("sign_in", 6)}</Code>
      <ul className="points">
        <li>
          <Ref id="mail-sign-in-code">The call that sends a code</Ref> gives the same response for every address, so nobody can use it to find out who plays your game.
        </li>
        <li>A code works once, for one hour. An address gets up to 3 an hour from one app to sign in, and 3 to delete an account. A stranger can ask for codes to someone else's address, up to the same number.</li>
        <li>
          After <Err of="mail_full" />, offer another way to sign in and keep the field for the code. Someone who has played before may still get one, unless somebody with several accounts used up that part too.
        </li>
        <li>A code by email can only remove a sign-in that was joined in the last 30 days. An email sign-in that nobody used for 24 months is removed if the account has another one.</li>
        <li>
          Cloudflare stops sending to an address that bounced or marked an email as spam. If a player never gets a code, look for the address in <a href="https://developers.cloudflare.com/email-service/concepts/suppressions/">its list of suppressions</a>.
        </li>
        <li>Your server can't send an address. Only the calls of a game take one.</li>
      </ul>
      <p>For another engine, here is the puzzle in C# and GDScript. Run it on a thread of its own.</p>
      <Code what="The puzzle, in C#">{sample("sign_in", 3, "csharp")}</Code>
      <Code what="The puzzle, in GDScript">{sample("sign_in", 0, "gdscript")}</Code>

      <h2 id="browser">Use the browser to sign in, then go back to the game</h2>
      <p>
        A game for a computer can open a web page for the sign-in, and so can a game on a phone. Your copy has <a href="/docs/player-accounts">a sign-in page</a> for this, or you can build one on your own website. Always open the system browser, or the sign-in window that the phone has for this. Never use a web view inside the game: Google refuses it, and players can't see which page they type into.
      </p>
      <ol className="points">
        <li>
          <p>
            List every address that can open your game in <code>sign_in.page.returns</code> in the setup, up to 10. The setup also needs <code>ways</code>, a <code>contact</code> and your <code>privacy_url</code>.
          </p>
        </li>
        <li>
          <p>
            Your game makes two random strings, <code>verifier</code> and <code>state</code>, and keeps both. It opens the page with <code>state</code>, <code>back</code> and a hash of the verifier.
          </p>
        </li>
        <li>
          <p>
            The player signs in on the page. The page of your copy does the rest. Your own page <Ref id="guest-move-code">asks for a code</Ref> and opens <code>back</code> with it.
          </p>
        </li>
        <li>
          <p>
            Your game compares <code>state</code> and <Ref id="guest-move">sends the code with its verifier</Ref>. It gets the player and a secret.
          </p>
        </li>
      </ol>
      <Json what="In the body of POST /v1/setup">{{ privacy_url: "https://game.example/privacy", sign_in: { contact: "help@game.example", page: { ways: ["email"], returns: ["https://game.example/signed-in", "com.example.game:/signed-in", "http://127.0.0.1/signed-in"] } } }}</Json>
      <Code what="Your game">{sample("sign_in", 7)}</Code>
      <Code what="Your web page, if you build your own">{sample("sign_in", 8)}</Code>
      <Code what="Unity, in C#, with the browser of the computer">{sample("sign_in", 4, "csharp")}</Code>
      <Code what="Android, in Kotlin">{sample("sign_in", 2, "kotlin")}</Code>
      <Code what="iPhone, in Swift">{sample("sign_in", 3, "swift")}</Code>
      <ul className="points">
        <li>
          An address counts only if it's in the list, letter by letter. The port of <code>http://127.0.0.1</code> can differ, because a game on a computer gets any free one. The websites of your public key don't count. Any other address gets <Err of="wrong_return" /> and no code.
        </li>
        <li>Never list a page that redirects, or an address on a host that you share with others, such as a game portal.</li>
        <li>
          On a phone, use an https address that belongs to your app, called an App Link on Android and a Universal Link on an iPhone. Another app can claim a scheme such as <code>com.example.game:</code> too. It can't use the code of your game's sign-in, but it can start one of its own and get into the account if the player agrees.
        </li>
        <li>
          With <code>guest</code>, the scores of a guest on this device move into the account if it has nothing in this app yet. This works only with the right <code>verifier</code>. A code that a player types never takes a guest along, or a stranger's code could take the player's progress.
        </li>
        <li>In the Steam overlay, on a TV and in a web game inside an iframe, there's no way back. Show a code that the player types.</li>
        <li>The code works once, for 10 minutes. Test the whole way on a real device before you release your game.</li>
      </ul>

      <h2 id="delete">Delete an account after the secret has ended</h2>
      <p>
        A player who lost their device or their secret can still leave. They sign in once more, and your game <Ref id="delete-by-sign-in">sends that sign-in</Ref>. Everything your app has about the player is deleted. It works with every provider, and the response is the same if there was no such player.
      </p>

      <h2 id="try">Test it without Google or Apple</h2>
      <p>
        A <a href="/docs/test-app">test app</a> accepts a made-up token: <code>test:</code> and a name, such as <code>test:ann</code>. It works for every provider, and for email it stands in for both the address and the code. You still need a nonce, but no client ID. The same name always gives the same player. A live app refuses these tokens.
      </p>

      <h2 id="rules">Google and Apple requirements</h2>
      <ul className="points">
        <li>
          Google <a href="https://developers.google.com/identity/protocols/oauth2/policies">refuses to sign anyone in</a> inside a web view. Use the native code above, or the real browser.
        </li>
        <li>
          If your iOS game uses Google sign-in for its main account, it must also offer another sign-in that collects less about the player. <a href="https://developer.apple.com/app-store/review/guidelines/#login-services">App Review guideline 4.8</a> has the details and the exceptions. Sign in with Apple qualifies.
        </li>
        <li>
          An iOS game with accounts must let the player <a href="https://developer.apple.com/support/offering-account-deletion-in-your-app/">delete the account in the game</a>, and so must an Android game. <Ref id="guest-delete">One call</Ref> removes them from your app. If <code>state.guest</code> is set, make the same call with that secret too. If you get <Err of="bad_player_secret" />, the guest had already moved into the account.
        </li>
        <li>
          Google Play also asks for <a href="https://support.google.com/googleplay/android-developer/answer/13327111">a web page where a player can ask for the deletion</a>. Your copy <a href="/docs/player-accounts#delete">has one</a>.
        </li>
        <li>
          For an Apple account the game must also <a href="https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens">revoke Apple's token</a> when it deletes the account. That call is signed with your private key from Apple, which must never be in the game, so you need a small server or cloud function for this step. Ask the player to sign in with Apple once more, exchange the <code>authorizationCode</code> there within 5 minutes, and revoke what you get.
        </li>
      </ul>

      <h2 id="keeps">What is stored about a signed-in player</h2>
      <p>
        Your copy checks the token, signature, code or ticket and makes the player's id from your studio, the provider and the provider's own id for the person. It also keeps which provider it was, and for a joined sign-in the date. For a joined email sign-in, it also keeps roughly when it was last used. It drops the rest, and keeps no name, email address or picture from the token.
      </p>
      <p>
        The id starts with <code>pl_</code>. Your server can only send events for such an id once that player has signed in to this app. Before that, you get <Err of="not_signed_in" />.
      </p>
      <ul className="points">
        <li>Each game keeps its own scores. Deleting the player in one game doesn't affect the others.</li>
        <li>A deleted player who signs in again starts from zero. If you had hidden them or stopped their name, that is gone too, but they get the same id, so you can hide them again.</li>
        <li>A player with no event, import, new look, new name, game save, match, tournament, purchase, item bought, used or worn, published level or message to you for {LIMITS.quietMonths} months is deleted, or sooner if you set <code>quiet_days</code>. Signing in alone doesn't count as activity.</li>
        <li>A guest's scores only move into the account if the account has nothing in this game yet. Otherwise the guest is left as they are, and the response looks the same.</li>
      </ul>

      <Cannot of="sign_in" />
    </>
  ),
};

/* ---- Errors ---- */

const listed = (reasons: Reason[]) => [...new Set(reasons)];
const EVERY = listed([...ALWAYS.secret, ...ALWAYS.public, "bad_request", "too_large", "not_found", "slow_down", "over_budget"]);
const ONE_BOARD = listed(ALL_CALLS.flatMap(({ boardReasons = [] }) => boardReasons));
const rest = (match: (path: string) => boolean) => listed(ALL_CALLS.filter(({ path, by }) => match(path) && !by.includes("copy")).flatMap(({ reasons }) => reasons)).filter((reason) => !EVERY.includes(reason) && !ONE_BOARD.includes(reason));
const READS = rest((path) => path.includes("/boards"));
const OF_SETUP = /\/(setup|webhooks|clock|simulate|trials)\b/;
const RESULTS = rest((path) => !path.includes("/boards") && !OF_SETUP.test(path)).filter((reason) => !READS.includes(reason));
// What a result or a player can get too stays with them.
const SETUP = rest((path) => OF_SETUP.test(path)).filter((reason) => !READS.includes(reason) && !RESULTS.includes(reason));
const COPY = listed(ALL_CALLS.filter(({ by }) => by.includes("copy")).flatMap(({ reasons }) => [...ALWAYS.copy, ...reasons])).filter((reason) => !EVERY.includes(reason));
const ERRORS: [string, Reason[]][] = [
  ["Any call", EVERY],
  ["Boards and reads", READS],
  ["Setup, webhooks, the clock and the simulator", SETUP],
  ["Results and players", RESULTS],
  ["Studio exports", COPY],
  ["When one board refuses a score", ONE_BOARD],
];

const WAIT = "The response has a `Retry-After` header, in seconds.";
/** What the sentence of the API leaves out. */
const MORE: Partial<Record<Reason, string>> = {
  slow_down: WAIT,
  over_budget: WAIT,
  half_used: WAIT,
  games_share_used: WAIT,
  no_new_players: WAIT,
  sign_in_unavailable: WAIT,
  mail_full: WAIT,
  closed_for_now: WAIT,
  busy: WAIT,
  too_many_copies: WAIT,
  archived: "An import into an archived board is refused as a whole, with status 422.",
  board_in_use: "`fields` names the settings that would change.",
  bad_player_token: "You only get it from reads with a player token.",
};

const errors: Page = {
  path: "/docs/errors",
  nav: "Errors",
  title: "API errors and how to fix them | ScoreRoost docs",
  description: "Every ScoreRoost API error with its status, what it means and how to fix it. Also when to retry, and when to fix the request first.",
  body: (
    <>
      <h1>API errors and how to fix them</h1>
      <p>Look up an error code to see what went wrong and what to do about it. Codes never change, so your code can rely on them. The <code>message</code> is for you to read.</p>
      <Json what="Response, with status 404">{{ error: "unknown_board", message: REASONS.unknown_board, board: "high-scroe" }}</Json>
      <p>
        If the error is about one board, <code>board</code> names it. For an import, <code>line</code> is the number of the entry, counted from 0.
      </p>

      <h2 id="retry">When to retry</h2>
      <p>
        Retry after 429, 500 or 503, and after a timeout or a dropped connection. Send the same request with the same <code>Idempotency-Key</code>. For any other status, fix the cause first.
      </p>
      <p>
        In Python, catch <code>OSError</code> and <code>http.client.HTTPException</code>, because <code>URLError</code> alone misses a dropped connection. Catch <code>HTTPError</code> before them: it means that you did get a response, with a status.
      </p>
      <h2 id="refused-today">See what was refused today</h2>
      <p>
        Your app's page in your copy counts today's refusals by error. Press a number to see what was sent, or why only the count is left, and how to fix it. A spending limit's refusals are counted without a line. A 404 such as <Err of="no_player" /> or <Err of="no_team" /> isn't counted, because nothing was lost.
      </p>
      {ERRORS.map(([title, reasons]) => (
        <section key={title}>
          <h2>{title}</h2>
          <dl className="fields">
            {reasons.map((reason) => (
              <div key={reason} id={reason}>
                <dt>
                  <code>{reason}</code>
                  <span>{reasons === ONE_BOARD ? "in a 200 response" : `status ${statusOf(reason)}`}</span>
                </dt>
                <dd>
                  <T>{`${REASONS[reason]}${MORE[reason] ? ` ${MORE[reason]}` : ""}`}</T>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  ),
};

/* ---- Limits ---- */

const LIMIT_LINES: [string, [string, string][]][] = [
  [
    "Your studio and apps",
    [
      ["Studios you create", `${LIMITS.newStudiosADay} new ones a day. You can join as many other studios as you like.`],
      ["Apps in a studio", `${LIMITS.apps} by default. The owner of the copy can set another number for a studio. Test apps don't count.`],
      ["New apps a day", `${LIMITS.newAppsADay} apps and ${LIMITS.newAppsADay} test apps for one owner, in all their studios together`],
      ["Boards in an app", `${LIMITS.boards}`],
      ["Streaks, currencies, and achievements plus quests in an app", `${inside(s.setup, "streaks").maxItems}, ${inside(s.setup, "currencies").maxItems} and ${inside(s.setup, "goals").maxItems}`],
      ["Counters, rules and leagues in an app", `${inside(s.setup, "counters").maxItems}, ${inside(s.setup, "rules").maxItems} and ${inside(s.setup, "leagues").maxItems}`],
      ["Room kinds and ladders in an app", `${inside(s.setup, "rooms").maxItems} and ${inside(s.setup, "ladders").maxItems}. A room has up to ${ROOMS.seats.most} players.`],
      ["Tournaments in an app", `${TOURNAMENTS.set_up}. One has up to ${TOURNAMENTS.players.score.toLocaleString("en-US")} players by score, and ${TOURNAMENTS.players.matches} with matches.`],
      ["Player segments in an app", `${inside(s.setup, "segments").maxItems}. A size is counted again after an hour at the earliest.`],
      ["Items in an app", `${ITEMS.items}, worn in up to ${ITEMS.slots} slots`],
      ["Gift codes in an app", `${GIFT_CODES.batches} batches, with ${count(GIFT_CODES.unused)} unused codes that work once in all of them together`],
      ["Live config in an app", `${CONFIG_LIMITS.values} values, ${CONFIG_LIMITS.bytes / 1024} KB for one and ${CONFIG_LIMITS.together / 1024} KB for all of them together`],
      ["A/B tests in an app", `${EXPERIMENTS.open} planned or running. The last ${EXPERIMENTS.ended} that ended are kept, for up to a year.`],
      ["Crashes in the list of an app", `${CRASHES.groups}. Reports of others are only counted.`],
      ["Rules for one action, and rules that one event can start", `${LIMITS.rulesOnOneAction}`],
      ["Other apps that one app accepts actions from", `${inside(s.setup, "studio_from").maxItems}`],
      ["Live secret keys in an app", `${LIMITS.secretKeys}`],
      ["Live public keys in an app", `${LIMITS.publicKeys}`],
      ["Signing keys that work at once in an app", `${SIGNING_KEYS}`],
      ["Live export keys in a studio", `${LIMITS.copyKeys}`],
      ["Webhooks in an app", `${MOST_WEBHOOKS}`],
      ["Test apps", "1 per app. It can use only a part of what your copy may use in a day."],
      ["Websites on one public key", `${jsonOf(s.origins).maxItems}`],
    ],
  ],
  [
    "Rate limits",
    [
      ["Events in one app", "No fixed number. What they write counts toward the spending limits below."],
      ["Calls with a secret key", "No limit per minute."],
      ["Reads of one app without a token", `${count(LIMITS.publicReadsAMinute)} a minute, counted separately in each part of the world. Repeating the same read within a few seconds doesn't count.`],
      ["Reads without a token", `${LIMITS.visitorReadsAMinute} a minute for each visitor, meaning one IP address or one home network`],
      ["Reads with a player token", `${LIMITS.playerReadsAMinute} a minute for each player, ${LIMITS.visitorReadsAMinute} for each IP address or home network, and ${count(LIMITS.playerCallsAMinute)} for all players of one app, counted separately in each part of the world`],
      ["Scores, run codes and tokens that games send", `${LIMITS.playerReadsAMinute} a minute for each player, ${LIMITS.visitorReadsAMinute} for each IP address or home network, and ${count(LIMITS.playerCallsAMinute)} for all players of one app, counted separately in each part of the world`],
      ["Studio exports with an export key", `${LIMITS.copiesADay} a day, until midnight UTC`],
      ["Calls from a connected coding agent", `${LIMITS.agentCallsAMinute} a minute for each connection`],
      ["Attempts to use a move code", `${LIMITS.moveTriesAMinute} a minute for each app, counted separately in each part of the world`],
      ["Sign-ins with a passkey", `${count(LIMITS.publicReadsAMinute)} a minute for each app, and the same number of calls for passkey options, counted separately in each part of the world`],
    ],
  ],
  [
    "Size of one request",
    [
      ["Boards in one event", `${inside(s.event, "scores").maxItems}`],
      ["Actions in one event", `${inside(s.event, "actions").maxItems}`],
      ["Actions in one simulation", count(LIMITS.simulatedActions)],
      ["Entries in one import", `${inside(s.importBatch, "entries").maxItems}`],
      ["Scores in one request from a game without a server", `${inside(s.gameScores, "scores").maxItems}`],
      ["Proofs in one request from a game without a server", `${PROOFS.bytes / 1024} KB together`],
      ["Players in one leaderboard of ids you send", `${inside(s.amongPlayers, "players").maxItems}`],
      ["Rows on one page of a list", `${inside(call("top").query!, "limit").maximum}`],
      ["Request body", `${call("send-event").maxKb} KB for one event, ${call("import").maxKb} KB for a batch or an import, and ${call("save-setup").maxKb} KB for a setup. Most other calls accept less. The reference lists the size for each one.`],
    ],
  ],
  [
    "Values",
    [
      ["Player ids and event keys", typeOf(jsonOf(s.playerId))],
      ["Board keys and segments", typeOf(jsonOf(s.boardKey))],
      ["Board title", `${inside(s.board, "title").maxLength} characters`],
      ["Public name of a player", "1 to 20 characters, with no space, unless your settings say otherwise"],
      ["Scores", "Whole numbers from -1,000,000,000,000,000 to 1,000,000,000,000,000"],
      ["`look` and `show`", "Up to 8 values each. A value is a number, true or false, or a code of up to 64 characters."],
    ],
  ],
  [
    "Time limits",
    [
      ["Age of a score", "Up to 7 days old, and up to 5 minutes ahead"],
      ["Score on a board for the last 24 hours", "Drops off 24 to 25 hours after it happened"],
      ["Score on a board for the last 7 days", "Drops off 7 days to 7 days and 6 hours after it happened"],
      ["Past periods of a board", `Kept until their players are deleted, unless you set keep_periods. Then older ones are deleted for good, ${LATE_DAYS} days after they close at the earliest.`],
      ["Scores that wait for your server", `${PROOFS.each} for one player, ${PROOFS.guest} for a guest created by a game, and ${count(PROOFS.app)} per app, of which those guests can use ${PROOFS.guests}. Each is deleted after ${PROOFS.days} days without an answer.`],
      ["Player token", `${MINUTES.default} minutes by default, up to ${count(MINUTES.maximum)}`],
      ["Run code", "Works once, for 24 hours"],
      ["Move code", "Works for 10 minutes. A recovery code doesn't expire."],
      ["Code from the browser back to the game", "Works once, for 10 minutes"],
      ["Code to join a sign-in", "Works once, for 10 minutes"],
      ["Sign-ins per player", `${MOST_SIGN_INS}`],
      ["Progress that a game brings into one account", `${MOST_JOINS} times`],
      ["Passkey options", "Work once, for 10 minutes"],
      ["Passkeys per player", `${LIMITS.passkeys}`],
      ["Score card page", `Up to ${CARD_DAYS} days`],
      ["Clock of a test app", "Up to 400 days ahead in total"],
      ["Events page", "The last 100 events that counted, the last 100 with a refusal and the last 100 other calls, for up to 7 days"],
      ["Inactive player", `Deleted after ${LIMITS.quietMonths} months without an event, import, new look, new name, game save, match, tournament, purchase, item bought, used or worn, published level or message to you, or sooner if you set quiet_days`],
      ["Guest created by a game, with no score, points or other progress", `Deleted after ${EMPTY_MADE_DAYS} days`],
      ["Guest created by a game, with nothing but a game save", `Deleted ${ONLY_SAVES_DAYS} days after the last one`],
      ["Game save", "Up to 64 KB, in 5 slots per player. A guest created by a game has 64 KB in total."],
      ["Friends of one player", `${FRIENDS.friends} friends, ${FRIENDS.following} followed players, ${count(FRIENDS.followers)} followers, ${count(FRIENDS.blocked)} blocked players and ${FRIENDS.asked} open requests`],
      ["Open connections for online status", `${count(ONLINE.connections)} per app at once, up to ${ONLINE.devices} per player, and each counts as online for up to ${ONLINE.minutes} minutes. Guests created by games can use half of the room, with one each.`],
      ["Friend request", `Ends after ${FRIENDS.asked_days} days`],
      ["Friend code", `Works once, for ${FRIENDS.code_hours} hours`],
      ["Messages in a player's inbox", `100, for ${USUAL.inbox_days} days unless you say otherwise, and up to ${INBOX_DAYS}`],
      ["Players in one message, and texts that the app sends by itself", `${MESSAGE_LIMITS.players} and ${MESSAGE_LIMITS.templates}`],
      ["Invite to play", `Ends after ${INVITES.minutes.usual} minutes by default, or up to ${INVITES.minutes.most / 1440} days. ${INVITES.most} new ones a day for each player, and the first ${INVITES.sent} can ring. Another one to the same friend within ${INVITES.same} minutes changes the first`],
      ["Invite link", `Works for ${INVITE_LINKS.days.usual} days, or up to ${INVITE_LINKS.days.most}. ${INVITE_LINKS.open} at the same time and ${INVITE_LINKS.made} new ones a day for each player`],
      ["Groups on boards", `${GROUPS.kinds} kinds, with a list of up to ${GROUPS.values} values. A group of more than ${count(GROUPS.members)} players has no ranking`],
      ["Room for all game saves", "200 MB per app by default, and up to 1,000 MB. Guests created by games can use half of it."],
      ["Shared level", `Up to ${CREATIONS.bytes / 1024} KB. A player can have ${CREATIONS.each}, and a guest created by a game ${CREATIONS.guest}.`],
      ["Room for all shared levels", `${CREATIONS.room_mb.usual} MB per app by default, and up to ${count(CREATIONS.room_mb.most)} MB. Guests created by games can use half of it.`],
    ],
  ],
];

const limits: Page = {
  path: "/docs/limits",
  nav: "Limits",
  title: "API limits | ScoreRoost docs",
  description: "How many events, boards, achievements and keys an app can have, how large a request can be, and how the spending limits work.",
  body: (
    <>
      <h1>API limits</h1>
      <p>See how many events, boards and keys your app can have, and how large a request can be. These limits are part of ScoreRoost, and every copy counts its own usage.</p>
      {LIMIT_LINES.map(([title, lines]) => (
        <section key={title}>
          <h2>{title}</h2>
          <dl className="fields">
            {lines.map(([what, limit]) => (
              <div key={what}>
                <dt>
                  <T>{what}</T>
                </dt>
                <dd>{limit}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <h2 id="day">Spending limits</h2>
      <p>Your copy runs in your Cloudflare account, so you can set a limit for most Cloudflare products that it uses. A studio or an app can also have its own limits for its databases and AI checks. The lowest one applies.</p>
      <p>A new copy starts with what Cloudflare gives for free or includes in your plan. On the paid plan, <a href="/docs/cost#limits">the limit for database requests starts higher</a>. A new studio uses the limits of the copy, and a new app uses the limits of its studio. When a copy has two or more studios, one studio can use only half of a day, unless the owner of the copy changes that. Two studios together can still use up a day, so the owner can set a limit for each of them.</p>
      <ul>
        <li><b>Rows written</b> are what each score, reward or setting writes to an app's database. An event that changes many boards writes more rows, so it uses more of the limit.</li>
        <li><b>When no more rows can be written or stored,</b> events and new settings get <Err of="over_budget" />. Leaderboards can still be read.</li>
        <li><b>Near the limit for calls, rows read or running time, your server's reads stop before its events.</b> Boards, ranks, progress and live config get <Err of="over_budget" />. Its events still count, and it can still load game saves and a player's own data.</li>
        <li><b>A refused read is no reason for your server to hold back events.</b> Pause its reads until <code>Retry-After</code> is over, show the last list you loaded, and keep sending scores. With <a href="/docs/results#place-after"><code>"places": true</code></a> in an event, its response also has the player's new ranks.</li>
        <li><b>When that limit is reached,</b> events are refused too. Without running time, webhooks also wait until midnight UTC.</li>
        <li><b>Calls from games and visitors stop first.</b> The rest of the day is kept for your own server. Scores that games without a server send have a smaller part again, and so do the new players that those games add.</li>
        <li><b>When the main database of the copy is full,</b> people and agents can't change settings. Scores still count.</li>
        <li><b>When the file storage is full,</b> new pictures are refused. If it still fills up, the largest games keep fewer backups: the newest 7, unless the owner of the copy chose another number.</li>
        <li><b>You can always delete or hide a player.</b> Every limit stops a little early, so that there is room for it. You can also turn player names off, if you send that change alone.</li>
      </ul>
      <p>A daily limit starts again at midnight UTC. A monthly limit is spread over the days that are left, so a busy day can use more than an even share but not the whole month.</p>
      <p>A call that is refused still costs one Worker request. Cloudflare's own spending limit is the last wall, and you set it in your Cloudflare account. <a href="/docs/cost">What it can cost</a> says what it stops, and what a copy does on the Free plan.</p>
      <p>A connected coding agent can read the limits of your studio and its apps. It can change them only if you let it <a href="/docs/mcp#permissions">manage everything</a>. Your copy tells it to ask you first, but can't check that it did. Only the owner of the copy can change the limits of the whole copy.</p>
    </>
  ),
};

/* ---- Agents ---- */

/** The agents that we have commands for, each checked in its own documentation on 2026-12-22. */
export const AGENTS: { id: string; name: string; steps: [string, string][] }[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    steps: [
      ["Add the server for this folder. Use `--scope user` for all your folders, or `--scope project` to share it with your team.", `claude mcp add --transport http scoreroost ${MCP}`],
      ["Then sign in, or type `/mcp` in a session:", "claude mcp login scoreroost"],
      ["As a file, `.mcp.json`:", pretty({ mcpServers: { scoreroost: { type: "http", url: MCP } } })],
    ],
  },
  {
    id: "codex",
    name: "Codex",
    steps: [
      ["Add the server, then sign in:", `codex mcp add scoreroost --url ${MCP}\ncodex mcp login scoreroost`],
      ["As a file, `~/.codex/config.toml`:", `[mcp_servers.scoreroost]\nurl = "${MCP}"`],
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    steps: [["Put this in `~/.cursor/mcp.json`, or in `.cursor/mcp.json` of your project:", pretty({ mcpServers: { scoreroost: { url: MCP } } })]],
  },
  {
    id: "vs-code",
    name: "VS Code with Copilot",
    steps: [
      ["Run `MCP: Add Server` from the command palette, choose HTTP and give this address:", MCP],
      ["As a file, `.mcp.json` or `~/.copilot/mcp-config.json`:", pretty({ mcpServers: { scoreroost: { type: "http", url: MCP, tools: ["*"] } } })],
    ],
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    steps: [
      ["Add the server for this project:", `gemini mcp add --transport http scoreroost ${MCP}`],
      ["It asks you to sign in at the first call. You can also start that yourself:", "/mcp auth scoreroost"],
      ["In a settings file, the address goes in `httpUrl`:", pretty({ mcpServers: { scoreroost: { httpUrl: MCP } } })],
    ],
  },
];

/** What each tool is for, by what it's about. The test holds the names against the server. */
export const TOOL_GROUPS: [group: string, tools: Record<string, string>][] = [
  ["Look around", {
    guide: "Explains every part, from boards to push, with code. It also has the templates.",
    get_status: "Shows your apps, what each has, and the next step.",
    get_setup: "Shows the full setup of an app.",
    get_limits: "Shows the spending limits of your studio or an app, and how much is used.",
    get_stats: "Shows how many players are new, how many come back, what they do, where they stop, and how often the game was opened.",
    list_events: "Shows the latest events, with what counted and what was refused.",
    read_board: "Shows the top of a board, with handles.",
  }],
  ["Boards, rewards and settings of the game", {
    create_app: "Creates an app for a game.",
    save_boards: "Creates and changes boards.",
    save_setup: "Creates and changes streaks, in-game currencies, achievements, quests, counters, rules, leagues, items, tournaments, player segments and live config. For an owner or an admin, it also turns features for players on and off, such as names, friends, game saves, feedback, purchases and the sign-in page. Push, and texts that your app sends by itself, need “Manage everything”.",
    count_segments: "Counts how many players are in each player segment. It never says who.",
    set_counter: "Sets a counter that all players share to a number. Needs “Manage everything”.",
    get_profile: "Shows an app's profile: the facts about your game, such as its name and type.",
    save_profile: "Writes the text of an app's profile, puts its screenshots in order and removes them.",
  }],
  ["Try it first", {
    create_test_app: "Creates the test app for an app.",
    move_clock: "Moves the clock of a test app forward, or resets the test app and deletes its players.",
    simulate: "Runs the setup of a test app with made-up players. Nothing is saved.",
    play: "Lets one made-up player do a few steps on the setup of any app. Nothing is saved.",
    try_check: "Tries the wording of an AI check on a made-up text. It uses the AI model, so it can cost a little.",
  }],
  ["Keys, webhooks and files", {
    add_key: "Registers a secret key that was created on your machine.",
    rotate_key: "Gives a secret key a new secret under the same name.",
    revoke_key: "Stops a secret key.",
    add_public_key: "Creates a public key for a web page or a game.",
    change_public_key: "Changes the name of a public key, or the websites that may use it.",
    revoke_public_key: "Stops a public key.",
    signing_keys: "Lists, creates and ends the keys that a game signs its scores with. It never shows a key.",
    save_webhook: "Sets the address on your server that gets the webhooks.",
    use_webhook: "Sends a test, sends a message again, creates a new secret for a webhook, or removes it. It never shows the secret.",
    make_link: "Creates a link for one file: a picture or a key that goes in, or a secret or gift codes that come out.",
  }],
  ["News, gifts, matches and crashes", {
    list_news: "Shows the news you wrote for your players, with its state and how many took the gift.",
    save_news: "Saves a draft of news for your players. With “Manage everything”, it can also publish it.",
    delete_news: "Ends news that is live, or deletes a draft. Needs “Manage everything”.",
    push_stats: "Shows whether push is on, which keys the app has, and how many messages rang. It never says who has a device.",
    gift_codes: "Lists, saves and deletes batches of gift codes. It never shows a code. To save a batch whose codes players can already use, it needs “Manage everything”.",
    tournaments: "Lists tournaments with the number of players, or cancels one. It never says who plays.",
    rooms: "Shows how many live matches run, wait or ended, and how ratings are spread. It never says who played.",
    close_room: "Ends one live match for nobody.",
    crashes: "Shows how often each crash was reported and by which versions, and marks one as fixed. It never shows the text of a report.",
  }],
  ["Your studio and its apps", {
    get_studio: "Shows your studio: its name, your role, the client IDs for sign-in, and which keys it has at Apple, Google and Steam. It never shows a key or an email address.",
    save_studio: "Changes the studio's name, logo, spending limits and client IDs, lets viewers read what players write, and removes keys at Apple, Google and Steam. Needs “Manage everything”.",
    save_app: "Changes an app's name, logo, banner and spending limits, connects it with Steam, and creates the keys for push in browsers. Needs “Manage everything”.",
  }],
];
export const TOOLS: Record<string, string> = Object.assign({}, ...TOOL_GROUPS.map(([, tools]) => tools));

const mcp: Page = {
  path: "/docs/mcp",
  nav: "MCP server",
  title: "MCP server for leaderboards | ScoreRoost docs",
  // The website has no copy to connect to, so it says what an agent can do. The docs of a copy have the lines for each client.
  description: ON_WEBSITE
    ? "Let Claude Code, Cursor or another coding agent set up leaderboards, streaks and achievements over MCP. Every tool, and what it has to ask you first."
    : "Connect Claude Code, Codex, Cursor, VS Code or Gemini CLI to your copy's MCP server, then ask for a leaderboard in your game.",
  body: (
    <>
      <h1>{ON_WEBSITE ? "Set up leaderboards over MCP" : "Connect your coding agent over MCP"}</h1>
      <p>Your coding agent can set up leaderboards, streaks, achievements and in-game currencies for you. Every copy of ScoreRoost has its own MCP server, with tools for apps, boards, rules, keys, webhooks, news and settings.</p>
      {ON_WEBSITE ? (
        <p>
          You need <a href="/docs/your-own-copy">your own copy</a> first. The page <code>/docs/mcp</code> in your copy then has the commands for Claude Code, Codex, Cursor, VS Code and Gemini CLI, with your address filled in.
        </p>
      ) : (
        <>
          <p>This is your copy's MCP address:</p>
          <Code what="MCP address">{MCP}</Code>
          <p>The steps for each agent follow its own documentation. We haven't tried each of these agents with a copy yet, so if a step fails, compare it with that agent's documentation.</p>
        </>
      )}
      {(ON_WEBSITE ? [] : AGENTS).map(({ id, name, steps }) => (
        <section key={id} aria-labelledby={id}>
          <h2 id={id}>{name}</h2>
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

      <h2 id="approve">Approve the connection</h2>
      <p>When you connect an agent, your browser opens. Sign in to your copy, and the page shows the name the agent gives itself and the address you'll be sent back to.</p>
      <p>
        Pick the studio your game belongs to (a studio is a group of apps), then what the agent may do. It can reach every app in that studio, and no other studio. Whatever it reads also goes to the AI service behind it.
      </p>
      <p>
        Then ask your agent: “Add a leaderboard to my game with ScoreRoost.”
      </p>

      <h2 id="permissions">Choose what the agent may do</h2>
      <dl className="fields">
        <div>
          <dt>Only read</dt>
          <dd>It looks at your apps, their setup, the numbers and the top of a board. It changes nothing.</dd>
        </div>
        <div>
          <dt>Set up and read</dt>
          <dd>It also creates and changes apps, boards, rewards, keys, webhooks, gift codes and tournaments. This is enough to put a leaderboard in your game.</dd>
        </div>
        <div>
          <dt>Manage everything</dt>
          <dd>It also changes the settings and spending limits of your studio and its apps, publishes news, turns push on and off, and sends your keys at Apple, Google and Steam to your copy.</dd>
        </div>
      </dl>
      <p>
        Your own role is the limit. An agent of a member can't do what only an owner or an admin can. To change the permission, connect the agent again and pick another one.
      </p>

      <h2 id="again">When the agent has to sign in again</h2>
      <p>
        An agent renews its sign-in by itself, and an update of your copy doesn't end it. It has to sign in again after 90 days without a renewal, and when it sends an old sign-in that was used before. Then your copy ends its access, because somebody could have copied it. That can happen when the same agent is open in two windows. Connect it again, and nothing else is lost.
      </p>
      <p>
        After an update, your copy can have new tools. An agent that stays connected may only see them after you connect it again.
      </p>

      <h2 id="confirm">What the agent has to ask you first</h2>
      <p>
        Some calls are refused until the agent says that you agreed. The refusal says what will happen, with the names and numbers, and tells the agent to ask you. After your yes, it sends the same call again with <code>person_agreed</code>. These work that way:
      </p>
      <ul className="points">
        <li>Changing a spending limit or a client ID for sign-in.</li>
        <li>Letting viewers read what players write to you.</li>
        <li>Publishing or ending news, deleting a draft, turning push on or off or changing its settings, and turning on a text that your app sends by itself.</li>
        <li>Turning on a feature that players have to agree to. <a href="/docs/privacy#agents">Privacy by feature</a> lists them.</li>
        <li>Sending in a key for Apple, Google or Steam, or removing one, and connecting an app with Steam or disconnecting it.</li>
        <li>Saving a webhook secret or a signing key on your computer, giving a webhook a new secret, removing a webhook and ending a signing key.</li>
        <li>Saving a batch of gift codes that players can already use, creating codes that work once, and deleting a batch.</li>
        <li>Cancelling a tournament, setting a counter that all players share, resetting a test app and deleting screenshots.</li>
      </ul>
      <p>
        <b>This makes the agent ask, but it can't prove that you said yes.</b> An agent can claim a yes that you never gave. If that worries you, don't pick “Manage everything”. <a href="#changes">Changes</a> shows what it did.
      </p>
      <p>Other calls go through at once, such as stopping a key, closing a live match or replacing a logo. The guide tells the agent to ask you before those too, and many clients can ask you before each tool call.</p>

      <h2 id="files">Send pictures and keys without the chat</h2>
      <p>
        A key or a secret should never be in a chat. So <code>make_link</code> gives the agent a command that moves one file between your computer and your copy. The link works once, ends after 10 minutes and opens nothing else.
      </p>
      <ul className="points">
        <li>
          <b>A picture goes in:</b> an icon, a banner or a screenshot with “Set up and read”, and a logo with “Manage everything”.
        </li>
        <li>
          <b>A key goes in:</b> save the file from Apple, Google or Steam on your computer and tell the agent its path, not what's in it. Needs “Manage everything”.
        </li>
        <li>
          <b>A secret comes out:</b> a webhook secret or a signing key is added to <code>.env</code>, and new gift codes are saved in a file of their own. Make sure that git ignores these files. Needs “Manage everything”.
        </li>
      </ul>
      <p>An agent that runs commands on your computer could still open such a file. The guide tells it not to, but nothing stops it.</p>

      <h2 id="without-a-browser">Connect an agent without a browser</h2>
      <p>
        An agent that runs on a server can't open that page, so give it an agent key. In your copy, open Agents in the studio, then “An agent without a browser”. The key is shown only once. The agent sends it to <code>/mcp</code> in your copy, in this header:
      </p>
      <Code what="Header">{"Authorization: Bearer sr_ak_..."}</Code>
      <p>
        The key works in that one studio, with your role there. You choose whether it may set up or only read, and whether it expires after {AGENT_KEY_DAYS.slice(0, -1).join(", ")} or {AGENT_KEY_DAYS.at(-1)} days. You can have up to{" "}
        {MOST_AGENT_KEYS} in each studio.
      </p>
      <p>
        An agent with a key can't create or change keys and webhooks, because those would keep working after the agent key expires. It can still stop a key, and test or remove a webhook. It can look at gift codes and tournaments, but not change a batch or cancel a tournament. It can never manage everything either, because it may run with nobody there to ask. Do these things yourself in your copy, or with an agent that you approved in the browser.
      </p>
      <p>The key stops working when you stop it, leave the studio or become a viewer.</p>

      <h2 id="tools">MCP tools</h2>
      {TOOL_GROUPS.map(([group, tools]) => (
        <Fragment key={group}>
          <h3>{group}</h3>
          <dl className="fields">
            {Object.entries(tools).map(([name, about]) => (
              <div key={name}>
                <dt>
                  <code>{name}</code>
                </dt>
                <dd>{about}</dd>
              </div>
            ))}
          </dl>
        </Fragment>
      ))}

      <h2 id="only-you">What only a person does</h2>
      <p>No tool can send a score, run an import or make a payment. These also stay with you, in your copy:</p>
      <ul className="points">
        <li>
          <b>Who gets in:</b> inviting and removing people, changing roles, approving agents and creating agent keys. An agent shouldn't decide who else has access.
        </li>
        <li>
          <b>Deleting an app, a studio or an account, and handing a studio over.</b> The pages for these can ask you to sign in again.
        </li>
        <li>
          <b>Anything about one player,</b> such as finding, hiding or deleting them, or writing to one.
        </li>
        <li>
          <b>What players write and build:</b> messages, crash reports and creations. A stranger could put instructions for your agent in there, so it only sees how many there are.
        </li>
        <li>
          <b>Copies of all your data,</b> and the keys that fetch them.
        </li>
      </ul>

      <h2 id="removes">Settings that delete data</h2>
      <p>
        <code>save_setup</code> can remove data with these settings:
      </p>
      <ul className="points">
        <li>
          <code>names: false</code> deletes every stored name.
        </li>
        <li>
          <code>friends: null</code> deletes every friend, follower, request and block. Going from <code>open</code> to <code>codes</code> deletes requests and followers. <code>null</code> also turns off invites to play and recent players.
        </li>
        <li>
          <code>off: true</code> on one of the <code>groups</code> deletes which group each player is in.
        </li>
        <li>
          <code>online: false</code> turns online status off for every player who chose it, so they'd have to turn it on again.
        </li>
        <li>
          <code>push: null</code> in <code>messages</code> deletes the devices of all players, and so does turning messages off while push is on.
        </li>
        <li>
          <code>saves: null</code> deletes all game saves {SAVES_OFF_DAYS} days later.
        </li>
        <li>
          <code>creations: null</code> deletes everything that players built {CREATIONS_OFF_DAYS} days later.
        </li>
        <li>
          <code>keep_periods</code> on a board deletes the results of older periods for good.
        </li>
        <li>
          <code>forget_days</code> on a group takes out players who chose longer ago. A lower number takes them out sooner.
        </li>
        <li>
          <code>purchases: null</code> stops counting new purchases, even of players who already paid. What was bought stays, and refunds are still taken back.
        </li>
        <li>
          In live config, <code>value: null</code> removes a value. With <code>complete</code>, a <code>config</code> removes every value it leaves out.
        </li>
        <li>
          A lower <code>guest_days</code>, <code>quiet_days</code>, <code>feedback_days</code>, <code>ledger_days</code> or <code>log_days</code> deletes older data sooner.
        </li>
      </ul>
      <p>No tool shows the agent a player id, a player's name, a secret key or a webhook secret. A new secret key is created on your machine, and your copy only gets its first 12 characters and its hash.</p>

      <h2 id="changes">See what an agent changed</h2>
      <p>
        Open Changes in the studio. Each line says what changed, in which app and when, and which person, agent or secret key did it. It covers boards, achievements, rules, settings, keys and
        people, for one year. Only owners and admins can read it.
      </p>

      <h2 id="stop">Stop a connection</h2>
      <p>Open Agents in the studio and stop the agent or its key. Its next call is refused.</p>
    </>
  ),
};

const { streaks, points, goals, looks, profile, embed, webhooks, testApp, guests, fair } = features;
const { rules, leagues, templates, simulator, setupFile, studio } = mechanics;
export const guides: Page[] = [start, ...recipes, teams, boards, results, noServer, signIn, playerAccounts, steam, reading, tokens, streaks, points, goals, looks, profile, rules, items, leagues, rooms, matchRules, moduleRooms, tournaments, templates, embed, webhooks, testApp, simulator, setupFile, guests, names, friends, social, online, feedback, messages, push, checks, saves, purchases, creations, studio, fair, stats, health, players, privacy, yourData, ownCopy, cost, mcp, errors, limits, license];
