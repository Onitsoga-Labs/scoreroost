import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { TRIES } from "../site/market/arcade-games";
import { BOARD, GAPS, LENGTH, OF, OTHERS, TURNS, type Turns, begin, beginTurns, calls, lines, placeOf, press, refused, scoreOf, step, turn } from "../site/market/hop";
import { type Actor, addKey, createApp, hashOfKey } from "../worker/apps";
import { addPublicKey } from "../worker/public-keys";
import { madeStudio } from "./agent";

/* /arcade-games has a small game, and shows the calls that such a game makes. The real API gets them here. */

const secret = `sr_sk_${randomBytes(32).toString("base64url")}`;
const GAME = "https://game.example";
let open = "";
async function call(method: string, path: string, body?: object, headers: Record<string, string> = { Authorization: `Bearer ${secret}` }) {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Origin: GAME, ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const later = (seconds: number) => vi.setSystemTime(Date.now() + 1000 * seconds);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T21:14:00Z"));
  const actor: Actor = { user: "owner of arcade", workspace: "arcade", role: "owner" };
  await madeStudio("arcade");
  const app = (await createApp(env.DB, actor, "Arcade"))!;
  await addKey(env.DB, actor, app, { name: "server", prefix: secret.slice(0, 12), hash: hashOfKey(secret) });
  expect((await call("POST", "/boards", { boards: [BOARD] })).status).toBe(200);
  expect((await call("POST", "/import", { board: "best", entries: OTHERS.map((score, i) => ({ player: `other-${i}`, occurred_at: "2026-12-22T12:00:00Z", score })) })).status).toBe(200);
  open = `/public/${((await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string }).key}`;
});
afterAll(() => void vi.useRealTimers());

/** A round as the game sends it, and what its last call answers. */
async function send(guest: { secret: string }, score: number, seconds: number, key: string) {
  const { run } = (await call("POST", `${open}/runs`, { board: "best" }, { Authorization: `Bearer ${guest.secret}` })).body;
  later(seconds);
  return { run, answer: (await call("POST", `${open}/events`, { scores: [{ board: "best", score, run }] }, { Authorization: `Bearer ${guest.secret}`, "Idempotency-Key": key })).body };
}

it("makes the three calls of the page, and gets its answers and places", async () => {
  const guest = (await call("POST", `${open}/players`, {}, {})).body;
  expect(guest).toEqual({ player: expect.stringMatching(/^open-/), secret: expect.stringMatching(/^sr_ps_/) });
  let best = 0;
  for (const [i, [score, seconds]] of ([[1204, 9], [900, 8], [2385, 14], [LENGTH, 6]] as const).entries()) {
    const reason = refused(score, seconds);
    const counts = !reason && score > best;
    if (counts) best = score;
    const { run, answer } = await send(guest, score, seconds, `round-${i + 1}`);
    const [, , third] = calls(i + 1, run, score, reason, counts ? "counted" : "kept").map((text) => text.replaceAll("**", "").split("\n\n"));
    expect(JSON.parse(third![1]!)).toEqual({ scores: [{ board: "best", score, run }] });
    expect(JSON.parse(third![2]!)).toEqual(answer);
    const { list } = (await call("GET", "/boards/best/top?limit=100")).body;
    expect(list.length).toBe(OF);
    expect(list.find((one: any) => one.player === guest.player)).toMatchObject({ score: best, place: placeOf(best) });
    const view = (await call("GET", `/boards/best/view?player=${guest.player}`)).body;
    expect(lines(best).map(({ place, score }) => [place, score])).toEqual(view.list.map(({ place, score }: any) => [place, score]));
  }
});

it("refuses what the page says, at each limit", async () => {
  const cases = [...TRIES.map(([, score, seconds]) => [score, seconds] as const), [230, 1.9], [230, 2], [600, 2], [601, 2], [3000, 10], [3000, 9.9], [3001, 60]] as const;
  for (const [i, [score, seconds]] of cases.entries()) {
    const guest = (await call("POST", `${open}/players`, {}, {})).body;
    const { answer } = await send(guest, score, seconds, `limit-${i}`);
    expect([score, seconds, answer.scores[0].reason ?? null]).toEqual([score, seconds, refused(score, seconds)]);
  }
  expect(TRIES.map(([, score, seconds]) => refused(score, seconds))).toEqual(["out_of_range", "too_fast", "too_fast", null]);
});

it("has a way to the end that the board accepts, and an end for whoever does nothing", () => {
  const play = (lead: number) => {
    const run = begin();
    while (run.state !== "over") {
      const gap = GAPS.find(([from, wide]) => from + wide > run.x);
      if (gap && lead && run.y === 0 && gap[0] - run.x < lead) press(run);
      step(run, 1 / 120);
      if (run.state !== "runs") break;
    }
    return run;
  };
  const whole = play(12);
  expect(whole.score).toBe(LENGTH);
  expect(refused(whole.score, whole.t)).toBeNull();
  expect(refused(2900, 15)).toBeNull();
  expect(whole.t).toBeLessThan(15);
  const idle = play(0);
  expect(idle.score).toBeLessThan(310);
  expect(refused(idle.score, idle.t)).toBeNull();

  const left: Turns[] = [beginTurns()];
  const ends: Turns[] = [];
  while (left.length) {
    const now = left.pop()!;
    if (now.state === "over") ends.push(now);
    else for (const next of [turn(now, "step"), turn(now, "hop")]) if (next !== now) left.push(next);
  }
  expect(ends.filter(({ fell }) => !fell).length).toBeGreaterThan(1);
  expect(Math.max(...ends.map(scoreOf))).toBeGreaterThan(OTHERS[7]!);
  expect(TURNS).toBe(14);
});
