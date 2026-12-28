import { ABOUT } from "../../worker/consent";
import { FREE_UNDER } from "../../worker/license-words";
import { BUTTON, REPO } from "../../worker/website";
import { Deploy, Sign } from "../layout";
import { Egg } from "./eggs";
import type { Show } from "./frame";

/** `button`: the address of Cloudflare's page that makes a copy. Without one there is no public code yet, and the page says so. */
export const deployBody = (button: string) => (
  <>
    <section className="open field">
      <div className="wrap">
        <div className="words">
          <h1>Deploy ScoreRoost to your Cloudflare account</h1>
          <p className="lead">You get a self-hosted leaderboard backend: the API, a dashboard for you and your team, and docs that already use your URL.</p>
          {button ? (
            <>
              <p className="go">
                <Deploy button={button} />
                <a className="button" href="#need">
                  What you need first
                </a>
                <a className="button" href={REPO}>
                  See the code on GitHub
                </a>
              </p>
              <p>
                ScoreRoost is source available. It's free if your whole studio earned less than {FREE_UNDER} in the last 12 months. If it earned {FREE_UNDER} or more, you need a <a href="/docs/license">commercial license</a> to use it in production.
              </p>
              <p>The deploy button has worked on a real Cloudflare account. No game uses a copy yet, so start with a test game.</p>
            </>
          ) : (
            <>
              <p className="wait">The code is not public yet, so you can't deploy it today. We've tested these steps against a simulated Cloudflare, but not on a real account yet. What you can do today is play with the demos and read the docs.</p>
              <p className="go">
                <a className="button" href="/leaderboards">
                  Try the leaderboard demo
                </a>
                <a className="button" href="/docs">
                  Read the quick start
                </a>
                <a className="button" href="#steps">
                  See the five steps
                </a>
              </p>
            </>
          )}
        </div>
      </div>
      {/* A new copy has no players. So this is the one wire of the website with a single egg on it. */}
      <div className="perched">
        <p>
          <b>Your first board</b>
          Waiting for its first player
        </p>
        <p className="first">
          Your first player
          <Egg blue />
        </p>
      </div>
    </section>

    <section className="part wrap" id="need">
      <div className="split">
        <div>
          <h2>What you'll need</h2>
          <p>Turn on R2 before you start. The deploy button does the rest: it creates the database, the storage, the keys and the address of your copy.</p>
          <p className="bill">
            Cloudflare may bill you for what your copy uses. Your copy starts with limits at the amounts that Cloudflare gives for free or includes in the paid plan. Only requests to the databases start higher on the paid plan. You can change each limit. Here's <a href="/docs/cost">what it can cost, and what a limit can't stop</a>.
          </p>
        </div>
        <dl className="lines">
          <div>
            <dt>A Cloudflare account with R2 on</dt>
            <dd>
              R2 is Cloudflare's file storage. <a href="https://dash.cloudflare.com/?to=/:account/r2/overview">Turn it on in your dashboard</a>. Cloudflare asks for a payment method, even if you stay within the free amount.
            </dd>
          </div>
          <div>
            <dt>A GitHub account</dt>
            <dd>Cloudflare copies the code into a new repo in your account. GitLab works too, but you won't be able to get updates there.</dd>
          </div>
          <div>
            <dt>A password for the first sign-in</dt>
            <dd>Pick one with at least 12 characters. It works once, together with the email address of your Cloudflare login.</dd>
          </div>
        </dl>
      </div>
    </section>

    <section className="part wrap" id="steps">
      <h2>Five steps to your own copy</h2>
      <ol className="five">
        <li>
          <b>Turn on R2</b>
          <p>
            It's <a href="https://dash.cloudflare.com/?to=/:account/r2/overview">one page in your Cloudflare dashboard</a>, and you do it once.
          </p>
        </li>
        <li>
          <b>Click Deploy to Cloudflare</b>
          <p>Sign in and connect GitHub. Cloudflare copies the code into your new repo.</p>
        </li>
        <li>
          <b>Pick a name and a password</b>
          <p>The name becomes the start of your copy's URL. You can leave everything else in the form as it is.</p>
        </li>
        <li>
          <b>Find your URL in the build log</b>
          <p>It's in the last lines, once the build is done.</p>
        </li>
        <li>
          <b>Open your copy</b>
          <p>Sign in with the email address of your Cloudflare login and your password. Then add your game.</p>
        </li>
      </ol>
    </section>

    <section className="part wrap">
      <div className="split">
        <div>
          <h2>What you'll see in your Cloudflare dashboard</h2>
          <p>
            Your copy uses four things, and its first build creates them. Here's <a href="/your-cloud">what each part stores, and for how long</a>.
          </p>
          <p>{ABOUT.eu}</p>
        </div>
        <dl className="lines">
          <div>
            <dt>One Worker</dt>
            <dd>It runs the API, the dashboard and the docs. Each game gets its own database inside it, created in the EU. So does each live match.</dd>
          </div>
          <div>
            <dt>One main database</dt>
            <dd>It holds your team's accounts, your studios and the API keys, and it's created in the EU.</dd>
          </div>
          <div>
            <dt>Two buckets</dt>
            <dd>One is for nightly backups and one for your files, such as your logos and icons. Both are created in the EU.</dd>
          </div>
        </dl>
      </div>
    </section>

    <section className="part wrap">
      <h2>After you deploy</h2>
      <div className="cases">
        <div>
          <h3>Give your team access</h3>
          <p>
            At first, only you can sign in. To add people, turn on <a href="/docs/your-own-copy#cloudflare">Cloudflare's login</a> for them, or have your copy <a href="/docs/your-own-copy#email">email sign-in codes</a>. Email needs a domain on Cloudflare and the paid Workers plan.
          </p>
        </div>
        <div>
          <h3>Get new versions</h3>
          <p>
            Add one GitHub workflow with the link in the build log, and run it whenever there's a new version. Your boards and players are kept, but any changes you made to the code are overwritten.
            {button && (
              <>
                {" "}
                <a href="/docs/your-own-copy#button">How updates work</a>.
              </>
            )}
          </p>
        </div>
        <div>
          <h3>Prefer a terminal?</h3>
          <p>
            Once you have the code, three commands set up the same things. You need Bun, Node.js and Git. Here's <a href="/docs/your-own-copy#steps">the terminal setup</a>.
          </p>
        </div>
        <div>
          <h3>Take your data with you</h3>
          <p>
            Download <a href="/docs/your-data">each studio as one file</a>, with its boards, players and scores. Save your logos, icons and banners too, then <a href="/docs/your-own-copy#away">delete the copy</a>.
          </p>
        </div>
      </div>
    </section>

    <section className="end field">
      <div className="wrap">
        <div>
          <h2>Next, send your first score</h2>
          <p>The quick start takes you from an empty copy to a player on a leaderboard.</p>
          <p className="go">
            <a className="button main" href="/docs">
              <Sign of="docs" />
              Open the quick start
            </a>
          </p>
        </div>
      </div>
    </section>
  </>
);

export const deploy: Show = {
  path: "/deploy",
  title: "Deploy a leaderboard backend to Cloudflare | ScoreRoost",
  description: `Run your own leaderboard API on Cloudflare. See what you need, the five steps in the browser, and how to update it.${BUTTON ? "" : " The code isn't public yet."}`,
  sky: "dawn",
  files: ["deploy.css"],
  body: deployBody(BUTTON),
};
