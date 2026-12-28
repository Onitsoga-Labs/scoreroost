import type { Thing } from "../../src/signs";

/* The pages of the website besides the docs, in the order of the menu, the footer and the sitemap. scripts/site.tsx stops when one of them is not written.
   In the menu only the first five groups show `says` (site/frame.css). There 33 characters fit on one line. */

export type Door = { path: string; nav: string; says: string; sign: Thing };
export const DOORS: [title: string, doors: Door[]][] = [
  [
    "Compete",
    [
      { path: "/leaderboards", nav: "Leaderboards", says: "Ranks, and who's just ahead.", sign: "board" },
      { path: "/leagues", nav: "Leagues & teams", says: "Weekly groups in tiers.", sign: "league" },
      { path: "/tournaments", nav: "Tournaments", says: "Brackets and score contests.", sign: "tournament" },
    ],
  ],
  [
    "Multiplayer",
    [
      { path: "/multiplayer", nav: "Multiplayer", says: "Matches for 2 to 16 players.", sign: "room" },
      { path: "/matchmaking", nav: "Matchmaking & ratings", says: "Find an opponent of your level.", sign: "ladder" },
      { path: "/turn-based-games", nav: "Turn-based games", says: "Live, or with days for each turn.", sign: "turn" },
      { path: "/party-games", nav: "Party games", says: "Friends join with a room code.", sign: "party" },
    ],
  ],
  [
    "Rewards",
    [
      { path: "/achievements", nav: "Achievements & quests", says: "Badges, and quests that reset.", sign: "achievement" },
      { path: "/streaks", nav: "Streaks", says: "Daily or weekly, with freezes.", sign: "streak" },
      { path: "/currencies", nav: "Currencies & XP", says: "Coins, levels, energy and a shop.", sign: "currency" },
      { path: "/items", nav: "Items & purchases", says: "Inventory and gift codes.", sign: "item" },
    ],
  ],
  [
    "Players",
    [
      { path: "/notifications", nav: "Push & inbox", says: "Reminders, news and quiet hours.", sign: "push" },
      { path: "/invites", nav: "Invites & groups", says: "Invite links and city boards.", sign: "invite" },
      { path: "/player-levels", nav: "Player-made levels", says: "Players share levels with a code.", sign: "creation" },
      { path: "/embeds", nav: "Embeds & share cards", says: "Leaderboards on your own site.", sign: "share" },
    ],
  ],
  [
    "Tools for you",
    [
      { path: "/agents", nav: "MCP & coding agents", says: "Your agent sets up the boards.", sign: "agent" },
      { path: "/simulator", nav: "Economy simulator", says: "Test XP and coins before launch.", sign: "simulate" },
      { path: "/fair-play", nav: "Anti-cheat", says: "Limits and checks for scores.", sign: "stop" },
      { path: "/live-ops", nav: "Crashes, tests & updates", says: "Find crashes and test changes.", sign: "crash" },
      { path: "/features", nav: "All features", says: "The full list, on one page.", sign: "app" },
    ],
  ],
  [
    "Made for",
    [
      { path: "/daily-puzzles", nav: "Daily puzzles", says: "A new leaderboard every day, and a streak.", sign: "puzzle" },
      { path: "/arcade-games", nav: "Arcade games", says: "Online high scores without a backend.", sign: "arcade" },
      { path: "/learning-apps", nav: "Learning apps", says: "Streaks, XP and a weekly league.", sign: "learning" },
      { path: "/showcase", nav: "Showcase", says: "Who's moving in first, and how to join them.", sign: "profile" },
    ],
  ],
  [
    "Run it yourself",
    [
      { path: "/why", nav: "Why ScoreRoost", says: "What you'd have to build without it.", sign: "why" },
      { path: "/your-cloud", nav: "Your Cloudflare account", says: "What runs there, and what it stores.", sign: "cloud" },
      { path: "/deploy", nav: "Deploy to Cloudflare", says: "What you need, and what you get.", sign: "deploy" },
      { path: "/progress", nav: "What we're building", says: "Our own board, live.", sign: "progress" },
    ],
  ],
  [
    "Compare",
    [
      { path: "/playfab-alternative", nav: "PlayFab alternative", says: "Where PlayFab is better, and what we lack.", sign: "why" },
      { path: "/lootlocker-alternative", nav: "LootLocker alternative", says: "A hosted backend, or your own copy.", sign: "why" },
      { path: "/nakama-alternative", nav: "Nakama alternative", says: "Your own match code, or ready-made rooms.", sign: "why" },
      { path: "/colyseus-alternative", nav: "Colyseus alternative", says: "Write the server, or set up the match.", sign: "why" },
      { path: "/trophy-alternative", nav: "Trophy alternative", says: "Streaks and leaderboards, compared.", sign: "why" },
    ],
  ],
];
const all = DOORS.flatMap(([, doors]) => doors);
export const doorOf = (path: string) => {
  const door = all.find((one) => one.path === path);
  if (!door) throw new Error(`${path} is no page of the website.`);
  return door;
};
