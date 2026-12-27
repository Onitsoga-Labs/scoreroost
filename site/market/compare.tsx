import type { ReactNode } from "react";
import { forAdults } from "../../worker/children";
import { ABOUT } from "../../worker/consent";
import { FREE_UNDER } from "../../worker/license-words";
import { EXPERIMENTS, ROOMS } from "../../worker/numbers";
import { End, Opening, type Show, type Sky } from "./frame";

/*
 * The pages that compare ScoreRoost with PlayFab, LootLocker and Trophy.
 * Each fact about another product links to that product's own page, and was read there on the day in CHECKED. Read the pages again before you change the day.
 * No price stands here, ours or theirs. A test holds that.
 */

/** When the pages of the other products were last read. */
export const CHECKED = "27 December 2026";

type Key = "playfab" | "lootlocker" | "trophy";

/** What ScoreRoost doesn't have, and on which pages it's said. One sentence on each line: when a thing is built, its line goes. */
const LACKS: [on: Key[], says: string][] = [
  [["playfab", "lootlocker", "trophy"], "ScoreRoost has no test on a real Cloudflare account yet, only on a simulated one."],
  [["playfab", "lootlocker", "trophy"], "ScoreRoost has no hosted version, so you deploy and update it yourself."],
  [["playfab", "lootlocker", "trophy"], "ScoreRoost has no official SDK for any engine or language."],
  [["playfab", "lootlocker", "trophy"], "ScoreRoost has no support plan or uptime promise."],
  [["playfab", "lootlocker", "trophy"], "ScoreRoost has no importer that reads another service for you."],
  [["playfab", "lootlocker", "trophy"], "ScoreRoost hasn't tried its push, purchase checks or live matches on a real phone or in a real store yet."],
  [["playfab", "trophy"], "ScoreRoost has no push for consoles, or for Windows apps outside a browser."],
  [["playfab", "trophy"], "ScoreRoost has no emails that bring players back."],
  [["playfab"], "ScoreRoost has no hosting for game servers."],
  [["playfab"], "ScoreRoost has no live matches for shooters or anything with shared physics."],
  [["playfab"], "ScoreRoost has no voice or text chat."],
  [["playfab", "lootlocker"], "ScoreRoost has no payments for real money."],
  [["playfab", "lootlocker"], "ScoreRoost has no purchase checks for stores other than the App Store and Google Play."],
  [["playfab", "lootlocker"], "ScoreRoost has no game keys."],
  [["playfab", "lootlocker"], "ScoreRoost has no sign-in with Xbox, PlayStation or Nintendo accounts."],
  [["lootlocker"], "ScoreRoost has no trading of items between players."],
  [["lootlocker"], "ScoreRoost has no Twitch Drops."],
  [["trophy"], "ScoreRoost has no monthly streaks."],
  [["trophy"], "ScoreRoost has no way to pause a streak for planned dates."],
  [["trophy"], "ScoreRoost has no AI that writes messages to your players."],
  [["trophy"], "ScoreRoost has no library of React components."],
  [["trophy"], "ScoreRoost has no SOC 2 or ISO report."],
];

/** A link to a page of another product. */
const From = ({ at: [name, url] }: { at: Source }) => (
  <a className="from" href={url}>
    {name}
  </a>
);
type Source = [name: string, url: string];

const PF = {
  plans: ["PlayFab pricing page", "https://developer.microsoft.com/en-us/games/products/playfab/pricing/"],
  overview: ["PlayFab overview", "https://docs.xbox.com/services/playfab/get-started/what-is-playfab"],
  boards: ["PlayFab leaderboard docs", "https://docs.xbox.com/services/playfab/community/leaderboards/"],
  sdks: ["PlayFab SDK docs", "https://docs.xbox.com/services/playfab/sdks/sdk-overview"],
  xbox: ["PlayFab Foundation Mode docs", "https://docs.xbox.com/services/playfab/get-started/foundation-benefits"],
} satisfies Record<string, Source>;
const LL = {
  home: ["LootLocker home page", "https://lootlocker.com/"],
  plans: ["LootLocker pricing page", "https://lootlocker.com/pricing"],
  sdks: ["LootLocker SDK docs", "https://docs.lootlocker.com/the-basics/sdks/"],
  boards: ["LootLocker leaderboard docs", "https://docs.lootlocker.com/game-systems/leaderboards/"],
  kinds: ["LootLocker leaderboard types", "https://docs.lootlocker.com/game-systems/leaderboards/how-to/understanding-leaderboards/"],
  achievements: ["LootLocker achievements page", "https://lootlocker.com/features/game-systems/achievements"],
  progressions: ["LootLocker progression docs", "https://docs.lootlocker.com/game-systems/progressions/overview/"],
  triggers: ["LootLocker trigger docs", "https://docs.lootlocker.com/game-systems/triggers/overview/"],
  currencies: ["LootLocker currency docs", "https://docs.lootlocker.com/commerce/currencies/overview/"],
  friends: ["LootLocker friends docs", "https://docs.lootlocker.com/players/friends-and-followers/overview/"],
  data: ["LootLocker sub-processor list", "https://lootlocker.com/legal/subprocessors/"],
} satisfies Record<string, Source>;
const TR = {
  plans: ["Trophy pricing page", "https://trophy.so/pricing"],
  streaks: ["Trophy streak docs", "https://docs.trophy.so/features/streaks"],
  boards: ["Trophy leaderboard docs", "https://docs.trophy.so/features/leaderboards"],
  points: ["Trophy points docs", "https://docs.trophy.so/features/points"],
  milestones: ["Trophy milestone docs", "https://docs.trophy.so/features/milestones"],
  rewards: ["Trophy reward docs", "https://docs.trophy.so/features/rewards"],
  messages: ["Trophy messaging docs", "https://docs.trophy.so/agentic-messaging/overview"],
  tests: ["Trophy experiment docs", "https://docs.trophy.so/platform/experimentation"],
  sdks: ["Trophy client libraries", "https://docs.trophy.so/api-reference/client-libraries"],
  kit: ["Trophy UI Kit docs", "https://docs.trophy.so/uikit/overview"],
  mcp: ["Trophy MCP docs", "https://docs.trophy.so/mcp/overview"],
  leagues: ["Trophy customer story", "https://trophy.so/customers/revisiondojo"],
  audits: ["Trophy's October 2026 update", "https://trophy.so/blog/trophy-updates-october-2026"],
} satisfies Record<string, Source>;

/** What several pages say about ScoreRoost. */
const OURS = {
  money: "No payments. It checks purchases from the App Store and Google Play, and a refund takes back what the player still has.",
  runs: "You deploy it into your own Cloudflare account. We don't host it for you.",
  engines: (
    <>
      An HTTP API, with <a href="/arcade-games">code to copy for Unity and Godot</a>.
    </>
  ),
  boards: "Daily, weekly, monthly, season and one-off boards, plus the last 24 hours or 7 days. Ties share a rank or get a second number, and one request returns a player's rank and who's near them.",
  license: `Source available. A studio that earned less than ${FREE_UNDER} in 12 months doesn't pay us, and a larger one needs a commercial license to use it in production. Cloudflare may bill you for what your copy uses.`,
};
const ACCOUNT: [string, ReactNode] = [
  "Your players and scores stay in your account",
  <>
    The server, the database and the backups are in <a href="/your-cloud">your Cloudflare account</a>, and you can export a whole studio as one file.
  </>,
];
const CODE: [string, ReactNode] = [
  "You want to read the server's code",
  <>
    You can read and change the code of your copy, under the <a href="/docs/license">Business Source License</a>.
  </>,
];
const AGENT: [string, ReactNode] = [
  "Your coding agent does the setup",
  <>
    Your copy has its own <a href="/agents">MCP server</a>, so an agent can create boards, streaks and rewards, and tell you what each one does.
  </>,
];

type Rival = {
  key: Key;
  name: string;
  path: string;
  sky: Sky;
  title: string;
  description: string;
  h1: string;
  lead: string;
  /** The short answer: when to pick which. */
  pick: [theirs: string[], ours: string[]];
  better: [when: string, why: ReactNode][];
  table: [topic: string, theirs: ReactNode, ours: ReactNode][];
  fits: [when: string, why: ReactNode][];
  moving: ReactNode;
  end: [title: string, says: string];
};

const Page = ({ rival: { key, name, h1, lead, pick, better, table, fits, moving } }: { rival: Rival }) => (
  <>
    <Opening
      title={h1}
      lead={lead}
      more={["#theirs", `Where ${name} is better`]}
      beside={
        <div className="short">
          {([[name, pick[0]], ["ScoreRoost", pick[1]]] as const).map(([who, items]) => (
            <div key={who}>
              <h2>Pick {who} if</h2>
              <ul>
                {items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      }
    />

    <section className="part wrap" id="theirs">
      <div className="head">
        <h2>When {name} is the better choice</h2>
        <p>
          We read {name}'s own pages on {CHECKED}. Each fact links to its page, and things change, so check there before you decide.
        </p>
      </div>
      <dl className="lines why-them">
        {better.map(([when, why]) => (
          <div key={when}>
            <dt>{when}</dt>
            <dd>{why}</dd>
          </div>
        ))}
      </dl>
    </section>

    <section className="part wrap" id="side">
      <h2>{name} and ScoreRoost side by side</h2>
      <table className="versus">
        <thead>
          <tr>
            <th scope="col">
              <span className="sr">Topic</span>
            </th>
            <th scope="col">{name}</th>
            <th scope="col">ScoreRoost</th>
          </tr>
        </thead>
        <tbody>
          {table.map(([topic, theirs, ours]) => (
            <tr key={topic}>
              <th scope="row">{topic}</th>
              <td>
                <b aria-hidden="true">{name}</b>
                {theirs}
              </td>
              <td>
                <b aria-hidden="true">ScoreRoost</b>
                {ours}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>

    <section className="part wrap" id="lacks">
      <div className="split">
        <div>
          <h2>What ScoreRoost doesn't have</h2>
          <p>If your game needs one of these today, choose something that has it.</p>
          <p>{forAdults("some")}</p>
        </div>
        <ul className="lacks">
          {LACKS.filter(([on]) => on.includes(key)).map(([, says]) => (
            <li key={says}>{says}</li>
          ))}
        </ul>
      </div>
    </section>

    <section className="part wrap" id="fits">
      <h2>When ScoreRoost fits better</h2>
      <div className="cases">
        {fits.map(([when, why]) => (
          <div key={when}>
            <h3>{when}</h3>
            <p>{why}</p>
          </div>
        ))}
      </div>
    </section>

    <section className="part wrap" id="moving">
      <div className="split">
        <div>
          <h2>Moving from {name}</h2>
        </div>
        <div className="moving">
          <p>{moving}</p>
          <p>
            You write the script that reads your data out of {name}. <a href="/docs/reference#import">The import call</a> loads up to 100 old scores at a time, and <a href="/docs/reference#import-progress">a second call</a> loads points, streaks and achievement counts for up to 100 players. Send a batch again and nothing is counted twice.
          </p>
          <p>Names of other products and companies belong to their owners. ScoreRoost isn't affiliated with or endorsed by {name}{key === "playfab" && " or Microsoft"}.</p>
        </div>
      </div>
    </section>
  </>
);

const shown = (rival: Rival, next: Key[]): Show => ({
  path: rival.path,
  title: rival.title,
  description: rival.description,
  sky: rival.sky,
  files: ["compare.css"],
  made: false,
  body: (
    <>
      <Page rival={rival} />
      <End title={rival.end[0]} says={rival.end[1]} next={[...next.map((one) => `/${one}-alternative`), "/why"]} />
    </>
  ),
});

export const playfabAlternative = shown(
  {
    key: "playfab",
    name: "PlayFab",
    path: "/playfab-alternative",
    sky: "dusk",
    title: "PlayFab alternative for leaderboards | ScoreRoost",
    description: "A PlayFab alternative for leaderboards and rewards in your own Cloudflare account. See where PlayFab is better and what ScoreRoost doesn't have.",
    h1: "A PlayFab alternative for leaderboards",
    lead: "PlayFab is Microsoft's backend for games, with accounts, multiplayer, chat and a store. ScoreRoost is much smaller. It does leaderboards, streaks, achievements, currencies, items and small live matches, and you deploy it to your own Cloudflare account.",
    pick: [
      ["you ship on consoles", "you need game servers or voice chat", "players buy things with real money"],
      ["leaderboards and progression are what you need", "you want the server and database in your account", "you want streaks and quests built in"],
    ],
    better: [
      [
        "You publish on Xbox",
        <>
          Microsoft includes PlayFab services for Xbox titles under its publishing agreement. <From at={PF.plans} /> Foundation Mode lists which services, and it's for new titles planned for Xbox. <From at={PF.xbox} />
        </>,
      ],
      [
        "Your game needs hosted servers",
        <>
          PlayFab has matchmaking, lobbies and hosted multiplayer servers. <From at={PF.overview} /> <From at={PF.xbox} /> <From at={PF.sdks} />
        </>,
      ],
      [
        "Your players talk to each other",
        <>
          It has text and voice chat with transcription and translation. <From at={PF.overview} />
        </>,
      ],
      [
        "You sell things for real money",
        <>
          It has an item catalog, stores, payments and receipt checks on the server. <From at={PF.overview} />
        </>,
      ],
      [
        "You want hosted live operations, with emails",
        <>
          Push notifications, emails, player segments and A/B experiments come with it. <From at={PF.overview} />
        </>,
      ],
      [
        "You want support with a ticket",
        <>
          Its monthly plans include support tickets, and Premium adds emergency escalation. <From at={PF.plans} />
        </>,
      ],
    ],
    table: [
      [
        "Who runs it",
        <>
          Microsoft hosts it, on Azure. <From at={PF.overview} />
        </>,
        OURS.runs,
      ],
      [
        "Engines",
        <>
          SDKs, with Unreal and Unity named. <From at={PF.sdks} />
        </>,
        OURS.engines,
      ],
      [
        "Leaderboards",
        <>
          Permanent or time-limited. <From at={PF.overview} /> Resets keep older versions to read, and extra columns break ties. <From at={PF.boards} />
        </>,
        OURS.boards,
      ],
      [
        "Streaks and quests",
        <>
          Its overview names stats, a rules engine and CloudScript, and no streaks or quests. <From at={PF.overview} />
        </>,
        "Streaks in each player's time zone if you send it, with freezes and days off. Achievements with levels, and quests that reset.",
      ],
      [
        "Multiplayer",
        <>
          Matchmaking, lobbies and hosted multiplayer servers. <From at={PF.overview} />
        </>,
        <>
          <a href="/multiplayer">Matches for {ROOMS.seats.least} to {ROOMS.seats.most} players</a>, live or over days, with room codes and matchmaking. No hosted game servers.
        </>,
      ],
      [
        "Messages",
        <>
          Push notifications and emails. <From at={PF.overview} />
        </>,
        <>
          <a href="/notifications">An inbox and news in your game</a>, and push to phones, Macs and browsers. Phones and Macs need your own Apple and Google keys. No emails that bring players back.
        </>,
      ],
      [
        "Items and purchases",
        <>
          An item catalog, stores, payments and receipt checks. <From at={PF.overview} />
        </>,
        <>
          <a href="/items">Items that players own and wear</a>, and gift codes. {OURS.money}
        </>,
      ],
      [
        "Accounts",
        <>
          One account across Windows, Xbox, PlayStation, Nintendo, iOS, Android and more. <From at={PF.overview} />
        </>,
        "Your own player IDs, guests, and sign-in with Google, Apple, Game Center or Play Games.",
      ],
      [
        "Plans and license",
        <>
          A pay-as-you-go plan with no monthly fee, two monthly plans above it, and a development mode capped at 1,000 lifetime players per title. <From at={PF.plans} />
        </>,
        OURS.license,
      ],
    ],
    fits: [
      ACCOUNT,
      [
        "You want the progress features ready made",
        <>
          One event moves a player's <a href="/leaderboards">leaderboards</a>, <a href="/streaks">streak</a>, <a href="/achievements">quests</a> and <a href="/currencies">coins</a> together.
        </>,
      ],
      CODE,
      AGENT,
    ],
    moving: "You don't have to move everything. ScoreRoost takes your own player IDs, so it can run leaderboards and streaks beside PlayFab while PlayFab keeps the rest.",
    end: ["Try ScoreRoost on a test game first", "Deploy a copy, make a test app and send it a few made-up scores before you decide."],
  },
  ["lootlocker", "trophy"],
);

export const lootlockerAlternative = shown(
  {
    key: "lootlocker",
    name: "LootLocker",
    path: "/lootlocker-alternative",
    sky: "moss",
    title: "LootLocker alternative you deploy yourself | ScoreRoost",
    description: "A LootLocker alternative that runs in your own Cloudflare account. See where LootLocker is the better choice and what ScoreRoost doesn't have.",
    h1: "A LootLocker alternative you deploy yourself",
    lead: "LootLocker is a hosted backend for games, with player accounts, leaderboards, progression, a store and live operations. ScoreRoost is smaller, with leaderboards, streaks, achievements, currencies, items and player-made levels in your own Cloudflare account.",
    pick: [
      ["you want a hosted backend with no server to run", "you want an SDK in Unity, Unreal or Godot", "you ship on consoles or sell for real money"],
      ["you want the server and database in your account", "daily streaks matter to your game", "you want to read the server's code"],
    ],
    better: [
      [
        "You're a small studio and want it hosted",
        <>
          Its Personal plan is free for studios under US$100,000 of revenue and funding together, up to 10,000 monthly active players, without consoles. LootLocker says it never shuts a game off for going over. <From at={LL.plans} />
        </>,
      ],
      [
        "You want an SDK",
        <>
          It has full SDKs for Unity, Unreal and Godot, and basic support for GameMaker, Construct 3 and GDevelop. <From at={LL.sdks} />
        </>,
      ],
      [
        "You ship on consoles",
        <>
          Its Pro plan adds Xbox, PlayStation and Switch. <From at={LL.plans} />
        </>,
      ],
      [
        "You sell for real money",
        <>
          Currencies can be bought with real money and sold through catalogs, and the web console handles refunds and receipt lookup. <From at={LL.currencies} /> <From at={LL.home} />
        </>,
      ],
      [
        "You run a live game across titles",
        <>
          It runs seasons, events, Twitch Drops and playtests, and gives your team player support and moderation tools across your catalog. <From at={LL.home} />
        </>,
      ],
      [
        "You want self-hosting under a contract",
        <>
          LootLocker offers source code access and self-hosting with an Enterprise License. <From at={LL.plans} />
        </>,
      ],
    ],
    table: [
      [
        "Who runs it",
        <>
          LootLocker hosts it, with player data in the EEA, in Finland. <From at={LL.data} />
        </>,
        <>
          {OURS.runs} {ABOUT.eu}
        </>,
      ],
      [
        "Engines",
        <>
          SDKs for Unity, Unreal and Godot. <From at={LL.sdks} />
        </>,
        OURS.engines,
      ],
      [
        "Leaderboards",
        <>
          Boards for players have scheduled resets and rewards for top ranks. A second kind ranks keys of your own, such as teams. Scores can carry metadata. <From at={LL.kinds} /> <From at={LL.boards} />
        </>,
        OURS.boards,
      ],
      [
        "Progression",
        <>
          Progressions, which are levels with point thresholds and rewards. <From at={LL.progressions} /> Also achievements and triggers, including a reward for a daily login. Their pages on all of these describe no streaks. <From at={LL.achievements} /> <From at={LL.triggers} />
        </>,
        "Streaks with freezes and days off, achievements with levels, quests that reset, XP and levels.",
      ],
      [
        "Friends",
        <>
          Friends, followers and blocking. <From at={LL.friends} />
        </>,
        "Friends by code, blocking, and followers if you allow them. Friends can invite each other to play. Off by default.",
      ],
      [
        "Real money",
        <>
          Currencies can be bought with real money and sold through catalogs. <From at={LL.currencies} />
        </>,
        OURS.money,
      ],
      [
        "Plans and license",
        <>
          Personal, Pro and Publisher plans, and an Enterprise License for self-hosting. <From at={LL.plans} />
        </>,
        OURS.license,
      ],
    ],
    fits: [
      ACCOUNT,
      [
        "Streaks are part of your game",
        <>
          <a href="/streaks">Daily and weekly streaks</a> are built in, with freezes, days off and each player's own time zone.
        </>,
      ],
      CODE,
      AGENT,
    ],
    moving: "ScoreRoost takes your own player IDs. If your players only have LootLocker accounts, plan how they'll sign in again before you switch.",
    end: ["Give your own copy a test run", "Deploy it, make a test app and see how one event moves a board and a streak."],
  },
  ["playfab", "trophy"],
);

export const trophyAlternative = shown(
  {
    key: "trophy",
    name: "Trophy",
    path: "/trophy-alternative",
    sky: "ember",
    title: "Trophy alternative for streaks and leaderboards | ScoreRoost",
    description: "A Trophy alternative for streaks and leaderboards in your own Cloudflare account. See where Trophy is better and what ScoreRoost doesn't have.",
    h1: "A Trophy alternative for streaks and leaderboards",
    lead: "Trophy is a hosted platform that brings app users back with milestones, streaks, points, leaderboards, emails and push. ScoreRoost covers the leaderboards, streaks, rewards, push and an inbox in your game. It sends no emails that bring users back, and you deploy it to your own Cloudflare account.",
    pick: [
      ["you want emails to your users", "you want an official SDK for your server", "you don't want to deploy anything"],
      ["you're making a game", "you want the data in your own account", "you want to read the server's code"],
    ],
    better: [
      [
        "You want emails, or an AI that writes your messages",
        <>
          Its AI agents decide whether to reach each user, then write an email or a push notification in your voice. <From at={TR.messages} />
        </>,
      ],
      [
        "You want an SDK for your server",
        <>
          It has SDKs for Node, Go, Java, .NET, PHP, Python and Ruby. <From at={TR.sdks} />
        </>,
      ],
      [
        "Your app is built in React",
        <>
          Its UI Kit has ready React components for streaks, milestones, leaderboards and points. <From at={TR.kit} />
        </>,
      ],
      [
        "You need more from streaks",
        <>
          Daily, weekly or monthly streaks, with freezes, restores, days off for daily streaks and pauses planned ahead for holidays. <From at={TR.streaks} />
        </>,
      ],
      [
        "Your buyers ask for reports",
        <>
          Its Enterprise plan lists SOC 2 and ISO reports, a custom data processing agreement and control over where data is kept. <From at={TR.plans} /> Its update for October 2026 says both audits have started and are still in progress, so ask where they stand. <From at={TR.audits} />
        </>,
      ],
    ],
    table: [
      [
        "Who runs it",
        <>
          Trophy hosts it. <From at={TR.plans} />
        </>,
        <>
          {OURS.runs} {ABOUT.eu}
        </>,
      ],
      [
        "Leaderboards",
        <>
          Rank by a metric, points or streaks, and reset every so many days, months or years. The docs describe up to 1,000 participants per board, or per group, and say to ask for more. <From at={TR.boards} /> A customer story also describes leagues by XP, with automatic promotion and demotion. <From at={TR.leagues} />
        </>,
        "Daily, weekly, monthly, season and one-off boards, plus the last 24 hours or 7 days. A player far down the list still gets a rank. Weekly leagues move players up and down between tiers.",
      ],
      [
        "Streaks",
        <>
          Daily, weekly or monthly, in each user's time zone, with freezes, restores, pauses and days off for daily streaks. <From at={TR.streaks} />
        </>,
        "Daily or weekly, in each player's time zone if you send it, with freezes, days off for daily streaks and a call that repairs a streak.",
      ],
      [
        "Rewards",
        <>
          Milestones, points with levels and boosts, and rewards that users claim. <From at={TR.milestones} /> <From at={TR.points} /> <From at={TR.rewards} />
        </>,
        "Achievements with levels, quests that reset, in-game currencies, XP, energy, items and a coin shop.",
      ],
      [
        "Messages",
        <>
          AI agents decide whether to reach each user, then write an email or a push notification. <From at={TR.messages} />
        </>,
        <>
          <a href="/notifications">An inbox and push</a>, with texts that you write. No emails that bring users back.
        </>,
      ],
      [
        "A/B tests",
        <>
          Built in, with a control group and dashboards that compare the two. <From at={TR.tests} />
        </>,
        <>
          <a href="/live-ops">Up to {EXPERIMENTS.variants} variants of your live config</a>, compared with what's there now. A player can say no.
        </>,
      ],
      [
        "Coding agents",
        <>
          An MCP server for its docs and one for your account. <From at={TR.mcp} />
        </>,
        "An MCP server in your own copy, and every docs page as Markdown.",
      ],
      [
        "Plans and license",
        <>
          Pro, Business and Enterprise, with amounts given in a demo. A base fee plus usage by monthly active user and by message. <From at={TR.plans} />
        </>,
        OURS.license,
      ],
    ],
    fits: [
      [
        "You're making a game",
        <>
          It has <a href="/multiplayer">matches</a>, <a href="/tournaments">tournaments</a>, <a href="/docs/saves">game saves</a>, <a href="/docs/sign-in">sign-in inside your game</a>, friends boards and <a href="/arcade-games">scores from a game without a server</a>.
        </>,
      ],
      ACCOUNT,
      CODE,
      [
        "You want to try rules before players see them",
        <>
          The <a href="/simulator">simulator</a> plays your rules with made-up players, and a dry run says what a rule will do before you save it.
        </>,
      ],
    ],
    moving: "ScoreRoost takes your own player IDs, so your user IDs can stay as they are if they don't hold names or email addresses.",
    end: ["Start with one streak in a test app", "Deploy a copy, set up a streak and send one event. The response shows what it did."],
  },
  ["playfab", "lootlocker"],
);
