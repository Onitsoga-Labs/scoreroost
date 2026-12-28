/** The fixed words of a profile and of the directory. Only data, so that our pages and the docs can read them too: worker/profile.ts and worker/directory.ts have the rules. */

export const TYPES = { game: "Game", app: "App" };
/** What a profile can choose from, by its type. */
export const CATEGORIES = {
  game: {
    action: "Action", adventure: "Adventure", arcade: "Arcade", board: "Board", card: "Card", casual: "Casual", educational: "Educational", music: "Music", puzzle: "Puzzle",
    quiz: "Quiz", racing: "Racing", role_playing: "Role playing", simulation: "Simulation", sports: "Sports", strategy: "Strategy", word: "Word",
  },
  app: {
    books: "Books", business: "Business", developer_tools: "Developer tools", education: "Education", entertainment: "Entertainment", finance: "Finance", fitness: "Fitness", food: "Food", health: "Health",
    lifestyle: "Lifestyle", music: "Music", productivity: "Productivity", social: "Social", travel: "Travel", utilities: "Utilities",
  },
};
export const CATEGORY_WORDS: Record<string, string> = { ...CATEGORIES.game, ...CATEGORIES.app };
export const PLATFORMS = { web: "Web", ios: "iOS", android: "Android", windows: "Windows", macos: "macOS", linux: "Linux", playstation: "PlayStation", xbox: "Xbox", switch: "Switch" };
/** Where a player got the game, beside its platform. */
export const STORES = {
  steam: "Steam", epic: "Epic Games Store", itch: "itch.io", gog: "GOG", app_store: "App Store", google_play: "Google Play", microsoft: "Microsoft Store", amazon: "Amazon Appstore", samsung: "Galaxy Store",
  huawei: "AppGallery", crazygames: "CrazyGames", poki: "Poki", newgrounds: "Newgrounds", discord: "Discord", telegram: "Telegram", facebook: "Facebook", other: "Another store",
};
/** Where somebody plays, as one text: the platform, and behind it the store when one was named. Such as `ios` or `windows/steam`. */
export const sourceOf = ({ platform, store }: { platform: string; store?: string }) => (store === undefined ? platform : `${platform}/${store}`);
/** And back. */
export function partsOf(source: string): { source: string; platform: string; store: string | null } {
  const [platform, store = null] = source.split("/") as [string, string?];
  return { source, platform, store };
}
export const STATUSES = { in_the_works: "In the works", early_access: "Early access", out: "Out" };
export const PLAY_MODES = { alone: "Alone", together: "Together", versus: "Against each other" };
export const PRICES = { free: "Free", paid: "Paid", free_with_purchases: "Free, with purchases" };
export const LANGUAGES = [
  "ar", "bg", "bn", "ca", "cs", "da", "de", "el", "en", "es", "et", "eu", "fa", "fi", "fr", "ga", "gl", "he", "hi", "hr", "hu", "id", "is", "it", "ja", "ko", "lt", "lv", "ms", "mt", "nb", "nl",
  "pl", "pt", "pt-BR", "ro", "ru", "sk", "sl", "sq", "sr", "sv", "sw", "ta", "th", "tr", "uk", "ur", "vi", "zh-Hans", "zh-Hant",
] as const;
const names = new Intl.DisplayNames(["en"], { type: "language" });
export const languageName = (code: string) => names.of(code) ?? code;

/** The screenshots of an app: each has one of two sizes, in pixels. */
export const SHOTS = { wide: { width: 1280, height: 720 }, tall: { width: 720, height: 1280 } };
export const MOST_SCREENSHOTS = 8;

/** What a public page needs besides the type and the name. */
export const NEEDED = { headline: "One line about it", url: "The address of your site", categories: "A category", platforms: "A platform" };

/** Why a visitor reports an app. */
export const REPORTS = { broken: "The site does not open", misleading: "It is not what it says", harmful: "It is harmful or against the law", copied: "It copies the work of somebody else" };
/** Why the owner says no. The developer reads the sentence. */
export const REFUSALS = {
  site: "The site could not be used. It has to open, and show the app.",
  words: "The words say more than the site does, or read like an advert.",
  pictures: "A picture does not show the app, or cannot stand on a public page.",
  unsafe: "The site is unsafe, or holds content that the public game list does not show.",
  name: "The profile or the site uses the name or the work of somebody else.",
  early: "The site is not ready for visitors yet.",
};

/** Control characters, direction marks and other marks that nobody sees. The two that join letters stay. */
export const UNSEEN = /(?![\u200C\u200D])[\p{C}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const SYMBOLS = /[^\p{L}\p{M}\p{N}\s]{3}/u;
/** An email address, a web address or a phone number. */
const CONTACT = /\S@\S+\.\S|https?:|www\.|[\p{L}\p{N}-]\.\p{L}{2,}|\+?\d(?:[\s()./-]*\d){7,}/iu;
/** One line that may stand on our page. NFKC turns look-alike dots and signs into the plain ones. */
export const plain = (text: string) => !UNSEEN.test(text) && !SYMBOLS.test(text) && !CONTACT.test(text.normalize("NFKC").replace(/[\u200C\u200D]/g, ""));
