import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { MIXED, ROUNDS, boards } from "../site/market/order";
import { SHOWS } from "../site/market/pages";
import { type Actor, addKey, createApp, hashOfKey } from "../worker/apps";
import { build, fileOf } from "../scripts/site";
import { madeStudio } from "./agent";

/* The pages that sell say what the engine does. Here the real API gets what /why shows, and each page keeps the rules of the house. */

const secret = `sr_sk_${randomBytes(32).toString("base64url")}`;
const call = async (method: string, path: string, body?: object, headers: Record<string, string> = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const KINDS = ["first", "best", "total"] as const;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T23:30:00Z"));
  const actor: Actor = { user: "owner of market", workspace: "market", role: "owner" };
  await madeStudio("market");
  const app = (await createApp(env.DB, actor, "Why page"))!;
  await addKey(env.DB, actor, app, { name: "server", prefix: secret.slice(0, 12), hash: hashOfKey(secret) });
  expect((await call("POST", "/boards", { boards: KINDS.map((mode) => ({ key: mode, title: mode, mode, period: "day" })) })).status).toBe(200);
});
afterAll(() => void vi.useRealTimers());

it("ends the evening of /why the same in every order, as the page says", async () => {
  const all = ROUNDS.map((_, i) => i);
  const orders = [MIXED, all, all.toReversed(), [5, 3, 1, 2, 0, 4], [2, 3, 5, 4, 1, 0]];
  for (const [n, came] of orders.entries()) {
    const twice = new Set<string>();
    for (const i of came) {
      const { key, at, score } = ROUNDS[i]!;
      const { body } = await call("POST", "/events", { player: `p-${n}`, occurred_at: `2026-12-22T${at}:00Z`, scores: KINDS.map((board) => ({ board, score })) }, { "Idempotency-Key": `${n}-${key}` });
      expect(body.duplicate, `${n} ${key}`).toBe(twice.has(key));
      twice.add(key);
    }
    const views = await Promise.all(KINDS.map(async (board) => [board, (await call("GET", `/boards/${board}/view?player=p-${n}`)).body.list.find(({ player }: any) => player === `p-${n}`).score]));
    expect(Object.fromEntries(views)).toEqual(boards(came));
  }
});

it("has no style and no script of its own in a page, and none of the words that we do not use", () => {
  const files = build(undefined, true);
  for (const { path } of Object.values(SHOWS)) {
    const html = files[fileOf(path)]!;
    expect(html, path).not.toMatch(/ style=|<style|<script(?! type="module" src="\/[\w.-]+\.js"| type="application\/ld\+json")/);
    const words = html.split("<main")[1]!.split("</main>")[0]!.replace(/<(pre|code)\b.*?<\/\1>/gs, " ").replace(/<[^>]+>/g, " ");
    expect(words, path).not.toMatch(/\u2014|!|seamless|effortless|powerful|robust|supercharge|unleash|game-changing|revolutionary|cheat-proof|real-time|open source|anonymous|GDPR|coming soon|\bundefined\b/i);
  }
});

it("says in the opening of each new part that nobody has tried it", () => {
  const files = build(undefined, true);
  for (const path of ["/notifications", "/multiplayer", "/matchmaking", "/turn-based-games", "/party-games", "/nakama-alternative", "/colyseus-alternative", "/tournaments", "/items", "/invites", "/player-levels", "/live-ops"]) expect(files[fileOf(path)]!.split('<section class="part')[0], path).toContain('class="untried"');
});

it("keeps the line and the handle of every slider in high contrast", async () => {
  const frame = Object.values(import.meta.glob<string>("../site/frame.css", { eager: true, query: "?raw", import: "default" }))[0]!;
  const forced = frame.slice(frame.indexOf("@media (forced-colors: active)"));
  const named = /:is\(([^)]*)\) \{ forced-color-adjust: none;[^}]*background-image: linear-gradient\(CanvasText, CanvasText\) !important/.exec(forced)?.[1] ?? "";
  for (const engine of ["-webkit-slider-thumb", "-moz-range-thumb"]) expect(forced).toContain(`:is(${named})::${engine} { background: ButtonText !important; }`);
  const files = build(undefined, true);
  const left: string[] = [];
  let sliders = 0;
  for (const { path } of Object.values(SHOWS)) {
    const [all, covered] = [new Set<string>(), new Set<string>()];
    const page = new HTMLRewriter().on('input[type="range"]', { element: (it) => void all.add(it.getAttribute("id")!) });
    for (const selector of named.split(", ")) page.on(selector, { element: (it) => void covered.add(it.getAttribute("id")!) });
    await page.transform(new Response(files[fileOf(path)]!)).text();
    sliders += covered.size;
    left.push(...[...all].filter((id) => !covered.has(id)).map((id) => `${path} #${id}`));
  }
  // The board itself is the handle there, so this one has none of its own.
  expect(left).toEqual(["/leaderboards #mine"]);
  expect(sliders).toBeGreaterThanOrEqual(10);
});
