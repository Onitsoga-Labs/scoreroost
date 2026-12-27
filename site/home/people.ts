import { birdName } from "../../worker/bird-name";
import { standing } from "../../worker/frame";
import { BOARDS, after, nth, placeOf } from "../demo";

/* The made-up players with their names, and the list that one read gives. */

const handle = (i: number) => Math.floor(((i + 3) * 7919 * 104729) % 2176782336).toString(36).padStart(6, "k");
/** The name of a made-up player, as the embed and the score card name one. The scores are in order, so the same player leads on each board. */
export const nameOf = (i: number) => birdName(handle(i));

/** Everybody on Today, the visitor too, from the first place to the last. */
export function ranked(sent: number[]) {
  const [board] = BOARDS;
  const { score } = after(board, sent);
  return [...board.others.map((score, i) => ({ who: nameOf(i), score, me: false })), { who: "You", score, me: true }]
    .sort((a, b) => b.score - a.score || Number(a.me) - Number(b.me))
    .map((one) => ({ ...one, place: placeOf(board.others, one.score) + Number(score > one.score) }));
}
/** Today's board as one read gives it to the visitor: the top three, and two players on each side. `gap` is how many lines stand before the hole in the list, or 0. */
export function near(sent: number[]) {
  const [board] = BOARDS;
  const { score, place, of } = after(board, sent);
  const all = ranked(sent);
  const mine = all.findIndex(({ me }) => me);
  const list = all.filter((_, i) => i < 3 || Math.abs(i - mine) < 3);
  const better = Math.floor((100 * board.others.filter((other) => other < score).length) / of);
  return { list, gap: mine > 5 ? 3 : 0, place: nth(place), of: `of ${of}`, says: `Better than ${better}% of players today` };
}

/**
 * Today's board as a frame with 5 rows shows it: `pick` of worker/frame.ts and `table` of worker/embed.ts. For a signed-in visitor further down, the first line and four around
 * them, with a hole before line `cut`. To everybody else the visitor is a player with a name.
 */
export function embedded(sent: number[], signedIn: boolean) {
  const all = ranked(sent).map((one) => ({ ...one, who: one.me ? nameOf(100) : one.who, me: one.me && signedIn }));
  const mine = all.findIndex(({ me }) => me);
  const cut = mine < 5 ? 5 : 1;
  const list = cut === 5 ? all.slice(0, 5) : [all[0]!, ...all.slice(Math.min(mine - 2, all.length - 4)).slice(0, 4)];
  const [high, low] = [list[0]!.score, list[4]!.score];
  const looks = list.map(({ place }, i) => (i < cut ? standing(all.map((one) => one.place), place) : ""));
  return {
    cut,
    list: list.map((one, i) => ({ ...one, large: !!looks[i] || one.me, look: [one.me && "me", looks[i]].filter(Boolean).join(" "), at: `${(3 + 94 * (high === low ? 1 : (one.score - low) / (high - low))).toFixed(1)}%` })),
  };
}
