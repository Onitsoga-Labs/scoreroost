/*
 * The Friday Cup of /tournaments: seven players in a bracket, and one match of it that a visitor can change.
 * The page, its script and test/market-tournaments.test.ts use the same lines. The rules are those of `stepRound` in worker/app-object/tournament.ts, and the test plays every choice there.
 * Values that matter stand between ** marks: `Marked` in frame.tsx.
 */

/** The players by their seed. The visitor is number 5. */
export const PLAYERS: Record<number, string> = { 1: "Harrier", 2: "Swallow", 3: "Parrot", 4: "Bunting", 5: "You", 6: "Godwit", 7: "Ibis" };
export const ME = 5;
type How = "bye" | "no_show" | "played" | "time";
/** Every match with its two seeds, the games they won and who goes on. */
export const MATCHES: { match: string; a: number; b: number | null; wins: [number, number]; goes: number; how: How }[] = [
  { match: "1-1", a: 1, b: null, wins: [0, 0], goes: 1, how: "bye" },
  { match: "1-2", a: 4, b: 5, wins: [0, 2], goes: 5, how: "played" },
  { match: "1-3", a: 2, b: 7, wins: [0, 0], goes: 2, how: "no_show" },
  { match: "1-4", a: 3, b: 6, wins: [1, 2], goes: 6, how: "played" },
  { match: "2-1", a: 1, b: 5, wins: [1, 2], goes: 5, how: "played" },
  { match: "2-2", a: 2, b: 6, wins: [2, 0], goes: 2, how: "played" },
  { match: "3-1", a: 5, b: 2, wins: [2, 1], goes: 5, how: "played" },
];
/** When each round starts, and the end. */
export const TIMES = ["18:00", "18:32", "19:04", "19:36"];

export const SETUP = `{
  "tournaments": [{
    "key": "friday-cup", "title": "Friday Cup",
    **"kind": "knockout"**, "best_of": 3,
    "starts": "2027-01-08T18:00:00Z", **"repeats": "week"**,
    "sign_up_minutes": 1440, "from": "signed_in",
    "least": 4, "most": 64, "seed_by": "balance.xp",
    "ready_minutes": 5, "round_minutes": 30, "break_minutes": 2,
    "fee": { "currency": "coins", "amount": 50 },
    "prizes": [
      { "to": 1, "gives": [{ "currency": "coins", "amount": 1000 }, { "goal": "champion" }] },
      { "to": 4, "gives": [{ "currency": "coins", "amount": 200 }] }
    ],
    "public": true
  }]
}`;

/* ---- One match, 1-2 of the bracket, for the visitor to change. ---- */

export const HERE = { both: "Both players", you: "Only you", them: "Only them", nobody: "Nobody" } as const;
/** Games won, the visitor's first. */
export const GAMES = [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]] as const;
export const SEEDS = [4, 5] as const;
export type Choice = { here: keyof typeof HERE; games: number; seed: (typeof SEEDS)[number] };
export const BEGIN: Choice = { here: "you", games: 0, seed: 5 };

const THEM = PLAYERS[4]!;
export type Ending = { time: string; goes: "you" | "them" | null; how: How; big: string; small: string };
/** When the match ends, who goes on, and why. */
export function endOf({ here, games, seed }: Choice): Ending {
  const says = (time: string, goes: Ending["goes"], how: How, small: string): Ending => ({ time, goes, how, big: goes === "you" ? "You go through" : goes ? "You're out" : "Nobody goes through", small });
  if (here === "you") return says("18:05", "you", "no_show", `${THEM} didn't check in within 5 minutes.`);
  if (here === "them") return says("18:05", "them", "no_show", "You didn't check in within 5 minutes.");
  if (here === "nobody") return says("18:05", null, "no_show", "Neither of you checked in, so the next opponent gets a free win.");
  const [mine, theirs] = GAMES[games]!;
  if (mine === 2) return says("18:12", "you", "played", "Your server sent your second win at 18:12, and that decides a best of 3.");
  if (mine > theirs) return says("18:30", "you", "time", "Time ran out, and you've won more games.");
  if (mine < theirs) return says("18:30", "them", "time", `Time ran out, and ${THEM} has won more games.`);
  const better = seed === 4;
  return says("18:30", better ? "you" : "them", "time", `Time ran out on a tie, so the better seed goes through. That's ${better ? "you" : THEM}.`);
}
/** The better seed is `a` and stands on the upper wire. */
export const sidesOf = ({ seed }: Choice) => (seed === 4 ? (["you", "them"] as const) : (["them", "you"] as const));
/** The games as the match has them, `a` first. Without both players no game is played. */
export function winsOf(choice: Choice): [number, number] {
  const [mine, theirs] = choice.here === "both" ? GAMES[choice.games]! : [0, 0];
  return choice.seed === 4 ? [mine, theirs] : [theirs, mine];
}

export const HANDLES = { you: "K7hWn4pYs3Jd", them: "Vt6mQ2xLk9Rb" };
export const labelOf = (who: "you" | "them") => (who === "you" ? "You" : THEM);
/** The match as a game reads it. */
export function codeOf(choice: Choice) {
  const [a, b] = sidesOf(choice);
  const { goes, how } = endOf(choice);
  const side = (who: "you" | "them", seed: number) => `{ "handle": "${HANDLES[who]}", "label": "${labelOf(who)}", "seed": ${seed} }`;
  return `{
  "match": "1-2", "round": 1,
  "a": ${side(a, 4)},
  "b": ${side(b, 5)},
  **"wins": [${winsOf(choice).join(", ")}]**, **"winner": "${goes ? (goes === a ? "a" : "b") : "nobody"}"**, **"how": "${how}"**,
  "starts_at": "2027-01-08T18:00:00.000Z",
  "ends_at": "2027-01-08T18:30:00.000Z"
}`;
}
