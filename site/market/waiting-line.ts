import { LADDER, MATCHMAKING } from "../../worker/numbers";

/* The waiting players in the opening of /matchmaking, and the two ratings further down. test/market-matchmaking.test.ts plays each search and each match with the real rules. */

export const LANGUAGES = { en: "English", de: "German" };
export type Language = keyof typeof LANGUAGES;

/** The ratings that the visitor can have. All are whole steps, so each match comes on a whole second. */
export const RANGE = { least: 400, most: 1900, step: 20 };
/** Who waits, and for how many seconds before the visitor came. */
export const OTHERS: { rating: number; language: Language; since: number }[] = [
  { rating: 500, language: "de", since: 11 },
  { rating: 740, language: "en", since: 9 },
  { rating: 980, language: "de", since: 3 },
  { rating: 1220, language: "en", since: 4 },
  { rating: 1480, language: "de", since: 7 },
  { rating: 1720, language: "en", since: 6 },
];
export type Mine = { rating: number; language: Language };
export const BEGIN: Mine = { rating: 1000, language: "en" };

/** After how many seconds the visitor is matched, and with whom: the closest one of their language. */
export function matchOf({ rating, language }: Mine) {
  const far = (one: Mine) => Math.abs(one.rating - rating);
  const other = OTHERS.filter((one) => one.language === language).reduce((best, one) => (far(one) < far(best) ? one : best));
  return { after: Math.max(0, (far(other) - MATCHMAKING.near) / MATCHMAKING.wider), rating: other.rating };
}
export type Found = ReturnType<typeof matchOf>;

/** How far apart two ratings can be once both have waited this long. */
export const reachOf = (seconds: number) => MATCHMAKING.near + MATCHMAKING.wider * seconds;
export const inSeconds = (n: number) => `${n} ${n === 1 ? "second" : "seconds"}`;

export function saysOf({ rating, language }: Mine, found: Found) {
  const far = Math.abs(found.rating - rating);
  const closer = OTHERS.find((one) => one.language !== language && Math.abs(one.rating - rating) < far);
  return {
    big: found.after ? `Matched after ${inSeconds(found.after)}` : "Matched right away",
    small: `You have ${rating} points, and they have ${found.rating}.${closer ? ` The player with ${closer.rating} was closer, but picked ${LANGUAGES[closer.language]}.` : ""}`,
  };
}
/** While the search goes on. */
export const searching = ({ rating, language }: Mine, seconds: number) => ({
  big: `Searching for ${inSeconds(seconds)}`,
  small: `Anyone who picked ${LANGUAGES[language]} and has ${rating - reachOf(seconds)} to ${rating + reachOf(seconds)} points fits.`,
});

/** One match of two who have some matches behind them. `came`: 1 for a win, 0.5 for a draw and 0 for a loss, for the visitor. */
export type Match = { you: number; them: number; came: number };
export const PLAYED: Match = { you: 1000, them: 1200, came: 1 };
const expected = (one: number, other: number) => 1 / (1 + 10 ** ((other - one) / 400));
const move = (one: number, other: number, came: number) => Math.max(LADDER.floor, one + Math.round(LADDER.slow * (came - expected(one, other)))) - one;
export const movesOf = ({ you, them, came }: Match) => ({ you: move(you, them, came), them: move(them, you, 1 - came) });

export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
export function ratedOf(match: Match) {
  const moves = movesOf(match);
  return {
    odds: `By the formula, you'd win about ${Math.round(100 * expected(match.you, match.them))} of 100 matches against them, if none were draws.`,
    you: { change: signed(moves.you), line: `${match.you} becomes ${match.you + moves.you}` },
    them: { change: signed(moves.them), line: `${match.them} becomes ${match.them + moves.them}` },
  };
}

/** What a new period of the board does to a rating. */
export const SEASON = { before: 1400, after: 1200 };
