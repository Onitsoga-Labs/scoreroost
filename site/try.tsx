import { FREEZES, PLAYED, SAYS, answerOf, classOf, dateOf, inWords, runOf } from "./streak";

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });

/** Two weeks of a player, to try the rule of a streak. The build writes how they stand, and site/docs.ts counts again after each change. */
export function TryStreak() {
  const now = runOf(PLAYED);
  return (
    <section className="part try" aria-labelledby="try">
      <h2 id="try">
        <a href="#try">Try it</a>
      </h2>
      <p>Two weeks of a made-up player's daily streak. The blue day is today.</p>
      <p className="needs-script">Click a day to remove it or add it back, and watch the streak change.</p>
      <fieldset disabled>
        <legend className="sr">Days on which the player played</legend>
        {now.days.map(({ run, is }, i) => (
          <label key={i} className={classOf(now.days, i)}>
            <span className="egg" aria-hidden="true">
              <b>{run}</b>
            </span>
            <input type="checkbox" defaultChecked={PLAYED[i]} />
            <span className="date">
              {WEEKDAY.format(new Date(dateOf(i)))} {Number(dateOf(i).slice(8))}
            </span>
            <span className="what">{SAYS[is]}</span>
          </label>
        ))}
      </fieldset>
      <div className="told">
        <div>
          <p className="tell" role="status">
            {inWords(now)}
          </p>
          <p className="quiet">
            Players start with {FREEZES.start} freeze, earn one for every {FREEZES.earn_every} days in a row, and can hold up to {FREEZES.max}.
          </p>
          <button className="button needs-script" type="button">
            Reset
          </button>
        </div>
        <figure className="code">
          <figcaption>The streak in the player's progress</figcaption>
          <pre tabIndex={0}>
            <code>{answerOf(now)}</code>
          </pre>
        </figure>
      </div>
    </section>
  );
}
