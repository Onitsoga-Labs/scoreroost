import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import { DAYS, isGone } from "../site/market/days";
import { IDS, answerTo, refusal } from "../site/market/ids";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { HOLDS } from "../worker/app-object/erase";
import { playerLine, PLAYER, type Player } from "../worker/app-object/export";
import { putSave } from "../worker/app-object/saves";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY } from "../worker/app-object/store";
import { type Actor, createApp } from "../worker/apps";
import { FORMAT } from "../worker/copies";
import { APP_TABLES, EMPTY_MADE_DAYS, ONLY_SAVES_DAYS, QUIET_PLAYER_DAYS } from "../worker/end-dates";
import { USUAL } from "../worker/messages";
import { CRASH_DAYS, CREATIONS, ROOMS } from "../worker/numbers";
import { playerId, setup as setupSchema } from "../worker/schemas";
import { FILE, GUEST_DAYS } from "../site/market/your-cloud";
import { madeStudio, secretFor } from "./agent";
import { room } from "./room";

/* /your-cloud says which ids get in and what goes on which day. Here the real API gets the same ids, and the real clean-up the same days. */

const actor: Actor = { user: "owner of market-cloud", workspace: "market-cloud", role: "owner" };
let secret: string;
const send = async (path: string, body: object, headers = {}) =>
  (await (await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, ...headers }, body: JSON.stringify(body) })).json()) as any;
beforeAll(async () => {
  await madeStudio(actor.workspace);
  const app = (await createApp(env.DB, actor, "Game"))!;
  secret = await secretFor(actor, app);
  expect((await send("/boards", { boards: [{ key: "daily", title: "Today", mode: "first", order: "low", period: "day" }] })).saved).toBe(true);
});

it("answers to an id as the API does, word for word", async () => {
  const today = new Date().toISOString();
  const others = ["", "u 1", "ü", "a@b", "::1", "2001:db8::7", "[::1]", "203.0.113.7:8080", "203.0.113", "256.1.1.1", "1:2", "a:b", "a:1", "fe80::1:443", "::ffff:203.0.113.7", "1.2.3.4.5", "u|1", "john-smith", "00351", "x".repeat(128), "x".repeat(129)];
  for (const id of [...IDS.map(([, id]) => id), ...others]) {
    const real = await send("/events", { player: id, occurred_at: today, scores: [{ board: "daily", score: 285 }] }, { "Idempotency-Key": randomBytes(8).toString("hex") });
    const said = JSON.parse(JSON.stringify(answerTo(id)).replaceAll("2026-12-22", today.slice(0, 10)));
    expect([id, real]).toEqual([id, said]);
  }
  expect(IDS.map(([, id]) => refusal(id) === null)).toEqual([true, false, false, false]);
});

it("draws the line between ids where the real rule does, also for odd ones", () => {
  const signs = ["1", "2", "0", "f", "F", "g", ":", ":", ".", ".", "25", "::", "%", "@", "|"];
  let seed = 5;
  for (let i = 0; i < 20_000; i++) {
    let id = "";
    for (let n = 1 + (i % 12); n--; ) id += signs[(seed = (seed * 48271) % 2147483647) % signs.length];
    expect([id, refusal(id) === null]).toEqual([id, playerId.safeParse(id).success]);
  }
});

it("removes on each day of the slider what the real clean-up removes", async () => {
  const start = Date.parse("2026-12-22T12:00:00Z");
  await runInDurableObject(appObject(env, { id: "market-days", jurisdiction: "eu" }), ({ store }) => {
    saveSetup(store, setupSchema.parse({ boards: [{ key: "best", title: "Best", mode: "best" }], currencies: [{ key: "coins", title: "Coins", earn: [{ on: "won", each: 5 }] }] }), start);
    const play = (player: string, guest: boolean) => countEvent(store, { player, guest, key: `k ${player}`, at: start, scores: [{ board: "best", score: 5 }], actions: [{ name: "won", amount: 1 }] } as Parameters<typeof countEvent>[1], room(1e9), start);
    expect(play("player", false)).toMatchObject({ duplicate: false });
    expect(play("guest", true)).toMatchObject({ duplicate: false });
    // A guest that the game made and that never sent a score.
    expect(play("empty", true)).toMatchObject({ duplicate: false });
    for (const table of HOLDS) store.all(`DELETE FROM ${table} WHERE player = (SELECT number FROM player WHERE external_id = 'empty')`);
    store.all("UPDATE player SET device = 1 WHERE external_id = 'empty'");
    // Another one, whose game sent a save and nothing else.
    expect(play("saver", true)).toMatchObject({ duplicate: false });
    for (const table of HOLDS) store.all(`DELETE FROM ${table} WHERE player = (SELECT number FROM player WHERE external_id = 'saver')`);
    store.all("UPDATE player SET device = 1 WHERE external_id = 'saver'");
    saveSetup(store, setupSchema.parse({ saves: { from: "game" } }), start);
    expect(putSave(store, { id: "saver" }, "main", { base: 0, data: "x" }, start, room(1e9), start)).toHaveProperty("version");
    // What the other parts keep, each from this day. The player stays longer than all of it.
    const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = 'player'") as [{ number: number }];
    store.all("INSERT INTO inbox (player, id, kind, ends) VALUES (?, 1, 'direct', ?)", number, start + USUAL.inbox_days * DAY + 1);
    store.all("INSERT INTO receiver (player, id, channel, app, address, seen) VALUES (?, 'device', 'fcm', 'game', 'address', ?)", number, start);
    store.all("INSERT INTO creation (number, code, player, title, tags_json, version, state, plays, likes, reports, made, changed, ends, bytes, content) VALUES (1, 'ABCDEFGH', ?, 'Level', '[]', 1, 'down', 0, 0, 0, ?, ?, ?, 1, 'x')", number, start, start, start + CREATIONS.down * DAY + 1);
    store.all("INSERT INTO room (id, kind, state, payer, made, ends) VALUES ('match', 1, 'over', 'server', ?, ?)", start, start + ROOMS.record.days * DAY + 1);
    store.all("INSERT INTO crash (id, kind, created, day) VALUES ('crash', 'crash', ?, '2026-12-22')", start);
    store.all("INSERT INTO crash_sample (crash, version, at, platform) VALUES ('crash', '1.0', ?, 'web')", start);
    const has = (sql: string) => store.all(sql).length > 0;
    const days = { empty: EMPTY_MADE_DAYS, saver: ONLY_SAVES_DAYS, log: (APP_TABLES.event_log as { days: number }).days, keys: (APP_TABLES.event_key as { days: number }).days, guest: GUEST_DAYS, ledger: (APP_TABLES.ledger as { days: number }).days, player: QUIET_PLAYER_DAYS, device: (APP_TABLES.receiver as { days: number }).days, level: CREATIONS.down, match: ROOMS.record.days, crash: CRASH_DAYS.counts, sample: CRASH_DAYS.sample };
    for (const day of DAYS) {
      while (clean(store, start + day * DAY));
      const player = (id: string) => has(`SELECT 1 FROM player WHERE external_id = '${id}'`);
      const mine = "player = (SELECT number FROM player WHERE external_id = 'player')";
      const there = { empty: player("empty"), saver: player("saver"), log: has("SELECT 1 FROM event_log"), keys: has("SELECT 1 FROM event_key"), guest: player("guest"), ledger: has(`SELECT 1 FROM ledger WHERE ${mine}`), player: player("player"), device: has("SELECT 1 FROM receiver"), level: has("SELECT 1 FROM creation"), match: has("SELECT 1 FROM room"), crash: has("SELECT 1 FROM crash"), sample: has("SELECT 1 FROM crash_sample") };
      expect([day, there]).toEqual([day, Object.fromEntries(Object.entries(days).map(([what, days]) => [what, !isGone(days, day)]))]);
      // The clean-up looks at each inbox on one day of the week, so the page names the last day on which a message can be there.
      if (day <= USUAL.inbox_days) expect(has("SELECT 1 FROM inbox")).toBe(true);
      if (isGone(USUAL.inbox_days + 7, day)) expect(has("SELECT 1 FROM inbox")).toBe(false);
    }
  });
});

it("shows the lines of a file as the export writes them", async () => {
  const [studio, , , player, complete] = FILE as unknown as [{ studio: { format: number } }, unknown, unknown, object, { complete: object }];
  expect(studio.studio.format).toBe(FORMAT);
  expect(Object.keys(complete.complete)).toEqual(["apps", "players", "lines"]);
  await runInDurableObject(appObject(env, { id: "market-file", jurisdiction: "eu" }), ({ store }) => {
    const now = Date.parse("2026-12-22T18:12:40Z");
    saveSetup(store, setupSchema.parse({ boards: [{ key: "daily", title: "Today", mode: "first", order: "low", period: "day" }] }), now);
    countEvent(store, { player: "u_1001", key: "k", at: now, scores: [{ board: "daily", score: 285 }] } as Parameters<typeof countEvent>[1], room(1e9), now);
    const real = playerLine(store, store.all<Player>(`SELECT ${PLAYER} FROM player`)[0]!);
    expect({ ...real, handle: "Tq0bXh6nRZ2a", first_event_at: "2026-11-02T20:14:09.000Z" }).toEqual(player);
  });
});

it("says what goes out for push", () => {
  const [page] = Object.values(import.meta.glob<string>("../site/market/your-cloud.tsx", { query: "?raw", import: "default", eager: true }));
  expect(page).toContain("your copy sends the address of their device or browser, the message and the data that belongs to it");
});

it("says what goes to Google for purchases", () => {
  const [page] = Object.values(import.meta.glob<string>("../site/market/your-cloud.tsx", { query: "?raw", import: "default", eager: true }));
  expect(page).toContain("your copy asks Google about each purchase, confirms it, and asks which ones were refunded");
});
