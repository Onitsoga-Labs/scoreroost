/* What Apple and Google say about features that a game can have with this. The docs and the guides print it. Read on the pages themselves, and never from memory. */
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
};
export type StoreRule = keyof typeof STORE_RULES;
/** When we read them, for the end of each. */
export const STORES_CHANGE = `We read this on ${READ}. The stores change their rules, so read them before a release:`;

/** The same as one line of a guide. */
export const storeLine = (key: StoreRule) => `${STORE_RULES[key].says} ${STORES_CHANGE} ${STORE_RULES[key].from.map(({ name, url }) => `${name} (${url})`).join(", ")}.`;
