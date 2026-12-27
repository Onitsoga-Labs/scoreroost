import type { Thing } from "../../src/signs";
import { ICONS } from "../../worker/icons";
import { MOST_LANGUAGES } from "../../worker/messages";
import { EXPERIMENTS, MOST_SIGN_INS, RECENT, ROOMS, TOURNAMENTS } from "../../worker/numbers";
import { LIMITS } from "../../worker/reference";
import { WEBHOOK_EVENTS, setup } from "../../worker/schemas";
import { Sign } from "../layout";
import { count, inside } from "../features";
import { Untested } from "./control";
import { End, Opening, type Show } from "./frame";

type One = [name: string, says: string, to: string];
/** How many of a thing one app can have. */
const most = (name: string) => inside(setup, name).maxItems;
const GROUPS: [id: string, title: string, sign: Thing, says: string, ones: One[]][] = [
  [
    "boards",
    "Leaderboards",
    "board",
    "Rank players any way your game needs.",
    [
      ["Four ways to score", "Keep each player's first, best or latest score, or add them all up.", "/leaderboards"],
      ["Daily, weekly, monthly and seasonal boards", "Each one resets on schedule. A one-time event gets its own start and end.", "/leaderboards"],
      ["The last 24 hours or 7 days", "A “hot right now” board that never resets. Old scores drop off, and each player's next best one takes over.", "/docs/boards#last-24-hours"],
      ["Player rank", "Shows a player their rank, the percentage they beat and who's just above and below.", "/leaderboards"],
      ["Ties", "Tied players share a rank, or you send a tiebreaker.", "/docs/boards"],
      ["Country rankings", "Also rank the same scores by country, or by any group you choose.", "/docs/boards"],
      ["Friends leaderboards", "Rank a player among their friends. Players add friends with a code, or your server sends up to 100 ids.", "/docs/friends"],
      ["Prizes", "Give the top players coins, XP or items when a week closes. Each prize is paid once.", "/docs/points"],
      ["Late and duplicate scores", "A late score counts for the day it was played, and a retry never counts twice.", "/why"],
    ],
  ],
  [
    "play",
    "Multiplayer and tournaments",
    "room",
    "Live matches, matchmaking, brackets and score contests.",
    [
      ["Live matches", `${ROOMS.seats.least} to ${ROOMS.seats.most} players, taking turns or all at once. It isn't made for shooters.`, "/multiplayer"],
      ["Private rooms", "One player opens a room, and friends join with its code.", "/multiplayer"],
      ["Matchmaking", "Finds players with a similar rating. A player says yes first, because they may meet strangers.", "/multiplayer#line"],
      ["Ratings", "Each rated match moves a rating up or down, and a leaderboard shows it.", "/multiplayer#winner"],
      ["Reconnecting", "A player who loses the connection can come back to the same match.", "/multiplayer#signal"],
      ["Brackets and Swiss rounds", `Up to ${TOURNAMENTS.players.matches} players. Your server sends who won each game.`, "/tournaments"],
      ["Score contests", `Up to ${count(TOURNAMENTS.players.score)} players try for the best score, or the highest total, in a set time.`, "/tournaments"],
      ["Entry fees and prizes", "In a currency from your game that players can't buy with real money. A prize can be an item too.", "/tournaments"],
    ],
  ],
  [
    "control",
    "Costs, moderation and privacy",
    "locked",
    "You set the limits, and you have the last word.",
    [
      ["Spending limits", "Limit what your copy uses at Cloudflare. It emails you when a limit is close and when one is reached, once you have set up email. A limit can't stop every cost.", "/your-cloud#limits"],
      ["AI checks", "A model on Cloudflare looks at new names, messages, profile texts, avatars and level titles. It makes mistakes and never bans a player. Off by default.", "/fair-play#names"],
      ["Privacy and consent", "Which features need a yes from your players, which need a way to say no and which need a line in your notice.", "/docs/privacy"],
      ["Export or delete a player", "One call returns a player's data in one game. Another deletes the player from it.", "/docs/players"],
      ["Players can hide themselves", "A switch you add to your game takes them off public leaderboards, and they still see their own rank.", "/docs/fair-play#hide-myself"],
      ["Restrict a player", "If a player asks, you can stop taking new data about them while you look into it. What's already stored is kept until its own end date.", "/docs/players#restrict"],
      ["Automatic cleanup", "Inactive players, guests, messages and logs are deleted on schedule, and you can set how long they're kept.", "/your-cloud"],
    ],
  ],
  [
    "progress",
    "Achievements, streaks, currencies and items",
    "streak",
    "Reward players for what they do, and for coming back.",
    [
      ["Achievements", "Badges with up to ten levels. You can keep some secret until a player earns them.", "/achievements"],
      ["Quests", "Achievements that reset every day, week or month, or run between two dates.", "/achievements"],
      ["Quests that change each day", "Write a list of quests, and every player gets the same few from it each day.", "/docs/goals"],
      ["Shared achievements", "One achievement or quest that all your players, or one team, work toward together.", "/achievements"],
      ["Streaks", "Days or weeks in a row, in each player's own time zone if you send it.", "/streaks"],
      ["Streak freezes and days off", "A freeze saves the streak when someone misses a day. A day off doesn't need one.", "/streaks"],
      ["In-game currencies", "Players earn and spend coins, and every change is logged with its reason.", "/currencies"],
      ["XP and levels", "Set a leveling curve, or list the exact XP for each level.", "/currencies"],
      ["Energy", "It refills over time, and the API says when the next point is due.", "/currencies"],
      ["Items", "Players own, stack, use and wear them. Sell them for in-game coins, alone or in a bundle.", "/items"],
      ["Gift codes", "One code for everyone, or a list of codes that each work once.", "/items#codes"],
      ["Purchase checks", "Checks App Store and Google Play purchases before it hands over coins or items. A refund takes back what's left.", "/items#purchases"],
      ["Pity timer", "Counts how many draws in a row a player has lost, so your server can make the tenth a win.", "/currencies"],
      ["Custom rules", "When a player does something and your condition is true, run up to five effects.", "/docs/rules"],
      ["Weekly leagues", "Small groups with tiers. The top players move up, and the bottom ones move down.", "/leagues"],
      ["Teams", "Up to 100 members, with one score for the whole team.", "/leagues"],
    ],
  ],
  [
    "players",
    "Players",
    "players",
    "They can play before they sign up.",
    [
      ["Guests", "They keep their scores when they sign in. Your server moves them over with one call.", "/docs/guests"],
      ["Passkeys", "In a web game with a server, guests can save their scores with a fingerprint, face or screen lock.", "/docs/guests"],
      ["Move to a new phone", "A short code brings a guest's scores to the new device.", "/docs/guests"],
      ["Google, Apple, Game Center and Play Games sign-in", "Works inside your game, with your own Google and Apple accounts.", "/docs/sign-in"],
      ["One account across sign-ins", `With a code, a player joins up to ${MOST_SIGN_INS} sign-ins, such as Google and Apple, and keeps one progress on every device.`, "/docs/sign-in#join"],
      ["Friends and followers", "Players add friends with a code, and can block anyone. If you allow it, they can also send requests and follow each other.", "/docs/friends"],
      ["Online status", "Friends who both turned it on can see who's online. ScoreRoost doesn't store when someone was there.", "/docs/online"],
      ["Play invites", "A friend gets an invite to join a game now. It ends by itself, and a player can turn invites off.", "/invites"],
      ["Invite links", "Each player has a link and a code. An invite counts when a new player does what you picked, such as finishing the tutorial.", "/invites"],
      ["Groups", "Players join a city, a school or a club, and your leaderboards can rank them inside it.", "/invites"],
      ["Player cards", "A small profile with a level, badges and what the player wears.", "/docs/social#cards"],
      ["Recent players", `The last ${RECENT.players.usual} people someone played with, for ${RECENT.days.usual} days unless you change that, so they can add them as friends.`, "/docs/social#recent"],
      ["Player-made levels", "Players publish levels and open them with a code. By default a level shows after you approve it.", "/player-levels"],
      ["Player names", "Until you turn them on, players show up as something like Wise Hoopoe 79. Then your server sends nicknames or players pick their own, and a second Ann shows as Ann#7310.", "/docs/names"],
      ["One player in several games", "Use the same player ID everywhere. If the player agrees, what they do in one game can count in another.", "/docs/studio"],
      ["Game saves", "A copy of each player's progress, in up to 5 slots of 64 KB. Save it from your server or from the game.", "/docs/saves"],
      ["Messages from players", "Bug reports and ideas sent from inside your game. Your studio can answer each one once, in the player's inbox. It isn't a chat.", "/docs/feedback"],
      ["Player segments", "Groups such as players who've been away for 14 days, for rules, news and live config. A player can say no.", "/docs/rules#segments"],
    ],
  ],
  [
    "shown",
    "In your game and on your site",
    "share",
    "Use our embeds, or build your own with the API.",
    [
      ["Leaderboard embed", "An iframe for your website, in your colors.", "/embeds"],
      ["Score cards", "An image of a player's rank to share, in three sizes.", "/embeds"],
      ["Public leaderboard page", "A link to one board, for when you don't have a website. Off by default.", "/embeds"],
      [`${ICONS.length} built-in icons`, "For boards, badges and coins. Upload your own and add banners, then read them all in one call.", "/docs/looks"],
      ["Public API keys", "A web page or a game can read your public boards with a key that isn't a secret.", "/docs/reading"],
      ["Secret keys with fewer rights", "A key can do everything, only send, or only read. If a smaller one leaks, it does less harm.", "/docs#keys"],
      ["Games without a server", "The game sends its scores itself, and the board tells visitors that they aren't checked. It can count streaks and achievements too. Players could fake those, so they can't give points, currencies or items.", "/arcade-games"],
      ["Unity and Godot", "Complete code to copy for both. It calls the API over HTTPS, with no SDK.", "/arcade-games"],
      ["Live config", "Change a value, such as double XP, without a new build. Your game reads it when it starts.", "/docs/no-server#config"],
      ["Public totals", "One number that all your players add to, such as puzzles solved today. Off by default.", "/docs/stats#total"],
    ],
  ],
  [
    "live",
    "Messages and live ops",
    "message",
    "Tell players what's new, and see what breaks.",
    [
      ["Inbox", "Messages that a player reads in your game. One can carry a gift.", "/notifications"],
      ["News", `Write once for all players or one segment, in up to ${MOST_LANGUAGES} languages.`, "/notifications"],
      ["Messages that send themselves", "For example when a streak is about to end, or when a friend passes someone's score.", "/notifications"],
      ["Push notifications", "To phones, Macs and browsers. Phones and Macs need your own Apple and Google keys. Players opt in first, and separately for news.", "/notifications"],
      ["Quiet hours", "By default, no push goes out at night in the player's time zone. Messages to one player have a daily limit, and news has its own.", "/notifications"],
      ["Crash reports", "Your game sends what went wrong, once the player agrees. Reports of the same crash are counted together.", "/live-ops"],
      ["A/B tests", "Give players different values of a live config setting and compare the groups. A player can say no.", "/live-ops"],
      ["Game versions", "Offer an update to old versions, or require it.", "/live-ops"],
    ],
  ],
  [
    "sure",
    "Testing and anti-cheat",
    "simulate",
    "Find the mistake before a player does.",
    [
      ["Dry run", "Says in plain English what a board or rule will do, before you save it.", "/simulator"],
      ["Economy simulator", "Made-up players play by your rules for up to 90 days.", "/simulator"],
      ["Test app", "Your setup with none of your players, and a clock you can move forward.", "/simulator"],
      ["Replay", "Runs your latest events through your current rules and the new ones, so you can compare.", "/simulator"],
      ["Rules on trial", "A new rule watches live events and counts how often it would have run. It changes nothing.", "/simulator"],
      ["Score limits", "Set a maximum score, a minimum round time and a one-time code for each round.", "/fair-play"],
      ["Signed scores", "A game without a server can sign each score, which stops edited requests. Someone who takes the game apart can still find the key.", "/docs/no-server#signed"],
      ["Replay checks by your server", "The game sends a recording of the round, and the score waits until your server says yes. The check is as good as the one you write.", "/docs/no-server#proofs"],
      ["Hide a cheater", "From public lists, or from everyone but themselves. You can undo it.", "/fair-play"],
      ["A reason for every score", "Each score comes back as counted, kept (the old one still applies) or refused, with the reason. If you check scores first, it can also be waiting.", "/docs/errors"],
    ],
  ],
  [
    "run",
    "Running it",
    "studio",
    "One copy runs all your games.",
    [
      ["MCP server", "Your coding agent sets up boards, rewards and rules, and you can see what it changed.", "/agents"],
      ["Setup in Git", "One file in your repo, checked in every pull request.", "/docs/setup-file"],
      ["Webhooks", `${WEBHOOK_EVENTS.length} event types for your server, signed and retried.`, "/docs/webhooks"],
      ["Player analytics", "See your active, new and returning players, what they do, where they stop and how often your game is opened.", "/docs/stats"],
      ["CSV files", "Download a leaderboard, your daily counts or the latest events as a spreadsheet file.", "/docs/stats#files"],
      ["Studios and roles", `A studio is your team and its games, with up to ${count(LIMITS.apps)} apps and four roles.`, "/docs/limits"],
      ["Export a studio", "All its apps, boards, players and scores in one file. Keys, logos, icons, banners, crash reports, matches and devices for push aren't included.", "/docs/your-data"],
      ["Nightly backups", "Kept for up to 30 days in your own Cloudflare storage. You can restore one app at a time.", "/your-cloud"],
      ["Two ways to sign in", "Cloudflare's login for your team, or codes by email.", "/docs/your-own-copy"],
      ["Admin page", "Only you can open it. Open sign-ups there, or block a person and their agents.", "/docs/your-own-copy"],
    ],
  ],
];
const all = GROUPS.reduce((sum, [, , , , ones]) => sum + ones.length, 0);

export const everything: Show = {
  path: "/features",
  title: "Gamification API: the full feature list | ScoreRoost",
  description: `All ${all} features on one page: leaderboards, achievements, streaks, currencies, items, tournaments, messages, live ops and an MCP server.`,
  sky: "dusk",
  files: ["features.css"],
  body: (
    <>
      <Opening title="Everything you can build with ScoreRoost" lead="Start with one leaderboard, and add achievements, streaks, items or multiplayer when your game or app needs them. It's one self-hosted gamification API with spending limits, AI checks and privacy tools, and a single event can carry the scores and everything else the player did." more={["/docs", "Quick start in the docs"]}>
        <nav className="jump wrap" aria-label="On this page">
          {GROUPS.map(([id, title, sign]) => (
            <a key={id} href={`#${id}`}>
              <Sign of={sign} />
              {title}
            </a>
          ))}
        </nav>
      </Opening>
      {GROUPS.map(([id, title, , says, ones]) => (
        <section className="part wrap group" id={id} key={id}>
          <div>
            <h2>{title}</h2>
            <p>{says}</p>
          </div>
          <ul>
            {ones.map(([name, about, to]) => (
              <li key={name}>
                <a href={to}>{name}</a>
                <p>{about}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="part wrap room">
        <h2>How much one app can hold</h2>
        <p>
          Each app can have {LIMITS.boards} leaderboards, {most("streaks")} streaks, {most("currencies")} currencies, {most("items")} items, {most("goals")} achievements and quests, {most("rules")} rules, {most("leagues")} leagues, {ROOMS.kinds} kinds of match and {EXPERIMENTS.open} A/B tests at a time. You can set a spending limit for each app in your own copy. The docs list all the <a href="/docs/limits">API limits</a>.
        </p>
        <Untested />
      </section>
      <End title="Run all of it in your own Cloudflare account" says="Every feature on this page comes with your copy. Set up one leaderboard first, and the rest can wait until you need it." next={["/why", "/simulator", "/daily-puzzles"]} />
    </>
  ),
};
