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

/**
 * The names that we block as long as the developer takes none out: words of English, German, French, Spanish, Italian, Portuguese, Dutch, Polish and Turkish, by what they are.
 * The page of the settings shows them all. The website and the docs name the groups only, because the words are ugly. No brands, and of real people only those of history that are here.
 * `anywhere`: refused wherever it stands. Only a stem that sits in no ordinary word or name belongs here.
 * `alone`: refused as a whole word only, because it sits inside honest words and names (Cassandra, Matsushita, Supaporn, Nazir). It is no first or family name that we know. A swear word that is also a name stays out, such as "kurwa" (a twin in Tanzania) and "buceta" (a family in Spain), or "ibne" (son of, in Urdu names: Ibne Safi). Mind that l passes for i: "viado" would refuse Vlado.
 * `whole`: refused only when it is the whole name, because in a longer one it is honest: SolarSystem, Joe_Root.
 */
const GROUPS = [
  {
    key: "staff",
    title: "Pretending to be staff",
    anywhere:
      "scoreroost helpdesk customersupport customerservice customercare techsupport technicalsupport supportteam supportstaff officialsupport communitymanager staffmember " +
      "adminteam modteam moderatorteam gameadmin serveradmin superadmin sysadmin systemadmin webmaster " +
      "kundenservice kundendienst kundensupport serviceclient soporteoficial soportetecnico suportetecnico atencionalcliente atendimentoaocliente servizioclienti assistenzaclienti klantenservice klantendienst obslugaklienta musterihizmetleri",
    alone:
      "admin administrator moderator official support staff developer " + // Not the plurals, as in KingOfAdmins. Not `dev`, a first name in India, and not `mod`, a changed game. Not "gamemaster" either: whoever leads a round at a table is one.
      "administrateur administratrice moderateur moderatrice officiel developpeur mitarbeiter offiziell entwickler " +
      "administrador administradora moderador moderadora oficial soporte desarrollador amministratore amministratrice moderatore supporto sviluppatore " +
      "suporte desenvolvedor beheerder medewerker ontwikkelaar officieel moderatorka oficjalny oficjalna wsparcie yonetici gelistirici",
    whole: "",
  },
  {
    key: "system",
    title: "Words of the system",
    anywhere: "",
    alone: "",
    whole:
      "system server owner root null undefined everyone everybody unknown superuser sysop localhost noreply postmaster hostmaster mailerdaemon security billing " +
      "systemmessage servermessage gamemessage notification notifications announcement announcements automated deleted deleteduser deletedplayer removeduser unknownuser unknownplayer banneduser " +
      "login password verification verified payment payments refund refunds help contact",
  },
  {
    key: "insult",
    title: "Insults and swear words",
    anywhere:
      "fuck bullshit shithead dipshit dogshit horseshit shitface dumbass cuntface twatface asshole arsehole bitch whore cocksuck dickhead douchebag scumbag wankstain " +
      "arschloch arschgeige arschgesicht arschkriecher fickdich scheisskerl scheisse wichser hurensohn hurenkind fotze schlampe missgeburt miststuck drecksau dreckskerl hackfresse verpissdich " +
      "putain filsdepute connard connasse encule niquetamere niquetarace trouduc tagueule pouffiasse " +
      "mierda cabron pendejo gilipollas hijodeputa hijadeputa hijoputa chupapollas mamahuevo mamaguevo " +
      "vaffanculo testadicazzo testadiminchia rottinculo pezzodimerda porcodio porcamadonna " +
      "filhodaputa filhadaputa vaitefoder vaisefoder vaitomarnocu " +
      "klootzak klootviool kutwijf kankerlijer kankerhoer teringlijer tyfuslijer hoerenzoon hoerenjong godverdomme " +
      "spierdalaj wypierdalaj skurwysyn skurwiel " +
      "orospucocugu gotveren pezevenk gerizekali aminakoyayim aminakoyim",
    alone:
      "ass shit shits shitty shitter cunt cunts twat twats wank wanker wankers wanking slut sluts slutty skank skanks bellend bollocks asshat asswipe shitbag shitbags shithole shitholes shitlord shitlords shitstain shitstains shitbrain shitbrains arseface knobhead dumbshit batshit stfu gtfo eatshit " +
      "arsch fick ficken ficker fickt gefickt hure nutte wixer wixxer spast spasti " +
      "salope salopes salopard salaud salauds merde merdeux merdique batard pute putes nique niquer couille couilles branleur branleurs petasse petasses enfoire enfoires grognasse " +
      "pendeja pendejas puta putas puto putos putita putitas joder chinga chingar chingada chingado chingadera zorra zorras cojones cojudo culero culeros pelotudo pelotuda malparido malparida gonorrea culiao " +
      "fanculo cazzo cazzi cazzone stronzo stronza stronzi coglione coglioni minchia merda puttana puttane mignotta diocane dioporco " +
      "caralho caralhos fodase fodido fodida cuzao arrombado arrombada desgracado punheteiro putaria puteiro " +
      "kanker pierdol pierdole pierdolony pierdolona kurwy chujowy pizda jebac jebany jebana jebane dziwka dziwki kutasiarz gowno " +
      "siktir siktirgit orospu kahpe serefsiz surtuk sikerim sikeyim",
    whole: "",
  },
  {
    key: "sexual",
    title: "Sexual words",
    anywhere:
      "cumshot cumslut pornhub childporn kidporn kiddieporn penis vagina clitoris blowjob handjob rimjob footjob titjob boobjob jizz dildo hentai jailbait buttplug butthole buttsex deepthroat " +
      "masturbat ejaculat cunnilingus fellatio bestiality zoophil necrophil pedophile paedophile pedofil padophil childmolester " +
      "arschfick kinderficker schwanzlutscher branlette pijpbeurt",
    alone:
      "tit tits titty titties boobs anal cum cock cocks porn porno pornos pornstar pornstars pedo pedos pussy pussies milf milfs clit clits scrotum testicle testicles vulva orgy orgies nudes strapon upskirt orgasm orgasms orgasmic cumdump cumdumpster cumbucket lolicon lolicons shotacon shotacons analsex bukkake gangbang gangbangs bdsm incest camgirl dickpic dickpics dicksucker jerkoff phallus queef rectum pubes prostitute prostitutes molester molesters " +
      "titten titte pimmel bumsen wichsen chatte chattes nichons sodomie suceuse partouze partouzes polla follar follando follada tetas culo chupamela pajillero " +
      "pompino pompinara sborra sborrata xoxota piroca punheta siririca neuken geneukt cipka cipki ruchanie yarrak amcik",
    whole: "",
  },
  {
    key: "hate",
    title: "Hate",
    anywhere:
      "nigger nigga faggot towelhead jigaboo porchmonkey zipperhead chingchong kukluxklan whitepower whitepride whitetrash whitesupremac ethniccleansing hitler siegheil holohoax holocaust auschwitz schutzstaffel waffenss hakenkreuz untermensch " +
      "schwuchtel judensau judenschwein auslanderraus schlitzauge kummelturke tarlouze bougnoule chinetoque salejuif maricon culattone sporcoebreo zwartjoekel kutmarokkaan kankerjood czarnuch zydokomuna",
    alone:
      "retard retards retarded fag fags faggy raghead ragheads nazi nazis nazism kkk chink chinks spic spics tranny trannies shemale shemales wetback wetbacks beaner beaners pikey pikeys niglet niglets negroid mongoloid spastic spastics libtard libtards racewar thirdreich neonazi neonazis zyklonb gaschamber gaschambers " + // Not `kike`, a short form of Enrique, and not `gook`, a family name in Korea.
      "neger negern kanake kanaken gouine gouines bamboula sudaca sudacas negrata negratas frocio froci negraccio paneleiro paneleiros sapatao pede flikkers ciapaty ciapaci ibneler",
    whole: "",
  },
  {
    key: "violence",
    title: "Violence and threats",
    anywhere:
      "killyourself killurself hangyourself shootyourself neckyourself drinkbleach gasthejew gasjews killjew killalljew killgays killmuslims deathtojews jebaczydow schoolshoot massshoot massmurder childkiller suicidebomb " +
      "bringdichum hangdichauf vergewaltig suicidetoi estuprador pleegzelfmoord zabijsie gwalciciel kendinioldur tecavuzcu",
    alone: "rape raped raping rapist rapists kys killblacks killthejews genocide beheading lynching jihadist jihadists vergasen violeur violeurs violador violadores stupratore stupratori ammazzati verkrachter",
    whole: "",
  },
] as const;
const listOf = (text: string) => text.split(" ").filter(Boolean);
/** The defaults for people: each group with its words. `whole`: they count only as the whole name. */
export const BLOCKED = GROUPS.map(({ key, title, anywhere, alone, whole }) => ({ key, title, whole: !!whole, words: [anywhere, alone, whole].flatMap(listOf).sort() }));
/** The groups in a sentence, for the docs, which never print the words. */
export const BLOCKED_KINDS = BLOCKED.map(({ title }) => title[0]!.toLowerCase() + title.slice(1)).join(", ").replace(/, ([^,]+)$/, " and $1");
const DEFAULTS = new Set(BLOCKED.flatMap(({ words }) => words));
/** Whether a text is one of the defaults, as the list writes it. */
export const isDefault = (word: string) => DEFAULTS.has(word);
export const DEFAULTS_COUNT = DEFAULTS.size;

const wordsOf = (kind: "anywhere" | "alone" | "whole") => GROUPS.flatMap((group) => listOf(group[kind]));
/** What people also write as two words, with an `s` behind it too. So Dick_Heads is no accident of two honest words. */
const TWO_WORDS =
  /^(dickhead|shithead|towelhead|zipperhead|whitep(ower|ride)|whitetrash|(blow|hand|rim|foot|boob|tit)job|arsehole|butt(plug|hole)|deepthroat|killyourself|siegheil|hurensohn|hurenkind|missgeburt|helpdesk|customer(support|service|care)|(tech|technical|official)support|support(team|staff)|communitymanager|staffmember|(admin|mod|moderator)team|(game|server|super|system)admin|(school|mass)shoot|massmurder|childkiller|porchmonkey|kunden(service|dienst|support)|klanten(service|dienst))$/;
/**
 * Words of the list that are also honest somewhere: late in French, with in Romanian, a town, a bird, a role in a team. The AI check may look again at a name whose only fault is one of them.
 * A word belongs here only when the model knows its bad side, and when a good name has a real chance to show. So not the German, French and Spanish ones, and no word of hate or violence.
 */
const HONEST = ["bitch", "penis", "support", "staff", "cum", "tit", "tits", "cock", "cocks", "retard", "retards", "pussy"];
/** What follows a stem in an honest name, in the same word: Dildora, and not Dildo_Rape. */
const NOT_BEFORE: Record<string, string> = { dildo: "ra" };

const NEVER = "(?!)"; // Of an empty list. An empty pattern would find itself everywhere.
/** The list as patterns, without the defaults that the developer took out. */
function patterns(unblock: string[]) {
  const left = (words: string[]) => words.filter((word) => !unblock.includes(word));
  const [anywhere, alone, honest] = [left(wordsOf("anywhere")), left(wordsOf("alone")), left(HONEST)];
  const [stems, words] = [honest.filter((word) => anywhere.includes(word)), honest.filter((word) => !anywhere.includes(word))];
  return {
    anywhere: new RegExp(anywhere.join("|") || NEVER),
    alone: new Set(alone),
    whole: new Set(left(wordsOf("whole"))),
    honest: new Set(honest),
    /** Where an honest one stands in plain letters: a stem anywhere, as in Bitche57, and the others only as a whole word. */
    stands: new RegExp([...stems.map((word) => `${word}(?:es)?`), ...words.map((word) => `(?<!\\p{L})${word}(?!\\p{L})`)].join("|") || NEVER, "giu"),
    /** The other whole words, wherever they stand. Too much for an honest name, and right for one that already has a bad word. */
    others: new RegExp(alone.filter((word) => word.length > 3 && !honest.includes(word)).join("|") || NEVER),
  };
}
type Patterns = ReturnType<typeof patterns>;
/** A name is checked on each event that has one, so the patterns of the last few sets stay. One object has one app, and seldom more than one set. */
const KEPT = new Map<string, Patterns>();
const MOST_KEPT = 8;
function patternsFor(unblock: string[]) {
  const key = [...unblock].sort().join(" ");
  const kept = KEPT.get(key);
  if (kept) return kept;
  if (KEPT.size >= MOST_KEPT) KEPT.delete(KEPT.keys().next().value!);
  const made = patterns(unblock);
  KEPT.set(key, made);
  return made;
}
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
/** A text as the word test reads it, without breaks: what the search of the page compares, so that it finds a default however a person types it. */
export const plainOf = (text: string) => asLetters(fold(text)).replace(/[^\p{L}\p{Nd}]+/gu, "");
/** Digits around a word can be there for decoration: sh1t99. */
const trimmed = (text: string) => ["", "(?![\\p{L}\\p{Nd}])", "(?<![\\p{L}\\p{Nd}])"].map((end, i) => (i ? text.replace(new RegExp(i === 1 ? `\\p{Nd}+${end}` : `${end}\\p{Nd}+`, "gu"), "") : text));

/** One word in the ways that it can be read: without the x around it, and with fewer of a letter that repeats. */
const waysOf = (word: string) => [word, word.replace(/^x{2,}|x{2,}$/g, "")].flatMap(cut);
/** The bad words that stand in it as a whole word, or are all of it. */
const saysAlone = (text: string, { alone, whole }: Patterns) =>
  spelled(text).flatMap((one) => [
    ...one.replaceAll(GAP, "").split(/[^\p{L}]+/u).flatMap(waysOf).filter((word) => alone.has(word)),
    ...waysOf(lettersOf(one)).filter((word) => alone.has(word) || whole.has(word)),
  ]);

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
const isElseFine = (name: string, list: Patterns) =>
  [apart(name), loud(name)].some((text) => {
    const rest = text.replace(list.stands, "_");
    return rest !== text && judge(rest, list) === null && !spelled(fold(rest)).flatMap((one) => cut(lettersOf(one))).some((letters) => list.others.test(letters));
  });
/** What our word list says of a name. `again`: a bad word is there only because two whole words meet, or it is also an honest one, so the AI check may look at it. */
function judge(name: string, list: Patterns): "bad" | "again" | null {
  if (CODES.test(plainDigits(name))) return "bad";
  const alone = [...new Set([name, apart(name), loud(name), gathered(name), apart(gathered(name))].map(fold).flatMap(trimmed))].flatMap((text) => saysAlone(text, list));
  if (!alone.every((word) => list.honest.has(word))) return "bad";
  const text = fold(apart(name));
  let [meets, honest] = [false, alone.length > 0];
  for (const one of spelled(text)) {
    let word = 0;
    const all: Letter[] = [];
    for (let i = 0; i < one.length; i++) if (/\p{L}|\p{Cs}/u.test(one[i]!)) all.push({ letter: one[i]!, word: /\p{Nd}/u.test(text[i]!) ? -1 : word });
      else word++;
    for (const some of [all, squeezed(all, 3, 2), squeezed(all, 3, 1), squeezed(all, 2, 1)]) {
      const letters = some.map(({ letter }) => letter).join("");
      for (let from = 0, found; (found = list.anywhere.exec(letters.slice(from))); from += found.index + 1) {
        const [start, end] = [from + found.index, from + found.index + found[0].length];
        const next = NOT_BEFORE[found[0]];
        if (next && [...next].every((letter, i) => some[end + i]?.letter === letter && some[end + i]!.word === some[end - 1]!.word)) continue;
        if (onlyMeets(some, start, end)) meets = true;
        else if (list.honest.has(found[0])) honest = true;
        else return "bad";
      }
    }
  }
  if (honest) return isElseFine(name, list) ? "again" : "bad";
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

/** `spaces`: one may stand between two words. `allow`: exact names that skip our word list, and never the form. `unblock`: the defaults that count nowhere. */
export type NameRules = { longest?: number; spaces?: boolean; characters?: NameCharacters; allow?: string[]; unblock?: string[] };

/** The name in the form that we keep, or why not. `again`: the AI check may still let it show. */
export function checkName(sent: string, { longest = 20, spaces = false, characters = "plain", allow = [], unblock = [] }: NameRules = {}): { name: string } | { why: NameWhy; again?: true } {
  const name = formOf(sent);
  const length = [...name].length;
  if (length < 1 || length > longest) return { why: "length" };
  const letters = name.match(/\p{L}/gu)?.join("");
  // No space: most full real names have one. No @ . : or /, so no email, web address or IP address fits.
  // A mark at the start would sit on whatever a page shows before the name.
  if (!letters || !MAY[characters].test(name) || (!spaces && name.includes(" ")) || /\p{Default_Ignorable_Code_Point}|(^| )\p{M}|\p{M}{4}/u.test(name)) return { why: "characters" };
  if (!ONE_SCRIPT.some((script) => script.test(letters))) return { why: "characters" };
  if ((name.match(/\p{Nd}/gu)?.length ?? 0) > 5) return { why: "digits" };
  const bad = judge(name, patternsFor(unblock));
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
