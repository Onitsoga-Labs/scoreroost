import { Fragment } from "react";
import { currencyInWords, ruleInWords } from "../../worker/app-object/setup";
import { LIMITS } from "../../worker/reference";
import * as s from "../../worker/schemas";
import { T } from "../layout";
import { pretty } from "../pages";
import { End, Line, Opening, Sample, type Show } from "./frame";
import { DAYS, HUNDRED, LEVELS, LIMITED, MESSAGES, PLAYERS, POINTS, REPLAY, SETUPS, TRIAL, TRIALS, WARNINGS, WEEK, type Which } from "./month";
import { at, height, line, since } from "./wires";

const count = (n: number) => n.toLocaleString("en-US");
const PLAYS = ["One puzzle, about three days out of ten", "Three puzzles, every day", "Forty puzzles, every day"];
const NAMES: Record<Which, string> = { first: "First draft", second: "Daily cap, easier levels" };
/** The lines of a setup that the two drafts do not share. */
const CODE: Record<Which, string> = {
  first: `"levels": **{ "steps": [100, 300, 600, 1000] }**\n"earn": [{\n  "on": "puzzle_done", "each": 10\n}]`,
  second: `"levels": **{ "first": 40**, **"growth": 25 }**\n"earn": [{\n  "on": "puzzle_done", "each": 10, **"day_cap": 50**\n}]`,
};
/** The currency of a setup on few lines. */
const currency = (setup: { currencies: object[] }, more = "") => {
  const { key, title, levels, earn } = setup.currencies[0] as { key: string; title: string; levels: object; earn: object[] };
  return `"currencies": [{\n    "key": ${pretty(key)}, "title": ${pretty(title)},\n    "levels": ${pretty(levels)},\n    "earn": ${pretty(earn)}\n  }]${more}`;
};
const ASKED = `{
  "days": ${DAYS},
  "players": [
${PLAYERS.map(({ name, plays, actions }) => `    { "name": "${name}", "plays": ${plays},\n      "actions": ${pretty(actions)} }`).join(",\n")}
  ],
  "setup": { ${currency(SETUPS.second, " }")}
}`;
const words = (setup: { currencies: object[] }) => currencyInWords(s.currency.parse(setup.currencies[0])).split(/(?<=\.) (?=[A-Z])/);
const [BEFORE, AFTER] = [words(SETUPS.first), words(SETUPS.second)];

/** The day by which each kind has its last new level: the earliest of the three. */
const NEWEST = Math.min(...LEVELS.second.map((levels) => levels.indexOf(levels.at(-1)!) + 1));
/** The day on which the casual player reaches level 2. */
const SECOND = LEVELS.second[0]!.indexOf(2) + 1;

const Kind = ({ i }: { i: number }) => {
  const { name } = PLAYERS[i]!;
  const levels = LEVELS.first[i]!;
  const path = line(levels);
  return (
    <div className="kind" data-kind={i}>
      <div className="who">
        <h2>{name}</h2>
        <p>{PLAYS[i]}</p>
      </div>
      <svg className="plot" aria-hidden="true">
        {[path, path].map((d, lit) => (
          <svg key={lit} className={lit ? "past" : "ahead"} viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%">
            <path d={d} />
          </svg>
        ))}
        <use href={i ? "#shell" : "#blue"} x={`${at(DAYS)}%`} y={`${height(levels.at(-1)!)}%`} />
      </svg>
      <p className="now">
        <b>Level {levels.at(-1)}</b>
        <span>{count(POINTS.first[i]!.at(-1)!)} points</span>
        <small>{since(levels, DAYS, true)}</small>
      </p>
    </div>
  );
};

const Drafts = ({ which }: { which: Which }) => (
  <div className="draft" data-draft={which} hidden={which !== "first"}>
    <Sample what={`${NAMES[which]}: the lines that differ`}>{CODE[which]}</Sample>
    <figure className="sample">
      <figcaption>Warnings from the simulator</figcaption>
      {WARNINGS[which].length ? (
        <ul>
          {WARNINGS[which].map((one) => (
            <li key={one}>
              <T>{one}</T>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <pre>
            <Line>{'"warnings": []'}</Line>
          </pre>
          <p>No warnings. The cap keeps <code>nonstop</code> from running away, and the easier levels give <code>casual</code> a first level-up on day {SECOND}. All three are still leveling up on day {NEWEST}.</p>
        </>
      )}
    </figure>
  </div>
);

const TOLD: Record<string, string> = {
  today: "The daily board closes, and your server gets the top 10.",
  "puzzle-days": "The player has three hours left to keep the streak.",
  week: "The weekly board closes too.",
};

export const simulator: Show = {
  path: "/simulator",
  title: "Game economy simulator for XP and coins | ScoreRoost",
  description: "Simulate up to 90 days of XP, coins and levels before launch. See which players get stuck, who levels up too fast and what a daily cap changes.",
  sky: "deep",
  files: ["simulator.css", "simulator.js"],
  body: (
    <>
      <Opening title="Test your game economy before your players do" lead="Tell the simulator how often people play and what they do. It plays the month day by day with your XP, coins and levels, then warns you when someone never levels up or runs out of levels on day 3." more={["#ask", "See the request"]}>
        <div className="wrap month" id="month">
          <div className="top-row">
            <p>Three kinds of players over one month. The higher the line, the higher their level. Pick a setup, then drag through the days.</p>
            <div className="pick" id="pick" role="group" aria-label="Setup to simulate" hidden>
              {(Object.keys(NAMES) as Which[]).map((which) => (
                <button key={which} type="button" data-setup={which} aria-pressed={which === "first"}>
                  {NAMES[which]}
                </button>
              ))}
            </div>
          </div>
          <div className="kinds" id="kinds">
            {PLAYERS.map(({ name }, i) => (
              <Kind key={name} i={i} />
            ))}
            <i className="thread" id="thread" aria-hidden="true" />
          </div>
          <div className="scrub">
            <p className="day">
              Day <b id="day">{DAYS}</b> of {DAYS}
            </p>
            <input id="scrub" type="range" min="1" max={DAYS} defaultValue={DAYS} aria-label="Day of the month" hidden />
            <button className="button" type="button" id="again" hidden>
              Play the month
            </button>
          </div>
          <p className="sr" id="said" role="status" />
          <Drafts which="first" />
          <Drafts which="second" />
          <details className="numbers">
            <summary>See the levels as a table</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Setup and player</th>
                  {[1, 5, 10, 15, 20, 25, 30].map((day) => (
                    <th key={day} scope="col">
                      Day {day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(Object.keys(NAMES) as Which[]).flatMap((which) =>
                  PLAYERS.map(({ name }, i) => (
                    <tr key={which + name}>
                      <th scope="row">
                        {NAMES[which]}, {name}
                      </th>
                      {[1, 5, 10, 15, 20, 25, 30].map((day) => (
                        <td key={day}>{LEVELS[which][i]![day - 1]}</td>
                      ))}
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </details>
        </div>
      </Opening>

      <section className="part wrap" id="ask">
        <div className="split">
          <div>
            <h2>Describe your players in JSON</h2>
            <p>
              Say how often each kind of player shows up and what they do when they play. One request can cover up to five kinds of players, 90 days and {count(LIMITS.simulatedActions)} actions.
            </p>
            <p>There's no randomness, so the same request always gives the same result. It runs in your test app, which has your setup but none of your players, and it saves nothing.</p>
            <p>
              It covers currencies, levels, streaks, achievements and rules. Leaderboards and timers aren't included, and the result is only as good as your guess about how people play. The <a href="/docs/simulator">simulator docs</a> list every field.
            </p>
          </div>
          <div>
            <Sample what="POST /v1/simulate, with the daily cap and easier levels">{ASKED}</Sample>
            <Sample what="From the response: nonstop on the last day">{{ day: DAYS, balances: { xp: POINTS.second[2]!.at(-1) }, levels: { xp: LEVELS.second[2]!.at(-1) }, goals: 0, streak: {} }}</Sample>
          </div>
        </div>
      </section>

      <section className="part wrap jump">
        <h2>Fast-forward a week and get every webhook</h2>
        <div className="jumped">
          <div>
            <p>Your test app has its own clock. Move it forward by up to 400 days in total, and every deadline in between fires in order.</p>
            <Sample what="POST /v1/clock">{WEEK}</Sample>
            <p>
              You find out today what your server would get next Tuesday night. When you're done, one call deletes the test players and resets the clock. The <a href="/docs/test-app">test app docs</a> have both calls.
            </p>
          </div>
          <ol className="week">
            <li>
              <time>Monday 18:00</time>
              <b>You send one round</b>
              <p>Then you move the clock forward by seven days.</p>
            </li>
            {MESSAGES.map(([when, type, key]) => (
              <li key={when} className={key === "week" ? "long" : undefined}>
                <time>{when}</time>
                <b>
                  <code>{type}</code>
                </b>
                <p>{TOLD[key]}</p>
              </li>
            ))}
            <li>
              <time>Monday 18:00</time>
              <b>The clock stops here</b>
              <p>All three went to the webhook you added to the test app.</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="part wrap replay">
        <div className="head">
          <h2>Replay real events with your new rules</h2>
          <p>
            If your game is already live, ScoreRoost can take up to 100 of your latest events from the past seven days and run them through both setups: the one you have now and your draft. Everyone starts from zero, and nothing is saved.
          </p>
        </div>
        <dl className="paid">
          <div>
            <dt>Current setup</dt>
            <dd>
              <i aria-hidden="true" />
              {count(REPLAY.now.points[0]!.amount)} points
            </dd>
          </div>
          <div>
            <dt>With a 50-point daily cap</dt>
            <dd>
              <i aria-hidden="true" />
              {count(REPLAY.then.points[0]!.amount)} points
            </dd>
          </div>
        </dl>
        <p className="after">In this example, three players solved {REPLAY.events} puzzles in one evening, and one of them solved {Math.max(...HUNDRED)}.</p>
        <Sample what="POST /v1/setup">{`{\n  "check": true, "replay": true,\n  ${currency(LIMITED)}\n}`}</Sample>
      </section>

      <section className="part wrap">
        <div className="split trial">
          <div>
            <Sample what="A rule on trial">{{ rules: [TRIAL] }}</Sample>
            <Sample what="GET /v1/trials, after the same evening">{TRIALS}</Sample>
          </div>
          <div>
            <h2>Try a new rule on live events without paying out</h2>
            <blockquote>
              <T>{ruleInWords(s.customRule.parse(TRIAL))}</T>
            </blockquote>
            <p>
              Your players won't notice. When the count looks right, save the rule again with <code>trial</code> set to false. Here's <a href="/docs/rules#trial">how a rule on trial works</a>. To compare two values with real players, run <a href="/live-ops">an A/B test</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Get the levels right before launch</h2>
          <p>
            Once players have XP, you can't change that level curve. So do a dry run first: send your setup with <code>"check": true</code>, and the response describes what it will do. This is what it says about both setups from the top of the page.
          </p>
        </div>
        <div className="cases drafts">
          {[BEFORE, AFTER].map((said, i) => (
            <div key={i}>
              <h3>{NAMES[i ? "second" : "first"]}</h3>
              <p>
                {said.map((one) => {
                  const same = (i ? BEFORE : AFTER).includes(one);
                  return (
                    <Fragment key={one}>
                      {same ? <T>{one}</T> : <mark><T>{one}</T></mark>}{" "}
                    </Fragment>
                  );
                })}
              </p>
            </div>
          ))}
        </div>
      </section>

      <End title="Fix your economy before launch day" says="The simulator and the test app come with ScoreRoost, so you can run your first month before anyone plays." next={["/currencies", "/agents", "/streaks"]} />
    </>
  ),
};
