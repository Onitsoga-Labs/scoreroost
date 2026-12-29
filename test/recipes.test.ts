import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { BOARDS, GODOT, GODOT_USE, UNITY, UNITY_USE, WEB_GAME, WEB_PAGE, WEB_SCORES } from "../site/recipes";
import { type Actor, createApp, createTestApp } from "../worker/apps";
import { addPublicKey } from "../worker/public-keys";
import { ALL_CALLS } from "../worker/reference";
import { SITE, madeStudio, secretFor, worker } from "./agent";

/*
 * The whole games of the docs. The web game runs here as it stands, with the real Worker behind it.
 * Nothing here can compile C# or GDScript, so for those two every request that the code writes is sent, with the names that the code has.
 */

const GAME = "https://game.example";
const files = build();
const code = (path: string, caption: string) => files[`docs/${path}.md`]!.split(`${caption}:\n\n`)[1]!.replace(/^```\w+\n/, "").split("\n```")[0]!;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-21T15:30:00Z"));
});
afterAll(() => vi.useRealTimers());
const later = (seconds: number) => vi.setSystemTime(Date.now() + 1000 * seconds);

/** An app with the boards that the terminal command of the page sends. */
async function newApp(page: string, test = false, name = page) {
  const actor: Actor = { user: `owner of recipe-${name}`, workspace: `recipe-${name}`, role: "owner" };
  await madeStudio(actor.workspace);
  const live = (await createApp(env.DB, actor, page))!;
  const app = test ? ((await createTestApp(env, actor, live)) as typeof live) : live;
  const secret = await secretFor(actor, app);
  const [, address, body] = /^curl (\S+)[\s\S]*-d '([\s\S]*)'$/.exec(code(page, "Your terminal"))!;
  const saved = await worker(address!, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: body! });
  expect(await saved.json()).toMatchObject({ saved: true });
  const { key } = (await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string };
  return { key, boards: JSON.parse(body!).boards };
}

/** One open page. `disk` is the storage of the browser. */
async function open(key: string, disk: Record<string, string> = {}) {
  const net = { down: false, slow: "", sent: [] as string[] };
  const fetch = async (url: string, init: RequestInit = {}) => {
    net.sent.push(`${init.method} ${url.split("PUBLIC_KEY")[1]}`);
    if (net.down) throw new TypeError("offline");
    if (net.slow && url.includes(net.slow)) return Response.json({ error: "slow_down" }, { status: 429, headers: { "Retry-After": "60" } });
    return worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
  };
  const localStorage = { getItem: (name: string) => disk[name] ?? null, setItem: (name: string, value: string) => void (disk[name] = value) };
  const elements = Object.fromEntries([...WEB_PAGE.matchAll(/id="(\w+)"/g)].map(([, id]) => [id!, { hidden: false, textContent: "", lines: [] as string[], onclick: async () => {}, replaceChildren(...all: { textContent: string }[]) { this.lines = all.map((one) => one.textContent); } }]));
  const document = { getElementById: (id: string) => elements[id], createElement: () => ({ textContent: "" }) };
  // Two files of one page: what the first one exports is what the second one imports.
  const plain = (text: string) => text.replace(/^export /gm, "").replace(/^import .*\n/, "");
  const names = [...WEB_SCORES.matchAll(/^export (?:async function|function|const) (\w+)/gm)].map(([, name]) => name!);
  for (const name of /import \{ (.*) \}/.exec(WEB_GAME)![1]!.split(", ")) expect(names).toContain(name);
  const run = new Function("fetch", "localStorage", "document", `return (async () => {\nconst scores = await (async () => {\n${plain(WEB_SCORES)}\nreturn { ${names} };\n})();\nconst { ${names} } = scores;\n${plain(WEB_GAME)}\nawait show();\nreturn { ...scores, roundStarts, roundEnds };\n})();`);
  return { ...(await run(fetch, localStorage, document)), net, disk, elements } as any;
}

describe("the web game", () => {
  it("stands on the page as it runs here", () => {
    expect([code("web-game", "Your game, scores.js"), code("web-game", "Your page"), code("web-game", "Your game, game.js")]).toEqual([WEB_SCORES, WEB_PAGE, WEB_GAME].map((text) => text.trimEnd()));
    expect(code("web-game", "Your terminal")).toContain("/v1/boards");
  });

  it("shows the list, counts rounds and days, keeps a result through a fault, and removes the player", async () => {
    const { key, boards } = await newApp("web-game");
    expect(boards).toEqual(BOARDS.web);
    const { join, elements, ...page } = await open(key);
    expect([elements.join.hidden, elements.leave.hidden, elements.top.lines, elements.mine.textContent]).toEqual([false, true, [], ""]);
    await page.roundStarts();
    expect(await page.roundEnds(5)).toBeUndefined();
    expect(page.disk).toEqual({}); // Nothing is kept or made before the button.
    expect(page.net.sent.filter((one: string) => !one.startsWith("GET"))).toEqual([]);

    expect(await Promise.all([join(), join()])).toEqual([true, true]);
    expect(page.net.sent.filter((one: string) => one === "POST /players")).toHaveLength(1);

    // Three days in a row.
    for (const [day, score] of [["21", 700], ["22", 900], ["23", 1200]] as const) {
      vi.setSystemTime(Date.parse(`2026-12-${day}T15:30:00Z`));
      await page.roundStarts();
      later(11);
      expect(await page.roundEnds(score)).toMatchObject({ scores: [{ board: "best", result: "counted" }, { board: "daily", result: "counted" }] });
    }
    expect(elements.top.lines).toEqual([expect.stringMatching(/^1\. [A-Z]\w+ [A-Z]\w+ \d\d: 1200 \(you\)$/)]);
    expect(elements.mine.textContent).toBe("You're #1. You earned the 1,000-point badge. Days in a row: 3.");
    // The next day starts without a score, and the days still stand. The past days are read once.
    vi.setSystemTime(Date.parse("2026-12-24T09:00:00Z"));
    expect(await page.daysInARow()).toBe(3);
    page.net.sent.length = 0;
    expect([await page.daysInARow(), page.net.sent]).toEqual([3, ["GET /boards/daily/view"]]);

    // Offline over midnight: the score is sent the next day, and stays out of that day's board.
    vi.setSystemTime(Date.parse("2026-12-24T23:59:00Z"));
    await page.roundStarts();
    later(11);
    page.net.down = true;
    expect(await page.roundEnds(1500)).toEqual({ error: "offline" });
    expect(JSON.parse(page.disk.scoreroost).waiting).toMatchObject([{ day: "2026-12-24", score: 1500 }]);
    vi.setSystemTime(Date.parse("2026-12-25T00:10:00Z"));
    const next = await open(key, page.disk);
    await next.send();
    expect(JSON.parse(next.disk.scoreroost).waiting).toEqual([]);
    expect([(await next.myLine("best")).score, await next.myLine("daily")]).toEqual([1500, null]);
    expect(await next.daysInARow()).toBe(0); // The 24th has no score on its own board.

    await next.elements.leave.onclick();
    expect([next.disk.scoreroost, next.elements.top.lines, next.elements.join.hidden]).toEqual(["{}", [], false]);
  });
});

describe("the web game, in two tabs or after a reload", () => {
  it("makes one player, and removes them from the other tab", async () => {
    const { key } = await newApp("web-game", false, "web-tabs");
    const disk = {};
    const [a, b] = [await open(key, disk), await open(key, disk)];
    await a.elements.join.onclick();
    await a.roundStarts();
    later(11);
    await a.roundEnds(500);
    await b.elements.join.onclick();
    expect(b.net.sent).not.toContain("POST /players");
    expect([b.elements.join.hidden, b.elements.top.lines]).toEqual([true, [expect.stringMatching(/: 500 \(you\)$/)]]);
    // Offline in one tab, and a round in the other one: both results are answered, and the good one counts.
    await b.roundStarts();
    await a.roundStarts();
    later(11);
    a.net.down = true;
    expect(await a.roundEnds(800)).toEqual({ error: "offline" });
    expect(await b.roundEnds(600)).toMatchObject({ scores: [{ result: "refused" }, { result: "refused" }] });
    expect([JSON.parse(b.disk.scoreroost).waiting, (await b.myLine("best")).score]).toEqual([[], 800]);
    await b.elements.leave.onclick();
    expect([b.disk.scoreroost, b.elements.top.lines, a.joined()]).toEqual(["{}", [], false]);
    // A new player in one tab: the other tab lets go of the old one's token.
    a.net.down = false;
    await b.join();
    expect(await a.myLine("best")).toBeNull();
  });

  it("reads the past days once a day, and a read that comes too soon holds no score back", async () => {
    const { key } = await newApp("web-game", false, "web-reload");
    const page = await open(key);
    await page.join();
    const past = (sent: string[]) => sent.filter((one) => one.includes("?period="));
    await page.daysInARow();
    expect(past(page.net.sent)).toHaveLength(1);
    const again = await open(key, page.disk);
    expect([await again.daysInARow(), past(again.net.sent)]).toEqual([0, []]);
    again.net.slow = "/view";
    expect(await again.myLine("best")).toBeUndefined();
    await again.roundStarts();
    later(11);
    expect(await again.roundEnds(502)).toMatchObject({ scores: [{ result: "counted" }, { result: "counted" }] });
    // A write that comes too soon does wait, and the score is kept.
    again.net.slow = "/events";
    await again.roundStarts();
    later(11);
    expect(await again.roundEnds(900)).toEqual({ error: "slow_down" });
    expect(await again.send()).toEqual({ error: "pause" });
    again.net.slow = "";
    later(61);
    expect(await again.send()).toMatchObject({ scores: [{ result: "counted" }, { result: "counted" }] });
  });

  it("goes on without a storage", async () => {
    const { key } = await newApp("web-game", false, "web-refused");
    const page = await open(key, Object.freeze({}));
    expect([await page.join(), page.joined()]).toEqual([true, true]);
    expect([await page.leave(), page.joined()]).toEqual([true, false]);
  });
});

/** What an engine without a browser sends: no Origin. */
const sender = (key: string) => async (method: string, path: string, body?: string, secret?: string, event?: string) => {
  const headers = { ...(body && { "Content-Type": "application/json" }), ...(secret && { Authorization: `Bearer ${secret}` }), ...(event && { "Idempotency-Key": event }) };
  return (await worker(`${SITE}/v1/public/${key}${path}`, { method, headers, body })).json() as any;
};
/** Each call that the code names is a call of the API. */
function callsIn(found: [method: string, path: string][]) {
  const known = ALL_CALLS.map(({ method, path }) => `${method} ${path}`);
  const asked = [...new Set(found.map(([method, path]) => `${method} /v1/public/:key${path.split("?")[0]!.replace(/^\/boards\/[^/]+\//, "/boards/:board/")}`))];
  for (const one of asked) expect(known).toContain(one);
  return asked.length;
}

describe("the Unity game", () => {
  /** The fields of a class, in its order. JsonUtility writes all of them. */
  const fields = (name: string) => [...new RegExp(`class ${name}\\s*\\{([^}]*)\\}`).exec(UNITY)![1]!.matchAll(/public (?:string|long|int|bool|List<\w+>) (\w+)(?: = [^;]*)?;/g)].map(([, field]) => field!);
  const json = (name: string, values: Record<string, unknown>) => {
    expect(Object.keys(values)).toEqual(fields(name));
    return JSON.stringify(values);
  };

  it("sends requests that the API takes, and reads fields that it answers", async () => {
    expect([code("unity", "Unity, Scores.cs"), code("unity", "Unity, Game.cs")]).toEqual([UNITY.trimEnd(), UNITY_USE.trimEnd()]);
    expect(callsIn([...UNITY.matchAll(/Call\("(\w+)", "([^"]+)"/g)].map(([, method, path]) => [method!, path!]))).toBe(9);
    const { key } = await newApp("unity", true);
    const send = sender(key);
    const has = (said: object, ...names: string[]) => names.forEach((name) => (expect(said).toHaveProperty(name), expect(fields("Answer")).toContain(name)));

    const { player, secret, ...no } = await send("POST", "/players", "{}");
    expect([no, player]).toEqual([{}, expect.stringMatching(/^open-/)]);
    const round = async (score: number) => {
      const { run } = await send("POST", "/runs", json("Round", { board: "best" }), secret);
      later(11);
      const body = json("Sent", { scores: [JSON.parse(json("Score", { board: "best", score, run }))] });
      return [body, await send("POST", "/events", body, secret, "0f8fad5b-d9cb-469f-a165-70867728950e")];
    };
    const [body, counted] = await round(1500);
    has(counted, "duplicate", "scores");
    expect(counted.scores[0]).toMatchObject({ board: "best", result: "counted" });
    expect(await send("POST", "/events", body, secret, "0f8fad5b-d9cb-469f-a165-70867728950e")).toEqual({ duplicate: true });

    const list = await send("GET", "/boards/best/top?limit=10");
    has(list, "of", "list");
    for (const field of ["place", "handle", "label", "score"]) expect(list.list[0]).toHaveProperty(field);
    const { token } = await send("POST", "/player-tokens", "{}", secret);
    const mine = await send("GET", "/boards/best/view", undefined, token);
    has(mine, "place", "of", "list");
    expect(mine.list[0].me).toBe(true);
    for (const field of Object.keys(mine.list[0])) if (!["tiebreak", "period", "show", "look"].includes(field)) expect(UNITY.split("public class Line")[1]!.split("}")[0]).toContain(` ${field};`);

    // Google, with the made-up token of a test app. An empty guest is refused, and the nonce stays good.
    const { nonce } = await send("POST", "/sign-in/start", json("Begin", { provider: "google" }));
    const plain = { provider: "google", nonce, token: "test:ann" };
    expect(await send("POST", "/sign-in", json("GuestEntry", { ...plain, guest: "" }))).toMatchObject({ error: "bad_player_secret" });
    const signed = await send("POST", "/sign-in", json("GuestEntry", { ...plain, guest: secret }));
    has(signed, "player", "secret");
    expect(signed.player).toMatch(/^pl_/);
    const again = await send("POST", "/sign-in/start", json("Begin", { provider: "google" }));
    expect(await send("POST", "/sign-in", json("Entry", { ...plain, nonce: again.nonce }))).toMatchObject({ player: signed.player });
    // The guest went into the account, so their secret is worth nothing: leave() goes on.
    expect(await send("DELETE", "/player", undefined, secret)).toMatchObject({ error: "bad_player_secret" });
    has(await send("DELETE", "/player", undefined, signed.secret), "deleted");
    expect((await send("GET", "/boards/best/top?limit=10")).of).toBe(0);
  });
});

describe("the Godot game", () => {
  it("sends requests that the API takes, and reads fields that it answers", async () => {
    expect([code("godot", "Godot 4, scores.gd"), code("godot", "Godot 4, game.gd")]).toEqual([GODOT.trimEnd(), GODOT_USE.trimEnd()]);
    const named = [...GODOT.matchAll(/METHOD_(\w+), "([^"]+)"(?: \+ board \+ "([^"]+)")?/g)].map(([, method, path, rest]) => [method!, rest ? `${path}fastest${rest}` : path!] as [string, string]);
    expect(callsIn(named)).toBe(9);
    const { key, boards } = await newApp("godot");
    expect(boards).toEqual(BOARDS.godot);
    const send = sender(key);

    const { player, secret } = await send("POST", "/players", "{}");
    const codes = async (who: string) => Object.fromEntries(await Promise.all(["fastest", "runs"].map(async (board) => [board, (await send("POST", "/runs", JSON.stringify({ board }), who)).run])));
    const scores = (time: number, runs: Record<string, string>) => JSON.stringify({ scores: [{ board: "fastest", score: time, run: runs.fastest }, { board: "runs", score: 1, run: runs.runs }] });
    for (const [i, time] of [8345, 5900].entries()) {
      const runs = await codes(secret);
      later(60);
      expect(await send("POST", "/events", scores(83.45, runs), secret, `half-${i}`)).toMatchObject({ error: "bad_request" });
      expect(await send("POST", "/events", scores(time, runs), secret, randomBytes(16).toString("hex"))).toMatchObject({ duplicate: false, scores: [{ result: "counted" }, { result: "counted" }] });
    }
    const { token } = await send("POST", "/player-tokens", "{}", secret);
    const own = async (board: string) => (await send("GET", `/boards/${board}/view`, undefined, token)).list.find((line: { me?: boolean }) => line.me);
    expect([(await own("fastest")).score, (await own("runs")).score]).toEqual([5900, 2]);

    // The next page, by its cursor in the form that uri_encode() gives.
    const other = await send("POST", "/players", "{}");
    const runs = await codes(other.secret);
    later(60);
    await send("POST", "/events", scores(6100, runs), other.secret, "other");
    const first = await send("GET", "/boards/fastest/top?limit=1");
    expect(first).toMatchObject({ list: [{ place: 1, label: expect.any(String), score: 5900 }], next: expect.any(String) });
    expect(await send("GET", `/boards/fastest/top?limit=10&from=${encodeURIComponent(first.next)}`)).toMatchObject({ list: [{ place: 2, score: 6100 }], next: null });

    // A move to the device of the other guest, who is then deleted with the secret that the game kept.
    const { code: typed } = await send("POST", "/move-code", "{}", secret);
    expect(typed).toMatch(/^\w{8}$/);
    const moved = await send("POST", "/moves", JSON.stringify({ code: typed }));
    expect(moved.player).toBe(player);
    expect(await send("DELETE", "/player", undefined, other.secret)).toEqual({ deleted: true });
    // The old device goes on, and the two share their run codes.
    const old = await codes(secret);
    const fresh = await codes(moved.secret);
    later(60);
    expect(await send("POST", "/events", scores(5000, old), secret, "old")).toMatchObject({ scores: [{ reason: "run_used" }, { reason: "run_used" }] });
    expect(await send("POST", "/events", scores(5000, fresh), secret, "fresh")).toMatchObject({ scores: [{ result: "counted" }, { result: "counted" }] });
    expect(await send("DELETE", "/player", undefined, moved.secret)).toEqual({ deleted: true });
    expect(await send("POST", "/runs", JSON.stringify({ board: "fastest" }), secret)).toMatchObject({ error: "bad_player_secret" });
  });
});
