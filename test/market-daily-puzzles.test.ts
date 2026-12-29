import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { DAILY, DATED, STREAK, WEEKLY, dailyPuzzles } from "../site/market/daily-puzzles";
import { DAYS, MONDAY, PLAYER, TIMES, TODAY, WEEK, after, answerIn, answerOf, at, clock, requestIn, requestOf, streakOf } from "../site/market/puzzle";
import { formatScore } from "../worker/app-object/format";
import { type Actor, addKey, createApp, hashOfKey } from "../worker/apps";
import { settingsOf } from "../worker/reference";
import { madeStudio } from "./agent";
import { renderToStaticMarkup } from "react-dom/server";

/* /daily-puzzles has a puzzle that a visitor solves. The real API gets the same tries here, and every answer must agree. */

const secret = `sr_sk_${randomBytes(32).toString("base64url")}`;
const clockTo = (time: string) => vi.setSystemTime(new Date(time));
async function call(method: string, path: string, body?: object, headers: Record<string, string> = {}) {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
let keys = 0;
const event = (body: object) => call("POST", "/events", body, { "Idempotency-Key": `k${keys++}` });
const boards = [DAILY, WEEKLY];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clockTo("2026-12-15T12:00:00Z");
  const actor: Actor = { user: "owner of puzzle", workspace: "puzzle", role: "owner" };
  await madeStudio("puzzle");
  const app = (await createApp(env.DB, actor, "Puzzle"))!;
  await addKey(env.DB, actor, app, { name: "server", prefix: secret.slice(0, 12), hash: hashOfKey(secret) });
  const said = (await call("POST", "/setup", { boards, streaks: [STREAK], check: true })).body;
  const page = renderToStaticMarkup(dailyPuzzles.body).replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&quot;", '"');
  for (const { reads } of [...said.boards, ...said.streaks]) expect(page).toContain(reads.replaceAll("`", ""));
  expect((await call("POST", "/setup", { boards, streaks: [STREAK] })).body).toMatchObject({ saved: true });
  // The seven days before today, as the page draws them.
  for (const [i, { is }] of streakOf(true).days.slice(0, 7).entries()) {
    clockTo(new Date(Date.parse("2026-12-15T12:00:00Z") + i * 86_400_000).toISOString());
    if (is !== "freeze") expect((await event({ player: PLAYER, occurred_at: new Date().toISOString(), utc_offset: 60, ...(DAYS[i] === "Mon" && { scores: [{ board: "week", score: MONDAY }] }), actions: [{ name: "puzzle_done" }] })).status).toBe(200);
  }
  clockTo(`${TODAY}T21:10:00Z`);
  for (const [board, all] of [["daily", TIMES], ["week", WEEK]] as const) expect((await call("POST", "/import", { board, entries: all.map((score, i) => ({ player: `${board}-${i}`, occurred_at: `${TODAY}T12:00:00Z`, score })) })).status).toBe(200);
});
afterAll(() => void vi.useRealTimers());

it("answers each try as the page says", async () => {
  const tries: number[] = [];
  for (const tenths of [94, 61, 200]) {
    tries.push(tenths);
    clockTo(at(tries.length));
    const { body } = await event(requestOf(tries));
    expect(body).toEqual(answerOf(tries));
    expect(JSON.parse(answerIn(tries).replaceAll("**", ""))).toEqual(body);
    expect(JSON.parse(requestIn(tries).replaceAll("**", "").split("\n\n")[1]!)).toEqual(requestOf(tries));
  }
});

it("finds every place, and shows a time as the board does", async () => {
  for (const [i, tenths] of [TIMES[0]! - 1, TIMES[0]!, 88, 131, 900].entries()) {
    const { body } = await event({ player: `new-${i}`, occurred_at: at(3), scores: [{ board: "daily", score: tenths }], places: true });
    const mine = after([tenths]);
    // The players of this test before them are on the board too.
    const extra = [94, TIMES[0]! - 1, TIMES[0]!, 88, 131].slice(0, i + 1);
    expect(body.scores[0].place).toBe(mine.place + extra.filter((other) => other < tenths).length);
    expect(clock(tenths)).toBe(formatScore(tenths, settingsOf(DAILY).shown));
  }
});

it("gives a round in New York to two days, and a dated puzzle one list on the whole earth", async () => {
  const played = "2026-12-23T01:30:00Z";
  clockTo("2026-12-23T01:30:30Z");
  await event({ player: "ny", occurred_at: "2026-12-22T01:30:00Z", utc_offset: -300, actions: [{ name: "puzzle_done" }] });
  const { body } = await event({ player: "ny", occurred_at: played, utc_offset: -300, scores: [{ board: "daily", score: 94 }], actions: [{ name: "puzzle_done" }] });
  expect(body.scores[0].period).toBe("2026-12-23");
  const { body: progress } = await call("GET", "/players/ny/progress?utc_offset=-300");
  expect(progress.streaks[0]).toMatchObject({ last: TODAY, run: 2 });

  expect((await call("POST", "/boards", { boards: [{ ...DATED, key: "dated" }] })).status).toBe(200);
  for (const [when, result] of [["2026-12-21T10:30:00Z", "counted"], ["2026-12-23T11:30:00Z", "counted"], ["2026-12-23T12:30:00Z", "refused"], ["2026-12-21T09:30:00Z", "refused"]] as const) {
    clockTo("2026-12-23T13:00:00Z");
    const { body } = await event({ player: `p ${when}`.replace(/\W/g, "-"), occurred_at: when, scores: [{ board: "dated", period: TODAY, score: 94 }] });
    expect([when, body.scores[0].result, body.scores[0].period]).toEqual([when, result, TODAY]);
  }
  // Out of the tunnel an hour later, and on the day after: it lands on its own day.
  const { body: late } = await event({ player: "train", occurred_at: "2026-12-22T23:50:00Z", scores: [{ board: "daily", score: 94 }] });
  expect(late.scores[0]).toMatchObject({ period: TODAY, result: "counted" });
});
