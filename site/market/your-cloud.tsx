import type { ReactNode } from "react";
import { APP_TABLES, CUP_DAYS, D1_TABLES, EMPTY_MADE_DAYS, FEEDBACK_DAYS, ONLY_SAVES_DAYS, QUIET_PLAYER_DAYS, REFUSED_NAME_DAYS } from "../../worker/end-dates";
import { ABOUT as SAYS } from "../../worker/consent";
import { USUAL } from "../../worker/messages";
import { CRASH_DAYS, CREATIONS, MODULE_ROOMS, PURCHASES, ROOMS } from "../../worker/numbers";
import { ALL_CALLS } from "../../worker/reference";
import { SETTINGS } from "../../worker/settings";
import { LIST } from "../../worker/website";
import { Quota } from "./control";
import { DAYS, along } from "./days";
import { End, Sample, type Show, Start } from "./frame";
import { IDS, answerTo } from "./ids";

const daysOf = (end: unknown) => (end as { days: number }).days;
/** The default of `guest_days`: worker/app-object/schema.ts. A test holds it against the clean-up. */
export const GUEST_DAYS = 90;
/** How long a nightly copy stays: KEEP_DAYS in worker/backup.ts. */
const COPY_DAYS = 30;

/* ---- The map ---- */

type Part = "worker" | "database" | "backups" | "files" | "game";
const PARTS: Record<Part, { title: string; holds: ReactNode; /** What it keeps, in rows where a paragraph would be too long. */ has?: [group: string, things: string][]; long: [what: string, days: string][] }> = {
  game: {
    title: "Each game gets its own database",
    holds: "Everything about one game is here, and it's created in the EU. Each live match also gets a small database of its own for its moves, created in the EU too, unless you choose to store it near its players.",
    has: [
      ["The game", "setup, live config, news, items, gift codes, tournaments, A/B tests, crash reports, webhooks and what they send, the log of recent events, daily counts of opens and visitors"],
      ["Progress", "scores, streaks, points, counters, achievements, leagues, teams, player segments, items that players own, purchases that were checked, ratings, places in tournaments, who played in a match and how it ended"],
      ["Players", "your ID for each one, public names, passkeys, joined sign-ins, friends and blocks, their inbox, the devices that get push, with their time zone and language, the platforms and stores they play on if your game sends them, their groups, invites and recent players, who lets friends see that they're online, and their ID on a game store if you send scores there"],
      ["From players", "game saves, messages to you, levels they made, and which levels they played, liked or reported"],
    ],
    long: [["Inactive players", `${QUIET_PLAYER_DAYS} days, or what you set`], ["Inactive guests", `${GUEST_DAYS} days, or what you set`], ["The moves of a live match", `${ROOMS.record.hours} hours after its end, or up to ${ROOMS.record.days} days if your server decides the result`], ["A match that your own code runs", `Until it's over, ${MODULE_ROOMS.days} days at most. A result waits up to ${MODULE_ROOMS.owed} days for your server`], ["A public name that you or the AI check refused", `${REFUSED_NAME_DAYS} days`]],
  },
  worker: {
    title: "One Worker runs everything",
    holds: `The API, your team's dashboard, the embeds, the sign-in page for players and the docs all run in one Worker. It saves its data in the databases and buckets shown here. If you turn on an AI check, it sends the names, messages, level titles, texts or pictures it covers to an AI model on Cloudflare, without the player's ID. The check of names can also send the player's country, if you turn that on. ${SAYS.eu}`,
    long: [],
  },
  database: {
    title: "One database for you and your team",
    holds: "It holds your team's accounts and invites, your studios, the API keys, the keys you add for sign-in, push and store purchases, your games' profiles, the list of who changed what, each game's usage, the errors of your copy, and short-lived codes for sign-in and for limiting emails and what a player can send, such as gift codes and purchases. For each deleted player it keeps a code for a while, so a backup can't bring them back. It's created in the EU.",
    long: [["An account", "until its owner deletes it"], ["An account that owns no studio and that nobody uses", `${SETTINGS.quiet_login_months} months by default`], ["Who changed what, and the time of each sign-in", `${daysOf(D1_TABLES.trail)} days`], ["The code for a deleted player", `${daysOf(D1_TABLES.deleted_player)} days`], ["A revoked key", `${daysOf(D1_TABLES.api_key)} days`], ["An error, after the last time it happened", `${daysOf(D1_TABLES.ops_error)} days`]],
  },
  backups: {
    title: "One bucket for nightly backups",
    holds: "Every night, your copy backs up each game that changed, plus the main database. Messages from players and your answers, public names, players' IDs on a game store, the devices for push with their time zone and language, crash reports, matches, invites to play and recent players aren't in the backups. Each player's choices for push are. The bucket is created in the EU.",
    long: [["A backup", `up to ${COPY_DAYS} days`]],
  },
  files: {
    title: "One bucket for your files",
    holds: "It holds the files of your studios. Today those are the logos, icons, banners and screenshots your team uploads. Players can't upload pictures. The bucket is created in the EU.",
    long: [["An image in use", "until you replace or remove it"]],
  },
};
const BOXES: [part: Part, name: string][] = [["database", "The database"], ["backups", "The backups"], ["files", "The files"]];
/** Three made-up games, and where their players stand on the wire. */
const GAMES: [name: string, players: number[]][] = [
  ["Daily crossword", [6, 13, 17, 26, 31, 35, 44, 52, 58, 61, 72, 80, 85, 93]],
  ["Night Lap", [9, 22, 27, 41, 66, 70, 88]],
  ["Lantern Words", [4, 11, 15, 19, 30, 37, 42, 47, 55, 64, 68, 77, 83, 90, 95]],
];

const Box = () => (
  <svg className="nest" viewBox="0 0 72 84" aria-hidden="true">
    <path className="walls" d="M10 28 36 8 62 28V80H10Z" />
    <path className="roof" d="M3 33 36 7 69 33" />
    <circle className="hole" cx="36" cy="45" r="11" />
    <path className="perch-of" d="M36 63V70" />
  </svg>
);

/* ---- What goes when ---- */

const STAYS: [what: string, days: number, player: boolean][] = [
  ["A guest made by a game with no server, with no score, points or other progress", EMPTY_MADE_DAYS, true],
  ["The log of recent events", daysOf(APP_TABLES.event_log), false],
  ["Who played in a live match, and how it ended", ROOMS.record.days, true],
  ["The keys that catch a retried event", daysOf(APP_TABLES.event_key), false],
  ["A guest made by a game with no server, with nothing but a game save", ONLY_SAVES_DAYS, true],
  ["The sample reports of a crash", CRASH_DAYS.sample, false],
  // An inbox is looked at once a week, so a message can lie there for a week after its end.
  ["A message in a player's inbox, if you don't set another time", USUAL.inbox_days + 7, true],
  ["An inactive guest, their scores and their game saves", GUEST_DAYS, true],
  ["A crash with its counts", CRASH_DAYS.counts, false],
  ["A device for push that your copy hasn't heard from", daysOf(APP_TABLES.receiver), true],
  ["A tournament that ended, with its players and matches", CUP_DAYS, true],
  ["A player's level that you refused or took down", CREATIONS.down, true],
  ["A message that a player sent you", FEEDBACK_DAYS.sent, true],
  ["The history of a player's points", daysOf(APP_TABLES.ledger), false],
  ["An inactive player and everything they earned", QUIET_PLAYER_DAYS, true],
];

/* ---- The file ---- */

/** The start of a real file, in the order in which a studio leaves. */
export const FILE = [
  { studio: { format: 1, id: "Kd81nQ0zPwX4mB7c", name: "Night Owl", made_at: "2026-12-22T18:31:00.000Z", sign_in: { google: [], apple: [] } } },
  { app: { id: "Tz5rVb2LkQ9sWc3n", name: "Daily crossword", test_of: null } },
  { board: { key: "daily", title: "Today", mode: "first", order: "low", period: "day" } },
  { player: "u_1001", handle: "Tq0bXh6nRZ2a", look: null, look_changed_at: null, first_event_at: "2026-11-02T20:14:09.000Z", last_day: "2026-12-22", entries: [{ board: "daily", period: "2026-12-22", segment: null, score: 285, tiebreak: 0, version: null, show: null, occurred_at: "2026-12-22T18:12:40.000Z" }] },
  { complete: { apps: 1, players: 1204, lines: 2411 } },
];
const ABOUT = ["The studio", "Each app", "Each board, with its rules", "Each player, with their scores", "A final count, so you can tell the file is complete"];

const erased = ALL_CALLS.find((call) => call.id === "delete-player")!.example;

export const yourCloud: Show = {
  path: "/your-cloud",
  title: "Self-hosted leaderboards on Cloudflare | ScoreRoost",
  description: "Your players, scores, API keys and backups are in your own Cloudflare account. See what each part stores, and when old data is deleted.",
  sky: "moss",
  files: ["your-cloud.css", "your-cloud.js"],
  body: (
    <>
      <section className="open field map">
        <div className="wrap words">
          <h1>Your leaderboards run in your own Cloudflare account</h1>
          <div>
            <p className="lead">Self-hosted means nothing of ours has to stay online for your game to work, and your players and scores are yours to export or delete. Here's one copy of ScoreRoost running three games. Pick a part to see what it stores, and for how long.</p>
            <p className="go">
              <Start />
            </p>
          </div>
        </div>
        <nav className="roost" id="roost" aria-label="What runs in your Cloudflare account">
          <a className="pole" href="#worker">
            <b>The Worker</b>
          </a>
          {BOXES.map(([part, name], i) => (
            <a key={part} className={`box at${i}`} href={`#${part}`}>
              <span>
                <b>{name}</b> <small>EU</small>
              </span>
              <Box />
            </a>
          ))}
          {GAMES.map(([name, players], i) => (
            <a key={name} className={`game at${i}`} href="#game" data-players={players.join(" ")}>
              <svg className="plain" width="100%" height="100%" overflow="visible" aria-hidden="true">
                <line x1="0" x2="100%" y1="62%" y2="62%" />
                {players.map((x, j) => (
                  <use key={x} href={!i && j === 8 ? "#blue" : "#shell"} x={`${x}%`} y="62%" />
                ))}
              </svg>
              <span>
                <b>{name}</b> <small>EU</small>
              </span>
            </a>
          ))}
        </nav>
        <p className="sr" id="told" role="status" />
        <div className="kept wrap" id="reads">
          {(Object.keys(PARTS) as Part[]).map((part) => (
            <article key={part} id={part} data-part={part}>
              <div>
                <h2>{PARTS[part].title}</h2>
                <p>{PARTS[part].holds}</p>
              </div>
              {PARTS[part].has && (
                <dl className="has">
                  {PARTS[part].has.map(([group, things]) => (
                    <div key={group}>
                      <dt>{group}</dt>
                      <dd>{things}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {PARTS[part].long.length > 0 && (
                <dl>
                  {PARTS[part].long.map(([what, days]) => (
                    <div key={what}>
                      <dt>{what}</dt>
                      <dd>{days}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="part wrap entry">
        <div className="head">
          <h2>Email addresses can't be player IDs</h2>
          <p>You identify players with your own IDs. The API rejects anything that looks like an email address, an IP address or a phone number that starts with +. Try one.</p>
        </div>
        <div className="gate" id="gate">
          <p className="typed" id="typed">
            <label htmlFor="id">A player's ID</label>
            <input id="id" type="text" defaultValue={IDS[0]![1]} maxLength={140} autoComplete="off" autoCapitalize="none" spellCheck={false} hidden />
            <b id="shown">{IDS[0]![1]}</b>
          </p>
          <p className="tries" id="tries" hidden>
            {IDS.map(([what, id]) => (
              <button key={id} className="button" type="button" data-id={id}>
                {what}
              </button>
            ))}
          </p>
          <div className="landing" aria-hidden="true">
            <svg width="100%" height="110" overflow="visible">
              <line x1="0" x2="100%" y1="98" y2="98" />
              <g id="lands">
                <svg x="50%" y="98" overflow="visible">
                  <use href="#blue" />
                </svg>
              </g>
            </svg>
          </div>
          <div className="answer">
            <p>
              <b id="verdict" role="status">
                Accepted, and the score counts.
              </b>{" "}
              This demo runs in your browser and sends nothing. The API would accept a name too, so use an ID that doesn't say who the player is.
            </p>
            <pre id="answer" aria-label="The API response">
              {JSON.stringify(answerTo(IDS[0]![1]), null, 2)}
            </pre>
          </div>
        </div>
      </section>

      <section className="part wrap last-days">
        <div className="top">
          <h2>Old data is deleted automatically</h2>
          <p>Say everyone stopped playing today. Your copy runs a cleanup once a day, and this is how long each kind of data would last. Your boards and their settings are kept, and daily counts last {daysOf(APP_TABLES.usage_day)} days.</p>
        </div>
        <div className="stays" id="stays">
          <p className="day" id="day" aria-hidden="true">
            Day <b>0</b>
          </p>
          <div className="through" id="through" hidden>
            <label className="sr" htmlFor="days">
              Days since anyone last played
            </label>
            <input id="days" type="range" min="0" max={DAYS.length - 1} defaultValue="0" />
          </div>
          <ul>
            {STAYS.map(([what, days, player]) => (
              <li key={what} data-days={days}>
                <span>{what}</span>
                <b>{days} days</b>
                <svg width="100%" height="30" overflow="visible" aria-hidden="true">
                  <line x1="0" x2={`${along(days)}%`} y1="28" y2="28" />
                  <svg x={`${along(days)}%`} y="28" overflow="visible">
                    <g>{player ? <use href="#shell" /> : <rect x="-5" y="-14" width="10" height="14" rx="1" />}</g>
                  </svg>
                </svg>
              </li>
            ))}
          </ul>
          <p className="sr" id="passed" role="status" />
        </div>
      </section>

      <section className="part wrap leaves">
        <h2>Export a whole studio as one file</h2>
        <ol>
          {FILE.map((line, i) => (
            <li key={i}>
              <h3>{ABOUT[i]}</h3>
              <pre>{JSON.stringify(line)}</pre>
            </li>
          ))}
        </ol>
        <p>
          A studio is you, your team and all your games. The export has one JSON object per line, and leaves out API keys, webhook secrets, crash reports, matches, invites to play, recent players, devices for push with their time zone and language, logos, icons, banners and your team's accounts. It does have each player's choices for push. The docs have <a href="/docs/your-data#load">a script that loads it into SQLite</a> and <a href="/docs/your-data#weekly">another that downloads it every week</a>.
        </p>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>One call deletes a player from a game</h2>
            <p>
              That includes their scores, streaks, points, items, inbox, levels, game saves, friends, passkeys and league seats. For {daysOf(APP_TABLES.deleted)} days, a late event from before the deletion can't bring them back.
            </p>
            <p>
              For some store purchases, ScoreRoost keeps a code without the player's ID for up to {PURCHASES.kept_days} days, or {PURCHASES.refund_days} days after a refund, so the same purchase can't be used twice.
            </p>
            <p>
              When a player asks what you know about them, another call <a href="/docs/players">returns what the game stores</a>. The docs also say <a href="/docs/privacy">which features need a yes from your players</a>, with the question and the text for your notice.
            </p>
            <p>Nightly backups and Cloudflare's history of the database can hold older data for up to 30 days more. It can be longer while a backup or a restore is failing, or while the storage is full. If you restore a backup before then, the deleted player isn't brought back.</p>
          </div>
          <div>
            <Sample what="Your server sends">{`DELETE /v1/players/**${erased!.params!.id}**\n  ?occurred_at=${erased!.query!.occurred_at}`}</Sample>
            <Sample what="The response">{erased!.answer}</Sample>
          </div>
        </div>
      </section>

      <section className="part wrap" id="limits">
        <div className="split">
          <div>
            <h2>Set spending limits for your copy</h2>
            <p>Your copy counts what it uses at Cloudflare. It starts with the amounts that Cloudflare gives for free or includes in the paid plan. Only requests to the databases start higher on the paid plan. You can change each limit. A studio or an app can also have its own limits for its database and AI checks. You can change <a href="/docs/checks#wording">what an AI check asks</a>, and go back to the standard wording at any time.</p>
            <p>It emails you when a limit is close and when one is reached, once you have set up email. It also emails you <a href="/docs/your-own-copy#alerts">when something fails</a>, right away or once a day.</p>
            <p>
              A limit can't stop everything. A refused request still costs a request, so the limit for Worker requests only sends you a warning. Here's <a href="/docs/cost">what each limit stops, and what it can't</a>.
            </p>
          </div>
          <Quota />
        </div>
      </section>

      <section className="part wrap calls">
        <h2>Every outside call your copy makes</h2>
        <p className="says">Your copy doesn't send us usage counts, error reports or license checks. These are the outside calls it makes, and each one starts only after you set up the feature {LIST.open && "or press the button "}that needs it.</p>
        <dl className="lines">
          <div>
            <dt>Your server</dt>
            <dd>Your webhooks, sent to the URL you entered.</dd>
          </div>
          <div>
            <dt>Google and Apple</dt>
            <dd>To fetch their public keys, when your players sign in with Google, Apple or Game Center. And to ask Google who the player is, when they sign in with Google Play Games. If you add Google or Apple to your sign-in page, a press on that button takes the player's browser to their site. If you sell in Google Play and add your key, your copy asks Google about each purchase, confirms it, and asks which ones were refunded.</dd>
          </div>
          <div>
            <dt>A game store that you connect</dt>
            <dd>Only after you add your key for that store. Your copy asks it who a player is when they sign in, and once a day which accounts were deleted there. If you also turn on sending scores, it reads the store's list of your leaderboards. For each player who said yes, it sends their ID there with their scores and achievements. If they change their mind, or are hidden or deleted, it asks the store to remove the scores.</dd>
          </div>
          <div>
            <dt>Apple, Google and the makers of browsers</dt>
            <dd>Only after you turn on push. For each player who said yes, your copy sends the address of their device or browser, the message and the data that belongs to it. A browser's maker (Google, Mozilla, Apple or Microsoft) gets the message encrypted. We never tried this with a real push.</dd>
          </div>
          <div>
            <dt>Cloudflare</dt>
            <dd>To fetch its login keys, if your team signs in through Cloudflare. To send email, once you've set a sender. That includes a sign-in code to a player, if you turn on codes by email. To have an AI model look at names, messages, level titles, texts or pictures, if you turn on an AI check. The player's country goes with a name only if you turn that on too. And to look up a DNS record, when you list a game on your copy's public page of games.</dd>
          </div>
          <div>
            <dt>A game's website</dt>
            <dd>To check that you own the site, when you list a game on that page.</dd>
          </div>
          {LIST.open && (
            <div>
              <dt>Our mailing list</dt>
              <dd>Only if you fill in the form on your admin page and press the button. Your browser then opens a small page of our website, where Cloudflare checks that you're not a bot, and sends us what you typed and ticked. You can skip it.</dd>
            </div>
          )}
        </dl>
      </section>

      <End title="Keep your players and scores in your own account" says="You'll see your copy in your Cloudflare dashboard, and Cloudflare may bill you for what it uses. You can set a limit for most of the products it uses, but a limit can't stop every cost." next={["/why", "/fair-play", "/agents"]} />
    </>
  ),
};
