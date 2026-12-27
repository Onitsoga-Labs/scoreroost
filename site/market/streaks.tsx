import { streakInWords } from "../../worker/app-object/setup";
import { USUAL_PUSH } from "../../worker/messages";
import { ALL_CALLS } from "../../worker/reference";
import * as s from "../../worker/schemas";
import { nameOf } from "../home/people";
import { Sign, T } from "../layout";
import { BEGIN, FROM, LONG, STEP, ZONES, clock, countsFor, turnsAt, weekday } from "./clocks";
import { outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { PLAYED, SAYS, dayOf, left, runOf, tell } from "./run";

const now = runOf(PLAYED);
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
/** The height of a run on the wire, in percent from the top. The script of the page has the same. */
const high = (run: number) => `${94 - 4.9 * run}%`;
const mid = (a: number, b: number) => high((a + b) / 2);

export const RULE = { key: "puzzle-days", title: "Days in a row", on: "puzzle_done", freezes: { start: 1, max: 2, earn_every: 7 }, days_off: [6, 7], warn_before: 300 };
/** The message five hours before the day ends for two players in Lisbon. A test gets it from the engine. */
export const WARNING = {
  type: "streak.at_risk",
  created_at: "2026-12-22T19:00:00.000Z",
  data: { streak: "puzzle-days", title: "Days in a row", ends_at: "2026-12-23T00:00:00.000Z", players: ["u_1001", "u_1007"] },
};
const REPAIR = ALL_CALLS.find(({ id }) => id === "change-streak")!.example as unknown as { body: object; answer: object };
const at = FROM + BEGIN * 60_000;

const Fortnight = () => (
  <>
    <fieldset className="fortnight" id="fortnight" disabled>
      <legend className="sr">Days the player played</legend>
      {now.days.map(({ run, is }, i) => {
        const [before, after] = [now.days[i - 1]?.run ?? 0, now.days[i + 1]?.run ?? run];
        const on = PLAYED[i];
        return (
          <label key={i} data-is={is}>
            <svg className="piece" width="100%" height="100%" aria-hidden="true">
              <line x1="0" y1={mid(before, run)} x2="50%" y2={high(run)} />
              <line x1="50%" y1={high(run)} x2="100%" y2={mid(run, after)} />
              {on && (
                <svg x="50%" y={high(run)} overflow="visible">
                  <path d={outline(i === PLAYED.length - 1 ? 52 : 42)} fill={i === PLAYED.length - 1 ? "url(#egg-light)" : "url(#shell-light)"} />
                </svg>
              )}
            </svg>
            <span className="date">
              <b>{WEEKDAY.format(dayOf(i))}</b> {dayOf(i).getUTCDate()}
            </span>
            <span className="what">
              <Sign of="freeze" />
              <span>{SAYS[is]}</span>
            </span>
            <input type="checkbox" defaultChecked={on} />
          </label>
        );
      })}
    </fieldset>
    <div className="wrap under-wire">
      <p className="tells" id="told" role="status">
        {tell(now)}
      </p>
      <div className="switches" id="switches" hidden>
        <label className="switch">
          <input type="checkbox" id="weekend" />
          <span>Take weekends off</span>
        </label>
        <button className="button" type="button" id="back">
          Reset
        </button>
      </div>
      <p className="legend" id="hint" hidden>
        Remove Tuesday 15 and the streak breaks. Then take weekends off, and it survives.
      </p>
    </div>
  </>
);

export const streaks: Show = {
  path: "/streaks",
  title: "Daily streaks with freezes and time zones | ScoreRoost",
  description: "Add daily or weekly streaks to your game or app. They follow each player's time zone, with streak freezes, days off and a webhook for reminders.",
  sky: "night",
  files: ["streaks.css", "streaks.js"],
  body: (
    <>
      <Opening
        title="Daily streaks that follow each player's time zone"
        lead="A streak shouldn't break because your server runs on UTC. Each player's day ends at their own midnight, a streak freeze can cover a missed day, and weekends can be days off."
        more={["/docs/streaks", "Set up a streak"]}
        beside={
          <div className="tally">
            <p>
              <b id="run">{now.run}</b> <span id="unit">days in a row</span>
            </p>
            <p className="ice" id="ice" data-left={now.freezes}>
              <Sign of="freeze" />
              <Sign of="freeze" /> <span>{left(now.freezes)}</span>
            </p>
          </div>
        }
      >
        <Fortnight />
      </Opening>

      <section className="part wrap zones" id="zones">
        <div className="top">
          <h2>Two players, two time zones, two different days</h2>
          <p>Two players finish a puzzle at the same second. In Lisbon it's Tuesday night, and in Tokyo it's already Wednesday morning. Each of them gets credit for their own day.</p>
        </div>
        {ZONES.map(({ city, offset }, i) => {
          const [turn, day] = [`${turnsAt(offset, 0)}%`, countsFor(at, offset, 0)];
          return (
            <div className="zone" key={city} data-offset={offset}>
              <h3>
                {nameOf(12 + i * 5)} <span>in {city}</span>
              </h3>
              <svg width="100%" height="100%" aria-hidden="true">
                <line className="wire-line" x1="0" x2="100%" y1="78%" y2="78%" />
                <svg className="turn" x={turn} overflow="visible">
                  <line y1="14%" y2="100%" />
                  <text x="-12" y="24%" textAnchor="end">
                    Tuesday
                  </text>
                  <text x="12" y="24%">
                    Wednesday
                  </text>
                </svg>
                <svg className="round" x={`${(100 * BEGIN) / LONG}%`} y="78%" overflow="visible">
                  <use href="#shell" />
                </svg>
              </svg>
              <p>
                <b>{clock(at, offset)}</b> <span>counts for {weekday(day)}</span>
              </p>
            </div>
          );
        })}
        <div className="moment" id="moment" hidden>
          <label htmlFor="when">Change the time</label>
          <input className="moon" id="when" type="range" min="0" max={LONG} step={STEP} defaultValue={BEGIN} aria-valuetext={`${clock(at)} UTC`} />
          <label className="switch">
            <input type="checkbox" id="owls" />
            <span>Start the day at 02:00, for night owls</span>
          </label>
        </div>
        <p className="legend">
          Send the player's UTC offset in minutes with each event. In a browser that's <code>-new Date().getTimezoneOffset()</code>. ScoreRoost doesn't store it, except for a streak with a warning: there it stores when the player's day ends, until the streak ends. A player who travels is fine as long as the next event has the new offset. Without one, days are counted in UTC. The docs go through <a href="/docs/streaks-time-zones">streaks and time zones, with the SQL</a>.
        </p>
        <p className="sr" id="heard" role="status" />
        <Sample what="What your server sends for the player in Tokyo">{`{ "player": "u_1001", "occurred_at": "2026-12-22T23:30:00Z",\n  **"utc_offset": 540**, "actions": [{ "name": "puzzle_done" }] }`}</Sample>
      </section>

      <section className="part wrap warned">
        <Sample what="The webhook you get">{JSON.stringify(WARNING, null, 2).replace('"streak.at_risk"', '**"streak.at_risk"**').replace(/\[\s+("u_1001"),\s+("u_1007")\s+\]/, "[$1, $2]")}</Sample>
        <div>
          <h2>Remind players before they lose their streak</h2>
          <p>
            Get a webhook before the player's day ends, up to 12 hours ahead. It lists the players who have a streak and haven't played yet today.
          </p>
          <p>
            Your server can send the reminder from that webhook, with the push or email service you already use. Or write the message once in ScoreRoost, and at the same time it goes to the player's <a href="/notifications">inbox</a>, and as a push to players who said yes to that. No push goes out during quiet hours, which start at {USUAL_PUSH.quiet.from} unless you change them. This reminder is due at 19:00, so it goes out in time.
          </p>
          <p>
            The webhook sends one warning per player for each day that needs an action. Freezes keep a streak alive on missed days, so someone who holds two can get up to three warnings after their last day. When the streak ends, the warnings stop, so you won't keep nagging someone who has left. The <a href="/docs/webhooks">webhook docs</a> cover the receiving side.
          </p>
        </div>
      </section>

      <section className="part wrap mended">
        <h2>Your outage shouldn't cost players their streak</h2>
        <div className="cases">
          <div>
            <p>Tell the API how long the streak was at the end of yesterday, and the player has it back. This one already played today, so 12 becomes 13. A repair never lowers their best streak.</p>
            <p>
              You can hand out freezes with the same call, up to your streak's limit. The docs show how to <a href="/docs/streaks#repair">repair a streak</a>.
            </p>
          </div>
          <div>
            <Sample what="POST /v1/players/u_1001/streaks">{JSON.stringify(REPAIR.body, null, 1).replace(/\s*\n\s*/g, " ").replace("12", "**12**")}</Sample>
            <Sample what="The response">{JSON.stringify(REPAIR.answer, null, 2).replace('"run": 13', '"run": **13**')}</Sample>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Streak settings for real life</h2>
            <p>A daily puzzle and a weekly workout need different rules, so most of a streak is up to you.</p>
          </div>
          <dl className="lines">
            {(
              [
                ["No signal on the train", "A puzzle solved on Monday counts for Monday, even if the event arrives on Wednesday. Events can be up to 7 days late."],
                ["Weekly streaks", "Count weeks instead of days, for a game people open on Sundays."],
                ["Freezes that players earn", <>Give one for every seven days of a streak, or as the reward for an <a href="/achievements">achievement</a>.</>],
                ["More than one streak", "An app can have up to five, each for its own action."],
                ["Streaks you already have", <><a href="/docs/reference#import-progress">Import them</a> with the current length, the best and the last day played, for up to 100 players in a request.</>],
                ["Showing it in your game", <>Read the streak from the API and draw it yourself, or <a href="/docs/embed#progress">embed the player's progress</a> as a ready-made page in an iframe.</>],
              ] as const
            ).map(([name, says]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{says}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="part wrap spelled">
        <h2>The whole streak is a few lines of JSON</h2>
        <div className="both-ways">
          <Sample what="In the body of POST /v1/setup">{`{ "check": true, "streaks": [{\n${Object.entries(RULE)
          .map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value, null, 1).replace(/\s*\n\s*/g, " ")}`)
          .join(",\n")}\n}] }`}</Sample>
          <div>
            <blockquote>
              <T>{streakInWords(s.streak.parse(RULE))}</T>
            </blockquote>
            <p>With <code>check: true</code> it's a dry run, and that text is the reply. Take it out to save the streak.</p>
          </div>
        </div>
      </section>

      <End title="Add a streak to your app" says="The JSON above is a complete streak. Save it in your copy, and a player's first event starts day one." next={["/achievements", "/daily-puzzles", "/currencies"]} />
    </>
  ),
};
