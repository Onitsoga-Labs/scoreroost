import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cost, allows } from "../site/cost";
import { guides } from "../site/guides";
import { AppObject, appObject } from "../worker/app-object";
import { saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { guestRun, guestScores, startGuest } from "../worker/app-object/made";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { DAY, Store } from "../worker/app-object/store";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { spentOf } from "../worker/copies";
import { deleteApp, deleteStudio } from "../worker/deletion";
import { copyOf, full, judge, limitsOfLevel, near, percentOf, reserveNeurons, settleNeurons, strangersOut } from "../worker/guard";
import { ALL, FULL, OF_GAMES, PRODUCTS, dayOf, dollarMore, dollars, monthOf, usualOf } from "../worker/guard-words";
import { guide } from "../worker/guide";
import { ROWS } from "../worker/numbers";
import { eventBatch, saveBoards as boardsSchema, setup as setupSchema } from "../worker/schemas";
import { copyUsage } from "../worker/usage";
import { Agent, Person, SITE, api, countingLimit, liveApp, madeStudio, worker } from "./agent";
import { appNow, limitRows, room } from "./room";

/* The spending limits of the copy, the studio and the app: worker/guard.ts. The mails and the desk's list are in test/ops.test.ts. */

const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const first = async <Row>(query: string, ...values: unknown[]) => (await env.DB.prepare(query).bind(...values).first<Row>())!;
const dateOf = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);
const at = (time: string) => vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(time) });
const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });

/** What the owner of the copy set. */
const copy = async (settings: object) => {
  await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', ?)", JSON.stringify(settings));
  await judge(env.DB);
};
const studioLimits = async (id: string, limits: object | null) => {
  await run("UPDATE workspace SET own_limits = ? WHERE id = ?", limits && JSON.stringify(limits), id);
  await judge(env.DB);
};
/** What an app reported for a day, as its object does. */
const uses = async (app: string, use: Partial<Record<"requests" | "rows_written" | "rows_read" | "busy_ms" | "storage", number>>, day = dateOf()) => {
  const [names, values] = [Object.keys(use), Object.values(use)];
  await run(
    `INSERT INTO usage_day (app, day, ${["events", "requests", "players", "month_players", "refused_json", "rows_written", "storage"].filter((name) => !names.includes(name)).join()}, ${names.join()})
     VALUES (?, ?, ${["0", "0", "0", "0", "'{}'", "0", "0"].filter((_, i) => !names.includes(["events", "requests", "players", "month_players", "refused_json", "rows_written", "storage"][i]!)).join()}, ${names.map(() => "?").join()})
     ON CONFLICT DO UPDATE SET ${names.map((name) => `${name} = excluded.${name}`).join()}`,
    app,
    day,
    ...values,
  );
  await judge(env.DB);
};
const roomOfApp = async ({ id }: { id: string }) => (await appNow(id)).room;

let n = 0;
/** An app in a studio of its own, with a secret and a public key. */
async function newApp(workspace = `limits-${++n}`, name = "Game") {
  await madeStudio(workspace);
  const { app, secret: key, key: open } = await liveApp(actor(workspace), { name });
  return { app, key, open, workspace };
}
type Made = Awaited<ReturnType<typeof newApp>>;
async function call({ key }: { key: string }, method: string, path: string, body?: object, headers: Record<string, string> = {}) {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}
const boards = (made: Made) => call(made, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "total", public: true }] });
const score = (made: Made, player = "p") => call(made, "POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "b", score: 1 }] }, { "Idempotency-Key": randomBytes(8).toString("hex") });
/** Waits until the app has counted this many calls of its key. That count comes a moment after the answer, and is a call and a row too. */
const counted = (made: Made, calls: number) => vi.waitFor(async () => expect(await inside(made, (store) => store.all<{ n: number }>("SELECT sum(reads + lists + writes + deletions) AS n FROM key_day")[0]!.n)).toBe(calls));
const inside = <Said>({ app }: Made, look: (store: Store) => Said) => runInDurableObject(appObject(env, app), ({ store }) => look(store));

beforeEach(async () => {
  // No app of the test before counts in this one.
  await env.DB.batch(["api_key", "public_key", "app", "usage_day", "spend_day", "ops_audit", "verification"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  await env.DB.batch([env.DB.prepare("DELETE FROM ops_setting WHERE name IN ('limits', 'guard')"), env.DB.prepare("UPDATE workspace SET own_limits = NULL, limits_json = NULL, guard = NULL")]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a day of a month", () => {
  /** Plays a whole month: what strangers and the server want each day, and what they get. */
  const month = (days: number, limit: number, wants: { strangers: number; server: number }) => {
    let used = 0;
    let short = 0;
    let dark = 0;
    for (let day = 1; day <= days; day++) {
      const { today, base } = dayOf(limit, "month", limit - used, { days, after: days - day });
      const strangers = Math.min(wants.strangers, Math.min(today, base) * 0.7);
      const server = Math.min(wants.server, today * 0.9 - strangers);
      if (server < wants.server) short ||= day;
      if (server <= 0) dark++;
      used += strangers + server;
    }
    return { used, short, dark };
  };

  it.each([28, 30, 31])("leaves something for the server on each of %i days, however much strangers take", (days) => {
    const greedy = month(days, 1e6, { strangers: Infinity, server: 0.2 * (1e6 / days) });
    expect(greedy).toMatchObject({ short: 0, dark: 0 });
    // Strangers alone never get more than their 70 percent.
    expect(month(days, 1e6, { strangers: Infinity, server: 0 }).used).toBeCloseTo(700_000, 0);
    for (const server of [30_000, 70_000, 1e9]) expect(month(days, 1e6, { strangers: Infinity, server }).used).toBeLessThanOrEqual(1e6);
    expect(month(days, 1e6, { strangers: Infinity, server: 1e9 }).dark).toBe(0);
  });

  it("goes by the day on which the plan renews, also when a month has no such day", () => {
    expect(monthOf(Date.parse("2027-02-10T12:00:00Z"), null)).toEqual({ day: "2027-02-10", begins: "2027-02-01", ends: "2027-03-01", days: 28, after: 18 });
    expect(monthOf(Date.parse("2027-02-28T23:59:00Z"), 31)).toMatchObject({ begins: "2027-02-28", ends: "2027-03-31", after: 30 });
    expect(monthOf(Date.parse("2027-02-27T00:00:00Z"), 31)).toMatchObject({ begins: "2027-01-31", ends: "2027-02-28", days: 28, after: 0 });
    expect(monthOf(Date.parse("2027-01-01T00:00:00Z"), 15)).toMatchObject({ begins: "2026-12-15", ends: "2027-01-15" });
  });

  it("has nothing left when the limit is below what is used, and all that is left on the last day", () => {
    expect(dayOf(100, "month", -50, { days: 30, after: 10 }).today).toBe(0);
    expect(dayOf(300, "month", 7, { days: 30, after: 0 }).today).toBe(7);
    expect(dayOf(300, "month", 300, { days: 30, after: 29 }).today).toBe(30);
    expect(dayOf(300, "day", 0, { days: 30, after: 29 }).today).toBe(300);
  });

  it("holds in the real counts, day after day of a February, with a month that renews", async () => {
    const { app } = await newApp();
    await copy({ plan: "paid", copy: { rows_written: 280_000 } });
    let used = 0;
    for (let day = 1; day <= 28; day++) {
      at(`2027-02-${String(day).padStart(2, "0")}T12:00:00Z`);
      await judge(env.DB);
      const room = await roomOfApp(app);
      expect(room.strangers, `${day}`).toBeLessThanOrEqual(7000);
      expect(room.rows, `${day}`).toBeGreaterThan(room.strangers + 1000);
      await uses(app.id, { rows_written: Math.ceil(room.rows) }); // As much as ever goes.
      used += Math.ceil(room.rows);
      expect((await roomOfApp(app)).stops, `${day}`).toEqual(expect.arrayContaining([{ product: "rows_written", level: "copy", who: "all" }]));
    }
    expect(used).toBeLessThanOrEqual(280_000);
    expect(used).toBeGreaterThan(200_000);
    at("2027-03-01T00:00:01Z"); // Before anybody judged the new month.
    expect(await roomOfApp(app)).toMatchObject({ stops: [], rows: expect.closeTo((3 * 280_000 * 0.9) / 31, 0) });
  });
});

describe("the three levels", () => {
  it("start with the limits of the copy, which are the free ones, and one press goes back to them", async () => {
    const { app, workspace } = await newApp();
    const usual = await roomOfApp(app);
    expect(usual).toMatchObject({ rows: 90_000, strangers: 70_000, level: "copy", own: null, stops: [] });
    await studioLimits(workspace, { rows_written: { n: 10_000, per: "day" } });
    expect(await roomOfApp(app)).toMatchObject({ rows: 9000, strangers: 7000, level: "studio", own: null });
    await limitRows(app.id, 50_000); // Higher than the studio's, which wins.
    expect(await roomOfApp(app)).toMatchObject({ rows: 9000, level: "studio", own: 45_000 });
    await limitRows(app.id, 1000);
    expect(await roomOfApp(app)).toMatchObject({ rows: 900, strangers: 700, level: "app", own: 900 });
    await run("UPDATE app SET limits_json = NULL WHERE id = ?", app.id);
    await studioLimits(workspace, null);
    expect(await roomOfApp(app)).toEqual(usual);
    expect(await first("SELECT app.guard, workspace.guard AS studio FROM app JOIN workspace ON workspace.id = app.workspace WHERE app.id = ?", app.id)).toEqual({ guard: null, studio: null });
  });

  it("stay under the limit with a hundred apps that are each just before their next report", async () => {
    const { app, workspace } = await newApp();
    for (let i = 1; i < 100; i++) await run("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?1, ?2, ?1, 'eu', 1)", `many-${i}`, workspace);
    await judge(env.DB);
    const { step } = await roomOfApp(app);
    // The copy is one row before its end, and nobody has told D1 of their last step.
    await uses(app.id, { rows_written: 89_999 });
    expect((await roomOfApp(app)).stops).toEqual([{ product: "rows_written", level: "copy", who: "strangers" }]);
    expect(89_999 + 100 * step.rows).toBeLessThanOrEqual(95_000);
    await uses("many-1", { rows_written: 1 });
    expect(await roomOfApp(app)).toMatchObject({ rows: 0, strangers: 0, stops: [{ product: "rows_written", level: "copy", who: "all" }] });
  });

  it("stop strangers first, and in a test app everybody counts as one", async () => {
    const { app, workspace } = await newApp();
    const test = (await createTestApp(env, actor(workspace), app)) as App;
    await uses(app.id, { requests: 70_000 });
    const real = await appNow(app.id);
    expect(full(real, { writes: false, stranger: true })).toEqual({ product: "requests", level: "copy", who: "strangers" });
    expect(full(real, { writes: true, stranger: false })).toBe(null);
    expect(full(await appNow(test.id), { writes: false, stranger: false })).not.toBe(null);
    await uses(app.id, { requests: 90_000 });
    expect(full(await appNow(app.id), { writes: false, stranger: false })).toEqual({ product: "requests", level: "copy", who: "all" });
    // A test app may use a fifth of the day, and stops at 70 percent of it.
    await uses(app.id, { requests: 0 });
    expect(await roomOfApp(test)).toMatchObject({ rows: 14_000, strangers: 14_000 });
    await uses(test.id, { rows_written: 14_000 });
    expect([(await roomOfApp(test)).rows, (await roomOfApp(app)).stops]).toEqual([0, []]);
  });

  it("let one studio use half of a day at most once there are two, and the other goes on", async () => {
    const [a, b] = [await newApp(), await newApp()];
    expect(await roomOfApp(a.app)).toMatchObject({ rows: 45_000, level: "copy" });
    await uses(a.app.id, { rows_written: 45_000 });
    expect([(await roomOfApp(a.app)).rows, (await roomOfApp(b.app)).rows]).toEqual([0, 45_000]);
    await copy({ studio_share: 100 });
    expect((await roomOfApp(a.app)).stops).toEqual([]);
  });

  it("know yesterday's mark without a write: a day opens by itself, and stored data does not", async () => {
    at("2027-05-10T23:50:00Z");
    const { app } = await newApp();
    await uses(app.id, { rows_written: 95_000, storage: 5e9 });
    expect((await roomOfApp(app)).stops.map(({ product }) => product).sort()).toEqual(["rows_written", "stored"]);
    at("2027-05-11T00:00:01Z");
    expect((await roomOfApp(app)).stops.map(({ product }) => product)).toEqual(["stored"]);
    // Less data opens it again.
    await uses(app.id, { storage: 1e9 });
    expect(await roomOfApp(app)).toMatchObject({ stops: [], rows: 90_000 });
  });

  it("take a mark of yesterday in a month as a day that was used up", async () => {
    at("2027-04-10T12:00:00Z");
    const { app } = await newApp();
    await copy({ plan: "paid", copy: { rows_written: 300_000 } });
    const before = (await roomOfApp(app)).rows;
    expect(before).toBeCloseTo(27_000, 0); // Nothing was used in ten days, so three even shares.
    at("2027-04-11T00:00:01Z");
    const room = await roomOfApp(app);
    expect(room.rows).toBeGreaterThan(0);
    expect(room.rows).toBeLessThanOrEqual(before);
  });

  it("change with the plan of the copy, and a number of a studio keeps its time", async () => {
    at("2027-04-01T12:00:00Z");
    const { app, workspace } = await newApp();
    await studioLimits(workspace, { rows_written: { n: 50_000, per: "day" } });
    await uses(app.id, { rows_written: 46_000 });
    expect((await roomOfApp(app)).stops).toEqual([{ product: "rows_written", level: "studio", who: "all" }]);
    await copy({ plan: "paid" });
    expect((await roomOfApp(app)).stops).toHaveLength(1); // Still 50,000 a day, and not a month.
    const { lines } = await limitsOfLevel(env.DB, { studio: workspace });
    expect(lines[0]).toMatchObject({ product: "rows_written", per: "day", limit: 50_000, used: 46_000 });
    await studioLimits(workspace, null);
    expect((await roomOfApp(app)).rows).toBeCloseTo((3 * 50e6 * 0.9) / 30, 0);
  });

  it("read a broken text as if nobody wrote it", async () => {
    expect(copyOf("{")).toMatchObject({ plan: "free", strangers: 70, backups: 7 });
    expect(copyOf('{"plan":"gold"}')).toEqual(copyOf(null));
    const { app, workspace } = await newApp();
    await run("UPDATE workspace SET own_limits = '[1' , guard = 'x' WHERE id = ?", workspace);
    await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('guard', '7')");
    await judge(env.DB);
    expect(await roomOfApp(app)).toMatchObject({ rows: 90_000 });
  });

  it("say how much of an app's own number is used, and never how full the copy is", async () => {
    const { app } = await newApp();
    expect(percentOf(await roomOfApp(app), 80_000)).toBe(null);
    await limitRows(app.id, 1000);
    expect([percentOf(await roomOfApp(app), 450), percentOf(await roomOfApp(app), 900)]).toEqual([50, 100]);
  });

  it("know what a number costs above the plan", () => {
    expect([dollars("rows_written", "paid", 50e6), dollars("rows_written", "paid", 52e6), dollars("rows_written", "paid", 50e6 + 1)]).toEqual([0, 2, 1]);
    expect([dollarMore("rows_written", "paid", 50e6), dollarMore("rows_written", "free", 100_000), dollarMore("r2_a", "free", 1e6)]).toEqual([51e6, null, null]);
  });
});

describe("a call", () => {
  it("is refused when the rows are full, reads go on, and a higher number opens with the next call", async () => {
    const made = await newApp();
    await boards(made);
    expect((await score(made)).status).toBe(200);
    await limitRows(made.app.id, 1);
    const over = await score(made);
    expect([over.status, over.body]).toEqual([429, { error: "over_budget", message: expect.any(String), product: "rows_written", level: "app" }]);
    expect(Number(over.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await call(made, "GET", "/boards/b/top")).body.list).toHaveLength(1);
    await limitRows(made.app.id, 1e6);
    expect((await score(made)).status).toBe(200);
  });

  it("is refused before the app is asked when its calls are full, but for what takes away", async () => {
    const made = await newApp();
    await boards(made);
    for (const player of ["p", "q"]) await score(made, player);
    await uses(made.app.id, { requests: 95_000 });
    const said = await call(made, "GET", "/boards/b/top");
    expect([said.status, said.body.error, said.body.product, said.body.level]).toEqual([429, "over_budget", "requests", "copy"]);
    // Somebody with the public key learns only that it is so.
    const open = await worker(`${SITE}/v1/public/${made.open}/boards/b/top`);
    expect([open.status, Object.keys(await open.json<object>()).sort()]).toEqual([429, ["error", "message"]]);
    expect((await call(made, "DELETE", `/players/p?occurred_at=${new Date().toISOString()}`)).body).toMatchObject({ deleted: true });
    // And a number of 0 closes it too, without any use.
    await uses(made.app.id, { requests: 0 });
    await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ requests: { n: 0, per: "day" } }), made.app.id);
    expect((await call(made, "GET", "/boards/b/top")).body).toMatchObject({ product: "requests", level: "app" });
  });

  it.each([
    ["requests", 80_000, 90_000, "requests"],
    ["rows_read", 4_000_000, 4_500_000, "rows_read"],
    ["busy", 81_300_000, 91_500_000, "busy_ms"],
  ] as const)("that only reads stops before results do, by %s", async (product, reads, all, column) => {
    const made = await newApp();
    await boards(made);
    await score(made);
    await uses(made.app.id, { [column]: reads });
    const refused = await call(made, "GET", "/boards/b/top");
    expect([refused.status, refused.body]).toEqual([429, { error: "over_budget", message: expect.stringContaining("keep sending"), product, level: "copy" }]);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await call(made, "POST", "/boards/b/among", { players: ["p"] })).status).toBe(429); // A read by its nature, though it is a POST.
    expect((await score(made)).body.scores).toMatchObject([{ board: "b" }]);
    expect((await call(made, "POST", "/player-tokens", { player: "p" })).status).toBe(200);
    // What a player has a right to is no such read.
    expect((await call(made, "GET", "/players/p")).status).toBe(200);
    await uses(made.app.id, { [column]: all });
    for (const said of [await score(made), await call(made, "GET", "/players/p"), await call(made, "GET", "/boards/b/top")]) expect([said.status, said.body.error]).toEqual([429, "over_budget"]);
    expect((await call(made, "DELETE", `/players/p?occurred_at=${new Date().toISOString()}`)).body).toMatchObject({ deleted: true });
  });

  it("that only reads stops at the lowest of the levels, and says which", async () => {
    const made = await newApp();
    await boards(made);
    const level = async () => {
      const { body } = await call(made, "GET", "/boards/b/top");
      expect((await score(made)).status).toBe(200);
      return body.level ?? "open";
    };
    await uses(made.app.id, { requests: 8500 });
    expect(await level()).toBe("open");
    await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ requests: { n: 10_000, per: "day" } }), made.app.id);
    await judge(env.DB);
    expect(await level()).toBe("app");
    await run("UPDATE app SET limits_json = NULL WHERE id = ?", made.app.id);
    await studioLimits(made.workspace, { requests: { n: 10_000, per: "day" } });
    expect(await level()).toBe("studio");
    await studioLimits(made.workspace, null);
    await newApp(); // A second studio, so that each has half of the day.
    await uses(made.app.id, { requests: 41_000 });
    expect(await level()).toBe("copy");
  });

  it("that only reads goes on as long as all others with the setting at the end, and opens at midnight", async () => {
    at("2027-03-10T12:00:00Z");
    const made = await newApp();
    await uses(made.app.id, { requests: 85_000 });
    const isRead = async () => full(await appNow(made.app.id), { writes: false, stranger: false, reads: true })?.who ?? "open";
    expect(await isRead()).toBe("reads");
    expect(full(await appNow(made.app.id), { writes: false, stranger: false })).toBe(null); // Our own pages and an agent.
    await copy({ reads: FULL });
    expect([await isRead(), (await roomOfApp(made.app)).stops]).toEqual(["open", [{ product: "requests", level: "copy", who: "strangers" }]]);
    await copy({});
    expect(await isRead()).toBe("reads");
    at("2027-03-11T00:00:01Z"); // Nobody judged the new day.
    expect(await isRead()).toBe("open");
  });

  it("cannot load a board on another website either once reads have stopped, where games have the longer part", async () => {
    const made = await newApp();
    await boards(made);
    await score(made);
    await copy({ strangers: 90 });
    await uses(made.app.id, { requests: 82_000 });
    for (const path of [`/embed/${made.open}/b`, `/v1/public/${made.open}/boards/b/top`]) expect((await worker(`${SITE}${path}`, {})).status, path).toBe(429);
  });

  it("of a game still counts when only reads have stopped, where the owner gives games the longer part", async () => {
    const { app } = await newApp();
    await copy({ strangers: 90 });
    await uses(app.id, { requests: 82_000 });
    const now = await appNow(app.id);
    expect([strangersOut(now.room), full(now, { writes: true, stranger: true }), full(now, { writes: false, stranger: true, reads: true })?.who]).toEqual([false, null, "reads"]);
    // One line shows one stop: the one that stops the most.
    await copy({ strangers: 70 });
    expect((await limitsOfLevel(env.DB, null)).lines.find(({ product }) => product === "requests")!.full).toEqual({ who: "reads", level: "copy" });
    await uses(app.id, { requests: 90_000 });
    expect([strangersOut((await appNow(app.id)).room), (await roomOfApp(app)).stops]).toEqual([true, [{ product: "requests", level: "copy", who: "all" }]]);
  });

  it("of a server that only reads goes on for most of a busy day of the paid plan, when games have stopped", async () => {
    at("2027-03-10T12:00:00Z");
    const { app } = await newApp();
    await copy({ plan: "paid", copy: { requests: 3_100_000 } }); // An even day is 100,000, and a busy one 300,000.
    await uses(app.id, { requests: 230_000 });
    const who = async (stranger: boolean) => full(await appNow(app.id), { writes: false, stranger, reads: true })?.who ?? "open";
    expect([await who(true), await who(false)]).toEqual(["strangers", "open"]);
    await uses(app.id, { requests: 241_000 });
    expect(await who(false)).toBe("reads");
  });

  it("with a result is never refused on a day that asks for a tenth more than there is, when a quarter are results", async () => {
    const { app } = await newApp();
    const lost = async (reads: number) => {
      await copy({ reads });
      let [used, refused] = [0, 0];
      for (let step = 0; step < 110; step++) {
        await uses(app.id, { requests: used });
        const now = await appNow(app.id);
        for (const [n, call] of [[250, { writes: true }], [750, { writes: false, reads: true }]] as const)
          if (!full(now, { ...call, stranger: false })) used += n;
          else if (call.writes) refused += n;
      }
      return refused;
    };
    expect(await lost(80)).toBe(0);
    expect(await lost(FULL)).toBeGreaterThan(0);
  });

  it("asks D1 no more often for a score than for a call without a limit", async () => {
    const made = await newApp();
    await boards(made);
    await score(made);
    const asks = [vi.spyOn(env.DB, "prepare"), vi.spyOn(env.DB, "batch")] as const;
    const cost = async () => {
      for (const one of asks) one.mockClear();
      expect((await score(made)).status).toBe(200);
      return asks.map((one) => one.mock.calls.length);
    };
    const without = await cost();
    expect(without).toEqual([1, 0]); // The one query that finds the app of the key.
    for (const one of asks) one.mockClear();
    await copy({ plan: "paid" });
    await studioLimits(made.workspace, { rows_written: { n: 1e6, per: "month" } });
    await limitRows(made.app.id, 1e5);
    expect(await cost()).toEqual(without);
  });
});

describe("what an app tells", () => {
  it("writes only the days that changed, also when the size of the app is another one", async () => {
    const { app } = await newApp();
    const [today, before] = [dateOf(), dateOf(Date.now() - DAY)];
    const tell = (rows: number, size: number) =>
      runInDurableObject(appObject(env, app), async ({ store }, { storage: { sql } }) => {
        sql.exec("DELETE FROM usage_day");
        for (const [day, written] of [[before, 5], [today, rows]] as const) sql.exec("INSERT INTO usage_day (day, rows_written) VALUES (?, ?)", day, written);
        vi.spyOn(store, "size", "get").mockReturnValue(size);
        const batch = vi.spyOn(env.DB, "batch");
        await copyUsage(env.DB, app.id, store);
        const [saved] = await Promise.all(batch.mock.results.slice(0, 1).map(({ value }) => value as Promise<D1Result[]>));
        batch.mockRestore();
        return saved!.map(({ meta }) => meta.changes);
      });
    const sizes = async () => (await env.DB.prepare("SELECT storage FROM usage_day WHERE app = ? ORDER BY day").bind(app.id).all<{ storage: number }>()).results.map(({ storage }) => storage);
    expect(await tell(1, 1000)).toEqual([1, 1]);
    expect(await tell(2, 2000)).toEqual([0, 1]);
    expect(await sizes()).toEqual([1000, 2000]); // Yesterday keeps the size that it had.
    expect(await tell(2, 3000)).toEqual([0, 1]);
    expect(await tell(2, 3000)).toEqual([0, 0]);
  });

  it("goes to D1 after each step, and what D1 missed goes with the next one", async () => {
    const made = await newApp();
    await boards(made);
    await limitRows(made.app.id, 1000); // A step is 50 rows.
    expect((await roomOfApp(made.app)).step.rows).toBe(50);
    const inD1 = async () => (await env.DB.prepare("SELECT rows_written AS n FROM usage_day WHERE app = ?").bind(made.app.id).first<number>("n")) ?? 0;
    const written = () => inside(made, (store) => store.today(store.now()).rows_written);
    while ((await written()) < 120) await score(made);
    await vi.waitFor(async () => expect(await inD1()).toBeGreaterThanOrEqual(100));
    // D1 is away for a while. The app counts on, and a later change sends everything.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const had = await inD1();
    const broken = vi.spyOn(env.DB, "batch").mockRejectedValue(new Error("D1 did not answer"));
    while ((await written()) < 240) await score(made);
    expect(await inD1()).toBe(had);
    broken.mockRestore();
    const missed = await written();
    at(new Date(Date.now() + 11_000).toISOString());
    await score(made);
    // The count of what the key did comes after that change, and goes with the next one.
    await vi.waitFor(async () => expect(await inD1()).toBeGreaterThan(missed));
  });

  it("counts reads by a sample, and the rows of a change as they are", async () => {
    const made = await newApp();
    await boards(made);
    await score(made);
    const today = () => inside(made, (store) => store.all<{ requests: number; rows_read: number }>("SELECT requests, rows_read FROM usage_day")[0]!);
    await counted(made, 2);
    const start = await today();
    await call(made, "GET", "/boards/b/top"); // Not picked, so only the count of the key is a call.
    await counted(made, 3);
    const before = await today();
    expect(before.requests - start.requests).toBe(1);
    const lucky = vi.spyOn(Store, "lucky").mockReturnValue(true);
    await call(made, "GET", "/boards/b/top");
    lucky.mockRestore();
    await counted(made, 4);
    const after = await today();
    expect(after.requests - before.requests).toBe(50 + 1);
    expect(after.rows_read - before.rows_read).toBeGreaterThanOrEqual(50);
  });

  it("stays with the studio when the app is deleted and made again", async () => {
    const made = await newApp();
    await studioLimits(made.workspace, { rows_written: { n: 10_000, per: "day" } });
    await uses(made.app.id, { rows_written: 8000, requests: 7 });
    await deleteApp(env, made.app);
    const again = await newApp(made.workspace);
    expect(await first("SELECT rows_written, requests FROM spend_day WHERE workspace = ?", made.workspace)).toMatchObject({ rows_written: expect.any(Number) });
    expect((await first<{ rows_written: number }>("SELECT rows_written FROM spend_day WHERE workspace = ?", made.workspace)).rows_written).toBeGreaterThanOrEqual(8000);
    expect((await roomOfApp(again.app)).stops).toEqual([{ product: "rows_written", level: "studio", who: "strangers" }]);
    const { lines } = await limitsOfLevel(env.DB, { studio: made.workspace });
    expect(lines[0]!.used).toBeGreaterThanOrEqual(8000);
  });

  it("marks once when two reports come at the same moment", async () => {
    const { app } = await newApp();
    await uses(app.id, { rows_written: 1 });
    await run("UPDATE usage_day SET rows_written = 90000");
    await Promise.all([judge(env.DB), judge(env.DB), judge(env.DB)]);
    expect((await roomOfApp(app)).rows).toBe(0);
  });

  it.each(["app", "workspace"])("keeps the newer mark of the %s when an older report comes in after it", async (level) => {
    const { app, workspace } = await newApp();
    await run(`UPDATE ${level} SET ${level === "app" ? "limits_json" : "own_limits"} = '{"rows_written":{"n":1000,"per":"day"}}' WHERE id = ?`, level === "app" ? app.id : workspace);
    await uses(app.id, { rows_written: 1 });
    await run("UPDATE usage_day SET rows_written = 800");
    // The older one read 800. Before it writes, a newer one reads 5,000 and is done.
    let marks = 0;
    const slow = {
      prepare: (query: string) => ((marks += +query.startsWith(`UPDATE ${level} SET guard`)), env.DB.prepare(query)),
      batch: async (all: D1PreparedStatement[]) => {
        if (marks === 1) {
          marks++;
          await run("UPDATE usage_day SET rows_written = 5000");
          await judge(env.DB);
        }
        return env.DB.batch(all);
      },
    } as unknown as D1Database;
    await judge(slow);
    expect(marks).toBeGreaterThan(1);
    expect(JSON.parse((await first<{ guard: string }>(`SELECT guard FROM ${level} WHERE id = ?`, level === "app" ? app.id : workspace)).guard).stops).toMatchObject([{ product: "rows_written", who: "all" }]);
  });

  it("stays with the copy when a studio is deleted, on top of what the ones before it used", async () => {
    const sender = env.MAIL_FROM;
    Object.assign(env, { MAIL_FROM: "" }); // A mail about a stop would count too.
    const [one, two] = [await newApp(), await newApp()];
    await run("INSERT INTO spend_day (day, workspace, mails) VALUES (?1, ?2, 3), (?1, ?3, 4)", dateOf(), one.workspace, two.workspace);
    const left = () => first<{ rows_written: number; mails: number }>("SELECT rows_written, mails FROM spend_day WHERE workspace = '' AND day = ?", dateOf());
    await uses(one.app.id, { rows_written: 8000 });
    await deleteStudio(env, one.workspace);
    const before = await left();
    expect(before.rows_written).toBeGreaterThanOrEqual(8000);
    expect(before.mails).toBe(3);
    await uses(two.app.id, { rows_written: 500 });
    await deleteStudio(env, two.workspace);
    const after = await left();
    expect(after.rows_written).toBeGreaterThanOrEqual(before.rows_written + 500);
    expect(after.mails).toBe(7);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM spend_day WHERE workspace <> ''").first("n")).toBe(0);
    Object.assign(env, { MAIL_FROM: sender });
  });
});

describe("what the reviews found", () => {
  const stored = (n: number) => ({ storage: n * 1e9 });

  it("a studio cannot lift itself over its part of the day, and only the desk can", async () => {
    const [a, b] = [await newApp(), await newApp()];
    await studioLimits(a.workspace, { rows_written: { n: 1e15, per: "day" }, requests: { n: 1e15, per: "day" } });
    expect(await roomOfApp(a.app)).toMatchObject({ rows: 45_000, level: "copy" });
    await uses(a.app.id, { rows_written: 45_000 });
    expect([(await roomOfApp(a.app)).rows, (await roomOfApp(b.app)).rows]).toEqual([0, 45_000]);
    await studioLimits(a.workspace, { rows_written: { n: 1000, per: "day" } }); // Lower still counts.
    expect(await roomOfApp(a.app)).toMatchObject({ stops: [{ product: "rows_written", who: "all" }] });
    await studioLimits(a.workspace, null);
    await run("UPDATE workspace SET limits_json = ? WHERE id = ?", JSON.stringify({ most: { rows_written: { n: 80_000, per: "day" } } }), a.workspace);
    await judge(env.DB);
    expect(await roomOfApp(a.app)).toMatchObject({ rows: 72_000, level: "studio", stops: [] });
  });

  it("one studio cannot fill the storage of all, and an empty second one stops nobody", async () => {
    const [a, b] = [await newApp(), await newApp()];
    await uses(a.app.id, stored(3));
    expect((await roomOfApp(a.app)).stops).toEqual([]);
    await uses(a.app.id, stored(3.6)); // The copy is past the part for strangers, and this studio past its half.
    expect((await roomOfApp(a.app)).stops).toContainEqual({ product: "stored", level: "copy", who: "all" });
    expect((await roomOfApp(b.app)).rows).toBe(45_000);
  });

  it("an app that is deleted tells its last counts first, and a second deletion takes none away", async () => {
    const made = await newApp();
    await boards(made);
    for (let i = 0; i < 5; i++) await score(made, `p${i}`);
    const wrote = await inside(made, (store) => store.told(store.now()).rows_written);
    expect(wrote).toBeGreaterThan(30);
    expect(await env.DB.prepare("SELECT 1 FROM usage_day WHERE app = ?").bind(made.app.id).first()).toBe(null);
    await appObject(env, made.app).tellAll();
    await appObject(env, made.app).wipe(true); // As a deletion that stopped half way.
    await deleteApp(env, made.app);
    expect(await first("SELECT rows_written FROM spend_day WHERE workspace = ?", made.workspace)).toEqual({ rows_written: wrote });
    // When D1 does not take the counts, the players go all the same.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const again = await newApp(made.workspace);
    await boards(again);
    const broken = vi.spyOn(Store.prototype, "settle").mockImplementation(() => {
      throw new Error("no");
    });
    await deleteApp(env, again.app);
    broken.mockRestore();
    expect(await env.DB.prepare("SELECT 1 FROM app WHERE id = ?").bind(again.app.id).first()).toBe(null);
  });

  it("a full day that opens again wakes the alarm for a message that waits", async () => {
    at("2042-03-04T12:00:00Z");
    const made = await newApp();
    await boards(made);
    await score(made);
    await limitRows(made.app.id, 10);
    const alarm = () => runInDurableObject(appObject(env, made.app), (_, { storage }) => storage.getAlarm());
    expect(await runDurableObjectAlarm(appObject(env, made.app))).toBe(true);
    const midnight = Date.parse("2042-03-05T00:00:00Z");
    expect(await alarm()).toBeGreaterThanOrEqual(midnight);
    await score(made); // Still full, so it sleeps on.
    expect(await alarm()).toBeGreaterThanOrEqual(midnight);
    await limitRows(made.app.id, 1e6);
    await score(made);
    expect((await alarm())! - Date.now()).toBeLessThanOrEqual(3_600_000);
  });

  it("a full test app does not close the file of its studio, and a full studio does", async () => {
    const { app, workspace } = await newApp();
    const test = (await createTestApp(env, actor(workspace), app)) as App;
    await uses(test.id, { requests: 18_000 });
    expect((await roomOfApp(test)).stops).toEqual([{ product: "requests", level: "copy", who: "all" }]);
    expect(await spentOf(env.DB, workspace)).toBe(false);
    await studioLimits(workspace, { requests: { n: 1000, per: "day" } });
    expect(await spentOf(env.DB, workspace)).toBe(true);
  });

  it("a report on its way does not close again what a higher number opened", async () => {
    const { app } = await newApp();
    await limitRows(app.id, 1000);
    await run("INSERT INTO usage_day VALUES (?, ?, 0, 0, 0, 0, '{}', 950, 0, 0, 0, 0)", app.id, dateOf());
    const batch = env.DB.batch.bind(env.DB);
    let reads = 0;
    vi.spyOn(env.DB, "batch").mockImplementation((async (all: D1PreparedStatement[]) => {
      const said = await batch(all);
      if (!reads++) await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ rows_written: { n: 100_000, per: "day" } }), app.id); // Between its read and its write.
      return said;
    }) as never);
    await judge(env.DB);
    expect(await roomOfApp(app)).toMatchObject({ rows: 90_000, stops: [] });
  });

  it("what an app tells late about yesterday counts in the month", async () => {
    at("2027-05-10T12:00:00Z");
    const made = await newApp();
    await copy({ plan: "paid" });
    await boards(made);
    await score(made);
    at("2027-05-11T00:00:10Z");
    await judge(env.DB);
    const before = async () => JSON.parse((await first<{ value: string }>("SELECT value FROM ops_setting WHERE name = 'guard'")).value).before.rows_written;
    expect(await before()).toBeUndefined();
    await appObject(env, made.app).tellAll();
    expect(await before()).toBeGreaterThan(5);
  });

  it("a large read is picked by its size and stands for fewer, and many small ones add up in D1", async () => {
    const made = await newApp();
    await boards(made);
    await score(made);
    const lucky = vi.spyOn(Store, "lucky").mockReturnValue(true);
    const today = () => inside(made, (store) => store.all<{ requests: number; rows_read: number }>("SELECT requests, rows_read FROM usage_day")[0]!);
    await counted(made, 2);
    const start = await today();
    for (let i = 0; i < 60; i++) await call(made, "GET", "/boards/b/top");
    await counted(made, 62);
    expect((await today()).requests - start.requests).toBe(60 * 50 + 60); // And one for each count of the key.
    await appObject(env, made.app).tellAll();
    expect(await env.DB.prepare("SELECT requests FROM usage_day WHERE app = ?").bind(made.app.id).first("requests")).toBe((await today()).requests);
    // The chance is one in as many as it stands for, so a day is right on average.
    for (const [rows, times] of [[100, 50], [4900, 20], [200_000, 1]] as const) {
      const look = async (dice: number) => {
        lucky.mockImplementation((times) => dice * times < 1);
        const before = await today();
        const read = await inside(made, (store) => {
          store.waive(); // What was read between two calls is not part of this one.
          const from = store.rowsRead;
          store.call();
          store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) SELECT max(i) FROM n", rows);
          return store.rowsRead - from;
        });
        const after = await today();
        return { read, requests: after.requests - before.requests, rows: after.rows_read - before.rows_read };
      };
      const picked = await look(0.99 / times);
      expect(picked.read).toBeGreaterThanOrEqual(rows);
      expect(picked.requests).toBe(times);
      expect(picked.rows).toBeGreaterThanOrEqual(times * picked.read);
      expect(picked.rows).toBeLessThan(times * picked.read + 100); // And what the count itself read.
      if (times > 1) expect(await look(1.01 / times)).toMatchObject({ requests: 0, rows: 0 });
    }
  });

  it("guests who say no again and again never stop the server, and each can still leave", async () => {
    const made = await newApp();
    await call(made, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "total", public: true }, { key: "g", title: "G", mode: "best", unchecked: true, most: 10, run_code: true, least_seconds: 5 }] });
    const guest = async (method: string, path: string, secret = "", body?: object) => {
      const res = await worker(`${SITE}/v1/public/${made.open}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const { secret } = (await guest("POST", "/players", "", {})).body;
    const { secret: other } = (await guest("POST", "/players", "", {})).body;
    vi.spyOn(Store, "lucky").mockReturnValue(true);
    vi.spyOn(env.LIMIT_PLAYER, "limit").mockResolvedValue({ success: true });
    await uses(made.app.id, { requests: 70_000 });
    const asked = () => inside(made, (store) => store.told(store.now()) && store.all<{ requests: number }>("SELECT requests FROM usage_day")[0]!.requests);
    const before = await asked();
    const said: number[] = [];
    for (let i = 0; i < 15; i++) said.push((await guest("PUT", "/player/segments", secret, { on: false })).status);
    expect(said).toEqual([...Array(10).fill(200), ...Array(5).fill(429)]);
    expect((await guest("PUT", "/player/segments", other, { on: false })).status).toBe(200);
    expect((await guest("DELETE", "/player", secret)).body).toEqual({ deleted: true });
    expect(await asked()).toBe(before);
    expect((await score(made)).status).toBe(200);
  });
});

describe("neurons", () => {
  it("are taken before the call and corrected after it, and two at once never pass the limit", async () => {
    const { app } = await newApp();
    await copy({ copy: { neurons: 1000 } }); // Of which 900 may go.
    const said = await Promise.all(Array.from({ length: 5 }, () => reserveNeurons(env.DB, app.id, 300)));
    expect(said.filter(Boolean)).toHaveLength(3);
    const used = () => env.DB.prepare("SELECT neurons FROM usage_day WHERE app = ?").bind(app.id).first("neurons");
    expect(await used()).toBe(900);
    expect(await reserveNeurons(env.DB, app.id, 1)).toBe(false);
    await settleNeurons(env.DB, app.id, said.find(Boolean) as { day: string; most: number }, 99.2);
    expect(await used()).toBe(700);
    expect(await reserveNeurons(env.DB, app.id, 200)).toEqual({ day: dateOf(), most: 200 });
    // A report of the app leaves them alone.
    const made = { app } as Made;
    await inside(made, (store) => store.change(store.now(), () => store.use("events")));
    expect(await used()).toBe(900);
  });

  it("stop at the lowest of the three levels, and an app that is gone or stopped gets none", async () => {
    const [{ app, workspace }, other] = [await newApp(), await newApp()];
    await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ neurons: { n: 100, per: "day" } }), app.id);
    expect([await reserveNeurons(env.DB, app.id, 91), await reserveNeurons(env.DB, app.id, 90)]).toEqual([false, expect.anything()]);
    await run("UPDATE app SET limits_json = NULL WHERE id = ?", app.id);
    await studioLimits(workspace, { neurons: { n: 200, per: "day" } });
    expect([await reserveNeurons(env.DB, app.id, 91), await reserveNeurons(env.DB, app.id, 90)]).toEqual([false, expect.anything()]);
    expect(await reserveNeurons(env.DB, other.app.id, 1000)).toBeTruthy();
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", other.app.id);
    expect([await reserveNeurons(env.DB, other.app.id, 1), await reserveNeurons(env.DB, "nobody", 1)]).toEqual([false, false]);
  });
});

describe("the routes", () => {
  const ann = new Person("ann@limits.test");
  const bob = new Person("bob@limits.test");
  const boss = new Person("owner@scoreroost.test", false);
  const open = api();
  const studioOf = async (who: Person) => (await open(who, "GET", "/api/apps")).body.workspaces.find(({ role }: { role: string }) => role === "owner").id as string;
  const make = async (who: Person, name: string) => (await open(who, "POST", "/api/apps", { name, workspace: await studioOf(who) })).body.id as string;
  beforeAll(async () => {
    for (const who of [ann, bob, boss]) await who.signIn();
  });

  it("let the owner of a studio set, read and give up its numbers, with a line for each change", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "Game")];
    for (const [path, what] of [[`/api/studios/${studio}/limits`, "studio"], [`/api/apps/${app}/limits`, "app"]] as const) {
      expect((await open(ann, "GET", path)).body).toMatchObject({ own: false, may: { manage: true }, lines: expect.arrayContaining([expect.objectContaining({ product: "rows_written", limit: null, full: null })]) });
      const said = await open(ann, "PUT", path, { limits: { rows_written: 5000 } });
      expect(said.body).toMatchObject({ own: true, lines: expect.arrayContaining([expect.objectContaining({ product: "rows_written", limit: 5000, per: "day" })]) });
      await open(ann, "PUT", path, { limits: { rows_written: 5000 } }); // The same again is no change.
      expect((await open(ann, "PUT", path, { limits: null })).body.own).toBe(false);
      const { results } = await env.DB.prepare("SELECT what FROM trail WHERE workspace = ? AND what LIKE ? ORDER BY id").bind(studio, `${what}.limits%`).all<{ what: string }>();
      expect(results.map((line) => line.what)).toEqual([`${what}.limits`, `${what}.limits_off`]);
      for (const bad of [{}, { limits: { rows_written: -1 } }, { limits: { rows_written: 1.5 } }, { limits: { mails: 5 } }, { limits: { gold: 5 } }, { limits: {}, plan: "paid" }]) expect((await open(ann, "PUT", path, bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("are saved 100 times a day by one person, also when the database has no writes left", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "Often")];
    await run("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) SELECT 'limits saved by ' || id, 'x', '98', ?, '', '' FROM user WHERE email = ?", new Date(Date.now() + DAY).toISOString(), ann.email);
    await copy({ copy: { d1_written: 0 } });
    const lines = () => first<{ n: number }>("SELECT count(*) AS n FROM trail WHERE workspace = ? AND what GLOB '*.limits'", studio);
    const before = (await lines()).n;
    const paths = [`/api/studios/${studio}/limits`, `/api/apps/${app}/limits`];
    for (const path of paths) expect((await open(ann, "PUT", path, { limits: { rows_written: 7001 } })).status).toBe(200);
    for (const path of paths) expect(await open(ann, "PUT", path, { limits: { rows_written: 7000 } })).toMatchObject({ status: 429, body: { error: "too_many_limit_saves" } });
    expect((await lines()).n).toBe(before + 2);
  });

  it("stand behind one count a minute for all writing calls of a person, which holds up no deletion, copy or no", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "Busy")];
    const limit = countingLimit("LIMIT_MCP", 2);
    const written = () => first<{ n: number }>("SELECT count(*) AS n FROM verification");
    expect((await open(ann, "PUT", `/api/studios/${studio}/limits`, { limits: null })).status).toBe(200);
    expect((await open(ann, "PATCH", `/api/people/${studio}`, { name: "Busy" })).status).toBe(200);
    const before = await written();
    for (const [method, path, body] of [["PUT", `/api/studios/${studio}/limits`, { limits: null }], ["PATCH", `/api/people/${studio}`, { name: "Busier" }], ["POST", "/api/apps", { name: "One more", workspace: studio }], ["POST", `/api/apps/${app}/setup`, { check: true }]] as const)
      expect(await open(ann, method, path, body), path).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect(await written()).toEqual(before);
    expect((await open(bob, "POST", "/api/studios", { name: "Bob's other" })).status).toBe(200); // Each person has their own.
    const player = { player: "p" };
    for (const [method, path, body] of [["GET", "/api/apps"], ["POST", `/api/apps/${app}/players/copy`, player], ["POST", `/api/apps/${app}/players/find`, player], ["POST", `/api/apps/${app}/players/delete`, player], ["POST", `/api/apps/${app}/players/restricted`, { ...player, on: true }], ["POST", "/api/account/sign-out-others"], ["DELETE", `/api/apps/${app}`, { name: "Busy" }]] as const) expect((await open(ann, method, path, body)).status, path).not.toBe(429);
    limit.mockRestore();
  });

  it("keep the time that a number was set for when another one is saved after a change of plan", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "Kept")];
    const at = (path: string) => open(ann, "GET", path).then(({ body }) => body.lines.find(({ product }: { product: string }) => product === "rows_written"));
    for (const path of [`/api/studios/${studio}/limits`, `/api/apps/${app}/limits`]) {
      await copy({ plan: "free" });
      await open(ann, "PUT", path, { limits: { rows_written: 5000 } });
      expect(await at(path)).toMatchObject({ limit: 5000, per: "day", used_month: expect.any(Number) });
      await copy({ plan: "paid" });
      await open(ann, "PUT", path, { limits: { rows_written: 5000, requests: 900 } });
      expect(await at(path)).toMatchObject({ limit: 5000, per: "day" });
      await open(ann, "PUT", path, { limits: null });
    }
    await copy({ plan: "free" });
  });

  it("show the desk the most of a studio in the time of the plan of today", async () => {
    const studio = await studioOf(ann);
    await copy({ plan: "free" });
    await open(boss, "PUT", `/api/ops/studios/${studio}/limits`, { apps: null, most: { rows_written: 8000, stored: 5e9 } });
    expect((await open(boss, "GET", `/api/ops/studios/${studio}`)).body).toMatchObject({ plan: "free", own: { most: { rows_written: 8000, stored: 5e9 } } });
    await copy({ plan: "paid" });
    expect((await open(boss, "GET", `/api/ops/studios/${studio}`)).body).toMatchObject({ plan: "paid", own: { most: { rows_written: 240_000, stored: 5e9 } } });
    await open(boss, "PUT", `/api/ops/studios/${studio}/limits`, { apps: null, most: {} });
    await copy({ plan: "free" });
  });

  it("refuse a number above the one of the level above, and say the highest that fits", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "High")];
    expect((await open(boss, "PUT", `/api/ops/studios/${studio}/limits`, { apps: null, most: { rows_written: 8000 } })).status).toBe(200);
    expect(await open(ann, "PUT", `/api/studios/${studio}/limits`, { limits: { rows_written: 8001 } })).toMatchObject({ status: 422, body: { error: "limit_too_high", product: "rows_written", most: 8000 } });
    expect((await open(ann, "PUT", `/api/studios/${studio}/limits`, { limits: { rows_written: 6000 } })).status).toBe(200);
    expect(await open(ann, "PUT", `/api/apps/${app}/limits`, { limits: { rows_written: 7000 } })).toMatchObject({ status: 422, body: { most: 6000 } });
    expect((await open(ann, "PUT", `/api/apps/${app}/limits`, { limits: { rows_written: 6000 } })).status).toBe(200);
  });

  it("are not there for another person, and a viewer only reads", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "Closed")];
    for (const path of [`/api/studios/${studio}/limits`, `/api/apps/${app}/limits`]) {
      const no = await open(bob, "GET", path);
      expect(no.status).toBe(404);
      expect(await open(bob, "PUT", path, { limits: { rows_written: 1 } })).toEqual(no);
    }
    await run("INSERT INTO member SELECT ?, id, 'viewer', 1 FROM user WHERE email = ?", studio, bob.email);
    for (const path of [`/api/studios/${studio}/limits`, `/api/apps/${app}/limits`]) {
      expect((await open(bob, "GET", path)).status).toBe(200);
      expect((await open(bob, "PUT", path, { limits: { rows_written: 1 } })).status).toBe(403);
    }
    await run("DELETE FROM member WHERE workspace = ? AND role = 'viewer'", studio);
    expect(await first("SELECT limits_json FROM app WHERE id = ?", app)).toEqual({ limits_json: null });
  });

  it("tell a studio nothing of the copy or of another studio, also when the copy is full", async () => {
    const [studio, app] = [await studioOf(ann), await make(ann, "Quiet")];
    const bobs = await make(bob, "Bob's secret game");
    await copy({ strangers: 61, copy: { rows_written: 76_543, requests: 65_432 } });
    await uses(bobs, { rows_written: 71_717, requests: 64_646 });
    await uses(app, { rows_written: 12 });
    const texts = [];
    for (const path of [`/api/studios/${studio}/limits`, `/api/apps/${app}/limits`, `/api/apps/${app}`, "/api/apps"]) texts.push(JSON.stringify((await open(ann, "GET", path)).body));
    expect(texts[0]).toContain('"full":{"who":"all","level":"copy"}');
    const agent = new Agent("Ann's agent");
    await agent.ask(ann);
    const said = [await agent.use("get_limits", {}), await agent.use("get_limits", { app }), await agent.use("get_status", { app })];
    expect(said[0]!.body).toMatchObject({ own: false, limits: expect.arrayContaining([expect.objectContaining({ product: "rows_written", used: 12, limit: null, full: { who: "all", level: "copy" } })]) });
    expect(said[2]!.body.error).toBe("over_budget");
    for (const text of [...texts, ...said.map(({ text }) => text)]) expect(text).not.toMatch(/76.?543|65.?432|71.?717|71.?729|64.?646|Bob|"61"|:61\b|strangers"?:\d|settings/);
    // Another studio's app is not there for an agent either.
    expect((await agent.use("get_limits", { app: bobs })).body.error).toBe("no_app");
    expect(await agent.use("get_limits", { app: "N".repeat(16) })).toEqual(await agent.use("get_limits", { app: bobs }));
    await run("DELETE FROM usage_day");
    await judge(env.DB);
  });

  it("count what one person reads, the list of apps apart, and never a deletion or a copy", async () => {
    const app = await make(ann, "Read often");
    const full = new Set<string>();
    for (const name of ["LIMIT_VISITOR", "LIMIT_PLAYER"] as const) vi.spyOn(env[name], "limit").mockImplementation(async ({ key }) => ({ success: !full.has(key.replace(/ \S+$/, "")) }));
    full.add("apps");
    expect(await open(ann, "GET", "/api/apps")).toMatchObject({ status: 429, body: { error: "slow_down" } });
    expect((await open(ann, "GET", `/api/apps/${app}`)).status).toBe(200);
    full.add("pages reads");
    expect(await open(ann, "GET", `/api/apps/${app}`)).toMatchObject({ status: 429, body: { error: "slow_down" } });
    for (const path of ["/api/me", "/api/account", "/api/account/copy"]) expect((await open(ann, "GET", path)).status, path).toBe(200);
    expect((await open(ann, "POST", `/api/apps/${app}/players/delete`, { player: "p" })).status).toBe(200);
    expect((await open(ann, "POST", `/api/apps/${app}/players/copy`, { player: "p" })).body.error).toBe("no_player");
  });

  it("list the other apps when one is deleted while the list is made, and hide no other fault", async () => {
    const [gone, stays] = [await make(ann, "Going"), await make(ann, "Staying")];
    const real = AppObject.prototype.status;
    let deleted = false;
    vi.spyOn(AppObject.prototype, "status").mockImplementation(async function (this: AppObject, ...given: Parameters<typeof real>) {
      if ((this as unknown as { ctx: DurableObjectState }).ctx.id.name !== gone) return real.apply(this, given);
      if (deleted) await run("UPDATE app SET status = 'deleting' WHERE id = ?", gone);
      throw new Error("no such table: usage_day");
    } as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await open(ann, "GET", "/api/apps")).status).toBe(500);
    deleted = true;
    const { status, body } = await open(ann, "GET", "/api/apps");
    const ids = body.apps.map(({ id }: { id: string }) => id);
    expect([status, ids.includes(gone), ids.includes(stays)]).toEqual([200, false, true]);
  });

  it("let names go while everything is full, and nothing else with them", async () => {
    const made = await newApp();
    const names = async () => (await call(made, "GET", "/setup")).body.names ?? null;
    const later = { "Idempotency-Key": "look" };
    expect((await call(made, "POST", "/setup", { names: true })).body.saved).toBe(true);
    expect(await names()).not.toBe(null);
    await limitRows(made.app.id, 1);
    for (const body of [{ names: true }, { names: false, feedback: true }, { names: false, check: true }]) expect((await call(made, "POST", "/setup", body, later)).body.error).toBe("over_budget");
    // Also without any call left.
    await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ requests: { n: 0, per: "day" }, rows_written: { n: 1, per: "day" } }), made.app.id);
    expect((await call(made, "POST", "/setup", { feedback: true })).body.error).toBe("over_budget");
    expect((await call(made, "POST", "/setup", { names: false })).body).toMatchObject({ saved: true });
    await run("UPDATE app SET limits_json = NULL WHERE id = ?", made.app.id);
    expect(await names()).toBe(null);

    // The same on our pages.
    const app = await make(ann, "Names on the page");
    const save = (body: object) => open(ann, "POST", `/api/apps/${app}/setup`, body);
    expect((await save({ names: true })).body.saved).toBe(true);
    await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ requests: { n: 0, per: "day" } }), app);
    expect((await save({ feedback: true })).body.error).toBe("over_budget");
    expect((await save({ names: false, check: false })).body.saved).toBe(true);
  });

  it("say it when a test app cannot get its setup today, and copy it with the next call", async () => {
    const app = await make(ann, "Busy day");
    expect((await open(ann, "POST", `/api/apps/${app}/boards`, { boards: [{ key: "b", title: "B", mode: "best" }] })).body.saved).toBe(true);
    // Strangers used up their part, and a test app counts as one.
    await copy({ copy: { rows_written: 1000 } });
    await uses(app, { rows_written: 800 });
    const agent = new Agent("Ann's agent");
    await agent.ask(ann);
    expect(await open(ann, "POST", `/api/apps/${app}/test`, { test: true })).toMatchObject({ status: 429, body: { error: "over_budget" } });
    expect((await agent.use("create_test_app", { app })).body.error).toBe("over_budget");
    await run("DELETE FROM usage_day");
    await judge(env.DB);
    const { id } = (await open(ann, "POST", `/api/apps/${app}/test`, { test: true })).body;
    expect((await open(ann, "GET", `/api/apps/${id}`)).body.boards).toMatchObject([{ key: "b" }]);
  });

  it("keep the page of a full app and its limits open, and refuse the others", async () => {
    const app = await make(ann, "Full");
    await run("UPDATE app SET limits_json = ? WHERE id = ?", JSON.stringify({ requests: { n: 0, per: "day" } }), app);
    expect((await open(ann, "GET", `/api/apps/${app}`)).body.full).toEqual({ product: "requests", level: "app" });
    expect(await open(ann, "GET", `/api/apps/${app}/events`)).toMatchObject({ status: 429, body: { error: "over_budget", level: "app" } });
    expect((await open(ann, "PUT", `/api/apps/${app}/limits`, { limits: null })).status).toBe(200);
    expect((await open(ann, "GET", `/api/apps/${app}/events`)).status).toBe(200);
  });

  it("are the owner's alone for the copy, with the old and the new in the audit", async () => {
    for (const method of ["GET", "PUT"]) expect((await open(ann, method, "/api/ops/limits", method === "PUT" ? { plan: "paid" } : undefined)).status).toBe(404);
    const { body } = await open(boss, "GET", "/api/ops/limits");
    expect(body).toMatchObject({ settings: { plan: "free", copy: {}, warn: [50, 75, 90], backups: 7 }, defaults: { strangers: 70, reads: 80, studio_share: 50, test_share: 20 }, mail: true });
    expect(body.lines[0]).toMatchObject({ product: "rows_written", limit: 100_000, usual: 100_000, dollars: 0 });
    // Which apps have fewer backups because the files are at their limit: worker/backup.ts writes it.
    expect(body.backups).toEqual({ fewer: [], none: [] });
    const { app } = await newApp();
    await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('fewer_backups', ?)", JSON.stringify({ fewer: { [app.id]: "2027-01-02", gone: "2027-01-01" }, none: [app.id] }));
    expect((await open(boss, "GET", "/api/ops/limits")).body.backups).toEqual({ fewer: [{ app: app.id, name: app.name, since: "2027-01-02" }], none: [{ app: app.id, name: app.name }] });
    await run("DELETE FROM ops_setting WHERE name = 'fewer_backups'");
    const said = await open(boss, "PUT", "/api/ops/limits", { plan: "paid", renews: 12, copy: { rows_written: 52e6, d1_read: null }, warn: [80, 40, 80] });
    expect(said.body).toMatchObject({ settings: { plan: "paid", renews: 12, warn: [40, 80], strangers: 70 } });
    expect(said.body.lines.find(({ product }: { product: string }) => product === "rows_written")).toMatchObject({ limit: 52e6, per: "month", dollars: 2 });
    expect(said.body.lines.find(({ product }: { product: string }) => product === "d1_read").limit).toBe(null);
    await open(boss, "PUT", "/api/ops/limits", said.body.settings); // No change, no line.
    expect(await env.DB.prepare("SELECT detail FROM ops_audit WHERE what = 'setting.limits'").all().then(({ results }) => results.length)).toBe(1);
    for (const bad of [{ plan: "gold" }, { renews: 32 }, { strangers: 95 }, { reads: 9 }, { reads: 95 }, { studio_share: 0 }, { warn: [101] }, { backups: 0 }, { backups: 31 }, { copy: { gold: 1 } }, { more: 1 }]) expect((await open(boss, "PUT", "/api/ops/limits", bad)).status, JSON.stringify(bad)).toBe(400);
    // The page of the settings shows neither the numbers nor the mark.
    expect(JSON.stringify((await open(boss, "GET", "/api/ops/settings")).body)).not.toMatch(/"limits"|"guard"/);
  });
});

it("says which limit passed a step, the fullest first, and nothing about one of 0", async () => {
  const { app, workspace } = await newApp();
  await uses(app.id, { rows_written: 76_000, requests: 50_000 });
  await studioLimits(workspace, { rows_written: { n: 80_000, per: "day" }, neurons: { n: 0, per: "day" } });
  expect((await near(env.DB)).map(({ level, product, percent, step }) => [level, product, percent, step])).toEqual([["studio", "rows_written", 95, 90], ["copy", "rows_written", 76, 75], ["copy", "requests", 50, 50]]);
  await copy({ warn: [] });
  expect(await near(env.DB)).toEqual([]);
  expect(await near(env.DB, Date.now() + DAY)).toEqual([]);
});

describe("the numbers in the docs", () => {
  it("say what each call writes, counted by the object itself", async () => {
    at("2026-12-23T12:00:00Z");
    await runInDurableObject(appObject(env, { id: "rows-in-the-docs", jurisdiction: "eu" }), ({ store }) => {
      let now = Date.now();
      const best = (key: string, more: object = {}) => ({ key, title: key, mode: "best" as const, ...more });
      expect(saveBoards(store, boardsSchema.parse({ boards: [best("all"), best("day", { period: "day" }), best("week", { period: "week" }), best("open", { unchecked: true, run_code: true, least_seconds: 1, most: 1000 })] }).boards, false, now)).toMatchObject({ saved: true });
      const rules = { streaks: [{ key: "days", title: "Days", on: "go" }], currencies: [{ key: "xp", title: "XP", earn: [{ on: "go", each: 10 }] }], goals: [{ key: "g", title: "G", steps: [{ on: "go", count: 50 }] }] };
      expect(saveSetup(store, setupSchema.parse(rules), now)).toMatchObject({ saved: true });
      const rows = <Said>(run: () => Said) => {
        now += 5000; // A run code needs a second between start and score.
        const before = store.today(now).rows_written;
        const said = run();
        return { said, rows: store.today(now).rows_written - before };
      };
      let keys = 0;
      const send = (player: string, boards: string[], score: number, go = false) => rows(() => countEvent(store, { player, key: `k${keys++}`, at: now, scores: boards.map((board) => ({ board, score })), actions: go ? [{ name: "go", amount: 1 }] : undefined }, room(1e9), now)).rows;
      for (const player of ["a", "b"]) expect([send(player, ["all"], 5), send(player, ["all"], 9), send(player, ["all"], 1)]).toEqual([ROWS.first, ROWS.best, ROWS.kept]);
      const three = ["all", "day", "week"];
      send("c", three, 5, true);
      expect(send("c", three, 9, true)).toBe(ROWS.three);

      const guest = rows(() => startGuest(store, room(1e9), now));
      const run = rows(() => guestRun(store, (guest.said as { player: string }).player, "open", room(1e9), now));
      const scored = rows(() => guestScores(store, (guest.said as { player: string }).player, { key: "g", scores: [{ board: "open", score: 7, run: (run.said as { run: string }).run }] }, room(1e9), now));
      expect(scored.said).toMatchObject({ scores: [{ result: "counted" }] });
      expect([guest.rows, run.rows, scored.rows]).toEqual([OF_GAMES.rows, ROWS.run, ROWS.best]);

      // Later each key of an event and each used run code goes, a row each. The log has 100 lines at most, and two rows are the day's.
      const gone = () => store.all<{ n: number }>("SELECT (SELECT count(*) FROM event_key) + (SELECT count(*) FROM event_log) + (SELECT count(*) FROM run) AS n")[0]!.n;
      const held = gone();
      now += 9 * DAY;
      vi.setSystemTime(now);
      const before = store.today(now).rows_written;
      while (clean(store, now));
      expect([gone(), store.today(now).rows_written - before]).toEqual([0, held * ROWS.later + 2]);
    });
  });

  it("work out a day of each plan from the limits, and stop where the guard does", async () => {
    for (const plan of ["free", "paid"] as const) {
      const even = (product: "rows_written" | "requests") => usualOf(product, plan) / (PRODUCTS[product].per[plan] === "month" ? 30 : 1);
      const [rows, calls] = [(even("rows_written") * FULL) / 100, (even("requests") * FULL) / 100];
      expect(allows(plan)).toMatchObject({
        best: Math.floor(Math.min(rows / (ROWS.best + ROWS.later), calls)),
        three: Math.floor(Math.min(rows / (ROWS.three + ROWS.later), calls)),
      });
    }
    // The shares are those of a real copy, on the first day of a month of 30 days.
    at("2027-04-01T12:00:00Z");
    const { app } = await newApp();
    for (const plan of ["free", "paid"] as const) {
      await copy({ plan });
      const { rows, strangers } = await roomOfApp(app);
      const busiest = plan === "paid" ? 3 : 1;
      expect(allows(plan).best).toBe(Math.floor(rows / busiest / (ROWS.best + ROWS.later)));
      expect(allows(plan).guests).toBeLessThanOrEqual(Math.floor((strangers * OF_GAMES.players) / 100 / OF_GAMES.rows));
      expect(allows(plan).rounds).toBeLessThanOrEqual(Math.floor((strangers * OF_GAMES.scores) / 100 / (ROWS.run + ROWS.best)));
    }
    expect(allows("free")).toEqual({ best: 11_250, three: 4500, guests: 1750, rounds: 2800, calls: 70_000 });
    expect(allows("paid")).toEqual({ best: 187_500, three: 75_000, guests: 29_166, rounds: 46_666, calls: 466_666 });
  });

  it("start with what Cloudflare gives, but for calls on the paid plan, and the page says what that can cost", () => {
    const above = (["free", "paid"] as const).flatMap((plan) => ALL.filter((product) => usualOf(product, plan) !== PRODUCTS[product][plan]).map((product) => [plan, product, usualOf(product, plan)]));
    expect(above).toEqual([["paid", "requests", 20e6]]);
    expect([dollars("requests", "paid", 20e6), dollars("worker_requests", "paid", 20e6)]).toEqual([2.85, 3]);
    const page = renderToStaticMarkup(cost.body);
    for (const said of ["allows 20,000,000 requests a month", "bills $2.85 for those requests", "which can add $3.00", "set that limit to 1,000,000"]) expect(page).toContain(said);
  });

  it("are on the pages and in the guide", () => {
    const page = renderToStaticMarkup(cost.body);
    for (const plan of ["free", "paid"] as const) for (const n of Object.values(allows(plan))) expect(page).toContain(`<td>${n.toLocaleString("en-US")}</td>`);
    expect(page).toContain(`<td>${ROWS.three}</td>`);
    expect(page).toContain("You can raise every limit.");
    expect(page).not.toMatch(/unlimited|faster than|—/i);
    const send = renderToStaticMarkup(guides.find(({ path }) => path === "/docs/results")!.body);
    const most = eventBatch.shape.events;
    expect(send).toContain('id="peak"');
    expect(send).toContain("A batch of 50 events is one request");
    expect(most.safeParse(Array(51).fill(null)).success).toBe(false);
    const said = guide("events", "https://scores.example.com");
    expect(said).toContain("At a peak");
    expect(said).toContain(`writes ${ROWS.kept} rows when it isn't a new best, ${ROWS.best} when it is and ${ROWS.first} for a new player`);
  });
});
