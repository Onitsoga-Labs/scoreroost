import { cupInWords } from "../../worker/app-object/tournament";
import { forAdults } from "../../worker/children";
import { CUP_DAYS } from "../../worker/end-dates";
import { TOURNAMENTS } from "../../worker/numbers";
import { ALL_CALLS, APP } from "../../worker/reference";
import { setup } from "../../worker/schemas";
import { count } from "../features";
import { T } from "../layout";
import { BEGIN, GAMES, HERE, MATCHES, ME, PLAYERS, SEEDS, SETUP, TIMES, codeOf, endOf, labelOf, sidesOf, winsOf } from "./bracket";
import { Egg, outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { Untried } from "./untried";

const cup = setup.parse(JSON.parse(SETUP.replaceAll("**", ""))).tournaments![0]!;

/* ---- The bracket of the opening ---- */

type Wire = { round: number; y: number; seed: number | null; wins: number | null; note?: string; won: boolean; stands: boolean };
/** Where the wire of one side is, in percent: the first round has eight, and each later one starts in the middle of a pair. */
const highOf = (round: number, i: number) => 10 + 12 * (2 ** (round - 1) * (i + 0.5) - 0.5);
const WIRES: Wire[] = MATCHES.flatMap(({ match, a, b, wins, goes, how }) => {
  const [round, slot] = match.split("-").map(Number) as [number, number];
  return [a, b].map((seed, i): Wire => ({
    round, y: highOf(round, (slot - 1) * 2 + i), seed, won: seed === goes, stands: seed !== null && seed !== goes, wins: how === "played" ? wins[i]! : null,
    note: how === "bye" && seed ? "Free win" : how === "no_show" && seed !== goes ? "Didn't check in" : undefined,
  }));
});
const winner = MATCHES.at(-1)!.goes;
const NAMES = ["Round 1", "Semifinals", "Final", "Winner"];
const p = (n: number) => `${+n.toFixed(2)}%`;
const left = (round: number) => (round - 1) * 26;
const Bird = ({ seed, x, y, high, gone }: { seed: number; x: string; y: string; high: number; gone?: boolean }) => (
  <svg x={x} y={y} overflow="visible">
    <path className={gone ? "gone" : undefined} d={outline(high)} fill={seed === ME ? "url(#egg-light)" : "url(#shell-light)"} />
  </svg>
);

/** From left to right. Every player stands on the last wire they reached. */
const Bracket = () => (
  <svg className="wide" width="100%" height="100%" overflow="visible" aria-hidden="true">
    {WIRES.map(({ round, y, seed, wins, note, won, stands }) => (
      <g key={`${round} ${y}`}>
        <line className={seed ? undefined : "free"} x1={p(left(round))} x2={p(left(round + 1))} y1={p(y)} y2={p(y)} />
        {stands && <Bird seed={seed!} x={p(left(round) + 3)} y={p(y)} high={22} gone={note !== undefined} />}
        <text className="who" x={p(left(round) + 6)} y={p(y)} dy="-0.5em">
          {seed ? (
            <>
              <tspan className="seed">{seed}</tspan> {PLAYERS[seed]}
            </>
          ) : (
            "No player"
          )}
        </text>
        {wins !== null && (
          <text className={won ? "wins won" : "wins"} x={p(left(round + 1) - 1.5)} y={p(y)} dy="-0.5em">
            {wins}
          </text>
        )}
        {note && (
          <text className="note" x={p(left(round) + 6)} y={p(y)} dy="1.3em">
            {note}
          </text>
        )}
      </g>
    ))}
    {MATCHES.map(({ match }) => {
      const [round, slot] = match.split("-").map(Number) as [number, number];
      const x = p(left(round + 1));
      return <line key={match} x1={x} x2={x} y1={p(highOf(round, slot * 2 - 2))} y2={p(highOf(round, slot * 2 - 1))} />;
    })}
    {/* It runs on to the edge of the window. */}
    <line x1={p(left(4))} x2="200%" y1={p(highOf(4, 0))} y2={p(highOf(4, 0))} />
    <Bird seed={winner} x={p(left(4) + 5)} y={p(highOf(4, 0))} high={34} />
    <text className="who me" x={p(left(4) + 10)} y={p(highOf(4, 0))} dy="-0.45em">
      <tspan className="seed">{winner}</tspan> {PLAYERS[winner]}
    </text>
  </svg>
);

/** On a phone it goes from the bottom to the top. One wire is one match, with where it starts and how wide it is. It ends over the middles of the two below it. The last one is the winner's. */
const TURNED = [
  { y: 88, wires: [[1, 22], [26, 22], [52, 22], [77, 22]] },
  { y: 62, wires: [[12, 25], [63, 25]] },
  { y: 37, wires: [[24.5, 51]] },
  { y: 13, wires: [[42, 16]] },
] as const;
const middle = ([x, wide]: readonly [number, number]) => x + wide / 2;
const Turned = () => (
  <svg className="tall" width="100%" height="100%" overflow="visible" aria-hidden="true">
    {TURNED.flatMap(({ y, wires }, i) =>
      wires.map((wire, slot) => {
        const [x, wide] = wire;
        const match = MATCHES.find((one) => one.match === `${i + 1}-${slot + 1}`);
        const above = TURNED[i + 1];
        const seats = match ? ([[match.a, 0.28], [match.b, 0.72]] as const) : ([[winner, 0.5]] as const);
        return (
          <g key={`${i} ${slot}`}>
            <line x1={p(x)} x2={p(x + wide)} y1={p(y)} y2={p(y)} />
            {above && <line x1={p(middle(wire))} x2={p(middle(wire))} y1={p(y)} y2={p(above.y)} />}
            {seats.map(([seed, at]) =>
              seed === null ? null : (
                <g key={seed}>
                  {seed !== match?.goes && <Bird seed={seed} x={p(x + wide * at)} y={p(y)} high={seed === ME ? 34 : 22} gone={match?.how === "no_show"} />}
                  {/* The pole of the winner would run through a name in the middle. */}
                  <text className={seed === ME ? "under me" : "under"} x={p(x + wide * at)} y={p(y)} dx={match ? undefined : "1.6em"} dy="1.35em">
                    {seed === ME ? "You" : seed}
                  </text>
                </g>
              ),
            )}
          </g>
        );
      }),
    )}
  </svg>
);

/* ---- The match to play with ---- */

const first = endOf(BEGIN);
const wins = winsOf(BEGIN);
const spoken = (games: readonly [number, number]) => `${games[0]} to ${games[1]}`;
const Duel = () => (
  <div className="duel" id="duel" aria-hidden="true">
    {(["a", "b", "next"] as const).map((of) => (
      <i key={of} data-wire={of} />
    ))}
    {sidesOf(BEGIN).map((who, i) => (
      <div key={i} className={i ? "side b" : "side a"} data-side={i}>
        <p>
          <span className="seed">{SEEDS[i]}</span> <b>{labelOf(who)}</b>
        </p>
        <span className="wins" hidden={BEGIN.here !== "both"}>
          {wins[i]}
        </span>
        <small hidden={who === "you"}>Not here</small>
      </div>
    ))}
    <span className="bird them none">
      <Egg />
    </span>
    <span className="bird you">
      <Egg blue />
    </span>
    <p className="through" id="through">
      You
    </p>
    <small className="next">Next round</small>
  </div>
);

const Pick = ({ name, legend, hint, options, shut }: { name: string; legend: string; hint?: string; options: [value: string | number, label: string, spoken?: string][]; shut?: boolean }) => (
  <fieldset className="pick" id={`pick-${name}`} disabled={shut}>
    <legend>
      {legend} {hint && <small>{hint}</small>}
    </legend>
    <div>
      {options.map(([value, label, spoken]) => (
        <label key={value}>
          <input type="radio" name={name} value={value} defaultChecked={value === BEGIN[name as keyof typeof BEGIN]} aria-label={spoken} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  </fieldset>
);

const DECIDES: [title: string, says: string][] = [
  ["More games won", "In a best of 3, one win is enough if the other player has none."],
  ["Tied, and only one checked in", "The player who's there goes through, even against a better seed."],
  ["Tied, and both are there", "In a bracket the better seed goes through. In Swiss rounds the match is a draw."],
  ["Nobody checked in and no game was played", "Nobody goes through, and the next opponent gets a free win."],
];

/* ---- The three kinds ---- */

const { players, lasts, rounds } = TOURNAMENTS;
const COLUMNS = ["How it works", "Good for", "Players", "Length", "Your server sends"];
const KINDS: [name: string, ...cells: string[]][] = [
  ["Score contest", "Everyone plays in the same time window. The best score wins, or the highest total.", "Puzzle, arcade and racing games", `Up to ${count(players.score)}`, `${lasts.least} minutes to ${lasts.most / 1440} days`, "Scores, to a leaderboard you already have"],
  ["Bracket", "Lose a match and you're out. It's a single-elimination bracket with seeds.", "One-on-one games with a clear winner", `Up to ${players.matches}`, "Each match is best of 1, 3, 5 or 7", "Who won each game"],
  ["Swiss rounds", "Nobody is out after a loss. Each round pairs players with about the same number of points.", "One-on-one games where a loss shouldn't end the evening", `Up to ${players.matches}`, `Up to ${rounds} rounds`, "Who won each game"],
];

/* ---- Coins ---- */

const fee = cup.fee!.amount;
const coinsAt = (place: number) => cup.prizes.find(({ to }) => to >= place)?.gives.reduce((sum, gift) => sum + ("currency" in gift ? gift.amount : 0), 0) ?? 0;
const PLACES: [name: string, place: number, players: number][] = [["1st", 1, 1], ["2nd", 2, 1], ["3rd, two players", 3, 2], ["5th, three players", 5, 3]];
const entered = PLACES.reduce((sum, [, , players]) => sum + players, 0);
/** What the seven of the opening pay, and what they get. */
export const POOL = { paid: entered * fee, given: PLACES.reduce((sum, [, place, players]) => sum + players * coinsAt(place), 0) };
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${count(Math.abs(n))}`;

/* ---- The calls ---- */

const callOf = (id: string) => ALL_CALLS.find((call) => call.id === id)!;
const EDITION = (callOf("get-tournament").example as unknown as { params: { id: string } }).params.id;
const pathOf = (id: string) => callOf(id).path.replace(":key", "PUBLIC_KEY").replace(":id", EDITION).replace(":match", "1-2");
/** What the engine answers in this cup. test/market-tournaments.test.ts compares them. */
export const JOINED = `{ "in": true, "already": false, "players": ${entered}, **"balance": 70** }`;
export const GAME = `{ "game": 1, "winner": "u_1001" }`;
export const COUNTED = `{ "duplicate": false, "match": "1-2",\n  **"wins": [0, 1]**, "winner": null, "how": null }`;

const LACKS = [
  <>
    There are no team tournaments. For a contest between teams, use a <a href="/docs/teams">team leaderboard</a> with a start and an end date.
  </>,
  "There's no double elimination, no group stage and no match for third place.",
  "Results never come from the game itself. Every format needs a server of yours, and a contest can't use a leaderboard that takes unchecked scores from the game.",
  "There's no prize pool made of entry fees, and no real money.",
  <>
    There's no embed that draws a bracket. The docs have <a href="/docs/tournaments">a script that lists the matches</a> on your own page.
  </>,
  "It can't tell when one person enters with two accounts. You can require a level or another number to enter.",
  <>
    When a <a href="/docs/cost">spending limit</a> for the day is reached, results are refused until midnight UTC. An open round then gets its full time again. A bracket or Swiss tournament that would start over an hour late is canceled, and entry fees go back.
  </>,
  forAdults("tournaments"),
];

export const tournaments: Show = {
  path: "/tournaments",
  title: "Tournament API for games: brackets and Swiss | ScoreRoost",
  description: "Score contests, brackets and Swiss rounds, with entry fees and prizes in your game's coins. Your server sends results, and no-shows can't stop a round.",
  sky: "ember",
  files: ["tournaments.css", "tournaments.js"],
  body: (
    <>
      <Opening
        title="Run a tournament in your game every week"
        lead="Set up a bracket, Swiss rounds or a score contest once, and it repeats every day or every week. Players can pay an entry fee in your game's coins. Your server says who won. ScoreRoost pairs the players, moves on when a match runs out of time and pays the prizes."
        more={["/docs/tournaments", "Tournament docs"]}
        beside={
          <div className="cup">
            <ol className="heads" aria-hidden="true">
              {NAMES.map((name, i) => (
                <li key={name}>
                  {name} <span>{TIMES[i]}</span>
                </li>
              ))}
            </ol>
            <div className="tree">
              <Bracket />
              <Turned />
            </div>
            <ol className="sr" aria-label="A bracket with seven players">
              <li>Round 1: Harrier, seeded first, has a free win. You beat Bunting 2 to 0. Swallow goes through because Ibis didn't check in. Godwit beats Parrot 2 to 1.</li>
              <li>Semifinals: You beat Harrier 2 to 1. Swallow beats Godwit 2 to 0.</li>
              <li>Final: You beat Swallow 2 to 1 and win.</li>
            </ol>
          </div>
        }
      >
        <div className="wrap told">
          <p>
            <span className="turned">Each number is a player's seed. </span>You're the blue one, seeded 5th of seven. Here every round takes its full 30 minutes, plus a 2-minute break. When all matches are over sooner, the next round starts sooner.
          </p>
          <Untried of="tournaments" />
        </div>
      </Opening>

      <section className="part wrap" id="ends">
        <div className="top">
          <h2>A match always ends, even if nobody shows up</h2>
          <p>Some players sign up and forget. Others lose their connection in the second game. You decide how long a round takes and how long players have to check in, and ScoreRoost decides the match when that time is over. This one is a best of 3 that starts at 18:00.<span id="try" hidden> Change what happens in it.</span></p>
        </div>
        <div className="bench">
          <p className="says">
            <b className="time" id="time">
              {first.time}
            </b>{" "}
            <b id="big">{first.big}</b> <span id="small">{first.small}</span>
          </p>
          <Duel />
        </div>
        <div className="picks" id="picks" hidden>
          <Pick name="here" legend="Who checked in" options={Object.entries(HERE)} />
          <Pick name="games" legend="Games won, you first" hint="Only if both checked in" options={GAMES.map((games, i) => [i, games.join("–"), spoken(games)])} shut={BEGIN.here !== "both"} />
          <Pick name="seed" legend="Your seed" options={SEEDS.map((seed) => [seed, `${seed}th`])} />
        </div>
        <p className="sr" id="said" role="status" />
        <div id="code">
          <Sample what="This match, when your game reads the tournament">{codeOf(BEGIN)}</Sample>
        </div>
        <h3 className="third">What decides when the time is up</h3>
        <dl className="lines">
          {DECIDES.map(([title, says]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{says}</dd>
            </div>
          ))}
        </dl>
        <p className="after">If your server sent the wrong winner, it can correct that until the break after that round ends. Check-in is off by default, and then only the round's time limit counts.</p>
      </section>

      <section className="part wrap" id="kinds">
        <h2>Score contest, bracket or Swiss rounds</h2>
        <table className="team">
          <thead>
            <tr>
              <th scope="col">Format</th>
              {COLUMNS.map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {KINDS.map(([name, ...cells]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {cells.map((cell, i) => (
                  <td key={i}>
                    <b>{COLUMNS[i]}</b>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="cases">
          <div>
            <h3>Seeds and free wins</h3>
            <p>Seed a bracket by a number you keep for each player, such as XP or a rating. The two best can only meet in the final. With seven players, the best one gets a free win in round 1. Without a number, the seeds are random.</p>
          </div>
          <div>
            <h3>Late scores in a contest</h3>
            <p>Your server says when a score happened. One from 18:59 still counts for a contest that closes at 19:00, even if it arrives at 19:03. Results are final {TOURNAMENTS.late} minutes after the end. If your app has reached its daily limit by then, it can take until an hour after midnight UTC.</p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="coins">
        <div className="split">
          <div>
            <h2>Entry fees and prizes in your game's coins</h2>
            <p>Set a fee, and it's taken when a player signs up. They get it back if they leave before the start, or if the tournament is canceled. That happens by itself when too few players sign up. If you limit how many coins a player can hold, they get the fee back up to that limit.</p>
            <p>
              Prizes are amounts you set. They're never made up of the fees, so check what each tournament adds to <a href="/currencies">your economy</a>. Here, seven players pay {POOL.paid} coins and the prizes come to {count(POOL.given)}.
            </p>
            <p>
              A prize can be coins, an <a href="/items">item</a> or an achievement. Each player is paid once.
            </p>
          </div>
          <div>
            <table className="money">
              <caption>One Friday Cup with seven players, in coins</caption>
              <thead>
                <tr>
                  <th scope="col">Place</th>
                  <th scope="col">Entry fee</th>
                  <th scope="col">Prize</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {PLACES.map(([name, place]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{signed(-fee)}</td>
                    <td>{coinsAt(place) ? signed(coinsAt(place)) : "None"}</td>
                    <td>{signed(coinsAt(place) - fee)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="after">The winner also gets the Champion achievement. Both players who lose a semifinal finish 3rd, because there's no match for third place.</p>
          </div>
        </div>
        <div className="never">
          <h3>Never for real money</h3>
          <p>Don't use tournaments for contests where players pay money to enter or can win something worth money. ScoreRoost refuses an entry fee in a currency that players can buy in your setup. It can't see what you sell somewhere else, so don't sell that currency there either.</p>
        </div>
      </section>

      <section className="part wrap" id="setup">
        <div className="head">
          <h2>Set it up once, and it runs every Friday</h2>
          <p>Sign-up opens a day before each start, every week, and you don't have to send anything again. Once a player has signed up, that tournament keeps its settings, and a change counts from the next one.</p>
        </div>
        <div className="asked">
          <div>
            <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
            <p className="after">It uses the coins, the XP and the Champion achievement from your setup. Starts are in UTC.</p>
          </div>
          <figure className="sample">
            <figcaption>A dry run with "check": true saves nothing and tells you what the setup will do</figcaption>
            <blockquote>
              <T>{cupInWords(cup, { rooms: [] })}</T>
            </blockquote>
          </figure>
        </div>
        <div className="cases">
          <div>
            <h3>Players sign up in your game</h3>
            <p>Your game calls this for a player who's signed in. The fee is taken in the same call, and a second call changes nothing. Your server can sign players up too.</p>
            <Sample what="Sign up from the game">{`curl -X PUT \\\n  -H "Authorization: Bearer $PLAYER_SECRET" \\\n  -H "Content-Type: application/json" -d '{}' \\\n  ${APP}${pathOf("guest-join-tournament")}`}</Sample>
            <Sample what="Response">{JOINED}</Sample>
          </div>
          <div>
            <h3>Your server sends each game</h3>
            <p>Results come from your server only, because a result leads to a prize. Send the same game twice and it still counts once.</p>
            <Sample what="Send who won game 1">{`curl -X POST \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${GAME}' \\\n  ${APP}${pathOf("tournament-result")}`}</Sample>
            <Sample what="Response">{COUNTED}</Sample>
          </div>
        </div>
        <p className="after">
          You get a <code>tournament.round</code> <a href="/docs/webhooks">webhook</a> with the matches to play and <code>tournament.ended</code> with the top ten. If you use ScoreRoost's <a href="/multiplayer">live rooms</a>, each game can be played in one, and your server still decides who won.
        </p>
      </section>

      <section className="part wrap" id="show">
        <div className="split">
          <div>
            <h2>Show players their next match</h2>
            <p>
              One call returns the players, the bracket and the results. With a <a href="/docs/player-tokens">player token</a> it also returns the player's own match: who they play, whether the opponent has checked in and when time runs out. It says when something changes next, so your game knows when to ask again.
            </p>
          </div>
          <dl className="edges">
            <div>
              <dt>The bracket is private by default</dt>
              <dd>Set the tournament to public, and anyone with your public key can read the players and results. Otherwise your game can only show players their own place and match, and only if they can sign up in the game.</dd>
            </div>
            <div>
              <dt>Players opt in to notifications first</dt>
              <dd>
                ScoreRoost can <a href="/notifications">send a push</a> when a match starts, but only to players who said yes to push. A reminder before the tournament starts only goes to players who also opted in to news. You write the texts.
              </dd>
            </div>
            <div>
              <dt>Tell players who can see them</dt>
              <dd>Opponents see each other's name, and in a public tournament anyone can see names and results. Say so next to the sign-up button. Players who hide themselves have no name in the bracket, and only their opponents still see it.</dd>
            </div>
            <div>
              <dt>Matches and results are deleted after {CUP_DAYS} days</dt>
              <dd>That's counted from the end of each tournament. If you delete a player earlier, the bracket no longer has their name.</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="part wrap" id="lacks">
        <h2>Limits to know before your first tournament</h2>
        <ul className="lacks">
          {LACKS.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </section>

      <End
        title="Run your first cup in a test app"
        says={
          <>
            Send the setup as a dry run and read what it will do. Or <a href="/agents">describe the contest to your coding agent</a> and let it write the setup over MCP.
          </>
        }
        next={["/multiplayer", "/leagues", "/currencies"]}
      />
    </>
  ),
};
