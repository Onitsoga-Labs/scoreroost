import { needLine } from "../worker/consent";
import { APP } from "../worker/reference";
import { CANNOT } from "../worker/guide";
import { PLAY_WORDS } from "../worker/play-words";
import { Err, ForAdults, Ref } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/** The sign-in page of a copy. Its pages are in worker/play-page.ts. The steps at Google and Apple were read on their own pages on 2026-12-25. */
export const playerAccounts: Page = {
  path: "/docs/player-accounts",
  nav: "Player accounts",
  title: "Player accounts: a sign-in page for your game | ScoreRoost",
  description: "Your copy has a sign-in page for your players: Apple, a code by email, Google or a code from the game. Set it up and open it from your game.",
  body: (
    <>
      <h1>Give your players a sign-in page</h1>
      <p>
        Your copy comes with a page where players sign in to your game, so you don't have to build one. They come back with the same account on a new phone, pick a nickname if you allow it, get a code for another device, or delete their account. It's off by default.
      </p>
      <Code what="The address of the page">{`${APP}/play/PUBLIC_KEY`}</Code>
      <p>
        If you'd rather have the buttons inside your game, see <a href="/docs/sign-in">Google and Apple sign-in</a>. Both open the same accounts, so you can use both.
      </p>
      <ForAdults of="sign_in_page" />

      <h2 id="ways">Pick how players sign in</h2>
      <p>Each of these works alone, and you can combine them. The buttons appear in the order you choose. The Google button shows Google's G. The Apple button has no Apple logo yet, although Apple's guidelines put one on it.</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Players use</th>
            <th scope="col">What you need</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><a href="#apple">Apple</a></td>
            <td>A paid Apple developer account, and an app ID that uses Sign in with Apple</td>
          </tr>
          <tr>
            <td><a href="#email">A code by email</a></td>
            <td>A domain on Cloudflare and the paid Workers plan</td>
          </tr>
          <tr>
            <td><a href="#google">Google</a></td>
            <td>A Google Cloud project</td>
          </tr>
          <tr>
            <td><a href="#game">A code from the game</a></td>
            <td>A “Get a code” button in your game. This is how players of Game Center, Play Games and Steam get in, and guests too</td>
          </tr>
        </tbody>
      </table>
      <p>
        For all of them, you need the final web address of your copy, a public key from “Keys and webhooks” in your app, a privacy notice with an https address, and a contact for players. If you change the address of your copy later, keep the old one on your Worker: the page then sends players on to the new address. Change the addresses at Google and Apple too. You also have to be an owner or an admin of the studio.
      </p>

      <h2 id="on">Turn on the page</h2>
      <p>
        Open the app's settings and go to “Player accounts”. It lists what is missing, shows the page as you change it, and has a link to try each way. You can also send the same settings with the API:
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("player_accounts", 0, "json"))}</Json>
      <p>
        <code>ways</code> lists the buttons. If you leave the list empty, the page only takes a code from the game. For Google and Apple, add the ID in <code>google</code> or <code>apple</code> next to it. <code>returns</code> lists every address that can open your game. <code>null</code> for <code>page</code> turns it off and deletes these settings, except the IDs for Google and Apple. They move to <code>delete_with</code>, so players can still <a href="#delete">delete their account</a>. If something is missing, you get <Err of="sign_in_page_incomplete" />.
      </p>
      <p>
        A coding agent can do it too, if it works for an owner or an admin. It asks you before it turns the page on.
      </p>

      <h2 id="apple">Set up Apple</h2>
      <ol className="steps">
        <li>
          <p>
            You need an App ID with “Sign in with Apple”, from an app for iPhone, iPad, Mac, Apple TV or Apple Watch. Apple <a href="https://developer.apple.com/help/account/configure-app-capabilities/configure-sign-in-with-apple-for-the-web/">connects the web sign-in to it</a>.
          </p>
        </li>
        <li>
          <p>Under “Certificates, Identifiers &amp; Profiles”, open Identifiers, press the plus and register a Services ID.</p>
        </li>
        <li>
          <p>Open the Services ID, tick “Sign in with Apple” and press Configure. Choose your App ID. Under “Website URLs”, add the domain of your copy, without <code>https://</code>, and this return URL:</p>
          <Code what="Return URL">{`${APP}/play/back`}</Code>
        </li>
        <li>
          <p>Press Done, Continue and Save.</p>
        </li>
        <li>
          <p>
            Copy the Services ID to the studio's settings in your copy, and to <code>apple</code> in <code>page</code>. The page needs no key file.
          </p>
        </li>
      </ol>

      <h2 id="email">Set up codes by email</h2>
      <ol className="steps">
        <li>
          <p>
            Change your Cloudflare account to the paid Workers plan. On the free plan, <a href="https://developers.cloudflare.com/email-service/">Cloudflare only sends</a> to addresses that you verified in your account.
          </p>
        </li>
        <li>
          <p>Add your domain to that account and turn on Email Sending for it. A <code>workers.dev</code> address can't send email.</p>
        </li>
        <li>
          <p>
            In the domain's settings, turn off <a href="https://developers.cloudflare.com/email-service/configuration/domains/#email-preview">Email preview</a>. It's on for new domains, and Cloudflare then keeps every sent email for about seven days, with the address and the code.
          </p>
        </li>
        <li>
          <p>
            Give your copy a sender, as <a href="/docs/your-own-copy#email">the page about your own copy</a> shows. The codes for players can have another sender than the ones for your team, so a player who marks one as spam doesn't harm your team's.
          </p>
        </li>
        <li>
          <p>
            Set <code>email</code> to <code>true</code> in <code>sign_in</code>, and add <code>"email"</code> to <code>ways</code>. If the copy belongs to someone else, they have to allow your studio first. They do it again when the studio gets a new owner.
          </p>
        </li>
      </ol>
      <ul className="points">
        <li>An address gets up to 3 codes an hour from one game to sign in, and 3 to delete an account. A stranger can ask for codes to someone else's address, up to the same number.</li>
        <li>Codes for players use up to half of the month's emails. If strangers use up the part for new players, those have to wait. Somebody with several accounts can use up the part for known players too, so offer a second way to sign in.</li>
        <li>A code by email fits a game account. Don't use it to protect anything worth money.</li>
        <li>
          Cloudflare lists each email in its <a href="https://developers.cloudflare.com/email-service/observability/logs/">activity log</a> with the address and the subject, also when Email preview is off, and <a href="https://developers.cloudflare.com/email-service/observability/metrics-analytics/">keeps that data for 31 days</a>. Say it in your privacy notice.
        </li>
        <li>
          Cloudflare stops sending to an address that bounced or marked an email as spam. If a player never gets a code, look for the address in <a href="https://developers.cloudflare.com/email-service/concepts/suppressions/">its list of suppressions</a>.
        </li>
      </ul>

      <h2 id="google">Set up Google</h2>
      <ol className="steps">
        <li>
          <p>
            In the Google Cloud console, open <a href="https://console.developers.google.com/auth/clients">Clients</a> and pick your project. Google asks you to fill in Branding first if you haven't: the name of your game and your contact.
          </p>
        </li>
        <li>
          <p>Create a client of type “Web application”. Under “Authorized redirect URIs”, add this address:</p>
          <Code what="Authorized redirect URI">{`${APP}/play/back`}</Code>
        </li>
        <li>
          <p>
            Copy the client ID to the studio's settings in your copy, under “Players sign in with”, and to <code>google</code> in <code>page</code>. Leave out the client secret, because the page doesn't use one.
          </p>
        </li>
        <li>
          <p>
            Publish the app under <a href="https://support.google.com/cloud/answer/15549945">Audience</a>. Google may want to verify your brand before it shows your game's name and logo.
          </p>
        </li>
      </ol>
      <p>
        <a href="https://developers.google.com/identity/openid-connect/openid-connect">Google compares the address</a> letter by letter. If it's different, players see an error at Google and never reach your page.
      </p>

      <h2 id="game">Let players in with a code from the game</h2>
      <p>
        Game Center, Play Games and Steam sign players in <a href="/docs/sign-in">inside your game</a>. To bring such a player to the page, add a “Get a code” button to your game. It <Ref id="guest-move-code">asks for a code</Ref> with the player's secret and shows it, and the player types it on the page. The code works once, for 10 minutes. Show a warning next to it: whoever has the code gets into the account.
      </p>
      <p>Google says that Play Games must not be a game's only account. Guests, or a second way that players can join, cover this.</p>

      <h2 id="open">Open the page from your game</h2>
      <p>
        Your game opens the page in the system browser and gets the player back with a code. <a href="/docs/sign-in#browser">The code for it</a> is there for the web, Unity, Android and iPhone. The page never opens an address that isn't in <code>returns</code>, and the player sees where the button leads before they press it.
      </p>
      <Code what="What your game adds to the address">{`${APP}/play/PUBLIC_KEY#challenge=...&state=...&back=...`}</Code>
      <ul className="points">
        <li>With <code>#show=code</code> and nothing else, the page shows a code that the player types in your game. Use that on a TV, on a console, in the Steam overlay and in an iframe.</li>
        <li>With nothing after the address, players see their account: their nickname, a code for another device and the button to delete it.</li>
      </ul>

      <h2 id="delete">Link to the page that deletes an account</h2>
      <Code what="The address for your store listing">{`${APP}/play/PUBLIC_KEY/delete`}</Code>
      <p>
        Google Play <a href="https://support.google.com/googleplay/android-developer/answer/13327111">asks for a web page</a> where players can request a deletion, and this one also deletes the account. The player proves that it's theirs, then confirms once more. Your game also needs its own delete button, because Apple and Google Play ask for one in the game.
      </p>
      <ul className="points">
        <li>The page opens for every app with a public key, also while your app is closed or the sign-in page is off. Set <code>contact</code> and <code>privacy_url</code> in any case, because the page shows them.</li>
        <li>It takes a code by email if your copy can send one, and Google and Apple if you've set their IDs. You can turn off the sign-in page and they still work here.</li>
        <li>It also takes a code from the game, but not while your app is closed. Players of Game Center, Play Games and Steam then delete their account in the game, or write to you.</li>
      </ul>
      <p>
        <a href="/docs/players#delete">What stays after a deletion</a>, and for how long, is the same as when your server deletes a player.
      </p>
      <p>
        For an Apple account, Apple also wants you to <a href="https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens">revoke its token</a>. That takes your private key, which your copy doesn't have. After the deletion, the page tells players who may have used Apple how to remove your game in their Apple Account themselves.
      </p>

      <h2 id="look">Match it to your game</h2>
      <Json what="In sign_in.page">{{ look: { look: "light", accent: "2563eb", radius: 12, font: "system" }, words: { title: "Welcome back to {game}" } }}</Json>
      <p>
        <code>look</code> takes the <a href="/docs/embed">colors and fonts of an embed</a>. If a color is too hard to read, the page adjusts it. Your app's logo is shown unless you set <code>logo</code> to <code>false</code>.
      </p>
      <p>
        You can replace every sentence with your own, up to 200 characters each. The page fills in <code>{"{game}"}</code> and <code>{"{developer}"}</code> anywhere. The other names in braces work only where they appear below. To translate the page, replace all of them. With a right-to-left <code>title</code>, the whole page runs from right to left.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">What it says</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(PLAY_WORDS).map(([name, text]) => (
            <tr key={name}>
              <td>
                <code>{name}</code>
              </td>
              <td>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="notice">What to put in your privacy notice</h2>
      <p>
        <T>{needLine("sign_in_page")}</T>
      </p>
      <p>
        Every screen for your game links to your notice and shows your contact. The page sets no cookie, loads nothing from another company, and keeps the player's secret only until the page is closed or reloaded.
      </p>

      <h2 id="test">Test it</h2>
      <p>
        In a <a href="/docs/test-app">test app</a>, the page says TEST and has one field for a made-up name. It needs no IDs and sends no email. In your live app, sign in once with each button and a real account before you release your game, on a phone and on a computer. It's the only way to know that each button works with your settings.
      </p>

      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {CANNOT.player_accounts.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>
    </>
  ),
};
