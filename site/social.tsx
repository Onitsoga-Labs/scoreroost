import type { ReactNode } from "react";
import type { z } from "zod";
import { type Feature, needLine, noticeOf } from "../worker/consent";
import { CANNOT } from "../worker/guide";
import { HISTORY_DAYS } from "../worker/app-object/day";
import { GROUPS, INVITES, INVITE_LINKS, PLAYER_CARDS, RECENT } from "../worker/numbers";
import { APP } from "../worker/reference";
import type { setup } from "../worker/schemas";
import { Err, Ref, Stores, call, count } from "./features";
import { Code, Json, type Page, T, pretty, sample } from "./layout";

/* Invites to play, invite links, groups on boards, player cards and recent players. The small samples are those of the guide that agents read, and test/social-docs.test.ts runs all of them. */

/** The setup of the whole example. */
export const FRIENDS_SETUP = {
  boards: [{ key: "best", title: "Best round", mode: "best", public: true }],
  goals: [{ key: "recruiter", title: "Brought a friend", steps: [{ on: "friend_joined", count: 1 }] }],
  invite_links: { days: 14, web: "https://game.example/?invite={code}", referral: { on: "level_done", counts_as: "friend_joined", most: 10 } },
} satisfies z.input<typeof setup>;

/** A whole server part, from the Share button to the achievement. */
export const BRING_A_FRIEND = `const headers = { Authorization: \`Bearer \${process.env.SCOREROOST_KEY}\`, "Content-Type": "application/json" };

async function call(method, path, body, event) {
  const res = await fetch("${APP}/v1" + path, { method, headers: { ...headers, ...(event && { "Idempotency-Key": event }) }, body: body && JSON.stringify(body) });
  const said = await res.json();
  return res.ok ? said : { error: said.error };
}
// \`user\` comes from your own session, never from the request.
const at = (user) => "/players/" + encodeURIComponent(user.id);
const did = (user, name, event) => call("POST", "/events", { player: user.id, occurred_at: new Date().toISOString(), actions: [{ name }] }, event);

// The Share button. Show \`url\` with the player's own list of apps.
const share = (user, room) => call("POST", at(user) + "/invite-links", { data: { room } });

// A new player opened the link or typed the code. Call this once, right after they sign up.
async function join(user, code) {
  await did(user, "signed_up", "signed-up-" + user.id);
  const said = await call("POST", at(user) + "/invite-links/use", { code });
  if (said.error === "wrong_invite_code") return { message: "This code doesn't work. Ask your friend for a new one." };
  return said; // { data: { room }, from, referral }
}

// The new player finished their first level, so now they count for whoever shared the link.
const levelDone = (user, level) => did(user, "level_done", "level-" + level + "-" + user.id);

// The inviter's screen: their links, and how many new players count for them.
const myLinks = (user) => call("GET", at(user) + "/invite-links"); // { links, referred }
const endLink = (user, code) => call("DELETE", at(user) + "/invite-links/" + encodeURIComponent(code));`;

const Points = ({ of }: { of: ReactNode[] }) => (
  <ul className="points">
    {of.map((line, i) => (
      <li key={i}>{line}</li>
    ))}
  </ul>
);
const Needs = ({ of }: { of: Feature }) => (
  <p>
    <T>{needLine(of)}</T>
  </p>
);
const onlyOnce = [...new Set([...CANNOT.invites, ...CANNOT.groups, ...CANNOT.player_cards])].filter((line) => !/games made for children/.test(line));
const minutes = (n: number) => `${n} minutes`;

export const social: Page = {
  path: "/docs/social",
  nav: "Invites, groups and cards",
  title: "Game invites, invite links and groups | ScoreRoost docs",
  description: "Let players invite friends, share a link that brings in new players, compare scores in their city or school, and open each other's player card.",
  body: (
    <>
      <h1>Let players invite, meet and compare</h1>
      <p>A player asks a friend to join their round, shares a link that brings in someone new, or sees how they rank in their city. After a round, they open the card of whoever beat them and add them as a friend.</p>
      <p>These are five separate features. Each one is off until you turn it on:</p>
      <dl className="fields">
        <div>
          <dt><a href="#invites">Invites to play</a></dt>
          <dd>A friend gets an invite with the code of a room in your game. Needs <a href="/docs/friends">friends</a>.</dd>
        </div>
        <div>
          <dt><a href="#links">Invite links</a></dt>
          <dd>A link with a page of its own, for people who don't have your game yet. You can count who brought them in.</dd>
        </div>
        <div>
          <dt><a href="#groups">Groups on boards</a></dt>
          <dd>Rank any board inside a city, a school or a club.</dd>
        </div>
        <div>
          <dt><a href="#cards">Player cards</a></dt>
          <dd>What one player can see of another: the name, the look, and the level, achievements and numbers you pick.</dd>
        </div>
        <div>
          <dt><a href="#recent">Recent players</a></dt>
          <dd>The people someone just played with, so that they can become friends. Needs friends.</dd>
        </div>
      </dl>
      <p>
        Games made for children can only use player cards, and without numbers on them. Here's <a href="/docs/privacy#children">everything they can't use</a>.
      </p>

      <h2 id="on">Turn them on</h2>
      <p>
        In your copy, open the app's settings and go to “Invites, groups and cards”. Only an owner or an admin can change them. Everyone else in the studio sees what's on. You can also send the settings with <Ref id="save-setup">the setup</Ref>. Leave out what you don't want:
      </p>
      <Json what="In the body of POST /v1/setup">{{ ...JSON.parse(sample("invites", 0, "json")), ...JSON.parse(sample("groups", 0, "json")), recent_players: true }}</Json>
      <p>
        Send <code>null</code> to turn off invites, links, cards or recent players. To turn off a kind of group, send it with <code>off: true</code>. If you turn friends off, invites and recent players go off too.
      </p>

      <h2 id="whole">A whole example: bring a friend</h2>
      <p>A player shares a link. Someone new joins with it and finishes a level, and the player who shared it gets an achievement. First save the setup:</p>
      <Code what="Your terminal">{`curl ${APP}/v1/setup \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${pretty(FRIENDS_SETUP)}'`}</Code>
      <p>Then add this to your server. It needs nothing but <code>fetch</code>, and a full secret key.</p>
      <Code what="Your server, friends.js">{BRING_A_FRIEND}</Code>
      <Points
        of={[
          <>The order matters. The new player sends the code first and then finishes the level. A level from before the code doesn't count.</>,
          <>
            The achievement counts the action <code>friend_joined</code>, which ScoreRoost adds by itself. You can give <a href="/docs/points">points</a> for it the same way.
          </>,
        ]}
      />

      <h2 id="invites">Invites to play</h2>
      <p>
        <Ref id="invite-to-play">Invite a friend</Ref>, and the friend finds it in <Ref id="list-invites">their list</Ref>. When they <Ref id="accept-invite">accept</Ref>, they get the code of the room. One call both <Ref id="remove-invite">declines an invite and takes one back</Ref>.
      </p>
      <Needs of="play_invites" />
      <Code what="Your server, in JavaScript">{sample("invites", 0)}</Code>
      <p>
        Without a game server, add this below the code for <a href="/docs/no-server">scores without a server</a>:
      </p>
      <Code what="Your game">{sample("invites", 1)}</Code>
      <Json what="Response to the list of invites">{call("list-invites").example.answer!}</Json>
      <Points
        of={[
          <>Read the list when your game opens, and every 30 seconds while a lobby is on screen.</>,
          <>If you turned on <a href="/docs/messages">messages</a>, write <a href="/docs/messages#templates">a text</a> with <code>on</code> set to <code>invite</code>. The invite is then in the friend's inbox too, until it ends or they answer. It rings on their phone only with <a href="/docs/push">push</a> on. For a push service of your own, use the <a href="/docs/webhooks">webhook</a> <code>invite.sent</code>.</>,
          <>An invite ends after {INVITES.minutes.usual} minutes. You can set 1 minute to {INVITES.minutes.most / 1440} days, such as for a match over days. When a guest joins their sign-in with another player, the guest's open invites end.</>,
          <><code>data</code> holds codes, numbers, <code>true</code> or <code>false</code>, and never a message. Don't show it as text.</>,
          <>An invite isn't a ticket. It doesn't say whether the room is still there and has a free place. A <a href="/docs/rooms">live room</a> tells the friend when they join. For rooms of your own, check it yourself.</>,
          <>If you get <Err of="cannot_invite" />, show “You can't invite this player right now”. The response doesn't say whether it's a block, a switch, or someone who isn't a friend.</>,
          <>Another room for the same friend within {minutes(INVITES.same)} replaces the first one, without a new push. Send the invite again, and don't take the old one back first. When a push opens your game, read the list, because the room may have changed since. After those {minutes(INVITES.same)}, a call with other <code>data</code> is a new invite.</>,
          <>The player who sent an invite isn't told that it was declined. The friend sees no change until those {minutes(INVITES.same)} are over.</>,
        ]}
      />

      <h2 id="links">Invite links</h2>
      <p>
        A player <Ref id="create-invite-link">makes a link</Ref> and shares it anywhere. A new player <Ref id="use-invite-link">sends its code</Ref> and gets the <code>data</code> you put in. Show each player <Ref id="list-invite-links">their links</Ref>, with a button that <Ref id="remove-invite-link">ends one</Ref>.
      </p>
      <Needs of="invite_links" />
      <Code what="Your server, in JavaScript">{sample("invites", 2)}</Code>
      <h3>Without a game server</h3>
      <p>The game does the same with these four calls. The last lines open the phone's own share sheet:</p>
      <Code what="Your game">{sample("invites", 3)}</Code>

      <h3 id="page">The page behind the link</h3>
      <p>
        Every copy has the page already. It shows your game's name and logo, a button that opens your game, the stores from <a href="/docs/profile">the app's profile</a>, and the code to type. It never says who shared the link. The settings of your app show you what it looks like.
      </p>
      <Points
        of={[
          <><code>open</code> is an address that opens your installed game, such as <code>{"mygame://join/{code}"}</code> or an https address that your app handles. <code>web</code> is your game in a browser. The page writes the code where <code>{"{code}"}</code> stands.</>,
          <>Google Play passes <code>invite=CODE</code> on to your game as the install referrer. Other stores pass nothing on, so give new players a field called “I have an invite”.</>,
          <>A link that ended, was taken back or never existed shows the same page: “This link doesn't work”. Nobody can find out which codes there were.</>,
          <>If a player has brought in as many people as you allow, the link still works for new players. They just don't count any more.</>,
        ]}
      />
      <p>We haven't tried this page on a phone, with a store, or with the install referrer of Google Play yet. Try yours with a real link before you release it.</p>

      <h3 id="referral">Count who brings in new players</h3>
      <p>
        Add <code>referral</code>, as in <a href="#whole">the example above</a>. A new player counts once they do the action in <code>on</code>. The player who shared the link then gets the action in <code>counts_as</code>, and you get the webhook <code>referral.done</code>.
      </p>
      <Points
        of={[
          <>Someone is new for {INVITE_LINKS.new_hours} hours after they first play. They have {INVITE_LINKS.wait_days} days to do the action.</>,
          <>The action has to come from your server. If your game sends it, nobody counts.</>,
          <>To decide it yourself, set <code>on</code> to <code>null</code> and <Ref id="confirm-referral">confirm the new player</Ref> with a call.</>,
          <>One person can make many accounts, and ScoreRoost can't tell. Pick an action that takes time, such as level 10, and keep the reward small.</>,
          <>If guests can sign in to your game, send the code after the sign-in.</>,
          <>Up to {INVITE_LINKS.waiting} new players can wait for one player at a time. More still get the <code>data</code>, but don't count. A place is free again when the new player counts, or after {INVITE_LINKS.wait_days} days.</>,
        ]}
      />
      <Stores of="referral" />

      <h2 id="groups">Groups on boards</h2>
      <p>
        <Ref id="set-groups">Put a player into a group</Ref>, or let them choose one. Then <Ref id="group-board">read any board inside that group</Ref>. All their scores count there, including older ones. You can have {GROUPS.kinds} kinds, such as city and school, and a player is in one group of each.
      </p>
      <Needs of="groups" />
      <Code what="Your server, in JavaScript">{sample("groups", 0)}</Code>
      <p>The second sample is for a game without a server.</p>
      <Code what="Your game">{sample("groups", 1)}</Code>
      <p>
        A guest that your game made has to sign in before they can read a group, unless the group is <code>open</code>. Until then you get <Err of="sign_in_first" />.
      </p>
      <dl className="fields">
        <div>
          <dt><code>from</code></dt>
          <dd><code>player</code>: the player picks one from your list <code>values</code>, up to {GROUPS.changes} times a day. They can switch and read another group, so it isn't closed. <code>server</code>: only your server can put someone in. Use it for a school, a class or a company.</dd>
        </div>
        <div>
          <dt><code>least</code></dt>
          <dd>How many players of a group need a score before its ranking shows. In a small group everyone can tell who's who. It's {GROUPS.least.usual} unless you change it.</dd>
        </div>
        <div>
          <dt><code>open</code></dt>
          <dd>Anyone can read every group, including people who don't play. It only works with <code>from: "player"</code> and {GROUPS.open_least} players or more. Tell players before they choose.</dd>
        </div>
        <div>
          <dt><code>forget_days</code></dt>
          <dd>
            Takes a player out of the group {GROUPS.forget.least} to {GROUPS.forget.most} days after they last chose it, for a game that asks for a city each week. Leave it out and they stay until they leave. With 7, someone who chose on a Monday is out when the next Monday starts, by UTC. Choosing the same group again on a later day starts the days again, and playing doesn't. If your server sends the group, send it only when the player chooses, because sending it at every sign-in would keep it forever.
          </dd>
        </div>
      </dl>
      <p>
        If a group is still too small, the list is empty and the response has <code>least</code>. Show “This board opens once {GROUPS.least.usual} players of your city have a score”, with your own number. Your server gets the list anyway, so don't pass it on.
      </p>
      <p>
        Never make groups of something sensitive, such as a religion or health. Don't take a city from GPS without asking. When you turn a kind of group off, everyone's choice is deleted for good, and it can take some minutes. Until then you get <Err of="groups_ending" /> if you turn it back on.
      </p>
      <p>
        For large groups such as countries, use the <a href="/docs/boards"><code>segment</code></a> of a board. For players who score together, use <a href="/docs/teams">teams</a>.
      </p>

      <h2 id="cards">Player cards</h2>
      <p>A card shows a player's name and look, and the level, achievements and numbers you pick:</p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("player_cards", 0, "json"))}</Json>
      <Needs of="player_cards" />
      <p>
        <Ref id="player-cards">Your server reads up to {PLAYER_CARDS.server} cards</Ref> in one call, and <Ref id="public-player-cards">a game up to {PLAYER_CARDS.game}</Ref>. Your server also says who played together, for <a href="#recent">recent players</a>:
      </p>
      <Code what="Your server, in JavaScript">{sample("player_cards", 0)}</Code>
      <p>Open a card when someone taps a player, not for every line of a board. This works with and without a game server:</p>
      <Code what="Your game">{sample("player_cards", 1)}</Code>
      <Json what="Response">{call("public-player-cards").example.answer!}</Json>
      <Points
        of={[
          <>A card can have one level, {PLAYER_CARDS.goals} achievements or quests, and {PLAYER_CARDS.numbers} numbers. Nothing secret, and no board that isn't public.</>,
          <>A streak can tell others on which days someone plays. Only show it if your players expect that.</>,
          <>A player who <a href="/docs/fair-play#hide">hides from public boards</a> has no card for others. The response doesn't say why a card is missing, so show “This player isn't available”.</>,
        ]}
      />

      <h2 id="recent">Recent players</h2>
      <p>
        A <a href="/docs/rooms">live room</a> notes by itself who played together. For any other round, your server <Ref id="played-together">says who's in it</Ref> when it starts, with 2 to {RECENT.together} players. Each of them then sees the others in their list. The code is in <a href="#cards">the samples above</a>.
      </p>
      <Needs of="recent_players" />
      <p>
        The list keeps the last {RECENT.players.usual} people for {RECENT.days.usual} days, with the day and no time. In the settings, or with <code>{'{ "players": 50, "days": 30 }'}</code> as <code>recent_players</code>, you can set up to {RECENT.players.most} people and {RECENT.days.most} days. More days also count for the people who are in a list now, so change the number in your privacy notice first, and keep it as low as your game needs.
      </p>
      <p>
        Put Add friend, Block and Report beside each one. A game can't fill this list itself, because it could name anyone. Without a server, use <a href="/docs/rooms">live rooms</a>: a match that ends with a result adds everyone who stayed until the end.
      </p>

      <h2 id="notice">Say it in your privacy notice</h2>
      <p>Start from this text. Leave out what you don't use, and fill in the square brackets.</p>
      <Code what="Your privacy notice" prose>{noticeOf(["play_invites", "invite_links", "groups", "player_cards", "recent_players"]).join(" ")}</Code>
      <p>
        If you open groups to everyone, add this next to the choice: “{noticeOf(["open_groups"]).join(" ")}”
      </p>

      <h2 id="cost">What it costs in calls</h2>
      <Points
        of={[
          <>Each action in the samples is one call to your copy. Making a link, using its code and confirming the new player are two calls and one event.</>,
          <>A lobby that reads the list of invites every 30 seconds makes 120 calls an hour for each player. Stop when the lobby closes.</>,
          <>A game without a server needs a player token before it reads a group or a card. Keep the token until it ends, and it's one call.</>,
          <>A group's ranking can be a little old, and older in a large group. <code>as_of</code> says when it was worked out. A group of thousands needs Cloudflare's paid plan.</>,
          <>An app's group rankings can use up to {GROUPS.reads.most}% of the rows the app may read in a day, less when your copy has more apps, but never under {GROUPS.reads.least}%. A second studio, a test app, or a limit of the studio or the app lowers what the app may read. That share opens hour by hour. If they need more, rankings get older, and a group that has none yet gets <Err of="slow_down" /> until the next hour. To give them more, raise the <a href="/docs/cost">limit for rows read</a> of your copy, and of the studio or the app if it has its own.</>,
          <>What games send here has its own part of what the app may write in a day. When it's full you get <Err of="share_used" />, and scores keep counting. Declining, ending a link and the switches still work.</>,
        ]}
      />
      <p>
        See <a href="/docs/cost">what a copy can cost</a>.
      </p>

      <h2 id="limits">Limits</h2>
      <Points
        of={[
          <>{INVITES.most} new invites a day for each player. The first {INVITES.sent} can ring and send the webhook <code>invite.sent</code>, and the rest arrive silently. A player can also change invites about {INVITES.most} times a day. A change sends no webhook.</>,
          <>{INVITE_LINKS.open} links that work at the same time and {INVITE_LINKS.made} new ones a day for each player. A link works for {INVITE_LINKS.days.usual} days, or {INVITE_LINKS.days.least} to {INVITE_LINKS.days.most} if you change it.</>,
          <>{INVITE_LINKS.most.usual} new players count for one player, or up to {INVITE_LINKS.most.most}.</>,
          <>{GROUPS.kinds} kinds of groups, and {GROUPS.values} values in a list. One that you turned off still counts.</>,
          <>A group of more than {count(GROUPS.members)} players has no ranking.</>,
        ]}
      />

      <h2 id="ends">When it ends</h2>
      <Points
        of={[
          <>When a player is deleted, their invites, links, groups and place in other players' lists go too.</>,
          <>Players can stop invites, leave all groups and stay out of recent players at any time. Give each one a switch.</>,
          <>A group with <code>forget_days</code> ends by itself, and ScoreRoost leaves it out of every backup made after you turn that on. Older backups have it until they're deleted. After a restore, players choose again. Cloudflare's own history of the database can keep it for up to {HISTORY_DAYS} more days, so don't promise that it's gone everywhere sooner.</>,
          <>In your copy, an owner or an admin can end a player's links and take them out of their groups, on the player's page.</>,
        ]}
      />

      <h2 id="cannot">What it doesn't do</h2>
      <Points of={onlyOnce.map((line) => <T key={line}>{line}</T>)} />
    </>
  ),
};
