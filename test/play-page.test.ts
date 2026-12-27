import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app as router } from "../worker/app";
import { appObject } from "../worker/app-object";
import { type App, createTestApp } from "../worker/apps";
import { PAGE_WORDS } from "../worker/sign-in-words";
import { previewOf, previewed } from "../worker/play-page";
import { PLAY_SAID, PLAY_WORDS } from "../worker/play-words";
import { forgetKeys } from "../worker/provider-token";
import { addPublicKey } from "../worker/public-keys";
import { saveSignInIds } from "../worker/sign-in-ids";
import { SITE, liveApp, madeStudio, secretFor } from "./agent";

/* The sign-in page, with its own script in a page of stubs: every press goes through the real Worker. Google, Apple and the mail service are pretended. */

const { "../public/play.js": SCRIPT, "../public/play.css": STYLE, "../wrangler.jsonc": WRANGLER } = import.meta.glob<string>(["../public/play.{js,css}", "../wrangler.jsonc"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const GOOGLE = "123456789012-pageofthenest.apps.googleusercontent.com";
const APPLE = "com.example.nest.page";
const BACK = "https://game.example/signed-in?from=play";
const PRIVACY = "https://game.example/privacy";
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

type Mail = { to: string; text: string };
let mails: Mail[] = [];
let logged: string[] = [];
let asked: string[] = []; // Every address and body that the page sent to our server.
let pair: CryptoKeyPair;
let offline = false;
beforeAll(async () => {
  pair = (await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as CryptoKeyPair;
});
beforeEach(async () => {
  forgetKeys();
  [mails, logged, asked, offline] = [[], [], [], false];
  Object.assign(env, { EMAIL: { send: async (mail: Mail) => (mails.push(mail), { messageId: "1" }) }, MAIL_FROM: "sign-in@scoreroost.test", PLAYER_MAIL_FROM: "codes@play.scoreroost.test" });
  await env.DB.batch(["verification", "spend_day"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    const { kty, n, e } = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
    return Response.json({ keys: [{ kty, n, e, kid: "one", alg: "RS256", use: "sig" }] }); // The keys of Google and Apple. Nothing else is asked, and nothing leaves.
  });
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

let n = 0;
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
const send = async (path: string, init: RequestInit = {}, ip = `10.88.${(n >> 8) & 255}.${n++ & 255}`) => {
  const ctx = createExecutionContext();
  const res = await router.fetch(new Request(SITE + path, { ...init, headers: { "Idempotency-Key": `p${n}`, "CF-Connecting-IP": ip, ...init.headers } }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};
type Game = { app: App; key: string; secret: string; workspace: string };
const PAGE = { ways: ["google", "apple", "email"], google: GOOGLE, apple: APPLE, returns: [BACK, "com.example.game:/signed-in", "http://127.0.0.1/signed-in"] };
const save = async ({ secret }: Game, setup: object) => {
  const res = await send("/v1/setup", { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(setup) });
  expect([res.status, await res.clone().text()]).toEqual([200, expect.any(String)]);
};
const SETUP = { privacy_url: PRIVACY, names: { from: "everyone" }, sign_in: { email: true, contact: "help@game.example", page: PAGE } };
async function newGame({ test = false, setup = {}, ids = { google: [GOOGLE], apple: [APPLE] }, name = "Nest" }: { test?: boolean; setup?: object; ids?: { google: string[]; apple: string[] }; name?: string } = {}): Promise<Game> {
  const workspace = `play-${++n}`;
  await madeStudio(workspace);
  await env.DB.prepare("UPDATE workspace SET player_mail = 1, name = 'Owl & Sons' WHERE id = ?").bind(workspace).run();
  await saveSignInIds(env.DB, actorOf(workspace), { google: [], apple: [] }, ids);
  let { app } = await liveApp(actorOf(workspace), { name });
  if (test) app = (await createTestApp(env, actorOf(workspace), app)) as App;
  const { key } = (await addPublicKey(env.DB, actorOf(workspace), app, { name: "game", origins: ["https://game.example"] })) as { key: string };
  const game = { app, key, secret: await secretFor(actorOf(workspace), app), workspace };
  await save(game, { ...SETUP, ...setup });
  return game;
}

/* ---- A browser of stubs. It knows ids, and what the script does with them. ---- */

const plain = (text: string) => text.replace(/<[^>]*>/g, "").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").trim();
class Thing {
  hidden: boolean;
  textContent: string;
  value = "";
  href: string;
  disabled = false;
  tagName: string;
  dataset: Record<string, string> = {};
  at: Record<string, string> = {};
  children: Thing[] = [];
  constructor(tag: string, attributes = "", inner = "") {
    this.tagName = tag.toUpperCase();
    for (const [, name, value] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) this.at[name!] = plain(value ?? "");
    for (const [name, value] of Object.entries(this.at)) if (name.startsWith("data-")) this.dataset[name.slice(5)] = value;
    this.hidden = "hidden" in this.at;
    this.href = this.at.href ?? "";
    this.textContent = plain(inner);
  }
  focus() {}
  checkValidity() { return /^\S+@\S+\.\S+$/.test(this.value.trim()); }
  setAttribute(name: string, value: string) { this.at[name] = value; }
  getAttribute(name: string) { return this.at[name] ?? null; }
  removeAttribute(name: string) { delete this.at[name]; }
  replaceChildren(...all: Thing[]) { this.children = all; }
}
function pageFrom(html: string) {
  const ids = new Map<string, Thing>();
  for (const { 0: open, 1: tag, 2: before, 3: id, 4: after, index } of html.matchAll(/<(\w+)([^>]*?) id="([\w-]+)"([^>]*)>/g)) {
    const from = index + open.length;
    ids.set(id!, new Thing(tag!, `${before}${after}`, html.slice(from, Math.max(from, html.indexOf(`</${tag}>`, from)))));
  }
  return { html, ids, getElementById: (id: string) => ids.get(id) ?? null, documentElement: { lang: "", dir: "" }, title: "", body: undefined as unknown };
}
class Browser {
  kept = new Map<string, string>();
  href = "";
  left: string[] = []; // Where the page went.
  heard: Record<string, (event: any) => void> = {};
  now = pageFrom("");
  ip = `10.99.${(n >> 8) & 255}.${n++ & 255}`;
  ahead = 0; // How far the clock of this device is ahead of ours, in milliseconds.
  stopped = 0; // Presses that did not do what a link does.

  async open(path: string) {
    this.href = SITE + path;
    this.now = pageFrom(await (await send(path.split("#")[0]!, {}, this.ip)).text());
    this.heard = {};
    const self = this;
    const document = {
      getElementById: (id: string) => self.now.getElementById(id),
      createElement: (tag: string) => new Thing(tag),
      addEventListener: (name: string, run: (event: any) => void) => void (self.heard[name] = run),
      documentElement: self.now.documentElement,
      body: { replaceWith: (next: ReturnType<typeof pageFrom>) => void (self.now = next) },
      title: "",
    };
    const location = {
      get hash() { return new URL(self.href).hash; },
      get pathname() { return new URL(self.href).pathname; },
      origin: SITE,
      assign: (url: string) => void self.left.push(url),
      reload() {},
    };
    const sessionStorage = { getItem: (k: string) => self.kept.get(k) ?? null, setItem: (k: string, v: string) => void self.kept.set(k, v), removeItem: (k: string) => void self.kept.delete(k) };
    const fetch = (path: string, init: RequestInit = {}) => {
      if (offline) return Promise.reject(new TypeError("offline"));
      asked.push(`${path} ${init.body ?? ""}`);
      const origin: Record<string, string> = (init.method ?? "GET") === "GET" ? {} : { Origin: SITE }; // As a browser does it for a page's own address.
      return send(path, { ...init, headers: { ...(init.headers as object), ...origin } }, self.ip);
    };
    const DOMParser = class { parseFromString(html: string) { const next = pageFrom(html); next.body = next; return next; } };
    const history = { replaceState: (_: unknown, __: string, to: string) => void (self.href = new URL(to, SITE).href) };
    const ahead = this.ahead;
    const Clock = class extends Date { static now() { return Date.now() + ahead; } };
    new Function("Date", "document", "location", "sessionStorage", "history", "fetch", "DOMParser", "addEventListener", SCRIPT!)(Clock, document, location, sessionStorage, history, fetch, DOMParser, () => {});
    return this;
  }
  $ = (id: string) => this.now.getElementById(id)!;
  get screen() { return [...this.now.html.matchAll(/<section id="(\w+)"/g)].map(([, id]) => id!).filter((id) => !this.$(id).hidden).join(); }
  on = (screen: string) => vi.waitFor(() => expect(this.screen).toBe(screen), { timeout: 20_000, interval: 10 });
  says = (id: string, text: string | RegExp) => vi.waitFor(() => expect(this.$(id).textContent.replace(/[\u2068\u2069]/g, "")).toMatch(text), { timeout: 20_000, interval: 10 });
  press(does: string, thing = new Thing("button")) {
    thing.dataset.do = does;
    this.heard.click!({ target: { closest: () => thing }, preventDefault: () => void this.stopped++ });
    return thing;
  }
  type(does: string, id: string, value: string) {
    this.$(id).value = value;
    const form = new Thing("form");
    form.dataset.do = does;
    this.heard.submit!({ target: form, submitter: new Thing("button"), preventDefault() {} });
  }
}
const challenge = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const hashOf = (sent: Record<string, string>) => `#${new URLSearchParams(sent)}`;
const inMail = () => /^([A-Z0-9]{5}-[A-Z0-9]{5})$/m.exec(mails.at(-1)!.text)![1]!;
const b64 = (value: object | ArrayBuffer) => Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : JSON.stringify(value)).toString("base64url");
/** What Google or Apple puts after `#` when it sends the browser back. */
async function answerTo(left: string, sub = "person-1", more: Record<string, string> = {}) {
  const url = new URL(left);
  const now = Math.floor(Date.now() / 1000);
  const text = `${b64({ alg: "RS256", kid: "one" })}.${b64({ iss: url.hostname === "accounts.google.com" ? "https://accounts.google.com" : "https://appleid.apple.com", aud: url.searchParams.get("client_id"), sub, exp: now + 600, iat: now, nonce: url.searchParams.get("nonce"), email: "ann@people.example" })}`;
  return hashOf({ state: url.searchParams.get("state")!, id_token: `${text}.${b64(await crypto.subtle.sign(RSA, pair.privateKey, new TextEncoder().encode(text)))}`, ...more });
}
const moves = async ({ key }: Game, body: object) => (await send(`/v1/public/${key}/moves`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json<any>();
const players = ({ app }: Game) => runInDurableObject(appObject(env, app), ({ store }) => store.all("SELECT 1 FROM player").length);

describe("the page", () => {
  it("has strict headers, no cookie, no frame, no inline script or style, and nothing of anybody else", async () => {
    const game = await newGame();
    for (const path of [`/play/${game.key}`, `/play/${game.key}/delete`, "/play/back", "/play/sr_pk_nobody"]) {
      const res = await send(path);
      const html = await res.text();
      expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      expect(["X-Frame-Options", "Referrer-Policy", "X-Robots-Tag", "Cache-Control", "X-Content-Type-Options", "Set-Cookie"].map((name) => res.headers.get(name))).toEqual(["DENY", "no-referrer", "noindex", "no-store", "nosniff", null]);
      expect(html.match(/<script[^>]*>[^<]*/g)).toEqual(['<script type="module" src="/play.js">']);
      expect(html).not.toMatch(/<style|\sstyle=|\son\w+=/);
      for (const [, src] of html.matchAll(/(?:src|<link[^>]*href)="([^"]*)"/g)) expect(src).toMatch(/^\/(play\.|embed\/theme\.css)|^https:\/\/scoreroost\.test\/picture\//);
    }
    expect(STYLE).not.toMatch(/https?:|@import/);
    expect(WRANGLER).toMatch(/"run_worker_first": \[.*"\/play\/\*"/);
  });

  it("names the game, its notice and its contact on every page of it, and writes names as text", async () => {
    const name = 'A <b>&"x" very long name of a game that goes on';
    const game = await newGame({ name });
    for (const path of ["", "/delete"]) {
      const html = await (await send(`/play/${game.key}${path}`)).text();
      expect(html).not.toContain("<b>&");
      expect(plain(html)).toContain(name);
      expect(html).toContain(`href="${PRIVACY}"`);
      expect(html).toContain('href="mailto:help@game.example"');
      expect(html).toContain("Made with ScoreRoost");
    }
    // A dollar sign in a name is a dollar sign.
    const cash = await newGame({ name: "Cash $$ and $& run" });
    expect(plain(await (await send(`/play/${cash.key}/delete`)).text()).replace(/[\u2068\u2069]/g, "")).toContain("Delete your account in Cash $$ and $& run");
    expect(plain(await (await send(`/play/${game.key}/delete`)).text())).toContain("Owl & Sons");
    // Closed, off or ended: the notice and the contact stay, and so does the way to delete.
    await save(game, { sign_in: { page: null } });
    await vi.waitFor(async () => expect((await send(`/play/${game.key}`)).status).toBe(404), { timeout: 15_000, interval: 500 });
    const off = await (await send(`/play/${game.key}`)).text();
    expect(off).toContain("no sign-in page right now");
    expect(off).toContain("mailto:help@game.example");
    expect(off).toContain(`/play/${game.key}/delete`);
    expect(off).not.toContain("data-play");
    const away = await send(`/play/${game.key}/delete`);
    const gone = await away.text();
    // Whoever came with Google or Apple can still prove it here.
    expect([away.status, ...["email", "google", "apple", "typed"].map((way) => gone.includes(`data-do="${way}"`))]).toEqual([200, true, true, true, true]);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    expect([(await send(`/play/${game.key}`)).status, (await send(`/play/${game.key}/delete`)).status]).toEqual([403, 200]);
    // A closed app takes no code from the game, so the page does not ask for one.
    const closed = await (await send(`/play/${game.key}/delete`)).text();
    expect([closed.includes('data-do="google"'), closed.includes('data-do="typed"'), closed.includes("if it has a button for that")]).toEqual([true, false, true]);
  }, 30_000);

  it("names the developer where there is no contact, also on the page of an app that never set it up", async () => {
    const game = await newGame({ setup: { privacy_url: null, sign_in: {} } });
    await env.DB.prepare("UPDATE workspace SET player_mail = 0 WHERE id = ?").bind(game.workspace).run();
    const html = await (await send(`/play/${game.key}/delete`)).text();
    expect(html).not.toMatch(/mailto:|bottom of this page/);
    expect(plain(html).replace(/[\u2068\u2069]/g, "")).toContain("No longer have the game? Write to Owl & Sons.");
  });

  it("sends the browser from an old address of the copy to the one of now", async () => {
    const game = await newGame();
    for (const path of [`/play/${game.key}`, `/play/${game.key}/delete`, "/play/back?a=1"]) {
      const res = await router.fetch(new Request(`https://old.example${path}`), env, createExecutionContext());
      expect([res.status, res.headers.get("Location"), res.headers.get("Cache-Control")]).toEqual([302, SITE + path, "no-store"]);
    }
  });

  it("shows a way only when its own id is in the studio's list, in the order of the developer", async () => {
    const ways = async (game: Game) => [...(await (await send(`/play/${game.key}`)).text()).matchAll(/data-do="(google|apple|email)">(?:<svg.*?<\/svg>)?<span dir="auto">Continue/gs)].map(([, way]) => way);
    const game = await newGame();
    expect(await ways(game)).toEqual(["google", "apple", "email"]);
    // The id left the list of the studio. What is left there is for a phone.
    await saveSignInIds(env.DB, actorOf(game.workspace), { google: [GOOGLE], apple: [APPLE] }, { google: ["123456789012-phoneofthenest.apps.googleusercontent.com"], apple: ["com.example.nest"] });
    expect(await ways(game)).toEqual(["email"]);
    await env.DB.prepare("UPDATE workspace SET player_mail = 0 WHERE id = ?").bind(game.workspace).run();
    const html = await (await send(`/play/${game.key}`)).text();
    expect(html).toContain("inside the game");
    expect(html).toContain('id="only"');
    // A game whose players sign in inside it only needs no way at all.
    const inside = await newGame({ setup: { sign_in: { contact: "https://game.example/help", page: { ways: [] } } } });
    expect(await (await send(`/play/${inside.key}`)).text()).toContain('id="only"');
  });

  it("takes every sentence in the developer's own words, and turns with a right-to-left title", async () => {
    expect(PAGE_WORDS).toEqual(Object.keys(PLAY_WORDS));
    for (const [word, text] of Object.entries(PLAY_WORDS)) expect([word, text.length <= 200, /[—!]|recommend/i.test(text)]).toEqual([word, true, false]);
    const words = Object.fromEntries(PAGE_WORDS.map((word) => [word, `Eigen ${word.replaceAll("_", " ")}`]));
    const game = await newGame({ setup: { sign_in: { ...SETUP.sign_in, page: { ...PAGE, words: { ...words, title: "تسجيل الدخول إلى {game}" }, look: { bg: "102030", radius: 12, look: "light" } } } } });
    const html = await (await send(`/play/${game.key}`)).text();
    expect(html).toContain('<html dir="rtl">');
    expect(html).toContain("/embed/theme.css?bg=102030&amp;look=light&amp;radius=12");
    const gone = await (await send(`/play/${game.key}/delete`)).text();
    const back = await (await send("/play/back")).text();
    const only = new Set(["inside", "lost_game", "lost_game_write", "delete_inside", "test_note", "test_label", "closed_title", "delete_bought"]);
    for (const word of PAGE_WORDS) if (word !== "title" && !only.has(word)) expect(`${html}${gone}`, word).toContain(`Eigen ${word.replaceAll("_", " ")}`);
    // What stays of a purchase after a deletion: only where somebody can have bought something, also before purchases were turned off.
    expect(gone).not.toContain("Eigen delete bought");
    const sells = await newGame({ setup: { purchases: { apple: ["com.example.game"] } } });
    expect(await (await send(`/play/${sells.key}/delete`)).text()).toContain(PLAY_WORDS.delete_bought);
    const sold = await newGame({ setup: { currencies: [{ key: "gems", title: "Gems" }], products: [{ key: "pack", title: "Pack", kind: "once", apple: "g.pack", gives: [{ currency: "gems", amount: 1 }] }], purchases: null } });
    expect(await (await send(`/play/${sold.key}/delete`)).text()).toContain(PLAY_WORDS.delete_bought);
    expect(back).toContain(PLAY_WORDS.wait);
    // Each word that the script asks for is one that it gets, and none is there for nothing.
    for (const word of Object.keys(PLAY_SAID)) expect([word, new RegExp(`"${word}"|\\.${word}\\b|\`name_`).test(SCRIPT!)]).toEqual([word, true]);
  });

  it("answers one visitor who asks too often without waking the app", async () => {
    const game = await newGame();
    const limit = vi.spyOn(env.LIMIT_PUBLIC, "limit").mockResolvedValue({ success: false });
    const res = await send(`/play/${game.key}`);
    expect([res.status, (await res.text()).includes("Too many tries")]).toEqual([429, true]);
    limit.mockRestore();
  });
});

describe("the gate of the public calls", () => {
  it("lets the copy's own address in for the calls of the page, and for no other", async () => {
    const game = await newGame();
    const ask = async (method: string, path: string, origin: string) => (await (await send(`/v1/public/${game.key}/${path}`, { method, headers: { Origin: origin, "Content-Type": "application/json" }, ...(method !== "GET" && { body: "{}" }) })).json<any>()).error;
    for (const [method, path] of [["POST", "sign-in/start"], ["POST", "sign-in/code"], ["POST", "sign-in"], ["POST", "sign-in/delete"], ["POST", "moves"], ["POST", "move-code"], ["GET", "player/name"], ["PUT", "player/name"], ["DELETE", "player"]] as const) {
      expect([path, await ask(method, path, SITE)]).not.toEqual([path, "origin_not_allowed"]);
      expect([path, await ask(method, path, "https://other.example")]).toEqual([path, "origin_not_allowed"]);
    }
    for (const [method, path] of [["GET", "player"], ["POST", "players"], ["POST", "events"], ["GET", "catalog"], ["GET", "saves"], ["POST", "sign-in/link"], ["POST", "sign-in/unlink"], ["POST", "player"]] as const) expect([path, await ask(method, path, SITE)]).toEqual([path, "origin_not_allowed"]);
  });
});

describe("a whole sign-in", () => {
  it("with a code by email: the nickname, and back into the game with one code", async () => {
    const game = await newGame();
    const { verifier, challenge: sent } = challenge();
    const page = await new Browser().open(`/play/${game.key}${hashOf({ challenge: sent, state: "of the game&x", back: BACK })}`);
    expect(page.screen).toBe("first");
    page.press("email");
    await page.on("email");
    page.type("send", "address", "not an address");
    await page.says("email-wrong", /isn’t a whole email address/);
    page.type("send", "address", " Ann@People.example ");
    await page.on("mailed");
    expect(mails.map(({ to }) => to)).toEqual(["ann@people.example"]);
    await page.says("again-word", /^Send again in \d+ s$/);
    expect(page.$("again").disabled).toBe(true);
    page.type("enter", "code", "AAAAA-AAAAA");
    await page.says("mailed-wrong", /This code is wrong/);
    page.type("enter", "code", inMail().toLowerCase());
    await page.on("name");
    page.type("save", "nickname", "not a name@x");
    await page.says("name-wrong", /letters and digits/);
    page.type("save", "nickname", "Wren");
    await page.on("done");
    expect(page.$("go-word").textContent.replace(/[\u2068\u2069]/g, "")).toBe("Go back to Nest (game.example)");
    const back = new URL(page.$("go").href);
    expect([back.origin + back.pathname, back.searchParams.get("from"), back.searchParams.get("state")]).toEqual(["https://game.example/signed-in", "play", "of the game&x"]);
    expect(page.left).toEqual([]); // It waits for the press.
    const code = back.searchParams.get("code")!;
    expect((await moves(game, { code })).error).toBe("wrong_move_code");
    const { player, secret } = await moves(game, { code, verifier });
    expect([typeof player, secret.slice(0, 6)]).toEqual(["string", "sr_ps_"]);
    // Nothing of it stays in the browser, in an address of the page or in a log.
    expect([...page.kept]).toEqual([]);
    expect(`${page.href}${logged.join()}`).not.toMatch(/ann|people|sr_ps_/i);
    page.press("account");
    await page.on("account");
    expect([page.$("called").textContent, page.$("sign-names").textContent]).toEqual(["Your nickname is Wren.", "Email"]);
  }, 60_000);

  it("goes back by the link itself, also where the clock of the device is wrong", async () => {
    const game = await newGame({ setup: { names: null } });
    for (const minutes of [0, 11, -11]) {
      mails = [];
      await env.DB.prepare("DELETE FROM verification").run();
      const page = new Browser();
      page.ahead = minutes * 60_000;
      await page.open(`/play/${game.key}${hashOf({ challenge: challenge().challenge, state: "s", back: BACK })}`);
      page.press("email");
      await page.on("email");
      page.type("send", "address", "ann@people.example");
      await page.on("mailed");
      page.type("enter", "code", inMail());
      await page.on("done");
      const before = page.stopped;
      page.press("go");
      expect(page.stopped - before, `${minutes} minutes`).toBe(0);
      page.ahead = 0;
    }
  }, 60_000);

  it.each(["google", "apple"] as const)("with %s: the answer leaves the address at once, and the entry holds no secret", async (way) => {
    const game = await newGame({ setup: { names: null } });
    const page = await new Browser().open(`/play/${game.key}${hashOf({ ...challenge(), verifier: "never kept", state: "s", back: "com.example.game:/signed-in" })}`);
    page.press(way);
    await vi.waitFor(() => expect(page.left.length).toBe(1), { timeout: 10_000 });
    const to = new URL(page.left[0]!);
    const asks = Object.fromEntries(to.searchParams);
    expect([to.origin + to.pathname, asks.response_type, asks.response_mode, asks.redirect_uri, asks.client_id]).toEqual(
      way === "google" ? ["https://accounts.google.com/o/oauth2/v2/auth", "id_token", "fragment", `${SITE}/play/back`, GOOGLE] : ["https://appleid.apple.com/auth/authorize", "code id_token", "fragment", `${SITE}/play/back`, APPLE],
    );
    const entry = JSON.parse(page.kept.get("play")!);
    expect([[...page.kept.keys()], Object.keys(entry).sort(), Object.keys(entry.game).sort()]).toEqual([["play"], ["game", "gone", "key", "nonce", "state", "way"], ["back", "challenge", "state"]]);
    expect([entry.state, entry.nonce, asks.state!.length]).toEqual([asks.state, asks.nonce, 32]);
    const answer = await answerTo(page.left[0]!, "person-1", { code: "thrown away" });
    await page.open(`/play/back${answer}`);
    expect(page.href).not.toMatch(/id_token|thrown/);
    expect([...page.kept]).toEqual([]);
    await page.on("done");
    expect(page.$("go-word").textContent).toContain("the app on this device");
    expect(page.$("go").href).toMatch(/^com\.example\.game:\/signed-in\?code=[^&]+&state=s$/);
    expect(asked.join()).not.toContain("thrown");
    expect(page.href.startsWith(`${SITE}/play/${game.key}#`)).toBe(true);
    // The same answer once more: the entry is gone, so it counts for nothing.
    await page.open(`/play/back${answer}`);
    await page.on("failed");
    expect(page.$("failed-wrong").textContent).toBe(PLAY_WORDS.nothing_open);
  }, 30_000);

  it("ends calmly when the answer is wrong, missing, refused or somebody else's", async () => {
    const game = await newGame();
    const trip = async (change: (left: string) => Promise<string> | string) => {
      const page = await new Browser().open(`/play/${game.key}`);
      page.press("google");
      await vi.waitFor(() => expect(page.left.length).toBe(1), { timeout: 10_000 });
      await page.open(`/play/back${await change(page.left[0]!)}`);
      await page.on("failed");
      expect([...page.kept]).toEqual([]);
      expect(page.$("retry").hidden).toBe(false);
      return page;
    };
    const stateOf = (left: string) => new URL(left).searchParams.get("state")!;
    for (const [change, word] of [
      [(left: string) => answerTo(left, "x", { state: "another" }), "not_ours"],
      [(left: string) => answerTo(left, "x", { state: "" }), "not_ours"],
      [() => "", "not_ours"],
      [(left: string) => hashOf({ state: stateOf(left), error: "access_denied" }), "stopped"],
      [(left: string) => hashOf({ state: stateOf(left), error: "user_cancelled_authorize" }), "stopped"],
      [(left: string) => hashOf({ state: stateOf(left), error: "<img src=x>" }), "provider_no"],
      [(left: string) => hashOf({ state: stateOf(left) }), "provider_no"],
      [(left: string) => hashOf({ state: stateOf(left), id_token: "a.b.c" }), "provider_no"],
    ] as const) {
      const page = await trip(change);
      expect(page.$("failed-wrong").textContent).toBe(PLAY_WORDS[word]);
    }
    expect(await players(game)).toBe(0);
    // A fresh start from there.
    const page = await trip(() => "");
    page.press("start");
    await page.on("first");
  }, 60_000);

  it("makes no code for an address that is not in the list, and says whose settings are wrong", async () => {
    const game = await newGame({ test: true });
    for (const sent of [{ back: "https://game.example/other", ...challenge() }, { back: BACK }, { back: "javascript:alert(1)", ...challenge() }]) {
      const page = await new Browser().open(`/play/${game.key}${hashOf(sent)}`);
      page.type("made", "made", "ann");
      await vi.waitFor(() => expect(["name", "failed"]).toContain(page.screen), { timeout: 10_000 });
      if (page.screen === "name") page.press("skip");
      await vi.waitFor(() => expect(`${page.$("name-wrong").textContent}${page.$("failed-wrong").textContent}`).toMatch(/settings of/), { timeout: 10_000 });
      expect(page.$("go").href).toBe("");
      expect(await runInDurableObject(appObject(env, game.app), ({ store }) => store.all("SELECT 1 FROM move_code").length)).toBe(0);
    }
  }, 30_000);

  it("opens the account when no game waits for an answer, and makes no code", async () => {
    const game = await newGame({ test: true, setup: { names: null } });
    const page = await new Browser().open(`/play/${game.key}`);
    page.type("made", "made", "ann");
    await page.on("account");
    expect(await runInDurableObject(appObject(env, game.app), ({ store }) => store.all("SELECT 1 FROM move_code").length)).toBe(0);
  }, 30_000);

  it("without a way back shows a code to type, and a code from the game opens the account", async () => {
    const game = await newGame({ test: true });
    const page = await new Browser().open(`/play/${game.key}#show=code`);
    expect(page.now.html).toContain(">TEST<");
    expect(page.now.html).not.toMatch(/data-do="(google|apple|email)"><span dir="auto">Continue/);
    page.type("made", "made", "ann smith");
    await page.says("first-wrong", /Use up to 32/);
    page.type("made", "made", "ann");
    await page.on("name");
    page.press("skip");
    await page.on("show");
    const code = page.$("shown").textContent;
    expect(page.$("until").textContent).toMatch(/until .*\d/);
    expect(mails).toEqual([]);
    const other = await new Browser().open(`/play/${game.key}`);
    other.press("typed");
    await other.on("typed");
    other.type("enter-typed", "typed-code", "nope");
    await other.says("typed-wrong", /Get a new one in the game/);
    other.type("enter-typed", "typed-code", code);
    await other.on("name");
    other.type("save", "nickname", "Robin");
    await other.on("account");
    expect(other.$("called").textContent).toBe("Your nickname is Robin.");
    expect(other.$("signs").hidden).toBe(true);
    // We were not told with what they sign in, so the page says what holds if it was Apple.
    other.press("leave");
    await other.on("sure");
    other.press("delete");
    await other.on("deleted");
    expect(other.$("apple-too").hidden).toBe(false);
  }, 30_000);
});

describe("a deletion on the web", () => {
  it("takes a proof, names what goes and waits for one more press", async () => {
    const game = await newGame();
    const page = await new Browser().open(`/play/${game.key}`);
    page.press("email");
    await page.on("email");
    page.type("send", "address", "ann@people.example");
    await page.on("mailed");
    page.type("enter", "code", inMail());
    await page.on("name");
    expect(await players(game)).toBe(1);
    expect(page.$("sent").textContent).toBe(PLAY_WORDS.code_sent);
    // The page and the emails are off by now. To leave is a right.
    await save(game, { sign_in: { email: false, page: null } });
    const gone = await new Browser().open(`/play/${game.key}/delete`);
    gone.press("email");
    await gone.on("email");
    gone.type("send", "address", "ann@people.example");
    await gone.on("mailed");
    expect(mails.at(-1)!.text).toContain("deletes your account");
    expect(gone.$("sent").textContent).toContain("If this address has an account in");
    gone.type("enter", "code", "AAAAA-AAAAA");
    await gone.on("sure");
    expect(await players(game)).toBe(1);
    gone.press("delete");
    await gone.on("mailed");
    expect(gone.$("mailed-wrong").textContent).toBe(PLAY_WORDS.wrong_code);
    gone.type("enter", "code", inMail());
    await gone.on("sure");
    gone.press("delete");
    await gone.on("deleted");
    expect(gone.$("apple-too").hidden).toBe(true);
    expect(await players(game)).toBe(0);
  }, 60_000);

  it("works with Apple too, says where to end the link there, and makes no player", async () => {
    const game = await newGame();
    const page = await new Browser().open(`/play/${game.key}/delete`);
    page.press("apple");
    await vi.waitFor(() => expect(page.left.length).toBe(1), { timeout: 10_000 });
    await page.open(`/play/back${await answerTo(page.left[0]!)}`);
    await page.on("sure");
    expect(new URL(page.href).pathname).toBe(`/play/${game.key}/delete`);
    expect(await players(game)).toBe(0);
    page.press("delete");
    await page.on("deleted");
    expect(page.$("apple-too").hidden).toBe(false);
    expect(await players(game)).toBe(0);
  }, 30_000);

  it("keeps what was typed when there is no connection, and goes on after it", async () => {
    const game = await newGame({ test: true });
    const page = await new Browser().open(`/play/${game.key}#show=code`);
    offline = true;
    page.type("made", "made", "ann");
    await page.says("first-wrong", /No connection/);
    offline = false;
    page.type("made", "made", page.$("made").value);
    await page.on("name");
    page.press("skip");
    await page.on("show");
    page.press("account");
    await page.on("account");
    page.press("leave");
    await page.on("sure");
    page.press("keep");
    await page.on("account");
    page.press("leave");
    await page.on("sure");
    page.press("delete");
    await page.on("deleted");
    expect(await players(game)).toBe(0);
  }, 60_000);
});

describe("the preview in the settings", () => {
  const preview = async ({ app, workspace }: Game, screen: "first" | "email" | "name", page: object, contact: string | null = "help@game.example") =>
    previewOf(env, app, "Owl & Sons", PRIVACY, previewed.parse({ contact, page, screen })).then((html) => (expect(workspace).toBeTruthy(), html));

  it("is the page itself with the settings of the form, with one screen open and no script", async () => {
    const game = await newGame();
    const now = async () => (await appObject(env, game.app).setup()).sign_in;
    const before = await now();
    const html = await preview(game, "first", { ways: ["email", "google"], look: { bg: "102030", radius: 0 }, words: { title: "Entrar <b>" } });
    expect(html).toContain('<section id="first">');
    expect(html.match(/<section id="\w+">/g)).toHaveLength(1);
    expect(html).toMatch(/theme\.css\?[^"]*bg=102030/);
    expect(html).toContain("Entrar &lt;b&gt;");
    expect(html).not.toMatch(/<script|<noscript|<b>Entrar/);
    expect(html.indexOf("Continue with email")).toBeLessThan(html.indexOf("Continue with Google"));
    expect(html).not.toContain("Continue with Apple");
    expect(await preview(game, "name", { ways: [] })).toContain('<section id="name">');
    expect(await now()).toEqual(before); // Nothing was saved.
    // The page that players open stays closed to frames.
    expect((await send(`/play/${game.key}`)).headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("refuses what a save refuses", () => {
    for (const page of [{ ways: ["steam"] }, { ways: [], returns: ["mygame:/a"] }, { ways: [], words: { title: "www.other.example" } }, { ways: [], look: { bg: "red" } }]) expect(previewed.safeParse({ page, screen: "first" }).success).toBe(false);
    expect(previewed.safeParse({ page: { ways: [] }, screen: "sure" }).success).toBe(false);
  });
});
