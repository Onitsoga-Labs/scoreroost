import { needLine, noticeOf } from "../worker/consent";
import { CREATIONS_OFF_DAYS } from "../worker/end-dates";
import { CANNOT } from "../worker/guide";
import { CREATIONS, CREATION_REASONS } from "../worker/numbers";
import { APP } from "../worker/reference";
import { Ending, ForAdults, Ref, Stores, call, count } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/* What players build and share. test/creations-docs.test.ts runs the code of this page and measures its rows. */

/** First plays of guests in a day on the free plan: what games may write for levels there, by the rows of one play. The test works it out from the limits. */
export const FREE_PLAYS = 1000;
/** Rows that one call writes in the app's database. With a webhook or a mark on many boards it is more. */
export const LEVEL_ROWS = { publish: 10, play: 7, like: 4, score: 10 };

export const READ = `// What your levels look like is up to you. These are rows of text, such as ["#####", "#S.E#", "#####"].
function readLevel(content) {
  try {
    const { rows } = JSON.parse(content);
    const fits = Array.isArray(rows) && rows.length > 0 && rows.length <= 40 && rows.every((row) => typeof row === "string" && /^[#.SE]{1,40}$/.test(row));
    return fits ? rows : null;
  } catch {
    return null; // Not even JSON.
  }
}

// \`typed\` is a code from a list, or one that the player typed. Null if there's no level to play.
async function startLevel(typed) {
  const level = await openLevel(typed);
  const rows = level.error ? null : readLevel(level.content);
  if (!rows) return null;
  await playLevel(level.code); // Counts once per player, and does nothing without join().
  return { code: level.code, version: level.version, title: level.title, rows };
}`;

export const SCORE = `// \`userId\` comes from your own session, \`round\` from the game, and \`id\` is your own id of this round.
async function saveTime(userId, id, round, milliseconds) {
  const response = await fetch("${APP}/v1/events", {
    method: "POST",
    headers: { Authorization: \`Bearer \${process.env.SCOREROOST_KEY}\`, "Content-Type": "application/json", "Idempotency-Key": id },
    body: JSON.stringify({
      player: userId,
      occurred_at: new Date().toISOString(),
      scores: [{ board: "level-times", creation: round.code, creation_version: round.version, score: milliseconds }],
    }),
  });
  return (await response.json()).scores?.[0]; // { result: "counted", ... }, or a reason such as creation_changed.
}`;

export const FAKED = `// Ask for the run code when the round starts, after startLevel().
const startRun = async () => (await call("POST", "/runs", { board: "level-scores" }, state.secret)).run;

// \`key\` is a new crypto.randomUUID() for each round. Send the same one again after "offline".
const finishLevel = (round, run, score, key) =>
  call("POST", "/events", { scores: [{ board: "level-scores", creation: round.code, creation_version: round.version, score, run }] }, state.secret, key);

// The ten best on this level.
const bestOn = (code) => call("GET", "/boards/level-scores/top?limit=10&creation=" + code);`;

/** The second board of the page, for scores that the game sends itself. */
export const FAKED_BOARD = { boards: [{ key: "level-scores", title: "Level scores", mode: "best", public: true, creations: true, unchecked: true, most: 1000, run_code: true, least_seconds: 5 }] };

export const creations: Page = {
  path: "/docs/creations",
  nav: "Shared levels",
  title: "Let players build and share levels | ScoreRoost docs",
  description: "Players publish the levels they build in your game. Others find, play, like and report them, and each level gets its own leaderboard.",
  body: (
    <>
      <h1>Let players build and share levels</h1>
      <p>
        If your game has a level editor, players can publish what they make with it. Others find a level in a list or by its code, play it, like it and compete on its own leaderboard. It works for decks, tracks and outfits too, so the API calls them creations. ScoreRoost stores the text your game sends and never looks into it.
      </p>
      <ForAdults of="creations" />

      <h2 id="on">Turn it on</h2>
      <p>
        It's off by default. An owner or an admin turns it on under Creations in your app, or you send <Ref id="save-setup">the setup</Ref>. The board in this example gives each level its own list.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("creations", 0, "json"))}</Json>
      <dl className="fields">
        <div>
          <dt><code>from</code></dt>
          <dd>Who can publish: <code>server</code> (the default), <code>signed_in</code> for players who signed in inside the game, or <code>everyone</code>, which adds guests. Anyone can create a guest, so expect junk.</dd>
        </div>
        <div>
          <dt><code>show</code></dt>
          <dd>When others see a new level: <code>after_person</code> once someone in your studio said yes (the default), <code>after_check</code> once <a href="/docs/checks">an AI model</a> finds the title fine, or <code>at_once</code>. The model sees the title only, never the level. Cloudflare can run it outside the EU.</dd>
        </div>
        <div>
          <dt><code>contact</code></dt>
          <dd>The address of a page where anyone can write to you about a level, even without your game. It's required.</dd>
        </div>
        <div>
          <dt><code>tags</code></dt>
          <dd>Up to {CREATIONS.setup_tags} tags that players can choose from. A level can have {CREATIONS.tags}, and a list can be filtered by one.</dd>
        </div>
        <div>
          <dt><code>reports</code></dt>
          <dd>How many reports put a level out of sight until you decide. The default is {CREATIONS.hold.usual}.</dd>
        </div>
        <div>
          <dt><code>room_mb</code></dt>
          <dd>Room for all levels together, {CREATIONS.room_mb.usual} MB by default. Small levels count as {count(CREATIONS.least)} bytes.</dd>
        </div>
      </dl>
      <p>
        Titles go through the same check as <a href="/docs/names">player names</a>. They can have spaces, but “Ice-cave” or “Don't stop” is refused unless <code>names.characters</code> allows the hyphen or the apostrophe. The setting works even if names are off.
      </p>

      <h2 id="tell">Tell players what happens to a level</h2>
      <p>
        <T>{needLine("creations")}</T>
      </p>
      <Code what="Beside your Publish button" prose>Other players can see this level with your public name. Don't put anything private in it. You can delete it at any time.</Code>
      <Code what="Your privacy notice" prose>{noticeOf(["creations"]).join(" ")}</Code>
      <p>With <code>after_check</code>, your notice also needs a sentence about the AI model:</p>
      <Code what="Your privacy notice, with after_check" prose>{noticeOf(["sent_checks"]).join(" ")}</Code>
      <p>
        Your game needs four buttons: Publish, Report, Hide and Delete. Show the <code>contact</code> address beside Report. Every list and every level comes with it.
      </p>
      <p>
        If your levels can hold words, such as signs or dialogue, nobody checks those words. A server can take them out of the level and send them to <a href="/docs/checks#send"><code>POST /v1/check</code></a> before it publishes. Without a server, use <code>after_person</code>.
      </p>

      <h2 id="server">Publish from your server</h2>
      <p>
        <Ref id="publish-creation">Publish</Ref> returns a <code>code</code> of 8 characters that never changes. If you <Ref id="play-creation">count plays</Ref> and <Ref id="report-creation">take reports</Ref> on your server too, take the player from your own session and never from the request.
      </p>
      <Code what="Your server, in JavaScript">{sample("creations", 0)}</Code>
      <Json what="Response">{call("publish-creation").example.answer!}</Json>

      <h2 id="game">Publish and play without a game server</h2>
      <p>
        Add this below the code for <a href="/docs/no-server">scores without a server</a>. Lists and levels open without a player. For everything else the game needs the player secret, so call <code>join()</code> first. To let the game publish, set <code>from</code> to <code>signed_in</code> or <code>everyone</code>.
      </p>
      <Code what="Your game">{sample("creations", 1)}</Code>
      <ul className="points">
        <li>Read <code>myLevels()</code> when the game starts. It says whether a level is shown now, and if you took it down, why and where the player can write to you.</li>
        <li>A list can change while a player scrolls, so skip a <code>code</code> you already have. Lists can be 10 seconds old.</li>
        <li><code>by</code> is <code>null</code> if the maker is hidden. Leave the name out then.</li>
        <li>After <code>duplicate: true</code> the level is already published. Read <code>myLevels()</code> to get its code.</li>
      </ul>

      <h2 id="check">Check a level before you load it</h2>
      <p>
        A level comes from a stranger, and anyone can send one without your editor. So check every field, never run it as code and never put it into a page as HTML. The same goes for the title: show it as plain text.
      </p>
      <Code what="Your game, below that">{READ}</Code>

      <h2 id="scores">Give each level its own leaderboard</h2>
      <p>
        A board with <code>creations: true</code> has a list for each level instead of one for everyone. Name the level in each score. Your app can have {CREATIONS.boards} of these boards.
      </p>
      <Code what="Your server, in JavaScript">{SCORE}</Code>
      <p>
        To read a list, add <code>?creation=</code> and the code to any call that reads the board, such as <Ref id="public-top">the public one</Ref>.
      </p>
      <h3>Without a game server</h3>
      <p>Players can fake the scores that a game sends, so the board needs limits:</p>
      <Json what="In the body of POST /v1/setup">{FAKED_BOARD}</Json>
      <Code what="Your game, below that">{FAKED}</Code>
      <p>
        These boards have one list for all time. They can't have periods, prizes, teams, segments, Steam, a page with a link or an embed, and they don't mark unusual scores or wait for your server's check.
      </p>

      <h2 id="change">When a player changes a level</h2>
      <p>
        New content gets the next <code>version</code>, and that version starts with an empty leaderboard. Send the version the player started from: if it's older than the current one, you get <code>creation_changed</code> and nothing is overwritten. A score with an old <code>creation_version</code> gets the same reason, so nobody's time counts on a level they didn't play. With <code>after_person</code>, a new title or new content waits for you again.
      </p>

      <h2 id="decide">Decide what players see</h2>
      <p>
        The Creations page of your app lists what's waiting and what was reported, oldest first. It shows the title, the maker and the reports. It can't draw a level, so download it as a file. Once it shows, your game can open it by its code. Members can keep a level or take it down, with a reason that the maker reads. Owners and admins can also delete one for good or stop a player from publishing.
      </p>
      <p>
        Your server can do it too: <Ref id="list-creations">get what's waiting</Ref> and <Ref id="decide-creation">send your decision</Ref>. The <code>creation.waiting</code> and <code>creation.reported</code> <a href="/docs/webhooks">webhooks</a> tell you when there's something to look at.
      </p>

      <h2 id="reports">What a report does</h2>
      <p>A report has one of these reasons:</p>
      <dl className="fields">
        {Object.entries(CREATION_REASONS).map(([key, sentence]) => (
          <div key={key}>
            <dt><code>{key}</code></dt>
            <dd>{sentence}</dd>
          </div>
        ))}
      </dl>
      <ul className="points">
        <li>Once enough players reported a level, it's <code>held</code>: only its maker can open it until you decide. Changing the level doesn't set the count back. A report counts for as long as its player has an account.</li>
        <li>A player can report a level once, also after it changed. For anything more they need your <code>contact</code> address.</li>
        <li>Only players who signed in or who your server knows count toward that. A guest that your game created can report too, and you'll see it, but guests can't take a level offline. If your game has only guests, no number of reports ever does, so use <code>after_person</code>.</li>
        <li>After you kept a version, reports no longer hold it. They still show up on your page. With <code>after_person</code> you've seen every level that's shown, so a reported one stays open until you look again. If its maker then changes it, the count starts at zero.</li>
        <li>The player can see what became of their report with <code>myMarks()</code>.</li>
      </ul>

      <h3 id="stores">Levels in the app stores</h3>
      <Stores of="creations" />

      <h2 id="gone">When a level is deleted</h2>
      <ul className="points">
        <li>When its maker or an owner or admin deletes it. Its scores and likes are deleted too.</li>
        <li>With its maker. If a player is deleted, for example because they were <a href="/docs/players#quiet">inactive</a>, their levels go with them. Publishing or changing a level counts as activity, but plays by others don't.</li>
        <li>{CREATIONS.down} days after you took it down. Until then you can bring it back.</li>
        <li>{CREATIONS_OFF_DAYS} days after you turn creations off. Nobody can open a level in the meantime, but makers can still list and delete theirs. Turn it back on before that day and everything is still there.</li>
      </ul>
      <p>Backups can hold a deleted level for up to 30 days. Restoring one doesn't bring it back.</p>

      <Ending
        cost={[
          <>Opening a level is one call, and counting the play is another, once per player and level.</>,
          <>Publishing a small level writes about {LEVEL_ROWS.publish} rows to your app's database, the first play by a player {LEVEL_ROWS.play}, a like {LEVEL_ROWS.like} and a first score on a level {LEVEL_ROWS.score}. A webhook adds more. <a href="/docs/cost#rows">What a day allows</a> depends on your plan.</>,
          <>A player can have {CREATIONS.each} levels, publish or change {CREATIONS.day} times a day and report {CREATIONS.reports} times a day. A guest that your game created can have {CREATIONS.guest} levels.</>,
          <>A level has up to {CREATIONS.bytes / 1024} KB of text, and its title {CREATIONS.title.least} to {CREATIONS.title.most} characters.</>,
          <>All boards with a list for each level hold {count(CREATIONS.entries)} scores together, with up to {CREATIONS.own_entries} per player and board.</>,
          <>Games use a part of the day that is only for levels. When it's used up, publishing, plays, likes and reports stop with <code>share_used</code>, and scores go on. Likes, and showing a hidden level again, can use half of it. Show the <code>contact</code> address if that happens to a report.</>,
          <>On Cloudflare's free plan, that part is enough for about {count(FREE_PLAYS)} first plays a day by guests, and about twice as many by players who signed in. It opens over the day. If your server counts the plays, it has a larger part.</>,
        ]}
        cannot={CANNOT.creations.map((line) => <T>{line}</T>)}
      />
      <p>We tested this with our own automated tests. No released game has used it yet, and it hasn't run on Cloudflare's network, so try it in <a href="/docs/test-app">a test app</a> first.</p>
      <p>Showing what players build can come with legal duties, such as how fast you have to look at a report. ScoreRoost gives you the tools and can't tell you which duties you have, so ask a lawyer before you open it to everyone.</p>
    </>
  ),
};
