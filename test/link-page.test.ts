import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { app as router } from "../worker/app";
import { appObject } from "../worker/app-object";
import { type App, createTestApp } from "../worker/apps";
import { LINK_WORDS } from "../worker/link-words";
import { saveProfile } from "../worker/profile";
import { profile } from "../worker/schemas";
import { SITE, liveApp, madeStudio, secretFor } from "./agent";
import { limitRows } from "./room";
import { LOTS } from "./social";

/* The page of an invite link: worker/link-page.ts. All names and ids are made up. */

const { "../public/link.css": STYLE, "../wrangler.app.jsonc": WRANGLER } = import.meta.glob<string>(["../public/link.css", "../wrangler.app.jsonc"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
let n = 0;
const send = async (path: string, init: RequestInit = {}, site = SITE) => {
  const ctx = createExecutionContext();
  const res = await router.fetch(new Request(site + path, { ...init, headers: { "CF-Connecting-IP": `10.89.0.${n++ & 255}`, ...init.headers } }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
const LINKS = { open: "mygame://join/{code}", web: "https://play.example.com/?invite={code}" };
type Game = { app: App; actor: ReturnType<typeof actorOf>; code: string; path: string };
const setUp = async (app: App, setup: object) => {
  const res = await send("/v1/setup", { method: "POST", headers: { Authorization: `Bearer ${await secretFor(actorOf(app.workspace), app)}`, "Content-Type": "application/json", "Idempotency-Key": `l${n++}` }, body: JSON.stringify(setup) });
  expect([res.status, await res.text()]).toEqual([200, expect.any(String)]);
};
async function newGame({ name = "Nest", links = LINKS as object, test = false, stores = {} as object }: { name?: string; links?: object; test?: boolean; stores?: object } = {}): Promise<Game> {
  const workspace = `links-${++n}`;
  await madeStudio(workspace);
  const actor = actorOf(workspace);
  let { app } = await liveApp(actor, { name });
  expect(await saveProfile(env, actor, app, profile.parse({ type: "game", name: "Nest", headline: "Build a <nest>", for_children: false, ...stores }) as never)).not.toHaveProperty("refused");
  if (test) app = (await createTestApp(env, actor, app)) as App;
  await setUp(app, { invite_links: links, privacy_url: "https://game.example/privacy" });
  const object = appObject(env, app);
  await object.record({ player: "ann-id", key: "k", at: Date.now(), name: undefined, scores: [], actions: [{ name: "x", amount: 1 }] } as never, LOTS);
  const { code } = (await object.makeInviteLink({ id: "ann-id" }, { room: "SECRETROOM" }, LOTS)) as { code: string };
  return { app, actor, code, path: `/i/${app.id}/${code}` };
}
const STORES = { platforms: [{ platform: "ios", url: "https://apps.apple.com/app/id1" }, { platform: "android", url: "https://play.google.com/store/apps/details?id=com.example.nest" }, { platform: "macos", url: null }] };

describe("the page of an invite link", () => {
  it("opens the game with the code, leads to the stores, and says nothing of who shared it", async () => {
    const { code, path, app } = await newGame({ name: "Owls </title><b>", stores: STORES });
    const res = await send(path);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain("Owls &lt;/title&gt;&lt;b&gt;");
    expect(text).not.toContain("</title><b>");
    expect(text).toContain("Build a &lt;nest&gt;");
    expect(text).toContain(`href="mygame://join/${code}"`);
    expect(text).toContain(`href="https://play.example.com/?invite=${code}"`);
    expect(text).toContain('<small dir="ltr">play.example.com</small>');
    expect(text).toContain('href="https://apps.apple.com/app/id1"');
    expect(text).toContain(`href="https://play.google.com/store/apps/details?id=com.example.nest&amp;referrer=invite%3D${code}"`);
    expect(text).toContain('href="https://game.example/privacy"');
    expect(text).toContain('property="og:title"');
    const handle = ((await appObject(env, app).player("ann-id")) as { handle: string }).handle;
    for (const word of ["ann-id", handle, "SECRETROOM", "<script", "<form"]) expect(text, word).not.toContain(word);
  });

  it("has no script, cookie or address of others that loads, and stays out of search engines and frames", async () => {
    const { path } = await newGame();
    const res = await send(path);
    const text = await res.text();
    const { headers } = res;
    expect(headers.get("Content-Security-Policy")).toBe("default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect([headers.get("Set-Cookie"), headers.get("X-Frame-Options"), headers.get("Referrer-Policy"), headers.get("Cache-Control"), headers.get("X-Robots-Tag")]).toEqual([null, "DENY", "no-referrer", "public, max-age=60", expect.stringContaining("noindex")]);
    expect(text).toContain('<meta name="robots" content="noindex">');
    expect([...text.matchAll(/(?:src|<link[^>]* href)="([^"]+)"/g)].map(([, to]) => to).every((to) => to!.startsWith("/"))).toBe(true);
    expect(STYLE).not.toMatch(/https?:|@import/);
    expect(WRANGLER).toContain('"/i/*"');
    expect((await send(path, { method: "POST" })).status).toBeGreaterThanOrEqual(400);
  });

  it("shows the code first when nothing opens the game, and takes it in small letters", async () => {
    const { code, path } = await newGame({ links: {} });
    const text = await (await send(path.toLowerCase().replace(/^\/i\/[^/]+/, path.slice(0, path.lastIndexOf("/"))))).text();
    expect(text).toContain(code);
    expect(text).toContain(LINK_WORDS.how);
    expect(text).not.toContain(LINK_WORDS.open);
  });

  it("is one and the same page for every link that doesn't work", async () => {
    const [good, other, off, gone] = [await newGame(), await newGame(), await newGame(), await newGame()];
    await setUp(off.app, { invite_links: null });
    await appObject(env, gone.app).removeInviteLink({ id: "ann-id" }, gone.code);
    const said = await Promise.all([`/i/${good.app.id}/ABCDEFGH`, `/i/${good.app.id}/x`, `/i/${good.app.id}/${other.code}`, `/i/AAAAAAAAAAAAAAAA/${good.code}`, `/i/x/${good.code}`, off.path, gone.path].map(async (path) => { const res = await send(path); return [res.status, await res.text(), res.headers.get("Cache-Control")]; }));
    for (const one of said) expect(one).toEqual([404, said[0]![1], "no-store"]);
    expect(said[0]![1]).toContain(LINK_WORDS.gone);
    expect(said[0]![1]).not.toContain("Nest");
  });

  it("marks a test app, and rests when the app or the service does", async () => {
    const test = await newGame({ test: true });
    expect(await (await send(test.path)).text()).toContain("TEST");
    const closed = await newGame();
    await limitRows(closed.app.id, 0);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(closed.app.id).run();
    const res = await send(closed.path);
    expect([res.status, await res.text()]).toEqual([expect.any(Number), expect.not.stringContaining("Nest")]);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("finds nothing of one app from another", async () => {
    const [one, two] = [await newGame(), await newGame()];
    const object = appObject(env, two.app);
    await object.record({ player: "bob", key: "k", at: Date.now(), scores: [], actions: [{ name: "x", amount: 1 }] } as never, LOTS);
    expect(await object.useInviteLink({ id: "bob" }, one.code, LOTS)).toMatchObject({ refused: "wrong_invite_code" });
    expect(await object.useInviteLink({ id: "ann-id" }, two.code, LOTS)).toMatchObject({ data: { room: "SECRETROOM" }, referral: false });
  });
});
