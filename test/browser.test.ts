import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { guide } from "../worker/guide";
import { LIST, WEBSITE } from "../worker/website";
import { Agent, Person, SITE, worker } from "./agent";

/*
 * What we leave in a browser. No page of ours has a cookie banner, because everything here is strictly necessary for something that the person asked for
 * (ePrivacy directive, article 5(3)). A new cookie, a new place in the storage or a new outside host fails here: look at the privacy notice and the consent first.
 */

/** Every cookie that the answers set, as `name; its attributes`, without the value. A cookie that ends at once is no cookie. */
function watch(person: Person) {
  const set = new Set<string>();
  const open = person.open.bind(person);
  person.open = async (url, init) => {
    const res = await open(url, init);
    for (const line of res.headers.getSetCookie()) if (!/Max-Age=0/i.test(line)) set.add(line.replace(/=[^;]*/, ""));
    return res;
  };
  return set;
}
const SESSION = "__Host-scoreroost.session_token; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax";

describe("cookies", () => {
  it("are one, and it belongs to a sign-in that the person started", async () => {
    const ann = new Person("ann@scoreroost.test");
    const set = watch(ann);
    // Looking at any page leaves nothing.
    for (const path of ["/", "/signin", "/invite", "/apps", "/api/door", "/auth/puzzle", "/api/me", "/health", "/auth/oauth2/authorize?client_id=x"]) await ann.open(path);
    expect([...set]).toEqual([]);
    await ann.signIn();
    expect([...set]).toEqual([SESSION]);
    // An agent, and everything that a person opens, add none.
    await new Agent().ask(ann);
    for (const path of ["/api/me", "/api/apps", "/api/people", "/api/account"]) await ann.open(path);
    expect([...set]).toEqual([SESSION]);
    expect([...ann.cookies.keys()]).toEqual(["__Host-scoreroost.session_token"]);
    // Signing out leaves none, and the old value opens nothing.
    const old = [...ann.cookies][0]!.join("=");
    await ann.post("/auth/sign-out", {});
    expect([...ann.cookies]).toEqual([]);
    expect((await worker(`${SITE}/api/me`, { headers: { Cookie: old } })).status).toBe(401);
  });

  it("go with the account", async () => {
    const ann = new Person("ann@scoreroost.test");
    await ann.signIn();
    const res = await ann.open("/api/account", { method: "DELETE", body: JSON.stringify({ email: ann.email }), headers: { "Content-Type": "application/json", Origin: SITE } });
    expect(await res.json()).toEqual({ deleted: true });
    expect([...ann.cookies]).toEqual([]);
  });

  it("have a new value after each sign-in, so nobody can plant one before it", async () => {
    const ann = new Person("ann@scoreroost.test");
    ann.cookies.set("__Host-scoreroost.session_token", "planted.value");
    await ann.signIn();
    const first = ann.cookies.get("__Host-scoreroost.session_token");
    expect(first).not.toContain("planted");
    await ann.signIn();
    expect(ann.cookies.get("__Host-scoreroost.session_token")).not.toBe(first);
  });

  it("never come from what runs on a customer's website, nor from the API", async () => {
    for (const path of ["/embed/sr_pk_x/board", "/embed.js", "/card/x", "/play/x", "/play/x/delete", "/play/back", "/v1/public/sr_pk_x/boards/board", "/v1/boards", "/mcp"])
      for (const method of ["GET", "POST", "OPTIONS"]) {
        const res = await worker(SITE + path, { method, headers: { Origin: "https://game.example" } });
        expect(res.headers.get("Set-Cookie"), `${method} ${path}`).toBe(null);
        expect(res.headers.get("Access-Control-Allow-Credentials"), `${method} ${path}`).toBe(null);
      }
  });
});

describe("our code", () => {
  const code = {
    ...import.meta.glob<string>(["../src/**/*.{ts,tsx,css}", "../site/**/*.{ts,tsx,css}", "../worker/**/*.ts", "../scripts/site.tsx", "../index.html"], { query: "?raw", import: "default", eager: true }),
    ...import.meta.glob<string>("../public/*.{js,css}", { query: "?raw", import: "default", eager: true }),
  };
  const lines = Object.entries(code).flatMap(([file, text]) => text.split("\n").map((line) => ({ file: file.slice(3), line: line.trim() })));

  it("is all read here", () => {
    const files = Object.keys(code);
    for (const file of ["../index.html", "../src/invite.tsx", "../src/door.tsx", "../public/embed.js", "../public/card.js", "../worker/embed.ts", "../site/home.tsx"]) expect(files).toContain(file);
    // Without `css` in vitest.config.ts a style file is an empty text here, and the checks below would find nothing in it.
    expect(files.filter((file) => !code[file]!.trim())).toEqual([]);
  });

  it("keeps two things in the browser's storage: the code of an invite until the tab closes, and one sign-in of a player until they are back from Google or Apple", () => {
    const uses = lines.filter(({ line }) => /localStorage|sessionStorage|indexedDB|cookieStore|document\.cookie|serviceWorker|navigator\.storage|\bcaches\.open|window\.name/.test(line));
    expect(uses.map(({ file, line }) => `${file}: ${line}`)).toEqual([
      // Text of samples that the docs print, for a developer's own game: the player's answer about crash reports, and the game's own memory. No page of ours runs them.
      'site/health.tsx: const ANSWER = `const saidYes = () => localStorage.getItem("crash_reports") === "yes";',
      'site/health.tsx: const answer = (yes) => localStorage.setItem("crash_reports", yes ? "yes" : "no");`;',
      'site/recipes.tsx: return memory ?? JSON.parse(localStorage.getItem("scoreroost") ?? "{}");',
      'site/recipes.tsx: localStorage.setItem("scoreroost", JSON.stringify(next));',
      // The same, for the example of a match.
      'site/rooms.tsx: state = JSON.parse(localStorage.getItem("last-stick") ?? "{}");',
      'site/rooms.tsx: localStorage.setItem("last-stick", JSON.stringify(next));',
      "src/invite.tsx: export const keptInvite = () => sessionStorage.getItem(KEPT);",
      "src/invite.tsx: const forget = () => sessionStorage.removeItem(KEPT);",
      "src/invite.tsx: sessionStorage.setItem(KEPT, hash.slice(1));",
      // Text of a sample that the docs print, for the page of a developer's own web game: what it keeps while the player signs in, until they are back. No page of ours runs it.
      'worker/guide.ts: sessionStorage.setItem("sign-in", JSON.stringify(waits)); // It goes when the player is back.',
      'worker/guide.ts: const waits = JSON.parse(sessionStorage.getItem("sign-in"));',
      'worker/guide.ts: if (said.secret || said.error === "wrong_move_code") sessionStorage.removeItem("sign-in");',
      // Text of the sample for push in a developer's own web game: it registers the worker below after the player's yes. No page of ours runs it.
      'worker/guide.ts: await navigator.serviceWorker.register("/push-worker.js");',
      "worker/guide.ts: const worker = await navigator.serviceWorker.ready;",
      'worker/guide.ts: if (!("serviceWorker" in navigator) || !("PushManager" in window) || !state.secret) return false;',
      // The code for opens and its question, for the page of a game. test/consent.test.ts runs it: nothing is kept before an answer.
      "worker/open-lines.ts: if (yes !== true || saidNo || !UNIQUE) localStorage.removeItem(COUNTED);",
      "worker/open-lines.ts: const [today, last] = [new Date().toISOString().slice(0, 10), localStorage.getItem(COUNTED)];",
      "worker/open-lines.ts: localStorage.setItem(COUNTED, today); // Before it is sent: rather counted too little than twice.",
      "worker/open-lines.ts: answer = JSON.parse(localStorage.getItem(ANSWER));",
      "worker/open-lines.ts: if (!answer) try { localStorage.removeItem(ANSWER); } catch {}",
      "worker/open-lines.ts: localStorage.setItem(ANSWER, JSON.stringify({ yes, at: new Date().toISOString().slice(0, 10), words: WORDS }));",
      // The sign-in page of a copy: one sign-in at Google or Apple. No address, code or secret is in it, and every load takes it out. test/play-page.test.ts runs it.
      "public/play.js: sessionStorage.setItem(KEPT, JSON.stringify({ key: page.key, gone: page.gone, way, nonce, state, game }));",
      "public/play.js: sessionStorage.removeItem(KEPT);",
      'public/play.js: const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");',
      "public/play.js: sessionStorage.removeItem(KEPT);",
      "public/play.js: sessionStorage.removeItem(KEPT); // Of a trip that came to nothing.",
      // Said to a developer in the file that their own web game copies. No page of ours registers it.
      'public/push-worker.js: /* Copy this file to the root of your web game, and register it there: navigator.serviceWorker.register("/push-worker.js"). It shows each push, and opens the game on a press. */',
    ]);
  });

  // The words "fingerprint, face or screen lock" tell what a passkey is. The device checks them, and nobody else sees them. src/signs.ts has the picture of one, as the sign of a passkey.
  it("reads nothing from the device that could recognise a person", () => {
    const uses = lines.filter(({ line }) => /navigator\.(userAgent|platform|plugins|languages?|hardwareConcurrency|deviceMemory|connection|sendBeacon)|screen\.(width|height|colorDepth)|getImageData|toDataURL|AudioContext|enumerateDevices|fingerprint(?!, face or screen lock|",$| or (?:the )?face stays on (?:the|your) device)/i.test(line));
    expect(uses.map(({ file, line }) => `${file}: ${line}`)).toEqual([]);
  });

  // Pirsch's script sends both from the browser, and the notice says so. Our own program needs neither.
  it("never reads the address of a website visitor or the name of their browser on our side", () => {
    const reads = lines.filter(({ file, line }) => file.startsWith("site/") && /\.get\(["'`](?:CF-Connecting-IP|X-Forwarded-For|X-Real-IP|User-Agent|Accept-Language|If-None-Match|If-Modified-Since|Cookie|Sec-CH-)/i.test(line));
    expect(reads).toEqual([]);
  });

  it("counts visits with one script of ours that decides if Pirsch's may load, and no page names anything of another host", async () => {
    expect(lines.filter(({ line }) => /api\.pirsch\.io/i.test(line)).map(({ file }) => file)).toEqual(["worker/website.ts"]);
    vi.stubEnv("WEBSITE", "1");
    vi.resetModules();
    const files = Object.entries((await import("../scripts/site")).build());
    vi.unstubAllEnvs();
    vi.resetModules();
    const pages = files.filter(([path]) => path.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(40);
    for (const [path, html] of pages) {
      // What a browser loads by itself. A link that a person follows is none of it.
      for (const [, from] of html.matchAll(/<(?:script|img|iframe|source|video|audio|embed)\b[^>]*? src="([^"]*)"/g)) expect(from, path).toMatch(/^\/(?!\/)/);
      for (const [tag] of html.matchAll(/<link\b[^>]*>/g)) if (!/rel="canonical"/.test(tag)) expect(tag, path).toMatch(/ href="\/(?!\/)/);
      for (const [, inline] of html.matchAll(/<script(?![^>]* src=)([^>]*)>/g)) expect(inline, path).toBe(' type="application/ld+json"');
      expect(html, path).not.toMatch(/pirsch\.io\/pa|http-equiv/i);
      // The list has a page for each person, and nobody looks for the page of a missing address.
      expect(html.includes('<script type="module" src="/visit.js">'), path).toBe(!["list.html", "404.html"].includes(path));
    }
  });

  it("lets a page of a copy call our mailing list and hold its check for bots, and no other address", () => {
    const [headers] = Object.values(import.meta.glob<string>("../public/_*", { query: "?raw", import: "default", eager: true }));
    const policy = /Content-Security-Policy: (.*)/.exec(headers!)![1]!;
    expect(policy).toContain(`; connect-src 'self' ${WEBSITE}/list/v1/;`);
    expect(policy).toContain(`; frame-src 'self' ${WEBSITE}${LIST.check};`);
    expect(policy.match(/https?:[^ ;]*/g)).toEqual([`${WEBSITE}/list/v1/`, `${WEBSITE}${LIST.check}`]);
    for (const path of [LIST.join, LIST.check]) expect(path).toMatch(/^\/list\/v1\/\w+$/);
  });

  it("keeps addresses for tests out of search, and not our website", () => {
    const [headers] = Object.values(import.meta.glob<string>("../public/_*", { query: "?raw", import: "default", eager: true }));
    expect(headers!.match(/^\S+\n  X-Robots-Tag: .*$/gm)).toEqual(["https://:worker.:account.workers.dev/*\n  X-Robots-Tag: noindex"]);
  });

  it("loads nothing from an outside host", () => {
    const loads = lines.filter(({ line }) => /(src|href|action)=["'{`]*https?:|\.src = |url\(["']?https?:|@import|import\(["']https?:/.test(line) && !/<a |href=\{?["'`]https?:/.test(line));
    // Pirsch on our website, which the public repo does not have. The check for bots of the forms of our website, and its frame in a copy after a press. test/check.test.ts and test/list-form.test.ts hold that neither comes before that.
    expect(loads.map(({ file, line }) => `${file}: ${line}`)).toEqual(["site/check.ts: script.src = `${CHECK.host}/turnstile/v0/api.js?render=explicit`;", ...(lines.some(({ file }) => file === "site/visit.ts") ? ["site/visit.ts: script.src = `${PIRSCH.host}/pa.js`;"] : []), "src/join-list.ts: frame.src = `${WEBSITE}${LIST.check}#${location.origin}`;"]);
    expect([...new Set(lines.filter(({ line }) => line.includes("challenges.cloudflare.com")).map(({ file }) => file))]).toEqual(["site/form-parts.tsx", "src/join-list.ts", "worker/website.ts"]);
    // A sample of the guide, for the developer's own page, loads the scripts of Google and Apple inside a press.
    const scripts = lines.filter(({ line }) => line.includes("https://accounts.google.com/gsi/client") || line.includes("appleid.auth.js"));
    expect(scripts.map(({ file, line }) => [file, line.startsWith("await Promise.all([load(")])).toEqual([["worker/guide.ts", true]]);
    expect(guide("sign_in", "https://x.example")).toMatch(/getElementById\("sign-in"\)\.onclick = async [^]{0,200}?load\("https:\/\/accounts\.google/);
    expect(env.AUTH_ORIGIN.startsWith("https:")).toBe(true);
  });
});
