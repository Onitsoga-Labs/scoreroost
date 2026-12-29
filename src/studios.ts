import { many } from "../worker/app-object/format";
import type { Account, AppLine, WorkspaceLine } from "../worker/contract";
import { endOf, fetchUntil, isOver } from "../worker/last-day";
import { OWN } from "../worker/looks";
import { NO_OWNER_DAYS } from "../worker/plan-words";

/* What the pages work out about a person's studios. No looks and no reads, so that a test reads it too. */

/* ---- Logos ---- */

/** What each one shows, for somebody who cannot see it. */
export const OWN_NAMES = ["Feather", "Moon and stars", "Leaf", "Acorn", "Mountains", "Campfire", "Planet", "Fish", "Butterfly", "Lotus flower", "Paw print", "Lightning"];
/** Tokens of style.css. `shell-lit` has more than 6:1 on each. */
export const GROUNDS = ["low", "ember", "night", "moss"];

/** A studio or an app. A test app has the face of its live app. */
export type Faced = { id: string; name: string; logo: string | null; test_of?: string | { id: string } };
export type Face = { picture: string } | { drawing: string; ground: string } | { letter: string; ground: string };

/** What a logo shows: the picture, one of our drawings, or the first letter on a ground that the id picks. */
export function faceOf({ id, name, logo, test_of }: Faced): Face {
  const own = /^own:(\d+)$/.exec(logo ?? "")?.[1];
  const drawn = (n: number) => ({ drawing: OWN[n]!, ground: GROUNDS[n % GROUNDS.length]! });
  if (own && OWN[Number(own)]) return drawn(Number(own));
  if (logo?.startsWith("/picture/")) return { picture: logo };
  const first = /[\p{L}\p{N}]\p{M}*/u.exec(name)?.[0];
  if (!first) return drawn(0);
  const large = first.toUpperCase();
  const from = (typeof test_of === "object" ? test_of.id : test_of) ?? id;
  const sum = [...from].reduce((all, sign) => all + sign.charCodeAt(0), 0);
  return { letter: large.length === first.length ? large : first, ground: GROUNDS[sum % GROUNDS.length]! }; // "ß" would become two letters.
}

/* ---- Where the person is ---- */

export const atStudio = (id: string) => `/app/s/${id}`;
export const NEW_STUDIO = atStudio("+new"); // No id begins with a plus.

/** The studio of the address, by its id or by the open app. Nothing on a page that belongs to no studio. */
export const studioAt = (studios: WorkspaceLine[], apps: AppLine[], { studio, app }: { studio?: string; app?: string }) => {
  const id = studio ?? apps.find((one) => one.id === app)?.workspace;
  return studios.find((one) => one.id === id);
};
/** Where somebody goes who is out of a studio. The list of studios may still have it, and /app would lead back into it. */
export const afterStudio = (studios: WorkspaceLine[], gone: string) => {
  const left = studios.filter(({ id }) => id !== gone);
  return !left.length ? NEW_STUDIO : left.length === 1 ? atStudio(left[0]!.id) : "/app";
};

/** After how many milliseconds the list of apps is read again. A read asks every app in it, so a long list is read less often: 20 apps a minute at most. */
export const listEvery = (apps: number) => Math.max(1, Math.ceil(apps / 20)) * 60_000;

/** The apps of a studio and their events of today. A test app does not count. */
export function sumOf(apps: AppLine[], studio: string) {
  const live = apps.filter(({ workspace, test }) => workspace === studio && !test);
  return { apps: live.length, events: live.reduce((sum, { events }) => sum + events, 0) };
}

/** What the deletion of the account does to one studio of the person. */
export function afterAccount({ then }: Account["studios"][number]) {
  if (!then) return "Goes on without you.";
  if (then.stays) return `Stays ${NO_OWNER_DAYS} days for its admins. Then we delete it, unless one of them becomes its owner.`;
  const others = then.people - 1;
  return `Goes with your account: ${then.apps ? many(then.apps, "app") : "no apps"}.${others > 0 ? ` ${many(others, "other person loses", "other people lose")} it too.` : ""}`;
}
/** What the deletion of a studio takes away. We know the players only from the best month of each app. */
export const goesWith = ({ apps, players, people }: { apps: number; players: number; people: number }) => [
  ...(apps > 0 ? [`${many(apps, "app")}, with boards, keys and scores`] : []),
  ...(players > 0 ? [`At least ${many(players, "player")}`] : []),
  ...(people > 1 ? [`The access of ${many(people - 1, "other person", "other people")}`] : []),
];

/* ---- What must be seen ---- */

/** A day in UTC, as our mails write it. */
export const dayOf = (time: number, year?: boolean) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC", ...(year && { year: "numeric" }) });

/** An offer that waits for this person to become the owner. */
export const offeredTo = ({ role, offer }: WorkspaceLine) => (role === "owner" ? null : offer);
/** The day on which a studio goes, while it is ahead. After it, a game that is still played keeps the studio open, and a person at our side decides. */
const deletedOn = ({ state_until }: WorkspaceLine, now: number) => (state_until !== null && state_until > now ? dayOf(state_until) : null);

/** The few words beside the name of a studio in a list, when there is something to say. */
export function notesOf(studio: WorkspaceLine) {
  const { frozen, owned, state, role, offer } = studio;
  return [
    role !== "owner" && role,
    frozen ? "stopped" : !owned ? "no owner" : state === "closing" && "closing",
    offeredTo(studio) ? "an offer for you" : role === "owner" && offer?.desk && "an offer waits",
  ].filter((one): one is string => !!one);
}

/** What every page says when the service has a last day. */
export function endingOf(day: string | undefined, now: number): { is: "bad" | "warn"; says: string } | null {
  if (endOf(day) === null) return null;
  const [last, until] = [dayOf(Date.parse(day!), true), dayOf(fetchUntil(day!), true)];
  return isOver(day, now)
    ? { is: "bad", says: `ScoreRoost has ended. Its last day was ${last}, and the games are off. ${now < fetchUntil(day!) + 86_400_000 ? `You can download everything until ${until}.` : "Download everything now. We can delete it on any day."}` }
    : { is: "warn", says: `ScoreRoost ends. The last day is ${last}, until midnight UTC. Your games run until then. You can download everything until ${until}.` };
}

/** `take` a studio without an owner, `accept` or `decline` an offer, `stop` one of our desk. */
export type Act = "take" | "accept" | "decline" | "stop";
export type Strip = { why: "stopped" | "no_owner" | "offer" | "desk_offer"; is: "bad" | "warn" | "wait"; says: string; acts: Act[] };

/** The one thing that the strip of a studio says, the most urgent first. */
export function stripOf(studio: WorkspaceLine, now: number): Strip | null {
  const { frozen, owned, role, offer } = studio;
  if (frozen) return { why: "stopped", is: "bad", says: "We stopped this studio. Its games are off.", acts: [] };
  const end = deletedOn(studio, now);
  if (!owned) return { why: "no_owner", is: "warn", says: `This studio has no owner. ${end ? `We delete it on ${end}. Its games run until then.` : "We look at it, and its games go on."}`, acts: role === "admin" ? ["take"] : [] };
  const waits = offerIn(studio, now);
  return waits && { why: offer!.desk && role === "owner" ? "desk_offer" : "offer", is: "wait", ...waits };
}
/** The owner knows an offer of their own, and finds it in the settings. */
function offerIn({ role, offer }: WorkspaceLine, now: number): Pick<Strip, "says" | "acts"> | null {
  if (!offer || offer.until <= now) return null;
  const early = offer.from > now;
  const until = dayOf(offer.until);
  if (role === "owner")
    return offer.desk ? { says: `We offered this studio to one of its admins. ${early ? `From ${dayOf(offer.from)} they can say yes.` : `They can say yes until ${until}.`}`, acts: ["stop"] } : null;
  return early
    ? { says: `We offer you this studio. You can become its owner from ${dayOf(offer.from)} until ${until}.`, acts: ["decline"] }
    : { says: `You can become the owner of this studio. Answer until ${until}.`, acts: ["accept", "decline"] };
}
