import { MESSAGE } from "../../worker/website";
import { Answers, Check } from "../form-parts";
import { Known } from "../notice";
import type { Show } from "./frame";

/* /contact: one form for everything that is no license and no game for the showcase, and the way to use a right about one's data. site/ask.ts mails it. */

const Form = () => (
  <div>
    <Answers check="Choose what it's about, fill in the other two fields and check your email address." />
    <form className="tell" method="post" action={MESSAGE.at} data-check="contact">
      <label>
        What's it about?
        <select name="kind" defaultValue="" required>
          <option value="">Choose one</option>
          {Object.entries(MESSAGE.kinds).map(([kind, words]) => (
            <option key={kind} value={kind}>
              {words}
            </option>
          ))}
        </select>
      </label>
      <label>
        Your email address
        <input type="email" name="email" autoComplete="email" maxLength={MESSAGE.longest.email} required />
      </label>
      <label>
        Your message
        <textarea name="about" rows={6} maxLength={MESSAGE.longest.about} required />
      </label>
      <label className="trap">
        Leave this one empty
        <input name="topic" autoComplete="off" tabIndex={-1} />
      </label>
      <p className="hint">This goes to our inbox as an email, and we use it to answer you. The website itself only counts how many came in each day. The <a href="/privacy#forms">privacy notice</a> says more.</p>
      <Check />
      <button className="button main" disabled>Send message</button>
      <p className="hint" role="status" />
    </form>
  </div>
);

export const contact: Show = {
  path: MESSAGE.page,
  nav: "Contact",
  title: "Contact us | ScoreRoost",
  description: "Ask us about ScoreRoost, tell us about a security problem, or use your privacy rights. We answer by email.",
  sky: "deep",
  files: ["showcase.css", "privacy.css", "form.js"],
  made: false,
  body: (
    <>
      <section className="open field">
        <div className="wrap">
          <div className="words">
            <h1>Write to us</h1>
            <p className="lead">Ask a question, tell us about a security problem, or ask what we know about you. We answer by email.</p>
          </div>
        </div>
      </section>
      <section className="part wrap" id="write">
        <div className="split">
          <div>
            <h2>Send a message</h2>
            <p>
              ScoreRoost is made by <Known fact="name" />, <Known fact="address" />, <Known fact="country" />. You can send us a letter there too.
            </p>
            <p>If your question is about a game that someone else makes, ask them. They run their own copy, and we can't see its players or scores.</p>
            <p>We're glad about every bug, security problem or idea you tell us about, but we don't pay for them.</p>
          </div>
          <Form />
        </div>
      </section>
    </>
  ),
};
