import { LIST } from "../worker/website";
import { Check } from "./form-parts";
import { KINDS, WORDS, WORDS_NOW } from "./list-words";
import type { Show } from "./market/frame";

/* /list: the form of our mailing list. The page is always there, because our emails and old copies link to it. While the list is closed it says so, and no page and no sitemap names it. What happens after the press: site/list-form.ts and site/list.ts. */

const Form = () => (
  <div>
    <form className="tell" id="join" data-check="list" noValidate>
      <label>
        Your email address
        <input type="email" name="email" autoComplete="email" maxLength={LIST.longest.email} required />
      </label>
      <label>
        Your studio or game (optional)
        <input name="game" autoComplete="off" maxLength={LIST.longest.game} />
      </label>
      <label>
        A public link to it (optional)
        <input type="url" name="link" placeholder="https://" autoComplete="off" maxLength={LIST.longest.link} />
      </label>
      <fieldset>
        <legend>What may we write to you about?</legend>
        {KINDS.map((kind) => (
          <label key={kind}>
            <input type="checkbox" name={kind} value="yes" autoComplete="off" />
            {WORDS[WORDS_NOW]![kind]}
          </label>
        ))}
      </fieldset>
      <label className="trap">
        Leave this one empty
        <input name="topic" autoComplete="off" tabIndex={-1} />
      </label>
      <p>{WORDS[WORDS_NOW]!.only}</p>
      <p className="hint">We'll send you a link first. You're on the list only after you confirm. The <a href="/privacy#list">privacy notice</a> says what we keep.</p>
      <Check />
      <button className="button main" disabled>Put me on the list</button>
    </form>
    <p id="said" role="status" tabIndex={-1} />
  </div>
);

export const listPage: Show = {
  path: LIST.at,
  nav: "Email updates",
  title: "Email updates | ScoreRoost",
  description: LIST.open ? "Get an email about security fixes, new versions and the occasional offer. You choose which, and you can stop at any time." : "The mailing list of ScoreRoost is closed right now. The link in any of our emails still opens your page.",
  sky: "deep",
  files: LIST.open ? ["showcase.css", "list.css", "list-form.js"] : ["list.css"],
  made: false,
  body: (
    <>
      <section className="open field">
        <div className="wrap">
          <div className="words">
            <h1>{LIST.open ? "Get an email when ScoreRoost changes" : "Our mailing list is closed right now"}</h1>
            <p className="lead">{LIST.open ? "Security fixes, new versions and the occasional offer. You choose which." : "If you're on it, the link in any of our emails still opens your page."}</p>
          </div>
        </div>
      </section>
      {LIST.open && (
        <section className="part wrap last">
          <div className="split">
            <div>
              <h2>Choose your emails</h2>
            </div>
            <Form />
          </div>
          <p className="again">
            <b>Already signed up?</b> Send the form again and we'll email you a link to your page. Your choices stay as they are until you change them there.
          </p>
        </section>
      )}
    </>
  ),
};
