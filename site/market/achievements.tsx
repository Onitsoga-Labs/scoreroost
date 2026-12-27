import { goalInWords } from "../../worker/app-object/setup";
import { ICONS } from "../../worker/icons";
import { DAILY_DRAW } from "../../worker/numbers";
import { ALL_CALLS } from "../../worker/reference";
import * as s from "../../worker/schemas";
import { Sign, T } from "../layout";
import { ART, Badge, Drawing } from "./art";
import { Egg, outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { BADGES, LADDERS, START, goalOf, standing } from "./ribbons";
import { RULE } from "./streaks";
import { DAYS, PUZZLES, QUESTS, weekOf } from "./week";

const [mine] = BADGES;
const now = standing(START.levels, START.count);
const LEVELS = Object.keys(LADDERS).map(Number);
const flat = (value: unknown) => JSON.stringify(value, null, 1).replace(/\s*\n\s*/g, " ").replaceAll("[ ", "[").replaceAll(" ]", "]");

const Shelf = () => (
  <>
    <fieldset className="hung" id="hung" disabled>
      <legend className="sr">Pick a badge</legend>
      {BADGES.map((one, i) => (
        <label key={one.icon}>
          <input type="radio" name="badge" value={i} defaultChecked={!i} />
          <Badge of={one.icon} />
          <b>{one.title}</b>
        </label>
      ))}
    </fieldset>
    <div className="wrap bench">
      <div className="prize" id="prize">
        <Badge of={mine.icon} level={now.level} levels={START.levels} />
      </div>
      <div>
        <h2 id="named">{mine.title}</h2>
        <p className="standing">
          <span>
            <b id="count">{now.count}</b> of <span id="of">{now.of}</span> <span id="many">{mine.many}</span>
          </span>
          <span>
            Level <b id="level">{now.level}</b> of <span id="levels">{START.levels}</span>
          </span>
          <span>
            <b id="coins">{now.coins}</b> coins
          </span>
        </p>
        <div className="pegs" id="pegs">
          {LEVELS.map((levels) => {
            const ladder = LADDERS[levels]!;
            const last = ladder.at(-1)!;
            return (
              <svg key={levels} data-levels={levels} width="100%" height="100%" aria-hidden="true" {...(levels !== START.levels && { hidden: true })}>
                {ladder.map((at, i) => (
                  <svg key={at} className={i < now.level && levels === START.levels ? "post reached" : "post"} x={`${(100 * at) / last}%`} overflow="visible">
                    <line y1="16%" y2="96%" />
                    <text x="-8" y="26%" textAnchor="end">
                      Level {i + 1}
                    </text>
                  </svg>
                ))}
                {levels === START.levels && (
                  <g className="still">
                    <line x1="0" x2="100%" y1="82%" y2="82%" />
                    {Array.from({ length: now.count }, (_, i) => (
                      <svg key={i} x={`${(100 * (i + 0.5)) / last}%`} y="82%" overflow="visible">
                        <path d={outline(38)} fill={i < ladder[now.level - 1]! ? "url(#egg-light)" : "url(#shell-light)"} />
                      </svg>
                    ))}
                  </g>
                )}
              </svg>
            );
          })}
        </div>
        <div className="press" id="press" hidden>
          <button className="button" type="button" id="act">
            {mine.press}
          </button>
          <fieldset className="ladder">
            <legend>Levels</legend>
            {LEVELS.map((levels) => (
              <label key={levels}>
                <input type="radio" name="levels" value={levels} defaultChecked={levels === START.levels} />
                <span>{levels}</span>
              </label>
            ))}
          </fieldset>
        </div>
        {LEVELS.map((levels) => (
          <p key={levels} className="reads" data-reads={levels} {...(levels !== START.levels && { hidden: true })}>
            <T>{goalInWords(s.goal.parse(goalOf(mine, levels)))}</T>
          </p>
        ))}
        <p className="tiny">Send an achievement with <code>check: true</code> and the API explains it back to you like this, without saving it. In the API, achievements and quests are called goals.</p>
        <p className="sr" id="said" role="status" />
      </div>
    </div>
  </>
);

const WALL = [
  { of: "book-open", title: "Bookworm", level: 1, says: "41 players have it" },
  { of: "footprints", title: "Wanderer", level: 1, says: "18 players have it" },
  { of: "star", title: "Night shift", level: 0, says: "4 of 10 so far" },
] as const;
const Wall = ({ secret }: { secret?: boolean }) => (
  <ul className="wall">
    {[...WALL, ...(secret ? [{ of: "moon-stars", title: "Under a full moon", level: 1, says: "2 players have it" } as const] : [])].map(({ of, title, level, says }) => (
      <li key={title}>
        <Badge of={of} level={level} />
        <b>{title}</b>
        <span>{says}</span>
      </li>
    ))}
  </ul>
);

const week = weekOf(PUZZLES);
const Nest = ({ blue, empty }: { blue?: boolean; empty?: boolean }) =>
  empty ? (
    <svg className="egg none" viewBox="-14 -37 28 38" aria-hidden="true">
      <path d={outline(34)} />
    </svg>
  ) : (
    <Egg blue={blue} />
  );

/** Forty places in five rows. Filled from the bottom. */
const HEAP = [10, 9, 8, 7, 6].flatMap((wide, row) => Array.from({ length: wide }, (_, i) => ({ x: (i - (wide - 1) / 2) * 20, y: -row * 17 })));
const FULL = 28;

export const PAID = {
  key: "boss-hunter",
  title: "Boss hunter",
  icon: "skull",
  steps: [{ on: "boss_beaten", count: 25 }],
  levels: [1, 10, 25],
  gives: [{ currency: "coins", amount: 50 }],
  freeze: "puzzle-days",
} as const;
const READ = (ALL_CALLS.find(({ id }) => id === "get-progress")!.example as unknown as { answer: { goals: object[] } }).answer.goals[0]!;

export const achievements: Show = {
  path: "/achievements",
  title: "Achievements, badges and quests API | ScoreRoost",
  description: "Add badges with levels, secret achievements and daily quests to your game. Define each one once, and ScoreRoost counts progress and pays the reward.",
  sky: "moss",
  files: ["achievements.css", "achievements.js"],
  body: (
    <>
      <Opening title="Achievements and quests that track themselves" lead="Pick something players do, like solving a puzzle, and how often they have to do it. Your server sends an event each time, and ScoreRoost counts the progress and pays the reward." more={["/docs/goals", "Set up an achievement"]}>
        <Shelf />
      </Opening>

      <section className="part wrap">
        <div className="top">
          <h2>Secret achievements stay secret</h2>
          <p>Players only see a secret achievement once they have it. Your server does see it, marked as secret. Achievements also come with the number of players who have them, so your game can show off the rare ones.</p>
        </div>
        <div className="walls">
          <h3>What a player sees on Monday</h3>
          <Wall />
          <h3>After one very late night</h3>
          <Wall secret />
        </div>
      </section>

      <section className="part wrap weekly">
        <h2>Daily quests that reset on their own</h2>
        <p>A quest can reset every day, week or month, or unlock only after an achievement is done. Here's one player's week.</p>
        <div className="week">
          <div className="days">
            <h3>Puzzles solved</h3>
            <ol>
              {DAYS.map((day, i) => (
                <li key={day}>
                  <span>{day}</span> <b>{PUZZLES[i]}</b>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>
              {QUESTS[0].title} <span>Resets every day</span>
            </h3>
            <ol>
              {week.map(({ day }, i) => (
                <li key={i} className="three">
                  <span className="sr">
                    {DAYS[i]}: {day} of 3
                  </span>
                  {[0, 1, 2].map((egg) => (
                    <Nest key={egg} blue={day === 3} empty={egg >= day} />
                  ))}
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>
              {QUESTS[1].title} <span>Resets every Monday</span>
            </h3>
            <ol>
              {week.map(({ week }, i) => (
                <li key={i} className={week === 15 ? "full" : undefined}>
                  <span className="sr">{DAYS[i]}:</span> <b>{week}</b>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>
              {QUESTS[3].title} <span>Unlocks after ten puzzles, then needs five more</span>
            </h3>
            <ol>
              {week.map(({ room }, i) => (
                <li key={i} className={room === 5 ? "full" : undefined}>
                  <span className="sr">{DAYS[i]}:</span>{" "}
                  {room === null ? (
                    <>
                      <Sign of="locked" />
                      <span className="sr">locked</span>
                    </>
                  ) : (
                    <b>{room}</b>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>
        <p className="tiny">Blue means the quest is done. Quests reset in UTC. A late puzzle still counts for its own day or week, as long as the player hasn't started the next one.</p>
        <p className="own-list">
          Want different quests each day? Write a list, and every player gets the same {DAILY_DRAW.usual} from it, or another number you choose. They change at midnight UTC, and your game can show a countdown. See <a href="/docs/goals">how the daily draw works</a>.
        </p>
      </section>

      <section className="part wrap together">
        <svg className="heap" viewBox="-106 -92 212 96" role="img" aria-label="28 of 40 puzzles solved">
          {HEAP.map(({ x, y }, i) => (i < FULL ? i !== 24 && <use key={i} href="#shell" x={x} y={y} /> : <path key={i} d={outline(20)} transform={`translate(${x} ${y})`} />)).reverse()}
          <g transform={`translate(${HEAP[24]!.x} ${HEAP[24]!.y}) scale(0.64)`}>
            <use href="#blue" />
          </g>
        </svg>
        <div>
          <h2>Community goals everyone works toward</h2>
          <p>Give all your players one shared count, or give each <a href="/docs/teams">team</a> its own. This one needs 40 puzzles, and players have solved 28 so far.</p>
          <p>The player who finishes it gets the reward right away. Everyone else who helped gets it with their next action. You get a <code>goal.done</code> webhook when it's complete.</p>
          <Sample what="A shared achievement in the goals of POST /v1/setup">{`{ "key": "heap", "title": "Forty together",\n  "steps": [{ "on": "puzzle_done", "count": 40 }],\n  **"for": "everyone"**,\n  "gives": [{ "currency": "coins", "amount": 50 }] }`}</Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Reward every level</h2>
            <p>Give coins, XP, an <a href="/items">item</a> or a <a href="/streaks">streak freeze</a> at each level, up to ten levels. If a request times out and your server sends the event again, the player still gets one reward.</p>
            <p>The response to an event lists the levels it finished, so your game can show the badge right away.</p>
            <p>
              Need to award one yourself, say to a beta tester? Your server can <a href="/docs/goals#by-hand">give an achievement by hand</a>, with the same reward. For players who made progress before you had ScoreRoost, <a href="/docs/reference#import-progress">import their counts</a>. Importing pays no rewards.
            </p>
          </div>
          <div>
            <Sample what="In the goals of POST /v1/setup">{`{\n${Object.entries(PAID)
              .map(([key, value]) => `  ${/gives|freeze/.test(key) ? `**${JSON.stringify(key)}**` : JSON.stringify(key)}: ${flat(value)}`)
              .join(",\n")}\n}`}</Sample>
            <blockquote>
              <T>{goalInWords(s.goal.parse(PAID), [s.streak.parse(RULE)])}</T>
            </blockquote>
          </div>
        </div>
      </section>

      <section className="part wrap drawn-by">
        <div className="drawings" aria-hidden="true">
          {ART.map((name) => (
            <Drawing key={name} of={name} />
          ))}
        </div>
        <div className="cases">
          <div>
            <h2>One request returns every badge and its progress</h2>
            <p>
              A player's progress comes with the title, description, icon and banner of each achievement. Change an icon later, and your game gets the new one the next time it loads progress.
            </p>
            <p>
              Pick from {ICONS.length} built-in icons or upload your own. The docs show <a href="/docs/looks">every icon</a>.
            </p>
          </div>
          <Sample what="One achievement in GET /v1/players/u_1001/progress">{READ}</Sample>
        </div>
      </section>

      <End title="Add your first achievement" says={<>It takes a few lines of JSON, or a form in the dashboard. Or <a href="/agents">let your coding agent do it over MCP</a>.</>} next={["/currencies", "/streaks", "/learning-apps"]} />
    </>
  ),
};
