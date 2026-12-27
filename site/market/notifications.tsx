import type { ReactNode } from "react";
import { SIGN, type Thing } from "../../src/signs";
import { forAdults } from "../../worker/children";
import { USUAL_PUSH } from "../../worker/messages";
import { MOST_LANGUAGES } from "../../worker/texts";
import { Sign, T } from "../layout";
import { outline } from "./eggs";
import { AXIS, BEGIN, LIMITS, STARTS, TO, WARN, across, clock, eveningOf, saysOf } from "./evening";
import { End, Opening, Sample, type Show } from "./frame";
import { Untried } from "./untried";

const { quiet, a_day, news_a_day } = USUAL_PUSH;
const p = (value: number) => `${value.toFixed(2)}%`;

/** A sign inside a picture. `y` is where it stands, over 0. */
const Mark = ({ of, y, className }: { of: Thing; y: number; className?: string }) => <svg className={className} x="-10" y={y - 20} width="20" height="20" viewBox="0 0 256 256" fill="currentColor" data-icon={SIGN[of]} />;

/* One moment of a winter day: 19:00 in Berlin. A city stands where 19:00 comes to it, from the east to the west. */
type Who = "got" | "played" | "later";
const CITIES: [name: string, offset: number, time: string, eggs: [Who, Who], more?: { few?: true; tomorrow?: true }][] = [
  ["Auckland", 13, "07:00", ["got", "played"], { tomorrow: true }],
  ["Tokyo", 9, "03:00", ["got", "got"], { few: true, tomorrow: true }],
  ["Kolkata", 5.5, "23:30", ["played", "got"]],
  ["Berlin", 1, "19:00", ["played", "got"], { few: true }],
  ["São Paulo", -3, "15:00", ["later", "later"]],
  ["Los Angeles", -8, "10:00", ["later", "later"], { few: true }],
];
const placeOf = (offset: number) => (100 * (15 - offset)) / 26;
const HERE = placeOf(1);
const [THEM, YOU] = [44, 52];

const Around = () => (
  <figure className="around wrap">
    <p className="sr">It's 19:00 in Berlin. Players in Auckland, Tokyo, Kolkata and Berlin who hadn't played today got the reminder at 19:00 on their own clock. Players in São Paulo and Los Angeles get it when it's 19:00 there.</p>
    <svg className="line-of" width="100%" height="100%" overflow="visible" aria-hidden="true">
      <rect className="been" x="-100%" width={p(100 + HERE)} height="62%" />
      <line className="here" x1={p(HERE)} x2={p(HERE)} y1="0" y2="62%" />
      <line className="wire" x1="-100%" x2="200%" y1="62%" y2="62%" />
      <text className="now" x={p(HERE)} y="0" dx="10" dy="0.9em">
        It's 19:00 here
      </text>
      {CITIES.map(([name, offset, time, eggs, more]) => (
        <svg key={name} x={p(placeOf(offset))} y="62%" overflow="visible">
          <g className="two">
            {eggs.map((who, i) => {
              const you = name === "Berlin" && who === "got";
              return (
                <g key={i} transform={`translate(${(i ? 1 : -1) * 0.6 * THEM} 0)`}>
                  <path d={outline(you ? YOU : THEM)} fill={you ? "url(#egg-light)" : "url(#shell-light)"} />
                  {who !== "later" && <Mark of={who === "got" ? "push" : "done"} y={-(you ? YOU : THEM) - 8} className={who} />}
                </g>
              );
            })}
          </g>
          <g className={more?.few ? "city" : "city more"}>
            <text y="1.6em">{name}</text>
            <text className="time" y="3.1em">
              {time}
            </text>
            {more?.tomorrow && (
              <text className="next" y="5em">
                tomorrow
              </text>
            )}
          </g>
        </svg>
      ))}
    </svg>
    <figcaption>
      <span>
        <Sign of="push" /> Got the reminder
      </span>
      <span className="played">
        <Sign of="done" /> Already played today, so no reminder
      </span>
    </figcaption>
  </figure>
);

/* The evening of one player, as it stands before anybody changes it. */
const now = eveningOf(BEGIN);
const says = saysOf(BEGIN);
const off = (hidden: boolean) => hidden && { hidden: true };
const HOURS = [1080, 1260, 1440, 1620, 1800, 1980, 2160];

const Night = () => (
  <div className="sky" aria-hidden="true">
    <svg className="plot" overflow="visible">
      <defs>
        <pattern id="few-stars" width="170" height="130" patternUnits="userSpaceOnUse">
          {([[22, 28], [120, 12], [64, 87], [149, 62], [93, 47], [10, 105], [109, 114]] as const).map(([x, y], i) => (
            <circle key={x} cx={x} cy={y} r={i % 2 ? 0.9 : 0.6} />
          ))}
        </pattern>
      </defs>
      <svg id="night" x={p(across(BEGIN.from))} width={p(across(TO) - across(BEGIN.from))} height="100%" overflow="visible">
        <rect className="night-of" width="100%" height="100%" />
        <rect width="100%" height="100%" fill="url(#few-stars)" />
        <text x="10" y="1.5em">
          Quiet hours, <tspan id="from">{clock(BEGIN.from)}</tspan> to {clock(TO)}
        </text>
      </svg>
      {HOURS.map((at) => (
        <text key={at} className={at % 360 ? "hour more" : "hour"} x={p(across(at))} y="100%" dy="1.6em" textAnchor={at === AXIS[1] ? "end" : "middle"}>
          {clock(at)}
        </text>
      ))}
    </svg>
    <div id="wires">
      <svg className="still" width="100%" height="100%" overflow="visible">
        <line x2="100%" y1="50%" y2="50%" />
        <line x2="100%" y1="80%" y2="80%" />
        <svg y="50%" overflow="visible">
          <path className="you" d={outline(YOU)} fill="url(#egg-light)" />
        </svg>
      </svg>
    </div>
    <svg className="plot" overflow="visible">
      {now.map(({ key, at, rings }) => (
        <g key={key}>
          <svg data-ring={key} x={p(across(rings ?? at))} y="50%" overflow="visible" {...off(rings === null)}>
            <rect className="ring" x="-1" y="-9" width="2" height="18" />
            <Mark of="push" y={-14} />
            <text className="time" y="-42">
              {clock(rings ?? at)}
            </text>
          </svg>
          <svg data-inbox={key} x={p(across(at))} y="80%" overflow="visible">
            <rect className="came" x="-1" y="-6" width="2" height="12" />
            <text className="time" y="26">
              {clock(at)}
            </text>
          </svg>
        </g>
      ))}
    </svg>
    <span className="wire-of">Phone</span>
    <span className="wire-of low">Inbox</span>
  </div>
);

const Play = () => (
  <div className="evening" id="evening">
    <Night />
    <div className="peg start" hidden>
      <input type="range" id="quiet" min={STARTS.least} max={STARTS.most} step={STARTS.step} defaultValue={BEGIN.from} aria-valuetext={clock(BEGIN.from)} />
      <label htmlFor="quiet">Quiet hours start</label>
      <output htmlFor="quiet" aria-live="off">{clock(BEGIN.from)}</output>
    </div>
    <div className="desk">
      <div>
        <p className="says">
          <b id="big">{says.big}</b> <span id="small">{says.small}</span>
        </p>
        <div className="set" hidden>
          <fieldset className="ladder">
            <legend>Pushes a day</legend>
            {LIMITS.map((many) => (
              <label key={many}>
                <input type="radio" name="a-day" value={many} defaultChecked={many === BEGIN.aDay} />
                <span>{many}</span>
              </label>
            ))}
          </fieldset>
          <label className="switch">
            <input type="checkbox" role="switch" id="yes" defaultChecked />
            This player said yes to push
          </label>
          <button className="button" type="button" id="reset">
            Reset
          </button>
          <p className="hint">Start quiet hours at {clock(1440 - WARN)} and see what happens to the streak reminder. Then set one push a day. This player lives in Lisbon.</p>
        </div>
      </div>
      <ol className="six" aria-label="Six messages in one evening">
        {now.map(({ key, at, title, rings, says }) => (
          <li key={key} data-message={key}>
            <span className="time">{clock(at)}</span>
            <span className="is" data-is="push" {...off(rings === null)}>
              <Sign of="push" />
            </span>
            <span className="is" data-is="inbox" {...off(rings !== null)}>
              <Sign of="message" />
            </span>
            <span className="is" data-is="stop" hidden>
              <Sign of="stop" />
            </span>
            <b>{title}</b>
            <p>{says}</p>
          </li>
        ))}
      </ol>
    </div>
    <p className="sr" id="said" role="status" />
  </div>
);

const SENDS: [title: string, when: ReactNode][] = [
  ["Your 12-day streak ends tonight", "Before the player's day ends, if they haven't played yet. You choose how long before."],
  ["A friend beat your score", "A friend passes them on a leaderboard. It arrives one to seven hours later, so it doesn't tell anyone when that friend is playing."],
  ["You finished #4 this week", "A weekly board closes."],
  ["Your energy is full", "A counter has refilled."],
  ["It's your turn", "Another player made their move."],
  ["We've added new puzzles since you left", "The player has been away for a number of days that you set. This one is push only, and players opt in to it separately."],
];

const SETUP = `{
  "streaks": [{
    "key": "daily", "title": "Daily puzzle",
    "on": "puzzle_done", **"warn_before": ${WARN}**
  }],
  "messages": {
    "push": {
      "quiet": { "from": "${quiet.from}", "to": "${quiet.to}" },
      "a_day": ${a_day}, "web": true
    },
    "templates": [{
      "key": "streak_ends",
      "on": "streak.ends", "of": "daily",
      **"to": ["inbox", "push"]**,
      "title": { "en": "Your {days}-day streak ends tonight" },
      "text": { "en": "Solve today's puzzle to keep it." }
    }]
  }
}`;

const DEVICE = `{
  **"yes": true**,
  "channel": "apns",
  "app": "com.example.puzzle",
  "address": "<device token from iOS>",
  "language": "en",
  "zone": "Europe/Berlin"
}`;

const NEWS = `{
  "message": {
    "title": "Winter puzzles are here",
    "text": "Twelve new ones, and 50 coins to start.",
    "gift": [{ "currency": "coins", "amount": 50 }]
  },
  "ends": "2027-01-17T00:00:00Z",
  "push": { **"local": "2027-01-10T18:00"** }
}`;

const YES: [title: string, says: string][] = [
  ["News needs a separate opt-in", "Players also choose if they want news and “come back” messages. Don't tick that box for them."],
  ["Turning things off", "Players can turn off one kind of message, or all push. If they turn off all push, their devices, language and time zone are deleted. No backup holds any of these. Cloudflare's own history of the database can hold them for up to 30 days more."],
  ["What leaves your account", "A push goes through Apple, Google or the company behind the browser, and they may process it outside the EU. It has the device address, the title, the text, the kind of message, its number and the count of unread messages. It also has data such as the days of a streak, and the address of a picture if you set one. A browser push is encrypted, so that company can't read what's in it."],
  ["Friends' names", "A push through Apple or Google says “A friend”, or another word you choose. The name is in the inbox."],
];

const DEVICES: [where: string, push: string, needs: string][] = [
  ["iPhone and iPad app", "Yes", "A push key from your paid Apple developer account"],
  ["Mac app", "Yes", "The same Apple key"],
  ["Android app with Google services", "Yes", "A Firebase project and the key of its service account"],
  ["Chrome, Edge, Firefox and Safari on a computer", "Yes", "Nothing. Your copy makes the key itself"],
  ["Chrome, Edge and Firefox on Android", "Yes", "Nothing"],
  ["Browser on iPhone and iPad", "After the player adds your game to the home screen", "iOS 16.4 or later"],
  ["Windows or Linux app outside a browser", "No", "The inbox, and live messages while the game is open"],
];

const LACKS = [
  "Players can't write to each other or reply. If a player sends you feedback, you can answer once, in their inbox.",
  "There are no emails.",
  "There's no push to consoles, to Windows or Linux apps outside a browser, or to Android devices without Google services.",
  "There are no widgets or Live Activities.",
  "You can't test two texts against each other.",
  "You can't see who opened a message. You only get counts.",
  "If a player turns notifications off in their phone's settings, a push can still be counted as sent.",
];

export const notifications: Show = {
  path: "/notifications",
  title: "Push notifications and inbox for games | ScoreRoost",
  description: "Streak reminders and other messages that send themselves, by push or in an in-game inbox. Players agree first, and quiet hours use their time zone.",
  sky: "dawn",
  files: ["notifications.css", "notifications.js"],
  body: (
    <>
      <Opening
        title="Push notifications and an inbox for your game"
        lead="Write “your streak ends tonight” once and pick a time, such as 19:00. ScoreRoost sends it around that time in each player's time zone, and only to players who haven't played today. Players say yes before the first push, and quiet hours keep their phone silent at night."
        more={["/docs/push", "Push setup docs"]}
        beside={
          <figure className="push-of">
            <figcaption>What you see in Berlin</figcaption>
            <div>
              <p className="title-of">Your 12-day streak ends tonight</p>
              <p>Solve today's puzzle to keep it.</p>
            </div>
          </figure>
        }
      >
        <Around />
        <div className="wrap not-yet">
          <Untried of="messages" />
        </div>
      </Opening>

      <section className="part wrap">
        <div className="head">
          <h2>Choose which messages send a push and which wait in the inbox</h2>
          <p>Most messages can go to the player's inbox, to their phone, or both. A push only goes out if they agreed, if it isn't their quiet time, and if they haven't reached the daily limit. If several are due at the same time, the one highest in your list is pushed, and the rest stay in the inbox.</p>
        </div>
        <Play />
        <p className="after">
          Quiet hours run from {quiet.from} to {quiet.to} unless you change them, and the usual limit is {a_day === 2 ? "two" : a_day} pushes a day for each player. A turn, a match or an invite has its own limit, because another player is waiting, and so does news. If the game has a <a href="/docs/online">live connection</a> open, a message to that player shows up there and the phone stays quiet. News still sends a push. A message about a level that the player made only goes to the inbox.
        </p>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Write a message once, and it sends itself</h2>
          <p>A template says when to send, where, and in which words. ScoreRoost fills in the numbers. Nothing goes out until you've written one.</p>
        </div>
        <div className="pair">
          <div>
            <dl className="sends">
              {SENDS.map(([title, when]) => (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>{when}</dd>
                </div>
              ))}
            </dl>
            <p className="small">
              There are more triggers, for level-ups, quests, friend requests and tournaments. The <a href="/docs/messages">message docs</a> list them all. Leagues don't have one: use the <a href="/docs/webhooks"><code>league.moved</code> webhook</a> and send that message from your server.
            </p>
          </div>
          <div>
            <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
            <p className="small">
              <code>warn_before</code> is in minutes, so {WARN} means {WARN / 60 === 5 ? "five" : WARN / 60} hours before midnight. If your streaks have freezes, don't write that it ends tonight, because a freeze can still save it. You can write each text in up to {MOST_LANGUAGES} languages.
            </p>
            <p className="small">
              A <a href="/agents">coding agent</a> can draft templates too, and they stay off until you turn them on. If you let it manage everything, it can turn on templates and push itself. Your copy tells it to ask you first, but can't check that it did.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Your game asks, and the player decides</h2>
            <p>Push is off for every player until they say yes. Your game asks in its own words first, then the phone or browser asks too. Once the player agrees, your game registers their device with one request.</p>
          </div>
          <div>
            <Sample what="PUT /v1/public/<public key>/push/devices, with the player's secret">{DEVICE}</Sample>
            <p className="small">
              <T>{"Leave out `yes` and the call is refused with `push_needs_yes`."}</T>
            </p>
            <dl className="lines">
              {YES.map(([title, says]) => (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>{says}</dd>
                </div>
              ))}
            </dl>
            <p className="small">
              {forAdults("push")} <a href="/docs/privacy">What each feature needs from players</a> has a text you can use for both questions.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>One inbox everywhere, and push where the device allows it</h2>
          <p>The inbox works on anything that can make an HTTPS request, because your game reads it with one call. Some games call it a mailbox. Push depends on the device, and you bring the keys from Apple and Google.</p>
        </div>
        <table className="team">
          <thead>
            <tr>
              <th scope="col">Where your game runs</th>
              <th scope="col">Push</th>
              <th scope="col">What you need</th>
            </tr>
          </thead>
          <tbody>
            {DEVICES.map(([where, push, needs]) => (
              <tr key={where}>
                <th scope="row">{where}</th>
                <td>
                  <b>Push</b>
                  {push}
                </td>
                <td>
                  <b>What you need</b>
                  {needs}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="after">
          <p>We don't know yet if Apple accepts push calls from a copy, so test that first. If it doesn't, your iPhone app can use Firebase, which then needs your Apple key.</p>
          <p>
            An owner or an admin of your studio adds the keys and turns push on. The keys are stored encrypted in your copy, and no page shows them again. The <a href="/docs/push">push docs</a> go through each setup.
          </p>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Send news to all your players, with a gift if you like</h2>
            <p>
              News is one message for all your players or for a <a href="/docs/rules#segments">segment</a>. It appears in the game right away, and the push can go out at 18:00 in each player's time zone. Only players who said yes to news get the push. You can push news {news_a_day === 1 ? "once" : `${news_a_day} times`} a day for the whole app, unless you raise that.
            </p>
            <p>News for everyone can carry coins or an item. Each player takes the gift once, even if they press twice. In your game, only players who signed in can take it, unless you open it to guests. Guests created after the news began can't take it.</p>
            <p>A message to one player can carry a gift too, which helps when you need to make up for a bug.</p>
          </div>
          <div>
            <Sample what="POST /v1/news, with an Idempotency-Key">{NEWS}</Sample>
            <p className="small">Each gift uses database writes. Before you publish, the page in your copy shows about how many players can take it in one day.</p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What push and the inbox don't do</h2>
          </div>
          <ul className="lacks">
            {LACKS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </section>

      <End
        title="Send a push to your own browser first"
        says={
          <>
            Add the streak and the template from this page to a <a href="/docs/test-app">test app</a>. Browser push needs no key from Apple or Google, so it's the quickest one to try.
          </>
        }
        next={["/streaks", "/learning-apps", "/your-cloud"]}
      />
    </>
  ),
};
