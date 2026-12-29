import { listed } from "./app-object/format";
import { FEATURES, type Feature, type Read, lineOf, onIn } from "./consent";

/**
 * What an app cannot have while its profile says that it is made for children. The list is worker/consent.ts: each line with `children` is on it, and the refusal and the texts go by it.
 * The gate of what a setup turns on is in `saveSetup`, `saveBoards` and `saveProfile` of worker/app-object.ts. What has no setting is refused where it is called:
 * sign-in in worker/calls/sign-in.ts, and opens from a game in worker/public.ts, which are not counted. The platform of a player is left out in worker/v1.ts and worker/calls/guests.ts, how they signed in there and in worker/calls/players.ts, and the rest of that call counts. `opened` is refused in worker/v1.ts. A call that was on its way when the profile changed is stopped in the object: worker/app-object/sources.ts.
 */
const BLOCKED = FEATURES.filter((name) => lineOf(name).children);

/** Of the features that a setup has on, those that are not for children. */
export const featuresOn = (setup: Read) => onlyBlocked(onIn(setup));
export const onlyBlocked = (names: Feature[]) => names.filter((name) => lineOf(name).children);

const wordsOf = (names: Feature[], last: string) => listed([...new Set(names.map((name) => lineOf(name).children ?? name))], last);
export const featureWords = (names: string[]) => wordsOf(names as Feature[], "or");

/** What an app made for children cannot have, one line each, for the view "Privacy" of its settings. */
export const notForChildren = [...new Set(BLOCKED.map((name) => lineOf(name).children!))];

/** What `for_children` does, for the docs and the guide. */
export const childrenInWords = () => {
  const [set, called] = [BLOCKED.filter((name) => lineOf(name).on), BLOCKED.filter((name) => !lineOf(name).on)];
  return `The profile shows this. An app made for children cannot use ${wordsOf(set, "or")}. You cannot turn one on while this is set, and you cannot set this while one is on. It also takes no ${wordsOf(called, "and no")}.`;
};
/** The one sentence of every page on who ScoreRoost is for. With a feature it names that one, without it all of them, and with `some` none: the page then links to the list. */
export const forAdults = (name?: Feature | "some") => {
  if (name === "some") return "ScoreRoost is made for apps for adults. An app marked as made for children can't use some features.";
  if (name && !lineOf(name).children) throw new Error(`An app made for children can have ${name}.`);
  const [set, called] = [BLOCKED.filter((one) => lineOf(one).on), BLOCKED.filter((one) => !lineOf(one).on)];
  return `ScoreRoost is made for apps for adults. An app marked as made for children can't use ${name ? lineOf(name).children : `${wordsOf(set, "or")}, and it takes no ${wordsOf(called, "and no")}`}.`;
};
/** For a save that turns on one of these in an app whose profile does not say it yet. */
export const ANSWER_FIRST = "Is this app made for children? Its profile doesn't say yet. Some of what this turns on isn't for them, so answer with `for_children` in the profile, yes or no, before players use it.";
