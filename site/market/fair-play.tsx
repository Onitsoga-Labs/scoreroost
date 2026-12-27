import type { ReactNode } from "react";
import { inWords } from "../../worker/app-object/board";
import { REASONS } from "../../worker/reasons";
import { settingsOf } from "../../worker/reference";
import { nth } from "../demo";
import { T, Sign } from "../layout";
import { Verdicts } from "./control";
import { Egg } from "./eggs";
import { End, Marked, Opening, Sample, type Show } from "./frame";
import { BOARD, CHEAT, FIRST, GATES, PLAYERS, answer, seen, stopped, why } from "./gates";

const flat = (one: object) => `{ ${Object.entries(one).map(([name, value]) => `"${name}": ${JSON.stringify(value)}`).join(", ")} }`;
const at = stopped(FIRST)!;

/** A wire with four hoops. Without the script the egg is at the one that refuses it. */
const Hoops = () => (
  <div className="hoops" id="hoops">
    <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
      <line x1="0" x2="100%" y1="82%" y2="82%" />
      {GATES.map((_, i) => (
        <svg key={i} x={`${10 + 20 * i}%`} y="82%" overflow="visible">
          <ellipse className={i === at.gate ? "shut" : undefined} cx="0" cy="-44" rx="13" ry="44" />
        </svg>
      ))}
      <svg x={`${6.5 + 20 * at.gate}%`} y="82%" overflow="visible">
        <use href="#blue" />
      </svg>
      {[88, 92.5, 95.5].map((x) => (
        <use key={x} href="#shell" x={`${x}%`} y="82%" />
      ))}
    </svg>
    <ol>
      {GATES.map(({ name, says }, i) => (
        <li key={name} data-is={i === at.gate ? "shut" : i < at.gate ? "passed" : undefined}>
          <b>{name}</b> <span>{says}</span>
        </li>
      ))}
      <li>
        <b>On the board</b> <span>Arcade</span>
      </li>
    </ol>
  </div>
);

const Slider = ({ id, name, unit, max, step, value }: { id: string; name: string; unit: string; max: number; step: number; value: number }) => (
  <label className="dial" htmlFor={id}>
    <span>{name}</span>
    <output id={`${id}-says`} htmlFor={id} aria-live="off">
      {value} {unit}
    </output>
    <input type="range" id={id} name={id} min={step} max={max} step={step} defaultValue={value} />
  </label>
);

/** Each setting, with the sentence that a board with it says about itself. */
const says = (more: object) => {
  const base = { key: "arcade", title: "Arcade", mode: "best" } as const;
  const plain = inWords(settingsOf(base));
  return inWords(settingsOf({ ...base, ...more })).replace(plain, "").trim();
};
const code = says({ run_code: true });
const SETTINGS: [setting: string, sentence: string][] = [
  ['"most": 500', says({ most: 500 })],
  ['"least": 0', says({ least: 0 })],
  ['"run_code": true', code],
  ['"least_seconds": 20', says({ run_code: true, least_seconds: 20 }).replace(code, "").trim()],
  ['"most_each_second": 10', says({ run_code: true, most_each_second: 10 }).replace(code, "").trim()],
];

const { everybody, self } = seen("nobody");
/** The same week from one side. Every player has an egg here, and the script takes away those who are not shown. */
const Side = ({ id, title, of, children }: { id: string; title: string; of: ReturnType<typeof seen>["self"]; children: ReactNode }) => (
  <div className="side" id={id}>
    <h3>{title}</h3>
    <ol>
      {of.list.map(({ i, place }) => (
        <li key={i} data-who={i} className={i === CHEAT ? "them" : undefined}>
          <Egg blue={i === CHEAT} />
          <b>{nth(place)}</b>
          <span>{PLAYERS[i]!.score}</span>
        </li>
      ))}
    </ol>
    <p>{children}</p>
  </div>
);
const CHEATER = PLAYERS[CHEAT]!.who;

export const fairPlay: Show = {
  path: "/fair-play",
  title: "Stop fake scores on your leaderboard | ScoreRoost",
  description: "Set score limits, one-time run codes and a minimum round time on any leaderboard. Try to get a fake score through, and see what the checks can't catch.",
  sky: "night",
  files: ["fair-play.css", "fair-play.js"],
  body: (
    <>
      <Opening title="Keep fake scores off your leaderboard" lead="Players can change what your game sends. So set a maximum score, a one-time run code for each round, a minimum round time and a limit on points per second, and your leaderboard refuses anything that doesn't fit. Try to get a fake score through." more={["#limits", "What the checks can't catch"]}>
        <Hoops />
        <div className="wrap desk">
          <form id="try" hidden>
            <Slider id="score" name="Score" unit="points" max={1000} step={10} value={FIRST.score} />
            <Slider id="seconds" name="Round length" unit="seconds" max={120} step={1} value={FIRST.seconds} />
            <fieldset>
              <legend>Run code</legend>
              <label>
                <input type="radio" name="code" value="yes" defaultChecked />
                <span>Sent with the score</span>
              </label>
              <label>
                <input type="radio" name="code" value="" />
                <span>Missing</span>
              </label>
            </fieldset>
            <p>
              <button className="button" type="submit">
                <Sign of="event" />
                Send this score
              </button>
              <button className="button" type="button" id="clever">
                Send a fake that passes
              </button>
            </p>
          </form>
          <div className="verdict">
            <p id="why" role="status">
              {why(FIRST)}
            </p>
            <pre id="answer">
              <Marked>{flat(answer(FIRST)).replace(`"${at.reason}"`, `**"${at.reason}"**`)}</Marked>
            </pre>
            {(["out_of_range", "run_missing", "too_fast"] as const).map((reason) => (
              <p key={reason} className="means" data-reason={reason} hidden={reason !== at.reason}>
                <a href={`/docs/errors#${reason}`}>
                  <code>{reason}</code>
                </a>{" "}
                <T>{REASONS[reason]}</T>
              </p>
            ))}
            <p className="means" data-reason="" hidden>
              That fake score is now on the board next to the real ones. The next section shows how to close the gap.
            </p>
          </div>
        </div>
      </Opening>

      <section className="part wrap limit" id="limits">
        <h2>A careful fake looks just like a good round</h2>
        <div>
          <p>Someone who knows your limits can wait a minute and send 450 points. The score, the code and the time all check out, so the board accepts it.</p>
          <p>
            <b>If you have a server, work out the score there.</b> Track the round as it happens or replay the player's moves, then send the result with your secret key. That key never ships with the game, so a changed copy of the game can't use it.
          </p>
          <p>
            <a href="/docs/results">How to send scores from your server</a>
          </p>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Set the limits for each leaderboard</h2>
            <p>They're all off by default. Play a few rounds yourself, then set each limit a little beyond your best one. Next to each setting is the plain-English explanation the API gives you for it.</p>
            <p>You can change them on a board that's already in use. Existing scores aren't touched, and only new ones are checked.</p>
            <p>
              <a href="/docs/fair-play">Fair play settings in the docs</a>
            </p>
          </div>
          <dl className="strict">
            {SETTINGS.map(([setting, sentence]) => (
              <div key={setting}>
                <dt>
                  <code>{setting}</code>
                </dt>
                <dd>{sentence}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="round">
          <Sample what="When a round starts, your server asks for a run code">{`POST /v1/runs\n\n{ "player": "u_1001", "board": "${BOARD.key}" }\n\n{ "run": **"p3Vn8sQkTzW2bLhYc6Rf0Aad"** }`}</Sample>
          <Sample what="When it ends, send the code with the score">{`POST /v1/events\nIdempotency-Key: round-77\n\n{\n  "player": "u_1001",\n  "occurred_at": "2026-12-22T18:30:00Z",\n  "scores": [{\n    "board": "${BOARD.key}",\n    "score": 450,\n    "run": **"p3Vn8sQkTzW2bLhYc6Rf0Aad"**\n  }]\n}`}</Sample>
        </div>
      </section>

      <section className="part wrap" id="unusual">
        <div className="head">
          <h2>Get a list of scores that look too good</h2>
          <p>
            Turn on <a href="/docs/fair-play#unusual">unusual scores</a> for a leaderboard, and ScoreRoost marks scores that are far better than usual there. Marked scores still count, because a great player can get a mark too. It's up to you to call it fine, remove it or hide the player.
          </p>
        </div>
      </section>

      <section className="part wrap" id="hide">
        <div className="head">
          <h2>Hide a cheater without tipping them off</h2>
          <p>Sometimes a fake gets through and you spot it later. You decide who to hide, and ScoreRoost never hides anyone by itself. Here, {CHEATER} is in 3rd place.</p>
        </div>
        <form id="hidden" hidden>
          <fieldset>
            <legend className="sr">Who can't see {CHEATER}?</legend>
            {[
              ["nobody", "Not hidden"],
              ["public", "Hidden from public lists"],
              ["everyone", "Hidden from everyone"],
            ].map(([value, name]) => (
              <label key={value}>
                <input type="radio" name="from" value={value} defaultChecked={value === "nobody"} />
                <span>{name}</span>
              </label>
            ))}
          </fieldset>
        </form>
        <div className="sides">
          <Side id="everybody" title="What everyone else sees" of={everybody}>
            {CHEATER} is 3rd of 8.
          </Side>
          <Side id="self" title={`What ${CHEATER} sees`} of={self}>
            3rd of 8.
          </Side>
        </div>
        <p className="sr" id="said" role="status" />
        <div className="ways">
          <p>
            <b>Hidden from public lists.</b> The cheater's row disappears and nobody else's place changes, so the list skips a number.
          </p>
          <p>
            <b>Hidden from everyone.</b> Everyone below moves up. In your game, the cheater still sees themselves in 3rd, as long as your game doesn't show them the <code>hidden</code> mark that your server gets. If they ask for their data, it's part of the answer.
          </p>
          <p>
            <b>Undo it.</b> The same call brings the player back if you were wrong. If the board gives prizes, hide a cheater before the period ends, because hidden players don't get any.
          </p>
        </div>
      </section>

      <section className="part wrap open-game">
        <figure aria-label="A leaderboard for a game without a server. Under its title it says: Not checked, the game sends these scores itself.">
          <p>
            <b>Arcade</b> <span>8 players</span>
          </p>
          <p>Not checked: the game sends these scores itself.</p>
          <ol>
            {PLAYERS.slice(0, 4).map(({ who, score }, i) => (
              <li key={who}>
                <span>{i + 1}</span>
                <b>{who}</b>
                <span>{score}</span>
              </li>
            ))}
          </ol>
        </figure>
        <div>
          <h2>No server? Visitors see that scores aren't checked</h2>
          <p>A browser game can send its scores without a server, but then anyone can fake one. So the embed and the public page of that leaderboard always say “Not checked: the game sends these scores itself.” You can't turn that line off.</p>
          <p>You have to set a score limit, run codes and a minimum round time before a board accepts scores this way. Prizes and score cards only work on boards that get their scores from your server.</p>
          <p>
            You can add two more checks. With <a href="/docs/no-server#signed">signed scores</a>, an edited request is refused, though someone who takes your game apart can still find the signing key. Or the game sends a recording of the round, and the score <a href="/docs/no-server#proofs">waits until your own server says yes</a>. That check is as good as the one you write.
          </p>
          <p>
            <a href="/docs/no-server">Add a leaderboard without a backend</a>
          </p>
        </div>
      </section>

      <section className="part wrap" id="names">
        <div className="split">
          <div>
            <h2>Moderate player names with AI</h2>
            <p>ScoreRoost checks every name against a list of words. Turn on the AI check as well, and a model on Cloudflare looks at each new name. It catches most names that are bad everywhere. It misses many local swear words and it makes mistakes, so you have the last word. It never bans a player.</p>
            <p>
              It can also mark rude messages, and look at profile texts and avatars that your server sends, and at the titles of <a href="/player-levels">levels that players make</a>. Each <a href="/docs/checks">AI check</a> is off by default. We haven't measured how well these other checks work yet. Cloudflare gets the text or the picture without the player's ID, and can handle it outside the EU.
            </p>
            <p>
              Some players don't want to be on a public leaderboard at all. Add a switch to your game, and they can <a href="/docs/fair-play#hide-myself">hide themselves</a>.
            </p>
          </div>
          <Verdicts />
        </div>
      </section>

      <End title="Make cheating harder in your game" says="Turn on the checks in a test app and try to cheat. It has the same setup and none of your players." next={["/arcade-games", "/leaderboards", "/why"]} />
    </>
  ),
};
