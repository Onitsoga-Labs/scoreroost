import { QUIET_PLAYER_DAYS } from "./end-dates";
import { GUEST_DAYS } from "./numbers";

/* What Apple and Google say about features that a game can have with this. The docs, the guides and the pages of the app print it. Read on the pages themselves, and never from memory. */
const READ = "27 December 2026";
const APPLE = { name: "Apple's review guidelines", url: "https://developer.apple.com/app-store/review/guidelines/" };
const google = (name: string, page: number) => ({ name: `Google's policy on ${name}`, url: `https://support.google.com/googleplay/android-developer/answer/${page}` });

export const STORE_RULES = {
  gift_codes: {
    says: "Apple says in 3.1.1 that an app can't unlock content with a mechanism of its own, and names no exception for free codes. So ask Apple before your app for iPhone, iPad or Mac has a field for gift codes, or leave the field out there. Google's payment policy is about what players pay for, and doesn't name free codes. Don't sell codes for a game in these stores.",
    from: [APPLE, google("payments", 9858738)],
  },
  referral: {
    says: "Neither Apple nor Google names a gift for bringing in a friend, so nobody can promise you that a reviewer accepts it. Both forbid gifts for ratings and reviews, and Apple also forbids tricks with referrals (5.6.3). Give the gift for something the friend does in the game, and never for a review or for installing another app.",
    from: [APPLE, google("ratings and installs", 9898684)],
  },
  push: {
    says: "Apple says in 4.5.4 that a game has to work without push, that offers by push need a yes to words inside the game, and that players can turn them off there too. The second question, about news and offers, is for that. In 5.1.2 it says that you can't give anything for turning push on, so don't offer coins for a yes.",
    from: [APPLE],
  },
  tournaments: {
    says: "Apple says in 5.3 that the maker of the app has to run a contest, and that its rules are in the app and say that Apple has nothing to do with it. Google forbids games where players stake money, or things they bought with money, for a prize that is worth something outside the game.",
    from: [APPLE, google("gambling and contests", 9877032)],
  },
  creations: {
    says: "Apple asks in 1.2 for a filter, a way to report, a way to block players who abuse it, and a contact that everyone can see. Google asks that players accept your terms before they share something, and that they can report and block in the app. Build all of this into your game before you send it for review.",
    from: [APPLE, google("content made by users", 9876937)],
  },
  purchases: {
    says: `Both stores want digital things in a game sold through their own payment system, with exceptions that differ by country. Apple says in 3.1.1 that currency somebody bought can't expire, and that you need a way to restore what can be restored. Google says that such a currency works only in the game where it was bought. Both want the odds shown before somebody pays for a random item. ScoreRoost deletes a guest who hasn't played for ${GUEST_DAYS.usual} days and any other player after ${QUIET_PLAYER_DAYS}, unless you set other times. What they bought goes too.`,
    from: [APPLE, google("payments", 9858738)],
  },
};
export type StoreRule = keyof typeof STORE_RULES;
/** When we read them, for the end of each. */
export const STORES_CHANGE = `We read this on ${READ}. The stores change their rules, so read them before a release:`;

/** The same as one line of a guide. */
export const storeLine = (key: StoreRule) => `${STORE_RULES[key].says} ${STORES_CHANGE} ${STORE_RULES[key].from.map(({ name, url }) => `${name} (${url})`).join(", ")}.`;

/** On the page of each feature in the app, in a few words. `tried` says what nobody has done for real yet, so take it out once somebody has. */
export const CHECK_FIRST: Record<StoreRule | "rooms", { store?: string; tried?: string }> = {
  gift_codes: { store: "Apple may refuse an app that has a field for gift codes. Ask Apple first, or leave the field out on iPhone, iPad and Mac." },
  referral: { store: "Neither Apple nor Google says if a gift for bringing in a friend is fine, so check their rules. Never give one for a review." },
  push: {
    tried: "ScoreRoost has never sent a push to a real phone, so send one to yours first. If Apple's way fails, send to iPhones through Firebase.",
    store: "Apple wants a game to work without push, and you can't give players anything for saying yes.",
  },
  tournaments: {
    tried: "No real players have entered one yet, so play a whole one in a test app.",
    store: "Apple wants the rules of a contest in your game, and Google forbids staking money, or things bought with money, for a prize that is worth something outside it.",
  },
  creations: { store: "Apple and Google want players to be able to report and block inside your game. Apple also wants a contact that everyone can see." },
  purchases: {
    tried: "Nobody has bought anything for real through ScoreRoost yet, so buy each product as a test.",
    store: "Apple and Google have rules for what you sell and how, and at Apple bought currency can't expire.",
  },
  rooms: { tried: "Rooms have never run on real phones, so play a few matches yourself." },
};
