import { CANNOT, ITEMS_SETUP } from "../worker/guide";
import { CODES_DAYS, TIMES } from "../worker/end-dates";
import { needLine, noticeOf } from "../worker/consent";
import { GIFT_CODES, GIFT_CODE_TRIES as TRIES, ITEMS, SETUP_BYTES } from "../worker/numbers";
import * as s from "../worker/schemas";
import { Check, Err, ForAdults, Ref, Stores, call, count, fields } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/** Items and gift codes. The code is that of the guides that agents read, and test/items-docs.test.ts runs it. */
export const items: Page = {
  path: "/docs/items",
  nav: "Items and gift codes",
  title: "Items, an in-game shop and gift codes | ScoreRoost docs",
  description: "Give players hats, keys and potions, sell them for the coins of your game, and hand out gift codes. With code for your server and for your game.",
  body: (
    <>
      <h1>Add items, a shop and gift codes</h1>
      <p>
        Players can own things in your game: a hat, a key, five potions. They get them as a reward, with a gift code or from your server, or buy them with coins they earned. ScoreRoost checks the price and the balance, so nobody pays twice or gets something for nothing. An app without items has nothing to turn off.
      </p>
      <Json what="In the body of POST /v1/setup">{ITEMS_SETUP}</Json>
      <p>
        That's a whole shop: a hat to wear, a potion that stacks up to 99, a pack with both, and an achievement that pays for it. We haven't tried items or gift codes in a real game yet, so play your own shop through in a <a href="/docs/test-app">test app</a> first.
      </p>

      <h2 id="add">Add your items</h2>
      <ol className="steps">
        <li>
          <p>
            Make a <a href="/docs/points">currency</a> if you want to sell something. You don't need one to give items away.
          </p>
        </li>
        <li>
          <p>
            Open Items in your app and add each one with a title, a picture and a price. Or send the setup above to <Ref id="save-setup">POST /v1/setup</Ref>.
          </p>
        </li>
        <li>
          <p>Decide who can use items in the game. It starts with only your server.</p>
        </li>
      </ol>
      <Check />
      <h3>Settings of an item</h3>
      {fields(s.item, "items")}
      <ul className="points">
        <li>A bundle has <code>holds</code>. Whoever gets it gets everything in it, and nobody owns the bundle itself. It can't hold another bundle.</li>
        <li>You can't delete an item, because players may own it. Turn it <code>off</code>: nobody can get, buy or wear it any more, and players keep what they have. A bundle that holds it isn't sold either and leaves the public list.</li>
        <li>A <code>secret</code> item isn't in the public list, but a bundle still names it in <code>holds</code>.</li>
        <li>
          Achievements, quests, rules and board prizes can give items too. Use <code>{'{ "item": "potion", "amount": 3 }'}</code> wherever you'd put a currency.
        </li>
        <li>
          One save can be {SETUP_BYTES / 1024} KB at most, so send a large catalog in several calls. An item that you leave out of a save stays.
        </li>
      </ul>

      <h3 id="outfit">Several places and whole outfits</h3>
      <p>
        An item can fit several places, such as a paint for a car and a helmet. Name each of them in <code>slots</code>. A player who owns it can wear it in one or in several of them at once.
      </p>
      <p>
        <Ref id="wear-outfit">One call sets a whole outfit</Ref>, all of it or none. What you don't name comes off, and <code>{'{ "worn": {} }'}</code> takes off everything.
      </p>

      <h3 id="free">Free things for everyone</h3>
      <p>
        A rule on an action that your server sends gives the item, and then the player can wear it. A rule doesn't run on an action that a game sends itself, so a game without a server hands out starter items with a <a href="#gift-codes">shared gift code</a>. Set the batch's <code>from</code> to <code>everyone</code>, and send the code once for each new player.
      </p>

      <h2 id="server">Sell and give items from your server</h2>
      <Code what="Your server, in JavaScript">{sample("items", 0)}</Code>
      <Json what="Response to a purchase">{call("buy-item").example.answer}</Json>
      <ul className="points">
        <li>
          <code>price</code> is the price that the player saw. If you changed it since, they get <Err of="price_changed" /> and pay nothing.
        </li>
        <li>
          Too few coins? The answer is <Err of="not_enough" />, and nothing changes.
        </li>
        <li>
          Send an event for a new player first, or you get <Err of="no_player" />.
        </li>
        <li>
          <Ref id="use-item">Use an item up</Ref>, <Ref id="wear-item">put one on</Ref>, or <Ref id="item-log">read what came and went</Ref> with the other calls.
        </li>
      </ul>

      <h2 id="who">Let the game do it</h2>
      <p>
        With <code>item_use</code>, players buy, use and wear items straight from the game. An owner or an admin turns it on under Items.
      </p>
      <ul className="points">
        <li><code>server</code> is the default. Only your server and the pages of your app change items.</li>
        <li>
          <code>signed_in</code> is for players who <a href="/docs/sign-in">signed in</a>. A guest gets <Err of="sign_in_first" />.
        </li>
        <li><code>everyone</code> lets guests in too. Anyone can create guests, so expect some junk.</li>
      </ul>
      <p>
        These lines go under the code of <a href="/docs/no-server">games without a server</a>, and use its <code>call</code> and <code>state</code>:
      </p>
      <Code what="Your game">{sample("items", 1)}</Code>
      <ul className="points">
        <li>Keep the id of a press until you have a response. Sent again with the same id, a purchase counts once.</li>
        <li>
          After <Err of="price_changed" />, <Err of="not_for_sale" /> or <Err of="item_full" />, load the shop and the player's items again.
        </li>
        <li>A changed game can't buy for less, or use what the player doesn't own. What an item does in the game is still up to your code.</li>
      </ul>
      <h3>Show others what a player wears</h3>
      <p>
        Set <code>show</code> to <code>true</code>, and <code>worn</code> is part of a player's line on boards, in leagues, among friends and in matches. It's off by default. When the item came from a subscription that ended, others can still see it until the daily clean-up. <T>{needLine("worn_items")}</T>
      </p>
      <ForAdults of="worn_items" />

      <h2 id="gift-codes">Hand out gift codes</h2>
      <p>
        A gift code gives a player currencies, items or an achievement. Make them on the Gift codes page of your app, or from your server.
      </p>
      <h3>One code for everyone</h3>
      <Code what="Your server, in JavaScript">{sample("gift_codes", 0)}</Code>
      <h3>Codes that work once</h3>
      <p>
        Leave out <code>code</code> and <code>most</code>, then make up to {count(GIFT_CODES.a_call)} codes in one call.
      </p>
      <Code what="Your server, in JavaScript">{sample("gift_codes", 1)}</Code>
      <p>
        Save the codes from this response right away. ScoreRoost only keeps a hash of each, so nobody can show them again. If you lose them, delete the batch and make another.
      </p>
      <h3>When a player types one</h3>
      <Code what="Your server, in JavaScript">{sample("gift_codes", 2)}</Code>
      <p>Without a server, add this under the code of your game, and let the batch take codes from it with <code>from</code>:</p>
      <Code what="Your game">{sample("gift_codes", 3)}</Code>
      <Json what="Response">{call("redeem-code").example.answer}</Json>
      <ul className="points">
        <li>Capital letters, spaces and dashes don't matter.</li>
        <li>
          Each player can use one code of a batch. The next one gets <Err of="gift_code_had" /> and isn't used up.
        </li>
        <li>
          Wrong, used and expired codes all get <Err of="wrong_gift_code" />. Tell the player that the code doesn't work, and leave it at that.
        </li>
        <li>
          After {TRIES.player} wrong codes in a day, a player gets <Err of="gift_code_tries" /> until midnight UTC. Only codes that work once still work for them. Guests that games made also share a daily limit for wrong codes.
        </li>
        <li>Give a shared code at least {GIFT_CODES.short} characters that are hard to guess, and a limit that you can afford.</li>
        <li>
          The <code>gift_code.redeemed</code> <a href="/docs/webhooks">webhook</a> tells your server which player used a batch and what they got. It never has the code.
        </li>
      </ul>
      <h3 id="stores">Codes in the app stores</h3>
      <Stores of="gift_codes" />
      <h3>Change or stop a batch</h3>
      <p>
        Send the same <Ref id="save-gift-codes">PUT</Ref> again. Once a player used a code, only the title, the limit and the end can change. An <code>ends</code> in the past stops every code at once, and so does <Ref id="delete-gift-codes">deleting the batch</Ref>. Players keep what they got.
      </p>
      <p>
        Batches use the real time, even in a test app with its clock ahead. If you reset a test app, its batches count from 0 again, but codes that worked once stay used.
      </p>

      <h2 id="tell">What to tell your players</h2>
      <ul className="points">
        <li><T>{needLine("items")}</T></li>
        <li><T>{needLine("gift_codes")}</T></li>
      </ul>
      <p>Copy the lines that fit into your privacy notice:</p>
      <Code what="Your privacy notice" prose>{noticeOf(["items", "gift_codes", "worn_items"]).join("\n")}</Code>
      <p>
        Items are deleted together with their player, and they're part of <Ref id="get-player">the player's data</Ref>. The history of what came and went is deleted after {TIMES.ledger_days.most} days, or after your own <code>ledger_days</code>.
      </p>
      <p>
        If players can get your coins for real money, consumer law may apply to the shop too. In the EU that can mean showing the real price next to the price in coins, and telling buyers when they can withdraw. ScoreRoost doesn't do that for you. This isn't legal advice.
      </p>

      <h2 id="cost">Calls and limits</h2>
      <ul className="points">
        <li>Each purchase, use, gift or typed code is one call. Items that come from an achievement, a rule or a prize take no extra call.</li>
        <li>
          What items write counts toward your <a href="/docs/limits#day">spending limits</a>, in a share of its own. When it's used up, players get <Err of="share_used" /> and scores still count. In a game without a server, putting items on can use half of the share, so buying always has the rest.
        </li>
        <li>An app can have {ITEMS.items} items and {ITEMS.slots} slots. A bundle or a gift code gives up to {ITEMS.held} things.</li>
        <li>
          An app can have {GIFT_CODES.batches} batches and {count(GIFT_CODES.unused)} unused codes that work once, and make {count(GIFT_CODES.a_day)} a day.
        </li>
        <li>
          A batch can run for up to {GIFT_CODES.days} days, and is deleted {CODES_DAYS} days after it ends.
        </li>
      </ul>

      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {[...CANNOT.items, ...CANNOT.gift_codes].map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>

      <h2 id="try">Try your shop before players do</h2>
      <ol className="steps">
        <li>
          <p>Make a test app and send an event for a made-up player, so that they exist.</p>
        </li>
        <li>
          <p>Open that player on the Players page, give them an item, and see it in their list with the reason.</p>
        </li>
        <li>
          <p>Buy something twice with the same id. The second response says <code>duplicate</code>, and the coins are gone only once.</p>
        </li>
        <li>
          <p>Use a gift code, then use it again. You should see <Err of="gift_code_had" />.</p>
        </li>
      </ol>
    </>
  ),
};
