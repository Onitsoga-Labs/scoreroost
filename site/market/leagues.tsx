import { leagueInWords } from "../../worker/app-object/setup";
import { league as schema } from "../../worker/schemas";
import { T } from "../layout";
import { End, Opening, Sample, type Show } from "./frame";
import { BEGIN, LEAGUE, MOST_WINS, MOVED, TEAM, TIERS, counts, group, saysOf } from "./league-night";

const all = group(BEGIN);
const moving = counts(all);
const says = saysOf(BEGIN, false);
const at = (i: number) => `${((100 * (i + 0.5)) / all.length).toFixed(2)}%`;
const mine = all.findIndex(({ who }) => who < 0);

/** One wire as it stands without the script. */
const Wire = ({ eggs = false }: { eggs?: boolean }) => (
  <svg className="still" width="100%" height="100%" overflow="visible" aria-hidden="true">
    <line x1="0" x2="100%" y1="100%" y2="100%" />
    {eggs && (
      <>
        {all.map(({ who }, i) => who >= 0 && <use key={i} href="#shell" x={at(i)} y="100%" />)}
        <use href="#blue" x={at(mine)} y="100%" />
      </>
    )}
  </svg>
);

const WEEK: [when: string, title: string, says: string][] = [
  ["Monday, 00:00 UTC", "A new week starts", "Scores are back at zero for everyone."],
  ["Their first win", "They join a group", "They're placed with other players from their tier who are playing that week."],
  ["Until Sunday night", "Wins add up", "Want some wins to count for more? Send an amount with the action, such as 25."],
  ["Next week's first win", "They move up, down or stay", "Where they finished last week decides. If they change tier, your server gets a webhook at that first win."],
];

const EDGES: [title: string, says: string][] = [
  ["Two players share fifth place", "Both go up. Tied players always move together."],
  ["The last six all have one win", "They all stay. Only five can go down, and if one player with that score is safe, all of them are."],
  ["Only nine people play this week", "Three go up and three go down. In a group of fewer than 15, up to a third moves each way."],
  ["A player goes on vacation", "They keep their tier. Their last finish still counts when they get their first win back, for up to five weeks."],
];

export const leagues: Show = {
  path: "/leagues",
  title: "Weekly leagues with promotion and relegation | ScoreRoost",
  description: "Add weekly leagues to your game: groups of up to 50, tiers with promotion and relegation, and team scores. Your server sends one event per win.",
  sky: "dusk",
  files: ["leagues.css", "leagues.js"],
  body: (
    <>
      <Opening
        title="Give every player a weekly league they can win"
        lead="First place out of 30,000 is out of reach. Fifth out of 30 isn't. ScoreRoost puts players in small groups, moves the best up a tier and resets the scores every Monday."
        more={["/docs/leagues", "Weekly league docs"]}
        beside={
          <div className="perch-of up">
            <div className="lane" data-lane="up">
              <Wire />
            </div>
            <p className="tier" id="tier-up">
              {TIERS[BEGIN.tier]}
            </p>
          </div>
        }
      >
        <div className="perch-of mid wrap">
          <div className="lane" data-lane="mid">
            <Wire eggs />
          </div>
          <div className="ends">
            <p id="goes-down">{moving.down} go down</p>
            <p className="tier" id="tier-mid">
              {TIERS[BEGIN.tier - 1]}
            </p>
            <p id="goes-up">{moving.up} go up</p>
          </div>
        </div>
        <div className="below wrap">
          <div className="perch-of down">
            <div className="lane" data-lane="down">
              <Wire />
            </div>
            <p className="tier" id="tier-down">
              {TIERS[BEGIN.tier - 2]}
            </p>
          </div>
          <div className="you">
            <p className="says">
              <b id="big">{says.big}</b> <span id="small">{says.small}</span>
            </p>
            <div className="set" hidden>
              <div>
                <label htmlFor="wins">Your wins this week</label> <output htmlFor="wins" aria-live="off">{BEGIN.score}</output>
                <input className="perch" id="wins" type="range" min="1" max={MOST_WINS} defaultValue={BEGIN.score} />
              </div>
              <div className="peg">
                <label htmlFor="size">Players in the group</label> <output htmlFor="size" aria-live="off">{BEGIN.size}</output>
                <input id="size" type="range" min="3" max="30" defaultValue={BEGIN.size} />
              </div>
              <p>
                <button className="button" type="button" id="end">
                  End the week
                </button>
              </p>
            </div>
            <p className="note">You're the blue one. Add wins to move right, then end the week and see who changes tier.</p>
            <p className="sr" id="said" role="status" />
          </div>
        </div>
      </Opening>

      <section className="part wrap">
        <div className="head">
          <h2>Send the wins, and ScoreRoost runs the league</h2>
          <p>
            Your server sends <code>match_won</code>, <code>lesson_done</code> or whatever counts in your game. Groups, ranks and tiers are worked out from that, so there's no weekly job for you to run.
          </p>
        </div>
        <ol className="week">
          {WEEK.map(([when, title, says]) => (
            <li key={title}>
              <span>{when}</span>
              <h3>{title}</h3>
              <p>{says}</p>
            </li>
          ))}
        </ol>
        <div className="hears">
          <p>
            Your server gets this webhook when a player changes tier. Use it to put a “Welcome to Gold” in <a href="/notifications">the player's inbox</a> or hand out a reward. Webhooks are signed and retried, and <a href="/docs/webhooks">the docs show how to receive them</a>.
          </p>
          <Sample what="The webhook league.moved, on Tuesday evening">
            {`{\n  "type": "${MOVED.type}",\n  "created_at": "${MOVED.created_at}",\n  "data": {\n    "league": "weekly", "title": "Weekly league",\n    "player": "${MOVED.data.player}", "from": **${MOVED.data.from}**, "to": **${MOVED.data.to}**\n  }\n}`}
          </Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Ties, small groups and time off</h2>
            <p>Players will ask about the line between fifth and sixth. Here's what to tell them with the default settings. You can change how many are in a group, and how many move up or down.</p>
          </div>
          <dl className="edges">
            {EDGES.map(([title, says]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{says}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="part wrap named">
        <h2>Name your tiers, up to ten of them</h2>
        <ol className="names" aria-label="Five tiers, the highest first">
          {TIERS.toReversed().map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ol>
        <div className="asked">
          <Sample what="In the body of POST /v1/setup">{`{\n  "leagues": [{\n    "key": "weekly",\n    "title": "Weekly league",\n    "on": "match_won",\n    "tiers": [\n      ${TIERS.slice(0, 3).map((tier) => `**"${tier}"**`).join(", ")},\n      ${TIERS.slice(3).map((tier) => `**"${tier}"**`).join(", ")}\n    ]\n  }]\n}`}</Sample>
          <figure className="sample">
            <figcaption>A dry run with "check": true saves nothing and tells you what the setup will do</figcaption>
            <blockquote>
              <T>{leagueInWords(schema.parse(LEAGUE))}</T>
            </blockquote>
          </figure>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Show players their group</h2>
          <p>
            <a href="/docs/leagues#read">One call returns the group</a>: everyone's rank and score, when the week ends, and how many go up or down. Set the league to public, and a web page can read it with a <a href="/docs/player-tokens">player token</a>.
          </p>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Team leaderboards for guilds and clans</h2>
          <p>
            A team can have up to 100 members. Its score is everyone's points added up, or the best single score. Your server decides who's on it. <a href="/docs/teams">Teams and guilds</a> have their own guide.
          </p>
        </div>
        <table className="team">
          <thead>
            <tr>
              <th scope="col">What happens</th>
              <th scope="col">Points from each member</th>
              <th scope="col">Team score</th>
            </tr>
          </thead>
          <tbody>
            {TEAM.map(({ does, parts, has }, row) => (
              <tr key={does}>
                <th scope="row">{does}</th>
                <td>
                  {parts.map((part, i) => (
                    <span key={i} className={row === 3 && i === 3 ? "new" : undefined}>
                      {part}
                    </span>
                  ))}
                </td>
                <td>{has}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="after">When someone leaves, the points they earned stay with the team. Teams can work on a <a href="/achievements">shared quest</a> too, and a new member gets the reward only if they add something before it's done. For a contest on one evening, run a <a href="/tournaments">tournament</a>. It's for single players, not teams.</p>
      </section>

      <End title="Put a weekly league in your game" says="Name your tiers and send the first win. The groups fill up as people play." next={["/learning-apps", "/streaks", "/simulator"]} />
    </>
  ),
};
