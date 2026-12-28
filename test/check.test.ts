import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHECK } from "../worker/website";
import { settle } from "./hooks";

/* The check for bots in a browser, with a pretended page and a pretended Turnstile: nothing loads before somebody starts, nothing typed is lost, and a frame tells its own page only. */

type Fake = Record<string, any>;
let scripts: Fake[];
let widgets: { box: Fake; options: Fake }[];
let resets: number;
let blocked: boolean;
const box = (): Fake => ({ clientWidth: 400, cleared: 0, replaceChildren() { this.cleared++; } });
const files = import.meta.glob<Record<string, any>>(["../site/check.ts", "../site/form.ts", "../site/list-form.ts", "../site/check-frame.ts"]);
const run = (name: string) => files[`../site/${name}.ts`]!();

beforeEach(() => {
  vi.resetModules();
  [scripts, widgets, resets, blocked] = [[], [], 0, false];
  vi.stubGlobal("location", { hostname: "scoreroost.com", hash: "" });
  vi.stubGlobal("turnstile", { render: (box: Fake, options: Fake) => (widgets.push({ box, options }), "w1"), reset: () => resets++ });
  vi.stubGlobal("document", {
    createElement: () => ({ remove() {} }) as Fake,
    head: { append: (script: Fake) => (scripts.push(script), queueMicrotask(() => (blocked ? script.onerror() : script.onload()))) },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("loads nothing before the start, then one script and one widget with the name of the form", async () => {
  const { checkIn } = await run("check");
  const place = box();
  const check = checkIn(place, "contact");
  await settle();
  expect(scripts).toEqual([]);
  check.start();
  check.start();
  const token = check.take();
  await settle();
  expect(scripts.map(({ src }) => src)).toEqual(["https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]);
  expect(widgets).toHaveLength(1);
  expect(widgets[0]!.options).toMatchObject({ sitekey: CHECK.key, action: "contact", theme: "dark", size: "flexible", "refresh-expired": "auto", "response-field": false });
  expect(place.cleared).toBe(1);
  widgets[0]!.options.callback("one");
  expect(await token).toBe("one");
  // One that expired is not given out, and the next one is waited for.
  widgets[0]!.options["expired-callback"]();
  const next = check.take();
  widgets[0]!.options.callback("two");
  expect(await next).toBe("two");
  check.again();
  expect(resets).toBe(1);
  const third = check.take();
  widgets[0]!.options["error-callback"]();
  expect(await third).toBe("");
});

it("uses Cloudflare's test key on a developer's own machine, and the narrow widget in a narrow place", async () => {
  vi.stubGlobal("location", { hostname: "localhost" });
  const { checkIn } = await run("check");
  checkIn({ ...box(), clientWidth: 280 }, "list").start();
  await settle();
  expect(widgets[0]!.options).toMatchObject({ sitekey: CHECK.test, size: "compact" });
});

it("says that the script did not load, tries again at the next press, and gives up after a minute", async () => {
  const { checkIn } = await run("check");
  const check = checkIn(box(), "contact");
  blocked = true;
  expect(await check.take()).toBe(null);
  blocked = false;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const slow = check.take();
  await vi.advanceTimersByTimeAsync(60_000);
  expect([await slow, scripts.length]).toEqual(["", 2]);
});

it("says at the press that the check failed before it, and starts again after that", async () => {
  const { checkIn } = await run("check");
  const check = checkIn(box(), "contact");
  check.start();
  await settle();
  const { callback, ...said } = widgets[0]!.options;
  for (const failure of ["unsupported-callback", "error-callback"]) {
    said[failure]();
    expect(await Promise.race([check.take(), settle().then(() => "waits")]), failure).toBe("");
    check.again();
    const next = check.take();
    callback("one");
    expect(await next).toBe("one");
    check.again();
  }
  said["error-callback"]();
  callback("two"); // It got one by itself after all.
  expect(await check.take()).toBe("two");
});

/** What has the focus or the finger, by its tag. */
const at = (tag: string) => ({ target: { matches: (what: string) => what.split(", ").includes(tag) } });
/** Neither a finger that scrolls past nor the link to the privacy notice loads anything. The first field does. */
async function startsAtAField(hears: Record<string, (event: object) => unknown>) {
  for (const tag of ["input", "a", "form"]) hears.pointerdown?.(at(tag));
  for (const tag of ["a", "button"]) hears.focusin!(at(tag));
  await settle();
  expect(scripts).toEqual([]);
  hears.focusin!(at("input"));
  hears.focusin!(at("textarea"));
  await settle();
  expect(scripts).toHaveLength(1);
}

/** A page with a form, as far as site/form.ts and site/list-form.ts look at it. */
async function page(name = "form") {
  const ids = ["sent", "check", "robot", "blocked", "not-sent", "lost"];
  const answers = Object.fromEntries(ids.map((id) => [id, { id, hidden: true, focused: 0, focus() { this.focused++; } }])) as Record<string, Fake>;
  const button: Fake = { disabled: true, setAttribute() {}, removeAttribute() {} };
  const line: Fake = { textContent: "", dataset: {}, focused: 0, focus() { this.focused++; } };
  const typed: Record<string, string> = { email: "ann@studio.example", ...(name === "list-form" && { updates: "yes" }) };
  const hears: Record<string, (event: object) => unknown> = {};
  const form: Fake = { dataset: { check: "contact" }, action: "/contact/ask", hidden: false, addEventListener: (name: string, run: () => void) => (hears[name] = run), querySelector: (what: string) => ({ button, "[role=status]": line, ".robot": box() })[what] };
  Object.assign((globalThis as Fake).document, { querySelector: () => form, querySelectorAll: () => Object.values(answers), getElementById: (id: string) => (id === "said" ? line : (answers[id] ?? null)) });
  vi.stubGlobal("FormData", function () { return new Map(Object.entries(typed)); });
  await run(name);
  return { typed, button, line, form, hears, press: () => hears.submit!({ preventDefault() {} }) as Promise<void>, shown: () => ids.filter((id) => !answers[id]!.hidden), answers };
}

it("waits for the check after a press, sends by itself, and moves to the answer", async () => {
  const calls: Fake[] = [];
  vi.stubGlobal("fetch", async (url: string, { body }: Fake) => (calls.push({ url, ...Object.fromEntries(body) }), Response.json({ said: "sent" })));
  const { typed, button, line, form, hears, press, shown, answers } = await page();
  await settle();
  expect([button.disabled, scripts]).toEqual([false, []]); // Somebody who only reads gets nothing.
  await startsAtAField(hears);
  const pressed = press();
  void press(); // Twice is once.
  await settle();
  expect([line.textContent, calls]).toEqual([expect.stringMatching(/^Checking that you're not a bot\. If a box shows up for that, tick it\./), []]);
  typed.email = "anna@studio.example"; // A typo that somebody sees while the check runs.
  widgets[0]!.options.callback("one");
  await pressed;
  expect(calls).toEqual([{ url: "/contact/ask", email: "anna@studio.example", token: "one" }]);
  expect([shown(), form.hidden, answers.sent!.focused, resets]).toEqual([["sent"], true, 1, 0]);
});

it("keeps the form and asks for a new token after each other answer", async () => {
  let answer: () => Promise<Response> = async () => Response.json({ said: "robot" });
  vi.stubGlobal("fetch", () => answer());
  const { form, press, shown } = await page();
  const go = async () => {
    const pressed = press();
    await settle();
    widgets[0]?.options.callback("a-token");
    await pressed;
    expect(form.hidden).toBe(false);
    return shown();
  };
  blocked = true;
  expect(await go()).toEqual(["blocked"]);
  blocked = false;
  expect(await go()).toEqual(["robot"]);
  for (const said of ["check", "not-sent"]) {
    answer = async () => Response.json({ said });
    expect(await go()).toEqual([said]);
  }
  for (const odd of [async () => Response.json({ said: "later" }), async () => new Response("<!doctype html>"), () => Promise.reject(new TypeError("away"))]) {
    answer = odd;
    expect(await go()).toEqual(["lost"]);
  }
  expect(resets).toBe(6);
});

it("does the same on /list: nothing before a field, one join for a token, and a new token after each other answer", async () => {
  const calls: Fake[] = [];
  let list = "robot";
  vi.stubGlobal("fetch", async (url: string, { body }: Fake) => (calls.push({ url, ...Object.fromEntries(body) }), Response.json({ list })));
  const { typed, button, line, form, hears, press } = await page("list-form");
  await settle();
  expect([button.disabled, scripts]).toEqual([false, []]);
  typed.email = "ann";
  await press();
  expect([line.dataset.is, line.focused, scripts, calls]).toEqual(["bad", 1, [], []]);
  typed.email = "ann@studio.example";
  await startsAtAField(hears);
  const go = async (token: string) => {
    const pressed = press();
    void press(); // Twice is once.
    await settle();
    expect(line.dataset.is).toBe("busy");
    typed.email = "anna@studio.example";
    widgets[0]!.options.callback(token);
    await pressed;
  };
  await go("one");
  expect(calls).toMatchObject([{ url: "/list/v1/join", email: "anna@studio.example", updates: "yes", from: "website", token: "one" }]);
  expect([line.dataset.is, line.focused, form.hidden, resets]).toEqual(["bad", 2, false, 1]);
  list = "sent";
  await go("two");
  expect(calls.map(({ token }) => token)).toEqual(["one", "two"]);
  expect([line.dataset.is, line.focused, form.hidden, resets]).toEqual(["good", 3, true, 1]);
});

it("posts from the frame to the origin of its own page only", async () => {
  const posted: unknown[] = [];
  vi.stubGlobal("window", globalThis);
  const frame = async (hash: string, id = "check") => {
    vi.resetModules();
    [posted.length, widgets.length] = [0, 0];
    vi.stubGlobal("parent", { postMessage: (...said: unknown[]) => posted.push(said) });
    vi.stubGlobal("location", { hostname: "scoreroost.com", hash });
    Object.assign((globalThis as Fake).document, { getElementById: (what: string) => (what === id ? box() : null) });
    // The page waits for the token by itself, so only one that has nothing to do comes to its end.
    await Promise.race([run("check-frame"), vi.waitFor(() => expect(widgets).toHaveLength(1))]);
    await settle();
  };
  const COPY = "https://scores.example.com";
  await frame(`#${COPY}`);
  expect(widgets[0]!.options.action).toBe("list");
  widgets[0]!.options.callback("one");
  await settle();
  expect(posted).toEqual([[{ list: "here" }, COPY], [{ token: "one" }, COPY]]);
  await frame(`#${COPY}`, "closed");
  expect([posted, widgets]).toEqual([[[{ list: "closed" }, COPY]], []]);
  blocked = true;
  await frame(`#${COPY}`);
  expect(posted.at(-1)).toEqual([{ list: "blocked" }, COPY]);
  for (const to of ["", "#*", "#/", "#javascript:alert(1)", "#https://"]) {
    await frame(to);
    expect([posted, widgets], to).toEqual([[], []]);
  }
});

it("lets only the pages with a form load Cloudflare's check and only /progress show our board, and every other page keeps the shared policy", async () => {
  vi.stubEnv("WEBSITE", "1");
  const { build, headersOf } = await import("../scripts/site");
  const [shared] = Object.values(import.meta.glob<string>("../public/_*", { query: "?raw", import: "default", eager: true }));
  const files = build();
  const headers = headersOf(shared!, files);
  vi.unstubAllEnvs();
  const strict = /Content-Security-Policy: (.*)/.exec(shared!)![1]!;
  expect(strict).not.toMatch(/cloudflare|pirsch|script-src|unsafe/); // A copy loads nothing of either.
  // Every page of the website may load Pirsch's script and call the two addresses that it sends to.
  const counted = strict.replace("connect-src 'self'", "script-src 'self' https://api.pirsch.io/pa.js; connect-src 'self' https://api.pirsch.io/hit https://api.pirsch.io/event");
  const all = shared!.replace(strict, counted);
  expect(headers.startsWith(all)).toBe(true);
  const added = headers.slice(all.length);
  const every = [...added.matchAll(/^(\/.*)\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: (.*)$/gm)];
  const [board, rules] = [every.filter(([, path]) => path === "/progress"), every.filter(([, path]) => path !== "/progress")];
  expect(board.map(([, , policy]) => policy)).toEqual([counted.replace(/frame-src [^;]*/, "frame-src https://kanbanmcp.com")]);
  // The frame can run its scripts and open a link, and cannot take the reader away or show a box of the browser.
  expect(Object.keys(files).filter((path) => files[path]!.includes("https://kanbanmcp.com/embed/"))).toEqual(["progress.html"]);
  expect(files["progress.html"]).toContain('sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"');
  expect(rules.map(([, path]) => path).sort()).toEqual(["/contact", "/docs/license", "/showcase"]);
  for (const [, path, policy] of rules) expect(policy, path).toBe(counted.replace("script-src 'self'", `script-src 'self' ${CHECK.host}`).replace(/frame-src [^;]*/, `frame-src ${CHECK.host}`));
  expect(added.match(/^\//gm)).toHaveLength(4);
  for (const [path, html] of Object.entries(files)) if (path.endsWith(".html")) expect(html.includes("/form.js"), path).toBe(rules.some(([, page]) => `${page}.html` === `/${path}`));
  expect(() => headersOf("/*\n  Content-Security-Policy: default-src 'self'\n", files)).toThrow("frame-src");
});
