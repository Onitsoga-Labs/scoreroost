<p align="center">
  <img src=".github/readme/hero.svg" width="100%" alt="ScoreRoost: give your players something to climb. A blue egg hops past all the others to first place and gets a crown.">
</p>

<h1 align="center">Leaderboards, multiplayer, streaks and loot for your game</h1>

<p align="center">
  You make the game. ScoreRoost gives players someone to play against and a reason to come back tomorrow.<br>
  It runs in your own Cloudflare account, with an API, an app to manage it all and an MCP server for your coding agent.
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Onitsoga-Labs/scoreroost"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

<p align="center">
  <a href="https://kanbanmcp.com/p/A8-I1A1kWK_Lq7ZMLRwKyU97NfY0qIRMiwVB3XUnXjk?layout=rows&empty=hide"><img src=".github/readme/board.svg" height="36" alt="KanbanMCP: see where we stand"></a><br>
  <sub>Built in the open. The live board shows what's next, what's being checked and what's done.</sub>
</p>

<p align="center">
  <a href="#everything-inside">Features</a> ·
  <a href="#let-them-play-each-other">Multiplayer</a> ·
  <a href="#ideas-to-steal">Ideas to steal</a> ·
  <a href="#put-it-into-your-account">Deploy</a> ·
  <a href="#let-your-coding-agent-set-it-up">Coding agents</a> ·
  <a href="https://scoreroost.com/docs">Docs</a> ·
  <a href="#built-in-the-open">Live board</a>
</p>

## One call moves everything

Someone finishes a level. Your server sends one event, and their rank, streak, coins, XP, quest and league all move with it, as you set them up.

<p align="center">
  <img src=".github/readme/one-call.svg" width="100%" alt="One event with a score and an action. A daily board goes from 9th to 4th, a streak from 6 to 7 days, coins from 240 to 290, XP to level 5, a quest is done and a weekly league goes from 5th to 3rd.">
</p>

The boring parts are done too. If a request times out, send it again and it still counts once. If a phone loses its signal in a tunnel at 23:52, the score still counts for that day. Most players will never be #1, so each of them sees their own rank, the percentage they beat and who's just ahead.

## Let them play each other

Read a code out across the couch, and your friend is in. Nobody around? Matchmaking looks for a stranger with about the same rating.

<p align="center">
  <img src=".github/readme/match.svg" width="100%" alt="The blue egg shares a room code, and a second egg hops in. Each plays a card face down. Both cards turn over together, the blue egg wins a crown, and the other one asks for another round.">
</p>

- **Live, or over days.** You give every turn a clock, from 5 seconds to 14 days. In a long match a push can tell players when it's their turn and remind them before the time runs out, and when both are around they can play as many turns as they like.
- **Everyone at once.** Moves stay hidden until everybody has moved, so nobody can peek.
- **Lost the signal?** They can come back to the same seat, and get every move they missed.
- **Who won?** If both games say the same, it counts. Or let your own server decide, at the end or move by move.
- **Friend asleep?** In a match over days, a player can look for a stranger and close the game. Or play against a team that someone left behind, with your server playing its side.
- **Make it a tournament.** Brackets, Swiss rounds or a score contest, with an entry fee in coins and a prize.

It's made for cards, boards, quizzes and puzzle races. A shooter needs something faster. See [how a match runs](https://scoreroost.com/multiplayer), [how strangers meet](https://scoreroost.com/multiplayer#line) or [the rooms docs](https://scoreroost.com/docs/rooms).

## Everything inside

<table>
  <tr>
    <td width="33%" valign="top">
      <img src=".github/readme/boards.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/leaderboards">Leaderboards</a></b><br>
      Daily, weekly, seasonal or “hot right now”, by country or just among friends. There's always someone to beat next.
    </td>
    <td width="33%" valign="top">
      <img src=".github/readme/play.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/multiplayer">Multiplayer</a> and <a href="https://scoreroost.com/tournaments">tournaments</a></b><br>
      Live matches for 2 to 16 players, by room code or matchmaking, and brackets for up to 256.
    </td>
    <td width="33%" valign="top">
      <img src=".github/readme/progress.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/achievements">Quests</a>, <a href="https://scoreroost.com/streaks">streaks</a> and <a href="https://scoreroost.com/items">loot</a></b><br>
      Badges, coins, XP, energy, items, gift codes and weekly leagues. A freeze saves the streak on a bad day.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src=".github/readme/players.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/invites">Players and friends</a></b><br>
      They play first and sign up later, and the scores come along. Then friends, invites, groups and <a href="https://scoreroost.com/player-levels">levels they build themselves</a>.
    </td>
    <td valign="top">
      <img src=".github/readme/shown.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/embeds">Embeds and score cards</a></b><br>
      Put a leaderboard on your website in your own colors, and give players a picture of their rank to show off.
    </td>
    <td valign="top">
      <img src=".github/readme/live.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/notifications">Push, inbox</a> and <a href="https://scoreroost.com/live-ops">live ops</a></b><br>
      News, reminders and gifts, with quiet hours at night by default. Crash reports, A/B tests and live config too.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src=".github/readme/sure.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/simulator">Simulator</a> and <a href="https://scoreroost.com/fair-play">anti-cheat</a></b><br>
      Count your chickens before they hatch: made-up players try your economy for up to 90 days. Score limits and replay checks wait for the cheaters.
    </td>
    <td valign="top">
      <img src=".github/readme/run.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/agents">Made to be run</a></b><br>
      One copy runs all your games. It has webhooks, analytics, nightly backups, your setup as a file in Git and tools for your coding agent.
    </td>
    <td valign="top">
      <img src=".github/readme/control.svg" width="56" alt=""><br>
      <b><a href="https://scoreroost.com/your-cloud">Costs and privacy</a></b><br>
      Spending limits for your Cloudflare usage, AI checks for names, and a list of what needs a yes from your players first.
    </td>
  </tr>
</table>

### The full list, all 100 of them

Every feature is in this repo, and none is locked. Open what you're curious about.

<details>
<summary><img src=".github/readme/boards.svg" width="24" align="center" alt=""> <b>Leaderboards</b>: Rank players any way your game needs.</summary>

| Feature | What it does |
|---|---|
| [Four ways to score](https://scoreroost.com/leaderboards) | Keep each player's first, best or latest score, or add them all up. |
| [Daily, weekly, monthly and seasonal boards](https://scoreroost.com/leaderboards) | Each one resets on schedule. A one-time event gets its own start and end. |
| [The last 24 hours or 7 days](https://scoreroost.com/docs/boards#last-24-hours) | A “hot right now” board that never resets. Old scores drop off, and each player's next best one takes over. |
| [Player rank](https://scoreroost.com/leaderboards) | Shows a player their rank, the percentage they beat and who's just above and below. |
| [Ties](https://scoreroost.com/docs/boards) | Tied players share a rank, or you send a tiebreaker. |
| [Country rankings](https://scoreroost.com/docs/boards) | Also rank the same scores by country, or by any group you choose. |
| [Friends leaderboards](https://scoreroost.com/docs/friends) | Rank a player among their friends. Players add friends with a code, or your server sends up to 100 ids. |
| [Prizes](https://scoreroost.com/docs/points) | Give the top players coins, XP or items when a week closes. Each prize is paid once. |
| [Late and duplicate scores](https://scoreroost.com/why) | A late score counts for the day it was played, and a retry never counts twice. |

</details>

<details>
<summary><img src=".github/readme/play.svg" width="24" align="center" alt=""> <b>Multiplayer and tournaments</b>: Live matches, matchmaking, brackets and score contests.</summary>

| Feature | What it does |
|---|---|
| [Live matches](https://scoreroost.com/multiplayer) | 2 to 16 players, taking turns or all at once. It isn't made for shooters. |
| [Private rooms](https://scoreroost.com/multiplayer) | One player opens a room, and friends join with its code. |
| [Matchmaking](https://scoreroost.com/multiplayer#line) | Finds players with a similar rating. A player says yes first, because they may meet strangers. |
| [Ratings](https://scoreroost.com/multiplayer#winner) | Each rated match moves a rating up or down, and a leaderboard shows it. |
| [Reconnecting](https://scoreroost.com/multiplayer#signal) | A player who loses the connection can come back to the same match. |
| [Your server judges each move](https://scoreroost.com/docs/rooms) | Keep the rules and the hidden cards on your server. It gets each move and says what happens. |
| [Strangers over days](https://scoreroost.com/docs/rooms) | A player looks for a match, closes the game and can get one later, within 7 days. |
| [Your own match code](https://scoreroost.com/docs/module-rooms) | One JavaScript file of yours judges the moves or runs the whole match inside your copy. It needs Cloudflare's Workers Paid plan. |
| [Teams left behind](https://scoreroost.com/docs/rooms) | A player saves a team or a run, and others play against it while the player is away. Your server plays its side. |
| [Brackets and Swiss rounds](https://scoreroost.com/tournaments) | Up to 256 players. Your server sends who won each game. |
| [Score contests](https://scoreroost.com/tournaments) | Up to 1,000 players try for the best score, or the highest total, in a set time. |
| [Entry fees and prizes](https://scoreroost.com/tournaments) | In a currency from your game that players can't buy with real money. A prize can be an item too. |

</details>

<details>
<summary><img src=".github/readme/control.svg" width="24" align="center" alt=""> <b>Costs, moderation and privacy</b>: You set the limits, and you have the last word.</summary>

| Feature | What it does |
|---|---|
| [Spending limits](https://scoreroost.com/your-cloud#limits) | Limit what your copy uses at Cloudflare. It emails you when a limit is close and when one is reached, once you have set up email. A limit can't stop every cost. |
| [AI checks](https://scoreroost.com/fair-play#names) | A model on Cloudflare looks at new names, messages, profile texts, avatars and level titles. It makes mistakes and never bans a player. Off by default. |
| [Privacy and consent](https://scoreroost.com/docs/privacy) | Which features need a yes from your players, which need a way to say no and which need a line in your notice. |
| [Export or delete a player](https://scoreroost.com/docs/players) | One call returns a player's data in one game. Another deletes the player from it. |
| [Players can hide themselves](https://scoreroost.com/docs/fair-play#hide-myself) | A switch you add to your game takes them off public leaderboards, and they still see their own rank. |
| [Restrict a player](https://scoreroost.com/docs/players#restrict) | If a player asks, you can stop taking new data about them while you look into it. What's already stored is kept until its own end date. |
| [Automatic cleanup](https://scoreroost.com/your-cloud) | Inactive players, guests, messages and logs are deleted on schedule, and you can set how long they're kept. |

</details>

<details>
<summary><img src=".github/readme/progress.svg" width="24" align="center" alt=""> <b>Achievements, streaks, currencies and items</b>: Reward players for what they do, and for coming back.</summary>

| Feature | What it does |
|---|---|
| [Achievements](https://scoreroost.com/achievements) | Badges with up to ten levels. You can keep some secret until a player earns them. |
| [Quests](https://scoreroost.com/achievements) | Achievements that reset every day, week or month, or run between two dates. |
| [Quests that change each day](https://scoreroost.com/docs/goals) | Write a list of quests, and every player gets the same few from it each day. |
| [Shared achievements](https://scoreroost.com/achievements) | One achievement or quest that all your players, or one team, work toward together. |
| [Streaks](https://scoreroost.com/streaks) | Days or weeks in a row, in each player's own time zone if you send it. |
| [Streak freezes and days off](https://scoreroost.com/streaks) | A freeze saves the streak when someone misses a day. A day off doesn't need one. |
| [In-game currencies](https://scoreroost.com/currencies) | Players earn and spend coins, and every change is logged with its reason. |
| [XP and levels](https://scoreroost.com/currencies) | Set a leveling curve, or list the exact XP for each level. |
| [Energy](https://scoreroost.com/currencies) | It refills over time, and the API says when the next point is due. |
| [Items](https://scoreroost.com/items) | Players own, stack, use and wear them, and others can see an outfit on a board or in a match. Sell them for in-game coins, alone or in a bundle. |
| [Gift codes](https://scoreroost.com/items#codes) | One code for everyone, or a list of codes that each work once. |
| [Purchase checks](https://scoreroost.com/items#purchases) | Checks App Store and Google Play purchases before it hands over coins or items. A refund takes back what's left. |
| [Pity timer](https://scoreroost.com/currencies) | Counts how many draws in a row a player has lost, so your server can make the tenth a win. |
| [Custom rules](https://scoreroost.com/docs/rules) | When a player does something and your condition is true, run up to five effects. |
| [Weekly leagues](https://scoreroost.com/leagues) | Small groups with tiers. The top players move up, and the bottom ones move down. |
| [Teams](https://scoreroost.com/leagues) | Up to 100 members, with one score for the whole team. |

</details>

<details>
<summary><img src=".github/readme/players.svg" width="24" align="center" alt=""> <b>Players</b>: They can play before they sign up.</summary>

| Feature | What it does |
|---|---|
| [Guests](https://scoreroost.com/docs/guests) | They keep their scores when they sign in. Your server moves them over with one call. |
| [Passkeys](https://scoreroost.com/docs/guests) | In a web game with a server, guests can save their scores with a fingerprint, face or screen lock. |
| [Move to a new phone](https://scoreroost.com/docs/guests) | A short code brings a guest's scores to the new device. |
| [Google, Apple, Game Center and Play Games sign-in](https://scoreroost.com/docs/sign-in) | Works inside your game, with your own Google and Apple accounts. |
| [One account across sign-ins](https://scoreroost.com/docs/sign-in#join) | With a code, a player joins up to 6 sign-ins, such as Google and Apple, and keeps one progress on every device. |
| [Friends and followers](https://scoreroost.com/docs/friends) | Players add friends with a code, and can block anyone. If you allow it, they can also send requests and follow each other. |
| [Online status](https://scoreroost.com/docs/online) | Friends who both turned it on can see who's online. ScoreRoost doesn't store when someone was there. |
| [Play invites](https://scoreroost.com/invites) | A friend gets an invite to join a game now. It ends by itself, and a player can turn invites off. |
| [Invite links](https://scoreroost.com/invites) | Each player has a link and a code. An invite counts when a new player does what you picked, such as finishing the tutorial. |
| [Groups](https://scoreroost.com/invites) | Players join a city, a school or a club, and your leaderboards can rank them inside it. |
| [Player cards](https://scoreroost.com/docs/social#cards) | A small profile with a level, badges and what the player wears. |
| [Recent players](https://scoreroost.com/docs/social#recent) | The last 20 people someone played with, for 7 days unless you change that, so they can add them as friends. |
| [Player-made levels](https://scoreroost.com/player-levels) | Players publish levels and open them with a code. By default a level shows after you approve it. |
| [Player names](https://scoreroost.com/docs/names) | Until you turn them on, players show up as something like Wise Hoopoe 79. Then your server sends nicknames or players pick their own, and a second Ann shows as Ann#7310. |
| [One player in several games](https://scoreroost.com/docs/studio) | Use the same player ID everywhere. If the player agrees, what they do in one game can count in another. |
| [Game saves](https://scoreroost.com/docs/saves) | A copy of each player's progress, in up to 5 slots of 64 KB. Save it from your server or from the game. |
| [Feedback from players](https://scoreroost.com/docs/feedback) | Bug reports and ideas sent from inside your game. Your studio can answer each one once, in the player's inbox. It isn't a chat. |
| [Player segments](https://scoreroost.com/docs/rules#segments) | Groups such as players who've been away for 14 days, for rules, news and live config. A player can say no. |

</details>

<details>
<summary><img src=".github/readme/shown.svg" width="24" align="center" alt=""> <b>In your game and on your site</b>: Use our embeds, or build your own with the API.</summary>

| Feature | What it does |
|---|---|
| [Leaderboard embed](https://scoreroost.com/embeds) | An iframe for your website, in your colors. |
| [Score cards](https://scoreroost.com/embeds) | An image of a player's rank to share, in three sizes. |
| [Public leaderboard page](https://scoreroost.com/embeds) | A link to one board, for when you don't have a website. Off by default. |
| [51 built-in icons](https://scoreroost.com/docs/looks) | For boards, badges and coins. Upload your own and add banners, then read them all in one call. |
| [Public API keys](https://scoreroost.com/docs/reading) | A web page or a game can read your public boards with a key that isn't a secret. |
| [Secret keys with fewer rights](https://scoreroost.com/docs#keys) | A key can do everything, only send, or only read. If a smaller one leaks, it does less harm. |
| [Games without a server](https://scoreroost.com/arcade-games) | The game sends its scores itself, and the board tells visitors that they aren't checked. It can count streaks and achievements too. Players could fake those, so they can't give points, currencies or items. |
| [Unity and Godot](https://scoreroost.com/arcade-games) | Complete code to copy for both. It calls the API over HTTPS, with no SDK. |
| [Live config](https://scoreroost.com/docs/no-server#config) | Change a value, such as double XP, without a new build. Your game reads it when it starts. |
| [Public totals](https://scoreroost.com/docs/stats#total) | One number that all your players add to, such as puzzles solved today. Off by default. |

</details>

<details>
<summary><img src=".github/readme/live.svg" width="24" align="center" alt=""> <b>Messages and live ops</b>: Tell players what's new, and see what breaks.</summary>

| Feature | What it does |
|---|---|
| [Inbox](https://scoreroost.com/notifications) | Messages that a player reads in your game. One can carry a gift. |
| [News](https://scoreroost.com/notifications) | Write once for all players or one segment, in up to 50 languages. |
| [Messages that send themselves](https://scoreroost.com/notifications) | For example when a streak is about to end, or when a friend passes someone's score. |
| [Push notifications](https://scoreroost.com/notifications) | To phones, Macs and browsers. Phones and Macs need your own Apple and Google keys. Players opt in first, and separately for news. |
| [Quiet hours](https://scoreroost.com/notifications) | By default, no push goes out at night in the player's time zone. Messages to one player have a daily limit, and news has its own. |
| [Crash reports](https://scoreroost.com/live-ops) | Your game sends what went wrong, once the player agrees. Reports of the same crash are counted together. |
| [A/B tests](https://scoreroost.com/live-ops) | Give players different values of a live config setting and compare the groups. A player can say no. |
| [Game versions](https://scoreroost.com/live-ops) | Offer an update to old versions, or require it. |

</details>

<details>
<summary><img src=".github/readme/sure.svg" width="24" align="center" alt=""> <b>Testing and anti-cheat</b>: Find the mistake before a player does.</summary>

| Feature | What it does |
|---|---|
| [Dry run](https://scoreroost.com/simulator) | Says in plain English what a board or rule will do, before you save it. |
| [Economy simulator](https://scoreroost.com/simulator) | Made-up players play by your rules for up to 90 days. |
| [Test app](https://scoreroost.com/simulator) | Your setup with none of your players, and a clock you can move forward. |
| [Replay](https://scoreroost.com/simulator) | Runs your latest events through your current rules and the new ones, so you can compare. |
| [Rules on trial](https://scoreroost.com/simulator) | A new rule watches live events and counts how often it would have run. It changes nothing. |
| [Score limits](https://scoreroost.com/fair-play) | Set a maximum score, a minimum round time and a one-time code for each round. |
| [Signed scores](https://scoreroost.com/docs/no-server#signed) | A game without a server can sign each score, which stops edited requests. Someone who takes the game apart can still find the key. |
| [Replay checks by your server](https://scoreroost.com/docs/no-server#proofs) | The game sends a recording of the round, and the score waits until your server says yes. The check is as good as the one you write. |
| [Hide a cheater](https://scoreroost.com/fair-play) | From public lists, or from everyone but themselves. You can undo it. |
| [A reason for every score](https://scoreroost.com/docs/errors) | Each score comes back as counted, kept (the old one still applies) or refused, with the reason. If you check scores first, it can also be waiting. |

</details>

<details>
<summary><img src=".github/readme/run.svg" width="24" align="center" alt=""> <b>Running it</b>: One copy runs all your games.</summary>

| Feature | What it does |
|---|---|
| [MCP server](https://scoreroost.com/agents) | Your coding agent sets up boards, rewards and rules, and you can see what it changed. |
| [Setup in Git](https://scoreroost.com/docs/setup-file) | One file in your repo, checked in every pull request. |
| [Webhooks](https://scoreroost.com/docs/webhooks) | 25 event types for your server, signed and retried. |
| [Player analytics](https://scoreroost.com/docs/stats) | See your active, new and returning players, what they do, where they stop and how often your game is opened. |
| [CSV files](https://scoreroost.com/docs/stats#files) | Download a leaderboard, your daily counts or the latest events as a spreadsheet file. |
| [Studios and roles](https://scoreroost.com/docs/limits) | A studio is your team and its games, with up to 100 apps and four roles. |
| [Export a studio](https://scoreroost.com/docs/your-data) | All its apps, boards, players and scores in one file. Keys, logos, icons, banners, crash reports, matches and devices for push aren't included. |
| [Nightly backups](https://scoreroost.com/your-cloud) | Kept for up to 30 days in your own Cloudflare storage. You can restore one app at a time. |
| [Two ways to sign in](https://scoreroost.com/docs/your-own-copy) | Cloudflare's login for your team, or codes by email. |
| [Admin page](https://scoreroost.com/docs/your-own-copy) | Only you can open it. Add people there, or block a person and their agents. |

</details>

## Ideas to steal

| You're making | Put these together |
|---|---|
| **A daily puzzle** | A board that resets every day, a streak with a freeze for bad days, and a score card to share |
| **An arcade game without a server** | Scores straight from the game, signed so that edited requests are refused, and a public page for the board |
| **A language app** | XP and levels, a few quests that change every day, and a weekly league where the top players move up |
| **A party game** | A room code to join from the couch, moves that stay hidden until everyone's in, and a rematch |
| **A word game for two** | A code for a friend, a day for each move, a push when it's your turn and a reminder before the day is over |
| **A cozy builder** | Energy that refills, items to collect and wear, and levels that players make for each other |
| **A game jam entry, due on Sunday** | One leaderboard. The rest can wait until people like it |

## Put it into your account

Switch on one thing first: [R2, Cloudflare's file storage](https://dash.cloudflare.com/?to=/:account/r2/overview). Your copy keeps its backups and files there. Cloudflare asks for a payment method when you turn it on, even if you stay within the free amount.

The rest is done for you: the database, the buckets, the keys and an address on workers.dev. Cloudflare may bill you for what your copy uses, and the spending limits are there from the start. They can't stop every cost.

The copy also gets a binding to Workers AI. It sends nothing there until somebody turns on an AI check. Push to phones and Macs needs keys from your own Apple and Google accounts, and checks of Google Play purchases need a key from Google. All of this is off until you set it up.

### With the button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Onitsoga-Labs/scoreroost)

You also need a GitHub account, because Cloudflare puts the code into a repo of yours. In the form, choose a project name and type any setup password. You can leave everything else as it is. When the build is done, its log names the address of your copy. Sign in there with that password. It works once. After that you can turn on the sign-in with Cloudflare: your copy shows the two steps.

The page `/docs/your-own-copy` of your copy says how to let other people in, how to add a domain and how to get new versions.

### With a terminal

You also need [Bun](https://bun.sh), Node.js 22.19 or later and Git on your computer. Get the code with Git, because `bun run update` needs that later:

```sh
git clone https://github.com/Onitsoga-Labs/scoreroost.git scoreroost
cd scoreroost
bun install
bunx wrangler login
bun run setup
```

The setup asks a few questions, and makes a Worker, a database and two buckets. You choose how people sign in: with Cloudflare's login, or with a code from ScoreRoost. Cloudflare's login adds an application in Zero Trust, and the one-time PIN if you say yes to it. At the end you see the address of your copy, and sign in there. If it stops, the last line says what to do. Run it again, and it goes on from there.

Later, `bun run update` gets the new code and deploys it. Your copy has all the docs at `/docs`. The page `/docs/your-own-copy` also says what to keep safe.

## Let your coding agent set it up

Put the address of your copy in place of `scoreroost.example`:

```sh
claude mcp add --transport http scoreroost https://scoreroost.example/mcp
claude mcp login scoreroost
```

On the page that opens, pick what the agent may do. "Set up and read" is enough for a game. "Manage everything" adds your settings, spending limits, news and push.

Then ask it:

> Add a leaderboard to my game with ScoreRoost.

The page `/docs/mcp` of your copy has Codex, Cursor, VS Code and Gemini CLI.

## Or call the API yourself

Make a full secret key in the app. It stays on your server.

```sh
export SCOREROOST_URL=https://scoreroost.example
read -rs SCOREROOST_KEY && export SCOREROOST_KEY
```

Make the board that the examples use:

```sh
curl $SCOREROOST_URL/v1/boards \
  -H "Authorization: Bearer $SCOREROOST_KEY" \
  -H "Content-Type: application/json" \
  -d '{"boards":[{"key":"high-score","title":"High score","mode":"best"}]}'
```

Send a result, then read the board. Both examples need Node.js and nothing else.

```sh
node examples/send-result.mjs
node examples/read-board.mjs
```

## Fresh out of the egg

**ScoreRoost is young, and this is v1.278.** The number counts our changes, so it doesn't say how finished something is. Its tests run on Cloudflare's local runtime. The deploy button has worked on a real Cloudflare account. The first game has only just started to use a copy. It plays its live matches in module rooms, which its own code runs. The ready-made match rooms, tournaments, push and store purchases have never been tried in a real game. So start with a test game. If something breaks, please open an issue, because that's how it gets better.

## Built in the open

We plan and build ScoreRoost on a public [KanbanMCP](https://kanbanmcp.com) board, where people and AI agents work on the same cards. You need no account to look around.

- **The rows** show where each piece of work is: what's next, what's being checked and what's done.
- **A card** says what the problem is, what we did about it and how we tested it.

**[Open the live board →](https://kanbanmcp.com/p/A8-I1A1kWK_Lq7ZMLRwKyU97NfY0qIRMiwVB3XUnXjk?layout=rows&empty=hide)** or [see it on our website](https://scoreroost.com/progress). If something is missing there, [open an issue](https://github.com/Onitsoga-Labs/scoreroost/issues/new/choose).

KanbanMCP is ours too. If you build with coding agents, try it for your own project.

## Help out

Bug reports and ideas are welcome, and [CONTRIBUTING.md](CONTRIBUTING.md) says how. We ask everyone to follow the [code of conduct](CODE_OF_CONDUCT.md). Contributions are a gift to the project, so nobody gets paid for them. If you found a security problem, tell us in private: [SECURITY.md](SECURITY.md). [ACCESSIBILITY.md](ACCESSIBILITY.md) says what works with a keyboard or a screen reader, and what doesn't yet.

<details>
<summary><b>Work on the code</b></summary>

Make the secrets and the database of your machine once. The first command replaces the file `.dev.vars`:

```sh
printf 'PLAYER_HASH_KEY=%s\nPLAYER_SECRET_KEY=%s\nBETTER_AUTH_SECRET=%s\nOPS_ROOT_EMAIL=you@example.com\nMAIL_FROM=scoreroost@example.com\nSIGN_IN=codes\nAUTH_ORIGIN=http://127.0.0.1:45599\nMCP_URL=http://127.0.0.1:45599/mcp\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .dev.vars
bunx wrangler d1 migrations apply DB --local
bun run dev
```

It opens on http://127.0.0.1:45599. Sign in with `you@example.com`. No email leaves your machine: the terminal names the file that holds the code. A copy on your machine can also send webhooks to a server there, such as `http://localhost:8787/hook`.

Before you change something for good, run the types, the build and the tests:

```sh
bun run check
```

</details>

## License

ScoreRoost is source available under the [Business Source License 1.1](LICENSE), with our own terms at its top. Small studios use it for free, even in games they sell, and [this page](https://scoreroost.com/docs/license) explains it in plain words. Each version becomes free software under the GPL four years after it came out. The license file decides, not this summary.

It comes as it is, without a warranty. You run your copy at your own risk, and as far as the law allows, we're not liable for what happens with it and owe you no money for it. Try it with a test game before real players use it.

The files in `examples/` are under the [MIT License](examples/LICENSE). Fonts, icons and other work that we did not make keep their own terms: [THIRD-PARTY.md](THIRD-PARTY.md).

<p align="center">
  <img src=".github/readme/night.svg" width="100%" alt="The eggs are asleep on their wire, and the blue one snores.">
</p>

<p align="center"><sub>Cloudflare® and its logo are trademarks of Cloudflare, Inc. ScoreRoost is not made or endorsed by Cloudflare.</sub></p>
