import { forAdults } from "../../worker/children";
import { GIFT_CODES, PURCHASES } from "../../worker/numbers";
import { REASONS } from "../../worker/reasons";
import { nameOf } from "../home/people";
import { type Art, Drawing } from "./art";
import { Egg } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { BATCH, BEGIN, BUY, BUY_KEY, FROM_APPLE, FROM_GOOGLE, NOW_COSTS, PACK, SETUP, SHARED, SINGLE, codeOf, saysOf } from "./loot";
import { Untried } from "./untried";

const [STAR, MOON] = [nameOf(3), nameOf(11)];
/** The nine players of the opening, from the lowest score to the highest. items.css has their places. */
const PLAYERS: { wears?: Art; who?: string; what?: string }[] = [{}, {}, {}, { wears: "star", who: STAR, what: "Star" }, {}, { wears: "moon-stars", who: MOON, what: "Moon" }, {}, { wears: "crown", who: "You", what: "Crown" }, {}];
const says = saysOf("refunded", BEGIN);
const shown = codeOf("refunded", BEGIN);

export const items: Show = {
  path: "/items",
  title: "Game inventory API and purchase checks | ScoreRoost",
  description: "Add an inventory, gift codes and purchase checks to your game. Refunds at Apple or Google take back the gems and items that the player still has.",
  sky: "dusk",
  files: ["items.css", "items.js"],
  body: (
    <>
      <Opening
        title="Add an inventory to your game and check store purchases"
        lead="Set up hats, potions and packs that players can own, buy with coins, use and wear. When someone pays in the App Store or on Google Play, ScoreRoost checks the purchase before it gives them anything, and a refund takes back what they still have."
        more={["/docs/items", "Items docs"]}
      >
        <div className="worn" role="img" aria-label={`A leaderboard with nine players. You are second and wear a crown. ${STAR} wears a star, and ${MOON} wears a moon.`}>
          {PLAYERS.map(({ wears, who, what }, i) => (
            <span key={i} className={who === "You" ? "you" : undefined}>
              <Egg blue={who === "You"} />
              {wears && <Drawing of={wears} />}
              {who && (
                <small>
                  <b>{who}</b> {what}
                </small>
              )}
            </span>
          ))}
        </div>
        <div className="wrap told">
          <p>This is one weekly leaderboard. Each egg is a player, and further right is a higher score. Your game gets what each player wears from the API and draws it. Players only see each other's items once you turn that on.</p>
          <Untried of="items" />
        </div>
      </Opening>

      <section className="part wrap" id="shop">
        <div className="split">
          <div>
            <h2>Players pay the price they saw</h2>
            <p>
              An item has a key, a title, an icon and, if you sell it, a price in one of <a href="/currencies">your currencies</a>. ScoreRoost checks the price, the balance and whether the player has room for more. Then it takes the coins and hands over the item in one step.
            </p>
            <p>Your game sends the price that was on screen. If you changed it while the shop was open, nothing is bought, and the response has the new price to show.</p>
            <p>Some items stack, such as potions, up to a number you choose. Others are unique, so a player has one or none. If you stop selling an item, everyone who owns it keeps it.</p>
          </div>
          <div className="pair">
            <Sample what="Buy a crown from your server">{`curl https://scores.example.com/v1/players/u_1001/items/buy \\
  -H "Authorization: Bearer $SCOREROOST_KEY" \\
  -H "Idempotency-Key: ${BUY_KEY}" \\
  -H "Content-Type: application/json" \\
  -d '${BUY}'`}</Sample>
            <Sample what={`Response when the price is ${NOW_COSTS} by now`}>{`{
  "error": "price_changed",
  "message": "${REASONS.price_changed}",
  **"price": { "currency": "coins"**, **"amount": ${NOW_COSTS} }**
}`}</Sample>
          </div>
        </div>
      </section>

      <section className="part wrap" id="refunds">
        <div className="head">
          <h2>Refund a purchase and see what the player keeps</h2>
          <p>A player buys a crown pack with real money, spends some of the gems and gets a refund from the store.<span id="drag" hidden> Drag the egg to choose how many gems are left by then, then refund the purchase.</span></p>
        </div>
        {/* Without the script it shows the finished refund, because that says the most. */}
        <div className="lane" id="lane">
          <i className="string" aria-hidden="true" />
          <span className="was" id="was" aria-hidden="true">
            <Egg />
            <small>{BEGIN} gems before</small>
          </span>
          <span className="now" aria-hidden="true">
            <Egg blue />
          </span>
          <span className="crown" id="crown" aria-hidden="true" hidden>
            <Drawing of="crown" />
          </span>
          <input className="perch" id="left" type="range" min="0" max={PACK} step="10" defaultValue={BEGIN} hidden />
        </div>
        <p className="ends" aria-hidden="true">
          <span>0 gems</span>
          <span>
            {PACK} gems<span>, the whole pack</span>
          </span>
        </p>
        <div className="bench">
          <div>
            <p className="chosen" id="chosen" hidden>
              <label htmlFor="left">Gems left when the refund comes</label> <output htmlFor="left" id="gems" aria-live="off">{BEGIN}</output>
            </p>
            <button className="button main" type="button" id="refund" hidden>
              Refund the purchase
            </button>
            <p className="says">
              <b id="big">{says.big}</b> <span id="small">{says.small}</span>
            </p>
            <p className="sr" id="said" role="status" />
          </div>
          <div id="code">
            <Sample what={shown.what}>{shown.code}</Sample>
          </div>
        </div>
        <div className="under">
          <p>If the player had also won the crown in a quest, they'd keep it. If Apple cancels a refund, the player gets back what it took. ScoreRoost doesn't stop anyone from playing after a refund. You get the webhook and decide.</p>
          <p>Apple tells your copy about a refund once you've added its address in App Store Connect. ScoreRoost asks Google once a day, and only learns about a refund there if you also remove the purchase in the Play Console.</p>
        </div>
      </section>

      <section className="part wrap" id="purchases">
        <div className="head">
          <h2>Check App Store and Google Play purchases before you give anything</h2>
          <p>Your game sells in the store as usual, and ScoreRoost never handles the money. It checks that a purchase is real and that it's new.</p>
        </div>
        <ol className="checks">
          <li>
            <div>
              <h3>Send what the store gave you</h3>
              <p>From Apple that's the signed transaction. From Google it's the product ID and the purchase token. Send it from your server, or straight from the game if you allow that.</p>
            </div>
            <Sample what="Body of POST /v1/players/u_1001/purchases, for each store">{`${FROM_APPLE}\n\n${FROM_GOOGLE}`}</Sample>
          </li>
          <li>
            <div>
              <h3>ScoreRoost checks it</h3>
              <p>For Apple it checks the signature. For Google it asks Google, with a key from your own Google account. A made-up purchase is refused, and so is a real one from another app.</p>
            </div>
            <Sample what="Response to a purchase that the store doesn't confirm">{`{\n  **"error": "bad_purchase"**,\n  "message": "${REASONS.bad_purchase}"\n}`}</Sample>
          </li>
          <li>
            <div>
              <h3>The player gets the pack once</h3>
              <p>
                The same purchase can arrive ten times and still counts once. When the response has <code>"finish": true</code>, your game can finish the transaction in the store. If it's <code>false</code>, or there's no response, send the purchase again the next time the game starts.
              </p>
            </div>
            <Sample what="In the response">{`"again": false, **"finish": true**`}</Sample>
          </li>
        </ol>
        <p className="after">
          Send every open purchase at each start, because Google gives the money back if nobody confirms a purchase within three days. ScoreRoost confirms it for you once it has counted. <a href="/docs/purchases">The purchase docs</a> have JavaScript for your server and your game, and name the calls you need in StoreKit 2 and Play Billing.
        </p>
        <h3 className="kinds">What a product can be</h3>
        <dl className="lines">
          <div>
            <dt>
              Can be bought again: <code>once</code>
            </dt>
            <dd>Gems, potions, or both. Each purchase gives its content one time, and players can buy it as often as they like.</dd>
          </div>
          <div>
            <dt>
              Bought one time and kept: <code>permanent</code>
            </dt>
            <dd>
              An item such as a founder's hat. If a player changes phones, the item moves to whichever player sent the purchase last, up to {PURCHASES.moves} times in {PURCHASES.move_days} days.
            </dd>
          </div>
          <div>
            <dt>
              A subscription: <code>subscription</code>
            </dt>
            <dd>The player has its items while it runs. When it ends, they're taken away, unless the player also earned them.</dd>
          </div>
        </dl>
      </section>

      <section className="part wrap" id="codes">
        <h2>One gift code for everyone, or a thousand that work once</h2>
        <div className="codes">
          <div>
            <p className="code">{SHARED}</p>
            <p>For a stream, a post or a patch note. You pick the word, how many players can use it and when it ends. Each player can use it once.</p>
          </div>
          <div>
            <p className="code">{SINGLE}</p>
            <p>For a press list, a giveaway or a support reply. You get up to {GIFT_CODES.a_call.toLocaleString("en-US")} at a time, and each one works for one player.</p>
          </div>
        </div>
        <p className="after">A code can give coins, items or an achievement. For a mobile game, check what the App Store and Google Play allow before you offer codes.</p>
        <div className="split">
          <dl className="lines">
            <div>
              <dt>Someone types it in lowercase</dt>
              <dd>It works. Spaces and dashes don't matter either.</dd>
            </div>
            <div>
              <dt>Someone tries a second code from the same batch</dt>
              <dd>They're told they already had one. The code isn't used up, so they can pass it on.</dd>
            </div>
            <div>
              <dt>Someone guesses</dt>
              <dd>After too many wrong codes in a day, shared codes stop working for that player until the next day.</dd>
            </div>
            <div>
              <dt>You lose the list</dt>
              <dd>ScoreRoost shows single-use codes once and stores only a keyed hash of each. Delete the batch and make new ones.</dd>
            </div>
          </dl>
          <div>
            <Sample what="Make the shared code with PUT /v1/gift-codes/launch">{BATCH}</Sample>
            <p className="quiet">
              With <code>signed_in</code>, players who signed in can redeem it in the game. Leave it out, and only your server can. Here are <a href="/docs/items#gift-codes">the gift code docs</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="setup">
        <div className="split">
          <div>
            <h2>Set up the shop, the crown pack and the store checks</h2>
            <p>
              This is the setup behind this page. Send it with <code>POST /v1/setup</code>, fill in the forms of the dashboard, or <a href="/agents">let your coding agent write it over MCP</a>. It can set up a batch of gift codes too, but no tool shows it a code, and it can't give an item to a player.
            </p>
            <p>
              Items don't have to be sold. <a href="/achievements">Achievements and quests</a>, leaderboard prizes and rules can give them, just as they give coins. A player can wear one item in each slot, and you name the slots. A glove can fit either hand, and one call changes a whole outfit.
            </p>
            <p>You can sell several things as one pack for coins, and the API says what's in it.</p>
          </div>
          <div>
            <Sample what="In the body of POST /v1/setup">{SETUP}</Sample>
            <p className="quiet">
              <code>show</code> lets other players see what someone wears, on boards, among friends and in matches. It's off until you turn it on, and so is everything else on this page.
            </p>
          </div>
        </div>
      </section>

      <section className="part wrap" id="limits">
        <div className="split">
          <div>
            <h2>What ScoreRoost doesn't sell, trade or check</h2>
            <p>
              Your privacy notice has to tell players what you keep: what they own, which gift codes they used and a mark for each purchase. The mark is made from the store's ID with a secret key. If a player deletes their data, it can stay without their player ID for up to {PURCHASES.kept_days} days, or {PURCHASES.refund_days} days after a refund. The docs have <a href="/docs/privacy#list">the sentences for your notice</a>. Also tell players about <a href="/docs/purchases">their right to withdraw from a purchase</a>.
            </p>
            <p>
              {forAdults("purchases")} Here's <a href="/docs/privacy#children">everything it can't use</a>.
            </p>
          </div>
          <ul className="lacks">
            <li>It takes no money. Players pay Apple or Google, and ScoreRoost checks the purchase.</li>
            <li>It checks purchases in the App Store and on Google Play only.</li>
            <li>It can't say what a store allows. Apple's rules name no exception for gift codes that are typed into an app, so <a href="/docs/items#stores">read them first</a>.</li>
            <li>It doesn't draw random items, and it has no setting for boxes with a random prize.</li>
            <li>Players can't trade items or send them to each other.</li>
            <li>It doesn't know prices in the store, trials or failed payments.</li>
            <li>Every copy of an item is the same. Items have no level, no serial number and no crafting.</li>
            <li>The embed and the share cards don't draw what players wear. Your game does.</li>
          </ul>
        </div>
      </section>

      <End title="Add a crown that players can win and wear" says="Deploy your copy, add the crown from this page and give it to a player in a test app. The shop, the codes and the store checks can come later." next={["/currencies", "/achievements", "/your-cloud"]} />
    </>
  ),
};
