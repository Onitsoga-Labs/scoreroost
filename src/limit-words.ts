import type { LimitLine, Stop } from "../worker/contract";
import { ALL, COPY, type CopyLimits, FULL, OF_GAMES, PRODUCTS, type Per, type Plan, type Product, dollars } from "../worker/guard-words";
import { GROUPS } from "../worker/numbers";

/* What the form of the spending limits says, for somebody who does not know what a row is. No looks here, so that a test reads it too. src/limits.tsx shows it. */

/** `name` as a title, `what` it counts, its `unit`, and what a full limit refuses for everybody (`all`), what goes on (`still`), what it refuses only to calls that do not come from the developer's server (`some`), or only to calls that read (`reads`). */
type Words = { name: string; what: string; unit: string; all: string; still?: string; some?: string; reads?: string };
const SOME = "Calls from players' devices are refused"; // And the developer's own server goes on.
const READS = "Boards, ranks and progress can't be loaded"; // Results of the developer's server go on, and what a player has a right to: `READS` in worker/which-key.ts.
export const WORDS: Record<Product, Words> = {
  rows_written: { name: "Scores and changes", what: "Every score, new player and changed setting writes a few rows. A better score writes about 7 with one board, and more with several.", unit: "rows", all: "New scores and changes are refused", still: "Boards can still be read.", some: "Scores and changes from players' devices are refused" },
  requests: { name: "Calls", what: "Each time a game or a server saves or loads something.", unit: "calls", all: "Every call is refused, reads too", some: SOME, reads: READS },
  stored: { name: "Stored data", what: "The players, scores, events and saves of your games.", unit: "GB", all: "Nothing new is saved", still: "Boards can still be read.", some: "Players' devices can save nothing new" },
  rows_read: { name: "Loading", what: `Each board or player that somebody opens reads some rows. Rankings of groups can use up to ${GROUPS.reads.most}% of it.`, unit: "rows", all: "Every call is refused, reads too", some: SOME, reads: READS },
  busy: { name: "Running time", what: "How long your games are awake. One hour of one game is about 460.", unit: "GB-seconds", all: "Every call is refused, and webhooks wait", some: SOME, reads: READS },
  neurons: { name: "AI checks", what: "What the AI checks use. Cloudflare counts AI work in neurons, and a name takes about 1 to 7.", unit: "neurons", all: "No AI check runs", still: "New names wait, also from your server unless you let them show, and messages arrive without a mark." },
  r2_b: { name: "Loading of files", what: "Each time a picture or a backup is read.", unit: "reads", all: "Our default pictures show in place of yours", some: "Our default pictures show in place of yours" },
  r2_a: { name: "Saving of files", what: "Each picture and backup that is saved, and each look through the list of them.", unit: "writes", all: "New pictures are refused", still: "Backups go on." },
  r2_stored: { name: "Stored files", what: "Pictures and backups.", unit: "GB", all: "New pictures are refused" },
  d1_read: { name: "Reads of the main database", what: "It holds accounts, studios, keys and settings.", unit: "rows", all: "The export of a whole studio is refused", still: "All else goes on." },
  d1_written: { name: "Changes in the main database", what: "Sign-ins, new keys, changed settings and the counts of each app.", unit: "rows", all: "People and agents can change nothing", still: "Scores go on.", some: "New agents cannot connect" },
  d1_stored: { name: "Size of the main database", what: "Accounts, studios, keys, settings and the counts of each day.", unit: "GB", all: "People and agents can change nothing", still: "Scores go on." },
  mails: { name: "Emails", what: "Codes for signing in, invites, notices and warnings.", unit: "emails", all: "Only mails to you and one sign-in code an hour for each account go out", some: "Codes for new people and most notices do not go out, and people with an account get one code an hour" },
  worker_requests: { name: "All requests", what: "Everything that anybody asks of this copy. This limit only warns: Cloudflare counts a request before we can refuse it.", unit: "requests", all: "" },
};

/** What a person sees first. The rest is under "More". */
export const FIRST: Product[] = ["rows_written", "requests", "stored"];

const isStored = (product: Product) => PRODUCTS[product].unit === 1e9;
const long = new Intl.NumberFormat("en", { notation: "compact", compactDisplay: "long", maximumFractionDigits: 2 });
/** A number with its unit, short enough to read: "1.2 million rows", "340 MB". */
export function amount(product: Product, n: number, unit = true) {
  if (isStored(product)) {
    const step = n && n < 1e6 ? 1 : n && n < 1e9 ? 2 : 3;
    return `${(n / 1000 ** step).toLocaleString("en", { maximumFractionDigits: 2 })} ${["", "kB", "MB", "GB"][step]}`;
  }
  const { unit: word } = WORDS[product];
  return `${n < 1e6 ? Math.round(n).toLocaleString("en") : long.format(n)}${unit ? ` ${n === 1 ? word.replace(/s$/, "") : word}` : ""}`;
}
export const PER: Record<Per, string> = { day: " a day", month: " a month", stored: "" };
export const NOW: Record<Per, string> = { day: " today", month: " this month", stored: " now" };

/** The number in a field, or NaN. Data is typed in GB. "1,000,000" is fine, and "1,5" is nothing: it could be two numbers. */
export function numberIn(product: Product, text: string) {
  const typed = text.trim();
  if (isStored(product)) return /^\d{1,6}(\.\d{1,9})?$/.test(typed) ? Math.round(Number(typed) * 1e9) : NaN;
  return /^(\d{1,15}|\d{1,3}([ ,]\d{3}){1,4})$/.test(typed) ? Number(typed.replace(/[ ,]/g, "")) : NaN;
}
export const textOf = (product: Product, n: number) => (isStored(product) ? String(n / 1e9) : n.toLocaleString("en"));
/** What is wrong with the text, or nothing. `most`: the highest number that the level above allows. */
export function wrongLimit(product: Product, text: string, most?: number) {
  const n = numberIn(product, text);
  if (Number.isNaN(n)) return isStored(product) ? "Write a number of GB, such as 5 or 0.5." : "Write a whole number, such as 50,000.";
  return most !== undefined && n > most ? `${amount(product, most)} is the highest number that fits here.` : undefined;
}

const rough = new Intl.NumberFormat("en", { maximumSignificantDigits: 2, roundingMode: "floor" });
/**
 * What a number means in a game, or nothing when that is not known. Everything stops at 90%, so it counts so much. Scores that games send themselves have a smaller part, and so do their new players.
 * `strangers`: the part for calls from players' devices. A studio does not learn that of the copy, so it reads what the usual one gives.
 */
export function means(product: Product, n: number, per: Per, rowsPerScore: number | null, strangers = COPY.strangers) {
  if (n === 0) return product === "worker_requests" ? undefined : `With 0 it stops at once: ${WORDS[product].all[0]!.toLowerCase()}${WORDS[product].all.slice(1)}.`;
  const day = n / (per === "month" ? 30 : 1);
  const usable = (day * FULL) / 100;
  if (product === "rows_written" && rowsPerScore) {
    const games = (day * strangers) / 100;
    return `Room for about ${rough.format(usable / rowsPerScore)} scores a day from your server. Games without a server can send about ${rough.format((games * OF_GAMES.scores) / 100 / rowsPerScore)} and add ${rough.format((games * OF_GAMES.players) / 100 / OF_GAMES.rows)} new players.`;
  }
  if (product === "busy") return `About ${Math.round(usable / 460.8).toLocaleString("en")} hours of running time a day.`;
  return undefined;
}

const NAMES: Record<Stop["level"], string> = { app: "The limit of this app", studio: "The limit of the studio", copy: "The limit of the whole copy" };
/** What is full, whose limit it is and what happens until when. `here`: the level of the page. For a studio, "copy" can also be its part of the copy's day, and it hears no more than that. */
export function fullWords({ product, full, per, used, limit }: Pick<LimitLine, "product" | "full" | "per" | "used" | "limit">, here: Stop["level"], ends: string) {
  if (!full) return undefined;
  const { who, level } = full;
  const own = level === here;
  const until = isStored(product)
    ? "until something is deleted or the limit is higher"
    : own && per === "month" && used !== null && limit !== null && used >= limit
      ? `until ${ends}, or until the limit is higher`
      : "until midnight UTC";
  const { all, still, some, reads } = WORDS[product];
  const title = level === "copy" && !own ? `The whole copy has ${who === "all" ? "no" : "little"} room left for this ${here}` : `${own ? "This limit" : NAMES[level]} is ${who === "all" ? "reached" : "nearly reached"}`;
  if (who === "all") return { title, then: `${all} ${until}.${still ? ` ${still}` : ""}` };
  if (who === "reads") return { title, then: `${reads} ${until}, not even by your own server. It can still send scores and load game saves.` };
  return { title, then: some ? `${some} ${until}.${PRODUCTS[product].to === "app" ? " Your own server goes on." : ""}` : "Nothing stops yet." };
}

/** How much of a limit is gone, from 0 up. A limit of 0 is full. */
export const share = ({ used, limit }: Pick<LimitLine, "used" | "limit">) => (limit === null ? null : limit === 0 ? 1 : (used ?? 0) / limit);

/** Whether a higher number can cost money. On the Free plan Cloudflare refuses what goes past, but bills R2. */
export const isBilled = (product: Product, plan: Plan) => plan === "paid" || product.startsWith("r2_");
const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", trailingZeroDisplay: "stripIfInteger" });
export const money = (n: number) => DOLLARS.format(n);
/** What a limit of the copy can cost, in words. */
export function costs(product: Product, plan: Plan, n: number) {
  if (!isBilled(product, plan)) return n > PRODUCTS[product].free ? `Cloudflare's Free plan refuses more than ${amount(product, PRODUCTS[product].free)}${PER[PRODUCTS[product].per.free]}, so a higher number changes nothing.` : undefined;
  const more = dollars(product, plan, n);
  return more ? `Up to about ${money(more)} a month above your plan.` : "Nothing above your plan.";
}
/** What all limits together can add in a month, and how many can cost money without an end. The one that only warns holds nothing back, so it is not in the sum. */
export function together(lines: LimitLine[], plan: Plan) {
  const held = lines.filter(({ product }) => product !== "worker_requests" && isBilled(product, plan));
  return { most: held.reduce((sum, { product, limit }) => sum + (limit === null ? 0 : dollars(product, plan, limit)), 0), off: held.filter(({ limit }) => limit === null).length };
}

/** The settings with another plan. A number that was for a day would now be for a month, and a limit that is off can now cost money, so these go back to the default. */
export function withPlan(settings: CopyLimits, plan: Plan): { next: CopyLimits; back: Product[] } {
  const back = plan === settings.plan ? [] : ALL.filter((product) => settings.copy[product] === null || (settings.copy[product] !== undefined && PRODUCTS[product].per.free !== PRODUCTS[product].per.paid));
  return { next: { ...settings, plan, copy: Object.fromEntries(Object.entries(settings.copy).filter(([product]) => !back.includes(product as Product))) }, back };
}

/** The steps of the warning mails, or undefined when the text is not right. An empty text is no mail at all. */
export function stepsIn(text: string) {
  const all = text.split(/[\s,%]+/).filter(Boolean);
  return all.length <= 5 && all.every((one) => /^\d{1,3}$/.test(one) && Number(one) >= 1 && Number(one) <= 100) ? [...new Set(all.map(Number))].sort((a, b) => a - b) : undefined;
}
