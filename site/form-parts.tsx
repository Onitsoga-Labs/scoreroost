import type { ReactNode } from "react";
import { Icon } from "./layout";

/* What the forms of the website share: the answers above each form and the check for bots in it. site/form.ts shows them. */

const Answer = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <p className={id === "sent" ? "answer good" : "answer"} id={id} tabIndex={-1} hidden>
    <Icon name={id === "sent" ? "check" : "warning-circle"} />
    <span><b>{title}</b> {children}</span>
  </p>
);

/** `check` says what to put right. */
export const Answers = ({ check }: { check: string }) => (
  <>
    <Answer id="sent" title="Thanks, it's on its way.">We'll reply to the email address you gave us.</Answer>
    <Answer id="check" title="Nothing was sent.">{check}</Answer>
    <Answer id="robot" title="We couldn't tell that you're a person.">Nothing was sent, and your text is still here. Try again.</Answer>
    <Answer id="blocked" title="The check for bots didn't load, so nothing was sent.">
      Your text is still here. An ad blocker or your network may have stopped it. Allow challenges.cloudflare.com and try again, or write to the postal address on <a href="/contact#write">our contact page</a>.
    </Answer>
    <Answer id="not-sent" title="Nothing was sent, and it's not your fault.">
      The form isn't working right now. Your text is still here. Please try again tomorrow, or write to the postal address on <a href="/contact#write">our contact page</a>.
    </Answer>
    <Answer id="lost" title="We got no response from our server.">Your message may not have arrived. Your text is still here, so check your connection and try again.</Answer>
  </>
);

/** The place of the check has its height from the start, so nothing moves when the check comes. */
export const Check = () => (
  <>
    <div className="robot" role="group" aria-label="Check that you're not a bot">
      <p>Cloudflare checks here that you're not a bot, once you start to fill in the form.</p>
    </div>
    <noscript>
      <p>This form needs JavaScript for that check. You can also write to the postal address on <a href="/contact#write">our contact page</a>.</p>
    </noscript>
  </>
);
