import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planRound, pushDue, pushLife, pushStats, readPush } from "../worker/app-object/push";
import { PART_SHARES, USUAL_MESSAGES } from "../worker/app-object/made";
import { exportPart } from "../worker/app-object/export";
import { mergePlayers } from "../worker/app-object/merge";
import { DAY, type Store } from "../worker/app-object/store";
import { pushOfApp } from "../worker/calls/push";
import { pushKeys } from "../worker/push";
import { messageSend } from "../worker/schemas";
import { localOf, momentOf, quietEnd, zoneOf } from "../worker/zones";
import { type Inside, LOTS, browserAt, iso, outside, withPush } from "./push-tools";
import { room } from "./room";

/* Who hears what on a device, and when. */

const NOW = Date.parse("2038-01-06T12:01:00Z"); // A Wednesday, far ahead, because an alarm in the past runs at once.
const [MINUTE, HOUR] = [60_000, 3_600_000];
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

describe("the clock of a player", () => {
  const at = (text: string) => Date.parse(text);
  const NIGHT = { from: "21:00", to: "10:00" };
  it("has one name for each zone", () => {
    expect(["eUrOpE/bErLiN", "+01:23", "-05:00", "Nowhere/Land", "", "Asia/Kolkata"].map(zoneOf)).toEqual(["Europe/Berlin", "UTC", "UTC", "UTC", "UTC", new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata" }).resolvedOptions().timeZone]);
  });
  it("knows when the quiet hours end", () => {
    const end = (zone: string, now: string, quiet = NIGHT) => { const is = quietEnd(quiet, zone, at(now)); return is === null ? null : iso(is); };
    expect(end("Asia/Kolkata", "2038-01-06T15:30:00Z")).toBe("2038-01-07T04:30:00.000Z"); // 21:00 there.
    expect(end("Asia/Kolkata", "2038-01-06T15:29:00Z")).toBeNull();
    expect(end("Pacific/Auckland", "2038-01-06T20:59:00Z")).toBe("2038-01-06T21:00:00.000Z"); // 09:59 on the 7th.
    expect(end("Pacific/Auckland", "2038-01-06T21:00:00Z")).toBeNull();
    expect(end("UTC", "2038-01-06T13:30:00Z", { from: "13:00", to: "15:00" })).toBe("2038-01-06T15:00:00.000Z");
    // The nights in which the clock changes in Berlin.
    expect(end("Europe/Berlin", "2038-03-27T22:00:00Z")).toBe("2038-03-28T08:00:00.000Z");
    expect(end("Europe/Berlin", "2038-10-30T21:00:00Z")).toBe("2038-10-31T09:00:00.000Z");
  });
  it("takes the next minute that exists for one that summer time skips, and the first of two", () => {
    const moment = (zone: string, local: string) => iso(momentOf(zone, at(`${local}Z`)));
    expect(moment("Europe/Berlin", "2038-03-28T02:30")).toBe("2038-03-28T01:00:00.000Z"); // 03:00.
    expect(moment("Europe/Berlin", "2038-03-28T03:30")).toBe("2038-03-28T01:30:00.000Z");
    expect(moment("Europe/Berlin", "2038-10-31T02:30")).toBe("2038-10-31T00:30:00.000Z");
    expect(moment("Europe/Berlin", "2038-10-31T03:30")).toBe("2038-10-31T02:30:00.000Z");
    expect(moment("America/New_York", "2038-07-01T18:00")).toBe("2038-07-01T22:00:00.000Z");
    expect(moment("Pacific/Kiritimati", "2038-07-01T18:00")).toBe("2038-07-01T04:00:00.000Z");
    expect(quietEnd({ from: "01:00", to: "02:30" }, "Europe/Berlin", at("2038-10-31T01:10:00Z"))).toBeNull(); // The second 02:10 that night.
    for (const zone of ["Europe/Berlin", "Australia/Lord_Howe", "Asia/Kathmandu", "America/St_Johns"]) for (let day = 0; day < 365; day += 7) { const when = NOW + day * DAY - (NOW % MINUTE); expect(localOf(zone, momentOf(zone, localOf(zone, when)))).toBe(localOf(zone, when)); }
  });
});

describe("the choices", () => {
  it("need a yes, a key and an address that we know", () =>
    withPush(async ({ app, store, score, device }) => {
      score("ann");
      expect(await device("ann", { yes: undefined })).toEqual({ refused: "push_needs_yes" });
      expect(await device("ann", { address: "https://game.example/x" })).toEqual({ refused: "bad_push_address" });
      expect(await device("ann", { channel: "apns", address: "ab".repeat(32), app: "com.example.game" })).toEqual({ refused: "unknown_push_app" });
      expect(await device("nobody")).toEqual({ refused: "no_player" });
      expect(store.all("SELECT 1 FROM told UNION ALL SELECT 1 FROM receiver")).toEqual([]);
      const { id } = await device("ann", { zone: "europe/berlin", language: "de-AT" });
      expect(id).toMatch(/^[\w-]{32}$/);
      const said = await app.readPush({ id: "ann" });
      expect(said).toEqual({ push: true, news: null, off: [], kinds: ["direct", "news"], language: "de-AT", zone: "Europe/Berlin", devices: [{ id, channel: "web", app: expect.any(String), seen: iso(NOW) }] });
      expect(JSON.stringify(said)).not.toContain("mozilla");
      expect(pushLife.copy!(store, 1, false)).toEqual({ push_devices: [expect.objectContaining({ id, address: browserAt("ann").address })] });
      expect(await app.pushKey()).toEqual({ key: expect.stringMatching(/^[\w-]{87}$/) });
    }));

  it("write a device once a week, and keep the newest five", () =>
    withPush(async ({ store, score, device }) => {
      score("ann");
      await device("ann");
      const rows = () => store.all<{ n: number }>("SELECT sum(rows_written) AS n FROM usage_day")[0]!.n;
      const before = rows();
      vi.setSystemTime(NOW + 6 * DAY);
      await device("ann");
      expect(rows()).toBe(before);
      vi.setSystemTime(NOW + 8 * DAY);
      await device("ann");
      expect(store.all("SELECT seen FROM receiver")).toEqual([{ seen: NOW + 8 * DAY }]);
      for (let i = 0; i < 6; i++) { vi.setSystemTime(NOW + 9 * DAY + i); await device("ann", browserAt(`other${i}`)); }
      expect(store.all<{ address: string }>("SELECT address FROM receiver ORDER BY seen").map(({ address }) => address.slice(-6))).toEqual(["other1", "other2", "other3", "other4", "other5"]);
    }));

  it("give a device to the player who has it now", () =>
    withPush(async ({ store, score, device, number }) => {
      score("ann"), score("bob");
      await device("ann", browserAt("phone"));
      await device("bob", browserAt("phone"));
      expect(store.all("SELECT player FROM receiver")).toEqual([{ player: number("bob") }]);
    }));

  it("are in a file without the device, the time zone and the language, which the game sends again", () =>
    withPush(async ({ store, score, device, choose }) => {
      score("ann");
      await device("ann", { zone: "Asia/Tokyo", language: "ja" });
      await choose("ann", { off: ["direct"] });
      const file = exportPart(store, null).lines.join();
      expect(file).toContain('"told":{"push":true,"news":null,"off":["direct"]');
      expect(file).not.toMatch(/Tokyo|"ja"|mozilla/);
    }));

  it("end with a no, also while push is off, and forget the zone", () =>
    withPush(async ({ app, store, score, device, choose, send, save }) => {
      score("ann");
      expect(await choose("ann", { news: true })).toEqual({ refused: "news_needs_push" });
      await device("ann", { zone: "Asia/Tokyo", language: "ja" });
      expect(await choose("ann", { news: true })).toMatchObject({ push: true, news: true });
      await send({});
      expect(store.all("SELECT 1 FROM push")).toHaveLength(1);
      await save({ messages: { push: null } });
      expect(await choose("ann", { push: true })).toEqual({ refused: "part_off", part: "push" });
      expect(await choose("ann", { push: false })).toEqual({ push: false, news: false, off: [], kinds: [], language: null, zone: null, devices: [] });
      expect(store.all("SELECT zone, language FROM told")).toEqual([{ zone: "UTC", language: null }]);
      expect(store.all("SELECT 1 FROM push UNION ALL SELECT 1 FROM receiver")).toEqual([]);
      // A closed app takes a no and nothing else.
      expect(await app.setPush({ id: "ann" }, { push: true }, LOTS, "suspended")).toEqual({ refused: "suspended" });
      expect(await app.setPush({ id: "ann" }, { news: false }, LOTS, "suspended")).toMatchObject({ news: false });
    }));

  it("take a no as often as it comes, and write it once", () =>
    withPush(async ({ app, store, score }) => {
      score("ann");
      const no = (off?: string[]) => app.setPush({ id: "ann" }, { push: false, off }, { ...LOTS, rows: 0 }, "over_budget");
      expect(await no(["direct"])).toMatchObject({ push: false, off: ["direct"] });
      const rows = () => store.all<{ n: number }>("SELECT sum(rows_written) AS n FROM usage_day")[0]!.n;
      const before = rows();
      for (let i = 0; i < 20; i++) expect(await no(i % 2 ? ["direct"] : [])).toMatchObject({ push: false, off: ["direct"] });
      expect(rows()).toBe(before);
      expect(await no(["news"])).toMatchObject({ off: ["direct", "news"] });
    }));

  it("turn off one text by its key", () =>
    withPush(async ({ app, score, device, choose, waits, send }) => {
      score("ann");
      await device("ann");
      expect(await choose("ann", { off: ["nothing"] })).toEqual({ refused: "unknown_name", name: "nothing" });
      expect(await app.setPush({ id: "ann" }, { off: ["ten", "direct"] }, LOTS, "suspended")).toMatchObject({ off: ["ten", "direct"], kinds: ["ten", "direct", "news"] });
      score("ann", 1, { actions: [{ name: "tap", amount: 10 }] });
      await send({});
      expect(waits()).toEqual([]);
      expect(await app.setPush({ id: "ann" }, { off: [] }, LOTS, "suspended")).toEqual({ refused: "suspended" }); // That is a yes.
    }, TEN));

  it("are not for a player whom the developer only keeps", () =>
    withPush(async ({ app, store, score, device, choose, send, waits }) => {
      score("ann");
      await device("ann");
      await send({});
      await app.restrict("ann", true, LOTS);
      expect(waits()).toEqual([]);
      expect(await device("ann", browserAt("new"))).toEqual({ refused: "player_restricted" });
      expect(await choose("ann", { news: true })).toEqual({ refused: "player_restricted" });
      expect(store.all("SELECT 1 FROM receiver")).toHaveLength(1);
      expect(await choose("ann", { push: false })).toMatchObject({ push: false, devices: [] });
    }));
});

const TEN = { templates: [{ key: "ten", on: "goal.done", title: "Done", text: "{title} is done.", to: ["inbox", "push"] }], more: { goals: [{ key: "ten", title: "Ten taps", steps: [{ on: "tap", count: 10 }] }] } };
const CUP_STARTS = NOW + 4 * HOUR - MINUTE; // 16:00.
const cupWith = (of: string, cup: object, push = {}) => ({ push, templates: [{ key: "cup", on: "tournament", of, title: "Cup", text: "{title}", to: ["push"] }], more: { tournaments: [{ key: "cup", title: "Cup", kind: "knockout", starts: iso(CUP_STARTS), sign_up_minutes: 600, from: "server", ...cup }] } });
const done = { actions: [{ name: "tap", amount: 10 }] };

describe("what somebody waits for", () => {
  /** Lines written past the call, all due already. `more` is their values_json. */
  const line = (store: Store, player: number, key: string, due: number, more: object | null) =>
    store.change(NOW, () => store.all("INSERT INTO push (player, kind, key, template, due, ends, tries, values_json) VALUES (?, 'server', ?, 'dare', ?, ?, 0, ?)", player, key, due, NOW + DAY, more && JSON.stringify(more)));
  const DARE = { templates: [{ key: "dare", on: "server", to: ["push"], every_hours: 0, title: "A dare", text: "Play now." }] };
  /** So many players with a browser each. */
  const crowd = async ({ score, device, number }: Inside, n: number) => {
    const names = Array.from({ length: n }, (_, i) => `p${i}`);
    for (const name of names) { score(name); await device(name); }
    return names.map(number);
  };
  const whoRang = (asked: { url: string }[]) => asked.map(({ url }) => url.split("/").at(-1)!);

  it("rings before 45 texts that are due longer, and a value with the name `awaited` gives no place", () =>
    withPush(async (at) => {
      const players = await crowd(at, 47);
      for (const [i, player] of players.entries()) line(at.store, player, "a", NOW - HOUR + i, i === 46 ? { awaited: true } : i === 45 ? { values: { awaited: 1 } } : null);
      const asked = outside();
      await at.app.alarm(); // The free plan: one round of 40.
      expect(whoRang(asked).slice().sort()).toEqual(["p46", ...Array.from({ length: 39 }, (_, i) => `p${i}`)].sort());
      expect(whoRang(asked)[0]).toBe("p46");
      vi.setSystemTime(NOW + 1000);
      await at.app.alarm();
      expect(at.waits()).toEqual([]); // The others were only later.
      expect(new Set(whoRang(asked)).size).toBe(47);
    }, DARE));

  it("is found by its index, also after a line changed under its key", () =>
    withPush(async ({ store, score, device, send, waits }) => {
      score("ann");
      await device("ann");
      const first = "SELECT player FROM push INDEXED BY push_awaited WHERE values_json ->> '$.awaited' = 1 AND due <= ? ORDER BY due LIMIT ?";
      const plan = store.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${first}`, NOW, 5).map(({ detail }) => detail).join();
      expect(plan).toContain("push_awaited");
      expect(plan).not.toContain("TEMP B-TREE");
      const found = () => store.all(first, NOW + HOUR, 5).length;
      const seen: number[] = [];
      for (const awaited of [undefined, true, undefined]) { await send({ key: "game", awaited }); seen.push(found()); }
      expect([seen, waits().length]).toEqual([[0, 1, 0], 1]);
    }));

  it("still rings when a text to many used up its part of the day, and so does nothing else until midnight", () =>
    withPush(async (at) => {
      const { app, store, news, choose, waits } = at;
      await crowd(at, 3);
      await choose("p2", { news: true });
      const small = room(400); // 12,000 rows a day, of which messages have 3,000.
      const asked = outside();
      const used = (n: number) => store.all("UPDATE usage_day SET messages = ?", n);
      const say = (more: object, key: string) => app.sendMessages(messageSend.parse({ template: "dare", ...more }), key, small);
      const usual = (small.rows * PART_SHARES.messages.server * USUAL_MESSAGES) / 10_000;
      used(usual - 1);
      expect(await say({ players: ["p0"] }, "one")).toMatchObject({ sent: 1 });
      expect(await news({ ends: NOW + 5 * DAY })).toMatchObject({ id: 1 });
      used(usual);
      expect(await say({ players: ["p0"] }, "two")).toEqual({ refused: "share_used", part: "messages" });
      expect(await say({ players: ["p1"], awaited: true }, "three")).toMatchObject({ sent: 1 });
      vi.setSystemTime(NOW + 5 * MINUTE);
      store.room = small;
      expect(pushDue(store, Date.now())).toBe(NOW); // Of the one who is waited for.
      const keys = await pushKeys(env.DB, at.id);
      const { jobs } = store.change(store.now(), () => planRound(store, keys, 40, Date.now()), "messages");
      expect(jobs.map(({ row }) => row.player)).toEqual([at.number("p1")]);
      expect(pushDue(store, Date.now())).toBe(Date.parse("2038-01-07T00:00:00Z"));
      expect(waits()).toMatchObject([{ player: at.number("p0") }]); // It keeps its place.
      used((small.rows * PART_SHARES.messages.server) / 100);
      expect(await say({ players: ["p1"], awaited: true }, "four")).toEqual({ refused: "share_used", part: "messages" });
      expect(asked).toEqual([]);
    }, DARE));

  it("rings what somebody waits for, and keeps the usual text of the same player for later", () =>
    withPush(async (at) => {
      const { app, store, waits } = at;
      await crowd(at, 1);
      const small = room(400);
      const say = (more: object, key: string) => app.sendMessages(messageSend.parse({ players: ["p0"], ...more }), key, small);
      expect(await say({ template: "ahead" }, "one")).toMatchObject({ sent: 1 });
      store.all("UPDATE usage_day SET messages = ?", (small.rows * PART_SHARES.messages.server * USUAL_MESSAGES) / 10_000);
      vi.setSystemTime(NOW + 5 * MINUTE);
      store.room = small;
      expect(await say({ template: "dare", awaited: true }, "two")).toMatchObject({ sent: 1 });
      const keys = await pushKeys(env.DB, at.id);
      const { jobs } = store.change(store.now(), () => planRound(store, keys, 40, Date.now()), "messages");
      expect([jobs, waits()].map((all) => all.map((one: any) => (one.row ?? one).template))).toEqual([["dare"], ["ahead"]]);
    }, { templates: [{ ...DARE.templates[0]!, key: "ahead" }, DARE.templates[0]!] }));
});

describe("what waits", () => {
  it("goes out at the next full 5 minutes, and at once when somebody waits", () =>
    withPush(async ({ app, store, score, device, send, waits }) => {
      score("ann");
      await device("ann");
      score("ann", 1, done);
      expect(waits()).toMatchObject([{ kind: "goal.done", key: "goal ten", template: "ten", due: Date.parse("2038-01-06T12:05:00Z"), tries: 0 }]);
      await send({ awaited: true, key: "game 41" });
      expect(waits()[0]).toMatchObject({ kind: "direct", key: "own game 41", due: NOW });
      const asked = outside();
      await app.alarm();
      expect(asked).toHaveLength(1);
      expect(asked[0]!.url).toBe(browserAt("ann").address);
      expect(Object.fromEntries(asked[0]!.headers)).toMatchObject({ "content-encoding": "aes128gcm", urgency: "high", ttl: String(28 * 86_400), topic: expect.stringMatching(/^[\w-]{16}$/), authorization: expect.stringMatching(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/) });
      expect(waits()).toHaveLength(1);
      vi.setSystemTime(NOW + 4 * MINUTE);
      await app.alarm();
      expect(asked).toHaveLength(2);
      expect(waits()).toEqual([]);
      expect(pushDue(store, Date.now())).toBeNull();
      expect(pushStats(store, 1)).toEqual({ days: [{ day: "2038-01-06", kind: "direct", sent: 1, failed: 0, dropped: 0, opened: 0 }, { day: "2038-01-06", kind: "goal.done", sent: 1, failed: 0, dropped: 0, opened: 0 }] });
    }, TEN));

  it("needs a yes and a device, and a player who is not in the game", () =>
    withPush(async ({ app, store, score, device, send, waits, choose }) => {
      score("ann");
      await send({});
      await choose("ann", { push: true });
      await send({});
      expect(waits()).toEqual([]);
      await device("ann");
      const asked = outside();
      store.isHere = () => true;
      await send({ awaited: true });
      store.isHere = () => false; // They saw it in the open game, so it doesn't ring once they close it.
      await app.alarm();
      expect([asked, waits()]).toEqual([[], []]);
      await send({ push: false });
      expect(waits()).toEqual([]);
      await send({});
      expect(waits()).toHaveLength(1);
    }));

  it("tells the server for how many players it rings now, and never who has the game open", () =>
    withPush(async ({ store, score, device, send, choose, save }) => {
      for (const one of ["ann", "bob", "cat"]) score(one);
      const rings = async (sent = {}) => {
        const said = await send({ players: ["ann", "bob", "cat", "nobody"], awaited: true, ...sent });
        return "ringing" in said ? [said.sent, said.ringing] : said;
      };
      expect(await rings()).toEqual([3, 0]); // No yes and no device.
      await choose("bob", { push: true });
      expect(await rings()).toEqual([3, 0]); // A yes alone is not enough.
      await device("ann");
      expect(await rings()).toEqual([3, 1]);
      expect(await rings({ push: false })).toEqual([3, 0]);
      expect(await rings({ at: NOW + HOUR })).toEqual([3, 0]);
      store.isHere = () => true;
      expect(await rings()).toEqual([3, 1]);
      store.isHere = () => false;
      await choose("ann", { off: ["direct"] });
      expect(await rings()).toEqual([3, 0]);
      await choose("ann", { off: [] });
      // The limit of the day, of what somebody waits for and of the rest.
      store.all("UPDATE told SET day = '2038-01-06', awaited = 10");
      expect([await rings(), await rings({ awaited: undefined })]).toEqual([[3, 0], [3, 1]]);
      store.all("UPDATE told SET day = '2038-01-05'");
      expect(await rings()).toEqual([3, 1]);
      // Quiet hours, and browsers that are off.
      const push = (more: object) => save({ messages: { templates: [], push: { quiet: null, web: true, ...more } } });
      await push({ quiet: { from: "11:00", to: "13:00" } });
      expect(await rings()).toEqual([3, 0]);
      await push({ web: false });
      expect(await rings()).toEqual([3, 0]);
      await push({});
      expect(await rings()).toEqual([3, 1]);
    }));

  it("says the same about who has the game open in every later answer too", () =>
    withPush(async ({ app, store, score, device, send, save, waits }) => {
      for (const one of ["ann", "bob"]) (score(one), await device(one));
      await save({ messages: { templates: [{ key: "turn", on: "server", title: "Your turn", text: "Play", to: ["push"] }], push: { quiet: null, web: true, a_day: 2 } } });
      const [bob] = store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = 'bob'");
      outside();
      const both = async (sent: object) => [await send({ players: ["ann"], ...sent }), await send({ players: ["bob"], ...sent })];
      const same = ([ann, bob]: object[]) => (expect(bob).toEqual(ann), ann);
      const stored = () => store.all("SELECT day, sent, awaited, said_json FROM told ORDER BY player");
      store.isHere = (handle) => handle === bob!.handle;
      expect(same(await both({ template: "turn", message: undefined, push: undefined }))).toMatchObject({ sent: 1, ringing: 1 });
      expect(same(await both({ template: "turn", message: undefined, push: undefined }))).toMatchObject({ sent: 1, ringing: 1 }); // Before the first one rang.
      vi.setSystemTime(NOW + 4 * MINUTE); // The next step of 5 minutes.
      await app.alarm();
      expect(waits()).toEqual([]);
      expect(stored()[1]).toEqual(stored()[0]);
      vi.setSystemTime(NOW + HOUR);
      expect(same(await both({ template: "turn", message: undefined, push: undefined }))).toMatchObject({ sent: 1, ringing: 0 }); // It rests.
      for (const wait of [2, 3]) {
        same(await both({}));
        vi.setSystemTime(NOW + wait * HOUR);
        await app.alarm();
      }
      expect(same(await both({}))).toMatchObject({ ringing: 0 }); // The limit of the day.
      expect(stored()[1]).toEqual(stored()[0]);
    }));

  /** The same texts for a player who is away, and for one who does something with the first of them. What a server can read after it has to be equal. */
  const TURN = { key: "turn", on: "server", title: "Your turn", text: "Play", to: ["inbox", "push"], every_hours: 20 };
  const seenBy = async (more: object[], during: (at: Inside) => Promise<unknown>) => {
    let said: unknown;
    vi.setSystemTime(NOW);
    await withPush(async (at) => {
      const { app, store, score, device, send, waits } = at;
      score("ann");
      await device("ann");
      const asked = outside();
      for (const [i, one] of more.entries()) {
        await send({ message: undefined, push: undefined, ...one });
        if (!i) await during(at);
      }
      vi.setSystemTime(NOW + 5 * MINUTE);
      await app.alarm();
      expect(waits()).toEqual([]);
      said = { stats: pushStats(store, 1).days, told: store.all("SELECT day, sent, awaited, said_json FROM told"), next: [(await send({ template: "turn", message: undefined, push: undefined })) as { ringing: number }].map(({ ringing }) => ringing), rang: asked.length };
    }, { templates: [TURN, { ...TURN, key: "later" }] });
    return said as { rang: number };
  };
  const open = async ({ store }: Inside) => void (store.isHere = () => true);

  it("counts a message the same for a player who read or deleted it in the open game", async () => {
    const turn = [{ template: "turn" }];
    const { rang, ...away } = await seenBy(turn, async () => {});
    expect(away).toMatchObject({ stats: [{ kind: "server", sent: 1, dropped: 0 }], told: [{ sent: 1 }], next: [0] });
    const read = ({ app }: Inside) => app.readUpTo({ id: "ann" }, undefined, LOTS);
    const remove = ({ app, waits }: Inside) => app.removeMessage({ id: "ann" }, (waits()[0] as { line: number }).line);
    expect(rang).toBe(1);
    for (const during of [open, read, remove, async (at: Inside) => (await open(at), await read(at))]) expect(await seenBy(turn, during)).toEqual({ ...away, rang: 0 });
  });

  it("counts the first text when the player saw it, and rings the one that came after they closed the game", async () => {
    const both = [{ template: "turn" }, { template: "later" }];
    const away = await seenBy(both, async () => {});
    expect(away).toMatchObject({ rang: 1, stats: [{ sent: 1, dropped: 1 }] });
    expect(await seenBy(both, ({ app }) => app.readUpTo({ id: "ann" }, undefined, LOTS))).toEqual(away);
  });

  it("rings a news that waited for an answer also while the game is open", () =>
    withPush(async ({ app, store, score, device, choose, news, waits }) => {
      score("ann");
      await device("ann");
      await choose("ann", { news: true });
      expect(await news({})).toMatchObject({ id: 1 });
      let status = 503;
      const asked = outside(() => new Response(null, { status }));
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([1, 1]);
      status = 201;
      store.isHere = () => true;
      vi.setSystemTime(NOW + HOUR);
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([2, 0]);
    }));

  it("is dropped when the player opened the game, deleted the message, or it ended", () =>
    withPush(async ({ app, store, score, device, send, waits }) => {
      score("ann");
      await device("ann");
      const asked = outside();
      await app.alarm(); // The clean-up of the day would take the ended message first, and its push with it.
      await send({ key: "a" });
      const [{ line }] = waits() as [{ line: number }];
      await app.removeMessage({ id: "ann" }, line);
      expect(waits()).toMatchObject([{ line }]); // It goes quietly at its turn.
      await send({ key: "b", ends: NOW + 10 * MINUTE });
      vi.setSystemTime(NOW + 11 * MINUTE);
      await app.alarm();
      await send({ key: "c", awaited: true });
      store.isHere = () => true;
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([0, 0]);
      expect(pushStats(store, 1).days).toMatchObject([{ kind: "direct", sent: 2, dropped: 1 }]);
    }));

  it("moves with a newer message of the same key, also to a later moment", () =>
    withPush(async ({ app, score, device, send, waits }) => {
      score("ann");
      await device("ann");
      const asked = outside();
      await send({ key: "game", at: NOW + HOUR });
      await send({ key: "game", at: NOW + 3 * DAY, message: { title: "Hello", text: "In 3 days." } });
      expect(waits()).toMatchObject([{ due: Date.parse("2038-01-09T12:05:00Z") }]);
      vi.setSystemTime(NOW + 2 * HOUR);
      await app.alarm();
      expect(asked).toHaveLength(0);
      vi.setSystemTime(NOW + 3 * DAY + 5 * MINUTE);
      await app.alarm();
      expect(asked).toHaveLength(1);
    }));

  it("is dropped when the player read it in the game", () =>
    withPush(async ({ app, score, device, send, waits }) => {
      score("ann");
      await device("ann");
      const asked = outside();
      await send({});
      expect(await app.readUpTo({ id: "ann" }, undefined, LOTS)).toEqual({ unread: 0 });
      vi.setSystemTime(NOW + 5 * MINUTE);
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([0, 0]);
      await send({}); // A new one rings.
      vi.setSystemTime(NOW + 10 * MINUTE);
      await app.alarm();
      expect(asked).toHaveLength(1);
    }));

  it("reminds of a tournament that starts before the next full 5 minutes", () =>
    withPush(async ({ app, score, device, choose, waits }) => {
      score("ann");
      await device("ann");
      await choose("ann", { news: true });
      await app.alarm(); // The sign-up opens.
      const [{ id }] = app.store.all<{ id: string }>("SELECT id FROM cup") as [{ id: string }];
      expect(await app.joinCup({ id: "ann" }, id, LOTS)).toMatchObject({ in: true });
      const asked = outside();
      vi.setSystemTime(CUP_STARTS - 3 * MINUTE + 40);
      await app.alarm();
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([1, 0]);
    }, cupWith("soon", { tell_before: 3 })));

  it("says nothing of a match that was decided while the player slept", () =>
    withPush(async ({ app, store, score, device, number, waits }) => {
      for (const one of ["ann", "bob"]) { score(one); await device(one); }
      await app.alarm();
      const [{ id }] = store.all<{ id: string }>("SELECT id FROM cup") as [{ id: string }];
      for (const one of ["ann", "bob"]) expect(await app.joinCup({ id: one }, id, LOTS)).toMatchObject({ in: true });
      const asked = outside();
      vi.setSystemTime(CUP_STARTS);
      await app.alarm();
      expect(waits()).toHaveLength(2);
      const morning = waits()[0]!.due as number;
      // In the morning the match is still open when the first of them hears it.
      vi.setSystemTime(morning);
      store.change(morning, () => store.all("UPDATE push SET due = due + 60000 WHERE player = ?", number("bob")));
      await app.alarm();
      expect(asked).toHaveLength(1);
      expect(await app.resultOfMatch(id, "1-1", { game: 1, winner: "ann" } as never, LOTS)).toMatchObject({ duplicate: false });
      vi.setSystemTime(morning + MINUTE);
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([1, 0]);
    }, cupWith("match", { round_minutes: 24 * 60 }, { quiet: { from: "15:00", to: "10:00" } })));

  it("sleeps while the player does, and a text that ends at night is not kept", () =>
    withPush(async ({ app, score, device, send, waits }) => {
      score("ann");
      await device("ann", { zone: "Asia/Kolkata" });
      vi.setSystemTime(Date.parse("2038-01-06T16:00:00Z")); // 21:30 there.
      const asked = outside();
      await send({ awaited: true, ends: Date.now() + HOUR });
      expect(waits()).toEqual([]);
      await send({ awaited: true });
      expect(waits()).toMatchObject([{ due: Date.parse("2038-01-07T04:30:00Z") }]);
      vi.setSystemTime(Date.parse("2038-01-07T04:29:00Z"));
      await app.alarm();
      expect(asked).toHaveLength(0);
      // The player flew on, and it is night again where they are now.
      await device("ann", { zone: "America/Los_Angeles" });
      vi.setSystemTime(Date.parse("2038-01-07T05:30:00Z"));
      await app.alarm();
      expect(asked).toHaveLength(0);
      expect(waits()).toMatchObject([{ due: Date.parse("2038-01-07T18:00:00Z") }]);
      vi.setSystemTime(Date.parse("2038-01-07T18:00:00Z"));
      await app.alarm();
      expect(asked).toHaveLength(1);
    }, { push: { quiet: { from: "21:00", to: "10:00" } } }));

  it("sends the best of several and drops the rest", () =>
    withPush(async ({ app, store, score, device, waits }) => {
      score("ann");
      await device("ann");
      score("ann", 1, { actions: [{ name: "tap", amount: 10 }, { name: "win", amount: 1 }] });
      expect(waits()).toHaveLength(2);
      const asked = outside();
      vi.setSystemTime(NOW + 5 * MINUTE);
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([1, 0]);
      expect(store.all("SELECT said_json FROM told")).toEqual([{ said_json: JSON.stringify({ first: Date.parse("2038-01-06T12:05:00Z") }) }]);
      expect(store.all("SELECT count(*) AS n FROM inbox")).toEqual([{ n: 2 }]);
    }, {
      templates: [{ key: "first", on: "goal.done", of: "win", title: "A win", text: "Good.", to: ["inbox", "push"] }, { key: "second", on: "goal.done", title: "Done", text: "{title}", to: ["inbox", "push"] }],
      more: { goals: [{ key: "win", title: "Win", steps: [{ on: "win", count: 1 }] }, { key: "ten", title: "Ten taps", steps: [{ on: "tap", count: 10 }] }] },
    }));

  it("keeps the two limits of a day apart, by the day of the player", () =>
    withPush(async ({ app, score, device, send, store }) => {
      score("ann");
      await device("ann", { zone: "Pacific/Auckland" }); // 01:01 on the 7th.
      const asked = outside();
      const go = async (more: object) => { await send({ at: Date.now() + MINUTE, ...more }); vi.setSystemTime(Math.ceil((Date.now() + MINUTE) / (5 * MINUTE)) * 5 * MINUTE); await app.alarm(); return asked.length; };
      expect([await go({}), await go({}), await go({ awaited: true }), await go({ awaited: true })]).toEqual([1, 1, 2, 2]);
      expect(store.all("SELECT day, sent, awaited FROM told")).toEqual([{ day: "2038-01-07", sent: 1, awaited: 1 }]);
      vi.setSystemTime(Date.parse("2038-01-07T11:01:00Z")); // 00:01 on the 8th.
      expect(await go({})).toBe(3);
    }, { push: { a_day: 1, awaited_a_day: 1 } }));

  it("reminds of a streak on three days in a row, and not when the player came back", () =>
    withPush(async ({ app, store, score, device, waits }) => {
      const asked = outside();
      const play = () => score("ann", 1, { actions: [{ name: "play", amount: 1 }], utc_offset: 60 });
      play();
      await device("ann", { zone: "Europe/Berlin" });
      let heard = 0;
      for (let day = 1; day <= 3; day++) {
        vi.setSystemTime(Date.parse("2038-01-06T19:00:00Z") + day * DAY); // 4 hours before the day ends there.
        await app.alarm();
        expect(asked.length, `day ${day}`).toBe(++heard);
        play();
      }
      // The warning waits for the next 5 minutes, and the player comes first.
      vi.setSystemTime(Date.parse("2038-01-06T19:01:00Z") + 4 * DAY);
      await app.alarm();
      expect(waits()).toHaveLength(1);
      play();
      vi.setSystemTime(Date.parse("2038-01-06T19:05:00Z") + 4 * DAY);
      await app.alarm();
      expect([asked.length, waits().length]).toEqual([heard, 0]);
      expect(store.all("SELECT count(*) AS n FROM inbox WHERE kind = 'streak.ends'")).toEqual([{ n: 1 }]);
    }, { templates: [{ key: "remind", on: "streak.ends", title: "{days} days", text: "Play today.", to: ["inbox", "push"] }], more: { streaks: [{ key: "daily", title: "Daily", every: "day", on: "play", warn_before: 240 }] } }));

  it("looks at a counter again before it says that it is full", () =>
    withPush(async ({ app, score, device, waits }) => {
      score("ann");
      await device("ann");
      const asked = outside();
      const take = () => score("ann", 1, { actions: [{ name: "use", amount: 1 }] });
      take();
      expect(waits()).toMatchObject([{ kind: "counter.full", due: Date.parse("2038-01-06T12:15:00Z") }]);
      vi.setSystemTime(NOW + 5 * MINUTE);
      take();
      expect(waits()).toMatchObject([{ due: Date.parse("2038-01-06T12:15:00Z") }]); // Looked at then, and moved.
      vi.setSystemTime(Date.parse("2038-01-06T12:15:00Z"));
      await app.alarm();
      expect(asked).toHaveLength(0);
      expect(waits()).toMatchObject([{ due: Date.parse("2038-01-06T12:25:00Z") }]);
      vi.setSystemTime(Date.parse("2038-01-06T12:25:00Z"));
      await app.alarm();
      expect(asked).toHaveLength(1);
    }, { templates: [{ key: "full", on: "counter.full", title: "Full", text: "{title} is full.", to: ["inbox", "push"] }], more: { counters: [{ key: "energy", title: "Energy", start: 5, least: 0, most: 5, refill: { amount: 1, every_seconds: 600 } }], rules: [{ key: "use", title: "Use", on: "use", do: [{ add: "energy", amount: -1 }] }] } }));

  it("tells who has been away for just so many days, once, and only with the second yes", () =>
    withPush(async ({ app, score, device, choose, waits }) => {
      for (const one of ["ann", "bob"]) { score(one); await device(one, browserAt(one)); }
      await choose("ann", { news: true });
      const asked = outside();
      for (let day = 1; day <= 5; day++) {
        for (const time of ["00:10", "00:20"]) { vi.setSystemTime(Date.parse(`2038-01-06T${time}:00Z`) + day * DAY); await app.alarm(); }
      }
      expect(waits()).toEqual([]);
      expect(asked.map(({ url }) => url.slice(-3))).toEqual(["ann"]);
    }, { templates: [{ key: "away", on: "come_back", title: "Hello", text: "We kept your place.", to: ["push"], after_days: 3 }] }));
});

describe("what a save refuses", () => {
  const text = (more: object) => ({ key: "one", title: "T", text: "X", ...more });
  it("is a text that could never ring, or that would name a friend to Apple", () =>
    withPush(async ({ save }) => {
      const templates = (more: object, push: object | undefined = undefined) => ({ messages: { templates: [text(more)], ...(push && { push }) } });
      const night = { quiet: { from: "21:00", to: "10:00" } };
      const said = await save(templates({ on: "streak.ends", to: ["push"] }, night));
      expect(said).toMatchObject({ refused: "bad_request", template: "one", issues: [{ message: expect.stringContaining("Set `warn_before` to 185 or more") }] });
      expect(said.issues[0].message).toContain("ends at 00:00, and quiet hours begin at 21:00");
      expect(await save({ ...templates({ on: "streak.ends", to: ["push"] }, night), streaks: [{ key: "daily", title: "Daily", every: "day", on: "play", warn_before: 185 }] })).toMatchObject({ saved: true });
      expect(await save({ streaks: [{ key: "daily", title: "Daily", every: "day", on: "play", warn_before: 60 }] })).toMatchObject({ refused: "bad_request", issues: [{ field: "streaks.warn_before" }] });
      expect(await save({ messages: { push: { quiet: { from: "22:00", to: "08:00" } } } })).toMatchObject({ saved: true });
      for (const [bad, field] of [
        [{ on: "friend.asked", text: "{friend} asks", to: ["push"] }, "friend"], [{ on: "come_back" }, "to"], [{ on: "creation", to: ["push"] }, "to"], [{ on: "goal.done", after_days: 3 }, "after_days"], [{ on: "goal.done", to: ["push", "push"] }, "to"],
      ] as const) await expect(async () => save(templates(bad)), JSON.stringify(bad)).rejects.toThrow(field);
      await expect(async () => save({ messages: { push: { quiet: { from: "21:00", to: "21:00" } } } })).rejects.toThrow("two different times");
    }, { more: { streaks: [{ key: "daily", title: "Daily", every: "day", on: "play", warn_before: 180 }] } }));

  it("says in words what rings, and leaves push as it is when nothing is said of it", () =>
    withPush(async ({ app, save }) => {
      const now = () => (app.setup() as any).messages.push;
      expect(now()).toMatchObject({ quiet: null, a_day: 2, awaited_a_day: 10, news_a_day: 1, web: true });
      const said = await save({ messages: { inbox_days: 10 } });
      expect(JSON.stringify(said)).toContain("Messages can ring on the devices of players who said yes, 2 times a day at most");
      expect(now()).toMatchObject({ web: true });
    }));
});

describe("push off", () => {
  it("stops at once, and what is left is deleted piece by piece", () =>
    withPush(async ({ app, store, score, device, send, save, waits }) => {
      score("ann"), score("bob");
      await device("ann"), await device("bob", browserAt("bob"));
      await send({ players: ["ann", "bob"] });
      const asked = outside();
      vi.setSystemTime(NOW + 5 * MINUTE);
      await save({ messages: { push: null } });
      expect(pushDue(store, Date.now())).toBeNull();
      vi.setSystemTime(NOW + 6 * MINUTE);
      await save({ messages: { push: { web: true, quiet: null } } }); // On again before that is done.
      await send({ players: ["ann"], awaited: true });
      await device("bob", browserAt("bob"));
      expect(pushLife.work!(store, Date.now(), LOTS)).toBeGreaterThan(0);
      expect(pushLife.due!(store, Date.now())).toBeNull();
      expect(waits()).toMatchObject([{ player: 2 }]);
      expect(store.all("SELECT player FROM receiver")).toEqual([{ player: 2 }]);
      await app.alarm();
      expect(asked.map(({ url }) => url.slice(-3))).toEqual(["bob"]);
    }));
});

it("forgets the zones and languages after push went off, and keeps the yes and what came since", () =>
  withPush(async ({ app, store, score, device, save }) => {
    for (const one of ["ann", "bob"]) { score(one); await device(one, { ...browserAt(one), zone: "Asia/Tokyo", language: "ja" }); }
    store.change(NOW, () => { for (let i = 10; i < 1010; i++) store.all("INSERT INTO told (player, push, language, zone) VALUES (?, 1, 'ja', 'Asia/Tokyo')", i); });
    vi.setSystemTime(NOW + MINUTE);
    await save({ messages: { push: null } });
    await save({ messages: { push: { web: true, quiet: null } } });
    await device("bob", { ...browserAt("bob"), zone: "Asia/Tokyo", language: "ja" });
    for (let i = 0; i < 9 && pushLife.due!(store, Date.now()) !== null; i++) pushLife.work!(store, Date.now(), LOTS);
    expect(pushLife.due!(store, Date.now())).toBeNull();
    expect(store.all("SELECT player, push, language, zone FROM told WHERE zone <> 'UTC' OR language IS NOT NULL OR push IS NOT 1")).toEqual([{ player: 2, push: 1, language: "ja", zone: "Asia/Tokyo" }]);
    expect(await app.readPush({ id: "ann" })).toMatchObject({ push: true, language: null, devices: [] });
  }));

it("rings in no browser while browsers are off, takes no new one, and goes on when they are on again", () =>
  withPush(async ({ app, store, score, device, choose, save, send, news, id }) => {
    score("ann"), score("bob");
    await device("ann"), await choose("ann", { news: true });
    const asked = outside();
    await save({ messages: { push: { web: false, quiet: null } } });
    await send({ awaited: true });
    await news({});
    await app.alarm();
    expect(asked).toHaveLength(0);
    expect(store.all("SELECT failed FROM news")).toEqual([{ failed: 0 }]);
    expect(await device("bob")).toEqual({ refused: "unknown_push_app" });
    expect(await app.testPush("ann", undefined, LOTS)).toMatchObject({ results: [{ channel: "web", reason: "no_key" }] });
    expect(await pushOfApp(env, { id } as never)).toMatchObject({ on: true, keys: [] });
    await save({ messages: { push: { web: true, quiet: null } } });
    await send({ awaited: true });
    await app.alarm();
    expect(asked).toHaveLength(1);
  }));

it("counts what a game says was opened, for who said yes", () =>
  withPush(async ({ app, store }) => {
    const { player: id } = (await app.startGuest(LOTS)) as { player: string };
    expect(await app.countOpened(id, { kind: "direct" }, LOTS)).toEqual({ counted: false });
    expect(await app.setDevice({ holder: id }, { yes: true, sandbox: false, language: null, zone: "UTC", ...browserAt("g") }, LOTS)).toMatchObject({ id: expect.any(String) });
    expect(await app.countOpened(id, { kind: "direct" }, LOTS)).toEqual({ counted: true });
    expect(await app.countOpened(id, { news: 5 }, LOTS)).toEqual({ counted: false });
    expect(pushStats(store, 1).days).toMatchObject([{ kind: "direct", opened: 1 }]);
    // A guest that the game made has two devices.
    for (const one of ["h", "i"]) { vi.setSystemTime(Date.now() + 1); await app.setDevice({ holder: id }, { yes: true, sandbox: false, language: null, zone: "UTC", ...browserAt(one) }, LOTS); }
    expect(readPush(store, { holder: id })).toMatchObject({ devices: [{}, {}] });
  }));

it("takes a device away whatever stands in the way, and a new one needs room", () =>
  withPush(async ({ app, store, score, device, save }) => {
    score("ann");
    const { id } = await device("ann");
    const none = { ...LOTS, rows: 0 };
    expect(await app.setDevice({ id: "ann" }, { yes: true, sandbox: false, language: null, zone: "UTC", ...browserAt("new") }, none)).toMatchObject({ refused: "over_budget" });
    await save({ messages: { push: null } });
    expect(await app.removeDevice({ id: "ann" }, id)).toEqual({ removed: true });
    expect(await app.removeDevice({ id: "ann" }, id)).toEqual({ removed: false });
    expect(store.all("SELECT 1 FROM receiver")).toEqual([]);
  }));

describe("what happens to a player", () => {
  it("a merge joins the devices and both lines, and a no of the one who stays wins", () =>
    withPush(async ({ app, store, score, choose, device, send, waits }) => {
      for (const no of [false, true]) {
        const [name, { player: guest }] = [no ? "bob" : "ann", (await app.startGuest(LOTS)) as { player: string }];
        score(name);
        await device(name, browserAt(`${name}1`));
        await app.setDevice({ holder: guest }, { yes: true, sandbox: false, language: null, zone: "UTC", ...browserAt(`${name}2`) }, LOTS);
        await send({ players: [name] });
        if (no) await choose(name, { push: false });
        expect(mergePlayers(store, name, { guest, add: true }, `m ${name}`, LOTS, Date.now())).not.toHaveProperty("refused");
        const { devices, push } = readPush(store, { id: name }) as { devices: object[]; push: boolean };
        expect([push, devices.length, waits().length]).toEqual(no ? [false, 0, 1] : [true, 2, 1]);
      }
    }));

  it("the end of the secrets takes the devices, and 90 days without a sign take one", () =>
    withPush(async ({ app, store, score, device }) => {
      score("ann"), score("bob");
      await device("ann"), await device("bob");
      store.change(NOW, () => store.all("UPDATE player SET device = 1 WHERE external_id = 'ann'")); // One with a secret to end.
      await app.endSecrets("ann");
      expect(store.all("SELECT 1 FROM receiver")).toHaveLength(1);
      vi.setSystemTime(NOW + 91 * DAY);
      score("bob");
      await app.alarm();
      expect(store.all("SELECT 1 FROM receiver")).toEqual([]);
    }));

  it("a deletion leaves nothing", () =>
    withPush(async ({ app, store, score, device, send }) => {
      score("ann"), await device("ann"), await send({});
      expect(store.all("SELECT 1 FROM push")).toHaveLength(1);
      await app.erase("ann", Date.now(), LOTS);
      expect(store.all("SELECT 1 FROM receiver UNION ALL SELECT 1 FROM push UNION ALL SELECT 1 FROM told")).toEqual([]);
    }));
});
