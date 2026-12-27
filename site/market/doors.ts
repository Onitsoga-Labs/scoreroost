import type { Thing } from "../../src/signs";

/* The pages of the website besides the docs, in the order of the menu, the footer and the sitemap. scripts/site.tsx stops when one of them is not written. */

export type Door = { path: string; nav: string; says: string; sign: Thing };
export const DOORS: [title: string, doors: Door[]][] = [
  [
    "For your players",
    [
      { path: "/leaderboards", nav: "Leaderboards", says: "Every player sees their rank and who's just ahead.", sign: "board" },
      { path: "/achievements", nav: "Achievements & quests", says: "Badges to collect, and quests that reset.", sign: "achievement" },
      { path: "/currencies", nav: "Currencies & XP", says: "Coins, XP, levels, energy and a shop.", sign: "currency" },
      { path: "/streaks", nav: "Streaks", says: "Daily and weekly streaks, with freezes.", sign: "streak" },
      { path: "/leagues", nav: "Leagues & teams", says: "Weekly groups. The best move up a tier.", sign: "league" },
    ],
  ],
  [
    "For you",
    [
      { path: "/agents", nav: "MCP & coding agents", says: "Your coding agent sets up boards and rewards.", sign: "agent" },
      { path: "/fair-play", nav: "Anti-cheat", says: "Limits and checks that turn fake scores away.", sign: "stop" },
      { path: "/simulator", nav: "Economy simulator", says: "Test your XP and coins before you launch.", sign: "simulate" },
      { path: "/embeds", nav: "Embeds & share cards", says: "A leaderboard on your site, in your colors.", sign: "share" },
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
    ],
  ],
];
const all = DOORS.flatMap(([, doors]) => doors);
export const doorOf = (path: string) => {
  const door = all.find((one) => one.path === path);
  if (!door) throw new Error(`${path} is no page of the website.`);
  return door;
};
