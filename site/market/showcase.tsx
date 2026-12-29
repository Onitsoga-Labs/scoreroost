import { SHOWCASE } from "../../worker/website";
import { Answers, Check } from "../form-parts";
import { End, Opening, type Show } from "./frame";

/* Who uses ScoreRoost. For now three products of our own. The page says of each if it runs on it yet: change `lead` and `now` when the next one does. */

const OURS = [
  { name: "Numbers Still Don't Lie", kind: "Logic game", says: "Letters have dressed up as numbers, and you find out who's lying. You never have to guess, because every lineup has one answer.", now: "Uses ScoreRoost for its leaderboards and player names" },
  { name: "Lingo Ladders", kind: "Daily word puzzle", says: "You get the first and the last word of a ladder. Fill in the words between them, each one linked to the next. There's a new ladder every day.", link: "https://lingoladders.com/" },
  { name: "Dice Linked", kind: "App for game nights", says: "Everyone in the room sees the same throw at the same moment, each on their own screen. Open a link and roll.", link: "https://dicelinked.com/" },
];

const Form = () => (
  <div>
    <Answers check="Fill in all four fields, check your email address and start the link with https://." />
    <form className="tell" method="post" action={SHOWCASE.at} data-check="showcase">
      <label>
        Your email address
        <input type="email" name="email" autoComplete="email" maxLength={SHOWCASE.longest.email} required />
      </label>
      <label>
        Your game or app
        <input name="game" autoComplete="off" maxLength={SHOWCASE.longest.game} required />
      </label>
      <label>
        A link to it
        <input type="url" name="link" placeholder="https://" maxLength={SHOWCASE.longest.link} required />
      </label>
      <label>
        What do you use ScoreRoost for?
        <textarea name="about" rows={4} maxLength={SHOWCASE.longest.about} required />
      </label>
      <label className="trap">
        Leave this one empty
        <input name="topic" autoComplete="off" tabIndex={-1} />
      </label>
      <p className="hint">This goes to our inbox as an email, and we use it to answer you. The website itself only counts how many came in each day. The <a href="/privacy#forms">privacy notice</a> says more.</p>
      <Check />
      <button className="button main" disabled>Send it to us</button>
      <p className="hint" role="status" />
    </form>
  </div>
);

export const showcase: Show = {
  path: "/showcase",
  title: "Showcase: games and apps on ScoreRoost",
  description: "One game of ours runs on ScoreRoost, and two more products are moving. If your game or app uses it, send it to us and we'll show it here.",
  sky: "dawn",
  files: ["showcase.css", "form.js"],
  made: false,
  body: (
    <>
      <Opening title="First ones on the roost" lead="Our own logic game is the first on ScoreRoost. Two more products of ours are moving, and this page will say when they're in." more={["#yours", "Send us yours"]} />
      <section className="part wrap">
        <h2 className="sr">Our own games and apps</h2>
        <ul className="perched">
          {OURS.map(({ name, kind, says, link, now }) => (
            <li key={name}>
              <div>
                <h3>{name}</h3>
                <p className="kind">{kind}</p>
              </div>
              <div>
                <p>{says}</p>
                {link && <p><a href={link}>{new URL(link).host}</a></p>}
                <p className="now">{now ?? "Moving to ScoreRoost"}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="part wrap" id="yours">
        <div className="split">
          <div>
            <h2>Is yours using it?</h2>
            <p>Tell us about it, whether it's a game or an app. We'll write back first, and nothing goes on this page without your yes.</p>
          </div>
          <Form />
        </div>
      </section>
      <End title="Not using it yet?" says="Put a copy in your own Cloudflare account, and connect your game to it." next={["/why", "/features", "/your-cloud"]} />
    </>
  ),
};
