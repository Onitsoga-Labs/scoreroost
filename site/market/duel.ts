/* The round in the opening of /multiplayer, and the players who wait further down. test/market-multiplayer.test.ts plays both with the real rules. */

export const PICKS = [1, 2, 3, 4, 5];
/** What Robin picks, one round after the other, and then from the start. */
export const ROBIN = [4, 2, 5, 1, 3];

/** One round in which both move at once. Robin has always picked already. */
export type Round = { you: number | null; robin: number };
export const BEGIN: Round = { you: null, robin: ROBIN[0]! };
export type Who = keyof Round;
/** Which picks each screen has. */
export const screensOf = ({ you, robin }: Round): Record<Who, Record<Who, number | null>> => ({ you: { you, robin: you === null ? null : robin }, robin: { you, robin } });

const lineOf = (who: Who, pick: number | null) => `${who === "you" ? "You" : "Robin"}: ${pick ?? (who === "you" ? "still picking" : "picked, number hidden")}`;
export function saysOf(round: Round) {
  const { you, robin } = round;
  const screens = screensOf(round);
  const lines = (of: Who) => ({ you: lineOf("you", screens[of].you), robin: lineOf("robin", screens[of].robin) });
  return {
    ...(you === null
      ? { big: "Robin has picked a number", small: "Your screen doesn't show which one until you've picked too." }
      : { big: you === robin ? `You both picked ${you}` : `You picked ${you}, Robin picked ${robin}`, small: "Both screens got both numbers at the same time." }),
    lines: { you: lines("you"), robin: lines("robin") },
  };
}

/** Who waits for a match, and for how many seconds before the visitor came. The visitor has `since` 0. */
export const WAITING = [
  { rating: 700, language: "EN", since: 9 },
  { rating: 1000, language: "EN", since: 0, you: true },
  { rating: 1160, language: "DE", since: 6 },
  { rating: 1280, language: "EN", since: 4 },
  { rating: 1700, language: "DE", since: 3 },
];
/** How many seconds after the visitor came they are matched, and with whom. */
export const MATCHED = { after: 9, rating: 1280 };
