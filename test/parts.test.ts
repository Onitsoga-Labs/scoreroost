import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import { plainBoard } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { dropCreations, relist } from "../worker/app-object/creations";
import { erase } from "../worker/app-object/erase";
import { restorePart } from "../worker/app-object/export";
import { mergePlayers } from "../worker/app-object/merge";
import { experimentLife } from "../worker/app-object/experiment";
import { partOf } from "../worker/app-object/parts";
import { endOf } from "../worker/app-object/recent";
import { partLines } from "../worker/app-object/progress";
import { type Refusal, countLook } from "../worker/app-object/score";
import { readSetup, rulesOf, saveSetup, turnedOff } from "../worker/app-object/setup";
import { DAY, type Store } from "../worker/app-object/store";
import { opensUp } from "../worker/apps";
import { APP_TABLES } from "../worker/end-dates";
import { restoreRules } from "../worker/restore-rules";
import { board, setup as setupSchema } from "../worker/schemas";
import { fill } from "./agent";
import { room } from "./room";

/* What happens to the tables of the parts when a player goes, when two become one, and when a day ends. What is in them comes from the features, and stands here as plain rows. */

const NOW = Date.parse("2026-12-23T12:00:00Z");
const LOTS = room(1e9);
const [ANN, BOB, CAT] = [1, 2, 3];
const inside = (name: string, run: (store: Store) => void) => runInDurableObject(appObject(env, { id: `parts ${name}`, jurisdiction: "eu" }), ({ store }) => run(store));
/** An app with three players. The account is ann, and the guest is bob. */
const people = (store: Store) => ["ann", "bob", "cat"].forEach((id) => countLook(store, id, { avatar: 1 }, NOW, LOTS, NOW));
const row = (store: Store, table: string, values: Record<string, SqlStorageValue>) =>
  store.all(`INSERT INTO ${table} (${Object.keys(values).map((name) => `"${name}"`)}) VALUES (${Object.keys(values).map(() => "?")})`, ...Object.values(values));
const merge = (store: Store, more: object = {}) => mergePlayers(store, "ann", { guest: "bob", any: true, add: false, ...more } as never, "merge", LOTS, NOW);
const joined = (store: Store, more: object = {}) => expect(merge(store, more)).not.toHaveProperty("refused");
const handles = (store: Store) => store.all<{ handle: string }>("SELECT handle FROM player ORDER BY number").map(({ handle }) => handle);
const cleanAll = (store: Store, now: number) => { while (clean(store, now)); };

const inbox = (player: number, id: number, more: object = {}) => ({ player, id, kind: "direct", ends: NOW + 90 * DAY, ...more });
const purchase = (id: string, player: number, more: object = {}) => ({ id, player, store: "apple", quantity: 1, gave_json: '[["item",1,1]]', test: 0, bought: NOW, news: NOW, ...more });
const creation = (code: string, player: number, more: object = {}) => ({ code, player, title: "A level", tags_json: "[]", version: 1, state: "shown", listed: 1, made: NOW, changed: NOW, bytes: 100, content: "x", ...more });
let starts = NOW;
const cup = (id: string, more: object = {}) => ({ id, tournament: 1, starts: starts++, state: "running", settings_json: "{}", players: 3, ...more });

it("takes a deleted player out of the rows of others too, and keeps what must outlive them without them", () =>
  inside("deletion", (store) => {
    people(store);
    const [ann, bob] = handles(store) as [string, string, string];
    row(store, "inbox", inbox(ANN, 1, { about: BOB }));
    row(store, "push", { player: ANN, kind: "k", key: "1", about: BOB, due: NOW, ends: NOW + DAY });
    row(store, "play_invite", { player: ANN, other: BOB, sent: NOW, ends: NOW + 1, state: "open", gone: NOW + DAY });
    row(store, "referral", { player: ANN, other: BOB, ends: NOW + DAY });
    // Bob's list was cut, so cat is not in it, and still has him.
    row(store, "met", { player: BOB, list_json: JSON.stringify([[ann, NOW]]), dropped: 1, ends: NOW + DAY });
    row(store, "met", { player: ANN, list_json: JSON.stringify([[bob, NOW]]), ends: NOW + DAY });
    row(store, "met", { player: CAT, list_json: JSON.stringify([[bob, NOW], [ann, NOW]]), ends: NOW + DAY });
    row(store, "purchase", purchase("again", BOB, { goes: NOW + 180 * DAY }));
    row(store, "purchase", purchase("once", BOB));
    row(store, "cup", cup("open", { state: "open" }));
    row(store, "cup", cup("runs"));
    for (const [id, player] of [["open", BOB], ["runs", ANN], ["runs", BOB]] as const) row(store, "cup_player", { cup: id, player, joined: NOW });
    row(store, "cup_match", { cup: "runs", round: 1, slot: 1, a: ANN, b: BOB });
    row(store, "cup_match", { cup: "runs", round: 0, slot: 1, a: BOB, b: CAT, won: 1, how: "played" });
    row(store, "creation", creation("BOBSBOBS", BOB, { guest: 1 }));
    row(store, "creation", creation("ANNSANNS", ANN, { likes: 2, plays: 2, bytes: 9000 }));
    for (const player of [BOB, CAT]) row(store, "creation_mark", { player, code: "ANNSANNS", played: 1, liked: 1 });
    store.all("UPDATE meta SET creation_bytes = 14000, creation_guest_bytes = 5000, creation_marks = 2");

    expect(erase(store, "bob", NOW + 1, LOTS, NOW + 1)).toMatchObject({ deleted: true });
    for (const table of ["inbox", "push", "play_invite", "referral"]) expect(store.all(`SELECT * FROM ${table}`), table).toEqual([]);
    expect(store.all("SELECT player, list_json FROM met")).toEqual([{ player: CAT, list_json: JSON.stringify([[ann, NOW]]) }]);
    expect(store.all("SELECT id, player, gave_json FROM purchase")).toEqual([{ id: "again", player: null, gave_json: "[]" }]);
    expect(store.all("SELECT id, players FROM cup ORDER BY id")).toEqual([{ id: "open", players: 2 }, { id: "runs", players: 3 }]);
    expect(store.all("SELECT round, a, b, won, how FROM cup_match ORDER BY round")).toEqual([{ round: 0, a: 0, b: CAT, won: 1, how: "played" }, { round: 1, a: ANN, b: 0, won: 1, how: "gone" }]);
    expect(store.all("SELECT code, likes, plays FROM creation")).toEqual([{ code: "ANNSANNS", likes: 1, plays: 2 }]);
    expect(store.all("SELECT * FROM creation_left")).toEqual([{ period: "BOBSBOBS.1", marks: 1 }]);
    expect(store.all("SELECT creation_bytes, creation_guest_bytes, creation_marks FROM meta")).toEqual([{ creation_bytes: 9000, creation_guest_bytes: 0, creation_marks: 1 }]);
  }));

it("joins the inbox, the noes and the devices of two players, and a no of either side wins", () =>
  inside("messages", (store) => {
    people(store);
    for (let id = 1; id <= 99; id++) row(store, "inbox", inbox(ANN, id));
    row(store, "inbox", inbox(ANN, 100, { key: "same", about: BOB }));
    row(store, "inbox", inbox(BOB, 5, { gift_json: "{}" })); // Old, but nobody took the gift.
    row(store, "inbox", inbox(BOB, 200, { key: "k" }));
    row(store, "inbox", inbox(CAT, 1, { about: BOB }));
    row(store, "told", { player: ANN, push: 1, news: 1, zone: "Europe/Lisbon", language: "pt", off_json: '["a"]', read_to: 5, day: "2026-12-23", sent: 2, said_json: '{"t":5}' });
    row(store, "told", { player: BOB, push: 1, news: 0, off_json: '["b"]', read_to: 9, day: "2026-12-23", sent: 1, said_json: '{"t":7}' });
    for (let i = 1; i <= 4; i++) for (const player of [ANN, BOB]) row(store, "receiver", { player, id: `${player}-${i}`, channel: "fcm", app: "x", address: "made up", seen: NOW + i });
    row(store, "push", { player: BOB, kind: "direct", key: "k", line: 200, due: NOW, ends: NOW + DAY });
    row(store, "push", { player: BOB, kind: "direct", key: "lost", line: 7, due: NOW, ends: NOW + DAY });
    row(store, "news_taken", { player: BOB, news: 4 });
    joined(store);
    const lines = store.all<{ id: number; gift_json: string | null }>("SELECT id, gift_json FROM inbox WHERE player = ? ORDER BY id", ANN);
    expect([lines.length, lines.some(({ gift_json }) => gift_json), lines.at(-1)!.id]).toEqual([100, true, 200]);
    expect(lines.some(({ id }) => id === 100)).toBe(false); // It was about the player themself.
    expect(store.all("SELECT player, about FROM inbox WHERE about IS NOT NULL")).toEqual([{ player: CAT, about: ANN }]);
    expect(store.all("SELECT * FROM told")).toEqual([{ player: ANN, language: "pt", zone: "Europe/Lisbon", push: 1, news: 0, off_json: '["a","b"]', read_to: 9, day: "2026-12-23", sent: 3, awaited: 0, said_json: '{"t":7}' }]);
    expect(store.all("SELECT id FROM receiver ORDER BY id")).toEqual(["1-2", "1-3", "1-4", "2-3", "2-4"].map((id) => ({ id })));
    expect(store.all("SELECT player, key FROM push")).toEqual([{ player: ANN, key: "k" }]);
    expect(store.all("SELECT * FROM news_taken")).toEqual([{ player: ANN, news: 4 }]);
  }));

it("changes the keys that have the number of a guest who becomes another player, or the next player with it gets old news", () =>
  inside("keys", (store) => {
    people(store);
    const asked = (player: number, id: number, about: number) => row(store, "inbox", inbox(player, id, { kind: "friend.asked", key: `friend ${about}`, about }));
    const rings = (player: number, key: string, more: object) => row(store, "push", { player, kind: "friend.asked", key, due: NOW, ends: NOW + DAY, ...more });
    countLook(store, "dan", { avatar: 1 }, NOW, LOTS, NOW);
    const DAN = 4;
    asked(CAT, 1, BOB);
    rings(CAT, `friend ${BOB}`, { about: BOB, line: 1 });
    // Both asked dan, so one request is left.
    asked(DAN, 1, ANN);
    asked(DAN, 2, BOB);
    rings(DAN, `friend ${ANN}`, { about: ANN, line: 1 });
    rings(DAN, `friend ${BOB}`, { about: BOB, line: 2 });
    // The play invites of the guest end with the merge.
    row(store, "inbox", inbox(CAT, 2, { kind: "invite", key: `invite ${BOB}`, about: BOB }));
    row(store, "inbox", inbox(BOB, 1, { kind: "invite", key: `invite ${CAT}`, about: CAT }));
    rings(CAT, `invite ${BOB}`, { kind: "invite", about: BOB, line: 2 });
    rings(BOB, `invite ${CAT}`, { kind: "invite", about: CAT, line: 1 });
    joined(store);
    expect(store.all("SELECT player, id, key, about FROM inbox ORDER BY player, id")).toEqual([{ player: CAT, id: 1, key: `friend ${ANN}`, about: ANN }, { player: DAN, id: 1, key: `friend ${ANN}`, about: ANN }]);
    expect(store.all("SELECT player, key, about, line FROM push ORDER BY player")).toEqual([{ player: CAT, key: `friend ${ANN}`, about: ANN, line: 1 }, { player: DAN, key: `friend ${ANN}`, about: ANN, line: 1 }]);
  }));

it("lets nothing ring after a merge when one of the two said no", () =>
  inside("no push", (store) => {
    people(store);
    row(store, "told", { player: ANN, push: 0 });
    row(store, "told", { player: BOB, push: 1, news: 1, zone: "Europe/Lisbon", language: "pt" });
    row(store, "receiver", { player: BOB, id: "b", channel: "fcm", app: "x", address: "made up", seen: NOW });
    row(store, "push", { player: BOB, kind: "direct", key: "k", due: NOW, ends: NOW + DAY });
    store.all("UPDATE player SET no_invites = 1, no_recent = 1, no_groups = 1, no_creations = 1 WHERE number = ?", BOB);
    row(store, "grouped", { player: ANN, kind: 1, value: "lisbon" });
    row(store, "grouped", { player: BOB, kind: 2, value: "school" });
    row(store, "met", { player: BOB, list_json: '[["someone",1]]', ends: NOW + DAY });
    joined(store);
    expect(store.all("SELECT push, news, zone, language FROM told")).toEqual([{ push: 0, news: 0, zone: "UTC", language: null }]);
    for (const table of ["receiver", "push", "grouped", "met"]) expect(store.all(`SELECT * FROM ${table}`), table).toEqual([]);
    expect(store.all("SELECT no_invites, no_recent, no_groups, no_creations FROM player WHERE number = ?", ANN)).toEqual([{ no_invites: 1, no_recent: 1, no_groups: 1, no_creations: 1 }]);
  }));

it("joins links, groups and recent players", () =>
  inside("social", (store) => {
    people(store);
    const [ann, bob, cat] = handles(store) as [string, string, string];
    row(store, "play_invite", { player: BOB, other: CAT, sent: NOW, ends: NOW + 1, state: "open", gone: NOW + DAY });
    row(store, "invite_link", { code: "AAAA", player: BOB, created: NOW, ends: NOW + DAY });
    row(store, "referral", { player: ANN, other: BOB, ends: NOW + DAY });
    row(store, "referral", { player: CAT, other: BOB, ends: NOW + DAY });
    row(store, "referral", { player: BOB, other: CAT, ends: NOW + DAY });
    store.all("UPDATE player SET referred = number"); // 1 and 2.
    row(store, "grouped", { player: ANN, kind: 1, value: "lisbon" });
    row(store, "grouped", { player: BOB, kind: 1, value: "porto" });
    row(store, "grouped", { player: BOB, kind: 2, value: "school" });
    const others = Array.from({ length: 15 }, (_, i) => [`h${i}`, NOW - i]);
    row(store, "met", { player: ANN, list_json: JSON.stringify([[bob, NOW], [cat, NOW - 50], ...others]), ends: NOW + DAY });
    row(store, "met", { player: BOB, list_json: JSON.stringify([[ann, NOW], [cat, NOW + 5], ...others.map(([h, at]) => [`${h}b`, at])]), ends: NOW + 2 * DAY });
    row(store, "met", { player: CAT, list_json: JSON.stringify([[bob, NOW]]), ends: NOW + DAY });
    joined(store);
    expect(store.all("SELECT * FROM play_invite")).toEqual([]);
    expect(store.all("SELECT player FROM invite_link")).toEqual([{ player: ANN }]);
    expect(store.all("SELECT player, other FROM referral")).toEqual([{ player: CAT, other: ANN }]); // Not the guest's own: ann was there before.
    expect(store.all("SELECT referred FROM player WHERE number = ?", ANN)).toEqual([{ referred: 3 }]);
    expect(store.all("SELECT player, kind, value FROM grouped")).toEqual([{ player: ANN, kind: 1, value: "lisbon" }, { player: ANN, kind: 2, value: "school" }]);
    const [met, theirs] = store.all<{ player: number; list_json: string; dropped: number; ends: number }>("SELECT * FROM met");
    const list = JSON.parse(met!.list_json) as [string, number][];
    expect([met!.player, list.length, met!.dropped, met!.ends, list[0]]).toEqual([ANN, 20, 1, list.at(-1)![1] + 7 * DAY, [cat, NOW + 5]]);
    expect(met!.list_json).not.toContain(ann);
    expect(met!.list_json).not.toContain(bob);
    // Cat has the one who stays in the place of the guest, so both leave the list of the other.
    expect([theirs!.player, theirs!.list_json]).toEqual([CAT, JSON.stringify([[ann, NOW]])]);
    expect(erase(store, "ann", NOW + 1, LOTS, NOW + 1)).toMatchObject({ deleted: true });
    expect(store.all("SELECT * FROM met")).toEqual([]);
  }));

it("puts nobody into a list of recent players who said no", () =>
  inside("met no", (store) => {
    people(store);
    const [ann, bob, cat] = handles(store) as [string, string, string];
    row(store, "met", { player: BOB, list_json: JSON.stringify([[cat, NOW]]), ends: NOW + 7 * DAY });
    row(store, "met", { player: CAT, list_json: JSON.stringify([[bob, NOW]]), ends: NOW + 7 * DAY });
    store.all("UPDATE player SET no_recent = 1 WHERE number = ?", CAT);
    joined(store);
    expect(store.all<{ list_json: string }>("SELECT list_json FROM met").filter(({ list_json }) => [ann, bob, cat].some((one) => list_json.includes(one)))).toEqual([]);
  }));

it("ends a line of two recent players in both lists on the same day, so a deletion finds every list", () =>
  inside("met ends", (store) => {
    people(store);
    const [ann, bob, cat] = handles(store) as [string, string, string];
    const later = NOW + 6 * DAY;
    row(store, "met", { player: ANN, list_json: JSON.stringify([[cat, later], [bob, NOW]]), ends: endOf([[cat, later], [bob, NOW]]) });
    row(store, "met", { player: BOB, list_json: JSON.stringify([[ann, NOW]]), ends: endOf([[ann, NOW]]) });
    row(store, "met", { player: CAT, list_json: JSON.stringify([[ann, later]]), ends: endOf([[ann, later]]) });
    cleanAll(store, NOW + 6.9 * DAY);
    expect(store.all("SELECT 1 FROM met")).toHaveLength(3);
    cleanAll(store, NOW + 8 * DAY);
    expect(store.all("SELECT * FROM met ORDER BY player")).toEqual([
      { player: ANN, list_json: JSON.stringify([[cat, later]]), dropped: 0, ends: later + 7 * DAY },
      { player: CAT, list_json: JSON.stringify([[ann, later]]), dropped: 0, ends: later + 7 * DAY },
    ]);
    cleanAll(store, later + 8 * DAY);
    expect(store.all("SELECT * FROM met")).toEqual([]);
  }));

it("asks which of two stacks stands, and gives every other item to the player who stays", () => {
  const seed = (store: Store) => {
    people(store);
    for (const [id, key, settings] of [[1, "arrows", '{"stack":true,"most":10}'], [2, "hat", "{}"], [3, "boat", "{}"]] as const) row(store, "extra", { id, kind: "item", key, title: key, settings_json: settings });
    for (const [player, amount] of [[ANN, 6], [BOB, 7]] as const) row(store, "owned", { player, item: 1, amount });
    row(store, "owned", { player: ANN, item: 2, amount: 1, ends: NOW + DAY });
    row(store, "owned", { player: BOB, item: 2, amount: 1, earned: 1 });
    row(store, "owned", { player: BOB, item: 3, amount: 1 });
    for (const player of [ANN, BOB]) row(store, "owned_log", { player, number: 1, item: 1, amount: 6, why: "call", at: NOW });
    row(store, "purchase", purchase("theirs", BOB));
    row(store, "code_used", { player: BOB, batch: 1, at: NOW });
    row(store, "rating", { player: ANN, ladder: 4, rating: 1500, games: 3, period: "", disputes: 0, at: NOW });
    row(store, "rating", { player: BOB, ladder: 4, rating: 1700, games: 9, period: "", disputes: 2, at: NOW });
    store.all(`UPDATE player SET worn_json = '{"head":"hat"}' WHERE number = ?`, BOB);
  };
  const cases = [["add", { add: true }, 10, -3], ["player", { keep: "player" }, 6, -7], ["guest", { keep: "guest" }, 7, -6]] as const;
  return Promise.all(cases.map(([name, how, amount, change]) =>
    inside(`stacks ${name}`, (store) => {
      seed(store);
      expect(merge(store)).toEqual({ refused: "both_have_totals" });
      expect(store.all("SELECT player, amount FROM owned WHERE item = 1")).toEqual([{ player: ANN, amount: 6 }, { player: BOB, amount: 7 }]); // Nothing was written.
      joined(store, how);
      expect(store.all("SELECT player, item, amount, ends FROM owned")).toEqual([{ player: ANN, item: 1, amount, ends: null }, { player: ANN, item: 2, amount: 1, ends: null }, { player: ANN, item: 3, amount: 1, ends: null }]);
      expect(store.all("SELECT number, amount, why FROM owned_log")).toEqual([{ number: 1, amount: 6, why: "call" }, { number: 2, amount: 6, why: "call" }, { number: 3, amount: change, why: "merge" }]);
      expect(store.all("SELECT worn_json FROM player WHERE number = ?", ANN)).toEqual([{ worn_json: '{"head":"hat"}' }]);
      for (const table of ["purchase", "code_used"]) expect(store.all(`SELECT player FROM ${table}`), table).toEqual([{ player: ANN }]);
      expect(store.all("SELECT player, rating, games, disputes FROM rating")).toEqual([{ player: ANN, rating: 1700, games: 9, disputes: 2 }]);
    })));
});

it("makes one player of two in a room, in a tournament and among creations", () =>
  inside("together", (store) => {
    people(store);
    for (const id of ["both", "his"]) row(store, "room", { id, kind: 1, state: "running", payer: "player", ranked: 1, made: NOW, ends: NOW + DAY });
    row(store, "room_seat", { room: "both", seat: 0, player: ANN, at: NOW });
    row(store, "room_seat", { room: "both", seat: 1, player: BOB, at: NOW });
    row(store, "room_seat", { room: "his", seat: 0, player: BOB, at: NOW });

    row(store, "cup", cup("open", { state: "open", players: 3 }));
    row(store, "cup", cup("score", { players: 2, settings_json: `{"kind":"score"}` }));
    row(store, "cup", cup("runs", { players: 4 }));
    for (const [id, player, more] of [["open", ANN, {}], ["open", BOB, {}], ["score", ANN, { score: 5 }], ["score", BOB, { score: 9 }], ["runs", ANN, { out: 1 }], ["runs", BOB, {}]] as const) row(store, "cup_player", { cup: id, player, joined: NOW, ...more });
    row(store, "cup_match", { cup: "runs", round: 1, slot: 1, a: ANN, b: CAT, won: 2, how: "played" });
    row(store, "cup_match", { cup: "runs", round: 1, slot: 2, a: BOB, b: 9 });

    row(store, "creation", creation("BOBSBOBS", BOB, { guest: 1, likes: 1, plays: 1 }));
    row(store, "creation", creation("CATSCATS", CAT, { likes: 2, plays: 2 }));
    row(store, "creation_mark", { player: ANN, code: "BOBSBOBS", played: 1, liked: 1 });
    row(store, "creation_mark", { player: ANN, code: "CATSCATS", played: 1, liked: 1 });
    row(store, "creation_mark", { player: BOB, code: "CATSCATS", played: 1, liked: 1, reason: "rude", reported: NOW });
    store.all("UPDATE meta SET creation_bytes = 10000, creation_guest_bytes = 5000, creation_marks = 3");
    store.all("UPDATE player SET hidden_dev = 2 WHERE number = ?", ANN);
    store.all("UPDATE player SET creation_day = '2026-12-23', creation_writes = number, creation_reports = 1 WHERE number < 3");
    joined(store);

    expect(store.all("SELECT id, ranked FROM room ORDER BY id")).toEqual([{ id: "both", ranked: 0 }, { id: "his", ranked: 1 }]);
    expect(store.all("SELECT room, player FROM room_seat ORDER BY room")).toEqual([{ room: "both", player: ANN }, { room: "his", player: ANN }]);
    expect(store.all("SELECT cup, player, score, out FROM cup_player ORDER BY cup")).toEqual([{ cup: "open", player: ANN, score: null, out: null }, { cup: "runs", player: ANN, score: null, out: null }, { cup: "score", player: ANN, score: 9, out: null }]);
    expect(store.all("SELECT id, players FROM cup ORDER BY id")).toEqual([{ id: "open", players: 2 }, { id: "runs", players: 4 }, { id: "score", players: 1 }]);
    expect(store.all("SELECT slot, a, b, won FROM cup_match")).toEqual([{ slot: 1, a: 0, b: CAT, won: 2 }, { slot: 2, a: ANN, b: 9, won: null }]);
    expect(store.all("SELECT code, player, listed, guest, likes, plays FROM creation ORDER BY code")).toEqual([{ code: "BOBSBOBS", player: ANN, listed: 0, guest: 0, likes: 0, plays: 1 }, { code: "CATSCATS", player: CAT, listed: 1, guest: 0, likes: 1, plays: 1 }]);
    expect(store.all("SELECT player, code, reason FROM creation_mark")).toEqual([{ player: ANN, code: "CATSCATS", reason: "rude" }]);
    expect(store.all("SELECT creation_bytes, creation_guest_bytes, creation_marks FROM meta")).toEqual([{ creation_bytes: 10000, creation_guest_bytes: 0, creation_marks: 1 }]);
    expect(store.all("SELECT creation_day, creation_writes, creation_reports FROM player WHERE number = ?", ANN)).toEqual([{ creation_day: "2026-12-23", creation_writes: 3, creation_reports: 2 }]);
    store.all("UPDATE player SET hidden_dev = 0 WHERE number = ?", ANN);
    relist(store, ANN);
    expect(store.all("SELECT listed FROM creation WHERE player = ?", ANN)).toEqual([{ listed: 1 }]);
    dropCreations(store, []);
    expect(store.all("SELECT * FROM creation_left")).toEqual([]);
  }));

/** Each new table with a date, and the last moment of a row that still stays on NOW. */
const DATED = ["receiver", "push", "pushed", "play_invite", "invite_link", "referral", "owned_log", "crash", "crash_day", "crash_sample", "experiment", "experiment_day", "experiment_done"];
it("removes each row with a date on its day, and not a day before", () =>
  inside("dates", (store) => {
    people(store);
    for (const table of DATED) {
      const { column, days } = APP_TABLES[table] as { column: string; days: number };
      const ago = (days: number) => (column === "day" ? new Date(NOW - days * DAY).toISOString().slice(0, 10) : NOW - days * DAY);
      if (table !== "referral") fill(store, table, CAT, { [column]: ago(days + 2), key: "old", crash: "old", id: table === "experiment" ? 6 : "old", code: "old" });
      fill(store, table, BOB, { [column]: ago(days - 1), id: table === "experiment" ? 7 : "stays", key: "stays", code: "stays", experiment: 7, crash: "stays" });
    }
    const left = () => DATED.map((table) => [table, store.all(`SELECT 1 FROM ${table}`).length]);
    cleanAll(store, NOW);
    expect(left()).toEqual(DATED.map((table) => [table, 1]));
    cleanAll(store, NOW + 2 * DAY);
    expect(left().filter(([table]) => !["pushed", "receiver", "push"].includes(table as string))).toEqual(DATED.filter((table) => !["pushed", "receiver", "push"].includes(table)).map((table) => [table, 0]));
  }));

it("ends what no date alone decides: messages, news, groups, items, codes, purchases, rooms, tournaments and creations", () =>
  inside("ends", (store) => {
    people(store);
    for (const [player, id, ends] of [[ANN, 1, NOW - 1], [ANN, 2, NOW + 60 * DAY], [BOB, 1, NOW - 1]] as const) row(store, "inbox", inbox(player, id, { ends }));
    for (const [id, ends] of [[1, NOW - 31 * DAY], [2, NOW - 29 * DAY]] as const) {
      row(store, "news", { id, state: "ended", texts_json: "{}", starts: 0, ends, created: 0 });
      row(store, "news_taken", { player: ANN, news: id });
      row(store, "code_batch", { id, key: `b${id}`, title: "x", gives_json: "[]", from: "server", ends });
      row(store, "code_once", { code: `c${id}`, batch: id });
      row(store, "code_used", { player: ANN, batch: id, at: NOW });
    }
    for (const [id, key] of [[1, "city"], [2, "hat"]] as const) row(store, "extra", { id, kind: "item", key, title: key, settings_json: "{}" });
    const today = Math.floor(NOW / DAY);
    for (const [player, value, day] of [[ANN, null, today - 1], [BOB, null, today], [CAT, "lisbon", today - 9]] as const) row(store, "grouped", { player, kind: 1, value, day });
    row(store, "owned", { player: ANN, item: 2, amount: 1, ends: NOW - 1 });
    row(store, "owned", { player: BOB, item: 2, amount: 1, ends: NOW + 60 * DAY });
    store.all(`UPDATE player SET worn_json = '{"head":"hat","hand":"city"}' WHERE number = ?`, ANN);
    for (const [id, goes] of [["over", NOW - 1], ["stays", NOW + DAY]] as const) {
      row(store, "purchase", purchase(id, ANN, { goes }));
      row(store, "room", { id, kind: 1, state: "over", payer: "player", made: 0, ends: goes });
      row(store, "room_seat", { room: id, seat: 0, player: ANN, at: 0 });
    }
    for (const [id, ago] of [["over", 91], ["pays", 91], ["late", 89]] as const) {
      row(store, "cup", cup(id, { state: "done", ended: NOW - ago * DAY }));
      row(store, "cup_player", { cup: id, player: ANN, joined: 0 });
      row(store, "cup_match", { cup: id, round: 1, slot: 1, a: ANN, b: BOB });
    }
    row(store, "timer", { kind: "cup", ref: "pays", due: NOW });
    row(store, "creation", creation("DOWNDOWN", ANN, { state: "down", listed: 0, ends: NOW - 1 }));
    row(store, "creation", creation("UPUPUPUP", ANN));
    store.all("UPDATE meta SET creation_bytes = 10000");

    cleanAll(store, NOW);
    const ids = (query: string) => store.all<{ id: SqlStorageValue }>(query).map(({ id }) => id);
    expect(ids("SELECT player || '-' || id AS id FROM inbox ORDER BY 1")).toContain("1-2");
    for (const table of ["news", "code_batch"]) expect(ids(`SELECT id FROM ${table}`), table).toEqual([2]);
    for (const [table, column] of [["news_taken", "news"], ["code_once", "batch"], ["code_used", "batch"]]) expect(ids(`SELECT ${column} AS id FROM ${table}`), table).toEqual([2]);
    expect(ids("SELECT player AS id FROM grouped")).toEqual([BOB, CAT]);
    expect(ids("SELECT player AS id FROM owned")).toEqual([BOB]);
    expect(store.all("SELECT player, amount, why FROM owned_log")).toEqual([{ player: ANN, amount: -1, why: "ended" }]);
    expect(store.all("SELECT worn_json FROM player WHERE number = ?", ANN)).toEqual([{ worn_json: '{"hand":"city"}' }]);
    for (const [table, column] of [["purchase", "id"], ["room", "id"], ["room_seat", "room"]]) expect(ids(`SELECT ${column} AS id FROM ${table}`), table).toEqual(["stays"]);
    for (const [table, column] of [["cup", "id"], ["cup_player", "cup"], ["cup_match", "cup"]]) expect(ids(`SELECT ${column} AS id FROM ${table} ORDER BY 1`), table).toEqual(["late", "pays"]);
    expect(ids("SELECT code AS id FROM creation")).toEqual(["UPUPUPUP"]);
    expect(ids("SELECT creation_bytes AS id FROM meta")).toEqual([5000]);

    // Every inbox had its turn within a week. Creations go 30 days after they were turned off.
    store.all("UPDATE meta SET creations_off = '2026-12-23'");
    for (let day = 1; day <= 29; day++) cleanAll(store, NOW + day * DAY);
    expect(ids("SELECT player || '-' || id AS id FROM inbox")).toEqual(["1-2"]);
    expect(ids("SELECT code AS id FROM creation")).toEqual(["UPUPUPUP"]);
    cleanAll(store, NOW + 30 * DAY);
    expect(ids("SELECT code AS id FROM creation")).toEqual([]);
    expect(ids("SELECT creation_bytes AS id FROM meta")).toEqual([0]);
  }));

it("writes no row of the parts for an app without them, and still refuses a line of a copy that nobody knows", () =>
  inside("without", (store) => {
    people(store);
    joined(store);
    erase(store, "cat", NOW + 1, LOTS, NOW + 1);
    cleanAll(store, NOW);
    for (const table of ["met", "told", "owned_log", "creation_left", "grouped"]) expect(store.all(`SELECT * FROM ${table}`), table).toEqual([]);
    for (const line of ['{"made_up":{"player":"ann"}}', '{"player":5}']) expect(() => restorePart(store, [line], NOW)).toThrow("The copy has a line that does not fit.");
  }));

/* The setup of the parts. Most have no schema here yet, so each save goes to the plan as a builder's schema would give it. */

const save = (store: Store, sent: object) => {
  const said = saveSetup(store, { ...setupSchema.parse({}), ...sent } as never, NOW);
  return said as unknown as Record<string, unknown> & { items: { result: string }[]; turned_off?: { kind: string; key: string }[] };
};
const thing = (key: string, more: object = {}) => ({ key, title: key, off: false, ...more });
const BOARDS = ["b", "c"].map((key) => board.parse({ key, title: key, mode: "latest" }));
const ALL = {
  boards: BOARDS,   items: [thing("hat")], products: [thing("pack", { kind: "once", apple: "pack", google: null, gives: [{ item: "hat", amount: 1 }] })], groups: [thing("city", { from: "server" })], rooms: [thing("duel")], ladders: [thing("chess", { board: "b", referee: "agree" })], tournaments: [thing("cup")],
  messages: setupSchema.parse({ messages: { templates: [{ key: "hello", on: "server", title: "Hello", text: "Welcome back." }] } }).messages, crashes: true, item_use: { from: "everyone" },
};
const off = (store: Store) => { const { items, products, groups, rooms, ladders, tournaments, templates } = rulesOf(store); return Object.fromEntries([...items, ...products, ...groups, ...rooms, ...ladders, ...tournaments, ...templates].map((one) => [one.key, one.off])); };

it("keeps every new part that a file leaves out, and turns off what a list with `complete` leaves out", () =>
  inside("setup", (store) => {
    expect(save(store, ALL)).toMatchObject({ saved: true, items: [{ key: "hat", result: "created" }], crashes: { result: "changed" }, item_use: { result: "changed" } });
    expect(partOf(store, "crashes")).toBe(true);
    expect(save(store, ALL)).toMatchObject({ items: [{ result: "same" }], crashes: { result: "same" } });
    const plain = save(store, { complete: true, boards: BOARDS });
    expect([plain.turned_off ?? [], "items" in plain, "crashes" in plain]).toEqual([[], false, false]);
    expect(Object.values(off(store))).toEqual(Array(7).fill(false));

    expect(store.all("SELECT groups_left FROM meta")).toEqual([{ groups_left: 0 }]);
    save(store, { complete: true, boards: BOARDS, items: [], products: [], groups: [], rooms: [], ladders: [], tournaments: [], messages: { templates: [] } });
    // Players paid for items and products, so those go off only by name.
    expect(off(store)).toEqual({ hat: false, pack: false, city: true, duel: true, chess: true, cup: true, hello: true });
    expect(store.all("SELECT groups_left FROM meta")).toEqual([{ groups_left: 1 }]);
    save(store, { items: [thing("hat", { off: true })], products: [{ ...ALL.products[0], off: true }], crashes: false, item_use: null });
    expect([off(store).hat, partOf(store, "crashes"), partOf(store, "item_use")]).toEqual([true, null, null]);
    expect(readSetup(store)).not.toHaveProperty("crashes");
  }));

it("keeps what a player has from a thing, and has a most for each list", () =>
  inside("held", (store) => {
    people(store);
    save(store, { currencies: [thing("x", { earn: [], levels: null, boost: null, most: null })], items: [thing("potion", { stack: true })], groups: [thing("city", { from: "server" })], boards: BOARDS, ladders: [thing("chess", { board: "b", referee: "agree" })] });
    const { items, groups, ladders } = rulesOf(store);
    save(store, { items: [thing("potion", { stack: true, most: 5 })], ladders: [thing("chess", { board: "c", referee: "agree" })] }); // Nobody has anything yet.
    row(store, "owned", { player: ANN, item: items[0]!.id, amount: 1 });
    row(store, "grouped", { player: ANN, kind: groups[0]!.id, value: "x" });
    row(store, "rating", { player: ANN, ladder: ladders[0]!.id, rating: 1000, games: 1, period: "", at: NOW });
    for (const [wrong, item] of [[{ items: [thing("potion", { stack: false })] }, "potion"], [{ groups: [thing("city", { from: "player" })] }, "city"], [{ ladders: [thing("chess", { board: "b", referee: "agree" })] }, "chess"]] as const)
      expect(save(store, wrong), item).toMatchObject({ refused: "setup_in_use" });
    expect(save(store, { items: [thing("potion", { stack: true, most: 9, price: { currency: "x", amount: 1 } })] })).toMatchObject({ saved: true });
    expect(save(store, { groups: ["a", "b", "c"].map((key) => thing(key)) })).toHaveProperty("refused");
    expect(rulesOf(store).groups).toHaveLength(1);
  }));

it("opens a change of a new part only to an owner and an admin, but for items that only the server uses", () => {
  const opens = (sent: object, saved: object = {}) => opensUp(sent as never, saved as never);
  expect([opens({ crashes: true }), opens({ crashes: false }), opens({ messages: null }), opens({ messages: {} }), opens({ rooms: [thing("a")] })]).toEqual([true, false, false, true, true]);
  expect([opens({ rooms: [thing("a")] }, { rooms: [thing("a")] }), opens({ complete: true, rooms: [] }, { rooms: [thing("a")] }), opens({ complete: true }, { rooms: [thing("a")] })]).toEqual([false, true, false]);
  expect([opens({ items: [thing("a")] }), opens({ items: [thing("a")] }, { item_use: { from: "signed_in" } }), opens({ complete: true, items: [] }, { items: [thing("a")], item_use: { from: "everyone" } })]).toEqual([false, true, false]);
});

it("opens A/B tests and a board for creations only to an owner and an admin", () => {
  const opens = (sent: object, saved: object = {}) => opensUp(sent as never, saved as never);
  const test = { key: "t", title: "T", days: 7 };
  expect([opens({ experiments: [test] }), opens({ experiments: [test] }, { experiments: [test] }), opens({ complete: true, experiments: [] }, { experiments: [test] }), opens({ complete: true }, { experiments: [test] })]).toEqual([true, false, true, false]);
  const board = (creations?: boolean) => ({ boards: [{ key: "b", creations }] });
  expect([opens(board(true)), opens(board(true), board()), opens(board(true), board(true)), opens(board(false), board(true)), opens(board(), board(true)), opens(board(false))]).toEqual([true, true, false, true, false, false]);
});

it("reads A/B tests with their days, and says what a save did with them", () =>
  inside("experiments", async (store) => {
    row(store, "extra", { kind: "experiment", key: "speed", title: "Speed", settings_json: "{}" });
    row(store, "experiment", { id: 1, key: "speed", title: "Speed", starts: "2026-12-23", until: "2027-01-06", settings_json: "{}" });
    store.extras = true;
    store.rules = undefined;
    const { experiments } = readSetup(store) as { experiments?: object[] };
    expect(experiments).toEqual([{ key: "speed", title: "Speed", starts: "2026-12-23", days: 14, off: false }]);
    let wrote = 0;
    const own = experimentLife.check;
    experimentLife.check = () => ({ writes: [() => void wrote++], experiments: [{ key: "speed", result: "same", reads: "It runs." }], turned_off: [turnedOff("experiment", "old")] });
    try {
      expect(save(store, { complete: true, experiments })).toMatchObject({ saved: true, experiments: [{ key: "speed", result: "same" }], turned_off: [{ kind: "experiment", key: "old" }] });
      expect(wrote).toBe(1);
    } finally {
      experimentLife.check = own;
    }
  }));

it("takes an item in what a goal and a prize give, and says which one is not there", () =>
  inside("gives", (store) => {
    const goal = (item: string) => ({ goals: [{ ...setupSchema.parse({ goals: [{ key: "g", title: "G", steps: [{ on: "tap", count: 1 }] }] }).goals![0], gives: [{ item, amount: 1 }] }] });
    const board = (item: string) => ({ boards: [{ ...setupSchema.parse({ boards: [{ key: "b", title: "B", mode: "best", period: "day" }] }).boards![0], prizes: [{ to: 1, item, amount: 2 }] }] });
    save(store, { items: [thing("hat"), thing("gone", { off: true })], currencies: [] });
    expect([save(store, goal("none")), save(store, board("none")), save(store, board("gone"))]).toMatchObject([{ refused: "unknown_item", goal: "g" }, { refused: "unknown_item", board: "b" }, { refused: "unknown_item", board: "b" }]);
    const said = save(store, { ...goal("hat"), ...board("hat") }) as { boards?: unknown; goals?: unknown };
    expect(said).toMatchObject({ saved: true });
    expect(JSON.stringify([said.goals, said.boards])).toMatch(/1 `hat`.*2 `hat`/);
  }));

it("has a place in a refusal for what each part says", () => {
  // The type check reads this. Without a place, a part could not tell the game.
  const said = { refused: "share_used", part: "push", price: { currency: "coins", amount: 5 }, tag: "maze", experiment: "speed", why: "same_value", sign_up_from: "2030-01-01", starts_at: "2030-01-02", winner: null, game: 2 } satisfies Refusal;
  expect(said.part).toBe("push");
});

it("says which board another part cannot use", () => {
  const board = (key: string, more: object = {}) => ({ key, ...more });
  const whole = { boards: [board("plain"), board("old", { archived: true }), board("levels", { creations: true }), board("rated")], ladders: [{ ...thing("chess"), id: 1, board: "rated" }] } as never;
  expect(["plain", "none", "old", "levels", "rated"].map((key) => plainBoard(whole, key))).toEqual([
    null,
    ...[["none", "missing"], ["old", "archived"], ["levels", "creations"], ["rated", "ladder"]].map(([board, because]) => ({ refused: "wrong_board", board, because })),
  ]);
});

it("brings the settings of now back after a restore, and what the copy has only when it is on now", () => {
  const lines = (store: Store) => partLines(store).map((line) => JSON.stringify(line));
  const restored = (name: string, now: string[], copy: string[], children = false) =>
    inside(`restored ${name}`, (store) => {
      const { standing, see, load } = restoreRules(children);
      now.forEach(see);
      restorePart(store, [...copy.flatMap(load), ...standing], NOW);
      out[name] = { off: off(store), parts: Object.keys(rulesOf(store).parts).sort() };
    });
  const out: Record<string, object> = {};
  let [copy, now] = [[] as string[], [] as string[]];
  return inside("restore", (store) => {
    save(store, ALL);
    copy = lines(store);
    save(store, { rooms: [thing("duel", { off: true })], groups: [thing("city", { off: true })], crashes: false, item_use: null, languages: ["de"] });
    now = lines(store);
  }).then(async () => {
    await restored("later", now, copy);
    await restored("lost", [], copy);
    await restored("children", [], copy, true);
    const on = { hat: false, pack: false, city: false, duel: false, chess: false, cup: false, hello: false };
    expect(out).toEqual({
      later: { off: { ...on, city: true, duel: true }, parts: ["languages", "messages"] },
      lost: { off: on, parts: ["crashes", "item_use", "messages"] },
      children: { off: { hat: false, pack: false, city: true, duel: true, chess: true, cup: true, hello: true }, parts: [] },
    });
  });
});

/** The columns that hold the number of a player. In `name_check` it is `number`, where `team` is 0. */
const WHO = ["player", "other", "about", "a", "b", "against_of"];

it("leaves nothing of a deleted player in any table that has a column with the number of one", () =>
  inside("every table", (store) => {
    people(store);
    // A share of a team is recounted on its board, and only a board for the last hours has rows in `recent`.
    expect(save(store, { boards: [board.parse({ key: "w", title: "w", mode: "best", period: "last_24_hours" })] })).toMatchObject({ saved: true });
    const tables = store.all<{ name: string }>("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'");
    const held = tables.flatMap(({ name: table }) => {
      const columns = store.all<{ name: string; type: string; notnull: number; pk: number }>('SELECT name, type, "notnull", pk FROM pragma_table_info(?)', table);
      const who = columns.map(({ name }) => name).filter((name) => (table === "name_check" ? name === "number" : WHO.includes(name)));
      return who.length ? [{ table, columns, who }] : [];
    });
    expect(held.length).toBeGreaterThan(35);
    row(store, "cup", cup("cup"));
    // One row for ann and one for bob, in each such column in turn. Somebody else stands in the other ones.
    const fixed: Record<string, SqlStorageValue> = { "cup.cup": "cup", "name_check.team": 0, "move_code.kind": "move", "bond.kind": "block", "room.state": "over", "room.payer": "server" };
    for (const { table, columns, who } of held)
      for (const [i, me] of who.entries())
        for (const [n, number] of [ANN, BOB].entries()) {
          const value = ({ name, type, pk }: (typeof columns)[number]) => {
            if (name === me) return number;
            if (who.includes(name)) return 900 + 10 * i + n;
            const set = fixed[`${table}.${name}`] ?? fixed[`cup.${name}`];
            if (set !== undefined) return set;
            if (name.endsWith("_json")) return name === "list_json" ? "[]" : "{}";
            if (type !== "INTEGER") return `${table}${i}${n}`;
            return pk ? 10 * i + n + 1 : 1;
          };
          row(store, table, Object.fromEntries(columns.filter((one) => one.notnull || one.pk || who.includes(one.name)).map((one) => [one.name, value(one)])));
        }
    const left = (number: number) => held.flatMap(({ table, who }) => who.filter((name) => store.all(`SELECT 1 FROM ${table} WHERE ${name} = ?`, number).length).map((name) => `${table}.${name}`));
    const every = held.flatMap(({ table, who }) => who.map((name) => `${table}.${name}`));
    expect([left(ANN), left(BOB)]).toEqual([every, every]);

    expect(erase(store, "ann", NOW + 1, LOTS, NOW + 1)).toMatchObject({ deleted: true });
    expect([left(ANN), left(BOB)]).toEqual([[], every]);
  }));
