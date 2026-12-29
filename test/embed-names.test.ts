import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { type Actor, createApp } from "../worker/apps";
import { addPublicKey, sealPlayer } from "../worker/public-keys";
import { madeStudio, secretFor } from "./agent";

/* The frame of a board on another website, where players have public names, and the report of one. */

const SITE = "https://scoreroost.test";
const UNCHECKED = "Not checked: the game sends these scores itself.";
/** Would be a tag if a page did not escape it. The server of the developer can send no such name, so it goes straight into the object's table. */
const TAG = `<img src=x onerror=alert(1)>`;

const ask = async (path: string, init: RequestInit = {}) => {
  const res = await exports.default.fetch(`${SITE}${path}`, init);
  return { status: res.status, headers: res.headers, text: await res.text() };
};

const actor: Actor = { user: "owner of frame-names", workspace: "frame-names", role: "owner" };
let app: NonNullable<Awaited<ReturnType<typeof createApp>>>;
let key: string;
let secret: string;

const send = async (path: string, body: object, headers: Record<string, string> = {}) => {
  const res = await ask(`/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, ...headers }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
  return JSON.parse(res.text) as any;
};
const play = (player: string, score: number, name?: string) =>
  send("/events", { player, name, occurred_at: new Date().toISOString(), scores: [{ board: "best", score }], actions: [{ name: "go" }] }, { "Idempotency-Key": player });

beforeAll(async () => {
  await madeStudio(actor.workspace);
  app = (await createApp(env.DB, actor, "Game"))!;
  secret = await secretFor(actor, app);
  const boards = [
    { key: "best", title: "Best", mode: "best", public: true },
    { key: "open", title: "Open", mode: "best", public: true, unchecked: true, most: 100, run_code: true, least_seconds: 5, ties: "shared" },
  ];
  expect((await send("/boards", { boards })).saved).toBe(true);
  expect((await send("/setup", { names: true, streaks: [{ key: "days", title: "Days", on: "go" }] })).saved).toBe(true);
  // Two players with the same name, one with none, and one whose name is made a tag below.
  await play("p-ann", 40, "Ann");
  await play("p-ann-too", 30, "Ann");
  await play("p-bird", 20);
  await play("p-tag", 10, "Tagged");
  await play("p-ahmed", 1, "أحمد");
  await runSql("UPDATE player SET name_late = 1 WHERE external_id = 'p-ahmed'");
  await runSql("UPDATE player SET name = ? WHERE external_id = 'p-tag'", TAG);
  key = ((await addPublicKey(env.DB, actor, app, { name: "website", origins: ["https://game.example"] })) as { key: string }).key;
});
afterEach(() => vi.restoreAllMocks());

async function runSql(query: string, ...values: string[]) {
  return runInDurableObject(appObject(env, app), (object) => object.store.all(query, ...values));
}

const rows = (text: string) => [...text.matchAll(/data-who="([^"]+)">[\s\S]*?<span class="name">([\s\S]*?)(?:<span class="you">You<\/span>)?<\/span>\s*<svg/g)].map(([, handle, name]) => ({ handle: handle!, name: name! }));

describe("a name in the frame", () => {
  it("stands with its number in the line, escaped, and the line is keyed by the handle", async () => {
    const { status, headers, text } = await ask(`/embed/${key}/best`);
    expect(status).toBe(200);
    const lines = rows(text);
    expect(lines.map(({ name }) => name.replace(/\d{2,}/, "N"))).toEqual([
      `<bdi class="who">Ann</bdi>`, // The first one.
      `<bdi class="who">Ann</bdi><span class="tag">#N</span>`, // The number stands outside of the name, or an Arabic one would turn it.
      expect.stringMatching(/^<span class="who">[A-Z]\w+ [A-Z]\w+ N<\/span>$/),
      `<bdi class="who">&lt;img src=x onerror=alert(1)&gt;</bdi>`,
      expect.stringMatching(/^<bdi class="who">أحمد<\/bdi><span class="tag">#N<\/span>$/),
    ]);
    expect(new Set(lines.map(({ handle }) => handle)).size).toBe(5);
    // The JSON says the same, in one text for each line.
    const read = JSON.parse((await ask(`/v1/public/${key}/boards/best/top`)).text) as { list: { name?: string; tag?: number; label: string }[] };
    const [, second, , , arabic] = read.list;
    expect(read.list.map(({ name, label }) => [name, label])).toEqual([["Ann", "Ann"], ["Ann", `Ann#${second!.tag}`], [undefined, /who">(.*)<\/span>/.exec(lines[2]!.name)![1]], [TAG, TAG], ["أحمد", `أحمد#${arabic!.tag}`]]);
    expect(text).not.toContain("<img");
    expect(text).not.toContain("p-ann");
    // The button waits for public/embed.js, and the dialog stands outside the board that is drawn again.
    expect(text).toContain('<button id="report" type="button" hidden>Report a name</button>');
    expect(text.indexOf("<dialog")).toBeGreaterThan(text.indexOf("</main>"));
    expect(text).not.toContain(UNCHECKED);
    expect(headers.get("Content-Security-Policy")).toContain("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none';");
  });

  it("is a bird name, with nothing to report, where our directory asks", async () => {
    const { text } = await ask(`/embed/${key}/best`, { headers: { "ScoreRoost-Bird-Names": "1" } });
    expect(rows(text)).toHaveLength(5);
    for (const words of ["Ann", "<bdi", "img src", "Report a name", "<dialog"]) expect(text).not.toContain(words);
  });

  it("stands on the player's own progress", async () => {
    const { text } = await ask(`/embed/${key}/+me`, { headers: { Authorization: `Bearer ${sealPlayer(app.id, "p-ann", 60).token}` } });
    expect(text).toMatch(/<span class="of"><bdi class="who">Ann<\/bdi><\/span><\/h1>/);
    expect(text).not.toContain("Report a name");
  });

  it("says of a streak and a quest that the game sends to that they are not checked, and leaves out a quest that is not drawn today", async () => {
    const steps = [{ on: "round", count: 2 }];
    const quests = ["one", "two", "three"].map((key) => ({ key, title: `Quest ${key}`, steps, resets: "day", daily_draw: true }));
    const mine = [{ key: "mine", title: "Mine", on: "round", unchecked: true }];
    expect((await send("/setup", { daily_draw_size: 1, streaks: mine, goals: [...quests, { key: "ten", title: "Ten", steps, unchecked: true }] })).saved).toBe(true);
    const { text } = await ask(`/embed/${key}/+me`, { headers: { Authorization: `Bearer ${sealPlayer(app.id, "p-ann", 60).token}` } });
    expect(text.match(/Not checked: the game sends this itself\./g)).toHaveLength(2);
    expect(text.match(/data-key="[^"]*Quest /g)).toHaveLength(1);
    expect((await send("/setup", { streaks: [{ ...mine[0], off: true }], goals: [...quests, { key: "ten", title: "Ten", steps }].map((one) => ({ ...one, off: true })) })).saved).toBe(true);
  });

  it("says after the count that a marked board is not checked, also without the title", async () => {
    const { text } = await ask(`/embed/${key}/open`);
    expect(text).toContain(`<span class="of">0 players</span> <span class="unchecked">${UNCHECKED}</span></caption>`);
    const bare = await ask(`/embed/${key}/open?title=0`);
    expect(bare.text).toContain('<caption class=""><span class="title sr" dir="auto">Open</span> <span class="of sr">0 players</span>');
    expect(bare.text).toContain(UNCHECKED);
    expect((await ask(`/embed/${key}/best?title=0`)).text).toContain('<caption class="sr">');
  });
});

describe("a report of a name", () => {
  const report = (body: unknown, headers: Record<string, string> = {}, path = key) =>
    ask(`/embed/${path}/+report`, { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const marked = async () => (await appObject(env, app).reportedNames()).list.map(({ player }) => player);
  const handleOf = async (player: string) => ((await runSql("SELECT handle FROM player WHERE external_id = ?", player)) as { handle: string }[])[0]!.handle;

  it("marks the name, once, and answers the same whatever becomes of it", async () => {
    const handle = await handleOf("p-ann");
    const good = { handle, name: "Ann" };
    const limit = vi.spyOn(env.LIMIT_OPEN, "limit").mockResolvedValue({ success: true });
    // Not from our own frame, a name that does not fit, too much, or nothing that reads: no mark.
    for (const [body, headers, path] of [
      [good, { Origin: "https://evil.example" }],
      [{ handle, name: "Bob" }],
      [{ ...good, extra: 1 }],
      [{ ...good, name: "x".repeat(2000) }],
      ["{"],
      [good, {}, "sr_pk_nothing"],
    ] as [unknown, Record<string, string>?, string?][]) {
      expect(await report(body, headers, path)).toMatchObject({ status: 204, text: "" });
    }
    limit.mockResolvedValueOnce({ success: false });
    expect((await report(good)).status).toBe(204);
    expect(await marked()).toEqual([]);

    for (let i = 0; i < 3; i++) expect((await report(good, { "CF-Connecting-IP": "192.0.2.7" })).status).toBe(204);
    expect(await marked()).toEqual(["p-ann"]);
    expect(limit).toHaveBeenLastCalledWith({ key: "report name 192.0.2.7" });
    // The name still stands. Only the developer takes it away.
    expect((await ask(`/embed/${key}/best`)).text).toContain('<bdi class="who">Ann</bdi>');
  });

  it("writes nothing while writes are stopped or the app is shut", async () => {
    const good = { handle: await handleOf("p-ann-too"), name: "Ann" };
    await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('intake', 'off')").run();
    expect((await report(good)).status).toBe(204);
    await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'intake'").run();
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    expect((await report(good)).status).toBe(204);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(app.id).run();
    expect(await marked()).not.toContain("p-ann-too");
  });

  it("is promised nothing more than a look, in the words of public/embed.js", () => {
    const script = Object.values(import.meta.glob("../public/embed.js", { eager: true, query: "?raw", import: "default" }))[0] as string;
    expect(script).toContain('"Thank you. The game\'s developer will look at it."');
    expect(script).not.toMatch(/remov|delet/i);
  });
});
