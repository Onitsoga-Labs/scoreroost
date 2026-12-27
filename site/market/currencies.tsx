import { BOOST, BOUGHT, HAS, LINES, PAID, SHOP, SHORT, TIRED } from "./economy";
import { Egg } from "./eggs";
import { End, Marked, Opening, Sample, type Show } from "./frame";
import { CAP, CURVE, EACH, SHOWN, levelIn, saysOf, startsOf } from "./levels";

const START = 180;
const starts = startsOf(CURVE);
const at = levelIn(starts, START);
const [FLOOR, ROOF] = [82, 20]; // Where the first and the last step stand, in percent of the picture. The script has the same two.
const high = (level: number) => FLOOR - ((FLOOR - ROOF) * starts[level - 1]!) / starts[SHOWN - 1]!;
const wide = 100 / SHOWN;
const p = (value: number) => `${value.toFixed(2)}%`;
const says = saysOf(CURVE, START);

/** The steps as they stand without the script, which draws wires in place of the lines. The words are the same ones. */
const Stairs = () => (
  <svg id="stairs" width="100%" height="100%" overflow="visible" aria-hidden="true">
    <g className="still">
      {Array.from({ length: SHOWN }, (_, i) => (
        <g key={i}>
          <line x1={p(i * wide)} x2={p((i + 1) * wide)} y1={p(high(i + 1))} y2={p(high(i + 1))} />
          {i > 0 && <line className="riser" x1={p(i * wide)} x2={p(i * wide)} y1={p(high(i))} y2={p(high(i + 1))} />}
        </g>
      ))}
      <use href="#blue" x={p((at - 1 + (START - starts[at - 1]!) / (starts[at]! - starts[at - 1]!)) * wide)} y={p(high(at))} />
    </g>
    {Array.from({ length: SHOWN }, (_, i) => (
      <svg key={i} className={i < at ? "level got" : "level"} x={p(i * wide)} y={p(high(i + 1))} overflow="visible">
        <text className="is" x="2" y="26">
          <tspan>Level </tspan>
          {i + 1}
        </text>
        <text className="from" x="2" y="47">
          {starts[i]!.toLocaleString("en-US")}
        </text>
      </svg>
    ))}
  </svg>
);

/** An answer of the API with the lists that are empty on one line, and the others on lines of their own. */
const answer = (of: Record<string, unknown>) => {
  const words = (value: unknown) => JSON.stringify(value).replaceAll('":', '": ').replaceAll(',"', ', "').replaceAll("{", "{ ").replaceAll("}", " }").replace(' "balance"', '\n    "balance"');
  const fields = Object.entries(of).map(([name, value]) => ({ text: `"${name}": ${words(value).replace('"buy-sword"', '**"buy-sword"**')}`, long: Array.isArray(value) && value.length > 0 }));
  // A new line around each list that has something, and after the third and the fifth field.
  const ends = fields.map(({ long }, i) => long || fields[i + 1]?.long || i === 2 || i === 4);
  return `{\n${fields.map(({ text }, i) => `${!i || ends[i - 1] ? "  " : " "}${text}${i === fields.length - 1 ? "\n" : ends[i] ? ",\n" : ","}`).join("")}}`;
};
const time = (moment: string) => moment.slice(11, 16);

export const currencies: Show = {
  path: "/currencies",
  title: "In-game currency, XP and levels API | ScoreRoost",
  description: "Add coins, XP, levels and an item shop to your game. Set daily caps, tune the level curve and look up the reason for every balance change.",
  sky: "ember",
  files: ["currencies.css", "currencies.js"],
  body: (
    <>
      <Opening title="In-game currencies and XP, with a record of every change" lead="Set how players earn coins and XP, where each level starts and what things cost. ScoreRoost keeps the balances and logs the reason for every change." more={["/docs/points", "Currency and XP docs"]}>
        <div className="climb" id="climb">
          <div className="lane">
            <Stairs />
          </div>
        </div>
        <div className="wrap tune" id="tune">
          <p className="says">
            <b id="big">{says.big}</b> <span id="small">{says.small}</span>
          </p>
          <div className="play" hidden>
            <button className="button" type="button" id="day">
              Play a day, +50 XP
            </button>
            <button className="button" type="button" id="week">
              Play a week, +350 XP
            </button>
            <button className="button" type="button" id="over">
              Start over
            </button>
          </div>
          <div className="peg" hidden>
            <label htmlFor="first">XP to reach level 2</label> <output htmlFor="first" aria-live="off">{CURVE.first}</output>
            <input id="first" type="range" min="20" max="300" step="10" defaultValue={CURVE.first} />
          </div>
          <div className="peg" hidden>
            <label htmlFor="growth">Growth per level</label> <output htmlFor="growth" aria-live="off">{CURVE.growth}%</output>
            <input id="growth" type="range" min="0" max="100" step="5" defaultValue={CURVE.growth} />
          </div>
          <p className="note">
            This player earns {CAP} XP a day. Change the curve and see how long each level takes them. Get it right before launch, because the curve is locked once players have XP. The{" "}
            <a href="/simulator">game economy simulator</a> can run your numbers for up to 90 simulated days.
          </p>
          <p className="sr" id="said" role="status" />
        </div>
      </Opening>

      <section className="part wrap daily">
        <h2>Cap daily rewards, so grinding doesn't pay</h2>
        <ol className="paid" aria-label="XP for each of seven puzzles on one day">
          {PAID.map((paid, i) => (
            <li key={i} className={paid ? undefined : "none"}>
              {paid ? `+${paid}` : "0"}
            </li>
          ))}
        </ol>
        <div className="under">
          <p>With a daily cap, 100 puzzles in one day earn the same XP as five. The sixth is just for fun. You can also set a cooldown between two rewards.</p>
          <Sample what="In the settings of the currency">{`"earn": [{ "on": "puzzle_done", "each": ${EACH}, **"day_cap": ${CAP}** }]`}</Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="split receipt">
          <div>
            <h2>“Where did my coins go?”</h2>
            <p>When a player asks, you can look it up. Every balance change is logged with its amount, reason and time, and the log goes back 400 days.</p>
            <p>Balances can't go below zero. If your server tries to spend more than a player has, the call fails and nothing is taken.</p>
            <p>
              To show coins and levels in your game, read <a href="/docs/reference#get-progress">the player's progress</a>. One call returns every balance and level, along with streaks and achievements.
            </p>
          </div>
          <div>
            <table>
              <caption>One player's coin history, newest first</caption>
              <thead className="sr">
                <tr>
                  <th scope="col">Change</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Time</th>
                </tr>
              </thead>
              <tbody>
                {LINES.map(({ amount, reason, at }) => (
                  <tr key={reason}>
                    <td>{amount > 0 ? `+${amount}` : `−${-amount}`}</td>
                    <td>
                      <code>{reason}</code>
                    </td>
                    <td>{time(at)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>{HAS}</td>
                  <td colSpan={2}>coins left</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      <section className="part wrap shop">
        <div className="head">
          <h2>Sell items for coins with one rule</h2>
          <p>One event checks the price, takes the coins and hands over the sword. If the player can't afford it, nothing changes.</p>
        </div>
        <div className="sold">
          <Sample what="In the body of POST /v1/setup">{SHOP}</Sample>
          <div>
            <Sample what="Response to buy_sword, from a player with 120 coins">{answer(BOUGHT)}</Sample>
            <Sample what="Response to a second buy_sword, with 20 coins left">{answer(SHORT)}</Sample>
            <p className="quiet">
              If <code>buy-sword</code> is listed under <code>rules</code>, the player has the sword. The docs build <a href="/docs/rules#shop">an item shop</a> step by step.
            </p>
            <p className="quiet">
              If players should own, stack or wear what they buy, set up <a href="/items">items</a> instead. Coins that players can't buy with real money can also be the <a href="/tournaments">entry fee of a tournament</a>.
            </p>
            <p className="quiet">
              ScoreRoost doesn't take payments. If you sell something in the App Store or on Google Play, it can <a href="/items#purchases">check that purchase</a> and hand over the coins or the item.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="energy">
          <div>
            <h2>Energy that refills while players are away</h2>
            <p>
              Here a level costs one energy, and one comes back every 30 minutes, up to five. The player's progress includes the time of the next refill, so your game can show a countdown. The docs have <a href="/docs/rules#energy">the whole energy setup</a>.
            </p>
          </div>
          <div>
            <div className="bars" aria-hidden="true">
              {Array.from({ length: TIRED.most }, (_, i) => (
                <i key={i} className={i < TIRED.value ? "full" : undefined} />
              ))}
            </div>
            <p className="left">
              <b>
                {TIRED.value} of {TIRED.most}
              </b>{" "}
              <span>next one at {time(TIRED.next_at)}</span>
            </p>
            <pre>
              <Marked>{`"value": ${TIRED.value}, "most": ${TIRED.most}, "next_at": **"${TIRED.next_at}"**`}</Marked>
            </pre>
          </div>
        </div>
      </section>

      <section className="part wrap luck">
        <h2>A pity timer: lose nine draws, win the tenth</h2>
        <ol className="draws" aria-label="Ten draws by one player: nine losses, then a win">
          {Array.from({ length: 10 }, (_, i) => (
            <li key={i} className={i < 9 ? "lost" : undefined}>
              <Egg blue={i === 9} />
              <span>{i < 9 ? i + 1 : "Win"}</span>
            </li>
          ))}
        </ol>
        <p>
          Your server runs the draw, and ScoreRoost counts the losses in a row. Once the count reaches nine, your server makes the next draw a win and a rule resets the count. Here's <a href="/docs/rules#draw">the full pity timer rule</a>.
        </p>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Run a double XP weekend</h2>
            <p>Set the start and end times, then go home on Friday. It ends by itself, and your daily cap still applies all weekend.</p>
          </div>
          <div>
            <div className="double" aria-hidden="true">
              <p>
                <b>10</b> <span>Friday</span>
              </p>
              <p>
                <b>20</b> <span>Saturday and Sunday</span>
              </p>
              <p>
                <b>10</b> <span>Monday</span>
              </p>
            </div>
            <Sample what="In the settings of the currency">{`"boost": {\n  "times": **${BOOST.times}**,\n  "starts": "${BOOST.starts}",\n  "ends": "${BOOST.ends}"\n}`}</Sample>
          </div>
        </div>
      </section>

      <End title="Set up your first currency" says={<>Define it, send an event and look up the balance. Or describe your economy to your coding agent and <a href="/agents">let it set up the currencies over MCP</a>.</>} next={["/items", "/simulator", "/achievements"]} />
    </>
  ),
};
