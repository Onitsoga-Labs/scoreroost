import { ENDING_DAYS, FREE_UNDER, GRACE_DAYS, GROWTH_DAYS, MISTAKE_DAYS, RENEW_DAYS } from "../worker/license-words";
import { ON_WEBSITE } from "../worker/reference";
import { ASK, REPO, WEBSITE } from "../worker/website";
import { Answers, Check } from "./form-parts";
import type { Page } from "./layout";

/* The license of the code, and the form for a company that wants another one. The terms are a short version of LICENSE in the public repo. */

/** Only the website has the form. site/ask.ts mails what comes in, and site/form.ts shows what came of it. */
const form = ON_WEBSITE ? (
  <>
    <Answers check="Please fill in all three fields, check your email address and try again." />
    <form className="ask" method="post" action={ASK.at} data-check="license">
      <label>
        Your email address
        <input type="email" name="email" autoComplete="email" maxLength={ASK.longest.email} required />
      </label>
      <label>
        Your studio or company
        <input name="company" autoComplete="organization" maxLength={ASK.longest.company} required />
      </label>
      <label>
        What are you making? A sentence or two is plenty.
        <textarea name="about" rows={6} maxLength={ASK.longest.about} required />
      </label>
      <label className="trap">
        Leave this one empty
        <input name="topic" autoComplete="off" tabIndex={-1} />
      </label>
      <p className="hint">It arrives in our inbox as a normal email, and we use it to write back to you. The website itself only counts how many messages come in each day. The <a href="/privacy#forms">privacy notice</a> says more.</p>
      <Check />
      <button className="button main" disabled>Send your message</button>
      <p className="hint" role="status" />
    </form>
  </>
) : (
  <p>
    The form is on <a href={`${WEBSITE}/docs/license`}>the ScoreRoost website</a>.
  </p>
);

export const terms = (
  <>
    <h1>License</h1>
    <p>ScoreRoost is source available. You can read the code, change it and run your own copy. If your whole studio earned less than {FREE_UNDER} in the last 12 months, you don't pay us anything.</p>
    <p>
      Trying it out and building with it is free for everybody. If your studio earned {FREE_UNDER} or more, you need a commercial license once you use it in production, such as in a game that real players use. <a href="#buy">Tell us about your studio</a> and we'll sort it out by email. This page is the short version. The files in <a href={REPO}>the repo</a> are the ones that count: the Business Source License 1.1, with our own terms on top.
    </p>

    <h2 id="earned">What counts as earned</h2>
    <ul className="points">
      <li>All the money your whole studio takes in: sales, ads, advances from a publisher and work for clients.</li>
      <li>Investment and the owners' own money don't count.</li>
      <li>If you build a game for a client, what the client earned decides for that game.</li>
      <li>Companies under one owner count as one studio.</li>
      <li>Schools and registered charities don't pay when they use it for their own educational or charitable work.</li>
    </ul>

    <h2 id="game">Your game stays yours</h2>
    <p>The license is about ScoreRoost itself. You can sell your game on any terms you like and keep its code to yourself, and your players don't need a license. The code samples in these docs are under the MIT license, so you can paste them anywhere. You don't have to include our copyright notice when you paste a sample. The MIT text is in <a href={REPO}>the repo</a>, in <code>examples/LICENSE</code>.</p>

    <h2 id="not-allowed">What the license doesn't cover in production</h2>
    <p>You can always read, change and share the code under its license. These limits are about using ScoreRoost in production:</p>
    <ul className="points">
      <li>Selling ScoreRoost itself, or renting it out.</li>
      <li>Hosting it for others. You can set it up for a client, in the client's own account. If you sell that as a service and your company earned {FREE_UNDER} or more, or you want to offer an automatic install on servers or accounts that you provide, <a href="#buy">ask us first</a>.</li>
      <li>Taking our name off what players see without a key for it, or working around the key.</li>
    </ul>

    <h2 id="growing">When your studio grows</h2>
    <p>There's no rush. You have {GROWTH_DAYS} days to get a license after you pass {FREE_UNDER}. If you needed one and didn't know, that's fine too, and you have {MISTAKE_DAYS} days after we write to you. If you drop below the line again, you stop paying.</p>

    <h2 id="commercial">What a commercial license gives you</h2>
    <p>It covers your whole studio for a year, with all its games. It comes with a key that takes our name off embeds, score cards and board pages, so a smaller studio can buy one for that too.</p>
    <p>The features, limits and security fixes are the same as everyone else's.</p>

    <h2 id="end">When a license ends</h2>
    <p>
      <b>Nothing stops working.</b> Your games, scores and players carry on.
    </p>
    <ul className="points">
      <li>Your copy reminds you during the last {ENDING_DAYS} days.</li>
      <li>Our name comes back {GRACE_DAYS} days after the end.</li>
      <li>If your studio still earns {FREE_UNDER} or more, renew the license within {RENEW_DAYS} days to keep using your copy in production.</li>
    </ul>

    <h2 id="later">What happens to old versions</h2>
    <p>Four years after a version comes out, it switches to the GNU General Public License, version 3 or later. From then on, anyone can use that version for free.</p>

    <h2 id="as-is">You run it at your own risk</h2>
    <p>ScoreRoost comes as it is, without a warranty. It's a young product, and a lot of it has only run in our own tests. It can have bugs, and something can break at any time. Test your copy before real players use it, and keep your own backups.</p>
    <p>Your copy runs in your own Cloudflare account. You're responsible for that account and its bills, for your games, and for your players and their data. As far as the law allows, we're not liable for any loss or damage, such as lost scores, downtime, an update that goes wrong or a bill from Cloudflare. We don't owe anyone support or fixes either.</p>
    <p>If you use ScoreRoost for free, then as far as the law allows, we owe you no money, whatever happens. The same goes for anyone who sets it up for a client, sends us code, reports a bug or a security problem, visits our website or plays a game that uses it. Buying a license later doesn't change that for the time before, and it's true again once a license ends.</p>
    <p>These docs and our website describe ScoreRoost. They don't promise that it works for you.</p>

    <h2 id="buy">Get a license for your studio</h2>
    <p>Tell us a little about what you're making, and we'll write back with a price. Asking doesn't commit you to anything.</p>
    {form}
  </>
);

export const license: Page = {
  path: "/docs/license",
  nav: "License",
  title: "License | ScoreRoost docs",
  description: `A studio that earned less than ${FREE_UNDER} in 12 months runs ScoreRoost for free. A larger one asks for a commercial license by email.`,
  script: ON_WEBSITE ? "/form.js" : undefined,
  body: terms,
};
