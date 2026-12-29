import { forAdults } from "../../worker/children";
import { CRASHES as LIMITS, CRASH_DAYS, EXPERIMENTS } from "../../worker/numbers";
import { MOST_LANGUAGES } from "../../worker/messages";
import { Sign } from "../layout";
import { outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { CRASHES, NEXT, REPORT, RULES, START, STARTS, VERSIONS, countInWords, countsOf, crowdOf, resultOf, valueText } from "./trial";
import { Untried } from "./untried";

const [a, b] = countsOf(START);

const STATES = {
  fixed: { sign: "done", word: "Fixed in 1.10.0", says: "Only older versions still report it." },
  again: { sign: "warning", word: "Open again", says: "You marked it as fixed in 1.10.0. Then 1.10.1 reported it." },
  new: { sign: "crash", word: "New", says: "First reported by 1.10.1." },
} as const;

/** The reports of one crash on their wire. The lines of the versions run through all three. */
const Reports = ({ of: { state, reports } }: { of: (typeof CRASHES)[number] }) => (
  <svg width="100%" height="100%" overflow="visible" aria-hidden="true">
    {VERSIONS.map((version, i) => (
      <line key={version} className="version" x1={`${12.5 + 25 * i}%`} x2={`${12.5 + 25 * i}%`} y1="0" y2="100%" />
    ))}
    <line x1="0" x2="100%" y1="76%" y2="76%" />
    {reports.map(([version, count]) => (
      <svg key={version} x={`${12.5 + 25 * VERSIONS.indexOf(version)}%`} y="76%" overflow="visible">
        <g>
          {Array.from({ length: count }, (_, i) => (
            <use key={i} href={state === "again" && version === "1.10.1" ? "#blue" : "#shell"} x={(i - (count - 1) / 2) * 17} />
          ))}
        </g>
      </svg>
    ))}
  </svg>
);
const inWords = (reports: [string, number][]) => reports.map(([version, count], i) => (i ? `${count} from ${version}` : `${count} ${count === 1 ? "report" : "reports"} from version ${version}`)).join(" and ");

/** The two crowds as they stand without the script, for a wide window and for a phone. live-ops.css gives a lane the same shape. */
const SIZES = { wide: [1152, 96], narrow: [335, 120] } as const;
type Size = keyof typeof SIZES;
const Shells = () => (
  <svg className="defs" width="0" height="0" aria-hidden="true">
    <defs>
      {(Object.keys(SIZES) as Size[]).map((size) => {
        const [w, h] = SIZES[size];
        const { rows, pitch, high, at } = crowdOf(START.players, w, h);
        return ["done", "other"].map((kind) => (
          <g key={size + kind}>
            <path id={`${size}-${kind}`} d={outline(high)} fill={kind === "done" ? "url(#egg-light)" : "url(#shell-light)"} />
            <pattern id={`${size}-${kind}s`} width={pitch} height={h} patternUnits="userSpaceOnUse">
              {Array.from({ length: rows }, (_, i) => rows - 1 - i).map((i) => (
                <use key={i} href={`#${size}-${kind}`} x={at(i)[0]} y={h + at(i)[1]} />
              ))}
            </pattern>
          </g>
        ));
      })}
    </defs>
  </svg>
);
function Crowd({ size, did }: { size: Size; did: number }) {
  const [w, h] = SIZES[size];
  const { rows, pitch, at } = crowdOf(START.players, w, h);
  const all = START.players;
  // Whole columns are one tile each. The column where the color changes and the last one have eggs of their own.
  const [blue, from, to] = [Math.floor(did / rows), Math.ceil(did / rows), Math.floor(all / rows)];
  const single = [...Array(all).keys()].filter((i) => (i >= blue * rows && i < from * rows) || i >= to * rows).reverse();
  return (
    <svg className={`still ${size}`} viewBox={`0 0 ${w} ${h}`} overflow="visible" aria-hidden="true">
      <rect width={blue * pitch} height={h} fill={`url(#${size}-dones)`} />
      <rect x={from * pitch} width={(to - from) * pitch} height={h} fill={`url(#${size}-others)`} />
      {single.map((i) => (
        <use key={i} href={`#${size}-${i < did ? "done" : "other"}`} x={at(i)[0]} y={h + at(i)[1]} />
      ))}
      <line x1="0" x2={w} y1={h} y2={h} />
    </svg>
  );
}

const RULES_OF_A_TEST: [title: string, says: string][] = [
  ["Who gets B?", "It's worked out from the player's ID, so the same ID gets the same variant for the whole test. ScoreRoost doesn't store who had which."],
  ["What can I count?", `Players who do an action, players who earn an achievement or finish a quest, or new players who come back on a day you pick, up to day ${EXPERIMENTS.back} after their first. Each player ID counts once.`],
  ["What happens when B wins?", "If only your server sent what was counted, B's values go live by themselves. If your game sent any of it, or could have, nothing changes until you press a button, because a changed game can send anything."],
  ["What if B crashes at the start?", "Then fewer players may show up in B than in A. If the gap is too large for chance, the result says that the numbers are unequal and that you should look for crashes."],
  ["How big can a test be?", `It can have 2 to ${EXPERIMENTS.variants + 1} variants and run for ${EXPERIMENTS.days.least} to ${EXPERIMENTS.days.most} days, on all your players or on part of them, from ${EXPERIMENTS.share.least}% up. You can have ${EXPERIMENTS.open} tests planned or running at a time.`],
];

export const liveOps: Show = {
  path: "/live-ops",
  title: "Crash reports, A/B tests and forced updates | ScoreRoost",
  description: "See how often each crash happens, A/B test a setting such as enemy speed, and tell old versions to update. Plain HTTP, in your own Cloudflare account.",
  sky: "ember",
  files: ["live-ops.css", "live-ops.js"],
  body: (
    <>
      <Opening
        title="Crash reports, A/B tests and update prompts for your game"
        lead="Your game reports a crash, and ScoreRoost counts reports of the same crash together, by version. It can also run an A/B test on a setting such as enemy speed, and tell players on an old version to update."
        more={["/docs/health", "Crash report docs"]}
      >
        <figure className="reports wrap">
          <ol>
            {CRASHES.map((one) => {
              const { sign, word, says } = STATES[one.state];
              return (
                <li key={one.name}>
                  <div>
                    <code>
                      {one.name}: <span>{one.frame}</span>
                    </code>
                    <p>
                      <b>
                        <Sign of={sign} /> {word}
                      </b>
                    </p>
                    <p>{says}</p>
                    <p className="sr">{inWords(one.reports)}.</p>
                  </div>
                  <div className="from">
                    <p aria-hidden="true">
                      {VERSIONS.map((version) => (
                        <span key={version}>{version}</span>
                      ))}
                    </p>
                    <Reports of={one} />
                  </div>
                </li>
              );
            })}
          </ol>
          <figcaption>Each egg is one crash report, on the version that sent it. The blue one opened a fixed crash again. These reports are made up.</figcaption>
        </figure>
        <div className="wrap not-yet">
          <Untried of="health" />
        </div>
      </Opening>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Reports of the same crash are counted together</h2>
            <p>Your game sends a report with its public key, so you don't need a server. ScoreRoost looks at the kind of error and the top of the stack trace, and adds the report to a crash it already knows or starts a new one.</p>
            <p>You see each crash with its counts by day, version and platform, and a sample report from each of the last {LIMITS.samples} versions that had it. You can mark one as fixed in a version, or ignore it.</p>
            <p>A button copies one crash, or up to 10, for your coding agent. Paste it to the agent that has your code, and it can look for the cause. Over <a href="/docs/mcp">MCP</a>, the agent looks up the counts and marks the crash as fixed.</p>
            <p>Before a report is stored, email addresses, IP addresses, long keys, long numbers and user names in file paths are masked. It can't spot a real name or a short player ID, so don't put one in an error message.</p>
          </div>
          <div>
            <h3 className="asks">Is the next report the same crash?</h3>
            <dl className="same">
              {NEXT.map(({ what, same }) => (
                <div key={what}>
                  <dt>{what}</dt>
                  <dd>
                    <Sign of={same ? "done" : "add"} /> {same ? "Same crash" : "New crash"}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="small">If the stack trace has no function names, or only one line, the message decides.</p>
            <Sample what="Your game sends this, at its next start after a crash">{`POST /v1/public/PUBLIC_KEY/crashes\n\n${JSON.stringify(REPORT, null, 2)}`}</Sample>
            <Sample what="The webhook crash.opened, when a fixed crash comes back">
              {`{\n  "type": "crash.opened",\n  "created_at": "2027-01-14T18:20:00.000Z",\n  "data": {\n    "crash": "4be07d1c92fa6b35", "kind": "crash",\n    "version": **"1.10.1"**, "platform": "android",\n    "again": **1**\n  }\n}`}
            </Sample>
            <p className="small">
              Your server gets this webhook once for a new crash that it lists, and once each time a fixed one comes back. <a href="/docs/health#crashes">The crash report docs</a> have code for a web game and for Unity.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Test a change on some of your players</h2>
          <p>Some players get enemies at speed 5, as before. Others get speed 4. ScoreRoost counts how many in each group finish a level, and gives you one result after the last day. If the numbers are too close, it says so.</p>
        </div>
        <div className="trial" id="trial">
          <Shells />
          {(
            [
              ["a", "A, enemy speed 5, as it was", a],
              ["b", "B, enemy speed 4", b],
            ] as const
          ).map(([key, name, counts]) => (
            <div key={key}>
              <p className="variant">
                <b>{name}</b> <span id={`count-${key}`}>{countInWords(counts)}</span>
              </p>
              <div className="lane" data-lane={key}>
                <Crowd size="wide" did={counts.did} />
                <Crowd size="narrow" did={counts.did} />
              </div>
            </div>
          ))}
          <div className="ended">
            <p className="result" id="result">
              {resultOf(START)}
            </p>
            <div className="set" hidden>
              <div className="peg">
                <label htmlFor="players">Players in each variant</label>{" "}
                <output htmlFor="players" aria-live="off">
                  {START.players}
                </output>
                <input id="players" type="range" min="40" max="800" step="40" defaultValue={START.players} aria-valuetext={valueText.players(START.players)} />
              </div>
              <div className="peg">
                <label htmlFor="share">Players who finish a level with B</label>{" "}
                <output htmlFor="share" aria-live="off">
                  {START.share}%
                </output>
                <input id="share" type="range" min="5" max="35" defaultValue={START.share} aria-valuetext={valueText.share(START.share)} />
              </div>
              <p>Each egg is one player, and the blue ones finished a level. Set B to 20%: with 400 players that isn't a clear result, and with 800 it is.</p>
            </div>
            <p className="sr" id="said" role="status" />
          </div>
        </div>
        <p className="after">While a test runs you see the counts, but no winner. If you check every day and stop as soon as B looks better, you can end up with a difference that was only chance.</p>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Set up a test on a value in your live config</h2>
            <p>
              <a href="/docs/no-server#config">Live config</a> holds the values that your game reads when it starts. If it already reads <a href="/docs/health#read">each player's own values</a>, a test needs no new build. You can test any value that's the same for everyone now.
            </p>
            <Sample what="In the body of POST /v1/setup">
              {`{\n  "experiments": [{\n    "key": "slower_enemies",\n    "title": "Slower enemies",\n    "variants": [**{ "enemy_speed": 4 }**],\n    "goal": { "action": "level_done" },\n    "starts": "2027-01-11",\n    "days": ${EXPERIMENTS.days.usual}\n  }]\n}`}
            </Sample>
            <p className="small">Variant A is always what you have now, so you don't send it. In the API, A/B tests are called experiments.</p>
          </div>
          <div>
            <dl className="rules">
              {RULES_OF_A_TEST.map(([title, says]) => (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>{says}</dd>
                </div>
              ))}
            </dl>
            <p className="small">
              <a href="/docs/health#result">The A/B test docs</a> explain each result.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>Tell old versions of your game to update</h2>
          <p>You set the oldest version that may still play and the newest one that's out, for each platform. When your game reads its live config, it sends its own version and learns if it's too old.</p>
        </div>
        <table className="team">
          <caption>
            iOS, with {RULES.oldest} as the oldest version and {RULES.newest} as the newest
          </caption>
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Your game gets</th>
              <th scope="col">What it can do with it</th>
            </tr>
          </thead>
          <tbody>
            {STARTS.map(({ version, state, todo }) => (
              <tr key={version}>
                <th scope="row">{version}</th>
                <td>
                  <b>Your game gets</b> <code>{state}</code>
                </td>
                <td>
                  <b>What it can do with it</b> {todo}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small">1.10 is newer than 1.9 here. Versions are compared number by number, not as text.</p>
        <div className="pair">
          <Sample what="Your game asks when it starts">{`GET /v1/public/PUBLIC_KEY/config\n  ?platform=ios\n  &version=1.9.2\n  &language=en`}</Sample>
          <Sample what="Response">
            {`{\n  "values": { "enemy_speed": 5 },\n  "update": {\n    "state": **"offer"**,\n    "newest": "${RULES.newest}",\n    "text": "There's a new version.",\n    "store": "https://store.example.com/your-game"\n  }\n}`}
          </Sample>
        </div>
        <div className="cases">
          <div>
            <h3>You write the text</h3>
            <p>Write it in up to {MOST_LANGUAGES} languages. The store link comes from your app's profile. If you set no text, your game shows its own.</p>
          </div>
          <div>
            <h3>You can refuse calls from old versions</h3>
            <p>
              It's off by default. Once it's on, a game that sends its version in the <code>Game-Version</code> header gets <code>update_required</code> when it sends a score from a version that's too old. Reading still works, and so do deleting a player's data, saying no to something and sending in a purchase. <a href="/docs/health#refuse">The game version docs</a> show the header.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What to ask players, and what to tell them</h2>
            <p>All three are off until you turn them on.</p>
            <p>
              {forAdults("some")} Crash reports and A/B tests are two of them. <a href="/docs/privacy#children">See the full list</a>.
            </p>
          </div>
          <div className="tell">
            <div>
              <h3>Crash reports: ask first</h3>
              <p>Ask in your game before it sends anything, or show a Send button after a crash. The game has to work the same if they decline. A report has no field for a player, and one with an extra field is refused. If the browser sends Do Not Track or Global Privacy Control, the report is dropped.</p>
              <p>
                Sample reports are deleted after {CRASH_DAYS.sample} days. The kind of error, its place in the code and the counts are deleted {CRASH_DAYS.counts} days after the last report, or sooner.
              </p>
            </div>
            <div>
              <h3>A/B tests: put it in your privacy notice</h3>
              <p>Players can opt out, and from then on they get the usual values. One opt-out covers A/B tests and player segments. If a test counts an action, an achievement or a quest, ScoreRoost keeps a mark that a player did it, and deletes the mark after the day the test was due to end.</p>
              <p>Don't test prices, the chance to win or anything else that costs a player money.</p>
            </div>
            <div>
              <h3>Game versions: nothing to ask</h3>
              <p>Your game sends its version and platform when it reads live config. ScoreRoost compares them with your settings and stores neither.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>When you still need a crash reporting service</h2>
            <p>ScoreRoost counts crashes and shows you samples. A crash reporting service does more, and you can use one beside it.</p>
          </div>
          <div>
            <ul className="lacks">
              <li>It doesn't turn memory addresses into function names. There's no upload for symbol files or source maps, so send names if your engine has them.</li>
              <li>It doesn't ask for the device model, the system version, logs or screenshots.</li>
              <li>It doesn't tell you what share of players had no crash, because a report doesn't say whose it is.</li>
              <li>It doesn't count every report. From 100 a day, a crash's count is an estimate, and reports over the hourly limits are dropped.</li>
              <li>It doesn't list every new crash. An app takes {LIMITS.fresh} new ones an hour, and {LIMITS.visitor.fresh} a day from the same visitor. The rest are counted together under <code>other</code>, without a sample or a webhook of their own.</li>
              <li>It doesn't email you about a crash. You get a webhook, and you see the crash in your app.</li>
              <li>It doesn't deliver your update, the store does. A changed game can also send any version it likes, so this won't stop a cheater.</li>
              <li>It has no SDK. You copy the code from the docs, and nobody has run that code in a real game yet.</li>
            </ul>
          </div>
        </div>
      </section>

      <End title="Send your first crash report" says="Turn crash reports on in a test app, send one from your game and look at it in your dashboard." next={["/arcade-games", "/simulator", "/your-cloud"]} />
    </>
  ),
};
