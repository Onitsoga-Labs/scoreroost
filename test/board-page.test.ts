import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { type Actor, createApp } from "../worker/apps";
import { sealCard } from "../worker/public-keys";
import { WEBSITE } from "../worker/website";
import { madeStudio, secretFor } from "./agent";

/* The page of one board, for whoever has its link: /b/<app>/<board>. */

const SITE = "https://scoreroost.test";
const actor: Actor = { user: "owner of board-pages", workspace: "board-pages", role: "owner" };
type App = NonNullable<Awaited<ReturnType<typeof createApp>>>;

const ask = async (path: string, init: RequestInit = {}) => {
  const res = await exports.default.fetch(`${SITE}${path}`, init);
  return { status: res.status, headers: res.headers, text: await res.text() };
};
async function made(name: string) {
  const app = (await createApp(env.DB, actor, name))!;
  const secret = await secretFor(actor, app);
  const send = async (path: string, body: object, headers: Record<string, string> = {}) => {
    const res = await ask(`/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, ...headers }, body: JSON.stringify(body) });
    expect(res.status, res.text).toBe(200);
    return JSON.parse(res.text) as any;
  };
  return { app, send };
}

let game: Awaited<ReturnType<typeof made>>;
let other: Awaited<ReturnType<typeof made>>;
const at = (key: string, app: App = game.app) => `/b/${app.id}/${key}`;
const NONE = "unknown_board";

beforeAll(async () => {
  await madeStudio(actor.workspace);
  [game, other] = [await made("Bird <Game>"), await made("Other")];
  const best = { mode: "best", public: true };
  await game.send("/boards", {
    boards: [
      { key: "best", title: "Best & more", page: true, ...best },
      { key: "daily", title: "Daily", page: true, period: "day", ...best },
      { key: "cup", title: "Cup", page: true, period: "once", starts: "2027-03-01T18:00:00Z", ends: "2027-03-03T20:30:00Z", ...best },
      { key: "hot", title: "Hot", page: true, period: "last_24_hours", ...best },
      { key: "off", title: "Off", ...best },
      { key: "private", title: "Private", mode: "best", page: true },
      { key: "old", title: "Old", page: true, archived: true, ...best },
      { key: "open", title: "Open", page: true, unchecked: true, most: 100, run_code: true, least_seconds: 5, ...best },
    ],
  });
  await game.send("/setup", { names: true });
  await other.send("/boards", { boards: [{ key: "secret", title: "Secret", ...best }] });
  for (const [player, score, name] of [["p-ann", 40, "Ann"], ["p-bird", 20, undefined]] as const)
    await game.send("/events", { player, name, occurred_at: new Date().toISOString(), scores: [{ board: "best", score }] }, { "Idempotency-Key": player });
});

describe("the page of a board", () => {
  it("shows the board to anybody with the link, with nobody in its head", async () => {
    const { status, headers, text } = await ask(at("best"));
    expect(status).toBe(200);
    expect(text).toContain("<title>Best &amp; more · Bird &lt;Game&gt;</title>");
    expect(text).toContain('<b dir="auto">Bird &lt;Game&gt;</b><span>All time</span>');
    expect(text).toContain(`<a href="${WEBSITE}" rel="noreferrer">Made with ScoreRoost</a>`);
    expect(text).toContain('<bdi class="who">Ann</bdi>');
    expect(text).toMatch(/<span class="who">[A-Z]\w+ [A-Z]\w+ \d\d<\/span>/);
    expect(text).not.toMatch(/p-ann|p-bird/);
    expect(text.slice(0, text.indexOf("</head>"))).not.toMatch(/Ann|description|og:/);
    expect(headers.get("X-Robots-Tag")).toContain("noindex");
    expect(headers.get("Set-Cookie")).toBeNull();
    expect(headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(text.match(/<script/g)).toHaveLength(1);
  });

  it("names the period, takes a past one, and refuses what it does not know", async () => {
    const day = (await ask(at("daily"))).text;
    expect(day).toContain("No scores yet.");
    expect(day).not.toContain("All time");
    expect((await ask(`${at("daily")}?period=2026-12-01`)).text).toContain("<span>1 December 2026</span>");
    expect((await ask(at("cup"))).text).toContain("<span>1 March 2027 at 18:00 to 3 March 2027 at 20:30 UTC</span>");
    expect((await ask(at("hot"))).text).toContain("<span>Last 24 hours</span>");
    expect((await ask(`${at("hot")}?period=2026-12-01`)).status).toBe(422);
    expect((await ask(`${at("daily")}?period=2026-02-31`)).status).toBe(400);
    expect((await ask(`${at("best")}?rows=3`)).status).toBe(400);
  });

  it("is closed until the developer opens it, and says the same for every closed one", async () => {
    const answers = await Promise.all([at("off"), at("private"), at("none"), at("secret"), at("best", other.app), at("secret", other.app), "/b/AAAAAAAAAAAAAAAA/best", "/b/x/best"].map((path) => ask(path)));
    for (const { status, text } of answers) {
      expect(status).toBe(404);
      expect(text).toContain(NONE);
      expect(text).toBe(answers[0]!.text);
    }
  });

  it("refuses a wrong address with the same words for every app and for none", async () => {
    for (const wrong of ["best?rows=3", "a%20b"]) {
      const answers = await Promise.all([game.app.id, other.app.id, "AAAAAAAAAAAAAAAA"].map((id) => ask(`/b/${id}/${wrong}`)));
      for (const { status, text } of answers) expect([status, text]).toEqual([400, answers[0]!.text]);
    }
  });

  it("still shows an archived board, and says when nobody checks the scores", async () => {
    expect((await ask(at("old"))).status).toBe(200);
    expect((await ask(at("open"))).text).toContain("Not checked: the game sends these scores itself.");
  });

  it("stays as it is when a save leaves `page` out, and closes with false", async () => {
    const [kept] = (await game.send("/boards", { boards: [{ key: "old", title: "Older", mode: "best" }] })).boards;
    expect(kept.reads).toContain("Anyone with the link can open it on its own page.");
    await game.send("/boards", { boards: [{ key: "daily", title: "Daily", mode: "best", period: "day", page: false }] });
    // Another period, so that no answer from a moment ago stands in for it.
    expect((await ask(`${at("daily")}?period=2026-12-02`)).status).toBe(404);
  });

  it("takes the report of a name", async () => {
    const handle = /data-who="([^"]+)">\s*<td class="place">1</.exec((await ask(at("best"))).text)![1]!;
    const report = { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json" }, body: JSON.stringify({ handle, name: "Ann" }) };
    expect((await ask(at("+report"), report)).status).toBe(204);
    const { appObject } = await import("../worker/app-object");
    expect((await appObject(env, game.app).reportedNames()).list.map(({ player }) => player)).toEqual(["p-ann"]);
  });

  it("stops with the app, the studio and the service", async () => {
    const run = (sql: string, ...values: string[]) => env.DB.prepare(sql).bind(...values).run();
    const shown = async () => (await ask(at("best"))).text;
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", game.app.id);
    expect(await shown()).not.toMatch(/\bAnn\b/);
    await run("UPDATE app SET status = 'live' WHERE id = ?", game.app.id);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", actor.workspace);
    expect(await shown()).not.toMatch(/\bAnn\b/);
    await run("UPDATE workspace SET frozen = NULL WHERE id = ?", actor.workspace);
    expect(await shown()).toContain("Ann");
    await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('last_day', '2020-01-01')");
    expect(await shown()).toContain("This service has ended");
    await run("DELETE FROM ops_setting WHERE name = 'last_day'");
  });
});

describe("the privacy notice of an app", () => {
  it("is linked on the page of a board and on a score card once the app has its address, and on no page of another app", async () => {
    const one = await made("Notice");
    await one.send("/boards", { boards: [{ key: "best", title: "Best", mode: "best", public: true, page: true }] });
    const card = (id: string) => `/card/${sealCard([id, Date.now(), "Best", "all", null, 1, 2, 5, "Calm Wren 12", "nobody", { as: "number", decimals: 0, unit: null }])}`;
    expect((await ask(card(other.app.id))).text).not.toContain("Privacy notice");
    await one.send("/setup", { privacy_url: 'https://game.example/privacy?a="b"' });
    for (const path of [at("best", one.app), card(one.app.id)]) {
      const { status, text } = await ask(path);
      expect(status).toBe(200);
      expect(text, path).toContain('<a href="https://game.example/privacy?a=%22b%22"');
      expect(text).toContain("Privacy notice</a>");
    }
    expect((await ask(at("best"))).text).not.toContain("Privacy notice");
  });
});
