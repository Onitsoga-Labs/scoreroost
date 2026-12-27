import { leagueInWords, streakInWords } from "../../worker/app-object/setup";
import { forAdults } from "../../worker/children";
import { league, streak } from "../../worker/schemas";
import { Sign, T } from "../layout";
import { outline } from "./eggs";
import { End, Marked, Opening, Sample, type Show } from "./frame";
import { BEFORE, DAYS, FORTNIGHT, KINDS, LESSONS, PLAYER, REPAIR, SETUP, STATES, TRIED, facts, filled, parts, written } from "./lesson";
import { pretty } from "../pages";
import { WIDE, spot, wires } from "./path";

/** What the page shows without a script: the third lesson of today is done. */
const SHOWN = 3;
const now = STATES[SHOWN]!;

const App = () => (
  <div className="app" id="app">
    <div className="map">
      <svg className="path" viewBox={`0 0 ${WIDE} 560`} aria-hidden="true">
        {wires().map((d, i) => (
          <path key={d} className="wire" id={i % 2 ? undefined : `row${i / 2}`} d={d} />
        ))}
        {LESSONS.map((name, i) => {
          const [x, y] = spot(i);
          const last = BEFORE + SHOWN - 1;
          return (
            <g key={name} className={i < last ? "lesson did" : i === last ? "lesson did here" : "lesson"} transform={`translate(${x} ${y})`}>
              <path className="open-egg" d={outline(42)} />
              <path className="shell" d={outline(42)} fill="url(#shell-light)" />
              <text y="25">{name}</text>
            </g>
          );
        })}
        <g id="me" transform={`translate(${spot(BEFORE + SHOWN - 1).join(" ")})`}>
          <path d={outline(56)} fill="url(#egg-light)" />
        </g>
      </svg>
      {facts(now).map(([large, small], i) => (
        <p key={i} className={`fact f${i}`}>
          <b>{large}</b>
          <span>{small}</span>
          {i === 1 && (
            <svg viewBox="0 0 100 3" preserveAspectRatio="none" aria-hidden="true">
              <rect width="100" height="3" />
              <rect id="full" width={(100 * filled(now)).toFixed(1)} height="3" />
            </svg>
          )}
        </p>
      ))}
    </div>
    <p className="press" hidden>
      <button className="button" type="button" id="finish">
        Finish a lesson
      </button>
      <span id="last">Six lessons to go</span>
    </p>
    <p className="sr" id="said" role="status" />
  </div>
);

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SAYS = { done: "lesson done", earned: "lesson done, freeze earned", freeze: "missed, freeze used", off: "day off" };
const Weeks = () => (
  <ol className="weeks" aria-label={`A learner's streak over two weeks, from ${FORTNIGHT}`}>
    {DAYS.map(([is, run], i) => (
      <li key={i} className={is}>
        <span aria-hidden="true">{is === "freeze" ? <Sign of="freeze" /> : is === "off" ? null : <svg viewBox="-17 -43 34 44"><path d={outline(42)} fill="url(#shell-light)" /></svg>}</span>
        <b>{is === "off" ? "off" : run}</b>
        <small>
          {DAY_NAMES[i % 7]}
          <span className="sr">, {SAYS[is]}, {run}-day streak</span>
        </small>
      </li>
    ))}
  </ol>
);

/** The tiers, the highest first. `birds`: made-up learners on each, and the blue one is you. */
const TIERS: [name: string, birds: number, says: string][] = [
  ["Gold", 4, "The top players from Silver move up to Gold."],
  ["Silver", 6, "In a full group, the top five move up and the bottom five move down."],
  ["Bronze", 8, "Everyone starts here, in groups of up to 30."],
];

export const learningApps: Show = {
  path: "/learning-apps",
  title: "Streaks, XP and leagues for learning apps | ScoreRoost",
  description: "Add gamification to a learning, habit or fitness app. One event per lesson updates the streak, XP, daily quest and weekly league. Days off are optional.",
  sky: "moss",
  files: ["learning-apps.css", "learning-apps.js"],
  body: (
    <>
      <Opening title="Streaks, XP and leagues for your learning app" lead="When someone finishes a lesson, your server sends one event. Their streak, XP, daily quest and league rank all update from it." more={["/docs/results", "How to send events"]} beside={<App />} />

      <section className="part wrap">
        <div className="heard">
          <div>
            <h2>Add gamification to your app with one event</h2>
            <p>It works the same for a workout, a meditation or a checked-off habit. Pick a name for the action, then choose which streaks, currencies, quests and leagues it counts toward.</p>
          </div>
          <Sample what="POST /v1/events" id="request">
            {written(SHOWN)}
          </Sample>
        </div>
        <dl className="answer" id="answer">
          {parts(SHOWN).map(([says, part], i) => (
            <div key={i}>
              <dt>{says}</dt>
              <dd>
                <pre>
                  <Marked>{part}</Marked>
                </pre>
              </dd>
            </div>
          ))}
        </dl>
        <div className="more">
          <p>
            To show it all on a learner's profile, <a href="/docs/reference#get-progress">read their progress</a> with one call. If your learners already have XP and streaks, you can <a href="/docs/reference#import-progress">import them</a> before you switch over. On Firebase or Supabase? The docs show how to <a href="/docs/firebase-supabase">send the event from your function</a>.
          </p>
          <p>
            {forAdults("some")} Here's <a href="/docs/privacy#children">everything it can't use</a>.
          </p>
        </div>
      </section>

      <section className="part">
        <div className="wrap head">
          <h2>Let people take weekends off without losing their streak</h2>
          <p>Choose which days are off. Skipping one won't break the streak or use up a freeze, and a lesson on a day off still counts. More on <a href="/streaks">daily streaks and freezes</a>.</p>
        </div>
        <Weeks />
        <div className="wrap kept">
          <p className="note">This learner missed the first Wednesday, and a freeze saved the streak. Reaching seven days earned them a new freeze.</p>
          <div>
            <h3>Remind them before midnight</h3>
            <p>
              Two hours before a lesson day ends in a learner's time zone, your server gets a <code>streak.at_risk</code> webhook. It lists the learners with a streak who haven't done a lesson yet. You can send the reminder yourself, or write it once and let ScoreRoost put it in each learner's <a href="/notifications">inbox</a>. The <a href="/docs/webhooks">webhook docs</a> have the code.
            </p>
          </div>
          <div>
            <h3>Restore a lost streak</h3>
            <p>Someone was in the hospital and emails you about their streak. One API call brings it back.</p>
            <pre>
              <Marked>{`POST /v1/players/${PLAYER}/streaks\n\n{ "streak": "${REPAIR.streak}", **"run": ${REPAIR.run}** }`}</Marked>
            </pre>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <h2>Weekly leagues that match learners by tier</h2>
        <ol className="tiers">
          {TIERS.map(([name, birds, says]) => (
            <li key={name}>
              <svg viewBox={`0 0 ${birds * 34} 44`} aria-hidden="true">
                {Array.from({ length: birds }, (_, i) => (
                  <path key={i} transform={`translate(${17 + i * 34} 43)`} d={outline(name === "Bronze" && i === 4 ? 42 : 27)} fill={name === "Bronze" && i === 4 ? "url(#egg-light)" : "url(#shell-light)"} />
                ))}
              </svg>
              <h3>{name}</h3>
              <p>{says}</p>
            </li>
          ))}
        </ol>
        <p className="under">A league counts finished lessons and starts over every Monday, so a beginner who shows up every day can beat an expert who doesn't. <a href="/leagues">Weekly leagues</a> have a page of their own.</p>
      </section>

      <section className="part wrap try">
        <div>
          <h2>Simulate a month of learners before you launch</h2>
          <p>
            Describe a few types of learners, and <a href="/simulator">the economy simulator</a> plays 28 days for each of them in a test app. In this example, <code>all_night</code> does 40 lessons a day.
          </p>
          <table>
            <caption>Level after 28 days</caption>
            <thead>
              <tr>
                <th scope="col">Learner</th>
                <th scope="col">No daily cap</th>
                <th scope="col">50 XP a day</th>
              </tr>
            </thead>
            <tbody>
              {KINDS.map(({ name }, i) => (
                <tr key={name}>
                  <th scope="row">
                    <code>{name}</code>
                  </th>
                  {TRIED.map(({ levels }, k) => (
                    <td key={k} className={k && levels[i] !== TRIED[0]!.levels[i] ? "lit" : undefined}>
                      {levels[i]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="after">With no daily cap, the simulator gives you three warnings:</p>
          <ul className="warned">
            {TRIED[0]!.warnings.map((says) => (
              <li key={says} className={TRIED[1]!.warnings.includes(says) ? undefined : "gone"}>
                <Sign of={TRIED[1]!.warnings.includes(says) ? "warning" : "done"} />
                <span>
                  <T>{says}</T>
                </span>
              </li>
            ))}
          </ul>
          <p className="after">The cap fixes the last two. For the first, try making the early levels shorter.</p>
        </div>
        <div>
          <Sample what="The whole setup, with the daily cap">{pretty(SETUP).replace('"day_cap": 50', '**"day_cap": 50**')}</Sample>
          <details>
            <summary>What a dry run says about this streak and league</summary>
            <p>
              <T>{streakInWords(streak.parse(SETUP.streaks[0]))}</T>
            </p>
            <p>
              <T>{leagueInWords(league.parse(SETUP.leagues[0]))}</T>
            </p>
          </details>
        </div>
      </section>

      <End title="Add streaks and XP to your lessons" says="Try this setup in a test app first. You can move its clock forward and see what a week of lessons does." next={["/leagues", "/streaks", "/simulator"]} />
    </>
  ),
};
