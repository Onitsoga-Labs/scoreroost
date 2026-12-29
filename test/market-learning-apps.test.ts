import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GROUP } from "../site/home/rules";
import { DAYS, DRAFT, FORTNIGHT, KINDS, PLAYER, REPAIR, SETUP, STATES, TRIED, answerOf, levelOf, parts, placeIn, requestOf, written } from "../site/market/lesson";
import { type Actor, createApp, createTestApp } from "../worker/apps";
import { madeStudio, secretFor } from "./agent";

/* /learning-apps shows one event of a lesson with its answer, two weeks of a streak, a repair, and what the simulator says. The real API gets the same. */

const DAY = 86_400_000;
const actor: Actor = { user: "owner of learn", workspace: "learn", role: "owner" };
let keys = 0;
type App = Awaited<ReturnType<typeof createApp>>;
async function api(app: App) {
  const secret = await secretFor(actor, app!);
  return async (method: string, path: string, body?: object, key = `k${keys++}`) => {
    const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": key }, body: body && JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
const at = (time: string) => void vi.setSystemTime(new Date(time));
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-01T12:00:00Z");
  await madeStudio("learn");
});
afterAll(() => void vi.useRealTimers());

it("answers each lesson of the page as the page says", async () => {
  at("2026-12-21T12:00:00Z");
  const call = await api(await createApp(env.DB, actor, "Lessons"));
  expect((await call("POST", "/setup", SETUP)).status).toBe(200);
  const had = { player: PLAYER, occurred_at: "2026-12-20T10:00:00Z", points: [{ currency: "xp", balance: 205 }, { currency: "coins", balance: 35 }], streaks: [{ streak: "days", run: 5, last: "2026-12-20" }] };
  expect((await call("POST", "/import/progress", { players: [had] })).status).toBe(200);
  // The others of the group, and the 14 lessons that the player did on Monday. The daily limit leaves 50 points of them.
  const lessons = (player: string, amount: number) => call("POST", "/events", { player, occurred_at: "2026-12-21T12:00:00Z", actions: [{ name: "lesson_done", amount }] });
  for (const [i, count] of GROUP.entries()) expect((await lessons(`other-${i}`, count)).status).toBe(200);
  expect((await lessons(PLAYER, 14)).status).toBe(200);
  const short = STATES[0]!.xp - 255;
  expect((await call("POST", `/players/${PLAYER}/points`, { currency: "xp", amount: short, reason: "earlier" })).status).toBe(200);

  at("2026-12-22T19:30:00Z");
  for (let n = 1; n < STATES.length; n++) {
    const page = STATES[n]!;
    expect(JSON.parse(written(n).replaceAll("**", ""))).toEqual(requestOf(n));
    const { status, body } = await call("POST", "/events", requestOf(n));
    expect(status).toBe(200);
    for (const goal of body.goals) goal.icon = goal.icon.replace("scoreroost.test", "scores.example.com");
    expect([n, body]).toEqual([n, answerOf(n)]);
    const { duplicate: _, scores: __, ...rest } = body;
    expect(JSON.parse(`{${parts(n).map(([, part]) => part.replaceAll("**", "")).join(",")}}`)).toEqual(rest);
    const real = (await call("GET", `/players/${PLAYER}/progress`)).body;
    expect([n, real.streaks[0].run, real.currencies.map(({ balance }: any) => balance), real.currencies[0].level, real.goals[0].steps[0].count]).toEqual([n, page.run, [page.xp, page.coins], levelOf(page.xp).level, page.quest]);
    const league = (await call("GET", `/players/${PLAYER}/leagues/weekly`)).body;
    expect([n, league.place, league.name]).toEqual([n, placeIn(page), "Bronze"]);
  }
});

it("counts the two weeks of the page, and repairs a run", async () => {
  const start = Date.parse(`${FORTNIGHT}T18:00:00Z`);
  vi.setSystemTime(start - DAY);
  const call = await api(await createApp(env.DB, actor, "Weeks"));
  await call("POST", "/setup", SETUP);
  await call("POST", "/import/progress", { players: [{ player: "w", occurred_at: "2026-12-04T10:00:00Z", streaks: [{ streak: "days", run: 4, last: "2026-12-04" }] }] });
  const holds: number[] = [];
  for (const [i, [is, says]] of DAYS.entries()) {
    vi.setSystemTime(start + i * DAY);
    if (is === "done" || is === "earned") await call("POST", "/events", { player: "w", occurred_at: new Date(start + i * DAY).toISOString(), actions: [{ name: "lesson_done" }] });
    const [{ run, freezes }] = (await call("GET", "/players/w/progress")).body.streaks;
    expect([i, run]).toEqual([i, says]);
    holds.push(freezes);
  }
  // Wednesday is seen on Thursday: then the freeze is gone, and the seventh day has earned another.
  expect(holds.every((held) => held === 1)).toBe(true);
  // A week away: the freeze covers one day of it, and the run ends. The support puts it back.
  vi.setSystemTime(start + 21 * DAY);
  expect((await call("GET", "/players/w/progress")).body.streaks[0]).toMatchObject({ run: 0, state: "broken" });
  expect((await call("POST", "/players/w/streaks", REPAIR)).body).toMatchObject({ streak: "days", run: 13, state: "open" });
});

it("hears from the simulator what the page shows", async () => {
  at("2026-12-22T12:00:00Z");
  const live = (await createApp(env.DB, actor, "Sim"))!;
  const call = await api((await createTestApp(env, actor, live)) as App);
  expect(TRIED.map(({ setup }) => setup)).toEqual([DRAFT, SETUP]);
  for (const { setup, levels, warnings } of TRIED) {
    const { body } = await call("POST", "/simulate", { days: 28, setup, players: KINDS });
    expect(body.warnings).toEqual(warnings);
    expect(body.players.map(({ days }: any) => days.at(-1).levels.xp)).toEqual(levels);
  }
});
