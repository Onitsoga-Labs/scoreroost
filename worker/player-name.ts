/**
 * Whether a text can be a player's public name, and which names count as the same one. Pure, and no import.
 * It stops addresses, numbers, look-alike letters and the worst words. It cannot tell a real name from a nickname.
 */

export type NameWhy = "length" | "characters" | "digits" | "word";

/** A name is written in one of these. Japanese and Korean also write Han beside their own. A script that is not here is refused. */
const SCRIPTS = (
  "Latin Greek Cyrillic Armenian Hebrew Arabic Devanagari Bengali Gurmukhi Gujarati Tamil Telugu Kannada Malayalam Sinhala " +
  "Thai Lao Myanmar Georgian Ethiopic Khmer Hangul Han Hiragana Katakana"
).split(" ");
// `scx`, not `sc`: the long sound mark of Japanese belongs to two scripts and to neither alone.
const ONE_SCRIPT = [...SCRIPTS.map((script) => [script]), ["Han", "Hiragana", "Katakana"], ["Han", "Hangul"]].map(
  (group) => new RegExp(`^[${group.map((script) => `\\p{scx=${script}}`).join("")}]+$`, "u"),
);

// Our own short lists: English, German, French and Spanish. Never publish them.
/** Refused wherever they stand. Only stems that sit in no ordinary word or name belong here. */
const ANYWHERE = new RegExp(
  ("fuck bullshit shithead dipshit dogshit horseshit shitface dumbass cuntface cumshot cumslut pornhub towelhead kukluxklan whitepower gasthejew killjew killalljew " +
  "nigger nigga faggot asshole arsehole bitch whore cocksuck dickhead penis vagina blowjob handjob rimjob jizz dildo(?!ra) " + // Dildora is a name.
  "hentai pedophile paedophile pedofil padophil hitler siegheil killyourself " +
  "arschloch fickdich scheisskerl wichser hurensohn fotze schlampe schwuchtel missgeburt scheisse " +
  "putain filsdepute connard connasse encule niquetamere " +
  "mierda cabron pendejo maricon gilipollas hijodeputa").replaceAll(" ", "|"),
);
/** Of these, what people also write as two words. So Dick_Heads is no accident of two honest words. */
const TWO_WORDS = /^(dickhead|shithead|towelhead|whitepower|blowjob|handjob|rimjob|arsehole|killyourself|siegheil|hurensohn|missgeburt)$/;
/** Refused as a whole word only, because they sit inside honest words and names: Cassandra, Matsushita, Supaporn, Nazir. */
const ALONE = new Set(
  (
    "admin moderator official support staff developer scoreroost " + // Not the plurals, as in KingOfAdmins. Not `dev`, a first name in India, and not `mod`, a changed game.
    "ass tit tits anal cum cock cocks cunt cunts shit slut sluts porn rape rapist rapists retard retards retarded fag fags twat twats pedo pedos kys raghead ragheads porno nazi nazis kkk wank wanker wankers pussy pussies chink chinks spic spics tranny trannies wetback wetbacks " + // Not `kike`, a short form of Enrique, and not `gook`, a family name in Korea.
    "arsch fick ficken ficker hure neger kanake titten " +
    "salope merde batard chatte pute pede nique " +
    "puta putas puto polla joder chinga zorra"
  ).split(" "),
);
/**
 * Words of the two lists that are also honest somewhere: late in French, with in Romanian, a town, a bird, a role in a team. The AI check may look again at a name whose only fault is one of them.
 * A word belongs here only when the model knows its bad side, and when a good name has a real chance to show. So not the German, French and Spanish ones, and no word of hate or violence.
 */
const HONEST = ["bitch", "penis", "support", "staff", "cum", "tit", "tits", "cock", "cocks", "retard", "retards", "pussy"];
/** Where one of them stands in plain letters: the first two anywhere, as in Bitche57, and the others only as a whole word. */
const STANDS = /bitch(?:es)?|penis(?:es)?|(?<!\p{L})(?:support|staff|cum|tits?|cocks?|retards?|pussy)(?!\p{L})/giu;
/** The other whole words, wherever they stand. Too much for an honest name, and right for one that already has a bad word. */
const OTHERS = new RegExp([...ALONE].filter((word) => word.length > 3 && !HONEST.includes(word)).join("|"));
/**
 * Letters that look like a plain Latin one: small capitals, strokes, hooks and some Cyrillic.
 * Read so for the word test and not refused, because honest names use some of them: Işıl, Søren, Eƒe, Ɗan.
 */
const LOOKS = {
  a: "ɑᴀаⱥ", b: "ʙƀɓ", c: "ᴄсȼ", d: "đᴅɗ", e: "ᴇе", f: "ƒꜰʄ", g: "ɡɢɠ", h: "ħʜ", i: "ıɪɩɨі", j: "ᴊ", k: "ᴋƙ", l: "łʟ", m: "ᴍ",
  n: "ɴ", o: "øᴏо", p: "ᴘр", q: "ꞯ", r: "ʀ", s: "ꜱѕʃꞩ", t: "ŧᴛ", u: "ᴜʉʋ", v: "ᴠ", w: "ᴡ", x: "х", y: "ʏ", z: "ᴢ",
};
const LATIN = new Map(Object.entries(LOOKS).flatMap(([latin, looks]) => [...looks].map((look) => [look, latin])));
/** What a digit or a click letter can stand for. Khoekhoe names have clicks, so they are not refused either. */
const AS: Record<string, string> = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 9: "g", ǀ: "i", ǃ: "i" };
const asLetters = (text: string) => text.replace(/[0134579ǀǃ]/g, (sign) => AS[sign]!);

/** A letter three times or more, as it is, as two and as one. Twice stays: Tiit, Putte and Rappe are names. */
const cut = (text: string) => [text, ...["$1$1", "$1"].map((most) => text.replace(/(\p{L})\1{2,}/gu, most))];

/** The digits of every script as 0 to 9. Unicode has them ten in a row, some rows right behind each other. */
const plainDigits = (text: string) =>
  text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    let before = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(code - before - 1))) before++;
    return String(before % 10);
  });
/** With a space where a small letter meets a capital one, and before the last of several: AdminBob, KKKBoss. */
const apart = (name: string) => name.replace(/(?<=\p{Ll}\p{M}*)(?=\p{Lu})|(?<=\p{Lu}\p{M}*)(?=\p{Lu}\p{M}*\p{Ll})/gu, " ");
/** Codes of hate groups, also with breaks between the digits: 14_88. Not 88 and 14 alone: they are also years of birth. */
const CODES = /1[_' -]*4[_' -]*8[_' -]*8|8[_' -]*8[_' -]*1[_' -]*4/;

/** The same, but several capitals in a row are a word of their own: big COCK energy. */
const loud = (name: string) => name.replace(/(?<=\p{Ll}\p{M}*)(?=\p{Lu})|(?<=\p{Lu}{3})(?=\p{Ll})/gu, " ");
/** Letters that stand alone behind each other are one word: Big_A_S_S. */
const gathered = (name: string) => name.replace(/(?<![\p{L}\p{M}])(\p{L}\p{M}*)[^\p{L}\p{M}\p{Nd}]+(?=\p{L}\p{M}*(?![\p{L}\p{M}]))/gu, "$1");

/** No accents, small letters, look-alikes as the plain letter. Modifier letters go like accents: they can stand inside a word and hardly show. */
const fold = (text: string) =>
  plainDigits(text.normalize("NFKD").replace(/[\p{M}\p{Lm}]/gu, "").toLowerCase().replaceAll("ß", "ss")).replace(/\p{L}/gu, (letter) => LATIN.get(letter) ?? letter);
/** What a folded text can say, always as long as it was: digits as letters, or as GAP where one is left out. */
const GAP = "\0";
const spelled = (text: string) =>
  // 1 and the clicks also pass for l. A 1 at the end stays a number, so that Ana1 is not refused.
  [asLetters(text), asLetters(text.replace(/1(?=1*\p{L})|[ǀǁǃ]/gu, "l")), text.replace(/[\p{Nd}ǀ-ǃ]/gu, GAP)]
    .flatMap((one) => [one, one.replaceAll("l", "i")]); // l passes for i. Not the other way: Anaí is a name.
const lettersOf = (text: string) => text.replace(/[^\p{L}]+/gu, "");
/** Digits around a word can be there for decoration: sh1t99. */
const trimmed = (text: string) => ["", "(?![\\p{L}\\p{Nd}])", "(?<![\\p{L}\\p{Nd}])"].map((end, i) => (i ? text.replace(new RegExp(i === 1 ? `\\p{Nd}+${end}` : `${end}\\p{Nd}+`, "gu"), "") : text));

/** The bad words that stand in it as a whole word, or are all of it. */
const saysAlone = (text: string) =>
  spelled(text).flatMap((one) => [...one.replaceAll(GAP, "").split(/[^\p{L}]+/u), lettersOf(one)].flatMap((word) => [word, word.replace(/^x{2,}|x{2,}$/g, "")]).flatMap(cut).filter((word) => ALONE.has(word)));

/** Each letter with the number of its word. -1 is a digit that is read as a letter. */
type Letter = { letter: string; word: number };
/** Letters that repeat, `from` times or more, stand `most` times. */
const squeezed = (all: Letter[], from: number, most: number) => {
  const out: Letter[] = [];
  for (let i = 0; i < all.length; ) {
    let end = i + 1;
    while (all[end]?.letter === all[i]!.letter) end++;
    out.push(...all.slice(i, end - i >= from ? i + most : end));
    i = end;
  }
  return out;
};

/**
 * Whether the bad word from `start` to `end` is only there because two words meet, as in Pen_Island. Both need 3 letters, and one of them 5. It is not when it is made of digits, of three words, nearly all of it stands in one of them (Nigge_Rob),
 * nearly nothing is left of the two (Arsc_Hloch), or people write it as two words.
 */
function onlyMeets(all: Letter[], start: number, end: number) {
  const inside = all.slice(start, end);
  const [first, last] = [inside[0]!.word, inside.at(-1)!.word];
  const [here, there] = [first, last].map((word) => inside.filter((one) => one.word === word).length) as [number, number];
  const [one, other] = [first, last].map((word) => all.filter((letter) => letter.word === word).length) as [number, number];
  return (
    first !== last && first >= 0 && last >= 0 && here + there === inside.length &&
    Math.max(here, there) * 5 <= inside.length * 3 &&
    Math.min(one, other) >= 3 && Math.max(one, other) >= 5 && one + other - inside.length >= 2 &&
    !((start === 0 || all[start - 1]!.word !== first) && TWO_WORDS.test(inside.map(({ letter }) => letter).join("")))
  );
}

/** Whether a name is fine without its honest words: no other bad word, and none that hides in digits, breaks or capitals beside them (Bitch_b1tch, cuntpenis, Grape_R4pe). */
const isElseFine = (name: string) =>
  [apart(name), loud(name)].some((text) => {
    const rest = text.replace(STANDS, "_");
    return rest !== text && judge(rest) === null && !spelled(fold(rest)).flatMap((one) => cut(lettersOf(one))).some((letters) => OTHERS.test(letters));
  });
/** What our word list says of a name. `again`: a bad word is there only because two whole words meet, or it is also an honest one, so the AI check may look at it. */
function judge(name: string): "bad" | "again" | null {
  if (CODES.test(plainDigits(name))) return "bad";
  const alone = [...new Set([name, apart(name), loud(name), gathered(name), apart(gathered(name))].map(fold).flatMap(trimmed))].flatMap(saysAlone);
  if (!alone.every((word) => HONEST.includes(word))) return "bad";
  const text = fold(apart(name));
  let [meets, honest] = [false, alone.length > 0];
  for (const one of spelled(text)) {
    let word = 0;
    const all: Letter[] = [];
    for (let i = 0; i < one.length; i++) if (/\p{L}|\p{Cs}/u.test(one[i]!)) all.push({ letter: one[i]!, word: /\p{Nd}/u.test(text[i]!) ? -1 : word });
      else word++;
    for (const some of [all, squeezed(all, 3, 2), squeezed(all, 3, 1), squeezed(all, 2, 1)]) {
      const letters = some.map(({ letter }) => letter).join("");
      for (let from = 0, found; (found = ANYWHERE.exec(letters.slice(from))); from += found.index + 1) {
        if (onlyMeets(some, from + found.index, from + found.index + found[0].length)) meets = true;
        else if (HONEST.includes(found[0])) honest = true;
        else return "bad";
      }
    }
  }
  if (honest) return isElseFine(name) ? "again" : "bad";
  return meets ? "again" : null;
}

/** The form of a name that we keep, before any check. */
export const formOf = (sent: string) =>
  // Joiners go: they are invisible, and two names must not look the same and differ.
  // Phones type U+2019, Ukrainian keyboards can type U+02BC, and Hawaiian and Uzbek names have U+02BB: one apostrophe, so one name.
  sent.normalize("NFKC").replace(/[\u200c\u200d]/g, "").replace(/[\u2019\u02bb\u02bc]/g, "'").replace(/ +/g, " ").trim();

/** What may stand in a name, besides a space where the settings allow one. Combining marks stay with letters, because Hindi and Thai need them. */
const MAY = { plain: /^[\p{L}\p{M}\p{Nd}_ ]+$/u, marks: /^[\p{L}\p{M}\p{Nd}_' -]+$/u, english: /^[A-Za-z0-9_ ]+$/ };
export type NameCharacters = keyof typeof MAY;

/** `spaces`: one may stand between two words. `allow`: exact names that skip our word list, and never the form. */
export type NameRules = { longest?: number; spaces?: boolean; characters?: NameCharacters; allow?: string[] };

/** The name in the form that we keep, or why not. `again`: the AI check may still let it show. */
export function checkName(sent: string, { longest = 20, spaces = false, characters = "plain", allow = [] }: NameRules = {}): { name: string } | { why: NameWhy; again?: true } {
  const name = formOf(sent);
  const length = [...name].length;
  if (length < 1 || length > longest) return { why: "length" };
  const letters = name.match(/\p{L}/gu)?.join("");
  // No space: most full real names have one. No @ . : or /, so no email, web address or IP address fits.
  // A mark at the start would sit on whatever a page shows before the name.
  if (!letters || !MAY[characters].test(name) || (!spaces && name.includes(" ")) || /\p{Default_Ignorable_Code_Point}|(^| )\p{M}|\p{M}{4}/u.test(name)) return { why: "characters" };
  if (!ONE_SCRIPT.some((script) => script.test(letters))) return { why: "characters" };
  if ((name.match(/\p{Nd}/gu)?.length ?? 0) > 5) return { why: "digits" };
  const bad = judge(name);
  if (!bad || allow.some((one) => formOf(one) === name)) return { name };
  return { why: "word", ...(bad === "again" && { again: true as const }) };
}

/**
 * More letters that look like a plain Latin one, only for `sameName`. The word test must not read Cyrillic or Greek so: Ксения would suffer.
 * Where only the capital looks the same, the small letter stands here too, because a key has no capitals.
 */
const ALIKE = {
  a: "αа", b: "βвь", c: "ϲ", d: "ðɖԁ", e: "εɛ", f: "ғ", g: "ց", h: "ηнһհɦ", i: "ιӏ", j: "ј", k: "κкĸ", l: "ɭƚɫ", m: "μм", n: "νոŋƞɲɳ", o: "οօɔ", p: "ρƥ", q: "զԛ",
  r: "ɾɽɍ", s: "ʂ", t: "τтƭʈ", u: "սʊ", w: "ωԝ", x: "χ", y: "υуүƴɣ", z: "ζʐƶ", г: "γ", п: "π", ф: "φ", σ: "ς", 3: "з",
  // Japanese letters beside the Chinese ones, and one that both kinds of Japanese letters share.
  口: "ロ", 力: "カ", 二: "ニ", 夕: "タ", 工: "エ", 卜: "ト", 八: "ハ", 一: "ー", へ: "ヘ",
};
const PLAIN = new Map([...LATIN, ...Object.entries(ALIKE).flatMap(([plain, looks]) => [...looks].map((look) => [look, plain] as const))]);
const SPLIT = { æ: "ae", œ: "oe", ß: "ss", ǁ: "ll", ǀ: "l", ǃ: "l" } as Record<string, string>;

/**
 * What a name is compared by: two names with one key count as the same name. A wrong match costs little, because the later player only shows a number.
 * The marks of Japanese, Hindi and Thai stay, because they change the word.
 * shortcut: a change of this table means that all stored keys are worked out again.
 */
export const sameName = (name: string) =>
  plainDigits(name.normalize("NFKD").toLowerCase())
    .replace(/(?=[\p{M}\p{Lm}])[\p{scx=Inherited}\p{scx=Latin}\p{scx=Greek}\p{scx=Cyrillic}\p{scx=Hebrew}\p{scx=Arabic}]/gu, "")
    .replace(/[_' -]/g, "")
    .replace(/\p{L}/gu, (letter) => SPLIT[letter] ?? PLAIN.get(letter) ?? letter)
    .replace(/[i1]/g, "l")
    .replaceAll("0", "o")
    .replaceAll("rn", "m")
    .replaceAll("vv", "w")
    .normalize("NFC");

/** Whether a name has a word that the developer refuses: 4 letters or more anywhere, and a shorter one only as a whole word. */
export function ownWord(name: string, refuse: string[]) {
  const key = sameName(name);
  const words = new Set([key, ...[name, apart(name)].flatMap((text) => text.split(/[^\p{L}\p{M}\p{Nd}]+/u)).flatMap((word) => [word, word.replace(/^\p{Nd}+|\p{Nd}+$/gu, "")]).map(sameName)]);
  return refuse.map((word) => ({ word: sameName(word), length: [...word.trim()].length })).some(({ word, length }) => word && (length < 4 ? words.has(word) : key.includes(word)));
}
