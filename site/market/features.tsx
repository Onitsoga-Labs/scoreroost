import { EXPERIMENTS, ROOMS } from "../../worker/numbers";
import { LIMITS } from "../../worker/reference";
import { Sign } from "../layout";
import { GROUPS, most } from "./all-features";
import { Untested } from "./control";
import { End, Opening, type Show } from "./frame";

const all = GROUPS.reduce((sum, [, , , , ones]) => sum + ones.length, 0);

export const everything: Show = {
  path: "/features",
  title: "Gamification API: the full feature list | ScoreRoost",
  description: `All ${all} features on one page: leaderboards, achievements, streaks, currencies, items, tournaments, messages, live ops and an MCP server.`,
  sky: "dusk",
  files: ["features.css"],
  body: (
    <>
      <Opening title="Everything you can build with ScoreRoost" lead="Start with one leaderboard, and add achievements, streaks, items or multiplayer when your game or app needs them. It's one self-hosted gamification API with spending limits, AI checks and privacy tools, and a single event can carry the scores and everything else the player did." more={["/docs", "Quick start in the docs"]}>
        <nav className="jump wrap" aria-label="On this page">
          {GROUPS.map(([id, title, sign]) => (
            <a key={id} href={`#${id}`}>
              <Sign of={sign} />
              {title}
            </a>
          ))}
        </nav>
      </Opening>
      {GROUPS.map(([id, title, , says, ones]) => (
        <section className="part wrap group" id={id} key={id}>
          <div>
            <h2>{title}</h2>
            <p>{says}</p>
          </div>
          <ul>
            {ones.map(([name, about, to]) => (
              <li key={name}>
                <a href={to}>{name}</a>
                <p>{about}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="part wrap room">
        <h2>How much one app can hold</h2>
        <p>
          Each app can have {LIMITS.boards} leaderboards, {most("streaks")} streaks, {most("currencies")} currencies, {most("items")} items, {most("goals")} achievements and quests, {most("rules")} rules, {most("leagues")} leagues, {ROOMS.kinds} kinds of match and {EXPERIMENTS.open} A/B tests at a time. You can set a spending limit for each app in your own copy. The docs list all the <a href="/docs/limits">API limits</a>.
        </p>
        <Untested />
      </section>
      <End title="Run all of it in your own Cloudflare account" says="Every feature on this page comes with your copy. Set up one leaderboard first, and the rest can wait until you need it." next={["/why", "/simulator", "/daily-puzzles"]} />
    </>
  ),
};
