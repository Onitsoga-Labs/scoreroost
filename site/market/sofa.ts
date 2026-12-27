/*
 * The evening in the opening of /party-games: five players in one room, each on their own phone, and three questions that all answer at once.
 * The rules are those of worker/live-room/referee.ts for `moves: "together"`. test/market-party-games.test.ts plays the same evening there.
 */

export const SEATS = ["You", "Mo", "Kit", "Ada", "Robin"];
export const YOU = 0;
/** The room starts once everyone who is there is ready, and at least so many are. */
export const LEAST = 3;
/** `friends`: what the other four pick. */
export const QUESTIONS = [
  { ask: "Pick a pizza topping", picks: ["Mushrooms", "Olives", "Pineapple"], friends: [1, 2, 1, 0] },
  { ask: "It's raining. What now?", picks: ["Board game", "Nap", "Movie"], friends: [0, 1, 2, 2] },
  { ask: "Pick a superpower", picks: ["Flying", "Invisible", "No alarms"], friends: [2, 0, 1, 2] },
];
/** Who answers after whom. The last one always waits for the visitor. */
export const ORDER = [2, 4, 1, 3];

type Seat = { here: boolean; ready: boolean; pick: number | null };
export type Party = { phase: "open" | "running" | "shown"; round: number; seats: Seat[] };
export type Happening = { join: number } | { ready: number } | { pick: number; seat: number } | { next: true };

/** Mo and Kit typed the code already. */
export const BEGIN: Party = { phase: "open", round: 1, seats: SEATS.map((_, i) => ({ here: i < 3, ready: i === 1 || i === 2, pick: null })) };
/** What happens after the visitor sends the code to the other two. */
export const ARRIVE: Happening[] = [{ join: 3 }, { join: 4 }, { ready: 3 }, { ready: 4 }];

const inIt = ({ seats }: Party) => seats.filter(({ here }) => here);
export function step(party: Party, happening: Happening): Party {
  const change = (seat: number, more: Partial<Seat>): Party => ({ ...party, seats: party.seats.map((one, i) => (i === seat ? { ...one, ...more } : one)) });
  if ("next" in happening) return { phase: "running", round: party.round + 1, seats: party.seats.map((one) => ({ ...one, pick: null })) };
  if ("join" in happening) return change(happening.join, { here: true });
  if ("ready" in happening) {
    const after = change(happening.ready, { ready: true });
    return inIt(after).length >= LEAST && inIt(after).every(({ ready }) => ready) ? { ...after, phase: "running" } : after;
  }
  const after = change(happening.seat, { pick: happening.pick });
  return inIt(after).every(({ pick }) => pick !== null) ? { ...after, phase: "shown" } : after;
}

/** Which picks the visitor's phone has. */
export const seenBy = ({ phase, seats }: Party, me = YOU) => seats.map(({ pick }, i) => (i === me || phase === "shown" ? pick : null));

const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
export const stateOf = ({ phase }: Party, { here, ready, pick }: Seat) => (!here ? "Free seat" : phase === "open" ? (ready ? "Ready" : "Joined") : pick === null ? "Thinking" : "Picked");

/** The words beside the evening. `button`: what the visitor can do now, besides a pick. */
export function saysOf(party: Party): { big: string; small: string; ask: string; button: string | null } {
  const { phase, round, seats } = party;
  const { ask, picks } = QUESTIONS[round - 1]!;
  const who = (is: (seat: Seat, i: number) => boolean) => SEATS.filter((_, i) => is(seats[i]!, i));
  if (phase === "open") {
    const base = { ask: "The first question opens when everyone's ready" };
    if (seats.some(({ here }) => !here)) return { ...base, big: `${inIt(party).length} of ${SEATS.length} are here`, small: `${list(who(({ here }) => !here))} still need${who(({ here }) => !here).length > 1 ? "" : "s"} the code.`, button: "Send them the code" };
    const late = who(({ ready }, i) => !ready && i !== YOU);
    return late.length ? { ...base, big: "Everyone's here", small: `${list(late)} still ${late.length > 1 ? "have" : "has"} to press ready.`, button: "Send them the code" } : { ...base, big: "They're all waiting for you", small: "Press ready, and the round starts on all five phones.", button: "I'm ready" };
  }
  const asked = { ask: `Question ${round}: ${ask}` };
  if (phase === "shown") {
    const groups = picks.flatMap((pick, i) => {
      const names = who((seat) => seat.pick === i);
      return names.length ? [`${pick}: ${list(names)}.`] : [];
    });
    return { ...asked, big: "All five picks opened together", small: groups.join(" "), button: round < QUESTIONS.length ? "Next question" : "Start over" };
  }
  const missing = who(({ pick }, i) => pick === null && i !== YOU);
  if (seats[YOU]!.pick === null) return { ...asked, big: "Pick one", small: "Nobody sees your pick until all five are in.", button: null };
  return { ...asked, big: "Your pick is in, and it's still secret", small: `Waiting for ${list(missing)}.`, button: null };
}
