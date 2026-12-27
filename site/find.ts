/* How the search of the docs and the page for a wrong address find something. Both work on lists of ours, in the browser, and ask nobody. */

/** What it is, the page it stands on, its title, its address and its words. */
export type Entry = [kind: "Page" | "Part" | "Call" | "Error", page: string, title: string, to: string, text: string];

/** The words to look for. In a pasted answer of the API that is the code of its error. */
export function wordsOf(text: string) {
  const code = /"(?:error|reason)"\s*:\s*"(\w+)"/.exec(text)?.[1];
  return code ? [code] : [...new Set(text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])].slice(0, 6);
}

/** How well one word fits: the whole title, its start, a word in it, the name of the page, and last the text. */
function points(word: string, [kind, page, title, , text]: Entry) {
  const name = title.toLowerCase();
  if (name === word) return 40;
  if (name.startsWith(word)) return kind === "Error" ? 14 : 22; // Who types "gift" wants the page, and not each code that begins with it.
  const starts = new RegExp(`(?<![\\p{L}\\p{N}])${word}`, "iu"); // Words hold letters, digits and _ only.
  if (starts.test(name)) return 16;
  if (name.includes(word)) return 10;
  if (starts.test(page)) return 8;
  if (starts.test(text)) return 5;
  return word.length > 3 && text.toLowerCase().includes(word) ? 1.5 : 0;
}

export const MOST = 12;
/** The entries that have every word, the best first. A title with the words in their order comes before one that has them apart. */
export function find(list: Entry[], words: string[]) {
  const phrase = words.join(" ");
  const start = ([kind, , title]: Entry) => (title.toLowerCase() === phrase ? 100 : title.toLowerCase().includes(phrase) ? 10 : 0) + (kind === "Page" ? 3 : 0);
  return list
    .map((entry, i) => {
      const each = words.map((word) => points(word, entry));
      return { entry, i, sum: each.every(Boolean) ? each.reduce((a, b) => a + b, start(entry)) : 0 };
    })
    .filter(({ sum }) => sum)
    .sort((a, b) => b.sum - a.sum || a.i - b.i)
    .slice(0, MOST)
    .map(({ entry }) => entry);
}

/* ---- The nearest page ---- */

/** Words that people try, and the last word of the page that has the thing. A test asks that each page exists. */
export const MEANS: Record<string, string> = {
  leaderboard: "boards", leaderboards: "boards", ranking: "boards", scores: "results", events: "results", import: "results", achievements: "goals", quests: "goals", badges: "goals", challenges: "goals", icons: "looks", banners: "looks", images: "looks", catalog: "looks", profile: "profile", screenshots: "profile", screenshot: "profile", menu: "looks",
  xp: "points", coins: "points", levels: "points", currency: "points", streak: "streaks", energy: "rules", counters: "rules", segments: "rules", config: "no-server", moderation: "checks", presence: "online", api: "reference", openapi: "reference", sdk: "reference", hooks: "webhooks", widget: "embed",
  iframe: "embed", card: "embed", share: "embed", agent: "mcp", agents: "mcp", claude: "mcp", cursor: "mcp", codex: "mcp", token: "player-tokens", jwt: "player-tokens", quickstart: "docs", start: "docs", documentation: "docs",
  iap: "purchases", refund: "purchases", refunds: "purchases", storekit: "purchases", receipt: "purchases",
  javascript: "web-game", browser: "web-game", csharp: "unity", gdscript: "godot",
  login: "signin", signup: "signin", register: "signin", cheating: "fair-play", sandbox: "test-app", quota: "limits", costs: "cost", billing: "cost", bill: "cost", spending: "cost", install: "your-own-copy", deploy: "your-own-copy", cloudflare: "your-own-copy", hosting: "your-own-copy", gdpr: "privacy", consent: "privacy", cookies: "privacy", cookie: "privacy", banner: "privacy", notice: "privacy", update: "your-own-copy",
};

/** How many letters differ. */
function steps(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length]!;
}
const like = (a: string, b: string) => 1 - steps(a, b) / Math.max(a.length, b.length, 1);
const last = (path: string) => path.split("/").filter(Boolean).at(-1) ?? "";
/** From 0 to 1. The last word of the address says the most. */
export function near(asked: string, path: string) {
  const [a, b] = [last(asked), last(path)];
  if (!a || !b) return 0;
  if (Object.hasOwn(MEANS, a) && MEANS[a] === b) return 0.95;
  const inside = a.length > 3 && b.length > 2 && (a.includes(b) || b.includes(a)) ? 0.8 : 0;
  const word = Math.max(...a.split(/[-_.]/).map((one) => (Object.hasOwn(MEANS, one) && MEANS[one] === b ? 0.7 : 0.82 * like(one, b))));
  return Math.max(0.85 * like(a, b) + 0.15 * like(asked, path), inside, word);
}

/** The pages that come nearest to an address, the best first. Empty when none comes near. */
export function nearest(asked: string, paths: string[], most = 5) {
  const address = asked.toLowerCase().replace(/\.(html|md)$/, "").slice(0, 120);
  const all = paths.map((path, i) => ({ path, i, fit: near(address, path) })).sort((a, b) => b.fit - a.fit || a.i - b.i);
  return all.filter(({ fit }) => fit >= 0.45).slice(0, most).map(({ path }) => path);
}
