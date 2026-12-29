import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { readLeague, readPublicLeague } from "../worker/app-object/league";
import { mergePlayers } from "../worker/app-object/merge";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf, lastEvents, placesOf } from "../worker/app-object/person";
import { decideName, reportName, reportedNames } from "../worker/app-object/player";
import { readProgress, readPublicProgress } from "../worker/app-object/progress";
import { type SentEvent, countEvent, countLook } from "../worker/app-object/score";
import { readSetup, saveSetup } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { runDue } from "../worker/app-object/timer";
import { among, publicTop, publicView, top, view } from "../worker/app-object/view";
import { birdName, tagOf } from "../worker/bird-name";
import { checkName } from "../worker/player-name";
import { board as boardSchema, event as eventSchema, lookChange, setup as setupSchema } from "../worker/schemas";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z"); // A Wednesday.
// The objects read the real clock too, so it stands at that day for the whole file.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
const LOTS = room(1e9);
const ALL = { periods: [""] };

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (app) => run(app.store));

const setUp = (store: Store, sent: z.input<typeof setupSchema>) => expect(saveSetup(store, setupSchema.parse(sent), NOW)).toMatchObject({ saved: true });
/** A board `b` and a league, with names on unless it says otherwise. */
const game = (store: Store, names = true) => {
  expect(saveBoards(store, [boardSchema.parse({ key: "b", title: "Board", mode: "best" })], false, NOW)).toMatchObject({ saved: true });
  setUp(store, { names, leagues: [{ key: "l", title: "League", on: "play", tiers: ["One"], public: true }] });
};

let keys = 0;
type More = Partial<SentEvent> & { now?: number };
const send = (store: Store, player: string, score: number, more: More = {}) => {
  const { now = NOW, ...event } = more;
  return countEvent(store, { player, key: `k${keys++}`, at: now, scores: [{ board: "b", score }], actions: [{ name: "play", amount: 1 }], ...event }, LOTS, now) as any;
};
const said = (store: Store, player: string, name: string | null, more: More = {}) => send(store, player, 1, { name, ...more }).name;

const row = (store: Store, id: string) =>
  store.all<{ number: number; handle: string; name: string | null; name_at: number | null; no_name: number; name_reported: number; name_tag: number }>("SELECT number, handle, name, name_at, no_name, name_reported, name_tag FROM player WHERE external_id = ?", id)[0]!;
const nameOf = (store: Store, id: string) => row(store, id).name;

/** Everything in the object, as text: all tables. */
const everything = (store: Store) =>
  JSON.stringify(
    store
      .all<{ name: string }>("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'")
      .map(({ name }) => store.all(`SELECT * FROM ${name}`)),
  );

/** Each line that shows player `id`, from every read. */
const lines = (store: Store, id: string) => {
  const board = boardFor(store, "b")!;
  const { handle } = row(store, id);
  const mine = (list: any[]) => list.find((line) => line.player === id || line.handle === handle);
  return {
    view: mine(view(store, board, ALL, id).list),
    top: mine(top(store, board, ALL, 10).list),
    among: mine(among(store, board, ALL, [id]).list),
    publicView: mine(publicView(store, board, ALL, id).list),
    publicTop: mine(publicTop(store, board, ALL, 10).list),
    league: mine((readLeague(store, "l", id, NOW) as any).list),
    publicLeague: mine((readPublicLeague(store, "l", id, NOW) as any).list),
    progress: readProgress(store, id, 0, NOW) as any,
    publicProgress: readPublicProgress(store, id, 0, NOW) as any,
    places: placesOf(store, id) as any,
  };
};

const copy = (store: Store, noNames = false) => {
  const all: string[] = [];
  for (let next: string | null = null; ; ) {
    const piece: { lines: string[]; next: string | null } = exportPart(store, next, undefined, noNames);
    all.push(...piece.lines);
    if ((next = piece.next) === null) return all;
  }
};

/** With all characters that a name can ever have, so that each of them meets the word list. The other two settings are in test/name-breaks.test.ts. */
const MARKS = { characters: "marks" } as const;
describe("the check of a name", () => {
  it("lets honest names pass, in the form that is kept", () => {
    const honest = ["Ann", "Cassandra", "O'Neill", "Mary-Jane", "Zoë", "Łukasz", "Nguyễn", "Björk_92", "x", "Matsushita", "Supaporn", "Nazir", "Scunthorpe", "Dickens", "Assad", "Monique", "Therapist", "Titus", "محمد", "عبد_الله", "สมชาย", "สุภาพร", "たろう", "タロー", "山田太郎", "佐々木さくら", "김민준", "Ольга", "Σοφία", "שרה", "प्रिया", "Player12345"];
    for (const name of honest) expect(checkName(name, MARKS), name).toEqual({ name: name.normalize("NFKC") });
    // Full-width letters become plain ones, and the invisible joiners and the space around it go.
    expect(checkName("  Ａｎｎ‌ ")).toEqual({ name: "Ann" });
    expect(checkName("‍Ann")).toEqual({ name: "Ann" });
    expect(checkName("a".repeat(20))).toEqual({ name: "a".repeat(20) });
    expect(checkName("𠮷".repeat(20))).toEqual({ name: "𠮷".repeat(20) }); // 20 characters, 40 units.
  });

  it("lets honest names pass that have letters which look like others", () => {
    const honest = [
      "Işıl", "Yıldız", "Søren", "Łukasz", "Đorđe", // Turkish, Danish, Polish, Croatian.
      "Дмитрий", "Ксения", "Олексій", "Соня", "Ђорђе", "Љиљана", // Russian, Ukrainian, Serbian.
      "Eƒe", "Kɔfi", "ǃNaruseb", "ǁGaroëb", // Ewe, Akan, Khoekhoe.
      "Ana1", // A 1 at the end is a number.
      "Anaí", "Tiit", "Putte", "Rappe", "Dildora", "Ɗanladi", "Ƙasim", // Guarani, Estonian, Swedish, Uzbek, Hausa.
    ];
    for (const name of honest) expect(checkName(name), name).toEqual({ name });
  });

  it("takes each form of the apostrophe as the plain one", () => {
    // Phones type U+2019, Ukrainian keyboards can type U+02BC, and Hawaiian names have U+02BB.
    for (const mark of ["'", "\u2019", "\u02bb", "\u02bc"]) {
      expect(checkName(`O${mark}Neill`, MARKS), mark).toEqual({ name: "O'Neill" });
      expect(checkName(`Мар${mark}яна`, MARKS), mark).toEqual({ name: "Мар'яна" });
    }
  });

  it("reads look-alike letters and digits for the word test", () => {
    const refused = [
      "nıgger", "bıtch", "hıtler", "admın", "ɴɪɢɢᴇʀ", "ꜰᴜᴄᴋ", "ƒuck", "cøck", "đildo", "ħitler", "shiŧ", "niɡɡer",
      "shǃt", "bǃtch", "fǀuck", "sǀut", "f\u02bcuck", "f\u02cauck",
      "аѕѕ", // All Cyrillic.
      "s1ut", "assho1e", "di1do", "sh1t", "ni99er",
      "fʉck", "ƀitch", "ʃhit", "fuȼk", "ꞩhit", "niɠɠer", "cʋnt", "ʄuck", "sǁut",
      "shlt", "nlgger", "bltch", "dildo", "fuuuck", "shiiit", "asssss", "fuuck",
    ];
    for (const name of refused) expect(checkName(name, MARKS), JSON.stringify(name)).toMatchObject({ why: "word" });
  });

  it("says why it refuses", () => {
    const refused = {
      length: ["", "   ", "‌‍", "a".repeat(21)],
      // A space, an address of any kind, a phone number, what cannot be seen, stacked marks, and letters of two scripts.
      characters: ["Anna Schmidt", "ann@example.com", "203.0.113.9", "2001:db8::1", "example.com", "a/b", "+351912345678", "912345678", "___", "Ann\u202e", "An\u00adn", "Ann\u3164", "Ann\u{e0041}", "Ann😀", "Ann\ud800", "q\u0300\u0301\u0302\u0303", "Аnn", "Ann山", "한ひ", "Annᚠ", "\u0301Ann", "\u200d\u0301Ann", "\u0e31"],
      digits: ["Ann123456", "tel912-345", "a١٢٣٤٥٦"],
      word: ["fuck", "FuCk99", "f_u_c_k", "fuuuuck", "fu2ck", "sh1t", "a55", "4ss", "ass123", "Big_Ass", "a-s-s", "asssss", "kkk", "xXfuckerXx", "Arschlöch", "Scheiße", "Pute", "m13rda", "admin", "Ad_min", "M0derator", "OFFICIAL", "support", "ScoreRoost", "Admin_Ann", "ＦＵＣＫ"],
    };
    for (const [why, names] of Object.entries(refused)) for (const name of names) expect(checkName(name, MARKS), JSON.stringify(name)).toMatchObject({ why });
  });

  it("gives the number that a bird name ends in", () => {
    for (const handle of ["a", "AbCd-_012345", "zzzzzzzzzzzz"]) expect(birdName(handle).endsWith(` ${tagOf(handle)}`)).toBe(true);
  });
});

describe("in an event and in a look", () => {
  it("takes no name while the app has names off, and every read is as before", () =>
    inside("names-off", (store) => {
      game(store, false);
      const answer = send(store, "p", 5, { name: "Ann" });
      expect(answer).toMatchObject({ scores: [{ result: "counted" }], name: { result: "refused", reason: "names_off" } });
      expect(send(store, "q", 4)).not.toHaveProperty("name");
      expect(send(store, "q", 4, { name: null }).name).toEqual({ result: "same" });
      expect(countLook(store, "new", undefined, NOW, LOTS, NOW, "Ann")).toEqual({ refused: "names_off" });
      expect(store.all("SELECT 1 FROM player WHERE external_id = 'new'")).toEqual([]);

      const read = lines(store, "p");
      expect(Object.keys(read.view)).toEqual(["player", "place", "handle", "label", "score", "tiebreak", "period", "show", "look"]);
      expect(Object.keys(read.publicTop)).toEqual(["place", "handle", "label", "score", "tiebreak", "period", "show", "look"]);
      expect(Object.keys(read.league)).toEqual(["place", "player", "handle", "label", "score"]);
      expect(Object.keys(read.publicLeague)).toEqual(["place", "handle", "label", "score", "look", "me"]);
      for (const one of Object.values(read)) {
        expect(one).not.toHaveProperty("tag");
        expect(one).not.toHaveProperty("name");
      }
      expect(copyOf(store, "p")).not.toHaveProperty("name_changed_at");
      // A refused name is counted by its code, and the name itself is in no line.
      expect(copy(store).join()).not.toMatch(/"name":|name_changed_at|no_name|"Ann"/);
      expect(readSetup(store)).not.toHaveProperty("names");
    }));

  it("shows a name, its number and one text to show on every line", () =>
    inside("names-lines", (store) => {
      game(store);
      expect(said(store, "p", "Ann")).toEqual({ result: "set" });
      send(store, "q", 4);
      const tag = row(store, "p").name_tag;
      expect(tag).toBeGreaterThanOrEqual(1000);
      for (const [from, one] of Object.entries(lines(store, "p"))) {
        expect(one, from).toMatchObject({ name: "Ann", tag, label: "Ann" });
      }
      // The other player has none.
      for (const [from, one] of Object.entries(lines(store, "q"))) {
        expect(one, from).toMatchObject({ label: birdName(row(store, "q").handle) });
        expect(one, from).not.toHaveProperty("tag");
      }
      expect((readPublicProgress(store, "nobody", 0, NOW) as any).handle).toBeNull();
    }));

  it("refuses each kind of bad name, counts the score, and keeps the old one", () =>
    inside("names-refused", (store) => {
      game(store);
      said(store, "p", "Ann");
      let score = 10;
      for (const [sent, why] of [["a".repeat(500), "length"], ["Ann Example", "characters"], ["Ann1234567", "digits"], ["fuck", "word"]] as const) {
        const allowed = why === "characters" ? { characters: "plain", spaces: false } : {}; // So that a game can say which it may have.
        const answer = send(store, "p", ++score, { name: sent, now: NOW + score });
        expect(answer, why).toMatchObject({ duplicate: false, scores: [{ result: "counted" }], name: { result: "refused", reason: "bad_name", why, ...allowed } });
        expect(nameOf(store, "p")).toBe("Ann");
        // A look call with it is refused whole: no look, and no player made.
        expect(countLook(store, "p", { hat: "red" }, NOW + 100, LOTS, NOW + 100, sent)).toEqual({ refused: "bad_name", why, ...allowed });
        expect(countLook(store, "nobody", { hat: "red" }, NOW, LOTS, NOW, sent)).toEqual({ refused: "bad_name", why, ...allowed });
      }
      expect(store.all("SELECT 1 FROM player WHERE look_json IS NOT NULL OR external_id = 'nobody'")).toEqual([]);
      // The reason is counted, and the name is written nowhere.
      expect(store.told(NOW + 100).refused).toMatchObject({ bad_name: 12 });
      expect(everything(store)).not.toMatch(/Example|fuck|Ann1234567|aaaaaaaaaa/);
    }));

  it("keeps the newest name, whatever arrives last, and counts an event once", () =>
    inside("names-late", (store) => {
      game(store);
      expect(said(store, "p", "Bea", { now: NOW })).toEqual({ result: "set" });
      expect(said(store, "p", "Ann", { at: NOW - DAY })).toEqual({ result: "kept" });
      expect(said(store, "p", "Bea", { at: NOW - DAY })).toEqual({ result: "same" });
      // The same name, said later, stands from then: an older one that comes after it stays away.
      expect(said(store, "p", "Bea", { now: NOW + 100 })).toEqual({ result: "same" });
      expect(said(store, "p", "Cy", { now: NOW + 100, at: NOW + 50 })).toEqual({ result: "kept" });
      expect(said(store, "p", null, { now: NOW + 200 })).toEqual({ result: "removed" });
      expect(said(store, "p", "Cy", { now: NOW + 200, at: NOW + 150 })).toEqual({ result: "kept" });
      expect(nameOf(store, "p")).toBeNull();
      // Of two from the same moment, none wins over a name, and of two names always the same one.
      expect(said(store, "p", "Cy", { now: NOW + 200 })).toEqual({ result: "kept" });
      said(store, "p", "Cy", { now: NOW + 300 });
      expect(said(store, "p", "Bea", { now: NOW + 300 })).toEqual({ result: "kept" });
      expect(said(store, "p", "Di", { now: NOW + 300 })).toEqual({ result: "set" });
      expect(said(store, "p", null, { now: NOW + 300 })).toEqual({ result: "removed" });

      const event = { player: "p", key: "once", at: NOW + 400, scores: [{ board: "b", score: 1 }], name: "Ed" };
      expect(countEvent(store, event, LOTS, NOW + 400)).toMatchObject({ name: { result: "set" } });
      said(store, "p", "Flo", { now: NOW + 500 });
      expect(countEvent(store, { ...event, at: NOW + 600, name: "Gus" }, LOTS, NOW + 600)).toEqual({ duplicate: true });
      expect(nameOf(store, "p")).toBe("Flo");
    }));

  it("takes a name, a look or both from a look call", () =>
    inside("names-look", (store) => {
      game(store);
      expect(countLook(store, "p", undefined, NOW, LOTS, NOW, "Ann")).toEqual({ ok: true, name: { result: "set" } });
      expect(countLook(store, "p", { hat: "red" }, NOW + 1, LOTS, NOW + 1)).toEqual({ ok: true });
      expect(countLook(store, "p", { hat: "blue" }, NOW + 2, LOTS, NOW + 2, null)).toEqual({ ok: true, name: { result: "removed" } });
      expect(store.all("SELECT look_json, name FROM player")).toEqual([{ look_json: '{"hat":"blue"}', name: null }]);

      // The shapes of the two calls. A long name passes the shape, so that it never costs a score.
      for (const sent of [{ name: "Ann" }, { name: null }, { look: {} }]) expect(lookChange.safeParse({ ...sent, occurred_at: "2026-12-23T12:00:00Z" }).success).toBe(true);
      expect(lookChange.safeParse({ occurred_at: "2026-12-23T12:00:00Z" }).success).toBe(false);
      const event = { player: "p", occurred_at: "2026-12-23T12:00:00Z", scores: [{ board: "b", score: 1 }] };
      for (const name of ["x".repeat(500), null]) expect(eventSchema.safeParse({ ...event, name }).success).toBe(true);
      expect(eventSchema.safeParse({ ...event, name: 7 }).success).toBe(false);
    }));

  it("never has the name in the log of events, whose lines show the name of now", () =>
    inside("names-log", (store) => {
      game(store);
      said(store, "p", "Quillon");
      send(store, "p", 2, { name: "Quillon", scores: [{ board: "none", score: 2 }] });
      expect(lastEvents(store, NOW)).toHaveLength(2);
      expect(JSON.stringify(store.all("SELECT * FROM event_log"))).not.toContain("Quillon");
      expect(lastEvents(store, NOW)).toMatchObject([{}, { name: "Quillon" }]);
      decideName(store, "p", "stop", NOW);
      expect(JSON.stringify(lastEvents(store, NOW))).not.toContain("Quillon");
    }));
});

describe("the developer's answers, and reports", () => {
  it("stops a name, allows it again, and keeps one", () =>
    inside("names-decide", (store) => {
      game(store);
      said(store, "p", "Ann");
      expect(decideName(store, "p", "stop", NOW)).toEqual({ name: null, stopped: true });
      expect(said(store, "p", "Bea", { now: NOW + 1 })).toEqual({ result: "refused", reason: "name_stopped" });
      expect(countLook(store, "p", undefined, NOW + 2, LOTS, NOW + 2, "Bea")).toEqual({ refused: "name_stopped" });
      expect(said(store, "p", null, { now: NOW + 3 })).toEqual({ result: "same" });
      expect(placesOf(store, "p")).toMatchObject({ no_name: true });
      expect(decideName(store, "p", "allow", NOW)).toEqual({ name: null, stopped: false });
      expect(said(store, "p", "Bea", { now: NOW + 4 })).toEqual({ result: "set" });
      expect(decideName(store, "nobody", "stop", NOW)).toEqual({ refused: "no_player" });
    }));

  it("marks a reported name once, lists it, and lets a kept or a changed name be", () =>
    inside("names-report", (store) => {
      game(store);
      said(store, "p", "Ann");
      send(store, "q", 2);
      const { handle } = row(store, "p");
      const none = { of: 0, list: [] };
      reportName(store, "wrong", "Ann", room(1e9), NOW);
      reportName(store, handle, "Bea", room(1e9), NOW);
      expect(reportedNames(store)).toEqual(none);
      const written = () => store.told(NOW).rows_written;
      reportName(store, handle, "Ann", room(1e9), NOW);
      expect(reportedNames(store)).toEqual({ of: 1, list: [{ player: "p", name: "Ann", tag: row(store, "p").name_tag, label: "Ann" }] });
      expect(lines(store, "p").publicTop).toMatchObject({ name: "Ann" }); // A report hides nothing.
      const before = written();
      for (let i = 0; i < 5; i++) reportName(store, handle, "Ann", room(1e9), NOW);
      expect(written()).toBe(before); // One write for each name, whatever a flood sends.

      expect(decideName(store, "p", "keep", NOW, "Ann")).toEqual({ name: "Ann", stopped: false });
      reportName(store, handle, "Ann", room(1e9), NOW);
      expect(reportedNames(store)).toEqual(none);
      said(store, "p", "Ann", { now: NOW + 1 }); // The same name: still kept.
      expect(row(store, "p").name_reported).toBe(-1);
      said(store, "p", "Bea", { now: NOW + 2 });
      expect(row(store, "p").name_reported).toBe(0);
      reportName(store, handle, "Bea", room(1e9), NOW);
      expect(reportedNames(store).of).toBe(1);
      decideName(store, "p", "stop", NOW);
      expect(reportedNames(store)).toEqual(none);
    }));
});

describe("the life of a name", () => {
  it("deletes every name when names are turned off, and keeps the stops", () =>
    inside("names-turned-off", (store) => {
      game(store);
      said(store, "p", "Quillon");
      said(store, "q", "Ramona");
      decideName(store, "q", "stop", NOW);
      reportName(store, row(store, "p").handle, "Quillon", room(1e9), NOW);
      // A check writes nothing, and left out the switch stays, also in a whole setup.
      expect(saveSetup(store, setupSchema.parse({ names: false, check: true }), NOW)).toMatchObject({ saved: false, names: { result: "changed", reads: expect.stringContaining("deletes every stored name") } });
      setUp(store, {});
      setUp(store, { complete: true });
      expect(nameOf(store, "p")).toBe("Quillon");
      expect(readSetup(store)).toMatchObject({ names: { from: "server", number: "shared" } });

      expect(saveSetup(store, setupSchema.parse({ names: false }), NOW)).toMatchObject({ saved: true, names: { result: "changed" } });
      expect(store.all("SELECT name, name_reported, no_name FROM player ORDER BY external_id")).toEqual([{ name: null, name_reported: 0, no_name: 0 }, { name: null, name_reported: 0, no_name: 1 }]);
      expect(everything(store)).not.toMatch(/Quillon|Ramona/);
      setUp(store, { names: true });
      expect(publicTop(store, boardFor(store, "b")!, ALL, 10).list[0]).not.toHaveProperty("name");
      expect(said(store, "q", "Ramona", { now: NOW + 1 })).toEqual({ result: "refused", reason: "name_stopped" });
    }));

  it("is in no table after a deletion", () =>
    inside("names-erase", (store) => {
      game(store);
      said(store, "p", "Quillon");
      reportName(store, row(store, "p").handle, "Quillon", room(1e9), NOW);
      expect(erase(store, "p", NOW + 1, LOTS, NOW + 1)).toMatchObject({ deleted: true });
      expect(everything(store)).not.toContain("Quillon");
      expect(reportedNames(store)).toEqual({ of: 0, list: [] });
    }));

  it("counts as a sign of life, and goes with a quiet player", () =>
    inside("names-quiet", (store) => {
      game(store);
      setUp(store, { guest_days: 30 });
      said(store, "g", "Quillon", { guest: true });
      countLook(store, "g", undefined, NOW + 20 * DAY, LOTS, NOW + 20 * DAY, "Quillon");
      clean(store, NOW + 40 * DAY);
      expect(nameOf(store, "g")).toBe("Quillon");
      clean(store, NOW + 60 * DAY);
      expect(store.all("SELECT 1 FROM player")).toEqual([]);
    }));

  it("merges: the account keeps its name or takes the guest's, and a stop on either side wins", () =>
    inside("names-merge", (store) => {
      game(store);
      const merge = (player: string, guest: string) => expect(mergePlayers(store, player, { guest, add: true }, `m${keys++}`, LOTS, NOW)).toMatchObject({ duplicate: false });
      const guest = (id: string, name: string | null) => send(store, id, 1, { guest: true, ...(name && { name }) });
      const account = (id: string, name: string | null) => send(store, id, 1, { ...(name && { name }) });

      account("a", "Ann"), guest("g1", "Bea");
      merge("a", "g1");
      expect(nameOf(store, "a")).toBe("Ann");

      account("b", null), guest("g2", "Bea");
      reportName(store, row(store, "g2").handle, "Bea", room(1e9), NOW);
      merge("b", "g2");
      expect(row(store, "b")).toMatchObject({ name: "Bea", name_at: NOW, name_reported: 1 });

      guest("g3", "Cy");
      merge("new", "g3");
      expect(nameOf(store, "new")).toBe("Cy");

      account("c", "Di"), guest("g4", "Ed");
      decideName(store, "g4", "stop", NOW);
      merge("c", "g4");
      expect(row(store, "c")).toMatchObject({ name: null, no_name: 1, name_reported: 0 });

      account("d", null), guest("g5", "Flo");
      decideName(store, "d", "stop", NOW);
      merge("d", "g5");
      expect(row(store, "d")).toMatchObject({ name: null, no_name: 1 });
      expect(everything(store)).not.toMatch(/"Ed"|"Flo"|"Di"/);
    }));

  it("is in the person's copy and the export, not in our own copy, and only a stop comes back", () =>
    inside("names-copy", (store) => {
      game(store);
      said(store, "p", "Quillon");
      said(store, "q", "Ramona");
      decideName(store, "q", "stop", NOW);
      const changed = new Date(NOW).toISOString();
      expect(copyOf(store, "p")).toMatchObject({ name: "Quillon", name_changed_at: changed });
      expect(copyOf(store, "q")).toMatchObject({ no_name: true, name_changed_at: changed });

      const theirs = copy(store);
      expect(theirs.join()).toContain('"name":"Quillon"');
      expect(theirs.join()).toContain('"no_name":true');
      const ours = copy(store, true);
      expect(ours.join()).not.toMatch(/Quillon|Ramona|name_changed_at/);
      expect(ours.join()).toContain('"no_name":true');
      expect(ours).toContain('{"names":true}');

      // Our copy, and also one that has names: no name comes back. The developer's server sends it again.
      for (const lines of [ours, theirs]) {
        store.change(NOW, () => {
          for (const table of ["player", "entry", "tally", "event_key", "board", "mechanic", "seat", "rank"]) store.all(`DELETE FROM ${table}`);
          store.all("UPDATE meta SET names = 0");
        });
        restorePart(store, lines, NOW);
        restorePart(store, lines, NOW);
        expect(store.all("SELECT external_id, name, no_name FROM player ORDER BY external_id")).toEqual([
          { external_id: "p", name: null, no_name: 0 },
          { external_id: "q", name: null, no_name: 1 },
        ]);
        expect(readSetup(store)).toMatchObject({ names: { from: "server" } });
      }
    }));

  it("is in no webhook", () =>
    inside("names-hooks", (store) => {
      expect(saveBoards(store, [boardSchema.parse({ key: "day", title: "Day", mode: "best", period: "day" })], false, NOW)).toMatchObject({ saved: true });
      setUp(store, { names: true });
      store.change(NOW, () => saveEndpoint(store, { url: "https://game.example/hooks", events: ["period.closed"], off: false }));
      countEvent(store, { player: "p", key: "k", at: NOW, scores: [{ board: "day", score: 1 }], name: "Quillon" }, LOTS, NOW);
      expect(store.change(NOW + 2 * DAY, () => runDue(store, NOW + 2 * DAY))).toBe(1);
      const [{ body }] = store.all<{ body: string }>("SELECT body FROM outbox") as [{ body: string }];
      expect(body).toContain('"player":"p"');
      expect(body).not.toMatch(/Quillon|"tag"/);
    }));
});

it("gives the Worker what the API, the pages and the frame call", async () => {
  const app = appObject(env, { id: "names-rpc", jurisdiction: "eu" });
  await app.saveSetup(setupSchema.parse({ names: true }), room(1e9));
  expect(await app.look("p", undefined, Date.now(), LOTS, "Ann")).toEqual({ ok: true, name: { result: "set" } });
  const { handle, name_tag: tag } = await runInDurableObject(app, ({ store }) => row(store, "p"));
  await app.reportName(handle, "Ann", room(1e9));
  expect(await app.reportedNames()).toEqual({ of: 1, list: [{ player: "p", name: "Ann", tag, label: "Ann" }] });
  expect(await app.decideName("p", "stop", room(1e9))).toEqual({ name: null, stopped: true });
  expect((await app.rules()).names).toMatchObject({ from: "server", change_days: 7 });
  expect((await app.exportPart(null, true)).lines.join()).not.toMatch(/\bAnn\b/);
});
