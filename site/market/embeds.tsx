import { Fragment } from "react";
import { CARD_DAYS } from "../../worker/end-dates";
import { ALL_CALLS, APP } from "../../worker/reference";
import { nameOf } from "../home/people";
import { Sign } from "../layout";
import { CARD_SIZES, PERIOD } from "./cards";
import { ACCENT_NEEDS, BEGIN, COLORS, FONTS, MINE, OF, TEXT_NEEDS, TITLE, lines, mended, settingsOf, timeAt } from "./dressed";
import { End, Line, Marked, Sample, type Show, Start } from "./frame";
import { ScoreCard } from "./scorecard";

const exampleOf = (id: string) => ALL_CALLS.find((call) => call.id === id)!.example;
const FRAME = `${APP}/embed/PUBLIC_KEY/daily`;

/** One line of the frame, as public/embed.css draws it. The script of the page makes the same ones. */
const Row = ({ line: { place, who, score, me, skips, large, look, at } }: { line: ReturnType<typeof lines>[number] }) => (
  <>
    {skips && (
      <tr className="cut" aria-hidden="true">
        <td colSpan={3} />
      </tr>
    )}
    <tr className={look || undefined} data-place={place}>
      <td>{place}</td>
      <th scope="row">
        <span className="cell">
          <span className="bird">
            <b>{who}</b>
            {me && <span className="you">You</span>}
          </span>
          <svg width="100%" height="16" aria-hidden="true">
            <line x1="0" x2="100%" y1="15" y2="15" />
            <ellipse cx={at} cy={large ? 7.5 : 9} rx={large ? 6 : 4.8} ry={large ? 7.5 : 6} fill="url(#dressed-egg)" />
          </svg>
        </span>
      </th>
      <td>{score}</td>
    </tr>
  </>
);

const NAMES = { bg: "Background", text: "Text", accent: "Accent" } as const;
/** Everything that the visitor can set. Hidden until the script is there. */
const Tools = () => (
  <form className="tools" id="tools" hidden>
    {(Object.keys(NAMES) as (keyof typeof NAMES)[]).map((part) => (
      <fieldset key={part} data-part={part}>
        <legend>{NAMES[part]}</legend>
        {COLORS[part].map(([name, hex]) => (
          <button key={hex} type="button" className="paint" data-hex={hex} aria-label={`${NAMES[part]}: ${name}`} aria-pressed={hex === BEGIN[part]} title={name} />
        ))}
        <label className="own" title="Pick your own color">
          <Sign of="change" />
          <input type="color" defaultValue={`#${BEGIN[part]}`} aria-label={`${NAMES[part]}: pick your own color`} />
        </label>
      </fieldset>
    ))}
    <div className="shape">
      <label>
        Corners <output id="radius-is" aria-live="off">{BEGIN.radius}</output>
        <input type="range" id="radius" min="0" max="24" defaultValue={BEGIN.radius} />
      </label>
      <label>
        Rows <output id="rows-is" aria-live="off">{BEGIN.rows}</output>
        <input type="range" id="rows" min="3" max="20" defaultValue={BEGIN.rows} />
      </label>
    </div>
    <fieldset className="fonts">
      <legend>Font</legend>
      {Object.entries(FONTS).map(([font, name]) => (
        <label key={font}>
          <input type="radio" name="font" value={font} defaultChecked={font === BEGIN.font} />
          <span className={font}>{name}</span>
        </label>
      ))}
    </fieldset>
  </form>
);

const PLACE = 23;
const saidAt = (place: number) => ({ title: TITLE, period: PERIOD, place, of: OF, score: timeAt(place), name: nameOf(place) });
const me = lines(5, true).find(({ me }) => me)!;
const read = exampleOf("public-top").answer as { board: string; of: number; list: Record<string, unknown>[] };

export const embeds: Show = {
  path: "/embeds",
  title: "Embed a leaderboard on your website | ScoreRoost",
  description: "Add a leaderboard to your website with one iframe, in your own colors and font. Show players their own rank, and give them a score card to share.",
  sky: "dusk",
  files: ["embeds.css", "embeds.js"],
  body: (
    <>
      <section className="open field room">
        <div className="wrap">
          <div className="words">
            <h1>Embed a leaderboard on your website</h1>
            <p className="lead">Paste one iframe and your leaderboard is on your site, in your colors, and it checks for new scores every 30 seconds. If your text color is too hard to read, the embed swaps it for a readable one. <span id="here" hidden>Change the colors here and try it.</span></p>
            <p className="go">
              <Start />
            </p>
          </div>
          <div className="look">
            <div className="dressed" id="dressed">
              <svg className="defs" width="0" height="0" aria-hidden="true">
                <radialGradient id="dressed-egg" cx="0.64" cy="0.2" r="1">
                  <stop className="lit" offset="0" />
                  <stop className="mid" offset="0.46" />
                  <stop className="dim" offset="1" />
                </radialGradient>
              </svg>
              <table>
                <caption>
                  <b>{TITLE}</b> <span>{OF} players</span>
                </caption>
                <thead>
                  <tr>
                    <th scope="col">
                      <span aria-hidden="true">#</span>
                      <span className="sr">Place</span>
                    </th>
                    <th scope="col">Player</th>
                    <th scope="col">Score</th>
                  </tr>
                </thead>
                <tbody id="lines">
                  {lines(BEGIN.rows, BEGIN.signedIn).map((line) => (
                    <Fragment key={line.place}>
                      <Row line={line} />
                    </Fragment>
                  ))}
                </tbody>
              </table>
              <p className="by">ScoreRoost</p>
            </div>
            <p className="acts" id="acts" hidden>
              <button className="button" type="button" id="bad">
                <Sign of="secret" />
                Make it unreadable
              </button>
              <label className="signed-in">
                <input type="checkbox" id="signed" />
                <span>A player is signed in</span>
              </label>
            </p>
            <p className="verdict">
              <b aria-hidden="true" id="phase" />
              <span id="says" role="status">
                {mended(BEGIN).says}
              </span>
            </p>
            <pre className="address" id="address" aria-label="The URL of this embed">
              <Line>{FRAME}</Line>
              <Marked>{settingsOf(BEGIN).map((one, i) => `**${i ? "&" : "?"}${one}**`).join("\n")}</Marked>
            </pre>
          </div>
          <Tools />
        </div>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>Copy the iframe into your page</h2>
          <p>
            Make the board public, then list your website on the app's public key. All the settings are in the URL. The <a href="/docs/embed">embed docs</a> explain each one, and have a short script that fits the iframe to its content.
          </p>
        </div>
        <div className="halves">
          <Sample what="In your HTML">{`<iframe\n  src="${FRAME}?rows=10"\n  title="${TITLE}"\n  width="100%" height="574"\n  loading="lazy"></iframe>`}</Sample>
          <p>There's a second embed for one player's streaks, levels, achievements and quests, so a profile page can show those too.</p>
        </div>
      </section>

      <section className="part wrap mine">
        <div className="head">
          <h2>Show players their own rank</h2>
          <p>
            Nobody scrolls down to {MINE}th place. Have your server make a <a href="/docs/player-tokens">player token</a> for the player who's signed in to your game, and the embed shows their row with the players around them.
          </p>
        </div>
        <p className="line-of" aria-label={`You are ${me.place}th, as ${me.who}, with a time of ${me.score}`}>
          <span className="place">{me.place}</span>
          <span className="who">
            {me.who} <small>You</small>
          </span>
          <span className="time">{me.score}</span>
          <svg width="100%" height="64" overflow="visible" aria-hidden="true">
            <line x1="0" x2="100%" y1="62" y2="62" />
            {[["12%", "#shell"], ["31%", "#shell"], ["52%", "#blue"], ["71%", "#shell"], ["90%", "#shell"]].map(([x, egg]) => (
              <use key={x} href={egg} x={x} y="62" />
            ))}
          </svg>
        </p>
        <div className="halves">
          <Sample what="Your server asks for a token">{`POST /v1/player-tokens\n\n${JSON.stringify(exampleOf("player-token")?.body ?? {}, null, 2)}`}</Sample>
          <Sample what="Add the token to the iframe URL, after the #">{`<iframe\n  src="${FRAME}**#sr_pt_...**"\n  title="${TITLE}"\n></iframe>`}</Sample>
        </div>
      </section>

      <section className="shots">
        <div className="wrap">
          <div className="hung">
            <div className="about-it">
              <h2>Give players a score card to share</h2>
              <p>
                If your server sends the scores, one API call makes a page with the player's rank and score at that time. It doesn't change when the board does. Players can save it as an image in three sizes, for a chat, a post or a story. The link works for up to {CARD_DAYS} days.
              </p>
              <div className="slide" id="slide" hidden>
                <label htmlFor="place">Move the player up the board</label>
                <input className="perch" id="place" type="range" min="1" max={OF} defaultValue={OF + 1 - PLACE} />
              </div>
            </div>
            {CARD_SIZES.map((size) => (
              <ScoreCard key={size} className={`shot ${size}`} size={size} said={saidAt(PLACE)} aria-hidden="true" />
            ))}
          </div>
          <p className="sr" id="carded" role="status" />
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What the embed handles for you</h2>
            <p>
              A list of scores is quick to build. The rest takes longer, and it comes with the embed.
            </p>
          </div>
          <dl className="lines">
            <div>
              <dt>Works before JavaScript loads</dt>
              <dd>The rows are in the HTML, so people can read the board before any script runs.</dd>
            </div>
            <div>
              <dt>Updates every 30 seconds</dt>
              <dd>It refreshes while it's on screen. After an hour with no changes it pauses, and it starts again when the visitor comes back to it.</dd>
            </div>
            <div>
              <dt>Keeps your colors readable</dt>
              <dd>
                Text needs a contrast of {TEXT_NEEDS} to 1, and the accent needs {ACCENT_NEEDS} to 1. Text below that gets a lighter or darker color, and an accent below it takes the color of the text.
              </dd>
            </div>
            <div>
              <dt>Gives everyone a display name</dt>
              <dd>Players without a public name show up as something like {nameOf(7)}, and your own player IDs are never in the page.</dd>
            </div>
            <div>
              <dt>Only loads on sites you allow</dt>
              <dd>You list your websites on the public key. On any other site, the browser leaves the iframe empty.</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="part wrap link">
        <h2>No website? Share a link to the leaderboard</h2>
        <p className="big-link">
          <span>scores.example.com</span>
          <wbr />
          <b>/b/YOUR_APP_ID/daily</b>
        </p>
        <div className="halves">
          <p>
            A public board can have its own page with the top 20, which is handy when your game has no site. It's off by default. Once it's on, anyone with the link can see it.
          </p>
          <Sample what="Turn the page on for one board">{`POST /v1/boards\n\n{ "boards": [\n  { "key": "daily", "title": "${TITLE}",\n    "mode": "first", "order": "low", "period": "day",\n    "public": true, **"page": true** }\n] }`}</Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="ask">
          <h2>Want a different layout? Use the API</h2>
          <p>
            You can't add your own CSS to the embed. If you want another layout, fetch the board with the same public key and render it yourself. The docs show how to <a href="/docs/reading#web">read a leaderboard from a web page</a>.
          </p>
        </div>
        <div className="halves">
          <Sample what="Your page sends">{`GET /v1/public/PUBLIC_KEY/boards/high-score/top?limit=10`}</Sample>
          <Sample what="One row of the response">{read.list[0]}</Sample>
        </div>
      </section>

      <End title="Put your leaderboard where players see it" says="Make one board public, add your site to the public key, and paste the iframe." next={["/leaderboards", "/daily-puzzles", "/agents"]} />
    </>
  ),
};
