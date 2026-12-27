import { MOMENTS, type Moment, OFFERED } from "../src/message-draft";
import { PART_SHARES, USUAL_MESSAGES } from "../worker/app-object/made";
import { needLine, noticeOf } from "../worker/consent";
import { INBOX_DAYS, NEWS_DAYS } from "../worker/end-dates";
import { CANNOT } from "../worker/guide";
import { MESSAGE_LIMITS, MOST_LANGUAGES, MOST_NAMES, TRIGGER, USUAL } from "../worker/messages";
import { Err, Ref, call } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/** Where `of` is a word and no key. */
const WORDS = Object.entries(TRIGGER).flatMap(([on, { of }]) => (of instanceof Array ? [[on, of] as const] : []));
const names = (on: Moment) => {
  const { names } = TRIGGER[on];
  return names === null ? `Your own, up to ${MOST_NAMES}` : !names.length ? "None" : names.map((name) => `\`{${name}}\``).join(", ");
};

/** An inbox in the game. Every number is one that the engine checks, and the code is that of the guide for agents. */
export const messages: Page = {
  path: "/docs/messages",
  nav: "Messages and news",
  title: "Send messages and news to your players | ScoreRoost docs",
  description: "Add an inbox to your game. Send news to everyone, a message to one player, or a reminder before a streak ends, with a gift if you like.",
  body: (
    <>
      <h1>Send messages and news to your players</h1>
      <p>
        Players get an inbox in your game. It has news for everyone, messages to one player, and your answers to the feedback they sent you. Any of these except an answer can have a gift, such as 25 coins. It works with or without a game server, and it's off by default.
      </p>
      <p>
        <T>{needLine("inbox")}</T>
      </p>

      <h2 id="on">Turn it on</h2>
      <ol className="steps">
        <li>
          <p>
            Build the inbox into your game first, with a button to delete a message. The code for it is <a href="#server">below</a>.
          </p>
        </li>
        <li>
          <p>Add the text for your privacy notice:</p>
          <Code what="Your privacy notice" prose>{noticeOf(["inbox"]).join(" ")}</Code>
        </li>
        <li>
          <p>
            Open Messages in your app and turn them on, or use <Ref id="save-setup">the setup</Ref>. It takes an owner or an admin of the studio, or a coding agent that works for one.
          </p>
          <Json what="In the body of POST /v1/setup">{JSON.parse(sample("messages", 0, "json"))}</Json>
        </li>
      </ol>
      <p>
        <code>inbox_days</code> is how many days a message is kept, from 1 to {INBOX_DAYS}. Without it, that's {USUAL.inbox_days} days. The texts in <code>templates</code> are explained <a href="#templates">further down</a>.
      </p>

      <h2 id="send">Send a message to a few players</h2>
      <p>
        Your server can send one text to up to {MESSAGE_LIMITS.players} players at once. An owner or an admin can also do it in the app, under Messages.
      </p>
      <Code what="Your server, in JavaScript">{sample("messages", 0)}</Code>
      <Json what="Response">{call("send-messages").example.answer!}</Json>
      <p>
        The ids that didn't get it are in the response, sorted by the reason. <Ref id="send-messages">The reference</Ref> explains each one. If you give a message a <code>key</code>, such as <code>order-17</code>, a newer one with the same key replaces it.
      </p>
      <p>
        Never put a real name or an address in a text. A text with an email or IP address in it is refused with <Err of="bad_request" />.
      </p>

      <h2 id="news">Publish news for everyone</h2>
      <p>
        News is one text that every player sees from its start until its end, up to {INBOX_DAYS} days later. You can write it under Messages in your app and save it as a draft first, or send it from your server:
      </p>
      <Code what="Your server, in JavaScript">{sample("messages", 1)}</Code>
      <ul className="points">
        <li>
          To <Ref id="change-news">change news</Ref>, send all of it again with its id. You can also <Ref id="end-news">end it</Ref> early. News that ended stays in your own list for {NEWS_DAYS} days.
        </li>
        <li>
          With <code>segment</code>, only the players in one <a href="/docs/rules#segments">segment</a> see it. News for a segment can't have a gift.
        </li>
        <li>
          In a game, only players who signed in can take a gift from news. With <code>"from": "everyone"</code>, guests can too, if they played before the news started. That's because anyone can create new guests without end. There's also a limit on how many players can take one in a day. The app shows you about how many before you publish, and the others can take it the next day.
        </li>
        <li>
          For a website or a menu without a player, <Ref id="public-news">one call with the public key</Ref> returns the news for everyone.
        </li>
      </ul>

      <h2 id="answer">Answer a player's feedback</h2>
      <p>
        If you let players <a href="/docs/feedback">send you messages</a>, you can answer each one once. The answer shows up in their inbox. You can write it on the Feedback page of your app, or send it from your server:
      </p>
      <Code what="Your server, in JavaScript">{sample("messages", 2)}</Code>
      <p>
        <code>feedbackId</code> is the <code>id</code> of the player's message. Your server gets it from the <code>feedback.sent</code> <a href="/docs/webhooks">webhook</a>. If the player deletes their message, your answer is deleted too.
      </p>

      <h2 id="server">Show the inbox in a game with a server</h2>
      <p>
        Your server reads the inbox and passes it on to the game. <code>user.id</code> is your own id of the player who's signed in.
      </p>
      <Code what="Your server, in JavaScript">{sample("messages", 3)}</Code>
      <Json what="Response">{call("list-messages").example.answer!}</Json>

      <h2 id="game">Show the inbox in a game without a server</h2>
      <p>
        Add this below the code for <a href="/docs/no-server">scores without a server</a>. It uses the player secret that the game already keeps.
      </p>
      <Code what="Your game">{sample("messages", 4)}</Code>

      <h3 id="screen">Build the screen</h3>
      <ul className="points">
        <li>
          Show <code>title</code> and <code>text</code> as plain text, never as HTML. An answer to feedback has no title, so <code>title</code> is <code>null</code> there.
        </li>
        <li>
          Read the inbox when the game starts and when the player opens it, not in a loop. <code>unread</code> is the number for a badge.
        </li>
        <li>
          Show a button for the gift only if <code>gift</code> isn't <code>null</code> and <code>taken</code> is <code>false</code>. Then show the <code>gift</code> from the response, because it's what the player really got. Pressing twice gives it once, and the second response says again what the player got.
        </li>
        <li>
          To mark the inbox as read, send the time of the newest message or news on the screen. The code above works that out.
        </li>
        <li>
          Your server gets the <code>message.gift_taken</code> <a href="/docs/webhooks">webhook</a> when a player takes a gift.
        </li>
        <li>
          A player can delete a message at any time, and a gift that they didn't take goes with it. Ask first if there's still one in it. News can't be deleted by a player.
        </li>
      </ul>

      <h2 id="templates">Texts that the app sends by itself</h2>
      <p>
        A text in <code>templates</code> is sent when something happens to a player. <code>on</code> says what that is. With <code>of</code>, the text is only for one board, achievement or other thing, by its key. If more than one text fits, the first one in the list is sent, so put the ones with <code>of</code> first. You can write them under Messages in your app and see how a player reads them.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">
              <code>on</code>
            </th>
            <th scope="col">When it's sent</th>
            <th scope="col">Names you can use</th>
          </tr>
        </thead>
        <tbody>
          {OFFERED.map((on) => (
            <tr key={on}>
              <td>
                <code>{on}</code>
              </td>
              <td>{MOMENTS[on].about}</td>
              <td>
                <T>{names(on)}</T>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>For these, <code>of</code> is a word that says which moment you mean. Without it, one text is sent for all of them:</p>
      <ul className="points">
        {WORDS.map(([on, words]) => (
          <li key={on}>
            <code>{on}</code>: <T>{words.map((word) => `\`${word}\``).join(", ")}</T>
          </li>
        ))}
      </ul>
      <p>
        <code>turn_ends</code> is an exception. A reminder needs its own words, so it's only sent if a text names it. <a href="/docs/rooms#days">How players are reminded of a turn</a>
      </p>
      <p>
        <code>stand_in</code> needs its own text too. It tells a player that somebody played against what they left behind, and <code>{"{place}"}</code> is 1 if theirs won and 2 if it lost. <a href="/docs/match-rules#stand-ins">Play against a team that somebody left behind</a>
      </p>
      <p>
        For <code>rule</code>, add <code>{'{ "message": "your-key" }'}</code> to <code>do</code> of <a href="/docs/rules">a rule</a>. For <code>server</code>, send <code>template</code>, <code>values</code> for its text and, if your game needs it, <code>data</code> to <Ref id="send-messages">the same call</Ref> as above, without <code>message</code>.
      </p>
      <p>
        If you change a text, messages that players already have change too. If your server's text gets a new name in brackets, older messages show the brackets, so use a new key for that. A text keeps its <code>on</code>, and it can't have an email or IP address in it.
      </p>
      <p>
        You can turn a text off with <code>"off": true</code>, but you can't remove it. An app can have {MESSAGE_LIMITS.templates} of them.
      </p>

      <h2 id="push">Ring on a phone or in a browser</h2>
      <p>
        A message or news can also ring while your game is closed. For that, there's <a href="/docs/push">push</a>. It's off by default, and each player has to say yes first.
      </p>

      <h2 id="languages">Write in several languages</h2>
      <p>
        Put your languages in <code>languages</code> in the setup, up to {MOST_LANGUAGES}. Each <code>title</code> and <code>text</code> can then have one text for each language:
      </p>
      <Json what="In the body of POST /v1/setup">
        {{ languages: ["en", "de"], messages: { templates: [{ key: "first-win", on: "goal.done", title: { en: "Well done", de: "Gut gemacht" }, text: { en: "You completed {title}.", de: "Du hast {title} geschafft." } }] } }}
      </Json>
      <p>The game sends the player's language when it reads the inbox. If a text doesn't have that language, the player gets the first one in your list. A message that arrives over <a href="/docs/online">an open connection</a> is always in the first one, so read the inbox again when it comes.</p>

      <h2 id="ends">When a message is deleted</h2>
      <ul className="points">
        <li>
          After <code>inbox_days</code> or at its own <code>ends</code>, and after {INBOX_DAYS} days at the latest. Players don't see it from then on, and it's deleted within 7 days.
        </li>
        <li>A draft of news is deleted {NEWS_DAYS} days after the end that it has. Until then, you can give it a new end and publish it.</li>
        <li>When the player deletes it, when your server <Ref id="delete-message">deletes it</Ref>, or together with the player.</li>
        <li>
          If you turn messages off, nothing new is sent and your news disappears. Players can still read and delete the messages they have, but they can't take a gift. Turn it on again and your texts and drafts are still there, and players see all news again that hasn't ended yet. End that news first if you don't want this. You can also do it while messages are off.
        </li>
      </ul>

      <h2 id="cost">Limits and cost</h2>
      <ul className="points">
        <li>
          A title can have up to {MESSAGE_LIMITS.title} characters and a text up to {MESSAGE_LIMITS.text}. All languages of one message together can be 8 KB. With {MOST_LANGUAGES} languages that is about 150 letters each in English, 75 in Greek or Arabic, and 50 in Japanese. With fewer languages, the texts can be longer.
        </li>
        <li>
          A player keeps up to {MESSAGE_LIMITS.inbox} messages. A new one replaces the oldest one without an open gift. If all of them still have a gift, the new one isn't delivered.
        </li>
        <li>An app can have 50 news that are drafts or live. News that the app writes itself from a text has 50 places of its own.</li>
        <li>A gift has up to {MESSAGE_LIMITS.gifts} parts, each a currency or an item. It can't be an achievement.</li>
        <li>
          Sending a message to {MESSAGE_LIMITS.players} players is one call and counts as one event, but your copy writes a row for each of them. News is written once, however many players read it, so use it for everyone.
        </li>
        <li>
          Messages can use up to {PART_SHARES.messages.server}% of <a href="/docs/cost#a-day">what your app may write in a day</a>. After that you get <Err of="share_used" />, and scores still count. Texts that nobody waits for stop earlier, at {USUAL_MESSAGES}% of that part. The rest is for turns, invites and messages with <code>"awaited": true</code>, so a text to thousands of players leaves room for them.
        </li>
      </ul>

      <h2 id="agent">With a coding agent</h2>
      <p>
        An agent can set up the texts and save news as a draft. New and changed texts stay off until you turn them on, and you publish the news in the app. If you let the agent <a href="/docs/mcp#permissions">manage everything</a>, it can turn texts on and publish or end news itself. Your copy tells it to ask you first, but can't check that it did. It can't write to one player, and it never sees what's in an inbox.
      </p>
      <p>We've only tested messages in our own tests, and never in a published game. Try yours in a <a href="/docs/test-app">test app</a> first.</p>

      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {CANNOT.messages.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>
    </>
  ),
};
