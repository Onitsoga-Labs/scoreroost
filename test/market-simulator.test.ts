import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { APP_SETUP, DAYS, HUNDRED, LEVELS, LIMITED, MESSAGES, PLAYERS, POINTS, REPLAY, SETUPS, TRIAL, TRIALS, WARNINGS, WEEK, type Which } from "../site/market/month";
import { appObject } from "../worker/app-object";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { madeStudio, secretFor } from "./agent";

/* The page /simulator shows answers that were recorded. Here the real API of a test app gets the same requests, and each answer must be the same. */

const MONDAY = Date.parse("2030-06-10T18:00:00Z"); // Far ahead of the real time, so that no alarm goes off by itself.
const DAY = 24 * 60 * 60_000;
const actor: Actor = { user: "market", workspace: "market", role: "owner" };

/** A test app of its own, with a call that has its key. */
async function testApp(name: string) {
  const app = (await createTestApp(env, actor, (await createApp(env.DB, actor, name))!)) as App;
  const secret = await secretFor(actor, app);
  let events = 0;
  const call = async (method: string, path: string, body?: object) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": `event-${events++}` }, body: body && JSON.stringify(body) });
    expect([path, res.status]).toEqual([path, 200]);
    return (await res.json()) as any;
  };
  return { app, call };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MONDAY);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 204 }));
  await madeStudio("market", "market");
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("plays the month as the page shows it, with both setups", async () => {
  const { call } = await testApp("Month");
  for (const which of Object.keys(SETUPS) as Which[]) {
    const { players, warnings } = await call("POST", "/simulate", { days: DAYS, players: PLAYERS, setup: SETUPS[which] });
    expect(players.map(({ name, days }: any) => [name, days.map(({ day }: any) => day)])).toEqual(PLAYERS.map(({ name }) => [name, Array.from({ length: DAYS }, (_, i) => i + 1)]));
    expect(players.map(({ days }: any) => days.map(({ balances }: any) => balances.xp))).toEqual(POINTS[which]);
    expect(players.map(({ days }: any) => days.map(({ levels }: any) => levels.xp))).toEqual(LEVELS[which]);
    expect(warnings).toEqual(WARNINGS[which]);
    // Nothing else is in a day, so the page can write one down whole.
    expect(players[2].days.at(-1)).toEqual({ day: DAYS, balances: { xp: POINTS[which][2]!.at(-1) }, levels: { xp: LEVELS[which][2]!.at(-1) }, goals: 0, streak: {} });
  }
});

it("moves a week ahead, and each message has the moment that the page says", async () => {
  const { app, call } = await testApp("Week");
  await call("POST", "/setup", APP_SETUP);
  await call("POST", "/webhooks", { url: "https://game.example/hook", events: ["period.closed", "streak.at_risk"] });
  await call("POST", "/events", { player: "u1", occurred_at: new Date().toISOString(), scores: [{ board: "today", score: 94 }, { board: "week", score: 10 }], actions: [{ name: "puzzle_done" }] });
  expect(await call("POST", "/clock", WEEK)).toEqual({ now: new Date(MONDAY + 7 * DAY).toISOString(), ahead_minutes: WEEK.forward_minutes });
  const sent = await runInDurableObject(appObject(env, app), ({ store }) => store.all<{ body: string }>("SELECT body FROM outbox ORDER BY number").map(({ body }) => JSON.parse(body)));
  const when = (time: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(time)).replace(",", "").replace(" at ", " ");
  expect(sent.map(({ type, created_at, data }) => [when(created_at), type, data.board ?? data.streak])).toEqual(MESSAGES);
});

it("counts the last hundred events again, and tries a rule on them", async () => {
  const { call } = await testApp("Hundred");
  await call("POST", "/setup", { ...SETUPS.first, rules: [TRIAL] });
  for (const [who, times] of HUNDRED.entries())
    for (let i = 0; i < times; i++) await call("POST", "/events", { player: `u${who}`, occurred_at: new Date().toISOString(), actions: [{ name: "puzzle_done" }] });
  expect(await call("GET", "/trials")).toEqual(TRIALS);
  expect((await call("POST", "/setup", { ...LIMITED, check: true, replay: true })).replay).toEqual(REPLAY);
  // Why the page says to look at the levels first.
  await expect(call("POST", "/setup", { ...SETUPS.second, check: true })).rejects.toThrow("409");
});
