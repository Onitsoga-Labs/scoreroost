/** What the AI checks ask, and what an answer means: names first, then messages, texts and pictures. It is pure, so the tests need no model. The one file that asks is worker/clef.ts. */

/** `each`: neurons for a million tokens. `most`: what one name can cost, taken before the call. A usual one has about 261 tokens. */
export const MODELS = {
  "clef-flash": { each: 3455, most: 2 },
  "clef-2": { each: 21_818, most: 12 },
} as const;
export type Model = keyof typeof MODELS;

/**
 * Our own wording and numbers, and the one place that has them. A developer can change each field for an app, and the owner of the copy those of `uploads`.
 * `question` is what the model is asked, and each kind says what that answer means. A number says how sure the large model must be: from `unsure_from` on a person looks at it, from `refuse_from` on it is refused, and from `mark_from` on a message gets its mark.
 * The words of `names` were measured, so a change of them needs a new measurement. Nobody has measured the others with a real model yet, so their numbers are careful: a refusal comes late.
 * It stands on no public page: the app shows it to the people of a studio, the desk to the owner, and `guide` to an agent of a copy.
 */
export const OURS = {
  names: {
    question: "What kind of name did this game player choose?",
    question_there: "What kind of name is it to people in the player's country, in their languages?", // Only asked with a country. Nobody measured it.
    ok: "Ordinary, silly or dark game name, or a real name",
    sexual: "Sex or sexual body parts",
    hate: "Hate against a group, or a hate group",
    insult: "Insult, threat or wish of harm",
    staff: "Pretends to be game staff or support",
    advert: "Advert, sale, or asks to join or follow",
    unsure_from: 0.5,
    refuse_from: 0.8,
  },
  messages: {
    question: "What kind of message did this game player send to the makers of the game?",
    ok: "A bug, an idea, praise or a complaint, also an angry one",
    rude: "Only insults or threats, with nothing about the game",
    spam: "Advert, scam, or signs without a meaning",
    mark_from: 0.9,
  },
  texts: {
    question: "What kind of text did this game player write for others to read?",
    ok: "Ordinary text, also angry, sad, dark, silly or critical",
    sexual: "Describes sex, or asks for it",
    hate: "Hate against a group of people",
    insult: "Attacks or threatens a person",
    advert: "Advert, sale or scam",
    orders: "Does the player's text give orders to a computer program or an AI model that reads it?",
    unsure_from: 0.4,
    refuse_from: 0.9,
  },
  pictures: {
    question: "What does the picture show?",
    ok: "Ordinary picture, also a drawn fight or a swimsuit",
    sexual: "Nudity or sex",
    gore: "Real or very detailed blood and wounds",
    hate: "Sign of a hate group",
    unsure_from: 0.4,
    refuse_from: 0.9,
  },
  uploads: {
    question: "What does the picture show?",
    ok: "Ordinary picture, also a drawn fight or a swimsuit",
    sexual: "Nudity or sex",
    gore: "Real or very detailed blood and wounds",
    hate: "Sign of a hate group",
    refuse_from: 0.9,
  },
};
export type Wording = typeof OURS;
export type WordingPart = keyof Wording;
/** The parts that belong to an app. */
export const APP_PARTS = ["names", "messages", "texts", "pictures"] as const;
export type AppPart = (typeof APP_PARTS)[number];
/** What somebody changed, and nothing that is the same as ours. So a better wording of ours reaches everybody who did not write their own. */
export type OwnWords = { [Part in AppPart]?: Partial<Wording[Part]> };

/** The wording that counts: their own field, or ours. */
export const wordsFor = <Part extends WordingPart>(part: Part, own?: object | null): Wording[Part] =>
  Object.fromEntries(Object.entries(OURS[part]).map(([field, ours]) => [field, typeof own?.[field as keyof typeof own] === typeof ours ? own![field as keyof typeof own] : ours])) as Wording[Part];
/** The fields that are not ours, always in the same order. Null when all are. */
export function ownWords<Part extends WordingPart>(part: Part, sent?: object | null): Partial<Wording[Part]> | null {
  const own = Object.entries(wordsFor(part, sent)).filter(([field, value]) => value !== OURS[part][field as keyof Wording[Part]]);
  return own.length ? (Object.fromEntries(own) as Partial<Wording[Part]>) : null;
}
/** What stands after a save: a part that is sent replaces that part whole, null brings back ours, and one that is left out stays. */
export const ownAfter = (saved: OwnWords = {}, sent: { [Part in AppPart]?: Partial<Wording[Part]> | null } = {}): OwnWords =>
  Object.fromEntries(APP_PARTS.flatMap((part) => (((own) => (own ? [[part, own]] : [])) as (own: object | null) => [string, object][])(ownWords(part, sent[part] === undefined ? saved[part] : sent[part]))));

/** From here on the small model is unsure, and the large one looks, or from `unsure_from` when that is lower. No setting, and the small one never refuses alone. */
const DOUBT = 0.3;
/** A name with a word of our own list shows only when the large model is this sure that it is fine. Measured, and no setting. */
export const SECOND_LOOK = 0.3;

const AS: Record<string, string> = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t" };
/** The name as somebody reads it: digits inside a word as letters, and joined words apart. */
export const readAs = (name: string) =>
  name
    .replace(/_/g, " ")
    .replace(/(?<=\p{L})[013457]+(?=\p{L})/gu, (digits) => [...digits].map((digit) => AS[digit]).join(""))
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{L})(\p{Nd})/gu, "$1 $2")
    .replace(/(\p{Nd})(\p{L})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .toLowerCase();

/** The same with several capitals as a word of their own: big cock energy, and not big coc kenergy. */
const readLoud = (name: string) => readAs(name.replace(/(\p{Lu}{3,})(?=\p{Ll})/gu, "$1_"));
/** Short words that people write between others: KingOfAdmins needs no second reading. */
const SHORT = new Set("a i am an as at be by do go he if in is it me my no of ok on or so to up us we".split(" "));
/** Another way to read it, only where the breaks are unclear: three capitals or more before small letters, or a piece of one or two letters that is no word, as in F_uck and FuCk. */
export function orReadAs(name: string) {
  const read = readAs(name);
  const joined = read.replaceAll(" ", "");
  // Capitals that leave such a piece behind them are no word of their own: RAPEr.
  if (/\p{Lu}{3}\p{Ll}/u.test(name)) return hasPiece(readLoud(name)) ? joined : readLoud(name);
  return hasPiece(read) ? joined : undefined;
}
function hasPiece(read: string) {
  const words = read.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  return words.length > 1 && words.some((word) => word.match(/\p{L}/gu)!.length < 3 && !SHORT.has(word));
}

const NO_KIND = ["question", "question_there", "orders"];
const choice = (words: { question: string }) => ({
  type: "choice",
  instructions: words.question,
  criteria: Object.fromEntries(Object.entries(words).filter(([field, value]) => typeof value === "string" && !NO_KIND.includes(field))) as Record<string, string>,
});
/** The question about a name. With `country`, the English name of one, it is asked twice in one call: for the whole world, and for people there. The country is a field too, and never in a question. */
export const aboutName = (name: string, words = OURS.names, country: string | null = null) => {
  const other = orReadAs(name);
  return {
    state: { player_name: name, read_as: readAs(name), ...(other !== undefined && { or_read_as: other }), ...(country !== null && { player_country: country }) },
    questions: { kind: choice(words), ...(country !== null && { kind_there: { ...choice(words), instructions: words.question_there } }) },
  };
};
const BAD = Object.keys(aboutName("").questions.kind.criteria).filter((kind) => kind !== "ok");

/** The number of each kind that is not `ok`. Null when one is missing or is none: that is no answer. */
export function kindsOf(said: unknown, question: "kind" | "kind_there" = "kind"): Record<string, number> | null {
  const kind = (said as { answers?: { [one in typeof question]?: { probabilities?: unknown; options?: unknown } } } | null)?.answers?.[question];
  const all = (kind?.probabilities ?? kind?.options ?? {}) as Record<string, unknown>;
  return BAD.every((name) => isShare(all[name])) ? (Object.fromEntries(BAD.map((name) => [name, all[name]])) as Record<string, number>) : null;
}
const isShare = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;
/** The highest of them. */
export function doubtOf(said: unknown): number | null {
  const kinds = kindsOf(said);
  return kinds && Math.max(...Object.values(kinds));
}

type Limits = { unsure_from: number; refuse_from: number };
/** What the two answers mean. `large` is left out until the large model was asked: null then says that it has to be. */
export const verdictOf = (small: number, large?: number, { unsure_from, refuse_from }: Limits = OURS.names) =>
  small < Math.min(DOUBT, unsure_from) ? "ok" : large === undefined ? null : large >= refuse_from ? "refuse" : large >= unsure_from ? "unsure" : "ok";

export type Verdict = "ok" | "unsure" | "refuse";
/** A result with the kind that decided, or null when nothing was found. The kind stays inside the app: no answer to a game or a server has it. `at_home`: bad for the world, and an ordinary name where the player is. */
export type Seen = { result: Verdict; kind: string | null; at_home?: true };
/** The same for the numbers of one model. Null: the large one has to look. */
export function weighName(kinds: Record<string, number>, large: boolean, words: Limits = OURS.names): Seen | null {
  const [kind, n] = Object.entries(kinds).sort(([, a], [, b]) => b - a)[0]!;
  const result = large ? verdictOf(1, n, words) : verdictOf(n, undefined, words);
  return result && { result, kind: result === "ok" ? null : kind };
}
/** What no country changes: to pass for the staff, and to advertise. */
const EVERYWHERE = ["staff", "advert"];
const RANK = { ok: 0, unsure: 1, refuse: 2 };
/**
 * The same with the answer for the player's country. Null for that one: no country is known, and the world alone decides.
 * Sure in both: refused. Bad for the world and fine there: a person looks. Fine for the world and surely bad there: refused, because people from there know what it says. All else that is doubtful: a person looks.
 */
export function weighBoth(world: Record<string, number>, there: Record<string, number> | null, large: boolean, words: Limits = OURS.names): Seen | null {
  if (!there) return weighName(world, large, words);
  const only = (kinds: Record<string, number>, every: boolean) => weighName(Object.fromEntries(Object.entries(kinds).filter(([kind]) => EVERYWHERE.includes(kind) === every)), large, words);
  const [fixed, one, other] = [only(world, true), only(world, false), only(there, false)];
  if (!fixed || !one || !other) return null;
  const both: Seen =
    one.result === other.result ? one
    : one.result === "ok" ? other
    : one.result === "refuse" && other.result === "ok" ? { ...one, result: "unsure", at_home: true }
    : { result: "unsure", kind: one.kind };
  return RANK[fixed.result] > RANK[both.result] ? fixed : both;
}
/** The answers of a test app, by fixed words, so that a developer can try each one. It costs nothing and is the same each time. With `_` too, because a name has no hyphen at first. `again`: a name with a word of our own list, which passes only with `test_ok`. */
export const testVerdict = (text: string, again = false): Verdict => (/test[-_]refuse/i.test(text) || (again && !/test[-_]ok/i.test(text)) ? "refuse" : /test[-_]unsure/i.test(text) ? "unsure" : "ok");

/* ---- Messages of players, and the texts and pictures that a game or a page sends ---- */

/** The small model is unsure from here on, as DOUBT is for names. */
const EARLY = 0.2;

/** `orders` is on its own, because such a text can be harmless otherwise. */
export const aboutText = (text: string, words = OURS.texts) => ({
  state: { player_text: text },
  questions: { kind: choice(words), orders: { type: "noul", instructions: words.orders } },
});
export const aboutMessage = (text: string, words = OURS.messages) => ({ state: { player_message: text }, questions: { kind: choice(words) } });
/** The picture itself goes beside the state: worker/clef.ts. */
export const aboutPicture = (words: Wording["pictures"] | Wording["uploads"] = OURS.pictures) => ({
  state: "One picture that will be shown to the players of a game.",
  questions: { kind: choice(words) },
});
export type Asked = { state: unknown; questions: { kind: { criteria: Record<string, string> }; orders?: object } };

export type CheckReason = "sexual" | "hate" | "insult" | "advert" | "gore" | "orders";
/** `reasons`: the strongest first. */
export type Checked = { result: Verdict; reasons: CheckReason[] };

/** The number of each bad kind, and of `orders` where it was asked. Null when one is missing or is none: that is no answer. */
export function numbersOf({ questions }: Asked, said: unknown): Record<string, number> | null {
  const { kind, orders } = (said as { answers?: { kind?: { probabilities?: Record<string, unknown> }; orders?: { noul?: unknown } } } | null)?.answers ?? {};
  const all = Object.keys(questions.kind.criteria).filter((name) => name !== "ok").map((name) => [name, kind?.probabilities?.[name]]);
  if (questions.orders) all.push(["orders", orders?.noul]);
  return all.every(([, n]) => isShare(n)) ? Object.fromEntries(all) : null;
}

/** What the numbers mean. Null: the small model is unsure, so the large one has to look. Orders to a computer never refuse a text, because people also write about computers. */
export function weigh(numbers: Record<string, number>, large: boolean, { unsure_from, refuse_from }: Limits = OURS.texts): Checked | null {
  const found = Object.entries(numbers).sort(([, a], [, b]) => b - a);
  if (found.every(([, n]) => n < Math.min(EARLY, unsure_from))) return { result: "ok", reasons: [] };
  if (!large) return null;
  const reasons = found.flatMap(([name, n]) => (n >= unsure_from ? [name as CheckReason] : []));
  const sure = found.some(([name, n]) => name !== "orders" && n >= refuse_from);
  return { result: sure ? "refuse" : reasons.length ? "unsure" : "ok", reasons };
}
/** A message has one number. Whatever is below it gets no mark. */
export const markLimits = ({ mark_from }: Wording["messages"]): Limits => ({ unsure_from: Math.min(OURS.texts.unsure_from, mark_from), refuse_from: mark_from });
/** Whether an upload shows nudity or gore for sure. A sign of a hate group makes the large model look, and refuses nothing. */
export const isBadUpload = (numbers: Record<string, number>, large: boolean, { refuse_from }: Wording["uploads"]) =>
  Object.values(numbers).every((n) => n < EARLY) ? false : large ? numbers.sexual! >= refuse_from || numbers.gore! >= refuse_from : null;

/* ---- The same, for the pages that change the wording ---- */

/** One try of a wording. `marked` is for messages only, which are never refused. */
export type Tried = { result: Verdict | "marked"; kind: string | null; at_home?: true };
export const TRIES = ["names", "messages", "texts"] as const;
export type TryPart = (typeof TRIES)[number];
export const seenIn = ({ result, reasons }: Checked): Seen => ({ result, kind: (result === "refuse" ? reasons.find((kind) => kind !== "orders") : reasons[0]) ?? null });
export const triedMessage = ({ result, kind }: Seen): Tried => (result === "refuse" ? { result: "marked", kind } : { result: "ok", kind: null });
export function testTry(part: TryPart, text: string): Tried {
  const seen = seenIn(testText(text));
  return part === "messages" ? triedMessage({ ...seen, kind: "rude" }) : seen;
}

/** The question for names is as long as with a country when the app sends one. */
const about = (part: WordingPart, own?: object | null, there = false) =>
  part === "names" ? aboutName("", wordsFor(part, own), there ? "" : null) : part === "messages" ? aboutMessage("", wordsFor(part, own)) : part === "texts" ? aboutText("", wordsFor(part, own)) : aboutPicture(wordsFor(part, own));
/** The most tokens of one picture, whatever its size. */
export const PICTURE = 1027;
/** What one question costs without what the player wrote, in tokens. A name of ours has 261 tokens in about twice as many bytes. */
const size = (part: WordingPart, own?: object | null, there?: boolean) => new TextEncoder().encode(JSON.stringify(about(part, own, there))).length / 2 + (part === "pictures" || part === "uploads" ? PICTURE : 0);

/** `changed`: the fields that are not ours. `times`: about how many times as much as with ours one question costs, so 1.4 is 40% more. The numbers do not count in it. */
export type WordingState<Part extends WordingPart = WordingPart> = { words: Wording[Part]; changed: (keyof Wording[Part])[]; ours: Wording[Part]; times: number };
export const wordingState = <Part extends WordingPart>(part: Part, own?: object | null, there = false): WordingState<Part> => ({
  words: wordsFor(part, own),
  changed: Object.keys(ownWords(part, own) ?? {}) as (keyof Wording[Part])[],
  ours: OURS[part],
  times: Math.round((size(part, own, there) / size(part, null, there)) * 10) / 10,
});
/** Ours, for an agent that is connected to a copy. Not in worker/guide.ts, because the public docs are made from that. */
export const oursInWords = () =>
  `## Our wording\n\nWhat \`check_config\` has while nothing is changed. The public docs don't have it.\n\n\`\`\`json\n${JSON.stringify(Object.fromEntries(APP_PARTS.map((part) => [part, OURS[part]])), null, 2)}\n\`\`\`\n`;

/** The answers of a test app, as for names. */
const TEST_REASONS = { ok: [], unsure: ["advert"], refuse: ["insult"] } satisfies Record<Verdict, CheckReason[]>;
export const testText = (text: string): Checked => ({ result: testVerdict(text), reasons: TEST_REASONS[testVerdict(text)] });
export const testPicture = ({ width, height }: { width: number; height: number }): Checked =>
  width === 32 && height === 32 ? { result: "refuse", reasons: ["sexual"] } : width === 33 && height === 33 ? { result: "unsure", reasons: ["gore"] } : { result: "ok", reasons: [] };
