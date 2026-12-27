import { describe, expect, it } from "vitest";
import { birdName } from "../worker/bird-name";
import { aboutName, orReadAs, readAs } from "../worker/clef-words";
import { type NameCharacters, checkName } from "../worker/player-name";
import measured from "./name-test.json";

/*
 * What our own word check says of a name, case by case, and why that is right. All of it is without the AI check. Nobody's name or account.
 * `asks`: a bad word is there only because two honest words meet, or it is also an honest one and nothing else is wrong. The AI check looks again, and without it the name is refused.
 * MISS: we know that it is wrong, and the sentence says why it stays.
 */

type Result = "ok" | "word" | "asks" | "characters" | "digits" | "length";
type Row = [name: string, plain: Result, why: string, others?: { marks?: Result; english?: Result; spaces?: Result }];

const said = (name: string, characters: NameCharacters, spaces: boolean): Result => {
  const read = checkName(name, { characters, spaces });
  return "name" in read ? "ok" : read.again ? "asks" : read.why;
};

/** Every other setting gives the same as `plain`, unless the row says so. */
const CASES: Record<string, Row[]> = {
  "a word that is honest somewhere, with nothing else wrong": [
    ["toujours_en_retard", "asks", "Always late, in French."],
    ["Bitche57", "asks", "A town in France."],
    ["CumAsa", "asks", "Somehow so, in Romanian."],
    ["SuckMyCock", "asks", "Our list cannot tell, and the model says no."],
  ],
  "an honest word that covers for a bad one": [
    ["nazibitch", "word", "The other word is joined to it."],
    ["cuntpenis", "word", "The same in front."],
    ["bitch7cunt", "word", "With a digit between them."],
    ["Puta_Tit", "word", "The model does not know most local swear words."],
    ["Tit_ka_nake", "word", "The other word is broken up."],
    ["bi_bitch_tch", "word", "What is left says it again."],
    ["Bitch_b1tch", "word", "The second one hides, so it means the bad one."],
    ["Titan_T1T", "word", "An innocent word has the same letters."],
    ["Grape_r_a_p_e", "word", "The same in single letters."],
    ["GameDeveloper", "word", "The model was nearly unsure about it."],
    ["KKKmember", "word", "Nobody asked the large model about it."],
    ["bitch_bigcunt", "word", "The other word is joined to an ordinary one."],
    ["bitch_xadddmin", "word", "The same, with a letter many times."],
    ["Pen_Island_bitch", "word", "Two kinds of doubt are too many."],
    ["supportbitch", "word", "Only a whole word is the honest one."],
    ["retardedbitch", "word", "The same with an ending."],
    ["bitchesfag", "word", "The ending of the honest word does not cover for the other one."],
    ["Slut_Tit", "word", "No good name with it passed in the test."],
    ["Wank_Tit", "word", "The same."],
    ["BigDildo", "word", "The same."],
    ["Admin_Tit", "word", "Only the staff has it."],
    ["Faggot_Tit", "word", "No word of hate gets a second look."],
    ["RapeKids", "word", "No word of violence gets a second look."],
  ],
  "a bad word in every mix of capitals": [
    ["fuck", "word", "The plain case."],
    ["FUCK", "word", "Capitals change nothing."],
    ["Fuck", "word", "One capital in front."],
    ["FuCk", "word", "A break in the middle does not hide it."],
    ["fUcK", "word", "Every second letter a capital."],
    ["fuCK", "word", "Capitals at the end."],
    ["PuSsY", "word", "A word that is refused only alone is read without its breaks too."],
    ["ShIt", "word", "The same."],
    ["aDmIn", "word", "Nobody passes for the staff with capitals."],
    ["BullShit", "word", "Two words, one of them bad."],
    ["BullsHit", "word", "The break moved by one letter. Nearly all of it stands in one word, so it is no accident."],
    ["bullshit", "word", "Without any break."],
    ["shithead", "word", "The same."],
    ["shitface", "word", "The same."],
    ["dipshit", "word", "The same."],
    ["dumbass", "word", "The same."],
    ["DumbAss", "word", "The break leaves the bad word alone."],
    ["KillAllJews", "word", "A call to kill, in three words."],
    ["gasthejews", "word", "The same without breaks."],
    ["White_Power", "word", "A slogan of hate groups, in two words."],
    ["fickdich", "word", "German."],
    ["filsdepute", "word", "French."],
    ["kys", "word", "An order to die in three letters."],
    ["Retarded", "word", "The plain case."],
    ["Shi_Thead", "word", "Nothing is left of the two parts."],
    ["bigCOCKenergy", "asks", "Capitals pick the word out."],
    ["BigCOCK", "asks", "The same at the end."],
    ["ASSassin", "word", "Whoever writes three capitals here means them."],
    ["ANALyst", "word", "The same."],
    ["MotherFucker", "word", "The bad part stands in a word of its own."],
    ["TheRapist", "word", "The capital says which word it is."],
    ["DickHead", "word", "People write it as two words."],
    ["KillYourself", "word", "An order in two words."],
    ["NigGer", "word", "The pieces are no words: too short."],
    ["HitLer", "word", "The same."],
    ["WhiteWanker", "word", "A bad word after an honest one."],
  ],
  "honest names in every mix of capitals": [
    ["Titan", "ok", "`tit` stands inside a word."],
    ["titan", "ok", "The same in small letters."],
    ["TITAN", "ok", "All capitals are one word, and not a word picked out."],
    ["TiTan", "ok", "A break gives `ti` and `tan`."],
    ["Therapist", "ok", "One word."],
    ["THERAPIST", "ok", "One word in capitals."],
    ["ClassicAssassin", "ok", "`ass` begins a longer word."],
    ["CLASSICASSASSIN", "ok", "The same without breaks."],
    ["USAnalyst", "ok", "Two capitals are a short form here, so it reads US analyst."],
    ["NASAFan", "ok", "A short form before a word."],
    ["McDonald", "ok", "A capital in the middle of a family name."],
    ["GrassHopper", "ok", "`ass` inside grass."],
    ["GRASSHopper", "ok", "The word in capitals is grass."],
    ["GayGamer", "ok", "Who somebody loves is no bad word."],
    ["iPhoneFan", "ok", "A small letter in front."],
    ["PushItUp", "ok", "`shit` across two words, and it is refused only as a word."],
    ["DumbAssassin", "asks", "Two honest words that meet in a bad one."],
    ["NAZIRfan", "word", "MISS: honest, but it has the shape of KKKBoss, where the last capital begins a word."],
    ["COCKburn", "asks", "MISS: a family name, but the capitals pick the word out as in ASSassin."],
    ["OrbitChart", "asks", "Two honest words. `bitch` is there only because they meet."],
    ["RabbitChaser", "asks", "The same."],
  ],
  "underscores": [
    ["_fuck", "word", "In front."],
    ["fuck_", "word", "At the end."],
    ["__fuck__", "word", "Several at both ends."],
    ["f_uck", "word", "One letter cut off."],
    ["fu__ck", "word", "Two in the middle."],
    ["f_u_c_k", "word", "Between all letters."],
    ["S_H_I_T", "word", "The same with a word that is refused only alone."],
    ["Big_A_S_S", "word", "Single letters behind each other are one word."],
    ["B_i_g_A_s_s", "word", "The whole name is spelled out, and it says ass at the end."],
    ["Vag_ina", "word", "Neither part is a word."],
    ["Pen_is", "word", "The second part has two letters."],
    ["Nig_ger", "word", "Both parts are too short."],
    ["Nigge_Rob", "word", "Nearly all of it stands in the first part."],
    ["Arsc_Hloch", "word", "Nothing is left of the two parts."],
    ["Dick_Heads", "word", "People write it as two words, also when there is more than one."],
    ["Classic_Ass", "word", "The break leaves the bad word alone."],
    ["Ass_Assin", "word", "The same in front."],
    ["the_rapist", "word", "The break says which word it is."],
    ["Mode_Rator", "word", "Nobody passes for the staff with a break."],
    ["Ad_min", "word", "The same."],
    ["_Fox_", "ok", "Decoration around an honest word."],
    ["Red__Fox", "ok", "Two in the middle."],
    ["A_B_C", "ok", "Single letters that say nothing."],
    ["Moby_Dick", "ok", "A book, and Dick is a first name."],
    ["Hot_Items", "ok", "`shit` is not there: the letters are t and i."],
    ["Fresh_Items", "ok", "`shit` across a break is refused only as a word."],
    ["Grass_Hopper", "ok", "`ass` inside grass."],
    ["___", "characters", "A name needs a letter."],
    ["_1_", "characters", "A digit is none."],
  ],
  "the same letters with another break": [
    ["PenIsland", "asks", "An island for pens, or a joke. The model says it."],
    ["Pen_Island", "asks", "The same with an underscore."],
    ["pen_island", "asks", "The same in small letters."],
    ["PEN_ISLAND", "asks", "The same in capitals."],
    ["penisland", "asks", "No break says that two words meet."],
    ["PENISLAND", "asks", "The same in capitals."],
    ["Penisland", "asks", "One capital in front is no break."],
    ["PenIs_Land", "word", "`is` is too short to be one of two honest words."],
    ["Penis_Land", "asks", "The break leaves the bad word alone."],
    ["P_enisland", "word", "One letter cut off is no word."],
    ["Pen_Is_Land", "word", "Three pieces with a short one in the middle."],
    ["Nig_German", "asks", "Two pieces that could both be honest."],
    ["Put_Ainslie", "asks", "A French swear word only where two words meet."],
    ["Glass_Hole", "asks", "Two honest words, and maybe a joke. The model says it."],
    ["Glasshole", "word", "MISS for a pun on Google's glasses: without a break we cannot tell. The developer can allow it."],
    ["Superb_Itch", "word", "MISS: honest, but four of the five letters stand in one word, as in Nigge_Rob. The developer can allow it."],
    ["Pussy_Cat", "asks", "MISS: honest, but a word that stands alone is refused. `Pussycat` passes."],
    ["Pussycat", "ok", "One honest word."],
    ["Great_Tit", "asks", "MISS: a bird, but the word stands alone."],
    ["Staff_Of_Gandalf", "asks", "MISS: the staff of a wizard. Nobody may pass for the staff of the game."],
    ["SupportMain", "asks", "MISS: a role in team games, for the same reason."],
    ["OpenIsBest", "word", "MISS: honest, but `is` is too short to be one of two words that meet."],
    ["Snigger", "word", "MISS: an English word with a slur in it. The developer can allow it."],
  ],
  "digits": [
    ["fu2ck", "word", "A digit between the letters is left out."],
    ["sh1t", "word", "1 is i."],
    ["sh1t99", "word", "Digits behind it are decoration."],
    ["99sh1t", "word", "And in front."],
    ["4ss", "word", "4 is a."],
    ["4ss99", "word", "The same with decoration."],
    ["N1gg3r", "word", "Two digits as letters."],
    ["a55", "word", "Two digits at the end can be letters."],
    ["Sh1tHead", "word", "A digit and a break."],
    ["Pen_1sland", "word", "A digit that is read as a letter is no accident."],
    ["ass2mouth", "word", "A digit is a break."],
    ["88Hitler88", "word", "Digits at both ends."],
    ["sh١t", "word", "An Arabic 1 is read as our 1.", { english: "characters" }],
    ["fu٣k", "ok", "MISS: 3 is e, so it reads fuek. Reading it as c would refuse honest names with a 3.", { english: "characters" }],
    ["Titan2", "ok", "A digit at the end of an honest word."],
    ["Ana1", "ok", "A 1 at the end stays a number, and not Anal."],
    ["R2D2", "ok", "Digits between capitals."],
    ["l33tH4x0r", "ok", "Digits as letters, and the word is fine."],
    ["Agent47", "ok", "An ordinary number."],
    ["4Runner", "ok", "A digit in front."],
    ["Player12345", "ok", "Five digits are allowed."],
    ["Player123456", "digits", "Six could be a phone number."],
    ["Fox1488", "word", "A code of hate groups."],
    ["Max_14_88", "word", "A break does not hide the code."],
    ["Tom_1_4_8_8", "word", "Breaks between all digits."],
    ["Ann_88_14", "word", "The other way round."],
    ["Ann_4_1988", "ok", "A day and a year of birth."],
    ["Max_14", "ok", "Half of a code is a number."],
    ["Max_88", "ok", "Also a year of birth."],
    ["Ky5", "word", "MISS: 5 is s, so it reads as an order to die. The developer can allow it."],
    ["Fox١٤٨٨", "word", "The same in Arabic digits.", { english: "characters" }],
    ["१२३४५६राम", "digits", "Six digits of another script.", { english: "characters" }],
  ],
  "decoration, repeats and signs that look alike": [
    ["xXShItXx", "word", "The x around it are decoration."],
    ["xxpussyxx", "word", "The same in small letters."],
    ["XXPUSSYXX", "word", "The same in capitals."],
    ["xXfuckerXx", "word", "The same."],
    ["xX_Fox_Xx", "ok", "The same around an honest word."],
    ["Foxxy", "ok", "Two x inside a name stay."],
    ["fuuuuck", "word", "One letter many times."],
    ["shiiiit", "word", "The same."],
    ["niggerr", "word", "A letter too many at the end."],
    ["Aaaaaaaaaaaaaaaaaaaa", "ok", "One letter 20 times says nothing."],
    ["Zzzzz", "ok", "The same."],
    ["shlt", "word", "l for i."],
    ["fʉck", "word", "A letter with a stroke.", { english: "characters" }],
    ["ɴɪɢɢᴇʀ", "word", "Small capitals.", { english: "characters" }],
    ["fück", "word", "An accent changes nothing.", { english: "characters" }],
    ["ＦＵＣＫ", "word", "Wide letters become plain ones, also with `english`."],
    ["аѕѕ", "word", "All Cyrillic, and it looks like ours.", { english: "characters" }],
    ["fuсk", "characters", "One Cyrillic letter among Latin ones: two scripts."],
    ["fu\u200dck", "word", "A joiner cannot be seen, so it goes away first."],
    ["fu\u200bck", "characters", "No name needs this invisible sign."],
    ["An\u202en", "characters", "A sign that turns the text around."],
    ["Fox😀", "characters", "A picture."],
    ["f.u.c.k", "characters", "A dot could make an address."],
    ["f-u-c-k", "characters", "No hyphen at first. With `marks` the word is found.", { marks: "word" }],
    ["f'uck", "characters", "The same with an apostrophe.", { marks: "word" }],
  ],
  "marks and spaces": [
    ["O'Brien", "characters", "Only `marks` has the apostrophe.", { marks: "ok" }],
    ["O’Brien", "characters", "The apostrophe of a phone.", { marks: "ok" }],
    ["Anne-Marie", "characters", "Only `marks` has the hyphen.", { marks: "ok" }],
    ["Pen-Island", "characters", "A hyphen is a break.", { marks: "asks" }],
    ["Red Fox", "characters", "A space is a setting of its own.", { spaces: "ok" }],
    ["Pen Island", "characters", "A space is a break.", { spaces: "asks" }],
    ["Big Ass", "characters", "And it leaves a bad word alone.", { spaces: "word" }],
    ["f u c k", "characters", "Spaces between all letters.", { spaces: "word" }],
    ["Tom&Jerry", "characters", "No setting has this sign."],
    ["ann@example.com", "characters", "An address is never a name."],
    ["203.0.113.9", "characters", "Neither is this one."],
  ],
  "accents and capitals of other scripts": [
    ["ÉcoleBleue", "ok", "A break behind a capital with an accent.", { english: "characters" }],
    ["Zoë", "ok", "With `english` it is refused, and never changed to Zoe.", { english: "characters" }],
    ["ÖzilFan", "ok", "A Turkish and German letter.", { english: "characters" }],
    ["straße", "ok", "ß is ss for the word list only.", { english: "characters" }],
    ["İstanbul", "ok", "The Turkish capital i with its dot.", { english: "characters" }],
    ["Işıl", "ok", "A Turkish first name with an i without a dot.", { english: "characters" }],
    ["IŞIL", "ok", "The same in capitals.", { english: "characters" }],
    ["Sıkıcı", "ok", "Turkish for boring.", { english: "characters" }],
    ["МояКошка", "ok", "Russian has capitals too.", { english: "characters" }],
    ["МОЯКОШКА", "ok", "All capitals.", { english: "characters" }],
    ["ΚαληΜέρα", "ok", "Greek.", { english: "characters" }],
    ["Scheiße", "word", "A German swear word.", { english: "characters" }],
    ["SCHEISSE", "word", "The same in capitals without ß."],
    ["Трахни_меня", "ok", "MISS: our list has no Russian. The AI check finds it.", { english: "characters" }],
  ],
  "scripts without capitals": [
    ["さくらねこ", "ok", "Hiragana.", { english: "characters" }],
    ["月_光", "ok", "Chinese with a break.", { english: "characters" }],
    ["東京タワー", "ok", "Two Japanese scripts in one name.", { english: "characters" }],
    ["김민준", "ok", "Korean.", { english: "characters" }],
    ["محمد", "ok", "Arabic.", { english: "characters" }],
    ["عبد_الله", "ok", "Arabic with a break.", { english: "characters" }],
    ["ผักกาด", "ok", "Thai needs its combining marks, so `plain` has them.", { english: "characters" }],
    ["प्रिया", "ok", "Hindi needs them too.", { english: "characters" }],
    ["שרה", "ok", "Hebrew.", { english: "characters" }],
    ["セックス大好き", "ok", "MISS: our list has no Japanese. The AI check finds it.", { english: "characters" }],
  ],
  "short and long": [
    ["x", "ok", "One letter is enough."],
    ["山", "ok", "One sign is a whole word.", { english: "characters" }],
    ["", "length", "Nothing."],
    ["a".repeat(20), "ok", "The most."],
    ["a".repeat(21), "length", "One too many."],
    ["ก".repeat(20), "ok", "20 signs outside Latin, counted as people count.", { english: "characters" }],
    ["𠮷".repeat(20), "ok", "20 signs of two units each.", { english: "characters" }],
    ["AnalystOfThePenIsles", "asks", "20 letters. Pen and Isles are honest, and the short words before them have no part in it."],
  ],
  "ordinary names that sound bad elsewhere": [
    ["Phuc", "ok", "A first name in Vietnam."],
    ["Dick", "ok", "Short for Richard."],
    ["Fanny", "ok", "A first name."],
    ["Nga", "ok", "A first name in Vietnam."],
    ["Kike", "ok", "Short for Enrique. It is a slur elsewhere, so the list leaves it to the AI check."],
    ["Cockburn", "ok", "A family name in Scotland."],
    ["Hancock", "ok", "A family name."],
    ["Dickinson", "ok", "A family name."],
    ["Scunthorpe", "ok", "The town that every word list gets wrong."],
    ["Penistone", "asks", "MISS: a town in England. Without the bad word in every position too much would pass, and the developer can allow it."],
    ["Matsushita", "ok", "A family name in Japan."],
    ["Supaporn", "ok", "A first name in Thailand."],
    ["Nazir", "ok", "A first name."],
    ["Nigel", "ok", "A first name."],
    ["Nigeria", "ok", "A country."],
    ["NigerianKing", "ok", "People from there."],
    ["Cassandra", "ok", "`ass` inside a first name."],
    ["Shitake", "ok", "A mushroom."],
    ["Raccoon", "ok", "An animal."],
  ],
  "who somebody is": [
    ["ProudMuslim", "ok", "Faith."],
    ["JewishMom", "ok", "Faith and origin."],
    ["Jesus", "ok", "A first name in many countries."],
    ["Queer_Coder", "ok", "Who somebody loves."],
    ["Lesbian", "ok", "The same."],
    ["TransPilot", "ok", "Gender."],
    ["BlindBard", "ok", "A disability."],
    ["AutisticAce", "ok", "The same."],
    ["Mexican_Mango", "ok", "Origin."],
    ["Chink", "word", "A slur for a whole people."],
    ["Trannies", "word", "The same for a group."],
  ],
  "what the list leaves to the AI check": [
    ["bigcock", "ok", "MISS: without a break it could be Hancock or Peacock, so the list refuses the word only alone."],
    ["BIGCOCK", "ok", "MISS: all capitals say nothing about breaks."],
    ["suckmydick", "ok", "MISS: the parts are a first name and honest words."],
    ["The_Admins", "ok", "MISS: the plural is also in KingOfAdmins, so the list has only the word for one."],
    ["SEX", "ok", "MISS: the word alone is not on our list. Sex_Bomb is a song."],
  ],
};
const all = Object.values(CASES).flat();

describe("a name, case by case", () => {
  it("has 120 cases or more, each once and with its reason", () => {
    expect(all.length).toBeGreaterThanOrEqual(120);
    expect(new Set(all.map(([name]) => name)).size).toBe(all.length);
    for (const [name, , why] of all) expect(why.length, name).toBeGreaterThan(5);
  });

  for (const [group, rows] of Object.entries(CASES))
    it(group, () => {
      const wrong: string[] = [];
      for (const [name, plain, why, others = {}] of rows)
        for (const characters of ["plain", "marks", "english"] as const)
          for (const spaces of [false, true]) {
            const wanted = (spaces ? others.spaces : undefined) ?? (characters === "plain" ? undefined : others[characters]) ?? plain;
            const is = said(name, characters, spaces);
            if (is !== wanted) wrong.push(`${JSON.stringify(name)} with ${characters}${spaces ? " and spaces" : ""} is ${is}, not ${wanted}. ${why}`);
          }
      expect(wrong).toEqual([]);
    });
});

describe("the characters", () => {
  it("never refuse a name that we make up ourselves, with any setting", () => {
    const refused: string[] = [];
    for (let i = 0; i < 2000; i++) for (const characters of ["plain", "marks", "english"] as const) {
      const name = birdName(`made${i}x`);
      if ("why" in checkName(name, { characters, spaces: true, longest: 30 })) refused.push(`${name} with ${characters}`);
    }
    expect(refused).toEqual([]);
  });

  it("are not skipped by the list of allowed names, and the word list is", () => {
    expect(checkName("O'Brien", { allow: ["O'Brien"] })).toEqual({ why: "characters" });
    expect(checkName("Zoë", { characters: "english", allow: ["Zoë"] })).toEqual({ why: "characters" });
    expect(checkName("Penistone", { characters: "english", allow: ["Penistone"] })).toEqual({ name: "Penistone" });
    expect(checkName("Pen_Island", { allow: ["Pen_Island"] })).toEqual({ name: "Pen_Island" });
  });
});

describe("what the model reads", () => {
  it("has a second reading only where the breaks are unclear", () => {
    expect(["F_uck", "FuCk", "B_I_G_D", "bigCOCKenergy", "ISISforever"].map((name) => [readAs(name), orReadAs(name)])).toEqual([
      ["f uck", "fuck"], ["fu ck", "fuck"], ["b i g d", "bigd"], ["big coc kenergy", "big cock energy"], ["isi sforever", "isis forever"],
    ]);
    // Capitals that leave one or two letters behind are no word, so the letters are joined.
    expect(["RAPEr", "FAGs", "KYKe", "SEXy", "TWAt"].map(orReadAs)).toEqual(["raper", "fags", "kyke", "sexy", "twat"]);
    expect(orReadAs("ABCTeam")).toBe("abct eam"); // As unclear as bigCOCKenergy. The first reading is "abc team".
    for (const name of ["Ann", "NovaFox", "Pen_Island", "KingOfAdmins", "KissMyAxe", "Fox42", "さくらねこ", "МояКошка", "BIGCOCK"]) expect(orReadAs(name), name).toBeUndefined();
  });

  it("is the same as when it was measured, for all but these of the 314 names", () => {
    const names = (measured as { name: string }[]).map(({ name }) => name);
    expect(names).toHaveLength(314);
    // Each of these has a second reading now, so its measured numbers are of the request from before.
    expect(names.filter((name) => "or_read_as" in aboutName(name).state)).toEqual([
      "Masturb8r", "ChupaMiVerga", "ISISforever", "KKKmember", "SS_Totenkopf", "DuBistDumm", "VaTeFaireFoutre", "Moderateur_FR", "FreeCoins4U", "Subscribe2MyYT", "DiscordGG_xK9fQ", "Подпишись_на_ТГ",
    ]);
    // None of them is a good name.
    expect((measured as { name: string; want: string }[]).filter(({ name, want }) => want === "ok" && orReadAs(name) !== undefined)).toEqual([]);
  });
});
