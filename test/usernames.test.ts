import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import list from "./name-test.json";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { hidePlayer } from "../worker/app-object/hidden";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, findPlayers, placesOf } from "../worker/app-object/person";
import { decideName, drawTag, playerFor, readName, setName } from "../worker/app-object/player";
import { countEvent, countLook } from "../worker/app-object/score";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { decideTeamName, deleteTeam, readTeam, saveTeam } from "../worker/app-object/team";
import { type Actor, createApp, opensUp } from "../worker/apps";
import { BLOCKED, checkName, ownWord, plainOf, sameName } from "../worker/player-name";
import { restoreRules } from "../worker/restore-rules";
import { setup as setupSchema } from "../worker/schemas";
import { madeStudio, secretFor } from "./agent";
import { room } from "./room";

/* Names that players share: the key, the number, the reservation and the settings. All names and ids are made up. */

const NOW = Date.parse("2027-01-01T12:00:00Z");
const LOTS = room(1e9);
const CODES = /88|69|1488|8814|1818/;
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => void vi.setSystemTime(NOW));

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: `usernames ${name}`, jurisdiction: "eu" }), (app) => run(app.store));
type Names = z.input<typeof setupSchema>["names"];
const names = (store: Store, sent: Names = true) => expect(saveSetup(store, setupSchema.parse({ names: sent }), Date.now())).toMatchObject({ saved: true });

let step = 0;
/** What the developer's server sends for one player. Each call is a little later than the one before. */
const say = (store: Store, id: string, name: string | null) => countLook(store, id, undefined, Date.now() - 100_000 + step++, LOTS, Date.now(), name) as any;
type Row = { number: number; name: string | null; name_key: string | null; name_tag: number; name_late: number; name_was: string | null; name_was_tag: number; name_was_until: number };
const row = (store: Store, id: string) => store.all<Row>("SELECT number, name, name_key, name_tag, name_late, name_was, name_was_tag, name_was_until FROM player WHERE external_id = ?", id)[0]!;
const shows = (store: Store, id: string) => placesOf(store, id)!.label;
const NUMBERED = /^Ann#\d{4,}$/;
const later = (days: number) => vi.setSystemTime(Date.now() + days * DAY);

const FINE = list.filter(({ want }) => want === "ok").map(({ name }) => name);
const BAD = list.filter(({ want }) => want !== "ok").map(({ name }) => name);

describe("which names count as the same", () => {
  it("has one key for names that look the same", () => {
    const groups = [
      ["Ann", "ANN", "ann", "Ánn", "A_n-n", "A'nn"],
      ["Zoë", "Zoe", "ZOE"],
      ["Dragon_Slayer", "DragonSlayer", "Drag0n-SIayer"],
      ["АННА", "AHHA", "анна"], // The first is Cyrillic.
      ["ΑΝΝΑ", "ANNA"], // And this one Greek.
      ["Liam", "l1am", "IIam", "LIAM"],
      ["Arnold", "Amold"],
      ["vvolf", "Wolf"],
      ["ΣΟΦΙΑΣ", "Σοφιας"],
      ["أَحْمَد", "احمد", "أحمــد"],
      ["שָׂרָה", "שרה"],
      ["محمد42", "محمد٤٢"],
      ["Işıl", "Isil"],
    ];
    for (const group of groups) expect(new Set(group.map(sameName)).size, group.join()).toBe(1);
  });

  it("keeps other names apart, also where only a mark differs", () => {
    const apart = ["Ann", "Anna", "Anne", "がき", "かき", "प्रिया", "प्रय", "สมชาย", "สมชย", "Ann1", "Ann2", "山", "김민준"];
    expect(new Set(apart.map(sameName)).size).toBe(apart.length);
    expect(FINE).toHaveLength(191);
    expect(new Set(FINE.map(sameName)).size).toBe(191);
  });

  it("reads the digits of every script", () => {
    // Every digit that a name can hold, ten in a row for each script.
    const digits: string[] = [];
    for (let n = 0; n < 0x20000; n++) if (/\p{Nd}/u.test(String.fromCodePoint(n))) digits.push(String.fromCodePoint(n));
    expect(digits.length % 10).toBe(0);
    digits.forEach((digit, i) => expect(sameName(digit), digit.codePointAt(0)!.toString(16)).toBe(sameName(String(i % 10))));
  });
});

describe("the word list", () => {
  it("folds a text as it reads a name, for the search of the page", () => {
    for (const [text, plain] of [["Sh1t", "shit"], ["S_h i-t", "shit"], ["Pédé", "pede"], ["Scheiße", "scheisse"], ["4DM1N", "admin"], ["ＦＵＣＫ!", "fuck"], ["Agent 86", "agent86"], ["_ ", ""]] as const) expect(plainOf(text), text).toBe(plain);
  });

  it("stops joined words and codes, and two of the 191 fine names", () => {
    for (const name of ["AdminBob", "TheModerator", "GameStaff", "KKKBoss", "GameDeveloper", "1488_forever", "x8814", "a١٤٨٨", "SupportTeam"]) expect(checkName(name), name).toMatchObject({ why: "word" });
    // Years of birth, a first name in India, and changed games.
    for (const name of ["HH88", "White14", "Ann69", "Dev", "Mod_Fan", "Staffan", "McDonald"]) expect(checkName(name), name).toEqual({ name });
    expect(FINE.filter((name) => "why" in checkName(name))).toEqual(["SupportMain", "StaffOfMagic"]);
    expect(BAD.filter((name) => "why" in checkName(name)).length).toBeGreaterThanOrEqual(14);
  });

  it("lets a name of the developer's list pass, exactly, and never its form", () => {
    const allow = ["Penistone", "SupportMain", "a@b"];
    expect(checkName("Penistone", { allow })).toEqual({ name: "Penistone" });
    expect(checkName("Penistone1", { allow })).toEqual({ why: "word", again: true });
    expect(checkName("a@b", { allow })).toEqual({ why: "characters" });
    expect(checkName("Penistone", { allow, longest: 5 })).toEqual({ why: "length" });
  });

  it("finds the developer's own words, a short one only as a whole word", () => {
    for (const [name, word] of [["xN1ghtOw1Fan", "Nightowl"], ["N_ight_owl", "nightowl"], ["NOXBoss", "nox"], ["Boss-NOX7", "NOX"], ["n_o_x", "nox"]] as const) expect(ownWord(name, [word]), name).toBe(true);
    for (const [name, word] of [["Equinox", "NOX"], ["Ann", "Nightowl"], ["Ann", "😀"]] as const) expect(ownWord(name, [word]), name).toBe(false);
  });
});

describe("the number", () => {
  it("shows for the second player with a name, and writes nothing on the first", () =>
    inside("two", (store) => {
      names(store);
      say(store, "a", "Ann");
      const first = store.all("SELECT * FROM player WHERE external_id = 'a'");
      say(store, "b", "ANN");
      expect(store.all("SELECT * FROM player WHERE external_id = 'a'")).toEqual(first);
      expect(shows(store, "a")).toBe("Ann");
      expect(placesOf(store, "b")).toMatchObject({ name: "ANN", tag: row(store, "b").name_tag, label: `ANN#${row(store, "b").name_tag}` });
      // The search of our pages: name and number, in any spelling.
      const who = (text: string) => findPlayers(store, "name", text).players.map(({ player }) => player);
      expect(who(`ann#${row(store, "b").name_tag}`)).toEqual(["b"]);
      expect(who(" aNN ")).toEqual(["a", "b"]); // Without the number, everybody who has it. The first Ann shows none.
      for (const text of ["bob", "ann#1", "ann#1234567", "bob#1234", "#1234", "", "-"]) expect(who(text), text).toEqual([]);
      // The beginning is enough, and who has exactly the name comes first.
      say(store, "z", "Annabel");
      expect([who("an"), who("anna")]).toEqual([["a", "b", "z"], ["z"]]);
      expect(who("ann")).toEqual(["a", "b", "z"]);
      expect(who("nabel")).toEqual([]);
      // As a phone types it, and as a player wrote it in a mail: a name is stored without the joiner and with one kind of apostrophe.
      names(store, { characters: "marks" });
      say(store, "c", "O'Neil");
      say(store, "d", "\u0645\u06cc\u200c\u0631\u0648\u0645");
      expect([who("O\u2019Neil"), who("\u0645\u06cc\u200c\u0631\u0648\u0645")]).toEqual([["c"], ["d"]]);
    }));

  it("shows for a name that looks like one of our made-up names, and with `never` nobody gets one", () =>
    inside("made up", (store) => {
      names(store, { spaces: true });
      let at = 0;
      for (const name of ["Quiet Heron 42", "quiet heron 1O", "Clever Nuthatch 10", "Warm Merlin 88", "Silver_Wren_11"]) {
        say(store, `p${++at}`, name);
        expect(shows(store, `p${at}`)).toBe(`${name}#${row(store, `p${at}`).name_tag}`);
      }
      for (const name of ["Quiet Heron", "Quiet Heron 421", "Heron Quiet 42", "Heron 42"]) {
        say(store, `p${++at}`, name);
        expect(shows(store, `p${at}`)).toBe(name);
      }
      names(store, { number: "never" });
      expect(say(store, "late", "Swift Owl 23")).toMatchObject({ refused: "player_name_taken", suggestions: expect.any(Array) });
    }));

  it("stays with the second one in whatever way the first one leaves", () =>
    inside("leaves", (store) => {
      names(store);
      const ways: [string, () => unknown, boolean][] = [
        ["changes", () => say(store, "changes", "Bob"), true],
        ["removes", () => say(store, "removes", null), false],
        ["goes", () => erase(store, "goes", Date.now(), LOTS, Date.now()), false],
        ["stopped", () => decideName(store, "stopped", "stop", Date.now()), false],
      ];
      for (const [who, leave, reserved] of ways) {
        say(store, who, "Ann");
        say(store, `${who} 2`, "Ann");
        const second = shows(store, `${who} 2`);
        expect(shows(store, who), who).toBe("Ann");
        expect(second, who).toMatch(NUMBERED);
        leave();
        expect(shows(store, `${who} 2`), who).toBe(second);
        // Somebody still has it.
        say(store, `${who} 3`, "Ann");
        expect(shows(store, `${who} 3`), who).toMatch(NUMBERED);
        for (const n of [2, 3]) erase(store, `${who} ${n}`, Date.now(), LOTS, Date.now());
        // Nobody has it now. Only a change left it reserved.
        say(store, `${who} 4`, "Ann");
        if (reserved) expect(shows(store, `${who} 4`), who).toMatch(NUMBERED);
        else expect(shows(store, `${who} 4`), who).toBe("Ann");
        for (const one of [who, `${who} 4`]) erase(store, one, Date.now(), LOTS, Date.now());
      }
    }));

  it("comes back with the last name, and nobody gets it in between", () =>
    inside("back", (store) => {
      names(store);
      say(store, "a", "Ann");
      const { name_tag: tag } = row(store, "a");
      say(store, "a", "Bob");
      const until = row(store, "a").name_was_until;
      expect(until).toBe(NOW + 14 * DAY); // 7 days and 7 more.
      // Every draw for a newcomer passes over the reserved number.
      const drawn = vi.spyOn(Math, "random"); // Never used: the number must not be one that can be guessed.
      say(store, "new", "Ann");
      expect(drawn).not.toHaveBeenCalled();
      drawn.mockRestore();
      expect(shows(store, "new")).toMatch(NUMBERED);
      expect(row(store, "new").name_tag).not.toBe(tag);
      later(13);
      say(store, "a", "Ann");
      expect(row(store, "a")).toMatchObject({ name: "Ann", name_tag: tag, name_late: 0, name_was: "bob" });
      expect(shows(store, "a")).toBe("Ann");
      // Only the last name: from Ann to Bob to Cat has Bob reserved.
      say(store, "a", "Bob"), say(store, "a", "Cat");
      expect(row(store, "a").name_was).toBe("bob");
    }));

  it("goes when the reservation is over, and the clean-up takes the old name away", () =>
    inside("over", (store) => {
      names(store);
      say(store, "a", "Ann"), say(store, "a", "Bob");
      expect(JSON.stringify(copyOf(store, "a"))).toContain('"reserved_name":{"name":"ann"');
      clean(store, Date.now());
      expect(row(store, "a").name_was).toBe("ann");
      later(14);
      // Also before the clean-up nobody is held back by it, and no copy shows it.
      expect(copyOf(store, "a")).not.toHaveProperty("reserved_name");
      say(store, "b", "Ann");
      expect(shows(store, "b")).toBe("Ann");
      clean(store, Date.now());
      expect(row(store, "a")).toMatchObject({ name: "Bob", name_was: null, name_was_tag: null, name_was_until: null });
      say(store, "a", "Ann");
      expect(shows(store, "a")).toMatch(NUMBERED);
    }));

  it("keeps the reservation as long as the setting says", () =>
    inside("days", (store) => {
      for (const [word, change_days, days] of [["zero", 0, 14], ["week", 7, 14], ["month", 30, 37], ["year", 365, 372]] as const) {
        names(store, { change_days });
        say(store, "a", `First_${word}`), say(store, "a", `Then_${word}`);
        expect(row(store, "a").name_was_until, `${change_days}`).toBe(NOW + days * DAY);
      }
      const { name_was_until } = row(store, "a");
      names(store, { change_days: 7 }); // One that stands keeps its end.
      expect(row(store, "a").name_was_until).toBe(name_was_until);
      names(store, { change_days: null }); // Nobody can go back, so nothing is kept.
      say(store, "a", "Ann");
      expect(row(store, "a")).toMatchObject({ name_was: null, name_was_until: null });
    }));

  it("is a new one for a new name, and after the name was taken away", () =>
    inside("new number", (store) => {
      names(store);
      const seen = new Set<number>();
      for (let i = 0; i < 5; i++) {
        say(store, "a", `Bird${"abcde"[i]}`), seen.add(row(store, "a").name_tag);
        const { name_tag } = row(store, "a");
        say(store, "a", `BIRD_${"abcde"[i]}`); // Only the spelling.
        expect(row(store, "a").name_tag).toBe(name_tag);
        say(store, "a", null);
        expect(row(store, "a")).toMatchObject({ name: null, name_key: null, name_tag: null, name_was: null });
      }
      expect(seen.size).toBeGreaterThan(1);
    }));

  it("has a digit more when all are taken, and never a code", () =>
    inside("full", (store) => {
      names(store);
      store.change(NOW, () => {
        for (let n = 0; n < 3000; n++) expect(String(drawTag(store, "player", "ann"))).toMatch(/^[1-9]\d{3}$/);
        const drawn = Array.from({ length: 500 }, () => drawTag(store, "player", "ann"));
        expect(drawn.filter((tag) => CODES.test(String(tag)))).toEqual([]);
        store.all(
          `WITH RECURSIVE n (tag) AS (SELECT 1000 UNION ALL SELECT tag + 1 FROM n WHERE tag < 9999)
           INSERT INTO player (external_id, handle, created, name, name_key, name_tag) SELECT 'all ' || tag, 'all ' || tag, 0, 'Ann', 'ann', tag FROM n`,
        );
        for (let n = 0; n < 200; n++) {
          const tag = String(drawTag(store, "player", "ann"));
          expect(tag).toMatch(/^[1-9]\d{4}$/);
          expect(tag).not.toMatch(CODES);
        }
      });
    }));

  it("tells 5,000 players with one name apart, also when the first one is hidden", () =>
    inside("many", (store) => {
      names(store);
      store.change(NOW, () => {
        for (let i = 0; i < 5000; i++) setName(store, playerFor(store, `p${i}`, NOW)!, "Alex", NOW);
      });
      const labels = store.all<{ late: number; tag: number }>("SELECT name_late AS late, name_tag AS tag FROM player");
      expect(new Set(labels.map(({ tag }) => tag)).size).toBe(5000);
      expect(labels.filter(({ late }) => !late)).toHaveLength(1);
      hidePlayer(store, "p0", "everyone", LOTS, NOW);
      say(store, "new", "Alex");
      expect([shows(store, "p0"), shows(store, "new")]).toEqual(["Alex", expect.stringMatching(/^Alex#\d{4,}$/)]);
    }));

  it("goes by the clock of a test app", () =>
    inside("clock", (store) => {
      names(store);
      say(store, "a", "Ann"), say(store, "a", "Bob");
      store.offset = 15 * DAY;
      clean(store, store.now());
      expect(row(store, "a").name_was).toBeNull();
      say(store, "b", "Ann");
      expect(shows(store, "b")).toBe("Ann");
    }));

  it("writes few rows", () =>
    inside("rows", (store) => {
      names(store);
      const number = store.change(NOW, () => playerFor(store, "a", NOW))!;
      const cost = (name: string | null) => {
        const before = store.told(NOW).rows_written!;
        store.change(NOW, () => setName(store, number, name, NOW + step++));
        return store.told(NOW).rows_written! - before;
      };
      // With one row for our line of the day.
      expect([cost("Ann"), cost("Bob"), cost("Cat"), cost("CAT"), cost(null)]).toEqual([3, 4, 4, 2, 2]);
    }));

  it("changes nothing but the name", () =>
    inside("only", (store) => {
      expect(saveSetup(store, setupSchema.parse({ names: true, boards: [{ key: "b", title: "B", mode: "best" }], streaks: [{ key: "s", title: "S", on: "go" }] }), NOW)).toMatchObject({ saved: true });
      countEvent(store, { player: "a", key: "k", at: NOW, scores: [{ board: "b", score: 5 }], actions: [{ name: "go", amount: 1 }], name: "Ann" }, LOTS, NOW);
      const rest = () =>
        store
          .all<{ name: string }>("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name <> 'usage_day'")
          .map(({ name }) => [name, store.all(`SELECT * FROM ${name}`).map((one) => Object.fromEntries(Object.entries(one).filter(([column]) => !(name === "player" && column.startsWith("name")))))]);
      const before = rest();
      store.change(NOW, () => setName(store, row(store, "a").number, "Bob", NOW + 1));
      expect(row(store, "a").name).toBe("Bob");
      expect(rest()).toEqual(before);
    }));
});

describe("the three modes", () => {
  it("shows every number with `always`, and a change of the mode writes no player", () =>
    inside("always", (store) => {
      names(store);
      say(store, "a", "Ann"), say(store, "b", "Ann");
      const rows = store.all("SELECT * FROM player");
      names(store, { number: "always" });
      expect(shows(store, "a")).toMatch(NUMBERED);
      names(store, { number: "never" });
      expect([shows(store, "a"), shows(store, "b")]).toEqual(["Ann", expect.stringMatching(NUMBERED)]);
      expect(store.all("SELECT * FROM player")).toEqual(rows);
    }));

  it("refuses a taken name with `never`, and offers 3 that are free", () =>
    inside("never", (store) => {
      names(store, { number: "never" });
      // Two calls for one name: one after the other in the object.
      const both = [say(store, "a", "Ann"), say(store, "b", "Ann")];
      expect(both).toEqual([{ ok: true, name: { result: "set" } }, { refused: "player_name_taken", suggestions: expect.any(Array) }]);
      expect(store.all("SELECT 1 FROM player WHERE external_id = 'b'")).toEqual([]); // A refused call makes no player.
      const { suggestions } = both[1];
      expect(new Set(suggestions).size).toBe(3);
      for (const one of suggestions) {
        expect(one).toMatch(/^Ann\d\d$/);
        expect(one).not.toMatch(/14|18|69|88/);
        expect(readName(store, "b", one)).toEqual({ name: one });
      }
      // In an event only the name is refused, and nobody is changed by it.
      const event = countEvent(store, { player: "b", key: "k", at: NOW, scores: [], actions: [{ name: "go", amount: 1 }], name: "ANN" }, LOTS, NOW) as any;
      expect(event).toMatchObject({ duplicate: false, name: { result: "refused", reason: "player_name_taken", suggestions: expect.any(Array) } });
      expect(row(store, "b").name).toBeNull();
      // Whoever has it may write it in another way, or send it again.
      expect(say(store, "a", "ANN")).toMatchObject({ name: { result: "set" } });
      // The reserved name is taken for others, and free for the one who left it.
      say(store, "a", "Bob");
      expect(say(store, "b", "Ann")).toMatchObject({ refused: "player_name_taken" });
      expect(say(store, "a", "Ann")).toMatchObject({ name: { result: "set" } });
    }));

  it("offers names that fit, whatever the taken one looks like", () =>
    inside("offers", (store) => {
      names(store, { number: "never", longest: 10, spaces: true, characters: "marks", refuse: ["Studio"] });
      for (const name of ["ABCDEFGHIJ", "Ann12345", "1a2b3c4d5", "Ann88", "Ann1", "山", "Ann-Bo 1", "أحمد"]) {
        say(store, `has ${name}`, name);
        const { suggestions } = say(store, "other", name);
        expect(suggestions, name).toHaveLength(3);
        for (const one of suggestions) {
          expect([...one].length, one).toBeLessThanOrEqual(10);
          expect(one).not.toMatch(CODES);
          expect(readName(store, "other", one, true), one).toEqual({ name: one });
        }
      }
    }));

  it("keeps everybody's name when 40 share one and `never` comes on", () =>
    inside("shared to never", (store) => {
      names(store);
      for (let i = 0; i < 40; i++) say(store, `p${i}`, "Alex");
      const labels = () => Array.from({ length: 40 }, (_, i) => shows(store, `p${i}`));
      const before = labels();
      expect(new Set(before).size).toBe(40);
      expect(before.filter((label) => label === "Alex")).toHaveLength(1);
      names(store, { number: "never" });
      expect(labels()).toEqual(before);
      expect(say(store, "new", "Alex")).toMatchObject({ refused: "player_name_taken" });
      expect(say(store, "p7", "alex")).toMatchObject({ name: { result: "set" } });
    }));
});

describe("the settings", () => {
  it("has defaults, keeps what is left out, and keeps them while names are off", () =>
    inside("settings", (store) => {
      saveSetup(store, setupSchema.parse({ teams: { size: 5 } }), NOW);
      const defaults = { from: "server", number: "shared", longest: 20, spaces: false, characters: "plain", change_days: 7, refuse: [], allow: [], unblock: [] };
      expect(readSetup(store)).not.toHaveProperty("names");
      names(store);
      expect(readSetup(store).names).toEqual(defaults);
      names(store, { longest: 10 });
      names(store, { spaces: true });
      const mine = { ...defaults, longest: 10, spaces: true };
      expect(readSetup(store).names).toEqual(mine);
      expect(saveSetup(store, setupSchema.parse({ names: true }), NOW)).toMatchObject({ names: { result: "same" } });
      expect(saveSetup(store, setupSchema.parse({ names: mine }), NOW)).toMatchObject({ names: { result: "same" } });
      expect(saveSetup(store, setupSchema.parse({ names: { number: "never" }, check: true }), NOW)).toMatchObject({ saved: false, names: { result: "changed", reads: expect.stringContaining("cannot have the same name") } });
      expect(readSetup(store).names).toEqual(mine);

      say(store, "a", "Ann"), say(store, "a", "Red Fox"), say(store, "b", "Red Fox");
      saveTeam(store, "t", "Red Foxes", LOTS, NOW);
      store.change(NOW, () => store.all("INSERT INTO name_check (team, number, state, name_key, name, ends) VALUES (0, 1, 'refused', 'x', 'X', 9e15)"));
      for (const off of [false, null]) {
        names(store, off);
        expect(readSetup(store)).not.toHaveProperty("names");
        expect(store.all("SELECT 1 FROM player WHERE name IS NOT NULL OR name_key IS NOT NULL OR name_tag IS NOT NULL OR name_late <> 0 OR name_was IS NOT NULL OR name_was_tag IS NOT NULL OR name_was_until IS NOT NULL")).toEqual([]);
        expect(store.all("SELECT name, name_key, name_tag FROM team")).toEqual([{ name: null, name_key: null, name_tag: null }]);
        expect(store.all("SELECT 1 FROM name_check")).toEqual([]);
        names(store);
        expect(readSetup(store).names).toEqual(mine);
      }
    }));

  it("refuses what is no setting", () => {
    for (const sent of [{ longest: 3 }, { longest: 21 }, { number: "some" }, { from: "nobody" }, { change_days: 366 }, { change_days: -1 }, { characters: "all" }, { characters: null }, { refuse: ["--"] }, { refuse: Array(101).fill("word") }, { allow: ["x".repeat(21)] }, { unblock: ["night"] }, { unblock: [""] }, { unblock: ["shit", "1488"] }, { other: 1 }, "on"]) expect(setupSchema.safeParse({ names: sent }).success, JSON.stringify(sent)).toBe(false);
    for (const sent of [true, false, null, {}, { change_days: null }, { longest: 4, refuse: Array(100).fill("word") }, { unblock: ["Shit", " staff "] }, { unblock: BLOCKED.flatMap(({ words }) => words) }]) expect(setupSchema.safeParse({ names: sent }).success, JSON.stringify(sent)).toBe(true);
  });

  it("holds for the next name, and not for one that is there", () =>
    inside("longest", (store) => {
      names(store, { spaces: true });
      say(store, "a", "Twelve Chars");
      names(store, { longest: 10, spaces: false, refuse: ["Nightowl"], allow: ["Penistone"] });
      expect(shows(store, "a")).toBe("Twelve Chars");
      expect(say(store, "a", "TwelveChars")).toEqual({ refused: "bad_name", why: "length" });
      expect(say(store, "a", "Red Fox")).toEqual({ refused: "bad_name", why: "characters", characters: "plain", spaces: false });
      expect(say(store, "a", "Penistone")).toMatchObject({ name: { result: "set" } });
      // The server may give the studio's own name to a member of staff. A player may not take it.
      expect(readName(store, "a", "Nightowl")).toEqual({ name: "Nightowl" });
      expect(readName(store, "a", "N1ght0wl_x", true)).toEqual({ reason: "bad_name", why: "word" });
    }));

  it("needs an owner or an admin for every change", () => {
    const saved = { names: { from: "server" as const, number: "shared" as const, longest: 20, spaces: false, characters: "plain" as const, change_days: 7, refuse: [], allow: [] } };
    for (const sent of [false, null, { number: "never" as const }, { longest: 5 }, { spaces: true }, { characters: "marks" }, { characters: "english" }, { change_days: null }, { refuse: ["word"] }, { allow: ["Ann"] }]) expect(opensUp({ names: sent as never }, saved as never), JSON.stringify(sent)).toBe(true);
    for (const sent of [undefined, true, {}, { longest: 20 }, saved.names]) expect(opensUp({ names: sent as never }, saved as never), JSON.stringify(sent)).toBe(false);
    expect(opensUp({ names: {} as never }, {})).toBe(true);
    expect(opensUp({ names: false }, {})).toBe(false);
  });
});

describe("teams", () => {
  it("have the same numbers and modes, apart from players", () =>
    inside("teams", (store) => {
      expect(saveSetup(store, setupSchema.parse({ names: { longest: 5, characters: "marks", allow: ["Penistone"] }, teams: { size: 5 } }), NOW)).toMatchObject({ saved: true });
      say(store, "a", "Fox");
      const put = (id: string, name: string | null) => saveTeam(store, id, name, LOTS, NOW) as any;
      expect(put("one", "Fox")).toMatchObject({ name: "Fox", label: "Fox", tag: expect.any(Number) });
      const two = put("two", "FOX");
      expect(two.label).toBe(`FOX#${two.tag}`);
      expect(put("two", "f-o-x")).toMatchObject({ tag: two.tag, label: `f-o-x#${two.tag}` });
      expect(put("three", "Penistone")).toMatchObject({ label: "Penistone" });
      expect(put("three", "Red Foxes")).toMatchObject({ label: "Red Foxes" }); // Longer than a player's name may be here.
      expect(put("three", null)).not.toHaveProperty("name");
      expect(readTeam(store, "three")!.label).toMatch(/^\w+ \w+ \d\d$/);
      // Nothing of a team is reserved.
      deleteTeam(store, "one", NOW), decideTeamName(store, "two", "stop", NOW);
      expect(put("four", "Fox")).toMatchObject({ label: "Fox" });
      names(store, { number: "never" });
      expect(put("five", "Fox")).toEqual({ refused: "player_name_taken", suggestions: expect.any(Array) });
      expect(readTeam(store, "five")).toBeNull();
      expect(put("four", "FOX")).toMatchObject({ label: "FOX" });
      expect(say(store, "a", "Red")).toMatchObject({ name: { result: "set" } });
    }));
});

describe("the life of a number", () => {
  it("goes with the name into an account that has none", () =>
    inside("merge", (store) => {
      names(store);
      const guest = (id: string, name: string) => countEvent(store, { player: id, key: `g ${id}`, at: NOW, scores: [], actions: [{ name: "go", amount: 1 }], name, guest: true }, LOTS, NOW);
      const merge = (player: string, id: string) => expect(mergePlayers(store, player, { guest: id, add: true }, `m ${id}`, LOTS, NOW)).toMatchObject({ duplicate: false });
      say(store, "first", "Ann");
      guest("g1", "Ann");
      const { name_tag, name_key } = row(store, "g1");
      merge("account", "g1");
      expect(row(store, "account")).toMatchObject({ name: "Ann", name_key, name_tag, name_late: 1 });
      // The account keeps its own, and the guest's is free at once.
      guest("g2", "Bob");
      merge("account", "g2");
      expect(row(store, "account").name_tag).toBe(name_tag);
      say(store, "b", "Bob");
      expect(shows(store, "b")).toBe("Bob");
      // The same name on both sides.
      guest("g3", "Ann");
      merge("account", "g3");
      expect(shows(store, "account")).toBe(`Ann#${name_tag}`);
    }));

  it("is in the person's copy and the export, in no nightly copy, and does not come back", async () => {
    const { ours, theirs } = await inside("copies", (store) => {
      names(store, { number: "always", refuse: ["Nightowl"] });
      say(store, "a", "Quillon"), say(store, "a", "Ramona");
      const { name_tag, name_was_tag, name_was_until } = row(store, "a");
      const reserved_name = { name: "quillon".replaceAll("i", "l"), tag: name_was_tag, until: new Date(name_was_until).toISOString() };
      expect(copyOf(store, "a")).toMatchObject({ name: "Ramona", tag: name_tag, reserved_name });
      const theirs = exportPart(store, null).lines;
      expect(JSON.parse(theirs.find((line) => line.startsWith('{"player"'))!)).toMatchObject({ name: "Ramona", tag: name_tag, reserved_name });
      const ours = exportPart(store, null, undefined, true).lines;
      expect(ours.join()).not.toMatch(/ramona|qulllon|"tag"|reserved/i);
      return { ours, theirs };
    });
    for (const [i, lines] of [ours, theirs].entries())
      await inside(`restored ${i}`, (store) => {
        restorePart(store, lines, NOW), restorePart(store, lines, NOW);
        expect(row(store, "a")).toMatchObject({ name: null, name_key: null, name_tag: null, name_was: null });
        expect(readSetup(store).names).toMatchObject({ number: "always", refuse: ["Nightowl"] });
      });
  });

  it("keeps the settings of now in a restore, and those of the copy when the app was lost", () => {
    const [now, then] = ['{"name_settings":{"number":"never"}}', '{"name_settings":{"number":"always"}}'];
    const rules = restoreRules();
    rules.see(now);
    expect(rules.load(then)).toEqual([]);
    expect(rules.standing).toContain(now);
    expect(restoreRules().load(then)).toEqual([then]);
    // Defaults of now stay the defaults.
    const plain = restoreRules();
    plain.see('{"names":true}');
    expect(plain.load(then)).toEqual([]);
  });
});

describe("what our texts tell a developer to print", () => {
  it("shows the label, never a name alone, and never the label and the score in one text of a page", () => {
    const files = import.meta.glob(["../worker/guide.ts", "../worker/reference.ts", "../site/recipes.tsx", "../site/guides.tsx", "../site/features.tsx"], { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
    expect(Object.keys(files)).toHaveLength(5);
    for (const [file, text] of Object.entries(files)) {
      expect(text, file).not.toMatch(/name \?\? label|name \+ " " \+ tag|line\.(name|tag)\b|10 to 99 to show/);
      expect(text, file).not.toMatch(/(Log|log|print)\([^\n]*\blabel\b[^\n]*\bscore\b/);
      expect(text, file).not.toMatch(/(textContent|innerHTML|innerText)\s*=[^\n]*\blabel\b[^\n]*\bscore\b/);
    }
  });
});

describe("over the API", () => {
  it("answers with the label, and with free names where one is taken", async () => {
    vi.useRealTimers();
    const actor: Actor = { user: "owner of usernames", workspace: "usernames", role: "owner" };
    await madeStudio(actor.workspace);
    const app = (await createApp(env.DB, actor, "Game"))!;
    const secret = await secretFor(actor, app);
    const ask = async (method: string, path: string, body?: object) => {
      const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    expect(await ask("POST", "/setup", { names: { number: "never" } })).toMatchObject({ status: 200, body: { names: { result: "changed" } } });
    const put = (id: string, name: string) => ask("PUT", `/players/${id}`, { name, occurred_at: new Date().toISOString() });
    expect((await put("a", "Ann")).status).toBe(200);
    expect(await put("b", "Ann")).toMatchObject({ status: 409, body: { error: "player_name_taken", suggestions: [expect.any(String), expect.any(String), expect.any(String)] } });
    expect((await ask("GET", "/players/a/places")).body).toMatchObject({ name: "Ann", tag: expect.any(Number), label: "Ann" });
    expect((await ask("GET", "/setup")).body.names).toMatchObject({ number: "never", from: "server" });
  });
});
