import { formatScore } from "../../worker/app-object/format";
import { forAdults } from "../../worker/children";
import { CREATIONS } from "../../worker/numbers";
import { ALL_CALLS } from "../../worker/reference";
import { nameOf } from "../home/people";
import { pretty } from "../pages";
import { Egg } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { BEGIN, CODE, contentOf, inWords, looksOf, nameOfPiece, saysOf } from "./shared";
import { Untried } from "./untried";

const says = saysOf(BEGIN);
const count = (n: number) => n.toLocaleString("en-US");
const last = BEGIN.wire.length - 1;

/* The samples, with the values that matter between ** marks. test/market-player-levels.test.ts sends each of them to the engine. */

export const SETUP = `{
  "creations": {
    **"from": "signed_in"**,
    **"show": "after_person"**,
    "contact": "https://game.example/report",
    "tags": [{ "key": "hard", "title": "Hard" }]
  }
}`;
export const BOARD = `{
  "boards": [{
    "key": "level_time", "title": "Best time",
    "mode": "best", "order": "low",
    "shown": { "as": "time", "decimals": 2 },
    "public": true,
    **"creations": true**
  }]
}`;
export const PUBLISH = `{
  "title": "Night run",
  "tags": ["hard"],
  "content": ${JSON.stringify(contentOf(BEGIN.wire))}
}`;
/** What the API gives back for it: the answer of the reference, with the title, the tag and the size of this level. */
export const ANSWER = { ...(ALL_CALLS.find(({ id }) => id === "guest-publish-creation")!.example.answer as Record<string, unknown>), code: CODE, title: "Night run", tags: ["hard"], bytes: contentOf(BEGIN.wire).length };
/** The best times on version 1, in hundredths of a second. */
export const TIMES = [4120, 4485, 5210];
const SHOWN = { as: "time", decimals: 2, unit: null } as const;
export const SCORE = `{
  "player": "u_1001",
  "occurred_at": "2026-12-27T18:30:00Z",
  "scores": [{
    "board": "level_time",
    "score": ${TIMES[0]},
    **"creation": "${CODE}"**,
    "creation_version": 1
  }]
}`;
export const LIST = "sort=played&tag=hard";

/** With `show` set to `at_once` and `reports` to 3. Reports never hide a version that a person kept, so with `after_person` they hide none. The test plays these rows in this order, and compares who can open the level. */
export const REPORTS: [happens: string, open: boolean, then: string][] = [
  ["Two signed-in players report it", true, "You see both reports."],
  ["Ten guests report it too", true, `You see their reports, but they don't count toward the ${CREATIONS.hold.usual}.`],
  ["A third signed-in player reports it", false, "It's off the list, and its code doesn't open it either."],
  ["The maker changes it", false, "It stays off until you decide."],
  ["You keep it", true, "More reports won't hide this version again."],
  ["You take it down", false, `The level is deleted after ${CREATIONS.down} days, and you can bring it back until then.`],
];

export const playerLevels: Show = {
  path: "/player-levels",
  title: "User-generated levels API for games | ScoreRoost",
  description: "Let players share the levels they make in your game with a code. Each level can have its own leaderboard, and you decide if you check it before it shows.",
  sky: "night",
  files: ["player-levels.css", "player-levels.js"],
  body: (
    <>
      <Opening
        title="Let players share the levels they make"
        lead="A player publishes a level from your game and gets an 8-character code to pass on. Other players find it in a list or open it by its code, then play it, like it or report it. You decide if a level shows at once or waits until you approve it."
        more={["/docs/creations", "Level sharing docs"]}
      >
        <div className="lane" id="lane" data-open="yes">
          <p className="sr" id="reads">
            {inWords(BEGIN.wire)}
          </p>
          <div className="built" aria-hidden="true">
            {BEGIN.wire.map((_, i) => (
              <div key={i} className={looksOf(BEGIN.wire, i)}>
                <div className="run">
                  {i === 0 && (
                    <div className="maker">
                      <Egg blue />
                      <span>Maker</span>
                    </div>
                  )}
                  {i === last && (
                    <div className="players">
                      <Egg />
                      <Egg />
                      <Egg />
                      <span>Players</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="pieces" id="pieces" role="group" aria-label={`The level, ${BEGIN.wire.length} pieces`} hidden>
            {BEGIN.wire.map((_, i) => (
              <button key={i} type="button" aria-label={nameOfPiece(BEGIN.wire, i)} />
            ))}
          </div>
        </div>
        <div className="wrap desk">
          <div className="coded">
            <p>Level code</p>
            <p className="code">{CODE}</p>
          </div>
          <div>
            <p className="says">
              <b id="big">{says.big}</b> <span id="small">{says.small}</span>
            </p>
            <p className="act" id="act" hidden>
              <button className="button" type="button" id="do" aria-disabled="true">
                {says.button}
              </button>
              <span>Press a piece of the wire to move it or cut it out, then publish your change.</span>
            </p>
            <figure className="sample">
              <figcaption>The level as your game sends it</figcaption>
              <pre id="sent">
                {'{"wire":['}
                {BEGIN.wire.map((height, i) => [i > 0 && ",", <span key={i}>{height}</span>])}
                {"]}"}
              </pre>
            </figure>
            <p className="note">
              {contentOf(BEGIN.wire).length} bytes. One level can have up to {count(CREATIONS.bytes)}.
            </p>
            <p className="sr" id="said" role="status" />
          </div>
        </div>
        <div className="wrap not-yet">
          <Untried of="levels" />
        </div>
      </Opening>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Check a level before players see it, or let it show at once</h2>
            <p>
              It's one setting, called <code>show</code>. You can change it later, and levels that already wait for you keep waiting.
            </p>
          </div>
          <dl className="ways">
            <div>
              <dt>
                A person says yes first <code>after_person</code>
              </dt>
              <dd>This is the default. A new level waits in a list in your dashboard, and so does one with a changed title or content. You can get a <code>creation.waiting</code> webhook for each. No other player can open the level until you approve it.</dd>
            </div>
            <div>
              <dt>
                An AI model reads the title <code>after_check</code>
              </dt>
              <dd>If the title is fine, the level shows. If not, or if the model isn't sure, the level waits for you. The model runs on Cloudflare, which gets the title without the player's ID and can handle it outside the EU.</dd>
            </div>
            <div>
              <dt>
                It shows right away <code>at_once</code>
              </dt>
              <dd>The title still has to pass a list of bad words, as with the other two. For everything else, you rely on players to report what's wrong.</dd>
            </div>
          </dl>
        </div>
        <p className="wide">
          ScoreRoost never looks inside a level. If players can write words in one, such as on a sign, use the first option, then download the level from your dashboard and open it in your game before you approve it. If your server publishes the levels, it can take those words out and <a href="/docs/checks#send">have them checked</a> first.
        </p>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>If levels show at once, enough reports hide one until you look</h2>
          <p>A player can report a level once, with a reason from a fixed list, such as stolen, broken or hateful. Reports can also hide a level that only the AI model has checked. They don't hide a version you approved yourself, but you still see them.</p>
        </div>
        <table className="team">
          <caption>
            With <code>show</code> set to <code>at_once</code> and <code>reports</code> set to {CREATIONS.hold.usual}, the default
          </caption>
          <thead>
            <tr>
              <th scope="col">What happens</th>
              <th scope="col">Can other players open the level?</th>
            </tr>
          </thead>
          <tbody>
            {REPORTS.map(([happens, open, then]) => (
              <tr key={happens}>
                <th scope="row">{happens}</th>
                <td>
                  <b>Can other players open the level?</b>
                  <strong>{open ? "Yes." : "No."}</strong> {then}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="cases">
          <div>
            <h3>Why guests don't count</h3>
            <p>Anyone can make a new guest, as often as they like. If your game has only guests, reports never hide anything, so check levels first.</p>
          </div>
          <div>
            <h3>What players get to know</h3>
            <p>When you take a level down, your game can show its maker the reason and your note. It can also tell the player who reported it whether you kept the level.</p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>Turn it on, then publish from your game</h2>
          <p>
            It's off by default. The API calls a level a creation, because it can also be a puzzle, a track, a deck or a drawing: anything your game can save as up to {CREATIONS.bytes / 1024} KB of text.
          </p>
        </div>
        <div className="asked">
          <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
          <dl className="lines">
            <div>
              <dt>
                <code>from</code>
              </dt>
              <dd>Who can publish: only your server, which is the default, players who signed in, or everyone, including guests.</dd>
            </div>
            <div>
              <dt>
                <code>contact</code>
              </dt>
              <dd>A page where anyone can write to you about a level. You have to set it, and your game should show it next to the report button.</dd>
            </div>
            <div>
              <dt>
                <code>tags</code>
              </dt>
              <dd>
                Up to {CREATIONS.setup_tags} that you define. A level can have {CREATIONS.tags} of them, and players can filter the list by one.
              </dd>
            </div>
          </dl>
        </div>
        <div className="asked even">
          <Sample what="A player publishes a level">{`POST /v1/public/sr_pk_.../creations\nAuthorization: Bearer sr_ps_...\nIdempotency-Key: night-run-1\n\n${PUBLISH}`}</Sample>
          <Sample what="Response">{pretty(ANSWER).replace(`"code": "${CODE}"`, "**$&**").replace('"state": "waiting"', "**$&**")}</Sample>
        </div>
        <div className="asked even">
          <Sample what="The most played levels with one tag">{`GET /v1/public/sr_pk_.../creations?${LIST}`}</Sample>
          <Sample what="One level, with its content">{`GET /v1/public/sr_pk_.../creations/${CODE}`}</Sample>
        </div>
        <div className="asked even said">
          <p>
            Players can sort the list by newest, most played or most liked, see one maker's levels, or see their friends' levels if you use <a href="/docs/friends">friends</a>. A code works in small letters too, and with spaces or dashes in it.
          </p>
          <p>Your game builds the list, the report button and any link to a level. ScoreRoost sends the data and has no web page that shows levels.</p>
        </div>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>Give every level its own leaderboard</h2>
          <p>
            Set <code>creations</code> to true on a board, and each level gets a list of its own there. You make the board once, for all levels.
          </p>
        </div>
        <div className="asked even">
          <Sample what="In the body of POST /v1/setup">{BOARD}</Sample>
          <Sample what="Your server sends a time with POST /v1/events">{SCORE}</Sample>
        </div>
        <figure className="times">
          <figcaption>Best times on {CODE}, before and after its maker changed it</figcaption>
          <div>
            <h3>Version 1</h3>
            <ol>
              {TIMES.map((time, i) => (
                <li key={time}>
                  <span>{i + 1}</span>
                  <Egg />
                  <b>{nameOf(i + 1)}</b>
                  <span>{formatScore(time, SHOWN)}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>Version 2</h3>
            <p>No times yet</p>
          </div>
        </figure>
        <div className="asked even said">
          <p>
            When a maker changes the level itself, its leaderboard starts empty, because the old times were for a different level. A new title alone keeps the scores. With <code>creation_version</code>, a time from the old version is refused on the new one.
          </p>
          <p>
            These boards have one all-time list for each level. They can't reset every week, give prizes or count for teams. Up to {CREATIONS.boards} boards in an app can work this way.
          </p>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Makers can change, hide or delete their levels</h2>
          <div>
            <p>
              A player can have up to {CREATIONS.each} levels, or {CREATIONS.guest} as a guest that your game made, and send up to {CREATIONS.day} new or changed ones a day. Deleting works even if you've turned sharing off. When a player is deleted, their levels are deleted with them, along with everyone's scores on those levels.
            </p>
            <p>
              Other players see a level with its maker's public name. Say so next to the publish button and in your privacy notice. Your copy also stores which levels each player opened, liked and reported, so say that in the notice too. The docs have <a href="/docs/creations#tell">sentences you can use</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What level sharing leaves to you</h2>
            <p>Your game has the editor and draws the levels. The other limits are in this list.</p>
          </div>
          <ul className="lacks">
            <li>A level can't be larger than {CREATIONS.bytes / 1024} KB of text. There are no picture or file uploads.</li>
            <li>There are no comments, star ratings or remixes, and no search by title.</li>
            <li>Plays and likes don't give coins, XP or achievements.</li>
            <li>ScoreRoost doesn't check that a level can be finished. Your game or your server has to.</li>
            <li>One call stops a player from publishing. If you let everyone publish, the same person can start again as a new guest.</li>
            <li>{forAdults("creations")}</li>
            <li>Showing what players make can come with legal duties, such as how fast you have to look at a report. ScoreRoost can't tell you which ones you have.</li>
          </ul>
        </div>
      </section>

      <End title="Add level sharing to your game" says="Turn it on in a test app, publish one level from your game and approve it in your dashboard." next={["/fair-play", "/leaderboards", "/arcade-games"]} />
    </>
  ),
};
