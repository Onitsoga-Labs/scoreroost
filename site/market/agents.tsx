import { Fragment, type ReactNode } from "react";
import { formatScore } from "../../worker/app-object/format";
import { inWords } from "../../worker/app-object/board";
import { streakInWords } from "../../worker/app-object/setup";
import { AGENT_KEY_DAYS } from "../../worker/plan-words";
import { REASONS } from "../../worker/reasons";
import { settingsOf } from "../../worker/reference";
import * as s from "../../worker/schemas";
import { T, sample } from "../layout";
import { pretty } from "../pages";
import { End, Marked, Opening, Sample, type Show } from "./frame";
import { ASKED, type Asked, CHANGES, type Change, HOOK, LOOKS, MAKES, MANAGES, NEWS, NOBODY, READ, ROUND, SHORT, TRAIL, boardOf, streakOf } from "./talk";

const sentences = (text: string) => text.split(/(?<=\.) (?=[A-Z])/);
/** Every mix of changes to a thing. The script shows the one that was asked for. */
const mixes = (ids: Change[]) => ids.reduce<Change[][]>((all, id) => [...all, ...all.map((one) => [...one, id])], [[]]);
const BOARDS = mixes(["weekly", "best"]);
const STREAKS = mixes(["freezes"]);

const Mixes = ({ of, thing, children }: { of: Change[][]; thing: string; children: (asked: Asked) => ReactNode }) => (
  <>
    {of.map((asked) => (
      <span key={asked.join()} data-thing={thing} data-asked={asked.join(" ")} hidden={asked.length > 0}>
        {children(asked)}
      </span>
    ))}
  </>
);
const Says = ({ children }: { children: string }) => (
  <>
    {sentences(children).map((one) => (
      <Fragment key={one}>
        <span className="said">
          <T>{one}</T>
        </span>{" "}
      </Fragment>
    ))}
  </>
);
const board = (asked: Asked) => {
  const { key, title, mode, order, period, shown } = boardOf(asked);
  return `{ "key": "${key}", "title": "${title}",\n  "mode": **"${mode}"**, "period": **"${period}"**,\n  "order": "${order}", "shown": ${pretty(shown)} }`;
};
const streak = (asked: Asked) => {
  const { key, title, on, freezes } = streakOf(asked);
  return `{ "key": "${key}", "title": "${title}",\n  "on": "${on}",\n  "freezes": **{ "start": ${freezes.start}**, **"max": ${freezes.max} }** }`;
};
const HANDLE = `{ "board": "${READ.board}", "period": "${READ.period}",\n  "players": ${READ.players},\n  "list": [${READ.list.map(({ place, score, tiebreak, handle }) => `{\n    "place": ${place}, "score": ${score}, "tiebreak": ${tiebreak},\n    **"handle": "${handle}"**\n  }`).join(", ")}] }`;
const time = formatScore(ROUND, settingsOf(boardOf([])).shown);

/** The step of the ready workflow that checks a pull request. */
const CHECK = (/ {6}- name: Check[\s\S]*?(?=\n {2}\w)/.exec(sample("setup_file", 0, "yaml"))![0]).replaceAll(/^ {6}/gm, "");

const Tools = ({ of }: { of: readonly string[] }) => (
  <ul className="tools">
    {of.map((name) => (
      <li key={name}>
        <code>{name}</code>
      </li>
    ))}
  </ul>
);

export const agents: Show = {
  path: "/agents",
  title: "MCP server for leaderboards & achievements | ScoreRoost",
  description: "Describe your game, and your coding agent sets up leaderboards, achievements and streaks over MCP. A dry run says in plain English what each one will do.",
  sky: "ember",
  files: ["agents.css", "agents.js"],
  body: (
    <>
      <Opening title="Let your coding agent set up your leaderboards over MCP" lead="ScoreRoost is a leaderboard and achievements backend that runs in your Cloudflare account, and it comes with its own MCP server. Describe your game, and your agent creates the leaderboards, achievements, currencies and streaks for it. Ask for a dry run first, and you can read in plain English what each one will do before anything is saved." more={["/docs/mcp", "MCP server docs"]}>
        <div className="wrap">
          <p className="example">Here's an example for a puzzle game, with the replies that a real dry run gives. <span id="mind" hidden>Change your mind and watch the reply change.</span></p>
          <ol className="play" id="play">
            <li className="you">
              <b>You</b>
              <p>“Add a leaderboard and a streak to my puzzle game. The fastest solve wins.”</p>
            </li>
            <li className="agent">
              <b>Your agent</b>
              <div className="calls">
                <pre>
                  save_boards <i>check: true</i>
                  {"\n"}
                  <Mixes of={BOARDS} thing="board">
                    {(asked) => <Marked>{board(asked)}</Marked>}
                  </Mixes>
                </pre>
                <pre>
                  save_setup <i>check: true</i>
                  {"\n"}
                  <Mixes of={STREAKS} thing="streak">
                    {(asked) => <Marked>{streak(asked)}</Marked>}
                  </Mixes>
                </pre>
              </div>
            </li>
            <li className="copy">
              <b>Your copy</b>
              <div className="reads">
                <p>
                  <Mixes of={BOARDS} thing="board">
                    {(asked) => <Says>{inWords(settingsOf(boardOf(asked)))}</Says>}
                  </Mixes>
                </p>
                <p>
                  <Mixes of={STREAKS} thing="streak">
                    {(asked) => <Says>{streakInWords(s.streak.parse(streakOf(asked)))}</Says>}
                  </Mixes>
                </p>
              </div>
            </li>
            <li className="you">
              <b>You</b>
              <div>
                <p id="yes-said">“Yes, save both.”</p>
                <div className="replies" id="replies" hidden>
                  {CHANGES.map(({ id, says }) => (
                    <button key={id} type="button" data-change={id} aria-pressed="false">
                      “{says}”
                    </button>
                  ))}
                  <button type="button" className="yes" id="yes">
                    “Yes, save both.”
                  </button>
                </div>
              </div>
            </li>
            <li className="agent" data-later>
              <b>Your agent</b>
              <div>
                <pre>save_boards{"\n"}save_setup{"\n"}create_test_app</pre>
                <p>Both are saved, and there's a test app with the same setup. Next, your agent adds the API call to your server, and you play a round.</p>
                <button className="button main" type="button" id="round" hidden>
                  Play a round
                </button>
              </div>
            </li>
            <li className="copy" data-last>
              <b>Your copy</b>
              <div>
                <p className="first">
                  {time}. <span>You're first out of one.</span>
                </p>
                <button className="button" type="button" id="over" hidden>
                  Start again
                </button>
              </div>
            </li>
          </ol>
          <p className="sr" id="told" role="status" />
        </div>
        <svg className="line-up" id="line-up" aria-hidden="true">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%">
            <path id="rope" d="M0 70Q50 82 100 70" />
          </svg>
          <svg id="egg" x="50%" y="76%">
            <use href="#blue" transform="scale(1.7)" />
          </svg>
        </svg>
        <p className="wrap which">Your first score is on the board.</p>
      </Opening>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What is the MCP server, and who can connect?</h2>
            <p>
              MCP is a standard way for coding agents to use other software. A server offers a list of tools, and the agent calls them. With the ones in your copy, it does the setup you'd otherwise do in forms or JSON.
            </p>
            <p>
              The <a href="/docs/mcp">MCP server docs</a> say what each tool does, and you can follow how to <a href="/docs/claude-code-cursor">add a leaderboard with Claude Code or Cursor</a>.
            </p>
          </div>
          <dl className="lines">
            <div>
              <dt>You need your own copy first</dt>
              <dd>
                The MCP server is part of ScoreRoost and runs at the address of your copy. There's no shared server to connect to, so start with <a href="/deploy">deploying ScoreRoost to Cloudflare</a>.
              </dd>
            </div>
            <div>
              <dt>Which agents it's for</dt>
              <dd>Your copy comes with setup steps for Claude Code, Codex, Cursor, VS Code and Gemini CLI, with your address already in them.</dd>
            </div>
            <div>
              <dt>How you connect one</dt>
              <dd>Your browser opens, you sign in to your copy, and you approve the agent there. Then ask it for a leaderboard.</dd>
            </div>
            <div>
              <dt>Where the data goes</dt>
              <dd>The AI service behind your agent receives whatever the agent reads from your copy.</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="part wrap may">
        <h2>What your agent can and can't do</h2>
        <div className="kinds-of">
          <div>
            <h3>Read</h3>
            <Tools of={LOOKS} />
          </div>
          <div>
            <h3>Create, test and change</h3>
            <Tools of={MAKES} />
          </div>
          <div>
            <h3>Only with “Manage everything”</h3>
            <Tools of={MANAGES} />
          </div>
        </div>
        <p className="also">
          With <code>save_setup</code>, your agent can also set up player segments and quests that change each day. If you're an owner or an admin, it can set live config and turn on the <a href="/docs/checks">AI checks of names and messages</a>. None of its tools reads a player's messages, inbox, game saves, friends or levels, or a crash report, and none says who played in a match. It sees how many players are in a segment but not who.
        </p>
        <p className="also">Read the dry run before you say yes, because some settings delete what players have. Turning names or friends off deletes them, and turning a group off deletes who is in it. Turning game saves or level sharing off deletes the saves or the levels 30 days later, and shorter times delete old data sooner.</p>
        <div className="none">
          <div>
            <h3>There's no tool for these</h3>
            <p>An agent that makes a secret key for you could still do some of these with that key, so keep an eye on where the key goes.</p>
          </div>
          <ul>
            {NOBODY.map((one) => (
              <li key={one}>{one}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="part wrap" id="manage">
        <div className="split">
          <div>
            <h2>Manage your games and studio from the chat</h2>
            <p>
              Pick “Manage everything” when you connect an agent, and it can also change spending limits, publish news, turn on push and edit the settings of your studio and its games. When it tries to change a limit, publish news or turn on push, your copy refuses until the agent says that you agreed, and tells it what to ask you.
            </p>
            <p>
              Your copy can't tell if you really said yes, so an agent could still claim it. The Changes page shows what it changed, and <a href="/docs/mcp#confirm">the docs list what it has to ask about</a>.
            </p>
            <p>
              Pictures and keys don't go through the chat. A logo, an Apple push key or a batch of new gift codes moves as a file, over a link that works once and ends after 10 minutes.
            </p>
          </div>
          <div>
            <Sample what="Your agent calls save_news, shortened here">{`{ "message": ${pretty(NEWS)},\n  **"publish": true** }`}</Sample>
            <figure className="sample refused">
              <figcaption>Your copy returns</figcaption>
              <p>
                <code>ask_first</code>
              </p>
              <blockquote>{ASKED("2027-01-10 18:00 UTC")}</blockquote>
            </figure>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Pasted a secret key by mistake? The call is refused</h2>
            <p>A tool call that contains a whole secret key is refused before the tool runs. When your agent makes a new secret key, it does that on your machine and registers only the first 12 characters and a hash.</p>
          </div>
          <div>
            <Sample what="Your agent calls save_webhook with a made-up key, shortened here">{HOOK(SHORT)}</Sample>
            <figure className="sample refused">
              <figcaption>Your copy returns</figcaption>
              <p>
                <code>key_in_chat</code>
              </p>
              <blockquote>
                <T>{REASONS.key_in_chat}</T>
              </blockquote>
            </figure>
          </div>
        </div>
      </section>

      <section className="part wrap handles">
        <Sample what="read_board, after your first round">{HANDLE}</Sample>
        <div>
          <h2>A player's name can't give your agent orders</h2>
          <p>A player could put a prompt injection in their name. So <code>read_board</code> returns a random handle, a place and a score. None of the tools returns a player's name or the player IDs from your game.</p>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>See what your agent changed</h2>
          <p>When your agent saves boards, rewards, settings or keys, the Changes page shows what it did, in which app and when, with its name and yours. Setup changes made by people or with a secret key are there too. The list goes back a year, and owners and admins can read it.</p>
        </div>
        <ol className="trail">
          {TRAIL.map(({ app, words }) => (
            <li key={app + words}>
              <b>Puzzle agent</b>
              <span>for you</span>
              <span>{app}</span>
              <p>
                <T>{words}</T>
              </p>
            </li>
          ))}
        </ol>
        <div className="cases">
          <div>
            <h3>You choose what it can access</h3>
            <p>When you connect an agent, you pick one studio, which is your team and its games. Then you choose “Only read”, “Set up and read” or “Manage everything”. It can't do anything your own role doesn't allow.</p>
          </div>
          <div>
            <h3>Cut it off at any time</h3>
            <p>
              Access is checked on every call, so once you stop an agent, its next call is refused. An agent without a browser, such as a nightly job, gets a key that lasts {AGENT_KEY_DAYS.slice(0, -1).join(", ")} or {AGENT_KEY_DAYS.at(-1)} days. With that key it can't create more keys or webhooks, and it can't manage everything.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Or keep your setup in Git</h2>
            <p>
              Put your leaderboards, achievements and rules in one JSON file. Each pull request does a dry run against your test app and replays its latest events, and a push to <code>main</code> saves it to your game. The docs have the <a href="/docs/setup-file">GitHub workflow to copy</a>.
            </p>
            <p>
              Your agent can read the docs as Markdown too. Add <code>.md</code> to any docs URL, like <a href="/docs/boards.md">/docs/boards.md</a>, or point it at <a href="/llms.txt">llms.txt</a>.
            </p>
          </div>
          <Sample what="The step that checks a pull request">{CHECK}</Sample>
        </div>
      </section>

      <End title="Connect your agent to your own MCP server" says="Once your copy is running, connect your coding agent and tell it about your game." next={["/simulator", "/your-cloud", "/leaderboards"]} />
    </>
  ),
};
