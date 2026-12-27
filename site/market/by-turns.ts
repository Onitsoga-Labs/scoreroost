/* The match in the opening of /turn-based-games: three in a row against Mia, a day or 30 seconds a turn. test/market-turn-based-games.test.ts plays it with the real referee. */

export type Who = "you" | "mia";
export type Pace = "days" | "live";
export const NAME: Record<Who, string> = { you: "You", mia: "Mia" };
export const PLACES = ["top left", "top", "top right", "left", "middle", "right", "bottom left", "bottom", "bottom right"];
/** The title of the game, and what its message says. The sample on the page has both. */
export const GAME = "Three in a row";
export const RINGS = `Your turn in ${GAME}`;

const [HOUR, DAY] = [3600, 86_400];
/** In seconds. `turn`: the clock of a turn. `you`, `mia`: how long each of them takes to move. `from`: when Mia made her first move, counted from Monday 00:00. */
export const PACES = {
  days: { turn: DAY, you: 8 * HOUR + 50 * 60, mia: 15 * HOUR + 10 * 60, from: DAY + 10 * HOUR + 20 * 60 },
  live: { turn: 30, you: 6, mia: 9, from: DAY + 19 * HOUR + 15 },
};

export type Match = {
  pace: Pace;
  board: (Who | null)[];
  last: { who: Who; cell: number } | null; // Null after a missed turn.
  turn: Who | null;
  now: number;
  ends: number | null; // The clock of this turn.
  missed: number; // By you, in a row. Mia never misses one.
  end: { won: Who | null; row: number[] } | null; // No row and a winner: the other one ran out of time.
};
/** Each has moved once, and it's your turn. */
export const FIRST = { you: 4, mia: 1 };
export const begin = (pace: Pace): Match => ({
  pace, board: PLACES.map((_, cell) => (cell === FIRST.you ? "you" : cell === FIRST.mia ? "mia" : null)), last: { who: "mia", cell: FIRST.mia },
  turn: "you", now: PACES[pace].from, ends: PACES[pace].from + PACES[pace].turn, missed: 0, end: null,
});

const ROWS = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const other = (who: Who): Who => (who === "you" ? "mia" : "you");
const pass = (match: Match, to: Who): Match => ({ ...match, turn: to, ends: match.now + PACES[match.pace].turn });
const over = (match: Match, won: Who | null, row: number[] = []): Match => ({ ...match, turn: null, ends: null, end: { won, row } });

/** Whoever has the turn moves. */
export function move(before: Match, cell: number): Match {
  const who = before.turn!;
  const board = before.board.with(cell, who);
  const match: Match = { ...before, board, last: { who, cell }, now: before.now + PACES[before.pace][who], missed: who === "you" ? 0 : before.missed };
  const row = ROWS.find((one) => one.every((at) => board[at] === who));
  if (row) return over(match, who, row);
  return board.includes(null) ? pass(match, other(who)) : over(match, null);
}
/** You let the clock run out. `most`: how many in a row put a player out. */
export function miss(before: Match, most: number): Match {
  const match: Match = { ...before, now: before.ends!, last: null, missed: before.missed + 1 };
  return match.missed < most ? pass(match, "mia") : over(match, "mia");
}
/** Mia takes a row, then stops yours, then takes the first of these that is free. So you can beat her. */
const LIKES = [8, 0, 6, 2, 7, 3, 5, 1, 4];
export function pick({ board }: Match): number {
  const third = (who: Who) => ROWS.map((row) => (row.filter((at) => board[at] === who).length === 2 ? row.find((at) => board[at] === null) : undefined)).find((at) => at !== undefined);
  return third("mia") ?? third("you") ?? LIKES.find((at) => board[at] === null)!;
}

const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (at: number) => ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][Math.floor(at / DAY) % 7]!;
const timeOf = (at: number, pace: Pace) => `${two(Math.floor((at % DAY) / HOUR))}:${two(Math.floor((at % HOUR) / 60))}${pace === "live" ? `:${two(at % 60)}` : ""}`;
export const clockOf = ({ now, pace }: Match) => `${dayOf(now)}, ${timeOf(now, pace)}`;
const untilOf = ({ ends, pace }: Match) => (pace === "live" ? timeOf(ends!, pace) : `${dayOf(ends!)} at ${timeOf(ends!, pace)}`);

export function saysOf(match: Match, most: number): { big: string; small: string } {
  const { turn, end, missed } = match;
  if (end) {
    if (end.row.length) return { big: end.won === "you" ? "You win" : "Mia wins", small: "Three in a row. It counts once both games have sent this result." };
    if (!end.won) return { big: "It's a draw", small: "The board is full. It counts once both games have sent this result." };
    return { big: "You're out, and Mia wins", small: most === 1 ? "Your time ran out." : `Your time ran out ${most} times in a row.` };
  }
  if (turn === "mia") return { big: "Mia's turn", small: `${missed ? `You've missed ${missed} of ${most} turns. ` : ""}Mia has until ${untilOf(match)}.` };
  return { big: "Your turn", small: `You have until ${untilOf(match)}.${missed ? ` You've missed ${missed} of ${most} turns.` : ""}` };
}
/** What each phone shows. `rings`: a push. The last move passes the turn on too, so the other one is called to a match that is over, and their game confirms the result. */
export function phoneOf({ pace, turn, end, last }: Match, who: Who): { rings: boolean; says: string } {
  if (pace === "live") return { rings: false, says: end ? "The game is open" : "The game is open, so there's no push" };
  if (end && last?.who !== other(who)) return { rings: false, says: "The result shows in the game" };
  return end || turn === who ? { rings: true, says: RINGS } : { rings: false, says: "The game is closed" };
}
/** The board in words, and the whole for a screen reader. */
export const boardOf = ({ board }: Match) => (["you", "mia"] as const).map((who) => `${NAME[who]}: ${board.flatMap((one, at) => (one === who ? [PLACES[at]] : [])).join(", ")}.`).join(" ");
export function heardOf(match: Match, most: number) {
  const { big, small } = saysOf(match, most);
  return `${clockOf(match)}. ${match.last ? `${NAME[match.last.who]} moved: ${PLACES[match.last.cell]}. ` : ""}${big}. ${small}`;
}
