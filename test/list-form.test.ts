import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KINDS, WORDS, WORDS_NOW } from "../site/list-words";
import type { OpsMail } from "../worker/contract";
import { LIST, WEBSITE } from "../worker/website";
import { all, mount, one, settle, words } from "./hooks";

/* The form of our mailing list, on the desk of a copy and on /list. The website and the frame with its check for bots are pretended: no test reaches them. */

let pressed = false; // With it the hooks are stood in for, and a test can press what is drawn.
let answers: Record<string, unknown> = {};
const api = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("react", async (original) => {
  const real = await original<Record<string, any>>();
  const { hooks } = await import("./hooks");
  const either = Object.fromEntries(Object.entries(hooks).map(([name, stand]) => [name, (...args: unknown[]) => (pressed ? (stand as any)(...args) : real[name](...args))]));
  return { ...real, ...either };
});
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), api, useData: (path: string) => ({ data: answers[path], reload: async () => {} }) }));

type Call = { url: string; init: RequestInit & { credentials?: string; referrerPolicy?: string } };
let calls: Call[];
let website: (call: Call) => unknown; // A Response, or what `fetch` throws.
const json = (body: unknown, status = 200) => Response.json(body, { status });
const works = (said: unknown = { list: "sent" }) => (website = () => json(said));
/** The frame of the check: what it posts, or nothing. A test can post for it. */
type Frame = { src: string; referrerPolicy: string; contentWindow: object; there: boolean; remove: () => void };
let frames: Frame[];
let posts: unknown[];
const COPY = "https://scores.example.com";
const post = (data: unknown, { origin = WEBSITE, source = frames.at(-1)!.contentWindow } = {}) => dispatchEvent(Object.assign(new Event("message"), { data, origin, source }) as never);
const box = { append: (frame: Frame) => ((frame.there = true), posts.forEach((data) => queueMicrotask(() => post(data)))) };
const hangs = ({ init }: Call) => new Promise((_, no) => init.signal!.addEventListener("abort", () => no(init.signal!.reason)));

/** The files as they are with the list open or closed. */
async function load(open: boolean) {
  vi.resetModules();
  vi.doMock("../worker/website", async (real) => ({ ...(await real<object>()), LIST: { ...LIST, open } }));
  const from = async (files: Record<string, () => Promise<unknown>>) => (await Object.values(files)[0]!()) as Record<string, any>;
  return {
    ...(await from(import.meta.glob("../src/join-list.ts"))),
    ...(await from(import.meta.glob("../src/ops/list.tsx"))),
    ...(await from(import.meta.glob("../src/ops/setup.tsx"))),
    ...(await from(import.meta.glob("../src/ops/license.tsx"))),
  } as Record<string, any>;
}
const mail: OpsMail = { mail: { state: "works", since: 1, code: null, says: "", next: null, link: null, codes: null }, from: "a@studio.example", players_from: null, owner: "owner@studio.example", alert_to: null, alert_to_fails: null, alerts: "on", first_setup: "list", steps: ["plan", "mail", "who", "list"], tests_left: 10 };
const html = (page: unknown, props: object = {}) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page as never, props)));
const asked = { email: " Ann@Studio.example ", game: "Owl Run", link: "https://owl.example/", kinds: ["updates", "license"] };

beforeEach(() => {
  pressed = false;
  calls = [];
  api.mockClear();
  answers = { "/api/ops/settings": { run_by: "", run_by_contact: "", run_by_notice: "" }, "/api/ops/license": { state: "none", license: null, hides_name: false, name_until: null, many_players: null } };
  frames = [];
  posts = [{ list: "here" }, { token: "a-token" }];
  vi.stubGlobal("location", { origin: COPY });
  vi.stubGlobal("document", { createElement: () => (frames.push({ src: "", referrerPolicy: "", contentWindow: {}, there: false, remove() { this.there = false; } }), frames.at(-1)) });
  works();
  vi.stubGlobal("fetch", async (url: string, init: Call["init"]) => {
    calls.push({ url: String(url), init });
    return website(calls.at(-1)!);
  });
});
afterEach(() => {
  vi.doUnmock("../worker/website");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

/** The form of the desk with something typed. */
async function typed(props: object = {}, kinds: number[] = [0]) {
  const { JoinList } = await load(true);
  pressed = true;
  const view = mount(() => JoinList(props));
  const field = (label: string) => one(view.out, "Field", (props) => props.label.startsWith(label)).props;
  field("Your email").onChange("Ann@Studio.example");
  field("Your studio").onChange("Owl Run");
  for (const i of kinds) all(view.out, ({ type }) => type?.name === "Check")[i]!.props.onChange(true);
  one(view.out, "div", ({ className }) => className === "robots").props.ref.current = box;
  await settle();
  return { view, field, press: () => one(view.out, "form").props.onSubmit({ preventDefault() {} }) };
}

it("has no tick set before, no address filled in, and the words of now beside each tick", async () => {
  const { JoinList } = await load(true);
  const desk = html(JoinList);
  expect(desk).not.toMatch(/checked|owner@/);
  expect(desk).toContain('type="email"');
  for (const kind of KINDS) expect(desk).toContain(WORDS[WORDS_NOW]![kind]);
  for (const said of [WORDS[WORDS_NOW]!.only, "Nothing is sent until you press the button.", new URL(WEBSITE).host, "your IP address and the address of this copy", `href="${WEBSITE}/privacy#list"`]) expect(desk).toContain(said);
  vi.stubEnv("WEBSITE", "1");
  const page = (await import("../scripts/site")).build()["list.html"]!;
  expect(page.match(/type="checkbox"/g)).toHaveLength(3);
  expect(page).not.toMatch(/\schecked/);
  for (const kind of KINDS) expect(page).toContain(WORDS[WORDS_NOW]![kind]);
  expect(page).toContain('href="/privacy#list"');
  // Without its script the button does nothing, so no browser writes an address into the address of a page.
  expect(page).toContain('<button class="button main" disabled="">');
  expect(calls).toEqual([]);
});

it("sends nothing before the press, then the typed and ticked fields, `from` and the token only", async () => {
  const { view, press } = await typed({}, [0, 2]);
  expect([calls, frames]).toEqual([[], []]);
  press();
  await vi.waitFor(() => expect(words(view.out)).toContain("Check your inbox."));
  expect(frames).toMatchObject([{ src: `${WEBSITE}${LIST.check}#${COPY}`, referrerPolicy: "no-referrer", there: false }]);
  expect(calls.map(({ url }) => url)).toEqual([WEBSITE + LIST.join]);
  for (const { init } of calls) expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
  for (const { init } of calls) expect(init.headers).toBeUndefined(); // Else the browser would ask first.
  expect(Object.fromEntries(calls[0]!.init.body as URLSearchParams)).toEqual({ email: "Ann@Studio.example", game: "Owl Run", link: "", updates: "yes", license: "yes", from: "copy", token: "a-token", topic: "" });
  expect(api).not.toHaveBeenCalled(); // The copy itself hears nothing about it.
  view.end();
});

it("asks for a tick, an address and a whole link first, and sends nothing for that", async () => {
  const { view, field, press } = await typed({}, []);
  press();
  await settle();
  expect(words(view.out)).toContain("Choose at least one kind of email.");
  const { wrongIn } = await load(true);
  expect(wrongIn(asked)).toBeUndefined();
  expect(wrongIn({ ...asked, link: "" })).toBeUndefined();
  for (const wrong of [{ email: "" }, { email: "ann" }, { email: "a b@studio.example" }, { link: "owl.example" }, { link: "javascript:alert(1)" }, { link: "https://owl.example/a b" }]) expect(wrongIn({ ...asked, ...wrong }), JSON.stringify(wrong)).toBe(Object.keys(wrong)[0]);
  expect(wrongIn({ email: "", link: "owl.example", kinds: [] })).toBe("email"); // One at a time, from the top.

  // The sentence stands on the field that is wrong, and the keyboard goes there.
  const went: string[] = [];
  one(view.out, "form").props.ref.current = { querySelector: (which: string) => ({ focus: () => went.push(which) }) };
  all(view.out, ({ type }) => type?.name === "Check")[0]!.props.onChange(true);
  field("Your email").onChange("ann");
  await settle();
  press();
  await settle();
  expect([field("Your email").wrong, field("A public link").wrong, went]).toEqual(["Type your whole email address.", undefined, ["input[name=email]"]]);
  field("Your email").onChange("ann@studio.example");
  field("A public link").onChange("owl.example");
  await settle();
  press();
  await settle();
  expect([field("Your email").wrong, field("A public link").wrong, went.at(-1)]).toEqual([undefined, "Type the whole link, such as https://example.com, or leave it empty.", "input[name=link]"]);
  expect(all(view.out, ({ type }) => type?.name === "Wrong")).toEqual([]);
  expect(calls).toEqual([]);
  view.end();
});

it("says a plain sentence with the link when we are away, slow, closed or answer something new", async () => {
  const { joinList, checkInFrame, SAID } = await load(true);
  const join = () => joinList(WEBSITE, asked, checkInFrame(box)) as Promise<string>;
  const odd: Record<string, typeof website> = {
    away: () => Promise.reject(new TypeError("Failed to fetch")),
    broken: () => json({}, 500),
    "a refusal with a word": () => json({ list: "sent" }, 404),
    "no JSON": () => new Response("<!doctype html>"),
    nothing: () => json(null),
  };
  for (const [name, answer] of Object.entries(odd)) {
    website = answer;
    expect(await join(), name).toBe("failed");
  }
  for (const said of [{ list: "later" }, { list: "toString" }, {}, []]) expect(await (works(said), join())).toBe("failed");
  for (const said of ["sent", "check", "robot", "throwaway", "full", "closed"]) expect(await (works({ list: said }), join())).toBe(said);
  calls = [];
  for (const [last, said] of [[{ list: "closed" }, "closed"], [{ list: "robot" }, "robot"], [{ list: "blocked" }, "blocked"], [{ list: "later" }, "failed"], [{ token: 1 }, "failed"], [null, "failed"]] as const) {
    posts = [{ list: "here" }, last];
    expect(await join()).toBe(said);
  }
  expect(calls).toEqual([]); // The address never left.
  posts = [{ list: "here" }, { token: "a-token" }];
  // Slow: each request has its own end.
  const real = AbortSignal.timeout.bind(AbortSignal);
  const times = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => real(ms / 1000));
  website = hangs as typeof website;
  expect(await join()).toBe("failed");
  expect(times.mock.calls.flat()).toEqual([90_000, 10_000]);
  times.mockRestore();
  for (const [answer, said] of [[() => json({ list: "closed" }), "closed"], [odd.away!, "failed"]] as const) {
    website = answer;
    const { view, press } = await typed();
    press();
    await vi.waitFor(() => expect(words(view.out)).toContain(SAID[said]));
    expect(all(view.out, ({ type }) => type?.name === "OnWebsite")).toHaveLength(1);
    expect(one(view.out, "Button").props).toMatchObject({ busy: false, failed: true });
    view.end();
    pressed = false;
  }
});

it("says that it failed where the browser is too old for the call, and stops being busy", async () => {
  vi.spyOn(AbortSignal, "any").mockImplementation(() => { throw new TypeError("AbortSignal.any is not a function"); });
  const { SAID } = await load(true);
  const { view, press } = await typed();
  press();
  await vi.waitFor(() => expect(words(view.out)).toContain(SAID.failed));
  expect(one(view.out, "Button").props.busy).toBe(false);
  expect(calls).toEqual([]);
  view.end();
});

it("takes the word of its own frame on our website only, and gives up when no frame answers", async () => {
  const { joinList, checkInFrame } = await load(true);
  posts = [];
  let said: string | undefined;
  void joinList(WEBSITE, asked, checkInFrame(box)).then((word: string) => (said = word));
  await settle();
  post({ token: "stolen" }, { origin: "https://other.example" });
  post({ token: "stolen" }, { source: {} });
  await settle();
  expect([said, calls]).toEqual([undefined, []]);
  post({ token: "a-token" });
  await vi.waitFor(() => expect(said).toBe("sent"));
  expect((calls[0]!.init.body as URLSearchParams).get("token")).toBe("a-token");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const away = joinList(WEBSITE, asked, checkInFrame(box));
  await vi.advanceTimersByTimeAsync(10_000);
  vi.useRealTimers();
  expect([await away, frames.at(-1)!.there, calls.length]).toEqual(["failed", false, 1]);
});

it("lets the setup go on while the call hangs, and takes the press back", async () => {
  posts = [{ list: "here" }];
  const { view, press } = await typed({ skip: createElement("button", { name: "skip" }) });
  press();
  await settle();
  expect(words(view.out)).toContain("Checking that you're not a bot.");
  expect(one(view.out, "Button").props.busy).toBe(true);
  expect(one(view.out, "button").props).toEqual({ name: "skip" }); // Nothing turned it off.
  press();
  await settle();
  expect(frames).toHaveLength(1); // One try at a time.
  expect(frames[0]!.there).toBe(true);
  view.end();
  expect(frames[0]!.there).toBe(false);
  await settle();
  expect(calls).toEqual([]);
});

it("is the last of four steps and a part of the page License while the list is open, and nowhere while it is closed", async () => {
  const open = await load(true);
  const step = (it: Record<string, any>, name: string) => html(it.Setup, { it: { ...mail, steps: it === open ? mail.steps : mail.steps.slice(0, 3) }, step: name, reload: async () => {} });
  for (const said of ["Four short steps.", "News from ScoreRoost", "Put me on the list", "Skip for now"]) expect(step(open, "list")).toContain(said);
  expect(step(open, "who")).toContain("Save and go on");
  expect(html(open.License)).toContain("Put me on the list");
  expect(html(open.License)).not.toContain("Skip for now");
  const closed = await load(false);
  expect(step(closed, "who")).toContain("Three short steps.");
  expect(step(closed, "who")).toContain("Save and finish");
  for (const page of [step(closed, "who"), html(closed.License)]) expect(page).not.toContain("News from ScoreRoost");
});

it("names the page on the website only while the list is open, and keeps it for people who come from an old mail", async () => {
  vi.stubEnv("WEBSITE", "1");
  for (const open of [true, false]) {
    await load(open);
    const files = (await import("../scripts/site")).build();
    const named = Object.entries(files).filter(([path, text]) => path !== "list.html" && /(?:href="|scoreroost\.com)\/list\b/.test(text)).map(([path]) => path);
    if (open) expect(named).toEqual(expect.arrayContaining(["index.html", "docs.html", "privacy.html", "sitemap.xml", "llms.txt"]));
    else expect(named).toEqual([]);
    expect(files["list.html"]!.includes("<form")).toBe(open);
    expect(/<h1>([^<]+)/.exec(files["list.html"]!)![1]).toBe(open ? "Get an email when ScoreRoost changes" : "Our mailing list is closed right now");
    expect(files["your-cloud.html"]!.includes("Our mailing list")).toBe(open);
    expect(files["privacy.html"]).toContain('id="list"');
    expect(files["privacy.html"]!.includes("The mailing list is closed right now")).toBe(!open);
  }
});
