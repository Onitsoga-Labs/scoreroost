import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { build, fileOf } from "../scripts/site";
import { ACTION, BOARDS, LATE_DAYS, NIGHT, PLAYER, START, after, nth, played } from "../site/demo";
import { embedded, near, ranked } from "../site/home/people";
import { type Actor, addKey, createApp, hashOfKey } from "../worker/apps";
import { pick } from "../worker/frame";
import { WEBSITE } from "../worker/website";
import { madeStudio } from "./agent";

/* The home page says what our boards answer. Here the real API gets the same results, so that the page can only say what is true. */

const secret = `sr_sk_${randomBytes(32).toString("base64url")}`;
const at = (time: string) => vi.setSystemTime(new Date(time));

async function call(method: string, path: string, body?: object, headers: Record<string, string> = {}) {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}
const round = (player: string, key: string, score: number, occurred_at = played(1), more: object = {}) =>
  call("POST", "/events", { player, occurred_at, scores: BOARDS.map(({ key }) => ({ board: key, score })), ...more }, { "Idempotency-Key": key });
const results = (body: any) => Object.fromEntries(body.scores.map(({ board, result }: any) => [board, result]));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-22T21:14:06Z");
  const actor: Actor = { user: "owner of home", workspace: "home", role: "owner" };
  await madeStudio("home");
  const app = (await createApp(env.DB, actor, "Home page"))!;
  await addKey(env.DB, actor, app, { name: "server", prefix: secret.slice(0, 12), hash: hashOfKey(secret) });
  const boards = BOARDS.map(({ key, title, mode, list }) => ({ key, title, mode, period: list }));
  expect((await call("POST", "/boards", { boards })).status).toBe(200);
  for (const { key, others } of BOARDS) {
    const entries = others.map((score, i) => ({ player: `${key}-${i}`, occurred_at: "2026-12-22T12:00:00Z", score }));
    expect((await call("POST", "/import", { board: key, entries })).status).toBe(200);
  }
});
afterAll(() => void vi.useRealTimers());

it("gives every place and result that the page works out, whatever the visitor sends", async () => {
  const sent: number[] = [];
  for (const score of [START, 82, 30, 82, 0, 100]) {
    sent.push(score);
    at(played(sent.length));
    const { body } = await round(PLAYER, `round-${sent.length}`, score, played(sent.length));
    expect(body).toEqual({ duplicate: false, scores: BOARDS.map((board) => ({ board: board.key, period: board.period, result: after(board, sent).result })) });
    for (const board of BOARDS) {
      const { place, of } = (await call("GET", `/boards/${board.key}/view?player=${PLAYER}`)).body;
      expect([board.key, sent.length, place, of]).toEqual([board.key, sent.length, after(board, sent).place, after(board, sent).of]);
    }
    const view = (await call("GET", `/boards/today/view?player=${PLAYER}`)).body;
    const { list, says } = near(sent);
    expect([sent.length, ...list.map(({ place, score, me }) => [place, score, me])]).toEqual([sent.length, ...view.list.map(({ place, score, player }: any) => [place, score, player === PLAYER])]);
    expect(says).toContain(`${view.better}%`);
  }
  expect((await call("DELETE", `/players/${PLAYER}?occurred_at=${played(sent.length)}`)).body).toMatchObject({ deleted: true });
});

it("shows the lines that a real frame picks", () => {
  for (const sent of [[START], [82], [99], [0], [96]])
    for (const signedIn of [true, false]) {
      const all = ranked(sent).map(({ who, score, place, me }) => ({ handle: who, score, place, ...(me && signedIn && { me: true as const }) }));
      const { list, cut } = embedded(sent, signedIn);
      expect(list.map(({ place, score, me }, i) => [place, score, me, cut < 5 && i === cut])).toEqual(pick(all, [], 5).map(({ line, skips }) => [line.place, line.score, !!line.me, skips]));
    }
});

it("answers the night as the page tells it", async () => {
  await round("night", "first", START);
  const view = (await call("GET", "/boards/today/view?player=night")).body;
  const html = build(undefined, true)[fileOf("/")]!;
  const text = html.replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"').replace(/\s+/g, " ");
  // The board on the page is this read, with a wire for each score.
  expect(text).toContain(`${nth(view.place)} of ${view.of} Better than ${view.better}% of players today`);
  const rows = [...html.match(/<table[^>]*id="today">.*?<\/table>/)![0].matchAll(/<tr[^>]*><td>(\d+)<\/td>.*?<td>(\d+)<\/td><\/tr>/g)].map(([, place, score]) => [Number(place), Number(score)]);
  expect(rows).toEqual(view.list.map(({ place, score }: any) => [place, score]));

  expect((await round("night", "first", START)).body).toEqual(NIGHT.resend);
  at("2026-12-22T22:03:00Z");
  expect(results((await round("night", "second", NIGHT.worse.score, "2026-12-22T22:02:58Z")).body)).toEqual(NIGHT.worse.answer);

  at(NIGHT.late.arrives);
  expect((await call("GET", "/boards/today/view")).body).toMatchObject({ period: ["2026-12-23"], of: 0 });
  expect((await round("night", "late", NIGHT.late.score, NIGHT.late.occurred_at)).body.scores).toContainEqual(NIGHT.late.answer);

  at("2026-12-23T00:31:00Z");
  const wrong = await round("night", "wrong", 50, "2026-12-23T00:30:00Z", { email: "somebody@example.com" });
  expect(wrong).toMatchObject({ status: 400, body: NIGHT.wrong });
  expect((await round("night", "wrong", 50, "2026-12-23T00:30:00Z")).body).toMatchObject({ duplicate: false });
  expect(await round("night", "act", 50, "2026-12-23T00:30:00Z", JSON.parse(`{${ACTION}}`))).toMatchObject({ status: 200, body: { duplicate: false } });
});

it("counts a late round for its own day for as long as the page says, and no longer", async () => {
  const day = 86_400_000;
  const from = Date.parse(NIGHT.late.occurred_at);
  vi.setSystemTime(from + LATE_DAYS * day - 60_000);
  expect((await round("late", "in-time", 90, NIGHT.late.occurred_at)).body.scores).toContainEqual({ board: "today", period: "2026-12-22", result: "counted" });
  vi.setSystemTime(from + LATE_DAYS * day + 60_000);
  expect(await round("late", "too-late", 95, NIGHT.late.occurred_at)).toMatchObject({ status: 422, body: { error: "too_old" } });
  expect(build(undefined, true)[fileOf("/")]!.replaceAll("<!-- -->", "")).toContain(`up to ${LATE_DAYS} days late`);
});

it("has no style, no script of its own in the page, and a class for every place that it uses", () => {
  const html = build(undefined, true)[fileOf("/")]!;
  expect(html).not.toMatch(/ style=|<style|<script(?! type="module" src="\/play\.js"| type="application\/ld\+json")/);
  expect(html).toContain(`<link rel="canonical" href="${WEBSITE}/"/>`);
  expect(html).not.toContain("\u2014");
});
