import type { z } from "zod";
import { INVITE_LINKS } from "../../worker/numbers";
import type { setup } from "../../worker/schemas";

/*
 * Who counts as a new player on /invites, and the setups that the page shows. The rules are those of `useLink` and `confirmReferral` in worker/app-object/links.ts.
 * test/market-invites.test.ts sends every order of the four people to the engine.
 */

type Setup = z.input<typeof setup>;

/** New players that count for one inviter, and coins for each. */
export const MOST = 2;
export const COINS = 50;

const HOUR = 60;
/** Four people who typed the code, with the minutes between their first play and the code. */
export const PEOPLE = [
  { id: "a", name: "Installed just now", says: "First played five minutes before typing the code", minutes: 5 },
  { id: "b", name: "Installed this morning", says: "First played nine hours before typing the code", minutes: 9 * HOUR },
  { id: "c", name: "Playing since March", says: "Already played when your link arrived", minutes: 280 * 24 * HOUR },
  { id: "d", name: "Installed at lunch", says: "First played two hours before typing the code", minutes: 2 * HOUR },
] as const;
export type Person = (typeof PEOPLE)[number];

/** Who counted, in order. Nobody had when the four typed the code, so each one who was new can still be confirmed. */
export const BEGIN: string[] = ["a"];
export const isNew = ({ minutes }: Pick<Person, "minutes">) => minutes < INVITE_LINKS.new_hours * HOUR;
export type Result = "old" | "twice" | "full" | "counted";
/** What the action does that the server sends for this person. */
export function press(done: string[], person: Person): Result {
  if (!isNew(person)) return "old";
  if (done.includes(person.id)) return "twice";
  return done.length >= MOST ? "full" : "counted";
}

const WHY: Record<Result, string> = {
  counted: "This player can't count a second time.",
  twice: "This player already counted, so sending it again changes nothing.",
  old: `Only someone who first played less than ${INVITE_LINKS.new_hours} hours before the code can count. They still got the link's data.`,
  full: `This player is new, but the setup on this page lets ${MOST} friends count for each player who invites.`,
};
/** `done` is who counted by now. */
export const saysOf = (done: string[], last?: Result) => ({
  big: `${done.length} of ${MOST} counted`,
  small: `You have ${done.length * COINS} coins.${last ? ` ${WHY[last]}` : ""}`,
});

/** The line under each person. */
export type State = "waiting" | "counted" | "old" | "full";
export const stateOf = (done: string[], person: Person, last?: Result): State => (!isNew(person) ? "old" : done.includes(person.id) ? "counted" : last === "full" ? "full" : "waiting");

/* Where the eggs stand: the visitor and those who counted, in percent of the upper wire, and everybody else in pixels from the left end of their own piece. */
export const YOU = 8;
export const SPOTS = [42, 74];
export const IN = 28;
export const HIGH = { you: 44, them: 34 };

/* ---- What the page shows as code ---- */

export const LINKS = {
  invite_links: {
    days: 14,
    open: "nightjar://join/{code}",
    web: "https://play.example.com/?invite={code}",
    referral: { on: "tutorial_done", counts_as: "friend_joined", most: MOST },
  },
  currencies: [
    {
      key: "coins",
      title: "Coins",
      earn: [
        { on: "friend_joined", each: COINS },
        { on: "friend_welcome", each: COINS },
      ],
    },
  ],
} satisfies Setup;

export const INVITED = { friends: "codes", invites: { minutes: 10 } } satisfies Setup;

export const GROUPED = {
  groups: [
    { key: "city", title: "City", from: "player", values: ["porto", "braga", "faro"], least: 10, open: true },
    { key: "class", title: "Class", from: "server", least: 5 },
  ],
} satisfies Setup;
/** Players of each city with a score this week. The visitor is in the first one. */
export const CITIES = [
  { name: "Porto", value: "porto", players: 14, place: 3 },
  { name: "Braga", value: "braga", players: 11, place: null },
  { name: "Faro", value: "faro", players: 6, place: null },
];

export const CARD = {
  friends: "open",
  player_cards: { level: "xp", goals: ["first-win", "night-shift"], numbers: ["streak.daily", "counter.wins"] },
  recent_players: true,
} satisfies Setup;
/** One player's card. */
export const SHOWN = { level: 7, goals: [["First win", "sword"], ["Night shift", "moon-stars"]], days: 12, wins: 48 } as const;
