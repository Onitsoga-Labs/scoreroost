import { counterInWords, leagueInWords, ruleInWords, segmentInWords } from "../worker/app-object/setup";
import { forAdults } from "../worker/children";
import { CANNOT, CONDITION_NAMES, EFFECTS } from "../worker/guide";
import { LIMITS, SITE } from "../worker/reference";
import * as s from "../worker/schemas";
import { TEMPLATES } from "../worker/templates";
import { Check, Ending, Err, Ref, Rule, call, count, fields, inside } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/*
 * Counters and rules, leagues, templates, trying a setup, the setup as a file, and one player in several games.
 * Their code is the code of the guide that agents read, and the tests run it. The templates are the ones of worker/templates.ts.
 */

const block = <Value,>(topic: Parameters<typeof sample>[0], number: number) => JSON.parse(sample(topic, number, "json")) as Value;
const cannot = (topic: keyof typeof CANNOT) => CANNOT[topic].map((line) => <T key={line}>{line}</T>);

const Names = ({ of }: { of: [string, string][] }) => (
  <dl className="fields">
    {of.map(([name, about]) => (
      <div key={name}>
        <dt>
          <code>{name}</code>
        </dt>
        <dd>
          <T>{about}</T>
        </dd>
      </div>
    ))}
  </dl>
);

/* ---- Counters and rules ---- */

type Draft = { currencies?: unknown[]; counters?: unknown[]; rules?: unknown[]; segments?: unknown[] };
/** What `check` says about each counter and rule of a setup. */
const Reads = ({ of }: { of: Draft }) => {
  const currencies = (of.currencies ?? []).map((one) => s.currency.parse(one));
  const counters = (of.counters ?? []).map((one) => s.counter.parse(one));
  const rules = (of.rules ?? []).map((one) => s.customRule.parse(one));
  const segments = (of.segments ?? []).map((one) => s.playerSegment.parse(one));
  return (
    <>
      {counters.map((one) => (
        <Rule key={one.key}>{counterInWords(one)}</Rule>
      ))}
      {rules.map((one) => (
        <Rule key={one.key}>{ruleInWords(one, counters, undefined, currencies)}</Rule>
      ))}
      {segments.map((one) => (
        <Rule key={one.key}>{segmentInWords(one, counters)}</Rule>
      ))}
    </>
  );
};

const [ENERGY, DRAW, ON_TRIAL, AFTER_TRIAL, SHOP] = [0, 1, 2, 3, 4].map((n) => block<Draft>("rules", n));
const [AWAY, WELCOME] = [0, 1].map((n) => block<Draft>("segments", n));

const rules: Page = {
  path: "/docs/rules",
  nav: "Counters and rules",
  title: "Energy, pity timers and custom rules | ScoreRoost docs",
  description: "Add energy that refills, lucky draws with a pity timer, and a shop. Test a rule on live events before you turn it on.",
  body: (
    <>
      <h1>Add energy, pity timers and custom rules</h1>
      <p>Use counters and rules to build energy that refills, a lucky draw with a guaranteed win, or a shop.</p>
      <p>
        A counter is a whole number that ScoreRoost keeps for each player, or one that all players share. A rule says what to do when an action comes in and a condition is true. You set them up once, and ScoreRoost checks them whenever that action arrives.
      </p>

      <h2 id="energy">Energy that refills</h2>
      <Json what="In the body of POST /v1/setup">{ENERGY}</Json>
      <Check />
      <Reads of={ENERGY!} />
      <Code what="Your server, in JavaScript">{sample("rules", 0)}</Code>
      <p>
        If you retry with the same key, the response is only <code>{'{ "duplicate": true }'}</code>, so save the first one. To show the player how much energy they have, read <Ref id="get-progress">their progress</Ref>. Each counter has its <code>value</code>, and{" "}
        <code>next_at</code> says when the next one comes back.
      </p>

      <h2 id="draw">A lucky draw with a pity timer</h2>
      <p>This counter keeps track of how often a player has lost in a row. After 9 losses, your server lets them win.</p>
      <Json what="In the body of POST /v1/setup">{DRAW}</Json>
      <Reads of={DRAW!} />
      <Code what="Your server, in JavaScript">{sample("rules", 1)}</Code>
      <p>Only run one draw at a time for each player, because two at once would read the same number. In some countries, a draw that players pay for counts as gambling, so check the law before you sell one.</p>

      <h2 id="trial">Test a rule before it goes live</h2>
      <p>
        Save a rule with <code>trial: true</code>, and ScoreRoost checks it against your live events without doing anything. It only counts how often the rule would have run.
      </p>
      <Json what="In the body of POST /v1/setup">{ON_TRIAL}</Json>
      <Code what="Your server, in JavaScript">{sample("rules", 2)}</Code>
      <p>When the count looks right, save the rule again without <code>trial</code>.</p>
      <Json what="In the body of POST /v1/setup">{AFTER_TRIAL}</Json>

      <h2 id="shop">Let players buy items</h2>
      <p>
        A single event takes the coins and gives the item, so a player never pays without getting it. The condition checks that they can afford it, and a counter keeps track of how many they own. The coins are a <a href="/docs/points">currency</a>. If you want a list of items with prices and pictures, use <a href="/docs/items">items</a> instead.
      </p>
      <Json what="In the body of POST /v1/setup">{SHOP}</Json>
      <Reads of={SHOP!} />
      <Code what="Your server, in JavaScript">{sample("rules", 3)}</Code>
      <p>Don't leave out the condition. Without it, the rule takes what the player has and stops at 0, so someone with 30 coins gets the sword for 30.</p>

      <h2 id="conditions">Conditions</h2>
      <p>
        A condition is <code>[left, "&gt;=", right]</code>, with <code>=</code>, <code>!=</code>, <code>&lt;</code>, <code>&lt;=</code>, <code>&gt;</code> or <code>&gt;=</code>. Join them with <code>{"{ all: [...] }"}</code>,{" "}
        <code>{"{ any: [...] }"}</code> and <code>{"{ not: ... }"}</code>, up to 5 levels deep and with up to 30 comparisons.
      </p>
      <p>Each side is a whole number or one of these names:</p>
      <Names of={CONDITION_NAMES} />

      <h2 id="segments">Player segments</h2>
      <p>
        A player segment is a named group of players, such as everyone with more than 100 coins who was away for 14 days. You can count them, use the segment in a rule as <code>segment.&lt;key&gt;</code>, or <a href="/docs/no-server#config">give them other live config</a>. This isn't the <code>segment</code> that you send with a score.
      </p>
      <Json what="In the body of POST /v1/setup">{AWAY}</Json>
      <Reads of={AWAY!} />
      <p>
        <code>player.days_away</code>, <code>player.days_known</code> and <code>player.guest</code> only work in a segment. To use one in a rule, name the segment, as this rule does. The first event after a break still finds the player away, so send the action when your game opens.
      </p>
      <Json what="In the body of POST /v1/setup">{WELCOME}</Json>
      <p>
        <Ref id="count-segments">Count the segments</Ref> to see how many players are in each one. Your server can also <Ref id="segment-players">get the players</Ref>, up to 5,000 looked at per call:
      </p>
      <Code what="Your server, in JavaScript">{sample("segments", 0)}</Code>
      <p>
        Sorting players by what they do is profiling, so say so in your game's privacy notice and let players refuse. Your server <Ref id="player-segments">passes on a no</Ref>, and so can <Ref id="guest-segments">a game without a server</Ref>. That player is then in no segment. A no doesn't stop rules that read a counter or a balance directly.
      </p>
      <p>
        Don't build a segment that stands for health, religion, politics, sex life or age, and don't set prices or ban players by segment alone. {forAdults("segments")}
      </p>

      <h2 id="effects">Effects</h2>
      <Names of={EFFECTS} />

      <h2 id="counters">Counter settings</h2>
      {fields(s.counter, "counters")}
      <h2 id="settings">Rule settings</h2>
      {fields(s.customRule, "rules")}
      <h2 id="segment-settings">Player segment settings</h2>
      {fields(s.playerSegment, "segments")}

      <Ending
        cost={[
          "Rules run as part of the event, so they take no extra call.",
          <>
            Your server can also <Ref id="change-counter">change a counter directly</Ref>. That counts as one event.
          </>,
          `An app can have up to ${inside(s.setup, "counters").maxItems} counters and ${inside(s.setup, "rules").maxItems} rules.`,
          <>
            An action can start up to {LIMITS.rulesOnOneAction} rules. An event that would start more gets <Err of="too_many_rules" />.
          </>,
        ]}
        cannot={cannot("rules")}
      />
    </>
  ),
};

/* ---- Leagues ---- */

const LEAGUES = block<{ leagues: unknown[] }>("leagues", 0);

const leagues: Page = {
  path: "/docs/leagues",
  nav: "Leagues",
  title: "Weekly leagues with promotion | ScoreRoost docs",
  description: "Players compete in small groups each week. The top players move up a tier and the bottom ones move down. Your server only sends actions.",
  body: (
    <>
      <h1>Add weekly leagues with promotion and relegation</h1>
      <p>Each week, players compete in small groups within their tier. The top players move up a tier and the bottom ones move down.</p>
      <p>A week starts on Monday at 00:00 UTC. Players join a group with their first action of the week that counts, so there's nothing to sign up for.</p>

      <h2 id="set-up">Set up a league</h2>
      <Json what="In the body of POST /v1/setup">{LEAGUES}</Json>
      <Check />
      {LEAGUES.leagues.map((one, i) => (
        <Rule key={i}>{leagueInWords(s.league.parse(one))}</Rule>
      ))}
      {fields(s.league, "leagues")}

      <h2 id="send">Send the action</h2>
      <Code what="Your server, in JavaScript">{sample("leagues", 0)}</Code>
      <p>
        <code>leagues</code> in the response has the player's <code>tier</code> and its <code>name</code>. <code>moved</code> is <code>up</code> or <code>down</code> when they've just changed tier, and otherwise <code>null</code>. When you read a group, as below, <code>goes_up</code> and <code>goes_down</code> are how many of its players would change tier if the week ended now.
      </p>

      <h2 id="read">Show a player their group</h2>
      <Code what="Your server, in JavaScript">{sample("leagues", 1)}</Code>
      <Json what="Response">{call("get-league").example.answer}</Json>
      <p>
        If you only need the player's place, read <Ref id="get-progress">their progress</Ref>. It has their place in each league, along with their streaks, points and quests.
      </p>
      <p>
        If the league is public, a web page can read the group with a public key and a <a href="/docs/player-tokens">player token</a>. Each line has the player's <code>handle</code>, which is a random public ID, and their public name if they have one. Your own player IDs are never included.
      </p>
      <Code what="Your web page">{sample("leagues", 2)}</Code>

      <Ending
        cost={[
          "The action is part of the event, so leagues take no extra call.",
          <>
            When a player changes tier, you get a <code>league.moved</code> <a href="/docs/webhooks">webhook</a>.
          </>,
          `An app can have up to ${inside(s.setup, "leagues").maxItems} leagues.`,
        ]}
        cannot={cannot("leagues")}
      />
    </>
  ),
};

/* ---- Templates ---- */

const templates: Page = {
  path: "/docs/templates",
  nav: "Templates",
  title: "Templates for common game mechanics | ScoreRoost docs",
  description: "Copy a working setup for a daily puzzle, a login calendar, a season pass, energy, a lucky draw or a weekly league, and change what you like.",
  body: (
    <>
      <h1>Templates for common game mechanics</h1>
      <p>Pick the mechanic you want, copy its setup and change the names and numbers. If your coding agent is <a href="/docs/mcp">connected over MCP</a>, it can use the same templates.</p>
      <p>
        Do a dry run first: send the setup to <Ref id="save-setup">POST /v1/setup</Ref> with <code>"check": true</code>. Every item in the response should say <code>created</code>. If one says <code>changed</code>, you already have something with that key, and saving would overwrite it. Give the new one another key. When everything says <code>created</code>, send the setup again without <code>check</code> to save it.
      </p>
      <ul className="points">
        {TEMPLATES.map(({ key, title }) => (
          <li key={key}>
            <a href={`#${key}`}>{title}</a>
          </li>
        ))}
      </ul>
      {TEMPLATES.map(({ key, title, says, needs, setup, try: events }) => (
        <section key={key} aria-labelledby={key}>
          <h2 id={key}>{title}</h2>
          <p>
            <T>{says}</T>
          </p>
          <p>
            <b>What your game does:</b> <T>{needs}</T>
          </p>
          <Json what="The setup">{setup}</Json>
          <Json what="Events to try in a test app">{events}</Json>
        </section>
      ))}
      <p>
        To try the events, send each one to <Ref id="send-event">POST /v1/events</Ref> with the secret key of your <a href="/docs/test-app">test app</a>. Add <code>occurred_at</code> to each one, and give each its own <code>Idempotency-Key</code>.
      </p>

      <h2 id="limits">What templates don't do</h2>
      <ul className="points">
        {cannot("templates").map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </>
  ),
};

/* ---- Simulator ---- */

const DAYS = inside(s.simulate, "days");

const simulator: Page = {
  path: "/docs/simulator",
  nav: "Economy simulator",
  title: "Simulate your game economy | ScoreRoost docs",
  description: "Replay your recent events with a new setup, or simulate weeks of play with made-up players. See how fast XP and coins add up. Nothing is saved.",
  body: (
    <>
      <h1>Simulate your game economy</h1>
      <p>See how fast players would earn XP and coins before you change anything in your game. There are two ways to do it, and neither one saves anything.</p>
      <ul className="points">
        <li>
          <a href="#replay">Replay recent events</a> when your game already has players and you want to compare a change with your current setup.
        </li>
        <li>
          <a href="#simulate">Simulate made-up players</a> when your game is new, or when you want to look weeks ahead.
        </li>
      </ul>

      <h2 id="replay">Replay recent events</h2>
      <p>
        Send the new setup to <Ref id="save-setup">POST /v1/setup</Ref> with <code>"check": true</code> and <code>"replay": true</code>. ScoreRoost counts your app's recent events, up to 100 from the last 7 days, again for made-up players who start from zero, once with each setup.
      </p>
      <p>
        <code>replay.now</code> has the totals with your current setup, and <code>replay.then</code> has them with the new one.
      </p>

      <h2 id="simulate">Simulate made-up players</h2>
      <p>
        Describe a few types of players, such as a daily player and a weekend player, and see where each one ends up. This only works in a <a href="/docs/test-app">test app</a>. Your coding agent can run it too, over <a href="/docs/mcp">MCP</a>.
      </p>
      <Code what="Your test script, in JavaScript">{sample("simulator", 0)}</Code>
      <p>
        <code>plays</code> is the percentage of days on which this type of player plays, and <code>times</code> is how often they do the action on one of those days. Day 1 is next Monday.
      </p>
      <p>
        <code>warnings</code> tells you in plain words when:
      </p>
      <ul className="points">
        <li>a type of player reaches the last level before the simulation ends</li>
        <li>a type of player goes a long time without a new level</li>
        <li>one type earns at least 20 times as much as another</li>
        <li>an action has no daily cap, and a rule pays for it or it can pay a lot at once</li>
      </ul>

      <Ending
        cost={[
          "Replays and simulations count toward the app's spending limits, depending on how much work they do.",
          `A simulation can run for ${DAYS.minimum} to ${DAYS.maximum} days with up to ${inside(s.simulate, "players").maxItems} types of players.`,
          <>
            One request can simulate up to {count(LIMITS.simulatedActions)} actions. If it needs more, you get <Err of="too_many_events" />.
          </>,
        ]}
        cannot={cannot("simulator")}
      />
    </>
  ),
};

/* ---- The setup as a file ---- */

const setupFile: Page = {
  path: "/docs/setup-file",
  nav: "Setup in your repo",
  title: "Keep your game setup in Git | ScoreRoost docs",
  description: "Keep your leaderboards, rewards and rules in one JSON file. A GitHub Action checks every pull request and saves the setup when you merge to main.",
  body: (
    <>
      <h1>Keep your game setup in Git</h1>
      <p>
        Put your leaderboards, rewards and rules in one file, <code>scoreroost.json</code>, and review changes to them like code. A GitHub workflow checks each pull request against your test app and saves the setup when you push to <code>main</code>.
      </p>
      <ol className="steps">
        <li>
          <p>
            Create the file from your app's current setup. <code>complete</code> means that the file is the whole setup, so anything you remove from it gets turned off.
          </p>
          <Code what="Terminal">{sample("setup_file", 0, "sh")}</Code>
          <p>
            <code>$schema</code> points your editor to <a href={`${SITE}/scoreroost.schema.json`}>the JSON schema</a>, so you get autocomplete and see mistakes as you type.
          </p>
        </li>
        <li>
          <p>
            Create a <a href="/docs/test-app">test app</a>. It only copies the live setup once, so the workflow saves every change to both apps.
          </p>
        </li>
        <li>
          <p>
            In your repo on GitHub, add two Actions secrets: <code>SCOREROOST_TEST_KEY</code> with a full secret key of the test app, and <code>SCOREROOST_KEY</code> with a full one of the live app. The check needs a full key too, because it uses the call that saves.
          </p>
        </li>
        <li>
          <p>Add this workflow to the repo.</p>
          <Code what=".github/workflows/scoreroost.yml">{sample("setup_file", 0, "yaml")}</Code>
        </li>
      </ol>
      <p>
        If ScoreRoost rejects the setup, <code>--fail-with-body</code> makes the step fail and prints the reason. Look at the log even when a check passes, because the change could still turn things off. <code>turned_off</code> lists those, <code>reads</code> explains the setup in plain words, and <code>replay</code> shows what would change for recent events.
      </p>

      <h2 id="key">Protect the live key</h2>
      <p>A full secret key can change your live app, and it can read and delete its players. Anyone who can edit a workflow in the repo can use it.</p>
      <p>
        To limit that, move <code>SCOREROOST_KEY</code> to a GitHub environment called <code>production</code>, and only allow <code>main</code> to use that environment.
      </p>

      <Ending cost={["A check and a save are one request each. A replay counts toward the test app's spending limits."]} cannot={cannot("setup_file")} />
    </>
  ),
};

/* ---- One player in several games ---- */

const studio: Page = {
  path: "/docs/studio",
  nav: "One player, several games",
  title: "One player across several games | ScoreRoost docs",
  description: "Let something a player does in one of your games count in another and earn coins or an achievement there, if the player has agreed.",
  body: (
    <>
      <h1>Connect one player across several games</h1>
      <p>Let something a player does in one of your games count in another, for example to give them coins there. It works between apps in the same studio, for players who have agreed to it. Use the same player ID in both games.</p>

      <h2 id="set-up">Connect the two games</h2>
      <p>
        In the game that receives the action, list the sending app in <code>studio_from</code>. You can list up to {inside(s.setup, "studio_from").maxItems} apps. An app's ID is on its settings page.
      </p>
      <Json what="In the body of POST /v1/setup, in the game that receives">{block("studio", 0)}</Json>
      <p>
        In the game that sends it, add a <a href="/docs/rules">rule</a> with the receiving app's ID in <code>app</code>.
      </p>
      <Json what="In the body of POST /v1/setup, in the game that sends">{block("studio", 1)}</Json>

      <h2 id="ask">Ask the player first</h2>
      <p>Ask the player, in plain words, if what they do in one game may count in the other. Until they say yes, nothing is shared.</p>
      <p>
        Once they've agreed, <Ref id="studio">tell both apps</Ref>, each with its own key.
      </p>
      <Code what="Your server, in JavaScript">{sample("studio", 0)}</Code>
      <ul className="points">
        <li>
          If an app hasn't seen the player yet, you get <Err of="no_player" />, so send this after their first event there.
        </li>
        <li>
          If the player changes their mind, send <code>{'{ "on": false }'}</code>. It works right away, even for actions that are still waiting to be counted.
        </li>
        <li>Save each player's choice in your own database. If you restore an app from a backup, the choices aren't restored, so send them again.</li>
      </ul>

      <h2 id="delete">Delete a player in every game</h2>
      <p>
        Deleting a player in one app doesn't delete them in the others. If the response has <code>studio: true</code>, the player had agreed to share actions, so delete them in your other games too. If it has <code>sign_ins</code>, the player had joined several sign-ins, and can be a player under any of those ids in your other games. Delete each one there. Only the first response has the list, so save it until every call has worked.
      </p>
      <Code what="Your server, in JavaScript">{sample("studio", 1)}</Code>

      <h2 id="keys">Protect the keys of both games</h2>
      <p>Anyone with a secret key of the sending app can also make actions count in the receiving app, for players who have agreed.</p>

      <Ending cost={["Each action that arrives counts as one event of the receiving app, and what it writes counts toward that app's spending limits."]} cannot={cannot("studio")} />
    </>
  ),
};

export const mechanics = { rules, leagues, templates, simulator, setupFile, studio };
