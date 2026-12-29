import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { type Actor, createApp } from "../worker/apps";
import { ADJECTIVES, BIRDS, birdName } from "../worker/bird-name";
import { theme } from "../worker/embed";
import { contrast, pick, standing } from "../worker/frame";
import { FRAME_SETTINGS } from "../worker/guide";
import { GROW, SHOWS } from "../worker/looks";
import { CARD_DAYS, D1_TABLES } from "../worker/end-dates";
import { addPublicKey, sealCard, sealPlayer } from "../worker/public-keys";
import { forgetKeys, madeStudio, secretFor } from "./agent";

const SITE = "https://scoreroost.test";
const GAME = "https://game.example";
const DAY = 86_400_000;
/** A title that would be a tag and break out of an attribute, if a page did not escape it. */
const TITLE = `<img src=x onerror=alert(1)> "Q" & 'A'`;

const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
const ask = async (path: string, init: RequestInit = {}, base = SITE) => {
  const res = await exports.default.fetch(path.startsWith("https://") ? path : `${base}${path}`, init);
  return { status: res.status, headers: res.headers, text: await res.text() };
};
const bearer = (value: string) => ({ headers: { Authorization: `Bearer ${value}` } });
const send = async (secret: string, method: string, path: string, body?: object, headers: Record<string, string> = {}) => {
  const res = await ask(`/v1${path}`, { method, headers: { ...bearer(secret).headers, ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: JSON.parse(res.text) as any };
};
const now = () => new Date().toISOString();

/** An app with a public board of 25 players, a private board, a secret key and a public key. */
async function newApp(workspace: string, origins = [GAME, "http://localhost:5173"], title = TITLE) {
  await madeStudio(workspace);
  const app = (await createApp(env.DB, actor(workspace), "Game"))!;
  const secret = await secretFor(actor(workspace), app);
  const boards = [
    { key: "open", title, mode: "best", public: true },
    { key: "shut", title: "Shut", mode: "best" },
    { key: "fast", title: "Fastest", mode: "best", order: "low", public: true },
    { key: "daily", title: "Daily", mode: "first", period: "day", public: true },
    { key: `only-${workspace}`, title: "Only here", mode: "best", public: true },
  ];
  expect((await send(secret, "POST", "/boards", { boards })).body.saved).toBe(true);
  for (const board of ["open", "shut"]) {
    const entries = Array.from({ length: 25 }, (_, i) => ({ player: `private-${workspace}-${i}`, occurred_at: now(), score: 1000 * (25 - i) }));
    expect((await send(secret, "POST", "/import", { board, entries })).body.counted).toBe(25);
  }
  const { key } = (await addPublicKey(env.DB, actor(workspace), app, { name: "website", origins })) as { key: string };
  return { app, secret, key };
}
type Made = Awaited<ReturnType<typeof newApp>>;
let mine: Made;
let theirs: Made;
let alone: Made; // Its public key has no website.
beforeAll(async () => {
  mine = await newApp("shown-mine");
  theirs = await newApp("shown-theirs");
  alone = await newApp("shown-alone", []);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const embed = (made: Made, board = "open", search = "", init: RequestInit = {}) => ask(`/embed/${made.key}/${board}${search}`, init);
const rowsOf = (text: string) => [...text.matchAll(/<tr class="([^"]*)" data-who="[^"]+">\s*<td class="place">([\d,]+)<\/td>[\s\S]*?<span class="who">([^<]+)<\/span>/g)].map(([, kind, place, name]) => ({ kind, name, place: Number(place) }));
const reasonOf = (text: string) => /<p class="code">(\w+)<\/p>/.exec(text)?.[1];
const framesOf = (headers: Headers) => /frame-ancestors ([^;]+)/.exec(headers.get("Content-Security-Policy")!)?.[1];

describe("names for players without names", () => {
  it("makes two words and a number from the handle, always the same", () => {
    expect(birdName("Tq0bXh6nRZ2a")).toBe(birdName("Tq0bXh6nRZ2a"));
    expect(birdName("Tq0bXh6nRZ2a")).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d$/);
    expect(birdName("Tq0bXh6nRZ2a")).not.toBe(birdName("Tq0bXh6nRZ2b"));
    for (const list of [ADJECTIVES, BIRDS]) expect([list.length, new Set(list).size]).toEqual([64, 64]);
    expect(ADJECTIVES.filter((word) => BIRDS.includes(word))).toEqual([]);
    expect(Math.max(...BIRDS.map((bird) => bird.length))).toBeLessThanOrEqual(11);
  });

  // 64 × 64 × 90 = 368,640 names, so about 9,860 different ones are expected from 10,000.
  it("spreads: 10,000 random handles give at least 9,000 different names", () => {
    const names = new Set(Array.from({ length: 10_000 }, () => birdName(randomBytes(9).toString("base64url"))));
    expect(names.size).toBeGreaterThanOrEqual(9000);
  });
});

describe("the colors of the embed", () => {
  const color = (css: string, name: string) => [1, 3, 5].map((i) => parseInt(new RegExp(`--${name}:(#[0-9a-f]{6})`).exec(css)![1]!.slice(i, i + 2), 16));
  const readable = (css: string) => {
    const paper = color(css, "bg");
    expect(contrast(color(css, "ink"), paper), css).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(css, "quiet"), paper), css).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(css, "ink"), color(css, "me")), css).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(css, "egg"), paper), css).toBeGreaterThanOrEqual(3);
    // Both sides of the shaded egg stay visible too.
    for (const side of ["egg-lit", "egg-dim"]) expect(contrast(color(css, side), paper), css).toBeGreaterThanOrEqual(2);
  };

  it("has our dark look without colors, and keeps the colors that can be read", () => {
    readable(theme({ radius: 6 }));
    expect(theme({ radius: 6 })).toContain("--bg:#150f0c;--ink:#f2eee7;");
    const own = theme({ bg: "ffffff", text: "222222", accent: "0050c0", radius: 0 });
    expect(own).toContain("--bg:#ffffff;--ink:#222222;");
    expect(own).toContain("--egg:#0050c0;");
    expect(own).toContain("--radius:0px");
  });

  it("stays readable for every color, also for a text or an accent that would vanish", () => {
    const hex = () => randomBytes(3).toString("hex");
    const grays = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0").repeat(3));
    for (const bg of grays) for (const given of [{ bg }, { bg, text: bg, accent: bg }, { bg, text: hex(), accent: hex() }]) readable(theme({ ...given, radius: 6 }));
    for (let i = 0; i < 2000; i++) readable(theme({ bg: hex(), text: i % 2 ? hex() : undefined, accent: i % 3 ? hex() : undefined, radius: 6 }));
    readable(theme({ text: "000000", radius: 6 })); // Dark text on our dark ground.
  });

  it("has a light look, and one that follows the visitor's setting in the style sheet alone", () => {
    expect(theme({ look: "dark", radius: 6 })).toBe(theme({ radius: 6 }));
    const light = theme({ look: "light", radius: 6 });
    readable(light);
    expect(light).toContain("--bg:#f2eee7;--ink:#150f0c;");
    const hex = () => randomBytes(3).toString("hex");
    const given = [{}, ...Array.from({ length: 500 }, hex).flatMap((color) => [{ bg: color }, { text: color }, { accent: color }, { bg: color, accent: hex() }])];
    for (const colors of given) {
      const [dark, ...rest] = theme({ ...colors, look: "auto", radius: 6 }).split("@media (prefers-color-scheme:light)");
      expect(rest).toHaveLength(1);
      for (const side of [dark!, rest[0]!]) readable(side);
      if ("bg" in colors) for (const side of [dark!, rest[0]!]) expect(side).toContain(`--bg:#${colors.bg};`);
      readable(theme({ ...colors, look: "light", radius: 6 }));
    }
  });

  it("takes one of four fonts, and none from another host", () => {
    expect(theme({ radius: 6, font: "ours" })).toBe(theme({ radius: 6 }));
    expect(theme({ radius: 6, font: "serif" })).toContain('--face:ui-serif, Charter, Cambria, "Times New Roman", serif;--figures:ui-serif');
    for (const font of ["system", "serif", "mono"] as const) expect(theme({ radius: 6, font, look: "auto" })).not.toMatch(/url|http|@import|@font-face/);
  });

  it("comes as a style sheet, and a value that is no color never reaches it", async () => {
    const good = await ask("/embed/theme.css?bg=FFFFFF&radius=12");
    expect([good.status, good.headers.get("Content-Type"), good.headers.get("X-Content-Type-Options")]).toEqual([200, "text/css; charset=utf-8", "nosniff"]);
    expect(good.text).toContain("--bg:#ffffff;");
    expect(good.text).toContain("--radius:12px");
    for (const search of ["?bg=red%3B%7Dbody%7Bx", "?bg=%23ffffff", "?radius=25", "?look=night", "?font=Comic%20Sans", "?font=constructor", "?logo=1", "?extra=1"]) expect((await ask(`/embed/theme.css${search}`)).text).toBe(theme({ radius: 6 }));
  });
});

describe("which lines the embed shows", () => {
  const line = (place: number, me = false) => ({ place, handle: `h${place}`, score: 100 - place, ...(me && { me }) });
  const top = (rows: number) => Array.from({ length: rows }, (_, i) => line(i + 1));
  const shown = (list: ReturnType<typeof line>[], near: ReturnType<typeof line>[], rows: number) => pick(list, near, rows).map(({ line, skips }) => `${skips ? "… " : ""}${line.place}${line.me ? "*" : ""}`);

  it("shows the first lines, and marks the player among them", () => {
    expect(shown(top(5), [], 5)).toEqual(["1", "2", "3", "4", "5"]);
    expect(shown(top(5), [...top(3), line(2, true), line(3), line(4)], 5)).toEqual(["1", "2*", "3", "4", "5"]);
  });

  it("gives the last lines to a player further down, between their neighbours", () => {
    const near = [...top(3), line(40), line(41), line(42, true), line(43), line(44)];
    expect(shown(top(10), near, 10)).toEqual(["1", "2", "3", "4", "5", "… 40", "41", "42*", "43", "44"]);
    expect(shown(top(3), near, 3)).toEqual(["1", "… 41", "42*"]);
    // The last of all, with nobody below.
    expect(shown(top(6), [...top(3), line(40), line(41), line(42, true)], 6)).toEqual(["1", "… 5", "6", "40", "41", "42*"]);
  });
});

describe("the embed", () => {
  it("shows a public board with bird names, and no id of the developer's", async () => {
    const { status, headers, text } = await embed(mine);
    expect(status).toBe(200);
    expect(rowsOf(text).map(({ place }) => place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rowsOf(text)[0]!.name).toMatch(/^[A-Z]\w+ [A-Z]\w+ \d\d$/);
    expect(text).toContain("25 players");
    expect(text).toContain("25,000");
    expect(text).not.toContain("private-");
    expect(text).not.toMatch(/\sstyle=|<style|<script>|\son\w+="/);
    expect(headers.get("Content-Type")).toContain("text/html");
    expect(headers.get("Cache-Control")).toBe("public, max-age=10");
    expect(headers.get("Vary")).toBe("Authorization, Sec-Fetch-Site");
    expect(headers.get("Set-Cookie")).toBe(null);
    expect(headers.get("X-Robots-Tag")).toBe("noindex");
    expect(headers.get("Content-Security-Policy")).not.toContain("unsafe");
    expect(headers.get("Content-Security-Policy")).toContain("default-src 'none'; script-src 'self'; style-src 'self'");
  });

  it("escapes the title, whatever it holds", async () => {
    const { text } = await embed(mine, "open", "?rows=3");
    expect(text).not.toContain("<img");
    expect(text).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;Q&quot; &amp; &#39;A&#39;");
  });

  it("takes the look, the number of rows and whether the title is seen", async () => {
    const { text } = await embed(mine, "open", "?rows=3&title=0&bg=ffffff&accent=0050c0&radius=0");
    expect(rowsOf(text)).toHaveLength(3);
    expect(text).toContain('<caption class="sr">');
    expect(text).toContain('href="/embed/theme.css?bg=ffffff&amp;accent=0050c0&amp;radius=0"');
    for (const wrong of ["?rows=2", "?rows=21", "?title=2", "?bg=red", "?radius=25", "?limit=5", "?look=night", "?font=arial", "?logo=2", "?logo=https://evil.example/x.png", "?show=streaks"]) {
      const said = await embed(mine, "open", wrong);
      expect([wrong, said.status, reasonOf(said.text), rowsOf(said.text).length]).toEqual([wrong, 400, "bad_request", 0]);
    }
  });

  it("names the wrong setting for the developer, and never says what was sent", async () => {
    const said = async (search: string) => /<p class="refused">([^<]+)</.exec((await embed(mine, "open", search)).text)![1];
    expect(await said("?look=zebra&rows=2")).toBe("The address of this frame has a wrong value for look, rows.");
    expect(await said("?zebra=1")).toBe("The address of this frame has a setting that it does not take.");
    expect(await said("?logo=https://zebra.example/x.png")).toBe("The address of this frame has a wrong value for logo.");
  });

  it("names who may hear its height, and only to them", async () => {
    const hears = (text: string) => /data-hears="([^"]*)"/.exec(text)?.[1];
    expect(hears((await embed(mine)).text)).toBe(`${GAME} http://localhost:5173`);
    expect(hears((await embed(mine, "open", "", { headers: { "Sec-Fetch-Site": "same-origin" } })).text)).toBe(`${SITE} ${GAME} http://localhost:5173`);
    expect(hears((await embed(alone)).text)).toBe(undefined);
    // The directory frames a board too, and gets no website of the key.
    expect(hears((await embed(mine, "open", "", { headers: { "ScoreRoost-Bird-Names": "1" } })).text)).toBe(undefined);
    const script = Object.values(import.meta.glob<string>("../public/embed.js", { eager: true, query: "?raw", import: "default" }))[0]!;
    expect(script.match(/postMessage\([^)]*\)/g)).toEqual(["postMessage(height, origin)"]);
    for (const check of ['origin !== "https://x.example"', "contentWindow === source", "Number.isInteger(data)"]) expect(GROW("https://x.example")).toContain(check);
  });

  it("has a line in the guide and the docs for each setting", async () => {
    const told = FRAME_SETTINGS.flatMap(([names]) => names.split(", ")).filter((name) => name !== "#token");
    const good: Record<string, string> = { look: "auto", bg: "ffffff", text: "000000", accent: "0050c0", font: "mono", radius: "3", logo: "1", rows: "5", title: "0", period: "2026-12-01", segment: "x", teams: "1", show: SHOWS.join(), utc_offset: "60", sample: "1" };
    expect(told.sort()).toEqual(Object.keys(good).sort());
    for (const [names, frame] of FRAME_SETTINGS) {
      for (const name of names.split(", ").filter((name) => name in good)) {
        for (const [kind, board] of [["Board", "open"], ["Progress", "+me"]] as const) {
          const wrong = (await embed(mine, board, `?${name}=${good[name]}`)).text.includes("does not take");
          expect([name, kind, wrong]).toEqual([name, kind, frame !== "Both" && frame !== kind]);
        }
      }
    }
  });

  it("puts the egg further right for a better score, also where less is better", async () => {
    for (const [player, score] of [["slow", 900], ["quick", 100]] as const) {
      expect((await send(mine.secret, "POST", "/events", { player, occurred_at: now(), scores: [{ board: "fast", score }] }, { "Idempotency-Key": player })).status).toBe(200);
    }
    const { text } = await embed(mine, "fast");
    expect([...text.matchAll(/<ellipse cx="([\d.]+)%"/g)].map(([, cx]) => Number(cx))).toEqual([97, 3]);
  });

  it("says that a board is empty, and keeps its table", async () => {
    const { status, text } = await embed(mine, "daily");
    expect(status).toBe(200);
    expect(text).toContain("No scores yet.");
    expect(text).toContain('<th scope="col">Player</th>');
    expect(text).toContain("0 players");
  });

  it("answers a private board like one that does not exist", async () => {
    const [shut, none] = [await embed(mine, "shut"), await embed(mine, "none")];
    for (const said of [shut, none]) {
      expect([said.status, reasonOf(said.text), said.headers.get("Cache-Control")]).toEqual([404, "unknown_board", "no-store"]);
      expect(said.text).not.toContain("Shut");
      expect(rowsOf(said.text)).toEqual([]);
    }
    expect(shut.text).toBe(none.text);
    const token = sealPlayer(mine.app.id, "private-shown-mine-3", 60).token;
    expect(reasonOf((await embed(mine, "shut", "", bearer(token))).text)).toBe("unknown_board");
  });

  it("shows each app only its own boards", async () => {
    expect((await embed(theirs, "only-shown-mine")).status).toBe(404);
    expect((await embed(mine, "only-shown-mine")).status).toBe(200);
    // By their public ids. Two players of two apps can get the same made-up name.
    const who = async (made: Made) => [...(await embed(made, "open", "?rows=20")).text.matchAll(/data-who="([^"]+)"/g)].map(([, id]) => id);
    const [a, b] = [await who(mine), await who(theirs)];
    expect([a.length, b.length, a.filter((id) => b.includes(id))]).toEqual([20, 20, []]);
  });

  it("lets only the websites of the key frame it, and nobody when the key has none", async () => {
    expect(framesOf((await embed(mine)).headers)).toBe(`${GAME} http://localhost:5173`);
    expect((await embed(mine)).headers.get("X-Frame-Options")).toBe(null);
    // Also a refusal can be read inside the game's page.
    expect(framesOf((await embed(mine, "shut")).headers)).toBe(`${GAME} http://localhost:5173`);
    expect(framesOf((await embed(alone)).headers)).toBe("'none'");
    expect(framesOf((await ask("/embed/sr_pk_nothing/open")).headers)).toBe("'none'");
  });

  it("leaves out an origin that would open it to more than one website", async () => {
    const wide = await newApp("shown-wide", [GAME]);
    await env.DB.prepare("UPDATE public_key SET origins_json = ? WHERE key = ?").bind(JSON.stringify(["https://*", "https://*.example", "https://a;sandbox", GAME]), wide.key).run();
    expect(framesOf((await embed(wide)).headers)).toBe(GAME);
  });

  it("keeps every other page of ours out of a frame", async () => {
    for (const path of ["/health", "/v1/boards", `/v1/public/${mine.key}/boards/open/top`, "/card/nothing", "/embed/only-a-key", "/api/door", "/nowhere"]) {
      const { headers } = await ask(path);
      expect([path, headers.get("X-Frame-Options"), framesOf(headers)]).toEqual([path, "DENY", "'none'"]);
    }
    // The pages that are files get theirs from public/_headers, and only the Worker writes the embed.
    const file = Object.values(import.meta.glob<string>("../public/_header*", { query: "?raw", import: "default", eager: true }))[0]!;
    expect(file).toMatch(/^\/\*\n {2}Content-Security-Policy:.*frame-ancestors 'none'\n(.*\n)* {2}X-Frame-Options: DENY/m);
    expect(file).not.toContain("/embed");
    const wrangler = Object.values(import.meta.glob<string>("../wrangler.app.jsonc", { query: "?raw", import: "default", eager: true }))[0]!;
    for (const path of ['"/embed/*"', '"/card/*"']) expect(wrangler).toMatch(new RegExp(`"run_worker_first": \\[.*${path.replace(/[*/]/g, "\\$&")}`));
  });

  it("shows a player their own line for a token, and never keeps that answer", async () => {
    const token = sealPlayer(mine.app.id, "private-shown-mine-20", 60).token;
    const { status, headers, text } = await embed(mine, "open", "?rows=8", bearer(token));
    expect([status, headers.get("Cache-Control")]).toEqual([200, "no-store"]);
    expect(rowsOf(text).map(({ place, kind }) => `${place}${kind && ` ${kind}`}`)).toEqual(["1 podium leads", "2 podium", "3 podium", "19", "20", "21 me", "22", "23"]);
    // The places that are left out have a row of their own, right before the next one.
    expect(text).toMatch(/<tr class="skip cut"[^\n]*<\/tr><tr class="" data-who="[^"]+">\s*<td class="place">19</);
    expect(text).toContain('<span class="you">You</span>');
    expect(text).not.toContain("private-");
    // The same address without a token knows nobody.
    expect((await embed(mine, "open", "?rows=8")).text).not.toContain('class="you"');
  });

  it("lets players who share a place look the same", () => {
    const said = (look: string) => (look === "podium leads" ? "1st" : look ? "top" : "");
    const looks = (places: number[]) => places.map((place) => said(standing(places, place)));
    expect(looks([1, 2, 3, 4])).toEqual(["1st", "top", "top", ""]);
    expect(looks([1, 1, 3, 4])).toEqual(["top", "top", "top", ""]); // Nobody is first alone.
    expect(looks([1, 2, 2, 4])).toEqual(["1st", "top", "top", ""]);
    expect(looks([1, 2, 3, 3])).toEqual(["1st", "top", "", ""]); // Two share the third place, and only one would have fit.
    expect(looks([1, 1, 1, 1, 5])).toEqual(["", "", "", "", ""]);
    // Who shares a place may stand in the gap, and still counts.
    const drawn = (places: number[], me: number, rows: number) => pick(places.map((place, i) => ({ place, handle: `${i}`, ...(i === me && { me: true }) })), [], rows).map(({ line, skips, look }) => `${skips ? "gap " : ""}${line.place} ${said(look)}`.trim());
    expect(drawn([1, 1, 3, 4, 5, 6, 7, 8, 9], 6, 6)).toEqual(["1 top", "gap 5", "6", "7", "8", "9"]);
    expect(drawn([1, 2, 3, 4, 5, 6, 7, 8, 9], 6, 6)).toEqual(["1 1st", "gap 5", "6", "7", "8", "9"]);
    expect(drawn([1, 1, 1, 1, 1, 1, 1, 8, 9], 6, 6)).toEqual(["1", "gap 1", "1", "1", "8", "9"]);
  });

  it("draws the first three and the player larger, and keeps the same room with and without a gap", async () => {
    const seen = async (player: string | null) => {
      const { text } = await embed(mine, "open", "?rows=8", player === null ? {} : bearer(sealPlayer(mine.app.id, player, 60).token));
      return [text.match(/ry="7.5"/g)?.length, text.match(/<tr class="skip cut"/g)?.length ?? 0, text.match(/<tr class="skip"/g)?.length ?? 0];
    };
    // Each line has its egg, and the gradient that shades them is written once.
    expect((await embed(mine, "open", "?rows=8")).text.match(/fill="url\(#egg\)"/g)).toHaveLength(8);
    expect((await embed(mine)).text.match(/<radialGradient id="egg"/g)).toHaveLength(1);
    expect(await seen(null)).toEqual([3, 0, 0]);
    expect(await seen("private-shown-mine-20")).toEqual([4, 1, 0]);
    expect(await seen("private-shown-mine-1")).toEqual([3, 0, 1]);
    expect(await seen("private-shown-mine-6")).toEqual([4, 0, 1]);
  });

  it("refuses a token that is changed or another app's, and counts a player's reads", async () => {
    const foreign = sealPlayer(theirs.app.id, "private-shown-mine-1", 60).token;
    for (const token of [foreign, "sr_pt_nothing"]) {
      const { status, text } = await embed(mine, "open", "", bearer(token));
      expect([status, reasonOf(text), rowsOf(text).length]).toEqual([401, "bad_player_token", 0]);
    }
    vi.spyOn(env.LIMIT_PLAYER, "limit").mockResolvedValue({ success: false });
    const busy = await embed(mine, "open", "", bearer(sealPlayer(mine.app.id, "p", 60).token));
    expect([busy.status, reasonOf(busy.text)]).toEqual([429, "slow_down"]);
  });

  it("stops with a dead key or a suspended app, and takes no token over http", async () => {
    const one = await newApp("shown-states");
    expect((await embed(one)).status).toBe(200);
    expect((await ask(`/embed/${one.key}/open`, bearer("sr_pt_x"), "http://scoreroost.test")).status).toBe(403);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(one.app.id).run();
    forgetKeys();
    const stopped = await embed(one);
    expect([stopped.status, reasonOf(stopped.text), rowsOf(stopped.text).length]).toEqual([403, "suspended", 0]);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(one.app.id).run();
    await env.DB.prepare("UPDATE public_key SET revoked = 1 WHERE key = ?").bind(one.key).run();
    forgetKeys();
    const gone = await embed(one);
    expect([gone.status, reasonOf(gone.text)]).toEqual([401, "bad_public_key"]);
  });

  it("says TEST in words for a test app", async () => {
    const live = await newApp("shown-test");
    expect((await embed(live)).text).not.toContain("TEST");
    const second = (await createApp(env.DB, actor("shown-test"), "Game test"))!;
    await env.DB.prepare("UPDATE app SET test_of = ? WHERE id = ?").bind(second.id, live.app.id).run();
    forgetKeys();
    expect((await embed(live)).text).toContain("TEST board");
  });
});

const makeCard = (made: Made, player: string, board = "open", more = {}) => send(made.secret, "POST", "/cards", { player, board, ...more });
const cardOf = async (made: Made, player: string, board = "open") => {
  const { status, body } = await makeCard(made, player, board);
  expect([status, body.error]).toEqual([200, undefined]);
  expect(body.url).toMatch(/^https:\/\/scoreroost\.test\/card\/[A-Za-z0-9_-]{100,}$/);
  return body.url as string;
};

describe("how a score is shown", () => {
  it("is drawn by the embed and the card, said once by a read, and its unit is never a tag", async () => {
    const boards = [
      { key: "lap", title: "Laps", mode: "best", order: "low", public: true, shown: { as: "time", decimals: 3 } },
      { key: "odd", title: "Odd", mode: "best", public: true, shown: { decimals: 1, unit: `<b>"&` } },
    ];
    expect((await send(mine.secret, "POST", "/boards", { boards })).body.saved).toBe(true);
    for (const [board, score] of [["lap", 83_456], ["odd", 125]] as const) {
      expect((await send(mine.secret, "POST", "/import", { board, entries: [{ player: "timed", occurred_at: now(), score }] })).body.counted).toBe(1);
    }
    expect((await embed(mine, "lap")).text).toContain('<td class="score">1:23.456</td>');
    expect((await ask(await cardOf(mine, "timed", "lap"))).text).toContain("score 1:23.456.");
    for (const { text } of [await embed(mine, "odd"), await ask(await cardOf(mine, "timed", "odd"))]) {
      expect(text).toContain("12.5 &lt;b&gt;&quot;&amp;");
      expect(text).not.toContain("<b>");
    }
    const shown = { as: "time", decimals: 3, unit: null };
    expect((await send(mine.secret, "GET", "/boards/lap/top")).body).toMatchObject({ shown, list: [{ score: 83_456 }] });
    expect((await send(mine.secret, "GET", "/boards/lap/view?player=timed")).body.shown).toEqual(shown);
    expect(JSON.parse((await ask(`/v1/public/${mine.key}/boards/lap/view`)).text).shown).toEqual(shown);
    expect((await send(mine.secret, "GET", "/boards/open/top")).body.shown).toEqual({ as: "number", decimals: 0, unit: null });
  });

  it("says which time counts on a board for the last 24 hours or 7 days, on the page and on the card", async () => {
    const boards = [["hot", "last_24_hours"], ["warm", "last_7_days"]].map(([key, period]) => ({ key, title: "Hot", mode: "best", period, public: true, page: true }));
    expect((await send(mine.secret, "POST", "/boards", { boards })).body.saved).toBe(true);
    for (const board of ["hot", "warm"]) expect((await send(mine.secret, "POST", "/import", { board, entries: [{ player: "timed", occurred_at: now(), score: 7 }] })).body.counted).toBe(1);
    for (const [board, words] of [["hot", "Last 24 hours"], ["warm", "Last 7 days"]]) expect((await ask(`/b/${mine.app.id}/${board}`)).text).toContain(`<span>${words}</span>`);
    expect(rowsOf((await embed(mine, "hot")).text)).toHaveLength(1);
    // A card stays when the list has moved on, so it names its day.
    const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(Date.now());
    expect((await ask(await cardOf(mine, "timed", "hot"))).text).toContain(`24 hours to ${day}`);
    expect((await ask(await cardOf(mine, "timed", "warm"))).text).toContain(`7 days to ${day}`);
  });

  it("lists the periods of an app's own board only", async () => {
    const day = now().slice(0, 10);
    expect((await send(theirs.secret, "POST", "/events", { player: "dated", occurred_at: now(), scores: [{ board: "daily", score: 5 }] }, { "Idempotency-Key": "dated" })).status).toBe(200);
    expect((await send(theirs.secret, "GET", "/boards/daily/periods")).body).toEqual({ board: "daily", periods: [{ period: day, of: 1 }], next: null });
    expect((await send(alone.secret, "GET", "/boards/daily/periods")).body).toEqual({ board: "daily", periods: [], next: null });
    expect(await send(mine.secret, "GET", "/boards/only-shown-theirs/periods")).toMatchObject({ status: 404, body: { error: "unknown_board" } });
    expect((await send(mine.key, "GET", "/boards/daily/periods")).status).toBe(401);
  });
});

describe("score cards", () => {
  it("shows how a player stood, without their id", async () => {
    const url = await cardOf(mine, "private-shown-mine-2");
    const { status, headers, text } = await ask(url);
    expect(status).toBe(200);
    expect(text).toContain("place 3 of 25 on &lt;img");
    expect(text).toContain("score 23,000.");
    expect(text).toContain("This card shows how things stood on");
    expect(text).toContain("All time");
    expect(text).toMatch(/[A-Z]\w+ [A-Z]\w+ \d\d/);
    expect(text).not.toContain("private-");
    expect(text).not.toContain("<img");
    expect(text).not.toContain("TEST");
    expect(text).not.toMatch(/\sstyle=|<style|<script>|\son\w+="/);
    expect(headers.get("X-Robots-Tag")).toBe("noindex");
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Set-Cookie")).toBe(null);
    expect(headers.get("Content-Security-Policy")).not.toContain("unsafe");
  });

  it("does not wake the app once strangers used up their part of a limit, and still shows the card", async () => {
    const url = await cardOf(mine, "private-shown-mine-2");
    const wakes = vi.spyOn(AppObject.prototype, "privacyUrl");
    await env.DB.prepare(`UPDATE app SET limits_json = '{"requests":{"n":0,"per":"day"}}' WHERE id = ?`).bind(mine.app.id).run();
    const { status, text } = await ask(`${url}?rests`);
    await env.DB.prepare("UPDATE app SET limits_json = NULL WHERE id = ?").bind(mine.app.id).run();
    expect([status, text.includes("place 3 of 25"), wakes.mock.calls.length]).toEqual([200, true, 0]);
    await ask(url);
    expect(wakes).toHaveBeenCalled();
    wakes.mockRestore();
  });

  it("keeps the bird name for a player with a name, and makes no card of a board that the game sends to", async () => {
    expect((await send(mine.secret, "POST", "/setup", { names: true, boards: [{ key: "game", title: "Game", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true }] })).body.saved).toBe(true);
    const event = (player: string, id: string, more: object) => send(mine.secret, "POST", "/events", { player, occurred_at: now(), ...more }, { "Idempotency-Key": id });
    expect((await event("private-shown-mine-4", "named", { name: "Zebedee", scores: [{ board: "open", score: 1 }] })).body).toMatchObject({ name: { result: "set" } });
    const text = (await ask(await cardOf(mine, "private-shown-mine-4"))).text;
    expect(text).not.toContain("Zebedee");
    expect(text).toMatch(/[A-Z]\w+ [A-Z]\w+ \d\d/);
    const run = (await send(mine.secret, "POST", "/runs", { player: "in-game", board: "game" })).body.run;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    expect((await event("in-game", "g1", { scores: [{ board: "game", score: 5, run }] })).body.scores).toMatchObject([{ result: "counted" }]);
    const { status, body } = await send(mine.secret, "POST", "/cards", { player: "in-game", board: "game" });
    expect([status, body.error, body.url]).toEqual([422, "no_card", undefined]);
  });

  it("does not change after it was made, and ends when the player is deleted", async () => {
    expect((await send(mine.secret, "POST", "/events", { player: "leaver", occurred_at: now(), scores: [{ board: "shut", score: 99_999 }] }, { "Idempotency-Key": "leaver" })).status).toBe(200);
    // A card of a private board: the developer's server asked for it.
    const url = await cardOf(mine, "leaver", "shut");
    const before = (await ask(url)).text;
    expect(before).toContain("place 1 of 26 on Shut, score 99,999.");
    expect((await send(mine.secret, "POST", "/events", { player: "leaver", occurred_at: now(), scores: [{ board: "shut", score: 100_000 }] }, { "Idempotency-Key": "leaver-2" })).status).toBe(200);
    expect((await ask(url)).text).toBe(before);
    const other = await cardOf(mine, "private-shown-mine-3");
    expect((await send(mine.secret, "DELETE", `/players/leaver?occurred_at=${now()}`)).body.deleted).toBe(true);
    const gone = await ask(url);
    expect([gone.status, gone.text.includes("99,999")]).toEqual([410, false]);
    expect((await ask(other)).status).toBe(200);
    expect((await makeCard(mine, "leaver", "shut")).body.error).toBe("no_entry");
  });

  it("never lives longer than the list that ends it", () => {
    expect(CARD_DAYS).toBeLessThanOrEqual((D1_TABLES.deleted_player as { days: number }).days);
  });

  it("names the period, and refuses one that the board does not have", async () => {
    const day = now().slice(0, 10);
    expect((await send(mine.secret, "POST", "/events", { player: "today", occurred_at: now(), scores: [{ board: "daily", score: 5 }] }, { "Idempotency-Key": "today" })).status).toBe(200);
    const { body } = await makeCard(mine, "today", "daily", { period: day });
    expect((await ask(body.url)).text).toContain(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(Date.parse(day)));
    expect((await makeCard(mine, "today", "open", { period: day })).body.error).toBe("bad_period");
    expect((await makeCard(mine, "today", "daily", { period: "2020-01-01" })).body.error).toBe("no_entry");
  });

  it("makes no card of another app's player or board", async () => {
    expect((await makeCard(theirs, "private-shown-mine-2")).body.error).toBe("no_entry");
    expect((await makeCard(theirs, "private-shown-mine-2", "only-shown-mine")).body.error).toBe("unknown_board");
    expect((await send("sr_sk_nothing", "POST", "/cards", { player: "p", board: "open" })).status).toBe(401);
    expect((await send(mine.key, "POST", "/cards", { player: "p", board: "open" })).status).toBe(401);
    expect((await send(mine.secret, "POST", "/cards", { player: "p", board: "open", name: "Ann" })).body.error).toBe("bad_request");
  });

  it("ends after its days, and a changed address is no card", async () => {
    const url = await cardOf(mine, "private-shown-mine-4");
    for (const wrong of [`${url.slice(0, -4)}AAAA`, `${url.slice(0, -1)}`, `${SITE}/card/nothing`, `${SITE}/card/${"A".repeat(2000)}`]) {
      const said = await ask(wrong);
      expect([said.status, said.text.includes("There is no card at this address.")]).toEqual([404, true]);
    }
    const made = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(made + CARD_DAYS * DAY - 60_000);
    expect((await ask(url)).status).toBe(200);
    vi.setSystemTime(made + CARD_DAYS * DAY);
    const old = await ask(url);
    expect([old.status, old.text.includes("This card has ended."), old.headers.get("Cache-Control"), old.headers.get("X-Robots-Tag")]).toEqual([410, true, "no-store", "noindex"]);
    expect(old.text).not.toContain("<svg");
  });

  it("ends when the app is suspended or deleted, and says TEST for a test app", async () => {
    const one = await newApp("shown-cards");
    const url = await cardOf(one, "private-shown-cards-0");
    const second = (await createApp(env.DB, actor("shown-cards"), "Game test"))!;
    await env.DB.prepare("UPDATE app SET test_of = ? WHERE id = ?").bind(second.id, one.app.id).run();
    expect((await ask(url)).text).toContain(">TEST</text>");
    for (const status of ["suspended", "deleting"]) {
      await env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(status, one.app.id).run();
      expect((await ask(url)).status).toBe(410);
    }
    await env.DB.prepare("DELETE FROM api_key WHERE app = ?").bind(one.app.id).run();
    await env.DB.prepare("DELETE FROM public_key WHERE app = ?").bind(one.app.id).run();
    await env.DB.prepare("DELETE FROM app WHERE id = ?").bind(one.app.id).run();
    expect((await ask(url)).status).toBe(410);
  });

  /** Each of the three pictures on a card page, by its size. */
  const pictures = (text: string) => Object.fromEntries([...text.matchAll(/<svg class="card \w+" data-size="(\w+)"[\s\S]*?<\/svg>/g)].map(([all, size]) => [size!, all]));
  const said = (picture: string) => [...picture.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((found) => found[1]!);
  /** A card of made-up numbers, sealed as the server would. */
  const sealed = async (made: Made, title: string, place: number, of: number) => (await ask(`/card/${sealCard([made.app.id, Date.now(), title, "all", null, place, of, 5000, "Calm Wren 12", "nobody", { as: "number", decimals: 0, unit: null }])}`)).text;

  it("draws one player on a wire from the last place to the first, in all three sizes", async () => {
    const eggAt = (picture: string) => [...picture.matchAll(/<path class="you" d="[^"]+" transform="translate\(([\d.]+) /g)].map((found) => Number(found[1]));
    const ends = (picture: string) => /<path class="wire" d="M(\d+) \d+Q\d+ \d+ (\d+) \d+"/.exec(picture)!.slice(1).map(Number);
    for (const [place, of] of [[1, 1187], [1187, 1187], [2, 3], [1, 1], [1_000_000, 1_000_000]] as const) {
      const all = pictures(await sealed(mine, "Ends", place, of));
      expect(Object.keys(all)).toEqual(["wide", "square", "tall"]);
      for (const [size, picture] of Object.entries(all)) {
        const [last, first] = ends(picture) as [number, number];
        // One egg, and nothing else that is shaped like one. Our mark beside our name is no egg of a player.
        const drawn = picture.replace(/<path d="[^"]*" transform="[^"]* scale\([^>]*>/g, "");
        expect([size, eggAt(picture), drawn.match(/<(path|ellipse|circle)\b/g)]).toEqual([size, [of > 1 ? last + ((first - last) * (of - place)) / (of - 1) : first], ["<path", "<path"]]);
        expect(said(picture)).toContain("First place");
        expect(said(picture).includes("Last place")).toBe(of > 1);
        expect(said(picture)).toContain(of === 1 ? "of 1 player" : `of ${of.toLocaleString("en-US")} players`);
      }
    }
    expect(said(pictures(await sealed(mine, "Ends", 1, 1187)).wide!)).toContain("1st");
    expect(said(pictures(await sealed(mine, "Ends", 1187, 1187)).wide!)).toContain("1,187th");
    for (const [place, word] of [[2, "2nd"], [3, "3rd"], [11, "11th"], [112, "112th"], [122, "122nd"]] as const)
      expect(said(pictures(await sealed(mine, "Ends", place, 200)).wide!)).toContain(word);
  });

  it("escapes the title in each of the three pictures", async () => {
    const { text } = await ask(await cardOf(mine, "private-shown-mine-5"));
    expect(text).not.toContain("<img");
    for (const picture of Object.values(pictures(text))) expect(picture).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("fits a long title into each picture, on two lines or three", async () => {
    const long = await newApp("shown-long", [GAME], "W".repeat(80));
    const { text } = await ask(await cardOf(long, "private-shown-long-0"));
    const title = (picture: string) => [...picture.matchAll(/<text x="\d+" y="\d+" font-size="(\d+)" font-weight="700" [^>]*text-anchor="start"[^>]*>([^<]*)<\/text>/g)].map(([, size, line]) => [Number(size), line!] as const);
    for (const [size, font, many, most] of [["wide", 40, 2, 23], ["square", 50, 3, 20], ["tall", 60, 3, 16]] as const) {
      const lines = title(pictures(text)[size]!);
      expect([size, lines.map(([at]) => at)]).toEqual([size, Array(many).fill(font)]);
      for (const [i, [, line]] of lines.entries()) {
        expect(line).toMatch(i < many - 1 ? /^W+$/ : /^W+…$/);
        expect(line.length).toBeLessThanOrEqual(most);
      }
    }
  });
});

describe("receipts of a deletion", () => {
  const remove = (made: Made, player: string, at = now()) => send(made.secret, "DELETE", `/players/${player}?occurred_at=${at}`);
  const check = async (made: Made, receipt: string, player: string) => (await send(made.secret, "POST", "/receipts", { receipt, player })).body;

  it("says for which id we were told, and when", async () => {
    const before = Date.now();
    const { body } = await remove(mine, "private-shown-mine-24");
    expect(body).toEqual({ deleted: true, receipt: expect.stringMatching(/^sr_rc_[A-Za-z0-9_-]{100,}$/) });
    const said = await check(mine, body.receipt, "private-shown-mine-24");
    expect(said).toEqual({ fits: true, deleted_at: expect.any(String) });
    expect(Date.parse(said.deleted_at)).toBeGreaterThanOrEqual(before);
    expect(await check(mine, body.receipt, "private-shown-mine-23")).toEqual({ fits: false, deleted_at: null });
    // We were told, also about an id that we never had.
    const never = (await remove(mine, "never-here")).body;
    expect(never.deleted).toBe(false);
    expect((await check(mine, never.receipt, "never-here")).fits).toBe(true);
  });

  it("fits nothing for another app, or when it was changed", async () => {
    const { body } = await remove(mine, "private-shown-mine-22");
    const no = { fits: false, deleted_at: null };
    expect(await check(theirs, body.receipt, "private-shown-mine-22")).toEqual(no);
    for (const wrong of [`${body.receipt.slice(0, -4)}AAAA`, body.receipt.slice(6), "sr_rc_", "", sealPlayer(mine.app.id, "private-shown-mine-22", 60).token]) {
      expect(await check(mine, wrong, "private-shown-mine-22")).toEqual(no);
    }
    expect((await send("sr_sk_nothing", "POST", "/receipts", { receipt: body.receipt, player: "p" })).status).toBe(401);
  });

  it("gives no receipt when nobody was removed", async () => {
    const said = await remove(mine, "private-shown-mine-21", "2020-01-01T00:00:00Z");
    expect([said.status, said.body.error, said.body.receipt]).toEqual([409, "newer_player", undefined]);
  });
});

describe("the embed of one player's own progress", () => {
  const me = (key: string, search = "", init: RequestInit = {}) => ask(`/embed/${key}/+me${search}`, init);
  const setup = {
    streaks: [{ key: "days", title: TITLE, on: "go" }],
    currencies: [{ key: "xp", title: "XP", levels: { first: 20 }, earn: [{ on: "go", each: 10 }] }, { key: "coins", title: "Coins" }],
    goals: [
      { key: "once", title: "First go", steps: [{ on: "go", count: 1 }] },
      { key: "ten", title: "Ten goes", steps: [{ on: "go", count: 10 }] },
      { key: "hush", title: "Hush", steps: [{ on: "go", count: 99 }], secret: true },
    ],
  };
  let token: string;
  beforeAll(async () => {
    expect((await send(mine.secret, "POST", "/setup", setup)).body.saved).toBe(true);
    expect((await send(mine.secret, "POST", "/events", { player: "private-shown-mine-0", occurred_at: now(), actions: [{ name: "go" }] }, { "Idempotency-Key": "progress-1" })).status).toBe(200);
    token = sealPlayer(mine.app.id, "private-shown-mine-0", 60).token;
  });

  it("shows the player's streaks, level and goals, escaped, and is never kept", async () => {
    const { status, headers, text } = await me(mine.key, "", bearer(token));
    expect(status).toBe(200);
    expect(headers.get("Cache-Control")).toBe("no-store");
    expect(headers.get("Vary")).toContain("Authorization");
    expect(framesOf(headers)).toBe(`${GAME} http://localhost:5173`);
    for (const words of ["Your progress", "1 day", "Done today", "Level 1", "10 of 20", "First go", ">Done<", "1 of 10", "Progress · ScoreRoost"]) expect(text).toContain(words);
    // Nothing of the developer's, no secret goal, no currency without levels, and no tag from a title.
    for (const words of ["private-shown", "Hush", "Coins", "<img"]) expect(text).not.toContain(words);
    expect(text).toContain("&lt;img src=x onerror=alert(1)&gt;");
    // A day ahead of UTC or behind it, as the author of the page says.
    expect((await me(mine.key, "?utc_offset=840&bg=ffffff", bearer(token))).status).toBe(200);
    for (const wrong of ["?utc_offset=900", "?utc_offset=a", "?extra=1"]) expect(reasonOf((await me(mine.key, wrong, bearer(token))).text)).toBe("bad_request");
  });

  it("shows a quiet line without a token, and refuses another app's", async () => {
    const quiet = await me(mine.key);
    expect([quiet.status, quiet.headers.get("Cache-Control")]).toEqual([200, "no-store"]);
    expect(quiet.text).toContain("when you are signed in");
    expect(quiet.text).not.toContain("First go");
    // The token of one app opens nothing with the key of another.
    const other = await me(theirs.key, "", bearer(token));
    expect([other.status, reasonOf(other.text)]).toEqual([401, "bad_player_token"]);
    expect(other.text).not.toContain("First go");
    expect(reasonOf((await me("sr_pk_nothing")).text)).toBe("bad_public_key");
  });

  it("draws one egg for each day of a run, a ring for today while it is to do, and each step of a goal with its word", async () => {
    const two = {
      streaks: [
        { key: "days", title: "Days", on: "go" },
        { key: "later", title: "Later", on: "later" },
      ],
      goals: [{ key: "two", title: "Two", steps: [{ on: "go", count: 1 }, { on: "level_done", count: 3 }] }],
    };
    expect((await send(alone.secret, "POST", "/setup", two)).body.saved).toBe(true);
    expect((await send(alone.secret, "POST", "/events", { player: "runner", occurred_at: now(), actions: [{ name: "go" }] }, { "Idempotency-Key": "run-1" })).status).toBe(200);
    for (const [streak, run] of [["days", 20], ["later", 3]] as const) expect((await send(alone.secret, "POST", "/players/runner/streaks", { streak, run }, { "Idempotency-Key": `run-${streak}` })).status).toBe(200);
    const { text } = await me(alone.key, "", bearer(sealPlayer(alone.app.id, "runner", 60).token));
    const lines = [...text.matchAll(/<svg class="days"[\s\S]*?<\/svg>/g)].map(([line]) => [line.match(/<ellipse/g)?.length, line.match(/<circle/g)?.length ?? 0]);
    expect(lines).toEqual([[14, 0], [3, 1]]);
    for (const words of ["21 days", "last 14 shown", "Not yet today", "One egg is one day", "level done", "0 of 3", "1 of 2 steps", "One egg is one finished step"]) expect(text).toContain(words);
    // Only the finished step is an egg.
    const steps = /<ul class="steps">[\s\S]*?<\/ul>/.exec(text)![0];
    expect([steps.match(/<ellipse/g)?.length, steps.match(/<circle/g)?.length]).toEqual([1, 1]);
    expect(text).not.toMatch(/\sstyle=|<style|<script>|\son\w+="/);
    expect(text).not.toContain("runner");
  });

  it("shows the parts that the address asks for, and says which there are", async () => {
    const seen = async (show: string) => {
      const { text } = await me(mine.key, `?show=${show}`, bearer(token));
      return [text.includes("Done today"), text.includes("10 of 20"), text.includes("First go"), text.includes("Nothing to show yet.")];
    };
    expect(await seen("streaks")).toEqual([true, false, false, false]);
    expect(await seen("achievements,levels")).toEqual([false, true, true, false]);
    expect(await seen("quests")).toEqual([false, false, false, true]);
    for (const wrong of ["", "zebra", "streaks,zebra", "Streaks"]) {
      const { status, text } = await me(mine.key, `?show=${wrong}`, bearer(token));
      expect([status, reasonOf(text)]).toEqual([400, "bad_request"]);
      expect(text).toContain("show takes streaks, levels, achievements, quests, with a comma between them.");
      expect(text).not.toContain("zebra");
    }
  });

  it("shows a marked sample without a token, and the player with one", async () => {
    const sample = await me(mine.key, "?sample=1");
    expect([sample.status, sample.headers.get("Cache-Control")]).toEqual([200, "no-store"]);
    for (const words of ["Sample, not a real player", "Daily play", "Level 4", "First win", "Achievements &amp; quests"]) expect(sample.text).toContain(words);
    expect(sample.text).not.toContain("First go");
    expect(sample.text).not.toMatch(/\sstyle=|<style|<script>|\son\w+="/);
    expect((await me(mine.key, "?sample=1&show=quests")).text).not.toContain("First win");
    const real = (await me(mine.key, "?sample=1", bearer(token))).text;
    expect([real.includes("First go"), real.includes("Sample")]).toEqual([true, false]);
    expect(reasonOf((await me("sr_pk_nothing", "?sample=1")).text)).toBe("bad_public_key");
  });

  it("takes no route from a board", async () => {
    expect((await embed(mine, "+mine")).status).toBe(400);
    expect((await embed(mine, "open")).text).toContain('data-what="scores"');
  });
});
