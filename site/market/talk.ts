/*
 * /agents: the example of a developer and an agent that set up a puzzle game. test/market-agents.test.ts lets a real agent make the same calls,
 * and compares what the page prints with what the copy returns.
 */

/** What the developer may change with one sentence. */
export const CHANGES = [
  { id: "weekly", says: "Make it weekly.", did: "The board now resets every week.", undone: "The board resets every day again." },
  { id: "best", says: "Count the best try.", did: "The best try counts now.", undone: "The first try counts again." },
  { id: "freezes", says: "Let them miss two days without losing the streak.", did: "Players now start with two freezes, one for each missed day.", undone: "Players start with one freeze again." },
] as const;
export type Change = (typeof CHANGES)[number]["id"];
export type Asked = readonly Change[];

export const boardOf = (asked: Asked) =>
  ({ key: "fastest", title: "Fastest solve", mode: asked.includes("best") ? "best" : "first", order: "low", period: asked.includes("weekly") ? "week" : "day", shown: { as: "time" } }) as const;
export const streakOf = (asked: Asked) => {
  const n = asked.includes("freezes") ? 2 : 1;
  return { key: "puzzle-days", title: "Days in a row", on: "puzzle_done", freezes: { start: n, max: n } };
};
/** The first round, in seconds. */
export const ROUND = 94;
/** An address with a whole key in it. The key is made up, and the page shows only its start: no page of ours holds one that is whole. */
export const HOOK = (key: string) => ({ app: "Tz5rVb2LkQ9sWc3n", url: `https://game.example/hook?key=${key}`, events: ["period.closed"] });
export const SHORT = "sr_sk_a-made-up-key…";

/* The tools of the MCP server, and what none of them does. */
export const LOOKS = ["guide", "get_status", "get_studio", "get_limits", "get_setup", "get_profile", "read_board", "get_stats", "list_events", "list_news", "push_stats", "rooms"];
export const MAKES = ["create_app", "create_test_app", "save_boards", "save_setup", "simulate", "count_segments", "save_profile", "save_webhook", "save_news", "add_key", "rotate_key", "revoke_key", "add_public_key", "change_public_key", "revoke_public_key", "signing_keys", "use_webhook", "make_link", "gift_codes", "tournaments", "close_room", "crashes", "play", "move_clock", "try_check"];
/** Those that need "Manage everything". */
export const MANAGES = ["save_studio", "save_app", "set_counter", "delete_news"];
export const NOBODY = ["Send a score", "Delete a player", "Delete an app or a board", "Import old scores", "Write to one player", "Approve a player's level", "Invite or remove a teammate", "Hand over or delete the studio"];

/** What save_news answers to an agent that may manage everything, before its person said yes. */
export const NEWS = { title: "Winter event", text: "Two weeks of snow levels." };
export const ASKED = (ends: string) =>
  `“${NEWS.title}” goes into the game for all players, from now until ${ends}. It does not ring on devices. You can end it, but nobody can take back what players read, heard or took.`;

/** What read_board answers after the first round. The handle is another one each time. */
export const READ = { board: "fastest", period: "2026-12-23", players: 1, list: [{ place: 1, score: ROUND, tiebreak: 0, handle: "XXGu6xg4KS-W" }] };
/** The lines of the example under Changes, the newest first, as the app of a copy writes them. */
export const TRAIL = [
  { app: "Puzzle (test)", words: "Added a secret key." },
  { app: "Puzzle (test)", words: "Made the test app." },
  { app: "Puzzle", words: "Made the streak `puzzle-days`." },
  { app: "Puzzle", words: "Made the board `fastest`." },
];
