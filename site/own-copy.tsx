import { UNUSED_DAYS } from "../worker/app-object/day";
import { ABOUT, lineOf } from "../worker/consent";
import { D1_TABLES } from "../worker/end-dates";
import { BUTTON, REPO } from "../worker/website";
import { Code, Deploy, type Page } from "./layout";

/** What scripts/install.ts and scripts/button.ts do, for the person who runs a copy. test/install.test.ts and test/button.test.ts hold the commands and the names against them. `button`: the address of the deploy button. Without one the page does not speak of it. */
export const ownCopyBody = (button: string) => (
  <>
    <h1>Self-host ScoreRoost on Cloudflare</h1>
    <p>Set up ScoreRoost in your own Cloudflare account, {button ? "with a button in the browser or from the terminal" : "from the terminal"}. Your players, scores and keys are stored in that account. This page also covers sign-in, updates and how to delete it all.</p>
    {button && (
      <>
        <p>
          <Deploy button={button} />
        </p>
        <p>
          <a href="#button">Deploy with the button</a> explains what to type there. To use the terminal instead, run this:
        </p>
        <Code what="Your terminal">{`git clone ${REPO}.git scoreroost\ncd scoreroost\nbun install\nbunx wrangler login\nbun run setup`}</Code>
        <p>The deploy button has worked on a real Cloudflare account. The setup command has only run against a simulated one, and no game uses a copy yet. Start with a test game.</p>
      </>
    )}
    {!button && (
      <>
        <Code what="Your terminal">{"bun install\nbunx wrangler login\nbun run setup"}</Code>
        <p>The code is not public. These steps are for people who already have it. We haven't run them on a real Cloudflare account yet, only against a simulated one.</p>
      </>
    )}

    <h2 id="need">What you need</h2>
    <ul className="points">
      <li>A Cloudflare account with R2 turned on. R2 is Cloudflare's file storage, and you turn it on from its page in the dashboard.</li>
      <li>Bun, Node.js 22.19 or later, and Git on your computer.</li>
      <li>The ScoreRoost code, as a Git clone. Run every command in that folder.</li>
    </ul>
    <p>
      Your copy also gets a connection to Workers AI, Cloudflare's AI models. Nothing goes there until someone turns on <a href="/docs/checks">an AI check</a>. Cloudflare may bill you for what your copy uses. <a href="/docs/cost">What it can cost</a> explains the limits of your copy, and Cloudflare's own spending limit.
    </p>
    <p>
      You run your copy <a href="/docs/license#as-is">at your own risk</a>. The account, its bills, the backups and your players' data are your responsibility, so test it before real players use it.
    </p>

    <h2 id="steps">Set it up</h2>
    <ol className="steps">
      <li>
        <code>bun install</code> installs the packages.
      </li>
      <li>
        <code>bunx wrangler login</code> opens your browser and signs you in to Cloudflare.
      </li>
      <li>
        <code>bun run setup</code> asks for a domain, how people should sign in, a name and your email address. Depending on the way you choose, it also asks who else can sign in. It asks which address sends its emails, and you can press Enter to send none. If you have several Cloudflare accounts, you pick one first.
      </li>
      <li>
        If you choose Cloudflare's login, the setup can configure it for you with an API token. It gives you a link to create the token, you paste it in, and you delete it afterwards. Or press Enter and follow the dashboard steps instead.
      </li>
      <li>When it's done, you see the address of your copy. Open it and sign in with Cloudflare, or with the code that the setup shows.</li>
    </ol>
    <p>
      If the setup stops, its last line tells you what to fix. Run <code>bun run setup</code> again and it picks up where it left off.
    </p>

    <h2 id="makes">What it creates in your Cloudflare account</h2>
    <p>If you keep the name <code>scoreroost</code>, you'll see these in your Cloudflare dashboard:</p>
    <ul className="points">
      <li>
        A Worker, <code>scoreroost</code>. It runs the API, the app and these docs, and it stores the boards and the players.
      </li>
      <li>
        A database in the EU, <code>scoreroost-db</code>, for accounts, studios and keys.
      </li>
      <li>
        Two buckets in the EU, <code>scoreroost-backups</code> for the nightly backups and <code>scoreroost-files</code> for the files of your studios.
      </li>
      <li>
        If you use Cloudflare's login, an application in Zero Trust, <code>ScoreRoost sign-in (scoreroost)</code>. If you say yes to the one-time PIN, that login method is added to your whole Cloudflare account.
      </li>
    </ul>
    <p>
      {ABOUT.eu} <a href="/docs/privacy#cloudflare">What Cloudflare sees and can add</a> has the rest.
    </p>
    <p>If your account already has a Worker, database or bucket with one of these names, the setup leaves it alone and asks you for another name.</p>

    {button && (
      <>
        <h2 id="button">Deploy with the button</h2>
        <p>
          Cloudflare's button sets up your copy in the browser, without a terminal. It creates the database, the storage, the keys and an address on workers.dev for you.
        </p>
        <h3 id="button-first">Before you press the button</h3>
        <ul className="points">
          <li>
            <b>Turn on R2.</b> It's Cloudflare's file storage, and your copy keeps its backups and files there. Open <a href="https://dash.cloudflare.com/?to=/:account/r2/overview">the R2 page of your dashboard</a> and follow it to the end. Cloudflare asks for a payment method, even if you stay within the free amount. Only you can do this, so the build stops while R2 is off.
          </li>
          <li>
            <b>Have a GitHub account.</b> Cloudflare puts the code into a new repo there. GitLab works too, but a copy there can't get new versions.
          </li>
        </ul>
        <p>
          On Cloudflare's Free plan, an account has room for 5 Cron Triggers, which are its scheduled jobs. Your copy uses 3, so other Workers in the account can use 2 at most.
        </p>
        <h3>Set it up</h3>
        <ol className="steps">
          <li>Press the button and sign in to Cloudflare. It puts the code in a new repo of yours.</li>
          <li>Choose a project name. Your Worker, your repo, your database and your storage are all named after it.</li>
          <li>
            In <code>SETUP_PASSWORD</code>, type any password. You need it for your first sign-in, and it stops working after that.
          </li>
          <li>
            Leave <code>CUSTOM_DOMAIN</code> at <code>none</code> to get an address on workers.dev. For an address of your own, type a subdomain such as <code>games.example.com</code>, without <code>https://</code>. Its domain must be in the same Cloudflare account.
          </li>
          <li>
            Leave <code>AUTO_UPDATE</code> at <code>off</code>, or type <code>on</code> to install new versions at night. <a href="#auto-update">An automatic update can break your copy</a>, so read about it first.
          </li>
          <li>
            Leave everything else as it is. Keep “Protect with Cloudflare Access” off, because it can put a login in front of the whole copy, and then no game or player gets in. <a href="#button-login">Cloudflare's login for the people who run the copy</a> is a separate step.
          </li>
          <li>Start the build and open its log. The last lines have the address of your copy and how to sign in.</li>
          <li>
            Open <code>/signin</code> at that address and type your password. It signs you in as the <a href="#button-owner">owner of the copy</a>. Check on your account page that the email address is yours.
          </li>
          <li>
            Your copy then shows how to turn on <a href="#button-login">Cloudflare's login</a>, so you don't need the password again.
          </li>
        </ol>
        <p>The build also creates your copy's keys and saves them as secrets of the Worker.</p>
        <h3 id="button-owner">Who owns the copy</h3>
        <p>
          The build reads your email address from Cloudflare and saves it as the secret <code>OPS_ROOT_EMAIL</code>. It belongs to the person whose token the build uses. If several people share your Cloudflare account, that can be a colleague, so the log shows its first letter and its domain. To choose another owner, open the Worker in the Cloudflare dashboard, then Settings, Variables and Secrets, and change it there. A build never replaces an owner who is already set.
        </p>
        <h3>If the build stops</h3>
        <p>The last lines of the log tell you what to fix. Cloudflare can't repeat the first build, so start a new one by committing a small change in your repo, such as a space in <code>README.md</code>.</p>
        <p>
          Sometimes the button stops halfway without an error. Your Worker then says “Hello World”, and your repo has only two files. Delete the Worker and the repo, and press the button again.
        </p>
        <h3 id="button-again">Sign in again with a password</h3>
        <p>
          The setup password works once. It also stops working when someone first signs in with <a href="#button-login">Cloudflare's login</a>, even if you never used it. To sign in again, open the Worker in the Cloudflare dashboard, then Settings, Variables and Secrets. Give <code>SETUP_PASSWORD</code> a new value and press Deploy. The new one also works once.
        </p>
        <p>
          You can also use it when no code arrives or Cloudflare's login fails. Set a new value and open <code>/signin</code>. Then choose “Use the setup password”.
        </p>
        <h3>Let other people in</h3>
        <p>
          A new copy sends no email, so only you can sign in. With <a href="#button-login">Cloudflare's login</a> other people can too, and your copy still needs no email. For the settings below, open <code>wrangler.jsonc</code> in your repo. Under <code>vars</code> there are three settings that are commented out with two slashes. Remove the slashes, fill in your value and commit. Cloudflare then builds your copy again.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Setting</th>
              <th scope="col">What it does</th>
              <th scope="col">What to do first</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>MAIL_FROM</code>
              </td>
              <td>Your copy sends its emails from this address: sign-in codes, a hello to people you add, and warnings about spending limits.</td>
              <td>
                Set up <a href="#email">a domain for Email Sending</a>.
              </td>
            </tr>
            <tr>
              <td>
                <code>PLAYER_MAIL_FROM</code>
              </td>
              <td>Sign-in codes for players of your games come from this address. Without it they come from the one above.</td>
              <td>
                Set up <a href="#email">a domain for Email Sending</a>.
              </td>
            </tr>
            <tr>
              <td>
                <code>SIGN_IN</code>
              </td>
              <td>
                Set to <code>codes</code>, people always use sign-in codes. Without this setting, they use <a href="#cloudflare">Cloudflare's login</a> from the next build after you made its application.
              </td>
              <td>Nothing.</td>
            </tr>
          </tbody>
        </table>
        <h3 id="button-domain">Use your own domain</h3>
        <p>
          You can also set the address later. In <code>wrangler.jsonc</code>, change <code>CUSTOM_DOMAIN</code> to your subdomain and commit. The build adds the DNS record and the certificate. Don't open the address before the build is done, because your network can remember for half an hour that it wasn't there. The build stops if the subdomain already has a DNS record or belongs to another Worker.
        </p>
        <p>
          The address on workers.dev then stops working, so choose the address before your game uses it. If people sign in with Cloudflare, add the new address to its application first, with the path <code>auth/cloudflare</code>. Otherwise nobody can sign in that way.
        </p>
        <h3 id="button-login">Sign in with Cloudflare</h3>
        <p>
          Cloudflare can check who signs in to your copy, so nobody needs a password or a code from us. For that you create an application in your Cloudflare account. You can do it after your first sign-in, or before you press the button if you know which address your copy will have.
        </p>
        <ol className="steps">
          <li>In the Cloudflare dashboard, open Zero Trust, Access controls, Applications. Create a self-hosted application with a public hostname.</li>
          <li>
            Use the address of your copy, and set the path to <code>auth/cloudflare</code>. Without that path, it blocks your games.
          </li>
          <li>Add a policy with the action Allow, and list the email addresses that can sign in. Start with your own.</li>
          <li>If someone on the list has no login in your Cloudflare account, add the one-time PIN under Integrations, Identity providers. Cloudflare then emails them a code.</li>
          <li>
            Commit a small change in your repo, such as a space in <code>README.md</code>. The build finds the application and turns the login on. The first build after the button does this too, if the application is already there.
          </li>
        </ol>
        <p>
          Once the login is on, a build stops if the application is missing. To go back to codes, set <code>SIGN_IN</code> to <code>codes</code> in <code>wrangler.jsonc</code> and commit.
        </p>
        <p>If you change the application or the domain later, your copy needs a new build. Commit a small change in your repo to start one.</p>
        <h3>Where the data is stored</h3>
        <p>
          The first build creates the database and both buckets in the EU. They are named after your project: <code>my-scores</code> gets <code>my-scores-db</code>, <code>my-scores-backups</code> and <code>my-scores-files</code>. If one of these names is already in use in your account, the build stops and changes nothing.
        </p>
        <p>For a second copy in the same account, choose another project name.</p>
        <h3>Get new versions</h3>
        <p>
          The repo from the button can't update itself at first. With GitHub, the build log ends with a link that adds an update workflow. If the first log doesn't have the link, the next one does. Open it once and press Commit changes. After that, open Actions in your repo whenever you want to update, choose “Update ScoreRoost” and run it.
        </p>
        <p>
          An update never changes <code>wrangler.jsonc</code>, so your settings stay as they are. It overwrites any other change you made to the code.
        </p>
        <h3 id="auto-update">Automatic updates (off by default)</h3>
        <p>
          Your copy can also install new versions by itself at night. This is off until you turn it on.
        </p>
        <p>
          <b>Careful: an automatic update can break your copy.</b> A new version can have a bug or change how something works, and it goes live at night while nobody is watching. If your game is live and you'd rather look first, leave this off and start updates yourself.
        </p>
        <p>
          The form of the deploy button asks for this, with <code>off</code> already filled in. To change it later, open <code>wrangler.jsonc</code> in your repo on GitHub, set <code>AUTO_UPDATE</code> to <code>on</code> or <code>off</code>, and commit. It works after you add the update workflow from the link described above.
        </p>
        <p>These things lower the risk, but they don't remove it:</p>
        <ul>
          <li>A new version waits 2 days first, so we can withdraw one that has a problem.</li>
          <li>Every build updates the database before the new version starts. If a build stops before the deploy, your copy keeps running the version it has.</li>
          <li>If you changed the code, nothing is overwritten at night. The run stops with an error that names the files, and you decide. A change in <code>README.md</code> doesn't count.</li>
          <li>A big version that needs something from you waits until you start it yourself.</li>
          <li>GitHub can email you when a run fails, if its notifications for Actions are on. In a public repo, GitHub pauses nightly runs after 60 days without activity.</li>
        </ul>
        <p>We tested this with Git, but not on a real copy on GitHub and Cloudflare yet.</p>
      </>
    )}

    <h2 id="people">Who can sign in</h2>
    <p>There are two ways to sign in, and you choose one for your whole copy. It's for you and the people in your studios. A studio is a group of apps and the people who work on them. Your players never see it.</p>
    <table>
      <thead>
        <tr>
          <th scope="col">Way to sign in</th>
          <th scope="col">What it needs</th>
          <th scope="col">Who can sign in</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <b>Cloudflare's login</b>
          </td>
          <td>Zero Trust in your Cloudflare account. You don't have to set up email.</td>
          <td>Anyone the policy in your Cloudflare account allows. Good for one studio and its people.</td>
        </tr>
        <tr>
          <td>
            <b>Codes from ScoreRoost</b>
          </td>
          <td>A domain with Email Sending, or codes that you create by hand.</td>
          <td>You, and the people you add by their email address. Nobody can register.</td>
        </tr>
      </tbody>
    </table>
    <p>
      You're the owner either way, and only your address opens the owner's page, <code>/ops</code>. {button ? <>To switch later in a copy from the button, use <a href="#button">its settings</a>. In a terminal, run this:</> : "To switch later, run this:"}
    </p>
    <Code what="Your terminal">{"bun run setup login"}</Code>
    <p>Everyone keeps their account and studios, because both ways identify people by email address. When you switch to Cloudflare's login, list all of them in the setup, because only people in its policy can sign in that way.</p>

    <p>
      One cookie keeps a person signed in, for up to 7 days. Tell people who runs the copy: in Settings on the owner's page, <code>/ops</code>, enter a name, a contact and the address of your privacy notice. The sign-in page and every email then show them. If other people keep their players in your copy, you need a data agreement with them.
    </p>
    <p>This is a first text for the notice to the people who sign in. Fill in the square brackets.</p>
    <Code what="Your privacy notice" prose>{lineOf("team_login").notice!}</Code>

    <h3 id="changes">See who changed what</h3>
    <p>
      The Changes page of a studio lists who changed its apps, keys and people in the last {(D1_TABLES.trail as { days: number }).days} days. Changes by a coding agent or a secret key are there too. Only owners and admins can read it.
    </p>

    <h2 id="cloudflare">Cloudflare's login</h2>
    <p>
      This login is part of Cloudflare's Zero Trust. You turn it on once, with a team name, a plan and a payment method. The free plan asks for a payment method too, and it covers 50 people across your whole Cloudflare account.
    </p>
    <p>
      People without a login in your Cloudflare account get a code by email from Cloudflare, called a one-time PIN. The setup asks before it adds this, because your other Cloudflare applications can then offer it too.
    </p>
    <h3>Add a person</h3>
    <ol className="steps">
      <li>
        In the Cloudflare dashboard, open Zero Trust, Access controls, Applications. Add the email address to your copy's policy. You can also add a whole domain, such as <code>@example.com</code>, to let in everyone with an address there.
      </li>
      <li>In your copy, open the studio, go to People and add the same address.</li>
      <li>They get an email with the address of your copy. The studio is there when they sign in.</li>
    </ol>
    <h3>Remove a person</h3>
    <ol className="steps">
      <li>Remove them from the studio. Their agents lose access to it at the same time.</li>
      <li>Remove their address from the policy. If the policy allows their whole domain, exclude their address there.</li>
      <li>
        Open the person under Developers on the owner's page, <code>/ops</code>, and press Freeze. That stops them and all their agents at once. It also stops every studio they own, including its games. If a studio has to keep running, ask them to hand it over first.
      </li>
      <li>In Zero Trust, open Team & Resources, Users, and remove them. That frees up one of the 50 places.</li>
    </ol>
    <p>
      If you don't freeze them, they stay signed in for up to 24 hours, or up to 7 days if they signed in with a code. “Sign out everywhere”, next to Freeze, ends that at once. Their agents keep working in other studios, and an agent key works there for up to a year.
    </p>
    <h3>What the login doesn't cover</h3>
    <p>
      Cloudflare guards one address of your copy, <code>/auth/cloudflare</code>. Games, embeds, agents and the API use other addresses, with their own keys. A login in front of those would lock your players out, so every setup and update checks that they're open.
    </p>
    <h3>What Cloudflare sees</h3>
    <p>Cloudflare processes the email address, IP address and country of everyone who signs in this way, and it can do that outside the EU. It sets its own cookies, for the login only.</p>
    <p>You run the copy, so this data is your responsibility. Say in your own privacy notice that Cloudflare processes it.</p>
    <p>When someone deletes their account in your copy, Cloudflare keeps its own record of them. That record isn't in the file of their data that they can download from your copy.</p>
    <h3>If Cloudflare's login fails</h3>
    <p>
      {button && <>In a copy from the button, <a href="#button-again">set a new setup password</a>, open <code>/signin</code> and choose “Use the setup password”. </>}{button ? "In a copy from the terminal, create" : "Create"} a code for yourself with <code>bun run code</code> and your address. Then open <code>/signin</code> and choose “I have a code”. {button ? "Both work" : "This works"} even when Cloudflare's login is down.
    </p>
    <p>
      If you change the domain or delete the application at Cloudflare, run <code>bun run setup login</code> to create a new one.{button && " For a copy from the button, create the application by hand and then start a new build."}
    </p>

    <h2 id="codes">Codes from ScoreRoost</h2>
    <p>There's no registration. You add people by email address, and they sign in with a code. They have nothing to accept.</p>
    <ul>
      <li>
        <b>To a studio:</b> open it, go to People and press “Add the person”. Its owner and admins can do this. The person is in the studio at once.
      </li>
      <li>
        <b>To the copy only:</b> on the owner's page, <code>/ops</code>, open Developers. The person makes a studio of their own.
      </li>
    </ul>
    <p>
      If your copy sends no email, the page gives you the text to send them, and you create their code with <code>bun run code</code> and their address. A login that nobody uses is deleted after {UNUSED_DAYS} days.
    </p>
    <p>
      Anyone with a login can make a studio and add people to it. In production, a copy with studios outside your own counts as hosting, and the <a href="/docs/license#not-allowed">license</a> doesn't cover that without an agreement with us.
    </p>

    <h2 id="email">Use your own domain and send email</h2>
    <p>Without a domain, your copy gets an address on <code>workers.dev</code>. To use your own domain, it has to be on Cloudflare in the same account.</p>
    <p>
      Your copy emails you when <a href="/docs/cost#mails">a spending limit is close or reached</a> and when something fails. For that you need a domain on Cloudflare that is set up for Email Sending, whichever way people sign in. On the Free plan, email only reaches addresses that you verified at Cloudflare. Without a domain, your copy can't send email.
    </p>
    <p>
      A deploy doesn't check the sender. Send yourself the test email in Settings on the owner's page, <code>/ops</code>. If it doesn't go out, the page says why and what to do. The code in it also lets you send the warnings to another address.
    </p>

    <p>
      To send codes by email to other people, you need a domain on Cloudflare that is set up for Email Sending, and the paid Workers plan. {button && <>In a copy from the button, you then add the sender to <a href="#button">its settings</a>. </>}{button ? "In a terminal without a" : "Without a"} sender, create each code yourself:
    </p>
    <Code what="Your terminal">{"bun run code you@example.com"}</Code>
    <p>The code works once, for 10 minutes. It works for the owner, for people who have an account and for people with an open invite.</p>
    <p>
      In the domain's settings at Cloudflare, turn off <a href="https://developers.cloudflare.com/email-service/configuration/domains/#email-preview">Email preview</a>. It's on for new domains and keeps every sent email for about seven days, so anyone with access to that Cloudflare account can read the codes.
    </p>
    <p>
      To add a domain or a sender later from the terminal, change <code>domain</code> and <code>from</code> in <code>install.json</code>, then run <code>bun run setup</code> again. If you use Cloudflare's login, a new domain needs <code>bun run setup login</code>.
    </p>

    <h2 id="alerts">Choose which alerts you get</h2>
    <p>When something fails, your copy writes it down on <code>/ops</code> with what it most likely means and what to do. Once you've set up email, it emails you too. There are five kinds: limits, errors, jobs and backups, apps that behave unusually, and people and studios.</p>
    <ul className="points">
      <li>Get each kind right away, in one summary a day at an hour you choose, or only on <code>/ops</code>. Turning emails off hides nothing there.</li>
      <li>The same error emails you once in 6 hours, and all errors together up to 10 times an hour. Pages that break in a browser have 2 emails an hour of their own. You can change both numbers, or mute a single error.</li>
      <li>A short hiccup at Cloudflare, such as a dropped connection, only emails you from the third time within an hour.</li>
      <li>If a page breaks in the browser of someone who is signed in, your copy records the kind of error, the place in our code and which page it was. It doesn't record who it was, the address of the page or what they typed. Pages for your players don't report anything.</li>
      <li>Errors are kept in your own database until 90 days after the last time they happened. Cloudflare's log also has them for up to 7 days, and it can be stored outside the EU. Anything in the text that looks like an email address, an IP address or a key is removed first.</li>
      <li>A tool call by a coding agent writes one line to Cloudflare's log: the tool, the app, the connection and whether it worked. The line never has what the agent sent or read.</li>
    </ul>

    <h2 id="beside">Fix error 1042 for a game in the same account</h2>
    <p>
      If your game's server is a Worker in the same account, and both have an address on <code>workers.dev</code>, Cloudflare blocks the game's calls to your copy with error 1042. Add this to the game's Wrangler settings and deploy the game again:
    </p>
    <Code what="wrangler.jsonc of your game">{'"compatibility_flags": [\n  "global_fetch_strictly_public"\n]'}</Code>
    <p>If the game already has flags, add this one to the list. Your copy comes with it, so its webhooks reach the game.</p>

    <h2 id="update">Update it</h2>
    <Code what="Your terminal">{"bun run update"}</Code>
    <p>This pulls the new code with Git, installs the packages, updates the database and deploys. It keeps your settings and doesn't ask about them again.</p>

    <h2 id="safe">Files to back up</h2>
    <p>The setup writes three files to the folder, and Git ignores them. Keep a copy of these two in a safe place. The third, <code>wrangler.install.json</code>, is rewritten before each command.</p>
    <ul className="points">
      <li>
        <code>secrets.env</code> has your copy's keys. Anyone who has it can create your players' secrets, so don't share it.
      </li>
      <li>
        <code>install.json</code> lists what the setup created and in which account. It has no secrets in it.
      </li>
    </ul>
    <p>
      Never change <code>PLAYER_HASH_KEY</code> in <code>secrets.env</code> while the copy is in use. With a different key, your copy no longer recognizes players you deleted, and players who sign in get a new account. Every <a href="/docs/no-server#signed">signing key</a> changes too, so a game that signs its scores needs a new build.
    </p>
    <p>
      <code>PLAYER_SECRET_KEY</code> is the one you can replace. If someone may have seen it, put a new random text of 32 characters or more there and run the setup again. Every player secret of your copy stops at once. Players who sign in do that again and find everything as it was. Guests without a passkey or a recovery code can't get back in, so only do it when you have to.
    </p>
    <p>
      Change a key in this file and not in Cloudflare, then run the setup again and replace your safe copies of both files. The setup stops if it finds an old file.
    </p>
    <p>To update from another computer, put both files in the folder there first.</p>

    <h2 id="away">Delete your copy</h2>
    <p>
      First <a href="/docs/your-data">export your players and scores</a>, because this deletes every board and player. You can't undo it.
    </p>
    <p>{button ? "If your copy came from the button, delete its Worker and its databases in the Cloudflare dashboard, and your repo at GitHub. In a terminal, run this. If your copy has a different name, use it instead of scoreroost:" : "Then run this. If your copy has a different name, use it instead of scoreroost:"}</p>
    <Code what="Your terminal">{"bunx wrangler delete -c wrangler.install.json\nbunx wrangler d1 delete scoreroost-db -c wrangler.install.json"}</Code>
    <p>
      Then empty and delete the two buckets on the dashboard's R2 page. If you used Cloudflare's login, also delete the application under Zero Trust, Access controls, Applications. If the setup added the one-time PIN and nothing else uses it, remove it under Integrations, Identity providers. Cloudflare's own history, logs and mail records are deleted on their own dates. If you set it up from the terminal, delete <code>install.json</code>, <code>wrangler.install.json</code> and <code>secrets.env</code>.
    </p>
  </>
);

export const ownCopy: Page = {
  path: "/docs/your-own-copy",
  nav: "Run your own copy",
  title: "Self-host ScoreRoost on Cloudflare | ScoreRoost docs",
  description: "Set up a self-hosted leaderboard backend in your own Cloudflare account, choose how people sign in, update it, and delete it when you're done.",
  body: ownCopyBody(BUTTON),
};
