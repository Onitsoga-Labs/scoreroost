import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { countEvent } from "../worker/app-object/score";
import { goalCounts, goalStats } from "../worker/app-object/goal-stats";
import { rulesOf } from "../worker/app-object/setup";
import { fold } from "../worker/app-object/stats";
import { MOST_ACTIONS, Store } from "../worker/app-object/store";
import { type Actor, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import type { Stats } from "../worker/contract";
import { copyUsage } from "../worker/usage";
import { Person, countingLimit, liveApp, madeStudio, worker } from "./agent";
import { limitRows, room } from "./room";

/* The numbers for the developer. */

const GAME = "https://game.example";
/** A Wednesday, far ahead, or the real alarm would run in the middle of a test. */
const NOON = Date.parse("2041-05-15T12:00:00Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterAll(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());
const at = (time: number | string) => vi.setSystemTime(typeof time === "string" ? Date.parse(time) : time);

async function newApp(workspace: string) {
  at(NOON);
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  await madeStudio(workspace);
  return { ...(await liveApp(actor, { origins: [GAME] })), actor };
}
type Made = Awaited<ReturnType<typeof newApp>>;

const server = (made: Made, method: string, path: string, body?: unknown, headers: object = {}) =>
  worker(`${env.AUTH_ORIGIN}/v1${path}`, { method, headers: { Authorization: `Bearer ${made.secret}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
let keys = 0;
/** A player does something now. */
const plays = async (made: Made, player: string) => {
  const res = await server(made, "POST", "/events", { player, occurred_at: new Date().toISOString(), actions: [{ name: "go" }] }, { "Idempotency-Key": `k-${++keys}` });
  expect(res.status).toBe(200);
};
const opens = (made: Made, { query = "?platform=web", country, headers = {}, key = made.key }: { query?: string; country?: string; headers?: Record<string, string>; key?: string } = {}) =>
  worker(`${env.AUTH_ORIGIN}/v1/public/${key}/opens${query}`, { method: "POST", headers: { Origin: GAME, "CF-Connecting-IP": "203.0.113.77", "User-Agent": "Secret Browser", ...headers }, cf: country ? { country } : undefined } as RequestInit);
const read = async (made: Made, days = 30) => (await (await server(made, "GET", `/stats?days=${days}`)).json()) as Stats;
const inside = <T>({ app }: Pick<Made, "app">, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store) as any) as Promise<T>;
const table = (made: Pick<Made, "app">) => inside(made, (store) => store.all<{ day: string; country: string; platform: string; count: number }>("SELECT * FROM open_day ORDER BY day, country, platform"));
const last = ({ days }: Stats) => days.at(-1)!;

describe("players", () => {
  it("are new on the day of their first event, and once in each week and month", async () => {
    const made = await newApp("players");
    at("2041-04-29T10:00:00Z"); // The Monday of a week with two months.
    await plays(made, "a");
    at("2041-05-01T10:00:00Z");
    await plays(made, "a");
    await plays(made, "a");
    await plays(made, "b");
    const wednesday = await read(made);
    expect(last(wednesday)).toEqual({ day: "2041-05-01", active: 2, new: 1, returning: 1, opens: null, visitors: null });
    expect(wednesday.active).toMatchObject({ today: 2, yesterday: 0, week: 2, month: 2, month_before: 0 }); // April had `a` on the 29th, after the first of the month.
    at("2041-05-06T10:00:00Z"); // The next Monday.
    await plays(made, "a");
    const monday = await read(made, 7);
    expect(last(monday)).toMatchObject({ active: 1, new: 0, returning: 1 });
    expect(monday.active).toMatchObject({ week: 1, week_before: 1, month: 2 }); // On the Monday before there was one.
    expect(monday.span).toEqual({ new: 1, returning: 2, opens: null });
    expect(monday.before).toEqual({ new: 1, returning: 0, opens: null });
    expect(monday.days).toHaveLength(7);
    expect(monday.days[0]!.day).toBe("2041-04-30");
  });

  it("turn over at midnight UTC", async () => {
    const made = await newApp("midnight");
    at("2041-05-15T23:59:59Z");
    await plays(made, "a");
    await opens(made, { country: "PT" });
    at("2041-05-16T00:00:01Z");
    await plays(made, "a");
    await opens(made, { country: "PT" });
    expect((await read(made, 2)).days).toEqual([
      { day: "2041-05-15", active: 1, new: 1, returning: 0, opens: 1, visitors: null },
      { day: "2041-05-16", active: 1, new: 0, returning: 1, opens: 1, visitors: null },
    ]);
  });

  it("are not new when they were imported or merged, and count in the week and the month", async () => {
    const made = await newApp("imported");
    await server(made, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }] });
    at("2041-05-02T10:00:00Z"); // A Thursday. The month before ended in this week.
    const loaded = await server(made, "POST", "/import", { board: "b", entries: [{ player: "old", occurred_at: "2040-01-01T00:00:00Z", score: 1 }] });
    expect(loaded.status).toBe(200);
    expect(last(await read(made))).toMatchObject({ active: 0, new: 0 });
    await plays(made, "old");
    expect(await read(made)).toMatchObject({ active: { today: 1, week: 1, month: 1 }, span: { new: 0, returning: 1 } });
    // A guest becomes a player: one new player, and not two.
    await server(made, "POST", "/events", { player: "guest", guest: true, occurred_at: new Date().toISOString(), actions: [{ name: "go" }] }, { "Idempotency-Key": "g" });
    expect((await server(made, "POST", "/players/person/merge", { guest: "guest" }, { "Idempotency-Key": "m" })).status).toBe(200);
    await plays(made, "person");
    expect(await read(made)).toMatchObject({ active: { today: 2, week: 2, month: 2 }, span: { new: 1, returning: 1 } });
  });

  it("stay in the counts when they are deleted, and the counts name nobody", async () => {
    const made = await newApp("deleted");
    await plays(made, "leaves");
    expect((await server(made, "DELETE", `/players/leaves?occurred_at=${new Date().toISOString()}`)).status).toBe(200);
    const said = await read(made);
    expect(last(said)).toMatchObject({ active: 1, new: 1 });
    expect(said.weeks[0]).toMatchObject({ joined: 0 });
    expect(JSON.stringify(said)).not.toContain("leaves");
  });

  it("have no number for a day that was not counted, and never a 0", async () => {
    const made = await newApp("before");
    await inside(made, (store) => {
      store.all("INSERT INTO usage_day (day, events, players, month_players) VALUES ('2041-05-13', 5, 3, 3), ('2041-05-12', 5, 0, 0)");
    });
    await plays(made, "a");
    const said = await read(made, 4);
    expect(said.days.map((day) => [day.active, day.new, day.returning])).toEqual([[0, 0, 0], [3, null, null], [0, 0, 0], [1, 1, 0]]);
    expect(said).toMatchObject({ new_from: "2041-05-14", span: { new: 1, returning: 0 }, active: { week: null, month: 4 } });
    // Its line is there without a number, so the number stays unknown.
    await inside(made, (store) => void store.all("UPDATE usage_day SET new_players = NULL, week_players = NULL WHERE day = '2041-05-15'"));
    await plays(made, "b");
    expect(last(await read(made, 4))).toMatchObject({ active: 2, new: null, returning: null });
    expect((await read(made, 4)).span).toMatchObject({ new: null, returning: null });
  });
});

describe("opens", () => {
  it("keep the day, the country, the platform and a count, and nothing else", async () => {
    const made = await newApp("opens");
    const answers = [await opens(made, { country: "PT" }), await opens(made, { country: "PT" }), await opens(made, { country: "T1", query: "" }), await opens(made, { country: "XX", query: "?platform=ios" }), await opens(made)];
    for (const res of answers) {
      expect([res.status, await res.text()]).toEqual([204, ""]);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(GAME);
      expect(res.headers.get("Set-Cookie")).toBe(null);
    }
    expect(await table(made)).toEqual([
      { day: "2041-05-15", country: "PT", platform: "web", count: 2 },
      { day: "2041-05-15", country: "unknown", platform: "ios", count: 1 },
      { day: "2041-05-15", country: "unknown", platform: "other", count: 1 },
      { day: "2041-05-15", country: "unknown", platform: "web", count: 1 },
    ]);
  });

  it("come from a server with the country that it names", async () => {
    const made = await newApp("server-opens");
    for (const body of [{ platform: "switch", country: "BR" }, {}, { country: "T1" }]) expect((await server(made, "POST", "/opens", body)).status).toBe(204);
    expect((await table(made)).map(({ country, platform, count }) => [country, platform, count])).toEqual([["BR", "switch", 1], ["unknown", "other", 2]]);
    for (const body of [{ country: "br" }, { country: "Brazil" }, { platform: "fridge" }, { player: "a" }, "x"]) expect((await server(made, "POST", "/opens", body)).status).toBe(400);
    expect((await server({ ...made, secret: made.secret.replace(/.$/, "") }, "POST", "/opens", {})).status).toBe(401);
  });

  it("need the right key and an allowed website", async () => {
    const made = await newApp("doors");
    const wrong = await opens(made, { key: `sr_pk_${"A".repeat(32)}` });
    expect([wrong.status, ((await wrong.json()) as any).error]).toEqual([401, "bad_public_key"]);
    const foreign = await opens(made, { headers: { Origin: "https://other.example" } });
    expect([foreign.status, ((await foreign.json()) as any).error]).toEqual([403, "origin_not_allowed"]);
    expect((await opens(made, { query: "?platform=fridge" })).status).toBe(400);
    expect((await opens(made, { query: "?platform=web&country=PT" })).status).toBe(400);
    // A public key reads no numbers, and another app's key reads its own.
    expect((await worker(`${env.AUTH_ORIGIN}/v1/stats`, { headers: { Authorization: `Bearer ${made.key}` } })).status).toBe(401);
    await opens(made);
    expect((await read(await newApp("neighbour"))).opens_from).toBe(null);
    expect(await table(made)).toHaveLength(1);
  });

  it("over a limit of a visitor or the app get the same answer, and are not counted", async () => {
    const made = await newApp("flood");
    const limit = countingLimit("LIMIT_OPEN", 2);
    for (let i = 0; i < 5; i++) expect((await opens(made, { country: "PT" })).status).toBe(204);
    expect((await table(made))[0]!.count).toBe(2);
    expect((await opens(made, { country: "PT", headers: { "CF-Connecting-IP": "203.0.113.78" } })).status).toBe(204);
    expect((await table(made))[0]!.count).toBe(3);
    // Names of their own, so that opens use up nothing of what new players of a game have.
    expect(limit.mock.calls.every(([{ key }]) => key.startsWith(`open ${made.app.id} `))).toBe(true);
    vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
    expect((await opens(made, { country: "PT", headers: { "CF-Connecting-IP": "203.0.113.79" } })).status).toBe(204);
    expect((await table(made))[0]!.count).toBe(3);
  });

  it("have a part of the day of their own, and take nothing from the scores", async () => {
    const made = await newApp("share");
    await limitRows(made.app.id, 1334); // Strangers may write 933 of them, and all together 1,200.
    at("2041-05-15T23:30:00Z"); // The whole part is open: 46 rows, 5% of those of strangers.
    for (let i = 0; i < 50; i++) expect((await server(made, "POST", "/opens", { country: "PT" })).status).toBe(204);
    expect((await table(made))[0]!.count).toBe(46);
    const used = () => inside(made, (store) => store.today(store.now()));
    expect(await used()).toMatchObject({ events: 0, rows_written: 47 }); // And one for the alarm.
    for (let i = 0; i < 40; i++) await plays(made, `p${i % 3}`);
    expect((await used()).events).toBe(40);
    await inside(made, (store) => void store.all("UPDATE usage_day SET rows_written = 1200 WHERE day = '2041-05-15'"));
    expect((await server(made, "POST", "/events", { player: "p", occurred_at: new Date().toISOString(), actions: [{ name: "go" }] }, { "Idempotency-Key": "over" })).status).toBe(429);
    // The next day starts again, with a quarter of the part.
    at("2041-05-16T00:10:00Z");
    for (let i = 0; i < 4; i++) await server(made, "POST", "/opens", { country: "PT" });
    expect((await table(made))[1]).toMatchObject({ day: "2041-05-16", count: 4 });
    for (let i = 0; i < 12; i++) await server(made, "POST", "/opens", { country: "PT" });
    expect((await table(made))[1]).toMatchObject({ day: "2041-05-16", count: 11 });
  });

  it("cost one written row, which the desk sees and the app's own count does not", async () => {
    const made = await newApp("cost");
    for (let i = 0; i < 3; i++) await opens(made);
    const billed = await runInDurableObject(appObject(env, made.app), ({ store }, { storage }) => {
      const before = storage.sql.exec("INSERT INTO open_day VALUES ('2041-05-15', 'unknown', 'web', 1) ON CONFLICT DO UPDATE SET count = count + 1");
      before.toArray();
      return [before.rowsWritten, store.all("SELECT * FROM usage_day").length];
    });
    expect(billed).toEqual([1, 0]);
    const inD1 = () => env.DB.prepare("SELECT day, events, players, rows_written FROM usage_day WHERE app = ?").bind(made.app.id).all().then(({ results }) => results);
    await runInDurableObject(appObject(env, made.app), ({ store }) => copyUsage(env.DB, made.app.id, store));
    expect(await inD1()).toEqual([{ day: "2041-05-15", events: 0, players: 0, rows_written: 4 }]);
    await plays(made, "a");
    const [{ rows }] = await inside(made, (store) => store.all<{ rows: number }>("SELECT rows_written AS rows FROM usage_day")) as [{ rows: number }];
    await runInDurableObject(appObject(env, made.app), ({ store }) => copyUsage(env.DB, made.app.id, store));
    expect(await inD1()).toEqual([{ day: "2041-05-15", events: 1, players: 1, rows_written: rows + 4 }]);
  });

  it("leave no address, browser or player in a table or a log line", async () => {
    const lines: unknown[] = [];
    for (const name of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, name).mockImplementation((...said) => void lines.push(...said));
    const made = await newApp("quiet");
    await opens(made, { country: "PT", headers: { "CF-Connecting-IP": "2001:db8:77:88::1", "User-Agent": "Secret Browser", Referer: "https://game.example/secret-page" } });
    await server(made, "POST", "/opens", { player: "secret-player" });
    await runDurableObjectAlarm(appObject(env, made.app));
    const all = await inside(made, (store) => {
      const tables = store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'");
      return JSON.stringify(tables.map(({ name }) => [name, store.all(`SELECT * FROM ${name}`)]));
    });
    expect(all).toContain('"country":"PT"');
    const { results } = await env.DB.prepare("SELECT * FROM usage_day WHERE app = ?").bind(made.app.id).all();
    for (const text of [all, JSON.stringify(lines), JSON.stringify(results)]) expect(text).not.toMatch(/203\.0\.113|2001:db8|Secret Browser|secret-page|secret-player/);
  });
});

describe("the answer", () => {
  it("folds small countries, and never one alone", () => {
    const of = (counts: Record<string, number>) => {
      const all = Object.entries(counts).map(([country, opens]) => ({ country, opens }));
      const { countries, other_countries } = fold(all);
      expect(countries.reduce((n, { opens }) => n + opens, other_countries)).toBe(all.reduce((n, { opens }) => n + opens, 0));
      return [countries.map(({ country }) => country).join(), other_countries];
    };
    expect(of({ PT: 9, US: 5 })).toEqual(["PT,US", 0]);
    expect(of({ US: 6, PT: 9, FR: 4, DE: 1 })).toEqual(["PT,US", 5]);
    expect(of({ PT: 9, US: 6, FR: 4 })).toEqual(["PT", 10]); // The total less the others would tell the 4.
    expect(of({ PT: 9, FR: 4 })).toEqual(["", 13]);
    expect(of({ FR: 4 })).toEqual(["", 4]);
    expect(of({})).toEqual(["", 0]);
  });

  it("has opens, countries and platforms of the span only, and what came before", async () => {
    const made = await newApp("span");
    await inside(made, (store) => {
      store.all("INSERT INTO open_day VALUES ('2041-05-15', 'PT', 'web', 6), ('2041-05-15', 'US', 'ios', 7), ('2041-05-14', 'FR', 'web', 3), ('2041-05-14', 'DE', 'web', 1), ('2041-05-12', 'JP', 'web', 50), ('2041-05-01', 'JP', 'web', 1)");
    });
    const said = await read(made, 2);
    expect(said).toMatchObject({
      span: { opens: 17 },
      before: { opens: 50 },
      opens_from: "2041-05-01",
      countries: [{ country: "US", opens: 7 }, { country: "PT", opens: 6 }],
      other_countries: 4,
      platforms: [{ platform: "web", opens: 10 }, { platform: "ios", opens: 7 }],
    });
    expect(said.days.map(({ opens }) => opens)).toEqual([4, 13]);
    expect((await read(made, 30)).before.opens).toBe(null); // Nothing was counted in a part of it.
    expect((await read(made, 30)).days[0]!.opens).toBe(null);
    expect(said.weeks).toHaveLength(8);
    // As far back as we keep a day, and no further.
    expect((await read(made, 380)).before.new).toBe(0);
    expect((await read(made, 400)).before.new).toBe(null);
    for (const days of ["0", "401", "x", "1.5"]) expect((await server(made, "GET", `/stats?days=${days}`)).status).toBe(400);
    expect((await server(made, "GET", "/stats?player=a")).status).toBe(400);
  });

  it("is on the page for a member of the studio only", async () => {
    at(Date.now());
    const [ann, bob] = [new Person("ann@stats.test"), new Person("bob@stats.test")];
    for (const person of [ann, bob]) await person.signIn();
    const studio = ((await (await ann.open("/api/apps")).json()) as any).workspaces[0].id as string;
    const { id } = (await (await ann.post("/api/apps", { name: "Mine", workspace: studio })).json()) as { id: string };
    expect(((await (await ann.open(`/api/apps/${id}/stats?days=7`)).json()) as Stats).days).toHaveLength(7);
    expect((await bob.open(`/api/apps/${id}/stats?days=7`)).status).toBe(404);
  });
});

describe("the counts", () => {
  it("go after 25 months, stay when a test app starts again, and come back with a copy", async () => {
    const made = await newApp("keeps");
    await plays(made, "a");
    await inside(made, (store) => {
      store.all("INSERT INTO open_day VALUES ('2039-04-01', 'PT', 'web', 3), ('2041-05-14', 'PT', 'web', 3)");
    });
    await runDurableObjectAlarm(appObject(env, made.app));
    expect((await table(made)).map(({ day }) => day)).toEqual(["2041-05-14"]);

    await backUp(env, Date.now());
    await opens(made, { country: "PT" });
    await inside(made, (store) => void store.all("UPDATE open_day SET count = 9 WHERE day = '2041-05-14'"));
    const before = await read(made);
    await restoreApp(env, made.app, "2041-05-15");
    expect(await table(made)).toMatchObject([{ day: "2041-05-14", count: 9 }, { day: "2041-05-15", count: 1 }]);
    expect((await read(made)).days).toEqual(before.days);

    const test = await createTestApp(env, made.actor, made.app);
    if (!test || typeof test === "string" || "refused" in test) throw new Error("no test app");
    await appObject(env, test).countOpen({ platform: "web", country: "PT" }, room(1000));
    await appObject(env, test).resetClock(room(1e9));
    expect(await table({ app: test })).toHaveLength(1);
  });

  it("have no number for a day that only D1 knows, after a restore into an empty app", async () => {
    const made = await newApp("only-d1");
    at("2041-05-14T12:00:00Z");
    await plays(made, "a");
    await backUp(env, Date.now());
    at(NOON);
    await plays(made, "b");
    await inside(made, (store) => copyUsage(env.DB, made.app.id, store));
    await appObject(env, made.app).wipe();
    await restoreApp(env, made.app, "2041-05-14");
    const said = await read(made, 2);
    expect(said.days.map(({ active, new: fresh }) => [active, fresh])).toEqual([[1, 1], [1, null]]);
    expect(said).toMatchObject({ span: { new: null, returning: null }, actions: [{ action: "go", by_day: [1, null] }], actions_from: "2041-05-16", new_from: "2041-05-16" });
  });
});

const sends = (made: Made, player: string, actions: { name: string; amount?: number }[], key = `k-${++keys}`, time = new Date().toISOString()) =>
  server(made, "POST", "/events", { player, occurred_at: time, actions }, { "Idempotency-Key": key });
const setup = async (made: Made, body: object) => expect((await server(made, "POST", "/setup", body)).status).toBe(200);
const later = (hours: number) => at(Date.now() + hours * 3_600_000);

describe("what players do", () => {
  it("counts each action that counted once, also when nothing listens, and on the day it came in", async () => {
    const made = await newApp("does");
    await sends(made, "a", [{ name: "shop_opened" }, { name: "coin", amount: 50 }, { name: "coin", amount: 5 }], "same");
    await sends(made, "a", [{ name: "shop_opened" }, { name: "coin", amount: 50 }, { name: "coin", amount: 5 }], "same"); // Sent again.
    expect((await sends(made, "a", [{ name: "late" }], undefined, "2041-01-01T00:00:00Z")).status).toBe(422); // Refused.
    later(24);
    await sends(made, "b", [{ name: "shop_opened" }], undefined, "2041-05-15T12:00:00Z"); // From the day before.
    // Names that a plain object has already.
    await sends(made, "b", [{ name: "constructor" }, { name: "__proto__" }]);
    const said = await read(made, 3);
    expect(said.actions).toEqual([
      { action: "coin", times: 2, amount: 55, by_day: [0, 2, 0] },
      { action: "shop_opened", times: 2, amount: 2, by_day: [0, 1, 1] },
      { action: "__proto__", times: 1, amount: 1, by_day: [0, 0, 1] },
      { action: "constructor", times: 1, amount: 1, by_day: [0, 0, 1] },
    ]);
    expect(said).toMatchObject({ other_actions: 0, actions_from: null });
    expect((await read(made, 1)).actions.map(({ action }) => action)).toEqual(["__proto__", "constructor", "shop_opened"]);
  });

  it("costs no row, and leaves out what a rule did and what another app sent", async () => {
    const made = await newApp("free");
    await setup(made, { rules: [{ key: "more", title: "More", on: "win", do: [{ act: "bonus", amount: 1 }] }] });
    await sends(made, "a", [{ name: "win" }]);
    await inside(made, (store) => void countEvent(store, { player: "a", key: "x", at: store.now(), actions: [{ name: "away", amount: 1 }], from: "other" }, room(1000), store.now()));
    expect((await read(made)).actions.map(({ action }) => action)).toEqual(["win"]);
    const cost = async (actions: { name: string }[]) => {
      const rows = () => inside(made, (store) => store.today(store.now()).rows_written);
      const before = await rows();
      await sends(made, "a", actions);
      return (await rows()) - before;
    };
    await cost([{ name: "nothing" }]);
    expect(await cost([{ name: "one" }, { name: "two" }, { name: "three" }])).toBe(await cost([{ name: "one" }]));
  });

  it("keeps so many names apart, and adds up the rest", async () => {
    const made = await newApp("many");
    for (let i = 0; i < MOST_ACTIONS + 10; i += 10) await sends(made, "a", Array.from({ length: 10 }, (_, n) => ({ name: `level_${i + n}` })));
    await sends(made, "a", [{ name: "level_0" }, { name: "new_one" }]);
    const said = await read(made, 1);
    expect(said.actions).toHaveLength(30);
    expect(said.actions[0]).toMatchObject({ action: "level_0", times: 2 });
    expect(said.actions.reduce((n, { times }) => n + times, said.other_actions)).toBe(MOST_ACTIONS + 12);
    const [{ names }] = await inside(made, (store) => store.all<{ names: number }>("SELECT json_array_length(actions_json) AS names FROM usage_day")) as [{ names: number }];
    expect(names).toBe(MOST_ACTIONS + 1);
  });

  it("says null for a day that was not counted, comes back with a copy, and stays in a test app that starts again", async () => {
    const made = await newApp("back");
    await inside(made, (store) => void store.all("INSERT INTO usage_day (day, events, players) VALUES ('2041-05-14', 5, 3)"));
    await sends(made, "a", [{ name: "go" }]);
    const said = await read(made, 3);
    expect(said).toMatchObject({ actions_from: "2041-05-15", actions: [{ action: "go", times: 1, by_day: [0, null, 1] }] });
    await backUp(env, Date.now());
    await inside(made, (store) => void store.all("UPDATE usage_day SET actions_json = NULL"));
    await restoreApp(env, made.app, "2041-05-15");
    expect((await read(made, 3)).actions).toEqual(said.actions);
    // A copy that is older than the day takes nothing away.
    await sends(made, "a", [{ name: "go" }]);
    await restoreApp(env, made.app, "2041-05-15");
    expect((await read(made, 3)).actions[0]!.times).toBe(2);
    // A day that began without the count stays without: a part of it would look like all of it.
    await inside(made, (store) => void store.all("UPDATE usage_day SET actions_json = NULL WHERE day = '2041-05-15'"));
    await sends(made, "a", [{ name: "go" }]);
    expect(await read(made, 3)).toMatchObject({ actions: [], actions_from: "2041-05-16" });
  });
});

describe("where players stop", () => {
  const goal = (key: string, more: object) => ({ key, title: key, ...more });
  const line = async (made: Made, key: string) => (await read(made)).goals.find((one) => one.goal === key);

  it("counts who started, finished and left, with each step and level", async () => {
    const made = await newApp("stops");
    const steps = [{ on: "a", count: 2 }, { on: "b", count: 1 }];
    await setup(made, {
      teams: {},
      goals: [
        goal("quest", { steps }),
        goal("daily", { steps, resets: "day" }),
        goal("levels", { steps: [{ on: "a", count: 5 }], levels: [1, 2, 5] }),
        goal("all", { steps: [{ on: "a", count: 100 }], for: "everyone" }),
        goal("team", { steps: [{ on: "a", count: 100 }], for: "team" }),
        goal("off", { steps: [{ on: "a", count: 1 }], off: true }),
        goal("never", { steps: [{ on: "z", count: 1 }] }),
      ],
    });
    await sends(made, "done", [{ name: "a", amount: 2 }, { name: "b" }]);
    await sends(made, "half", [{ name: "a", amount: 2 }]);
    await sends(made, "stays", [{ name: "b" }]);
    await sends(made, "looks", [{ name: "other" }]);
    expect((await read(made)).goals).toEqual([
      { goal: "quest", title: "quest", started: 3, finished: 1, stopped: 0, steps: [{ on: "a", count: 2, players: 2 }, { on: "b", count: 1, players: 2 }] },
      { goal: "daily", title: "daily", started: 3, finished: 1, stopped: 0, steps: null },
      { goal: "levels", title: "levels", started: 2, finished: 0, stopped: 0, steps: [{ on: "a", count: 1, players: 2 }, { on: "a", count: 2, players: 2 }, { on: "a", count: 5, players: 0 }] },
      { goal: "never", title: "never", started: 0, finished: 0, stopped: 0, steps: [{ on: "z", count: 1, players: 0 }] },
    ]);

    // 14 whole days without an event are not yet more than 14.
    later(14 * 24);
    expect(await line(made, "quest")).toMatchObject({ stopped: 0 });
    later(24);
    await sends(made, "stays", [{ name: "a" }]);
    // The one who finished has not stopped, and the one who still plays has not either.
    expect(await line(made, "quest")).toMatchObject({ started: 3, finished: 1, stopped: 1 });
    // A daily goal that was finished once stays finished, though its counts have started again.
    expect(await line(made, "daily")).toMatchObject({ finished: 1, stopped: 1 });
    expect(await line(made, "levels")).toMatchObject({ started: 3, stopped: 2 });

    // Deleted players leave, and a goal that is new shows at once. The counts are kept for an hour.
    expect((await server(made, "DELETE", `/players/half?occurred_at=${new Date().toISOString()}`)).status).toBeLessThan(300);
    await setup(made, { goals: [goal("fresh", { steps: [{ on: "z", count: 1 }] })] });
    expect(await line(made, "quest")).toMatchObject({ started: 3 });
    expect(await line(made, "fresh")).toMatchObject({ started: 0 });
    later(1);
    expect(await line(made, "quest")).toMatchObject({ started: 2, stopped: 0, steps: [{ players: 1 }, { players: 2 }] });
  });

  it("counts a large game in pieces, and takes events in between", async () => {
    const made = await newApp("large");
    await setup(made, { goals: [goal("quest", { steps: [{ on: "a", count: 2 }, { on: "b", count: 1 }] }), goal("levels", { steps: [{ on: "a", count: 5 }], levels: [1, 5] })] });
    const { body, sums } = await runInDurableObject(appObject(env, made.app), async (app) => {
      const { store } = app;
      const [quest, levels] = rulesOf(store).goals.map(({ id }) => id);
      const n = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12000)";
      store.all(`${n} INSERT INTO player (number, external_id, handle, created, last_day) SELECT i, 'p' || i, 'h' || i, 0, iif(i % 4, '2041-05-15', '2041-01-01') FROM n`);
      store.all(`${n} INSERT INTO progress (player, rule, counts_json, level) SELECT i, ?, iif(i % 3, '[2,0]', '[2,1]'), iif(i % 3, 0, 1) FROM n`, quest!);
      store.all(`${n} INSERT INTO progress (player, rule, counts_json, level) SELECT i, ?, '[1]', 1 FROM n WHERE i > 7000`, levels!);
      let done = false;
      const asked = app.stats(7).then((said) => ((done = true), said));
      expect(await app.record({ player: "p1", key: "between", at: Date.now(), actions: [{ name: "other", amount: 1 }] }, room(1e9))).toMatchObject({ duplicate: false });
      expect(done).toBe(false);
      const sums = [100, 1e6].map((most) => {
        const counts = goalCounts(store, Date.now(), most);
        for (let piece = counts.next(); ; piece = counts.next()) if (piece.done) return goalStats(store, piece.value);
      });
      return { body: await asked, sums };
    });
    expect(body.goals).toEqual([
      { goal: "quest", title: "quest", started: 12_000, finished: 4000, stopped: 2000, steps: [{ on: "a", count: 2, players: 12_000 }, { on: "b", count: 1, players: 4000 }] },
      { goal: "levels", title: "levels", started: 5000, finished: 0, stopped: 1250, steps: [{ on: "a", count: 1, players: 5000 }, { on: "a", count: 5, players: 0 }] },
    ]);
    expect(sums).toEqual([body.goals, body.goals]);
  });

  it("starts again with nobody when the app is emptied during a count", async () => {
    const made = await newApp("emptied");
    await setup(made, { goals: [goal("quest", { steps: [{ on: "a", count: 2 }] })] });
    await runInDurableObject(appObject(env, made.app), async (app) => {
      const n = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12000)";
      app.store.all(`${n} INSERT INTO player (number, external_id, handle, created) SELECT i, 'p' || i, 'h' || i, 0 FROM n`);
      app.store.all(`${n} INSERT INTO progress (player, rule, counts_json, level) SELECT i, (SELECT id FROM rule), '[1]', 0 FROM n`);
      const asked = app.stats(7);
      await app.wipe();
      expect((await asked).goals).toEqual([]);
    });
  });

  it("is an empty list without goals", async () => {
    expect(await read(await newApp("none"))).toMatchObject({ goals: [], actions: [], other_actions: 0, actions_from: null });
  });
});

describe("the platforms that players see", () => {
  const read = async (made: Made, country?: string) => {
    const res = await worker(`${env.AUTH_ORIGIN}/v1/public/${made.key}/platforms`, { headers: { Origin: GAME, "CF-Connecting-IP": "203.0.113.78" }, cf: country ? { country } : undefined });
    return { status: res.status, body: (await res.json()) as any, cache: res.headers.get("Cache-Control") };
  };
  const seed = (made: Made, rows: [day: string, country: string, platform: string, count: number][]) =>
    runInDurableObject(appObject(env, made.app), ({ store }) => rows.forEach((row) => store.all("INSERT INTO open_day (day, country, platform, count) VALUES (?, ?, ?, ?)", ...row)));
  const turn = (made: Made, show_platforms: boolean) => server(made, "POST", "/setup", { show_platforms });

  it("are off until they are turned on, and are shares of the counts, never a number", async () => {
    const made = await newApp("platforms");
    await seed(made, [
      ["2041-05-15", "PT", "ios", 62], ["2041-05-14", "PT", "android", 35], ["2041-05-14", "PT", "web", 3],
      ["2041-05-15", "US", "android", 99], ["2041-04-15", "US", "ios", 5000], // A day too few, and 31 days ago.
      ["2041-05-15", "unknown", "other", 1],
    ]);
    expect(await read(made, "PT")).toMatchObject({ status: 409, body: { error: "platforms_off" } });
    expect((await turn(made, true)).status).toBe(200);
    const { body, cache } = await read(made, "PT");
    expect(cache).toBe("no-store");
    expect(body).toEqual({
      days: 30,
      everywhere: [{ platform: "android", percent: 67 }, { platform: "ios", percent: 31 }, { platform: "other", percent: 2 }],
      country: "PT",
      in_country: [{ platform: "ios", percent: 62 }, { platform: "android", percent: 35 }, { platform: "other", percent: 3 }],
    });
    expect((await read(made, "US")).body).toMatchObject({ country: "US", in_country: null });
    for (const nowhere of ["T1", "XX", undefined]) expect((await read(made, nowhere)).body).toMatchObject({ country: null, in_country: null });
    await turn(made, false);
    expect((await read(made, "PT")).status).toBe(409);
  });

  it("are counted once an hour, however often somebody asks, and each call counts as one", async () => {
    const made = await newApp("platforms-many");
    await turn(made, true);
    await inside(made, (store) => {
      for (let day = 1; day <= 15; day++) for (let country = 0; country < 100; country++) store.all("INSERT INTO open_day (day, country, platform, count) VALUES (?, ?, 'web', 2)", `2041-05-${String(day).padStart(2, "0")}`, `C${country}`);
    });
    const use = () => inside(made, (store) => store.all<{ requests: number }>("SELECT requests FROM usage_day WHERE day = '2041-05-15'")[0]!.requests);
    const from = await inside(made, (store) => store.rowsRead);
    for (let i = 0; i < 20; i++) expect(await appObject(env, made.app).platforms("PT")).toMatchObject({ everywhere: [{ platform: "web", percent: 100 }] });
    const reads = (await inside(made, (store) => store.rowsRead)) - from;
    expect(reads).toBeGreaterThan(1500);
    expect(reads).toBeLessThan(10_000); // 20 looks would be over 30,000.
    const before = await use();
    const lucky = vi.spyOn(Store, "lucky").mockReturnValue(true); // The call that is written down, for 50.
    await appObject(env, made.app).platforms("PT");
    expect(await use()).toBe(before + 50);
    lucky.mockRestore();
    // After an hour it looks again.
    await inside(made, (store) => store.all("UPDATE open_day SET platform = 'ios'"));
    expect(await appObject(env, made.app).platforms("PT")).toMatchObject({ everywhere: [{ platform: "web" }] });
    at(NOON + 3_600_000);
    expect(await appObject(env, made.app).platforms("PT")).toMatchObject({ everywhere: [{ platform: "ios" }] });
  });

  it("come back on after a restore only when they are on now", async () => {
    const made = await newApp("platforms-back");
    await turn(made, true);
    await backUp(env, Date.now());
    const day = new Date().toISOString().slice(0, 10);
    await restoreApp(env, made.app, day);
    expect((await read(made)).status).toBe(200);
    await turn(made, false);
    await restoreApp(env, made.app, day);
    expect((await read(made)).status).toBe(409);
  });
});

describe("unique visitors", () => {
  const turn = async (made: Pick<Made, "secret">, unique_visitors: boolean) => {
    const res = await server(made as Made, "POST", "/setup", { unique_visitors, privacy_url: "https://game.example/privacy" });
    expect(((await res.json()) as any).saved).toBe(true);
  };
  const first = (made: Made, first: "day" | "month") => opens(made, { query: `?platform=web&first=${first}` });
  const visits = (made: Pick<Made, "app">) => inside(made, (store) => store.all("SELECT * FROM visitor_day ORDER BY day"));

  it("are ignored while they are off, and the open still counts once", async () => {
    const made = await newApp("visitors-off");
    expect((await first(made, "month")).status).toBe(204);
    expect([await visits(made), (await table(made)).map(({ count }) => count)]).toEqual([[], [1]]);
    expect(await read(made)).toMatchObject({ visitors_month: null });
  });

  it("are a number for each day and one for the month, and nothing about a browser", async () => {
    const made = await newApp("visitors-on");
    await turn(made, true);
    await first(made, "month");
    await first(made, "day");
    await opens(made);
    expect(await visits(made)).toEqual([{ day: "2041-05-15", visitors: 2, month_visitors: 1 }]);
    expect((await table(made)).map(({ count }) => count)).toEqual([3]);
    expect((await opens(made, { query: "?platform=web&first=year" })).status).toBe(400);
    expect((await server(made, "POST", "/opens", { platform: "web", first: "day" })).status).toBe(400); // A server cannot say it.
    at("2041-05-16T10:00:00Z");
    await first(made, "day");
    const said = await read(made, 3);
    expect(said.days.map(({ visitors }) => visitors)).toEqual([null, 2, 1]);
    expect(said.visitors_month).toBe(1);
    at("2041-06-01T10:00:00Z");
    expect((await read(made)).visitors_month).toBe(0);
  });

  it("come back from a backup without counting twice, and stay off when they are off now", async () => {
    const made = await newApp("visitors-back");
    await turn(made, true);
    await first(made, "month");
    await backUp(env, Date.now());
    const day = new Date().toISOString().slice(0, 10);
    await restoreApp(env, made.app, day);
    expect(await visits(made)).toEqual([{ day, visitors: 1, month_visitors: 1 }]);
    await turn(made, false);
    await restoreApp(env, made.app, day);
    expect(await visits(made)).toEqual([{ day, visitors: 1, month_visitors: 1 }]);
    await first(made, "day");
    expect(await visits(made)).toEqual([{ day, visitors: 1, month_visitors: 1 }]);
  });

  it("are off in a new test app", async () => {
    const made = await newApp("visitors-test");
    await turn(made, true);
    const test = (await createTestApp(env, made.actor, made.app)) as Made["app"];
    expect(await inside({ app: test }, (store) => store.all<{ unique_visitors: number }>("SELECT unique_visitors FROM meta")[0]!.unique_visitors)).toBe(0);
  });
});
