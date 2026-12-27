import { CANNOT } from "../worker/guide";
import { needLine, noticeOf } from "../worker/consent";
import { PURCHASES } from "../worker/numbers";
import { Ending, Err, ForAdults, Ref, Stores, call } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/** Purchases at Apple and Google. What the two consoles call things was read on their own pages. */
export const purchases: Page = {
  path: "/docs/purchases",
  nav: "Purchases",
  title: "Check in-app purchases on the server | ScoreRoost docs",
  description: "Check App Store and Google Play purchases on the server, give each one once, and take back what a refund covers. With code to copy.",
  body: (
    <>
      <h1>Check in-app purchases on the server</h1>
      <p>
        A player buys 100 gems in your game. Your copy checks the purchase with Apple or Google, adds the gems once, and takes them back if the store refunds the money. Your game still sells with StoreKit or Play Billing, so nothing changes in the store.
      </p>
      <p>
        We built this from Apple's and Google's public documentation, and nobody has tried it with a real purchase yet. <a href="#try">Buy each product as a test</a> before you sell it.
      </p>
      <ForAdults of="purchases" />

      <h2 id="on">Turn purchases on and add a product</h2>
      <p>
        It's off by default. Send the currency, the products and <code>purchases</code> with <Ref id="save-setup">your app's setup</Ref>, or use the Purchases page of your app. In your copy or through a coding agent, only an owner or an admin of the studio can change them.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("purchases", 0, "json"))}</Json>
      <dl className="fields">
        <div>
          <dt>
            <code>apple</code> <code>google</code> <span>of a product</span>
          </dt>
          <dd>Its product ID in each store. One of the two is enough.</dd>
        </div>
        <div>
          <dt>
            <code>apple</code> <code>google</code> <span>in <code>purchases</code></span>
          </dt>
          <dd>
            Your game itself: up to {PURCHASES.bundles} bundle IDs at Apple, and one package name at Google. A purchase from any other game is refused.
          </dd>
        </div>
        <div>
          <dt>
            <code>from</code>
          </dt>
          <dd>
            Who sends a purchase. <code>server</code> is the safest and the default. With <code>signed_in</code>, the game can send it for players who <a href="/docs/sign-in">signed in</a>, and with <code>everyone</code> for guests too.
          </dd>
        </div>
      </dl>

      <h3 id="kinds">What each kind of product can give</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Kind</th>
            <th scope="col">For</th>
            <th scope="col">Gives</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <code>once</code>
            </td>
            <td>What a player can buy again, such as 100 gems</td>
            <td>Currencies and items, for the one player who bought it</td>
          </tr>
          <tr>
            <td>
              <code>permanent</code>
            </td>
            <td>What a player buys once, such as a hat</td>
            <td>Only items that a player has once</td>
          </tr>
          <tr>
            <td>
              <code>subscription</code>
            </td>
            <td>What ends when nobody pays</td>
            <td>Only items that a player has once, until the end of the paid period</td>
          </tr>
        </tbody>
      </table>
      <p>
        A <code>permanent</code> product or a subscription goes to the player who sent it last. So it comes back on a new phone, even if the player starts there as a new guest, once the game <a href="#restore">sends it again</a>. It can change players {PURCHASES.moves} times in {PURCHASES.move_days} days.
      </p>
      <p>
        Somebody paid, so a purchase counts even if the currency is at its <code>most</code> or you turned the product off. To stop selling something, take it out of the store.
      </p>

      <h2 id="google">Connect Google Play</h2>
      <p>Google only answers someone with a key, so your copy needs one. For Apple you need no key, because Apple signs each purchase.</p>
      <ol className="steps">
        <li>
          <p>
            In Google Cloud, <a href="https://developers.google.com/android-publisher/getting_started">turn on the Google Play Developer API and create a service account</a>. Create a key of type JSON for it.
          </p>
        </li>
        <li>
          <p>
            In the Play Console, invite the service account's email address as a user. Give it the rights to see financial data, and to manage orders and subscriptions. Your copy needs the first one for refunds, and the second one to confirm purchases.
          </p>
        </li>
        <li>
          <p>In your copy, open the Purchases page of your app and paste the JSON file. It's stored encrypted and never shown again. Never put it in your game or in a chat with your coding agent. An agent that you let manage everything can send the file through <a href="/docs/mcp#files">a link that works once</a>, so give it the path and not the text.</p>
        </li>
      </ol>
      <p>
        Google gives the money back if nobody confirms a purchase within 3 days. Your copy confirms it as soon as it counted. <code>finish</code> in the response is <code>true</code> once Google took that.
      </p>

      <h2 id="apple">Let Apple report refunds</h2>
      <ol className="steps">
        <li>
          <p>
            <a href="/docs/reading">Create a public key</a> for your app, if it has none.
          </p>
        </li>
        <li>
          <p>
            Copy the address for Apple from the Purchases page of your app. In App Store Connect, <a href="https://developer.apple.com/help/app-store-connect/configure-in-app-purchase-settings/enter-server-urls-for-app-store-server-notifications">add it for server notifications</a> under production. Choose version 2.
          </p>
        </li>
        <li>
          <p>
            Do the same with the address of your <a href="/docs/test-app">test app</a>, under the sandbox. Never put that one under production, or refunds of real purchases don't reach your live app.
          </p>
        </li>
      </ol>
      <p>
        The address has your public key in it. If you stop that key, copy the new address to App Store Connect too. Otherwise your copy doesn't hear about refunds and renewals at Apple.
      </p>

      <h2 id="send">Send a purchase from your server</h2>
      <p>
        Your game passes the purchase to your server, and your server sends it to <Ref id="count-purchase">this call</Ref>. Take the player from your own session, never from the request.
      </p>
      <Code what="Your server, in JavaScript">{sample("purchases", 0)}</Code>
      <p>For Apple, <code>signed</code> is the <a href="https://developer.apple.com/documentation/storekit/verificationresult/jwsrepresentation-21vgo">jwsRepresentation</a> of the transaction in StoreKit 2. For Google, <code>product</code> is the product ID and <code>token</code> is the purchase token from Play Billing.</p>
      <Json what="Response">{call("count-purchase").example.answer!}</Json>
      <p>
        You can safely send the same purchase again. It counts once, and the response then has <code>again: true</code> and an empty <code>gave</code>. You need no <code>Idempotency-Key</code>.
      </p>

      <h3 id="no-server">Without a server</h3>
      <p>
        Set <code>from</code> to <code>signed_in</code> or <code>everyone</code>, and send it from the game with the player's secret. A player can't fake a purchase this way, because your copy checks each one. This code uses <code>API</code> and <code>state</code> from <a href="/docs/no-server">the example for a game without a server</a>:
      </p>
      <Code what="Your game">{sample("purchases", 1)}</Code>

      <h2 id="open">Send every open purchase when the game starts</h2>
      <p>
        If a phone loses its signal right after the payment, the purchase stays open in the store. So send all open purchases at each start and after each payment, and finish one only when the response says so. With a server, <code>countPurchase</code> is your game's call to it. The two functions at the top are yours to write:
      </p>
      <Code what="Your game">{sample("purchases", 2)}</Code>
      <p>
        In StoreKit 2, the open ones are in <a href="https://developer.apple.com/documentation/storekit/transaction/unfinished">Transaction.unfinished</a>. With Play Billing, call <a href="https://developer.android.com/google/play/billing/integrate">queryPurchasesAsync</a>. We only ran the JavaScript above, and have no tried code for StoreKit or Play Billing yet.
      </p>

      <h3 id="restore">Bring purchases back on a new device</h3>
      <p>
        At Apple, a finished purchase isn't open any more. So the game also has to send what is in <a href="https://developer.apple.com/documentation/storekit/transaction/currententitlements">Transaction.currentEntitlements</a>. It lists the <code>permanent</code> products and the subscriptions that the player has. Send it at the first start on a device, after the game created a new guest, and when the player presses “Restore purchases”. At Google, <code>queryPurchasesAsync</code> returns what the player owns, also after it was confirmed.
      </p>
      <p>
        Don't send Apple's list at each start. Two devices with two guests would then take the purchase from each other.
      </p>

      <h3 id="refused">When a purchase doesn't count</h3>
      <p>Give the player nothing, and leave the purchase open unless the table says otherwise.</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Error</th>
            <th scope="col">What to do</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <Err of="purchase_waits" />
            </td>
            <td>The player still has to pay, for example in cash at a shop. Tell them it comes later.</td>
          </tr>
          <tr>
            <td>
              <Err of="purchase_refunded" />, <Err of="purchase_used" />
            </td>
            <td>Finish it. The money went back, or another player already got it.</td>
          </tr>
          <tr>
            <td>
              <Err of="unknown_product" />, <Err of="other_store_app" />
            </td>
            <td>Your setup doesn't have this product or this game. Correct it, and the next start counts the purchase.</td>
          </tr>
          <tr>
            <td>
              <Err of="store_silent" />
            </td>
            <td>
              Google couldn't be asked. <code>because</code> says why: <code>no_key</code> and <code>key_refused</code> are for you to fix on the Purchases page. Send it again after <code>Retry-After</code>.
            </td>
          </tr>
          <tr>
            <td>
              <Err of="purchase_elsewhere" />
            </td>
            <td>
              It changed players {PURCHASES.moves} times in {PURCHASES.move_days} days. It stays with the player who has it now.
            </td>
          </tr>
          <tr>
            <td>
              <Err of="bad_purchase" />, <Err of="purchase_too_old" />
            </td>
            <td>
              The store doesn't know it, or it's too old: made more than {PURCHASES.young_days} days ago if it can be bought again, or signed by Apple more than {PURCHASES.refund_days} days ago. Show the player how to reach you.
            </td>
          </tr>
        </tbody>
      </table>

      <h2 id="refunds">What happens after a refund</h2>
      <p>
        Apple tells your copy at once, and your copy asks Google once a day. It then takes back what's left of the purchase. A balance never goes below 0: if the player has 30 of the 100 gems left, those 30 go. <code>short</code> then says that 70 are missing, and you decide what to do.
      </p>
      <ul className="points">
        <li>
          You see it on the Purchases page, on the player's page and with <Ref id="list-purchases">this call</Ref>.
        </li>
        <li>
          The <a href="/docs/webhooks">webhook</a> <code>purchase.refunded</code> tells your server. <code>purchase.counted</code> tells it about each new purchase.
        </li>
        <li>If you turn purchases off, refunds of earlier ones are still taken back.</li>
        <li>If you replace Google's key, your copy asks for the refunds of the last 29 days again.</li>
      </ul>

      <h2 id="try">Test before you sell</h2>
      <ol className="steps">
        <li>
          <p>
            Create a <a href="/docs/test-app">test app</a>. It takes only test purchases. It needs its own key for Google.
          </p>
        </li>
        <li>
          <p>
            Buy each product with a <a href="https://developer.apple.com/documentation/storekit/testing-in-app-purchases-with-sandbox">sandbox account at Apple</a> and as a <a href="https://developer.android.com/google/play/billing/test">license tester at Google</a>. Check that it shows on the Purchases page and that the player got it once.
          </p>
        </li>
        <li>
          <p>Close the game right after a payment, then start it again. The purchase should count at the start.</p>
        </li>
        <li>
          <p>Refund one, and check that the gems are gone. At Google this can take a day. In the Play Console, choose to remove the purchase too, or your copy never hears of the refund.</p>
        </li>
        <li>
          <p>
            Apple's reviewers and TestFlight buy without paying too. While they test your real app, set <code>test</code> in <code>purchases</code> to <code>true</code>, and put the live app's address for Apple under the sandbox. Their purchases then give for real. After the review, turn it off and put the test app's address back.
          </p>
        </li>
      </ol>

      <h3 id="stores">What the app stores ask for</h3>
      <Stores of="purchases" />

      <h2 id="tell">What to tell your players</h2>
      <p>
        <T>{needLine("purchases")}</T>
      </p>
      <Code what="Your privacy notice" prose>{noticeOf(["purchases"]).join(" ")}</Code>
      <p>
        Your copy stores a code made from the store's ID of the purchase. It stores no order number, token, price or country. When a player is deleted, <code>purchase_marks</code> in the response says how many of these codes stay for a while without the player ID.
      </p>

      <Ending
        cost={[
          "Each purchase is one call to your copy, and so is each time you send it again. Asking Apple or Google costs nothing extra in calls.",
          `An app can have ${PURCHASES.products} products, and each one can give up to ${PURCHASES.gives} things.`,
          `From the game, a player can send ${PURCHASES.sent_an_hour} purchases an hour. After ${PURCHASES.wrong_a_day} that Google doesn't know, they wait until midnight UTC. A guest can ask about a purchase that isn't paid yet ${PURCHASES.waits_a_day} times a day. Guests created by the game also share a daily limit for each of these two.`,
          <>
            If a <a href="/docs/limits">spending limit</a> stops calls from games, up to {PURCHASES.late_a_day} purchases a day still count for the app, because somebody paid for them.
          </>,
        ]}
        cannot={CANNOT.purchases.map((line) => (
          <T key={line}>{line}</T>
        ))}
      />
    </>
  ),
};
