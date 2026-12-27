import { inWords } from "../../worker/app-object/board";
import { streakInWords } from "../../worker/app-object/setup";
import { CARD_DAYS } from "../../worker/end-dates";
import { settingsOf } from "../../worker/reference";
import { streak } from "../../worker/schemas";
import { nth } from "../demo";
import { T } from "../layout";
import { pretty } from "../pages";
import { inWords as runInWords } from "../streak";
import { outline } from "./eggs";
import { End, Marked, Opening, Sample, type Show } from "./frame";
import { DAYS, EXAMPLE, MIXED, STARS, TIMES, along, after, answerIn, cardSays, clock, leader, requestIn, streakOf } from "./puzzle";
import { ScoreCard } from "./scorecard";

/** The setup of this page. The test saves it, and the page shows what the dry run says. */
export const DAILY = { key: "daily", title: "Today's puzzle", mode: "first", order: "low", period: "day", shown: { as: "time", decimals: 1 } } as const;
export const WEEKLY = { key: "week", title: "This week", mode: "total", period: "week" } as const;
export const STREAK = { key: "days", title: "Days in a row", on: "puzzle_done", freezes: { start: 1, max: 2, earn_every: 7 } };
/** The same board for a puzzle that has a date. It opens when that day starts on the first islands, and closes when it ends on the last ones. */
export const DATED = { ...DAILY, opens_before: 840, closes_after: 720 } as const;

const now = after([EXAMPLE]);
const today = streakOf(true);
const joined = STARS.map(([, x, y]) => `${x},${y}`).join(" ");

/** The sky before anybody plays: the puzzle solved, and what the player gets for it. The script takes it apart. */
const Sky = () => (
  <div className="sky" id="sky">
    <svg className="bird" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={joined} vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="heaven" id="stars" role="group" aria-label="Eight stars with numbers" hidden>
      {MIXED.map((i) => (
        <button key={i} type="button" className={`star at${i}`} data-star={i} disabled>
          <i aria-hidden="true" />
          <span>{STARS[i]![0]}</span>
        </button>
      ))}
    </div>
    <div className="solved" id="solved">
      <p className="place">
        <b id="place">{nth(now.place)}</b> <span id="of">of {now.of} today</span>
      </p>
      <div className="days">
        <div className="lane" id="days">
          <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
            <line x1="0" x2="100%" y1="100%" y2="100%" />
            {today.days.map(({ is }, i) => (
              <svg key={i} x={`${(i + 0.5) * 12.5}%`} y="100%" overflow="visible">
                {is === "freeze" ? <line y1="-14" y2="0" /> : <use href={i === 7 ? "#blue" : "#shell"} />}
              </svg>
            ))}
          </svg>
        </div>
        <p className="names" aria-hidden="true">
          {DAYS.map((day, i) => (
            <span key={i}>
              {day}
              {i === 3 && <small>freeze</small>}
            </span>
          ))}
        </p>
      </div>
      <p id="run">{runInWords(today)}</p>
    </div>
    <div className="under">
      <p className="time" id="time">
        {clock(EXAMPLE)}
      </p>
      <p className="hint" id="hint">
        Tap the eight stars from the lowest number to the highest.
      </p>
      <button className="button" type="button" id="start" hidden>
        Start the puzzle
      </button>
    </div>
  </div>
);

const steps = TIMES.map((time, i) => ({ time, step: Math.round(along(time) * 60), i }));
const Today = () => (
  <div className="today" id="today">
    <div className="lane" id="wire">
      <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
        <line x1="-20%" x2="120%" y1="100%" y2="100%" />
        {steps.map(({ step, i }) => {
          const deep = steps.filter((other) => other.step === step && other.i < i).length;
          return (
            <svg key={i} x={`${((100 * step) / 60).toFixed(1)}%`} y="100%" overflow="visible">
              <use href="#shell" x={deep && (deep % 2 ? 6 : -6)} y={-6 * deep} opacity={deep ? 0.6 : 1} />
            </svg>
          );
        })}
        <svg x={`${(along(EXAMPLE) * 100).toFixed(1)}%`} y="100%" overflow="visible">
          <use href="#blue" />
        </svg>
      </svg>
      <p className="mine" id="mine">
        <b>You</b> <span>{clock(EXAMPLE)}, counted</span>
      </p>
      <p className="first">
        <b>{leader}</b> <span id="first">{clock(TIMES[0]!)}, 1st</span>
      </p>
    </div>
    <p className="legend wrap">Today's players, fastest on the right.</p>
  </div>
);

/** One part of the setup, and what the check says about it. */
const Piece = ({ name, code, says }: { name: string; code: object; says: string }) => (
  <div className="piece">
    <h3>{name}</h3>
    <pre>
      <Marked>{pretty(code)}</Marked>
    </pre>
    <blockquote>
      <T>{says}</T>
    </blockquote>
  </div>
);

/** One round on two clocks. x is minutes after 19:00 UTC, of twelve hours. */
const x = (minutes: number) => `${((100 * minutes) / 720).toFixed(2)}%`;
const Clock = ({ who, zone, ends, before, next }: { who: string; zone: string; ends: number; before: string; next: string }) => (
  <div className="clock">
    <h3>
      {who} <span>{zone}</span>
    </h3>
    <svg width="100%" height="116" overflow="visible" aria-hidden="true">
      <line className="wire" x1="0" x2="100%" y1="80" y2="80" />
      <line className="ends" x1={x(ends)} x2={x(ends)} y1="8" y2="96" />
      <text x={x(ends)} y="114" textAnchor="middle">
        00:00
      </text>
      <text className="day" x={x(ends)} dx="-14" y="28" textAnchor="end">
        {before}
      </text>
      <text className="day" x={x(ends)} dx="14" y="28">
        {next}
      </text>
      <svg x={x(390)} y="80" overflow="visible">
        <path d={outline(36)} fill="url(#egg-light)" />
      </svg>
    </svg>
  </div>
);

export const dailyPuzzles: Show = {
  path: "/daily-puzzles",
  title: "Leaderboard and streaks for a daily puzzle game | ScoreRoost",
  description: "Add a daily leaderboard, a weekly board and streaks to your puzzle or word game with one API call. Solve a puzzle here, then copy the setup.",
  sky: "night",
  files: ["daily-puzzles.css", "daily-puzzles.js"],
  body: (
    <>
      <Opening
        title={<>Add a leaderboard and streaks to your daily puzzle</>}
        lead="Send one event when a player finishes. Today's leaderboard, the weekly board and their streak all update, and the response tells you what to show them."
        more={["#call", "See the API call"]}
        beside={<Sky />}
      >
        <Today />
        <p className="sr" id="said" role="status" />
      </Opening>

      <section className="part wrap call" id="call">
        <div className="top">
          <h2>Send one event when the puzzle is solved</h2>
          <p>Your server checks the solution, then sends the time. The response has today's rank, the weekly rank and the streak, which is everything you need for the results screen.</p>
        </div>
        <div className="talks">
          <Sample what="Your server sends" id="sent">
            {requestIn([EXAMPLE])}
          </Sample>
          <Sample what="The response" id="read">
            {answerIn([EXAMPLE])}
          </Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>The whole setup is two boards and a streak</h2>
          <p>
            Send these to <code>POST /v1/setup</code> with <code>"check": true</code>. That's a dry run: nothing is saved, and you get a plain-English description of each part.
          </p>
        </div>
        <div className="pieces">
          <Piece name="Today" code={DAILY} says={inWords(settingsOf(DAILY))} />
          <Piece name="The week" code={WEEKLY} says={inWords(settingsOf(WEEKLY))} />
          <Piece name="The streak" code={STREAK} says={streakInWords(streak.parse(STREAK))} />
        </div>
        <p className="after">
          The weekly board adds up every score you send, so send points for the first try only. In this example, a solve is worth 100 points, minus one per second, with a minimum of 10. Want something smaller to start from? Take the <a href="/docs/templates#daily-puzzle">daily puzzle template</a>, with one board and a streak.
        </p>
        <p className="after">
          Is your puzzle already out? You can import <a href="/docs/reference#import">old scores</a> and <a href="/docs/reference#import-progress">the streaks your players have now</a>, so nobody starts again from zero.
        </p>
      </section>

      <section className="part midnight">
        <div className="wrap">
          <div className="head">
            <h2>What happens at midnight in other time zones</h2>
            <p>Daily boards reset at midnight UTC. Streaks can follow each player's own midnight if you send <code>utc_offset</code> with the event. So a puzzle solved in New York at 8:30 pm on Tuesday counts for Tuesday's streak, and for Wednesday's board.</p>
          </div>
          <div className="clocks">
            <Clock who="The board" zone="UTC" ends={300} before="Tuesday's board" next="Wednesday's board" />
            <Clock who="The streak" zone="New York" ends={600} before="Tuesday" next="Wednesday" />
          </div>
          <div className="cases">
            <div>
              <h3>One board per puzzle, worldwide</h3>
              <p>
                Open each board 14 hours early, close it 12 hours late, and send the puzzle's date as <code>period</code>. Everyone who plays Tuesday's puzzle is then on Tuesday's board, from Auckland to Honolulu.
              </p>
              <pre>
                <Marked>{`"opens_before": **840**, "closes_after": **720**\n\n{ "board": "daily", "period": **"2026-12-22"**, "score": 94 }`}</Marked>
              </pre>
            </div>
            <div>
              <h3>Late results still count for the right day</h3>
              <p>Say a player finishes on the subway, and the result reaches you an hour later. Send it with the time they played. For up to 7 days, it still counts for that day and fills the gap in <a href="/streaks">their streak</a>.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="part wrap share">
        <ScoreCard size="tall" said={cardSays(now)} className="card" id="card" role="img" aria-label={`A score card: ${nth(now.place)} of ${now.of} on Today's puzzle, ${clock(now.time)}`} />
        <div>
          <h2>A score card to share in the group chat</h2>
          <p>
            One call creates a page with the player's rank and time, under a made-up name like Swift Oriole 96. They can save it as a wide, square or tall image and post it anywhere.
          </p>
          <Sample what="Your server asks for a card">{`POST /v1/cards\n\n{ "player": "a91f", "board": "daily" }`}</Sample>
          <p>
            A card never changes, even after the day ends. Its page stays up for {CARD_DAYS} days, or until you delete the player. See <a href="/docs/reference#make-card">the score card call</a>.
          </p>
        </div>
      </section>

      <End title="Put a leaderboard in your puzzle" says="The setup on this page is all you need. Save it once, then send one event per solve. A new board starts every day by itself." next={["/streaks", "/leaderboards", "/embeds"]} />
    </>
  ),
};
